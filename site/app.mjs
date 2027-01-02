import { startMicrophone } from "./microphone.mjs"
import { openStream } from "./stream.mjs"
import { exchange, excerpts, recent, revisedText } from "./caption-context.mjs"
import { glossaryProblem, glossarySourceKey, maxGlossaryPairs, realtimeCorrections } from "./glossary.mjs"
import { hwmrGlossary } from "./hwmr.mjs"
import { validSpeech } from "./speech.mjs"
import { strings } from "./strings.mjs"

const byId = (id) => document.getElementById(id)
const apiOrigin = document.querySelector("meta[name=api-origin]").content || location.origin
const interfaceSelect = byId("interface-language")
const captionLanguage = byId("caption-language")
const captionMode = byId("caption-mode")
const malaysian = byId("malaysian-mandarin")
const useTranscript = byId("use-transcript")
const viewTranscript = byId("view-transcript")
const transcriptDialog = byId("transcript-dialog")
const transcriptText = byId("transcript-text")
const transcriptCaptions = new Map()
const topicWords = byId("topic-words")
const topicDialog = byId("topic-dialog")
const topicTerms = byId("topic-terms")
const reviewDialog = byId("review-dialog")
const reviewSource = byId("review-source")
const reviewText = byId("review-text")
const languages = [...captionLanguage.options]
const chinese = new Option("中文", "zh")
chinese.lang = "zh"
const directLanguages = [
	captionLanguage.querySelector('[value="en"]'), chinese, captionLanguage.querySelector('[value="ms"]'),
]
const accessCode = byId("access-code")
const password = byId("admin-password")
const glossary = byId("glossary")
const glossaryFields = [...glossary.querySelectorAll("textarea")]
const addHwmr = byId("add-hwmr")
const slots = [...document.querySelectorAll(".code-slots span")]
const captionScroll = byId("caption-scroll")
const captionLog = byId("captions")
const captionPlaceholder = byId("caption-placeholder")
const decreaseCaptionSize = byId("decrease-caption-size")
const increaseCaptionSize = byId("increase-caption-size")
const captionSizes = ["small", "standard", "large"]
const maxCaptions = 120
const maxQueuedUploads = 4
const requestTimeout = 22_000

const views = {
	terminology: { section: byId("terminology-view"), action: byId("close-terminology") },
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
	stopped: { button: "startMic", placeholder: "captionsStopped" },
	starting: { button: "cancelMic", placeholder: "captionsStarting" },
	connecting: { button: "cancelMic", placeholder: "captionsConnecting" },
	listening: { button: "stopMic", placeholder: "captionsListening" },
	finishing: { button: "finishingButton", placeholder: "captionsFinishing" },
}

let dictionary = strings.en
let pendingAuth = null
let session = null
let library
let reviewing = null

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
	if (name !== "terminology" && location.hash === "#terminology") {
		history.replaceState(null, "", location.pathname + location.search)
	}
	const keepCode = name === "terminology" || (focus && name === "join" && !views.terminology.section.hidden)
	pendingAuth?.abort()
	pendingAuth = null
	for (const form of Object.values(authentication)) {
		if (!keepCode || form.input !== accessCode) form.input.value = ""
		setFieldError(form)
		setAuthBusy(form, false)
	}
	renderCodeInput()
	document.body.dataset.view = name
	document.title = name === "terminology" ? dictionary.library + " · Bread" : "Bread"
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

