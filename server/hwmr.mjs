import { bilingualPairs } from "../site/hwmr.mjs"

export function selectedHwmrPairs(glossary) {
	const saved = new Set(glossary.filter(entry => entry.lang === "en-zh")
		.map(({ from, to }) => JSON.stringify([from, to])))
	return bilingualPairs.filter(pair => saved.has(JSON.stringify(pair)))
}

function normalize(text) {
	return text.toLowerCase().replace(/[’‘]/g, "'").replace(/[\s‐‑-]+/gu, " ")
}

export function liveHints(pairs) {
	if (!pairs?.length) return
	const terms = new Map()
	for (const pair of pairs) {
		for (const phrase of pair) {
			const key = normalize(phrase)
			if (!terms.has(key)) terms.set(key, [])
			terms.get(key).push(pair.join(" = "))
		}
	}
	const word = "[\\p{Script=Latin}\\p{M}\\p{N}_]"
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
