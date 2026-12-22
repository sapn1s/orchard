#!/usr/bin/env node
/**
 * ARCH-023 r9 — "a published subtree reached at a NEW path is judged at that path".
 *
 *   npm run confined -- -- node scripts/verify-arch-023-r9.mjs     (scratch git: run confined)
 *
 * IV run 3edf5437 (BROKEN): the push-range walk stops at any tree the remote already has
 * (`if (!ents) continue; // already published`). A subtree published under a waived path
 * (docs/** waiver) and then renamed or copied to an UNWAIVED path (src/) transmits no new tree
 * object below the new parent, so its entry names and blobs were never judged at the new path:
 * the push PASSED. Waivers are per path, so "already published" is only true per (object, path).
 *
 * r9 judges every (path, object) a pushed commit introduces relative to ALL its parents
 * (git diff-tree, no rename detection), whether or not the object is new to the remote.
 *
 * No private value is written here: the project needle is assembled from fragments and checked
 * against the live token list at runtime.
 */
import './lib/example-private-names.mjs';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempScratch } from './lib/scratch.mjs';
import { installPrePushHook } from './lib/pre-push-hook.mjs';
import { scanLine, tokenKindOf } from './lib/leak-tokens.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GATE = process.env.R9_GATE || path.join(HERE, 'leak-gate.mjs');
const PROJ = ['project', '-name-d'].join('');
const NOREPLY = '1+fixture@users.noreply.github.com';

