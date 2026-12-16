import { globalConfig } from "./config";
import { Logger } from "./logging";
import { isCanvasCacheLimited } from "./web_performance";

const logger = new Logger("buffer_utils");

/**
 * @typedef {{
 *   canvas: HTMLCanvasElement,
 *   context: CanvasRenderingContext2D
 * }} CanvasCacheEntry
 */

/**
 * @type {Map<HTMLCanvasElement, CanvasCacheEntry>}
 */
const registeredCanvas = new Map();

/**
 * Buckets for each exact width and height combination
 * @type {Map<string, Array<CanvasCacheEntry>>}
 */
const freeCanvasBuckets = new Map();

/**
 * Track statistics
 */
const stats = {
    vramUsage: 0,
    backlogVramUsage: 0,
    bufferCount: 0,
    numReused: 0,
    numCreated: 0,
};

/**
 *
 * @param {HTMLCanvasElement} canvas
 */
export function getBufferVramUsageBytes(canvas) {
    assert(canvas, "no canvas given");
    assert(Number.isFinite(canvas.width), "bad canvas width: " + canvas.width);
    assert(Number.isFinite(canvas.height), "bad canvas height" + canvas.height);
    return canvas.width * canvas.height * 4;
}

/**
 * Returns stats on the allocated buffers
 */
export function getBufferStats() {
    let numBuffersFree = 0;
    freeCanvasBuckets.forEach(bucket => {
        numBuffersFree += bucket.length;
    });

    return {
        ...stats,
        backlogKeys: freeCanvasBuckets.size,
        backlogSize: numBuffersFree,
    };
}

/**
 * Clears the backlog buffers if they grew too much
 */
export function clearBufferBacklog() {
    // Bound total cached pixel memory, not merely the count in each size bucket.
    const budget = (isCanvasCacheLimited() ? 16 : 64) * 1024 * 1024;
    freeCanvasBuckets.forEach((bucket, key) => {
        while (bucket.length > 64 || (bucket.length && stats.backlogVramUsage > budget)) {
            const entry = bucket.pop();
            stats.backlogVramUsage -= getBufferVramUsageBytes(entry.canvas);
            entry.canvas.width = 0;
            entry.canvas.height = 0;
        }
        if (!bucket.length) freeCanvasBuckets.delete(key);
    });
}

/**
 * Creates a new offscreen buffer
 * @param {Number} w
 * @param {Number} h
 * @returns {[HTMLCanvasElement, CanvasRenderingContext2D]}
 */
export function makeOffscreenBuffer(w, h, { smooth = true, reusable = true, label = "buffer" }) {
    assert(w >= 1 && h >= 1, "Invalid offscreen buffer size: W or H < 1");

    const recommendedSize = 1024 * 1024;
    if (w * h > recommendedSize) {
        logger.warn("Creating huge buffer:", w, "x", h, "with label", label);
    }

    w = Math.floor(w);
    h = Math.floor(h);

    let canvas = null;
    let context = null;

    // Ok, search in cache first
    const key = w + "x" + h;
    const bucket = freeCanvasBuckets.get(key);

    if (bucket && bucket.length) {
        const entry = bucket.pop();
        canvas = entry.canvas;
        context = entry.context;
        if (!bucket.length) freeCanvasBuckets.delete(key);

        // Restore the same initial context state as a newly allocated buffer.
        context.restore();
        context.save();
        context.clearRect(0, 0, canvas.width, canvas.height);
        canvas.style.removeProperty("width");
        canvas.style.removeProperty("height");

        stats.numReused++;
        stats.backlogVramUsage -= getBufferVramUsageBytes(canvas);
    }

    // None found , create new one
    if (!canvas) {
        canvas = document.createElement("canvas");
        context = canvas.getContext("2d" /*, { alpha } */);

        stats.numCreated++;

        canvas.width = w;
        canvas.height = h;

        // Initial state
        context.save();
    }

    // @ts-ignore
    canvas.label = label;

    context.imageSmoothingEnabled = smooth;
    context.imageSmoothingQuality = globalConfig.smoothing.quality;

    if (reusable) {
        registerCanvas(canvas, context);
    }

    return [canvas, context];
}

/**
 * Frees a canvas
 * @param {HTMLCanvasElement} canvas
 */
export function registerCanvas(canvas, context) {
    if (registeredCanvas.has(canvas)) {
        logger.error("Tried to register a canvas twice");
        return;
    }
    registeredCanvas.set(canvas, { canvas, context });

    stats.bufferCount += 1;
    const bytesUsed = getBufferVramUsageBytes(canvas);
    stats.vramUsage += bytesUsed;
}

/**
 * Frees a canvas
 * @param {HTMLCanvasElement} canvas
 */
export function freeCanvas(canvas) {
    assert(canvas, "Canvas is empty");

    const data = registeredCanvas.get(canvas);
    if (!data) {
        logger.error("Tried to free unregistered canvas of size", canvas.width, canvas.height);
        return;
    }
    registeredCanvas.delete(canvas);

    const key = canvas.width + "x" + canvas.height;
    const bucket = freeCanvasBuckets.get(key);
    if (bucket) {
        bucket.push(data);
    } else {
        freeCanvasBuckets.set(key, [data]);
    }

    stats.bufferCount -= 1;

    const bytesUsed = getBufferVramUsageBytes(canvas);
    stats.vramUsage -= bytesUsed;
    stats.backlogVramUsage += bytesUsed;
}
