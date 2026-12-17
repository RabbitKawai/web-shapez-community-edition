/* typehints:start */
import { GameRoot } from "./root";
/* typehints:end */

import { globalConfig } from "../core/config";
import { isWebEdition } from "../core/web_performance";
import { BasicSerializableObject, types } from "../savegame/serialization";

const MAX_LOGIC_STEPS_IN_QUEUE = 3;

// Foreground web frames can arrive slower than the selected fixed tick rate.
// Retain a small, bounded backlog and limit work per callback to avoid spirals
// of death. These are scheduling limits, not changes to simulation delta.
const WEB_MAX_BACKLOG_MS = 250;
const WEB_MAX_LOGIC_CPU_MS = 12;
const WEB_MAX_STEPS_AT_60_HZ = 8;
const WEB_TICK_EPSILON_MS = 1e-7;

export class GameTime extends BasicSerializableObject {
    /**
     * @param {GameRoot} root
     */
    constructor(root) {
        super();
        this.root = root;

        // Current ingame time seconds, not incremented while paused
        this.timeSeconds = 0;

        // Current "realtime", a timer which always is incremented no matter whether the game is paused or no
        this.realtimeSeconds = 0;

        // The adjustment, used when loading savegames so we can continue where we were
        this.realtimeAdjust = 0;

        // Store how much time we have in bucket
        this.logicTimeBudget = 0;
        this.lastWebPageVisible = null;
    }

    static getId() {
        return "GameTime";
    }

    static getSchema() {
        return {
            timeSeconds: types.float,
            realtimeSeconds: types.float,
        };
    }

    /**
     * Fetches the new "real" time, called from the core once per frame, since performance now() is kinda slow
     */
    updateRealtimeNow() {
        this.realtimeSeconds = performance.now() / 1000.0 + this.realtimeAdjust;
    }

    /**
     * Returns the ingame time in milliseconds
     */
    getTimeMs() {
        return this.timeSeconds * 1000.0;
    }

    /**
     * Internal method to generate new logic time budget
     * @param {number} deltaMs
     */
    usesWebCatchup() {
        return isWebEdition && this.root.app.pageVisible &&
            !(G_IS_DEV && globalConfig.debug.framePausesBetweenTicks);
    }

    internalAddDeltaToBudget(deltaMs, catchup = this.usesWebCatchup()) {
        // Only update if game is supposed to update
        if (this.root.hud.shouldPauseGame()) {
            this.logicTimeBudget = 0;
        } else {
            this.logicTimeBudget += deltaMs;
        }

        // Check for too big pile of updates -> reduce it to 1
        // TODO: Does this "3" have the same meaning as MAX_LOGIC_STEPS_IN_QUEUE?
        let maxLogicSteps = Math.max(
            3,
            (MAX_LOGIC_STEPS_IN_QUEUE * this.root.dynamicTickrate.currentTickRate) / 60
        );
        if (G_IS_DEV && globalConfig.debug.framePausesBetweenTicks) {
            maxLogicSteps *= 1 + globalConfig.debug.framePausesBetweenTicks;
        }

        const maxBudget = catchup ? WEB_MAX_BACKLOG_MS :
            this.root.dynamicTickrate.deltaMs * maxLogicSteps;
        if (this.logicTimeBudget > maxBudget) {
            this.logicTimeBudget = maxBudget;
        }
    }

    /**
     * Performs update ticks based on the queued logic budget
     * @param {number} deltaMs
     * @param {function():boolean} updateMethod
     */
    performTicks(deltaMs, updateMethod) {
        if (isWebEdition) {
            // rAF and the background worker have different clocks. Do not
            // carry a foreground backlog or double-count the switch interval.
            const visible = this.root.app.pageVisible;
            if (this.lastWebPageVisible !== null && visible !== this.lastWebPageVisible) {
                this.logicTimeBudget = 0;
                deltaMs = 0;
            }
            this.lastWebPageVisible = visible;
            if (!Number.isFinite(deltaMs) || deltaMs < 0) deltaMs = 0;
        }
        const catchup = this.usesWebCatchup();
        this.internalAddDeltaToBudget(deltaMs, catchup);

        let effectiveDelta = this.root.dynamicTickrate.deltaMs;
        if (G_IS_DEV && globalConfig.debug.framePausesBetweenTicks) {
            effectiveDelta += globalConfig.debug.framePausesBetweenTicks * this.root.dynamicTickrate.deltaMs;
        }

        // Update physics & logic. The fixed delta, execution order and
        // number of simulated seconds per completed tick are unchanged.
        const epsilon = catchup ? WEB_TICK_EPSILON_MS : 0;
        const maxSteps = catchup ? Math.max(WEB_MAX_STEPS_AT_60_HZ,
            Math.ceil(WEB_MAX_STEPS_AT_60_HZ * this.root.dynamicTickrate.currentTickRate / 60)) : Infinity;
        let steps = 0;
        let deadline = 0;
        while (this.logicTimeBudget + epsilon >= effectiveDelta) {
            if (catchup && steps === 0) deadline = performance.now() + WEB_MAX_LOGIC_CPU_MS;
            this.logicTimeBudget = catchup ? Math.max(0, this.logicTimeBudget - effectiveDelta) :
                this.logicTimeBudget - effectiveDelta;

            if (!updateMethod()) {
                // Gameover happened or so, do not update anymore
                return;
            }

            // Step game time
            this.timeSeconds += this.root.dynamicTickrate.deltaSeconds;
            if (catchup) {
                ++steps;
                // A single tick cannot be interrupted safely. Yield between
                // ticks and keep the remaining time for later callbacks.
                if (steps >= maxSteps || (this.logicTimeBudget + epsilon >= effectiveDelta &&
                    performance.now() >= deadline)) break;
            }
        }
    }

    /**
     * Returns ingame time in seconds
     * @returns {number} seconds
     */
    now() {
        return this.timeSeconds;
    }

    /**
     * Returns "real" time in seconds
     * @returns {number} seconds
     */
    realtimeNow() {
        return this.realtimeSeconds;
    }

    /**
     * Returns "real" time in seconds
     * @returns {number} seconds
     */
    systemNow() {
        return (this.realtimeSeconds - this.realtimeAdjust) * 1000.0;
    }

    deserialize(data) {
        const errorCode = super.deserialize(data);
        if (errorCode) {
            return errorCode;
        }

        // Adjust realtime now difference so they match
        this.realtimeAdjust = this.realtimeSeconds - performance.now() / 1000.0;
        this.updateRealtimeNow();
    }
}
