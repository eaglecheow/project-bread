import { DurableObject } from "cloudflare:workers"
import { caption, LANGUAGES, MAX_WAV_BYTES } from "./server/caption.mjs"
import { selectedHwmr } from "./server/hwmr.mjs"
import { streamCaptions } from "./server/stream.mjs"
import { maxCaptionLength, maxExchanges, maxExcerptBytes, validExcerpts } from "./site/caption-context.mjs"
import { glossaryProblem } from "./site/glossary.mjs"
import { validSpeech } from "./site/speech.mjs"

const minute = 60_000
const hour = 60 * minute
const maxCodeBodyBytes = 192 * 1024
const maxCaptionFormBytes = MAX_WAV_BYTES + Math.max(maxExchanges * maxCaptionLength * 4, maxExcerptBytes) + 1024
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const invalid = { error: "invalid_request" }
const unauthorized = { error: "unauthorized" }
const errorStatus = { invalid_request: 400, unauthorized: 401, rate_limited: 429 }

async function digest(value) {
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
	return new Uint8Array(hash)
}

export class Meeting extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env)
		this.sql = ctx.storage.sql
		this.sql.exec(`
			CREATE TABLE IF NOT EXISTS access (
				id TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL, uses INTEGER DEFAULT 1
			);
			CREATE INDEX IF NOT EXISTS expiration ON access(expiresAt)
		`)
		const columns = new Set([...this.sql.exec("PRAGMA table_info(access)")].map(column => column.name))
		if (!columns.has("glossary")) {
			this.sql.exec("ALTER TABLE access ADD COLUMN glossary TEXT")
		}
		if (!columns.has("codeId")) {
			this.sql.exec("ALTER TABLE access ADD COLUMN codeId TEXT")
		}
	}

	#throttle(...limits) {
		const now = Date.now()
		for (const [id, max] of limits) {
			const [row] = this.sql.exec("SELECT uses, expiresAt FROM access WHERE id = ?", "limit:" + id)
			if (row && row.uses >= max) {
				return { error: "rate_limited", retryAfter: Math.ceil((row.expiresAt - now) / 1000) }
			}
		}
		for (const [id, , duration = minute] of limits) {
			this.sql.exec(`
				INSERT INTO access (id, expiresAt) VALUES (?, ?)
				ON CONFLICT(id) DO UPDATE SET uses = uses + 1
			`, "limit:" + id, now + duration)
		}
	}

	async #session(role, expiresAt, codeId = null) {
		const token = crypto.randomUUID()
		const id = role + ":" + (await digest(token)).toHex()
		this.sql.exec("INSERT INTO access (id, expiresAt, codeId) VALUES (?, ?, ?)", id, expiresAt, codeId)
		return { token, expiresAt, serverTime: Date.now() }
	}

	async authorize(path, client, credential, { glossary, mode } = {}) {
		const now = Date.now()
		this.sql.exec("DELETE FROM access WHERE expiresAt <= ?", now)

		if (path === "/api/admin/login") {
			const limited = this.#throttle(["login", 30], ["login:" + client, 6])
			if (limited) return limited
			if (!credential) return unauthorized
			return this.#session("admin", now + 3 * hour)
		}
		if (path === "/api/join") {
			const limited = this.#throttle(["join", 120], ["join:" + client, 60])
			if (limited) return limited
			const codeId = "code:" + credential
			const [code] = this.sql.exec("SELECT expiresAt, glossary FROM access WHERE id = ?", codeId)
			if (!code) return unauthorized
			const member = await this.#session("member", code.expiresAt, code.glossary ? codeId : null)
			if (code.glossary) member.glossary = JSON.parse(code.glossary)
			return member
		}

		const member = path === "/api/captions" || path === "/api/stream"
		const id = (member ? "member:" : "admin:") + credential
		const [session] = this.sql.exec("SELECT expiresAt, codeId FROM access WHERE id = ?", id)
		if (!session) return unauthorized
		if (member) {
			const limited = this.#throttle(
				[id, 30], ["captions", 360], ["daily", this.env.DAILY_CAPTION_LIMIT, 24 * hour],
			)
			if (limited) return limited
			const { expiresAt, codeId } = session
			if (mode !== "live" || !codeId) return { expiresAt }
			const [code] = this.sql.exec("SELECT glossary FROM access WHERE id = ?", codeId)
			return code?.glossary
				? { expiresAt, hwmr: selectedHwmr(JSON.parse(code.glossary)) }
				: { expiresAt }
		}
		if (path === "/api/admin/logout") {
			this.sql.exec("DELETE FROM access WHERE id = ?", id)
			return { ok: true }
		}
		if (path !== "/api/admin/codes") return unauthorized
		const limited = this.#throttle(["codes", 12, hour])
		if (limited) return limited
		const expiresAt = now + 3 * hour
		const glossaryCount = glossary?.length ?? 0
		for (;;) {
			const bytes = crypto.getRandomValues(new Uint8Array(6))
			const code = Array.from(bytes, byte => alphabet[byte & 31]).join("")
			const id = "code:" + (await digest(code)).toHex()
			const issued = this.sql.exec("INSERT OR IGNORE INTO access (id, expiresAt, glossary) VALUES (?, ?, ?)",
				id, expiresAt, glossaryCount ? JSON.stringify(glossary) : null)
			if (issued.rowsWritten) return glossaryCount ? { code, expiresAt, glossaryCount } : { code, expiresAt }
		}
	}
}

