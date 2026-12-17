// Copied into src/js/game ONLY by the isolated benchmark build script.
import { globalConfig } from "../core/config";
import { getBufferStats } from "../core/buffer_utils";
import { gMetaBuildingRegistry } from "../core/global_registries";
import { Vector } from "../core/vector";
import { Rectangle } from "../core/rectangle";
import { DrawParameters } from "../core/draw_parameters";
import { StaticMapEntityComponent } from "./components/static_map_entity";
import { Loader } from "../core/loader";
import { ORIGINAL_SPRITE_SCALE } from "../core/sprites";
import { MetaBeltBuilding } from "./buildings/belt";
import { BeltPath } from "./belt_path";
import { MetaTrashBuilding } from "./buildings/trash";
import { MetaCutterBuilding } from "./buildings/cutter";
import { MetaRotatorBuilding } from "./buildings/rotator";
import { MetaMixerBuilding } from "./buildings/mixer";
import { MetaStackerBuilding } from "./buildings/stacker";
import { MetaPainterBuilding } from "./buildings/painter";
import { MetaWireBuilding } from "./buildings/wire";
import { MetaConstantSignalBuilding } from "./buildings/constant_signal";
import { MetaDisplayBuilding } from "./buildings/display";
import { COLOR_ITEM_SINGLETONS } from "./items/color_item";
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

