/* typehints:start */
import { Application } from "@/application";
/* typehints:end */

import { globalConfig } from "../core/config";
import { ExplainedResult } from "../core/explained_result";
import { Logger } from "../core/logging";
import { ReadWriteProxy } from "../core/read_write_proxy";
import { SaveConflict } from "../platform/browser_storage";
import { SavegameSerializer } from "./savegame_serializer";
import { Savegame } from "./savegame";
const maxSavegames = 30;
const logger = new Logger("savegame_manager");

/**
 * @typedef {import("./savegame_typedefs").SavegamesData} SavegamesData
 * @typedef {import("./savegame_typedefs").SavegameMetadata} SavegameMetadata
 */

/** @enum {string} */
export const enumLocalSavegameStatus = {
    offline: "offline",
    synced: "synced",
};

export class SavegameManager extends ReadWriteProxy {
    constructor(app, storage) {
        super(storage, "savegames.bin");

        /** @type {Application} */
        this.app = app;

        this.currentData = this.getDefaultData();
    }

    // RW Proxy Impl
    /**
     * @returns {SavegamesData}
     */
    getDefaultData() {
        return {
            version: this.getCurrentVersion(),
            savegames: [],
        };
    }

    getCurrentVersion() {
        return 1002;
    }

    verify(data) {
        if (this.storage.supportsAtomicSaveChanges && !Array.isArray(data.savegames)) {
            return ExplainedResult.bad("Invalid save index");
        }
        return ExplainedResult.good();
    }

    /**
     *
     * @param {SavegamesData} data
     */
    migrate(data) {
        if (data.version < 1001) {
            data.savegames.forEach(savegame => {
                savegame.level = 0;
            });
            data.version = 1001;
        }

        if (data.version < 1002) {
            data.savegames.forEach(savegame => {
                savegame.name = null;
            });
            data.version = 1002;
        }

        return ExplainedResult.good();
    }

    // End rw proxy

    /**
     * @returns {Array<SavegameMetadata>}
     */
    getSavegamesMetaData() {
        return this.currentData.savegames;
    }

    /**
     *
     * @param {string} internalId
     * @returns {Savegame}
     */
    getSavegameById(internalId) {
        const metadata = this.getGameMetaDataByInternalId(internalId);
        if (!metadata) {
            return null;
        }
        return new Savegame(this.app, { internalId, metaDataRef: metadata });
    }

    /**
     * Deletes a savegame
     * @param {SavegameMetadata} game
     */
    deleteSavegame(game) {
        const handle = new Savegame(this.app, {
            internalId: game.internalId,
            metaDataRef: game,
        });

        if (this.storage.supportsAtomicSaveChanges) {
            return this.commitChange(handle, "delete");
        }

        return handle
            .deleteAsync()
            .catch(err => {
                console.warn("Failed to unlink physical savegame file, still removing:", err);
            })
            .then(() => {
                for (let i = 0; i < this.currentData.savegames.length; ++i) {
                    const potentialGame = this.currentData.savegames[i];
                    if (potentialGame.internalId === handle.internalId) {
                        this.currentData.savegames.splice(i, 1);
                        break;
                    }
                }

                return this.writeAsync();
            });
    }

    /**
     * Returns a given games metadata by id
     * @param {string} id
     * @returns {SavegameMetadata}
     */
    getGameMetaDataByInternalId(id) {
        for (let i = 0; i < this.currentData.savegames.length; ++i) {
            const data = this.currentData.savegames[i];
            if (data.internalId === id) {
                return data;
            }
        }
        logger.error("Savegame internal id not found:", id);
        return null;
    }

    isWebSaveListFull() {
        return this.storage.supportsAtomicSaveChanges && this.currentData.savegames.length >= maxSavegames;
    }

    /**
     * Creates a new savegame
     * @returns {Savegame}
     */
    createNewSavegame() {
        const id = this.generateInternalId();

        const metaData = /** @type {SavegameMetadata} */ ({
            lastUpdate: Date.now(),
            version: Savegame.getCurrentVersion(),
            internalId: id,
        });

        // On web, publish the entry only with its first complete snapshot.
        if (!this.storage.supportsAtomicSaveChanges) {
            this.currentData.savegames.push(metaData);
            this.updateAfterSavegamesChanged();
        }

        return new Savegame(this.app, {
            internalId: id,
            metaDataRef: metaData,
        });
    }

