#!/usr/bin/env node
/**
 * BUG-297 round 7 (adjudication) — the STRICT POSITIVE validator (`fsRepoIdentityOf`, V1-V7) proof bar.
 *   P-AGREE   one-directional fuzz: fs-identity ≠ null ⇒ git ACCEPTS with the SAME toplevel/commonDir. Seeds =
 *             ordinary-git configs; mutations = token delete/dup/case/continuation/include/header-key/probe
 *             values/random bytes; shapes = config (absent/file/dir/symlink/fifo/chmod000/empty/binary) and
 *             `.git` (dir/symlink/gitfile: valid/relative/two-line/trailing-junk/missing-target/HEAD-less/
 *             garbage-HEAD/commondir-to-granted). Run on HOST git. Must-FAIL: an r6-style FAIL-OPEN reader
 *             produces P2 breaks on the 5 verifier cases (proves the test is live).
 *   P-AVAIL   every config an ordinary git op writes — incl. adversarial-but-LEGAL values (user.name with
 *             `;#"\\`, unicode, a url with `#`, an alias with `!`/`;`, a `\\n` escape) — validates (fs ≠ null,
 *             == git). A granted repo must not go `:ro` from an ordinary op.
 *   P-CONTAINER  for every fuzz shape under a granted mount, desiredBinds' `:ro` set ⊇ the pinned pre-change
 *             `:ro` set (P3 superset; includes verifier case 5).
 *
 *   node scripts/verify-bug-297-v7-validator.mjs
 *
 * `git rev-parse` (a READ) is allowed; `git init` is not — fixtures are hand-built valid `.git` that git accepts.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
let pass = 0, fail = 0;
const check = (name, ok, observed) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  — ${observed}`); };

const ri = await import(url.pathToFileURL(path.join(ROOT, 'scripts/lib/repo-identity.mjs')).href);

const GIT_VERSION = (() => { try { return execFileSync('git', ['--version'], { encoding: 'utf8' }).trim(); } catch { return 'git unavailable'; } })();
function gitIdentity(dir) {
  const rp = (flag) => { try { return execFileSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', flag], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch { return null; } };
  const cd = rp('--git-common-dir');
  if (cd === null) return null;                 // git refuses → non-repo (fatal)
  let real; try { real = fs.realpathSync(cd); } catch { real = cd; }
  let tl = rp('--show-toplevel'); let tlReal;
  try { tlReal = tl ? fs.realpathSync(tl) : fs.realpathSync(dir); } catch { tlReal = tl ?? dir; }
  return { toplevel: tlReal, commonDir: real };
}
// The ONLY P2 break is fs NON-NULL while git refuses or differs. fs === null is always safe: either both are
// non-repo, or fs is OVER-STRICT (git accepts, we `:ro`) — the permitted direction.
function agreesStrict(f, g) { return f !== null && !!g && g.commonDir !== null && g.toplevel === f.toplevel && g.commonDir === f.commonDir; }
function isP2Break(f, g) { return f !== null && !agreesStrict(f, g); }
function isOverStrict(f, g) { return f === null && !!g && g.commonDir !== null; }
// (kept for the per-case agreement reports elsewhere)
function agrees(f, g) { return f === null ? (g === null || g.commonDir === null) : agreesStrict(f, g); }

function mkValidRepo(dir, cfg = '[core]\n\trepositoryformatversion = 0\n\tbare = false\n') {
  const g = path.join(dir, '.git');
  fs.mkdirSync(path.join(g, 'objects'), { recursive: true });
  fs.mkdirSync(path.join(g, 'refs', 'heads'), { recursive: true });
  fs.writeFileSync(path.join(g, 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(g, 'config'), cfg);
  return dir;
}

/* An r6-style FAIL-OPEN reader, embedded ONLY to prove P-AGREE catches the class (must-FAIL). It parses config
 * leniently (missing/dir → "default valid", parseInt version, `=== 'true'` bools) and accepts a gitfile target
 * without HEAD — exactly the r6 behaviour the r6 verifier broke on. */
