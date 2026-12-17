// Anaxi cloud-save client. Session credentials are kept in memory only.
const API = "https://anaxi-api.anaxi.workers.dev";
const MAX_BYTES = 8 * 1024 * 1024;
let session = null;

export function isSignedIn() {
    return session !== null && session.expiresAt > Date.now();
}

export function signIn() {
    if (isSignedIn()) return Promise.resolve();
    const popup = window.open(API + "/auth/start?origin=" + encodeURIComponent(location.origin),
        "anaxi-login", "popup,width=520,height=680");
    if (!popup) return Promise.reject(new Error("Allow the login popup and try again."));
    return new Promise((resolve, reject) => {
        let timer, poll;
        const finish = error => {
            clearTimeout(timer);
            clearInterval(poll);
            window.removeEventListener("message", receive);
            try { popup.close(); } catch (_) {}
            if (error) reject(error); else resolve();
        };
        const receive = event => {
            if (event.origin !== API || event.source !== popup) return;
            const msg = event.data;
            if (!msg || msg.type !== "anaxi-auth") return;
            if (typeof msg.token !== "string" || !/^[a-f0-9]{64}$/.test(msg.token)
                || !Number.isFinite(msg.expiresAt) || msg.expiresAt <= Date.now()) {
                finish(new Error("Sign-in failed."));
                return;
            }
            session = { token: msg.token, expiresAt: msg.expiresAt };
            finish();
        };
        window.addEventListener("message", receive);
        timer = setTimeout(() => finish(new Error("Sign-in timed out.")), 180000);
        poll = setInterval(() => {
            if (popup.closed) finish(new Error("Sign-in canceled."));
        }, 500);
    });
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
    const body = JSON.stringify(data);
    if (new Blob([body]).size > MAX_BYTES) throw new Error("Save exceeds the 8 MiB preview limit.");
    return (await request("/v1/games/" + encodeURIComponent(gameId) + "/backups", {
        method: "POST", headers: { "Content-Type": "application/json", "X-Anaxi-Slot": slotId }, body
    })).json();
}

export async function downloadBackup(gameId, backupId) {
    const result = await request("/v1/games/" + encodeURIComponent(gameId) + "/backups/" + encodeURIComponent(backupId));
    return result.json();
}

export async function deleteBackup(gameId, backupId) {
    await request("/v1/games/" + encodeURIComponent(gameId) + "/backups/" + encodeURIComponent(backupId), { method: "DELETE" });
}
