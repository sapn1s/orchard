/*
 * FEAT-217 — the SINGLE chokepoint that puts agent work in the memory-bounded
 * user slice `agents.slice` (MemoryHigh/MemoryMax/MemorySwapMax installed as a
 * user drop-in). Every place Orchard spawns agent work — the survival broker
 * scope (survival.ts), a direct Codex session (codex-runtime.ts) and a
 * broker-dispatched lane (dispatch-broker.ts) — routes its spawn through
 * `agentSpawnArgs`, so a runaway agent is throttled then OOM-killed by the
 * KERNEL inside the slice instead of filling host RAM+swap and freezing the
 * desktop/Brave. `OOMPolicy=kill` tears down the WHOLE scope (the agent and its
 * Bash/test/Docker children) on an OOM event, never a half-dead process tree.
 *
 * WHY A SCOPE AND NOT A SERVICE: `systemd-run --user --scope CMD` registers a
 * transient scope with the user manager and then runs CMD in systemd-run's OWN
 * process (execve in place) — so the spawned child.pid is the REAL target
 * process, kill(child.pid) reaches it, and the inherited stdio/env are the
 * target's. That is what lets the Codex runtime and the dispatch broker keep
 * their child.pid ground truth (ARCH-017) and their timeout SIGTERM while still
 * landing the work in the slice cgroup. (Empirically confirmed 2026-11-28:
 * child.pid.comm == the target, /proc/<pid>/cgroup under agents.slice,
 * kill(child.pid) terminates it, env and stdin/stdout pass through.)
 *
 * The Orchard SERVER itself stays OUTSIDE agents.slice (it runs under
 * app.slice/claude-station.service) — only these transient agent scopes join it.
 */

import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/*
 * MemoryMax is resolved to an ABSOLUTE BYTE COUNT, never passed through as a raw
 * systemd token (round 3). A surface-grammar regex was broken from both sides by
 * the independent review: values it ALLOWED were still rejected by systemd-run so
 * every launch failed (`0`, `0%`, `150%`, `100.5%`, `99999999999999T`), and
 * `18446744073709551615` was ACCEPTED silently as "no cap at all". Percent and
 * `infinity` are dropped entirely — the whole point is a real cap, and a percent
 * resolves against the slice differently than an operator expects.
 *
 * So: accept only a positive integer with an optional K/M/G/T suffix (base 1024,
 * case-insensitive), compute the byte count exactly in BigInt (no overflow), and
 * require 64M <= bytes <= this machine's physical RAM. Anything else — out of
 * range, overflow, wrong shape — warns loudly and falls back to the 10G default.
 * We ALWAYS emit `MemoryMax=<bytes>`, so systemd-run can neither reject the value
 * nor silently treat it as uncapped.
 */
const BYTES_PER = { '': 1n, K: 1024n, M: 1024n ** 2n, G: 1024n ** 3n, T: 1024n ** 4n };
const MIN_MEMMAX_BYTES = 64n * 1024n ** 2n;   // 64 MiB floor
const DEFAULT_MEMMAX_BYTES = 10n * 1024n ** 3n; // 10 GiB fallback
const DEFAULT_SWAPMAX_BYTES = 1n * 1024n ** 3n; // 1 GiB per-scope swap cap (r4)

const DEFAULT_SLICE = 'agents.slice';
/*
 * The slice is NOT arbitrary (round 5). Earlier rounds accepted any name that
 * matched a grammar, but an arbitrary slice is surface nobody needs and some
 * names ESCAPE the memory cap: `user.slice` / `system.slice` passed the round-4
 * regex yet sit OUTSIDE agents.slice, and any dashed name encodes a systemd
 * hierarchy that escapes too. So the override is now a tiny allow-list: an
 * opt-out token (empty / `0` / `off` / `none`) or exactly `agents.slice`.
 * Anything else warns and falls back to agents.slice — never a foreign slice.
 */
const SLICE_OPT_OUT = new Set(['', '0', 'off', 'none']);

