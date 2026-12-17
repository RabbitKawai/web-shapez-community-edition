# Chromebook performance target

Reference: Galaxy Chromebook 2 360, Celeron N4500, 4 GB RAM, 2560 × 1600 display.
Goal: stable 30 FPS during ordinary factories, without changing simulation rules.
First-visit defaults use browser hints: <=2 logical cores or <=4 GB reported RAM enables reduced unused canvas cache and disabled menu animation; >=4 cores and >4 GB disables both; otherwise mobile/ChromeOS defaults to conservative settings. This is a heuristic, not a benchmark. Render resolution limiting is always off by default, regardless of hardware. The v35 migration resets the old automatically applied resolution cap once, removes the master preset, and preserves the independent cache and animation preferences. All three options are independent. Preferences are persisted locally in app_settings.bin; do not sync this file with future cloud saves.
- Optional render-resolution cap: at most 1,024,000 pixels (1280×800), DPR <= 1; logical viewport unchanged.
- No animated menu background on constrained devices.
- Free canvas cache bounded to 16 MiB on constrained devices, 64 MiB elsewhere.
- Release maintained canvas caches when leaving a game.
- CI checks simulated device hints, high DPR, resize, toggle persistence, landscape touch startup, and save/resume. These are not hardware benchmarks.
Next: benchmark repeatable factories of increasing size on the real Chromebook; record frame time percentiles, simulation time vs wall time, and memory after repeated sessions. Do not reduce simulation accuracy just to increase FPS.
Cloud saves remain deferred.

Mobile: original CE has touch handlers and pinch zoom but no officially supported mobile browser build. Treat touch operation and small-screen layouts as separate compatibility work. Do not claim full mobile support until building, deletion, rotation, menu navigation, and portrait/landscape have been tested.

## Rendering overhead reduction

- Track registered canvases in a Map rather than linearly searching the active array on free; free buckets use exact dimensions and remove empty keys immediately.
- Remove empty maintained-cache groups after garbage collection.
- Invalidate each affected map chunk once on entity change, including the original inclusive boundary and negative coordinates.
- Reuse the belt drawing stack array within each draw call instead of allocating a new array for each flush; drawing and buffer generation consume it synchronously.
These are structural optimizations, not measured FPS claims. The tests check cache reuse, chunk coverage and belt stack flushing; real-device profiling is still required.

## Touch and hybrid input

Touch-capable desktop devices and mobile devices use the same game rules. Single-finger taps commit on release; a drag starts after a 6 CSS-pixel threshold; a pinch cancels any in-progress drag without committing a direction-locked placement or mass selection. Previously placed buildings are not rolled back. Remaining fingers after a pinch do not trigger building actions. Erase mode deletes by tap or drag; on-screen rotate and erase controls sit above the active building toolbar; use the existing game settings button for the menu. Chrome compatibility mouse events are distinguished from real mouse input using sourceCapabilities with a short fallback on other engines. Native scrolling/zoom is disabled only on the game canvas. Mobile portrait layout and full keyboard-free feature parity remain unverified.

## Additional rendering improvements

Cache immutable grid CanvasPattern objects per drawing context; correct FPS elapsed-time measurement and numerical trimmed tick-duration averaging, without changing simulation tickrate. Regression tests check exact-size buffers, chunk coverage, belt draw grouping, grid pattern reuse and touch gesture dispatch. Browser tests exercise the new touch controls and a pinch/cancel sequence. Performance gains are not quantified until device benchmarks are collected.

## Mobile interface and placement refinement

The existing browser-local GUI scale is now displayed as a percentage, with choices from 60% to 200%; the original scale IDs remain valid. The HTML viewport uses device width. Main menu, settings, chooser dialogs and touch toolbars accommodate small screens and larger GUI settings. Touch buttons use the regular grey interface palette and a horizontal row with rotate, erase and a rotation-direction indicator. Touch previews snap to tiles. Ordinary selected buildings and blueprints follow the active finger and are committed on release; conveyor belts use the original continuous placement path, and erase mode supports continuous deletion. The 6 CSS-pixel drag threshold prevents a first finger down from prematurely editing during a pinch. Pinch, cancelled gestures and changed selections suppress the commit. Mouse drag placement remains unchanged. The existing game placement validator and save format are preserved.

## Touch context actions and HUD spacing

A stationary 550 ms hold on the game canvas without an active building/blueprint or erase mode opens a scrollable action chooser at the held world position. Movement beyond 6 CSS pixels, additional fingers, release, cancellation, or leaving the game cancels the timer. The menu delegates marker creation/editing, hub navigation, pipette, area selection, copy/cut/delete/clear, last-blueprint paste, and layer switching to existing game actions; unlock and confirmation rules still apply. Select area arms the next touch drag, then long-press again for available selection actions. A ResizeObserver tracks the active toolbar height so tutorial and information panels reserve space above it. The menu is a native game dialog, not a floating browser context menu.

## Touch HUD refinements

The touch toolbar is ordered direction, rotate, erase and shares its translucent surface with the building rows. Real mouse movement/clicks or keyboard game input hide the touch-only row; a subsequent touch restores it. Compatibility mouse events from touch and text entry in forms do not change the input mode. Switching to mouse/keyboard clears touch-only erase and area-selection modes. Notification placement reserves the measured active toolbar height. Context-menu labels and GUI scale descriptions are concise; settings remain browser-local.
