/**
 * ClaudeRuntime — the AgentRuntime backed by `@anthropic-ai/claude-agent-sdk`
 * (FEAT-037 P1). This is the current agent-bridge engine path, verbatim, moved
 * behind the `AgentRuntime` seam: it wraps the SDK's `query()` object, the
 * hand-rolled multi-turn `InputQueue<SDKUserMessage>`, `canUseTool`,
 * `setPermissionMode`, `interrupt`, `supportedModels` and the spawn override.
 * There is intentionally no behaviour change from when this lived inline.
 *
 * Auth: OAuth only. The SDK reads ~/.claude/.credentials.json. There is
 * deliberately no API-key path anywhere in this project.
 *
 * This is the ONLY file above session-mutations.ts that imports the SDK.
 */
import { guardConfigFromEnv, subagentStopVerdict, type LaneGuardState, type StopVerdictDeps } from '../park-guard.ts';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { execFileSync, execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query, type Options, type SDKMessage, type SDKUserMessage, type PermissionResult } from '@anthropic-ai/claude-agent-sdk';
// FEAT-096: the policy is imported, never reimplemented — the enforcing hook and
// the counting report must not each carry their own idea of "allowed" (ARCH-008).
import { decide, stillAvailableHere } from '../../../scripts/lib/orchestrator-profile.mjs';
// FEAT-108 — git writes are denied for EVERY agent session (orchestrator AND
// lane), a different axis from the orchestrator profile: `decide()` lets a lane
// keep everything, but BUG-155 was a lane committing private paths. Same
// PreToolUse callback, runs first, gated only by its own escape hatch.
import { gitWriteBlockEnabled } from '../../../scripts/lib/git-write-policy.mjs';
import { installGitShim, gitShimMissingRefusal } from '../../../scripts/lib/git-shim.mjs';
import { getShimSecret, getShimBootId } from '../../../scripts/lib/git-shim-secret.mjs';
// FEAT-108 round 2 — the git-write decision is now grant-aware: a runtime,
// per-project, revocable grant (git-grant-store.mjs, host-memory only) can lift
// the block WITHOUT relaunching, and a granted commit/push still runs the
// mandatory leak gate. evaluateGitWrite folds all three onto the round-1
// classifier; the leak-gate runner is injected from here (a real subprocess).
import { evaluateGitWriteAsync, beginGitWriteToolCall, endGitWriteToolCall, endGitWriteToolCalls, endGitWriteAgent, denyGitWriteToolCall } from '../../../scripts/lib/git-grant.mjs';
import { hostLeakGatePath, ownProjectArgs, ownProjectArgsAsync, passReport, hostGateBanner, capGateOutput, commitScopePasses, repoContentFingerprintAsync } from '../leak-gate-host.ts';
import { checkPrePushHook } from '../../../scripts/lib/pre-push-hook.mjs';
// FEAT-124 — an UNJUSTIFIED Fable (`model: fable`) dispatch is rerouted UP to
// Opus on this same PreToolUse callback. A different axis again: model-keyed, not
// tool-name-keyed, and it REWRITES (updatedInput) rather than denies, so the lane
// still runs — on the sanctioned ceiling. Fleet-wide like the git block. See the
// module header for the reroute-not-deny and hard-coded-Opus rationale.
import { decideFableTier, fableTierGateEnabled } from '../../../scripts/lib/fable-tier-policy.mjs';
// FEAT-129 — the advisory "file busy" lock. A different axis again from the three
// above: PATH-keyed, not tool- or model-keyed. Many lanes/sessions share ONE
// working tree, so a whole-file `Write` or a git-tree Bash mutation (`git checkout
// -- f`, `reset --hard`, `stash`, `show HEAD:f > f`, `echo … > f`) silently drops a
// concurrent lane's uncommitted hunk — none of which carries the Edit tool's
// staleness guard. This claims a per-path lockfile before such a mutation and DENIES
// a foreign-live collision with a "file locked by lane X" signal. Rides the SAME
// PreToolUse callback; fleet-wide; default ON; reaps dead/stale locks so it never
// wedges. See file-lock.mjs for the reclaim-when-dead-or-stale reliability argument.
import { evaluateFileLock, fileLockEnabled, refreshOwnedLocks, heartbeatIntervalMs } from '../../../scripts/lib/file-lock.mjs';
// FEAT-106 — the Stop hook lands at `.orchard/hooks/…` in the consolidated layout
// and `scripts/hooks/…` in the legacy one. Resolve BOTH ends through this:
// the dest in the target project (cwd) AND the source in this repo (REPO_ROOT,
// which has no `.orchard/` so it falls through to the legacy path).
import { resolveStopHookFile } from '../../../scripts/lib/board-path.mjs';
// Fixture-pollutes-reality guard: refuse to spawn a session that would write a
// throwaway transcript into the user's REAL ~/.claude/projects store. Inert in
// production; fires only for a verification harness that isolated its data dir
// but forgot to isolate the CLI's transcript store (CLAUDE_CONFIG_DIR).
import { assertSessionStoreIsolated, dataDir } from '../../lib/paths.ts';
import { getBranchBinding, applyBranchBindingEnv } from '../branch-binding-store.ts';
import { branchTurnEndRehash } from '../../../scripts/lib/branch-turn-end.mjs';
import { branchModeHooksPathRefusal } from '../../../scripts/lib/hooks-path-guard.mjs';
import { accountingDirBashWriteRefusal } from '../../../scripts/lib/ref-accounting.mjs';
// FEAT-191 Phase 5 — pilot metric events (best-effort; emission never changes a tool decision).
import { eventsPath, recordRefusal } from '../../../scripts/lib/ticket-branch-metrics.mjs';
import { decideTicketWrite } from '../../../scripts/lib/agent-git-policy.mjs';
import { CLI_TURN_ENV } from '../turn-state.mjs'; // BUG-159 r10 — what the turn owner needs the CLI to emit
import type {
  AgentRuntime,
  ProviderError,
  ProviderErrorKind,
  RuntimeCapabilities,
  RuntimeMessage,
  RuntimeInitOutcome,
  RuntimeModel,
  RuntimeStartConfig,
} from './runtime.ts';

/* ------------------------------------------------------------------------- *
 * BUG-031 — Claude's native failure dialect → the provider-agnostic taxonomy.
 *
 * Ground truth (probed live on claude CLI 2.1.222, invalid-model scratch run,
 * plus sdk.d.ts): a terminal API failure is carried as a SYNTHETIC assistant
 * frame — model:'<synthetic>', `is_api_error_message:true`, `error:` one of
 * SDKAssistantMessageError, content = ONE text block holding the provider's
 * own message ("API Error: 529 …" / "There's an issue with the selected
 * model…") — followed by a `result` whose subtype is LITERALLY 'success' with
 * is_error:true, terminal_reason:'api_error' and api_error_status. While the
 * CLI is still retrying, `system/api_retry` frames carry attempt/max/delay.
 * ------------------------------------------------------------------------- */
const CLAUDE_STATUS_URL = 'https://status.claude.com';

const ASSISTANT_ERROR_MAP: Record<string, { kind: ProviderErrorKind; retryable: boolean; statusUrl?: string }> = {
  overloaded: { kind: 'overloaded', retryable: true, statusUrl: CLAUDE_STATUS_URL },      // 529
  rate_limit: { kind: 'rate-limited', retryable: true },                                   // 429
  server_error: { kind: 'internal', retryable: true, statusUrl: CLAUDE_STATUS_URL },       // 5xx
  authentication_failed: { kind: 'auth-expired', retryable: false },
  oauth_org_not_allowed: { kind: 'auth-expired', retryable: false },
  billing_error: { kind: 'quota-window', retryable: false },
  invalid_request: { kind: 'internal', retryable: false },
  model_not_found: { kind: 'model-unavailable', retryable: false },
  max_output_tokens: { kind: 'internal', retryable: true },
  unknown: { kind: 'internal', retryable: false },
};

/** Minimal pushable async iterable — the SDK's multi-turn input channel. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  #items: SDKUserMessage[] = [];
  #waiters: ((v: IteratorResult<SDKUserMessage>) => void)[] = [];
  #done = false;

  push(msg: SDKUserMessage): void {
    if (this.#done) throw new Error('InputQueue: push after end');
    const w = this.#waiters.shift();
    if (w) w({ value: msg, done: false });
    else this.#items.push(msg);
  }

  end(): void {
    if (this.#done) return;
    this.#done = true;
    for (const w of this.#waiters.splice(0)) w({ value: undefined as never, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: (): Promise<IteratorResult<SDKUserMessage>> => {
        const item = this.#items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.#done) return Promise.resolve({ value: undefined as never, done: true });
        return new Promise((resolve) => this.#waiters.push(resolve));
      },
    };
  }
}

function userMessage(text: string, content?: ReadonlyArray<Record<string, unknown>>, uuid?: string): SDKUserMessage {
  return {
    type: 'user',
    // FEAT-177: when attachments are present the caller supplies the full
    // content-block array; otherwise the body stays a bare string, so a
    // text-only turn is byte-for-byte what it has always been.
    message: { role: 'user', content: content ?? text },
    parent_tool_use_id: null,
    session_id: '',
    // BUG-278: a server-owned identity uuid. The bundled Agent SDK forwards this
    // top-level field verbatim to the CLI's stream-json stdin (proven against
    // the SDK 0.3.281 ProcessTransport), and the CLI adopts it as the persisted
    // user entry's `uuid`. Omitted = the CLI mints its own, exactly as before.
    ...(uuid ? { uuid } : {}),
  } as SDKUserMessage;
}

/**
 * FEAT-055 — how long the first prompt may be HELD while the session's MCP
 * servers finish starting. Probed ground truth (see the classifier note below
 * and scripts/verify-mcp-ready.mjs): in streaming-input mode the CLI answers
 * the `mcpServerStatus` control request from ~0.6s — BEFORE any turn — and
 * `system:init` is emitted at first-TURN start, not CLI boot. So holding the
 * first prompt until every server has left `pending` gives turn one its tools,
 * and the init frame then honestly reports `connected`. Bounded: on timeout
 * the prompt is released anyway and the init frame's `pending` entry triggers
 * the existing BUG-035 honest notice (augmented with how long we waited).
 *
 * 0 disables the gate (pre-FEAT-055 behaviour). Clamped to 60s — never an
 * unbounded wait. Sessions with NO MCP servers configured never enter the
 * gate at all (zero added latency).
 */