const contentTypes = new Map([
	["/api/admin/login", "application/json"],
	["/api/admin/codes", null],
	["/api/admin/logout", null],
	["/api/join", "application/json"],
	["/api/captions", "audio/wav"],
])

async function readBody(request, limit) {
	if (Number(request.headers.get("Content-Length")) > limit) return null
	const bytes = new Uint8Array(limit)
	let size = 0
	if (request.body) {
		for await (const chunk of request.body) {
			if (size + chunk.length > limit) return null
			bytes.set(chunk, size)
			size += chunk.length
		}
	}
	return bytes.buffer.slice(0, size)
}

async function captionForm(body, contentType) {
	let form
	try {
		form = await new Response(body, { headers: { "Content-Type": contentType } }).formData()
	} catch {
		return null
	}
	const [audio, duplicate] = form.getAll("audio")
	const captions = form.getAll("context")
	if ([...form.keys()].some(name => name !== "audio" && name !== "context" && name !== "earlierSpeech")) return null
	if (duplicate !== undefined || !(audio instanceof Blob) || audio.type !== "audio/wav") return null
	if (form.has("earlierSpeech")) {
		const values = form.getAll("earlierSpeech")
		if (captions.length || values.length !== 1 || typeof values[0] !== "string") return null
		let earlierSpeech
		try {
			earlierSpeech = JSON.parse(values[0])
		} catch {
			return null
		}
		if (!validExcerpts(earlierSpeech)) return null
		return { audio: await audio.arrayBuffer(), earlierSpeech }
	}
	if (!captions.length || captions.length > maxExchanges || captions.some(text =>
		typeof text !== "string" || !text.trim() || [...text].length > maxCaptionLength || /\p{Cc}/u.test(text))) return null
	return { audio: await audio.arrayBuffer(), context: captions.map(text => ({ text })) }
}

async function authorize(request, env, path, body, token, mode) {
	const meeting = env.MEETING.getByName("church")
	if (contentTypes.get(path) === "application/json" || (path === "/api/admin/codes" && body.byteLength)) {
		let data
		try {
			data = JSON.parse(new TextDecoder().decode(body))
		} catch {
			return invalid
		}
		if (path === "/api/admin/codes") {
			if (!data || typeof data !== "object" || Array.isArray(data)) return invalid
			const { glossary = [], ...extra } = data
			if (Object.keys(extra).length || glossaryProblem(glossary)) return invalid
			return meeting.authorize(path, null, (await digest(token)).toHex(), { glossary })
		}
		const client = (await digest(request.headers.get("CF-Connecting-IP") || "local")).toHex()
		if (path === "/api/admin/login") {
			const valid = typeof data?.password === "string" &&
				crypto.subtle.timingSafeEqual(await digest(data.password), await digest(env.ADMIN_PASSWORD))
			return meeting.authorize(path, client, valid)
		}
		const code = typeof data?.code === "string" && /^[a-z0-9]{6}$/i.test(data.code)
			? (await digest(data.code.toUpperCase())).toHex()
			: null
		return meeting.authorize(path, client, code)
	}
	return meeting.authorize(path, null, (await digest(token)).toHex(), { mode })
}

