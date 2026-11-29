/**
 * contract-gating.mjs — FEAT-215 r14: THE CHOKEPOINT for whether a contract pass counts NOW.
 *
 * WHY A MODULE OF ITS OWN. Option A (decision d5661e78) lets a run recorded as a contract pass
 * (closure "contract": a raw BROKEN whose every finding the ticket's closure contract defers) count
 * as the HOLDS it was recorded as — with a kill switch, `ORCHARD_CONTRACT_GATING`, evaluated at
 * READ time (no stored-state mutation). r12 and r13 put that evaluation into readers one at a time
 * (board, board-status, the ticket API, the page); each clean-room round found another reader
 * (triage, arch-watch, the Status string). That is enumeration (WA §N), so r14 moves it to the one
 * place every derived reader gets a ticket's state from: `parseTicket().summary`
 * (scripts/lib/ticket-schema.mjs blockSummary), which calls `effectiveRecordState` below.
 *
 * Why that is sufficient: a contract pass can only be recorded on a RECORD ticket (board-tool
 * refuses `not-a-record`), and its `verification[]` lives in the same orchard-ticket block as the
 * `work_state` it closes — so the record bytes plus the process env are enough to compute the
 * effective state, with no storage written. The amendment half (a pass judged under a contract
 * since amended no longer stands) additionally reads `<boardDir>/contracts/<ID>.json`.
 *
 * This module imports nothing from ticket-schema.mjs (which imports it). The one proof rule is
 * loaded from public/lib/ticket-record.js by candidate path, as verification-source.mjs does, so a
 * flat onboarded `.orchard/lib/` copy finds it too.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

async function loadRule() {
  let lastErr = null;
  for (const rel of ['../../public/lib/ticket-record.js', './ticket-record.js']) {
    try {
      const m = await import(new URL(rel, import.meta.url).href);
      if (typeof m.isIndependentlyVerified === 'function') return m;
    } catch (e) { lastErr = e; }
  }
  throw new Error(`contract-gating: cannot load the proof rule (ticket-record.js): ${lastErr?.message ?? 'not found'}`);
}
const RULE = await loadRule();

/** Same id grammar as ticket-schema.mjs TICKET_ID_RE (kept local: that module imports this one). */
const ID_RE = /^(ARCH|BUG|FEAT|DEPLOY)-\d+$/;

/**
 * FEAT-215 option A kill switch (r8, IV mx1tqfeu A2/A3). `ORCHARD_CONTRACT_GATING` unset/empty or
 * on|1|true|yes|enabled keeps contract passes counting; ANY other value (off, 0, false, no,
 * disabled, a typo …) switches them off — the switch can only disable, so an unrecognised value
 * fails safe. While off, a recorded contract pass stays in the record but is NOT counted, so a
 * contract-closed ticket stops reading as verified for closing and pushing — the switch suspends
 * standing passes, not only new ones.
 */
const GATING_ON_VALUES = new Set(['', 'on', '1', 'true', 'yes', 'enabled', 'enable']);
/** The in-code half of the kill switch (r12: the ONE constant; the contract module re-exports it). */
export const CONTRACT_GATING = true;
export function contractGatingOff(env = process.env) {
  return CONTRACT_GATING !== true || !GATING_ON_VALUES.has(String(env?.ORCHARD_CONTRACT_GATING ?? '').trim().toLowerCase());
}
/** The hashed part of a closure contract: what the user asked and what counts as done (FEAT-215). */
export function contractHash(c) {
  const canon = JSON.stringify({
    ticket: c.ticket, origin: c.origin, user_words: c.user_words,
    acceptance: (c.acceptance ?? []).map((a) => ({ id: a.id, text: a.text, source: a.source })),
    threat_model: c.threat_model,
  });
  return crypto.createHash('sha256').update(canon).digest('hex');
}
/** sha256 over the whole contract file except the seal itself. */
export function contractSeal(doc) {
  const canon = JSON.stringify({ schema: doc?.schema, ticket: doc?.ticket, enrolled_at: doc?.enrolled_at, current: doc?.current, history: doc?.history ?? [] });
  return crypto.createHash('sha256').update(canon).digest('hex');
}
/**
 * r9 (IV mx1u2s7u #2): the hash of ticket `id`'s CURRENT closure contract, or null when it has none
 * or the file does not verify (bad JSON, hand edit — seal or hash mismatch). Fail-safe: null means
 * no contract pass counts.
 */
export function currentContractHash(boardDir, id) {
  if (!boardDir || !id || !ID_RE.test(String(id))) return null;
  let doc;
  try { doc = JSON.parse(fs.readFileSync(path.join(boardDir, 'contracts', `${id}.json`), 'utf8')); } catch { return null; }
  const c = doc?.current;
  if (!c || typeof c !== 'object' || c.ticket !== id || doc.seal !== contractSeal(doc)) return null;
  const h = contractHash(c);
  return c.hash === h ? h : null;
}
/**
 * The entries as the proof rule counts them. A contract pass that does not stand — every one while
 * gating is off, and (given the board dir and ticket) any judged under a contract other than the
 * ticket's CURRENT one (amended since, or the contract is gone/invalid) — counts as what the run RAW
 * said: a BROKEN (r10, IV mx1une9q: dropping it instead let an OLDER plain HOLDS for superseded code
 * stand). The record itself is never changed; only the count. A standing entry is the same object.
 */
