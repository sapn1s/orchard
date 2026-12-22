#!/usr/bin/env node
/**
 * ARCH-023 — nothing reaches a remote unless the leak gate passed on EXACTLY what is pushed.
 *
 *   npm run confined -- node scripts/verify-arch-023-push-range.mjs     (scratch git: run confined)
 *
 * The chokepoint is the pre-push hook (scripts/lib/pre-push-hook.mjs → leak-gate.mjs
 * --push-range): for each pushed ref it scans `<advertised remote tip>..<local tip>` (the full
 * history for a new ref, tags included) — every blob, tree-entry name, commit/tag message and
 * identity. The host push paths (release push, dashboard push, agent push gate) refuse when the
 * hook is missing, and an agent push that switches hooks off is refused.
 *
 * Every property is proven against real git in throwaway repos with a bare "remote". Where a
 * baseline exists it is shown FIRST and must FAIL the property ([must-FAIL]): the pre-ARCH-023
 * push gate (the working-tree + staged-index scan), a repo with no pre-push hook (the state
 * before this change), and the committed (HEAD) release.mjs.
 */
import './lib/example-private-names.mjs';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempScratch } from './lib/scratch.mjs';
import { installPrePushHook, checkPrePushHook, prePushHookPath, PRE_PUSH_MARKER } from './lib/pre-push-hook.mjs';
import { pushHookBypass, evaluateGitWrite, HOOKLESS_PUSH_VERBS } from './lib/git-grant.mjs';
import { credentialFingerprint } from './lib/leak-tokens.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const GATE = path.join(HERE, 'leak-gate.mjs');

// Secret-shaped fixtures, assembled at runtime so this file never trips its own gate.
const SECRET = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
const PERSONAL = ['jane.doe', 'gmail.com'].join('@');
const NOREPLY = '1+fixture@users.noreply.github.com';

