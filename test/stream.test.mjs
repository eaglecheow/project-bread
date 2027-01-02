import assert from "node:assert/strict"
import { test } from "node:test"
import { once } from "node:events"
import { Miniflare, Response as Upgrade, WebSocketPair } from "miniflare"
import { hwmrGlossary } from "../site/hwmr.mjs"
import { workerOptions } from "./worker.mjs"

const origin = "https://eaglecheow.github.io"
const api = "https://worker.test/api/"
const key = "fake-stream-key"
const frame = new Uint8Array(9600).fill(47).buffer

async function service(t, respond, bindings = {}, translation) {
	const calls = []
	const outboundService = async request => {
		const call = { url: request.url, auth: request.headers.get("Authorization"), messages: [] }
		calls.push(call)
		if (request.method === "POST") {
			call.body = await request.json()
			const text = typeof translation === "function"
				? await translation(call.body.messages.at(-1).content, call.body)
				: translation ?? (call.body.response_format || /Malay \(Bahasa Melayu\)/.test(call.body.messages[0].content) ? "Translation" : "译文")
			const content = call.body.response_format ? JSON.stringify(typeof text === "string" ? { text } : text) : text
			return Response.json({ choices: [{ message: { content } }] })
		}
		if (typeof respond === "number") return new Response("Private failure", { status: respond })
		const [client, socket] = Object.values(new WebSocketPair())
		socket.accept()
		socket.addEventListener("message", ({ data }) => {
			const event = JSON.parse(data)
			call.messages.push(event)
			const send = message => socket.send(JSON.stringify(message))
			if (event.type === "session.update") send({ type: "session.updated" })
			else respond?.(event, send)
		})
		call.closed = once(socket, "close")
		return new Upgrade(null, { status: 101, webSocket: client })
	}
	const options = now => workerOptions({
		now, bindings: { ADMIN_PASSWORD: "admin", OPENAI_API_KEY_TEST: key, ...bindings }, outboundService,
	})
	const worker = new Miniflare(options())
	t.after(() => worker.dispose())
	async function post(path, body, token) {
		const response = await worker.dispatchFetch(api + path, {
			method: "POST", body: JSON.stringify(body),
			headers: { Origin: origin, "Content-Type": "application/json", Authorization: "Bearer " + token },
		})
		assert.equal(response.status, 200)
		return response.json()
	}
	const admin = await post("admin/login", { password: "admin" })
	async function join(glossary) {
		const { code } = await post("admin/codes", { glossary }, admin.token)
		return post("join", { code })
	}
	const { token, expiresAt } = await join()

	const upgrade = (source = origin, path = "stream", headers) => worker.dispatchFetch(api + path, {
		headers: { Origin: source, Upgrade: "websocket", ...headers },
	})
	async function open(options = {}, length = 0) {
		const { webSocket: socket } = await upgrade()
		socket.accept()
		const messages = new ReadableStream({
			start(controller) {
				socket.addEventListener("message", ({ data }) => {
					controller.enqueue(JSON.parse(data))
				})
				socket.addEventListener("close", () => controller.close())
			},
		}).getReader()
		const opening = typeof options === "string" ? options : JSON.stringify({ token, lang: "zh", mode: "realtime", ...options })
		socket.send(opening.padEnd(length))
		const read = async () => (await messages.read()).value
		return { socket, read }
	}
	return { open, join, calls, upgrade, admin, expiresAt, advanceTo: now => worker.setOptions(options(now)) }
}

const options = { timeout: 10_000 }

test("only a member on the allowed origin can start a supported stream", options, async t => {
	const { upgrade, open, calls, admin } = await service(t)
	assert.equal((await upgrade("https://other.example")).status, 403)
	assert.equal((await upgrade(origin, "stream?token=fake")).status, 400)
	for (const input of [
		{ token: admin.token }, { token: "a".repeat(36) }, { token: null },
		{ mode: "live" }, { mode: "live", lang: "constructor" }, { mode: "other" },
		{ lang: "zh-Hant" }, { lang: "zh-Hans" }, { lang: "de" },
		{ handoff: true }, { mode: "live", lang: "en", handoff: "true" },
	]) {
		const { read } = await open(input)
		assert.equal((await read()).type, "error")
		assert.equal(await read(), undefined)
	}
	assert.equal(calls.length, 0)
})

