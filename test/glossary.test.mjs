import assert from "node:assert/strict"
import { test } from "node:test"
import { glossaryProblem, realtimeCorrections } from "../site/glossary.mjs"
import { hwmrGlossary } from "../site/hwmr.mjs"

const glossary = [
	{ lang: "en", from: "holy", to: "Holy" },
	{ lang: "en", from: "holy sprite", to: "Holy Spirit" },
	{ lang: "en", from: "spirit", to: "Ghost" },
	{ lang: "en", from: "st. john", to: "Saint John" },
	{ lang: "en", from: "a+b", to: "<b>$&</b>" },
	{ lang: "zh", from: "圣林", to: "圣灵" },
	{ lang: "zh", from: "spirit", to: "灵" },
]

function captions(lang, entries = glossary) {
	const correct = realtimeCorrections(entries, lang)
	const history = []
	return delta => {
		const { lines, stable } = correct(delta)
		const visible = [...history, ...lines]
		history.push(...lines.slice(0, stable))
		return visible
	}
}

test("each HWMR caption correction works across every split and preserves the preferred wording", () => {
	assert.equal(glossaryProblem(hwmrGlossary), undefined)
	for (const { lang, from, to } of hwmrGlossary) {
		if (lang === "en-zh") continue
		for (let split = 1; split < from.length; split++) {
			const send = captions(lang, hwmrGlossary)
			send(from.slice(0, split))
			assert.equal(send(from.slice(split) + ", " + to).join(""), to + ", " + to)
		}
	}
})

test("each HWMR bilingual term works across every split when its translation is unambiguous", () => {
	const pairs = hwmrGlossary.filter(({ lang }) => lang === "en-zh")
	for (const lang of ["en", "zh"]) {
		const translations = new Map()
		for (const { from, to } of pairs) {
			const [source, target] = lang === "en" ? [to, from] : [from, to]
			translations.set(source, [...(translations.get(source) ?? []), target])
		}
		for (const [source, choices] of translations) {
			const expected = choices.length === 1 ? choices[0] : source
			for (let split = 1; split < source.length; split++) {
				const send = captions(lang, hwmrGlossary)
				send(source.slice(0, split))
				assert.equal(send(source.slice(split) + ",").join(""), expected + ",", source)
			}
		}
	}
})

test("bilingual pairs match longest whole phrases only in the opposite caption language", () => {
	const zh = captions("zh", hwmrGlossary)
	zh("认识LORD JESUS CH")
	assert.equal(zh("RIST，God's economy、LORD’S RECOVERY、TriUNE GOD和三一神。").join(""),
		"认识主耶稣基督，神的经纶、主的恢复、三一神和三一神。")
	assert.deepEqual(captions("zh", hwmrGlossary)("unchurch church2 _church churches church."), [
		"unchurch church2 _church churches 召会.",
	])
	const en = captions("en", hwmrGlossary)
	en("We read about 主耶")
	assert.equal(en("稣基督 and the Triune God, not 我们相信主耶稣基督是主。").join(""),
		"We read about Lord Jesus Christ and the Triune God, not 我们相信主耶稣基督是主。")
	const isolated = captions("en", hwmrGlossary)
	assert.deepEqual(isolated("主耶稣"), ["Lord Jesus"])
	assert.deepEqual(isolated("说。"), ["主耶稣说。"])
	assert.equal(realtimeCorrections(hwmrGlossary, "ms"), null)
})

test("an ambiguous bilingual match preserves its casing and blocks a shorter phrase", () => {
	const zh = captions("zh", hwmrGlossary)
	zh("FIRSTBORN Son of")
	assert.deepEqual(zh(" God 与 Son of God"), ["FIRSTBORN Son of God 与 神的儿子"])
	assert.deepEqual(captions("en", hwmrGlossary)("新约、神人、主耶稣。"), ["新约、神人、Lord Jesus。"])
})

test("a bilingual match consumes the original characters when lowercase expands a letter", () => {
	const zh = captions("zh", [{ lang: "en-zh", from: "İzmir", to: "伊兹密尔" }])
	zh("İz")
	assert.deepEqual(zh("mir。"), ["伊兹密尔。"])
})

test("caption corrections take priority for the same source", () => {
	const entries = [...hwmrGlossary,
		{ lang: "zh", from: "firstborn Son of God", to: "神的长子" },
		{ lang: "zh", from: "Lord Jesus", to: "主耶稣自己" },
		{ lang: "en", from: "神人", to: "God-man" },
	]
	assert.deepEqual(captions("zh", entries)("Firstborn Son of God 与 Lord Jesus。"), ["神的长子 与 主耶稣自己。"])
	assert.deepEqual(captions("en", entries)("神人。"), ["God-man。"])
})

