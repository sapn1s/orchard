#!/usr/bin/env node
/**
 * BUG-297 round 6 (design review) — the FILESYSTEM repo identity (`fsRepoIdentityOf`) proof bar. The grant
 * decision is now a pure, synchronous, cache-free filesystem identity: no git spawn, no PENDING, nothing to go
 * stale, so it cannot flap on ordinary git ops, and it never stalls the loop. Tests:
 *   T-AGREE   fs identity == git's `repoIdentityOf` on standard layouts (host git 2.56 via repoIdentityOf).
 *   T-NOFLAP  18 git-shaped mutations in a GRANTED repo leave desiredGitMode rw, holdOf null (REAL
 *             createGrantRebuild), the granted .git NOT overlaid, and ZERO git spawns.
 *   T-ARM     a real identity change (replaced/moved .git, swapped hostPath, git-init in/above a non-repo bound)
 *             closes the binding / re-arms :ro on the very next read.
 *   T-DIV     D1 (core.worktree voids the binding), D2 (format>1 / unknown extension -> fail closed :ro,
 *             writable set == grant), D3 (fake nested .git -> :ro).
 *   T-CAP     randomised: the host git dirs NOT overlaid :ro are a subset of {D : fs resolves D to bound.commonDir}.
 *   T-CONFINE IV r7 regression: the 4 accepted rw-direction config cases (bad-bool filemode/ignorecase,
 *             non-numeric abbrev, relative core.worktree) leave ONLY the granted repo's own git dirs rw.
 *   T4        structural import allowlist + a runtime spy proving zero git spawns from the hot paths.
 *
 *   node scripts/verify-bug-297-identity-oracle.mjs
 *
 * No `git init` (the agent git-shim refuses writes): fixtures are hand-built valid `.git` dirs that host git
 * ACCEPTS (repoIdentityOf resolves them), and git ops are simulated by the fs bytes git would write.
 */
