const maxDeferredText = 1024

function collecting(quiet = 0) {
	return { item: undefined, frames: 0, active: 0, activeAtRearm: 0, quiet, lastDelta: { frames: 0, active: 0 } }
}

function isActive(data) {
	const pcm = new DataView(data)
	const threshold = (pcm.byteLength / 2) * 260 ** 2
	let power = 0
	for (let offset = 0; offset < pcm.byteLength; offset += 2) {
		const sample = pcm.getInt16(offset, true)
		power += sample * sample
		if (power >= threshold) return true
	}
	return false
}

export function liveInput({ append, commit, deliver, finish, signal }) {
	let state = collecting()
	let pending
	let mayCut = true
	const completed = new Set()
	signal.addEventListener("abort", () => clearTimeout(pending?.timeout))

	function cut() {
		const timeout = setTimeout(() => finish("unavailable"), 12_000)
		pending = { item: state.item, deltas: [], length: 0, timeout }
		state = collecting(state.quiet)
		mayCut = false
		commit()
	}

	function maybeCut() {
		if (pending || !mayCut || state.frames < 25) return
		const paused = state.active - state.activeAtRearm >= 8 && state.quiet >= 2
		const activeSinceDelta = state.active - Math.max(state.lastDelta.active, state.activeAtRearm)
		const stalled = state.frames - state.lastDelta.frames >= 20 && activeSinceDelta >= 10
		if (paused || stalled) cut()
	}

	function forwardDelta(event, position) {
		if (position) {
			if (state.item !== undefined && state.item !== event.item_id) return
			state.item = event.item_id
			if (event.delta.trim()) state.lastDelta = position
		}
		deliver(event, false)
	}

	function committed(item) {
		if (!pending || typeof item !== "string" || completed.has(item) || pending.item === item) return
		pending.item = item
		pending.deltas = pending.deltas.filter(({ event, length }) => {
			if (event.item_id !== item) return true
			pending.length -= length
			if (!signal.aborted) forwardDelta(event)
			return false
		})
	}

	return {
		append(data) {
			append(data)
			state.frames++
			if (isActive(data)) {
				if (!mayCut && state.quiet >= 5) {
					mayCut = true
					state.activeAtRearm = state.active
				}
				state.active++
				state.quiet = 0
			} else {
				state.quiet++
			}
			maybeCut()
		},
		delta(event) {
			if (completed.has(event.item_id)) return
			if (typeof event.delta !== "string") return finish("unavailable")
			if (event.delta.trim()) mayCut = true
			const position = { frames: state.frames, active: state.active }
			if (!pending) return forwardDelta(event, position)
			if (pending.item !== undefined && event.item_id === pending.item) return forwardDelta(event)
			const length = Math.max(1, event.delta.length)
			if (pending.length + length > maxDeferredText) return finish("backlog")
			pending.length += length
			const { type, item_id, delta } = event
			pending.deltas.push({ event: { type, item_id, delta }, length, position })
		},
		committed,
		complete(event, stopping) {
			const { item_id } = event
			if (!pending || completed.has(item_id) || (pending.item !== undefined && pending.item !== item_id)) return
			committed(item_id)
			if (signal.aborted) return
			clearTimeout(pending.timeout)
			completed.add(item_id)
			const { deltas } = pending
			pending = undefined
			if (stopping && !state.frames) return deliver(event, true)
			if (event.transcript.trim()) mayCut = true
			deliver(event, false)
			for (const { event, position } of deltas) {
				if (signal.aborted) return
				forwardDelta(event, position)
			}
			if (signal.aborted) return
			if (stopping) cut()
			else maybeCut()
		},
		stop() {
			if (pending) return
			if (state.frames) return cut()
			deliver(undefined, true)
		},
	}
}
