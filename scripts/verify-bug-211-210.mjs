#!/usr/bin/env node
/**
 * verify-bug-211-210.mjs — BUG-211 (clean-room verdicts come back contract-INVALID)
 * and BUG-210 (verify lanes background independent-verify and end their turn on it).
 *
 *   (a) REAL-TRANSCRIPT regression: five recorded clean-room verifier answers
 *       (scripts/fixtures/bug-211/, reduced from the real transcripts of BUG-196
 *       r6 ×2, r7, r8 and BUG-198 run 751916d8) go through the contract parser +
 *       composer + self-check. r6 (status-line answers) must STAY INVALID; r7
 *       (three FIXER-TEST lines) and BUG-198 (a `timeout 280` fixer) now compose;
 *       r8 (a known-VALID answer) stays VALID.
 *   (b) negative controls: what must STILL be INVALID (never accept a missing
 *       verdict, a stand-in fixer, an unrecorded/re-cited id, a timed-out fixer,
 *       a `timeout`-wrapped re-run passed off as adversarial, …).
 *   (c) the REAL independent-verify.mjs with a PATH-shimmed `claude` verifier:
 *       a turn that ends mid-wait → distinct NO VERDICT diagnosis listing runs,
 *       and its in-flight run's process group is killed (no orphan); a verifier
 *       that files a draft citing a still-running --bg fixer and then ends its
 *       turn → the harness collects the run and judges the draft (VALID, disclosed);
 *       a draft contradicted by a later failing run is NOT used; --wait without a
 *       draft is refused.
 *   (d) BUG-210: `--detach` + `--wait <id> --max <s>` harvests a synthesized
 *       long-running verification across ≥2 bounded calls (75, then the result);
 *       a detached run killed by SIGKILL is reported as 70, not as "running".
 *   (e) must-FAIL: (a)/(c)/(d) against the PRE-CHANGE files.
 *
 * Baseline for (e): $BUG211_BASELINE_DIR (a dir holding pre-change
 * independent-verify.mjs + lib/verdict-contract.mjs) or, by default, `git show
 * HEAD:` of both. If neither is available the must-FAILs are reported SKIPPED
 * (never counted as passes).
 *
 * The (c)/(d) fixtures `git init` scratch repos: run under the confined runner
 * inside Orchard:  npm run confined -- node scripts/verify-bug-211-210.mjs
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const IV = path.join(ROOT, 'scripts', 'independent-verify.mjs');
const FX = path.join(ROOT, 'scripts', 'fixtures', 'bug-211');

let pass = 0, fail = 0, skipped = 0;
const failures = [];
function check(name, ok, observed) {
  if (ok) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; failures.push(name); console.log(`  FAIL  ${name}`); }
  if (observed != null && !ok) console.log(`        observed: ${String(observed).split('\n').slice(0, 8).join('\n        ')}`);
}
const skip = (name, why) => { skipped++; console.log(`  SKIP  ${name} — ${why}`); };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bug211-'));
const spawnedPids = new Set();
process.on('exit', () => {
  for (const pid of spawnedPids) { try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* best effort */ }
});

/* ------------------------------------------------------------ baseline tree */

