import assert from "node:assert/strict"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { extname, join } from "node:path"
import { test } from "node:test"
import { chromium } from "playwright"
import { buildPages } from "../scripts/pages.mjs"
import { startWorker } from "./worker.mjs"

const types = {
	".html": "text/html; charset=utf-8",
	".css": "text/css",
	".mjs": "text/javascript",
	".svg": "image/svg+xml",
	".png": "image/png",
	".woff2": "font/woff2",
}

async function serve(t, upstream) {
	const output = await mkdtemp(join(tmpdir(), "bread-site-"))
	t.after(() => rm(output, { recursive: true, force: true }))
	const assets = new Map()
	const server = createServer((request, response) => {
		const asset = assets.get(request.url)
		if (!asset) return response.writeHead(404).end()
		response.writeHead(200, { "Content-Type": asset.type }).end(asset.data)
	})
	server.listen(0, "127.0.0.1")
	await once(server, "listening")
	t.after(() => server.close())
	const origin = "http://127.0.0.1:" + server.address().port
	const worker = startWorker({
		ADMIN_PASSWORD: "test-admin",
		OPENAI_API_KEY_TEST: "test-only",
		APP_ORIGIN: origin,
	}, upstream, true)
	t.after(() => worker.dispose())
	await buildPages(output, (await worker.ready).origin)
	for (const file of await readdir(output, { recursive: true })) {
		const type = types[extname(file)]
		if (!type) continue
		const path = file === "index.html" ? "" : file.replaceAll("\\", "/")
		assets.set("/project-bread/" + path, { type, data: await readFile(join(output, file)) })
	}
	return origin + "/project-bread/"
}

const button = (page, name) => page.getByRole("button", { name, exact: true })
const accessCode = page => page.getByLabel("6-character access code")
const tracks = page => page.evaluate(() => window.tracks.map(track => track.readyState))

async function open(browser, url, width, clockOffset = 0) {
	const page = await browser.newPage({
		permissions: ["microphone", "clipboard-read", "clipboard-write"],
		viewport: { width, height: 800 },
	})
	page.setDefaultTimeout(20_000)
	if (clockOffset) await page.clock.install({ time: new Date(Date.now() + clockOffset) })
	await page.addInitScript(() => {
		window.tracks = []
		const media = navigator.mediaDevices
		const open = media.getUserMedia.bind(media)
		media.getUserMedia = async constraints => {
			const stream = await open(constraints)
			window.tracks.push(...stream.getTracks())
			return stream
		}
	})
	await page.goto(url)
	await page.evaluate(() => document.fonts.ready)
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
	return page
}

async function checkCaptionSizing(page) {
	await page.setViewportSize({ width: 320, height: 568 })
	const log = page.getByRole("log")
	await log.evaluate(container => {
		const original = container.firstElementChild
		const history = Array.from({ length: 20 }, (_, index) => {
			const line = original.cloneNode()
			line.textContent = (index + 1) + ". " + original.textContent.repeat(3)
			return line
		})
		container.append(...history)
		history[11].scrollIntoView({ block: "start" })
	})
	const reading = () => log.evaluate(container => {
		const top = container.parentElement.getBoundingClientRect().top
		const line = [...container.children].find(p => p.getBoundingClientRect().bottom > top)
		return { text: line.textContent, size: parseFloat(getComputedStyle(line).fontSize) }
	})
	const initial = await reading()
	assert.match(initial.text, /^12\. /)
	await button(page, "Increase caption size").click()
	const enlarged = await reading()
	assert.ok(enlarged.size > initial.size)
	assert.equal(enlarged.text, initial.text)
	await button(page, "Decrease caption size").click()
	assert.deepEqual(await reading(), initial)
}

