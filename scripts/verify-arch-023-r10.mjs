#!/usr/bin/env node
/**
 * ARCH-023 r10 (REDESIGN, design review bba1368a): the push gate subtracts ONLY what the push
 * DESTINATION advertises.
 *
 *   npm run confined -- node scripts/verify-arch-023-r10.mjs     (scratch git: run confined)
 *
 * Property: every object a push publishes is judged, whatever the host's remote-tracking refs
 * say. The subtraction set is exactly:
 *   - the per-ref remote shas git hands the pre-push hook on stdin, plus
 *   - the tips `git ls-remote <$2>` lists that exist locally.
 * The hook passes the destination location ($2), never the remote name. When the destination
 * cannot be listed, only the stdin shas are subtracted, a new ref scans its full history, and a
 * note is printed.
 *
 * Every case drives REAL git: a real `git push` through the installed hook, or the installed
 * hook script itself, and the real runtime preflight (runPushLeakCheckForRepoAsync).
 * M4 is the measured case. It uses a scratch clone of THIS repository with its real origin/main
 * as the stale tracking ref, set-url to a fresh bare repo, and requires every commit on main to
 * be judged.
 * The must-FAIL proof is to run this same file from an export of the pre-r10 tree. The M cases
 * fail there; the P cases are anti-regressions and pass on both trees.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempScratch } from './lib/scratch.mjs';
import { installPrePushHook, checkPrePushHook, prePushHookPath, prePushHookText, PRE_PUSH_MARKER } from './lib/pre-push-hook.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const GATE = path.join(HERE, 'leak-gate.mjs');
// The live repo whose history the measured case M4 clones (read-only: `git clone` only reads it).
const REAL_REPO = process.env.ARCH023_REAL_REPO || ROOT;

const SECRET = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
const NOREPLY = '1+fixture@users.noreply.github.com';
const ZERO = '0'.repeat(40);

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
const bare = (name) => { const d = `${mkdtempScratch(`a023r10-${name}-`)}.git`; dirs.push(d, d.slice(0, -4)); spawnSync('git', ['init', '-q', '--bare', '-b', 'main', d]); return d; };
const commitsJudged = (text) => { const m = /PUSH \d+ ref update\(s\), (\d+) commit\(s\)/.exec(text); return m ? Number(m[1]) : null; };
const cj = (r) => commitsJudged(`${r.out}\n${r.err}`);
const brief = (r) => `exit ${r.code}; ${((`${r.out}\n${r.err}`).split('\n').find((l) => /LEAK GATE: (FAIL|PASS|ABORT)|pre-push:/.test(l)) ?? '').slice(0, 260)}`;

/** A repo with a clean base, then an old secret added and removed, all PUBLISHED before any hook existed. */
function publishedRepo(name) {
  const dir = mkdtempScratch(`a023r10-${name}-`); dirs.push(dir);
  const remote = bare(`${name}-origin`);
  gitf(dir, 'init', '-q', '-b', 'main');
  gitf(dir, 'config', 'user.email', NOREPLY); gitf(dir, 'config', 'user.name', 'fixture');
  w(dir, 'README.md', '# fixture\n'); commitAll(dir, 'base');
  w(dir, 'src/config.js', `export const token = "${SECRET}";\n`); commitAll(dir, 'add config');
  fs.rmSync(path.join(dir, 'src/config.js')); commitAll(dir, 'remove config');
  gitf(dir, 'remote', 'add', 'origin', remote);
  const b = send(dir, '-q', '-u', 'origin', 'main');
  if (b.code !== 0) throw new Error(`base push: ${b.err}`);
  const h = installPrePushHook(dir);
  if (!h.ok) throw new Error(`install hook: ${h.reason}`);
  return { dir, remote, base: gitf(dir, 'rev-parse', 'HEAD') };
}
/** Run the INSTALLED hook script exactly as git would: argv $1 $2, the ref lines on stdin. */
function runHook(dir, name, url, lines) {
  const r = spawnSync('bash', [prePushHookPath(dir), name, url], { cwd: dir, encoding: 'utf8', input: `${lines.join('\n')}\n`, maxBuffer: 256 * 1024 * 1024 });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

{
  const probe = mkdtempScratch('a023r10-probe-'); dirs.push(probe);
  const r = run(probe, ['init', '-q']);
  if (r.code !== 0) { console.error(`environment: scratch git init failed (${r.err}) — run under \`npm run confined --\``); process.exit(2); }
}

try {
  console.log('── M. must-FAIL on the pre-r10 tree: nothing published is hidden by a stale or forged host view');
  {
    // M1: set-url to a FRESH repository, so the stale tracking refs no longer describe the destination.
    const r = publishedRepo('m1');
    const fresh = bare('m1-fresh');
    gitf(r.dir, 'remote', 'set-url', 'origin', fresh);
    const p = send(r.dir, 'origin', 'main');
    const landed = remoteRef(fresh, 'refs/heads/main');
    check('M1 after `git remote set-url origin <fresh repo>`, the old secret history is judged and the push is REFUSED (nothing lands)',
      p.code !== 0 && landed === null && /LEAK GATE: FAIL/.test(p.err) && cj(p) === 3, `${brief(p)}; judged ${cj(p)}; landed ${landed}`);
  }
  {
    // M2: a second push location (a mirror) added beside the original. Each location is judged on its own.
    const r = publishedRepo('m2');
    const fresh = bare('m2-mirror');
    gitf(r.dir, 'remote', 'set-url', '--add', '--push', 'origin', r.remote);
    gitf(r.dir, 'remote', 'set-url', '--add', '--push', 'origin', fresh);
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean work');
    const p = send(r.dir, 'origin', 'main');
    check('M2 a fresh SECOND push location is judged on its own history: the mirror is refused, and the old secret does not land there',
      remoteRef(fresh, 'refs/heads/main') === null && /LEAK GATE: FAIL/.test(p.err), `${brief(p)}; mirror main ${remoteRef(fresh, 'refs/heads/main')}`);
    check('M2b …while the original location (which has the history) judged only the 1 new commit and accepted it',
      remoteRef(r.remote, 'refs/heads/main') === gitf(r.dir, 'rev-parse', 'HEAD'), `origin main ${remoteRef(r.remote, 'refs/heads/main')}`);
  }
  {
    // M3: a forged (or just wrong) tracking ref: update-ref refs/remotes/origin/main HEAD.
    const r = publishedRepo('m3');
    gitf(r.dir, 'checkout', '-q', '-b', 'feat');
    w(r.dir, 'src/leak.js', `export const k = "${SECRET}";\n`); const tip = commitAll(r.dir, 'new secret');
    gitf(r.dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    const p = send(r.dir, 'origin', 'feat');
    check('M3 `git update-ref refs/remotes/origin/main HEAD` does not hide a NEW secret commit on a new branch: REFUSED',
      p.code !== 0 && remoteRef(r.remote, 'refs/heads/feat') === null && /LEAK GATE: FAIL/.test(p.err), `${brief(p)}; tip ${tip.slice(0, 12)}`);
  }
  {
    // M4 (MEASURED): this repository, its real origin/main as the stale tracking ref, set-url to a fresh repo.
    const clone = mkdtempScratch('a023r10-m4-'); dirs.push(clone);
    const c = spawnSync('git', ['clone', '-q', '--no-checkout', REAL_REPO, clone], { encoding: 'utf8' });
    if (c.status !== 0) throw new Error(`clone: ${c.stderr}`);
    // ARCH023_STALE_ORIGIN: the must-FAIL run clones a bundle of this repo, which carries no tracking ref.
    const realOrigin = process.env.ARCH023_STALE_ORIGIN || run(REAL_REPO, ['rev-parse', '--verify', '-q', 'refs/remotes/origin/main']).out;
    const mainSha = gitf(clone, 'rev-parse', 'refs/heads/main');
    for (const ref of gitf(clone, 'for-each-ref', '--format=%(refname)', 'refs/remotes/').split('\n').filter(Boolean)) gitf(clone, 'update-ref', '-d', ref);
    if (realOrigin && run(clone, ['cat-file', '-e', realOrigin]).code === 0) gitf(clone, 'update-ref', 'refs/remotes/origin/main', realOrigin);
    const fresh = bare('m4-fresh');
    gitf(clone, 'remote', 'set-url', 'origin', fresh);
    const h = installPrePushHook(clone);
    if (!h.ok) throw new Error(`install hook (m4): ${h.reason}`);
    const total = Number(gitf(clone, 'rev-list', '--count', mainSha));
    const t0 = Date.now();
    const g = runHook(clone, 'origin', fresh, [`refs/heads/main ${mainSha} refs/heads/main ${ZERO}`]);
    const judged = commitsJudged(`${g.out}\n${g.err}`);
    check(`M4 MEASURED: a clone of this repo (stale origin/main ${realOrigin ? realOrigin.slice(0, 7) : 'none'}), set-url to a fresh repo: ALL ${total} commits of main are judged`,
      judged === total, `judged ${judged} of ${total} (${Date.now() - t0} ms); ${brief(g)}`);
  }

  console.log('\n── P. anti-regressions: published history the destination really has is still subtracted');
  {
    const r = publishedRepo('p1');
    gitf(r.dir, 'checkout', '-q', '-b', 'next');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); const tip = commitAll(r.dir, 'clean work');
    const p = send(r.dir, 'origin', 'next');
    check('P1 a NEW branch to a remote that already has main judges only its 1 new commit and passes (the old published secret does not block it)',
      p.code === 0 && remoteRef(r.remote, 'refs/heads/next') === tip && cj(p) === 1 && /tip\(s\) advertised by the push destination subtracted/.test(`${p.out}\n${p.err}`), `${brief(p)}; remote next ${remoteRef(r.remote, 'refs/heads/next')} tip ${tip} judged ${cj(p)}`);
    gitf(r.dir, 'tag', '-a', '-m', 'v1', 'v1', r.base);
    const t = send(r.dir, 'origin', 'v1');
    check('P2 a new annotated TAG on a published commit judges 0 commits and passes', t.code === 0 && remoteRef(r.remote, 'refs/tags/v1') !== null && cj(t) === 0, brief(t));
    gitf(r.dir, 'checkout', '-q', '-b', 'next2');
    w(r.dir, 'src/leak.js', `export const k = "${SECRET}";\n`); commitAll(r.dir, 'one new secret');
    const bad = send(r.dir, 'origin', 'next2');
    check('P3 the same with ONE new secret commit is refused', bad.code !== 0 && remoteRef(r.remote, 'refs/heads/next2') === null && /LEAK GATE: FAIL/.test(bad.err), brief(bad));
    const ff = gitf(r.dir, 'checkout', '-q', 'main');
    void ff;
    w(r.dir, 'src/m.js', 'export const m = 1;\n'); const mt = commitAll(r.dir, 'main work');
    const fp = send(r.dir, 'origin', 'main');
    check('P4 an ordinary fast-forward push of main judges only the new commit', fp.code === 0 && remoteRef(r.remote, 'refs/heads/main') === mt && cj(fp) === 1, brief(fp));
  }
  {
    // P5: an UNREACHABLE destination (the gate run directly, as the hook would run it).
    const r = publishedRepo('p5');
    gitf(r.dir, 'checkout', '-q', '-b', 'nb');
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); const tip = commitAll(r.dir, 'clean');
    const g = runHook(r.dir, 'origin', path.join(r.dir, 'no-such-remote.git'), [`refs/heads/nb ${tip} refs/heads/nb ${ZERO}`]);
    const text = `${g.out}\n${g.err}`;
    check('P5 an unreachable destination: a new ref gets a FULL-history scan (all 4 commits, refused on the old secret) plus a note, never a pass',
      g.code !== 0 && commitsJudged(text) === 4 && /could not be listed|listing its refs failed/.test(text), `${brief(g)}; judged ${commitsJudged(text)}`);
    const g2 = runHook(r.dir, 'origin', path.join(r.dir, 'no-such-remote.git'), [`refs/heads/main ${tip} refs/heads/main ${r.base}`]);
    check('P5b …but the per-ref remote sha git hands the hook is still subtracted (an update of a published branch judges 1 commit)', g2.code === 0 && commitsJudged(`${g2.out}\n${g2.err}`) === 1, brief(g2));
    // P6: a URL carrying a credential is never echoed (the destination refuses the connection).
    const tokenUrl = `https://fixture-user:${'tok'}${'en'}ZZ9fixtureSECRETpart@127.0.0.1:9/x.git`;
    const g3 = spawnSync(process.execPath, [GATE, '--summary', '--push-range', `--push-url=${tokenUrl}`], { cwd: r.dir, encoding: 'utf8', input: `refs/heads/main ${tip} refs/heads/main ${r.base}\n` });
    check('P6 a push URL with an embedded credential is not echoed in the gate output', !/ZZ9fixtureSECRETpart/.test(`${g3.stdout}${g3.stderr}`) && g3.status === 0, `exit ${g3.status}`);
    // P7: a legacy --push-remote (an older hook) is ignored with a note: per-ref shas only.
    const g4 = spawnSync(process.execPath, [GATE, '--summary', '--push-range', '--push-remote=origin'], { cwd: r.dir, encoding: 'utf8', input: `refs/heads/nb ${tip} refs/heads/nb ${ZERO}\n` });
    check('P7 a legacy --push-remote=origin no longer subtracts tracking refs: full history + a reinstall note',
      commitsJudged(`${g4.stdout}\n${g4.stderr}`) === 4 && /reinstall it with scripts\/install-hooks\.mjs/.test(`${g4.stdout}\n${g4.stderr}`), `exit ${g4.status}; judged ${commitsJudged(`${g4.stdout}\n${g4.stderr}`)}`);
  }

  console.log('\n── H. the hook passes the destination location and older hooks are upgraded');
  {
    const text = prePushHookText(null);
    check('H1 the hook text passes --push-url="$2" and no remote name', /--push-url="\$2"/.test(text) && !/--push-remote/.test(text), text.split('\n').filter((l) => /exec node/.test(l)).join(' '));
    const tracked = fs.readFileSync(path.join(ROOT, '.githooks', 'pre-push'), 'utf8');
    check('H2 the tracked .githooks/pre-push is byte-identical to the generated text', tracked === text);
    const r = publishedRepo('h3');
    const p = prePushHookPath(r.dir);
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(PRE_PUSH_MARKER, 'orchard-pre-push-leak-gate v2 (ARCH-023)').replace('--push-url="$2"', '--push-remote="$1"'));
    const c = checkPrePushHook(r.dir);
    const up = installPrePushHook(r.dir);
    check('H3 an installed v2 hook is reported OLDER (with the fix command) and the installer upgrades it in place',
      !c.ok && /OLDER/.test(c.reason) && /install-hooks\.mjs/.test(c.reason) && up.ok && up.changed && /--push-url="\$2"/.test(fs.readFileSync(p, 'utf8')), `${c.reason}; upgrade ok=${up.ok} changed=${up.changed}`);
  }

  console.log('\n── R. the runtime preflight (runPushLeakCheckForRepoAsync) runs once per push location');
  {
    const { runPushLeakCheckForRepoAsync } = await import(pathToFileURL(path.join(ROOT, 'src', 'server', 'runtime', 'claude-runtime.ts')).href);
    const r = publishedRepo('r1');
    const fresh = bare('r1-fresh');
    gitf(r.dir, 'remote', 'set-url', 'origin', fresh);
    w(r.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r.dir, 'clean work');
    const pf = await runPushLeakCheckForRepoAsync(r.dir);
    check('R1 after set-url to a fresh repo, the preflight says FAIL (the old secret history will be judged), not pass or nothing-to-push',
      pf.verdict === 'fail', `${pf.verdict}: ${(pf.reason ?? pf.text ?? '').split('\n').find((l) => /FAIL|PASS|PUSH/.test(l)) ?? ''}`);
    const r2 = publishedRepo('r2');
    const mirror = bare('r2-mirror');
    gitf(r2.dir, 'remote', 'set-url', '--add', '--push', 'origin', r2.remote);
    gitf(r2.dir, 'remote', 'set-url', '--add', '--push', 'origin', mirror);
    w(r2.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r2.dir, 'clean work');
    const pf2 = await runPushLeakCheckForRepoAsync(r2.dir);
    check('R2 with a second, fresh push location the preflight is FAIL and reports both locations',
      pf2.verdict === 'fail' && /PUSH LOCATION 1\/2/.test(pf2.text ?? '') && /PUSH LOCATION 2\/2/.test(pf2.text ?? '') && !(pf2.text ?? '').includes(mirror), `${pf2.verdict}`);
    const r3 = publishedRepo('r3');
    w(r3.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(r3.dir, 'clean work');
    const pf3 = await runPushLeakCheckForRepoAsync(r3.dir);
    check('R3 control: an ordinary pending commit on a published main is a preflight PASS judging 1 commit', pf3.verdict === 'pass' && commitsJudged(pf3.text ?? '') === 1, `${pf3.verdict}; judged ${commitsJudged(pf3.text ?? '')}`);
  }
} catch (e) {
  failN++;
  console.log(`FAIL  fixture error: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`);
} finally {
  cleanup();
}
console.log(`\nverify-arch-023-r10: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
