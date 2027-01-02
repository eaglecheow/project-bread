import { translate } from "../server/caption.mjs"
import { revisedText } from "../site/caption-context.mjs"

const key = process.env.OPENAI_API_KEY_TEST
if (!key || process.argv[2] !== "--paid") throw new Error("Set OPENAI_API_KEY_TEST and pass --paid")
const cases = [
	["church", "刚才的交通怎么样？", "How was the traffic just now?",
		"我刚才说的交通，是指弟兄姊妹一起读经祷告时的分享。", /fellowship/i, /pray|bible|scripture/i],
	["event", "明天谁负责找 MC？", "Who's in charge of finding a medical certificate tomorrow?",
		"我说的 MC 是上台主持晚宴的人。", /emcee|host|master of ceremonies/i, /host|emcee|dinner/i],
	["switch", "小组聚会的交通很丰富。", "The fellowship in the group meeting was rich.",
		"现在换个话题，今天新山的交通很塞。", null, /traffic/i],
]
let requests = 0
for (const live of [false, true]) {
	for (const [label, source, original, clarification, expected, current] of cases) {
		const result = await translate(clarification, "en", key, {
			live, earlierSpeech: [source, "嗯。"], signal: AbortSignal.timeout(25_000),
			beforeRequest() { if (++requests > 6) throw new Error("Request limit reached") },
		})
		const changed = revisedText(original, result.revision)
		const match = current.test(result.text) && (expected ? expected.test(changed) : !changed)
		console.log(JSON.stringify({ requests, live, label, match, original, changed, result }))
	}
}
