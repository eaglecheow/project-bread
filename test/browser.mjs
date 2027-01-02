import assert from "node:assert/strict"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { extname, join } from "node:path"
import { test } from "node:test"
import { Response as Upgrade, WebSocketPair } from "miniflare"
import { chromium } from "playwright"
import { buildPages } from "../scripts/pages.mjs"
import { hwmrGlossary } from "../site/hwmr.mjs"
import { startWorker } from "./worker.mjs"
import { wav } from "./wav.mjs"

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

async function launchBrowser(t) {
	const browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH || (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
		args: ["--allow-insecure-localhost", "--use-fake-device-for-media-stream"],
	})
	t.after(() => browser.close())
	return browser
}

async function open(browser, url, width, clockOffset = 0) {
	const context = await browser.newContext({
		permissions: ["microphone", "clipboard-read", "clipboard-write"],
		viewport: { width, height: 800 },
	})
	const page = await context.newPage()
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

async function createMeeting(page) {
	await button(page, "Admin login").click()
	await page.getByLabel("Admin password").fill("test-admin")
	await button(page, "Sign in").click()
	await button(page, "Generate code").click()
	await button(page, "Copy code").click()
	const code = await page.evaluate(() => navigator.clipboard.readText())
	await button(page, "Sign out").click()
	return code
}

async function joinMeeting(page, code) {
	await accessCode(page).fill(code)
	await button(page, "Join meeting").click()
	await button(page, "Start microphone").waitFor()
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
	const browser = await launchBrowser(t)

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
	await listener.evaluate(() => { location.hash = "terminology" })
	await listener.waitForURL(url)
	assert.ok(await button(listener, "Stop microphone").isVisible())
	assert.deepEqual(await tracks(listener), ["live"])
	for (const [width, height] of [[320, 568], [480, 320], [568, 320], [1024, 500], [390, 844]]) {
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

test("listeners choose a mode for one meeting, stream captions and release the mic on Stop or cancellation", async t => {
	const requests = []
	let liveDelta
	let draft = "他们说，"
	let final = "他们说，Hello everyone.请进。干杯。"
	const translations = {
		"Hello everyone.": "大家好。",
		"明天八点见。": "Meet at eight tomorrow.",
		"明天九点见。地点在新山。": "Meet at nine tomorrow in Johor Bahru.",
	}
	let hold = false
	let fail = false
	const url = await serve(t, async request => {
		requests.push(request.url)
		if (request.method === "POST") {
			const body = await request.json()
			assert.equal(body.model, "gpt-6-luna")
			const text = translations[body.messages.at(-1).content]
			const content = body.response_format ? JSON.stringify({ text }) : text
			return Response.json({ choices: [{ message: { content } }] })
		}
		const [client, socket] = Object.values(new WebSocketPair())
		socket.accept()
		let sent = false
		const send = event => socket.send(JSON.stringify(event))
		const transcription = "conversation.item.input_audio_transcription."
		socket.addEventListener("message", ({ data }) => {
			const event = JSON.parse(data)
			if (event.type === "session.update") {
				if (fail) return send({ type: "error", error: { message: "private provider details" } })
				if (!hold) send({ type: "session.updated" })
			} else if (event.type === "session.close") {
				for (const delta of ["好。", " 再", "见。"]) send({ type: "session.output_transcript.delta", delta })
				send({ type: "session.closed" })
			} else if (event.type === "input_audio_buffer.commit") {
				send({ type: transcription + "completed", item_id: "1", transcript: final })
			} else if (!sent) {
				sent = true
				assert.equal(Buffer.from(event.audio, "base64").length, 9600)
				if (event.type === "session.input_audio_buffer.append") {
					send({ type: "session.output_audio.delta", delta: "private" })
					for (const delta of ["<b>", "你"]) send({ type: "session.output_transcript.delta", delta })
				} else {
					liveDelta = delta => send({ type: transcription + "delta", item_id: "1", delta })
					liveDelta(draft)
				}
			}
		})
		return new Upgrade(null, { status: 101, webSocket: client })
	})
	const browser = await launchBrowser(t)
	const page = await open(browser, url, 320)
	const sockets = []
	page.on("websocket", socket => sockets.push(socket.url()))
	const code = await createMeeting(page)
	await joinMeeting(page, code)
	const other = await open(browser, url, 390)
	await joinMeeting(other, code)
	const mode = page.getByLabel("Caption mode")
	const lang = page.getByLabel("Caption language")
	const lines = page.getByRole("log").locator("p")
	assert.equal(await mode.inputValue(), "standard")
	await lang.selectOption("zh-Hant")
	await mode.selectOption("realtime")
	assert.equal(await lang.inputValue(), "zh")
	assert.deepEqual(await lang.locator("option").allTextContents(), ["English", "中文", "Bahasa Melayu"])
	await page.getByLabel("Interface language").selectOption("zh-Hans")
	assert.equal(await page.getByLabel("字幕模式").inputValue(), "realtime")
	const help = await page.getByLabel("字幕模式").evaluate(select => select.ariaDescribedByElements.map(el => el.textContent))
	assert.match(help.join(" "), /请先关闭麦克风再切换模式/)
	await page.getByLabel("界面语言").selectOption("en")
	await page.setViewportSize({ width: 320, height: 568 })
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
	assert.deepEqual(requests, [])
	await button(page, "Start microphone").click()
	await page.getByText("<b>你", { exact: true }).waitFor()
	assert.ok(await mode.isDisabled() && await lang.isDisabled())
	const stop = button(page, "Stop microphone")
	await other.getByLabel("Caption mode").selectOption("live")
	assert.equal(await mode.inputValue(), "realtime")
	assert.equal(await other.getByRole("log").textContent(), "")
	for (const [width, height] of [[320, 568], [480, 320], [568, 320]]) {
		await page.setViewportSize({ width, height })
		const bounds = await stop.boundingBox()
		assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= height, "Stop should fit at " + width)
		const fits = await mode.evaluate(select => {
			const style = getComputedStyle(select)
			const canvas = document.createElement("canvas").getContext("2d")
			canvas.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily
			const textWidth = canvas.measureText(select.selectedOptions[0].text).width
			return textWidth + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 16 <= select.clientWidth
		})
		assert.ok(fits, "Caption mode should fit at " + width)
	}
	await stop.click()
	await button(page, "Start microphone").waitFor()
	assert.deepEqual(await tracks(page), ["ended"])
	assert.deepEqual(await lines.allTextContents(), ["<b>你好。", "再见。"])
	assert.equal(await page.locator("#captions b,audio,video").count(), 0)
	assert.equal(await mode.inputValue(), "realtime")
	await mode.selectOption("live")
	assert.equal(await lang.inputValue(), "zh-Hant")
	await button(page, "Start microphone").click()
	await page.getByText("他們說，", { exact: true }).waitFor()
	liveDelta("Hello everyone.")
	await page.getByText("他們說，大家好。", { exact: true }).waitFor()
	liveDelta("请")
	await page.getByText("請", { exact: true }).waitFor()
	liveDelta("进")
	await page.getByText("請進", { exact: true }).waitFor()
	liveDelta("。")
	await page.getByText("請進。", { exact: true }).waitFor()
	liveDelta("干")
	await page.getByText("幹", { exact: true }).waitFor()
	liveDelta("杯")
	await page.getByText("乾杯", { exact: true }).waitFor()
	await stop.click()
	await button(page, "Start microphone").waitFor()
	assert.deepEqual(await lines.allTextContents(), ["<b>你好。", "再见。", "他們說，大家好。", "請進。", "乾杯。"])
	assert.equal(await lines.last().getAttribute("lang"), "zh-Hant")
	assert.equal(requests.length, 3)
	draft = "明天八点见。"
	final = "明天九点见。地点在新山。"
	await lang.selectOption("en")
	await button(page, "Start microphone").click()
	await page.getByText("Meet at eight tomorrow.", { exact: true }).waitFor()
	await stop.click()
	await button(page, "Start microphone").waitFor()
	assert.deepEqual(await lines.allTextContents(), [
		"<b>你好。", "再见。", "他們說，大家好。", "請進。", "乾杯。", "Meet at nine tomorrow in Johor Bahru.",
	])
	assert.equal(await lines.last().getAttribute("lang"), "en")
	hold = true
	await button(page, "Start microphone").click()
	await page.getByText(/connecting to live captions/i).waitFor()
	await button(page, "Cancel microphone").click()
	assert.deepEqual(await tracks(page), ["ended", "ended", "ended", "ended"])
	assert.ok(await mode.isEnabled())
	hold = false
	await button(page, "Start microphone").click()
	await stop.waitFor()
	await button(page, "Leave meeting").click()
	assert.deepEqual(await tracks(page), ["ended", "ended", "ended", "ended", "ended"])
	await joinMeeting(page, code)
	assert.equal(await mode.inputValue(), "standard")
	assert.deepEqual(await lines.allTextContents(), [])
	fail = true
	await button(other, "Start microphone").click()
	await other.getByText(/retry or choose another mode/i).waitFor()
	assert.equal(await other.getByText(/private provider details/).count(), 0)
	assert.deepEqual(await tracks(other), ["ended"])
	assert.equal(await other.getByLabel("Caption mode").inputValue(), "live")
	await other.getByLabel("Caption mode").selectOption("standard")
	assert.ok(sockets.length >= 3)
	for (const socket of sockets) assert.match(socket, /^wss:\/\/127\.0\.0\.1:\d+\/api\/stream$/)
})

test("Live applies saved HWMR corrections to translated and direct Traditional Chinese captions", async t => {
	let delta
	const lead = "甲".repeat(237)
	const prompts = []
	const url = await serve(t, async request => {
		if (request.method === "POST") {
			prompts.push((await request.json()).messages[0].content)
			return Response.json({ choices: [{ message: { content: "教会生活。" } }] })
		}
		const [client, socket] = Object.values(new WebSocketPair())
		socket.accept()
		const send = event => socket.send(JSON.stringify(event))
		const base = "conversation.item.input_audio_transcription."
		socket.addEventListener("message", ({ data }) => {
			const { type } = JSON.parse(data)
			if (type === "session.update") send({ type: "session.updated" })
			if (type === "input_audio_buffer.append" && !delta) {
				delta = text => send({ type: base + "delta", item_id: "1", delta: text })
				delta("Church life.")
			}
			if (type === "input_audio_buffer.commit") {
				send({ type: base + "completed", item_id: "1", transcript: "Church life.神的经济。" + lead + "三位一体的上帝。" })
			}
		})
		return new Upgrade(null, { status: 101, webSocket: client })
	})
	const page = await open(await launchBrowser(t), url, 320)
	await button(page, "Admin login").click()
	await page.getByLabel("Admin password").fill("test-admin")
	await button(page, "Sign in").click()
	await page.getByText("Meeting glossary (optional)").click()
	await button(page, "Add HWMR terms").click()
	await button(page, "Generate code").click()
	await button(page, "Copy code").click()
	const code = await page.evaluate(() => navigator.clipboard.readText())
	await button(page, "Sign out").click()
	await accessCode(page).fill(code)
	await button(page, "Join meeting").click()
	await page.getByLabel("Caption mode").selectOption("live")
	await page.getByLabel("Caption language").selectOption("zh-Hant")
	await button(page, "Start microphone").click()
	const lines = page.getByRole("log").locator("p")
	assert.equal(await lines.first().textContent(), "召會生活。")
	delta("神的经")
	await page.getByText("神的經", { exact: true }).waitFor()
	delta("济。")
	await page.getByText("神的經綸。", { exact: true }).waitFor()
	delta(lead + "三位一")
	await page.getByText(lead + "三位一", { exact: true }).waitFor()
	delta("体的上")
	await page.getByText("體的上", { exact: true }).waitFor()
	delta("帝。")
	await button(page, "Stop microphone").click()
	await button(page, "Start microphone").waitFor()
	assert.equal((await lines.allTextContents()).join(""), "召會生活。神的經綸。" + lead + "三一神。")
	assert.equal(prompts.length, 1)
	assert.match(prompts[0], /church life = 召会生活/)
})

test("Standard shares recent English captions only within one language and microphone run", { timeout: 30_000 }, async t => {
	const first = "The church in Johor Bahru. ".repeat(15)
	const replies = [
		first, "Go on.", "", "More.", "Pending.", "Sebentar.", "New target.", "New topic.", "New run.",
		"Original caption.", "Next with context.",
	]
	const calls = []
	const pending = Promise.withResolvers()
	const resume = Promise.withResolvers()
	t.after(() => resume.resolve())
	const url = await serve(t, async request => {
		if (request.url.endsWith("/audio/transcriptions")) {
			await request.arrayBuffer()
			return Response.json({ text: "今天的交通" })
		}
		calls.push((await request.json()).messages)
		const content = replies.shift()
		if (content === "Pending.") {
			pending.resolve()
			await resume.promise
		}
		return Response.json({ choices: [{ message: { content } }] })
	})
	const page = await open(await launchBrowser(t), url, 390)
	await button(page, "Admin login").click()
	await page.getByLabel("Admin password").fill("test-admin")
	await button(page, "Sign in").click()
	await button(page, "Generate code").click()
	await button(page, "Copy code").click()
	const code = await page.evaluate(() => navigator.clipboard.readText())
	await button(page, "Sign out").click()
	await accessCode(page).fill(code)
	await button(page, "Join meeting").click()
	await page.clock.install()
	await page.evaluate(data => {
		window.AudioWorkletNode = class extends GainNode {
			constructor(context) {
				super(context)
				window.speak = () => this.port.onmessage({ data: new Uint8Array(data).buffer })
			}
			port = { postMessage: () => this.port.onmessage({ data: "stopped" }), close() {} }
		}
	}, [...new Uint8Array(wav())])
	const uploads = []
	page.on("request", request => {
		if (request.url().includes("/api/captions")) uploads.push([request.url(), request.headers()])
	})
	const start = button(page, "Start microphone")
	const stop = button(page, "Stop microphone")
	const target = page.getByLabel("Caption language")
	await start.click()
	await stop.waitFor()
	await page.evaluate(() => { for (let i = 0; i < 4; i++) window.speak() })
	await page.getByText("More.", { exact: true }).waitFor()
	const context = index => calls[index].slice(1, -1).map(m => m.content)
	assert.deepEqual(context(0), [])
	assert.deepEqual(context(1), [first.trim().slice(-320)])
	assert.deepEqual(context(3), [first.trim().slice(-320), "Go on."])
	await page.evaluate(() => window.speak())
	await pending.promise
	await target.selectOption("ms")
	await page.evaluate(() => window.speak())
	await target.selectOption("en")
	await page.evaluate(() => window.speak())
	resume.resolve()
	await page.getByText("New target.", { exact: true }).waitFor()
	assert.deepEqual(context(4), ["Go on.", "More."])
	assert.deepEqual(context(5), [])
	assert.equal(await page.getByText("Sebentar.", { exact: true }).getAttribute("lang"), "ms")
	assert.deepEqual(context(6), [])
	await page.clock.fastForward(31_000)
	await page.evaluate(() => window.speak())
	await page.getByText("New topic.", { exact: true }).waitFor()
	assert.deepEqual(context(7), [])
	await stop.click()
	await start.click()
	await stop.waitFor()
	await page.evaluate(() => window.speak())
	await stop.click()
	await page.getByText("New run.", { exact: true }).waitFor()
	assert.deepEqual(context(8), [])
	assert.ok(uploads.every(([, headers]) => !headers["x-bread-speech"]))

	await page.getByRole("checkbox", { name: "Malaysian Mandarin" }).check()
	await start.click()
	await stop.waitFor()
	await page.evaluate(() => window.speak())
	const log = page.getByRole("log")
	await log.getByText("Original caption.", { exact: true }).waitFor()
	await button(log, "Review").click()
	const review = page.getByRole("dialog")
	await review.getByLabel("Edit caption").fill("Private local edit.")
	await button(review, "Save").click()
	await log.getByText("Private local edit.", { exact: true }).waitFor()
	await page.evaluate(() => window.speak())
	await log.getByText("Next with context.", { exact: true }).waitFor()
	await stop.click()
	await start.waitFor()
	assert.deepEqual(context(9), [])
	assert.deepEqual(context(10), ["Original caption."])
	const [raw, multipart] = uploads.slice(-2).map(([, headers]) => headers)
	assert.equal(raw["content-type"], "audio/wav")
	assert.match(multipart["content-type"], /^multipart\/form-data;/)
	for (const headers of [raw, multipart]) {
		assert.deepEqual(JSON.parse(decodeURIComponent(headers["x-bread-speech"])), { profile: "zh-MY", terms: [] })
	}
	assert.doesNotMatch(JSON.stringify(uploads), /Johor|Go on|Pending|Private local edit/)
	assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0])
})

