import { readFileSync } from "node:fs"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"

const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"))

export function startWorker(bindings, outboundService) {
	const options = convertV4MiniflareOptions({
		cf: false,
		modules: true,
		scriptPath: config.main,
		compatibilityDate: config.compatibility_date,
		bindings: { ...config.vars, ...bindings },
		outboundService,
	})
	return new Miniflare(options)
}
