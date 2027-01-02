import assert from "node:assert/strict"
import { setImmediate } from "node:timers/promises"
import { test } from "node:test"
import { streamCaptions } from "../server/stream.mjs"

const transcription = "conversation.item.input_audio_transcription."
const appended = "input_audio_buffer.append"
const committed = "input_audio_buffer.commit"
const commit = { type: committed }

class Socket extends EventTarget {
	messages = []
	readyState = WebSocket.OPEN

	accept() {}

	receive(data) {
		this.dispatchEvent(new MessageEvent("message", { data }))
	}

	send(data) {
		this.messages.push(JSON.parse(data))
	}

	close() {
		this.readyState = WebSocket.CLOSED
		this.dispatchEvent(new Event("close"))
	}
}

async function open(t, lang = "en", handoff) {
	const client = new Socket()
	const provider = new Socket()
	let now = 0
	let sequence = 0
	const translations = []
	t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] })
	t.mock.method(Date, "now", () => now)
	if (!Uint8Array.prototype.toBase64) {
		Object.defineProperty(Uint8Array.prototype, "toBase64", {
			value() { return Buffer.from(this).toString("base64") },
			configurable: true,
		})
		t.after(() => delete Uint8Array.prototype.toBase64)
	}
	globalThis.WebSocketPair = class {
		constructor() {
			this[0] = {}
			this[1] = client
		}
	}
	t.after(() => delete globalThis.WebSocketPair)
	t.mock.method(globalThis, "Response", class {})
	t.mock.method(globalThis, "fetch", async (url, options) => {
		if (!url.endsWith("/chat/completions")) return { webSocket: provider }
		const body = JSON.parse(options.body)
		const source = body.messages.at(-1).content
		translations.push(source)
		const content = body.response_format ? JSON.stringify({ text: source }) : source
		return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) }
	})

	streamCaptions("mock-key", async () => ({ expiresAt: 180_000 }))
	client.receive(JSON.stringify({ mode: "live", lang, handoff, token: "a".repeat(36) }))
	await setImmediate()
	const message = event => provider.receive(JSON.stringify(event))
	message({ type: "session.updated" })
	assert.deepEqual(client.messages, [{ type: "ready" }])
	function send(count, amplitude) {
		return Array.from({ length: count }, () => {
			const frame = new Int16Array(4800).fill(amplitude)
			frame[sequence++ % frame.length] = -amplitude
			now += 200
			client.receive(frame.buffer)
			return { type: appended, audio: Buffer.from(frame.buffer).toString("base64") }
		})
	}
	return {
		client,
		provider,
		translations,
		send,
		stop: () => client.receive("stop"),
		ack: (item_id = "first") => message({ type: "input_audio_buffer.committed", item_id }),
		delta: (delta, item_id = "first") => message({ type: transcription + "delta", item_id, delta }),
		complete: (transcript, item_id = "first") => message({ type: transcription + "completed", item_id, transcript }),
		async flush(ms = 0) {
			now += ms
			t.mock.timers.tick(ms)
			await setImmediate()
		},
	}
}

function audio(provider) {
	return provider.messages.slice(1)
}

function types(provider) {
	return audio(provider).map(event => event.type)
}

async function translating(t, { handoff = true, oldCommit = false } = {}) {
	const stream = await open(t, "en", handoff || undefined)
	const response = Promise.withResolvers()
	let signal
	fetch.mock.mockImplementationOnce(async (_url, options) => {
		signal = options.signal
		return response.promise
	})
	stream.send(25, 260)
	stream.ack()
	for (let n = 0; oldCommit && n < 4; n++) {
		await stream.flush(2750)
		stream.send(1, 260)
	}
	stream.delta("We can start now.")
	await stream.flush(200)
	assert.ok(signal, "the translation request has already started")
	return {
		...stream, signal,
		reply(content = JSON.stringify({ text: "We can start now." })) {
			response.resolve({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) })
		},
	}
}

test("Live saves an in-flight translation when its speech provider closes", async t => {
	const { client, provider, signal, send, delta, reply, flush, translations } = await translating(t, { oldCommit: true })
	delta("The next sentence is unfinished.")
	const sentBeforeClose = types(provider)
	provider.close()
	assert.deepEqual(client.messages, [{ type: "ready" }, { type: "interrupted" }])
	assert.equal(signal.aborted, false)
	send(8, 260)
	delta(null)
	assert.deepEqual(types(provider), sentBeforeClose)
	await flush(1000)
	assert.equal(signal.aborted, false)
	reply()
	await flush()
	assert.deepEqual(client.messages.slice(2), [
		{ type: "caption", text: "We can start now." }, { type: "done" },
	])
	assert.deepEqual(translations, [])
	assert.equal(client.readyState, WebSocket.CLOSED)
})

