import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { buildPages } from "../scripts/pages.mjs"

test("the Pages site points only at the configured HTTPS API origin", async t => {
	const output = await mkdtemp(join(tmpdir(), "bread-pages-"))
	t.after(() => rm(output, { recursive: true, force: true }))
	const api = "https://bread.example"
	await buildPages(output, api)
	const html = await readFile(join(output, "index.html"), "utf8")
	assert.ok(html.includes(`<meta name="api-origin" content="${api}">`))
	assert.deepEqual(html.match(/connect-src [^;]+;/g), [`connect-src 'self' ${api} wss://bread.example;`])
	const files = await readdir(output, { recursive: true })
	assert.ok(files.includes("app.mjs"))
	assert.ok(files.includes("caption-context.mjs"))
	assert.ok(files.includes("glossary.mjs"))
	assert.ok(files.includes("hwmr.mjs"))
	assert.ok(files.includes("pcm-worklet.mjs"))
	assert.ok(files.includes("speech.mjs"))
	assert.ok(files.includes("stream.mjs"))
	assert.ok(files.includes("assets/pasture.png"))
	for (const path of files.filter(path => /\.(?:html|css|mjs)$/.test(path))) {
		const data = await readFile(join(output, path), "utf8")
		assert.doesNotMatch(data, /OPENAI_API_KEY|ADMIN_PASSWORD|api\.openai\.com/)
	}
	for (const bad of ["http://example.org", "https://example.org/api", "https://admin:pass@example.org", "https://*.example.org", 'https://host";.example.org', "not an origin"]) {
		await assert.rejects(buildPages(output, bad), /HTTPS origin/)
	}
})

test("rebuilding replaces the API origin and refuses to publish unexpected files", async t => {
	const output = await mkdtemp(join(tmpdir(), "bread-pages-"))
	t.after(() => rm(output, { recursive: true, force: true }))
	await buildPages(output, "https://first.example/")
	await buildPages(output, "https://second.example")
	const html = await readFile(join(output, "index.html"), "utf8")
	assert.match(html, /https:\/\/second\.example/)
	assert.doesNotMatch(html, /first\.example/)
	await writeFile(join(output, "worker.mjs"), "private fixture")
	await assert.rejects(buildPages(output, "https://second.example"), /unexpected file/i)
	assert.equal(await readFile(join(output, "worker.mjs"), "utf8"), "private fixture")
})
