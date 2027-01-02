import assert from "node:assert/strict"
import { test } from "node:test"
import { openStream } from "../site/stream.mjs"

function listener(t, mode = "live") {
	t.mock.timers.enable({ apis: ["Date", "setTimeout"] })
	t.mock.method(performance, "now", () => Date.now())
	const sockets = []
	const original = globalThis.WebSocket
	t.after(() => { globalThis.WebSocket = original })
	globalThis.WebSocket = class {
		static OPEN = 1
		readyState = 1
		bufferedAmount = 0
		sent = []
		constructor() { sockets.push(this) }
		send(data) { this.sent.push({ data, at: Date.now() }) }
		close() { this.readyState = 3 }
		receive(message) { this.onmessage({ data: JSON.stringify(message) }) }
		ready() {
			this.onopen()
			this.receive({ type: "ready" })
		}
	}
	const run = {
		mode, language: "en", session: { token: "member" }, controller: new AbortController(),
		speech: mode === "live" ? { profile: "zh-MY", terms: ["KTM"] } : undefined,
	}
	const status = []
	const finished = []
	const transcripts = []
	const stream = openStream("wss://worker.test/api/stream", run, {
		active: () => !run.controller.signal.aborted,
		status: key => status.push(key),
		receiver() {
			const messages = []
			transcripts.push(messages)
			return message => messages.push(message)
		},
		finish(error) {
			finished.push(error)
			run.controller.abort()
		},
	})
	return { run, sockets, stream, status, finished, transcripts, tick: ms => t.mock.timers.tick(ms) }
}

test("Live hands audio to the next authenticated socket and renders revisions in transport order", async t => {
	const { run, sockets, stream, status, finished, transcripts, tick } = listener(t)
	const [first] = sockets
	first.ready()
	await stream.ready
	stream.send("sent")
	const late = first.onmessage
	const lost = first.onerror
	const draft = { type: "caption", text: "Draft" }
	const final = { type: "caption", text: "First", replace: 1 }
	first.receive(draft)
	first.receive({ type: "handoff" })
	tick(200)
	stream.send("while opening")
	const second = sockets[1]
	second.ready()
	assert.deepEqual(first.sent.slice(1).map(event => event.data), ["sent", "while opening", "stop"])
	stream.send("while draining")
	assert.deepEqual(second.sent.map(event => event.data), [first.sent[0].data, "while draining"])
	second.receive(draft)
	assert.deepEqual(transcripts, [[draft], []])
	first.receive(final)
	first.receive({ type: "done" })
	assert.equal(first.readyState, 3)
	assert.deepEqual(JSON.parse(first.sent[0].data), {
		mode: "live", lang: "en", token: "member", speech: run.speech, handoff: true,
	})
	late({ data: JSON.stringify({ type: "error", error: "unauthorized" }) })
	lost()
	assert.deepEqual(transcripts, [[draft, final], [draft]])
	assert.ok(status.every(key => key === ""))
	run.phase = "finishing"
	stream.stop()
	assert.equal(second.sent.at(-1).data, "stop")
	second.receive({ type: "done" })
	tick(56 * 60_000)
	assert.deepEqual(finished, [undefined])
	assert.equal(sockets.length, 2)
})

test("canceling during a handoff closes both sockets and cancels both timers", t => {
	const { run, sockets, tick, finished, transcripts } = listener(t)
	sockets[0].ready()
	sockets[0].receive({ type: "handoff" })
	sockets[1].ready()
	sockets[1].receive({ type: "caption", text: "Waiting for the final revision" })
	const late = sockets[0].onmessage
	run.controller.abort()
	late({ data: JSON.stringify({ type: "done" }) })
	tick(56 * 60_000)
	assert.deepEqual(sockets.map(socket => socket.readyState), [3, 3])
	assert.deepEqual(transcripts, [[], []])
	assert.deepEqual(finished, [])
})

