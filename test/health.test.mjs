import assert from "node:assert/strict"
import { test } from "node:test"
import { startWorker } from "./worker.mjs"

test("GET /health reports key availability without calling any paid service", async (t) => {
	let requests = 0
	for (const [env, configured] of [
		[{}, false],
		[{ OPENAI_API_KEY: "not-a-real-key" }, true],
		[{ OPENAI_API_KEY_TEST: "test-only" }, true],
	]) {
		const worker = startWorker(env, () => {
			requests++
			return new Response(null, { status: 500 })
		})
		t.after(() => worker.dispose())
		const response = await worker.dispatchFetch("https://worker.test/health")
		assert.equal(response.status, 200)
		assert.equal(response.headers.get("cache-control"), "no-store")
		assert.deepEqual(await response.json(), { keyConfigured: configured })
	}
	assert.equal(requests, 0)
})
