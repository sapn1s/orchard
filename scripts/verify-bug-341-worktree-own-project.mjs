#!/usr/bin/env node
// BUG-341 — a project's own name is allowed in its own repository, and that must also
// hold in a linked worktree of it.
//
//   node scripts/verify-bug-341-worktree-own-project.mjs
//   node scripts/verify-bug-341-worktree-own-project.mjs --baseline=<commit before the fix>
//
// Uses temporary repositories with real linked worktrees and a scratch project registry.
// The names come from the example list, and the output prints labels, never the names.
// It writes to those repositories with git, so in an agent session run it through
// scripts/confined-run.mjs.
import './lib/example-private-names.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ORCHARD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = process.argv.find((a) => a.startsWith('--baseline='))?.slice('--baseline='.length);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bug341-'));
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(dataDir);
process.env.CLAUDE_STATION_DATA = dataDir;

// ── the code under test ──────────────────────────────────────────────────────
// The baseline is a copy of scripts/ with the two changed files taken from the given commit.
let GATE_DIR = path.join(ORCHARD, 'scripts');
let OWN_PROJECT_MOD = path.join(ORCHARD, 'scripts', 'lib', 'own-project.mjs');
if (BASELINE) {
  GATE_DIR = path.join(tmp, 'base', 'scripts');
  fs.cpSync(path.join(ORCHARD, 'scripts'), GATE_DIR, { recursive: true });
  for (const rel of ['leak-gate.mjs', 'lib/own-project.mjs']) {
    fs.writeFileSync(path.join(GATE_DIR, rel), execFileSync('git', ['show', `${BASELINE}:scripts/${rel}`], { cwd: ORCHARD }));
  }
  OWN_PROJECT_MOD = path.join(GATE_DIR, 'lib', 'own-project.mjs');
}
const GATE = path.join(GATE_DIR, 'leak-gate.mjs');
const { ownProjectNamesForRepo } = await import(OWN_PROJECT_MOD + `?t=${Date.now()}`);
const { TOKENS } = await import(path.join(ORCHARD, 'scripts', 'lib', 'leak-tokens.mjs'));

