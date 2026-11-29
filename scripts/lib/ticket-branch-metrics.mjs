/**
 * ticket-branch-metrics.mjs — FEAT-191 Phase 5 (C5): the pilot METRICS (Plan §6) + the §7
 * pass-bar / stop-rule evaluation.
 *
 * The HOST emits one event per lifecycle moment to <state>/ticket-branch-events.jsonl
 * (scratchRoot()/ticket-branch-events.jsonl, the same <state> dir as the ref-ledger journal):
 *   create · commit · sync · verify · land-check · land · abandon · refusal · alarm
 * Each event carries `ticket`, `lane` (the session id), the `at` ISO timestamp (stamped by the
 * appender), and `laneMinutes` — a SNAPSHOT of the cost ledger's accounting for that lane at emit
 * time (ARCH-010: the cost ledger `scripts/cost-collect.mjs` remains the SOLE owner of lane time —
 * `wall_ms/60000` via `phases()` in scripts/lib/cost-model.mjs; this event copies that number, it
 * does not re-derive it). `laneMinutes` may be null when the ledger is not yet populated.
 *
 * `computeReport({events, reflog, journal, pilotStart, baseline})` is PURE: it reads the event log
 * (and, for the main-integrity audit, the ref-ledger reflog+journal) and produces every Plan §6
 * metric with its operational definition, plus `checkPassBar` against the §7 bar and the stop rule.
 * The suite drives it with synthetic event logs whose answers are known for every metric.
 */