// Mixed workload: use real building slot geometry, placement and processing.
// Synthetic belt sources are the only substitute for an actual raw-material mine.
function createMixedFixture(root, buildings, connected = false) {
    requireTest(root.entityMgr.entities.size === 1 && root.gameMode.hasHub(), "Start a fresh regular game");
    requireTest(buildings >= 1000 && buildings <= 10000 && buildings % 25 === 0, "Mixed size must be 1000-10000");
    const started = performance.now();
    root.map.seed = SEED;
    const meta = cls => gMetaBuildingRegistry.findByClass(cls);
    const belt = meta(MetaBeltBuilding), trash = meta(MetaTrashBuilding);
    const processors = [MetaCutterBuilding, MetaRotatorBuilding, MetaMixerBuilding, MetaStackerBuilding, MetaPainterBuilding].map(meta);
    const wire = meta(MetaWireBuilding), source = meta(MetaConstantSignalBuilding), display = meta(MetaDisplayBuilding);
    const shape = root.shapeDefinitionMgr.getShapeItemFromShortKey("CuRuCuRu");
    const colors = [COLOR_ITEM_SINGLETONS.red, COLOR_ITEM_SINGLETONS.blue];
    const dirs = { top: [0,-1,0], right: [1,0,90], bottom: [0,1,180], left: [-1,0,270] };
    const inputs = [], routes = [], machines = [], sinks = [], signals = [];
    const moduleCounts = {};
    const place = (building, x, y, rotation = 0) => {
        const entity = root.logic.tryPlaceBuilding({ origin: new Vector(x,y), rotation,
            originalRotation: rotation, rotationVariant: 0, variant: defaultBuildingVariant, building });
        requireTest(entity, "Mixed placement failed: " + building.getId() + " at " + x + "," + y);
        return entity;
    };
    root.logic.performBulkOperation(() => {
        for (let i = 0; i < buildings / 25; i++) {
            const x = 144 + (i % 16) * 48;
            const y = 144 + Math.floor(i / 16) * 48;
            const kind = i % 6;
            if (kind === 5) {
                const receiver = place(display, x, y - 12);
                const provider = place(source, x, y + 12);
                provider.components.ConstantSignal.signal = colors[i % 2];
                for (let offset = -11; offset <= 11; offset++) place(wire, x, y + offset);
                signals.push({ provider, receiver });
                moduleCounts.wire = (moduleCounts.wire || 0) + 1;
                continue;
            }
            const building = processors[kind];
            const machine = place(building, x, y);
            machines.push(machine);
            const type = machine.components.ItemProcessor.type;
            moduleCounts[type] = (moduleCounts[type] || 0) + 1;
            const accept = machine.components.ItemAcceptor.slots;
            const eject = machine.components.ItemEjector.slots;
            const outputLength = 3;
            // One machine, one sink per output, all remaining entities are belts.
            const inputBudget = 25 - 1 - eject.length * (1 + outputLength);
            const each = Math.floor(inputBudget / accept.length);
            for (const slot of eject) {
                const [dx,dy,rotation] = dirs[slot.direction];
                const sx = x + slot.pos.x, sy = y + slot.pos.y;
                const sink = place(trash, sx + dx * (outputLength + 1), sy + dy * (outputLength + 1));
                sinks.push(sink);
                // Keep the building count fixed. Route each cutter output through
                // a rotator between two one-tile paths before reaching the sink.
                if (connected && kind === 0) {
                    const downstream = place(processors[1], sx + dx*2, sy + dy*2, rotation);
                    machines.push(downstream);
                    const id = downstream.components.ItemProcessor.type;
                    moduleCounts[id] = (moduleCounts[id] || 0) + 1;
                    routes.push({ first: place(belt, sx + dx*3, sy + dy*3, rotation), target: sink, length: 1 });
                    routes.push({ first: place(belt, sx + dx, sy + dy, rotation), target: downstream, length: 1 });
                    continue;
                }
                let first;
                for (let k = outputLength; k >= 1; k--) first = place(belt, sx + dx*k, sy + dy*k, rotation);
                routes.push({ first, target: sink, length: outputLength });
            }
            for (let n = 0; n < accept.length; n++) {
                const slot = accept[n];
                const [dx,dy,rotation] = dirs[slot.direction];
                const sx = x + slot.pos.x, sy = y + slot.pos.y;
                const length = each + (n < inputBudget % accept.length ? 1 : 0);
                let first;
                for (let k = 1; k <= length; k++) first = place(belt, sx + dx*k, sy + dy*k, (rotation + 180) % 360);
                routes.push({ first, target: machine, length });
                inputs.push({ first, item: slot.filter === "color" ? colors[n % 2] : shape });
            }
        }
    });
    requireTest(root.entityMgr.entities.size === buildings + 1, "Mixed entity count mismatch");
    const paths = root.systemMgr.systems.belt.beltPaths;
    requireTest(paths.length === routes.length, "Mixed path count mismatch");
    const seen = new Set();
    for (const route of routes) {
        const path = route.first.components.Belt.assignedPath;
        requireTest(path && !seen.has(path) && path.entityPath.length === route.length &&
            path.boundAcceptor && path.computeAcceptingEntityAndSlot().entity === route.target, "Mixed route disconnected");
        seen.add(path);
    }
    const feeds = inputs.map(({ first, item }) => {
        const path = first.components.Belt.assignedPath;
        const step = globalConfig.itemSpacingOnBelts * 2;
        path.clearAllItems();
        path.spacingToFirstItem = step / 2;
        let distance = path.spacingToFirstItem;
        while (distance + step <= path.totalLength) {
            path.items.push([step, item]);
            distance += step;
        }
        path.items.push([Math.max(0, path.totalLength - distance), item]);
        return { path, item };
    });
    root.camera.desiredCenter = root.camera.desiredZoom = null;
    // Show a processor and its input/output lanes in detail, not the whole map.
    root.camera.center = new Vector(144, 145).multiplyScalar(globalConfig.tileSize);
    root.camera.zoomLevel = 1;
    root.camera.clampZoomLevel();
    root.camera.clampToBounds();
    root.queue.requireRedraw = true;
    return { paths, feeds, machines, sinks, signals, moduleCounts, setupMs: performance.now() - started };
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

// Real shape and color resources with occupied cells on a negative chunk.
function verifyResourcePixels(root) {
    const system = root.systemMgr.systems.mapResources;
    const size = globalConfig.mapChunkSize;
    const tile = globalConfig.tileSize;
    const shape = root.shapeDefinitionMgr.getShapeItemFromShortKey("CuRuCuRu");
    const chunk = {
        x: -2, y: -1, tileX: -2 * size, tileY: -size, renderKey: "benchmark-resource-pixel-test",
        lowerLayer: Array.from({length:size}, (_, x) => Array.from({length:size}, (_, y) =>
            (x+y)%5 === 0 ? null : (x+y)%2 ? shape : COLOR_ITEM_SINGLETONS.red)),
        contents: Array.from({length:size}, (_, x) => Array.from({length:size}, (_, y) =>
            (x+y)%7 === 0 ? {} : null)),
        patches: []
    };
    const baseX = chunk.tileX * tile, baseY = chunk.tileY * tile;
    const views = [[baseX+7.3,baseY+11.7,1], [baseX+tile*3.2,baseY+tile*5.7,1.37],
        [baseX+size*tile-73.5,baseY+size*tile-82.5,2]];
    for (const [x,y,zoom] of views) {
        const render = crop => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 160;
            const context = canvas.getContext("2d");
            context.setTransform(zoom,0,0,zoom,-x*zoom,-y*zoom);
            const params = new DrawParameters({ context, root, desiredAtlasScale: ORIGINAL_SPRITE_SCALE,
                visibleRect: new Rectangle(x,y,160/zoom,160/zoom), zoomLevel:zoom });
            system.drawChunk(params,chunk,crop);
            return context.getImageData(0,0,160,160).data;
        };
        const before = render(false), after = render(true);
        requireTest(before.some(v => v !== 0), "Resource pixel test drew nothing");
        requireTest(before.every((v,i) => v === after[i]), "Resource tile culling changed pixels");
    }
    return { cases: views.length, identicalPixels: true };
}

