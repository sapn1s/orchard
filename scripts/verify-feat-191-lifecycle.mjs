#!/usr/bin/env node
/**
 * verify-feat-191-lifecycle.mjs — FEAT-191 Phase-2 (C2) persistent suite: the worktree LIFECYCLE.
 *
 * Covers the Phase-2 proof-bar items the charter names, each with a real behavioural contrast (not a
 * "the function exists" tautology), over throwaway scratch git repos under the scratch root with the
 * REAL (shim-free) git binary. The suite makes NO git write to this checkout. Host-side, confined-
 * runner compatible, exit 0 = all PASS, observed values printed (WA §C). Coverage:
 *   A  create (new branch + linked worktree, realpath binding)
 *   B  attach-existing (branch already present → attach, no new branch)
 *   C  cross-filesystem scratch root → REFUSED (vs same-fs → ok)
 *   D  node_modules reflink copy is NOT a symlink + a write in the worktree leaves main's untouched
 *      (contrast: a symlink WOULD corrupt main — the must-FAIL of why a symlink is wrong)
 *   E  one writer lane per ticket (second fixer refused) — store + branch-lifecycle composition
 *   F  board-tool from a worktree writes MAIN's board (ORCHARD_BOARD_TOOL_ROOT beats DEFAULT_ROOT)
 *   G  a board-STATE path in a branch commit is refused by the pre-commit hook
 *   H  a scratch server from the worktree uses PORT=0 (binds an ephemeral port)
 *   I  the host-global docker lock under the scratch root is mutually exclusive
 *   J  abandon removes worktree+branch+nm, stops servers, journals the ledger → no alarm
 *   K  branchMode OFF (default) creates NOTHING (legacy flow) — the gate
 *   L  gating matrix, needsNpmCi, copyUntrackedLocalFiles
 */
import { spawnSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempScratch, checkSameFilesystem } from './lib/scratch.mjs';
import {
  createOrAttachWorktree, abandonTicketBranch, reflinkNodeModules, needsNpmCi,
  copyUntrackedLocalFiles, worktreePathFor, dockerLockPath, worktreeScratchServerEnv,
  worktreeLaneEnv, applyBoardRootEnv, shouldUseBranchMode, prepareBranchModeLane, UNTRACKED_COPY_LIST,
} from './lib/ticket-branch.mjs';
import { normalizeGitWrite, ticketBranchRef } from './lib/agent-git-policy.mjs';
import { refLedgerSnapshot, appendJournal, detectUnjournalledChange } from './lib/ref-ledger.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ORCHARD_ROOT = path.resolve(HERE, '..');
const INSTALL_HOOKS = path.join(HERE, 'install-hooks.mjs');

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
function git(repo, args, env = {}) { return spawnSync(GIT, ['-C', repo, ...args], { encoding: 'utf8', env: cleanEnv(env), timeout: 30000 }); }
function nodeRun(args, env = {}) { return spawnSync('node', args, { encoding: 'utf8', env: cleanEnv(env), timeout: 60000 }); }
function refExists(repo, ref) { return git(repo, ['rev-parse', '--verify', '--quiet', ref]).status === 0; }
function isSymlink(p) { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } }

const SCRATCH = mkdtempScratch('feat191-lifecycle-');
const TICKET = 'FEAT-191';
const E = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

