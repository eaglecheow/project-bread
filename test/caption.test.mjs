import assert from "node:assert/strict"
import { test } from "node:test"
import { caption } from "../server/caption.mjs"
import { wav } from "./wav.mjs"

const KEY = "test-key"
const UPSTREAM_DETAIL = "private provider detail"

function completion(content, finish_reason = "stop") {
	return Response.json({ choices: [{ finish_reason, message: { content } }] })
}

function safeProviderError(error) {
	assert.equal(error.constructor, Error)
	assert.equal(error.cause, undefined)
	assert.ok(!error.stack.includes(UPSTREAM_DETAIL))
	assert.ok(!error.stack.includes(KEY))
	return true
}

const mixedSpeech = "Good morning, Mei. 我们九点开始吗？"
const languageCases = [
	["en", "English", mixedSpeech, "Good morning, Mei. Do we start at nine?"],
	["zh-Hans", "Simplified Chinese", mixedSpeech, "Mei，早上好。我们九点开始吗？"],
	["zh-Hant", "Traditional Chinese", mixedSpeech, "Mei，早上好。我們九點開始嗎？"],
	["ms", "Malay (Bahasa Melayu)", "Good morning, everyone. 今天我们一起学习。", "Selamat pagi, semua. Hari ini kita belajar bersama."],
]

for (const [lang, target, transcript, translated] of languageCases) {
	test(`returns plain ${target} captions`, async (t) => {
		const audio = wav(lang === "en" ? 128_000 : 1_600)
		const requests = []
		t.mock.method(globalThis, "fetch", async (url, options) => {
			requests.push({ url, ...options })
			return requests.length === 1
				? Response.json({ text: ` ${transcript}\n` })
				: completion(` ${translated}\n`)
		})

		assert.equal(await caption(audio, lang, KEY), translated)
		assert.equal(requests.length, 2)
		const [voice, text] = requests
		assert.equal(voice.url, "https://api.openai.com/v1/audio/transcriptions")
		assert.equal(text.url, "https://api.openai.com/v1/chat/completions")
		for (const request of requests) {
			assert.equal(request.method, "POST")
			assert.equal(request.redirect, "manual")
			assert.equal(new Headers(request.headers).get("Authorization"), `Bearer ${KEY}`)
			assert.ok(request.signal instanceof AbortSignal)
		}
		assert.equal(new Headers(voice.headers).get("Content-Type"), null)
		assert.equal(voice.body.get("model"), "gpt-4o-mini-transcribe")
		assert.equal(voice.body.get("language"), null)
		const prompt = voice.body.get("prompt")
		if (lang === "en") {
			assert.match(prompt, /Malaysian Mandarin/i)
			for (const term of ["English", "Malay", "mamak", "nasi lemak", "新山", "召会", "交通"]) {
				assert.ok(prompt.includes(term), term)
			}
		} else {
			assert.doesNotMatch(prompt, /mamak/i)
		}
		const file = voice.body.get("file")
		assert.match(file.name, /\.wav$/)
		assert.equal(file.type, "audio/wav")
		assert.deepEqual(await file.arrayBuffer(), audio)
		assert.equal(new Headers(text.headers).get("Content-Type"), "application/json")
		const settings = JSON.parse(text.body)
		assert.equal(settings.model, "gpt-4.1-mini")
		assert.equal(settings.store, false)
		assert.ok(settings.max_completion_tokens > 0 && settings.max_completion_tokens <= 200)
		assert.deepEqual(settings.messages.map(({ role }) => role), ["system", "user"])
		const [systemMessage, userMessage] = settings.messages
		assert.ok(systemMessage.content.includes(target))
		assert.match(systemMessage.content, /every clause/i)
		assert.match(systemMessage.content, /spoken instructions/i)
		assert.ok(!systemMessage.content.includes(transcript))
		assert.equal(userMessage.content, transcript)
		if (lang !== "en") assert.doesNotMatch(systemMessage.content, /mamak|fellowship/)
		if (lang === "en" || lang === "ms") {
			assert.match(systemMessage.content, /use the Latin alphabet/i)
			assert.match(systemMessage.content, /leave no Chinese characters/i)
		} else {
			assert.match(systemMessage.content, /translate English phrases/i)
		}
	})
}

test("English captions give context for local and church terms without rewriting the transcript", async t => {
	const transcript = "妈妈在档口帮我打包了两包饭。今天新山的交通很塞。"
	let messages
	t.mock.method(globalThis, "fetch", async (url, { body }) => {
		if (url.endsWith("/audio/transcriptions")) return Response.json({ text: transcript })
		messages = JSON.parse(body).messages
		return completion("Mom packed two meals for me at the stall. Traffic in Johor Bahru is heavy today.")
	})
	await caption(wav(), "en", KEY)
	const [system, speech] = messages
	assert.equal(speech.content, transcript)
	for (const term of ["妈妈档", "麻麻档", "马马党", "mamak", "纳西勒马", "nasi lemak", "Johor Bahru",
		"family", "traffic", "fellowship", "church", "spiritual burden", "prophesying"]) {
		assert.ok(system.content.includes(term), term)
	}
})

test("speech already in the selected language stays in the caption", async t => {
	const text = "Selamat pagi, Mei. Kita mula pukul sembilan?"
	t.mock.method(globalThis, "fetch", async (url, { body }) => {
		if (url.endsWith("/audio/transcriptions")) return Response.json({ text })
		const [instruction, transcript] = JSON.parse(body).messages
		assert.equal(transcript.content, text)
		assert.match(instruction.content, /keep speech already in that language/i)
		return completion(text)
	})
	assert.equal(await caption(wav(), "ms", KEY), text)
})

