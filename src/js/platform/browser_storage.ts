import { FsError } from "./fs_error";

interface BrowserFsJob {
    type: string;
    filename?: string;
    contents?: Uint8Array;
    extension?: string;
}

let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
    if (!database) {
        database = new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open("shapez-ce-web", 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore("files");
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        }).catch(error => {
            database = undefined;
            throw error;
        });
    }
    return database;
}

async function fileTransaction<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
    const db = await openDatabase();
    return new Promise<T>((resolve, reject) => {
        const transaction = db.transaction("files", mode);
        const request = operation(transaction.objectStore("files"));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error ?? request.error);
        transaction.onerror = () => reject(transaction.error ?? request.error);
    });
}

function notFound(filename: string): FsError {
    const error = new FsError("File not found: " + filename);
    error.code = "ENOENT";
    return error;
}

function openExternal(extension?: string): Promise<Uint8Array | undefined> {
    return new Promise((resolve, reject) => {
        const input = document.createElement("input");
        input.type = "file";
        if (extension && extension !== "*") input.accept = "." + extension.replace(/^\./, "");
        input.style.display = "none";
        document.body.appendChild(input);
        input.addEventListener("cancel", () => {
            input.remove();
            resolve(undefined);
        }, { once: true });
        input.addEventListener("change", async () => {
            try {
                const file = input.files?.[0];
                resolve(file ? new Uint8Array(await file.arrayBuffer()) : undefined);
            } catch (error) {
                reject(error);
            } finally {
                input.remove();
            }
        }, { once: true });
        try {
            input.click();
        } catch (error) {
            input.remove();
            reject(error);
        }
    });
}

function saveExternal(filename: string, contents: Uint8Array): void {
    const blob = new Blob([new Uint8Array(contents)], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function fileKey(id: string, filename: string): string {
    return JSON.stringify([location.pathname.replace(/index\.html$/, ""), id, filename]);
}

export class SaveConflict extends Error {
    constructor() {
        super("Save changed in another tab");
    }
}

// Compression runs outside IndexedDB. Recheck the exact index read before
// compression inside the same transaction as both writes.
export async function commitBrowserSave(
    id: string,
    filename: string,
    contents: Uint8Array | undefined,
    index: Uint8Array,
    expected: Uint8Array | undefined,
    operation: "add" | "put" | "delete" | "rename"
): Promise<void> {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction("files", "readwrite");
        const store = tx.objectStore("files");
        const indexKey = fileKey(id, "savegames.bin");
        const check = store.get(indexKey);
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error("Save transaction aborted"));
        check.onsuccess = () => {
            try {
                const actual = check.result;
                if (actual?.length !== expected?.length ||
                    expected?.some((byte, i) => actual[i] !== byte)) {
                    throw new SaveConflict();
                }
                const key = fileKey(id, filename);
                if (operation === "delete") store.delete(key);
                else if (operation !== "rename") {
                    if (!contents) throw new Error("Missing save contents");
                    store[operation](contents, key);
                }
                store.put(index, indexKey);
            } catch (error) {
                tx.abort();
                reject(error);
            }
        };
    });
}

export async function browserFsJob(id: string, job: BrowserFsJob): Promise<Uint8Array | void> {
    const filename = job.filename ?? "";
    const key = fileKey(id, filename);
    switch (job.type) {
        case "initialize":
            await openDatabase();
            return;
        case "read": {
            const contents = await fileTransaction("readonly", store => store.get(key));
            if (contents === undefined) throw notFound(filename);
            return new Uint8Array(contents);
        }
        case "write":
            if (!job.contents) throw new Error("Missing file contents");
            await fileTransaction("readwrite", store => store.put(job.contents, key));
            return;
        case "delete":
            await fileTransaction("readwrite", store => store.delete(key));
            return;
        case "open-external":
            return openExternal(job.extension);
        case "save-external":
            if (!job.contents) throw new Error("Missing file contents");
            return saveExternal(filename, job.contents);
        default:
            throw new Error("Unsupported browser storage job: " + job.type);
    }
}
