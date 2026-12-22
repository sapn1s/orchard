#!/usr/bin/env node
/**
 * ARCH-023 + BUG-272 r7 — the two two-break REDESIGNS, attacked beyond the cases already found.
 *
 *   npm run confined -- -- node scripts/verify-arch-023-bug-272-r7.mjs     (scratch git: run confined)
 *
 * ARCH-023 property — "a clean push is never refused; a secret in what the push transmits always
 * is". r7 makes the pushed-tip → waivers step TOTAL over git's four object types through one
 * chokepoint (allowlistBlobAt peels the tip; a blob has no tree, so no waivers; a non-regular
 * allowlist waives nothing instead of aborting), and the noreply exception one rule read from one
 * declaration (an identity hit is waived only when its text is inside a noreply handle on the
 * same line). Attacked with: lightweight vs annotated tags; tags to commits, trees, blobs and
 * other tags; deleted refs (alone and mixed); mixed-case noreply domains and a name that only
 * CONTAINS the handle — each with the leak-side counterpart that must still be refused.
 *
 * BUG-272 property — "a refusal fits the host cap, every hit is whole or counted in '+N more'".
 * r7 routes every bounded refusal through ONE formatter (scripts/lib/refusal-format.mjs).
 * Attacked with: a randomized formatter fuzz, a huge single hit (multi-KB path) in commit and push
 * scope, a hit list of many such, multi-byte (astral + CJK) paths at the cut point, a repo whose own
 * path is ~3 KB (long chrome), a ~1 KB ref name, a multi-group push (BUG-300), and an allowlist
 * with hundreds of invalid lines.
 *
 * No private value is written here: needles are assembled from fragments and checked against the
 * live token list at runtime (the suite fails loudly if a needle no longer trips the detector).
 */
import './lib/example-private-names.mjs';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempScratch } from './lib/scratch.mjs';
import { installPrePushHook } from './lib/pre-push-hook.mjs';
import { credentialFingerprint, scanLine, tokenKindOf } from './lib/leak-tokens.mjs';
import { formatRefusal, clipMiddle, hostView, REFUSAL_CAP } from './lib/refusal-format.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GATE = process.env.R7_GATE || path.join(HERE, 'leak-gate.mjs');

const SECRET = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
const NOREPLY = '1+fixture@users.noreply.github.com';
const OWNER = ['jd', 'oe42'].join('');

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
const remoteRef = (remote, ref) => { const r = run(remote, ['rev-parse', '-q', '--verify', ref]); return r.code === 0 ? r.out : null; };
const brief = (r) => `exit ${r.code}; ${(`${r.out}\n${r.err}`).split('\n').filter((l) => /LEAK GATE: (FAIL|PASS|ABORT)|pre-push:|rejected|->/.test(l)).slice(0, 3).join(' | ').slice(0, 400)}`;
const hashObj = (dir, type, body) => {
  const r = run(dir, ['hash-object', '-t', type, '-w', '--stdin'], { input: body });
  if (r.code !== 0) throw new Error(`hash-object: ${r.err}`);
  return r.out;
};

