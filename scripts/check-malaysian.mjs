import { readFile } from "node:fs/promises"
import { translate } from "../server/caption.mjs"

const fixture = new URL("../test/fixtures/malaysian-mandarin.tsv", import.meta.url)
const speech = { profile: "zh-MY", terms: [] }
const modes = [
	["standardGeneral", {}],
	["standardMalaysian", { speech }],
	["liveGeneral", { live: true }],
	["liveMalaysian", { live: true, speech }],
]

async function compare({ id, spoken }, key, reverse) {
	const captions = Object.fromEntries(modes.map(([label]) => [label, null]))
	for (const [label, options] of reverse ? modes.toReversed() : modes) {
		try {
			const { text } = await translate(spoken, "en", key, { ...options, signal: AbortSignal.timeout(15_000) })
			if (text) captions[label] = text
		} catch {
			throw new Error(`Translation failed for case ${id} (${label}). Stopped.`)
		}
	}
	return captions
}

export async function checkMalaysian(args, env) {
	const [target = "all", flag] = args
	const paid = flag === "--paid"
	const [, ...lines] = (await readFile(fixture, "utf8")).trimEnd().split(/\r?\n/)
	const cases = lines.map(line => {
		const [id, area, spoken, essential, also_check] = line.split("\t")
		return { id, area, spoken, essential, also_check }
	}).filter(row => target === "all" || row.id === target)
	if (!cases.length || args.length > (paid ? 2 : 1)) {
		throw new Error("Run node scripts/check-malaysian.mjs <01-24|all> [--paid]")
	}
	const key = paid && env.OPENAI_API_KEY_TEST?.trim()
	if (paid && !key) throw new Error("Set OPENAI_API_KEY_TEST to run the paid translation check")

	for (const [i, row] of cases.entries()) {
		if (paid) row.captions = await compare(row, key, i % 2)
		console.log(JSON.stringify(row))
	}
}

if (import.meta.main) {
	try {
		await checkMalaysian(process.argv.slice(2), process.env)
	} catch (error) {
		console.error(error.message)
		process.exitCode = 1
	}
}
