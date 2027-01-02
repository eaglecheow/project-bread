import { Converter } from "opencc-js"
import { exchange, excerpts, recent } from "../site/caption-context.mjs"
import { providerFailure, translate } from "./caption.mjs"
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
const mandarinEnding = /^[\s,，]*(?:(?:(?:可以|[对對好行])\s*)?[吗嗎]|[了啦咯呢吧])\s*(?:[.!?。！？]["'”’」』)）]*\s*|$)/u
const weakComma = /[,，]\s*$/u
const han = /\p{Script=Han}/u
const maxEndingDelay = 5000
const maxPendingLength = 1024
const externalRequestLimit = 50
const drainReserve = 10

const livePauseMs = 800
const phraseLimitMs = 3200
const boundaryWaitMs = 500
const numerals = /^[\p{Nd}〇零一二两兩三四五六七八九十百千万萬亿億廿]+/u
const numberJoin = /^(?:(?:[.,:：，．到至点點~～–—-]|分之)\s*)?(?:(?:RM|MYR|[$¥￥])\s*)?/i
const unfinishedAmount = /(?:[巴令美公个個点點]|(?<=\p{Nd})[.,:：．]|[个個]?小|分之?|[到至~～–—-]\s*(?:RM?|M(?:YR?)?|[$¥￥])?)$/iu
const unit = /^(?:巴仙|令吉|[块塊][钱錢]?|美[元金]|[个個]?小[时時]|分[钟鐘]?|[点點][半钟鐘]|[个個][月人]?|公[斤里]|[元仙岁歲年月日天人米%％])/
const localAmountEnd = /(?:[块塊]|令吉|ringgit)$/i
const localMagnitudeEnd = /(?:[多余餘]|(?<=\p{Nd})[km])$/iu
const localMagnitude = /^(?:[多余餘](?:\s*[百千万萬亿億])?|[km]\b)/i
const localRange = /^(?:[到至~～–—-]|to\b|hingga\b)\s*(?:SGD|MYR|RM|[$¥￥])?\s*/i
const ringgitUnit = /^(?:令吉|ringgit\b)/i
const senUnit = /^(?:仙|sen\b|se?$)/i
const unitWords = [
	"ringgit", "sen", "kg", "km", "am", "pm", "percent", "peratus",
	"min", "mins", "minute", "minutes", "hr", "hrs", "hour", "hours",
]
const punctuation = /^[.,!?;:。！？，、；：…]+/
const mandarinWords = new Intl.Segmenter("zh", { granularity: "word" })

function openBoundary(text, due, speech) {
	const end = text.trimEnd()
	if (/\p{Nd}[:：]\p{Nd}{2}\.$/u.test(end)) return
	let amount = end.replace(unfinishedAmount, "").trimEnd()
	if (speech) amount = amount.replace(localAmountEnd, "").trimEnd().replace(localMagnitudeEnd, "").trimEnd()
	if (numerals.test(amount.at(-1) ?? "") || /(?:\b(?:RM|MYR)|[$¥￥])$/i.test(amount) || (speech && /\bSGD$/i.test(amount))) {
		return { kind: "number", prefix: amount, due }
	}
	const negative = /(?:[不没沒别別]|(?:不|[没沒]有?)(?:想|要|能|会|會|敢|肯|可以|愿意|願意|是))$/u
	const needsObject = /(?:不|[没沒]有?)(?:(?:想|要)\p{Script=Han}|(?:能|是|可以)[说說讲講])$/u
	const localNegative = /(?:不[用必]|不能[够夠]|[还還][没沒]有|[没沒]有?[来來]得及|唔(?:使|係|好|要|想|[会會]|可以)?|冇|你哋?咪)$/u
	const subjectNegative = /[我你您他她它佢](?:[们們]|哋)?[没沒]有$/u
	const needsComplement = /(?:(?:不|[没沒]有?|唔)(?:想|要|能|可以|用|必|使|好)?|[别別])[给給让讓叫跟同帮幫](?:[我你您他她它佢](?:[们們]|哋)?)?$/u
	const mixedNegative = /\b(?:bo|(?:tak|tidak)(?:\s+(?:payah|perlu|boleh|nak|mahu|bagi))?|jangan(?:\s+bagi)?|belum(?:\s+lagi)?|bukan|not|cannot|[a-z]+n['’]t)$/iu
	const repeatedQuestion = /(\p{Script=Han})[不唔]\1$/u
	if (negative.test(end) || needsObject.test(end) ||
		(speech && ((localNegative.test(end) && !repeatedQuestion.test(end)) || subjectNegative.test(end) ||
			needsComplement.test(end) || mixedNegative.test(end)))) {
		return { kind: "clause", prefix: text, due }
	}
}

function clauseEnd(text, tail) {
	const stop = /(?:[!?;。！？、；…]|[.,，:：](?=\P{Nd})|(?<!\p{Nd})[.,，]$)+/u.exec(tail)
	if (stop) return text.length - tail.length + stop.index + stop[0].length
}

function boundaryEnd(text, held, speech) {
	const tail = text.slice(held.prefix.length)
	if (held.kind === "clause") return clauseEnd(text, tail)
	let rest = tail.trimStart()
	while (rest) {
		const range = speech && localRange.exec(rest)
		const amount = range ? rest.slice(range[0].length) : rest.replace(numberJoin, "")
		if (range && /^(?:SG?|MY?|R)?$/i.test(amount)) return
		const digits = numerals.exec(amount)
		if (!digits) break
		rest = amount.slice(digits[0].length).trimStart()
	}
	if (speech) {
		rest = rest.replace(localMagnitude, "").trimStart()
		if (/^(?:[块塊]|per\b)/i.test(rest)) return clauseEnd(text, rest)
		const major = ringgitUnit.exec(rest)
		if (major) {
			const remainder = rest.slice(major[0].length).trimStart().replace(/^(?:and|dan)\b\s*/i, "")
			if (!remainder || /^(?:an?|da?)$/i.test(remainder)) return
			const cents = numerals.exec(remainder)
			if (cents) {
				const afterCents = remainder.slice(cents[0].length).trimStart()
				if (!afterCents || senUnit.test(afterCents)) rest = afterCents
			}
		}
	}
	if (!rest.trimEnd().replace(unfinishedAmount, "") || /^[.,:：．]$/.test(rest)) return
	const latin = /^[a-z]+\b/i.exec(rest)?.[0].toLowerCase()
	if (latin?.length === rest.length && unitWords.some(word => word.startsWith(latin))) return
	const afterUnit = unitWords.includes(latin) ? rest.slice(latin.length) : rest.replace(unit, "")
	const next = afterUnit.trimStart().replace(punctuation, "")
	if (/^\p{Script=Han}/u.test(next)) {
		const word = mandarinWords.segment(tail).containing(tail.length - next.length)
		return held.prefix.length + word.index
	}
	return text.length - next.length
}

function clauseBoundary(text, english, batch) {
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
			if (!batch || mandarinEnding.test(text.slice(end))) break
		}
	}
	if (sentence) return { end: sentence, sentence: true }
	if (english && /[吗嗎]\s*$/u.test(text)) return { end: text.length, sentence: true }
	return { end: end && substantial(text.slice(0, end)) ? end : 0, sentence: false }
}

const words = /\p{N}+(?:[.:：,]\p{N}+)*|[\p{Script=Latin}\p{M}]+|\p{L}/gu

function matchPhrase(transcript, source, lang) {
	if (!source) return { tail: transcript }
	transcript = transcript.trimStart()
	source = source.trimStart()
	const exact = transcript.startsWith(source)
	if (!lang && exact) return { tail: transcript.slice(source.length) }
	const tokens = lang ? words : /[\p{L}\p{M}\p{N}]/gu
	const prefix = [...source.matchAll(tokens)]
	let questionChanged = false
	let index = 0
	let end = 0
	for (const match of transcript.matchAll(tokens)) {
		if (index === prefix.length) {
			if (lang === "en" && end && han.test(source)) {
				const ending = mandarinEnding.exec(transcript.slice(end))?.[0]
				if (ending) return result(end + ending.length, true)
			} else if (lang && end && questionEnding.test(transcript.slice(end))) return
			if (lang !== "en") return result(exact ? source.length : match.index)
			const cut = exact ? source.length : end
			const punctuation = transcript.slice(cut, match.index).match(/^\s*[.!?。！？,，;；:：、]+[”’」』)）]*/u)
			return result(cut + (punctuation?.[0].length ?? 0))
		}
		const token = prefix[index]
		if (match[0].toLowerCase() !== token[0].toLowerCase()) return
		if (lang === "en" && !exact && index) {
			const previous = prefix[index - 1]
			const before = source.slice(previous.index + previous[0].length, token.index)
			const after = transcript.slice(end, match.index)
			if (sentenceEnd.test(after) && !sentenceEnd.test(before) && mandarinEnding.test(transcript.slice(match.index))) {
				return result(match.index, true)
			}
			if (question.test(before) !== question.test(after)) questionChanged = true
		}
		index++
		end = match.index + match[0].length
	}
	if (index === prefix.length) return result(transcript.length)

	function result(end, addedEnding = false) {
		const matched = transcript.slice(0, end).trimEnd()
		const changed = addedEnding || questionChanged || (lang === "en" && question.test(source) !== question.test(matched))
		return { tail: transcript.slice(end), matched, changed }
	}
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
		if (lang === "en") phrase.source = match.matched
		transcript = match.tail
		first++
	}
	if (first === sent.length) return { tail: transcript }
	const unmatched = transcript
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
	const record = sent[first]
	if (record.joinedEnding) {
		const ending = mandarinEnding.exec(transcript)?.[0] ?? ""
		if (transcript.slice(ending.length).trim()) {
			tail = unmatched.slice(ending.length)
			end = sent.length
		}
		transcript = ending
	}
	let replace = 0
	for (const phrase of sent.slice(first, end)) {
		phrase.request?.abort()
		if (phrase.visible) replace++
	}
	const { prefix, context, at, item } = record
	const source = joinSegment(prefix, transcript)
	return { tail, change: { source, context, at, item, replace, keep: sent.slice(end) } }
}

