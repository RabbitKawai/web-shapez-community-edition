// Preferences are local to each browser; hardware hints only determine initial defaults.
export const isWebEdition = typeof ipcRenderer === "undefined";
export const performanceKeys = ["limitRenderResolution", "limitCanvasCache", "disableMenuAnimation"];

export function getDefaultLowSpecMode() {
    if (!isWebEdition) return false;
    const cores = navigator.hardwareConcurrency || 0;
    const memory = navigator.deviceMemory || 0;
    if ((cores > 0 && cores <= 2) || (memory > 0 && memory <= 4)) return true;
    if (cores >= 4 && memory > 4) return false;
    return /CrOS|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        navigator.userAgentData?.mobile === true;
}

const options = {
    limitRenderResolution: false,
    limitCanvasCache: getDefaultLowSpecMode(),
    disableMenuAnimation: getDefaultLowSpecMode(),
};
export function applyPerformancePreferences(settings) {
    for (const key of performanceKeys) options[key] = isWebEdition && settings[key] === true;
}
export function isCanvasCacheLimited() { return options.limitCanvasCache; }
export function isMenuAnimationDisabled() { return options.disableMenuAnimation; }

// Limit only the main render target, not the viewport or simulation tick rate.
export function getGameRenderDpi(width, height, nativeDpi) {
    if (!options.limitRenderResolution) return nativeDpi;
    const pixelBudget = 1280 * 800;
    return Math.min(nativeDpi, 1, Math.sqrt(pixelBudget / Math.max(1, width * height)));
}
