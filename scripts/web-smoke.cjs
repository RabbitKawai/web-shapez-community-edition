const { chromium } = require(process.env.RUNNER_TEMP + "/web-smoke/node_modules/playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

const { encode, decode } = require("@msgpack/msgpack");
const { gzipSync, gunzipSync } = require("node:zlib");

const url = "http://127.0.0.1:8080/shapez/";
const timeout = 120000;

async function gameStart(page, selector, touch = false) {
    const started = page.waitForEvent("console", {
        predicate: message => message.text().includes("GAME STARTED"),
        timeout,
    });
    if (touch) await page.locator(selector).first().tap({ timeout });
    else await page.locator(selector).first().click({ timeout });
    await started;
    await page.locator("#state_InGameState canvas").first().waitFor({ state: "visible", timeout });
}

async function savedFiles(page) {
    return page.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open("shapez-ce-web", 1);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        try {
            return await new Promise((resolve, reject) => {
                const tx = db.transaction("files", "readonly");
                const files = [];
                const cursor = tx.objectStore("files").openCursor();
                cursor.onsuccess = () => {
                    const item = cursor.result;
                    if (!item) return;
                    files.push({ key: JSON.parse(item.key), bytes: item.value.byteLength, data: Array.from(item.value) });
                    item.continue();
                };
                tx.oncomplete = () => resolve(files);
                tx.onabort = () => reject(tx.error);
                tx.onerror = () => reject(tx.error);
            });
        } finally {
            db.close();
        }
    });
}

async function testConcurrentSaves(browser) {
    const context = await browser.newContext({ locale: "en-US" });
    const first = await context.newPage();
    const saves = async () => (await savedFiles(first)).filter(f => f.key[2].startsWith("savegame"));
    const exit = async page => {
        await page.keyboard.press("Escape");
        await page.locator("#ingame_HUD_SettingsMenu.visible button.menu").click();
    };
    const warning = page => page.locator(".dialogInner").filter({ hasText: /Save failed|Save conflict/i });
    try {
        await first.goto(url);
        await gameStart(first, ".playButton");
        await exit(first);
        await first.locator(".continueButton").waitFor();
        await gameStart(first, ".continueButton");
        const before = await saves();
        const autosave = first.waitForEvent("console", {
            predicate: msg => msg.text().includes("Saving automatically"), timeout: 15000,
        });
        await first.evaluate(() => {
            const put = IDBObjectStore.prototype.put;
            const now = Date.now;
            IDBObjectStore.prototype.put = function(value, key) {
                const request = put.call(this, value, key);
                if (JSON.parse(key)[2] === "savegames.bin") {
                    IDBObjectStore.prototype.put = put;
                    this.transaction.abort();
                }
                return request;
            };
            // Advance wall time only. The engine still runs its real autosave loop.
            Date.now = () => now() + 180000;
        });
        await autosave;
        await warning(first).waitFor({ timeout: 15000 });
        const rolledBack = JSON.stringify(await saves()) === JSON.stringify(before);
        assert(rolledBack, "Autosave body changed after index abort");
        await warning(first).locator("button.good").click();
        const other = await context.newPage();
        await other.goto(url);
        await gameStart(other, ".continueButton");
        await first.bringToFront();
        await exit(first);
        await first.locator(".continueButton").waitFor();
        const winner = await saves();
        assert.notDeepEqual(winner, before);
        await other.bringToFront();
        await exit(other);
        await warning(other).or(other.locator(".continueButton")).first().waitFor();
        assert.deepEqual(await saves(), winner, "Stale tab overwrote committed data");
        assert(await warning(other).isVisible());
        const downloading = other.waitForEvent("download");
        await warning(other).locator("button.good").click();
        const recovery = await downloading;
        assert.equal(recovery.suggestedFilename(), "recovery.bin");
        const restored = decode(gunzipSync(await fs.readFile(await recovery.path())));
        assert(restored.dump.entities.length > 0);
        assert.deepEqual(await saves(), winner);
        console.log("PASS: interrupted autosave rolls back, retry succeeds and stale tab cannot overwrite");

        // Import the recovery snapshot in another tab, then rename the original
        // from a menu that has never seen the second slot.
        await other.reload();
        const chooser = other.waitForEvent("filechooser");
        await other.locator(".importButton").click();
        await (await chooser).setFiles(await recovery.path());
        await other.locator(".savegame").nth(1).waitFor();
        await first.bringToFront();
        await first.locator(".renameGame").first().click();
        await first.locator('input[data-formid="nameInput"]').fill("Original");
        await first.locator(".dialogInner button.good").click();
        await first.locator(".savegame").filter({ hasText: "Original" }).waitFor();
        await first.reload();
        await first.locator(".savegame").nth(1).waitFor();
        const merged = await saves();
        assert.equal(merged.length, 3);
        assert.equal(await first.locator(".savegame").filter({ hasText: "Original" }).count(), 1);
        console.log("PASS: recovered import and concurrent rename preserve both slots");

        // A failed preload cannot replace an unreadable index with an empty one.
        const key = merged.find(f => f.key[2] === "savegames.bin").key;
        await first.evaluate(async key => {
            const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open("shapez-ce-web", 1);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            const tx = db.transaction("files", "readwrite");
            tx.objectStore("files").put(new Uint8Array([1, 2, 3]), JSON.stringify(key));
            db.close();
            await new Promise((resolve, reject) => {
                tx.oncomplete = resolve;
                tx.onabort = () => reject(tx.error);
            });
        }, key);
        const damaged = await saves();
        await first.reload();
        await first.locator(".failureBox").waitFor();
        assert.deepEqual(await saves(), damaged);
        console.log("PASS: unreadable index leaves all stored bytes intact");
    } finally {
        await context.close();
    }
}

