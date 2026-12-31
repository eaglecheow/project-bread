import { hwmrGlossary } from "../site/hwmr.mjs"

export const hwmrContext = "The speakers may discuss Holy Word for Morning Revival in a church meeting."
const word = "[\\p{Script=Latin}\\p{M}\\p{N}_]"

export function selectedHwmr(glossary) {
	const key = ({ lang, from, to }) => JSON.stringify([lang, from, to])
	const saved = new Set(glossary.map(key))
	return hwmrGlossary.filter(entry => saved.has(key(entry)))
}

function normalize(text) {
	return text.toLowerCase().replace(/[’‘]/g, "'").replace(/[\s‐‑-]+/gu, " ")
}

export function liveHints(entries = []) {
	const pairs = entries.filter(entry => entry.lang === "en-zh").map(({ from, to }) => [from, to])
	if (!pairs.length) return
	const terms = new Map()
	for (const pair of pairs) {
		for (const phrase of pair) {
			const key = normalize(phrase)
			if (!terms.has(key)) terms.set(key, [])
			terms.get(key).push(pair.join(" = "))
		}
	}
	const sources = [...terms.keys()].sort((a, b) => b.length - a.length)
	const english = sources.filter(term => /[a-z]/.test(term)).map(RegExp.escape).join("|")
	const chinese = sources.filter(term => /\p{Script=Han}/u.test(term)).map(RegExp.escape).join("|")
	const pattern = new RegExp(`(?<!${word})(?:${english})(?!${word})|${chinese}`, "gu")
	return {
		keywords: [...new Set(pairs.flat())],
		forPhrase(phrase) {
			const matches = normalize(phrase).match(pattern) ?? []
			return [...new Set(matches.flatMap(match => terms.get(match)))]
		},
	}
}

export function liveCorrections(entries = [], lang, convert) {
	const language = convert ? "zh" : lang
	const rules = new Map()
	for (const entry of entries) {
		if (entry.lang !== language) continue
		const { from, to } = entry
		rules.set(convert ? convert(from) : from.toLowerCase(), convert ? convert(to) : to)
	}
	if (!rules.size) return text => ({ text, unmatchedTail: text })
	const sources = [...rules.keys()].sort((a, b) => b.length - a.length).map(RegExp.escape).join("|")
	const pattern = convert ? new RegExp(sources, "gu") : new RegExp(`(?<!${word})(?:${sources})(?!${word})`, "giu")
	return text => {
		let end = 0
		const corrected = text.replace(pattern, (match, offset) => {
			end = offset + match.length
			return rules.get(match.toLowerCase()) ?? match
		})
		return { text: corrected, unmatchedTail: text.slice(end) }
	}
}