test("a stream accepts speech only in a bounded, valid Live opening message", options, async t => {
	const { upgrade, open, calls } = await service(t, undefined, { DAILY_CAPTION_LIMIT: 1 })
	const speech = { profile: "zh-MY", terms: [] }
	const live = { mode: "live", lang: "en" }
	const headers = { "X-Bread-Speech": encodeURIComponent(JSON.stringify(speech)) }
	assert.equal((await upgrade(origin, "stream", headers)).status, 400)
	assert.equal((await upgrade(origin, "stream?speech=zh-MY")).status, 400)
	for (const [input, length] of [
		["{"], ["null"], [{ speech }], [{ speech: null }], [{ ...live, speech: null }],
		[{ ...live, speech: { ...speech, terms: ["bad\nterm"] } }],
		[{ ...live, speech: { ...speech, glossary: [] } }], [{ ...live, source: "forged" }],
		[{ earlierSpeech: [] }], [{ ...live, lang: "ms", earlierSpeech: [] }],
		[{ ...live, earlierSpeech: null }], [{ ...live, earlierSpeech: ["x".repeat(161)] }],
		[{ ...live, earlierSpeech: Array(7).fill("x") }], [{ ...live, earlierSpeech: [] }, 5000],
		[live, 257], [{ ...live, speech }, 769],
	]) {
		const { read } = await open(input, length)
		assert.deepEqual(await read(), { type: "error", error: "invalid_request" })
		assert.equal(await read(), undefined)
	}
	assert.equal(calls.length, 0)
	const { socket, read } = await open({ ...live, speech }, 768)
	assert.deepEqual(await read(), { type: "ready" })
	socket.send("stop")
	assert.deepEqual(await read(), { type: "done" })
	assert.equal(calls.length, 1)
})

test("each Live listener's speech settings stay on that socket through translation", options, async t => {
	const transcript = "先搭火车。"
	const text = "Take the train first."
	const { open, calls, join } = await service(t, ({ type }, send) => {
		if (type === "input_audio_buffer.commit") {
			send({ type: "conversation.item.input_audio_transcription.completed", item_id: "1", transcript })
		}
	}, {}, text)
	const terms = ["KTM Komuter", "金马仑", "Cafe\u0301", ...Array(5).fill("新".repeat(32))]
	const settings = { mode: "live", lang: "en" }
	const first = await open({ ...settings, speech: { profile: "zh-MY", terms } })
	assert.deepEqual(await first.read(), { type: "ready" })
	const other = await open({ ...settings, token: (await join()).token })
	assert.deepEqual(await other.read(), { type: "ready" })
	const [enabled, normal] = calls.map(call => call.messages[0].session.audio.input.transcription)
	assert.deepEqual(enabled.languages, ["en", "zh", "ms"])
	assert.match(enabled.prompt, /Malaysian Mandarin/)
	assert.ok(enabled.prompt.includes(JSON.stringify(terms)))
	assert.deepEqual(normal.languages, ["en", "zh"])
	assert.match(normal.prompt, /Malaysian Mandarin/)
	assert.doesNotMatch(normal.prompt, /KTM Komuter/)
	for (const [{ socket, read }, result] of [[first, { text, source: transcript }], [other, { text }]]) {
		socket.send(frame)
		socket.send("stop")
		assert.deepEqual(await read(), { type: "caption", ...result })
		assert.deepEqual(await read(), { type: "done" })
	}
	const [system, user] = calls[2].body.messages
	assert.match(system.content, /Malaysian Mandarin/)
	assert.doesNotMatch(system.content, /KTM Komuter/)
	assert.deepEqual(JSON.parse(user.content), { transcript, terms })
	assert.doesNotMatch(calls[3].body.messages[0].content, /KTM Komuter/)
	assert.equal(calls[3].body.messages[1].content, transcript)
})

