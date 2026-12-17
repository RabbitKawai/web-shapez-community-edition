const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

// Execute the actual engine modules with small DOM/engine dependency substitutes.
// Full browser integration tests run separately.
const config = { smoothing: { quality: "low" }, mapChunkSize: 16, tileSize: 32,
    defaultItemDiameter: 12, itemSpacingOnBelts: 0.25, maxBeltShapeBundleSize: 16 };
class Logger { log() {} warn() {} error() {} }
class FakeCanvas {
    constructor() {
        this.width = 300; this.height = 150;
        this.style = { removeProperty() {} };
        this.context = { save() {}, restore() {}, clearRect() {} };
    }
    getContext() { return this.context; }
}
class TestPoint {
    constructor(x, y) { this.x = x; this.y = y; }
}
let matrixCreations = 0;
class TestMatrix {
    constructor(values = [1, 0, 0, 1, 0, 0]) {
        [this.a, this.b, this.c, this.d, this.e, this.f] = values;
        matrixCreations++;
    }
    rotate(_x, _y, angle) {
        const r = angle * Math.PI / 180;
        return new TestMatrix([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]);
    }
    multiplySelf(m) {
        const { a, b, c, d, e, f } = this;
        [this.a, this.b, this.c, this.d, this.e, this.f] = [
            a * m.a + c * m.b, b * m.a + d * m.b,
            a * m.c + c * m.d, b * m.c + d * m.d,
            a * m.e + c * m.f + e, b * m.e + d * m.f + f
        ];
        return this;
    }
    transformPoint(p) {
        return new TestPoint(this.a * p.x + this.c * p.y + this.e,
            this.b * p.x + this.d * p.y + this.f);
    }
}
const modules = new Map();
const pendingTimers = new Map();
let timerId = 0;
const stubs = {
    "./config": { globalConfig: config }, "../core/config": { globalConfig: config },
    "./logging": { Logger }, "../core/logging": { Logger },
    "../../core/logging": { Logger },
    "./web_performance": { isCanvasCacheLimited: () => true },
    "./map": { BaseMap: class {} },
    "../savegame/serialization": { BasicSerializableObject: class {}, types: {} },
};
function load(path, overrides = {}) {
    const code = ts.transpileModule(fs.readFileSync(path, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText;
    const exports = {};
    vm.runInNewContext(code, {
        exports, module: { exports }, require: id => modules.get(id) || stubs[id] || {},
        document: { createElement: tag => { assert.equal(tag, "canvas"); return new FakeCanvas(); } },
        assert, G_IS_DEV: false, console, performance,
        Math: Object.assign(Object.create(Math), { radians: degrees => degrees * Math.PI / 180 }),
        DOMMatrix: TestMatrix, DOMPoint: TestPoint,
        setTimeout: (fn, ms) => { const id = ++timerId; pendingTimers.set(id, { fn, ms }); return id; },
        clearTimeout: id => pendingTimers.delete(id),
        ...overrides
    }, { filename: path });
    return exports;
}
const buffers = load("src/js/core/buffer_utils.js");
modules.set("./buffer_utils", buffers);
modules.set("../core/buffer_utils", buffers);
const [a] = buffers.makeOffscreenBuffer(32, 64, {});
const [b] = buffers.makeOffscreenBuffer(64, 32, {});
assert.notEqual(a, b);
buffers.freeCanvas(a);
buffers.freeCanvas(b);
assert.equal(buffers.getBufferStats().backlogKeys, 2);
assert.equal(buffers.makeOffscreenBuffer(32, 64, {})[0], a);
assert.equal(buffers.makeOffscreenBuffer(64, 32, {})[0], b);
assert.equal(buffers.getBufferStats().backlogKeys, 0);
assert.equal(buffers.getBufferStats().numReused, 2);
buffers.freeCanvas(a);
buffers.freeCanvas(b);
const big = Array.from({ length: 5 }, () => buffers.makeOffscreenBuffer(1024, 1024, {})[0]);
big.forEach(c => buffers.freeCanvas(c));
buffers.clearBufferBacklog();
assert(buffers.getBufferStats().backlogVramUsage <= 16 * 1024 * 1024);
assert.equal(buffers.getBufferStats().bufferCount, 0);
console.log("PASS: exact-size buffer reuse, accounting and cache budget");

const { BufferMaintainer } = load("src/js/core/buffer_maintainer.js");
const maintainer = new BufferMaintainer({ signals: { gameFrameStarted: { add() {} } } });
maintainer.getForKey({ key: "test", subKey: "one", w: 8, h: 8, dpi: 1, redrawMethod() {} });
maintainer.garbargeCollect();
assert.equal(maintainer.getStats().subKeys, 1);
maintainer.garbargeCollect();
assert.equal(maintainer.getStats().rootKeys, 0);
assert.equal(maintainer.getStats().subKeys, 0);
console.log("PASS: expired maintained-cache groups are removed");

const { MapView } = load("src/js/game/map_view.js");
for (const [x, y, w, h] of [[1, 1, 4, 4], [15, 15, 2, 2], [-17, -1, 34, 17], [-16, -16, 16, 16], [0, 0, 64, 64]]) {
    const expected = new Set();
    for (let tx = x; tx <= x + w; tx++)
        for (let ty = y; ty <= y + h; ty++) expected.add(Math.floor(tx / 16) + "|" + Math.floor(ty / 16));
    const actual = [];
    MapView.prototype.onEntityChanged.call({
        root: { gameInitialized: true, map: {
            getChunk(cx, cy, create) {
                assert.equal(create, true);
                return { markDirty() { actual.push(cx + "|" + cy); } };
            }
        } }
    }, { components: { StaticMapEntity: { getTileSpaceBounds: () => ({ x, y, right: () => x + w, bottom: () => y + h }) } } });
    assert.equal(actual.length, expected.size, "Each chunk must be invalidated only once");
    assert.deepEqual(actual.sort(), [...expected].sort());
}
console.log("PASS: chunk invalidation matches original inclusive tile coverage");

const { BeltPath } = load("src/js/game/belt_path.js");
const item = { equals(other) { return other === this; } };
const belt = Object.create(BeltPath.prototype);
belt.items = [[0.25, item], [1, item], [1, item]];
belt.spacingToFirstItem = 0.5;
belt.worldBounds = {};
belt.entityPath = [{ components: {
    Belt: { getEffectiveLengthTiles: () => 4, transformBeltToLocalSpace: x => x },
    StaticMapEntity: { localTileToWorld: x => ({ toWorldSpaceCenterOfTile: () => ({ x, y: 0 }) }) }
} }];
belt.checkIsPotatoMode = () => false;
const rendered = [];
belt.drawDrawStack = stack => { if (stack.length) rendered.push(Array.from(stack, entry => entry[0].x)); };
belt.draw({ visibleRect: { containsRect: () => true, containsCircle: () => true } });
assert.deepEqual(rendered, [[0.5, 0.75], [1.75]]);
console.log("PASS: belt draw stack reuse preserves item grouping and positions");


// Immutable grid tiles should create one pattern per context/key, not per frame.
const grid = Object.create(MapView.prototype);
grid.backgroundPatterns = new WeakMap();
grid.cachedBackgroundCanvases = { regular: {}, placing: {} };
let patternCreations = 0;
const context = { createPattern(canvas, mode) { assert.equal(mode, "repeat"); patternCreations++; return { canvas }; } };
const otherContext = { createPattern: context.createPattern };
const regular = grid.getBackgroundPattern(context, "regular");
for (let i = 0; i < 100; i++) assert.equal(grid.getBackgroundPattern(context, "regular"), regular);
assert.notEqual(grid.getBackgroundPattern(context, "placing"), regular);
assert.notEqual(grid.getBackgroundPattern(otherContext, "regular"), regular);
assert.equal(patternCreations, 3);
console.log("PASS: grid patterns reused independently for each context and tile");

class Vec {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    distanceSquare(v) { return (this.x - v.x) ** 2 + (this.y - v.y) ** 2; }
    distance(v) { return Math.sqrt(this.distanceSquare(v)); }
    centerPoint(v) { return new Vec((this.x + v.x) / 2, (this.y + v.y) / 2); }
    sub(v) { return new Vec(this.x - v.x, this.y - v.y); }
    add(v) { return new Vec(this.x + v.x, this.y + v.y); }
    divideScalar(n) { return new Vec(this.x / n, this.y / n); }
    subScalars(x, y) { return new Vec(this.x - x, this.y - y); }
}
stubs["../core/vector"] = { Vector: Vec };
stubs["./vector"] = { Vector: Vec };
const clickModule = load("src/js/core/click_detector.js");
modules.set("../core/click_detector", clickModule);
const { Camera } = load("src/js/game/camera.js");
const camera = Object.create(Camera.prototype);
const calls = [];
Object.assign(camera, {
    root: { app: {}, gameWidth: 800, gameHeight: 400 },
    center: new Vec(0, 0), zoomLevel: 1,
    touchGestureCanceled: { dispatch: () => calls.push("cancel") },
    userInteraction: { dispatch() {} },
    downPreHandler: { dispatch: (p, button) => calls.push("down:" + button) },
    combinedSingleTouchStartHandler: (x, y) => calls.push("start:" + x + "," + y),
    combinedSingleTouchMoveHandler: (x, y) => calls.push("move:" + x + "," + y),
    combinedSingleTouchStopHandler: () => calls.push("stop"),
    clampZoomLevel() { this.zoomLevel = Math.min(2, Math.max(0.25, this.zoomLevel)); },
    clampToBounds() {},
    getIsMapOverlayActive() { return false; }
});
const point = (x, y) => ({ clientX: x, clientY: y });
const event = (type, touches, changedTouches = []) => ({ type, touches, changedTouches, cancelable: true, preventDefault() {} });
camera.onTouchStart(event("touchstart", [point(300, 200)]));
assert.deepEqual(calls, [], "Touch down must not build before gesture intent is known");
camera.onTouchStart(event("touchstart", [point(300, 200), point(400, 200)]));
camera.onTouchMove(event("touchmove", [point(250, 200), point(450, 200)]));
assert.equal(camera.zoomLevel, 2);
assert.equal(camera.screenToWorld(new Vec(350, 200)).x, -50);
camera.onTouchEnd(event("touchend", [point(250, 200)], [point(450, 200)]));
camera.onTouchMove(event("touchmove", [point(260, 200)]));
camera.onTouchEnd(event("touchend", [], [point(260, 200)]));
assert(calls.every(c => c === "cancel"), "Pinch must never commit placement or selection");
calls.length = 0;
camera.onTouchStart(event("touchstart", [point(200, 180)]));
camera.onTouchEnd(event("touchend", [], [point(200, 180)]));
assert.deepEqual(calls, ["start:200,180", "stop"]);
calls.length = 0;
camera.onTouchStart(event("touchstart", [point(200, 180)]));
camera.onTouchMove(event("touchmove", [point(202, 181)]));
assert.deepEqual(calls, []);
camera.onTouchMove(event("touchmove", [point(220, 180)]));
assert.deepEqual(calls, ["start:200,180", "move:220,180"]);
camera.onTouchEnd(event("touchcancel", [], []));
assert.deepEqual(calls, ["start:200,180", "move:220,180", "cancel"]);
calls.length = 0;
camera.touchDeleteMode = true;
camera.onTouchStart(event("touchstart", [point(200, 180)]));
camera.onTouchEnd(event("touchend", [], [point(200, 180)]));
assert.deepEqual(calls, ["down:right", "stop"]);
assert.equal(clickModule.isSyntheticTouchMouse({ sourceCapabilities: { firesTouchEvents: true } }), true);
assert.equal(clickModule.isSyntheticTouchMouse({ sourceCapabilities: { firesTouchEvents: false } }), false);
console.log("PASS: touch tap, drag threshold, pinch anchor, cancellation, erase and hybrid mouse arbitration");


// A selected building follows the finger, but the simulation is untouched until
// release. Pinching, cancellation and selection changes never commit a placement.
calls.length = 0;
camera.touchDeleteMode = false;
let selection = { id: "miner", getId: () => "miner" };
let blocking = false;
const committed = [];
camera.root.hud = {
    hasBlockingOverlayOpen: () => blocking,
    parts: { buildingPlacer: {
        currentMetaBuilding: { get: () => selection },
        commitTouchPlacement: p => committed.push([p.x, p.y])
    } }
};
camera.onTouchStart(event("touchstart", [point(100, 100)]));
assert.equal(camera.touchPlacementSelection, selection);
camera.onTouchMove(event("touchmove", [point(180, 120)]));
camera.onTouchMove(event("touchmove", [point(250, 160)]));
assert.deepEqual(committed, []);
assert.deepEqual(calls, [], "Preview movement must not dispatch mouse-down or drag placement");
assert.equal(camera.root.app.mousePosition.x, 250);
camera.onTouchEnd(event("touchend", [], [point(260, 170)]));
assert.deepEqual(committed, [[260, 170]]);
assert.equal(camera.touchPlacementSelection, null);
assert.equal(camera.root.app.mousePosition, null);
camera.onTouchStart(event("touchstart", [point(100, 100)]));
camera.onTouchMove(event("touchmove", [point(160, 110)]));
camera.onTouchEnd(event("touchcancel", [], []));
assert.equal(committed.length, 1);
camera.onTouchStart(event("touchstart", [point(100, 100)]));
camera.onTouchStart(event("touchstart", [point(100, 100), point(140, 100)]));
camera.onTouchEnd(event("touchend", [point(140, 100)], [point(100, 100)]));
camera.onTouchEnd(event("touchend", [], [point(140, 100)]));
assert.equal(committed.length, 1);
camera.onTouchStart(event("touchstart", [point(100, 100)]));
selection = { id: "cutter", getId: () => "cutter" };
camera.onTouchEnd(event("touchend", [], [point(100, 100)]));
assert.equal(committed.length, 1);
camera.onTouchStart(event("touchstart", [point(100, 100)]));
blocking = true;
camera.onTouchEnd(event("touchend", [], [point(100, 100)]));
assert.equal(committed.length, 1);
console.log("PASS: touch building preview follows finger and commits only at release");

// The actual placement logic still uses the normal engine validation and audio.
stubs["../base_hud_part"] = { BaseHUDPart: class {} };
const { HUDBuildingPlacerLogic } = load("src/js/game/hud/parts/building_placer_logic.js");
const placements = [];
const sounds = [];
let allowed = false;
const building = { getPlacementSound: () => "belt" };
const logic = Object.create(HUDBuildingPlacerLogic.prototype);
logic.currentMetaBuilding = { get: () => building };
logic.root = {
    camera: { getIsMapOverlayActive: () => false, screenToWorld: pos => ({ toTileSpace: () => pos }) },
    hud: { hasBlockingOverlayOpen: () => false },
    soundProxy: { playUi: s => sounds.push(s) }
};
logic.tryPlaceCurrentBuildingAt = tile => { placements.push(tile); return allowed; };
assert.equal(logic.commitTouchPlacement({ x: 3, y: 5 }), false);
assert.equal(sounds.length, 0);
allowed = true;
assert.equal(logic.commitTouchPlacement({ x: 4, y: 6 }), true);
assert.deepEqual(placements, [{ x: 3, y: 5 }, { x: 4, y: 6 }]);
assert.deepEqual(sounds, ["belt"]);
console.log("PASS: touch placement uses existing game placement validation and sound");


// Belt and erase gestures reuse the original interpolated drag path. Do not
// modify the world on the first finger down, because it might become a pinch.
blocking = false;
calls.length = 0;
selection = { getId: () => "belt" };
camera.onTouchStart(event("touchstart", [point(100, 100)]));
assert.equal(camera.touchContinuousMode, "belt");
assert.deepEqual(calls, []);
camera.onTouchMove(event("touchmove", [point(160, 100)]));
assert.deepEqual(calls, ["down:left", "move:160,100"]);
camera.onTouchMove(event("touchmove", [point(220, 100)]));
assert.deepEqual(calls.slice(-1), ["move:220,100"]);
camera.onTouchEnd(event("touchend", [], [point(240, 100)]));
assert.deepEqual(calls.slice(-2), ["move:240,100", "stop"]);
assert.equal(camera.touchContinuousMode, null);
assert.equal(committed.length, 1);
calls.length = 0;
camera.onTouchStart(event("touchstart", [point(100, 100)]));
camera.onTouchStart(event("touchstart", [point(100, 100), point(140, 100)]));
camera.onTouchEnd(event("touchend", [point(140, 100)], [point(100, 100)]));
camera.onTouchEnd(event("touchend", [], [point(140, 100)]));
assert(calls.every(c => c === "cancel"));
calls.length = 0;
selection = null;
camera.touchDeleteMode = true;
camera.onTouchStart(event("touchstart", [point(100, 100)]));
assert.equal(camera.touchContinuousMode, "erase");
camera.onTouchMove(event("touchmove", [point(180, 110)]));
assert.deepEqual(calls, ["down:right", "move:180,110"]);
camera.onTouchEnd(event("touchend", [], [point(200, 110)]));
assert.deepEqual(calls.slice(-2), ["move:200,110", "stop"]);
camera.touchDeleteMode = false;
console.log("PASS: belt and erase continuous drags, final tile and pinch safety");


const openedMenus = [];
camera.root.hud.parts.buildingPlacer.openTouchContextMenu = (pos, worldPos) => openedMenus.push({ pos, worldPos });
selection = null;
calls.length = 0;
camera.onTouchStart(event("touchstart", [point(200, 180)]));
assert.equal(pendingTimers.size, 1);
let timer = pendingTimers.get(camera.touchContextTimer);
assert.equal(timer.ms, 550);
pendingTimers.delete(camera.touchContextTimer);
timer.fn();
assert.equal(openedMenus.length, 1);
assert.equal(openedMenus[0].pos.x, 200);
assert.equal(camera.touchGestureBlocked, true);
camera.onTouchEnd(event("touchend", [], [point(200, 180)]));
assert(calls.every(c => c === "cancel"));
camera.onTouchStart(event("touchstart", [point(200, 180)]));
camera.onTouchMove(event("touchmove", [point(220, 180)]));
assert.equal(pendingTimers.size, 0, "Dragging must cancel the long press");
camera.onTouchEnd(event("touchend", [], [point(220, 180)]));
camera.onTouchStart(event("touchstart", [point(200, 180)]));
camera.onTouchStart(event("touchstart", [point(200, 180), point(240, 180)]));
assert.equal(pendingTimers.size, 0, "Pinching must cancel the long press");
camera.onTouchEnd(event("touchend", [], [point(200, 180)]));
camera.onTouchStart(event("touchstart", [point(200, 180)]));
camera.onTouchEnd(event("touchend", [], [point(200, 180)]));
assert.equal(pendingTimers.size, 0, "A tap must cancel the long press");
selection = { getId: () => "belt" };
camera.onTouchStart(event("touchstart", [point(200, 180)]));
assert.equal(pendingTimers.size, 0, "Selected buildings must not open the menu");
camera.onTouchEnd(event("touchcancel", [], []));
selection = null;
camera.touchDeleteMode = true;
camera.onTouchStart(event("touchstart", [point(200, 180)]));
assert.equal(pendingTimers.size, 0, "Erase mode must not open the menu");
camera.onTouchEnd(event("touchcancel", [], []));
camera.touchDeleteMode = false;
assert.equal(openedMenus.length, 1);
console.log("PASS: long-press context timer, release consumption and gesture cancellation");


// Gate normal production CI on unchanged draw coordinates, order and context
// restoration. The separate browser benchmark also compares actual pixels.
config.halfTileSize = config.tileSize / 2;
class RotationVec extends Vec {
    rotateFastMultipleOf90(r) {
        switch ((r % 360 + 360) % 360) {
            case 0: return new RotationVec(this.x, this.y);
            case 90: return new RotationVec(-this.y, this.x);
            case 180: return new RotationVec(-this.x, -this.y);
            case 270: return new RotationVec(this.y, -this.x);
        }
    }
}
stubs["../../core/config"] = { globalConfig: config };
stubs["../../core/vector"] = { Vector: RotationVec };
stubs["../component"] = { Component: class {} };
const { StaticMapEntityComponent } = load("src/js/game/components/static_map_entity.js");
function alignedDraws(cached, transformValues, batch = false, mixed = true) {
    const originalTransform = new TestMatrix(transformValues);
    const cache = cached ? { transform: null, matrices: [], batch, activeRotation: null } : null;
    const result = [];
    let reads = 0, rotations = 0, restores = 0;
    let currentTransform = originalTransform;
    const ctx = {
        getTransform() { reads++; return currentTransform; },
        resetTransform() { currentTransform = null; },
        rotate(angle) { assert.equal(currentTransform, null); currentTransform = angle; rotations++; },
        setTransform(matrix) { currentTransform = matrix; restores++; }
    };
    const params = { context: ctx, visibleRect: { containsRect4Params: () => true } };
    const sprite = {
        drawCached(_params, x, y, w, h, clipping) {
            result.push([currentTransform, x, y, w, h, clipping]);
        }
    };
    const before = matrixCreations;
    for (let i = 0; i < 32; i++) {
        const comp = Object.create(StaticMapEntityComponent.prototype);
        comp.origin = new RotationVec(i % 8 - 4, Math.floor(i / 8) - 2);
        comp.rotation = (mixed ? i % 4 : Math.floor(i / 8)) * 90;
        comp.getTileSize = () => new RotationVec(1, 1);
        comp.drawSpriteOnBoundsClipped(params, sprite, 0, null, true, cache);
        if (!batch) assert.equal(currentTransform, originalTransform);
    }
    if (cache?.activeRotation != null) ctx.setTransform(cache.transform);
    assert.equal(currentTransform, originalTransform);
    return { result, reads, matrices: matrixCreations - before, rotations, restores };
}
for (const transform of [[1,0,0,1,0,0], [1.37,0,0,1.37,108.25,113.75], [2.25,0,0,2.25,128.5,134.5]]) {
    const uncached = alignedDraws(false, transform);
    const cached = alignedDraws(true, transform);
    assert.deepEqual(cached.result, uncached.result);
    assert.equal(uncached.reads, 32);
    assert.equal(cached.reads, 1);
    assert.equal(uncached.matrices, 64);
    assert.equal(cached.matrices, 8);
    for (const mixed of [true, false]) {
        const reference = alignedDraws(true, transform, false, mixed);
        const batched = alignedDraws(true, transform, true, mixed);
        assert.deepEqual(batched.result, reference.result);
        assert.equal(batched.reads, 1);
        assert.equal(batched.rotations, mixed ? 32 : 4);
        assert.equal(batched.restores, 1);
        assert.equal(reference.restores, 32);
    }
}
console.log("PASS: pixel-aligned belt sprite transform cache preserves draw coordinates, order and transform restoration");

console.log("PASS: batched belt draws preserve order and rounded coordinates for mixed and identical rotations");


// Exercise the actual chunk renderer, not just the component helper. Its finally
// block must restore the camera matrix even if an atlas draw unexpectedly throws.
stubs["../game_system"] = { GameSystem: class {} };
const { BeltSystem } = load("src/js/game/systems/belt.js");
for (const simplifiedBelts of [false, true]) {
    for (const fail of [false, true]) {
        const originalTransform = new TestMatrix([1.37, 0, 0, 1.37, 108.25, 113.75]);
        let active = originalTransform;
        let reads = 0, restores = 0, draws = 0;
        const ctx = {
            getTransform() { reads++; return active; },
            resetTransform() { active = null; },
            rotate(angle) { active = angle; },
            setTransform(matrix) { restores++; active = matrix; }
        };
        const sprite = {
            drawCached() {
                draws++;
                if (fail && draws === 2) throw new Error("test atlas error");
            }
        };
        const system = Object.create(BeltSystem.prototype);
        system.root = {
            hubGoals: { getBeltBaseSpeed: () => 1 },
            time: { realtimeNow: () => 1 },
            app: { settings: { getAllSettings: () => ({ simplifiedBelts }) }, mousePosition: null }
        };
        system.beltAnimations = { top: Array(14).fill(sprite) };
        const entities = Array.from({ length: 4 }, (_, i) => {
            const component = Object.create(StaticMapEntityComponent.prototype);
            component.origin = new RotationVec(i, 0);
            component.rotation = 90;
            component.getTileSize = () => new RotationVec(1, 1);
            return { components: { Belt: { direction: "top", assignedPath: {} }, StaticMapEntity: component } };
        });
        const params = { context: ctx, visibleRect: { containsRect4Params: () => true } };
        const chunk = { containedEntitiesByLayer: { regular: entities } };
        if (fail) assert.throws(() => system.drawChunk(params, chunk), /test atlas error/);
        else system.drawChunk(params, chunk);
        assert.equal(active, originalTransform);
        assert.equal(reads, 1);
        assert.equal(restores, 1);
        assert.equal(draws, fail ? 2 : 4);
    }
}
console.log("PASS: actual belt chunk restores canvas transform on success and exceptions in both quality modes");


// Fixed-step scheduling regression: elapsed simulation time, not visual FPS,
// is the contract. A deterministic clock models tick CPU cost.
let schedulerClock = 0;
stubs["../core/web_performance"] = { isWebEdition: true };
const { GameTime } = load("src/js/game/game_time.js", { performance: { now: () => schedulerClock } });
const makeTime = (rate = 60) => {
    const root = {
        app: { pageVisible: true },
        hud: { shouldPauseGame: () => false },
        dynamicTickrate: { currentTickRate: rate, deltaMs: 1000 / rate, deltaSeconds: 1 / rate }
    };
    return new GameTime(root);
};
for (const rate of [30, 60, 120, 240]) {
    for (const fps of [60, 30, 20, 16, 10]) {
        const time = makeTime(rate);
        let ticks = 0, state = 0;
        for (let frame = 0; frame < fps * 10; frame++) {
            time.performTicks(1000 / fps, () => {
                ticks++;
                state = (state * 1664525 + 1013904223) >>> 0;
                return true;
            });
        }
        let expected = 0;
        for (let i = 0; i < rate * 10; i++) expected = (expected * 1664525 + 1013904223) >>> 0;
        assert.equal(ticks, rate * 10, "Fixed ticks at " + rate + " Hz, " + fps + " FPS");
        assert.equal(state, expected);
        assert(Math.abs(time.now() - 10) < 1e-8);
    }
}
const legacyTime = makeTime();
legacyTime.usesWebCatchup = () => false;
for (let i = 0; i < 160; i++) legacyTime.performTicks(62.5, () => true);
assert(legacyTime.now() < 8, "Original scheduler drops time below 20 FPS");
const capped = makeTime();
let processed = 0;
capped.performTicks(5000, () => { processed++; return true; });
assert.equal(processed, 8);
assert(capped.logicTimeBudget <= 250 - 8 * 1000 / 60 + 1e-8);
const expensive = makeTime();
processed = 0;
expensive.performTicks(200, () => { schedulerClock += 5; processed++; return true; });
assert.equal(processed, 3, "Yield after the 12 ms soft budget");
assert(expensive.logicTimeBudget > 100, "Unprocessed ticks remain queued");
expensive.root.hud.shouldPauseGame = () => true;
expensive.performTicks(100, () => { throw Error("Paused game ticked"); });
assert.equal(expensive.logicTimeBudget, 0);
expensive.root.hud.shouldPauseGame = () => false;
expensive.root.app.pageVisible = false;
expensive.performTicks(200, () => { throw Error("Visibility transition ticked"); });
assert.equal(expensive.logicTimeBudget, 0);
expensive.root.app.pageVisible = true;
expensive.performTicks(200, () => { throw Error("Visibility transition ticked"); });
assert.equal(expensive.logicTimeBudget, 0);
expensive.performTicks(NaN, () => { throw Error("Invalid delta ticked"); });
assert.equal(expensive.logicTimeBudget, 0);
const stopped = makeTime();
stopped.performTicks(100, () => false);
assert.equal(stopped.now(), 0);
const { GameTime: NativeGameTime } = load("src/js/game/game_time.js", { performance: { now: () => schedulerClock },
    require: id => id === "../core/web_performance" ? { isWebEdition: false } : modules.get(id) || stubs[id] || {} });
const native = new NativeGameTime(makeTime().root);
native.performTicks(62.5, () => true);
assert.equal(native.now(), 2 / 60); // original floating-point behavior
console.log("PASS: bounded web fixed-step scheduling across frame rates, deterministic state, pause, visibility and CPU limits");


// Compare real belt geometry and grouping, including negative positions, curved
// belts, all four rotations, mixed items, and inclusive viewport boundaries.
const { Rectangle: RealRectangle } = load("src/js/core/rectangle.js");
RotationVec.prototype.toWorldSpaceCenterOfTile = function () {
    return new RotationVec(this.x * config.tileSize + config.halfTileSize,
        this.y * config.tileSize + config.halfTileSize);
};
stubs["../../core/vector"] = { Vector: RotationVec, enumDirection: {
    top: "top", right: "right", bottom: "bottom", left: "left"
} };
const { BeltComponent } = load("src/js/game/components/belt.js");
const testPath = Object.create(BeltPath.prototype);
testPath.worldBounds = new RealRectangle(-48 * 32, -4 * 32, 96 * 32, 8 * 32);
testPath.checkIsPotatoMode = () => false;
let transforms = 0;
testPath.entityPath = Array.from({ length: 96 }, (_, i) => {
    const component = Object.create(StaticMapEntityComponent.prototype);
    component.origin = new RotationVec(i - 48, (i % 7) - 3);
    component.rotation = i % 4 * 90;
    const b = Object.create(BeltComponent.prototype);
    b.direction = ["top", "right", "left"][i % 3];
    b.transformBeltToLocalSpace = function (progress) {
        transforms++;
        return BeltComponent.prototype.transformBeltToLocalSpace.call(this, progress);
    };
    return { components: { StaticMapEntity: component, Belt: b } };
});
const aItem = { id: "a", equals(other) { return other === this; } };
const bItem = { id: "b", equals(other) { return other === this; } };
testPath.spacingToFirstItem = 0.137;
testPath.items = [];
const total = testPath.entityPath.reduce((sum, e) => sum + e.components.Belt.getEffectiveLengthTiles(), 0);
for (let distance = testPath.spacingToFirstItem, i = 0; distance < total - 0.02; i++) {
    const spacing = Math.min(i % 7 === 0 ? 0.5 : 0.25, total - distance);
    testPath.items.push([spacing, i % 11 < 8 ? aItem : bItem]);
    distance += spacing;
}
const initialItems = testPath.items.map(([d, i]) => [d, i.id]);
function recordBeltDraw(visibleRect, cull) {
    transforms = 0;
    const stacks = [];
    testPath.drawDrawStack = (stack, _params, prop) => {
        if (stack.length) stacks.push([prop, Array.from(stack, ([pos, item]) => [pos.x, pos.y, item.id])]);
    };
    testPath.draw({ visibleRect }, cull);
    return { stacks, transforms };
}
for (const rect of [
    new RealRectangle(-2000, -2000, 4000, 4000),
    new RealRectangle(-180, -90, 360, 180),
    new RealRectangle(-960, -128, 32, 32),
    new RealRectangle(0, 0, 1, 1),
    new RealRectangle(32 + config.defaultItemDiameter, -128, 64, 256),
    new RealRectangle(2000, 2000, 1, 1)
]) {
    const reference = recordBeltDraw(rect, false);
    const optimized = recordBeltDraw(rect, true);
    assert.deepEqual(optimized.stacks, reference.stacks);
    assert(optimized.transforms <= reference.transforms);
}
const near = new RealRectangle(-180, -90, 360, 180);
const beforeCull = recordBeltDraw(near, false);
const afterCull = recordBeltDraw(near, true);
assert(beforeCull.stacks.length > 0);
assert(afterCull.transforms < beforeCull.transforms / 2);
assert.deepEqual(testPath.items.map(([d, i]) => [d, i.id]), initialItems);
assert.equal(testPath.spacingToFirstItem, 0.137);
console.log("PASS: conservative belt tile culling preserves exact visible item positions, grouping and state");


// Actual resource draw loop: compare visible native item calls, order, covered
// tiles and context state, including negative chunks and fractional edges.
stubs["../../core/web_performance"] = { isWebEdition: true };
stubs["../../core/draw_utils"] = { drawSpriteClipped() {} };
const { MapResourcesSystem } = load("src/js/game/systems/map_resources.js");
const resourceSystem = Object.create(MapResourcesSystem.prototype);
let lowQualityMapResources = false;
resourceSystem.root = { buffers: { getForKey: () => ({}) },
    app: { settings: { getAllSettings: () => ({ lowQualityMapResources }) } } };
let resourceCalls = 0;
let visibleResources = [];
const resources = ["shape", "color"].map(id => ({
    drawItemCenteredClipped(x, y, params, diameter) {
        resourceCalls++;
        if (params.visibleRect.containsCircle(x, y, diameter / 2)) {
            visibleResources.push([id, x, y, diameter, params.context.globalAlpha]);
        }
    }
}));
const resourceChunk = {
    x: -2, y: -1, tileX: -32, tileY: -16, renderKey: "test-resource",
    lowerLayer: Array.from({ length: 16 }, (_, x) => Array.from({ length: 16 }, (_, y) =>
        (x + y) % 5 ? resources[(x+y)%2] : null)),
    contents: Array.from({ length: 16 }, (_, x) => Array.from({ length: 16 }, (_, y) =>
        (x+y)%7 === 0 ? {} : null)),
    patches: [{ pos: { x: 8, y: 8 }, item: resources[0] }]
};
config.mapChunkWorldSize = config.mapChunkSize * config.tileSize;
function resourceDraw(rect, crop) {
    resourceCalls = 0;
    visibleResources = [];
    const context = { globalAlpha: 1, imageSmoothingEnabled: true };
    resourceSystem.drawChunk({ visibleRect: rect, context, zoomLevel: 1 }, resourceChunk, crop);
    assert.equal(context.globalAlpha, 1);
    assert.equal(context.imageSmoothingEnabled, true);
    return { calls: resourceCalls, draws: visibleResources };
}
for (const low of [false, true]) {
    lowQualityMapResources = low;
    for (const rect of [
        new RealRectangle(-1200,-700,900,900),
        new RealRectangle(-1000.3,-490.7,76.2,52.4),
        new RealRectangle(-1024,-512,10,10),
        new RealRectangle(-520,-10,50,50),
        new RealRectangle(-2000,-2000,1,1)
    ]) {
        const reference = resourceDraw(rect, false);
        const optimized = resourceDraw(rect, true);
        assert.deepEqual(optimized.draws, reference.draws);
        assert(optimized.calls <= reference.calls);
        if (low) assert.equal(optimized.calls, reference.calls);
    }
}
lowQualityMapResources = false;
const partialResourceRect = new RealRectangle(-1000.3,-490.7,76.2,52.4);
assert(resourceDraw(partialResourceRect, true).draws.length > 0);
assert(resourceDraw(partialResourceRect, true).calls < resourceDraw(partialResourceRect, false).calls / 2);
console.log("PASS: resource tile range preserves visible draw order, occupancy, edge clipping and low-quality mode");

// Golden trace from web-port bfe74a26. Exercise real admission, compression,
// repeated blocked output attempts, release, speed change and final drain.
function traceTransport(length) {
    const hash = require("node:crypto").createHash("sha256");
    let speed = 4;
    let tick = 0;
    const accepted = [];
    const emitted = [];
    const calls = [];
    const path = Object.assign(Object.create(BeltPath.prototype), {
        root: { hubGoals: { getBeltBaseSpeed: () => speed }, dynamicTickrate: { deltaSeconds: 1 / 60 } },
        items: [], spacingToFirstItem: length, numCompressedItemsAfterFirstItem: 0,
        boundAcceptor(item, excess) {
            calls.push([item, excess]);
            if (tick < 240) return false;
            emitted.push(item);
            return true;
        },
    });
    let compressed = false;
    for (; tick < 1200; tick++) {
        calls.length = 0;
        if (tick === 300) speed = 12;
        const item = (accepted.length % 2 ? "color" : "shape") + accepted.length;
        const added = tick > 0 && tick < 500 && path.tryAcceptItem(item);
        if (added) accepted.push(item);
        path.update();
        compressed ||= path.numCompressedItemsAfterFirstItem > 0;
        assert.equal(accepted.length, emitted.length + path.items.length);
        const total = path.items.reduce((sum, pair) => sum + pair[0], path.spacingToFirstItem);
        assert(Math.abs(total - length) < 1e-7);
        hash.update(JSON.stringify([tick, added, calls, path.spacingToFirstItem,
            path.items, path.numCompressedItemsAfterFirstItem, emitted.length]));
    }
    assert.deepEqual(emitted, accepted);
    assert(accepted.length > 10);
    if (length === 2) assert(compressed);
    return hash.digest("hex");
}
assert.deepEqual([2, 24].map(traceTransport), [
    "866c0607b0926f9b585980215d014f2af61d73deb89c2a4ab4db5fe790d1a629",
    "13be7e33e9c5ad15a4cbec0b186c4657d9c3be8d7fc42b8340599e110922b4ab",
]);
console.log("PASS: deterministic belt intake, congestion, release, upgrade and drain");

// Isolate path edits from map lookup. Both segments and the merged path use
// the engine's real curved lengths, split, extension and compression logic.
{
    const { BeltPath: EditablePath } = load("src/js/game/belt_path.js");
    EditablePath.prototype.computeAcceptingEntityAndSlot = () => ({});
    EditablePath.prototype.computeBounds = () => null;
    const entities = ["top", "left", "top", "right", "top"].map(direction => ({
        components: { Belt: Object.assign(Object.create(BeltComponent.prototype), { direction }) },
    }));
    const root = { hubGoals: { getBeltBaseSpeed: () => 4 }, dynamicTickrate: { deltaSeconds: 1 / 60 } };
    const path = new EditablePath(root, entities.slice());
    const near = (a, b) => assert(Math.abs(a - b) < 1e-10, a + " != " + b);
    function check(segment, expected) {
        let position = segment.spacingToFirstItem;
        assert.equal(segment.items.length, expected.length);
        segment.items.forEach(([distance, item], i) => {
            assert.equal(item, expected[i][1]);
            near(position, expected[i][0]);
            position += distance;
        });
        near(position, segment.totalLength);
        near(segment.totalLength, segment.computeTotalLength());
        for (const e of segment.entityPath) assert.equal(e.components.Belt.assignedPath, segment);
    }
    path.spacingToFirstItem = 0.5;
    path.items = [[0.8, "a"], [0.7, "b"], [1.1, "removed"], [0.9, "c"], [0.56, "d"]];
    const tail = path.deleteEntityOnPathSplitIntoTwo(entities[2]);
    assert.equal(entities[2].components.Belt.assignedPath, null);
    check(path, [[0.5, "a"], [1.3, "b"]]);
    check(tail, [[0.32, "c"], [1.22, "d"]]);
    path.extendOnEnd(entities[2]);
    path.extendByPath(tail);
    check(path, [[0.5, "a"], [1.3, "b"], [3.1, "c"], [4, "d"]]);
    const delivered = [];
    path.boundAcceptor = item => { delivered.push(item); return true; };
    for (let i = 0; i < 300; i++) path.update();
    assert.deepEqual(delivered, ["d", "c", "b", "a"]);
    check(path, []);
    console.log("PASS: curved path split, removed item, reconnection, transfer and drain");
}

// Re-serializing a saved distance must not shave another 0.0001 tile off it.
{
    const utils = load("src/js/core/utils.js");
    stubs["../core/utils"] = utils;
    const { TypePositiveNumber, TypeNumber } = load("src/js/savegame/serialization_data_types.js");
    const distance = new TypePositiveNumber();
    const signed = new TypeNumber();
    for (let i = 0; i <= 20000; i++) {
        const saved = i / 10000;
        assert.equal(distance.serialize(saved), saved);
        assert.equal(signed.serialize(-saved), -saved);
        const between = (i + 0.75) / 10000;
        assert.equal(distance.serialize(between), saved);
        assert.equal(signed.serialize(-between), -(i + 1) / 10000);
    }
    console.log("PASS: repeated save precision and floor semantics between four-decimal values");
}
