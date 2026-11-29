#!/usr/bin/env node
/**
 * ticket-branch.mjs — FEAT-191 per-ticket branch lifecycle CLI.
 *
 *   node scripts/ticket-branch.mjs create   --id FEAT-123 [--repo <main>] [--skip-npm-ci]
 *   node scripts/ticket-branch.mjs abandon  --id FEAT-123 [--repo <main>]
 *   node scripts/ticket-branch.mjs list-idle [--repo <main>] [--days 7]
 *   node scripts/ticket-branch.mjs land     --id FEAT-123   (Phase 3 / C3 — not built here)
 *
 * The HOST tool. `create` lays down the worktree and prints the binding for the host to record; the
 * live server sets the branch binding + writer claim through src/server/branch-lifecycle.ts (a CLI
 * run from a shell cannot reach the server's in-memory store). `abandon` removes the worktree, deletes
 * the branch, and journals the ref ledger so the detection backstop sees no unaccounted move.
 *
 * `--repo` defaults to this Orchard checkout. Git writes here are HOST context (no ORCHARD_AGENT).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import {
  createOrAttachWorktree, abandonTicketBranch, idleTicketBranches,
  reflinkNodeModules, needsNpmCi, runNpmCi, copyUntrackedLocalFiles, worktreePathFor,
  runGit,
} from './lib/ticket-branch.mjs';
import { landTicket, reconcileLand, worktreeOnBranch } from './lib/ticket-land.mjs';
import { readLedgerJournal, readMainReflog, accountMainReflog } from './lib/ref-ledger.mjs';
import { eventsPath, emitEvent, emitAlarmOnce, readEvents, computeReport } from './lib/ticket-branch-metrics.mjs';
import { ticketVerifications } from './lib/verification-source.mjs';
import { scratchRoot } from './lib/scratch.mjs';

const ORCHARD_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parse(argv) {
  const verb = argv[0] || '';
  const flags = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq >= 0) flags[a.slice(2, eq)] = a.slice(eq + 1);
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) flags[a.slice(2)] = argv[++i];
      else flags[a.slice(2)] = true;
    }
  }
  return { verb, flags };
}

function die(msg, code = 1) { console.error(msg); process.exit(code); }

const { verb, flags } = parse(process.argv.slice(2));
const repo = path.resolve(flags.repo || ORCHARD_ROOT);
const root = scratchRoot();
const JOURNAL = flags.journal ? path.resolve(flags.journal) : path.join(root, 'ticket-branch-journal.jsonl');
const EVENTS = flags.events ? path.resolve(flags.events) : eventsPath(root);
/** Emit a metric event, best-effort (a metrics write must never fail a lifecycle command). */
function event(ev) { try { emitEvent(EVENTS, { lane: flags.lane || null, laneMinutes: Number.isFinite(Number(flags['lane-minutes'])) ? Number(flags['lane-minutes']) : null, ...ev }); } catch { /* metrics best-effort */ } }

