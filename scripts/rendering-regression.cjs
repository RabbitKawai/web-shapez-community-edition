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
const modules = new Map();
const stubs = {
    "./config": { globalConfig: config }, "../core/config": { globalConfig: config },
    "./logging": { Logger }, "../core/logging": { Logger },
    "./web_performance": { isCanvasCacheLimited: () => true },
    "./map": { BaseMap: class {} },
    "../savegame/serialization": { BasicSerializableObject: class {}, types: {} },
};
function load(path) {
    const code = ts.transpileModule(fs.readFileSync(path, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText;
    const exports = {};
    vm.runInNewContext(code, {
        exports, module: { exports }, require: id => modules.get(id) || stubs[id] || {},
        document: { createElement: tag => { assert.equal(tag, "canvas"); return new FakeCanvas(); } },
        assert, G_IS_DEV: false, console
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