export function countableEntries(entries, { boardDir = null, id = null, env = process.env } = {}) {
  if (!Array.isArray(entries)) return entries;
  const anyContract = entries.some((e) => e && e.closure === 'contract');
  const anyCommitted = entries.some(isCommitted);
  if (!anyContract && !anyCommitted) return entries;
  const off = contractGatingOff(env);
  const gateContracts = anyContract && (off || (boardDir && id));
  const cur = gateContracts && !off ? currentContractHash(boardDir, id) : null;
  // r15: a committed-mode HOLDS (plain or contract) whose bound files changed at HEAD — or that is
  // bound to another ticket, or cannot be checked — counts as BROKEN (like a withdrawn contract pass:
  // dropping it would let an older HOLDS for superseded code stand).
  return entries.map((e) => {
    if (!e) return e;
    if (gateContracts && e.closure === 'contract' && (off || e.contract_hash !== cur)) return { ...e, verdict: 'broken', suspended: true };
    if (isCommitted(e) && e.verdict === 'holds' && !committedEntryStands(e, { boardDir, id })) return { ...e, verdict: 'broken', suspended: true, stale: 'committed' };
    return e;
  });
}

/* ── FEAT-215 r15: READ-TIME currency of a COMMITTED verdict ─────────────────────────────────
 * A verdict recorded on a committed candidate (verify_mode "committed") binds ticket bound_ticket's
 * code as committed at bound_head: bound_files is [{path, blob|null, mode|null}] at that HEAD (mode: a
 * chmod or a file-to-symlink swap is a change too, as it is for the candidate identity). It counts only
 * while the board repo's CURRENT HEAD still holds exactly those blobs — so a range verdict stops
 * counting the moment a later commit changes one of T's files — and only for bound_ticket. When the
 * board dir is unknown, git cannot answer, or the binding is malformed, it does NOT count
 * (fail-safe). One ls-tree per (repo, HEAD, path set); cached per process. */
const lsCache = new Map();
function gitIn(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return (r.status ?? 1) === 0 ? String(r.stdout) : null;
}
/** null when HEAD (in `dir`'s repo) holds exactly `bound`; else a short reason. */
export function committedBindingDrift(dir, bound) {
  if (!dir) return 'no board repo to check against';
  if (!Array.isArray(bound) || !bound.length || bound.some((b) => !b || typeof b.path !== 'string' || !(b.blob === null || (typeof b.blob === 'string' && /^[0-9a-f]{40,64}$/.test(b.blob))) || !(b.mode === null ? b.blob === null : (typeof b.mode === 'string' && /^\d{6}$/.test(b.mode) && b.blob !== null)))) return 'malformed binding';
  const head = gitIn(dir, ['rev-parse', '--verify', 'HEAD^{commit}']);
  if (!head) return 'git cannot read HEAD';
  const key = JSON.stringify([path.resolve(dir), head.trim(), bound.map((b) => b.path)]);
  let at = lsCache.get(key);
  if (!at) {
    const out = gitIn(dir, ['ls-tree', '-z', '--full-tree', head.trim(), '--', ...bound.map((b) => `:(literal)${b.path}`)]);
    if (out === null) return 'git cannot list HEAD';
    at = new Map();
    for (const line of out.split('\0').filter(Boolean)) {
      const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(line);
      if (m) at.set(m[4], m[2] === 'blob' ? `${m[1]} ${m[3]}` : `${m[2]} ${m[3]}`);
    }
    if (lsCache.size > 512) lsCache.clear();
    lsCache.set(key, at);
  }
  const changed = bound.filter((b) => (at.get(b.path) ?? null) !== (b.blob === null ? null : `${b.mode} ${b.blob}`)).map((b) => b.path);
  return changed.length ? `changed at HEAD since the verdict: ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` (+${changed.length - 5})` : ''}` : null;
}
/** Does a committed-mode entry still stand for ticket `id` now? (Non-committed entries: always.) */
export function committedEntryStands(e, { boardDir = null, id = null } = {}) {
  if (!e || e.verify_mode !== 'committed') return true;
  if (!id || e.bound_ticket !== id) return false;
  return committedBindingDrift(boardDir, e.bound_files) === null;
}
const isCommitted = (e) => e && e.verify_mode === 'committed';

const READS_CLOSED = new Set(['verified', 'done']);

/**
 * THE CHOKEPOINT (FEAT-215 r14). The work_state a reader SHOWS for a record, evaluated now:
 * a stored `verified`/`done` whose proof stands ONLY through contract passes that do not count now
 * (ORCHARD_CONTRACT_GATING off, or the contract amended since the run was judged) reads
 * `in_verification`. Never writes; switch gating back on and it reads as stored.
 *
 * `boardDir` is needed only for the amendment half; without it the switch still applies.
 *
 * @returns {{ work_state: string|null, stored_work_state: string|null, withdrawn: boolean,
 *             counted: object[], suspended: number }}
 */
export function effectiveRecordState(record, { boardDir = null, id = null, env = process.env } = {}) {
  const stored = record && typeof record.work_state === 'string' ? record.work_state : null;
  const entries = record && Array.isArray(record.verification) ? record.verification : [];
  // Cheap path: no contract pass and no committed-mode verdict recorded → nothing to gate (the list scans every ticket).
  if (!entries.some((e) => e && (e.closure === 'contract' || isCommitted(e)))) {
    return { work_state: stored, stored_work_state: stored, withdrawn: false, counted: entries, suspended: 0 };
  }
  const tid = id ?? (record && typeof record.id === 'string' ? record.id : null);
  const counted = countableEntries(entries, { boardDir, id: tid, env });
  const suspended = counted.filter((e) => e && e.suspended === true).length;
  const withdrawn = suspended > 0 && !RULE.isIndependentlyVerified(counted) && RULE.isIndependentlyVerified(entries);
  const work_state = withdrawn && READS_CLOSED.has(stored) ? 'in_verification' : stored;
  return { work_state, stored_work_state: stored, withdrawn: withdrawn && READS_CLOSED.has(stored), counted, suspended };
}