function renderCodeResult() {
	const code = session?.code
	byId("code-result").hidden = !code
	byId("created-code").textContent = code?.code ?? ""
	const expiry = byId("code-expiry")
	const saved = byId("glossary-saved")
	if (!code) {
		expiry.textContent = ""
		saved.textContent = ""
		return
	}
	const time = new Intl.DateTimeFormat(document.documentElement.lang, {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(code.expiresAt)
	expiry.textContent = dictionary.expiry(time)
	saved.textContent = code.glossaryCount ? dictionary.glossarySaved(code.glossaryCount) : ""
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
	renderCodeResult()
	renderGlossaryCount()
	if (!views.terminology.section.hidden) {
		document.title = dictionary.library + " · Bread"
		library?.renderLibrary(dictionary)
	}
})

class ApiError extends Error {
	constructor(status, retryAfter) {
		super()
		this.status = status
		this.retryAfter = retryAfter
	}
}

async function post(path, { signal, token, data, audio, context, earlierSpeech, speech, keepalive } = {}) {
	const headers = {}
	let body
	if (token) headers.Authorization = `Bearer ${token}`
	if (data) {
		headers["Content-Type"] = "application/json"
		body = JSON.stringify(data)
	} else if (audio) {
		if (speech) headers["X-Bread-Speech"] = encodeURIComponent(JSON.stringify(speech))
		if (earlierSpeech || context?.length) {
			body = new FormData()
			body.set("audio", new Blob([audio], { type: "audio/wav" }), "meeting.wav")
			if (earlierSpeech) body.set("earlierSpeech", JSON.stringify(earlierSpeech))
			else for (const { text } of context) body.append("context", text)
		} else {
			headers["Content-Type"] = "audio/wav"
			body = audio
		}
	}
	const request = new AbortController()
	const abort = () => request.abort(signal.reason)
	if (signal?.aborted) abort()
	else signal?.addEventListener("abort", abort, { once: true })
	const timer = window.setTimeout(() => {
		request.abort(new DOMException("Request timed out", "TimeoutError"))
	}, requestTimeout)
	try {
		const response = await fetch(new URL(path, apiOrigin), {
			method: "POST", headers, body, signal: request.signal, keepalive,
			credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", redirect: "error",
		})
		if (!response.ok) throw new ApiError(response.status, Number(response.headers.get("Retry-After")))
		if (response.status === 204) return
		return await response.json()
	} finally {
		clearTimeout(timer)
		signal?.removeEventListener("abort", abort)
	}
}

function requestError(error, forCaption = false) {
	if (error.status === 429) return error.retryAfter >= 60 ? "throttledLater" : "throttled"
	if (error.name === "TimeoutError") return forCaption ? "captionTimeout" : "timeout"
	if (error instanceof TypeError) return forCaption ? "captionNetwork" : "network"
	return forCaption ? "captionService" : "service"
}

function openSession(kind, result) {
	if (typeof result?.token !== "string" || !result.token ||
		!Number.isSafeInteger(result.expiresAt) || !Number.isSafeInteger(result.serverTime) ||
		(result.glossary !== undefined && glossaryProblem(result.glossary))) {
		throw new ApiError(502)
	}
	const current = {
		kind, token: result.token, deadline: performance.now() + (result.expiresAt - result.serverTime),
		controller: new AbortController(), capture: null, code: null,
		glossary: result.glossary ?? [],
	}
	if (kind === "meeting") current.speech = { profile: "zh-MY", terms: [] }
	session = current
	updateTranscriptControls()
	setCopy(byId("admin-error"), "")
	setCopy(byId("meeting-error"), "")
	setCopy(byId("create-code"), "createCode")
	setCopy(byId("copy-code").querySelector("span"), "copyCode")
	setMicPhase("stopped")
	if (scheduleSessionExpiry(current)) showView(kind)
}

function closeSession(view = "join", error = "", focus = true) {
	const current = session
	session = null
	if (current) {
		clearTimeout(current.timer)
		if (current.transcript) current.transcript.length = 0
		current.controller.abort()
		if (current.capture) {
			current.capture.controller.abort()
			current.capture.queue.length = 0
		}
	}
	transcriptCaptions.clear()
	useTranscript.checked = false
	transcriptDialog.close()
	transcriptText.replaceChildren()
	closeReview()
	captionLog.replaceChildren()
	captionScroll.scrollTop = 0
	captionPlaceholder.hidden = false
	captionMode.value = "standard"
	closeTopicWords()
	malaysian.checked = false
	renderTopicWords()
	updateMode()
	captionLanguage.value = interfaceSelect.value
	clearGlossary()
	renderCodeResult()
	byId("create-code").disabled = false
	showView(view, focus)
	if (error) setCopy(authentication[view].error, error)
}

function checkSession(current) {
	if (!current || session !== current) return false
	if (performance.now() < current.deadline) return true
	if (current.kind === "admin") closeSession("login", "adminExpired")
	else closeSession("join", "meetingExpired")
	return false
}

function scheduleSessionExpiry(current) {
	if (!checkSession(current)) return false
	const delay = Math.min(Math.ceil(current.deadline - performance.now()), 2_147_483_647)
	current.timer = window.setTimeout(() => scheduleSessionExpiry(current), delay)
	return true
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

function clearGlossaryError() {
	setCopy(byId("glossary-error"), "")
	for (const field of glossaryFields) field.removeAttribute("aria-invalid")
}

function renderGlossaryCount() {
	const count = glossaryFields.reduce((total, field) =>
		total + field.value.split("\n").filter(line => line.trim()).length, 0)
	byId("glossary-count").textContent = dictionary.glossaryCount(count, maxGlossaryPairs)
}

glossary.addEventListener("input", () => {
	clearGlossaryError()
	renderGlossaryCount()
})

function setGlossaryBusy(busy) {
	addHwmr.disabled = busy
	for (const field of glossaryFields) field.disabled = busy
}

function clearGlossary() {
	clearGlossaryError()
	glossary.open = false
	for (const field of glossaryFields) field.value = ""
	renderGlossaryCount()
	setGlossaryBusy(false)
}

function readGlossary() {
	const entries = []
	const rows = []
	for (const field of glossaryFields) {
		for (const match of field.value.matchAll(/[^\n]+/g)) {
			const line = match[0]
			if (!line.trim()) continue
			const parts = line.split(/=>|[=＝→\t]/)
			entries.push({ lang: field.dataset.glossaryLang, from: parts[0].trim(), to: parts.length === 2 ? parts[1].trim() : "" })
			rows.push({ field, start: match.index, end: match.index + line.length })
		}
	}
	const problem = glossaryProblem(entries)
	if (!problem) {
		clearGlossaryError()
		return entries
	}
	glossary.open = true
	setCopy(byId("glossary-error"), problem.error)
	const { field, start, end } = rows[problem.index ?? rows.length - 1]
	field.setAttribute("aria-invalid", "true")
	field.focus()
	field.setSelectionRange(start, end)
}

function addTerms(terms) {
	const entries = readGlossary()
	if (!entries) return
	const sources = new Set(entries.map(glossarySourceKey))
	const missing = terms.filter(entry => !sources.has(glossarySourceKey(entry)))
	const problem = glossaryProblem([...entries, ...missing])
	if (problem) {
		setCopy(byId("glossary-error"), problem.error === "glossaryLimit" ? "glossaryHwmrLimit" : problem.error)
		return
	}
	for (const field of glossaryFields) {
		const lines = missing.filter(entry => entry.lang === field.dataset.glossaryLang).map(({ from, to }) => from + " = " + to)
		if (!lines.length) continue
		const separator = field.value && !field.value.endsWith("\n") ? "\n" : ""
		field.value += separator + lines.join("\n")
	}
	renderGlossaryCount()
}

addHwmr.addEventListener("click", () => addTerms(hwmrGlossary))

function returnFromLibrary() {
	history.pushState(null, "", location.pathname + location.search)
	showView(session?.kind ?? "join")
}

async function routeLibrary() {
	if (location.hash !== "#terminology") {
		if (!views.terminology.section.hidden) showView(session?.kind ?? "join")
		return
	}
	if (session?.kind === "meeting" || addHwmr.disabled) {
		history.replaceState(null, "", location.pathname + location.search)
		return
	}
	showView("terminology")
	setCopy(views.terminology.action, session ? "backToAdmin" : "backToJoin")
	byId("add-selection").hidden = !session
	setCopy(byId("library-loading"), "libraryLoading")
	try {
		library ??= await import("./terminology.mjs")
	} catch {
		setCopy(byId("library-loading"), "libraryError")
		return
	}
	if (!views.terminology.section.hidden) library.renderLibrary(dictionary)
}

views.terminology.action.addEventListener("click", returnFromLibrary)
byId("add-selection").addEventListener("click", () => {
	if (session?.kind !== "admin" || !checkSession(session) || addHwmr.disabled) return
	returnFromLibrary()
	glossary.open = true
	addTerms(library.selectedEntries())
	if (!glossary.contains(document.activeElement)) addHwmr.focus()
})
window.addEventListener("hashchange", routeLibrary)
void routeLibrary()

function showUnconfirmedGlossary(current) {
	current.code = null
	renderCodeResult()
	setCopy(byId("admin-error"), "glossaryUnconfirmed")
}

byId("create-code").addEventListener("click", async () => {
	const current = session
	if (!checkSession(current)) return
	const entries = readGlossary()
	if (!entries) return
	setGlossaryBusy(true)
	const button = byId("create-code")
	const errorText = byId("admin-error")
	button.disabled = true
	setCopy(button, "creating")
	setCopy(errorText, "")
	try {
		const result = await post("/api/admin/codes", {
			token: current.token, signal: current.controller.signal,
			data: entries.length ? { glossary: entries } : undefined,
		})
		if (!checkSession(current)) return
		if (typeof result?.code !== "string" || !/^[A-Za-z0-9]{6}$/.test(result.code) || !Number.isFinite(result.expiresAt)) {
			throw new ApiError(502)
		}
		if (entries.length && result.glossaryCount !== entries.length) return showUnconfirmedGlossary(current)
		current.code = { code: result.code, expiresAt: result.expiresAt, glossaryCount: entries.length }
		clearGlossary()
		setCopy(byId("copy-code").querySelector("span"), "copyCode")
		renderCodeResult()
	} catch (error) {
		if (!checkSession(current)) return
		if (error.status === 401) closeSession("login", "adminExpired")
		else if (entries.length && error.status === 413) showUnconfirmedGlossary(current)
		else setCopy(errorText, requestError(error))
	} finally {
		if (session === current) {
			setGlossaryBusy(false)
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

function renderTopicWords() {
	topicWords.hidden = !malaysian.checked
	byId("topic-count").textContent = `(${session?.speech?.terms.length ?? 0})`
}

malaysian.addEventListener("change", renderTopicWords)
topicWords.addEventListener("click", () => {
	topicTerms.value = session.speech.terms.join("\n")
	topicDialog.showModal()
})

function clearTopicError() {
	topicTerms.removeAttribute("aria-invalid")
	setCopy(byId("topic-error"), "")
}

function closeTopicWords() {
	topicDialog.close()
	topicTerms.value = ""
	clearTopicError()
}

topicTerms.addEventListener("input", clearTopicError)
topicDialog.addEventListener("cancel", closeTopicWords)
topicTerms.form.addEventListener("submit", event => {
	event.preventDefault()
	if (event.submitter?.value === "cancel") return closeTopicWords()
	const terms = topicTerms.value.split("\n").map(term => term.trim()).filter(Boolean)
	const speech = { ...session.speech, terms }
	if (!validSpeech(speech)) {
		topicTerms.setAttribute("aria-invalid", "true")
		setCopy(byId("topic-error"), "topicError")
		topicTerms.focus()
		return
	}
	session.speech = speech
	renderTopicWords()
	closeTopicWords()
})

function updateMode() {
	const mode = captionMode.value
	const language = captionLanguage.value
	const direct = mode === "realtime"
	byId("speech-settings").hidden = direct
	if (direct && language.startsWith("zh-")) session.script = language
	captionLanguage.replaceChildren(...(direct ? directLanguages : languages))
	captionLanguage.value = language
	if (direct && language.startsWith("zh-")) captionLanguage.value = "zh"
	if (!direct && language === "zh") captionLanguage.value = session?.script ?? "zh-Hans"
	updateTranscriptControls()
}

function updateTranscriptControls() {
	const mode = captionMode.value
	const available = mode !== "realtime" && captionLanguage.value === "en"
	byId("transcript-option").hidden = !available
	viewTranscript.hidden = !available || !session?.transcript?.length
	const privacy = mode === "standard" ? "meetingPrivacy" : mode + "Privacy"
	setCopy(byId("meeting-privacy"), available && useTranscript.checked ? mode + "TranscriptPrivacy" : privacy)
}

captionLanguage.addEventListener("change", updateTranscriptControls)
useTranscript.addEventListener("change", () => {
	transcriptCaptions.clear()
	session.transcript = useTranscript.checked ? [] : undefined
	updateTranscriptControls()
})

viewTranscript.addEventListener("click", () => {
	if (!checkSession(session)) return
	transcriptText.textContent = session.transcript.join("\n")
	transcriptDialog.showModal()
	transcriptText.scrollTop = 0
})
transcriptDialog.addEventListener("close", () => transcriptText.replaceChildren())

function recordSpeech(lines, caption, { source, revision, replace = 0, keep = 0 }) {
	lines.splice(lines.length - keep - replace, replace, ...(source ? [source] : []))
	viewTranscript.hidden = !lines.length || captionLanguage.value !== "en"
	for (const previous of transcriptCaptions.keys()) {
		if (!previous.entry.isConnected) transcriptCaptions.delete(previous)
	}
	if (!caption || !source) return
	transcriptCaptions.set(caption, source)
	if (typeof revision?.source !== "string") return
	const excerpt = revision.source.trim()
	if (!excerpt) return
	let matchedSource
	for (const [index, line] of lines.entries()) {
		if (excerpts([line])[0]?.trim() !== excerpt) continue
		if (matchedSource || index >= lines.length - keep - 1) return
		matchedSource = line
	}
	if (!matchedSource) return
	for (const [target, speech] of transcriptCaptions) {
		if (speech === matchedSource) reviseCaption(target, revision, caption)
	}
}

captionMode.addEventListener("change", updateMode)

function setMicPhase(phase) {
	captionMode.disabled = phase !== "stopped"
	malaysian.disabled = captionMode.disabled
	useTranscript.disabled = captionMode.disabled
	topicWords.disabled = captionMode.disabled
	captionLanguage.disabled = captionMode.disabled && captionMode.value !== "standard"
	const labels = micLabels[phase]
	const status = byId("mic-status")
	status.dataset.phase = phase
	setCopy(status, phase)
	setCopy(captionPlaceholder.querySelector("p"), labels.placeholder)
	const button = byId("mic-button")
	button.dataset.phase = phase
	button.querySelector("use").setAttribute("href", phase === "listening" ? "#stop" : "#mic")
	setCopy(button.querySelector("span"), labels.button)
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

function followsCaptions() {
	return captionScroll.scrollHeight - captionScroll.clientHeight - captionScroll.scrollTop < 48
}

function changeCaptionSize(step) {
	const size = captionSizes.indexOf(captionLog.dataset.size) + step
	if (size < 0 || size >= captionSizes.length) return
	const follow = followsCaptions()
	const viewportTop = captionScroll.getBoundingClientRect().top + captionScroll.clientTop
	const anchor = follow ? null : [...captionLog.children].find(
		(line) => line.getBoundingClientRect().bottom > viewportTop,
	)
	const anchorTop = anchor?.getBoundingClientRect().top
	captionLog.dataset.size = captionSizes[size]
	decreaseCaptionSize.setAttribute("aria-disabled", String(size === 0))
	increaseCaptionSize.setAttribute("aria-disabled", String(size === captionSizes.length - 1))
	if (follow) captionScroll.scrollTop = captionScroll.scrollHeight
	else if (anchor) {
		const { top, bottom } = anchor.getBoundingClientRect()
		const previousBottom = anchor.previousElementSibling?.getBoundingClientRect().bottom ?? -Infinity
		const minShift = Math.ceil(previousBottom - viewportTop)
		const maxShift = bottom - viewportTop - 1
		captionScroll.scrollTop += Math.max(minShift, Math.min(top - anchorTop, maxShift))
	}
}

decreaseCaptionSize.addEventListener("click", () => changeCaptionSize(-1))
increaseCaptionSize.addEventListener("click", () => changeCaptionSize(1))

const uncertainUnit = /[\p{Nd}零〇一二两兩三四五六七八九百千万萬亿億]\s*八仙(?![过過]海)/u
const reviewDetails = new RegExp([
	/[\p{Nd}零〇一二两兩三四五六七八九十百千万萬亿億]+(?:[.,点點][\p{Nd}零〇一二三四五六七八九]+)?\s*[八巴]?仙(?![过過]海)/u,
	/(?:RM\s*|\p{Sc})?\p{N}+(?:[.,:/]\p{N}+)*[%％]?/u,
	/[零〇一二两兩三四五六七八九十百千万萬亿億]+(?:令吉|块|塊|元|毛|分|天|日|号|號|月|年|点|點|时|時|周)/,
	/[零〇一二两兩三四五六七八九十][十百千万萬亿億][零〇一二两兩三四五六七八九十百千万萬亿億]*/,
	/[不没沒别別勿]|最[迟遲]|之前|截止|[今明后後]天|(?:星期|礼拜|禮拜|周)[一二三四五六日天]|如果|除非/,
	/\b(?:no|not|never|cannot|\w+n['’]t|if|unless|by|before|until|deadline|due|tomorrow|today)\b/,
	/\b(?:tak|tidak|jangan|bukan|belum|jika|kalau|sebelum|esok|lusa)\b/,
].map(pattern => pattern.source).join("|"), "giu")

function closeReview() {
	reviewDialog.close()
	reviewing = null
	reviewText.value = ""
	reviewSource.replaceChildren()
}

function reviewValue({ line }) {
	return line.dataset.copy ? "" : line.textContent
}

function updateReviewButton() {
	const text = reviewText.value.trim()
	byId("save-review").disabled = !text || text === reviewValue(reviewing)
}

function showReviewSource(source) {
	setCopy(byId("review-help"), uncertainUnit.test(source) ? "reviewUnitHelp" : "reviewHelp")
	reviewSource.replaceChildren()
	let start = 0
	for (const match of source.matchAll(reviewDetails)) {
		const mark = document.createElement("mark")
		mark.textContent = match[0]
		reviewSource.append(source.slice(start, match.index), mark)
		start = match.index + match[0].length
	}
	reviewSource.append(source.slice(start))
}

function openReview(caption) {
	reviewing = caption
	showReviewSource(caption.source)
	reviewText.lang = caption.language
	reviewText.value = reviewValue(caption)
	updateReviewButton()
	reviewDialog.showModal()
}

reviewDialog.addEventListener("cancel", closeReview)
reviewText.addEventListener("input", updateReviewButton)
reviewText.form.addEventListener("submit", event => {
	event.preventDefault()
	if (event.submitter?.value !== "save") return closeReview()
	const caption = reviewing
	const text = reviewText.value.trim()
	if (!text || text === reviewValue(caption)) return
	const follow = followsCaptions()
	clearUpdate(caption)
	caption.edited = true
	delete caption.line.dataset.copy
	caption.line.lang = caption.language
	caption.line.textContent = text
	setCopy(caption.button, "reviewEdited")
	if (follow) captionScroll.scrollTop = captionScroll.scrollHeight
	closeReview()
})

function captionControls(caption) {
	if (caption.entry === caption.line) {
		const entry = document.createElement("div")
		entry.className = "reviewable"
		caption.line.replaceWith(entry)
		entry.append(caption.line)
		caption.entry = entry
	}
	return caption.entry
}

function clearUpdate(caption, restore = false) {
	if (!caption.update) return
	const { original, undo } = caption.update
	caption.update = undefined
	undo.remove()
	if (!caption.button) {
		caption.entry.replaceWith(caption.line)
		caption.entry = caption.line
	}
	if (restore) setCaption(caption, { text: original, source: caption.source })
}

function reviseCaption(target, revision, evidence) {
	if (target.edited || target.update || target.undone || target === reviewing) return
	const original = reviewValue(target)
	const text = revisedText(original, revision)
	if (!text) return
	const follow = followsCaptions()
	const undo = document.createElement("button")
	undo.type = "button"
	undo.title = original
	setCopy(undo, "undoUpdate")
	undo.addEventListener("click", () => {
		target.undone = true
		clearUpdate(target, true)
	})
	target.update = { original, undo, evidence }
	target.line.textContent = text
	captionControls(target).append(undo)
	if (follow) captionScroll.scrollTop = captionScroll.scrollHeight
}

function setCaption(caption, { text, source, missing }) {
	const { line, language, edited } = caption
	const open = reviewing === caption
	const updateDraft = open && reviewText.value === reviewValue(caption)
	if (!edited) {
		if (missing) {
			line.removeAttribute("lang")
			setCopy(line, "captionMissing")
		} else {
			delete line.dataset.copy
			line.lang = language
			line.textContent = text
		}
	}
	if (source && !caption.button) {
		const button = document.createElement("button")
		button.type = "button"
		button.setAttribute("aria-haspopup", "dialog")
		button.addEventListener("click", () => openReview(caption))
		captionControls(caption).append(button)
		caption.button = button
	} else if (!source && caption.button && !edited) {
		if (open) closeReview()
		caption.entry.replaceWith(line)
		caption.entry = line
		caption.button = undefined
	}
	caption.source = source || (edited ? caption.source : undefined)
	if (caption.button && !edited) setCopy(caption.button, uncertainUnit.test(source) ? "reviewUnit" : "review")
	if (reviewing === caption) {
		showReviewSource(caption.source)
		if (updateDraft) reviewText.value = reviewValue(caption)
		updateReviewButton()
	}
}

function insertCaption(result, language, before = null) {
	const top = captionScroll.scrollTop
	const follow = followsCaptions()
	let removedHeight = 0
	if (captionLog.childElementCount >= maxCaptions) {
		const oldest = captionLog.firstElementChild
		removedHeight = oldest.nextElementSibling.offsetTop - oldest.offsetTop
		if (reviewing?.entry === oldest) closeReview()
		if (before === oldest) before = oldest.nextElementSibling
		oldest.remove()
	}
	const line = document.createElement("p")
	line.dir = "auto"
	const caption = { line, entry: line, language }
	setCaption(caption, result)
	captionPlaceholder.hidden = true
	captionLog.insertBefore(caption.entry, before)
	captionScroll.scrollTop = follow ? captionScroll.scrollHeight : top - removedHeight
	return caption
}

function addCaption(text, language) {
	return insertCaption({ text }, language).line
}

function translation(result, speech) {
	if (typeof result?.text !== "string") throw new ApiError(502)
	return {
		text: result.text.trim(), missing: result.missing === true,
		source: speech && typeof result.source === "string" ? result.source : undefined,
	}
}

function updateLiveCaptions(lines, result, { replace = 0, keep = 0 }, language) {
	while (lines.length && !lines[0].entry.isConnected) lines.shift()
	const end = lines.length - keep
	if (end < 0 || (end === 0 && (replace || lines.length === maxCaptions))) return
	const start = Math.max(0, end - replace)
	const follow = followsCaptions()
	const removed = lines.splice(start, end - start)
	for (const caption of removed) {
		clearUpdate(caption)
		transcriptCaptions.delete(caption)
	}
	if (removed.length) {
		for (const target of transcriptCaptions.keys()) {
			if (target.update && removed.includes(target.update.evidence)) clearUpdate(target, true)
		}
	}
	let caption
	if (result.text || result.missing) {
		caption = removed.find(line => line.edited) ?? removed.find(line => line === reviewing) ?? removed[0]
		if (caption) {
			setCaption(caption, result)
			removed.splice(removed.indexOf(caption), 1)
		} else {
			caption = insertCaption(result, language, lines[start]?.entry)
		}
		lines.splice(start, 0, caption)
	}
	for (const caption of removed) {
		if (caption.edited) continue
		if (reviewing === caption) closeReview()
		caption.entry.remove()
	}
	captionPlaceholder.hidden = !!captionLog.childElementCount
	if (follow) captionScroll.scrollTop = captionScroll.scrollHeight
	return caption
}

function appendDelta(line, text, language, correction, earlier) {
	const previous = line?.textContent ?? ""
	const follow = followsCaptions()
	const { from, to } = correction ?? {}
	if (line && typeof from === "string" && from && typeof to === "string") {
		if (previous.endsWith(from)) {
			line.firstChild.replaceData(previous.length - from.length, from.length, to)
		} else if (language.startsWith("zh-") && from.endsWith(previous)) {
			const prefix = from.slice(0, from.length - previous.length)
			if (earlier?.lang === language && earlier.textContent.endsWith(prefix)) {
				earlier.firstChild.deleteData(earlier.textContent.length - prefix.length, prefix.length)
				line.firstChild.replaceData(0, previous.length, to)
			}
		}
	}
	const newSentence = /[.!?。！？]["”’」』]*\s*$/u.test(previous) && /[\p{L}\p{N}]/u.test(text)
	const decimal = /\d\.$/.test(previous) && /^\d/.test(text)
	if (!line || (newSentence && !decimal) || previous.length >= 240) {
		return text.trimStart() ? addCaption(text.trimStart(), language) : line
	}
	line.firstChild.appendData(text)
	if (follow) captionScroll.scrollTop = captionScroll.scrollHeight
	return line
}

function updateCorrections(drafts, { lines, stable }, language) {
	const follow = followsCaptions()
	while (drafts.length > lines.length) drafts.pop().remove()
	for (const [index, text] of lines.entries()) {
		const line = drafts[index]
		if (!line) drafts.push(addCaption(text, language))
		else if (line.textContent !== text) line.textContent = text
	}
	if (follow) captionScroll.scrollTop = captionScroll.scrollHeight
	return drafts.slice(stable)
}

function streamReceiver(run) {
	const correct = run.mode === "realtime" && realtimeCorrections(run.session.glossary, run.language)
	const liveLines = []
	let connectionTranscriptCount = 0
	let drafts = []
	let line
	let earlier
	return message => {
		const { type, text, correction } = message
		if (type === "caption") {
			const result = translation(message, run.speech)
			if (run.transcript) {
				const { replace = 0, keep = 0, source } = message
				if (!Number.isInteger(replace) || !Number.isInteger(keep) || replace < 0 || keep < 0 ||
					replace + keep > connectionTranscriptCount || ((result.text || result.missing) && typeof source !== "string")) {
					throw new ApiError(502)
				}
				connectionTranscriptCount += (source ? 1 : 0) - replace
			}
			if (!run.language.startsWith("zh-") || result.source || result.missing || message.replace || message.keep) {
				const caption = updateLiveCaptions(liveLines, result, message, run.language)
				if (run.transcript) recordSpeech(run.transcript, caption, message)
				line = earlier = undefined
				return
			}
		} else if (type !== "delta") throw new ApiError(502)
		else if (correct) {
			drafts = updateCorrections(drafts, correct(text), run.language)
			return
		}
		const previous = line
		line = appendDelta(line, text, run.language, correction, earlier)
		if (line !== previous) earlier = previous
	}
}

function connectStream(run) {
	run.phase = "connecting"
	setMicPhase(run.phase)
	const url = new URL("/api/stream", apiOrigin)
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
	run.stream = openStream(url, run, {
		active: () => isCapturing(run),
		receiver: () => streamReceiver(run),
		status(key) {
			const reconnecting = key === "streamReconnecting"
			const micStatus = byId("mic-status")
			micStatus.dataset.phase = reconnecting ? "connecting" : run.phase
			const copy = reconnecting ? key : run.phase
			if (micStatus.dataset.copy !== copy) setCopy(micStatus, copy)
			const error = byId("meeting-error")
			const note = reconnecting ? "" : key
			if (error.dataset.copy !== note) setCopy(error, note)
		},
		finish(error) {
			if (error === "unavailable" && run.phase === "finishing") return endCapture(run, "streamIncomplete")
			if (error === "unauthorized") return closeSession("join", "meetingExpired")
			if (error === "rate_limited") return endCapture(run, "throttledLater")
			if (error === "provider_error") return endCapture(run, "captionService")
			if (error === "duration") return endCapture(run, "streamDuration")
			if (error === "backlog") return endCapture(run, "backlog")
			endCapture(run, error ? "streamError" : "")
		},
	})
	return run.stream.ready
}

async function sendCaptions(run) {
	try {
		while (isCapturing(run) && run.queue.length) {
			const { audio, target, at } = run.queue.shift()
			const { language } = target
			const lines = language === "en" && run.session.transcript
			const context = !lines && run.target === target ? recent(target.history) : []
			const result = await post(`/api/captions?lang=${encodeURIComponent(language)}`, {
				token: run.session.token, signal: run.controller.signal, audio, speech: run.speech,
				context, earlierSpeech: lines ? excerpts(lines) : undefined,
			})
			if (!isCapturing(run)) return
			const caption = translation(result, run.speech)
			if (!caption.text && !caption.missing) continue
			const displayed = insertCaption(caption, language)
			if (lines && result.source) recordSpeech(lines, displayed, result)
			else if (caption.text && !caption.missing && language === "en" && run.target === target) {
				target.history = recent([...context, exchange(caption.text, at)])
			}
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
	if (run.stream) return run.stream.send(audio)
	if (run.queue.length >= maxQueuedUploads) {
		endCapture(run, "backlog")
		return
	}
	run.queue.push({ audio, target: run.target, at: Date.now() })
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
		mode: captionMode.value, language: captionLanguage.value,
		transcript: captionMode.value === "live" && captionLanguage.value === "en" ? current.transcript : undefined,
		speech: captionMode.value !== "realtime" && malaysian.checked ? current.speech : undefined,
	}
	current.capture = run
	if (run.mode === "standard") {
		function selectTarget() {
			run.target = { language: captionLanguage.value, history: [] }
		}
		selectTarget()
		captionLanguage.addEventListener("change", selectTarget, { signal: run.controller.signal })
	}
	setMicPhase(run.phase)
	try {
		run.handle = await startMicrophone({
			signal: run.controller.signal,
			malaysian: Boolean(run.speech),
			openStream: run.mode === "standard" ? null : () => connectStream(run),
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
		if (!isCapturing(run)) return
		if (run.stream) return run.stream.stop()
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
	else if (run.phase === "starting" || run.phase === "connecting") endCapture(run)
	else if (run.phase === "listening") void finishCapture(run)
})

window.addEventListener("offline", () => {
	const run = session?.capture
	if (run?.mode === "live" && run.stream) run.stream.offline()
	else if (run) endCapture(run, "captionNetwork")
})
window.addEventListener("pagehide", () => closeSession("join", "", false))
document.addEventListener("visibilitychange", () => {
	if (!document.hidden) checkSession(session)
})