test("a transient opening failure leaves the old socket sending audio", t => {
	const { sockets, stream, status, finished, tick } = listener(t)
	const [first] = sockets
	first.ready()
	stream.send(1)
	first.receive({ type: "handoff" })
	sockets[1].onclose({ code: 1013 })
	tick(200)
	stream.send(2)
	assert.equal(stream.listening, true)
	assert.deepEqual(first.sent.slice(1).map(event => event.data), [1, 2])
	assert.ok(status.every(key => key === ""))
	assert.deepEqual(finished, [])

	tick(3000)
	sockets[2].ready()
	first.receive({ type: "done" })
	stream.send(3)
	assert.deepEqual(sockets[2].sent.slice(1).map(event => event.data), [3])
})

test("Stop while the next socket is opening drains the old socket", t => {
	const { run, sockets, stream, transcripts, finished, tick } = listener(t)
	const [first] = sockets
	first.ready()
	stream.send(1)
	first.receive({ type: "handoff" })
	assert.equal(stream.listening, true)
	run.phase = "finishing"
	const second = sockets[1]
	second.ready()
	stream.send(2)
	stream.stop()
	assert.deepEqual(first.sent.slice(1).map(event => event.data), [1, 2, "stop"])
	const caption = { type: "caption", text: "Final words" }
	first.receive(caption)
	first.receive({ type: "done" })
	tick(20_000)
	assert.deepEqual(transcripts, [[caption], []])
	assert.deepEqual(finished, [undefined])
	assert.deepEqual(sockets.map(socket => socket.readyState), [3, 3])
})

for (const newSocketFinishesFirst of [true, false]) {
	test(`Stop while both sockets drain preserves captions when the ${newSocketFinishesFirst ? "new" : "old"} socket finishes first`, t => {
		const { run, sockets, stream, transcripts, finished, tick } = listener(t)
		const [first] = sockets
		first.ready()
		stream.send(1)
		first.receive({ type: "handoff" })
		const second = sockets[1]
		second.ready()
		stream.send(2)
		assert.equal(stream.listening, true)
		run.phase = "finishing"
		stream.stop()
		assert.equal(second.sent.at(-1).data, "stop")
		const oldCaption = { type: "caption", text: "Old final" }
		const newCaption = { type: "caption", text: "New final" }
		second.receive(newCaption)
		assert.deepEqual(transcripts, [[], []])
		if (newSocketFinishesFirst) {
			second.receive({ type: "done" })
			assert.deepEqual(transcripts, [[], []])
		}
		assert.deepEqual(finished, [])
		tick(1000)
		first.receive(oldCaption)
		first.receive({ type: "done" })
		assert.deepEqual(transcripts, [[oldCaption], [newCaption]])
		if (!newSocketFinishesFirst) second.receive({ type: "done" })
		tick(20_000)
		assert.deepEqual(finished, [undefined])
		assert.deepEqual(sockets.map(socket => socket.readyState), [3, 3])
	})
}

test("a lost final revision cannot close the new socket or withhold its captions", t => {
	const { stream, sockets, transcripts, status, tick, finished } = listener(t)
	sockets[0].ready()
	stream.send(0)
	sockets[0].receive({ type: "handoff" })
	sockets[1].ready()
	const caption = { type: "caption", text: "New line" }
	sockets[1].receive(caption)
	sockets[0].onclose({ code: 1006 })
	assert.deepEqual(transcripts, [[], [caption]])
	assert.equal(status.at(-1), "streamGap")
	tick(20_000)
	assert.deepEqual(sockets.map(socket => socket.readyState), [3, 1])
	assert.deepEqual(finished, [])
})

test("Live retries after provider interruption while receiving the old caption in order", t => {
	const { sockets, stream, transcripts, status, tick, finished } = listener(t)
	const [first] = sockets
	first.ready()
	stream.send(1)
	first.receive({ type: "interrupted" })
	assert.equal(stream.listening, false)
	assert.equal(first.readyState, 1)
	assert.equal(status.at(-1), "streamReconnecting")
	stream.send(2)
	tick(399)
	assert.equal(sockets.length, 1)
	tick(1)
	const second = sockets[1]
	second.ready()
	assert.deepEqual(first.sent.slice(1).map(item => item.data), [1])
	assert.deepEqual(second.sent.slice(1).map(item => item.data), [2])
	assert.equal(status.at(-1), "streamGap")
	const firstCaption = { type: "caption", text: "Old caption" }
	const secondCaption = { type: "caption", text: "New caption" }
	second.receive(secondCaption)
	assert.deepEqual(transcripts, [[], []])
	first.receive(firstCaption)
	first.receive({ type: "done" })
	assert.deepEqual(transcripts, [[firstCaption], [secondCaption]])
	assert.deepEqual(sockets.map(socket => socket.readyState), [3, 1])
	assert.deepEqual(finished, [])
})