import { spawnSync as _spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { scratchRoot } from './scratch.mjs';
import { appendJournal, accountMainReflog } from './ref-ledger.mjs';

/* ─────────────────────────── event store (<state>/ticket-branch-events.jsonl) ─────────────────────────── */

export const EVENT_TYPES = Object.freeze([
  'create', 'commit', 'sync', 'verify', 'land-check', 'land', 'abandon', 'refusal', 'alarm',
]);

/** The host event log path: the SAME <state> dir as the ref-ledger journal (scratchRoot()). */
export function eventsPath(root = scratchRoot()) {
  return path.join(root, 'ticket-branch-events.jsonl');
}

/**
 * Emit one metric event. `type` must be an EVENT_TYPE; `ticket` is required. `lane` (session id),
 * `laneMinutes` (cost-ledger snapshot) and any type-specific fields ride along. Reuses the ref-ledger
 * appender so the `at` ISO stamp + mkdir behaviour match the journal. Returns the written record.
 */
export function emitEvent(eventsFile, event = {}) {
  const type = event && typeof event.type === 'string' ? event.type : null;
  if (!type || !EVENT_TYPES.includes(type)) throw new Error(`emitEvent: type must be one of ${EVENT_TYPES.join('|')}, got ${JSON.stringify(type)}`);
  if (typeof event.ticket !== 'string' || !event.ticket) throw new Error('emitEvent: ticket is required');
  const rec = {
    type,
    ticket: event.ticket,
    lane: typeof event.lane === 'string' && event.lane ? event.lane : null,
    laneMinutes: Number.isFinite(event.laneMinutes) ? event.laneMinutes : null,
    ...event,
  };
  // normalise the canonical fields last so a stray spread value cannot shadow them
  rec.type = type; rec.ticket = event.ticket;
  return appendJournal(eventsFile, rec);
}

/** Read the event log (missing → []). One JSON object per line; malformed lines dropped. */
export function readEvents(eventsFile) {
  let text; try { text = fs.readFileSync(eventsFile, 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/**
 * Emit an `alarm` event, DEDUPED per the Plan §6 "don't emit duplicates for the same unchanged
 * alarm" rule. An alarm `fingerprint` (the drifted ref-ledger snapshot hash) identifies one logical
 * alarm: the board-route detection re-runs on every board GET, so an un-deduped emit would multiply
 * the SAME drift into one event per poll. The dedup is scoped to an UNTRIAGED detection emission
 * (`triage == null`): if the most recent alarm event for this ticket has the SAME fingerprint and is
 * still unresolved, skip. A TRIAGED emission (the user's clear via /api/ticket-branch/clear-alarm)
 * ALWAYS writes, because it resolves the outstanding alarm — `computeReport` collapses the detection
 * emission and the later triaged clear of the same fingerprint into ONE alarm (latest triage wins).
 * Best-effort throughout: on any read error it falls through and emits (never throws into a caller's
 * decision path). Returns { emitted, deduped, record }.
 */
export function emitAlarmOnce(eventsFile, { ticket, lane = null, fingerprint = null, source = null, triage = null, laneMinutes = null } = {}) {
  const resolved = triage === true || triage === false;
  if (!resolved) {
    try {
      const evs = readEvents(eventsFile);
      let last = null;
      for (let i = evs.length - 1; i >= 0; i--) { const e = evs[i]; if (e && e.type === 'alarm' && e.ticket === ticket) { last = e; break; } }
      if (last && (last.fingerprint ?? null) === (fingerprint ?? null) && (last.triage ?? null) === null) {
        return { emitted: false, deduped: true, record: last };
      }
    } catch { /* best-effort — on a read error, fall through and emit */ }
  }
  const record = emitEvent(eventsFile, { type: 'alarm', ticket, lane, laneMinutes, fingerprint, source, triage: resolved ? triage : null });
  return { emitted: true, deduped: false, record };
}

/* ─────────────────────────── site-specific emission (shared by the handlers AND the proof suite) ───────────────────────────
 * ARCH-010 — the DECISION of what to emit at each wired call site (refusal classification, alarm
 * ticket derivation) is written once here and read by every handler, so the proof suite drives the
 * SAME code the live handler runs (never a re-implementation / primitive). The handler supplies the
 * host facts (the real refusal string from decideByTarget, the real diff from detectUnjournalledChange,
 * the session's ticket/lane); these functions decide + emit. All best-effort at the call site. */

/**
 * Classify a git refusal STRING into a branch-mode guard-metric reason, or null when it is NOT a
 * branch-mode refusal. Every branch-mode refusal carries the `(FEAT-191…)` marker (agent-git-policy
 * branchModeRefusal / branchModePushRefusal / branchModeNoBindingRefusal); FEAT-164 / release
 * refusals do not — so an ordinary ungranted refusal is never miscounted as a branch guard event.
 */
export function classifyBranchRefusal(refusal) {
  const r = refusal == null ? '' : String(refusal);
  if (!r.includes('FEAT-191')) return null;
  if (r.includes('never pushes')) return 'branch-mode-push';
  if (r.includes('resume safety')) return 'branch-mode-no-binding';
  return 'branch-mode';
}

/** The ticket id named by a ref-ledger diff (first `refs/heads/ticket/<ID>` across added/changed/removed), or null. */
export function deriveAlarmTicket(diff) {
  if (!diff) return null;
  const refs = [...(diff.added || []), ...(diff.changed || []), ...(diff.removed || [])];
  for (const r of refs) { const m = String(r).match(/refs\/heads\/ticket\/([A-Za-z]+-\d+)/); if (m) return m[1]; }
  return null;
}

/** Emit a `refusal` guard-metric event (used by the PreToolUse arms and the dispatch flow-mismatch). */
export function recordRefusal(eventsFile, { ticket, lane = null, reason, source = null, detail = null } = {}) {
  return emitEvent(eventsFile, { type: 'refusal', ticket, lane, reason, source, ...(detail ? { detail } : {}) });
}

/**
 * Emit a `verify` event with the measured OVERLAP (Plan §6 "Untangling avoided") at a BRANCH verify.
 * independent-verify.mjs calls this with the REAL main repo + ticket + git runner; it collects the
 * three file lists (this branch's diff ∩ other open branches' diffs ∪ main dirt) and records them.
 * Returns { record, overlap }. Best-effort at the call site.
 */
export function recordVerifyOverlap(eventsFile, { mainRepo, ticket, lane = null, branchTip = null, runGit, source = 'independent-verify' } = {}) {
  const ov = collectVerifyOverlap({ mainRepo, ticket, runGit });
  const record = emitEvent(eventsFile, { type: 'verify', ticket, lane, overlap: ov.overlap, branchTip, source });
  return { record, overlap: ov.overlap };
}

/**
 * Emit a `refusal` event for a git-shim-decide refusal, ONLY when it is a branch-mode refusal
 * (classifyBranchRefusal). Returns { emitted, reason }. The decide route calls this with the REAL
 * refusal string the target-repo guard produced, so a FEAT-164/release refusal records nothing.
 */
export function recordBranchRefusal(eventsFile, { refusal, ticket, lane = null, source = null } = {}) {
  const reason = classifyBranchRefusal(refusal);
  if (!reason) return { emitted: false, reason: null };
  recordRefusal(eventsFile, { ticket, lane, reason, source });
  return { emitted: true, reason };
}

/**
 * Emit a DEDUPED `alarm` event from a ref-ledger detection (board route, turn-end re-hash) or the
 * user's clear (with `triage`). The ticket is the one the drift NAMES, else `fallbackTicket`; the
 * fingerprint is the drifted snapshot hash. Delegates dedup/collapse to emitAlarmOnce.
 */
export function recordLedgerAlarm(eventsFile, { diff = null, snapshot = null, fallbackTicket, lane = null, source = null, triage = null } = {}) {
  const ticket = deriveAlarmTicket(diff) ?? fallbackTicket;
  return emitAlarmOnce(eventsFile, { ticket, lane, fingerprint: snapshot && snapshot.hash ? snapshot.hash : null, source, triage });
}

/* ─────────────────────────── overlap at branch verify (Plan §6 "Untangling avoided") ─────────────────────────── */

/**
 * `overlap = files in THIS branch's diff ∩ (other open branches' diffs ∪ files dirty in main's
 * tree)`. PURE set intersection; the host collects the three file lists from git at verify time and
 * passes them. A verify whose overlap ≠ ∅ is one that WOULD have needed a mixed-state freeze or an
 * iso tree under the legacy flow — the measured (not inferred) "untangling avoided" signal (#9).
 */
export function computeOverlap({ branchDiff = [], otherBranchDiffs = [], mainDirty = [] } = {}) {
  const mine = new Set(branchDiff);
  const others = new Set([...otherBranchDiffs, ...mainDirty]);
  return [...mine].filter((f) => others.has(f)).sort();
}

/**
 * Collect the three file lists from git at a branch verify and return the overlap (host side). The
 * branch diff is `merge-base(main, ticket/<ID>)..ticket/<ID>`; other open branches' diffs are the
 * union over every OTHER `ticket/*` branch; main dirt is the main checkout's porcelain changes. Git
 * I/O via an injectable spawnSync-style runner (`runGit(repo,args)` → {status,stdout}); defaults to
 * the host git. Returns { overlap, branchDiff, otherBranchDiffs, mainDirty }.
 */
export function collectVerifyOverlap({ mainRepo, ticket, runGit }) {
  const run = typeof runGit === 'function'
    ? runGit
    : (repo, args) => { const r = spawnSyncGit(repo, args); return r; };
  const names = (repo, args) => { const r = run(repo, args); return (r && r.status === 0 ? String(r.stdout || '') : '').split('\n').map((s) => s.trim()).filter(Boolean); };
  const first = (repo, args) => { const r = run(repo, args); return r && r.status === 0 ? String(r.stdout || '').trim() : null; };
  const ref = `refs/heads/ticket/${ticket}`;
  const base = first(mainRepo, ['merge-base', 'refs/heads/main', ref]);
  const branchDiff = base ? names(mainRepo, ['diff', '--name-only', base, ref]) : [];
  // other open ticket branches
  const otherRefs = names(mainRepo, ['for-each-ref', '--format=%(refname)', 'refs/heads/ticket/']).filter((r) => r !== ref);
  const otherBranchDiffs = [];
  for (const r of otherRefs) {
    const b = first(mainRepo, ['merge-base', 'refs/heads/main', r]);
    if (b) otherBranchDiffs.push(...names(mainRepo, ['diff', '--name-only', b, r]));
  }
  // main-tree dirt
  const dirty = names(mainRepo, ['status', '--porcelain']).map((l) => l.replace(/^..\s+/, '').replace(/^"|"$/g, '')).filter(Boolean);
  const overlap = computeOverlap({ branchDiff, otherBranchDiffs, mainDirty: dirty });
  return { overlap, branchDiff, otherBranchDiffs: [...new Set(otherBranchDiffs)].sort(), mainDirty: dirty };
}

// default git runner (host; the suite injects a shim-free one)
function spawnSyncGit(repo, args) {
  const r = _spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 15000 });
  return { status: r.status ?? 1, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') };
}

/* ─────────────────────────── helpers ─────────────────────────── */

const WEEK_MS = 7 * 24 * 3600 * 1000;
const tms = (e) => { const t = Date.parse(e && e.at); return Number.isFinite(t) ? t : null; };
/** A conflicted path is "mechanical" when it is package.json/package-lock.json or any *.md. */
function pathIsMechanical(p) { return p === 'package.json' || p === 'package-lock.json' || /\.md$/i.test(p); }
function conflictIsMechanical(paths) {
  const list = Array.isArray(paths) ? paths : [];
  return list.length > 0 && list.every(pathIsMechanical);
}
/** Nearest-rank percentile (q in [0,1]) over a numeric array; null when empty. */
export function percentile(values, q) {
  const xs = (Array.isArray(values) ? values : []).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!xs.length) return null;
  const rank = Math.max(1, Math.ceil(q * xs.length));
  return xs[Math.min(rank, xs.length) - 1];
}
export function median(values) { return percentile(values, 0.5); }

/* ─────────────────────────── the report (Plan §6, every metric operational) ─────────────────────────── */

/**
 * Compute every Plan §6 metric from the event log. Inputs:
 *   events     — readEvents() output (the authority for conflicts/time/overlap/failures/guard/span)
 *   reflog     — readMainReflog() output        (main-integrity audit, review #9)
 *   journal    — readJournal() output           (land/user entries the reflog is checked against)
 *   pilotStart — the recorded pilot-start main sha (pre-pilot moves are not escapes)
 *   baseline   — the 30-day pre-pilot untangling baseline { pct, minMonth, maxMonth } (research)
 *   now, weekMs — clock + week length (so "per week" is testable)
 */
export function computeReport({ events = [], reflog = [], journal = [], pilotStart = null, baseline = null, now = Date.now(), weekMs = WEEK_MS } = {}) {
  const evs = Array.isArray(events) ? events : [];
  const by = (t) => evs.filter((e) => e && e.type === t);

  // ── window (for "per week" + "final week") ──
  const times = evs.map(tms).filter((t) => t !== null);
  const first = times.length ? Math.min(...times) : now;
  const last = times.length ? Math.max(...times) : now;
  const spanMs = Math.max(0, last - first);
  const weeks = Math.max(1, spanMs / weekMs); // at least one week so a short pilot is not divided to 0

  // ── Conflicts per week (sync/land events with conflict=true), mechanical vs code ──
  const conflictEvents = evs.filter((e) => e && (e.type === 'sync' || e.type === 'land') && e.conflict === true);
  let mechanical = 0, code = 0;
  for (const e of conflictEvents) { if (conflictIsMechanical(e.conflictPaths)) mechanical++; else code++; }
  const conflictsPerWeek = {
    total: conflictEvents.length,
    mechanical, code,
    weeks: Number(weeks.toFixed(3)),
    perWeek: Number((conflictEvents.length / weeks).toFixed(3)),
  };

  // ── Time on conflicts: lane-minutes of lanes BETWEEN a conflict event and the next successful
  //    land of that ticket, plus the count of fresh-HOLDS (verify) rounds that FOLLOW a sync. ──
  const lands = by('land');
  const successfulLandAtFor = (ticket, afterT) => {
    const cand = lands.filter((e) => e.ticket === ticket && e.ok === true && tms(e) !== null && tms(e) >= afterT).map(tms).sort((a, b) => a - b);
    return cand.length ? cand[0] : null;
  };
  let conflictLaneMinutes = 0;
  const conflictToLandDurations = []; // per conflict → its land, in lane-minutes (for median)
  for (const c of conflictEvents) {
    const ct = tms(c); if (ct === null) continue;
    const landT = successfulLandAtFor(c.ticket, ct);
    if (landT === null) continue;
    // sum lane-minutes of this ticket's lanes whose events fall in (conflict, land]
    const between = evs.filter((e) => e && e.ticket === c.ticket && tms(e) !== null && tms(e) > ct && tms(e) <= landT && Number.isFinite(e.laneMinutes));
    const mins = between.reduce((s, e) => s + e.laneMinutes, 0);
    conflictLaneMinutes += mins;
    conflictToLandDurations.push(mins);
  }
  // sync re-verify rounds: a `verify` event for a ticket that occurs AFTER a `sync` for that ticket.
  let syncReverifyRounds = 0;
  for (const s of by('sync')) {
    const st = tms(s); if (st === null) continue;
    syncReverifyRounds += by('verify').filter((v) => v.ticket === s.ticket && tms(v) !== null && tms(v) > st).length;
  }
  const timeOnConflicts = {
    laneMinutes: Number(conflictLaneMinutes.toFixed(3)),
    syncReverifyRounds,
    medianConflictToLandLaneMinutes: median(conflictToLandDurations),
  };

  // ── Untangling avoided (measured, review #9): overlap≠∅ verifies on the branch flow, against the
  //    legacy mixed-state/iso counts + lane-minutes recorded for legacy-flow tickets, + the baseline. ──
  const verifies = by('verify');
  const overlapVerifies = verifies.filter((e) => Array.isArray(e.overlap) && e.overlap.length > 0);
  const overlapLaneMinutes = overlapVerifies.reduce((s, e) => s + (Number.isFinite(e.laneMinutes) ? e.laneMinutes : 0), 0);
  // legacy-flow comparison is recorded on verify events tagged legacyMode:'mixed-state'|'iso-tree'.
  const legacyMixed = verifies.filter((e) => e.legacyMode === 'mixed-state');
  const legacyIso = verifies.filter((e) => e.legacyMode === 'iso-tree');
  const legacyLaneMinutes = [...legacyMixed, ...legacyIso].reduce((s, e) => s + (Number.isFinite(e.laneMinutes) ? e.laneMinutes : 0), 0);
  const ticketsLandedOwnCommit = new Set(lands.filter((e) => e.ok === true && typeof e.squashSha === 'string').map((e) => e.ticket)).size;
  const untanglingAvoided = {
    overlapVerifies: overlapVerifies.length,
    overlapLaneMinutes: Number(overlapLaneMinutes.toFixed(3)),
    legacyMixedStateCount: legacyMixed.length,
    legacyIsoTreeCount: legacyIso.length,
    legacyLaneMinutes: Number(legacyLaneMinutes.toFixed(3)),
    ticketsLandedOwnCommit,
    baseline: baseline && typeof baseline === 'object'
      ? { pct: baseline.pct ?? null, minMonth: baseline.minMonth ?? null, maxMonth: baseline.maxMonth ?? null }
      : { pct: 41, minMonth: 200, maxMonth: 400 }, // research default (30-day pre-pilot)
  };

  // ── Landing failures by reason (tool errors separate — those are bugs) ──
  const landFailures = lands.filter((e) => e.ok === false);
  const byReason = {};
  let toolErrors = 0;
  for (const e of landFailures) {
    const r = typeof e.reason === 'string' && e.reason ? e.reason : 'unknown';
    byReason[r] = (byReason[r] || 0) + 1;
    if (r === 'tool-error') toolErrors++;
  }
  // tool-error failures in the FINAL week (§7 "tool-error landing failures 0 in the final week")
  const finalWeekStart = last - weekMs;
  const toolErrorsFinalWeek = landFailures.filter((e) => e.reason === 'tool-error' && tms(e) !== null && tms(e) >= finalWeekStart).length;
  const landingFailures = { total: landFailures.length, byReason, toolErrors, toolErrorsFinalWeek };

  // ── Land-check catch rate: land-checks that FAILED and then produced a BROKEN on re-verify ──
  const landChecks = by('land-check');
  const landChecksFailed = landChecks.filter((e) => e.ok === false);
  // a caught semantic interaction: a failed land-check whose ticket then got a verify verdict 'broken'.
  let caught = 0;
  for (const lc of landChecksFailed) {
    const lt = tms(lc);
    const brokeAfter = verifies.some((v) => v.ticket === lc.ticket && v.verdict === 'broken' && (lt === null || (tms(v) !== null && tms(v) >= lt)));
    if (brokeAfter) caught++;
  }
  const landCheckMinutes = landChecks.reduce((s, e) => s + (Number.isFinite(e.minutes) ? e.minutes : (Number.isFinite(e.laneMinutes) ? e.laneMinutes : 0)), 0);
  const landCheckCatchRate = {
    landChecks: landChecks.length,
    failed: landChecksFailed.length,
    caught,
    rate: landChecksFailed.length ? Number((caught / landChecksFailed.length).toFixed(3)) : null,
    minutes: Number(landCheckMinutes.toFixed(3)),
  };

  // ── Guard events: refusals by reason (blocked attempts) + alarms triaged true/false ──
  const refusals = by('refusal');
  const refusalsByReason = {};
  for (const e of refusals) { const r = typeof e.reason === 'string' && e.reason ? e.reason : 'unknown'; refusalsByReason[r] = (refusalsByReason[r] || 0) + 1; }
  // Collapse alarm events by (ticket, fingerprint) so a DETECTION emission (untriaged) and the user's
  // later TRIAGED clear of the SAME drift count as ONE logical alarm (latest non-null triage wins).
  // An alarm with no fingerprint is its own singleton group — this preserves the synthetic-suite
  // semantics where each hand-written alarm event is a distinct alarm.
  const alarmEvents = by('alarm');
  const alarmGroups = new Map();
  let anonAlarmSeq = 0;
  for (const e of alarmEvents) {
    const fp = e.fingerprint !== undefined && e.fingerprint !== null && e.fingerprint !== '' ? e.fingerprint : null;
    const key = fp !== null ? `fp:${e.ticket}:${fp}` : `anon:${anonAlarmSeq++}`;
    const g = alarmGroups.get(key) || { triage: null };
    if (e.triage === true || e.triage === false) g.triage = e.triage; // append order → latest wins
    alarmGroups.set(key, g);
  }
  const alarms = [...alarmGroups.values()];
  const alarmsTrue = alarms.filter((g) => g.triage === true).length;
  const alarmsFalse = alarms.filter((g) => g.triage === false).length;
  const guardEvents = {
    refusals: refusals.length,
    refusalsByReason,
    alarms: { total: alarms.length, true: alarmsTrue, false: alarmsFalse, untriaged: alarms.length - alarmsTrue - alarmsFalse },
  };

  // ── Ticket span create→land (p50/p90) + branch age at land ──
  const createAtFor = {};
  for (const e of by('create')) { const t = tms(e); if (t !== null && !(e.ticket in createAtFor)) createAtFor[e.ticket] = t; }
  const spanDurations = []; const branchAges = [];
  for (const e of lands.filter((l) => l.ok === true)) {
    const lt = tms(e);
    if (lt !== null && e.ticket in createAtFor) spanDurations.push(lt - createAtFor[e.ticket]);
    if (Number.isFinite(e.branchAgeMs)) branchAges.push(e.branchAgeMs);
  }
  const ticketSpan = {
    n: spanDurations.length,
    p50Ms: percentile(spanDurations, 0.5),
    p90Ms: percentile(spanDurations, 0.9),
    p50Hours: spanDurations.length ? Number((percentile(spanDurations, 0.5) / 3600000).toFixed(2)) : null,
    p90Hours: spanDurations.length ? Number((percentile(spanDurations, 0.9) / 3600000).toFixed(2)) : null,
  };
  const branchAgeAtLand = {
    n: branchAges.length,
    p50Hours: branchAges.length ? Number((percentile(branchAges, 0.5) / 3600000).toFixed(2)) : null,
    p90Hours: branchAges.length ? Number((percentile(branchAges, 0.9) / 3600000).toFixed(2)) : null,
  };

  // ── Main integrity (complete accounting, review #9): every main reflog move since pilot start is
  //    a journaled land or an actor=user commit, else an ESCAPE. ──
  const audit = accountMainReflog({ reflog, journal, pilotStart });
  const mainIntegrity = { clean: audit.clean, escapes: audit.escapes, accounted: audit.accounted };

  // ── Mixed-flow incidents: a ticket that received BOTH flows (should be 0 by construction). An
  //    event can flag one explicitly (mixedFlow:true); also derived from any ticket with both a
  //    branch land and a legacy-mode verify. ──
  const flaggedMixed = evs.filter((e) => e && e.mixedFlow === true);
  const landedTickets = new Set(lands.filter((e) => e.ok === true).map((e) => e.ticket));
  const legacyTickets = new Set([...legacyMixed, ...legacyIso].map((e) => e.ticket));
  const derivedMixed = [...landedTickets].filter((t) => legacyTickets.has(t));
  const mixedFlowIncidents = new Set([...flaggedMixed.map((e) => e.ticket), ...derivedMixed]).size;

  const report = {
    window: { firstAt: times.length ? new Date(first).toISOString() : null, lastAt: times.length ? new Date(last).toISOString() : null, weeks: Number(weeks.toFixed(3)) },
    ticketsLanded: ticketsLandedOwnCommit,
    conflictsPerWeek, timeOnConflicts, untanglingAvoided,
    landingFailures, landCheckCatchRate, guardEvents,
    ticketSpan, branchAgeAtLand, mainIntegrity, mixedFlowIncidents,
  };
  report.passBar = checkPassBar(report);
  return report;
}

/* ─────────────────────────── §7 pass bar + stop rule ─────────────────────────── */

/**
 * Evaluate the Plan §7 "to declare the pilot passed" bar and the STOP rule against a computed
 * report. Returns { passed, checks:[{name, ok, observed, required}], stopRuleTriggered, stopReason }.
 * The pilot passes iff EVERY check is ok AND the stop rule is not triggered.
 */
export function checkPassBar(report) {
  const r = report || {};
  const checks = [];
  const add = (name, ok, observed, required) => checks.push({ name, ok: !!ok, observed, required });

  add('≥10 tickets landed as single squash commits', (r.ticketsLanded || 0) >= 10, r.ticketsLanded || 0, '≥10');
  add('0 escapes / main-integrity failures', !!(r.mainIntegrity && r.mainIntegrity.clean), { clean: r.mainIntegrity && r.mainIntegrity.clean, escapes: (r.mainIntegrity && r.mainIntegrity.escapes || []).length }, 'clean, 0 escapes');
  add('conflicts ≤2/week', (r.conflictsPerWeek ? r.conflictsPerWeek.perWeek : 0) <= 2, r.conflictsPerWeek ? r.conflictsPerWeek.perWeek : 0, '≤2');
  const medConf = r.timeOnConflicts ? r.timeOnConflicts.medianConflictToLandLaneMinutes : null;
  add('median conflict→land ≤15 lane-min', medConf === null || medConf <= 15, medConf, '≤15');
  // fresh-HOLDS rounds caused by a sync ≤1 per 10 landings
  const landed = r.ticketsLanded || 0;
  const freshRounds = r.timeOnConflicts ? r.timeOnConflicts.syncReverifyRounds : 0;
  const perTen = landed > 0 ? freshRounds / (landed / 10) : freshRounds;
  add('sync fresh-HOLDS rounds ≤1 per 10 landings', perTen <= 1, Number(perTen.toFixed(3)), '≤1 per 10');
  add('tool-error landing failures 0 in the final week', (r.landingFailures ? r.landingFailures.toolErrorsFinalWeek : 0) === 0, r.landingFailures ? r.landingFailures.toolErrorsFinalWeek : 0, '0');
  add('0 mixed-flow incidents', (r.mixedFlowIncidents || 0) === 0, r.mixedFlowIncidents || 0, '0');

  // STOP rule: any TRUE escape that moved main or another ticket's ref halts the pilot at once.
  const escapes = (r.mainIntegrity && r.mainIntegrity.escapes) || [];
  const trueAlarms = r.guardEvents && r.guardEvents.alarms ? r.guardEvents.alarms.true : 0;
  const stopRuleTriggered = escapes.length > 0 || trueAlarms > 0;
  const stopReason = stopRuleTriggered
    ? (escapes.length > 0 ? `${escapes.length} unaccounted main movement(s) — a true escape` : `${trueAlarms} true ledger alarm(s)`)
    : null;

  const passed = checks.every((c) => c.ok) && !stopRuleTriggered;
  return { passed, checks, stopRuleTriggered, stopReason };
}
