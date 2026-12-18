import { encode, decode } from "@msgpack/msgpack";
import { Savegame } from "../savegame/savegame";
import * as cloud from "./client";

const GAME = "shapez-ce";

export function openCloudSaves(state) {
    const manager = state.app.savegameMgr;
    const dialog = document.createElement("dialog");
    dialog.style.cssText = "width:min(90vw,440px);max-height:85vh;overflow:auto;padding:20px;border:1px solid #888;border-radius:8px;background:#f5f5f5;color:#222;font:16px sans-serif;z-index:99999";
    const title = document.createElement("h2");
    title.textContent = "Anaxi Cloud Save";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const controls = document.createElement("div");
    controls.style.cssText = "display:grid;gap:8px";
    dialog.append(title, status, controls);
    document.body.appendChild(dialog);
    let busy = false;
    let loginAbort = null;
    const cancelLogin = document.createElement("button");
    cancelLogin.type = "button";
    cancelLogin.textContent = "Cancel sign-in";
    cancelLogin.hidden = true;
    cancelLogin.addEventListener("click", () => { if (loginAbort) loginAbort.abort(); });
    dialog.appendChild(cancelLogin);
    dialog.addEventListener("cancel", e => { if (busy) e.preventDefault(); });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });

    function button(label, action) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.style.cssText = "padding:10px;border:1px solid #888;border-radius:4px;background:white;color:#222;cursor:pointer";
        b.addEventListener("click", () => {
            if (busy) return;
            run(action);
        });
        controls.appendChild(b);
        return b;
    }

    function select(label, items) {
        const wrapper = document.createElement("label");
        wrapper.textContent = label;
        const element = document.createElement("select");
        element.style.cssText = "display:block;width:100%;padding:8px;color:#222;background:white";
        for (const item of items) {
            const option = document.createElement("option");
            option.value = item.id;
            option.textContent = item.label;
            element.appendChild(option);
        }
        wrapper.appendChild(element);
        controls.appendChild(wrapper);
        return element;
    }

    async function run(action) {
        busy = true;
        for (const control of controls.querySelectorAll("button,select")) control.disabled = true;
        try {
            await action();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // Never retry a write after the session changes. Offer reconnection
            // immediately and let the player explicitly choose their next action.
            if (!cloud.isSignedIn()) await render(message);
            else status.textContent = message;
        } finally {
            busy = false;
            for (const control of controls.querySelectorAll("button,select")) control.disabled = false;
        }
    }

    async function render(message = "") {
        controls.replaceChildren();
        status.textContent = message || (cloud.isSignedIn() ? "Signed in. Backups are opt-in." : "Local saves are unchanged.");
        if (!cloud.isSignedIn()) {
            button("Connect Anaxi account", async () => {
                loginAbort = new AbortController();
                cancelLogin.hidden = false;
                status.textContent = "Approve this game in the Anaxi hub window.";
                try {
                    await cloud.signIn(loginAbort.signal);
                    await render();
                } finally {
                    loginAbort = null;
                    cancelLogin.hidden = true;
                }
            });
        } else {
            button("Sign out", async () => {
                await cloud.signOut();
                await render();
            });
            try {
                const playtime = await cloud.getPlaytime();
                const seconds = playtime.games.find(g => g.gameId === GAME)?.seconds || 0;
                const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60);
                const time = document.createElement("p");
                time.textContent = "Playtime: " + hours + "h " + minutes + "m " + (seconds % 60) + "s";
                controls.appendChild(time);
                button(playtime.enabled ? "Turn playtime tracking off" : "Turn playtime tracking on", async () => {
                    if (!playtime.enabled && !window.confirm("Record active game time to your Anaxi account? You can turn this off or clear your record in the Anaxi hub.")) return;
                    await cloud.setPlaytimeEnabled(!playtime.enabled);
                    await render(playtime.enabled ? "Playtime tracking disabled." : "Playtime tracking enabled.");
                });
            } catch (error) {
                if (!cloud.isSignedIn()) return render(error instanceof Error ? error.message : String(error));
                // Cloud backup controls remain available if tracking is unavailable.
            }
            const local = manager.getSavegamesMetaData();
            if (local.length) {
                const slot = select("Local save", local.map(s => ({
                    id: s.internalId, label: (s.name || "Unnamed") + " / Lv. " + (s.level || 0)
                })));
                button("Create cloud backup", async () => {
                    const game = manager.getSavegameById(slot.value);
                    if (!game) throw new Error("Local save not found.");
                    const data = await game.readAsync();
                    if (!data.dump) throw new Error("Empty saves cannot be uploaded.");
                    const name = local.find(s => s.internalId === slot.value)?.name || null;
                    const payload = encode({ format: 1, data, name });
                    await cloud.uploadBackup(GAME, slot.value, payload);
                    await render("Cloud backup created.");
                });
            }
            button("Refresh cloud backups", () => render());
            try {
                const backups = await cloud.listBackups(GAME);
                if (backups.length) {
                    const remote = select("Cloud backup", backups.map(b => ({
                        id: b.id, label: new Date(b.createdAt).toLocaleString() + " / " + b.slotId.slice(0, 8)
                    })));
                    button("Restore as new local save", async () => {
                        if (manager.getSavegamesMetaData().length >= 30) throw new Error("No free local save slot.");
                        const payload = await cloud.downloadBackup(GAME, remote.value);
                        const backup = payload instanceof Uint8Array ? decode(payload) : { format: 1, data: payload, name: null };
                        if (!backup || backup.format !== 1 || !backup.data || !backup.data.dump) {
                            throw new Error("Unsupported or invalid save.");
                        }
                        await restoreNewSlot(state.app, manager, backup);
                        state.renderMainMenu();
                        state.renderSavegames();
                        await render("Restored to a new local slot.");
                    });
                    button("Delete selected cloud backup", async () => {
                        if (!window.confirm("Delete this cloud backup? Local saves are unchanged.")) return;
                        await cloud.deleteBackup(GAME, remote.value);
                        await render("Cloud backup deleted.");
                    });
                }
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (!cloud.isSignedIn()) return render(message);
                status.textContent = message;
            }
        }
        button("Close", () => dialog.close());
    }
    dialog.showModal();
    run(async () => {
        try { await cloud.restoreSession(); } catch (error) { await render(String(error)); return; }
        await render();
    });
}