test("an already draining socket takes priority over an interrupted replacement", t => {
	const { sockets, stream, transcripts, tick, finished } = listener(t)
	const [first] = sockets
	first.ready()
	stream.send(1)
	first.receive({ type: "handoff" })
	const second = sockets[1]
	second.ready()
	stream.send(2)
	second.receive({ type: "interrupted" })
	assert.deepEqual(sockets.map(socket => socket.readyState), [1, 3])
	tick(400)
	const third = sockets[2]
	third.ready()
	const old = { type: "caption", text: "Old final" }
	const next = { type: "caption", text: "Replacement" }
	third.receive(next)
	first.receive(old)
	first.receive({ type: "done" })
	assert.deepEqual(transcripts, [[old], [], [next]])
	assert.deepEqual(finished, [])
})

test("exhausted retries still allow the last interrupted caption to arrive", t => {
	const { sockets, stream, transcripts, tick, finished } = listener(t)
	for (const delay of [400, 800, 1600, 3200]) {
		sockets.at(-1).ready()
		sockets.at(-1).onclose({ code: 1006 })
		tick(delay)
	}
	const last = sockets.at(-1)
	last.ready()
	stream.send(1)
	last.receive({ type: "interrupted" })
	assert.equal(last.readyState, 1)
	const caption = { type: "caption", text: "Last caption" }
	last.receive(caption)
	last.receive({ type: "done" })
	tick(10_000)
	assert.equal(sockets.length, 5)
	assert.deepEqual(transcripts.at(-1), [caption])
	assert.deepEqual(finished, ["unavailable"])
})

for (const replacement of [false, true]) {
	test("Stop keeps the interrupted caption " + (replacement ? "with" : "without") + " a replacement", t => {
		const { sockets, run, stream, transcripts, tick, finished } = listener(t)
		const [first] = sockets
		first.ready()
		stream.send(1)
		first.receive({ type: "interrupted" })
		stream.send(2)
		const caption = { type: "caption", text: "Replacement caption" }
		if (replacement) {
			tick(400)
			sockets[1].ready()
			sockets[1].receive(caption)
		}
		run.phase = "finishing"
		stream.stop()
		assert.equal(first.readyState, 1)
		assert.deepEqual(first.sent.slice(1).map(item => item.data), [1])
		if (replacement) {
			assert.deepEqual(transcripts, [[], []])
			assert.equal(sockets[1].sent.at(-1).data, "stop")
			sockets[1].receive({ type: "done" })
		}
		const old = { type: "caption", text: "Interrupted caption" }
		first.receive(old)
		first.receive({ type: "done" })
		assert.deepEqual(transcripts, replacement ? [[old], [caption]] : [[old]])
		tick(20_000)
		assert.equal(sockets.length, replacement ? 2 : 1)
		assert.deepEqual(finished, [replacement ? undefined : "unavailable"])
	})
}

test("a provider interruption crossing Stop keeps the caption without starting a retry", t => {
	const { sockets, run, stream, transcripts, tick, finished } = listener(t)
	const [first] = sockets
	first.ready()
	stream.send(1)
	run.phase = "finishing"
	stream.stop()
	assert.deepEqual(first.sent.slice(1).map(item => item.data), [1, "stop"])
	first.receive({ type: "interrupted" })
	const last = { type: "caption", text: "Last caption" }
	first.receive(last)
	first.receive({ type: "done" })
	tick(20_000)
	assert.deepEqual(transcripts, [[last]])
	assert.equal(sockets.length, 1)
	assert.deepEqual(finished, ["unavailable"])
})