/** docs/bugs under the main checkout (ORCHARD_BOARD_TOOL_ROOT wins for a worktree lane). */
function boardDirFor(mainRepo) {
  const base = process.env.ORCHARD_BOARD_TOOL_ROOT || mainRepo;
  return path.join(base, 'docs', 'bugs');
}
/** Read a ticket's markdown (first file named <ID>-*.md) + its title. */
function readTicketFile(boardDir, id) {
  let files = [];
  try { files = fs.readdirSync(boardDir).filter((f) => f === `${id}.md` || f.startsWith(`${id}-`)); } catch { /* */ }
  if (!files.length) return null;
  const markdown = fs.readFileSync(path.join(boardDir, files[0]), 'utf8');
  let title = null;
  const mBlock = markdown.match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (mBlock) try { title = JSON.parse(`"${mBlock[1]}"`); } catch { title = mBlock[1]; }
  if (!title) { const h = markdown.match(/^#\s+(?:[A-Z]+-\d+\s*[—-]\s*)?(.+)$/m); if (h) title = h[1].trim(); }
  return { markdown, title };
}

if (verb === 'create') {
  const id = flags.id;
  if (!id) die('create: --id <TICKET> is required');
  const wk = createOrAttachWorktree({ mainRepo: repo, ticket: id, scratchRoot: root });
  if (!wk.ok) die(`create: ${wk.refusal}`, 2);
  const reflink = reflinkNodeModules(repo, wk.binding.worktree);
  const copied = copyUntrackedLocalFiles(repo, wk.binding.worktree);
  let npmCi = null;
  if (!flags['skip-npm-ci'] && needsNpmCi(repo, wk.binding.worktree)) npmCi = runNpmCi(wk.binding.worktree);
  event({ type: 'create', ticket: id, action: wk.created ? 'created' : 'attached' });
  console.log(JSON.stringify({ ok: true, action: wk.created ? 'created' : 'attached', binding: wk.binding, reflink, copied, npmCi }, null, 2));
  process.exit(0);
} else if (verb === 'abandon') {
  const id = flags.id;
  if (!id) die('abandon: --id <TICKET> is required');
  const journalPath = flags.journal ? path.resolve(flags.journal) : path.join(root, 'ticket-branch-journal.jsonl');
  const r = abandonTicketBranch({ mainRepo: repo, ticket: id, scratchRoot: root, journalPath });
  event({ type: 'abandon', ticket: id, ok: !!r.ok });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 2);
} else if (verb === 'list-idle') {
  const days = flags.days ? Number(flags.days) : 7;
  const rows = idleTicketBranches({ mainRepo: repo, maxIdleDays: days });
  if (!rows.length) { console.log(`no ticket branches idle ≥ ${days} days`); process.exit(0); }
  for (const r of rows) console.log(`${r.ticket.padEnd(14)} idle ${Math.round(r.ageHours / 24)}d (${r.ageHours}h)  ${r.ref}`);
  process.exit(0);
} else if (verb === 'land') {
  const id = flags.id;
  if (!id) die('land: --id <TICKET> is required');
  const boardDir = boardDirFor(repo);
  const tf = readTicketFile(boardDir, id);
  if (!tf) die(`land: no ticket file for ${id} under ${boardDir}`, 2);
  const vers = ticketVerifications(boardDir, { id, markdown: tf.markdown });
  // Reconcile any interrupted land before starting a new one (Plan §2 step 6 recovery).
  const rec = reconcileLand({ mainRepo: repo, journalPath: JOURNAL });
  if (rec.alarms.length) die(`land: an interrupted land needs recovery first — run \`ticket-branch.mjs recover\`:\n${rec.alarms.map((a) => `  ${a.ticket} ${a.squashSha.slice(0, 12)}: ${a.reason}`).join('\n')}`, 2);
  const r = landTicket({
    mainRepo: repo, ticket: id, scratchRoot: root, journalPath: JOURNAL,
    orchardRoot: ORCHARD_ROOT, verifications: vers.entries, title: tf.title,
    reproTest: flags['repro-test'] || null, laneIdle: !flags.busy,
  });
  // Metrics (Plan §6): a land-check event when the landed tree was re-checked, then the land result
  // (reason on failure; squashSha + branch age on success).
  const lc = r.landCheck || (r.ok ? null : null);
  if (lc) event({ type: 'land-check', ticket: id, ok: !!lc.ok, minutes: Number.isFinite(lc.minutes) ? lc.minutes : null });
  let branchAgeMs = null;
  if (r.ok && r.branchTip) {
    const ct = runGit(repo, ['log', '-1', '--format=%ct', r.branchTip]).stdout.trim();
    if (ct) branchAgeMs = Date.now() - Number(ct) * 1000;
  }
  event({ type: 'land', ticket: id, ok: !!r.ok, reason: r.ok ? null : (r.reason || 'tool-error'), squashSha: r.ok ? r.squashSha : undefined, conflict: r.reason === 'conflict' || undefined, conflictPaths: Array.isArray(r.conflict) ? r.conflict : undefined, branchAgeMs: branchAgeMs ?? undefined });
  // FEAT-191 metrics — the land-precondition ALARM detection site: when land refused because the ref
  // ledger has an unjournalled FOREIGN change, record a DEDUPED `alarm` event (untriaged; the user
  // triages it by clearing via /api/ticket-branch/clear-alarm). Best-effort; never affects the land.
  if (!r.ok && r.reason === 'ledger-alarm') {
    try { emitAlarmOnce(EVENTS, { ticket: id, lane: flags.lane || null, fingerprint: r.fingerprint || null, source: 'land-precondition' }); } catch { /* metrics best-effort */ }
  }
  console.log(JSON.stringify(r, null, 2));
  if (r.ok) {
    // Step 8: cleanup via the phase-2 abandon path (removes the worktree + branch, journals the ledger).
    const ab = abandonTicketBranch({ mainRepo: repo, ticket: id, scratchRoot: root, journalPath: JOURNAL });
    console.log(JSON.stringify({ cleanup: ab }, null, 2));
  }
  process.exit(r.ok ? 0 : 2);
} else if (verb === 'sync') {
  // The LANE-side helper: rebase the lane's own worktree onto main, in the worktree (agent context).
  const id = flags.id;
  if (!id) die('sync: --id <TICKET> is required');
  const wt = worktreeOnBranch(repo, id);
  if (!wt) die(`sync: no linked worktree on ticket/${id} — run this from a branch-mode lane`, 2);
  // In a real lane this runs under ORCHARD_AGENT (the hook allows `rebase main`); here it is the host tool.
  const r = runGit(wt, ['rebase', 'main']);
  if (r.status !== 0) {
    const conf = runGit(wt, ['diff', '--name-only', '--diff-filter=U']);
    const paths = conf.stdout.split('\n').filter(Boolean);
    event({ type: 'sync', ticket: id, conflict: true, conflictPaths: paths });
    console.error(`sync: rebase onto main conflicted. Resolve in ${wt}, then \`git rebase --continue\`, re-verify the tip, and land.\nconflict: ${paths.join(', ')}`);
    process.exit(2);
  }
  event({ type: 'sync', ticket: id, conflict: false, conflictPaths: [] });
  console.log(`sync: ${wt} rebased onto main (tip ${runGit(wt, ['rev-parse', '--short', 'HEAD']).stdout.trim()}). Re-verify the tip and land.`);
  process.exit(0);
} else if (verb === 'audit') {
  // Main-integrity audit (review #9): every main reflog move SINCE PILOT START must be a journaled
  // land or an actor=user commit. `--since <sha>` is the recorded pilot-start baseline (moves at/under
  // it are pre-pilot and never escapes).
  const reflog = readMainReflog(repo);
  const journal = readLedgerJournal(JOURNAL, { repo }); // FEAT-191: + the sealed actor=user transactions
  const pilotStart = flags.since ? (runGit(repo, ['rev-parse', '--verify', '--quiet', String(flags.since)]).stdout.trim() || String(flags.since)) : null;
  const a = accountMainReflog({ reflog, journal, pilotStart });
  console.log(JSON.stringify({ accounted: a.accounted, total: reflog.length, clean: a.clean, escapes: a.escapes.map((e) => ({ newOid: e.newOid, message: e.message })) }, null, 2));
  process.exit(a.clean ? 0 : 1);
} else if (verb === 'report') {
  // Plan §6 metrics summary + the §7 pass bar / stop rule, from the host event log (+ reflog/journal
  // for the main-integrity audit). `--since <sha>` is the recorded pilot-start baseline.
  const events = readEvents(EVENTS);
  const reflog = readMainReflog(repo);
  const journal = readLedgerJournal(JOURNAL, { repo }); // FEAT-191: + the sealed actor=user transactions
  const pilotStart = flags.since ? (runGit(repo, ['rev-parse', '--verify', '--quiet', String(flags.since)]).stdout.trim() || String(flags.since)) : null;
  const report = computeReport({ events, reflog, journal, pilotStart });
  if (flags.json) { console.log(JSON.stringify(report, null, 2)); }
  else {
    const pb = report.passBar;
    console.log(`FEAT-191 pilot report — ${events.length} events over ${report.window.weeks} week(s)`);
    console.log(`  tickets landed (own squash commit): ${report.ticketsLanded}`);
    console.log(`  conflicts/week: ${report.conflictsPerWeek.perWeek} (mechanical ${report.conflictsPerWeek.mechanical}, code ${report.conflictsPerWeek.code})`);
    console.log(`  time on conflicts: ${report.timeOnConflicts.laneMinutes} lane-min; sync re-verify rounds: ${report.timeOnConflicts.syncReverifyRounds}; median conflict→land: ${report.timeOnConflicts.medianConflictToLandLaneMinutes}`);
    console.log(`  untangling avoided: ${report.untanglingAvoided.overlapVerifies} overlap verifies (${report.untanglingAvoided.overlapLaneMinutes} lane-min); legacy mixed-state ${report.untanglingAvoided.legacyMixedStateCount}/iso ${report.untanglingAvoided.legacyIsoTreeCount} (${report.untanglingAvoided.legacyLaneMinutes} lane-min); baseline ${report.untanglingAvoided.baseline.pct}% / ${report.untanglingAvoided.baseline.minMonth}–${report.untanglingAvoided.baseline.maxMonth} lane-min/mo`);
    console.log(`  landing failures: ${report.landingFailures.total} (tool-errors ${report.landingFailures.toolErrors}, final-week tool-errors ${report.landingFailures.toolErrorsFinalWeek}) by reason ${JSON.stringify(report.landingFailures.byReason)}`);
    console.log(`  land-check catch rate: ${report.landCheckCatchRate.caught}/${report.landCheckCatchRate.failed} (${report.landCheckCatchRate.minutes} min)`);
    console.log(`  guard events: ${report.guardEvents.refusals} refusals ${JSON.stringify(report.guardEvents.refusalsByReason)}; alarms ${report.guardEvents.alarms.total} (true ${report.guardEvents.alarms.true}, false ${report.guardEvents.alarms.false})`);
    console.log(`  ticket span: p50 ${report.ticketSpan.p50Hours}h / p90 ${report.ticketSpan.p90Hours}h (n=${report.ticketSpan.n}); branch age at land: p50 ${report.branchAgeAtLand.p50Hours}h / p90 ${report.branchAgeAtLand.p90Hours}h`);
    console.log(`  main integrity: ${report.mainIntegrity.clean ? 'CLEAN' : `${report.mainIntegrity.escapes.length} ESCAPE(S)`}; mixed-flow incidents: ${report.mixedFlowIncidents}`);
    console.log(`\n  §7 pass bar: ${pb.passed ? 'PASS' : 'NOT YET'}${pb.stopRuleTriggered ? `  —  STOP RULE TRIGGERED: ${pb.stopReason}` : ''}`);
    for (const c of pb.checks) console.log(`    ${c.ok ? '✓' : '✗'} ${c.name} — observed ${JSON.stringify(c.observed)} (need ${c.required})`);
  }
  process.exit(report.passBar.stopRuleTriggered ? 2 : 0);
} else if (verb === 'recover') {
  const rec = reconcileLand({ mainRepo: repo, journalPath: JOURNAL });
  console.log(JSON.stringify(rec, null, 2));
  if (rec.alarms.length) {
    console.error('recover: some lands need manual review (main is neither the squash nor the pre-publish base, or the checkout did not settle). Inspect the main checkout and the journal.');
    process.exit(2);
  }
  process.exit(0);
} else {
  die(`unknown verb ${JSON.stringify(verb)} — verbs: create | abandon | list-idle | land | sync | audit | report | recover\n  worktree path: ${worktreePathFor('<ID>', root)}`, 1);
}