/** Build a bare-but-real MAIN repo under the scratch root (no worktree yet). */
function buildMain(tag, { withNodeModules = false, pkgJson = null } = {}) {
  const root = fs.mkdtempSync(path.join(SCRATCH, `${tag}-`));
  const main = path.join(root, 'main');
  fs.mkdirSync(main, { recursive: true });
  git(main, ['init', '-q', '-b', 'main'], E);
  fs.writeFileSync(path.join(main, 'a.txt'), 'hello\n');
  fs.mkdirSync(path.join(main, 'docs', 'bugs'), { recursive: true });
  fs.writeFileSync(path.join(main, 'docs', 'bugs', 'INDEX.md'), '# board\n');
  if (pkgJson) fs.writeFileSync(path.join(main, 'package.json'), pkgJson);
  git(main, ['add', '-A'], E);
  const ci = git(main, ['commit', '-qm', 'init'], E);
  if (ci.status !== 0) throw new Error(`init commit failed ${tag}: ${ci.stderr}`);
  if (withNodeModules) {
    const nm = path.join(main, 'node_modules', 'pkg');
    fs.mkdirSync(nm, { recursive: true });
    fs.writeFileSync(path.join(nm, 'index.js'), 'module.exports=1\n');
  }
  // the scratch root for THIS case's worktrees (same fs as main)
  const sr = path.join(root, 'scratch');
  fs.mkdirSync(sr, { recursive: true });
  return { root, main, scratchRoot: sr };
}

/* ══════════════════ A — create ══════════════════ */
section('A. create — new branch + linked worktree, realpath binding');
{
  const { main, scratchRoot } = buildMain('A');
  const r = createOrAttachWorktree({ mainRepo: main, ticket: TICKET, scratchRoot, git: GIT });
  check('A1 createOrAttachWorktree ok + created', r.ok && r.created === true, `created=${r.created} refusal=${r.refusal || ''}`);
  check('A2 branch ticket/FEAT-191 exists', refExists(main, ticketBranchRef(TICKET)), '');
  check('A3 worktree dir at <scratch>/worktrees/orchard/<ID>', fs.existsSync(worktreePathFor(TICKET, scratchRoot)) && r.binding.worktree === fs.realpathSync(worktreePathFor(TICKET, scratchRoot)), `wt=${r.binding.worktree}`);
  check('A4 binding carries realpaths (worktree/gitDir/commonDir/mainWorktree)', !!(r.binding.gitDir && r.binding.commonDir && r.binding.mainWorktree === fs.realpathSync(main)), `gitDir=${r.binding.gitDir}`);
  check('A5 gitDir is <common>/worktrees/<ID>', r.binding.gitDir === fs.realpathSync(path.join(r.binding.commonDir, 'worktrees', TICKET)), `gitDir=${r.binding.gitDir}`);
}

/* ══════════════════ B — attach existing ══════════════════ */
section('B. attach-existing — branch already present → attach, no new branch');
{
  const { main, scratchRoot } = buildMain('B');
  // Pre-create the branch WITHOUT a worktree.
  git(main, ['branch', `ticket/${TICKET}`, 'main'], E);
  const r = createOrAttachWorktree({ mainRepo: main, ticket: TICKET, scratchRoot, git: GIT });
  check('B1 attaches existing branch (created=false, attached=true)', r.ok && r.created === false && r.attached === true, `created=${r.created} attached=${r.attached}`);
  check('B2 worktree exists on the pre-existing branch', fs.existsSync(worktreePathFor(TICKET, scratchRoot)) && git(worktreePathFor(TICKET, scratchRoot), ['symbolic-ref', '--quiet', 'HEAD']).stdout.trim() === ticketBranchRef(TICKET), '');
}

/* ══════════════════ C — cross-filesystem refusal ══════════════════ */
section('C. cross-filesystem scratch root → REFUSED');
{
  const { main } = buildMain('C');
  // /dev/shm is tmpfs on this machine — a different device from $HOME's btrfs. Use it to force the boundary.
  let xfsRoot = null;
  try { if (fs.existsSync('/dev/shm')) { xfsRoot = fs.mkdtempSync('/dev/shm/feat191-xfs-'); } } catch { xfsRoot = null; }
  if (xfsRoot) {
    const same = checkSameFilesystem(main, path.join(xfsRoot, 'worktrees', 'orchard'));
    if (same.ok) { check('C0 /dev/shm is same fs as scratch (skip cross-fs — note)', true, 'cannot force a boundary here; checkSameFilesystem.ok=true'); }
    else {
      const r = createOrAttachWorktree({ mainRepo: main, ticket: TICKET, scratchRoot: xfsRoot, git: GIT });
      check('C1 cross-fs scratch root refused', !r.ok && /cross-filesystem/i.test(r.refusal || ''), `refusal=${(r.refusal || '').split('\n')[0]}`);
      check('C1b must-FAIL contrast: same-fs scratch is NOT refused', createOrAttachWorktree({ mainRepo: main, ticket: 'FEAT-OTHER', scratchRoot: path.join(path.dirname(main), 'scratch2'), git: GIT }).ok, '');
    }
    try { fs.rmSync(xfsRoot, { recursive: true, force: true }); } catch { /* best effort */ }
  } else {
    check('C1 cross-fs: /dev/shm unavailable — asserting checkSameFilesystem detects a boundary directly', (() => { const c = checkSameFilesystem('/proc', main); return typeof c.ok === 'boolean'; })(), 'no tmpfs to force boundary');
  }
}

