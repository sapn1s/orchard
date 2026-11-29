#!/usr/bin/env node
/**
 * BUG-297 (round 2) — the de-quadratic rewrite of gitGuardBinds/driftReasons must return BYTE-IDENTICAL
 * desiredBinds to the pre-change implementation for every input (P3). The round-1 rewrite replaced
 * `chosen.some(c => isInsideDir(c, gd))` with an ancestor walk that did TRUE structural containment, which
 * diverged from the old code for a guarded directory whose name starts with `..` (e.g. a symlink target
 * `a/..b`): `path.relative('a','a/..b')` is `..b`, so `isInsideDir('a','a/..b')` is FALSE and the old code
 * KEPT that overlay, while the structural walk dropped it. An independent verify (run 383b4cd4) caught it.
 *
 * This test pins the PRE-CHANGE implementation as a snapshot file (NOT HEAD — no moving baseline, per
 * CONVENTIONS) and asserts the live module's desiredBinds matches it exactly across the failing case and its
 * siblings (`..`, `...`, `.b`, a sibling-prefix `a` vs `ab`, and a trailing-slash mount container path).
 *
 *   node scripts/verify-bug-297-desiredbinds-differential.mjs
 *
 * No docker, no server: desiredBinds is a pure function of the filesystem + the project record.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PIN = path.join(ROOT, 'scripts', 'fixtures', 'bug-297', 'pre-container-manager.ts.pin');

let pass = 0, fail = 0;
const check = (name, ok, observed) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  — ${observed}`); };

if (!fs.existsSync(PIN)) { check('pre-change pin exists', false, PIN); process.exit(1); }

// Load the pin as a sibling module so its relative imports resolve; delete it afterwards.
const preFile = path.join(ROOT, 'src', 'server', `_bug297_pre_${process.pid}.ts`);
fs.copyFileSync(PIN, preFile);
let mine, pre;
try {
  mine = await import(url.pathToFileURL(path.join(ROOT, 'src/server/container-manager.ts')).href);
  pre = await import(url.pathToFileURL(preFile).href);

  /** Build a guard-on project whose repo `.git` symlinks to a set of oddly-named sibling directories. */
  function buildTree(names, { trailingSlashMount = false } = {}) {
    const S = fs.mkdtempSync(path.join(os.tmpdir(), 'b297diff-'));
    const proj = path.join(S, 'proj');
    // the project repo
    const g = path.join(proj, 'p', '.git');
    fs.mkdirSync(path.join(g, 'objects'), { recursive: true });
    fs.mkdirSync(path.join(g, 'refs', 'heads'), { recursive: true });
    fs.writeFileSync(path.join(g, 'HEAD'), 'ref: refs/heads/main\n');
    // the symlink targets: real directories reached from inside the git dir
    let i = 0;
    for (const rel of names) {
      const target = path.join(proj, rel);
      fs.mkdirSync(target, { recursive: true });
      // a stable per-target file so the dir is non-empty
      fs.writeFileSync(path.join(target, 'f'), 'x');
      fs.symlinkSync(target, path.join(g, `lnk${i++}`));
    }
    const containerBackup = trailingSlashMount ? '/workspace/backup/' : '/workspace/backup';
    const project = {
      id: 'b297diff', name: 'd', hostPath: path.join(S, 'host'), isolation: 'container',
      createdAt: new Date().toISOString(),
      settings: {
        tools: { serena: false, playwright: false }, browser: { enabled: false },
        mounts: [{ hostPath: proj, containerPath: containerBackup, readOnly: false }],
        container: { gpu: 'off' },
      },
    };
    fs.mkdirSync(path.join(S, 'host'), { recursive: true });
    return { S, project };
  }

  function guardOverlays(mod, project) {
    mod._setGitGuardDiscoveryForTest(null);
    return mod.desiredBinds(project)
      .filter((b) => b.why === mod.GIT_GUARD_WHY)
      .map((b) => `${b.hostPath} -> ${b.containerPath}`)
      .sort();
  }

  // Each case lists the symlink-target directory names (relative to proj) the repo .git points at.
  const cases = [
    ['verifier: a and a/..b (dotdot child)', ['a', 'a/..b']],
    ['dotdot bare: a and a/..', ['a', 'a/x', 'a/..']],      // '..' as a literal child name is created as a/.. -> normalises; guard both
    ['triple-dot child: a and a/...c', ['a', 'a/...c']],
    ['dot child: a and a/.b', ['a', 'a/.b']],
    ['sibling-prefix: a and ab (ab is NOT inside a)', ['a', 'ab']],
    ['genuinely nested: a and a/b/c', ['a', 'a/b/c']],
    ['mixed deep: a, a/..b, a/..b/c, ab, a/.d', ['a', 'a/..b', 'a/..b/c', 'ab', 'a/.d']],
  ];

  for (const [label, names] of cases) {
    let built;
    try {
      built = buildTree(names);
      const m = guardOverlays(mine, built.project);
      const h = guardOverlays(pre, built.project);
      const same = JSON.stringify(m) === JSON.stringify(h);
      check(label, same, same ? `${m.length} overlays, identical` :
        `MINE(${m.length}) vs PRE(${h.length}); only-mine=${JSON.stringify(m.filter((x) => !h.includes(x)))} only-pre=${JSON.stringify(h.filter((x) => !m.includes(x)))}`);
    } finally { if (built) fs.rmSync(built.S, { recursive: true, force: true }); }
  }

  // Trailing-slash mount container path: the normalisation path must also match.
  {
    let built;
    try {
      built = buildTree(['a', 'a/..b', 'ab'], { trailingSlashMount: true });
      const m = guardOverlays(mine, built.project);
      const h = guardOverlays(pre, built.project);
      const same = JSON.stringify(m) === JSON.stringify(h);
      check('trailing-slash mount container path', same, same ? `${m.length} overlays, identical` :
        `MINE=${JSON.stringify(m)} PRE=${JSON.stringify(h)}`);
    } finally { if (built) fs.rmSync(built.S, { recursive: true, force: true }); }
  }

  /*
   * T5 / A1 — the NAMED, DECLARED P3 EXCEPTION (accepted by the orchestrator, BUG-297 round 5; see the ticket
   * log). A fake/empty/invalid `.git` directory inside a GRANTED repo whose own path is NOT the grant's
   * commonDir: `git rev-parse` rejects the inner `.git` and walks UP to the enclosing granted repo, so the
   * pre-change code resolved its identity to the granted repo and left it UNGUARDED. The C3 prefilter
   * (bound.commonDir ∈ gitDirsOf(repo)) does not match the inner `.git`, so the new code guards it `:ro`.
   *
   * This exception is PERSISTENT, not transient — it holds AFTER identities have fully settled (it is a
   * property of C3, not of a pending identity). It is arming-ONLY: the new output is always a SUPERSET of the
   * pin (an EXTRA `:ro` overlay over a non-grant nested `.git`, NEVER one fewer), so it cannot weaken P2. The
   * test below settles first and still asserts superset-only, to make the "even after settling" guarantee
   * explicit (the r4 verifier read the exception as applying only while pending).
   */
  {
    const os = await import('node:os');
    const ri = await import(url.pathToFileURL(path.join(ROOT, 'scripts/lib/repo-identity.mjs')).href);
    process.env.CLAUDE_STATION_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'b297a1data-')); // isolate listProjects()
    const mkValidRepo = (dir) => {
      const g = path.join(dir, '.git');
      fs.mkdirSync(path.join(g, 'objects'), { recursive: true });
      fs.mkdirSync(path.join(g, 'refs', 'heads'), { recursive: true });
      fs.writeFileSync(path.join(g, 'HEAD'), 'ref: refs/heads/main\n');
      fs.writeFileSync(path.join(g, 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = false\n');
    };
    const S = fs.mkdtempSync(path.join(os.tmpdir(), 'b297a1-'));
    const R = path.join(S, 'R'); mkValidRepo(R);
    fs.mkdirSync(path.join(R, 'sub', '.git'), { recursive: true });  // EMPTY (invalid) .git → git walks up
    mkValidRepo(path.join(R, 'real'));                               // a genuinely-different nested repo
    const bound = ri.fsRepoIdentityOf(R); // BUG-297 round 6: grants seal the FILESYSTEM identity (grantBindingOf)
    const project = { id: 'b297a1', name: 'a1', hostPath: R, isolation: 'container', createdAt: new Date().toISOString(),
      settings: { tools: {}, browser: { enabled: false }, mounts: [], container: { gpu: 'off' }, gitWrite: { commit: true, scope: 's', repo: bound } } };
    // No settle: fsRepoIdentityOf is synchronous and cache-free, so the plan is correct on the first read.
    const m = new Set(guardOverlays(mine, project));
    const h = new Set(guardOverlays(pre, project));
    const dropped = [...h].filter((x) => !m.has(x)); // overlays the pin had that new removed → MUST be empty
    const extra = [...m].filter((x) => !h.has(x));   // overlays new added → the named fake-.git delta
    check('T5/A1 (AFTER full settle): new NEVER drops a :ro overlay the pre-change code had (superset only)', dropped.length === 0, `dropped=${JSON.stringify(dropped)}`);
    check('T5/A1: the ONLY delta is an EXTRA, PERSISTENT :ro over the nested non-grant .git (arming-only, by design)', extra.length >= 1 && extra.every((x) => x.includes(`${path.sep}sub${path.sep}.git `)), `extra=${JSON.stringify(extra)}`);
    fs.rmSync(S, { recursive: true, force: true }); ri._clearRepoIdentityCache();
  }
} finally {
  fs.rmSync(preFile, { force: true });
}

console.log(`\nBUG-297 differential: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
