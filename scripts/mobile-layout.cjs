// Serve the normal web build at the same URL as web-smoke.cjs.
// Playwright WebKit is engine coverage only. It is not Safari on iOS.
const { chromium, webkit, devices } = require(process.env.RUNNER_TEMP + "/web-smoke/node_modules/playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const url = "http://127.0.0.1:8080/shapez/";
const output = "web-test-results";
async function check(engine, scale) {
    const browser = await engine.launch();
    const name = engine.name() + "-" + scale;
    const page = await browser.newPage({
        userAgent: devices[engine === webkit ? "iPhone 13" : "Pixel 7"].userAgent,
        viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
        deviceScaleFactor: 2, locale: "en-US",
    });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(30000);
    const start = async selector => {
        const running = page.waitForEvent("console", { predicate: msg => msg.text().includes("GAME STARTED") });
        await page.locator(selector).tap();
        await running;
    };
    page.on("console", msg => {
        if (msg.text().includes("zero-duration")) console.log(name, msg.text());
    });
    try {
        await page.goto(url);
        await page.locator(".settingsButton").tap();
        await page.locator('[data-category-btn="userInterface"]').tap();
        const option = page.locator('[data-setting="uiScale"]');
        await option.tap();
        const saved = page.waitForEvent("console", { predicate: msg => msg.text().includes("Wrote app_settings.bin") });
        await page.locator('[data-optionvalue="' + (scale === 60 ? "super_small" : "scale_200") + '"]').tap();
        await saved;
        assert.equal(await option.innerText(), scale + "%");
        await page.reload();
        await start(".playButton");
        const row = page.locator("#ingame_HUD_TouchControls");
        await row.waitFor();
        for (const [width, height] of [[390,844], [390,685], [844,390], [844,330], [390,844]]) {
            await page.setViewportSize({ width, height });
            await page.waitForFunction(([w, h]) => {
                const canvas = document.querySelector("#ingame_Canvas");
                return canvas?.clientWidth === w && canvas.clientHeight === h;
            }, [width, height]);
            await page.waitForFunction(() => {
                const toolbar = document.querySelector("#ingame_HUD_BuildingsToolbar.visible");
                const tutorial = document.querySelector("#ingame_HUD_InteractiveTutorial");
                return toolbar && tutorial && [toolbar, tutorial].every(el =>
                    !el.getAnimations().some(a => a.playState === "running"));
            });
            await page.screenshot({ path: output + "/" + name + "-" + width + "x" + height + ".png" });
            const layout = await page.evaluate(() => {
                const bounds = id => document.querySelector("#ingame_HUD_" + id).getBoundingClientRect();
                const tutorial = bounds("InteractiveTutorial");
                const pins = bounds("PinnedShapes");
                const toolbar = bounds("BuildingsToolbar");
                const info = document.querySelector("#ingame_HUD_PinnedShapes .infoButton").getBoundingClientRect();
                const buttons = document.querySelectorAll("#ingame_HUD_TouchControls button");
                const lines = Array.from(buttons, button => {
                    const range = document.createRange();
                    range.selectNodeContents(button);
                    return new Set(Array.from(range.getClientRects(), rect => rect.top)).size;
                });
                return {
                    clear: tutorial.bottom <= pins.top + 1 || pins.bottom <= tutorial.top + 1 ||
                        tutorial.right <= pins.left + 1 || pins.right <= tutorial.left + 1,
                    above: tutorial.bottom <= toolbar.top + 1,
                    infoVisible: info.left >= pins.left - 1 && info.bottom <= pins.bottom + 1,
                    inside: toolbar.left >= -1 && toolbar.right <= innerWidth + 1,
                    lines,
                };
            });
            assert.deepEqual(layout, { clear: true, above: true, infoVisible: true, inside: true, lines: [1, 1] },
                name + " " + width + "x" + height + " " + JSON.stringify(layout));
            const boxes = await row.locator("button").evaluateAll(buttons => buttons.map(b => {
                const { x, y, width, height } = b.getBoundingClientRect();
                return { x, y, width, height, reachable: b.contains(document.elementFromPoint(x + width/2, y + height/2)) };
            }));
            assert.equal(boxes.length, 2);
            assert(boxes.every(b => b.width > 0 && b.height > 0 && b.reachable && b.x >= -1 && b.y >= -1 &&
                b.x + b.width <= width + 1 && b.y + b.height <= height + 1), JSON.stringify(boxes));
        }
        await page.locator("#ingame_HUD_GameMenu .settings").tap();
        await page.locator("#ingame_HUD_SettingsMenu.visible button.menu").tap();
        await page.locator(".continueButton").waitFor();
        await page.reload();
        await start(".continueButton");
        await row.waitFor();
        assert.deepEqual(errors, []);
        console.log("PASS", name, browser.version(), "resize, touch and save/resume");
    } catch (error) {
        await page.screenshot({ path: output + "/" + name + "-failed.png" }).catch(() => {});
        console.error(name, errors, error, await page.evaluate(() => ({
            touches: navigator.maxTouchPoints,
            hidden: document.querySelector("#ingame_HUD_TouchControls")?.hidden,
        })).catch(() => null));
        process.exitCode = 1;
    } finally {
        await browser.close();
    }
}
(async () => {
    await fs.mkdir(output, { recursive: true });
    for (const engine of [chromium, webkit]) {
        for (const scale of [60, 200]) await check(engine, scale);
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
