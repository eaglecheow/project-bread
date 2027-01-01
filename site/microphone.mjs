const WORKLET_URL = new URL("./pcm-worklet.mjs", import.meta.url)
const FLUSH_TIMEOUT_MS = 500

export async function startMicrophone({ signal, onAudio, onError, openStream, malaysian = false }) {
	if (signal.aborted) throw signal.reason
	const context = new AudioContext()
	let finish
	const closed = new Promise(resolve => { finish = resolve })
	let phase = "starting"
	let tracks = []
	let source
	let worklet
	let flushTimeout

	function releaseTracks() {
		for (const track of tracks) {
			track.removeEventListener("ended", trackEnded)
			track.stop()
		}
		tracks = []
	}

	function close(error) {
		if (phase === "closed") return
		phase = "closed"
		clearTimeout(flushTimeout)
		signal.removeEventListener("abort", abort)
		context.removeEventListener("statechange", stateChanged)
		releaseTracks()
		source?.disconnect()
		if (worklet) {
			worklet.onprocessorerror = null
			worklet.port.onmessage = null
			worklet.port.close()
		}
		if (context.state !== "closed") void context.close().catch(() => {})
		finish(error)
	}

	function abort() {
		close(signal.reason)
	}

	function interrupt(error) {
		const started = phase === "listening" || phase === "stopping"
		close(error)
		if (started) onError(error)
	}

	function trackEnded() {
		interrupt(new Error("Microphone disconnected"))
	}

	function stateChanged() {
		if (context.state === "closed" || context.state === "interrupted" ||
			(context.state === "suspended" && phase === "listening")) {
			interrupt(new Error("Microphone audio was interrupted"))
		}
	}

	async function stop() {
		if (phase === "listening") {
			phase = "stopping"
			releaseTracks()
			flushTimeout = setTimeout(close, FLUSH_TIMEOUT_MS)
			worklet.port.postMessage("flush")
		}
		await closed
	}

	async function listen() {
		const permission = navigator.mediaDevices.getUserMedia({
			audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
		}).then(stream => {
			tracks = stream.getTracks()
			if (phase === "closed") {
				releaseTracks()
			} else {
				for (const track of tracks) {
					track.addEventListener("ended", trackEnded)
				}
				if (tracks.some(track => track.readyState === "ended")) trackEnded()
			}
			return stream
		})
		const [input] = await Promise.all([
			permission,
			context.resume(),
			context.audioWorklet.addModule(WORKLET_URL),
		])
		if (phase === "closed") return

		if (openStream) await openStream()
		if (phase === "closed") return
		source = context.createMediaStreamSource(input)
		worklet = new AudioWorkletNode(context, openStream ? "bread-pcm-stream" : "bread-pcm", {
			numberOfOutputs: 0,
			channelCount: 1,
			channelCountMode: "explicit",
			...(malaysian && !openStream ? { processorOptions: { malaysian: true } } : {}),
		})
		worklet.onprocessorerror = () => interrupt(new Error("Microphone processing failed"))
		worklet.port.onmessage = ({ data }) => {
			if (phase === "closed") return
			if (data === "stopped") close()
			else onAudio(data)
		}
		source.connect(worklet)
		phase = "listening"
		return { stop }
	}

	signal.addEventListener("abort", abort, { once: true })
	context.addEventListener("statechange", stateChanged)
	try {
		return await Promise.race([
			closed.then(error => { throw error }),
			listen(),
		])
	} catch (error) {
		close(error)
		throw error
	}
}
