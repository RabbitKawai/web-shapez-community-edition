// Copied into src/js/game ONLY by the isolated benchmark build script.
import { globalConfig } from "../core/config";
import { getBufferStats } from "../core/buffer_utils";
import { gMetaBuildingRegistry } from "../core/global_registries";
import { Vector } from "../core/vector";
import { Rectangle } from "../core/rectangle";
import { StaticMapEntityComponent } from "./components/static_map_entity";
import { Loader } from "../core/loader";
import { ORIGINAL_SPRITE_SCALE } from "../core/sprites";
import { MetaBeltBuilding } from "./buildings/belt";
import { BeltPath } from "./belt_path";
import { MetaTrashBuilding } from "./buildings/trash";
import { defaultBuildingVariant } from "./meta_building";

const SIZES = [100, 1000, 5000, 10000, 25000];
const SEED = 42017;
const LANE_LENGTH = 24;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const requireTest = (condition, message) => { if (!condition) throw new Error(message); };

function summarize(samples) {
    const sorted = samples.slice().sort((a, b) => a - b);
    const percentile = p => sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] : null;
    return {
        count: sorted.length,
        mean: sorted.length ? sorted.reduce((a, v) => a + v, 0) / sorted.length : null,
        p50: percentile(0.50), p95: percentile(0.95), p99: percentile(0.99), max: percentile(1)
    };
}

function snapshot(root) {
    return {
        jsHeapBytes: performance.memory?.usedJSHeapSize ?? null,
        canvasBuffers: getBufferStats(),
        entities: root.entityMgr.entities.size,
        beltPaths: root.systemMgr.systems.belt.beltPaths.length,
        beltItems: root.systemMgr.systems.belt.beltPaths.reduce((n, p) => n + p.items.length, 0)
    };
}

function createFixture(root, buildings, laneLength = LANE_LENGTH) {
    requireTest(root.entityMgr.entities.size === 1 && root.gameMode.hasHub(),
        "Start a fresh regular game in this benchmark-only build.");
    const started = performance.now();
    root.map.seed = SEED;
    const belt = gMetaBuildingRegistry.findByClass(MetaBeltBuilding);
    const trash = gMetaBuildingRegistry.findByClass(MetaTrashBuilding);
    const place = (building, x, y, rotation) => {
        const entity = root.logic.tryPlaceBuilding({
            origin: new Vector(x, y), rotation, originalRotation: rotation,
            rotationVariant: 0, variant: defaultBuildingVariant, building
        });
        requireTest(entity, "Fixture placement failed at " + x + "," + y);
    };
    const lanes = buildings / (laneLength + 1);
    requireTest(Number.isInteger(lanes), "Factory size must divide into complete lanes");
    root.logic.performBulkOperation(() => {
        for (let lane = 0; lane < lanes; lane++) {
            const group = Math.floor(lane / 8);
            const x = 128 + (group % 8) * (laneLength + 4);
            const y = 128 + Math.floor(group / 8) * 20 + (lane % 8) * 2;
            // Build from sink towards source so the normal belt resolver connects the path.
            place(trash, x + laneLength, y, 0);
            for (let i = laneLength - 1; i >= 0; i--) place(belt, x + i, y, 90);
        }
    });
    const paths = root.systemMgr.systems.belt.beltPaths;
    requireTest(root.entityMgr.entities.size === buildings + 1, "Unexpected entity count");
    requireTest(paths.length === lanes, "Expected " + lanes + " separate belt paths, got " + paths.length);
    const item = root.shapeDefinitionMgr.getShapeItemFromShortKey("CuCuCuCu");
    // Initialize valid, non-compressed spacings (sum equals path length).
    // Subsequent motion, ejection and processing use the unmodified engine.
    const step = globalConfig.itemSpacingOnBelts * 2;
    for (const path of paths) {
        requireTest(path.entityPath.length === laneLength && path.boundAcceptor,
            "Fixture belt must lead to a real trash acceptor");
        path.clearAllItems();
        path.spacingToFirstItem = step / 2;
        let distance = path.spacingToFirstItem;
        while (distance + step <= path.totalLength) {
            path.items.push([step, item]);
            distance += step;
        }
        path.items.push([Math.max(0, path.totalLength - distance), item]);
        const total = path.spacingToFirstItem + path.items.reduce((n, p) => n + p[0], 0);
        requireTest(Math.abs(total - path.totalLength) < 0.001, "Invalid fixture spacing");
    }
    root.camera.desiredCenter = null;
    root.camera.desiredZoom = null;
    root.camera.center = new Vector(140, 131).multiplyScalar(globalConfig.tileSize);
    root.camera.zoomLevel = 1;
    root.camera.clampZoomLevel();
    root.camera.clampToBounds();
    root.queue.requireRedraw = true;
    return { paths, item, setupMs: performance.now() - started };
}

