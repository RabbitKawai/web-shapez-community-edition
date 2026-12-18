// In-memory D1-compatible adapter for isolated API and browser integration tests.
// Never deploy this module; all data and credentials are synthetic.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export class D1 {
    constructor() {
        this.db = new DatabaseSync(":memory:");
        this.db.exec("PRAGMA foreign_keys=ON;");
        this.db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
    }
    prepare(sql) {
        const db = this.db;
        let values = [];
        const normalize = row => row && Object.fromEntries(Object.entries(row).map(([key,value]) =>
            [key, value instanceof Uint8Array ? Array.from(value) : value]));
        const statement = {
            bind(...args) { values = args.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v); return statement; },
            async first() { return normalize(db.prepare(sql).get(...values)) || null; },
            async all() { return { success: true, results: db.prepare(sql).all(...values).map(normalize) }; },
            async run() { return { success: true, meta: { changes: db.prepare(sql).run(...values).changes } }; }
        };
        return statement;
    }
    async batch(statements) {
        this.db.exec("BEGIN");
        try {
            const results = [];
            for (const statement of statements) results.push(await statement.run());
            this.db.exec("COMMIT");
            return results;
        } catch (error) {
            this.db.exec("ROLLBACK");
            throw error;
        }
    }
}