/** BUG-187 — CLAUDE_STATION_HOOK_TIMEOUT_S: the PreToolUse hook's CLI-side timeout (seconds); unset = CLI default. */
export function hookTimeoutSecondsFromEnv(): number | null {
  const n = Number(process.env.CLAUDE_STATION_HOOK_TIMEOUT_S);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function mcpReadyBudgetMs(): number {
  const raw = Number(process.env.CLAUDE_STATION_MCP_READY_TIMEOUT_MS ?? 20_000);
  if (!Number.isFinite(raw) || raw < 0) return 20_000;
  return Math.min(raw, 60_000);
}

const GATE_POLL_MS = 300;

/* ------------------------------------------------------------------------- *
 * BUG-118 — LAUNCH PROVENANCE (round 2: an identity, not a flag).
 *
 * The response-format Stop hook is installed into every ONBOARDED project's own
 * `.claude/settings.json`, so Claude Code runs it for any session whose cwd is
 * that project — including a bare `claude` the user starts by hand. Nothing in
 * the Stop payload says who launched the session, so the hook has to be TOLD,
 * over the one channel that reaches it: the environment its CLI was spawned
 * with (hook commands are children of the CLI).
 *
 * Round 1 stamped `ORCHARD_SESSION=1` — a PRESENCE flag, which every descendant
 * process inherits. A `claude` typed into a terminal opened inside an Orchard
 * session therefore satisfied it and got advised: the user's original complaint,
 * intact. So the marker now carries the SESSION ID this launch is for, and the
 * hook only speaks when that id equals the one in its own Stop payload.
 * Inheritance copies the value but not the identity — the nested session has its
 * own new id and can never match (observed live against claude 2.1.235).
 *
 * We can state the id because we can CHOOSE it: `Options.sessionId` becomes the
 * CLI's `--session-id <uuid>` for a fresh launch (and for a fork), and a resume
 * keeps the id it resumed — both confirmed against a real CLI, where the Stop
 * payload's `session_id` came back exactly as declared.
 * ------------------------------------------------------------------------- */
export const ORCHARD_SESSION_ENV = 'ORCHARD_SESSION';

/**
 * ROUND 3 — WHY THERE IS NO REPAIR HERE, ONLY A WARNING.
 *
 * If the CLI ever reported a session id different from the one we declared, the
 * hook's equality test would stop firing for a genuine Orchard session. Round 2
 * tried to repair that automatically: the launcher wrote the rename into
 * `dataDir()/launch-claims.json` and the hook honoured the pair. But that file
 * is an ordinary file in the user's data dir — every process running as this
 * user can write it, including the hand-started `claude` sessions this gate
 * exists to exclude. It was therefore an unauthenticated request for "grade
 * session X", and an independent pass used it exactly that way (a claim dated a
 * year ahead, aimed at a foreign session id, and the hook advised a stranger).
 *
 * Bounding the timestamp would have closed that one instance; the class needs
 * the channel gone. It was covering a drift that has never been observed in any
 * live run, and its absence costs SILENCE for that unobserved case — the
 * direction this design already calls the safer one. So the drift is now
 * WATCHED and reported (below), not repaired.
 */


/* ------------------------------------------------------------------------- *
 * BUG-118 ROUND 4 — DELIVERY. A copy of the hook cannot fix, or even notice,
 * itself.
 *
 * The Stop hook is COPIED into every onboarded project. When we change the hook,
 * those copies do not change — and round 3 changed the marker from a presence
 * flag to a session id, which the round-1 copies reject. The result was the
 * worst possible shape: every genuine launched session in an already-onboarded
 * project was silently ungraded, and nothing anywhere said so, because a stale
 * hook's way of failing is to go quiet and quiet is what a compliant turn looks
 * like. Ordinary onboarding left it that way ("exists (diverged — left
 * untouched)"), and the repair was a flag nobody knew to run.
 *
 * The fix has to live on the side that is always current — here — because the
 * stale copy is, by definition, old code that knows nothing about the new
 * contract. So every launch checks the installed hook against this repo's
 * source, and:
 *   - identical            → nothing at all (the common case, one file compare).
 *   - diverged             → REWRITE it with ours, and SAY SO.
 *   - diverged, unwritable → SAY SO, loudly, naming the file. Never silent.
 *   - file absent          → nothing. The project was never onboarded, and a
 *                            launcher must not scaffold a repo behind the
 *                            user's back. Absence is not the silent-failure
 *                            class: the hook was never running there.
 *   - present but not wired into the target's .claude/settings.json → SAY SO.
 *     Claude Code never runs it, so it is disabled just as thoroughly as a
 *     stale one, and just as quietly. Reported only; settings.json is the
 *     user's file and onboard merges it, we do not rewrite it at launch.
 *
 * Why overwriting is safe here and nowhere else in the method closure: nothing
 * but this project ships `scripts/hooks/response-format-gate.mjs`, so the only
 * thing an overwrite can destroy is our OWN earlier copy. The target is a git
 * repo, so the replacement shows up in its diff and is recoverable — and we
 * announce it. Turning the gate off has three supported ways that this does not
 * touch (ORCHARD_STOP_HOOK_DISABLED, the per-project registry opt-out, and
 * removing the Stop entry from settings.json).
 *
 * Rejected alternative: make the marker satisfy the round-1 predicate too (send
 * something both `1|true|yes` AND a session id). It cannot be done in one value,
 * and a second presence-flag env var would re-arm round 1's defect — every
 * stale copy would resume advising hand-started nested sessions. That trades the
 * quiet failure back for the loud one the ticket exists to kill.
 * ------------------------------------------------------------------------- */
const RUNTIME_DIR = path.dirname(fileURLToPath(import.meta.url));
/** This repo's root: src/server/runtime → src/server → src → repo. */
const REPO_ROOT = path.resolve(RUNTIME_DIR, '..', '..', '..');

export type StopHookDelivery = {
  /** What we found (and did) for the copied hook file. */
  hook: 'not-onboarded' | 'current' | 're-synced' | 'stale-unwritable' | 'source-missing';
  /** Whether the target's own .claude/settings.json actually runs it. */
  wiring: 'wired' | 'unwired' | 'unknown';
  detail: string;
};

/** One announcement per (cwd, state) per server process — a repeat launch of an
 *  unrepairable project must not turn the log into a scroll. */
const hookDeliveryAnnounced = new Set<string>();

/** FEAT-108 — announce an OPEN git-write escape hatch at most once per process,
 *  so `ORCHARD_ALLOW_GIT_WRITE` is never a silent bypass. */
let gitHatchAnnounced = false;

/** FEAT-124 — announce an OPEN Fable-gate escape hatch at most once per process,
 *  so `ORCHARD_ALLOW_FABLE` is never a silent bypass. */
let fableHatchAnnounced = false;

/** FEAT-129 — announce an OPEN file-lock escape hatch at most once per process,
 *  so `ORCHARD_ALLOW_FILE_CLOBBER` is never a silent bypass. */
let fileLockHatchAnnounced = false;

/** FEAT-129 — record a denied colliding write on stderr, so a "file busy" refusal is visible in the run log. */
function announceFileBusy(kind: string | undefined, holder: unknown, sessionLabel?: string): void {
  const who = sessionLabel ? ` [session ${sessionLabel}]` : '';
  const h = holder && typeof holder === 'object' ? (holder as { owner?: string }).owner : null;
  const owned = h ? ` (held by \`${h}\`)` : '';
  console.warn(
    `[orchard] file-busy lock: \`${kind ?? 'write'}\` DENIED${who}${owned} — ` +
      'a concurrent lane holds this path (FEAT-129; serialize, never clobber).',
  );
}

/**
 * FEAT-124 — record a Fable-tier gate event on stderr, so both an OVERRIDE that
 * kept Fable and a REROUTE down to Opus are visible in the run log. `kind`:
 *  - 'rerouted'  : unjustified `model: fable` → rewritten to Opus (the lane runs on Opus).
 *  - 'justified' : `fable-justified: <reason>` present → Fable kept, reason recorded.
 *  - 'hatch'     : the escape hatch is open → Fable kept ungated.
 */
function announceFableTier(
  kind: 'rerouted' | 'justified' | 'hatch',
  d: { requested?: string | null; label?: string | null; justification?: string | null },
  sessionLabel?: string,
): void {
  const who = sessionLabel ? ` [session ${sessionLabel}]` : '';
  const lane = d.label ? ` lane="${d.label}"` : '';
  const req = d.requested ?? 'fable';
  if (kind === 'rerouted') {
    console.warn(
      `[orchard] Fable gate: \`model: ${req}\` REROUTED to \`opus\`${who}${lane} — ` +
        'no `fable-justified:` reason in the prompt (FEAT-124; fail-safe UP, never down).',
    );
  } else if (kind === 'justified') {
    console.warn(
      `[orchard] Fable gate: \`model: ${req}\` PERMITTED${who}${lane} — ` +
        `justified: "${d.justification ?? ''}" (FEAT-124 override — recorded).`,
    );
  } else {
    console.warn(
      `[orchard] Fable gate: \`model: ${req}\` PERMITTED ungated${who}${lane} — ` +
        'ORCHARD_ALLOW_FABLE hatch open (FEAT-124).',
    );
  }
}

// leak-gate maxBuffer — the gate's --summary stdout can exceed Node's 1 MB
// default child_process maxBuffer on a large project repo. An overflow throws
// ERR_CHILD_PROCESS_STDIO_MAXBUFFER, which the fail-closed catch blocks below
// treat as a gate failure even though the gate itself passes with 0 hits,
// blocking a clean commit/push. Give both runners a generous 64 MB ceiling so
// the gate's real exit status (not a truncation error) decides the outcome.
const LEAK_GATE_MAX_BUFFER = 64 * 1024 * 1024;

/** true when a child_process error is a maxBuffer overflow, so we can
 *  report it as a buffer problem rather than mislabel it a gate failure. */
function isMaxBufferError(e: { code?: string; message?: string }): boolean {
  // execFile (async) reports a maxBuffer overflow as ERR_CHILD_PROCESS_STDIO_MAXBUFFER;
  // execFileSync/spawnSync report the same overflow as ENOBUFS. Match both, plus any
  // future variant whose message names maxBuffer.
  return e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || e.code === 'ENOBUFS' || /maxBuffer/i.test(e.message ?? '');
}

/**
 * FEAT-108 round 2 — the mandatory leak gate for a GRANTED commit/push. Runs
 * this repo's scripts/leak-gate.mjs (the SAME gate `npm run gate` uses) as a
 * subprocess with cwd = the target project's repo, so it scans exactly the
 * tree the write would publish for the user's private tokens. Exit 0 = clean;
 * any non-zero (a leak, or the repo could not be scanned) FAILS CLOSED — a
 * granted write is permitted only when the gate can be run AND passes. Returns
 * `{ ok, detail }`; `detail` carries the gate's own capped output on failure.
 */
export function runLeakGateForRepo(
  repoPath: string | undefined | null,
  scope: { narrow?: boolean; push?: boolean } = {},
): { ok: boolean; detail: string } {
  if (!repoPath) return { ok: false, detail: 'no repo path known for this session — cannot verify the leak gate; failing closed' };
  // ARCH-023 — a push is scanned by the repo's pre-push hook over exactly the pushed range (the
  // working-tree passes below cannot see history). Without that hook the push would publish
  // unscanned commits, so it is refused here, before the grant is spent.
  if (scope.push) {
    const hook = checkPrePushHook(repoPath);
    if (!hook.ok) return { ok: false, detail: `${hostGateBanner()}\npush refused — ${hook.reason} (ARCH-023)` };
  }
  const gate = hostLeakGatePath();
  // FEAT-156 — the repo's registered project (registry, never re-derived here)
  // may waive ITS OWN project-name token; every other token still fails.
  const own = ownProjectArgs(repoPath);
  // FEAT-130 round 2 — this gate runs as a PRE-EXECUTION guard on an arbitrary
  // git-write Bash command, so it must catch BOTH shapes of the index bypass:
  //   • `git add secret && git commit`  — nothing is staged yet at guard time,
  //     so the STAGED-INDEX scan would see an empty index → the WORKING-TREE
  //     scan is what catches this.
  //   • stage the secret, clean/delete the worktree copy, then `git commit` —
  //     the working tree is clean, so the STAGED-INDEX scan (`--staged`) is what
  //     catches this (the round-1 bypass the git.ts/hook fixes also close).
  // Scan both; fail closed if EITHER the working tree or the staged index leaks,
  // or if either scan cannot be RUN. (git.ts commit() and the pre-commit hook run
  // AFTER staging, so --staged alone is complete there; only this pre-exec guard
  // needs the union.)
  const run = (args: string[]): { ok: boolean; detail: string } => {
    try {
      const stdout = execFileSync(process.execPath, [gate, ...args, ...own], { cwd: repoPath, stdio: 'pipe', timeout: 30_000, maxBuffer: LEAK_GATE_MAX_BUFFER });
      return { ok: true, detail: passReport(stdout.toString()) };
    } catch (err) {
      const e = err as { stdout?: Buffer; stderr?: Buffer; message?: string; code?: string };
      if (isMaxBufferError(e)) {
        return { ok: false, detail: `${hostGateBanner()}\nleak gate output exceeded the ${LEAK_GATE_MAX_BUFFER} byte buffer — the scan could not be read in full; failing closed (leak-gate buffer overflow)` };
      }
      const out = `${e.stdout?.toString() ?? ''}${e.stderr?.toString() ?? ''}`.trim() || e.message || 'leak gate failed';
      return { ok: false, detail: `${hostGateBanner()}\n${capGateOutput(out)}` };
    }
  };
  // FEAT-169 — SCOPE. The working-tree pass is NARROWED to the outgoing delta
  // (--changed: files the commit would add, read from the working tree) ONLY when
  // every publishing write in this command is a COMMIT. A commit adds a bounded
  // delta on top of HEAD, so scanning the whole tree needlessly re-blocked a clean
  // commit on pre-existing hits elsewhere in a real project repo (the FEAT-169
  // bug). A PUSH (or an unknown/aliased publishing verb — scope.narrow is false
  // for anything that is not a pure commit) PUBLISHES THE WHOLE HISTORY/TREE, so
  // it keeps the full-tree scan (--summary): the conservative, destination-
  // independent choice (the cross-provider plan review showed precise push-range
  // scanning via `--not --remotes` is destination-blind and can produce a
  // false-empty range — see FEAT-169). False positives in either scope are waived
  // per-repo via .leakgate-allow. The --staged index pass runs in BOTH scopes: it
  // catches the stage-then-clean-worktree bypass regardless.
  const [worktreePass, stagedPass] = commitScopePasses('--summary', !!scope.narrow);
  const tree = run(worktreePass);
  if (!tree.ok) return tree;
  const staged = run(stagedPass);
  // FEAT-156 — a PASS with waivers is logged, never silent.
  if (staged.ok && /\bwaived\b/.test(`${tree.detail}\n${staged.detail}`)) {
    console.warn(`[orchard] agent git-write leak gate PASSED with waivers (${repoPath}):\n${tree.detail}\n${staged.detail}`);
  }
  return staged;
}

const execFileAsync = promisify(execFile);

/**
 * BUG-249 — the ASYNC twin of runLeakGateForRepo, awaited by the runtime git-write
 * decision (the PreToolUse hook and /api/git-shim/decide). Byte-for-byte the same scans,
 * args, own-project exemption, SCOPE rule, 30s-per-scan timeout and FAIL-CLOSED semantics
 * as the synchronous version above — the ONLY difference is that each leak-gate scan runs
 * as `execFile` (non-blocking) instead of `execFileSync`, so the ~4.6s full-tree scan on a
 * large repo no longer freezes the single-process event loop. Any scan error/timeout/
 * non-zero still denies; no write is approved before its own scan has fully completed
 * (the caller awaits this before spending the grant).
 */
export async function runLeakGateForRepoAsync(
  repoPath: string | undefined | null,
  scope: { narrow?: boolean; push?: boolean } = {},
): Promise<{ ok: boolean; detail: string }> {
  if (!repoPath) return { ok: false, detail: 'no repo path known for this session — cannot verify the leak gate; failing closed' };
  // ARCH-023 — a push is scanned by the repo's pre-push hook over exactly the pushed range (the
  // working-tree passes below cannot see history). Without that hook the push would publish
  // unscanned commits, so it is refused here, before the grant is spent.
  if (scope.push) {
    const hook = checkPrePushHook(repoPath);
    if (!hook.ok) return { ok: false, detail: `${hostGateBanner()}\npush refused — ${hook.reason} (ARCH-023)` };
  }
  const gate = hostLeakGatePath();
  // BUG-249 r2 — resolve own-project OFF the loop too (the sync `ownProjectArgs` spawns
  // `git rev-parse` synchronously). O(1), but it belongs off the hot path like the scan.
  const own = await ownProjectArgsAsync(repoPath);
  const run = async (args: string[]): Promise<{ ok: boolean; detail: string }> => {
    try {
      const { stdout } = await execFileAsync(process.execPath, [gate, ...args, ...own], { cwd: repoPath, timeout: 30_000, maxBuffer: LEAK_GATE_MAX_BUFFER });
      return { ok: true, detail: passReport(String(stdout)) };
    } catch (err) {
      const e = err as { stdout?: string | Buffer; stderr?: string | Buffer; message?: string; code?: string };
      if (isMaxBufferError(e)) {
        return { ok: false, detail: `${hostGateBanner()}\nleak gate output exceeded the ${LEAK_GATE_MAX_BUFFER} byte buffer — the scan could not be read in full; failing closed (leak-gate buffer overflow)` };
      }
      const out = `${e.stdout ? String(e.stdout) : ''}${e.stderr ? String(e.stderr) : ''}`.trim() || e.message || 'leak gate failed';
      return { ok: false, detail: `${hostGateBanner()}\n${capGateOutput(out)}` };
    }
  };
  // Same two-pass union + SCOPE rule as runLeakGateForRepo (see its comment): working-tree
  // scan (narrowed to the outgoing delta only for a pure commit), then the --staged index
  // scan in both scopes. Sequential awaits: a non-ok working-tree pass short-circuits.
  const [worktreePass, stagedPass] = commitScopePasses('--summary', !!scope.narrow);
  const tree = await run(worktreePass);
  if (!tree.ok) return tree;
  const staged = await run(stagedPass);
  if (staged.ok && /\bwaived\b/.test(`${tree.detail}\n${staged.detail}`)) {
    console.warn(`[orchard] agent git-write leak gate PASSED with waivers (${repoPath}):\n${tree.detail}\n${staged.detail}`);
  }
  return staged;
}

/** BUG-268 — one hit as the leak-check returns it: file:line + label + kind, and
 *  NEVER the matched value / any excerpt. Mirrors leak-gate.mjs --json. A credential
 *  hit also carries `waivable` (fp computable host-side) and `source` — which commit
 *  pass found it ('staged' = the index blob, 'worktree' = the working tree) so the
 *  CLIENT can read the exact bytes it must hash.
 *  BUG-268 r3 (option b): the host NO LONGER returns the line:sha256 fingerprint /
 *  `waiverDraft`. Returning it from this read-only, no-grant endpoint was a
 *  cross-project guess-verification oracle (a caller holding the shared shim secret
 *  could name another project's grantKey). The paste-ready DRAFT line is rebuilt by
 *  `orchard-leak-check` from the caller's OWN repo bytes, which only its owner holds. */
export interface LeakCheckHit { at: string; token: string; kind: string | null; path?: string; line?: number; waivable?: boolean; source?: 'staged' | 'worktree' }
export interface LeakCheckResult {
  ok: boolean;
  verdict: 'pass' | 'fail' | 'error';
  reason?: string;
  mode?: string;
  hits: LeakCheckHit[];
  waivers?: { ownProject: number; allowlist: number; sanctioned: number };
  counts?: { hits: number; files: number; scanned: number };
}

/**
 * BUG-268 — the READ-ONLY, on-demand authoritative leak scan behind
 * /api/git-shim/leak-check. It runs the SAME commit-scope passes the commit gate
 * runs (commitScopePasses('--json', narrow:true) — worktree outgoing delta UNION
 * staged index, with the repo's own-project exemption), so its verdict EQUALS the
 * verdict a commit would get. It never writes, never spends a grant, and returns
 * a structured, LABELS-ONLY listing (no secret bytes ever leave the host). Any
 * scan that cannot be RUN (abort/exit 2/timeout/unparseable) is reported as
 * `verdict:'error'`, ok:false — fail-closed, never a false clean.
 */
export async function runLeakCheckForRepoAsync(repoPath: string | undefined | null): Promise<LeakCheckResult> {
  if (!repoPath) return { ok: false, verdict: 'error', reason: 'no repo path resolved for this project — cannot leak-check', hits: [] };
  const gate = hostLeakGatePath();
  const own = await ownProjectArgsAsync(repoPath);
  const passes = commitScopePasses('--json', true);
  // `fp` is the host-internal dedup discriminator leak-gate.mjs --json emits; it is
  // used by the merge below and NEVER copied into a response LeakCheckHit.
  const parsed: Array<{ verdict: string; mode: string; hits: Array<LeakCheckHit & { fp?: string; path?: string; line?: number }>; waivers: { ownProject: number; allowlist: number; sanctioned: number }; counts: { hits: number; files: number; scanned: number } }> = [];
  for (const p of passes) {
    let text: string | null = null;
    try {
      const { stdout } = await execFileAsync(process.execPath, [gate, ...p, ...own], { cwd: repoPath, timeout: 30_000, maxBuffer: LEAK_GATE_MAX_BUFFER });
      text = String(stdout);
    } catch (err) {
      const e = err as { stdout?: string | Buffer; stderr?: string | Buffer; code?: string | number; message?: string };
      // --json exits 1 on a FAIL verdict (with the JSON on stdout) and 2 on an
      // ABORT (unscannable / fail-closed). Only exit 1 with parseable JSON is a
      // real verdict; anything else is an error we must surface, never swallow.
      if ((e.code === 1 || e.code === '1') && e.stdout) text = String(e.stdout);
      else {
        if (isMaxBufferError({ code: typeof e.code === 'string' ? e.code : undefined, message: e.message })) return { ok: false, verdict: 'error', reason: 'leak-check output exceeded the buffer; failing closed', hits: [] };
        const detail = `${e.stderr ? String(e.stderr) : ''}`.trim() || e.message || 'leak-check scan failed';
        return { ok: false, verdict: 'error', reason: `leak-check could not scan this repo (fail-closed): ${detail.split('\n')[0]}`, hits: [] };
      }
    }
    try {
      parsed.push(JSON.parse(text ?? ''));
    } catch {
      return { ok: false, verdict: 'error', reason: 'leak-check produced unparseable output; failing closed', hits: [] };
    }
  }
  // Merge the two passes: a hit is unique by file:line + label; the verdict FAILS
  // if either pass fails; waivers summed, counts taken as the max per field.
  const seen = new Set<string>();
  const hits: LeakCheckHit[] = [];
  // `passes` and `parsed` are index-aligned (one parse per pass). A pass carrying
  // `--staged` scanned the index blob (`git show :path`); otherwise it scanned the
  // working tree. The client reads the SAME source at the hit's line number to
  // reproduce the fingerprint byte-for-byte, so the source is a plain label here —
  // never the fingerprint itself (BUG-268 r3 option b).
  //
  // The dedup key includes the host-internal `fp` (stripped below, never returned):
  // when the staged blob and the working tree hold DIFFERENT credentials at the SAME
  // file:line, the two passes carry the same at+token but different fp — they are two
  // distinct secrets, each needing its OWN client-drafted waiver, so BOTH are kept
  // (each tagged with the pass that found it). Identical content collapses to one.
  // (Deduping on at+token alone dropped the staged hit — IV c5604353, BROKEN.)
  parsed.forEach((pass, i) => {
    const source: 'staged' | 'worktree' = passes[i]?.includes('--staged') ? 'staged' : 'worktree';
    for (const h of pass.hits ?? []) {
      const key = `${h.at}\u0000${h.token}\u0000${h.fp ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({
        at: h.at, token: h.token, kind: h.kind ?? null,
        // BUG-268 r4 — forward the STRUCTURED identity the gate declares (path +
        // line) so the client never re-parses `at`. No new disclosure: `at` already
        // IS `path:line`. The host-internal `fp` is NEVER copied (oracle, option b).
        ...(typeof h.path === 'string' ? { path: h.path } : {}),
        ...(Number.isInteger(h.line) ? { line: h.line } : {}),
        ...(typeof h.waivable === 'boolean' ? { waivable: h.waivable } : {}),
        ...(typeof h.waivable === 'boolean' && h.waivable ? { source } : {}),
      });
    }
  });
  const fail = parsed.some((p) => p.verdict === 'fail') || hits.length > 0;
  const waivers = {
    ownProject: parsed.reduce((n, p) => n + (p.waivers?.ownProject ?? 0), 0),
    allowlist: parsed.reduce((n, p) => n + (p.waivers?.allowlist ?? 0), 0),
    sanctioned: parsed.reduce((n, p) => n + (p.waivers?.sanctioned ?? 0), 0),
  };
  const counts = {
    hits: hits.length,
    files: Math.max(0, ...parsed.map((p) => p.counts?.files ?? 0)),
    scanned: Math.max(0, ...parsed.map((p) => p.counts?.scanned ?? 0)),
  };
  return { ok: !fail, verdict: fail ? 'fail' : 'pass', mode: parsed.map((p) => p.mode).join(' + '), hits, waivers, counts };
}

/** BUG-272 — the PUSH-scope leak-check result behind /api/git-shim/leak-check {mode:'push'}.
 *  `verdict` is the pre-push gate's verdict for the pending push (local branch vs its upstream);
 *  `text` is the gate's OWN labels-only summary (every matched-value excerpt and every credential
 *  fingerprint stripped host-side — BUG-268 posture), capped. `range` names what was scanned. */
export interface PushLeakCheckResult {
  ok: boolean;
  verdict: 'pass' | 'fail' | 'error' | 'nothing-to-push';
  reason?: string;
  text?: string;
  range?: { branch: string; upstream: string | null; remote: string | null; remoteBranch: string; local: string; remoteSha: string | null };
}

/** BUG-268 posture for the PUSH path: the gate's push `--summary` hit lines carry an EXCERPT of
 *  the matched line (and a credential's line:sha256 waive-hint). The pre-push hook shows those to
 *  the local user, but this READ-ONLY endpoint must never return a matched value / fingerprint to
 *  a (possibly cross-project) caller. Strip each hit line to its labels — `<at>: [<label>]` — and
 *  drop any ` line:<fp>` / excerpt tail; chrome lines (ran-line, notes, footer, the PUSH mode
 *  line, the AGENT fix block) carry no secret value and pass through unchanged. */
function pushLabelsOnly(out: string): string {
  return out.split('\n').map((line) => {
    // A hit line is `<path>:<lineno>: [<label>] <excerpt/waive-hint>` (lineno may be 0 for a
    // binary/image hit). Labels never contain `]`, so keep up to the first `]` that closes the
    // first `[...]` AFTER the `:<lineno>: ` marker; everything after it is the value excerpt.
    const m = /^(.*?:\d+: \[[^\]]*\])(?:\s.*)?$/.exec(line);
    if (m) return m[1];
    // IDENTITY hits (not produced in push scope, but belt-and-braces): same treatment.
    const id = /^(IDENTITY: \[[^\]]*\])(?:\s.*)?$/.exec(line);
    if (id) return id[1];
    return line;
  }).join('\n');
}

/**
 * BUG-272 — run EXACTLY what the ARCH-023 pre-push hook runs for a bare push, so an agent can see
 * (and fix) what the user's push will be refused for BEFORE the user pushes. ARCH-023 r12: git
 * itself says what that push sends (a dry run with a capture pre-push hook, see below), and each
 * push location's captured `$2` + stdin goes to `leak-gate.mjs --summary --push-range --push-url`,
 * the hook's own command line. The gate subtracts only what that destination advertises. No
 * `--own-project` is passed — the gate self-resolves the owner from the registry, identical to the
 * hook. ADVISORY: the installed pre-push hook is the gate; this is a read-only forecast of it,
 * fail-closed on any scan error.
 */
export async function runPushLeakCheckForRepoAsync(repoPath: string | undefined | null): Promise<PushLeakCheckResult> {
  if (!repoPath) return { ok: false, verdict: 'error', reason: 'no repo path resolved for this project — cannot push-check' };
  // ARCH-023 — without the pre-push hook a push is refused BEFORE any scan, so report that first.
  const hook = checkPrePushHook(repoPath);
  if (!hook.ok) return { ok: false, verdict: 'error', reason: `a push would be refused before any scan — the pre-push leak gate is not installed (ARCH-023): ${hook.reason}` };
  // ARCH-023 r12 (orchestrator option A, WA §N two-break): the preflight no longer MODELS git's push
  // configuration. r10 and r11 hand-copied git's destination rules (upstream, pushRemote,
  // pushDefault, push.default) and each config the copy left out was a new disagreement with the
  // real push (IV mx1ofyqg F2; IV mx1phrez G1 URL branch remote, G2 matching, G4 current/simple).
  // Instead git itself is asked: a bare `git push --dry-run --porcelain` runs with core.hooksPath
  // pointed at a throwaway CAPTURE hook. git runs pre-push in a dry run too, once per push location,
  // with exactly the `$1 $2` and stdin the real installed hook would get (raw URL, real remote shas,
  // every ref a matching/current/upstream/remote.<name>.push config sends). The capture hook records
  // them and exits 1, so even a dry run is refused before anything could transmit. Each captured
  // location is then fed to the same gate command line the real hook runs.
  const ZERO = '0'.repeat(40);
  let branch = '';
  try { branch = String((await execFileAsync('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: repoPath, timeout: 10_000 })).stdout).trim(); }
  catch { branch = ''; }
  let localSha = '';
  try { localSha = String((await execFileAsync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: repoPath, timeout: 10_000 })).stdout).trim(); }
  catch { localSha = ''; }
  const noRange = { branch, upstream: null, remote: null, remoteBranch: branch, local: localSha, remoteSha: null };
  // ARCH-023 r12 rescope (option C after IV mx1q2kp3): this preflight is ADVISORY. It forecasts the
  // leak gate for a bare push; it does not promise git will accept the push (git may still reject a
  // non-fast-forward ref, for one). Every answer says so.
  const ADVISORY = 'PUSH PREFLIGHT (advisory): forecasts the pre-push leak gate for a bare `git push`. The installed pre-push hook is the only gate, and git itself may still reject the push (e.g. a non-fast-forward ref).';
  // Only a CONFIGURED remote name is ever shown. git's `$1` is the URL itself for a URL push, and
  // git's own messages quote URLs and paths, which can carry a credential or a private path (IV
  // mx1q2kp3 property 3). So git's stderr is never echoed: it is classified into a fixed reason.
  let remoteNames = new Set<string>();
  try { remoteNames = new Set(String((await execFileAsync('git', ['remote'], { cwd: repoPath, timeout: 10_000 })).stdout).split('\n').map((s) => s.trim()).filter(Boolean)); }
  catch { remoteNames = new Set(); }
  const gitRefusal = (stderr: string, code: number): string => {
    if (/upstream branch of your current branch does not match/i.test(stderr)) return 'push.default=simple: the current branch\'s name differs from its upstream branch';
    if (/not currently on a branch/i.test(stderr)) return 'HEAD is detached (no current branch)';
    if (/push\.default is "nothing"/i.test(stderr)) return 'push.default is "nothing" and no refspec is given';
    if (/has no upstream branch/i.test(stderr)) return 'the current branch has no upstream branch';
    if (/does not appear to be a git repository|Could not read from remote|unable to access|Authentication failed|could not resolve host|Connection refused|Failed to connect/i.test(stderr)) return 'the push destination could not be reached or read';
    return `git push --dry-run exited ${code}`;
  };
  let capDir: string;
  try { capDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-push-preflight-')); }
  catch (e) { return { ok: false, verdict: 'error', reason: `cannot create a scratch dir for the push preflight: ${(e as Error).message}`, range: noRange }; }
  type Dest = { name: string; url: string; lines: string[] };
  let dests: Dest[] = [];
  let dry: { code: number; stderr: string };
  try {
    const hooksDir = path.join(capDir, 'hooks');
    const capFile = path.join(capDir, 'capture');
    fs.mkdirSync(hooksDir);
    fs.writeFileSync(path.join(hooksDir, 'pre-push'), '#!/bin/sh\n{ printf \'DEST\\n%s\\n%s\\n\' "$1" "$2"; cat; printf \'END\\n\'; } >> "$ORCHARD_PUSH_CAPTURE"\nexit 1\n', { mode: 0o755 });
    dry = await new Promise<{ code: number; stderr: string }>((resolve) => {
      execFile('git', ['-c', `core.hooksPath=${hooksDir}`, 'push', '--dry-run', '--porcelain'], {
        cwd: repoPath, timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: LEAK_GATE_MAX_BUFFER,
        env: { ...process.env, ORCHARD_PUSH_CAPTURE: capFile, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
      }, (err, _stdout, stderr) => {
        const e = err as (Error & { code?: unknown; killed?: boolean; signal?: string }) | null;
        resolve({ code: !e ? 0 : (e.killed || e.signal) ? -1 : typeof e.code === 'number' ? e.code : 1, stderr: String(stderr ?? '') });
      });
    });
    let cap = '';
    try { cap = fs.readFileSync(capFile, 'utf8'); } catch { cap = ''; }
    // Blocks: DEST \n <$1> \n <$2> \n <stdin lines…> \n END. git forbids newlines in remote names/URLs.
    const rows = cap.split('\n');
    for (let i = 0; i < rows.length; i++) {
      if (rows[i] !== 'DEST') continue;
      const d: Dest = { name: rows[i + 1] ?? '', url: rows[i + 2] ?? '', lines: [] };
      let j = i + 3;
      for (; j < rows.length && rows[j] !== 'END'; j++) if (rows[j].trim()) d.lines.push(rows[j]);
      dests.push(d);
      i = j;
    }
  } finally {
    try { fs.rmSync(capDir, { recursive: true, force: true }); } catch { /* best-effort */ }
  }
  if (dry.code === -1) return { ok: false, verdict: 'error', reason: `asking git what a bare \`git push\` would send timed out after 60s (\`git push --dry-run\`). ${ADVISORY}`, range: noRange };
  if (!dests.length) {
    if (/No configured push destination/i.test(dry.stderr)) return { ok: true, verdict: 'nothing-to-push', reason: `no push destination is configured for this repo — there is nothing to push. ${ADVISORY}`, range: noRange };
    if (dry.code === 0) return { ok: true, verdict: 'nothing-to-push', reason: `a bare \`git push\` would send nothing. ${ADVISORY}`, range: noRange };
    return { ok: false, verdict: 'error', reason: `a bare \`git push\` would be refused by git itself before any leak scan: ${gitRefusal(dry.stderr, dry.code)} (run \`git push --dry-run\` to see git's own message). ${ADVISORY}`, range: noRange };
  }
  const updates = dests.flatMap((d) => d.lines);
  const first = dests.find((d) => d.lines.length) ?? dests[0];
  const f0 = (first.lines[0] ?? '').split(' ');
  const shownName = (d: Dest): string | null => (d.name && remoteNames.has(d.name) ? d.name : null);
  const range = {
    branch, upstream: null, remote: shownName(first),
    remoteBranch: (f0[2] ?? '').replace(/^refs\/heads\//, '') || branch,
    local: f0[1] && f0[1] !== ZERO ? f0[1] : localSha,
    remoteSha: f0[3] && f0[3] !== ZERO ? f0[3] : null,
  };
  if (!updates.length) return { ok: true, verdict: 'nothing-to-push', reason: `git would hand the pre-push hook no ref update (everything is up to date, or git itself rejects the refs, e.g. non-fast-forward), so there is nothing for the leak gate to judge. ${ADVISORY}`, range };
  const gate = hostLeakGatePath();
  const runGate = (url: string, stdin: string) => new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    // The same command line the installed hook execs: `leak-gate.mjs --summary --push-range --push-url="$2"`.
    const cp = spawn(process.execPath, [gate, '--summary', '--push-range', `--push-url=${url}`], { cwd: repoPath });
    let out = ''; let err = '';
    const cap = LEAK_GATE_MAX_BUFFER;
    cp.stdout.on('data', (d) => { if (out.length < cap) out += d.toString(); });
    cp.stderr.on('data', (d) => { if (err.length < cap) err += d.toString(); });
    cp.on('error', (e) => resolve({ code: 127, stdout: out, stderr: String((e as Error).message) }));
    cp.on('close', (code) => resolve({ code: code == null ? 1 : code, stdout: out, stderr: err }));
    cp.stdin.on('error', () => { /* gate read all it needed */ });
    try { cp.stdin.end(stdin); } catch { /* child already gone */ }
  });
  const lines = (s: string): string[] => s.split('\n').map((l) => l.trim()).filter(Boolean);
  const texts: string[] = [];
  let failed = false;
  // A location git hands no ref update to (all up to date there) transmits nothing; the hook passes it.
  const judged = dests.filter((d) => d.lines.length);
  for (let i = 0; i < judged.length; i++) {
    const d = judged[i];
    const result = await runGate(d.url, `${d.lines.join('\n')}\n`);
    const combined = `${result.stdout}${result.stdout && result.stderr ? '\n' : ''}${result.stderr}`.trim();
    // Never echo the URL itself: it can carry an embedded credential. $1 is a remote name, or the
    // URL itself for a URL push, so it is only shown when it is a configured remote name.
    const nm = shownName(d);
    const who = nm ? ` of ${nm}` : '';
    const label = judged.length > 1 ? `PUSH LOCATION ${i + 1}/${judged.length}${who}:\n` : '';
    if (result.code === 0 || result.code === 1) {
      if (result.code === 1) failed = true;
      texts.push(`${label}${pushLabelsOnly(combined)}`);
      continue;
    }
    // BUG-272 — surface the REAL abort cause, not the first stdout line (the gate's banner).
    const cause = lines(result.stderr).find((l) => /ABORT|invalid|unreadable|cannot|refus|fail-closed/i.test(l))
      ?? lines(result.stderr)[0]
      ?? lines(combined)[0]
      ?? 'the push-range scan could not be run';
    const where = judged.length > 1 ? ` (push location ${i + 1}/${judged.length}${who})` : '';
    return { ok: false, verdict: 'error', reason: `push-range scan aborted (fail-closed)${where}: ${cause.slice(0, 300)}`, range };
  }
  const text = capGateOutput(`${ADVISORY}\n${texts.join('\n')}`);
  return failed ? { ok: false, verdict: 'fail', text, range } : { ok: true, verdict: 'pass', text, range };
}


