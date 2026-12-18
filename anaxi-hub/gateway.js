// First-party session gateway, shared by the hub and games. OAuth bearer tokens never
// leave the gateway in a response body. The upstream Worker is reached via a service binding.
const HOSTS = new Set(["https://anaxi.anaxi.workers.dev", "https://shapez.anaxi.workers.dev", "https://shapez-anaxi-preview.anaxi.workers.dev"]);
const COOKIE = "__Host-anaxi-session";
const TOKEN = /^[a-f0-9]{64}$/;
const PRIVATE = {"Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer"};
function json(body, status=200, headers={}) {
    return new Response(JSON.stringify(body), {status, headers:{...PRIVATE,"Content-Type":"application/json; charset=utf-8",...headers}});
}
const clearCookie = COOKIE+"=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0";
function setCookie(token, expiresAt) {
    const seconds = Math.min(7*24*60*60, Math.max(0, Math.floor((expiresAt-Date.now())/1000)));
    return COOKIE+"="+token+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+seconds;
}
function readToken(request) {
    const cookies = (request.headers.get("Cookie") || "").split(";").map(v=>v.trim()).filter(v=>v.startsWith(COOKIE+"="));
    if (cookies.length!==1) return null;
    const token=cookies[0].slice(COOKIE.length+1);
    return TOKEN.test(token)?token:null;
}
async function sessionTag(token) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
    return Array.from(bytes.slice(0,16), v=>v.toString(16).padStart(2,"0")).join("");
}
function permitted(path, method) {
    if(path==="/auth/poll" || path==="/auth/link" || path==="/auth/logout" || path==="/v1/playtime/preference") return method==="POST";
    if(path==="/auth/session") return method==="GET";
    if(path==="/v1/playtime") return method==="GET" || method==="DELETE";
    if(/^\/v1\/games\/[a-z0-9-]+\/playtime$/.test(path)) return method==="POST";
    if(/^\/v1\/games\/[a-z0-9-]+\/backups$/.test(path)) return method==="GET" || method==="POST";
    if(/^\/v1\/games\/[a-z0-9-]+\/backups\/[a-f0-9-]+$/.test(path)) return method==="GET" || method==="DELETE";
    return false;
}
export async function proxy(request, env) {
    const url=new URL(request.url), origin=url.origin, path=url.pathname.slice(4);
    if (!HOSTS.has(origin) || !permitted(path,request.method) || url.search || (path==="/auth/link" && origin!=="https://anaxi.anaxi.workers.dev")) return json({error:"route_not_allowed"},404);
    // Mandatory non-simple header prevents cross-origin form/CSRF requests even in browsers
    // that do not implement Fetch Metadata. Never grant CORS from this gateway.
    if(request.headers.get("X-Anaxi-Request")!=="1" ||
        (request.headers.has("Origin") && request.headers.get("Origin")!==origin) ||
        (request.method!=="GET" && request.headers.get("Origin")!==origin) ||
        (request.headers.has("Sec-Fetch-Site") && request.headers.get("Sec-Fetch-Site")!=="same-origin"))
        return json({error:"request_origin_not_allowed"},403);
    const token=readToken(request);
    const isPoll=path==="/auth/poll";
    if (!isPoll && !token) return json({error:"sign_in_required"},401,{"Set-Cookie":clearCookie});
    const tag=token?await sessionTag(token):null;
    if(!isPoll && path!=="/auth/session" && request.headers.get("X-Anaxi-Session")!==tag)
        return json({error:"session_changed"},409);
    const headers=new Headers({Origin:origin});
    for(const name of ["Content-Type","X-Anaxi-Slot"]) if(request.headers.has(name)) headers.set(name,request.headers.get(name));
    if(token && !isPoll) headers.set("Authorization","Bearer "+token);
    const init={method:request.method,headers,redirect:"manual"};
    if(request.body) { init.body=request.body; init.duplex="half"; }
    let result;
    try {
        result=await env.API.fetch(new Request("https://anaxi-api.anaxi.workers.dev"+path,init));
    } catch (_) {
        return json({error:"api_unavailable"},502,path==="/auth/logout"?{"Set-Cookie":clearCookie}:{});
    }
    if(isPoll && result.status===200) {
        const payload=await result.json();
        if(!TOKEN.test(payload?.token || "") || !Number.isFinite(payload.expiresAt) || payload.expiresAt<=Date.now())
            return json({error:"invalid_session_response"},502);
        return json({expiresAt:payload.expiresAt,sessionTag:await sessionTag(payload.token)},200,{"Set-Cookie":setCookie(payload.token,payload.expiresAt)});
    }
    if(path==="/auth/session" && result.ok) return json({...(await result.json()),sessionTag:tag});
    const outHeaders=new Headers(PRIVATE);
    if(result.headers.has("Content-Type")) outHeaders.set("Content-Type",result.headers.get("Content-Type"));
    if(result.status===401 || path==="/auth/logout") outHeaders.set("Set-Cookie",clearCookie);
    return new Response(result.body,{status:result.status,headers:outHeaders});
}

export default {async fetch(request,env) {
    const path=new URL(request.url).pathname;
    if(path.startsWith("/api/")) return proxy(request,env);
    if(env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Anaxi game preview is being prepared.",{headers:PRIVATE});
}};
