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

## Third optimization: bounded fixed-step catch-up

The completed second-stage comparison (run 50012902191) showed belt sprite CPU time 1.229 -> 0.601 ms/frame at normal speed and 3.804 -> 2.063 ms/frame at 4x slowdown. However, 4x FPS remained about 16 and simulation ratio about 0.55. The earlier queue clamps time to three steps at 60 Hz (50 ms); a frame every 62.5 ms loses time, and floating-point subtraction can leave only two executable steps. This is a scheduling limitation even if logic itself is relatively cheap.

Foreground web games now retain up to 250 ms of pending simulation time, execute at most eight ticks at 60 Hz (proportionally scaled at higher configured rates) and yield between ticks after a 12 ms soft CPU budget. Every completed tick uses the original fixed delta; no tick skipping within the processed interval, time dilation, lower refresh rate, or changes to simulation rules. The oldest elapsed time beyond the cap is still discarded to avoid unbounded catch-up. A long individual tick may exceed the soft limit. Pause clears the backlog; visibility changes discard the transition interval to avoid double-counting worker/rAF clocks. Background scheduling and native queue limits remain as before (apart from the web visibility transition); no save schema change.

The scheduler regression compares exact tick counts and deterministic state over 10 seconds at 30/60/120/240 Hz and 10/16/20/30/60 FPS with cheap ticks. It also tests time cap, CPU yielding, pause, invalid delta, visibility transition and original native behavior. Same-runner legacy/bounded A/B at normal and 4x slowdown now replaces the previous renderer A/B (whose measured result is recorded above). Both use batched rendering and identical lightweight measurements, without per-system profiling overhead. A separate 4x profile remains. Reports include discarded elapsed milliseconds, incoming callback intervals, ticks per callback and residual backlog to distinguish scheduler limits from insufficient CPU. No physical-device gain claimed until measured.

## Fourth optimization: conservative offscreen belt item culling

Scheduler A/B run 50016475436 succeeded (production CI 50016475469 also passed). At 4x CPU slowdown, 25k buildings, mean of two repetitions: simulation ratio 0.3435 -> 1.0004, discarded time ratio 0.6571 -> 0, FPS 10.31 -> 10.02. At native speed simulation remained near 1.0. This validates the scheduling limitation independently of render FPS; it does not establish physical Chromebook performance.

The regular item renderer now rejects an entire native belt tile when its center plus a conservative half-tile/tolerance/item-radius margin cannot intersect the viewport. It advances item spacing in the original order and flushes the preceding visible stack, skipping only unnecessary coordinate transforms and individual clipping checks. Fully visible paths bypass the preliminary tile test. The exact per-item clipping rule, grouping, sprite order and simulation are unchanged; simplified rendering is unchanged. Regression coverage compares actual curved/straight geometry, negative coordinates, all four rotations, edge positions, mixed items, exact stack positions and unchanged path state; the browser fixture compares actual engine item stacks. The benchmark keeps the original 24-belt baseline and adds paired long lanes (124 belts + one sink) at native and 4x slowdown, using the largest requested size divisible by 125. Both comparison arms have identical profiling wrappers. Scheduler remains bounded in both arms. New performance benefit is unverified until results complete.

## Mixed factory baseline

The fourth optimization passed production CI (50019082388) and benchmark (50019082462); long-path item CPU time 0.370 -> 0.329 ms/frame at normal speed and 1.200 -> 1.202 ms/frame at 4x, no demonstrated stress FPS gain. Next, retain the short-lane baseline and measure a distinct mixed workload in the isolated build. No production engine code changes in this stage.

Mixed factories use 25-entity independent modules, cycling through cutter, rotator, mixer, stacker, painter, and a constant-signal/wire/display module. Every processor has normal input and output belt paths, output sinks, and synthetic sources providing the correct shape/color through the native belt acceptance API. Signals change at fixed tick intervals. The fixture checks exact entity/path counts, connected destinations, every machine and sink processing at least one charge during the sample, and every display receiving its provider's signal with no conflict. The measured sink charges and charges per processor type verify live workloads, not just static structures. Regular layer rendering only; this does not benchmark wire layer drawing or complex logic gates. The camera remains at a representative first module; not all buildings visible. Mixed benchmark sizes 1000, 5000, 10000 (25k is still transport-only), 12s warmup and at least 15s sample, at native and 4x CDP slowdown with separate system profiling at the largest mixed size. Use the test panel's Mixed factory selector on a fresh game for physical-device measurements. Save timing is not a save/load integrity claim. Performance conclusions pending completed runs; CPU throttle is not a physical hardware model.

## Mixed baseline and fifth optimization: resource tile-range clipping

Mixed run 50023270636 and CI 50023282374 passed. At 4x slowdown, two-run mean FPS for 1k/5k/10k buildings: 27.63/27.02/25.01, simulation ratio near 1.0. All 334 processors, 401 sinks and 66 wire networks active in the 10k fixture. The 10k 4x profile measured belt logic 1.065 ms/tick, processor logic 0.278 ms/tick, map resources 1.012 ms/frame. This is an independent-module workload, not a complete connected factory; renderer fixed near the first module.

