#!/usr/bin/env node
// BUG-268 round-2 — the on-demand leak-check CLIENT + draft-waiver fingerprints.
//
// A container agent's commit was refused by the host leak gate, but it had no
// runnable command to see the hits or draft a credential waiver: the host
// coordinates are baked into the shim (not on env), and waiving a credential needs
// the line:sha256 fingerprint only the host can compute. This suite proves:
//   A. installGitShim bakes the `orchard-leak-check` helper beside `git`, with the
//      same coordinates and the SELF→runLeakCheckClient entrypoint.
//   B. ensure() repairs a deleted/altered helper; a VANISHED helper never fails the
//      session (git is the security boundary); a vanished `git` still fails closed.
//   C. END-TO-END over loopback (a mini-host mirroring /api/git-shim/leak-check,
//      NEVER the host daemon): the baked helper subprocess prints the FAIL verdict +
//      every hit + a paste-ready DRAFT waiver line; a wrong secret is refused (exit
//      2); a dead host exits 2 (fail-closed); and a waiver STAGED from the printed
//      draft makes the gate PASS. Needs scratch git → run under npm run confined.
import './lib/example-private-names.mjs';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ORCHARD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GATE = path.join(ORCHARD, 'scripts', 'leak-gate.mjs');
const shim = await import(path.join(ORCHARD, 'scripts', 'lib', 'git-shim.mjs'));
const { runLeakCheckForRepoAsync } = await import(path.join(ORCHARD, 'src', 'server', 'runtime', 'claude-runtime.ts'));

let pass = 0, fail = 0; const bad = [];
function ok(name, cond, extra = '') { if (cond) pass++; else { fail++; bad.push(name); } console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `   [${extra}]` : ''}`); }

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
function scratchRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bug268-client-'));
  git(['init', '-q'], dir);
  // split so this suite's own source stays gate-clean (self-immunity convention).
  const HANDLE = 'jd' + 'oe42';
  git(['config', 'user.email', `48549775+${HANDLE}@users.noreply.github.com`], dir);
  git(['config', 'user.name', HANDLE], dir);
  git(['commit', '-q', '--allow-empty', '-m', 'init'], dir);
  return dir;
}

console.log('A. installGitShim bakes the orchard-leak-check helper beside git:');
const repo = scratchRepo();
const SECRET = 'ghp' + '_0123456789abcdefABCDEF0123456789abcd'; // fabricated, split so this file stays clean
fs.writeFileSync(path.join(repo, 'config.js'), `const token = "${SECRET}";\n`);
git(['add', 'config.js'], repo);

const handle = shim.installGitShim({ PATH: process.env.PATH }, {
  baseDir: os.tmpdir(), hostUrl: 'http://127.0.0.1:1', grantKey: 'proj-A', shimAuth: 'SEKRIT', shimBootId: 'boot-1',
});
const helperPath = path.join(handle.shimDir, shim.LEAK_CHECK_HELPER);
ok('helper file exists', fs.existsSync(helperPath));
ok('helper is executable', (() => { try { fs.accessSync(helperPath, fs.constants.X_OK); return true; } catch { return false; } })());
const helperSrc = fs.readFileSync(helperPath, 'utf8');
ok('helper bakes the host URL + grantKey', helperSrc.includes('proj-A') && helperSrc.includes('127.0.0.1'));
ok('helper bakes the shim secret', helperSrc.includes('SEKRIT'));
ok('helper entrypoint is runLeakCheckClient', helperSrc.includes('runLeakCheckClient'));
ok('git shim still present', fs.existsSync(path.join(handle.shimDir, 'git')));

console.log('\nB. ensure() repairs the helper; a vanished helper never fails the session:');
fs.rmSync(helperPath, { force: true });
const e1 = handle.ensure();
ok('ensure() ok after helper deleted', e1.ok === true, JSON.stringify(e1));
ok('ensure() re-baked the helper', fs.existsSync(helperPath));
fs.writeFileSync(helperPath, '#!/usr/bin/env node\nconsole.log("tampered")\n');
handle.ensure();
ok('ensure() restored a tampered helper to the baked source', fs.readFileSync(helperPath, 'utf8').includes('runLeakCheckClient'));
// A vanished git must still fail closed (unchanged by the helper addition).
fs.rmSync(path.join(handle.shimDir, 'git'), { force: true });
fs.mkdirSync(path.join(handle.shimDir, 'git')); // replace with a DIRECTORY (unrestorable file path)
const e2 = handle.ensure();
ok('git replaced by a directory → ensure() fails closed', e2.ok === false, JSON.stringify(e2));
try { fs.rmdirSync(path.join(handle.shimDir, 'git')); } catch { /* best effort */ }

console.log('\nC. END-TO-END over loopback — the baked helper drives a mini-host leak-check:');
// Mini-host mirroring POST /api/git-shim/leak-check: validate the shim secret, resolve
// the repo from a FIXED grantKey→path map (never a caller path), run the REAL
// runLeakCheckForRepoAsync, return its JSON. This is the route's contract, not the daemon.
const REPO_FOR = { 'proj-A': repo };
const server = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; }); req.on('end', async () => {
    let body = {}; try { body = JSON.parse(b || '{}'); } catch { /* fall through */ }
    if (body.shimAuth !== 'SEKRIT') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, verdict: 'error', reason: 'bad secret' })); return; }
    const p = REPO_FOR[body.grantKey];
    if (!p) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, verdict: 'error', reason: 'no project' })); return; }
    const r = await runLeakCheckForRepoAsync(p);
    if (r.verdict === 'error') console.error('MINIHOST runLeakCheck error:', r.reason);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: r.ok, verdict: r.verdict, repo: 'proj-A', reason: r.reason ?? null, hits: r.hits, waivers: r.waivers ?? null, counts: r.counts ?? null }));
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

// Re-install the shim pointed at the mini-host, then run the baked helper as a subprocess.
const h2 = shim.installGitShim({ PATH: process.env.PATH }, {
  baseDir: os.tmpdir(), hostUrl: `http://127.0.0.1:${port}`, grantKey: 'proj-A', shimAuth: 'SEKRIT', shimBootId: 'boot-1',
});
// ASYNC spawn (NOT spawnSync): the mini-host runs in THIS process's event loop, so
// the helper's HTTP request can only be served while the loop is free — a synchronous
// child would deadlock the server.
// BUG-268 r3 (option b): the client rebuilds the fingerprint from ITS OWN repo bytes,
// so the helper MUST run with cwd inside the caller's repo (default: `repo`).
const runHelper = (dir, args = [], cwd = repo) => new Promise((resolve) => {
  const cp = spawn(process.execPath, [path.join(dir, shim.LEAK_CHECK_HELPER), ...args], { env: process.env, cwd });
  let out = '', err = ''; cp.stdout.on('data', (c) => { out += c; }); cp.stderr.on('data', (c) => { err += c; });
  cp.on('close', (status) => resolve({ status, stdout: out, stderr: err }));
});

