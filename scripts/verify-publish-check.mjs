#!/usr/bin/env node
/**
 * publish-check.mjs refuses each kind of commit it promises to refuse, and passes a clean one.
 * Every case is a small repository of its own, so each refusal has exactly one cause.
 *
 *   node scripts/verify-publish-check.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPrivateNames } from './lib/private-names.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-check-suite-'));
let failed = 0, passed = 0, n = 0;
const check = (name, ok, seen = '') => {
  ok ? passed++ : failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      saw: ${seen}`}`);
};

const ticket = (id, status) => `# ${id} — a ticket\n\n- **Status:** ${status}\n- **Severity:** low\n`;
const checked = (id, verdict, day) => ({ id, provider: 'anthropic', model: null, run_id: `run-${id}-${day}`, verdict, verdict_on: `2026-01-${day}`, author: 'test' });

// The example names, plus a project registry with one fictional project.
const registry = path.join(tmp, 'registry.json');
fs.writeFileSync(registry, JSON.stringify({ projects: [{ name: 'quartz_ledger', hostPath: '/srv/quartz_ledger' }] }));
const example = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'private-names.example.json'), 'utf8'));
const lists = { withProjects: path.join(tmp, 'names.json'), withoutProjects: path.join(tmp, 'names-only.json') };
fs.writeFileSync(lists.withProjects, JSON.stringify({ ...example, sources: { projects: registry } }));
fs.writeFileSync(lists.withoutProjects, JSON.stringify(example));
process.env.ORCHARD_EXTRA_PRIVATE_NAMES = lists.withProjects;

/** A repository with one clean commit, then one commit with `files` and `message`. */
function repoWith({ files = { 'a.mjs': 'export const a = 2;\n' }, message = 'a: count from two', board = true } = {}) {
  const dir = path.join(tmp, `repo${++n}`);
  const write = (all) => {
    for (const [f, text] of Object.entries(all)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), text);
    }
  };
  const git = (...a) => {
    const r = spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${a[0]}: ${r.stderr}`);
  };
  write({ 'package.json': '{ "private": true }\n', 'tsconfig.json': '{ "compilerOptions": { "allowJs": true, "checkJs": true, "noEmit": true, "module": "nodenext", "types": [] }, "include": ["*.mjs"] }\n', 'a.mjs': 'export const a = 1;\n' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@users.noreply.github.com');
  git('add', '.');
  git('commit', '-q', '-m', 'start');
  write(files);
  git('add', '.');
  git('commit', '-q', '-m', message);
  if (board) {
    write({
      'docs/bugs/INDEX.md': '# Board\n',
      'docs/bugs/BUG-001-finished.md': ticket('BUG-001', 'VERIFIED'),
      'docs/bugs/BUG-002-open.md': ticket('BUG-002', 'OPEN'),
      'docs/bugs/BUG-004-broken.md': ticket('BUG-004', 'VERIFIED'),
      'docs/bugs/BUG-005-unchecked.md': ticket('BUG-005', 'VERIFIED'),
      'docs/bugs/BUG-006-fixed-later.md': ticket('BUG-006', 'VERIFIED'),
      'docs/bugs/verification-ledger.json': JSON.stringify({ schema: 'orchard-verification-ledger/1', entries: [
        checked('BUG-001', 'holds', '02'), checked('BUG-004', 'holds', '02'), checked('BUG-004', 'broken', '03'),
        checked('BUG-006', 'broken', '02'), checked('BUG-006', 'holds', '03'),
      ] }),
    });
  }
  return dir;
}

function run(repo, env = {}, base = 'HEAD~1') {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'publish-check.mjs'), `--repo=${repo}`, `--base=${base}`], { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, text: r.stdout + r.stderr };
}
/** Refused, with this one reason and no other. */
function refuses(name, spec, re) {
  const r = run(repoWith(spec));
  const lines = r.text.split('\n').filter((l) => l.startsWith('REFUSED'));
  check(name, r.code === 1 && lines.length === 1 && re.test(r.text), `exit ${r.code} ${r.text}`);
}

try {
  const clean = run(repoWith());
  check('a clean commit is ready', clean.code === 0 && /ready: 1 commit/.test(clean.text), clean.text);
  const done = run(repoWith({ message: 'a: count from two\n\nTicket: BUG-001' }));
  check('a commit for a finished ticket is ready', done.code === 0, done.text);

  check('a ready result says what was not checked',
    /not checked: whether each change is finished/.test(clean.text) && /nameClient/.test(clean.text) && /tsconfig\.json hides/.test(clean.text) && /ids in lower case/.test(clean.text), clean.text);
  const later = run(repoWith({ message: 'a: count from two\n\nTicket: BUG-006' }));
  check('a ticket whose later check passed is ready', later.code === 0, later.text);

  refuses('a ticket whose last check found it broken', { message: 'a: count from two\n\nTicket: BUG-004' }, /BUG-004 was found broken/);
  refuses('a finished ticket that nobody checked', { message: 'a: count from two\n\nTicket: BUG-005' }, /BUG-005 has no passed independent check/);
  refuses('an open ticket', { message: 'a: count from two\n\nTicket: BUG-002' }, /BUG-002 is still open/);
  refuses('a ticket the board does not have', { message: 'a: count from two\n\nTicket: BUG-999' }, /BUG-999 is not on this machine's board/);
  refuses('a ticket when there is no board', { message: 'a: count from two\n\nTicket: BUG-001', board: false }, /BUG-001 is not on this machine's board/);

  refuses('a round number', { message: 'a: count from two (round 3)' }, /a round number/);
  refuses('a verdict', { message: 'a: count from two\n\nIndependent check HOLDS.' }, /a verifier verdict/);
  refuses('a worker lane', { message: 'a: count from two\n\nFound by a fix lane.' }, /a worker lane/);
  refuses('who asked', { message: 'a: count from two, per the user' }, /who asked for it/);
  refuses('unfinished work', { message: 'WIP count from two' }, /unfinished work/);
  refuses('internal state', { message: 'a: count from two\n\nUnverified.' }, /internal state/);

  refuses('a ticket-log file', { files: { 'docs/bugs/BUG-003-x.md': '# BUG-003 — x\n' } }, /ticket-log file/);
  refuses('a private name in a file', { files: { 'notes.txt': 'deployed with project-name-a\n' } }, /leak check found/);
  refuses('a private name in the message', { message: 'a: make it work for project-name-a' }, /leak check found/);
  refuses('a registered project in another spelling', { files: { 'notes.txt': 'moved from Quartz Ledger\n' } }, /leak check found/);
  refuses('a commit that does not build', { files: { 'a.mjs': 'export const a = ;\n' } }, /typecheck failed/);
  refuses('a commit that switches its own typecheck off', { files: { 'a.mjs': 'export const a = b;\n', 'package.json': '{ "scripts": { "typecheck": "true" } }\n' } }, /typecheck failed/);

  const broken = run(repoWith(), { ORCHARD_EXTRA_PRIVATE_NAMES: path.join(tmp, 'missing.json') });
  check('an unreadable name list is "cannot check", not a pass', broken.code === 2 && /CANNOT CHECK/.test(broken.text), broken.text);
  // This machine's own list may already name the registry, so this case is certain only without one.
  const partial = run(repoWith(), { ORCHARD_EXTRA_PRIVATE_NAMES: lists.withoutProjects });
  const own = loadPrivateNames({ env: {} });
  check(own.fromProjects ? 'the registry named in this machine\'s own list is used' : 'a name list without the registry is "cannot check", not a pass',
    own.fromProjects ? partial.code === 0 : partial.code === 2 && /CANNOT CHECK/.test(partial.text), partial.text);
  const nowhere = run(repoWith(), {}, 'no-such-branch');
  check('an unknown base is "cannot check", not a pass', nowhere.code === 2 && /CANNOT CHECK/.test(nowhere.text), nowhere.text);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
