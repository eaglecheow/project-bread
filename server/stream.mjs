import { LANGUAGES, translate } from "./caption.mjs"
import { liveHints } from "./hwmr.mjs"
import { liveInput } from "./live-input.mjs"

const baseUrl = "https://api.openai.com/v1/realtime"
const frameMs = 200
const frameBytes = 24_000 * 2 * frameMs / 1000
const transcriptionCompleted = "conversation.item.input_audio_transcription.completed"
const modes = {
	live: {
		url: baseUrl + "?intent=transcription",
		languages: Object.keys(LANGUAGES),
		configure: (_, hints) => ({
			type: "transcription",
			audio: { input: {
				format: { type: "audio/pcm", rate: 24_000 },
				transcription: {
					model: "gpt-live-transcribe",
					languages: ["en", "zh"],
					prompt: "A bilingual meeting in English and Mandarin. Preserve language switches, names and numbers." +
						(hints ? " The speakers may discuss Holy Word for Morning Revival in a church meeting." : ""),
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
		configure: language => ({ audio: { output: { language } } }),
		append: "session.input_audio_buffer.append",
		stop: "session.close",
	},
}

function untranslatedSuffix(transcript, sent) {
	if (transcript.startsWith(sent)) return transcript.slice(sent.length)
	const letters = /[\p{L}\p{M}\p{N}]/gu
	const prefix = sent.match(letters) ?? []
	let index = 0
	for (const match of transcript.matchAll(letters)) {
		if (index === prefix.length) return transcript.slice(match.index)
		if (match[0].toLowerCase() !== prefix[index++].toLowerCase()) return null
	}
	return index === prefix.length ? "" : null
}

function liveTranslation(lang, key, signal, send, finish, hints) {
	let pending = ""
	let first = 0
	let next = 0
	let translating = false
	let timer
	let complete = false
	let item
	let draft = ""
	signal.addEventListener("abort", () => clearTimeout(timer))

	function schedule() {
		clearTimeout(timer)
		if (translating || signal.aborted) return
		if (!/[\p{L}\p{N}]/u.test(pending)) {
			if (complete) finish()
			return
		}
		const now = Date.now()
		const pause = /[.!?。！？]\s*$/.test(pending) ? 100 : 800
		const due = Math.max(next, Math.min(first + 3200, now + pause))
		timer = setTimeout(flush, complete ? 0 : Math.max(0, due - now))
	}

	async function flush() {
		const phrase = pending.trim()
		pending = ""
		if (!phrase || signal.aborted) return
		translating = true
		next = Date.now() + 2000
		try {
			const timeout = AbortSignal.any([signal, AbortSignal.timeout(12_000)])
			const text = await translate(phrase, lang, key, {
				signal: timeout, live: true, terms: hints?.forPhrase(phrase),
			})
			if (text && !signal.aborted) send({ type: "caption", text })
			translating = false
			if (pending || complete) schedule()
		} catch {
			finish("unavailable")
		}
	}

	return (event, final) => {
		if (complete) return
		if (event.item_id !== item) {
			item = event.item_id
			draft = ""
		}
		if (!pending) first = Date.now()
		if (event.type.endsWith(".completed")) {
			const queued = Math.min(draft.length, pending.length)
			const sent = draft.slice(0, draft.length - queued)
			const rest = untranslatedSuffix(event.transcript, sent)
			if (rest !== null) pending = pending.slice(0, pending.length - queued) + rest
			draft = ""
		} else {
			if (typeof event.delta !== "string") return finish("unavailable")
			draft += event.delta
			pending += event.delta
			if (draft.length > 128_000) return finish("backlog")
		}
		if (pending.length > 1024) return finish("backlog")
		complete = final
		schedule()
	}
}

export function streamCaptions(key, authorize) {
	const [client, socket] = Object.values(new WebSocketPair())
	const controller = new AbortController()
	const { signal } = controller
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

	function receiveProvider({ data }) {
		if (signal.aborted) return
		try {
			const event = JSON.parse(data)
			switch (event.type) {
				case "error":
				case "session.error":
				case "conversation.item.input_audio_transcription.failed":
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

	async function connect({ mode, lang, token }) {
		phase = "opening"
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
		if (!provider) return fail()
		provider.accept()
		if (signal.aborted) return provider.close()
		provider.addEventListener("message", receiveProvider)
		provider.addEventListener("error", fail)
		provider.addEventListener("close", () => {
			if (phase !== "translating") fail()
		})
		const hints = liveHints(result.hwmrPairs)
		if (protocol === modes.live) {
			transcribe = liveTranslation(lang, key, signal, send, finish, hints)
			if (lang === "en" || lang === "zh-Hans" || lang === "zh-Hant") {
				input = liveInput({
					append, commit, finish, signal,
					deliver(event, final) {
						if (final) phase = "translating"
						transcribe(event ?? { type: transcriptionCompleted, transcript: "" }, final)
					},
				})
			}
		}
		upstream({ type: "session.update", session: protocol.configure(lang, hints) })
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
			if (phase === "auth" && typeof data === "string" && data.length <= 256) {
				await connect(JSON.parse(data))
				return
			}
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
