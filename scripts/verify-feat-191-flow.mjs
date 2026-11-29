#!/usr/bin/env node
/**
 * verify-feat-191-flow.mjs — FEAT-191 PHASE 4 persistent suite: per-ticket `flow`
 * ("branch" | "legacy") decided at the first lane and enforced everywhere.
 *
 * Every case is a behavioural CONTRAST (the reproducible must-FAIL, not a moving
 * baseline): the guard refuses on a BRANCH-flow ticket AND the identical scenario
 * on a LEGACY / undecided ticket is allowed — so reverting the guard turns each
 * refusal into a wrongful allow. Pure-logic cases (flowDecision) test both
 * mismatch directions directly against the real decision function the server
 * calls. Git cases run over throwaway scratch repos with the REAL (shim-free)
 * git binary; this checkout is never written. Exit 0 = all PASS.
 *
 * Coverage (charter PROOFS):
 *   A  mismatch refused at dispatch, BOTH directions (codex/container on a branch
 *      ticket; claude-direct on a legacy ticket), with matching-flow contrasts.
 *   B  flow recorded at the first lane and stable afterwards; branchMode off →
 *      everything legacy, nothing recorded, no worktree gate.
 *   C  prepareBranchLane gate (shouldUseBranchMode) fires for a claude DIRECT lane
 *      only; a schema round-trip proves `flow` is an OPTIONAL key (absent = valid).
 *   D  each candidate-store entry point (claim/freeze/freezeMixed/integrate/commit)
 *      refuses a branch ticket; release eligibility excludes a branch ticket.
 *   E  independent-verify mode selection by flow: a branch ticket is never verified
 *      via candidate/mixed; a legacy ticket is never verified in branch mode.
 *   F  the turn-end re-hash kernel (detectUnjournalledChange) raises the alarm on an
 *      unjournalled foreign ref change — the exact gate that refuses a land.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempScratch } from './lib/scratch.mjs';
import { validateTicket, formatTicket, parseTicket } from './lib/ticket-schema.mjs';
import { readTicketFlow, recordTicketFlow, flowDecision, expectedLaneFlow, FlowConflictError } from './lib/ticket-flow.mjs';
import { shouldUseBranchMode, prepareBranchModeLane } from './lib/ticket-branch.mjs';
import { normalizeGitWrite } from './lib/agent-git-policy.mjs';
import * as CS from './lib/candidate-store.mjs';
import { planRelease } from './lib/release.mjs';
import { refLedgerSnapshot, appendJournal, detectUnjournalledChange } from './lib/ref-ledger.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const IV = path.join(HERE, 'independent-verify.mjs');

let pass = 0; let failN = 0; const fails = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS  ${name}${detail ? `  — ${detail}` : ''}`); }
  else { failN++; fails.push(name); console.log(`  FAIL  ${name}${detail ? `  — ${detail}` : ''}`); }
}
function section(s) { console.log(`\n== ${s} ==`); }

const SHIM_DIR = process.env.ORCHARD_GIT_SHIM_DIR || null;
const CLEAN_PATH = (process.env.PATH || '').split(path.delimiter).filter((p) => p && p !== SHIM_DIR).join(path.delimiter);
function cleanEnv(env = {}) { return { ...process.env, ...env, PATH: CLEAN_PATH }; }
const GIT = (() => { const r = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8', env: cleanEnv() }); return (r.stdout || 'git').trim(); })();
const E = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
function git(repo, args, env = {}) { return spawnSync(GIT, ['-C', repo, ...args], { encoding: 'utf8', env: cleanEnv({ ...E, ...env }), timeout: 30000 }); }

const SCRATCH = mkdtempScratch('feat191-flow-');
let caseN = 0;

/** A branch-mode-ON grant policy covering claude. */
const BRANCH_POLICY = normalizeGitWrite({
  mode: 'branch',
  branchMode: { enabled: true, providers: ['claude'], agentLand: true, pilot: true },
});
const OFF_POLICY = normalizeGitWrite(null);

