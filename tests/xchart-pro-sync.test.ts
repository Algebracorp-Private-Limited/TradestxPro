/**
 * B.16 persistence and synchronisation.
 * - Pure client logic: fingerprints, pending changes, last-writer-wins merge (edits, tombstones, full reads), metadata
 *   validation.
 * - Store on a scratch Postgres (migration 010): ownership isolation, validation, all-or-nothing 409 conflicts,
 *   incremental reads with tombstones, purge → full read, drawing limit.
 * - Two simulated devices running the real client merge against the real store converge.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { freshDb, makeUser, noDbReason } from "./helpers/test-db.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";
import type { DrawingInstance, InstanceContext } from "../lib/xchart-pro/instance.ts";
import { CHART_ID, TOMBSTONE_TTL_MS, checkOps, drawingsAvailable, readDrawings, validChartKey, writeDrawings } from "../lib/xchart-pro/drawing-store.ts";
import { afterWrite, emptyMeta, fingerprint, mergeRemote, pendingOps, readMeta, type Change, type SyncMeta } from "../lib/xchart-pro/sync.ts";
import { pt } from "./helpers/xchart-harness.ts";

const CHART = "NSEIDX:NIFTY 50";
const ctx: InstanceContext = { owner: "local", instrument: { exchange: "NSEIDX", symbol: "NIFTY 50" }, chartId: CHART_ID };
const inst = (id: string, price = 100, modifiedAt = 1000, extra: Partial<DrawingInstance> = {}): DrawingInstance => ({
  schemaVersion: 2, id, tool: "horizontal-line", owner: "local", instrument: ctx.instrument, chartId: CHART_ID, paneId: "main",
  points: [pt(1, price)], style: {}, visible: true, locked: false, layerOrder: 0, createdAt: 1, modifiedAt, ...extra,
});

test("fingerprint ignores key order, undefined fields and server-owned fields", () => {
  const a = inst("a");
  const b = { ...Object.fromEntries(Object.entries(a).reverse()), owner: "user-7", chartId: "x", instrument: { exchange: "N", symbol: "Z" }, text: undefined } as DrawingInstance;
  assert.equal(fingerprint(a), fingerprint(b));
  assert.notEqual(fingerprint(a), fingerprint(inst("a", 101)));
});

test("pending changes: new and edited drawings are sent with their base version; synced drawings that vanish are deletes", () => {
  let meta = emptyMeta();
  const a = inst("a"), b = inst("b");
  let ops = pendingOps([a, b], meta);
  assert.deepEqual(ops.map((o) => [o.id, o.baseVersion, !!o.delete]), [["a", 0, false], ["b", 0, false]]);
  meta = afterWrite(meta, ops, 1, { a: 1, b: 1 });
  assert.deepEqual(pendingOps([a, b], meta), []);
  ops = pendingOps([{ ...a, points: [pt(1, 105)], modifiedAt: 2000 }], meta);
  assert.deepEqual(ops.map((o) => [o.id, o.baseVersion, !!o.delete]), [["a", 1, false], ["b", 1, true]]);
  meta = afterWrite(meta, ops, 2, { a: 2, b: 2 });
  assert.equal(meta.synced.b, undefined);
  assert.equal(meta.versions.b, 2);
  assert.deepEqual(pendingOps([{ ...a, points: [pt(1, 105)], modifiedAt: 2000 }], meta), [], "a deleted drawing is not re-sent");
});

test("merge: remote edits apply; pending local edits win only when newer; tombstones vs edits by time; full reads prune", () => {
  const a = inst("a", 100, 1000), b = inst("b", 100, 1000);
  let meta: SyncMeta = afterWrite(emptyMeta(), pendingOps([a, b], emptyMeta()), 1, { a: 1, b: 1 });
  // Remote edit of a (no local change): taken.
  const remoteA: Change = { id: "a", version: 2, deleted: false, data: { ...a, owner: "user-1", points: [pt(1, 110)], modifiedAt: 3000 } };
  let r = mergeRemote([a, b], meta, [remoteA], { revision: 2, full: false, ctx });
  assert.equal(r.changed, true);
  assert.equal(r.list.find((x) => x.id === "a")!.points[0].price, 110);
  assert.equal(r.list.find((x) => x.id === "a")!.owner, "local", "ownership normalised to this workspace");
  meta = r.meta;
  assert.deepEqual(pendingOps(r.list, meta), []);
  // Local edit at t=5000 vs older remote edit at t=4000: local kept and re-sent on the new base.
  const localB = { ...b, points: [pt(1, 90)], modifiedAt: 5000 };
  r = mergeRemote([r.list[0], localB], meta, [{ id: "b", version: 3, deleted: false, data: { ...b, points: [pt(1, 95)], modifiedAt: 4000 } }], { revision: 3, full: false, ctx });
  assert.equal(r.list.find((x) => x.id === "b")!.points[0].price, 90);
  assert.deepEqual(pendingOps(r.list, r.meta).map((o) => [o.id, o.baseVersion]), [["b", 3]]);
  // Newer remote edit beats an older local edit.
  const r2 = mergeRemote([r.list[0], { ...b, points: [pt(1, 80)], modifiedAt: 3500 }], meta, [{ id: "b", version: 3, deleted: false, data: { ...b, points: [pt(1, 95)], modifiedAt: 4000 } }], { revision: 3, full: false, ctx });
  assert.equal(r2.list.find((x) => x.id === "b")!.points[0].price, 95);
  // Tombstone: deletes an unedited drawing; a local edit made after the deletion survives, one made before does not.
  const tomb: Change = { id: "a", version: 4, deleted: true, data: null, deletedAt: 6000 };
  assert.equal(mergeRemote([inst("a", 110, 3000)], { ...meta, synced: { ...meta.synced, a: fingerprint(inst("a", 110, 3000)) } }, [tomb], { revision: 4, full: false, ctx }).list.length, 0);
  const editedLater = { ...inst("a", 120, 7000) }, editedBefore = { ...inst("a", 120, 5500) };
  assert.equal(mergeRemote([editedLater], meta, [tomb], { revision: 4, full: false, ctx }).list.length, 1);
  assert.equal(mergeRemote([editedBefore], meta, [tomb], { revision: 4, full: false, ctx }).list.length, 0);
  // Full read: a synced drawing missing from the server set was deleted elsewhere; an unsynced new one is kept.
  const fresh = inst("new", 100, 9000);
  const full = mergeRemote([a, b, fresh], afterWrite(emptyMeta(), pendingOps([a, b], emptyMeta()), 1, { a: 1, b: 1 }), [{ id: "a", version: 1, deleted: false, data: a }], { revision: 5, full: true, ctx });
  assert.deepEqual(full.list.map((x) => x.id).sort(), ["a", "new"]);
  assert.equal(full.meta.versions.b, undefined);
});

test("stored metadata is validated", () => {
  assert.deepEqual(readMeta("not json"), emptyMeta());
  assert.deepEqual(readMeta(JSON.stringify({ revision: -3, versions: { ok: 2, "bad id!": 1, neg: -1 }, synced: { ok: "x", ghost: "y" } })), { revision: 0, versions: { ok: 2 }, synced: { ok: "x" } });
  assert.ok(validChartKey(CHART) && validChartKey("DELTA:BTCUSD") && !validChartKey("nifty") && !validChartKey("NSE:\u0000x") && !validChartKey("X".repeat(200)));
});

test("write validation: ids, duplicates, versions, geometry; ownership and chart rewritten by the server", () => {
  assert.match((checkOps({ ops: [] }, 1, CHART) as { error: string }).error, /non-empty/);
  assert.match((checkOps({ ops: [{ id: "a b", baseVersion: 0, drawing: inst("a b") }] }, 1, CHART) as { error: string }).error, /invalid drawing id/);
  assert.match((checkOps({ ops: [{ id: "a", baseVersion: 0, drawing: inst("a") }, { id: "a", baseVersion: 0, delete: true }] }, 1, CHART) as { error: string }).error, /twice/);
  assert.match((checkOps({ ops: [{ id: "a", baseVersion: -1, drawing: inst("a") }] }, 1, CHART) as { error: string }).error, /baseVersion/);
  assert.match((checkOps({ ops: [{ id: "a", baseVersion: 0, drawing: { ...inst("a"), points: [] } }] }, 1, CHART) as { error: string }).error, /point/);
  assert.match((checkOps({ ops: [{ id: "a", baseVersion: 0, drawing: { ...inst("a"), style: { color: "url(javascript:x)" } } }] }, 1, CHART) as { error: string }).error, /colou?r/i);
  const ok = checkOps({ ops: [{ id: "a", baseVersion: 0, drawing: { ...inst("a"), owner: "someone-else", chartId: "x" } }] }, 7, CHART) as { ops: { drawing: DrawingInstance }[] };
  assert.equal(ok.ops[0].drawing.owner, "user-7");
  assert.equal(ok.ops[0].drawing.chartId, CHART_ID);
  assert.deepEqual(ok.ops[0].drawing.instrument, { exchange: "NSEIDX", symbol: "NIFTY 50" });
});

test("migration 010 is registered and the route enforces session, rate limit and availability", () => {
  assert.ok(MIGRATIONS.some((m) => m.id === "010-chart-drawings"));
  const route = readFileSync("app/api/charts/drawings/route.ts", "utf8");
  assert.match(route, /export const GET = userHandler/);
  assert.match(route, /export const PUT = userHandler/);
  assert.equal(route.match(/rateLimit\("drawings", user\.id\)/g)?.length, 2);
  assert.match(route, /drawingsAvailable/);
  assert.ok(!/DATABASE_URL\s*=/.test(route));
});

async function withDb(fn: (sql: postgres.Sql) => Promise<void>) {
  const sql = await freshDb("drawsync");
  try {
    await fn(sql);
  } finally {
    await sql.end();
  }
}

test("store on Postgres: isolation, conflicts are all-or-nothing, tombstones, purge, limit", { skip: noDbReason }, () =>
  withDb(async (sql) => {
    assert.equal(await drawingsAvailable(sql), true);
    const alice = await makeUser(sql, "alice@example.test"), bob = await makeUser(sql, "bob@example.test");
    assert.deepEqual(await readDrawings(sql, alice, CHART), { revision: 0, full: true, changes: [] });
    let w = await writeDrawings(sql, alice, CHART, { ops: [{ id: "a", baseVersion: 0, drawing: inst("a") }, { id: "b", baseVersion: 0, drawing: inst("b", 101) }] });
    assert.deepEqual(w, { status: 200, revision: 1, versions: { a: 1, b: 1 } });
    // Bob sees nothing of Alice's and his writes never touch her rows.
    assert.equal((await readDrawings(sql, bob, CHART)).changes.length, 0);
    w = await writeDrawings(sql, bob, CHART, { ops: [{ id: "a", baseVersion: 0, drawing: inst("a", 999) }] });
    assert.equal(w.status, 200);
    const [row] = await sql<{ data: DrawingInstance }[]>`SELECT data FROM chart_drawings WHERE user_id = ${alice} AND drawing_id = 'a'`;
    assert.equal(row.data.points[0].price, 100);
    assert.equal(row.data.owner, `user-${alice}`);
    // Stale base on one op → 409, nothing written (b is unchanged even though its own base was right).
    w = await writeDrawings(sql, alice, CHART, { ops: [{ id: "a", baseVersion: 0, drawing: inst("a", 105) }, { id: "b", baseVersion: 1, drawing: inst("b", 107) }] });
    assert.equal(w.status, 409);
    if (w.status === 409) assert.deepEqual(w.conflicts.map((c) => [c.id, c.version]), [["a", 1]]);
    assert.equal((await readDrawings(sql, alice, CHART)).revision, 1);
    // Delete b → tombstone visible to an incremental read, absent from a full read.
    w = await writeDrawings(sql, alice, CHART, { ops: [{ id: "b", baseVersion: 1, delete: true }] }, 50_000);
    assert.deepEqual(w, { status: 200, revision: 2, versions: { b: 2 } });
    const inc = await readDrawings(sql, alice, CHART, 1);
    assert.equal(inc.full, false);
    assert.deepEqual(inc.changes.map((c) => [c.id, c.deleted, c.deletedAt]), [["b", true, 50_000]]);
    assert.deepEqual((await readDrawings(sql, alice, CHART)).changes.map((c) => c.id), ["a"]);
    // Purge after the TTL: a reader older than the purge gets a full set.
    await writeDrawings(sql, alice, CHART, { ops: [{ id: "c", baseVersion: 0, drawing: inst("c") }] }, 50_000 + TOMBSTONE_TTL_MS + 1);
    const stale = await readDrawings(sql, alice, CHART, 1);
    assert.equal(stale.full, true);
    assert.deepEqual(stale.changes.map((c) => c.id).sort(), ["a", "c"]);
    // Limit: 500 live drawings per chart.
    const many = Array.from({ length: 200 }, (_, k) => ({ id: `m${k}`, baseVersion: 0, drawing: inst(`m${k}`) }));
    for (let round = 0; round < 2; round++) assert.equal((await writeDrawings(sql, alice, CHART, { ops: many.map((o) => ({ ...o, id: `${o.id}r${round}`, drawing: { ...o.drawing, id: `${o.id}r${round}` } })) })).status, 200);
    const over = await writeDrawings(sql, alice, CHART, { ops: Array.from({ length: 99 }, (_, k) => ({ id: `z${k}`, baseVersion: 0, drawing: inst(`z${k}`) })) });
    assert.equal(over.status, 400);
  }));

test("two devices editing the same chart converge through the real store", { skip: noDbReason }, () =>
  withDb(async (sql) => {
    const user = await makeUser(sql, "carol@example.test");
    type Device = { list: DrawingInstance[]; meta: SyncMeta };
    const pull = async (d: Device) => {
      const since = d.meta.revision > 0 ? d.meta.revision : undefined;
      const r = await readDrawings(sql, user, CHART, since);
      const m = mergeRemote(d.list, d.meta, r.changes, { revision: r.revision, full: r.full, ctx });
      d.list = m.list;
      d.meta = m.meta;
    };
    const push = async (d: Device) => {
      for (let round = 0; round < 3; round++) {
        const ops = pendingOps(d.list, d.meta);
        if (!ops.length) return;
        const w = await writeDrawings(sql, user, CHART, { ops });
        if (w.status === 409) {
          const m = mergeRemote(d.list, d.meta, w.conflicts, { revision: d.meta.revision, full: false, ctx });
          d.list = m.list;
          d.meta = m.meta;
          continue;
        }
        assert.equal(w.status, 200);
        if (w.status === 200) d.meta = afterWrite(d.meta, ops, w.revision, w.versions);
      }
    };
    const phone: Device = { list: [inst("x", 100, 1000), inst("y", 200, 1000)], meta: emptyMeta() };
    const laptop: Device = { list: [], meta: emptyMeta() };
    await push(phone);
    await pull(laptop);
    assert.deepEqual(laptop.list.map((d) => d.id).sort(), ["x", "y"]);
    // Concurrent edits: phone moves x (t=2000) and deletes y; laptop moves x later (t=3000) and adds z.
    phone.list = [{ ...phone.list[0], points: [pt(1, 110)], modifiedAt: 2000 }];
    laptop.list = [{ ...laptop.list.find((d) => d.id === "x")!, points: [pt(1, 120)], modifiedAt: 3000 }, laptop.list.find((d) => d.id === "y")!, inst("z", 300, 3000)];
    await push(phone);
    await push(laptop); // conflicts on x (laptop newer wins) and y (deleted on phone; laptop did not edit it → stays deleted)
    await pull(phone);
    await pull(laptop);
    const view = (d: Device) => d.list.map((x) => `${x.id}@${x.points[0].price}`).sort();
    assert.deepEqual(view(phone), ["x@120", "z@300"]);
    assert.deepEqual(view(laptop), view(phone));
    assert.deepEqual(pendingOps(phone.list, phone.meta), []);
    assert.deepEqual(pendingOps(laptop.list, laptop.meta), []);
    // Regression: after a write that followed another device's change, the read cursor must not skip that change.
    const m0 = { ...emptyMeta(), revision: 4 };
    assert.equal(afterWrite(m0, [], 5, {}).revision, 5);
    assert.equal(afterWrite(m0, [], 7, {}).revision, 4);
  }));