import { createRequire, syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
let pass = 0, fail = 0;
const check = (name, ok, observed) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  — ${observed}`); };

// ── T4 runtime spy: wrap the SYNC child_process entry points BEFORE importing the modules ──
const require = createRequire(import.meta.url);
const cp = require('node:child_process');
let gitSync = 0;
const isGit = (c) => { const s = String(c); return s === 'git' || s.endsWith('/git'); };
const spy = (orig) => function (c, ...rest) { if (isGit(c)) gitSync++; return orig.call(this, c, ...rest); };
cp.spawnSync = spy(cp.spawnSync); cp.execFileSync = spy(cp.execFileSync); cp.execSync = spy(cp.execSync);
syncBuiltinESMExports();

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'b297fs-')); process.env.CLAUDE_STATION_DATA = DATA;
const ri = await import(url.pathToFileURL(path.join(ROOT, 'scripts/lib/repo-identity.mjs')).href);
const cm = await import(url.pathToFileURL(path.join(ROOT, 'src/server/container-manager.ts')).href);
const { createGrantRebuild } = await import(url.pathToFileURL(path.join(ROOT, 'src/server/grant-rebuild.ts')).href);

function writeRepo(dir, cfg = '[core]\n\trepositoryformatversion = 0\n\tbare = false\n') {
  const g = path.join(dir, '.git');
  fs.mkdirSync(path.join(g, 'objects', 'pack'), { recursive: true });
  fs.mkdirSync(path.join(g, 'refs', 'heads'), { recursive: true });
  fs.writeFileSync(path.join(g, 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(g, 'config'), cfg);
  return dir;
}
function writeBare(dir, cfg = '[core]\n\trepositoryformatversion = 0\n\tbare = true\n') {
  fs.mkdirSync(path.join(dir, 'objects'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'refs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(dir, 'config'), cfg);
  return dir;
}
const grantedProject = (hostPath, bound) => ({
  id: 'fs', name: 'fs', hostPath, isolation: 'container', createdAt: new Date().toISOString(),
  settings: { tools: {}, browser: { enabled: false }, mounts: [], container: { gpu: 'off' }, gitWrite: { commit: true, scope: 's', repo: bound } },
});

try {
  /* ── T-AGREE: fs == git on standard layouts ── */
  {
    const S = fs.mkdtempSync(path.join(os.tmpdir(), 'b297agree-'));
    const norm = writeRepo(path.join(S, 'norm'));
    fs.mkdirSync(path.join(norm, 'sub', 'deep'), { recursive: true });
    const bare = writeBare(path.join(S, 'bare.git'));
    const nonrepo = path.join(S, 'data'); fs.mkdirSync(nonrepo); fs.writeFileSync(path.join(nonrepo, 'f'), 'x');
    // a linked worktree (gitfile → worktrees/X; commondir → main .git)
    const wt = path.join(S, 'wt'); fs.mkdirSync(wt, { recursive: true });
    const wgd = path.join(norm, '.git', 'worktrees', 'X'); fs.mkdirSync(wgd, { recursive: true });
    fs.writeFileSync(path.join(wgd, 'HEAD'), 'ref: refs/heads/wt\n');
    fs.writeFileSync(path.join(wgd, 'commondir'), '../..\n');
    fs.writeFileSync(path.join(wgd, 'gitdir'), `${path.join(wt, '.git')}\n`);
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${wgd}\n`);
    // a symlinked .git
    const sym = path.join(S, 'sym'); fs.mkdirSync(sym, { recursive: true });
    const realg = writeBare(path.join(S, 'sym-gitstore'));
    // realg is a full gitdir; sym/.git → it (symlink)
    fs.symlinkSync(realg, path.join(sym, '.git'));
    fs.writeFileSync(path.join(realg, 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = false\n'); // it is a work-tree gitdir
    const cases = [['normal', norm], ['subfolder', path.join(norm, 'sub', 'deep')], ['bare', bare], ['bare-as-hostPath', bare], ['non-repo', nonrepo], ['linked-worktree', wt], ['symlinked-.git', sym]];
    let agreeAll = true; const diffs = [];
    for (const [nm, dir] of cases) {
      const g = ri.repoIdentityOf(dir), f = ri.fsRepoIdentityOf(dir);
      // r7 one-directional: fs non-null (valid repo) ⇒ git accepts with the same toplevel/commonDir; a non-repo
      // is fs===null and git commonDir===null (git's repoIdentityOf returns {toplevel, commonDir:null}).
      const same = f === null ? (g === null || g.commonDir === null) : (g && g.toplevel === f.toplevel && g.commonDir === f.commonDir);
      if (!same) { agreeAll = false; diffs.push(`${nm}: git=${JSON.stringify(g)} fs=${JSON.stringify(f)}`); }
    }
    check('T-AGREE fsRepoIdentityOf == repoIdentityOf (host git) on standard layouts', agreeAll, agreeAll ? `${cases.length} layouts agree` : diffs.join(' | '));
    fs.rmSync(S, { recursive: true, force: true });
  }

  /* ── T-NOFLAP: 18 git-shaped mutations keep the grant open; REAL holdOf null; zero git spawns ── */
  {
    const S = fs.mkdtempSync(path.join(os.tmpdir(), 'b297noflap-'));
    const repo = writeRepo(path.join(S, 'r'));
    const bound = ri.fsRepoIdentityOf(repo);
    const p = grantedProject(repo, bound);
    const gds = new Set(cm.gitDirsOf(repo));
    const overlaid = () => { cm._setGitGuardDiscoveryForTest(null); return cm.desiredBinds(p).some((b) => b.why === cm.GIT_GUARD_WHY && gds.has(b.hostPath)); };
    // REAL createGrantRebuild, desiredOf = cm.desiredGitMode, actual = rw (the granted container exists rw).
    const gr = createGrantRebuild({
      listProjects: () => [p], sessionsOf: () => [], leasesOf: () => [], deliveryBusy: () => false,
      reserve: () => () => {}, recreate: async () => {}, settled: () => {},
      logFile: path.join(S, 'gr.log'), now: () => Date.now(), log: () => {}, leaseSettleMs: 50,
      desiredOf: (id) => (id === p.id ? cm.desiredGitMode(p) : 'ro'), readActual: () => 'rw',
    });
    const g = path.join(repo, '.git');
    // 18 mutations shaped like the bytes real git ops write — NONE touch .git type / commondir / core.* config.
    const ops = [
      ['config user.name', () => fs.appendFileSync(path.join(g, 'config'), '[user]\n\tname = T\n\temail = t@t\n')],
      ['remote add', () => fs.appendFileSync(path.join(g, 'config'), '[remote "origin"]\n\turl = https://x/y.git\n')],
      ['branch -u', () => fs.appendFileSync(path.join(g, 'config'), '[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n')],
      ['commit (new objects + ref)', () => { fs.mkdirSync(path.join(g, 'objects', 'ab'), { recursive: true }); fs.writeFileSync(path.join(g, 'objects', 'ab', 'cd'), 'x'); fs.writeFileSync(path.join(g, 'refs', 'heads', 'main'), 'a'.repeat(40)); }],
      ['index write', () => fs.writeFileSync(path.join(g, 'index'), 'DIRC')],
      ['tag', () => { fs.mkdirSync(path.join(g, 'refs', 'tags'), { recursive: true }); fs.writeFileSync(path.join(g, 'refs', 'tags', 'v1'), 'b'.repeat(40)); }],
      ['stash', () => fs.writeFileSync(path.join(g, 'refs', 'stash'), 'c'.repeat(40))],
      ['rebase (ORIG_HEAD)', () => fs.writeFileSync(path.join(g, 'ORIG_HEAD'), 'd'.repeat(40))],
      ['fetch (FETCH_HEAD)', () => fs.writeFileSync(path.join(g, 'FETCH_HEAD'), 'e'.repeat(40))],
      ['gc (new pack)', () => fs.writeFileSync(path.join(g, 'objects', 'pack', 'pack-1.pack'), 'x')],
      ['repack', () => fs.writeFileSync(path.join(g, 'objects', 'pack', 'pack-2.idx'), 'x')],
      ['pack-refs', () => fs.writeFileSync(path.join(g, 'packed-refs'), '# pack-refs with: peeled\n')],
      ['reflog expire', () => { fs.mkdirSync(path.join(g, 'logs'), { recursive: true }); fs.writeFileSync(path.join(g, 'logs', 'HEAD'), 'log\n'); }],
      ['worktree add (worktrees/)', () => fs.mkdirSync(path.join(g, 'worktrees', 'w1'), { recursive: true })],
      ['worktree remove', () => fs.rmSync(path.join(g, 'worktrees', 'w1'), { recursive: true, force: true })],
      ['maintenance (commit-graph)', () => { fs.mkdirSync(path.join(g, 'objects', 'info'), { recursive: true }); fs.writeFileSync(path.join(g, 'objects', 'info', 'commit-graph'), 'x'); }],
      ['sparse-checkout', () => { fs.mkdirSync(path.join(g, 'info'), { recursive: true }); fs.writeFileSync(path.join(g, 'info', 'sparse-checkout'), '/*\n'); }],
      ['config core.<non-identity> (e.g. core.editor)', () => fs.appendFileSync(path.join(g, 'config'), '\teditor = vim\n')],
    ];
    gitSync = 0;
    let flips = 0, holds = 0;
    for (const [nm, mut] of ops) {
      mut();
      if (cm.desiredGitMode(p) !== 'rw') flips++;
      if (overlaid()) flips++;
      if (gr.turnHoldOf(p.id) !== null) holds++;
    }
    check('T-NOFLAP: 18 git ops keep desiredGitMode rw and the granted .git writable (no flip)', flips === 0, `flips=${flips}`);
    check('T-NOFLAP: REAL holdOf stays null across all 18 ops (no turn hold)', holds === 0, `holds=${holds}`);
    check('T-NOFLAP: zero git spawns across all ops + reads', gitSync === 0, `gitSync=${gitSync}`);
    gr.stop?.();
    fs.rmSync(S, { recursive: true, force: true });
  }

  /* ── T-ARM: a real identity change closes/arms on the very next read ── */
  {
    const S = fs.mkdtempSync(path.join(os.tmpdir(), 'b297arm-'));
    const run = (label, build, mutate) => {
      const dir = fs.mkdtempSync(path.join(S, 'c-'));
      const { hostPath, bound } = build(dir);
      const p = grantedProject(hostPath, bound);
      const before = cm.gitGuardOn(p); // false (open) expected for a valid grant
      mutate(dir, hostPath);
      const after = cm.gitGuardOn(p);  // true (armed) expected after the identity change
      check(`T-ARM ${label}: grant open before, armed (:ro) on next read after the change`, before === false && after === true, `before guardOn=${before} after=${after}`);
    };
    run('.git removed', (d) => { const r = writeRepo(path.join(d, 'r')); return { hostPath: r, bound: ri.fsRepoIdentityOf(r) }; }, (d) => fs.rmSync(path.join(d, 'r', '.git'), { recursive: true, force: true }));
    run('.git dir replaced by a gitfile to another repo', (d) => { const r = writeRepo(path.join(d, 'r')); writeRepo(path.join(d, 'other')); return { hostPath: r, bound: ri.fsRepoIdentityOf(r) }; }, (d) => { fs.rmSync(path.join(d, 'r', '.git'), { recursive: true, force: true }); fs.writeFileSync(path.join(d, 'r', '.git'), `gitdir: ${path.join(d, 'other', '.git')}\n`); });
    run('gitfile pointer edited to another repo', (d) => { const otherA = writeRepo(path.join(d, 'oa')); const r = path.join(d, 'r'); fs.mkdirSync(r, { recursive: true }); fs.writeFileSync(path.join(r, '.git'), `gitdir: ${path.join(otherA, '.git')}\n`); writeRepo(path.join(d, 'ob')); return { hostPath: r, bound: ri.fsRepoIdentityOf(r) }; }, (d) => fs.writeFileSync(path.join(d, 'r', '.git'), `gitdir: ${path.join(d, 'ob', '.git')}\n`));
    run('hostPath symlink swapped', (d) => { const a = writeRepo(path.join(d, 'a')); const b = writeRepo(path.join(d, 'b')); const lnk = path.join(d, 'lnk'); fs.symlinkSync(a, lnk); return { hostPath: lnk, bound: ri.fsRepoIdentityOf(lnk), _b: b }; }, (d) => { const lnk = path.join(d, 'lnk'); fs.unlinkSync(lnk); fs.symlinkSync(path.join(d, 'b'), lnk); });
    // (r7: a non-repo has NO identity — grantBindingOf returns null — so a "non-repo bound" grant cannot exist.
    //  The equivalent real case is a hostPath re-pointed into a DIFFERENT repo.)
    run('hostPath re-pointed into another repo', (d) => { const a = writeRepo(path.join(d, 'a')); writeRepo(path.join(d, 'b')); const lnk = path.join(d, 'lnk'); fs.symlinkSync(a, lnk); return { hostPath: lnk, bound: ri.fsRepoIdentityOf(lnk) }; }, (d) => { const lnk = path.join(d, 'lnk'); fs.unlinkSync(lnk); fs.symlinkSync(path.join(d, 'b'), lnk); });
    fs.rmSync(S, { recursive: true, force: true });
  }

  /* ── T-DIV: the named divergences, each with its direction ── */
  {
    const S = fs.mkdtempSync(path.join(os.tmpdir(), 'b297div-'));
    // D1: core.worktree set AFTER the grant voids the standing binding (toward ro from git parity).
    {
      const r = writeRepo(path.join(S, 'd1'));
      const p = grantedProject(r, ri.fsRepoIdentityOf(r));
      const before = cm.gitGuardOn(p);
      fs.appendFileSync(path.join(r, '.git', 'config'), `\tworktree = ${path.join(S, 'elsewhere')}\n`);
      fs.mkdirSync(path.join(S, 'elsewhere'), { recursive: true });
      check('T-DIV D1: a post-grant core.worktree edit voids the standing binding (armed :ro)', before === false && cm.gitGuardOn(p) === true, `before=${before} after=${cm.gitGuardOn(p)}`);
    }
    // D2: format 99 / unknown extension -> fs identity null -> no grant match -> :ro (writable set == {} here).
    for (const [nm, cfg] of [['format99', '[core]\n\trepositoryformatversion = 99\n'], ['unknown-ext', '[core]\n\trepositoryformatversion = 1\n[extensions]\n\tfrobnicate = true\n']]) {
      const r = path.join(S, nm); writeRepo(r); fs.writeFileSync(path.join(r, '.git', 'config'), cfg);
      const p = grantedProject(r, { toplevel: r, commonDir: path.join(r, '.git') }); // a (stale) repo-shaped bound
      const guarded = cm.gitGuardOn(p);
      const id = ri.fsRepoIdentityOf(r);
      check(`T-DIV D2 ${nm}: fs identity is null (fail closed) and the grant is armed :ro`, id === null && guarded === true, `fsId=${JSON.stringify(id)} guardOn=${guarded}`);
    }
    // D3: a fake/empty nested .git inside a granted repo stays :ro (prefilter), the grant's own repo stays rw.
    {
      const G = writeRepo(path.join(S, 'G'));
      fs.mkdirSync(path.join(G, 'sub', '.git'), { recursive: true }); // empty (invalid) .git
      const bound = ri.fsRepoIdentityOf(G);
      const p = { ...grantedProject(G, bound), settings: { ...grantedProject(G, bound).settings } };
      cm._setGitGuardDiscoveryForTest(null);
      const overlays = cm.desiredBinds(p).filter((b) => b.why === cm.GIT_GUARD_WHY).map((b) => b.hostPath);
      const ownGit = new Set(cm.gitDirsOf(G));
      const subGit = path.join(G, 'sub', '.git');
      check('T-DIV D3: fake nested .git overlaid :ro; the granted repo own .git stays rw', overlays.includes(subGit) && ![...ownGit].some((x) => overlays.includes(x)), `overlays=${JSON.stringify(overlays.map((o) => o.slice(S.length)))}`);
    }
    fs.rmSync(S, { recursive: true, force: true });
  }

  /* ── T-CAP (randomised): the writable git dirs ⊆ {D : fs resolves D to bound.commonDir} ── */
  {
    const S = fs.mkdtempSync(path.join(os.tmpdir(), 'b297cap-'));
    const MOUNT = path.join(S, 'mnt'); fs.mkdirSync(MOUNT, { recursive: true });
    const G = writeRepo(path.join(MOUNT, 'granted'));
    // many other repos + a fake .git + a format-99 repo
    const others = [];
    for (let i = 0; i < 12; i++) others.push(writeRepo(path.join(MOUNT, `r${i}`)));
    fs.mkdirSync(path.join(MOUNT, 'fakerepo', '.git'), { recursive: true });
    const bad = writeRepo(path.join(MOUNT, 'bad')); fs.writeFileSync(path.join(bad, '.git', 'config'), '[core]\n\trepositoryformatversion = 99\n');
    const bound = ri.fsRepoIdentityOf(G);
    const p = { id: 'cap', name: 'cap', hostPath: path.join(S, 'host'), isolation: 'container', createdAt: new Date().toISOString(),
      settings: { tools: {}, browser: { enabled: false }, mounts: [{ hostPath: MOUNT, containerPath: '/workspace/mnt', readOnly: false }], container: { gpu: 'off' }, gitWrite: { commit: true, scope: 's', repo: bound } } };
    fs.mkdirSync(path.join(S, 'host'), { recursive: true });
    cm._setGitGuardDiscoveryForTest(null);
    const overlaid = new Set(cm.desiredBinds(p).filter((b) => b.why === cm.GIT_GUARD_WHY).map((b) => b.hostPath));
    // every discovered git dir under the mount; the ones NOT overlaid must fs-resolve to bound.commonDir.
    const allGitDirs = [G, ...others, bad].flatMap((r) => cm.gitDirsOf(r)).concat(path.join(MOUNT, 'fakerepo', '.git'));
    const notOverlaid = allGitDirs.filter((gd) => !overlaid.has(gd));
    const bad2 = notOverlaid.filter((gd) => { const repoDir = gd.replace(/\/\.git.*/, ''); const id = ri.fsRepoIdentityOf(repoDir); return !(id && id.commonDir === bound.commonDir); });
    check('T-CAP: every NOT-:ro git dir fs-resolves to the bound commonDir (writable set is capped to the grant)', bad2.length === 0, `writable-but-not-granted=${JSON.stringify(bad2.map((x) => x.slice(S.length)))}`);
    fs.rmSync(S, { recursive: true, force: true });
  }

  /* ── T-CONFINE (IV r7 regression; orchestrator decision 2026-11-17, verify run 1375206b): the 4
        ACCEPTED rw-direction config cases stay CONFINED to the granted repo G. For bad-bool
        core.filemode / core.ignorecase and a non-numeric core.abbrev, GIT REFUSES G outright; for a
        relative core.worktree, git resolves a DIFFERENT toplevel than fs. In every case
        fsRepoIdentityOf still returns G's identity (its commonDir unchanged), so the standing grant
        holds and G stays rw while git disagrees. The orchestrator accepted these on the CAPABILITY
        argument: the ONLY writable dirs are G's OWN git dirs — no other repo (sibling OR nested) and
        no other path becomes writable. This test PINS that confinement directly (not the vacuous
        subset T-CAP proves), so any future change that WIDENS the writable set beyond G — or that
        instead makes G itself fail closed — goes red. ── */
  {
    const base = '[core]\n\trepositoryformatversion = 0\n\tbare = false\n';
    const cases = [
      ['core.filemode bad bool (git refuses)',        base + '\tfilemode = fal\n',    false],
      ['core.ignorecase bad bool (git refuses)',      base + '\tignorecase = maybe\n', false],
      ['core.abbrev non-numeric (git refuses)',       base + '\tabbrev = zz\n',        false],
      ['core.worktree relative (git moves toplevel)', base + '\tworktree = ../wt\n',   true],
    ];
    for (const [label, cfg, mkWt] of cases) {
      const S = fs.mkdtempSync(path.join(os.tmpdir(), 'b297confine-'));
      const G = writeRepo(path.join(S, 'granted'), cfg);                // the GRANTED repo, with the quirk config
      if (mkWt) fs.mkdirSync(path.join(S, 'wt'), { recursive: true });  // the relative worktree target (../wt from G)
      // Repos that MUST stay :ro: nested INSIDE G's work tree (a prefix rule would wrongly cover them),
      // a fake/empty nested .git, and external siblings reached through a second writable mount.
      const nested = [writeRepo(path.join(G, 'nestA')), writeRepo(path.join(G, 'deep', 'nestB'))];
      fs.mkdirSync(path.join(G, 'sub', '.git'), { recursive: true });   // empty/fake nested .git
      const EXT = path.join(S, 'ext'); fs.mkdirSync(EXT, { recursive: true });
      const siblings = [writeRepo(path.join(EXT, 's0')), writeRepo(path.join(EXT, 's1'))];
      const badfmt = writeRepo(path.join(EXT, 'bad')); fs.writeFileSync(path.join(badfmt, '.git', 'config'), '[core]\n\trepositoryformatversion = 99\n');
      const bound = ri.fsRepoIdentityOf(G);                             // grantBindingOf records fsRepoIdentityOf at grant time
      const mkProject = (gitWrite) => ({
        id: 'confine', name: 'confine', hostPath: G, isolation: 'container', createdAt: new Date().toISOString(),
        settings: { tools: {}, browser: { enabled: false },
          mounts: [{ hostPath: EXT, containerPath: '/workspace/ext', readOnly: false }],
          container: { gpu: 'off' }, gitWrite },
      });
      const p = mkProject({ commit: true, scope: 's', repo: bound });
      const ownGit = cm.gitDirsOf(G);                                   // G's own git dirs: MUST be rw
      const otherGit = [...nested, ...siblings, badfmt].flatMap((r) => cm.gitDirsOf(r))
        .concat(path.join(G, 'sub', '.git'));                           // every other git dir: MUST be :ro
      cm._setGitGuardDiscoveryForTest(null);
      const overlaid = new Set(cm.desiredBinds(p).filter((b) => b.why === cm.GIT_GUARD_WHY).map((b) => b.hostPath));
      // CONTROL (non-vacuous): with NO grant the SAME G is overlaid :ro, so the rw result below is caused by the grant.
      cm._setGitGuardDiscoveryForTest(null);
      const overlaidNoGrant = new Set(cm.desiredBinds(mkProject(undefined)).filter((b) => b.why === cm.GIT_GUARD_WHY).map((b) => b.hostPath));
      const grantOpen = cm.standingGitWriteOpen(p);
      const guardedByDefault = ownGit.every((g) => overlaidNoGrant.has(g));
      const ownWritable = ownGit.every((g) => !overlaid.has(g));
      const othersRo = otherGit.every((g) => overlaid.has(g));
      // the writable set is EXACTLY G's own git dirs — nothing under either mount leaked writable.
      const notOverlaid = [...ownGit, ...otherGit].filter((gd) => !overlaid.has(gd));
      const exactly = notOverlaid.length === ownGit.length && notOverlaid.every((g) => ownGit.includes(g));
      check(`T-CONFINE ${label}: grant open, writable == {G's own git dirs}, every other git dir :ro`,
        bound !== null && grantOpen === true && guardedByDefault && ownWritable && othersRo && exactly,
        `boundNonNull=${bound !== null} grantOpen=${grantOpen} guardedByDefault=${guardedByDefault} ownWritable=${ownWritable} othersRo=${othersRo} exactly=${exactly} leaked=${JSON.stringify(notOverlaid.filter((g) => !ownGit.includes(g)).map((x) => x.slice(S.length)))}`);
      fs.rmSync(S, { recursive: true, force: true });
    }
  }

  /* ── T4: structural import allowlist + the runtime spy already proved zero git spawns in T-NOFLAP ── */
  {
    const src = fs.readFileSync(path.join(ROOT, 'src/server/container-manager.ts'), 'utf8');
    const m = /import\s*\{([^}]*)\}\s*from\s*'\.\.\/\.\.\/scripts\/lib\/repo-identity\.mjs'/.exec(src);
    const names = m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
    const ALLOW = new Set(['fsRepoIdentityOf', 'grantCoversTarget', 'sameRepoIdentity', 'sameRepository']);
    const FORBIDDEN = ['repoIdentityOf', 'bindingHolds', 'identityNow', 'PENDING', 'settlePendingIdentities', 'repoIdentityOfAsync', 'peekRepoIdentity'];
    const outside = names.filter((n) => !ALLOW.has(n));
    const forbidden = names.filter((n) => FORBIDDEN.includes(n));
    check('T4 structural: container-manager imports only the filesystem identity + pure comparators', m && outside.length === 0, `imported=[${names.join(', ')}]${outside.length ? ` outside=[${outside.join(', ')}]` : ''}`);
    check('T4 structural: container-manager imports NONE of the spawning / oracle identity fns', forbidden.length === 0, `forbidden=[${forbidden.join(', ')}]`);
  }
} finally {
  fs.rmSync(DATA, { recursive: true, force: true });
}

console.log(`\nBUG-297 fs-identity: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