(async () => {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const errors = [];
    const puzzleRequests = [];
    page.on("request", request => { if (/api\.shapez\.io|puzzle-full\.mp3/.test(request.url())) puzzleRequests.push(request.url()); });
    page.on("pageerror", error => { errors.push(String(error)); console.error(error); });
    page.on("console", message => {
        if (message.type() === "error" || message.type() === "warning") console.log(message.type(), message.text());
        if (/Failed to save:|Init failure:/.test(message.text())) errors.push(message.text());
    });
    page.on("response", response => {
        if (response.url().startsWith(url) && response.status() >= 400) errors.push(response.status() + " " + response.url());
    });
    try {
        await testConcurrentSaves(browser);
        await page.goto(url);
        await page.locator(".playButton").waitFor({ state: "visible", timeout });
        console.log("PASS: main menu");
        await gameStart(page, ".playButton");
        console.log("PASS: new game reached running state");
        await page.keyboard.press("Escape");
        await page.locator("#ingame_HUD_SettingsMenu.visible button.menu").click({ timeout });
        await page.locator(".continueButton").waitFor({ state: "visible", timeout });
        const files = await savedFiles(page);
        assert(files.some(f => f.key[2] === "savegames.bin" && f.bytes > 0), "Save metadata missing");
        assert(files.some(f => /^savegame-.*\.bin$/.test(f.key[2]) && f.bytes > 0), "Game data missing");
        console.log("PASS: game and metadata persisted in IndexedDB");
        await page.reload();
        await page.locator(".continueButton").waitFor({ state: "visible", timeout });
        await gameStart(page, ".continueButton");
        console.log("PASS: saved game resumed after reload");
        await page.keyboard.press("Escape");
        await page.locator("#ingame_HUD_SettingsMenu.visible button.menu").click({ timeout });
        await page.locator(".continueButton").waitFor({ state: "visible", timeout });
        const downloadPromise = page.waitForEvent("download", { timeout });
        await page.locator(".savegame .downloadGame").first().click();
        const download = await downloadPromise;
        const savePath = path.join(process.env.RUNNER_TEMP, "exported-save.bin");
        await download.saveAs(savePath);
        assert((await fs.stat(savePath)).size > 0, "Empty exported save");
        console.log("PASS: save exported");
        const exported = decode(gunzipSync(await fs.readFile(savePath)));
        const saves = async () => (await savedFiles(page)).filter(f => f.key[2].startsWith("savegame"));
        const abortIndexWrite = () => page.evaluate(() => {
            const put = IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put = function (value, key) {
                const result = put.call(this, value, key);
                if (JSON.parse(key)[2] === "savegames.bin") this.transaction.abort();
                return result;
            };
        });
        for (const bad of [
            { ...exported, version: exported.version + 1 },
            { ...exported, dump: null },
            { ...exported, dump: { hubGoals: { level: 1 } } },
            null,
        ]) {
            const before = await saves();
            if (!bad) {
                // Abort after the body request, when inserting the index.
                await abortIndexWrite();
            }
            const opening = page.waitForEvent("filechooser");
            await page.locator(".importButton").click();
            await (await opening).setFiles({
                name: "test.bin", mimeType: "application/octet-stream",
                buffer: gzipSync(encode(bad || exported)),
            });
            await page.locator(".dialogInner h1.title", { hasText: /import error/i }).waitFor({ timeout: 10000 });
            assert.deepEqual(await saves(), before, "Failed import changed IndexedDB");
            await page.reload();
            await page.locator(".continueButton").waitFor({ timeout });
            assert.equal(await page.locator(".savegame").count(), 1);
        }
        console.log("PASS: invalid imports and transaction abort preserve existing saves");
        const oldCount = await page.locator(".savegame").count();
        const chooserPromise = page.waitForEvent("filechooser", { timeout });
        await page.locator(".importButton").click();
        const chooser = await chooserPromise;
        await chooser.setFiles(savePath);
        await page.waitForFunction(n => document.querySelectorAll(".savegame").length === n + 1, oldCount, { timeout });
        console.log("PASS: exported save imported");
        assert.deepEqual(errors, [], "Browser runtime errors");
        await page.screenshot({ path: "web-test-results/main-menu.png" });
        assert.equal(await page.locator(".puzzleDlcPlayButton, .puzzleContainer").count(), 0);
        assert.equal(await page.locator(".mainWrapper").getAttribute("data-columns"), "1");
        assert.deepEqual(puzzleRequests, [], "Web edition must not load puzzle API or music");
        console.log("PASS: web edition has no Puzzle DLC entry point or puzzle requests");

        await page.reload();
        await page.locator(".savegame .deleteGame").first().waitFor();
        const imported = await saves();
        assert.equal(imported.length, 3);
        for (const abort of [true, false]) {
            if (abort) await abortIndexWrite();
            await page.locator(".savegame .deleteGame").first().click();
            await page.locator(".dialogInner button.bad:not(.timedButton)").click();
            if (abort) {
                await page.locator(".dialogInner h1.title", { hasText: "Failed to delete" }).waitFor();
                assert.deepEqual(await saves(), imported);
            } else {
                await page.waitForFunction(() => document.querySelectorAll(".savegame").length === 1);
            }
            await page.reload();
            await page.locator(".continueButton").waitFor();
            assert.equal(await page.locator(".savegame").count(), abort ? 2 : 1);
        }
        assert.equal((await saves()).length, 2);
        await gameStart(page, ".continueButton");
        await page.goto(url);
        console.log("PASS: aborted deletion preserves both files, retry removes only the import");

        await page.locator(".continueButton").waitFor();
        const single = await saves();
        const indexFile = single.find(f => f.key[2] === "savegames.bin");
        const body = single.find(f => f.key[2] !== "savegames.bin");
        const index = decode(gunzipSync(Buffer.from(indexFile.data)));
        const copies = Array.from({ length: 29 }, () => ({
            ...index.savegames[0], internalId: require("node:crypto").randomUUID(),
        }));
        index.savegames.push(...copies);
        await page.evaluate(async ({ key, bytes, ids, data }) => {
            const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open("shapez-ce-web", 1);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            const tx = db.transaction("files", "readwrite");
            const store = tx.objectStore("files");
            store.put(new Uint8Array(bytes), JSON.stringify(key));
            for (const id of ids) {
                store.add(new Uint8Array(data), JSON.stringify([key[0], key[1], "savegame-" + id + ".bin"]));
            }
            db.close();
            await new Promise((resolve, reject) => {
                tx.oncomplete = resolve;
                tx.onabort = () => reject(tx.error);
            });
        }, { key: indexFile.key, bytes: Array.from(gzipSync(encode(index))),
            ids: copies.map(game => game.internalId), data: body.data });
        await page.reload();
        await page.locator(".continueButton").waitFor();
        const full = await saves();
        assert.equal(full.length, 31);
        for (const button of [".importButton", ".newGameButton"]) {
            await page.locator(button).click();
            const warning = page.locator(".dialogInner").filter({ hasText: "Save limit reached" });
            await warning.waitFor({ timeout: 10000 });
            await warning.locator("button.good").click();
            assert.deepEqual(await saves(), full);
        }
        console.log("PASS: full save list survives import and new game attempts");

        const failureContext = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 720 } });
        try {
            const failurePage = await failureContext.newPage();
            const runtimeErrors = [];
            const saveLogs = [];
            failurePage.on("pageerror", error => runtimeErrors.push(String(error)));
            failurePage.on("console", message => {
                if (/Failed to save:|Saved!/.test(message.text())) saveLogs.push(message.text());
            });
            await failurePage.goto(url);
            await gameStart(failurePage, ".playButton");
            await failurePage.keyboard.press("Escape");
            const menu = failurePage.locator("#ingame_HUD_SettingsMenu.visible button.menu");
            await menu.waitFor({ state: "visible", timeout });
            await failurePage.evaluate(() => {
                const proto = IDBObjectStore.prototype;
                const originals = { put: proto.put, add: proto.add };
                window.__restoreSaveTest = () => Object.assign(proto, originals);
                for (const [method, original] of Object.entries(originals)) {
                    proto[method] = function(value, key) {
                        if (this.name === "files" && typeof key === "string" && /savegame-.*\.bin/.test(key)) {
                            throw new DOMException("Injected test storage failure", "QuotaExceededError");
                        }
                        return original.call(this, value, key);
                    };
                }
            });
            const initialFiles = await savedFiles(failurePage);
            saveLogs.length = 0;
            await menu.click({ timeout });
            const warning = failurePage.locator(".dialogInner").filter({
                has: failurePage.locator("h1.title", { hasText: "Save failed" })
            });
            await warning.waitFor({ state: "visible", timeout });
            assert.equal(await failurePage.locator("body").getAttribute("id"), "state_InGameState");
            assert(saveLogs.some(line => line.includes("Failed to save:")), "Injected save failure was not reported");
            const failureIndex = saveLogs.findIndex(line => line.includes("Failed to save:"));
            assert(!saveLogs.slice(failureIndex + 1).some(line => line.includes("Saved!")), "False save success after failed write");
            const onlySaves = files => files.filter(f => f.key[2].startsWith("savegame"));
            assert.deepEqual(onlySaves(await savedFiles(failurePage)), onlySaves(initialFiles));
            assert.deepEqual(runtimeErrors, []);
            await failurePage.screenshot({ path: "web-test-results/save-failure.png" });
            await failurePage.evaluate(() => window.__restoreSaveTest());
            await warning.locator(".buttons button").first().click({ timeout });
            await menu.click({ timeout });
            await failurePage.locator(".continueButton").waitFor({ state: "visible", timeout });
            await failurePage.reload();
            await failurePage.locator(".continueButton").waitFor({ state: "visible", timeout });
            await gameStart(failurePage, ".continueButton");
            assert.deepEqual(runtimeErrors, []);
            console.log("PASS: failed save keeps game open, and retry persists a resumable save");
        } finally {
            await failureContext.close();
        }


        const lowSpec = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
        try {
            await lowSpec.addInitScript(() => {
                Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 2 });
                Object.defineProperty(navigator, "deviceMemory", { get: () => 4 });
            });
            const lowPage = await lowSpec.newPage();
            const lowErrors = [];
            lowPage.on("pageerror", error => lowErrors.push(String(error)));
            await lowPage.goto(url);
            await lowPage.locator(".playButton").waitFor({ state: "visible", timeout });
            assert.equal(await lowPage.locator(".fullscreenBackgroundVideo").count(), 0);
            async function openPerformance() {
                await lowPage.locator(".settingsButton").click({ timeout });
                await lowPage.locator('[data-category-btn="performance"]').click({ timeout });
            }
            const checked = key => lowPage.locator('[data-setting="' + key + '"]').evaluate(e => e.classList.contains("checked"));
            async function toggle(key) {
                const saved = lowPage.waitForEvent("console", { predicate: m => m.text().includes("Wrote app_settings.bin"), timeout });
                await lowPage.locator('[data-setting="' + key + '"]').click({ timeout });
                await saved;
            }
            await openPerformance();
            assert.equal(await lowPage.locator('[data-setting="lowSpecMode"]').count(), 0);
            assert.equal(await checked("limitRenderResolution"), false);
            assert.equal(await checked("limitCanvasCache"), true);
            assert.equal(await checked("disableMenuAnimation"), true);
            await lowPage.locator("#state_SettingsState .backButton").click({ timeout });
            await gameStart(lowPage, ".playButton");
            assert(await lowPage.locator("#ingame_Canvas").evaluate(c => c.width >= c.clientWidth * 1.9 && c.height >= c.clientHeight * 1.9));
            console.log("PASS: low-spec default retains native resolution");
            await lowPage.keyboard.press("Escape");
            await lowPage.locator("#ingame_HUD_SettingsMenu.visible button.menu").click({ timeout });
            await lowPage.locator(".continueButton").waitFor({ state: "visible", timeout });
            await openPerformance();
            await toggle("disableMenuAnimation");
            assert.equal(await checked("limitRenderResolution"), false);
            assert.equal(await checked("limitCanvasCache"), true);
            assert.equal(await checked("disableMenuAnimation"), false);
            await toggle("limitRenderResolution");
            await lowPage.reload();
            await lowPage.locator(".continueButton").waitFor({ state: "visible", timeout });
            assert.equal(await lowPage.locator(".fullscreenBackgroundVideo").count(), 1);
            await openPerformance();
            assert.equal(await checked("limitRenderResolution"), true);
            assert.equal(await checked("limitCanvasCache"), true);
            assert.equal(await checked("disableMenuAnimation"), false);
            await lowPage.locator("#state_SettingsState .backButton").click({ timeout });
            console.log("PASS: independent options persist without master preset");
            await gameStart(lowPage, ".continueButton");
            const dimensions = await lowPage.locator("#ingame_Canvas").evaluate(c => ({
                w: c.width, h: c.height, cssW: c.clientWidth, cssH: c.clientHeight,
                dpr: devicePixelRatio, scale: c.getContext("2d").getTransform().a
            }));
            assert.equal(dimensions.dpr, 2);
            assert(dimensions.w * dimensions.h <= 1280 * 800);
            assert(dimensions.w <= dimensions.cssW && dimensions.h <= dimensions.cssH);
            assert(dimensions.w > 0 && dimensions.h > 0);
            console.log("PASS: low-spec render budget " + JSON.stringify(dimensions));
            await lowPage.setViewportSize({ width: 1600, height: 1000 });
            await lowPage.waitForFunction(() => document.querySelector("#ingame_Canvas").clientWidth === 1600, null, { timeout });
            assert(await lowPage.locator("#ingame_Canvas").evaluate(c => c.width * c.height <= 1280 * 800));
            await lowPage.keyboard.press("Escape");
            await lowPage.locator("#ingame_HUD_SettingsMenu.visible button.menu").click({ timeout });
            await lowPage.locator(".continueButton").waitFor({ state: "visible", timeout });
            await gameStart(lowPage, ".continueButton");
            assert.deepEqual(lowErrors, []);
            await lowPage.screenshot({ path: "web-test-results/low-spec.png" });
            console.log("PASS: low-spec resize and save/resume");
        } finally {
            await lowSpec.close();
        }

        const highSpec = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
        try {
            await highSpec.addInitScript(() => {
                Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 8 });
                Object.defineProperty(navigator, "deviceMemory", { get: () => 8 });
            });
            const highPage = await highSpec.newPage();
            const highErrors = [];
            highPage.on("pageerror", error => highErrors.push(String(error)));
            await highPage.goto(url);
            await highPage.locator(".playButton").waitFor({ state: "visible", timeout });
            assert.equal(await highPage.locator(".fullscreenBackgroundVideo").count(), 1);
            await highPage.locator(".settingsButton").click({ timeout });
            await highPage.locator('[data-category-btn="performance"]').click({ timeout });
            assert.equal(await highPage.locator('[data-setting="lowSpecMode"]').count(), 0);
            for (const key of ["limitRenderResolution", "limitCanvasCache", "disableMenuAnimation"]) {
                assert.equal(await highPage.locator('[data-setting="' + key + '"]').evaluate(e => e.classList.contains("checked")), false);
            }
            await highPage.locator("#state_SettingsState .backButton").click({ timeout });
            await gameStart(highPage, ".playButton");
            assert(await highPage.locator("#ingame_Canvas").evaluate(c => c.width >= c.clientWidth * 1.9 && c.height >= c.clientHeight * 1.9));
            assert.deepEqual(highErrors, []);
            console.log("PASS: high-spec browser defaults to native resolution and no low-spec options");
        } finally {
            await highSpec.close();
        }

        const mobile = await browser.newContext({
            locale: "en-US", viewport: { width: 844, height: 390 },
            deviceScaleFactor: 2, isMobile: true, hasTouch: true,
            userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        });
        try {
            const mobilePage = await mobile.newPage();
            const mobileErrors = [];
            mobilePage.on("pageerror", error => mobileErrors.push(String(error)));
            await mobilePage.goto(url);
            await mobilePage.locator(".playButton").waitFor({ state: "visible", timeout });
            assert.equal(await mobilePage.evaluate(() => window.innerWidth), 844, "Mobile viewport should use device CSS width");
            const initialGuiSize = await mobilePage.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
            await mobilePage.locator(".settingsButton").tap({ timeout: 15000 });
            await mobilePage.locator('[data-category-btn="userInterface"]').tap({ timeout: 15000 });
            const scale = mobilePage.locator('[data-setting="uiScale"]');
            await scale.tap({ timeout: 15000 });
            const savedScale = mobilePage.waitForEvent("console", { predicate: m => m.text().includes("Wrote app_settings.bin"), timeout });
            await mobilePage.locator('[data-optionvalue="scale_150"]').tap({ timeout: 15000 });
            await savedScale;
            assert.equal(await scale.innerText(), "150%");
            assert.equal(await mobilePage.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)), initialGuiSize * 1.5);
            await mobilePage.reload();
            await mobilePage.locator(".playButton").waitFor({ state: "visible", timeout });
            assert.equal(await mobilePage.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)), initialGuiSize * 1.5);
            await mobilePage.locator(".settingsButton").tap({ timeout: 15000 });
            await mobilePage.locator('[data-category-btn="userInterface"]').tap({ timeout: 15000 });
            await scale.tap({ timeout: 15000 });
            const resetScale = mobilePage.waitForEvent("console", { predicate: m => m.text().includes("Wrote app_settings.bin"), timeout });
            await mobilePage.locator('[data-optionvalue="regular"]').tap({ timeout: 15000 });
            await resetScale;
            await mobilePage.locator("#state_SettingsState .backButton").tap({ timeout: 15000 });
            console.log("PASS: mobile GUI scale changes and persists independently");
            await gameStart(mobilePage, ".playButton", true);
            assert(await mobilePage.locator("#ingame_Canvas").evaluate(c => c.width > 0 && c.height > 0));
            const controls = mobilePage.locator("#ingame_HUD_TouchControls");
            await controls.waitFor({ state: "visible", timeout });
            assert.deepEqual(await controls.locator("button").evaluateAll(buttons => buttons.map(b => b.textContent)), ["Rotate", "Erase"]);
            assert.equal(await controls.locator(".touch-menu, .touch-cancel").count(), 0);
            assert(await controls.evaluate(el => {
                const primary = el.parentElement.querySelector(".buildings.primary");
                return getComputedStyle(el).backgroundColor === getComputedStyle(primary).backgroundColor &&
                    el.firstElementChild.classList.contains("touch-direction") &&
                    getComputedStyle(el.querySelector(".touch-rotate")).backgroundColor === "rgba(0, 0, 0, 0)";
            }));
            const erase = controls.locator(".touch-erase");
            // The HUD is physically inside the toolbar, above its selection row.
            const toolbar = mobilePage.locator("#ingame_HUD_BuildingsToolbar");
            await toolbar.waitFor({ state: "visible", timeout: 15000 });
            assert.equal(await toolbar.locator("#ingame_HUD_TouchControls").count(), 1);
            assert(await controls.evaluate(el => {
                const primary = el.parentElement.querySelector(".buildings.primary");
                return el.getBoundingClientRect().bottom <= primary.getBoundingClientRect().top + 1;
            }));
            const belt = toolbar.locator('[data-id="belt"].unlocked .icon');
            await belt.tap({ timeout: 15000 });
            const direction = controls.locator(".touch-direction");
            await mobilePage.waitForFunction(() => /^(0|90|180|270)$/.test(document.querySelector(".touch-direction")?.dataset.rotation || ""), null, { timeout: 15000 });
            const before = Number(await direction.getAttribute("data-rotation"));
            await controls.locator(".touch-rotate").tap({ timeout: 15000 });
            await mobilePage.waitForFunction(expected => document.querySelector(".touch-direction")?.dataset.rotation === String(expected), (before + 90) % 360, { timeout: 15000 });
            await erase.tap({ timeout: 15000 });
            assert.equal(await erase.getAttribute("aria-pressed"), "true");
            await erase.tap({ timeout: 15000 });
            assert.equal(await erase.getAttribute("aria-pressed"), "false");
            console.log("PASS: touch toolbar row, rotation guide and erase toggle");
            await mobilePage.screenshot({ path: "web-test-results/mobile-controls-before-tap.png" });
            // Dispatch a two-finger gesture to the actual game canvas, including a
            // cancelled sequence with no changed touches, without relying on UI hit tests.
            await mobilePage.locator("#ingame_Canvas").evaluate(canvas => {
                const finger = (identifier, clientX, clientY) => new Touch({ identifier, target: canvas, clientX, clientY });
                const send = (type, touches, changedTouches) => canvas.dispatchEvent(
                    new TouchEvent(type, { touches, targetTouches: touches, changedTouches, bubbles: true, cancelable: true })
                );
                const a = finger(1, 320, 180), b = finger(2, 440, 180);
                send("touchstart", [a], [a]);
                send("touchstart", [a, b], [b]);
                const c = finger(1, 300, 180), d = finger(2, 460, 180);
                send("touchmove", [c, d], [c, d]);
                send("touchend", [c], [d]);
                send("touchcancel", [], []);
            });
            // The long-press menu must consume the held gesture and use the
            // existing marker dialog and persistent waypoint list.
            const contextMenu = mobilePage.locator(".dialogInner.optionChooserDialog").filter({
                has: mobilePage.locator("h1.title", { hasText: /^Actions$/ })
            });
            async function touchAt(type, x = 420, y = 150) {
                await mobilePage.locator("#ingame_Canvas").evaluate((canvas, { type, x, y }) => {
                    const finger = new Touch({ identifier: 19, target: canvas, clientX: x, clientY: y });
                    const touches = type === "touchend" || type === "touchcancel" ? [] : [finger];
                    canvas.dispatchEvent(new TouchEvent(type, {
                        touches, targetTouches: touches, changedTouches: [finger], bubbles: true, cancelable: true
                    }));
                }, { type, x, y });
            }
            async function openContext() {
                await touchAt("touchstart");
                await contextMenu.waitFor({ state: "visible", timeout: 15000 });
                await touchAt("touchend");
            }
            await touchAt("touchstart");
            await touchAt("touchmove", 440, 150);
            await touchAt("touchend", 440, 150);
            await mobilePage.waitForTimeout(650);
            assert.equal(await contextMenu.count(), 0);
            await openContext();
            await contextMenu.locator('[data-optionvalue="marker"]').tap({ timeout: 15000 });
            const markerInput = mobilePage.locator('input[data-formid="markerName"]');
            await markerInput.fill("Touch test marker", { timeout: 15000 });
            await mobilePage.locator(".dialogInner").filter({ has: markerInput }).locator("button.good").tap({ timeout: 15000 });
            await mobilePage.locator("#ingame_HUD_Waypoints .waypoint").filter({ hasText: "Touch test marker" }).waitFor({ state: "visible", timeout: 15000 });
            await openContext();
            await contextMenu.locator('[data-optionvalue="select"]').tap({ timeout: 15000 });
            await mobilePage.waitForFunction(() => document.querySelector(".touch-direction")?.textContent === "Select area", null, { timeout: 15000 });
            await touchAt("touchstart", 330, 130);
            await touchAt("touchmove", 460, 190);
            await touchAt("touchend", 460, 190);
            await mobilePage.waitForFunction(() => document.querySelector(".touch-direction")?.textContent !== "Select area", null, { timeout: 15000 });
            await mobilePage.waitForFunction(() => {
                const toolbar = document.querySelector("#ingame_HUD_BuildingsToolbar");
                const tutorial = document.querySelector("#ingame_HUD_InteractiveTutorial");
                return !tutorial || tutorial.getBoundingClientRect().bottom <= toolbar.getBoundingClientRect().top + 1;
            }, null, { timeout: 15000 });
            console.log("PASS: mobile long-press context menu, marker creation, area selection and HUD clearance");
            // All notifications share the save toast container. Check its actual
            // bottom clearance without relying on the timing of the autosave.
            await mobilePage.waitForFunction(() => {
                const toast = document.querySelector("#ingame_HUD_Notifications");
                const row = document.querySelector("#ingame_HUD_TouchControls");
                const toolbar = row?.parentElement;
                return toast && toolbar && toast.getBoundingClientRect().bottom <= toolbar.getBoundingClientRect().top + 1;
            }, null, { timeout: 15000 });
            console.log("PASS: shared toolbar styling and notification clearance");
            await mobilePage.locator("#ingame_HUD_GameMenu .settings").tap({ timeout: 15000 });
            await mobilePage.locator("#ingame_HUD_SettingsMenu.visible").waitFor({ state: "visible", timeout: 15000 });
            await mobilePage.locator("#ingame_HUD_SettingsMenu.visible button.continue").tap({ timeout: 15000 });
            await controls.waitFor({ state: "visible", timeout });
            assert.deepEqual(mobileErrors, []);
            assert.equal(await mobilePage.evaluate(() => Boolean(window.APP_ERROR_OCCURED)), false);
            await mobilePage.screenshot({ path: "web-test-results/mobile-landscape.png" });
            console.log("PASS: mobile touch controls, pinch/cancel sequence and menu return");
            console.log("PASS: mobile landscape touch startup");
        } catch (error) {
            await mobile.pages()[0]?.screenshot({ path: "web-test-results/mobile-failure.png" }).catch(() => {});
            throw error;
        } finally {
            await mobile.close();
        }

        // Mobile emulation changes browser input semantics. Test a convertible
        // Chromebook separately with desktop layout and real touch capability.
        const hybrid = await browser.newContext({
            locale: "en-US", viewport: { width: 1280, height: 800 },
            hasTouch: true, isMobile: false, deviceScaleFactor: 1,
            userAgent: "Mozilla/5.0 (X11; CrOS x86_64 16000.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        });
        try {
            const hybridPage = await hybrid.newPage();
            const hybridErrors = [];
            hybridPage.on("pageerror", error => hybridErrors.push(String(error)));
            await hybridPage.addInitScript(() => {
                window.__inputTestEvents = [];
                for (const type of ["pointerdown", "pointermove", "touchstart", "keydown"]) {
                    document.addEventListener(type, e => {
                        window.__inputTestEvents.push({
                            type, pointer: e.pointerType, x: e.clientX, y: e.clientY,
                            touchGenerated: e.sourceCapabilities?.firesTouchEvents,
                            movementX: e.movementX, movementY: e.movementY
                        });
                        if (window.__inputTestEvents.length > 40) window.__inputTestEvents.shift();
                    }, { capture: true, passive: true });
                }
            });
            await hybridPage.goto(url);
            await gameStart(hybridPage, ".playButton");
            const controls = hybridPage.locator("#ingame_HUD_TouchControls");
            await controls.waitFor({ state: "attached", timeout: 15000 });
            await controls.waitFor({ state: "hidden", timeout: 15000 });
            await hybridPage.touchscreen.tap(640, 400);
            await controls.waitFor({ state: "visible", timeout: 15000 });
            await hybridPage.mouse.move(650, 410);
            await controls.waitFor({ state: "hidden", timeout: 15000 });
            await hybridPage.touchscreen.tap(640, 400);
            await controls.waitFor({ state: "visible", timeout: 15000 });
            await hybridPage.keyboard.press("Shift");
            await controls.waitFor({ state: "hidden", timeout: 15000 });
            await hybridPage.touchscreen.tap(640, 400);
            await controls.waitFor({ state: "visible", timeout: 15000 });
            const erase = controls.locator(".touch-erase");
            await erase.tap({ timeout: 15000 });
            assert.equal(await erase.getAttribute("aria-pressed"), "true");
            await hybridPage.mouse.move(660, 420);
            await controls.waitFor({ state: "hidden", timeout: 15000 });
            assert.equal(await erase.getAttribute("aria-pressed"), "false");
            await hybridPage.touchscreen.tap(640, 400);
            await controls.waitFor({ state: "visible", timeout: 15000 });
            assert.deepEqual(hybridErrors, []);
            console.log("PASS: convertible desktop touch/mouse/keyboard transitions and erase reset");
        } catch (error) {
            const page = hybrid.pages()[0];
            if (page) {
                console.log("Hybrid input trace:", JSON.stringify(await page.evaluate(() => window.__inputTestEvents).catch(() => [])));
                await page.screenshot({ path: "web-test-results/hybrid-failure.png" }).catch(() => {});
            }
            throw error;
        } finally {
            await hybrid.close();
        }

        for (const localeTest of [
            { locale: "ko-KR", text: "시작", id: "kor" },
            { locale: "cs-CZ", text: "Hrát", id: "cs" },
            { locale: "es-ES", text: "Jugar", id: "es-419" },
        ]) {
            const localized = await browser.newContext({ locale: localeTest.locale, viewport: { width: 1280, height: 720 } });
            try {
                const localPage = await localized.newPage();
                const localeErrors = [];
                localPage.on("pageerror", error => localeErrors.push(String(error)));
                await localPage.goto(url);
                const play = localPage.locator(".playButton");
                await play.waitFor({ state: "visible", timeout });
                // Compare DOM text, not innerText, which includes CSS text-transform.
                assert.equal((await play.textContent()).trim(), localeTest.text);
                assert.equal(await localPage.locator("html").getAttribute("lang"), localeTest.id);
                assert.deepEqual(localeErrors, []);
                await localPage.screenshot({ path: "web-test-results/locale-" + localeTest.locale + ".png" });
                console.log("PASS: locale " + localeTest.locale);
            } finally {
                await localized.close();
            }
        }
    } catch (error) {
        await page.screenshot({ path: "web-test-results/failure.png" }).catch(() => {});
        throw error;
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
