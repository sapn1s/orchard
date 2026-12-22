#!/usr/bin/env node
/**
 * The leak check reads the maintainer's private names from a file outside the
 * repository. This suite proves what happens when that file is present, absent where
 * nobody expects it, and absent or broken where it is required.
 *
 *   node scripts/verify-private-names.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPrivateNames, parsePrivateNames, privateNamesPaths } from './lib/private-names.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLE = path.join(ROOT, 'scripts', 'fixtures', 'private-names.example.json');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'private-names-'));
let failed = 0, passed = 0;
const check = (name, ok, seen = '') => {
  ok ? passed++ : failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !seen ? '' : `\n      saw: ${seen}`}`);
};

let n = 0;
/** A scratch home folder; `list` and `marker` are written when given. */
function home({ list, marker, projects, accounts } = {}) {
  const dir = path.join(tmp, `home${++n}`);
  const p = privateNamesPaths(dir);
  for (const f of [p.list, p.marker]) fs.mkdirSync(path.dirname(f), { recursive: true });
  if (list !== undefined) fs.writeFileSync(p.list, list);
  if (marker) fs.writeFileSync(p.marker, '');
  if (projects) fs.writeFileSync(path.join(dir, 'projects.json'), typeof projects === 'string' ? projects : JSON.stringify({ projects }));
  if (accounts) fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({ accounts }));
  return dir;
}
const load = (dir, { owner = false, env = {} } = {}) => loadPrivateNames({ home: dir, env, ownerCheck: () => owner });
const example = fs.readFileSync(EXAMPLE, 'utf8');

const loaded = load(home({ list: example }));
check('a valid list is loaded', loaded.status === 'loaded' && loaded.names.length === JSON.parse(example).names.length, loaded.problem);
check('a loaded name matches in any case', loaded.names.some((t) => t.re.test('see PROJECT-NAME-A')));

check('no list and no sign of the maintainer: general patterns only', load(home()).status === 'none');
const marked = load(home({ marker: true }));
check('no list but the machine is marked: refused, and says which file', marked.status === 'refused' && /private-names\.json is missing/.test(marked.problem), marked.problem);
check('no list but the committer owns the repository: refused', load(home(), { owner: true }).status === 'refused');

const hidden = 'zebra-quartz';
for (const [what, text] of [
  ['broken JSON', `{ "names": [ ${hidden} `],
  ['an empty list', '{ "version": 1, "names": [] }'],
  ['a bad pattern', JSON.stringify({ version: 1, names: [{ kind: 'project', label: 'A', pattern: `(${hidden}` }] })],
  ['a pattern that matches everything', JSON.stringify({ version: 1, names: [{ kind: 'project', label: 'A', pattern: `(${hidden})?` }] })],
  ['a label that repeats the name', JSON.stringify({ version: 1, names: [{ kind: 'project', label: `my ${hidden}`, pattern: hidden }] })],
]) {
  const r = load(home({ list: text }));
  check(`${what}: refused without printing the name`, r.status === 'refused' && !r.problem.includes(hidden), r.problem);
}

const both = load(home({ list: JSON.stringify({ version: 1, names: [{ kind: 'client', label: 'B', pattern: hidden }] }) }), { env: { ORCHARD_EXTRA_PRIVATE_NAMES: EXAMPLE } });
check('an extra list adds names and never replaces the first one', both.names.some((t) => t.re.test(hidden)) && both.names.some((t) => t.re.test('project-name-a')));
check('a missing extra list is refused', load(home(), { env: { ORCHARD_EXTRA_PRIVATE_NAMES: path.join(tmp, 'nope.json') } }).status === 'refused');
check('parsePrivateNames throws on a wrong version', (() => { try { parsePrivateNames('{"version":2,"names":[]}'); return false; } catch { return true; } })());

