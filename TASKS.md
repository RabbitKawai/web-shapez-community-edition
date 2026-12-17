# Verification queue

Use VERIFIED for the specific checks named below. Production and physical-device evidence are separate.

- VERIFIED P0 Reject malformed imports, roll back deletes and imports, and prevent automatic eviction at 30 saves.
- VERIFIED P0 Interrupt real autosave, retry, reject stale tab writes, export and reimport recovery data, preserve unrelated renames and refuse to replace an unreadable index.
- VERIFIED P0 Reload a synthetic upgraded factory and compare persisted belt, ejector, processor and constant-signal fields before the first tick. Test four-decimal save precision.
- IMPLEMENTED P0 Compatibility assessment recorded in PROGRESS.md. Verify a prototype with desktop CE before any format change.
- BLOCKED P0 Persisting transient processor state requires a decision on desktop round trips and save versioning.
- VERIFIED P1 Compare per-tick positions, spacing, flow, block/release, upgrades and curved path edits. The mixed A/B speed reuse candidate was not retained.
- VERIFIED P2–P3 Verify pixels and profile connected production and changing wires.
- VERIFIED P4 Run 60 minutes with automatic saves. Inspect heap, buffers, DOM and throughput, then verify the final save on reload.
- VERIFIED P4 Test map travel, viewport changes, 24-belt placement/removal and eight alternating resumes in a separate lifecycle test.
- BLOCKED P4 Headless tab switching left document.hidden false. Verify actual background visibility in a windowed browser.
- VERIFIED P4 Extend to 32 resumes. Last eight post-GC samples ranged from 8.65 to 8.68 MB. See PROGRESS.md for limitations.
- VERIFIED P5–P6 Verify portrait, landscape, viewport changes and extreme GUI scales in Chromium and WebKit.
- BLOCKED P5 Physical iOS/iPadOS Safari testing needs Apple devices.
- BLOCKED N4500 measurements require the target Chromebook.
- VERIFIED P7 Inspect public source access and asset notices. See docs/cloudflare-deployment.md for gaps.
- BLOCKED P7 Public distribution of the matching source needs a reviewed access decision. Confirm permissions for non-code assets before publication.
