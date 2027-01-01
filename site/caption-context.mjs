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