test("validation permits distinct bilingual translations and rejects a duplicated pair", () => {
	const testament = { lang: "en-zh", from: "New Testament", to: "新约" }
	assert.equal(glossaryProblem([
		testament, { ...testament, from: "new covenant" }, { ...testament, to: "新约圣经" },
		{ lang: "en", from: testament.from, to: "the New Testament" },
	]), undefined)
	assert.deepEqual(glossaryProblem([testament, { ...testament, from: "NEW Testament" }]), {
		error: "glossaryBilingualDuplicate", index: 1,
	})
	const economy = ["God's economy", "God’s economy"].map(from => ({ lang: "en-zh", from, to: "神的经纶" }))
	assert.deepEqual(glossaryProblem(economy), { error: "glossaryBilingualDuplicate", index: 1 })
	assert.deepEqual(glossaryProblem([{ ...testament, from: testament.to, to: testament.from }]), {
		error: "glossaryBilingualFormat", index: 0,
	})
})

test("HWMR corrects church phrases without changing the verb 教会 or unrelated spiritual terms", () => {
	const zh = captions("zh", hwmrGlossary)
	zh("他教会我们在地方教")
	assert.deepEqual(zh("会过教会生活，认识三位一体的神和神的经济。"), [
		"他教会我们在地方召会过召会生活，认识三一神和神的经纶。",
	])
	assert.equal(zh("圣灵、那灵、生命之灵与复兴。").at(-1), "圣灵、那灵、生命之灵与复兴。")
	const en = captions("en", hwmrGlossary)
	en("The life giving sp")
	assert.deepEqual(en("irit and the body of christ."), ["The life-giving Spirit and the Body of Christ."])
})

test("HWMR corrects additional church terms across split captions", () => {
	const en = captions("en", hwmrGlossary)
	en("We read about the lord jesus ch")
	en("rist, the spirit of god, the spirit of li")
	assert.deepEqual(en("fe, the spirit of christ, and a spirit of goodwill."), [
		"We read about the Lord Jesus Christ, the Spirit of God, the Spirit of life, the Spirit of Christ, and a spirit of goodwill.",
	])
	const zh = captions("zh", hwmrGlossary)
	zh("他教会我们认识七个教")
	zh("会、教会的立")
	zh("场与教会聚")
	assert.deepEqual(zh("会，也谈到圣灵。"), ["他教会我们认识七个召会、召会的立场与召会聚会，也谈到圣灵。"])
})

test("HWMR corrects Lord Jesus and Lord Jesus Christ across split captions", () => {
	const en = captions("en", hwmrGlossary)
	assert.deepEqual(en("They spoke of the lord jesus"), ["They spoke of the Lord Jesus"])
	assert.deepEqual(en(" christ, prayed to the lord jesus, and read overlord jesus and lord jesusa."), [
		"They spoke of the Lord Jesus Christ, prayed to the Lord Jesus, and read overlord jesus and lord jesusa.",
	])
})

test("HWMR corrects 基督身体的建造 across split captions", () => {
	const zh = captions("zh", hwmrGlossary)
	zh("他教会我们认识基督的身体，也谈到基督的身")
	zh("体的建")
	assert.deepEqual(zh("造和房屋的建造。"), ["他教会我们认识基督的身体，也谈到基督身体的建造和房屋的建造。"])
})

test("a partial match can change as new letters arrive, without replacing the result again", () => {
	const send = captions("en")
	assert.deepEqual(send("holy"), ["Holy"])
	assert.deepEqual(send(" spr"), ["Holy spr"])
	assert.deepEqual(send("ITE"), ["Holy Spirit"])
	assert.deepEqual(send("s"), ["Holy sprITEs"])
	assert.deepEqual(send(" spirit!"), ["Holy sprITEs Ghost!"])
})

test("English matches whole words and literal punctuation, including next to Chinese text", () => {
	const send = captions("en")
	assert.deepEqual(send("unholy spirits _holy holy2 éholy holyé 圣林中SPIRIT文 (a+b) aaab"), [
		"unholy spirits _holy holy2 éholy holyé 圣林中Ghost文 (<b>$&</b>) aaab",
	])
})

test("only matching output languages use the glossary, including Chinese inside a sentence", () => {
	const send = captions("zh")
	assert.deepEqual(send("我们求圣"), ["我们求圣"])
	assert.deepEqual(send("林，Spirit。"), ["我们求圣灵，灵。"])
	assert.equal(realtimeCorrections(glossary, "ms"), null)
	assert.equal(realtimeCorrections([], "en"), null)
})

test("a longer phrase can replace a provisional sentence break", () => {
	const send = captions("en")
	assert.deepEqual(send("St."), ["St."])
	assert.deepEqual(send(" Jo"), ["St. ", "Jo"])
	assert.deepEqual(send("hn spoke. He ate 3.14 loaves."), ["Saint John spoke. ", "He ate 3.14 loaves."])
})

test("character-sized updates preserve the whole text across multiple line limits", () => {
	const send = captions("en")
	const prefix = "x".repeat(236) + " "
	let lines
	for (const part of prefix + "holy sprite, " + "x".repeat(500) + "holy spirit!") lines = send(part)
	assert.equal(lines.join(""), prefix + "Holy Spirit, " + "x".repeat(500) + "holy Ghost!")
	assert.ok(lines.length > 2)
})

test("wrapping an unbroken word does not create a new word boundary", () => {
	const send = captions("en")
	const prefix = "x".repeat(240)
	send(prefix + "holy followed by")
	assert.equal(send(" holy").join(""), prefix + "holy followed by Holy")
})
