export const maxGlossaryPairs = 50

function validPhrase(phrase) {
	return typeof phrase === "string" && phrase.length > 0 && phrase.trim() === phrase &&
		[...phrase].length <= 64 && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(phrase)
}

export function glossaryKey({ lang, from }) {
	return lang + ":" + from.toLowerCase()
}

export function glossaryProblem(entries) {
	if (!Array.isArray(entries) || entries.length > maxGlossaryPairs) return { error: "glossaryLimit" }
	const seen = new Set()
	for (const [index, entry] of entries.entries()) {
		if (!["en", "zh"].includes(entry?.lang) || Object.keys(entry).length !== 3 ||
			!validPhrase(entry.from) || !validPhrase(entry.to)) {
			return { error: "glossaryFormat", index }
		}
		const key = glossaryKey(entry)
		if (seen.has(key)) return { error: "glossaryDuplicate", index }
		seen.add(key)
	}
}

const word = /[\p{Script=Latin}\p{M}\p{N}_]/u

function boundary(left, right) {
	return !word.test(left ?? "") || !word.test(right ?? "")
}

function startsSentence(line, next) {
	return /[\p{L}\p{N}]/u.test(next) && /[.!?。！？]["”’」』]*\s*$/u.test(line) &&
		!(/\d\.$/.test(line) && /\d/.test(next))
}

export function realtimeCorrections(entries, language) {
	const rules = entries.filter(entry => entry.lang === language)
		.map(({ from, to }) => ({ from: [...from].map(c => c.toLowerCase()), to }))
		.sort((a, b) => b.from.length - a.from.length)
	if (!rules.length) return null

	let pending = ""
	let previous = ""
	return delta => {
		const raw = [...pending + (pending || previous ? delta : delta.trimStart())]
		const lastStableBreak = raw.length - rules[0].from.length
		const lower = raw.map(c => c.toLowerCase())
		const lines = []
		let line = ""
		let start = 0
		let stable = 0
		let keep = 0
		for (let i = 0; i < raw.length;) {
			const char = raw[i]
			if (i - start >= 240 || line.length >= 240 || startsSentence(line, char)) {
				if (line) lines.push(line)
				line = ""
				start = i
				if (i <= lastStableBreak) {
					stable = lines.length
					keep = i
				}
			}
			const rule = boundary(raw[i - 1] ?? previous, char) && rules.find(({ from }) =>
				from.every((c, index) => lower[i + index] === c) &&
				boundary(raw[i + from.length - 1], raw[i + from.length]))
			if (rule) {
				line += rule.to
				i += rule.from.length
			} else {
				line += char
				i++
			}
		}
		if (line) lines.push(line)
		previous = raw[keep - 1] ?? previous
		pending = raw.slice(keep).join("")
		return { lines, stable }
	}
}