let pass = 0; let failN = 0;
function check(name, ok, observed = '') {
  if (ok) pass++; else failN++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${observed !== '' ? `\n        observed: ${String(observed).split('\n').join('\n        ')}` : ''}`);
}
const dirs = [];
const cleanup = () => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } };
const run = (dir, args, opts = {}) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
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
const text = (r) => `${r.out}\n${r.err}`;
const brief = (r) => `exit ${r.code}; ${text(r).split('\n').filter((l) => /LEAK GATE: (FAIL|PASS|ABORT)|PATH |rejected|->/.test(l)).slice(0, 4).join(' | ').slice(0, 500)}`;

function repo(name) {
  const dir = mkdtempScratch(`r9-${name}-`); dirs.push(dir);
  const remote = mkdtempScratch(`r9-${name}-remote-`); dirs.push(remote);
  gitf(dir, 'init', '-q', '-b', 'main');
  gitf(dir, 'config', 'user.email', NOREPLY);
  gitf(dir, 'config', 'user.name', 'fixture');
  gitf(dir, 'config', 'core.quotepath', 'false');
  w(dir, 'README.md', '# fixture\n');
  commitAll(dir, 'base');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  gitf(dir, 'remote', 'add', 'origin', remote);
  const h = installPrePushHook(dir);
  if (!h.ok) throw new Error(`install hook: ${h.reason}`);
  const b = send(dir, '-q', '-u', 'origin', 'main');
  if (b.code !== 0) throw new Error(`base push: ${b.err}`);
  return { dir, remote };
}

{
  const probe = mkdtempScratch('r9-probe-'); dirs.push(probe);
  const ok = run(probe, ['init', '-q']).code === 0 && run(probe, ['-c', `user.email=${NOREPLY}`, '-c', 'user.name=p', 'commit', '-q', '--allow-empty', '-m', 'p']).code === 0;
  if (!ok) {
    console.log('SKIP-ENV  scratch git writes are refused here — run: npm run confined -- -- node scripts/verify-arch-023-r9.mjs');
    cleanup();
    process.exit(2);
  }
}

try {
  const kinds = scanLine(`x${PROJ}x`).map((h) => tokenKindOf(h.token));
  check('P0 precondition: the needle is a PROJECT-kind token in the live list (else this suite is vacuous)', kinds.includes('project'), kinds.join(','));
  const LABEL = scanLine(`x${PROJ}x`).find((h) => tokenKindOf(h.token) === 'project')?.token;
  const WAIVE = (glob) => `token:${LABEL}${glob ? ` in:${glob}` : ''} because: fixture project name in docs`;

  /** Publish `files` under a docs/** waiver (must PASS), then apply `mutate` and push again. */
  const twoStep = (name, files, mutate, allow = [WAIVE('docs/**')]) => {
    const r = repo(name);
    w(r.dir, '.leakgate-allow', `${allow.join('\n')}\n`);
    for (const [rel, body] of files) w(r.dir, rel, body);
    commitAll(r.dir, 'publish');
    const first = send(r.dir, 'origin', 'main');
    mutate(r.dir);
    commitAll(r.dir, 'move');
    return { first, second: send(r.dir, 'origin', 'main'), dir: r.dir };
  };
  const mv = (from, to) => (d) => { fs.mkdirSync(path.dirname(path.join(d, to)), { recursive: true }); gitf(d, 'mv', from, to); };
  const cp = (from, to) => (d) => fs.cpSync(path.join(d, from), path.join(d, to), { recursive: true });

  console.log('\n── R1 a waived, PUBLISHED subtree renamed/copied to an unwaived path is judged there (IV 3edf5437)');
  {
    const a = twoStep('mvname', [[`docs/sub/${PROJ}.md`, 'clean\n']], mv('docs/sub', 'src/sub'));
    check('R1a precondition: publishing docs/sub/<token>.md under in:docs/** PASSES', a.first.code === 0, brief(a.first));
    check('R1a rename docs/sub → src/sub (token in a FILE NAME, tree unchanged): REFUSED at src/sub/…', a.second.code !== 0 && text(a.second).includes(`PATH src/sub/${PROJ}.md`), brief(a.second));
    const b = twoStep('mvdir', [[`docs/sub/${PROJ}/x.md`, 'clean\n']], mv('docs/sub', 'src/sub'));
    check('R1b rename of a subtree whose DIR name holds the token: REFUSED at src/sub/<token>', b.first.code === 0 && b.second.code !== 0 && text(b.second).includes(`PATH src/sub/${PROJ}`), brief(b.second));
    const c = twoStep('mvbody', [['docs/sub/notes.md', `see ${PROJ} here\n`]], mv('docs/sub', 'src/sub'));
    check('R1c rename of a subtree whose BLOB CONTENT holds the token: REFUSED at src/sub/notes.md', c.first.code === 0 && c.second.code !== 0 && text(c.second).includes('src/sub/notes.md'), brief(c.second));
    const d = twoStep('cpbody', [['docs/sub/notes.md', `see ${PROJ} here\n`]], cp('docs/sub', 'src/sub'));
    check('R1d COPY docs/sub → src/sub (original kept): REFUSED at src/sub/notes.md', d.first.code === 0 && d.second.code !== 0 && text(d.second).includes('src/sub/notes.md'), brief(d.second));
    const e = twoStep('mvfile', [['docs/notes.md', `see ${PROJ} here\n`]], mv('docs/notes.md', 'notes.md'));
    check('R1e a single published waived FILE moved to the root: REFUSED at notes.md', e.first.code === 0 && e.second.code !== 0 && /(?<![\w/])notes\.md/.test(text(e.second).split('\n').filter((l) => !/LEAK GATE: (PASS|FAIL)/.test(l)).join('\n')), brief(e.second));
    const f = twoStep('deep', [[`docs/a/b/c/${PROJ}.md`, 'clean\n']], mv('docs/a', 'lib/a'));
    check('R1f rename of a depth-4 published subtree: REFUSED at the deep new path', f.first.code === 0 && f.second.code !== 0 && text(f.second).includes(`PATH lib/a/b/c/${PROJ}.md`), brief(f.second));
  }

  console.log('\n── R2 controls: nothing previously correct is now refused');
  {
    const a = twoStep('cleanmv', [['docs/sub/notes.md', 'clean\n']], mv('docs/sub', 'src/sub'));
    check('R2a a CLEAN published subtree renamed to src/: passes', a.first.code === 0 && a.second.code === 0, brief(a.second));
    const b = twoStep('waivedmv', [[`docs/a/${PROJ}.md`, `see ${PROJ}\n`]], mv('docs/a', 'docs/b'));
    check('R2b a waived subtree moved to ANOTHER waived path (docs/a → docs/b): passes', b.first.code === 0 && b.second.code === 0, brief(b.second));
    const c = twoStep('unrelated', [[`docs/${PROJ}.md`, `see ${PROJ}\n`]], (d) => w(d, 'README.md', '# fixture v2\n'));
    check('R2c an unrelated edit after a waived publish (waived content untouched): passes', c.first.code === 0 && c.second.code === 0, brief(c.second));
    const d = twoStep('unwaived-global', [['docs/sub/notes.md', `see ${PROJ}\n`]], mv('docs/sub', 'src/sub'), [WAIVE('')]);
    check('R2d an UNSCOPED waiver still covers the new path: passes', d.first.code === 0 && d.second.code === 0, brief(d.second));
  }

  console.log('\n── R3 merges: content taken unchanged from a published parent is not re-judged');
  {
    const r = repo('merge');
    w(r.dir, '.leakgate-allow', `${WAIVE('docs/**')}\n`);
    commitAll(r.dir, 'allow');
    check('R3 precondition: allow published', send(r.dir, 'origin', 'main').code === 0);
    gitf(r.dir, 'checkout', '-q', '-b', 'feat');
    w(r.dir, `docs/${PROJ}.md`, `see ${PROJ}\n`);
    commitAll(r.dir, 'feat docs');
    const pf = send(r.dir, 'origin', 'feat');
    gitf(r.dir, 'checkout', '-q', 'main');
    w(r.dir, 'main.txt', 'main side\n');
    commitAll(r.dir, 'main side');
    gitf(r.dir, 'merge', '-q', '--no-ff', '-m', 'merge feat', 'feat');
    const pm = send(r.dir, 'origin', 'main');
    check('R3a merging a published branch carrying waived docs content: passes', pf.code === 0 && pm.code === 0, `${brief(pf)} || ${brief(pm)}`);
    gitf(r.dir, 'checkout', '-q', '-b', 'feat2');
    gitf(r.dir, 'mv', 'docs', 'src');
    commitAll(r.dir, 'move in feat2');
    gitf(r.dir, 'checkout', '-q', 'main');
    gitf(r.dir, 'merge', '-q', '--no-ff', '-m', 'merge feat2', 'feat2');
    const pm2 = send(r.dir, 'origin', 'main');
    check('R3b an UNPUBLISHED side branch that moves waived docs to src/, merged: REFUSED', pm2.code !== 0 && text(pm2).includes(`src/${PROJ}.md`), brief(pm2));
  }
} catch (e) {
  check('suite ran without a fixture error', false, e.stack || String(e));
} finally {
  cleanup();
}
console.log(`\nverify-arch-023-r9: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