// Compare actual engine-produced stacks at several viewport positions without
// modifying items or invoking the draw buffer. Exact positions and order matter.
function verifyItemCulling(root, paths) {
    const views = [root.camera.getVisibleRect(), new Rectangle(128 * globalConfig.tileSize,
        128 * globalConfig.tileSize, globalConfig.tileSize, globalConfig.tileSize),
        new Rectangle(140 * globalConfig.tileSize + globalConfig.defaultItemDiameter,
            130 * globalConfig.tileSize, 1, globalConfig.tileSize * 4)];
    let checks = 0;
    for (const path of paths.slice(0, 16)) {
        const original = path.drawDrawStack;
        try {
            for (const visibleRect of views) {
                const record = cull => {
                    const stacks = [];
                    path.drawDrawStack = (stack, _params, prop) => {
                        if (stack.length) stacks.push([prop, stack.map(([p, item]) =>
                            [p.x, p.y, item.getItemType(), item.serialize()])]);
                    };
                    path.draw({ visibleRect }, cull);
                    return JSON.stringify(stacks);
                };
                requireTest(record(false) === record(true), "Belt item culling changed visible item stacks");
                checks++;
            }
        } finally {
            path.drawDrawStack = original;
        }
    }
    return { checks, identicalStacks: true };
}

// Validate exact pixel output and restored canvas transforms using the real
// browser Canvas2D implementation, including fractional DPR/zoom and all rotations.
function verifyPixelAlignment() {
    const matrices = [
        [1, 0, 0, 1, 117.5, 121.5],
        [1.37, 0, 0, 1.37, 108.25, 113.75],
        [2.25, 0, 0, 2.25, 128.5, 134.5],
        [0.73, 0, 0, 0.73, 110.4, 102.9],
    ];
    const counts = { uncached: { reads: 0, rotations: 0, restores: 0 },
        cached: { reads: 0, rotations: 0, restores: 0 },
        batched: { reads: 0, rotations: 0, restores: 0 } };
    const render = (transform, mode, mixed) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext("2d");
        ctx.setTransform(...transform);
        const originalGetTransform = ctx.getTransform.bind(ctx);
        const initial = originalGetTransform();
        const initialValues = [initial.a, initial.b, initial.c, initial.d, initial.e, initial.f];
        const originalRotate = ctx.rotate.bind(ctx);
        const originalSet = ctx.setTransform.bind(ctx);
        ctx.getTransform = () => { counts[mode].reads++; return originalGetTransform(); };
        ctx.rotate = angle => { counts[mode].rotations++; return originalRotate(angle); };
        ctx.setTransform = (...args) => { counts[mode].restores++; return originalSet(...args); };
        const params = { context: ctx, visibleRect: new Rectangle(-1000, -1000, 2000, 2000),
            desiredAtlasScale: ORIGINAL_SPRITE_SCALE };
        const cache = mode === "uncached" ? null : {
            transform: null, matrices: [], batch: mode === "batched", activeRotation: null
        };
        // Real atlas sprite (including transparent/curved portions).
        const sprites = ["forward", "left", "right"].map(dir => Loader.getSprite("sprites/belt/built/" + dir + "_0.png"));
        try {
            for (let i = 0; i < 16; i++) {
                const component = Object.create(StaticMapEntityComponent.prototype);
                component.origin = new Vector(i % 4 - 2, Math.floor(i / 4) - 2);
                component.rotation = (mixed ? i % 4 : Math.floor(i / 4)) * 90;
                component.getTileSize = () => new Vector(1, 1);
                component.drawSpriteOnBoundsClipped(params, sprites[i % 3], 0, null, true, cache);
                if (mode !== "batched") {
                    const actual = originalGetTransform();
                    requireTest([actual.a, actual.b, actual.c, actual.d, actual.e, actual.f].every((v, j) => v === initialValues[j]),
                        "Pixel-aligned draw did not restore canvas transform");
                }
            }
        } finally {
            if (cache?.activeRotation != null) ctx.setTransform(cache.transform);
        }
        const actual = originalGetTransform();
        requireTest([actual.a, actual.b, actual.c, actual.d, actual.e, actual.f].every((v, j) => v === initialValues[j]),
            "Batched draw did not restore canvas transform");
        return ctx.getImageData(0, 0, 256, 256).data;
    };
    for (const transform of matrices) {
        for (const mixed of [false, true]) {
            const oldPixels = render(transform, "uncached", mixed);
            requireTest(oldPixels.some(value => value !== 0), "Pixel test drew no visible sprite");
            for (const mode of ["cached", "batched"]) {
                const newPixels = render(transform, mode, mixed);
                requireTest(oldPixels.every((value, index) => value === newPixels[index]), "Pixel alignment changed: " + mode);
            }
        }
    }
    requireTest(counts.cached.reads === 8 && counts.uncached.reads === 128 && counts.batched.reads === 8,
        "Transform cache did not eliminate repeated native reads");
    requireTest(counts.batched.rotations === 80 && counts.batched.restores === 8 &&
        counts.cached.rotations === 128 && counts.cached.restores === 128,
        "Unexpected batch transform count");
    return { cases: 128, uncachedReads: counts.uncached.reads, cachedReads: counts.cached.reads,
        transformCounts: counts, identicalPixels: true };
}