for (const cause of ["timeout", "disconnect", "malformed"]) {
	test("Live ends the interrupted translation on " + cause, async t => {
		const { client, provider, signal, reply, flush, translations } = await translating(t)
		provider.close()
		assert.equal(signal.aborted, false)
		if (cause === "timeout") await flush(2000)
		if (cause === "disconnect") client.close()
		if (cause !== "malformed") assert.equal(signal.aborted, true)
		reply(cause === "malformed" ? "malformed JSON" : undefined)
		await flush()
		assert.deepEqual(client.messages, [
			{ type: "ready" }, { type: "interrupted" },
			...(cause === "disconnect" ? [] : [{ type: "error", error: "unavailable" }]),
		])
		assert.deepEqual(translations, [])
		assert.equal(client.readyState, WebSocket.CLOSED)
	})
}

test("a Stop crossing the interruption leaves only the existing translation in flight", async t => {
	const { client, provider, signal, stop, reply, flush, translations } = await translating(t)
	provider.close()
	stop()
	assert.equal(signal.aborted, false)
	reply()
	await flush()
	assert.deepEqual(client.messages.slice(1), [
		{ type: "interrupted" }, { type: "caption", text: "We can start now." }, { type: "done" },
	])
	assert.deepEqual(translations, [])
})

test("Live still reports the provider loss immediately when a translation cannot be saved", async t => {
	const { client, provider } = await open(t, "en", true)
	provider.close()
	assert.deepEqual(client.messages, [{ type: "ready" }, { type: "error", error: "unavailable" }])
})

test("older Live clients still close on provider loss during translation", async t => {
	const { client, provider, signal, reply, flush } = await translating(t, { handoff: false })
	provider.close()
	assert.equal(signal.aborted, true)
	reply()
	await flush()
	assert.deepEqual(client.messages, [{ type: "ready" }, { type: "error", error: "unavailable" }])
})

for (const [status, error] of [[401, "provider_error"], [429, "rate_limited"], [503, "unavailable"]]) {
	test("Live classifies a translation HTTP " + status + " without exposing details", async t => {
		const { client, send, delta, flush } = await open(t, "en", true)
		fetch.mock.mockImplementationOnce(async () => ({ ok: false, status, statusText: "Private" }))
		send(1, 0)
		delta("We can start now.")
		await flush(200)
		assert.deepEqual(client.messages.at(-1), { type: "error", error })
	})
}

test("an invalid Live provider session stops without requesting another connection", async t => {
	const { provider, client } = await open(t, "en", true)
	provider.receive(JSON.stringify({
		type: "error", error: { type: "invalid_request_error", message: "Private" },
	}))
	assert.deepEqual(client.messages.at(-1), { type: "error", error: "provider_error" })
})

for (const handoff of [true, undefined]) {
	test(handoff ? "Live can still revise a phrase during handoff" : "older Live clients receive no handoff messages", async t => {
		const { client, send, delta, complete, stop, flush, translations } = await open(t, "en", handoff)
		for (let n = 0; n < 40; n++) {
			send(1, 0)
			delta("The first words. ")
			await flush(2100)
		}
		assert.equal(client.messages.filter(message => message.type === "handoff").length, handoff ? 1 : 0)
		stop()
		complete("The first words. ".repeat(39) + "The last words.")
		await flush()
		assert.deepEqual(client.messages.slice(-2), [
			{ type: "caption", text: "The last words.", replace: 1 }, { type: "done" },
		])
		assert.equal(translations.length, 41)
	})
}

test("a delayed Live handoff cannot spend the last external request", async t => {
	const { client, send, delta, flush, translations } = await open(t, "en", true)
	for (let n = 0; n < 50 && client.readyState === WebSocket.OPEN; n++) {
		send(1, 0)
		delta("The first words. ")
		await flush(2100)
	}
	assert.ok(1 + translations.length < 50)
	assert.deepEqual(client.messages.at(-1), { type: "error", error: "unavailable" })
})

