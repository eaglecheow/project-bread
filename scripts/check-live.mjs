import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { caption, LANGUAGES } from "../server/caption.mjs"

const key = process.env.OPENAI_API_KEY_TEST
if (!key) throw new Error("Set OPENAI_API_KEY_TEST to run the paid caption check")

const sample = await readFile(new URL("../test/fixtures/english-mandarin.wav", import.meta.url))
const audio = sample.buffer.slice(sample.byteOffset, sample.byteOffset + sample.byteLength)
const phrases = {
	en: [/morning/i, /learn|study/i],
	"zh-Hans": [/早/, /学/],
	"zh-Hant": [/早/, /學/],
	ms: [/pagi/i, /belajar/i],
}

for (const [language, expected] of Object.entries(phrases)) {
	const { text } = await caption(audio, language, key)
	console.log(LANGUAGES[language], text)
	for (const phrase of expected) assert.match(text, phrase)
}
