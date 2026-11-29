#!/usr/bin/env node
/**
 * ARCH-023 r12 (orchestrator option A, WA §N two-break after IV mx1ofyqg r10 + IV mx1phrez r11).
 *
 *   node scripts/confined-run.mjs -- node scripts/verify-arch-023-r12.mjs     (scratch git: run confined)
 *
 * The property "the preflight agrees with what a real push does" broke through different inputs
 * twice. r12 stops modelling git's push config: the preflight asks git itself (a bare
 * `git push --dry-run --porcelain` with a capture pre-push hook) and feeds the gate exactly the
 * hook's `$2` + stdin per push location. The FETCH FIRST hint counts only branch tips a configured
 * fetch refspec would bring.
 *
 * Must-FAIL cases: the four r11 findings (G1 URL branch remote from `push -u <url>`; G2
 * push.default=matching; G3 a --single-branch clone; G4 current/simple naming) plus the two r10
 * findings (F1 un-fetched remote → FETCH FIRST hint; F2 pushRemote fork). Every case drives REAL git
 * (a real hook-gated `git push`) and the real preflight, and compares the two.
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
const bare = (name) => { const d = `${mkdtempScratch(`a023r12-${name}-`)}.git`; dirs.push(d, d.slice(0, -4)); spawnSync('git', ['init', '-q', '--bare', '-b', 'main', d]); return d; };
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
  const dir = mkdtempScratch(`a023r12-${name}-`); dirs.push(dir);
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
  const t = mkdtempScratch(`a023r12-${name}-mate-`); dirs.push(t);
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
  const probe = mkdtempScratch('a023r12-probe-'); dirs.push(probe);
  const r = run(probe, ['init', '-q']);
  if (r.code !== 0) { console.error(`environment: scratch git init failed (${r.err}) — run under \`node scripts/confined-run.mjs --\``); cleanup(); process.exit(2); }
}

try {
  const { runPushLeakCheckForRepoAsync } = await import(pathToFileURL(path.join(ROOT, 'src', 'server', 'runtime', 'claude-runtime.ts')).href);
  const judgedUpdates = (text) => { const m = /PUSH (\d+) ref update\(s\)/.exec(text ?? ''); return m ? Number(m[1]) : null; };
  const pfs = (pf) => `preflight ${pf.verdict} remote=${pf.range?.remote} branch=${pf.range?.remoteBranch} judged ${commitsJudged(pf.text ?? '')} updates ${judgedUpdates(pf.text)}${pf.reason ? `; ${pf.reason.slice(0, 200)}` : ''}`;

  console.log('── G. the r11 IV findings: the preflight agrees with the real bare `git push`');
  {
    // G1: `git push -u <url> topic` writes branch.topic.remote = a URL; @{upstream} does not resolve.
    const r = publishedRepo('g1');
    const fork = bare('g1-fork');
    const forkUrl = `file://${fork}`;
    gitf(r.dir, 'checkout', '-q', '-b', 'topic');
    gitf(r.dir, 'config', 'branch.topic.remote', forkUrl); gitf(r.dir, 'config', 'branch.topic.merge', 'refs/heads/topic');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean work');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    const real = send(r.dir);
    check('G1 must-FAIL: a URL branch remote (as `push -u <url>` writes): the preflight judges that URL and FAILs, as the real bare push is refused there',
      pf.verdict === 'fail' && real.code !== 0 && /LEAK GATE: FAIL/.test(real.err) && remoteRef(fork, 'refs/heads/topic') === null && remoteRef(r.remote, 'refs/heads/topic') === null,
      `${pfs(pf)}; real ${brief(real)}`);
    check('G1b the URL is never echoed in the preflight output', !(pf.text ?? '').includes(fork) && !(pf.reason ?? '').includes(fork), (pf.text ?? '').slice(0, 200));
  }
  {
    // G2: push.default=matching sends every branch that exists on both sides.
    const r = publishedRepo('g2');
    gitf(r.dir, 'checkout', '-q', '-b', 'other');
    w(r.dir, 'docs/o.md', 'other\n'); commitAll(r.dir, 'other base');
    const b = send(r.dir, '-q', 'origin', 'other'); if (b.code !== 0) throw new Error(`g2 base: ${b.err}`);
    w(r.dir, 'src/leak.js', `export const k = "${SECRET}";\n`); commitAll(r.dir, 'new secret on other');
    gitf(r.dir, 'checkout', '-q', 'main');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean on main');
    gitf(r.dir, 'config', 'push.default', 'matching');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    const real = send(r.dir);
    check('G2 must-FAIL: push.default=matching — the preflight judges BOTH matching branches (2 updates) and FAILs on the secret on `other`, as the real push does',
      pf.verdict === 'fail' && judgedUpdates(pf.text) === 2 && real.code !== 0 && /2 ref update/.test(both(real)),
      `${pfs(pf)}; real ${brief(real)}`);
    gitf(r.dir, 'config', 'remote.pushDefault', 'origin');
    const pf2 = await runPushLeakCheckForRepoAsync(r.dir);
    check('G2b matching + remote.pushDefault: still FAIL with 2 updates', pf2.verdict === 'fail' && judgedUpdates(pf2.text) === 2, pfs(pf2));
  }
  {
    // G3: a --single-branch clone never fetches the other branches; their absent tips must not trigger FETCH FIRST.
    const r = publishedRepo('g3');
    gitf(r.dir, 'checkout', '-q', '-b', 'side');
    w(r.dir, 'docs/side.md', 'side\n'); commitAll(r.dir, 'side work');
    const b = send(r.dir, '-q', 'origin', 'side'); if (b.code !== 0) throw new Error(`g3 side: ${b.err}`);
    const c = mkdtempScratch('a023r12-g3-single-'); dirs.push(c);
    const cl = spawnSync('git', ['clone', '-q', '--no-local', '--single-branch', '--branch', 'main', r.remote, c], { encoding: 'utf8' });
    if (cl.status !== 0) throw new Error(`g3 clone: ${cl.stderr}`);
    ident(c);
    const h = installPrePushHook(c); if (!h.ok) throw new Error(`g3 hook: ${h.reason}`);
    w(c, 'src/leak.js', `export const k = "${SECRET}";\n`); commitAll(c, 'genuinely new secret');
    const p = send(c);
    check('G3 must-FAIL: a fully fetched --single-branch clone refusing a genuinely NEW secret does NOT say FETCH FIRST (a fetch brings nothing)',
      p.code !== 0 && /LEAK GATE: FAIL/.test(p.err) && !HINT.test(both(p)), `${brief(p)}; hint ${HINT.test(both(p))}`);
    gitf(c, 'fetch', '-q');
    const p2 = send(c);
    check('G3b ... and still none after a `git fetch`', p2.code !== 0 && !HINT.test(both(p2)), `${brief(p2)}; hint ${HINT.test(both(p2))}`);
    // G3c: same single-branch clone, but now its OWN fetched branch (main) moved: the hint is right and names the remote.
    gitf(c, 'reset', '-q', '--hard', 'HEAD~1');
    teammateAdvances(r.remote, 'g3');
    gitf(c, 'checkout', '-q', '-b', 'next');
    w(c, 'src/n.js', 'export const n = 1;\n'); commitAll(c, 'clean');
    const p3 = send(c, 'origin', 'next');
    const hl = both(p3).split('\n').find((l) => HINT.test(l)) ?? '';
    check('G3c control: in that clone, when its fetched main moved, the over-scan refusal DOES say FETCH FIRST and names `git fetch origin`',
      p3.code !== 0 && /git fetch origin/.test(hl), `${brief(p3)}; hint ${hl.slice(0, 200)}`);
    gitf(c, 'fetch', '-q', 'origin');
    const p4 = send(c, 'origin', 'next');
    check('G3d after that fetch the push judges 1 commit and passes', p4.code === 0 && cj(p4) === 1, `${brief(p4)}; judged ${cj(p4)}`);
  }
  {
    // G4: feat tracks origin/main.
    const r = publishedRepo('g4', { withSecret: false });
    gitf(r.dir, 'checkout', '-q', '-b', 'feat', '--track', 'origin/main');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); const tip = commitAll(r.dir, 'clean');
    gitf(r.dir, 'config', 'push.default', 'current');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    const real = send(r.dir);
    check('G4 must-FAIL: push.default=current — the preflight names destination `feat` (what git pushes), and both PASS',
      pf.verdict === 'pass' && pf.range?.remoteBranch === 'feat' && real.code === 0 && remoteRef(r.remote, 'refs/heads/feat') === tip && remoteRef(r.remote, 'refs/heads/main') !== tip,
      `${pfs(pf)}; real ${brief(real)}`);
    gitf(r.dir, 'checkout', '-q', '-b', 'feat2', '--track', 'origin/main');
    w(r.dir, 'src/m.js', 'export const m = 1;\n'); commitAll(r.dir, 'clean 2');
    gitf(r.dir, 'config', 'push.default', 'simple');
    const pf2 = await runPushLeakCheckForRepoAsync(r.dir);
    const real2 = send(r.dir);
    check('G4b must-FAIL: push.default=simple with a name mismatch — git refuses the bare push itself; the preflight says error (never PASS) and quotes git',
      pf2.verdict === 'error' && /does not match|upstream branch/i.test(pf2.reason ?? '') && real2.code !== 0 && remoteRef(r.remote, 'refs/heads/feat2') === null,
      `${pfs(pf2)}; real exit ${real2.code}`);
  }

  console.log('\n── F. the r10 IV findings stay fixed');
  {
    const r = publishedRepo('f1');
    teammateAdvances(r.remote, 'f1');
    gitf(r.dir, 'checkout', '-q', '-b', 'next');
    gitf(r.dir, 'config', 'branch.next.remote', 'origin'); gitf(r.dir, 'config', 'branch.next.merge', 'refs/heads/next');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); const tip = commitAll(r.dir, 'clean');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    const real = send(r.dir);
    check('F1 un-fetched remote: real push refused (safe over-scan) with FETCH FIRST naming `git fetch origin`; the preflight agrees and carries it',
      real.code !== 0 && /git fetch origin/.test(both(real)) && pf.verdict === 'fail' && HINT.test(pf.text ?? ''), `${pfs(pf)}; real ${brief(real)}`);
    gitf(r.dir, 'fetch', '-q', 'origin');
    const pf2 = await runPushLeakCheckForRepoAsync(r.dir);
    const real2 = send(r.dir);
    check('F1b after `git fetch`: the preflight PASSes judging 1 and the real push lands', pf2.verdict === 'pass' && commitsJudged(pf2.text ?? '') === 1 && real2.code === 0 && remoteRef(r.remote, 'refs/heads/next') === tip, `${pfs(pf2)}; real ${brief(real2)}`);
  }
  {
    const r = publishedRepo('f2');
    const fork = bare('f2-fork');
    gitf(r.dir, 'remote', 'add', 'fork', fork);
    gitf(r.dir, 'config', 'branch.main.pushRemote', 'fork');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean work');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    const real = send(r.dir);
    check('F2 branch.main.pushRemote=fork (fresh): the preflight targets fork and FAILs, as the real bare push does',
      pf.verdict === 'fail' && pf.range?.remote === 'fork' && real.code !== 0 && remoteRef(fork, 'refs/heads/main') === null, `${pfs(pf)}; real ${brief(real)}`);
  }

  console.log('\n── S. the dry run itself is safe and the plain cases are unchanged');
  {
    const r = publishedRepo('s1');
    w(r.dir, 'src/leak.js', `export const k = "${SECRET}";\n`); commitAll(r.dir, 'new secret');
    const before = remoteRef(r.remote, 'refs/heads/main');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    check('S1 the preflight FAILs on a new secret and transmits nothing (remote main unchanged)', pf.verdict === 'fail' && remoteRef(r.remote, 'refs/heads/main') === before, pfs(pf));
    gitf(r.dir, 'reset', '-q', '--hard', 'HEAD~1');
    const pf2 = await runPushLeakCheckForRepoAsync(r.dir);
    check('S2 up to date: nothing-to-push', pf2.verdict === 'nothing-to-push', pfs(pf2));
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean');
    const pf3 = await runPushLeakCheckForRepoAsync(r.dir);
    check('S3 an ordinary pending commit: PASS judging 1, range origin/main', pf3.verdict === 'pass' && commitsJudged(pf3.text ?? '') === 1 && pf3.range?.remote === 'origin' && pf3.range?.remoteBranch === 'main', pfs(pf3));
    gitf(r.dir, 'remote', 'set-url', '--add', '--push', 'origin', bare('s1-mirror'));
    gitf(r.dir, 'remote', 'set-url', '--add', '--push', 'origin', r.remote);
    const pf4 = await runPushLeakCheckForRepoAsync(r.dir);
    check('S4 two push locations (one fresh): FAIL, both labelled by index, never by URL', pf4.verdict === 'fail' && /PUSH LOCATION 1\/2 of origin/.test(pf4.text ?? '') && /PUSH LOCATION 2\/2 of origin/.test(pf4.text ?? '') && !(pf4.text ?? '').includes(r.remote), pfs(pf4));
    const n = mkdtempScratch('a023r12-s5-'); dirs.push(n);
    gitf(n, 'init', '-q', '-b', 'main'); ident(n); w(n, 'a', 'a\n'); commitAll(n, 'a');
    const hn = installPrePushHook(n); if (!hn.ok) throw new Error(`s5 hook: ${hn.reason}`);
    const pf5 = await runPushLeakCheckForRepoAsync(n);
    check('S5 no remote at all: nothing-to-push', pf5.verdict === 'nothing-to-push', pfs(pf5));
    gitf(r.dir, 'checkout', '-q', '--detach');
    const pf6 = await runPushLeakCheckForRepoAsync(r.dir);
    check('S6 detached HEAD: an error quoting git (git refuses a bare push), never PASS', pf6.verdict === 'error', pfs(pf6));
  }
  console.log('\n── R. r12 rescope (IV mx1q2kp3): advisory, no URL echo, the hint reads only fetch locations');
  {
    const ADV = /PUSH PREFLIGHT \(advisory\)/;
    const leaks = (pf, needle) => JSON.stringify({ t: pf.text ?? '', r: pf.reason ?? '', g: pf.range ?? null }).includes(needle);
    // R1: URL branch remote: the URL appears nowhere, including range.
    const r = publishedRepo('r1', { withSecret: false });
    const fork = bare('r1-fork');
    gitf(r.dir, 'checkout', '-q', '-b', 'topic');
    gitf(r.dir, 'config', 'branch.topic.remote', `file://${fork}`); gitf(r.dir, 'config', 'branch.topic.merge', 'refs/heads/topic');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    check('R1 must-FAIL: a URL branch remote — the push URL is in neither text, reason nor range (range.remote is null)', !leaks(pf, fork) && pf.range?.remote === null && ADV.test(pf.text ?? ''), pfs(pf));
    // R2: an unreachable credentialed URL and a dead path: git's message (which quotes them) is never echoed.
    gitf(r.dir, 'config', 'branch.topic.remote', ['https://user', ':tok-CREDSECRET', '@127.0.0.1:1/private-PATHSECRET/repo.git'].join(''));
    const pf2 = await runPushLeakCheckForRepoAsync(r.dir);
    check('R2 must-FAIL: unreachable credentialed URL — error, and neither the credential, the host nor the path is echoed', pf2.verdict === 'error' && !leaks(pf2, 'CREDSECRET') && !leaks(pf2, 'PATHSECRET') && !leaks(pf2, '127.0.0.1') && ADV.test(pf2.reason ?? ''), pfs(pf2));
    gitf(r.dir, 'checkout', '-q', 'main');
    gitf(r.dir, 'remote', 'set-url', '--push', 'origin', '/nonexistent/tok-PATHSECRET/repo.git');
    w(r.dir, 'src/m.js', 'export const m = 1;\n'); commitAll(r.dir, 'clean 2');
    const pf3 = await runPushLeakCheckForRepoAsync(r.dir);
    check('R3 must-FAIL: a dead pushurl path — error, path not echoed', pf3.verdict === 'error' && !leaks(pf3, 'PATHSECRET'), pfs(pf3));
  }
  {
    // R4: origin fetches from A (fully fetched) and pushes to B whose main moved: a fetch of origin reads A only.
    const a = publishedRepo('r4', { withSecret: false });
    const b = bare('r4-b');
    const s = send(a.dir, '-q', '--no-verify', b, 'main'); if (s.code !== 0) throw new Error(`r4 seed b: ${s.err}`);
    teammateAdvances(b, 'r4');
    gitf(a.dir, 'remote', 'set-url', '--push', 'origin', b);
    gitf(a.dir, 'checkout', '-q', '-b', 'leak');
    w(a.dir, 'src/leak.js', `export const k = "${SECRET}";\n`); commitAll(a.dir, 'genuinely new secret');
    const p = send(a.dir, 'origin', 'leak');
    check('R4 must-FAIL: url=A (fetched), pushurl=B (moved) — refusing a NEW secret does not tell the user to `git fetch origin` (it reads A)', p.code !== 0 && /LEAK GATE: FAIL/.test(p.err) && !HINT.test(both(p)), `${brief(p)}; hint ${(both(p).split('\n').find((l) => HINT.test(l)) ?? '').slice(0, 160)}`);
  }
  {
    // R5: non-fast-forward — the preflight forecasts only the leak gate and SAYS so.
    const r = publishedRepo('r5', { withSecret: false });
    teammateAdvances(r.remote, 'r5');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'diverged');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    const real = send(r.dir);
    check('R5 non-fast-forward, un-fetched: git rejects the real push; the preflight output states it is advisory and that git may still reject (e.g. non-fast-forward)',
      real.code !== 0 && /PUSH PREFLIGHT \(advisory\)/.test(`${pf.text ?? ''}${pf.reason ?? ''}`) && /non-fast-forward/.test(`${pf.text ?? ''}${pf.reason ?? ''}`), `${pfs(pf)}; real exit ${real.code}`);
    gitf(r.dir, 'fetch', '-q', 'origin');
    const pf2 = await runPushLeakCheckForRepoAsync(r.dir);
    check('R5b same, after fetch (git rejects locally, the hook gets no update): nothing-to-push does NOT claim "everything is up to date" alone; it names the rejection case',
      pf2.verdict === 'nothing-to-push' && /rejects the refs, e\.g\. non-fast-forward/.test(pf2.reason ?? ''), pfs(pf2));
  }
  {
    // R6 (r12 fallback IV mx1qi39e B): remote `a` has url `b` (a relative path) and another remote is
    // NAMED `b` (the fully published origin). `git ls-remote b` would list the NAMED remote's tips,
    // subtract them, and let the secret-bearing history reach ./b unscanned.
    const r = publishedRepo('r6');
    gitf(r.dir, 'remote', 'add', 'b', r.remote);
    const ib = spawnSync('git', ['init', '-q', '--bare', '-b', 'main', path.join(r.dir, 'b')], { encoding: 'utf8' });
    if (ib.status !== 0) throw new Error(`r6 init ./b: ${ib.stderr}`);
    fs.appendFileSync(path.join(r.dir, '.git', 'info', 'exclude'), '/b/\n');
    gitf(r.dir, 'remote', 'add', 'a', 'b');
    const p = send(r.dir, 'a', 'main');
    check('R6 must-FAIL: url `b` equal to another remote NAME `b` — the hook lists the PATH ./b, so the old published secret is new there and the push is REFUSED (nothing reaches ./b)',
      p.code !== 0 && /LEAK GATE: FAIL/.test(p.err) && remoteRef(path.join(r.dir, 'b'), 'refs/heads/main') === null, `${brief(p)}; ./b main ${remoteRef(path.join(r.dir, 'b'), 'refs/heads/main')}`);
  }
  void ZERO; void runHook;
} catch (e) {
  failN++;
  console.log(`FAIL  fixture error: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`);
} finally {
  cleanup();
}
console.log(`\nverify-arch-023-r12: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