test("Live corrections edit only visible lines from this microphone run", async t => {
	const url = await serve(t)
	const browser = await launchBrowser(t)
	const page = await open(browser, url, 390)
	const serverTime = Date.now()
	await page.route("**/api/join", route => route.fulfill({
		json: { token: "test", serverTime, expiresAt: serverTime + 60_000 },
	}))
	let caption
	const openings = []
	await page.routeWebSocket("**/api/stream", socket => {
		caption = (text, replace, keep, source) => socket.send(JSON.stringify({ type: "caption", text, replace, keep, source }))
		socket.onMessage(message => {
			if (typeof message !== "string") return
			if (message !== "stop") openings.push(JSON.parse(message))
			socket.send(JSON.stringify({ type: message === "stop" ? "done" : "ready" }))
		})
	})
	await accessCode(page).fill("ABC123")
	await button(page, "Join meeting").click()
	await page.getByLabel("Caption mode").selectOption("live")
	const start = button(page, "Start microphone")
	const stop = button(page, "Stop microphone")
	const lines = page.getByRole("log").locator("p")
	await start.click()
	await stop.waitFor()
	const history = Array.from({ length: 122 }, (_, index) => String(index))
	for (const text of history) caption(text)
	caption("Expired line", 1, 120)
	caption("Correction", 2, 1)
	await stop.click()
	await start.waitFor()
	const expected = [...history.slice(2, -3), "Correction", "121"]
	assert.deepEqual(await lines.allTextContents(), expected)
	await start.click()
	await stop.waitFor()
	caption("Draft", 0, 0, "未启用的原文。")
	await page.getByText("Draft", { exact: true }).waitFor()
	assert.equal(await button(page, "Review").count(), 0)
	caption("", 2)
	await stop.click()
	await start.waitFor()
	assert.deepEqual(await lines.allTextContents(), expected)

	await page.getByRole("checkbox", { name: "Malaysian Mandarin" }).check()
	await start.click()
	await stop.waitFor()
	caption("Initial translation.", 0, 0, "今天付 RM 50。")
	caption("Keep this caption.")
	await button(page, "Review").click()
	const review = page.getByRole("dialog")
	const draft = review.getByLabel("Edit caption")
	const source = review.getByRole("region", { name: "Recognized speech" })
	await draft.fill("Private correction.")
	caption("First revision.", 1, 1, "明天付 RM 50。")
	await source.filter({ hasText: "明天付 RM 50。" }).waitFor()
	assert.equal(await draft.inputValue(), "Private correction.")
	await button(review, "Save").click()
	caption("Second revision.", 1, 1, "明天不付 RM 50。")
	await button(page, "Edited · Review").click()
	await source.filter({ hasText: "明天不付 RM 50。" }).waitFor()
	assert.equal(await draft.inputValue(), "Private correction.")
	await button(review, "Cancel").click()
	caption("", 1, 1)
	caption("Inserted before keep.", 0, 1)
	await stop.click()
	await start.waitFor()
	assert.deepEqual((await lines.allTextContents()).slice(-3), [
		"Private correction.", "Inserted before keep.", "Keep this caption.",
	])
	assert.deepEqual(openings.map(message => message.speech), [undefined, undefined, { profile: "zh-MY", terms: [] }])
})