test("Live marks a missing caption and translates the next phrase on the same stream", options, async t => {
	const { open, calls } = await service(t, ({ type }, send) => {
		const base = "conversation.item.input_audio_transcription."
		if (type === "input_audio_buffer.append") send({ type: base + "delta", item_id: "1", delta: "不去。" })
		if (type === "input_audio_buffer.commit") {
			send({ type: base + "completed", item_id: "1", transcript: "不去。明天再说。" })
		}
	}, {}, source => source === "不去。" ? "不去。" : "We'll decide tomorrow.")
	const { socket, read } = await open({ mode: "live", lang: "en", speech: { profile: "zh-MY", terms: [] } })
	assert.deepEqual(await read(), { type: "ready" })
	socket.send(frame)
	assert.deepEqual(await read(), { type: "caption", text: "", missing: true, source: "不去。" })
	socket.send("stop")
	assert.deepEqual(await read(), { type: "caption", text: "We'll decide tomorrow.", source: "明天再说。" })
	assert.deepEqual(await read(), { type: "done" })
	assert.deepEqual(calls.slice(1).map(call => call.body.messages[1].content), ["不去。", "不去。", "明天再说。"])
})

test("Live sends no caption for an empty transcript or an empty translation", options, async t => {
	const transcripts = [" ", "听不清。"]
	const { open, calls } = await service(t, ({ type }, send) => {
		if (type === "input_audio_buffer.commit") {
			send({ type: "conversation.item.input_audio_transcription.completed", item_id: "1", transcript: transcripts.shift() })
		}
	}, {}, "")
	for (const count of [1, 3]) {
		const { socket, read } = await open({ mode: "live", lang: "en", speech: { profile: "zh-MY", terms: [] } })
		assert.deepEqual(await read(), { type: "ready" })
		socket.send(frame)
		socket.send("stop")
		assert.deepEqual(await read(), { type: "done" })
		assert.equal(calls.length, count)
	}
})

test("Realtime Translate forwards exact PCM, returns only text and drains through session.closed", options, async t => {
	const { open, join, calls } = await service(t, ({ type }, send) => {
		if (type === "session.input_audio_buffer.append") {
			send({ type: "session.output_audio.delta", delta: "private" })
			send({ type: "session.output_transcript.delta", delta: "教会" })
		}
		if (type === "session.close") {
			send({ type: "session.output_transcript.delta", delta: "生活。" })
			send({ type: "session.closed" })
		}
	})
	const { token } = await join(hwmrGlossary)
	const { socket, read } = await open({ token })
	assert.deepEqual(await read(), { type: "ready" })
	socket.send(frame)
	assert.deepEqual(await read(), { type: "delta", text: "教会" })
	socket.send("stop")
	assert.deepEqual(await read(), { type: "delta", text: "生活。" })
	assert.deepEqual(await read(), { type: "done" })
	assert.equal(await read(), undefined)
	assert.equal(calls.length, 1)
	assert.equal(calls[0].url, "https://api.openai.com/v1/realtime/translations?model=gpt-realtime-translate")
	assert.equal(calls[0].auth, "Bearer " + key)
	assert.deepEqual(calls[0].messages, [
		{ type: "session.update", session: { audio: { output: { language: "zh" } } } },
		{ type: "session.input_audio_buffer.append", audio: Buffer.from(frame).toString("base64") },
		{ type: "session.close" },
	])
	await calls[0].closed
})

test("live transcription translates a mixed phrase, then converts the remaining Chinese at Stop", options, async t => {
	const { open, calls } = await service(t, ({ type }, send) => {
		const base = "conversation.item.input_audio_transcription."
		if (type === "input_audio_buffer.append") {
			for (const delta of ["Good", " morning", "大家好。"]) send({ type: base + "delta", item_id: "1", delta })
		}
		if (type === "input_audio_buffer.commit") {
			send({ type: base + "completed", item_id: "1", transcript: "Good morning大家好。九点见。" })
		}
	})
	const { socket, read } = await open({ mode: "live", lang: "zh-Hant" })
	assert.deepEqual(await read(), { type: "ready" })
	socket.send(frame)
	assert.deepEqual(await read(), { type: "caption", text: "譯文" })
	socket.send("stop")
	assert.deepEqual(await read(), { type: "delta", text: "九點見。" })
	assert.deepEqual(await read(), { type: "done" })
	const [live, first] = calls
	assert.equal(live.url, "https://api.openai.com/v1/realtime?intent=transcription")
	assert.equal(live.messages[0].session.type, "transcription")
	const { input } = live.messages[0].session.audio
	assert.deepEqual(input.format, { type: "audio/pcm", rate: 24000 })
	assert.equal(input.transcription.model, "gpt-live-transcribe")
	assert.deepEqual(input.transcription.languages, ["en", "zh"])
	assert.doesNotMatch(input.transcription.prompt, /mamak/i)
	assert.equal(input.turn_detection, null)
	assert.equal(input.transcription.keywords, undefined)
	assert.doesNotMatch(input.transcription.prompt, /church|Morning Revival/)
	assert.equal(first.body.messages[1].content, "Good morning大家好。")
	assert.equal(calls.length, 2)
	assert.equal(first.url, "https://api.openai.com/v1/chat/completions")
	assert.equal(first.auth, "Bearer " + key)
	assert.equal(first.body.model, "gpt-6-luna")
	assert.equal(first.body.reasoning_effort, "none")
	assert.equal(first.body.temperature, undefined)
	assert.equal(first.body.store, false)
	assert.match(first.body.messages[0].content, /Traditional Chinese/)
	assert.doesNotMatch(first.body.messages[0].content, /church|Morning Revival/)
})

