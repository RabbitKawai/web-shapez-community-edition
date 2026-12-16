// Use conservative limits only on constrained browser devices. Desktop CE is unchanged.
export function isConstrainedWebDevice() {
    return typeof ipcRenderer === "undefined" &&
        (/CrOS/i.test(navigator.userAgent) ||
            (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 2) ||
            (navigator.deviceMemory > 0 && navigator.deviceMemory <= 4));
}

// Limit the main render target, not the logical game viewport or simulation tick rate.
export function getGameRenderDpi(width, height, nativeDpi) {
    if (!isConstrainedWebDevice()) return nativeDpi;
    const pixelBudget = 1280 * 800;
    return Math.min(nativeDpi, 1, Math.sqrt(pixelBudget / Math.max(1, width * height)));
}
