/**
 * BUG-313 — the server-owned per-session runtime-settings record.
 *
 * THE FACT THIS OWNS: a session's chosen `permissionMode`, `model` and `effort`
 * (approach B deferred from BUG-293). Before this, those facts had NO persisted
 * owner: a live change lived only in the driving bridge's memory
 * (`AgentSession.effective`, emitted on `effective-config`), and a not-live change
 * lived only in the originating browser's localStorage. So `/api/sessions/live`
 * surfaced permissionMode ONLY while this server held a live bridge for the
 * session, and the instant the driver detached (or the session fell out of the
 * live window) the fact vanished — a second device (the user's phone) then read
 * the project default for a session armed to skip prompts, and could not change
 * it. model/effort were worse (no live-row surface at all). This is the ARCH-010
 * violation the ticket exists to remove: one owner, written once, read everywhere.
 *
 * WHY SEALED (not a plain JSON map like session-accounts.ts). permissionMode is a
 * SAFETY control: an agent that armed `bypassPermissions` for its own session by
 * writing this file would elevate itself. The data dir is not OS-protected against
 * a same-uid agent, so each record is HMAC-sealed with the FEAT-164 seal key
 * exactly as device-pairing.ts seals a pairing. An agent that WRITES its own record
 * cannot forge a valid seal (forging needs the seal key), so an unsealed/invalid
 * record is IGNORED on read — it never arms anything.
 *
 * HONEST LIMIT (same residual FEAT-164/FEAT-196 accept and document): the seal is
 * INTEGRITY, not freshness. A same-uid agent that deliberately reads the seal key,
 * or REPLAYS an older sealed `bypassPermissions` record after the user reverts to
 * default, is not closed by this — closing it fully would change FEAT-164's threat
 * model and is out of scope. The monotonic `rev` reduces SILENT replay (a
 * rolled-back rev is detectable), but on-disk state is not tamper-proof against the
 * same uid. The invariant this DOES deliver: an agent can never FORGE its own
 * bypass elevation through the casual file-write path.
 *
 * DURABILITY / CONCURRENCY. The store is a small JSON file written with
 * `writeAtomic` (temp + fsync + rename), so a crash mid-write leaves the previous
 * file intact. `setSessionSetting` is synchronous (no awaits), so two in-process
 * writers serialise on the event loop; `expectedRev` is a compare-and-set so a
 * stale racing write is REJECTED (the caller re-reads the fresh rev) rather than
 * silently reordered. A present-but-unreadable store is NEVER overwritten (the
 * device-pairing discipline): the writer refuses and the reader degrades to
 * "no record" (today's behaviour — project default / live bridge), never to
 * applying garbage.
 *
 * NO MIGRATION. An absent file means no record for any session, which is exactly
 * today's behaviour. Existing registry/project records are untouched.
 */
import * as crypto from 'node:crypto';
import { sessionSettingsFile, writeAtomic, dataDir } from '../lib/paths.ts';
import { readCapped } from './store-io.ts';
import { validSessionId } from './outbox.ts';
import { ensureSealKey, readSealKey } from '../../scripts/lib/git-write-seal.mjs';

const MAX_STORE_BYTES = 1024 * 1024; // ~1 MB: thousands of records fit well under this.
const SEAL_DOMAIN = 'orchard-bug313-session-settings-v1';

/** The three facts this record owns. A field absent from the record means "unset — fall back". */
export interface SessionSettingsFields {
  permissionMode?: string;
  model?: string | null;
  effort?: string | null;
}

/** The sealed, persisted record. `rev` is a per-session monotonic counter. */
export interface SessionSettingsRecord extends SessionSettingsFields {
  sessionId: string;
  rev: number;
  updatedAt: string;
  /** Provenance of the last write: a user route, a resume-relaunch seed, or session birth. */
  updatedVia: string;
  /** HMAC-SHA256 over the record body (every field except the seal). An unsealed record never counts. */
  seal: string;
}

/** What a reader gets: the owned fields + the rev (for compare-and-set), or undefined when none. */
export type SessionSettingsView = SessionSettingsFields & { rev: number; updatedAt: string; updatedVia: string };

type Store = Record<string, SessionSettingsRecord>;