export default {
	async fetch(request, env) {
		const url = new URL(request.url)
		const path = url.pathname
		const key = env.OPENAI_API_KEY?.trim() || env.OPENAI_API_KEY_TEST?.trim()
		const headers = { "Cache-Control": "no-store", Vary: "Origin" }
		const json = (body, status = 200) => Response.json(body, { headers, status })
		if (request.method === "GET" && path === "/health") return json({ keyConfigured: Boolean(key) })
		const expected = contentTypes.get(path)
		const audio = expected === "audio/wav"
		const stream = path === "/api/stream"
		if (!stream && expected === undefined) return json({ error: "not_found" }, 404)

		try {
			const origin = new URL(env.APP_ORIGIN)
			const local = origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)
			if (origin.origin !== env.APP_ORIGIN || (origin.protocol !== "https:" && !local) || origin.host.includes("*")) {
				return json({ error: "misconfigured" }, 503)
			}
			if (request.headers.get("Origin") !== origin.origin) return json({ error: "forbidden" }, 403)
			headers["Access-Control-Allow-Origin"] = origin.origin
			if (!stream && request.method === "OPTIONS") {
				headers["Access-Control-Allow-Methods"] = "POST"
				headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
				if (audio) headers["Access-Control-Allow-Headers"] += ", X-Bread-Speech"
				headers["Access-Control-Max-Age"] = "600"
				return new Response(null, { status: 204, headers })
			}
			if (request.method !== (stream ? "GET" : "POST")) return json({ error: "method_not_allowed" }, 405)
			if (!key || !env.ADMIN_PASSWORD?.trim() || !env.MEETING ||
				!Number.isSafeInteger(env.DAILY_CAPTION_LIMIT) || env.DAILY_CAPTION_LIMIT < 1) {
				return json({ error: "misconfigured" }, 503)
			}

			const encodedSpeech = request.headers.get("X-Bread-Speech")
			if (!audio && encodedSpeech !== null) return json(invalid, 400)
			if (stream) {
				if (url.search || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json(invalid, 400)
				return streamCaptions(key, (token, mode) => authorize(request, env, path, null, token, mode))
			}
			const token = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9-]{36})$/i)?.[1]
			if (expected !== "application/json" && !token) return json(unauthorized, 401)
			const contentType = request.headers.get("Content-Type")
			const type = contentType?.split(";")[0].trim().toLowerCase()
			const lang = url.searchParams.get("lang")
			const multipart = audio && lang === "en" && type === "multipart/form-data"
			if (expected && type !== expected && !multipart) return json({ error: "unsupported_media_type" }, 415)
			if (audio && (!Object.hasOwn(LANGUAGES, lang) || url.searchParams.size !== 1)) return json(invalid, 400)
			let speech
			if (encodedSpeech !== null) {
				if (encodedSpeech.length > 3072) return json(invalid, 400)
				try {
					const decoded = decodeURIComponent(encodedSpeech)
					if (encodeURIComponent(decoded) !== encodedSpeech) return json(invalid, 400)
					speech = JSON.parse(decoded)
				} catch {
					return json(invalid, 400)
				}
				if (!validSpeech(speech)) return json(invalid, 400)
			}
			const issue = path === "/api/admin/codes"
			const limit = multipart ? maxCaptionFormBytes : audio ? MAX_WAV_BYTES : issue ? maxCodeBodyBytes : 1024
			const body = await readBody(request, limit)
			if (!body) return json({ error: "too_large" }, 413)
			if (issue && body.byteLength && type !== "application/json") return json({ error: "unsupported_media_type" }, 415)
			const result = await authorize(request, env, path, body, token)
			if (result.retryAfter) {
				headers["Retry-After"] = String(result.retryAfter)
				headers["Access-Control-Expose-Headers"] = "Retry-After"
			}
			if (result.error) return json(result, errorStatus[result.error])
			if (!audio) return json(result)
			const clip = multipart ? await captionForm(body, contentType) : { audio: body }
			if (!clip) return json(invalid, 400)
			if (clip.audio.byteLength > MAX_WAV_BYTES) return json({ error: "too_large" }, 413)
			try {
				return json(await caption(clip.audio, lang, key, { context: clip.context, earlierSpeech: clip.earlierSpeech, speech }))
			} catch (error) {
				if (error instanceof RangeError) return json(invalid, 400)
				return json({ error: "caption_unavailable" }, 502)
			}
		} catch {
			return json({ error: "unavailable" }, 503)
		}
	},
}
