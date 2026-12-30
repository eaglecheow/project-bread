export default {
	fetch(request, env) {
		if (request.method !== "GET" || new URL(request.url).pathname !== "/health") {
			return new Response("Not found", { status: 404 })
		}

		return Response.json(
			{ keyConfigured: Boolean(env.OPENAI_API_KEY) },
			{ headers: { "Cache-Control": "no-store" } },
		)
	},
}
