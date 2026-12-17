# Verification history

## 2026-12-17

Clean checkout started at main fb1717a6. Fetched web-port bfe74a26b73b56b04efff27345717acc61ccb107 matches [CI](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50026724386) and [benchmark](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50026724383). No open issues returned. PR #1 open, draft #2 separate. No deployment requested.

The original CE and web manager register imports before validation and may trim older saves. The original schema accepts any object. Save version 1010 and index 1002 are unchanged. Browser import now checks structure and entity consistency, refuses a full index, and commits the new file and index together. Browser deletion uses the same transaction. Ordinary new-game creation still uses CE trimming. Concurrent tabs and full deserialization are unresolved.

Local Node 22.24.0, Java 21, FFmpeg 8.1.2, Gulp 4.0.2, Rspack 1.7.2 and Playwright 1.66.0. npm ci installed under host Node 24.19.0. Ran node scripts/rendering-regression.cjs, npm run gulp -- build.web.full and RUNNER_TEMP=/tmp node scripts/web-smoke.cjs. Baseline failed the new import-error expectation. Patched Chromium passed malformed imports, forced rollback, valid retry, deletion rollback and resume, mobile and locales. Two 1,200-tick belt traces use unchanged engine code. No FPS comparison. ESLint reports pre-existing explicit any in browser_storage.ts and ts-ignore in savegame_manager.js.
