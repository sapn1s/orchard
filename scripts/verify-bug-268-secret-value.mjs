#!/usr/bin/env node
// BUG-268 round-2 — the `secret assignment` VALUE must be a literal, not code.
//
// A real user ran the host gate on a Next.js app (the uploader app, 103 staged files) and
// got ~20 false positives, every one a `secret assignment` on ordinary code
// (`password: formData.password`, `hasPassword: !!img.imagePassword`,
// `const apiKey = req.headers.get('x-api-key')`, `-H "x-api-key: YOUR_API_KEY"`,
// `printf 'API_KEY=%s\n…'`). This suite proves the fix clears every one, keeps the
// real literals (incl. short + single-case ones, and config/.env/YAML/JSON forms),
// and is a NEW catch: a synthesized PRE-FIX detector (git show HEAD:…) still floods
// on the FP fixture, so each must-not-fire assertion reddens before the fix.
//
// Git-free by construction: it drives scanSecrets/scanLine directly with the file
// context the gate threads (opts.path / opts.codeContext), so it runs anywhere. The
// end-to-end proof through the real gate binary is the real uploader-app reproduction
// recorded in the ticket (staged 20→0, changed→0). Fixtures are SYNTHETIC but mirror
// real uploader-app lines; secret bodies are split so this file stays gate-clean.
import './lib/example-private-names.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ORCHARD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LT = path.join(ORCHARD, 'scripts', 'lib', 'leak-tokens.mjs');
const { scanSecrets } = await import(LT);

let pass = 0, fail = 0; const bad = [];
function ok(name, cond) { if (cond) pass++; else { fail++; bad.push(name); } console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}`); }

// secret assignment present on a line, for a given file context.
const asg = (hits) => hits.some((h) => h.token === 'secret assignment');
const caughtCode = (line) => asg(scanSecrets(line, { codeContext: true }));
const caughtCfg = (line) => asg(scanSecrets(line, { codeContext: false }));
const caughtPath = (line, p) => asg(scanSecrets(line, { path: p }));

// ── The 20 real uploader-app false-positive lines (all from .js/.jsx = CODE files) ──
const FP_CODE = [
  'hasPassword: !!img.imagePassword,',
  'hasPassword: !!image.imagePassword,',
  'image.imagePassword = hashedPassword;',
  'imagePassword: Boolean(imagePassword)',
  "const apiKey = req.headers.get('x-api-key');",
  "const apiKey = req.headers.get('x-api-key');",
  'password: formData.password,',
  'password: formData.password',
  'password: imagePasswordInput,',
  'const storedPassword = getPasswordSession();',
  'const fetchApiKey = useCallback(async () => {',
  'const hasPassword = image.hasPassword === true;',
  'const imgHasPassword = img.hasPassword === true;',
  'const hasPassword = image.hasPassword === true;',
  '  -H "x-api-key: YOUR_API_KEY" \\',
  'hasPassword: !!image.imagePassword,',
  '  [ "\\$' + 'PROJECT' + '_NAME_B' + '_API_KEY" = "\\$SAVED_KEY" ] || SAVE_CONFIG=1',
  "      printf 'API_KEY=%s\\\\nBASE_URL=%s\\\\n' \"\\$1\" \"\\$2\"",
  '"x-api-key": apiKey,',
  "const apiKey = request.headers.get('x-api-key');",
];

console.log('A. Every uploader-app false positive is CLEARED (code context):');
FP_CODE.forEach((l, i) => ok(`FP[${i}] not caught: ${l.trim().slice(0, 48)}`, !caughtCode(l)));

console.log('\nB. MUST CATCH — real literals assigned to high-signal keys stay caught:');
// bodies split so this suite is gate-clean; reassembled at runtime.
const K = {
  mixed: 'Ax9Kd' + '82bQm' + '10ZzP' + 'pLw',       // 2-class + digits, bare-safe
  shortD: 'aB3x9' + 'Kf',                             // short (7) but digit+letter
  pass: 'hunter' + '2Pass' + 'Word9',                 // mixed+digit
  phrase: 'corre' + 'cthor' + 'sebat' + 'tery',       // 19-char single-case passphrase
  ghp: 'ghp' + '_0123456789abcdefABCDEF0123456789abcd',
};
// Quoted literal in a code file (the normal way a real secret is hard-coded in JS/TS):
ok('code .js: quoted api_key literal caught', caughtPath(`const key = { api_key: "${K.mixed}" }`, 'app/x.js'));
ok('code .ts: quoted password literal caught', caughtPath(`const p: string = "${K.pass}";  // password: "${K.pass}"`, 'src/a.ts'));
ok('code .js: quoted single-case passphrase caught', caughtPath(`password: "${K.phrase}"`, 'app/b.js'));
ok('code .js: short-but-real quoted secret (digit+letter) caught', caughtPath(`secret: "${K.shortD}"`, 'app/c.js'));
ok('code .js: provider token via quoted key still caught', scanSecrets(`"api_key": "${K.ghp}"`, { path: 'app/d.js' }).some((h) => /github token/.test(h.token)));
// Bare literal with digits in a CODE file is still a literal (the feat-130 recall case):
ok('code .js: bare digit-bearing value caught', caughtPath(`api_key: ${K.mixed}`, 'app/e.js'));
// CONFIG / .env / YAML / JSON — an unquoted bare value IS a literal there:
ok('.env: ALLCAPS dotenv secret caught', caughtPath(`API_KEY=${K.mixed}`, 'config/.env'));
ok('.env: quoted value caught', caughtPath(`PASSWORD="${K.pass}"`, '.env'));
ok('YAML: bare mixed-case literal (no digit) caught', caughtPath('password: MyPassword', 'config/app.yaml'));
ok('YAML: bare single-case passphrase caught', caughtPath(`api_key: ${K.phrase}`, 'k8s/secrets.yml'));
ok('JSON: quoted secret caught', caughtPath(`"client_secret": "${K.pass}"`, 'config/creds.json'));
ok('.env quoted single-case passphrase caught', caughtPath(`SECRET="${K.phrase}"`, 'deploy/.env.production'));

