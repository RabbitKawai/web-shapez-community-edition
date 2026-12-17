# Web performance benchmark

This benchmark is independent of Web port CI and production publishing. It uses an instrumented, disposable build of the same engine. The production bundle has no benchmark hook or UI. Its IndexedDB database is named `shapez-ce-benchmark-v1`, separate from the normal game. Never deploy the benchmark artifact to the production Worker.

## Run

- GitHub Actions > Web performance benchmark > Run workflow > select web-port. Automatic and manual runs cover all five sizes up to 25,000; automatic runs repeat twice, manual defaults to three repetitions.
- Download `benchmark-results` for JSON and screenshots. Download `shapez-benchmark-site` for physical-device testing. Serve the extracted static directory via HTTP(S), preferably on a separate test origin; start a new regular game, choose size in the test panel, run, and download JSON. Start a fresh game for every measurement. Keep the tab visible and do not interact during the run.
- For local development use a disposable git worktree, install dependencies, run `SHAPEZ_BENCHMARK_BUILD=1 node scripts/benchmark/prepare.cjs`, then `npm run gulp -- build.web.full`. Never commit the generated source modifications or upload this build to production.

## Method

Each scenario adds exact multiples of 25 buildings (24 straight belts and one real trash sink per lane), plus the existing hub. Lanes are placed through the normal game placement API at a deterministic location and map seed. Prefilled belt items have valid spacing; a synthetic source calls the normal acceptance API before each simulation tick. This is a belt-and-trash transport workload, not a complete late-game factory. The camera is fixed at the same local dense area, native render resolution retained. Fresh context for each size, 3 s warmup and 10 s sample by default. Save is measured separately; autosave suppressed only during benchmark. The 2-core/4-GiB hints affect defaults but do not constrain runner CPU or RAM.

Report fields: observed draw FPS; frame-interval percentiles; CPU time spent in draw calls and logic ticks; actual simulation seconds per wall second; tick count per second; accepted items; approximate JS heap where available; estimated canvas buffer bytes (not true GPU VRAM); placement and save latency; exact canvas and viewport size, device hints and settings. FPS uses actual game draw signals, not a detached animation loop. Draw CPU time does not measure GPU completion. Feeding overhead affects throughput/FPS but is excluded from the logic tick timing.

## Comparison

Compare the same scenario, browser version, viewport/DPR, quality and tickrate settings, and device/CPU throttle. Repeat at least three times and compare median values and p95 frame interval. Do not treat headless cloud runner measurements as N4500 performance. A CPU slowdown factor is an approximate stress test, not a hardware emulator. Target 30 FPS and p95 frame interval near/below 33.3 ms on physical Chromebook in ordinary factories, with simulation ratio near 1.0 and no sustained memory growth. No fixed FPS CI gate until physical baseline and variance are known. Long soak, mixed processing, wires, camera movement, import and crash recovery remain separate follow-up scenarios.

## Baseline and first optimization

The original baseline (commit 2154053, Actions run 50009077801, one unthrottled run, 10 s per size) produced:

| Buildings | FPS | Frame p95 ms | Logic tick p95 ms | Simulation ratio | Save ms |
|---:|---:|---:|---:|---:|---:|
| 100 | 54.67 | 27.2 | 0.1 | 0.9959 | 554.3 |
| 1000 | 47.25 | 32.7 | 0.1 | 0.9968 | 448.8 |
| 5000 | 48.93 | 23.7 | 0.2 | 0.9998 | 521.0 |

These measurements suggest investigating rendering first; they do not identify a particular hot function or establish a hardware baseline. The first optimization reuses the original Canvas2D transform snapshot and native rotated DOMMatrix for consecutive belt sprites within one chunk. The original pixel rounding, atlas coordinates, animation frame, culling, draw order and context restoration are preserved. No cache persists across chunks or frames. A real browser canvas regression compares cached and uncached pixels under four fractional/whole camera transforms and all four rotations and checks exact transform restoration and read count. Performance gain is unverified until the new benchmark completes.

The clean benchmark is repeated independently. A separate additional run at the largest selected size instruments render stages and each logic system. Profile timings include instrumentation overhead and nested calls (e.g., belt sprites and resources are included in background), so do not sum overlapping stages or compare the profile FPS to clean measurements. Results include the render CPU p95 and the pixel regression results; the profile is stored separately in report.json.

## Second optimization: consecutive sprite rotation batching

Validated baseline bfc6423 (run 50011297955): two clean repetitions for each of five sizes, ~60 FPS, simulation ratio ~1.0; browser pixel checks passed. Largest-factory profile: belt sprites 1.038 ms/frame, belt items 0.261, map resources 0.147, HUD update 0.052, foreground 0.033. Belt sprites and resources are nested in background (1.208). Different hosted runner speeds mean the previous single-run FPS cannot be attributed entirely to the first optimization.

The belt chunk now retains the rotation transform across consecutive draws of the same angle, preserving draw order and original rounded atlas coordinates. It restores the original camera transform in finally, including on failure. Normal production code has no option to disable batching. The benchmark-only unbatched variant restores after each sprite while retaining the preceding matrix reuse. Four same-runner A/B pairs (two at configured slowdown, two at 4x, or two total if configured slowdown is 4x), alternating order, compare largest selected scenario with instrumentation. Clean results remain separate. Real straight/curved belt atlas sprites, mixed/grouped rotations and four camera transforms are checked for exact pixel equality; the actual new performance gain remains pending until CI reports. Slowdown does not emulate a specific Chromebook.