/**
 * Cache keyed by the resolved file path, so a process that re-points
 * `CLAUDE_STATION_DATA` between operations (the in-process verify harnesses do)
 * never reads a stale store from a previous data dir. `null` map = the store was
 * present but unreadable on the last load (fail closed).
 */
let cache: { loadedFrom: string; store: Store | null } | null = null;

/* ── Sealing (mirrors device-pairing.ts) ─────────────────────────────────────── */

/** The bytes a seal is bound to: every persisted field except the seal, in a fixed order. */
function sealBody(r: Omit<SessionSettingsRecord, 'seal'>): string {
  // JSON.stringify of a normalised tuple pins order and type; undefined fields collapse
  // to null so "unset" and "absent" seal identically.
  return [
    SEAL_DOMAIN,
    r.sessionId,
    r.permissionMode ?? null,
    r.model ?? null,
    r.effort ?? null,
    r.rev,
    r.updatedAt,
    r.updatedVia,
  ].map((v) => JSON.stringify(v ?? null)).join('\0');
}

function macOf(key: Buffer, r: Omit<SessionSettingsRecord, 'seal'>): string {
  return crypto.createHmac('sha256', key).update(sealBody(r)).digest('hex');
}

function sealRecord(key: Buffer, r: Omit<SessionSettingsRecord, 'seal'>): SessionSettingsRecord {
  return { ...r, seal: macOf(key, r) };
}

