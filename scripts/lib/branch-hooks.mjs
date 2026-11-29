/**
 * branch-hooks.mjs — FEAT-191. Install (and --check) the branch-mode git hooks in a repo's
 * COMMON dir: the `reference-transaction` ref chokepoint and the branch-aware `pre-commit`.
 *
 * Both hooks exec a HOST-OWNED checker by an ABSOLUTE PATH into the MAIN Orchard checkout
 * (ORCHARD_ROOT) — NEVER `$(git rev-parse --show-toplevel)/scripts/…`, because a ticket branch
 * could edit its own guard. Neither ever BLOCKS user or host git: without ORCHARD_AGENT the
 * pre-commit branch guard is skipped, and the reference-transaction hook only ACCOUNTS (FEAT-191
 * actor=user) — in the committed state, whose exit status git ignores, and only when node exists —
 * so a user's every-transaction path is never broken.
 *
 * Mirrors scripts/lib/pre-push-hook.mjs: a foreign hook (no Orchard marker) is never overwritten;
 * an older Orchard hook, or the FEAT-130 leak-gate pre-commit, is upgraded in place.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { refAccountingDir } from './ref-accounting.mjs';

const ORCHARD_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REF_TX_CHECKER = path.join(ORCHARD_ROOT, 'scripts', 'reference-transaction-check.mjs');
export const BRANCH_PRECOMMIT_CHECKER = path.join(ORCHARD_ROOT, 'scripts', 'branch-precommit-check.mjs');
export const ORCHARD_LEAK_GATE = path.join(ORCHARD_ROOT, 'scripts', 'leak-gate.mjs');
export const LANE_SNAPSHOT = path.join(ORCHARD_ROOT, 'scripts', 'lane-snapshot.mjs');

// v2 (FEAT-191 actor=user): the hook also runs the checker, marker or not, in the COMMITTED state so a
// USER ref change is classified by process ancestry and accounted. A v1 hook fails --check (no v2
// marker) and is upgraded in place by the installer.
export const REF_TX_MARKER = 'orchard-branch-mode-reference-transaction v2 (FEAT-191)';
export const BRANCH_PRECOMMIT_MARKER = 'orchard-branch-mode-pre-commit v1 (FEAT-191)';

function shQuote(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }

function scrubbedEnv() {
  const e = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_CONFIG_COUNT']) delete e[k];
  for (const k of Object.keys(e)) if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) delete e[k];
  return e;
}
const git = (repo, args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: scrubbedEnv(), stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000 }).trim();

/** Where git looks for a named hook in `repo` (honours core.hooksPath; resolves to the common dir). */
function hookPath(repo, name) {
  const rel = git(repo, ['rev-parse', '--git-path', `hooks/${name}`]);
  return path.isAbsolute(rel) ? rel : path.resolve(repo, rel);
}
export function refTxHookPath(repo) { return hookPath(repo, 'reference-transaction'); }
export function preCommitHookPath(repo) { return hookPath(repo, 'pre-commit'); }

export function refTxHookText(checker = REF_TX_CHECKER, accountingDir = refAccountingDir(process.env)) {
  return `#!/usr/bin/env bash
# ${REF_TX_MARKER}
#
# Branch-mode ref chokepoint + ref accounting. Installed by scripts/install-hooks.mjs. Do not edit by
# hand (the installer rewrites it).
#  - ORCHARD_AGENT set: every updated ref must pass the host-owned checker (prepared: refuse).
#  - otherwise: NEVER blocks. Only the COMMITTED state runs the checker, which classifies the process
#    ancestry and journals the transaction into the host-owned accounting dir below (actor=user only
#    when no agent session is an ancestor). The committed state's exit status is ignored by git.
set -uo pipefail
export ORCHARD_REF_ACCOUNTING_DIR=${shQuote(accountingDir)}
if [ -n "\${ORCHARD_AGENT:-}" ]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "reference-transaction: node not found — cannot run the branch-mode guard; refusing (fail-closed)." >&2
    exit 1
  fi
  exec node ${shQuote(checker)} "$@"
fi
[ "\${1:-}" = committed ] || exit 0
command -v node >/dev/null 2>&1 || exit 0
input="$(cat)" || exit 0
printf '%s\\n' "$input" | grep -qE ' (refs/[^ ]+|HEAD)$' || exit 0
exec node ${shQuote(checker)} "$@" <<<"$input" >/dev/null 2>&1
`;
}

