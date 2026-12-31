import { maxGlossaryPairs } from "./glossary.mjs"
import { hwmrGlossary } from "./hwmr.mjs"
import { terms, corrections, volumes } from "./hwmr-sources.mjs"

const byId = id => document.getElementById(id)
const table = byId("library-table")
const tabs = byId("library-tabs").querySelectorAll("button")
const search = byId("library-search")
const topic = byId("library-topic")
const year = byId("library-year")
const preset = byId("library-preset")
const field = byId("library-field")
const message = byId("selection-message")
const manual = byId("selection-manual")
const copyButtons = document.querySelectorAll("#selection-tools [data-field]")
const catalogue = [...terms, ...corrections]
const selected = new Set(hwmrGlossary)
const savedFilters = new Map()
const years = [...new Set(volumes.map(book => book.year))]
const topics = [...new Set(terms.map(row => row.topic))].sort()
const fields = { "en-zh": "glossaryBilingual", en: "glossaryEnglish", zh: "glossaryChinese" }

let panel = "finder"
let text
let copying

function node(tag, ...children) {
	const element = document.createElement(tag)
	element.append(...children)
	return element
}

function phrase(value, lang) {
	const span = node("span", value)
	span.lang = lang
	return span
}

function folded(value) {
	return value.trim().toLowerCase().replaceAll("’", "'")
}

function topicName(value) {
	return text.topics?.[value] ?? value
}

function pageNumbers(references) {
	const first = references[0]
	const button = node("button", first.book.year + " · " + text.page(first.page))
	button.setAttribute("aria-expanded", "false")
	button.addEventListener("click", () => {
		const row = button.closest("tr")
		const open = button.getAttribute("aria-expanded") === "true"
		button.setAttribute("aria-expanded", String(!open))
		if (open) {
			row.nextElementSibling.remove()
			return
		}
		const list = node("ul")
		list.tabIndex = 0
		for (const { book, page } of references) list.append(node("li", book.name + " · " + text.page(page)))
		const cell = node("td", list)
		cell.colSpan = row.cells.length
		cell.className = "page-list"
		row.after(node("tr", cell))
	})
	return button
}

function coverage(count, total) {
	const progress = node("progress")
	progress.setAttribute("aria-hidden", "true")
	progress.max = total
	progress.value = count
	return node("span", progress, count + " / " + total)
}

function renderFinder(add, matches, inYear) {
	const total = volumes.filter(inYear).length
	const pairs = terms.filter(({ entry, topic: name }) => matches(entry) && (!topic.value || topic.value === name))
		.map(term => ({ ...term, references: term.references.filter(ref => inYear(ref.book)) }))
		.filter(term => term.references.length)
		.sort((a, b) => b.references.length - a.references.length)
	for (const { entry, topic, references } of pairs) {
		const label = node("div", phrase(entry.from, "en"), node("small", topicName(topic)))
		const cells = [label, phrase(entry.to, "zh-Hans"), coverage(references.length, total)]
		if (!year.value) cells.push(new Set(references.map(ref => ref.book.year)).size + " / " + years.length)
		add(...cells, pageNumbers(references))
	}
	return text.pairCount(pairs.length, terms.length, total, year.value)
}

function renderSources(add, query, inYear) {
	const books = volumes.filter(book => inYear(book) && folded(book.name + " " + book.zip).includes(query))
	for (const book of books) add(book.name, book.zip, book.pages, text[book.text])
	return text.volumeCount(books.length, volumes.length)
}

export function selectedEntries() {
	return catalogue.map(row => row.entry).filter(entry => selected.has(entry))
}

function updateSelection() {
	copying = null
	manual.hidden = true
	message.textContent = ""
	byId("selection-count").textContent = text.selectionCount(selected.size, maxGlossaryPairs)
	byId("add-selection").disabled = !selected.size
	for (const button of copyButtons) {
		const lang = button.dataset.field
		const count = [...selected].filter(entry => entry.lang === lang).length
		button.textContent = text.copyField(text[fields[lang]], count)
		button.disabled = !count
	}
}

function choice(entry, core) {
	const input = node("input")
	input.type = "checkbox"
	input.checked = selected.has(entry)
	input.setAttribute("aria-label", entry.from + " = " + entry.to)
	input.addEventListener("change", () => {
		if (input.checked && selected.size >= maxGlossaryPairs) {
			input.checked = false
			message.textContent = text.glossaryLimit
			return
		}
		if (input.checked) selected.add(entry)
		else selected.delete(entry)
		if (preset.value !== "chosen") return updateSelection()
		const index = [...table.querySelectorAll("input")].indexOf(input)
		renderRows()
		const remaining = table.querySelectorAll("input")
		const next = remaining[index] ?? remaining[index - 1] ?? preset
		next.focus()
	})
	const from = phrase(entry.from, entry.lang === "zh" ? "zh-Hans" : "en")
	return node("label", input, node("span", from, node("small", core ? text.preset : text.optional)))
}

