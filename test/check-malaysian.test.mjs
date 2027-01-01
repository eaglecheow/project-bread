import assert from "node:assert/strict"
import { test } from "node:test"
import { checkMalaysian } from "../scripts/check-malaysian.mjs"

const env = { OPENAI_API_KEY_TEST: "mock-test-key" }

function output(t) {
	const rows = []
	t.mock.method(console, "log", line => rows.push(JSON.parse(line)))
	return rows
}

function completion(text, responseFormat) {
	const content = responseFormat ? JSON.stringify({ text }) : text
	return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] })
}

test("lists the written cases offline even with a test key", async t => {
	const fetch = t.mock.method(globalThis, "fetch", () => completion("Unexpected"))
	const rows = output(t)
	await checkMalaysian([], env)
	assert.equal(rows.length, 24)
	for (const [i, row] of rows.entries()) {
		assert.equal(row.id, String(i + 1).padStart(2, "0"))
		assert.ok(row.area && row.spoken && row.essential && row.also_check)
		assert.deepEqual(Object.keys(row), ["id", "area", "spoken", "essential", "also_check"])
	}
	await checkMalaysian(["07"], {})
	assert.deepEqual(rows.slice(24), [rows[6]])
	assert.equal(fetch.mock.callCount(), 0)
})

test("rejects invalid selectors, flags and missing test keys before any request", async t => {
	const fetch = t.mock.method(globalThis, "fetch", () => completion("Unexpected"))
	for (const args of [["--paid"], ["25", "--paid"], ["01", "02"], ["all", "--pay"], ["01", "--paid", "--paid"]]) {
		await assert.rejects(checkMalaysian(args, env), /check-malaysian/)
	}
	await assert.rejects(checkMalaysian(["all", "--paid"], { OPENAI_API_KEY: "other" }), /OPENAI_API_KEY_TEST/)
	await assert.rejects(checkMalaysian(["01", "--paid"], { OPENAI_API_KEY_TEST: " " }), /OPENAI_API_KEY_TEST/)
	assert.equal(fetch.mock.callCount(), 0)
})

test("compares English captions in alternating order and sends only the spoken text", async t => {
	const rows = output(t)
	const requests = []
	t.mock.method(globalThis, "fetch", async (url, { body, headers }) => {
		const { model, response_format, messages: [system, user] } = JSON.parse(body)
		assert.equal(url, "https://api.openai.com/v1/chat/completions")
		assert.equal(headers.Authorization, "Bearer mock-test-key")
		assert.match(system.content, /into English only/)
		if (model === "gpt-6-luna") {
			assert.equal(response_format?.type, "json_schema")
			assert.equal(response_format.json_schema.strict, true)
			assert.deepEqual(response_format.json_schema.schema.required, ["text"])
		} else {
			assert.equal(response_format, undefined)
		}
		const profile = system.content.includes("Cantonese") ? "MY" : "general"
		const caption = `${model} ${profile}`
		requests.push([caption, user.content])
		return completion(caption, response_format)
	})
	await checkMalaysian(["all", "--paid"], env)
	assert.equal(requests.length, 96)
	assert.equal(rows.length, 24)
	const expected = {
		standardGeneral: "gpt-4.1-mini general",
		standardMalaysian: "gpt-4.1-mini MY",
		liveGeneral: "gpt-6-luna general",
		liveMalaysian: "gpt-6-luna MY",
	}
	for (const [i, row] of rows.entries()) {
		assert.deepEqual(Object.keys(row), ["id", "area", "spoken", "essential", "also_check", "captions"])
		assert.deepEqual(row.captions, expected)
		const order = Object.values(expected).map(caption => [caption, row.spoken])
		assert.deepEqual(requests.slice(i * 4, i * 4 + 4), i % 2 ? order.reverse() : order)
	}
	assert.ok(!JSON.stringify(rows).includes(env.OPENAI_API_KEY_TEST))
})

test("one case reports empty translations as missing without retries", async t => {
	const rows = output(t)
	const fetch = t.mock.method(globalThis, "fetch", (url, { body }) => completion("", JSON.parse(body).response_format))
	await checkMalaysian(["07", "--paid"], env)
	assert.equal(fetch.mock.callCount(), 4)
	assert.equal(rows.length, 1)
	assert.equal(rows[0].id, "07")
	assert.deepEqual(Object.values(rows[0].captions), [null, null, null, null])
})

test("malformed captions get one retry per translation at most", async t => {
	const rows = output(t)
	const fetch = t.mock.method(globalThis, "fetch", (url, { body }) => (
		completion("Caption: invalid", JSON.parse(body).response_format)
	))
	await checkMalaysian(["all", "--paid"], env)
	assert.equal(fetch.mock.callCount(), 192)
	assert.equal(rows.length, 24)
	for (const row of rows) assert.deepEqual(Object.values(row.captions), [null, null, null, null])
})

test("a provider failure stops the batch without revealing provider details", async t => {
	const rows = output(t)
	const fetch = t.mock.method(globalThis, "fetch", () => {
		throw new Error("private detail mock-test-key")
	})
	await assert.rejects(checkMalaysian(["all", "--paid"], env), {
		message: "Translation failed for case 01 (standardGeneral). Stopped.",
	})
	assert.equal(fetch.mock.callCount(), 1)
	assert.deepEqual(rows, [])
})