test("Live keeps one microphone and edited lines across a handoff and a transient outage", { timeout: 30_000 }, async t => {
	const url = await serve(t)
	const browser = await launchBrowser(t)
	const page = await open(browser, url, 390)
	const serverTime = Date.now()
	await page.route("**/api/join", route => route.fulfill({
		json: { token: "test", serverTime, expiresAt: serverTime + 60_000 },
	}))
	const openings = []
	const resume = Promise.withResolvers()
	const replacement = Promise.withResolvers()
	let connections = 0
	let send
	await page.routeWebSocket("**/api/stream", socket => {
		const number = ++connections
		let received = false
		const emit = message => socket.send(JSON.stringify(message))
		send = emit
		socket.onMessage(data => {
			if (data === "stop") {
				if (number === 3) emit({ type: "caption", text: "Final words" })
				return emit({ type: "done" })
			}
			if (typeof data === "string") {
				openings.push(JSON.parse(data))
				if (number < 3) emit({ type: "ready" })
				if (number === 3) void resume.promise.then(() => emit({ type: "ready" }))
				if (number === 4) replacement.resolve()
			} else if (!received) {
				received = true
				if (number === 2) emit({ type: "caption", text: "", replace: 2 })
				emit({ type: "caption", text: "Line " + number, source: "今天开会。" })
			}
		})
	})
	await joinMeeting(page, "ABC123")
	await page.getByLabel("Caption mode").selectOption("live")
	await page.getByRole("checkbox", { name: "Malaysian Mandarin" }).check()
	await button(page, "Start microphone").click()
	await button(page, "Review").click()
	const review = page.getByRole("dialog")
	await review.getByLabel("Edit caption").fill("My correction")
	await button(review, "Save").click()
	send({ type: "caption", text: "Original" })
	send({ type: "handoff" })
	await page.getByText("Line 2", { exact: true }).waitFor()
	assert.equal(await page.locator("#meeting-error").textContent(), "")
	send({ type: "error", error: "unavailable" })
	const reconnecting = page.getByText(/Reconnecting to live captions/)
	await reconnecting.waitFor()
	resume.resolve()
	await page.getByText("Line 3", { exact: true }).waitFor()
	await page.getByText(/Some speech may be missing/).waitFor()
	assert.deepEqual(await tracks(page), ["live"])
	assert.deepEqual(await page.getByRole("log").locator("p").allTextContents(),
		["My correction", "Original", "Line 2", "Line 3"])
	assert.deepEqual(openings, Array(3).fill({
		token: "test", mode: "live", lang: "en", speech: { profile: "zh-MY", terms: [] }, handoff: true,
	}))
	send({ type: "handoff" })
	await replacement.promise
	assert.equal(await reconnecting.count(), 0)
	await button(page, "Stop microphone").click()
	await button(page, "Start microphone").waitFor()
	assert.ok(await page.getByText("Final words", { exact: true }).isVisible())
	assert.deepEqual(await tracks(page), ["ended"])
})

test("Live keeps a pending translation while it reopens a disconnected provider", { timeout: 30_000 }, async t => {
	const prompts = []
	const reply = Promise.withResolvers()
	t.after(() => reply.resolve())
	let disconnect
	const url = await serve(t, async request => {
		if (request.method === "POST") {
			const { messages } = await request.json()
			const first = messages.at(-1).content === "明天见。"
			if (first) {
				disconnect()
				await reply.promise
			}
			const text = first ? "See you tomorrow." : "At nine."
			return Response.json({ choices: [{ message: { content: JSON.stringify({ text }) } }] })
		}
		const [client, socket] = Object.values(new WebSocketPair())
		socket.accept()
		const send = event => socket.send(JSON.stringify(event))
		const prefix = "conversation.item.input_audio_transcription."
		const transcript = prompts.length ? "九点。" : "明天见。"
		let started = false
		socket.addEventListener("message", ({ data }) => {
			const event = JSON.parse(data)
			if (event.type === "session.update") {
				prompts.push(event.session.audio.input.transcription)
				if (prompts.length === 2) reply.resolve()
				send({ type: "session.updated" })
			} else if (event.type === "input_audio_buffer.commit") {
				send({ type: prefix + "completed", item_id: "1", transcript })
			} else if (!started && event.type === "input_audio_buffer.append") {
				started = true
				disconnect = () => socket.close()
				send({ type: prefix + "delta", item_id: "1", delta: transcript })
			}
		})
		return new Upgrade(null, { status: 101, webSocket: client })
	})
	const page = await open(await launchBrowser(t), url, 320)
	await joinMeeting(page, await createMeeting(page))
	await page.getByLabel("Caption mode").selectOption("live")
	await page.getByRole("checkbox", { name: "Malaysian Mandarin" }).check()
	await button(page, "Start microphone").click()
	await page.getByText("At nine.", { exact: true }).waitFor()
	await page.getByText(/Some speech may be missing/).waitFor()
	assert.deepEqual(await tracks(page), ["live"])
	await button(page, "Stop microphone").click()
	await button(page, "Start microphone").waitFor()
	assert.deepEqual(await tracks(page), ["ended"])
	assert.deepEqual(await page.getByRole("log").locator("p").allTextContents(), ["See you tomorrow.", "At nine."])
	assert.equal(prompts.length, 2)
	assert.deepEqual(prompts[0].languages, ["en", "zh", "ms"])
	assert.deepEqual(prompts[1], prompts[0])
})

