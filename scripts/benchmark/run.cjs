const { chromium } = require(process.env.RUNNER_TEMP + "/web-smoke/node_modules/playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const sizes = (process.env.BENCHMARK_SIZES || "100,1000,5000").split(",").map(Number);
assert(sizes.length && sizes.length <= 5 && sizes.every(n => [100,1000,5000,10000,25000].includes(n)));
const sampleMs = Number(process.env.BENCHMARK_SAMPLE_MS || 10000);
const throttle = Number(process.env.BENCHMARK_CPU_THROTTLE || 1);
const repeats = Number(process.env.BENCHMARK_REPEATS || 1);
const includeProfile = process.env.BENCHMARK_PROFILE !== "0";
assert(Number.isInteger(repeats) && repeats >= 1 && repeats <= 3);
assert(Number.isFinite(throttle) && throttle >= 1 && throttle <= 8);
assert(Number.isFinite(sampleMs) && sampleMs >= 2000 && sampleMs <= 60000);
(async () => {
    const browser = await chromium.launch({ headless: true });
    const report = {
        sourceCommit: process.env.GITHUB_SHA || null,
        browser: browser.version(), cpu: os.cpus()[0]?.model,
        runnerCores: os.cpus().length, cpuThrottle: throttle,
        environment: "headless Chromium; not a physical Chromebook",
        repeats, results: [], profiles: [], comparisons: []
    };
    await fs.mkdir("benchmark-results", { recursive: true });
    try {
        const scenarios = [];
        for (let repeat = 1; repeat <= repeats; repeat++) {
            for (const buildings of sizes) scenarios.push({ buildings, repeat, profile: false });
        }
        if (includeProfile) {
            // Keep the existing clean short-lane baseline. Target long paths
            // for the next optimization: 124 belts per sink, mostly offscreen.
            const largest = sizes.filter(n => n % 125 === 0).sort((a, b) => b - a)[0];
            if (largest) {
                for (const cpuThrottle of [...new Set([throttle, 4])]) {
                    for (let repeat = 1; repeat <= 2; repeat++) {
                        for (const itemCulling of repeat === 1 ? ["legacy", "tile"] : ["tile", "legacy"]) {
                            scenarios.push({ buildings: largest, repeat, profile: true, itemCulling,
                                laneLength: 124, cpuThrottle, comparison: true });
                        }
                    }
                }
            }
            scenarios.push({ buildings: Math.max(...sizes), repeat: 1, profile: true, cpuThrottle: 4 });
        }
        for (const { buildings, repeat, profile, variant = "batched", scheduler = "bounded",
            itemCulling = "tile", laneLength = 24, cpuThrottle = throttle, comparison = false } of scenarios) {
            const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
            try {
                const page = await context.newPage();
                const errors = [];
                page.on("pageerror", error => errors.push(String(error)));
                await context.addInitScript(() => {
                    Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 2 });
                    Object.defineProperty(navigator, "deviceMemory", { get: () => 4 });
                });
                if (cpuThrottle !== 1) {
                    const session = await context.newCDPSession(page);
                    await session.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
                }
                await page.goto("http://127.0.0.1:8080/shapez/");
                await page.locator(".playButton").waitFor({ timeout: 120000 });
                await page.locator(".playButton").click();
                await page.waitForFunction(() => !!window.__shapezBenchmark, null, { timeout: 120000 });
                const result = await page.evaluate(({ buildings, sampleMs, profile, variant, scheduler, comparison, itemCulling, laneLength }) =>
                    window.__shapezBenchmark.run({ buildings, sampleMs, profile, variant, scheduler, itemCulling, laneLength, saveTest: !profile && !comparison }),
                    { buildings, sampleMs, profile, variant, scheduler, comparison, itemCulling, laneLength });
                assert.deepEqual(errors, []);
                assert.equal(result.buildings, buildings);
                assert(result.fps > 0 && result.simulationRatio > 0 && result.logicTickMs.count > 0);
                assert.equal(result.settings.limitRenderResolution, false);
                assert(result.pixelAlignment.identicalPixels);
                assert(result.cullingCheck.identicalStacks && result.cullingCheck.checks > 0);
                result.repeat = repeat;
                result.cpuThrottle = cpuThrottle;
                (comparison ? report.comparisons : profile ? report.profiles : report.results).push(result);
                await fs.writeFile("benchmark-results/report.json", JSON.stringify(report, null, 2));
                console.log(comparison ? "COMPARISON" : profile ? "PROFILE" : "BENCHMARK", JSON.stringify({
                    buildings, repeat, variant, scheduler, itemCulling, laneLength, cpuThrottle, fps: result.fps, frameP95Ms: result.frameIntervalMs.p95,
                    drawP95Ms: result.drawCpuMs.p95, tickP95Ms: result.logicTickMs.p95, simulationRatio: result.simulationRatio,
                    saveMs: result.saveMs, items: result.after.beltItems, pixelAlignment: result.pixelAlignment,
                    logicBudget: result.logicBudget, cullingCheck: result.cullingCheck,
                    ...(profile ? { stageCpu: result.stageCpu } : {})
                }));
                await page.screenshot({ path: "benchmark-results/factory-" + buildings + "-" + repeat + (comparison ? "-item-ab-" + cpuThrottle + "-" + itemCulling : profile ? "-profile" : "") + ".png" });
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