let systemdRunOk: boolean | null = null;
/**
 * Is `systemd-run --user` usable here? Cached once per process. A real launch
 * needs the per-user systemd manager, so XDG_RUNTIME_DIR (the user-bus socket
 * dir) must also be present. Mirrors survival.ts `systemdRunAvailable`; kept
 * local so this module has no import cycle with survival.ts.
 */
export function sliceSystemdRunAvailable(): boolean {
  if (systemdRunOk !== null) return systemdRunOk;
  try {
    const r = spawnSync('systemd-run', ['--version'], { encoding: 'utf8', timeout: 4000 });
    systemdRunOk = r.status === 0 && !!process.env.XDG_RUNTIME_DIR;
  } catch {
    systemdRunOk = false;
  }
  return systemdRunOk;
}

/**
 * The slice all agent work joins. `CLAUDE_STATION_AGENT_SLICE` overrides it, but
 * only to opt out or to re-affirm agents.slice. The value is TRIMMED and lowered
 * first: an opt-out token (empty / whitespace-only / `0` / `off` / `none`) is the
 * documented opt-out; exactly `agents.slice` is agents.slice; ANY OTHER value
 * (a foreign slice like `user.slice`/`system.slice`, a dashed hierarchy name, a
 * typo) warns and falls back to agents.slice — never a slice outside the cap.
 */
export function agentSliceName(): string {
  const raw = process.env.CLAUDE_STATION_AGENT_SLICE;
  if (raw === undefined) return DEFAULT_SLICE;
  const v = raw.trim().toLowerCase();
  if (SLICE_OPT_OUT.has(v)) return ''; // documented opt-out
  if (v === DEFAULT_SLICE) return DEFAULT_SLICE;
  console.warn(
    `[orchard] FEAT-217: CLAUDE_STATION_AGENT_SLICE=${JSON.stringify(raw)} is not allowed — the ` +
      `slice is not arbitrary: use ${DEFAULT_SLICE} (the default) or an opt-out token ` +
      `(empty, 0, off, none). A foreign slice such as user.slice/system.slice or any dashed ` +
      `hierarchy name would sit OUTSIDE the memory cap, so it is ignored and ${DEFAULT_SLICE} is used.`,
  );
  return DEFAULT_SLICE;
}

/**
 * FEAT-217 r5 — tear down a transient scope unit WITHOUT blocking the event loop.
 * Both the broker timeout (hardStopLane) and the survival reap backstop must stop
 * a lane/host scope whose processes may ignore SIGTERM. The old path used a
 * blocking `spawnSync systemctl stop`: measured, that stalled the server event
 * loop ~10s AND left the unit `deactivating` ~90s until systemd's own stop
 * timeout fired. This fires everything async (no spawnSync), escalating
 * SIGTERM → (after `graceMs`) SIGKILL → `stop`+`reset-failed`, so an orphan that
 * ignores TERM is killed inside the grace and `--collect` reaps the empty scope.
 */
export function stopScopeUnit(unit: string, graceMs = 5_000): void {
  // FEAT-217 r6 — systemctl treats a unit name as a GLOB, so a name carrying
  // `* ? [ ] \` would match and stop OTHER units (e.g. `f217r5-g?-x` stopped a
  // second scope). Only act on a literal `.scope` name; log and skip otherwise.
  if (typeof unit !== 'string' || !unit.endsWith('.scope') || /[*?[\]\\]/.test(unit)) {
    console.warn(`[orchard] FEAT-217: refusing to stop scope unit ${JSON.stringify(unit)} — not a literal <name>.scope (glob metacharacters would match other units).`);
    return;
  }
  const run = (sigArgs: string[]) => {
    try {
      const p = spawn('systemctl', ['--user', ...sigArgs, unit], { stdio: 'ignore' });
      p.on('error', () => { /* systemctl missing / unit gone — best effort */ });
      p.unref?.();
    } catch { /* best effort */ }
  };
  run(['kill', '--kill-whom=all', '--signal=TERM']);
  const esc = setTimeout(() => {
    run(['kill', '--kill-whom=all', '--signal=KILL']);
    const fin = setTimeout(() => { run(['stop']); run(['reset-failed']); }, 500);
    fin.unref?.();
  }, graceMs);
  esc.unref?.();
}