test("live uses the full preset for recognition and only matching pairs for each translation", options, async t => {
	const phrase = "GOD'S economy and the LIFE GIVING SPIRIT. 我们读新约。"
	const suffix = " Lord’s supper. Unchurched."
	const { open, join, calls } = await service(t, ({ type }, send) => {
		const base = "conversation.item.input_audio_transcription."
		if (type === "input_audio_buffer.append") send({ type: base + "delta", item_id: "1", delta: phrase })
		if (type === "input_audio_buffer.commit") send({ type: base + "completed", item_id: "1", transcript: phrase + suffix })
	})
	const { token } = await join(hwmrGlossary)
	const { socket, read } = await open({ mode: "live", lang: "zh-Hant", token })
	assert.equal((await read()).type, "ready")
	socket.send(frame)
	assert.equal((await read()).type, "caption")
	socket.send("stop")
	assert.equal((await read()).type, "caption")
	assert.equal((await read()).type, "done")
	const [live, first, last] = calls
	const { transcription } = live.messages[0].session.audio.input
	assert.deepEqual(transcription.languages, ["en", "zh"])
	assert.match(transcription.prompt, /church/)
	const terms = hwmrGlossary.filter(entry => entry.lang === "en-zh").flatMap(({ from, to }) => [from, to])
	assert.deepEqual(transcription.keywords, [...new Set(terms)])
	const [system, user] = first.body.messages
	assert.equal(user.content, phrase)
	assert.match(system.content, /Holy Word for Morning Revival in a church meeting/)
	assert.match(system.content, /God’s economy = 神的经纶/)
	assert.match(system.content, /life-giving Spirit = 赐生命的灵/)
	assert.match(system.content, /New Testament = 新约/)
	assert.match(system.content, /new covenant = 新约/)
	assert.match(system.content, /alternatives by context/)
	assert.match(system.content, /Use Traditional Chinese characters throughout/)
	assert.doesNotMatch(system.content, /主的晚餐|召会/)
	assert.equal(last.body.messages[1].content, suffix.trim())
	assert.match(last.body.messages[0].content, /Lord’s supper = 主的晚餐/)
	assert.doesNotMatch(last.body.messages[0].content, /召会|新约|神的经纶/)
})

