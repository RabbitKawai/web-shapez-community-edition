// Run in a DISPOSABLE worktree. Never publish its build to production.
const fs = require("node:fs");
const assert = require("node:assert/strict");
assert.equal(process.env.SHAPEZ_BENCHMARK_BUILD, "1", "Set SHAPEZ_BENCHMARK_BUILD=1 in an isolated checkout");
const statePath = "src/js/states/ingame.js";
const storagePath = "src/js/platform/browser_storage.ts";
const target = "src/js/game/web_benchmark.js";
const state = fs.readFileSync(statePath, "utf8");
const storage = fs.readFileSync(storagePath, "utf8");
const anchor = "            MOD_SIGNALS.gameStarted.dispatch(this.core.root);";
assert(state.includes(anchor) && !state.includes("installWebBenchmark"), "Unexpected game state source");
assert(storage.includes('indexedDB.open("shapez-ce-web", 1)'), "Unexpected browser storage source");
assert(!fs.existsSync(target), "Benchmark module already present");
fs.copyFileSync("scripts/benchmark/fixture.js", target);
const resume = "            this.core.root.logicInitialized = true;";
assert(state.includes(resume), "Unexpected first tick source");
fs.writeFileSync(statePath, 'import { installWebBenchmark, checkRestoredFactory } from "../game/web_benchmark";\n' +
    state.replace(resume, "            if (!this.core.root.gameIsFresh) checkRestoredFactory(this.core.root);\n" + resume).replace(anchor, anchor + "\n            installWebBenchmark(this.core);"));
fs.writeFileSync(storagePath, storage.replace('indexedDB.open("shapez-ce-web", 1)', 'indexedDB.open("shapez-ce-benchmark-v1", 1)'));
console.log("Prepared isolated benchmark build with separate IndexedDB namespace");
