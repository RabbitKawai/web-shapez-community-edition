// Anaxi browser client. Session credentials live in a first-party HttpOnly cookie.
const API = "https://anaxi-api.anaxi.workers.dev";
export const HUB = "https://anaxi.anaxi.workers.dev";
const MAX_BYTES = 8 * 1024 * 1024;
const ORIGINS = new Set(["https://anaxi.anaxi.workers.dev", "https://shapez.anaxi.workers.dev", "https://shapez-anaxi-preview.anaxi.workers.dev"]);
let session = null;
let trackingEnabled = false;
let trackingGeneration = 0;
// A new generation invalidates all unsent playtime accumulated under an old
// session or consent setting, even if both changes happen between samples.
function updateSession(next, enabled = false) {
    const nextEnabled = Boolean(next && enabled);
    if (session?.tag !== next?.tag || trackingEnabled !== nextEnabled) trackingGeneration++;
    session = next;
    trackingEnabled = nextEnabled;
}
function updateTracking(enabled) {
    updateSession(session, enabled);
}
export const isAnaxiOrigin = () => ORIGINS.has(location.origin);
export const canTrackPlaytime = () => isSignedIn() && trackingEnabled;
export const getPlaytimeTrackingKey = () => canTrackPlaytime() ? trackingGeneration : null;
async function gateway(path, options = {}) {
    if (!isAnaxiOrigin()) throw new Error("Anaxi is unavailable on this origin.");
    return fetch("/api" + path, {
        ...options, credentials: "same-origin", cache: "no-store",
        signal: options.signal || AbortSignal.timeout(30000),
        headers: { ...options.headers, "X-Anaxi-Request": "1", ...(session?{"X-Anaxi-Session":session.tag}:{}) }
    });
}
export async function restoreSession() {
    if (!isAnaxiOrigin()) return false;
    const generation = trackingGeneration;
    const response = await gateway("/auth/session");
    if (generation !== trackingGeneration) return isSignedIn();
    if (response.status === 401) { updateSession(null); return false; }
    if (!response.ok) throw new Error("Anaxi API error (" + response.status + ").");
    const info = await response.json();
    if (generation !== trackingGeneration) return isSignedIn();
    if (!Number.isFinite(info.expiresAt) || info.expiresAt <= Date.now() || !/^[a-f0-9]{32}$/.test(info.sessionTag || "")) { updateSession(null); return false; }
    updateSession({ expiresAt: info.expiresAt, tag: info.sessionTag }, info.trackingEnabled === true);
    return true;
}

export function isSignedIn() {
    return session !== null && session.expiresAt > Date.now();
}

export async function signIn(signal) {
    if (isSignedIn()) return;
    if (location.origin !== HUB) return connectToHub(signal);
    return googleSignIn(signal);
}

async function googleSignIn(signal) {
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
            const response = await gateway("/auth/poll", {
                method: "POST",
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
            if (!msg || !Number.isFinite(msg.expiresAt) || msg.expiresAt <= Date.now()) {
                throw new Error("Sign-in failed.");
            }
            updateSession({ expiresAt: msg.expiresAt, tag: msg.sessionTag });
            if (!await restoreSession()) throw new Error("Anaxi session expired. Try again.");
            return;
        }
        throw new Error(signal && signal.aborted ? "Sign-in canceled." : "Sign-in timed out.");
    } finally {
        try { popup.close(); } catch (_) {}
    }
}

