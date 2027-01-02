export const maxExchanges = 2
export const maxCaptionLength = 320

export function exchange(text, at, phrase) {
	return {
		at,
		text: [...text.replace(/\p{Cc}/gu, " ").trim()].slice(-maxCaptionLength).join(""),
		phrase: phrase && [...phrase].slice(-240).join(""),
	}
}

export function recent(entries) {
	const now = Date.now()
	return entries.filter(entry => entry?.text && entry.at <= now && entry.at > now - 30_000).slice(-maxExchanges)
}

const maxExcerpts = 6
const excerptLength = 160
export const maxExcerptBytes = maxExcerpts * excerptLength * 4

export function validExcerpts(lines) {
	return Array.isArray(lines) && lines.length <= maxExcerpts && lines.every(line =>
		typeof line === "string" && line.trim() !== "" && !/[\p{Cc}\p{Cs}]/u.test(line) && [...line].length <= excerptLength)
}

export function excerpts(lines, current = "") {
	const speech = lines.map(line => line.replace(/[\p{Cc}\p{Cs}]/gu, " ").trim()).filter(Boolean)
	let selected = speech
	if (speech.length > maxExcerpts) {
		const recent = speech.slice(-2)
		const older = speech.slice(0, -2).filter(line => /(?:[\p{L}\p{N}].*?){5}/u.test(line))
		const terms = (current || recent.join(" ")).toLowerCase().matchAll(/(?=(\p{Script=Han}{2}))|([a-z]{4,})/gu)
		const words = new Set(Array.from(terms, match => match[1] ?? match[2]))
		const opening = older.shift()
		const latest = older.splice(-2)
		let best = 0
		let related
		for (const line of older) {
			const lower = line.toLowerCase()
			let score = 0
			for (const word of words) if (lower.includes(word)) score++
			if (score >= best) {
				best = score
				related = line
			}
		}
		selected = [opening, related, ...latest, ...recent].filter(Boolean)
	}
	return selected.map(line => [...line].slice(-excerptLength).join(""))
}

export function validChange(from, to) {
	const phrase = /^[A-Za-z]+(?:[ -][A-Za-z]+){0,4}$/
	const protectedWords = /\b(?:not|no|never|none|without|cannot|unless|if|before|after|by|until|today|tomorrow|yesterday|must|may|will|can|would|could|should|only|more|less|at|am|pm|deadline|[a-z]+day)\b/i
	const quantity = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[a-z]+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|percent|cents?|dollars?|ringgit|rm)\b/i
	return Array.isArray(from) && from.length > 0 && from.length <= 3 && [...from, to].every(part => typeof part === "string" && part.length >= 2 && part.length <= 48 &&
		phrase.test(part) && !protectedWords.test(part) && !quantity.test(part))
}

export function revisedText(text, revision) {
	if (!revision || !validChange(revision.from, revision.to)) return
	const { from, to } = revision
	const words = [...from, to].sort((a, b) => b.length - a.length).join("|")
	const pattern = new RegExp("(?<![\\p{L}\\p{N}_])(?:" + words + ")(?![\\p{L}\\p{N}_])", "giu")
	const [match, duplicate] = text.matchAll(pattern)
	if (!match || duplicate || match[0].toLowerCase() === to.toLowerCase()) return
	const replacement = match.index === 0 ? to[0].toUpperCase() + to.slice(1) : to
	let prefix = text.slice(0, match.index)
	if (/^[a-z][a-z]/.test(to)) {
		const vowel = /^(?:[aeio]|u(?!ni|se)|hour|honest)/.test(to)
		prefix = prefix.replace(/\b([Aa])n? $/, vowel ? "$1n " : "$1 ")
	}
	return prefix + replacement + text.slice(match.index + match[0].length)
}