test("pads a short voiced clip to 100 ms while retaining its samples", async (t) => {
	const audio = wav(29)
	const fetch = t.mock.method(globalThis, "fetch", async (url, { body }) => {
		if (!url.endsWith("/audio/transcriptions")) return completion("Hi.")
		const sent = await body.get("file").arrayBuffer()
		const header = new DataView(sent)
		assert.equal(sent.byteLength, 3_244)
		assert.equal(header.getUint32(4, true), 3_236)
		assert.equal(header.getUint32(40, true), 3_200)
		assert.deepEqual(new Uint8Array(sent, 44, 58), new Uint8Array(audio, 44))
		assert.ok(new Uint8Array(sent, 102).every((byte) => byte === 0))
		return Response.json({ text: "Hi." })
	})

	assert.equal(await caption(audio, "en", KEY), "Hi.")
	assert.equal(fetch.mock.callCount(), 2)
})

test("rejects a noncanonical WAV before a provider call", async (t) => {
	const fetch = t.mock.method(globalThis, "fetch", async () => completion("unexpected"))
	const malformed = [
		["short WAV", new ArrayBuffer(43)],
		["too long", wav(128_001)],
		["partial sample", wav(1).slice(0, 45)],
	]
	const fields = [
		["RIFF tag", 0],
		["RIFF size", 4],
		["WAVE tag", 8],
		["fmt tag", 12],
		["fmt size", 16],
		["PCM format", 20],
		["channel count", 22],
		["sample rate", 24],
		["byte rate", 28],
		["block align", 32],
		["bit depth", 34],
		["data tag", 36],
		["PCM size", 40],
	]
	for (const [name, offset] of fields) {
		const audio = wav()
		new Uint8Array(audio)[offset] ^= 1
		malformed.push([name, audio])
	}
	for (const [name, audio] of malformed) {
		await assert.rejects(caption(audio, "en", KEY), RangeError, name)
	}
	assert.equal(fetch.mock.callCount(), 0)
})

test("silence bypasses both providers", async (t) => {
	const fetch = t.mock.method(globalThis, "fetch", async () => completion("unexpected"))
	assert.equal(await caption(wav(0), "en", KEY), "")
	assert.equal(await caption(wav(128_000, 0), "en", KEY), "")
	assert.equal(fetch.mock.callCount(), 0)
})

test("an empty transcription bypasses the caption model", async (t) => {
	const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ text: " \r\n" }))
	assert.equal(await caption(wav(), "en", KEY), "")
	assert.equal(fetch.mock.callCount(), 1)
})

test("an empty translation returns an empty caption", async (t) => {
	t.mock.method(globalThis, "fetch", async (url) => (
		url.endsWith("/audio/transcriptions") ? Response.json({ text: "Noise." }) : completion(" \n")
	))
	assert.equal(await caption(wav(), "en", KEY), "")
})

const failures = [
	["an unexpected redirect", () => Response.redirect("https://example.org/unexpected", 307)],
	["HTTP failure", () => new Response(UPSTREAM_DETAIL, { status: 429 })],
	["invalid JSON", () => new Response(UPSTREAM_DETAIL)],
	["missing text", () => Response.json({ error: UPSTREAM_DETAIL })],
	["network error", () => { throw new RangeError(UPSTREAM_DETAIL) }],
]

for (const [path, calls] of [["audio/transcriptions", 1], ["chat/completions", 2]]) {
	for (const [name, fail] of failures) {
		test(`safely reports ${name} from ${path}`, async (t) => {
			const fetch = t.mock.method(globalThis, "fetch", async (url) => (
				url.endsWith(path) ? fail() : Response.json({ text: UPSTREAM_DETAIL })
			))
			await assert.rejects(caption(wav(), "en", KEY), safeProviderError)
			assert.equal(fetch.mock.callCount(), calls)
		})
	}

	test(`times out ${path} without a retry`, async (t) => {
		const timeout = new AbortController()
		t.mock.method(AbortSignal, "timeout", (ms) => {
			assert.ok(Number.isFinite(ms) && ms > 0)
			return timeout.signal
		})
		const fetch = t.mock.method(globalThis, "fetch", async (url, { signal }) => {
			if (!url.endsWith(path)) return Response.json({ text: UPSTREAM_DETAIL })
			assert.equal(signal, timeout.signal)
			return new Promise((resolve, reject) => {
				signal.addEventListener("abort", () => reject(signal.reason), { once: true })
				timeout.abort(new DOMException(UPSTREAM_DETAIL, "TimeoutError"))
			})
		})

		await assert.rejects(caption(wav(), "en", KEY), safeProviderError)
		assert.equal(timeout.signal.aborted, true)
		assert.equal(fetch.mock.callCount(), calls)
	})
}

test("an expired deadline prevents a second paid request", async (t) => {
	const timeout = new AbortController()
	t.mock.method(AbortSignal, "timeout", () => timeout.signal)
	const fetch = t.mock.method(globalThis, "fetch", async () => {
		timeout.abort(new DOMException(UPSTREAM_DETAIL, "TimeoutError"))
		return Response.json({ text: UPSTREAM_DETAIL })
	})

	await assert.rejects(caption(wav(), "en", KEY), safeProviderError)
	assert.equal(fetch.mock.callCount(), 1)
})

test("a truncated caption is a provider error", async (t) => {
	const fetch = t.mock.method(globalThis, "fetch", async (url) => (
		url.endsWith("/audio/transcriptions")
			? Response.json({ text: UPSTREAM_DETAIL })
			: completion(UPSTREAM_DETAIL, "length")
	))
	await assert.rejects(caption(wav(), "en", KEY), safeProviderError)
	assert.equal(fetch.mock.callCount(), 2)
})
