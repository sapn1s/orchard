#!/usr/bin/env node
/**
 * ARCH-023 r11 (orchestrator option C after IV mx1ofyqg-3ae1b2b5): the two reachable findings.
 *
 *   node scripts/confined-run.mjs -- node scripts/verify-arch-023-r11.mjs     (scratch git: run confined)
 *
 * F1 — a teammate advanced the remote and this clone has not fetched: no advertised tip is local,
 *      so a 1-commit new branch is judged over its full history and refused on an old,
 *      already-published secret. Decision: KEEP the refusal (a safe over-scan) and print an
 *      actionable "FETCH FIRST" hint that survives the bounded refusal. After a fetch the same
 *      push judges 1 commit and passes.
 * F2 — the host preflight (runPushLeakCheckForRepoAsync) checked the UPSTREAM's remote, not the
 *      remote a bare `git push` really goes to. It now resolves the push remote the way git does:
 *      branch.<b>.pushRemote, then remote.pushDefault, then branch.<b>.remote.
 *
 * Every case drives REAL git (a real `git push` through the installed hook, or the hook script
 * itself) and the real preflight. Must-FAIL proof: run this file from an export of the pre-r11
 * tree; the A-hint and B cases fail there, the controls pass on both trees.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempScratch } from './lib/scratch.mjs';
import { installPrePushHook, prePushHookPath } from './lib/pre-push-hook.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const SECRET = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
const IDENT = ['fixture', 'example.invalid'].join('@');
const ZERO = '0'.repeat(40);
const HINT = /LEAK GATE: FETCH FIRST/;

let pass = 0; let failN = 0;
function check(name, ok, observed = '') {
  if (ok) pass++; else failN++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${observed !== '' ? `\n        observed: ${String(observed).split('\n').join('\n        ')}` : ''}`);
}
const dirs = [];
const cleanup = () => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } };
const run = (dir, args, opts = {}) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
};
function gitf(dir, ...args) {
  const r = run(dir, args);
  if (r.code !== 0) throw new Error(`fixture git ${args.join(' ')}: ${r.err}`);
  return r.out;
}
function w(dir, rel, body) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
}
const commitAll = (dir, msg) => { gitf(dir, 'add', '-A'); gitf(dir, 'commit', '-q', '--allow-empty', '-m', msg); return gitf(dir, 'rev-parse', 'HEAD'); };
const send = (dir, ...args) => run(dir, ['push', ...args]);
const remoteRef = (remote, ref) => { const r = run(remote, ['rev-parse', '-q', '--verify', ref]); return r.code === 0 ? r.out : null; };
const bare = (name) => { const d = `${mkdtempScratch(`a023r11-${name}-`)}.git`; dirs.push(d, d.slice(0, -4)); spawnSync('git', ['init', '-q', '--bare', '-b', 'main', d]); return d; };
const commitsJudged = (text) => { const m = /PUSH \d+ ref update\(s\), (\d+) commit\(s\)/.exec(text); return m ? Number(m[1]) : null; };
const both = (r) => `${r.out}\n${r.err}`;
const cj = (r) => commitsJudged(both(r));
const brief = (r) => `exit ${r.code}; ${(both(r).split('\n').find((l) => /LEAK GATE: (FAIL|PASS|ABORT)|pre-push:/.test(l)) ?? '').slice(0, 260)}`;
const ident = (dir) => { gitf(dir, 'config', 'user.email', IDENT); gitf(dir, 'config', 'user.name', 'fixture'); };

/**
 * A repo whose PUBLISHED history holds an old secret (added then removed), pushed before any hook
 * existed. `secretFiles` > 1 makes the old secret hit many files, so a refusal overflows the cap.
 */