test("Live pause commits require 25 frames, eight active frames, and two consecutive quiet frames", async t => {
	const { provider, send, delta } = await open(t)
	send(14, 200)
	send(8, 260)
	delta("We will meet at")
	send(2, 259)
	assert.deepEqual(types(provider), Array(24).fill(appended))
	send(1, 260)
	send(1, 259)
	assert.deepEqual(types(provider), Array(26).fill(appended))
	send(1, 259)
	assert.deepEqual(types(provider), [...Array(27).fill(appended), committed])
})

test("Live applies one outstanding commit, keeps ordered frames, and preserves Stop during the commit", async t => {
	const { client, provider, send, stop, ack, delta, complete, translations, flush } = await open(t, "zh-Hans")
	const first = [...send(15, 200), ...send(10, 260)]
	assert.equal(audio(provider).at(-1)?.type, committed)
	ack()
	const next = send(20, 400)
	assert.equal(types(provider).filter(type => type === appended).length, 45)
	assert.deepEqual(audio(provider), [...first, commit, ...next])
	stop()
	delta(" Please bring a", "second")
	delta("We will meet at eight.")
	complete("We will meet at noon.")
	assert.deepEqual(audio(provider), [...first, commit, ...next, commit])
	assert.deepEqual(client.messages, [{ type: "ready" }])
	ack()
	complete("Duplicate completion.")
	delta("Duplicate delta.")
	ack("second")
	delta(" notebook.", "second")
	complete(" Please bring a notebook.", "second")
	await flush()
	assert.deepEqual(translations, ["We will meet at noon. Please bring a notebook."])
	assert.deepEqual(client.messages, [
		{ type: "ready" },
		{ type: "caption", text: "We will meet at noon. Please bring a notebook." },
		{ type: "done" },
	])
})

test("Live finishes on an outstanding commit when Stop adds no frames", async t => {
	const { client, provider, send, stop, complete, translations, flush } = await open(t, "zh-Hant")
	send(15, 200)
	send(10, 260)
	assert.equal(audio(provider).at(-1)?.type, committed)
	stop()
	complete("The meeting starts at noon.")
	await flush()
	assert.deepEqual(translations, ["The meeting starts at noon."])
	assert.deepEqual(client.messages.at(-1), { type: "done" })
	assert.equal(types(provider).filter(type => type === committed).length, 1)
})

test("Live finishes pending translation after a completed segment without an empty commit", async t => {
	const { client, provider, send, stop, complete, translations, flush } = await open(t)
	send(15, 200)
	send(10, 260)
	assert.equal(audio(provider).at(-1)?.type, committed)
	complete("The meeting starts at noon.")
	assert.deepEqual(translations, [])
	assert.deepEqual(client.messages, [{ type: "ready" }])
	stop()
	await flush()
	assert.deepEqual(translations, ["The meeting starts at noon."])
	assert.deepEqual(client.messages.at(-1), { type: "done" })
	assert.equal(types(provider).filter(type => type === committed).length, 1)
})

test("Live retries a stalled transcript after new text but makes no repeated cuts in transcript-free audio", async t => {
	const { provider, send, delta, complete } = await open(t)
	send(25, 0)
	assert.equal(types(provider).includes(committed), false)
	send(10, 260)
	assert.equal(types(provider).at(-1), committed)
	complete("")

	send(30, 400)
	delta("", "second")
	delta("   ", "second")
	send(5, 400)
	assert.equal(types(provider).filter(type => type === committed).length, 1)

	delta("The train", "second")
	for (let pair = 0; pair < 9; pair++) {
		send(1, 259)
		send(1, 260)
	}
	send(1, 259)
	assert.equal(types(provider).filter(type => type === committed).length, 1)
	delta("", "second")
	send(1, 260)
	assert.equal(types(provider).at(-1), committed)
	assert.equal(types(provider).filter(type => type === committed).length, 2)
})

test("Live counts audio sent during recognition toward the next segment", async t => {
	const { provider, send, complete } = await open(t)
	const first = send(25, 260)
	const next = send(20, 300)
	complete("The meeting starts at noon.")
	assert.deepEqual(audio(provider), [...first, commit, ...next])
	next.push(...send(4, 300))
	assert.deepEqual(audio(provider), [...first, commit, ...next])
	next.push(...send(1, 300))
	assert.deepEqual(audio(provider), [...first, commit, ...next, commit])
})

