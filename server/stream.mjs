import { LANGUAGES, providerFailure, transcriptionPrompt } from "./caption.mjs"
import { hwmrContext, liveHints } from "./hwmr.mjs"
import { liveTranslation } from "./live.mjs"
import { liveInput } from "./live-input.mjs"
import { maxExcerptBytes, validExcerpts } from "../site/caption-context.mjs"
import { validSpeech } from "../site/speech.mjs"

const baseUrl = "https://api.openai.com/v1/realtime"
const frameMs = 200
const frameBytes = 24_000 * 2 * frameMs / 1000
const transcriptionCompleted = "conversation.item.input_audio_transcription.completed"
const modes = {
	live: {
		url: baseUrl + "?intent=transcription",
		languages: Object.keys(LANGUAGES),
		configure: ({ lang, hints, speech }) => ({
			type: "transcription",
			audio: { input: {
				format: { type: "audio/pcm", rate: 24_000 },
				transcription: {
					model: "gpt-live-transcribe",
					languages: speech ? ["en", "zh", "ms"] : ["en", "zh"],
					prompt: transcriptionPrompt(lang, true, speech) +
						(hints ? " " + hwmrContext : ""),
					...(hints && { keywords: hints.keywords }),
				},
				turn_detection: null,
			} },
		}),
		append: "input_audio_buffer.append",
		stop: "input_audio_buffer.commit",
	},
	realtime: {
		url: baseUrl + "/translations?model=gpt-realtime-translate",
		languages: ["en", "ms", "zh"],
		configure: ({ lang }) => ({ audio: { output: { language: lang } } }),
		append: "session.input_audio_buffer.append",
		stop: "session.close",
	},
}