const r1 = await runHelper(h2.shimDir);
if (r1.status !== 1) console.log('  DEBUG helper stderr:', JSON.stringify(r1.stderr), 'stdout:', JSON.stringify(r1.stdout));
ok('helper exits 1 on FAIL', r1.status === 1, `status ${r1.status}`);
ok('helper prints the hit (config.js) + its label', /config\.js:1/.test(r1.stdout) && /github token/.test(r1.stdout), r1.stdout.split('\n')[0]);
const draft = (r1.stdout.match(/DRAFT token:[^\n]*line:sha256:[0-9a-f]{64} in:config\.js because:/) || [])[0];
ok('helper prints a paste-ready DRAFT waiver line with a sha256 fingerprint', Boolean(draft));
ok('helper output carries NO secret value', !r1.stdout.includes(SECRET));
const rJ = await runHelper(h2.shimDir, ['--json']);
let jbody = {}; try { jbody = JSON.parse(rJ.stdout); } catch { /* */ }
ok('--json carries the CLIENT-rebuilt waiverDraft per hit', Array.isArray(jbody.hits) && jbody.hits.some((x) => typeof x.waiverDraft === 'string'));

console.log('\nC-oracle. option (b): the HOST response carries NO fingerprint; the client builds it locally:');
// [must-FAIL vs r2] The authoritative host result itself must carry no line:sha256 /
// waiverDraft — that was the cross-project guess-verification oracle r2 shipped.
const hostRes = await runLeakCheckForRepoAsync(repo);
const hostBlob = JSON.stringify(hostRes);
ok('host leak-check response has NO fingerprint (no line:sha256)', !hostBlob.includes('line:sha256'));
ok('host leak-check response has NO waiverDraft key', !hostBlob.includes('waiverDraft') && hostRes.hits.every((h) => !('waiverDraft' in h)));
ok('host hit carries a `source` label (staged|worktree) for the client to read bytes', hostRes.hits.every((h) => h.waivable === false || h.source === 'staged' || h.source === 'worktree'));

