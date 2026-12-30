function validPhrase(phrase) {
	return typeof phrase === "string" && phrase.length > 0 && phrase.trim() === phrase &&
		[...phrase].length <= 64 && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(phrase)
}

export function glossaryProblem(entries) {
	if (!Array.isArray(entries) || entries.length > 50) return { error: "glossaryLimit" }
	const seen = new Set()
	for (const [index, entry] of entries.entries()) {
		if (!["en", "zh"].includes(entry?.lang) || Object.keys(entry).length !== 3 ||
			!validPhrase(entry.from) || !validPhrase(entry.to)) {
			return { error: "glossaryFormat", index }
		}
		const key = entry.lang + ":" + entry.from.toLowerCase()
		if (seen.has(key)) return { error: "glossaryDuplicate", index }
		seen.add(key)
	}
}