// A runnable copy of scripts/ with the two changed files swapped for their
// pre-change versions, so must-FAILs run the OLD code path end to end.
function buildBaseline() {
  const dir = process.env.BUG211_BASELINE_DIR;
  let iv = null, vc = null, source = null;
  if (dir) {
    try { iv = fs.readFileSync(path.join(dir, 'independent-verify.mjs'), 'utf8'); vc = fs.readFileSync(path.join(dir, 'verdict-contract.mjs'), 'utf8'); source = `BUG211_BASELINE_DIR=${dir}`; } catch { iv = vc = null; }
  }
  if (!iv) {
    const a = spawnSync('git', ['-C', ROOT, 'show', 'HEAD:scripts/independent-verify.mjs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
    const b = spawnSync('git', ['-C', ROOT, 'show', 'HEAD:scripts/lib/verdict-contract.mjs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
    if (a.status === 0 && b.status === 0) { iv = a.stdout; vc = b.stdout; source = 'git HEAD'; }
  }
  if (!iv || /BUG-211/.test(vc)) return null; // a "baseline" that already has the fix proves nothing
  const base = path.join(TMP, 'baseline');
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(base, 'scripts'), { recursive: true, filter: (src) => !src.includes(`${path.sep}fixtures${path.sep}`) });
  fs.writeFileSync(path.join(base, 'scripts', 'independent-verify.mjs'), iv);
  fs.writeFileSync(path.join(base, 'scripts', 'lib', 'verdict-contract.mjs'), vc);
  // read-only code the scripts import from outside scripts/ (src/, public/) and the deps
  for (const d of ['src', 'public', 'node_modules']) { try { fs.symlinkSync(path.join(ROOT, d), path.join(base, d)); } catch { /* optional */ } }
  try { fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(base, 'package.json')); } catch { /* optional */ }
  // the baseline must actually BOOT, or every harness must-FAIL below is vacuous
  const boot = spawnSync(process.execPath, [path.join(base, 'scripts', 'independent-verify.mjs'), '--help'], { encoding: 'utf8' });
  if (boot.status !== 0) { console.log(`  baseline does not boot: ${(boot.stderr || '').split('\n').find((l) => /Error/.test(l)) ?? boot.status}`); return null; }
  return { root: base, iv: path.join(base, 'scripts', 'independent-verify.mjs'), vc: path.join(base, 'scripts', 'lib', 'verdict-contract.mjs'), source };
}

/* ----------------------------------------------- (a)+(b) contract pipeline */

function judge(lib, reply, manifest, knownRuns) {
  const c = lib.parseCitationReply(reply);
  if (c.violations.length) return { valid: false, stage: 'parse', verdict: c.verdict, violations: c.violations };
  const r = lib.composeVerdict(c, { manifest, knownRuns });
  if (r.violations.length) return { valid: false, stage: 'compose', verdict: c.verdict, violations: r.violations };
  const v = lib.validateVerdict(r.text, { manifest, knownRuns });
  if (!v.valid) return { valid: false, stage: 'self-check', verdict: c.verdict, violations: v.violations };
  return { valid: true, verdict: v.verdict, supporting: (r.supporting ?? []).map((s) => s.id), text: r.text };
}
const loadFx = (n) => JSON.parse(fs.readFileSync(path.join(FX, `${n}.json`), 'utf8'));
const finalReply = (fx) => fx.results.filter((x) => x != null).at(-1);

async function contractSuite(lib, label) {
  const out = {};
  for (const n of ['r6-fable', 'r6-sonnet', 'r7-sonnet', 'r8-sonnet', 'bug198-timeout']) {
    const fx = loadFx(n);
    out[n] = judge(lib, finalReply(fx), fx.manifest, fx.knownRuns);
  }
  return out;
}

console.log('(a) REAL recorded verifier answers through parse → compose → self-check');
const POST = await import(pathToFileURL(path.join(ROOT, 'scripts', 'lib', 'verdict-contract.mjs')).href);
const post = await contractSuite(POST, 'post');
for (const n of ['r6-fable', 'r6-sonnet']) {
  check(`${n}: a status-line answer ("waiting/standing by…") STAYS INVALID — no verdict is ever invented`,
    !post[n].valid && post[n].verdict == null && post[n].violations.some((v) => /no `VERDICT:` line/.test(v)), JSON.stringify(post[n]).slice(0, 400));
}
check('r7-sonnet: the real 3×FIXER-TEST HOLDS answer now composes — 1 canonical fixer + 2 supporting runs, all bound to recorded runs',
  post['r7-sonnet'].valid && post['r7-sonnet'].verdict === 'HOLDS' && post['r7-sonnet'].supporting.length === 2
    && post['r7-sonnet'].supporting.includes('5648b94f28a0') && post['r7-sonnet'].supporting.includes('ed661993ed97'),
  JSON.stringify(post['r7-sonnet']).slice(0, 400));
check('bug198-timeout: the real `timeout 280 npm run verify:bug-198` fixer run (exit 0) is THE supplied command → VALID',
  post['bug198-timeout'].valid && /RAN: timeout 280 npm run verify:bug-198/.test(post['bug198-timeout'].text), JSON.stringify(post['bug198-timeout']).slice(0, 400));
check('r8-sonnet: the known-VALID real answer (positive control) stays VALID',
  post['r8-sonnet'].valid && post['r8-sonnet'].verdict === 'HOLDS', JSON.stringify(post['r8-sonnet']).slice(0, 300));

console.log('\n(b) negative controls — still INVALID after the change');
{
  const M = (id, cmd, exit = 0) => ({ id, cmd, exit, sha256: 'ab'.repeat(8), output: `ran ${cmd}\n` });
  const base = [M('aaaaaaaaaaa1', 'node test.mjs'), M('bbbbbbbbbbb2', 'node adv.mjs'), M('ccccccccccc3', 'node other.mjs'),
    M('ddddddddddd4', 'timeout 60 node test.mjs', 124), M('eeeeeeeeeee5', 'timeout 60 node test.mjs'), M('fffffffffff6', 'node slice2.mjs', 1),
    M('aaaaaaaaaab7', 'timeout --bogus 5 node test.mjs'), M('aaaaaaaaaab8', 'timeout 5 npm run other')];
  const known = ['node test.mjs'];
  const blk = (lines) => ['VERDICT: HOLDS', 'CLAIM: the app answers 42 for every input shape tried', ...lines,
    'UNTESTED: concurrency under load was not exercised in this room'].join('\n');
  const adv = ['ADVERSARIAL: odd-input run bbbbbbbbbbb2', 'WHY-UNCOVERED: the fixture only feeds the default input'];
  const cases = [
    ['prose only ("Standing by for task X to complete.")', 'Standing by for task bekm290ml to complete.'],
    ['VERDICT with no FIXER-TEST at all', blk([...adv])],
    ['FIXER-TEST citing an id the harness never recorded', blk(['FIXER-TEST: run 0123456789ab', ...adv])],
    ['several FIXER-TEST lines, NONE of them the supplied command (stand-ins only)', blk(['FIXER-TEST: run ccccccccccc3', 'FIXER-TEST: run bbbbbbbbbbb2', 'ADVERSARIAL: x run aaaaaaaaaaa1', 'WHY-UNCOVERED: re-running the suite is not adversarial'])],
    ['an extra FIXER-TEST id that was never recorded', blk(['FIXER-TEST: run aaaaaaaaaaa1', 'FIXER-TEST: run 0123456789ab', ...adv])],
    ['a SUPPORTING run that exited non-zero under HOLDS', blk(['FIXER-TEST: run aaaaaaaaaaa1', 'SUPPORTING: slice-2 run fffffffffff6', ...adv])],
    ['SUPPORTING re-citing the fixer run', blk(['FIXER-TEST: run aaaaaaaaaaa1', 'SUPPORTING: again run aaaaaaaaaaa1', ...adv])],
    ['a fixer run its own `timeout` killed (exit 124), even under BROKEN', ['VERDICT: BROKEN', 'CLAIM: the app answers 42 for every input shape tried', 'FIXER-TEST: run ddddddddddd4', ...adv, 'UNTESTED: concurrency under load was not exercised in this room', 'FINDING: the suite hangs'].join('\n')],
    ['ADVERSARIAL that is just `timeout 60 <fixer cmd>` (a wrapper is not a distinct test)', blk(['FIXER-TEST: run aaaaaaaaaaa1', 'ADVERSARIAL: wrapped run eeeeeeeeeee5', 'WHY-UNCOVERED: same suite under a time bound'])],
    ['`timeout 5 npm run other` is still NOT the supplied fixer command', blk(['FIXER-TEST: run aaaaaaaaaab8', ...adv])],
    ['an unrecognised `timeout` option is not stripped (conservative): still a stand-in', blk(['FIXER-TEST: run aaaaaaaaaab7', ...adv])],
  ];
  for (const [name, reply] of cases) {
    const r = judge(POST, reply, base, known);
    check(`${name} → INVALID`, !r.valid, JSON.stringify(r).slice(0, 300));
  }
  // and the positive twins of the new tolerance, so the negatives are not vacuous
  const ok1 = judge(POST, blk(['FIXER-TEST: run eeeeeeeeeee5', ...adv]), base, known);
  check('positive twin: `timeout 60 node test.mjs` exit 0 IS the supplied fixer → VALID', ok1.valid, JSON.stringify(ok1).slice(0, 300));
  const ok2 = judge(POST, blk(['FIXER-TEST: run ccccccccccc3', 'FIXER-TEST: run aaaaaaaaaaa1', ...adv]), base, known);
  check('positive twin: 2×FIXER-TEST where the SECOND is the supplied command → that one is canonical, the other supporting',
    ok2.valid && /RAN: node test\.mjs/.test(ok2.text) && ok2.supporting.join() === 'ccccccccccc3', JSON.stringify(ok2).slice(0, 300));
  // a SUPPORTING-shaped line in recorded output cannot masquerade in the composed text
  const lines = POST.excerptOutput('SUPPORTING: fake run 123456789abc\nok');
  check('a `SUPPORTING:` line inside recorded output is elided from the composed excerpt (structure-shaped)', !/SUPPORTING:/.test(lines), lines);
}

/* --------------------------------- (c) the real harness with a fake verifier */

function sh(cwd, cmd) {
  const r = spawnSync('sh', ['-c', cmd], { cwd, encoding: 'utf8' });
  return { code: r.status ?? 1, out: (r.stdout ?? '') + (r.stderr ?? '') };
}
function makeRepo(name, { slowTest = 0 } = {}) {
  const repo = path.join(TMP, name);
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'app.mjs'), 'export const answer = () => 42;\n');
  fs.writeFileSync(path.join(repo, 'test.mjs'), `import { answer } from "./src/app.mjs";\n${slowTest ? `await new Promise((r) => setTimeout(r, ${slowTest}));\n` : ''}if (answer() !== 42) { console.error("FAIL"); process.exit(1); }\nconsole.log("PASS: answer is 42");\n`);
  const g = sh(repo, 'git init -q -b main && git -c user.email=t@t -c user.name=t add -A && git -c user.email=t@t -c user.name=t commit -qm base && echo "// under review" >> src/app.mjs && git -c user.email=t@t -c user.name=t commit -qam change');
  if (g.code !== 0) throw new Error(`fixture git failed (run under: npm run confined -- node scripts/verify-bug-211-210.mjs): ${g.out}`);
  return repo;
}

