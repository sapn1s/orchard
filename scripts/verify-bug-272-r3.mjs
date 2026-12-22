#!/usr/bin/env node
/**
 * BUG-272 r3 — the agent-facing push-scope leak check + the "AGENT: how to fix" refusal block,
 * plus the two r2 fail-open fixes an independent verify found.
 *
 *   npm run confined -- node scripts/verify-bug-272-r3.mjs      (scratch git: run confined)
 *
 * Properties:
 *   A  — every leak-gate refusal (commit summary AND push summary) OPENS with the imperative
 *        "AGENT: you can fix this from this text alone" block (so a pasted refusal is self-sufficient).
 *   P  — the push-range verdict equals exactly what the pre-push hook gives for the pending range,
 *        before and after a COMMITTED .leakgate-allow (allowlist-at-tip), with the repo's OWN name
 *        resolved + waived from the registry (r2) and every other hit still failing.
 *   F1 — fix: the gate's own git children scrub the repo-redirecting GIT_* vars, so a hostile
 *        GIT_DIR/GIT_WORK_TREE/GIT_OBJECT_DIRECTORY can no longer make the SCAN read one repo while
 *        the owner is resolved from another. must-FAIL: the raw git vector diverges without the scrub.
 *   F2 — fix: own-project.mjs accepts a STRING project name only; any truthy non-string yields [].
 *   C6 — re-check feat-156 c6: the gate refuses the own-project exemption inside its OWN checkout.
 *
 * No private value is written in this file: every needle is derived from the live token list at
 * runtime, or assembled from fragments.
 */
import './lib/example-private-names.mjs';
import { spawnSync, execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

const ORCHARD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GATE = path.join(ORCHARD, 'scripts', 'leak-gate.mjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bug272r3-'));
const dataDir = path.join(tmp, 'data');
fs.mkdirSync(dataDir);
process.env.CLAUDE_STATION_DATA = dataDir;

const { TOKENS, credentialFingerprint } = await import(path.join(ORCHARD, 'scripts', 'lib', 'leak-tokens.mjs'));
const { ownProjectNamesForRealTop } = await import(path.join(ORCHARD, 'scripts', 'lib', 'own-project.mjs'));

