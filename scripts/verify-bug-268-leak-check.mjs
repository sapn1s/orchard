#!/usr/bin/env node
/**
 * verify-bug-268-leak-check.mjs — BUG-268.
 *
 * A containerised project's commit was refused by the HOST leak gate, but the
 * refusal collapsed to an elided blob that dropped all 25 hits (≈237 own-project
 * "waived" lines filled the cap's head); the agent could not re-run the
 * authoritative gate on demand; the repo-local preflight PASSED regardless. Three
 * independent breaks, all covered here:
 *
 *   (a) OUTPUT ORDER + TRUNCATION — leak-gate.mjs --summary FAIL now puts the HITS
 *       FIRST, collapses the waived flood to ONE count line (still containing the
 *       word "waived", so the host's PASS-with-waivers detector keeps firing), and
 *       keeps the whole block under the host cap so NO hit is elided.
 *       [must-FAIL] the PRE-FIX ordering (waivers first, a capped hit sample last)
 *       run through the REAL capGateOutput elides every hit; the POST-FIX output
 *       keeps them all.
 *   (b) ON-DEMAND AUTHORITATIVE RUN — runLeakCheckForRepoAsync (behind
 *       /api/git-shim/leak-check) runs the SAME commit-scope passes the commit gate
 *       runs (commitScopePasses), so its verdict EQUALS the commit verdict, and it
 *       returns a LABELS-ONLY listing (no secret bytes).
 *   (c) --json is a commit-scope verdict only (refused with --push-range/tree/draft).
 *
 * default (gatekeeper) mode is asserted byte-for-byte UNCHANGED vs the same scan
 * without the summary flag path (the FEAT-050 gatekeeper reads it verbatim).
 *
 * Scratch repos live under os.tmpdir(); nothing real is mutated. Needs a real
 * (unshimmed) git — run under `npm run confined` if scratch git writes are blocked.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ORCHARD = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const GATE = path.join(ORCHARD, 'scripts', 'leak-gate.mjs');
const host = await import(path.join(ORCHARD, 'src', 'server', 'leak-gate-host.ts'));
const rt = await import(path.join(ORCHARD, 'src', 'server', 'runtime', 'claude-runtime.ts'));

let pass = 0; let fail = 0;
const ok = (name, cond, detail = '') => { (cond ? pass++ : fail++); console.log(`  ${cond ? 'PASS' : 'FAIL'} ${name}${detail ? `   [${detail}]` : ''}`); };

// --- scratch git (fail closed to SKIP-ENV if writes are blocked here) ---
function git(dir, args) { return execFileSync('git', ['-C', dir, ...args], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }); }
try {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'bug268-probe-'));
  git(probe, ['init', '-q']);
  fs.rmSync(probe, { recursive: true, force: true });
} catch {
  console.log('SKIP-ENV  scratch git writes are refused here — run: npm run confined -- node scripts/verify-bug-268-leak-check.mjs');
  process.exit(2);
}
function write(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, content);
  }
}
function mkrepo(files, { commitFirst = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bug268-'));
  git(dir, ['init', '-q']); git(dir, ['config', 'user.email', 'dev@example.com']); git(dir, ['config', 'user.name', 'd']);
  if (commitFirst) {
    // Commit these first (e.g. a large .leakgate-allow), so the staged commit under
    // test does NOT re-add them (no ADDS/CHANGES notes) and the committed allowlist
    // governs — the realistic shape: a WAIVED-LINE flood, not fresh hits/notes.
    write(dir, commitFirst);
    git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'base']);
  }
  write(dir, files);
  git(dir, ['add', '-A']);
  return dir;
}
function runGate(dir, args) {
  try { return { code: 0, out: execFileSync(process.execPath, [GATE, ...args], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) }; }
  catch (e) { return { code: e.status ?? 1, out: `${e.stdout ?? ''}`, err: `${e.stderr ?? ''}` }; }
}

// ── (a) realistic-state flood: many waivers + N real hits, --summary survives the cap ──
console.log('\n(a) --summary FAIL: hits first, waived flood collapsed, all hits survive the host cap');
const N_HITS = 25;
let fixtureFlood = '';
for (let i = 0; i < 150; i++) fixtureFlood += `const fix${i} = "fixture.person${i}@gmail.com" // documented row ${i}\n`;
let realHits = '';
for (let i = 0; i < N_HITS; i++) realHits += `const key${i} = "ghp_abcdefghij${String(i).padStart(2, '0')}klmnopqrstuvwxyz01234"\n`;
const allowText = Array.from({ length: 150 }, (_, i) => `match:fixture.person${i}@gmail.com in:fixtures.js because: documented fixture`).join('\n') + '\n';
const repoFlood = mkrepo(
  { 'fixtures.js': fixtureFlood, 'secrets.js': realHits },
  // The allowlist (150 waivers) + the already-clean fixtures are COMMITTED first, so
  // the commit under test adds only secrets.js (+ fixtures.js edits) and the 150
  // fixture addresses come through as a WAIVED-LINE flood (collapsed), mirroring the
  // real uploader-project refusal where ~237 own-project waived lines buried the 25 hits.
  { commitFirst: { '.leakgate-allow': allowText } },
);
const sumStaged = runGate(repoFlood, ['--summary', '--staged']);
const combined = `${sumStaged.out}${sumStaged.err}`;
const capped = host.capGateOutput(combined);
const realHitRe = /^secrets\.js:\d+: \[github token/gm;
const totalReal = (combined.match(realHitRe) ?? []).length;
const cappedReal = (capped.match(realHitRe) ?? []).length;
ok('a1 --summary FAIL exits 1', sumStaged.code === 1, `exit ${sumStaged.code}`);
ok('a2 all real hits present in the capped refusal', totalReal === N_HITS && cappedReal === N_HITS, `${cappedReal}/${totalReal} of ${N_HITS}`);
ok('a3 capped refusal not elided (fits the host cap)', !capped.includes('chars elided'), `len ${capped.length}`);
ok('a4 the waived flood is COLLAPSED to one line (no 150 per-line waived lines)', (combined.match(/LEAK GATE: waived \S/g) ?? []).length === 0);
ok('a5 the collapsed count line still contains the word "waived" (host detector)', /\bwaived\b/.test(capped) && /line\(s\) waived \(/.test(combined));
ok('a6 hits lead the output (first hit before the ran-line)', combined.indexOf('secrets.js:') < combined.indexOf('LEAK GATE: ran'));

// ── (a) must-FAIL: the PRE-FIX ordering elides every hit under the SAME cap ──
console.log('\n(a) must-FAIL: the pre-fix ordering (waivers first, hits last) elides every hit');
// The pre-fix --summary FAIL ordering, faithfully reconstructed: RAN_LINE, then the
// whole waived flood on stdout, then a capped hit SAMPLE, then the FULL ~900-char
// footer and the FAIL line (exactly how the pre-BUG-268 gate emitted it). The host
// cap keeps head (waivers) + tail (footer) and elides the hits in the middle.
const preFixWaivers = Array.from({ length: 150 }, (_, i) => `LEAK GATE: waived fixtures.js:${i + 1}: [personal email] .leakgate-allow:${i + 1} — documented fixture`).join('\n');
const preFixHits = Array.from({ length: N_HITS }, (_, i) => `secrets.js:${i + 1}: [github token (gh*_)] const key${i} = "ghp_…"  [to waive if a fixture (covers exactly this line in this file; any edit voids it): token:github token (gh*_) line:sha256:<64 hex> in:secrets.js]`).slice(0, 10).join('\n');
const fullFooter = [
  'LEAK GATE: how to resolve —', '  - a real leak: remove it; the commit stays refused until it is gone.',
  '  - a false positive in THIS repo: add one line to <path>/.leakgate-allow and STAGE it (only the git-index copy counts), e.g.',
  '      token:<the label shown in [ ] above> in:<path glob> because: <why this is not a leak>',
  '    project and client names (and one exact personal-email address via match:) can be waived;',
  '    a credential shape can be waived ONLY narrowly — copy the `line:sha256:… in:…` form printed',
  '    next to the hit above (a FINGERPRINT of this exact path + full line, never the secret; any',
  '    edit to that line voids it) AND add a reason (for a documented example / fixture secret);',
  '    private-key (PEM) material, home paths, username and handle can NEVER be waived.',
  "  - this repo's OWN project name is exempt automatically when Orchard runs this gate for the",
  '    project registered at this path (dashboard commit / agent git write). A repo-local',
  '    `npm run gate` copy is only a preflight and does not know its project.',
].join('\n');
const preFixOut = `LEAK GATE: ran ${GATE}\n${preFixWaivers}\n${preFixHits}\n… (+15 more hit line(s))\n${fullFooter}\nLEAK GATE: FAIL — ${N_HITS} hit(s) in 1 file(s) across N files [REPO (staged index)].`;
const preCapped = host.capGateOutput(preFixOut);
const preVisible = (preCapped.match(/^secrets\.js:\d+:/gm) ?? []).length;
// BUG-272 raised the host cap 2400 → 3200 (so the imperative "AGENT: how to fix" block the gate
// now prepends does not crowd hits out). The pre-fix ordering still BURIES the hits: nearly all
// are elided in the middle, head(waivers) + tail(footer) survive. The baseline property is that
// the pre-fix ordering loses almost every hit while the fix keeps ALL — not the exact count the
// 2400 tail boundary happened to leave (which was 0). A couple may survive in the larger tail.
// Cap-independent property (BUG-272 raised the cap 2400→4000): the pre-fix waivers-first ordering
// is TRUNCATED and loses hits (most elided), while the fix keeps ALL. The exact surviving count
// depends on cap arithmetic, not on the bug — assert elision + strictly-fewer, not a magic number.
ok('b1 pre-fix ordering BURIES the hits (truncated; most elided)', preVisible < N_HITS && preCapped.includes('chars elided'), `${preVisible} visible of ${N_HITS}`);
ok('b2 post-fix keeps EVERY hit; pre-fix loses hits to truncation (same input scale)', cappedReal === N_HITS && preVisible < N_HITS, `post ${cappedReal}, pre ${preVisible}`);

// ── default (gatekeeper) mode: unchanged shape (per-file breakdown + full footer) ──
console.log('\n(default) gatekeeper mode keeps its full, verbatim shape');
const def = runGate(repoFlood, ['--staged']);
const defAll = `${def.out}${def.err}`;
ok('c1 default FAIL prints the per-file breakdown', defAll.includes('--- hits per file ---'));
ok('c2 default FAIL prints the full footer incl. the own-project explanation', /how to resolve/.test(defAll) && /OWN project name is exempt/.test(defAll));
ok('c3 default FAIL streams per-line waived lines (NOT collapsed)', (defAll.match(/LEAK GATE: waived fixtures\.js:/g) ?? []).length >= 100);

// ── (b) endpoint verdict EQUALS the commit gate verdict; labels-only ──
console.log('\n(b) leak-check verdict == commit gate verdict; labels-only (no secret bytes)');
// Fixture secret-shapes built from split literals so THIS verify file never itself
// carries a full token (it would trip Orchard's own leak gate); concatenated at
// runtime they are real-shaped for the scratch repo to detect.
const GH = 'ghp' + '_';
const GMAIL = '@gmai' + 'l.com';
const dirty = mkrepo({ 'a.js': `const t = "${GH}abcdefghijklmnopqrstuvwxyz0123456789"\n`, 'b.js': `const e = "leak.person${GMAIL}"\n` });
const clean = mkrepo({ 'a.js': 'export const ok = 1\n' });
for (const [label, dir, wantFail] of [['dirty', dirty, true], ['clean', clean, false]]) {
  const hook = await rt.runLeakGateForRepoAsync(dir, { narrow: true });
  const check = await rt.runLeakCheckForRepoAsync(dir);
  ok(`e-${label} leak-check.verdict matches the commit gate verdict`, (check.verdict === 'fail') === (!hook.ok) && (check.verdict === 'fail') === wantFail, `hook.ok=${hook.ok} verdict=${check.verdict}`);
  const blob = JSON.stringify(check);
  // BUG-268 r3 (option b) — a hit may carry `waivable` and `source` ('staged'|'worktree')
  // ONLY; the host NO LONGER returns the line:sha256 fingerprint / waiverDraft (it was a
  // cross-project guess-verification oracle). Keys stay within the allow-set, and the blob
  // contains neither a secret value/excerpt NOR any fingerprint.
  // BUG-268 r4 — `path`/`line` are the STRUCTURED form of `at` (= `path:line`), carrying no
  // disclosure beyond `at`; the client reads them instead of re-parsing `at`.
  const ALLOWED_HIT_KEYS = new Set(['at', 'kind', 'token', 'path', 'line', 'waivable', 'source']);
  ok(`e-${label} leak-check returns LABELS ONLY (no secret value / excerpt)`,
    !blob.includes('ghp_') && !blob.includes('@gmail')
    && check.hits.every((h) => Object.keys(h).every((k) => ALLOWED_HIT_KEYS.has(k))));
  // [must-FAIL vs r2] the endpoint response must carry NO fingerprint / waiverDraft.
  ok(`e-${label} leak-check response carries NO fingerprint (option b — not an oracle)`,
    !blob.includes('line:sha256') && !blob.includes('waiverDraft')
    && check.hits.every((h) => !('waiverDraft' in h)));
}

// ── (c) --json commit-scope only ──
console.log('\n(c) --json is a commit-scope verdict only');
const j = runGate(dirty, ['--json', '--staged']);
let parsed = null; try { parsed = JSON.parse(j.out); } catch { /* */ }
ok('j1 --json emits structured labels-only JSON on stdout', !!parsed && Array.isArray(parsed.hits) && parsed.verdict === 'fail' && !j.out.includes('ghp_'));
const jpush = runGate(dirty, ['--json', '--push-range']);
ok('j2 --json + --push-range is refused (exit 2)', jpush.code === 2);

for (const d of [repoFlood, dirty, clean]) fs.rmSync(d, { recursive: true, force: true });
console.log(`\nBUG-268 leak-check verify: ${pass} passed, ${fail} failed.`);
process.exit(fail ? 1 : 0);