export function installWebBenchmark(core) {
    const root = core.root;
    let used = false;
    const panel = document.createElement("div");
    Object.assign(panel.style, {
        position: "fixed", zIndex: 10000, top: "4px", left: "4px",
        background: "#20252d", color: "white", padding: "6px", font: "12px sans-serif",
        pointerEvents: "auto", maxWidth: "90vw"
    });
    panel.id = "shapez-benchmark-panel";
    const label = document.createElement("span");
    label.textContent = "TEST BUILD · ";
    const select = document.createElement("select");
    for (const size of SIZES) {
        const option = document.createElement("option");
        option.value = String(size); option.textContent = size + " buildings";
        select.appendChild(option);
    }
    const runButton = document.createElement("button");
    runButton.textContent = "Run benchmark";
    const status = document.createElement("span");
    panel.append(label, select, runButton, status);
    document.body.appendChild(panel);

    async function run({ buildings = 1000, warmupMs = 3000, sampleMs = 10000, saveTest = true, profile = false, variant = "batched", scheduler = "bounded", itemCulling = "tile", laneLength = LANE_LENGTH } = {}) {
        requireTest(!used, "Create a fresh game for each benchmark.");
        requireTest(SIZES.includes(buildings), "Unsupported factory size");
        requireTest(variant === "batched" || variant === "unbatched", "Unsupported render variant");
        requireTest(scheduler === "bounded" || scheduler === "legacy", "Unsupported scheduler");
        requireTest(itemCulling === "tile" || itemCulling === "legacy", "Unsupported item culling");
        requireTest([LANE_LENGTH, 124].includes(laneLength), "Unsupported lane length");
        requireTest(Number.isFinite(warmupMs) && warmupMs >= 1000 && warmupMs <= 60000, "Invalid warmup");
        requireTest(Number.isFinite(sampleMs) && sampleMs >= 2000 && sampleMs <= 3600000, "Invalid sample duration");
        requireTest(!document.hidden && !root.hud.shouldPauseGame(), "Keep game visible and unpaused.");
        used = true;
        runButton.disabled = true;
        panel.hidden = true;
        // Only the isolated database can be written. Exclude automatic saves
        // from the timed interval; measure a real save afterwards.
        const originalAutosave = root.automaticSave.update;
        const originalTick = core.boundInternalTick;
        const originalDraw = core.draw;
        const originalCatchup = root.time.usesWebCatchup;
        const originalAddBudget = root.time.internalAddDeltaToBudget;
        const originalPerformTicks = root.time.performTicks;
        const originalAlignedDraw = StaticMapEntityComponent.prototype.drawSpriteOnBoundsClipped;
        const originalPathDraw = BeltPath.prototype.draw;
        let measuring = false, drawn = false, lastFrame = null, invalid = false;
        let accepted = 0;
        const ticks = [], draws = [], intervals = [];
        const callbackDeltas = [], callbackTicks = [], backlog = [];
        let incomingMs = 0, discardedMs = 0;
        const stageTotals = {};
        const restoreStages = [];
        const instrument = (obj, method, name) => {
            if (!obj || typeof obj[method] !== "function") return;
            const original = obj[method];
            stageTotals[name] = { calls: 0, totalMs: 0 };
            obj[method] = function (...args) {
                if (!measuring) return original.apply(this, args);
                const start = performance.now();
                try { return original.apply(this, args); }
                finally {
                    stageTotals[name].calls++;
                    stageTotals[name].totalMs += performance.now() - start;
                }
            };
            restoreStages.push(() => { obj[method] = original; });
        };
        const onDraw = () => { drawn = true; };
        const onHidden = () => { if (document.hidden) invalid = true; };
        const alive = () => core.root === root && !window.APP_ERROR_OCCURED;
        root.automaticSave.update = () => {};
        document.addEventListener("visibilitychange", onHidden);
        try {
            const pixelAlignment = verifyPixelAlignment();
            // Scheduler A/B changes only the queue policy. Both arms use the
            // same production render code and the same measurement wrappers.
            root.time.usesWebCatchup = () => scheduler === "bounded" && originalCatchup.call(root.time);
            root.time.internalAddDeltaToBudget = function (delta, catchup) {
                const before = this.logicTimeBudget;
                originalAddBudget.call(this, delta, catchup);
                if (measuring) {
                    incomingMs += delta;
                    discardedMs += Math.max(0, before + delta - this.logicTimeBudget);
                }
            };
            root.time.performTicks = function (delta, update) {
                const before = ticks.length;
                const result = originalPerformTicks.call(this, delta, update);
                if (measuring) {
                    callbackDeltas.push(delta);
                    callbackTicks.push(ticks.length - before);
                    backlog.push(this.logicTimeBudget);
                }
                return result;
            };
            // Benchmark-only switch: compare exactly the preceding production
            // implementation (matrix cache, per-sprite restore) with batching.
            if (profile) {
                // Both compared variants pay the same instrumentation/wrapper cost.
                StaticMapEntityComponent.prototype.drawSpriteOnBoundsClipped = function (...args) {
                    if (args[5]) args[5].batch = variant === "batched";
                    return originalAlignedDraw.apply(this, args);
                };
            }
            const { paths, item, setupMs } = createFixture(root, buildings, laneLength);
            const cullingCheck = verifyItemCulling(root, paths);
            if (profile) {
                // Both A/B arms pay the same wrapper overhead.
                BeltPath.prototype.draw = function (params) {
                    return originalPathDraw.call(this, params, itemCulling === "tile");
                };
            }
            if (profile) {
                const systems = root.systemMgr.systems;
                instrument(root.map, "drawBackground", "background");
                instrument(systems.belt, "drawChunk", "beltSprites");
                instrument(systems.mapResources, "drawChunk", "mapResources");
                instrument(systems.belt, "drawBeltItems", "beltItems");
                instrument(root.map, "drawForeground", "foreground");
                instrument(root.map, "drawOverlay", "overview");
                instrument(root.hud, "update", "hudUpdate");
                instrument(root.hud, "draw", "hudWorldDraw");
                instrument(root.hud, "drawOverlays", "hudOverlayDraw");
                // Individual system costs are inclusive CPU timings; not GPU time.
                for (const id of root.systemMgr.systemUpdateOrder) {
                    instrument(systems[id], "update", "logic:" + id);
                }
            }
            root.signals.gameFrameStarted.add(onDraw);
            core.boundInternalTick = () => {
                // Deterministic synthetic supply; injection uses the real belt acceptance API.
                for (const path of paths) if (path.tryAcceptItem(item) && measuring) accepted++;
                const start = performance.now();
                const ok = originalTick();
                if (measuring) ticks.push(performance.now() - start);
                return ok;
            };
            core.draw = function () {
                drawn = false;
                const start = performance.now();
                const result = originalDraw.call(core);
                if (measuring && drawn) {
                    draws.push(performance.now() - start);
                    if (lastFrame !== null) intervals.push(start - lastFrame);
                    lastFrame = start;
                }
                return result;
            };
            await wait(warmupMs);
            requireTest(alive() && !invalid && !root.hud.shouldPauseGame(), "Warmup interrupted");
            const before = snapshot(root);
            const simStart = root.time.now();
            const start = performance.now();
            measuring = true;
            await wait(sampleMs);
            const elapsedMs = performance.now() - start;
            measuring = false;
            requireTest(alive() && !invalid && !root.hud.shouldPauseGame(), "Measurement interrupted");
            const simulationSeconds = root.time.now() - simStart;
            const after = snapshot(root);
            requireTest(draws.length > 0 && ticks.length > 0 && intervals.length > 0, "No frame/tick samples");
            requireTest(after.entities === before.entities && before.beltItems > 0 && after.beltItems > 0 && accepted > 0,
                "Fixture did not remain active");
            let saveMs = null;
            if (saveTest) {
                const saveStart = performance.now();
                requireTest(await root.gameState.doSave() === true, "Benchmark save failed");
                saveMs = performance.now() - saveStart;
            }
            const settings = root.app.settings.getAllSettings();
            return {
                schema: 1, scenario: laneLength === LANE_LENGTH ? "belt-trash-lanes-v1" : "long-belt-trash-lanes-v1",
                buildings, lanes: paths.length, laneLength, seed: SEED,
                setupMs, warmupMs, elapsedMs, fps: draws.length * 1000 / elapsedMs,
                ticksPerSecond: ticks.length * 1000 / elapsedMs,
                simulationSeconds, simulationRatio: simulationSeconds * 1000 / elapsedMs,
                tickRate: root.dynamicTickrate.currentTickRate,
                frameIntervalMs: summarize(intervals), drawCpuMs: summarize(draws), logicTickMs: summarize(ticks),
                syntheticItemsAccepted: accepted, saveMs, before, after,
                pixelAlignment, profile, variant, scheduler, itemCulling, cullingCheck,
                logicBudget: { incomingMs, discardedMs,
                    discardRatio: incomingMs ? discardedMs / incomingMs : 0,
                    callbackIntervalMs: summarize(callbackDeltas),
                    ticksPerCallback: summarize(callbackTicks),
                    remainingBacklogMs: summarize(backlog) },
                stageCpu: profile ? Object.fromEntries(Object.entries(stageTotals).map(([name, value]) => [
                    name, { ...value, msPerFrame: value.totalMs / draws.length,
                        msPerTick: name.startsWith("logic:") ? value.totalMs / ticks.length : null }
                ])) : null,
                device: {
                    userAgent: navigator.userAgent, cores: navigator.hardwareConcurrency,
                    memoryHintGiB: navigator.deviceMemory ?? null, dpr: devicePixelRatio,
                    viewport: [root.gameWidth, root.gameHeight], canvas: [root.canvas.width, root.canvas.height],
                    zoom: root.camera.zoomLevel
                },
                settings: Object.fromEntries(["refreshRate", "uiScale", "limitRenderResolution", "limitCanvasCache",
                    "lowQualityTextures", "lowQualityMapResources", "simplifiedBelts", "disableTileGrid"].map(k => [k, settings[k]]))
            };
        } finally {
            measuring = false;
            StaticMapEntityComponent.prototype.drawSpriteOnBoundsClipped = originalAlignedDraw;
            BeltPath.prototype.draw = originalPathDraw;
            document.removeEventListener("visibilitychange", onHidden);
            if (alive()) {
                root.signals.gameFrameStarted.remove(onDraw);
                for (const restore of restoreStages) restore();
                core.boundInternalTick = originalTick;
                core.draw = originalDraw;
                root.automaticSave.update = originalAutosave;
                root.time.usesWebCatchup = originalCatchup;
                root.time.internalAddDeltaToBudget = originalAddBudget;
                root.time.performTicks = originalPerformTicks;
                panel.hidden = false;
            }
        }
    }

    window.__shapezBenchmark = { run };
    runButton.addEventListener("click", async () => {
        try {
            const result = await run({ buildings: Number(select.value) });
            status.textContent = " · " + result.fps.toFixed(1) + " FPS; " + (result.simulationRatio * 100).toFixed(0) + "% simulation";
            const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
            const link = document.createElement("a");
            link.href = blobUrl; link.download = "shapez-benchmark-" + result.buildings + ".json";
            link.textContent = " Download JSON"; link.style.color = "white";
            panel.appendChild(link);
            root.signals.aboutToDestruct.add(() => URL.revokeObjectURL(blobUrl));
        } catch (error) {
            panel.hidden = false;
            status.textContent = " · " + error.message;
            console.error(error);
        }
    });
    root.signals.aboutToDestruct.add(() => {
        panel.remove();
        delete window.__shapezBenchmark;
    });
}