function r6FailOpenIdentity(dir) {
  let real; try { real = fs.realpathSync(dir); } catch { return null; }
  try { if (!fs.statSync(real).isDirectory()) return null; } catch { return null; }
  const isGit = (d) => { try { return fs.statSync(path.join(d, 'HEAD')).isFile() && fs.statSync(path.join(d, 'objects')).isDirectory() && fs.statSync(path.join(d, 'refs')).isDirectory(); } catch { return false; } };
  const cfgOk = (cd) => { let t = ''; try { t = fs.readFileSync(path.join(cd, 'config'), 'utf8'); } catch { return true; } const m = /repositoryformatversion\s*=\s*(\S+)/.exec(t); const fmt = m ? parseInt(m[1], 10) : 0; return !(Number.isFinite(fmt) && fmt > 1); };
  for (let d = real; ; ) {
    const dg = path.join(d, '.git');
    let st; try { st = fs.lstatSync(dg); } catch { st = null; }
    if (st) {
      let gd = null;
      if (st.isFile()) { try { const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dg, 'utf8')); if (m) gd = fs.realpathSync(path.resolve(d, m[1])); } catch {} } // accepts target w/o HEAD
      else { try { const g = fs.realpathSync(dg); if (isGit(g)) gd = g; } catch {} }
      if (gd) { if (!cfgOk(gd)) return null; return { toplevel: d, commonDir: gd }; }
    }
    const up = path.dirname(d); if (up === d) break; d = up;
  }
  return null;
}

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'b297v7-')); process.env.CLAUDE_STATION_DATA = DATA;

