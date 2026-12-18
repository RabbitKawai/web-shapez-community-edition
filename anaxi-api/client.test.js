import {test} from "node:test";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";

test("game account connection uses only trusted hub messages and polls after approval",async t=>{
    const hub="https://anaxi.anaxi.workers.dev", game="https://shapez-anaxi-preview.anaxi.workers.dev";
    const savedWindow=globalThis.window,savedLocation=globalThis.location;
    let receive,challenge,closed=false,posts=0,pollCount=0,approved=false;
    const popup={
        get closed(){return closed;},
        close(){closed=true;},
        location:{replace(url){assert.equal(url,hub+"/connect");queueMicrotask(()=>{
            receive({origin:"https://attacker.invalid",source:popup,data:{type:"anaxi-connect-ready"}});
            receive({origin:hub,source:{},data:{type:"anaxi-connect-ready"}});
            receive({origin:hub,source:popup,data:{type:"anaxi-connect-ready"}});
        });}},
        postMessage(message,target){posts++;assert.equal(target,hub);assert.equal(message.type,"anaxi-connect-request");assert.match(message.proofHash,/^[a-f0-9]{64}$/);challenge=message.proofHash;
            queueMicrotask(()=>{
                receive({origin:hub,source:popup,data:{type:"anaxi-connect-approved",proofHash:"bad"}});
                receive({origin:"https://attacker.invalid",source:popup,data:{type:"anaxi-connect-approved",proofHash:challenge}});
                approved=true;
                receive({origin:hub,source:popup,data:{type:"anaxi-connect-approved",proofHash:challenge}});
            });
        }
    };
    try{
        globalThis.location={origin:game};
        globalThis.window={open:()=>popup,addEventListener:(name,fn)=>{assert.equal(name,"message");receive=fn;},removeEventListener:(name,fn)=>{assert.equal(receive,fn);receive=null;}};
        t.mock.method(globalThis,"fetch",async(path,opts)=>{
            assert.equal(opts.credentials,"same-origin");
            if(path==="/api/auth/poll"){
                assert.ok(approved);pollCount++;
                const proof=JSON.parse(opts.body).proof;
                const hash=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(proof))).toString("hex");
                assert.equal(hash,challenge);
                return Response.json({expiresAt:Date.now()+100000,sessionTag:"a".repeat(32)});
            }
            assert.equal(path,"/api/auth/session");
            return Response.json({expiresAt:Date.now()+100000,sessionTag:"a".repeat(32),trackingEnabled:true,linked:true});
        });
        const code=readFileSync(new URL("../src/js/anaxi/client.js",import.meta.url),"utf8");
        const client=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
        await client.signIn();
        assert.equal(client.isSignedIn(),true);
        assert.equal(client.canTrackPlaytime(),true);
        assert.equal(posts,1);
        assert.equal(pollCount,1);
        assert.equal(closed,true);
        assert.equal(receive,null);
    }finally{globalThis.window=savedWindow;globalThis.location=savedLocation;}
});

test("storage quota conflict preserves the active login; session conflict invalidates it",async t=>{
    const saved=globalThis.location; globalThis.location={origin:"https://shapez-anaxi-preview.anaxi.workers.dev"};
    try{
        const code=readFileSync(new URL("../src/js/anaxi/client.js",import.meta.url),"utf8");
        const client=await import("data:text/javascript;base64,"+Buffer.from(code+"\n// quota test").toString("base64"));
        let status=409,error="backup_quota_exceeded";
        t.mock.method(globalThis,"fetch",async(path)=>{
            if(path==="/api/auth/session")return Response.json({expiresAt:Date.now()+100000,sessionTag:"a".repeat(32),trackingEnabled:true,linked:true});
            return Response.json({error},{status});
        });
        await client.restoreSession();
        await assert.rejects(client.uploadBackup("shapez-ce",crypto.randomUUID(),new Uint8Array([1])), /409/);
        assert.equal(client.isSignedIn(),true,"quota error must not sign the player out");
        assert.equal(client.canTrackPlaytime(),true);
        error="session_changed";
        await assert.rejects(client.listBackups("shapez-ce"),/409/);
        assert.equal(client.isSignedIn(),false);
        assert.equal(client.canTrackPlaytime(),false);
    }finally{globalThis.location=saved;}
});

test("late unauthorized response from old session does not erase a newer session",async t=>{
    const saved=globalThis.location; globalThis.location={origin:"https://shapez-anaxi-preview.anaxi.workers.dev"};
    try{
        const code=readFileSync(new URL("../src/js/anaxi/client.js",import.meta.url),"utf8");
        const client=await import("data:text/javascript;base64,"+Buffer.from(code+"\n// stale response test").toString("base64"));
        let tag="a".repeat(32),rejectOld;
        t.mock.method(globalThis,"fetch",async(path)=>{
            if(path==="/api/auth/session")return Response.json({expiresAt:Date.now()+100000,sessionTag:tag,trackingEnabled:true,linked:true});
            return new Promise(resolve=>{rejectOld=()=>resolve(Response.json({error:"sign_in_required"},{status:401}));});
        });
        await client.restoreSession();
        const old=client.listBackups("shapez-ce");
        tag="b".repeat(32);
        await client.restoreSession();
        rejectOld();
        await assert.rejects(old);
        assert.equal(client.isSignedIn(),true);
        assert.equal(client.canTrackPlaytime(),true);
    }finally{globalThis.location=saved;}
});