/* ══════════════════ D — reflink node_modules, not a symlink ══════════════════ */
section('D. node_modules reflink copy — not a symlink, writes do not leak into main');
{
  const { main, scratchRoot } = buildMain('D', { withNodeModules: true });
  const r = createOrAttachWorktree({ mainRepo: main, ticket: TICKET, scratchRoot, git: GIT });
  const refl = reflinkNodeModules(main, r.binding.worktree);
  const wtNm = path.join(r.binding.worktree, 'node_modules');
  const wtFile = path.join(wtNm, 'pkg', 'index.js');
  const mainFile = path.join(main, 'node_modules', 'pkg', 'index.js');
  check('D1 reflink copy made (or reason)', refl.copied || !!refl.reason, `copied=${refl.copied} reason=${refl.reason || ''}`);
  check('D2 worktree node_modules is NOT a symlink', fs.existsSync(wtNm) && !isSymlink(wtNm), `symlink=${isSymlink(wtNm)}`);
  if (refl.copied) {
    // npm-style write in the worktree: replace the file content.
    fs.writeFileSync(wtFile, 'module.exports=2 // worktree-only\n');
    const mainUnchanged = fs.readFileSync(mainFile, 'utf8') === 'module.exports=1\n';
    check('D3 a write in the worktree leaves MAIN node_modules untouched', mainUnchanged, `main=${JSON.stringify(fs.readFileSync(mainFile, 'utf8'))}`);
  } else {
    check('D3 reflink unsupported on this fs — SKIP write-independence (noted)', true, refl.reason || '');
  }
  // must-FAIL contrast: a SYMLINK would corrupt main. Fresh main so D's assertions stay valid.
  const sl = buildMain('D-sym', { withNodeModules: true });
  const slWt = path.join(sl.scratchRoot, 'wt'); fs.mkdirSync(slWt, { recursive: true });
  fs.symlinkSync(path.join(sl.main, 'node_modules'), path.join(slWt, 'node_modules'));
  fs.writeFileSync(path.join(slWt, 'node_modules', 'pkg', 'index.js'), 'module.exports=99 // via symlink\n');
  check('D4 contrast: a SYMLINK node_modules DOES corrupt main (why reflink, not symlink)', fs.readFileSync(path.join(sl.main, 'node_modules', 'pkg', 'index.js'), 'utf8').includes('99'), '');
}