test("Malaysian Mandarin shares topic words only while enabled and keeps caption edits in one tab", async t => {
	const terms = ["Pusat Sains", "雪兰莪"]
	const source = "明天不付 RM 50。"
	const next = "稍后再谈。"
	const live = "服务费六八仙，另外两块。"
	const mistranslation = "The fee is 68 cents, plus two ringgit."
	const prompts = []
	const translations = []
	const sessions = []
	const url = await serve(t, async request => {
		if (request.url.endsWith("/audio/transcriptions")) {
			prompts.push((await request.formData()).get("prompt"))
			return Response.json({ text: prompts.length === 1 ? source : next })
		}
		if (request.method === "POST") {
			const { messages, response_format } = await request.json()
			const input = messages.at(-1).content
			translations.push({ prompt: messages[0].content, input })
			const text = input.includes(source) ? "翻译：错误。"
				: input.includes(next) ? "Talk later." : mistranslation
			const content = response_format ? JSON.stringify({ text }) : text
			return Response.json({ choices: [{ message: { content } }] })
		}
		const [client, socket] = Object.values(new WebSocketPair())
		socket.accept()
		const send = event => socket.send(JSON.stringify(event))
		const transcription = "conversation.item.input_audio_transcription."
		let sent = false
		socket.addEventListener("message", ({ data }) => {
			const event = JSON.parse(data)
			if (event.type === "session.update") {
				sessions.push(event.session)
				send({ type: "session.updated" })
			} else if (event.type === "session.close") {
				send({ type: "session.closed" })
			} else if (event.type === "input_audio_buffer.commit") {
				send({ type: transcription + "completed", item_id: "1", transcript: live })
			} else if (!sent) {
				sent = true
				if (event.type === "input_audio_buffer.append") send({ type: transcription + "delta", item_id: "1", delta: live })
				else send({ type: "session.output_transcript.delta", delta: "Direct." })
			}
		})
		return new Upgrade(null, { status: 101, webSocket: client })
	})
	const page = await open(await launchBrowser(t), url, 320)
	const code = await createMeeting(page)
	await joinMeeting(page, code)
	await page.setViewportSize({ width: 320, height: 568 })
	const enabled = page.getByRole("checkbox", { name: "Malaysian Mandarin" })
	const topics = page.getByRole("button", { name: /Topic words/ })
	const dialog = page.getByRole("dialog")
	const words = dialog.getByLabel(/Up to 8 entries/)
	const start = button(page, "Start microphone")
	const stop = button(page, "Stop microphone")
	const log = page.getByRole("log")
	const requests = []
	page.on("request", request => requests.push(request.url()))
	assert.equal(await enabled.isChecked(), false)
	assert.equal(await topics.isVisible(), false)
	await enabled.check()
	await topics.click()
	await dialog.getByText(/sends these words to OpenAI/).waitFor()
	for (const draft of ["invalid <term>", Array.from({ length: 9 }, (_, i) => "Name " + i).join("\n")]) {
		await words.fill(draft)
		await button(dialog, "Save").click()
		assert.match(await dialog.getByRole("alert").textContent(), /up to 8 lines/i)
		assert.equal(await words.inputValue(), draft)
	}
	await words.fill(terms.join("\n"))
	await button(dialog, "Save").click()
	await button(page, "Topic words (2)").waitFor()
	assert.deepEqual(requests, [])

	async function listen(checkChinese = false) {
		await start.click()
		await stop.waitFor()
		assert.ok(await enabled.isDisabled())
		const controls = ["#malaysian-mandarin", "#mic-button", "#caption-mode", "#caption-language"]
		if (await enabled.isChecked()) {
			assert.ok(await topics.isDisabled())
			controls.push("#topic-words")
		}
		const locale = page.locator("#interface-language")
		for (const language of checkChinese ? ["zh-Hans", "en"] : ["en"]) {
			await locale.selectOption(language)
			for (const [width, height] of [[480, 320], [568, 320], [320, 568]]) {
				await page.setViewportSize({ width, height })
				assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
				for (const control of controls) {
					const box = await page.locator(control).boundingBox()
					assert.ok(box && box.y >= 0 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width,
						control + " should fit at " + width + " for " + language)
				}
			}
		}
	}
	await listen()
	await log.getByText(/Translation unavailable/).waitFor()
	await log.getByText("Talk later.").first().waitFor()
	assert.deepEqual(await tracks(page), ["live"])
	await stop.click()
	await start.waitFor()
	assert.match(prompts[0], /Malaysian Mandarin/)
	for (const term of terms) assert.ok(prompts[0].includes(term))
	assert.match(translations[0].prompt, /Malaysian Mandarin/)
	assert.deepEqual(JSON.parse(translations[0].input), { transcript: source, terms })
	assert.doesNotMatch(await log.textContent(), /错误/)

	const beforeEdit = requests.length
	await button(log, "Review").first().click()
	const original = dialog.getByRole("region", { name: "Recognized speech" })
	assert.equal(await original.textContent(), source)
	assert.ok((await original.getByRole("mark").allTextContents()).includes("RM 50"))
	assert.ok(await button(dialog, "Save").isDisabled())
	const edit = "Don't pay RM 50 tomorrow."
	await dialog.getByLabel("Edit caption").fill(edit)
	await button(dialog, "Save").click()
	await log.getByText(edit, { exact: true }).waitFor()
	assert.equal(requests.length, beforeEdit)
	await page.getByLabel("Interface language").selectOption("zh-Hans")
	assert.ok(await page.getByLabel("马来西亚华语").isChecked())
	await button(page, "主题词 (2)").waitFor()
	await button(log, "已修改 · 核对").click()
	assert.equal(await dialog.getByLabel("修改字幕").inputValue(), edit)
	assert.equal(await dialog.getByRole("region", { name: "语音识别原文" }).textContent(), source)
	await button(dialog, "取消").click()
	await page.getByLabel("界面语言").selectOption("en")

	const other = await page.context().newPage()
	await other.goto(url)
	await joinMeeting(other, code)
	assert.equal(await other.getByLabel("Malaysian Mandarin").isChecked(), false)
	assert.equal(await other.getByRole("log").textContent(), "")
	await other.getByLabel("Malaysian Mandarin").check()
	await button(other, "Topic words (0)").waitFor()
	await other.close()

	const mode = page.getByLabel("Caption mode")
	await mode.selectOption("live")
	await enabled.uncheck()
	await listen()
	await log.getByText(mistranslation).waitFor()
	await stop.click()
	await start.waitFor()
	assert.equal(await button(log, "Check unit").count(), 0)
	assert.ok(!sessions[0].audio.input.transcription.languages.includes("ms"))
	assert.doesNotMatch(JSON.stringify([sessions[0], translations.at(-1)]), /Pusat Sains|雪兰莪/)
	assert.equal(translations.at(-1).input, live)
	await enabled.check()
	await listen(true)
	await log.getByText(mistranslation).nth(1).waitFor()
	await stop.click()
	await start.waitFor()
	const recognition = sessions[1].audio.input.transcription
	assert.ok(recognition.languages.includes("ms"))
	for (const term of terms) assert.ok(recognition.prompt.includes(term))
	assert.match(translations.at(-1).prompt, /Malaysian Mandarin/)
	assert.deepEqual(JSON.parse(translations.at(-1).input), { transcript: live, terms })
	await button(log, "Check unit").click()
	await dialog.getByText(/percent|巴仙/i).waitFor()
	assert.equal(await original.textContent(), live)
	assert.ok((await original.getByRole("mark").allTextContents()).includes("六八仙"))
	assert.equal(await dialog.getByLabel("Edit caption").inputValue(), mistranslation)
	await button(dialog, "Cancel").click()

	await mode.selectOption("realtime")
	assert.ok(await enabled.isHidden() && await topics.isHidden())
	await start.click()
	await log.getByText("Direct.").waitFor()
	await stop.click()
	await start.waitFor()
	assert.deepEqual(sessions[2], { audio: { output: { language: "en" } } })
	await button(page, "Leave meeting").click()
	await joinMeeting(page, code)
	assert.equal(await log.textContent(), "")
	assert.equal(await enabled.isChecked(), false)
	await enabled.check()
	await topics.click()
	assert.equal(await words.inputValue(), "")
})