test("a failed replacement leaves the previous final revision ahead of both new sockets", t => {
	const { sockets, stream, transcripts, tick, finished } = listener(t)
	const [first] = sockets
	first.ready()
	stream.send(1)
	first.receive({ type: "handoff" })
	const second = sockets[1]
	second.ready()
	stream.send(2)
	const lines = ["Old final", "Before outage", "After outage"].map(text => ({ type: "caption", text }))
	second.receive(lines[1])
	second.onclose({ code: 1006 })
	tick(400)
	const third = sockets[2]
	third.ready()
	stream.send(3)
	third.receive(lines[2])
	assert.deepEqual(transcripts, [[], [], []])
	assert.deepEqual(first.sent.slice(1).map(item => item.data), [1, "stop"])
	first.receive(lines[0])
	first.receive({ type: "done" })
	assert.deepEqual(transcripts, lines.map(line => [line]))
	assert.equal(stream.listening, true)
	assert.deepEqual(finished, [])
})

for (const opening of [false, true]) {
	test("Stop during recovery preserves arriving and deferred captions " + (opening ? "while connecting" : "before retry"), t => {
		const { sockets, run, stream, transcripts, tick, finished } = listener(t)
		const [first] = sockets
		first.ready()
		stream.send(1)
		first.receive({ type: "handoff" })
		const second = sockets[1]
		second.ready()
		stream.send(2)
		const caption = { type: "caption", text: "Waiting" }
		const final = { type: "caption", text: "Old final" }
		second.receive(caption)
		second.onclose({ code: 1006 })
		if (opening) {
			tick(400)
			sockets[2].onopen()
		}
		stream.send(3)
		run.phase = "finishing"
		if (opening) sockets[2].receive({ type: "ready" })
		stream.stop()
		assert.deepEqual(finished, [])
		first.receive(final)
		first.receive({ type: "done" })
		tick(20_000)
		assert.deepEqual(transcripts.slice(0, 2), [[final], [caption]])
		assert.deepEqual(finished, ["unavailable"])
		assert.equal(sockets.length, opening ? 3 : 2)
		assert.equal(sockets[2]?.sent.length ?? 0, opening ? 1 : 0)
		assert.ok(sockets.every(socket => socket.readyState === 3))
	})
}

test("Stop reports a failed original drain even if the replacement finishes", t => {
	const { sockets, run, stream, transcripts, finished } = listener(t)
	const [first] = sockets
	first.ready()
	stream.send(1)
	first.receive({ type: "handoff" })
	const second = sockets[1]
	second.ready()
	stream.send(2)
	run.phase = "finishing"
	stream.stop()
	const final = { type: "caption", text: "New final" }
	second.receive(final)
	first.receive({ type: "error", error: "unavailable" })
	second.receive({ type: "done" })
	assert.deepEqual(transcripts, [[], [final]])
	assert.deepEqual(finished, ["unavailable"])
})

test("Stop during an outage cancels the pending retry and discards unsent frames", t => {
	const { sockets, run, stream, tick, finished } = listener(t)
	sockets[0].ready()
	stream.send(1)
	sockets[0].onclose({ code: 1006 })
	stream.send(2)
	run.phase = "finishing"
	stream.stop()
	tick(20_000)
	assert.equal(sockets.length, 1)
	assert.deepEqual(finished, ["unavailable"])
})

test("an abrupt close retains only recent unsent audio and paces it within the Worker limit", t => {
	const { sockets, stream, tick, status, finished } = listener(t)
	sockets[0].ready()
	stream.send(0)
	sockets[0].onclose({ code: 1006 })
	assert.equal(status.at(-1), "streamReconnecting")
	for (let frame = 1; frame <= 20; frame++) {
		tick(200)
		stream.send(frame)
	}
	const next = sockets[1]
	next.ready()
	assert.equal(status.at(-1), "streamGap")
	for (let n = 0; n < 20; n++) tick(200)
	const audio = next.sent.slice(1)
	assert.equal(audio.length, 18)
	assert.deepEqual(audio.map(event => event.data), Array.from({ length: audio.length }, (_, i) => 21 - audio.length + i))
	let end = 0
	for (const { at } of audio) {
		assert.ok(end <= at + 1000)
		end = Math.max(at, end) + 200
	}
	assert.deepEqual(finished, [])
})