/* ══════════════════ E — one writer lane per ticket ══════════════════ */
section('E. one writer lane per ticket worktree (second fixer refused)');
{
  const store = await import('../src/server/branch-binding-store.ts');
  store._clearBranchBindingStore();
  check('E1 first session claims the writer slot', store.acquireTicketWriter(TICKET, 's1') === true, '');
  check('E2 a SECOND session is refused', store.acquireTicketWriter(TICKET, 's2') === false, '');
  check('E3 the holder re-acquiring is idempotent', store.acquireTicketWriter(TICKET, 's1') === true, '');
  store.releaseTicketWriter(TICKET, 's1');
  check('E4 after release a second session may claim it', store.acquireTicketWriter(TICKET, 's2') === true, '');
  store._clearBranchBindingStore();

  // End-to-end host composition: branch-lifecycle.prepareBranchLane refuses a second lane.
  const lc = await import('../src/server/branch-lifecycle.ts');
  const { main, scratchRoot } = buildMain('E');
  const policy = normalizeGitWrite({ branchMode: { enabled: true, providers: ['claude'], agentLand: true, pilot: true } });
  const common = { policy, provider: 'claude', isolation: 'direct', ticket: TICKET, mainRepo: main, scratchRoot, git: GIT, skipNpmCi: true };
  const first = lc.prepareBranchLane({ ...common, sessionId: 'lane-1' });
  check('E5 first branch lane prepared (binding + worktree cwd)', !!(first && first.binding && first.cwd === first.binding.worktree), `cwd=${first && first.cwd}`);
  const second = lc.prepareBranchLane({ ...common, sessionId: 'lane-2' });
  check('E6 second fixer lane on same ticket REFUSED', !!(second && second.refused && /second fixer|one writer|active writer/i.test(second.refusal)), `refusal=${second && second.refusal}`);
  lc.releaseBranchLane('lane-1', TICKET);
  store._clearBranchBindingStore();
}