test("Live appends five seconds of audio while waiting for a segment with no prior deltas", async t => {
	const { client, provider, send, stop, ack, delta, complete, translations, flush } = await open(t)
	const first = send(25, 260)
	const next = send(25, 300)
	assert.deepEqual(client.messages, [{ type: "ready" }])
	assert.deepEqual(audio(provider), [...first, commit, ...next])
	delta(" Please bring a notebook.", "second")
	ack()
	await flush(100)
	assert.deepEqual(translations, [])
	complete("We will meet at noon.")
	assert.deepEqual(audio(provider), [...first, commit, ...next])
	stop()
	ack("second")
	complete(" Please bring a notebook.", "second")
	await flush()
	assert.deepEqual(translations, ["We will meet at noon. Please bring a notebook."])
	assert.deepEqual(client.messages.at(-1), { type: "done" })
})

test("Live routes the acknowledged item's deltas before completion", async t => {
	const { client, send, stop, ack, delta, complete, flush } = await open(t, "zh-Hans")
	send(25, 260)
	send(1, 300)
	delta("請帶筆記本。", "second")
	delta("我們中午見。")
	ack()
	await flush(100)
	assert.deepEqual(client.messages, [{ type: "ready" }, { type: "delta", text: "我们中午见。" }])
	complete("我們中午見。")
	await flush(100)
	assert.deepEqual(client.messages.at(-1), { type: "delta", text: "请带笔记本。" })
	stop()
	ack("second")
	complete("請帶筆記本。", "second")
	assert.deepEqual(client.messages, [
		{ type: "ready" },
		{ type: "delta", text: "我们中午见。" },
		{ type: "delta", text: "请带笔记本。" },
		{ type: "done" },
	])
})

test("Live re-arms after an empty transcript when fresh speech follows sustained silence", async t => {
	const { provider, send, ack, complete } = await open(t)
	send(25, 260)
	ack()
	complete("")
	send(20, 260)
	send(50, 0)
	send(9, 260)
	assert.equal(types(provider).filter(type => type === committed).length, 1)
	send(1, 260)
	assert.equal(types(provider).at(-1), committed)
	assert.equal(types(provider).filter(type => type === committed).length, 2)
})

test("Live keeps deferred transcript text within the pending-text limit", async t => {
	const { client, provider, send, ack, delta } = await open(t)
	const first = send(25, 260)
	const next = send(1, 300)
	ack()
	delta("x".repeat(1024), "second")
	assert.deepEqual(client.messages, [{ type: "ready" }])
	delta("y", "second")
	assert.deepEqual(client.messages.at(-1), { type: "error", error: "backlog" })
	assert.deepEqual(audio(provider), [...first, commit, ...next])
})

test("Live cancels deferred text if the old correction hits the pending-text limit", async t => {
	const { client, provider, send, ack, delta, complete, translations, flush } = await open(t)
	const first = send(25, 260)
	const next = send(1, 300)
	ack()
	delta("Please bring a notebook.", "second")
	complete("x".repeat(1025))
	assert.deepEqual(client.messages.at(-1), { type: "error", error: "backlog" })
	assert.equal(types(provider).filter(type => type === appended).length, 26)
	assert.deepEqual(audio(provider), [...first, commit, ...next])
	assert.equal(provider.readyState, WebSocket.CLOSED)
	await flush(1000)
	assert.deepEqual(translations, [])
})

test("Live retains the twelve-second Stop deadline across an outstanding commit", async t => {
	const { client, provider, send, stop, complete, flush } = await open(t)
	send(25, 260)
	send(1, 300)
	stop()
	await flush(11_999)
	complete("")
	assert.equal(types(provider).filter(type => type === committed).length, 2)
	assert.deepEqual(client.messages, [{ type: "ready" }])
	await flush(1)
	assert.deepEqual(client.messages.at(-1), { type: "error", error: "unavailable" })
	assert.equal(provider.readyState, WebSocket.CLOSED)
})

test("Live Malay still commits only when the user stops", async t => {
	const { provider, send, stop } = await open(t, "ms")
	send(25, 260)
	assert.deepEqual(types(provider), Array(25).fill(appended))
	stop()
	assert.deepEqual(types(provider), [...Array(25).fill(appended), committed])
})

test("an acknowledged segment cannot wait forever while microphone frames keep arriving", async t => {
	const { client, provider, send, ack, flush } = await open(t)
	send(25, 400)
	ack()
	for (let i = 0; i < 3; i++) {
		send(10, 400)
		await flush(3999)
	}
	assert.deepEqual(client.messages, [{ type: "ready" }])
	await flush(3)
	assert.deepEqual(client.messages.at(-1), { type: "error", error: "unavailable" })
	assert.equal(provider.readyState, WebSocket.CLOSED)
})