test("Live keeps church context but applies only saved preset corrections after English translation", options, async t => {
	const raw = "LORD JESUS CHRIST, triune god, holy spirit, life giving spirit and lord jesuses."
	const { open, join, calls } = await service(t, ({ type }, send) => {
		const base = "conversation.item.input_audio_transcription."
		if (type === "input_audio_buffer.append") send({ type: base + "delta", item_id: "1", delta: "Welcome." })
		if (type === "input_audio_buffer.commit") {
			send({ type: base + "completed", item_id: "1", transcript: "Welcome. Church life." })
		}
	}, {}, raw)
	const { token } = await join([
		{ lang: "en-zh", from: "church life", to: "召会生活" },
		{ lang: "en", from: "lord jesus", to: "Lord Jesus" },
		{ lang: "en", from: "lord jesus christ", to: "Lord Jesus Christ" },
		{ lang: "en", from: "triune god", to: "private edit" },
		{ lang: "en", from: "Holy Spirit", to: "Holy Spirit" },
		{ lang: "en", from: "lord jesuses", to: "custom correction" },
	])
	const { socket, read } = await open({ mode: "live", lang: "en", token })
	assert.equal((await read()).type, "ready")
	socket.send(frame)
	assert.deepEqual(await read(), {
		type: "caption", text: "Lord Jesus Christ, triune god, holy spirit, life giving spirit and lord jesuses.",
	})
	socket.send("stop")
	assert.equal((await read()).type, "caption")
	assert.equal((await read()).type, "done")
	const prompt = calls[1].body.messages[0].content
	assert.match(prompt, /Holy Word for Morning Revival in a church meeting/)
	assert.doesNotMatch(prompt, /church life|召会生活|equivalents/)
	assert.equal(calls[2].body.messages[2].content, JSON.stringify({ text: raw }))
	assert.doesNotMatch(JSON.stringify(calls), /private edit|custom correction|Lord Jesus Christ/)
})

test("Live applies a correction-only glossary to Chinese translations and leaves Malay unchanged", options, async t => {
	let transcript = "Welcome."
	const { open, join, calls } = await service(t, ({ type }, send) => {
		if (type === "input_audio_buffer.commit") {
			send({ type: "conversation.item.input_audio_transcription.completed", item_id: "1", transcript })
		}
	}, {}, (_, request) => request.messages[0].content.includes("Malay (Bahasa Melayu)")
		? request.messages.at(-1).content === "Welcome." ? "Selamat datang." : "教會生活和神的经济。"
		: "教會生活和神的经济。")
	const { token } = await join([
		{ lang: "zh", from: "教会生活", to: "召会生活" },
		{ lang: "zh", from: "神的经济", to: "私密" },
	])
	for (const [lang, text] of [
		["zh-Hans", "召会生活和神的经济。"],
		["zh-Hant", "召會生活和神的經濟。"],
		["ms", "Selamat datang."],
	]) {
		const { socket, read } = await open({ mode: "live", lang, token })
		assert.equal((await read()).type, "ready")
		socket.send(frame)
		socket.send("stop")
		assert.deepEqual(await read(), { type: "caption", text })
		assert.equal((await read()).type, "done")
	}
	transcript = "Hello."
	const { socket, read } = await open({ mode: "live", lang: "ms", token })
	assert.equal((await read()).type, "ready")
	socket.send(frame)
	socket.send("stop")
	assert.deepEqual(await read(), { type: "caption", text: "", missing: true })
	assert.equal((await read()).type, "done")
	assert.deepEqual(calls.slice(-2).map(call => call.body.messages.at(-1).content), [transcript, transcript])
	assert.doesNotMatch(JSON.stringify(calls), /church|Morning Revival|keywords|召会|教会|私密/)
})

test("only saved, unedited HWMR pairs can reach Live through a meeting token", options, async t => {
	const transcript = "Triune God, church life and the firstborn Son of God."
	const { open, join, calls } = await service(t, ({ type }, send) => {
		if (type === "input_audio_buffer.commit") {
			send({ type: "conversation.item.input_audio_transcription.completed", item_id: "1", transcript })
		}
	})
	const custom = [
		{ lang: "en-zh", from: "Triune God", to: "私人用词" },
		{ lang: "en-zh", from: "CHURCH LIFE", to: "召会生活" },
		{ lang: "en", from: "church life", to: "private correction" },
		{ lang: "zh", from: "教会生活", to: "召会生活" },
	]
	const selected = await join([...custom, { lang: "en-zh", from: "firstborn Son of God", to: "神的长子" }])
	const other = await join(custom)
	for (const token of [selected.token, other.token]) {
		const rejected = await open({ mode: "live", lang: "ms", token, prompt: "private prompt", keywords: ["三一神"] })
		assert.deepEqual(await rejected.read(), { type: "error", error: "invalid_request" })
		const { socket, read } = await open({ mode: "live", lang: "ms", token })
		assert.equal((await read()).type, "ready")
		socket.send(frame)
		socket.send("stop")
		assert.equal((await read()).type, "caption")
		assert.equal((await read()).type, "done")
		const [live, translation] = calls.slice(-2)
		const { transcription } = live.messages[0].session.audio.input
		const [system, user] = translation.body.messages
		assert.equal(user.content, transcript)
		assert.match(system.content, /Malay \(Bahasa Melayu\)/)
		assert.match(system.content, /Leave no Chinese characters/)
		assert.doesNotMatch(JSON.stringify([transcription, system]), /private|私人|三一神|召会|教会|神长子/)
		if (token === selected.token) {
			assert.deepEqual(transcription.keywords, ["firstborn Son of God", "神的长子"])
			assert.match(system.content, /firstborn Son of God = 神的长子/)
		} else {
			assert.equal(transcription.keywords, undefined)
			assert.doesNotMatch(transcription.prompt, /church/)
			assert.doesNotMatch(system.content, /神的长子|church|Morning Revival/)
		}
	}
})

