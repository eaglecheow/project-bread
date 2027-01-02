import { translate } from "../server/caption.mjs"
import { excerpts } from "../site/caption-context.mjs"

const key = process.env.OPENAI_API_KEY_TEST
const mode = process.argv[2]
if (!key || !["--recent", "--meeting"].includes(mode)) {
	throw new Error("Set OPENAI_API_KEY_TEST and choose --recent or --meeting for this paid check")
}

const church = "聚会后，弟兄姊妹分成小组，一起读经祷告。"
const drive = "刚才我们开车进新山，正好是高峰时间。"
const question = "刚才的交通怎么样？"
const cases = [
	["church", church, "traffic", question, "fellowship"],
	["drive", drive, "fellowship", question, "traffic"],
	["switch", church, "fellowship", "新山回家的路上交通很塞。", "traffic"],
]

for (const live of process.argv.includes("--live-only") ? [true] : [false, true]) {
	for (const [label, topic, wrong, input, expected] of cases) {
		const context = [
			{ phrase: "我们刚才提到交通。", text: `We just mentioned ${wrong}.` },
			{ phrase: "嗯。", text: "Okay." },
		]
		const lines = [topic, "等一下。", "你说吧。", ...context.map(entry => entry.phrase)]
		const options = mode === "--recent" ? { context } : { earlierSpeech: excerpts(lines) }
		const { text } = await translate(input, "en", key, { live, ...options, signal: AbortSignal.timeout(20_000) })
		const match = new RegExp(expected, "i").test(text) && !new RegExp(wrong, "i").test(text)
		console.log(mode, live ? "Live" : "Standard", label, match ? "match" : "miss", text)
	}
}