/* Names read from the machine's own project and account files. */
const listWith = (more) => JSON.stringify({ version: 1, names: [{ kind: 'client', label: 'B', pattern: 'nobody-uses-this' }], ...more });
const sources = { projects: '~/projects.json', accounts: 'accounts.json' };
const machine = {
  projects: [
    { name: 'quartz_ledger', hostPath: '/srv/quartz_ledger' }, { name: 'Tide', hostPath: '/srv/old-harbour-app' },
    { name: 'notes', hostPath: '/srv/notes' }, { name: 'a.b', hostPath: '/srv/a.b' },
  ],
  accounts: [{ label: 'marigold' }],
};
const derived = load(home({ list: listWith({ sources, exceptions: [{ name: 'Notes', because: 'an ordinary word' }] }), ...machine }));
const finds = (r, text) => r.names.filter((t) => t.re.test(text)).map((t) => t.name);
check('sources: loaded, and says that the projects were read', derived.status === 'loaded' && derived.fromProjects === true, derived.problem);
for (const s of ['quartz-ledger', 'quartz_ledger', 'Quartz Ledger', 'quartzledger', 'QUARTZ.LEDGER', 'x/quartz_ledger_v2', '_quartz-ledger', 'see the Tide board', 'old harbour app', 'Marigold', 'a-b']) {
  check(`sources: "${s}" is found`, finds(derived, s).length > 0);
}
for (const s of ['tides', 'betides', 'my notes', 'quartz and ledger', 'cab', 'marigolds']) check(`sources: "${s}" is not a hit`, finds(derived, s).length === 0, finds(derived, s).join());
check('sources: no label gives a name away', derived.names.every((t) => !derived.names.some((o) => o.re.test(t.name))), derived.names.map((t) => t.name).join());
const again = load(home({ list: listWith({ sources, exceptions: [{ name: 'notes', because: 'x' }] }), projects: [...machine.projects, { name: 'new-comer', hostPath: '/srv/new-comer' }], accounts: machine.accounts }));
check('sources: a newly registered project is checked at once, and the digest changes', finds(again, 'New Comer').length === 1 && again.digest !== derived.digest);
const owners = (r, s) => r.names.find((t) => t.re.test(s))?.owners;
check('sources: a folder name and a display name lead to the same one project',
  JSON.stringify(owners(derived, 'Tide')) === JSON.stringify([{ name: 'Tide', folder: 'old-harbour-app' }]) && JSON.stringify(owners(derived, 'old-harbour-app')) === JSON.stringify(owners(derived, 'Tide')));
check('sources: a second project that takes a name does not own it alone',
  owners(load(home({ list: listWith({ sources: { projects: 'projects.json' } }), projects: [...machine.projects, { name: 'quartz_ledger', hostPath: '/srv/elsewhere' }] })), 'quartz-ledger').length === 2);
check('sources: a name that the list already covers in every spelling is not added twice',
  load(home({ list: JSON.stringify({ version: 1, names: [{ kind: 'project', label: 'A', pattern: 'quartz[-_ ]?ledger', flags: 'i' }], sources: { projects: 'projects.json' } }), projects: machine.projects.slice(0, 1) })).names.length === 1);
for (const [what, given] of [
  ['a missing file', {}], ['broken JSON', { projects: `{ ${hidden}` }], ['no project list', { projects: '{}' }],
  ['a project without a name', { projects: [{ hostPath: '/srv/x' }] }],
]) {
  const r = load(home({ list: listWith({ sources: { projects: 'projects.json' } }), ...given }));
  check(`sources: ${what} is refused without printing a name`, r.status === 'refused' && /projects on this machine cannot be read/.test(r.problem) && !r.problem.includes(hidden), r.problem);
}
check('sources: an unknown kind of source is refused', load(home({ list: listWith({ sources: { clients: 'x.json' } }) })).status === 'refused');
check('an exception without a reason is refused', load(home({ list: listWith({ exceptions: [{ name: 'notes' }] }) })).status === 'refused');

/* The gate itself, as a command. */
const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo);
const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
git('init', '-q');
const gate = (env) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'leak-gate.mjs'), repo], { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env } });
fs.writeFileSync(path.join(repo, 'a.txt'), 'nothing to see\n');
const clean = gate({ ORCHARD_EXTRA_PRIVATE_NAMES: EXAMPLE });
check('gate: a clean folder passes', clean.status === 0, clean.stdout + clean.stderr);
fs.writeFileSync(path.join(repo, 'a.txt'), 'deploy Project-Name-A today\n');
const hit = gate({ ORCHARD_EXTRA_PRIVATE_NAMES: EXAMPLE });
check('gate: a listed name fails', hit.status === 1 && /private project A/.test(hit.stdout + hit.stderr), hit.stdout + hit.stderr);
const broken = gate({ ORCHARD_EXTRA_PRIVATE_NAMES: path.join(tmp, 'nope.json') });
check('gate: an unusable list stops the check with exit 2 and a reason', broken.status === 2 && /cannot be read/.test(broken.stdout + broken.stderr), `${broken.status} ${broken.stdout}${broken.stderr}`);
const moved = gate({ ORCHARD_EXTRA_PRIVATE_NAMES: EXAMPLE, HOME: path.join(tmp, 'elsewhere') });
const names = (r) => (r.stdout + r.stderr).match(/(\d+) private names/)?.[1];
check('gate: a different $HOME does not change the list', names(moved) !== undefined && names(moved) === names(hit), `${names(moved)} vs ${names(hit)}`);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