test("a corrected final transcript replaces only words still waiting for translation", options, async t => {
	const { open, calls } = await service(t, ({ type }, send) => {
		const base = "conversation.item.input_audio_transcription."
		if (type === "input_audio_buffer.append") {
			send({ type: base + "delta", item_id: "1", delta: " Good morning." })
		}
		if (type === "input_audio_buffer.commit") {
			send({ type: base + "delta", item_id: "1", delta: "明天八点见" })
			send({ type: base + "completed", item_id: "1", transcript: "Good morning!明天九点见。" })
		}
	})
	const { socket, read } = await open({ mode: "live", lang: "en" })
	assert.equal((await read()).type, "ready")
	socket.send(frame)
	assert.equal((await read()).type, "caption")
	socket.send("stop")
	assert.equal((await read()).type, "caption")
	assert.equal((await read()).type, "done")
	assert.deepEqual(calls.slice(1).map(call => call.body.messages.at(-1).content), ["Good morning.", "明天九点见。"])
	const { transcription } = calls[0].messages[0].session.audio.input
	assert.match(transcription.prompt, /Malaysian Mandarin/i)
	for (const term of ["English", "Malay", "mamak", "nasi lemak", "新山", "召会", "交通"]) {
		assert.ok(transcription.prompt.includes(term), term)
	}
	assert.match(calls[1].body.messages[0].content, /mamak/)
	assert.match(calls[1].body.messages[0].content, /fellowship/)
})

for (const [draft, final, published = draft] of [
	["明天八点见。", "明天九点见。地点在新山。"],
	["Meet at 8.", "Meet at 8:30. In Johor Bahru."],
	["Meet Tom.", "Meet Tommy."],
	["等下去马麻档打包两包 nasi lemak，", "等下去马麻档打包两包 nasi lemak，可以吗？"],
	["等下去嘛嘛档打包两包 nasi lemak，可以", "等下去嘛嘛档打包两包 nasi lemak，可以吗？", "等下去嘛嘛档打包两包 nasi lemak，"],
	["等下去嘛嘛档打包两包 nasi lemak 可以", "等下去嘛嘛档打包两包 nasi lemak 可以吗？"],
	["可以帶 Tom", "可以帶 TOM 嗎 ？"],
]) {
	test(`Live replaces a published draft of "${draft}" with the corrected phrase`, options, async t => {
		const { open, calls } = await service(t, ({ type }, send) => {
			const base = "conversation.item.input_audio_transcription."
			if (type === "input_audio_buffer.append") send({ type: base + "delta", item_id: "1", delta: draft })
			if (type === "input_audio_buffer.commit") {
				send({ type: base + "delta", item_id: "1", delta: "地点在吉隆坡。" })
				send({ type: base + "completed", item_id: "1", transcript: final })
			}
		}, {}, text => text === published ? "Initial translation." : "Revised translation.")
		const { socket, read } = await open({ mode: "live", lang: "en" })
		assert.equal((await read()).type, "ready")
		socket.send(frame)
		assert.deepEqual(await read(), { type: "caption", text: "Initial translation." })
		socket.send("stop")
		assert.deepEqual(await read(), { type: "caption", text: "Revised translation.", replace: 1 })
		assert.deepEqual(await read(), { type: "done" })
		assert.deepEqual(calls.slice(1).map(call => call.body.messages.at(-1).content), [published, final])
	})
}