/** FEAT-108 round 2 — one stderr line per permitted/blocked-by-gate agent git
 *  write, so a runtime grant is never a silent standing permission. */
function announceGitWrite(kind: 'permitted' | 'gate-blocked', offender: string, sessionLabel?: string): void {
  const who = sessionLabel ? ` [session ${sessionLabel}]` : '';
  if (kind === 'permitted') {
    console.warn(`[orchard] git-write PERMITTED by a runtime grant: \`${offender}\`${who} (FEAT-108 grant — recorded).`);
  } else {
    console.warn(`[orchard] git-write GRANTED but the leak gate FAILED: \`${offender}\`${who} refused (FEAT-108 — the gate is never lifted).`);
  }
}

/**
 * FEAT-191 — best-effort (like the rest of the FEAT-108 command-string hook): refuse a branch-mode
 * session's Bash command when it writes a path in the MAIN checkout. The Edit/Write path guard and
 * the git hooks are the authoritative guards; this catches the careless `sed -i ~/projects/…/x`
 * habit. A command that only READS the main path (no write operator) is not refused.
 */
function branchModeBashMainPathRefusal(cmd: string, binding: { worktree: string; mainWorktree?: string | null; ticket: string }): string | null {
  // FEAT-191 actor=user — the host-owned ref-accounting journal is never written from a branch-mode session.
  const acc = accountingDirBashWriteRefusal(cmd, { ticket: binding.ticket });
  if (acc) return acc;
  const main = binding.mainWorktree;
  if (!main || !cmd || !cmd.includes(main)) return null;
  const WRITE = /(?:>>?[^|&=]|\btee\b|\bsed\s+-i|\bcp\b|\bmv\b|\brm\b|\btruncate\b|\bdd\b)/;
  if (!WRITE.test(cmd)) return null;
  return [
    `orchard: this Bash command is refused — it writes a path in the MAIN checkout (${main}) from a per-ticket branch-mode session for ${binding.ticket} (FEAT-191, best-effort).`,
    `Write your ticket worktree instead: ${binding.worktree}`,
  ].join('\n');
}