function publishedRepo(name, { secretFiles = 1, withSecret = true } = {}) {
  const dir = mkdtempScratch(`a023r11-${name}-`); dirs.push(dir);
  const remote = bare(`${name}-origin`);
  gitf(dir, 'init', '-q', '-b', 'main'); ident(dir);
  w(dir, 'README.md', '# fixture\n'); commitAll(dir, 'base');
  if (withSecret) {
    for (let i = 0; i < secretFiles; i++) w(dir, `src/config-${i}.js`, `export const token = "${SECRET}";\n`);
    commitAll(dir, 'add config');
    fs.rmSync(path.join(dir, 'src'), { recursive: true, force: true }); commitAll(dir, 'remove config');
  }
  gitf(dir, 'remote', 'add', 'origin', remote);
  const b = send(dir, '-q', '-u', 'origin', 'main');
  if (b.code !== 0) throw new Error(`base push: ${b.err}`);
  const h = installPrePushHook(dir);
  if (!h.ok) throw new Error(`install hook: ${h.reason}`);
  return { dir, remote, base: gitf(dir, 'rev-parse', 'HEAD') };
}
/** A teammate (no hook, own clone) advances the remote's main by one clean commit. */
function teammateAdvances(remote, name) {
  const t = mkdtempScratch(`a023r11-${name}-mate-`); dirs.push(t);
  const c = spawnSync('git', ['clone', '-q', remote, t], { encoding: 'utf8' });
  if (c.status !== 0) throw new Error(`teammate clone: ${c.stderr}`);
  ident(t);
  w(t, 'docs/mate.md', 'teammate work\n'); const tip = commitAll(t, 'teammate work');
  const p = send(t, '-q', 'origin', 'main');
  if (p.code !== 0) throw new Error(`teammate push: ${p.err}`);
  return tip;
}
function runHook(dir, name, url, lines) {
  const r = spawnSync('bash', [prePushHookPath(dir), name, url], { cwd: dir, encoding: 'utf8', input: `${lines.join('\n')}\n`, maxBuffer: 256 * 1024 * 1024 });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

{
  const probe = mkdtempScratch('a023r11-probe-'); dirs.push(probe);
  const r = run(probe, ['init', '-q']);
  if (r.code !== 0) { console.error(`environment: scratch git init failed (${r.err}) — run under \`node scripts/confined-run.mjs --\``); cleanup(); process.exit(2); }
}

try {
  const { runPushLeakCheckForRepoAsync } = await import(pathToFileURL(path.join(ROOT, 'src', 'server', 'runtime', 'claude-runtime.ts')).href);

  console.log('── A. F1: the remote moved since the last fetch — the refusal stays, and it says "fetch first"');
  {
    const r = publishedRepo('a1');
    const mate = teammateAdvances(r.remote, 'a1');
    gitf(r.dir, 'checkout', '-q', '-b', 'next');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); const tip = commitAll(r.dir, 'clean work');
    const p = send(r.dir, 'origin', 'next');
    check('A1 (kept) un-fetched remote: a 1-commit new branch is still REFUSED on the old published secret (safe over-scan, nothing lands)',
      p.code !== 0 && remoteRef(r.remote, 'refs/heads/next') === null && /LEAK GATE: FAIL/.test(p.err), `${brief(p)}; judged ${cj(p)}`);
    check('A2 must-FAIL: that refusal carries the actionable FETCH FIRST hint, naming `git fetch`',
      HINT.test(both(p)) && /git fetch/.test(both(p).split('\n').find((l) => HINT.test(l)) ?? ''), both(p).split('\n').filter((l) => /FETCH|fetch/.test(l)).join(' | ') || '(no hint line)');
    check('A2b the hint is printed BEFORE the hit lines (it leads, right after the AGENT block)',
      (() => { const ls = p.out.split('\n'); const h = ls.findIndex((l) => HINT.test(l)); const hit = ls.findIndex((l) => /: \[/.test(l) && !/AGENT|LEAK GATE/.test(l)); return h >= 0 && (hit < 0 || h < hit); })(), p.out.split('\n').slice(0, 10).join(' | ').slice(0, 400));
    gitf(r.dir, 'fetch', '-q', 'origin');
    const p2 = send(r.dir, 'origin', 'next');
    check('A3 after `git fetch` the same push judges only its 1 new commit and passes, with no hint',
      p2.code === 0 && remoteRef(r.remote, 'refs/heads/next') === tip && cj(p2) === 1 && !HINT.test(both(p2)), `${brief(p2)}; judged ${cj(p2)}; mate ${mate.slice(0, 7)}`);
  }
  {
    // A4: the hint is a REQUIRED line: an over-cap refusal (60 hit files) still prints it.
    const r = publishedRepo('a4', { secretFiles: 60 });
    teammateAdvances(r.remote, 'a4');
    gitf(r.dir, 'checkout', '-q', '-b', 'next');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean work');
    const p = send(r.dir, 'origin', 'next');
    const hookText = both(p).split('\n').filter((l) => /^remote:|^To |^ ! |^error:|^hint:/.test(l) === false).join('\n');
    check('A4 an over-cap refusal (60 old hits, "+N more") still prints the FETCH FIRST hint whole',
      p.code !== 0 && HINT.test(hookText) && /more hit\(s\) not shown/.test(hookText), `${brief(p)}; hint ${HINT.test(hookText)}; more ${/more hit\(s\) not shown/.test(hookText)}`);
  }
  {
    // A5: multi-group push (two refs with different .leakgate-allow versions): the hint reaches the combined refusal.
    const r = publishedRepo('a5');
    teammateAdvances(r.remote, 'a5');
    gitf(r.dir, 'checkout', '-q', '-b', 'g1');
    w(r.dir, '.leakgate-allow', 'token:github token (gh*_) line:sha256:0000000000000000000000000000000000000000000000000000000000000000 in:docs/none.md because: matches nothing\n');
    commitAll(r.dir, 'g1 allow');
    gitf(r.dir, 'checkout', '-q', '-b', 'g2', 'main');
    w(r.dir, '.leakgate-allow', 'token:github token (gh*_) line:sha256:1111111111111111111111111111111111111111111111111111111111111111 in:docs/none.md because: matches nothing either\n');
    commitAll(r.dir, 'g2 allow');
    const p = send(r.dir, 'origin', 'g1', 'g2');
    check('A5 a multi-group push (2 allowlist versions) on an un-fetched remote: refused, with the hint in the ONE combined refusal',
      p.code !== 0 && /push group 1\/2/.test(both(p)) && HINT.test(both(p)) && (both(p).match(/LEAK GATE: FETCH FIRST/g) || []).length === 1, `${brief(p)}; hints ${(both(p).match(/LEAK GATE: FETCH FIRST/g) || []).length}`);
  }
  {
    // A6 controls: no hint when the destination has nothing we lack, nor on a PASS.
    const r = publishedRepo('a6');
    gitf(r.dir, 'checkout', '-q', '-b', 'leak');
    w(r.dir, 'src/leak.js', `export const k = "${SECRET}";\n`); commitAll(r.dir, 'new secret');
    const p = send(r.dir, 'origin', 'leak');
    check('A6 control: a NEW secret on a fetched-up-to-date clone is refused WITHOUT a fetch hint (fetching would not help)',
      p.code !== 0 && /LEAK GATE: FAIL/.test(p.err) && !HINT.test(both(p)), brief(p));
    const c = publishedRepo('a6b', { withSecret: false });
    teammateAdvances(c.remote, 'a6b');
    gitf(c.dir, 'checkout', '-q', '-b', 'next');
    w(c.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(c.dir, 'clean');
    const p2 = send(c.dir, 'origin', 'next');
    check('A6b control: an un-fetched remote but a CLEAN full history passes, and the hint (a refusal aid) is not printed on a PASS',
      p2.code === 0 && !HINT.test(both(p2)), `${brief(p2)}; judged ${cj(p2)}`);
    // A6c: refs a fetch never brings (refs/pull/*-style) do not trigger the hint.
    const d = publishedRepo('a6c');
    const orphan = gitf(d.remote, 'commit-tree', '-m', 'pr head', gitf(d.remote, 'rev-parse', 'main^{tree}'));
    gitf(d.remote, 'update-ref', 'refs/pull/1/head', orphan);
    gitf(d.dir, 'checkout', '-q', '-b', 'leak');
    w(d.dir, 'src/leak.js', `export const k = "${SECRET}";\n`); commitAll(d.dir, 'new secret');
    const p3 = send(d.dir, 'origin', 'leak');
    check('A6c control: an advertised non-branch ref we lack (refs/pull/1/head) does not print the hint',
      p3.code !== 0 && !HINT.test(both(p3)), brief(p3));
  }
  {
    // A7: the hint also reaches the runtime preflight text (labels-only passthrough).
    const r = publishedRepo('a7');
    teammateAdvances(r.remote, 'a7');
    gitf(r.dir, 'checkout', '-q', '-b', 'next');
    gitf(r.dir, 'config', 'branch.next.remote', 'origin'); gitf(r.dir, 'config', 'branch.next.merge', 'refs/heads/next');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    check('A7 the runtime preflight on the same un-fetched clone says FAIL and carries the FETCH FIRST hint',
      pf.verdict === 'fail' && HINT.test(pf.text ?? ''), `${pf.verdict}; ${pf.reason ?? ''}`);
  }

  console.log('\n── B. F2: the preflight judges the remote a bare `git push` really goes to');
  {
    // B1: branch.main.pushRemote = a fresh fork; upstream stays origin (which has the history).
    const r = publishedRepo('b1');
    const fork = bare('b1-fork');
    gitf(r.dir, 'remote', 'add', 'fork', fork);
    gitf(r.dir, 'config', 'branch.main.pushRemote', 'fork');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean work');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    const real = send(r.dir);
    check('B1 must-FAIL: branch.main.pushRemote=fork (fresh) — the preflight targets fork and says FAIL, as the real bare `git push` does',
      pf.verdict === 'fail' && pf.range?.remote === 'fork' && real.code !== 0 && remoteRef(fork, 'refs/heads/main') === null,
      `preflight ${pf.verdict} remote=${pf.range?.remote} judged ${commitsJudged(pf.text ?? '')}; real push ${brief(real)}`);
  }
  {
    // B2: remote.pushDefault = fork, no branch pushRemote.
    const r = publishedRepo('b2');
    const fork = bare('b2-fork');
    gitf(r.dir, 'remote', 'add', 'fork', fork);
    gitf(r.dir, 'config', 'remote.pushDefault', 'fork');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean work');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    const real = send(r.dir);
    check('B2 must-FAIL: remote.pushDefault=fork — the preflight targets fork and agrees with the real push (both refuse)',
      pf.verdict === 'fail' && pf.range?.remote === 'fork' && real.code !== 0, `preflight ${pf.verdict} remote=${pf.range?.remote}; real push ${brief(real)}`);
  }
  {
    // B3: precedence — branch pushRemote (origin) beats remote.pushDefault (fork).
    const r = publishedRepo('b3');
    const fork = bare('b3-fork');
    gitf(r.dir, 'remote', 'add', 'fork', fork);
    gitf(r.dir, 'config', 'remote.pushDefault', 'fork');
    gitf(r.dir, 'config', 'branch.main.pushRemote', 'origin');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); const tip = commitAll(r.dir, 'clean work');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    const real = send(r.dir);
    check('B3 branch.<b>.pushRemote beats remote.pushDefault: preflight targets origin, PASS judging 1, and the real push lands on origin',
      pf.verdict === 'pass' && pf.range?.remote === 'origin' && commitsJudged(pf.text ?? '') === 1 && real.code === 0 && remoteRef(r.remote, 'refs/heads/main') === tip && remoteRef(fork, 'refs/heads/main') === null,
      `preflight ${pf.verdict} remote=${pf.range?.remote} judged ${commitsJudged(pf.text ?? '')}; real ${brief(real)}`);
  }
  {
    // B4: no upstream, two remotes, but a pushRemote decides where a bare push goes.
    const r = publishedRepo('b4');
    const fork = bare('b4-fork');
    gitf(r.dir, 'remote', 'add', 'fork', fork);
    gitf(r.dir, 'checkout', '-q', '-b', 'topic');
    gitf(r.dir, 'config', 'branch.topic.pushRemote', 'fork');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean work');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    check('B4 no upstream + 2 remotes + branch.topic.pushRemote=fork: the preflight judges fork (FAIL) instead of erroring "no upstream"',
      pf.verdict === 'fail' && pf.range?.remote === 'fork' && pf.range?.remoteBranch === 'topic', `${pf.verdict} remote=${pf.range?.remote} ${pf.reason ?? ''}`);
  }
  {
    // B5: a remote name containing '/' as the upstream.
    const r = publishedRepo('b5');
    gitf(r.dir, 'remote', 'rename', 'origin', 'team/up');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean work');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    check('B5 an upstream remote whose name contains "/" (team/up) resolves to that remote: PASS judging 1',
      pf.verdict === 'pass' && pf.range?.remote === 'team/up' && pf.range?.remoteBranch === 'main' && commitsJudged(pf.text ?? '') === 1, `${pf.verdict} remote=${pf.range?.remote} branch=${pf.range?.remoteBranch} ${pf.reason ?? ''}`);
  }
  {
    // B6 control: no push config at all — the upstream decides (pre-r11 behaviour).
    const r = publishedRepo('b6');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean work');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    check('B6 control: no pushRemote/pushDefault — the upstream remote is used, PASS judging 1',
      pf.verdict === 'pass' && pf.range?.remote === 'origin' && commitsJudged(pf.text ?? '') === 1, `${pf.verdict} remote=${pf.range?.remote}`);
    // B7 control: pushRemote equal to the upstream's remote keeps the upstream branch name.
    gitf(r.dir, 'checkout', '-q', '-b', 'local-name');
    gitf(r.dir, 'branch', '-q', '--set-upstream-to=origin/main');
    gitf(r.dir, 'config', 'branch.local-name.pushRemote', 'origin');
    const pf2 = await runPushLeakCheckForRepoAsync(r.dir);
    // r12 (IV mx1phrez G4): this control used to assert the r11 MODEL (PASS against origin/main). Real
    // git (push.default=simple, pushRemote == the upstream remote) refuses this bare push outright
    // because the names differ, so the preflight now agrees with git: an error, never a PASS.
    const real2 = send(r.dir);
    check('B7 control: pushRemote == the upstream remote, local-name tracking origin/main: git refuses the bare push (simple), and the preflight says error, not PASS',
      pf2.verdict === 'error' && /does not match|upstream branch/i.test(pf2.reason ?? '') && real2.code !== 0, `${pf2.verdict} ${pf2.reason ?? ''}; real exit ${real2.code}`);
  }
  void ZERO; void runHook;
} catch (e) {
  failN++;
  console.log(`FAIL  fixture error: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`);
} finally {
  cleanup();
}
console.log(`\nverify-arch-023-r11: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