test("Live keeps long unchanged captions and translates the new ending once", options, async t => {
	const first = "开始".repeat(300) + "。"
	const last = "结束".repeat(300) + "。"
	const phrases = [first, "明天八点见。", last]
	const { open, calls } = await service(t, ({ type }, send) => {
		const base = "conversation.item.input_audio_transcription."
		if (type === "input_audio_buffer.append") send({ type: base + "delta", item_id: "1", delta: phrases.shift() })
		if (type === "input_audio_buffer.commit") {
			send({ type: base + "completed", item_id: "1", transcript: first + "明天九点见。" + last + "地点在新山。" })
		}
	})
	const { socket, read } = await open({ mode: "live", lang: "en" })
	assert.equal((await read()).type, "ready")
	for (let n = 0; n < 3; n++) {
		socket.send(frame)
		assert.equal((await read()).type, "caption")
	}
	socket.send("stop")
	assert.deepEqual(await read(), { type: "caption", text: "Translation", replace: 1, keep: 1 })
	assert.deepEqual(await read(), { type: "caption", text: "Translation" })
	assert.deepEqual(await read(), { type: "done" })
	assert.deepEqual(calls.slice(1).map(call => call.body.messages.at(-1).content), [
		first, "明天八点见。", last, "明天九点见。", "地点在新山。",
	])
})

test("a final transcript supersedes a translation still in flight", options, async t => {
	const started = Promise.withResolvers()
	const release = Promise.withResolvers()
	t.after(() => release.resolve())
	const { open } = await service(t, ({ type }, send) => {
		const base = "conversation.item.input_audio_transcription."
		if (type === "input_audio_buffer.append") send({ type: base + "delta", item_id: "1", delta: "Eight." })
		if (type === "input_audio_buffer.commit") {
			send({ type: base + "completed", item_id: "1", transcript: "Nine." })
		}
	}, {}, async text => {
		if (text !== "Eight.") return text
		started.resolve()
		await release.promise
		return text
	})
	const { socket, read } = await open({ mode: "live", lang: "en" })
	assert.equal((await read()).type, "ready")
	socket.send(frame)
	await started.promise
	socket.send("stop")
	assert.deepEqual(await read(), { type: "caption", text: "Nine." })
	assert.deepEqual(await read(), { type: "done" })
})

test("a final deletion retracts a displayed phrase without translating empty audio", options, async t => {
	const { open, calls } = await service(t, ({ type }, send) => {
		const base = "conversation.item.input_audio_transcription."
		if (type === "input_audio_buffer.append") send({ type: base + "delta", item_id: "1", delta: "八点见。" })
		if (type === "input_audio_buffer.commit") send({ type: base + "completed", item_id: "1", transcript: "" })
	})
	const { socket, read } = await open({ mode: "live", lang: "en" })
	assert.equal((await read()).type, "ready")
	socket.send(frame)
	assert.equal((await read()).type, "caption")
	socket.send("stop")
	assert.deepEqual(await read(), { type: "caption", text: "", replace: 1 })
	assert.deepEqual(await read(), { type: "done" })
	assert.equal(calls.length, 2)
})

test("meeting expiry stops an open stream and cancels a pending translation", options, async t => {
	const { open, calls, expiresAt, advanceTo } = await service(t, (_, send) => {
		send({ type: "conversation.item.input_audio_transcription.delta", item_id: "1", delta: "in the middle" })
	})
	await advanceTo(expiresAt - 500)
	const { socket, read } = await open({ mode: "live", lang: "ms" })
	assert.equal((await read()).type, "ready")
	socket.send(frame)
	assert.deepEqual(await read(), { type: "error", error: "unauthorized" })
	await calls[0].closed
	assert.equal(calls.length, 1)
})

test("invalid client messages and floods end the relay without forwarding them", options, async t => {
	const { open, calls } = await service(t, () => {})
	for (const invalid of ['{"type":"session.update"}', new ArrayBuffer(9599), new ArrayBuffer(9601)]) {
		const { socket, read } = await open()
		assert.equal((await read()).type, "ready")
		socket.send(invalid)
		assert.equal((await read()).type, "error")
		await calls.at(-1).closed
		assert.equal(calls.at(-1).messages.length, 1)
	}
	const { socket, read } = await open()
	assert.equal((await read()).type, "ready")
	for (let n = 0; n < 20; n++) socket.send(frame)
	assert.equal((await read()).error, "rate_limited")
	await calls.at(-1).closed
})

