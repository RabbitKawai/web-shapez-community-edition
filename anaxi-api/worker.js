// Anaxi API preview. Requires D1 DB, private R2 SAVES, and Google OAuth secrets.
// Only the approved game origin may use this API. No Google tokens are retained.
const API = "https://anaxi-api.anaxi.workers.dev";
const ORIGINS = new Set(["https://shapez.anaxi.workers.dev", "https://anaxi.anaxi.workers.dev"]);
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
function callbackPage(origin, token, expiresAt) {
    const nonce = random();
    const payload = JSON.stringify({ type: "anaxi-auth", token, expiresAt });
    const html = "<!doctype html><meta charset=utf-8><title>Anaxi</title><p>Sign-in complete. Return to your game.</p><script nonce='" + nonce + "'>if(window.opener){window.opener.postMessage(" + payload + "," + JSON.stringify(origin) + ");}</script>";
    return new Response(html, { headers: { ...noStore, "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; script-src 'nonce-" + nonce + "'; frame-ancestors 'none'; base-uri 'none'",
        "Set-Cookie": cookie("") } });
}
async function start(request, env, url) {
    const origin = url.searchParams.get("origin");
    if (!ORIGINS.has(origin)) return fail(403, "origin_not_allowed");
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.DB) return fail(503, "auth_not_configured");
    const state = random(), verifier = random(), now = Date.now();
    await env.DB.batch([
        env.DB.prepare("DELETE FROM oauth_states WHERE expires_at < ?").bind(now),
        env.DB.prepare("INSERT INTO oauth_states VALUES (?, ?, ?, ?)").bind(await hash(state), origin, verifier, now + 300000)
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
    if (!state || !TOKEN.test(state) || getCookie(request) !== state || !code) return fail(400, "invalid_oauth_state");
    const pending = await env.DB.prepare("DELETE FROM oauth_states WHERE state_hash = ? AND expires_at > ? RETURNING origin, verifier")
        .bind(await hash(state), Date.now()).first();
    if (!pending || !ORIGINS.has(pending.origin)) return fail(400, "expired_or_used_state");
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
    const token = random(), expiresAt = now + 8 * 60 * 60 * 1000;
    await env.DB.batch([
        env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now),
        env.DB.prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind(await hash(token), account.id, expiresAt)
    ]);
    return callbackPage(pending.origin, token, expiresAt);
}
async function authenticate(request, env) {
    const bearer = request.headers.get("Authorization") || "";
    if (!bearer.startsWith("Bearer ") || !TOKEN.test(bearer.slice(7))) return null;
    const tokenHash = await hash(bearer.slice(7));
    const session = await env.DB.prepare("SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?")
        .bind(tokenHash, Date.now()).first();
    return session && { id: session.user_id, tokenHash };
}
async function boundedBody(request) {
    if (!request.body) return null;
    const length = request.headers.get("Content-Length");
    if (length && Number(length) > MAX) return null;
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX) { await reader.cancel(); return null; }
        chunks.push(value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    return out;
}
async function backupRoutes(request, env, user, game, id) {
    if (game !== "shapez-ce") return fail(404, "game_not_found");
    if (!env.SAVES) return fail(503, "storage_not_configured");
    if (!id && request.method === "GET") {
        const rows = await env.DB.prepare("SELECT id, slot_id AS slotId, size_bytes AS sizeBytes, created_at AS createdAt FROM backups WHERE user_id = ? AND game_id = ? ORDER BY created_at DESC LIMIT 30")
            .bind(user.id, game).all();
        return json(rows.results);
    }
    if (!id && request.method === "POST") {
        const slot = request.headers.get("X-Anaxi-Slot") || "";
        if (!UUID.test(slot) || !/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") || "")) return fail(400, "invalid_save_request");
        const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM backups WHERE user_id = ? AND game_id = ?").bind(user.id, game).first();
        if (count.n >= LIMIT) return fail(409, "backup_limit");
        const bytes = await boundedBody(request);
        if (!bytes || !bytes.length) return fail(413, "save_too_large_or_empty");
        try {
            const save = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
            if (!save || !Number.isInteger(save.version) || !save.dump || typeof save.dump !== "object") return fail(400, "invalid_save_format");
        } catch (_) { return fail(400, "invalid_save_json"); }
        const backupId = crypto.randomUUID(), key = user.id + "/" + game + "/" + backupId;
        const createdAt = Date.now();
        await env.SAVES.put(key, bytes, { httpMetadata: { contentType: "application/json" } });
        try {
            const inserted = await env.DB.prepare("INSERT INTO backups (id,user_id,game_id,slot_id,object_key,size_bytes,created_at) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM backups WHERE user_id = ? AND game_id = ?) < ?")
                .bind(backupId, user.id, game, slot, key, bytes.length, createdAt, user.id, game, LIMIT).run();
            if (inserted.meta.changes !== 1) { await env.SAVES.delete(key); return fail(409, "backup_limit"); }
        } catch (error) {
            await env.SAVES.delete(key);
            throw error;
        }
        return json({ id: backupId, slotId: slot, sizeBytes: bytes.length, createdAt }, 201);
    }
    if (!id || !UUID.test(id)) return fail(404, "backup_not_found");
    const backup = await env.DB.prepare("SELECT object_key FROM backups WHERE id = ? AND user_id = ? AND game_id = ?")
        .bind(id, user.id, game).first();
    if (!backup) return fail(404, "backup_not_found");
    if (request.method === "GET") {
        const obj = await env.SAVES.get(backup.object_key);
        if (!obj) return fail(404, "backup_object_missing");
        return new Response(obj.body, { headers: { ...noStore, "Content-Type": "application/json" } });
    }
    if (request.method === "DELETE") {
        await env.SAVES.delete(backup.object_key);
        await env.DB.prepare("DELETE FROM backups WHERE id = ? AND user_id = ? AND game_id = ?").bind(id, user.id, game).run();
        return new Response(null, { status: 204, headers: noStore });
    }
    return fail(405, "method_not_allowed");
}
export default {
    async fetch(request, env) {
        const url = new URL(request.url), origin = request.headers.get("Origin");
        try {
            if (request.method === "GET" && url.pathname === "/health") return json({
                service: "anaxi-api", authConfigured: Boolean(env.DB && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
                storageConfigured: Boolean(env.SAVES)
            });
            if (request.method === "GET" && url.pathname === "/auth/start") return await start(request, env, url);
            if (request.method === "GET" && url.pathname === "/auth/callback") return await callback(request, env, url);
            if (!ORIGINS.has(origin)) return fail(403, "origin_not_allowed");
            if (request.method === "OPTIONS") return cors(new Response(null, { status: 204 }), origin);
            if (!env.DB) return cors(fail(503, "database_not_configured"), origin);
            const user = await authenticate(request, env);
            if (!user) return cors(fail(401, "sign_in_required"), origin);
            if (url.pathname === "/auth/logout" && request.method === "POST") {
                await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(user.tokenHash).run();
                return cors(new Response(null, { status: 204, headers: noStore }), origin);
            }
            const match = /^\/v1\/games\/([a-z0-9-]+)\/backups(?:\/([a-f0-9-]+))?$/.exec(url.pathname);
            return cors(match ? await backupRoutes(request, env, user, match[1], match[2]) : fail(404, "not_found"), origin);
        } catch (_) { return cors(fail(500, "internal_error"), origin); }
    }
};
