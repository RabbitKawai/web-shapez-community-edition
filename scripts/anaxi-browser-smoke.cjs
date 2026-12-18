// End-to-end cloud-save test against the built game and real Anaxi API/gateway
// in isolated SQLite. Every production-host request is intercepted; no Google
// account, production database, real credentials or cloud writes are involved.
const { chromium } = require(process.env.RUNNER_TEMP + "/web-smoke/node_modules/playwright");
const assert = require("node:assert/strict");
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const origin = "https://shapez-anaxi-preview.anaxi.workers.dev";
const local = "http://127.0.0.1:8080/shapez";
const timeout = 120000;
const hash = token => createHash("sha256").update(token).digest("hex");

async function startGame(page, selector) {
    const started = page.waitForEvent("console", {predicate:m=>m.text().includes("GAME STARTED"),timeout});
    await page.locator(selector).first().click({timeout});
    await started;
    await page.locator("#state_InGameState canvas").first().waitFor({state:"visible",timeout});
}
async function returnToMenu(page) {
    await page.keyboard.press("Escape");
    await page.locator("#ingame_HUD_SettingsMenu.visible button.menu").click({timeout});
    await page.locator(".continueButton").first().waitFor({state:"visible",timeout});
}
async function cloudDialog(page) {
    await page.getByRole("button",{name:/Anaxi Cloud Save/i}).click({timeout});
    const dialog=page.locator("dialog");
    await dialog.getByRole("button",{name:"Sign out",exact:true}).waitFor({state:"visible",timeout});
    return dialog;
}
async function saveHashes(page) {
    return page.evaluate(async()=>{
        const db=await new Promise((resolve,reject)=>{
            const request=indexedDB.open("shapez-ce-web",1);
            request.onsuccess=()=>resolve(request.result);
            request.onerror=()=>reject(request.error);
        });
        try{
            const files=await new Promise((resolve,reject)=>{
                const tx=db.transaction("files","readonly"), result=[];
                const cursor=tx.objectStore("files").openCursor();
                cursor.onsuccess=()=>{
                    const item=cursor.result;
                    if(!item)return;
                    const name=JSON.parse(item.key)[2];
                    if(/^savegame-.*\.bin$/.test(name))result.push([name,item.value]);
                    item.continue();
                };
                tx.oncomplete=()=>resolve(result);
                tx.onerror=()=>reject(tx.error);
                tx.onabort=()=>reject(tx.error);
            });
            const pairs=await Promise.all(files.map(async([name,value])=>[name,
                Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",value)),x=>x.toString(16).padStart(2,"0")).join("")]));
            return Object.fromEntries(pairs);
        }finally{db.close();}
    });
}

(async()=>{
    const {D1}=await import("../anaxi-api/test_d1.js");
    const {default:worker}=await import("../anaxi-api/worker.js");
    const {proxy}=await import("../anaxi-api/gateway.js");
    const DB=new D1();
    const env={API:{fetch:request=>worker.fetch(request,{DB})}};
    const account=randomUUID(), errors=[];
    DB.db.prepare("INSERT INTO accounts VALUES (?,?,?)").run(account,"isolated-browser-test",Date.now());
    const browser=await chromium.launch({headless:true});
    let shuttingDown=false;
    async function device(){
        const ctx=await browser.newContext({locale:"en-US",viewport:{width:1280,height:720},serviceWorkers:"block"});
        const root=randomBytes(32).toString("hex"), token=randomBytes(32).toString("hex");
        const expires=Date.now()+600000;
        DB.db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(hash(root),account,expires);
        DB.db.prepare("INSERT INTO linked_sessions VALUES (?,?,?)").run(hash(token),hash(root),origin);
        await ctx.addCookies([{name:"__Host-anaxi-session",value:token,url:origin+"/",httpOnly:true,secure:true,sameSite:"Strict",expires:expires/1000}]);
        let closing=false;
        const inFlight=new Set();
        const handle=async route=>{
            const req=route.request(), url=new URL(req.url());
            // All traffic goes to the build or in-memory API. Do not fall through.
            if(url.origin!==origin){await route.abort();return;}
            if(url.pathname.startsWith("/api/")){
                const headers=await req.allHeaders();
                const init={method:req.method(),headers};
                if(!["GET","HEAD"].includes(req.method()) && req.postDataBuffer())init.body=req.postDataBuffer();
                const response=await proxy(new Request(req.url(),init),env);
                await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
                return;
            }
            const pathname=url.pathname.startsWith("/shapez/")?url.pathname.slice("/shapez".length):url.pathname;
            // Serve the build from loopback without allowing the HTTPS request
            // to reach the real preview. route.fetch URL overrides are restricted
            // to the same protocol, so Node performs the local HTTP read instead.
            const response=await fetch(local+pathname+url.search);
            await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
        };
        // The browser can cancel a streaming audio request while closing. Do
        // not remove interception while the page is live; wait for started
        // handlers and suppress only expected teardown-related rejections.
        await ctx.route("**/*",async route=>{
            const task=handle(route);
            inFlight.add(task);
            try{await task;}catch(error){
                if(!(closing||shuttingDown))throw error;
            }finally{inFlight.delete(task);}
        });
        const page=await ctx.newPage();
        page.on("pageerror",e=>errors.push(String(e)));
        await page.goto(origin+"/");
        await page.locator(".playButton").waitFor({state:"visible",timeout});
        return {page,rootHash:hash(root),async close(){
            closing=true;
            await ctx.close();
            await Promise.allSettled([...inFlight]);
        }};
    }
    try {
        const first=await device();
        await startGame(first.page,".playButton");
        await returnToMenu(first.page);
        const original=await saveHashes(first.page);
        assert.equal(Object.keys(original).length,1);
        let dialog=await cloudDialog(first.page);
        await dialog.getByRole("button",{name:"Create cloud backup",exact:true}).click({timeout});
        await dialog.getByText("Cloud backup created.",{exact:true}).waitFor({state:"visible",timeout});
        assert.equal(DB.db.prepare("SELECT COUNT(*) n FROM backups WHERE user_id=?").get(account).n,1);
        assert.deepEqual(await saveHashes(first.page),original,"upload must not change the source save");
        await first.close();

        const second=await device(); // Different browser storage and linked session, same account.
        assert.deepEqual(await saveHashes(second.page),{});
        dialog=await cloudDialog(second.page);
        await dialog.getByRole("button",{name:"Restore as new local save",exact:true}).click({timeout});
        await dialog.getByText("Restored to a new local slot.",{exact:true}).waitFor({state:"visible",timeout});
        const restored=await saveHashes(second.page);
        assert.equal(Object.keys(restored).length,1);
        assert.notEqual(Object.keys(restored)[0],Object.keys(original)[0],"restore must create a new slot");
        await dialog.getByRole("button",{name:"Close",exact:true}).click();
        await second.page.reload();
        await second.page.locator(".continueButton").first().waitFor({state:"visible",timeout});
        assert.deepEqual(await saveHashes(second.page),restored);
        await startGame(second.page,".continueButton");
        await returnToMenu(second.page);
        console.log("PASS: real save uploaded and restored on a separate browser, then resumed after reload");

        // An expired linked session must not upload new backups. The user may
        // reopen the cloud menu to reconnect; local saves remain untouched.
        const beforeExpiry=await saveHashes(second.page);
        dialog=await cloudDialog(second.page);
        DB.db.prepare("UPDATE sessions SET expires_at=? WHERE token_hash=?").run(Date.now()-1,second.rootHash);
        await dialog.getByRole("button",{name:"Create cloud backup",exact:true}).click({timeout});
        await dialog.getByText(/Anaxi API error \(401\)/).waitFor({state:"visible",timeout});
        await dialog.getByRole("button",{name:"Connect Anaxi account",exact:true}).waitFor({state:"visible",timeout});
        assert.equal(DB.db.prepare("SELECT COUNT(*) n FROM backups WHERE user_id=?").get(account).n,1);
        assert.deepEqual(await saveHashes(second.page),beforeExpiry);
        await dialog.getByRole("button",{name:"Close",exact:true}).click();
        await second.page.reload();
        await second.page.getByRole("button",{name:/Anaxi Cloud Save/i}).click({timeout});
        await second.page.locator("dialog").getByRole("button",{name:"Connect Anaxi account",exact:true}).waitFor({state:"visible",timeout});
        assert.deepEqual(errors,[]);
        console.log("PASS: expired hub session blocks cloud writes, preserves local saves, and offers reconnection");
        await second.close();
    } finally {
        shuttingDown=true;
        await browser.close();
        DB.db.close();
    }
})().catch(error=>{console.error(error);process.exitCode=1;});
