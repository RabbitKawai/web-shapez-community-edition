# Anaxi integration contract

Anaxi is a standalone hub and account/save service for web-port projects.
Production hub: https://anaxi.anaxi.workers.dev/
Current game preview: https://shapez-anaxi-preview.anaxi.workers.dev/

## Integration checklist

1. Register a stable game ID and exact HTTPS game origins in the API Worker,
   game/hub gateway, browser client, and hub connection screen. Do not use
   wildcard origins. Keep preview and production deploys separate.
2. Bind the game's Cloudflare Worker to `anaxi-api` as the `API` service.
   Forward only the allowed same-origin `/api/` requests using `gateway.js`.
   Do not put Google credentials or bearer tokens in client-side code.
3. Reuse `src/js/anaxi/client.js` and `playtime.js`; keep game-dependent
   serialization and UI in the game's own adapter. The hub Worker embeds the
   same client source; update that embedded copy when the shared client changes.
4. Integrate native save serialization, including its version and every
   gameplay-affecting field. Keep device-specific settings local. Upload only
   with the player's explicit action. Validate restores before touching storage,
   create a new local slot, and commit metadata only after the save payload
   is written. Never prune, overwrite or delete existing local progress to
   satisfy a restore. Surface storage errors and allow a manual retry.
5. Integrate playtime only in active gameplay; the callback must return false
   in menus and when paused. Hidden tabs and large timer gaps are ignored.
   Tracking is off by default. Do not send input logs or event histories.
6. Run the regression suite and test login, backup and restore on the isolated
   preview before enabling the production game origin. Test a real Google
   account separately; automated tests use synthetic sessions.

## Shared public browser-client interface

| Function | Behavior |
| --- | --- |
| `restoreSession()` | Returns whether the existing first-party session is valid |
| `signIn(signal?)` | Opens hub connection window; Google authentication is performed by the hub |
| `signOut()` | Disconnects this origin; hub logout revokes its delegated game sessions |
| `isSignedIn()` | Reports the current client-side session state |
| `listBackups(gameId)` | Returns metadata for the signed-in user's backups |
| `uploadBackup(gameId, slotId, bytes)` | Creates an immutable backup; use a UUID slot ID, MessagePack bytes |
| `downloadBackup(gameId, backupId)` | Returns MessagePack bytes, or legacy JSON for shapez |
| `deleteBackup(gameId, backupId)` | Deletes only the chosen remote backup; confirm in UI first |
| `getPlaytime()`, `setPlaytimeEnabled(enabled)`, `clearPlaytime()` | Per-account tracking preference and per-game totals |
| `startPlaytime(gameId, isActive)` | Starts the gameplay sampler and returns a cleanup function |

No client-side bearer or Google token is stored or exposed. The game gateway
uses a first-party HttpOnly cookie; linking is approved in the hub popup.
A session or consent transition discards unreported time. A quota conflict
does not sign the user out. Never automatically repeat a write after 401
or a session-change conflict; show reconnection instead.

## Current constraints

- D1 only (R2 and Zero Trust are not required).
- 8 MiB per backup, 32 MiB per account, 30 backups/account/game, 300 MiB
  cumulative save payload limit. These are application limits, not a promise
  that Cloudflare usage will never reach its free-plan limits.
- Only shapez CE is enabled today. Adding SPD or another title requires
  explicitly registering the origin and game ID, adapting its save format,
  and testing its local restore behavior. Do not assume shapez's UUID slot
  format describes another game's native slots.
- Playtime is an approximate, opt-in foreground gameplay duration. Network
  failure can undercount; uncertain reports are not replayed. It is not an
  anti-cheat or competitive ranking system.
- Current backups are manual. No automatic sync or conflict resolution.
- A second browser can restore a cloud backup after connecting the same
  account. Multiple concurrent game tabs editing local saves still require
  special care; avoid simultaneous local save/restore operations.

## Verification

```sh
node --test anaxi-api/*.test.js
```

The Web port CI also runs `scripts/anaxi-browser-smoke.cjs` against the
built game, simulated linked sessions, the actual API/gateway, and an
isolated in-memory database. It never uses production credentials or D1.
