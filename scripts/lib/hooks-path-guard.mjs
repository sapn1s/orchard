/**
 * hooks-path-guard.mjs — FEAT-191 IV r1 finding 1: refuse a CONFIG OVERRIDE OF THE HOOKS PATH in a
 * branch-mode session, at the command layer.
 *
 * Why the command layer: the reference-transaction and pre-commit hooks are what stop an agent git from
 * moving main or a foreign ref — but a git run with `-c core.hooksPath=` (or any other way of handing
 * git a different `core.hooksPath`) never runs those hooks, so no hook can defend against it. The
 * verifier proved it: absolute `/usr/bin/git -c core.hooksPath= update-ref refs/heads/main <sha>` with
 * the agent markers set moved main. So the ORDINARY forms are refused before git runs, by:
 *   · the git shim (PATH git) — `hooksPathOverrideOffender({ argv, env })` over the real argv AND the
 *     real process env of the git invocation (catches exported/inherited GIT_CONFIG_* too);
 *   · the PreToolUse Bash hook (the FEAT-108 command-string layer) — `branchModeHooksPathRefusal(cmd)`,
 *     best-effort over the command text (catches an absolute `/usr/bin/git -c core.hooksPath=` typed
 *     in Bash, which the shim cannot see);
 *   · the /api/git-shim/decide branch arm — the argv half.
 * Forms covered: `-c core.hooksPath[=…]`, attached `-ccore.hooksPath=…`, `--config-env[=]core.hooksPath=VAR`,
 * GIT_CONFIG_COUNT + GIT_CONFIG_KEY_<n> / GIT_CONFIG_PARAMETERS naming core.hooksPath, and
 * GIT_CONFIG_GLOBAL / GIT_CONFIG_SYSTEM pointing at any file other than /dev/null or the default
 * location (a config file can set core.hooksPath). In the Bash text, ANY GIT_CONFIG_PARAMETERS /
 * COUNT / KEY_n / VALUE_n assignment is refused outright in branch mode (its value can be computed).
 *
 * RESIDUAL (against the plan's threat model, "careless agents"): an absolute-path git spawned from
 * inside a script (node/python), with the override, is seen by neither the shim (not on PATH) nor the
 * Bash text. That is a deliberate evasion, not a careless one; it is DETECTED by the ref ledger
 * (ref-ledger.mjs: the moved ref / the main reflog entry) and land is refused until the user clears
 * the alarm — the same detect-not-prevent residual the plan accepts for an env-scrubbed git.
 *
 * Pure, dependency-free (the shim imports it on every git call).
 */

const HOOKS_KEY = 'core.hookspath';

function keyOf(raw) {
  const s = String(raw ?? '');
  const eq = s.indexOf('=');
  return (eq >= 0 ? s.slice(0, eq) : s).trim().toLowerCase();
}

/** Git's global options that take a SEPARATE value token (skipped while looking for the subcommand). */
const GLOBAL_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env', '--super-prefix', '--attr-source']);

/** True when `p` is an allowed value for GIT_CONFIG_GLOBAL / GIT_CONFIG_SYSTEM (not "elsewhere"). */
function configFileAllowed(name, p, env) {
  if (p === '/dev/null') return true;
  const home = env.HOME || '';
  if (name === 'GIT_CONFIG_GLOBAL') {
    const xdg = env.XDG_CONFIG_HOME || (home ? `${home}/.config` : '');
    return (!!home && p === `${home}/.gitconfig`) || (!!xdg && p === `${xdg}/git/config`);
  }
  return p === '/etc/gitconfig';
}

/**
 * The hooks-path override an invocation carries, or null. `argv` = git's arguments WITHOUT the `git`
 * head; `env` = the environment the git process runs with. Returns a short human description.
 */
