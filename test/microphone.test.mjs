import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { test } from "node:test"
import { runInNewContext } from "node:vm"
import { startMicrophone } from "../site/microphone.mjs"

const workletSource = await readFile(new URL("../site/pcm-worklet.mjs", import.meta.url), "utf8")
const RATE = 16000
const malaysian = { processorOptions: { malaysian: true } }

function capture(rate = RATE, processorName = "bread-pcm", options) {
	const messages = []
	let processor
	runInNewContext(workletSource, {
		sampleRate: rate,
		AudioWorkletProcessor: class {
			port = { postMessage: message => messages.push(message) }
		},
		registerProcessor(name, Worklet) {
			if (processorName === name) processor = new Worklet(options)
		},
	})
	let position = 0

	return {
		feed(seconds, signal = () => 0) {
			const end = position + Math.round(seconds * rate)
			while (position < end) {
				const block = new Float32Array(Math.min(128, end - position))
				for (let index = 0; index < block.length; index++) block[index] = signal(position++)
				processor.process([[block]])
			}
		},
		flush() {
			processor.port.onmessage({ data: "flush" })
		},
		messages,
	}
}

function readWav(buffer) {
	const bytes = Buffer.from(buffer)
	assert.equal(bytes.toString("ascii", 0, 4), "RIFF")
	assert.equal(bytes.readUint32LE(4), bytes.length - 8)
	assert.equal(bytes.toString("ascii", 8, 16), "WAVEfmt ")
	assert.equal(bytes.readUint32LE(16), 16)
	assert.equal(bytes.readUint16LE(20), 1)
	assert.equal(bytes.readUint16LE(22), 1)
	assert.equal(bytes.readUint32LE(24), 16000)
	assert.equal(bytes.readUint32LE(28), 32000)
	assert.equal(bytes.readUint16LE(32), 2)
	assert.equal(bytes.readUint16LE(34), 16)
	assert.equal(bytes.toString("ascii", 36, 40), "data")
	assert.equal(bytes.readUint32LE(40), bytes.length - 44)
	const samples = new Int16Array((bytes.length - 44) / 2)
	for (let index = 0; index < samples.length; index++) {
		samples[index] = bytes.readInt16LE(44 + index * 2)
	}
	return samples
}

test("streaming sends continuous 200 ms PCM16LE at 24 kHz with silence and a padded final frame", () => {
	for (const rate of [44_100, 48_000]) {
		const mic = capture(rate, "bread-pcm-stream")
		mic.feed(0.2)
		mic.feed(0.2, () => -1)
		mic.feed(0.05, () => 0.5)
		mic.flush()
		mic.flush()
		assert.equal(mic.messages.length, 4)
		const [quiet, full, tail, stopped] = mic.messages
		for (const frame of [quiet, full, tail]) assert.equal(frame.byteLength, 9600)
		assert.ok(Buffer.from(quiet).every(value => value === 0))
		assert.equal(Buffer.from(full).readInt16LE(9598), -32768)
		assert.equal(Buffer.from(tail).readInt16LE(2398), 16384)
		assert.ok(Buffer.from(tail).subarray(2400).every(value => value === 0))
		assert.equal(stopped, "stopped")
	}
})

test("a quiet microphone posts no audio, including on flush", () => {
	for (const options of [undefined, malaysian]) {
		const mic = capture(RATE, "bread-pcm", options)
		mic.feed(20, index => index % 2 ? 0.003 : -0.003)
		mic.flush()
		assert.deepEqual(mic.messages, ["stopped"])
	}
})

