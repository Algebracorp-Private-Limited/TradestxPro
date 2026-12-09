# XChart Pro — Drawing persistence and synchronisation (Phase 4.1B.16)

| Part | File |
|---|---|
| Migration (not applied to production) | `lib/migrations/010-chart-drawings.ts` |
| Server store | `lib/xchart-pro/drawing-store.ts` |
| API | `app/api/charts/drawings/route.ts` (GET, PUT) |
| Client merge logic | `lib/xchart-pro/sync.ts` |
| Client sync hook | `components/chart/pro/use-drawing-sync.ts` |
| Tests | `tests/xchart-pro-sync.test.ts` |

> **Deployment status.** Migration 010 has been applied only to a local scratch database for testing. It has **not** been applied to production. Until it is applied (with `scripts/migrate.ts --database-url <url> --apply`, after review and authorisation), the API answers 503 and charts keep working from the browser copy exactly as before.

## 1. Model

- **Working copy:** the browser's chart layout (localStorage), as before. It is also the offline copy.
- **Server copy:** one row per user, chart and drawing in `chart_drawings`. A deleted drawing stays as a **tombstone** (no data) so other devices learn about the deletion. `chart_drawing_sets` holds each chart's current **revision** and the revision up to which tombstones were purged.
- Each write raises the chart revision by one; every row written gets that revision as its **version**. A row's version is both its concurrency token and the cursor for incremental reads.

## 2. API

| Request | Result |
|---|---|
| `GET ?chart=<symbol>` | The full live set: `{ revision, full: true, changes }`. |
| `GET ?chart=<symbol>&since=<revision>` | Only rows changed after that revision, tombstones included (with their deletion time). If tombstones after `since` were already purged, the full set is returned with `full: true`. |
| `PUT { chart, ops }` | Each op is `{ id, baseVersion, drawing }` or `{ id, baseVersion, delete: true }`, with `baseVersion` = the version the client last saw (0 = new). |
| → 200 | `{ revision, versions }`: every op applied. |
| → 409 | `{ revision, conflicts }`: at least one row's current version differs from its `baseVersion`. **Nothing** is written; the server's copy of each conflicting row is returned. |
| → 400 / 413 | Invalid batch, over 200 ops, over 500 live drawings, or a body over 1 MB. |
| → 401 / 503 | Not signed in / migration not applied: the client stays local-only. |

**Ownership.** The user id comes only from the session. Every query is scoped to that user id; another user's rows cannot be read or written (tested). The server rewrites `owner`, `chartId` and `instrument` on every drawing.

**Validation.** Every drawing goes through the same instance and geometry validation as import (known tool, point count, finite values, colours, style ranges, text length). The request is rate-limited per user (120 per minute, shared across server instances when migration 009 is present).

**Tombstones** older than 30 days are purged during writes.

## 3. Client

The client stores, per chart, the last revision it has read and, per drawing, the server version and a **fingerprint** of the content last synced (canonical JSON with sorted keys, excluding the fields the server owns). A drawing whose fingerprint differs is a pending local change; a synced drawing missing locally is a pending delete.

**Merge rule (last writer wins, per drawing):**

1. A remote change to a drawing with no pending local change is applied (a tombstone removes it).
2. With a pending local change, the copy with the later `modifiedAt` is kept. A tombstone wins unless the local edit was made after the deletion.
3. A local copy kept over a remote one is re-sent with the remote version as its base, so the retry succeeds.
4. On a full read, drawings that were synced before but are missing from the server set were deleted elsewhere and are removed, unless edited locally since.

**Read cursor.** After a write, the cursor moves to the new revision only if the write directly followed the revision already read. Otherwise another device wrote in between, and the next read must still fetch that change. (The convergence test found this case: without the rule, a device skipped another device's deletion.)

**Triggers.**
- Opening a chart: read (incremental when possible), then push anything made offline or before signing in. Existing browser drawings are uploaded the first time a signed-in user opens the chart.
- Local change: push after 0.8 s without further changes. A 409 is merged and retried (at most three rounds).
- Other tabs: a `BroadcastChannel` message after each successful write makes other tabs on the same chart read the changes.
- Returning to the tab (focus / visibility, at most every 5 s) and coming back online: read, then push.

The toolbar shows the state: *Saved in this browser*, *Syncing…*, *Drawings synced*, *Offline: saved in this browser* or *Sync error: saved in this browser*.

## 4. Tests

- Pure logic: fingerprint invariance, pending changes, every merge case, stored-metadata validation, write validation and ownership rewriting.
- Postgres (scratch database with all migrations): isolation between two users, all-or-nothing 409, tombstones in incremental reads, purge → full read, the 500-drawing limit.
- Convergence: two simulated devices run the real client merge against the real store with concurrent edits, a delete and an add; both end with the same drawings and nothing pending.

## 5. Not in this package

- Real-time push from the server (WebSocket); other devices update when the chart is opened, focused or comes back online.
- Sync of indicator layouts and workspace templates (B.67).
- Server-side alert evaluation and delivery using these rows.

## 6. Counting

B.16 adds no drawing tools and no analytical tools.
