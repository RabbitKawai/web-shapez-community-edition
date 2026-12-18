import { test } from "node:test";
import assert from "node:assert/strict";
import { D1 } from "./test_d1.js";
import worker from "./worker.js";
import { proxy } from "./gateway.js";


const origin = "https://shapez.anaxi.workers.dev";
const hub = "https://anaxi.anaxi.workers.dev";
const base = "https://anaxi-api.anaxi.workers.dev";
const route = "/v1/games/shapez-ce/backups";
const hex = arr => Array.from(arr, x => x.toString(16).padStart(2,"0")).join("");
const nonce = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const sha = async s => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));

test("OAuth handoff, authorization and immutable D1 backups", async t => {
    const DB = new D1();
    const env = { DB, GOOGLE_CLIENT_ID: "test-id", GOOGLE_CLIENT_SECRET: "test-secret" };
    const request = (path, opts = {}) => worker.fetch(new Request(base + path, opts), env);
    const post = (path, body, headers = {}) => request(path, {
        method: "POST", headers: { Origin: origin, "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body)
    });
    let googleSubject = "account-one";
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (url === "https://oauth2.googleapis.com/token") {
            assert.equal(options.body.get("redirect_uri"), base + "/auth/callback");
            assert.equal(options.body.get("code_verifier").length, 64);
            return Response.json({ access_token: "mock-google-access" });
        }
        assert.equal(url, "https://openidconnect.googleapis.com/v1/userinfo");
        assert.equal(options.headers.Authorization, "Bearer mock-google-access");
        return Response.json({ sub: googleSubject });
    });
    const signIn = async (subject) => {
        googleSubject = subject;
        const proof = nonce(), proofHash = await sha(proof);
        const start = await request("/auth/start?origin=" + encodeURIComponent(origin) + "&proof=" + proofHash);
        assert.equal(start.status, 302);
        const loc = new URL(start.headers.get("Location")), state = loc.searchParams.get("state");
        assert.equal(loc.origin, "https://accounts.google.com");
        assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
        const cookie = start.headers.get("Set-Cookie").split(";")[0];
        assert.equal((await post("/auth/poll", { proof })).status, 202);
        assert.equal((await request("/auth/callback?state=" + state + "&code=mock", { headers: { Cookie: "wrong" } })).status, 400);
        const done = await request("/auth/callback?state=" + state + "&code=mock", { headers: { Cookie: cookie } });
        assert.equal(done.status, 200);
        assert.match(await done.text(), /Sign-in complete/);
        assert.equal((await post("/auth/poll", { proof }, { Origin: hub })).status, 202);
        assert.equal((await post("/auth/poll", { proof: nonce() })).status, 202);
        const claimed = await post("/auth/poll", { proof });
        assert.equal(claimed.status, 200);
        const session = await claimed.json();
        assert.match(session.token, /^[a-f0-9]{64}$/);
        assert.equal((await post("/auth/poll", { proof })).status, 202);
        assert.equal((await request("/auth/callback?state=" + state + "&code=mock", { headers: { Cookie: cookie } })).status, 400);
        return session.token;
    };
    assert.equal((await request("/health")).status, 200);
    assert.equal((await request(route, { headers: { Origin: "https://invalid.example" } })).status, 403);
    assert.equal((await request(route, { headers: { Origin: origin } })).status, 401);
    assert.equal((await request("/auth/start?origin="+encodeURIComponent(origin))).status, 400);
    const cancelProof = nonce();
    const cancelStart = await request("/auth/start?origin="+encodeURIComponent(origin)+"&proof="+await sha(cancelProof));
    const cancelState = new URL(cancelStart.headers.get("Location")).searchParams.get("state");
    const canceled = await request("/auth/callback?state="+cancelState+"&error=access_denied", {headers:{Cookie:cancelStart.headers.get("Set-Cookie").split(";")[0]}});
    assert.equal(canceled.status, 200);
    assert.equal((await post("/auth/poll", {proof:cancelProof})).status, 400);
    const first = await signIn("account-one"), second = await signIn("account-two");
    const auth = token => ({ Origin: origin, Authorization: "Bearer " + token });
    const play = "/v1/games/shapez-ce/playtime";
    const reportId=crypto.randomUUID();
    assert.deepEqual(await (await request("/v1/playtime",{headers:auth(first)})).json(),{enabled:false,games:[]});
    assert.equal((await post(play,{seconds:60,reportId},auth(first))).status,403);
    assert.equal((await post("/v1/playtime/preference",{enabled:true},auth(first))).status,200);
    assert.equal((await post(play,{seconds:61,reportId},auth(first))).status,400);
    assert.equal((await post(play,{seconds:60,reportId},{...auth(first),Origin:hub})).status,403);
    assert.equal((await post(play,{seconds:60,reportId},auth(first))).status,200);
    assert.equal((await post(play,{seconds:60,reportId},auth(first))).status,200);
    assert.equal((await (await request("/v1/playtime",{headers:auth(first)})).json()).games[0].seconds,60);
    DB.db.prepare("UPDATE playtime_totals SET last_report_ms=?").run(Date.now()-30000);
    assert.equal((await post(play,{seconds:60,reportId:crypto.randomUUID()},auth(first))).status,200);
    assert.equal((await (await request("/v1/playtime",{headers:auth(first)})).json()).games[0].seconds,90);
    assert.equal((await (await request("/v1/playtime",{headers:auth(second)})).json()).games.length,0);
    assert.equal((await post("/v1/playtime/preference",{enabled:false},auth(first))).status,200);
    assert.equal((await post(play,{seconds:60,reportId:crypto.randomUUID()},auth(first))).status,403);
    assert.equal((await (await request("/v1/playtime",{headers:auth(first)})).json()).games[0].seconds,90);
    assert.deepEqual(await (await request("/v1/playtime",{method:"DELETE",headers:auth(first)})).json(),{enabled:false,games:[]});

    const gatewayEnv={API:{fetch:req=>worker.fetch(req,env)}};
    const gw=(p,opts={})=>proxy(new Request(hub+"/api"+p,opts),gatewayEnv);
    const header={"X-Anaxi-Request":"1",Origin:hub};
    assert.equal((await gw("/auth/session")).status,403);
    assert.equal((await gw("/auth/session",{headers:header})).status,401);
    const proof=nonce(), proofHash=await sha(proof);
    googleSubject="gateway-account";
    const start=await request("/auth/start?origin="+encodeURIComponent(hub)+"&proof="+proofHash);
    const gs=new URL(start.headers.get("Location")).searchParams.get("state");
    const complete=await request("/auth/callback?state="+gs+"&code=mock",{headers:{Cookie:start.headers.get("Set-Cookie").split(";")[0]}});
    assert.equal(complete.status,200);
    const poll=await gw("/auth/poll",{method:"POST",headers:{...header,"Content-Type":"application/json"},body:JSON.stringify({proof})});
    assert.equal(poll.status,200);
    const sessionCookie=poll.headers.get("Set-Cookie");
    assert.match(sessionCookie,/HttpOnly; SameSite=Strict; Max-Age=/);
    assert.match(sessionCookie,/Secure/);
    const info=await poll.json();
    assert.equal(info.token,undefined);
    assert.ok(info.sessionTag);
    const cookie=sessionCookie.split(";")[0];
    const restored=await gw("/auth/session",{headers:{...header,Cookie:cookie}});
    assert.equal(restored.status,200);
    assert.equal((await restored.json()).sessionTag,info.sessionTag);
    assert.equal((await gw("/v1/playtime",{headers:{...header,Cookie:cookie,"X-Anaxi-Session":"wrong"}})).status,409);
    assert.equal((await gw("/v1/playtime",{headers:{...header,Cookie:cookie,"X-Anaxi-Session":info.sessionTag}})).status,200);
    assert.equal((await gw("/v1/playtime",{method:"DELETE",headers:{...header,Origin:"https://invalid.example",Cookie:cookie,"X-Anaxi-Session":info.sessionTag}})).status,403);

    const preview="https://shapez-anaxi-preview.anaxi.workers.dev";
    const gameGW=(p,opts={})=>proxy(new Request(preview+"/api"+p,opts),gatewayEnv);
    const gameHeader={"X-Anaxi-Request":"1",Origin:preview};
    const hubAuth={...header,Cookie:cookie,"X-Anaxi-Session":info.sessionTag};
    const jpost=(gw,p,headers,body)=>gw(p,{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify(body)});
    const beginLink=async()=>{
        const secret=nonce(), proofHash=await sha(secret);
        assert.equal((await jpost(gameGW,"/auth/poll",gameHeader,{proof:secret})).status,202);
        const linked=await jpost(gw,"/auth/link",hubAuth,{origin:preview,proofHash});
        assert.equal(linked.status,201);
        assert.equal((await jpost(gw,"/auth/link",hubAuth,{origin:preview,proofHash})).status,409);
        assert.equal((await jpost(gw,"/auth/poll",header,{proof:secret})).status,202);
        const claim=await jpost(gameGW,"/auth/poll",gameHeader,{proof:secret});
        assert.equal(claim.status,200);
        const msg=await claim.json();
        assert.equal(msg.token,undefined);
        assert.equal(msg.expiresAt,info.expiresAt);
        assert.equal((await jpost(gameGW,"/auth/poll",gameHeader,{proof:secret})).status,202);
        return {cookie:claim.headers.get("Set-Cookie").split(";")[0],tag:msg.sessionTag};
    };
    assert.equal((await jpost(gw,"/auth/link",hubAuth,{origin:"https://invalid.example",proofHash:await sha(nonce())})).status,400);
    const gameSession=await beginLink();
    const gameAuth={...gameHeader,Cookie:gameSession.cookie,"X-Anaxi-Session":gameSession.tag};
    const gameRestored=await gameGW("/auth/session",{headers:gameAuth});
    assert.equal(gameRestored.status,200);
    assert.equal((await gameRestored.json()).linked,true);
    assert.equal((await gw("/auth/session",{headers:{...header,Cookie:gameSession.cookie}})).status,401);
    assert.equal((await jpost(gameGW,"/auth/link",gameAuth,{origin:preview,proofHash:await sha(nonce())})).status,404);
    const gameBytes=new Uint8Array(524288+7);
    for(let i=0;i<gameBytes.length;i++)gameBytes[i]=i%251;
    const putLinked=await gameGW(route,{method:"POST",headers:{...gameAuth,"Content-Type":"application/x-msgpack","X-Anaxi-Slot":crypto.randomUUID()},body:gameBytes});
    assert.equal(putLinked.status,201);
    const linkedBackup=await putLinked.json();
    const hubList=await gw(route,{headers:hubAuth});
    assert.equal((await hubList.json())[0].id,linkedBackup.id);
    assert.deepEqual(new Uint8Array(await (await gameGW(route+"/"+linkedBackup.id,{headers:gameAuth})).arrayBuffer()),gameBytes);
    assert.equal((await request(route+"/"+linkedBackup.id,{headers:auth(second)})).status,404);
    assert.equal((await jpost(gw,"/v1/playtime/preference",hubAuth,{enabled:true})).status,200);
    assert.equal((await jpost(gameGW,play,gameAuth,{seconds:60,reportId:crypto.randomUUID()})).status,200);
    const playInfo=await (await gw("/v1/playtime",{headers:hubAuth})).json();
    assert.equal(playInfo.games[0].seconds,60);
    assert.equal((await gameGW("/auth/logout",{method:"POST",headers:gameAuth})).status,204);
    assert.equal((await gameGW("/auth/session",{headers:gameAuth})).status,401);
    assert.equal((await gw("/auth/session",{headers:hubAuth})).status,200);
    const secondGameSession=await beginLink();
    const secondGameAuth={...gameHeader,Cookie:secondGameSession.cookie,"X-Anaxi-Session":secondGameSession.tag};
    const replacementGameSession=await beginLink();
    const replacementGameAuth={...gameHeader,Cookie:replacementGameSession.cookie,"X-Anaxi-Session":replacementGameSession.tag};
    assert.equal((await gameGW("/auth/session",{headers:secondGameAuth})).status,401);
    assert.equal((await gameGW("/auth/session",{headers:replacementGameAuth})).status,200);
    // Root logout revokes both connected sessions and pending game handoffs.
    const pendingSecret=nonce();
    assert.equal((await jpost(gw,"/auth/link",hubAuth,{origin:preview,proofHash:await sha(pendingSecret)})).status,201);
    const logout=await gw("/auth/logout",{method:"POST",headers:{...header,Cookie:cookie,"X-Anaxi-Session":info.sessionTag}});
    assert.equal(logout.status,204);
    assert.match(logout.headers.get("Set-Cookie"),/Max-Age=0/);
    assert.equal((await gw("/auth/session",{headers:{...header,Cookie:cookie}})).status,401);

    assert.equal((await gameGW("/auth/session",{headers:secondGameAuth})).status,401);
    assert.equal((await gameGW(route,{headers:secondGameAuth})).status,401);
    assert.equal((await gameGW("/auth/session",{headers:replacementGameAuth})).status,401);
    assert.equal((await jpost(gameGW,"/auth/poll",gameHeader,{proof:pendingSecret})).status,202);

    const slot = crypto.randomUUID();
    const payload = new Uint8Array(1024 * 1024 + 3);
    for (let i = 0; i < payload.length; i++) payload[i] = i % 251;
    const put = await request(route, { method: "POST", headers: { ...auth(first), "X-Anaxi-Slot": slot,
        "Content-Type": "application/x-msgpack" }, body: payload });
    assert.equal(put.status, 201);
    const item = await put.json();
    assert.equal(item.sizeBytes, payload.length);
    const remote = route + "/" + item.id;
    const get = await request(remote, { headers: auth(first) });
    assert.equal(get.status, 200);
    assert.equal(get.headers.get("Content-Type"), "application/x-msgpack");
    assert.deepEqual(new Uint8Array(await get.arrayBuffer()), payload);
    assert.equal((await request(remote, { headers: auth(second) })).status, 404);
    assert.equal((await request(remote, { method: "DELETE", headers: auth(second) })).status, 404);
    assert.equal((await (await request(route, { headers: auth(first) })).json()).length, 1);
    assert.equal((await (await request(route, { headers: auth(second) })).json()).length, 0);
    const legacyData = { version: 1010, dump: { entities: [] } };
    const legacy = await post(route, legacyData, { ...auth(first), "X-Anaxi-Slot":slot });
    assert.equal(legacy.status, 201);
    assert.deepEqual(await (await request(route + "/" + (await legacy.json()).id, { headers: auth(first) })).json(), legacyData);
    const huge = await request(route, { method: "POST", headers: { ...auth(first), "X-Anaxi-Slot":slot,
        "Content-Type":"application/x-msgpack" }, body: new Uint8Array(8*1024*1024+1) });
    assert.equal(huge.status, 413);
    DB.db.prepare("UPDATE backup_chunks SET payload = zeroblob(length(payload)) WHERE backup_id = ? AND chunk_index = 0").run(item.id);
    assert.equal((await request(remote, { headers: auth(first) })).status, 500);
    assert.equal((await request(remote, { method: "DELETE", headers: auth(first) })).status, 204);
    assert.equal(DB.db.prepare("SELECT count(*) AS n FROM backup_chunks WHERE backup_id=?").get(item.id).n, 0);
    assert.equal((await request("/auth/logout", { method:"POST", headers:auth(first) })).status, 204);
    assert.equal((await request(route, { headers:auth(first) })).status, 401);
    DB.db.close();
});