export function preCommitHookText({ branchChecker = BRANCH_PRECOMMIT_CHECKER, gate = ORCHARD_LEAK_GATE, laneSnapshot = LANE_SNAPSHOT } = {}) {
  return `#!/usr/bin/env bash
# ${BRANCH_PRECOMMIT_MARKER}
#
# Branch-mode pre-commit: the branch guard (host-owned, only when ORCHARD_AGENT is set) runs FIRST,
# then the unbypassable-by-default leak gate (FEAT-130) over the staged index + committer identity.
# Fail-closed. Installed by scripts/install-hooks.mjs. Do not edit by hand.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
if [ -n "\${ORCHARD_AGENT:-}" ]; then
  if ! command -v node >/dev/null 2>&1; then
    echo "pre-commit: node not found — cannot run the branch-mode guard; refusing (fail-closed)." >&2
    exit 1
  fi
  node ${shQuote(branchChecker)} || exit 1
fi
GATE=${shQuote(gate)}
if [ ! -f "$GATE" ]; then
  echo "pre-commit: leak gate not found at $GATE — refusing to commit unscanned (fail-closed)." >&2
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "pre-commit: node not found on PATH — cannot run the leak gate; refusing (fail-closed)." >&2
  exit 1
fi
if [ -f ${shQuote(laneSnapshot)} ]; then
  timeout 15 node ${shQuote(laneSnapshot)} check --repo "$ROOT" --warn || true
fi
node "$GATE" --summary --staged --identity
`;
}

/** Is `text` a hook we own / may upgrade (our markers, an older FEAT-191 hook, or the FEAT-130 pre-commit)? */
function upgradeable(text, kind) {
  if (text == null) return true;                                   // absent → install
  if (kind === 'reference-transaction') return /orchard-branch-mode-reference-transaction v\d+/.test(text);
  // pre-commit: our marker, or the FEAT-130 leak-gate hand-commit gate (ours too).
  return /orchard-branch-mode-pre-commit v\d+/.test(text) || /FEAT-130/.test(text) || text.includes('scripts/leak-gate.mjs');
}

function writeHook(p, want) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, want, { mode: 0o755 });
  fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, p);
}

function installOne(repo, kind, p, want) {
  let cur = null;
  try { cur = fs.readFileSync(p, 'utf8'); } catch { /* absent */ }
  if (!upgradeable(cur, kind)) return { ok: false, path: p, changed: false, reason: `${p} already holds a different ${kind} hook — not overwritten; merge it by hand (FEAT-191)` };
  if (cur === want) { try { fs.chmodSync(p, 0o755); } catch { /* checked below */ } return { ok: checkOne(kind, p).ok, path: p, changed: false, reason: null }; }
  writeHook(p, want);
  const c = checkOne(kind, p);
  return { ok: c.ok, path: p, changed: true, reason: c.reason };
}

function checkOne(kind, p) {
  const marker = kind === 'reference-transaction' ? REF_TX_MARKER : BRANCH_PRECOMMIT_MARKER;
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return { ok: false, path: p, reason: `the ${kind} hook ${p} is not a regular file` };
    fs.accessSync(p, fs.constants.X_OK);
    const text = fs.readFileSync(p, 'utf8');
    if (!text.includes(marker)) return { ok: false, path: p, reason: `${p} is not Orchard's branch-mode ${kind} hook (no "${marker}" marker)` };
    return { ok: true, path: p, reason: null };
  } catch (e) {
    const why = e && e.code === 'ENOENT' ? 'is not installed' : e && e.code === 'EACCES' ? 'is not executable' : `cannot be read (${e && e.code})`;
    return { ok: false, path: p, reason: `the branch-mode ${kind} hook ${why} at ${p}` };
  }
}

export function installRefTxHook(repo, { accountingDir = refAccountingDir(process.env) } = {}) { return installOne(repo, 'reference-transaction', refTxHookPath(repo), refTxHookText(REF_TX_CHECKER, accountingDir)); }
export function installBranchPreCommitHook(repo) { return installOne(repo, 'pre-commit', preCommitHookPath(repo), preCommitHookText()); }
export function checkRefTxHook(repo) { return checkOne('reference-transaction', refTxHookPath(repo)); }
export function checkBranchPreCommitHook(repo) { return checkOne('pre-commit', preCommitHookPath(repo)); }

/** Install both branch-mode hooks into `repo`'s common dir. → { ok, results }. */
export function installBranchHooks(repo, opts = {}) {
  const results = { refTx: installRefTxHook(repo, opts), preCommit: installBranchPreCommitHook(repo) };
  return { ok: results.refTx.ok && results.preCommit.ok, results };
}
export function checkBranchHooks(repo) {
  const results = { refTx: checkRefTxHook(repo), preCommit: checkBranchPreCommitHook(repo) };
  return { ok: results.refTx.ok && results.preCommit.ok, results };
}