// Byte-identity: the client-printed DRAFT must equal what the host gate's own
// `--draft-waivers` prints for the SAME line (the hook's reference form).
const draftW = spawnSync(process.execPath, [GATE, '--draft-waivers', repo], { cwd: repo, encoding: 'utf8' });
const hostDraftLine = (draftW.stdout.match(/^DRAFT token:[^\n]*line:sha256:[0-9a-f]{64} in:config\.js because:$/m) || [])[0];
ok('host --draft-waivers prints a DRAFT line for config.js', Boolean(hostDraftLine), hostDraftLine || draftW.stdout.slice(0, 200));
ok('client-rebuilt DRAFT is BYTE-IDENTICAL to the host --draft-waivers line', Boolean(draft) && draft === hostDraftLine, `client=${JSON.stringify(draft)} host=${JSON.stringify(hostDraftLine)}`);

// Structural oracle closure: a caller WITHOUT the repo bytes (helper run from a
// DECOY repo lacking that line) cannot forge the real fingerprint — it prints no
// matching DRAFT, so the fingerprint is not an oracle for a caller who lacks the bytes.
const decoy = scratchRepo();
fs.writeFileSync(path.join(decoy, 'unrelated.txt'), 'nothing here\n');
const rDecoy = await runHelper(h2.shimDir, [], decoy);
const decoyDraft = (rDecoy.stdout.match(/DRAFT token:[^\n]*line:sha256:[0-9a-f]{64} in:config\.js because:/) || [])[0];
ok('a caller lacking the repo bytes cannot reproduce the real fingerprint (oracle closed)', !decoyDraft || decoyDraft !== hostDraftLine, decoyDraft || '(no draft — could not read config.js locally)');
try { fs.rmSync(decoy, { recursive: true, force: true }); } catch { /* */ }

// Wrong secret → exit 2.
const hBad = shim.installGitShim({ PATH: process.env.PATH }, { baseDir: os.tmpdir(), hostUrl: `http://127.0.0.1:${port}`, grantKey: 'proj-A', shimAuth: 'WRONG', shimBootId: 'b' });
const rBad = await runHelper(hBad.shimDir);
ok('wrong shim secret → helper exits 2 (fail-closed)', rBad.status === 2, `status ${rBad.status}`);

// Dead host → exit 2.
const hDead = shim.installGitShim({ PATH: process.env.PATH }, { baseDir: os.tmpdir(), hostUrl: 'http://127.0.0.1:1', grantKey: 'proj-A', shimAuth: 'SEKRIT', shimBootId: 'b' });
const rDead = await runHelper(hDead.shimDir);
ok('unreachable host → helper exits 2 (fail-closed, never a false clean)', rDead.status === 2, `status ${rDead.status}`);

console.log('\nC2. A waiver STAGED from the printed draft makes the gate PASS:');
// This is a credential (github token) — a real leak, normally NOT waived. But the
// DRAFT line the helper printed is a valid credential line-waiver; staging it with a
// reason (treating config.js as a documented fixture) must make the SAME gate pass.
if (draft) {
  const allowLine = draft.replace(/^DRAFT\s+/, '').replace(/because:\s*$/, 'because: documented fixture token (test)');
  fs.writeFileSync(path.join(repo, '.leakgate-allow'), allowLine + '\n');
  git(['add', '.leakgate-allow'], repo);
  const before = spawnSync(process.execPath, [GATE, '--json', '--staged'], { cwd: repo, encoding: 'utf8' });
  let bj = {}; try { bj = JSON.parse(before.stdout); } catch { /* */ }
  ok('gate PASSES once the drafted waiver is staged (reason written, marker dropped)', bj.verdict === 'pass', `verdict ${bj.verdict}`);
  // And the DRAFT marker itself, left in place, is REFUSED (never silently waives) —
  // the gate either FAILs on the hit or ABORTs on the invalid draft entry (BUG-236);
  // both are correctly NOT a pass, and the exit is non-zero.
  fs.writeFileSync(path.join(repo, '.leakgate-allow'), draft + '\n');
  git(['add', '.leakgate-allow'], repo);
  const stillDraft = spawnSync(process.execPath, [GATE, '--json', '--staged'], { cwd: repo, encoding: 'utf8' });
  let sj = {}; try { sj = JSON.parse(stillDraft.stdout); } catch { /* abort → no JSON */ }
  ok('an un-edited DRAFT line does NOT waive (gate never PASSES; exit non-zero)', sj.verdict !== 'pass' && stillDraft.status !== 0, `verdict ${sj.verdict} exit ${stillDraft.status}`);
} else {
  ok('waiver round-trip (needs the draft line)', false);
}

