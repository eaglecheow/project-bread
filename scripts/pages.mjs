import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { join, relative, sep } from "node:path"

const publicFiles = [
	"app.mjs", "caption-context.mjs", "glossary.mjs", "hwmr.mjs", "microphone.mjs", "pcm-worklet.mjs",
	"speech.mjs", "stream.mjs", "strings.mjs", "style.css", "icon.svg", "terminology.mjs", "terminology.css", "hwmr-sources.mjs",
	"assets/pasture.png", "assets/dm-sans.woff2", "assets/dm-sans-license.txt",
	"assets/fraunces.woff2", "assets/fraunces-license.txt",
]

export async function buildPages(output, apiOrigin) {
	let html = await readFile("site/index.html", "utf8")
	if (apiOrigin) {
		const url = URL.canParse(apiOrigin) ? new URL(apiOrigin) : null
		if (!url || url.protocol !== "https:" || !/^[a-z0-9.-]+$/.test(url.hostname) ||
			(apiOrigin !== url.origin && apiOrigin !== url.origin + "/")) {
			throw new Error("BREAD_API_ORIGIN must be a bare HTTPS origin")
		}
		const meta = '<meta name="api-origin" content="">'
		if (!html.includes(meta) || !html.includes("connect-src 'self';")) {
			throw new Error("Missing API configuration in site/index.html")
		}
		html = html.replace(meta, `<meta name="api-origin" content="${url.origin}">`)
			.replace("connect-src 'self';", `connect-src 'self' ${url.origin} wss://${url.host};`)
	}
	await mkdir(output, { recursive: true })
	const allowed = new Set(["assets", "index.html", ...publicFiles])
	for (const entry of await readdir(output, { recursive: true, withFileTypes: true })) {
		const name = relative(output, join(entry.parentPath, entry.name)).split(sep).join("/")
		if (entry.isSymbolicLink() || !allowed.has(name)) throw new Error("Unexpected file in Pages output: " + name)
	}
	await mkdir(join(output, "assets"), { recursive: true })
	for (const file of publicFiles) await copyFile(join("site", file), join(output, file))
	await writeFile(join(output, "index.html"), html)
}

if (import.meta.main) await buildPages("dist", process.env.BREAD_API_ORIGIN)