test("healthy streaming restores the retry budget across isolated transient closes", t => {
	const { sockets, stream, tick, finished } = listener(t)
	const codes = [1006, 1006, 1006, 1006, 1006, 1006, 1001, 1005, 1011, 1012, 1013, 1014, 1006]
	let frame = 0
	for (const code of codes) {
		const socket = sockets.at(-1)
		socket.ready()
		for (let n = 0; n <= 150; n++) {
			stream.send(frame++)
			tick(200)
		}
		socket.onclose({ code })
		tick(400)
		assert.deepEqual(finished, [], `close ${code}`)
		assert.notEqual(sockets.at(-1), socket, `close ${code} should retry at the first delay`)
	}
	assert.deepEqual(sockets.flatMap(socket => socket.sent.slice(1).map(event => event.data)),
		Array.from({ length: frame }, (_, n) => n))
})

test("repeated ready then unavailable or 1006 exhausts a finite retry budget", t => {
	const { sockets, tick, finished } = listener(t)
	for (let n = 0; n < 10 && !finished.length; n++) {
		const socket = sockets[n]
		tick(n === 0 ? 0 : 17_000)
		socket.ready()
		if (n % 2) socket.onclose({ code: 1006 })
		else socket.receive({ type: "error", error: "unavailable" })
		tick(100)
		assert.equal(sockets.length, n + 1)
		tick(6000)
	}
	assert.ok(sockets.length > 1)
	assert.deepEqual(finished, ["unavailable"])
	assert.ok(sockets.every(socket => socket.readyState === 3))
})

for (const error of ["rate_limited", "backlog", "unauthorized", "duration", "invalid_request", "provider_error"]) {
	test("Live stops immediately on " + error, t => {
		const { sockets, tick, finished } = listener(t)
		sockets[0].receive({ type: "error", error })
		tick(56 * 60_000)
		assert.equal(sockets.length, 1)
		assert.deepEqual(finished, [error])
	})
}

test("aborting during recovery cancels the retry and the deadline", t => {
	const { run, sockets, tick, finished, stream } = listener(t)
	sockets[0].ready()
	stream.offline()
	stream.send(1)
	run.controller.abort()
	tick(56 * 60_000)
	assert.equal(sockets.length, 1)
	assert.equal(sockets[0].readyState, 3)
	assert.deepEqual(finished, [])
})

test("the 55-minute deadline survives a handoff and stops a pending retry", t => {
	const { sockets, tick, finished } = listener(t)
	sockets[0].ready()
	tick(54 * 60_000)
	sockets[0].receive({ type: "handoff" })
	sockets[1].ready()
	sockets[0].receive({ type: "done" })
	tick(59_900)
	sockets[1].onclose({ code: 1006 })
	tick(100)
	assert.deepEqual(finished, ["duration"])
	tick(20_000)
	assert.equal(sockets.length, 2)
})

test("an audio frame cannot extend Live after the deadline timer was delayed", t => {
	const { sockets, stream, finished } = listener(t)
	const [socket] = sockets
	socket.ready()
	const now = Date.now()
	t.mock.method(Date, "now", () => now + 55 * 60_000)
	stream.send(1)
	assert.equal(socket.sent.length, 1)
	assert.deepEqual(finished, ["duration"])
})

test("Realtime Translate keeps its original opening and ends after a lost socket", t => {
	const { sockets, tick, finished } = listener(t, "realtime")
	sockets[0].ready()
	assert.deepEqual(JSON.parse(sockets[0].sent[0].data), { mode: "realtime", lang: "en", token: "member" })
	sockets[0].onclose({ code: 1006 })
	tick(20_000)
	assert.equal(sockets.length, 1)
	assert.deepEqual(finished, ["unavailable"])
})