console.log('\nC3. staged-vs-worktree DIVERGENT same line (IV c5604353 regression): BOTH secrets get a draft, staging BOTH passes the gate:');
// Two DIFFERENT credentials at the SAME file:line — one in the staged index, one in
// the working tree. The two commit passes find the same at+token but different
// content; the merge must keep BOTH (one source:staged, one source:worktree), the
// client must draft BOTH, and staging BOTH must clear the gate in BOTH scopes. The
// pre-fix merge deduped on at+token alone, dropped the staged hit, and left the
// --staged pass failing with no draft offered (the break the IV proved).
const SECRET_A = 'ghp' + '_A1b2c3d4e5f6g7h8i9j0klmnopqrstuvwx01';
const SECRET_B = 'ghp' + '_Z9y8x7w6v5u4t3s2r1q0ponmlkjihgfed02ab';
const divrepo = scratchRepo();
fs.writeFileSync(path.join(divrepo, 'config.js'), `const token = "${SECRET_A}";\n`); // worktree = A
git(['add', 'config.js'], divrepo);                                                  // staged = A
fs.writeFileSync(path.join(divrepo, 'config.js'), `const token = "${SECRET_B}";\n`); // worktree now = B, staged still A
REPO_FOR['proj-DIV'] = divrepo;
const hostDiv = await runLeakCheckForRepoAsync(divrepo);
const divBlob = JSON.stringify(hostDiv);
ok('divergent: host returns TWO hits (one per source), none carrying a fingerprint',
  hostDiv.hits.length === 2
  && hostDiv.hits.some((h) => h.source === 'staged') && hostDiv.hits.some((h) => h.source === 'worktree')
  && !divBlob.includes('line:sha256') && !divBlob.includes('waiverDraft'),
  JSON.stringify(hostDiv.hits));
const hDiv = shim.installGitShim({ PATH: process.env.PATH }, { baseDir: os.tmpdir(), hostUrl: `http://127.0.0.1:${port}`, grantKey: 'proj-DIV', shimAuth: 'SEKRIT', shimBootId: 'boot-1' });
const rDiv = await runHelper(hDiv.shimDir, [], divrepo);
const divDrafts = [...rDiv.stdout.matchAll(/DRAFT token:[^\n]*line:sha256:[0-9a-f]{64} in:config\.js because:/g)].map((x) => x[0]);
ok('divergent: client drafts BOTH lines (two distinct fingerprints)', divDrafts.length === 2 && divDrafts[0] !== divDrafts[1], JSON.stringify(divDrafts));
// Stage BOTH drafted waivers (reason written, markers dropped) and confirm BOTH the
// --staged and --changed commit passes clear.
const divAllow = divDrafts.map((d) => d.replace(/^DRAFT\s+/, '').replace(/because:\s*$/, 'because: documented fixture (test)')).join('\n') + '\n';
fs.writeFileSync(path.join(divrepo, '.leakgate-allow'), divAllow);
git(['add', '.leakgate-allow'], divrepo);
let divPass = true;
for (const scope of ['--staged', '--changed']) {
  const g = spawnSync(process.execPath, [GATE, '--json', scope], { cwd: divrepo, encoding: 'utf8' });
  let gj = {}; try { gj = JSON.parse(g.stdout); } catch { /* */ }
  if (gj.verdict !== 'pass') { divPass = false; console.log(`    ${scope} verdict ${gj.verdict}`); }
}
ok('divergent: staging BOTH client drafts makes the gate PASS in both --staged and --changed', divPass);