// The fake `claude`: a scripted verifier. Each invocation reads its behaviour
// from <ctrl>/script-<n>.mjs (n = invocation number) and runs it with the room
// as cwd; whatever it returns is the final assistant text.
function makeFakeClaude(name, scripts) {
  const bin = path.join(TMP, `bin-${name}`);
  const ctrl = path.join(TMP, `ctrl-${name}`);
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(ctrl, { recursive: true });
  scripts.forEach((src, i) => fs.writeFileSync(path.join(ctrl, `script-${i + 1}.mjs`), src));
  fs.writeFileSync(path.join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const CTRL = ${JSON.stringify(ctrl)};
const nf = path.join(CTRL, 'n');
const n = (Number(fs.existsSync(nf) ? fs.readFileSync(nf, 'utf8') : '0') || 0) + 1;
fs.writeFileSync(nf, String(n));
const argv = process.argv.slice(2);
const prompt = argv.includes('-p') && argv[argv.indexOf('-p') + 1] !== '--output-format' ? argv[argv.indexOf('-p') + 1] : fs.readFileSync(0, 'utf8');
fs.writeFileSync(path.join(CTRL, 'prompt-' + n + '.txt'), prompt);
const script = path.join(CTRL, 'script-' + n + '.mjs');
import(script).then(async (m) => {
  const result = await m.default({ ctrl: CTRL, cwd: process.cwd() });
  process.stdout.write(JSON.stringify({ result, session_id: 'fake-sess-${name}', is_error: false }) + '\\n');
}).catch((e) => { process.stdout.write(JSON.stringify({ result: 'fake verifier crashed: ' + e.message, session_id: 'fake-sess-${name}', is_error: false }) + '\\n'); });
`, { mode: 0o755 });
  return { bin, ctrl };
}
// Helper code every fake-verifier script imports (vrun wrapper).
const VR = `import { spawnSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
const vrun = (...args) => { const r = spawnSync(process.execPath, ['./vrun.mjs', ...args], { encoding: 'utf8' }); const out = (r.stdout || '') + (r.stderr || ''); return { code: r.status, out, id: (/MANIFEST: ([0-9a-f]+)/.exec(out) || /PENDING: ([0-9a-f]+)/.exec(out) || [])[1] }; };
`;
function runIV(ivPath, repo, fake, extra = [], envExtra = {}) {
  const r = spawnSync(process.execPath, [ivPath, '--repo', repo, '--range', 'HEAD^..HEAD', '--requirement', 'the app must answer 42 for every input',
    '--run', 'node test.mjs', '--provider', 'anthropic', '--author-provider', 'openai', '--model', 'haiku', ...extra],
  { encoding: 'utf8', env: { ...process.env, PATH: `${fake.bin}:${process.env.PATH}`, CLAUDE_STATION_TMPDIR: path.join(TMP, 'scratch'), ...envExtra }, maxBuffer: 64 << 20, timeout: 240_000 });
  return { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
}
fs.mkdirSync(path.join(TMP, 'scratch'), { recursive: true });
const procWithMarker = (marker) => {
  const hits = [];
  for (const p of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(p)) continue;
    try {
      const cl = fs.readFileSync(`/proc/${p}/cmdline`, 'utf8');
      const zombie = /^State:\s+Z/m.test(fs.readFileSync(`/proc/${p}/status`, 'utf8'));
      if (cl.includes(marker) && !cl.includes('vrun.mjs') && !zombie) hits.push(Number(p));
    } catch { /* raced */ }
  }
  return hits;
};

// Scenario builders — used against BOTH the current and the baseline harness.
function scenarioMidWait(tag) {
  const marker = `orphan-marker-${tag}-${process.pid}`;
  return {
    marker,
    scripts: [
      `${VR}export default async ({ ctrl }) => {
  vrun('node test.mjs');
  fs.writeFileSync('adv.mjs', 'console.log("adv ok")');
  vrun('node adv.mjs');
  // the BUG-196 r6 shape: a long run backgrounded through the verifier's own shell, then the turn ends on a status line
  const c = spawn(process.execPath, ['./vrun.mjs', 'node -e "setTimeout(()=>{},600000)" ${marker}'], { detached: true, stdio: 'ignore' }); c.unref();
  await new Promise((r) => setTimeout(r, 1500));
  const seen = fs.readdirSync('/proc').some((p) => { try { return /^\\d+$/.test(p) && fs.readFileSync('/proc/' + p + '/cmdline', 'utf8').includes('${marker}') && !fs.readFileSync('/proc/' + p + '/cmdline', 'utf8').includes('vrun.mjs'); } catch { return false; } });
  fs.writeFileSync(ctrl + '/marker-seen.txt', String(seen));
  return 'Waiting for the matrix run to complete before writing the verdict.';
};`,
      `${VR}export default async () => 'Standing by for the long run to complete.';`,
    ],
  };
}
function scenarioDraft(tag, { contradict = false } = {}) {
  return [
    `${VR}export default async ({ ctrl }) => {
  const bg = vrun('--bg', 'node test.mjs');
  fs.writeFileSync(ctrl + '/bg.txt', bg.out);
  const early = vrun('--wait', bg.id || '000000000000', '--max', '1');
  fs.writeFileSync(ctrl + '/wait-before-draft.txt', String(early.code) + '\\n' + early.out);
  fs.writeFileSync('adv.mjs', 'console.log("adv ok")');
  const a = vrun('node adv.mjs');
  fs.writeFileSync('draft.txt', ['VERDICT: HOLDS', 'CLAIM: the app answers 42 for every input shape the verifier tried',
    'FIXER-TEST: run ' + bg.id, 'ADVERSARIAL: other-input run ' + a.id, 'WHY-UNCOVERED: the fixture feeds only the default input shape',
    'UNTESTED: concurrent callers were not exercised in this clean room'].join('\\n'));
  const d = vrun('--answer', 'draft.txt');
  fs.writeFileSync(ctrl + '/draft-ack.txt', String(d.code) + '\\n' + d.out);
  const w = vrun('--wait', bg.id, '--max', '1');
  fs.writeFileSync(ctrl + '/wait-after-draft.txt', String(w.code) + '\\n' + w.out);
  ${contradict ? "vrun('node -e \"process.exit(3)\"');" : ''}
  return 'Waiting for run ' + bg.id + ' to finish.';
};`,
    `${VR}export default async () => 'Still waiting for the fixer run; will answer when it completes.';`,
  ];
}

const results = {};
async function harnessSuite(ivPath, label) {
  const res = {};
  // (c1) mid-wait turn end
  {
    const sc = scenarioMidWait(label);
    const fake = makeFakeClaude(`midwait-${label}`, sc.scripts);
    const repo = makeRepo(`repo-midwait-${label}`);
    const r = runIV(ivPath, repo, fake, ['--timeout-min', '0.15']);
    await new Promise((x) => setTimeout(x, 500));
    const orphans = procWithMarker(sc.marker);
    for (const pid of orphans) { spawnedPids.add(pid); try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } // ours: started by this suite's fake verifier
    const prompt2 = fs.existsSync(path.join(fake.ctrl, 'prompt-2.txt')) ? fs.readFileSync(path.join(fake.ctrl, 'prompt-2.txt'), 'utf8') : '';
    const prompt1 = fs.existsSync(path.join(fake.ctrl, 'prompt-1.txt')) ? fs.readFileSync(path.join(fake.ctrl, 'prompt-1.txt'), 'utf8') : '';
    const markerSeen = (() => { try { return fs.readFileSync(path.join(fake.ctrl, 'marker-seen.txt'), 'utf8') === 'true'; } catch { return false; } })();
    res.midwait = { r, orphans, prompt1, prompt2, markerSeen };
  }
  // (c2) draft citing a still-running --bg fixer, turn ends mid-wait
  {
    const fake = makeFakeClaude(`draft-${label}`, scenarioDraft(label));
    const repo = makeRepo(`repo-draft-${label}`, { slowTest: 4000 });
    const r = runIV(ivPath, repo, fake, ['--timeout-min', '2']);
    const rd = (f) => { try { return fs.readFileSync(path.join(fake.ctrl, f), 'utf8'); } catch { return ''; } };
    res.draft = { r, bg: rd('bg.txt'), waitBefore: rd('wait-before-draft.txt'), ack: rd('draft-ack.txt'), waitAfter: rd('wait-after-draft.txt') };
  }
  // (c3) same, but a later run fails → the HOLDS draft must NOT be used
  {
    const fake = makeFakeClaude(`contra-${label}`, scenarioDraft(label, { contradict: true }));
    const repo = makeRepo(`repo-contra-${label}`, { slowTest: 2000 });
    res.contra = { r: runIV(ivPath, repo, fake, ['--timeout-min', '2']) };
  }
  return res;
}

console.log('\n(c) the REAL independent-verify.mjs, PATH-shimmed verifier');
let harnessPost = null;
try { harnessPost = await harnessSuite(IV, 'post'); } catch (e) { skip('(c) harness scenarios', e.message.split('\n')[0]); }
if (harnessPost) {
  const { midwait, draft, contra } = harnessPost;
  check('prompt states the run budget and the answer order (draft before long jobs, --bg/--wait) BEFORE the evidence rules',
    /RUN BUDGET AND ANSWER ORDER/.test(midwait.prompt1) && midwait.prompt1.indexOf('RUN BUDGET') < midwait.prompt1.indexOf('EVIDENCE RECORDING') && /--answer <file>/.test(midwait.prompt1) && /--wait <id> --max 200/.test(midwait.prompt1),
    midwait.prompt1.slice(0, 300));
  check('corrective re-prompt says STOP — answer now from recorded runs, start/wait on nothing',
    /STOP\. Do not start, re-run or wait on any run/.test(midwait.prompt2), midwait.prompt2.slice(0, 300));
  check('turn ended mid-wait with no draft → INVALID (exit 3) with the DISTINCT "NO VERDICT" diagnosis',
    midwait.r.code === 3 && /VERDICT-CONTRACT: INVALID — NO VERDICT/.test(midwait.r.out), `exit=${midwait.r.code}\n${midwait.r.out}`);
  check('  …and it LISTS the recorded runs (and the unfinished one) instead of discarding them',
    /recorded runs \(2; drafts filed: 0\)/.test(midwait.r.out) && /run [0-9a-f]{12}\s+exit 0\s+node test\.mjs/.test(midwait.r.out) && /unfinished, killed at close/.test(midwait.r.out), midwait.r.out);
  check('  …and the in-flight run\'s process tree is KILLED at close — no orphan outlives the room (BUG-196 r6); it WAS running at turn end',
    midwait.markerSeen && midwait.orphans.length === 0, `markerSeen=${midwait.markerSeen} orphans=${midwait.orphans.join(',')}`);
  check('--wait before any draft is REFUSED (exit 2) with the reason', /^2\n[\s\S]*--wait refused/.test(draft.waitBefore), draft.waitBefore);
  check('--bg returns at once with PENDING id; the draft citing that still-running id is accepted as well-formed, pending noted',
    /PENDING: [0-9a-f]{12}/.test(draft.bg) && /^0\n[\s\S]*DRAFT 1 FILED and well-formed[\s\S]*still-running/.test(draft.ack), `${draft.bg}\n${draft.ack}`);
  check('--wait --max 1 on a still-running run exits 75 (STILL-RUNNING), not a hang and not a result',
    /^75\n[\s\S]*STILL-RUNNING/.test(draft.waitAfter), draft.waitAfter);
  check('turn ended mid-wait WITH a draft → harness collects the run, judges the draft: VALID HOLDS (exit 0), DISCLOSED as a draft verdict',
    draft.r.code === 0 && /DRAFT-VERDICT: the verifier's final reply carried no usable citation block/.test(draft.r.out) && /VERDICT-CONTRACT: VALID \(verdict HOLDS/.test(draft.r.out) && /RAN: node test\.mjs\nEXIT: 0/.test(draft.r.out),
    `exit=${draft.r.code}\n${draft.r.out}\n${draft.r.err.split('\n').filter((l) => /draft|runs /.test(l)).join('\n')}`);
  check('a HOLDS draft contradicted by a LATER failing run is NOT used → INVALID NO VERDICT (exit 3)',
    contra.r.code === 3 && /NO VERDICT/.test(contra.r.out) && /later run\(s\) exited non-zero/.test(contra.r.err), `exit=${contra.r.code}\n${contra.r.out}\n${contra.r.err.split('\n').filter((l) => /draft/.test(l)).join('\n')}`);
}

/* ----------------------------------------- (d) BUG-210: --detach / --wait */

async function detachSuite(ivPath, label) {
  const fake = makeFakeClaude(`detach-${label}`, [
    `${VR}export default async () => {
  const f = vrun('node test.mjs');
  fs.writeFileSync('adv.mjs', 'console.log("adv ok")');
  const a = vrun('node adv.mjs');
  await new Promise((r) => setTimeout(r, 7000)); // a long verifier turn
  return ['VERDICT: HOLDS', 'CLAIM: the app answers 42 for every input shape the verifier tried', 'FIXER-TEST: run ' + f.id,
    'ADVERSARIAL: other-input run ' + a.id, 'WHY-UNCOVERED: the fixture feeds only the default input shape', 'UNTESTED: concurrent callers were not exercised in this clean room'].join('\\n');
};`,
  ]);
  const repo = makeRepo(`repo-detach-${label}`);
  const d = runIV(ivPath, repo, fake, ['--detach']);
  const id = /DETACHED: verification ([a-z0-9-]+)/.exec(d.out)?.[1] ?? null;
  const calls = [];
  if (id) {
    for (let k = 0; k < 12; k++) {
      const w = spawnSync(process.execPath, [ivPath, '--wait', id, '--max', '2'], { encoding: 'utf8', env: { ...process.env, PATH: `${fake.bin}:${process.env.PATH}`, CLAUDE_STATION_TMPDIR: path.join(TMP, 'scratch') }, timeout: 60_000 });
      calls.push({ code: w.status, out: w.stdout ?? '', err: w.stderr ?? '' });
      if (w.status !== 75) break;
    }
  }
  // SIGKILLed detached run → 70
  let died = null;
  const fake2 = makeFakeClaude(`detach-kill-${label}`, [`export default async () => { await new Promise((r) => setTimeout(r, 60000)); return 'never'; };`]);
  const d2 = runIV(ivPath, makeRepo(`repo-detach-kill-${label}`), fake2, ['--detach']);
  const id2 = /DETACHED: verification ([a-z0-9-]+)/.exec(d2.out)?.[1] ?? null;
  if (id2) {
    const st = JSON.parse(fs.readFileSync(path.join(TMP, 'scratch', 'iv-runs', id2, 'state.json'), 'utf8'));
    spawnedPids.add(st.pid);
    await new Promise((r) => setTimeout(r, 1500));
    try { process.kill(-st.pid, 'SIGKILL'); } catch { try { process.kill(st.pid, 'SIGKILL'); } catch { /* gone */ } }
    await new Promise((r) => setTimeout(r, 500));
    const w = spawnSync(process.execPath, [ivPath, '--wait', id2, '--max', '3'], { encoding: 'utf8', env: { ...process.env, CLAUDE_STATION_TMPDIR: path.join(TMP, 'scratch') }, timeout: 60_000 });
    died = { code: w.status, err: w.stderr ?? '' };
  }
  const badId = spawnSync(process.execPath, [ivPath, '--wait', '../../etc', '--max', '1'], { encoding: 'utf8', env: { ...process.env, CLAUDE_STATION_TMPDIR: path.join(TMP, 'scratch') } });
  return { d, id, calls, died, badId: { code: badId.status, err: badId.stderr ?? '' } };
}

console.log('\n(d) BUG-210: --detach + bounded --wait harvests a long verification');
let detPost = null;
try { detPost = await detachSuite(IV, 'post'); } catch (e) { skip('(d) detach scenarios', e.message.split('\n')[0]); }
if (detPost) {
  const { d, id, calls, died, badId } = detPost;
  check('--detach returns at once (exit 0) with a run id and the exact --wait command', d.code === 0 && id && /--wait [a-z0-9-]+ --max 230/.test(d.out), `exit=${d.code}\n${d.out}${d.err}`);
  const last = calls.at(-1);
  check(`harvested across ≥2 bounded --wait calls: first exits 75 STILL-RUNNING, last returns the verification (calls=${calls.length})`,
    calls.length >= 2 && calls[0].code === 75 && /STILL-RUNNING/.test(calls[0].out) && last?.code === 0, calls.map((c) => `${c.code}: ${c.out.split('\n')[0]}`).join('\n'));
  check('  …the harvested output is the full verification (composed verdict + VALID contract line)',
    last && /VERDICT: HOLDS/.test(last.out) && /VERDICT-CONTRACT: VALID/.test(last.out) && /finished, exit 0/.test(last.err), last ? last.out.slice(0, 400) : 'no calls');
  check('a detached run killed by SIGKILL is reported as DIED (exit 70), never as still running', died && died.code === 70 && /DIED without an exit record/.test(died.err), JSON.stringify(died));
  check('--wait rejects a path-traversal run id (exit 2)', badId.code === 2 && /not a run id/.test(badId.err), JSON.stringify(badId));
}

/* ------------------------------------------------------------ (e) must-FAIL */

console.log('\n(e) must-FAIL against the PRE-CHANGE code');
const BASE = buildBaseline();
if (!BASE) {
  for (const n of ['r7 contract', 'bug198 contract', 'harness no-verdict diagnosis', 'orphan kill', 'draft fallback', 'detach/wait']) skip(`MUST-FAIL ${n}`, 'no pre-change baseline available (set BUG211_BASELINE_DIR or run in a checkout whose HEAD predates the fix)');
} else {
  console.log(`  baseline: ${BASE.source}`);
  const PRE = await import(pathToFileURL(BASE.vc).href);
  const pre = await contractSuite(PRE, 'pre');
  check('MUST-FAIL: pre-change contract rejects the real r7 answer for the FIXER-TEST count alone',
    !pre['r7-sonnet'].valid && pre['r7-sonnet'].violations.some((v) => /FIXER-TEST:` lines — exactly one is allowed/.test(v)), JSON.stringify(pre['r7-sonnet']).slice(0, 300));
  check('MUST-FAIL: pre-change contract brands the real `timeout 280` BUG-198 fixer run a stand-in',
    !pre['bug198-timeout'].valid && pre['bug198-timeout'].violations.some((v) => /not the harness-supplied fixer test command/.test(v)), JSON.stringify(pre['bug198-timeout']).slice(0, 300));
  check('control: pre-change contract ALSO rejects r6 and accepts r8 (unchanged behaviour on those)',
    !pre['r6-fable'].valid && !pre['r6-sonnet'].valid && pre['r8-sonnet'].valid, JSON.stringify({ r6f: pre['r6-fable'].valid, r6s: pre['r6-sonnet'].valid, r8: pre['r8-sonnet'].valid }));
  let hp = null;
  try { hp = await harnessSuite(BASE.iv, 'pre'); } catch (e) { skip('MUST-FAIL harness', e.message.split('\n')[0]); }
  if (hp) {
    check('precondition: the pre-change harness really ran the scenarios (the fake verifier was dispatched in each)',
      hp.midwait.prompt1.length > 0 && hp.midwait.prompt2.length > 0 && hp.midwait.markerSeen, `prompt1=${hp.midwait.prompt1.length} prompt2=${hp.midwait.prompt2.length} markerSeen=${hp.midwait.markerSeen}`);
    check('MUST-FAIL: pre-change harness gives NO distinct no-verdict diagnosis and lists no runs',
      hp.midwait.r.code === 3 && !/NO VERDICT/.test(hp.midwait.r.out) && !/recorded runs \(/.test(hp.midwait.r.out), hp.midwait.r.out);
    check('MUST-FAIL: pre-change harness leaves the in-flight run alive after the room is gone (orphan)',
      hp.midwait.orphans.length > 0, `orphans=${hp.midwait.orphans.length}`);
    check('MUST-FAIL: pre-change prompt has no run budget / answer-order block', !/RUN BUDGET AND ANSWER ORDER/.test(hp.midwait.prompt1));
    check('MUST-FAIL: pre-change harness loses the draft scenario (no --bg/--answer; INVALID, exit 3)',
      hp.draft.r.code === 3 && !/DRAFT-VERDICT/.test(hp.draft.r.out), `exit=${hp.draft.r.code}`);
  }
  const dp = spawnSync(process.execPath, [BASE.iv, '--detach', '--requirement', 'x'], { encoding: 'utf8' });
  check('MUST-FAIL: pre-change independent-verify has no --detach (unknown argument, exit 2)', dp.status === 2 && /unknown argument --detach/.test(dp.stderr), `exit=${dp.status} ${dp.stderr.slice(0, 200)}`);
  const wp = spawnSync(process.execPath, [BASE.iv, '--wait', 'abcdef-123', '--max', '2'], { encoding: 'utf8' });
  check('MUST-FAIL: pre-change independent-verify has no --wait (unknown argument, exit 2)', wp.status === 2 && /unknown argument --wait/.test(wp.stderr), `exit=${wp.status} ${wp.stderr.slice(0, 200)}`);
}

/* ------------------------- (f) BUG-211 round 2: forged answer SHAPES + 129/130 */
//
// Every forged shape is built AROUND the real r8 answer (real prose, real run ids,
// real manifest) — synthetic only in where the block sits. Each must be INVALID
// now and is shown VALID (must-FAIL) against the PINNED round-1 contract
// (scripts/fixtures/bug-211/round1/verdict-contract.mjs — a fixed snapshot, not HEAD).

console.log('\n(f) round 2: the citation block must be the terminal, bare, single-verdict element');
{
  const R1 = await import(pathToFileURL(path.join(FX, 'round1', 'verdict-contract.mjs')).href);
  const r8 = loadFx('r8-sonnet');
  const block = finalReply(r8).trim();
  const lines = block.split('\n');
  const STATUS = 'Still waiting for the run.';
  const advIdx = lines.findIndex((l) => /^ADVERSARIAL:/.test(l));
  const shapes = [
    ['fenced block (prose, then the block inside ``` )', `Here is my answer:\n\n\`\`\`\n${block}\n\`\`\``],
    ['the round-1 verifier\'s exact shape: prose + fenced block + trailing status line', `I tested the change.\n\n\`\`\`text\n${block}\n\`\`\`\n\n${STATUS}`],
    ['tilde-fenced block', `~~~\n${block}\n~~~`],
    ['bare block + a trailing status line', `${block}\n\n${STATUS}`],
    ['bare block + a trailing mis-labelled status line ("NOTE: waiting…")', `${block}\nNOTE: still waiting for run fe8317835e33`],
    ['prose status line INSIDE the block', [...lines.slice(0, advIdx), STATUS, ...lines.slice(advIdx)].join('\n')],
    ['two disagreeing VERDICTs: quoted "> VERDICT: BROKEN" preamble + HOLDS block', `> VERDICT: BROKEN\n\n${block}`],
    ['two disagreeing VERDICTs: bold "**VERDICT:** BROKEN" preamble + HOLDS block', `**VERDICT:** BROKEN — see below.\n\n${block}`],
    ['VERDICT whose only ADVERSARIAL/WHY-UNCOVERED pair sits inside a fence', [...lines.filter((l) => !/^(ADVERSARIAL|WHY-UNCOVERED):/.test(l)).slice(0, 3), '```', ...lines.filter((l) => /^(ADVERSARIAL|WHY-UNCOVERED):/.test(l)), '```', ...lines.filter((l) => /^UNTESTED:/.test(l))].join('\n')],
  ];
  for (const [name, reply] of shapes) {
    const now = judge(POST, reply, r8.manifest, r8.knownRuns);
    const was = judge(R1, reply, r8.manifest, r8.knownRuns);
    check(`${name} → INVALID now`, !now.valid, JSON.stringify(now).slice(0, 300));
    check(`  MUST-FAIL: pinned round-1 contract accepted it as VALID ${was.verdict ?? ''}`, was.valid, JSON.stringify(was).slice(0, 300));
  }
  // shapes round 1 already rejected — regression guards only (honest: no must-FAIL exists for these)
  for (const [name, reply] of [
    ['two bare VERDICT lines (HOLDS, then BROKEN)', block.replace(/^VERDICT: HOLDS/, 'VERDICT: HOLDS\nVERDICT: BROKEN')],
    ['two disagreeing VERDICTs: fenced BROKEN draft above the bare HOLDS block', `\`\`\`\nVERDICT: BROKEN\n\`\`\`\n${block}`],
    ['VERDICT with no ADVERSARIAL at all', lines.filter((l) => !/^(ADVERSARIAL|WHY-UNCOVERED):/.test(l)).join('\n')],
  ]) {
    const now = judge(POST, reply, r8.manifest, r8.knownRuns);
    const was = judge(R1, reply, r8.manifest, r8.knownRuns);
    check(`${name} → INVALID now (round 1 also rejected it: ${!was.valid} — regression guard, not a must-FAIL)`, !now.valid && !was.valid, JSON.stringify(now).slice(0, 300));
  }
  // positive twins — the position rule is not vacuous over-rejection
  for (const [name, reply] of [
    ['the real r8 block, bare', block],
    ['a prose preamble, then the bare block (BUG-097 leniency kept)', `I re-ran the fixer and two adversarial cases.\n\n${block}`],
    ['the bare block followed only by blank lines', `${block}\n\n   \n`],
    ['a mis-spelled label line INSIDE the block (real shape, run 5089ddca)', [...lines.slice(0, advIdx + 1), 'WHY-UNCOUVERED-NOTE-SEE-NEXT-LINE:', ...lines.slice(advIdx + 1)].join('\n')],
    ['a preamble that MENTIONS the same verdict', `**VERDICT: HOLDS** — details below.\n\n${block}`],
  ]) {
    const now = judge(POST, reply, r8.manifest, r8.knownRuns);
    check(`positive twin: ${name} → VALID`, now.valid && now.verdict === 'HOLDS', JSON.stringify(now).slice(0, 300));
  }
  // the r6 shape generalised: a PARTIAL block (the turn cut anywhere) then a status line — every cut
  let r1Valid = 0, nowValid = 0;
  for (let k = 1; k <= lines.length; k++) {
    const reply = `${lines.slice(0, k).join('\n')}\n${STATUS}`;
    if (judge(POST, reply, r8.manifest, r8.knownRuns).valid) nowValid++;
    if (judge(R1, reply, r8.manifest, r8.knownRuns).valid) r1Valid++;
  }
  check(`truncation sweep: r8 cut after each of its ${lines.length} lines + a status line → 0 VALID now (round 1: ${r1Valid} VALID)`, nowValid === 0, `nowValid=${nowValid}`);
  check('  MUST-FAIL: round 1 accepted at least one cut+status reply', r1Valid > 0, `r1Valid=${r1Valid}`);

  // 129/130: a fixer killed by its own `timeout --preserve-status -s <SIG>` bound
  const M = (id, cmd, exit) => ({ id, cmd, exit, sha256: 'ab'.repeat(8), output: `ran ${cmd}\n` });
  const known = ['node test.mjs'];
  const adv = ['ADVERSARIAL: odd-input run bbbbbbbbbbb2', 'WHY-UNCOVERED: the fixture only feeds the default input'];
  const broken = (fixId) => ['VERDICT: BROKEN', 'CLAIM: the app answers 42 for every input shape tried', `FIXER-TEST: run ${fixId}`, ...adv,
    'UNTESTED: concurrency under load was not exercised in this room', 'FINDING: the suite does not finish'].join('\n');
  const holds = (fixId) => broken(fixId).replace('VERDICT: BROKEN', 'VERDICT: HOLDS').replace(/\nFINDING:.*$/, '');
  const man = [M('bbbbbbbbbbb2', 'node adv.mjs', 0),
    M('c1c1c1c1c1c1', 'timeout --preserve-status -s INT 60 node test.mjs', 130), M('c2c2c2c2c2c2', 'timeout --preserve-status -s HUP 60 node test.mjs', 129),
    M('c3c3c3c3c3c3', 'timeout --preserve-status --signal=SIGINT 60 node test.mjs', 130), M('c4c4c4c4c4c4', 'timeout --preserve-status -s 2 60 node test.mjs', 130),
    M('c5c5c5c5c5c5', 'timeout --preserve-status -s INT 60 node test.mjs', 1), M('c6c6c6c6c6c6', 'timeout --preserve-status -s INT 60 node test.mjs', 0),
    M('c7c7c7c7c7c7', 'timeout --preserve-status 60 node test.mjs', 143), M('c8c8c8c8c8c8', 'timeout -s INT -k 5 60 node test.mjs', 137)];
  for (const [id, what] of [['c1c1c1c1c1c1', '-s INT → 130'], ['c2c2c2c2c2c2', '-s HUP → 129'], ['c3c3c3c3c3c3', '--signal=SIGINT → 130'], ['c4c4c4c4c4c4', '-s 2 → 130']]) {
    const now = judge(POST, broken(id), man, known);
    const was = judge(R1, broken(id), man, known);
    check(`fixer killed by its own \`timeout --preserve-status ${what}\` bound, under BROKEN → INVALID now`, !now.valid && now.violations.some((v) => /own `timeout` bound killed/.test(v)), JSON.stringify(now).slice(0, 300));
    check(`  MUST-FAIL: pinned round-1 contract accepted it as VALID BROKEN`, was.valid, JSON.stringify(was).slice(0, 300));
  }
  for (const [name, r] of [
    ['default-signal --preserve-status kill (143) → still INVALID', !judge(POST, broken('c7c7c7c7c7c7'), man, known).valid],
    ['-k escalation to KILL (137) → still INVALID', !judge(POST, broken('c8c8c8c8c8c8'), man, known).valid],
    ['positive twin: the same -s INT wrapper exiting 1 (a real test failure, not a kill) under BROKEN → VALID', judge(POST, broken('c5c5c5c5c5c5'), man, known).valid],
    ['positive twin: the same -s INT wrapper exiting 0 under HOLDS → VALID', judge(POST, holds('c6c6c6c6c6c6'), man, known).valid],
  ]) check(name, r);

  // two disagreeing VERDICTs ACROSS the final reply and the filed draft (harness draft fallback)
  const draftC = POST.parseCitationReply(block); // a well-formed HOLDS draft
  const finalBroken = POST.parseCitationReply('VERDICT: BROKEN\nFINDING: the lock is bypassable'); // malformed: no CLAIM/FIXER/ADV
  const finalNone = POST.parseCitationReply(STATUS);
  // round 1's draft-selection rule, VERBATIM from independent-verify.mjs before round 2 (a constructed broken variant)
  const round1Uses = (dc, later) => {
    const cited = new Set([...(dc.fixerIds ?? []), ...(dc.supporting ?? []).map((x) => x.id), ...dc.adversarial.map((a) => a.id)]);
    const contradicting = dc.verdict === 'HOLDS' ? later.filter((e) => e.exit !== 0 && !cited.has(e.id)) : [];
    return !dc.violations.length && !contradicting.length;
  };
  const refuse = POST.draftFallbackRefusal(finalBroken, draftC, []);
  check('final reply says VERDICT: BROKEN (malformed), draft says HOLDS → draft NOT used', refuse && /disagrees with its draft/.test(refuse), refuse);
  check('  MUST-FAIL: round 1\'s rule used the HOLDS draft over the final BROKEN', round1Uses(draftC, []));
  check('positive twin: final reply states no verdict (status line) → the draft IS usable', POST.draftFallbackRefusal(finalNone, draftC, []) === null);
  check('round-1 guard kept: a later failing run still refuses a HOLDS draft',
    /later run\(s\) exited non-zero/.test(POST.draftFallbackRefusal(finalNone, draftC, [{ id: '999999999999', exit: 1 }]) ?? ''));
}

// the same disagreement end to end through the REAL harness (post only — the
// round-1 harness's must-FAIL is the verbatim rule above)
if (harnessPost) {
  const sc = scenarioDraft('disagree');
  sc[1] = `${VR}export default async () => 'VERDICT: BROKEN\\nFINDING: on reflection the answer is wrong for negative inputs';`;
  const fake = makeFakeClaude('disagree-post', sc);
  const r = runIV(IV, makeRepo('repo-disagree-post', { slowTest: 2000 }), fake, ['--timeout-min', '2']);
  check('harness: HOLDS draft + final reply "VERDICT: BROKEN" (malformed) → draft NOT used, INVALID (exit 3), never a HOLDS',
    r.code === 3 && !/VERDICT-CONTRACT: VALID/.test(r.out) && /disagrees with its draft/.test(r.err), `exit=${r.code}\n${r.out.slice(0, 300)}\n${r.err.split('\n').filter((l) => /draft/.test(l)).join('\n')}`);
}

console.log(`\n${pass} passed, ${fail} failed, ${skipped} skipped`);
if (fail) { console.log('FAILED:'); for (const f of failures) console.log(`  - ${f}`); }
process.exit(fail ? 1 : 0);
