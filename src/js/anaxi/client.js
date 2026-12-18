// Anaxi cloud-save client. Session credentials are kept in memory only.
const API = "https://anaxi-api.anaxi.workers.dev";
const MAX_BYTES = 8 * 1024 * 1024;
let session = null;

export function isSignedIn() {
    return session !== null && session.expiresAt > Date.now();
}

export async function signIn(signal) {
    if (isSignedIn()) return;
    const popup = window.open("about:blank", "_blank", "popup,width=520,height=680");
    if (!popup) throw new Error("Allow the login popup and try again.");
    const hex = bytes => Array.from(bytes, v => v.toString(16).padStart(2, "0")).join("");
    const proof = hex(crypto.getRandomValues(new Uint8Array(32)));
    try {
        const proofHash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(proof))));
        popup.opener = null;
        popup.location.replace(API + "/auth/start?origin=" + encodeURIComponent(location.origin) + "&proof=" + proofHash);
        const deadline = Date.now() + 300000;
        while (Date.now() < deadline && !(signal && signal.aborted)) {
            const response = await fetch(API + "/auth/poll", {
                method: "POST", credentials: "omit", cache: "no-store",
                signal: AbortSignal.timeout(10000),
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ proof })
            });
            if (signal && signal.aborted) throw new Error("Sign-in canceled.");
            if (response.status === 202) {
                await new Promise(resolve => setTimeout(resolve, 2500));
                continue;
            }
            if (!response.ok) throw new Error("Sign-in failed (" + response.status + ").");
            const msg = await response.json();
            if (!msg || typeof msg.token !== "string" || !/^[a-f0-9]{64}$/.test(msg.token)
                || !Number.isFinite(msg.expiresAt) || msg.expiresAt <= Date.now()) {
                throw new Error("Sign-in failed.");
            }
            session = { token: msg.token, expiresAt: msg.expiresAt };
            return;
        }
        throw new Error(signal && signal.aborted ? "Sign-in canceled." : "Sign-in timed out.");
    } finally {
        try { popup.close(); } catch (_) {}
    }
}

async function request(path, options = {}) {
    if (!isSignedIn()) throw new Error("Sign in to Anaxi first.");
    const response = await fetch(API + path, {
        ...options, credentials: "omit", cache: "no-store",
        signal: AbortSignal.timeout(30000),
        headers: { ...options.headers, Authorization: "Bearer " + session.token }
    });
    if (response.status === 401) session = null;
    if (!response.ok) throw new Error("Anaxi API error (" + response.status + ").");
    return response;
}

export async function signOut() {
    try {
        if (isSignedIn()) await request("/auth/logout", { method: "POST" });
    } finally {
        session = null;
    }
}

export async function listBackups(gameId) {
    return (await request("/v1/games/" + encodeURIComponent(gameId) + "/backups")).json();
}

export async function uploadBackup(gameId, slotId, data) {
    const binary = data instanceof Uint8Array;
    const body = binary ? data : JSON.stringify(data);
    if (new Blob([body]).size > MAX_BYTES) throw new Error("Save exceeds the 8 MiB preview limit.");
    return (await request("/v1/games/" + encodeURIComponent(gameId) + "/backups", {
        method: "POST", headers: { "Content-Type": binary ? "application/x-msgpack" : "application/json", "X-Anaxi-Slot": slotId }, body
    })).json();
}

export async function downloadBackup(gameId, backupId) {
    const result = await request("/v1/games/" + encodeURIComponent(gameId) + "/backups/" + encodeURIComponent(backupId));
    return result.headers.get("Content-Type") === "application/x-msgpack"
        ? new Uint8Array(await result.arrayBuffer()) : result.json();
}

export async function deleteBackup(gameId, backupId) {
    await request("/v1/games/" + encodeURIComponent(gameId) + "/backups/" + encodeURIComponent(backupId), { method: "DELETE" });
}
