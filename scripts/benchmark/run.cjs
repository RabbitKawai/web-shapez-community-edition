const { chromium } = require(process.env.RUNNER_TEMP + "/web-smoke/node_modules/playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const sizes = (process.env.BENCHMARK_SIZES || "100,1000,5000").split(",").map(Number);
assert(sizes.length && sizes.length <= 5 && sizes.every(n => [100,1000,5000,10000,25000].includes(n)));
const sampleMs = Number(process.env.BENCHMARK_SAMPLE_MS || 10000);
const throttle = Number(process.env.BENCHMARK_CPU_THROTTLE || 1);
assert(Number.isFinite(throttle) && throttle >= 1 && throttle <= 8);
assert(Number.isFinite(sampleMs) && sampleMs >= 2000 && sampleMs <= 60000);
(async () => {
    const browser = await chromium.launch({ headless: true });
    const report = {
        sourceCommit: process.env.GITHUB_SHA || null,
        browser: browser.version(), cpu: os.cpus()[0]?.model,
        runnerCores: os.cpus().length, cpuThrottle: throttle,
        environment: "headless Chromium; not a physical Chromebook",
        results: []
    };
    await fs.mkdir("benchmark-results", { recursive: true });
    try {
        for (const buildings of sizes) {
            const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
            try {
                const page = await context.newPage();
                const errors = [];
                page.on("pageerror", error => errors.push(String(error)));
                await context.addInitScript(() => {
                    Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 2 });
                    Object.defineProperty(navigator, "deviceMemory", { get: () => 4 });
                });
                if (throttle !== 1) {
                    const session = await context.newCDPSession(page);
                    await session.send("Emulation.setCPUThrottlingRate", { rate: throttle });
                }
                await page.goto("http://127.0.0.1:8080/shapez/");
                await page.locator(".playButton").waitFor({ timeout: 120000 });
                await page.locator(".playButton").click();
                await page.waitForFunction(() => !!window.__shapezBenchmark, null, { timeout: 120000 });
                const result = await page.evaluate(({ buildings, sampleMs }) =>
                    window.__shapezBenchmark.run({ buildings, sampleMs }), { buildings, sampleMs });
                assert.deepEqual(errors, []);
                assert.equal(result.buildings, buildings);
                assert(result.fps > 0 && result.simulationRatio > 0 && result.logicTickMs.count > 0);
                assert.equal(result.settings.limitRenderResolution, false);
                report.results.push(result);
                await fs.writeFile("benchmark-results/report.json", JSON.stringify(report, null, 2));
                console.log("BENCHMARK", JSON.stringify({
                    buildings, fps: result.fps, frameP95Ms: result.frameIntervalMs.p95,
                    tickP95Ms: result.logicTickMs.p95, simulationRatio: result.simulationRatio,
                    saveMs: result.saveMs, items: result.after.beltItems
                }));
                await page.screenshot({ path: "benchmark-results/factory-" + buildings + ".png" });
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