test("a host pastes corrections for one code and listeners see only their Realtime language", async t => {
	const url = await serve(t, () => {
		const [client, socket] = Object.values(new WebSocketPair())
		socket.accept()
		const send = event => socket.send(JSON.stringify(event))
		let lang
		let sent = false
		socket.addEventListener("message", ({ data }) => {
			const event = JSON.parse(data)
			if (event.type === "session.update") {
				lang = event.session.audio.output.language
				assert.deepEqual(event.session, { audio: { output: { language: lang } } })
				send({ type: "session.updated" })
			} else if (event.type === "session.close") {
				send({
					type: "session.output_transcript.delta",
					delta: lang === "zh" ? "林。 God's economy。" : "rite! 新耶路撒冷.",
				})
				send({ type: "session.closed" })
			} else if (!sent) {
				sent = true
				send({ type: "session.output_transcript.delta", delta: lang === "zh" ? "我们求圣" : "holy sp" })
			}
		})
		return new Upgrade(null, { status: 101, webSocket: client })
	})
	const page = await open(await launchBrowser(t), url, 320)
	await button(page, "Admin login").click()
	await page.getByLabel("Admin password").fill("test-admin")
	await button(page, "Sign in").click()
	const editor = page.getByText("Meeting glossary (optional)")
	await editor.click()
	const en = page.getByLabel("English captions", { exact: true })
	const zh = page.getByLabel("Chinese captions", { exact: true })
	const bilingual = page.getByLabel("Bilingual terms", { exact: true })
	assert.equal(await en.inputValue(), "")
	await en.fill("holy sprite = Spirit\nHoly Sprite = Ghost")
	await button(page, "Generate code").click()
	await page.getByText(/only once per language/).waitFor()
	await page.getByLabel("Interface language").selectOption("zh-Hans")
	await page.getByText(/每种语言/).waitFor()
	await page.getByLabel("界面语言").selectOption("en")
	await en.fill("holy sprite = <b>Holy Spirit</b>\nspirit\tGhost")
	await zh.fill("圣林")
	await button(page, "Generate code").click()
	await page.getByText(/between the phrases/).waitFor()
	await zh.fill("圣林 = 圣灵")
	await bilingual.fill("New Jerusalem = 新耶路撒冷\nNEW JERUSALEM = 新耶路撒冷")
	await button(page, "Generate code").click()
	await page.getByText(/each English and Chinese pair only once/).waitFor()
	await bilingual.fill("New Jerusalem = 新耶路撒冷\nGod’s economy = 神的经纶")
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
	await button(page, "Generate code").click()
	await page.getByText("5 glossary pairs saved", { exact: true }).waitFor()
	await page.getByLabel("Interface language").selectOption("zh-Hans")
	await page.getByText("已保存 5 组术语", { exact: true }).waitFor()
	await page.getByLabel("界面语言").selectOption("en")
	await button(page, "Copy code").click()
	const code = await page.evaluate(() => navigator.clipboard.readText())
	assert.equal(await en.inputValue(), "")
	assert.equal(await bilingual.inputValue(), "")
	await button(page, "Generate another code").click()
	await page.getByText("5 glossary pairs saved", { exact: true }).waitFor({ state: "hidden" })
	await button(page, "Copy code").click()
	const plain = await page.evaluate(() => navigator.clipboard.readText())
	assert.notEqual(plain, code)
	await editor.click()
	await en.fill("private draft")
	await button(page, "Sign out").click()
	assert.equal(await en.inputValue(), "")

	for (const [meeting, lang, expected] of [
		[code, "en", "<b>Holy Spirit</b>! New Jerusalem."], [code, "zh", "我们求圣灵。 神的经纶。"],
		[code, "ms", "holy sprite! 新耶路撒冷."], [plain, "en", "holy sprite! 新耶路撒冷."],
	]) {
		await accessCode(page).fill(meeting)
		await button(page, "Join meeting").click()
		await page.getByLabel("Caption mode").selectOption("realtime")
		await page.getByLabel("Caption language").selectOption(lang)
		await button(page, "Start microphone").click()
		await page.getByText(lang === "zh" ? "我们求圣" : "holy sp", { exact: true }).waitFor()
		await button(page, "Stop microphone").click()
		await button(page, "Start microphone").waitFor()
		assert.equal(await page.getByRole("log").textContent(), expected)
		assert.equal(await page.locator("#captions b").count(), 0)
		await button(page, "Leave meeting").click()
	}
})

test("a host keeps the draft when the server does not confirm the glossary", async t => {
	const url = await serve(t)
	const page = await open(await launchBrowser(t), url, 320)
	await button(page, "Admin login").click()
	await page.getByLabel("Admin password").fill("test-admin")
	await button(page, "Sign in").click()
	await page.getByText("Meeting glossary (optional)").click()
	const draft = "holy sprite = Holy Spirit"
	const en = page.getByLabel("English captions", { exact: true })
	await en.fill(draft)

	for (const [code, glossaryCount] of [["ABC234", undefined], ["JKL246", 2]]) {
		await page.route("**/api/admin/codes", route => route.fulfill({
			headers: { "Access-Control-Allow-Origin": new URL(url).origin },
			json: { code, expiresAt: Date.now() + 10_000, glossaryCount },
		}), { times: 1 })
		await button(page, "Generate code").click()
		await page.getByText(/couldn’t confirm the glossary/).waitFor()
		assert.equal(await page.getByText(code, { exact: true }).count(), 0)
		assert.equal(await button(page, "Copy code").isVisible(), false)
		assert.equal(await en.inputValue(), draft)
	}
	await page.getByLabel("Interface language").selectOption("zh-Hans")
	await page.getByText(/无法确认术语表/).waitFor()
	await page.getByLabel("界面语言").selectOption("en")
	await button(page, "Generate code").click()
	await page.getByText("1 glossary pair saved", { exact: true }).waitFor()
	assert.equal(await en.inputValue(), "")
	await page.getByText("Meeting glossary (optional)").click()
	await button(page, "Add HWMR terms").click()
	await page.route("**/api/admin/codes", route => route.fulfill({
		headers: { "Access-Control-Allow-Origin": new URL(url).origin },
		status: 413, json: { error: "too_large" },
	}), { times: 1 })
	await button(page, "Generate another code").click()
	await page.getByText(/couldn’t confirm the glossary/).waitFor()
	assert.equal(await button(page, "Copy code").isVisible(), false)
	assert.match(await en.inputValue(), /triune god = Triune God/)
	await button(page, "Sign out").click()
	assert.equal(await page.getByText("1 glossary pair saved", { exact: true }).count(), 0)
})

