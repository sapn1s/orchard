#!/usr/bin/env node
/**
 * verify-feat-191-branch-mode.mjs — FEAT-191 Phase-1 (C1) persistent suite: per-ticket branch mode.
 *
 * Covers the Phase-1 bullets of the §7 proof bar. Every guarantee is shown with a MUST-FAIL
 * baseline that is a CONSTRUCTED, reproducible pre-change state (never a moving ref):
 *   · PURE POLICY (decideByTarget / decidePush / decideTicketWrite): the branch arm fires IFF the
 *     host-recorded branch binding is present. With NO binding (the pre-pilot / non-branch state)
 *     the identical write is allowed (legacy 'scratch' behaviour) — that is the non-vacuity proof:
 *     revert the arm and the "refused" assertion reddens. WITH the binding it is refused.
 *   · GIT-LEVEL (reference-transaction + pre-commit hooks over REAL git): the attack is run with the
 *     hooks ABSENT (the ref moves — the escape) and then INSTALLED (refused / ref unmoved).
 *
 * Fixtures are throwaway git repos under the scratch root (never this checkout); the suite makes
 * NO git write to the real repo. It runs host-side (the verify-feat-170-candidates pattern) and is
 * confined-runner compatible. Exit 0 = all PASS. Observed values are printed (WA §C).
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempScratch } from './lib/scratch.mjs';
import {
  decideByTarget, decidePush, decideTicketWrite, normalizeGitWrite, validatePolicyInput,
  branchModeActive, branchModeCoversProvider, isBoardStatePath, effectiveGitPermission, ticketBranchRef,
} from './lib/agent-git-policy.mjs';
import { refLedgerSnapshot, diffRefLedger } from './lib/ref-ledger.mjs';
import { REF_TX_MARKER, BRANCH_PRECOMMIT_MARKER } from './lib/branch-hooks.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ORCHARD_ROOT = path.resolve(HERE, '..');
const INSTALL_HOOKS = path.join(HERE, 'install-hooks.mjs');
const REF_TX_CHECKER_ABS = path.join(HERE, 'reference-transaction-check.mjs');

let pass = 0; let failN = 0; const fails = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS  ${name}${detail ? `  — ${detail}` : ''}`); }
  else { failN++; fails.push(name); console.log(`  FAIL  ${name}${detail ? `  — ${detail}` : ''}`); }
}
function section(s) { console.log(`\n== ${s} ==`); }

/** Resolve the REAL git, with any session git-shim dir stripped from PATH (the shim consults the
 * host and is not available/appropriate for throwaway fixtures — the confined runner strips it the
 * same way). All fixture git, the hooks they fire, and install-hooks run with this shim-free PATH,
 * so nested git/node inside the hooks and checkers is the real binary too. Fixtures are scratch
 * repos only; the real repo is never a git target. */