/**
 * FEAT-152 — the ORCH-BYPASS audit ledger: ONE FILE PER RECORD.
 *
 * Round 4 (design change, WA §N). Rounds 1-3 appended rows to a single shared
 * `orch-bypass-audit.jsonl`, and three independent clean-room refutations broke
 * that append three different ways — a swallowed error, an unchecked short
 * write, then orphaned partial bytes fused with the next row AND concurrent
 * sessions interleaving inside one row. Each was a property of appending to one
 * shared file, so the append is gone rather than patched again:
 *
 *   1. the record is written to a temp file `.<name>.tmp` in the record dir,
 *      opened O_CREAT|O_EXCL|O_NOFOLLOW (a fresh regular file, never a
 *      pre-existing path, never followed through a symlink), written in FULL
 *      (short writes looped, a no-progress write is a failure) and fsync'd;
 *   2. it is published NO-CLOBBER with ONE `link(2)` to
 *      `<iso-ts>-<session>-<rand>.json`, then the temp is unlinked. `link`
 *      fails EEXIST if the final name already exists, so a planted/colliding
 *      target is REFUSED (deny), never silently overwritten as `rename` would
 *      (FEAT-152 F1). Hardlinks within one directory are supported on the data
 *      dir's filesystem (btrfs/ext4/xfs); and
 *   3. the record DIRECTORY is fsync'd so the publish itself is durable.
 *
 * A reader therefore sees each record complete or not at all: partial rows,
 * fused rows and cross-session interleaving are impossible by construction
 * (every writer owns its own file). Only an allow follows step 3; ANY failure
 * deletes the temp (and a published-but-not-durable record) best-effort and
 * returns false, so the caller DENIES and the count does not advance. Unlike
 * the FEAT-108 git-write audit (a note about a decision made elsewhere), this
 * record IS what makes the bypass legitimate, so its durable write is a
 * precondition of the allow.
 *
 * The legacy `orch-bypass-audit.jsonl` (rounds 1-3) is left exactly where it
 * is — never read, migrated or appended to. `dataDir()` is HOST-side, never the
 * project repo, so nothing lands in a public-bound tree.
 */
export const ORCH_BYPASS_REASON_CAP = 2000;
export const ORCH_BYPASS_COMMAND_CAP = 500;
const ORCH_BYPASS_LABEL_CAP = 200;

/** The one place the record directory is named (writer + reader both use it). */
export function orchBypassAuditDir(): string {
  return path.join(dataDir(), 'orch-bypass-audit');
}

/**
 * Read every PUBLISHED record. Temp files (dot-prefixed) are in-flight writes
 * and are skipped; any file that does not parse is reported by name rather
 * than silently dropped. Records come back sorted by file name (= time).
 *
 * This is a RAW disk view for audit/review, NOT the per-session count source
 * (FEAT-152 F2). The running `#N this session` count is owned solely by the
 * in-memory tally in `makeOrchBypassRecorder`, advanced only on a durably
 * committed bypass. A denied bypass whose directory-fsync AND rollback-unlink
 * both fail can leave one un-withdrawn record here — a documented OVER-report
 * (never an under-report). Because the count never comes from this directory,
 * such a leftover changes neither the reported count nor any allow/deny
 * outcome. Do not wire a per-session count off `records.length`.
 */
export function readOrchBypassAudit(): { records: Record<string, unknown>[]; unparseable: string[] } {
  const dir = orchBypassAuditDir();
  const records: Record<string, unknown>[] = [];
  const unparseable: string[] = [];
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return { records, unparseable }; }
  for (const name of names.sort()) {
    if (name.startsWith('.') || !name.endsWith('.json')) continue;
    try { records.push(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))); } catch { unparseable.push(name); }
  }
  return { records, unparseable };
}

function capString(v: unknown, cap: number): { value: string | null; truncated: boolean } {
  if (typeof v !== 'string') return { value: null, truncated: false };
  return v.length > cap ? { value: v.slice(0, cap), truncated: true } : { value: v, truncated: false };
}

function recordOrchBypass(rec: {
  count: number;
  reason: string;
  command: string;
  sessionId?: string | null;
  sessionLabel?: string | null;
}): boolean {
  const at = new Date().toISOString();
  const reason = capString(rec.reason, ORCH_BYPASS_REASON_CAP);
  // Capped: the audit is "which escape, when, why", not a place to re-store an
  // arbitrary payload the command may carry.
  const command = capString(rec.command, ORCH_BYPASS_COMMAND_CAP);
  const record = {
    at,
    event: 'orch-bypass',
    count: rec.count,
    sessionId: capString(rec.sessionId, ORCH_BYPASS_LABEL_CAP).value,
    sessionLabel: capString(rec.sessionLabel, ORCH_BYPASS_LABEL_CAP).value,
    reason: reason.value,
    ...(reason.truncated ? { reasonTruncated: true } : {}),
    command: command.value,
    ...(command.truncated ? { commandTruncated: true } : {}),
  };
  const dir = orchBypassAuditDir();
  const sess = String(rec.sessionId ?? rec.sessionLabel ?? 'nosession').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64);
  const name = `${at.replace(/[:.]/g, '-')}-${sess}-${randomBytes(12).toString('hex')}.json`;
  const finalPath = path.join(dir, name);
  const tmpPath = path.join(dir, `.${name}.tmp`);
  const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW, O_CREAT, O_EXCL, O_WRONLY, O_NONBLOCK } = fs.constants;
  let dirFd = -1;
  let fd = -1;
  let tmpCreated = false;
  let published = false;
  try {
    // A missing-but-writable data dir is a legitimate first write — create it.
    // Anything already at the path that is not a real directory (a file, a
    // FIFO, a symlink) is refused below: O_DIRECTORY|O_NOFOLLOW + fstat.
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    dirFd = fs.openSync(dir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    const dst = fs.fstatSync(dirFd);
    if (!dst.isDirectory()) throw Object.assign(new Error('ORCH-BYPASS record dir is not a directory'), { code: 'ENOTDIR' });
    const buf = Buffer.from(JSON.stringify(record) + '\n', 'utf8');
    fd = fs.openSync(tmpPath, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_NONBLOCK, 0o600);
    tmpCreated = true;
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw Object.assign(new Error('ORCH-BYPASS temp record is not a regular file'), { code: 'ENOTREG' });
    // Write the FULL buffer; a short write continues from the returned offset,
    // a no-progress write is a failure (never spun on).
    let written = 0;
    while (written < buf.length) {
      const n = fs.writeSync(fd, buf, written, buf.length - written, null);
      if (typeof n !== 'number' || n <= 0) {
        throw Object.assign(
          new Error(`ORCH-BYPASS audit write made no progress (${written}/${buf.length} bytes)`),
          { code: 'ESHORTWRITE' },
        );
      }
      written += n;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = -1;
    // NO-CLOBBER publish (FEAT-152 F1): link(2) fails EEXIST if `finalPath`
    // already exists, so a planted or colliding target is refused rather than
    // overwritten (renameSync would silently clobber). The temp is dropped
    // once the final name shares its inode; a leftover dot-temp is skipped by
    // readers, so its cleanup is best-effort and never fatal.
    fs.linkSync(tmpPath, finalPath);
    published = true;
    try { fs.unlinkSync(tmpPath); tmpCreated = false; } catch { /* readers skip the dot-temp */ }
    // The record must have landed, as the file we wrote, in the directory we
    // are about to fsync — not somewhere a swapped path pointed the publish.
    const fst = fs.lstatSync(finalPath);
    const dnow = fs.lstatSync(dir);
    if (!fst.isFile() || fst.ino !== st.ino || fst.dev !== st.dev || dnow.ino !== dst.ino || dnow.dev !== dst.dev) {
      throw Object.assign(new Error('ORCH-BYPASS record did not land where it was written'), { code: 'EMOVED' });
    }
    // Durable: the publish is only on disk once its directory is synced.
    fs.fsyncSync(dirFd);
  } catch (err) {
    // FAIL CLOSED for ANY failure. Withdraw what we wrote (best effort) so a
    // denied bypass leaves no temp and no un-durable record behind.
    if (fd >= 0) { try { fs.closeSync(fd); } catch { /* best effort */ } }
    if (tmpCreated) { try { fs.unlinkSync(tmpPath); } catch { /* best effort */ } }
    if (published) { try { fs.unlinkSync(finalPath); } catch { /* best effort */ } }
    const who = rec.sessionLabel ? ` [session ${rec.sessionLabel}]` : '';
    console.warn(
      `[orchard] ORCH-BYPASS AUDIT FAILED${who} — record not durably written (${dir}): ` +
      `${(err as Error).message}. Bypass DENIED (fail closed, FEAT-152 — an unauditable bypass never runs).`,
    );
    return false;
  } finally {
    if (dirFd >= 0) { try { fs.closeSync(dirFd); } catch { /* best effort */ } }
  }
  const who = rec.sessionLabel ? ` [session ${rec.sessionLabel}]` : '';
  console.warn(`[orchard] ORCH-BYPASS #${rec.count}${who} (FEAT-152 — logged & reviewed): ${reason.value}`);
  return true;
}

/**
 * BUG-226 round 3 — append the "Still available here" help to a profile refusal
 * message, from the ONE helper that derives it from the grant authority. GUARDED:
 * these messages fire BECAUSE the profile module just threw, so calling back into
 * it unguarded could re-throw inside the hook — a throw here must degrade to the
 * bare message, never take the session down.
 */
function withProfileHelp(message: string): string {
  try {
    return `${message}\n\n${stillAvailableHere().join('\n')}`;
  } catch {
    return message;
  }
}

/**
 * BUG-226 round 3 — the "could not be evaluated" fail-closed reason, in ONE place.
 * It was typed identically at two refusal sites (the FEAT-152 inner catch and the
 * registered callback's outer catch); a duplicated string is a second owner that
 * drifts, and the plan review caught that appending help to one copy and not the
 * other would mint exactly that. One builder, both sites.
 */
function profileEvalFailedReason(detail: string): string {
  return withProfileHelp(
    'Orchestrator tool profile: the permission decision could not be evaluated ' +
      `(${detail}); denied (fail closed, FEAT-152). Dispatch a lane instead.`,
  );
}

/**
 * FEAT-152 — the stateful glue between a pure `decide()` bypass verdict and what
 * the PreToolUse hook must DO about it, in ONE place so the count, the ledger
 * row and the allow-reason are defined together (ARCH-010) and can be driven by
 * a test without launching a model. Returns a per-session recorder: each call
 * bumps the session's running count, appends the audit row, and yields the
 * `allow` hook output whose reason surfaces the running count so drift is
 * visible in context. No hard cap.
 */
export function makeOrchBypassRecorder(ctx: { sessionId?: string | null; sessionLabel?: string | null } = {}) {
  let count = 0;
  return (bypass: { reason: string; command: string }) => {
    // Try the NEXT number, but only COMMIT it if the row is durably persisted.
    const attempt = count + 1;
    const logged = recordOrchBypass({
      count: attempt,
      reason: bypass.reason,
      command: bypass.command,
      sessionId: ctx.sessionId ?? null,
      sessionLabel: ctx.sessionLabel ?? null,
    });
    if (!logged) {
      // FAIL CLOSED — the bypass could not be durably audited, so it must not
      // run. The count is NOT advanced (nothing was bypassed), and the denial
      // never claims it was logged. Requirement #2: no bypass is silent.
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse' as const,
          permissionDecision: 'deny' as const,
          permissionDecisionReason: withProfileHelp(
            'ORCH-BYPASS refused: this command carried a valid `# ORCH-BYPASS:` marker, but the ' +
              'audit ledger could not be written, so the bypass cannot be recorded. FEAT-152 requires ' +
              'every bypass to be durably logged — an unauditable bypass is DENIED (fail closed), never ' +
              'run silently. Fix the record directory (dataDir()/orch-bypass-audit/) or dispatch a lane instead.',
          ),
        },
      };
    }
    count = attempt;
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse' as const,
        permissionDecision: 'allow' as const,
        permissionDecisionReason:
          `ORCH-BYPASS #${count} this session — allowed and LOGGED with its reason (FEAT-152). ` +
          'Use only when the output IS the direct input to your next decision; ' +
          'not for exploring, reading-to-understand, or verification.',
      },
    };
  };
}

/** The shape a PreToolUse hook callback returns: `{}` means allow / no decision. */
type PreToolUseHookResult = {
  hookSpecificOutput?: {
    hookEventName: 'PreToolUse';
    permissionDecision?: 'allow' | 'deny';
    permissionDecisionReason?: string;
    updatedInput?: Record<string, unknown>;
  };
};

