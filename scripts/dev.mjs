const config = "wrangler.jsonc"
const server = { hostname: "127.0.0.1", port: 8787 }
const captionEndpoints = new Set([
	"https://api.openai.com/v1/audio/transcriptions",
	"https://api.openai.com/v1/chat/completions",
])

process.env.WRANGLER_LOG = "log"
process.env.WRANGLER_WRITE_LOGS = "false"
process.env.CLOUDFLARE_CF_FETCH_ENABLED = "false"
process.env.X_LOCAL_EXPLORER = "false"
process.env.X_LOCAL_OBSERVABILITY = "false"

const { unstable_getVarsForDev, unstable_startWorker } = await import("wrangler")

async function outboundService(request) {
	if (request.method !== "POST" || !captionEndpoints.has(request.url)) {
		return new Response(null, { status: 403 })
	}
	try {
		return await fetch(request.url, {
			method: "POST",
			headers: {
				Authorization: request.headers.get("Authorization"),
				"Content-Type": request.headers.get("Content-Type"),
			},
			body: await request.arrayBuffer(),
			redirect: "error",
			signal: request.signal,
		})
	} catch {
		return new Response(null, { status: 502 })
	}
}

const secrets = unstable_getVarsForDev(config, undefined, {}, undefined, true, {
	required: ["ADMIN_PASSWORD", "OPENAI_API_KEY", "OPENAI_API_KEY_TEST"],
})
const localSecret = name => secrets[name]?.value?.trim() || process.env[name]?.trim()
const adminPassword = secrets.ADMIN_PASSWORD?.value || process.env.ADMIN_PASSWORD
const openaiKey = localSecret("OPENAI_API_KEY") || localSecret("OPENAI_API_KEY_TEST")

try {
	await unstable_startWorker({
		config,
		assets: "./site",
		bindings: {
			APP_ORIGIN: { type: "plain_text", value: process.env.APP_ORIGIN || `http://${server.hostname}:${server.port}` },
			...(adminPassword && { ADMIN_PASSWORD: { type: "secret_text", value: adminPassword } }),
			...(openaiKey && { OPENAI_API_KEY: { type: "secret_text", value: openaiKey } }),
		},
		dev: { server, outboundService, remote: false, inspector: false },
		sendMetrics: false,
	})
} catch {
	console.error("Could not start the local dev server.")
	process.exitCode = 1
}
