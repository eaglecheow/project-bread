import { globSync, readFileSync } from "node:fs"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"

const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"))
const durableObjects = Object.fromEntries((config.durable_objects?.bindings ?? []).map(
	({ name, class_name }) => [name, { className: class_name, useSQLite: true }],
))

export function workerOptions({ bindings, outboundService, now, https = false }) {
	const modules = [config.main, "site/glossary.mjs", "site/hwmr.mjs", ...globSync("server/*.mjs")]
		.map(path => ({ type: "ESModule", path }))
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
