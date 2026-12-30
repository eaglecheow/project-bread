const RATE = 16000
const FRAME = RATE * 0.02
const PRE_ROLL = RATE * 0.2
const POST_ROLL = RATE * 0.12
const PAUSE = RATE * 0.45
const MIN_INTERVAL = RATE * 2.5
const MAX_LENGTH = RATE * 6
const VOICE_POWER = 0.008 ** 2
const WAV_TAGS = [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]]

function encodeWav(samples, length) {
	const buffer = new ArrayBuffer(44 + length * 2)
	const wav = new DataView(buffer)
	for (const [offset, tag] of WAV_TAGS) {
		for (let index = 0; index < tag.length; index++) {
			wav.setUint8(offset + index, tag.charCodeAt(index))
		}
	}
	wav.setUint32(4, buffer.byteLength - 8, true)
	wav.setUint32(16, 16, true)
	wav.setUint16(20, 1, true)
	wav.setUint16(22, 1, true)
	wav.setUint32(24, RATE, true)
	wav.setUint32(28, RATE * 2, true)
	wav.setUint16(32, 2, true)
	wav.setUint16(34, 16, true)
	wav.setUint32(40, length * 2, true)
	for (let index = 0; index < length; index++) {
		wav.setInt16(44 + index * 2, samples[index], true)
	}
	return buffer
}

class PcmWorklet extends AudioWorkletProcessor {
	samples = new Int16Array(MAX_LENGTH)
	length = 0
	voiceEnd = 0
	position = 0
	lastChunk = -MIN_INTERVAL
	frameLength = 0
	framePower = 0
	resampleWeight = sampleRate
	resampleSum = 0
	stopped = false

	constructor() {
		super()
		this.port.onmessage = ({ data }) => {
			if (data !== "flush" || this.stopped) return
			this.stopped = true
			if (this.frameLength) this.finishFrame()
			if (this.voiceEnd) {
				this.emit(Math.min(this.length, this.voiceEnd + POST_ROLL))
			}
			this.port.postMessage("stopped")
		}
	}

	process([channels]) {
		if (this.stopped) return false
		if (!channels[0]) return true

		for (const sample of channels[0]) {
			let weight = RATE
			while (weight >= this.resampleWeight) {
				this.resampleSum += sample * this.resampleWeight
				this.pushSample(this.resampleSum / sampleRate)
				weight -= this.resampleWeight
				this.resampleWeight = sampleRate
				this.resampleSum = 0
			}
			this.resampleSum += sample * weight
			this.resampleWeight -= weight
		}
		return true
	}

	pushSample(sample) {
		const clipped = Math.max(-1, Math.min(1, sample))
		this.samples[this.length++] = Math.round(clipped * (clipped < 0 ? 0x8000 : 0x7fff))
		this.position++
		this.framePower += sample * sample
		this.frameLength++
		if (this.frameLength === FRAME) this.finishFrame()
	}

	finishFrame() {
		if (this.framePower >= VOICE_POWER * this.frameLength) this.voiceEnd = this.length
		this.frameLength = 0
		this.framePower = 0

		if (this.length === MAX_LENGTH) {
			this.emit(this.length)
			this.length = 0
			return
		}
		if (this.voiceEnd && this.length - this.voiceEnd >= PAUSE &&
			this.position - this.lastChunk >= MIN_INTERVAL) {
			this.emit(this.voiceEnd + POST_ROLL)
		}
		if (!this.voiceEnd && this.length > PRE_ROLL) {
			this.samples.copyWithin(0, this.length - PRE_ROLL, this.length)
			this.length = PRE_ROLL
		}
	}

	emit(length) {
		const buffer = encodeWav(this.samples, length)
		this.port.postMessage(buffer, [buffer])
		this.voiceEnd = 0
		this.lastChunk = this.position
	}
}

registerProcessor("bread-pcm", PcmWorklet)
