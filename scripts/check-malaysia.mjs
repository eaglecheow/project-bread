import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { caption, translate } from "../server/caption.mjs"

const key = process.env.OPENAI_API_KEY_TEST
if (!key) throw new Error("Set OPENAI_API_KEY_TEST to run the paid Malaysian Mandarin check")

const takeaway = [/\bmamak\b/i, /nasi lemak/i, /\b(two|2)\b/i, /\?/]
const examples = [
	["等下散会了，我们去嘛嘛档打包两包 nasi lemak，可以吗？", takeaway],
	["礼拜六你有做工吗？没有的话，载我去新山一下啦。", [/Saturday/i, /work/i, /Johor Bahru/i, /ride|lift|drive|take me/i]],
	["弟兄姊妹，我们先有一点交通，然后再分组。", [/fellowship/i, /group/i]],
	["今天新山的交通很塞，我们会迟到十分钟。", [/traffic/i, /Johor Bahru/i, /\b(ten|10)\b/i], /fellowship/i],
	["妈妈在档口帮我打包了两包饭。", [/\b(mom|mum|mother)\b/i, /\b(two|2)\b/i], /mamak/i],
	["我有一个负担，要在召会聚会中申言。", [/burden/i, /church/i, /prophesy/i]],
]

const church = {
	phrase: "聚会后，弟兄姊妹分成小组。",
	text: "After the church meeting, the brothers and sisters split into small groups.",
}
const drive = {
	phrase: "刚才我们开车进新山，正好是高峰时间。",
	text: "We just drove into Johor Bahru at rush hour.",
}
const question = "刚才的交通怎么样？"
const conversations = [
	[church, question, [/fellowship/i, /\?/], /traffic/i],
	[drive, question, [/traffic/i, /\?/], /fellowship/i],
	[church, "新山回家的路上交通很塞。", [/traffic/i, /Johor Bahru/i], /fellowship/i],
]

function check(label, text, expected, unexpected) {
	console.log(label, text)
	for (const term of expected) assert.match(text, term)
	if (unexpected) assert.doesNotMatch(text, unexpected)
}

const sample = await readFile(new URL("../test/fixtures/malaysian-mandarin.wav", import.meta.url))
const audio = sample.buffer.slice(sample.byteOffset, sample.byteOffset + sample.byteLength)
const { text: standard } = await caption(audio, "en", key)
check("Standard audio", standard, takeaway)

for (const live of [false, true]) {
	const mode = live ? "Live" : "Standard"
	for (const [input, expected, unexpected] of examples) {
		const { text } = await translate(input, "en", key, { live, signal: AbortSignal.timeout(15_000) })
		check(mode + " text " + input, text, expected, unexpected)
	}
	for (const [topic, input, expected, unexpected] of conversations) {
		const context = [topic, { phrase: "好的。", text: "Okay." }]
		const { text } = await translate(input, "en", key, { live, context, signal: AbortSignal.timeout(15_000) })
		check(mode + " after " + topic.phrase + " " + input, text, expected, unexpected)
	}
}
