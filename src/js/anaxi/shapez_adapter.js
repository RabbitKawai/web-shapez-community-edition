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
            status.textContent = error instanceof Error ? error.message : String(error);
        } finally {
            busy = false;
            for (const control of controls.querySelectorAll("button,select")) control.disabled = false;
        }
    }

    async function render(message = "") {
        controls.replaceChildren();
        status.textContent = message || (cloud.isSignedIn() ? "Signed in. Backups are opt-in." : "Local saves are unchanged.");
        if (!cloud.isSignedIn()) {
            button("Sign in with Google", async () => {
                await cloud.signIn();
                await render();
            });
        } else {
            button("Sign out", async () => {
                await cloud.signOut();
                await render();
            });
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
                    await cloud.uploadBackup(GAME, slot.value, data);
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
                        const data = await cloud.downloadBackup(GAME, remote.value);
                        const validator = new Savegame(state.app, {
                            internalId: "anaxi-validation",
                            metaDataRef: { internalId: "anaxi-validation", lastUpdate: 0, version: 0, level: 0, name: null }
                        });
                        if (!data || !data.dump || !validator.internalVerifyEntry(data).result) {
                            throw new Error("Incompatible or invalid save.");
                        }
                        await manager.importSavegame(data);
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
                status.textContent = error instanceof Error ? error.message : String(error);
            }
        }
        button("Close", () => dialog.close());
    }
    dialog.showModal();
    run(() => render());
}