test("a host saves the full HWMR glossary and can override terms without losing their draft", async t => {
	const url = await serve(t)
	const page = await open(await launchBrowser(t), url, 320)
	await page.setViewportSize({ width: 320, height: 568 })
	await button(page, "Admin login").click()
	await page.getByLabel("Admin password").fill("test-admin")
	await button(page, "Sign in").click()
	const add = button(page, "Add HWMR terms")
	await page.getByText("Meeting access", { exact: true }).waitFor()
	assert.equal(await add.isVisible(), false)
	const editor = page.getByText("Meeting glossary (optional)")
	await editor.click()
	const en = page.getByLabel("English captions", { exact: true })
	const zh = page.getByLabel("Chinese captions", { exact: true })
	const bilingual = page.getByLabel("Bilingual terms", { exact: true })
	assert.equal(await en.inputValue(), "")
	assert.equal(await zh.inputValue(), "")
	assert.equal(await bilingual.inputValue(), "")
	await page.getByText("0 / 300 pairs", { exact: true }).waitFor()
	await page.getByText(/Live \+ translate sends OpenAI only saved pairs/).waitFor()

	await en.fill("incomplete pair")
	await add.click()
	await page.getByText(/between the phrases/).waitFor()
	assert.equal(await en.inputValue(), "incomplete pair")
	assert.equal(await zh.inputValue(), "")

	const oversized = Array.from({ length: 49 }, (_, index) =>
		"phrase " + index + " = term " + index).join("\n")
	await en.fill(oversized)
	await page.getByLabel("Interface language").selectOption("zh-Hans")
	await page.getByText("49 / 300 组", { exact: true }).waitFor()
	await page.getByText(/与内置《晨兴圣言》双语术语完全一致/).waitFor()
	await button(page, "加入晨兴圣言术语").click()
	await page.getByText(/加入晨兴圣言术语后会超过 300 组/).waitFor()
	assert.equal(await page.getByLabel("英文字幕", { exact: true }).inputValue(), oversized)
	assert.equal(await page.getByLabel("中文字幕", { exact: true }).inputValue(), "")
	assert.equal(await page.getByLabel("双语术语", { exact: true }).inputValue(), "")
	await page.getByLabel("界面语言").selectOption("en")

	await en.fill("")
	await add.click()
	await page.getByText("252 / 300 pairs", { exact: true }).waitFor()
	await button(page, "Generate code").click()
	await page.getByText("252 glossary pairs saved", { exact: true }).waitFor()
	await button(page, "Copy code").click()
	const fullCode = await page.evaluate(() => navigator.clipboard.readText())
	await editor.click()
	await page.getByText("0 / 300 pairs", { exact: true }).waitFor()

	const draftEn = "  BODY OF CHRIST   =>   Christ’s Body  \n\n"
	const draftZh = "诸天的国 = 天国"
	const draftBilingual = "FIRSTBORN Son of God = 神的首生子"
	await en.fill(draftEn)
	await zh.fill(draftZh)
	await bilingual.fill(draftBilingual)
	await add.click()
	const withTermsEn = await en.inputValue()
	const withTermsZh = await zh.inputValue()
	const withTermsBilingual = await bilingual.inputValue()
	assert.ok(withTermsEn.startsWith(draftEn))
	assert.ok(withTermsZh.startsWith(draftZh + "\n"))
	assert.ok(withTermsBilingual.startsWith(draftBilingual + "\n"))
	assert.equal(withTermsBilingual.match(/^firstborn Son of God\s*=/gim).length, 1)
	assert.ok(!withTermsEn.includes("body of christ = Body of Christ"))
	assert.ok(withTermsZh.includes("教会生活 = 召会生活"))
	assert.match(withTermsEn, /^triune god = Triune God$/m)

	const edited = withTermsEn.replace("triune god = Triune God", "triune god => The Triune God")
	await en.fill(edited)
	await add.click()
	assert.equal(await en.inputValue(), edited)
	assert.equal(await zh.inputValue(), withTermsZh)
	assert.equal(await bilingual.inputValue(), withTermsBilingual)
	await page.getByText("251 / 300 pairs", { exact: true }).waitFor()
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

	const save = Promise.withResolvers()
	await page.route("**/api/admin/codes", async route => {
		await save.promise
		await route.continue()
	}, { times: 1 })
	const saving = page.waitForRequest("**/api/admin/codes")
	try {
		await button(page, "Generate another code").click()
		await saving
		assert.equal(await add.isEnabled(), false)
		assert.equal(await en.isEnabled(), false)
		assert.equal(await zh.isEnabled(), false)
		assert.equal(await bilingual.isEnabled(), false)
	} finally {
		save.resolve()
	}
	await page.getByText("251 glossary pairs saved", { exact: true }).waitFor()
	await button(page, "Copy code").click()
	const code = await page.evaluate(() => navigator.clipboard.readText())
	await button(page, "Sign out").click()
	async function join(meeting) {
		await accessCode(page).fill(meeting)
		const joining = page.waitForResponse("**/api/join")
		await button(page, "Join meeting").click()
		const { glossary } = await (await joining).json()
		await button(page, "Leave meeting").click()
		return glossary
	}
	const full = await join(fullCode)
	assert.deepEqual(full, hwmrGlossary)
	const fullPairs = full.filter(({ lang }) => lang === "en-zh")
	assert.equal(new Set(fullPairs.map(({ from, to }) => JSON.stringify([from.toLowerCase(), to]))).size, 203)
	assert.equal(full.length - fullPairs.length, 49)
	const glossary = await join(code)
	assert.equal(glossary.length, 251)
	assert.deepEqual(glossary.filter(pair => pair.from.toLowerCase() === "firstborn son of god"), [
		{ lang: "en-zh", from: "FIRSTBORN Son of God", to: "神的首生子" },
	])
	for (const entry of [
		{ lang: "en", from: "BODY OF CHRIST", to: "Christ’s Body" },
		{ lang: "en", from: "triune god", to: "The Triune God" },
		{ lang: "en", from: "lord jesus christ", to: "Lord Jesus Christ" },
		{ lang: "en", from: "lord jesus", to: "Lord Jesus" },
		{ lang: "zh", from: "诸天的国", to: "天国" },
		{ lang: "zh", from: "教会的立场", to: "召会的立场" },
		{ lang: "zh", from: "基督的身体的建造", to: "基督身体的建造" },
	]) {
		assert.deepEqual(glossary.find(pair => pair.lang === entry.lang && pair.from === entry.from), entry)
	}
})

test("guests can look up HWMR references, choose corrections and copy each field", async t => {
	const url = await serve(t)
	const page = await open(await launchBrowser(t), url, 320)
	assert.equal(await page.evaluate(() => performance.getEntriesByType("resource").some(item => item.name.endsWith("/hwmr-sources.mjs"))), false)
	await accessCode(page).fill("ABC")
	await page.getByRole("link", { name: "Terminology Library" }).click()
	await page.getByText("17,537").waitFor()
	assert.equal(page.url(), url + "#terminology")
	await page.goBack()
	await accessCode(page).waitFor()
	assert.equal(await accessCode(page).inputValue(), "ABC")
	await page.goForward()

	const search = page.getByRole("searchbox")
	await search.fill("召会聚会")
	await page.getByLabel("Topic", { exact: true }).selectOption("Church and Body")
	await page.getByLabel("Year", { exact: true }).selectOption("2026")
	await page.getByText("1 of 203 pairs · 5 volumes in 2026").waitFor()
	await page.getByText("1 / 5", { exact: true }).waitFor()
	await button(page, "2026 · p. 105").click()
	assert.deepEqual(await page.getByRole("listitem").allTextContents(), ["2026-JST-HWMR-enchs.pdf · p. 105"])
	await page.getByLabel("Interface language").selectOption("zh-Hans")
	await page.getByText("显示 1 / 203 组 · 2026 年共 5 册").waitFor()
	await search.fill("Lord's recovery")
	await page.getByText(/未找到匹配项/).waitFor()
	await page.getByLabel("主题", { exact: true }).selectOption("")
	await page.getByText("主的恢复", { exact: true }).waitFor()
	await button(page, "来源 PDF").click()
	await search.fill("2011mdc")
	await page.getByText("2011mdc_hwmr_chsen.pdf").waitFor()
	await page.getByText("字体数据和 OCR", { exact: true }).waitFor()
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
	await page.getByLabel("界面语言").selectOption("en")
	await button(page, "Term finder").click()
	assert.equal(await search.inputValue(), "Lord's recovery")
	assert.equal(await page.getByLabel("Year", { exact: true }).inputValue(), "2026")
	await page.getByText("主的恢复", { exact: true }).waitFor()

	await button(page, "Meeting glossary").click()
	await page.getByText("252 / 300 selected").waitFor()
	assert.equal(await button(page, "Add selected to draft").isVisible(), false)
	await button(page, "Clear").click()
	await page.getByRole("checkbox", { name: "believers = 信徒", exact: true }).check()
	await page.getByLabel("Which entries").selectOption("optional")
	await page.getByText("20 of 272 entries").waitFor()
	await page.getByLabel("Glossary field").selectOption("en")
	await page.getByRole("checkbox", { name: "jesus christ = Jesus Christ", exact: true }).check()
	await button(page, "Copy Bilingual terms (1)").click()
	await page.getByText("Copied. Paste into Bilingual terms.").waitFor()
	assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "believers = 信徒")
	await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error("Denied") } })
	await button(page, "Copy English captions (1)").click()
	const manual = page.getByLabel("Selected glossary entries")
	assert.equal(await manual.evaluate(box => box.value.slice(box.selectionStart, box.selectionEnd)), "jesus christ = Jesus Christ")
	await page.getByLabel("Which entries").selectOption("chosen")
	await page.getByLabel("Glossary field").selectOption("")
	assert.equal(await page.getByRole("checkbox").count(), 2)
	await page.getByRole("checkbox").first().press("Space")
	assert.equal(await page.getByRole("checkbox").count(), 1)
	assert.ok(await page.getByRole("checkbox").evaluate(input => input === document.activeElement))
	await page.keyboard.press("Space")
	assert.equal(await page.getByRole("checkbox").count(), 0)
	assert.ok(await page.getByLabel("Which entries").evaluate(select => select === document.activeElement))
	await button(page, "Reset to 252").click()
	await page.getByText("252 / 300 selected").waitFor()
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
	await page.reload()
	await page.getByText("203 of 203 pairs · 104 volumes in the collection").waitFor()
	await button(page, "Back to join").click()
	await accessCode(page).waitFor()
	assert.equal(page.url(), url)
})