let pass = 0, fail = 0; const bad = [];
const ok = (name, cond, observed) => {
  if (cond) pass++; else { fail++; bad.push(name); }
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${observed !== undefined ? `   [observed: ${observed}]` : ''}`);
};

// ── needles, derived (never literals) ──────────────────────────────────────────
const literal = (t) => /^[A-Za-z0-9_-]+$/.test(t.re.source);
const projects = TOKENS.filter((t) => t.kind === 'project' && literal(t));
if (projects.length < 2) { console.error('FATAL: fewer than 2 literal project tokens to derive needles from'); process.exit(2); }
const OWN = projects[0];
const OTHER = projects[1];
const needle = (t) => t.re.source;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ── fixtures: real repos with real linked worktrees ────────────────────────────
function mkrepo(dirName) {
  const d = path.join(tmp, dirName);
  fs.mkdirSync(d, { recursive: true });
  const g = (...a) => execFileSync('git', a, { cwd: d, stdio: 'pipe' });
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 'verify@example.invalid');
  g('config', 'user.name', 'verify');
  g('config', 'commit.gpgsign', 'false');
  g('config', 'core.hooksPath', '/dev/null');
  fs.writeFileSync(path.join(d, 'README.md'), 'fixture\n');
  g('add', '-A'); g('commit', '-q', '-m', 'init');
  return d;
}
// A linked worktree whose folder name says nothing about the project.
function addWorktree(mainRepo, wtName, branch) {
  const wt = path.join(tmp, wtName);
  execFileSync('git', ['worktree', 'add', '-q', '-b', branch, wt], { cwd: mainRepo, stdio: 'pipe' });
  return wt;
}
function stage(repo, rel, content) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), content);
  execFileSync('git', ['add', '--', rel], { cwd: repo });
}

const repoOwn = mkrepo(`${needle(OWN)}-app`);        // dir carries the project's own name
const wtOwn = addWorktree(repoOwn, 'tkt-own-wt', 'ticket/A1');
const repoOther = mkrepo('neutral-other');           // another registered project
const wtOther = addWorktree(repoOther, 'tkt-other-wt', 'ticket/B1');
const repoUnreg = mkrepo(`${needle(OWN)}-unregistered`); // not in the registry
const wtUnreg = addWorktree(repoUnreg, 'tkt-unreg-wt', 'ticket/C1');

const now = new Date().toISOString();
const proj = (id, name, hostPath) => ({ id, name, hostPath, isolation: 'direct', settings: {}, createdAt: now, updatedAt: now });
const REG = [proj('own', `${needle(OWN)}-app`, repoOwn), proj('other', 'neutral-other', repoOther)];
const writeRegistry = (list) => fs.writeFileSync(path.join(dataDir, 'registry.json'), JSON.stringify({ version: 1, projects: list }, null, 2));
writeRegistry(REG);

const names = (p) => ownProjectNamesForRepo(p);
const runGate = (cwd, args) => { const r = spawnSync(process.execPath, [GATE, '--summary', ...args], { cwd, encoding: 'utf8' }); return { code: r.status, out: `${r.stdout}${r.stderr}` }; };

console.log(`BUG-341 verify — code under test: ${BASELINE ? `${BASELINE} (before the fix)` : 'working tree'}`);
console.log(`  (needles derived at runtime: own=[${OWN.name}] other=[${OTHER.name}])`);

// ── R: resolver resolves a linked worktree to its project ───────────────────────
console.log('\nR. ownProjectNamesForRepo on main checkouts vs linked worktrees:');
ok('R1 MAIN checkout of own repo resolves to exactly its name', names(repoOwn).length === 1, names(repoOwn).length);
ok('R2 LINKED worktree of own repo resolves to the SAME one name', names(wtOwn).length === 1, names(wtOwn).length);
ok('R3 worktree of project B resolves to B, never to A', names(wtOther).length === 1 && names(wtOther)[0] === 'neutral-other', JSON.stringify(names(wtOther)));
ok('R4 worktree of an UNREGISTERED repo resolves to nothing', names(wtUnreg).length === 0, names(wtUnreg).length);
{
  const full = fs.readFileSync(path.join(dataDir, 'registry.json'), 'utf8');
  const cuts = [0, 1, Math.floor(full.length / 2), full.length - 2];
  const got = cuts.map((n) => { fs.writeFileSync(path.join(dataDir, 'registry.json'), full.slice(0, n)); return names(wtOwn).length; });
  fs.writeFileSync(path.join(dataDir, 'registry.json'), full);
  ok('R5 a truncated/corrupt registry grants NO name from the worktree (fail-safe)', got.every((n) => n === 0), `cuts ${cuts.length}, names ${got.join(',')}`);
}

// ── G: the gate end-to-end (push-path self-resolution: no --own-project) ────────
console.log('\nG. leak gate over a staged commit that names the project (self-resolves own-project):');
stage(wtOwn, 'src/app.js', `// ${needle(OWN)} upload handler\n`);
let r = runGate(wtOwn, ['--staged']);
ok('G1 own name staged in a LINKED worktree of its own repo is WAIVED (exit 0)', r.code === 0, `exit ${r.code}`);
ok('G1b the waiver is reported with the project LABEL, never its literal name', !BASELINE ? new RegExp(`\\[${esc(OWN.name)}\\] own-project`).test(r.out) && !r.out.includes(`${needle(OWN)}-app`) : true, (r.out.match(/own-project/g) ?? []).length + ' own-project line(s)');

stage(repoOwn, 'src/app.js', `// ${needle(OWN)} upload handler\n`);
r = runGate(repoOwn, ['--staged']);
ok('G2 own name staged in the MAIN checkout is still WAIVED (regression guard)', r.code === 0, `exit ${r.code}`);

stage(wtOther, 'x.js', `// ${needle(OWN)}\n`);
r = runGate(wtOther, ['--staged']);
ok('G3 A\'s name staged in a worktree of project B is REFUSED (exit 1)', r.code === 1, `exit ${r.code}`);

stage(wtUnreg, 'x.js', `// ${needle(OWN)}\n`);
r = runGate(wtUnreg, ['--staged']);
ok('G4 A\'s name staged in a worktree of an unregistered repo is REFUSED (exit 1)', r.code === 1, `exit ${r.code}`);

// ── A: the gate's own checkout never gets the exemption. The repository below holds its own
// copy of the gate and is registered as a project; its linked worktree must be refused too.
console.log('\nA. a linked worktree of the gate\'s own checkout is still refused (no loosening):');
const gateRepo = mkrepo(`${needle(OWN)}-gatehome`);
fs.cpSync(path.join(ORCHARD, 'scripts'), path.join(gateRepo, 'scripts'), { recursive: true });
execFileSync('git', ['add', '-A'], { cwd: gateRepo });
execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'embed gate'], { cwd: gateRepo });
const wtGate = addWorktree(gateRepo, 'tkt-gate-wt', 'ticket/D1');
writeRegistry([...REG, proj('gatehome', `${needle(OWN)}-gatehome`, gateRepo)]);
const EMBEDDED_GATE = path.join(gateRepo, 'scripts', 'leak-gate.mjs');
const runEmbedded = (cwd) => { const x = spawnSync(process.execPath, [EMBEDDED_GATE, '--summary', '--staged'], { cwd, encoding: 'utf8' }); return { code: x.status, out: `${x.stdout}${x.stderr}` }; };
ok('A0 the embedded gate resolves the repo to exactly its registered name', names(gateRepo).length === 1, names(gateRepo).length);
stage(gateRepo, 'x.js', `// ${needle(OWN)}\n`);
r = runEmbedded(gateRepo);
ok('A1 own name in the gate\'s OWN MAIN checkout is REFUSED (exit 1)', r.code === 1 && /own-project — refused/.test(r.out), `exit ${r.code}`);
stage(wtGate, 'x.js', `// ${needle(OWN)}\n`);
r = runEmbedded(wtGate);
// The name does resolve here, so it is the guard that refuses.
ok('A2 own name in a LINKED WORKTREE of the gate\'s own checkout is REFUSED by the guard (no loosening)', r.code === 1 && /own-project — refused/.test(r.out) && names(wtGate).length === 1, `exit ${r.code}; names ${names(wtGate).length}`);
writeRegistry(REG);