function repo(name, { root = null } = {}) {
  const dir = root ?? mkdtempScratch(`r7-${name}-`); if (!root) dirs.push(dir);
  const remote = `${mkdtempScratch(`r7-${name}-remote-`)}`; dirs.push(remote);
  gitf(dir, 'init', '-q', '-b', 'main');
  gitf(dir, 'config', 'user.email', NOREPLY);
  gitf(dir, 'config', 'user.name', 'fixture');
  w(dir, 'README.md', '# fixture\n');
  commitAll(dir, 'base');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  gitf(dir, 'remote', 'add', 'origin', remote);
  const h = installPrePushHook(dir);
  if (!h.ok) throw new Error(`install hook: ${h.reason}`);
  const b = send(dir, '-q', '-u', 'origin', 'main');
  if (b.code !== 0) throw new Error(`base push: ${b.err}`);
  return { dir, remote, base: gitf(dir, 'rev-parse', 'HEAD') };
}
/** What the host sees from the gate (runPushLeakCheckForRepoAsync / runLeakGateForRepo): stdout, \n, stderr, trimmed. */
const combined = (r) => `${r.stdout ?? ''}${r.stdout && r.stderr ? '\n' : ''}${r.stderr ?? ''}`.trim();
function gateRun(dir, args, input) {
  const r = spawnSync(process.execPath, [GATE, ...args], { cwd: dir, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, text: combined(r), stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
const pushGate = (dir, lines) => gateRun(dir, ['--summary', '--push-range', '--push-remote=origin'], `${lines.join('\n')}\n`);
const ZERO = '0'.repeat(40);
const hasLoneSurrogate = (s) => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);
/** The BUG-272 bounded-refusal property, as one predicate over the host-visible text. */
function boundedRefusal(text, { label }) {
  const lines = text.split('\n');
  const agentCount = lines.filter((l) => l.startsWith('AGENT: you can fix this')).length;
  return {
    fits: text.length <= REFUSAL_CAP,
    agentLeads: lines[0].startsWith('AGENT: you can fix this') && agentCount === 1,
    labelShown: label ? lines.some((l) => l.includes(`[${label}`)) : true,
    noLone: !hasLoneSurrogate(text),
    obs: `len ${text.length}, AGENT blocks ${agentCount}, first line ${JSON.stringify(lines[0].slice(0, 40))}`,
  };
}

/* ── environment probe ── */
{
  const probe = mkdtempScratch('r7-probe-'); dirs.push(probe);
  const ok = run(probe, ['init', '-q']).code === 0 && run(probe, ['-c', `user.email=${NOREPLY}`, '-c', 'user.name=p', 'commit', '-q', '--allow-empty', '-m', 'p']).code === 0;
  if (!ok) {
    console.log('SKIP-ENV  scratch git writes are refused here — run: npm run confined -- -- node scripts/verify-arch-023-bug-272-r7.mjs');
    cleanup();
    process.exit(2);
  }
}

try {
  console.log('── A1 ARCH-023: every tag shape on a CLEAN push passes (git has four object types; the walk is total over them)');
  {
    const r = repo('tags');
    const blob = hashObj(r.dir, 'blob', 'just some clean bytes\n');
    const tree = gitf(r.dir, 'rev-parse', 'HEAD^{tree}');
    gitf(r.dir, 'tag', 'light-commit');
    gitf(r.dir, 'tag', '-a', 'ann-commit', '-m', 'annotated on a commit');
    gitf(r.dir, 'tag', 'light-blob', blob);
    gitf(r.dir, 'tag', '-a', 'ann-blob', '-m', 'annotated on a blob', blob);
    gitf(r.dir, 'tag', 'light-tree', tree);
    gitf(r.dir, 'tag', '-a', 'ann-tree', '-m', 'annotated on a tree', tree);
    gitf(r.dir, 'tag', '-a', 'tag-of-tag-blob', '-m', 'a tag of a tag of a blob', 'ann-blob');
    for (const t of ['light-commit', 'ann-commit', 'light-blob', 'ann-blob', 'light-tree', 'ann-tree', 'tag-of-tag-blob']) {
      const p = send(r.dir, 'origin', `refs/tags/${t}`);
      check(`A1 clean push of tag ${t} passes`, p.code === 0 && remoteRef(r.remote, `refs/tags/${t}`) !== null, brief(p));
    }
    // All of them at once, beside a branch update (one push, several ref types, one group).
    const r2 = repo('tags-all');
    const b2 = hashObj(r2.dir, 'blob', 'clean blob two\n');
    gitf(r2.dir, 'tag', '-a', 'v-blob', '-m', 'blob', b2);
    gitf(r2.dir, 'tag', '-a', 'v-tree', '-m', 'tree', gitf(r2.dir, 'rev-parse', 'HEAD^{tree}'));
    w(r2.dir, 'src/a.js', 'export const a = 1;\n');
    const tip = commitAll(r2.dir, 'more');
    const all = send(r2.dir, '--atomic', 'origin', 'main', 'v-blob', 'v-tree');
    check('A1b one clean push of a branch + a blob tag + a tree tag passes', all.code === 0 && remoteRef(r2.remote, 'refs/heads/main') === tip, brief(all));
  }

  console.log('\n── A2 ARCH-023 leak side: the same tag shapes carrying a SECRET are refused');
  {
    const r = repo('tags-secret');
    const sblob = hashObj(r.dir, 'blob', `const t = "${SECRET}";\n`);
    gitf(r.dir, 'tag', '-a', 'ann-secret-blob', '-m', 'x', sblob);
    gitf(r.dir, 'tag', 'light-secret-blob', sblob);
    gitf(r.dir, 'tag', '-a', 'tag-tag-secret', '-m', 'x', 'ann-secret-blob');
    // a tree (never committed) holding the secret blob, tagged directly
    const stree = run(r.dir, ['mktree'], { input: `100644 blob ${sblob}\tconfig.js\n` }).out;
    gitf(r.dir, 'tag', '-a', 'ann-secret-tree', '-m', 'x', stree);
    for (const t of ['ann-secret-blob', 'light-secret-blob', 'tag-tag-secret', 'ann-secret-tree']) {
      const p = send(r.dir, 'origin', `refs/tags/${t}`);
      check(`A2 push of ${t} is refused and nothing lands`, p.code !== 0 && remoteRef(r.remote, `refs/tags/${t}`) === null && /LEAK GATE: FAIL/.test(p.err), brief(p));
    }
    // A secret in the TAG MESSAGE of a tag that points at a blob.
    const r3 = repo('tagmsg');
    const cb = hashObj(r3.dir, 'blob', 'clean\n');
    gitf(r3.dir, 'tag', '-a', 'msg-secret', '-m', `release notes ${SECRET}`, cb);
    const p3 = send(r3.dir, 'origin', 'refs/tags/msg-secret');
    check('A2b a secret in the message of a tag pointing at a blob is refused', p3.code !== 0 && remoteRef(r3.remote, 'refs/tags/msg-secret') === null, brief(p3));
  }

  console.log('\n── A3 ARCH-023: a tip is judged by ITS OWN waivers — a tree tag carries its own allowlist; a blob tag has none');
  {
    const r = repo('own-waivers');
    const rel = 'test/fixture.js';
    const line = `export const sample = "${SECRET}";`;
    const sblob = hashObj(r.dir, 'blob', `${line}\n`);
    const allow = hashObj(r.dir, 'blob', `token:github token (gh*_) line:${credentialFingerprint(rel, line)} in:${rel} because: documented fake token\n`);
    const sub = run(r.dir, ['mktree'], { input: `100644 blob ${sblob}\tfixture.js\n` }).out;
    const tree = run(r.dir, ['mktree'], { input: `100644 blob ${allow}\t.leakgate-allow\n040000 tree ${sub}\ttest\n` }).out;
    gitf(r.dir, 'tag', '-a', 'tree-with-waiver', '-m', 'x', tree);
    const p = send(r.dir, 'origin', 'refs/tags/tree-with-waiver');
    check('A3 a tag on a TREE whose own .leakgate-allow waives its fixture secret passes', p.code === 0 && remoteRef(r.remote, 'refs/tags/tree-with-waiver') !== null, brief(p));
    // main carries the waiver; a tag on the bare secret BLOB does not (a blob has no tree).
    w(r.dir, rel, `${line}\n`);
    w(r.dir, '.leakgate-allow', `token:github token (gh*_) line:${credentialFingerprint(rel, line)} in:${rel} because: documented fake token\n`);
    const tip = commitAll(r.dir, 'fixture + waiver');
    gitf(r.dir, 'tag', '-a', 'bare-blob', '-m', 'x', sblob);
    const both = gateRun(r.dir, ['--summary', '--push-range', '--push-remote=origin'],
      `refs/heads/main ${tip} refs/heads/main ${r.base}\nrefs/tags/bare-blob ${gitf(r.dir, 'rev-parse', 'bare-blob')} refs/tags/bare-blob ${ZERO}\n`);
    const lines = both.text.split('\n');
    const firstHit = lines.findIndex((l) => /\[github token/.test(l));
    const firstGroup = lines.findIndex((l) => /push group \d\/\d .*PASS/.test(l));
    const b = boundedRefusal(both.text, { label: 'github token' });
    check('A3b main (waived at its tip) + a tag on the secret blob → refused: the blob tip has no waivers', both.code === 1, `exit ${both.code}`);
    check('A3c the multi-group refusal is ONE bounded block: one AGENT block, first; the failing hit before any passing group line [BUG-300]',
      b.fits && b.agentLeads && firstHit > 0 && (firstGroup === -1 || firstHit < firstGroup), `${b.obs}; first hit line ${firstHit}, first PASS-group line ${firstGroup}`);
    const alone = send(r.dir, 'origin', 'main');
    check('A3d control: main alone (waiver at its tip) passes', alone.code === 0 && remoteRef(r.remote, 'refs/heads/main') === tip, brief(alone));
    // IV run f8a6960f (fail-open): ONE blob at TWO paths in one commit, a line waiver for only one
    // path. git transmits the blob once; the gate must judge it at EVERY path it occupies.
    const s = repo('shared-blob');
    const sline = `export const sample = "${SECRET}";`;
    w(s.dir, 'docs/fixture.js', `${sline}\n`);
    w(s.dir, 'src/config.js', `${sline}\n`);
    w(s.dir, '.leakgate-allow', `token:github token (gh*_) line:${credentialFingerprint('docs/fixture.js', sline)} in:docs/fixture.js because: documented fake token\n`);
    const stip = commitAll(s.dir, 'same secret at a waived and an unwaived path');
    const sp = send(s.dir, 'origin', 'main');
    check('A3e one blob at a waived AND an unwaived path → refused, naming the unwaived path [IV f8a6960f]',
      sp.code !== 0 && remoteRef(s.remote, 'refs/heads/main') === s.base && /src\/config\.js@[0-9a-f]{10}:1: \[github token/.test(sp.out + sp.err), brief(sp));
    w(s.dir, '.leakgate-allow', `token:github token (gh*_) line:${credentialFingerprint('docs/fixture.js', sline)} in:docs/fixture.js because: documented fake token\ntoken:github token (gh*_) line:${credentialFingerprint('src/config.js', sline)} in:src/config.js because: documented fake token\n`);
    const stip2 = commitAll(s.dir, 'waive both');
    const sp2 = send(s.dir, 'origin', 'main');
    check('A3f control: the same blob waived at BOTH paths passes', sp2.code === 0 && remoteRef(s.remote, 'refs/heads/main') === stip2 && stip2 !== stip, brief(sp2));
    // and across commits: the blob first appears at a waived path, a later pushed commit copies it to an unwaived one
    const s2 = repo('shared-blob-2');
    w(s2.dir, 'docs/fixture.js', `${sline}\n`);
    w(s2.dir, '.leakgate-allow', `token:github token (gh*_) line:${credentialFingerprint('docs/fixture.js', sline)} in:docs/fixture.js because: documented fake token\n`);
    commitAll(s2.dir, 'waived fixture');
    w(s2.dir, 'lib/deep/copy.js', `${sline}\n`);
    commitAll(s2.dir, 'copy it somewhere unwaived');
    const sp3 = send(s2.dir, 'origin', 'main');
    check('A3g the blob copied to an unwaived path in a LATER pushed commit is refused', sp3.code !== 0 && remoteRef(s2.remote, 'refs/heads/main') === s2.base, brief(sp3));
  }

  console.log('\n── A4 ARCH-023: deleted refs');
  {
    const r = repo('delete');
    gitf(r.dir, 'checkout', '-q', '-b', 'feature');
    w(r.dir, 'f.txt', 'feature\n'); commitAll(r.dir, 'feature');
    check('A4 setup: feature pushed', send(r.dir, 'origin', 'feature').code === 0);
    gitf(r.dir, 'checkout', '-q', 'main');
    const del = send(r.dir, 'origin', ':refs/heads/feature');
    check('A4a a push that only DELETES a ref passes', del.code === 0 && remoteRef(r.remote, 'refs/heads/feature') === null, brief(del));
    gitf(r.dir, 'push', '-q', 'origin', 'feature');
    w(r.dir, 'g.txt', 'clean\n'); const tip = commitAll(r.dir, 'clean');
    const mix = send(r.dir, '--atomic', 'origin', 'main', ':refs/heads/feature');
    check('A4b a delete + a clean update in one push passes', mix.code === 0 && remoteRef(r.remote, 'refs/heads/main') === tip && remoteRef(r.remote, 'refs/heads/feature') === null, brief(mix));
    gitf(r.dir, 'push', '-q', 'origin', 'feature');
    w(r.dir, 'cfg.js', `const k = "${SECRET}";\n`); commitAll(r.dir, 'secret');
    const bad = send(r.dir, '--atomic', 'origin', 'main', ':refs/heads/feature');
    check('A4c a delete + a SECRET update is refused (the delete does not mask the update)', bad.code !== 0 && remoteRef(r.remote, 'refs/heads/main') === tip && remoteRef(r.remote, 'refs/heads/feature') !== null, brief(bad));
    // A deleted tag that pointed at a blob (the remote side is a blob, the local side zero).
    const r2 = repo('delete-blobtag');
    gitf(r2.dir, 'tag', '-a', 'vb', '-m', 'x', hashObj(r2.dir, 'blob', 'clean\n'));
    gitf(r2.dir, 'push', '-q', 'origin', 'vb');
    const d2 = send(r2.dir, 'origin', ':refs/tags/vb');
    check('A4d deleting a remote tag that points at a blob passes', d2.code === 0 && remoteRef(r2.remote, 'refs/tags/vb') === null, brief(d2));
    // Updating a remote blob tag to a commit (the remote tip is a blob, used as ^exclusion).
    gitf(r2.dir, 'tag', '-a', 'vb2', '-m', 'x', hashObj(r2.dir, 'blob', 'clean two\n'));
    gitf(r2.dir, 'push', '-q', 'origin', 'vb2');
    gitf(r2.dir, 'tag', '-f', '-a', 'vb2', '-m', 'now a commit', 'HEAD');
    const u2 = send(r2.dir, '-f', 'origin', 'refs/tags/vb2');
    check('A4e force-moving a remote BLOB tag onto a clean commit passes', u2.code === 0, brief(u2));
  }

  console.log('\n── A5 ARCH-023 identity: one noreply rule, case-insensitive, no name parsing');
  {
    const hitKinds = (s) => scanLine(s).map((h) => tokenKindOf(h.token));
    const HOME_PATH = ['/ho', 'me/', 'j', 'doe', '/x'].join('');
    const pre = hitKinds(OWNER).includes('identity') && hitKinds(HOME_PATH).includes('identity');
    check('A5 precondition: the owner handle and a home path are IDENTITY-kind tokens in the live list (else this block is vacuous)', pre, `${hitKinds(OWNER)} / ${hitKinds(HOME_PATH)}`);
    const commitWith = (headers) => {
      const x = repo('ident');
      const tree = gitf(x.dir, 'rev-parse', 'HEAD^{tree}');
      const c = hashObj(x.dir, 'commit', `tree ${tree}\nparent ${x.base}\n${headers}\n\ncrafted\n`);
      gitf(x.dir, 'update-ref', 'refs/heads/main', c);
      return { ...x, c, r: send(x.dir, 'origin', 'main') };
    };
    const ok = [
      ['owner handle as name and in a MiXeD-case noreply domain', `author ${OWNER} <1+${OWNER}@Users.NoReply.GitHub.Com> 1700000000 +0000\ncommitter ${OWNER} <1+${OWNER}@users.noreply.github.com> 1700000000 +0000`],
      ['a name that only CONTAINS the owner handle ("<handle> (laptop)") next to its noreply address', `author ${OWNER} (laptop) <1+${OWNER}@users.noreply.github.com> 1700000000 +0000\ncommitter ${OWNER} <1+${OWNER}@USERS.NOREPLY.GITHUB.COM> 1700000000 +0000`],
      ['the owner handle in a MIXED-case spelling in the name', `author ${OWNER.toUpperCase()} <1+${OWNER}@users.noreply.github.com> 1700000000 +0000\ncommitter ${OWNER} <1+${OWNER}@users.noreply.github.com> 1700000000 +0000`],
    ];
    for (const [label, headers] of ok) {
      const x = commitWith(headers);
      check(`A5 ${label} passes`, x.r.code === 0 && remoteRef(x.remote, 'refs/heads/main') === x.c, brief(x.r));
    }
    const bad = [
      ['the owner handle in the name with a NON-noreply fixture address', `author ${OWNER} <owner@corp.example> 1700000000 +0000\ncommitter fixture <${NOREPLY}> 1700000000 +0000`],
      ['the owner handle in the name next to SOMEONE ELSE\'S noreply address', `author ${OWNER} <${NOREPLY}> 1700000000 +0000\ncommitter fixture <${NOREPLY}> 1700000000 +0000`],
      ['a home path in the name next to the owner\'s own noreply address', `author ${HOME_PATH} <1+${OWNER}@users.noreply.github.com> 1700000000 +0000\ncommitter fixture <${NOREPLY}> 1700000000 +0000`],
      ['the owner handle in a header line with no noreply address on it', `author fixture <${NOREPLY}> 1700000000 +0000\ncommitter fixture <${NOREPLY}> 1700000000 +0000\nx-reviewed-by ${OWNER}`],
    ];
    for (const [label, headers] of bad) {
      const x = commitWith(headers);
      check(`A5 ${label} is refused`, x.r.code !== 0 && remoteRef(x.remote, 'refs/heads/main') === x.base && (x.r.out + x.r.err).includes(`COMMIT ${x.c.slice(0, 12)}`), brief(x.r));
    }
  }

  console.log('\n── B1 BUG-272: formatter fuzz — ≤ cap, whole entries in order, "+N more" exact, no split character');
  {
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) >>> 0; return seed % n; };
    const ALPH = ['a', 'Z', '/', '-', '.', '😀', '漢', 'é', ' ', '_'];
    const rstr = (len) => { let s = ''; while (s.length < len) s += ALPH[rnd(ALPH.length)]; return s; };
    let bad = 0; let firstBad = '';
    for (let t = 0; t < 400; t++) {
      const entries = Array.from({ length: rnd(60) }, (_, i) => `${rstr(rnd(5) === 0 ? 1000 + rnd(20000) : 1 + rnd(200))}@${i}:1: [label ${i}]`);
      const req = Array.from({ length: 1 + rnd(8) }, () => rstr(rnd(4) === 0 ? 2000 + rnd(5000) : 10 + rnd(300)));
      const opt = Array.from({ length: rnd(10) }, () => rstr(1 + rnd(900)));
      const items = [
        ...req.slice(0, 3).map((text) => ({ text, stream: 'out', kind: 'required' })),
        ...entries.map((text) => ({ text, stream: 'out', kind: 'entry' })),
        ...opt.map((text) => ({ text, stream: 'out', kind: 'optional' })),
        ...req.slice(3).map((text) => ({ text, stream: 'err', kind: 'required' })),
      ];
      const res = formatRefusal(items, { more: (n) => `… (+${n} more hit(s))`, omitted: (n) => `(+${n} notes omitted)` });
      const text = hostView(res);
      const printed = res.out.filter((l) => / \[label \d+\]$/.test(l));
      const inOrder = printed.every((l, i) => {
        const e = entries[i];
        if (l === e) return true;
        // a clipped entry: same head + the marker + same tail (the label survives)
        const m = /^(.*)…\((\d+) chars elided\)…(.*)$/s.exec(l);
        return !!m && e.startsWith(m[1]) && e.endsWith(m[3]) && m[1].length + Number(m[2]) + m[3].length === e.length;
      });
      const moreLine = res.out.find((l) => /^… \(\+\d+ more hit\(s\)\)$/.test(l));
      const moreOk = printed.length === entries.length ? !moreLine : (!!moreLine && Number(/\+(\d+)/.exec(moreLine)[1]) === entries.length - printed.length);
      const ok = text.length <= REFUSAL_CAP && inOrder && moreOk && !hasLoneSurrogate(text) && res.shown === printed.length;
      if (!ok) { bad++; if (!firstBad) firstBad = `trial ${t}: len ${text.length}, inOrder ${inOrder}, moreOk ${moreOk}, lone ${hasLoneSurrogate(text)}`; }
    }
    check('B1 400 randomized refusals: every one ≤ 4000, entries whole-or-clipped-with-marker in order, "+N more" exact, no lone surrogate', bad === 0, bad ? firstBad : '400/400');
    const em = '😀'.repeat(300);
    const c = clipMiddle(em, 101);
    check('B1b clipMiddle never splits an astral character at either cut', c.length <= 101 && !hasLoneSurrogate(c), `len ${c.length}`);
  }

  console.log('\n── B2 BUG-272: a HUGE single hit (multi-KB path), commit scope and push scope');
  {
    const r = repo('hugehit');
    // ~3.5 KB: the longest path that can exist on disk under this scratch root (PATH_MAX 4096).
    const deep = Array.from({ length: 17 }, (_, i) => `${String(i).padStart(2, '0')}${'d'.repeat(190)}`).join('/');
    const rel = `${deep}/config.js`;
    w(r.dir, rel, `const k = "${SECRET}";\n`);
    gitf(r.dir, 'add', '-A');
    const c = gateRun(r.dir, ['--summary', '--staged']);
    const bc = boundedRefusal(c.text, { label: 'github token' });
    const hitLine = c.text.split('\n').find((l) => /\[github token/.test(l)) ?? '';
    check(`B2 commit scope: a ${rel.length}-char path hit → refusal ≤ 4000, AGENT first, the hit shown with its label`, c.code === 1 && bc.fits && bc.agentLeads && bc.labelShown, `exit ${c.code}; ${bc.obs}`);
    check('B2b the over-long hit is shortened IN ITS MIDDLE by the gate (location head + `:1: [label]` tail kept, explicit marker)',
      /^00d+\/.*…\(\d+ chars elided\)….*config\.js:1: \[github token/.test(hitLine), hitLine.slice(0, 200));
    // many huge hits (distinct content, so nothing dedupes): whole entries + an exact "+N more"
    for (let i = 0; i < 30; i++) w(r.dir, `${deep}/c${i}.js`, `const k${i} = "${SECRET}";\n`);
    gitf(r.dir, 'add', '-A');
    const m = gateRun(r.dir, ['--summary', '--staged']);
    const j = gateRun(r.dir, ['--json', '--staged']);
    let total = -1; let perr = ""; try { total = JSON.parse(j.stdout).hits.length; } catch (e) { perr = `${e.message} (stdout ${j.stdout.length} chars)`; }
    const shownN = m.text.split('\n').filter((l) => /: \[github token/.test(l)).length;
    const more = /\(\+(\d+) more hit\(s\)/.exec(m.text);
    check('B2c 31 huge hits → ≤ 4000, every shown hit labelled, "+N more" equals the full count minus the shown ones',
      m.code === 1 && m.text.length <= REFUSAL_CAP && total === 31 && !!more && shownN + Number(more[1]) === total && shownN >= 1, `exit ${m.code}; len ${m.text.length}, shown ${shownN}, more ${more?.[1]}, json total ${total}; json exit ${j.code} ${perr}`);
    // ~5 KB: longer than PATH_MAX, so it can only be built with plumbing — but git records and
    // PUSHES it. Index it directly (`update-index --cacheinfo`) and commit.
    const r2 = repo('hugehit5k');
    const deep5 = Array.from({ length: 26 }, (_, i) => `${String(i).padStart(2, '0')}${'d'.repeat(190)}`).join('/');
    const sb = hashObj(r2.dir, 'blob', `const k = "${SECRET}";\n`);
    gitf(r2.dir, 'update-index', '--add', '--cacheinfo', `100644,${sb},${deep5}/config.js`);
    const a = gateRun(r2.dir, ['--summary', '--staged']);
    check('B2d commit scope, a 5 KB index-only path git itself cannot stat → fail-closed (exit 2) and the diagnostic is still ≤ 4000',
      a.code === 2 && a.text.length <= REFUSAL_CAP, `exit ${a.code}; len ${a.text.length}`);
    gitf(r2.dir, 'commit', '-q', '-m', 'huge path secret'); // not commitAll: `add -A` would drop the on-disk-impossible path
    const tip = gitf(r2.dir, 'rev-parse', 'HEAD');
    const p = pushGate(r2.dir, [`refs/heads/main ${tip} refs/heads/main ${r2.base}`]);
    const bp = boundedRefusal(p.text, { label: 'github token' });
    check('B2e push scope, the 5 KB path → refusal ≤ 4000, AGENT first, labelled hit shown (the IV 01a1f468 case)', p.code === 1 && bp.fits && bp.agentLeads && bp.labelShown, `exit ${p.code}; ${bp.obs}`);
  }

  console.log('\n── B3 BUG-272: multi-byte characters at the cut point');
  {
    const r = repo('mb');
    const segs = Array.from({ length: 6 }, (_, i) => `${i}${'😀漢é'.repeat(25)}`);
    const rel = `${segs.join('/')}/k.js`;
    w(r.dir, rel, `const k = "${SECRET}";\n`);
    gitf(r.dir, 'add', '-A');
    const c = gateRun(r.dir, ['--summary', '--staged']);
    const b = boundedRefusal(c.text, { label: 'github token' });
    check('B3 an astral/CJK path over the entry limit → ≤ 4000, labelled, no lone surrogate in the refusal', c.code === 1 && b.fits && b.labelShown && b.noLone, `exit ${c.code}; ${b.obs}; lone ${!b.noLone}`);
    const tip = commitAll(r.dir, 'mb');
    const p = pushGate(r.dir, [`refs/heads/main ${tip} refs/heads/main ${r.base}`]);
    const bp = boundedRefusal(p.text, { label: 'github token' });
    check('B3b same in push scope (a PATH-name hit is clipped code-point-safely too)', p.code === 1 && bp.fits && bp.labelShown && bp.noLone, `exit ${p.code}; ${bp.obs}`);
  }

  console.log('\n── B4 BUG-272: long CHROME — a repo whose own path is ~3 KB, and a ~1 KB ref name');
  {
    const base = mkdtempScratch('r7-longroot-'); dirs.push(base);
    const root = path.join(base, ...Array.from({ length: 14 }, (_, i) => `${i}${'p'.repeat(200)}`));
    fs.mkdirSync(root, { recursive: true });
    const r = repo('longroot', { root });
    for (let i = 0; i < 12; i++) w(r.dir, `src/f${i}.js`, `const k = "${SECRET}";\n`);
    gitf(r.dir, 'add', '-A');
    const c = gateRun(r.dir, ['--summary', '--staged']);
    const b = boundedRefusal(c.text, { label: 'github token' });
    check(`B4 a ${root.length}-char repo path (in the footer) → refusal still ≤ 4000, AGENT first, ≥1 labelled hit`, c.code === 1 && b.fits && b.agentLeads && b.labelShown, `exit ${c.code}; ${b.obs}`);
    const r2 = repo('longref');
    const ref = `refs/heads/${Array.from({ length: 5 }, (_, i) => `${i}${'r'.repeat(200)}`).join('/')}`;
    w(r2.dir, 'cfg.js', `const k = "${SECRET}";\n`);
    const tip = commitAll(r2.dir, 'secret');
    gitf(r2.dir, 'update-ref', '-d', 'refs/remotes/origin/main');
    const p = pushGate(r2.dir, [`${ref} ${tip} ${ref} ${ZERO}`]);
    const bp = boundedRefusal(p.text, { label: 'github token' });
    check('B4b a ~1 KB new ref name (it lands in the FAIL line\'s mode) → refusal ≤ 4000, labelled hit shown', p.code === 1 && bp.fits && bp.labelShown, `exit ${p.code}; ${bp.obs}`);
  }

  console.log('\n── B5 BUG-272 / BUG-300: a multi-group push with two FAILING groups and one passing');
  {
    const r = repo('groups');
    for (let i = 0; i < 40; i++) w(r.dir, `a/f${i}.js`, `const a${i} = "${SECRET}";\n`);
    const t1 = commitAll(r.dir, 'many secrets');
    gitf(r.dir, 'tag', 'g-none');
    w(r.dir, '.leakgate-allow', 'token:github token (gh*_) line:sha256:0000000000000000000000000000000000000000000000000000000000000000 in:docs/none.md because: matches nothing\n');
    for (let i = 0; i < 40; i++) w(r.dir, `b/f${i}.js`, `const b${i} = "${SECRET}";\n`);
    const t2 = commitAll(r.dir, 'more secrets + an allowlist');
    gitf(r.dir, 'checkout', '-q', '-b', 'clean', r.base);
    w(r.dir, '.leakgate-allow', 'token:github token (gh*_) line:sha256:1111111111111111111111111111111111111111111111111111111111111111 in:docs/none.md because: matches nothing either\n');
    const t3 = commitAll(r.dir, 'clean branch, third allowlist version');
    gitf(r.dir, 'checkout', '-q', 'main');
    const p = pushGate(r.dir, [
      `refs/heads/main ${t2} refs/heads/main ${r.base}`,
      `refs/tags/g-none ${t1} refs/tags/g-none ${ZERO}`,
      `refs/heads/clean ${t3} refs/heads/clean ${ZERO}`,
    ]);
    const b = boundedRefusal(p.text, { label: 'github token' });
    const lines = p.text.split('\n');
    const firstHit = lines.findIndex((l) => /\[github token/.test(l));
    const passLine = lines.findIndex((l) => /push group \d\/3 .* — PASS$/.test(l));
    check('B5 three allowlist groups (2 failing, 80 hits) → ONE refusal ≤ 4000 with ONE AGENT block, first; hits before the passing group\'s line; "+N more"',
      p.code === 1 && b.fits && b.agentLeads && firstHit > 0 && (passLine > firstHit || (passLine === -1 && /note line\(s\) omitted/.test(p.text))) && /\(\+\d+ more hit\(s\)/.test(p.text), `exit ${p.code}; ${b.obs}; first hit ${firstHit}, PASS group line ${passLine}`);
    const clean = pushGate(r.dir, [`refs/heads/clean ${t3} refs/heads/clean ${ZERO}`, `refs/tags/base-tag ${r.base} refs/tags/base-tag ${ZERO}`]);
    check('B5b control: a multi-group push where every group is clean passes (exit 0)', clean.code === 0, `exit ${clean.code}; ${clean.text.split('\n').slice(-2).join(' | ').slice(0, 300)}`);
  }

  console.log('\n── B6 BUG-272: an allowlist with hundreds of invalid lines (the ABORT listing is bounded too)');
  {
    const r = repo('badallow');
    w(r.dir, '.leakgate-allow', Array.from({ length: 300 }, (_, i) => `this is not a valid waiver line number ${i} ${'x'.repeat(40)}`).join('\n'));
    gitf(r.dir, 'add', '-A');
    const c = gateRun(r.dir, ['--summary', '--staged']);
    const last = c.text.split('\n').filter(Boolean).slice(-1)[0] ?? '';
    check('B6 300 invalid allowlist lines → exit 2, ≤ 4000, ends with the ABORT line, "+N more" names the rest',
      c.code === 2 && c.text.length <= REFUSAL_CAP && /ABORT — 300 invalid/.test(last) && /\(\+\d+ more invalid/.test(c.text), `exit ${c.code}; len ${c.text.length}; last ${last.slice(0, 120)}`);
    const bb = boundedRefusal(c.text, {});
    check('B6b the invalid-allowlist ABORT opens with exactly one AGENT block [IV f8a6960f]', bb.agentLeads, bb.obs);
  }
} catch (e) {
  check('suite ran without throwing', false, e && e.stack ? e.stack : String(e));
} finally {
  cleanup();
}
console.log(`\n${failN ? 'FAIL' : 'PASS'} — ${pass} passed, ${failN} failed (ARCH-023 + BUG-272 r7).`);
process.exit(failN ? 1 : 0);
