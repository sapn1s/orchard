#!/usr/bin/env node
/**
 * verify-bug-272.mjs — onboard installs the ARCH-023 pre-push hook; + the
 * `install-hooks --all-registered` one-shot repair. Needs real git writes in
 * throwaway scratch repos, so run it CONFINED (the host refuses scratch git):
 *
 *   npm run confined -- node scripts/verify-bug-272.mjs
 *
 * Properties:
 *   P0 [must-FAIL] a SYNTHESIZED pre-fix onboard.mjs (the hook-install call
 *       stripped — NOT HEAD) leaves a freshly-onboarded repo with no in-force
 *       pre-push hook: checkPrePushHook refuses.
 *   P1  the real onboard installs the hook: checkPrePushHook passes afterward,
 *       and the report names it `installed`.
 *   P2  re-onboarding is idempotent: reports `exists`, hook still in force.
 *   P3  a FOREIGN pre-push hook is NEVER overwritten — bytes unchanged, onboard
 *       surfaces a REFUSED line, checkPrePushHook still refuses.
 *   P4  core.hooksPath is honoured: the hook lands where git will run it.
 *   P5  a non-git target is a clean SKIP (no throw, onboard still succeeds).
 *   P6  --all-registered --dry-run reports which registered repos are missing /
 *       in force / refused / non-git, and writes NOTHING.
 *   P7  --all-registered (install) installs into the missing repos and reports
 *       each one it changed; afterward the dry-run is clean.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempScratch } from './lib/scratch.mjs';
import { installPrePushHook, checkPrePushHook, prePushHookPath, PRE_PUSH_MARKER } from './lib/pre-push-hook.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const onboardSrc = path.join(HERE, 'onboard.mjs');
const installHooks = path.join(HERE, 'install-hooks.mjs');
const NOREPLY = 'noreply@anthropic.com';

let pass = 0, fail = 0;
const cleanup = [];
function check(label, ok, detail) {
  if (ok) { console.log(`PASS: ${label}`); pass++; }
  else { console.log(`FAIL: ${label}${detail ? ` — ${detail}` : ''}`); fail++; }
}
const git = (dir, ...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
function newRepo(name) {
  const dir = mkdtempScratch(`bug272-${name}-`); cleanup.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', NOREPLY);
  git(dir, 'config', 'user.name', 'fixture');
  fs.writeFileSync(path.join(dir, 'README.md'), '# fixture\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

try {
  // ── environment probe: scratch git writes must work (confined) ──
  const probe = mkdtempScratch('bug272-probe-'); cleanup.push(probe);
  if (git(probe, 'init', '-q').status !== 0) {
    console.log('SKIP-ENV  scratch git writes are refused here — run: npm run confined -- node scripts/verify-bug-272.mjs');
    process.exit(0);
  }

  // Load the REAL onboard() and a SYNTHESIZED pre-fix copy (hook call stripped).
  const { onboard } = await import(pathToFileURL(onboardSrc).href);
  const srcText = fs.readFileSync(onboardSrc, 'utf8');
  const CALL = '  reports.push(installPushGateHook(resolved));';
  check('P0-setup the fix call site exists in onboard.mjs (to strip for the baseline)', srcText.includes(CALL));
  const prefixText = srcText.replace(CALL + '\n', '');
  check('P0-setup stripping the call changed the source', prefixText !== srcText);
  const prefixFile = path.join(HERE, '.verify-bug-272-prefix-onboard.mjs');
  cleanup.push(prefixFile);
  fs.writeFileSync(prefixFile, prefixText);
  const { onboard: onboardPrefix } = await import(pathToFileURL(prefixFile).href);

  // ── P0 [must-FAIL] pre-fix onboard leaves NO hook ──
  const a = newRepo('prefix');
  onboardPrefix(a, {});
  const ca = checkPrePushHook(a);
  check('P0 [must-FAIL] pre-fix onboard leaves NO in-force pre-push hook', ca.ok === false, `checkPrePushHook said ok=${ca.ok} (${ca.reason})`);

  // ── P1 real onboard installs the hook ──
  const b = newRepo('fixed');
  const rb = onboard(b, {});
  const cb = checkPrePushHook(b);
  check('P1 real onboard → checkPrePushHook PASSES', cb.ok === true, cb.reason);
  const hookReport = rb.find((r) => r.label === 'pre-push hook');
  check('P1 onboard report names the pre-push hook installed', !!hookReport && /^installed/.test(hookReport.status), JSON.stringify(hookReport));
  check('P1 the installed hook carries the ARCH-023 marker', fs.readFileSync(prePushHookPath(b), 'utf8').includes(PRE_PUSH_MARKER));

  // ── P2 idempotent re-onboard ──
  const rb2 = onboard(b, {});
  const hr2 = rb2.find((r) => r.label === 'pre-push hook');
  check('P2 re-onboard reports exists (idempotent), hook still in force', !!hr2 && /^exists/.test(hr2.status) && checkPrePushHook(b).ok, JSON.stringify(hr2));

  // ── P3 foreign hook never clobbered ──
  const c = newRepo('foreign');
  const foreignPath = prePushHookPath(c);
  fs.mkdirSync(path.dirname(foreignPath), { recursive: true });
  const FOREIGN = '#!/bin/sh\n# someone-elses-hook\nexit 0\n';
  fs.writeFileSync(foreignPath, FOREIGN, { mode: 0o755 });
  const rc = onboard(c, {});
  const hrc = rc.find((r) => r.label === 'pre-push hook');
  check('P3 foreign pre-push hook is left byte-for-byte unchanged', fs.readFileSync(foreignPath, 'utf8') === FOREIGN);
  check('P3 onboard surfaces a REFUSED line for the foreign hook', !!hrc && /^REFUSED/.test(hrc.status), JSON.stringify(hrc));
  check('P3 checkPrePushHook still refuses (foreign hook is not the gate)', checkPrePushHook(c).ok === false);

  // ── P4 core.hooksPath honoured ──
  const d = newRepo('hookspath');
  git(d, 'config', 'core.hooksPath', '.githooks');
  onboard(d, {});
  const expected = path.join(fs.realpathSync(d), '.githooks', 'pre-push');
  check('P4 hook installs at the core.hooksPath location git will run', checkPrePushHook(d).ok && prePushHookPath(d) === expected, `${prePushHookPath(d)} vs ${expected}`);

  // ── P5 non-git target is a clean skip ──
  // Use a real OS temp dir, not the scratch root: in the confined runner the
  // scratch root is nested inside /work (itself a git repo), so a scratch
  // "non-git" dir would resolve UP to /work/.git. A fresh os.tmpdir() dir is
  // outside any repo on both host and container.
  const mkNonGit = (name) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), name)); cleanup.push(d); return d; };
  const e = mkNonGit('bug272-nogit-');
  check('P5-setup the non-git fixture is genuinely outside any git repo', spawnSync('git', ['rev-parse', '--git-dir'], { cwd: e, stdio: 'ignore' }).status !== 0);
  let threw = false, re;
  try { re = onboard(e, {}); } catch (err) { threw = true; }
  const hre = re && re.find((r) => r.label === 'pre-push hook');
  check('P5 non-git target does not throw and reports SKIPPED', !threw && !!hre && /^SKIPPED/.test(hre.status), threw ? 'threw' : JSON.stringify(hre));

  // ── P6/P7 --all-registered repair over an isolated registry ──
  const dataDir = mkdtempScratch('bug272-data-'); cleanup.push(dataDir);
  const regMissing = newRepo('reg-missing');       // git repo, no hook → should be repaired
  const regHooked = newRepo('reg-hooked');          // already in force
  installPrePushHook(regHooked);
  const regForeign = newRepo('reg-foreign');         // foreign hook → refused
  const fp = prePushHookPath(regForeign);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, FOREIGN, { mode: 0o755 });
  const regNonGit = mkNonGit('bug272-reg-nongit-');
  const gonePath = path.join(dataDir, 'deleted-project');
  const registry = {
    version: 1,
    projects: [
      { id: '1', name: 'reg-missing', hostPath: regMissing },
      { id: '2', name: 'reg-hooked', hostPath: regHooked },
      { id: '3', name: 'reg-foreign', hostPath: regForeign },
      { id: '4', name: 'reg-nongit', hostPath: regNonGit },
      { id: '5', name: 'reg-gone', hostPath: gonePath },
    ],
  };
  fs.writeFileSync(path.join(dataDir, 'registry.json'), JSON.stringify(registry, null, 2));
  const env = { ...process.env, CLAUDE_STATION_DATA: dataDir };
  const runIH = (...a) => spawnSync('node', [installHooks, ...a], { encoding: 'utf8', env });

  const dry1 = runIH('--all-registered', '--dry-run');
  const dout = dry1.stdout + dry1.stderr;
  check('P6 dry-run exits 0 (report only)', dry1.status === 0, dout);
  check('P6 dry-run flags reg-missing as MISSING', /MISSING\s+reg-missing/.test(dout), dout);
  check('P6 dry-run shows reg-hooked in force', /in force\s+reg-hooked/.test(dout), dout);
  check('P6 dry-run flags reg-foreign as REFUSED', /REFUSED\s+reg-foreign/.test(dout), dout);
  check('P6 dry-run marks reg-nongit not-a-repo', /not-a-repo\s+reg-nongit/.test(dout), dout);
  check('P6 dry-run marks reg-gone dir-gone', /dir-gone\s+reg-gone/.test(dout), dout);
  check('P6 dry-run wrote NOTHING (reg-missing still has no in-force hook)', checkPrePushHook(regMissing).ok === false);

  const inst = runIH('--all-registered');
  const iout = inst.stdout + inst.stderr;
  check('P7 install mode reports reg-missing INSTALLED', /INSTALLED\s+reg-missing/.test(iout), iout);
  check('P7 reg-missing now has an in-force hook', checkPrePushHook(regMissing).ok === true);
  check('P7 reg-foreign still refused, left untouched', fs.readFileSync(fp, 'utf8') === FOREIGN && checkPrePushHook(regForeign).ok === false);
  check('P7 install mode exits 1 (a foreign hook remained unfixable)', inst.status === 1, `status=${inst.status}`);

  const dry2 = runIH('--all-registered', '--dry-run');
  check('P7 after repair the only MISSING/REFUSED left is the foreign repo', !/MISSING\s+reg-missing/.test(dry2.stdout) && /REFUSED\s+reg-foreign/.test(dry2.stdout), dry2.stdout);

  // ── P8 a repo whose hooks dir cannot be written is reported, not fatal ──
  // (independent-verify BUG-272: an uncaught ENOTDIR aborted --all-registered and
  // skipped every later repo.) core.hooksPath pointed at a regular FILE makes the
  // mkdir of the hooks dir throw ENOTDIR inside installPrePushHook.
  const makeBlocked = (name) => {
    const dir = newRepo(name);
    fs.writeFileSync(path.join(dir, 'blocker'), 'i am a file, not a dir\n');
    git(dir, 'config', 'core.hooksPath', 'blocker');
    return dir;
  };
  // onboard on a blocked repo: a loud FAILED line, no throw, onboard still returns.
  const blockedOnboard = makeBlocked('blocked-onboard');
  let obThrew = false, rob;
  try { rob = onboard(blockedOnboard, {}); } catch { obThrew = true; }
  const hrob = rob && rob.find((r) => r.label === 'pre-push hook');
  check('P8 onboard on a blocked hooks dir does not throw and reports FAILED (not SKIPPED)', !obThrew && !!hrob && /^FAILED/.test(hrob.status), obThrew ? 'threw' : JSON.stringify(hrob));

  // --all-registered: a blocked repo is reported FAILED, every OTHER missing repo
  // is still repaired, the process does not die, and it exits non-zero.
  const data2 = mkdtempScratch('bug272-data2-'); cleanup.push(data2);
  const blockedReg = makeBlocked('reg-blocked');
  const alsoMissing = newRepo('reg-also-missing');
  fs.writeFileSync(path.join(data2, 'registry.json'), JSON.stringify({
    version: 1,
    projects: [
      { id: '1', name: 'reg-blocked', hostPath: blockedReg },
      { id: '2', name: 'reg-also-missing', hostPath: alsoMissing },
    ],
  }));
  const inst2 = spawnSync('node', [installHooks, '--all-registered'], { encoding: 'utf8', env: { ...process.env, CLAUDE_STATION_DATA: data2 } });
  const i2 = inst2.stdout + inst2.stderr;
  check('P8 --all-registered does not die with an uncaught exception', !/throw|at installPrePushHook|ENOTDIR\n\s+at /.test(i2) && inst2.status !== null, i2.slice(-400));
  check('P8 --all-registered reports the blocked repo as FAILED', /FAILED\s+reg-blocked/.test(i2), i2);
  check('P8 --all-registered still repaired the other missing repo (reported + in force)', /INSTALLED\s+reg-also-missing/.test(i2) && checkPrePushHook(alsoMissing).ok === true, i2);
  check('P8 --all-registered exits non-zero when a repo was left unfixable', inst2.status === 1, `status=${inst2.status}`);

  // ── P9 a NON-EXECUTABLE foreign hook is REFUSED in BOTH dry-run and install ──
  // (independent-verify r2: checkPrePushHook returns "not executable" before the
  // marker check, so the dry-run used to mis-report it as MISSING while install
  // REFUSED it — a contradiction that hid a foreign hook.)
  const data3 = mkdtempScratch('bug272-data3-'); cleanup.push(data3);
  const regNoexecForeign = newRepo('reg-noexec-foreign');
  const nf = prePushHookPath(regNoexecForeign);
  fs.mkdirSync(path.dirname(nf), { recursive: true });
  fs.writeFileSync(nf, FOREIGN, { mode: 0o644 }); // NOT executable
  fs.writeFileSync(path.join(data3, 'registry.json'), JSON.stringify({
    version: 1, projects: [{ id: '1', name: 'reg-noexec-foreign', hostPath: regNoexecForeign }],
  }));
  const env3 = { ...process.env, CLAUDE_STATION_DATA: data3 };
  const d3dry = spawnSync('node', [installHooks, '--all-registered', '--dry-run'], { encoding: 'utf8', env: env3 });
  const d3inst = spawnSync('node', [installHooks, '--all-registered'], { encoding: 'utf8', env: env3 });
  check('P9 dry-run classifies a non-exec foreign hook as REFUSED (not MISSING)', /REFUSED\s+reg-noexec-foreign/.test(d3dry.stdout) && !/MISSING\s+reg-noexec-foreign/.test(d3dry.stdout), d3dry.stdout);
  check('P9 install run agrees: REFUSED, not overwritten', /REFUSED\s+reg-noexec-foreign/.test(d3inst.stdout) && fs.readFileSync(nf, 'utf8') === FOREIGN, d3inst.stdout);

  // ── P10 a plain dir nested inside an OUTER repo is never written into that repo ──
  const outer = newRepo('outer');
  const sub = path.join(outer, 'subproject');
  fs.mkdirSync(sub);
  const outerHook = path.join(fs.realpathSync(outer), '.git', 'hooks', 'pre-push');
  // onboard on the nested dir → SKIPPED (nested), outer repo untouched.
  const rsub = onboard(sub, {});
  const hrsub = rsub.find((r) => r.label === 'pre-push hook');
  check('P10 onboard on a nested dir reports SKIPPED (nested), does not write the outer repo', !!hrsub && /^SKIPPED \(nested/.test(hrsub.status) && !fs.existsSync(outerHook), JSON.stringify(hrsub));
  // --all-registered with the nested dir registered → reported `nested`, outer untouched.
  const data4 = mkdtempScratch('bug272-data4-'); cleanup.push(data4);
  fs.writeFileSync(path.join(data4, 'registry.json'), JSON.stringify({
    version: 1, projects: [{ id: '1', name: 'nested-proj', hostPath: sub }],
  }));
  const d4 = spawnSync('node', [installHooks, '--all-registered'], { encoding: 'utf8', env: { ...process.env, CLAUDE_STATION_DATA: data4 } });
  check('P10 --all-registered reports the nested dir as `nested`, not INSTALLED', /nested\s+nested-proj/.test(d4.stdout) && !/INSTALLED\s+nested-proj/.test(d4.stdout), d4.stdout);
  check('P10 --all-registered did NOT write a hook into the outer repo', !fs.existsSync(outerHook), outerHook);

  // ── P11 a correct Orchard hook that lost its exec bit is a REPORTED repair ──
  // (independent-verify r3: installPrePushHook chmods it back but returns
  // changed:false, so the sweep used to file it "in force" and hide the repair.)
  const p11onboard = newRepo('p11-onboard');
  installPrePushHook(p11onboard);                       // put our hook in force
  fs.chmodSync(prePushHookPath(p11onboard), 0o644);     // clear the exec bit
  const r11 = onboard(p11onboard, {});
  const h11 = r11.find((r) => r.label === 'pre-push hook');
  check('P11 onboard reports a chmod-only repair of our hook as installed (not exists)', !!h11 && /^installed/.test(h11.status) && checkPrePushHook(p11onboard).ok, JSON.stringify(h11));

  const data5 = mkdtempScratch('bug272-data5-'); cleanup.push(data5);
  const p11reg = newRepo('p11-reg');
  installPrePushHook(p11reg);
  fs.chmodSync(prePushHookPath(p11reg), 0o644);
  fs.writeFileSync(path.join(data5, 'registry.json'), JSON.stringify({
    version: 1, projects: [{ id: '1', name: 'p11-reg', hostPath: p11reg }],
  }));
  const env5 = { ...process.env, CLAUDE_STATION_DATA: data5 };
  const d5dry = spawnSync('node', [installHooks, '--all-registered', '--dry-run'], { encoding: 'utf8', env: env5 });
  const d5inst = spawnSync('node', [installHooks, '--all-registered'], { encoding: 'utf8', env: env5 });
  check('P11 dry-run flags the non-exec our-hook as MISSING (installable, not foreign)', /MISSING\s+p11-reg/.test(d5dry.stdout) && !/REFUSED\s+p11-reg/.test(d5dry.stdout), d5dry.stdout);
  check('P11 install run REPORTS the repair as INSTALLED (not "in force")', /INSTALLED\s+p11-reg/.test(d5inst.stdout) && checkPrePushHook(p11reg).ok, d5inst.stdout);

  // ── P12 a foreign hook the installer treats as "absent" is still NEVER clobbered ──
  // (independent-verify r4: installPrePushHook reads with try/catch and treats a
  // DANGLING SYMLINK or a NON-REGULAR entry as absent, then renames its hook over
  // it — destroying the user's foreign hook. The lstat-based guard refuses first.)
  const withForeignSymlink = (name) => {
    const dir = newRepo(name);
    const hp = prePushHookPath(dir);
    fs.mkdirSync(path.dirname(hp), { recursive: true });
    fs.symlinkSync('../../.husky/pre-push', hp); // dangling foreign symlink (husky-style)
    return { dir, hp };
  };
  const symOnboard = withForeignSymlink('sym-onboard');
  const rsym = onboard(symOnboard.dir, {});
  const hsym = rsym.find((r) => r.label === 'pre-push hook');
  const symStillThere = fs.lstatSync(symOnboard.hp).isSymbolicLink() && fs.readlinkSync(symOnboard.hp) === '../../.husky/pre-push';
  check('P12 onboard REFUSES a dangling foreign symlink and preserves it (no clobber)', !!hsym && /^REFUSED/.test(hsym.status) && symStillThere, JSON.stringify(hsym));

  // a DIRECTORY where the hook should be → REFUSED, not FAILED, left intact.
  const dirRepo = newRepo('dir-hook');
  const dhp = prePushHookPath(dirRepo);
  fs.mkdirSync(dhp, { recursive: true });
  fs.writeFileSync(path.join(dhp, 'keep'), 'x');
  const rdir = onboard(dirRepo, {});
  const hdir = rdir.find((r) => r.label === 'pre-push hook');
  check('P12 onboard REFUSES a non-regular (directory) hook entry and leaves it', !!hdir && /^REFUSED/.test(hdir.status) && fs.statSync(dhp).isDirectory() && fs.existsSync(path.join(dhp, 'keep')), JSON.stringify(hdir));

  // --all-registered: a dangling foreign symlink is REFUSED in dry-run AND install,
  // never overwritten, never reported INSTALLED.
  const data6 = mkdtempScratch('bug272-data6-'); cleanup.push(data6);
  const symReg = withForeignSymlink('sym-reg');
  fs.writeFileSync(path.join(data6, 'registry.json'), JSON.stringify({
    version: 1, projects: [{ id: '1', name: 'sym-reg', hostPath: symReg.dir }],
  }));
  const env6 = { ...process.env, CLAUDE_STATION_DATA: data6 };
  const d6dry = spawnSync('node', [installHooks, '--all-registered', '--dry-run'], { encoding: 'utf8', env: env6 });
  const d6inst = spawnSync('node', [installHooks, '--all-registered'], { encoding: 'utf8', env: env6 });
  check('P12 --all-registered dry-run flags the dangling foreign symlink REFUSED (not MISSING)', /REFUSED\s+sym-reg/.test(d6dry.stdout) && !/MISSING\s+sym-reg/.test(d6dry.stdout), d6dry.stdout);
  check('P12 --all-registered install REFUSES it, never INSTALLED, symlink preserved', /REFUSED\s+sym-reg/.test(d6inst.stdout) && !/INSTALLED\s+sym-reg/.test(d6inst.stdout) && fs.lstatSync(symReg.hp).isSymbolicLink(), d6inst.stdout);

  // ── P13 an inherited GIT_* must not point the repo-root probe at another repo ──
  // (independent-verify r4 UNTESTED.) Without the scrub, `git rev-parse
  // --show-toplevel` honours GIT_DIR/GIT_WORK_TREE and would mis-resolve the
  // target as "nested", causing a spurious SKIP instead of installing.
  const other = newRepo('p13-other');
  const p13 = newRepo('p13-target');
  const savedDir = process.env.GIT_DIR, savedWt = process.env.GIT_WORK_TREE;
  process.env.GIT_DIR = path.join(fs.realpathSync(other), '.git');
  process.env.GIT_WORK_TREE = fs.realpathSync(other);
  let r13;
  try { r13 = onboard(p13, {}); } finally {
    if (savedDir === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = savedDir;
    if (savedWt === undefined) delete process.env.GIT_WORK_TREE; else process.env.GIT_WORK_TREE = savedWt;
  }
  const h13 = r13.find((r) => r.label === 'pre-push hook');
  check('P13 onboard scrubs GIT_* and installs into the TARGET repo (no spurious skip)', !!h13 && /^installed/.test(h13.status) && checkPrePushHook(p13).ok && !checkPrePushHook(other).ok, JSON.stringify(h13));

  // ── P14 `--all-registered --check` is READ-ONLY and fails on a missing hook ──
  // (BUG-272 r4, IV run 01a1f466: --check was ignored in the registry sweep, so it
  // INSTALLED the absent hook and exited 0 — a check that mutates and always passes.)
  const data7 = mkdtempScratch('bug272-data7-'); cleanup.push(data7);
  const p14missing = newRepo('p14-missing');
  const p14ok = newRepo('p14-in-force');
  installPrePushHook(p14ok);
  fs.writeFileSync(path.join(data7, 'registry.json'), JSON.stringify({
    version: 1, projects: [
      { id: '1', name: 'p14-missing', hostPath: p14missing },
      { id: '2', name: 'p14-in-force', hostPath: p14ok },
    ],
  }));
  const env7 = { ...process.env, CLAUDE_STATION_DATA: data7 };
  const d7chk = spawnSync('node', [installHooks, '--all-registered', '--check'], { encoding: 'utf8', env: env7 });
  check('P14 --all-registered --check does NOT install the missing hook', !fs.existsSync(prePushHookPath(p14missing)) && !checkPrePushHook(p14missing).ok, d7chk.stdout);
  check('P14 --all-registered --check reports it MISSING (never INSTALLED)', /MISSING\s+p14-missing/.test(d7chk.stdout) && !/INSTALLED/.test(d7chk.stdout), d7chk.stdout);
  check('P14 --all-registered --check exits 1 when a repo is not in force', d7chk.status === 1, `status=${d7chk.status}`);
  // control: once every registered repo is in force, --check passes (exit 0).
  installPrePushHook(p14missing);
  const d7ok = spawnSync('node', [installHooks, '--all-registered', '--check'], { encoding: 'utf8', env: env7 });
  check('P14 control: --check exits 0 when every registered repo is in force', d7ok.status === 0 && /in force\s+p14-missing/.test(d7ok.stdout), `status=${d7ok.status} ${d7ok.stdout}`);
} finally {
  for (const d of cleanup) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