// The game opens the real hub and supplies only the SHA-256 challenge over a
// source- and origin-checked postMessage handshake. No proof or bearer in a URL.
async function connectToHub(signal) {
    const popup=window.open("about:blank","_blank","popup,width=520,height=680");
    if(!popup) throw new Error("Allow the Anaxi popup and try again.");
    const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
    const proof=hex(crypto.getRandomValues(new Uint8Array(32)));
    const proofHash=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(proof))));
    let approved=false, denied=false;
    const receive=event=>{
        if(event.origin!==HUB || event.source!==popup || !event.data) return;
        if(event.data.type==="anaxi-connect-ready") {
            popup.postMessage({type:"anaxi-connect-request",proofHash},HUB);
        } else if(event.data.type==="anaxi-connect-approved" && event.data.proofHash===proofHash) {
            approved=true;
        } else if(event.data.type==="anaxi-connect-denied" && event.data.proofHash===proofHash) {
            denied=true;
        }
    };
    window.addEventListener("message",receive);
    try {
        popup.location.replace(HUB+"/connect");
        const deadline=Date.now()+300000;
        while(!approved && !denied && Date.now()<deadline && !(signal && signal.aborted)) {
            if(popup.closed) throw new Error("Account connection window closed.");
            await new Promise(resolve=>setTimeout(resolve,250));
        }
        if(denied || (signal && signal.aborted)) throw new Error("Account connection canceled.");
        if(!approved) throw new Error("Anaxi account connection timed out.");
        // No network polling before the user approves in the trusted hub window.
        const claimDeadline=Math.min(deadline,Date.now()+15000);
        while(Date.now()<claimDeadline && !(signal && signal.aborted)) {
            const response=await gateway("/auth/poll",{method:"POST",
                signal:AbortSignal.timeout(10000),headers:{"Content-Type":"application/json"},
                body:JSON.stringify({proof})});
            if(response.status===202){await new Promise(resolve=>setTimeout(resolve,1000));continue;}
            if(!response.ok) throw new Error("Anaxi account connection failed ("+response.status+").");
            const msg=await response.json();
            if(!msg || !Number.isFinite(msg.expiresAt) || msg.expiresAt<=Date.now() ||
                !/^[a-f0-9]{32}$/.test(msg.sessionTag||"")) throw new Error("Invalid Anaxi session.");
            updateSession({expiresAt:msg.expiresAt,tag:msg.sessionTag});
            if(!await restoreSession()) throw new Error("Anaxi session expired. Try again.");
            if(signal && signal.aborted) { await signOut(); throw new Error("Account connection canceled."); }
            return;
        }
        throw new Error(signal && signal.aborted?"Account connection canceled.":"Anaxi account connection timed out.");
    } finally {
        window.removeEventListener("message",receive);
        try{popup.close();}catch(_){}
    }
}

export async function authorizeGameConnection(origin, proofHash) {
    if(location.origin!==HUB) throw new Error("Use the Anaxi hub to connect a game.");
    return (await request("/auth/link",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({origin,proofHash})})).json();
}

async function errorCode(response) {
    try { return (await response.json()).error; } catch (_) { return null; }
}
async function request(path, options = {}) {
    if (!isSignedIn()) throw new Error("Sign in to Anaxi first.");
    const tag = session.tag;
    const response = await gateway(path, options);
    if (session?.tag !== tag) throw new Error("Anaxi session changed. Try again.");
    if (!response.ok) {
        const code = await errorCode(response);
        // A storage quota or duplicate link conflict is not an authentication error.
        if (session?.tag === tag && (response.status === 401 || (response.status === 409 && code === "session_changed")))
            updateSession(null);
        if (code === "backup_quota_exceeded") throw new Error("Cloud backup limit reached (409). Remove an old backup before retrying.");
        throw new Error("Anaxi API error (" + response.status + ").");
    }
    return response;
}

export async function signOut() {
    try {
        const response = await gateway("/auth/logout", { method: "POST" });
        if (!response.ok && response.status!==401) throw new Error("Sign-out failed (" + response.status + ").");
    } finally {
        updateSession(null);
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

export async function getPlaytime() {
    const result = await (await request("/v1/playtime")).json();
    updateTracking(result.enabled === true);
    return result;
}
export async function setPlaytimeEnabled(enabled) {
    const result = await (await request("/v1/playtime/preference", {
        method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({enabled})
    })).json();
    updateTracking(result.enabled === true);
    return result;
}
export async function clearPlaytime() {
    const result=await (await request("/v1/playtime",{method:"DELETE"})).json();
    updateTracking(false);
    return result;
}
export async function reportPlaytime(gameId, seconds, reportId) {
    if (!canTrackPlaytime()) return;
    const tag = session.tag, generation = trackingGeneration;
    const response=await gateway("/v1/games/"+encodeURIComponent(gameId)+"/playtime", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({seconds,reportId}), keepalive:true
    });
    if(!response.ok) {
        const code = await errorCode(response);
        if(session?.tag===tag && (response.status===401 || (response.status===409 && code==="session_changed"))) updateSession(null);
        else if(generation===trackingGeneration && response.status===403) updateTracking(false);
        throw new Error("Playtime report failed ("+response.status+").");
    }
}
