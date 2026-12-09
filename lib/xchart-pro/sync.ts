/**
 * Client side of drawing sync (Phase 4.1B.16). Pure: computes what to send and how to merge what comes back; the
 * hook (components/chart/pro/use-drawing-sync.ts) does the I/O.
 *
 * The client remembers, per chart, the server revision it has seen and, per drawing, the server version and a
 * fingerprint of the content last synced. A drawing whose current fingerprint differs is a pending local change.
 *
 * Merge rule (last writer wins, per drawing):
 * - remote change, no pending local change → take the remote copy (or delete it on a tombstone);
 * - remote change and a pending local change → keep whichever has the later `modifiedAt`; a remote tombstone
 *   wins unless the local edit happened after the server recorded the deletion;
 * - the local copy kept over a remote one is re-sent with the remote version as its base, so it then succeeds.
 *
 * Methodology: docs/project/XCHART_PERSISTENCE_SYNC_METHODOLOGY.md.
 */
import type { DrawingInstance, InstanceContext } from "./instance.ts";

export type SyncMeta = { revision: number; versions: Record<string, number>; synced: Record<string, string> };
export type Change = { id: string; version: number; deleted: boolean; data: DrawingInstance | null; deletedAt?: number };
export type Op = { id: string; baseVersion: number; drawing?: DrawingInstance; delete?: true };

export const emptyMeta = (): SyncMeta => ({ revision: 0, versions: {}, synced: {} });

/** Canonical JSON (sorted keys) of the synced content: ownership, chart and instrument are excluded (the server sets them). */
export function fingerprint(d: DrawingInstance): string {
  const { owner: _o, chartId: _c, instrument: _i, ...rest } = d;
  void _o; void _c; void _i;
  const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v);
  return JSON.stringify(canon(rest));
}

/** Changes to send: drawings whose content differs from the last synced copy, and synced drawings that are gone. */
export function pendingOps(local: readonly DrawingInstance[], meta: SyncMeta): Op[] {
  const ops: Op[] = [];
  const ids = new Set<string>();
  for (const d of local) {
    ids.add(d.id);
    if (meta.synced[d.id] !== fingerprint(d)) ops.push({ id: d.id, baseVersion: meta.versions[d.id] ?? 0, drawing: d });
  }
  for (const id of Object.keys(meta.versions)) if (!ids.has(id) && meta.synced[id] !== undefined) ops.push({ id, baseVersion: meta.versions[id], delete: true });
  return ops;
}

/**
 * Records a successful write: the sent content is now the synced copy at the returned versions. The read cursor only
 * moves forward when this write directly followed the revision already seen; otherwise another device wrote in
 * between and the next read must still fetch those changes (re-reading our own rows is harmless).
 */
export function afterWrite(meta: SyncMeta, ops: readonly Op[], revision: number, versions: Record<string, number>): SyncMeta {
  const next: SyncMeta = { revision: revision === meta.revision + 1 ? revision : meta.revision, versions: { ...meta.versions }, synced: { ...meta.synced } };
  for (const op of ops) {
    if (op.delete) {
      delete next.synced[op.id];
      if (versions[op.id] !== undefined) next.versions[op.id] = versions[op.id];
      else delete next.versions[op.id];
    } else {
      next.versions[op.id] = versions[op.id];
      next.synced[op.id] = fingerprint(op.drawing!);
    }
  }
  return next;
}

/**
 * Applies remote changes (an incremental read, a full read or 409 conflicts) to the local list. Returns the new list
 * (sorted by layer order) and metadata; `changed` is false when the local list is unchanged.
 */
export function mergeRemote(local: readonly DrawingInstance[], meta: SyncMeta, changes: readonly Change[], o: { revision: number; full: boolean; ctx: InstanceContext }): { list: DrawingInstance[]; meta: SyncMeta; changed: boolean } {
  const byId = new Map(local.map((d) => [d.id, d]));
  const next: SyncMeta = { revision: Math.max(meta.revision, o.revision), versions: { ...meta.versions }, synced: { ...meta.synced } };
  let changed = false;
  const pending = (id: string) => {
    const d = byId.get(id);
    return d ? meta.synced[id] !== fingerprint(d) : meta.synced[id] !== undefined; // a local delete is pending too
  };
  const seen = new Set<string>();
  for (const c of changes) {
    seen.add(c.id);
    const mine = byId.get(c.id);
    const isPending = pending(c.id);
    if (c.deleted || !c.data) {
      next.versions[c.id] = c.version;
      delete next.synced[c.id];
      // Tombstone vs pending local edit: keep the edit only if made after the deletion.
      if (mine && isPending && c.deletedAt !== undefined && mine.modifiedAt > c.deletedAt) continue;
      if (mine && isPending && c.deletedAt === undefined) continue;
      if (mine) {
        byId.delete(c.id);
        changed = true;
      }
      continue;
    }
    const remote: DrawingInstance = { ...c.data, owner: o.ctx.owner, chartId: o.ctx.chartId, instrument: o.ctx.instrument };
    next.versions[c.id] = c.version;
    next.synced[c.id] = fingerprint(remote);
    if (mine && isPending && mine.modifiedAt >= remote.modifiedAt) continue; // local wins; re-sent with the new base
    if (!mine || fingerprint(mine) !== next.synced[c.id]) {
      byId.set(c.id, remote);
      changed = true;
    }
  }
  if (o.full) {
    // Drawings synced before but absent from the full set were deleted elsewhere (unless edited locally since).
    for (const id of Object.keys(meta.versions)) {
      if (seen.has(id)) continue;
      const mine = byId.get(id);
      if (mine && pending(id)) {
        next.versions[id] = 0;
        delete next.synced[id];
        continue;
      }
      if (mine) {
        byId.delete(id);
        changed = true;
      }
      delete next.versions[id];
      delete next.synced[id];
    }
  }
  const list = [...byId.values()].sort((a, b) => a.layerOrder - b.layerOrder);
  return { list, meta: next, changed };
}

/** Stored sync metadata, validated (storage can be stale or edited). */
export function readMeta(raw: string | null): SyncMeta {
  try {
    const m = JSON.parse(raw ?? "null") as SyncMeta;
    if (!m || !Number.isSafeInteger(m.revision) || typeof m.versions !== "object" || typeof m.synced !== "object") return emptyMeta();
    const versions: Record<string, number> = {}, synced: Record<string, string> = {};
    for (const [k, v] of Object.entries(m.versions ?? {})) if (/^[A-Za-z0-9_.:-]{1,64}$/.test(k) && Number.isSafeInteger(v) && v >= 0) versions[k] = v;
    for (const [k, v] of Object.entries(m.synced ?? {})) if (k in versions && typeof v === "string" && v.length < 200_000) synced[k] = v;
    return { revision: Math.max(0, m.revision), versions, synced };
  } catch {
    return emptyMeta();
  }
}