export function liveTranslation(lang, key, signal, send, finish, { hints, hwmr, speech, handoff, earlierSpeech } = {}) {
	const convert = chinese[lang]
	const english = lang === "en"
	const correct = liveCorrections(hwmr, lang, convert)
	let externalRequests = 1
	let pending = ""
	let first = 0
	let updated = 0
	let next = 0
	let started = false
	let appendPunctuation = false
	let history = earlierSpeech ?? []
	let rawTail = ""
	let shownTail = []
	let translation
	let interrupted = false
	let timer
	let held
	let clauseDelay = 0
	let complete = false
	let item
	let previousItem
	let draft = ""
	let sent = []
	let last
	let correction
	signal.addEventListener("abort", () => clearTimeout(timer))

	function remember(entries, entry) {
		if (!entry) return entries
		const next = [...entries, entry]
		return earlierSpeech ? next.slice(-externalRequestLimit) : recent(next)
	}

	function beforeRequest() {
		if (interrupted) throw new Error()
		externalRequests++
		if (externalRequests >= externalRequestLimit) throw new Error()
		if (!complete && externalRequests === externalRequestLimit - drainReserve) send({ type: "handoff" })
	}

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
		if (translation || signal.aborted) return
		if (correction) {
			timer = setTimeout(flush, complete ? 0 : Math.max(0, next - Date.now()))
			return
		}
		const direct = !speech && convert && /^[\p{Script=Han}\p{N}\p{P}\p{S}\s]+$/u.test(pending) &&
			(/[\p{Script=Han}\p{N}]/u.test(pending) || appendPunctuation)
		if (!pending.trim() || (!direct && !/[\p{L}\p{N}]/u.test(pending))) {
			held = undefined
			if (complete) finish()
			return
		}
		const phraseStart = first < next ? first - clauseDelay : first
		if (held && !direct && !complete) {
			if (!pending.startsWith(held.prefix)) {
				held = openBoundary(pending, held.due, speech)
				if (!held) return flush(pending.length)
			}
			const end = boundaryEnd(pending, held, speech)
			if (end !== undefined) return flush(end)
			const expiresAt = held.kind === "clause" && pending.length > held.prefix.length
				? Math.min(phraseStart + phraseLimitMs + boundaryWaitMs, updated + livePauseMs)
				: held.due + boundaryWaitMs
			timer = setTimeout(() => flush(pending.length), Math.max(0, expiresAt - Date.now()))
			return
		}
		const useClauses = english || (convert && hints && !direct && !/\p{Script=Han}/u.test(pending))
		const withinInterval = first < next
		const clause = useClauses && !complete ? clauseBoundary(pending, english, withinInterval) : null
		const boundary = clause?.end ?? 0
		const sentence = english ? clause?.sentence : /[.!?。！？]\s*$/u.test(pending)
		const firstClause = !started && boundary === pending.length
		const pause = sentence ? 100 : firstClause ? 350 : livePauseMs
		let due = (lang === "ms" ? Date.now() : updated) + pause
		if (direct) {
			due = Math.min(first + 450, due)
		} else {
			const continuation = english && started
			const openClause = weakComma.test(pending) && (!boundary || han.test(pending))
			if (english && !sentence && (openClause || unfinished.test(pending))) due = updated + 1600
			if (continuation && !sentence && !substantial(pending, 10)) due = Math.max(next, due) + 800
			due = Math.max(next, Math.min(phraseStart + (continuation ? 4000 : phraseLimitMs), due))
		}
		timer = setTimeout(() => {
			if (!direct && !complete && (!boundary || boundary === pending.length)) {
				held = openBoundary(pending, due, speech)
				if (held) return schedule()
			}
			return flush(boundary || pending.length, direct)
		}, complete ? 0 : Math.max(0, due - Date.now()))
	}

	function joinedEnding(phrase) {
		if (!last?.visible || first - last.at > maxEndingDelay) return
		const ending = mandarinEnding.exec(phrase)?.[0]
		if (!ending) return
		const earlier = last.prefix + last.source
		if (!han.test(earlier) || earlier.length + ending.length > maxPendingLength) return
		const sameRecord = last === sent.at(-1)
		if (sameRecord) {
			if (sentenceEnd.test(earlier)) return
		} else if (!weakComma.test(earlier) || (last.item !== item && last.item !== previousItem)) return
		return { earlier, ending, sameRecord }
	}

	async function flush(end, direct) {
		if (signal.aborted) return
		clauseDelay = !direct && !correction && held?.kind === "clause" ? Math.min(boundaryWaitMs, Date.now() - held.due) : 0
		held = undefined
		let change = correction
		correction = undefined
		const request = new AbortController()
		let record
		let phrase = change?.source ?? pending.slice(0, end)
		if (!change) {
			const start = Math.max(0, pending.length - draft.length)
			const joined = english && joinedEnding(phrase)
			if (joined) {
				const { earlier, ending, sameRecord } = joined
				end = ending.length
				const { context, at } = last
				record = sameRecord ? last : {
					prefix: earlier + ending.slice(0, start), source: "", context, at, item, visible: true, joinedEnding: true,
				}
				record.source += sameRecord ? ending : ending.slice(start)
				phrase = earlier + ending
				change = { context, replace: 1, keep: [], joining: true }
			} else if ((!convert || speech) && (english || start < end)) {
				record = { prefix: phrase.slice(0, start), source: phrase.slice(start), context: history, at: updated, item }
			}
			if (record) record.request = request
			if (record && record !== sent.at(-1) && start < end) sent.push(record)
			pending = pending.slice(end)
			first = updated
		} else if (english) {
			const { source, context, at, item } = change
			record = { prefix: "", source, context, at, item }
		}
		try {
			let text = phrase
			let result
			if (!direct) {
				rawTail = ""
				shownTail = []
				next = Date.now() + 2000
				translation = AbortSignal.any([signal, request.signal, AbortSignal.timeout(12_000)])
				const source = phrase.trim()
				const context = change?.context ?? history
				result = /[\p{L}\p{N}]/u.test(source) ? await translate(source, lang, key, {
					signal: translation, live: true, terms: hints?.forPhrase(chinese["zh-Hans"](source)),
					...(earlierSpeech ? { earlierSpeech: excerpts(context, source) } : { context: recent(context) }),
					speech, beforeRequest: handoff ? beforeRequest : undefined,
				}) : { text: "" }
				text = result.text
				if (request.signal.aborted || signal.aborted) return
				if (!text && !result.missing && change?.joining) return
				if (english) {
					record.exchange = earlierSpeech ? result.source : text ? exchange(text, record.at, source) : undefined
					last = record
					history = remember(context, record.exchange)
					for (const kept of change?.keep ?? []) {
						kept.context = history
						history = remember(history, kept.exchange)
						last = kept
					}
				}
			}
			if (text || result?.missing || change?.replace) {
				const message = direct ? directDelta(text) : {
					type: "caption", ...result, text: correct(convert ? convert(text) : text).text,
				}
				if (change?.replace) message.replace = change.replace
				const keep = change?.keep.filter(part => part.visible).length
				if (keep) message.keep = keep
				if (record) record.visible = Boolean(text || result?.missing)
				started = true
				appendPunctuation = direct || !/[.!?。！？]["”’」』]*\s*$/u.test(message.text)
				send(message)
			}
		} catch (error) {
			if (!request.signal.aborted && !signal.aborted) finish(providerFailure(error?.status))
		} finally {
			if (record) record.request = undefined
			translation = undefined
			if (interrupted) finish()
			else if (correction || pending || complete) schedule()
		}
	}

	function deliver(event, final) {
		if (complete) return
		if (event.item_id !== item) {
			previousItem = item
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
				const match = matchPhrase(event.transcript, draft.slice(0, draft.length - queued))
				if (match) pending = joinSegment(pending.slice(0, pending.length - queued), match.tail)
			}
			draft = ""
		} else {
			if (typeof event.delta !== "string") return finish("unavailable")
			pending = draft ? pending + event.delta : joinSegment(pending, event.delta)
			draft += event.delta
			if (draft.length > 128_000) return finish("backlog")
		}
		if (pending.length + (correction?.source.length ?? 0) > maxPendingLength) return finish("backlog")
		complete = final
		schedule()
	}

	deliver.interrupt = () => {
		if (!handoff || !translation || translation.aborted) return false
		interrupted = true
		clearTimeout(timer)
		pending = draft = ""
		correction = undefined
		return true
	}
	return deliver
}
