import { startMicrophone } from "./microphone.mjs"
import { strings } from "./strings.mjs"

const byId = (id) => document.getElementById(id)
const apiOrigin = document.querySelector("meta[name=api-origin]").content || location.origin
const interfaceSelect = byId("interface-language")
const captionLanguage = byId("caption-language")
const accessCode = byId("access-code")
const password = byId("admin-password")
const slots = [...document.querySelectorAll(".code-slots span")]
const captionScroll = byId("caption-scroll")
const captionLog = byId("captions")
const maxCaptions = 120
const maxQueuedUploads = 4

const views = {
	join: { section: byId("join-view"), action: byId("open-admin") },
	login: { section: byId("login-view"), action: byId("back-to-join") },
	admin: { section: byId("admin-view"), action: byId("sign-out") },
	meeting: { section: byId("meeting-view"), action: byId("leave-meeting") },
}

const authentication = {
	join: {
		path: "/api/join", input: accessCode, field: "code", view: "meeting",
		button: byId("join-submit"), idle: "joinMeeting", busy: "joining",
		error: byId("join-error"), empty: "codeFormat", rejected: "invalidCode",
	},
	login: {
		path: "/api/admin/login", input: password, field: "password", view: "admin",
		button: byId("login-submit"), idle: "signIn", busy: "signingIn",
		error: byId("login-error"), empty: "missingPassword", rejected: "badPassword",
	},
}

const micLabels = {
	stopped: "startMic",
	starting: "cancelMic",
	listening: "stopMic",
	finishing: "finishingButton",
}

let dictionary = strings.en
let pendingAuth = null
let session = null

function setCopy(node, key) {
	node.dataset.copy = key
	node.textContent = dictionary[key] ?? ""
}

function setFieldError(form, key = "") {
	setCopy(form.error, key)
	if (key === form.empty || key === form.rejected) form.input.setAttribute("aria-invalid", "true")
	else form.input.removeAttribute("aria-invalid")
}

function setAuthBusy(form, busy) {
	form.button.disabled = busy
	setCopy(form.button.querySelector("span"), busy ? form.busy : form.idle)
}

function showView(name, focus = true) {
	pendingAuth?.abort()
	pendingAuth = null
	for (const form of Object.values(authentication)) {
		form.input.value = ""
		setFieldError(form)
		setAuthBusy(form, false)
	}
	renderCodeInput()
	document.body.dataset.view = name
	for (const [view, { section, action }] of Object.entries(views)) {
		section.hidden = view !== name
		action.hidden = view !== name
	}
	if (focus) {
		window.scrollTo(0, 0)
		views[name].section.querySelector("h1").focus({ preventScroll: true })
	}
}

function formatCode(value) {
	return value.replace(/[^A-Za-z0-9]/g, "").slice(0, slots.length).toUpperCase()
}

function renderCodeInput() {
	const { value, selectionStart, selectionEnd } = accessCode
	const active = selectionStart === selectionEnd ? Math.min(selectionStart, slots.length - 1) : -1
	for (const [index, slot] of slots.entries()) {
		slot.textContent = value[index] ?? ""
		slot.classList.toggle("is-active", index === active)
		slot.classList.toggle("is-end", index === active && selectionStart === slots.length)
		slot.classList.toggle("is-selected", index >= selectionStart && index < selectionEnd)
	}
}

accessCode.addEventListener("input", () => {
	const value = formatCode(accessCode.value)
	if (value !== accessCode.value) {
		const position = formatCode(accessCode.value.slice(0, accessCode.selectionStart)).length
		accessCode.value = value
		accessCode.setSelectionRange(position, position)
	}
	setFieldError(authentication.join)
	renderCodeInput()
})

accessCode.addEventListener("click", (event) => {
	if (!event.detail || accessCode.selectionStart !== accessCode.selectionEnd) return
	const index = slots.findIndex((slot) => {
		const { left, width } = slot.getBoundingClientRect()
		return event.clientX < left + width / 2
	})
	const position = Math.min(index < 0 ? slots.length : index, accessCode.value.length)
	accessCode.setSelectionRange(position, position)
	renderCodeInput()
})

document.addEventListener("selectionchange", () => {
	if (document.activeElement === accessCode) renderCodeInput()
})
accessCode.addEventListener("focus", renderCodeInput)
password.addEventListener("input", () => setFieldError(authentication.login))

