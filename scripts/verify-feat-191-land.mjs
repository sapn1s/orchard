#!/usr/bin/env node
/**
 * verify-feat-191-land.mjs — FEAT-191 Phase-3 (C3 + C4) persistent suite: LAND a verified ticket
 * branch onto local main as ONE squash commit, and the branch-verification RECORD it lands on.
 *
 * Every case is a behavioural contrast over throwaway scratch git repos with the REAL (shim-free)
 * git binary: the refusal fires on the triggering condition AND the SAME scenario without it lands
 * (so reverting the guard turns each refusal into a wrongful land — the reproducible must-FAIL, not a
 * moving baseline). The suite makes NO git write to this checkout; heavy checks (full verify suite,
 * raw-object scan) are injected stubs where noted, the real wiring is defaultLandCheck /
 * defaultRawObjectScan (exercised live for the leak-scan over a seeded secret). Exit 0 = all PASS.
 *
 * Coverage (charter PROOFS):
 *   A  record (C4): board-tool verified --branch-tip writes verify_mode:"branch"+tip/base/tree/cases;
 *      entryProblems validates it; independent-verify --branch-tip/--ticket picks the branch tip.
 *   B  land refuses: no HOLDS, HOLDS bound to another tip, red land-check, leak in squash,
 *      dirty overlap (staged/unstaged/untracked), busy lane, ledger alarm (loose+packed), board-state
 *      path in a --no-verify squash.
 *   C  a lost ff-only race restarts and re-checks.
 *   D  an interrupted land reconciles (completed / rolled-back / alarm).
 *   E  a cross-file caller/dependency break, disjoint by file, caught by the land-check.
 *   F  POSITIVE: a successful land adds exactly ONE commit whose tree == the verified/land-checked
 *      tree, the checkout is updated, and unrelated main-tree dirt is preserved.
 *   G  agent land refused when agentLand is false (landAuthz); user always may; release eligibility
 *      ignores a branch HOLDS (reader migration).
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempScratch } from './lib/scratch.mjs';
import {
  landTicket, reconcileLand, standingBranchHolds, landAuthz, preflightMainTree,
  squashMessage, rebaseInThrowaway, worktreeOnBranch, worktreeClean, acquireLandLock,
} from './lib/ticket-land.mjs';
import { refLedgerSnapshot, appendJournal, readJournal, accountMainReflog, readMainReflog, readLedgerJournal, detectUnjournalledChange, classifyLedgerDrift } from './lib/ref-ledger.mjs';
import { entryProblems } from './lib/verification-source.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ORCHARD_ROOT = path.resolve(HERE, '..');
const BOARD_TOOL = path.join(HERE, 'board-tool.mjs');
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
function gitOut(repo, args) { const r = git(repo, args); return r.status === 0 ? r.stdout.trim() : null; }

const SCRATCH = mkdtempScratch('feat191-land-');
let caseN = 0;

/** A fresh main repo + its own scratch root (same fs). */
function freshMain({ withSecretConfig = true } = {}) {
  const root = fs.mkdtempSync(path.join(SCRATCH, `c${caseN++}-`));
  const main = path.join(root, 'main');
  fs.mkdirSync(main, { recursive: true });
  git(main, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(main, 'a.txt'), 'hello\n');
  fs.mkdirSync(path.join(main, 'docs', 'bugs'), { recursive: true });
  fs.writeFileSync(path.join(main, 'docs', 'bugs', 'INDEX.md'), '# Board\n\n## Open\n\n## Done\n\n## Shipped\n');
  // a .leakgate-allow so the real leak gate can run in --push-range mode without config noise
  git(main, ['add', '-A']);
  git(main, ['commit', '-qm', 'init']);
  const sr = path.join(root, 'scratch');
  fs.mkdirSync(sr, { recursive: true });
  return { root, main, sr, journal: path.join(sr, 'ticket-branch-journal.jsonl') };
}

/** Lay a ticket worktree + branch and commit `files` on it. Returns { wt, tip }. */
function branchCommit(main, sr, ticket, files, { noVerify = false, msg = 'wip' } = {}) {
  const wt = path.join(sr, 'worktrees', 'orchard', ticket);
  fs.mkdirSync(path.dirname(wt), { recursive: true });
  const ex = gitOut(main, ['rev-parse', '--verify', '--quiet', `refs/heads/ticket/${ticket}`]);
  if (ex) git(main, ['worktree', 'add', '-q', wt, `ticket/${ticket}`]);
  else git(main, ['worktree', 'add', '-q', '-b', `ticket/${ticket}`, wt, 'main']);
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(wt, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content);
  }
  git(wt, ['add', ...(noVerify ? ['-A'] : Object.keys(files))]);
  git(wt, ['commit', ...(noVerify ? ['--no-verify'] : []), '-qm', msg]);
  const tip = gitOut(main, ['rev-parse', `refs/heads/ticket/${ticket}`]);
  return { wt, tip };
}

