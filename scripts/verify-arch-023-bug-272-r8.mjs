#!/usr/bin/env node
/**
 * ARCH-023 + BUG-272 r8 — the §N adjudication's two structural fixes, attacked with the full
 * adversarial input class (newline, CR, NUL-in-error, ESC, unicode line separators, bidi controls,
 * CJK/astral, nested dirs, the same basename in different dirs).
 *
 *   npm run confined -- -- node scripts/verify-arch-023-bug-272-r8.mjs     (scratch git: run confined)
 *
 * ARCH-023 — "a path-name hit is judged by the waivers for ITS FULL repo-relative path": the
 * pushed-tree walk builds every entry's full path once; the bare entry NAME is scanned and the
 * FULL path is the waiver key and the printed location (IV run daf918b6: a dir under `in:docs/**`
 * was refused; a root-scoped waiver waived the same basename in another dir).
 *
 * BUG-272 — "every --summary exit is ≤ the host cap": one console call is one output line;
 * control characters in an interpolated value are escaped (refusal-format.mjs escapeControls)
 * BEFORE the line is measured (IV run 87f3a8aa: a staged path with ~40 newlines made the
 * cannot-read-blob ABORT 106 lines / 16 KB).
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
const REFUSAL_CAP = 4000; // = refusal-format.mjs REFUSAL_CAP (kept local so the must-FAIL run can load the pre-r8 formatter)
const escapeControls = (c) => ({ "\n": "\\n", "\r": "\\r" }[c] ?? (c.charCodeAt(0) < 0x100 ? `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}` : `\\u{${c.charCodeAt(0).toString(16)}}`));

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GATE = process.env.R8_GATE || path.join(HERE, 'leak-gate.mjs');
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
const brief = (r) => `exit ${r.code}; ${(`${r.out}\n${r.err}`).split('\n').filter((l) => /LEAK GATE: (FAIL|PASS|ABORT)|PATH |rejected|->/.test(l)).slice(0, 4).join(' | ').slice(0, 500)}`;

function repo(name) {
  const dir = mkdtempScratch(`r8-${name}-`); dirs.push(dir);
  const remote = mkdtempScratch(`r8-${name}-remote-`); dirs.push(remote);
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
const combined = (r) => `${r.stdout ?? ''}${r.stdout && r.stderr ? '\n' : ''}${r.stderr ?? ''}`.trim();
function gateRun(dir, args, input) {
  const r = spawnSync(process.execPath, [GATE, ...args], { cwd: dir, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, text: combined(r), stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
// Any raw control character (bar the newline between lines) or Unicode line separator in output.
const RAW_CTRL = new RegExp('[\\u0000-\\u0009\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]');
const waiverPush = (allow, files) => {
  const r = repo('waive');
  w(r.dir, '.leakgate-allow', `${allow.join('\n')}\n`);
  for (const [rel, body] of files) w(r.dir, rel, body);
  commitAll(r.dir, 'change');
  return { ...r, p: send(r.dir, 'origin', 'main') };
};

{
  const probe = mkdtempScratch('r8-probe-'); dirs.push(probe);
  const ok = run(probe, ['init', '-q']).code === 0 && run(probe, ['-c', `user.email=${NOREPLY}`, '-c', 'user.name=p', 'commit', '-q', '--allow-empty', '-m', 'p']).code === 0;
  if (!ok) {
    console.log('SKIP-ENV  scratch git writes are refused here — run: npm run confined -- -- node scripts/verify-arch-023-bug-272-r8.mjs');
    cleanup();
    process.exit(2);
  }
}

try {
  const kinds = scanLine(`x${PROJ}x`).map((h) => tokenKindOf(h.token));
  check('P0 precondition: the needle is a PROJECT-kind token in the live list (else this suite is vacuous)', kinds.includes('project'), kinds.join(','));
  const LABEL = scanLine(`x${PROJ}x`).find((h) => tokenKindOf(h.token) === "project")?.token;
  // The waiver names the LABEL and a glob, never the token itself (the allowlist file is scanned too).
  const PQ = PROJ.replace("i", "?");
  const WAIVE = (glob) => `token:${LABEL}${glob ? ` in:${glob}` : ""} because: fixture project name in docs`;

  console.log('\n── C1 ARCH-023: path-name hits are judged by FULL path (over-block side)');
  {
    const a = waiverPush([WAIVE('docs/**')], [[`docs/${PROJ}-notes/readme.md`, 'clean\n']]);
    check('C1a a DIR name holding the token under an in:docs/** waiver passes (IV daf918b6 over-block)', a.p.code === 0, brief(a.p));
    const b = waiverPush([WAIVE('docs/**')], [[`docs/a/b/c/${PROJ}/d/e.txt`, 'clean\n']]);
    check('C1b a NESTED dir (depth 5) under in:docs/** passes', b.p.code === 0, brief(b.p));
    const c = waiverPush([WAIVE(`docs/${PQ}.md`)], [[`docs/${PROJ}.md`, 'clean\n']]);
    check('C1c an exact in:<full path> waiver waives that file name', c.p.code === 0, brief(c.p));
    const d = waiverPush([WAIVE('docs/**')], [[`docs/漢字-${PROJ}-😀/ü.md`, 'clean\n']]);
    check('C1d a CJK/astral dir name with the token under in:docs/** passes', d.p.code === 0, brief(d.p));
  }

  console.log('\n── C2 ARCH-023: the same basename elsewhere is NOT waived (fail-open side)');
  {
    const a = waiverPush([WAIVE(`${PQ}.md`)], [[`${PROJ}.md`, 'clean\n'], [`other/${PROJ}.md`, 'clean\n']]);
    check('C2a a root-scoped in:<name> waiver does NOT waive other/<same name> (IV daf918b6 fail-open)', a.p.code !== 0 && `${a.p.out}\n${a.p.err}`.includes(`PATH other/${PROJ}.md`), brief(a.p));
    check('C2a2 …and the waived root file itself is not listed as a hit', !`${a.p.out}\n${a.p.err}`.split('\n').some((l) => l.includes(`PATH ${PROJ}.md:`)), brief(a.p));
    const b = waiverPush([WAIVE('docs/**')], [[`docs/${PROJ}/x.md`, 'clean\n'], [`src/${PROJ}/x.md`, 'clean\n']]);
    check('C2b in:docs/** does not waive the same DIR name under src/', b.p.code !== 0 && `${b.p.out}\n${b.p.err}`.includes(`PATH src/${PROJ}`), brief(b.p));
    const c = waiverPush([WAIVE('a/b/**')], [[`a/x/${PROJ}/f.md`, 'clean\n']]);
    check('C2c in:a/b/** does not waive a/x/<token>/ (nested sibling)', c.p.code !== 0, brief(c.p));
    const d = waiverPush([WAIVE("")], [[`deep/er/${PROJ}.md`, 'clean\n']]);
    check('C2d control: an un-scoped project waiver (no in:) still waives every path', d.p.code === 0, brief(d.p));
    const e = waiverPush([], [[`docs/${PROJ}/x.md`, 'clean\n']]);
    check('C2e control: no waiver → refused, location printed as the FULL path', e.p.code !== 0 && `${e.p.out}\n${e.p.err}`.includes(`PATH docs/${PROJ}:`), brief(e.p));
  }

  console.log('\n── C3 ARCH-023: control characters in pushed path names');
  for (const [label, ch] of [['newline', '\n'], ['CR', '\r'], ['ESC', '\x1b'], ['U+2028', '\u2028'], ['bidi RLO', '\u202e']]) {
    const r = waiverPush([], [[`d${ch}x/${PROJ}${ch}y.md`, 'clean\n']]);
    const out = `${r.p.out}\n${r.p.err}`;
    const gateLines = out.split('\n').filter((l) => l.includes('PATH '));
    check(`C3 ${label} in a dir+file name with the token: refused, location escaped onto ONE line, no raw control char`,
      r.p.code !== 0 && gateLines.length >= 1 && gateLines.every((l) => l.includes(escapeControls(ch))) && !gateLines.some((l) => RAW_CTRL.test(l)),
      gateLines.map((l) => JSON.stringify(l)).join(' | ') || brief(r.p));
    const wv = waiverPush([WAIVE('d*/**')], [[`d${ch}x/${PROJ}${ch}y.md`, 'clean\n']]);
    // `*`/`**` never span a newline ('.' does not match \n): a waiver can never cover a path that
    // carries one — that is the fail-closed direction, and the refusal says so plainly.
    if (ch === '\n' || ch === '\r' || ch === '\u2028') check(`C3w ${label}: a glob waiver does not stretch across the line break (fail-closed)`, wv.p.code !== 0, brief(wv.p));
    else check(`C3w ${label}: a glob waiver covering the full path waives it`, wv.p.code === 0, brief(wv.p));
  }

  console.log('\n── C4 ARCH-023 r8b: crafted tree entries git fsck rejects are refused, never waived (IV 5b292939)');
  for (const bad of ['docs/evil', '..', '.', '.git', '.GIT']) {
    const r = repo('crafted');
    w(r.dir, '.leakgate-allow', `${WAIVE('docs/**')}\n`);
    commitAll(r.dir, 'allow');
    const blob = run(r.dir, ['hash-object', '-w', '--stdin'], { input: 'clean\n' }).out;
    const sub = run(r.dir, ['mktree'], { input: `100644 blob ${blob}\t${PROJ}.md\n` }).out;
    const allow = gitf(r.dir, 'rev-parse', 'HEAD:.leakgate-allow');
    const ent = (mode, name, sha) => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(sha, 'hex')]);
    const docs = run(r.dir, ['hash-object', '-t', 'tree', '-w', '--literally', '--stdin'], { input: ent('40000', bad, sub) }).out;
    const root = run(r.dir, ['hash-object', '-t', 'tree', '-w', '--literally', '--stdin'], { input: Buffer.concat([ent('100644', '.leakgate-allow', allow), ent('40000', 'docs', docs)]) }).out;
    const head = gitf(r.dir, 'rev-parse', 'HEAD');
    const c = run(r.dir, ['commit-tree', root, '-p', head, '-m', 'crafted']).out;
    const g = gateRun(r.dir, ['--summary', '--push-range', '--push-remote=origin'], `refs/heads/main ${c} refs/heads/main ${gitf(r.dir, 'rev-parse', 'origin/main')}\n`);
    check(`C4 crafted entry ${JSON.stringify(bad)} under docs/ (waived in:docs/**): REFUSED as a malformed name`, g.code === 1 && /malformed tree entry name/.test(g.text), `exit ${g.code}; ${g.text.split('\n').filter((l) => /PATH|FAIL|PASS|ABORT/.test(l)).slice(0, 3).join(' | ')}`);
  }

  {
    // r8c (IV f3951c84): one tree at docs/ (canonical 40000) and at src/ under mode 40755
    const r = repo('modealias');
    w(r.dir, '.leakgate-allow', `${WAIVE('docs/**')}\n`);
    commitAll(r.dir, 'allow');
    const blob = run(r.dir, ['hash-object', '-w', '--stdin'], { input: 'clean\n' }).out;
    const sub = run(r.dir, ['mktree'], { input: `100644 blob ${blob}\t${PROJ}.md\n` }).out;
    const allow = gitf(r.dir, 'rev-parse', 'HEAD:.leakgate-allow');
    const ent = (mode, name, sha) => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(sha, 'hex')]);
    const root = run(r.dir, ['hash-object', '-t', 'tree', '-w', '--literally', '--stdin'], { input: Buffer.concat([ent('100644', '.leakgate-allow', allow), ent('40000', 'docs', sub), ent('40755', 'src', sub)]) }).out;
    const c = run(r.dir, ['commit-tree', root, '-p', gitf(r.dir, 'rev-parse', 'HEAD'), '-m', 'alias']).out;
    const g = gateRun(r.dir, ['--summary', '--push-range', '--push-remote=origin'], `refs/heads/main ${c} refs/heads/main ${gitf(r.dir, 'rev-parse', 'origin/main')}\n`);
    check('C4m a tree aliased at src/ under non-canonical mode 40755 (docs/** waived): REFUSED as malformed', g.code === 1 && /PATH src: \[malformed tree entry name/.test(g.text), `exit ${g.code}; ${g.text.split('\n').filter((l) => /PATH|FAIL|PASS/.test(l)).slice(0, 3).join(' | ')}`);
  }
  {
    const r = repo('alm');
    const p = 'n؜x‍y\u{e0001}.js';
    run(r.dir, ['update-index', '--add', '--info-only', '--cacheinfo', `100644,${'1'.repeat(40)},${p}`]);
    const g = gateRun(r.dir, ['--summary', '--staged']);
    check('D1u U+061C / ZWJ / astral tag char in a staged path: ABORT escaped (no raw Cf char)', g.code === 2 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(g.text.replace(/\n/g, '')) && g.text.includes('\\u{61c}'), JSON.stringify(g.text.slice(0, 200)));
  }

  console.log('\n── D0 BUG-272 r8b: exits that are not console calls (IV 522cc244)');
  {
    const r = repo('bigindex');
    const lines = Array.from({ length: 5000 }, (_, i) => `100644 ${'1'.repeat(40)} 0\t${'p'.repeat(230)}/${i}.txt`).join('\n');
    const ui = run(r.dir, ['update-index', '--index-info'], { input: `${lines}\n` });
    const g = gateRun(r.dir, ['--summary', `--commit-msg=${path.join(r.dir, 'README.md')}`]);
    check('D0a >1 MB of index path names under --summary --commit-msg: no Node dump, output ≤ cap', ui.code === 0 && !/not a directory/.test(g.text) && g.text.length <= REFUSAL_CAP && !/at .*\(node:|ENOBUFS/.test(g.text), `exit ${g.code}; ${g.text.length} chars; ${g.text.slice(0, 160)}`);
    const r2 = repo('badallow');
    run(r2.dir, ['update-index', '--add', '--info-only', '--cacheinfo', `100644,${'2'.repeat(40)},.leakgate-allow`]);
    const h = gateRun(r2.dir, ['--summary', '--staged']);
    check('D0b index .leakgate-allow whose object is missing: one bounded ABORT, exit 2, no stack dump', h.code === 2 && h.text.length <= REFUSAL_CAP && /ABORT/.test(h.text) && !/\n\s+at /.test(h.text), `exit ${h.code}; ${h.text.length} chars; ${h.text.slice(0, 200)}`);
  }

  console.log('\n── D1 BUG-272: every --summary error exit is ≤ the cap and one line per message');
  {
    const bounded = (r) => r.text.length <= REFUSAL_CAP && !RAW_CTRL.test(r.text) && r.text.split('\n').length <= 12;
    for (const [label, ch] of [['newline', '\n'], ['CR', '\r'], ['ESC', '\x1b'], ['U+2028', '\u2028'], ['CRLF', '\r\n']]) {
      const r = repo('abort');
      const p = `x${ch.repeat(1)}`.repeat(40) + `${'é漢😀'.repeat(50)}.js`;
      const add = run(r.dir, ['update-index', '--add', '--info-only', '--cacheinfo', `100644,${'1'.repeat(40)},${p}`]);
      if (add.code !== 0) { check(`D1 ${label}: fixture staged`, false, add.err); continue; }
      const g = gateRun(r.dir, ['--summary', '--staged']);
      check(`D1 ${label}×40 in a staged path whose blob is unreadable: ABORT exit 2, ≤ ${REFUSAL_CAP}, no raw control char, few lines (IV 87f3a8aa)`,
        g.code === 2 && bounded(g) && /LEAK GATE: ABORT — cannot read staged blob/.test(g.text), `exit ${g.code}; ${g.text.length} chars, ${g.text.split('\n').length} lines`);
    }
    const r = repo('cmsg');
    const g = gateRun(r.dir, ['--summary', `--commit-msg=/nonexistent/${'a\nb\r'.repeat(2000)}`]);
    check('D2 --commit-msg with an unreadable 8 KB control-laden path: ≤ cap, one line', g.code === 2 && /commit-msg file/.test(g.text) && bounded(g), `exit ${g.code}; ${g.text.length} chars, ${g.text.split('\n').length} lines`);
    const t = gateRun(r.dir, ['--summary', `/nonexistent/${'q\n'.repeat(3000)}`]);
    check('D3 TREE mode with a non-directory 6 KB newline path: ≤ cap, one line', t.code === 2 && bounded(t), `exit ${t.code}; ${t.text.length} chars, ${t.text.split('\n').length} lines`);
    // push-range path-name hits through the formatter: 60 hits each carrying 30 newlines
    const r2 = repo('flood');
    for (let i = 0; i < 60; i++) w(r2.dir, `f${i}${'\n'.repeat(30)}${PROJ}.md`, 'clean\n');
    commitAll(r2.dir, 'flood');
    const head = gitf(r2.dir, 'rev-parse', 'HEAD');
    const base = gitf(r2.dir, 'rev-parse', 'HEAD~1');
    const f = gateRun(r2.dir, ['--summary', '--push-range', '--push-remote=origin'], `refs/heads/main ${head} refs/heads/main ${base}\n`);
    check('D4 push refusal with 60 path hits × 30 newlines each: FAIL, ≤ cap, "+N more" present, no raw control char',
      f.code === 1 && f.text.length <= REFUSAL_CAP && /\+\d+ more hit/.test(f.text) && !RAW_CTRL.test(f.text), `exit ${f.code}; ${f.text.length} chars, ${f.text.split('\n').length} lines`);
    // verbose (non-summary) mode is deliberately untouched (the FEAT-050 gatekeeper reads it verbatim)
    const v = gateRun(r2.dir, ['--push-range', '--push-remote=origin'], `refs/heads/main ${head} refs/heads/main ${base}\n`);
    check('D5 control: the verbose mode is unchanged (still prints raw names; not host-capped)', v.code === 1 && v.text.includes('\n\n\n'), `exit ${v.code}; ${v.text.length} chars`);
  }
} finally {
  cleanup();
}
console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