console.log('\nC4. mixed credential + NON-credential hits (IV c16488f1 regression): a draft only for the credential, never for the email:');
// A non-credential hit (personal email) carries NO `waivable` field from the host. The
// client must NOT draft a `line:sha256` waiver for it (--draft-waivers prints none; such
// a line ABORTS the gate). The pre-fix `waivable !== false` check drafted for undefined.
const GMAIL = '@gmai' + 'l.com';
const SECRET_C = 'ghp' + '_m1n2o3p4q5r6s7t8u9v0wxyzabcdefghij03';
const mixrepo = scratchRepo();
fs.writeFileSync(path.join(mixrepo, 'mail.js'), `const addr = "leak.person${GMAIL}";\nconst token = "${SECRET_C}";\n`);
git(['add', 'mail.js'], mixrepo);
REPO_FOR['proj-MIX'] = mixrepo;
const hMix = shim.installGitShim({ PATH: process.env.PATH }, { baseDir: os.tmpdir(), hostUrl: `http://127.0.0.1:${port}`, grantKey: 'proj-MIX', shimAuth: 'SEKRIT', shimBootId: 'boot-1' });
const rMix = await runHelper(hMix.shimDir, [], mixrepo);
const mixDrafts = [...rMix.stdout.matchAll(/DRAFT token:[^\n]*line:sha256:[0-9a-f]{64} in:[^\n]*/g)].map((x) => x[0]);
ok('mixed: exactly ONE draft is printed — for the credential (mail.js), none for the email',
  mixDrafts.length === 1 && /in:mail\.js because:/.test(mixDrafts[0]) && !/token:personal email/.test(rMix.stdout),
  JSON.stringify(mixDrafts));
ok('mixed: the email hit is shown as NOT line-waivable (no DRAFT line)', /not a line-waivable credential/.test(rMix.stdout));
// And the credential draft, staged with a reason, still clears the gate; the email line
// is NOT in the allowlist (it must be removed), so --staged still fails on the email —
// but it must NOT abort (exit 2) from an invalid draft; it fails (exit 1) on the real email hit.
const mixAllow = mixDrafts[0].replace(/^DRAFT\s+/, '').replace(/because:\s*$/, 'because: documented fixture (test)') + '\n';
fs.writeFileSync(path.join(mixrepo, '.leakgate-allow'), mixAllow);
git(['add', '.leakgate-allow'], mixrepo);
const gMix = spawnSync(process.execPath, [GATE, '--json', '--staged'], { cwd: mixrepo, encoding: 'utf8' });
let gmj = {}; try { gmj = JSON.parse(gMix.stdout); } catch { /* */ }
ok('mixed: the credential waiver is accepted (no ABORT); only the email remains a hit', gMix.status === 1 && gmj.verdict === 'fail' && gmj.hits.length === 1 && gmj.hits[0].token === 'personal email', `exit ${gMix.status} verdict ${gmj.verdict}`);

console.log('\nC5. BUG-268 r4 — one shared reader: byte-identity holds across the edge cases two copies would drift on.');
// The r1-r3 breaks all rested on the host gate and the client keeping two copies of
// "read the scanned line" in sync. These are the divergences that were UNTESTED:
// CRLF, non-UTF-8 bytes, a git-quoted (space/unicode) path, a linked worktree, and the
// helper run from a subdirectory. Each asserts the client DRAFT is byte-identical to
// the host `--draft-waivers` line for the same credential AND that staging that waiver
// makes the commit gate PASS. The secret file is staged so staged == worktree and the
// worktree-scanning `--draft-waivers` and the client's draft fingerprint the same bytes.
const edgeShimDirs = [];
const edgeRepos = [];
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
async function edgeCase(label, grantKey, dir, hitPath, { helperCwd = dir, draftRepoArg = dir } = {}) {
  REPO_FOR[grantKey] = dir;
  const h = shim.installGitShim({ PATH: process.env.PATH }, { baseDir: os.tmpdir(), hostUrl: `http://127.0.0.1:${port}`, grantKey, shimAuth: 'SEKRIT', shimBootId: 'boot-1' });
  edgeShimDirs.push(h.shimDir);
  const re = new RegExp(`DRAFT token:[^\\n]*line:sha256:[0-9a-f]{64} in:${escRe(hitPath)} because:`);
  const r = await runHelper(h.shimDir, [], helperCwd);
  const cDraft = (r.stdout.match(re) || [])[0] || null;
  const dw = spawnSync(process.execPath, [GATE, '--draft-waivers', draftRepoArg], { cwd: dir, encoding: 'utf8' });
  const hDraft = dw.stdout.split('\n').find((l) => /^DRAFT /.test(l) && re.test(l)) || null;
  ok(`${label}: client DRAFT is BYTE-IDENTICAL to the host --draft-waivers line`,
    Boolean(cDraft) && cDraft === hDraft, `client=${JSON.stringify(cDraft)} host=${JSON.stringify(hDraft)}`);
  let passed = false;
  if (cDraft) {
    const allow = cDraft.replace(/^DRAFT\s+/, '').replace(/because:\s*$/, 'because: documented fixture (test)') + '\n';
    fs.writeFileSync(path.join(dir, '.leakgate-allow'), allow);
    git(['add', '.leakgate-allow'], dir);
    const g = spawnSync(process.execPath, [GATE, '--json', '--staged'], { cwd: dir, encoding: 'utf8' });
    let gj = {}; try { gj = JSON.parse(g.stdout); } catch { /* abort → no json */ }
    passed = gj.verdict === 'pass';
  }
  ok(`${label}: staging the client draft makes the commit gate PASS`, passed);
}

