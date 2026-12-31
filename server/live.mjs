import { Converter } from "opencc-js"
import { translate } from "./caption.mjs"
import { liveCorrections } from "./hwmr.mjs"

const chinese = {
	"zh-Hans": Converter({ from: "tw", to: "cn" }),
	"zh-Hant": Converter({ from: "cn", to: "tw" }),
}
const chineseContextLength = 16

function substantial(text, minimum = 5) {
	return (text.match(/\p{Script=Han}/gu) ?? []).length >= minimum ||
		(text.match(/\p{Script=Latin}+|\p{N}+(?:[.,]\p{N}+)*/gu) ?? []).length >= 3
}

const abbreviation = /\b(?:[A-Z]|Mr|Mrs|Ms|Dr|Prof|Rev|Sr|Jr)\.\s*$/u

function englishBoundary(text) {
	let end = 0
	for (const mark of text.matchAll(/[.!?。！？,，;；:：、]+["'”’」』)）]*\s*/gu)) {
		if (/^[.,:，：]/.test(mark[0]) && /\p{N}/u.test(text[mark.index - 1])) {
			if (mark.index + 1 === text.length || /\p{N}/u.test(text[mark.index + 1])) continue
		}
		if (mark[0].startsWith(".") && abbreviation.test(text.slice(0, mark.index + 1))) continue
		end = mark.index + mark[0].length
	}
	return end && substantial(text.slice(0, end)) ? end : 0
}

function untranslatedSuffix(transcript, sent) {
	if (sent) {
		transcript = transcript.trimStart()
		sent = sent.trimStart()
	}
	if (transcript.startsWith(sent)) return transcript.slice(sent.length)
	const letters = /[\p{L}\p{M}\p{N}]/gu
	const prefix = sent.match(letters) ?? []
	let index = 0
	for (const match of transcript.matchAll(letters)) {
		if (index === prefix.length) return transcript.slice(match.index)
		if (match[0].toLowerCase() !== prefix[index++].toLowerCase()) return null
	}
	return index === prefix.length ? "" : null
}

export function liveTranslation(lang, key, signal, send, finish, { hints, hwmr } = {}) {
	const convert = chinese[lang]
	const correct = liveCorrections(hwmr, lang, convert)
	let pending = ""
	let first = 0
	let updated = 0
	let next = 0
	let started = false
	let appendPunctuation = false
	let previous
	let rawTail = ""
	let shownTail = []
	let translating = false
	let timer
	let complete = false
	let item
	let draft = ""
	signal.addEventListener("abort", () => clearTimeout(timer))

	function joinSegment(left, right) {
		if (lang !== "ms" && /[\p{Script=Latin}\p{N}]$/u.test(left) && /^[\p{Script=Latin}\p{N}]/u.test(right)) {
			return left + " " + right
		}
		return left + right
	}

	function directDelta(text) {
		const source = rawTail + text
		const converted = [...convert(source)]
		const withoutNewText = [...convert(rawTail)]
		for (const [index, point] of withoutNewText.entries()) {
			if (converted[index] === point) converted[index] = shownTail[index]
		}
		const corrected = correct(converted.join(""))
		const shown = [...corrected.text]
		const prefixLength = shownTail.length
		const message = { type: "delta", text: shown.slice(prefixLength).join("") }
		const changedAt = shownTail.findIndex((point, index) => point !== shown[index])
		if (changedAt !== -1) message.correction = {
			from: shownTail.slice(changedAt).join(""),
			to: shown.slice(changedAt, prefixLength).join(""),
		}
		shownTail = [...corrected.unmatchedTail.split(/\P{Script=Han}+/u).at(-1)].slice(-chineseContextLength)
		rawTail = shownTail.length ? [...source].slice(-shownTail.length).join("") : ""
		return message
	}

	function schedule() {
		clearTimeout(timer)
		if (translating || signal.aborted) return
		const direct = convert && /^[\p{Script=Han}\p{N}\p{P}\p{S}\s]+$/u.test(pending) &&
			(/[\p{Script=Han}\p{N}]/u.test(pending) || appendPunctuation)
		if (!pending.trim() || (!direct && !/[\p{L}\p{N}]/u.test(pending))) {
			if (complete) finish()
			return
		}
		const useClauses = lang === "en" || (convert && hints && !direct && !/\p{Script=Han}/u.test(pending))
		const boundary = useClauses && !complete ? englishBoundary(pending) : 0
		const partial = lang === "en" && (/\p{N}\.$/u.test(pending) || abbreviation.test(pending))
		const sentence = !partial && /[.!?。！？]\s*$/.test(pending)
		const firstClause = !started && boundary === pending.length
		const pause = sentence ? 100 : firstClause ? 350 : 800
		let due = (lang === "ms" ? Date.now() : updated) + pause
		if (direct) {
			due = Math.min(first + 450, due)
		} else {
			const continuation = lang === "en" && started
			const shortOpening = lang === "en" && !started && !boundary && /\p{Script=Latin}[,，]\s*$/u.test(pending)
			if (shortOpening || (continuation && !sentence && !substantial(pending, 10))) due = Math.max(next, due) + 800
			due = Math.max(next, Math.min(first + (continuation ? 4000 : 3200), due))
		}
		timer = setTimeout(() => flush(boundary || pending.length, direct), complete ? 0 : Math.max(0, due - Date.now()))
	}

	async function flush(end, direct) {
		if (signal.aborted) return
		const phrase = pending.slice(0, end)
		pending = pending.slice(end)
		first = updated
		try {
			let text = phrase
			if (!direct) {
				rawTail = ""
				shownTail = []
				translating = true
				next = Date.now() + 2000
				const timeout = AbortSignal.any([signal, AbortSignal.timeout(12_000)])
				const source = phrase.trim()
				text = await translate(source, lang, key, {
					signal: timeout, live: true, terms: hints?.forPhrase(chinese["zh-Hans"](source)), previous,
				})
				if (lang === "en") previous = text ? { phrase: source.slice(-240), text: text.slice(-320) } : undefined
				translating = false
			}
			if (text && !signal.aborted) {
				const message = direct ? directDelta(text) : {
					type: "caption", text: correct(convert ? convert(text) : text).text,
				}
				started = true
				appendPunctuation = direct || !/[.!?。！？]["”’」』]*\s*$/u.test(message.text)
				send(message)
			}
			if (pending || complete) schedule()
		} catch {
			finish("unavailable")
		}
	}

	return (event, final) => {
		if (complete) return
		if (event.item_id !== item) {
			item = event.item_id
			draft = ""
		}
		updated = Date.now()
		if (!pending) first = updated
		if (event.type.endsWith(".completed")) {
			if (typeof event.transcript !== "string") return finish("unavailable")
			if (event.transcript.length > 128_000) return finish("backlog")
			const queued = Math.min(draft.length, pending.length)
			const sent = draft.slice(0, draft.length - queued)
			const rest = untranslatedSuffix(event.transcript, sent)
			if (rest !== null) pending = joinSegment(pending.slice(0, pending.length - queued), rest)
			draft = ""
		} else {
			if (typeof event.delta !== "string") return finish("unavailable")
			pending = draft ? pending + event.delta : joinSegment(pending, event.delta)
			draft += event.delta
			if (draft.length > 128_000) return finish("backlog")
		}
		if (pending.length > 1024) return finish("backlog")
		complete = final
		schedule()
	}
}
