# Verification history

## 2026-12-17

Clean checkout started at main fb1717a6. Fetched web-port bfe74a26b73b56b04efff27345717acc61ccb107 matches [CI](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50026724386) and [benchmark](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50026724383). No open issues returned. PR #1 open, draft #2 separate. No deployment requested.

The original CE and web manager register imports before validation and may trim older saves. The original schema accepts any object. Save version 1010 and index 1002 are unchanged. Browser import now checks structure and entity consistency, refuses a full index, and commits the new file and index together. Browser deletion uses the same transaction. Ordinary new-game creation still uses CE trimming. Concurrent tabs and full deserialization are unresolved.

Local Node 22.24.0, Java 21, FFmpeg 8.1.2, Gulp 4.0.2, Rspack 1.7.2 and Playwright 1.66.0. npm ci installed under host Node 24.19.0. Ran node scripts/rendering-regression.cjs, npm run gulp -- build.web.full and RUNNER_TEMP=/tmp node scripts/web-smoke.cjs. Baseline failed the new import-error expectation. Patched Chromium passed malformed imports, forced rollback, valid retry, deletion rollback and resume, mobile and locales. Two 1,200-tick belt traces use unchanged engine code. No FPS comparison. ESLint reports pre-existing explicit any in browser_storage.ts and ts-ignore in savegame_manager.js.

[c7521f4c](https://github.com/RabbitKawai/web-shapez-community-edition/commit/c7521f4c1991a2a2f0e3ac8cc47929a5ffd83e47) passed [Web port CI](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50046723723). Changes cover browser_storage.ts, storage.ts, savegame_manager.js, both regression scripts, the branch trigger and project notes. The local Chromium suite logged 25 passes. The publish condition requires a web-port push. The inspected deployment tree still identifies bfe74a26. Live service and device performance were not tested.

Follow-up changes in main_menu.js, savegame_manager.js and English/Korean translations guard both entry points and disable browser index trimming. The first full-list smoke run confirmed import refusal but targeted the empty-menu play button. The populated menu uses .newGameButton. Updated the selector and retained byte comparisons for all 31 records. Removed the redundant suppression and narrowed browser storage return types. ESLint now passes on all four edited runtime files.

[84c2e8fe](https://github.com/RabbitKawai/web-shapez-community-edition/commit/84c2e8fef5a186bdfa1f5834c8e9e1f75ca62607) passed [Web port CI](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50048412184). build-web succeeded and publish-cloudflare-branch was skipped. The same local commands logged 26 browser passes including byte equality of all 31 records at capacity after both attempts. No speed change claimed.

Next reproduce conflicting index updates with two pages in one temporary browser context. Ordinary autosaves still write the body and metadata separately. Avoid rolling out a new conflict policy before testing stale writes, deletion and retry. Continue P1 with path split/merge and processor fixtures before changing movement.