export function hooksPathOverrideOffender({ argv = [], env = {} } = {}) {
  const a = Array.isArray(argv) ? argv.filter((x) => typeof x === 'string') : [];
  for (let i = 0; i < a.length; i++) {
    const t = a[i];
    if (t === '-c' || t === '--config-env') { if (keyOf(a[i + 1]) === HOOKS_KEY) return `${t} ${a[i + 1]}`; i++; continue; }
    if (t.startsWith('--config-env=')) { if (keyOf(t.slice(13)) === HOOKS_KEY) return t; continue; }
    if (t.startsWith('-c') && t.length > 2 && !t.startsWith('--')) { if (keyOf(t.slice(2)) === HOOKS_KEY) return t; continue; }
    if (GLOBAL_VALUE_OPTS.has(t)) { i++; continue; }
    if (t.startsWith('-')) continue;
    break; // the subcommand: config overrides only exist before it
  }
  const e = env && typeof env === 'object' ? env : {};
  for (const [k, v] of Object.entries(e)) {
    if (/^GIT_CONFIG_KEY_\d+$/.test(k) && keyOf(v) === HOOKS_KEY) return `${k}=${v}`;
  }
  if (typeof e.GIT_CONFIG_PARAMETERS === 'string' && /core\.hookspath/i.test(e.GIT_CONFIG_PARAMETERS)) return 'GIT_CONFIG_PARAMETERS (core.hooksPath)';
  for (const name of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM']) {
    const p = e[name];
    if (typeof p === 'string' && p !== '' && !configFileAllowed(name, p, e)) return `${name}=${p}`;
  }
  return null;
}

/** The refusal text for a hooks-path override in a branch-mode session for `ticket`. */
export function hooksPathRefusalText(offender, ticket) {
  return [
    `orchard: git refused — \`${offender}\` overrides git's hooks path in a per-ticket branch-mode session${ticket ? ` for ${ticket}` : ''} (FEAT-191).`,
    'The branch-mode ref guard IS a git hook; a hooks-path override (-c core.hooksPath, --config-env, GIT_CONFIG_* or a GIT_CONFIG_GLOBAL/SYSTEM file) would skip it,',
    'so it is refused before git runs. Run the same git command without the override. A ref moved this way is also detected by the ref ledger and blocks land.',
  ].join('\n');
}

/**
 * Best-effort command-STRING check for the PreToolUse Bash hook of a branch-mode session. Returns the
 * refusal text, or null. Refuses a git-bearing command that mentions core.hooksPath at all, uses
 * `--config-env`, assigns any GIT_CONFIG_PARAMETERS / COUNT / KEY_n / VALUE_n, or points
 * GIT_CONFIG_GLOBAL / GIT_CONFIG_SYSTEM at a file other than /dev/null or the default location.
 */
export function branchModeHooksPathRefusal(cmd, { ticket = null, env = {} } = {}) {
  const s = typeof cmd === 'string' ? cmd : '';
  // Only a command that RUNS git (a `git` / `<dir>/git` command word) — so reading or grepping files
  // that merely mention core.hooksPath (e.g. `rg core.hooksPath scripts/lib/git-shim.mjs`) is not refused.
  if (!s || !/(?:^|[\s;&|(`$'"])(?:[\w./~-]*\/)?git(?=[\s'"]|$)/.test(s)) return null;
  if (/core\.hookspath/i.test(s)) return hooksPathRefusalText('core.hooksPath', ticket);
  if (/--config-env\b/.test(s)) return hooksPathRefusalText('--config-env', ticket);
  const assign = s.match(/\bGIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)\s*=/);
  if (assign) return hooksPathRefusalText(`GIT_CONFIG_${assign[1]}=…`, ticket);
  const re = /\b(GIT_CONFIG_GLOBAL|GIT_CONFIG_SYSTEM)\s*=\s*("([^"]*)"|'([^']*)'|(\S*))/g;
  let m;
  while ((m = re.exec(s))) {
    const val = m[3] ?? m[4] ?? m[5] ?? '';
    if (val !== '' && !configFileAllowed(m[1], val, { HOME: env.HOME ?? process.env.HOME, XDG_CONFIG_HOME: env.XDG_CONFIG_HOME ?? process.env.XDG_CONFIG_HOME })) return hooksPathRefusalText(`${m[1]}=${val}`, ticket);
  }
  return null;
}