// A restore never uses the manager's automatic prune path. Persist only a new file,
// then commit its metadata; on failure remove only the new file and entry.
export async function restoreNewSlot(app, manager, backup) {
    const entries = manager.getSavegamesMetaData();
    if (entries.length >= 30) throw new Error("No free local save slot.");
    const id = manager.generateInternalId();
    const data = backup.data;
    const meta = { internalId: id, lastUpdate: Date.now(), version: Savegame.getCurrentVersion(),
        level: 0, name: typeof backup.name === "string" ? backup.name.slice(0, 120) : null };
    const game = new Savegame(app, { internalId: id, metaDataRef: meta });
    if (!data || !data.dump || !game.internalVerifyEntry(data).result) throw new Error("Incompatible or invalid save.");
    game.currentData = data;
    const level = game.hasGameDump() ? data.dump.hubGoals.level : 0;
    meta.level = Number.isSafeInteger(level) && level >= 0 ? level : 0;
    try {
        await game.writeAsync();
        if (entries.length >= 30) throw new Error("No free local save slot.");
        entries.unshift(meta);
        await manager.writeAsync();
    } catch (error) {
        const index = entries.indexOf(meta);
        if (index !== -1) {
            entries.splice(index, 1);
            // Never delete payload until the metadata rollback has persisted.
            try { await manager.writeAsync(); } catch (_) { throw new Error("Restore failed while updating local metadata. Reload before retrying."); }
        }
        try { await game.deleteAsync(); } catch (_) {}
        throw error;
    }
}