/** Write a VALID record-format ticket (optionally with a flow) into a board dir. */
function makeTicket(boardDir, id, { flow = null } = {}) {
  fs.mkdirSync(boardDir, { recursive: true });
  const rec = {
    id, type: 'feature', title: `fixture ticket ${id} for the flow suite`,
    summary: 'a synthetic fixture exercising the per-ticket flow field end to end',
    impact_if_we_wait: 'none — this is a test fixture only and ships nothing',
    current_need: 'exercise flow enforcement across the readers', severity: 'low', area: 'test',
    reported: '2026-10-15', reported_by: 'agent', owner: 'unassigned', work_state: 'open',
    human_action: 'none', updated: '2026-10-15', decision: null, decision_history: [],
    success_criteria: ['Not recorded'], code_refs: [], related: [], recurrence_evidence: [],
    verification: [], verification_class: 'fix',
    body_slots: { Diagnosis: false, Evidence: false, 'Implementation notes': false, 'Verification plan': false, 'Migration and rollback': false, Risks: false, 'Activity log': true },
    source: { archived_path: null, sha256: null, original_title: null, migrated_on: null, migrated_by: null, confirmation: 'Synthetic fixture authored by verify-feat-191-flow.mjs; no legacy original.', dropped: [] },
  };
  if (flow) rec.flow = flow;
  const v = validateTicket(rec, { file: `${id}-fixture.md` });
  if (!v.ok) throw new Error(`fixture ${id} invalid: ${v.violations.join('; ')}`);
  const file = path.join(boardDir, `${id}-fixture.md`);
  fs.writeFileSync(file, formatTicket(rec, `\n# ${id} — fixture\n\n## Activity log (append-only)\n\n### 2026-10-15 — test\n- filed.\n`));
  return file;
}

/** A fresh git repo (shim-free) on its own scratch root; board at <repo>/docs/bugs. */
function freshRepo() {
  const root = fs.mkdtempSync(path.join(SCRATCH, `c${caseN++}-`));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hello\n');
  git(repo, ['add', '-A']); git(repo, ['commit', '-qm', 'init']);
  return { root, repo, board: path.join(repo, 'docs', 'bugs') };
}

/* ───────────────────────────────────────── A: dispatch mismatch (both directions) */
section('A — mismatch refused at dispatch (flowDecision), both directions');
{
  const { board } = freshRepo();
  makeTicket(board, 'FEAT-401', { flow: 'branch' });
  makeTicket(board, 'FEAT-402', { flow: 'legacy' });

  // Direction 1: a Codex / container lane on a BRANCH ticket is refused; a matching
  // claude+direct lane is NOT.
  const codexOnBranch = flowDecision({ boardDir: board, id: 'FEAT-401', policy: BRANCH_POLICY, provider: 'codex', isolation: 'direct' });
  check('codex lane on a branch ticket is refused', codexOnBranch.refused === true, codexOnBranch.reason?.slice(0, 60));
  const containerOnBranch = flowDecision({ boardDir: board, id: 'FEAT-401', policy: BRANCH_POLICY, provider: 'claude', isolation: 'container' });
  check('container lane on a branch ticket is refused', containerOnBranch.refused === true);
  const claudeOnBranch = flowDecision({ boardDir: board, id: 'FEAT-401', policy: BRANCH_POLICY, provider: 'claude', isolation: 'direct' });
  check('CONTRAST: claude-direct on a branch ticket is NOT refused', !claudeOnBranch.refused && claudeOnBranch.flow === 'branch' && claudeOnBranch.firstLane === false);

  // Direction 2: a claude+direct lane on a LEGACY ticket is refused; a matching
  // codex lane is NOT.
  const claudeOnLegacy = flowDecision({ boardDir: board, id: 'FEAT-402', policy: BRANCH_POLICY, provider: 'claude', isolation: 'direct' });
  check('claude-direct on a legacy ticket is refused', claudeOnLegacy.refused === true, claudeOnLegacy.reason?.slice(0, 60));
  const codexOnLegacy = flowDecision({ boardDir: board, id: 'FEAT-402', policy: BRANCH_POLICY, provider: 'codex', isolation: 'direct' });
  check('CONTRAST: codex on a legacy ticket is NOT refused', !codexOnLegacy.refused && codexOnLegacy.flow === 'legacy');
}