/** A realistic branch HOLDS entry list for a tip. */
function holdsFor(main, tip, { cases = [], run = 'abcd1234', verdict = 'holds', tipOverride = null } = {}) {
  const base = gitOut(main, ['merge-base', 'main', tip]);
  const tree = gitOut(main, ['rev-parse', `${tip}^{tree}`]);
  return [{ provider: 'anthropic', model: null, run_id: run, verdict, verify_mode: 'branch', branch_tip: tipOverride || tip, base, tree, cases, recorded_at: '2026-10-15T10:00:00Z', author: 'dispatch anthropic', recorded_by: 'board-tool', harness: 'scripts/independent-verify.mjs' }];
}
/** Advance main directly (host commit) to simulate main moving under a land. */
function moveMain(main, files, { msg = 'main moves' } = {}) {
  for (const [rel, content] of Object.entries(files)) { const p = path.join(main, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }
  git(main, ['add', ...Object.keys(files)]); git(main, ['commit', '-qm', msg]);
  return gitOut(main, ['rev-parse', 'main']);
}
const okStub = () => ({ ok: true, results: [] });
const okScan = () => ({ ok: true, out: '' });
function land(extra) {
  return landTicket({ git: GIT, scratchRoot: extra.sr, orchardRoot: ORCHARD_ROOT, ledgerOpts: { skip: true }, runLandCheck: okStub, rawObjectScan: okScan, ...extra });
}

/* ───────────────────────────── A. the branch-verification record (C4) ───────────────────────────── */
section('A. branch-verification record (C4): board-tool --branch-tip, entryProblems, independent-verify');
{
  // entryProblems accepts a well-formed branch entry and rejects malformed ones.
  const hex = 'a'.repeat(40);
  const good = { provider: 'anthropic', model: null, run_id: 'abcd1234', verdict: 'holds', verify_mode: 'branch', branch_tip: hex, base: hex, tree: hex, cases: ['echo ok'] };
  check('A1 entryProblems accepts a well-formed branch entry', entryProblems(good).length === 0, JSON.stringify(entryProblems(good)));
  check('A2 entryProblems REJECTS a branch entry with no tip (must-FAIL contrast)', entryProblems({ ...good, branch_tip: undefined }).some((p) => /branch_tip/.test(p)));
  check('A3 entryProblems REJECTS a branch entry that also carries a candidate', entryProblems({ ...good, candidate: 'x'.repeat(64) }).some((p) => /candidate/.test(p)));
  check('A4 entryProblems REJECTS a multi-line case', entryProblems({ ...good, cases: ['a\nb'] }).some((p) => /cases/.test(p)));
  check('A5 entryProblems REJECTS an unknown verify_mode', entryProblems({ ...good, verify_mode: 'bogus', branch_tip: undefined, base: undefined, tree: undefined }).some((p) => /verify_mode/.test(p)));

  // board-tool verified --branch-tip over a real scratch board writes the typed entry (end-to-end).
  const { main, sr } = freshMain();
  // build a record-format ticket so board-tool can write verification[]
  const boardDir = path.join(main, 'docs', 'bugs');
  const ticketFile = path.join(boardDir, 'FEAT-191-pilot.md');
  const record = {
    id: 'FEAT-191', type: 'feature', title: 'Pilot per-ticket branches', summary: 'x'.repeat(40),
    impact_if_we_wait: 'y'.repeat(40), current_need: 'z'.repeat(40),
    severity: 'medium', area: 'git', reported: '2026-10-15', reported_by: 'user', owner: 'unassigned',
    work_state: 'open', human_action: 'none', updated: '2026-10-15', decision: null, decision_history: [],
    success_criteria: ['a'], code_refs: [], related: [], recurrence_evidence: [], verification: [],
    verification_class: 'fix', body_slots: { Diagnosis: false, Evidence: false, 'Implementation notes': false, 'Verification plan': false, 'Migration and rollback': false, Risks: false, 'Activity log': true },
    source: { archived_path: null, sha256: null, original_title: null, migrated_on: null, migrated_by: null, confirmation: 'test', dropped: [] },
  };
  fs.writeFileSync(ticketFile, '```orchard-ticket\n' + JSON.stringify(record, null, 2) + '\n```\n\n# FEAT-191 — Pilot\n\n## Activity log (APPEND-ONLY — never edit or delete a prior entry)\n');
  const { tip } = branchCommit(main, sr, 'FEAT-191', { 'b.txt': 'feature\n' });
  const r = spawnSync('node', [BOARD_TOOL, 'verified', '--id', 'FEAT-191', '--provider', 'anthropic', '--run', 'abcd1234ef01', '--verdict', 'HOLDS', '--branch-tip', tip, '--case', 'node b.txt', '--case', 'echo two'], { cwd: main, encoding: 'utf8', env: cleanEnv({ ORCHARD_BOARD_TOOL_ROOT: main }) });
  check('A6 board-tool verified --branch-tip exits 0', r.status === 0, (r.stderr || r.stdout || '').trim().slice(-300));
  const md = fs.readFileSync(ticketFile, 'utf8');
  const block = md.match(/```orchard-ticket\n([\s\S]*?)\n```/);
  const rec = block ? JSON.parse(block[1]) : {};
  const entry = (rec.verification || []).find((e) => e.verify_mode === 'branch');
  check('A7 the written entry is verify_mode:branch with tip/base/tree', !!entry && entry.branch_tip === tip && /^[0-9a-f]{40,64}$/.test(entry.base || '') && /^[0-9a-f]{40,64}$/.test(entry.tree || ''), JSON.stringify(entry));
  check('A8 the two --case commands are persisted in cases[]', !!entry && Array.isArray(entry.cases) && entry.cases.length === 2 && entry.cases[0] === 'node b.txt');
  check('A9 --candidate + --branch-tip is refused (mutually exclusive)', spawnSync('node', [BOARD_TOOL, 'verified', '--id', 'FEAT-191', '--provider', 'anthropic', '--run', 'abcd1234ef01', '--verdict', 'HOLDS', '--branch-tip', tip, '--candidate', 'a'.repeat(64)], { cwd: main, encoding: 'utf8', env: cleanEnv({ ORCHARD_BOARD_TOOL_ROOT: main }) }).status !== 0);

  // independent-verify --branch-tip picks the branch tip and refuses a dirty worktree with "commit first".
  const pp = spawnSync('node', [IV, '--repo', main, '--branch-tip', tip, '--requirement', 'verify the branch', '--print-prompt'], { cwd: main, encoding: 'utf8', env: cleanEnv() });
  check('A10 independent-verify --branch-tip builds the branch-flow room', /BRANCH flow/.test(pp.stderr || '') && pp.status === 0, (pp.stderr || '').split('\n').find((l) => /BRANCH flow/.test(l)) || (pp.stderr || '').slice(-200));
  // dirty the worktree, then --ticket must refuse "commit first"
  fs.writeFileSync(path.join(sr, 'worktrees', 'orchard', 'FEAT-191', 'b.txt'), 'dirty\n');
  const dirty = spawnSync('node', [IV, '--repo', main, '--ticket', 'FEAT-191', '--branch', '--requirement', 'r', '--print-prompt'], { cwd: main, encoding: 'utf8', env: cleanEnv() });
  check('A11 independent-verify --ticket --branch refuses a dirty worktree (commit first)', dirty.status !== 0 && /commit first/.test(dirty.stderr || dirty.stdout || ''), (dirty.stderr || '').slice(-160));
}

/* ───────────────────────────── F. POSITIVE land (do this early; it anchors every refusal contrast) ───────────────────────────── */
section('F. POSITIVE — one squash commit, verified tree, checkout updated, unrelated dirt preserved');
{
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-1', { 'b.txt': 'feature\n' });
  const vers = holdsFor(main, tip, { cases: ['true'] });
  const verifiedTree = vers[0].tree;
  const before = gitOut(main, ['rev-parse', 'main']);
  // unrelated main-tree dirt that the land must preserve
  fs.writeFileSync(path.join(main, 'untracked-dirt.txt'), 'keep me\n');
  fs.writeFileSync(path.join(main, 'a.txt'), 'hello\nlocal edit\n');
  const r = land({ mainRepo: main, ticket: 'FEAT-1', sr, journalPath: journal, verifications: vers, title: 'Pilot' });
  check('F1 land ok', r.ok, r.message || '');
  const log = (gitOut(main, ['log', '--oneline']) || '').split('\n');
  check('F2 exactly ONE new commit on main', log.length === 2, log.join(' | '));
  const landedTree = gitOut(main, ['rev-parse', 'main^{tree}']);
  check('F3 the landed tree equals the verified tree', landedTree === verifiedTree, `${landedTree} vs ${verifiedTree}`);
  check('F4 the checkout is updated (b.txt present on main)', fs.existsSync(path.join(main, 'b.txt')));
  check('F5 the squash parent is the old main (ff-only child)', gitOut(main, ['rev-parse', 'main^']) === before);
  check('F6 unrelated untracked dirt preserved', fs.existsSync(path.join(main, 'untracked-dirt.txt')));
  check('F7 unrelated tracked local edit preserved', fs.readFileSync(path.join(main, 'a.txt'), 'utf8').includes('local edit'));
  const msg = gitOut(main, ['log', '-1', '--format=%B']);
  check('F8 message carries the subject + trailers', /^FEAT-1: Pilot/.test(msg) && /Ticket: FEAT-1/.test(msg) && new RegExp(`Branch-tip: ${tip}`).test(msg) && /Verified-run: abcd1234/.test(msg), (msg || '').slice(0, 120));
  // journal records the accounted land
  const jr = readJournal(journal);
  check('F9 the land is journaled done:true with the squash sha', jr.some((e) => e.type === 'land' && e.done === true && e.squashSha === r.squashSha));
  const acct = accountMainReflog({ reflog: readMainReflog(main), journal: jr, pilotStart: before });
  check('F10 the audit accounts the land move since pilot start (no escape)', acct.clean, JSON.stringify(acct.escapes));
}

/* ───────────────────────────── B. land refusals ───────────────────────────── */
section('B. land refuses (each with the lands-without-it contrast)');
{
  // B1 no HOLDS
  const { main, sr, journal } = freshMain();
  branchCommit(main, sr, 'FEAT-2', { 'b.txt': 'f\n' });
  check('B1 no HOLDS → no-holds', land({ mainRepo: main, ticket: 'FEAT-2', sr, journalPath: journal, verifications: [], title: 'x' }).reason === 'no-holds');
}
{
  // B2 HOLDS bound to another tip
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-3', { 'b.txt': 'f\n' });
  const stale = holdsFor(main, tip, { tipOverride: 'b'.repeat(40) });
  const r = land({ mainRepo: main, ticket: 'FEAT-3', sr, journalPath: journal, verifications: stale, title: 'x' });
  check('B2 HOLDS bound to another tip → stale-holds', r.reason === 'stale-holds', r.message);
  // contrast: correct tip lands
  check('B2c correct-tip HOLDS lands', land({ mainRepo: main, ticket: 'FEAT-3', sr, journalPath: journal, verifications: holdsFor(main, tip), title: 'x' }).ok);
}
{
  // B3 busy lane
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-4', { 'b.txt': 'f\n' });
  check('B3 busy lane → busy-lane', land({ mainRepo: main, ticket: 'FEAT-4', sr, journalPath: journal, verifications: holdsFor(main, tip), title: 'x', laneIdle: false }).reason === 'busy-lane');
  check('B3c idle lane lands', land({ mainRepo: main, ticket: 'FEAT-4', sr, journalPath: journal, verifications: holdsFor(main, tip), title: 'x', laneIdle: true }).ok);
}
{
  // B4 leak in squash (real-ish: the scan stub refuses; contrast: it passes)
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-5', { 'b.txt': 'f\n' });
  const r = land({ mainRepo: main, ticket: 'FEAT-5', sr, journalPath: journal, verifications: holdsFor(main, tip), title: 'x', rawObjectScan: () => ({ ok: false, out: 'LEAK GATE: hit' }) });
  check('B4 a leak in the squash → leak-in-squash', r.reason === 'leak-in-squash', r.message);
  check('B4c main did NOT move (nothing landed)', (gitOut(main, ['log', '--oneline']) || '').split('\n').length === 1);
}
{
  // B5 board-state path committed with --no-verify → refused at land
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-6', { 'docs/bugs/BUG-999-sneak.md': 'sneaky ticket record\n', 'b.txt': 'f\n' }, { noVerify: true });
  const r = land({ mainRepo: main, ticket: 'FEAT-6', sr, journalPath: journal, verifications: holdsFor(main, tip), title: 'x' });
  check('B5 a board-STATE path in the squash → board-state-in-squash', r.reason === 'board-state-in-squash', JSON.stringify(r.paths || r.message));
  // contrast: a board-DOC path (README) is fine
  const { main: m2, sr: s2, journal: j2 } = freshMain();
  const b2 = branchCommit(m2, s2, 'FEAT-6', { 'docs/bugs/README.md': '# docs change\n' });
  check('B5c a board-DOC path (README) lands', land({ mainRepo: m2, ticket: 'FEAT-6', sr: s2, journalPath: j2, verifications: holdsFor(m2, b2.tip), title: 'x' }).ok);
}
{
  // B6 dirty overlap: staged / unstaged / untracked obstruction on a touched path in main.
  // Main does NOT move (base==main → no rebase) so this isolates the step-5 PREFLIGHT from the rebase.
  for (const kind of ['staged', 'unstaged', 'untracked']) {
    const { main, sr, journal } = freshMain();
    if (kind !== 'untracked') { fs.writeFileSync(path.join(main, 'shared.txt'), 'base\n'); git(main, ['add', 'shared.txt']); git(main, ['commit', '-qm', 'main tracks shared']); }
    // branch touches shared.txt (modify for tracked kinds, add for untracked) — no main commit after this
    const { tip } = branchCommit(main, sr, 'FEAT-7', { 'shared.txt': 'from branch\n' });
    const vers = holdsFor(main, tip);
    // now obstruct shared.txt in main's WORKING TREE
    if (kind === 'untracked') fs.writeFileSync(path.join(main, 'shared.txt'), 'untracked obstruction\n');
    else { fs.writeFileSync(path.join(main, 'shared.txt'), kind === 'staged' ? 'staged change\n' : 'unstaged change\n'); if (kind === 'staged') git(main, ['add', 'shared.txt']); }
    const r = land({ mainRepo: main, ticket: 'FEAT-7', sr, journalPath: journal, verifications: vers, title: 'x' });
    check(`B6-${kind} a ${kind} obstruction on a touched path → dirty-overlap`, r.reason === 'dirty-overlap', `${r.reason}: ${r.message || ''}`);
    check(`B6-${kind} main did not move`, (gitOut(main, ['log', '--oneline']) || '').split('\n').length === (kind === 'untracked' ? 1 : 2));
  }
  // clean contrast
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-7', { 'shared.txt': 'from branch\n' });
  check('B6c a clean main checkout lands', land({ mainRepo: main, ticket: 'FEAT-7', sr, journalPath: journal, verifications: holdsFor(main, tip), title: 'x' }).ok);
}
{
  // B7 ledger alarm: an env-scrubbed LOOSE and PACKED ref write is detected → land refused.
  for (const kind of ['loose', 'packed']) {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-8', { 'b.txt': 'f\n' });
    // journal a baseline snapshot (the host would do this at the last transaction)
    appendJournal(journal, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });
    // out-of-band ref write with the env scrubbed (bypasses the hook) — the backstop must catch it
    const sneakSha = gitOut(main, ['rev-parse', 'main']);
    const common = gitOut(main, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    if (kind === 'loose') {
      fs.mkdirSync(path.join(common, 'refs', 'heads'), { recursive: true });
      fs.writeFileSync(path.join(common, 'refs', 'heads', 'sneaky'), sneakSha + '\n');
    } else {
      fs.appendFileSync(path.join(common, 'packed-refs'), `${sneakSha} refs/heads/sneaky-packed\n`);
    }
    const r = landTicket({ git: GIT, mainRepo: main, ticket: 'FEAT-8', scratchRoot: sr, journalPath: journal, orchardRoot: ORCHARD_ROOT, verifications: holdsFor(main, tip), title: 'x', runLandCheck: okStub, rawObjectScan: okScan });
    check(`B7-${kind} an out-of-band ${kind} ref write → ledger-alarm, land refused`, r.reason === 'ledger-alarm', `${r.reason}: ${r.message || ''}`);
  }
  // contrast: with ledgerOpts.skip (no alarm) the same scenario lands
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-8', { 'b.txt': 'f\n' });
  check('B7c with no unjournalled change the land proceeds', land({ mainRepo: main, ticket: 'FEAT-8', sr, journalPath: journal, verifications: holdsFor(main, tip), title: 'x' }).ok);
  // B8 the ticket's OWN commits since the baseline must NOT false-alarm (real ledger path, no skip):
  // journal a baseline at create (tip==main), then the lane commits (tip moves), then land. The only
  // ref diff is ticket/FEAT-8a's own move → expected → lands. A FOREIGN ref added on top → alarm.
  {
    const s = freshMain();
    const wt = path.join(s.sr, 'worktrees', 'orchard', 'FEAT-8a');
    fs.mkdirSync(path.dirname(wt), { recursive: true });
    git(s.main, ['worktree', 'add', '-q', '-b', 'ticket/FEAT-8a', wt, 'main']);
    appendJournal(s.journal, { type: 'create', ticket: 'FEAT-8a', snapshot: refLedgerSnapshot(s.main, { git: GIT }) }); // baseline: tip==main
    fs.writeFileSync(path.join(wt, 'b.txt'), 'the feature\n'); git(wt, ['add', 'b.txt']); git(wt, ['commit', '-qm', 'wip']); // tip moves (legitimate)
    const tip8 = gitOut(s.main, ['rev-parse', 'refs/heads/ticket/FEAT-8a']);
    const r = landTicket({ git: GIT, mainRepo: s.main, ticket: 'FEAT-8a', scratchRoot: s.sr, journalPath: s.journal, orchardRoot: ORCHARD_ROOT, verifications: holdsFor(s.main, tip8), title: 'x', runLandCheck: okStub, rawObjectScan: okScan });
    check('B8 the ticket\'s own commit since the baseline does NOT false-alarm (lands)', r.ok, `${r.reason}: ${r.message || ''}`);
  }
}

/* ───────────────────────────── E. main moved — land-check / fresh-holds / overlap ───────────────────────────── */
section('E. main moved: disjoint land-check (green/red), overlap → fresh HOLDS');
{
  // disjoint files, green land-check → lands with a land_check entry
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-9', { 'feature.js': 'export const f=1;\n' });
  const vers = holdsFor(main, tip, { cases: ['true'] });
  moveMain(main, { 'other.js': 'export const o=2;\n' }); // disjoint from feature.js
  const r = land({ mainRepo: main, ticket: 'FEAT-9', sr, journalPath: journal, verifications: vers, title: 'x', runLandCheck: okStub });
  check('E1 main moved + disjoint + green land-check → lands', r.ok, r.message);
  check('E2 the land records a land_check bound to the combined tree', !!r.landCheck && r.landCheck.ok === true && !!r.landCheck.tree);
  check('E3 both files present on main after land', fs.existsSync(path.join(main, 'feature.js')) && fs.existsSync(path.join(main, 'other.js')));
}
{
  // disjoint files, RED land-check → refused
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-10', { 'feature.js': 'f\n' });
  moveMain(main, { 'other.js': 'o\n' });
  const r = land({ mainRepo: main, ticket: 'FEAT-10', sr, journalPath: journal, verifications: holdsFor(main, tip), title: 'x', runLandCheck: () => ({ ok: false, results: [{ name: 'repro', ok: false, code: 1 }] }) });
  check('E4 a RED land-check → land-check-red, refused', r.reason === 'land-check-red', r.message);
  check('E4c main did not move', (gitOut(main, ['log', '--oneline']) || '').split('\n').length === 2);
}
{
  // CROSS-FILE caller/dependency break, disjoint by file, caught by the land-check (real repro run)
  const { main, sr, journal } = freshMain();
  // api.js (the dependency) is on main BEFORE the branch; the branch adds ONLY caller.js (disjoint).
  moveMain(main, { 'api.js': 'export const api=()=>1;\n' }, { msg: 'main adds api.js' });
  const { tip } = branchCommit(main, sr, 'FEAT-11', { 'caller.js': 'import {api} from "./api.js"; if(api()!==1) { process.exit(3); }\n' });
  // AFTER the branch is cut, main independently rewrites api.js's contract to return 2 (disjoint from caller.js, but caller breaks)
  moveMain(main, { 'api.js': 'export const api=()=>2;\n' });
  const vers = holdsFor(main, tip, { cases: ['node caller.js'] });
  // real land-check that replays cases[] in the rebased worktree (not a stub) — must catch the break
  const r = landTicket({ git: GIT, mainRepo: main, ticket: 'FEAT-11', scratchRoot: sr, journalPath: journal, orchardRoot: ORCHARD_ROOT, verifications: vers, title: 'x', ledgerOpts: { skip: true }, rawObjectScan: okScan, runLandCheck: ({ worktree, cases }) => { for (const c of cases) { const rr = spawnSync('bash', ['-lc', c], { cwd: worktree, encoding: 'utf8' }); if ((rr.status ?? 1) !== 0) return { ok: false, results: [{ name: c, ok: false, code: rr.status }] }; } return { ok: true, results: [] }; } });
  // files are disjoint (caller.js vs api.js) so this reaches the land-check, which replays `node caller.js` on the COMBINED tree (api()===2) and it exits 3 → caught
  check('E5 a disjoint-file semantic break is caught by the land-check replay', r.reason === 'land-check-red', `${r.reason}: ${r.message}`);
}
{
  // main moved AND touched the ticket's files → fresh HOLDS required
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-12', { 'shared.js': 'branch\n' });
  moveMain(main, { 'shared.js': 'main-conflicting\n' }); // overlap → (may conflict or be disjoint-but-same-file)
  const r = land({ mainRepo: main, ticket: 'FEAT-12', sr, journalPath: journal, verifications: holdsFor(main, tip), title: 'x' });
  check('E6 main touched the ticket files → fresh-holds-required or conflict', r.reason === 'fresh-holds-required' || r.reason === 'conflict', `${r.reason}: ${r.message}`);
}

/* ───────────────────────────── C. lost race restarts and re-checks ───────────────────────────── */
section('C. a lost ff-only race restarts from step 2 and re-checks');
{
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-13', { 'b.txt': 'feature\n' });
  const vers = holdsFor(main, tip, { cases: ['true'] });
  let fired = 0;
  const r = landTicket({ git: GIT, mainRepo: main, ticket: 'FEAT-13', scratchRoot: sr, journalPath: journal, orchardRoot: ORCHARD_ROOT, verifications: vers, title: 'x', ledgerOpts: { skip: true }, rawObjectScan: okScan, runLandCheck: okStub,
    _beforePublish: () => { if (fired++ === 0) { moveMain(main, { 'race.txt': 'main raced ahead\n' }); } } });
  check('C1 land ultimately succeeds after the race', r.ok, r.message);
  check('C2 the seam fired at least twice (restarted)', fired >= 2, `fired=${fired}`);
  check('C3 the landed commit sits on top of the raced-ahead main', fs.existsSync(path.join(main, 'race.txt')) && fs.existsSync(path.join(main, 'b.txt')));
  check('C4 exactly ONE land commit above the race commit', gitOut(main, ['log', '-1', '--format=%s']).startsWith('FEAT-13:'));
}

/* ───────────────────────────── D. interrupted land reconciles ───────────────────────────── */
section('D. an interrupted land (killed between steps) reconciles correctly');
{
  // completed: main == squash, checkout clean → mark done
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-14', { 'b.txt': 'f\n' });
  // simulate: build a squash, publish it, but DO NOT write the done entry (killed right after publish)
  const combinedTree = gitOut(main, ['rev-parse', `${tip}^{tree}`]);
  const mainSha = gitOut(main, ['rev-parse', 'main']);
  const squash = gitOut(main, ['commit-tree', combinedTree, '-p', mainSha, '-m', 'FEAT-14: x']);
  appendJournal(journal, { type: 'land', ticket: 'FEAT-14', squashSha: squash, base: mainSha, combinedTree, done: false });
  git(main, ['merge', '--ff-only', squash]);
  const rec = reconcileLand({ mainRepo: main, journalPath: journal, git: GIT });
  check('D1 interrupted-after-publish reconciles to completed', rec.reconciled.some((x) => x.ticket === 'FEAT-14' && x.outcome === 'completed') && rec.alarms.length === 0, JSON.stringify(rec));
  check('D2 the done marker is now journaled', readJournal(journal).some((e) => e.type === 'land' && e.squashSha === squash && e.done === true && e.reconciled));
}
{
  // rolled-back: main == base (never published) → roll the entry back
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-15', { 'b.txt': 'f\n' });
  const mainSha = gitOut(main, ['rev-parse', 'main']);
  const combinedTree = gitOut(main, ['rev-parse', `${tip}^{tree}`]);
  const squash = gitOut(main, ['commit-tree', combinedTree, '-p', mainSha, '-m', 'FEAT-15: x']); // dangling, never merged
  appendJournal(journal, { type: 'land', ticket: 'FEAT-15', squashSha: squash, base: mainSha, combinedTree, done: false });
  const rec = reconcileLand({ mainRepo: main, journalPath: journal, git: GIT });
  check('D3 interrupted-before-publish reconciles to rolled-back', rec.reconciled.some((x) => x.ticket === 'FEAT-15' && x.outcome === 'rolled-back') && rec.alarms.length === 0, JSON.stringify(rec));
  check('D4 a subsequent reconcile sees it settled (no double-handle)', reconcileLand({ mainRepo: main, journalPath: journal, git: GIT }).pending === 0);
}
{
  // alarm: main is neither squash nor base
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-16', { 'b.txt': 'f\n' });
  const mainSha = gitOut(main, ['rev-parse', 'main']);
  const combinedTree = gitOut(main, ['rev-parse', `${tip}^{tree}`]);
  const squash = gitOut(main, ['commit-tree', combinedTree, '-p', mainSha, '-m', 'FEAT-16: x']);
  appendJournal(journal, { type: 'land', ticket: 'FEAT-16', squashSha: squash, base: mainSha, combinedTree, done: false });
  moveMain(main, { 'elsewhere.txt': 'main went somewhere else\n' }); // main now != squash and != base
  const rec = reconcileLand({ mainRepo: main, journalPath: journal, git: GIT });
  check('D5 an unaccountable main → alarm (manual review)', rec.alarms.some((a) => a.ticket === 'FEAT-16') && rec.reconciled.length === 0, JSON.stringify(rec));
}

/* ───────────────────────────── G. authz + reader migration ───────────────────────────── */
section('G. agentLand grant + reader migration');
{
  check('G1 the user may always land', landAuthz({ isUser: true }).ok && landAuthz({ isUser: true, policy: { branchMode: { agentLand: false } } }).ok);
  check('G2 an agent is refused when agentLand is false (must-FAIL contrast)', landAuthz({ isUser: false, policy: { branchMode: { agentLand: false } } }).ok === false);
  check('G3 an agent may land when agentLand is true', landAuthz({ isUser: false, policy: { branchMode: { agentLand: true } } }).ok === true);
  check('G4 no branch-mode grant → agent refused', landAuthz({ isUser: false, policy: null }).ok === false);
}

/* ───────────────────────────── H. IV r1 (run 01a1415f) findings 4, 5, 7, 8 ───────────────────────────── */
section('H. IV r1 #4/#5 — a land retry re-binds the tip to the HOLDS; a superseded pending entry is closed');
{
  // H1 — the verifier's EXACT race: just before the first publish, an UNVERIFIED commit lands on the
  // ticket branch AND main races ahead. Pre-fix the retry re-read the new tip, rebased it and published
  // it (unverified content on main). It must refuse.
  const { main, sr, journal } = freshMain();
  const { wt, tip } = branchCommit(main, sr, 'FEAT-21', { 'b.txt': 'verified\n' });
  const vers = holdsFor(main, tip);
  let fired = 0; let unverified = null;
  const r = landTicket({ git: GIT, mainRepo: main, ticket: 'FEAT-21', scratchRoot: sr, journalPath: journal, orchardRoot: ORCHARD_ROOT, verifications: vers, title: 'x', ledgerOpts: { skip: true }, rawObjectScan: okScan, runLandCheck: okStub,
    _beforePublish: () => { if (fired++ === 0) {
      fs.writeFileSync(path.join(wt, 'unverified.txt'), 'not in the HOLDS\n'); git(wt, ['add', 'unverified.txt']); git(wt, ['commit', '-qm', 'unverified later commit']);
      unverified = gitOut(main, ['rev-parse', 'refs/heads/ticket/FEAT-21']);
      moveMain(main, { 'racer.txt': 'main advanced\n' });
    } } });
  check('H1 a retry whose ticket tip CHANGED is refused (stale-holds), not published', !r.ok && r.reason === 'stale-holds', `ok=${r.ok} reason=${r.reason}`);
  check('H1 the unverified content is NOT on main', !fs.existsSync(path.join(main, 'unverified.txt')) && !gitOut(main, ['log', '--format=%s', 'main']).includes('FEAT-21:'), `unverifiedTip=${String(unverified).slice(0, 8)}`);
  const rec1 = reconcileLand({ mainRepo: main, journalPath: journal, git: GIT });
  check('H2 the refused retry leaves NO interrupted-land alarm (its superseded pending entry was closed)', rec1.alarms.length === 0 && rec1.pending === 0, JSON.stringify(rec1));
}
{
  // H3 — a SUCCESSFUL retry (only main raced; tip unchanged) lands, and reconcile afterwards is clean.
  // Pre-fix the first attempt's pending entry (base = the pre-race main) stayed open → a recovery alarm.
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-22', { 'b.txt': 'feature\n' });
  let fired = 0;
  const r = landTicket({ git: GIT, mainRepo: main, ticket: 'FEAT-22', scratchRoot: sr, journalPath: journal, orchardRoot: ORCHARD_ROOT, verifications: holdsFor(main, tip), title: 'x', ledgerOpts: { skip: true }, rawObjectScan: okScan, runLandCheck: okStub,
    _beforePublish: () => { if (fired++ === 0) moveMain(main, { 'race.txt': 'raced\n' }); } });
  check('H3 contrast: the retry with an UNCHANGED tip lands', r.ok && fired >= 2, `ok=${r.ok} reason=${r.reason} fired=${fired}`);
  const rec = reconcileLand({ mainRepo: main, journalPath: journal, git: GIT });
  check('H3 after a successful retry, reconcile raises NO alarm and has nothing pending', rec.alarms.length === 0 && rec.pending === 0, JSON.stringify(rec));
  const j = readJournal(journal);
  check('H3 the superseded attempt is journaled as a land-rollback (closed, not deleted)', j.some((e) => e.type === 'land-rollback' && /superseded/.test(String(e.reason))) && j.filter((e) => e.type === 'land' && e.done === false).length === 2, `rollbacks=${j.filter((e) => e.type === 'land-rollback').length} pending-writes=${j.filter((e) => e.type === 'land' && e.done === false).length}`);
}

section('H. IV r1 #7 — the land-check runs the suite/repro/cases INSIDE the combined tree, with that tree\'s code');
{
  const { defaultLandCheck } = await import('./lib/ticket-land.mjs');
  const savedTmp = process.env.CLAUDE_STATION_TMPDIR;
  process.env.CLAUDE_STATION_TMPDIR = SCRATCH;
  // A tree with the REAL test-runner, a one-suite manifest, and a sentinel suite that passes iff the
  // tree's own `feature` file says good. Written into `dir`; returns nothing.
  const layTree = (dir, value) => {
    fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
    fs.copyFileSync(path.join(HERE, 'test-runner.mjs'), path.join(dir, 'scripts', 'test-runner.mjs'));
    for (const f of ['scratch.mjs', 'suite-conditions.mjs']) fs.copyFileSync(path.join(HERE, 'lib', f), path.join(dir, 'scripts', 'lib', f));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module', scripts: { 'verify:sentinel': 'node scripts/verify-sentinel.mjs' } }));
    fs.writeFileSync(path.join(dir, 'scripts', 'test-manifest.json'), JSON.stringify({ suites: { 'verify:sentinel': { tier: 'pure', file: 'scripts/verify-sentinel.mjs' } } }));
    fs.writeFileSync(path.join(dir, 'feature'), value);
    fs.writeFileSync(path.join(dir, 'scripts', 'verify-sentinel.mjs'), "import fs from 'node:fs';console.log('SENTINEL CWD='+process.cwd());process.exit(fs.readFileSync('feature','utf8')==='good'?0:9);\n");
  };
  // H4 — the verifier's attack, verbatim shape: host checkout GOOD, combined tree BROKEN.
  const base = fs.mkdtempSync(path.join(SCRATCH, 'lc-'));
  const host = path.join(base, 'host'); const combined = path.join(base, 'combined');
  layTree(host, 'good'); layTree(combined, 'broken');
  const control = spawnSync(process.execPath, [path.join(combined, 'scripts', 'verify-sentinel.mjs')], { cwd: combined, encoding: 'utf8' });
  const red = defaultLandCheck({ worktree: combined, orchardRoot: host });
  check('H4 control: the combined tree\'s sentinel really fails (exit 9)', control.status === 9, `exit=${control.status}`);
  check('H4 the land-check on a BROKEN combined tree is RED although the host checkout is good', red.ok === false && red.results.some((x) => /test-runner/.test(x.name) && !x.ok), JSON.stringify(red.results.map((x) => [x.name, x.ok, x.code])));
  // H5 — and the inverse (host BROKEN, combined GOOD) is green: it tests the combined tree, not the host.
  const base2 = fs.mkdtempSync(path.join(SCRATCH, 'lc-'));
  layTree(path.join(base2, 'host'), 'broken'); layTree(path.join(base2, 'combined'), 'good');
  const green = defaultLandCheck({ worktree: path.join(base2, 'combined'), orchardRoot: path.join(base2, 'host') });
  check('H5 contrast: host BROKEN + combined GOOD → green (the runner that ran was the combined tree\'s)', green.ok === true, JSON.stringify(green.results.map((x) => [x.name, x.ok, x.code])));
  // H6 — repro test and cases[] run in the combined tree with its code.
  const rc = defaultLandCheck({ worktree: combined, orchardRoot: host, reproTest: 'scripts/verify-sentinel.mjs', cases: ['test "$(cat feature)" = good'] });
  check('H6 repro + recorded case replay are RED in the broken combined tree', rc.results.filter((x) => !x.ok).length === 3, JSON.stringify(rc.results.map((x) => [x.name, x.ok])));

  // H7 — END TO END through landTicket with the REAL defaultLandCheck: main moved (disjoint file), the
  // rebased combined tree carries a failing sentinel → land-check-red; the good twin lands. The
  // `orchardRoot` handed in is a HOST tree whose own sentinel PASSES (a pre-fix land-check ran the
  // host's runner and so went green here — the must-FAIL), never this checkout (whose full suite is long).
  const hostGood = path.join(fs.mkdtempSync(path.join(SCRATCH, 'lc-host-')), 'host');
  layTree(hostGood, 'good');
  const e2e = (ticketValue) => {
    const { main, sr, journal } = freshMain();
    layTree(main, 'good'); git(main, ['add', '-A']); git(main, ['commit', '-qm', 'tree with runner + sentinel']);
    const { tip } = branchCommit(main, sr, 'FEAT-23', { feature: ticketValue, 'note.txt': 'ticket work\n' });
    const vers = holdsFor(main, tip);
    moveMain(main, { 'other.txt': 'main moved on a disjoint file\n' });
    return landTicket({ git: GIT, mainRepo: main, ticket: 'FEAT-23', scratchRoot: sr, journalPath: journal, orchardRoot: hostGood, verifications: vers, title: 'x', ledgerOpts: { skip: true }, rawObjectScan: okScan });
  };
  const bad = e2e('broken');
  check('H7 end-to-end: a combined tree whose own suite fails → land-check-red, nothing landed', !bad.ok && bad.reason === 'land-check-red', `reason=${bad.reason} results=${JSON.stringify(bad.landCheck && bad.landCheck.results.map((x) => [x.name, x.ok]))}`);
  const good = e2e('good');
  check('H7 contrast: the same land with a passing combined-tree suite LANDS', good.ok && good.mainMoved && good.landCheck && good.landCheck.ok, `ok=${good.ok} reason=${good.reason}`);
  if (savedTmp === undefined) delete process.env.CLAUDE_STATION_TMPDIR; else process.env.CLAUDE_STATION_TMPDIR = savedTmp;
}

section('H. IV r1 #8 — server-start reconcileLand (structural + behavioural)');
{
  const tl = await import('./lib/ticket-land.mjs');
  const idx = fs.readFileSync(path.join(ORCHARD_ROOT, 'src', 'server', 'index.ts'), 'utf8');
  check('H8 structural: the boot path schedules the land reconcile off the boot path (setImmediate)', /setImmediate\(\(\) => \{ void reconcileBranchLandsAtBoot\(\); \}\)/.test(idx), '');
  const fnAt = idx.indexOf('async function reconcileBranchLandsAtBoot');
  const fnBody = fnAt >= 0 ? idx.slice(fnAt, idx.indexOf('\n}\n', fnAt)) : '';
  check('H8 structural: it calls ticket-land reconcileLandsAtBoot, only for branch-mode projects, inside try/catch', /reconcileLandsAtBoot\(/.test(fnBody) && /branchModeActive\(/.test(fnBody) && /try \{[\s\S]*\} catch/.test(fnBody), `found=${fnAt >= 0}`);
  // Behavioural: the SAME function index.ts calls, over an interrupted-after-publish land + a broken project.
  const { main, sr, journal } = freshMain();
  const { tip } = branchCommit(main, sr, 'FEAT-24', { 'b.txt': 'f\n' });
  const tree = gitOut(main, ['rev-parse', `${tip}^{tree}`]); const mainSha = gitOut(main, ['rev-parse', 'main']);
  const squash = gitOut(main, ['commit-tree', tree, '-p', mainSha, '-m', 'FEAT-24: x']);
  appendJournal(journal, { type: 'land', ticket: 'FEAT-24', squashSha: squash, base: mainSha, combinedTree: tree, done: false });
  git(main, ['merge', '--ff-only', squash]); // killed right after publish
  let out = null; let threw = null;
  try { out = typeof tl.reconcileLandsAtBoot === 'function' ? tl.reconcileLandsAtBoot({ projects: [{ id: 'gone', hostPath: path.join(SCRATCH, 'does-not-exist') }, { id: 'p', hostPath: main }], journalPath: journal, git: GIT }) : null; } catch (e) { threw = e; }
  const pRes = out && out.results.find((x) => x.id === 'p');
  check('H9 behavioural: boot reconcile completes the interrupted land (done journaled) and never throws', !threw && !!pRes && pRes.ok && pRes.reconciled.some((x) => x.outcome === 'completed') && readJournal(journal).some((e) => e.type === 'land' && e.squashSha === squash && e.done === true), `threw=${threw && threw.message} out=${JSON.stringify(out && out.results)}`);
  const gone = out && out.results.find((x) => x.id === 'gone');
  check('H9 a broken project does not stop the others, and raises no alarm about another repo\'s land', !!out && out.results.length === 2 && !!gone && gone.ok === false && !(gone.alarms || []).length, `gone=${JSON.stringify(gone)}`);
}

/* ───────── K. actor=user — a user commit to main never alarms; agent-origin changes always do ───────── */
section('K. actor=user accounting (structural provenance): user commit → no alarm; agent/unknown → alarm');
{
  const RA = await import('./lib/ref-accounting.mjs');
  const { installRefTxHook } = await import('./lib/branch-hooks.mjs');
  const noMarkers = (extra = {}) => { const e = cleanEnv(extra); for (const k of Object.keys(e)) if (k.startsWith('ORCHARD_')) delete e[k]; return { ...e, ...extra }; };
  /** A synthetic /proc tree. chain[0] is the checker; each node: { pid, ppid, exe, cgroup, environ:[names] }. */
  function fakeProc(nodes) {
    const root = fs.mkdtempSync(path.join(SCRATCH, 'proc-'));
    for (const n of nodes) {
      const d = path.join(root, String(n.pid)); fs.mkdirSync(d);
      const rest = ['S', String(n.ppid), ...Array(17).fill('0'), String(1000 + n.pid)];
      fs.writeFileSync(path.join(d, 'stat'), `${n.pid} (${path.basename(n.exe)}) ${rest.join(' ')}\n`);
      fs.writeFileSync(path.join(d, 'cgroup'), `0::${n.cgroup}\n`);
      fs.writeFileSync(path.join(d, 'environ'), (n.environ || ['PATH', 'HOME']).map((k) => `${k}=x`).join('\0') + '\0');
      fs.symlinkSync(n.exe, path.join(d, 'exe'));
    }
    return root;
  }
  const USER_TTY = '/user.slice/user-1000.slice/session-2.scope';
  const userChain = [
    { pid: 300, ppid: 299, exe: '/usr/bin/node', cgroup: USER_TTY },
    { pid: 299, ppid: 200, exe: GIT, cgroup: USER_TTY },
    { pid: 200, ppid: 1, exe: '/usr/bin/bash', cgroup: USER_TTY },
    { pid: 1, ppid: 0, exe: '/usr/lib/systemd/systemd', cgroup: '/init.scope' },
  ];
  const procUser = fakeProc(userChain);
  const procAgentEnv = fakeProc(userChain.map((n) => (n.pid === 200 ? { ...n, environ: ['PATH', 'ORCHARD_SESSION'] } : n)));
  const procAgentScope = fakeProc(userChain.map((n) => (n.pid === 200 ? { ...n, cgroup: '/user.slice/user-1000.slice/user@1000.service/app.slice/claude-station-host-h-x.scope' } : n)));
  const procBroken = fakeProc(userChain.filter((n) => n.pid !== 200));

  const cls = (procRoot) => RA.classifyRefActor({ pid: 300, env: {}, procRoot });
  check('K1 classify: a terminal git with no Orchard ancestry → user', cls(procUser).actor === 'user', cls(procUser).why);
  check('K2 classify: env scrubbed but an ANCESTOR was started with ORCHARD_SESSION → agent', cls(procAgentEnv).actor === 'agent', cls(procAgentEnv).why);
  check('K3 classify: an ancestor in an Orchard session scope (setsid/double-fork survives) → agent', cls(procAgentScope).actor === 'agent', cls(procAgentScope).why);
  check('K4 classify: ancestry unreadable mid-walk → unknown (fails toward alarm)', cls(procBroken).actor === 'unknown', cls(procBroken).why);
  const realScrubbed = RA.classifyRefActor({ env: noMarkers() });
  check('K4b classify (REAL /proc): THIS agent process with every ORCHARD_* env scrubbed → agent, never user', realScrubbed.actor === 'agent', realScrubbed.why);

  /** Scenario: a ticket branch, a journaled baseline, then main moves by `how`. Returns land + detect results. */
  function scenario(tag, how) {
    const s = freshMain();
    const acc = path.join(s.root, 'accounting');
    const { tip } = branchCommit(s.main, s.sr, tag, { 'feat.txt': 'branch work\n' });
    appendJournal(s.journal, { type: 'baseline', snapshot: refLedgerSnapshot(s.main, { git: GIT }) });
    const before = gitOut(s.main, ['rev-parse', 'main']);
    how({ ...s, acc, before });
    const userMain = gitOut(s.main, ['rev-parse', 'main']);
    const accounting = { accountingDir: acc };
    const det = detectUnjournalledChange(s.main, { journalPath: s.journal, opts: { git: GIT }, accounting });
    const foreign = det.diff ? classifyLedgerDrift(det.diff, { ticket: tag }).foreignNames : [];
    const detOff = detectUnjournalledChange(s.main, { journalPath: s.journal, opts: { git: GIT }, accounting: { off: true } });
    const foreignOff = detOff.diff ? classifyLedgerDrift(detOff.diff, { ticket: tag }).foreignNames : [];
    const r = landTicket({ git: GIT, mainRepo: s.main, ticket: tag, scratchRoot: s.sr, journalPath: s.journal, orchardRoot: ORCHARD_ROOT, verifications: holdsFor(s.main, tip), title: 'x', runLandCheck: okStub, rawObjectScan: okScan, ledgerOpts: { accounting } });
    return { ...s, acc, tip, before, userMain, foreign, foreignOff, r };
  }
  /** A user commit made in main's checkout, then recorded the way the committed-state hook records it. */
  const userCommit = (procRoot) => ({ main, acc, before }) => {
    fs.writeFileSync(path.join(main, 'user.txt'), 'the user commits\n');
    git(main, ['add', 'user.txt']); git(main, ['commit', '-qm', 'user: routine commit']);
    const after = gitOut(main, ['rev-parse', 'main']);
    RA.recordRefTransaction({ stdin: `${before} ${after} refs/heads/main\n`, env: {}, cwd: main, commonDir: path.join(main, '.git'), accountingDir: acc, procRoot, git: GIT, pid: 300 });
  };

  // (a) + (c): a user commit to main → no alarm; land still works and rebases cleanly over it.
  const a = scenario('FEAT-31', userCommit(procUser));
  check('K5 (a) must-FAIL contrast: WITHOUT the user accounting the same user commit is a foreign main move (old behaviour)', a.foreignOff.includes('refs/heads/main'), JSON.stringify(a.foreignOff));
  check('K5 (a) WITH structural accounting the user commit to main raises NO alarm', a.foreign.length === 0, JSON.stringify(a.foreign));
  const landed = a.r.ok ? gitOut(a.main, ['rev-parse', 'main']) : null;
  const parents = landed ? gitOut(a.main, ['rev-list', '--parents', '-n', '1', landed]) : '';
  const count = landed ? Number(gitOut(a.main, ['rev-list', '--count', `${a.userMain}..main`])) : -1;
  const hasBoth = landed ? (gitOut(a.main, ['ls-tree', '--name-only', 'main']) || '').split('\n') : [];
  check('K6 (a) land still works after the user commit', a.r.ok === true, `${a.r.reason || 'ok'}: ${a.r.message || ''}`);
  check('K6 (c) landing after the user commit rebases cleanly: exactly ONE squash on top of the user commit, carrying both files', count === 1 && String(parents).split(' ')[1] === a.userMain && hasBoth.includes('user.txt') && hasBoth.includes('feat.txt'), `count=${count} parents=${parents}`);
  const audit = accountMainReflog({ reflog: readMainReflog(a.main, { opts: { git: GIT } }), journal: readLedgerJournal(a.journal, { repo: a.main, opts: { git: GIT }, accounting: { accountingDir: a.acc } }), pilotStart: a.before });
  const auditOff = accountMainReflog({ reflog: readMainReflog(a.main, { opts: { git: GIT } }), journal: readJournal(a.journal), pilotStart: a.before });
  check('K6 audit: the user commit + the land are fully accounted (0 escapes); without accounting the user commit is an escape', audit.clean && !auditOff.clean, `with=${JSON.stringify(audit.escapes)} without=${(auditOff.escapes || []).length}`);

  // (b) agent-origin: the REAL installed hook, run by THIS agent process with ORCHARD_* scrubbed.
  const b = scenario('FEAT-32', ({ main, acc }) => {
    installRefTxHook(main, { accountingDir: acc });
    fs.writeFileSync(path.join(main, 'agent.txt'), 'agent sneaks a main commit\n');
    spawnSync(GIT, ['-C', main, 'add', 'agent.txt'], { env: noMarkers(E), encoding: 'utf8' });
    spawnSync(GIT, ['-C', main, 'commit', '-qm', 'agent: scrubbed env'], { env: noMarkers(E), encoding: 'utf8' });
  });
  let jl = []; try { jl = fs.readFileSync(RA.userJournalPath(b.acc), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { /* */ }
  const mainEntry = jl.find((e) => (e.updates || []).some((u) => u.ref === 'refs/heads/main'));
  check('K7 (b) the real hook journaled the scrubbed-env agent main commit as actor=agent (by ancestry), never user', b.userMain !== b.before && !!mainEntry && mainEntry.actor === 'agent', mainEntry ? `${mainEntry.actor}: ${mainEntry.why}` : `entries=${jl.length}`);
  check('K7 (b) agent-origin main move → alarm and land refused', b.foreign.includes('refs/heads/main') && b.r.reason === 'ledger-alarm', `${b.r.reason}: ${JSON.stringify(b.foreign)}`);
  // (b') agent with the marker set: prevented at the prepared state (the ref never moves).
  {
    const s = freshMain(); const acc = path.join(s.root, 'accounting');
    branchCommit(s.main, s.sr, 'FEAT-35', { 'f.txt': 'x\n' });
    installRefTxHook(s.main, { accountingDir: acc });
    const m0 = gitOut(s.main, ['rev-parse', 'main']);
    fs.writeFileSync(path.join(s.main, 'm.txt'), 'x\n');
    spawnSync(GIT, ['-C', s.main, 'add', 'm.txt'], { env: noMarkers(E), encoding: 'utf8' });
    const c = spawnSync(GIT, ['-C', s.main, 'commit', '-qm', 'agent marked'], { env: noMarkers({ ...E, ORCHARD_AGENT: '1', ORCHARD_TICKET: 'FEAT-35' }), encoding: 'utf8' });
    check('K7b agent with ORCHARD_AGENT set cannot move main at all (prepared-state refusal)', c.status !== 0 && gitOut(s.main, ['rev-parse', 'main']) === m0, `status=${c.status}`);
  }

  // (d) unclassifiable provenance → recorded as unknown → never accounted → alarm.
  const d = scenario('FEAT-33', userCommit(procBroken));
  check('K8 (d) a main move whose provenance is unknown → alarm and land refused', d.foreign.includes('refs/heads/main') && d.r.reason === 'ledger-alarm', `${d.r.reason}: ${JSON.stringify(d.foreign)}`);

  // Forgery: a hand-appended user line (unsealed, or in the host journal) launders nothing.
  const f = scenario('FEAT-34', ({ main, acc, journal, before }) => {
    fs.writeFileSync(path.join(main, 'x.txt'), 'x\n'); git(main, ['add', 'x.txt']); git(main, ['commit', '-qm', 'unaccounted']);
    const after = gitOut(main, ['rev-parse', 'main']);
    RA.ensureAccountingKey(acc);
    const fake = { at: new Date().toISOString(), type: 'ref-transaction', actor: 'user', why: 'forged', repo: fs.realpathSync(path.join(main, '.git')), worktree: main, updates: [{ ref: 'refs/heads/main', old: before, new: after }], overlay: { refs: { 'refs/heads/main': { oid: after, symref: null } }, expect: { 'refs/heads/main': { oid: before, symref: null } }, heads: {}, accountReflog: [] }, sha: after, seal: 'f'.repeat(64) };
    fs.appendFileSync(RA.userJournalPath(acc), JSON.stringify(fake) + '\n');
    appendJournal(journal, { actor: 'user', sha: after });
  });
  check('K9 a forged user entry (bad seal / unsealed host-journal claim) is ignored → alarm', f.foreign.includes('refs/heads/main') && f.r.reason === 'ledger-alarm', `${f.r.reason}: ${JSON.stringify(f.foreign)}`);
}

/* ───────── L. IV r2 adjudicated fixes: duplicate reflog anchor; post-publish drift ───────── */
section('L. IV r2 adjudication — duplicate reflog anchor over-alarms; land never absorbs post-publish drift');
{
  const { diffRefLedger } = await import('./lib/ref-ledger.mjs');
  // L1 — the anchor line (baseline's newest main reflog line) appears TWICE after main went away and came
  // back with an identical line (same oid, timestamp, message). Newest-first: [dupAnchor, away, anchor].
  const anchor = 'aaaa111 bbbb222 t <t@t> 1760000000 +0000\tupdate: m';
  const away = 'bbbb222 cccc333 t <t@t> 1760000000 +0000\tupdate: m';
  const ref = { oid: 'b'.repeat(40), symref: null };
  const before = { refs: { 'refs/heads/main': ref }, heads: {}, reflogTip: 'b', mainReflog: { count: 1, newest: anchor } };
  const after = { refs: { 'refs/heads/main': ref }, heads: {}, reflogTip: 'b', mainReflog: { count: 3, newest: anchor } };
  Object.defineProperty(after, 'reflogEntries', { value: [{ line: anchor, newOid: 'b'.repeat(40) }, { line: away, newOid: 'c'.repeat(40) }, { line: anchor, newOid: 'b'.repeat(40) }], enumerable: false });
  const d = diffRefLedger(before, after);
  check('L1 a duplicated reflog anchor line does not hide an away-and-back main move (over-alarms instead)', d.reflogMoved === true && !d.same && d.reflogNew.length === 2, `reflogNew=${d.reflogNew.length} same=${d.same}`);
  const after1 = { ...after, mainReflog: { count: 1, newest: anchor } };
  Object.defineProperty(after1, 'reflogEntries', { value: [{ line: anchor, newOid: 'b'.repeat(40) }], enumerable: false });
  check('L1 contrast: an unchanged reflog (anchor once) is still quiet', diffRefLedger(before, after1).same === true);

  // L2 — a foreign write moves main AFTER the ff-only publish but before the completion overlay.
  // A real git wrapper (the verifier's mechanism): after a successful `merge --ff-only`, it update-refs main.
  const s = freshMain();
  const { tip } = branchCommit(s.main, s.sr, 'FEAT-41', { 'l2.txt': 'x\n' });
  appendJournal(s.journal, { type: 'baseline', snapshot: refLedgerSnapshot(s.main, { git: GIT }) });
  const foreign = gitOut(s.main, ['commit-tree', `${gitOut(s.main, ['rev-parse', 'main'])}^{tree}`, '-p', 'main', '-m', 'foreign racer']);
  const wrap = path.join(s.root, 'git-wrap.sh');
  fs.writeFileSync(wrap, `#!/bin/bash\n"${GIT}" "$@"; rc=$?\nif [ $rc -eq 0 ] && [[ " $* " == *" merge --ff-only "* ]]; then "${GIT}" -C "${s.main}" update-ref -m racer refs/heads/main ${foreign}; fi\nexit $rc\n`, { mode: 0o755 });
  const r = landTicket({ git: wrap, mainRepo: s.main, ticket: 'FEAT-41', scratchRoot: s.sr, journalPath: s.journal, orchardRoot: ORCHARD_ROOT, verifications: holdsFor(s.main, tip), title: 'x', runLandCheck: okStub, rawObjectScan: okScan });
  const det = detectUnjournalledChange(s.main, { journalPath: s.journal, opts: { git: GIT }, accounting: { off: true } });
  const fn = det.diff ? classifyLedgerDrift(det.diff, { ticket: 'FEAT-41' }).foreignNames : [];
  check('L2 post-publish foreign drift: the land does NOT report success (post-publish-drift)', r.ok === false && r.reason === 'post-publish-drift' && r.mainNow === foreign, `${r.reason || 'ok'} mainNow=${String(r.mainNow).slice(0, 12)} foreign=${foreign.slice(0, 12)}`);
  check('L2 the journal recorded main AS THE SQUASH, so the ledger still alarms on the foreign main value', det.alarm === true && fn.includes('refs/heads/main'), JSON.stringify(fn));
  const ov = readJournal(s.journal).filter((e) => e.type === 'land' && e.done).pop();
  check('L2 the completion overlay holds main = squashSha (never a re-read)', !!ov && ov.overlay.refs['refs/heads/main'].oid === r.squashSha, ov ? `${ov.overlay.refs['refs/heads/main'].oid.slice(0, 12)} vs ${String(r.squashSha).slice(0, 12)}` : 'no overlay');
  // L3 — contrast: the same land without a racer succeeds and leaves no alarm.
  const s3 = freshMain();
  const t3 = branchCommit(s3.main, s3.sr, 'FEAT-42', { 'l3.txt': 'x\n' }).tip;
  appendJournal(s3.journal, { type: 'baseline', snapshot: refLedgerSnapshot(s3.main, { git: GIT }) });
  const r3 = landTicket({ git: GIT, mainRepo: s3.main, ticket: 'FEAT-42', scratchRoot: s3.sr, journalPath: s3.journal, orchardRoot: ORCHARD_ROOT, verifications: holdsFor(s3.main, t3), title: 'x', runLandCheck: okStub, rawObjectScan: okScan });
  const det3 = detectUnjournalledChange(s3.main, { journalPath: s3.journal, opts: { git: GIT }, accounting: { off: true } });
  const fn3 = det3.diff ? classifyLedgerDrift(det3.diff, { ticket: 'FEAT-42' }).foreignNames : [];
  check('L3 contrast: a land with no racer is ok and leaves NO foreign alarm', r3.ok === true && fn3.length === 0, `${r3.reason || 'ok'} foreign=${JSON.stringify(fn3)}`);
  const { LAND_COMPLETED_MESSAGE } = await import('./lib/ticket-land.mjs');
  check('L3 the success message claims exactly the adjudicated scope (publish ok + main == squash at re-read; later moves are the ledger alarm\'s)', r3.message === LAND_COMPLETED_MESSAGE && /main equalled the squash when re-read/.test(r3.message) && /turn-end ledger alarm, not by land/.test(r3.message), r3.message);

  // L4 — IV r3: the RECONCILE completion path. A land interrupted after publish; a foreign write lands
  // between reconcile's checkout check (`git diff --cached --quiet`) and its completion overlay.
  for (const racer of [true, false]) {
    const s4 = freshMain();
    const { tip: t4 } = branchCommit(s4.main, s4.sr, 'FEAT-43', { 'l4.txt': 'x\n' });
    appendJournal(s4.journal, { type: 'baseline', snapshot: refLedgerSnapshot(s4.main, { git: GIT }) });
    const tree4 = gitOut(s4.main, ['rev-parse', `${t4}^{tree}`]); const base4 = gitOut(s4.main, ['rev-parse', 'main']);
    const sq4 = gitOut(s4.main, ['commit-tree', tree4, '-p', base4, '-m', 'FEAT-43: x']);
    appendJournal(s4.journal, { type: 'land', ticket: 'FEAT-43', repo: s4.main, squashSha: sq4, base: base4, combinedTree: tree4, done: false });
    git(s4.main, ['merge', '--ff-only', sq4]); // killed right after publish
    const foreign4 = gitOut(s4.main, ['commit-tree', `${sq4}^{tree}`, '-p', sq4, '-m', 'foreign racer']);
    const wrap4 = path.join(s4.root, 'git-wrap.sh');
    fs.writeFileSync(wrap4, `#!/bin/bash\n"${GIT}" "$@"; rc=$?\nif [ $rc -eq 0 ] && [[ " $* " == *" diff --cached --quiet"* ]] && [ ! -e "${s4.root}/raced" ]; then touch "${s4.root}/raced"; "${GIT}" -C "${s4.main}" update-ref -m racer refs/heads/main ${foreign4}; fi\nexit $rc\n`, { mode: 0o755 });
    const rec = reconcileLand({ mainRepo: s4.main, journalPath: s4.journal, git: racer ? wrap4 : GIT });
    const done = rec.reconciled.some((x) => x.outcome === 'completed');
    if (racer) {
      const raced = fs.existsSync(path.join(s4.root, 'raced'));
      check('L4 reconcile: a foreign main write after the checkout check is NOT reported completed — it is a post-publish-drift alarm', raced && !done && rec.alarms.some((a) => /post-publish-drift/.test(a.reason)), `raced=${raced} reconciled=${JSON.stringify(rec.reconciled)} alarms=${JSON.stringify(rec.alarms.map((a) => a.reason.slice(0, 40)))}`);
    } else {
      check('L4 contrast: the same interrupted land with no racer reconciles as completed, no alarm', done && rec.alarms.length === 0, JSON.stringify(rec));
    }
  }
}

/* ═══════════ M. FEAT-191 r8 (disposition A) — the ref STORAGE walk vs the full 15-item attack list ═══════════
 *
 * The ledger no longer asks git to ENUMERATE refs; it reads the files-backend ref STORAGE under the
 * common dir directly (ref-ledger scanRefStorage). Each attack below is a behavioural contrast over a
 * REAL linked worktree (never a hand-built refs fixture): a PRE-change synthesizer is BLIND (same=true
 * / land ok — the must-FAIL anchor), and the r8 storage snapshot flips same=false and landTicket
 * refuses (ledger-alarm for a captured foreign ref; unverifiable-worktree for unreadable storage).
 *
 * Two synthesizers model the prior rounds' blind spots (NOT anchored to HEAD):
 *   · legacyRefs — the PRE-r5 single main-context for-each-ref (blind to ANY foreign-worktree ref);
 *   · r7Refs     — the r7 enumeration (git worktree list loop + per-checkout `git -C for-each-ref`
 *                  UNION an admin read keyed by the `gitdir` MAPPING). Blind to a GHOST admin dir
 *                  (no/empty/absent gitdir) that `git worktree list` omits — the r7 hole run 3ee27d61
 *                  found BROKEN, which disposition A closes by walking EVERY worktrees/* dir on disk.
 */
section('M. r8 ref-storage walk — the 15-item attack list over REAL worktrees');
{
  const { diffRefLedger } = await import('./lib/ref-ledger.mjs');

  // ── synthesizers (must-FAIL anchors) ──
  function legacyRefs(mainRepo) {               // PRE-r5: one main-context for-each-ref
    const out = gitOut(mainRepo, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)']);
    const refs = {};
    if (out) for (const line of out.split('\n')) { if (!line) continue; const [n, o, s] = line.split('\0'); if (n) refs[n] = { oid: o || null, symref: s || null }; }
    return refs;
  }
  function r7Refs(mainRepo) {                    // r7: worktree-list loop + gitdir-mapped admin read
    const refs = {};
    const commonDir = gitOut(mainRepo, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
    const adminByCheckout = {};
    try { for (const name of fs.readdirSync(path.join(commonDir, 'worktrees'))) { const ad = path.join(commonDir, 'worktrees', name); let gd; try { gd = fs.readFileSync(path.join(ad, 'gitdir'), 'utf8').trim(); } catch { continue; } if (gd) adminByCheckout[path.dirname(gd)] = ad; } } catch { /* */ }
    const out = gitOut(mainRepo, ['worktree', 'list', '--porcelain', '-z']);
    const wts = []; let cur = null;
    if (out) for (const f of out.split('\0')) { if (f.startsWith('worktree ')) { cur = { path: f.slice('worktree '.length) }; wts.push(cur); } }
    for (const { path: wtPath } of (wts.length ? wts : [{ path: mainRepo }])) {
      const o = gitOut(wtPath, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)']);
      if (o != null) for (const line of o.split('\n')) { if (!line) continue; const [n, oid, s] = line.split('\0'); if (!n) continue; refs[/^refs\/(bisect|worktree|rewritten)\//.test(n) ? `worktree:${wtPath}:${n}` : n] = { oid: oid || null, symref: s || null }; }
      const adminDir = adminByCheckout[wtPath] || commonDir;
      for (const ns of ['bisect', 'worktree', 'rewritten']) {
        (function walk(d, pre) { let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const full = path.join(d, e.name); const rn = `${pre}/${e.name}`; if (e.isDirectory()) { walk(full, rn); continue; } let c; try { c = fs.readFileSync(full, 'utf8').trim(); } catch { continue; } if (!c) continue; const key = `worktree:${wtPath}:${rn}`; if (!(key in refs)) { const m = c.match(/^[0-9a-f]{40,64}/); if (c.startsWith('ref:')) refs[key] = { oid: null, symref: c.slice(4).trim() }; else if (m) refs[key] = { oid: m[0], symref: null }; } } })(path.join(adminDir, 'refs', ns), `refs/${ns}`);
      }
    }
    return refs;
  }

  // ── helpers (REAL worktrees + direct admin-dir storage) ──
  const commonDirOf = (main) => gitOut(main, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  function addWorktree(main, wtPath) { fs.mkdirSync(path.dirname(wtPath), { recursive: true }); return git(main, ['worktree', 'add', '-q', '--detach', wtPath, 'main']).status === 0; }
  function adminDirFor(main, wtPath) {            // resolve a live worktree's admin dir via the gitdir map
    const root = path.join(commonDirOf(main), 'worktrees');
    for (const name of fs.readdirSync(root)) { try { if (path.dirname(fs.readFileSync(path.join(root, name, 'gitdir'), 'utf8').trim()) === wtPath) return path.join(root, name); } catch { /* */ } }
    return null;
  }
  function writeAdminRef(adminDir, ref, sha) { const p = path.join(adminDir, ref); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, sha + '\n'); }
  function landNow(main, sr, journal, tip, ticket = 'FEAT-M') { return landTicket({ git: GIT, mainRepo: main, ticket, scratchRoot: sr, journalPath: journal, orchardRoot: ORCHARD_ROOT, verifications: holdsFor(main, tip), title: 'x', runLandCheck: okStub, rawObjectScan: okScan }); }

  /* (1) foreign per-worktree ref (bisect/worktree/rewritten) in a SECOND LIVE linked worktree [r5] */
  for (const priv of ['refs/bisect/bad', 'refs/worktree/myref', 'refs/rewritten/deadbeef']) {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-M', { 'b.txt': 'feature\n' });
    const wt2 = path.join(sr, 'worktrees', 'live');
    check(`(1)[${priv}] a real second LIVE worktree is added`, addWorktree(main, wt2));
    const before = refLedgerSnapshot(main, { git: GIT }); appendJournal(journal, { type: 'baseline', snapshot: before });
    const legacyBefore = legacyRefs(main); const sha = gitOut(main, ['rev-parse', 'main']);
    git(wt2, ['update-ref', priv, sha]);                                   // env-scrubbed foreign write
    const adminDir = adminDirFor(main, wt2); const key = `worktree:${adminDir}:${priv}`;
    const after = refLedgerSnapshot(main, { git: GIT });
    check(`(1)[${priv}] PRE-r5 main-only for-each-ref is BLIND (same=true — must-FAIL)`, diffRefLedger({ refs: legacyBefore }, { refs: legacyRefs(main) }).same === true);
    check(`(1)[${priv}] storage walk CAPTURES it under the admin-dir key (same=false)`, diffRefLedger(before, after).same === false && after.refs[key] != null, JSON.stringify(Object.keys(after.refs).filter((k) => k.includes('live'))));
    check(`(1)[${priv}] land refuses ledger-alarm`, landNow(main, sr, journal, tip).reason === 'ledger-alarm');
  }

  /* (2) same in a BROKEN checkout: moved/prunable, chmod-000 checkout, newline-path, locked-and-gone [r6×4].
   *     r8 reads the admin dir directly (the checkout being broken is irrelevant), so the ref is CAPTURED
   *     and land refuses ledger-alarm — NO prune required (strictly better than r7's prune-or-no-land). */
  function r6Refs(main) {                          // r6: skip prunable/missing worktrees (fail-OPEN) — blind anchor
    const refs = {}; const out = gitOut(main, ['worktree', 'list', '--porcelain']); const wts = []; let cur = null;
    if (out) for (const line of out.split('\n')) { if (line.startsWith('worktree ')) { cur = { path: line.slice(9), prunable: false }; wts.push(cur); } else if (cur && (line === 'prunable' || line.startsWith('prunable '))) cur.prunable = true; }
    for (const { path: wtPath, prunable } of (wts.length ? wts : [{ path: main, prunable: false }])) {
      if (prunable) continue; try { if (!fs.statSync(wtPath).isDirectory()) continue; } catch { continue; }
      const o = gitOut(wtPath, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)']); if (!o) continue;
      for (const line of o.split('\n')) { if (!line) continue; const [n, oid, s] = line.split('\0'); if (!n) continue; refs[/^refs\/(bisect|worktree|rewritten)\//.test(n) ? `worktree:${wtPath}:${n}` : n] = { oid: oid || null, symref: s || null }; }
    }
    return refs;
  }
  function brokenCheckout(label, breakIt, { priv = 'refs/bisect/bad', wtName = 'brk' } = {}) {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-M', { 'b.txt': 'feature\n' });
    const wt2 = path.join(sr, 'worktrees', wtName);
    check(`(2)[${label}] a real worktree is added`, addWorktree(main, wt2));
    const adminDir = adminDirFor(main, wt2); const key = `worktree:${adminDir}:${priv}`;
    const before = refLedgerSnapshot(main, { git: GIT }); appendJournal(journal, { type: 'baseline', snapshot: before });
    const r6Before = r6Refs(main); const sha = gitOut(main, ['rev-parse', 'main']);
    writeAdminRef(adminDir, priv, sha);                                    // foreign write into the admin dir
    breakIt({ main, wt2 });                                                 // then break the checkout
    const after = refLedgerSnapshot(main, { git: GIT });
    check(`(2)[${label}] r6 skip-broken is BLIND (same=true — must-FAIL)`, diffRefLedger({ refs: r6Before }, { refs: r6Refs(main) }).same === true);
    check(`(2)[${label}] storage walk CAPTURES the admin-dir ref despite the broken checkout`, after.refs[key] != null, JSON.stringify(Object.keys(after.refs).filter((k) => k.includes(wtName.replace(/\n.*/, '')))));
    check(`(2)[${label}] land refuses ledger-alarm (no prune needed)`, landNow(main, sr, journal, tip).reason === 'ledger-alarm');
    if (label === 'chmod000') fs.chmodSync(wt2, 0o755);
  }
  brokenCheckout('moved-mv', ({ wt2 }) => fs.renameSync(wt2, wt2 + '-moved'));
  brokenCheckout('chmod000', ({ wt2 }) => fs.chmodSync(wt2, 0o000));
  brokenCheckout('newline-path', () => {}, { wtName: 'nl\nX' });           // healthy; `-z` parses the path
  brokenCheckout('locked-gone', ({ main, wt2 }) => { git(main, ['worktree', 'lock', wt2]); fs.rmSync(wt2, { recursive: true, force: true }); }, { priv: 'refs/worktree/x' });

  /* (3)-(6) GHOST admin dirs — the r7 holes disposition A closes. r7Refs is BLIND (git omits them and the
   *         gitdir map skips them); the storage walk reads every worktrees/* dir, so the ref is captured. */
  function ghostCase(label, makeGhost, { priv = 'refs/bisect/bad', postBaseline = false } = {}) {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-M', { 'b.txt': 'feature\n' });
    const common = commonDirOf(main); const sha = gitOut(main, ['rev-parse', 'main']);
    const r7Before = r7Refs(main);
    // (6) orphan-post: journal the baseline BEFORE the ghost exists, so the ghost ref is ADDED drift.
    if (postBaseline) appendJournal(journal, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });
    const ghostAdmin = makeGhost({ main, common, sha });                   // returns the ghost admin dir
    writeAdminRef(ghostAdmin, priv, sha);
    const key = `worktree:${ghostAdmin}:${priv}`;
    // for the non-post cases the baseline is the r7-blind view (the ghost ref is simply never enumerated);
    // either way the pre-change r7 enumeration never reads the ghost admin dir.
    if (!postBaseline) appendJournal(journal, { type: 'baseline', snapshot: { refs: r7Before, heads: {}, reflogTip: gitOut(main, ['rev-parse', 'main']), mainReflog: { count: 0, newest: null } } });
    const after = refLedgerSnapshot(main, { git: GIT });
    check(`(${label}) r7 enumeration is BLIND to the ghost admin dir (must-FAIL)`, r7Refs(main)[key] == null && diffRefLedger({ refs: r7Before }, { refs: r7Refs(main) }).same === true);
    check(`(${label}) storage walk CAPTURES the ghost admin-dir ref`, after.refs[key] != null, JSON.stringify(Object.keys(after.refs).filter((k) => k.includes('ghost'))));
    check(`(${label}) land refuses (ledger-alarm)`, landNow(main, sr, journal, tip).reason === 'ledger-alarm');
    return { main, common };
  }
  // (3) ghost with NO gitdir file
  ghostCase('3 ghost no-gitdir', ({ common }) => { const a = path.join(common, 'worktrees', 'ghostNo'); fs.mkdirSync(a, { recursive: true }); fs.writeFileSync(path.join(a, 'HEAD'), 'ref: refs/heads/main\n'); return a; });
  // (4) ghost with an EMPTY gitdir
  ghostCase('4 ghost empty-gitdir', ({ common }) => { const a = path.join(common, 'worktrees', 'ghostEmpty'); fs.mkdirSync(a, { recursive: true }); fs.writeFileSync(path.join(a, 'gitdir'), '\n'); fs.writeFileSync(path.join(a, 'HEAD'), 'ref: refs/heads/main\n'); return a; });
  // (5) a REAL worktree whose gitdir file is DELETED
  ghostCase('5 real wt gitdir-deleted', ({ main, common }) => { const wt = path.join(path.dirname(main), 'wt-del'); git(main, ['worktree', 'add', '-q', '--detach', wt, 'main']); const admin = (() => { const root = path.join(common, 'worktrees'); for (const n of fs.readdirSync(root)) { try { if (path.dirname(fs.readFileSync(path.join(root, n, 'gitdir'), 'utf8').trim()) === wt) return path.join(root, n); } catch { /* */ } } return null; })(); fs.rmSync(path.join(admin, 'gitdir'), { force: true }); return admin; });
  // (6) ghost admin dir created AFTER the journaled baseline (orphan-post)
  ghostCase('6 ghost post-baseline', ({ common }) => { const a = path.join(common, 'worktrees', 'ghostPost'); fs.mkdirSync(a, { recursive: true }); fs.writeFileSync(path.join(a, 'HEAD'), 'ref: refs/heads/main\n'); return a; }, { postBaseline: true });

  /* (7) a SYMLINK anywhere in a ref-storage path → REFUSE unverifiable (never followed) */
  for (const where of ['refs-dir', 'packed-refs', 'admin-dir']) {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-M', { 'b.txt': 'feature\n' });
    const common = commonDirOf(main);
    if (where === 'refs-dir') { const wt2 = path.join(sr, 'worktrees', 'symwt'); addWorktree(main, wt2); const admin = adminDirFor(main, wt2); const refsDir = path.join(admin, 'refs'); fs.rmSync(refsDir, { recursive: true, force: true }); fs.symlinkSync(path.join(common, 'refs'), refsDir); }
    else if (where === 'packed-refs') { git(main, ['pack-refs', '--all']); const pr = path.join(common, 'packed-refs'); const real = pr + '.real'; fs.renameSync(pr, real); fs.symlinkSync(real, pr); }
    else { const wt2 = path.join(sr, 'worktrees', 'symadmin'); addWorktree(main, wt2); const admin = adminDirFor(main, wt2); const moved = admin + '.real'; fs.renameSync(admin, moved); fs.symlinkSync(moved, admin); }
    appendJournal(journal, { type: 'baseline', snapshot: { refs: {}, heads: {}, reflogTip: null, mainReflog: { count: 0, newest: null } } });
    const snap = refLedgerSnapshot(main, { git: GIT });
    check(`(7)[${where}] storage walk reports a symlink unverifiable`, (snap.unverifiable || []).some((u) => u.reason === 'symlink'), JSON.stringify(snap.unverifiable));
    check(`(7)[${where}] land refuses unverifiable-worktree (symlink not followed)`, landNow(main, sr, journal, tip).reason === 'unverifiable-worktree');
  }

  /* (8) packing refs is NOT a false diff; a NEW packed ref IS detected */
  {
    const { main, sr } = freshMain(); branchCommit(main, sr, 'FEAT-Np', { 'b.txt': 'f\n' });
    git(main, ['tag', 'v-loose', 'main']);
    const before = refLedgerSnapshot(main, { git: GIT }); git(main, ['pack-refs', '--all']); const after = refLedgerSnapshot(main, { git: GIT });
    check('(8) packing loose→packed is NOT a diff (storage reads both)', diffRefLedger(before, after).same === true && after.refs['refs/tags/v-loose'] != null, JSON.stringify(diffRefLedger(before, after).changed));
    const common = commonDirOf(main); fs.appendFileSync(path.join(common, 'packed-refs'), `${gitOut(main, ['rev-parse', 'main'])} refs/heads/sneaky-packed\n`);
    const after2 = refLedgerSnapshot(main, { git: GIT });
    check('(8) a NEW packed ref appended out-of-band IS detected (added)', diffRefLedger(after, after2).added.includes('refs/heads/sneaky-packed'));
  }

  /* (9) reftable format → REFUSE unverifiable (documented residual); also a bare reftable/ dir / config */
  {
    const root = fs.mkdtempSync(path.join(SCRATCH, 'c-rt-')); const main = path.join(root, 'main'); fs.mkdirSync(main, { recursive: true });
    const init = git(main, ['init', '-q', '-b', 'main', '--ref-format=reftable']);
    if (init.status === 0 && gitOut(main, ['rev-parse', '--show-ref-format']) === 'reftable') {
      fs.writeFileSync(path.join(main, 'a.txt'), 'x\n'); git(main, ['add', '-A']); git(main, ['commit', '-qm', 'init']);
      const sr = path.join(root, 'scratch'); fs.mkdirSync(sr, { recursive: true }); const journal = path.join(sr, 'j.jsonl');
      const snap = refLedgerSnapshot(main, { git: GIT });
      check('(9) a reftable repo is reported unverifiable (reason reftable)', (snap.unverifiable || []).some((u) => u.reason === 'reftable'), JSON.stringify(snap.unverifiable));
      branchCommit(main, sr, 'FEAT-rt', { 'b.txt': 'f\n' });
      const tip = gitOut(main, ['rev-parse', 'refs/heads/ticket/FEAT-rt']);
      check('(9) land refuses unverifiable-worktree on a reftable repo', landNow(main, sr, journal, tip, 'FEAT-rt').reason === 'unverifiable-worktree');
    } else {
      // reftable unsupported on this git — prove the detector via a planted reftable/ dir instead.
      const { main: m2 } = freshMain(); const common = commonDirOf(m2); fs.mkdirSync(path.join(common, 'reftable'), { recursive: true });
      check('(9) a planted reftable/ dir is detected as unverifiable (documented residual path)', (refLedgerSnapshot(m2, { git: GIT }).unverifiable || []).some((u) => u.reason === 'reftable'), `ref-format=${gitOut(main, ['rev-parse', '--show-ref-format'])}`);
    }
  }

  /* (10) HEAD retarget/detach in a GHOST worktree → head@<adminDir> flips; a LIVE foreign worktree via headChanges */
  {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-Mg', { 'b.txt': 'f\n' });
    const common = commonDirOf(main); const ghost = path.join(common, 'worktrees', 'ghostHead');
    fs.mkdirSync(ghost, { recursive: true }); fs.writeFileSync(path.join(ghost, 'HEAD'), 'ref: refs/heads/main\n');
    const before = refLedgerSnapshot(main, { git: GIT }); appendJournal(journal, { type: 'baseline', snapshot: before });
    check('(10 ghost-HEAD) the ghost HEAD is folded into refs as head@<adminDir>', before.refs[`head@${ghost}`] != null);
    fs.writeFileSync(path.join(ghost, 'HEAD'), gitOut(main, ['rev-parse', 'main']) + '\n');   // retarget→detach
    const after = refLedgerSnapshot(main, { git: GIT });
    check('(10 ghost-HEAD) a ghost-worktree HEAD retarget flips the snapshot', diffRefLedger(before, after).changed.includes(`head@${ghost}`));
    check('(10 ghost-HEAD) land refuses ledger-alarm', landNow(main, sr, journal, tip, 'FEAT-Mg').reason === 'ledger-alarm');
  }
  {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-Mh', { 'b.txt': 'f\n' });
    const wt2 = path.join(sr, 'worktrees', 'livehead'); fs.mkdirSync(path.dirname(wt2), { recursive: true });
    git(main, ['worktree', 'add', '-q', wt2, '-b', 'side', 'main']);
    appendJournal(journal, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });
    git(wt2, ['checkout', '-q', '--detach', 'main']);
    const d = diffRefLedger(readJournal(journal).find((e) => e.snapshot).snapshot, refLedgerSnapshot(main, { git: GIT }));
    check('(10 live-HEAD) a LIVE worktree HEAD detach is a head diff (logical headChanges)', d.heads.some((h) => h.worktree === wt2));
    check('(10 live-HEAD) land refuses ledger-alarm', landNow(main, sr, journal, tip, 'FEAT-Mh').reason === 'ledger-alarm');
  }

  /* (11) main move-and-restore between polls → reflog accounting still alarms (storage walk does not touch it) */
  {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-Mr', { 'b.txt': 'f\n' });
    const base = gitOut(main, ['rev-parse', 'main']);
    appendJournal(journal, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });
    moveMain(main, { 'away.txt': 'away\n' });                               // main moves…
    git(main, ['update-ref', 'refs/heads/main', base]);                     // …and back (tip restored)
    const det = detectUnjournalledChange(main, { journalPath: journal, opts: { git: GIT } });
    const fn = det.diff ? classifyLedgerDrift(det.diff, { ticket: 'FEAT-Mr' }).foreignNames : [];
    check('(11) a main move-and-restore still alarms via reflog accounting (not the storage walk)', det.alarm === true && fn.some((n) => /reflog/.test(n)), JSON.stringify(fn));
    check('(11) land refuses ledger-alarm', landNow(main, sr, journal, tip, 'FEAT-Mr').reason === 'ledger-alarm');
  }

  /* (12) EACCES on a ref file / admin dir → REFUSE unverifiable */
  for (const where of ['ref-file', 'admin-refs-dir', 'admin-dir']) {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-Me', { 'b.txt': 'f\n' });
    const common = commonDirOf(main); let target;
    if (where === 'ref-file') { target = path.join(common, 'refs', 'heads', 'main'); }
    else { const wt2 = path.join(sr, 'worktrees', 'eaccwt'); addWorktree(main, wt2); const admin = adminDirFor(main, wt2); git(wt2, ['update-ref', 'refs/bisect/bad', gitOut(main, ['rev-parse', 'main'])]); target = where === 'admin-refs-dir' ? path.join(admin, 'refs') : admin; }
    appendJournal(journal, { type: 'baseline', snapshot: { refs: {}, heads: {}, reflogTip: null, mainReflog: { count: 0, newest: null } } });
    fs.chmodSync(target, 0o000);
    const snap = refLedgerSnapshot(main, { git: GIT });
    const land = landNow(main, sr, journal, tip, 'FEAT-Me');
    fs.chmodSync(target, where === 'ref-file' ? 0o644 : 0o755);
    check(`(12)[${where}] EACCES on ref storage is reported unverifiable (eacces)`, (snap.unverifiable || []).some((u) => u.reason === 'eacces'), JSON.stringify(snap.unverifiable));
    check(`(12)[${where}] land refuses unverifiable-worktree`, land.reason === 'unverifiable-worktree', land.reason);
  }

  /* (13) positive controls: shared tag detected; normal healthy land succeeds; a repo with PRUNABLE worktrees lands */
  {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-M2', { 'b.txt': 'f\n' });
    const wt2 = path.join(sr, 'worktrees', 'tagwt'); addWorktree(main, wt2);
    appendJournal(journal, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });
    git(wt2, ['tag', 'shared-tag', 'main']);
    check('(13 shared-tag) a shared tag written from any worktree is detected by its plain name', diffRefLedger(readJournal(journal).find((e) => e.snapshot).snapshot, refLedgerSnapshot(main, { git: GIT })).added.includes('refs/tags/shared-tag'));
    check('(13 shared-tag) land refuses ledger-alarm', landNow(main, sr, journal, tip, 'FEAT-M2').reason === 'ledger-alarm');
  }
  {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-Nok', { 'b.txt': 'f\n' });
    appendJournal(journal, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });
    const land = landNow(main, sr, journal, tip, 'FEAT-Nok');
    check('(13 healthy) a normal land with only healthy worktrees SUCCEEDS', land.ok === true, `${land.reason || ''}: ${(land.message || '').slice(0, 120)}`);
    check('(13 healthy) exactly ONE new commit on main', (gitOut(main, ['log', '--oneline', '-n', '2', 'main']) || '').split('\n').length === 2);
  }
  {
    // a repo carrying PRUNABLE worktrees (checkout gone) must still land — r8 reads the admin dir, never refuses (regression guard vs r7 overreach).
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-Npr', { 'b.txt': 'f\n' });
    for (const n of ['stale1', 'stale2']) { const wt = path.join(sr, 'extra', n); fs.mkdirSync(path.dirname(wt), { recursive: true }); git(main, ['worktree', 'add', '-q', '--detach', wt, 'main']); fs.rmSync(wt, { recursive: true, force: true }); }
    const prunable = (gitOut(main, ['worktree', 'list', '--porcelain']) || '').split('\n').filter((l) => l === 'prunable' || l.startsWith('prunable ')).length;
    appendJournal(journal, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });
    const snap = refLedgerSnapshot(main, { git: GIT });
    check('(13 prunable) a repo with prunable worktrees reports NOTHING unverifiable', prunable >= 2 && (snap.unverifiable || []).length === 0, `prunable=${prunable} unver=${JSON.stringify(snap.unverifiable)}`);
    check('(13 prunable) land SUCCEEDS despite prunable worktrees (not refused)', landNow(main, sr, journal, tip, 'FEAT-Npr').ok === true);
  }
  {
    // and the REAL project checkout today (4 stale prunable worktrees) is NOT reported unverifiable.
    const real = refLedgerSnapshot(ORCHARD_ROOT, { git: GIT });
    check('(13 real-repo) the real checkout with its stale worktrees is NOT unverifiable (A does not require a prune)', (real.unverifiable || []).length === 0, JSON.stringify(real.unverifiable));
  }

  /* (14) an UNPARSEABLE ref file still flips its storage entry (completeness belt) */
  {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-Mu', { 'b.txt': 'f\n' });
    const common = commonDirOf(main);
    appendJournal(journal, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });
    const garbage = path.join(common, 'refs', 'heads', 'garbage'); fs.writeFileSync(garbage, 'this is not a valid oid\n');
    const after = refLedgerSnapshot(main, { git: GIT });
    check('(14) an unparseable ref file is recorded (value is a byte-hash) and shows as ADDED', after.refs['refs/heads/garbage'] != null && /^raw:/.test(after.refs['refs/heads/garbage'].oid) && diffRefLedger(readJournal(journal).find((e) => e.snapshot).snapshot, after).added.includes('refs/heads/garbage'));
    fs.writeFileSync(garbage, 'still not valid but different\n');
    const after2 = refLedgerSnapshot(main, { git: GIT });
    check('(14) changing the unparseable bytes flips the entry (changed)', diffRefLedger(after, after2).changed.includes('refs/heads/garbage'));
    check('(14) land refuses ledger-alarm on the unparseable ref', landNow(main, sr, journal, tip, 'FEAT-Mu').reason === 'ledger-alarm');
  }

  /* (15) the own refs/heads/ticket/<ID> and its worktree are classified OWN (no false alarm) */
  {
    const { main, sr, journal } = freshMain();
    const wt = path.join(sr, 'worktrees', 'orchard', 'FEAT-OWN'); fs.mkdirSync(path.dirname(wt), { recursive: true });
    git(main, ['worktree', 'add', '-q', '-b', 'ticket/FEAT-OWN', wt, 'main']);
    appendJournal(journal, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });   // baseline: worktree exists
    fs.writeFileSync(path.join(wt, 'b.txt'), 'the feature\n'); git(wt, ['add', 'b.txt']); git(wt, ['commit', '-qm', 'own progress']);
    const det = detectUnjournalledChange(main, { journalPath: journal, opts: { git: GIT } });
    const cls = classifyLedgerDrift(det.diff, { ticket: 'FEAT-OWN' });
    check('(15) the own ticket-branch move is classified OWN, nothing foreign', cls.own.some((o) => o.name === 'refs/heads/ticket/FEAT-OWN') && cls.foreign.length === 0, JSON.stringify(cls.foreignNames));
    const tip = gitOut(main, ['rev-parse', 'refs/heads/ticket/FEAT-OWN']);
    check('(15) land SUCCEEDS (the own branch is not a foreign alarm)', landNow(main, sr, journal, tip, 'FEAT-OWN').ok === true);
  }

  /* bonus door: TWO live worktrees with the SAME per-worktree ref name → two distinct admin-dir keys */
  {
    const { main, sr } = freshMain();
    const wtA = path.join(sr, 'worktrees', 'twinA'); const wtB = path.join(sr, 'worktrees', 'twinB');
    addWorktree(main, wtA); addWorktree(main, wtB);
    const sha = gitOut(main, ['rev-parse', 'main']); git(wtA, ['update-ref', 'refs/bisect/bad', sha]); git(wtB, ['update-ref', 'refs/bisect/bad', sha]);
    const adminA = adminDirFor(main, wtA); const adminB = adminDirFor(main, wtB);
    const snap = refLedgerSnapshot(main, { git: GIT });
    check('(door twin-names) two worktrees with the same ref name are two distinct admin-dir keys', snap.refs[`worktree:${adminA}:refs/bisect/bad`] != null && snap.refs[`worktree:${adminB}:refs/bisect/bad`] != null && adminA !== adminB);
  }

  /* ───── FEAT-191 r9 ACCEPTED OUT-OF-CONTRACT (rescope after IV r8 run f6889426) ─────
   * The ledger covers PROMOTABLE ref storage only. A live worktree's HEAD *bytes* and pseudo-refs
   * (ORIG_HEAD/MERGE_HEAD/…) are deliberately NOT hashed: each CHANGES under ordinary git use (a
   * fetch writes FETCH_HEAD/ORIG_HEAD, a merge writes MERGE_HEAD, a checkout retargets a worktree's
   * HEAD bytes — demonstrated in a scratch repo with real git), and none can move main / ff a branch /
   * be pushed. Hashing them would false-alarm on normal activity. These checks PIN that behaviour so a
   * silent change (in either direction) is caught; the regression check pins that a promotable ref in a
   * LIVE worktree's admin refs/ IS still caught. All four lands use the REAL ledger path (no skip). */
  {
    // (ooc-1) root pseudo-ref ORIG_HEAD written → snapshot unchanged (out of contract) → land OK.
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-M', { 'b.txt': 'feature\n' });
    const base = refLedgerSnapshot(main, { git: GIT }); appendJournal(journal, { type: 'baseline', snapshot: base });
    fs.writeFileSync(path.join(commonDirOf(main), 'ORIG_HEAD'), gitOut(main, ['rev-parse', 'main']) + '\n');
    check('(ooc-1) root pseudo-ref ORIG_HEAD is out of contract (snapshot unchanged)', diffRefLedger(base, refLedgerSnapshot(main, { git: GIT })).same === true);
    check('(ooc-1) land SUCCEEDS despite a written ORIG_HEAD', landNow(main, sr, journal, tip).ok === true);
  }
  {
    // (ooc-2) a linked worktree's pseudo-ref MERGE_HEAD written → out of contract → land OK.
    const { main, sr, journal } = freshMain();
    const { wt, tip } = branchCommit(main, sr, 'FEAT-M', { 'b.txt': 'feature\n' });
    const base = refLedgerSnapshot(main, { git: GIT }); appendJournal(journal, { type: 'baseline', snapshot: base });
    fs.writeFileSync(path.join(adminDirFor(main, wt), 'MERGE_HEAD'), gitOut(main, ['rev-parse', 'main']) + '\n');
    check('(ooc-2) linked-wt pseudo-ref MERGE_HEAD is out of contract (snapshot unchanged)', diffRefLedger(base, refLedgerSnapshot(main, { git: GIT })).same === true);
    check('(ooc-2) land SUCCEEDS despite a written MERGE_HEAD', landNow(main, sr, journal, tip).ok === true);
  }
  {
    // (ooc-3) a live worktree's HEAD *bytes* churn (garbage A→B, invisible to the logical worktree
    // view) → out of contract → land OK. Done in a SECOND worktree so it does not disturb the ticket
    // worktree the land reads. (A NORMAL git retarget/detach of a LISTED worktree IS still caught by
    // the logical heads view — that is (10) above — only raw-byte churn git normalises away is not.)
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-M', { 'b.txt': 'feature\n' });
    const wt2 = path.join(sr, 'worktrees', 'ooc-other'); addWorktree(main, wt2); const admin2 = adminDirFor(main, wt2);
    fs.writeFileSync(path.join(admin2, 'HEAD'), 'garbage-A\n');
    const base = refLedgerSnapshot(main, { git: GIT }); appendJournal(journal, { type: 'baseline', snapshot: base });
    fs.writeFileSync(path.join(admin2, 'HEAD'), 'garbage-B\n');
    check('(ooc-3) a live worktree HEAD byte churn git normalises away is out of contract (snapshot unchanged)', diffRefLedger(base, refLedgerSnapshot(main, { git: GIT })).same === true);
    check('(ooc-3) land SUCCEEDS despite live-worktree HEAD byte churn', landNow(main, sr, journal, tip).ok === true);
  }
  {
    // (ooc-reg) REGRESSION: a PROMOTABLE ref hand-written into a LIVE worktree's admin refs/ is STILL
    // caught — the rescope must not stop the admin-dir refs/ byte walk. Must flip the snapshot and alarm.
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-M', { 'b.txt': 'feature\n' });
    const wt2 = path.join(sr, 'worktrees', 'ooc-reg'); addWorktree(main, wt2); const admin2 = adminDirFor(main, wt2);
    const base = refLedgerSnapshot(main, { git: GIT }); appendJournal(journal, { type: 'baseline', snapshot: base });
    fs.mkdirSync(path.join(admin2, 'refs', 'heads'), { recursive: true });
    fs.writeFileSync(path.join(admin2, 'refs', 'heads', 'evil'), gitOut(main, ['rev-parse', 'main']) + '\n');
    const d = diffRefLedger(base, refLedgerSnapshot(main, { git: GIT }));
    check('(ooc-reg) a promotable ref in a LIVE worktree admin refs/ IS detected (snapshot flips)', d.same === false && d.added.some((k) => k.endsWith(':refs/heads/evil')), JSON.stringify(d.added));
    check('(ooc-reg) land REFUSED ledger-alarm on the promotable admin-dir ref', landNow(main, sr, journal, tip).reason === 'ledger-alarm');
  }

  /* ───── FEAT-191 r12 ACCEPTED OUT-OF-CONTRACT: bytes git never writes (design review 0df51d84) ─────
   * IV r11 (run mx18v2vj) found crafted byte edits that make git stop resolving a ref while the parsed
   * map is unchanged. The user accepted that residual (via the orchestrator, 2026-11-29): the contract is
   * ref storage in forms GIT ITSELF WRITES. These PIN the current behaviour — snapshot unchanged, land
   * not refused by the ledger — so a silent change in either direction is noticed. `gitSees` records
   * git's own view of the ref after the edit, as evidence of what is being accepted. */
  const gitSees = (main, ref) => { try { return gitOut(main, ['rev-parse', '--verify', '-q', ref]) || '(unresolved)'; } catch { return '(unresolved)'; } };
  function oocCrafted(label, craft) {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-M', { 'b.txt': 'feature\n' });
    const sha = gitOut(main, ['rev-parse', 'main']);
    git(main, ['branch', 'side', sha]);
    const ctx = { main, sha, common: commonDirOf(main) };
    craft.before?.(ctx);
    const base = refLedgerSnapshot(main, { git: GIT }); appendJournal(journal, { type: 'baseline', snapshot: base });
    craft.edit(ctx);
    const after = refLedgerSnapshot(main, { git: GIT });
    const d = diffRefLedger(base, after);
    const r = landNow(main, sr, journal, tip);
    check(`(ooc-${label}) crafted bytes git never writes leave the snapshot unchanged (accepted residual)`, d.same === true && (after.unverifiable || []).length === 0, `diff=${JSON.stringify(d)} git:refs/heads/side=${gitSees(main, 'refs/heads/side')}`);
    check(`(ooc-${label}) the ledger does not refuse the land (accepted residual)`, r.reason !== 'ledger-alarm' && r.reason !== 'unverifiable-worktree', JSON.stringify({ ok: r.ok, reason: r.reason }));
  }
  const packSide = ({ main }) => git(main, ['pack-refs', '--all']);
  const editPacked = (fn) => ({ common }) => { const pr = path.join(common, 'packed-refs'); fs.writeFileSync(pr, fn(fs.readFileSync(pr, 'utf8'))); };
  // (ooc-c1) a packed refname with a TRAILING SPACE — git no longer resolves it; the parser strips it.
  oocCrafted('c1 packed trailing space', { before: packSide, edit: editPacked((t) => t.replace(/ refs\/heads\/side\n/, ' refs/heads/side \n')) });
  // (ooc-c2) a packed refname with a trailing CR (not a CRLF ending of the file) — same class.
  oocCrafted('c2 packed trailing CR', { before: packSide, edit: editPacked((t) => t.replace(/ refs\/heads\/side\n/, ' refs/heads/side\r\n')) });
  // (ooc-c4) a LOOSE oid followed by garbage — git reports a broken ref; the parser takes the hex prefix.
  oocCrafted('c4 loose oid + garbage', { edit: ({ common, sha }) => fs.writeFileSync(path.join(common, 'refs', 'heads', 'side'), sha + 'garbage\n') });
}

/* ───────────────────────────── N. r10 parsePackedRefs — no packed-refs line is ever silently dropped ───────────────────────────── */
section('N. r10 parsePackedRefs — the 13-item attack list (uppercase/mixed oids, odd lines, shadow, symlink)');
{
  const { diffRefLedger } = await import('./lib/ref-ledger.mjs');
  const commonDirOf = (main) => gitOut(main, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const landNow = (main, sr, journal, tip, ticket = 'FEAT-N') => landTicket({ git: GIT, mainRepo: main, ticket, scratchRoot: sr, journalPath: journal, orchardRoot: ORCHARD_ROOT, verifications: holdsFor(main, tip), title: 'x', runLandCheck: okStub, rawObjectScan: okScan });
  // r9 candidate parser VERBATIM — the must-FAIL anchor (lowercase-only oid; ANY non-match dropped silently).
  function r9ParsePacked(buf) {
    const refs = {};
    for (const line of buf.toString('utf8').split('\n')) { if (!line || line[0] === '#' || line[0] === '^') continue; const m = line.match(/^([0-9a-f]{40,64})\s+(.+?)\s*$/); if (m) refs[m[2]] = { oid: m[1], symref: null }; }
    return refs;
  }
  // A repo with a REAL packed-refs, a journaled baseline over it, then a foreign write appended.
  function setup() {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-N', { 'b.txt': 'feature\n' });
    git(main, ['pack-refs', '--all']);
    const prPath = path.join(commonDirOf(main), 'packed-refs');
    const beforeBuf = fs.readFileSync(prPath);
    const base = refLedgerSnapshot(main, { git: GIT });
    appendJournal(journal, { type: 'baseline', snapshot: base });
    return { main, sr, journal, tip, prPath, beforeBuf, base, sha: gitOut(main, ['rev-parse', 'main']) };
  }
  // A promotable foreign ref added via one packed-refs line: r9 blind (if marked), new parser captures, land refused.
  function promotable(label, mkLine, { key, r9Blind }) {
    const s = setup();
    fs.appendFileSync(s.prPath, mkLine(s.sha));
    const buf = fs.readFileSync(s.prPath);
    if (r9Blind) check(`N[${label}] r9 parser is BLIND to it (must-FAIL anchor, not HEAD)`, !(key in r9ParsePacked(buf)), JSON.stringify(Object.keys(r9ParsePacked(buf))));
    else check(`N[${label}] both r9 and new parse it (anti-regression: not an r9 miss)`, key in r9ParsePacked(buf));
    const d = diffRefLedger(s.base, refLedgerSnapshot(s.main, { git: GIT }));
    check(`N[${label}] new parser CAPTURES it (snapshot flips, key present)`, d.same === false && d.added.includes(key), `added=${JSON.stringify(d.added)}`);
    check(`N[${label}] land REFUSED ledger-alarm`, landNow(s.main, s.sr, s.journal, s.tip).reason === 'ledger-alarm');
  }
  const UP40 = 'A'.repeat(40);
  promotable('1 uppercase oid', () => `${UP40} refs/heads/evil\n`, { key: 'refs/heads/evil', r9Blind: true });
  promotable('2 mixed-case oid', () => `${'AbCdEf0123'.repeat(4)} refs/heads/mixed\n`, { key: 'refs/heads/mixed', r9Blind: true });
  promotable('3 64-hex sha256 oid', () => `${'a'.repeat(64)} refs/heads/sha256\n`, { key: 'refs/heads/sha256', r9Blind: false });
  promotable('4 CRLF line ending', (sha) => `${sha} refs/heads/crlf\r\n`, { key: 'refs/heads/crlf', r9Blind: false });
  promotable('5 trailing whitespace', (sha) => `${sha} refs/heads/trail   \n`, { key: 'refs/heads/trail', r9Blind: false });
  promotable('7 tab separator', (sha) => `${sha}\trefs/heads/tabbed\n`, { key: 'refs/heads/tabbed', r9Blind: false });
  promotable('8 odd refname chars', (sha) => `${sha} refs/heads/weird.lock.d@{curly}\n`, { key: 'refs/heads/weird.lock.d@{curly}', r9Blind: false });

  // (6) a peeled `^` line with an UPPERCASE oid: the TAG oid line is a promotable add (caught); the
  //     peeled line is recognised as a known form (NOT folded as a bogus raw entry).
  {
    const s = setup();
    fs.appendFileSync(s.prPath, `${s.sha} refs/tags/annot\n^${UP40}\n`);
    const after = refLedgerSnapshot(s.main, { git: GIT });
    const d = diffRefLedger(s.base, after);
    check('N[6 peeled ^ uppercase] the promotable TAG line is captured (added)', d.added.includes('refs/tags/annot'), JSON.stringify(d.added));
    check('N[6 peeled ^ uppercase] the ^ line is recognised as peeled, NOT folded as a packed-raw entry', !Object.keys(after.refs).some((k) => k.startsWith('packed-raw:')), JSON.stringify(Object.keys(after.refs).filter((k) => k.startsWith('packed-raw'))));
    check('N[6 peeled ^ uppercase] land REFUSED ledger-alarm (tag is promotable)', landNow(s.main, s.sr, s.journal, s.tip).reason === 'ledger-alarm');
  }

  // (9) duplicate refname — a loose ref SHADOWS a packed ref of the same name: the effective value is
  //     the loose one, and a change to the loose (shadowing) form is caught. BOTH storage forms covered.
  {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-N', { 'b.txt': 'feature\n' });
    git(main, ['pack-refs', '--all']);
    const common = commonDirOf(main);
    const A = gitOut(main, ['rev-parse', 'main']);
    const B = gitOut(main, ['commit-tree', `${A}^{tree}`, '-m', 'other']); // a second, distinct oid
    fs.appendFileSync(path.join(common, 'packed-refs'), `${A} refs/heads/dup\n`); // packed dup at A
    fs.mkdirSync(path.join(common, 'refs', 'heads'), { recursive: true });
    fs.writeFileSync(path.join(common, 'refs', 'heads', 'dup'), A + '\n');        // loose dup at A (shadows)
    const base = refLedgerSnapshot(main, { git: GIT });
    appendJournal(journal, { type: 'baseline', snapshot: base });
    check('N[9 shadow] the loose ref overrides the packed ref of the same name (effective = loose A)', base.refs['refs/heads/dup'] && base.refs['refs/heads/dup'].oid === A, JSON.stringify(base.refs['refs/heads/dup']));
    fs.writeFileSync(path.join(common, 'refs', 'heads', 'dup'), B + '\n');        // attacker moves the LOOSE form to B
    const d = diffRefLedger(base, refLedgerSnapshot(main, { git: GIT }));
    check('N[9 shadow] a move of the shadowing LOOSE form is caught (refs/heads/dup changed)', d.changed.includes('refs/heads/dup'), JSON.stringify(d));
    check('N[9 shadow] land REFUSED ledger-alarm', landNow(main, sr, journal, tip).reason === 'ledger-alarm');
  }

  // (10a) a COMPLETE promotable last line with NO trailing newline (a write truncated at a record
  //       boundary). FINDING: git itself FATALS ("unterminated line in packed-refs") on ANY un-newline-
  //       terminated last line, so a git-VIEW enumeration is BLIND here — the byte-walk is the backstop:
  //       it still parses the ref by NAME (snapshot flips) and the land fails CLOSED (never a silent land).
  {
    const s = setup();
    fs.appendFileSync(s.prPath, `${s.sha} refs/heads/nonl`); // no trailing \n
    check('N[10a newline-less last line] git worktree list FATALS on the unterminated line (git-view blind)', git(s.main, ['worktree', 'list', '--porcelain']).status !== 0);
    const d = diffRefLedger(s.base, refLedgerSnapshot(s.main, { git: GIT }));
    check('N[10a newline-less last line] the byte-walk still CAPTURES the promotable ref by name (snapshot flips)', d.added.includes('refs/heads/nonl'), JSON.stringify(d.added));
    check('N[10a newline-less last line] land REFUSED (fail-closed, never a silent land)', landNow(s.main, s.sr, s.journal, s.tip).ok === false);
  }
  // (10b) a PARTIAL/garbage tail git itself cannot parse ("unterminated line"): r9 drops it silently,
  //       so a git-view enumeration is blind AND git refuses to enumerate — the byte-walk is the only
  //       backstop. The new parser folds it as a packed-raw entry (snapshot flips) and the land fails
  //       CLOSED (refused; the exact reason is a fail-closed path, never a silent land).
  {
    const s = setup();
    const beforeKeys = Object.keys(r9ParsePacked(s.beforeBuf)).length;
    fs.appendFileSync(s.prPath, 'a'.repeat(20)); // partial oid, no refname, no newline — git fatals on it
    const buf = fs.readFileSync(s.prPath);
    check('N[10b unparseable tail] r9 parser SILENTLY DROPS it (must-FAIL anchor)', Object.keys(r9ParsePacked(buf)).length === beforeKeys, `before=${beforeKeys} after=${Object.keys(r9ParsePacked(buf)).length}`);
    const d = diffRefLedger(s.base, refLedgerSnapshot(s.main, { git: GIT }));
    check('N[10b unparseable tail] new parser folds it as a packed-raw entry (snapshot flips)', d.same === false && d.added.some((k) => k.startsWith('packed-raw:')), JSON.stringify(d.added));
    check('N[10b unparseable tail] land REFUSED (fail-closed, never a silent land)', landNow(s.main, s.sr, s.journal, s.tip).ok === false);
  }

  // (11) an EMPTY packed-refs file (a valid post-prune state): parses with no refs, no crash, no false-alarm.
  {
    const { main, sr, journal } = freshMain(); // all-loose repo, no packed-refs
    const { tip } = branchCommit(main, sr, 'FEAT-N', { 'b.txt': 'feature\n' });
    const base = refLedgerSnapshot(main, { git: GIT });
    appendJournal(journal, { type: 'baseline', snapshot: base });
    fs.writeFileSync(path.join(commonDirOf(main), 'packed-refs'), '');
    check('N[11 empty packed-refs] parses with no refs and no crash (snapshot unchanged)', diffRefLedger(base, refLedgerSnapshot(main, { git: GIT })).same === true);
    check('N[11 empty packed-refs] land NOT falsely refused (benign)', landNow(main, sr, journal, tip).ok === true);
  }

  // (12) a packed-refs SYMLINK → fail CLOSED unverifiable (never followed out of the ref store).
  {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-N', { 'b.txt': 'feature\n' });
    git(main, ['pack-refs', '--all']);
    const pr = path.join(commonDirOf(main), 'packed-refs'); const real = pr + '.real';
    const base = refLedgerSnapshot(main, { git: GIT });
    appendJournal(journal, { type: 'baseline', snapshot: base });
    fs.renameSync(pr, real); fs.symlinkSync(real, pr);
    const snap = refLedgerSnapshot(main, { git: GIT });
    check('N[12 symlink packed-refs] reported unverifiable (symlink, never followed)', (snap.unverifiable || []).some((u) => u.reason === 'symlink'), JSON.stringify(snap.unverifiable));
    check('N[12 symlink packed-refs] land REFUSED unverifiable-worktree', landNow(main, sr, journal, tip).reason === 'unverifiable-worktree');
  }

  // (13) a NORMAL land over a real, UNTOUCHED packed-refs is not falsely refused.
  {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-N', { 'b.txt': 'feature\n' });
    git(main, ['pack-refs', '--all']);
    const base = refLedgerSnapshot(main, { git: GIT });
    appendJournal(journal, { type: 'baseline', snapshot: base });
    check('N[13 untouched packed-refs] snapshot stable (no false-alarm)', diffRefLedger(base, refLedgerSnapshot(main, { git: GIT })).same === true);
    check('N[13 untouched packed-refs] land SUCCEEDS (not falsely refused)', landNow(main, sr, journal, tip).ok === true);
  }
}

/* ───────────────────────────── O. r11 — shapes git never writes fail CLOSED (dup packed line, non-UTF-8 names) ───────────────────────────── */
section('O. r11 — a packed-refs DUPLICATE or a non-UTF-8 ref name is refused unverifiable, never modelled');
{
  const { diffRefLedger } = await import('./lib/ref-ledger.mjs');
  const commonDirOf = (main) => gitOut(main, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const landNow = (main, sr, journal, tip, ticket = 'FEAT-O') => landTicket({ git: GIT, mainRepo: main, ticket, scratchRoot: sr, journalPath: journal, orchardRoot: ORCHARD_ROOT, verifications: holdsFor(main, tip), title: 'x', runLandCheck: okStub, rawObjectScan: okScan });
  // r10 candidate parser VERBATIM (the must-FAIL anchor): name-keyed map, last line wins, utf8 decode.
  function r10ParsePacked(buf) {
    const refs = {};
    for (const rawLine of buf.toString('utf8').split('\n')) {
      const line = rawLine.replace(/\r$/, '');
      if (line === '' || /^# pack-refs with:/.test(line) || /^\^[0-9a-fA-F]{40,64}[ \t]*$/.test(line)) continue;
      const m = line.match(/^([0-9a-fA-F]{40,64})[ \t]+(\S.*?)[ \t]*$/);
      if (m) { refs[m[2]] = { oid: m[1].toLowerCase(), symref: null }; continue; }
      refs['packed-raw:x'] = { oid: 'raw', symref: null };
    }
    return refs;
  }
  const bytes = (str, ...tail) => Buffer.concat([Buffer.from(str, 'utf8'), Buffer.from(tail)]);
  function setup() {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-O', { 'b.txt': 'feature\n' });
    git(main, ['pack-refs', '--all']);
    const common = commonDirOf(main);
    const prPath = path.join(common, 'packed-refs');
    const base = refLedgerSnapshot(main, { git: GIT });
    appendJournal(journal, { type: 'baseline', snapshot: base });
    const A = gitOut(main, ['rev-parse', 'main']);
    const B = gitOut(main, ['commit-tree', `${A}^{tree}`, '-m', 'other']);
    return { main, sr, journal, tip, common, prPath, base, A, B };
  }
  const refused = (s) => {
    const snap = refLedgerSnapshot(s.main, { git: GIT });
    return { snap, land: landNow(s.main, s.sr, s.journal, s.tip) };
  };

  // O1/O2 a DUPLICATE packed line for main / for the ticket branch, inserted BEFORE the real one.
  for (const [label, ref] of [['O1 dup-before-main', 'refs/heads/main'], ['O2 dup-before-ticket', 'refs/heads/ticket/FEAT-O']]) {
    const s = setup();
    const lines = fs.readFileSync(s.prPath, 'utf8').split('\n');
    const at = lines.findIndex((l) => l.endsWith(` ${ref}`));
    lines.splice(at, 0, `${s.B} ${ref}`);
    fs.writeFileSync(s.prPath, lines.join('\n'));
    const gitNow = gitOut(s.main, ['rev-parse', ref]);
    const r10 = r10ParsePacked(fs.readFileSync(s.prPath));
    // git's sorted-file lookup may resolve EITHER line (IV run mx18m2gg saw the inserted one win) — the
    // ledger must not depend on which, so this is reported, not asserted.
    console.log(`        info: git resolves ${ref} → ${gitNow} (baseline ${s.base.refs[ref]?.oid})`);
    check(`${label} packed-refs now lists ${ref} TWICE (the crafted shape is in place)`, fs.readFileSync(s.prPath, 'utf8').split('\n').filter((x) => x.endsWith(` ${ref}`)).length === 2);
    check(`${label} r10 parser is BLIND (last line wins → value == baseline; must-FAIL anchor)`, r10[ref]?.oid === s.base.refs[ref]?.oid, JSON.stringify(r10[ref]));
    const { snap, land: l } = refused(s);
    check(`${label} r11 snapshot reports unverifiable packed-duplicate`, (snap.unverifiable || []).some((u) => u.reason === 'packed-duplicate'), JSON.stringify(snap.unverifiable));
    check(`${label} land REFUSED (unverifiable-worktree, or an earlier fail-closed gate such as stale-holds when git resolves the moved tip)`, l.ok === false && ['unverifiable-worktree', 'stale-holds'].includes(l.reason), `${l.ok} ${l.reason}`);
  }

  // O3 two packed refnames differing only in non-UTF-8 bytes collapse under a utf8 decode.
  {
    const s = setup();
    fs.appendFileSync(s.prPath, Buffer.concat([bytes(`${s.A} refs/heads/x`, 0xff, 0x0a), bytes(`${s.B} refs/heads/x`, 0xfe, 0x0a)]));
    const r10 = r10ParsePacked(fs.readFileSync(s.prPath));
    const r10Keys = Object.keys(r10).filter((k) => k.startsWith('refs/heads/x'));
    check('O3 nonutf8-packed r10 parser COLLAPSES two distinct refnames to one key (must-FAIL anchor)', r10Keys.length === 1, JSON.stringify(r10Keys));
    const { snap, land: l } = refused(s);
    check('O3 nonutf8-packed r11 snapshot reports unverifiable non-utf8', (snap.unverifiable || []).some((u) => u.reason === 'non-utf8'), JSON.stringify(snap.unverifiable));
    check('O3 nonutf8-packed land REFUSED unverifiable-worktree', l.ok === false && l.reason === 'unverifiable-worktree', `${l.ok} ${l.reason}`);
  }

  // O4 two LOOSE ref files whose names differ only in non-UTF-8 bytes.
  {
    const s = setup();
    const dir = path.join(s.common, 'refs', 'heads');
    fs.writeFileSync(bytes(`${dir}/y`, 0xfe), s.A + '\n');
    fs.writeFileSync(bytes(`${dir}/y`, 0xff), s.A + '\n');
    const decoded = fs.readdirSync(dir).filter((n) => n.startsWith('y'));
    check('O4 nonutf8-loose a utf8 readdir (the r10 walk) yields two IDENTICAL names (must-FAIL anchor)', decoded.length === 2 && decoded[0] === decoded[1], JSON.stringify(decoded));
    const { snap, land: l } = refused(s);
    check('O4 nonutf8-loose r11 snapshot reports unverifiable non-utf8', (snap.unverifiable || []).some((u) => u.reason === 'non-utf8'), JSON.stringify(snap.unverifiable));
    check('O4 nonutf8-loose land REFUSED unverifiable-worktree', l.ok === false && l.reason === 'unverifiable-worktree', `${l.ok} ${l.reason}`);
  }

  // O5 a worktree ADMIN dir whose name is not UTF-8 (the decoded path does not exist → r10 skipped it).
  {
    const s = setup();
    const admin = bytes(`${path.join(s.common, 'worktrees')}/g`, 0xff);
    fs.mkdirSync(Buffer.concat([admin, Buffer.from('/refs/heads')]), { recursive: true });
    fs.writeFileSync(Buffer.concat([admin, Buffer.from('/refs/heads/evil')]), s.A + '\n');
    const decodedPath = path.join(s.common, 'worktrees', fs.readdirSync(path.join(s.common, 'worktrees')).find((n) => n.startsWith('g')));
    check('O5 nonutf8-admin the utf8-decoded admin path does NOT exist (r10 lstat → absent → skipped; must-FAIL anchor)', !fs.existsSync(decodedPath), decodedPath);
    const { snap, land: l } = refused(s);
    check('O5 nonutf8-admin r11 snapshot reports unverifiable non-utf8', (snap.unverifiable || []).some((u) => u.reason === 'non-utf8'), JSON.stringify(snap.unverifiable));
    check('O5 nonutf8-admin land REFUSED unverifiable-worktree', l.ok === false && l.reason === 'unverifiable-worktree', `${l.ok} ${l.reason}`);
  }

  // O6 positive controls — ordinary git is never refused by the new rules.
  {
    const s = setup();
    git(s.main, ['update-ref', 'refs/heads/ü-ticket', s.A]); // a VALID UTF-8 non-ASCII name
    let snap = refLedgerSnapshot(s.main, { git: GIT });
    const d = diffRefLedger(s.base, snap);
    check('O6 a valid UTF-8 non-ASCII ref is NOT unverifiable and IS detected as added', (snap.unverifiable || []).length === 0 && d.added.includes('refs/heads/ü-ticket'), JSON.stringify({ u: snap.unverifiable, added: d.added }));
    git(s.main, ['update-ref', 'refs/heads/main', s.B]); git(s.main, ['update-ref', 'refs/heads/main', s.A]); // loose override of a packed ref
    git(s.main, ['pack-refs', '--all']);                                                                  // git re-packs: no duplicate
    snap = refLedgerSnapshot(s.main, { git: GIT });
    check('O6 a real loose-over-packed update + pack-refs --all leaves NO packed-duplicate', !(snap.unverifiable || []).some((u) => u.reason === 'packed-duplicate'), JSON.stringify(snap.unverifiable));
    const t = setup();
    const l = landNow(t.main, t.sr, t.journal, t.tip);
    check('O6 a normal land over a real packed-refs SUCCEEDS (no false refusal)', l.ok === true, `${l.ok} ${l.reason}`);
  }
}

/* ───────────────────────────── P. r13 a promotable symref whose target is outside refs/ is unverifiable ───────────────────────────── */
section('P. r13 fail-closed: a promotable symref to a pseudo-ref (ORIG_HEAD / CHERRY_PICK_HEAD) refuses the land');
{
  const landNow = (main, sr, journal, tip) => landTicket({ git: GIT, mainRepo: main, ticket: 'FEAT-P', scratchRoot: sr, journalPath: journal, orchardRoot: ORCHARD_ROOT, verifications: holdsFor(main, tip), title: 'x', runLandCheck: okStub, rawObjectScan: okScan });
  const commonDirOf = (main) => gitOut(main, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  function setup() {
    const { main, sr, journal } = freshMain();
    const { tip } = branchCommit(main, sr, 'FEAT-P', { 'p.txt': 'feature\n' });
    const c1 = gitOut(main, ['rev-parse', 'main']);
    return { main, sr, journal, tip, c1 };
  }
  // P1 — the IV r12 finding, verbatim git commands: branch x -> ORIG_HEAD, then an ordinary `git reset --soft` moves ORIG_HEAD.
  {
    const s = setup();
    git(s.main, ['update-ref', 'ORIG_HEAD', s.tip]);
    const sym = git(s.main, ['symbolic-ref', 'refs/heads/x', 'ORIG_HEAD']);
    const base = refLedgerSnapshot(s.main, { git: GIT }); appendJournal(s.journal, { type: 'baseline', snapshot: base });
    const before = gitOut(s.main, ['rev-parse', 'refs/heads/x']);
    git(s.main, ['reset', '-q', '--soft', 'HEAD']); // an ordinary command: ORIG_HEAD := HEAD (main's c1); main itself does not move
    const after = gitOut(s.main, ['rev-parse', 'refs/heads/x']);
    check('P1 setup: git accepted the symref and refs/heads/x really moved (tip -> c1) via ORIG_HEAD, main unmoved', sym.status === 0 && before === s.tip && after === s.c1 && gitOut(s.main, ['rev-parse', 'main']) === s.c1, JSON.stringify({ sym: sym.status, before, after }));
    const snap = refLedgerSnapshot(s.main, { git: GIT });
    check('P1 snapshot reports unverifiable symref-outside-refs (must-FAIL on r12: same=true, empty unverifiable)', (snap.unverifiable || []).some((u) => u.reason === 'symref-outside-refs'), JSON.stringify(snap.unverifiable));
    const l = landNow(s.main, s.sr, s.journal, s.tip);
    check('P1 land REFUSED unverifiable-worktree', l.ok === false && l.reason === 'unverifiable-worktree', `${l.ok} ${l.reason}`);
  }
  // P2 — hand-written tag `ref: CHERRY_PICK_HEAD` (a well-formed loose symref git can read).
  {
    const s = setup();
    fs.writeFileSync(path.join(commonDirOf(s.main), 'refs', 'tags', 't'), 'ref: CHERRY_PICK_HEAD\n');
    const snap = refLedgerSnapshot(s.main, { git: GIT });
    check('P2 a tag symref to CHERRY_PICK_HEAD is unverifiable', (snap.unverifiable || []).some((u) => u.reason === 'symref-outside-refs'), JSON.stringify(snap.unverifiable));
  }
  // P3 controls — ordinary symrefs target refs/** and are never refused.
  {
    const s = setup();
    git(s.main, ['update-ref', 'refs/remotes/origin/main', s.c1]);
    git(s.main, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    git(s.main, ['symbolic-ref', 'refs/heads/alias', 'refs/heads/main']);
    const snap = refLedgerSnapshot(s.main, { git: GIT });
    check('P3 control: refs/remotes/origin/HEAD and a branch alias (symrefs into refs/) are NOT unverifiable', (snap.unverifiable || []).length === 0, JSON.stringify(snap.unverifiable));
    appendJournal(s.journal, { type: 'baseline', snapshot: snap });
    const l = landNow(s.main, s.sr, s.journal, s.tip);
    check('P3 control: a normal land with ordinary symrefs SUCCEEDS', l.ok === true, `${l.ok} ${l.reason}`);
  }
}

/* ───────────────────────────── summary ───────────────────────────── */
console.log(`\n${failN === 0 ? 'ALL PASS' : 'FAILURES'}: ${pass} passed, ${failN} failed`);
if (fails.length) for (const f of fails) console.log(`  ✗ ${f}`);
try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* */ }
process.exit(failN === 0 ? 0 : 1);
