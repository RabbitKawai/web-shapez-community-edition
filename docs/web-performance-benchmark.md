# Web performance benchmark

This benchmark is independent of Web port CI and production publishing. It uses an instrumented, disposable build of the same engine. The production bundle has no benchmark hook or UI. Its IndexedDB database is named `shapez-ce-benchmark-v1`, separate from the normal game. Never deploy the benchmark artifact to the production Worker.

## Run

- GitHub Actions > Web performance benchmark > Run workflow > select web-port. Automatic runs after benchmark changes test 100, 1,000 and 5,000 buildings; manual runs default to all five sizes up to 25,000.
- Download `benchmark-results` for JSON and screenshots. Download `shapez-benchmark-site` for physical-device testing. Serve the extracted static directory via HTTP(S), preferably on a separate test origin; start a new regular game, choose size in the test panel, run, and download JSON. Start a fresh game for every measurement. Keep the tab visible and do not interact during the run.
- For local development use a disposable git worktree, install dependencies, run `SHAPEZ_BENCHMARK_BUILD=1 node scripts/benchmark/prepare.cjs`, then `npm run gulp -- build.web.full`. Never commit the generated source modifications or upload this build to production.

## Method

Each scenario adds exact multiples of 25 buildings (24 straight belts and one real trash sink per lane), plus the existing hub. Lanes are placed through the normal game placement API at a deterministic location and map seed. Prefilled belt items have valid spacing; a synthetic source calls the normal acceptance API before each simulation tick. This is a belt-and-trash transport workload, not a complete late-game factory. The camera is fixed at the same local dense area, native render resolution retained. Fresh context for each size, 3 s warmup and 10 s sample by default. Save is measured separately; autosave suppressed only during benchmark. The 2-core/4-GiB hints affect defaults but do not constrain runner CPU or RAM.

Report fields: observed draw FPS; frame-interval percentiles; CPU time spent in draw calls and logic ticks; actual simulation seconds per wall second; tick count per second; accepted items; approximate JS heap where available; estimated canvas buffer bytes (not true GPU VRAM); placement and save latency; exact canvas and viewport size, device hints and settings. FPS uses actual game draw signals, not a detached animation loop. Draw CPU time does not measure GPU completion. Feeding overhead affects throughput/FPS but is excluded from the logic tick timing.

## Comparison

Compare the same scenario, browser version, viewport/DPR, quality and tickrate settings, and device/CPU throttle. Repeat at least three times and compare median values and p95 frame interval. Do not treat headless cloud runner measurements as N4500 performance. A CPU slowdown factor is an approximate stress test, not a hardware emulator. Target 30 FPS and p95 frame interval near/below 33.3 ms on physical Chromebook in ordinary factories, with simulation ratio near 1.0 and no sustained memory growth. No fixed FPS CI gate until physical baseline and variance are known. Long soak, mixed processing, wires, camera movement, import and crash recovery remain separate follow-up scenarios.