    /**
     * Attempts to import a savegame
     * @param {object} data
     */
    async importSavegame(data) {
        if (this.storage.supportsAtomicSaveChanges) {
            if (this.isWebSaveListFull()) throw new Error("Save limit reached (30)");
            const internalId = this.generateInternalId();
            const metadata = {
                internalId, lastUpdate: Date.now(), version: Savegame.getCurrentVersion(),
                level: data?.dump?.hubGoals?.level, name: null,
            };
            const candidate = new Savegame(this.app, { internalId, metaDataRef: metadata });
            if (!data || candidate.migrate(data).isBad()) throw new Error("Unsupported save version");
            const dump = data.dump;
            // The CE schema accepts any object, including an empty new-game placeholder.
            if (
                !Number.isInteger(metadata.level) ||
                !Array.isArray(data.mods) ||
                !Array.isArray(dump.entities) || !dump.entities.length ||
                !Array.isArray(dump.beltPaths) ||
                !["camera", "time", "map", "entityMgr", "gameMode"].every(key =>
                    dump[key] && typeof dump[key] === "object" && !Array.isArray(dump[key])
                ) ||
                candidate.verify(data).isBad() ||
                new SavegameSerializer().verifyLogicalErrors(dump).isBad()
            ) {
                throw new Error("Invalid save data");
            }
            return this.commitChange(candidate, "add", data);
        }

        const savegame = this.createNewSavegame();

        const migrationResult = savegame.migrate(data);
        if (migrationResult.isBad()) {
            return Promise.reject("Failed to migrate: " + migrationResult.reason);
        }

        savegame.currentData = data;
        const verification = savegame.verify(data);
        if (verification.isBad()) {
            return Promise.reject("Verification failed: " + verification.result);
        }

        return savegame.writeSavegameAndMetadata().then(() => this.updateAfterSavegamesChanged());
    }

    /**
     * @param {Savegame} game
     * @param {"add" | "put" | "delete" | "rename"} operation
     * @param {import("./savegame_typedefs").SavegameData=} save
     * @param {string=} name
     */
    async commitChange(game, operation, save = undefined, name = undefined) {
        if (this.changePending) throw new Error("Save operation in progress");
        this.changePending = true;
        try {
            const snapshot = await this.storage.readSaveIndex();
            const index = snapshot ? /** @type {SavegamesData} */ (snapshot.index) : this.getDefaultData();
            if (!this.internalVerifyBasicStructure(index).isGood() ||
                (index.version < this.getCurrentVersion() && this.migrate(index).isBad()) ||
                this.internalVerifyEntry(index).isBad()) {
                throw new Error("Invalid save index");
            }

            // Keep unrelated changes from other tabs. Never resurrect deleted
            // games or overwrite a newer revision of the same game.
            const games = index.savegames;
            const pos = games.findIndex(entry => entry.internalId === game.internalId);
            const previous = game.metaDataRef;
            const next = { ...previous };
            if (operation === "add") {
                if (pos >= 0 || games.length >= maxSavegames) throw new SaveConflict();
                games.unshift(next);
            } else {
                if (pos < 0 || games[pos].lastUpdate !== previous.lastUpdate ||
                    games[pos].name !== previous.name) throw new SaveConflict();
                if (operation === "delete") games.splice(pos, 1);
                else games[pos] = next;
            }
            if (operation === "rename") next.name = name;
            if (save) {
                next.lastUpdate = Math.max(Date.now(), previous.lastUpdate + 1);
                next.version = game.getCurrentVersion();
                next.level = save.dump.hubGoals.level;
            }
            games.sort((a, b) => b.lastUpdate - a.lastUpdate);
            await this.storage.commitSaveChange(game.filename, index, snapshot?.bytes, operation, save);
            this.currentData = index;
            game.metaDataRef = next;
        } finally {
            this.changePending = false;
        }
    }

    /**
     * Hook after the savegames got changed
     */
    updateAfterSavegamesChanged() {
        return this.sortSavegames().then(() => this.writeAsync());
    }

    /**
     * Sorts all savegames by their creation time descending
     * @returns {Promise<any>}
     */
    sortSavegames() {
        this.currentData.savegames.sort((a, b) => b.lastUpdate - a.lastUpdate);
        let promiseChain = Promise.resolve();
        // Preserve every existing browser save, even if an older index exceeds the limit.
        if (this.storage.supportsAtomicSaveChanges) return promiseChain;
        while (this.currentData.savegames.length > maxSavegames) {
            const toRemove = this.currentData.savegames.pop();

            // Try to remove the savegame since its no longer available
            const game = new Savegame(this.app, {
                internalId: toRemove.internalId,
                metaDataRef: toRemove,
            });
            promiseChain = promiseChain
                .then(() => game.deleteAsync())
                .then(
                    () => {},
                    err => {
                        logger.error(this, "Failed to remove old savegame:", toRemove, ":", err);
                    }
                );
        }

        return promiseChain;
    }

    /**
     * Helper method to generate a new internal savegame id
     */
    generateInternalId() {
        return self.crypto.randomUUID();
    }

    // End

    initialize() {
        // A browser tab must not write back an index that may already be stale.
        return this.readAsync().then(() => {
            if (this.storage.supportsAtomicSaveChanges) return this.sortSavegames();
            if (G_IS_DEV && globalConfig.debug.disableSavegameWrite) {
                return Promise.resolve();
            }
            return this.updateAfterSavegamesChanged();
        });
    }
}
