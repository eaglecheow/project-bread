export function validSpeech(speech) {
	if (!speech || typeof speech !== "object" || Array.isArray(speech)) return false
	const keys = Object.keys(speech)
	if (keys.length !== 2 || !keys.includes("profile") || !keys.includes("terms")) return false
	const { profile, terms } = speech
	if (profile !== "zh-MY" || !Array.isArray(terms) || terms.length > 8) return false
	for (const term of terms) {
		if (typeof term !== "string" || term.length > 32 || term.trim() !== term ||
			!/[\p{L}\p{N}]/u.test(term) || !/^[\p{L}\p{M}\p{N} '’‘.+&/_-]+$/u.test(term)) return false
	}
	return true
}