test("a short burst is kept with pre-roll and sent after a pause", () => {
	const mic = capture()
	mic.feed(2, index => index % 2 ? 0.003 : -0.003)
	mic.feed(0.08, () => 0.25)
	assert.equal(mic.messages.length, 0)
	mic.feed(0.7)
	assert.equal(mic.messages.length, 1)
	const pcm = readWav(mic.messages[0])
	const voiceStart = pcm.findIndex(sample => sample === 8192)
	assert.ok(voiceStart > 0 && voiceStart <= RATE * 0.3)
	assert.ok(pcm[voiceStart - 1] !== 0)
	assert.equal(pcm.filter(sample => sample === 8192).length, RATE * 0.08)
	assert.ok(pcm.length < RATE * 0.6)
	mic.flush()
	assert.equal(mic.messages.length, 2)
	assert.equal(mic.messages.at(-1), "stopped")
})

test("continuous capture splits long speech without losing or repeating samples", () => {
	const mic = capture(48000)
	const voice = sample => 0.25 + (sample % 137) / 1024
	mic.feed(13, input => voice(Math.floor(input / 3)))
	assert.ok(mic.messages.length >= 1)
	mic.flush()
	mic.flush()
	assert.equal(mic.messages.at(-1), "stopped")

	let position = 0
	for (const message of mic.messages.slice(0, -1)) {
		const pcm = readWav(message)
		assert.ok(pcm.length > 0 && pcm.length <= RATE * 6)
		for (const sample of pcm) {
			assert.equal(sample, Math.round(voice(position++) * 32767))
		}
	}
	assert.equal(position, RATE * 13)
	assert.equal(readWav(mic.messages[0]).length, RATE * 6)
})

test("Standard keeps a short hesitation inside a sentence before the last second", () => {
	const mic = capture()
	mic.feed(4.3, () => 0.25)
	mic.feed(0.28)
	mic.feed(0.4, () => -0.5)
	assert.equal(mic.messages.length, 0)
	mic.flush()
	assert.equal(readWav(mic.messages[0]).length, RATE * 4.98)
	assert.equal(mic.messages[1], "stopped")
})

test("Standard cuts at a short pause near six seconds and keeps both sides once", () => {
	const mic = capture()
	mic.feed(5.2, () => 0.25)
	mic.feed(0.18)
	mic.feed(1.4, () => -0.5)
	mic.flush()
	assert.equal(mic.messages.length, 3)
	const [before, after] = mic.messages.slice(0, -1).map(readWav)
	assert.ok(before.length >= RATE * 5.2 && before.length <= RATE * 5.38)
	const pcm = new Int16Array(before.length + after.length)
	pcm.set(before)
	pcm.set(after, before.length)
	const expected = new Int16Array(RATE * 6.78)
	expected.fill(8192, 0, RATE * 5.2)
	expected.fill(-16384, RATE * 5.38)
	assert.deepEqual(pcm, expected)
})

test("Malaysian Mandarin can send the first clip at a longer pause from 2.5 seconds", () => {
	const mic = capture(RATE, "bread-pcm", malaysian)
	const standard = capture()
	for (const input of [mic, standard]) {
		input.feed(2.36, () => 0.25)
		input.feed(0.12)
		assert.equal(input.messages.length, 0)
		input.feed(0.02)
	}
	assert.equal(standard.messages.length, 0)
	assert.equal(mic.messages.length, 1)
	assert.equal(readWav(mic.messages[0]).length, 2.5 * RATE)
	mic.feed(2.36, () => -0.25)
	mic.feed(0.14)
	assert.equal(mic.messages.length, 1)
	mic.flush()
	const rest = readWav(mic.messages[1])
	assert.equal(rest.filter(sample => sample === -8192).length, 2.36 * RATE)
})

test("the first Malaysian Mandarin clip needs 120 ms of quiet before the last second", () => {
	const mic = capture(RATE, "bread-pcm", malaysian)
	mic.feed(3, () => 0.25)
	mic.feed(0.1)
	assert.equal(mic.messages.length, 0)
	mic.feed(0.02)
	assert.equal(mic.messages.length, 1)
	assert.equal(readWav(mic.messages[0]).length, 3.12 * RATE)
})

