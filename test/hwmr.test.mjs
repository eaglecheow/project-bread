import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { hwmrGlossary } from "../site/hwmr.mjs"

test("the HWMR preset includes every English and Simplified Chinese pair in TSV order", () => {
	const vocabulary = readFileSync(new URL("../docs/hwmr-vocabulary.tsv", import.meta.url), "utf8")
	const expected = vocabulary.trimEnd().split(/\r?\n/).slice(1).map(row => {
		const [from, to] = row.split("\t", 2)
		return { lang: "en-zh", from, to }
	})
	assert.deepEqual(hwmrGlossary.filter(entry => entry.lang === "en-zh"), expected)
})
