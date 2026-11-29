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

/**
 * Names of the ONE project registered at EXACTLY `realTop` (an already-realpath'd
 * git toplevel). [] on any doubt: registry unreadable, no owner, or more than one.
 */
export function ownProjectNamesForRealTop(realTop, env = process.env) {
  if (!realTop) return [];
  let projects;
  try {
    const parsed = JSON.parse(fs.readFileSync(registryFile(env), 'utf8'));
    projects = Array.isArray(parsed?.projects) ? parsed.projects : [];
  } catch {
    return [];
  }
  const owners = projects.filter((p) => p && p.hostPath && realOrNull(p.hostPath) === realTop);
  // Two registered projects on one real directory is ambiguous — grant nothing.
  if (owners.length !== 1) return [];
  // BUG-272 r3 (independent-verify fail-open #2) — accept a STRING name only. A truthy non-string
  // (a number, an object, an array from a torn/hostile registry) must NOT flow through as an
  // own-project token: ownProjectTokens would stringify it into a bogus exemption. Anything that
  // is not a non-empty string yields [] (no exemption — the gate stays stricter, never looser).
  const name = owners[0].name;
  return typeof name === 'string' && name ? [name] : [];
}

/**
 * The registered name(s) of the ONE project whose hostPath is exactly `repoPath`'s
 * git toplevel (both realpath'd). [] on any doubt — this is the same fail-safe the
 * commit path has always had.
 */
export function ownProjectNamesForRepo(repoPath, env = process.env) {
  if (!repoPath) return [];
  let realTop = null;
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: repoPath, encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'], env: GIT_SCRUBBED_ENV,
    }).trim();
    realTop = top ? realOrNull(top) : null;
  } catch {
    return [];
  }
  return ownProjectNamesForRealTop(realTop, env);
}