/**
 * FEAT-152 (round 3) — the orchestrator-profile branch of the PreToolUse hook,
 * extracted so the EXACT fail-closed decision the hook runs can be driven by a
 * test without launching a session (the hook calls this; the test calls this —
 * one source, ARCH-010). Grades the input with `decide()` and, on a valid
 * `# ORCH-BYPASS:` marker, runs the per-session `orchBypass` recorder.
 *
 * A throw on this path — `decide()` or the recorder — is caught HERE and turned
 * into a DENY with a specific reason. This is NOT the only fail-closed boundary:
 * the registered callback also runs shared code (git block, Fable gate, file
 * lock) BEFORE calling this, so its own outer catch denies in a profile session
 * too (round 4). For a restrictive profile, "could not evaluate" is DENY.
 */
export function evaluateOrchestratorProfileHook(
  input: { tool_name?: string; tool_input?: unknown; agent_id?: string | null },
  orchBypass: (b: { reason: string; command: string }) => PreToolUseHookResult,
): PreToolUseHookResult {
  let d: ReturnType<typeof decide>;
  try {
    d = decide({
      toolName: input.tool_name ?? '',
      toolInput: input.tool_input,
      agentId: input.agent_id ?? null,
    });
  } catch (err) {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: profileEvalFailedReason((err as Error).message),
      },
    };
  }
  if (d.bypass) {
    try {
      return orchBypass(d.bypass);
    } catch (err) {
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: withProfileHelp(
            'ORCH-BYPASS refused: the bypass could not be recorded ' +
              `(${(err as Error).message}); denied (fail closed, FEAT-152 — an unauditable bypass never runs).`,
          ),
        },
      };
    }
  }
  if (d.allow || !d.reason) return {};
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: d.reason,
    },
  };
}

