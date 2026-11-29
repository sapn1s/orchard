/**
 * ARCH-023 — THE push chokepoint: a pre-push hook that runs the leak gate over exactly the
 * objects a push transmits (`scripts/leak-gate.mjs --push-range`, fed the hook's own stdin).
 *
 * Why a hook: git hands a pre-push hook the refs being pushed AND the destination's current tip
 * for each, read from the live connection, so `<remote>..<local>` is what is really sent, not
 * the host's guess about the remote (the forgeable remote-tracking refs ARCH-023 rejected). Every
 * push path runs through it: the user's own `git push`, the agent shim (which runs the real git),
 * the dashboard push (src/server/git.ts) and the release push (scripts/lib/release.mjs).
 *
 * Why it cannot silently go missing: each of those host entry points calls `checkPrePushHook`
 * first and REFUSES the push when the effective hook (`git rev-parse --git-path hooks/pre-push`,
 * which honours core.hooksPath) is absent, not executable, not ours, or names a gate that does not
 * exist. `npm run gate` fails in Orchard's own checkout on the same check, and
 * `node scripts/install-hooks.mjs [<repo>]` installs it. The residual is the user's own
 * `git push` from a repo whose hook was deleted by hand: nothing runs then, which is why the
 * other paths and the gate check say so loudly.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PRE_PUSH_MARKER = 'orchard-pre-push-leak-gate v2 (ARCH-023)';
const ORCHARD_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ORCHARD_LEAK_GATE = path.join(ORCHARD_ROOT, 'scripts', 'leak-gate.mjs');
/** The tracked copy for Orchard's own repo (gate resolved relative to the checkout). */
export const TRACKED_HOOK = path.join(ORCHARD_ROOT, '.githooks', 'pre-push');

/** Same scrub as leak-gate-host: an inherited GIT_* must not point the lookup at another repo. */
function scrubbedEnv() {
  const e = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_CONFIG_COUNT']) delete e[k];
  for (const k of Object.keys(e)) if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) delete e[k];
  return e;
}
const git = (repo, args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: scrubbedEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000 }).trim();

/** The hook text. `gate` is an absolute path, or null = the checkout's own scripts/leak-gate.mjs. */
export function prePushHookText(gate = null) {
  const gateLine = gate ? `GATE=${shQuote(gate)}` : 'GATE="$ROOT/scripts/leak-gate.mjs"';
  return `#!/usr/bin/env bash
# ${PRE_PUSH_MARKER}
#
# Runs the leak gate over exactly what this push transmits: for each updated ref,
# every commit, tree-entry name, blob and tag in <remote tip>..<local tip> (the full
# history for a new ref), read from git's own pre-push stdin. Fail-closed: a hit, or
# any inability to run the gate, refuses the push. Installed by
# scripts/install-hooks.mjs; Orchard's server, shim and release push refuse when it
# is missing. Do not edit by hand (the installer rewrites it).
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [ -z "$ROOT" ]; then
  echo "pre-push: no work tree — the leak gate cannot run; refusing the push (fail-closed)." >&2
  exit 1
fi
${gateLine}
if [ ! -f "$GATE" ]; then
  echo "pre-push: leak gate not found at $GATE — refusing to push unscanned (fail-closed)." >&2
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "pre-push: node not found on PATH — cannot run the leak gate; refusing (fail-closed)." >&2
  exit 1
fi
cd "$ROOT"
# $1 = the remote name: commits already on its tracking refs are published and subtracted.
exec node "$GATE" --summary --push-range --push-remote="$1"
`;
}
function shQuote(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }

/** Where git will look for this repo's pre-push hook (honours core.hooksPath). */
export function prePushHookPath(repo) {
  const rel = git(repo, ['rev-parse', '--git-path', 'hooks/pre-push']);
  return path.isAbsolute(rel) ? rel : path.resolve(repo, rel);
}

