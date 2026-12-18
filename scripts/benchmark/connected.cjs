// Run against an isolated benchmark build only. Each invocation uses a fresh profile.
const { chromium } = require(process.env.RUNNER_TEMP + "/web-smoke/node_modules/playwright");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const assert = require("node:assert/strict");
const seconds = Number(process.env.CONNECTED_SECONDS || 30);
assert(Number.isInteger(seconds) && seconds >= 20 && seconds <= 7200);
// Keep the local asset server alive for as long as the browser runner itself.
// Serve only the isolated build under /shapez/ and reject traversal.
async function serveBuild() {
    const root = path.resolve("build");
    const bundle = await fs.readFile(path.join(root, "bundle.js"), "utf8");
    assert(bundle.includes("shapez-ce-benchmark-v1") && !bundle.includes("shapez-ce-web"));
    const mime = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css",
        ".mp3": "audio/mpeg", ".webm": "video/webm", ".woff2": "font/woff2",
        ".png": "image/png", ".svg": "image/svg+xml", ".gif": "image/gif" };
    const server = http.createServer(async (req, res) => {
        try {
            const pathname = new URL(req.url, "http://localhost").pathname;
            if (!pathname.startsWith("/shapez/")) throw new Error();
            const file = path.resolve(root, decodeURIComponent(pathname.slice(8)) || "index.html");
            if (!file.startsWith(root + path.sep)) throw new Error();
            const data = await fs.readFile(file);
            res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" });
            res.end(data);
        } catch {
            res.writeHead(404).end();
        }
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    return server;
}

const profile = process.env.CONNECTED_PROFILE === "1";
const visibility = process.env.CONNECTED_VISIBILITY === "1";
const cycles = Number(process.env.CONNECTED_CYCLES || 0);
assert(Number.isInteger(cycles) && cycles >= 0 && cycles <= 50 && !(cycles && profile));
assert(!visibility || (!profile && !cycles));
const out = "benchmark-results/connected-" + (profile ? "profile" : cycles ? "cycles" : visibility ? "visibility" : seconds);
(async () => {
    const server = await serveBuild();
    server.unref();
    const browser = await chromium.launch(visibility ? {
        headless: false,
        ignoreDefaultArgs: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows"],
    } : {});
    const errors = [];
    const report = { browser: browser.version(), ...(visibility ? { visibility } : { seconds }), samples: [], errors };
    try {
        await fs.mkdir("benchmark-results", { recursive: true });
        const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
        const page = await context.newPage();
        page.on("pageerror", e => errors.push(e.name));
        page.on("requestfailed", request => {
            if (request.url().endsWith(".js")) errors.push(request.failure()?.errorText || "script request failed");
        });
        page.on("console", msg => {
            if (msg.text().includes("Failed to save:")) errors.push(msg.text().slice(-180));
        });
        await page.goto("http://127.0.0.1:" + server.address().port + "/shapez/");
        const start = async selector => {
            await page.locator(selector).click({ timeout: 120000 });
            await page.waitForFunction(() => !!window.__shapezBenchmark, null, { timeout: 120000 });
        };
        if (cycles) {
            const cdp = await page.context().newCDPSession(page);
            for (let i = 0; i < cycles + 2; i++) {
                // Save two factories, then alternate the older one each time.
                await start(i === 0 ? ".playButton" : i === 1 ? ".newGameButton" :
                    ".savegame:last-child .resumeGame");
                if (i < 2) await page.evaluate(() => window.__shapezBenchmark.startConnected());
                await page.setViewportSize(i % 2 ? { width: 960, height: 540 } : { width: 1280, height: 800 });
                const edit = await page.evaluate(step => window.__shapezBenchmark.editAndExplore(step), i);
                assert.equal(edit.entities, 1001);
                const other = await context.newPage();
                await other.bringToFront();
                await page.waitForTimeout(500);
                const hidden = await page.evaluate(() => document.hidden);
                await other.close();
                await page.bringToFront();
                await page.keyboard.press("Escape");
                await page.locator("#ingame_HUD_SettingsMenu.visible button.menu").click();
                await page.locator(".continueButton").waitFor();
                await page.waitForFunction(() => !window.__shapezBenchmark);
                assert.equal(await page.locator(".savegame").count(), Math.min(2, i + 1));
                assert.equal(await page.locator("#ingame_Canvas, #shapez-benchmark-panel").count(), 0);
                // Forced collection only in this separate lifecycle diagnostic.
                await cdp.send("HeapProfiler.collectGarbage");
                const counters = await cdp.send("Memory.getDOMCounters");
                const heap = await cdp.send("Runtime.getHeapUsage");
                report.samples.push({ edit, hidden, counters, usedHeap: heap.usedSize });
                assert.deepEqual(errors, []);
            }
            console.log("PASS: lifecycle", cycles, "resumes across two saves");
            return;
        }
        await start(".playButton");
        if (profile) {
            // Profile in a separate fresh session. Never disable autosave during the soak.
            report.profile = await page.evaluate(() => window.__shapezBenchmark.run({
                buildings: 1000, scenario: "connected", warmupMs: 12000, sampleMs: 15000,
                profile: true, saveTest: false,
            }));
            const { mixedActivity, stageCpu } = report.profile;
            assert.equal(mixedActivity.activeMachines + mixedActivity.activeSinks, 89);
            assert.equal(mixedActivity.liveNetworks, 6);
            assert(stageCpu["logic:belt"].msPerTick > 0);
            assert.deepEqual(errors, []);
            await page.screenshot({ path: out + ".png" });
            console.log("PASS: connected production profile", mixedActivity);
            return;
        }
        report.pixelChecks = await page.evaluate(() => window.__shapezBenchmark.startConnected());
        const began = performance.now();
        const sample = async () => {
            const state = await page.evaluate(() => window.__shapezBenchmark.sample());
            const previous = report.samples.at(-1);
            state.elapsed = (performance.now() - began) / 1000;
            state.ticksPerSecond = previous ? (state.ticks - previous.ticks) / (state.elapsed - previous.elapsed) : null;
            report.samples.push(state);
            assert.equal(state.entities, 1001);
            assert(state.beltItems > 0);
            assert.deepEqual(errors, []);
            if (previous) {
                assert(state.delivered > previous.delivered);
                assert(state.changes > previous.changes);
            }
            await fs.writeFile(out + ".json", JSON.stringify(report, null, 2));
        };
        if (visibility) {
            const cdp = await context.newCDPSession(page);
            await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
            await page.evaluate(() => {
                window.__visibilityEvents = [];
                document.addEventListener("visibilitychange", () => window.__visibilityEvents.push(document.hidden));
            });
            const other = await context.newPage();
            const otherCdp = await context.newCDPSession(other);
            await otherCdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
            const switchTo = async (target, hidden) => {
                await target.bringToFront();
                await page.waitForFunction(expected => document.hidden === expected, hidden,
                    { polling: 100, timeout: 10000 });
            };
            await switchTo(page, false);
            await page.waitForTimeout(15000);
            await sample();
            await switchTo(other, true);
            await page.waitForTimeout(2000);
            await sample();
            const before = report.samples.at(-1);
            // Let the normal 120-second autosave interval elapse in a hidden tab.
            await page.waitForTimeout(130000);
            assert.equal(await page.evaluate(() => document.hidden), true);
            await sample();
            const hidden = report.samples.at(-1);
            assert(hidden.saves > before.saves, "Expected an automatic save while hidden");
            assert(hidden.ticks > before.ticks);
            assert(hidden.ticks - before.ticks <= (hidden.elapsed - before.elapsed) * 60 + 60,
                "Background ticks exceeded elapsed time");
            await switchTo(page, false);
            await page.waitForTimeout(15000);
            await sample();
            const resumed = report.samples.at(-1);
            assert(resumed.ticks - hidden.ticks <= (resumed.elapsed - hidden.elapsed) * 60 + 60,
                "Visibility transition double-counted elapsed time");
            report.visibilityEvents = await page.evaluate(() => window.__visibilityEvents);
            assert.deepEqual(report.visibilityEvents.slice(-2), [true, false]);
            await other.close();
        } else {
            const interval = seconds >= 120 ? 30 : 10;
            for (let time = interval; time <= seconds; time += interval) {
                await page.waitForTimeout(Math.max(0, began + time * 1000 - performance.now()));
                await sample();
            }
            if (seconds % interval) {
                await page.waitForTimeout(Math.max(0, began + seconds * 1000 - performance.now()));
                await sample();
            }
        }
        const last = report.samples.at(-1);
        assert.equal(last.active, last.expected);
        assert.equal(last.upgrade, 3);
        assert(last.networks > 0 && last.changes >= last.networks * 2);
        if (seconds >= 3600) assert(last.saves >= 25, "Expected recurring automatic saves");
        await page.screenshot({ path: out + ".png" });
        await page.keyboard.press("Escape");
        await page.locator("#ingame_HUD_SettingsMenu.visible button.menu").click();
        await page.locator(".continueButton").waitFor();
        await page.reload();
        await start(".continueButton");
        report.restore = await page.evaluate(() => window.__restoredFactory);
        const r = report.restore;
        assert.equal(r.entities, last.entities);
        assert.equal(r.paths, last.beltPaths);
        assert(r.beltsMatch && r.upgradesMatch);
        assert.equal(r.mismatches, 0);
        assert.equal(r.checked.ConstantSignal, last.networks);
        assert(r.checked.ItemProcessor > 0 && r.checked.ItemEjector > 0);
        assert.deepEqual(errors, []);
        console.log("PASS: connected factory", JSON.stringify({ last, restore: r }));
    } finally {
        await browser.close();
        server.close();
        await fs.writeFile(out + ".json", JSON.stringify(report, null, 2));
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