test("errors stay private and disconnecting shuts down the provider", options, async t => {
	const { open, calls } = await service(t, (_, send) => {
		send({ type: "error", error: { message: "secret provider details" } })
	})
	const { socket, read } = await open()
	assert.equal((await read()).type, "ready")
	socket.send(frame)
	assert.deepEqual(await read(), { type: "error", error: "unavailable" })
	await calls[0].closed
	const second = await open({ mode: "live", lang: "ms" })
	assert.equal((await second.read()).type, "ready")
	second.socket.close()
	await calls[1].closed
})

test("a refused Live upgrade is terminal and hides the provider response", options, async t => {
	const { open, calls } = await service(t, 403)
	const { read } = await open({ mode: "live", lang: "en", handoff: true })
	assert.deepEqual(await read(), { type: "error", error: "provider_error" })
	assert.equal(await read(), undefined)
	assert.equal(calls.length, 1)
})

test("a second Live socket must fit the same listener's remaining budget", options, async t => {
	const { open, calls } = await service(t, undefined, { DAILY_CAPTION_LIMIT: 1 })
	const live = { mode: "live", lang: "en", handoff: true }
	const first = await open(live)
	assert.deepEqual(await first.read(), { type: "ready" })
	const second = await open(live)
	assert.deepEqual(await second.read(), { type: "error", error: "rate_limited" })
	assert.equal(calls.length, 1)
	first.socket.send("stop")
	assert.deepEqual(await first.read(), { type: "done" })
})

test("a stream consumes the shared daily budget while open and stops on exhaustion", options, async t => {
	const { open, calls } = await service(t, undefined, { DAILY_CAPTION_LIMIT: 1 })
	const { socket, read } = await open()
	assert.equal((await read()).type, "ready")
	socket.send(frame)
	assert.deepEqual(await read(), { type: "error", error: "rate_limited" })
	await calls[0].closed
	assert.equal((await (await open()).read()).error, "rate_limited")
	assert.equal(calls.length, 1)
})

test("Live keeps meeting excerpts out of recognition and returns the original speech", options, async t => {
	const earlierSpeech = ["Earlier secret topic."]
	const transcript = "刚才的交通怎么样？"
	const { open, calls } = await service(t, ({ type }, send) => {
		if (type === "input_audio_buffer.commit") {
			send({ type: "conversation.item.input_audio_transcription.completed", item_id: "1", transcript })
		}
	})
	const { socket, read } = await open({ mode: "live", lang: "en", earlierSpeech })
	assert.deepEqual(await read(), { type: "ready" })
	socket.send(frame)
	socket.send("stop")
	assert.deepEqual(await read(), { type: "caption", text: "Translation", source: transcript })
	assert.deepEqual(await read(), { type: "done" })
	assert.ok(!JSON.stringify(calls[0].messages).includes(earlierSpeech[0]))
	assert.deepEqual(JSON.parse(calls[1].body.messages[1].content), { earlierSpeech })
})

test("Live returns a verified term correction with the new caption in one provider request", options, async t => {
	const earlierSpeech = ["刚才的交通怎么样？", "嗯。"]
	const transcript = "是指小组里的分享。"
	const text = "I mean the sharing in the small group."
	const correction = { line: 1, term: "交通", from: ["traffic"], to: "fellowship" }
	const { open, calls } = await service(t, ({ type }, send) => {
		if (type === "input_audio_buffer.commit") {
			send({ type: "conversation.item.input_audio_transcription.completed", item_id: "1", transcript })
		}
	}, {}, { text, correction })
	const { socket, read } = await open({ mode: "live", lang: "en", earlierSpeech })
	assert.deepEqual(await read(), { type: "ready" })
	socket.send(frame)
	socket.send("stop")
	assert.deepEqual(await read(), {
		type: "caption", text, source: transcript,
		revision: { source: earlierSpeech[0], from: ["traffic"], to: "fellowship" },
	})
	assert.deepEqual(await read(), { type: "done" })
	assert.equal(calls.length, 2)
})
