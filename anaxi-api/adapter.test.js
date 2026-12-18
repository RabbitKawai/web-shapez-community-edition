import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

// Lightweight DOM and game storage boundary for the actual adapter. The browser
// smoke test separately covers real game/IndexedDB integration.
class Element {
    constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.textContent="";}
    append(...children){this.children.push(...children);}
    appendChild(child){this.append(child);if(this.tag==="select"&&this.children.length===1)this.value=child.value;return child;}
    replaceChildren(){this.children=[];}
    setAttribute(){}
    addEventListener(name,fn){this.events[name]=fn;}
    showModal(){}
    close(){}
    remove(){}
    querySelectorAll(selector){return this.children.flatMap(c=>[
        ...(selector.split(",").includes(c.tag)?[c]:[]),...c.querySelectorAll(selector)
    ]);}
}
test("expired login replaces signed-in cloud controls with reconnection without retrying a write",async()=>{
    const saved={document:globalThis.document,api:globalThis.__adapterAPI};
    let signed=true,requests=0;
    try{
        const body=new Element("body");
        globalThis.document={body,createElement:tag=>new Element(tag)};
        globalThis.__adapterAPI={
            isSignedIn:()=>signed,restoreSession:async()=>true,
            getPlaytime:async()=>({enabled:false,games:[]}),
            listBackups:async()=>{if(!signed)throw Error("Anaxi API error (401).");return [];},
            uploadBackup:async()=>{requests++;signed=false;throw Error("Anaxi API error (401).");},
        };
        const code=readFileSync(new URL("../src/js/anaxi/shapez_adapter.js",import.meta.url),"utf8")
            .replace('import { encode, decode } from "@msgpack/msgpack";','const encode=()=>new Uint8Array([1]),decode=()=>null;')
            .replace('import { Savegame } from "../savegame/savegame";','const Savegame=class {};')
            .replace('import * as cloud from "./client";','const cloud=globalThis.__adapterAPI;');
        const {openCloudSaves}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
        const manager={getSavegamesMetaData:()=>[{internalId:"local",name:"Test",level:1}],getSavegameById:()=>({readAsync:async()=>({dump:{}})})};
        openCloudSaves({app:{savegameMgr:manager}});
        const settle=()=>new Promise(r=>setImmediate(r));
        await settle();
        const dialog=body.children[0];
        const button=(label)=>dialog.querySelectorAll("button").find(x=>x.textContent===label);
        assert.ok(button("Create cloud backup"));
        button("Create cloud backup").events.click();
        await settle();
        assert.equal(requests,1);
        assert.ok(button("Connect Anaxi account"));
        assert.equal(button("Create cloud backup"),undefined);
    }finally{
        globalThis.document=saved.document;
        globalThis.__adapterAPI=saved.api;
    }
});