// ── S: a submodule and a --separate-git-dir checkout are not linked worktrees and keep
// their own registration.
console.log('\nS. a registered submodule / separate-git-dir MAIN checkout keeps its exemption (regression guard):');
// submodule checkout
const subSrc = mkrepo('sub-src');
const superRepo = mkrepo('super');
const subRel = `vendor/${needle(OWN)}-app`;            // basename carries the project name
execFileSync('git', ['-c', 'protocol.file.allow=always', 'submodule', 'add', subSrc, subRel], { cwd: superRepo, stdio: 'pipe' });
execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'add submodule'], { cwd: superRepo });
const subco = path.join(superRepo, subRel);
writeRegistry([...REG, proj('sub', `${needle(OWN)}-app`, subco)]);
ok('S0 submodule checkout resolves to exactly its registered name (not the .git/modules gitdir)', names(subco).length === 1, `${names(subco).length} name(s)`);
stage(subco, 'app.js', `// ${needle(OWN)} handler\n`);
r = runGate(subco, ['--staged']);
ok('S1 own name in a registered SUBMODULE main checkout is WAIVED (exit 0)', r.code === 0, `exit ${r.code}`);
writeRegistry(REG);
// separate-git-dir checkout
const sgdCo = path.join(tmp, `${needle(OWN)}-app-sgd`);
const sgdGit = path.join(tmp, 'sgd-gitdir');
execFileSync('git', ['init', '-q', '-b', 'main', `--separate-git-dir=${sgdGit}`, sgdCo], { stdio: 'pipe' });
for (const [k, v] of [['user.email', 'verify@example.invalid'], ['user.name', 'verify'], ['commit.gpgsign', 'false'], ['core.hooksPath', '/dev/null']]) execFileSync('git', ['config', k, v], { cwd: sgdCo });
fs.writeFileSync(path.join(sgdCo, 'README.md'), 'fixture\n');
execFileSync('git', ['add', '-A'], { cwd: sgdCo }); execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: sgdCo });
writeRegistry([...REG, proj('sgd', `${needle(OWN)}-app`, sgdCo)]);
ok('S2 separate-git-dir checkout resolves to exactly its registered name (not the external gitdir)', names(sgdCo).length === 1, `${names(sgdCo).length} name(s)`);
stage(sgdCo, 'app.js', `// ${needle(OWN)} handler\n`);
r = runGate(sgdCo, ['--staged']);
ok('S3 own name in a registered --separate-git-dir main checkout is WAIVED (exit 0)', r.code === 0, `exit ${r.code}`);
writeRegistry(REG);

