#!/usr/bin/env node
/**
 * ARCH-023 — install (or --check) the pre-push leak-gate hook in a repo's effective hooks dir.
 *
 *   node scripts/install-hooks.mjs [<repo> …] [--check] [--quiet]
 *   node scripts/install-hooks.mjs --all-registered [--dry-run | --check]     (BUG-272 one-shot repair)
 *
 * Default repo: this Orchard checkout. Exit 0 = installed/in force; 1 = missing or refused
 * (reason printed); a directory that is not a git repository is skipped under --quiet (so
 * `npm install` in an exported tree never fails). See scripts/lib/pre-push-hook.mjs.
 *
 * BUG-272 — `--all-registered` is the one-shot repair for projects onboarded BEFORE onboard.mjs
 * learned to install the hook: it reads this station's project registry and installs/verifies the
 * hook in every registered repo, REPORTING every repo it changed. Pair it with `--dry-run` to only
 * report which registered repos are still missing the hook (writes nothing — safe to run against a
 * live station). A foreign pre-push hook is never overwritten (surfaced as REFUSED); a registered
 * project whose directory is gone or is not a git repo is reported and skipped, not fatal.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fsSync from 'node:fs';
import { checkPrePushHook, installPrePushHook, prePushHookPath } from './lib/pre-push-hook.mjs';
import { installBranchHooks, checkBranchHooks } from './lib/branch-hooks.mjs';

/**
 * The git work-tree ROOT of `dir`, realpath-resolved, or null if `dir` is not in
 * a git work tree. Used by the registry sweep to refuse writing a hook into an
 * OUTER repo when a registered path is merely a plain directory nested inside one
 * (BUG-272 independent-verify r2): `git rev-parse --git-dir` succeeds for the
 * enclosing repo, so a toplevel-equality check is the only way to tell "this IS a
 * repo" from "this sits inside one".
 */
/** An inherited GIT_* must not point this process's git lookups at another repo —
 * the same scrub scripts/lib/pre-push-hook.mjs applies internally (BUG-272 r4). */
function scrubbedGitEnv() {
  const e = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_CONFIG_COUNT']) delete e[k];
  for (const k of Object.keys(e)) if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) delete e[k];
  return e;
}

function gitRepoRoot(dir) {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', env: scrubbedGitEnv(), stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return top ? fsSync.realpathSync(top) : null;
  } catch { return null; }
}

/**
 * The path of a pre-existing pre-push hook ENTRY that is NOT ours and must not be
 * clobbered, or null if the slot is free or already holds an Orchard ARCH-023 hook.
 *
 * Decided from lstat + content, NEVER from checkPrePushHook's reason string, and
 * FAIL-SAFE: a symlink, a non-regular entry, or a file we cannot read is treated
 * as foreign. This is deliberately STRICTER than installPrePushHook, which reads
 * the hook with a try/catch and treats an unreadable file or a dangling symlink as
 * ABSENT — then renames its own hook over it, destroying the user's hook (BUG-272
 * independent-verify r4). Callers refuse on a non-null result BEFORE invoking the
 * installer, so that overwrite can never happen. A foreign hook that merely lacks
 * the exec bit is still caught here (content read), where checkPrePushHook would
 * only say "not executable" (BUG-272 r2).
 */
function existingForeignHook(repo) {
  let p; try { p = prePushHookPath(repo); } catch { return null; }
  let st; try { st = fsSync.lstatSync(p); } catch { return null; } // no entry → slot is free
  if (st.isSymbolicLink()) return p;  // we only ever write a regular file → a symlink is foreign
  if (!st.isFile()) return p;         // directory / fifo / socket → foreign, never clobber
  let text; try { text = fsSync.readFileSync(p, 'utf8'); } catch { return p; } // unreadable → foreign (fail-safe)
  return new RegExp('orchard-pre-push-leak-gate v\\d+ \\(ARCH-023\\)').test(text) ? null : p;
}

const args = process.argv.slice(2);
const check = args.includes('--check');
const quiet = args.includes('--quiet');
const allRegistered = args.includes('--all-registered');
const dryRun = args.includes('--dry-run');
// FEAT-191 — `--branch` also installs/checks the branch-mode COMMON-dir hooks
// (reference-transaction + branch-aware pre-commit). Off by default so the ordinary push-gate
// install is unchanged for every other caller.
const branch = args.includes('--branch');
// FEAT-191 actor=user — where the reference-transaction hook journals ref accounting (baked into the
// hook). Default: this process's host data dir (<dataDir>/orchard-ref-accounting); suites pass a scratch dir.
const accIdx = args.indexOf('--accounting-dir');
const accountingDir = accIdx >= 0 && args[accIdx + 1] ? path.resolve(args[accIdx + 1]) : undefined;

