// Browser-local performance preference. Conservative on first launch, user-overridable.
let enabled = typeof ipcRenderer === "undefined";

export function getDefaultLowSpecMode() {
    return typeof ipcRenderer === "undefined";
}

export function setLowSpecMode(value) {
    enabled = getDefaultLowSpecMode() && value;
}

export function isLowSpecMode() {
    return enabled;
}

// Limit only the main render target, not the viewport or simulation tick rate.
export function getGameRenderDpi(width, height, nativeDpi) {
    if (!isLowSpecMode()) return nativeDpi;
    const pixelBudget = 1280 * 800;
    return Math.min(nativeDpi, 1, Math.sqrt(pixelBudget / Math.max(1, width * height)));
}