test("Malaysian Mandarin releases at five seconds when the quiet starts earlier", () => {
	const mic = capture(RATE, "bread-pcm", malaysian)
	mic.feed(4.92, () => 0.25)
	mic.feed(0.06)
	assert.equal(mic.messages.length, 0)
	mic.feed(0.02)
	assert.equal(mic.messages.length, 1)
	assert.equal(readWav(mic.messages[0]).length, 5 * RATE)
})

test("Malaysian Mandarin counts only contiguous quiet toward a short pause", () => {
	const mic = capture(RATE, "bread-pcm", malaysian)
	mic.feed(5.12, () => 0.25)
	mic.feed(0.04)
	mic.feed(0.02, () => 0.009)
	mic.feed(0.04)
	assert.equal(mic.messages.length, 0)
	mic.feed(0.02)
	assert.equal(mic.messages.length, 1)
	assert.equal(readWav(mic.messages[0]).length, 5.24 * RATE)
})

test("successive Malaysian Mandarin cuts preserve continuous audio and fall back at six seconds", () => {
	const mic = capture(RATE, "bread-pcm", malaysian)
	const signal = index => {
		if (index >= 5 * RATE && index < 5.06 * RATE) return 0.007
		if (index >= 10.48 * RATE && index < 10.54 * RATE) return 0.004
		if (index >= 16 * RATE && index < 16.06 * RATE) return 0.009
		return 0.25 + (index % 137) / 1024
	}
	mic.feed(17, signal)
	assert.equal(mic.messages.length, 3)
	mic.flush()
	mic.flush()
	assert.equal(mic.messages.at(-1), "stopped")
	const chunks = mic.messages.slice(0, -1).map(readWav)
	assert.deepEqual(chunks.map(chunk => chunk.length), [5.06, 5.48, 6, 0.46].map(seconds => seconds * RATE))
	let position = 0
	for (const chunk of chunks) {
		for (const sample of chunk) assert.equal(sample, Math.round(signal(position++) * 32767))
	}
	assert.equal(position, 17 * RATE)
})

test("Standard releases short pauses at 60 ms for Malaysian Mandarin and 120 ms by default", () => {
	const standard = capture()
	const mic = capture(RATE, "bread-pcm", malaysian)
	for (const input of [standard, mic]) {
		input.feed(5.2, () => 0.25)
		input.feed(0.04, () => 0.003)
		assert.equal(input.messages.length, 0)
		input.feed(0.02, () => 0.003)
	}
	assert.equal(mic.messages.length, 1)
	assert.equal(readWav(mic.messages[0]).length, 5.26 * RATE)
	standard.feed(0.04, () => 0.003)
	assert.equal(standard.messages.length, 0)
	standard.feed(0.02, () => 0.003)
	assert.equal(standard.messages.length, 1)
	assert.equal(readWav(standard.messages[0]).length, 5.32 * RATE)
})

test("a pause after a quiet cut keeps the request interval and the last voice's post-roll", () => {
	const mic = capture(RATE, "bread-pcm", malaysian)
	mic.feed(5.2, () => 0.25)
	mic.feed(0.06)
	assert.equal(mic.messages.length, 1)
	mic.feed(0.66, () => -0.25)
	mic.feed(0.08, () => 0.003)
	mic.feed(1.74)
	assert.equal(mic.messages.length, 1)
	mic.feed(0.02)
	assert.equal(mic.messages.length, 2)
	const head = readWav(mic.messages[0])
	const tail = readWav(mic.messages[1])
	assert.equal(head.length + tail.length, 6.04 * RATE)
	assert.equal(tail.filter(sample => sample === -8192).length, 0.66 * RATE)
})

