/**
 * own-project.mjs — the ONE resolver of "which registered Orchard project owns
 * this repo path", shared by every caller so there is exactly one derivation
 * (ARCH-010 / BUG-272).
 *
 * FEAT-156 gave the leak gate an own-project exemption: a repo's OWN registered
 * project name is not a leak in its own repo. The COMMIT path supplied that name
 * to the gate as `--own-project=` (src/server/leak-gate-host.ts). The ARCH-023
 * PUSH path runs the gate straight from a git pre-push hook (`node leak-gate.mjs
 * --push-range`) with NO caller to supply the name, so the exemption never
 * applied and a plain `git push` of a project's own repo was refused on its own
 * name in every file (BUG-272). The gate now resolves the name itself when no
 * caller supplied one, THROUGH THIS MODULE — the same match the commit path uses.
 *
 * Match rule (identical to the former TS `ownProjectNamesFor`): the registered
 * project whose `hostPath` realpath's to EXACTLY this repo's git-toplevel
 * realpath. Exactly one owner, or none — two projects on one real directory, no
 * git repo, or no registered project at this path all yield [] (never a wider
 * exemption). It can only ever make the gate STRICTER, never looser.
 *
 * Pure Node (no src/ import) so the .mjs gate and the TS host can both call it.
 * This file carries no private token, so it stays gate-clean in the public mirror.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Data dir, mirroring src/lib/paths.ts `dataDir()`:
 *   $CLAUDE_STATION_DATA, else $XDG_DATA_HOME/claude-station, else
 *   ~/.local/share/claude-station.
 */
export function stationDataDir(env = process.env) {
  const e = env.CLAUDE_STATION_DATA;
  if (e && e.trim()) return path.resolve(e);
  const xdg = env.XDG_DATA_HOME;
  const base = xdg && xdg.trim() ? path.resolve(xdg) : path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'claude-station');
}

/** The registry file, sibling of the rest of the station data (src/lib/paths.ts registryFile()). */
export function registryFile(env = process.env) {
  return path.join(stationDataDir(env), 'registry.json');
}

function realOrNull(p) {
  try { return fs.realpathSync(p); } catch { return null; }
}

/** Every git this resolver runs is pinned to the repo by cwd; an inherited GIT_* must not
 *  redirect it elsewhere (defence-in-depth, matching leak-gate-host.ts). */
const GIT_SCRUBBED_ENV = (() => {
  const e = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_COUNT']) delete e[k];
  for (const k of Object.keys(e)) if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) delete e[k];
  return e;
})();

/** Every registry entry whose folder is exactly `realTop`. [] when there is no path or the registry cannot be read. */
function registeredOwners(realTop, env = process.env) {
  if (!realTop) return [];
  let projects;
  try {
    const parsed = JSON.parse(fs.readFileSync(registryFile(env), 'utf8'));
    projects = Array.isArray(parsed?.projects) ? parsed.projects : [];
  } catch {
    return [];
  }
  return projects.filter((p) => p && p.hostPath && realOrNull(p.hostPath) === realTop);
}

/** The name of a path's only owner. [] when there are several owners, or the name is not a non-empty string. */
function validSingleName(owners) {
  if (owners.length !== 1) return [];
  const name = owners[0].name;
  return typeof name === 'string' && name ? [name] : [];
}

/**
 * Names of the ONE project registered at EXACTLY `realTop` (an already-realpath'd
 * git toplevel). [] on any doubt: registry unreadable, no owner, or more than one.
 */
export function ownProjectNamesForRealTop(realTop, env = process.env) {
  return validSingleName(registeredOwners(realTop, env));
}

/** The main worktree's root: git always lists it first. null when the list has none. */
export function mainWorktreePathFromPorcelain(out) {
  const first = String(out || '').split('\n').find((l) => l.startsWith('worktree '));
  if (!first) return null;
  const top = first.slice('worktree '.length).trim();
  return top || null;
}

