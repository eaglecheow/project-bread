import { excerpts } from "./caption-context.mjs"

const retryDelays = [400, 800, 1600, 3200]
const transientCloses = new Set([1001, 1005, 1006, 1011, 1012, 1013, 1014])
const healthyMs = 30_000
const maxHealthyPauseMs = 1000
const maxDuration = 55 * 60_000
const frameMs = 200
const maxQueuedFrames = 18
const maxLeadMs = 400

export function openStream(url, run, { active, receiver, status, finish }) {
	const { signal } = run.controller
	const live = run.mode === "live"
	const opening = () => JSON.stringify({
		token: run.session.token, mode: run.mode, lang: run.language, speech: run.speech,
		handoff: live || undefined,
		earlierSpeech: run.transcript ? excerpts(run.transcript) : undefined,
	})
	let resolveReady
	const ready = new Promise(resolve => { resolveReady = resolve })
	const frames = []
	const deferred = []
	let current
	let previous
	let retry
	let failures = 0
	let gap = false
	let flushed = false
	let finalError
	const expiresAt = Date.now() + maxDuration
	const deadline = live && setTimeout(() => finish("duration"), maxDuration)

	function close(transport) {
		if (transport.phase === "closed") return
		transport.phase = "closed"
		const { socket, timer } = transport
		clearTimeout(timer)
		socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
		socket.close()
	}

	function retire(transport) {
		if (!transport) return
		if (transport === current) current = undefined
		if (transport === previous) previous = undefined
		close(transport)
	}

	signal.addEventListener("abort", () => {
		clearTimeout(deadline)
		clearTimeout(retry)
		retire(previous)
		retire(current)
		frames.length = 0
		deferred.length = 0
		resolveReady()
	}, { once: true })

	function withinRun() {
		if (!active()) return false
		if (live && Date.now() >= expiresAt) {
			finish("duration")
			return false
		}
		return true
	}

	function listeningTransport() {
		const transport = previous?.phase === "listening" ? previous : current
		if (transport?.phase === "listening") return transport
	}

	function completeHandoff() {
		retire(previous)
		for (const { receive, message } of deferred) receive(message)
		deferred.length = 0
	}

	function settle(transport, error) {
		if (transport === current && previous?.phase === "listening") return retire(transport)
		finalError ??= error
		if (transport === previous) {
			const interrupted = transport.phase === "interrupted"
			completeHandoff()
			if (current?.phase === "closed") finish(finalError)
			else if (run.phase === "finishing" && (!current || current.phase === "opening")) finish("unavailable")
			else if (interrupted && !current && retry === undefined) finish("unavailable")
			return
		}
		if (!previous) return finish(finalError)
		close(transport)
	}

	function recover(transport) {
		if (!live) return finish("unavailable")
		if (run.phase === "finishing") return settle(transport, "unavailable")
		if (transport.audioEnd) gap = true
		if (transport === previous) completeHandoff()
		else retire(transport)
		retryStream()
	}

	function retryStream() {
		const listening = listeningTransport()?.socket.readyState === WebSocket.OPEN
		if (!listening) status("streamReconnecting")
		else if (gap) status("streamGap")
		if (current || retry !== undefined) return
		if (failures === retryDelays.length) {
			if (!listening && previous?.phase !== "interrupted") finish("unavailable")
			return
		}
		retry = setTimeout(() => {
			retry = undefined
			connect()
		}, retryDelays[failures++])
	}

	function interrupt(transport) {
		if (previous && transport === current) return recover(transport)
		clearTimeout(transport.timer)
		transport.phase = "interrupted"
		transport.timer = setTimeout(transport.lost, 2200)
		if (transport === current) current = undefined
		previous = transport
		if (transport.audioEnd) gap = true
		if (run.phase !== "finishing") retryStream()
	}

	function drain(transport) {
		clearTimeout(transport.timer)
		transport.phase = "draining"
		transport.timer = setTimeout(transport.lost, 14_000)
		transport.socket.send("stop")
	}

	function pump() {
		if (!withinRun()) return
		const transport = listeningTransport()
		if (!transport) return
		clearTimeout(transport.timer)
		const { socket, lost } = transport
		if (socket.readyState !== WebSocket.OPEN) return lost()
		if (socket.bufferedAmount > 96_000) return finish("backlog")
		while (frames.length) {
			const now = performance.now()
			const delay = transport.audioEnd - now - maxLeadMs
			if (delay > 0) {
				transport.timer = setTimeout(pump, Math.ceil(delay))
				return
			}
			if (transport.healthySince === undefined || now > transport.audioEnd + maxHealthyPauseMs) {
				transport.healthySince = now
			}
			transport.audioEnd = Math.max(now, transport.audioEnd) + frameMs
			socket.send(frames.shift())
			if (transport === current && now - transport.healthySince >= healthyMs) failures = 0
		}
		if (flushed) drain(transport)
	}

	function connect() {
		if (run.phase === "finishing" || !withinRun()) return
		let socket
		try {
			socket = new WebSocket(url)
		} catch {
			return finish("unavailable")
		}
		const valid = () => (current === transport || previous === transport) && transport.phase !== "closed" && withinRun()
		const lost = () => {
			if (valid()) recover(transport)
		}
		const transport = {
			socket, lost, phase: "opening", timer: setTimeout(lost, 18_000), audioEnd: 0,
			receive: receiver(),
		}
		current = transport
		socket.onopen = () => {
			if (valid() && run.phase !== "finishing") socket.send(opening())
		}
		socket.onerror = lost
		socket.onclose = ({ code }) => {
			if (!valid()) return
			if (code === 1006 || (live && (transientCloses.has(code) || transport === previous || run.phase === "finishing"))) {
				return recover(transport)
			}
			finish("unavailable")
		}
		socket.onmessage = ({ data }) => {
			if (!valid()) return
			if (run.phase === "finishing" && transport.phase === "opening") return retire(transport)
			try {
				const message = JSON.parse(data)
				const { type, error } = message
				if (type === "error") {
					if (error === "unavailable") return recover(transport)
					return finish(error || "invalid_request")
				}
				if (type === "ready" && transport.phase === "opening") {
					clearTimeout(transport.timer)
					transport.phase = "listening"
					if (previous?.phase === "listening") drain(previous)
					else status(gap ? "streamGap" : "")
					resolveReady()
					return pump()
				}
				if (type === "handoff" && live && transport.phase === "listening") {
					if (run.phase === "finishing" || previous) return
					previous = transport
					return connect()
				}
				if (type === "interrupted" && live && ["listening", "draining"].includes(transport.phase)) {
					return interrupt(transport)
				}
				if (type === "done" && ["draining", "interrupted"].includes(transport.phase)) {
					return settle(transport)
				}
				if (transport.phase === "opening" || typeof message.text !== "string") return finish("invalid_request")
				if (previous && current === transport) {
					if (deferred.length >= 64) return finish("backlog")
					deferred.push({ receive: transport.receive, message })
				} else transport.receive(message)
			} catch {
				finish("invalid_request")
			}
		}
	}

	connect()
	return {
		ready,
		get listening() {
			const transport = listeningTransport()
			return !!transport && (!live || transport.socket.readyState === WebSocket.OPEN)
		},
		send(audio) {
			if (!live) {
				if (current.socket.bufferedAmount > 96_000) return finish("backlog")
				if (current.socket.readyState !== WebSocket.OPEN) return finish("unavailable")
				return current.socket.send(audio)
			}
			if (frames.length === maxQueuedFrames) {
				frames.shift()
				gap = true
				if (this.listening) status("streamGap")
			}
			frames.push(audio)
			pump()
		},
		stop() {
			clearTimeout(retry)
			if (!listeningTransport()) {
				retire(current)
				frames.length = 0
				finalError = "unavailable"
				if (!previous) finish(finalError)
				return
			}
			if (previous?.phase === "listening") {
				retire(current)
				current = previous
				previous = undefined
			}
			flushed = true
			pump()
		},
		offline() {
			previous?.lost()
			current?.lost()
		},
	}
}
