# Verification history

## 2026-12-17

Clean checkout started at main fb1717a6. Fetched web-port bfe74a26b73b56b04efff27345717acc61ccb107 matches [CI](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50026724386) and [benchmark](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50026724383). No open issues returned. PR #1 open, draft #2 separate. No deployment requested.

The original CE and web manager register imports before validation and may trim older saves. The original schema accepts any object. Save version 1010 and index 1002 are unchanged. Browser import now checks structure and entity consistency, refuses a full index, and commits the new file and index together. Browser deletion uses the same transaction. Ordinary new-game creation still uses CE trimming. Concurrent tabs and full deserialization are unresolved.

Local Node 22.24.0, Java 21, FFmpeg 8.1.2, Gulp 4.0.2, Rspack 1.7.2 and Playwright 1.66.0. npm ci installed under host Node 24.19.0. Ran node scripts/rendering-regression.cjs, npm run gulp -- build.web.full and RUNNER_TEMP=/tmp node scripts/web-smoke.cjs. Baseline failed the new import-error expectation. Patched Chromium passed malformed imports, forced rollback, valid retry, deletion rollback and resume, mobile and locales. Two 1,200-tick belt traces use unchanged engine code. No FPS comparison. ESLint reports pre-existing explicit any in browser_storage.ts and ts-ignore in savegame_manager.js.