/**
 * Parse a MemoryMax env value to an exact byte count, or null if it is not a
 * positive integer (optional K/M/G/T suffix, base 1024) within [64M, physical
 * RAM]. BigInt throughout, so a 20-digit value cannot overflow into a wrong cap.
 */
function parseMemMaxBytes(raw: string): bigint | null {
  const m = /^(\d+)([KMGT]?)$/i.exec(raw.trim());
  if (!m) return null;
  const bytes = BigInt(m[1]) * BYTES_PER[m[2].toUpperCase() as keyof typeof BYTES_PER];
  if (bytes < MIN_MEMMAX_BYTES) return null;
  if (bytes > BigInt(os.totalmem())) return null;
  return bytes;
}

/**
 * The per-agent MemoryMax as an ABSOLUTE BYTE COUNT string. `CLAUDE_STATION_AGENT_MEMMAX`
 * overrides the 10G default. Any value that is not a usable absolute cap NEVER
 * fails the launch and NEVER goes uncapped silently: it logs a loud warning and
 * falls back to the 10G default (itself clamped to physical RAM).
 */
export function agentMemMax(): string {
  const fallback = (DEFAULT_MEMMAX_BYTES < BigInt(os.totalmem()) ? DEFAULT_MEMMAX_BYTES : BigInt(os.totalmem())).toString();
  const raw = process.env.CLAUDE_STATION_AGENT_MEMMAX;
  if (raw === undefined) return fallback;
  const bytes = parseMemMaxBytes(raw);
  if (bytes !== null) return bytes.toString();
  console.warn(
    `[orchard] FEAT-217: CLAUDE_STATION_AGENT_MEMMAX=${JSON.stringify(raw)} is not a usable memory ` +
      `cap (want a positive integer with an optional K/M/G/T suffix, at least 64M and at most this ` +
      `machine's RAM ${os.totalmem()} bytes). Ignoring it and capping at the default 10G. Percent and ` +
      `infinity are not supported.`,
  );
  return fallback;
}

/**
 * The per-agent MemorySwapMax as an ABSOLUTE BYTE COUNT string (round 4). Without
 * it a scope's MemorySwapMax is `infinity`, so a runaway that hits the memory cap
 * just SWAPS instead of being OOM-killed — a 250M grandchild under a 150M cap was
 * observed swapping, never killed, able to eat the slice's whole shared swap and
 * starve its siblings. `CLAUDE_STATION_AGENT_SWAPMAX` overrides the 1G default;
 * it goes through the SAME byte authority as MemoryMax, so a bad value warns and
 * falls back to 1G rather than failing the launch or going uncapped.
 */
export function agentSwapMax(): string {
  const fallback = (DEFAULT_SWAPMAX_BYTES < BigInt(os.totalmem()) ? DEFAULT_SWAPMAX_BYTES : BigInt(os.totalmem())).toString();
  const raw = process.env.CLAUDE_STATION_AGENT_SWAPMAX;
  if (raw === undefined) return fallback;
  const bytes = parseMemMaxBytes(raw);
  if (bytes !== null) return bytes.toString();
  console.warn(
    `[orchard] FEAT-217: CLAUDE_STATION_AGENT_SWAPMAX=${JSON.stringify(raw)} is not a usable swap ` +
      `cap (want a positive integer with an optional K/M/G/T suffix, at least 64M and at most this ` +
      `machine's RAM ${os.totalmem()} bytes). Ignoring it and capping swap at the default 1G.`,
  );
  return fallback;
}