test("hosts add selections to the draft without replacing their own entries or exceeding its limit", async t => {
	const page = await open(await launchBrowser(t), await serve(t), 1024)
	await button(page, "Admin login").click()
	await page.getByLabel("Admin password").fill("test-admin")
	await button(page, "Sign in").click()
	await page.getByText("Meeting glossary (optional)").click()
	const library = page.getByRole("link", { name: "Terminology Library" })
	const english = page.getByLabel("English captions", { exact: true })
	const bilingual = page.getByLabel("Bilingual terms", { exact: true })
	const draft = Array.from({ length: 49 }, (_, i) => `word ${i} = phrase ${i}`).join("\n")
	await english.fill(draft)
	await library.click()
	await button(page, "Meeting glossary").click()
	await button(page, "Add selected to draft").click()
	await page.getByText(/would exceed 300 pairs/).waitFor()
	assert.equal(await english.inputValue(), draft)
	assert.equal(await bilingual.inputValue(), "")

	await english.fill("  BODY OF CHRIST => Christ’s Body")
	await bilingual.fill("custom = 自定义")
	await library.click()
	await button(page, "Back to admin").click()
	assert.equal(await bilingual.inputValue(), "custom = 自定义")
	await library.click()
	await button(page, "Clear").click()
	await page.getByRole("searchbox").fill("body of christ")
	await page.getByRole("checkbox", { name: "body of christ = Body of Christ", exact: true }).check()
	await page.getByRole("checkbox", { name: "Body of Christ = 基督的身体", exact: true }).check()
	await page.getByRole("searchbox").fill("教会时代")
	await page.getByRole("checkbox", { name: "教会时代 = 召会时代", exact: true }).check()
	await button(page, "Add selected to draft").click()
	assert.equal(await english.inputValue(), "  BODY OF CHRIST => Christ’s Body")
	assert.equal(await bilingual.inputValue(), "custom = 自定义\nBody of Christ = 基督的身体")
	assert.equal(await page.getByLabel("Chinese captions", { exact: true }).inputValue(), "教会时代 = 召会时代")
	await button(page, "Generate code").click()
	await page.getByText("4 glossary pairs saved").waitFor()
})

test("meeting transcript follows English speech across stops, Live revisions and handoff, then clears", { timeout: 45_000 }, async t => {
	const topic = "聚会后，弟兄姊妹分成小组。"
	const sources = [topic, "嗯。", "我们继续。", "刚才的交通怎么样？", "新的内容。"]
	const calls = []
	const url = await serve(t, async request => {
		if (request.url.endsWith("/audio/transcriptions")) {
			await request.arrayBuffer()
			return Response.json({ text: sources.shift() })
		}
		calls.push((await request.json()).messages)
		return Response.json({ choices: [{ message: { content: "Wrong caption " + calls.length } }] })
	})
	const page = await open(await launchBrowser(t), url, 390)
	const code = await createMeeting(page)
	await joinMeeting(page, code)
	await page.evaluate(data => {
		window.AudioWorkletNode = class extends GainNode {
			constructor(context) {
				super(context)
				window.speak = () => this.port.onmessage({ data: new Uint8Array(data).buffer })
			}
			port = { postMessage: () => this.port.onmessage({ data: "stopped" }), close() {} }
		}
	}, [...new Uint8Array(wav())])
	const option = page.getByRole("checkbox", { name: "Use meeting transcript" })
	const view = button(page, "View transcript")
	const start = button(page, "Start microphone")
	const stop = button(page, "Stop microphone")
	const mode = page.getByLabel("Caption mode")
	const target = page.getByLabel("Caption language")
	assert.equal(await option.isChecked(), false)
	await option.check()
	await start.click()
	await stop.waitFor()
	assert.ok(await option.isDisabled())
	await page.evaluate(() => { for (let i = 0; i < 3; i++) window.speak() })
	await stop.click()
	await start.click()
	await stop.waitFor()
	await page.evaluate(() => window.speak())
	await stop.click()
	await start.waitFor()
	assert.equal(calls.length, 4)
	const first = [topic, "嗯。", "我们继续。"]
	assert.deepEqual(JSON.parse(calls[3][1].content), { earlierSpeech: first })
	assert.doesNotMatch(JSON.stringify(calls), /Wrong caption/)
	await target.selectOption("ms")
	assert.ok(await option.isHidden())
	await target.selectOption("en")
	await mode.selectOption("realtime")
	assert.ok(await option.isHidden())
	await mode.selectOption("live")
	const openings = []
	const handoff = Promise.withResolvers()
	let emit
	await page.routeWebSocket("**/api/stream", socket => {
		const send = message => socket.send(JSON.stringify(message))
		emit = send
		socket.onMessage(data => {
			if (typeof data !== "string") return
			if (data === "stop") return send({ type: "done" })
			openings.push(JSON.parse(data))
			send({ type: "ready" })
			if (openings.length === 2) handoff.resolve()
		})
	})
	await start.click()
	await stop.waitFor()
	assert.deepEqual(openings[0].earlierSpeech, [...first, "刚才的交通怎么样？"])
	const say = (source, replace = 0, keep = 0) => emit({ type: "caption", text: "Traffic", source, replace, keep })
	say("Eight.")
	say("Bring lunch.")
	say("Nine.", 1, 1)
	emit({ type: "handoff" })
	await handoff.promise
	await stop.click()
	await start.waitFor()
	assert.deepEqual(openings[1].earlierSpeech.slice(-2), ["Nine.", "Bring lunch."])
	await view.click()
	const dialog = page.getByRole("dialog")
	assert.equal(await dialog.getByRole("region").textContent(), [...first, "刚才的交通怎么样？", "Nine.", "Bring lunch."].join("\n"))
	await button(dialog, "Close").click()
	await option.uncheck()
	assert.ok(await view.isHidden())
	await option.check()
	await mode.selectOption("standard")
	await start.click()
	await stop.waitFor()
	await page.evaluate(() => window.speak())
	await stop.click()
	await start.waitFor()
	assert.equal(calls[4].length, 2)
	await view.click()
	assert.equal(await dialog.getByRole("region").textContent(), "新的内容。")
	await button(dialog, "Close").click()
	assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0])
	await button(page, "Leave meeting").click()
	await joinMeeting(page, code)
	assert.equal(await option.isChecked(), false)
	assert.ok(await view.isHidden())
	assert.doesNotMatch(await page.locator("body").textContent(), /新的内容/)
})