test("44.1 kHz input flushes a partial frame once and clips both PCM limits", () => {
	const mic = capture(44100)
	mic.feed(0.05, () => -1.5)
	mic.feed(0.06, () => 1.5)
	assert.equal(mic.messages.length, 0)
	mic.flush()
	mic.feed(1, () => 0.25)
	mic.flush()
	assert.equal(mic.messages.length, 2)
	assert.equal(mic.messages[1], "stopped")
	const pcm = readWav(mic.messages[0])
	assert.equal(pcm.length, 1760)
	assert.ok(pcm.subarray(0, 800).every(sample => sample === -32768))
	assert.ok(pcm.subarray(800).every(sample => sample === 32767))
})

test("frequent pauses do not push caption chunks past the normal request budget", () => {
	const mic = capture()
	mic.feed(60, sample => sample % RATE < RATE * 0.2 ? 0.25 : 0)
	mic.flush()
	const chunks = mic.messages.slice(0, -1).map(readWav)
	assert.ok(chunks.length <= 25)
	assert.ok(chunks[0].length < RATE)
	const voiceSamples = chunks.reduce((count, pcm) => {
		return count + pcm.filter(sample => sample === 8192).length
	}, 0)
	assert.equal(voiceSamples, 60 * RATE * 0.2)
})

function mockBrowser(t, permission) {
	const state = { requests: 0 }
	const track = new class extends EventTarget {
		readyState = "live"
		stop() { this.readyState = "ended" }
	}()
	const stream = { getTracks: () => [track] }
	const source = {
		connect() { state.connected = true },
		disconnect() { state.connected = false },
	}

	const globals = {
		navigator: {
			mediaDevices: {
				getUserMedia() {
					state.requests++
					return permission ? permission.then(() => stream) : Promise.resolve(stream)
				},
			},
		},
		AudioContext: class extends EventTarget {
			state = "suspended"
			audioWorklet = {
				addModule: async url => { state.url = url },
			}
			constructor() {
				super()
				state.context = this
			}
			async resume() { this.state = "running" }
			async close() { this.state = "closed" }
			createMediaStreamSource() { return source }
		},
		AudioWorkletNode: class {
			port = {
				postMessage: message => { state.sent.push(message) },
				close: () => { state.portClosed = true },
			}
			constructor(_context, name, options) {
				state.node = this
				state.name = name
				state.options = options
			}
		},
	}

	for (const [name, value] of Object.entries(globals)) {
		const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
		Object.defineProperty(globalThis, name, { value, configurable: true })
		t.after(() => {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor)
			else delete globalThis[name]
		})
	}
	state.track = track
	state.sent = []
	return state
}

test("only the Malaysian Mandarin flag reaches Standard after microphone permission", async t => {
	const permission = Promise.withResolvers()
	const browser = mockBrowser(t, permission.promise)
	const controller = new AbortController()
	const start = startMicrophone({
		signal: controller.signal,
		malaysian: true,
		onAudio: assert.fail,
		onError: assert.fail,
	})
	await new Promise(setImmediate)
	assert.equal(browser.node, undefined)
	permission.resolve()
	await start
	assert.equal(browser.name, "bread-pcm")
	assert.deepEqual(browser.options.processorOptions, { malaysian: true })
	controller.abort()
})

test("streaming waits for microphone permission and the server before sending audio", async t => {
	const permission = Promise.withResolvers()
	const ready = Promise.withResolvers()
	const openStream = t.mock.fn(() => ready.promise)
	const browser = mockBrowser(t, permission.promise)
	const controller = new AbortController()
	const start = startMicrophone({
		signal: controller.signal,
		openStream,
		malaysian: true,
		onAudio: assert.fail,
		onError: assert.fail,
	})
	await new Promise(setImmediate)
	assert.equal(browser.connected, undefined)
	assert.equal(openStream.mock.callCount(), 0)
	permission.resolve()
	await new Promise(setImmediate)
	assert.equal(openStream.mock.callCount(), 1)
	assert.equal(browser.connected, undefined)
	ready.resolve()
	await start
	assert.equal(browser.connected, true)
	assert.equal(browser.name, "bread-pcm-stream")
	assert.equal("processorOptions" in browser.options, false)
	controller.abort()
	assert.equal(browser.track.readyState, "ended")
})

