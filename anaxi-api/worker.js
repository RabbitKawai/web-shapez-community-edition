// Anaxi API preview. Requires D1 DB and Google OAuth secrets.
// Only the approved game origin may use this API. No Google tokens are retained.
const API = "https://anaxi-api.anaxi.workers.dev";
const ORIGINS = new Set(["https://shapez.anaxi.workers.dev", "https://anaxi.anaxi.workers.dev", "https://shapez-anaxi-preview.anaxi.workers.dev"]);
const HUB_ORIGIN = "https://anaxi.anaxi.workers.dev";
const PLAY_ORIGINS = new Map([["https://shapez.anaxi.workers.dev", "shapez-ce"], ["https://shapez-anaxi-preview.anaxi.workers.dev", "shapez-ce"]]);
const MAX = 8 * 1024 * 1024;
const LIMIT = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[a-f0-9]{64}$/;
const noStore = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const random = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, "0")).join("");
async function digest(s) {
    return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}
async function hash(s) {
    return Array.from(await digest(s), x => x.toString(16).padStart(2, "0")).join("");
}
async function challenge(s) {
    return btoa(String.fromCharCode(...await digest(s))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
function json(data, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { ...noStore, "Content-Type": "application/json; charset=utf-8" } });
}
function fail(status, error) { return json({ error }, status); }
function cors(response, origin) {
    const headers = new Headers(response.headers);
    headers.set("Vary", "Origin");
    if (ORIGINS.has(origin)) {
        headers.set("Access-Control-Allow-Origin", origin);
        headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
        headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Anaxi-Slot");
    }
    return new Response(response.body, { status: response.status, headers });
}
const cookie = state => "__Host-anaxi-state=" + state + "; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + (state ? 300 : 0);
function getCookie(request) {
    return (request.headers.get("Cookie") || "").split(";").map(v => v.trim()).find(v => v.startsWith("__Host-anaxi-state="))?.split("=")[1];
}
function callbackPage(ok) {
    const message = ok ? "Sign-in complete. Return to your game and close this window." : "Sign-in canceled. Return to your game.";
    return new Response("<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Anaxi</title><h1>Anaxi</h1><p>" + message + "</p>", {
        headers: { ...noStore, "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
            "Set-Cookie": cookie("") }
    });
}
async function start(request, env, url) {
    const origin = url.searchParams.get("origin");
    if (!ORIGINS.has(origin)) return fail(403, "origin_not_allowed");
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.DB) return fail(503, "auth_not_configured");
    const proofHash = url.searchParams.get("proof");
    if (!proofHash || !TOKEN.test(proofHash)) return fail(400, "invalid_login_proof");
    const state = random(), verifier = random(), now = Date.now(), stateHash = await hash(state);
    await env.DB.batch([
        env.DB.prepare("DELETE FROM oauth_states WHERE expires_at < ?").bind(now),
        env.DB.prepare("DELETE FROM auth_handoffs WHERE expires_at < ?").bind(now),
        env.DB.prepare("INSERT INTO oauth_states VALUES (?, ?, ?, ?)").bind(stateHash, origin, verifier, now + 300000),
        env.DB.prepare("INSERT INTO auth_handoffs (proof_hash,state_hash,origin,expires_at) VALUES (?,?,?,?)")
            .bind(proofHash, stateHash, origin, now + 300000)
    ]);
    const params = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID, redirect_uri: API + "/auth/callback",
        response_type: "code", scope: "openid", state, code_challenge: await challenge(verifier),
        code_challenge_method: "S256", prompt: "select_account"
    });
    return new Response(null, { status: 302, headers: { ...noStore,
        Location: "https://accounts.google.com/o/oauth2/v2/auth?" + params,
        "Set-Cookie": cookie(state) } });
}
async function callback(request, env, url) {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.DB) return fail(503, "auth_not_configured");
    const state = url.searchParams.get("state"), code = url.searchParams.get("code");
    if (!state || !TOKEN.test(state) || getCookie(request) !== state) return fail(400, "invalid_oauth_state");
    const pending = await env.DB.prepare("DELETE FROM oauth_states WHERE state_hash = ? AND expires_at > ? RETURNING origin, verifier")
        .bind(await hash(state), Date.now()).first();
    if (!pending || !ORIGINS.has(pending.origin)) return fail(400, "expired_or_used_state");
    if (!code) {
        await env.DB.prepare("UPDATE auth_handoffs SET canceled = 1 WHERE state_hash = ?").bind(await hash(state)).run();
        return callbackPage(false);
    }
    const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST",
        body: new URLSearchParams({ grant_type: "authorization_code", code,
            client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: API + "/auth/callback", code_verifier: pending.verifier }) });
    if (!response.ok) return fail(502, "google_token_exchange_failed");
    const tokenData = await response.json();
    if (typeof tokenData.access_token !== "string") return fail(502, "google_token_missing");
    const info = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: "Bearer " + tokenData.access_token }
    });
    if (!info.ok) return fail(502, "google_userinfo_failed");
    const user = await info.json();
    if (typeof user.sub !== "string" || !user.sub || user.sub.length > 255) return fail(502, "google_subject_invalid");
    const now = Date.now();
    await env.DB.prepare("INSERT INTO accounts (id, google_sub, created_at) VALUES (?, ?, ?) ON CONFLICT(google_sub) DO NOTHING")
        .bind(crypto.randomUUID(), user.sub, now).run();
    const account = await env.DB.prepare("SELECT id FROM accounts WHERE google_sub = ?").bind(user.sub).first();
    const completed = await env.DB.prepare("UPDATE auth_handoffs SET user_id = ? WHERE state_hash = ? AND expires_at > ? AND origin = ?")
        .bind(account.id, await hash(state), now, pending.origin).run();
    if (completed.meta.changes !== 1) return fail(400, "expired_login");
    return callbackPage(true);
}
async function pollLogin(request, env, origin) {
    // The game retains the preimage; neither the OAuth URL nor callback contains a session token.
    let body;
    try {
        const raw = await boundedBody(request, 256);
        if (!raw) return fail(400, "invalid_login_proof");
        body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    } catch (_) { return fail(400, "invalid_login_proof"); }
    if (!body || typeof body.proof !== "string" || !TOKEN.test(body.proof)) return fail(400, "invalid_login_proof");
    const key = await hash(body.proof), now = Date.now();
    if (PLAY_ORIGINS.has(origin)) {
        const link = await env.DB.prepare("DELETE FROM link_handoffs WHERE proof_hash = ? AND origin = ? AND expires_at > ? RETURNING root_hash")
            .bind(key, origin, now).first();
        if (link) {
            const token = random(), tokenHash = await hash(token);
            const inserted = await env.DB.prepare(`INSERT INTO linked_sessions(token_hash, root_hash, origin)
                SELECT ?, token_hash, ? FROM sessions WHERE token_hash = ? AND expires_at > ?
                ON CONFLICT(root_hash, origin) DO UPDATE SET token_hash = excluded.token_hash
                RETURNING token_hash`).bind(tokenHash, origin, link.root_hash, now).first();
            if (!inserted) return fail(401, "hub_session_expired");
            const parent = await env.DB.prepare("SELECT expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?")
                .bind(link.root_hash, now).first();
            if (!parent) return fail(401, "hub_session_expired");
            return json({ token, expiresAt: parent.expires_at });
        }
    }
    const completed = await env.DB.prepare("DELETE FROM auth_handoffs WHERE proof_hash = ? AND origin = ? AND expires_at > ? AND (user_id IS NOT NULL OR canceled = 1) RETURNING user_id, canceled")
        .bind(key, origin, now).first();
    if (!completed) return json({ pending: true }, 202);
    if (completed.canceled) return fail(400, "sign_in_canceled");
    const token = random(), expiresAt = now + 7 * 24 * 60 * 60 * 1000;
    await env.DB.batch([
        env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
        env.DB.prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind(await hash(token), completed.user_id, expiresAt)
    ]);
    return json({ token, expiresAt });
}
async function authenticate(request, env, origin) {
    const bearer = request.headers.get("Authorization") || "";
    if (!bearer.startsWith("Bearer ") || !TOKEN.test(bearer.slice(7))) return null;
    const tokenHash = await hash(bearer.slice(7));
    const now = Date.now();
    // Single indexed lookup across root and delegated sessions; linked sessions are
    // accepted only on their intended game origin and inherit root expiry/revocation.
    const session = await env.DB.prepare(`SELECT user_id, expires_at, 0 AS linked FROM sessions
        WHERE token_hash = ? AND expires_at > ?
        UNION ALL
        SELECT s.user_id, s.expires_at, 1 AS linked FROM linked_sessions l
        JOIN sessions s ON s.token_hash = l.root_hash
        WHERE l.token_hash = ? AND l.origin = ? AND s.expires_at > ?`)
        .bind(tokenHash, now, tokenHash, origin, now).first();
    return session && { id: session.user_id, tokenHash, expiresAt: session.expires_at, linked: Boolean(session.linked) };
}
async function boundedBody(request, max = MAX) {
    if (!request.body) return null;
    const length = request.headers.get("Content-Length");
    if (length && Number(length) > max) return null;
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > max) { await reader.cancel(); return null; }
        chunks.push(value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    return out;
}
// Storage adapter: immutable D1 chunks and their metadata commit atomically.
// Keep the HTTP contract independent of the storage provider.
const CHUNK_BYTES = 512 * 1024;
const USER_BYTES = 32 * 1024 * 1024;
const TOTAL_BYTES = 300 * 1024 * 1024;
async function checksum(bytes) {
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        x => x.toString(16).padStart(2, "0")).join("");
}
class D1SaveStorage {
    constructor(db) { this.db = db; }
    async list(user, game) {
        const rows = await this.db.prepare("SELECT id, slot_id AS slotId, size_bytes AS sizeBytes, created_at AS createdAt FROM backups WHERE user_id = ? AND game_id = ? ORDER BY created_at DESC LIMIT 30")
            .bind(user, game).all();
        return rows.results;
    }
    async put(user, game, slot, bytes, format) {
        const id = crypto.randomUUID(), createdAt = Date.now();
        const key = (format === "msgpack" ? "d1msgpack:" : "d1:") + id + ":" + await checksum(bytes);
        const statements = [
            this.db.prepare(`INSERT INTO backups (id,user_id,game_id,slot_id,object_key,size_bytes,created_at)
                SELECT ?,?,?,?,?,?,?
                WHERE (SELECT COUNT(*) FROM backups WHERE user_id = ? AND game_id = ?) < ?
                AND (SELECT COALESCE(SUM(size_bytes),0) FROM backups WHERE user_id = ?) + ? <= ?
                AND (SELECT COALESCE(SUM(size_bytes),0) FROM backups) + ? <= ?`)
                .bind(id, user, game, slot, key, bytes.length, createdAt,
                    user, game, LIMIT, user, bytes.length, USER_BYTES, bytes.length, TOTAL_BYTES)
        ];
        for (let offset = 0, i = 0; offset < bytes.length; offset += CHUNK_BYTES, i++) {
            const chunk = bytes.slice(offset, offset + CHUNK_BYTES);
            statements.push(this.db.prepare("INSERT INTO backup_chunks (backup_id,chunk_index,payload) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM backups WHERE id = ?)")
                .bind(id, i, chunk.buffer, id));
        }
        const results = await this.db.batch(statements);
        if (!results.every(r => r.success)) throw new Error("backup_batch_failed");
        if (results[0].meta.changes !== 1) return null;
        return { id, slotId: slot, sizeBytes: bytes.length, createdAt };
    }
    async get(user, game, id) {
        const metadata = await this.db.prepare("SELECT object_key, size_bytes FROM backups WHERE id = ? AND user_id = ? AND game_id = ?")
            .bind(id, user, game).first();
        if (!metadata) return null;
        const { object_key: key, size_bytes: size } = metadata;
        const format = key.startsWith("d1msgpack:" + id + ":") ? "msgpack" : "json";
        const prefix = (format === "msgpack" ? "d1msgpack:" : "d1:") + id + ":";
        if (!Number.isInteger(size) || size < 1 || size > MAX || !key.startsWith(prefix))
            throw new Error("invalid_backup_metadata");
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (let index = 0; offset < size; index++) {
            const row = await this.db.prepare(`SELECT c.payload FROM backups b JOIN backup_chunks c ON c.backup_id = b.id
                WHERE b.id = ? AND b.user_id = ? AND b.game_id = ? AND c.chunk_index = ?`)
                .bind(id, user, game, index).first();
            if (!row || !Array.isArray(row.payload) || row.payload.length !== Math.min(CHUNK_BYTES, size - offset))
                throw new Error("invalid_backup_chunk");
            bytes.set(row.payload, offset);
            offset += row.payload.length;
        }
        if (offset !== size || key !== prefix + await checksum(bytes))
            throw new Error("backup_integrity_failed");
        return { bytes, format };
    }
    async remove(user, game, id) {
        // Foreign key cascade removes the payload in the same transaction.
        const r = await this.db.prepare("DELETE FROM backups WHERE id = ? AND user_id = ? AND game_id = ?")
            .bind(id, user, game).run();
        return r.meta.changes === 1;
    }
}
async function backupRoutes(request, env, user, game, id) {
    if (game !== "shapez-ce") return fail(404, "game_not_found");
    const storage = new D1SaveStorage(env.DB);
    if (!id && request.method === "GET") return json(await storage.list(user.id, game));
    if (!id && request.method === "POST") {
        const slot = request.headers.get("X-Anaxi-Slot") || "";
        const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
        const format = type === "application/x-msgpack" ? "msgpack" : type === "application/json" ? "json" : null;
        if (!UUID.test(slot) || !format) return fail(400, "invalid_save_request");
        const bytes = await boundedBody(request);
        if (!bytes || !bytes.length) return fail(413, "save_too_large_or_empty");
        if (format === "json") try {
            const save = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
            if (!save || !Number.isInteger(save.version) || !save.dump || typeof save.dump !== "object" || Array.isArray(save.dump))
                return fail(400, "invalid_save_format");
        } catch (_) { return fail(400, "invalid_save_json"); }
        const backup = await storage.put(user.id, game, slot, bytes, format);
        return backup ? json(backup, 201) : fail(409, "backup_quota_exceeded");
    }
    if (!id || !UUID.test(id)) return fail(404, "backup_not_found");
    if (request.method === "GET") {
        const result = await storage.get(user.id, game, id);
        return result ? new Response(result.bytes, { headers: { ...noStore, "Content-Type": result.format === "msgpack" ? "application/x-msgpack" : "application/json" } }) : fail(404, "backup_not_found");
    }
    if (request.method === "DELETE") {
        return await storage.remove(user.id, game, id)
            ? new Response(null, { status: 204, headers: noStore }) : fail(404, "backup_not_found");
    }
    return fail(405, "method_not_allowed");
}
async function playtimeInfo(db, userId) {
    const preference = await db.prepare("SELECT enabled FROM playtime_preferences WHERE user_id = ?").bind(userId).first();
    const result = await db.prepare("SELECT game_id AS gameId, total_seconds AS seconds FROM playtime_totals WHERE user_id = ? ORDER BY game_id").bind(userId).all();
    return { enabled: Boolean(preference && preference.enabled), games: result.results };
}
async function parseSmallJson(request) {
    if ((request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase() !== "application/json") return null;
    try {
        const bytes = await boundedBody(request, 512);
        return bytes && JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes));
    } catch (_) { return null; }
}
async function playtimeRoutes(request, env, user, path, origin) {
    const db = env.DB;
    if (path === "/v1/playtime" && request.method === "GET") return json(await playtimeInfo(db, user.id));
    if (path === "/v1/playtime/preference" && request.method === "POST") {
        const data = await parseSmallJson(request);
        if (!data || typeof data.enabled !== "boolean") return fail(400, "invalid_preference");
        await db.prepare("INSERT INTO playtime_preferences(user_id, enabled) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled").bind(user.id, data.enabled ? 1 : 0).run();
        return json(await playtimeInfo(db, user.id));
    }
    if (path === "/v1/playtime" && request.method === "DELETE") {
        await db.batch([
            db.prepare("INSERT INTO playtime_preferences(user_id, enabled) VALUES (?, 0) ON CONFLICT(user_id) DO UPDATE SET enabled = 0").bind(user.id),
            db.prepare("DELETE FROM playtime_totals WHERE user_id = ?").bind(user.id)
        ]);
        return json({ enabled: false, games: [] });
    }
    const match = /^\/v1\/games\/([a-z0-9-]+)\/playtime$/.exec(path);
    if (!match || request.method !== "POST" || PLAY_ORIGINS.get(origin) !== match[1]) return fail(403, "invalid_playtime_origin");
    const data = await parseSmallJson(request);
    if (!data || !Number.isSafeInteger(data.seconds) || data.seconds < 1 || data.seconds > 60 ||
        typeof data.reportId !== "string" || !UUID.test(data.reportId)) return fail(400, "invalid_playtime_report");
    // One aggregate row per game/account. A single atomic statement applies the opt-in,
    // ignores immediate duplicates, and caps overlapping reports by wall-clock elapsed time.
    const row = await db.prepare(`INSERT INTO playtime_totals (user_id,game_id,total_seconds,last_report_ms,last_report_id)
        SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM playtime_preferences WHERE user_id=? AND enabled=1)
        ON CONFLICT(user_id,game_id) DO UPDATE SET
        total_seconds = playtime_totals.total_seconds + MIN(excluded.total_seconds, MAX(0, CAST((excluded.last_report_ms-playtime_totals.last_report_ms)/1000 AS INTEGER))),
        last_report_ms = MAX(playtime_totals.last_report_ms, excluded.last_report_ms),
        last_report_id = excluded.last_report_id
        WHERE excluded.last_report_id <> playtime_totals.last_report_id
        RETURNING total_seconds AS seconds`).bind(user.id,match[1],data.seconds,Date.now(),data.reportId,user.id).first();
    if (row) return json(row);
    const pref = await db.prepare("SELECT enabled FROM playtime_preferences WHERE user_id=?").bind(user.id).first();
    if (!pref || !pref.enabled) return fail(403, "tracking_disabled");
    return json({ duplicate: true });
}
async function authorizeLink(request, env, user, sourceOrigin) {
    if (sourceOrigin !== HUB_ORIGIN || user.linked) return fail(403, "hub_session_required");
    const data = await parseSmallJson(request);
    if (!data || !PLAY_ORIGINS.has(data.origin) || typeof data.proofHash !== "string" || !TOKEN.test(data.proofHash))
        return fail(400, "invalid_link_request");
    const now = Date.now(), expires = Math.min(now + 120000, user.expiresAt);
    await env.DB.prepare("DELETE FROM link_handoffs WHERE expires_at < ?").bind(now).run();
    // A game can claim this one-time authorization with the private random proof;
    // linking never extends the hub session or exposes its bearer.
    const link = await env.DB.prepare(`INSERT INTO link_handoffs(proof_hash, root_hash, origin, expires_at)
        SELECT ?, token_hash, ?, ? FROM sessions WHERE token_hash = ? AND expires_at > ?
        ON CONFLICT(proof_hash) DO NOTHING RETURNING expires_at`)
        .bind(data.proofHash, data.origin, expires, user.tokenHash, now).first();
    return link ? json({ linked: true }, 201) : fail(409, "link_already_used_or_expired");
}
export default {
    async fetch(request, env) {
        const url = new URL(request.url), origin = request.headers.get("Origin");
        try {
            if (request.method === "GET" && url.pathname === "/health") return json({
                service: "anaxi-api", authConfigured: Boolean(env.DB && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
                storageConfigured: Boolean(env.DB), storageBackend: "d1"
            });
            if (request.method === "GET" && url.pathname === "/auth/start") return await start(request, env, url);
            if (request.method === "GET" && url.pathname === "/auth/callback") return await callback(request, env, url);
            if (!ORIGINS.has(origin)) return fail(403, "origin_not_allowed");
            if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }), origin);
            if (!env.DB) return cors(fail(503, "database_not_configured"), origin);
            if (url.pathname === "/auth/poll" && request.method === "POST") return cors(await pollLogin(request, env, origin), origin);
            const user = await authenticate(request, env, origin);
            if (!user) return cors(fail(401, "sign_in_required"), origin);
            if (url.pathname === "/auth/link" && request.method === "POST") return cors(await authorizeLink(request, env, user, origin), origin);
            if (url.pathname === "/auth/logout" && request.method === "POST") {
                await env.DB.prepare(user.linked ? "DELETE FROM linked_sessions WHERE token_hash = ?" : "DELETE FROM sessions WHERE token_hash = ?").bind(user.tokenHash).run();
                return cors(new Response(null, { status: 204, headers: noStore }), origin);
            }
            if (url.pathname === "/auth/session" && request.method === "GET") {
                const preference = await env.DB.prepare("SELECT enabled FROM playtime_preferences WHERE user_id = ?").bind(user.id).first();
                return cors(json({ expiresAt: user.expiresAt, trackingEnabled: Boolean(preference && preference.enabled), linked: user.linked }), origin);
            }
            if (url.pathname.startsWith("/v1/playtime") || url.pathname.endsWith("/playtime")) return cors(await playtimeRoutes(request, env, user, url.pathname, origin), origin);
            const match = /^\/v1\/games\/([a-z0-9-]+)\/backups(?:\/([a-f0-9-]+))?$/.exec(url.pathname);
            return cors(match ? await backupRoutes(request, env, user, match[1], match[2]) : fail(404, "not_found"), origin);
        } catch (_) { return cors(fail(500, "internal_error"), origin); }
    }
};