console.log('\nC. Context matters — the SAME bare no-digit identifier: literal in config, reference in code:');
ok('YAML bare MyPassword: CAUGHT (literal)', caughtCfg('password: MyPassword'));
ok('.js  bare MyPassword: NOT caught (variable reference)', !caughtCode('password: MyPassword'));
ok('.js  bare hashedPassword: NOT caught (reference)', !caughtCode('password: hashedPassword'));

console.log('\nC2. Independent-verify r2 regressions — config/shell literals must STAY caught:');
// A bare `KEY=val` in a SHELL script is a LITERAL (a reference needs `$`): shell files
// are config-context, not code (IV r2 finding 1).
// secret bodies split so this .mjs source stays gate-clean (self-immunity).
ok('shell .sh: export DB_PASSWORD=<literal> caught', caughtPath('export DB_PASSWORD=' + 'MySuper' + 'Secret' + 'Pass', 'bin/setup.sh'));
ok('shell .bash: API_KEY=<literal> caught', caughtPath('API_KEY=' + 'hunters' + 'wordfish' + '99', 'install.bash'));
// A config/.env/YAML literal may contain a dot or lead with an operator — the member/
// operator/printf veto is CODE-only (IV r2 findings 2–3).
ok('.env: dotted literal caught', caughtPath('SMTP_PASSWORD=' + 'Abc.def' + '9xyQ', 'config/.env'));
ok('YAML: dotted literal caught', caughtPath('password: ' + 'Pass.word' + '99Q', 'k8s/app.yaml'));
ok('.env: operator-led literal caught', caughtPath('ADMIN_PASSWORD=' + '!Kx9v' + 'Q2pLm', 'deploy/.env.production'));
// …while in a CODE file a member expression (even with a digit, which clears the opaque
// floor) is still a reference → NOT caught.
ok('.js: member-with-digit (config.key2) NOT caught (code reference)', !caughtPath('api_key: config.key2', 'app/x.js'));
ok('.js: dotted member (a.b9Xc) NOT caught (code reference)', !caughtPath('password: req.body9Xy', 'app/y.js'));

console.log('\nD. MUST-FAIL discriminator — the PRE-FIX detector (HEAD) floods on the FP fixture:');
let preFixCaught;
try {
  const headSrc = execFileSync('git', ['show', 'HEAD:scripts/lib/leak-tokens.mjs'], { cwd: ORCHARD, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const tmp = path.join(os.tmpdir(), `bug268-oldlt-${process.pid}.mjs`);
  fs.writeFileSync(tmp, headSrc.replace("'./private-names.mjs'", JSON.stringify(new URL('./lib/private-names.mjs', import.meta.url).href)));
  try {
    const old = await import(path.resolve(tmp));
    // Pre-fix scanSecrets takes only (line) — no context — and uses the weak value test.
    preFixCaught = FP_CODE.filter((l) => old.scanSecrets(l).some((h) => h.token === 'secret assignment'));
  } finally { fs.rmSync(tmp, { force: true }); }
} catch (e) {
  preFixCaught = null;
  console.log(`  (could not load HEAD detector: ${e.message})`);
}
if (preFixCaught === null || preFixCaught.length < 15) {
  // The must-FAIL needs the PRE-FIX detector at HEAD. In a git-less clean-room export
  // (BUG-203) `git show HEAD:…` is unavailable, and once this fix is COMMITTED HEAD is
  // the post-fix detector (no flood) — both are expected there, so this DEGRADES to a
  // SKIP rather than a false failure. The discriminator is executed and recorded in the
  // host/confined runs (where HEAD is pre-fix: 20/20 flooded). Section A still proves
  // the FPs are cleared against a non-trivial fixture, independent of this.
  console.log(`  SKIP  PRE-FIX discriminator (HEAD pre-fix detector unavailable here — ${preFixCaught === null ? 'no git in room' : `only ${preFixCaught.length} flooded, HEAD already fixed?`})`);
} else {
  // Pre-fix, the vast majority of the FP lines were FALSE-POSITIVES (caught). Prove
  // the suite discriminates: at least 15 of the 20 reddened before the fix.
  ok(`PRE-FIX floods on FP fixture: ${preFixCaught.length}/${FP_CODE.length} wrongly caught (≥15 required)`, preFixCaught.length >= 15);
  // And POST-FIX none of those are caught (the clean direction).
  ok('POST-FIX: none of the pre-fix FPs are caught', preFixCaught.every((l) => !caughtCode(l)));
}

console.log(`\nBUG-268 secret-value verify: ${pass} passed, ${fail} failed.`);
if (fail) { console.log('FAILED:', bad.join(' | ')); process.exit(1); }
