-- Anaxi API initial development schema.
CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    google_sub TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_states (
    state_hash TEXT PRIMARY KEY,
    origin TEXT NOT NULL,
    verifier TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_states_expiry ON oauth_states(expires_at);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS backups (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    game_id TEXT NOT NULL,
    slot_id TEXT NOT NULL,
    object_key TEXT NOT NULL UNIQUE,
    size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS backups_owner_game ON backups(user_id, game_id, created_at DESC);

-- D1-backed immutable save payloads. Each row stays below D1's 2 MB limit.
CREATE TABLE IF NOT EXISTS backup_chunks (
    backup_id TEXT NOT NULL REFERENCES backups(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL CHECK(chunk_index >= 0),
    payload BLOB NOT NULL CHECK(length(payload) BETWEEN 1 AND 524288),
    PRIMARY KEY (backup_id, chunk_index)
);


-- One-time proof-bound login handoffs. No session bearer is stored here.
CREATE TABLE IF NOT EXISTS auth_handoffs (
    proof_hash TEXT PRIMARY KEY,
    state_hash TEXT NOT NULL UNIQUE,
    origin TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    user_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
    canceled INTEGER NOT NULL DEFAULT 0 CHECK(canceled IN (0,1))
);
CREATE INDEX IF NOT EXISTS auth_handoffs_expiry ON auth_handoffs(expires_at);

-- Playtime is opt-in. Store aggregate seconds and the last report watermark only.
CREATE TABLE IF NOT EXISTS playtime_preferences (
    user_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1))
);
CREATE TABLE IF NOT EXISTS playtime_totals (
    user_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    game_id TEXT NOT NULL,
    total_seconds INTEGER NOT NULL DEFAULT 0 CHECK(total_seconds >= 0),
    last_report_ms INTEGER NOT NULL,
    last_report_id TEXT NOT NULL,
    PRIMARY KEY (user_id, game_id)
);

-- Origin-bound delegated game session, revoked when the hub root session ends.
CREATE TABLE IF NOT EXISTS linked_sessions (
    token_hash TEXT PRIMARY KEY,
    root_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
    origin TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS linked_sessions_root_origin ON linked_sessions(root_hash, origin);

-- One-time proof-bound connection authorized by the hub, not a Google token.
CREATE TABLE IF NOT EXISTS link_handoffs (
    proof_hash TEXT PRIMARY KEY,
    root_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
    origin TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS link_handoffs_expiry ON link_handoffs(expires_at);