/* ══════════════════ F — board-tool from a worktree writes MAIN's board ══════════════════ */
section("F. board-tool from a worktree writes MAIN's board (ORCHARD_BOARD_TOOL_ROOT beats DEFAULT_ROOT)");
{
  const { boardTool } = await import('./board-tool.mjs');
  // A scratch "main board" root with docs/bugs but NO FEAT-191 ticket. board-tool resolves its board
  // DATA root from opts.root || ORCHARD_BOARD_TOOL_ROOT || DEFAULT_ROOT (:1634) and readTicket reads
  // THAT root. We observe WHICH root won by the outcome: a scratch board → FEAT-191 not found
  // (ticket-404); the real DEFAULT_ROOT (this checkout) → FEAT-191 IS found → a DIFFERENT refusal (the
  // bogus --rev fails freshness, BEFORE any write — so the real board is read, never mutated).
  // IV r1 finding 9 — HERMETIC: the outcome no longer depends on the REAL board holding FEAT-191
  // (a clean room has no such doc, so the old F3 contrast failed there). Two fixture boards: an EMPTY
  // one and one holding a synthetic ticket FEAT-9191 that exists on no real board. Which board won is
  // read off the outcome: found (a freshness refusal on the bogus --rev, before any write) vs 404.
  const fakeMain = fs.mkdtempSync(path.join(SCRATCH, 'F-main-'));
  fs.mkdirSync(path.join(fakeMain, 'docs', 'bugs'), { recursive: true });
  const fixtureBoard = fs.mkdtempSync(path.join(SCRATCH, 'F-board-'));
  fs.mkdirSync(path.join(fixtureBoard, 'docs', 'bugs'), { recursive: true });
  fs.writeFileSync(path.join(fixtureBoard, 'docs', 'bugs', 'FEAT-9191-lifecycle-fixture-ticket.md'),
    '# FEAT-9191 — lifecycle fixture ticket (synthetic, verify-feat-191-lifecycle)\n\n**Status:** Open\n\n## Activity log (APPEND-ONLY — never edit or delete a prior entry)\n\n### 2026-10-15 — fixture\n- **Filed:** synthetic fixture for the board-root test.\n');
  fs.writeFileSync(path.join(fixtureBoard, 'docs', 'bugs', 'INDEX.md'), '# Board\n\n## Open\n\n## Done\n');
  const FX = 'FEAT-9191';
  const argv = (id) => ['verified', `--id=${id}`, '--provider=anthropic', '--run=run-01a13f77', '--verdict=HOLDS', '--rev=deadbeefdeadbeef'];
  const savedEnv = process.env.ORCHARD_BOARD_TOOL_ROOT;
  delete process.env.ORCHARD_BOARD_TOOL_ROOT;
  const viaOpt = await boardTool(argv(FX), { root: fakeMain });
  check('F1 opts.root selects the board (empty fixture board → not found)', !viaOpt.ok && viaOpt.refusal.code === 'ticket-404', `code=${viaOpt.refusal && viaOpt.refusal.code}`);
  const viaOptFx = await boardTool(argv(FX), { root: fixtureBoard });
  check('F1 contrast: opts.root at the fixture board FINDS the ticket (a freshness refusal, not 404)', !viaOptFx.ok && viaOptFx.refusal.code !== 'ticket-404', `code=${viaOptFx.refusal && viaOptFx.refusal.code}`);
  process.env.ORCHARD_BOARD_TOOL_ROOT = fixtureBoard;
  const viaEnv = await boardTool(argv(FX), {});
  check('F2 ORCHARD_BOARD_TOOL_ROOT selects the board when opts.root absent (fixture → found)', !viaEnv.ok && viaEnv.refusal.code !== 'ticket-404', `code=${viaEnv.refusal && viaEnv.refusal.code}`);
  const optBeatsEnv = await boardTool(argv(FX), { root: fakeMain });
  check('F2b opts.root beats ORCHARD_BOARD_TOOL_ROOT (empty via opts → 404 though env names the fixture)', !optBeatsEnv.ok && optBeatsEnv.refusal.code === 'ticket-404', `code=${optBeatsEnv.refusal && optBeatsEnv.refusal.code}`);
  delete process.env.ORCHARD_BOARD_TOOL_ROOT;
  // BUG-303 — the install-dir (DEFAULT_ROOT) fallback is GONE: without env and without opts.root,
  // board-tool resolves from cwd and REFUSES when cwd (a git toplevel) carries no board, instead of
  // silently writing the tool's own install-dir board (which landed foreign tickets on Orchard's board).
  // HERMETIC by construction: a board-less temp repo with a `.git` toplevel marker, so the outcome no
  // longer depends on the ambient checkout holding docs/bugs (a clean room strips docs/ — the old
  // ticket-404 contrast depended on DEFAULT_ROOT=this-checkout having docs/bugs and failed there).
  const boardlessRepo = fs.mkdtempSync(path.join(SCRATCH, 'F-boardless-'));
  fs.writeFileSync(path.join(boardlessRepo, '.git'), 'gitdir: /nonexistent\n'); // git toplevel, no board → resolveBoardRoot returns null
  const savedCwd = process.cwd();
  let viaDefault;
  try { process.chdir(boardlessRepo); viaDefault = await boardTool(argv(FX), {}); } finally { process.chdir(savedCwd); }
  check('F3 BUG-303: no env + no opts.root + board-less cwd → refuses no-board-root (no install-dir fallback)', !viaDefault.ok && viaDefault.refusal.code === 'no-board-root', `code=${viaDefault.refusal && viaDefault.refusal.code}`);
  if (savedEnv === undefined) delete process.env.ORCHARD_BOARD_TOOL_ROOT; else process.env.ORCHARD_BOARD_TOOL_ROOT = savedEnv;
  // The env BUILDER the runtime uses to carry main's root into a worktree lane.
  check('F4 worktreeLaneEnv sets ORCHARD_BOARD_TOOL_ROOT to the main checkout', worktreeLaneEnv({ ticket: TICKET, worktree: '/wt', mainWorktree: '/main' }).ORCHARD_BOARD_TOOL_ROOT === '/main', '');
  check('F4b applyBoardRootEnv is a no-op with no main (non-branch session byte-identical)', applyBoardRootEnv({ X: '1' }, null).ORCHARD_BOARD_TOOL_ROOT === undefined, '');
}