// (1) CRLF line endings — a \r left on the line is trimmed identically by
// credentialFingerprint on BOTH sides (shared normalisation), so the fp agrees.
{
  const S = 'ghp' + '_cr1a2b3c4d5e6f7g8h9i0jklmnopqrstuv04';
  const d = scratchRepo(); edgeRepos.push(d);
  fs.writeFileSync(path.join(d, 'crlf.js'), `const a = 1;\r\nconst token = "${S}";\r\n`);
  git(['add', 'crlf.js'], d);
  await edgeCase('CRLF', 'proj-CRLF', d, 'crlf.js');
}
// (2) non-UTF-8 bytes on the line (a stray 0xFF in a comment) — both sides decode
// the SAME buffer with utf8, so the replacement run is identical and the fp agrees.
{
  const S = 'ghp' + '_nn1a2b3c4d5e6f7g8h9i0jklmnopqrstuv05';
  const d = scratchRepo(); edgeRepos.push(d);
  fs.writeFileSync(path.join(d, 'bytes.js'),
    Buffer.concat([Buffer.from(`const token = "${S}"; // `), Buffer.from([0xff, 0xfe]), Buffer.from('\n')]));
  git(['add', 'bytes.js'], d);
  await edgeCase('non-UTF-8 bytes', 'proj-NUTF', d, 'bytes.js');
}
// (3) a git-quoted UNICODE path. `-z` enumeration never quotes, so the raw path
// flows to the client structured field, not a `"\303\246"`-escaped form; the full
// round-trip (byte-identity + a staged waiver that clears the gate) holds.
{
  const S = 'ghp' + '_qp1a2b3c4d5e6f7g8h9i0jklmnopqrstuv06';
  const d = scratchRepo(); edgeRepos.push(d);
  const qname = 'naïve-café.js';
  fs.writeFileSync(path.join(d, qname), `const token = "${S}";\n`);
  git(['add', qname], d);
  await edgeCase('unicode path', 'proj-QP', d, qname);
}
// (3b) a path WITH A SPACE. The fingerprint byte-identity still holds, but the
// allowlist `in:` grammar refuses any whitespace in the path (leak-tokens.mjs
// parseAllowlist) — so NEITHER the host's own `--draft-waivers` draft NOR the
// client's can be staged to waive. This is a pre-existing gate-grammar limitation
// (whitespace-delimited `in:`), identical on both sides — NOT a BUG-268 client/host
// sync defect. Asserting the client faithfully MIRRORS the host even here.
{
  const S = 'ghp' + '_sp1a2b3c4d5e6f7g8h9i0jklmnopqrstuv09';
  const d = scratchRepo(); edgeRepos.push(d);
  const sname = 'my config.js';
  fs.writeFileSync(path.join(d, sname), `const token = "${S}";\n`);
  git(['add', sname], d);
  REPO_FOR['proj-SP'] = d;
  const hSP = shim.installGitShim({ PATH: process.env.PATH }, { baseDir: os.tmpdir(), hostUrl: `http://127.0.0.1:${port}`, grantKey: 'proj-SP', shimAuth: 'SEKRIT', shimBootId: 'boot-1' });
  edgeShimDirs.push(hSP.shimDir);
  const reSP = new RegExp(`DRAFT token:[^\\n]*line:sha256:[0-9a-f]{64} in:${escRe(sname)} because:`);
  const rSP = await runHelper(hSP.shimDir, [], d);
  const cDraftSP = (rSP.stdout.match(reSP) || [])[0] || null;
  const dwSP = spawnSync(process.execPath, [GATE, '--draft-waivers', d], { cwd: d, encoding: 'utf8' });
  const hDraftSP = dwSP.stdout.split('\n').find((l) => /^DRAFT /.test(l) && reSP.test(l)) || null;
  ok('space-in-path: client DRAFT is BYTE-IDENTICAL to the host --draft-waivers line',
    Boolean(cDraftSP) && cDraftSP === hDraftSP, `client=${JSON.stringify(cDraftSP)} host=${JSON.stringify(hDraftSP)}`);
  // Both drafts hit the SAME pre-existing grammar refusal when staged (whitespace in `in:`).
  let cRefused = false, hRefused = false;
  if (cDraftSP) {
    const allow = cDraftSP.replace(/^DRAFT\s+/, '').replace(/because:\s*$/, 'because: documented fixture (test)') + '\n';
    fs.writeFileSync(path.join(d, '.leakgate-allow'), allow); git(['add', '.leakgate-allow'], d);
    const g = spawnSync(process.execPath, [GATE, '--json', '--staged'], { cwd: d, encoding: 'utf8' });
    cRefused = g.status === 2 && /must not contain whitespace/.test(g.stderr);
  }
  if (hDraftSP) {
    const allow = hDraftSP.replace(/^DRAFT\s+/, '').replace(/because:\s*$/, 'because: documented fixture (test)') + '\n';
    fs.writeFileSync(path.join(d, '.leakgate-allow'), allow); git(['add', '.leakgate-allow'], d);
    const g = spawnSync(process.execPath, [GATE, '--json', '--staged'], { cwd: d, encoding: 'utf8' });
    hRefused = g.status === 2 && /must not contain whitespace/.test(g.stderr);
  }
  ok('space-in-path: client draft and host draft are refused IDENTICALLY by the gate grammar (pre-existing `in:` whitespace rule, not a BUG-268 defect)',
    cRefused && hRefused, `clientRefused=${cRefused} hostRefused=${hRefused}`);
}
// (4) a LINKED worktree (FEAT-191 ticket branches create these). The shared reader is
// repo-root anchored (cwd = the worktree root), so `git show :path` reads the linked
// worktree's OWN index on both sides.
{
  const S = 'ghp' + '_lw1a2b3c4d5e6f7g8h9i0jklmnopqrstuv07';
  const main = scratchRepo(); edgeRepos.push(main);
  const linked = path.join(os.tmpdir(), `bug268-lw-${process.pid}-${Date.now()}`);
  git(['worktree', 'add', '-q', '-b', 'wt-268', linked], main);
  edgeRepos.push(linked);
  fs.writeFileSync(path.join(linked, 'config.js'), `const token = "${S}";\n`);
  git(['add', 'config.js'], linked);
  await edgeCase('linked worktree', 'proj-LW', linked, 'config.js');
}
// (5) the helper run from a SUBDIRECTORY. The client resolves the repo root from cwd
// (`rev-parse --show-toplevel`) and anchors every read there, so a repo-root-relative
// hit path is read correctly even when cwd is deep in the tree.
{
  const S = 'ghp' + '_sd1a2b3c4d5e6f7g8h9i0jklmnopqrstuv08';
  const d = scratchRepo(); edgeRepos.push(d);
  fs.mkdirSync(path.join(d, 'nested', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(d, 'nested', 'deep', 'config.js'), `const token = "${S}";\n`);
  git(['add', 'nested/deep/config.js'], d);
  await edgeCase('helper from a subdirectory', 'proj-SD', d, 'nested/deep/config.js', { helperCwd: path.join(d, 'nested') });
}

server.close();
try { fs.rmSync(repo, { recursive: true, force: true }); } catch { /* */ }
try { fs.rmSync(divrepo, { recursive: true, force: true }); } catch { /* */ }
try { fs.rmSync(mixrepo, { recursive: true, force: true }); } catch { /* */ }
for (const d of edgeRepos) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }
for (const d of [handle.shimDir, h2.shimDir, hBad.shimDir, hDead.shimDir, hDiv.shimDir, hMix.shimDir, ...edgeShimDirs]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } }

console.log(`\nBUG-268 leak-check-client verify: ${pass} passed, ${fail} failed.`);
if (fail) { console.log('FAILED:', bad.join(' | ')); process.exit(1); }
