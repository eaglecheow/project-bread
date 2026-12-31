import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { glossaryProblem } from "../site/glossary.mjs"
import { hwmrGlossary } from "../site/hwmr.mjs"
import { terms, corrections, volumes } from "../site/hwmr-sources.mjs"

test("the HWMR preset and source pages match the bilingual vocabulary by year", () => {
	const vocabulary = readFileSync(new URL("../docs/hwmr-vocabulary.tsv", import.meta.url), "utf8")
	const [header, ...rows] = vocabulary.trimEnd().split(/\r?\n/).map(row => row.split("\t"))
	const years = header.slice(9).map(Number)
	assert.equal(terms.length, rows.length)
	const expected = rows.map(([from, to, topic, count, span, , , file, page, ...counts], index) => {
		const term = terms[index]
		assert.equal(term.topic, topic)
		assert.equal(term.count, Number(count))
		assert.equal(term.references[0].book.name, file)
		assert.equal(term.references[0].page, Number(page))
		const byYear = Object.groupBy(term.references, ref => ref.book.year)
		assert.equal(Object.keys(byYear).length, Number(span))
		assert.deepEqual(years.map(year => byYear[year]?.length ?? 0), counts.map(Number))
		return { lang: "en-zh", from, to }
	})
	assert.deepEqual(hwmrGlossary.filter(entry => entry.lang === "en-zh"), expected)
	assert.deepEqual(terms.map(term => term.entry), expected)
})

test("the catalogue has valid PDF references and 20 extra corrections beyond the preset", () => {
	assert.equal(volumes.length, 104)
	assert.equal(volumes.reduce((total, book) => total + book.pages, 0), 17537)
	const catalogue = [...terms, ...corrections]
	assert.equal(catalogue.length, 272)
	assert.equal(glossaryProblem(catalogue.map(row => row.entry)), undefined)
	assert.deepEqual(corrections.slice(0, 49).map(row => row.entry), hwmrGlossary.filter(entry => entry.lang !== "en-zh"))
	for (const { references, count } of catalogue) {
		assert.ok(count > 0 && count <= volumes.length)
		for (const { book, page } of references) assert.ok(Number.isInteger(page) && page > 0 && page <= book.pages)
	}
})