test("expired hub sessions reject linked saves, playtime and pending handoffs", async () => {
    const DB = new D1();
    try {
        const user=crypto.randomUUID(), root=nonce(), child=nonce(), pending=nonce();
        const rootHash=await sha(root), childHash=await sha(child);
        const preview="https://shapez-anaxi-preview.anaxi.workers.dev";
        DB.db.prepare("INSERT INTO accounts VALUES (?,?,?)").run(user,"test-expired-hub",Date.now());
        DB.db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(rootHash,user,Date.now()+60000);
        DB.db.prepare("INSERT INTO linked_sessions VALUES (?,?,?)").run(childHash,rootHash,preview);
        DB.db.prepare("INSERT INTO link_handoffs VALUES (?,?,?,?)").run(await sha(pending),rootHash,preview,Date.now()+60000);
        const env={API:{fetch:req=>worker.fetch(req,{DB})}};
        const tokenHeaders={"X-Anaxi-Request":"1",Origin:preview,Cookie:"__Host-anaxi-session="+child,"X-Anaxi-Session":childHash.slice(0,32)};
        const game=(p,options={})=>proxy(new Request(preview+"/api"+p,{...options,headers:{...tokenHeaders,...options.headers}}),env);
        assert.equal((await game("/auth/session")).status,200);
        DB.db.prepare("UPDATE sessions SET expires_at=? WHERE token_hash=?").run(Date.now()-1,rootHash);
        const expired=await game("/auth/session");
        assert.equal(expired.status,401);
        assert.match(expired.headers.get("Set-Cookie"),/Max-Age=0/);
        assert.equal((await game(route)).status,401);
        assert.equal((await game(route,{method:"POST",headers:{"Content-Type":"application/x-msgpack","X-Anaxi-Slot":crypto.randomUUID()},body:new Uint8Array([1,2,3])})).status,401);
        assert.equal((await game("/v1/games/shapez-ce/playtime",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({seconds:20,reportId:crypto.randomUUID()})})).status,401);
        const claim=await game("/auth/poll",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({proof:pending})});
        assert.equal(claim.status,401);
        assert.equal(DB.db.prepare("SELECT COUNT(*) AS n FROM backups").get().n,0);
        assert.equal(DB.db.prepare("SELECT COUNT(*) AS n FROM playtime_totals").get().n,0);
    } finally { DB.db.close(); }
});