test("Stop turns off the track before delivering the final chunk and waits for it once", async t => {
	const browser = mockBrowser(t)
	const audio = []
	const { stop } = await startMicrophone({
		signal: new AbortController().signal,
		onAudio: chunk => audio.push(chunk),
		onError: assert.fail,
	})
	assert.equal(browser.track.readyState, "live")
	assert.equal(browser.name, "bread-pcm")
	assert.equal(browser.options.numberOfOutputs, 0)
	assert.equal("processorOptions" in browser.options, false)
	assert.equal(browser.url.href, new URL("../site/pcm-worklet.mjs", import.meta.url).href)
	const stops = Promise.all([stop(), stop()])
	assert.equal(browser.track.readyState, "ended")
	assert.deepEqual(browser.sent, ["flush"])
	const chunk = new ArrayBuffer(48)
	browser.node.port.onmessage({ data: chunk })
	browser.node.port.onmessage({ data: "stopped" })
	await stops
	assert.deepEqual(audio, [chunk])
	assert.equal(browser.context.state, "closed")
	assert.equal(browser.connected, false)
	assert.equal(browser.portClosed, true)
})

test("aborting during permission rejects startup immediately and closes a late stream", async t => {
	const { promise, resolve } = Promise.withResolvers()
	const browser = mockBrowser(t, promise)
	const controller = new AbortController()
	const start = startMicrophone({
		signal: controller.signal,
		onAudio: assert.fail,
		onError: assert.fail,
	})
	assert.equal(browser.requests, 1)
	controller.abort()
	await assert.rejects(start, { name: "AbortError" })
	assert.equal(browser.context.state, "closed")
	resolve()
	await promise
	await Promise.resolve()
	assert.equal(browser.track.readyState, "ended")
	assert.equal(browser.connected, undefined)
})

test("aborting an active capture releases the mic and drops pending audio", async t => {
	const browser = mockBrowser(t)
	const controller = new AbortController()
	const { stop } = await startMicrophone({
		signal: controller.signal,
		onAudio: assert.fail,
		onError: assert.fail,
	})
	const queuedMessage = browser.node.port.onmessage
	controller.abort()
	queuedMessage({ data: new ArrayBuffer(48) })
	await stop()
	assert.equal(browser.track.readyState, "ended")
	assert.equal(browser.context.state, "closed")
	assert.deepEqual(browser.sent, [])
})

test("a disconnected microphone closes capture and reports one interruption", async t => {
	const browser = mockBrowser(t)
	const controller = new AbortController()
	const errors = []
	const { stop } = await startMicrophone({
		signal: controller.signal,
		onAudio: assert.fail,
		onError: error => errors.push(error),
	})
	browser.track.dispatchEvent(new Event("ended"))
	await stop()
	controller.abort()
	assert.equal(browser.track.readyState, "ended")
	assert.equal(browser.context.state, "closed")
	assert.equal(errors.length, 1)
	assert.ok(errors[0] instanceof Error)
})

test("permission denial rejects startup and closes the audio context", async t => {
	const { promise, reject } = Promise.withResolvers()
	const browser = mockBrowser(t, promise)
	const start = startMicrophone({
		signal: new AbortController().signal,
		onAudio: assert.fail,
		onError: assert.fail,
	})
	reject(new DOMException("Permission denied", "NotAllowedError"))
	await assert.rejects(start, { name: "NotAllowedError" })
	assert.equal(browser.context.state, "closed")
	assert.equal(browser.connected, undefined)
})

test("an already-aborted request does not ask for microphone permission", async t => {
	const browser = mockBrowser(t)
	await assert.rejects(startMicrophone({
		signal: AbortSignal.abort(),
		onAudio: assert.fail,
		onError: assert.fail,
	}), { name: "AbortError" })
	assert.equal(browser.requests, 0)
	assert.equal(browser.context, undefined)
})