/*
 * Is `command` an executable we can actually run? `systemd-run --scope` resolves
 * the executable ITSELF and, on a miss, fails with its own "Failed to find
 * executable …" before the target ever runs — which would MASK the caller's
 * honest ENOENT ("codex CLI not found …"). So when the target is not runnable we
 * decline to wrap and hand back the plain command: nothing runs, so there is
 * nothing to contain, and the caller's native spawn surfaces the real ENOENT.
 */
function commandRunnable(command: string): boolean {
  if (command.includes('/')) {
    try { fs.accessSync(command, fs.constants.X_OK); return true; } catch { return false; }
  }
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    try { fs.accessSync(path.join(dir, command), fs.constants.X_OK); return true; } catch { /* keep looking */ }
  }
  return false;
}

export interface AgentSliceOptions {
  /** `--unit=<name>` for the transient scope (observability; optional). */
  unitName?: string;
  /** Extra `--property=…` args appended after the slice/memory properties. */
  extraProps?: string[];
  /** Pass `--collect` so a failed/empty scope is reaped. */
  collect?: boolean;
  /**
   * Form the scope even when the slice is the empty opt-out. Survival sets this
   * — its scope is also the restart-protection cgroup, which it needs regardless
   * of whether the slice caps memory. Codex/broker leave it false: their scope
   * exists SOLELY to join the slice, so an empty slice means a plain spawn.
   */
  alwaysScope?: boolean;
}

export interface AgentSpawnPlan {
  /** The binary to spawn — `systemd-run` when scoped, else the original command. */
  command: string;
  /** The argv for `command`. */
  args: string[];
  /** True when the plan wraps the command in a transient systemd scope. */
  scoped: boolean;
  /** The slice the scope joined, or null (opt-out / unscoped). */
  slice: string | null;
  /** The MemoryMax applied, or null (opt-out / unscoped). */
  memMax: string | null;
  /** The MemorySwapMax applied, or null (opt-out / unscoped). */
  swapMax: string | null;
}

/**
 * Plan a spawn that lands `command args` inside `agents.slice`. Returns the
 * `systemd-run --user --scope …` wrapping when a scope is wanted AND systemd-run
 * is available, otherwise the plain command (honest fallback: non-systemd host,
 * slice opt-out, or — for survival — never reached because survivalEnabled()
 * already requires systemd-run). The caller spawns `plan.command` with
 * `plan.args`; because `--scope` execs the command in place, child.pid, stdio
 * and env all belong to the target process.
 */
export function agentSpawnArgs(
  command: string,
  commandArgs: string[],
  opts: AgentSliceOptions = {},
): AgentSpawnPlan {
  const slice = agentSliceName(); // '' => documented opt-out
  const wantScope = opts.alwaysScope || !!slice;
  if (!wantScope || !sliceSystemdRunAvailable() || !commandRunnable(command)) {
    return { command, args: commandArgs, scoped: false, slice: null, memMax: null, swapMax: null };
  }
  const memMax = slice ? agentMemMax() : null;
  const swapMax = slice ? agentSwapMax() : null;
  const sliceProps = slice
    ? [`--slice=${slice}`, `--property=MemoryMax=${memMax}`, `--property=MemorySwapMax=${swapMax}`, '--property=OOMPolicy=kill']
    : [];
  const argv = [
    '--user', '--scope', '--quiet',
    // FEAT-217 r6 — CRITICAL: systemd-run expands `$` in the command's ARGV by
    // default (`$HOME`→its value, `${X}`→value, `a$$b`→a$b, and `$(id)` is DROPPED
    // ENTIRELY, with a warning on stderr). That silently corrupts every wrapped
    // spawn — broker task prompts, codex, release, land, terminal claude. Turn it
    // off so argv reaches the child byte-for-byte. (systemd >=254; host is 262.)
    '--expand-environment=no',
    ...(opts.collect ? ['--collect'] : []),
    ...(opts.unitName ? [`--unit=${opts.unitName}`] : []),
    ...sliceProps,
    ...(opts.extraProps ?? []),
    command, ...commandArgs,
  ];
  return { command: 'systemd-run', args: argv, scoped: true, slice: slice || null, memMax, swapMax };
}
