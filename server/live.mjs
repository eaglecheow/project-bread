import { Converter } from "opencc-js"
import { exchange, recent } from "../site/caption-context.mjs"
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
const unfinished = /(?:然后|然後|还有|還有|但是|所以|因为|因為|如果|可以?|\b(?:and|or|but|then|because|dan|atau|tapi))[,，]?\s*$/iu
const sentenceEnd = /[.!?。！？]["'”’」』)）]*\s*$/u
const question = /[?？][.!?。！？]*["'”’」』)）]*\s*$/u
const questionEnding = /^[\s,，]*(?:可以\s*)?[吗嗎]\s*(?:[?？]|$)/u

function clauseBoundary(text, english) {
	let end = 0
	let sentence = 0
	for (const mark of text.matchAll(/[.!?。！？,，;；:：、]+["'”’」』)）]*\s*/gu)) {
		if (/^[.,:，：]/u.test(mark[0]) && /\p{N}/u.test(text[mark.index - 1])) {
			if (/\p{N}/u.test(text[mark.index + 1])) continue
			if (mark.index + 1 === text.length && !(english && /\d[:：]\d{2}\.$/u.test(text))) continue
		}
		if (mark[0].startsWith(".")) {
			const head = text.slice(0, mark.index + 1)
			if (abbreviation.test(head) || (english && /\b(?:[a-z]|etc|vs)\.$/iu.test(head))) continue
		}
		end = mark.index + mark[0].length
		if (english && sentenceEnd.test(mark[0])) {
			sentence = end
			if (question.test(mark[0]) || questionEnding.test(text.slice(end))) break
		}
	}
	if (sentence) return { end: sentence, sentence: true }
	if (english && /[吗嗎]\s*$/u.test(text)) return { end: text.length, sentence: true }
	return { end: end && substantial(text.slice(0, end)) ? end : 0, sentence: false }
}

const words = /\p{N}+(?:[.:：,]\p{N}+)*|[\p{Script=Latin}\p{M}]+|\p{L}/gu

function untranslatedSuffix(transcript, sent, revisionLang) {
	if (!sent) return transcript
	transcript = transcript.trimStart()
	sent = sent.trimStart()
	const exact = transcript.startsWith(sent)
	if (!revisionLang && exact) return transcript.slice(sent.length)
	const tokens = revisionLang ? words : /[\p{L}\p{M}\p{N}]/gu
	const prefix = sent.match(tokens) ?? []
	let index = 0
	let end = 0
	for (const match of transcript.matchAll(tokens)) {
		if (index === prefix.length) {
			if (revisionLang && end && questionEnding.test(transcript.slice(end))) return null
			return transcript.slice(exact && revisionLang !== "en" ? sent.length : match.index)
		}
		if (match[0].toLowerCase() !== prefix[index++].toLowerCase()) return null
		end = match.index + match[0].length
	}
	return index === prefix.length ? "" : null
}

function matchPhrase(transcript, source, lang) {
	const tail = untranslatedSuffix(transcript, source, lang)
	if (tail === null) return
	const matched = transcript.slice(0, transcript.length - tail.length).trimEnd()
	return { tail, matched, changed: lang === "en" && question.test(source) !== question.test(matched) }
}

function revision(sent, transcript, joinSegment, lang) {
	let first = 0
	let tail = ""
	for (const phrase of sent) {
		const match = matchPhrase(transcript, phrase.source, lang)
		if (!match) break
		if (match.changed) {
			if (first === sent.length - 1) {
				transcript = match.matched
				tail = match.tail
			}
			break
		}
		transcript = match.tail
		first++
	}
	if (first === sent.length) return { tail: transcript }
	let end = sent.length
	while (end > first && !sent[end - 1].prefix) {
		const source = sent[end - 1].source.trim()
		const start = transcript.lastIndexOf(source)
		if (start < 0 || (start && !/[\s.!?。！？]/u.test(transcript[start - 1]))) break
		if (end === sent.length) {
			const match = matchPhrase(transcript.slice(start), source, lang)
			if (!match || match.changed) break
			tail = match.tail
		} else if (start + source.length !== transcript.length) break
		transcript = transcript.slice(0, start).trimEnd()
		end--
	}
	let replace = 0
	for (const phrase of sent.slice(first, end)) {
		phrase.request?.abort()
		if (phrase.visible) replace++
	}
	const { prefix, context, at } = sent[first]
	const source = joinSegment(prefix, transcript)
	return { tail, change: { source, context, at, replace, keep: sent.slice(end) } }
}

export function liveTranslation(lang, key, signal, send, finish, { hints, hwmr } = {}) {
	const convert = chinese[lang]
	const english = lang === "en"
	const correct = liveCorrections(hwmr, lang, convert)
	let pending = ""
	let first = 0
	let updated = 0
	let next = 0
	let started = false
	let appendPunctuation = false
	let history = []
	let rawTail = ""
	let shownTail = []
	let translating = false
	let timer
	let complete = false
	let item
	let draft = ""
	let sent = []
	let correction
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
		if (correction) {
			timer = setTimeout(flush, complete ? 0 : Math.max(0, next - Date.now()))
			return
		}
		const direct = convert && /^[\p{Script=Han}\p{N}\p{P}\p{S}\s]+$/u.test(pending) &&
			(/[\p{Script=Han}\p{N}]/u.test(pending) || appendPunctuation)
		if (!pending.trim() || (!direct && !/[\p{L}\p{N}]/u.test(pending))) {
			if (complete) finish()
			return
		}
		const useClauses = english || (convert && hints && !direct && !/\p{Script=Han}/u.test(pending))
		const clause = useClauses && !complete ? clauseBoundary(pending, english) : null
		const boundary = clause?.end ?? 0
		const sentence = english ? clause?.sentence : /[.!?。！？]\s*$/u.test(pending)
		const firstClause = !started && boundary === pending.length
		const pause = sentence ? 100 : firstClause ? 350 : 800
		let due = (lang === "ms" ? Date.now() : updated) + pause
		if (direct) {
			due = Math.min(first + 450, due)
		} else {
			const continuation = english && started
			const openClause = /[,，]\s*$/u.test(pending) && (!boundary || /\p{Script=Han}/u.test(pending))
			if (english && !sentence && (openClause || unfinished.test(pending))) due = updated + 1600
			if (continuation && !sentence && !substantial(pending, 10)) due = Math.max(next, due) + 800
			due = Math.max(next, Math.min(first + (continuation ? 4000 : 3200), due))
		}
		timer = setTimeout(() => flush(boundary || pending.length, direct), complete ? 0 : Math.max(0, due - Date.now()))
	}

	async function flush(end, direct) {
		if (signal.aborted) return
		let change = correction
		correction = undefined
		const request = new AbortController()
		const at = change?.at ?? updated
		let record
		let phrase = change?.source ?? pending.slice(0, end)
		if (!change) {
			const start = Math.max(0, pending.length - draft.length)
			const last = sent.at(-1)
			if (english && last && !sentenceEnd.test(last.source) && questionEnding.test(phrase)) {
				record = last
				record.source += phrase
				record.request = request
				phrase = record.prefix + record.source
				if (phrase.length > 1024) return finish("backlog")
				change = { context: record.context, replace: record.visible ? 1 : 0, keep: [] }
			} else if (!convert && start < end) {
				record = { prefix: phrase.slice(0, start), source: phrase.slice(start), context: history, at, request }
				sent.push(record)
			}
			pending = pending.slice(end)
			first = updated
		}
		try {
			let text = phrase
			if (!direct) {
				rawTail = ""
				shownTail = []
				translating = true
				next = Date.now() + 2000
				const timeout = AbortSignal.any([signal, request.signal, AbortSignal.timeout(12_000)])
				const source = phrase.trim()
				const context = recent(change?.context ?? history)
				text = /[\p{L}\p{N}]/u.test(source) ? await translate(source, lang, key, {
					signal: timeout, live: true, terms: hints?.forPhrase(chinese["zh-Hans"](source)),
					context,
				}) : ""
				if (request.signal.aborted || signal.aborted) return
				if (english) {
					const translated = text ? exchange(text, at, source) : undefined
					if (record) record.exchange = translated
					const kept = change?.keep.map(part => part.exchange) ?? []
					history = recent([...context, translated, ...kept])
				}
			}
			if (text || change?.replace) {
				const message = direct ? directDelta(text) : {
					type: "caption", text: correct(convert ? convert(text) : text).text,
				}
				if (change?.replace) message.replace = change.replace
				const keep = change?.keep.filter(part => part.visible).length
				if (keep) message.keep = keep
				if (record) record.visible = Boolean(text)
				started = true
				appendPunctuation = direct || !/[.!?。！？]["”’」』]*\s*$/u.test(message.text)
				send(message)
			}
		} catch {
			if (!request.signal.aborted) finish("unavailable")
		} finally {
			if (record) record.request = undefined
			translating = false
			if (correction || pending || complete) schedule()
		}
	}

	return (event, final) => {
		if (complete) return
		if (event.item_id !== item) {
			item = event.item_id
			draft = ""
			sent = []
		}
		updated = Date.now()
		if (!pending) first = updated
		if (event.type.endsWith(".completed")) {
			if (typeof event.transcript !== "string") return finish("unavailable")
			if (event.transcript.length > 128_000) return finish("backlog")
			const queued = Math.min(draft.length, pending.length)
			if (sent.length) {
				const { tail, change } = revision(sent, event.transcript, joinSegment, lang)
				correction = change
				pending = tail
				sent = []
			} else {
				const rest = untranslatedSuffix(event.transcript, draft.slice(0, draft.length - queued))
				if (rest !== null) pending = joinSegment(pending.slice(0, pending.length - queued), rest)
			}
			draft = ""
		} else {
			if (typeof event.delta !== "string") return finish("unavailable")
			pending = draft ? pending + event.delta : joinSegment(pending, event.delta)
			draft += event.delta
			if (draft.length > 128_000) return finish("backlog")
		}
		if (pending.length + (correction?.source.length ?? 0) > 1024) return finish("backlog")
		complete = final
		schedule()
	}
}
