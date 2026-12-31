import { readFileSync } from "node:fs"
import { buildSync } from "esbuild"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"

const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"))
const durableObjects = Object.fromEntries((config.durable_objects?.bindings ?? []).map(
	({ name, class_name }) => [name, { className: class_name, useSQLite: true }],
))

const bundle = buildSync({
	entryPoints: [config.main], bundle: true, write: false, format: "esm", external: ["cloudflare:*"],
}).outputFiles[0].text

export function workerOptions({ bindings, outboundService, now, https = false }) {
	const modules = [{ type: "ESModule", path: config.main, contents: bundle }]
	if (now !== undefined) {
		modules.unshift({
			type: "ESModule",
			path: "clock.mjs",
			contents: `Date.now = () => ${now}; export { default } from "./${config.main}"; export * from "./${config.main}"`,
		})
	}
	return convertV4MiniflareOptions({
		cf: false,
		host: "127.0.0.1",
		https,
		modules,
		compatibilityDate: config.compatibility_date,
		durableObjects,
		bindings: { ...config.vars, ...bindings },
		outboundService,
	})
}

export function startWorker(bindings, outboundService, https = false) {
	return new Miniflare(workerOptions({ bindings, outboundService, https }))
}