function shortHash(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

/**
 * Keep the project's copy of the Stop hook current, and never fail silently.
 * Pure of exceptions: any surprise degrades to a report, never to a failed
 * launch. Exported for the BUG-118 suite, which drives every branch.
 */
export function ensureCurrentStopHook(
  cwd: string | undefined | null,
  { warn = (m: string) => console.warn(m) }: { warn?: (m: string) => void } = {},
): StopHookDelivery {
  const announce = (key: string, message: string) => {
    if (hookDeliveryAnnounced.has(key)) return;
    hookDeliveryAnnounced.add(key);
    warn(message);
  };
  try {
    if (!cwd) return { hook: 'not-onboarded', wiring: 'unknown', detail: 'no cwd' };
    // FEAT-106 — `.orchard/hooks/…` if the project is migrated, else legacy
    // `scripts/hooks/…`. `destRel` names it host-relative for the diagnostics.
    const dest = resolveStopHookFile(cwd);
    const destRel = path.relative(cwd, dest).split(path.sep).join('/');
    if (!fs.existsSync(dest)) {
      return { hook: 'not-onboarded', wiring: 'unknown', detail: `${destRel} absent — project not onboarded` };
    }

    // Wiring: present-but-unwired is disabled just as silently as stale.
    let wiring: StopHookDelivery['wiring'] = 'unknown';
    try {
      const settings = fs.readFileSync(path.join(cwd, '.claude', 'settings.json'), 'utf8');
      // FEAT-106 — the match is on the hook's BASENAME, so it accepts either
      // command form: `scripts/hooks/response-format-gate.mjs` (legacy) or
      // `.orchard/hooks/response-format-gate.mjs` (consolidated).
      wiring = settings.includes('response-format-gate.mjs') ? 'wired' : 'unwired';
    } catch {
      wiring = 'unwired'; // no settings file at all → Claude Code runs nothing
    }
    if (wiring === 'unwired') {
      announce(
        `${cwd}::unwired`,
        `[orchard] response-format hook is installed at ${dest} but NOT wired into ${path.join(cwd, '.claude/settings.json')} — ` +
          'Claude Code will never run it, so this project produces no format grading. Re-run onboard on it to restore the Stop entry (BUG-118).',
      );
    }

    const srcHook = resolveStopHookFile(REPO_ROOT);
    const srcRel = path.relative(REPO_ROOT, srcHook).split(path.sep).join('/');
    let srcBytes: Buffer;
    try {
      srcBytes = fs.readFileSync(srcHook);
    } catch {
      announce(
        '::source-missing',
        `[orchard] cannot read this repo's ${srcRel} (${srcHook}) — ` +
          'installed copies cannot be checked for staleness, so format grading may be running old code (BUG-118).',
      );
      return { hook: 'source-missing', wiring, detail: 'source hook unreadable' };
    }

    let destBytes: Buffer | null = null;
    try { destBytes = fs.readFileSync(dest); } catch { destBytes = null; }
    if (destBytes && destBytes.equals(srcBytes)) {
      return { hook: 'current', wiring, detail: `identical (${shortHash(srcBytes)})` };
    }

    const was = destBytes ? shortHash(destBytes) : 'unreadable';
    try {
      fs.writeFileSync(dest, srcBytes);
      announce(
        `${cwd}::resynced`,
        `[orchard] replaced a STALE response-format Stop hook in ${cwd} (${was} → ${shortHash(srcBytes)}). ` +
          'A hook copy older than the launcher stops grading silently, so it is re-synced on launch (BUG-118).',
      );
      return { hook: 're-synced', wiring, detail: `${was} → ${shortHash(srcBytes)}` };
    } catch (err) {
      announce(
        `${cwd}::unwritable`,
        `[orchard] the response-format Stop hook in ${cwd} is STALE (${was}, expected ${shortHash(srcBytes)}) and could not be ` +
          `replaced: ${(err as Error).message}. Sessions here are probably NOT being graded. ` +
          `Fix with: node scripts/onboard.mjs ${cwd}  (BUG-118).`,
      );
      return { hook: 'stale-unwritable', wiring, detail: `${was} != ${shortHash(srcBytes)}: ${(err as Error).message}` };
    }
  } catch (err) {
    // Delivery must never break a launch. But it must not be silent either.
    announce('::error', `[orchard] response-format hook delivery check failed: ${(err as Error).message} (BUG-118)`);
    return { hook: 'source-missing', wiring: 'unknown', detail: String((err as Error).message) };
  }
}

export class ClaudeRuntime implements AgentRuntime {
  /**
   * The reference engine: full parity, so every capability is `true`. A second
   * adapter would flip to `false` whatever it cannot honour (see runtime.ts).
   */
  readonly capabilities: RuntimeCapabilities = {
    approvals: true,
    permissionModes: true,
    // The SDK's setPermissionMode switches the query already in flight, so a live
    // change governs the running turn (see setPermissionMode below).
    permissionModeMidTurn: true,
    structuredCost: true,
    modelList: true,
    subagents: true,
    persistedTranscript: true,
    fork: true,
    effort: true,
    planMode: true,
    mcpConfig: true,
    // BUG-043: the CLI emits `background_tasks_changed` — a LEVEL signal listing
    // every background task alive right now (proven live in BUG-037's capture),
    // so this engine can answer "does work outlive this turn" both ways.
    backgroundLifetime: 'reported',
    // FEAT-177: Claude receives image / document blocks natively as vision input.
    imageAttachments: true,
  };

  #query: ReturnType<typeof query> | null = null;
  #input = new InputQueue();
  /**
   * BUG-035: the MCP map this session was actually started with. Kept so the
   * `system:init` classifier can name the exact COMMAND behind a server the CLI
   * reports as failed — "serena (uvx …) did not start" is actionable; "serena
   * failed" is not.
   */
  #mcpServers: Record<string, unknown> = {};
  /**
   * FEAT-055 — first-prompt gate state. While `#holding` the first prompt has
   * not been pushed yet (the gate is polling `mcpServerStatus()`); `send()`s
   * arriving in that window are buffered in `#heldSends` so they can never
   * jump the queue ahead of the first prompt. `#mcpGate` records the outcome
   * so the BUG-035 pending classifier can say honestly how long we waited.
   */
  #holding = false;
  /** BUG-187 C2 — whether this runtime's initialize carried hooks. */
  #hooksSent = false;
  #heldSends: Array<{ text: string; content?: ReadonlyArray<Record<string, unknown>>; uuid?: string }> = [];
  #closed = false;
  #mcpGate: { outcome: 'ready' | 'timeout' | 'settled'; waitedMs: number } | null = null;
  /**
   * BUG-118 — the session id this launch DECLARED (also the value of the
   * `ORCHARD_SESSION` marker on the CLI's env). `#sessionIdSeen` keeps the drift
   * check to one claim per distinct id seen, so the stream stays hot.
   */
  #declaredSessionId: string | null = null;
  #sessionIdSeen = new Set<string>();
  /**
   * FEAT-129 — the file-lock HEARTBEAT timer. Re-stamps this process's held locks
   * on an interval INDEPENDENT of tool calls, so a lane in one long tool call
   * never lets its lock go stale (the round-1 clobber), and releases a finished
   * lane's lock the moment it leaves the running-set. Cleared in close(); unref'd
   * so it never keeps the process alive on its own.
   */
  #fileLockHeartbeat: ReturnType<typeof setInterval> | null = null;
  /**
   * BUG-231 — this session's binding between the PreToolUse hook's per-tool-call git
   * decisions and its shim (baked into the shim source; git-grant.mjs windows). Ended
   * for the whole session at every turn end and at close().
   */
  #gitWindowKey: string | null = null;
  /**
   * FEAT-191 — the host-recorded branch binding for a branch-mode lane (else null), stashed from
   * start() so messages() can re-hash the ref ledger at each turn end. A non-branch lane leaves this
   * null and the turn-end re-hash is skipped entirely.
   */
  #branchBinding: import('../branch-binding-store.ts').BranchBinding | null = null;

  start(config: RuntimeStartConfig): void {
    /*
     * BUG-118 — the session identity this launch declares (see the note above
     * claimLaunchedSession). A plain resume keeps the id it resumes; every other
     * start — fresh launch, and a fork, which the SDK gives a NEW id — gets a
     * uuid we choose and hand to the CLI as `--session-id`.
     */
    const declaredSessionId = config.resume && !config.forkSession ? config.resume : randomUUID();
    this.#declaredSessionId = declaredSessionId;
    /*
     * FEAT-191 — resolve the host-recorded branch binding ONCE, up front, so the whole start path is
     * consistent: a branch-mode lane's cwd is its ticket WORKTREE (not the main checkout), which is
     * where the Stop hook belongs and where the CLI runs. A non-branch session keeps config.cwd
     * byte-for-byte (null binding → effectiveCwd === config.cwd).
     */
    const activeBranchBinding = config.branchBinding ?? getBranchBinding(declaredSessionId);
    this.#branchBinding = activeBranchBinding ?? null; // FEAT-191 — messages() re-hashes the ledger at turn end
    const effectiveCwd = activeBranchBinding?.worktree || config.cwd;
    /*
     * BUG-118 round 4 — DELIVERY, at the one moment it matters. The marker below
     * is only worth stamping if the hook that reads it is the hook that
     * understands it; a copy left behind by an earlier onboarding just goes
     * quiet. See ensureCurrentStopHook: it repairs a stale copy or says, out
     * loud, that it could not.
     */
    ensureCurrentStopHook(effectiveCwd);
    /*
     * FEAT-135 — ACTIVATION of the subprocess git-write shim (Decision A).
     *
     * FEAT-108's git-write block is a Bash-command-STRING scan in the PreToolUse
     * hook below; git spawned from INSIDE a subprocess (`node -e …execFileSync
     * ("git",["reset","--hard"])…`, `python -c`, any wrapper script) never shows
     * `git` in the command string, so the hook allows it and a lane's script can
     * commit/reset/checkout/push freely — destroying the tree's uncommitted work.
     * `installGitShim` prepends a `git` shim onto THIS session's subprocess PATH
     * so every PATH-resolved git — from bash, node, python, any language — is
     * classified with the SAME read/write logic as the hook and a write is
     * refused loudly regardless of how it was spawned. The sanctioned temp-index
     * snapshot (FEAT-134) is allowed only under GIT_INDEX_FILE-in-tmpdir.
     *
     * SCOPE: `installGitShim` is PURE — it returns a COPY of the env with the
     * shim dir prepended; it does NOT touch the host process's PATH or the user's
     * login shell, so the host's own git bookkeeping and the user's hand-typed
     * git are untouched (the FEAT-108 structural distinction is preserved). This
     * env is what the SDK hands to `spawnLocalProcess` (direct), the survival
     * broker, and the container `spawnClaudeCodeProcess` override alike (SDK
     * `W.env = options.env`), so the shim rides the direct, survival, and resume
     * paths that flow through this single `start()`. (Inside a CONTAINER the shim
     * dir is a host temp path that does not exist in the container filesystem, so
     * container-internal git is NOT shimmed — a pre-existing structural boundary,
     * the container tree being separate. The OpenAI/codex runtime builds its own
     * session env and carries no FEAT-108 hook at all — see FEAT-135 log.)
     *
     * Guarded by `gitWriteBlockEnabled()`: with the ORCHARD_ALLOW_GIT_WRITE hatch
     * open the shim is not installed, mirroring the hook's own kill-switch.
     */
    // BUG-223: dockerEnv (DOCKER_HOST at the sandbox for a sandboxed project) rides the
    // same copy; the server's own process.env is never written.
    // FEAT-191 — inject ORCHARD_AGENT=1 + ORCHARD_TICKET (so this session's git hooks enforce the
    // ticket branch/worktree) and ORCHARD_BOARD_TOOL_ROOT=<main checkout> (so a worktree copy of
    // board-tool writes MAIN's board, not the worktree's own). The binding was resolved up front.
    // A non-branch session gets a byte-identical env (null binding → both are no-ops).
    const boardRootEnv = activeBranchBinding?.mainWorktree ? { ORCHARD_BOARD_TOOL_ROOT: activeBranchBinding.mainWorktree } : {};
    const baseSessionEnv = applyBranchBindingEnv({ ...process.env, ...(config.env ?? {}), ...(config.dockerEnv ?? {}), ...boardRootEnv, [ORCHARD_SESSION_ENV]: declaredSessionId }, activeBranchBinding);
    // BUG-173 — bake the grant authority coordinates so the shim consults the SAME
    // host grant the FEAT-108 hook reads (per call, over loopback). The port is the
    // one THIS host process listens on (index.ts: PORT ?? 4317); we are in-process.
    // BUG-230 — keep the install HANDLE: it is this session's ownership of its shim
    // dir, and its ensure() is the fail-closed check the PreToolUse hook runs below.
    // BUG-231 — a random per-session key that binds this session's shim invocations
    // to the hook's per-tool-call decisions (one Bash git write = one decision).
    const gitWindowKey = gitWriteBlockEnabled() ? randomBytes(32).toString('hex') : null;
    this.#gitWindowKey = gitWindowKey;
    const gitShim = gitWriteBlockEnabled()
      ? installGitShim(baseSessionEnv, {
          grantKey: config.gitGrantKey ?? undefined,
          hostUrl: `http://127.0.0.1:${process.env.PORT ?? 4317}`,
          // BUG-173 round 3 — baked into the shim source (not env) and required by
          // /api/git-shim/decide, so the consult cannot be redirected to a forged host.
          // BUG-242 — pass the PROVIDER functions, not their values: the shim file is
          // (re)written with the CURRENT per-boot secret/nonce at write time, so a
          // reused dir and every ensure() carry this process's live secret.
          shimAuth: getShimSecret,
          shimBootId: getShimBootId,
          windowKey: gitWindowKey ?? undefined,
          // BUG-242 — restart-adopt: RE-BAKE the surviving CLI's existing shim dir
          // (dead secret from the previous boot) in place, baking THIS process's
          // secret AND this start's fresh gitWindowKey — the SAME key the PreToolUse
          // hook below opens its decision window under, so the shim redeems that one
          // decision instead of taking the independent path (review #1). All coords
          // are recomputed here; nothing is read from the reused file (review #2).
          reuseDir: config.attach && config.adoptShimDir ? config.adoptShimDir : undefined,
        })
      : null;
    /** BUG-231 — end one Bash call's git decision window (no-op when there is none). */
    const endGitCall = (toolUseId: unknown) => {
      if (gitWindowKey && typeof toolUseId === 'string' && toolUseId) endGitWriteToolCall(gitWindowKey, toolUseId);
    };
    /**
     * BUG-267 — THE one exit for a DENIED tool call (BUG-231 r7: every terminal outcome
     * tombstones). Called from exactly three places, which are every way a call is denied:
     * the PreToolUse wrapper `settleGitCallOnDeny` (every `deny` any hook stage returns
     * passes through it), canUseTool's deny, and the PermissionDenied hook. A deny before
     * the git-write stage opened a claim (BUG-230 shim-missing, branch-mode, file lock,
     * profile) used to leave the id unknown, so a once-grant issued afterwards was spent by
     * the same id's retry; denyGitWriteToolCall tombstones it.
     */
    const denyGitCall = (call: () => [toolUseId: unknown, agentKey: unknown]) => {
      // The answer is already "deny". An error in here must not replace it: the CLI could then
      // run the call it was told to refuse. So reading the ids and logging are guarded as well.
      try {
        const [toolUseId, agentKey] = call();
        if (gitWindowKey && typeof toolUseId === 'string' && toolUseId) denyGitWriteToolCall(gitWindowKey, toolUseId, typeof agentKey === 'string' && agentKey ? agentKey : 'main');
      } catch (err) {
        let why = 'unknown error';
        try { why = err instanceof Error ? err.message : String(err); } catch { /* cannot be shown as text */ }
        try { console.warn(`[orchard] could not close the git record of a denied call (the denial stands): ${why}`); } catch { /* the denial still stands */ }
      }
    };
    /*
     * BUG-159 round 8 — every Claude CLI this runtime starts (direct, container,
     * survival) emits its own `session_state_changed` signals, so the turn owner
     * (turn-state.mjs — the broker, or the bridge when there is none) can close a
     * turn whose `result` never arrived on the CLI's own `idle`.
     */
    const sessionEnv = { ...(gitShim ? gitShim.env : baseSessionEnv), ...CLI_TURN_ENV };
    const options: Options = {
      cwd: effectiveCwd, // FEAT-191 — a branch-mode lane runs in its ticket worktree, else config.cwd
      includePartialMessages: true,
      permissionMode: config.permissionMode as never,
      canUseTool: async (toolName, input, o) => {
        const r = await (config.onApproval({ toolName, input, meta: o as never }) as Promise<PermissionResult>);
        // BUG-231 — a denied call never runs: release any git decision it reserved.
        if (r?.behavior === 'deny') denyGitCall(() => [(o as { toolUseID?: unknown } | undefined)?.toolUseID, (o as { agentID?: unknown } | undefined)?.agentID]);
        return r;
      },
      /*
       * ARMED, NOT ENGAGED.
       *
       * `allowDangerouslySkipPermissions` is a STARTUP option, and the CLI
       * enforces it as a precondition for ever entering bypassPermissions:
       * without it, a mid-session `setPermissionMode('bypassPermissions')` is
       * refused with
       *   "Cannot set permission mode to bypassPermissions because the session
       *    was not launched with --dangerously-skip-permissions"
       * (observed live). That is exactly why the composer's skip toggle did
       * nothing to a running session.
       *
       * Arming it does NOT skip anything by itself — `permissionMode` above is
       * still whatever was resolved (usually 'default'), and that is what
       * governs. So this grants no privilege the user did not already have —
       * bypass was always reachable by starting a session with the override; it
       * only means they no longer have to throw the session away to reach it.
       */
      allowDangerouslySkipPermissions: true,
      /*
       * BUG-118 — LAUNCH PROVENANCE, carried on the environment. The value is
       * the session id this launch declares, NOT a flag: a flag is inherited by
       * every descendant, so a hand-started `claude` in a terminal opened from
       * an Orchard session satisfied it (round-1 defect). See the note above
       * claimLaunchedSession for the full argument.
       *
       * `env` REPLACES the subprocess environment rather than merging with it,
       * so `...process.env` is load-bearing — dropping it would strip the
       * boot-augmented PATH that BUG-091 exists to deliver (that suite asserts
       * the fake-CLI child still carries it).
       */
      env: sessionEnv,
    };
    // Isolation seams — set only when the session hands them over, exactly as the
    // container / survival (FEAT-015) branches did inline. `pathToExecutable` is
    // the container's binary path; `spawnProcess` is the `spawnClaudeCodeProcess`
    // override (docker exec, or the survival broker's scope).
    if (config.pathToExecutable) options.pathToClaudeCodeExecutable = config.pathToExecutable;
    // Verification seam (mirrors CLAUDE_STATION_CODEX_BIN): point a direct
    // session's SDK at a scripted fake `claude` so a test can drive the real
    // bridge with an exact frame ordering. Prod-inert — unset in normal runs,
    // and the container's own pathToExecutable above always wins.
    else if (process.env.CLAUDE_STATION_CLAUDE_BIN) options.pathToClaudeCodeExecutable = process.env.CLAUDE_STATION_CLAUDE_BIN;
    if (config.spawnProcess) options.spawnClaudeCodeProcess = config.spawnProcess as never;
    if (config.model) options.model = config.model;
    if (config.effort) options.effort = config.effort as never;
    if (config.allowedTools?.length) options.allowedTools = config.allowedTools;
    if (config.disallowedTools?.length) options.disallowedTools = config.disallowedTools;
    /*
     * FEAT-096 phase 2 — the orchestrator tool profile, ENFORCED.
     *
     * This is an in-process `PreToolUse` callback rather than a hook script in
     * a project's `.claude/settings.json`, and that is three decisions at once:
     *
     * - It is the ONLY point that can tell an orchestrator's call from its
     *   lane's. `agent_id` is "present only when the hook fires from within a
     *   subagent … Absent for the main thread" (sdk.d.ts:174-176). The
     *   runtime's existing `canUseTool` callback carries no agent identity, and
     *   `disallowedTools` is process-wide — a Bash deny there was PROVEN on
     *   2026-08-25 to strip Bash from a dispatched general-purpose subagent.
     * - It travels with the SESSION, not with the filesystem, so it works
     *   identically for a container project (acme-website): the callback runs
     *   here on the host over the SDK control channel while the CLI runs inside
     *   the container. Nothing is written into the user's project, which is the
     *   specific way BUG-118 went wrong — a hook file left in a tree told an
     *   unrelated project's session it had broken this project's rules.
     * - It is per-project and default-off (registry
     *   `settings.orchestratorProfile.enabled`), so it reverts by a one-key
     *   patch and the next session simply launches without this block.
     *
     * FAIL-OPEN, ALWAYS. Every failure path returns `{}` (= no decision, the
     * call proceeds). A policy bug must degrade to today's behaviour, never to
     * a session that cannot act and cannot say why.
     */
    /*
     * FEAT-108 — the git-write block. FLEET-WIDE and orthogonal to the profile:
     * it applies to every session this runtime launches (orchestrator AND lane,
     * Claude AND container), because the leak that triggered it (BUG-155) came
     * from a lane, which `decide()` deliberately exempts. It rides the SAME
     * PreToolUse callback and runs FIRST, so a git write is refused even when the
     * profile would allow the Bash command. Default ON; the user's own terminal
     * git is untouched because that never enters this SDK tool path at all.
     */
    const gitBlockOn = gitWriteBlockEnabled();
    if (!gitBlockOn && !gitHatchAnnounced) {
      gitHatchAnnounced = true;
      console.warn(
        '[orchard] git-write block DISABLED via ORCHARD_ALLOW_GIT_WRITE — ' +
          'agent sessions may commit/push/reset this run (FEAT-108 escape hatch).',
      );
    }
    /*
     * FEAT-124 — the Fable-tier gate. FLEET-WIDE like the git block and on the
     * same axis of "applies to every session this runtime launches": the measured
     * waste was DISPATCHED lanes (a lane can itself dispatch a Fable sub-lane), so
     * the gate must not be scoped to the orchestrating session. Model-keyed and
     * REWRITE-not-deny (see fable-tier-policy.mjs), so it never aborts a dispatch.
     */
    const fableGateOn = fableTierGateEnabled();
    if (!fableGateOn && !fableHatchAnnounced) {
      fableHatchAnnounced = true;
      console.warn(
        '[orchard] Fable-tier gate DISABLED via ORCHARD_ALLOW_FABLE — ' +
          'unjustified `model: fable` dispatches run ungated this run (FEAT-124 escape hatch).',
      );
    }
    /*
     * FEAT-129 — the advisory file-busy lock. FLEET-WIDE like the git/Fable gates.
     * `fileLockOwner` is as fine as available: the STATION session id, distinct per
     * session so two sessions on one project contend correctly; the per-lane
     * `agent_id` (present only inside a subagent) is folded in PER CALL below so
     * lanes within one session are distinguished too. `fileLockDir` is per-project
     * under the data dir (NOT inside the tree — never committed, shared by every
     * session of the project), so cross-session coordination is a shared artifact.
     */
    const fileLockOn = fileLockEnabled();
    if (!fileLockOn && !fileLockHatchAnnounced) {
      fileLockHatchAnnounced = true;
      console.warn(
        '[orchard] file-busy lock DISABLED via ORCHARD_ALLOW_FILE_CLOBBER — ' +
          'concurrent lanes may overwrite each other\'s uncommitted work this run (FEAT-129 escape hatch).',
      );
    }
    const fileLockProjectKey = config.gitGrantKey ?? null; // the stable per-project id
    const fileLockDir = fileLockOn && fileLockProjectKey
      ? path.join(dataDir(), 'file-locks', fileLockProjectKey.replace(/[^A-Za-z0-9._-]/g, '_'))
      : null;
    const fileLockSessionOwner = config.sessionLabel ?? declaredSessionId;
    // FEAT-152 — per-session ORCH-BYPASS recorder. Lives in this launch closure,
    // so its running count persists across every hook call for this session and
    // resets when the session (re)launches.
    const orchBypass = makeOrchBypassRecorder({ sessionId: declaredSessionId, sessionLabel: config.sessionLabel ?? null });
    /*
     * FEAT-129 — start the HEARTBEAT. This is the round-2 fix for the reaper-vs-
     * live-lock clobber: rather than a TTL deciding a live lane's lock is stale,
     * a lock is live for exactly as long as its owning lane is a live TASK. This
     * timer re-stamps every lock this process holds whose owner is still in the
     * running-set, and releases the locks of lanes that have left it — both from
     * GROUND TRUTH (`config.liveLaneIds`, the bridge's `liveAgents()`), never a
     * clock. It runs independently of tool calls, so a single >TTL tool call can
     * no longer let a live lock lapse. `isOwnerLive` maps a lock owner back to its
     * lane: the session-main owner is live while the session is open; a
     * `sessionOwner:agentId` lane is live iff the running-set still lists agentId.
     * Anything unresolved is treated as live (fail toward never-clobber).
     */
    if (fileLockDir) {
      const liveLaneIds = config.liveLaneIds;
      const ownerPrefix = fileLockSessionOwner ? `${fileLockSessionOwner}:` : null;
      /*
       * Returns TRUE (live), FALSE (provably gone) or NULL (not ours to judge).
       * The `null` rung is load-bearing and was the FEAT-129 defect: this used
       * to answer `true` for a foreign session's owner, on the assumption that
       * `refreshOwnedLocks`'s `ownerPid` filter had already excluded foreign
       * sessions. It had not — every session on this host shares ONE server
       * pid, so that `true` made THIS session's heartbeat re-stamp DEAD
       * sessions' locks forever, and nothing could ever age them out. Saying
       * `null` instead lets the refresher leave them strictly alone: not
       * refreshed (so the TTL backstop can free them), not released (so a live
       * foreign lane is never clobbered — its own heartbeat keeps it fresh).
       */
      const isOwnerLive = (owner: string): boolean | null => {
        if (this.#closed) return false;                         // the whole session is gone
        if (!ownerPrefix || owner === fileLockSessionOwner) return !this.#closed; // the main owner
        if (!owner.startsWith(ownerPrefix)) return null;        // a foreign session's owner — not ours to judge
        const agentId = owner.slice(ownerPrefix.length);
        if (typeof liveLaneIds !== 'function') return true;     // OUR lane, no running-set wired → keep it (never clobber)
        try { return liveLaneIds().includes(agentId); } catch { return true; }
      };
      const tick = () => {
        try { refreshOwnedLocks({ lockDir: fileLockDir, isOwnerLive }); } catch { /* best effort; the TTL still backstops */ }
      };
      const timer = setInterval(tick, heartbeatIntervalMs());
      if (typeof timer.unref === 'function') timer.unref();     // never keep the process alive on the heartbeat alone
      this.#fileLockHeartbeat = timer;
    }
    /**
     * BUG-231 — a PreToolUse answer of DENY means the call never runs, so any git
     * decision window the git block opened for it (a later stage — the file lock, the
     * orchestrator profile — denied it) is ended here and a reserved grant released.
     */
    const settleGitCallOnDeny = <I, R>(fn: (input: I) => Promise<R>) => async (input: I): Promise<R> => {
      const r = await fn(input);
      const d = (r as { hookSpecificOutput?: { permissionDecision?: string } } | undefined)?.hookSpecificOutput?.permissionDecision;
      if (d === 'deny') denyGitCall(() => [(input as { tool_use_id?: unknown } | undefined)?.tool_use_id, (input as { agent_id?: unknown } | undefined)?.agent_id]);
      return r;
    };
    if (gitBlockOn || config.orchestratorProfile || fableGateOn || fileLockDir) {
      options.hooks = {
        ...(options.hooks ?? {}),
        PreToolUse: [
          {
            /*
             * BUG-187 — the CLI waits this long (seconds) for an answer before it
             * fails the tool call. Unset = the CLI's own default (600 s). A knob
             * so a verifier can make a missing responder visible quickly.
             */
            ...(hookTimeoutSecondsFromEnv() ? { timeout: hookTimeoutSecondsFromEnv()! } : {}),
            hooks: [
              settleGitCallOnDeny(async (input) => {
                try {
                  const i = input as { tool_name?: string; tool_input?: unknown; agent_id?: string; tool_use_id?: string };
                  /*
                   * BUG-231 — this agent's next tool call means its previous write-
                   * classified Bash call has ended (Claude Code runs one alone), so any
                   * git decision window it left open ends here, even without a Post.
                   */
                  if (gitBlockOn && gitWindowKey) beginGitWriteToolCall({ binding: gitWindowKey, toolUseId: i.tool_use_id ?? null, agentKey: i.agent_id ?? 'main' });
                  // Git-write block first, for ALL sessions. `decide()` below
                  // would allow `git commit` (an allowed Bash head), so order
                  // matters. The decision is now grant-aware and evaluated PER
                  // CALL (not captured at start), so a grant the user issues
                  // mid-session takes effect on the next tool call with no
                  // relaunch — and a single-use grant is consumed here.
                  if (gitBlockOn && i.tool_name === 'Bash') {
                    /*
                     * BUG-230 — FAIL CLOSED on a missing shim. If this session's shim
                     * dir vanished (an older nested runtime deleted it, a tmp cleaner,
                     * anything), `git` in this Bash call would resolve straight to the
                     * real binary, ungated. Restore our OWN shim first; if that is not
                     * possible, refuse the call rather than let it fall through.
                     */
                    if (gitShim) {
                      const ensured = gitShim.ensure();
                      if (!ensured.ok) {
                        return {
                          hookSpecificOutput: {
                            hookEventName: 'PreToolUse' as const,
                            permissionDecision: 'deny' as const,
                            permissionDecisionReason: gitShimMissingRefusal(ensured.reason),
                          },
                        };
                      }
                      if (ensured.restored) console.warn(`[orchard] BUG-230: restored a missing git shim for session ${config.sessionLabel ?? declaredSessionId} (${gitShim.shimDir})`);
                    }
                    const cmd = i.tool_input && typeof i.tool_input === 'object'
                      ? (i.tool_input as { command?: unknown }).command
                      : '';
                    const g = await evaluateGitWriteAsync({
                      command: typeof cmd === 'string' ? cmd : '',
                      projectKey: config.gitGrantKey ?? null,
                      sessionLabel: config.sessionLabel ?? null,
                      // BUG-249 — the async gate runs the leak scan off the event loop.
                      runLeakGate: (scope) => runLeakGateForRepoAsync(config.gitRepoPath, scope),
                      repoFingerprint: () => repoContentFingerprintAsync(config.gitRepoPath),
                      // BUG-231 — this decision is THE decision for this Bash call: the
                      // shim redeems it per invocation instead of deciding again.
                      window: gitWindowKey && i.tool_use_id
                        ? { binding: gitWindowKey, toolUseId: i.tool_use_id, agentKey: i.agent_id ?? 'main', shimReachesCli: !!gitShim && config.gitShimReachesCli === true }
                        : null,
                    });
                    if (!g.allow) {
                      if (g.gateFailed) announceGitWrite('gate-blocked', g.offender ?? 'git', config.sessionLabel);
                      return {
                        hookSpecificOutput: {
                          hookEventName: 'PreToolUse' as const,
                          permissionDecision: 'deny' as const,
                          permissionDecisionReason: g.reason ?? 'git writes are disabled for agent sessions',
                        },
                      };
                    }
                    if (g.granted) announceGitWrite('permitted', g.offender ?? 'git', config.sessionLabel);
                  }
                  /*
                   * FEAT-191 — branch-mode guards, only when this session has a host-recorded
                   * binding. Edit/Write/NotebookEdit to a path outside the ticket worktree (the main
                   * checkout or the common .git) is refused (agents use absolute paths and briefs
                   * cite the main checkout — the most likely careless leak); a Bash command that
                   * writes a main-checkout path is refused best-effort. The git hooks and the shim
                   * decide arm are the authoritative guards; these catch the careless path habit.
                   */
                  if (activeBranchBinding) {
                    if (i.tool_name === 'Write' || i.tool_name === 'Edit' || i.tool_name === 'NotebookEdit') {
                      const ti = i.tool_input && typeof i.tool_input === 'object' ? (i.tool_input as { file_path?: unknown; notebook_path?: unknown }) : {};
                      const wp = typeof ti.file_path === 'string' ? ti.file_path : typeof ti.notebook_path === 'string' ? ti.notebook_path : null;
                      if (wp) {
                        const d = decideTicketWrite({ session: activeBranchBinding, writePath: wp });
                        if (!d.allow) {
                          // FEAT-191 — best-effort guard-metric: an Edit/Write/NotebookEdit refused
                          // outside the ticket worktree. Never changes the deny below.
                          try { recordRefusal(eventsPath(), { ticket: activeBranchBinding.ticket, lane: config.sessionLabel ?? null, reason: 'branch-mode-edit-write', source: 'pre-tool-use' }); } catch { /* metrics best-effort */ }
                          return { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: d.refusal ?? 'branch-mode: a write outside the ticket worktree is refused (FEAT-191)' } };
                        }
                      }
                    } else if (i.tool_name === 'Bash') {
                      const bcmd = i.tool_input && typeof i.tool_input === 'object' ? (i.tool_input as { command?: unknown }).command : '';
                      // FEAT-191 IV r1 finding 1 — a hooks-path override (-c core.hooksPath=, --config-env,
                      // GIT_CONFIG_*, a GIT_CONFIG_GLOBAL/SYSTEM file) skips the branch ref hooks, so it is
                      // refused here, before git runs (the shim refuses the same forms for PATH git).
                      const hp = branchModeHooksPathRefusal(typeof bcmd === 'string' ? bcmd : '', { ticket: activeBranchBinding.ticket });
                      if (hp) {
                        try { recordRefusal(eventsPath(), { ticket: activeBranchBinding.ticket, lane: config.sessionLabel ?? null, reason: 'branch-mode-hooks-path', source: 'pre-tool-use' }); } catch { /* metrics best-effort */ }
                        return { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: hp } };
                      }
                      const refusal = branchModeBashMainPathRefusal(typeof bcmd === 'string' ? bcmd : '', activeBranchBinding);
                      if (refusal) {
                        // FEAT-191 — best-effort guard-metric: a Bash command refused for writing a
                        // main-checkout path from a branch-mode lane. Never changes the deny below.
                        try { recordRefusal(eventsPath(), { ticket: activeBranchBinding.ticket, lane: config.sessionLabel ?? null, reason: 'branch-mode-bash', source: 'pre-tool-use' }); } catch { /* metrics best-effort */ }
                        return { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: refusal } };
                      }
                    }
                  }
                  /*
                   * FEAT-124 — Fable-tier gate, for ALL sessions, only on `Agent`
                   * calls. Runs after the git block (different tool, no conflict)
                   * and before the profile `decide()` (which allows `Agent`
                   * regardless). An unjustified `model: fable` is ALLOWED but with
                   * `model` rewritten to `opus` (updatedInput), so the lane runs on
                   * the ceiling rather than the premium tier — the dispatch is
                   * never aborted. A justified one (or an open hatch) is logged and
                   * falls through unchanged.
                   */
                  if (i.tool_name === 'Agent') {
                    const ft = decideFableTier({ toolName: i.tool_name, toolInput: i.tool_input });
                    if (ft.action === 'reroute') {
                      announceFableTier('rerouted', ft, config.sessionLabel);
                      return {
                        hookSpecificOutput: {
                          hookEventName: 'PreToolUse' as const,
                          permissionDecision: 'allow' as const,
                          updatedInput: ft.updatedInput,
                        },
                      };
                    }
                    if (ft.action === 'allow' && ft.requested) {
                      announceFableTier(ft.hatch ? 'hatch' : 'justified', ft, config.sessionLabel);
                      // Fall through: `Agent` is allowed by the profile anyway.
                    }
                  }
                  /*
                   * FEAT-129 — the file-busy lock. For ALL sessions, on any
                   * file-mutating tool (Write/Edit/NotebookEdit) and the whole-file
                   * / git-tree Bash path. Runs AFTER the git block (a git write is
                   * refused before we bother locking) and independently of the
                   * profile. The owner folds the per-lane `agent_id` onto the session
                   * owner, so two lanes in one session — and two separate sessions —
                   * each get a distinct claim. A foreign-live collision is DENIED
                   * with the "file locked by lane X" signal; the owner's own paths and
                   * a solo lane pay nothing. Fail-open only when the store can't be
                   * located; a store error on a contended path fails toward deny.
                   */
                  if (fileLockDir) {
                    const owner = i.agent_id ? `${fileLockSessionOwner}:${i.agent_id}` : fileLockSessionOwner;
                    const lock = evaluateFileLock({
                      toolName: i.tool_name,
                      toolInput: i.tool_input,
                      lockDir: fileLockDir,
                      repoRoot: config.gitRepoPath ?? null,
                      pathAliases: config.fileLockPathAliases ?? [],
                      owner,
                    });
                    if (!lock.allow) {
                      announceFileBusy(lock.kind, lock.holder, config.sessionLabel);
                      return {
                        hookSpecificOutput: {
                          hookEventName: 'PreToolUse' as const,
                          permissionDecision: 'deny' as const,
                          permissionDecisionReason: lock.reason ?? 'the target file is locked by another live lane (FEAT-129)',
                        },
                      };
                    }
                  }
                  if (!config.orchestratorProfile) return {};
                  /*
                   * FEAT-152 — the profile decision AND the audited bypass are
                   * graded inside `evaluateOrchestratorProfileHook` (the hook and
                   * the FEAT-152 suite call the SAME function), which itself
                   * fails CLOSED on a throw from `decide()` or the recorder.
                   */
                  return evaluateOrchestratorProfileHook(i, orchBypass);
                } catch (err) {
                  /*
                   * FEAT-152 round 4 — the fail-closed boundary is the WHOLE
                   * callback. A throw anywhere above — the git block, the Fable
                   * gate, the file lock, all of which run BEFORE the profile
                   * guard — lands here. In an orchestrator-profile session
                   * "could not evaluate" is DENY, for every tool: returning `{}`
                   * would be allow / no-decision, i.e. the profile failing open
                   * (round-3 finding 3, driven through this registered
                   * callback). Non-profile sessions keep the historical `{}`.
                   */
                  if (config.orchestratorProfile) {
                    console.warn(
                      `[orchard] PreToolUse hook threw in an orchestrator-profile session — DENIED (fail closed, FEAT-152): ${(err as Error)?.message ?? String(err)}`,
                    );
                    return {
                      hookSpecificOutput: {
                        hookEventName: 'PreToolUse' as const,
                        permissionDecision: 'deny' as const,
                        permissionDecisionReason: profileEvalFailedReason(
                          (err as Error)?.message ?? String(err),
                        ),
                      },
                    };
                  }
                  return {};
                }
              }),
            ],
          },
        ],
      };
      /*
       * BUG-231 — SETTLE each Bash call's git decision when the call ends. The hook's
       * decision for a Bash git write is a window the shim redeems; it must end with
       * the tool call so a reserved once-grant nothing used is released, and so no
       * window can authorise a write after its call is over. tool_use_id names it.
       * (Turn end and close() end every window of the session as the backstop.)
       */
      if (gitBlockOn && gitWindowKey) {
        const settle = async (input: unknown) => {
          endGitCall((input as { tool_use_id?: unknown } | undefined)?.tool_use_id);
          return {};
        };
        options.hooks = {
          ...options.hooks,
          PostToolUse: [...(options.hooks.PostToolUse ?? []), { hooks: [settle] }],
          PostToolUseFailure: [...(options.hooks.PostToolUseFailure ?? []), { hooks: [settle] }],
          // BUG-267 — a permission-layer deny is a DENY, not an ordinary end: tombstone the id.
          PermissionDenied: [...(options.hooks.PermissionDenied ?? []), { hooks: [async (input: unknown) => {
            denyGitCall(() => [(input as { tool_use_id?: unknown } | undefined)?.tool_use_id, (input as { agent_id?: unknown } | undefined)?.agent_id]);
            return {};
          }] }],
        };
      }
    }
    /*
     * BUG-239 (B) — THE NO-PARKING GUARD, installed for EVERY Claude session this
     * server launches (any project; nothing to install per project). A subagent
     * may not end its turn while background work it started is still running or
     * unread: the CLI would kill a foreground lane's shells/Monitors right after
     * this hook, and a nested agent's result would go past it. Bounded (ignored
     * attempts, awake-time ceiling, judgement budget) and fail-open with a
     * recorded incident — see park-guard.ts. ONE callback so the BUG-231 git
     * window ends only when the stop is really allowed (a blocked lane goes on
     * working and may still be inside a git decision window — plan review
     * finding 8).
     */
    {
      const parkCfg = guardConfigFromEnv();
      const deps = {
        cfg: parkCfg,
        states: new Map<string, LaneGuardState>(),
        expiryNudged: new Set<string>(),
        permissionExpired: (a: string) => config.laneBounds?.permissionExpiredFor(a) ?? false,
        onParked: (r: Parameters<StopVerdictDeps['onParked']>[0]) => {
          try { config.laneBounds?.onParked(r); } catch { /* recording must never break a stop */ }
        },
      };
      const onSubagentStop = async (input: unknown) => {
        // Switched off (CLAUDE_STATION_PARK_GUARD=0): no judgement and no records — only the BUG-231 end below.
        const v: { decision?: 'block'; reason?: string } = parkCfg.enabled ? await subagentStopVerdict(input, deps) : {};
        if (v.decision === 'block') {
          const a = (input as { agent_id?: unknown } | undefined)?.agent_id;
          console.log(`[orchard] BUG-239 park guard: held lane ${String(a)} at its turn end (${config.sessionLabel ?? declaredSessionId}): ${String(v.reason).split('\n').slice(1, 4).join(' | ')}`);
        }
        // A subagent that ended cannot still be inside one of its tool calls.
        if (v.decision !== 'block' && gitBlockOn && gitWindowKey) {
          const a = (input as { agent_id?: unknown } | undefined)?.agent_id;
          if (typeof a === 'string' && a) endGitWriteAgent(gitWindowKey, a);
        }
        return v.decision === 'block' ? { decision: 'block' as const, reason: v.reason } : {};
      };
      // Registered when the guard is on, or when BUG-231 needs its per-agent end (as before BUG-239);
      // a session with neither carries no SubagentStop hook at all.
      if (parkCfg.enabled || (gitBlockOn && gitWindowKey)) {
        options.hooks = {
          ...(options.hooks ?? {}),
          SubagentStop: [...(options.hooks?.SubagentStop ?? []), { hooks: [onSubagentStop] }],
        };
      }
    }
    if (config.resume) {
      options.resume = config.resume;
      /*
       * BUG-118: a fork does NOT keep the resumed id — the SDK mints a new one
       * unless we name it, and an unnamed id is one the hook cannot be told
       * about. `sessionId` is legal alongside `resume` only when forking.
       */
      if (config.forkSession) { options.forkSession = true; options.sessionId = declaredSessionId; }
    } else {
      // Fresh launch: we choose the id (the CLI's `--session-id`) so the marker
      // above can name it.
      options.sessionId = declaredSessionId;
    }
    if (config.mcpServers) {
      options.mcpServers = config.mcpServers as never;
      if (config.strictMcpConfig) options.strictMcpConfig = true;
      this.#mcpServers = config.mcpServers;
    }
    if (config.systemPrompt) options.systemPrompt = config.systemPrompt;

    // STRUCTURAL LEAK GUARD — only for a REAL host `claude` spawn, which is the
    // one path that writes the user's ~/.claude/projects store. A scripted fake
    // bin (CLAUDE_STATION_CLAUDE_BIN / spawnProcess) or a container executable
    // (pathToExecutable) writes elsewhere, so the guard would be a false
    // positive there. The CLI child inherits `options.env`, so the guard sees
    // the same CLAUDE_CONFIG_DIR the child will. Half-isolated harness (isolated
    // data dir, real store) is refused here rather than left to silently write.
    const usingRealHostCli =
      !options.pathToClaudeCodeExecutable && !options.spawnClaudeCodeProcess;
    if (usingRealHostCli) {
      assertSessionStoreIsolated(options.env, { label: config.sessionLabel ?? declaredSessionId });
    }
    this.#hooksSent = !!options.hooks && Object.keys(options.hooks).length > 0;
    this.#query = query({ prompt: this.#input, options });
    /*
     * BUG-187 C1 — attach mode: the CLI is already running (adopted from a
     * surviving broker). No first prompt, no MCP-readiness hold; the input queue
     * stays open and empty until a user genuinely sends.
     */
    if (config.attach) return;
    /*
     * FEAT-055 — a session's first turn must HAVE its configured MCP tools (or
     * honestly wait, bounded). Without this gate the CLI starts the turn at
     * ~0.6s with every MCP server still `pending`, so turn one silently runs
     * tool-less (and a one-shot never gets them). Only sessions that actually
     * configure MCP servers pay anything; everyone else pushes synchronously,
     * exactly as before.
     */
    const budget = mcpReadyBudgetMs();
    if (config.mcpServers && Object.keys(config.mcpServers).length && budget > 0) {
      this.#holding = true;
      void this.#releaseWhenMcpReady(config.firstPrompt, budget, config.firstContent, config.firstUuid);
    } else {
      this.#input.push(userMessage(config.firstPrompt, config.firstContent, config.firstUuid));
    }
  }

  /**
   * Poll `mcpServerStatus()` until no server is `pending` (connected / failed /
   * needs-auth / disabled are all TERMINAL — a failed server releases the gate
   * immediately and keeps its existing BUG-035 failure report), or until the
   * bounded budget runs out. Then release the held first prompt plus any
   * `send()`s buffered behind it, in order. A CLI too old for the control
   * request settles the gate on first error rather than burning the budget.
   */
  async #releaseWhenMcpReady(firstPrompt: string, budgetMs: number, firstContent?: ReadonlyArray<Record<string, unknown>>, firstUuid?: string): Promise<void> {
    const t0 = Date.now();
    let outcome: 'ready' | 'timeout' | 'settled' = 'timeout';
    while (Date.now() - t0 < budgetMs) {
      if (this.#closed) return; // the session is gone; never push into an ended queue
      try {
        const statuses = await this.#query!.mcpServerStatus();
        if (statuses.every((s) => s.status !== 'pending')) { outcome = 'ready'; break; }
      } catch {
        // Control request unavailable (old CLI) or transport hiccup — waiting
        // longer cannot make the answer arrive; release rather than stall.
        outcome = 'settled';
        break;
      }
      await new Promise((r) => setTimeout(r, GATE_POLL_MS));
    }
    this.#mcpGate = { outcome, waitedMs: Date.now() - t0 };
    this.#holding = false;
    if (this.#closed) return;
    this.#input.push(userMessage(firstPrompt, firstContent, firstUuid));
    for (const h of this.#heldSends.splice(0)) this.#input.push(userMessage(h.text, h.content, h.uuid));
  }

  /**
   * BUG-187 C2 — did the engine accept this runtime's `initialize`, and did it
   * apply the hooks it carried? A repeated initialize to an adopted CLI answers
   * `hooks_applied: true` only from the stdin owner; anything else means this
   * server's policy hooks are NOT the ones the CLI will call.
   */
  async initOutcome(): Promise<RuntimeInitOutcome> {
    const hooksSent = this.#hooksSent;
    if (!this.#query) return { ok: false, hooksSent, hooksApplied: undefined, adoptOutcome: 'init-failed', pendingPermissionIds: [], error: 'runtime not started' };
    try {
      const r = (await this.#query.initializationResult()) as unknown as Record<string, unknown>;
      const hooksApplied = typeof r?.hooks_applied === 'boolean' ? (r.hooks_applied as boolean) : undefined;
      return {
        ok: true,
        hooksSent,
        hooksApplied,
        adoptOutcome: hooksSent && hooksApplied !== true ? 'hooks-not-applied' : 'ok',
        pendingPermissionIds: [],
      };
    } catch (err) {
      return { ok: false, hooksSent, hooksApplied: undefined, adoptOutcome: 'init-failed', pendingPermissionIds: [], error: (err as Error)?.message ?? String(err) };
    }
  }

  send(text: string, content?: ReadonlyArray<Record<string, unknown>>, uuid?: string): void {
    // FEAT-055: never let a follow-up overtake the held first prompt.
    if (this.#holding) { this.#heldSends.push({ text, content, uuid }); return; }
    this.#input.push(userMessage(text, content, uuid));
  }

  async interrupt(): Promise<void> {
    if (!this.#query) return;
    await this.#query.interrupt();
  }

  /** FEAT-154 (round 6) — the engine's own per-task stop (`stop_task`). */
  async stopTask(taskId: string): Promise<void> {
    if (!this.#query) throw new Error('runtime not started');
    await this.#query.stopTask(taskId);
  }

  async setPermissionMode(mode: string): Promise<void> {
    if (!this.#query) throw new Error('runtime not started');
    await this.#query.setPermissionMode(mode as never);
  }

  async setModel(model: string | null): Promise<void> {
    if (!this.#query) throw new Error('runtime not started');
    // An older CLI without the control request cannot switch mid-session; say
    // so honestly rather than silently no-op (the caller surfaces this reason).
    if (typeof (this.#query as { setModel?: unknown }).setModel !== 'function') {
      throw new Error('this engine cannot switch models mid-session');
    }
    await this.#query.setModel(model ?? undefined);
  }

  async supportedModels(): Promise<RuntimeModel[]> {
    // Fire-and-forget from the caller's side; an old CLI without the control
    // request simply yields none and the last-known list is kept upstream.
    const ms = await this.#query?.supportedModels?.();
    return (ms ?? []).map((m: Record<string, any>) => ({
      value: String(m.value),
      resolvedModel: m.resolvedModel != null ? String(m.resolvedModel) : undefined,
      displayName: String(m.displayName ?? m.value),
      description: String(m.description ?? ''),
      supportsEffort: m.supportsEffort === true,
    }));
  }

  detach(): void {
    /*
     * No-op: the `claude` CLI writes the transcript to its own .jsonl store
     * regardless of whether a socket is listening, so a detached session's work
     * carries on and any viewer follows the file. There is nothing to signal to
     * the engine. (A future engine without a persisted store would start
     * Orchard-owned transcript capture here — capabilities.persistedTranscript.)
     */
  }

  close(): void {
    this.#closed = true; // FEAT-055: stops a pending gate from pushing into an ended queue
    // BUG-231 — the session is ending: no git decision window of it may outlive it.
    if (this.#gitWindowKey) endGitWriteToolCalls(this.#gitWindowKey);
    // FEAT-129 — stop the file-lock heartbeat. The session is ending; its locks
    // must no longer be kept fresh, so they fall to the TTL backstop and release.
    if (this.#fileLockHeartbeat) { clearInterval(this.#fileLockHeartbeat); this.#fileLockHeartbeat = null; }
    this.#input.end();
    try {
      this.#query?.close();
    } catch {
      /* already gone */
    }
  }

  messages(): AsyncIterable<RuntimeMessage> {
    // The SDK Query is itself the async-iterable of SDKMessage; the session reads
    // each as an opaque RuntimeMessage. Passed through unchanged — the only
    // addition is the BUG-118 drift watch below, which never alters a message.
    const inner = this.#query as unknown as AsyncIterable<RuntimeMessage>;
    const note = (m: RuntimeMessage) => this.#noteSessionId(m);
    // BUG-231 — a turn's `result` means every tool call of that turn has ended, so
    // every git decision window of the session ends with it (the backstop for a call
    // whose Post event never came); so does the end of the stream.
    const key = this.#gitWindowKey;
    const rehash = () => this.#rehashBranchLedgerAtTurnEnd();
    const endTurn = (m: RuntimeMessage) => {
      if ((m as { type?: unknown }).type !== 'result') return;
      if (key) endGitWriteToolCalls(key);
      // FEAT-191 — re-hash the main ref ledger at every branch-mode turn end so drift surfaces early
      // and the next land's alarm reflects only post-turn drift. Best-effort; never breaks the turn.
      rehash();
    };
    return {
      async *[Symbol.asyncIterator]() {
        try {
          for await (const msg of inner) { note(msg); endTurn(msg); yield msg; }
        } finally {
          if (key) endGitWriteToolCalls(key);
        }
      },
    };
  }

  /**
   * FEAT-191 — TURN-END LEDGER RE-HASH. For a branch-mode lane only, re-hash the main checkout's ref
   * ledger at the end of each turn and compare to the effective host-journaled baseline, via the ONE
   * shared function turnEndLedgerCheck (IV r1 finding 6: the old body appended the drifted snapshot as
   * the new baseline, which silently cleared the alarm). Foreign drift is surfaced and LEFT for the
   * user-only clear route; only this session's own ticket-branch progress is journaled (an overlay).
   * The land flow is what REFUSES on an alarm. Best-effort: any ledger error is
   * swallowed, because a bookkeeping failure must never break a turn. The journalPath is resolved the
   * SAME way index.ts does (CLAUDE_STATION_TMPDIR, else <XDG_STATE_HOME|~/.local/state>/claude-station
   * /scratch, then ticket-branch-journal.jsonl).
   */
  #rehashBranchLedgerAtTurnEnd(): void {
    // FEAT-191 IV r1 finding 6 — the WHOLE turn-end processing is branchTurnEndRehash
    // (scripts/lib/branch-turn-end.mjs), the exact function the suites drive. It never journals the
    // drifted snapshot as a new baseline; it never throws (errors are logged there).
    branchTurnEndRehash(this.#branchBinding);
  }

  /**
   * BUG-118 TOO-QUIET WATCH. Every SDK message carries the CLI's own
   * `session_id`. If it ever differs from what we declared (a CLI that ignores
   * `--session-id`, or a mid-session rename), the Stop hook's identity test
   * goes quiet for a genuine Orchard session — so say so, loudly, with both
   * ids. This is a REPORT, not a repair: see the round-3 note above for why the
   * automatic repair was removed rather than bounded. Once per distinct id, so
   * a drifted stream cannot flood the log.
   */
  #noteSessionId(msg: RuntimeMessage): void {
    const declared = this.#declaredSessionId;
    if (!declared) return;
    const sid = (msg as { session_id?: unknown }).session_id;
    if (typeof sid !== 'string' || !sid || sid === declared) return;
    if (this.#sessionIdSeen.has(sid)) return;
    this.#sessionIdSeen.add(sid);
    console.warn(`[orchard] session id drifted: declared ${declared}, engine reports ${sid} — the response-format hook will stop grading this session (BUG-118; not repaired on purpose)`);
  }

  /**
   * BUG-031 — map Claude's native failure shapes into the provider-agnostic
   * `ProviderError`. Pure classifier; null for every non-error message. See
   * the dialect note above ASSISTANT_ERROR_MAP for the probed ground truth.
   */
  classifyProviderError(msg: RuntimeMessage): ProviderError | null {
    const m = msg as Record<string, any>;

    // 1) TERMINAL API failure — the synthetic assistant carrier frame.
    if (m.type === 'assistant' && (m.is_api_error_message === true || typeof m.error === 'string')) {
      const map = ASSISTANT_ERROR_MAP[String(m.error ?? 'unknown')] ?? ASSISTANT_ERROR_MAP.unknown;
      const text = ((m.message?.content ?? []) as Record<string, any>[])
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => String(b.text))
        .join('\n')
        .trim();
      return {
        kind: map.kind,
        retryable: map.retryable,
        provider: 'anthropic',
        detail: text || `API error (${String(m.error ?? 'unknown')})`,
        ...(map.statusUrl ? { statusUrl: map.statusUrl } : {}),
      };
    }

    // 2) RETRY IN PROGRESS — the CLI is retrying by itself; the turn is alive.
    //    error_status null = connection error with no HTTP response (network).
    if (m.type === 'system' && m.subtype === 'api_retry') {
      const noResponse = m.error_status == null;
      const map = noResponse
        ? { kind: 'network' as const, retryable: true, statusUrl: undefined }
        : (ASSISTANT_ERROR_MAP[String(m.error ?? 'unknown')] ?? ASSISTANT_ERROR_MAP.unknown);
      return {
        kind: map.kind,
        retryable: true,
        provider: 'anthropic',
        detail: noResponse
          ? 'API request got no response (connection error) — the engine is retrying'
          : `API request failed (HTTP ${m.error_status}, ${String(m.error ?? 'unknown')}) — the engine is retrying`,
        statusCode: m.error_status ?? null,
        ...(map.statusUrl ? { statusUrl: map.statusUrl } : {}),
        retrying: {
          attempt: Number(m.attempt ?? 0),
          maxRetries: Number(m.max_retries ?? 0),
          delayMs: Number(m.retry_delay_ms ?? 0),
        },
      };
    }

    /*
     * 2b) BUG-035 — AN ATTACHED MCP TOOL SERVER DID NOT START.
     *
     * Probed ground truth (claude CLI 2.1.226, real runs, two shapes):
     *
     *  - A server whose command does not exist: the CLI does NOT fail, does NOT
     *    print to stderr and does NOT emit an error frame — it runs the turn
     *    perfectly normally with the server's tools simply ABSENT. The only
     *    trace anywhere is one entry in `system:init`:
     *    `mcp_servers:[{name:'serena', status:'failed'}]`.
     *
     *  - In the STREAMING-input mode the station uses (not `-p`), the CLI does
     *    not wait for its MCP servers before the first turn: init arrives at
     *    ~0.6s with `status:'pending'` and ZERO mcp tools, the first turn runs
     *    without them, and a SECOND `system:init` follows once they are up
     *    (`status:'connected'`, tools present) — so a healthy Serena is simply
     *    missing for turn one. 'pending' is therefore NOT a failure; conflating
     *    the two would cry wolf on every healthy session.
     *
     * The station read `tools`/`slash_commands` out of that frame and dropped
     * `mcp_servers` entirely, so both cases were invisible: a session silently
     * ran without the tools the user had switched ON — the same class of
     * silent-state lie as BUG-024/027/030/033.
     *
     * Classified here (rather than in the bridge) so the existing BUG-031 relay
     * carries it to the UI with no new plumbing.
     */
    if (m.type === 'system' && m.subtype === 'init' && Array.isArray(m.mcp_servers)) {
      const off = (m.mcp_servers as Record<string, any>[])
        .filter((s) => s && typeof s.name === 'string' && String(s.status ?? '') !== 'connected');
      if (off.length) {
        const describe = (s: Record<string, any>) => {
          const spec = this.#mcpServers[String(s.name)] as { command?: unknown; args?: unknown } | undefined;
          const cmd = spec && typeof spec.command === 'string'
            ? [spec.command, ...(Array.isArray(spec.args) ? spec.args.map(String) : [])].join(' ')
            : null;
          return `${s.name} (status: ${String(s.status ?? 'unknown')}${cmd ? `; command: ${cmd}` : ''})`;
        };
        const lost = (list: Record<string, any>[]) =>
          list.map((s) => `mcp__${String(s.name)}__*`).join(', ');
        // A server the CLI reports as still starting is not broken — but its
        // tools genuinely are missing for the turn now beginning, and that must
        // be said rather than left as a mysteriously toolless agent.
        const failed = off.filter((s) => String(s.status ?? '') !== 'pending');
        if (!failed.length) {
          // FEAT-055: post-gate, a pending server in the init frame means the
          // bounded readiness wait ran out — say how long we held the turn, so
          // the notice is a report of a real wait, not a mystery.
          const waited = this.#mcpGate?.outcome === 'timeout'
            ? ` The turn was held ${Math.round(this.#mcpGate.waitedMs / 1000)}s for MCP readiness before starting anyway (budget CLAUDE_STATION_MCP_READY_TIMEOUT_MS).`
            : '';
          return {
            kind: 'tooling-unavailable',
            retryable: false,
            pending: true,
            provider: 'anthropic',
            detail:
              `MCP tool server${off.length > 1 ? 's' : ''} still starting: ${off.map((s) => String(s.name)).join(', ')} — ` +
              `${lost(off)} ${off.length > 1 ? 'are' : 'is'} NOT available for this turn (they attach for the next one).${waited}`,
          };
        }
        return {
          kind: 'tooling-unavailable',
          retryable: false,
          provider: 'anthropic',
          detail:
            `MCP tool server${failed.length > 1 ? 's' : ''} did not start: ${failed.map(describe).join(' | ')}. ` +
            `This session is running WITHOUT ${lost(failed)} — ` +
            `the command must be runnable where the engine runs (INSIDE the container for ` +
            `isolation "container", on the host for "direct").`,
        };
      }
    }

    // 3) AUTH failure surfaced on the dedicated auth-status channel.
    if (m.type === 'auth_status' && typeof m.error === 'string' && m.error) {
      return { kind: 'auth-expired', retryable: false, provider: 'anthropic', detail: String(m.error) };
    }

    // 4) SUBSCRIPTION USAGE WINDOW exhausted (5-hour / 7-day buckets) — the
    //    Claude shape of the class Codex expresses as its rolling 5h window.
    if (m.type === 'rate_limit_event' && m.rate_limit_info?.status === 'rejected') {
      const info = m.rate_limit_info as Record<string, any>;
      return {
        kind: 'quota-window',
        retryable: false,
        provider: 'anthropic',
        detail: `subscription usage limit reached (${String(info.rateLimitType ?? 'usage window')})`,
        ...(typeof info.resetsAt === 'number' ? { resetsAt: info.resetsAt } : {}),
      };
    }

    // 5) LOOP-INTERNAL terminal errors that carry real detail (errors[]).
    //    terminal_reason:'api_error' results are deliberately NOT classified —
    //    their synthetic assistant frame (1) already was, and an interrupt's
    //    error_during_execution carries no errors[] so it stays silent here.
    if (m.type === 'result' && String(m.subtype ?? '').startsWith('error')
        && Array.isArray(m.errors) && m.errors.length) {
      return {
        kind: 'internal',
        retryable: false,
        provider: 'anthropic',
        detail: m.errors.map(String).join('; '),
      };
    }

    return null;
  }
}

// Re-exported so tooling/tests can reference the SDK message type through the
// adapter without importing the SDK directly.
export type { SDKMessage };