export function streamCaptions(key, authorize) {
	const [client, socket] = Object.values(new WebSocketPair())
	const controller = new AbortController()
	const { signal } = controller
	const source = new AbortController()
	let phase = "auth"
	let provider
	let protocol
	let transcribe
	let input
	let deadline
	let budget
	let timeout
	let frames = 0
	let audioEnd = 0
	const send = event => socket.send(JSON.stringify(event))
	const upstream = event => provider.send(JSON.stringify(event))
	const append = data => upstream({ type: protocol.append, audio: new Uint8Array(data).toBase64() })
	const commit = () => upstream({ type: protocol.stop })

	function finish(error) {
		if (phase === "closed") return
		phase = "closed"
		clearInterval(budget)
		clearTimeout(timeout)
		clearTimeout(deadline)
		source.abort()
		controller.abort()
		provider?.close()
		if (socket.readyState === WebSocket.OPEN) {
			send(error ? { type: "error", error } : { type: "done" })
			socket.close()
		}
	}

	function fail() {
		finish("unavailable")
	}

	function limit(ms) {
		clearTimeout(timeout)
		timeout = setTimeout(fail, ms)
	}

	function providerClosed() {
		if (phase === "translating") return
		if (phase !== "listening" || socket.readyState !== WebSocket.OPEN || !transcribe?.interrupt()) return fail()
		phase = "interrupted"
		source.abort()
		input = undefined
		clearInterval(budget)
		limit(1800)
		send({ type: "interrupted" })
	}

	function receiveProvider({ data }) {
		if (signal.aborted) return
		try {
			const event = JSON.parse(data)
			switch (event.type) {
				case "error":
				case "session.error":
				case "conversation.item.input_audio_transcription.failed":
					if (protocol === modes.live) {
						const { type, code } = event.error ?? {}
						if (code === "rate_limit_exceeded" || code === "insufficient_quota") return finish("rate_limited")
						if (["authentication_error", "permission_error", "invalid_request_error"].includes(type)) {
							return finish("provider_error")
						}
					}
					return fail()
				case "session.updated":
					if (phase !== "opening") return
					phase = "listening"
					limit(8000)
					return send({ type: "ready" })
				case "session.output_transcript.delta":
					if (protocol === modes.realtime && typeof event.delta === "string" && event.delta) {
						send({ type: "delta", text: event.delta })
					}
					return
				case "session.closed":
					if (protocol === modes.realtime && phase === "draining") return finish()
					return fail()
				case "input_audio_buffer.committed":
					return input?.committed(event.item_id)
				case "conversation.item.input_audio_transcription.delta":
					if (input) return input.delta(event)
					transcribe?.(event, false)
					return
				case transcriptionCompleted:
					if (input) return input.complete(event, phase === "draining")
					if (!transcribe) return
					if (phase === "draining") phase = "translating"
					transcribe(event, phase === "translating")
			}
		} catch {
			fail()
		}
	}

	async function connect(data) {
		phase = "opening"
		if (typeof data !== "string" || data.length > 768 + maxExcerptBytes) return finish("invalid_request")
		let settings
		try {
			settings = JSON.parse(data)
		} catch {
			return finish("invalid_request")
		}
		if (!settings || typeof settings !== "object" || Array.isArray(settings)) return finish("invalid_request")
		const { mode, lang, token, speech, handoff, earlierSpeech, ...extra } = settings
		if (Object.keys(extra).length) return finish("invalid_request")
		if (earlierSpeech === undefined) {
			if (data.length > (speech === undefined ? 256 : 768)) return finish("invalid_request")
		} else if (mode !== "live" || lang !== "en" || !validExcerpts(earlierSpeech)) return finish("invalid_request")
		if (handoff !== undefined && (mode !== "live" || handoff !== true)) return finish("invalid_request")
		if (speech !== undefined && (mode !== "live" || !validSpeech(speech))) return finish("invalid_request")
		if (typeof mode !== "string" || !Object.hasOwn(modes, mode)) return finish("invalid_request")
		protocol = modes[mode]
		if (!protocol.languages.includes(lang) || typeof token !== "string" || !/^[a-f0-9-]{36}$/i.test(token)) {
			return finish("invalid_request")
		}
		const result = await authorize(token, mode)
		if (signal.aborted) return
		if (result.error) return finish(result.error)
		const remaining = result.expiresAt - Date.now()
		if (remaining <= 0) return finish("unauthorized")
		const maxDuration = 55 * 60_000
		deadline = setTimeout(() => finish(remaining <= maxDuration ? "unauthorized" : "duration"), Math.min(remaining, maxDuration))
		limit(12_000)
		const response = await fetch(protocol.url, {
			headers: { Authorization: `Bearer ${key}`, Upgrade: "websocket" },
			redirect: "manual", signal,
		})
		provider = response.webSocket
		if (!provider) return finish(protocol === modes.live ? providerFailure(response.status) : "unavailable")
		provider.accept()
		if (signal.aborted) return provider.close()
		const events = { signal: source.signal }
		provider.addEventListener("message", receiveProvider, events)
		provider.addEventListener("error", fail, events)
		provider.addEventListener("close", providerClosed, events)
		const hints = liveHints(result.hwmr)
		if (protocol === modes.live) {
			transcribe = liveTranslation(lang, key, signal, send, finish, { hints, hwmr: result.hwmr, speech, handoff, earlierSpeech })
			if (lang === "en" || lang === "zh-Hans" || lang === "zh-Hant") {
				input = liveInput({
					append, commit, finish, signal: source.signal,
					deliver(event, final) {
						if (final) phase = "translating"
						transcribe(event ?? { type: transcriptionCompleted, transcript: "" }, final)
					},
				})
			}
		}
		upstream({ type: "session.update", session: protocol.configure({ lang, hints, speech }) })
		let renewing = false
		budget = setInterval(async () => {
			if (renewing) return fail()
			renewing = true
			try {
				const { error } = await authorize(token)
				renewing = false
				if (error) finish(error)
			} catch {
				fail()
			}
		}, 3000)
	}

	socket.binaryType = "arraybuffer"
	socket.accept()
	limit(5000)
	socket.addEventListener("close", fail)
	socket.addEventListener("error", fail)
	socket.addEventListener("message", async ({ data }) => {
		if (signal.aborted) return
		try {
			if (phase === "auth") {
				await connect(data)
				return
			}
			if (phase === "interrupted") return
			if (phase !== "listening") return finish("invalid_request")
			if (data === "stop") {
				phase = "draining"
				clearInterval(budget)
				limit(12_000)
				if (transcribe && !frames) return finish()
				if (input) return input.stop()
				return commit()
			}
			if (!(data instanceof ArrayBuffer) || data.byteLength !== frameBytes) return finish("invalid_request")
			const now = Date.now()
			if (audioEnd > now + 1000) return finish("rate_limited")
			audioEnd = Math.max(now, audioEnd) + frameMs
			frames++
			limit(8000)
			if (input) return input.append(data)
			append(data)
		} catch {
			fail()
		}
	})
	return new Response(null, { status: 101, webSocket: client })
}