/* ───────────────────────────────────────── B: recorded at first lane; stable; off=legacy */
section('B — flow recorded at the first lane and stable; branchMode off → legacy');
{
  const { board } = freshRepo();
  makeTicket(board, 'FEAT-410'); // undecided

  const first = flowDecision({ boardDir: board, id: 'FEAT-410', policy: BRANCH_POLICY, provider: 'claude', isolation: 'direct' });
  check('first claude-direct lane: firstLane=true, flow=branch', first.firstLane === true && first.flow === 'branch' && first.engaged === true);
  const rec = recordTicketFlow(board, 'FEAT-410', first.flow);
  check('recordTicketFlow writes the decided flow', rec.changed === true && rec.flow === 'branch' && readTicketFlow(board, 'FEAT-410') === 'branch');

  const second = flowDecision({ boardDir: board, id: 'FEAT-410', policy: BRANCH_POLICY, provider: 'claude', isolation: 'direct' });
  check('a later matching lane: firstLane=false, stable flow', second.firstLane === false && second.flow === 'branch' && !second.refused);
  check('recordTicketFlow is idempotent for the same flow', recordTicketFlow(board, 'FEAT-410', 'branch').changed === false);
  let conflict = false;
  try { recordTicketFlow(board, 'FEAT-410', 'legacy'); } catch (e) { conflict = e instanceof FlowConflictError; }
  check('recordTicketFlow refuses a silent switch (FlowConflictError)', conflict);

  // branchMode OFF → not engaged, legacy, nothing recorded.
  const off = flowDecision({ boardDir: board, id: 'FEAT-411', policy: OFF_POLICY, provider: 'claude', isolation: 'direct' });
  check('branchMode off → engaged=false, flow=legacy', off.engaged === false && off.flow === 'legacy' && off.firstLane === false);
  check('branchMode off → nothing recorded on an untouched ticket', readTicketFlow(board, 'FEAT-411') === null);
}

/* ───────────────────────────────────────── C: gate fires for claude-direct only; schema */
section('C — branch gate (prepareBranchLane) fires for claude DIRECT only; flow is OPTIONAL');
{
  const base = { policy: BRANCH_POLICY, ticket: 'FEAT-420' };
  check('gate ON: claude + direct', shouldUseBranchMode({ ...base, provider: 'claude', isolation: 'direct' }) === true);
  check('gate OFF: codex + direct', shouldUseBranchMode({ ...base, provider: 'codex', isolation: 'direct' }) === false);
  check('gate OFF: claude + container', shouldUseBranchMode({ ...base, provider: 'claude', isolation: 'container' }) === false);
  check('gate OFF: branchMode off policy', shouldUseBranchMode({ policy: OFF_POLICY, ticket: 'FEAT-420', provider: 'claude', isolation: 'direct' }) === false);
  check('expectedLaneFlow mirrors the gate', expectedLaneFlow({ ...base, provider: 'claude', isolation: 'direct' }) === 'branch' && expectedLaneFlow({ ...base, provider: 'codex', isolation: 'direct' }) === 'legacy');
  // prepareBranchModeLane returns null (creates NOTHING) when the gate is off.
  check('prepareBranchModeLane: null when gate off (no worktree)', prepareBranchModeLane({ policy: OFF_POLICY, provider: 'claude', isolation: 'direct', ticket: 'FEAT-420', mainRepo: '/nonexistent', skipNpmCi: true }) === null);

  // `flow` is an OPTIONAL schema key: a record WITHOUT it validates; one with a
  // bad value does not; and formatTicket round-trips it only when present.
  const { board } = freshRepo();
  const f = makeTicket(board, 'FEAT-421'); // no flow
  const parsed = parseTicket(fs.readFileSync(f, 'utf8'), { file: 'FEAT-421-fixture.md', mode: 'auto' });
  check('a ticket with NO flow key is valid (optional, not required)', parsed.ok === true && parsed.record.flow === undefined);
  check('formatTicket does not invent a flow key', !/"flow"/.test(fs.readFileSync(f, 'utf8')));
  const bad = parseTicket(fs.readFileSync(f, 'utf8').replace('"verification_class": "fix"', '"verification_class": "fix",\n  "flow": "weird"'), { file: 'FEAT-421-fixture.md', mode: 'auto' });
  check('a bad flow value is rejected by the schema', bad.ok === false);
}