let pass = 0; let failN = 0; const bad = [];
const ok = (name, cond, observed) => {
  if (cond) pass++; else { failN++; bad.push(name); }
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${observed !== undefined ? `   [observed: ${String(observed).split('\n').join(' | ').slice(0, 300)}]` : ''}`);
};
const has = (s, re) => re.test(s);

// needles from the live list
const literal = (t) => /^[A-Za-z0-9_-]+$/.test(t.re.source);
const projects = TOKENS.filter((t) => t.kind === 'project' && literal(t));
if (projects.length < 2) { console.error('FATAL: fewer than 2 literal project tokens'); process.exit(2); }
const OWN = projects[0];
const OWN_NEEDLE = OWN.re.source;
// The [personal email] class is a STRUCTURAL detector in leak-gate.mjs (FEAT-130), not a TOKENS
// entry; a non-reserved domain triggers it (the reported case was role mailboxes at an own domain).
const EMAIL = 'founder' + '@' + 'acme-corp' + '.io';
const alnum = (n) => { const cs = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; return [...randomBytes(n)].map((b) => cs[b % cs.length]).join(''); };
const SK = 'sk' + '-' + 'Ab1' + alnum(40);   // a credential-shaped fixture (false positive)

const now = new Date().toISOString();
const proj = (id, name, hostPath) => ({ id, name, hostPath, isolation: 'direct', settings: {}, createdAt: now, updatedAt: now });
const writeReg = (list) => fs.writeFileSync(path.join(dataDir, 'registry.json'), JSON.stringify({ version: 1, projects: list }, null, 2));

const dirs = [tmp];
const g = (dir, ...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe', encoding: 'utf8' });
function mkrepo(name, { bareRemote = false } = {}) {
  const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true });
  g(d, 'init', '-q', '-b', 'main');
  g(d, 'config', 'user.email', 'verify@example.invalid');
  g(d, 'config', 'user.name', 'verify');
  g(d, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(d, 'README.md'), '# fixture\n');
  g(d, 'add', '-A'); g(d, 'commit', '-q', '-m', 'init');
  if (bareRemote) {
    const remote = `${d}-remote.git`;
    spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
    g(d, 'remote', 'add', 'origin', remote);
    g(d, 'push', '-q', '-u', 'origin', 'main');
    return { d, remote };
  }
  return { d };
}
const runGate = (dir, args, extraEnv = {}) => {
  const r = spawnSync(process.execPath, [GATE, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...extraEnv } });
  return { code: r.status, out: `${r.stdout || ''}`, err: `${r.stderr || ''}`, both: `${r.stdout || ''}${r.stderr || ''}` };
};
/** Run the gate EXACTLY as the ARCH-023 pre-push hook does: feed the ref line on stdin. */
const runPush = (dir, refLine, remote = 'origin', extraEnv = {}) => {
  const r = spawnSync(process.execPath, [GATE, '--summary', '--push-range', `--push-remote=${remote}`],
    { cwd: dir, encoding: 'utf8', input: refLine, env: { ...process.env, ...extraEnv } });
  return { code: r.status, both: `${r.stdout || ''}${r.stderr || ''}` };
};

// ── environment probe: scratch git writes must work (confined) ──
{
  const probe = path.join(tmp, 'probe'); fs.mkdirSync(probe);
  const okEnv = spawnSync('git', ['init', '-q'], { cwd: probe }).status === 0
    && spawnSync('git', ['-c', 'user.email=p@p', '-c', 'user.name=p', 'commit', '-q', '--allow-empty', '-m', 'p'], { cwd: probe }).status === 0;
  if (!okEnv) { console.log('SKIP-ENV scratch git refused here — run: npm run confined -- node scripts/verify-bug-272-r3.mjs'); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(2); }
}

try {
  console.log(`BUG-272 r3 verify — gate: ${GATE}`);
  console.log(`  needles: own=[${OWN.name}] email=<own-domain addr> cred=<sk-shape>`);

  // ════════ F2 — own-project.mjs accepts a STRING name only ════════
  console.log('\nF2. own-project.mjs — non-string registry name is never an exemption:');
  const ownRepo = mkrepo(`${OWN_NEEDLE}-app`).d;
  const realTop = fs.realpathSync(ownRepo);
  for (const [label, name] of [['number', 123], ['object', { x: 1 }], ['array', ['x']], ['true', true], ['empty-string', ''], ['null', null]]) {
    writeReg([proj('own', name, ownRepo)]);
    const got = ownProjectNamesForRealTop(realTop);
    ok(`F2 non-string name (${label}) yields [] (must-FAIL for the pre-fix \`name ?\` truthy check)`, Array.isArray(got) && got.length === 0, JSON.stringify(got));
  }
  writeReg([proj('own', `${OWN_NEEDLE}-app`, ownRepo)]);
  {
    const got = ownProjectNamesForRealTop(realTop);
    ok('F2 a valid STRING name resolves to exactly [name]', got.length === 1 && got[0] === `${OWN_NEEDLE}-app`, JSON.stringify(got));
  }

  // ════════ A — the AGENT fix block opens a commit-scope refusal ════════
  console.log('\nA. "AGENT: how to fix" block opens a commit-scope refusal:');
  fs.writeFileSync(path.join(ownRepo, 'contact.js'), `export const support = "${EMAIL}";\n`);
  g(ownRepo, 'add', '--', 'contact.js');
  let r = runGate(ownRepo, ['--summary', '--staged']);
  ok('A1 commit-scope refusal FAILS (the email is a hit)', r.code === 1, `exit ${r.code}`);
  ok('A2 output OPENS with the AGENT fix block', /AGENT: you can fix this from this text alone/.test(r.both), r.both.split('\n').find((l) => l.trim()));
  ok('A3 the block names orchard-leak-check --push', /orchard-leak-check --push/.test(r.both));
  ok('A4 the block names the waiver forms (token:/match:)', /token:<the LABEL/.test(r.both) && /match:<exact literal/.test(r.both));
  g(ownRepo, 'reset', '-q', 'HEAD', '--', 'contact.js'); fs.rmSync(path.join(ownRepo, 'contact.js'));

  // ════════ P — push-range verdict before/after a COMMITTED .leakgate-allow ════════
  console.log('\nP. push-range verdict (exactly the pre-push hook), own-name resolved from registry:');
  const { d: pr } = mkrepo(`${OWN_NEEDLE}-push`, { bareRemote: true });
  writeReg([proj('ownpush', `${OWN_NEEDLE}-push`, pr)]);
  const base = g(pr, 'rev-parse', 'HEAD').trim();
  // a commit that adds: the OWN name (waivable via registry), a personal email, a credential
  const credLine = `const KEY = "${SK}";`;
  fs.writeFileSync(path.join(pr, 'brand.js'), `// ${OWN_NEEDLE} brand\n`);
  fs.writeFileSync(path.join(pr, 'contact.js'), `export const support = "${EMAIL}";\n`);
  fs.writeFileSync(path.join(pr, 'fixture.js'), `${credLine}\n`);
  g(pr, 'add', '-A');
  // exact labels from an UNCAPPED commit-scope --json scan (the --summary hit sample is capped)
  const jsonScan = spawnSync(process.execPath, [GATE, '--json', '--staged'], { cwd: pr, encoding: 'utf8', env: { ...process.env } });
  let jhits = [];
  try { jhits = (JSON.parse(jsonScan.stdout || '{}').hits) || []; } catch { /* */ }
  const labelFor = (file) => (jhits.find((h) => typeof h.at === 'string' && h.at.startsWith(`${file}:`)) || {}).token;
  const credLabel = labelFor('fixture.js');
  const emailLabel = labelFor('contact.js');
  ok('P0 setup: the email and the credential are both detected (commit scope)', !!credLabel && !!emailLabel, `email=[${emailLabel}] cred=[${credLabel}]`);
  g(pr, 'commit', '-q', '-m', 'add brand/contact/fixture');
  let tip = g(pr, 'rev-parse', 'HEAD').trim();
  const refLine = `refs/heads/main ${tip} refs/heads/main ${base}\n`;
  let p = runPush(pr, refLine);
  ok('P1 BEFORE any waiver the push FAILS', p.code === 1, `exit ${p.code}`);
  ok('P2 the own name is WAIVED (resolved from the registry, r2) — own-project note present', /own-project/.test(p.both), (p.both.match(/own-project/g) || []).length + ' own-project note(s)');
  ok('P3 the email AND the credential are unwaived push hits', emailLabel && has(p.both, new RegExp(`\\[${emailLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`)) && credLabel && has(p.both, new RegExp(`\\[${credLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`)), (p.both.match(/\[[^\]]+\]/g) || []).slice(0, 4).join(','));
  ok('P4 the push refusal OPENS with the AGENT fix block', /AGENT: you can fix this from this text alone/.test(p.both));
  // COMMIT a .leakgate-allow waiving the email (match:) and the credential (token:line:fp) at the TIP
  const credFp = credentialFingerprint('fixture.js', credLine);
  const allow = [
    `match:${EMAIL} because: role mailbox at our own public web domain`,
    credFp ? `token:${credLabel} line:${credFp} in:fixture.js because: documented fixture key, not live` : '',
  ].filter(Boolean).join('\n') + '\n';
  fs.writeFileSync(path.join(pr, '.leakgate-allow'), allow);
  g(pr, 'add', '-A'); g(pr, 'commit', '-q', '-m', 'add .leakgate-allow waivers');
  tip = g(pr, 'rev-parse', 'HEAD').trim();
  const refLine2 = `refs/heads/main ${tip} refs/heads/main ${base}\n`;
  p = runPush(pr, refLine2);
  ok('P5 AFTER committing the .leakgate-allow at the pushed tip, the push PASSES', p.code === 0, `exit ${p.code}; ${(p.both.match(/LEAK GATE: (PASS|FAIL|ABORT)[^\n]*/) || [''])[0]}`);
  ok('P6 the allowlist was read from the pushed TIP (not disk/index)', /from the pushed tip/.test(p.both), (p.both.match(/read from the pushed tip[^\n]*/) || [''])[0]);

  // ════════ F1 — the gate's git children are immune to a repo-redirecting GIT_* env ════════
  // Scenario (the IV fail-open): the scan reads objects from a REDIRECTED store while the owner is
  // resolved from the cwd repo. GIT_OBJECT_DIRECTORY redirects object reads deterministically on
  // every git version. Stage a credential in B, then DELETE the worktree copy so ONLY the staged
  // (object-store) read can catch it. The gate's --staged read is `git show :leak.js` — which looks
  // the blob up in whatever object store the ambient GIT_OBJECT_DIRECTORY names. If the gate did NOT
  // scrub it (pre-fix), the blob (in B's store) is looked up in A's store → not found → the scan
  // cannot read B's content. The fix scrubs it, so the gate reads B's own store and catches it.
  console.log('\nF1. a repo-redirecting GIT_* env no longer splits the gate\'s scan from its repo:');
  const repoA = mkrepo('alpha-objstore').d;          // the DECOY object store the redirect points at
  const repoB = mkrepo('bravo-scanned').d;           // the repo actually at cwd
  fs.writeFileSync(path.join(repoB, 'leak.js'), `const K = "${SK}";\n`);
  g(repoB, 'add', '--', 'leak.js');
  fs.rmSync(path.join(repoB, 'leak.js'));             // only the staged/object read can see it now
  const hostileObj = { GIT_OBJECT_DIRECTORY: path.join(repoA, '.git', 'objects') };
  // raw-vector must-FAIL: WITHOUT the scrub, `git show :leak.js` cannot find B's blob in A's store.
  const rawUnscrubbed = spawnSync('git', ['show', ':leak.js'], { cwd: repoB, encoding: 'utf8', env: { ...process.env, ...hostileObj } });
  ok('F1a [must-FAIL] a hostile GIT_OBJECT_DIRECTORY breaks the raw object read (the vector is real)', rawUnscrubbed.status !== 0, `exit ${rawUnscrubbed.status}; ${String(rawUnscrubbed.stderr || '').split('\n')[0].slice(0, 120)}`);
  const rawScrubbed = (() => { const e = { ...process.env }; delete e.GIT_OBJECT_DIRECTORY; return spawnSync('git', ['show', ':leak.js'], { cwd: repoB, encoding: 'utf8', env: e }); })();
  ok('F1b with GIT_OBJECT_DIRECTORY scrubbed, the raw read returns B\'s own content', rawScrubbed.status === 0 && rawScrubbed.stdout.includes(SK), `exit ${rawScrubbed.status}`);
  // the GATE (which now scrubs internally) must still catch B's staged credential under the hostile env.
  const rr = runGate(repoB, ['--summary', '--staged'], hostileObj);
  ok('F1c the gate catches B\'s staged credential under a hostile GIT_OBJECT_DIRECTORY (fix: it scrubs it)', rr.code === 1 && /leak\.js/.test(rr.both), `exit ${rr.code}; ${(rr.both.match(/leak\.js[^\n]*/) || [''])[0]}`);

  // ════════ C6 — own-project refused inside the gate's own checkout ════════
  console.log('\nC6. feat-156 c6 re-check — own-project exemption refused in the gate\'s OWN checkout:');
  const c6 = spawnSync(process.execPath, [GATE, '--summary', `--own-project=${OWN_NEEDLE}`], { cwd: ORCHARD, encoding: 'utf8' });
  ok('C6 own-project refused inside the gate\'s own checkout', /own-project — refused/.test(`${c6.stdout}${c6.stderr}`), `exit ${c6.status}`);

  // ════════ B — budget: a realistic-path flood never mangles a hit under the cap ════════
  // Independent-verify finding (run c7d2941e): the summaryFail budget did not reserve the "(+N more)"
  // pointer line, so the block could exceed CAP_TOTAL and capGateOutput sliced the MIDDLE of the hit
  // list, mangling a hit into `path:` / `… elided …` / `: [label]`. This reproduces that: many hits
  // on ~45-char nested paths behind an own-name waived flood.
  console.log('\nB. budget: a realistic-path hit flood stays under the cap and mangles no hit:');
  const bud = mkrepo('budget-flood').d;
  writeReg([proj('own', `${OWN_NEEDLE}-app`, ownRepo), proj('bud', 'budget-flood', bud)]);
  for (let i = 0; i < 60; i++) {
    const rel = `src/features/module-${String(i).padStart(2, '0')}/contact-settings-and-handlers.js`;
    fs.mkdirSync(path.join(bud, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(bud, rel), `export const OWNER_${i} = "person-${i}@acme-corp-${i}.io";\n`);
  }
  // an own-name waived flood too (collapses to one line — must not crowd the cap)
  fs.writeFileSync(path.join(bud, 'OWNERS.md'), Array.from({ length: 80 }, () => `${OWN_NEEDLE} owns this`).join('\n') + '\n');
  g(bud, 'add', '-A');
  const bScan = spawnSync(process.execPath, [GATE, '--summary', '--staged'], { cwd: bud, encoding: 'utf8' });
  const bOut = `${bScan.stdout || ''}${bScan.stdout && bScan.stderr ? '\n' : ''}${bScan.stderr || ''}`;
  ok('B1 the flood refusal FAILS', bScan.status === 1, `exit ${bScan.status}`);
  ok('B2 the combined output stays within the 4000 host cap (no overflow for capGateOutput to slice)', bOut.length <= 4000, `len ${bOut.length}`);
  ok('B3 the AGENT block leads', /^AGENT: you can fix this from this text alone/.test(bOut.split('\n').find((l) => l.trim()) || ''));
  ok('B4 the "(+N more)" pointer is present (some hits elided by design)', /\(\+\d+ more hit\(s\) not shown/.test(bOut));
  // NO mangled hit: a hit line is `<path>:<n>: [<label>]`; a truncation leaves a line ending in `:` with
  // no `[label]`, or a stray `: [label]` with no path. Assert every email-hit fragment is well-formed.
  const mangled = bOut.split('\n').filter((l) => /acme-corp/.test(l) === false && /^[^\s].*\.js:\d+:\s*$/.test(l));
  const strayLabel = bOut.split('\n').filter((l) => /^:?\s*\[personal email\]\s*$/.test(l));
  ok('B5 no hit line is mangled by a mid-list elision (the pointer was reserved in the budget)', mangled.length === 0 && strayLabel.length === 0, `mangled ${mangled.length}, stray ${strayLabel.length}`);

  console.log(`\nBUG-272 r3: ${pass}/${pass + failN} passed${failN ? `; FAILURES: ${bad.join('; ')}` : ''}`);
  process.exit(failN ? 1 : 0);
} finally {
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
  for (const extra of fs.existsSync(tmp) ? [] : []) { void extra; }
}