test("admin shares one code, two listeners join, live captions are text only and the mic stops", async t => {
	let upstreamDown = false
	const received = []
	const transcript = "Good morning. 今天我们一起学习。"
	const translated = "大家早上好。今天我们一起学习。<b>欢迎</b>"
	const url = await serve(t, async request => {
		if (upstreamDown) {
			await request.arrayBuffer()
			return new Response("private service details", { status: 500 })
		}
		const path = new URL(request.url).pathname
		if (path === "/v1/audio/transcriptions") {
			const form = await request.formData()
			const wav = Buffer.from(await form.get("file").arrayBuffer())
			received.push({ path, wav })
			return Response.json({ text: transcript })
		}
		if (path === "/v1/chat/completions") {
			received.push({ path, ...await request.json() })
			return Response.json({ choices: [{ message: { content: translated }, finish_reason: "stop" }] })
		}
		return new Response(null, { status: 404 })
	})
	const browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH || (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
		args: ["--allow-insecure-localhost", "--use-fake-device-for-media-stream"],
	})
	t.after(() => browser.close())

	const admin = await open(browser, url, 1280)
	await button(admin, "Admin login").click()
	const password = admin.getByLabel("Admin password")
	await password.fill("wrong-password")
	await button(admin, "Sign in").click()
	await admin.getByText(/password is incorrect/i).waitFor()
	await password.fill("test-admin")
	await button(admin, "Sign in").click()
	await button(admin, "Generate code").click()
	await button(admin, "Copy code").click()
	const code = await admin.evaluate(() => navigator.clipboard.readText())
	assert.match(code, /^[A-Z0-9]{6}$/)
	const signingOut = admin.waitForEvent("requestfinished", {
		predicate: request => request.url().endsWith("/api/admin/logout"),
	})
	await button(admin, "Sign out").click()
	const signedOut = await signingOut
	assert.equal((await signedOut.response()).status(), 200)
	await accessCode(admin).waitFor()
	assert.deepEqual(await tracks(admin), [])

	const listener = await open(browser, url, 390)
	await accessCode(listener).fill(code === "ABC123" ? "ZXV123" : "ABC123")
	await button(listener, "Join meeting").click()
	await listener.getByText(/invalid or has expired/i).waitFor()
	await accessCode(listener).fill("abc")
	await accessCode(listener).press("Enter")
	await listener.getByText(/enter all 6 letters/i).waitFor()
	await accessCode(listener).fill(code.toLowerCase())
	await accessCode(listener).press("Enter")
	await listener.getByLabel("Caption language").selectOption("zh-Hans")
	assert.deepEqual(await tracks(listener), [])
	assert.equal(received.length, 0)

	await accessCode(admin).fill(code)
	await button(admin, "Join meeting").click()
	await button(admin, "Start microphone").waitFor()
	await button(listener, "Start microphone").click()
	await listener.getByText(translated, { exact: true }).first().waitFor()
	assert.deepEqual(await tracks(listener), ["live"])
	for (const [width, height] of [[320, 568], [568, 320], [1024, 500], [390, 844]]) {
		await listener.setViewportSize({ width, height })
		const stop = await button(listener, "Stop microphone").boundingBox()
		assert.ok(stop.y >= 0 && stop.y + stop.height <= height, "Stop should be visible at " + width)
		assert.ok(await listener.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
	}
	await button(listener, "Stop microphone").click()
	await button(listener, "Start microphone").waitFor()
	assert.deepEqual(await tracks(listener), ["ended"])
	assert.equal(await listener.locator("audio,video,#captions b").count(), 0)
	await checkCaptionSizing(listener)
	assert.equal(await listener.getByRole("log").locator("p").first().getAttribute("lang"), "zh-Hans")
	assert.equal(received[0].wav.toString("ascii", 0, 4), "RIFF")
	assert.equal(received[0].wav.readUInt32LE(24), 16_000)
	assert.ok(received[0].wav.length <= 256_044)
	assert.ok(JSON.stringify(received[1].messages).includes(transcript))
	assert.match(JSON.stringify(received[1].messages), /simplified chinese/i)
	await button(listener, "Leave meeting").click()
	await accessCode(listener).waitFor()
	assert.equal(await listener.getByText(translated).count(), 0)
	assert.deepEqual(await listener.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie]), [0, 0, ""])

	await admin.evaluate(() => {
		navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("", "NotAllowedError") }
	})
	await button(admin, "Start microphone").click()
	await admin.getByText(/microphone access was denied/i).waitFor()
	await button(admin, "Start microphone").waitFor()

	const late = await open(browser, url, 320, 6 * 3_600_000)
	await late.getByLabel("Interface language").selectOption("zh-Hans")
	await late.getByLabel("6 位访问码").fill(code)
	await button(late, "加入会议").click()
	const choice = late.getByLabel("字幕语言")
	await choice.waitFor()
	assert.equal(await choice.inputValue(), "zh-Hans")
	await choice.selectOption("zh-Hant")
	await late.getByLabel("界面语言").selectOption("en")
	assert.equal(await late.getByLabel("Caption language").inputValue(), "zh-Hant")
	await button(late, "Start microphone").click()
	await button(late, "Stop microphone").waitFor()
	assert.deepEqual(await tracks(late), ["live"])
	await late.clock.fastForward(3 * 3_600_000 + 500)
	await late.getByText(/meeting access has ended/i).waitFor()
	assert.deepEqual(await tracks(late), ["ended"])
	assert.equal(await late.locator("#captions p").count(), 0)

	upstreamDown = true
	await accessCode(listener).fill(code)
	await button(listener, "Join meeting").click()
	await button(listener, "Start microphone").click()
	await listener.getByText(/caption service is unavailable/i).waitFor()
	assert.equal(await listener.getByText("private service details").count(), 0)
	assert.deepEqual(await tracks(listener), ["ended", "ended"])
	await button(listener, "Start microphone").waitFor()
})
