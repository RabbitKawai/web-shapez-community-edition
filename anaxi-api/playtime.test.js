import {test} from "node:test";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
test("playtime ignores hidden and paused intervals, flushes on leave and respects opt-in",async t=>{
    let now=0,tick,active=true,loggedIn=true,reports=[];
    const handlers=new Map();
    const originalPerformance=globalThis.performance;
    const originalDocument=globalThis.document,originalWindow=globalThis.window;
    const originalApi=globalThis.__testApi;
    try {
        Object.defineProperty(globalThis,"performance",{value:{now:()=>now},configurable:true});
        globalThis.document={visibilityState:"visible",addEventListener:(k,v)=>handlers.set(k,v),removeEventListener:k=>handlers.delete(k)};
        globalThis.window={addEventListener:(k,v)=>handlers.set(k,v),removeEventListener:k=>handlers.delete(k)};
        t.mock.method(globalThis,"setInterval",fn=>{tick=fn;return 1});
        t.mock.method(globalThis,"clearInterval",()=>{tick=null});
        globalThis.__testApi={isAnaxiOrigin:()=>true,canTrackPlaytime:()=>loggedIn,getPlaytimeTrackingKey:()=>loggedIn?1:null,restoreSession:async()=>true,reportPlaytime:async(game,s,id)=>reports.push({game,s,id})};
        const code=readFileSync(new URL("../src/js/anaxi/playtime.js",import.meta.url),"utf8").replace('import * as api from "./client";','const api=globalThis.__testApi;');
        const {startPlaytime}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
        const flush=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve()};
        const step=async n=>{for(let i=0;i<n;i++){now+=1000;tick();await flush()}};
        let stop=startPlaytime("shapez-ce",()=>active);await flush();
        await step(31);
        document.visibilityState="hidden";handlers.get("visibilitychange")();await flush();
        assert.equal(reports.reduce((s,x)=>s+x.s,0),30);
        await step(120);assert.equal(reports.length,1);
        document.visibilityState="visible";handlers.get("visibilitychange")();
        await step(21);active=false;await step(120);active=true;await step(41);
        assert.equal(reports.reduce((s,x)=>s+x.s,0),90);
        await step(11);stop();await flush();assert.equal(reports.reduce((s,x)=>s+x.s,0),101);
        assert.equal(handlers.size,0);
        loggedIn=false;stop=startPlaytime("shapez-ce",()=>true);await flush();assert.equal(tick,null);stop();
    }finally{
        Object.defineProperty(globalThis,"performance",{value:originalPerformance,configurable:true});
        globalThis.document=originalDocument;globalThis.window=originalWindow;globalThis.__testApi=originalApi;
    }
});

test("unreported seconds never cross a session or consent change",async t=>{
    let now=0,tick,trackingKey=1,reports=[];
    const saved={performance:globalThis.performance,document:globalThis.document,window:globalThis.window,api:globalThis.__testApi};
    try{
        Object.defineProperty(globalThis,"performance",{value:{now:()=>now},configurable:true});
        globalThis.document={visibilityState:"visible",addEventListener(){},removeEventListener(){}};
        globalThis.window={addEventListener(){},removeEventListener(){}};
        t.mock.method(globalThis,"setInterval",fn=>{tick=fn;return 1});
        t.mock.method(globalThis,"clearInterval",()=>{tick=null});
        globalThis.__testApi={isAnaxiOrigin:()=>true,canTrackPlaytime:()=>trackingKey!==null,
            getPlaytimeTrackingKey:()=>trackingKey,restoreSession:async()=>true,
            reportPlaytime:async(game,seconds)=>reports.push({key:trackingKey,seconds})};
        const code=readFileSync(new URL("../src/js/anaxi/playtime.js",import.meta.url),"utf8").replace('import * as api from "./client";','const api=globalThis.__testApi;');
        const {startPlaytime}=await import("data:text/javascript;base64,"+Buffer.from(code+"\n// session isolation").toString("base64"));
        const settle=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve()};
        const step=async n=>{for(let i=0;i<n;i++){now+=1000;tick();await settle()}};
        const stop=startPlaytime("shapez-ce",()=>true);await settle();
        await step(31);
        trackingKey=2; // new session between samples
        await step(31);
        assert.deepEqual(reports,[],"must not combine seconds from two sessions");
        trackingKey=null;await step(2);
        trackingKey=3;await step(11);
        stop();await settle();
        assert.deepEqual(reports,[{key:3,seconds:10}],"discard disabled interval and old pending seconds");
    }finally{
        Object.defineProperty(globalThis,"performance",{value:saved.performance,configurable:true});
        globalThis.document=saved.document;globalThis.window=saved.window;globalThis.__testApi=saved.api;
    }
});