/** The gate file a hook text runs, resolved for `repo`; null if it names none. */
function gateOfHook(text, repo) {
  const m = text.match(/^GATE=(.*)$/m);
  if (!m) return null;
  const v = m[1].trim();
  if (v === '"$ROOT/scripts/leak-gate.mjs"') {
    try { return path.join(git(repo, ['rev-parse', '--show-toplevel']), 'scripts', 'leak-gate.mjs'); } catch { return null; }
  }
  const q = v.match(/^'((?:[^']|'\\'')*)'$/);
  return q ? q[1].replace(/'\\''/g, "'") : null;
}

/**
 * Is the ARCH-023 pre-push hook in force for `repo`? → { ok, path, reason }. Never throws: any
 * doubt is `ok:false` with the reason, so every caller fails closed.
 */
export function checkPrePushHook(repo) {
  if (!repo) return { ok: false, path: null, reason: 'no repository path — cannot confirm the pre-push leak gate' };
  let p;
  try { p = prePushHookPath(repo); } catch (e) { return { ok: false, path: null, reason: `cannot locate the hooks directory of ${repo}: ${String(e.message || e).split('\n')[0]}` }; }
  const fix = `install it with: node ${path.join(ORCHARD_ROOT, 'scripts', 'install-hooks.mjs')} ${repo}`;
  let text;
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return { ok: false, path: p, reason: `the pre-push hook ${p} is not a regular file — ${fix}` };
    fs.accessSync(p, fs.constants.X_OK);
    text = fs.readFileSync(p, 'utf8');
  } catch (e) {
    const why = e && e.code === 'ENOENT' ? 'is not installed' : e && e.code === 'EACCES' ? 'is not executable' : `cannot be read (${e && e.code})`;
    return { ok: false, path: p, reason: `the pre-push leak-gate hook ${why} at ${p} — ${fix}` };
  }
  if (!text.includes(PRE_PUSH_MARKER)) return { ok: false, path: p, reason: /orchard-pre-push-leak-gate v\d+/.test(text) ? `${p} is an OLDER Orchard pre-push hook (not "${PRE_PUSH_MARKER}") — ${fix}` : `${p} is not Orchard's pre-push leak-gate hook (no "${PRE_PUSH_MARKER}" marker) — ${fix}` };
  const gate = gateOfHook(text, repo);
  if (!gate || !fs.existsSync(gate)) return { ok: false, path: p, reason: `the pre-push hook at ${p} names a leak gate that does not exist (${gate ?? 'none'}) — ${fix}` };
  return { ok: true, path: p, reason: null, gate };
}

/**
 * Install the hook into `repo`'s effective hooks dir. Orchard's own checkout gets the tracked
 * .githooks/pre-push byte-for-byte; any other repo gets the same hook pointing at Orchard's gate.
 * A foreign pre-push hook (no marker) is never overwritten: → { ok:false, reason }.
 */
export function installPrePushHook(repo) {
  const p = prePushHookPath(repo);
  let top = null;
  try { top = fs.realpathSync(git(repo, ['rev-parse', '--show-toplevel'])); } catch { /* bare */ }
  let own = false;
  try { own = top !== null && top === fs.realpathSync(ORCHARD_ROOT); } catch { /* not own */ }
  const want = own && fs.existsSync(TRACKED_HOOK) ? fs.readFileSync(TRACKED_HOOK, 'utf8') : prePushHookText(ORCHARD_LEAK_GATE);
  let cur = null;
  try { cur = fs.readFileSync(p, 'utf8'); } catch { /* absent */ }
  // An older version of OUR hook (any `orchard-pre-push-leak-gate vN`) is upgraded in place.
  if (cur !== null && !/orchard-pre-push-leak-gate v\d+ \(ARCH-023\)/.test(cur)) return { ok: false, path: p, changed: false, reason: `${p} already holds a different pre-push hook — not overwritten; merge it by hand (it must run the leak gate with --push-range)` };
  if (cur === want) {
    try { fs.chmodSync(p, 0o755); } catch { /* checked below */ }
    return { ok: checkPrePushHook(repo).ok, path: p, changed: false, reason: null };
  }
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, want, { mode: 0o755 });
  fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, p);
  const c = checkPrePushHook(repo);
  return { ok: c.ok, path: p, changed: true, reason: c.reason };
}
