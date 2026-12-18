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