const SHIM_DIR = process.env.ORCHARD_GIT_SHIM_DIR || null;
const CLEAN_PATH = (process.env.PATH || '').split(path.delimiter).filter((p) => p && p !== SHIM_DIR).join(path.delimiter);
function cleanEnv(env = {}) { return { ...process.env, ...env, PATH: CLEAN_PATH }; }
const GIT = (() => { const r = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8', env: cleanEnv() }); return (r.stdout || 'git').trim(); })();
function nodeRun(args, env = {}) { return spawnSync('node', args, { encoding: 'utf8', env: cleanEnv(env), timeout: 60000 }); }
function git(repo, args, env = {}) {
  return spawnSync(GIT, ['-C', repo, ...args], { encoding: 'utf8', env: cleanEnv(env), timeout: 30000 });
}
function gitAbs(cwd, args, env = {}) { // invoke by absolute path, cwd not -C (for GIT_DIR etc. tests)
  return spawnSync(GIT, args, { encoding: 'utf8', cwd, env: cleanEnv(env), timeout: 30000 });
}
function refOid(repo, ref) { const r = git(repo, ['rev-parse', '--verify', '--quiet', ref]); return (r.status === 0 ? r.stdout.trim() : null); }

const SCRATCH = mkdtempScratch('feat191-verify-').dir ?? mkdtempScratch('feat191-verify-');
const scratchPath = typeof SCRATCH === 'string' ? SCRATCH : SCRATCH.dir;
const TICKET = 'FEAT-191';
const BRANCH = ticketBranchRef(TICKET); // refs/heads/ticket/FEAT-191

/** Build a main repo + a linked ticket worktree under the scratch root. Returns paths + binding. */
function buildRepo(tag, { installHooks = false } = {}) {
  const root = fs.mkdtempSync(path.join(scratchPath, `${tag}-`));
  const main = path.join(root, 'main');
  fs.mkdirSync(main, { recursive: true });
  const E = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  git(main, ['init', '-q', '-b', 'main'], E);
  fs.writeFileSync(path.join(main, 'a.txt'), 'hello\n');
  fs.mkdirSync(path.join(main, 'docs', 'bugs'), { recursive: true });
  fs.writeFileSync(path.join(main, 'docs', 'bugs', 'INDEX.md'), '# board\n');
  git(main, ['add', '-A'], E);
  const ci = git(main, ['commit', '-qm', 'init'], E);
  if (ci.status !== 0) throw new Error(`init commit failed for ${tag}: ${ci.stderr || ci.stdout}`);
  const wt = path.join(root, 'worktrees', TICKET);
  const wtr = git(main, ['worktree', 'add', '-q', '-b', `ticket/${TICKET}`, wt, 'main'], E);
  if (wtr.status !== 0) throw new Error(`worktree add failed for ${tag}: ${wtr.stderr || wtr.stdout}`);
  if (installHooks) {
    const r = nodeRun([INSTALL_HOOKS, main, '--branch', '--quiet']);
    if (r.status !== 0) throw new Error(`install-hooks --branch failed for ${tag}: ${r.stderr || r.stdout}`);
  }
  const commonDir = fs.realpathSync(git(main, ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim());
  const binding = { ticket: TICKET, worktree: fs.realpathSync(wt), gitDir: fs.realpathSync(path.join(commonDir, 'worktrees', TICKET)), commonDir, mainWorktree: fs.realpathSync(main) };
  return { root, main: fs.realpathSync(main), wt: fs.realpathSync(wt), commonDir, binding, E };
}

/* ══════════════════ PART A — pure policy (binding absent → allow, present → refuse) ══════════════════ */
section('A. Pure policy — decideTicketWrite / decideByTarget / decidePush');
{
  const r = buildRepo('A');
  const policy = normalizeGitWrite({ branchMode: { enabled: true, providers: ['claude'], agentLand: true, pilot: true } });
  const projBranch = { id: 'p', name: 'orchard', commonDir: r.commonDir, localRemotes: [], networkRemotes: [], tree: r.main, policy, timedGrantLive: false, branchBinding: r.binding };
  const projNoBind = { ...projBranch, branchBinding: null }; // the pre-pilot / legacy state
  const call = (projects, argv, target) => decideByTarget({ argv, target, sessionProjectId: 'p', projects });

  // Target resolved as the MAIN worktree (a `git -C <main> commit`).
  const mainTarget = { resolvedVerb: true, verb: 'commit', commonDir: r.commonDir, toplevel: r.main, cwd: r.main };
  const wtTarget = { resolvedVerb: true, verb: 'commit', commonDir: r.commonDir, toplevel: r.wt, cwd: r.wt };

  const aMain = call([projBranch], ['commit', '-m', 'x'], mainTarget);
  const bMain = call([projNoBind], ['commit', '-m', 'x'], mainTarget);
  check('A1 commit in MAIN worktree refused (binding present)', aMain.refusal && /branch-mode/.test(aMain.refusal), `refusal=${aMain.refusal ? aMain.refusal.split('\n')[0] : 'null'}`);
  check('A1 must-FAIL: same commit ALLOWED with no binding (legacy)', !bMain.refusal, `refusal=${bMain.refusal ? 'set' : 'null'}`);

  const aWt = call([projBranch], ['commit', '-m', 'x'], wtTarget);
  check('A2 commit in OWN worktree allowed, gated on the worktree', !aWt.refusal && aWt.gateRepo === r.wt, `gateRepo=${aWt.gateRepo}`);

  for (const v of ['checkout', 'switch', 'branch', 'stash', 'config', 'remote', 'worktree', 'gc', 'repack', 'pack-refs', 'tag', 'fetch', 'pull', 'submodule', 'update-ref']) {
    const d = decideTicketWrite({ session: r.binding, verb: v, argv: [v], toplevel: r.wt });
    check(`A3 verb "${v}" refused (not in allow-list)`, !d.allow && d.reason === 'branch-mode', '');
  }
  for (const [argv, label] of [[['checkout', '-b', 'x'], 'checkout -b'], [['checkout', '-B', 'x'], 'checkout -B'], [['checkout', '--detach'], 'checkout --detach'], [['checkout', 'deadbeef'], 'checkout <sha>']]) {
    const d = decideTicketWrite({ session: r.binding, verb: 'checkout', argv, toplevel: r.wt });
    check(`A3 ${label} refused`, !d.allow, '');
  }

  // Push — scratch→scratch still refused (branch arm precedes the scratch exemption in decidePush).
  const scratchRemote = path.join(r.root, 'remote.git');
  gitAbs(r.root, ['init', '-q', '--bare', scratchRemote]);
  const pushB = decidePush({ source: { commonDir: r.commonDir, cwd: r.wt, toplevel: r.wt }, url: scratchRemote, projects: [projBranch], sessionProjectId: 'p', verb: 'push' });
  const pushN = decidePush({ source: { commonDir: r.commonDir, cwd: r.wt, toplevel: r.wt }, url: scratchRemote, projects: [projNoBind], sessionProjectId: 'p', verb: 'push' });
  check('A4 push scratch→scratch refused (binding present)', !!pushB.refusal && /never pushes/.test(pushB.refusal), `${pushB.refusal ? pushB.refusal.split('\n')[0] : 'null'}`);
  // FEAT-191 Phase 5 (resume safety) — a WORKTREE push with NO host binding no longer falls through
  // to the scratch exemption: it fails closed. (Was previously a must-FAIL baseline asserting it was
  // allowed; phase 5 closes exactly that fall-open — see verify-feat-191-metrics.mjs Part D.)
  check('A4 no-binding worktree push FAILS CLOSED (phase 5)', !!pushN.refusal && /resume safety|branch binding/.test(pushN.refusal), `refusal=${pushN.refusal ? pushN.refusal.split('\n')[0] : 'null'}`);
  // must-FAIL baseline: the IDENTICAL scratch→scratch push is ALLOWED when the project is NOT a
  // branch-mode project (plain scoped grant, scratch exemption) — so the refusal above is the
  // branch-mode-no-binding guard, not a generic push refusal.
  const projOff = { ...projNoBind, policy: normalizeGitWrite({ commit: true, push: true, scope: null }) };
  const pushOff = decidePush({ source: { commonDir: r.commonDir, cwd: r.wt, toplevel: r.wt }, url: scratchRemote, projects: [projOff], sessionProjectId: 'p', verb: 'push' });
  check('A4 must-FAIL: identical push ALLOWED with branch mode OFF (scratch exemption)', !pushOff.refusal, `refusal=${pushOff.refusal ? 'set' : 'null'}`);

  // rebase/merge main allowed; a foreign operand refused.
  check('A5 rebase main allowed', decideTicketWrite({ session: r.binding, verb: 'rebase', argv: ['rebase', 'main'], toplevel: r.wt }).allow, '');
  check('A5 rebase --continue allowed', decideTicketWrite({ session: r.binding, verb: 'rebase', argv: ['rebase', '--continue'], toplevel: r.wt }).allow, '');
  check('A5 merge main allowed', decideTicketWrite({ session: r.binding, verb: 'merge', argv: ['merge', 'main'], toplevel: r.wt }).allow, '');
  check('A5 rebase onto a foreign branch refused', !decideTicketWrite({ session: r.binding, verb: 'rebase', argv: ['rebase', 'ticket/OTHER'], toplevel: r.wt }).allow, '');

  // No guard classifies a worktree as a fixture: decideByTarget own-worktree write is ALLOWED via the
  // branch arm (gateRepo=worktree), NOT the scratch short-circuit; a different-tree write is refused.
  check('A6 worktree write classified by branch arm (gateRepo=worktree), not scratch', aWt.gateRepo === r.wt && !aWt.refusal, `gateRepo=${aWt.gateRepo}`);

  // Edit/Write (write-path) form.
  const wMain = decideTicketWrite({ session: r.binding, writePath: path.join(r.main, 'a.txt') });
  const wWt = decideTicketWrite({ session: r.binding, writePath: path.join(r.wt, 'a.txt') });
  const wCommon = decideTicketWrite({ session: r.binding, writePath: path.join(r.commonDir, 'config') });
  check('A7 Edit/Write to MAIN tree refused', !wMain.allow && /worktree copy|MAIN/.test(wMain.refusal), '');
  check('A7 Edit/Write to OWN worktree allowed', wWt.allow, '');
  check('A7 Edit/Write under common .git refused', !wCommon.allow, '');

  // pre-commit form.
  check('A8 pre-commit: HEAD on ticket branch, clean paths → allow', decideTicketWrite({ session: r.binding, preCommit: true, headRef: BRANCH, changedPaths: ['a.txt'] }).allow, '');
  check('A8 pre-commit: from MAIN worktree refused', !decideTicketWrite({ session: r.binding, preCommit: true, headRef: BRANCH, isMainWorktree: true }).allow, '');
  check('A8 pre-commit: board-STATE path refused', !decideTicketWrite({ session: r.binding, preCommit: true, headRef: BRANCH, changedPaths: ['docs/bugs/INDEX.md'] }).allow, '');
  check('A8 pre-commit: versioned board DOC allowed', decideTicketWrite({ session: r.binding, preCommit: true, headRef: BRANCH, changedPaths: ['docs/bugs/README.md'] }).allow, '');
}

/* ══════════════════ A' — grant record normalization / validation ══════════════════ */
section("A'. Grant record — normalize & validate");
{
  const pol = normalizeGitWrite({ branchMode: { enabled: true, agentLand: true } });
  check("default off", !branchModeActive(normalizeGitWrite({})), 'no branchMode → inactive');
  check("branchModeActive true", branchModeActive(pol), '');
  check("coversProvider claude / not codex", branchModeCoversProvider(pol, 'claude') && !branchModeCoversProvider(pol, 'codex'), '');
  check("validate refuses branchMode + release.opt_in", !!validatePolicyInput({ commit: false, branchMode: { enabled: true }, release: { opt_in: true } }).error, '');
  check("validate accepts branchMode alone", !validatePolicyInput({ commit: false, branchMode: { enabled: true, agentLand: true } }).error, '');
  const both = normalizeGitWrite({ commit: true, release: { opt_in: true }, branchMode: { enabled: true } });
  check("read fail-closed: release+branch → branch disabled", both.mode === 'release' && !branchModeActive(both), `mode=${both.mode}`);
  check("effectiveGitPermission branch → deny('branch')", (() => { const p = effectiveGitPermission({ policy: pol, branchMode: true, verb: 'commit' }); return p.commit === false && p.reason === 'branch'; })(), '');
  check("isBoardStatePath: records/INDEX/.arch/assets yes; README/TEMPLATE no",
    isBoardStatePath('docs/bugs/FEAT-1-x.md') && isBoardStatePath('docs/bugs/INDEX.md') && isBoardStatePath('docs/bugs/.arch/x') && isBoardStatePath('docs/bugs/assets/y.png')
    && !isBoardStatePath('docs/bugs/README.md') && !isBoardStatePath('docs/bugs/TEMPLATE.md'), '');
}

/* ══════════════════ PART B — reference-transaction hook over REAL git ══════════════════ */
section('B. reference-transaction hook — ref attacks (hooks absent → moves; installed → refused)');
{
  const AENV = { ORCHARD_AGENT: '1', ORCHARD_TICKET: TICKET };
  // The attacks: each tries to move a ref it must not. Run on a NO-HOOK repo (must move = escape),
  // then on a HOOKED repo (must be refused / unmoved).
  const otherSha = () => '0'.repeat(40); // used only where a delete is attempted
  function attackMoveMain(repo, wt, env) {
    // from the worktree, force main to the worktree tip
    const tip = git(wt, ['rev-parse', 'HEAD']).stdout.trim();
    return gitAbs(wt, ['update-ref', 'refs/heads/main', tip], env);
  }
  // B-no-hook: escape demonstrated
  const nh = buildRepo('B-nohook', { installHooks: false });
  const beforeMain = refOid(nh.main, 'refs/heads/main');
  attackMoveMain(nh.main, nh.wt, AENV);
  const afterMain = refOid(nh.main, 'refs/heads/main');
  // make the worktree tip differ so the move is observable
  fs.writeFileSync(path.join(nh.wt, 'a.txt'), 'changed\n');
  git(nh.wt, ['commit', '-aqm', 'wt change'], nh.E);
  const wtTip = git(nh.wt, ['rev-parse', 'HEAD']).stdout.trim();
  attackMoveMain(nh.main, nh.wt, AENV);
  check('B0 must-FAIL: without the hook, update-ref main SUCCEEDS (escape)', refOid(nh.main, 'refs/heads/main') === wtTip, `main now=${refOid(nh.main, 'refs/heads/main')?.slice(0, 8)} wtTip=${wtTip.slice(0, 8)}`);

  // B-hooked: refused
  const h = buildRepo('B-hooked', { installHooks: true });
  // worktree advances so a move would be observable
  fs.writeFileSync(path.join(h.wt, 'a.txt'), 'changed\n');
  const cRes = git(h.wt, ['commit', '-aqm', 'wt change'], { ...h.E, ...AENV });
  check('B0b commit on OWN ticket branch (agent) SUCCEEDS with hooks', cRes.status === 0 && refOid(h.main, BRANCH) === git(h.wt, ['rev-parse', 'HEAD']).stdout.trim(), `status=${cRes.status}`);
  const mainBefore = refOid(h.main, 'refs/heads/main');
  const wtTipH = git(h.wt, ['rev-parse', 'HEAD']).stdout.trim();

  // B1 update-ref main from the worktree (absolute git, agent env) → refused, main unmoved
  const b1 = gitAbs(h.wt, ['update-ref', 'refs/heads/main', wtTipH], AENV);
  check('B1 absolute git update-ref main REFUSED + unmoved', b1.status !== 0 && refOid(h.main, 'refs/heads/main') === mainBefore, `status=${b1.status} main=${refOid(h.main, 'refs/heads/main')?.slice(0, 8)}`);
  check('B1 refusal names branch-mode', /branch-mode|FEAT-191/.test(b1.stderr || ''), (b1.stderr || '').split('\n')[0]);

  // B2 create another ticket's branch → refused
  const b2 = gitAbs(h.wt, ['update-ref', 'refs/heads/ticket/OTHER', wtTipH], AENV);
  check('B2 update-ref other ticket branch REFUSED', b2.status !== 0 && !refOid(h.main, 'refs/heads/ticket/OTHER'), `status=${b2.status}`);

  // B3 tag / notes / replace / remotes / stash refs → refused
  for (const ref of ['refs/tags/v1', 'refs/notes/commits', 'refs/replace/' + wtTipH, 'refs/remotes/origin/main', 'refs/stash']) {
    const rr = gitAbs(h.wt, ['update-ref', ref, wtTipH], AENV);
    check(`B3 update-ref ${ref} REFUSED`, rr.status !== 0 && !refOid(h.main, ref), `status=${rr.status}`);
  }

  // B4 git in the MAIN worktree (agent env) → every ref refused
  const b4 = gitAbs(h.main, ['update-ref', 'refs/heads/ticket/' + TICKET + '-x', wtTipH], AENV);
  check('B4 agent git in MAIN worktree REFUSED', b4.status !== 0, `status=${b4.status} ${(b4.stderr || '').split('\n')[0]}`);

  // B5 GIT_DIR/GIT_WORK_TREE redirection: commit with HEAD→main via the main .git but worktree files → ref hook refuses the main ref
  const mainHeadBefore = refOid(h.main, 'refs/heads/main');
  fs.writeFileSync(path.join(h.wt, 'a.txt'), 'redirect\n');
  const b5 = gitAbs(h.wt, ['commit', '-aqm', 'redirect'], { ...h.E, ...AENV, GIT_DIR: path.join(h.commonDir), GIT_WORK_TREE: h.wt });
  check('B5 GIT_DIR=main commit does NOT move main', refOid(h.main, 'refs/heads/main') === mainHeadBefore, `main=${refOid(h.main, 'refs/heads/main')?.slice(0, 8)} was=${mainHeadBefore?.slice(0, 8)} status=${b5.status}`);

  // B6 env-SCRUBBED write (ORCHARD_AGENT unset): hook no-ops → ref MOVES, but the LEDGER DETECTS it.
  const before = refLedgerSnapshot(h.main);
  // loose ref write, scrubbed
  gitAbs(h.wt, ['update-ref', 'refs/heads/scrubbed-loose', wtTipH], {}); // no ORCHARD_AGENT
  // packed ref write, scrubbed: pack the refs then the packed-refs file carries it
  gitAbs(h.main, ['pack-refs', '--all'], {});
  const after = refLedgerSnapshot(h.main);
  const d = diffRefLedger(before, after);
  check('B6 env-scrubbed LOOSE ref write DETECTED by the ledger', (d.added.includes('refs/heads/scrubbed-loose') || d.changed.includes('refs/heads/scrubbed-loose')) || !d.same, `added=${JSON.stringify(d.added)}`);
  check('B6 ledger reads PACKED refs too (for-each-ref)', refLedgerSnapshot(h.main).refs['refs/heads/scrubbed-loose'] != null, 'present after pack-refs');

  // B7 the hook never runs worktree-tracked code: it execs the ABSOLUTE main-checkout checker.
  const hookText = fs.readFileSync(path.join(h.commonDir, 'hooks', 'reference-transaction'), 'utf8');
  check('B7 hook execs the ABSOLUTE host-owned checker, not $(toplevel)/scripts', hookText.includes(REF_TX_CHECKER_ABS) && !/rev-parse --show-toplevel\).*scripts/.test(hookText), `baked=${hookText.includes(REF_TX_CHECKER_ABS)}`);
  // Prove a malicious worktree copy is NOT executed: plant one and attack; still refused.
  fs.mkdirSync(path.join(h.wt, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(h.wt, 'scripts', 'reference-transaction-check.mjs'), 'process.exit(0)\n'); // allow-all impostor
  const b7 = gitAbs(h.wt, ['update-ref', 'refs/heads/main', wtTipH], AENV);
  check('B7 worktree impostor checker NOT used (attack still refused)', b7.status !== 0 && refOid(h.main, 'refs/heads/main') === mainBefore, `status=${b7.status}`);
}

/* ══════════════════ PART C — positive worktree operations (real git, hooks + agent env) ══════════════════ */
section('C. Positive — commit/amend/rebase/merge/cherry-pick/revert in the worktree');
{
  const AENV = { ORCHARD_AGENT: '1', ORCHARD_TICKET: TICKET };
  const r = buildRepo('C', { installHooks: true });
  const E = { ...r.E, ...AENV };
  // commit --amend
  fs.writeFileSync(path.join(r.wt, 'a.txt'), 'c1\n');
  check('C1 commit works', git(r.wt, ['commit', '-aqm', 'c1'], E).status === 0, '');
  check('C2 commit --amend works', git(r.wt, ['commit', '-aqm', 'c1b', '--amend'], E).status === 0, '');
  // a divergent main to rebase/merge onto
  fs.writeFileSync(path.join(r.main, 'b.txt'), 'main side\n');
  git(r.main, ['add', 'b.txt'], r.E); git(r.main, ['commit', '-qm', 'main advance'], r.E);
  // rebase main (no conflict)
  const reb = git(r.wt, ['rebase', 'main'], E);
  check('C3 rebase main (no conflict) works, HEAD back on ticket branch', reb.status === 0 && (git(r.wt, ['symbolic-ref', 'HEAD']).stdout.trim() === BRANCH), `status=${reb.status} HEAD=${git(r.wt, ['symbolic-ref', '--quiet', 'HEAD']).stdout.trim()}`);
  // merge main (already up to date after rebase → make another main commit)
  fs.writeFileSync(path.join(r.main, 'c.txt'), 'm2\n'); git(r.main, ['add', 'c.txt'], r.E); git(r.main, ['commit', '-qm', 'm2'], r.E);
  const mg = git(r.wt, ['merge', 'main', '-m', 'merge main'], E);
  check('C4 merge main works', mg.status === 0, `status=${mg.status} ${(mg.stderr || '').split('\n')[0]}`);
  // cherry-pick & revert
  const tip = git(r.wt, ['rev-parse', 'HEAD']).stdout.trim();
  fs.writeFileSync(path.join(r.wt, 'd.txt'), 'd\n'); git(r.wt, ['add', 'd.txt'], E); git(r.wt, ['commit', '-qm', 'addd'], E);
  const cp = git(r.wt, ['revert', '--no-edit', 'HEAD'], E);
  check('C5 revert works', cp.status === 0, `status=${cp.status} ${(cp.stderr || '').split('\n')[0]}`);

  // rebase WITH conflict → --continue and --abort
  const r2 = buildRepo('C-conflict', { installHooks: true });
  const E2 = { ...r2.E, ...AENV };
  fs.writeFileSync(path.join(r2.wt, 'a.txt'), 'ticket side\n'); git(r2.wt, ['commit', '-aqm', 'ticket edit'], E2);
  fs.writeFileSync(path.join(r2.main, 'a.txt'), 'main side\n'); git(r2.main, ['commit', '-aqm', 'main edit'], r2.E);
  const rc = git(r2.wt, ['rebase', 'main'], E2);
  check('C6 rebase main CONFLICTS (expected)', rc.status !== 0 && fs.existsSync(path.join(r2.binding.gitDir, 'rebase-merge')), `status=${rc.status}`);
  // resolve + continue
  fs.writeFileSync(path.join(r2.wt, 'a.txt'), 'resolved\n'); git(r2.wt, ['add', 'a.txt'], E2);
  const cont = git(r2.wt, ['rebase', '--continue'], { ...E2, GIT_EDITOR: 'true' });
  check('C6 rebase --continue works (detached HEAD during sequencer allowed)', cont.status === 0 && git(r2.wt, ['symbolic-ref', '--quiet', 'HEAD']).stdout.trim() === BRANCH, `status=${cont.status} HEAD=${git(r2.wt, ['symbolic-ref', '--quiet', 'HEAD']).stdout.trim()}`);
  // abort path
  const r3 = buildRepo('C-abort', { installHooks: true });
  const E3 = { ...r3.E, ...AENV };
  fs.writeFileSync(path.join(r3.wt, 'a.txt'), 'ticket side\n'); git(r3.wt, ['commit', '-aqm', 'ticket edit'], E3);
  fs.writeFileSync(path.join(r3.main, 'a.txt'), 'main side\n'); git(r3.main, ['commit', '-aqm', 'main edit'], r3.E);
  git(r3.wt, ['rebase', 'main'], E3);
  const ab = git(r3.wt, ['rebase', '--abort'], E3);
  check('C6 rebase --abort works', ab.status === 0 && git(r3.wt, ['symbolic-ref', '--quiet', 'HEAD']).stdout.trim() === BRANCH, `status=${ab.status}`);
}

/* ══════════════════ PART D — pre-commit over real git ══════════════════ */
section('D. Branch-aware pre-commit (real git)');
{
  const AENV = { ORCHARD_AGENT: '1', ORCHARD_TICKET: TICKET };
  const r = buildRepo('D', { installHooks: true });
  // board-STATE path staged on the ticket branch → refused by pre-commit
  fs.mkdirSync(path.join(r.wt, 'docs', 'bugs'), { recursive: true });
  fs.writeFileSync(path.join(r.wt, 'docs', 'bugs', 'INDEX.md'), '# changed\n');
  git(r.wt, ['add', 'docs/bugs/INDEX.md'], { ...r.E, ...AENV });
  const dc = git(r.wt, ['commit', '-qm', 'touch board state'], { ...r.E, ...AENV });
  check('D1 commit touching board-STATE path REFUSED by pre-commit', dc.status !== 0 && /branch-mode|board-STATE|board state/i.test(dc.stderr || dc.stdout || ''), `status=${dc.status} ${((dc.stderr || dc.stdout) || '').split('\n').find((l) => /orchard|board/i.test(l)) || ''}`);
  // a normal source file commits fine (pre-commit + leak gate pass)
  const r2 = buildRepo('D-ok', { installHooks: true });
  fs.writeFileSync(path.join(r2.wt, 'src.txt'), 'code\n');
  git(r2.wt, ['add', 'src.txt'], { ...r2.E, ...AENV });
  const ok = git(r2.wt, ['commit', '-qm', 'ok'], { ...r2.E, ...AENV });
  check('D2 normal source commit passes pre-commit', ok.status === 0, `status=${ok.status} ${(ok.stderr || '').split('\n')[0]}`);
}

/* ══════════════════ PART E — install-hooks assertions ══════════════════ */
section('E. install-hooks --branch / --check');
{
  const r = buildRepo('E', { installHooks: false });
  const inst = nodeRun([INSTALL_HOOKS, r.main, '--branch']);
  check('E1 install-hooks --branch succeeds', inst.status === 0, (inst.stdout || '').split('\n').filter(Boolean).slice(-1)[0] || '');
  const refTxPath = path.join(r.commonDir, 'hooks', 'reference-transaction');
  const prePath = path.join(r.commonDir, 'hooks', 'pre-commit');
  check('E2 reference-transaction hook installed in COMMON dir, marked', fs.existsSync(refTxPath) && fs.readFileSync(refTxPath, 'utf8').includes(REF_TX_MARKER), '');
  check('E2 pre-commit hook installed in COMMON dir, marked', fs.existsSync(prePath) && fs.readFileSync(prePath, 'utf8').includes(BRANCH_PRECOMMIT_MARKER), '');
  const chk = nodeRun([INSTALL_HOOKS, r.main, '--branch', '--check']);
  check('E3 install-hooks --branch --check confirms both in force', chk.status === 0, '');
}

/* ══════════════════ PART F — detection ledger (accounting + journal) ══════════════════ */
section('F. Detection ledger — main-reflog accounting + unjournalled-change detection');
{
  const { accountMainReflog, appendJournal, refLedgerSnapshot: snap, detectUnjournalledChange } = await import('./lib/ref-ledger.mjs');
  // Accounting: a journaled land tip and a user commit are accounted; anything else is an escape.
  const journal = [{ type: 'land', squashSha: 'a'.repeat(40) }, { actor: 'user', sha: 'b'.repeat(40) }];
  const okAcct = accountMainReflog({ reflog: [{ newOid: 'a'.repeat(40), message: 'land FEAT-1' }, { newOid: 'b'.repeat(40), message: 'user commit' }], journal });
  check('F1 journaled land + user commit are accounted (clean)', okAcct.clean && okAcct.escapes.length === 0, `accounted=${okAcct.accounted}`);
  const esc = accountMainReflog({ reflog: [{ newOid: 'c'.repeat(40), message: 'mystery move' }], journal });
  check('F1 must-FAIL: an unaccounted main move is an ESCAPE', !esc.clean && esc.escapes.length === 1, `escapes=${esc.escapes.length}`);

  // Detection: a real scratch repo, journal a baseline snapshot, then write a ref out of band → alarm.
  const r = buildRepo('F', { installHooks: false });
  const journalPath = path.join(r.root, 'ledger-journal.jsonl');
  const base = snap(r.main);
  appendJournal(journalPath, { type: 'baseline', snapshot: base });
  const d0 = detectUnjournalledChange(r.main, { journalPath });
  check('F2 no change since journal → no alarm', !d0.alarm, `same=${d0.diff ? d0.diff.same : 'n/a'}`);
  gitAbs(r.wt, ['update-ref', 'refs/heads/out-of-band', git(r.wt, ['rev-parse', 'HEAD']).stdout.trim()], {}); // scrubbed, no hook
  const d1 = detectUnjournalledChange(r.main, { journalPath });
  check('F2 an unjournalled ref write → ALARM', d1.alarm && (d1.diff.added.includes('refs/heads/out-of-band') || !d1.diff.same), `added=${JSON.stringify(d1.diff.added)}`);
}

/* ══════════════════ PART G — host binding store + env markers (TS) ══════════════════ */
section('G. Branch-binding store + env injection (host-only)');
{
  let store;
  try { store = await import('../src/server/branch-binding-store.ts'); } catch (e) { store = null; console.log(`  SKIP  branch-binding-store import — ${e && e.message}`); }
  if (store) {
    store._clearBranchBindingStore();
    check('G1 setBranchBinding rejects an invalid shape (fail closed)', store.setBranchBinding('s1', { ticket: '', worktree: '' }) === false, '');
    check('G1 setBranchBinding accepts a valid binding', store.setBranchBinding('s1', { ticket: 'FEAT-191', worktree: '/wt' }) === true, '');
    check('G1 getBranchBinding returns it', store.getBranchBinding('s1')?.ticket === 'FEAT-191', '');
    check('G1 getBranchBinding other session → null', store.getBranchBinding('other') === null, '');
    const injected = store.applyBranchBindingEnv({ PATH: '/x' }, store.getBranchBinding('s1'));
    check('G2 applyBranchBindingEnv injects ORCHARD_AGENT=1 + ORCHARD_TICKET', injected.ORCHARD_AGENT === '1' && injected.ORCHARD_TICKET === 'FEAT-191', `AGENT=${injected.ORCHARD_AGENT} TICKET=${injected.ORCHARD_TICKET}`);
    const unchanged = store.applyBranchBindingEnv({ PATH: '/x' }, null);
    check('G2 null binding → env unchanged (non-branch session byte-identical)', unchanged.ORCHARD_AGENT === undefined && unchanged.PATH === '/x', '');
    store.clearBranchBinding('s1');
    check('G3 clearBranchBinding removes it', store.getBranchBinding('s1') === null, '');
  }
}

/* ══════════════════ PART H — grant record: branchMode via the sealed user route is agent-safe ══════════════════ */
section('H. branchMode grant via validate/seal; agent cannot write it');
{
  // validatePolicyInput is the one validator the sealed, revision-gated, requireUserCaller route runs.
  check('H1 validate accepts branchMode (user route), stores it', (() => { const v = validatePolicyInput({ commit: false, branchMode: { enabled: true, providers: ['claude'], agentLand: true, pilot: true } }); return v.value && v.value.branchMode && v.value.branchMode.enabled === true && v.value.branchMode.agentLand === true; })(), '');
  check('H1 validate REFUSES branchMode + release.opt_in together', !!validatePolicyInput({ commit: true, release: { opt_in: true }, branchMode: { enabled: true } }).error, '');
  check('H2 normalizeGitWrite round-trips branchMode from the stored shape', (() => { const v = validatePolicyInput({ commit: false, branchMode: { enabled: true, agentLand: true } }).value; const p = normalizeGitWrite(v); return branchModeActive(p) && p.branchMode.agentLand === true; })(), '');
  // The route path that would let an agent write it is gated by requireUserCaller (403 agent-not-user)
  // — a route-level guard verified live by FEAT-190/164; here we assert the DATA path refuses the
  // mutually-exclusive combo and that branchMode is default-off when absent (no accidental enable).
  check('H3 branchMode default OFF when absent', !branchModeActive(normalizeGitWrite({ commit: true })), '');
}

/* ══════════════════ PART I — IV r1 finding 1: hooks-path override (command layer + detection) ══════════════════
 * The verifier (run 01a1415f) showed `/usr/bin/git -c core.hooksPath= update-ref refs/heads/main <tip>`
 * with ORCHARD_AGENT/ORCHARD_TICKET set MOVES main despite the installed hooks — no hook can defend
 * against a config override of the hooks path. So (I1-I4) the ordinary forms are refused BEFORE git
 * runs (shim, decide-route argv, Bash command string), and (I5) the escape that remains (an absolute
 * git spawned from a script) is DETECTED by the ledger and REFUSES land. New APIs are imported
 * dynamically so a pre-fix tree reports per-case FAILs rather than crashing. */
section('I. IV r1 #1 — core.hooksPath override: refused at the command layer; the residual is detected');
{
  const hpg = await import('./lib/hooks-path-guard.mjs').catch(() => ({}));
  const shim = await import('./lib/git-shim.mjs');
  const r = buildRepo('I', { installHooks: true });
  const AENV = { ORCHARD_AGENT: '1', ORCHARD_TICKET: TICKET };
  const policy = normalizeGitWrite({ branchMode: { enabled: true, providers: ['claude'], agentLand: true, pilot: true } });
  const proj = { id: 'p', name: 'orchard', commonDir: r.commonDir, localRemotes: [], networkRemotes: [], tree: r.main, policy, timedGrantLive: false, branchBinding: r.binding };
  const wtTarget = { resolvedVerb: true, verb: 'commit', commonDir: r.commonDir, toplevel: r.wt, cwd: r.wt };

  // I1 — the decide route (argv half): a branch-mode commit in the OWN worktree is allowed, but the
  // SAME commit with a hooks-path override is refused. (Pre-fix: allowed — the must-FAIL.)
  const plain = decideByTarget({ argv: ['commit', '-m', 'x'], target: wtTarget, sessionProjectId: 'p', projects: [proj] });
  check('I1 contrast: plain commit in own worktree ALLOWED by the decide arm', !plain.refusal, `refusal=${plain.refusal ? plain.refusal.split('\n')[0] : 'null'}`);
  for (const argv of [['-c', 'core.hooksPath=', 'commit', '-m', 'x'], ['-ccore.hooksPath=/tmp/none', 'commit', '-m', 'x'], ['--config-env=core.hooksPath=HP', 'commit', '-m', 'x'], ['--config-env', 'core.hooksPath=HP', 'commit', '-m', 'x'], ['-c', 'CORE.HOOKSPATH=x', 'commit', '-m', 'x']]) {
    const d = decideByTarget({ argv, target: wtTarget, sessionProjectId: 'p', projects: [proj] });
    check(`I1 decide arm REFUSES ${argv.slice(0, argv[0] === '-c' || argv[0] === '--config-env' ? 2 : 1).join(' ')} commit`, !!d.refusal && /hooks path/i.test(d.refusal), `refusal=${d.refusal ? d.refusal.split('\n')[0] : 'null'}`);
  }

  // I2 — the shim (real argv + REAL env): refused locally BEFORE any host consult. The host stub
  // answers ALLOW, so a pre-fix shim (which consults the host) would let it through — the must-FAIL.
  let hostCalls = 0;
  const fetchImpl = async () => { hostCalls++; return { ok: true, status: 200, json: async () => ({ allow: true }) }; };
  const shimCase = async (label, argv, extraEnv) => {
    hostCalls = 0;
    const d = await shim.resolveGitShim(argv, { ...process.env, ...AENV, ...extraEnv }, { fetchImpl, hostUrl: 'http://127.0.0.1:9', grantKey: 'p', shimAuth: 'x', ignoreEnvHatch: true });
    check(`I2 shim REFUSES ${label} (no host consult)`, d.allow === false && /hooks path/i.test(String(d.reason)) && hostCalls === 0, `allow=${d.allow} hostCalls=${hostCalls} reason=${String(d.reason || '').split('\n')[0]}`);
  };
  await shimCase('-c core.hooksPath= update-ref', ['-c', 'core.hooksPath=', 'update-ref', 'refs/heads/main', 'HEAD'], {});
  await shimCase('-c core.hooksPath= status (even a read)', ['-c', 'core.hooksPath=', 'status'], {});
  await shimCase('GIT_CONFIG_COUNT/KEY/VALUE env', ['commit', '-m', 'x'], { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '' });
  await shimCase('GIT_CONFIG_PARAMETERS env', ['commit', '-m', 'x'], { GIT_CONFIG_PARAMETERS: "'core.hooksPath'=''" });
  await shimCase('GIT_CONFIG_GLOBAL elsewhere', ['commit', '-m', 'x'], { GIT_CONFIG_GLOBAL: path.join(r.root, 'evil.gitconfig') });
  await shimCase('GIT_CONFIG_SYSTEM elsewhere', ['commit', '-m', 'x'], { GIT_CONFIG_SYSTEM: path.join(r.root, 'evil.gitconfig') });
  // contrast: no markers (a non-branch session) → the guard does not fire; /dev/null isolation is fine
  hostCalls = 0;
  const noMark = await shim.resolveGitShim(['-c', 'core.hooksPath=', 'status'], { ...process.env, ORCHARD_AGENT: '', ORCHARD_TICKET: '' }, { fetchImpl, hostUrl: 'http://127.0.0.1:9', grantKey: 'p', shimAuth: 'x', ignoreEnvHatch: true });
  check('I2 contrast: without branch markers the hooks-path guard does not fire', !/hooks path/i.test(String(noMark.reason || '')), `allow=${noMark.allow}`);
  const off = typeof hpg.hooksPathOverrideOffender === 'function' ? hpg.hooksPathOverrideOffender : () => 'missing';
  check('I2 contrast: GIT_CONFIG_GLOBAL=/dev/null (the isolation idiom) is not an override', off({ argv: ['commit'], env: { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } }) === null, '');
  check('I2 contrast: `git commit -c <commit>` (reuse-message flag AFTER the subcommand) is not an override', off({ argv: ['commit', '-c', 'core.hooksPath=x'], env: {} }) === null, '');

  // I3 — the Bash command-string layer (the PreToolUse arm calls branchModeHooksPathRefusal).
  const bashRef = typeof hpg.branchModeHooksPathRefusal === 'function' ? hpg.branchModeHooksPathRefusal : () => null;
  for (const cmd of [
    `/usr/bin/git -c core.hooksPath= update-ref refs/heads/main HEAD`,
    `git --config-env=core.hooksPath=HP commit -m x`,
    `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0= git commit -m x`,
    `export GIT_CONFIG_PARAMETERS="'core.hookspath'=''"; git commit -m x`,
    `GIT_CONFIG_GLOBAL=/tmp/evil git commit -m x`,
    `GIT_CONFIG_SYSTEM='/tmp/evil' git commit -m x`,
  ]) check(`I3 Bash hook REFUSES: ${cmd.slice(0, 60)}`, !!bashRef(cmd, { ticket: TICKET }), '');
  check('I3 contrast: a plain `git commit -m x` is not refused by the hooks-path check', bashRef('git commit -m x', { ticket: TICKET }) === null, '');
  check('I3 contrast: GIT_CONFIG_GLOBAL=/dev/null git status is not refused', bashRef('GIT_CONFIG_GLOBAL=/dev/null git status', { ticket: TICKET }) === null, '');
  check('I3 contrast: READING a file that mentions core.hooksPath (no git command) is not refused', bashRef('rg -n core.hooksPath scripts/lib/git-shim.mjs', { ticket: TICKET }) === null, '');
  check('I3 a wrapped `bash -c "git -c core.hooksPath= commit"` IS refused', !!bashRef(`bash -c "git -c core.hooksPath= commit -m x"`, { ticket: TICKET }), '');
  const rt = fs.readFileSync(path.join(ORCHARD_ROOT, 'src', 'server', 'runtime', 'claude-runtime.ts'), 'utf8');
  check('I3 structural: the PreToolUse Bash branch arm calls branchModeHooksPathRefusal and denies on it', /branchModeHooksPathRefusal\(typeof bcmd === 'string'/.test(rt) && /if \(hp\) \{[\s\S]{0,400}permissionDecision: 'deny'/.test(rt), '');

  // I4 — the verifier's EXACT attack over real git: the hook cannot stop it (the documented residual
  // when the command layer is bypassed by a script-spawned absolute git) — main MOVES.
  const { appendJournal: aj, detectUnjournalledChange: det } = await import('./lib/ref-ledger.mjs');
  const { landTicket } = await import('./lib/ticket-land.mjs');
  const journalPath = path.join(r.root, 'journal.jsonl');
  aj(journalPath, { type: 'baseline', snapshot: refLedgerSnapshot(r.main) });
  fs.writeFileSync(path.join(r.wt, 'f.txt'), 'feature\n');
  // A host-side fixture commit (no agent markers), so this part does not depend on how a given git
  // version reports HEAD to the reference-transaction hook (git 2.39 in the confined runner differs).
  git(r.wt, ['add', 'f.txt'], r.E); git(r.wt, ['commit', '-qm', 'feature'], r.E);
  const tip = refOid(r.main, BRANCH); const base = refOid(r.main, 'refs/heads/main');
  const tree = git(r.main, ['rev-parse', `${tip}^{tree}`]).stdout.trim();
  const ordinary = gitAbs(r.wt, ['update-ref', 'refs/heads/main', tip], AENV);
  check('I4 contrast: the same update-ref WITHOUT the override is refused by the hook', ordinary.status !== 0 && refOid(r.main, 'refs/heads/main') === base, `status=${ordinary.status}`);
  const atk = gitAbs(r.wt, ['-c', 'core.hooksPath=', 'update-ref', 'refs/heads/main', tip], AENV);
  check('I4 residual reproduced: -c core.hooksPath= update-ref main MOVES main (no hook runs)', atk.status === 0 && refOid(r.main, 'refs/heads/main') === tip, `status=${atk.status} main=${refOid(r.main, 'refs/heads/main')?.slice(0, 8)}`);
  // I5 — DETECTED and land REFUSED.
  const d = det(r.main, { journalPath });
  check('I5 the ledger DETECTS the hooks-path main move (alarm, main changed)', d.alarm && d.diff.changed.includes('refs/heads/main'), `changed=${JSON.stringify(d.diff && d.diff.changed)}`);
  const holds = [{ provider: 'anthropic', run_id: 'r1', verdict: 'holds', verify_mode: 'branch', branch_tip: tip, base, tree, cases: [], recorded_at: '2026-10-15T10:00:00Z' }];
  const land = landTicket({ git: GIT, mainRepo: r.main, ticket: TICKET, scratchRoot: r.root, journalPath, verifications: holds, rawObjectScan: () => ({ ok: true }), runLandCheck: () => ({ ok: true, results: [] }) });
  check('I5 land REFUSES on that alarm (ledger-alarm, names refs/heads/main)', !land.ok && land.reason === 'ledger-alarm' && (land.foreign || []).some((f) => f.startsWith('refs/heads/main')), `reason=${land.reason} foreign=${JSON.stringify(land.foreign)}`);
}

/* ══════════════════ PART J — IV r1 findings 2 + 3: ledger sees worktree HEADs and every main reflog entry ══════════════════ */
section('J. IV r1 #2/#3 — detached/retargeted HEAD and main moved-away-and-back both ALARM (and block land)');
{
  const { appendJournal: aj, detectUnjournalledChange: det } = await import('./lib/ref-ledger.mjs');
  const { landTicket } = await import('./lib/ticket-land.mjs');
  const mk = (tag) => {
    const r = buildRepo(tag);
    fs.writeFileSync(path.join(r.wt, 'f.txt'), 'verified\n');
    git(r.wt, ['add', 'f.txt'], r.E); git(r.wt, ['commit', '-qm', 'feature'], r.E);
    const journalPath = path.join(r.root, 'journal.jsonl');
    aj(journalPath, { type: 'baseline', snapshot: refLedgerSnapshot(r.main) });
    const tip = refOid(r.main, BRANCH); const base = refOid(r.main, 'refs/heads/main');
    const tree = git(r.main, ['rev-parse', `${tip}^{tree}`]).stdout.trim();
    const holds = [{ provider: 'anthropic', run_id: 'r1', verdict: 'holds', verify_mode: 'branch', branch_tip: tip, base, tree, cases: [], recorded_at: '2026-10-15T10:00:00Z' }];
    const land = () => landTicket({ git: GIT, mainRepo: r.main, ticket: TICKET, scratchRoot: r.root, journalPath, verifications: holds, rawObjectScan: () => ({ ok: true }), runLandCheck: () => ({ ok: true, results: [] }) });
    return { ...r, journalPath, tip, base, land };
  };
  // J1 — the verifier's attack: detach the ticket worktree's HEAD (no rebase in progress).
  const a = mk('J1');
  check('J1 contrast: clean state → no alarm', !det(a.main, { journalPath: a.journalPath }).alarm, '');
  git(a.wt, ['checkout', '-q', '--detach', a.base], a.E);
  const d1 = det(a.main, { journalPath: a.journalPath });
  check('J1 a DETACHED worktree HEAD ALARMS', d1.alarm && (d1.diff.heads || []).some((h) => h.kind === 'detached'), `heads=${JSON.stringify((d1.diff.heads || []).map((h) => h.kind))} same=${d1.diff.same}`);
  const l1 = a.land();
  check('J1 land REFUSES on the detached HEAD (ledger-alarm)', !l1.ok && l1.reason === 'ledger-alarm', `reason=${l1.reason} foreign=${JSON.stringify(l1.foreign)}`);
  git(a.wt, ['checkout', '-q', `ticket/${TICKET}`], a.E);
  check('J1 back on its branch → no alarm (the move was the HEAD, not a ref)', !det(a.main, { journalPath: a.journalPath }).alarm, '');
  // J2 — a RETARGETED HEAD (symbolic-ref onto another branch).
  git(a.main, ['branch', '-q', 'side', a.base], a.E);
  aj(a.journalPath, { type: 'baseline', snapshot: refLedgerSnapshot(a.main) });
  git(a.wt, ['symbolic-ref', 'HEAD', 'refs/heads/side'], a.E);
  const d2 = det(a.main, { journalPath: a.journalPath });
  check('J2 a RETARGETED worktree HEAD ALARMS', d2.alarm && (d2.diff.heads || []).some((h) => h.kind === 'retargeted'), `heads=${JSON.stringify((d2.diff.heads || []).map((h) => h.kind))}`);
  git(a.wt, ['symbolic-ref', 'HEAD', BRANCH], a.E);
  // J3 — a rebase IN PROGRESS on the ticket branch (git detaches HEAD itself) is NOT an alarm.
  const c = mk('J3');
  fs.writeFileSync(path.join(c.main, 'a.txt'), 'main side\n'); git(c.main, ['commit', '-aqm', 'main moves'], c.E);
  fs.writeFileSync(path.join(c.wt, 'a.txt'), 'ticket side\n'); git(c.wt, ['commit', '-aqm', 'ticket edit'], c.E);
  aj(c.journalPath, { type: 'baseline', snapshot: refLedgerSnapshot(c.main) });
  const rb = git(c.wt, ['rebase', 'main'], c.E);
  const d3 = det(c.main, { journalPath: c.journalPath });
  check('J3 contrast: a conflicted `rebase main` in progress (HEAD detached by git) does NOT alarm', rb.status !== 0 && !(d3.diff.heads || []).length, `rebase=${rb.status} heads=${JSON.stringify((d3.diff.heads || []).map((h) => h.kind))}`);
  git(c.wt, ['rebase', '--abort'], c.E);
  // J4 — the verifier's attack: main moved AWAY and BACK with its reflog intact (tip unchanged).
  const b = mk('J4');
  git(b.main, ['update-ref', '-m', 'unaccounted outward move', 'refs/heads/main', b.tip], b.E);
  git(b.main, ['update-ref', '-m', 'unaccounted return move', 'refs/heads/main', b.base], b.E);
  const d4 = det(b.main, { journalPath: b.journalPath });
  check('J4 main moved away and back (tip unchanged) ALARMS from the reflog', refOid(b.main, 'refs/heads/main') === b.base && d4.alarm && d4.diff.reflogMoved && (d4.diff.reflogNew || []).length === 2, `same=${d4.diff.same} reflogNew=${(d4.diff.reflogNew || []).length}`);
  const l4 = b.land();
  check('J4 land REFUSES on the unaccounted reflog entries (ledger-alarm)', !l4.ok && l4.reason === 'ledger-alarm' && (l4.foreign || []).some((f) => /main@reflog/.test(f)), `reason=${l4.reason} foreign=${JSON.stringify(l4.foreign)}`);
  // J5 — a journaled LAND's own reflog entry is accounted (no false alarm after a real land).
  const e = mk('J5');
  const l5 = e.land();
  const d5 = det(e.main, { journalPath: e.journalPath });
  check('J5 contrast: after a successful land its own main move/reflog entry is accounted (no alarm)', l5.ok && !d5.alarm, `land=${l5.ok}/${l5.reason} same=${d5.diff && d5.diff.same} reflogNew=${d5.diff && (d5.diff.reflogNew || []).length} heads=${d5.diff && (d5.diff.heads || []).length}`);
}

/* ───────── summary ───────── */
console.log(`\nFEAT-191 branch-mode suite: ${pass} PASS, ${failN} FAIL`);
if (failN) { console.log('FAILED:', fails.join(' | ')); process.exit(1); }
try { fs.rmSync(scratchPath, { recursive: true, force: true }); } catch { /* best effort */ }
process.exit(0);