// Called before the first simulation tick on resume in the isolated build.
// Compare only fields that CE persists. In-flight processor charges are transient.
export function checkRestoredFactory(root) {
    const dump = root.savegame.getCurrentDump();
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const paths = root.systemMgr.systems.belt.serializePaths();
    const report = {
        entities: root.entityMgr.entities.size, paths: paths.length,
        beltsMatch: same(paths, dump.beltPaths),
        upgradesMatch: same(root.hubGoals.upgradeLevels, dump.hubGoals.upgradeLevels),
        checked: {}, mismatches: 0,
    };
    for (const saved of dump.entities) {
        const entity = root.entityMgr.entities.get(saved.uid);
        if (!entity) { report.mismatches++; continue; }
        for (const id of ["ItemProcessor", "ItemEjector", "ConstantSignal"]) {
            if (!saved.components[id]) continue;
            report.checked[id] = (report.checked[id] || 0) + 1;
            if (!same(entity.components[id]?.serialize(), saved.components[id])) report.mismatches++;
        }
    }
    window.__restoredFactory = report;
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
    const scenarioSelect = document.createElement("select");
    for (const [value, text] of [["belts", "Transport"], ["mixed", "Mixed factory (1000-10000)"]]) {
        const option = document.createElement("option");
        option.value = value; option.textContent = text;
        scenarioSelect.appendChild(option);
    }
    panel.append(label, select, scenarioSelect, runButton, status);
    document.body.appendChild(panel);

    async function run({ buildings = 1000, warmupMs = 3000, sampleMs = 10000, saveTest = true, profile = false, variant = "batched", scheduler = "bounded", itemCulling = "tile", laneLength = LANE_LENGTH, scenario = "belts", resourceRange = "bounded" } = {}) {
        requireTest(!used, "Create a fresh game for each benchmark.");
        requireTest(SIZES.includes(buildings), "Unsupported factory size");
        requireTest(["belts", "mixed", "connected"].includes(scenario), "Unsupported scenario");
        requireTest(["bounded", "legacy"].includes(resourceRange), "Unsupported resource range");
        requireTest(scenario === "belts" || (buildings >= 1000 && buildings <= 10000), "Mixed size must be 1000-10000");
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
        const processorSystem = root.systemMgr.systems.itemProcessor;
        const originalCharge = processorSystem.startNewCharge;
        const resourceSystem = root.systemMgr.systems.mapResources;
        const originalResourceDraw = resourceSystem.drawChunk;
        const chargeCounts = new Map();
        let signalTicks = 0;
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
            const resourcePixels = verifyResourcePixels(root);
            if (profile) {
                resourceSystem.drawChunk = function (params, chunk) {
                    return originalResourceDraw.call(this, params, chunk, resourceRange === "bounded");
                };
            }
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
            const mixed = scenario !== "belts";
            const factory = mixed ? createMixedFixture(root, buildings, scenario === "connected") : createFixture(root, buildings, laneLength);
            const { paths, setupMs } = factory;
            const feeds = mixed ? factory.feeds : paths.map(path => ({ path, item: factory.item }));
            if (mixed) {
                processorSystem.startNewCharge = function (entity) {
                    const result = originalCharge.call(this, entity);
                    if (measuring) chargeCounts.set(entity.uid, (chargeCounts.get(entity.uid) || 0) + 1);
                    return result;
                };
            }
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
                for (const { path, item } of feeds) if (path.tryAcceptItem(item) && measuring) accepted++;
                if (mixed && signalTicks++ % 60 === 0) {
                    for (const { provider } of factory.signals) {
                        const component = provider.components.ConstantSignal;
                        component.signal = component.signal === COLOR_ITEM_SINGLETONS.red ?
                            COLOR_ITEM_SINGLETONS.blue : COLOR_ITEM_SINGLETONS.red;
                    }
                }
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
            let mixedActivity = null;
            if (mixed) {
                const chargesByType = {};
                let activeMachines = 0, activeSinks = 0, liveNetworks = 0;
                for (const entity of factory.machines) {
                    const charges = chargeCounts.get(entity.uid) || 0;
                    if (charges) activeMachines++;
                    const type = entity.components.ItemProcessor.type;
                    chargesByType[type] = (chargesByType[type] || 0) + charges;
                }
                let sinkCharges = 0;
                for (const entity of factory.sinks) {
                    const charges = chargeCounts.get(entity.uid) || 0;
                    if (charges) activeSinks++;
                    sinkCharges += charges;
                }
                for (const { provider, receiver } of factory.signals) {
                    const a = provider.components.WiredPins.slots[0].linkedNetwork;
                    const b = receiver.components.WiredPins.slots[0].linkedNetwork;
                    if (a && a === b && a.hasValue() && a.currentValue.equals(provider.components.ConstantSignal.signal)) liveNetworks++;
                }
                requireTest(activeMachines === factory.machines.length &&
                    activeSinks === factory.sinks.length && liveNetworks === factory.signals.length,
                    "Inactive mixed modules: " + JSON.stringify({ activeMachines, machines: factory.machines.length,
                        activeSinks, sinks: factory.sinks.length, liveNetworks, networks: factory.signals.length }));
                mixedActivity = { moduleCounts: factory.moduleCounts, chargesByType,
                    activeMachines, activeSinks, liveNetworks, sinkCharges,
                    sinkItemsPerSimulationSecond: sinkCharges / simulationSeconds };
            }
            let saveMs = null;
            if (saveTest) {
                const saveStart = performance.now();
                requireTest(await root.gameState.doSave() === true, "Benchmark save failed");
                saveMs = performance.now() - saveStart;
            }
            const settings = root.app.settings.getAllSettings();
            return {
                schema: 1, scenario: scenario === "connected" ? "connected-factory-v1" : mixed ? "mixed-factory-v1" : laneLength === LANE_LENGTH ? "belt-trash-lanes-v1" : "long-belt-trash-lanes-v1",
                buildings, lanes: paths.length, laneLength: mixed ? null : laneLength, seed: SEED, mixedActivity,
                setupMs, warmupMs, elapsedMs, fps: draws.length * 1000 / elapsedMs,
                ticksPerSecond: ticks.length * 1000 / elapsedMs,
                simulationSeconds, simulationRatio: simulationSeconds * 1000 / elapsedMs,
                tickRate: root.dynamicTickrate.currentTickRate,
                frameIntervalMs: summarize(intervals), drawCpuMs: summarize(draws), logicTickMs: summarize(ticks),
                syntheticItemsAccepted: accepted, saveMs, before, after,
                pixelAlignment, resourcePixels, resourceRange, profile, variant, scheduler, itemCulling, cullingCheck,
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
                processorSystem.startNewCharge = originalCharge;
                resourceSystem.drawChunk = originalResourceDraw;
                root.time.usesWebCatchup = originalCatchup;
                root.time.internalAddDeltaToBudget = originalAddBudget;
                root.time.performTicks = originalPerformTicks;
                panel.hidden = false;
            }
        }
    }

    function startConnected() {
        requireTest(!used, "Fresh game required");
        used = true;
        const goals = root.hubGoals;
        for (const tier of root.gameMode.getUpgrades().belt.slice(0, 3)) {
            for (const cost of tier.required) goals.storedShapes[cost.shape] = cost.amount;
            requireTest(goals.tryUnlockUpgrade("belt"), "Belt upgrade failed");
        }
        const factory = createMixedFixture(root, 1000, true);
        const tick = core.boundInternalTick;
        const active = new Set();
        const sinks = new Set(factory.sinks);
        const processors = root.systemMgr.systems.itemProcessor;
        const charge = processors.startNewCharge;
        let ticks = 0, delivered = 0, changes = 0, saves = 0;
        root.signals.gameSaved.add(() => saves++);
        processors.startNewCharge = function(entity) {
            active.add(entity.uid);
            if (sinks.has(entity)) delivered++;
            return charge.call(this, entity);
        };
        core.boundInternalTick = () => {
            for (const feed of factory.feeds) feed.path.tryAcceptItem(feed.item);
            if (++ticks % 60 === 0) {
                for (const { provider, receiver } of factory.signals) {
                    const component = provider.components.ConstantSignal;
                    const network = receiver.components.WiredPins.slots[0].linkedNetwork;
                    if (network?.hasValue() && network.currentValue.equals(component.signal)) changes++;
                    component.signal = component.signal === COLOR_ITEM_SINGLETONS.red ?
                        COLOR_ITEM_SINGLETONS.blue : COLOR_ITEM_SINGLETONS.red;
                }
            }
            return tick();
        };
        // No per-frame arrays, and the normal automatic save loop remains enabled.
        window.__shapezBenchmark.sample = () => ({
            ...snapshot(root), ticks, saves, delivered, changes, networks: factory.signals.length,
            expected: factory.machines.length + factory.sinks.length,
            active: [...factory.machines, ...factory.sinks].filter(e => active.has(e.uid)).length,
            inFlight: factory.machines.reduce((n, e) => n + e.components.ItemProcessor.ongoingCharges.length, 0),
            upgrade: goals.getUpgradeLevel("belt"), domNodes: document.getElementsByTagName("*").length,
        });
        return { pixels: verifyPixelAlignment(), resources: verifyResourcePixels(root) };
    }
    async function editAndExplore(step) {
        // Negative coordinates keep the temporary lane away from the mixed factory.
        const origin = new Vector(-128 - step * 64, -128);
        const camera = root.camera;
        camera.setDesiredCenter(origin.multiplyScalar(globalConfig.tileSize));
        camera.setDesiredZoom(step % 2 ? 0.75 : 1.25);
        const belt = gMetaBuildingRegistry.findByClass(MetaBeltBuilding);
        const count = root.entityMgr.entities.size;
        const lane = [];
        const begin = performance.now();
        for (let i = 0; i < 24; i++) {
            const entity = root.logic.tryPlaceBuilding({
                origin: new Vector(origin.x + i, origin.y), rotation: 90,
                originalRotation: 90, rotationVariant: 0, variant: defaultBuildingVariant, building: belt,
            });
            requireTest(entity, "Temporary belt placement failed");
            lane.push(entity);
        }
        const buildMs = performance.now() - begin;
        await wait(1500);
        requireTest(root.entityMgr.entities.size === count + lane.length, "Missing temporary belts");
        const remove = performance.now();
        for (const entity of lane) requireTest(root.logic.tryDeleteBuilding(entity), "Belt removal failed");
        requireTest(root.entityMgr.entities.size === count, "Temporary entities retained");
        return { buildMs, removeMs: performance.now() - remove, ...snapshot(root) };
    }
    window.__shapezBenchmark = { run, startConnected, editAndExplore };
    runButton.addEventListener("click", async () => {
        try {
            const scenario = scenarioSelect.value;
            const result = await run({ buildings: Number(select.value), scenario,
                warmupMs: scenario === "mixed" ? 12000 : 3000,
                sampleMs: scenario === "mixed" ? 20000 : 10000 });
            status.textContent = " · " + result.fps.toFixed(1) + " FPS; " + (result.simulationRatio * 100).toFixed(0) + "% simulation";
            const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
            const link = document.createElement("a");
            link.href = blobUrl; link.download = "shapez-benchmark-" + result.scenario + "-" + result.buildings + ".json";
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
