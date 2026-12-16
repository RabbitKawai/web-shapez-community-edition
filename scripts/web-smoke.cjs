const { chromium } = require(process.env.RUNNER_TEMP + "/web-smoke/node_modules/playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

const url = "http://127.0.0.1:8080/shapez/";
const timeout = 120000;

async function gameStart(page, selector) {
    const started = page.waitForEvent("console", {
        predicate: message => message.text().includes("GAME STARTED"),
        timeout,
    });
    await page.locator(selector).first().click({ timeout });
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
                    files.push({ key: JSON.parse(item.key), bytes: item.value.byteLength });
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

(async () => {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => { errors.push(String(error)); console.error(error); });
    page.on("console", message => {
        if (message.type() === "error" || message.type() === "warning") console.log(message.type(), message.text());
        if (/Failed to save:|Init failure:/.test(message.text())) errors.push(message.text());
    });
    page.on("response", response => {
        if (response.url().startsWith(url) && response.status() >= 400) errors.push(response.status() + " " + response.url());
    });
    try {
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
        const oldCount = await page.locator(".savegame").count();
        const chooserPromise = page.waitForEvent("filechooser", { timeout });
        await page.locator(".importButton").click();
        const chooser = await chooserPromise;
        await chooser.setFiles(savePath);
        await page.waitForFunction(n => document.querySelectorAll(".savegame").length === n + 1, oldCount, { timeout });
        console.log("PASS: exported save imported");
        assert.deepEqual(errors, [], "Browser runtime errors");
        await page.screenshot({ path: "web-test-results/main-menu.png" });
        const puzzleContext = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 720 } });
        try {
            const puzzlePage = await puzzleContext.newPage();
            const puzzleErrors = [];
            const puzzleRequests = [];
            puzzlePage.on("pageerror", error => puzzleErrors.push(String(error)));
            await puzzlePage.route("https://api.shapez.io/**", route => {
                puzzleRequests.push(route.request().url());
                return route.abort();
            });
            await puzzlePage.goto(url);
            await puzzlePage.locator(".playButton").waitFor({ state: "visible", timeout });
            await puzzlePage.locator(".puzzleDlcPlayButton").click({ timeout });
            const recommendation = puzzlePage.locator(".dialogInner").filter({ has: puzzlePage.locator("h1.title", { hasText: "Recommendation" }) });
            await recommendation.locator("button.bad:not(.timedButton)").click({ timeout });
            console.log("PASS: Puzzle DLC recommendation confirmed");
            const login = puzzlePage.locator(".dialogInner").filter({ hasText: "API Login" });
            await login.locator(".buttons button").first().click({ timeout });
            console.log("PASS: API login canceled");
            await puzzlePage.locator("#state_LoginState .dialogInner button.bad").click({ timeout });
            await puzzlePage.locator("#state_PuzzleMenuState .offlineNotice").waitFor({ state: "visible", timeout });
            await puzzlePage.locator("#state_PuzzleMenuState button.createPuzzle").waitFor({ state: "visible", timeout });
            assert.equal(await puzzlePage.locator("#state_PuzzleMenuState button.loadPuzzle").count(), 0);
            assert.deepEqual(puzzleRequests, [], "Offline menu must not request online puzzles");
            assert.deepEqual(puzzleErrors, []);
            assert.equal(await puzzlePage.evaluate(() => Boolean(window.APP_ERROR_OCCURED)), false);
            await puzzlePage.screenshot({ path: "web-test-results/puzzle-offline.png" });
            console.log("PASS: Puzzle DLC offline menu after canceling API login");
            await puzzlePage.locator("#state_PuzzleMenuState button.createPuzzle").click({ timeout });
            await gameStart(puzzlePage, "#state_PuzzleMenuState .dialogInner button.bad");
            assert.deepEqual(puzzleErrors, []);
            assert.equal(await puzzlePage.evaluate(() => Boolean(window.APP_ERROR_OCCURED)), false);
            await puzzlePage.screenshot({ path: "web-test-results/puzzle-editor.png" });
            console.log("PASS: offline puzzle editor reached running state");
        } catch (error) {
            await puzzleContext.pages()[0]?.screenshot({ path: "web-test-results/puzzle-failure.png" }).catch(() => {});
            throw error;
        } finally {
            await puzzleContext.close();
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