/* ───────────────────────────────────────── D: candidate-store + release refuse branch */
section('D — candidate-store entry points and release refuse a branch-flow ticket');
{
  // claim / freeze / freezeMixed: branch refused, legacy allowed (same repo).
  const { repo, board } = freshRepo();
  makeTicket(board, 'FEAT-430', { flow: 'branch' });
  makeTicket(board, 'FEAT-431', { flow: 'legacy' });
  fs.writeFileSync(path.join(repo, 'f.txt'), 'change\n');

  const claimBranch = (() => { try { CS.claimFiles({ repo, id: 'FEAT-430', files: ['f.txt'] }); return null; } catch (e) { return e; } })();
  check('claimFiles refuses a branch ticket', claimBranch?.code === 'branch-flow', claimBranch?.message?.slice(0, 50));
  const claimLegacy = (() => { try { CS.claimFiles({ repo, id: 'FEAT-431', files: ['f.txt'] }); return null; } catch (e) { return e; } })();
  check('CONTRAST: claimFiles does NOT refuse a legacy ticket for flow', (claimLegacy?.code ?? null) !== 'branch-flow');

  const freezeBranch = (() => { try { CS.freezeCandidate({ repo, id: 'FEAT-430', files: ['f.txt'] }); return null; } catch (e) { return e; } })();
  check('freezeCandidate refuses a branch ticket', freezeBranch?.code === 'branch-flow');
  const mixedBranch = (() => { try { CS.freezeMixed({ repo, id: 'FEAT-430', files: ['f.txt'] }); return null; } catch (e) { return e; } })();
  check('freezeMixed refuses a branch ticket', mixedBranch?.code === 'branch-flow');

  // integrate / commit need an existing candidate: freeze as LEGACY, flip the
  // ticket to branch, then the candidate ops refuse it (a stale candidate from
  // before the ticket became branch-flow must not land).
  const r2 = freshRepo();
  makeTicket(r2.board, 'FEAT-432', { flow: 'legacy' });
  fs.writeFileSync(path.join(r2.repo, 'g.txt'), 'g0\n');
  git(r2.repo, ['add', '-A']); git(r2.repo, ['commit', '-qm', 'setup tracked g.txt + board']);
  CS.claimFiles({ repo: r2.repo, id: 'FEAT-432', files: ['g.txt'] }); // pre-lane bytes = HEAD, so the edit is this ticket's own
  fs.writeFileSync(path.join(r2.repo, 'g.txt'), 'g1\n'); // the ticket's clean diff from HEAD
  let frozen = null;
  try { frozen = CS.freezeCandidate({ repo: r2.repo, id: 'FEAT-432', files: ['g.txt'], checks: [] }); } catch (e) { frozen = e; }
  check('a legacy ticket CAN be frozen (contrast baseline)', frozen && !frozen.code, frozen?.hash ? `hash ${String(frozen.hash).slice(0, 10)}` : String(frozen?.message || frozen).slice(0, 50));
  if (frozen && frozen.hash) {
    recordTicketFlow(r2.board, 'FEAT-432', 'legacy'); // ensure recorded, then switch by hand (user act)
    // Switch the record to branch directly (a user --flow switch).
    const tf = fs.readdirSync(r2.board).find((n) => n.startsWith('FEAT-432-'));
    const p = path.join(r2.board, tf);
    const parsed = parseTicket(fs.readFileSync(p, 'utf8'), { file: tf, mode: 'auto' });
    fs.writeFileSync(p, formatTicket({ ...parsed.record, flow: 'branch' }, parsed.body || '\n'));
    check('ticket is now branch flow', readTicketFlow(r2.board, 'FEAT-432') === 'branch');
    const intg = (async () => { try { await CS.integrateCandidate({ repo: r2.repo, ref: 'FEAT-432' }); return null; } catch (e) { return e; } })();
    const comm = (async () => { try { await CS.commitCandidate({ repo: r2.repo, ref: 'FEAT-432' }); return null; } catch (e) { return e; } })();
    const [ie, ce] = await Promise.all([intg, comm]);
    check('integrateCandidate refuses the now-branch ticket', ie?.code === 'branch-flow', ie?.message?.slice(0, 40));
    check('commitCandidate refuses the now-branch ticket', ce?.code === 'branch-flow', ce?.message?.slice(0, 40));

    // release eligibility excludes the branch ticket with the branch-flow reason.
    const plan = await planRelease({ repo: r2.repo, policy: OFF_POLICY });
    const excluded = (plan.excluded || []).find((r) => r.ticket === 'FEAT-432');
    check('release excludes a branch-flow ticket with the stated reason', !!excluded && excluded.reasons.some((x) => /branch-flow/.test(x)), excluded ? excluded.reasons[0]?.slice(0, 50) : 'not excluded');
    check('release does NOT mark a branch-flow ticket eligible', !(plan.eligible || []).some((r) => r.ticket === 'FEAT-432'));
  }
}