// ── C: a linked worktree that is registered as a project of its own uses that registration,
// not the main checkout's.
console.log('\nC. a linked worktree registered as its OWN project keeps its own exemption, not the main project\'s:');
const wtRegB = addWorktree(repoOwn, 'tkt-regB-wt', 'ticket/E1'); // a `git worktree add` checkout of A…
writeRegistry([...REG, proj('regB', 'release-checkout', wtRegB)]); // …that the user has registered as its own project B
const nB = names(wtRegB);
ok('C1a a worktree registered as project B resolves to B, never the main project A', nB.length === 1 && nB[0] === 'release-checkout' && nB[0] !== `${needle(OWN)}-app`, JSON.stringify(nB));
stage(wtRegB, 'x.js', `// ${needle(OWN)}\n`);
r = runGate(wtRegB, ['--staged']);
ok('C1b the MAIN project A\'s name staged in B\'s own worktree is REFUSED (no inherited loosening)', r.code === 1, `exit ${r.code}`);
writeRegistry(REG);

// ── C2: an ambiguous or damaged registration of the worktree itself grants nothing.
console.log('\nC2. a registered-but-ambiguous/invalid worktree own-path yields no exemption (fail-safe, no inherit):');
{
  const wtAmb = addWorktree(repoOwn, 'tkt-amb-wt', 'ticket/F1');
  writeRegistry([...REG, proj('ambB', 'release-checkout', wtAmb), proj('ambC', 'other-checkout', wtAmb)]);
  ok('C2a worktree path registered as TWO projects grants no name (not the main project A)', names(wtAmb).length === 0, `names ${names(wtAmb).length}`);
  stage(wtAmb, 'x.js', `// ${needle(OWN)}\n`);
  r = runGate(wtAmb, ['--staged']);
  ok('C2b A\'s name staged in an ambiguously-registered worktree is REFUSED (exit 1)', r.code === 1, `exit ${r.code}`);
  writeRegistry([...REG, { ...proj('ambN', 'x', wtAmb), name: 123 }]); // non-string name on the worktree's own registration
  ok('C2c worktree own-path with a non-string name grants no name (not the main project A)', names(wtAmb).length === 0, `names ${names(wtAmb).length}`);
  writeRegistry(REG);
}

// ── summary ─────────────────────────────────────────────────────────────────
console.log(`\nBUG-341: ${pass} passed, ${fail} failed${fail ? ` — ${bad.join(', ')}` : ''}`);
if (BASELINE) {
  // Before the fix R2 and G1 must fail; otherwise this suite does not show the bug.
  const reproduced = bad.includes('R2 LINKED worktree of own repo resolves to the SAME one name')
    && bad.includes('G1 own name staged in a LINKED worktree of its own repo is WAIVED (exit 0)');
  console.log(reproduced
    ? 'BASELINE OK: the bug shows in the old code (R2 and G1 fail).'
    : 'BASELINE ERROR: the bug does not show in the old code.');
  process.exit(reproduced ? 0 : 1);
}
process.exit(fail ? 1 : 0);