/**
 * BUG-341 — the real path of the main checkout's root, from raw `git` output.
 *
 * `--show-toplevel` is the root of the current working tree, which for a linked worktree is
 * not the registered folder. A linked worktree is the only case where the git dir differs from
 * the common git dir; a submodule or a `--separate-git-dir` checkout is not one, and keeps
 * its own root. null on any doubt, which means no exemption.
 */
export function resolveMainTop({ topLevel, gitDir, commonDir, porcelain }) {
  const tl = topLevel && String(topLevel).trim();
  if (!tl) return null;
  const gd = gitDir && String(gitDir).trim();
  const cd = commonDir && String(commonDir).trim();
  // Missing or unresolvable means "not linked", so the current root is used.
  const linked = !!(gd && cd && realOrNull(gd) !== realOrNull(cd));
  if (!linked) return realOrNull(tl);
  const main = mainWorktreePathFromPorcelain(porcelain);
  return main ? realOrNull(main) : null;
}

/** resolveMainTop() for the repository at `repoPath`. null on any doubt. */
export function mainWorktreeRealTop(repoPath, env = process.env) {
  if (!repoPath) return null;
  const gitOpts = { cwd: repoPath, encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'], env: GIT_SCRUBBED_ENV };
  try {
    const [topLevel, gitDir, commonDir] = execFileSync('git',
      ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'], gitOpts)
      .trim().split('\n');
    const linked = !!(gitDir && commonDir && realOrNull(gitDir.trim()) !== realOrNull(commonDir.trim()));
    // Only pay the extra `worktree list` call when we are actually in a linked worktree.
    const porcelain = linked ? execFileSync('git', ['worktree', 'list', '--porcelain'], gitOpts) : null;
    return resolveMainTop({ topLevel, gitDir, commonDir, porcelain });
  } catch {
    return null;
  }
}

/**
 * Which project's names a checkout may use, and the root they were resolved from, so callers
 * compare folder names against the same root.
 *
 *   1. A checkout whose own path is registered uses that registration and nothing else. If
 *      that entry is ambiguous or damaged it gets no names; it does not fall back to 2.
 *   2. Otherwise a linked worktree uses its main checkout's project.
 *
 * `{ names: [], root: null }` on any doubt.
 */
export function ownProjectWithRoot({ selfTop, mainTop }, env = process.env) {
  const selfOwners = registeredOwners(selfTop, env);
  if (selfOwners.length) {
    const names = validSingleName(selfOwners);
    return names.length ? { names, root: selfTop } : { names: [], root: null };
  }
  const names = ownProjectNamesForRealTop(mainTop, env);
  return names.length ? { names, root: mainTop } : { names: [], root: null };
}

/** ownProjectWithRoot() for the repository at `repoPath`. */
export function resolveOwnProject(repoPath, env = process.env) {
  const empty = { names: [], root: null };
  if (!repoPath) return empty;
  const gitOpts = { cwd: repoPath, encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'], env: GIT_SCRUBBED_ENV };
  try {
    const [topLevel, gitDir, commonDir] = execFileSync('git',
      ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'], gitOpts)
      .trim().split('\n');
    const selfTop = realOrNull(topLevel && topLevel.trim());
    const linked = !!(gitDir && commonDir && realOrNull(gitDir.trim()) !== realOrNull(commonDir.trim()));
    const porcelain = linked ? execFileSync('git', ['worktree', 'list', '--porcelain'], gitOpts) : null;
    const mainTop = resolveMainTop({ topLevel, gitDir, commonDir, porcelain });
    return ownProjectWithRoot({ selfTop, mainTop }, env);
  } catch {
    return empty;
  }
}

/** The registered name(s) of the project that owns this repository. [] on any doubt. */
export function ownProjectNamesForRepo(repoPath, env = process.env) {
  if (!repoPath) return [];
  return resolveOwnProject(repoPath, env).names;
}