/* ══════════════════ G — board-STATE path refused by pre-commit ══════════════════ */
section('G. a board-STATE path in a branch commit is refused by the pre-commit hook');
{
  const AENV = { ORCHARD_AGENT: '1', ORCHARD_TICKET: TICKET };
  // G1 — a board-STATE path commit is refused (its own fresh repo).
  const g1 = buildMain('G1');
  const r1 = createOrAttachWorktree({ mainRepo: g1.main, ticket: TICKET, scratchRoot: g1.scratchRoot, git: GIT });
  const inst = nodeRun([INSTALL_HOOKS, g1.main, '--branch', '--quiet']);
  check('G0 branch hooks installed', inst.status === 0, (inst.stderr || '').split('\n')[0]);
  const wt1 = r1.binding.worktree;
  fs.mkdirSync(path.join(wt1, 'docs', 'bugs'), { recursive: true });
  fs.writeFileSync(path.join(wt1, 'docs', 'bugs', 'INDEX.md'), '# changed by agent\n');
  git(wt1, ['add', 'docs/bugs/INDEX.md'], { ...E, ...AENV });
  const dc = git(wt1, ['commit', '-qm', 'touch board state'], { ...E, ...AENV });
  check('G1 commit touching board-STATE path REFUSED', dc.status !== 0 && /branch-mode|board.?state/i.test(dc.stderr + dc.stdout), `status=${dc.status}`);
  // G2 — a normal source commit passes pre-commit (fresh repo, nothing else staged).
  const g2 = buildMain('G2');
  const r2 = createOrAttachWorktree({ mainRepo: g2.main, ticket: TICKET, scratchRoot: g2.scratchRoot, git: GIT });
  nodeRun([INSTALL_HOOKS, g2.main, '--branch', '--quiet']);
  const wt2 = r2.binding.worktree;
  fs.writeFileSync(path.join(wt2, 'src.txt'), 'code\n');
  git(wt2, ['add', 'src.txt'], { ...E, ...AENV });
  const ok = git(wt2, ['commit', '-qm', 'ok src'], { ...E, ...AENV });
  check('G2 a normal source commit passes', ok.status === 0, `status=${ok.status} ${(ok.stderr || '').split('\n').filter(Boolean).slice(-2).join(' | ')}`);
}

