# Web port maintenance

Build from web-port on codex/* branches. Only push the work branch. Keep main, web-port, PR #1 and cloudflare-deploy intact. Publishing and access changes need separate approval.

Preserve CE visuals, fixed ticks, input ordering, Korean labels and independent settings. Keep resolution limiting opt-in. Keep puzzles disabled on web and accounts/cloud saves deferred. Preserve shapez-ce-web, browser-local settings and existing saves. Never log secrets or player files. Keep GPL notices and matching source.

Use Node 22, Java and FFmpeg. Run npm ci, node scripts/rendering-regression.cjs and npm run gulp -- build.web.full. Run node scripts/web-smoke.cjs and node scripts/mobile-layout.cjs with the server and RUNNER_TEMP layout in .github/workflows/web-ci.yml. Use an isolated worktree for benchmarks. Require deterministic simulation and pixel checks before optimizing. Report local, Actions, deployment and device evidence separately.
