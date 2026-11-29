#!/usr/bin/env node
/**
 * BUG-297 round 4 — T3 (liveness, all grant kinds at 3,000 repos) + T4b (the sync-git-spawn spy with its
 * non-vacuity check, and a constant docker-spawn count across repo counts).
 *
 * The incident: a writable mount of thousands of repos made one `desiredBinds` pass (the drift oracle, hit
 * every ~3s) outrun the 3s poll because it resolved every repo's identity with SYNCHRONOUS `git rev-parse`.
 * P1 broke three times through three entry points (ungranted, timed-grant, standing-grant) — all one sync
 * identity read. The redesign routes every grant identity question through a filesystem-only `fsRepoIdentityOf`.
 *
 *   node scripts/verify-bug-297-liveness.mjs [--repos 3000] [--max-stall-ms 1000]
 *
 * Synthetic (the real backup drive is the user's); repos sit one level below snapshot dirs, like the report.
 */
import { createRequire, syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? Number(process.argv[i + 1]) : d; };
const N = arg('--repos', 3000);
const MAX_STALL_MS = arg('--max-stall-ms', 1000);

let pass = 0, fail = 0;
const check = (name, ok, observed) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  — ${observed}`); };

// ── T4b: spy on the SYNCHRONOUS child_process entry points BEFORE importing the modules, so their imported
// bindings resolve to the wrapped versions (syncBuiltinESMExports re-points the builtin's ESM exports). ──
const require = createRequire(import.meta.url);
const cp = require('node:child_process');
let gitSync = 0, dockerSync = 0;
const isBin = (c, name) => { const s = String(c); return s === name || s.endsWith(`/${name}`); };
const spy = (orig) => function (cmd, ...rest) { if (isBin(cmd, 'git')) gitSync++; if (isBin(cmd, 'docker')) dockerSync++; return orig.call(this, cmd, ...rest); };
cp.spawnSync = spy(cp.spawnSync);
cp.execFileSync = spy(cp.execFileSync);
cp.execSync = spy(cp.execSync);
syncBuiltinESMExports();

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'b297data-'));
process.env.CLAUDE_STATION_DATA = DATA;
const cm = await import(url.pathToFileURL(path.join(ROOT, 'src/server/container-manager.ts')).href);
const ri = await import(url.pathToFileURL(path.join(ROOT, 'scripts/lib/repo-identity.mjs')).href);

function mkRepo(dir) {
  const g = path.join(dir, '.git');
  fs.mkdirSync(path.join(g, 'objects'), { recursive: true });
  fs.mkdirSync(path.join(g, 'refs', 'heads'), { recursive: true });
  fs.writeFileSync(path.join(g, 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(g, 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = false\n');
}
function buildMount(dir, n) { for (let i = 0; i < n; i++) { const d = path.join(dir, `snap-${Math.floor(i / 50)}`, `repo-${i}`); fs.mkdirSync(d, { recursive: true }); mkRepo(d); } }

/** Build a project of the given grant kind over a mount of `n` repos (plus, for standing-repo, one covered repo). */
function makeFixture(kind, n) {
  const S = fs.mkdtempSync(path.join(os.tmpdir(), `b297-${kind}-`));
  const HOST = path.join(S, 'host'); mkRepo(HOST);
  const MOUNT = path.join(S, 'backup'); fs.mkdirSync(MOUNT, { recursive: true });
  buildMount(MOUNT, n);
  const covered = path.join(MOUNT, 'granted'); mkRepo(covered);
  const base = {
    id: `b297-${kind}`, name: kind, hostPath: HOST, isolation: 'container', createdAt: new Date().toISOString(),
    settings: { tools: { serena: false, playwright: false }, browser: { enabled: false },
      mounts: [{ hostPath: MOUNT, containerPath: '/workspace/backup', readOnly: false }], container: { gpu: 'off' } },
  };
  let cleanupGrant = () => {};
  if (kind === 'ungranted') { /* nothing */ }
  else if (kind === 'timed') { cm.setTimedGrantSource(() => true); cm.setTimedGrantBindingSource(() => null); cleanupGrant = () => { cm.setTimedGrantSource(null); cm.setTimedGrantBindingSource(null); }; }
  else if (kind === 'standing-repo') { const bound = ri.repoIdentityOf(covered); ri._clearRepoIdentityCache(); base.settings.gitWrite = { commit: true, scope: 's', repo: bound }; base.hostPath = covered; }
  else if (kind === 'standing-nonrepo') { const nonrepo = path.join(S, 'data'); fs.mkdirSync(nonrepo); const bound = ri.repoIdentityOf(nonrepo); ri._clearRepoIdentityCache(); base.settings.gitWrite = { commit: true, scope: 's', repo: bound }; base.hostPath = nonrepo; }
  else if (kind === 'release') { base.settings.gitWrite = { commit: true, scope: 's', release: { opt_in: true }, repo: ri.repoIdentityOf(covered) }; ri._clearRepoIdentityCache(); }
  return { S, project: base, covered, cleanupGrant };
}

async function maxStallOf(project, cold) {
  if (cold) { cm._setGitGuardDiscoveryForTest(null); ri._clearRepoIdentityCache(); }
  let maxLag = 0, last = process.hrtime.bigint();
  const iv = setInterval(() => { const now = process.hrtime.bigint(); const lag = Number(now - last) / 1e6 - 10; if (lag > maxLag) maxLag = lag; last = now; }, 10);
  await new Promise((r) => setTimeout(r, 40));
  last = process.hrtime.bigint();
  cm.desiredBinds(project);
  await new Promise((r) => setTimeout(r, 40));
  clearInterval(iv);
  return maxLag;
}

try {
  /* ── T4b non-vacuity: the spy MUST catch a synchronous git spawn (the r3 behaviour) ── */
  {
    const { S, covered } = makeFixture('ungranted', 1);
    gitSync = 0;
    ri._clearRepoIdentityCache();
    ri.repoIdentityOf(covered);                 // the SYNC path still used by host-hook/route callers
    check('T4b non-vacuity: the spy catches a synchronous git spawn (proves it is live)', gitSync > 0, `gitSync=${gitSync} after a direct repoIdentityOf`);
    fs.rmSync(S, { recursive: true, force: true });
  }

  /* ── T3: every grant kind at N repos — max stall under budget, no synchronous git spawn ── */
  for (const kind of ['ungranted', 'timed', 'standing-repo', 'standing-nonrepo', 'release']) {
    const fx = makeFixture(kind, N);
    try {
      gitSync = 0;
      const cold = await maxStallOf(fx.project, true);
      const warm = await maxStallOf(fx.project, false);
      check(`T3 ${kind}: cold pass stall < ${MAX_STALL_MS}ms`, cold < MAX_STALL_MS, `${cold.toFixed(0)}ms`);
      check(`T3 ${kind}: warm pass stall < ${MAX_STALL_MS}ms`, warm < MAX_STALL_MS, `${warm.toFixed(0)}ms`);
      check(`T3 ${kind}: ZERO synchronous git spawns across cold+warm passes`, gitSync === 0, `gitSync=${gitSync}`);
      // Every non-covered repo under the mount is guarded :ro (the grant covers at most its own repo).
      cm._setGitGuardDiscoveryForTest(null);
      const guards = cm.desiredBinds(fx.project).filter((b) => b.why === cm.GIT_GUARD_WHY && b.readOnly).length;
      check(`T3 ${kind}: non-covered repos guarded (overlays >= ${N})`, guards >= N, `guards=${guards}`);
    } finally { fx.cleanupGrant(); cm._setGitGuardDiscoveryForTest(null); ri._clearRepoIdentityCache(); fs.rmSync(fx.S, { recursive: true, force: true }); }
  }

  /* ── T4b: the MOUNT-SCALING function (desiredBinds) spawns ZERO docker at any repo count (docker is
   *        O(projects), from inspect/exec, never from mount content — A8). ── */
  {
    const measure = (n) => { const fx = makeFixture('ungranted', n); cm._setGitGuardDiscoveryForTest(null); dockerSync = 0; cm.desiredBinds(fx.project); const c = dockerSync; fx.cleanupGrant(); fs.rmSync(fx.S, { recursive: true, force: true }); return c; };
    const d10 = measure(10); const d1000 = measure(1000);
    check('T4b desiredBinds spawns zero docker, independent of repo count', d10 === 0 && d1000 === 0, `docker spawns: 10 repos=${d10}, 1000 repos=${d1000}`);
  }
} finally {
  fs.rmSync(DATA, { recursive: true, force: true });
}

console.log(`\nBUG-297 liveness/spy (${N} repos): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