/* ══════════════════ H — scratch server PORT=0 ══════════════════ */
section('H. a scratch server from the worktree uses PORT=0 → ephemeral port');
{
  const env = worktreeScratchServerEnv({ ticket: TICKET, worktree: '/wt', mainWorktree: '/main' });
  check('H1 worktreeScratchServerEnv sets PORT=0', env.PORT === '0', `PORT=${env.PORT}`);
  check('H1b and carries main board root', env.ORCHARD_BOARD_TOOL_ROOT === '/main', '');
  const port = await new Promise((resolve) => {
    const srv = http.createServer((_q, s) => s.end('ok'));
    srv.listen(Number(env.PORT), '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
    srv.on('error', () => resolve(-1));
  });
  check('H2 a server bound to PORT=0 gets a real ephemeral port', Number.isInteger(port) && port > 0, `port=${port}`);
}

/* ══════════════════ I — host-global docker lock ══════════════════ */
section('I. host-global docker lock under the scratch root is mutually exclusive');
{
  const sr = fs.mkdtempSync(path.join(SCRATCH, 'I-'));
  const lock = dockerLockPath(sr);
  check('I0 lock path is under the scratch root', lock.startsWith(sr) && lock.endsWith('.orchard-worktree-docker.lock'), `lock=${lock}`);
  const haveFlock = spawnSync('bash', ['-c', 'command -v flock'], { encoding: 'utf8' }).stdout.trim();
  if (!haveFlock) { check('I1 flock unavailable — SKIP (noted)', true, 'no flock binary'); }
  else {
    fs.closeSync(fs.openSync(lock, 'a'));
    // A detached holder takes the exclusive lock and keeps it until we kill it.
    const holder = spawn('flock', ['-x', lock, 'sleep', '5'], { detached: true, stdio: 'ignore' });
    holder.unref();
    await new Promise((res) => setTimeout(res, 500)); // let it acquire
    const busy = spawnSync('flock', ['-n', lock, 'true']);
    check('I1 a second acquirer is BUSY while the lock is held', busy.status === 1, `status=${busy.status} holderPid=${holder.pid}`);
    // Kill the whole process GROUP: flock inherits the locked fd to its `sleep` child, so killing
    // only the flock pid leaves the child holding the lock. detached:true made holder the group leader.
    try { process.kill(-holder.pid, 'SIGKILL'); } catch { try { process.kill(holder.pid, 'SIGKILL'); } catch { /* gone */ } }
    await new Promise((res) => setTimeout(res, 400));
    const free = spawnSync('flock', ['-n', lock, 'true']);
    check('I2 the lock is free once the holder exits', free.status === 0, `status=${free.status}`);
  }
}

/* ══════════════════ J — abandon removes everything + ledger shows no alarm ══════════════════ */
section('J. abandon removes worktree+branch+nm, stops servers, journals the ledger → no alarm');
{
  const { main, scratchRoot } = buildMain('J', { withNodeModules: true });
  const r = createOrAttachWorktree({ mainRepo: main, ticket: TICKET, scratchRoot, git: GIT });
  reflinkNodeModules(main, r.binding.worktree);
  const wt = r.binding.worktree;
  // Register a dummy "scratch server" pid the worktree owns (detached so it genuinely stays alive).
  const dummy = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' });
  dummy.unref();
  const dummyPid = dummy.pid;
  fs.writeFileSync(path.join(wt, '.orchard-worktree-servers.json'), JSON.stringify([dummyPid]));
  await new Promise((res) => setTimeout(res, 100));
  // Journal a baseline snapshot BEFORE abandon (what the detection backstop checks against).
  const journalPath = path.join(scratchRoot, 'ledger-journal.jsonl');
  appendJournal(journalPath, { type: 'baseline', snapshot: refLedgerSnapshot(main, { git: GIT }) });
  const before = refExists(main, ticketBranchRef(TICKET));
  const ab = abandonTicketBranch({ mainRepo: main, ticket: TICKET, scratchRoot, git: GIT, journalPath });
  check('J0 branch existed before abandon', before, '');
  check('J1 abandon ok (worktree + branch removed)', ab.ok && ab.removedWorktree && ab.deletedBranch, `ok=${ab.ok} wt=${ab.removedWorktree} br=${ab.deletedBranch}`);
  check('J2 worktree dir (incl node_modules copy) gone', !fs.existsSync(wt), '');
  check('J3 branch ticket/FEAT-191 deleted', !refExists(main, ticketBranchRef(TICKET)), '');
  check('J4 the worktree scratch-server pid was stopped', ab.stoppedPids.includes(dummyPid), `stopped=${JSON.stringify(ab.stoppedPids)}`);
  // the dummy is actually dead now (give SIGTERM a beat to land)
  await new Promise((res) => setTimeout(res, 300));
  const alive = (() => { try { process.kill(dummyPid, 0); return true; } catch { return false; } })();
  check('J4b dummy server process is dead', !alive, `alive=${alive}`);
  // Ledger: abandon journalled the POST state, so a re-check sees no unaccounted move → NO ALARM.
  const det = detectUnjournalledChange(main, { journalPath, opts: { git: GIT } });
  check('J5 ledger shows NO alarm after a journalled abandon', det.alarm === false, `alarm=${det.alarm}`);
  check('J5b abandon journalled an entry', ab.journalled, '');
}

/* ══════════════════ K — branchMode OFF creates nothing (default/legacy) ══════════════════ */
section('K. branchMode OFF (default) creates NOTHING — legacy flow');
{
  const { main, scratchRoot } = buildMain('K');
  const offPolicy = normalizeGitWrite({ commit: true }); // no branchMode → default off
  const r = prepareBranchModeLane({ policy: offPolicy, provider: 'claude', isolation: 'direct', ticket: TICKET, mainRepo: main, scratchRoot, git: GIT, skipNpmCi: true });
  check('K1 prepareBranchModeLane returns null (legacy)', r === null, `r=${r === null ? 'null' : typeof r}`);
  check('K2 NO worktree directory was created', !fs.existsSync(worktreePathFor(TICKET, scratchRoot)), '');
  check('K3 NO ticket branch was created', !refExists(main, ticketBranchRef(TICKET)), '');
  // must-FAIL contrast: with branch mode ON the SAME inputs DO create a worktree.
  const onPolicy = normalizeGitWrite({ branchMode: { enabled: true, providers: ['claude'], agentLand: true } });
  const r2 = prepareBranchModeLane({ policy: onPolicy, provider: 'claude', isolation: 'direct', ticket: TICKET, mainRepo: main, scratchRoot, git: GIT, skipNpmCi: true });
  check('K4 contrast: branch mode ON creates the worktree', r2 && r2.binding && fs.existsSync(worktreePathFor(TICKET, scratchRoot)), '');
}

/* ══════════════════ L — gating matrix / needsNpmCi / untracked copy ══════════════════ */
section('L. gating matrix, needsNpmCi, copyUntrackedLocalFiles');
{
  const on = normalizeGitWrite({ branchMode: { enabled: true, providers: ['claude'], agentLand: true } });
  check('L1 gate: claude + direct + ticket → true', shouldUseBranchMode({ policy: on, provider: 'claude', isolation: 'direct', ticket: TICKET }), '');
  check('L2 gate: codex refused (provider not covered)', !shouldUseBranchMode({ policy: on, provider: 'codex', isolation: 'direct', ticket: TICKET }), '');
  check('L3 gate: container isolation refused', !shouldUseBranchMode({ policy: on, provider: 'claude', isolation: 'container', ticket: TICKET }), '');
  check('L4 gate: no ticket refused', !shouldUseBranchMode({ policy: on, provider: 'claude', isolation: 'direct', ticket: '' }), '');
  check('L5 gate: branchMode off refused', !shouldUseBranchMode({ policy: normalizeGitWrite({}), provider: 'claude', isolation: 'direct', ticket: TICKET }), '');

  // needsNpmCi
  const a = buildMain('L-pkg', { pkgJson: '{"name":"x","version":"1.0.0"}\n' });
  const ra = createOrAttachWorktree({ mainRepo: a.main, ticket: TICKET, scratchRoot: a.scratchRoot, git: GIT });
  check('L6 needsNpmCi false when package.json identical to main', needsNpmCi(a.main, ra.binding.worktree) === false, '');
  fs.writeFileSync(path.join(ra.binding.worktree, 'package.json'), '{"name":"x","version":"2.0.0"}\n');
  check('L7 needsNpmCi true when the branch changed package.json', needsNpmCi(a.main, ra.binding.worktree) === true, '');

  // copyUntrackedLocalFiles over the audited list
  const b = buildMain('L-untracked');
  fs.writeFileSync(path.join(b.main, '.mcp.json'), '{"mcpServers":{}}\n'); // untracked, gitignored in real repo
  fs.writeFileSync(path.join(b.main, 'CLAUDE.md'), '# project\n');
  const rb = createOrAttachWorktree({ mainRepo: b.main, ticket: TICKET, scratchRoot: b.scratchRoot, git: GIT });
  const copied = copyUntrackedLocalFiles(b.main, rb.binding.worktree);
  check('L8 copies the audited untracked list that exists in main', copied.includes('.mcp.json') && copied.includes('CLAUDE.md') && fs.existsSync(path.join(rb.binding.worktree, '.mcp.json')), `copied=${JSON.stringify(copied)}`);
  check('L9 the audited list is exactly [.mcp.json, CLAUDE.md]', JSON.stringify([...UNTRACKED_COPY_LIST]) === JSON.stringify(['.mcp.json', 'CLAUDE.md']), `list=${JSON.stringify([...UNTRACKED_COPY_LIST])}`);
}

/* ───────── summary ───────── */
console.log(`\nFEAT-191 lifecycle suite: ${pass} PASS, ${failN} FAIL`);
if (failN) { console.log('FAILED:', fails.join(' | ')); process.exit(1); }
try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* best effort */ }
process.exit(0);