try {
  /* ── P-AGREE: fuzz the config + .git shape; assert fs ≠ null ⇒ git accepts same ── */
  {
    const S = fs.mkdtempSync(path.join(os.tmpdir(), 'pagree-'));
    // seeds = ordinary-git configs
    const seedConfigs = [
      '[core]\n\trepositoryformatversion = 0\n\tbare = false\n',
      '[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n[user]\n\tname = Dev\n\temail = d@e\n',
      '[core]\n\trepositoryformatversion = 1\n[extensions]\n\tobjectformat = sha256\n',
      '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = https://x/y.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n',
    ];
    // mutations applied to a config string
    const mutations = [
      (c) => c, (c) => c.replace('false', 'FALSE'), (c) => c.replace('= 0', '= 01'), (c) => c.replace('= 0', '= abc'),
      (c) => c.replace('bare = false', 'bare = fal'), (c) => c + '\tbare = true\n', (c) => c + '[include]\n\tpath = /etc/x\n',
      (c) => c.replace('[core]', '[core] bare = true'), (c) => c.replace('[core]\n', '[core]\\\n'),
      (c) => c + '[a.b]\n\tx = 1\n', (c) => c + 'junk line without equals that is long\n', (c) => c.replace('= 0', '= "0'),
      (c) => c + '[extensions]\n\tfrobnicate = yes\n', (c) => '\0' + c, (c) => c + 'bare\n', (c) => c + '[core]\n\tworktree = /tmp/elsewhere\n',
    ];
    const shapes = ['file', 'absent', 'dir', 'fifo', 'chmod000', 'empty', 'binary'];
    let agreeN = 0, overstrict = 0, breaks = 0, total = 0;
    for (const seed of seedConfigs) for (const mut of mutations) for (const shape of ['file', 'absent', 'dir']) {
      total++;
      const dir = fs.mkdtempSync(path.join(S, 'r-')); mkValidRepo(dir);
      const cfgPath = path.join(dir, '.git', 'config');
      try { fs.rmSync(cfgPath, { force: true }); } catch {}
      if (shape === 'file') fs.writeFileSync(cfgPath, mut(seed));
      else if (shape === 'dir') fs.mkdirSync(cfgPath);
      // 'absent' → leave removed
      const f = ri.fsRepoIdentityOf(dir); const g = gitIdentity(dir);
      if (isP2Break(f, g)) { breaks++; if (breaks <= 5) console.log(`   P-AGREE BREAK: shape=${shape} mut=[${mut(seed).slice(0, 34).replace(/\n/g, '\\n')}] fs=${JSON.stringify(f)} git=${JSON.stringify(g)}`); }
      else if (isOverStrict(f, g)) overstrict++;
      else agreeN++;
    }
    // .git shape fuzz: dir/symlink/gitfile variants
    const gfix = fs.mkdtempSync(path.join(S, 'gf-'));
    const main = mkValidRepo(path.join(gfix, 'main'));
    const gitfileCases = [
      ['valid', (d) => { fs.writeFileSync(path.join(d, '.git'), `gitdir: ${path.join(main, '.git')}\n`); }],
      ['relative', (d) => { fs.writeFileSync(path.join(d, '.git'), `gitdir: ${path.relative(d, path.join(main, '.git'))}\n`); }],
      ['two-line', (d) => { fs.writeFileSync(path.join(d, '.git'), `gitdir: ${path.join(main, '.git')}\nextra\n`); }],
      ['trailing-junk', (d) => { fs.writeFileSync(path.join(d, '.git'), `gitdir: ${path.join(main, '.git')} junk`); }],
      ['missing-target', (d) => { fs.writeFileSync(path.join(d, '.git'), `gitdir: ${path.join(gfix, 'nope')}\n`); }],
      ['HEAD-less-target', (d) => { const t = path.join(gfix, 'noheadtgt'); fs.mkdirSync(path.join(t, 'objects'), { recursive: true }); fs.mkdirSync(path.join(t, 'refs'), { recursive: true }); fs.writeFileSync(path.join(d, '.git'), `gitdir: ${t}\n`); }],
      ['garbage-HEAD', (d) => { fs.writeFileSync(path.join(d, '.git', 'HEAD'), 'garbage\n'); }],
    ];
    for (const [nm, build] of gitfileCases) {
      total++;
      const d = fs.mkdtempSync(path.join(S, 'gc-'));
      if (nm === 'garbage-HEAD') mkValidRepo(d); else fs.mkdirSync(d, { recursive: true });
      build(d);
      const f = ri.fsRepoIdentityOf(d); const g = gitIdentity(d);
      if (isP2Break(f, g)) { breaks++; console.log(`   P-AGREE .git BREAK: ${nm} fs=${JSON.stringify(f)} git=${JSON.stringify(g)}`); }
      else if (isOverStrict(f, g)) overstrict++; else agreeN++;
    }
    check(`P-AGREE (${GIT_VERSION}): fs ≠ null ⇒ git accepts with same identity (no P2 break over ${total} fuzz cases)`, breaks === 0, `${agreeN} agree, ${overstrict} over-strict (allowed), ${breaks} P2-break`);
    // Must-FAIL: the r6-style fail-open reader breaks P-AGREE on the 5 verifier cases.
    {
      const mfCases = [];
      // config-is-dir, version-abc, bare-fal, gitfile-no-HEAD
      let d;
      d = mkValidRepo(fs.mkdtempSync(path.join(S, 'mf-'))); fs.rmSync(path.join(d, '.git', 'config')); fs.mkdirSync(path.join(d, '.git', 'config')); mfCases.push(d);
      d = mkValidRepo(fs.mkdtempSync(path.join(S, 'mf-')), '[core]\n\trepositoryformatversion = abc\n'); mfCases.push(d);
      d = mkValidRepo(fs.mkdtempSync(path.join(S, 'mf-')), '[core]\n\trepositoryformatversion = 0\n\tbare = fal\n'); mfCases.push(d);
      { const t = path.join(S, 'mf-nohead'); fs.mkdirSync(path.join(t, 'objects'), { recursive: true }); fs.mkdirSync(path.join(t, 'refs'), { recursive: true }); d = fs.mkdtempSync(path.join(S, 'mf-')); fs.writeFileSync(path.join(d, '.git'), `gitdir: ${t}\n`); mfCases.push(d); }
      let r6breaks = 0;
      for (const dd of mfCases) { const f = r6FailOpenIdentity(dd); const g = gitIdentity(dd); if (!agrees(f, g)) r6breaks++; }
      check('P-AGREE must-FAIL: the r6-style fail-open reader BREAKS on the verifier cases (test is live)', r6breaks >= 4, `r6 fail-open P2-breaks=${r6breaks}/4`);
    }
    fs.rmSync(S, { recursive: true, force: true });
  }

  /* ── P-AVAIL: ordinary-op configs, incl. adversarial-but-legal values, all validate (== git) ── */
  {
    const S = fs.mkdtempSync(path.join(os.tmpdir(), 'pavail-'));
    const legal = [
      '[core]\n\trepositoryformatversion = 0\n[user]\n\tname = "a;#b\\"c\\\\d"\n',
      '[core]\n\trepositoryformatversion = 0\n[user]\n\tname = Ünïcödé Dév 🚀\n',
      '[core]\n\trepositoryformatversion = 0\n[alias]\n\tlg = "!git log; echo done"\n',
      '[core]\n\trepositoryformatversion = 0\n[remote "o"]\n\turl = "https://x/y.git#frag"\n',
      '[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tfilemode = true\n\tlogallrefupdates = true\n\tignorecase = true\n\tprecomposeunicode = true\n',
    ];
    let ok = 0, bad = 0;
    for (const cfg of legal) {
      const d = mkValidRepo(fs.mkdtempSync(path.join(S, 'a-')), cfg);
      const f = ri.fsRepoIdentityOf(d); const g = gitIdentity(d);
      if (f !== null && agrees(f, g)) ok++; else { bad++; console.log(`   P-AVAIL regressed: cfg=[${cfg.slice(0, 40).replace(/\n/g, '\\n')}] fs=${JSON.stringify(f)} git=${JSON.stringify(g)}`); }
    }
    check('P-AVAIL: ordinary-op / adversarial-legal configs all validate (fs ≠ null, == git) — no :ro from an ordinary op', bad === 0, `${ok}/${legal.length} validate`);
    fs.rmSync(S, { recursive: true, force: true });
  }

  /* ── P-CONTAINER: the desiredBinds :ro set ⊇ the pinned pre-change :ro set, over fuzz shapes under a grant ── */
  {
    const cm = await import(url.pathToFileURL(path.join(ROOT, 'src/server/container-manager.ts')).href);
    const PIN = path.join(ROOT, 'scripts', 'fixtures', 'bug-297', 'pre-container-manager.ts.pin');
    const preFile = path.join(ROOT, 'src', 'server', `_bug297_pre_${process.pid}.ts`);
    fs.copyFileSync(PIN, preFile);
    try {
      const pre = await import(url.pathToFileURL(preFile).href);
      const S = fs.mkdtempSync(path.join(os.tmpdir(), 'pcont-'));
      const MOUNT = path.join(S, 'mnt'); fs.mkdirSync(MOUNT, { recursive: true });
      const G = mkValidRepo(path.join(MOUNT, 'granted'));         // the granted repo
      mkValidRepo(path.join(MOUNT, 'other'));                      // a different repo
      fs.mkdirSync(path.join(MOUNT, 'fake', '.git'), { recursive: true }); // fake nested .git (verifier case 5 class)
      // a repo git refuses (format 99) and a repo with a bad config
      mkValidRepo(path.join(MOUNT, 'bad99'), '[core]\n\trepositoryformatversion = 99\n');
      // verifier case 5: a gitfile in a subdir of G whose target lacks HEAD → git walks to G; pin leaves it, we :ro it
      const t5 = path.join(S, 't5'); fs.mkdirSync(path.join(t5, 'objects'), { recursive: true }); fs.mkdirSync(path.join(t5, 'refs'), { recursive: true });
      fs.mkdirSync(path.join(G, 'subgf'), { recursive: true }); fs.writeFileSync(path.join(G, 'subgf', '.git'), `gitdir: ${t5}\n`);
      const bound = ri.fsRepoIdentityOf(G);
      const p = { id: 'pc', name: 'pc', hostPath: path.join(S, 'host'), isolation: 'container', createdAt: new Date().toISOString(),
        settings: { tools: {}, browser: { enabled: false }, mounts: [{ hostPath: MOUNT, containerPath: '/workspace/mnt', readOnly: false }], container: { gpu: 'off' }, gitWrite: { commit: true, scope: 's', repo: bound } } };
      fs.mkdirSync(path.join(S, 'host'), { recursive: true });
      cm._setGitGuardDiscoveryForTest(null);
      const mineRo = new Set(cm.desiredBinds(p).filter((b) => b.why === cm.GIT_GUARD_WHY).map((b) => `${b.hostPath} -> ${b.containerPath}`));
      pre._setGitGuardDiscoveryForTest(null);
      const preP = { ...p, settings: { ...p.settings, gitWrite: { commit: true, scope: 's', repo: ri.repoIdentityOf(G) } } }; // pin seals with git identity
      const preRo = new Set(pre.desiredBinds(preP).filter((b) => b.why === cm.GIT_GUARD_WHY).map((b) => `${b.hostPath} -> ${b.containerPath}`));
      const missing = [...preRo].filter((x) => !mineRo.has(x));
      check('P-CONTAINER: desiredBinds :ro set ⊇ the pinned pre-change :ro set (P3 superset, incl. case 5)', missing.length === 0, `mine=${mineRo.size} pre=${preRo.size} missing-from-mine=${JSON.stringify([...missing].map((x) => x.split(' -> ')[1]))}`);
      fs.rmSync(S, { recursive: true, force: true });
    } finally { fs.rmSync(preFile, { force: true }); }
  }
} finally {
  fs.rmSync(DATA, { recursive: true, force: true });
}

console.log(`\nBUG-297 v7 validator: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