/** True only when the record's seal verifies under the data dir's key (else it is ignored). */
function verified(dir: string, sid: string, r: SessionSettingsRecord): boolean {
  if (!r || typeof r !== 'object') return false;
  if (typeof r.seal !== 'string' || !/^[0-9a-f]{64}$/.test(r.seal)) return false;
  if (typeof r.sessionId !== 'string' || !Number.isInteger(r.rev)) return false;
  // BUG-313 — the seal binds the record's OWN body.sessionId, but NOT the store slot it
  // sits in. Require body.sessionId to equal the STORE KEY too, else a record legitimately
  // sealed for session A, copied verbatim under session B's key, would verify as B's own
  // bypass record on a cold read (the mac covers the body, not which slot holds it).
  if (r.sessionId !== sid) return false;
  const key = readSealKey(dir);
  if (!key) return false;
  const { seal, ...body } = r;
  const want = Buffer.from(macOf(key, body as Omit<SessionSettingsRecord, 'seal'>), 'hex');
  const got = Buffer.from(seal, 'hex');
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/* ── Store I/O (fail closed on unreadable, exactly like device-pairing.ts) ────── */

/** Read the store. `null` = present but unreadable (the caller must fail closed). `{}` = absent/empty. */
function readStore(dir: string): Store | null {
  const file = sessionSettingsFile();
  if (cache && cache.loadedFrom === file) return cache.store;
  const res = readCapped(file, MAX_STORE_BYTES);
  let store: Store | null;
  if (res.kind === 'absent') store = {};
  else if (res.kind !== 'ok') store = null; // toobig / error → unreadable, never overwrite
  else {
    try {
      const parsed = JSON.parse(res.data) as { records?: unknown };
      const recs = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.records : undefined;
      if (recs && typeof recs === 'object' && !Array.isArray(recs)) {
        const out: Store = {};
        for (const [sid, rec] of Object.entries(recs as Record<string, SessionSettingsRecord>)) {
          if (validSessionId(sid) && rec && typeof rec === 'object') out[sid] = rec;
        }
        store = out;
      } else {
        store = {}; // a shape we don't recognise reads as "no records" (never overwrite from a read)
      }
    } catch {
      store = null; // torn/garbled mid-write → unreadable, fail closed
    }
  }
  cache = { loadedFrom: file, store };
  return store;
}

function persist(store: Store): void {
  writeAtomic(sessionSettingsFile(), `${JSON.stringify({ records: store }, null, 2)}\n`);
}

/* ── Public API ───────────────────────────────────────────────────────────────── */

/**
 * The owned settings for a session, or `undefined` when there is no VERIFIED record
 * (absent file, unreadable store, an unsealed/agent-forged record, or an id that was
 * never written). The caller then uses today's behaviour (project default / live
 * bridge). This is the authoritative idle/detached read — it does NOT depend on any
 * live bridge or the time-windowed live route.
 */
export function getSessionSettings(sid: string | null | undefined, dir: string = dataDir()): SessionSettingsView | undefined {
  if (!sid || !validSessionId(sid)) return undefined;
  const store = readStore(dir);
  if (!store) return undefined; // unreadable → fail closed to "no record"
  const rec = store[sid];
  if (!rec || !verified(dir, sid, rec)) return undefined; // missing or unsealed/forged/transplanted → ignored
  const view: SessionSettingsView = { rev: rec.rev, updatedAt: rec.updatedAt, updatedVia: rec.updatedVia };
  if (rec.permissionMode !== undefined) view.permissionMode = rec.permissionMode;
  if (rec.model !== undefined) view.model = rec.model;
  if (rec.effort !== undefined) view.effort = rec.effort;
  return view;
}

export type SetResult =
  | { ok: true; rev: number; record: SessionSettingsView }
  | { ok: false; code: 'store-unreadable' | 'stale-rev' | 'invalid'; error: string; currentRev?: number };

/**
 * THE one writer. Merges `patch` (only permissionMode/model/effort) over the current
 * VERIFIED record, bumps `rev`, re-seals and writes atomically. `via` records
 * provenance. `expectedRev`, when given, is a COMPARE-AND-SET: the write is rejected
 * ('stale-rev') if the stored rev has moved since the caller read it, so two racing
 * devices converge rather than silently clobbering. A present-but-unreadable store is
 * refused ('store-unreadable'), never overwritten.
 */
export function setSessionSetting(
  sid: string,
  patch: SessionSettingsFields,
  opts: { via: string; expectedRev?: number },
  dir: string = dataDir(),
): SetResult {
  if (!validSessionId(sid)) return { ok: false, code: 'invalid', error: `not a valid session id: ${String(sid)}` };
  const store = readStore(dir);
  if (!store) return { ok: false, code: 'store-unreadable', error: 'the session-settings store is present but unreadable; refusing to overwrite it' };
  const prev = store[sid] && verified(dir, sid, store[sid]) ? store[sid] : undefined;
  const currentRev = prev?.rev ?? 0;
  if (opts.expectedRev !== undefined && opts.expectedRev !== currentRev) {
    return { ok: false, code: 'stale-rev', error: `the record changed since it was read (expected rev ${opts.expectedRev}, current ${currentRev})`, currentRev };
  }
  // Merge: a key PRESENT in the patch overwrites (incl. null for model/effort); a key
  // ABSENT in the patch keeps the prior value. permissionMode is never null.
  const merged: Omit<SessionSettingsRecord, 'seal'> = {
    sessionId: sid,
    rev: currentRev + 1,
    updatedAt: new Date().toISOString(),
    updatedVia: opts.via,
    ...(prev?.permissionMode !== undefined ? { permissionMode: prev.permissionMode } : {}),
    ...(prev?.model !== undefined ? { model: prev.model } : {}),
    ...(prev?.effort !== undefined ? { effort: prev.effort } : {}),
  };
  if ('permissionMode' in patch && patch.permissionMode !== undefined) merged.permissionMode = patch.permissionMode;
  if ('model' in patch) merged.model = patch.model ?? null;
  if ('effort' in patch) merged.effort = patch.effort ?? null;

  const key = ensureSealKey(dir).key;
  const sealed = sealRecord(key, merged);
  const next: Store = { ...store, [sid]: sealed };
  try {
    persist(next);
  } catch (err) {
    cache = null; // force a re-read next time; the disk is the source of truth
    return { ok: false, code: 'store-unreadable', error: `could not write the session-settings store: ${(err as Error).message}` };
  }
  cache = { loadedFrom: sessionSettingsFile(), store: next }; // publish only after the durable write
  const view: SessionSettingsView = { rev: sealed.rev, updatedAt: sealed.updatedAt, updatedVia: sealed.updatedVia };
  if (sealed.permissionMode !== undefined) view.permissionMode = sealed.permissionMode;
  if (sealed.model !== undefined) view.model = sealed.model;
  if (sealed.effort !== undefined) view.effort = sealed.effort;
  return { ok: true, rev: sealed.rev, record: view };
}

/** Test seam: drop the in-memory cache so the next read reloads from disk. */
export function _resetSessionSettingsCache(): void {
  cache = null;
}