test("the meeting transcript outlasts visible captions and closes on expiry", async t => {
	const page = await open(await launchBrowser(t), await serve(t), 320)
	await page.clock.install()
	const serverTime = Date.now()
	await page.route("**/api/join", route => route.fulfill({
		json: { token: "test", serverTime, expiresAt: serverTime + 60_000 },
	}))
	const speech = Array.from({ length: 125 }, (_, i) => "Original speech " + i)
	await page.routeWebSocket("**/api/stream", socket => {
		socket.onMessage(data => {
			if (typeof data !== "string" || data === "stop") return
			socket.send(JSON.stringify({ type: "ready" }))
			for (const source of speech) socket.send(JSON.stringify({ type: "caption", text: "Caption", source }))
			socket.send(JSON.stringify({ type: "caption", text: "", replace: 1, keep: 1 }))
		})
	})
	await joinMeeting(page, "ABC123")
	await page.getByLabel("Caption mode").selectOption("live")
	await page.getByLabel("Malaysian Mandarin").check()
	await page.getByLabel("Use meeting transcript").check()
	await button(page, "Start microphone").click()
	await page.waitForFunction(() => document.querySelectorAll("#captions p").length === 119)
	for (const [width, height] of [[480, 320], [568, 320], [320, 568]]) {
		await page.setViewportSize({ width, height })
		for (const control of [button(page, "View transcript"), button(page, "Stop microphone")]) {
			const box = await control.boundingBox()
			assert.ok(box.y >= 0 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width)
		}
	}
	await page.getByLabel("Interface language").selectOption("zh-Hans")
	await button(page, "查看转写记录").click()
	const dialog = page.getByRole("dialog")
	assert.equal(await dialog.getByRole("region").textContent(), [...speech.slice(0, -2), speech.at(-1)].join("\n"))
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
	await page.clock.fastForward(61_000)
	assert.ok(await dialog.isHidden())
	assert.doesNotMatch(await page.locator("body").textContent(), /Original speech/)
})

test("a later Standard clip corrects the original line in place and undo survives a restart", { timeout: 30_000 }, async t => {
	const earlier = "刚才的交通怎么样？"
	const original = "How was the traffic just now?"
	const sources = [earlier, "嗯。", "是指小组里的分享。", "就是弟兄姊妹读经。"]
	const inputs = []
	const url = await serve(t, async request => {
		if (request.url.endsWith("/audio/transcriptions")) {
			await request.arrayBuffer()
			return Response.json({ text: sources.shift() })
		}
		const { messages } = await request.json()
		inputs.push(messages)
		const text = ["Okay.", "I mean sharing in the group.", "The brothers and sisters read together."][inputs.length - 2]
		const correction = inputs.length > 2 ? { line: 1, from: "traffic", to: "fellowship" } : null
		const content = inputs.length === 1 ? original : JSON.stringify({ text, correction })
		return Response.json({ choices: [{ message: { content } }] })
	})
	const page = await open(await launchBrowser(t), url, 390)
	await joinMeeting(page, await createMeeting(page))
	await page.getByLabel("Use meeting transcript").check()
	await page.evaluate(data => {
		window.AudioWorkletNode = class extends GainNode {
			constructor(context) {
				super(context)
				window.speak = () => this.port.onmessage({ data: new Uint8Array(data).buffer })
			}
			port = { postMessage: () => this.port.onmessage({ data: "stopped" }), close() {} }
		}
	}, [...new Uint8Array(wav())])
	const lines = page.getByRole("log").locator("p")
	const start = button(page, "Start microphone")
	const stop = button(page, "Stop microphone")
	await start.click()
	await stop.waitFor()
	await page.evaluate(() => window.speak())
	await page.getByText(original, { exact: true }).waitFor()
	await page.evaluate(() => { for (let i = 0; i < 2; i++) window.speak() })
	await stop.click()
	await start.waitFor()
	assert.deepEqual(await lines.allTextContents(), ["How was the fellowship just now?", "Okay.", "I mean sharing in the group."])
	await button(page, "Updated · Undo").click()
	await start.click()
	await stop.waitFor()
	await page.evaluate(() => window.speak())
	await stop.click()
	await start.waitFor()
	assert.equal(await lines.first().textContent(), original)
	assert.equal(inputs.length, 4)
	assert.doesNotMatch(JSON.stringify(inputs.flatMap(messages => messages.slice(1))), /traffic|fellowship/i)
	assert.ok(!JSON.stringify(inputs).includes(original))
	assert.equal(await button(page, "Updated · Undo").count(), 0)
	await button(page, "View transcript").click()
	assert.equal(await page.getByRole("dialog").getByRole("region").textContent(), [earlier, "嗯。", "是指小组里的分享。", "就是弟兄姊妹读经。"].join("\n"))
})

test("Live withdraws a correction with its evidence, respects draft and saved edits, and skips repeated sources", { timeout: 30_000 }, async t => {
	const page = await open(await launchBrowser(t), await serve(t), 390)
	const serverTime = Date.now()
	await page.route("**/api/join", route => route.fulfill({
		json: { token: "test", serverTime, expiresAt: serverTime + 60_000 },
	}))
	let send
	await page.routeWebSocket("**/api/stream", socket => {
		send = message => socket.send(JSON.stringify({ type: "caption", ...message }))
		socket.onMessage(data => {
			if (typeof data === "string") socket.send(JSON.stringify({ type: data === "stop" ? "done" : "ready" }))
		})
	})
	await joinMeeting(page, "ABC123")
	await page.getByLabel("Caption mode").selectOption("live")
	await page.getByLabel("Malaysian Mandarin").check()
	await page.getByLabel("Use meeting transcript").check()
	await button(page, "Start microphone").click()
	await button(page, "Stop microphone").waitFor()
	const lines = page.getByRole("log").locator("p")
	const source = "刚才的交通怎么样？"
	const revision = { source, from: ["traffic"], to: "fellowship" }
	send({ source, text: "How was the traffic?" })
	send({ source: "是说读经。", text: "Bible study.", revision })
	await page.getByText("Bible study.", { exact: true }).waitFor()
	assert.equal(await lines.first().textContent(), "How was the fellowship?")
	send({ text: "Okay.", source: "好的。" })
	send({ replace: 1, keep: 1, text: "I mean driving.", source: "我说的是开车。" })
	await page.getByText("I mean driving.", { exact: true }).waitFor()
	assert.deepEqual(await lines.allTextContents(), ["How was the traffic?", "I mean driving.", "Okay."])
	await button(page, "Review").first().click()
	const review = page.getByRole("dialog")
	await review.getByLabel("Edit caption").fill("My wording.")
	send({ text: "Group meeting.", source: "小组。", revision })
	await page.getByText("Group meeting.", { exact: true }).waitFor()
	assert.equal(await lines.first().textContent(), "How was the traffic?")
	await button(review, "Save").click()
	send({ text: "Bible reading.", source: "读经。", revision })
	send({ source, text: "The traffic?" })
	send({ text: "Last.", source: "最后。", revision })
	await page.getByText("Last.", { exact: true }).waitFor()
	assert.equal(await lines.first().textContent(), "My wording.")
	assert.equal(await lines.nth(-2).textContent(), "The traffic?")
	assert.equal(await button(page, "Updated · Undo").count(), 0)
	const shared = "宽".repeat(158) + "交通"
	const ambiguous = { ...revision, source: shared }
	send({ source: shared, text: "First traffic." })
	send({ source: "另一句" + shared, text: "Second traffic." })
	send({ keep: 1, source: "小组里的分享。", text: "Closing evidence.", revision: ambiguous })
	await page.getByText("Closing evidence.", { exact: true }).waitFor()
	assert.deepEqual((await lines.allTextContents()).slice(-3), ["First traffic.", "Closing evidence.", "Second traffic."])
	const unique = "长".repeat(156)
	send({ source: `另一句\t${unique}\n交通`, text: "Third traffic." })
	send({ source: "指的是读经。", text: "Reading evidence.", revision: { ...revision, source: `${unique} 交通` } })
	await page.getByText("Reading evidence.", { exact: true }).waitFor()
	assert.equal(await lines.nth(-2).textContent(), "Third fellowship.")
	await button(page, "Updated · Undo").click()
	assert.equal(await lines.nth(-2).textContent(), "Third traffic.")
	await button(page, "Stop microphone").click()
	await button(page, "Start microphone").waitFor()
	await page.getByLabel("Use meeting transcript").uncheck()
	await button(page, "Start microphone").click()
	await button(page, "Stop microphone").waitFor()
	send({ text: "Traffic report.", source })
	send({ text: "Disabled.", source: "读经。", revision })
	await page.getByText("Disabled.", { exact: true }).waitFor()
	assert.equal(await lines.nth(-2).textContent(), "Traffic report.")
	assert.equal(await button(page, "Updated · Undo").count(), 0)
})