/**
 * BUG-272 — the station data dir, resolved exactly as src/lib/paths.ts `dataDir()` does
 * ($CLAUDE_STATION_DATA, else $XDG_DATA_HOME/claude-station, else ~/.local/share/claude-station).
 * Mirrored here (not imported) because this is a node-builtins-only .mjs and paths.ts is TS; the
 * logic is a three-line fallback, kept in lockstep by this comment.
 */
function dataDir() {
  const env = process.env.CLAUDE_STATION_DATA;
  if (env && env.trim()) return path.resolve(env);
  const xdg = process.env.XDG_DATA_HOME;
  const base = xdg && xdg.trim() ? path.resolve(xdg) : path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'claude-station');
}

/** Host paths of every registered project, de-duplicated, order preserved. */
function registeredRepos() {
  const file = path.join(dataDir(), 'registry.json');
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) {
    if (e && e.code === 'ENOENT') { console.log(`install-hooks: no registry at ${file} — no registered projects`); return []; }
    console.error(`install-hooks: cannot read the project registry ${file}: ${String(e && e.message || e).split('\n')[0]}`);
    process.exit(2);
  }
  const projects = Array.isArray(parsed?.projects) ? parsed.projects : [];
  const seen = new Set();
  const out = [];
  for (const p of projects) {
    const hp = p && typeof p.hostPath === 'string' ? p.hostPath : null;
    if (!hp || seen.has(hp)) continue;
    seen.add(hp);
    out.push({ name: p.name || path.basename(hp), hostPath: hp });
  }
  return out;
}

/** Install (or --check) one repo, NEVER throwing — an install that cannot write
 * (e.g. a file where the hooks dir should be) becomes an ok:false result with a
 * reason, so one bad repo never aborts a multi-repo run. */
function installOrCheck(repo, doCheck) {
  try { return doCheck ? checkPrePushHook(repo) : installPrePushHook(repo); }
  catch (e) { return { ok: false, path: null, changed: false, reason: `could not install the pre-push hook at ${repo}: ${String(e && e.message || e).split('\n')[0]}` }; }
}

function runOne(repo) {
  const res = installOrCheck(repo, check);
  if (res.ok) { if (!quiet || res.changed) console.log(`install-hooks: pre-push leak gate ${check ? 'in force' : res.changed ? 'installed' : 'already installed'} at ${res.path}`); return 0; }
  console.error(`install-hooks: ${res.reason}`);
  return 1;
}