Web high-quality resource rendering now scans only the chunk tile range that can intersect the visible rectangle, with a conservative full item-diameter overscan. Original per-icon clipping, coordinates, occupancy checks, draw order, background and quality remain unchanged. Native/modded edition defaults to the old scan; low-quality patch rendering is untouched. No persistent caches or save changes. Normal CI compares visible draw commands and state; isolated benchmark compares actual color and shape pixels at three fractional/edge views. Largest mixed scenario compares bounded and legacy scan at native and 4x slowdown, with two repetitions in alternating order and equal profiling overhead. No performance claim until the paired results are available. Belt simulation algorithm remains unchanged pending deterministic state-equivalence work.

## Connected production and save checks

From the disposable benchmark checkout prepared above, run `node scripts/benchmark/connected.cjs` with the same RUNNER_TEMP as the other runner. It serves build/ on an ephemeral loopback port and refuses a bundle without the isolated database marker. The browser starts in a fresh profile. CI runs 30 seconds. Use `CONNECTED_SECONDS=3600 node scripts/benchmark/connected.cjs` for an hour. Keep the runner alive until the resume check finishes.

The 1,000-building fixture routes both cutter outputs through separate rotators and then to trash. It uses the normal placement, processing, transport and three belt upgrades with synthetic feed items. Six wire networks switch color every 60 ticks. Check all 89 machines and sinks for activity, delivered items and signal propagation. The sensor counts matching receiver values before each requested switch. A fixed camera stays at zoom 1. No automatic save override or frame history is used. Heap samples are browser estimates and buffer accounting excludes other GPU allocations.

Inspect `benchmark-results/connected-<seconds>.json` and the matching PNG. The last manual save is followed by reload and resume. Before the first tick, compare serialized belt paths, upgrade levels, processor output slots, ejector states and constant signals with the stored dump. The upstream ItemProcessor schema persists nextOutputSlot only. Inputs and ongoing charges cannot be recovered from this format. Preserve version 1010 unless a migration is designed and tested. Repeated map travel, background suspension and save switching need separate coverage.

## Shared belt speed experiment, 2026-12-17

A disposable variant computed belt movement once per system update and passed it to paths. The unchanged baseline and variant were profiled in one isolated Chromium 160 build with 10,000 mixed buildings, 12 s warmup and 15 s measurement. Order was AB, BA, AB at each rate. The viewport was 1280×800 at DPR 2, zoom 1, native textures and 60 Hz. Ryzen 5 7500F with 2-core and 4 GiB hints. A separate stability test was active, so scheduling noise is possible.

| CPU | Baseline ms/tick | Shared ms/tick | Profiled FPS, baseline / shared |
|---|---|---|---|
| Native | 0.2803, 0.2936, 0.2862 | 0.2571, 0.2553, 0.2636 | 60.00 / 60.00 |
| 4× slowdown | 0.7127, 0.7497, 0.7390 | 0.7602, 0.6615, 0.7757 | 32.34 / 32.82 |

All 12 arms activated 334 processors and 66 networks. Simulation ratios stayed within 0.1% of real time. The candidate slowed two of three throttled pairs and the mean difference at 4× was 0.0013 ms/tick. No production movement change was retained. These instrumented runs do not establish a frame-rate gain or Chromebook performance.

For an instrumented 12 s warmup and 15 s sample with connected cutter and rotator paths, run `CONNECTED_PROFILE=1 node scripts/benchmark/connected.cjs`. This uses default upgrades and the normal profiling harness. Use separate runs to check timing variability. For a lifecycle diagnostic, run `CONNECTED_CYCLES=8 node scripts/benchmark/connected.cjs`. It alternates two saves, moves the camera, changes zoom, places and removes temporary belts, switches pages and checks the menu after game teardown. It explicitly requests Chromium garbage collection only after exiting each game. Inspect the hidden field before interpreting a page switch as a background transition.

For an actual visibility diagnostic, use `CONNECTED_VISIBILITY=1 node scripts/benchmark/connected.cjs` on a display with a window manager (Xvfb and Xfwm were used locally). Use a dedicated temporary installation of Playwright 1.66.0 in `$RUNNER_TEMP/web-smoke`. That version enables focus emulation in its own CDP session, keeping `document.hidden` false even when switching tabs. In the temporary diagnostic installation only, change the single `this._client.send("Emulation.setFocusEmulationEnabled", { enabled: true })` call in `node_modules/playwright-core/lib/coreBundle.js` to `{ enabled: false }`. Verify the replacement applies exactly once. The normal CI browser tooling uses the stock package.

The diagnostic uses a fresh profile and the separate benchmark database. It removes Playwright's switches disabling background timer throttling, occluded-window backgrounding and renderer backgrounding. It requires real `document.hidden` transitions, runs the connected factory hidden for 130 seconds so a normal autosave can occur, checks deliveries, signals, and tick bounds while hidden and after returning, and compares the final persisted fields on reload. Inspect `benchmark-results/connected-visibility.json` for the event sequence, hidden elapsed time, tick counts and autosaves. An absent hidden transition fails the run. Mobile OS suspension and actual device power behavior require separate tests.