let pass = 0; let failN = 0;
function check(name, ok, observed = '') {
  if (ok) pass++; else failN++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${observed !== '' ? `\n        observed: ${String(observed).split('\n').join('\n        ')}` : ''}`);
}
/** A baseline that must NOT hold the property, then the new code that must. */
function beforeAfter(name, beforeHolds, afterHolds, obsBefore = '', obsAfter = '') {
  check(`${name} — BEFORE fails the property [must-FAIL]`, beforeHolds === false, obsBefore);
  check(`${name} — AFTER holds it`, afterHolds === true, obsAfter);
}

const dirs = [];
const cleanup = () => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } };
const run = (dir, args, opts = {}) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', ...opts });
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
};
function gitf(dir, ...args) {
  const r = run(dir, args);
  if (r.code !== 0) throw new Error(`fixture git ${args.join(' ')}: ${r.err}`);
  return r.out;
}
function w(dir, rel, body, mode) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
  if (mode) fs.chmodSync(p, mode);
}
const commitAll = (dir, msg, env = {}) => {
  gitf(dir, 'add', '-A');
  const r = spawnSync('git', ['-C', dir, 'commit', '-q', '--allow-empty', '-m', msg], { encoding: 'utf8', env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`commit: ${r.stderr}`);
  return gitf(dir, 'rev-parse', 'HEAD');
};
const send = (dir, ...args) => run(dir, ['push', ...args]);
const remoteRef = (remote, ref) => { const r = run(remote, ['rev-parse', '-q', '--verify', ref]); return r.code === 0 ? r.out : null; };
const gateOut = (r) => `exit ${r.code}; ${(r.err.split('\n').find((l) => /LEAK GATE: (FAIL|PASS|ABORT)|pre-push:/.test(l)) ?? r.err.split('\n').slice(-1)[0] ?? '').slice(0, 300)}`;

/** A fresh repo with a clean base on `main`, a bare remote, and (by default) the hook installed. */
function repo(name, { hook = true } = {}) {
  const dir = mkdtempScratch(`arch023-${name}-`); dirs.push(dir);
  const remote = `${dir}-remote.git`; dirs.push(remote);
  gitf(dir, 'init', '-q', '-b', 'main');
  gitf(dir, 'config', 'user.email', NOREPLY);
  gitf(dir, 'config', 'user.name', 'fixture');
  w(dir, 'README.md', '# fixture\n');
  w(dir, 'src/app.js', 'export const app = 1;\n');
  commitAll(dir, 'base');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  gitf(dir, 'remote', 'add', 'origin', remote);
  if (hook) {
    const h = installPrePushHook(dir);
    if (!h.ok) throw new Error(`install hook: ${h.reason}`);
  }
  const b = send(dir, '-q', '-u', 'origin', 'main');
  if (b.code !== 0) throw new Error(`base push: ${b.err}`);
  return { dir, remote, base: gitf(dir, 'rev-parse', 'HEAD') };
}
/** The pre-ARCH-023 agent push gate: working-tree scan + staged-index scan (runLeakGateForRepo). */
function oldPushGate(dir) {
  const a = spawnSync(process.execPath, [GATE, '--summary'], { cwd: dir, encoding: 'utf8' });
  const b = spawnSync(process.execPath, [GATE, '--summary', '--staged'], { cwd: dir, encoding: 'utf8' });
  return { ok: a.status === 0 && b.status === 0, obs: `working-tree exit ${a.status}, staged exit ${b.status}` };
}
/** Add a secret in one commit and delete it in the next: the tree ends clean. */
function addThenRemove(dir, file = 'src/config.js') {
  w(dir, file, `export const token = "${SECRET}";\n`);
  commitAll(dir, 'add config');
  fs.rmSync(path.join(dir, file));
  commitAll(dir, 'remove config');
}

/* ── environment probe: scratch git writes must work (run under the confined runner) ── */
{
  const probe = mkdtempScratch('arch023-probe-'); dirs.push(probe);
  const ok = run(probe, ['init', '-q']).code === 0 && run(probe, ['-c', `user.email=${NOREPLY}`, '-c', 'user.name=p', 'commit', '-q', '--allow-empty', '-m', 'p']).code === 0;
  if (!ok) {
    console.log('SKIP-ENV  scratch git writes are refused here — run: npm run confined -- node scripts/verify-arch-023-push-range.mjs');
    cleanup();
    process.exit(2);
  }
}

try {
  console.log('── P1 a secret committed then removed: the push of the range is refused');
  {
    const base = repo('p1');
    addThenRemove(base.dir);
    const old = oldPushGate(base.dir);
    const r = send(base.dir, 'origin', 'main');
    beforeAfter('P1 add-then-remove range',
      !old.ok, r.code !== 0 && remoteRef(base.remote, 'refs/heads/main') === base.base && /LEAK GATE: FAIL/.test(r.err),
      `pre-ARCH-023 push gate PASSES the clean tree: ${old.obs}`, `${gateOut(r)}; remote main still base: ${remoteRef(base.remote, 'refs/heads/main') === base.base}`);
    // BUG-272: hits lead on STDOUT (BUG-268 discipline, now applied to push too), footer on stderr.
    check('P1b the refusal names the pushed blob that carried it (path@blob)', /src\/config\.js@[0-9a-f]{10}:1: \[github token/.test(r.out + r.err), (r.out + r.err).split('\n').find((l) => l.includes('config.js')) ?? '');
    // r2 scope: refs/remotes/<remote>/* are trusted as "already published" (a forged tracking
    // ref can narrow the range — an accepted residual, see the ticket); not asserted here.
    // r1 (IV finding): a local `git replace` of the secret blob with a clean one must not turn the
    // refusal into a pass — push transmits the ORIGINAL object, so the scan must read it.
    const secretBlob = gitf(base.dir, 'rev-parse', 'HEAD~1:src/config.js');
    const cleanBlob = run(base.dir, ['hash-object', '-w', '--stdin'], { input: 'export const token = "";\n' }).out;
    gitf(base.dir, 'replace', secretBlob, cleanBlob);
    const rp = send(base.dir, 'origin', 'main');
    check('P1e a local refs/replace substitute for the secret blob does not turn the refusal into a pass [IV r1]', rp.code !== 0 && remoteRef(base.remote, 'refs/heads/main') === base.base, gateOut(rp));
    const msgRepl = gitf(base.dir, 'rev-parse', 'HEAD~1');
    const fake = run(base.dir, ['commit-tree', `${gitf(base.dir, 'rev-parse', 'HEAD^{tree}')}`, '-p', base.base, '-m', 'clean'], { input: '' }).out;
    gitf(base.dir, 'replace', msgRepl, fake);
    const rc = send(base.dir, 'origin', 'main');
    check('P1f a replaced COMMIT (hiding the parent that adds the secret) does not turn the refusal into a pass [IV r1]', rc.code !== 0 && remoteRef(base.remote, 'refs/heads/main') === base.base, gateOut(rc));
    gitf(base.dir, 'replace', '-d', secretBlob); gitf(base.dir, 'replace', '-d', msgRepl);
    const env = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'remote.origin.pushurl', GIT_CONFIG_VALUE_0: base.remote };
    const e = run(base.dir, ['push', 'origin', 'main'], { env });
    check('P1d a GIT_CONFIG_* env pushurl rewrite does not turn the refusal into a pass', e.code !== 0 && remoteRef(base.remote, 'refs/heads/main') === base.base, gateOut(e));
  }

  console.log('\n── P2 a clean range passes');
  {
    const c = repo('p2');
    w(c.dir, 'src/b.js', 'export const b = 2;\n'); commitAll(c.dir, 'b');
    w(c.dir, 'src/c.js', 'export const c = 3;\n'); const tip = commitAll(c.dir, 'c');
    const r = send(c.dir, 'origin', 'main');
    check('P2 a clean 2-commit range is pushed and lands', r.code === 0 && remoteRef(c.remote, 'refs/heads/main') === tip, gateOut(r));
    check('P2b the scan covered exactly the range (2 commits), not the history', /PUSH 1 ref update\(s\), 2 commit\(s\)/.test(`${r.out}\n${r.err}`), (`${r.out}\n${r.err}`).split('\n').find((l) => l.includes('LEAK GATE: PASS')) ?? '');
  }

  console.log('\n── P3 a new branch push scans its FULL range');
  {
    const b0 = repo('p4-baseline', { hook: false });
    gitf(b0.dir, 'checkout', '-q', '-b', 'feat');
    addThenRemove(b0.dir);
    w(b0.dir, 'src/f.js', 'export const f = 1;\n'); commitAll(b0.dir, 'tip is clean');
    const before = send(b0.dir, 'origin', 'feat');
    const b = repo('p4');
    gitf(b.dir, 'checkout', '-q', '-b', 'feat');
    addThenRemove(b.dir);
    w(b.dir, 'src/f.js', 'export const f = 1;\n'); commitAll(b.dir, 'tip is clean');
    const r = send(b.dir, 'origin', 'feat');
    beforeAfter('P3 new branch whose secret is in a non-tip commit',
      before.code !== 0 || remoteRef(b0.remote, 'refs/heads/feat') === null,
      r.code !== 0 && remoteRef(b.remote, 'refs/heads/feat') === null && /3 commit\(s\)/.test(r.err),
      `no hook (pre-change): ${gateOut(before)}; branch landed: ${remoteRef(b0.remote, 'refs/heads/feat') !== null}`,
      `${gateOut(r)}; branch absent on remote: ${remoteRef(b.remote, 'refs/heads/feat') === null}`);
    const c = repo('p4-clean');
    gitf(c.dir, 'checkout', '-q', '-b', 'clean-feat');
    w(c.dir, 'src/g.js', 'export const g = 1;\n'); const tip = commitAll(c.dir, 'g');
    const ok = send(c.dir, 'origin', 'clean-feat');
    check('P3b control: a new branch with a clean new commit passes (its published base is subtracted: 1 commit scanned)', ok.code === 0 && remoteRef(c.remote, 'refs/heads/clean-feat') === tip && /1 commit\(s\)/.test(`${ok.out}\n${ok.err}`), gateOut(ok));
  }

  console.log('\n── P3c-e r2 scope: commits already on the remote\'s tracking refs are published and subtracted');
  {
    // Published history that carries a secret (pushed before any hook existed): it cannot be
    // un-published, so it must not block new work.
    const pub = repo('p3c', { hook: false });
    addThenRemove(pub.dir);
    const pushedOld = send(pub.dir, 'origin', 'main');
    installPrePushHook(pub.dir);
    gitf(pub.dir, 'checkout', '-q', '-b', 'next');
    w(pub.dir, 'src/n.js', 'export const n = 1;\n'); const tip = commitAll(pub.dir, 'clean work');
    const ok = send(pub.dir, 'origin', 'next');
    check('P3c a new branch whose base is published (with an old secret in it) passes; only its 1 new commit is scanned',
      pushedOld.code === 0 && ok.code === 0 && remoteRef(pub.remote, 'refs/heads/next') === tip && /1 commit\(s\)/.test(`${ok.out}\n${ok.err}`) && /tip\(s\) advertised by the push destination subtracted/.test(`${ok.out}\n${ok.err}`), gateOut(ok)); // ARCH-023 r10 wording
    gitf(pub.dir, 'checkout', '-q', '-b', 'next2');
    w(pub.dir, 'src/leak.js', `export const k = "${SECRET}";\n`); commitAll(pub.dir, 'one new secret');
    const bad = send(pub.dir, 'origin', 'next2');
    check('P3d the same branch with ONE new secret commit is refused', bad.code !== 0 && remoteRef(pub.remote, 'refs/heads/next2') === null && /LEAK GATE: FAIL/.test(bad.err), gateOut(bad));
    // First push into an EMPTY remote: no tracking refs → the full history is scanned.
    const dir = mkdtempScratch('arch023-p3e-'); dirs.push(dir);
    const remote = `${dir}-remote.git`; dirs.push(remote);
    gitf(dir, 'init', '-q', '-b', 'main'); gitf(dir, 'config', 'user.email', NOREPLY); gitf(dir, 'config', 'user.name', 'fixture');
    w(dir, 'README.md', '# x\n'); commitAll(dir, 'base');
    addThenRemove(dir);
    w(dir, 'src/later.js', 'export const l = 1;\n'); commitAll(dir, 'later clean');
    spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
    gitf(dir, 'remote', 'add', 'origin', remote);
    installPrePushHook(dir);
    const first = send(dir, 'origin', 'main');
    check('P3e first push into an empty remote: the FULL history (4 commits) is scanned and its old secret refuses it',
      first.code !== 0 && remoteRef(remote, 'refs/heads/main') === null && /4 commit\(s\)/.test(first.err) && /new on the remote; the destination advertises nothing this repository has/.test(first.err), gateOut(first)); // ARCH-023 r10 wording
  }

  console.log('\n── P4 a tag push is scanned');
  {
    const t0 = repo('p5-baseline', { hook: false });
    gitf(t0.dir, 'tag', '-a', 'v1', '-m', `release notes ${SECRET}`);
    const before = send(t0.dir, 'origin', 'v1');
    const t = repo('p5');
    gitf(t.dir, 'tag', '-a', 'v1', '-m', `release notes ${SECRET}`);
    const r = send(t.dir, 'origin', 'v1');
    beforeAfter('P4 annotated tag whose message carries a secret',
      before.code !== 0 || remoteRef(t0.remote, 'refs/tags/v1') === null,
      r.code !== 0 && remoteRef(t.remote, 'refs/tags/v1') === null && /TAG [0-9a-f]{12} line \d+: \[github token/.test(r.out + r.err),
      `no hook: ${gateOut(before)}; tag landed: ${remoteRef(t0.remote, 'refs/tags/v1') !== null}`, gateOut(r));
    // A lightweight tag on a local commit range carrying the add-then-remove secret.
    const l = repo('p5-light');
    gitf(l.dir, 'checkout', '-q', '-b', 'side');
    addThenRemove(l.dir);
    gitf(l.dir, 'tag', 'v2');
    gitf(l.dir, 'checkout', '-q', 'main');
    const lr = send(l.dir, 'origin', 'v2');
    check('P4b a lightweight tag whose history carries a removed secret is refused', lr.code !== 0 && remoteRef(l.remote, 'refs/tags/v2') === null, gateOut(lr));
    gitf(t.dir, 'tag', '-a', 'v3', '-m', 'clean notes');
    const ok = send(t.dir, 'origin', 'v3');
    check('P4c control: a clean annotated tag is pushed', ok.code === 0 && remoteRef(t.remote, 'refs/tags/v3') !== null, gateOut(ok));
    const both = repo('p5-mixed');
    gitf(both.dir, 'tag', '-a', 'v9', '-m', `notes ${SECRET}`);
    w(both.dir, 'src/z.js', 'export const z = 1;\n'); commitAll(both.dir, 'z');
    const br = send(both.dir, '--atomic', 'origin', 'main', 'v9');
    check('P4d a branch + tag in one push: the tag\'s secret refuses the whole push', br.code !== 0 && remoteRef(both.remote, 'refs/tags/v9') === null && remoteRef(both.remote, 'refs/heads/main') === both.base, gateOut(br));
  }

  console.log('\n── P5 the ticket\'s three breaks + the commit itself (each: the old push gate passes, the push is refused)');
  {
    const cases = [
      ['a secret only in a file NAME (break a)', (d) => { w(d, `keys/${SECRET}.txt`, ''); commitAll(d, 'add empty file'); }],
      ['a secret inside .png bytes (break b)', (d) => { w(d, 'docs/assets/shot.png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]), Buffer.from(`\0${SECRET}\0`), Buffer.alloc(64)])); commitAll(d, 'add image'); }],
      ['a secret in a commit MESSAGE', (d) => { w(d, 'src/m.js', 'export const m = 1;\n'); commitAll(d, `fix: rotate ${SECRET}`); }],
      ['a personal email as the commit AUTHOR identity', (d) => { w(d, 'src/i.js', 'export const i = 1;\n'); commitAll(d, 'identity', { GIT_AUTHOR_EMAIL: PERSONAL, GIT_AUTHOR_NAME: 'Jane' }); }],
    ];
    for (const [label, make] of cases) {
      const x = repo('p6');
      make(x.dir);
      const old = oldPushGate(x.dir);
      const r = send(x.dir, 'origin', 'main');
      beforeAfter(`P5 ${label}`, !old.ok, r.code !== 0 && remoteRef(x.remote, 'refs/heads/main') === x.base, old.obs, gateOut(r));
    }
  }

  console.log('\n── P5b r4 every pushed commit/tag object is scanned as FULL RAW TEXT (no identity-field parsing)');
  {
    // The pre-r3 parser: one whole-line regex per identity field; anything it did not match —
    // and any header it did not know — was never scanned.
    const OLD_IDENT_RE = /^(author|committer|tagger) (.*?) ?<([^>]*)> \d+ [+-]\d{4}$/;
    const oldParserCatches = (rawText) => rawText.split('\n').some((l) => { const m = l.match(OLD_IDENT_RE); return !!m && /gmail/.test(m[2] + m[3]) && !/users\.noreply/.test(m[3]); });
    const raw = (dir, type, body) => {
      const r = run(dir, ['hash-object', '-t', type, '-w', '--literally', '--stdin'], { input: body });
      if (r.code !== 0) throw new Error(`hash-object: ${r.err}`);
      return r.out;
    };
    const commitWith = (headers) => {
      const x = repo('p5b');
      const tree = gitf(x.dir, 'rev-parse', 'HEAD^{tree}');
      const body = `tree ${tree}\nparent ${x.base}\n${headers}\n\ncrafted\n`;
      const c = raw(x.dir, 'commit', body);
      gitf(x.dir, 'update-ref', 'refs/heads/main', c);
      return { ...x, c, body, r: send(x.dir, 'origin', 'main') };
    };
    const NR = `<${NOREPLY}>`;
    const OWNER = ['jd', 'oe42'].join('');
    const cmt = `committer fixture ${NR} 1700000000 +0000`;
    const tagBlock = (tagger) => `object 1111111111111111111111111111111111111111\n type commit\n tag v9\n ${tagger}\n \n notes`;
    const refused = [
      ['a MERGETAG-embedded tagger with a personal email', `author fixture ${NR} 1700000000 +0000\n${cmt}\nmergetag ${tagBlock(`tagger Jane <${PERSONAL}> 1700000000 +0000`)}`],
      ['a personal email in the NAME field next to a noreply email', `author ${PERSONAL} ${NR} 1700000000 +0000\n${cmt}`],
      ['timestamp -1 with a personal email', `author Jane <${PERSONAL}> -1 +0000\n${cmt}`],
      ['a MISSING timestamp with a personal email', `author Jane <${PERSONAL}>\n${cmt}`],
      ['a GARBAGE timezone with a personal email', `author Jane <${PERSONAL}> 1700000000 +zz00\n${cmt}`],
      ['a personal email in an unknown extra header', `author fixture ${NR} 1700000000 +0000\n${cmt}\nx-reviewed-by Jane <${PERSONAL}>`],
    ];
    for (const [label, headers] of refused) {
      const x = commitWith(headers);
      beforeAfter(`P5b ${label}`, oldParserCatches(x.body),
        x.r.code !== 0 && remoteRef(x.remote, 'refs/heads/main') === x.base && (x.r.out + x.r.err).includes(`COMMIT ${x.c.slice(0, 12)}`),
        `old field parser catches it: ${oldParserCatches(x.body)}`, `${gateOut(x.r)}; names the commit: ${(x.r.out + x.r.err).includes(`COMMIT ${x.c.slice(0, 12)}`)}`);
    }
    for (const [label, headers] of [
      ['a normal noreply commit', `author fixture ${NR} 1700000000 +0000\n${cmt}`],
      ['a noreply commit with timestamp -1 (odd, but carries nothing private)', `author fixture ${NR} -1 +0000\n${cmt}`],
      // r5 IV run 01a1f45f: email domains are case-insensitive; an uppercase noreply domain is the same
      // waived identity and must not be refused (scanIdentity already matched it with /i).
      ['a noreply commit with an UPPERCASE noreply domain', `author fixture <1+fixture@USERS.NOREPLY.GITHUB.COM> 1700000000 +0000\n${cmt}`],
      // The waiver exists for the OWNER's handle (an identity-kind token); assembled at runtime.
      ['the owner handle as noreply name+handle', `author ${OWNER} <1+${OWNER}@users.noreply.github.com> 1700000000 +0000\n${cmt}`],
      ['the owner handle under an UPPERCASE noreply domain', `author ${OWNER} <1+${OWNER}@USERS.NOREPLY.GITHUB.COM> 1700000000 +0000\ncommitter ${OWNER} <1+${OWNER}@Users.Noreply.GitHub.com> 1700000000 +0000`],
    ]) {
      const ok = commitWith(headers);
      check(`P5b control: ${label} passes`, ok.r.code === 0 && remoteRef(ok.remote, 'refs/heads/main') === ok.c, gateOut(ok.r));
    }
    // ARCH-023 r5 (IV run da8368d5): the noreply exception's handle class [A-Za-z0-9-]+ also matches
    // credential shapes. A credential-shaped handle (and a name equal to it) must still be scanned:
    // the exception may waive only the IDENTITY-kind token the owner's handle is, nothing else.
    const AKID = ['AK', 'IA', 'IOSFODNN7', 'EXAMPLE'].join('');
    const SLACK = ['xo', 'xb-', '123456789012-', '1234567890123-', 'AbCdEfGhIjKlMnOpQrStUvWx'].join('');
    for (const [label, headers] of [
      ['an AWS key id as the noreply HANDLE with name == handle', `author ${AKID} <1+${AKID}@users.noreply.github.com> 1700000000 +0000\n${cmt}`],
      ['an AWS key id as the noreply HANDLE under an ordinary name', `author fixture <1+${AKID}@users.noreply.github.com> 1700000000 +0000\n${cmt}`],
      ['a hyphenated Slack bot token as the noreply HANDLE with name == handle', `author ${SLACK} <1+${SLACK}@users.noreply.github.com> 1700000000 +0000\n${cmt}`],
      ['an AWS key id handle in a COMMITTER line', `author fixture ${NR} 1700000000 +0000\ncommitter ${AKID} <2+${AKID}@users.noreply.github.com> 1700000000 +0000`],
      ['an AWS key id handle under an UPPERCASE noreply domain', `author fixture <1+${AKID}@USERS.NOREPLY.GITHUB.COM> 1700000000 +0000\n${cmt}`],
    ]) {
      const x = commitWith(headers);
      check(`P5c ${label} is refused`,
        x.r.code !== 0 && remoteRef(x.remote, 'refs/heads/main') === x.base && (x.r.out + x.r.err).includes(`COMMIT ${x.c.slice(0, 12)}`),
        gateOut(x.r));
    }
    const t = repo('p5b-tag');
    const tagBody = `object ${t.base}\ntype commit\ntag vbad\ntagger Jane <${PERSONAL}> -1 +0000\n\nnotes\n`;
    const tagObj = raw(t.dir, 'tag', tagBody);
    gitf(t.dir, 'update-ref', 'refs/tags/vbad', tagObj);
    const tr = send(t.dir, 'origin', 'vbad');
    beforeAfter('P5b a TAGGER line with timestamp -1 and a personal email', oldParserCatches(tagBody),
      tr.code !== 0 && remoteRef(t.remote, 'refs/tags/vbad') === null && (tr.out + tr.err).includes(`TAG ${tagObj.slice(0, 12)}`),
      `old field parser catches it: ${oldParserCatches(tagBody)}`, gateOut(tr));
  }

  console.log('\n── P6 waivers come from the PUSHED tip, never the local index');
  {
    const a = repo('p7');
    const rel = 'test/fixture.js';
    const line = `export const sample = "${SECRET}";`;
    w(a.dir, rel, `${line}\n`); commitAll(a.dir, 'fixture secret');
    const allow = `token:github token (gh*_) line:${credentialFingerprint(rel, line)} in:${rel} because: documented fake token for a test\n`;
    w(a.dir, '.leakgate-allow', allow);
    gitf(a.dir, 'add', '.leakgate-allow'); // staged only — not part of what is pushed
    const staged = send(a.dir, 'origin', 'main');
    check('P6 a waiver that is only STAGED (not in the pushed commits) does not waive', staged.code !== 0 && remoteRef(a.remote, 'refs/heads/main') === a.base, gateOut(staged));
    const tip = commitAll(a.dir, 'allowlist the fixture');
    const ok = send(a.dir, 'origin', 'main');
    check('P6b the same waiver COMMITTED in the pushed tip lets a benign old hit through', ok.code === 0 && remoteRef(a.remote, 'refs/heads/main') === tip, gateOut(ok));
  }

  console.log('\n── P6c-e r2: each ref is judged by the .leakgate-allow at ITS OWN tip (IV run 28747194)');
  {
    // The verifier's case: clean main whose tip carries a benign allowlist + a tag on a commit
    // without one, pushed together. Was refused (ABORT on two versions); must pass.
    const m = repo('p6c');
    gitf(m.dir, 'tag', '-a', 'v0', '-m', 'clean tag on the base');
    w(m.dir, '.leakgate-allow', `token:github token (gh*_) line:${credentialFingerprint('docs/none.md', 'x')} in:docs/none.md because: benign entry, matches nothing\n`);
    const tip = commitAll(m.dir, 'benign allowlist');
    const r = send(m.dir, '--atomic', 'origin', 'main', 'v0');
    check('P6c a clean multi-ref push whose tips carry different .leakgate-allow versions passes [IV 28747194]',
      r.code === 0 && remoteRef(m.remote, 'refs/heads/main') === tip && remoteRef(m.remote, 'refs/tags/v0') !== null, gateOut(r));
    // Per-ref judging is real: a fixture secret waived only at main's tip is NOT waived for a
    // tag on the commit that adds it (that tag's tip has no allowlist).
    const q = repo('p6d');
    const rel = 'test/fixture.js';
    const line = `export const sample = "${SECRET}";`;
    w(q.dir, rel, `${line}\n`); commitAll(q.dir, 'fixture secret');
    gitf(q.dir, 'tag', 'tA');
    w(q.dir, '.leakgate-allow', `token:github token (gh*_) line:${credentialFingerprint(rel, line)} in:${rel} because: documented fake token\n`);
    const qtip = commitAll(q.dir, 'waive it');
    const both = send(q.dir, '--atomic', 'origin', 'main', 'tA');
    check('P6d main + a tag whose own tip lacks the waiver → refused (the tag is judged by its own tip)', both.code !== 0 && remoteRef(q.remote, 'refs/tags/tA') === null && remoteRef(q.remote, 'refs/heads/main') === q.base, gateOut(both));
    const alone = send(q.dir, 'origin', 'main');
    check('P6d2 control: main alone (its tip carries the waiver) passes', alone.code === 0 && remoteRef(q.remote, 'refs/heads/main') === qtip, gateOut(alone));
    // r7 (two-break redesign, "never false-block a clean push"): an allowlist that is not a
    // regular file at a pushed tip WAIVES NOTHING (it used to abort the push). Waiving nothing can
    // only refuse more, so: a clean push passes with a note, and a secret it "would" waive is
    // still refused.
    const z = repo('p6e');
    fs.symlinkSync('README.md', path.join(z.dir, '.leakgate-allow'));
    const ztip = commitAll(z.dir, 'allowlist as a symlink');
    const zr = send(z.dir, 'origin', 'main');
    check('P6e a clean push whose tip carries a NON-REGULAR .leakgate-allow passes, the allowlist ignored with a note [r7]',
      zr.code === 0 && remoteRef(z.remote, 'refs/heads/main') === ztip, gateOut(zr));
    const y = repo('p6e2');
    const yrel = 'test/fixture.js';
    const yline = `export const sample = "${SECRET}";`;
    w(y.dir, yrel, `${yline}\n`);
    w(y.dir, 'allow.txt', `token:github token (gh*_) line:${credentialFingerprint(yrel, yline)} in:${yrel} because: documented fake token\n`);
    fs.symlinkSync('allow.txt', path.join(y.dir, '.leakgate-allow'));
    commitAll(y.dir, 'fixture secret + allowlist only via a symlink');
    const yr = send(y.dir, 'origin', 'main');
    check('P6e2 a waiver reachable only through a symlinked .leakgate-allow waives NOTHING → refused, and the refusal says the allowlist was ignored [r7]',
      yr.code !== 0 && remoteRef(y.remote, 'refs/heads/main') === y.base && /LEAK GATE: FAIL/.test(yr.err) && /not a regular file .*IGNORED/.test(yr.out + yr.err), `${gateOut(yr)} | ${(yr.out + yr.err).split('\n').find((l) => /IGNORED/.test(l)) ?? 'no IGNORED note'}`);
  }

  console.log('\n── P7 the hook cannot silently go missing; an agent cannot switch it off');
  {
    const m = repo('p8', { hook: false });
    const c0 = checkPrePushHook(m.dir);
    check('P7 no hook → checkPrePushHook refuses with the install command', !c0.ok && /not installed/.test(c0.reason) && /install-hooks\.mjs/.test(c0.reason), c0.reason);
    w(m.dir, '.git/hooks/pre-push', '#!/bin/sh\nexit 0\n', 0o755);
    const c1 = checkPrePushHook(m.dir);
    const inst = installPrePushHook(m.dir);
    check('P7b a foreign pre-push hook is not ours (refused) and is never overwritten', !c1.ok && !inst.ok && fs.readFileSync(prePushHookPath(m.dir), 'utf8') === '#!/bin/sh\nexit 0\n', `${c1.reason} | ${inst.reason}`);
    fs.rmSync(prePushHookPath(m.dir));
    gitf(m.dir, 'config', 'core.hooksPath', '.githooks');
    const ih = installPrePushHook(m.dir);
    check('P7c core.hooksPath is honoured: the hook installs where git will run it', ih.ok && ih.path === path.join(fs.realpathSync(m.dir), '.githooks', 'pre-push') && checkPrePushHook(m.dir).ok, ih.path);
    fs.chmodSync(ih.path, 0o644);
    check('P7d a non-executable hook is refused', !checkPrePushHook(m.dir).ok, checkPrePushHook(m.dir).reason);
    const tracked = fs.readFileSync(path.join(ROOT, '.githooks', 'pre-push'), 'utf8');
    check('P7e Orchard\'s tracked .githooks/pre-push is the marked hook that runs --push-range', tracked.includes(PRE_PUSH_MARKER) && /--push-range/.test(tracked), '');
    const bypasses = [
      [['push', '--no-verify', 'origin', 'main'], true], [['-c', 'core.hooksPath=/dev/null', 'push'], true],
      [['--config-env=core.hookspath=X', 'push'], true], [['push', 'origin', 'main'], false],
      ['git push --no-verify origin main', true], ['git -c core.hooksPath=/tmp/x push', true], ['git push origin main', false],
    ];
    check('P7f pushHookBypass refuses --no-verify and every core.hooksPath override, and nothing else',
      bypasses.every(([src, want]) => Boolean(pushHookBypass(src)) === want), bypasses.map(([s, want]) => `${JSON.stringify(s)}→${Boolean(pushHookBypass(s))}(want ${want})`).join(' '));
    const ran = [];
    const d = evaluateGitWrite({ argv: ['push', '--no-verify', 'origin', 'main'], projectKey: 'arch023-none', env: {}, runLeakGate: () => { ran.push(1); return { ok: true, detail: '' }; } });
    check('P7g the agent decision refuses `git push --no-verify` before any grant or gate', d.allow === false && /--no-verify/.test(d.reason || '') && ran.length === 0, d.reason);
    const hl = [...HOOKLESS_PUSH_VERBS].map((v) => [v, evaluateGitWrite({ argv: [v, 'origin', 'main'], projectKey: 'arch023-none', env: {}, runLeakGate: () => { ran.push(1); return { ok: true, detail: '' }; } })]);
    const hc = evaluateGitWrite({ command: 'git send-pack ../r.git main', projectKey: 'arch023-none', env: {}, runLeakGate: () => { ran.push(1); return { ok: true, detail: '' }; } });
    check('P7h `git send-pack` / `git http-push` (publish without running pre-push) are refused, argv and command forms [IV r1]',
      hl.every(([, r]) => r.allow === false && /without running the pre-push/.test(r.reason || '')) && hc.allow === false && /without running the pre-push/.test(hc.reason || '') && ran.length === 0,
      hl.map(([v, r]) => `${v}: ${r.allow} ${String(r.reason).slice(0, 80)}`).join(' | '));
  }

  console.log('\n── P8 the dashboard push and the agent push gate refuse without the hook');
  {
    let G = null; let RT = null; let err = '';
    try { G = await import(pathToFileURL(path.join(ROOT, 'src/server/git.ts')).href); } catch (e) { err += `git.ts: ${e.message}; `; }
    try { RT = await import(pathToFileURL(path.join(ROOT, 'src/server/runtime/claude-runtime.ts')).href); } catch (e) { err += `claude-runtime.ts: ${e.message}`; }
    check('P8 the server modules load', !!G && !!RT, err);
    if (G) {
      const n0 = repo('p9-nohook', { hook: false });
      w(n0.dir, 'src/n.js', 'export const n = 1;\n'); commitAll(n0.dir, 'n');
      let refused = null; try { await G.push(n0.dir); } catch (e) { refused = e; }
      check('P8b dashboard push with no hook → refused (409), nothing pushed', refused?.status === 409 && /pre-push/.test(refused.message) && remoteRef(n0.remote, 'refs/heads/main') === n0.base, refused?.message);
      const s = repo('p9-secret');
      addThenRemove(s.dir);
      let sr = null; try { await G.push(s.dir); } catch (e) { sr = e; }
      check('P8c dashboard push of a range carrying a removed secret → refused by the hook', !!sr && /LEAK GATE: FAIL/.test(sr.message) && remoteRef(s.remote, 'refs/heads/main') === s.base, sr?.message?.split('\n').find((l) => /LEAK GATE/.test(l)));
      const c = repo('p9-clean');
      w(c.dir, 'src/k.js', 'export const k = 1;\n'); const tip = commitAll(c.dir, 'k');
      let cr = null; try { cr = await G.push(c.dir); } catch (e) { cr = { error: e.message }; }
      check('P8d dashboard push of a clean range lands', cr?.pushed === true && remoteRef(c.remote, 'refs/heads/main') === tip, JSON.stringify(cr).slice(0, 200));
    }
    if (RT) {
      const n1 = repo('p9-agent', { hook: false });
      const g0 = await RT.runLeakGateForRepoAsync(n1.dir, { push: true });
      const g1 = RT.runLeakGateForRepo(n1.dir, { push: true });
      const gc = await RT.runLeakGateForRepoAsync(n1.dir, { narrow: true });
      check('P8e agent push gate (async + sync) refuses without the hook; a commit scope is unaffected', !g0.ok && /pre-push/.test(g0.detail) && !g1.ok && gc.ok, `${g0.detail.split('\n').pop()} | commit scope ok=${gc.ok}`);
      installPrePushHook(n1.dir);
      const g2 = await RT.runLeakGateForRepoAsync(n1.dir, { push: true });
      check('P8f with the hook installed the agent push gate proceeds to its scans (clean → ok)', g2.ok, g2.detail.split('\n').pop());
    }
  }

  console.log('\n── P9 a release push with no hook is REFUSED, not skipped; with the hook its range is scanned');
  {
    const CS = await import('./lib/candidate-store.mjs');
    const R = await import('./lib/release.mjs');
    const P = await import('./lib/agent-git-policy.mjs');
    const data = mkdtempScratch('arch023-data-'); dirs.push(data);
    fs.writeFileSync(path.join(data, 'registry.json'), JSON.stringify({ projects: [] }));
    process.env.CLAUDE_STATION_DATA = data;
    const def = P.normalizeGitWrite({ commit: true });
    let tick = 0;
    const T0 = Date.now() + 60_000;
    /** A release fixture: a project gate + test, one verified ticket. */
    const relFixture = (name, { hook, before } = {}) => {
      const f = repo(name, { hook });
      w(f.dir, 'package.json', JSON.stringify({ name: 'fx', private: true, scripts: { gate: 'node gate.mjs' } }, null, 2) + '\n');
      w(f.dir, 'gate.mjs', "console.log('GATE PASS');\n");
      w(f.dir, 'test/t.test.mjs', "console.log('PASS t');\n");
      w(f.dir, 'docs/bugs/.keep', '');
      commitAll(f.dir, 'release scaffolding');
      const sent = send(f.dir, '-q', 'origin', 'main');
      if (sent.code !== 0) throw new Error(`fixture push: ${sent.err}`);
      if (before) before(f.dir);
      const id = 'BUG-901';
      CS.claimFiles({ repo: f.dir, id, files: ['src/app.js'] });
      w(f.dir, 'src/app.js', 'export const app = 2;\n');
      const h = CS.freezeCandidate({ repo: f.dir, id, files: ['src/app.js'], checks: ['node test/t.test.mjs'] }).hash;
      const rec = { id, type: 'bug', title: `${id} fixture title`, verification: [{ provider: 'openai', model: 'm', run_id: `run-${id}`, verdict: 'holds', recorded_at: new Date(T0 + 1000 * tick++).toISOString(), candidate: h }] };
      w(f.dir, `docs/bugs/${id}-fixture.md`, `\`\`\`orchard-ticket\n${JSON.stringify(rec, null, 2)}\n\`\`\`\n\n# ${id} — ${id} fixture title\n`);
      return { ...f, pushedBase: gitf(f.dir, 'rev-parse', 'origin/main') };
    };
    // Baseline: the COMMITTED release.mjs (pre-ARCH-023) pushes a release from a repo with no hook.
    let R0 = null;
    const headSrc = run(ROOT, ['show', 'HEAD:scripts/lib/release.mjs']);
    if (headSrc.code === 0 && !headSrc.out.includes('checkPrePushHook')) {
      const tmp = mkdtempScratch('arch023-r0-'); dirs.push(tmp);
      const src = `${headSrc.out}\n`.replace(/from '\.\/([^']+)'/g, (_m, f) => `from '${pathToFileURL(path.join(HERE, 'lib', f)).href}'`);
      fs.writeFileSync(path.join(tmp, 'release-head.mjs'), src);
      R0 = await import(pathToFileURL(path.join(tmp, 'release-head.mjs')).href);
    }
    const b = relFixture('p10-base', { hook: false });
    const bc = R0 ? await R0.cutRelease({ repo: b.dir, policy: def, trigger: 'user', now: true, push: true }) : null;
    const a = relFixture('p10', { hook: false });
    const ac = await R.cutRelease({ repo: a.dir, policy: def, trigger: 'user', now: true, push: true });
    beforeAfter('P9 release cut --push from a repo with NO pre-push hook',
      R0 ? !(bc?.released && bc.pushed?.ok === true) : false,
      ac.released === true && ac.pushed?.ok === false && ac.pushed?.refused === true && !ac.pushed?.skipped && /pre-push/.test(ac.pushed?.reason || '') && remoteRef(a.remote, `refs/tags/${ac.version}`) === null && remoteRef(a.remote, 'refs/heads/main') === a.pushedBase,
      R0 ? `HEAD release.mjs: released=${bc?.released} pushed.ok=${bc?.pushed?.ok} (tag on remote: ${remoteRef(b.remote, `refs/tags/${bc?.version}`) !== null})` : 'baseline unavailable (HEAD release.mjs already carries the check, or no .git)',
      `released=${ac.released} pushed=${JSON.stringify(ac.pushed).slice(0, 260)}`);
    const pp = await R.pushPending({ repo: a.dir, policy: def, trigger: 'user' });
    check('P9b `release push` retry with no hook → refused, still nothing on the remote', pp.ok === false && pp.refused === true && remoteRef(a.remote, `refs/tags/${ac.version}`) === null, JSON.stringify(pp).slice(0, 260));
    installPrePushHook(a.dir);
    const pp2 = await R.pushPending({ repo: a.dir, policy: def, trigger: 'user' });
    check('P9c with the hook installed the same release pushes (commit + tag land)', pp2.ok === true && remoteRef(a.remote, `refs/tags/${ac.version}`) !== null && remoteRef(a.remote, 'refs/heads/main') === gitf(a.dir, 'rev-parse', 'HEAD'), JSON.stringify(pp2).slice(0, 200));
    // The release push range is scanned: an unpushed add-then-remove before the release commit.
    const s = relFixture('p10-secret', { hook: true, before: (d) => addThenRemove(d) });
    const sc = await R.cutRelease({ repo: s.dir, policy: def, trigger: 'user', now: true, push: true });
    check('P9d a release whose pushed range carries a removed secret → push refused by the hook, nothing lands',
      sc.released === true && sc.pushed?.ok === false && remoteRef(s.remote, `refs/tags/${sc.version}`) === null && remoteRef(s.remote, 'refs/heads/main') === s.pushedBase,
      `pushed=${JSON.stringify(sc.pushed).slice(0, 260)}`);
  }
} catch (e) {
  failN++;
  console.log(`FAIL  suite crashed: ${e?.stack || e}`);
} finally {
  cleanup();
}
console.log(`\n${failN ? 'FAIL' : 'PASS'} — ${pass} passed, ${failN} failed (ARCH-023 push-range leak gate).`);
process.exit(failN ? 1 : 0);
