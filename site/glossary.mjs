export const maxGlossaryPairs = 300

const latin = /\p{Script=Latin}/u
const han = /\p{Script=Han}/u

function validPhrase(phrase) {
	return typeof phrase === "string" && phrase.length > 0 && phrase.trim() === phrase &&
		[...phrase].length <= 64 && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(phrase)
}

function foldEnglish(text) {
	return text.toLowerCase().replaceAll("’", "'")
}

export function glossarySourceKey({ lang, from }) {
	return lang + ":" + (lang === "en-zh" ? foldEnglish(from) : from.toLowerCase())
}

export function glossaryProblem(entries) {
	if (!Array.isArray(entries) || entries.length > maxGlossaryPairs) return { error: "glossaryLimit" }
	const seen = new Set()
	for (const [index, entry] of entries.entries()) {
		if (!["en", "zh", "en-zh"].includes(entry?.lang) || Object.keys(entry).length !== 3 ||
			!validPhrase(entry.from) || !validPhrase(entry.to)) {
			return { error: "glossaryFormat", index }
		}
		if (entry.lang === "en-zh" && (!latin.test(entry.from) || han.test(entry.from) || !han.test(entry.to))) {
			return { error: "glossaryBilingualFormat", index }
		}
		const source = glossarySourceKey(entry)
		const key = entry.lang === "en-zh" ? JSON.stringify([source, entry.to.toLowerCase()]) : source
		if (seen.has(key)) {
			return { error: entry.lang === "en-zh" ? "glossaryBilingualDuplicate" : "glossaryDuplicate", index }
		}
		seen.add(key)
	}
}

const word = /[\p{Script=Latin}\p{M}\p{N}_]/u
const hanWord = /[\p{Script=Han}\p{M}]/u

function boundary(left, right) {
	return !word.test(left ?? "") || !word.test(right ?? "")
}

function startsSentence(line, next) {
	return /[\p{L}\p{N}]/u.test(next) && /[.!?。！？]["”’」』]*\s*$/u.test(line) &&
		!(/\d\.$/.test(line) && /\d/.test(next))
}

export function realtimeCorrections(entries, language) {
	if (language !== "en" && language !== "zh") return null
	const toChinese = language === "zh"
	const fallbacks = new Map()
	for (const entry of entries) {
		if (entry.lang !== "en-zh") continue
		const [from, to] = toChinese ? [entry.from, entry.to] : [entry.to, entry.from]
		const source = toChinese ? foldEnglish(from) : from.toLowerCase()
		const existing = fallbacks.get(source)
		if (!existing) {
			const letters = [...from].map(c => toChinese ? foldEnglish(c) : c.toLowerCase())
			fallbacks.set(source, { from: letters, to, bilingual: true })
		} else if (existing.to !== null && foldEnglish(existing.to) !== foldEnglish(to)) {
			existing.to = null
		}
	}
	const rules = entries.filter(entry => entry.lang === language)
		.map(({ from, to }) => ({ from: [...from].map(c => c.toLowerCase()), to }))
	rules.push(...fallbacks.values())
	rules.sort((a, b) => b.from.length - a.from.length)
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
			const before = raw[i - 1] ?? previous
			const rule = rules.find(({ from, bilingual }) => {
				if (!from.every((c, index) => {
					const actual = lower[i + index]
					return actual === c || (bilingual && toChinese && c === "'" && actual === "’")
				})) return false
				const after = raw[i + from.length]
				return bilingual && !toChinese
					? !hanWord.test(before) && !hanWord.test(after ?? "")
					: boundary(before, char) && boundary(raw[i + from.length - 1], after)
			})
			if (rule) {
				line += rule.to ?? raw.slice(i, i + rule.from.length).join("")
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
