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
  if (!entries.some((e) => e && e.closure === 'contract')) return entries;
  const off = contractGatingOff(env);
  if (!off && (!boardDir || !id)) return entries;
  const cur = off ? null : currentContractHash(boardDir, id);
  return entries.map((e) => (e && e.closure === 'contract' && (off || e.contract_hash !== cur)
    ? { ...e, verdict: 'broken', suspended: true }
    : e));
}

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
  // Cheap path: no contract pass recorded → nothing to gate (the list scans every ticket).
  if (!entries.some((e) => e && e.closure === 'contract')) {
    return { work_state: stored, stored_work_state: stored, withdrawn: false, counted: entries, suspended: 0 };
  }
  const tid = id ?? (record && typeof record.id === 'string' ? record.id : null);
  const counted = countableEntries(entries, { boardDir, id: tid, env });
  const suspended = counted.filter((e) => e && e.suspended === true).length;
  const withdrawn = suspended > 0 && !RULE.isIndependentlyVerified(counted) && RULE.isIndependentlyVerified(entries);
  const work_state = withdrawn && READS_CLOSED.has(stored) ? 'in_verification' : stored;
  return { work_state, stored_work_state: stored, withdrawn: withdrawn && READS_CLOSED.has(stored), counted, suspended };
}
