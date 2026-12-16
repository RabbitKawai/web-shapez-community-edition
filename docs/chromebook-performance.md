# Chromebook performance target

Reference: Galaxy Chromebook 2 360, Celeron N4500, 4 GB RAM, 2560 × 1600 display.
Goal: stable 30 FPS during ordinary factories, without changing simulation rules.
Low-spec mode defaults to enabled on every new web browser and on migration from older settings. Users may disable it under Settings > Performance > Low-spec mode. Desktop CE defaults to disabled. Preferences are persisted independently of game saves in app_settings.bin; do not sync this file with future cloud saves.
- Main canvas capped at 1,024,000 pixels (1280×800), DPR <= 1; logical viewport unchanged.
- No animated menu background on constrained devices.
- Free canvas cache bounded to 16 MiB on constrained devices, 64 MiB elsewhere.
- Release maintained canvas caches when leaving a game.
- CI checks simulated device hints, high DPR, resize, toggle persistence, landscape touch startup, and save/resume. These are not hardware benchmarks.
Next: benchmark repeatable factories of increasing size on the real Chromebook; record frame time percentiles, simulation time vs wall time, and memory after repeated sessions. Do not reduce simulation accuracy just to increase FPS.
Cloud saves remain deferred.

Mobile: original CE has touch handlers and pinch zoom but no officially supported mobile browser build. Treat touch operation and small-screen layouts as separate compatibility work. Do not claim full mobile support until building, deletion, rotation, menu navigation, and portrait/landscape have been tested.
