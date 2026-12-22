#!/usr/bin/env node
/**
 * verify-feat-191-metrics.mjs — FEAT-191 PHASE 5 persistent suite.
 *
 * Covers the four phase-5 deliverables, each case a reproducible proof (synthetic event logs with
 * KNOWN answers, or a behavioural CONTRAST over throwaway scratch repos with the shim-free git — this
 * checkout is never written):
 *
 *   A  Metrics (Plan §6) — computeReport computes EVERY metric with its operational definition, from
 *      a synthetic event log whose answer is known for each: conflicts/week mechanical-vs-code, time
 *      on conflicts + sync re-verify rounds, overlap/untangling-avoided, landing failures (tool
 *      errors separate), land-check catch rate, guard events + alarm triage, ticket span p50/p90 +
 *      branch age, main-integrity audit, mixed-flow. Plus emitEvent/readEvents round-trip and the
 *      event schema, percentile/overlap units.
 *   B  Audit — the main-integrity accounting flags an UNACCOUNTED main move as an escape (synthetic
 *      reflog+journal) and the `report`/`audit` CLI verbs surface it over a REAL scratch repo.
 *   C  Pass bar + stop rule — a passing synthetic pilot clears §7; a pilot with an escape fails and
 *      trips the stop rule.
 *   D  Resume safety (the phase-4 GAP) — the branch binding is persisted host-side, re-established
 *      from the durable store after a simulated restart (validated against git), and dropped when the
 *      worktree is gone (fail closed). The policy FAILS CLOSED: a branch-mode session with NO binding
 *      whose target is a ticket worktree is refused (decideByTarget + decidePush), with the
 *      branch-mode-OFF contrast proving the write would otherwise fall open.
 *   E  Grant persistence — branchMode round-trips through the SEALED setGitWritePolicy path (real
 *      registry + seal store + scratch dataDir), and survives a later unrelated save (the C1→phase-4
 *      regression). Reverting the preservation drops it.
 *   F  Glob discovery safety — discoveredTierFor quarantines an unpinned pure/scratch-server file to
 *      the non-default `discovered` tier and most-restrictive keeps a docker/host-live signal out of
 *      the default plan; discoverSuites over a scratch scripts dir proves it end to end; the REAL
 *      manifest keeps every npm-registered suite and no default-tier file carries a non-pure signal.
 *
 * Exit 0 = all PASS.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

// A scratch data dir BEFORE any registry / branch-binding-store import (dataDir() reads it).
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'f191-metrics-data-'));
process.env.CLAUDE_STATION_DATA = DATA;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const { mkdtempScratch } = await import('./lib/scratch.mjs');
const {
  emitEvent, readEvents, computeReport, checkPassBar, computeOverlap, collectVerifyOverlap,
  percentile, median, eventsPath, EVENT_TYPES,
  // FEAT-191 — the site-specific emission functions the live handlers call (not primitives):
  emitAlarmOnce, classifyBranchRefusal, deriveAlarmTicket, recordRefusal, recordBranchRefusal,
  recordLedgerAlarm, recordVerifyOverlap,
} = await import('./lib/ticket-branch-metrics.mjs');
const { decideByTarget, decidePush, normalizeGitWrite, ticketBranchRef, decideTicketWrite } = await import('./lib/agent-git-policy.mjs');
const { flowDecision } = await import('./lib/ticket-flow.mjs');
const { refLedgerSnapshot, appendJournal, detectUnjournalledChange } = await import('./lib/ref-ledger.mjs');
const { mostRestrictive, discoveredTierFor, discoverSuites, syntheticKeyFor } = await import('./gen-test-manifest.mjs');

let pass = 0, fail = 0;
const ok = (c, m, obs) => { if (c) { pass++; } else { fail++; console.error(`  FAIL: ${m}${obs === undefined ? '' : ` — ${JSON.stringify(obs)}`}`); } };
const section = (s) => console.log(`\n== ${s} ==`);

/* shim-free git (fixtures only; the real repo is never a target). */
const SHIM_DIR = process.env.ORCHARD_GIT_SHIM_DIR || null;
const CLEAN_PATH = (process.env.PATH || '').split(path.delimiter).filter((p) => p && p !== SHIM_DIR).join(path.delimiter);
const cleanEnv = (env = {}) => ({ ...process.env, ...env, PATH: CLEAN_PATH });
const GIT = (() => { const r = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8', env: cleanEnv() }); return (r.stdout || 'git').trim(); })();
const git = (repo, args, env = {}) => spawnSync(GIT, ['-C', repo, ...args], { encoding: 'utf8', env: cleanEnv(env), timeout: 30000 });
const runGit = (repo, args) => { const r = git(repo, args); return { status: r.status ?? 1, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') }; };

const SCRATCHINFO = mkdtempScratch('f191-metrics-');
const SCRATCH = typeof SCRATCHINFO === 'string' ? SCRATCHINFO : SCRATCHINFO.dir;
const CLEANUP = [DATA, SCRATCH];
process.on('exit', () => { for (const d of CLEANUP) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } });

const iso = (ms) => new Date(ms).toISOString();
const DAY = 86400000;

/* ══════════════════════════════ PART A — metrics (Plan §6), synthetic known answers ══════════════════════════════ */
section('A. Metrics (Plan §6) — computeReport over synthetic events with known answers');
{
  // emit / read round-trip + schema
  const efile = path.join(SCRATCH, 'events-rt.jsonl');
  emitEvent(efile, { type: 'create', ticket: 'FEAT-1', lane: 's1' });
  emitEvent(efile, { type: 'land', ticket: 'FEAT-1', lane: 's1', ok: true, squashSha: 'abc', laneMinutes: 4 });
  const rt = readEvents(efile);
  ok(rt.length === 2 && rt[0].type === 'create' && rt[1].ok === true && rt[1].laneMinutes === 4 && typeof rt[0].at === 'string', 'A0 emitEvent/readEvents round-trips with at + fields', rt);
  let threw = false; try { emitEvent(efile, { type: 'bogus', ticket: 'x' }); } catch { threw = true; }
  ok(threw, 'A0 emitEvent rejects an unknown type');
  let threw2 = false; try { emitEvent(efile, { type: 'land' }); } catch { threw2 = true; }
  ok(threw2, 'A0 emitEvent requires a ticket');
  ok(EVENT_TYPES.length === 9, 'A0 nine event types', EVENT_TYPES);

  // percentile / median / overlap units
  ok(percentile([1, 2, 3, 4], 0.5) === 2 && percentile([1, 2, 3, 4], 0.9) === 4 && percentile([10], 0.9) === 10 && percentile([], 0.5) === null, 'A0 percentile nearest-rank');
  ok(median([3, 1, 2]) === 2, 'A0 median');
  ok(JSON.stringify(computeOverlap({ branchDiff: ['a', 'b', 'c'], otherBranchDiffs: ['b'], mainDirty: ['c'] })) === JSON.stringify(['b', 'c']), 'A0 computeOverlap = mine ∩ (others ∪ dirty)');
  ok(JSON.stringify(computeOverlap({ branchDiff: ['a'], otherBranchDiffs: ['x'], mainDirty: ['y'] })) === '[]', 'A0 computeOverlap empty when disjoint');

  // A1 conflicts mechanical vs code
  const r1 = computeReport({ events: [
    { type: 'sync', ticket: 'T1', conflict: true, conflictPaths: ['package.json'], at: iso(0) },
    { type: 'sync', ticket: 'T2', conflict: true, conflictPaths: ['docs/x.md', 'README.md'], at: iso(0) },
    { type: 'land', ticket: 'T3', conflict: true, conflictPaths: ['src/a.js'], ok: false, reason: 'conflict', at: iso(0) },
    { type: 'sync', ticket: 'T4', conflict: false, conflictPaths: [], at: iso(0) },
  ], weekMs: 7 * DAY });
  ok(r1.conflictsPerWeek.total === 3 && r1.conflictsPerWeek.mechanical === 2 && r1.conflictsPerWeek.code === 1,
    'A1 conflicts total=3 mechanical=2 code=1', r1.conflictsPerWeek);

  // A2 time on conflicts + sync re-verify rounds
  const r2 = computeReport({ events: [
    { type: 'sync', ticket: 'T1', conflict: true, conflictPaths: ['x.md'], at: iso(0) },
    { type: 'verify', ticket: 'T1', laneMinutes: 5, at: iso(1000) },
    { type: 'land', ticket: 'T1', ok: true, squashSha: 's', laneMinutes: 3, at: iso(2000) },
  ] });
  ok(r2.timeOnConflicts.laneMinutes === 8 && r2.timeOnConflicts.syncReverifyRounds === 1 && r2.timeOnConflicts.medianConflictToLandLaneMinutes === 8,
    'A2 time-on-conflicts lane-min=8, sync re-verify rounds=1, median=8', r2.timeOnConflicts);

  // A3 untangling avoided / overlap / landed-own-commit
  const r3 = computeReport({ events: [
    { type: 'verify', ticket: 'T1', overlap: ['src/a.js'], laneMinutes: 4, at: iso(0) },
    { type: 'verify', ticket: 'T2', overlap: [], laneMinutes: 2, at: iso(0) },
    { type: 'verify', ticket: 'T3', legacyMode: 'mixed-state', laneMinutes: 10, at: iso(0) },
    { type: 'verify', ticket: 'T4', legacyMode: 'iso-tree', laneMinutes: 12, at: iso(0) },
    { type: 'land', ticket: 'T1', ok: true, squashSha: 'a', at: iso(0) },
    { type: 'land', ticket: 'T5', ok: true, squashSha: 'b', at: iso(0) },
  ] });
  const ua = r3.untanglingAvoided;
  ok(ua.overlapVerifies === 1 && ua.overlapLaneMinutes === 4 && ua.legacyMixedStateCount === 1 && ua.legacyIsoTreeCount === 1 && ua.legacyLaneMinutes === 22 && ua.ticketsLandedOwnCommit === 2,
    'A3 untangling: overlap=1(4min), legacy mixed=1/iso=1(22min), landed=2', ua);
  ok(ua.baseline.pct === 41 && ua.baseline.minMonth === 200 && ua.baseline.maxMonth === 400, 'A3 baseline default 41% / 200–400 lane-min/mo', ua.baseline);

  // A4 landing failures by reason, tool errors separate + final week
  const r4 = computeReport({ events: [
    { type: 'land', ticket: 'T1', ok: false, reason: 'conflict', at: iso(0) },
    { type: 'land', ticket: 'T2', ok: false, reason: 'tool-error', at: iso(0) },
    { type: 'land', ticket: 'T3', ok: false, reason: 'dirty-overlap', at: iso(0) },
    { type: 'land', ticket: 'T4', ok: false, reason: 'tool-error', at: iso(100 * DAY) }, // final week
    { type: 'land', ticket: 'T5', ok: true, squashSha: 'x', at: iso(100 * DAY) },
  ], weekMs: 7 * DAY });
  ok(r4.landingFailures.total === 4 && r4.landingFailures.toolErrors === 2 && r4.landingFailures.byReason.conflict === 1 && r4.landingFailures.toolErrorsFinalWeek === 1,
    'A4 landing failures total=4 toolErrors=2 finalWeekToolErrors=1', r4.landingFailures);

  // A5 land-check catch rate
  const r5 = computeReport({ events: [
    { type: 'land-check', ticket: 'T1', ok: false, minutes: 7, at: iso(0) },
    { type: 'verify', ticket: 'T1', verdict: 'broken', at: iso(1000) },
    { type: 'land-check', ticket: 'T2', ok: true, minutes: 3, at: iso(0) },
    { type: 'land-check', ticket: 'T3', ok: false, minutes: 5, at: iso(0) },
  ] });
  ok(r5.landCheckCatchRate.landChecks === 3 && r5.landCheckCatchRate.failed === 2 && r5.landCheckCatchRate.caught === 1 && r5.landCheckCatchRate.rate === 0.5 && r5.landCheckCatchRate.minutes === 15,
    'A5 land-check: 3 checks, 2 failed, 1 caught (0.5), 15 min', r5.landCheckCatchRate);

  // A6 guard events + alarm triage
  const r6 = computeReport({ events: [
    { type: 'refusal', ticket: 'T1', reason: 'branch-mode', at: iso(0) },
    { type: 'refusal', ticket: 'T1', reason: 'branch-mode', at: iso(0) },
    { type: 'refusal', ticket: 'T2', reason: 'branch-mode-push', at: iso(0) },
    { type: 'alarm', ticket: 'T1', triage: true, at: iso(0) },
    { type: 'alarm', ticket: 'T2', triage: false, at: iso(0) },
    { type: 'alarm', ticket: 'T3', at: iso(0) },
  ] });
  ok(r6.guardEvents.refusals === 3 && r6.guardEvents.refusalsByReason['branch-mode'] === 2 && r6.guardEvents.refusalsByReason['branch-mode-push'] === 1
    && r6.guardEvents.alarms.total === 3 && r6.guardEvents.alarms.true === 1 && r6.guardEvents.alarms.false === 1 && r6.guardEvents.alarms.untriaged === 1,
    'A6 guard: 3 refusals (2+1), alarms 3 (true1/false1/untriaged1)', r6.guardEvents);

  // A7 ticket span p50/p90 + branch age at land
  const r7 = computeReport({ events: [
    { type: 'create', ticket: 'T1', at: iso(0) },
    { type: 'land', ticket: 'T1', ok: true, squashSha: 'a', branchAgeMs: 9 * 3600000, at: iso(10 * 3600000) },
    { type: 'create', ticket: 'T2', at: iso(0) },
    { type: 'land', ticket: 'T2', ok: true, squashSha: 'b', branchAgeMs: 19 * 3600000, at: iso(20 * 3600000) },
  ] });
  ok(r7.ticketSpan.n === 2 && r7.ticketSpan.p50Hours === 10 && r7.ticketSpan.p90Hours === 20
    && r7.branchAgeAtLand.p50Hours === 9 && r7.branchAgeAtLand.p90Hours === 19,
    'A7 ticket span p50=10h/p90=20h, branch age p50=9h/p90=19h', { span: r7.ticketSpan, age: r7.branchAgeAtLand });

  // A8 main-integrity audit inside the report (synthetic reflog+journal)
  const r8bad = computeReport({ events: [], reflog: [{ newOid: 'sq1' }, { newOid: 'escaped' }], journal: [{ type: 'land', squashSha: 'sq1' }] });
  ok(!r8bad.mainIntegrity.clean && r8bad.mainIntegrity.escapes.length === 1 && r8bad.mainIntegrity.escapes[0].newOid === 'escaped',
    'A8 unaccounted main move flagged as ESCAPE', r8bad.mainIntegrity);
  const r8ok = computeReport({ events: [], reflog: [{ newOid: 'sq1' }, { newOid: 'u1' }], journal: [{ type: 'land', squashSha: 'sq1' }, { actor: 'user', sha: 'u1' }] });
  ok(r8ok.mainIntegrity.clean && r8ok.mainIntegrity.escapes.length === 0, 'A8 journaled land + actor=user commit → clean', r8ok.mainIntegrity);

  // A9 mixed-flow incidents (flag + derived)
  const r9 = computeReport({ events: [
    { type: 'land', ticket: 'TA', ok: true, squashSha: 'a', at: iso(0) },
    { type: 'verify', ticket: 'TA', legacyMode: 'mixed-state', at: iso(0) }, // same ticket both flows → derived
    { type: 'refusal', ticket: 'TB', reason: 'x', mixedFlow: true, at: iso(0) },
  ] });
  ok(r9.mixedFlowIncidents === 2, 'A9 mixed-flow incidents = 2 (TA derived + TB flagged)', r9.mixedFlowIncidents);
}

/* ══════════════════════════════ PART B — audit over a REAL scratch repo ══════════════════════════════ */
section('B. Main-integrity audit — CLI report/audit over a real scratch repo');
{
  const repo = path.join(SCRATCH, 'auditrepo');
  fs.mkdirSync(repo, { recursive: true });
  const E = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  git(repo, ['init', '-q', '-b', 'main'], E);
  fs.writeFileSync(path.join(repo, 'f'), '1'); git(repo, ['add', '-A'], E); git(repo, ['commit', '-qm', 'c1'], E);
  const pilotStart = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
  // an UNACCOUNTED move (no journal entry) past the pilot-start baseline
  fs.writeFileSync(path.join(repo, 'f'), '2'); git(repo, ['add', '-A'], E); git(repo, ['commit', '-qm', 'c2'], E);
  const journal = path.join(SCRATCH, 'audit-journal.jsonl');
  const events = path.join(SCRATCH, 'audit-events.jsonl');
  fs.writeFileSync(journal, ''); // empty journal → the c2 move is unaccounted
  const auditRes = spawnSync('node', [path.join(ROOT, 'scripts', 'ticket-branch.mjs'), 'audit', '--repo', repo, '--since', pilotStart, '--journal', journal], { encoding: 'utf8', env: cleanEnv() });
  ok(auditRes.status === 1 && /escapes/.test(auditRes.stdout), 'B1 audit CLI exits 1 and reports an escape on an unaccounted main move', { status: auditRes.status });
  const auditJson = JSON.parse(auditRes.stdout);
  ok(auditJson.clean === false && auditJson.escapes.length === 1, 'B1 audit JSON: 1 escape, not clean', { clean: auditJson.clean, n: auditJson.escapes.length });
  // report CLI over the same (plus synthetic events) — pass bar NOT YET, stop rule tripped by the escape
  fs.writeFileSync(events, '');
  const rep = spawnSync('node', [path.join(ROOT, 'scripts', 'ticket-branch.mjs'), 'report', '--repo', repo, '--since', pilotStart, '--journal', journal, '--events', events], { encoding: 'utf8', env: cleanEnv() });
  ok(rep.status === 2 && /STOP RULE TRIGGERED/.test(rep.stdout), 'B2 report CLI trips the stop rule (exit 2) on an escape', { status: rep.status });

  // B3 — the report CLI reads a REAL (emitted) event log and computes from it (--json round-trip).
  const events3 = path.join(SCRATCH, 'b3-events.jsonl');
  emitEvent(events3, { type: 'create', ticket: 'B3-1', at: iso(0) });
  emitEvent(events3, { type: 'land', ticket: 'B3-1', ok: true, squashSha: 'deadbeef', at: iso(3600000) });
  emitEvent(events3, { type: 'refusal', ticket: 'B3-1', reason: 'branch-mode' });
  // an empty journal + no reflog movement → no escape from the report's audit over THIS repo's main
  const rep3 = spawnSync('node', [path.join(ROOT, 'scripts', 'ticket-branch.mjs'), 'report', '--repo', repo, '--since', git(repo, ['rev-parse', 'HEAD']).stdout.trim(), '--journal', path.join(SCRATCH, 'b3-journal.jsonl'), '--events', events3, '--json'], { encoding: 'utf8', env: cleanEnv() });
  let j = null; try { j = JSON.parse(rep3.stdout); } catch { /* */ }
  ok(j && j.ticketsLanded === 1 && j.guardEvents.refusals === 1 && j.guardEvents.refusalsByReason['branch-mode'] === 1,
    'B3 report CLI reads the emitted event log (ticketsLanded=1, 1 refusal)', j && { landed: j.ticketsLanded, refusals: j.guardEvents.refusals });
}

/* ══════════════════════════════ PART C — pass bar + stop rule ══════════════════════════════ */
section('C. §7 pass bar + stop rule');
{
  // a passing pilot: 12 landed tickets, clean integrity, no conflicts, no tool errors, no mixed flow
  const evs = [];
  for (let i = 0; i < 12; i++) { evs.push({ type: 'create', ticket: `T${i}`, at: iso(i * DAY) }); evs.push({ type: 'land', ticket: `T${i}`, ok: true, squashSha: `s${i}`, branchAgeMs: 3600000, at: iso(i * DAY + 3600000) }); }
  const good = computeReport({ events: evs, reflog: evs.filter((e) => e.type === 'land').map((e) => ({ newOid: e.squashSha })), journal: evs.filter((e) => e.type === 'land').map((e) => ({ type: 'land', squashSha: e.squashSha })), weekMs: 7 * DAY });
  ok(good.passBar.passed === true && good.passBar.stopRuleTriggered === false, 'C1 a clean 12-land pilot PASSES the §7 bar', { passed: good.passBar.passed, checks: good.passBar.checks.filter((c) => !c.ok).map((c) => c.name) });
  ok(good.passBar.checks.find((c) => /≥10 tickets/.test(c.name)).ok, 'C1 ≥10 landed check ok');

  // a pilot with an escape: fails + stop rule
  const bad = computeReport({ events: evs, reflog: [...evs.filter((e) => e.type === 'land').map((e) => ({ newOid: e.squashSha })), { newOid: 'ESCAPE' }], journal: evs.filter((e) => e.type === 'land').map((e) => ({ type: 'land', squashSha: e.squashSha })) });
  ok(bad.passBar.passed === false && bad.passBar.stopRuleTriggered === true && /escape/.test(bad.passBar.stopReason), 'C2 an escape fails the bar AND trips the stop rule', { passed: bad.passBar.passed, stop: bad.passBar.stopReason });

  // a true alarm also trips the stop rule
  const alarmed = computeReport({ events: [...evs, { type: 'alarm', ticket: 'T0', triage: true, at: iso(0) }], reflog: evs.filter((e) => e.type === 'land').map((e) => ({ newOid: e.squashSha })), journal: evs.filter((e) => e.type === 'land').map((e) => ({ type: 'land', squashSha: e.squashSha })) });
  ok(alarmed.passBar.stopRuleTriggered === true && /alarm/.test(alarmed.passBar.stopReason), 'C3 a true ledger alarm trips the stop rule', alarmed.passBar.stopReason);

  // too few landings fails the ≥10 check (must-FAIL contrast for the bar)
  const few = computeReport({ events: [{ type: 'land', ticket: 'T1', ok: true, squashSha: 's', at: iso(0) }], reflog: [{ newOid: 's' }], journal: [{ type: 'land', squashSha: 's' }] });
  ok(few.passBar.passed === false && !few.passBar.checks.find((c) => /≥10 tickets/.test(c.name)).ok, 'C4 <10 landings fails the bar', few.ticketsLanded);
}

/* ══════════════════════════════ PART D — resume safety (persistence + fail-closed) ══════════════════════════════ */
section('D. Resume safety — durable binding + fail-closed policy');
{
  const store = await import('../src/server/branch-binding-store.ts');
  // real scratch repo + worktree on ticket/<ID>
  const TICKET = 'FEAT-191';
  const root = path.join(SCRATCH, 'resume'); fs.mkdirSync(root, { recursive: true });
  const main = path.join(root, 'main'); fs.mkdirSync(main, { recursive: true });
  const E = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  git(main, ['init', '-q', '-b', 'main'], E); fs.writeFileSync(path.join(main, 'a'), '1'); git(main, ['add', '-A'], E); git(main, ['commit', '-qm', 'i'], E);
  const wt = path.join(root, 'worktrees', TICKET);
  git(main, ['worktree', 'add', '-q', '-b', `ticket/${TICKET}`, wt, 'main'], E);
  const commonDir = fs.realpathSync(git(main, ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim());
  const binding = { ticket: TICKET, worktree: fs.realpathSync(wt), gitDir: fs.realpathSync(path.join(commonDir, 'worktrees', TICKET)), commonDir, mainWorktree: fs.realpathSync(main) };

  store._wipePersistedBindings();
  ok(store.setBranchBinding('sessR', binding) === true, 'D1 setBranchBinding stored');
  ok(fs.existsSync(store.branchBindingsFile()), 'D1 durable bindings file written under dataDir', store.branchBindingsFile());

  // simulate a RESTART: clear the in-memory cache only (keep the durable file)
  store._clearBranchBindingStore();
  const restored = store.getBranchBinding('sessR', { git: GIT });
  ok(restored && restored.ticket === TICKET && restored.worktree === binding.worktree, 'D2 binding RE-ESTABLISHED from the durable store after a restart', restored && restored.ticket);

  // loadPersistedBindings restores it in bulk too
  store._clearBranchBindingStore();
  const loaded = store.loadPersistedBindings({ git: GIT });
  ok(loaded.restored.includes('sessR') && loaded.dropped.length === 0, 'D2 loadPersistedBindings restores a valid binding', loaded);

  // FAIL CLOSED: the worktree is gone → the persisted entry is NOT restored
  store._clearBranchBindingStore();
  git(main, ['worktree', 'remove', '--force', wt], E);
  git(main, ['worktree', 'prune'], E);
  const gone = store.getBranchBinding('sessR', { git: GIT });
  ok(gone === null, 'D3 a binding whose worktree is GONE is NOT restored (fail closed)', gone);
  const reload = store.loadPersistedBindings({ git: GIT });
  ok(reload.dropped.includes('sessR'), 'D3 loadPersistedBindings drops the stale entry', reload);

  // ── the POLICY fail-closed (the real safety boundary) over a fresh repo+worktree ──
  const root2 = path.join(SCRATCH, 'resume2'); fs.mkdirSync(root2, { recursive: true });
  const main2 = path.join(root2, 'main'); fs.mkdirSync(main2, { recursive: true });
  git(main2, ['init', '-q', '-b', 'main'], E); fs.writeFileSync(path.join(main2, 'a'), '1'); git(main2, ['add', '-A'], E); git(main2, ['commit', '-qm', 'i'], E);
  const wt2 = path.join(root2, 'worktrees', TICKET);
  git(main2, ['worktree', 'add', '-q', '-b', `ticket/${TICKET}`, wt2, 'main'], E);
  const common2 = fs.realpathSync(git(main2, ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim());
  const mainReal = fs.realpathSync(main2); const wtReal = fs.realpathSync(wt2);
  const b2 = { ticket: TICKET, worktree: wtReal, gitDir: fs.realpathSync(path.join(common2, 'worktrees', TICKET)), commonDir: common2, mainWorktree: mainReal };
  const policyBranch = normalizeGitWrite({ commit: true, push: true, scope: null, branchMode: { enabled: true, providers: ['claude'], agentLand: true, pilot: true } });
  const policyPlain = normalizeGitWrite({ commit: true, push: true, scope: null }); // branch mode OFF (scoped)
  const projWith = { id: 'p', name: 'o', commonDir: common2, localRemotes: [], networkRemotes: [], tree: mainReal, policy: policyBranch, timedGrantLive: false, branchBinding: b2 };
  const projNoBind = { ...projWith, branchBinding: null };
  const projOff = { ...projNoBind, policy: policyPlain };
  const wtTarget = { resolvedVerb: true, verb: 'commit', commonDir: common2, toplevel: wtReal, cwd: wtReal };
  const mainTarget = { resolvedVerb: true, verb: 'commit', commonDir: common2, toplevel: mainReal, cwd: mainReal };
  const call = (projects, target) => decideByTarget({ argv: ['commit', '-m', 'x'], target, sessionProjectId: 'p', projects });

  const dNoBind = call([projNoBind], wtTarget);
  ok(!!dNoBind.refusal && /resume safety|branch binding/.test(dNoBind.refusal), 'D4 branch-mode + NO binding + worktree target → FAILS CLOSED', dNoBind.refusal ? dNoBind.refusal.split('\n')[0] : 'allowed');
  const dOff = call([projOff], wtTarget);
  ok(!dOff.refusal, 'D4 must-FAIL contrast: identical worktree write ALLOWED with branch mode OFF (would fall open)', dOff.refusal ? 'refused' : 'allowed');
  const dWith = call([projWith], wtTarget);
  ok(!dWith.refusal && dWith.gateRepo === wtReal, 'D4 WITH a valid binding the own-worktree write is allowed', dWith.gateRepo);
  const dMain = call([projNoBind], mainTarget);
  ok(!/resume safety/.test(String(dMain.refusal || '')), 'D5 a MAIN-tree write (legacy lane) is NOT caught by the resume guard', dMain.refusal ? dMain.refusal.split('\n')[0] : 'allowed');

  // decidePush fail-closed (worktree source, no binding) + branch-off contrast
  const bareRemote = path.join(root2, 'remote.git'); git(root2, ['init', '-q', '--bare', bareRemote]);
  const pushNo = decidePush({ source: { commonDir: common2, cwd: wtReal, toplevel: wtReal }, url: bareRemote, projects: [projNoBind], sessionProjectId: 'p', verb: 'push' });
  ok(!!pushNo.refusal && /resume safety|branch binding/.test(pushNo.refusal), 'D6 branch-mode + NO binding + worktree push → FAILS CLOSED', pushNo.refusal ? pushNo.refusal.split('\n')[0] : 'allowed');
  const pushOff = decidePush({ source: { commonDir: common2, cwd: wtReal, toplevel: wtReal }, url: bareRemote, projects: [projOff], sessionProjectId: 'p', verb: 'push' });
  ok(!pushOff.refusal, 'D6 must-FAIL contrast: identical push ALLOWED with branch mode OFF', pushOff.refusal ? 'refused' : 'allowed');
}

/* ══════════════════════════════ PART E — branchMode round-trips the sealed grant path ══════════════════════════════ */
section('E. Grant persistence — branchMode through the sealed setGitWritePolicy path');
{
  const repo = path.join(SCRATCH, 'grantrepo'); fs.mkdirSync(repo, { recursive: true });
  const E = { GIT_AUTHOR_NAME: 'v', GIT_AUTHOR_EMAIL: 'v@example.invalid', GIT_COMMITTER_NAME: 'v', GIT_COMMITTER_EMAIL: 'v@example.invalid' };
  git(repo, ['init', '-q', '-b', 'main'], E); fs.writeFileSync(path.join(repo, 'f'), 'x'); git(repo, ['add', '-A'], E); git(repo, ['commit', '-qm', 'i'], E);
  const reg = await import('../src/server/registry.ts');
  const p = reg.createProject({ hostPath: repo, isolation: 'direct' });

  // a fresh project with NO branchMode set → disabled (non-vacuity contrast)
  reg.setGitWritePolicy(p.id, { commit: true, push: true, scope: null }, { via: 'test' });
  ok(reg.gitWritePolicyOf(p.id).branchMode.enabled === false, 'E0 a grant with no branchMode → branchMode disabled (not spuriously on)');

  // set branchMode through the sealed writer → persists (THE regression: reverting drops it here)
  reg.setGitWritePolicy(p.id, { commit: true, push: true, scope: null, branchMode: { enabled: true, providers: ['claude'], agentLand: true, pilot: true } }, { via: 'test' });
  let pol = reg.gitWritePolicyOf(p.id);
  ok(pol.branchMode.enabled === true && pol.branchMode.agentLand === true && pol.branchMode.providers.includes('claude'),
    'E1 branchMode round-trips through the sealed save (enabled + agentLand + providers)', pol.branchMode);

  // a LATER unrelated save (push toggle, no branchMode sent) PRESERVES it (keepBranchMode path)
  reg.setGitWritePolicy(p.id, { commit: true, push: false, scope: null }, { via: 'test' });
  pol = reg.gitWritePolicyOf(p.id);
  ok(pol.branchMode.enabled === true && pol.branchMode.agentLand === true, 'E2 branchMode SURVIVES a later unrelated save (the C1→phase-4 regression)', pol.branchMode);

  // and it survives a revoke (inert while commit is false, but kept for re-grant). gitWritePolicyOf
  // still reads branchMode off the stored record when mode is none (no binding void on none).
  reg.setGitWritePolicy(p.id, null, { via: 'test' });
  const after = reg.gitWritePolicyOf(p.id);
  ok(after.mode === 'none' && after.branchMode.enabled === true, 'E3 branchMode preserved in the stored record across a revoke', { mode: after.mode, branchMode: after.branchMode });
}

/* ══════════════════════════════ PART F — glob discovery safety ══════════════════════════════ */
section('F. Glob discovery safety — pin / quarantine / most-restrictive');
{
  // pure logic
  ok(discoveredTierFor({ inferredTier: 'pure', pinnedTier: null }) === 'discovered', 'F1 unpinned pure → quarantined (discovered)');
  ok(discoveredTierFor({ inferredTier: 'scratch-server', pinnedTier: null }) === 'discovered', 'F1 unpinned scratch-server → quarantined');
  ok(discoveredTierFor({ inferredTier: 'pure', pinnedTier: 'pure' }) === 'pure', 'F1 pinned pure → stays pure (default-eligible)');
  ok(discoveredTierFor({ inferredTier: 'pure', pinnedTier: 'docker-sandbox' }) === 'docker-sandbox', 'F1 pin docker over pure → most-restrictive wins');
  ok(discoveredTierFor({ inferredTier: 'host-live', pinnedTier: 'pure' }) === 'host-live', 'F1 a real host-live signal is NEVER demoted to pure by a wrong pin');
  ok(discoveredTierFor({ inferredTier: 'browser', pinnedTier: null }) === 'browser', 'F1 unpinned browser stays browser (already non-default)');
  ok(mostRestrictive('pure', 'host-live') === 'host-live' && mostRestrictive('docker-sandbox', 'pure') === 'docker-sandbox', 'F1 mostRestrictive order');

  // discoverSuites over a scratch scripts dir (classify resolves files under <root>/scripts/…)
  const discRoot = path.join(SCRATCH, 'discroot'); const sd = path.join(discRoot, 'scripts'); fs.mkdirSync(sd, { recursive: true });
  // NB: the docker-signal token is ASSEMBLED at runtime so THIS suite's own body carries no docker
  // string (else gen-test-manifest would mis-tier this suite as docker-sandbox). The written fixture
  // file DOES contain the full token, so discoverSuites classifies IT as docker.
  const dockerSig = `assert${'Isolated'}Docker`; const dockerMod = `docker-${'sandbox'}.mjs`;
  fs.writeFileSync(path.join(sd, 'verify-fake-pure.mjs'), '// a pure-looking suite, no signals\nconsole.log("ok");\n');
  fs.writeFileSync(path.join(sd, 'verify-fake-docker.mjs'), `// uses docker\nimport { ${dockerSig} } from "./lib/${dockerMod}";\n`);
  fs.writeFileSync(path.join(sd, 'verify-fake-registered.mjs'), '// pure but referenced by an npm script\n');
  const disc = discoverSuites({ scriptsDir: sd, root: discRoot, referenced: new Set(['scripts/verify-fake-registered.mjs']), existingNames: new Set(), disposition: {} });
  ok(disc['verify:auto:fake-pure'] && disc['verify:auto:fake-pure'].tier === 'discovered', 'F2 an UNPINNED pure-looking discovered file is quarantined to `discovered` (not pure)', disc['verify:auto:fake-pure']);
  ok(disc['verify:auto:fake-docker'] && disc['verify:auto:fake-docker'].tier === 'docker-sandbox', 'F2 a docker-signal discovered file is docker-sandbox (excluded from default)', disc['verify:auto:fake-docker'] && disc['verify:auto:fake-docker'].tier);
  ok(!disc['verify:auto:fake-registered'], 'F2 a file referenced by an npm script is NOT re-discovered');
  // a pin promotes the pure file back to the default plan; a wrong pin on the docker file cannot demote it
  const disc2 = discoverSuites({ scriptsDir: sd, root: discRoot, referenced: new Set(), existingNames: new Set(), disposition: { 'verify:auto:fake-pure': { tier: 'pure' }, 'verify:auto:fake-docker': { tier: 'pure' } } });
  ok(disc2['verify:auto:fake-pure'].tier === 'pure', 'F3 a pinned pure file is promoted into the default plan');
  ok(disc2['verify:auto:fake-docker'].tier === 'docker-sandbox', 'F3 a WRONG pure pin cannot demote a real docker signal (most-restrictive)');

  // the REAL manifest: every npm-registered suite kept; no default-tier file carries a non-pure signal
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'test-manifest.json'), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const registeredVerify = Object.keys(pkg.scripts).filter((n) => /^verify([:-]|$)/.test(n));
  const missing = registeredVerify.filter((n) => !(n in manifest.suites) && !/^(qa:sweep|verify-fix-loop)$/.test(n));
  // those two are commands, not suites; otherwise every registered verify script must remain classified
  ok(missing.length === 0, 'F4 no npm-registered verify suite was dropped from the manifest', missing.slice(0, 8));
  const defaultTier = (v) => v.tier === 'pure' || v.tier === 'scratch-server';
  const discoveredInDefault = Object.entries(manifest.suites).filter(([, v]) => v.discovered && defaultTier(v));
  // each such discovered file must be PINNED in the disposition (reviewed), never silently inferred
  const disposition = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'discovered-test-disposition.json'), 'utf8')).suites;
  const unreviewed = discoveredInDefault.filter(([k]) => !disposition[k]);
  ok(unreviewed.length === 0, 'F4 every discovered file in the DEFAULT plan is pinned/reviewed in the disposition', unreviewed.map(([k]) => k).slice(0, 8));
  ok(!('verify:auto:feat-151-container' in manifest.suites) || manifest.suites['verify:auto:feat-151-container'].tier !== 'pure', 'F4 the flagged container suite is NOT in the default (pure) plan', manifest.suites['verify:auto:feat-151-container']?.tier);
}

/* ══════════════════════════════ PART G — collectVerifyOverlap over a real repo ══════════════════════════════ */
section('G. collectVerifyOverlap — git-driven overlap at verify time');
{
  const E = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const repo = path.join(SCRATCH, 'overlaprepo'); fs.mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-q', '-b', 'main'], E);
  fs.writeFileSync(path.join(repo, 'shared.txt'), 'base\n'); fs.writeFileSync(path.join(repo, 'only-main.txt'), 'm\n');
  git(repo, ['add', '-A'], E); git(repo, ['commit', '-qm', 'base'], E);
  // ticket/FEAT-A touches shared.txt + a.txt ; ticket/FEAT-B touches shared.txt (overlap) + b.txt
  git(repo, ['branch', 'ticket/FEAT-A'], E); git(repo, ['branch', 'ticket/FEAT-B'], E);
  const wa = path.join(SCRATCH, 'wtA'); git(repo, ['worktree', 'add', '-q', wa, 'ticket/FEAT-A'], E);
  fs.writeFileSync(path.join(wa, 'shared.txt'), 'A\n'); fs.writeFileSync(path.join(wa, 'a.txt'), 'a\n');
  git(wa, ['add', '-A'], E); git(wa, ['commit', '-qm', 'A'], E);
  const wb = path.join(SCRATCH, 'wtB'); git(repo, ['worktree', 'add', '-q', wb, 'ticket/FEAT-B'], E);
  fs.writeFileSync(path.join(wb, 'shared.txt'), 'B\n'); fs.writeFileSync(path.join(wb, 'b.txt'), 'b\n');
  git(wb, ['add', '-A'], E); git(wb, ['commit', '-qm', 'B'], E);
  // main-tree dirt touching a.txt (so FEAT-A's a.txt also overlaps with main dirt)
  fs.writeFileSync(path.join(repo, 'a.txt'), 'dirty\n');

  const resA = collectVerifyOverlap({ mainRepo: repo, ticket: 'FEAT-A', runGit });
  // FEAT-A diff = {shared.txt, a.txt}; others = FEAT-B {shared.txt, b.txt} ∪ main dirt {a.txt}
  ok(JSON.stringify(resA.overlap) === JSON.stringify(['a.txt', 'shared.txt']), 'G1 FEAT-A overlap = shared.txt (other branch) + a.txt (main dirt)', resA.overlap);
  ok(resA.branchDiff.includes('shared.txt') && resA.branchDiff.includes('a.txt'), 'G1 branchDiff captured', resA.branchDiff);

  // a ticket with a genuinely disjoint diff has empty overlap
  git(repo, ['branch', 'ticket/FEAT-C'], E);
  const wc = path.join(SCRATCH, 'wtC'); git(repo, ['worktree', 'add', '-q', wc, 'ticket/FEAT-C'], E);
  fs.writeFileSync(path.join(wc, 'only-c.txt'), 'c\n'); git(wc, ['add', '-A'], E); git(wc, ['commit', '-qm', 'C'], E);
  // clear main dirt so only-c.txt is disjoint from everything
  fs.writeFileSync(path.join(repo, 'a.txt'), ''); fs.rmSync(path.join(repo, 'a.txt'));
  git(repo, ['checkout', '-q', '--', 'a.txt'], E);
  const resC = collectVerifyOverlap({ mainRepo: repo, ticket: 'FEAT-C', runGit });
  ok(JSON.stringify(resC.overlap) === '[]', 'G2 a disjoint ticket has EMPTY overlap (would not have needed untangling)', resC.overlap);
}

/* ══════════════════════════════ PART H — refusal EMISSION driven by the REAL guards (decide route,
 *   PreToolUse arms, dispatch flow-mismatch). Each case feeds a REAL guard's output into the SAME
 *   shared function the live handler calls, so this is the wired site, not the primitive. ══════════════════════════════ */
section('H. refusal emission — recordBranchRefusal / recordRefusal gated by the real guards');
{
  const E = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const root = path.join(SCRATCH, 'refusal'); fs.mkdirSync(root, { recursive: true });
  const main = path.join(root, 'main'); fs.mkdirSync(main, { recursive: true });
  git(main, ['init', '-q', '-b', 'main'], E); fs.writeFileSync(path.join(main, 'a'), '1'); git(main, ['add', '-A'], E); git(main, ['commit', '-qm', 'i'], E);
  const wt = path.join(root, 'worktrees', 'FEAT-700');
  git(main, ['worktree', 'add', '-q', '-b', 'ticket/FEAT-700', wt, 'main'], E);
  const commonDir = fs.realpathSync(git(main, ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim());
  const binding = { ticket: 'FEAT-700', worktree: fs.realpathSync(wt), gitDir: fs.realpathSync(path.join(commonDir, 'worktrees', 'FEAT-700')), commonDir, mainWorktree: fs.realpathSync(main) };
  const ef = path.join(root, 'events.jsonl');

  // H1 — decide-route site: recordBranchRefusal classifies a REAL branch-mode refusal string
  // (from the REAL decideTicketWrite guard) and emits; a REAL non-branch (FEAT-164) refusal emits nothing.
  const pushRefusal = decideTicketWrite({ session: binding, verb: 'push' });
  ok(pushRefusal.allow === false && /FEAT-191/.test(String(pushRefusal.refusal)), 'H1 real guard produced a branch-mode push refusal', pushRefusal.reason);
  const rb1 = recordBranchRefusal(ef, { refusal: pushRefusal.refusal, ticket: binding.ticket, lane: 's700', source: 'git-shim-decide' });
  ok(rb1.emitted === true && rb1.reason === 'branch-mode-push', 'H1 recordBranchRefusal emits for a real branch-mode-push refusal', rb1);
  // a REAL non-branch refusal string the decide route's `refusal` variable can hold — a genuine
  // FEAT-190 target-redirect refusal produced by decideByTarget, with NO FEAT-191 marker. (Captured
  // verbatim; the live decide route passes exactly this kind of string to recordBranchRefusal.)
  const nonBranchRefusal = "orchard: `git commit` refused — this invocation points git's repository and working tree at DIFFERENT repositories\n(a --git-dir/--work-tree, GIT_DIR/GIT_WORK_TREE/GIT_COMMON_DIR, -c core.worktree/core.gitdir, --config-env or GIT_CONFIG_* redirect),\nso the commit, the leak gate, the audit and the grant would not all act on one repo (FEAT-190, fail closed).";
  ok(!/FEAT-191/.test(nonBranchRefusal), 'H1 the non-branch refusal carries no FEAT-191 marker', nonBranchRefusal.split('\n')[0]);
  const before = readEvents(ef).length;
  const rb2 = recordBranchRefusal(ef, { refusal: nonBranchRefusal, ticket: 'p', lane: 's700', source: 'git-shim-decide' });
  ok(rb2.emitted === false && readEvents(ef).length === before, 'H1 must-FAIL contrast: a NON-branch refusal records NOTHING (classifyBranchRefusal → null)', rb2);
  ok(classifyBranchRefusal(nonBranchRefusal) === null && classifyBranchRefusal(pushRefusal.refusal) === 'branch-mode-push', 'H1 classifyBranchRefusal keys on the FEAT-191 marker', { nonbranch: classifyBranchRefusal(nonBranchRefusal) });

  // H2 — PreToolUse Edit/Write arm: the handler calls recordRefusal IFF the REAL decideTicketWrite denies.
  const denyWrite = decideTicketWrite({ session: binding, writePath: path.join(binding.mainWorktree, 'a') });
  const allowWrite = decideTicketWrite({ session: binding, writePath: path.join(binding.worktree, 'f') });
  ok(denyWrite.allow === false, 'H2 real guard DENIES an Edit/Write to the main checkout', denyWrite.reason);
  ok(allowWrite.allow === true, 'H2 real guard ALLOWS an Edit/Write inside the ticket worktree', allowWrite.allow);
  const b2 = readEvents(ef).length;
  if (!denyWrite.allow) recordRefusal(ef, { ticket: binding.ticket, lane: 's700', reason: 'branch-mode-edit-write', source: 'pre-tool-use' }); // the exact handler gate + call
  if (!allowWrite.allow) recordRefusal(ef, { ticket: binding.ticket, lane: 's700', reason: 'branch-mode-edit-write-SHOULD-NOT', source: 'pre-tool-use' });
  const afterWrites = readEvents(ef).filter((e) => e.type === 'refusal' && e.source === 'pre-tool-use');
  ok(afterWrites.length === 1 && afterWrites[0].reason === 'branch-mode-edit-write', 'H2 recordRefusal emits ONLY on the denied write (allow → no event)', afterWrites.map((e) => e.reason));
  // Bash arm: the gate (branchModeBashMainPathRefusal) lives in claude-runtime (fires in-session); its
  // metric emission is the SAME recordRefusal shape, recorded here so computeReport counts it.
  recordRefusal(ef, { ticket: binding.ticket, lane: 's700', reason: 'branch-mode-bash', source: 'pre-tool-use' });

  // H3 — dispatch flow-mismatch: the handler calls recordRefusal IFF the REAL flowDecision refuses.
  const boardDir = path.join(main, 'docs', 'bugs'); fs.mkdirSync(boardDir, { recursive: true });
  const rec = {
    id: 'FEAT-701', type: 'feature', title: 'legacy-flow ticket', summary: 'x'.repeat(40),
    impact_if_we_wait: 'y'.repeat(40), current_need: 'z'.repeat(40), severity: 'medium', area: 'git',
    reported: '2026-10-15', reported_by: 'user', owner: 'unassigned', work_state: 'open', human_action: 'none',
    updated: '2026-10-15', decision: null, decision_history: [], success_criteria: ['a'], code_refs: [],
    related: [], recurrence_evidence: [], verification: [], verification_class: 'fix', flow: 'legacy',
    body_slots: { Diagnosis: false, Evidence: false, 'Implementation notes': false, 'Verification plan': false, 'Migration and rollback': false, Risks: false, 'Activity log': true },
    source: { archived_path: null, sha256: null, original_title: null, migrated_on: null, migrated_by: null, confirmation: 'test', dropped: [] },
  };
  fs.writeFileSync(path.join(boardDir, 'FEAT-701-legacy.md'), '```orchard-ticket\n' + JSON.stringify(rec, null, 2) + '\n```\n\n# FEAT-701 — legacy\n\n## Activity log\n');
  const policyBranch = normalizeGitWrite({ commit: true, push: true, scope: null, branchMode: { enabled: true, providers: ['claude'], agentLand: true, pilot: true } });
  const mismatch = flowDecision({ boardDir, id: 'FEAT-701', policy: policyBranch, provider: 'claude', isolation: 'direct' });
  ok('refused' in mismatch && mismatch.refused === true, 'H3 real flowDecision REFUSES a claude-direct lane on a legacy-flow ticket', mismatch.reason ? mismatch.reason.slice(0, 60) : mismatch);
  const match = flowDecision({ boardDir, id: 'FEAT-701', policy: policyBranch, provider: 'codex', isolation: 'direct' }); // codex → legacy lane, matches
  ok(!('refused' in match), 'H3 a matching-flow lane is NOT refused (no event)', match);
  const b3 = readEvents(ef).filter((e) => e.reason === 'flow-mismatch').length;
  if ('refused' in mismatch) recordRefusal(ef, { ticket: 'FEAT-701', lane: 'sD', reason: 'flow-mismatch', source: 'dispatch', detail: mismatch.reason });
  if ('refused' in match) recordRefusal(ef, { ticket: 'FEAT-701', lane: 'sD', reason: 'flow-mismatch-SHOULD-NOT', source: 'dispatch' });
  const flowRefs = readEvents(ef).filter((e) => e.reason === 'flow-mismatch');
  ok(flowRefs.length === b3 + 1, 'H3 recordRefusal emits ONLY on the real flow-mismatch refusal', flowRefs.length);

  // H4 — computeReport counts every refusal by reason (the metric wiring end-to-end).
  const rep = computeReport({ events: readEvents(ef) });
  ok(rep.guardEvents.refusalsByReason['branch-mode-push'] === 1
    && rep.guardEvents.refusalsByReason['branch-mode-edit-write'] === 1
    && rep.guardEvents.refusalsByReason['branch-mode-bash'] === 1
    && rep.guardEvents.refusalsByReason['flow-mismatch'] === 1,
    'H4 computeReport counts refusals by reason (push/edit-write/bash/flow-mismatch)', rep.guardEvents.refusalsByReason);
}

/* ══════════════════════════════ PART I — ALARM emission driven by the REAL ref-ledger detection
 *   (board route + turn-end re-hash + the user clear), dedup + triage collapse, and the REAL land CLI. ══════════════════════════════ */
section('I. alarm emission — recordLedgerAlarm over real drift, dedup, triage; + the real land CLI');
{
  const E = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const root = path.join(SCRATCH, 'alarm'); fs.mkdirSync(root, { recursive: true });
  const main = path.join(root, 'main'); fs.mkdirSync(main, { recursive: true });
  git(main, ['init', '-q', '-b', 'main'], E); fs.writeFileSync(path.join(main, 'a'), '1'); git(main, ['add', '-A'], E); git(main, ['commit', '-qm', 'i'], E);
  const journal = path.join(root, 'journal.jsonl'); const ef = path.join(root, 'events.jsonl');
  // baseline, then an unjournalled FOREIGN ref (a hand-made ticket branch the agent must not create).
  appendJournal(journal, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });
  git(main, ['branch', 'ticket/FEAT-702', 'main'], E);
  const det = detectUnjournalledChange(main, { journalPath: journal, opts: { git: GIT } });
  ok(det.alarm === true && det.diff.added.includes('refs/heads/ticket/FEAT-702'), 'I1 real detectUnjournalledChange sees the foreign ref drift', det.diff && det.diff.added);

  // I1 — board/turn-end site: recordLedgerAlarm derives the ticket from the diff + emits (untriaged).
  const a1 = recordLedgerAlarm(ef, { diff: det.diff, snapshot: det.snapshot, fallbackTicket: 'proj-p', source: 'board-detection' });
  ok(a1.emitted === true, 'I1 recordLedgerAlarm emits the detection alarm', a1.emitted);
  const ev1 = readEvents(ef).filter((e) => e.type === 'alarm');
  ok(ev1.length === 1 && ev1[0].ticket === 'FEAT-702' && ev1[0].fingerprint === det.snapshot.hash && ev1[0].triage === null,
    'I1 alarm carries the drift-named ticket + fingerprint, untriaged', ev1[0]);
  ok(deriveAlarmTicket(det.diff) === 'FEAT-702', 'I1 deriveAlarmTicket names the drifted ticket ref', deriveAlarmTicket(det.diff));

  // I2 — dedup: the SAME unchanged drift (board re-poll AND the turn-end site) emits NO new event.
  const a2 = recordLedgerAlarm(ef, { diff: det.diff, snapshot: det.snapshot, fallbackTicket: 'proj-p', source: 'turn-end-rehash' });
  ok(a2.emitted === false && a2.deduped === true && readEvents(ef).filter((e) => e.type === 'alarm').length === 1,
    'I2 dedup: the same unchanged drift is NOT re-emitted (board poll + turn-end)', { emitted: a2.emitted, alarms: readEvents(ef).filter((e) => e.type === 'alarm').length });

  // I3 — the user CLEAR triages it; computeReport COLLAPSES detection + clear into ONE alarm.
  const a3 = recordLedgerAlarm(ef, { diff: det.diff, snapshot: det.snapshot, fallbackTicket: 'proj-p', source: 'user-clear', triage: false });
  ok(a3.emitted === true, 'I3 the user-clear (triaged) ALWAYS writes (resolves the alarm)', a3.emitted);
  const repC = computeReport({ events: readEvents(ef) });
  ok(repC.guardEvents.alarms.total === 1 && repC.guardEvents.alarms.false === 1 && repC.guardEvents.alarms.untriaged === 0,
    'I3 computeReport collapses detection+clear (same fingerprint) into ONE alarm, triaged false', repC.guardEvents.alarms);
  // a TRUE triage trips the §7 stop rule
  const efT = path.join(root, 'events-true.jsonl');
  recordLedgerAlarm(efT, { diff: det.diff, snapshot: det.snapshot, fallbackTicket: 'proj-p', source: 'board-detection' });
  recordLedgerAlarm(efT, { diff: det.diff, snapshot: det.snapshot, fallbackTicket: 'proj-p', source: 'user-clear', triage: true });
  const repT = computeReport({ events: readEvents(efT) });
  ok(repT.guardEvents.alarms.true === 1 && repT.passBar.stopRuleTriggered === true && /alarm/.test(repT.passBar.stopReason),
    'I3 a TRUE-triaged alarm trips the stop rule', repT.passBar.stopReason);

  // I4 — must-FAIL contrast: NO drift → the handler gate (detect.alarm) is false → NOTHING emitted.
  const root2 = path.join(root, 'clean'); fs.mkdirSync(root2, { recursive: true });
  git(root2, ['init', '-q', '-b', 'main'], E); fs.writeFileSync(path.join(root2, 'a'), '1'); git(root2, ['add', '-A'], E); git(root2, ['commit', '-qm', 'i'], E);
  const j2 = path.join(root, 'journal-clean.jsonl'); const ef2 = path.join(root, 'events-clean.jsonl');
  appendJournal(j2, { type: 'baseline', snapshot: refLedgerSnapshot(root2, { git: GIT }) });
  const detClean = detectUnjournalledChange(root2, { journalPath: j2, opts: { git: GIT } });
  ok(detClean.alarm === false, 'I4 no unjournalled drift → detect.alarm is false (the gate)', detClean.alarm);
  // the handler only calls recordLedgerAlarm when alarm is true; mirror that gate:
  if (detClean.alarm) recordLedgerAlarm(ef2, { diff: detClean.diff, snapshot: detClean.snapshot, fallbackTicket: 'proj-p', source: 'board-detection' });
  ok(readEvents(ef2).filter((e) => e.type === 'alarm').length === 0, 'I4 must-FAIL contrast: no alarm event when there is no drift', readEvents(ef2).length);

  // I5 — the REAL ticket-branch.mjs land CLI emits a land-precondition alarm on a ledger-alarm refusal.
  const lroot = path.join(root, 'landcli'); fs.mkdirSync(lroot, { recursive: true });
  const lmain = path.join(lroot, 'main'); fs.mkdirSync(lmain, { recursive: true });
  git(lmain, ['init', '-q', '-b', 'main'], E); fs.writeFileSync(path.join(lmain, 'a'), '1'); git(lmain, ['add', '-A'], E); git(lmain, ['commit', '-qm', 'i'], E);
  const lwt = path.join(lroot, 'wt'); git(lmain, ['worktree', 'add', '-q', '-b', 'ticket/FEAT-900', lwt, 'main'], E);
  fs.writeFileSync(path.join(lwt, 'f'), 'x'); git(lwt, ['add', '-A'], E); git(lwt, ['commit', '-qm', 'feat'], E);
  const ltip = runGit(lmain, ['rev-parse', 'refs/heads/ticket/FEAT-900']).stdout.trim();
  const lboard = path.join(lmain, 'docs', 'bugs'); fs.mkdirSync(lboard, { recursive: true });
  // Standing branch HOLDS bound to the tip, written INLINE into the record (the land CLI reads
  // verification[] via ticketVerifications — no board-tool / INDEX needed to reach the ledger check).
  const lbase = runGit(lmain, ['merge-base', 'refs/heads/main', ltip]).stdout.trim();
  const ltree = runGit(lmain, ['rev-parse', `${ltip}^{tree}`]).stdout.trim();
  const mkRec = (id, verification) => ({
    id, type: 'feature', title: `${id} land cli ticket`, summary: 'x'.repeat(40),
    impact_if_we_wait: 'y'.repeat(40), current_need: 'z'.repeat(40), severity: 'medium', area: 'git',
    reported: '2026-10-15', reported_by: 'user', owner: 'unassigned', work_state: 'open', human_action: 'none',
    updated: '2026-10-15', decision: null, decision_history: [], success_criteria: ['a'], code_refs: [],
    related: [], recurrence_evidence: [], verification, verification_class: 'fix', flow: 'branch',
    body_slots: { Diagnosis: false, Evidence: false, 'Implementation notes': false, 'Verification plan': false, 'Migration and rollback': false, Risks: false, 'Activity log': true },
    source: { archived_path: null, sha256: null, original_title: null, migrated_on: null, migrated_by: null, confirmation: 'test', dropped: [] },
  });
  const holdsEntry = { provider: 'anthropic', model: null, run_id: 'abcd1234ef01', verdict: 'holds', verify_mode: 'branch', branch_tip: ltip, base: lbase, tree: ltree, cases: ['echo ok'], recorded_at: '2026-10-15T10:00:00Z', author: 'dispatch anthropic', recorded_by: 'board-tool', harness: 'scripts/independent-verify.mjs' };
  fs.writeFileSync(path.join(lboard, 'FEAT-900-land.md'), '```orchard-ticket\n' + JSON.stringify(mkRec('FEAT-900', [holdsEntry]), null, 2) + '\n```\n\n# FEAT-900 — land\n\n## Activity log\n');
  const ljournal = path.join(lroot, 'journal.jsonl'); const levents = path.join(lroot, 'events.jsonl');
  appendJournal(ljournal, { type: 'baseline', snapshot: refLedgerSnapshot(lmain, { git: GIT }) });
  git(lmain, ['branch', 'ticket/FEAT-902', 'main'], E); // unjournalled foreign ref → ledger-alarm
  const lr = spawnSync('node', [path.join(ROOT, 'scripts', 'ticket-branch.mjs'), 'land', '--id', 'FEAT-900', '--repo', lmain, '--journal', ljournal, '--events', levents], { cwd: lmain, encoding: 'utf8', env: cleanEnv({ ORCHARD_BOARD_TOOL_ROOT: lmain }) });
  const levs = readEvents(levents);
  ok(levs.some((e) => e.type === 'land' && e.reason === 'ledger-alarm'), 'I5 real land CLI refused with ledger-alarm', { exit: lr.status, land: levs.filter((e) => e.type === 'land').map((e) => e.reason), err: (lr.stderr || '').slice(-200) });
  ok(levs.some((e) => e.type === 'alarm' && e.source === 'land-precondition' && e.ticket === 'FEAT-900'), 'I5 real land CLI emitted a land-precondition alarm', levs.filter((e) => e.type === 'alarm'));

  // I5b — must-FAIL contrast: a ticket with NO HOLDS refuses with 'no-holds' BEFORE the ledger check → NO alarm.
  fs.writeFileSync(path.join(lboard, 'FEAT-901-noholds.md'), '```orchard-ticket\n' + JSON.stringify(mkRec('FEAT-901', []), null, 2) + '\n```\n\n# FEAT-901 — no holds\n\n## Activity log\n');
  const lr2events = path.join(lroot, 'events-noholds.jsonl');
  const lr2 = spawnSync('node', [path.join(ROOT, 'scripts', 'ticket-branch.mjs'), 'land', '--id', 'FEAT-901', '--repo', lmain, '--journal', ljournal, '--events', lr2events], { cwd: lmain, encoding: 'utf8', env: cleanEnv({ ORCHARD_BOARD_TOOL_ROOT: lmain }) });
  const lr2evs = readEvents(lr2events);
  ok(lr2evs.some((e) => e.type === 'land' && e.reason === 'no-holds') && !lr2evs.some((e) => e.type === 'alarm'),
    'I5b must-FAIL contrast: a no-holds refusal emits NO land-precondition alarm', lr2evs.map((e) => `${e.type}:${e.reason || e.source || ''}`));
}

/* ══════════════════════════════ PART J — the verify-overlap emission (independent-verify) + the
 *   eager loadPersistedBindings() boot wiring. ══════════════════════════════ */
section('J. recordVerifyOverlap (independent-verify) + boot loadPersistedBindings wiring');
{
  const E = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const repo = path.join(SCRATCH, 'verifyrepo'); fs.mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-q', '-b', 'main'], E);
  fs.writeFileSync(path.join(repo, 'shared.txt'), 'base\n'); git(repo, ['add', '-A'], E); git(repo, ['commit', '-qm', 'base'], E);
  git(repo, ['branch', 'ticket/FEAT-V1'], E); git(repo, ['branch', 'ticket/FEAT-V2'], E);
  const w1 = path.join(SCRATCH, 'vw1'); git(repo, ['worktree', 'add', '-q', w1, 'ticket/FEAT-V1'], E);
  fs.writeFileSync(path.join(w1, 'shared.txt'), 'v1\n'); fs.writeFileSync(path.join(w1, 'v1.txt'), 'x\n'); git(w1, ['add', '-A'], E); git(w1, ['commit', '-qm', 'v1'], E);
  const w2 = path.join(SCRATCH, 'vw2'); git(repo, ['worktree', 'add', '-q', w2, 'ticket/FEAT-V2'], E);
  fs.writeFileSync(path.join(w2, 'shared.txt'), 'v2\n'); git(w2, ['add', '-A'], E); git(w2, ['commit', '-qm', 'v2'], E);
  const ef = path.join(SCRATCH, 'verify-events.jsonl');
  // J1 — the function independent-verify.mjs calls at a branch verify: collect overlap + emit a `verify` event.
  const r = recordVerifyOverlap(ef, { mainRepo: repo, ticket: 'FEAT-V1', branchTip: runGit(repo, ['rev-parse', 'ticket/FEAT-V1']).stdout.trim(), runGit });
  ok(JSON.stringify(r.overlap) === JSON.stringify(['shared.txt']), 'J1 recordVerifyOverlap computes the real overlap (shared.txt)', r.overlap);
  const ve = readEvents(ef).filter((e) => e.type === 'verify');
  ok(ve.length === 1 && ve[0].ticket === 'FEAT-V1' && ve[0].source === 'independent-verify' && JSON.stringify(ve[0].overlap) === JSON.stringify(['shared.txt']),
    'J1 a `verify` event is emitted with the overlap + source', ve[0]);
  const repV = computeReport({ events: readEvents(ef) });
  ok(repV.untanglingAvoided.overlapVerifies === 1, 'J1 computeReport counts the overlap verify (untangling-avoided signal)', repV.untanglingAvoided.overlapVerifies);

  // J2 — the eager loadPersistedBindings() boot wiring (the function itself is proven in Part D).
  const indexSrc = fs.readFileSync(path.join(ROOT, 'src', 'server', 'index.ts'), 'utf8');
  ok(/loadPersistedBindings\(\)/.test(indexSrc), 'J2 index.ts wires an eager loadPersistedBindings() call at boot', /loadPersistedBindings\(\)/.test(indexSrc));
  const bootSlice = indexSrc.slice(indexSrc.indexOf('reconcileBoot'), indexSrc.indexOf('reconcileBoot') + 2000);
  ok(/loadPersistedBindings\(\)/.test(bootSlice), 'J2 the eager call sits in the boot reconcile block (next to the lane-ledger reconcile)', bootSlice.includes('loadPersistedBindings()'));
}

console.log(`\nFEAT-191 metrics suite: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