function renderSelection(add, matches, body) {
	updateSelection()
	let shown = 0
	for (const [lang, key] of Object.entries(fields)) {
		if (field.value && field.value !== lang) continue
		let heading = true
		for (const { entry, count, references } of catalogue) {
			if (entry.lang !== lang || !matches(entry)) continue
			const core = hwmrGlossary.includes(entry)
			if (preset.value === "chosen" && !selected.has(entry)) continue
			if (preset.value === "preset" && !core) continue
			if (preset.value === "optional" && core) continue
			if (heading) {
				const title = node("th", text[key])
				title.colSpan = 4
				body.append(node("tr", title))
				heading = false
			}
			const to = phrase(entry.to, lang === "en" ? "en" : "zh-Hans")
			add(choice(entry, core), to, count + " / " + volumes.length, pageNumbers(references))
			shown++
		}
	}
	return text.entryCount(shown, catalogue.length)
}

function renderRows() {
	const headings = {
		finder: [text.english, text.chinese, text.volumes, ...(year.value ? [] : [text.years]), text.pdfPages],
		selection: [text.source, text.preferred, text.volumes, text.pdfPages],
		sources: [text.filename, text.archive, text.pages, text.text],
	}[panel]
	const body = node("tbody")
	const add = (...values) => {
		const row = node("tr")
		for (const [index, value] of values.entries()) {
			const cell = node("td", value)
			cell.dataset.label = headings[index]
			row.append(cell)
		}
		body.append(row)
	}
	const query = folded(search.value)
	const matches = entry => folded(entry.from + " " + entry.to).includes(query)
	const inYear = book => !year.value || book.year === Number(year.value)
	let count
	if (panel === "finder") count = renderFinder(add, matches, inYear)
	if (panel === "selection") count = renderSelection(add, matches, body)
	if (panel === "sources") count = renderSources(add, query, inYear)
	byId("library-count").textContent = count
	table.hidden = body.childElementCount === 0
	byId("library-empty").hidden = !table.hidden
	table.dataset.panel = panel
	table.replaceChildren(node("thead", node("tr", ...headings.map(label => node("th", label)))), body)
}

function renderPanel() {
	for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.panel === panel))
	byId("library-title").textContent = panel === "sources" ? text.sources : text[panel + "Title"]
	byId("library-note").textContent = text[panel + "Note"]
	byId("selection-tools").hidden = panel !== "selection"
	search.placeholder = panel === "sources" ? text.searchFiles : text.searchTerms
	search.setAttribute("aria-label", search.placeholder)
	topic.hidden = panel !== "finder"
	year.hidden = panel === "selection"
	preset.hidden = field.hidden = panel !== "selection"
	renderRows()
}

export function renderLibrary(dictionary) {
	text = dictionary
	byId("library-loading").hidden = true
	byId("library-content").hidden = false
	byId("library-years").textContent = text.yearRange(years.at(-1), years[0])
	byId("volume-total").textContent = volumes.length
	byId("page-total").textContent = volumes.reduce((sum, book) => sum + book.pages, 0).toLocaleString(document.documentElement.lang)
	byId("term-total").textContent = terms.length
	byId("selection-reset").textContent = text.resetSelection(hwmrGlossary.length)
	const current = topic.value
	topic.replaceChildren(new Option(text.allTopics, ""), ...topics.map(name => new Option(topicName(name), name)))
	topic.value = current
	year.options[0].textContent = text.allYears
	renderPanel()
}

function selectPanel(name) {
	savedFilters.set(panel, { query: search.value, year: year.value })
	panel = name
	const saved = savedFilters.get(panel)
	search.value = saved?.query ?? ""
	year.value = saved?.year ?? ""
	renderPanel()
}

year.add(new Option("", ""))
for (const value of years) year.add(new Option(value, value))
for (const tab of tabs) tab.addEventListener("click", () => selectPanel(tab.dataset.panel))
for (const filter of [topic, year, preset, field]) filter.addEventListener("change", renderRows)
search.addEventListener("input", renderRows)
byId("selection-clear").addEventListener("click", () => {
	selected.clear()
	if (preset.value === "chosen") preset.value = ""
	renderRows()
})
byId("selection-reset").addEventListener("click", () => {
	selected.clear()
	for (const entry of hwmrGlossary) selected.add(entry)
	renderRows()
})
for (const button of copyButtons) button.addEventListener("click", async () => {
	const lang = button.dataset.field
	const lines = selectedEntries().filter(entry => entry.lang === lang).map(entry => entry.from + " = " + entry.to).join("\n")
	const name = text[fields[lang]]
	copying = button
	manual.hidden = true
	try {
		await navigator.clipboard.writeText(lines)
		if (copying === button) message.textContent = text.fieldCopied(name)
	} catch {
		if (copying !== button || !button.offsetWidth) return
		manual.value = lines
		manual.hidden = false
		manual.focus()
		manual.select()
		message.textContent = text.copyManually(name)
	}
})