// ── BUG-272 one-shot repair: every registered repo ───────────────────────────
if (allRegistered) {
  if (args.some((a) => !a.startsWith('--'))) {
    console.error('install-hooks: --all-registered takes no explicit repo arguments');
    process.exit(2);
  }
  // --dry-run and --check never mutate: they only verify. (BUG-272 r4, IV run 01a1f466:
  // --check was ignored here, so `--all-registered --check` INSTALLED an absent hook and exited 0.)
  // --dry-run is a report (always exit 0); --check keeps its per-repo contract: exit 1 when any
  // registered repo is not in force (missing, refused or failed).
  const effectiveCheck = dryRun || check;
  const repos = registeredRepos();
  const changed = [];     // newly installed/upgraded (install mode only)
  const missing = [];     // dry-run: no in-force hook (would be installed) — {name, hostPath, reason}
  const refused = [];     // foreign hook, cannot auto-fix — {name, hostPath, reason}
  const failed = [];      // a real install error (could not write the hook) — {name, hostPath, reason}
  const inForce = [];     // already in force / unchanged
  const nonGit = [];      // registered dir is not a git repo
  const nested = [];      // registered dir is a plain dir nested inside another repo
  const gone = [];        // registered dir no longer exists
  for (const { name, hostPath } of repos) {
    const repo = path.resolve(hostPath);
    if (!fs.existsSync(repo)) { gone.push({ name, hostPath }); continue; }
    const top = gitRepoRoot(repo);
    if (!top) { nonGit.push({ name, hostPath }); continue; }
    // A registered path that is a plain dir nested inside another repo would have
    // the hook written into that OUTER repo — never silently do that.
    let repoReal; try { repoReal = fs.realpathSync(repo); } catch { repoReal = repo; }
    if (top !== repoReal) { nested.push({ name, hostPath, root: top }); continue; }
    // A FOREIGN hook present → REFUSED, decided BEFORE touching the installer so it
    // can never overwrite it. This is the single source of the refused/missing
    // split, so the dry-run and the install run always agree (BUG-272 r2/r4).
    const foreignPath = existingForeignHook(repo);
    if (foreignPath) { refused.push({ name, hostPath, reason: `a foreign pre-push hook is present at ${foreignPath} — not Orchard's, left untouched; merge the leak gate in by hand` }); continue; }
    // "Changed" = the repo went from NOT-in-force to in-force, OR installPrePushHook
    // reported a rewrite. The extra before-check catches a repair that rewrites
    // nothing yet still changes the repo — e.g. a correct-content Orchard hook that
    // only lost its exec bit, which installPrePushHook chmods back while returning
    // changed:false (BUG-272 independent-verify r3). Only needed in install mode.
    const before = effectiveCheck ? null : checkPrePushHook(repo).ok;
    // installOrCheck never throws: one repo whose hooks dir cannot be written
    // must NOT abort the whole run or skip every later repo (the "reported and
    // skipped, not fatal" contract).
    const res = installOrCheck(repo, effectiveCheck);
    if (res.ok) {
      if (!effectiveCheck && (res.changed || before === false)) changed.push({ name, hostPath, path: res.path });
      else inForce.push({ name, hostPath });
      continue;
    }
    // Not foreign (checked above) and not ok: a write that could not complete →
    // FAILED; otherwise the slot was simply absent/unwritten → MISSING.
    const couldNotWrite = /could not install the pre-push hook/.test(res.reason || '');
    if (couldNotWrite) failed.push({ name, hostPath, reason: res.reason });
    else missing.push({ name, hostPath, reason: res.reason });
  }
  const mode = dryRun ? '--all-registered --dry-run (read-only)' : check ? '--all-registered --check (read-only)' : '--all-registered';
  console.log(`install-hooks ${mode}: ${repos.length} registered project${repos.length === 1 ? '' : 's'}`);
  for (const c of changed) console.log(`  INSTALLED  ${c.name}  (${c.hostPath}) → ${c.path}`);
  for (const m of missing) console.log(`  MISSING    ${m.name}  (${m.hostPath}) — ${m.reason}`);
  for (const f of refused) console.log(`  REFUSED    ${f.name}  (${f.hostPath}) — ${f.reason}`);
  for (const f of failed) console.log(`  FAILED     ${f.name}  (${f.hostPath}) — ${f.reason}`);
  for (const i of inForce) console.log(`  in force   ${i.name}  (${i.hostPath})`);
  for (const g of nonGit) console.log(`  not-a-repo ${g.name}  (${g.hostPath})`);
  for (const n of nested) console.log(`  nested     ${n.name}  (${n.hostPath}) — inside repo ${n.root}; not this project's own repo, left untouched`);
  for (const g of gone) console.log(`  dir-gone   ${g.name}  (${g.hostPath})`);
  console.log(
    `install-hooks: ${changed.length} installed, ${inForce.length} already in force, ` +
    `${missing.length} still missing, ${refused.length} refused (foreign hook), ` +
    `${failed.length} failed, ${nonGit.length} non-git, ${nested.length} nested, ${gone.length} dir-gone`
  );
  // dry-run is a report → always exit 0. Install mode → non-zero when any repo
  // was left without the hook for a reason that needs a human: a foreign hook in
  // the way (refused) or a write that could not complete (failed). Every other
  // repo was still processed and reported.
  if (dryRun) process.exit(0);
  if (check) process.exit(missing.length + refused.length + failed.length ? 1 : 0);
  process.exit(refused.length + failed.length ? 1 : 0);
}

// ── default: explicit repos (or this Orchard checkout) ────────────────────────
const repos = args.filter((a, i) => !a.startsWith('--') && !(accIdx >= 0 && i === accIdx + 1));
if (!repos.length) repos.push(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
let bad = 0;
for (const r of repos) {
  const repo = path.resolve(r);
  try { execFileSync('git', ['rev-parse', '--git-dir'], { cwd: repo, env: scrubbedGitEnv(), stdio: 'ignore' }); }
  catch { if (!quiet) { console.error(`install-hooks: ${repo} is not a git repository`); bad++; } continue; }
  bad += runOne(repo);
  if (branch) {
    const b = check ? checkBranchHooks(repo) : installBranchHooks(repo, accountingDir ? { accountingDir } : {});
    for (const [name, r2] of Object.entries(b.results)) {
      if (r2.ok) { if (!quiet || r2.changed) console.log(`install-hooks: branch-mode ${name} hook ${check ? 'in force' : r2.changed ? 'installed' : 'already installed'} at ${r2.path}`); }
      else { console.error(`install-hooks: ${r2.reason}`); bad++; }
    }
  }
}
process.exit(bad ? 1 : 0);
