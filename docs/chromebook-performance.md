# Chromebook performance target

Reference: Galaxy Chromebook 2 360, Celeron N4500, 4 GB RAM, 2560 × 1600 display.
Goal: stable 30 FPS during ordinary factories, without changing simulation rules.
Initial browser profile: ChromeOS or hardwareConcurrency <= 2 or reported RAM <= 4 GB.
- Main canvas capped at 1,024,000 pixels (1280×800), DPR <= 1; logical viewport unchanged.
- No animated menu background on constrained devices.
- Free canvas cache bounded to 16 MiB on constrained devices, 64 MiB elsewhere.
- Release maintained canvas caches when leaving a game.
- CI checks simulated device hints, high DPR, resize, and save/resume. These are not hardware benchmarks.
Next: benchmark repeatable factories of increasing size on the real Chromebook; record frame time percentiles, simulation time vs wall time, and memory after repeated sessions. Do not reduce simulation accuracy just to increase FPS.
Cloud saves remain deferred.