/* ───────────────────────────────────────── E: independent-verify mode by flow */
section('E — independent-verify picks mode from flow (refusals fire early)');
function ivRun(repo, args, timeoutMs = 90000) {
  // --requirement is a required arg checked before the mode block; the flow gate
  // fires in the mode block, so pass a synthetic requirement to reach it.
  const r = spawnSync(process.execPath, [IV, '--repo', repo, '--requirement', 'synthetic flow-gate test', ...args], { encoding: 'utf8', env: cleanEnv(), timeout: timeoutMs });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
{
  const { repo, board } = freshRepo();
  makeTicket(board, 'FEAT-440', { flow: 'branch' });
  makeTicket(board, 'FEAT-441', { flow: 'legacy' });
  git(repo, ['add', '-A']); git(repo, ['commit', '-qm', 'tickets']);
  // A branch ticket with NO ticket branch → refused (nothing to verify), and it is
  // never verified via --mixed.
  const noBranch = ivRun(repo, ['--ticket', 'FEAT-440']);
  check('branch ticket, no branch ref → refused', noBranch.code !== 0 && /BRANCH-flow ticket but refs\/heads\/ticket\/FEAT-440 does not exist/.test(noBranch.out), `exit ${noBranch.code}`);
  const branchMixed = ivRun(repo, ['--ticket', 'FEAT-440', '--mixed']);
  check('branch ticket + --mixed → refused (never mixed-state)', branchMixed.code !== 0 && /BRANCH-flow ticket — it is verified only on its ticket branch/.test(branchMixed.out));
  // A legacy ticket may never be asked for branch mode.
  const legacyBranch = ivRun(repo, ['--ticket', 'FEAT-441', '--branch']);
  check('legacy ticket + --branch → refused (never branch mode)', legacyBranch.code !== 0 && /LEGACY-flow ticket — it is never verified in branch mode/.test(legacyBranch.out));
}

/* ───────────────────────────────────────── F: turn-end re-hash alarm kernel */
section('F — turn-end re-hash raises the alarm on an unjournalled foreign ref (the land gate)');
{
  const { root, repo } = freshRepo();
  const journalPath = path.join(root, 'ticket-branch-journal.jsonl');
  // Baseline journaled.
  appendJournal(journalPath, { type: 'baseline', actor: 'host', snapshot: refLedgerSnapshot(repo, { git: GIT }) });
  const before = detectUnjournalledChange(repo, { journalPath, opts: { git: GIT } });
  check('no drift after a fresh baseline → no alarm', before.alarm === false);

  // A FOREIGN ref write (an out-of-band branch) with no journal entry → alarm, and
  // the foreign-ref filter the land uses is non-empty (land would refuse).
  git(repo, ['update-ref', 'refs/heads/sneaky', 'refs/heads/main']);
  const det = detectUnjournalledChange(repo, { journalPath, opts: { git: GIT } });
  const own = new Set(['refs/heads/ticket/FEAT-450']);
  const foreign = det.diff ? [...det.diff.added, ...det.diff.changed, ...det.diff.removed].filter((r) => !own.has(r)) : [];
  check('an unjournalled foreign ref write → alarm raised', det.alarm === true && foreign.length > 0, foreign.join(','));

  // CONTRAST: journaling the new snapshot clears the alarm (the user-clear / turn-end re-baseline path).
  appendJournal(journalPath, { type: 'host-txn', actor: 'host', snapshot: refLedgerSnapshot(repo, { git: GIT }) });
  const after = detectUnjournalledChange(repo, { journalPath, opts: { git: GIT } });
  check('CONTRAST: re-journaling the snapshot clears the alarm', after.alarm === false);
}

/* ───────────────────────────────────────── G. IV r1 finding 6
 * The verifier (run 01a1415f) executed the PRODUCTION turn-end method body and showed it journaled
 * the drifted snapshot as the new baseline — clearing the alarm with no user action. G1 runs the SAME
 * production code: the body of claude-runtime.ts `#rehashBranchLedgerAtTurnEnd`, extracted from the
 * source and executed with the runtime's own imports in scope (so this test is red on the pre-fix
 * body and green on the fix, with no re-implementation). G2-G5 drive branchTurnEndRehash — the
 * function that body now consists of — directly. */
section('G — IV r1 #6: the production turn-end never re-baselines over a drift (only the user clears it)');
{
  const ledger = await import('./lib/ref-ledger.mjs');
  const metrics = await import('./lib/ticket-branch-metrics.mjs');
  const bte = await import('./lib/branch-turn-end.mjs').catch(() => ({}));
  const { landTicket } = await import('./lib/ticket-land.mjs');
  const mk = (tag) => {
    const root = fs.mkdtempSync(path.join(SCRATCH, `g${tag}-`));
    const main = path.join(root, 'main'); fs.mkdirSync(main, { recursive: true });
    git(main, ['init', '-q', '-b', 'main']); fs.writeFileSync(path.join(main, 'a.txt'), 'a\n'); git(main, ['add', '-A']); git(main, ['commit', '-qm', 'init']);
    const wt = path.join(root, 'wt');
    git(main, ['worktree', 'add', '-q', '-b', 'ticket/FEAT-991', wt, 'main']);
    fs.writeFileSync(path.join(wt, 'f.txt'), 'verified\n'); git(wt, ['add', 'f.txt']); git(wt, ['commit', '-qm', 'feature']);
    const state = path.join(root, 'state'); fs.mkdirSync(state, { recursive: true });
    const journalPath = path.join(state, 'ticket-branch-journal.jsonl');
    const binding = { ticket: 'FEAT-991', worktree: fs.realpathSync(wt), mainWorktree: fs.realpathSync(main) };
    return { root, main, wt, state, journalPath, binding };
  };
  const tip = (repo, ref) => { const r = git(repo, ['rev-parse', ref]); return r.status === 0 ? r.stdout.trim() : null; };

  // G1 — the PRODUCTION method body, extracted from the runtime source and executed.
  const src = fs.readFileSync(path.join(HERE, '..', 'src', 'server', 'runtime', 'claude-runtime.ts'), 'utf8');
  const start = src.indexOf('  #rehashBranchLedgerAtTurnEnd(): void {');
  const end = start >= 0 ? src.indexOf('\n  }\n', start) : -1;
  const body = start >= 0 && end > start ? src.slice(src.indexOf('{', start) + 1, end).replaceAll('this.#branchBinding', '__binding') : null;
  check('G1 precondition: the production turn-end method body was found in claude-runtime.ts', !!body, `start=${start}`);
  {
    const f = mk('1');
    ledger.appendJournal(f.journalPath, { type: 'baseline', snapshot: ledger.refLedgerSnapshot(f.main, { git: GIT }) });
    git(f.main, ['update-ref', 'refs/heads/ticket/FEAT-992', tip(f.main, 'refs/heads/ticket/FEAT-991')]); // the verifier's foreign write
    const before = ledger.detectUnjournalledChange(f.main, { journalPath: f.journalPath, opts: { git: GIT } });
    const saved = process.env.CLAUDE_STATION_TMPDIR; process.env.CLAUDE_STATION_TMPDIR = f.state;
    const savedWarn = console.warn; console.warn = () => {};
    let ran = null;
    try {
      // The runtime's import scope (pre-fix and post-fix names alike); the body itself is plain JS.
      const js = String(body);
      const fn = new Function('__binding', 'path', 'detectUnjournalledChange', 'appendJournal', 'recordLedgerAlarm', 'eventsPath', 'branchTurnEndRehash', 'turnEndLedgerCheck', js);
      fn(f.binding, path, ledger.detectUnjournalledChange, ledger.appendJournal, metrics.recordLedgerAlarm, metrics.eventsPath, bte.branchTurnEndRehash ?? (() => { throw new Error('branchTurnEndRehash missing'); }), ledger.turnEndLedgerCheck);
      fn(f.binding, path, ledger.detectUnjournalledChange, ledger.appendJournal, metrics.recordLedgerAlarm, metrics.eventsPath, bte.branchTurnEndRehash ?? (() => { throw new Error('branchTurnEndRehash missing'); }), ledger.turnEndLedgerCheck);
      ran = 'ok';
    } catch (e) { ran = `threw: ${e && e.message}`; }
    finally { console.warn = savedWarn; if (saved === undefined) delete process.env.CLAUDE_STATION_TMPDIR; else process.env.CLAUDE_STATION_TMPDIR = saved; }
    const after = ledger.detectUnjournalledChange(f.main, { journalPath: f.journalPath, opts: { git: GIT } });
    check('G1 production turn-end (run twice) RETAINS the foreign-drift alarm until the user clears it', ran === 'ok' && before.alarm && after.alarm && after.diff.added.includes('refs/heads/ticket/FEAT-992'), `ran=${ran} before=${before.alarm} after=${after.alarm} added=${JSON.stringify(after.diff && after.diff.added)}`);
    const holds = [{ provider: 'anthropic', run_id: 'r1', verdict: 'holds', verify_mode: 'branch', branch_tip: tip(f.main, 'refs/heads/ticket/FEAT-991'), base: tip(f.main, 'main'), tree: tip(f.main, 'refs/heads/ticket/FEAT-991^{tree}'), cases: [], recorded_at: '2026-10-15T10:00:00Z' }];
    const l = landTicket({ git: GIT, mainRepo: f.main, ticket: 'FEAT-991', scratchRoot: f.state, journalPath: f.journalPath, verifications: holds, rawObjectScan: () => ({ ok: true }), runLandCheck: () => ({ ok: true, results: [] }) });
    check('G1 and land stays REFUSED after those turn ends (ledger-alarm)', !l.ok && l.reason === 'ledger-alarm', `reason=${l.reason}`);
    // G3 — the USER-only clear (index.ts clear-alarm journals the accepted snapshot) is what clears it.
    const idx = fs.readFileSync(path.join(HERE, '..', 'src', 'server', 'index.ts'), 'utf8');
    check('G3 structural: the user-only clear route is the one that journals a full snapshot (requireUserCaller first)', /rest\[1\] === 'clear-alarm'[\s\S]{0,1200}requireUserCaller\([\s\S]{0,1200}appendJournal\(journalPath, \{ type: 'user-cleared-alarm', actor: 'user', snapshot \}\)/.test(idx), '');
    ledger.appendJournal(f.journalPath, { type: 'user-cleared-alarm', actor: 'user', snapshot: ledger.refLedgerSnapshot(f.main, { git: GIT }) });
    check('G3 after the user clear the alarm is gone', !ledger.detectUnjournalledChange(f.main, { journalPath: f.journalPath, opts: { git: GIT } }).alarm, '');
  }
  check('G1 structural: the runtime method is ONE call into branchTurnEndRehash, and the runtime imports no journal writer', /#rehashBranchLedgerAtTurnEnd\(\): void \{[\s\S]{0,600}branchTurnEndRehash\(this\.#branchBinding\);\s*\n  \}/.test(src) && !/import \{[^}]*\bappendJournal\b[^}]*\} from '[^']*ref-ledger\.mjs'/.test(src), '');

  const rehash = typeof bte.branchTurnEndRehash === 'function' ? bte.branchTurnEndRehash : null;
  // G2 — contrast: the session's OWN commits on its ticket branch are its own sanctioned progress; a
  // turn end journals them (an overlay), so they never alarm — and a foreign write after that still does.
  {
    const f = mk('2');
    const env = { CLAUDE_STATION_TMPDIR: f.state };
    const r0 = rehash ? rehash(f.binding, { env, log: () => {} }) : null;
    check('G4 first-ever turn end with no journal writes the initial baseline (trust on first use), no alarm', !!r0 && r0.journaled === 'initial-baseline' && r0.alarm === false, `r0=${JSON.stringify(r0 && { j: r0.journaled, a: r0.alarm })}`);
    fs.writeFileSync(path.join(f.wt, 'g.txt'), 'more\n'); git(f.wt, ['add', 'g.txt']); git(f.wt, ['commit', '-qm', 'own progress']);
    const r1 = rehash ? rehash(f.binding, { env, log: () => {} }) : null;
    const d1 = ledger.detectUnjournalledChange(f.main, { journalPath: f.journalPath, opts: { git: GIT } });
    check('G2 contrast: the session\'s own ticket-branch commit → own-progress overlay, NO alarm (then or after)', !!r1 && r1.alarm === false && r1.journaled === 'own-progress' && !d1.alarm, `r1=${JSON.stringify(r1 && { j: r1.journaled, a: r1.alarm })} after=${d1.alarm}`);
    const j = ledger.readJournal(f.journalPath);
    check('G2 the own-progress record is an OVERLAY of only the own ref (never a full snapshot)', j.length === 2 && !j[1].snapshot && j[1].overlay && Object.keys(j[1].overlay.refs).join(',') === 'refs/heads/ticket/FEAT-991', JSON.stringify(j[1] && j[1].overlay && Object.keys(j[1].overlay.refs)));
    git(f.main, ['update-ref', 'refs/heads/ticket/FEAT-992', 'main']);
    fs.writeFileSync(path.join(f.wt, 'h.txt'), 'and more\n'); git(f.wt, ['add', 'h.txt']); git(f.wt, ['commit', '-qm', 'own progress 2']);
    const r2 = rehash ? rehash(f.binding, { env, log: () => {} }) : null;
    const d2 = ledger.detectUnjournalledChange(f.main, { journalPath: f.journalPath, opts: { git: GIT } });
    check('G2 foreign drift MIXED with own progress: own is journaled, the foreign ref still alarms afterwards', !!r2 && r2.alarm === true && d2.alarm && d2.diff.added.includes('refs/heads/ticket/FEAT-992') && !d2.diff.changed.includes('refs/heads/ticket/FEAT-991'), `added=${JSON.stringify(d2.diff && d2.diff.added)} changed=${JSON.stringify(d2.diff && d2.diff.changed)}`);
    const ev = metrics.readEvents(metrics.eventsPath(f.state));
    check('G5 the turn-end detection emits an alarm metric event (deduped)', ev.filter((e) => e.type === 'alarm').length === 1, `alarms=${ev.filter((e) => e.type === 'alarm').length}`);
    rehash && rehash(f.binding, { env, log: () => {} });
    check('G5 a second turn end over the SAME drift does not double-emit', metrics.readEvents(metrics.eventsPath(f.state)).filter((e) => e.type === 'alarm').length === 1, '');
  }
}

/* ───────────────────────────────────────── summary */
console.log(`\n${failN === 0 ? 'ALL PASS' : 'FAILURES'}: ${pass} passed, ${failN} failed`);
if (failN) { console.log('FAILED:', fails.join(' | ')); process.exit(1); }
