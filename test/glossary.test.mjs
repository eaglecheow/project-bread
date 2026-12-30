import assert from "node:assert/strict"
import { test } from "node:test"
import { realtimeCorrections } from "../site/glossary.mjs"

const glossary = [
	{ lang: "en", from: "holy", to: "Holy" },
	{ lang: "en", from: "holy sprite", to: "Holy Spirit" },
	{ lang: "en", from: "spirit", to: "Ghost" },
	{ lang: "en", from: "st. john", to: "Saint John" },
	{ lang: "en", from: "a+b", to: "<b>$&</b>" },
	{ lang: "zh", from: "圣林", to: "圣灵" },
	{ lang: "zh", from: "spirit", to: "灵" },
]

function captions(lang) {
	const correct = realtimeCorrections(glossary, lang)
	const history = []
	return delta => {
		const { lines, stable } = correct(delta)
		const visible = [...history, ...lines]
		history.push(...lines.slice(0, stable))
		return visible
	}
}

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