function renderCodeExpiry() {
	if (!session?.code) return
	const time = new Intl.DateTimeFormat(document.documentElement.lang, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(session.code.expiresAt)
	byId("code-expiry").textContent = dictionary.expiry(time)
}

interfaceSelect.addEventListener("change", () => {
	const language = interfaceSelect.value
	dictionary = strings[language]
	document.documentElement.lang = language
	byId("interface-choice").textContent = interfaceSelect.selectedOptions[0].textContent
	if (session?.kind !== "meeting") captionLanguage.value = language
	for (const node of document.querySelectorAll("[data-copy]")) setCopy(node, node.dataset.copy)
	for (const node of document.querySelectorAll("[data-label]")) {
		node.setAttribute("aria-label", dictionary[node.dataset.label])
	}
	renderCodeExpiry()
})

class ApiError extends Error {
	constructor(status) {
		super()
		this.status = status
	}
}

async function post(path, { signal, token, data, audio, keepalive } = {}) {
	const headers = {}
	let body
	if (token) headers.Authorization = `Bearer ${token}`
	if (data) {
		headers["Content-Type"] = "application/json"
		body = JSON.stringify(data)
	}
	if (audio) {
		headers["Content-Type"] = "audio/wav"
		body = audio
	}
	const response = await fetch(new URL(path, apiOrigin), {
		method: "POST", headers, body, signal, keepalive,
		credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
	})
	if (!response.ok) throw new ApiError(response.status)
	if (keepalive || response.status === 204) return
	return response.json()
}

function requestError(error, forCaption = false) {
	if (error.status === 429) return "throttled"
	if (error instanceof TypeError) return forCaption ? "captionNetwork" : "network"
	return forCaption ? "captionService" : "service"
}

function openSession(kind, result) {
	if (typeof result?.token !== "string" || !result.token || !Number.isFinite(result.expiresAt)) {
		throw new ApiError(502)
	}
	const current = {
		kind, token: result.token, expiresAt: result.expiresAt,
		controller: new AbortController(), capture: null, code: null,
	}
	session = current
	current.timer = window.setTimeout(() => checkSession(current), current.expiresAt - Date.now())
	setCopy(byId("admin-error"), "")
	setCopy(byId("meeting-error"), "")
	setCopy(byId("create-code"), "createCode")
	setCopy(byId("copy-code").querySelector("span"), "copyCode")
	setMicPhase("stopped")
	if (checkSession(current)) showView(kind)
}

function closeSession(view = "join", error = "", focus = true) {
	const current = session
	session = null
	if (current) {
		clearTimeout(current.timer)
		current.controller.abort()
		if (current.capture) {
			current.capture.controller.abort()
			current.capture.queue.length = 0
		}
	}
	captionLog.replaceChildren()
	captionScroll.scrollTop = 0
	byId("caption-placeholder").hidden = false
	captionLanguage.value = interfaceSelect.value
	byId("code-result").hidden = true
	byId("created-code").textContent = ""
	byId("code-expiry").textContent = ""
	byId("create-code").disabled = false
	showView(view, focus)
	if (error) setCopy(authentication[view].error, error)
}

function checkSession(current) {
	if (!current || session !== current) return false
	if (Date.now() < current.expiresAt) return true
	if (current.kind === "admin") closeSession("login", "adminExpired")
	else closeSession("join", "meetingExpired")
	return false
}

async function authenticate(form) {
	if (pendingAuth) return
	const value = form.input.value
	if (!value || (form === authentication.join && value.length !== slots.length)) {
		setFieldError(form, form.empty)
		form.input.focus()
		return
	}

	const attempt = new AbortController()
	pendingAuth = attempt
	setFieldError(form)
	setAuthBusy(form, true)
	if (form.input === password) password.value = ""
	try {
		const result = await post(form.path, { signal: attempt.signal, data: { [form.field]: value } })
		if (pendingAuth === attempt) openSession(form.view, result)
	} catch (error) {
		if (pendingAuth !== attempt) return
		const rejected = error.status === 400 || error.status === 401
		setFieldError(form, rejected ? form.rejected : requestError(error))
		if (rejected) form.input.focus()
	} finally {
		if (pendingAuth === attempt) {
			pendingAuth = null
			setAuthBusy(form, false)
		}
	}
}

for (const form of Object.values(authentication)) {
	form.input.form.addEventListener("submit", (event) => {
		event.preventDefault()
		void authenticate(form)
	})
}

byId("open-admin").addEventListener("click", () => showView("login"))
byId("back-to-join").addEventListener("click", () => showView("join"))
byId("leave-meeting").addEventListener("click", () => closeSession())
byId("sign-out").addEventListener("click", () => {
	const current = session
	if (!current) return
	closeSession()
	void post("/api/admin/logout", { token: current.token, keepalive: true }).catch(() => {})
})

byId("create-code").addEventListener("click", async () => {
	const current = session
	if (!checkSession(current)) return
	const button = byId("create-code")
	const errorText = byId("admin-error")
	button.disabled = true
	setCopy(button, "creating")
	setCopy(errorText, "")
	try {
		const result = await post("/api/admin/codes", { token: current.token, signal: current.controller.signal })
		if (!checkSession(current)) return
		if (typeof result?.code !== "string" || !/^[A-Za-z0-9]{6}$/.test(result.code) || !Number.isFinite(result.expiresAt)) {
			throw new ApiError(502)
		}
		current.code = result
		byId("created-code").textContent = result.code
		renderCodeExpiry()
		setCopy(byId("copy-code").querySelector("span"), "copyCode")
		byId("code-result").hidden = false
	} catch (error) {
		if (!checkSession(current)) return
		if (error.status === 401) closeSession("login", "adminExpired")
		else setCopy(errorText, requestError(error))
	} finally {
		if (session === current) {
			button.disabled = false
			setCopy(button, current.code ? "createAnother" : "createCode")
		}
	}
})

byId("copy-code").addEventListener("click", async () => {
	const current = session
	if (!checkSession(current) || !current.code) return
	const code = current.code
	try {
		await navigator.clipboard.writeText(code.code)
		if (session !== current || current.code !== code) return
		setCopy(byId("copy-code").querySelector("span"), "copied")
		setCopy(byId("admin-error"), "")
	} catch {
		if (session !== current || current.code !== code) return
		const range = document.createRange()
		range.selectNodeContents(byId("created-code"))
		const selection = window.getSelection()
		selection.removeAllRanges()
		selection.addRange(range)
		setCopy(byId("admin-error"), "copyFailed")
	}
})

function setMicPhase(phase) {
	const status = byId("mic-status")
	status.dataset.phase = phase
	setCopy(status, phase)
	const button = byId("mic-button")
	setCopy(button.querySelector("span"), micLabels[phase])
	button.disabled = phase === "finishing"
}

function isCapturing(run) {
	return checkSession(run.session) && run.session.capture === run
}

function endCapture(run, error = "") {
	if (!isCapturing(run)) return
	run.session.capture = null
	run.controller.abort()
	run.queue.length = 0
	setMicPhase("stopped")
	setCopy(byId("meeting-error"), error)
}

function addCaption(text, language) {
	const top = captionScroll.scrollTop
	const follow = captionScroll.scrollHeight - captionScroll.clientHeight - top < 48
	let removedHeight = 0
	if (captionLog.childElementCount >= maxCaptions) {
		const oldest = captionLog.firstElementChild
		removedHeight = oldest.nextElementSibling.offsetTop - oldest.offsetTop
		oldest.remove()
	}
	const line = document.createElement("p")
	line.lang = language
	line.dir = "auto"
	line.textContent = text
	byId("caption-placeholder").hidden = true
	captionLog.append(line)
	captionScroll.scrollTop = follow ? captionScroll.scrollHeight : top - removedHeight
}

async function sendCaptions(run) {
	try {
		while (isCapturing(run) && run.queue.length) {
			const { audio, language } = run.queue.shift()
			const result = await post(`/api/captions?lang=${encodeURIComponent(language)}`, {
				token: run.session.token, signal: run.controller.signal, audio,
			})
			if (!isCapturing(run)) return
			if (typeof result?.text !== "string") throw new ApiError(502)
			const text = result.text.trim()
			if (text) addCaption(text, language)
		}
	} catch (error) {
		if (!isCapturing(run)) return
		if (error.status === 401) closeSession("join", "meetingExpired")
		else endCapture(run, requestError(error, true))
	} finally {
		run.sending = null
	}
}

function queueAudio(run, audio) {
	if (!isCapturing(run)) return
	if (run.queue.length >= maxQueuedUploads) {
		endCapture(run, "backlog")
		return
	}
	run.queue.push({ audio, language: captionLanguage.value })
	run.sending ??= sendCaptions(run)
}

function microphoneError(error) {
	switch (error?.name) {
		case "NotAllowedError":
		case "SecurityError":
			return "micDenied"
		case "NotSupportedError":
			return "micUnsupported"
		case "NotFoundError":
			return "micMissing"
		default:
			return "micInterrupted"
	}
}

async function beginCapture(current) {
	setCopy(byId("meeting-error"), "")
	if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.AudioWorkletNode) {
		setCopy(byId("meeting-error"), "micUnsupported")
		return
	}
	const run = {
		session: current, controller: new AbortController(), queue: [],
		sending: null, handle: null, phase: "starting",
	}
	current.capture = run
	setMicPhase(run.phase)
	try {
		run.handle = await startMicrophone({
			signal: run.controller.signal,
			onAudio: (audio) => queueAudio(run, audio),
			onError: (error) => endCapture(run, microphoneError(error)),
		})
		if (!isCapturing(run)) return
		run.phase = "listening"
		setMicPhase(run.phase)
	} catch (error) {
		endCapture(run, microphoneError(error))
	}
}

async function finishCapture(run) {
	run.phase = "finishing"
	setMicPhase(run.phase)
	try {
		await run.handle.stop()
		await run.sending
		endCapture(run)
	} catch (error) {
		endCapture(run, microphoneError(error))
	}
}

byId("mic-button").addEventListener("click", () => {
	const current = session
	if (!checkSession(current)) return
	const run = current.capture
	if (!run) void beginCapture(current)
	else if (run.phase === "starting") endCapture(run)
	else if (run.phase === "listening") void finishCapture(run)
})

window.addEventListener("offline", () => {
	if (session?.capture) endCapture(session.capture, "captionNetwork")
})
window.addEventListener("pagehide", () => closeSession("join", "", false))
document.addEventListener("visibilitychange", () => {
	if (!document.hidden) checkSession(session)
})