[c7521f4c](https://github.com/RabbitKawai/web-shapez-community-edition/commit/c7521f4c1991a2a2f0e3ac8cc47929a5ffd83e47) passed [Web port CI](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50046723723). Changes cover browser_storage.ts, storage.ts, savegame_manager.js, both regression scripts, the branch trigger and project notes. The local Chromium suite logged 25 passes. The publish condition requires a web-port push. The inspected deployment tree still identifies bfe74a26. Live service and device performance were not tested.

Follow-up changes in main_menu.js, savegame_manager.js and English/Korean translations guard both entry points and disable browser index trimming. The first full-list smoke run confirmed import refusal but targeted the empty-menu play button. The populated menu uses .newGameButton. Updated the selector and retained byte comparisons for all 31 records. Removed the redundant suppression and narrowed browser storage return types. ESLint now passes on all four edited runtime files.

[84c2e8fe](https://github.com/RabbitKawai/web-shapez-community-edition/commit/84c2e8fef5a186bdfa1f5834c8e9e1f75ca62607) passed [Web port CI](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50048412184). build-web succeeded and publish-cloudflare-branch was skipped. The same local commands logged 26 browser passes including byte equality of all 31 records at capacity after both attempts. No speed change claimed.

Next reproduce conflicting index updates with two pages in one temporary browser context. Ordinary autosaves still write the body and metadata separately. Avoid rolling out a new conflict policy before testing stale writes, deletion and retry. Continue P1 with path split/merge and processor fixtures before changing movement.

## 2026-12-17 — follow-up from b22299c6

### Save integrity

The original build reproduced two failures in temporary Playwright contexts. Interrupting the index request after an automatic body write left the body changed. Saving in a second stale tab overwrote a newer commit. Browser storage now compares the exact compressed index snapshot inside the write transaction and validates the target timestamp and name against the latest decoded index. New entries become visible with their first complete save. A conflict keeps the game open with an option to export recovery.bin. Initialization leaves an unreadable index untouched. Desktop storage, database names, save version 1010 and index version 1002 are unchanged.

Changed browser_storage.ts, storage.ts, savegame.js, savegame_manager.js, ingame.js, main_menu.js, preload.js, the English and Korean translations and web-smoke.cjs. Tested a forced index abort, independent tab import and rename, first-write quota exception, recovery download and reimport, corrupted index startup and existing regressions. This covers controlled failures and does not reproduce a physical power loss.

The upgraded connected factory exposed unstable repeated serialization. The original four-decimal floor changed 0.0003 to 0.0002. core/utils.js now returns exact four-decimal inputs unchanged and preserves flooring between them. rendering-regression.cjs covers 20,001 grid positions, signed values, intermediate values and curved belt path removal and merging. A subsequent 30-second save and resume matched 109 paths, 90 processor records, 48 ejectors and 6 constant signals. CE omits in-flight processor charges from its schema.

### Performance and compatibility

The 10,000-building mixed profile and rejected speed reuse experiment are in docs/web-performance-benchmark.md. scripts/benchmark/fixture.js, prepare.cjs and connected.cjs add isolated connected production checks. The first external-server soak stopped at 840 seconds after six completed saves. No compression worker request appeared on the server for the failed save. The exact cause was not captured. The replacement runner owns the server and records failed script requests.

WebKit 27.2 reproduced recursive Howler 2.2.3 playback after reload when a loaded HTML5 music track had duration zero. platform/sound.js skips that invalid playback. Normal tracks retain their existing loop behavior. Mobile layout checks target 60% and 200% scale. Updated the touch toolbar and ingame styles to avoid label wrapping and collisions with the pinned goal. Added Barlow OFL 1.1 to build assets via gulp/config.js. See docs/cloudflare-deployment.md for public checks.

Static checks used node_modules/.bin/tsc -p src/tsconfig.json --noEmit and ESLint on changed runtime sources. Compared with an archive of b22299c6 using the same dependencies and generated files, TypeScript diagnostics fell from 313 to 312. Fourteen existing ESLint errors remain in sound.js and ingame.js. No new diagnostics after comparing without line numbers.

Local Node 22.24.0 checks used node scripts/rendering-regression.cjs (19 passes), npm run gulp -- build.web.full, node scripts/web-smoke.cjs (29 passes) and node scripts/mobile-layout.cjs (Chromium 160 and WebKit 27.2 at 60% and 200%). The last two used RUNNER_TEMP=/tmp and the /shapez/ loopback server from web-ci.yml. Playwright 1.66.0 WebKit ran from a temporary copy with missing Ubuntu libraries extracted beside it. Screenshots and test measurements are under ignored web-test-results/. These engine checks do not certify physical iOS Safari or the N4500.

Three separate CONNECTED_PROFILE=1 node scripts/benchmark/connected.cjs samples each completed 366 sink charges in 15 s with 48 active processors, 41 sinks and six live networks. Frame interval P95 was 16.8 / 16.9 / 16.9 ms at about 60 FPS on this host. Belt CPU averaged 0.0451 / 0.0421 / 0.0458 ms per tick. The short isolated benchmark and profile are separate from the hour-long run.

### 2026-12-18 review of the sustained run

CONNECTED_SECONDS=3600 node scripts/benchmark/connected.cjs passed in the isolated Chromium 160 build with the server in the same Node process. 3,600.001 s elapsed, 216,006 ticks including setup, 30 automatic saves, 99,132 sink charges and 21,600 successful receiver checks. All 89 production and sink entities stayed active by the cumulative counter. Every sample interval showed deliveries and matching signals. The final manual save reloaded with all 109 paths, upgrades, 90 processor records, 48 ejector records and six constant signals matching. No page or save errors were reported.

Across 120 samples, JS heap estimates ranged from 12.7 to 17.1 MB and ended at 13.4 MB. DOM count was 131–132. The pooled and active canvas estimates summed to 2,560,224 bytes throughout, with 79 buffers created. These counts do not measure total browser memory or physical VRAM.

CONNECTED_CYCLES=8 node scripts/benchmark/connected.cjs passed separately with two test saves, map travel, viewport changes, 24 temporary belts per cycle and eight alternating resumes. No game canvas or benchmark panel remained after exit. After both slots existed, CDP reported 484 nodes and 132–133 listeners. Used JS heap after forced collection rose from 7,722,216 to 8,512,236 bytes. This warrants a longer test before drawing conclusions about retention. Bringing another headless page forward left document.hidden false. Actual browser background transitions are unverified. The first lifecycle harness used browser.newPage and could not open another page in that context. Switching to browser.newContext resolved the test setup.

### 2026-12-18 processor compatibility and repeated resumes

Savegame and SavegameInterface both use version 1010. ItemProcessorComponent.getSchema persists nextOutputSlot alone. In game/systems/item_processor.js the system dispatches production events when starting work, applies bonusTime, and moves completed items to queuedEjects when space permits. Restoring only inputSlots or replaying charge creation could lose blocked outputs or double-count production.

Keep 1010 unchanged. An optional versioned extension could preserve slot indices and items, inputCount, ordered charges with signed remaining times, bonusTime and pending outputs including preferred and required slots. Validate item references, finite times, slot bounds and queue sizes before applying any state. Restore before the first tick without replaying production events. Old saves lack these values and must retain CE defaults. The permissive outer schema cannot establish desktop preservation on resave. Before adoption, test old and new files in both directions including a desktop resave, blocked outputs, partial inputs and exact delivery ticks. Decide whether loss of extended state on desktop resave is acceptable or an incompatible version is needed. No migration was shipped.

A disposable CONNECTED_CYCLES=32 variant requested CDP frozen/active transitions. Two setup saves and 32 resumes completed without reported errors. Post-GC used heap grew from 7,729,504 bytes after setup to 8,678,952 at the end. The final eight samples ranged from 8,652,368 to 8,678,952 bytes with 489–491 nodes and 135 listeners. Growth slowed. This sample cannot rule out slow retention. Local reports are in web-test-results/benchmark/freeze-32.json and desktop-tabs.json. No visibility events were observed in the freeze probe. Disabling focus emulation and selecting full headless Chromium also left document.hidden false in all ten samples. A windowed browser is still needed.

### 2026-12-18 work branch checks

Commits e8ff8c48 (save integrity), 1fa8c06e (regression and benchmark coverage) and 68c2f1bb (mobile, audio and notices) reached [CI 50102250323](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50102250323). Regression tests, build and file checks passed. The 25-minute job timed out downloading WebKit dependencies from azure.archive.ubuntu.com before browser tests. The follow-up uses the Ubuntu archive in the runner mirror list and pins Playwright to the locally tested 1.66.0.

[CI 50108419896](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50108419896) passed for b2acedfd5d5963f07bfba56074714a4b324de8bb including both browsers and artifact uploads. Publishing was skipped. The runner reported a Node 20 deprecation warning for upload-artifact@v4.
