export function wav(frames = 1_600, lastSample = -257) {
	const bytes = new ArrayBuffer(44 + frames * 2)
	const header = new DataView(bytes)
	const encoder = new TextEncoder()
	for (const [offset, name] of [[0, "RIFF"], [8, "WAVE"], [12, "fmt "], [36, "data"]]) {
		new Uint8Array(bytes, offset, 4).set(encoder.encode(name))
	}
	header.setUint32(4, bytes.byteLength - 8, true)
	header.setUint32(16, 16, true)
	header.setUint16(20, 1, true)
	header.setUint16(22, 1, true)
	header.setUint32(24, 16_000, true)
	header.setUint32(28, 32_000, true)
	header.setUint16(32, 2, true)
	header.setUint16(34, 16, true)
	header.setUint32(40, bytes.byteLength - 44, true)
	if (frames) header.setInt16(bytes.byteLength - 2, lastSample, true)
	return bytes
}
