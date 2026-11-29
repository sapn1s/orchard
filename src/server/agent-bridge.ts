/**
 * Agent bridge: the runtime-agnostic session shell. It owns lifecycle, event
 * fan-out to sockets (the typed `StationEvent` union), budget accounting,
 * live-agent tracking, approvals and isolation/board orchestration — and drives
 * an `AgentRuntime` for the actual model execution. The vendor SDK is no longer
 * touched here; it lives behind `ClaudeRuntime` (runtime/claude-runtime.ts), the
 * one seam (FEAT-037 P1). Nothing above this file may see a raw runtime message.
 *
 * DEEPER, NON-runtime coupling stays as-is (out of P1 scope): detach/reattach,
 * transcript, fork, resume and rename are built on Claude's `.jsonl` store
 * (jsonl.ts / transcript.ts / watcher.ts / fork.ts / session-mutations.ts), not
 * on the runtime object — the plan flags that store format as the real risk.
 *
 * Auth: OAuth only. The runtime reads ~/.claude/.credentials.json. There is
 * deliberately no API-key path anywhere in this project.
 */
import type {
  AgentRuntime,
  ApprovalResult,
  RuntimeApprovalMeta,
  RuntimeMessage,
  RuntimeSpawnFn,
} from './runtime/runtime.ts';
import type { RuntimeCapabilities, WorkLifetime } from './runtime/runtime.ts';
import { ClaudeRuntime } from './runtime/claude-runtime.ts';
import * as runtimeUpdate from './runtime/runtime-update.ts';
import { CodexRuntime, detectCodex } from './runtime/codex-runtime.ts';
import { contentBlocksFor, type AttachmentRef } from './attachments.ts';
import type {
  EffectiveConfig,
  LiveAgent,
  QuestionAnswer,
  QuestionSpec,
  SenderTag,
  SessionOverridable,
  StationEvent,
} from './events.ts';
import { recordSenderTag, copySenderTags } from './sender-tags.ts'; // FEAT-197 r3 — the first turn's sender
import type { Project } from './registry.ts';
import { composeInstructions, appendToSystemPrompt, containerBuildSection, containerAccessSection, type ComposedPrompt } from './templates.ts';
import { recordSessionConfig, type SessionConfigSource } from './session-config.ts';
import { boardStateSnapshot, answerBriefingFor, markAnswersDelivered, type BoardSnapshot } from './board.ts';
import { OpenToolCalls } from './open-tool-calls.ts';
import type { InstructionRef, ProjectSettings } from './registry.ts';
import { browserSettingsOf, orchestratorProfileOf, responseDigestOf, toolSettingsOf, getProject } from './registry.ts';
import * as browser from './browser.ts';
import { MCP_SERVER_NAME } from './browser.ts';
import * as dispatchBroker from './dispatch-broker.ts';
import { plannedMcpServers, playwrightUnavailableReason } from './tools.ts';
import { SESSION_OVERRIDE_FIELDS, type SessionOverrides } from './validate.ts';
import { discardStaged, explainUnresumable, planFork, type ForkPlan } from './fork.ts';
import * as snapshots from './snapshots.ts';
import {
  CONTAINER_CLAUDE_BIN,
  ContainerError,
  containerName,
  containerStoreDirName,
  containerWorkdir,
  admitContainer,
  execInContainer,
  memoryStatus,
  oomExplanation,
  probeContainerLiveness,
  reapExec,
  type ContainerLiveness,
  type MemoryStatus,
  baseBriefingFor,
  imageSourceOf,
} from './container-manager.ts';
import { ServiceError } from './service-manager.ts';
import { newExecTag, attachLease, drainLease } from './lifecycle.ts';
import { applyGlobalDefaults, resolveModelForProvider, modelProviderOf } from './global-settings.ts'; // BUG-196 round 6: modelProviderOf
import { resolveLaunchAccountDir } from './claude-accounts.ts';
import { getSessionAccount, setSessionAccount } from './session-accounts.ts'; // FEAT-160 — the server-owned session→account binding.
import { getSessionSettings, setSessionSetting } from './session-settings.ts'; // BUG-313 — the server-owned per-session permissionMode/model/effort record.
import { effectiveLaunchAccount, type LaunchAccountSubject } from './launch-account.ts'; // BUG-255 r4 — the one launch-account authority.
import { spawn as nodeSpawn } from 'node:child_process';
import { agentSliceName, agentSpawnArgs, sliceSystemdRunAvailable } from './agent-slice.ts'; // FEAT-217 r8 — SURVIVE=0 Claude spawns join agents.slice
import { brokerLifetimeForClose, reapHost, spawnSurvivable, survivalEnabled, type AttachHandle, type HostStatus, type SpawnedProcessLike, type SurvivalHandle, type SurvivalProbe } from './survival.ts';
/*
 * ARCH-001: the bridge no longer decides its own liveness. It supplies the
 * FACTS (busy, lastFrameAt, its process probe) and the one authority returns
 * the verdict — the same authority the survivor site and the health route use,
 * so they cannot answer differently.
 */
import { livenessOfBridge, REAP_SWEEP_MS, type EndProviderError, type Liveness } from './liveness.ts';
/*
 * ARCH-001 phase 2 (BUG-034) + FEAT-057: the bridge PUBLISHES what is running
 * and RECORDS what died, into one structure. It builds neither answer itself —
 * `running-set.ts` arranges the authority's verdict, `outcomes.ts` persists the
 * deaths — so no new opinion about liveness is created here.
 */
import { snapshotOfSession, type RunningSnapshot } from './running-set.ts';
import * as outcomes from './outcomes.ts';
import * as requests from './requests.ts';
import { ensureUnifiedMemoryDir } from './memories.ts';
import { TranscriptRecorder, resolveOrchardSessionFile, resumeProviderOf, collectTranscriptUuids, transcriptFilesFor, TranscriptUuidTailer, mirrorClaudeStore, CLAUDE_MIRROR_PROVIDER } from './orchard-transcripts.ts';
import { encodeCwd, defaultRoot as transcriptStoreRoot } from '../lib/session-history.ts';
import { spawnLaneSnapshot } from '../../scripts/lib/lane-snapshot.mjs';
import { recordSessionProvenance } from '../lib/session-provenance.mjs';
import { parseDispatchDeclaration } from '../../scripts/lib/cost-model.mjs';
import { laneDockerEnv, requireSandboxUp, adoptedDockerMismatch } from '../../scripts/lib/lane-docker.mjs';
import { agentGitPolicyNote, normalizeGitWrite } from '../../scripts/lib/agent-git-policy.mjs';
// FEAT-191 phase 4 — the per-ticket git flow decision (branch | legacy), decided + recorded at a
// ticket's first lane and enforced (refused) on a mismatch. prepareBranchLane/releaseBranchLane lay
// down (and tear the claim off) the ticket worktree a branch-flow lane runs in.
import { flowDecision, recordTicketFlow } from '../../scripts/lib/ticket-flow.mjs';
import { recordRefusal, eventsPath } from '../../scripts/lib/ticket-branch-metrics.mjs';
import { prepareBranchLane, releaseBranchLane } from './branch-lifecycle.ts';
import type { BranchBinding } from './branch-binding-store.ts';

/* ---------------------------------------------------------- slash commands */
/*
 * The CLI only names its slash commands in a session's init message — but the
 * composer wants to offer them BEFORE the first session of a fresh browser.
 * The last-seen list is close to global truth (builtins + the user's skills),
 * so it is kept server-side and persisted across restarts.
 */

import { dataDir, projectRoot } from '../lib/paths.ts';
import { appendChatLedger } from '../../scripts/lib/chat-ledger.mjs'; // FEAT-218 — the user's submitted messages
import { approvalDeadlineConfig, expiryMessage, retryRefusalMessage, requestKey, inputSummary, fmtMinutes } from './approval-deadline.ts';
import { recordIncident } from './lane-incidents.ts';
import { createTurnTracker, isTurnDeclaration, isDeclarable, DEFAULT_QUIET_MS, LEGACY_BROKER_TRACKER_OPTS, type TurnTracker, type TurnDeclaration } from './turn-state.mjs';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * BUG-278 — a client-supplied send identity is trusted ONLY if it is a
 * canonical lowercase UUID (the shape the CLI/transcript store round-trips). A
 * malformed or missing id is replaced by a freshly minted one, and a duplicate
 * within the same session is also replaced (two sends must never share one
 * identity, or one bubble could wipe another's). `isCanonicalUuid` is the single
 * format gate; the per-session uniqueness + mint lives in `AgentSession`.
 */
const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isCanonicalUuid(v: unknown): v is string {
  return typeof v === 'string' && CANONICAL_UUID.test(v);
}

let lastSlashCommands: string[] = [];
const slashFile = () => path.join(dataDir(), 'slash-commands.json');
try {
  const arr = JSON.parse(fs.readFileSync(slashFile(), 'utf8'));
  if (Array.isArray(arr)) lastSlashCommands = arr.map(String);
} catch { /* first run — empty until a session inits */ }

export function knownSlashCommands(): string[] {
  return lastSlashCommands;
}

function rememberSlashCommands(cmds: string[]): void {
  if (!cmds.length) return;
  lastSlashCommands = cmds;
  try { fs.writeFileSync(slashFile(), JSON.stringify(cmds)); } catch { /* volatile is fine */ }
}

/*
 * Same treatment for models: the SDK's supportedModels() carries the CLI's
 * own display names and descriptions ("Opus 5 (1M context)" — versions
 * included), which is truth the UI must not hardcode: a hardcoded "Opus"
 * cannot say WHICH Opus, and goes stale the day the CLI updates.
 */
export interface KnownModel {
  value: string;
  /** Canonical wire model id this row's `value` resolves to (e.g. 'sonnet' -> 'claude-sonnet-5'). */
  resolvedModel?: string;
  displayName: string;
  description: string;
  supportsEffort?: boolean;
}

/*
 * FEAT-045: the catalog is remembered PER PROVIDER. A single global list let a
 * Codex session's `model/list` overwrite the Claude catalog (and vice versa) —
 * the picker then offered gpt-* rows to a Claude session. `models.json` keeps
 * its pre-045 name/shape so an existing Claude cache carries over untouched;
 * other providers get their own `models-<provider>.json`.
 */
const lastModelsByProvider = new Map<string, KnownModel[]>();
const modelsFile = (provider: string) =>
  path.join(dataDir(), provider === 'anthropic' ? 'models.json' : `models-${provider}.json`);
for (const provider of ['anthropic', 'openai']) {
  try {
    const arr = JSON.parse(fs.readFileSync(modelsFile(provider), 'utf8'));
    if (Array.isArray(arr)) lastModelsByProvider.set(provider, arr);
  } catch { /* first run */ }
}

export function knownModels(provider = 'anthropic'): KnownModel[] {
  return lastModelsByProvider.get(provider) ?? [];
}

function rememberModels(provider: string, models: KnownModel[]): void {
  if (!models.length) return;
  lastModelsByProvider.set(provider, models);
  try { fs.writeFileSync(modelsFile(provider), JSON.stringify(models)); } catch { /* volatile is fine */ }
}

/*
 * FEAT-175 — THE TURN HOLD. While a project's container is about to be (or is being) recreated for a
 * git-write grant change, no NEW turn may start on it: every turn passes `send` / `sendGated` (WS send,
 * outbox handover, decision answers, the autonomous nudge, reattach-with-prompt) and every session start
 * passes `startSessionAdmitting`, so the hold lives at those chokepoints only. The reconciler
 * (grant-rebuild.ts) registers the sources; with none registered nothing is held. A hold is always a
 * RETRYABLE refusal (code 'rebuild-hold'), so the caller queues the text in the outbox instead of losing it.
 */
type TurnHoldSource = (projectId: string) => { message: string } | null;
type AdmissionGate = (projectId: string, onStatus: (s: string) => void, abandoned: () => boolean) => Promise<void>;
let turnHoldSource: TurnHoldSource | null = null;
let admissionGateFn: AdmissionGate | null = null;
export function setTurnHold(fn: TurnHoldSource | null, gate: AdmissionGate | null): void {
  turnHoldSource = typeof fn === 'function' ? fn : null;
  admissionGateFn = typeof gate === 'function' ? gate : null;
}
/** FEAT-175 r2: container projects only; a source that throws HOLDS (fail closed — the .git mode is unknown). */
function turnHoldOf(project: { id: string; isolation: string }): { message: string } | null {
  if (!turnHoldSource || project.isolation !== 'container') return null;
  try { return turnHoldSource(project.id); }
  catch (err) { return { message: `Orchard cannot confirm this container's git mode right now (${(err as Error).message}); your message waits and is sent once it can.` }; }
}
/** A retryable 'rebuild-hold' refusal (FEAT-175). */
export function rebuildHoldError(message: string): Error & { retryable: true; code: 'rebuild-hold' } {
  const err = new Error(message) as Error & { retryable: true; code: 'rebuild-hold' };
  err.retryable = true;
  err.code = 'rebuild-hold';
  return err;
}

export interface StartOptions {
  project: Project;
  firstPrompt: string;
  /** FEAT-177 — attachments delivered with the first turn (image/document/text references). */
  firstAttachments?: AttachmentRef[];
  /** BUG-278 — the client-minted identity uuid for the first turn (validated/replaced server-side). */
  firstUuid?: string;
  /**
   * FEAT-197 round 3 — WHO sent the first turn (the connection's server-derived
   * sender, never a client field). A start carries a prompt before the session
   * has an id, so its tag cannot be stored by the caller: the session records it
   * itself, ONCE, at the first `system:init` — the moment the id exists — keyed
   * (sdkSessionId, firstUuid). Every prompt-bearing start (a new session, a fork,
   * a resume with a prompt, the outbox's new/resume handover) passes through here;
   * `send` and the prompt-bearing reattach tag through index.ts announceUserTurn.
   */
  firstFrom?: SenderTag;
  /**
   * BUG-313 r11 (IV mx1fjj3f, run fae87712) — the launch was made by the USER (caller
   * provenance, FEAT-164/196), so its explicit permissionMode may be sealed into the
   * server-owned per-session record at birth. Default false (fail closed): an agent's WS
   * start carrying overrides.permissionMode=bypassPermissions still launches as before, but
   * never writes a sealed bypass record every device then reads as the user's choice.
   */
  birthRecordAllowed?: boolean;
  /**
   * ARCH-022 — internal: the container exec tag `startSession` allocated BEFORE admission, so the
   * lifecycle authority's lease for it exists before the exec does. Callers never set it.
   */
  execTag?: string;
  /** Resume an existing session id (works for sessions started in the plain CLI). */
  resumeSessionId?: string;
  /** With resumeSessionId: branch into a new session instead of continuing. */
  fork?: boolean;
  /** Store dir `resumeSessionId` came from. See fork.ts — needed for cross-OS forks. */
  resumeEncodedDir?: string;
  /** Overrides the project's instruction stack for this session only. */
  instructions?: InstructionRef[];
  /**
   * Who started this session, DECLARED not inferred (session-provenance.mjs).
   * Default 'user' — an interactive/UI start, and the safe default that keeps a
   * row visible in the picker. A caller that spawns a session on an agent's
   * behalf passes 'agent' to fold it out of the human's way. Recorded write-once
   * at `system:init`, once the engine's session id exists.
   */
  startedBy?: 'user' | 'agent';
  /**
   * FEAT-120 — this session is a CROSS-PROVIDER CONTINUATION of another engine's
   * session (its first turn was seeded from that conversation). Recorded
   * write-once in the child's own provenance at `system:init`, alongside
   * `startedBy`. The link is the SOURCE session's id + the engine it ran on.
   */
  continuedFrom?: { sessionId: string; provider: 'openai' | 'anthropic' };
  /** FEAT-120 — how the continuation seed was built (recorded with the link). */
  handoffMode?: 'replay-text' | 'summary';
  /**
   * Per-session settings overrides. Already validated by validate.ts. Applied to
   * this session only; nothing here is ever written back to the registry.
   */
  overrides?: Partial<SessionOverrides>;
  /**
   * BUG-255 r4 — a BRAND-NEW session's account pick (no session id exists yet). It is
   * the session's initial BINDING, not a launch override: launch-account.ts
   * `effectiveLaunchAccount` reads it (only when there is no resumeSessionId) and the
   * session persists it as its binding at `system:init`. `overrides` must never carry
   * `claudeAccount` — startSession refuses one.
   */
  initialBinding?: { account: string | null };
  /** Filled in by startSession() (container admission's project snapshot); callers never set this. */
  launchProject?: Project;
  /** Extra system-prompt text appended after the composed templates (used by tests). */
  extraAppend?: string;
  onEvent: (e: StationEvent) => void;
  /**
   * FEAT-197 — the identity of the creating client's sink when `onEvent` is a
   * WRAPPER around it (index.ts runNewSessionStart wraps the socket's `send`).
   * `detachSink`/`hasSink` are keyed by it, so the creating socket's close
   * releases exactly its own sink. Defaults to `onEvent` itself.
   */
  sinkKey?: unknown;
  /**
   * FEAT-175 — the caller's own liveness (a WS start: its socket closed). Consulted while the start WAITS
   * for a container rebuild, before admission, so an abandoned start never runs its prompt unseen.
   */
  abandoned?: () => boolean;
  /**
   * BUG-253 — the caller's durable record of a NEW session's first message. `onInit` is called once, at the
   * first `system:init` (the session it started now has an id); `onEndBeforeInit` once, from `close()`, when
   * the session ends without ever reaching init. Generic callbacks: the bridge knows nothing of where the
   * record lives. Called synchronously; a throw is swallowed.
   */
  firstPromptHooks?: { onInit(sdkSessionId: string): void; onEndBeforeInit(reason: string): void };
  /** Filled in by startSession(); callers never set this. */
  forkPlan?: ForkPlan;
  /** Filled in by startSession(); callers never set this. */
  dispatchUnavailableReason?: string;
  /** Filled in by startSession(); callers never set this. */
  browserUnavailableReason?: string;
  /**
   * BUG-187 B1 — ADOPT an already-running CLI behind a surviving broker instead
   * of spawning one. `proc`/`handle` come from `attachSurvivable(st)`. No
   * briefing, no board preamble, no first prompt: adoption never manufactures a
   * user turn. Set only by `adoptSession()`.
   */
  adopt?: { st: HostStatus; proc: SpawnedProcessLike; handle: AttachHandle };
}

// FEAT-145 — `claudeAccount` flows machine → project → session-effective like
// model/effort, so it rides the resolved config here. Step 5 added it to
// `SessionOverridable`/`SESSION_OVERRIDE_FIELDS` as well (accepted for `direct`
// projects; refused for container ones in validate.ts), so the explicit union
// below is now redundant — kept only because it states the intent plainly.
type Overridable = Pick<ProjectSettings, SessionOverridable | 'claudeAccount'>;

export function dispatchAvailabilityNote(enabled: boolean, route: string, unavailableReason?: string): string {
  if (!enabled) return '\n\n## OpenAI dispatch availability\nOpenAI dispatch is NOT enabled for this project. Enable Settings › Tools › OpenAI dispatch (`settings.tools.openaiDispatch`) and launch a new session.';
  if (unavailableReason) return `\n\n## OpenAI dispatch availability\nOpenAI dispatch is enabled for this project but currently UNAVAILABLE: ${unavailableReason}. Check it with \`${route} --check\`; it will exit nonzero with the same reason.`;
  return `\n\n## OpenAI dispatch availability\nOpenAI dispatch is enabled for this session. Check it with \`${route} --check\`; dispatch with the same command plus \`--provider openai ...\`.`;
}

/*
 * Why this note exists at all.
 *
 * The browser was attached SILENTLY: a session saw `mcp__stealth-browser__*`
 * in its tool list and had to infer the rest. Two subagents in a container
 * session on 2026-08-25 inferred wrong. They finished with the browser, wanted
 * to close it, found no tool for it, and reached for the host process table —
 * one ran `lsof -t -i:PORT` (not installed in the image), then fell back to
 * `ps`/`kill` by pattern. That is the exact shape that ends with `pkill
 * chromium` killing every Chrome window the user had open, including their own.
 *
 * The defect is DISCOVERABILITY, not obedience. The browser runs on the HOST,
 * outside the sandbox; from inside a session there is nothing to see and
 * nothing safe to kill, so any process-level reasoning is a guess. So state the
 * three facts a model needs to stop guessing: the window is real and in the
 * user's way, there is exactly one command that closes it, and killing is never
 * the answer. Mirrors dispatchAvailabilityNote's three-state shape (FEAT-102):
 * enabled / enabled-but-broken / not-enabled — never silence.
 */
export function browserAvailabilityNote(enabled: boolean, unavailableReason?: string): string {
  const head = '\n\n## Browser availability';
  if (!enabled) {
    return `${head}\nThis project has NO browser. There are no \`mcp__stealth-browser__*\` tools in this session. Enable Settings › Tools › Browser and launch a new session. Do not try to start or install one yourself, and never launch or kill a browser process from the shell.`;
  }
  if (unavailableReason) {
    return `${head}\nThis project's browser is enabled but currently UNAVAILABLE: ${unavailableReason}. Report that reason and stop; there is nothing to fix from inside this session. Do NOT start a browser yourself and do NOT kill any process.`;
  }
  return `${head}
You have a browser via \`mcp__stealth-browser__*\`. It runs **on the host, outside your sandbox**, and opens a **real visible window in the user's workspace** — the user can see it and it is in their way while it is open.

- **It is not the default browser, and it is not for ordinary UI checks.** If this session also has \`mcp__playwright__*\`, use that instead: it is headless and leaves nothing on screen. Reach for the stealth browser only when the job genuinely needs a real, persistent, logged-in profile or has to survive bot protection. "Does this page render / scroll / click through" is Playwright's job, every time.
- **Opening is automatic.** The first tool call that needs a page (e.g. \`browser_navigate\`) starts it. Never start a browser yourself.
- **Closing it is your job, and there is exactly one way:** call \`mcp__stealth-browser__browser_close\` as soon as you are done. It is safe, idempotent (closing an already-closed browser succeeds), and cheap — logins and cookies survive and the next browser call reopens it. Left alone it lingers for up to 15 idle minutes in the user's face.
- **NEVER kill a browser process.** Not \`pkill\`, not \`killall\`, not \`kill\` by name, pattern or port, and do not go looking with \`ps\`/\`lsof\`/\`pgrep\`. The browser is not in your process table; anything you find and kill is something else — plausibly the user's own Chrome. If \`browser_close\` fails, say so and stop. There is no fallback and you are not expected to find one.`;
}

/*
 * BUG-151 — the other half of the browser story, and the half that was silent.
 *
 * A session was asked whether a landing page scrolled to a form. It reached for
 * Playwright FIRST — exactly right — and got back `Chromium distribution 'chrome'
 * is not found at /opt/google/chrome/chrome`, because the container image baked
 * the MCP server and no browser. So it fell back to the only browser that
 * answered: the HEADFUL stealth one, and a window appeared in the user's
 * workspace for a job that should have left no trace.
 *
 * Two defects, both fixed here. The image now bakes a browser (Dockerfile,
 * provision.json, tools.ts `playwrightBrowserArgs`) so the tool works. And the
 * CHOICE is now stated at launch instead of being left to inference: with two
 * browser toolsets attached and nothing saying which is for what, an agent picks
 * either, and half the time it picks the one that interrupts the user.
 *
 * Three-state, like `dispatchAvailabilityNote` (FEAT-102) and
 * `browserAvailabilityNote` (FEAT-105): enabled / enabled-but-broken / absent —
 * never silence. Absence is stated loudest, because a session that silently
 * lacks the right tool is precisely a session that reaches for the wrong one.
 */
export function playwrightAvailabilityNote(
  enabled: boolean,
  opts: { stealthEnabled: boolean; inContainer: boolean; unavailableReason?: string },
): string {
  const head = '\n\n## Playwright availability';
  if (!enabled) {
    const alt = opts.stealthEnabled
      ? ' The only browser here is `mcp__stealth-browser__*`, which is HEADFUL and puts a real window in the user\'s workspace — use it if you must, keep it short, and close it with `mcp__stealth-browser__browser_close` the moment you are done.'
      : ' This session has no browser at all; say so rather than working around it.';
    return `${head}\nThis project has NO Playwright. There are no \`mcp__playwright__*\` tools in this session. Enable Settings › Tools › Playwright and launch a new session — the toolset is decided at launch, so flipping it mid-session changes nothing here. Never install Playwright or a browser yourself.${alt}`;
  }
  if (opts.unavailableReason) {
    return `${head}\nPlaywright is enabled but currently UNAVAILABLE: ${opts.unavailableReason}. Report that and stop. Do NOT run \`playwright install\`, do NOT install a browser, and do NOT substitute the headful stealth browser for a check that was meant to be invisible.`;
  }
  const stale = opts.inContainer
    ? '\n- If a navigate fails with `Executable doesn\'t exist` or `Chromium distribution ... is not found`, the container image predates its baked browser. **Report that the image needs rebuilding** (Settings › Container) — do not run `playwright install`, and do not fall back to the stealth browser.'
    : '';
  const choice = opts.stealthEnabled
    ? '\n- This session ALSO has `mcp__stealth-browser__*`. That one is headful and visible; it exists for a persistent logged-in profile and bot protection, nothing else. **When both would work, Playwright wins.**'
    : '';
  return `${head}
You have Playwright via \`mcp__playwright__*\`. It is **headless and disposable** — no window, nothing in the user's workspace, nothing to clean up.

- **This is the default browser for ordinary UI work.** Checking a page renders, clicking a flow, measuring layout or scroll position, screenshotting your own dev server: all Playwright.
- The browser is already installed and is launched lazily on the first navigate. Never install or download one.${choice}${stale}`;
}

function pickOverridable(s: ProjectSettings): Overridable {
  /*
   * FEAT-118: this is the ONE place the global-default layer is merged under a
   * project's own settings, so a session's effective config has a single
   * authority. `model` and `effort` both default to null on a project ("unset"),
   * so where a project has not chosen one the machine-wide default from
   * settings.json applies; an explicit project value overrides it, and a session
   * override (layered on above at start) overrides that. Provider is not global
   * (every project persists its own), so it is resolved from the project alone.
   */
  const merged = applyGlobalDefaults({ model: s.model, effort: s.effort, claudeAccount: s.claudeAccount });
  // FEAT-037 P3: resolved, never absent — registries written before the field
  // existed must read as the default engine.
  const provider = s.provider ?? 'anthropic';
  return {
    provider,
    // The machine-wide global default model is a CLAUDE model id, so it may only
    // fill an anthropic session — a Codex session inheriting `claude-*` 400s at
    // launch. resolveModelForProvider owns that coupling (ARCH-010); merged.model
    // is deliberately NOT used for the model field, only for effort/account below.
    model: resolveModelForProvider(s.model, provider),
    effort: merged.effort,
    // FEAT-145 step 4 — the account after machine → project merge (null = the
    // implicit default; step 5 will layer a session override on top).
    claudeAccount: merged.claudeAccount,
    permissionMode: s.permissionMode,
    maxBudgetUsd: s.maxBudgetUsd,
    allowedTools: s.allowedTools,
    disallowedTools: s.disallowedTools,
  };
}

/**
 * What a pending permission request IS, so an answer of the wrong shape cannot
 * settle it. `question` and `plan` ride the same control-protocol request as
 * `approval`, but "allow" means something completely different for each:
 * for a question, a bare allow is the no-answer path.
 */
type PendingKind = 'approval' | 'question' | 'plan';

interface PendingApproval {
  kind: PendingKind;
  /**
   * Settle this request. `by` (FEAT-197) = the server-minted connId of the
   * socket whose answer this is — bound to THIS request, so a card that settles
   * as a side effect of another answer is never attributed to that answerer.
   */
  resolve: (r: ApprovalResult, by?: string) => void;
  toolName: string;
  toolUseId: string;
  /** The tool input as offered. An allow MUST echo it back — see answerApproval. */
  input: Record<string, unknown>;
  /**
   * The EXACT request event this pending was announced with. Retained so a
   * socket re-attaching mid-turn (page reload while a card is open) can be
   * shown the still-open request again — see replayPending(). Re-emitting is
   * safe: the card carries the same requestId, and answering deletes the entry
   * and settles the promise once (BUG-008).
   */
  event: StationEvent;
  /** BUG-239 — the lane that asked (null = main thread / unattributed: never expired). */
  agentId?: string | null;
  /** BUG-239 — server clock when the card was raised, and the escalation/expiry state. */
  raisedAt?: number;
  escalated?: boolean;
  expiresAt?: number | null;
}

/** BUG-239 — one escalated (overdue) card, for the Needs-You rail. */
export interface OverdueApproval {
  requestId: string;
  agentId: string | null;
  lane: string | null;
  kind: 'approval' | 'question' | 'plan';
  what: string;
  waitedMs: number;
  /** Wall-clock ms at which a lane card will be refused; null = never (main thread). */
  expiresAt: number | null;
}

/** The tools whose "permission" prompt is really a question to the human. */
const QUESTION_TOOL = 'AskUserQuestion';
const PLAN_TOOL = 'ExitPlanMode';

/** Modes this app will ask a live session to switch to. Mirrors validate.ts. */
const LIVE_PERMISSION_MODES = new Set(['default', 'acceptEdits', 'plan', 'bypassPermissions']);

/**
 * Normalise `AskUserQuestionInput` into the typed shape the UI renders.
 *
 * Tolerant on purpose: the raw input still travels on the event, so anything
 * this drops is recoverable, but a malformed question must never render as an
 * empty card. Returns [] when there is nothing renderable, which the caller
 * treats as "not a question after all" and falls back to a plain approval.
 */
export function parseQuestionInput(input: unknown): QuestionSpec[] {
  const raw = (input as { questions?: unknown })?.questions;
  if (!Array.isArray(raw)) return [];
  const out: QuestionSpec[] = [];
  for (const q of raw as Record<string, unknown>[]) {
    if (!q || typeof q !== 'object') continue;
    const options: QuestionSpec['options'] = [];
    for (const o of (Array.isArray(q.options) ? q.options : []) as Record<string, unknown>[]) {
      const label = typeof o?.label === 'string' ? o.label : '';
      if (!label) continue;
      options.push({
        label,
        description: typeof o.description === 'string' ? o.description : '',
        ...(typeof o.preview === 'string' ? { preview: o.preview } : {}),
      });
    }
    const question = typeof q.question === 'string' ? q.question : '';
    if (!question && !options.length) continue;
    out.push({
      question,
      header: typeof q.header === 'string' ? q.header : '',
      multiSelect: q.multiSelect === true,
      options,
    });
  }
  return out;
}

/** `ExitPlanMode`'s plan markdown. '' when there is none. */
export function parsePlanInput(input: unknown): string {
  const p = (input as { plan?: unknown })?.plan;
  return typeof p === 'string' ? p : '';
}

/**
 * Collapse the UI's per-question answer into the ONE string the CLI expects.
 *
 * The CLI's AskUserQuestion input schema types `answers` as
 * `Record<questionText, string>`, with a preprocess step that joins a string
 * array with ", ". We join here instead of relying on that, so the value the
 * model sees is the value we chose. Free text is appended after the selected
 * labels (and also preserved as an annotation note), matching what the CLI's own
 * TUI does when the user types instead of picking.
 */
function answerValue(a: QuestionAnswer): string {
  const parts = (a.selected ?? []).filter((s) => typeof s === 'string' && s.trim().length);
  const other = typeof a.other === 'string' ? a.other.trim() : '';
  if (other) parts.push(other);
  return parts.join(', ');
}

/**
 * FEAT-022 — autonomous mode. An EXPLICITLY chosen keep-going-until-a-stop-
 * condition loop (research sweeps, long backlogs), distinct from the interactive
 * NEEDS-YOU default (WA §M). It is NEVER on unless the user turns it on, and it
 * MUST carry a bounded stop condition — there is no unbounded variant.
 *
 * The ONLY stop condition built here is "stop after N auto-continued turns"
 * (plus the always-present manual Stop, and the natural stops: budget, a user
 * interrupt, a detach, or a closed session). "Until the board/backlog is empty"
 * is a deliberate PRODUCT DECISION left unbuilt — see the ticket's flagged
 * decisions — because the server has no in-scope, unambiguous read of "empty".
 */
export interface AutonomousState {
  autonomous: boolean;
  /** The mandatory stop-after-N-turns budget; null only while interactive. */
  maxTurns: number | null;
  /** Auto-continued turns fired since autonomous was last enabled. */
  turnsDone: number;
  /** maxTurns - turnsDone, floored at 0; null while interactive. */
  remaining: number | null;
  /** Why autonomous last ended, for an auditable trail. */
  stopReason: AutonomousStopReason | null;
}
/** FEAT-197 — one attached client's event sink (a socket's `send`). Identity is the function. */
export type EventSink = (e: StationEvent) => void;
/**
 * FEAT-197 — how many shared-stream frames a bridge keeps for reconnect replay.
 * Bounded by count; a client that missed more than this falls back to the
 * transcript (the server says `replay-gap`, never a partial replay).
 */
const STREAM_RING_MAX = Number(process.env.CLAUDE_STATION_STREAM_RING) > 0 ? Number(process.env.CLAUDE_STATION_STREAM_RING) : 4000;

export type AutonomousStopReason =
  | 'turns-reached'   // hit the declared budget — the normal, expected halt
  | 'manual'          // the user pressed Stop / posted {action:'stop'}
  | 'budget'          // maxBudgetUsd stop outranks the loop (BUG-013)
  | 'interrupted'     // the user interrupted a turn — they took manual control
  | 'detached'        // no driver attached; hand back to close-on-detach
  | 'closed'          // the session closed
  | 'error';          // send() refused the continue (surfaced, not swallowed)

/**
 * Hard ceiling on the stop-after-N budget so a fat-fingered value cannot arm a
 * near-unbounded loop. The user picks any 1..this; there is no way past it.
 */
const AUTONOMOUS_MAX_TURNS_CEILING = 50;

/*
 * BUG-168 — the self-delimiting terminator that closes an injected "[station]"
 * briefing prefix, so a re-read of the transcript can PEEL the prefix off and
 * still show the user's own words. `#withBriefing` PREPENDS the briefing (and, on
 * the first turn, the board snapshot) to the user's typed prompt and the CLI
 * writes ONE role:user JSONL entry: injected text first, human's words last. With
 * no boundary marker the client swallowed the WHOLE entry into a collapsed notice
 * chip (it matched the '[station]' sentinel at position 0), so the human's own
 * sentence vanished on any re-read (BUG-168). This token marks exactly where the
 * injected prefix ends and the user's message begins.
 *
 * Chosen to be impossible in ordinary prose — the mathematical white square
 * brackets U+27E6/U+27E7 are not on any keyboard and appear in no natural text —
 * and to survive JSONL round-tripping (plain BMP text, no JSON-escaping surprises,
 * no regex-metacharacter hazards on a literal indexOf). The SAME literal is
 * duplicated in public/app.js as BRIEFING_TERMINATOR (the client cannot import a
 * server module — the existing '[station]'/'<system-reminder>' sentinels are
 * duplicated the same way); keep the two byte-identical.
 */
export const BRIEFING_TERMINATOR = '⟦STATION-BRIEFING-END⟧';

/*
 * BUG-288 — the human- AND agent-readable boundary that closes the auto-injected
 * background (board snapshot + any briefing) and names where the user's OWN message
 * begins. Before this, the first-turn board snapshot was glued above the user's typed
 * prompt with a bare `---` and no statement that the text above was injected, so an
 * agent read an answered card's "start that option's scoped work" line as part of the
 * user's request (user, 2026-10-29). The injected block is CONTEXT ONLY: what the user
 * typed decides the work. On a `[station]` turn the machine BRIEFING_TERMINATOR still
 * does the client-side peel; this line sits just before it so the AGENT reading the raw
 * prompt sees the boundary too, and the client keeps it in the collapsed notice chip.
 *
 * FEAT-211 — the literal is now owned by public/lib/injected-text.js (the ONE place
 * that both WRITES it, here, and SPLITS on it — server search + client net — so the
 * two can never drift). Imported, re-exported for existing in-module call sites.
 */
import { USER_MESSAGE_BOUNDARY } from '../../public/lib/injected-text.js';
export { USER_MESSAGE_BOUNDARY };

/*
 * BUG-157 — a container close requires a POSITIVE quiet signal: NO frame for at
 * least this long. It complements (does NOT replace) the container process probe
 * (`#probeContainerLiveness`) — a session actively STREAMING frames (a woken
 * turn's `init`/stream events, or a subagent between tool calls) is held open by
 * frame recency even in the instant it has no tool subprocess, while a subagent
 * inside a long silent tool call is held open by the live process. Both must be
 * true to close: frame-quiet AND no live tool-work process. Round 4 replaced
 * round 3's frame-STALENESS row bound (which reaped live silent work) with this
 * pairing; see `classifyContainerLiveness` in container-manager.ts.
 */
const CONTAINER_QUIET_TO_CLOSE_MS = Number(process.env.CLAUDE_STATION_CONTAINER_QUIET_MS) || 10_000;
/*
 * BUG-157 — a SendMessage-revived task (a retired id the engine re-announces as
 * live via a fresh `task_started`) is counted as live work for this long unless
 * its own later terminal frame clears it first. Bounds the case where a revived
 * task never reports a terminal frame, so a stuck revival cannot hold a
 * container session open forever. Its running frames + terminal frame normally
 * clear it well inside this window.
 */
const REVIVED_TASK_TTL_MS = Number(process.env.CLAUDE_STATION_REVIVED_TTL_MS) || 300_000;

/**
 * BUG-191 — how long a gated delivery waits for the broker's `deliver_ack`
 * before the outcome is reported `uncertain` (never retried blindly).
 */
const GATED_DELIVER_ACK_MS = Number(process.env.CLAUDE_STATION_GATED_DELIVER_ACK_MS) || 5_000;

/**
 * BUG-191 — the `drain`-shaped payload a refusal of an adopt-gated send
 * carries (FEAT-064's shape, plus which adoption state refused and why), so
 * the client's BUG-045 chip names the real reason.
 */
export interface AdoptDrainPayload {
  backgroundLive: number;
  backgroundTaskIds: string[];
  backgroundLifetime: 'yes' | 'unknown' | 'no' | null;
  drainHeldSince: string | null;
  heldForMs: number | null;
  brokerState: string;
  adoptState: 'pending' | 'responder-only' | 'none' | 'adopted' | 'failed';
  why: string;
}
/*
 * BUG-157 (round 4) — round 3's `UNSETTLED_ROW_STALE_MS` (a frame-staleness bound
 * on a `running` agent row) was REMOVED. It could not serve both failure modes at
 * once: a genuinely-live subagent in a long silent tool call emits no frame for
 * the whole call, so any bound short enough to close a merely-stuck row also
 * reaped live work (round-2 adversarial verify measured −121.7s of margin on a
 * 7-minute Bash call — reproduced end-to-end data loss). The close decision now
 * consults CONTAINER GROUND TRUTH (`#probeContainerLiveness` — is a tool process
 * actually running) instead of guessing from frame timing. See
 * `classifyContainerLiveness` in container-manager.ts and FEAT-109.
 */

/**
 * The continue-nudge sent to advance one autonomous turn. It re-states the §M
 * contract every turn (work only the agreed scope; do not invent new tasks) so
 * the boundary is in the transcript itself — the durable, auditable record of
 * every auto-continued turn (WA §H/§M).
 */
const AUTONOMOUS_NUDGE =
  'Continue autonomously with the next item in the ALREADY-AGREED scope. ' +
  'Do not pause for confirmation. Do NOT invent new tasks beyond that scope. ' +
  'If the agreed scope is complete, say so plainly and stop.';

export class AgentSession {
  readonly id: string;
  readonly project: Project;
  readonly composed: ComposedPrompt;
  /**
   * FEAT-132 — the two launch-time facts a session-configuration record needs
   * that live OUTSIDE `composed`: the live board snapshot (injected into the
   * first user turn, not the system prompt) and the MCP server names Orchard
   * attached. Captured in start() where they are computed, read at system:init
   * where the engine's session id finally exists to key the record by.
   */
  #configBoardSnapshot: string | null = null;
  #configMcpServers: string[] = [];
  /** Resolved settings this session actually runs with (project ∘ overrides). */
  /**
   * NOT readonly for `permissionMode`: `setPermissionMode()` changes it on a
   * running session, and `effectiveConfig()` must keep telling the truth
   * afterwards rather than reporting what the session started with.
   */
  readonly effective: Overridable;
  readonly overriddenFields: SessionOverridable[];
  readonly ignoredOverrides: { field: string; value: unknown; reason: string }[];
  /** Where the effective permissionMode came from — lets the UI label it. */
  permissionModeSource: 'session-override' | 'container-default' | 'project' | 'live-change' | 'session-record';
  /**
   * A live permission-mode change ACCEPTED by the engine but not yet in force,
   * because it was made DURING a turn on an engine with no mid-turn switch
   * (`capabilities.permissionModeMidTurn === false`, i.e. Codex). The engine has
   * already stashed it for the next turn/start; here we hold the REPORTING flip
   * so `effective`/the UI keep saying the running turn's real mode (which still
   * prompts) until the next turn actually opens (`send()` applies it). null =
   * nothing pending. This is why "skip enabled" can no longer read as in force
   * while the in-flight Codex turn keeps asking.
   */
  #deferredPermissionMode: string | null = null;
  /** Staged transcript copy for a cross-OS fork; deleted once the fork owns a file. */
  #forkPlan: ForkPlan | null;
  /** The ORIGINAL session id a fork branched from (what the user clicked). */
  #forkFrom: string | null = null;
  #stagedFile: string | null = null;

  /** The model-execution engine. Constructed as a ClaudeRuntime; the only seam. */
  #runtime: AgentRuntime;
  /**
   * FEAT-037 P2b — Orchard-owned transcript capture. Non-null exactly when the
   * engine does NOT persist its own station-readable transcript
   * (`capabilities.persistedTranscript === false`): the bridge then appends
   * every user prompt + renderable runtime frame to
   * dataDir()/transcripts/<provider>/<encodedDir>/<sessionId>.jsonl, in the
   * same entry shape the Claude store uses, so history/paging/session lists
   * work unchanged. Null for ClaudeRuntime — the CLI writes its own store.
   */
  #recorder: TranscriptRecorder | null = null;
  /**
   * BUG-278 — every user turn this session delivers carries a server-owned
   * identity uuid (the client's, validated, or a freshly minted one). This set
   * is the per-session uniqueness guard: a client that reuses a uuid (two tabs
   * colliding, a malformed echo) gets a fresh one instead, so no two live turns
   * share an identity the client reconciles bubbles by. Bounded — a session's
   * turn count is self-limiting, and stale ids never need pruning because a
   * reused id is simply replaced.
   */
  #sentUuids = new Set<string>();
  /**
   * BUG-302 — ids `#resolveSendUuid` reserved for a send that has NOT (yet) been handed to the CLI. A reservation
   * is taken before the gate/broker decides, so a refused send leaves its id in `#sentUuids` (uniqueness) though
   * the session never got the message; `holdsSendUuid` must not read such an id as delivered (that loses the
   * message). Cleared at each point the prompt is actually handed over.
   */
  #reservedUnsent = new Set<string>();
  /**
   * BUG-278 r15 — the incremental on-disk uuid catch-up for `#sentUuids`. Before
   * a send's uuid is checked, this rereads only the bytes appended to the
   * session's transcript file(s) since the last send and marks their uuids taken,
   * so an OUT-OF-BAND append (the native Claude CLI's own store write, a
   * named-account overlay, or any external writer) that fired neither the
   * recorder's `onEntry` nor a streamed frame cannot be replayed into a duplicate.
   */
  #uuidTailer = new TranscriptUuidTailer();
  /**
   * BUG-278 r15 — the encoded store dir the resume was addressed with (if any),
   * kept so the send-time catch-up resolves the SAME file the resume seed did.
   */
  #resumeEncodedDir: string | null = null;
  /**
   * BUG-278 r15 — the native Claude store root of a NAMED-account launch
   * (`<CLAUDE_CONFIG_DIR>/projects`), null for the default account. A named
   * account's transcript lives under this overlay, not the default root, so the
   * catch-up must look there too. Set when the launch account dir is resolved.
   */
  #accountStoreRoot: string | null = null;
  /**
   * FEAT-191 — the ticket this session holds a branch-mode worktree writer slot for, when it is a
   * branch-flow lane (else null). Stashed at dispatch so close() can release the claim + binding.
   */
  #branchTicket: string | null = null;
  /*
   * FEAT-197 — ONE live session, MANY clients. This used to be a single sink
   * that `attach()` REPLACED, which is why a second tab had to be refused
   * (BUG-149: taking over would have blinded the first tab mid-turn). Now every
   * attached client is a sink in this set and `#emit` fans each event out to
   * all of them, stamped with this bridge's `streamEpoch` + a monotonic `seq`
   * and kept in a bounded ring, so a client that drops can come back and be
   * handed EXACTLY the frames it missed (`replaySince`). `detached` is true iff
   * the set is empty — the close-on-detach fuse semantics are unchanged.
   *
   * Snapshot frames a JOINING client needs (open cards, agents, the running
   * set, approvals list, a budget stop) go only to that client via `#emitTo` —
   * they are state, not history, so they are neither stamped nor ringed, and
   * the clients already attached do not get them twice.
   */
  /** key (the client's own `send`, unless a creator passed `sinkKey`) -> the function events go to. */
  #sinks = new Map<unknown, EventSink>();
  #seq = 0;
  #ring: StationEvent[] = [];
  /** FEAT-197 — identifies THIS bridge's seq space; a replay across bridges is refused. */
  readonly streamEpoch: string = randomUUID();
  #emit = (e: StationEvent): void => {
    const stamped = { ...e, seq: ++this.#seq, epoch: this.streamEpoch } as unknown as StationEvent;
    this.#ring.push(stamped);
    if (this.#ring.length > STREAM_RING_MAX) this.#ring.splice(0, this.#ring.length - STREAM_RING_MAX);
    for (const sink of [...this.#sinks.values()]) {
      // One client's broken socket must never starve the others of the stream.
      try { sink(stamped); } catch (err) { console.warn(`[orchard] FEAT-197: a client sink threw (${(err as Error).message}) — the other clients still receive the event`); }
    }
  };
  /** FEAT-197 — a frame for ONE client (the joining one), outside the shared stream. */
  #emitTo(to: EventSink | undefined, e: StationEvent): void {
    if (!to) { this.#emit(e); return; }
    const fn = this.#sinks.get(to);
    if (!fn) return;
    try { fn(e); } catch { /* that client's socket is gone; its close releases it */ }
  }
  #pump: Promise<void> | null = null;
  /** Declared provenance for this session; recorded at init. Default 'user'. */
  #startedBy: 'user' | 'agent';
  /** FEAT-120 — cross-provider continuation link, recorded write-once at init. */
  #continuedFrom?: { sessionId: string; provider: 'openai' | 'anthropic' };
  #handoffMode?: 'replay-text' | 'summary';
  /** BUG-253: the first-message record's callbacks, consumed once (init, or a close before it). */
  #firstPromptHooks: StartOptions['firstPromptHooks'] | null;
  /** FEAT-197 r3 — the first turn's sender, recorded once at the first init (see StartOptions.firstFrom). */
  #firstFrom: SenderTag | null = null;
  /** FEAT-218 — a prompt-bearing RESUME's first message, as the user typed it (no briefing), for the chat ledger at init. */
  #ledgerFirst: string | null = null;
  /** FEAT-197 r3 — a fork copies its parent's captions once, at its first init. */
  #forkTagsPending = false;

  /**
   * FEAT-090 — answered-awaiting tickets already DELIVERED to this session (key
   * board.ts answerKey). BUG-257 r3: written ONLY through markAnswersDelivered, by
   * #withBriefing's `delivered()` after the turn carrying the launch snapshot or the
   * live briefing was handed to the runtime. Nothing pre-seeds it.
   */
  #answerBriefSeen = new Set<string>();
  /** FEAT-157 — base-update notices this session has been told (key id@rev). */
  #baseBriefSeen = new Set<string>();

  /** Real SDK session id — the thing resume/fork need. Null until system:init. */
  sdkSessionId: string | null = null;
  /** FEAT-126 round-10 — the server-minted send uuid of the most recent typed user
   *  turn. Stamped as a declared request's `source` (the positional binding) so the
   *  client "not sorted yet" net clears that message by ID, not by text. In-memory,
   *  so a still-being-written / truncated transcript never affects it. */
  #lastUserMsgUuid: string | null = null;
  /**
   * BUG-217 round 5 — the session this bridge was started to RESUME (not a
   * fork), declared at construction. Until system:init fills `sdkSessionId`,
   * this is the only record that the bridge already holds that session — see
   * `bridgeForSession`.
   */
  resumeOf: string | null = null;
  /** BUG-255 r2 — false for an ADOPTED restart survivor: its CLI was spawned by a
   *  previous server, so `effective.claudeAccount` is this server's re-derivation,
   *  not a record of the account it actually runs under. Never declared as fact. */
  launchAccountKnown = true;
  /** BUG-255 r4 — the binding a NEW session id takes at `system:init` (a new session's
   *  initial pick, or a fork parent's binding captured at construction); null = none. */
  #launchBinding: { account: string | null } | null = null;
  /**
   * BUG-313 — the explicit permissionMode/model/effort a FRESH launch (not a resume)
   * carried in `start.overrides`, captured at construction and committed to the
   * server-owned record once the session has an id (at `system:init`), so "arm before
   * start → start → detach without toggling again" leaves a durable record every
   * device reads. Server-trusted (the launch already passed the user-gated start
   * path). Null = nothing to commit. See #persistBirthSettings.
   */
  #birthSettings: { permissionMode?: string } | null = null;
  /** BUG-313 — true when this bridge ATTACHED to an already-running CLI (adopt), which does
   *  not relaunch, so a stored-record difference is reconciled via the control API, never seeded. */
  #launchedAsAdopt = false;
  cwd: string;
  /**
   * FEAT-155 — for a container session, the HOST store dir its history lands
   * in, as DECLARED by container-manager (`containerStoreDirName`) at launch.
   * It is not `encodeCwd(this.cwd)`: `cwd` may be bare `/workspace` (and is
   * overwritten from `system:init`), which encodes to a dir shared by every
   * such project. Null for direct sessions, whose store is the encoded cwd.
   */
  #containerStoreDir: string | null = null;
  /** The host store dir this session's transcript lives in. Read this; do not re-encode `cwd`. */
  get storeEncodedDir(): string {
    return this.#containerStoreDir ?? encodeCwd(this.cwd);
  }
  /** Set only for isolation "container" — the container this session executes in. */
  containerName: string | null = null;
  /** True when the stealth-browser MCP server was attached to this session. */
  browserAttached = false;
  /**
   * The `session-start` snapshot taken for this session, if any. Null when
   * snapshots are disabled for the project OR when the snapshot failed — the
   * session runs either way, so this doubles as "does this session have a
   * restore point".
   */
  startSnapshotId: string | null = null;
  /**
   * Why there is (or is not) a restore point: 'taken' | 'deduped' | 'disabled' |
   * 'failed'. The UI MUST branch on this rather than on `startSnapshotId ===
   * null`, which cannot tell "turned off" from "broken".
   */
  startSnapshotStatus: snapshots.StartSnapshotStatus = 'disabled';
  /** Set when `startSnapshotStatus === 'failed'`. */
  startSnapshotError: string | null = null;
  /**
   * Is this session busy? BUG-159 round 8: NOT derived here from frames. It is the
   * turn OWNER's declared answer (`#turnOpen` — turn-state.mjs, run by the broker
   * for a survival session and by `#tracker` here when there is no broker), OR'd
   * with this bridge's own first-hand fact that it has handed the CLI an input
   * the owner has not acknowledged yet (`#inputsSent > #inputsAcked` — transport
   * latency only). Recomputed by #recomputeBusy(); teardown paths force it false.
   */
  busy = false;
  /** BUG-159 r8 — who owns the turn decision for this session (decided at construction/adopt). */
  #turnOwner: 'broker' | 'local' = 'local';
  /** BUG-159 r8 — the owner, when it is this bridge (no broker, or an older broker that does not declare). */
  #tracker: TurnTracker | null = null;
  /** BUG-159 r8 — the owner's last declared answer. */
  #turnOpen = false;
  /** BUG-159 r8 — inputs this bridge handed the CLI through the broker connection / the broker acknowledged. */
  #inputsSent = 0;
  #inputsAcked = 0;
  /** BUG-159 r8 — the turn's `result`, held until the owner declares the turn closed. */
  #pendingResult: Record<string, any> | null = null;
  /** BUG-159 r11: the last result the owner declared PARTIAL this busy period (cost already counted). */
  #partialResult: Record<string, any> | null = null;
  /**
   * BUG-278 — the server-owned identity uuid the FIRST turn carried into the
   * transcript (null for an adoption, which sends no turn). The start ack echoes
   * it so the client re-stamps its optimistic first-turn bubble if the server
   * replaced a malformed/duplicate client uuid.
   */
  firstUuid: string | null = null;
  /**
   * BUG-033 — WHEN the in-flight turn actually started (epoch ms), or null when
   * no turn is running. Stamped exactly where `busy` becomes true and cleared
   * exactly where it becomes false, so it can never outlive its turn. Served to
   * the client (reattach ack, /api/sessions, /api/sessions/live) so a tab that
   * reattaches shows the REAL age of the turn instead of stamping "now" and
   * counting from when the TAB found out (the dishonest "1:08" in the report).
   * A client that gets `null` must render an honest unknown, never a timer.
   */
  turnStartedAt: number | null = null;
  /**
   * BUG-033 — when the last inbound runtime frame arrived (epoch ms). `busy` is
   * a claim; this is the evidence behind it. Stamped by #handle() on EVERY
   * frame, so it covers deltas, tool progress, subagent chatter — anything the
   * engine emits. Zero until the first frame of the session's first turn.
   */
  lastFrameAt = 0;
  /**
   * BUG-159 — when the MAIN THREAD last emitted a frame (epoch ms), kept apart
   * from `lastFrameAt` (which EVERY frame, including background-lane chatter,
   * refreshes). A live lane can keep `lastFrameAt` fresh for hours while the
   * main thread does nothing; the honest main-turn liveness gate (liveness.ts)
   * needs to know when the main thread ITSELF last spoke. Stamped in #handle for
   * frames with no `parent_tool_use_id` (main-thread assistant/user/stream
   * deltas) plus the `init` that opens a self-woken main turn. Null until the
   * first such frame; the gate falls back to `turnStartedAt`.
   */
  lastMainFrameAt: number | null = null;
  /**
   * BUG-159 — OPEN main-thread tool calls (a long silent main Bash/test/build is
   * the BUG-033 guard). A `run_in_background` dispatch is deliberately EXCLUDED:
   * it returns immediately and its work is a LANE, not the main turn. Populated
   * in #handle on a main-thread `tool_use`, reclaimed on its `tool_result`, and
   * cleared at every turn `result`. `hasMainThreadWork()` reads it.
   */
  #openMainToolCalls = new Set<string>();
  /**
   * BUG-159 (round 2) — is the CURRENT `busy` turn one the USER is awaiting (an
   * explicit `send()`, an autonomous nudge, or the session's first prompt) — as
   * opposed to a SELF-WOKEN notification turn (`#markForegroundTurnLive` on a
   * lane-completion `init`)? This is the POSITIVE provenance signal S3 needs:
   * a user-awaited main turn that goes momentarily frame-silent with no open
   * tool call (API backoff, long non-streamed generation, a slow prompt hook)
   * is INDISTINGUISHABLE from a stuck woken `busy` on timing/frames alone, so
   * the honest-main-turn gate must not downgrade it on silence. Read by
   * `hasMainThreadWork()`. Only meaningful while `busy`; set at every turn OPEN
   * (true for user turns, false for woken turns) and cleared at `result`, so a
   * stale value can never be consulted (the gate lives behind the `busy` check).
   */
  #turnUserInitiated = false;
  /**
   * FEAT-057 — the last provider/API failure the RUNTIME classified for the
   * turn currently in flight (BUG-031's taxonomy, verbatim), or null. Cleared
   * at every turn start, so it can never attribute this turn's death to the
   * previous turn's outage. It is EVIDENCE, not a verdict: the authority reads
   * it to fill `ended.providerError`, and the outcome record quotes it — which
   * is how "3 agents stopped — usage limit, resets 13:40" can be shown without
   * the orchestrator ever running a turn.
   */
  lastProviderError: EndProviderError | null = null;
  /**
   * BUG-041 — an ADVISORY classification observed during this turn (BUG-035's
   * pending "MCP tool server still starting" notice). Deliberately NOT
   * `lastProviderError`: it is not terminal for the turn and must never be
   * named as a cause of death — it is quoted, marked as context, on records
   * whose real cause is unknown. Cleared with `lastProviderError` at turn start.
   */
  #advisoryNotice: string | null = null;
  /**
   * BUG-041 — task_ids whose Task tool_result ALREADY CAME BACK this turn: the
   * agent delivered its final report, which IS evidence of completion. The
   * turn-boundary sweep must not write a death for these even when the
   * engine's own terminal frame never arrived. Cleared after each sweep.
   */
  #resultDelivered = new Set<string>();
  /** True when the driving socket went away and the work carried on alone. */
  detached = false;
  closed = false;
  totalCostUsd = 0;
  budgetStopped = false;

  /**
   * FEAT-022 autonomous mode. Default OFF — a session is NEVER silently made
   * autonomous. `#autoMaxTurns` is the mandatory bounded stop condition; the
   * loop advances at most that many auto-continued turns and then halts.
   */
  autonomous = false;
  #autoMaxTurns: number | null = null;
  #autoTurnsDone = 0;
  #autoStopReason: AutonomousStopReason | null = null;

  /** task_id -> live agent. */
  #agents = new Map<string, LiveAgent>();
  /** Task tool_use_id -> task_id. Subagent inner messages carry the tool_use_id. */
  #toolUseToAgent = new Map<string, string>();
  /*
   * FEAT-126 — the DECLARED attribution of a dispatched lane, read from the
   * charter's `Dispatch:` line at the tool_use that dispatched it and keyed by that
   * tool_use_id. Consumed (and deleted) by the matching `task_started`, which
   * stamps it onto the LiveAgent — a 1:1, exact, charter-stated fact, not the
   * arrival-time owner resolution ARCH-003 forbids. Bounded by consumption; a
   * dispatch that never becomes a task simply leaves one stale entry, cleared
   * wholesale on the turn boundary (`#sweepTurn`-adjacent resets clear the maps).
   */
  #dispatchDeclByToolUse = new Map<string, { ticket: string[] | null; request: string | null }>();
  /**
   * ARCH-003 — the SUBAGENT-ISSUED TOOL CALLS THAT ARE CURRENTLY OPEN.
   *
   * The turn-end sweep asks this, at the instant it needs the answer, who issued a
   * still-running `local_bash` lane's tool call: a live background agent (spare it —
   * its result is still coming) or the main thread (record its honest death). See
   * `open-tool-calls.ts` for why this is a mirror of open calls rather than the
   * side map of stored associations that produced three clean-room BROKEN verdicts.
   * Nothing here is stamped forward onto a lane and nothing consumes it, so there
   * is no derived field to go stale and no consumption order to get wrong.
   */
  #openToolCalls = new OpenToolCalls();
  /**
   * BUG-037 — task_ids the engine says are BACKGROUND tasks right now.
   *
   * Maintained from `background_tasks_changed`, the SDK's LEVEL signal ("every
   * live background task after the change", REPLACE semantics), and reset on
   * `init` because the level is per-CLI-process and nothing is emitted at
   * startup. It exists for exactly one decision: a background agent OUTLIVES
   * the turn that dispatched it BY DESIGN, so the `result` sweep must not
   * settle it or record an end for it. An empty set is the safe default — an
   * engine that never emits the signal gets the pre-BUG-037 behaviour.
   *
   * BUG-096 — the VALUE is the task's AGENT/TOOL kind, derived from the level
   * frame's own `task_type` (sdk.d.ts:2921 — every task carries it). The set was
   * ids-only; keeping the kind lets `#ownerIsLiveBackgroundAgent()` answer "is a
   * lane's owner a live background AGENT?" straight from this level mirror, for
   * the two shapes an `#agents` join can never see (a resume/re-attach agent the
   * level lists but no `task_started` row exists for, and a `skip_transcript`
   * task_started that returns before the row is created).
   */
  #backgroundTasks = new Map<string, 'agent' | 'tool'>();
  /**
   * BUG-043 (cross-provider review, finding 1) — the PRE-SIGNAL race guard.
   *
   * The engine's `background_tasks_changed` level frame LAGS the dispatching
   * turn's `result` (measured live: result at +14.9s, first level frame at
   * +19.2s — a ~4s window in which the set is empty while background work is
   * being born). A socket that drops inside that window must not read the empty
   * set as "no background work". So the bridge records the moment it SAW a
   * background dispatch go out — an assistant `tool_use` block whose input
   * carries `run_in_background: true` (Task agents and background Bash alike;
   * both kinds appear in the level) — and `workLifetime()` answers `unknown`
   * from then until either a level frame arrives (the level supersedes this
   * hint entirely) or a bounded window expires (the dispatch may have been
   * refused and produced no level at all — without the cap this would leak).
   */
  #bgDispatchAt: number | null = null;
  /**
   * BUG-068 — the tool_use ids of `run_in_background` dispatches SEEN this
   * session whose `task_started` has not yet been correlated. The engine's
   * `task_started` for the resulting lane carries the SAME `tool_use_id` as the
   * dispatching tool_use (probe-verified: a background Bash's task_started
   * echoes the Bash tool_use id), which is how a lane is known to be background
   * BY CONSTRUCTION — before the `background_tasks_changed` level ever lists it.
   * Consumed (deleted) by the matching `task_started`; cleared wholesale by any
   * level frame, which is authoritative from then on.
   */
  #bgDispatchToolUseIds = new Set<string>();
  /**
   * BUG-068 — task_ids KNOWN to be background lanes (their `task_started`
   * carried the tool_use_id of a `run_in_background` dispatch) but which the
   * engine's `background_tasks_changed` level has NOT YET listed. The turn-end
   * `result` sweep must not settle these: the level LAGS the dispatching turn's
   * `result` (BUG-043, ~4s), and in that window the sweep was fabricating
   * `unknown` deaths for still-running `local_bash` lanes and EVICTING their
   * running rows — the reported invisibility (incident 2026-08-11: 27 local_bash
   * ledger records, several the "still running … engine reported no outcome"
   * shape). Superseded by any level frame: a live background lane appears in the
   * authoritative level (REPLACE semantics), so this hint is cleared there and
   * `#backgroundTasks` carries the lane from then on. Belt-and-braces with
   * `#bgDispatchAt` (which guards the close decision on the same lag).
   *
   * BUG-096 — the VALUE is the lane's AGENT/TOOL kind (from its `task_started`),
   * so `#ownerIsLiveBackgroundAgent()` can tell a background Task subagent (a possible
   * PARENT of a foreground child bash) from a `run_in_background` Bash (a
   * sibling LEAF that must never suppress an orphan's honest death).
   */
  #bgBornTasks = new Map<string, 'agent' | 'tool'>();
  /**
   * BUG-178 — the POSITIVE-FOREGROUND analogue of the two background sources
   * above, and it exists ONLY to answer `isBackgroundLane()` honestly for the
   * dock chip. The background sets say "this lane does NOT block the main-turn
   * boundary"; absence from them is NOT the same as "this lane DOES block it" —
   * an as-yet-unclassified lane (the birth window before the first level frame,
   * where an SDK-default `Agent` sits in neither set) is also absent. To render
   * the honest "waiting on a foreground step" copy we need a lane we can
   * AFFIRMATIVELY call foreground, so we tag it here.
   *
   * A subagent dispatched `run_in_background:false` (the SDK default for `Agent`
   * is background, so foreground is always EXPLICIT — sdk-tools.d.ts:502) is
   * foreground BY CONSTRUCTION: its `task_started` echoes the dispatching
   * tool_use id, exactly as the background born-tag works. `#fgDispatchToolUseIds`
   * records the dispatch; the matching `task_started` promotes it into
   * `#fgBornTasks` (the lane's own agent id). These feed NOTHING in the liveness
   * gate or the turn-end sweep — a foreground lane is already the main turn's
   * work there — so this is a read-only classification surface for the chip and
   * cannot regress BUG-068/096/105. `#fgBornTasks` is deleted per-task at its
   * terminal frame.
   *
   * BUG-178 (round 4) — `#fgDispatchToolUseIds` is scoped to the DISPATCH id's
   * OWN lifetime: consumed by the matching `task_started`, and swept at the
   * turn-end `result` if it never became a lane (FEAT-126 lifetime). It is NOT
   * cleared on a `background_tasks_changed` level frame — doing so erased a
   * still-pending foreground dispatch whenever a concurrent BACKGROUND lane's
   * level frame arrived between this dispatch's tool-call frame and its own
   * `task_started`, mis-degrading a genuinely blocking foreground lane to the
   * friendly "delivers at the next pause" copy (the original BUG-178 incident).
   */
  #fgDispatchToolUseIds = new Set<string>();
  #fgBornTasks = new Set<string>();
  /**
   * BUG-105 (1st independent clean-room verdict) — TASKS THE ENGINE ITSELF SAID
   * ARE OVER: the task ids for which a TERMINAL FRAME was observed
   * (`task_updated` with a terminal status, or a `task_notification` that carried
   * one). POSITIVE evidence, and the strongest that will ever exist for a task —
   * the engine's own word about its own task.
   *
   * It exists because the two background sources above are LEVEL signals, and a
   * level is a SNAPSHOT that goes stale. The verdict's shape: a background owner
   * retires by emitting `task_updated completed`, the engine never withdraws its
   * `background_tasks_changed` entry, and every rule that reads membership as
   * liveness — the sparing rule, the reclamation predicate, the stall signal, the
   * work-lifetime answer — goes on believing the dead owner is working. Its
   * foreground subagent was spared at boundary after boundary: the owed death was
   * never reported and the lane sat running indefinitely.
   *
   * WHY THE INVARIANT AND NOT A GUARD AT EACH READER. Guarding
   * `#ownerIsLiveBackgroundAgent` alone would fix the one reader the verdict
   * happened to run and leave the same staleness in every other. So the fix is an
   * INVARIANT on the containers themselves, enforced at their only two write
   * sites (`#retireTask` on a terminal frame, and the level-frame rebuild, which
   * filters):
   *
   *     no id with observed terminal evidence is ever a member of
   *     `#backgroundTasks` or `#bgBornTasks`.
   *
   * That makes "a rule mistook stale level membership for liveness" UNREPRESENTABLE
   * for every present and future reader, rather than guarded at the ones we
   * remembered. What remains merely GUARDED is the converse direction — an owner
   * that is genuinely working is never removed from the level here, because only
   * its OWN terminal frame puts it in this set; the turn-end sweep's settle
   * (which can mark a genuinely-working lane terminal — the ARCH-003 6th verdict)
   * deliberately does NOT, so property (b) is not traded for property (a).
   *
   * Bounded by the number of tasks that ever ended in this session — the same
   * order as `#agents`, one small string each.
   *
   * BUG-105 (4th clean-room verdict) — THIS MAP IS *EVIDENCE*, NOT AN OUTCOME.
   * Membership means only "a terminal frame for this id was observed", which is
   * all the liveness invariant above needs and all a `.has()` reader gets. WHAT
   * the engine established (if anything) lives in `#establishedOutcomes`, because
   * the two are genuinely different questions: a teardown blanket is evidence the
   * task is over and NOT a verdict on how it ended. Keeping the verdict here as
   * well is what let a blanket be promoted into a death (see `#retireTask`). The
   * value is the FIRST status seen, kept only so a later disagreeing frame can be
   * recognised as a conflict.
   *
   * BUG-105 (5th clean-room verdict) — AND IT IS NO LONGER THE VETO EITHER. This
   * map is now a pure OBSERVATION LOG: append-only, never withdrawn, read only by
   * the conflict arithmetic. What the two liveness write sites consult is
   * `#retiredTasks`, which is the same evidence made WITHDRAWABLE — see there for
   * why an observation and a veto had to stop being the same object.
   */
  #terminallyReportedTasks = new Map<string, 'completed' | 'failed' | 'killed'>();
  /**
   * BUG-105 (5th independent clean-room verdict) — THE LIVENESS VETO: the ids that
   * may not be members of `#backgroundTasks` or `#bgBornTasks`. The 1st verdict's
   * invariant, unchanged in what it forbids and changed in ONE respect — IT CAN BE
   * WITHDRAWN.
   *
   * THE DEFECT AS FOUND. The veto used to be `#terminallyReportedTasks`, which
   * every terminal frame writes and nothing ever cleared. A `task_notification
   * status:"stopped"` — the SIGTERM blanket a dying CLI emits for EVERY still-open
   * task — arriving for a task this bridge had no row for therefore wrote a
   * PERMANENT veto for an id the engine had given no per-task verdict on. When the
   * engine then announced that same id as live background work, the level rebuild
   * filtered it out of every frame forever and the birth tag refused it: the task
   * was starved of the only liveness evidence the sparing rule reads, so the
   * turn-end sweep recorded still-running work as dead (measured: `reann:unknown`,
   * and its foreground subagent with it), and `workLifetime()` — which IS this map
   * — answered "no background task is running" for a detached session, which is the
   * answer `releaseSocketSession` CLOSES on, reaping the broker that holds the work.
   * The 4th-verdict fix removed the fabrication direction and left a session-wide
   * notice able to permanently veto a later real liveness signal.
   *
   * THE RULE, AND THE ASYMMETRY IT RESTS ON. A terminal frame is two different
   * kinds of thing, and the 4th verdict already separates them for establishing
   * outcomes; the same separation decides what may be withdrawn:
   *
   *     an ESTABLISHED PER-TASK OUTCOME is the engine's verdict about THIS task
   *     and is never withdrawn — a finished task stays finished, and no level
   *     frame, however fresh, resurrects it;
   *
   *     a veto with NO established outcome behind it was written by a frame that
   *     could not settle a row — in practice a session-wide blanket that was never
   *     about this task at all — and is withdrawn by the task's own
   *     `task_started`, which is positive engine evidence that the task is live
   *     NOW and is strictly newer than the blanket.
   *
   * WHAT THIS MAKES UNREPRESENTABLE: (1) a task with an engine-established outcome
   * regaining level membership or a birth tag — both sites read this one set, and
   * its only deletion is guarded by `#establishedOutcomes.has()`; (2) the ANSWER
   * DEPENDING ON FRAME ORDER — the level frame is kept RAW in `#levelRaw` and
   * `#backgroundTasks` is derived from (raw − veto) by `#rebuildBackgroundLevel()`,
   * recomputed whenever either input changes, so "the level arrived before the
   * announcement" and "after" cannot disagree.
   *
   * WHAT REMAINS MERELY GUARDED: a stream that re-announces a task that is really
   * dead and that the engine never gave a verdict on. Withdrawing the veto does not
   * grant that row immunity — it restores the ORDINARY rules, under which the row
   * is spared only while the engine's level actually lists it and is honestly
   * settled at the first boundary it does not. The cost is a deferral, never a lost
   * death; the cost of the veto standing was a fabricated one.
   */
  #retiredTasks = new Set<string>();
  /**
   * BUG-157 — A RETIRED TASK THE ENGINE HAS RE-ANNOUNCED AS LIVE, and when.
   *
   * SendMessage to an already-finished agent revives it: the engine emits a
   * FRESH `task_started` for a task id that already carries an established
   * outcome. BUG-105's machinery deliberately keeps that id retired — the row is
   * re-settled to its prior outcome and `#rebuildBackgroundLevel` filters it out
   * of `#backgroundTasks` — so the revived agent is invisible to
   * `workLifetime()`, counts 0 toward the background level, and makes the session
   * MORE closeable while it is running. That is safe for the ROW/LEVEL staleness
   * BUG-105 governs but wrong for the orthogonal LIFETIME question the close
   * decision asks. This set is that separate liveness signal: a revived id is
   * live work until its own next terminal frame clears it (or the TTL expires).
   * It NEVER touches `#backgroundTasks`/`#establishedOutcomes`/`#retiredTasks`,
   * so BUG-105's guarantees are untouched; it is read by `workLifetime()`, the
   * container-close quiet check, and — so the session list and running strip do
   * not call a revived session "finished" while its agent runs (BUG-237) —
   * `hasLiveBackgroundAgent()` and `levelOnlyLanes()`.
   *
   * It holds ids of ALL kinds: the sole writer (the task_started handler) records
   * any established-outcome id that is re-announced, agent or tool, without a kind
   * check. The kind is NOT stored here — each reader looks it up from the id's
   * `#agents` row (built in the same task_started frame). FEAT-154: only agent-kind
   * revivals count toward `hasLiveBackgroundAgent()`; a re-announced background
   * `local_bash` (kind 'tool') is shown in the running strip but never as working.
   */
  #revivedTasks = new Map<string, number>();
  /**
   * BUG-105 (5th clean-room verdict) — THE ENGINE'S LAST LEVEL FRAME, UNFILTERED.
   * `#backgroundTasks` is a DERIVED view of this (minus `#retiredTasks`), so a veto
   * withdrawn after the frame landed can re-admit the ids that frame declared. Same
   * REPLACE semantics and same bound as `#backgroundTasks` — one entry per task the
   * engine currently says is running.
   */
  #levelRaw = new Map<string, 'agent' | 'tool'>();
  /**
   * FEAT-154 (round 6) — what the owner knows about each lane in the engine's
   * level beyond its kind: the engine's own `description` (level frames carry
   * it) and when this bridge first saw it listed (or the broker's declared
   * `since` on adoption). Read only to publish a level-listed lane that has no
   * `#agents` row into the running strip, so a background command that keeps a
   * session alive is VISIBLE and stoppable rather than invisible. Same REPLACE
   * lifetime as `#levelRaw`: an id the latest frame omits is dropped.
   */
  #levelMeta = new Map<string, { description: string; since: number | null }>();
  /**
   * BUG-105 (2nd follow-up, the `b0dfaf6` REGRESSION; 3rd and 4th clean-room
   * verdicts) — THE OUTCOME A TERMINAL FRAME ESTABLISHED, held for the row this
   * bridge does not have yet.
   *
   * A terminal report is TWO facts — "this task is over" AND "this is how it
   * ended". The row-less path used to keep only the first: the handler retired the
   * task and returned on `if (!a) return`, dropping the status on the floor, so a
   * row built afterwards was `running`, nothing re-applied the report, and the
   * turn-end sweep settled a task that had POSITIVELY SAID IT FINISHED as an
   * `unknown` death. Hence: AN ESTABLISHED OUTCOME MARKS THE EVENTUAL ROW
   * TERMINAL, IN EITHER ORDER.
   *
   * WHAT MAY ENTER IT is not a second, parallel rule: an entry is written only when
   * `#terminalFrameSettles()` — the ONE predicate the row-present path itself is
   * expressed in — said this frame settles the row, evaluated against the row's
   * state AT THE INSTANT THE FRAME ARRIVED (`'absent'` when there is no row). A
   * frame that could not settle a row it can see therefore cannot settle one it
   * cannot see: it never reaches this map at all, so there is nothing here to keep
   * in sync with the row-present handler.
   *
   * WHICH ENTRY SURVIVES WHEN TWO SETTLING FRAMES DISAGREE is stated at
   * `#retireTask`: parity with the ledger the row-present path would have written.
   */
  #establishedOutcomes = new Map<string, 'completed' | 'failed' | 'killed'>();
  /**
   * BUG-105 (3rd clean-room verdict) — TASKS THE ENGINE GAVE TWO DIFFERENT
   * TERMINAL OUTCOMES FOR, in arrival order. A disagreement is not just a value
   * to resolve: one task ending twice, differently, is evidence something upstream
   * is wrong (a re-delivered stream stitched onto a live one, an id reused across
   * a resume, a teardown blanket landing on a task that already reported). Picking
   * a winner silently would throw that signal away, so it is kept and surfaced —
   * warned on the server, and quoted in the `detail` of whatever death is written
   * for the task, which is the text the orchestrator is actually briefed from.
   *
   * Only ever written on an anomaly, so bounded well below `#terminallyReportedTasks`.
   */
  #conflictingTerminalReports = new Map<string, ('completed' | 'failed' | 'killed')[]>();
  /** BUG-043 — the close-on-detach fuse timer (a re-checking loop, not one shot). */
  #detachedCloseTimer: ReturnType<typeof setTimeout> | null = null;
  #approvals = new Map<string, PendingApproval>();
  /** BUG-239 — requests (lane+tool+input) that already timed out unanswered: a repeat is refused at once. */
  #expiredRequests = new Set<string>();
  /** BUG-239 — lanes that had a permission refused for no answer (the park guard reads this). */
  #expiredAgents = new Set<string>();
  /**
   * 2026-10-13 — cards the deadline REFUSED, by requestId, so an answer that
   * arrives afterwards is recorded as a `late-answer` incident (the evidence the
   * 30-min default is judged on). Bounded; in memory only (a restart forgets it,
   * and the client then gets "no such pending request" as before).
   */
  #refusedCards = new Map<string, { kind: PendingKind; agentId: string | null; toolName: string; what: string; lane: string; raisedAt: number; refusedAt: number; deadlineMs: number }>();
  /**
   * True between interrupt() and the resulting `result` message. The SDK reports
   * an interrupted turn as `error_during_execution`, which is byte-identical to
   * a genuine failure — so we track our own call rather than guess.
   */
  #interruptRequested = false;
  /**
   * FEAT-042 — the last wire model id OBSERVED producing a main-thread
   * assistant message (`message.model`). Used only to dedupe `model-observed`
   * emissions; the provider can switch models without any user action, and the
   * per-turn field on the assistant frame is the ground truth that catches it.
   */
  #lastWireModel: string | null = null;
  /** Env tag identifying this session's exec inside the container. */
  #execId: string | null = null;
  /**
   * Restart survival (FEAT-015), for isolation "direct" only. `#survivalConfigured`
   * is set when the CLI is launched under a broker-in-a-scope so it outlives a
   * server restart; `#survivalHandle` is the reap handle, set once the SDK
   * actually invokes the spawn override. A genuine close() reaps the broker; a
   * server-shutdown HANDOFF deliberately does not (that is how the CLI survives).
   */
  #survivalConfigured = false;
  #survivalHandle: SurvivalHandle | null = null;
  /**
   * BUG-187 — adoption state. `none` for a session this server spawned;
   * otherwise `pending` until the broker's hello, the engine's initialize and
   * (protocol 2) the broker's reclaim all arrived, then `adopted` (this server
   * owns the CLI and may reap it), `responder-only` (it answers requests and
   * takes gated sends but NEVER reaps — the broker's own drain decides), or
   * `failed` (disposed with no reap).
   */
  #adoptState: 'none' | 'pending' | 'adopted' | 'responder-only' | 'failed' = 'none';
  /**
   * BUG-191 round 2 (B5) — the protocol the broker hosting this session
   * DECLARED in its hello (0 = an older broker: no hello, so no H7
   * `deliver_ack` and no way to confirm a delivery). Written once, from the
   * broker's own declaration, when this server binds to a broker it did not
   * spawn; `null` for a session with no foreign broker (one this server
   * spawned runs this tree's own broker). Every send reads it, whatever the
   * adoption state — `adopted` included.
   */
  #brokerProtocol: number | null = null;
  /** B5 — set once the refusal of a message began retiring an adopted older broker. */
  #oldHostRetiring = false;
  #adoptWhy: string | null = null;
  /** BUG-187 round 2 — when the engine's last level frame arrived, and when an adoption began. */
  #levelFrameAt = 0;
  #adoptStartedAt = 0;
  /** One journal line per session when the broker overrules the bridge's `no`. */
  #fuseKeptLogged = false;
  /** Set when a failed adoption is disposed: nothing it tears down was a death. */
  #suppressEndRecord = false;
  /** B6 — false while an adopted session may still receive redelivered prompts. */
  #approvalsComplete = true;
  /** cgroup oom_kill counter at session start — see container-manager memory. */
  #oomBaseline: number | null = null;
  #memTimer: ReturnType<typeof setInterval> | null = null;
  #memWarned = false;

  constructor(id: string, opts: StartOptions) {
    this.id = id;
    this.project = opts.project;
    this.cwd = opts.project.hostPath;
    this.#sinks.set(opts.sinkKey ?? opts.onEvent, opts.onEvent);
    this.#startedBy = opts.startedBy ?? 'user';
    this.#continuedFrom = opts.continuedFrom;
    this.#handoffMode = opts.handoffMode;
    this.#firstPromptHooks = opts.firstPromptHooks ?? null;
    // BUG-278 r15 — remember the resume's store dir so the send-time uuid
    // catch-up resolves the same file the resume seed read from.
    this.#resumeEncodedDir = opts.resumeEncodedDir ?? null;

    const refs = opts.instructions ?? opts.project.settings.instructions ?? [];
    // FEAT-039 gap #1: fold this project's docs/CONVENTIONS.md (if any) onto the
    // shared Working Agreement at the REAL launch site, not just the /compose
    // preview route — hostPath is the project's checkout, same value used for
    // `this.cwd` below, so a project with no CONVENTIONS.md gets byte-identical
    // output to before this line existed (see verify:local-conventions "WIRED").
    // FEAT-043 `routing: true` — launched sessions also get the condensed
    // provider-routing section (mirror docs/prompts/ROUTING.md; absent file
    // injects nothing).
    // FEAT-084: gate the response-format injection on the SAME
    // `responseDigest.enabled` flag the transcript renderer reads — a project
    // with the digest OFF is neither instructed nor parsed and wastes no tokens
    // (responseFormat:false → byte-identical to before this option existed). When
    // ON, the project's optional `guidance` nudge rides along under a
    // `## Project override` subhead inside the injected section.
    const digest = responseDigestOf(opts.project);
    this.composed = composeInstructions(refs, {
      hostPath: opts.project.hostPath,
      routing: true,
      // FEAT-172 — inject the gitignored per-operator overlay (capacity/env
      // facts the public ROUTING.md / WA deliberately omit) when present; a
      // clean checkout without it injects nothing.
      operatorLocal: true,
      responseFormat: digest.enabled ? { guidance: digest.guidance ?? null } : false,
    });
    const dispatchOn = toolSettingsOf(opts.project).openaiDispatch;
    const dispatchRoute = opts.project.isolation === 'container'
      ? dispatchBroker.DISPATCH_COMMAND
      : `node ${dispatchBroker.dispatchClientPath()}`;
    const dispatchNote = dispatchAvailabilityNote(dispatchOn, dispatchRoute, opts.dispatchUnavailableReason);
    this.composed = { ...this.composed, systemPrompt: appendToSystemPrompt(this.composed.systemPrompt, dispatchNote) };
    // FEAT-164 — what the user decided about agent git in THIS project (scoped: the scope
    // note verbatim; release: soft releases, never commit yourself). No grant → null →
    // the prompt is byte-identical to before.
    const gitPolicyNote = agentGitPolicyNote(normalizeGitWrite(opts.project.settings?.gitWrite ?? null), { orchardDir: projectRoot(), projectId: opts.project.id });
    if (gitPolicyNote) this.composed = { ...this.composed, systemPrompt: appendToSystemPrompt(this.composed.systemPrompt, gitPolicyNote) };
    /*
     * Gated on the SAME facts plannedMcpServers() gates the attach on
     * (tools.ts: `browserSettingsOf(project).enabled` AND the absence of a
     * `browserUnavailableReason`), so the note and the tools can never disagree:
     * a session that is told "enabled but UNAVAILABLE" has no
     * `mcp__stealth-browser__*` in its tool list either. Isolation-independent on
     * purpose: `direct` and `container` both reach the one host browser through
     * the adapter's own entry point (ARCH-007), so the advice is identical and a
     * session never has to work out which shape it is in.
     */
    const stealthOn = browserSettingsOf(opts.project).enabled;
    const browserNote = browserAvailabilityNote(stealthOn, opts.browserUnavailableReason);
    this.composed = { ...this.composed, systemPrompt: appendToSystemPrompt(this.composed.systemPrompt, browserNote) };
    /*
     * BUG-151 — gated on the SAME fact plannedMcpServers() attaches Playwright on
     * (tools.ts: `toolSettingsOf(project).playwright`), so the note and the tools
     * can never disagree. Emitted next to the stealth note on purpose: the two
     * together are what tell a session WHICH browser to use, and that choice was
     * the whole defect.
     */
    // FEAT-133 — the SAME fact plannedMcpServers() gates the Playwright attach on
    // (a missing host binary), read from the one helper so the note and the tool
    // list can never disagree: a session told "enabled but UNAVAILABLE" has no
    // `mcp__playwright__*` in its tool list either.
    const pwUnavailable = playwrightUnavailableReason(opts.project) ?? undefined;
    const pwNote = playwrightAvailabilityNote(toolSettingsOf(opts.project).playwright, {
      // Enabled-but-unavailable is NOT an alternative to offer. Telling a session
      // "use the stealth browser instead" when its tools were not attached sends
      // it looking for a toolset that is not there — the same guess-and-improvise
      // the availability notes exist to prevent.
      stealthEnabled: stealthOn && !opts.browserUnavailableReason,
      inContainer: opts.project.isolation === 'container',
      unavailableReason: pwUnavailable,
    });
    this.composed = { ...this.composed, systemPrompt: appendToSystemPrompt(this.composed.systemPrompt, pwNote) };
    /*
     * FEAT-157 — a container project's agent is told what its image may do, generated
     * from the tables the enforcing code reads (templates.ts `containerBuildSection`).
     * Static, so the cached system prefix stays byte-stable; the volatile half (which
     * base runs, a pending release) is a first-turn `[station]` briefing (#withBriefing).
     */
    if (opts.project.isolation === 'container') {
      const guide = containerBuildSection({ imageSource: imageSourceOf(opts.project), answerCmd: dispatchOn ? dispatchBroker.DISPATCH_COMMAND : null });
      this.composed = { ...this.composed, systemPrompt: appendToSystemPrompt(this.composed.systemPrompt, guide) };
      // FEAT-200 — when and how to ask the user for container access (env / loopback port). Container sessions only.
      this.composed = { ...this.composed, systemPrompt: appendToSystemPrompt(this.composed.systemPrompt, containerAccessSection()) };
    }
    for (const missing of this.composed.missingIds) {
      this.#emit({ t: 'error', message: `instruction template not found: ${missing}`, fatal: false, advisory: true });
    }

    /*
     * PER-SESSION OVERRIDES
     * ---------------------
     * `opts.overrides` has already been through the SAME validator the registry
     * PATCH uses (validate.ts). Here it is merged over the project's stored
     * settings to produce `this.effective`, which is the ONLY thing consulted
     * below. `opts.project.settings` is never mutated and nothing here writes to
     * the registry — the override lives exactly as long as this object.
     *
     * Container isolation: every overridable field survives the container hop.
     * model / effort / permissionMode / allowedTools / disallowedTools become
     * plain CLI flags in the argv the SDK builds, and that argv is forwarded
     * verbatim into `docker exec` (see the isolation-routing note below), so the
     * containerised CLI receives them identically to a host one. maxBudgetUsd is
     * never sent to the CLI at all — it is host-side accounting in #handle's
     * `result` branch. Hence `ignoredOverrides` is empty in practice.
     *
     * The settings a container genuinely could NOT honour per session — mounts,
     * container.{image,memoryMb,pidsLimit}, isolation — are rejected up front by
     * validateSessionOverrides() with an explicit error, because honouring them
     * would require recreating the container and would therefore leak into every
     * other session on that project. `ignoredOverrides` exists as the reporting
     * channel if a future field ever lands in the grey zone between the two.
     */
    const base = pickOverridable(opts.project.settings);
    const effective: Overridable = { ...base };
    const overridden: SessionOverridable[] = [];
    for (const field of SESSION_OVERRIDE_FIELDS) {
      // BUG-255 r4 — the account is NOT a per-launch override: it is decided below by
      // effectiveLaunchAccount alone (startSession refuses an overrides.claudeAccount).
      if (field === 'claudeAccount') continue;
      if (!opts.overrides || !(field in opts.overrides)) continue;
      const v = opts.overrides[field];
      if (JSON.stringify(v) === JSON.stringify(base[field])) continue; // same as default: not an override
      (effective as Record<string, unknown>)[field] = v;
      overridden.push(field);
    }
    /*
     * BUG-313 — SEED A RESUME FROM THE SERVER-OWNED RECORD. A resume RELAUNCHES
     * the CLI (`claude -p --resume`), so `effective.permissionMode`/`model`/`effort`
     * become CLI flags the relaunched process actually runs with — seeding them
     * from the per-session record is correct (NOT a painted lie, which is why the
     * ADOPT path reconciles through the control API instead; see #reconcileFromRecord).
     * This is what applies a DETACHED device's change on the session's next run. A
     * field explicitly carried in THIS launch's overrides wins (the user is choosing
     * again right now); a fork gets a NEW id and no inherited record; an adopt does
     * not relaunch so it is excluded here.
     */
    let permissionModeFromRecord = false;
    let permissionModeRecordWon = false;
    if (opts.resumeSessionId && !opts.fork && !opts.adopt) {
      const rec = getSessionSettings(opts.resumeSessionId);
      if (rec) {
        const overrides = opts.overrides as Record<string, unknown> | undefined;
        /*
         * BUG-313 — a BORN session's permissionMode has ONE owner: the record. Unlike
         * model/effort below, the record WINS even when this launch carries a
         * permissionMode override, because for a born session there is no legitimate
         * fresh-override path: the live toggle always routes through the user-gated
         * POST (which updates the record), and the ONLY way `overrides.permissionMode`
         * reaches a resume is a STALE pre-start arm still in THIS device's localStorage.
         * Honouring it let a skip the user turned OFF on another device relaunch in
         * bypass from the device that still held the old value (record said default) —
         * the exact reported symptom. So the record is authoritative; a conflicting
         * stale override is ignored (not an error — the owner simply wins).
         */
        if (rec.permissionMode !== undefined) {
          effective.permissionMode = rec.permissionMode as Overridable['permissionMode'];
          permissionModeFromRecord = true;
          permissionModeRecordWon = true;
          if (!overridden.includes('permissionMode')) overridden.push('permissionMode');
        }
        if (!(overrides && 'model' in overrides) && rec.model !== undefined) {
          (effective as { model: string | null }).model = rec.model ?? null;
          if (rec.model && !overridden.includes('model')) overridden.push('model');
        }
        if (!(overrides && 'effort' in overrides) && rec.effort !== undefined) {
          (effective as Record<string, unknown>).effort = rec.effort ?? null;
          if (rec.effort && !overridden.includes('effort')) overridden.push('effort');
        }
      }
    }
    /*
     * CONTAINER DEFAULT: bypassPermissions.
     *
     * A containerised session is already sandboxed (its own container, no host
     * fs, dropped caps), so approval prompts inside it are friction without
     * safety benefit. So when isolation is `container` and NOTHING explicitly
     * chose a permission mode, the effective mode defaults to bypassPermissions
     * instead of `default`.
     *
     * "Explicitly chose" means either a session override carried permissionMode
     * (even ='default' — that is how you deliberately keep prompts in a
     * container), OR the project settings already differ from `default`. Only the
     * ambiguous `default` is upgraded, and only for containers — `direct` and
     * `sandbox` keep prompting, because there skipping permissions lets the model
     * run anything on the host. It is a DEFAULT, not a lock: any override wins.
     *
     * Note the value is read from `opts.overrides` directly, not from
     * `overridden`: an override equal to the project default ('default') is not
     * counted as an override above, but it still counts as an explicit choice
     * here and must suppress the upgrade.
     */
    // Provenance keys on EXPLICIT PRESENCE in the override, not on value
    // difference: `overridden` above drops an override equal to the project
    // default ('default'), but choosing 'default' is still a deliberate session
    // choice that must (a) label as session-override and (b) suppress the
    // container upgrade. A non-default PROJECT setting is respected too, because
    // then `effective.permissionMode` is already not 'default' and the upgrade
    // condition below is false — source stays 'project'.
    // BUG-313 — when the record WON (born-session resume), a stale client override is
    // not honoured, so it must not label the posture 'session-override' nor suppress the
    // container default; provenance is 'session-record'.
    const permissionModeOverridden = !permissionModeRecordWon && opts.overrides != null && 'permissionMode' in opts.overrides;
    let permissionModeSource: 'session-override' | 'container-default' | 'project' | 'session-record' =
      permissionModeOverridden ? 'session-override' : permissionModeFromRecord ? 'session-record' : 'project';
    if (opts.project.isolation === 'container' && !permissionModeOverridden && !permissionModeFromRecord && effective.permissionMode === 'default') {
      effective.permissionMode = 'bypassPermissions';
      permissionModeSource = 'container-default';
    }
    this.permissionModeSource = permissionModeSource;

    /*
     * BUG-255 r4 — THE LAUNCH ACCOUNT, decided by the one authority (launch-account.ts
     * `effectiveLaunchAccount`) and nowhere else: a container project → the project
     * account (its credential bind); else the session's binding (a resume, or a fork's
     * PARENT); else a brand-new session's initial pick; else the project account. The
     * same function computes the indicator's declared `next`, so the account shown and
     * the account launched cannot diverge. For a container launch the project is the
     * snapshot ADMISSION bound the credentials from (`launchProject`), not the possibly
     * older `opts.project`. Every spawn (ws start new/resume/fork, the outbox pump's
     * new + resume routes, Send anyway, boot re-pump) flows through this constructor.
     */
    const accountSubject: LaunchAccountSubject = opts.adopt
      ? { sessionId: opts.adopt.st.sdkSessionId ?? opts.adopt.st.resumeHint ?? null }
      : opts.resumeSessionId
        ? { sessionId: opts.resumeSessionId }
        : { sessionId: null, ...(opts.initialBinding ? { initialBinding: opts.initialBinding } : {}) };
    effective.claudeAccount = effectiveLaunchAccount(accountSubject, opts.launchProject ?? opts.project);
    if (effective.claudeAccount !== (base.claudeAccount ?? null) && !overridden.includes('claudeAccount')) overridden.push('claudeAccount');
    /*
     * The binding a NEW session id inherits at `system:init`: a new session's initial
     * pick, or a fork PARENT's binding (captured now, never re-read at init — a parent
     * rebound meanwhile does not move a child that launched on the old one). A resume
     * keeps its own id and binding; a container project records none (its account is
     * the project's). See #persistLaunchBinding.
     */
    if (!opts.adopt && (opts.launchProject ?? opts.project).isolation !== 'container') {
      if (!opts.resumeSessionId && opts.initialBinding) this.#launchBinding = { account: opts.initialBinding.account };
      else if (opts.resumeSessionId && opts.fork) {
        const parent = getSessionAccount(opts.resumeSessionId);
        if (parent !== undefined) this.#launchBinding = { account: parent.account };
      }
    }

    this.effective = effective;
    this.launchAccountKnown = !opts.adopt;
    this.overriddenFields = overridden;
    this.ignoredOverrides = [];

    /*
     * BUG-313 — capture the explicit permissionMode/model/effort of a FRESH launch
     * (NOT a resume: a resume already has — or was just seeded from — its record, and
     * committing here would clobber a newer value; NOT an adopt: it attaches to a
     * session that already owns its record). Committed at `system:init` once the id
     * exists (#persistBirthSettings). The values come straight off the effective set
     * the launch computed, so an arm-before-start posture is durable even if the user
     * detaches without ever touching the live toggle.
     */
    this.#launchedAsAdopt = !!opts.adopt;
    if (!opts.resumeSessionId && !opts.adopt && opts.birthRecordAllowed === true) {
      const ov = opts.overrides as Record<string, unknown> | undefined;
      // BUG-313 as shipped commits ONLY permissionMode to the record (model/effort are out of
      // scope — see BUG-314), so an arm-before-start skip posture is durable across devices.
      const birth: { permissionMode?: string } = {};
      if (ov && 'permissionMode' in ov && typeof effective.permissionMode === 'string') birth.permissionMode = effective.permissionMode;
      else if (permissionModeSource === 'container-default') birth.permissionMode = effective.permissionMode; // a container's bypass default is a real chosen posture to persist
      if (Object.keys(birth).length) this.#birthSettings = birth;
    }

    const s = effective;

    /*
     * FEAT-037 P3 — THE PROVIDER PICKS THE ENGINE. This is the one seam where
     * the resolved provider (project setting ∘ per-launch override) selects
     * which AgentRuntime runs the session. Constructed HERE, before the
     * isolation routing below, because that routing reads the runtime's
     * honest `capabilities` (survival gating) — construction is side-effect
     * free until start().
     *
     * 'openai' fails FAST when Codex is not usable: starting the runtime
     * anyway would surface a bare ENOENT later; refusing here carries the
     * detection verdict + the "what do I do" hint (docs/PROVIDERS.md), and
     * the session never starts, so busy can never hang. The
     * CLAUDE_STATION_CODEX_BIN env override (the verification seam that
     * points the runtime at the scripted fake app-server) skips detection —
     * the operator explicitly named the binary.
     */
    let provider = s.provider ?? 'anthropic';
    /*
     * FEAT-037 P2b — ON RESUME, THE TRANSCRIPT PICKS THE ENGINE. A session id
     * is meaningful only to the engine that minted it: a Codex thread id can
     * only continue via thread/resume, a Claude session file only via the
     * Claude CLI. So when resuming, the store the transcript actually lives in
     * overrides the configured provider — an Orchard-owned transcript names
     * its engine (its provider directory), anything else vetted resumable is
     * the Claude store. Announced, never silent, when it differs.
     *
     * BUG-196 round 5 — the ENGINE IS SETTLED FIRST, the model second. This block
     * used to run AFTER the model had already been resolved against the
     * CONFIGURED provider, so under a project whose default is the other engine a
     * user's legitimate model pick (gpt-5-codex on an OpenAI-pinned session under
     * a Claude-default project, or the Claude mirror) was dropped to null before
     * the transcript flipped the engine — the project default silently decided an
     * existing session's model. Now nothing reads the model until `provider` is
     * final. (regressed-from: BUG-188 round 2, which added the pre-flip resolve.)
     */
    if (opts.resumeSessionId) {
      const rid = opts.resumeSessionId; // the ORIGINAL id the user clicked (fork staging never applies to Orchard-owned transcripts — see startSession's refusal)
      // BUG-196 round 3 — the SAME candidate list the start-frame door check uses.
      const dirCandidates = resumeDirCandidates(opts.project, opts.resumeEncodedDir);
      /*
       * BUG-278 r14 — SEED the send-identity uniqueness guard from the transcript
       * this resume continues. A fresh AgentSession starts `#sentUuids` empty, so
       * before this seed a resumed/replayed client uuid already present in the
       * transcript (run e132b141: the same uuid resent on a resume `start` frame)
       * was adopted verbatim and WRITTEN A SECOND TIME — two transcript entries
       * with one identity, which the identity-keyed reconcile cannot tell apart.
       * Seeding from the transcript ITSELF (ARCH-010 — it owns which ids are
       * taken) makes `#resolveSendUuid` reject the duplicate and mint a fresh id,
       * echoed on the ack so the client rebinds. Covers a fork too: resumeSessionId
       * is the PARENT, whose ids the fork's replayed history will also carry.
       */
      for (const u of collectTranscriptUuids(dirCandidates, rid)) this.#sentUuids.add(u);
      // BUG-196 — the transcript is the SINGLE owner of the resume engine
      // (resumeProviderOf, ARCH-010); the UI's per-session provider indicator
      // reads the SAME resolver via the transcript route, so no surface can imply
      // a switch this resume won't honor. Not Orchard-owned → startSession's
      // explainUnresumable already vetted it against the CLAUDE store, so the
      // engine defaults to Claude, which resumeProviderOf returns.
      const wanted = resumeProviderOf(dirCandidates, rid);
      if ((wanted === 'openai' || wanted === 'anthropic') && wanted !== provider) {
        this.#emit({
          t: 'status',
          status: `resuming a ${wanted === 'openai' ? 'Codex' : 'Claude'} session — engine follows the transcript, overriding the configured provider (${provider})`,
        });
        provider = wanted;
        (this.effective as Record<string, unknown>).provider = wanted; // effectiveConfig() must keep telling the truth
      }
    }
    /*
     * BUG-188 round 2 — a SESSION OVERRIDE model must go through the same owner
     * that guards the project/global model (resolveModelForProvider, ARCH-010).
     * The override merge above wrote `opts.overrides.model` straight onto
     * `effective.model`, bypassing that coupling; a stale `claude-*` override the
     * UI cached for an openai session (from the pre-fix leak) would then reach the
     * CodexRuntime and 400 at every turn. Re-resolving drops an override that
     * belongs to a different engine and is idempotent for a compatible one.
     *
     * BUG-196 round 5 — resolved ONCE, against the FINAL engine (after the P2b
     * flip above), from the right source: the user's explicit session pick when
     * there is one, else the PROJECT's own model re-resolved for the engine the
     * session really runs on (a Claude default only an anthropic session inherits
     * becomes null on a Codex thread; a Codex project's null becomes the machine
     * Claude default on a Claude thread). An explicit pick the final engine cannot
     * run is NOT dropped silently: it is announced as a status and reported in
     * `ignoredOverrides`, and `model` stops being listed as overridden.
     */
    /*
     * BUG-196 round 6 — "did the user pick a model" is read from the PICK ITSELF
     * (presence in opts.overrides), never from `overridden`. The merge above drops
     * an override equal to `base.model` — but `base` was resolved against the
     * CONFIGURED provider, before the engine was final, so a pick that equals the
     * project default (claude-opus-4-1 under a Claude-default project whose model is
     * claude-opus-4-1) vanished before this block could judge it against the REAL
     * engine, and an OpenAI-pinned resume dropped it with no word. Every explicit
     * pick is judged here, once, against the final engine, whatever it equals.
     * The judge is modelProviderOf (global-settings), the ONE model→engine
     * classifier; the client no longer carries a copy (it reads the verdict back
     * from `ignoredOverrides`).
     */
    {
      const picked = opts.overrides != null && 'model' in opts.overrides ? (opts.overrides.model ?? null) : null;
      const explicit = typeof picked === 'string' && picked ? picked : null;
      // An ignored pick is treated exactly as NO pick: the project's own model when
      // it belongs to this engine, else the engine's default (the matrix caught the
      // first draft falling straight to the engine default, where the client-side
      // drop it replaced had let the project default apply).
      const fallback = resolveModelForProvider(opts.project.settings.model ?? null, provider);
      const pickedOk = explicit != null ? resolveModelForProvider(explicit, provider) : null;
      const resolved = explicit != null && pickedOk === explicit ? explicit : fallback;
      (this.effective as { model: string | null }).model = resolved;
      const runs = provider === 'openai' ? 'OpenAI Codex' : 'Claude';
      if (explicit != null && resolved !== explicit) {
        const reason = `not a ${runs} model — this session runs on ${runs}, so ${resolved != null ? `the project default (${resolved})` : 'the engine\'s default model'} is used instead`;
        this.#emit({ t: 'status', status: `ignored your model pick (${explicit}): ${reason}` });
        this.ignoredOverrides.push({ field: 'model', value: explicit, reason });
        const i = overridden.indexOf('model');
        if (i >= 0) overridden.splice(i, 1);
      } else if (explicit != null && modelProviderOf(explicit) == null) {
        // An id no catalog and no known prefix/alias places: it is passed through
        // (never over-drop a model we cannot place — a brand-new id is legitimate),
        // but SAID, so a pick the engine then refuses was never a silent guess.
        this.#emit({ t: 'status', status: `model pick (${explicit}) is not a recognised ${runs} model — passing it to the engine as-is; the engine will refuse it if it cannot run it` });
      }
    }
    // BUG-196 — the bridge OWNS the engine this session dispatches on; declare the
    // FINAL resolved provider once on this.effective (project ∘ override ∘ any resume
    // flip above). session-init reads it back so the client learns the locked engine
    // the moment a new session becomes real, and it equals what resumeProviderOf
    // returns on the next reopen (ARCH-010 — one owner, read everywhere).
    (this.effective as Record<string, unknown>).provider = provider;
    if (provider === 'openai') {
      if (!process.env.CLAUDE_STATION_CODEX_BIN) {
        const det = detectCodex();
        if (det.status !== 'connected') {
          const msg = `cannot start an OpenAI Codex session: ${det.label}${det.hint ? ` — ${det.hint}` : ''}`;
          this.#emit({ t: 'error', message: msg, fatal: true });
          throw new Error(msg);
        }
      }
      this.#runtime = new CodexRuntime();
      /*
       * FEAT-096 — the orchestrator tool profile is a `ClaudeRuntime` PreToolUse
       * callback keyed on `agent_id`; the Codex protocol has no equivalent read
       * gate (its approval channel only sees command execution and file changes,
       * never file reads — codex-runtime.ts EXEC/PATCH_APPROVAL_METHODS), so a
       * profile-enabled project silently gets NO enforcement on this provider.
       * Enforcing it here would be a half-build (reads can't be refused), so the
       * gap is not closed — it is made VISIBLE instead, the way a silent
       * security-shaped setting that quietly does nothing is the worse failure.
       * Same class of gap as FEAT-108's git-write block, which is likewise
       * ClaudeRuntime-only.
       */
      if (orchestratorProfileOf(opts.project).enabled) {
        this.#emit({
          t: 'status',
          status:
            'orchestrator profile NOT enforced: this is an OpenAI Codex session, and the ' +
            'tool profile is a Claude-runtime mechanism. Inline reads/searches are not blocked ' +
            'here — dispatch discipline is advisory on this provider (FEAT-096).',
        });
      }
    } else {
      this.#runtime = new ClaudeRuntime();
    }

    /*
     * The isolation branch below fills these when it needs to override how/where
     * the runtime spawns its process (container `docker exec`, or the FEAT-015
     * survival broker's own systemd scope). They travel to the runtime via
     * RuntimeStartConfig; the `allowDangerouslySkipPermissions` arming and the
     * `includePartialMessages` default are Claude idioms and now live inside
     * ClaudeRuntime.
     */
    let pathToExecutable: string | undefined;
    let spawnProcess: RuntimeSpawnFn | undefined;

    /*
     * ISOLATION ROUTING
     * -----------------
     * The Agent SDK does not run the model in-process: `query()` spawns the
     * `claude` CLI and talks stream-json over its stdio. That is exactly the
     * seam we need, and the SDK exposes it as `spawnClaudeCodeProcess` —
     * documented for "VMs, containers, or remote environments". We hand it a
     * `docker exec -i` child instead of a local one; the SDK cannot tell the
     * difference because a ChildProcess already satisfies its SpawnedProcess
     * interface. Nothing is emulated and nothing runs on the host.
     *
     * `pathToClaudeCodeExecutable` is set to the CONTAINER's binary path on
     * purpose. The SDK only prepends a JS runtime when that path ends in
     * .js/.mjs/.ts/etc; giving it an extension-less path makes it emit
     * `command = <that path>` with args that are purely CLI flags, so the argv
     * we forward into the container has no host paths baked into it.
     *
     * The caller (`startSession`) has already awaited `ensureContainer`, so a
     * container that cannot start throws BEFORE we get here. There is
     * deliberately no host fallback.
     */
    /*
     * FAIL-CLOSED. This switch is exhaustive on purpose and its default THROWS.
     * A prior version used `if (isolation === 'container') … else if (=== 'sandbox')`,
     * so any other string — including `"Container"` with a capital C — fell
     * through to plain host execution while the UI was still told the session was
     * isolated. Silently running on the host is the worst possible failure here,
     * so an unrecognised value is a hard error.
     */
    const iso: string = opts.project.isolation;
    if (iso === 'container') {
      const project = opts.project;
      // FEAT-037 P3: the CONTAINER's engine binary. The claude path is the
      // image-managed install; codex is resolved from the container's PATH —
      // honestly ENOENT (with the PROVIDERS.md hint baked into the runtime's
      // spawn-error message) until an image ships it.
      pathToExecutable = provider === 'openai' ? 'codex' : CONTAINER_CLAUDE_BIN;
      // ARCH-022: the tag admission leased (a fresh one only for a caller that bypassed startSession, whose exec the authority then refuses).
      this.#execId = opts.execTag ?? `${id}-${Math.random().toString(36).slice(2, 10)}`.replace(/[^A-Za-z0-9_-]/g, '-');
      spawnProcess = (o) =>
        execInContainer(project, { command: o.command, args: o.args, env: o.env, execId: this.#execId! });
      // Reported before system:init arrives, so the UI never briefly shows the
      // host path for a containerised session.
      this.cwd = containerWorkdir(project);
      this.#containerStoreDir = containerStoreDirName(project);
      this.containerName = containerName(project.id);
      /*
       * OOM honesty. The container is already running (startSession awaited
       * ensureContainer before constructing this object), so the cgroup kill
       * counter read HERE is this session's baseline — historic kills from
       * earlier sessions in the same container must not be pinned on this one.
       * The quiet poll warns near the limit; the death paths in #run consult
       * oomExplanation() so a 137 is named for what it was.
       */
      try { this.#oomBaseline = memoryStatus(project).oomKills; } catch { this.#oomBaseline = null; }
      this.#memTimer = setInterval(() => this.#checkMemory(), 15_000);
      this.#memTimer.unref?.();
    } else if (iso === 'sandbox') {
      throw new Error('isolation "sandbox" (bubblewrap) is modelled but not implemented yet');
    } else if (iso === 'direct' && opts.adopt) {
      /*
       * BUG-187 B1 — ADOPTION. The CLI already runs behind a surviving broker;
       * the attach facade is handed to the SDK as its "spawn", so the SDK's first
       * `initialize` re-attaches a responder to that running CLI. Nothing is
       * spawned, and this session's reap stays a no-op until the adoption is
       * confirmed (a losing adopter must never end another server's broker).
       */
      this.#survivalConfigured = true;
      this.#survivalHandle = opts.adopt.handle;
      const adoptProc = opts.adopt.proc;
      spawnProcess = () => adoptProc as never;
    } else if (iso === 'direct') {
      /*
       * RESTART SURVIVAL (FEAT-015). By default the SDK spawns the `direct` CLI
       * as a plain child in the server's systemd cgroup, so a KillMode=
       * control-group restart reaps it (and every in-process sub-agent) with the
       * server. When survival is enabled we hand the SDK a `spawnClaudeCodeProcess`
       * override — the SAME seam the container path uses — that launches the CLI
       * under a broker in its own transient systemd scope (separate cgroup), and
       * relays the SDK's stream-json over a unix socket the broker owns. The CLI
       * then survives a server restart; the in-flight turn drains to completion.
       * When survival is off (kill-switch, or systemd-run unavailable) this is a
       * no-op and the SDK's default in-cgroup spawn runs exactly as before.
       */
      /*
       * FEAT-037 P3, capabilities-gated: survival's whole value is the
       * re-adopt/resume path, which is built on the persisted `.jsonl`
       * transcript store (`capabilities.persistedTranscript`).
       *
       * P2b REVISITED AND DELIBERATELY LEFT GATED: Orchard-owned capture
       * (this.#recorder) does give such an engine readable history + resume,
       * but the recorder lives in THIS server process. A CLI surviving a
       * server restart would keep producing turns with nobody recording them
       * — the transcript would silently omit exactly the work survival
       * protected, and re-adopt would render a hole where that turn was. The
       * Claude CLI has no such hole because it writes its own store
       * regardless of us. So survival stays armed only for engines whose
       * transcript persists independently of this process.
       */
      if (survivalEnabled() && this.#runtime.capabilities.persistedTranscript) {
        this.#survivalConfigured = true;
        spawnProcess = (o) => {
          const { proc, handle } = spawnSurvivable(
            { command: o.command, args: o.args, cwd: o.cwd, env: o.env },
            {
              stationSessionId: id, resumeHint: opts.resumeSessionId ?? null, projectId: opts.project.id,
              // FEAT-199 (r12 refuted by anthropic d542dc75): deprioritise the
              // CPU weight ONLY for an agent/lane-started session. A user's own
              // dashboard session (#startedBy === 'user') keeps normal weight.
              lowPriority: this.#startedBy === 'agent',
            },
          );
          this.#survivalHandle = handle;
          return proc as never;
        };
      } else if (provider !== 'openai' && agentSliceName() && sliceSystemdRunAvailable()) {
        /*
         * FEAT-217 r8 — survival OFF (CLAUDE_STATION_SURVIVE=0, the operator
         * kill-switch) used to fall through to the SDK's own in-cgroup spawn,
         * so a direct Claude CLI ran as a plain server child OUTSIDE the
         * memory-capped agents.slice (IV mx1fjj4o). Memory containment is
         * orthogonal to restart-survival: hand the SDK the same seam with a
         * scope-only wrapper from the shared chokepoint. `--scope` execs the
         * CLI in place, so pid/stdio/env are the CLI's. Codex wraps itself
         * (codex-runtime). Slice opt-out or no systemd-run: SDK default, as
         * before. stderr is drained (bounded) so a chatty CLI never blocks on
         * a full pipe — the SDK reads it only on its own spawn path.
         */
        spawnProcess = (o) => {
          const plan = agentSpawnArgs(o.command, o.args, { collect: true });
          const signal = (o as { signal?: AbortSignal }).signal;
          const child = nodeSpawn(plan.command, plan.args, { cwd: o.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'], signal, windowsHide: true });
          child.stderr?.on('data', () => {});
          child.on('error', () => {}); // the SDK attaches its own error listener; never crash the server on an unhandled one
          return child as never;
        };
      }
    } else {
      throw new Error(
        `unknown isolation ${JSON.stringify(iso)} on project ${opts.project.id} — refusing to start. ` +
          `Valid values are "direct", "container", "sandbox". Never falling back to host execution.`,
      );
    }
    // A cross-OS fork resumes the STAGED copy id, not the original — see fork.ts.
    this.#forkPlan = opts.forkPlan ?? null;
    this.#forkFrom = opts.fork && opts.resumeSessionId ? opts.resumeSessionId : null;
    this.resumeOf = !opts.fork && opts.resumeSessionId ? opts.resumeSessionId : null;
    this.#stagedFile = this.#forkPlan?.stagedFile ?? null;

    /*
     * ATTACHABLE MCP TOOLS (FEAT-025). `plannedMcpServers` is the single seam
     * that decides the whole `mcpServers` map from this project's per-tool
     * toggles — stealth browser (gated on browser.enabled; startSession has
     * already brought its daemon up on the host and thrown if it could not),
     * Serena (default-on) and Playwright (opt-in). See src/server/tools.ts.
     *
     * `strictMcpConfig` is set whenever the station attaches at least one
     * server: it stops the CLI from ALSO loading whatever MCP servers happen to
     * be in the repo's `.mcp.json` or the user's global ~/.claude settings, so a
     * session's tool surface is exactly what Claude Station handed it.
     */
    const plan = plannedMcpServers(opts.project, { browserUnavailableReason: opts.browserUnavailableReason });
    let mcpServers: Record<string, unknown> | undefined =
      Object.keys(plan.servers).length ? (plan.servers as Record<string, unknown>) : undefined;
    let strictMcpConfig = plan.strict;
    /*
     * FEAT-037 P3, capabilities-gated: an engine that cannot take a
     * per-session MCP config (Codex today — see runtime.ts `mcpConfig`) must
     * not be handed one it would silently ignore. Dropped LOUDLY: the status
     * line names exactly which tools this session does not get.
     */
    if (mcpServers && !this.#runtime.capabilities.mcpConfig) {
      this.#emit({
        t: 'status',
        status: `MCP tools not attached (${Object.keys(plan.servers).join(', ')}) — this engine cannot take a per-session MCP config yet; see docs/PROVIDERS.md`,
      });
      mcpServers = undefined;
      strictMcpConfig = false;
    }
    if (mcpServers && plan.servers[MCP_SERVER_NAME]) this.browserAttached = true;
    // FEAT-132 — the MCP set this session was actually handed (after the
    // capabilities gate above may have dropped it), for the config record.
    this.#configMcpServers = mcpServers ? Object.keys(mcpServers) : [];

    /*
     * BOOT AWARE (FEAT-021). For a board-having project, a compact, capped live
     * "Project state" snapshot boots the session already aware of where the
     * project is (needs-you items, in-flight work, a one-line focus) instead of
     * re-syncing by hand. A project with no docs/bugs/ yields null and injects
     * nothing (opt-in). Refreshed on every launch/resume.
     *
     * FEAT-113 — this snapshot rides the FIRST TURN (a user-side preamble,
     * folded into `firstPrompt` below), NOT the system prompt. It is the only
     * per-resume-VOLATILE thing the launch assembled: the board changes every
     * time a ticket is filed or a status flips, so injecting it into the system
     * block rewrote the whole cached system prefix on every resume — the
     * provider attributes it as `cache_miss_reason: system_changed`, measured at
     * ~$318/month of full-prefix cache rebuilds on the real orchestrator session
     * (see FEAT-113 analysis + docs/analysis/COST-METHOD.md). Anthropic's prompt
     * cache keys the entire system block as one prefix segment, so a volatile
     * tail still busts the whole segment; the fix is to move it OUT of the system
     * prompt, not merely to the end of it. The session loses nothing — it still
     * gets the same snapshot at launch, and can re-read the live board on demand
     * (it has the board tool + the INDEX.md the snapshot names). The system
     * prompt (WA + local conventions + routing + response-format, all
     * repo-file-backed) is now byte-stable across a session's resumes unless a
     * doc genuinely changed, so the cached prefix survives.
     */
    let sp = this.composed.systemPrompt;
    sp = appendToSystemPrompt(sp, opts.extraAppend);
    // BUG-187 B1: an adopted session injects no board preamble (it sends no first turn).
    let boardSnapshot: BoardSnapshot | null = null;
    if (!opts.adopt) { try { boardSnapshot = boardStateSnapshot(opts.project.hostPath); } catch { boardSnapshot = null; } }
    this.#configBoardSnapshot = boardSnapshot?.text ?? null; // FEAT-132 — for the config record

    // BUG-257 r3: NO seen-set seeding here. r2 seeded the snapshot's keys at launch,
    // which on an ADOPT launch (snapshot null) marked answers seen that no prompt
    // ever carried. The snapshot's own answeredKeys are marked by the first turn's
    // delivered() below, once that turn is actually handed to the runtime.

    /*
     * FEAT-057 — "while you were away". A session being RESUMED may have had
     * agents (or its own turn) die since it last ran; the orchestrator cannot
     * be told by a notification it was never awake to consume. The server
     * knows, because it recorded the deaths at the moment they happened, so it
     * states them at the start of the next turn. Bounded, factual, and emitted
     * at most once per death; a healthy session gets NOTHING — see
     * `outcomes.takeBriefing`.
     */
    // FEAT-113 — the boot snapshot (assembled above, now kept OUT of the system
    // prompt) leads the first turn as an orientation preamble, ahead of the
    // user's prompt and any "while you were away" briefing. Injected once per
    // launch/resume, exactly as before — only its LOCATION moved (system → first
    // user turn), so the cached system prefix stays byte-stable across resumes.
    // BUG-168 — the board snapshot is injected context, so it is passed as
    // `extraPrefix` (part of the peelable prefix) and the user's own words stay
    // as the terminated remainder, rather than pre-merging the two into one blob
    // that a transcript re-read could not tell apart.
    // BUG-187 B1: no briefing on adoption — takeBriefing MARKS records as told,
    // and an adoption tells the model nothing (it sends no turn at all).
    const firstBrief = opts.adopt ? null : this.#withBriefing(opts.firstPrompt ?? '', opts.resumeSessionId ?? null, boardSnapshot);
    const firstPrompt = firstBrief ? firstBrief.text : '';
    // FEAT-177: build the first turn's attachment content blocks (throws loudly if this engine
    // cannot take an image — the start fails rather than silently dropping the attachment).
    const firstContent = opts.adopt ? null : this.#attachmentContent(firstPrompt, opts.firstAttachments);
    // BUG-278 — the first turn's server-owned identity (validated client uuid, or
    // minted). An adoption sends no turn, so it needs none.
    const firstUuid = opts.adopt ? undefined : this.#resolveSendUuid(opts.firstUuid);
    this.firstUuid = firstUuid ?? null;
    this.#firstFrom = opts.adopt ? null : (opts.firstFrom ?? null); // FEAT-197 r3
    // FEAT-218 — only a resume/fork a client sent: a NEW session's first prompt may be a handoff seed (never ledgered).
    this.#ledgerFirst = !opts.adopt && opts.firstFrom && opts.resumeSessionId && !opts.continuedFrom && typeof opts.firstPrompt === 'string' && opts.firstPrompt.trim() ? opts.firstPrompt : null;
    this.#forkTagsPending = !opts.adopt && !!this.#forkFrom;

    /*
     * FEAT-037 P2b — arm Orchard-owned transcript capture for engines with no
     * station-readable store of their own. AFTER the isolation routing so
     * `this.cwd` is final (the encoded dir must match where the session lists
     * look: hostPath for direct, containerWorkdir for container). On a plain
     * resume the file is known up-front — the SAME thread id means the SAME
     * file, and capture simply appends where it left off; a fresh session's
     * file is named by `system:init`. A fork gets a NEW thread id from init
     * and therefore a new file (startSession refuses Orchard forks today).
     */
    if (!this.#runtime.capabilities.persistedTranscript) {
      this.#recorder = new TranscriptRecorder({
        provider,
        cwd: this.cwd,
        encodedDir: this.storeEncodedDir,
        onError: (message) => this.#emit({ t: 'error', message, fatal: false, advisory: true }),
        // BUG-278 r14 — keep the send-uuid guard current as the transcript grows:
        // every appended entry (user prompt AND assistant reply) marks its uuid
        // taken, so a later send can never collide with one already written.
        onEntry: (uuid) => { this.#sentUuids.add(uuid); },
      });
      if (s.model) this.#recorder.setModel(s.model);
      if (opts.resumeSessionId && !opts.fork) this.#recorder.adoptSessionId(opts.resumeSessionId);
      this.#recorder.recordUserPrompt(firstPrompt, opts.firstAttachments, firstUuid);
      // FEAT-126 r24 — the opening typed send. sdkSessionId is usually not known
      // yet (system:init fills it); the record is reachable by station id now and
      // its sdk id is stamped on the next re-observe / recovered by the one-time
      // backfill after a restart. A missing firstUuid is a no-op (backfill covers it).
      if (firstUuid) { try { requests.recordSend(this.id, this.sdkSessionId, firstUuid, firstPrompt); } catch { /* never block a start */ } }
    }

    // Reported BEFORE the runtime spawns, so the UI knows what applied even if
    // the very first turn fails.
    this.#emit({ t: 'effective-config', ...this.effectiveConfig() });

    if (opts.adopt) {
      /*
       * BUG-187 B1 — seed from the broker's DECLARATIONS (read, not re-derived):
       * busy from its turn tracker, lanes from its level. No user turn is
       * opened, so `#turnUserInitiated` stays false (BUG-159's silence gate
       * applies to whatever the CLI is doing on its own).
       */
      const st = opts.adopt.st;
      this.#adoptState = 'pending';
      this.#adoptStartedAt = Date.now();
      this.#approvalsComplete = false;
      this.sdkSessionId = st.sdkSessionId ?? st.resumeHint ?? null;
      /*
       * BUG-159 round 8 — the turn owner. A broker that declares (`turnDeclarations`)
       * stays the owner: it re-sends its current answer the moment this client
       * attaches, and every decision after. An OLDER broker never declares, so
       * this bridge hosts the owner for it, seeded from that broker's record
       * (a bounded migration path: it ends with the last such broker).
       */
      this.#turnOwner = (st as { turnDeclarations?: number }).turnDeclarations === 1 ? 'broker' : 'local';
      // BUG-159 r11: that CLI is a real Claude CLI ALREADY running (turns this owner
      // never saw can still stream after a write) and it names every uuid input —
      // so the owner is told it correlates: no progress inference, ever.
      if (this.#turnOwner === 'local') this.#localTracker({ midTurn: st.midTurn === true, since: st.midTurnSince ?? null }, LEGACY_BROKER_TRACKER_OPTS);
      this.#turnOpen = st.midTurn === true;
      this.#recomputeBusy();
      const since = st.midTurnSince ? Date.parse(st.midTurnSince) : NaN;
      this.turnStartedAt = this.busy ? (Number.isFinite(since) ? since : Date.now()) : null;
      this.#turnUserInitiated = false;
      this.lastFrameAt = Date.now();
      for (const t of st.backgroundTasks ?? []) {
        if (t && typeof t.id === 'string' && t.id) {
          this.#levelRaw.set(t.id, t.type === 'local_bash' ? 'tool' : 'agent');
          // FEAT-154 (round 6) — the broker's declared start, so the strip row has an honest age.
          const since = typeof t.since === 'string' ? Date.parse(t.since) : NaN;
          this.#levelMeta.set(t.id, { description: '', since: Number.isFinite(since) ? since : null });
        }
      }
      for (const id of st.startedTasks ?? []) if (typeof id === 'string' && id && !this.#levelRaw.has(id)) this.#levelRaw.set(id, 'agent');
      this.#rebuildBackgroundLevel();
      this.detached = true; // nobody is watching yet; the detached-close fuse governs it
      this.#sinks.clear(); // FEAT-197 — the adopt-time sink is a no-op placeholder, not a client
    } else {
      // BUG-159 round 8 — a survival session's broker owns the turn; otherwise this bridge does.
      this.#turnOwner = this.#survivalConfigured ? 'broker' : 'local';
      this.turnStartedAt = Date.now(); // BUG-033: the ONE honest turn clock
      this.#noteOwnInput(firstUuid ?? null); // the first prompt is an input this bridge hands the CLI
      if (firstUuid) this.#lastUserMsgUuid = firstUuid; // FEAT-126 r10 — positional source anchor
      if (firstUuid) this.#reservedUnsent.delete(firstUuid); // BUG-302 — handed over
      this.#turnUserInitiated = true;  // BUG-159: the first prompt is a user-awaited turn
      this.lastFrameAt = Date.now();   // BUG-033: the frameless window starts now
    }
    /*
     * FEAT-191 phase 4 — PER-TICKET GIT FLOW, decided at dispatch. In a branch-mode project a
     * claude + direct lane on a SINGLE declared ticket runs branch flow (its own ticket worktree,
     * commits on refs/heads/ticket/<ID>, lands as one squash); a Codex or container lane runs legacy
     * flow. The flow is recorded on the ticket at its first lane, and a lane whose flow ≠ the ticket's
     * ALREADY-recorded flow is REFUSED here (no silent mixing — the user abandons/lands to switch).
     * The whole block is a no-op unless branch mode is ON for the project (flowDecision → engaged:
     * false and prepareBranchLane → null), so a non-branch-mode launch is byte-identical to today.
     * Any unexpected throw falls back to legacy (no binding) rather than crashing a normal launch;
     * only a genuine refusal (message prefixed `dispatch refused:`) aborts the start.
     */
    let branchBinding: BranchBinding | undefined;
    let branchCwd: string | undefined;
    try {
      // Branch flow applies ONLY to exactly ONE declared ticket (0 or >1 → legacy, no engage).
      const decl = parseDispatchDeclaration(opts.firstPrompt ?? '');
      const tickets = Array.isArray(decl.tickets) ? decl.tickets : [];
      const flowTicket = tickets.length === 1 ? String(tickets[0]) : null;
      if (flowTicket) {
        // branchMode.providers is ["claude"]; start() resolves provider as 'anthropic' | 'openai'.
        const flowProvider = provider === 'anthropic' ? 'claude' : provider;
        const flowIsolation = opts.project.isolation;
        const hostPath = opts.project.hostPath;
        const boardDir = path.join(hostPath, 'docs', 'bugs');
        const policy = normalizeGitWrite(opts.project.settings?.gitWrite ?? null);
        const decision = flowDecision({ boardDir, id: flowTicket, policy, provider: flowProvider, isolation: flowIsolation });
        if ('refused' in decision) {
          // FEAT-191 — best-effort guard-metric: a lane refused at dispatch for a flow mismatch
          // (a codex/container lane on a branch ticket, or a claude-direct lane on a legacy ticket).
          // Emitted before the throw; never affects the refusal.
          try { recordRefusal(eventsPath(), { ticket: flowTicket, lane: this.id, reason: 'flow-mismatch', source: 'dispatch', detail: decision.reason }); } catch { /* metrics best-effort */ }
          this.busy = false;
          this.turnStartedAt = null;
          this.#emit({ t: 'error', message: `dispatch refused: ${decision.reason}`, fatal: true });
          throw new Error(`dispatch refused: ${decision.reason}`);
        } else if (decision.engaged && decision.flow === 'branch') {
          const r = prepareBranchLane({ policy, provider: flowProvider, isolation: flowIsolation, ticket: flowTicket, mainRepo: hostPath, sessionId: this.id });
          if (r && 'refused' in r) {
            // FEAT-191 — best-effort guard-metric: branch-lane preparation refused (e.g. a second
            // writer on the same ticket worktree). Emitted before the throw; never affects it.
            try { recordRefusal(eventsPath(), { ticket: flowTicket, lane: this.id, reason: 'branch-prepare-refused', source: 'dispatch', detail: r.refusal }); } catch { /* metrics best-effort */ }
            this.busy = false;
            this.turnStartedAt = null;
            this.#emit({ t: 'error', message: `dispatch refused: ${r.refusal}`, fatal: true });
            throw new Error(`dispatch refused: ${r.refusal}`);
          }
          if (r) {
            branchBinding = r.binding;
            branchCwd = r.cwd;
            this.#branchTicket = flowTicket; // so close() releases the writer slot + binding
            if (decision.firstLane) {
              // Record AFTER a successful prepare. A FlowConflictError here is a bug (we already
              // checked the recorded flow) — log and continue rather than fail the started lane.
              try { recordTicketFlow(boardDir, flowTicket, 'branch'); }
              catch (err) { console.warn(`[orchard] FEAT-191: recordTicketFlow(branch) for ${flowTicket} failed: ${err instanceof Error ? err.message : String(err)}`); }
            }
          }
        } else if (decision.engaged && decision.flow === 'legacy' && decision.firstLane) {
          try { recordTicketFlow(boardDir, flowTicket, 'legacy'); }
          catch (err) { console.warn(`[orchard] FEAT-191: recordTicketFlow(legacy) for ${flowTicket} failed: ${err instanceof Error ? err.message : String(err)}`); }
        }
      }
    } catch (err) {
      // A refusal we raised above must propagate (the lane must NOT start). Any OTHER throw (a flow
      // read/record bug) must never crash a normal launch — fall back to legacy and continue.
      if (err instanceof Error && err.message.startsWith('dispatch refused:')) throw err;
      console.warn(`[orchard] FEAT-191: branch-flow wiring skipped (${err instanceof Error ? err.message : String(err)}); continuing legacy`);
    }
    // FEAT-057: a new turn's failures are its own. Clearing here is what stops
    // last turn's quota wall from being blamed for this turn's death.
    this.lastProviderError = null;
    this.#advisoryNotice = null;    // BUG-041: last turn's notices are not this turn's context
    this.#interruptRequested = false; // BUG-077: the first turn opens clean too — same invariant as send()
    // BUG-034: the running set changed the instant the turn began — publish it
    // now, not when some later frame happens to arrive. "The row appears
    // eventually" was the reported symptom.
    this.pushRunningSnapshot(true);
    // The runtime was constructed above (provider-selected); a synchronous
    // start() refusal (e.g. Codex refusing 'plan' mode — capabilities.planMode
    // is false and the adapter throws rather than faking a normal turn) must
    // reach the UI as a fatal error, not vanish into startSession's rethrow.
    try {
      /*
       * FEAT-145 step 4 — CLAUDE ACCOUNT → CLAUDE_CONFIG_DIR.
       *
       * The account is a Claude concept, so it is resolved ONLY for the anthropic
       * provider (a Codex session must never be blocked on, or repointed by, a
       * Claude account). `resolveLaunchAccountDir` returns null for the implicit
       * default account — and when it is null we DO NOT set the var at all, so a
       * default-account session's env is byte-identical to before this feature.
       * For a named account it returns the overlay dir, and it throws LOUDLY
       * (never silently falls back to ~/.claude) if the account is missing, not
       * logged in, or unmaterialised — spending the wrong plan's quota without
       * telling anyone is the exact failure this prevents. The throw lands in the
       * catch below (busy reset, fatal error to the UI, session does not start).
       */
      const accountDir = provider === 'anthropic'
        ? resolveLaunchAccountDir((s as Overridable).claudeAccount)
        : null;
      const accountEnv: Record<string, string> = accountDir ? { CLAUDE_CONFIG_DIR: accountDir } : {};
      // BUG-278 r15 — a named account writes its Claude store under its own
      // CLAUDE_CONFIG_DIR overlay (`<dir>/projects`), which the default root never
      // sees; record it so the send-time uuid catch-up reads that store too.
      this.#accountStoreRoot = accountDir ? path.join(accountDir, 'projects') : null;
      const dispatchEnv: Record<string, string> = dispatchOn && !opts.dispatchUnavailableReason ? {
        ORCHARD_DISPATCH_ENTITLED: '1',
        ORCHARD_DISPATCH_SOCK: opts.project.isolation === 'container' ? dispatchBroker.CONTAINER_DISPATCH_SOCKET : dispatchBroker.dispatchSocketPath(opts.project),
        ORCHARD_DISPATCH_CMD: dispatchRoute,
      } : dispatchOn ? {
        ORCHARD_DISPATCH_ENTITLED: '1',
        ORCHARD_DISPATCH_CMD: dispatchRoute,
        ORCHARD_DISPATCH_UNAVAILABLE_REASON: opts.dispatchUnavailableReason!,
      } : { ORCHARD_DISPATCH_ENTITLED: '0' };
      /*
       * BUG-223 — THE LANE'S DOCKER DAEMON, decided at launch. A direct session on
       * a project carrying the sandbox tooling gets DOCKER_HOST at the FEAT-158
       * sandbox, so its Bash, its in-process subagents (same CLI process, same
       * env), dispatch.mjs, independent-verify and any scratch server they boot
       * can only see the sandbox. The host is reachable only through the logged
       * opt-out (useHostDocker). A container session is excluded: its `docker
       * exec` runs with the server's env and DOCKER_HOST never crosses into it.
       * The server never starts the sandbox (ARCH-022 b-i): startSessionAdmitting refused the launch if it is down.
       */
      const laneDocker = opts.project.isolation === 'direct'
        // BUG-223 residual (via ARCH-022): decided from THIS project's row, re-read BY ID — never from whichever row sits at its path.
        ? laneDockerEnv({ projectPath: opts.project.hostPath, project: getProject(opts.project.id) ?? null })
        : null;
      if (laneDocker?.decision === 'host-optout') console.warn(`[orchard] BUG-223: session ${this.id} keeps the HOST Docker daemon (${laneDocker.reason})`);
      /*
       * An ADOPTED CLI is already running: its environment was fixed at its birth
       * and cannot be changed. If it was born before this rule (or under another
       * daemon), say so, loudly and to the session, instead of claiming coverage.
       */
      const adoptedMismatch = opts.adopt && laneDocker?.decision === 'sandbox'
        ? adoptedDockerMismatch(opts.adopt.st.claudePid, laneDocker.env)
        : null;
      if (adoptedMismatch) {
        const msg = `this session's CLI was launched before the BUG-223 lane Docker rule (DOCKER_HOST ${adoptedMismatch}), so its docker calls still reach the HOST daemon until the session is restarted`;
        console.warn(`[orchard] BUG-223: session ${this.id}: ${msg}`);
        this.#emit({ t: 'status', status: `Docker: ${msg}.` });
      }
      this.#runtime.start({
        // FEAT-191 — a branch-flow lane runs IN its ticket worktree; claude-runtime also resolves
        // the binding from config.branchBinding (its declaredSessionId ≠ this.id, so the store would
        // miss) to set the worktree cwd + inject ORCHARD_AGENT/ORCHARD_TICKET/ORCHARD_BOARD_TOOL_ROOT.
        cwd: branchCwd ?? opts.project.hostPath,
        branchBinding,
        env: { ...dispatchEnv, ...accountEnv },
        dockerEnv: laneDocker?.env,
        firstPrompt,
        ...(firstUuid ? { firstUuid } : {}), // BUG-278 — the CLI adopts this as the first user entry's uuid
        ...(firstContent ? { firstContent } : {}), // FEAT-177
        permissionMode: s.permissionMode,
        onApproval: (req) => this.#onCanUseTool(req.toolName, req.input, req.meta),
        // BUG-239 — the no-parking guard reads expired permissions and records parks here.
        laneBounds: {
          permissionExpiredFor: (agentId) => this.permissionExpiredFor(agentId),
          onParked: (r) => this.#recordParked(r),
        },
        pathToExecutable,
        spawnProcess,
        model: s.model || undefined,
        effort: s.effort || undefined,
        allowedTools: s.allowedTools.length ? s.allowedTools : undefined,
        disallowedTools: s.disallowedTools.length ? s.disallowedTools : undefined,
        // FEAT-096 phase 2 — opt-IN per project, default off. See registry.ts
        // `OrchestratorProfileSettings` for why this is not expressed through
        // the two fields above.
        orchestratorProfile: orchestratorProfileOf(opts.project).enabled || undefined,
        // FEAT-108 round 2 — identity for the runtime git-write grant lookup and
        // the host-readable repo path the mandatory leak gate scans. Keyed by
        // project id (stable across isolation, unlike cwd).
        gitGrantKey: opts.project.id,
        gitRepoPath: opts.project.hostPath,
        // FEAT-129 round 4 — a container CLI addresses the repo as `this.cwd`
        // (`/workspace/<id>`); declare it so its lock keys match a host session's.
        fileLockPathAliases: this.cwd && this.cwd !== opts.project.hostPath ? [this.cwd] : undefined,
        // BUG-231 — only a direct session's CLI sees the host git shim on its PATH.
        gitShimReachesCli: opts.project.isolation === 'direct',
        // BUG-242 — on re-adopt, the surviving CLI's existing shim dir (baked with
        // the dead previous-boot secret). The runtime re-bakes it in place with this
        // process's current secret so a re-granted write authenticates post-restart.
        adoptShimDir: opts.adopt?.st.gitShimDir ?? undefined,
        sessionLabel: this.id,
        // FEAT-129 — the file-lock heartbeat's liveness ground truth: the agent_ids
        // of the lanes this session has running RIGHT NOW (the same running-set
        // authority running-set.ts reads). A lane in a long tool call stays in this
        // set, so its held locks are kept fresh and never falsely reclaimed; a
        // finished lane drops out, so its lock is released, not wedged.
        liveLaneIds: () => this.liveAgents().filter((a) => a.status === 'running').map((a) => a.agentId),
        resume: opts.adopt
          ? (opts.adopt.st.sdkSessionId ?? opts.adopt.st.resumeHint ?? undefined)
          : opts.resumeSessionId ? (this.#forkPlan?.resumeSessionId ?? opts.resumeSessionId) : undefined,
        forkSession: !opts.adopt && opts.resumeSessionId && opts.fork ? true : undefined,
        attach: opts.adopt ? true : undefined,
        mcpServers,
        strictMcpConfig: strictMcpConfig || undefined,
        systemPrompt: sp || undefined,
      });
    } catch (err) {
      this.busy = false;
      this.turnStartedAt = null;
      this.#emit({ t: 'error', message: `session could not start: ${(err as Error).message}`, fatal: true });
      throw err;
    }
    firstBrief?.delivered(); // BUG-257 r3 — the first turn (snapshot + briefing) is now with the runtime
    this.#pump = this.#run();
    if (opts.adopt) void this.#completeAdoption(opts.adopt);
    // Truth about available models, refreshed opportunistically per session —
    // remembered under THIS session's engine (FEAT-045), so the Claude and
    // Codex catalogs never overwrite each other.
    // Fire-and-forget: a failure here must never touch the session itself.
    const modelProvider = this.effective.provider ?? 'anthropic';
    void this.#runtime.supportedModels()
      .then((ms) => rememberModels(modelProvider, ms))
      .catch(() => { /* old CLI without the control request — keep the last list */ });
  }

  /**
   * FEAT-057 — prepend the "while you were away" briefing to a turn's prompt,
   * or return it untouched.
   *
   * `takeBriefing` returns null unless something actually died since it last
   * ran, and marks every record it names, so: a healthy session is never
   * spammed, and no death is reported twice. `extraId` lets a session being
   * resumed match records written under its SDK id before this bridge existed
   * (the exact case where the orchestrator was not awake to see the death).
   */
  /**
   * BUG-257 r3 — returns the composed text AND `delivered()`, which marks every
   * answer this text carries (launch-snapshot keys + live-briefing keys) as seen via
   * markAnswersDelivered. Callers invoke it ONLY after the text was handed to the
   * runtime; a refused/failed send leaves the answers unseen for the next turn.
   */
  #withBriefing(prompt: string, extraId: string | null = null, snapshot: BoardSnapshot | null = null): { text: string; delivered: () => void } {
    const extraPrefix = snapshot?.text ?? null;
    let brief: string | null = null;
    try { brief = outcomes.takeBriefing([this.id, this.sdkSessionId, extraId]); } catch { brief = null; }
    // FEAT-090 — a SIBLING briefing: board tickets answered while this session was
    // open, stated once per answer and riding THIS turn (it never starts one —
    // send() is what invokes it, and only when the user is sending). Answers the
    // snapshot in this same turn already carries are excluded (no repeat).
    const snapKeys = snapshot?.answeredKeys ?? [];
    let answer: string | null = null;
    let answerKeys: string[] = [];
    try {
      const view = snapKeys.length ? new Set([...this.#answerBriefSeen, ...snapKeys]) : this.#answerBriefSeen;
      const b = answerBriefingFor(this.project.hostPath, view);
      if (b) { answer = b.text; answerKeys = b.keys; }
    } catch { answer = null; answerKeys = []; }
    const toMark = [...snapKeys, ...answerKeys];
    const delivered = () => markAnswersDelivered(this.#answerBriefSeen, toMark);
    const text = this.#composeBriefing(prompt, brief, answer, extraPrefix);
    return { text, delivered };
  }
  #composeBriefing(prompt: string, brief: string | null, answer: string | null, extraPrefix: string | null): string {
    // FEAT-157 — Orchard's base-update notice for a container project: on the first
    // turn of every launch, and once more whenever it changes (seen-set keyed id@rev).
    // Rides a turn the user is sending; never starts one.
    let baseNote: string | null = null;
    if (this.project.isolation === 'container') {
      try {
        const b = baseBriefingFor(this.project.id, { answerCmd: toolSettingsOf(this.project).openaiDispatch ? dispatchBroker.DISPATCH_COMMAND : null });
        if (b && !this.#baseBriefSeen.has(b.key)) { this.#baseBriefSeen.add(b.key); baseNote = b.text; }
      } catch { baseNote = null; }
    }
    // The `[station]` briefings (both start with that sentinel — the ONLY prefix
    // the client's harnessNotice recognises). `extraPrefix` is the first-turn board
    // snapshot (FEAT-113) — injected context, but it leads with `# Project state`,
    // not a sentinel.
    const briefings = [baseNote, answer, brief].filter((s): s is string => !!s && !!s.trim());
    const prefixParts = [...briefings, extraPrefix].filter((s): s is string => !!s && !!s.trim());
    if (!prefixParts.length) return prompt;
    // BUG-168 — when a `[station]` briefing leads the prefix, terminate the whole
    // injected prefix (briefing + any board snapshot) with a self-delimiting
    // sentinel so a transcript re-read peels the prefix into the notice chip and
    // still renders the user's own words as their bubble. A pure-briefing turn
    // (empty prompt) still emits the terminator; the client renders the empty
    // remainder as no bubble (just the chip).
    if (briefings.length) {
      // BUG-288: the human-readable boundary sits BEFORE the machine terminator, so it
      // stays in the collapsed notice chip (the client peels on BRIEFING_TERMINATOR) and
      // the agent reading the raw prompt still sees where the injected context ends.
      // Pure-briefing turns (empty prompt) carry no boundary — nothing follows it.
      const boundary = prompt.trim() ? `${USER_MESSAGE_BOUNDARY}\n\n` : '';
      return `${prefixParts.join('\n\n')}\n\n${boundary}${BRIEFING_TERMINATOR}\n\n${prompt}`;
    }
    // Board-snapshot-only first turn (no briefing). BUG-288: the snapshot is CONTEXT
    // ONLY, so it is closed with the explicit USER_MESSAGE_BOUNDARY (not a bare `---`)
    // naming where the injected background ends and the user's own message begins —
    // otherwise the agent reads the board context as part of the user's request. With no
    // user prompt (empty), the snapshot stands alone, no boundary.
    if (!extraPrefix) return prompt;
    if (!prompt.trim()) return extraPrefix;
    return `${extraPrefix}\n\n${USER_MESSAGE_BOUNDARY}\n\n${prompt}`;
  }

  /**
   * BUG-278 — resolve the IDENTITY uuid this delivery will carry into the
   * transcript. A valid, not-yet-used client uuid is adopted verbatim; a
   * malformed or already-used one (and `undefined`, e.g. the autonomous nudge or
   * a merged-outbox batch) is replaced by a freshly minted uuid. The chosen
   * value is recorded as used and returned to the caller so the client can bind
   * its optimistic bubble to the identity actually in flight (a replaced one is
   * reported back and the bubble re-stamped).
   *
   * UNIQUENESS SCOPE (BUG-278 r14, closing the r13 IV run e132b141 edge): a fresh
   * AgentSession starts `#sentUuids` empty, so on a RESUMED session the guard
   * would not know the ids already in the resumed transcript — a resumed/replayed
   * client uuid already present (e132b141's duplicate `start`-frame uuid) was
   * adopted verbatim and persisted a SECOND time, giving one identity two
   * transcript entries. `startSession` now SEEDS `#sentUuids` from the resumed
   * transcript itself (`collectTranscriptUuids`, ARCH-010 — the transcript owns
   * which ids are taken), so a duplicate is rejected here and replaced with a
   * freshly minted uuid, returned to the caller and echoed on the ack so the
   * client rebinds its optimistic bubble. Uniqueness is therefore guaranteed
   * against the transcript, not merely against ids minted in this live object.
   *
   * The set is also KEPT CURRENT as the transcript grows (not just seeded once):
   * the Orchard recorder's `onEntry` callback adds every appended entry's uuid
   * (codex — user AND assistant), and the persistedTranscript (Claude) path adds
   * each streamed frame's top-level uuid in `#handle`. So a send can never be
   * handed an id an assistant turn already took, on either engine.
   */
  #resolveSendUuid(uuid?: string): string {
    // BUG-278 r15 — catch the guard up with any OUT-OF-BAND appends on disk
    // BEFORE the uniqueness check, so a replayed uuid already written by the
    // engine's own store, a named-account overlay, or an external writer (none of
    // which fire onEntry or a streamed frame) is still rejected and reminted.
    this.#catchUpSentUuids();
    const chosen = isCanonicalUuid(uuid) && !this.#sentUuids.has(uuid) ? uuid : randomUUID();
    this.#sentUuids.add(chosen);
    this.#reservedUnsent.add(chosen); // BUG-302 — reserved, not yet handed over
    return chosen;
  }

  /**
   * BUG-302 — does this session already hold a message with this identity? The same record the send guard
   * consults (ids this bridge sent + every id on disk, caught up first), so the outbox's "already delivered"
   * check and the send path cannot disagree about what the session has seen.
   */
  holdsSendUuid(uuid: string): boolean {
    if (!isCanonicalUuid(uuid)) return false;
    this.#catchUpSentUuids();
    // An id reserved for a send the gate/broker refused (or never confirmed) is taken, but NOT held: the
    // session never got that message, and reading it as delivered would lose it (BUG-191's adoption window).
    return this.#sentUuids.has(uuid) && !this.#reservedUnsent.has(uuid);
  }

  /**
   * BUG-278 r15 — reread, at O(new bytes), the transcript file(s) this session
   * writes to and mark every newly seen uuid taken. Covers each store the id can
   * live in: the Orchard-owned transcript (codex / persistedTranscript=false, also
   * known directly via the recorder's own file path), the native Claude store, and
   * a named-account CLAUDE_CONFIG_DIR overlay. Resolution reuses the one owner
   * (`transcriptFilesFor`, ARCH-010) so this and the resume seed cannot disagree.
   * Entirely best-effort: a missing id just falls back to the in-memory guard.
   */
  #catchUpSentUuids(): void {
    try {
      const sid = this.sdkSessionId ?? this.resumeOf;
      const files = new Set<string>();
      // The recorder owns the exact codex/Orchard file path — add it directly so
      // a dir-encoding mismatch can never hide the session's own transcript.
      const recorderFile = this.#recorder?.filePath;
      if (recorderFile) files.add(recorderFile);
      if (sid) {
        const dirCandidates = resumeDirCandidates(this.project, this.#resumeEncodedDir);
        dirCandidates.push(this.storeEncodedDir);
        const extraRoots = this.#accountStoreRoot ? [this.#accountStoreRoot] : [];
        for (const f of transcriptFilesFor(dirCandidates, sid, extraRoots)) files.add(f);
      }
      if (files.size === 0) return;
      for (const u of this.#uuidTailer.catchUp(files)) this.#sentUuids.add(u);
    } catch {
      // never let the guard's catch-up break a send — the per-session set applies
    }
  }

  /**
   * Queue a follow-up turn into the SAME session.
   *
   * BUG-159 — a busy session HOLDS the message, it does not refuse it. Returns
   * `{delivered, queued, uuid}`: `queued:true` means the text was pushed into the
   * runtime's own input channel to run at the next turn boundary rather than
   * opening a fresh turn now (see the `this.busy` branch below); `uuid` is the
   * server-owned send identity actually delivered (BUG-278).
   */
  send(prompt: string, attachments?: AttachmentRef[], uuid?: string): { delivered: boolean; queued: boolean; uuid: string } {
    if (this.closed) throw new Error('session is closed');
    if (this.budgetStopped) throw new Error('session stopped: budget exceeded');
    // FEAT-175: a container rebuild for a git-write grant holds every new turn (an interject included: it
    // would run as the next turn on the old mount). Retryable, so the caller queues it.
    { const hold = turnHoldOf(this.project); if (hold) throw rebuildHoldError(hold.message); }
    /*
     * BUG-187 B2 — a RESPONDER-ONLY adoption does not own the CLI: its broker is
     * finishing a drain an earlier server decided. A user message is taken only
     * under FEAT-065's own gate (foreground provably idle, a deliverable
     * lifetime, input still accepted) — otherwise it is refused, retryably,
     * rather than written into a CLI that is about to end its input.
     */
    /*
     * BUG-191 — this synchronous path WRITES through the runtime and cannot
     * learn whether the broker accepted the frame, so for an adopt-gated
     * session it is a backstop only: every gated caller in index.ts goes
     * through `sendGated()` (correlated broker acceptance) instead. A caller
     * that still lands here gets the retryable refusal, now carrying the
     * `drain` payload so it can be queued rather than dropped.
     */
    /*
     * BUG-191 round 2 (B5) — and a session whose broker cannot confirm a
     * delivery (an older, protocol < 2 broker) is refused here whatever its
     * adoption state: an `adopted` old broker used to fall through to the raw
     * write below, acked while the broker might drop the frame unseen.
     */
    const gate = this.sendGate();
    if (!gate.ok || this.adoptGated) {
      const err = new Error(gate.ok
        ? 'this session is finishing after a server restart; its messages must go through a confirmed delivery — it retries when the session is free'
        : gate.message);
      (err as Error & { retryable?: boolean; drain?: AdoptDrainPayload }).retryable = true;
      (err as Error & { retryable?: boolean; drain?: AdoptDrainPayload }).drain = gate.ok ? undefined : gate.drain;
      throw err;
    }
    /*
     * A permission-mode change deferred while a Codex turn was in flight becomes
     * REAL at the next turn/start — which this message is. The engine already
     * stashed it; flip the REPORTING mirror now so effective-config catches up to
     * the mode the message will actually run under, and clear the pending state
     * (the UI's ARMED-for-next-turn badge resolves to the confirmed mode). Applied
     * for both a fresh turn and an interject: either way the user has committed
     * their next message. See setPermissionMode's deferred-reporting gate.
     */
    if (this.#deferredPermissionMode != null) {
      const pending = this.#deferredPermissionMode;
      this.#deferredPermissionMode = null;
      this.#applyPermissionMode(pending, 'client');
    }
    // BUG-278 — the identity this turn carries into the transcript, resolved once
    // for whichever branch (interject or fresh turn) delivers it.
    const sendUuid = this.#resolveSendUuid(uuid);
    if (this.busy) {
      /*
       * BUG-159 — HOLD, don't throw. A user's typed message must never be
       * refused just because a turn is (or merely LOOKS) in flight — the
       * incident was a stuck woken-turn `busy`, shielded by a live background
       * lane, that stranded a message for 180 minutes.
       *
       * Push it into the runtime's InputQueue AT SEND TIME. That is the CLI's
       * own multi-turn input channel: the message is held there and runs at the
       * NEXT turn boundary, ahead of any self-woken notification turn — and a
       * session that is actually foreground-idle behind a quiet lane (the exact
       * strand) runs it immediately, whose real `result` also clears the stuck
       * `busy`. Nothing waits on an Orchard-side boundary that may be hours away.
       *
       * EXACTLY ONCE: this is the only site that pushes the held text, and the
       * InputQueue delivers each pushed item exactly once. The client no longer
       * keeps its own copy to flush on `turn-end` (BUG-159 Part C), so a
       * boundary and this interject cannot both deliver it.
       *
       * The turn clock and `busy` are deliberately left untouched — the current
       * turn owns them, and the interjected turn inherits `busy` (its own
       * `result` clears it) exactly as a queued follow-up always has.
       */
      const heldB = this.#withBriefing(prompt);
      const held = heldB.text;
      // FEAT-177: build the provider content blocks (throws loudly if the engine
      // cannot take an image/PDF — the whole message is refused, never dropped).
      const heldContent = this.#attachmentContent(held, attachments);
      this.#runtime.send(held, heldContent ?? undefined, sendUuid);
      this.#reservedUnsent.delete(sendUuid); // BUG-302 — handed over (held in the CLI's own input queue)
      this.#noteOwnInput(sendUuid); // BUG-159 r8: the owner sees this input too (and acks it)
      heldB.delivered(); // BUG-257 r3 — only now is the answer briefing delivered
      this.#recorder?.recordUserPrompt(held, attachments, sendUuid);
      this.#lastUserMsgUuid = sendUuid; // FEAT-126 r10 — positional source anchor
      // FEAT-126 r24 — the owner writes the typed-send fact at the chokepoint: the
      // "not sorted yet" net reads this store, not the horizon-bounded transcript.
      try { requests.recordSend(this.id, this.sdkSessionId, sendUuid, held); } catch { /* the send-store write must never take a turn down */ }
      // BUG-159 (round 2): the user is now awaiting a reply on the main thread —
      // even if the current `busy` was a stuck woken claim, this interject will
      // drive a real turn, so the honest-main-turn gate must stop downgrading it.
      this.#turnUserInitiated = true;
      return { delivered: true, queued: true, uuid: sendUuid };
    }
    const textB = this.#withBriefing(prompt);
    const text = textB.text;
    // FEAT-177: resolve attachments to content blocks BEFORE the turn opens, so
    // an unsupported-attachment refusal throws without having mutated turn state.
    const content = this.#attachmentContent(text, attachments);
    this.turnStartedAt = Date.now(); // BUG-033
    this.#turnUserInitiated = true;  // BUG-159: an explicit send opens a user-awaited turn
    this.lastFrameAt = Date.now();   // BUG-033
    this.lastProviderError = null;   // FEAT-057: this turn's failures are its own
    this.#advisoryNotice = null;     // BUG-041: and last turn's notices are not its context
    // BUG-077: a turn's interrupt flag must reflect ONLY interrupts raised
    // DURING this turn. `interrupt()` has no busy-guard and clears only at
    // `result`, so a Stop processed while idle — a stray/duplicate, or the
    // result-then-interrupt race where turn A hits its own `result` a beat
    // before the queued interrupt runs — otherwise latches `true` into the
    // NEXT turn and mislabels it: false `killed` deaths, a spurious
    // turn-end interrupted:true, and an autonomous halt nobody asked for.
    // Clearing at turn open is robust to that race (clear-on-start beats a
    // busy-guard, which the race defeats).
    this.#interruptRequested = false;
    this.#runtime.send(text, content ?? undefined, sendUuid);
    this.#reservedUnsent.delete(sendUuid); // BUG-302 — handed over
    this.#noteOwnInput(sendUuid); // BUG-159 r8: opens the turn (local owner) / claims it until the broker acks
    this.pushRunningSnapshot(true);  // BUG-034: the turn started — say so now
    textB.delivered(); // BUG-257 r3 — only now is the answer briefing delivered
    // Covers user turns AND the autonomous nudge (which routes through here).
    this.#recorder?.recordUserPrompt(text, attachments, sendUuid);
    this.#lastUserMsgUuid = sendUuid; // FEAT-126 r10 — positional source anchor
    // FEAT-126 r24 — record the typed send (incl. the autonomous nudge) O(1) at the
    // chokepoint; the net reads this store, not the horizon-bounded transcript.
    try { requests.recordSend(this.id, this.sdkSessionId, sendUuid, text); } catch { /* never take a turn down */ }
    return { delivered: true, queued: false, uuid: sendUuid };
  }

  /**
   * FEAT-177 — resolve a message's attachments to the provider content-block
   * array, or `null` when there are none (so the turn keeps the byte-for-byte
   * bare-string path). Throws `AttachmentUnsupportedError` if the engine cannot
   * receive an image/PDF — the single refusal point, never a silent drop.
   */
  #attachmentContent(text: string, attachments?: AttachmentRef[]): Array<Record<string, unknown>> | null {
    if (!attachments || attachments.length === 0) return null;
    return contentBlocksFor(text, attachments, {
      imageAttachments: this.#runtime.capabilities.imageAttachments,
      providerLabel: this.#runtime.capabilities.imageAttachments ? 'this provider' : 'codex',
    });
  }

  async interrupt(): Promise<void> {
    if (this.closed) return;
    this.#interruptRequested = true;
    await this.#runtime.interrupt();
  }

  /**
   * FEAT-022 — enter autonomous mode with a MANDATORY bounded stop condition.
   * Rejects a non-integer / out-of-range budget rather than arming a loop the
   * user did not clearly ask for. Resets the counters each time it is enabled.
   */
  enableAutonomous(maxTurns: number): AutonomousState {
    if (this.closed) throw new Error('session is closed');
    if (this.budgetStopped) throw new Error('session stopped: budget exceeded');
    if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > AUTONOMOUS_MAX_TURNS_CEILING) {
      throw new Error(`stop-after-N-turns must be an integer 1..${AUTONOMOUS_MAX_TURNS_CEILING}`);
    }
    this.autonomous = true;
    this.#autoMaxTurns = maxTurns;
    this.#autoTurnsDone = 0;
    this.#autoStopReason = null;
    return this.autonomousState();
  }

  /**
   * FEAT-022 — return to interactive. A running turn is NOT interrupted (Stop
   * just means "no more auto-continues"); the in-flight turn finishes and no
   * further turn is queued. `reason` is recorded for the audit trail.
   */
  stopAutonomous(reason: AutonomousStopReason = 'manual'): AutonomousState {
    if (this.autonomous) this.#autoStopReason = reason;
    this.autonomous = false;
    return this.autonomousState();
  }

  /** FEAT-022 — the mode + its stop condition + progress, for the UI/HTTP. */
  autonomousState(): AutonomousState {
    return {
      autonomous: this.autonomous,
      maxTurns: this.#autoMaxTurns,
      turnsDone: this.#autoTurnsDone,
      remaining: this.#autoMaxTurns == null ? null : Math.max(0, this.#autoMaxTurns - this.#autoTurnsDone),
      stopReason: this.#autoStopReason,
    };
  }

  /**
   * FEAT-022 — the auto-continue seam. Called once at every turn boundary
   * (`result`). While autonomous and every stop condition is unmet, it advances
   * exactly one more turn by sending the continue-nudge into THIS session; when
   * any stop condition is met it flips back to interactive with a recorded
   * reason. Bounded by `#autoMaxTurns`, so it can never spin unbounded.
   */
  #maybeAutoContinue(interrupted: boolean): void {
    if (!this.autonomous) return;
    // A concrete, auditable reason for every halt — checked in priority order.
    let stop: AutonomousStopReason | null = null;
    if (this.closed) stop = 'closed';
    else if (this.budgetStopped) stop = 'budget';
    else if (interrupted) stop = 'interrupted';
    else if (this.detached) stop = 'detached';
    else if (this.#autoMaxTurns != null && this.#autoTurnsDone >= this.#autoMaxTurns) stop = 'turns-reached';
    if (stop) { this.stopAutonomous(stop); return; }

    // Condition unmet → advance one more turn. Count it BEFORE sending so the
    // budget check above sees it next boundary and the UI counter is truthful.
    this.#autoTurnsDone += 1;
    // Defer the send off the current message-handling stack: `busy` was just set
    // false above and the runtime must not be re-entered synchronously.
    setTimeout(() => {
      if (!this.autonomous || this.closed || this.busy || this.budgetStopped) return;
      try {
        this.send(AUTONOMOUS_NUDGE);
      } catch (err) {
        // FEAT-175: a container rebuild hold is a pause, not an error — the nudge waits for it to clear.
        if ((err as { code?: string }).code === 'rebuild-hold') {
          this.#autoTurnsDone -= 1;
          const retry = () => {
            if (!this.autonomous || this.closed || this.budgetStopped) return;
            if (this.busy || turnHoldOf(this.project)) { setTimeout(retry, 2000).unref?.(); return; }
            try { this.#autoTurnsDone += 1; this.send(AUTONOMOUS_NUDGE); }
            catch (e2) { this.stopAutonomous('error'); this.#emit({ t: 'error', message: `autonomous stopped: ${(e2 as Error).message}`, fatal: false }); }
          };
          setTimeout(retry, 2000).unref?.();
          return;
        }
        this.stopAutonomous('error');
        this.#emit({ t: 'error', message: `autonomous stopped: ${(err as Error).message}`, fatal: false });
      }
    }, 0);
  }

  /**
   * Change the permission mode of the RUNNING session.
   *
   * Never optimistic: the returned `ok` is the CLI's word. `setPermissionMode`
   * sends a `set_permission_mode` control request with no client-side guard, so
   * acceptance is decided downstream and a rejection arrives as a thrown error
   * carrying the real reason. Observed rejections:
   *   - bypassPermissions on a session not launched with
   *     --dangerously-skip-permissions (this app now always arms it, so this
   *     should not happen here — but it is reported honestly if it ever does)
   *   - 'auto' on a model that has no auto-mode classifier
   * `default` / `acceptEdits` / `plan` switch freely, armed or not.
   */
  async setPermissionMode(mode: string): Promise<{ ok: boolean; mode: string; error?: string; appliesFrom?: 'now' | 'next-turn' }> {
    if (!LIVE_PERMISSION_MODES.has(mode)) {
      return { ok: false, mode, error: `permissionMode must be one of ${[...LIVE_PERMISSION_MODES].join(', ')}` };
    }
    if (this.closed) return { ok: false, mode, error: 'session is closed' };
    try {
      await this.#runtime.setPermissionMode(mode);
    } catch (err) {
      // The CLI's message is specific and user-actionable; do not paraphrase it.
      return { ok: false, mode, error: (err as Error).message || String(err) };
    }
    /*
     * DEFERRED-REPORTING GATE. The engine has accepted the change and stashed it
     * for its next turn either way. But when the change lands DURING a turn on an
     * engine that cannot switch mid-turn (Codex — permissionModeMidTurn:false),
     * the RUNNING turn keeps its old policy to the end, so flipping `effective`
     * now would make the UI claim skip is in force while that turn is still
     * prompting (the reported "I enabled skip and it still asks" defect). Hold the
     * flip: record it as pending, report `appliesFrom:'next-turn'`, and let the
     * next `send()` apply it at the real boundary. Claude (true) and an idle
     * session (no running turn to contradict) apply immediately as before.
     */
    if (this.busy && !this.#runtime.capabilities.permissionModeMidTurn) {
      this.#deferredPermissionMode = mode;
      // Re-report so the UI can paint the ARMED-for-next-turn state; effective is
      // deliberately UNCHANGED (the running turn's real mode is still authoritative).
      this.#emit({ t: 'effective-config', ...this.effectiveConfig() });
      return { ok: true, mode, appliesFrom: 'next-turn' };
    }
    this.#deferredPermissionMode = null; // a fresh immediate change supersedes any pending one
    this.#applyPermissionMode(mode, 'client');
    return { ok: true, mode, appliesFrom: 'now' };
  }

  /**
   * Record a permission-mode change the CLI has CONFIRMED, and re-report the
   * effective config so every surface reading it (drawer, HTTP route, tray)
   * agrees. Called for our own accepted changes and for changes the CLI makes
   * on its own — approving a plan drops `plan` back to `default`, and a UI still
   * showing "plan mode" after that would be lying.
   */
  #applyPermissionMode(mode: string, source: 'client' | 'agent'): void {
    if (this.effective.permissionMode === mode) return;
    (this.effective as { permissionMode: string }).permissionMode = mode;
    this.permissionModeSource = 'live-change';
    this.#emit({ t: 'permission-mode', mode, source });
    this.#emit({ t: 'effective-config', ...this.effectiveConfig() });
  }

  /**
   * Change the model of the RUNNING session. Mirrors setPermissionMode: never
   * optimistic — the returned `ok` is the CLI's word, and a refusal arrives as
   * a thrown error carrying the engine's real reason. `model:null` (or empty)
   * clears back to the default. The CLI is the authority on which ids it
   * accepts, so validation here is deliberately thin.
   */
  async setModel(model: string | null): Promise<{ ok: boolean; model: string | null; error?: string }> {
    if (this.closed) return { ok: false, model, error: 'session is closed' };
    const next = model == null || model === '' ? null : String(model);
    try {
      await this.#runtime.setModel(next);
    } catch (err) {
      // The CLI's message is specific and user-actionable; do not paraphrase it.
      return { ok: false, model: next, error: (err as Error).message || String(err) };
    }
    this.#applyModel(next);
    return { ok: true, model: next };
  }

  /**
   * Record a model change the CLI has CONFIRMED, and re-report the effective
   * config so every surface reading it (drawer, model picker, HTTP route)
   * agrees. Keeps `overriddenFields` truthful: a switch to something other than
   * the project default marks `model` overridden; a switch back clears it.
   */
  #applyModel(model: string | null): void {
    (this.effective as { model: string | null }).model = model;
    const idx = this.overriddenFields.indexOf('model');
    const isDefault = JSON.stringify(model) === JSON.stringify(this.project.settings.model ?? null);
    if (isDefault && idx >= 0) this.overriddenFields.splice(idx, 1);
    else if (!isDefault && idx < 0) this.overriddenFields.push('model');
    this.#emit({ t: 'effective-config', ...this.effectiveConfig() });
  }

  /**
   * Answer a pending `question-request`.
   *
   * Returns `matched:false` for an unknown/stale/already-resolved requestId —
   * matching is by id, never by order, so two questions in flight settle
   * independently and a late answer for a resolved one is refused rather than
   * applied to its neighbour.
   *
   * An empty `answers` (or one that matches no pending question) resolves the
   * tool with NO answers, which is the pre-existing behaviour: the model is told
   * the user did not answer and carries on. `answered` reports which happened so
   * the UI never shows "answered" for a pass.
   */
  answerQuestion(requestId: string, answers: QuestionAnswer[] | undefined, by?: string): { matched: boolean; answered: boolean } {
    const p = this.#approvals.get(requestId);
    if (!p) this.#noteLateAnswer(requestId, 'question', (answers ?? []).length ? 'answered' : 'passed');
    if (!p || p.kind !== 'question') return { matched: false, answered: false };
    this.#approvals.delete(requestId);

    const asked = new Set(parseQuestionInput(p.input).map((q) => q.question));
    const record: Record<string, string> = {};
    const notes: Record<string, { notes: string }> = {};
    for (const a of answers ?? []) {
      // Key must be the exact question text the model asked; the CLI looks the
      // answers up by it. An answer for a question that was not asked is
      // dropped rather than invented into the payload.
      if (!a || typeof a.question !== 'string' || !asked.has(a.question)) continue;
      const v = answerValue(a);
      if (!v) continue;
      record[a.question] = v;
      const other = typeof a.other === 'string' ? a.other.trim() : '';
      if (other) notes[a.question] = { notes: other };
    }

    const answered = Object.keys(record).length > 0;
    const updatedInput = answered
      ? { ...p.input, answers: record, ...(Object.keys(notes).length ? { annotations: notes } : {}) }
      : p.input;
    p.resolve({ behavior: 'allow', updatedInput }, by);
    return { matched: true, answered };
  }

  /** Approve or reject a pending `plan-request`. Matched by id, as above. */
  answerPlan(requestId: string, approved: boolean, message?: string, by?: string): boolean {
    const p = this.#approvals.get(requestId);
    if (!p) this.#noteLateAnswer(requestId, 'plan', approved ? 'approved' : 'denied');
    if (!p || p.kind !== 'plan') return false;
    this.#approvals.delete(requestId);
    p.resolve(
      approved
        ? { behavior: 'allow', updatedInput: p.input }
        : {
            behavior: 'deny',
            // BUG-174 — this text reaches the model VERBATIM (proven live), so
            // it must name its own mechanism: a reader must be able to tell a
            // plan rejection from an approval deny, a dashboard deny and an
            // interrupted turn without inferring anything.
            message: message ?? 'PLAN REJECTED BY THE USER at the Orchard plan prompt. Keep planning; do not start executing.',
          },
      by,
    );
    return true;
  }

  /**
   * `by` (FEAT-197) — the connId of the answering socket, as the SERVER knows it
   * (index.ts passes its own connection record; no client field reaches here).
   */
  answerApproval(requestId: string, allow: boolean, message?: string, by?: string): boolean {
    const p = this.#approvals.get(requestId);
    if (!p) this.#noteLateAnswer(requestId, 'approval', allow ? 'approved' : 'denied');
    // A decision card must not be settleable through the generic approval
    // channel: "Allow" on a question sends no answer at all.
    if (!p || p.kind !== 'approval') return false;
    this.#approvals.delete(requestId);
    // `updatedInput` is REQUIRED on an allow. The CLI validates the control
    // response with zod and rejects a bare {behavior:'allow'} with an
    // "expected record, received undefined" ZodError, which surfaces as a failed
    // tool call ("Tool permission request failed") rather than as a permission
    // problem — observed live before this was fixed. Echo the original input
    // back unchanged.
    p.resolve(
      allow
        ? { behavior: 'allow', updatedInput: p.input }
        : {
            behavior: 'deny',
            // BUG-174 — verbatim to the model; names the mechanism (the card the
            // user actually pressed Deny on). NOT the same wording as the plan,
            // dashboard or abort paths, deliberately.
            message: message ?? 'DENIED AT THE ORCHARD APPROVAL PROMPT — the user saw this call and said no. Do not retry it; ask what they want instead.',
          },
      by,
    );
    return true;
  }

  /**
   * The driving socket is gone MID-TURN. The work must not die with it — the
   * user merely looked at another session (observed live: switching sessions
   * wrote "[Request interrupted by user]" into a planning session). Events
   * flow to a sink (the CLI writes the transcript file regardless, which any
   * viewer can follow); the turn finishes; then the session closes itself at
   * the boundary — or a returning socket re-attaches first.
   */
  detach(): void {
    this.detached = true;
    this.#sinks.clear(); // nobody is listening; the jsonl is the record
    // For the Claude runtime this is a no-op (the CLI persists to .jsonl either
    // way); the seam exists for a future runtime that must react to losing its
    // listener.
    this.#runtime.detach();
    /*
     * BUG-157 (round 4) — ARM THE FUSE ON EVERY DETACH PATH. The close-on-detach
     * fuse used to be armed only by a later turn `result` or an empty level frame.
     * But `releaseSocketSession` detaches AFTER the turn already ended (busy false,
     * `workLifetime` `unknown`/`yes`), so no later `result` arrives; and the real
     * CLI emits no level frame at all (ARCH-015). A detach on those paths therefore
     * left the session with nothing that would ever decide its fate — a session +
     * `docker exec` + CLI leak for the life of the server (round-2 adversarial
     * verify, index.ts:3009-3015). Arming here makes the invariant hold: a detached
     * session ALWAYS has the lifetime-aware fuse re-checking it. Harmless when
     * armed mid-turn (the fuse bails on `busy` and `result` re-arms) and idempotent
     * (`#armDetachedClose` no-ops if a timer is already pending).
     */
    this.#armDetachedClose();
  }

  /**
   * BUG-217 round 5 — the server-owned outbox handed this session a turn; tell
   * whoever is attached (a driving tab paints the prompt and goes busy). A
   * detached session's sink drops it: the transcript is the record.
   */
  announce(e: StationEvent): void {
    this.#emit(e);
  }

  /**
   * FEAT-197 — a client JOINS the session's event stream. It used to REPLACE
   * the one sink (so a second tab blinded the first — BUG-149's reason to
   * refuse); now it adds one, and every attached client gets every event.
   */
  attach(onEvent: EventSink): void {
    this.detached = false;
    this.#sinks.set(onEvent, onEvent);
  }

  /** FEAT-197 — is this sink one of the session's attached clients? */
  hasSink(sink: unknown): boolean { return this.#sinks.has(sink); }

  /** FEAT-197 — how many clients are attached right now. */
  get clientCount(): number { return this.#sinks.size; }

  /**
   * FEAT-197 — ONE client leaves. Returns how many remain. When the last one
   * goes, the session takes the full `detach()` path (BUG-018/157: the turn
   * keeps running, the close fuse is armed) — never while another client still
   * holds it, which is the property that makes leaving one device harmless.
   * A sink that was never attached changes nothing and reports the count.
   */
  detachSink(sink: unknown): number {
    if (!this.#sinks.delete(sink)) return this.#sinks.size;
    if (this.#sinks.size === 0) this.detach();
    return this.#sinks.size;
  }

  /**
   * FEAT-197 — can a client that last saw `sinceSeq` of `epoch` be handed
   * exactly what it missed? Only when it is THIS bridge's seq space and the
   * ring still holds every frame after `sinceSeq` (or nothing was missed). Pure.
   */
  canReplaySince(epoch: unknown, sinceSeq: unknown): boolean {
    if (epoch !== this.streamEpoch) return false;
    if (typeof sinceSeq !== 'number' || !Number.isInteger(sinceSeq) || sinceSeq < 0 || sinceSeq > this.#seq) return false;
    if (sinceSeq === this.#seq) return true;
    const oldest = (this.#ring[0] as { seq?: number } | undefined)?.seq;
    return typeof oldest === 'number' && oldest <= sinceSeq + 1;
  }

  /** FEAT-197 — send `to` every ringed frame after `sinceSeq`, in order. Returns the count. */
  replaySince(to: EventSink, sinceSeq: number): number {
    const fn = this.#sinks.get(to) ?? to;
    let n = 0;
    for (const e of this.#ring) {
      if (((e as { seq?: number }).seq ?? 0) <= sinceSeq) continue;
      try { fn(e); n++; } catch { break; }
    }
    return n;
  }

  /** FEAT-197 — the current position of the shared stream (for a fresh client's baseline). */
  get streamSeq(): number { return this.#seq; }

  /**
   * Re-emit every still-open control request (approval / question / plan) to the
   * currently attached client. BUG-008: if the page reloaded while a permission
   * card was open, the pending request stayed in `#approvals` unanswered but the
   * card was gone — the turn was blocked forever on a request the user could no
   * longer see. On re-attach we replay the SAME events the original turn emitted
   * so the user can answer the still-open turn.
   *
   * Idempotent and safe to call repeatedly: it only re-renders the card; the
   * pending promise is untouched, still keyed by requestId, and still resolves
   * exactly once when answered (answer* deletes the entry; `once` guards it).
   * Callers should invoke this AFTER `attach` + the ack/session-init handshake
   * so the client has the session context before the card lands.
   */
  replayPending(to?: EventSink): void {
    // FEAT-197 — to the JOINING client only; the others already hold these cards.
    for (const [, p] of this.#approvals) this.#emitTo(to, p.event);
    // BUG-013: a reattaching client (reload, or a second tab) has no way to
    // know this session already hit its budget cap — `budgetStopped` lives
    // only on this instance, and the original stop event was emitted once,
    // to whoever was attached at that moment. Without this, a reattach shows
    // an enabled composer that `send()` will unconditionally reject.
    if (this.budgetStopped) {
      this.#emitTo(to, {
        t: 'error',
        message: `budget stop: $${this.totalCostUsd.toFixed(4)} spent, limit $${(this.effective.maxBudgetUsd ?? 0).toFixed(2)}`,
        fatal: false,
        budgetStopped: true,
      });
    }
  }

  /**
   * BUG-020: `#agents` (populated by task_started/task_progress/task_updated,
   * see liveAgents() below) survives detach()/attach() untouched, but the
   * reattach handshake used to only call replayPending() — a reattaching
   * client's `state.agents` (the "N agents running" strip in app.js) starts
   * empty and was previously refilled only by luck, if a live progress/
   * completion event happened to land AFTER the new socket attached. A
   * sub-agent that fully finished DURING the detach window got no event at
   * all, ever (confirmed in BUG-020's repro).
   *
   * Re-emit one event per still-tracked agent so the reattached client's
   * strip is seeded with ground truth: `agent-started` for one still
   * `running` (app.js's handler treats it exactly like a fresh start — sets
   * t0 from elapsedMs so the clock keeps counting from the right place), or
   * `agent-completed` for one that is `completed`/`failed`/`killed` (already
   * settled — app.js just files it into the main thread's hairline history,
   * a no-op-safe replay since finishStream() no-ops on a thread with no live
   * stream). Same idempotent-replay shape as replayPending(): the event is
   * the CURRENT snapshot of `#agents`, not a re-play of history, so calling
   * this more than once is harmless. Call AFTER attach + the ack/session-init
   * handshake, same as replayPending().
   */
  replayAgents(to?: EventSink): void {
    for (const a of this.#agents.values()) {
      this.#emitTo(to, { t: a.status === 'running' ? 'agent-started' : 'agent-completed', agent: { ...a } });
    }
  }

  /* ------------------- ARCH-001 phase 2 / BUG-034: the published running set */

  /**
   * THE SERVER'S ANSWER to "what is running right now", for THIS session.
   *
   * A pure arrangement of two things the server already owns: the ARCH-001
   * authority's verdict and this session's own agent map. Nothing is decided
   * here — see `running-set.ts` for the contract and the two gates.
   */
  runningSnapshot(now = Date.now()): RunningSnapshot {
    return snapshotOfSession(
      this,
      outcomes.list({ sessionIds: [this.id, this.sdkSessionId], limit: 20 }),
      now,
    );
  }

  /** Signature of the last snapshot pushed, so an unchanged answer is not re-sent. */
  #snapSig = '';

  /**
   * Push the snapshot to whoever is attached, WHENEVER THE ANSWER CHANGES.
   *
   * `force` re-sends even an unchanged answer — used at the (re)attach
   * handshake, where the client has no answer at all yet, and at turn
   * boundaries. Cheap by construction: identical answers are suppressed, so a
   * chatty turn does not turn into a snapshot flood, and the client's poll is
   * the backstop for anything that never arrives (a dropped frame is exactly
   * the intermittency BUG-034 is made of).
   */
  pushRunningSnapshot(force = false, to?: EventSink): void {
    let snap: RunningSnapshot;
    try { snap = this.runningSnapshot(); } catch { return; }
    const sig = [
      snap.turn.running, snap.turn.since ?? '', snap.turn.kind,
      // BUG-046: a running↔stalled flip is a real answer change — push it.
      snap.running.map((r) => `${r.id}:${r.startedAt ?? ''}:${r.state ?? 'running'}`).join(','),
      snap.ended.map((o) => o.id).join(','),
    ].join('|');
    if (!force && sig === this.#snapSig) return;
    // FEAT-197 — a snapshot for ONE joining client does not change what the
    // others were last told, so it must not move the shared dedupe signature.
    if (to) { this.#emitTo(to, { t: 'running-snapshot', snapshot: snap }); return; }
    this.#snapSig = sig;
    this.#emit({ t: 'running-snapshot', snapshot: snap });
  }

  /* ---------------------------------------- FEAT-057: recording what died */

  /** Persist ONE death, tagged with this session + project. Never throws. */
  #recordOutcome(o: {
    agentId: string;
    row: 'main' | 'agent' | 'tool';
    label: string;
    description?: string;
    kind: outcomes.OutcomeKind;
    detail: string;
    providerError?: EndProviderError | null;
    /** BUG-041 — shared by rows written for ONE host-level event. */
    clusterId?: string | null;
    at?: number;
  }): void {
    try {
      outcomes.record({
        projectId: this.project.id,
        projectName: this.project.name,
        stationSessionId: this.id,
        sdkSessionId: this.sdkSessionId,
        ...o,
        clusterId: o.clusterId ?? null,
        at: o.at,
      });
    } catch { /* the outcome ledger must never break a turn */ }
  }

  /**
   * FEAT-057 — record ONE agent's end from the engine's own terminal frame.
   * `completed` is dropped by the store; `failed`/`killed` are the engine's
   * words and are stored verbatim, enriched with a terminal provider error
   * when one was classified for this turn (a subagent that hit the account's
   * usage wall dies as a bare `failed` — the reason lives on the turn).
   */
  /**
   * BUG-105 (1st independent clean-room verdict) — POSITIVE TERMINAL EVIDENCE
   * WINS OVER STALE LEVEL MEMBERSHIP. Called from the ENGINE'S OWN terminal
   * frames only (`task_updated` terminal status, `task_notification` terminal
   * status) — never from the turn-end sweep's settle, which is this bridge's
   * inference and can be wrong about a lane that is genuinely working.
   *
   * A task that said it finished IS finished, whatever a level snapshot still
   * contains, so its membership is withdrawn here and refused at the level
   * rebuild. Everything that reads those maps as liveness — the sparing rule
   * (`#ownerIsLiveBackgroundAgent`), the reclamation predicate
   * (`#ownerPositivelyNotLive`), the sweep's own background `continue`,
   * `stallSignalFor`, `workLifetime` — is corrected at once and cannot be left
   * behind by a later reader.
   */
  #retireTask(
    taskId: string,
    status: 'completed' | 'failed' | 'killed',
    /**
     * WHICH FRAME SAID SO. `patch` is a `task_updated` — the engine's specific,
     * per-task word about that one task. `notification` is a `task_notification`,
     * which this bridge has ALWAYS treated as the weaker of the two: the
     * row-present handler applies it only `if (a.status === 'running')`, because a
     * SIGTERM'd CLI emits `status:"stopped"` for EVERY still-open task on its way
     * out (probe-verified, v2.1.220) — a blanket about the session, not a verdict
     * about this task. BUG-105 (6th verdict) narrows that: the weakness belongs to
     * the teardown STATUS, not to the frame type — a `status:"completed"`/`"failed"`
     * notification is the only terminal frame a tool task ever gets, and is the
     * engine's per-task verdict. BUG-105 (7th verdict) then makes the other half
     * absolute: a teardown STATUS settles nothing at all, running row or not.
     * See `#terminalFrameSettles`.
     */
    authority: 'patch' | 'notification',
    /**
     * BUG-105 (4th clean-room verdict) — THE ROW'S STATE AT THE INSTANT THIS FRAME
     * ARRIVED, `'absent'` when this bridge holds no row for the task. The caller
     * passes it rather than this method looking the row up, because the whole point
     * is that "no row" is a STATE THE SAME PREDICATE IS ASKED ABOUT, not a separate
     * code path with its own rules.
     */
    rowState: 'absent' | LiveAgent['status'],
  ): boolean {
    /*
     * BUG-105 (3rd clean-room verdict, property (c)) — WHEN TWO REPORTS DISAGREE.
     *
     * The prior rule was "the first report stands", justified by pointing at
     * `outcomes.record`'s first-wins. That was a MISREADING of what first-wins
     * does here, and it lost real deaths: on `completed` then `failed` with no row
     * yet, the `failed` was dropped, `task_started` applied the stored `completed`,
     * and `#recordAgentEnd` drops `completed` — so an engine-reported FAILURE left
     * NO ledger row at all. The same two frames with the row already present write
     * a `failed` row, because each patch is recorded as it arrives and a
     * `completed` is not a row to begin with. The two orders disagreed about what
     * the engine said, which is precisely what property (c) forbids.
     *
     * THE RULE, and its justification: THE ROW-LESS PATH MUST PRODUCE THE LEDGER
     * THE ROW-PRESENT PATH WOULD HAVE PRODUCED. That path is the reference — it is
     * where every one of these decisions was already made and probe-checked — and
     * "in either order" is the whole point of keeping the status here. Applied:
     *
     *   - no report yet                        → store it (either path records it)
     *   - a DEATH by `patch`, over a stored
     *     `completed`                          → replace: the row-present path
     *                                            would have written that death
     *                                            (`completed` was never a row)
     *   - anything else (a second death, any
     *     `completed`, any `notification`)      → keep what is stored: the
     *                                            row-present path could not have
     *                                            retracted the death it already
     *                                            wrote, and its notification
     *                                            handler ignores a non-running row
     *
     * Note this is neither "first wins" nor "last wins": it is "no death the
     * engine specifically reported is ever erased, and no blanket teardown is ever
     * promoted into one".
     *
     * BUG-105 (4th clean-room verdict) — AND THE SECOND CLAUSE OF THAT SENTENCE WAS
     * ONLY TRUE WHEN A ROW HAPPENED TO EXIST. The rule above was written as a
     * comparison between two REPORTS, so it could only demote a blanket that landed
     * ON TOP of something; a blanket arriving as the FIRST frame for a task with no
     * row hit `prior === undefined` and was stored as the task's outcome, then
     * applied as a `killed` death when the row appeared. The engine never gave a
     * per-task verdict on that task at all — a session-wide teardown blanket was
     * promoted into one, which is the exact ledger the row-present path refuses to
     * write (its `a.status === 'running'` guard) and therefore the exact parity
     * property (c) demands.
     *
     * THE STRUCTURAL FORM. "May this frame settle this row?" is now asked in ONE
     * place — `#terminalFrameSettles()` — for BOTH paths, with the row's absence
     * passed in as a state (`'absent'`) rather than handled by a parallel branch.
     * Only a frame that answered YES may establish an outcome; the disagreement
     * rule above then arbitrates between OUTCOMES, which is what it was always
     * about. So a frame type that cannot establish an outcome with a row present
     * cannot establish one with the row missing — not because both places remember
     * to check, but because there is one check and one place.
     */
    // LIVENESS. Any terminal frame — blanket or verdict — is the engine saying this
    // task is over, which is all the level mirrors need (BUG-105, 1st verdict).
    // BUG-105 (5th verdict): the veto is a set of its own, and `#backgroundTasks` is
    // rebuilt from (last level frame − veto) rather than mutated here, so there is
    // ONE expression of "what the level says is live" for both directions of change.
    this.#retiredTasks.add(taskId);
    this.#rebuildBackgroundLevel();
    this.#bgBornTasks.delete(taskId);
    // BUG-178 — the foreground tag is per-lane too; a terminal frame ends its
    // membership exactly as it ends the background born-tag's.
    this.#fgBornTasks.delete(taskId);
    // BUG-157 — a terminal frame for a revived task ends its revival: the
    // separate liveness signal is cleared so the session becomes closeable again.
    this.#revivedTasks.delete(taskId);

    // EVIDENCE + CONFLICT. Tracked for every terminal frame, whatever it can
    // establish: two disagreeing frames are an upstream anomaly worth surfacing even
    // when the resolution correctly writes nothing (the `blanketLate` case).
    const firstSeen = this.#terminallyReportedTasks.get(taskId);
    let conflicted = false;
    if (firstSeen === undefined) {
      this.#terminallyReportedTasks.set(taskId, status);
    } else if (firstSeen !== status) {
      conflicted = true;
      const seq = this.#conflictingTerminalReports.get(taskId) ?? [firstSeen];
      seq.push(status);
      this.#conflictingTerminalReports.set(taskId, seq);
    }

    // OUTCOME. Only a frame that settles the row establishes one.
    // BUG-105 (6th clean-room verdict): asked BEFORE the write below, so
    // `#establishedOutcomes` still holds the PRIOR state — which is what the
    // row-less arm of the predicate reads as "this task is already settled".
    const settles = this.#terminalFrameSettles(taskId, rowState, authority, status);
    if (settles) {
      const prior = this.#establishedOutcomes.get(taskId);
      // `prior === 'completed' && a death` is the replacement clause above; a stored
      // death is never retracted or reclassified. (The `authority === 'patch'` test
      // the old rule carried here is subsumed: a `notification` only ever reaches
      // this line as a per-task ending the row-present path would itself have
      // written — either it settled a row this bridge held RUNNING, or it was a
      // per-task verdict for a task NOTHING had settled yet, in which case `prior`
      // is `undefined` and the replacement clause is not what stores it.)
      if (prior === undefined || (prior === 'completed' && status !== 'completed')) {
        this.#establishedOutcomes.set(taskId, status);
      }
    }
    if (conflicted) {
      const recorded = this.#establishedOutcomes.get(taskId);
      console.warn(`[orchard] session ${this.id}: the engine reported CONFLICTING terminal outcomes for task ${taskId} (${(this.#conflictingTerminalReports.get(taskId) ?? []).join(' then ')}, latest via ${authority}); the recorded outcome is ${recorded ?? 'none — no frame that could settle a row established one'}`);
    }
    return settles;
  }

  /**
   * BUG-105 (4th clean-room verdict) — THE ONE DECISION: may THIS terminal frame
   * settle THIS task's row? Asked by both terminal-frame handlers, for a row that
   * exists and for one that does not, so the two orderings cannot drift apart.
   *
   * `rowState` is the row's status AT THE INSTANT THE FRAME ARRIVED, or `'absent'`
   * when this bridge has no row for the task — which is a state, not an exemption.
   *
   *  - `patch` (`task_updated`) is the engine's SPECIFIC, per-task word about that
   *    one task. The row-present handler applies it whatever the row said, so it
   *    settles unconditionally here too — including when the row is `'absent'`,
   *    which is what keeps "a terminal report marks the eventual row terminal, in
   *    either order" true.
   *  - `notification` (`task_notification`) is the weaker frame, and the 6th
   *    clean-room verdict is about WHY it is weaker. The previous round drew the
   *    line at the frame's TYPE — patches establish outcomes, notifications never
   *    do — and that line is wrong, because for a `local_bash`/tool task this
   *    notification is the ONLY terminal frame the CLI ever emits (BUG-030). Making
   *    every notification establish nothing throws away the only verdict those
   *    tasks ever get: a row-less `status:"completed"` left just the WITHDRAWABLE
   *    liveness veto behind, a later `task_started` withdrew it, and a task the
   *    engine had positively reported FINISHED was re-admitted as live background
   *    work (reproduced live: `snap2.running = ['bashDone','bashChild']`).
   *
   *    The line is what the frame SAYS, not what kind of frame it is:
   *
   *      SELF-REACHED ENDINGS — `status:"completed"` / `"failed"` (the SDK's
   *      `SDKTaskNotificationMessage.status` union is exactly
   *      `'completed' | 'failed' | 'stopped'`; this bridge additionally maps a
   *      defensive `'error'` onto `failed`). Only the one task that reached that
   *      end can produce these, so they ARE the engine's per-task verdict and are
   *      treated exactly like a patch.
   *
   *      ENDINGS IMPOSED FROM OUTSIDE — everything this bridge maps to `killed`:
   *      raw `"stopped"` and the defensive `"killed"` alias. `"stopped"` is
   *      genuinely ambiguous at the frame — the SDK documents it BOTH as the
   *      per-task answer to a `stop_task` request AND as what a SIGTERM'd CLI
   *      emits for EVERY still-open task on its way out (probe-verified, v2.1.220)
   *      — and nothing in the frame distinguishes the two. So it is read as the
   *      blanket, and a blanket ESTABLISHES NOTHING AND SETTLES NOTHING.
   *
   * BUG-105 (7th clean-room verdict) — AND "NOTHING" MEANS NOTHING, ROW OR NO ROW.
   * The 6th round wrote that sentence but implemented a WEAKER one: the blanket was
   * demoted only where it had no row to land on, and a row this bridge held RUNNING
   * was read as "evidence the teardown is about live work of ours" and let the frame
   * through as a per-task `killed`. A running row is not evidence of that. At a real
   * teardown EVERY still-open task gets this frame, so the set of tasks with running
   * rows is exactly the set the blanket is least specific about — including a
   * foreground subagent whose ancestor is STILL LIVE on the engine's background
   * level, whose row was then settled, removed from the strip and written dead while
   * it worked (`ended=["killed"], rows=0`, measured live through the real server and
   * bridge). "Demoted" is not the same as "not a verdict": on an existing row the
   * demotion still wrote a death.
   *
   * So there is now ONE rule with no row-state arm: a blanket never establishes or
   * writes a per-task outcome. WHAT THEN HAPPENS AT A GENUINE TEARDOWN falls out of
   * the ordinary inference path, which is where honest recording already lives and
   * is already tested — the row stays `running`, the liveness veto below still
   * retires the task from the level (that part IS what the frame says: this task is
   * no longer live work the engine vouches for), and the row is settled and recorded
   * by whichever inference reaches it: the turn-end sweep (`unknown`, or `killed` on
   * an interrupt) or `#recordSessionEnd` (`cut` — "the process behind this went away
   * mid-flight"), each writing through `outcomes.record`, which is first-wins per
   * `agentId`, so a genuine teardown death is recorded EXACTLY ONCE. The recorded
   * cause changes from the blanket's `killed` to the inference's honest `cut`, which
   * is strictly more truthful: nothing in the frame said this task was killed.
   *
   *      THE TRADE, STATED. A GENUINE per-task `stop_task` result carries this same
   *      status, so this rule silences it too — a `stop_task`ed agent no longer
   *      records the engine's `killed`; it records the inference's `unknown`/`cut`
   *      at the next boundary that contains it, and is spared while a live ancestor
   *      holds it. The trade is right because the two are INDISTINGUISHABLE at the
   *      frame and the errors are not symmetric: reading a blanket as a stop kills
   *      live work and hides it from the strip mid-flight (the reported incident,
   *      twice), while reading a stop as a blanket costs a deferral and a less
   *      specific cause on work that really did end — no death is lost, only named
   *      less precisely. Distinguishing them needs evidence the frame does not carry
   *      (a `tool_use_id` correlation, or the CLI tagging the blanket); if the SDK
   *      ever adds one, this is the first thing to revisit.
   *
   *    Unknown statuses never reach here at all: the handler maps only these five
   *    onto a terminal kind, so a future status is not terminal rather than
   *    silently classified.
   *
   *  - AND A ROW-LESS NOTIFICATION IS STILL REFUSED ONCE THE TASK IS SETTLED. With
   *    a row present the demotion already says so — `rowState === 'running'` is
   *    false for a row some earlier frame ended, so a late notification cannot
   *    re-settle or reclassify it. `'absent'` needs the same question asked of the
   *    only place a row-less settlement is remembered, `#establishedOutcomes`; the
   *    map is therefore consulted here (before `#retireTask` writes to it) so that
   *    "already settled" means the same thing in both orderings. Without it,
   *    `task_updated completed` then `task_notification failed` with the row late
   *    would write a `failed` ledger row the row-present ordering would not — the
   *    exact parity break property (c) forbids.
   *
   * WHAT THIS MAKES UNREPRESENTABLE (no input reaches the state at all):
   *   - a blanket teardown becoming an engine-reported per-task death, in ANY row
   *     state. `status === 'killed' && authority === 'notification'` returns before
   *     `rowState` is consulted, and BOTH the outcome write (`#establishedOutcomes`,
   *     the only thing `task_started` applies to a late row) and the row write (both
   *     terminal-frame handlers are gated on `settles`) are downstream of it. There
   *     is no row state, no ordering and no ancestor arrangement that gets a blanket
   *     to either of the two places a per-task death can be written — which is what
   *     makes this one rule and not two agreeing ones;
   *   - a task the engine positively reported finished being resurrected: the
   *     verdict is now ESTABLISHED whichever frame type carried it, and
   *     `#withdrawLivenessVeto`'s single guard refuses to withdraw a veto an
   *     established outcome is behind;
   *   - a second, disagreeing outcome from a notification: it cannot reach the
   *     replacement clause, because an established outcome makes it non-settling;
   *   - a teardown death going UNRECORDED as the price of the above: nothing here
   *     can suppress a write, only decline to make one from this frame. The row is
   *     left exactly as a row with no report at all, which every inference path
   *     already handles, and `outcomes.record` is first-wins per `agentId`, so the
   *     recording is exactly-once by construction rather than by agreement between
   *     the frame path and the sweep.
   * WHAT REMAINS MERELY GUARDED (real inputs the rule handles by policy, not by
   * being impossible — the honest list, and the place to look first next time):
   *   - a genuine per-task `stop_task` result, row-less OR with a row. Deliberately
   *     indistinguishable-by-policy: see THE TRADE above. Its death is deferred to
   *     an inference and named `unknown`/`cut`, never dropped.
   *   - a task id REUSED by the engine after a per-task completion verdict. The
   *     re-announced lane can never be admitted as live, because "finished stays
   *     finished" is a statement about the id. Task ids are per-session unique in
   *     every frame stream observed here; if that ever changes this trade is the
   *     first thing to revisit.
   */
  #terminalFrameSettles(
    taskId: string,
    rowState: 'absent' | LiveAgent['status'],
    authority: 'patch' | 'notification',
    status: 'completed' | 'failed' | 'killed',
  ): boolean {
    if (authority === 'patch') return true;
    /*
     * THE BLANKET — ONE RULE, NOT TWO. `killed` here is this bridge's mapping of
     * the OUTSIDE-IMPOSED notification statuses (raw `"stopped"`, the defensive
     * `"killed"` alias), i.e. the teardown blanket. It is a statement about the
     * PROCESS going away, not a verdict about this task, so it establishes no
     * per-task outcome and settles no row — WHETHER OR NOT A ROW EXISTS.
     *
     * The 7th clean-room verdict is that "demoted" was not the same as "not a
     * verdict": the previous round returned `true` here whenever the row was
     * `running`, on the reading that a running row is evidence the teardown is
     * about live work of ours. It is not evidence of that at all — every
     * still-open task gets the same frame, including one whose ancestor is still
     * live on the engine's background level. That reading converted a blanket
     * into a per-task `killed`, settled the row, removed it from the strip and
     * cut off live work. The row's existence changes nothing about what the frame
     * SAYS, so it may not change what the frame is allowed to establish.
     */
    if (status === 'killed') return false;
    // Left: a SELF-REACHED ending (`completed`/`failed`) — the engine's per-task
    // verdict, treated exactly like a patch, except that it cannot re-settle or
    // reclassify a row some earlier frame already ended.
    if (rowState === 'running') return true;
    if (rowState !== 'absent') return false;
    // The row-less mirror of that same "already settled" state.
    return !this.#establishedOutcomes.has(taskId);
  }

  /**
   * BUG-105 (5th clean-room verdict) — THE ONE EXPRESSION OF "WHAT THE ENGINE'S
   * LEVEL SAYS IS LIVE": the last level frame MINUS the liveness veto. Both inputs
   * change independently and in either order (a level frame lands; a terminal frame
   * adds a veto; a re-announcement withdraws one), so the visible set is DERIVED on
   * every change rather than mutated in three places — which is what makes the
   * order the frames arrive in unable to change the answer.
   */
  #rebuildBackgroundLevel(): void {
    this.#backgroundTasks = new Map(
      [...this.#levelRaw].filter(([id]) => !this.#retiredTasks.has(id)),
    );
  }

  /**
   * BUG-105 (5th clean-room verdict) — A FRESH PER-TASK ANNOUNCEMENT WITHDRAWS A
   * VETO NO PER-TASK VERDICT IS BEHIND. Called from `task_started`, the engine's
   * positive statement that THIS task is live NOW.
   *
   * The guard is the whole rule: if the engine ESTABLISHED an outcome for this task
   * the veto stands, so a finished task is never resurrected — its row is settled
   * from `#establishedOutcomes` a few statements later in that same handler, and no
   * level frame can put it back among the live. Only a veto written by a frame that
   * could not settle a row — a session-wide teardown blanket for a task this bridge
   * held no running row for — is withdrawn, because such a frame was never a verdict
   * about this task and an announcement is strictly newer evidence than it.
   */
  #withdrawLivenessVeto(taskId: string): void {
    if (!this.#retiredTasks.has(taskId)) return;
    if (this.#establishedOutcomes.has(taskId)) return;
    this.#retiredTasks.delete(taskId);
    // The level frame that declared this task may have landed BEFORE the
    // announcement (the SDK documents the ordering as unspecified) and been
    // filtered by the veto that has just gone; re-derive so it is heard.
    this.#rebuildBackgroundLevel();
  }

  /**
   * FEAT-176 — a lane ended: snapshot the files it wrote, so a later foreign write
   * cannot erase them silently. This is STREAM BOOKKEEPING, not a hook: nothing the
   * CLI waits on (a stop, a permission decision) runs it. The spawn is deferred off
   * this frame's tick, detached and never awaited; every failure is a warning only.
   * Deduped per task for a few seconds (two terminal frames for one end), while a
   * revived task that ends again later gets a fresh snapshot.
   */
  #laneSnapshotAt = new Map<string, number>();
  #laneEnded(lanes: Array<{ taskId: string; status: string; a?: LiveAgent; optional?: boolean }>): void {
    try {
      const now = Date.now();
      const picked = lanes.filter(({ taskId, a }) => {
        if (!taskId || (a && a.kind === 'tool')) return false;
        const last = this.#laneSnapshotAt.get(taskId);
        if (last && now - last < 5000) return false;
        this.#laneSnapshotAt.set(taskId, now);
        return true;
      });
      if (!picked.length) return;
      if (this.#laneSnapshotAt.size > 2000) for (const [k, t] of this.#laneSnapshotAt) if (now - t > 60_000) this.#laneSnapshotAt.delete(k);
      const sid = this.sdkSessionId;
      const top = this.project.hostPath;
      const dir = sid && /^[A-Za-z0-9._-]+$/.test(sid) ? path.join(transcriptStoreRoot(), this.storeEncodedDir, sid, 'subagents') : null;
      const spec = {
        v: 1 as const,
        top,
        aliases: this.cwd && this.cwd !== top ? [{ from: this.cwd, to: top }] : [],
        stationSession: this.id,
        sdkSession: sid,
        lanes: picked.map(({ taskId, status, a, optional }) => ({
          laneId: taskId,
          source: 'claude-subagent',
          transcripts: dir && /^[A-Za-z0-9_-]+$/.test(taskId) ? [path.join(dir, `agent-${taskId}.jsonl`)] : [],
          ticket: a?.ticket ?? [],
          status,
          startedAt: a?.startedAt ?? null,
          endedAt: now,
          ...(optional ? { optional: true } : {}),
        })),
      };
      setImmediate(() => { spawnLaneSnapshot(spec); });
    } catch (e) {
      try { console.warn(`[orchard] lane snapshot skipped (FEAT-176, ignored): ${(e as Error).message}`); } catch { /* never throw from bookkeeping */ }
    }
  }

  #recordAgentEnd(a: LiveAgent, status: 'completed' | 'failed' | 'killed'): void {
    if (status === 'completed') return;
    // BUG-041: lastProviderError only ever holds TERMINAL causes now; an
    // advisory notice is quoted as context on a real failure, never as cause.
    const pe = this.lastProviderError;
    const ctx = !pe && this.#advisoryNotice ? ` (context, not cause: ${this.#advisoryNotice})` : '';
    /*
     * BUG-105 (3rd clean-room verdict) — SURFACE A DISAGREEMENT INSTEAD OF
     * QUIETLY RESOLVING IT. If the engine gave this task two different terminal
     * outcomes, the reader of this row is told, in the row itself. Honest limit:
     * this can only annotate a row written AFTER the conflict was observed — a
     * death already on the ledger when the second, disagreeing report arrives is
     * not rewritten (the ledger does not retract), and that conflict is visible
     * only in the server's warning.
     */
    const conflict = this.#conflictingTerminalReports.get(a.agentId);
    const conflictNote = conflict
      ? ` (the engine reported CONFLICTING terminal outcomes for this task — ${conflict.join(', then ')} — which usually means something upstream is wrong: a re-delivered stream, a reused task id, or a teardown blanket landing on a task that had already reported)`
      : '';
    this.#recordOutcome({
      agentId: a.agentId,
      row: a.kind === 'tool' ? 'tool' : 'agent',
      label: a.agentType,
      description: a.description,
      kind: pe ? 'provider-error' : status,
      detail: (pe
        ? `the engine reported this agent ${status}; the last failure it reported for the turn was ${pe.kind} (${pe.provider}): ${pe.detail}`
        : `the engine reported this agent ${status}${ctx}`) + conflictNote,
      providerError: pe,
    });
  }

  /**
   * The session itself is ending while work was in flight (a reap, a transport
   * death, a close mid-turn). Record the main turn and every still-running
   * agent, with the cause the AUTHORITY evidenced — a classified provider
   * error where one exists, otherwise `cut`, which is the honest name for
   * "the process behind this went away mid-flight and no result was recorded".
   * Never `completed`: nothing here proves anything finished.
   */
  #recordSessionEnd(reason: string): void {
    // FEAT-176: snapshot every still-running lane BEFORE the record guards below
    // (an adopted or suppressed session returns early there), in ONE child.
    this.#laneEnded([...this.#agents.values()].filter((a) => a.status === 'running').map((a) => ({ taskId: a.agentId, status: 'session-end', a })));
    // BUG-187 B3: a failed adoption tears down only this server's transport; the
    // CLI and its lanes keep running behind the broker — nothing here died.
    if (this.#suppressEndRecord || this.#adoptState === 'pending' || this.#adoptState === 'failed') return;
    if (!this.busy && ![...this.#agents.values()].some((a) => a.status === 'running')) return;
    const pe = this.lastProviderError;
    const kind: outcomes.OutcomeKind = pe ? 'provider-error' : 'cut';
    const ctx = !pe && this.#advisoryNotice ? ` (context, not cause: ${this.#advisoryNotice})` : '';
    const detail = pe
      ? `${reason}; the last failure the engine reported for this turn was ${pe.kind} (${pe.provider}): ${pe.detail}`
      : `${reason}${ctx}`;
    /*
     * BUG-041 — a session ending IS one host-level event. Every row it takes
     * down is written with the same timestamp and cluster id, so the ledger's
     * reporting surfaces present "the session was cut, taking main + N agents
     * with it" as ONE fact instead of N same-millisecond independent deaths.
     */
    const at = Date.now();
    const clusterId = `session-end-${at.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    if (this.busy) {
      this.#recordOutcome({ agentId: 'main', row: 'main', label: 'main', description: '', kind, detail, providerError: pe, clusterId, at });
    }
    for (const a of this.#agents.values()) {
      if (a.status !== 'running') continue;
      // BUG-041: a delivered final result is evidence of completion — the cut
      // ended the session, not this agent's already-finished work.
      if (this.#resultDelivered.has(a.agentId)) continue;
      this.#recordOutcome({
        agentId: a.agentId,
        row: a.kind === 'tool' ? 'tool' : 'agent',
        label: a.agentType,
        description: a.description,
        kind,
        detail,
        providerError: pe,
        clusterId,
        at,
      });
    }
  }

  /**
   * True when this session's CLI was launched to survive a server restart
   * (isolation "direct" with survival enabled). The server hands such sessions
   * OFF on shutdown instead of closing them — see handoff() and closeAllSessions.
   */
  get survivable(): boolean {
    return this.#survivalConfigured;
  }

  /**
   * BUG-033 — GROUND TRUTH about the process this session's `busy` claim rests
   * on, or an honest `'unknown'`. Available for isolation "direct" with
   * survival armed (the broker records the CLI's pid and deletes its status
   * file on the way out — see survival.ts `probe()`). Everything else answers
   * `'unknown'`: the SDK owns those children and exposes no pid, so there is
   * nothing to check and we must not pretend otherwise. `'unknown'` is why the
   * frameless window exists at all — it is the backstop where ground truth is
   * unavailable, never a substitute for it.
   */
  processProbe(): SurvivalProbe {
    if (this.#survivalHandle) return this.#survivalHandle.probe();
    if (this.#survivalConfigured) {
      return { state: 'unknown', detail: 'the session-host broker has not been spawned yet' };
    }
    return {
      state: 'unknown',
      detail: this.containerName
        ? 'this session runs inside a container — its CLI has no host pid to check'
        : 'this engine child is owned by the SDK and exposes no pid to check',
    };
  }

  /**
   * BUG-159 — is a BACKGROUND lane alive in this session right now? The engine's
   * own level (`#backgroundTasks`) plus the pre-level born tags (`#bgBornTasks`,
   * a `run_in_background` dispatch already known to be background before its
   * level frame lands). This is the SHIELD in the honest main-turn gate: it is
   * why a stuck woken `busy` on an always-alive direct CLI kept reading as a
   * running main turn. Reported to the authority via BridgeLike; the DECISION
   * stays in liveness.ts.
   */
  hasLiveBackgroundLane(): boolean {
    return this.#backgroundTasks.size > 0 || this.#bgBornTasks.size > 0;
  }

  /**
   * FEAT-154 (round 6) — is a background AGENT (a subagent, not a shell) alive in
   * this session right now? Same two owner sources as `hasLiveBackgroundLane()`,
   * restricted by the kind the owner already records for every lane
   * (`'agent' | 'tool'`). This is what the session list's "working" fact reads:
   * the user's definition is "actual running agents/subagents", so a background
   * `local_bash` — a dev server, a poll loop — keeps the process alive but does
   * NOT make the session read as working. (It is shown in the running strip
   * instead — see `levelOnlyLanes()`.)
   */
  hasLiveBackgroundAgent(): boolean {
    for (const k of this.#backgroundTasks.values()) if (k === 'agent') return true;
    for (const k of this.#bgBornTasks.values()) if (k === 'agent') return true;
    // A SendMessage-revived retired task is kept OUT of #backgroundTasks by
    // BUG-105 (the re-announced id stays vetoed), so neither loop above sees it —
    // yet it is live again until its own terminal frame or the TTL clears it. An
    // unexpired revived AGENT makes the session read as working exactly as a
    // level-listed agent does. But the sole writer (#revivedTasks.set in the
    // task_started handler) fires for ANY established-outcome id that is
    // re-announced, regardless of kind — so a settled background `local_bash`
    // (kind 'tool') that is re-announced lands there too. FEAT-154: a shell NEVER
    // counts toward working (it keeps the process alive but is not "an agent"), so
    // only agent-kind revivals count here; tool-kind revivals are shown in the
    // running strip (levelOnlyLanes) instead. The revival's #agents row (built in
    // the same task_started frame, before the #revivedTasks.set) carries the kind.
    // Gated by `live` in liveness.ts, so a dead process never resurrects it, and
    // the TTL means it cannot hold "working" forever.
    for (const id of this.#liveRevivedTasks()) {
      if (this.#agents.get(id)?.kind !== 'tool') return true;
    }
    return false;
  }

  /**
   * FEAT-154 (round 6) — background lanes the ENGINE'S LEVEL lists as live that
   * have no running `#agents` row. The shape this surfaces is an adopted bridge
   * (BUG-187 B1): its level is seeded from the broker's declarations, but the
   * lanes were born under the previous server, so no `task_started` ever built a
   * row — the session is kept alive by work the running strip could not show.
   * Owner-declared (the level), never inferred.
   */
  levelOnlyLanes(): { id: string; kind: 'agent' | 'tool'; description: string; since: number | null }[] {
    const out: { id: string; kind: 'agent' | 'tool'; description: string; since: number | null }[] = [];
    for (const [id, kind] of this.#backgroundTasks) {
      const row = this.#agents.get(id);
      if (row && row.status === 'running') continue; // already a strip row
      const meta = this.#levelMeta.get(id);
      out.push({ id, kind, description: meta?.description ?? '', since: meta?.since ?? null });
    }
    // A SendMessage-revived retired task is filtered out of #backgroundTasks by
    // BUG-105, so the loop above never emits it — but it is live background work
    // the user must still see in the running strip (its own row is settled, so
    // the strip's `liveAgents()` pass drops it too). Surface each unexpired
    // revival that has no live strip row, labelled with its REAL kind from its
    // settled #agents row (built in the same task_started frame). A revival may be
    // a tool-kind lane (a re-announced background `local_bash`); it belongs in the
    // strip like any background tool, but must NOT be mislabelled 'agent' — the
    // list's working fact (hasLiveBackgroundAgent) already excludes tool-kind
    // revivals per FEAT-154, and the strip would lie if a shell showed as an agent.
    const already = new Set(out.map((l) => l.id));
    for (const id of this.#liveRevivedTasks()) {
      if (already.has(id)) continue;
      const row = this.#agents.get(id);
      if (row && row.status === 'running') continue; // a live row already shows it
      out.push({
        id,
        kind: row?.kind ?? 'agent',
        description: row?.description ?? this.#levelMeta.get(id)?.description ?? '',
        since: row?.startedAt ?? this.#levelMeta.get(id)?.since ?? null,
      });
    }
    return out;
  }

  /**
   * FEAT-154 (round 6) — stop ONE background lane through the engine's own
   * `stop_task` control (the SDK's `Query.stopTask`). Refused for an id this
   * session does not currently list as running work, so a stale client cannot
   * aim it at anything else. The engine answers with a terminal
   * `task_notification`, which retires the lane through the normal path.
   */
  async stopTask(taskId: string): Promise<void> {
    if (this.closed) throw new Error('session is closed');
    const known = this.#backgroundTasks.has(taskId) || this.#bgBornTasks.has(taskId)
      || this.#agents.get(taskId)?.status === 'running';
    if (!known) throw new Error('that task is not running in this session');
    if (typeof this.#runtime.stopTask !== 'function') throw new Error('this engine cannot stop a single task');
    await this.#runtime.stopTask(taskId);
  }

  /**
   * BUG-178 — is THIS lane a background lane? TRI-STATE, and the third state is
   * the whole round-2 fix.
   *
   *  - `true`  — a background lane: the engine's background level
   *    (`#backgroundTasks`) or the pre-level born tags (`#bgBornTasks`, a
   *    `run_in_background:true` dispatch known background before its level frame).
   *  - `false` — a lane POSITIVELY known foreground: dispatched
   *    `run_in_background:false` and so tagged in `#fgBornTasks`. The main turn's
   *    next boundary is that lane finishing — this is the ONLY state that earns
   *    the dock chip's scary blocked-boundary copy.
   *  - `undefined` — the owner cannot yet say. The BIRTH WINDOW: a lane whose
   *    `task_started` has arrived but whose classifying frame has not (an
   *    SDK-default `Agent` omits `run_in_background`, so it is never born-tagged
   *    and is background only once the level frame lists it). Earlier this method
   *    could only return a concrete boolean, so an unclassified lane collapsed to
   *    `false` = foreground = the scary copy on a plain background fan-out (the
   *    round-2 defect). Now the birth window answers `undefined` and the snapshot
   *    OMITS `background`, so the chip degrades to its honest short-wait copy.
   *
   * NOTE the deliberate asymmetry with `hasMainThreadWork()`, which reads the
   * SAME background sets but treats unknown⇒foreground as SAFE (keep the turn
   * alive). For the chip unknown⇒foreground is DANGEROUS (it steers the user to a
   * destructive interrupt), so unknown must NOT collapse to foreground here — it
   * is a distinct answer.
   */
  isBackgroundLane(agentId: string): boolean | undefined {
    if (this.#backgroundTasks.has(agentId) || this.#bgBornTasks.has(agentId)) return true;
    if (this.#fgBornTasks.has(agentId)) return false;
    return undefined;
  }

  /**
   * BUG-159 — is the MAIN THREAD doing work right now? An open main-thread tool
   * call (a long silent main Bash/test — the BUG-033 guard), or a running
   * FOREGROUND agent (a background lane is excluded — it is not the main turn).
   * TRUE keeps the running claim standing in the authority's alive branch.
   */
  hasMainThreadWork(): boolean {
    // BUG-159 (round 2, S3) — a turn the USER is awaiting (explicit send / first
    // prompt / autonomous nudge) is main-thread work in flight until its
    // `result`, even when momentarily frame-silent with no open tool call (API
    // backoff, long non-streamed generation, a slow prompt hook). Such a turn is
    // indistinguishable from a stuck woken `busy` on timing alone, so provenance
    // — not silence — is what keeps it from being downgraded. A SELF-WOKEN turn
    // (`#turnUserInitiated` false) is left to the silence gate, which is the
    // stuck-phantom shape it must catch.
    if (this.#turnUserInitiated && this.busy) return true;
    if (this.#openMainToolCalls.size > 0) return true;
    for (const a of this.#agents.values()) {
      if (a.status !== 'running') continue;
      if (this.#backgroundTasks.has(a.agentId) || this.#bgBornTasks.has(a.agentId)) continue;
      return true; // a foreground subagent is running → the main turn is in flight
    }
    return false;
  }

  /**
   * BUG-033 / ARCH-001 — is this session's claim to be RUNNING still true?
   *
   * A pure delegation to the single authority. The ordering that makes the
   * answer safe (dead process → dead now; alive process → LIVE however silent;
   * unknown → the frameless backstop, and even then `unknown`, not `dead`)
   * lives in `liveness.ts` and is shared with every other site that asks the
   * question. Nothing may be added to this body but the call: a local rung
   * here is exactly how the bridge site and the survivor site drifted apart.
   */
  livenessVerdict(now = Date.now()): Liveness {
    return livenessOfBridge(this, now);
  }

  /**
   * BUG-033 — drop a bridge whose turn cannot be running any more, ANNOUNCING
   * it. The fatal error goes out first and on its own: `close()` awaits `#pump`,
   * and a half-dead stream is precisely a pump that never settles, so its
   * `session-closed` may never arrive. The synchronous half of `close()`
   * (`closed`, `busy=false`, `sessions.delete`) does land immediately, which is
   * what makes the session drop out of /api/sessions and the UI settle.
   */
  reapAsZombie(verdict: { kind: string; reason: string }): void {
    if (this.closed) return;
    // Logged HERE, not at the call site: the sweep is not the only reaper —
    // the reattach gate drops corpses too, and both must leave a trace.
    console.warn(`[orchard] reaping zombie session ${this.id} (${verdict.kind}): ${verdict.reason}`);
    this.#emit({
      t: 'error',
      fatal: true,
      message:
        `this session is no longer running: ${verdict.reason}. ` +
        'Its turn ended without ever reporting a result, so the bridge has been dropped rather than left showing as running. ' +
        'Send your message again to resume the session from its transcript.',
    });
    void this.close(`zombie bridge reaped (${verdict.kind}): ${verdict.reason}`).catch(() => { /* pump may never settle — the error above is the record */ });
  }

  /** BUG-187 — this session's adoption state (`none` = spawned by this server). */
  get adoptState(): 'none' | 'pending' | 'adopted' | 'responder-only' | 'failed' {
    return this.#adoptState;
  }

  /**
   * BUG-187 S3/B4 — THE lifetime a CLOSE decision may act on. For a brokered
   * session that is the BROKER's answer (it owns the fact and holds its drain
   * on it); the bridge's filtered + TTL'd `workLifetime()` keeps serving rows
   * and stalls only. Missing evidence is `unknown`, never `no`. Non-brokered
   * sessions (container, survival off) keep the bridge as the owner.
   */
  async closeLifetime(): Promise<{ lifetime: 'yes' | 'unknown' | 'no'; source: string }> {
    if (this.#survivalHandle) {
      return brokerLifetimeForClose(this.#survivalHandle, {
        lastFrameAt: this.lastFrameAt,
        levelRawEmpty: this.#levelRaw.size === 0,
        // The CLI re-sends its level right behind the answer to a repeated
        // initialize, so an adopted session holds FIRST-HAND engine evidence
        // from after the attach — the fallback for a broker that declares nothing.
        levelSeenSinceAttach: this.#adoptStartedAt > 0 && this.#levelFrameAt >= this.#adoptStartedAt,
        revivedLive: this.#liveRevivedTasks().length > 0,
      });
    }
    if (this.#survivalConfigured) return { lifetime: 'unknown', source: 'the session-host broker has not been spawned yet' };
    const w = this.workLifetime();
    return { lifetime: w.outlivesTurn, source: `the bridge's view: ${w.detail}` };
  }

  /** BUG-187 B6 — the authoritative pending-approval list, with its completeness. */
  approvalsSnapshot(): { requestIds: string[]; complete: boolean } {
    return { requestIds: [...this.#approvals.keys()], complete: this.#approvalsComplete };
  }

  /** BUG-187 B6/I4 — tell the attached client which cards still exist. */
  emitApprovalsSnapshot(to?: EventSink): void {
    const snap = this.approvalsSnapshot();
    this.#emitTo(to, { t: 'approvals-snapshot', requestIds: snap.requestIds, complete: snap.complete });
  }

  /**
   * BUG-187 B1–B3 — finish an adoption: wait for the broker's hello, the
   * engine's answer to our initialize, and (protocol 2) the broker's reclaim.
   * Only all three make this server the broker's owner (it may then reap it).
   */
  async #completeAdoption(a: { st: HostStatus; proc: SpawnedProcessLike; handle: AttachHandle }): Promise<void> {
    const st = a.st;
    let transportGone = false;
    a.proc.once('exit', () => { transportGone = true; });
    const label = `broker pid ${st.hostPid} (CLI pid ${st.claudePid ?? '?'}, session ${this.id})`;
    const hello = await a.handle.broker.hello;
    this.#brokerProtocol = hello?.protocol ?? 0;
    if (hello && !hello.accepted) return this.#adoptionFailed(`${label}: another client already holds the broker (${hello.reason ?? 'hello accepted:false'})`);
    if (!hello && transportGone) return this.#adoptionFailed(`${label}: the broker socket closed before its hello`);
    /*
     * A broker whose CLI input is already ended cannot forward our initialize,
     * so it answers with `reclaim ok:false stdin-ended` at once (H6). Nothing
     * this server writes can reach that CLI any more: the session mirrors it,
     * responder-only in name, until it exits on the old drain's schedule.
     */
    const stdinEnded = a.handle.broker.reclaim.then((r) => (r && !r.ok && r.reason === 'stdin-ended' ? 'stdin-ended' as const : new Promise<never>(() => {})));
    const init = this.#runtime.initOutcome
      ? await Promise.race([
          this.#runtime.initOutcome(),
          stdinEnded,
          new Promise<null>((r) => setTimeout(() => r(null), 30_000).unref?.()),
        ])
      : null;
    if (this.closed) return;
    if (init === 'stdin-ended') {
      this.#adoptState = 'responder-only';
      this.#adoptWhy = 'the broker had already ended the CLI\'s input (an earlier drain committed), so nothing can be answered or sent — the session mirrors the CLI until it exits on that drain\'s schedule';
      this.#approvalsComplete = true;
      console.log(`[orchard] BUG-187: ${this.#adoptState} ${label} — ${this.#adoptWhy}`);
      this.#emit({ t: 'status', status: `re-attached to the surviving session (${this.#adoptState}): ${this.#adoptWhy}` });
      this.emitApprovalsSnapshot();
      return;
    }
    /*
     * BUG-187 round 2 — an OLDER broker (no hello) whose engine cannot be
     * re-initialized has no request floor of its own, so leaving it would be the
     * incident again (a CLI held with nobody able to answer it). Stop it cleanly
     * — the graceful reap — and say so; never leave it silent.
     */
    const oldBroker = !hello;
    if (!init) return this.#adoptionFailed(`${label}: the engine never answered the re-initialize`, { reapOld: oldBroker });
    if (!init.ok) return this.#adoptionFailed(`${label}: the re-initialize failed (${init.error ?? 'unknown error'})`, { reapOld: oldBroker });
    const protocol = hello?.protocol ?? 0;
    if (protocol >= 2) {
      if (init.adoptOutcome === 'hooks-not-applied') {
        // The broker's own floor keeps answering; this server must not pose as the responder.
        return this.#adoptionFailed(`${label}: the engine did not apply this server's hooks (hooks_applied ${String(init.hooksApplied)}) — leaving the broker to its own request floor`);
      }
      const rc = await Promise.race([a.handle.broker.reclaim, new Promise<null>((r) => setTimeout(() => r(null), 5_000).unref?.())]);
      if (this.closed) return;
      if (rc?.ok) {
        a.handle.confirmAdoption();
        this.#adoptState = 'adopted';
        this.#adoptWhy = 'the broker reclaimed its CLI for this server (any earlier drain was cancelled)';
      } else {
        this.#adoptState = 'responder-only';
        this.#adoptWhy = `the broker declined the reclaim (${rc?.reason ?? 'no reclaim answer'}) — answering requests only; the broker's own drain decides its end`;
      }
    } else if (init.adoptOutcome === 'hooks-not-applied') {
      this.#adoptState = 'responder-only';
      a.handle.enableClientFloor?.();
      this.#adoptWhy = 'an older broker whose engine did not apply this server\'s hooks — responder-only, with the request floor run client-side';
    } else if (st.state === 'draining') {
      this.#adoptState = 'responder-only';
      this.#adoptWhy = 'an older broker that is already draining (it cannot be reclaimed) — answering requests until its drain completes';
    } else {
      a.handle.confirmAdoption();
      this.#adoptState = 'adopted';
      this.#adoptWhy = 'an older broker that was still running — adopted';
    }
    this.#approvalsComplete = true;
    console.log(`[orchard] BUG-187: ${this.#adoptState} ${label} — ${this.#adoptWhy}`);
    this.#emit({ t: 'status', status: `re-attached to the surviving session (${this.#adoptState}): ${this.#adoptWhy}` });
    this.emitApprovalsSnapshot();
    if (this.detached) this.#armDetachedClose();
  }

  /**
   * BUG-191 — is this session's send path gated by BUG-187 B2? True while an
   * adoption is `pending` or settled `responder-only`: the session does not own
   * its CLI, so a message may only go in under FEAT-065's gate and only with the
   * broker's positive acceptance (`sendGated`).
   */
  get adoptGated(): boolean {
    return this.#adoptState === 'pending' || this.#adoptState === 'responder-only';
  }

  /**
   * BUG-187 B2 / BUG-191 — the gate verdict for a message into an adopt-gated
   * session, decided ONCE from the broker's own record. A refusal carries the
   * `drain` payload the client's BUG-045 chip renders. Always `ok` for a
   * session that is not adopt-gated (its send path is the ordinary one).
   * This is preflight only — the broker's `deliver_ack` is the delivery fact.
   */
  sendGate(): { ok: true } | { ok: false; why: string; message: string; drain: AdoptDrainPayload } {
    const oldHost = this.#brokerProtocol !== null && this.#brokerProtocol < 2;
    if (!this.adoptGated && !oldHost) return { ok: true };
    let st: HostStatus | null = null;
    try { st = this.#survivalHandle ? (JSON.parse(fs.readFileSync(this.#survivalHandle.statusPath, 'utf8')) as HostStatus) : null; } catch { st = null; }
    const bg = typeof st?.backgroundLive === 'number' ? st.backgroundLive : 0;
    const refuse = (why: string) => {
      const heldSinceMs = st?.drainHeldSince ? Date.parse(st.drainHeldSince) : NaN;
      const drain: AdoptDrainPayload = {
        backgroundLive: bg,
        backgroundTaskIds: Array.isArray(st?.backgroundTaskIds) ? st!.backgroundTaskIds! : [],
        backgroundLifetime: (st?.backgroundLifetime as 'yes' | 'unknown' | 'no' | undefined) ?? null,
        drainHeldSince: st?.drainHeldSince ?? null,
        heldForMs: Number.isFinite(heldSinceMs) ? Math.max(0, Date.now() - heldSinceMs) : null,
        brokerState: st?.state ?? 'unknown',
        adoptState: this.#adoptState,
        why,
      };
      const message = this.#adoptState === 'adopted'
        ? `this session cannot take a new message yet (${why}) — your message is queued and sends itself when the session is free`
        : this.#adoptState === 'pending'
        ? `this session is re-attaching after a server restart and cannot take a new message yet (${why}) — your message is queued and sends itself when the session is free`
        : `this session is finishing an earlier server's work after a restart and cannot take a new message yet (${why}) — your message is queued and sends itself when the session is free`;
      return { ok: false as const, why, message, drain };
    };
    if (this.#adoptState === 'pending') return refuse('the re-attach is still completing');
    if (oldHost) {
      /*
       * BUG-191 round 2 (B5) — the broker's declared protocol decides, not the
       * adoption state. An older broker has no `deliver_ack`, so a message
       * written into it can be dropped with no signal (e.g. once its drain has
       * ended the CLI's input) — never acked, never written. When this server
       * OWNS it (`adopted`), refusing alone would strand the user behind a CLI
       * nothing will ever end, so the refusal also RETIRES it: a graceful reap
       * (its current turn and any live lane finish first — the broker's own
       * lifetime hold), after which the queued message resumes the session
       * from its transcript on a fresh CLI. `responder-only` is not ours to
       * end; its own drain is already under way.
       */
      if (this.#adoptState === 'adopted') {
        this.#retireOldHost();
        return refuse('it is held by an older session host that cannot confirm a delivery — that host is being retired once its current work finishes, and your message then resumes the session on a fresh CLI');
      }
      return refuse('it is held by an older session host that cannot confirm a delivery, so nothing is sent into it until it finishes');
    }
    if (!st) return refuse('the broker record is unreadable');
    if (st.acceptingInput === false) return refuse('the broker has already ended the CLI\'s input');
    if (st.midTurn !== false) return refuse('a turn is in flight');
    const deliverable = st.backgroundLifetime === 'yes' || (st.backgroundLifetime === 'unknown' && bg > 0);
    if (!deliverable) return refuse(`its background lifetime is ${st.backgroundLifetime ?? 'unknown'}, so its drain may commit at any moment`);
    return { ok: true };
  }

  /**
   * BUG-191 — deliver one user message into an adopt-gated session with the
   * broker's CORRELATED acceptance (H7 `deliver` → `deliver_ack`), on the same
   * socket the attach facade already owns (no second writer). Three outcomes:
   *  - `delivered`: the broker wrote the frame (`accepted:true`) — only now may
   *    the caller ack the client; the turn is opened here exactly as send() does;
   *  - `refused`: definitely NOT written (the gate, or `accepted:false`) — the
   *    caller refuses retryably and the client queues it;
   *  - `uncertain`: the envelope went out but no answer came (timeout / the
   *    socket closed) — the frame may or may not have reached the CLI, so the
   *    caller must NOT invite an automatic resend (the client judges it against
   *    the transcript, BUG-129's reconciliation).
   */
  async sendGated(prompt: string, attachments?: AttachmentRef[], uuid?: string): Promise<
    | { outcome: 'delivered'; uuid: string }
    | { outcome: 'refused'; message: string; drain: AdoptDrainPayload | undefined }
    | { outcome: 'uncertain'; message: string }
  > {
    if (this.closed) return { outcome: 'refused', message: 'session is closed', drain: undefined };
    { const hold = turnHoldOf(this.project); if (hold) return { outcome: 'refused', message: hold.message, drain: undefined }; } // FEAT-175
    const gate = this.sendGate();
    if (!gate.ok) return { outcome: 'refused', message: gate.message, drain: gate.drain };
    if (!this.adoptGated) {
      // Not gated (e.g. the adoption settled `adopted` since the caller checked): the ordinary path.
      try { const r = this.send(prompt, attachments, uuid); return { outcome: 'delivered', uuid: r.uuid }; }
      catch (err) { return { outcome: 'refused', message: (err as Error).message, drain: undefined }; }
    }
    const handle = this.#survivalHandle;
    if (!handle) return { outcome: 'refused', message: 'this session has no broker to deliver into', drain: undefined };
    const textB = this.#withBriefing(prompt);
    const text = textB.text;
    // BUG-278 — the identity for this gated delivery. The frame carries it to the
    // survivor host; a host/CLI that forwards the top-level `uuid` adopts it (the
    // ordinary path), and an older host that strips it leaves the CLI to mint its
    // own — the client then never matches this bubble and simply leaves it in
    // place (the sanctioned never-auto-remove fallback), never wiping it wrongly.
    const sendUuid = this.#resolveSendUuid(uuid);
    // FEAT-177: build content blocks (image/document/inlined-file). Throws loudly
    // for an engine that cannot take an image — caught below and returned as a refusal.
    let content: Array<Record<string, unknown>>;
    try {
      content = this.#attachmentContent(text, attachments) ?? [{ type: 'text', text }];
    } catch (err) { return { outcome: 'refused', message: (err as Error).message, drain: undefined }; }
    const r = await handle.broker.deliver({ role: 'user', content, uuid: sendUuid }, GATED_DELIVER_ACK_MS);
    if (r && !r.accepted) {
      const g = this.sendGate();
      return {
        outcome: 'refused',
        message: `this session could not take the message (${r.reason ?? 'the broker declined it'}) — it was NOT delivered; it stays queued and sends itself when the session is free`,
        drain: g.ok ? undefined : g.drain,
      };
    }
    if (!r) {
      return {
        outcome: 'uncertain',
        message: 'the session host did not confirm the delivery in time — the message may or may not have reached the session. It is not resent automatically; check the transcript before sending it again.',
      };
    }
    // Accepted: the CLI has the frame. Open the turn exactly as send() does.
    this.#reservedUnsent.delete(sendUuid); // BUG-302 — handed over (the broker accepted it)
    textB.delivered(); // BUG-257 r3 — accepted; an uncertain/refused delivery leaves answers unseen
    // BUG-159 round 8 — the broker saw this input first-hand (its `deliver`) and
    // declares the open on the stream; only a non-declaring older broker needs
    // this bridge's own owner told.
    // BUG-159 r9: ANONYMOUS here — a non-declaring (older) broker writes the uuid
    // inside `message`, not top-level, so the CLI cannot name it back. This is the
    // ONLY anonymous input in the code (every other stdin write carries a top-level
    // uuid). r11: the owner never settles it by inference — it reads busy until
    // QUIET (fail-busy, bounded); see turn-state.mjs.
    if (this.#turnOwner === 'local') this.#noteOwnInput(null);
    this.turnStartedAt = Date.now();
    this.#turnUserInitiated = true;
    this.lastFrameAt = Date.now();
    this.lastProviderError = null;
    this.#advisoryNotice = null;
    this.#interruptRequested = false;
    this.pushRunningSnapshot(true);
    this.#recorder?.recordUserPrompt(text, attachments, sendUuid);
    this.#lastUserMsgUuid = sendUuid; // FEAT-126 r10 — positional source anchor
    // FEAT-126 r24 — record the typed send O(1) at the chokepoint; the net reads
    // this store, not the horizon-bounded transcript.
    try { requests.recordSend(this.id, this.sdkSessionId, sendUuid, text); } catch { /* never take a turn down */ }
    return { outcome: 'delivered', uuid: sendUuid };
  }

  /**
   * BUG-191 round 2 (B5) — retire an ADOPTED older broker, once: the graceful
   * reap (SIGTERM → its drain: current turn, then its lifetime hold on live
   * lanes, then stdin EOF). This bridge stays attached as the responder while
   * it drains, so a permission the old CLI still asks is still answered.
   */
  #retireOldHost(): void {
    if (this.#oldHostRetiring || this.closed || !this.#survivalHandle) return;
    this.#oldHostRetiring = true;
    console.log(`[orchard] BUG-191: retiring older session host for session ${this.id} — it cannot confirm a delivery, and a message is waiting (graceful: its current turn and live lanes finish first; the message then resumes the session on a fresh CLI)`);
    this.#emit({ t: 'status', status: 'this session is held by an older session host that cannot confirm a delivery — it is being retired once its current work finishes; your message waits and then resumes the session on a fresh CLI' });
    try { this.#survivalHandle.reap(); } catch { /* gone */ }
  }

  #adoptionFailed(why: string, o: { reapOld?: boolean } = {}): void {
    if (this.#adoptState === 'failed') return;
    this.#adoptState = 'failed';
    this.#adoptWhy = why;
    this.#suppressEndRecord = true;
    const statusPath = this.#survivalHandle?.statusPath ?? null;
    if (o.reapOld && statusPath) {
      console.warn(`[orchard] BUG-187: adoption FAILED — ${why}. This is an OLDER broker with no request floor of its own, so it is stopped cleanly (graceful reap: its in-flight turn and live lanes drain first) rather than left holding a CLI nobody can answer.`);
      void this.close(`adoption failed: ${why}`).catch(() => {}).finally(() => { try { reapHost(statusPath); } catch { /* gone */ } });
      return;
    }
    console.warn(`[orchard] BUG-187: adoption FAILED — ${why}. Disposing this server's attachment WITHOUT reaping the broker.`);
    void this.close(`adoption failed: ${why}`).catch(() => {});
  }

  /**
   * Server is shutting down but must NOT kill this survivable session. Release
   * only server-local resources (timers, the event sink) and LEAVE the broker +
   * CLI running in their own scope, so the in-flight turn finishes and a
   * restarted server can re-adopt it. Deliberately does not touch `#q`/the broker.
   */
  handoff(): void {
    this.detached = true;
    this.#sinks.clear(); // server is going away; the broker + jsonl are the record
    if (this.#memTimer) { clearInterval(this.#memTimer); this.#memTimer = null; }
  }

  /**
   * BUG-255 r3 — a close() that THREW after it had begun tearing down (`closed` is set) can leave
   * the CLI running with no bridge to serve it. Finish the part that stops the process, idempotently
   * and without awaiting the pump (a half-dead stream may never settle): end the runtime (stdin EOF)
   * and reap the survival broker. Never used on an intact session — that one keeps serving.
   */
  reapAfterFailedClose(): void {
    if (!this.closed) return;
    sessions.delete(this.id);
    try { this.#runtime.close(); } catch { /* already ended */ }
    if (this.#survivalHandle) { try { this.#survivalHandle.reap(); } catch { /* broker already gone */ } }
    notifyAccountLaunch(this.sdkSessionId ?? this.resumeOf ?? null);
  }

  async close(reason = 'closed', opts: { resumable?: boolean } = {}): Promise<void> {
    if (this.closed) return;
    /*
     * FEAT-057 — RECORD BEFORE TEARING DOWN. This is the choke point every
     * death routes through (the reaper, the transport-failure path in `#run`,
     * a container kill, an explicit close mid-turn), and it is the last moment
     * at which the server still knows what was in flight. Recording here is
     * what makes a killed agent's outcome survive with NO orchestrator turn in
     * between: the ledger is on disk before the bridge stops existing.
     */
    this.#recordSessionEnd(`the session ended while work was in flight (${reason})`);
    this.closed = true;
    if (this.#turnTicker) { clearInterval(this.#turnTicker); this.#turnTicker = null; } // BUG-159 r10
    // BUG-253: closed before `system:init` — the first message's record must not stay "sending" in silence.
    if (this.#firstPromptHooks) {
      const h = this.#firstPromptHooks;
      this.#firstPromptHooks = null;
      try { h.onEndBeforeInit(reason); } catch (err) { console.error(`[orchard] BUG-253: first-message record (close) failed: ${(err as Error).message}`); }
    }
    this.busy = false;
    this.turnStartedAt = null; // BUG-033: a cleared busy clears its clock
    // Released here, not only at shutdown: the map used to retain every session
    // ever started for the life of the process.
    sessions.delete(this.id);
    // BUG-255 r2 — the launch is gone: the declared account fact for this session
    // changes (no running launch any more), so its owner re-publishes it.
    notifyAccountLaunch(this.sdkSessionId ?? this.resumeOf ?? null);
    // ARCH-022: the session is gone from the map, but its exec may still be draining a tool call — the
    // lease keeps the container protected until the authority proves none of its processes remain.
    if (this.#execId) drainLease(this.#execId);
    // FEAT-191 — a branch-flow lane holds this ticket's single writer slot + its host binding for the
    // life of the session; release both at lane end so the ticket can be re-opened or abandoned. This
    // does NOT remove the worktree (a lane ending is not a land/abandon). No-op for a legacy lane.
    if (this.#branchTicket) {
      try { releaseBranchLane(this.id, this.#branchTicket); }
      catch (err) { console.warn(`[orchard] FEAT-191: releaseBranchLane for ${this.#branchTicket} failed: ${err instanceof Error ? err.message : String(err)}`); }
      this.#branchTicket = null;
    }
    /*
     * BUG-034 — the empty snapshot, pushed SYNCHRONOUSLY. `close()` awaits the
     * pump below and a half-dead stream is precisely a pump that never settles
     * (see `reapAsZombie`), so anything published after the await may never go
     * out. This is the frame that empties a tab which lived through the cut,
     * and it carries the freshly-recorded outcomes that say why.
     */
    this.pushRunningSnapshot(true);
    if (this.#memTimer) { clearInterval(this.#memTimer); this.#memTimer = null; }
    if (this.#detachedCloseTimer) { clearTimeout(this.#detachedCloseTimer); this.#detachedCloseTimer = null; } // BUG-043
    // Fallback for a session that died before system:init ever arrived.
    this.#dropStaged('session closed');
    for (const [, p] of this.#approvals) p.resolve({ behavior: 'deny', message: 'session closed' });
    this.#approvals.clear();
    this.#runtime.close();
    /*
     * A genuine close must actually terminate a survivable CLI. The SDK's
     * transport teardown only DISCONNECTS the broker socket (so a mere
     * server-shutdown handoff leaves the CLI running); reaping the broker here
     * is what sends the CLI a graceful stdin-EOF so its current turn drains and
     * it exits. Idempotent and a no-op once the broker is already gone.
     */
    if (this.#survivalHandle) {
      try { this.#survivalHandle.reap(); } catch { /* broker already gone */ }
    }
    try {
      await this.#pump;
    } catch {
      /* pump errors already surfaced as events */
    }
    // Container sessions: the CLI inside normally exits on stdin EOF, but only
    // once its in-flight tool call returns. Killing the host-side `docker exec`
    // client does NOT reach into the container, so a tool that never returns
    // would strand the process. Sweep for it after a grace window; a no-op when
    // it already exited on its own (the common case).
    if (this.#execId) {
      const execId = this.#execId;
      const project = this.project;
      /*
       * BUG-157 (round 4) — this reap hard-kills the container exec, so it must NOT
       * fire while a tool call is still legitimately draining after the stdin-EOF
       * this close sent: the CLI exits only once its in-flight tool returns, and
       * that tool is a live process we can see. Round 3's reschedule keyed on
       * `lastFrameAt`, which FREEZES at close (`#runtime.close()` ends the message
       * stream) — so it was inert, degenerating to an unconditional 15s kill
       * (round-2 verify: chatty vs quiet both died at 15.3s, no differential). Key
       * on the CONTAINER PROCESS PROBE instead: while a tool-work process is alive,
       * reschedule (bounded); once the CLI is idle or gone, reap. This gives the
       * reschedule the real, ground-truthed differential it always claimed.
       */
      const MAX_REAP_ATTEMPTS = 8; // ~2 min of 15s rechecks past the first
      const attemptReap = (attempt: number): void => {
        if (attempt < MAX_REAP_ATTEMPTS) {
          const live = this.#probeContainerLiveness();
          if (!live.cliAlive) return; // the CLI already exited on EOF — nothing to reap
          if (live.workAlive) { setTimeout(() => attemptReap(attempt + 1), 15_000).unref(); return; }
        }
        try {
          const n = reapExec(project, execId);
          if (n > 0) console.warn(`[orchard] reaped ${n} stranded exec(s) for session ${this.id} in ${containerName(project.id)}`);
        } catch {
          /* container already gone — nothing to reap */
        }
      };
      setTimeout(() => attemptReap(0), 15_000).unref();
    }
    this.#emit({ t: 'session-closed', reason, ...(opts.resumable ? { resumable: true } : {}) });
  }

  /**
   * BUG-043 / ARCH-002 — DOES LIVE WORK EXIST HERE THAT OUTLIVES THIS TURN?
   *
   * The question `busy` was asked and could not answer. `busy` is TURN-scoped:
   * it goes false at `result` while a background subagent keeps working, so a
   * session with live background agents read as IDLE and a socket drop CLOSED
   * it — reaping the broker, whose unconditional SIGTERM landed 150s later and
   * killed the agent (measured 3/3, 150.1/149.2/150.0s; BUG-043's arm C).
   *
   * The answer comes from what the ENGINE declared, never from a local guess:
   *  - `backgroundLifetime: 'reported'` (Claude) — `background_tasks_changed` is
   *    a LEVEL: the ids in it are the background work alive right now, and an
   *    EMPTY level is a real negative, so both `yes` and `no` are evidenced.
   *  - `backgroundLifetime: 'absent'` — the engine says nothing. `no` is still
   *    returnable where NO unit of agent work was ever created in this CLI
   *    process (nothing exists, so nothing can outlive anything — an
   *    observation, not an inference); otherwise the honest answer is `unknown`
   *    and callers must state their bias rather than coerce it (ARCH-002).
   *
   * NOT a liveness verdict: this never claims a process is alive or dead —
   * `liveness.ts` remains the single authority for that (ARCH-001). It answers
   * the orthogonal lifetime question, which is precisely what nothing answered.
   */
  workLifetime(): WorkLifetime {
    const ids = [...this.#backgroundTasks.keys()];
    if (ids.length > 0) {
      return {
        outlivesTurn: 'yes',
        detail: `the engine reports ${ids.length} background task(s) still running (${ids.join(', ')})`,
        ids,
      };
    }
    /*
     * BUG-157 — a SendMessage-revived retired task is live work the level does
     * not carry (BUG-105 keeps a re-announced id retired, so `#backgroundTasks`
     * never lists it). Left out, the revival made the session MORE closeable
     * while it ran. Answer `unknown` (biased to detach, per ARCH-002 — a wrong
     * detach leaves a hand-closable CLI; a wrong close destroys running work) so
     * `releaseSocketSession` detaches and the fuse re-arms instead of reaping.
     */
    const revived = this.#liveRevivedTasks();
    if (revived.length > 0) {
      return {
        outlivesTurn: 'unknown',
        detail:
          `a retired background task was revived by SendMessage and is running again (${revived.join(', ')}) — ` +
          'the engine keeps a re-announced id out of its background level, so this work is not in the level',
        ids: revived,
      };
    }
    if (this.#runtime.capabilities.backgroundLifetime === 'reported') {
      /*
       * Pre-signal race (review finding 1): a background dispatch was OBSERVED
       * going out but the engine's level frame has not arrived yet (it lags the
       * `result` by seconds). The empty set is not yet authoritative — answer
       * `unknown` so the close decision detaches. Bounded: if no level frame
       * ever arrives (the dispatch was refused / ran foreground), the window
       * expires and the empty level is trusted again — no unbounded leak.
       */
      if (this.#bgDispatchAt != null && Date.now() - this.#bgDispatchAt < 120_000) {
        return {
          outlivesTurn: 'unknown',
          detail:
            'a background dispatch was observed ' +
            `${Math.round((Date.now() - this.#bgDispatchAt) / 1000)}s ago and the engine's ` +
            'background-task level has not reported since — the empty level is not authoritative yet',
          ids: [],
        };
      }
      return {
        outlivesTurn: 'no',
        detail: 'the engine reports no background task is running',
        ids: [],
      };
    }
    /*
     * `backgroundLifetime: 'absent'` (Codex today). The engine never says which
     * work outlives a turn, so the only honest evidence is the agent rows the
     * bridge itself tracks: a row still `running` is work the engine has not
     * settled and cannot classify — `unknown` (biased to detach; see the
     * releaseSocketSession comment). Once every row has settled there is no
     * evidence of any work at all, let alone work outliving the turn — and an
     * engine with no background-dispatch concept cannot have created any — so
     * the answer is `no`, and an idle session closes exactly as before this fix
     * (review finding 4: the earlier ever-started-work latch made `unknown`
     * PERMANENT for any codex session that ever ran an agent — a forever-leak,
     * removed in favour of this row-based evidence).
     */
    const running = [...this.#agents.values()].filter((a) => a.status === 'running');
    if (running.length > 0) {
      return {
        outlivesTurn: 'unknown',
        detail:
          `this engine does not report which work outlives a turn, and ${running.length} agent ` +
          `row(s) are still running (${running.map((a) => a.agentId).join(', ')})`,
        ids: running.map((a) => a.agentId),
      };
    }
    return {
      outlivesTurn: 'no',
      detail: 'this engine reports no background lifetime, and no agent work is running',
      ids: [],
    };
  }

  /**
   * BUG-157 — revived retired tasks (see `#revivedTasks`) still within their TTL,
   * i.e. work the engine re-announced as live and that has not reported a
   * terminal frame since. Prunes expired entries as it reads, so a revival the
   * engine silently abandoned cannot hold a session open past the TTL.
   */
  #liveRevivedTasks(): string[] {
    const now = Date.now();
    const live: string[] = [];
    for (const [id, at] of this.#revivedTasks) {
      if (now - at < REVIVED_TASK_TTL_MS) live.push(id);
      else this.#revivedTasks.delete(id);
    }
    return live;
  }

  /**
   * BUG-157 (round 4) — CONTAINER GROUND TRUTH. `docker exec`-scan the container
   * for processes tagged with this session's `#execId` and classify: is anything
   * tagged alive (the CLI), and is a tool SHELL (or a descendant of one) running
   * (a genuine tool call in flight). This replaces round-3's frame-staleness bound,
   * which reaped a live subagent sitting in a long silent Bash call because such a
   * call emits no frame for its whole duration (round-2 adversarial verify: a 7-min
   * call went −121.7s past the 300s bound). The process is the truth the frames
   * could not carry. A blocking `docker exec` (~tens of ms) is why this lives OUT
   * of `processProbe()` (which liveness/health poll on a hot path) and is called
   * ONLY from the low-frequency detached-close fuse and the post-close reap.
   * Returns `cliAlive:false` when the container/CLI is gone (crash, OOM, removal).
   */
  #probeContainerLiveness(): ContainerLiveness {
    if (!this.containerName || !this.#execId) return { cliAlive: false, workAlive: false, procCount: 0 };
    try {
      return probeContainerLiveness(this.project, this.#execId);
    } catch {
      // A probe error must not manufacture a close (bias-to-keep, ARCH-002) nor a
      // leak (the fuse also consults processProbe's dead state). Treat as CLI up,
      // work up — the safe answer that neither reaps nor commits a close.
      return { cliAlive: true, workAlive: true, procCount: -1 };
    }
  }

  /**
   * BUG-157 — the POSITIVE quiet signal a CONTAINER close requires, now backed by
   * container ground truth instead of a timeout. A `direct` session is governed by
   * the survival-handle probe and needs no extra gate, so this is vacuously true
   * there. A container has no host-side broker, so before it closes it must see
   * BOTH: no frame for `CONTAINER_QUIET_TO_CLOSE_MS` (a session actively streaming
   * frames — e.g. a woken turn's `init`/stream events, or a subagent between tool
   * calls — is not quiet) AND no live tool-work process in the container (a
   * subagent mid-Bash-call, however silent, has one). Together they make the two
   * failure modes disjoint: genuinely-live silent work is kept by the process
   * signal for any duration, and a merely-stuck row is closed once the CLI is idle.
   */
  #containerQuietToClose(live: ContainerLiveness, now = Date.now()): boolean {
    if (!this.containerName) return true;
    if (now - this.lastFrameAt < CONTAINER_QUIET_TO_CLOSE_MS) return false;
    return !live.workAlive;
  }

  /**
   * BUG-157 — `init` OPENS a foreground turn, so `busy` must be true for its
   * duration even when the CLI STARTED the turn itself: a task-notification-woken
   * surfacing turn emits a FRESH `init` (BUG-043 finding 5, probed on the real
   * CLI). `busy` was set at only two sites — `start()` and `send()` — so a
   * self-started turn left it false, which is exactly the `!this.busy`
   * precondition the detached-close fuse required to fire mid-turn. Driving it
   * from `init` removes that precondition for woken turns; `result` clears it
   * exactly as before, closing the turn.
   *
   * DELIBERATELY DRIVEN ONLY FROM `init`, not from mid-turn assistant/stream
   * frames. A trailing main-thread frame can arrive AFTER a turn's `result`
   * (observed via verify-detach: pinning on those frames re-set `busy` after the
   * boundary, so the fuse armed at `result` bailed on `!this.busy` and the
   * detached session NEVER self-closed — a leak). `init` is the unambiguous
   * turn-OPEN signal and cannot trail its own `result`. A woken turn that somehow
   * emitted no `init` is still covered downstream: a live tool call keeps a
   * container process alive, and the container quiet gate (frame silence + the
   * process probe) will not close while that work runs.
   */
  #onTurnOpened(d: TurnDeclaration): void {
    if (this.closed) return;
    // BUG-159 (round 2): a SELF-WOKEN turn is not (yet) user-awaited — exactly the
    // stuck-woken-`busy` shape the honest-main-turn gate must be able to
    // downgrade. An input-opened turn keeps what send()/start() marked.
    if (d.openedBy !== 'input' && this.#inputsSent <= this.#inputsAcked) this.#turnUserInitiated = false;
    if (this.turnStartedAt == null) {
      const since = d.since ? Date.parse(d.since) : NaN;
      this.turnStartedAt = Number.isFinite(since) ? since : Date.now();
    }
    // BUG-034 — the running SET changed the instant the turn became live; a
    // detached session's #emit is a no-op, so this only reaches an attached tab.
    this.pushRunningSnapshot(true);
  }

  #recomputeBusy(): void {
    if (this.closed) { this.busy = false; return; }
    this.busy = this.#turnOpen || this.#inputsSent > this.#inputsAcked;
  }

  /**
   * BUG-159 round 8 — apply the turn OWNER's declaration (the broker's in-band
   * `orchard_turn_state` line, or this bridge's own tracker). The ONLY place the
   * turn opens or closes for this session.
   */
  #applyTurnDeclaration(d: TurnDeclaration): void {
    if (this.closed) return;
    if (this.#turnOwner === 'broker' && Number.isFinite(d.inputSeq)) this.#inputsAcked = Math.max(this.#inputsAcked, d.inputSeq);
    /*
     * BUG-159 r9 — a `result` the owner says does NOT end the turn. STALE: it
     * answers an input already answered/closed (a late result after the CLI's
     * idle closed its turn, or a duplicate) — dropped, no turn-end. PARTIAL: it
     * answers one input while another of ours is still unanswered — the turn the
     * user waits on goes on; only its cost is kept (the closing result carries the rest).
     */
    if (d.cause === 'result-stale' || d.cause === 'result-partial') {
      const r = this.#pendingResult;
      this.#pendingResult = null;
      if (d.cause === 'result-partial' && r && typeof r.total_cost_usd === 'number') this.totalCostUsd += r.total_cost_usd;
      // BUG-159 r11: a partial result is kept (cost already counted) — if the turn
      // then closes by QUIET with that result as the CLI's last word (an input it
      // could not name was pending), it IS the turn's outcome (its error included).
      if (d.cause === 'result-partial' && r) this.#partialResult = r;
      this.#recomputeBusy();
      return;
    }
    const was = this.#turnOpen;
    this.#turnOpen = d.midTurn === true;
    this.#recomputeBusy();
    if (!was && this.#turnOpen) { this.#pendingResult = null; this.#partialResult = null; this.#onTurnOpened(d); }
    const closedNow = was && !this.#turnOpen;
    const resultClose = !this.#turnOpen && d.closedBy === 'result' && this.#pendingResult != null;
    if (closedNow || resultClose) {
      const partial = this.#partialResult;
      this.#partialResult = null;
      const fromPartial = this.#pendingResult == null && partial != null && d.closedBy === 'quiet' && d.lastEnd === 'result'
        ? { ...partial, total_cost_usd: undefined } // its cost was counted when it arrived
        : null;
      const m = this.#pendingResult ?? fromPartial ?? {
        type: 'result',
        subtype: 'ended-without-result',
        is_error: this.lastProviderError != null,
        // the CLI declared itself idle (or the owner otherwise closed the turn) without a `result`
        terminal_reason: d.closedBy === 'idle' ? 'idle-without-result' : (d.closedBy ?? 'closed'),
      };
      this.#pendingResult = null;
      this.#finishTurn(m);
    }
  }

  /**
   * BUG-159 r10 — the owner when it is this bridge: created once, with the
   * producer's declared shape (codex answers strictly in order: `serial`), and
   * its QUIET liveness fallback evaluated on a clock and applied like any close.
   */
  #localTracker(seed?: { midTurn?: boolean; since?: string | null }, shape?: { requireCorrelation?: boolean }): TurnTracker {
    if (this.#tracker) return this.#tracker;
    const quietMs = Number(process.env.CLAUDE_STATION_TURN_QUIET_MS ?? DEFAULT_QUIET_MS);
    const t = createTurnTracker(seed ?? {}, { ...(shape ?? {}), quietMs, serial: this.effective.provider === 'openai' });
    this.#tracker = t;
    this.#turnTicker = setInterval(() => {
      if (this.closed) return;
      const c = t.tick();
      if (isDeclarable(c)) this.#applyTurnDeclaration(t.declaration(c!.cause));
    }, Math.max(50, Math.min(1000, Math.floor(quietMs / 4))));
    this.#turnTicker.unref?.();
    return t;
  }
  #turnTicker: ReturnType<typeof setInterval> | null = null;

  /** BUG-159 round 8 — this bridge handed the CLI an input (a fresh turn or an interject). */
  #noteOwnInput(uuid: string | null): void {
    if (this.#turnOwner === 'local') {
      const t = this.#localTracker();
      t.noteInput({ uuid });
      this.#applyTurnDeclaration(t.declaration('input'));
      return;
    }
    this.#inputsSent += 1;
    this.#recomputeBusy();
  }

  /**
   * BUG-043 — the close-on-detach fuse, made lifetime-aware and BOUNDED.
   *
   * A detached session that has finished its turn should close (that is what
   * keeps detach from leaking CLIs), but only once nothing survives the turn.
   * This is a re-checking LOOP, not a one-shot (review finding 3): while the
   * lifetime is `yes`/`unknown` the fuse declines to close and re-arms, so a
   * lost `background_tasks_changed` empty-level frame, a stuck task id, or an
   * `unknown` that never resolves can not hold the session open past its
   * process's actual life — every recheck also consults the GROUND TRUTH probe
   * (the session's survival-handle rung of the liveness authority; nothing is
   * re-derived here), and a dead process closes immediately whatever the
   * lifetime claim says: a dead CLI cannot be running background work. A LIVE
   * process with a `yes`/`unknown` lifetime stays open indefinitely, on
   * purpose — reaping live work on a stale claim is this ticket's defect.
   */
  #armDetachedClose(delayMs = 3_000): void {
    if (this.#detachedCloseTimer || this.closed) return;
    this.#detachedCloseTimer = setTimeout(() => {
      this.#detachedCloseTimer = null;
      if (!this.detached || this.busy || this.closed) return;
      const lifetime = this.workLifetime();
      /*
       * BUG-157 (round 4) — a CONTAINER close is decided by CONTAINER GROUND TRUTH,
       * not by the frame-timing guess round 3 used (which reaped a live subagent in
       * a long silent Bash call). One `docker exec` process probe per tick:
       *   - CLI gone (crash / OOM / container removed) → close now, whatever the
       *     lifetime CLAIM says (a dead CLI is not running background work).
       *   - CLI up, but frame-quiet AND no live tool-work process → the work is
       *     genuinely done; close. This OVERRIDES an `unknown` lifetime (a revival
       *     or a pre-signal-window dispatch that never resolved) because the process
       *     is the truth the guess only approximates. It still defers to an explicit
       *     `yes` level, the one case a future CLI could assert live background work
       *     the process scan might miss (ARCH-015: today's CLI never emits a level).
       *   - otherwise a live tool process (or an unquiet stream) is in flight → hold
       *     open and re-check. A genuinely-live silent tool call is kept for ANY
       *     duration, which is the data loss this ticket exists to stop.
       */
      if (this.containerName) {
        const live = this.#probeContainerLiveness();
        if (!live.cliAlive) {
          void this.close('finished while detached (the container CLI is gone)');
          return;
        }
        if (lifetime.outlivesTurn !== 'yes' && this.#containerQuietToClose(live)) {
          void this.close('finished while detached (container quiet, no live tool-work process)');
          return;
        }
        this.#armDetachedClose(30_000);
        return;
      }
      /*
       * BUG-187 B4 — a BROKERED session's close is decided by the BROKER's
       * lifetime (it owns the fact; the bridge's view is filtered by BUG-105's
       * veto and BUG-157's TTL, and the two disagreeing is exactly how the
       * incident closed a session whose broker then held its CLI forever with
       * nobody to answer it). Unknown or yes → keep; only the broker's `no`, or
       * a dead process, closes. The decision is journaled either way it closes.
       */
      if (this.#survivalHandle) {
        void this.closeLifetime().then((cl) => {
          if (!this.detached || this.busy || this.closed) return;
          if (cl.lifetime === 'no') {
            console.log(`[orchard] detached session ${this.id} closing: the broker's lifetime is no (${cl.source}); the bridge's own view was ${lifetime.outlivesTurn}`);
            void this.close('finished while detached');
            return;
          }
          if (this.processProbe().state === 'dead') {
            console.log(`[orchard] detached session ${this.id} closing: its process is gone (broker lifetime was ${cl.lifetime}: ${cl.source})`);
            void this.close(`finished while detached (work lifetime was ${cl.lifetime}, but the process is gone)`);
            return;
          }
          if (lifetime.outlivesTurn === 'no' && !this.#fuseKeptLogged) {
            this.#fuseKeptLogged = true;
            console.log(`[orchard] detached session ${this.id} kept open: the bridge's view says no work outlives the turn, but the broker says ${cl.lifetime} (${cl.source}) — the broker decides`);
          }
          this.#armDetachedClose(30_000);
        });
        return;
      }
      // `direct` — the survival-handle probe is this session's ground truth and is
      // unchanged by round 4 (#containerQuietToClose is vacuously true here).
      if (lifetime.outlivesTurn === 'no') {
        void this.close('finished while detached');
        return;
      }
      if (this.processProbe().state === 'dead') {
        void this.close(`finished while detached (work lifetime was ${lifetime.outlivesTurn}, but the process is gone)`);
        return;
      }
      this.#armDetachedClose(30_000);
    }, delayMs);
  }

  liveAgents(): LiveAgent[] {
    return [...this.#agents.values()];
  }

  /**
   * BUG-046 — a LIVE PROCESS SIGNAL for one agent row, or null when none
   * exists. Consumed by the stall judgment (`running-set.ts` → `stalls.ts`):
   * a row the engine's background-task level still lists is vouched for by the
   * engine itself and is never marked stalled, however silent its frames are —
   * the level has REPLACE semantics (every frame supersedes the whole set), so
   * a task that dies is removed by the engine's next level frame. Rows the
   * level does not list have no per-row process signal (the engine exposes no
   * pid for them), and the honest answer is null: the judgment then rests on
   * frame-progress evidence alone. NOT a liveness verdict (ARCH-001): this
   * reports what the engine SAID, and never claims a process is alive or dead.
   */
  stallSignalFor(agentId: string): { live: boolean; detail: string } | null {
    if (this.#backgroundTasks.has(agentId)) {
      return {
        live: true,
        detail: `the engine's background-task level currently lists this task as running`,
      };
    }
    // BUG-068: a lane born from a run_in_background dispatch is a background lane
    // even before the level lists it — vouch for it so the stall detector does
    // not flag the seconds-long pre-level window as a silent death.
    if (this.#bgBornTasks.has(agentId)) {
      return {
        live: true,
        detail: `this task was dispatched with run_in_background; the engine's background-task level has not listed it yet`,
      };
    }
    return null;
  }

  /**
   * ARCH-003 — is THIS lane's OWNER a background AGENT that is live right now?
   *
   * The turn-end `result` sweep spares a live background agent's own lane, but it
   * must ALSO not fabricate a death for that agent's FOREGROUND child bash — a
   * separate task id, a `kind:'tool'` row. Its owner is on the frames the bridge
   * already parses: the assistant frame that issued the child's tool_use carries
   * the agent's `parent_tool_use_id`, which `case 'assistant'` resolves and stores
   * (`#toolUseOwner`) and `task_started` stamps onto `LiveAgent.owner`. So the
   * sweep no longer asks the GLOBAL "is ANY background agent live" (which
   * over-suppressed: a genuine MAIN-THREAD orphan's honest death was swallowed
   * whenever any background agent happened to be live) — it asks this, per row.
   *
   * `owner` null ⇒ the main thread issued the call ⇒ NOT a background child ⇒
   * never spared here (its death is recorded honestly). A non-null owner is
   * checked against the AUTHORITATIVE background sources, not `#agents`:
   *  - `#backgroundTasks` — the engine's `background_tasks_changed` LEVEL frame
   *    (REPLACE semantics, so membership == running right now), carrying each
   *    task's kind. Closes the two `#agents`-invisible shapes: a resume/re-attach
   *    agent the level lists with NO `task_started` row, and a `skip_transcript`
   *    `task_started` that returns before the row exists.
   *  - `#bgBornTasks` — a `run_in_background` dispatch KNOWN to be an agent before
   *    the level lists it (BUG-068). A born lane always has an `#agents` row (its
   *    `task_started` created it), so its liveness IS that row still running: a
   *    retired born agent is not a live parent (the RETIRED anti-over-suppression
   *    case).
   *
   * A background BASH (`kind:'tool'`) is a sibling LEAF, never an owner, so it
   * never licenses suppression (the BUG-096 first-fix BROKEN verdict). NOT an
   * ARCH-001 liveness verdict: like `workLifetime` this reports the
   * background-WORK membership the engine declared (ARCH-002), never a process
   * up/down claim — `liveness.ts` owns that. The re-attach shape (owner resolves
   * to no KNOWN task id at all) is handled by the caller's degrade, not here.
   */
  #ownerIsLiveBackgroundAgent(owner: string | null | undefined): boolean {
    if (!owner) return false;
    if (this.#backgroundTasks.get(owner) === 'agent') return true;
    if (this.#bgBornTasks.get(owner) === 'agent') {
      const row = this.#agents.get(owner);
      if (row && row.status === 'running') return true;
    }
    return false;
  }

  /**
   * ARCH-003 — the re-attach DEGRADE. When the bridge missed a background agent's
   * `task_started` (a resume/re-attach mid-stream), its child bash's owner is the
   * raw `parent_tool_use_id` fallback from `#agentIdFor` — a tool_use id that maps
   * to no KNOWN task id. `#ownerIsLiveBackgroundAgent` cannot confirm it, but the
   * NON-NULL owner still proves this row is a SUBAGENT's child, not a main-thread
   * orphan — and on real CLI frames a `local_bash` task row for a subagent-issued
   * bash only ever comes from a BACKGROUND agent (a foreground subagent's bash
   * gets no task row at all). So an owner that resolves to nothing we track is
   * spared rather than fabricated — the honest-by-omission side (outcomes.ts
   * 19-25). A main-thread owner is null and never reaches here.
   */
  #ownerIsUntrackedSubagent(owner: string | null | undefined): boolean {
    if (!owner) return false;
    return !this.#agents.has(owner)
      && !this.#backgroundTasks.has(owner)
      && !this.#bgBornTasks.has(owner);
  }

  /**
   * ARCH-003 — THE EVIDENCE FOR RECLAIMING AN OPEN TOOL-CALL RECORD, asked at every
   * turn boundary. This is the fix for the 5th clean-room verdict, and it is
   * deliberately not a sixth repair of a signal route.
   *
   * All five leak verdicts on this surface were one shape: an OPEN record's only route
   * to reclamation was a SIGNAL that might never arrive — the call's `tool_result`
   * (discarded when it preceded its own issue frame), the owner's terminal frame
   * (`ownerEnded`, missed on a re-attach or simply never emitted), the id being
   * re-issued (ids are unique, so it never is). The 5th verdict found one more:
   * `ended` > `reap` > `issued` opens a record for a call that is ALREADY OVER, and
   * every end signal for it is already spent.
   *
   * So this predicate is LEVEL-TRIGGERED, not edge-triggered: it does not care WHETHER
   * or WHEN any frame arrived, only whether the call could still be in flight RIGHT
   * NOW. Two positive sources, both already maintained here:
   *  - THE CALL'S OWN LANE IS TERMINAL. `#agents` is keyed by task id, so the caller
   *    passes a set of the tool_use ids of lanes that are no longer running. A
   *    terminal lane's call is over by definition — and the sweep only ever consults
   *    ownership for a lane that is STILL RUNNING, so removing it cannot change a
   *    verdict.
   *  - THE OWNER IS NO LONGER LIVE. An agent that is not running has no open calls.
   *    Liveness is the union of every source that could still vouch for it (the
   *    engine's background level, the pre-level born tags, a `running` `#agents` row),
   *    so a background agent that merely dropped out of one level frame while its row
   *    still runs is NOT reclaimed — evidence must be positive.
   *
   * ABSENCE OF KNOWLEDGE IS NEVER EVIDENCE. An owner the bridge has never observed is
   * the re-attach degrade: `#ownerIsUntrackedSubagent` SPARES its child, so reclaiming
   * its record would convert a spared child into a FABRICATED death — property (b),
   * the thing that must never be traded for a bound. Untracked ⇒ keep.
   *
   * AND IT IS ASKED ABOUT THE WHOLE OWNERSHIP CHAIN, not the immediate owner — the
   * 6th clean-room verdict, the only one of the six that broke a VERDICT rather than
   * the bound. The previous version's claim ("a record spares only while its OWNER is
   * live, so removing the records whose owner is not live is verdict-neutral") is
   * FALSE for NESTED ownership: a background root dispatches an intermediate agent,
   * the intermediate issues the bash whose lane is still running, and the moment the
   * intermediate reads as terminal — which it can while genuinely working, since the
   * sweep below settles any running lane the engine's background level does not list
   * — the leaf's record satisfied the predicate. It was discarded, ownership then
   * resolved `null`, and the sweep FABRICATED the death of a live call under a live
   * root. So: reclaim only when NOTHING in the ancestry can still be running.
   *
   * VERDICT-NEUTRALITY, stated now as what is actually proved: the sweep spares a
   * running lane whose chain holds a live background agent or an unobserved owner
   * (`#ownershipSpares`), and this removes exactly the records for which no member of
   * the chain is either. The two read the SAME chain, so the bound is bought with
   * nothing — and the failure class that made the old wording false (a live ancestor
   * above a terminal owner) is unrepresentable rather than guarded.
   */
  #callCannotStillBeInFlight(toolUseId: string, ownerChain: string[], terminalLaneCallIds: Set<string>): boolean {
    if (terminalLaneCallIds.has(toolUseId)) return true;
    if (!ownerChain.length) return false;
    return ownerChain.every((rawParent) => this.#ownerPositivelyNotLive(rawParent));
  }

  /**
   * ARCH-003 — POSITIVE evidence that ONE owner in a chain is not running. Every
   * `false` here is "no evidence", never "alive": an owner still on the engine's
   * background level, still carrying a pre-level born tag, or never observed at all
   * keeps its records. Only a KNOWN row in a terminal state is evidence.
   */
  #ownerPositivelyNotLive(rawParent: string): boolean {
    const owner = this.#agentIdFor(rawParent);
    if (!owner) return false;
    if (this.#backgroundTasks.has(owner)) return false;   // the engine still lists it
    if (this.#bgBornTasks.has(owner)) return false;       // known background, pre-level
    const row = this.#agents.get(owner);
    if (!row) return false;                               // untracked — no evidence at all
    return row.status !== 'running';
  }

  /**
   * ARCH-003 — DOES ANYTHING IN THIS LANE'S OWNERSHIP CHAIN LICENSE SPARING IT?
   *
   * The per-row guard, generalised from the immediate owner to the ancestry for the
   * 6th clean-room verdict. An EMPTY chain is a MAIN-THREAD call and is never spared,
   * whatever background work is live — that is direction (a), the over-suppression
   * hole that broke attempts 1 and 3, and it is preserved BY CONSTRUCTION here: a
   * main-thread lane has no ancestry at all, so there is no ancestor for any rule to
   * find. A non-empty chain proves the lane is a subagent's, and it is spared if ANY
   * member of it is a live background agent (spared BY NAME) or is an owner the
   * bridge never observed (the re-attach degrade — honest-by-omission).
   */
  #ownershipSpares(ownerChain: string[]): boolean {
    return ownerChain.some((rawParent) => {
      const owner = this.#agentIdFor(rawParent);
      return this.#ownerIsLiveBackgroundAgent(owner) || this.#ownerIsUntrackedSubagent(owner);
    });
  }

  /**
   * BUG-105 — IS ANY MEMBER OF THIS LANE'S OWNERSHIP CHAIN A LIVE BACKGROUND AGENT?
   *
   * The STRICT half of `#ownershipSpares`, for `kind:'agent'` rows: positive evidence
   * only, no un-observed-owner degrade. A foreground subagent of a live background
   * worker is genuinely running when the MAIN thread's turn ends, and the sweep used
   * to record it dead (probed live: `allEnded=["fgSub:unknown", …]`) — but an AGENT
   * row is the unit the orchestrator's briefing is ABOUT, so silence here costs more
   * than silence over a `local_bash` row. The degrade is therefore not extended:
   * absence of knowledge about an owner spares a possible child bash (justified by the
   * real-CLI fact that a subagent-issued bash only gets a task row from a background
   * agent) but must not silence an agent death.
   *
   * An EMPTY chain is a main-thread lane and can never be spared — direction (a) again
   * by construction. NOT an ARCH-001 liveness verdict: this reads the background-WORK
   * membership the engine declared (ARCH-002), never a process up/down claim.
   */
  #chainHasLiveBackgroundAgent(ownerChain: string[]): boolean {
    return ownerChain.some((rawParent) => this.#ownerIsLiveBackgroundAgent(this.#agentIdFor(rawParent)));
  }

  /**
   * ARCH-003 / BUG-105 — THE RESIDENCY SEAM: what is actually LEFT in the open-call
   * registry after a turn boundary, published where a test can read it.
   *
   * WHY IT EXISTS. Record residency has never been observable outside this process.
   * BUG-105's handoff says so in as many words ("record residency is not observable
   * over HTTP, so the growth-bound guard exercises the predicate's logic given a
   * liveness input"), and two clean-room leak verdicts lived in exactly that blind
   * spot — the server suite could not see them because a resident record's only
   * external effect is to spare a lane whose owner is live, which is indistinguishable
   * from a call genuinely in flight. So the reclamation side of every fix on this
   * surface has been argued from deaths that did NOT happen. This makes it a
   * measurement instead of an inference.
   *
   * WHY A FILE AND NOT AN API. Residency is an internal invariant, not a product fact,
   * and it must not become one: no route, no event, no field any client could come to
   * depend on. Off unless `CLAUDE_STATION_ARCH003_RESIDENCY_LOG` names a path, and
   * failure to write is swallowed — a diagnostic must never be able to affect a turn.
   */
  #publishResidency(at: number): void {
    const target = process.env.CLAUDE_STATION_ARCH003_RESIDENCY_LOG;
    if (!target) return;
    try {
      fs.appendFileSync(target, JSON.stringify({ at, session: this.id, ...this.#openToolCalls.residency() }) + '\n');
    } catch { /* a diagnostic must never break a sweep */ }
  }

  /** What this session is really running with. Also served over HTTP. */
  /** FEAT-037 P3 — the engine's honest capability descriptor, for the UI. */
  get capabilities(): RuntimeCapabilities {
    return this.#runtime.capabilities;
  }

  effectiveConfig(): EffectiveConfig {
    return {
      projectId: this.project.id,
      isolation: this.project.isolation,
      provider: this.effective.provider ?? 'anthropic',
      capabilities: this.#runtime.capabilities,
      effective: { ...this.effective },
      projectDefault: pickOverridable(this.project.settings),
      overridden: [...this.overriddenFields],
      ignoredOverrides: [...this.ignoredOverrides],
      permissionModeSource: this.permissionModeSource,
      // Present ONLY while a live change is accepted-but-not-yet-in-force (a Codex
      // mid-turn toggle): the mode that will govern from the next turn, so the UI
      // shows the toggle as armed instead of claiming it is already skipping while
      // the running turn still prompts. Cleared the moment the next turn opens.
      ...(this.#deferredPermissionMode != null ? { permissionModePendingNextTurn: this.#deferredPermissionMode } : {}),
      instructionMode: this.composed.mode,
      appliedTemplates: [...this.composed.appliedIds],
    };
  }

  /**
   * FEAT-132 — assemble and persist the session-configuration record at
   * system:init. Everything here is a fact its owner already computed at launch:
   * `this.composed.sources` (the injected docs + truncation flags), the captured
   * board snapshot and MCP set, and the CLI's own init frame (`m.model`,
   * `m.tools`). Nothing is re-derived. Best-effort — recordSessionConfig swallows
   * every error, so a config-record failure can never break a session start.
   */
  /**
   * BUG-255 r4 — a NEW session id (a fresh session or a fork) takes the binding it
   * launched under, once, so a stopped new session's declared `next` (and its next
   * resume) is the account it ran on. Only when no binding exists for the id yet (a
   * repeated init, or a binding already written by a switch, never overwrites). A
   * failed write is said, loudly and non-fatally: the session keeps running on its
   * launch account, and its next resume uses the project account — which is exactly
   * what the server then declares as `next`, so the indicator stays truthful.
   * HONEST LIMIT: a crash between the spawn and this init leaves the id unbound (no
   * id existed to key the binding by); its resume then runs on — and the indicator
   * shows — the project account.
   */
  #persistLaunchBinding(sid: string): void {
    const lb = this.#launchBinding;
    if (!lb) return;
    this.#launchBinding = null; // once
    if (sid === this.resumeOf || getSessionAccount(sid) !== undefined) return;
    try { setSessionAccount(sid, lb.account); }
    catch (err) {
      this.#emit({ t: 'error', fatal: false, advisory: true, message: `Orchard could not record this session's Claude account (${(err as Error).message}); it runs on it now, but its next resume uses the project's account` });
    }
  }

  /**
   * BUG-313 — commit a FRESH launch's explicit permissionMode/model/effort to the
   * server-owned record, once, now that the session has an id. Never clobbers an
   * existing record (a resume/fork whose id already carries one). Best-effort and
   * non-fatal: a failure leaves the session running on its launch posture and only
   * means other devices read today's fallback until the user toggles once.
   */
  #persistBirthSettings(sid: string): void {
    const b = this.#birthSettings;
    if (!b) return;
    this.#birthSettings = null; // once
    if (getSessionSettings(sid) !== undefined) return; // never overwrite an existing record
    try {
      const r = setSessionSetting(sid, b, { via: 'session-birth' });
      if (!r.ok) console.warn(`[orchard] BUG-313: could not record session-birth settings for ${sid}: ${r.error}`);
    } catch (err) {
      console.warn(`[orchard] BUG-313: session-birth settings write threw for ${sid}: ${(err as Error).message}`);
    }
  }

  /**
   * BUG-313 — ADOPT reconcile (finding 6). An adopt ATTACHES to an already-running CLI;
   * its constructor flags do NOT relaunch it, so seeding `effective` from the stored
   * record would PAINT a mode the running CLI is not using. Instead: once attached, if
   * the stored record differs from the observed mode, drive the runtime control API
   * (`setPermissionMode`/`setModel`), awaiting the CLI's word, so the running session is
   * actually brought to the recorded posture. `effort` has no live control API (read-only
   * + next-run), so it is not reconciled live. Best-effort; a rejection is reported by the
   * control API's own effective-config re-emit, never a forged value.
   */
  async #reconcileFromRecord(sid: string): Promise<void> {
    const rec = getSessionSettings(sid);
    if (!rec) return;
    try {
      if (rec.permissionMode !== undefined && this.effective.permissionMode !== rec.permissionMode) {
        await this.setPermissionMode(rec.permissionMode);
      }
      if (rec.model !== undefined && ((this.effective as { model: string | null }).model ?? null) !== (rec.model ?? null)) {
        await this.setModel(rec.model ?? null);
      }
    } catch (err) {
      console.warn(`[orchard] BUG-313: adopt reconcile for ${sid} failed: ${(err as Error).message}`);
    }
  }

  #recordConfig(init: Record<string, unknown>): void {
    if (!this.sdkSessionId) return;
    const sources: SessionConfigSource[] = this.composed.sources.map((s) => ({
      id: s.id,
      label: s.label,
      status: s.status,
      chars: s.chars,
      ...(s.droppedChars != null ? { droppedChars: s.droppedChars } : {}),
      body: s.body,
    }));
    // The live board snapshot rides the first user turn, not the system prompt,
    // so it is not in `composed.sources` — add it as its own source. A board-less
    // project injected none, so nothing is added (opt-in, no misleading chip).
    if (this.#configBoardSnapshot && this.#configBoardSnapshot.trim()) {
      sources.push({
        id: 'board-snapshot',
        label: 'Board snapshot',
        status: 'applied',
        chars: this.#configBoardSnapshot.length,
        body: this.#configBoardSnapshot,
      });
    }
    // MCP servers Orchard attached — chip lists the names; body is the same list
    // (their per-server instructions are the CLI's, not Orchard's to record).
    if (this.#configMcpServers.length) {
      sources.push({
        id: 'mcp-servers',
        label: 'MCP servers',
        status: 'applied',
        chars: this.#configMcpServers.join(', ').length,
        body: this.#configMcpServers.join('\n'),
        note: `${this.#configMcpServers.length} attached`,
      });
    }
    // CLAUDE.md and skills are CLI-native: injected by the harness as
    // system-reminders in SOME sessions, and Orchard neither composes nor owns
    // their content. Record them as best-effort so the card can say "the CLI may
    // have injected this" without implying Orchard knows what it contained.
    sources.push({
      id: 'claude-md',
      label: 'CLAUDE.md',
      status: 'best-effort',
      chars: 0,
      body: '',
      note: 'injected by the CLI (not composed by Orchard) — look for a system-reminder in the transcript',
    });
    recordSessionConfig(this.sdkSessionId, {
      projectId: this.project.id,
      mode: this.composed.mode,
      model: typeof init.model === 'string' ? init.model : (this.effective.model || null),
      provider: this.effective.provider ?? 'anthropic',
      isolation: this.project.isolation,
      sources,
      tools: Array.isArray(init.tools) ? init.tools.map(String) : [],
      mcpServers: [...this.#configMcpServers],
    });
  }

  /**
   * Fork bookkeeping, for the API and the verification harness. `forked`/
   * `from` are what the UI renders as the "forked from <id>" suffix — this
   * used to return neither field, so that suffix was dead code that never
   * showed for any real fork.
   */
  forkInfo(): (Omit<ForkPlan, 'stagedFile'> & { stagedFile: string | null; stagedRemaining: boolean; forked: true; from: string | null }) | null {
    if (!this.#forkPlan) return null;
    return { ...this.#forkPlan, stagedRemaining: this.#stagedFile !== null, forked: true, from: this.#forkFrom };
  }

  /* --------------------------------------------------------------- internals */

  /**
   * Delete the staged transcript copy. Idempotent. Never touches the original —
   * `#stagedFile` is always a path we created inside the target store dir.
   */
  #dropStaged(why: string): void {
    const f = this.#stagedFile;
    if (!f) return;
    this.#stagedFile = null;
    if (discardStaged(f)) {
      this.#emit({ t: 'status', status: `fork: staged transcript copy removed (${why})` });
    } else {
      // Loud, not silent: a leftover copy would show up as a phantom session.
      console.warn(`[orchard] could not remove staged fork copy ${f} (${why})`);
      this.#emit({ t: 'error', message: `fork: staged transcript copy left behind at ${f}`, fatal: false, advisory: true });
    }
  }

  /*
   * HOW A QUESTION IS ANSWERED — established by reading the SDK/CLI and then by
   * running it, not by assumption.
   *
   * 1. `AskUserQuestion` is an ORDINARY TOOL. It surfaces as a normal
   *    `tool_use` block AND as a `can_use_tool` control request, i.e. right
   *    here in `canUseTool`. It does NOT use `onUserDialog` /
   *    `request_user_dialog`: that callback was wired up with
   *    `supportedDialogKinds: ['permission_ask_user_question',
   *    'permission_exit_plan_mode_v2']` and never fired once across every probe
   *    run. (Those dialog kinds are what the CLI's own terminal UI renders; the
   *    SDK transport uses the permission request instead. The CLI bundle shows
   *    the two speaking the same language: its TUI answers a question with
   *    `answer(id, {behavior:'allow', updatedInput:{...input, answers:{…}}})`.)
   *
   * 2. The ANSWER travels back as the permission result's `updatedInput`:
   *      { behavior: 'allow',
   *        updatedInput: { ...input, answers: { "<question text>": "<label>" } } }
   *    keyed by the exact question text. The CLI validates that against
   *    AskUserQuestion's own input schema, and the tool then returns the answers
   *    to the model.
   *
   * 3. WHAT WENT WRONG BEFORE: a bare allow echoing the input unchanged is
   *    accepted — it just carries no `answers`. The tool then returns
   *    "The user did not answer the questions." and the model proceeds on a
   *    guess. That is exactly the observed "No answer, so I'll plan the
   *    conservative path…". It does NOT block and does NOT time out; it
   *    resolves empty. Answering with the second option instead produced
   *    "Your questions have been answered: "…"="Emerald"" and the model's next
   *    message was "FINAL CHOICE = Emerald".
   *
   * 4. `ExitPlanMode` shares this channel exactly: same `canUseTool`, allow ⇒
   *    "User has approved your plan", deny ⇒ the model keeps planning. It needs
   *    no `updatedInput.answers`, only the verdict.
   *
   * 5. `bypassPermissions` does NOT skip either of them. The SDK warns that
   *    canUseTool is shadowed in that mode, but AskUserQuestion still arrived at
   *    the callback and still accepted its answer — verified live. So container
   *    sessions (which default to bypass) can be asked questions too.
   *
   * Both are split out of `approval-request` deliberately. Rendering a question
   * as Allow/Deny is not a smaller version of the right UI, it is the wrong
   * answer: "Allow" would send no answer at all.
   */
  #onCanUseTool(
    toolName: string,
    input: Record<string, unknown>,
    o: RuntimeApprovalMeta,
  ): Promise<ApprovalResult> {
    return new Promise<ApprovalResult>((resolve) => {
      const requestId = o.requestId;
      const toolUseId = o.toolUseID ?? '';
      const agentId = o.agentID ?? null;
      const timers: NodeJS.Timeout[] = [];
      let onAbort: (() => void) | null = null;
      let settled = false;
      /*
       * BUG-239 — `once` reports whether THIS call won, so a side effect (the
       * expiry record, a rail card) happens only for the transition that actually
       * settled the request. Every settle path clears the deadline timers and the
       * abort listener (plan review finding 12).
       */
      /** FEAT-197 — set once the card was shown, so its resolution is announced to every client. */
      let shownKind: PendingKind | null = null;
      const once = (r: ApprovalResult, by?: string): boolean => {
        if (settled) return false;
        settled = true;
        for (const t of timers) clearTimeout(t);
        if (onAbort) o.signal.removeEventListener('abort', onAbort);
        this.#approvals.delete(requestId);
        resolve(r);
        /*
         * FEAT-197 — FIRST ANSWER WINS, and every client learns it. Two devices
         * can show the same card; the one that answers settles it here (the
         * `settled` latch makes this exactly-once), and every attached client
         * is told so its copy closes instead of offering a choice that no
         * longer exists. Covers every settle path: an answer, the deadline, an
         * abort.
         */
        if (shownKind) {
          this.#emit({
            t: 'control-resolved', requestId, kind: shownKind, outcome: r.behavior === 'allow' ? 'allowed' : 'denied',
            // Which SOCKET's answer won (server-minted connId, bound to this
            // request; absent for the deadline / an abort / any other settle), so
            // the winner's card waits for its own ack and every other card closes.
            ...(by ? { by } : {}),
          });
        }
        return true;
      };

      const questions = toolName === QUESTION_TOOL ? parseQuestionInput(input) : [];
      const plan = toolName === PLAN_TOOL ? parsePlanInput(input) : '';
      // A question we cannot parse falls back to the generic approval card
      // rather than rendering an empty one — the user still sees the raw input
      // and can let it through, which is strictly better than a blank prompt.
      const kind: PendingKind = questions.length ? 'question' : plan ? 'plan' : 'approval';

      /*
       * BUG-239 — a lane asking AGAIN for exactly what already timed out
       * unanswered is refused at once, without a second card: re-asking would
       * just buy another full deadline of the same nobody-answering.
       */
      const key = agentId ? requestKey(agentId, toolName, input) : null;
      if (key && this.#expiredRequests.has(key)) {
        once({ behavior: 'deny', message: retryRefusalMessage() });
        return;
      }

      // Build the announce event ONCE and keep it on the pending entry, so a
      // re-attaching socket can be shown the very same card (BUG-008). The
      // request lives only in memory here — it is NOT in the transcript file,
      // so a file-follower could never surface it; replay is the only way back.
      const event: StationEvent =
        kind === 'question'
          ? { t: 'question-request', requestId, toolUseId, questions, input, agentId }
          : kind === 'plan'
            ? { t: 'plan-request', requestId, toolUseId, plan, input, agentId }
            : { t: 'approval-request', requestId, toolName, input, title: o.title, description: o.description, agentId };

      /*
       * BUG-239 — the deadline. ESCALATE every card after `escalateMs`; EXPIRE
       * (always DENY — never allow, never a fabricated answer) only a card a
       * subagent lane raised, after `deadlineMs`. setTimeout = awake time.
       */
      const dl = approvalDeadlineConfig();
      const raisedAt = Date.now();
      const expires = !!agentId && dl.deadlineMs > 0;
      const pending: PendingApproval = {
        kind, resolve: (r, by) => { once(r, by); }, toolName, toolUseId, input, event,
        agentId, raisedAt, escalated: false, expiresAt: expires ? raisedAt + dl.deadlineMs : null,
      };
      this.#approvals.set(requestId, pending);
      if (dl.escalateMs > 0) {
        timers.push(setTimeout(() => {
          if (settled) return;
          pending.escalated = true;
          const lane = this.#laneLabel(agentId);
          this.#emit({
            t: 'status',
            status: `Waiting ${fmtMinutes(dl.escalateMs)} for your answer: ${lane} — ${inputSummary(toolName, input)}`
              + (expires ? ` (refused, not approved, in ${fmtMinutes(dl.deadlineMs - dl.escalateMs)} if unanswered)` : ''),
          });
        }, dl.escalateMs));
      }
      if (expires) {
        timers.push(setTimeout(() => {
          if (!once({ behavior: 'deny', message: expiryMessage(dl.deadlineMs, kind) })) return;
          if (key) this.#expiredRequests.add(key);
          this.#expiredAgents.add(agentId!);
          const lane = this.#laneLabel(agentId);
          const what = inputSummary(toolName, input);
          if (this.#refusedCards.size >= 500) this.#refusedCards.delete(this.#refusedCards.keys().next().value!);
          this.#refusedCards.set(requestId, { kind, agentId: agentId ?? null, toolName, what, lane, raisedAt, refusedAt: Date.now(), deadlineMs: dl.deadlineMs });
          recordIncident({
            kind: 'permission-expired',
            projectId: this.project?.id ?? null,
            sessionId: this.id,
            agentId,
            lane,
            tool: toolName,
            summary: `${lane} wanted ${what} — no answer in ${fmtMinutes(dl.deadlineMs)}, so it was refused (not approved)`,
            detail: 'A timeout, not your decision. The lane was told to report it as BLOCKED-ON-PERMISSION; grant it and re-dispatch if you want it.',
          });
          this.#emit({ t: 'status', status: `Refused for no answer after ${fmtMinutes(dl.deadlineMs)} (not approved): ${lane} — ${what}` });
        }, dl.deadlineMs));
      }
      /*
       * Abort = the turn was interrupted or the query died while this was
       * pending. Deny is the only safe resolution: the tool must not run, and
       * for a question there is no answer to give. The UI learns the card never
       * settled from the tool-result that follows.
       */
      onAbort = () => { once({ behavior: 'deny', message: 'aborted' }); };
      if (o.signal.aborted) { onAbort(); return; }
      o.signal.addEventListener('abort', onAbort, { once: true });

      shownKind = kind;
      this.#emit(event);
    });
  }

  /**
   * 2026-10-13 — the user answered a card the deadline had ALREADY refused.
   * Nothing is applied (the tool call is long settled); the moment is recorded
   * once as a `late-answer` incident so the deadline default is judged on data.
   * Returns true when `requestId` was such a card.
   */
  #noteLateAnswer(requestId: string, kind: PendingKind, answer: 'approved' | 'denied' | 'answered' | 'passed'): boolean {
    const c = this.#refusedCards.get(requestId);
    if (!c || c.kind !== kind) return false;
    this.#refusedCards.delete(requestId);
    const now = Date.now();
    const lateByMs = now - c.refusedAt;
    recordIncident({
      kind: 'late-answer',
      projectId: this.project?.id ?? null,
      sessionId: this.id,
      agentId: c.agentId,
      lane: c.lane,
      tool: c.toolName,
      requestId,
      answer,
      lateByMs,
      waitedMs: now - c.raisedAt,
      deadlineMs: c.deadlineMs,
      summary: `${c.lane}: you ${answer === 'passed' ? 'passed on' : answer} ${c.what} ${fmtMinutes(lateByMs)} after Orchard had already refused it for no answer`,
    });
    return true;
  }

  /** True when `requestId` is a `kind` card the deadline already refused (and no answer has been recorded yet) —
   *  the same match #noteLateAnswer records on, so the ack never claims a record that was not made. */
  wasRefusedForNoAnswer(requestId: string, kind: PendingKind): boolean {
    return this.#refusedCards.get(requestId)?.kind === kind;
  }

  /** BUG-239 — a human-readable lane name for a card / incident. */
  #laneLabel(agentId: string | null): string {
    if (!agentId) return 'this session';
    const a = this.#agents.get(agentId);
    const d = a?.description?.trim();
    return d ? `lane "${d.length > 80 ? `${d.slice(0, 80)}…` : d}"` : `lane ${agentId.slice(0, 8)}`;
  }

  /** BUG-239 — escalated (overdue) cards still waiting, for the Needs-You rail. */
  overdueApprovals(now: number = Date.now()): OverdueApproval[] {
    const out: OverdueApproval[] = [];
    for (const [requestId, p] of this.#approvals) {
      if (!p.escalated) continue;
      out.push({
        requestId,
        agentId: p.agentId ?? null,
        lane: this.#laneLabel(p.agentId ?? null),
        kind: p.kind,
        what: inputSummary(p.toolName, p.input),
        waitedMs: now - (p.raisedAt ?? now),
        expiresAt: p.expiresAt ?? null,
      });
    }
    return out;
  }

  /** BUG-239 — the guard let a lane end with background work outstanding (or could not judge): record it. */
  #recordParked(r: { agentId: string; why: string; children: { id: string; type: string; status: string; what: string }[]; detail: string }): void {
    const lane = this.#laneLabel(r.agentId);
    const kids = r.children.map((c) => `${c.id} (${c.type}${c.status === 'finished-unread' ? ', finished, never read' : ''})`).join(', ');
    const why = r.why === 'ignored' ? 'it declined to wait'
      : r.why === 'ceiling' ? 'it reached the guard\'s time ceiling'
        : r.why === 'permission-expired' ? 'a permission it needed timed out unanswered'
          : r.why === 'disabled' ? 'the guard is switched off (CLAUDE_STATION_PARK_GUARD=0)'
            : 'the guard could not check it';
    recordIncident({
      kind: r.why === 'cannot-judge' ? 'park-guard-error' : 'lane-parked',
      projectId: this.project?.id ?? null,
      sessionId: this.id,
      agentId: r.agentId,
      lane,
      summary: r.why === 'cannot-judge'
        ? `${lane} ended while background work was live, and the guard could not check whether it was the lane's`
        : `${lane} ended with background work outstanding (${kids}) because ${why}`,
      detail: r.detail || 'A foreground lane\'s background shells and monitors are killed when it ends; a background agent\'s result goes to the orchestrator. Check whether the result you needed arrived.',
    });
    this.#emit({ t: 'status', status: `${lane} ended with background work outstanding — see the Needs-You rail` });
  }

  /** BUG-239 — did this lane have a permission refused for no answer? (park guard) */
  permissionExpiredFor(agentId: string): boolean {
    return this.#expiredAgents.has(agentId);
  }

  /** Resolve `parent_tool_use_id` to a known agent id where possible. */
  #agentIdFor(parentToolUseId: string | null | undefined): string | null {
    if (!parentToolUseId) return null;
    return this.#toolUseToAgent.get(parentToolUseId) ?? parentToolUseId;
  }

  #agentTypeFor(agentId: string | null): string | undefined {
    if (!agentId) return undefined;
    return this.#agents.get(agentId)?.agentType;
  }

  /** Plain-words OOM verdict for this session's container, or null. */
  #oomWhy(): string | null {
    if (!this.containerName) return null;
    try { return oomExplanation(this.project, this.#oomBaseline); } catch { return null; }
  }

  /** Quiet near-limit warning — once per crossing, resets below 80%. */
  #checkMemory(): void {
    if (this.closed || !this.containerName) return;
    let ms: MemoryStatus;
    try { ms = memoryStatus(this.project); } catch { return; }
    if (this.#oomBaseline === null && ms.oomKills !== null) this.#oomBaseline = ms.oomKills;
    if (ms.currentBytes === null || ms.limitBytes === null) return;
    const frac = ms.currentBytes / ms.limitBytes;
    const mb = (n: number) => Math.round(n / (1024 * 1024));
    if (frac >= 0.9 && !this.#memWarned) {
      this.#memWarned = true;
      this.#emit({
        t: 'status',
        status: `container memory ${mb(ms.currentBytes)} of ${mb(ms.limitBytes)} MB (${Math.round(frac * 100)}%) — near the limit; at 100% the kernel kills the session`,
      });
    } else if (frac < 0.8 && this.#memWarned) {
      this.#memWarned = false; // re-arm so the NEXT climb warns again
    }
  }

  async #run(): Promise<void> {
    try {
      for await (const msg of this.#runtime.messages()) this.#handle(msg);
      // Normal end of stream (the CLI exited). If we did not ask for that, the
      // session is over — fall through to the same teardown as an error.
      // FEAT-057: record BEFORE `busy` is cleared. `close()` is the general
      // choke point, but by the time it runs on this path the turn's own claim
      // is already gone, and a main turn that died with the stream would be
      // recorded as nothing at all.
      this.#recordSessionEnd('the engine stream ended while work was in flight');
      this.busy = false;
      this.turnStartedAt = null; // BUG-033: a cleared busy clears its clock
      if (!this.closed) {
        const oom = this.#oomWhy();
        if (oom) this.#emit({ t: 'error', message: oom, fatal: true });
        void this.close(oom ?? 'agent process ended');
      }
    } catch (err) {
      /*
       * The query is DEAD here: the CLI exited, the container was killed, the
       * transport broke. Previously this only emitted a fatal error and left the
       * object alive — `busy` stuck true, prompts piling into an InputQueue with
       * no reader, and every later `send` acked as if it had worked. Observed
       * live by killing a session's container: turn 2 acked "success" and then
       * silence forever, turn 3 said "a turn is already running".
       *
       * So: report it, then tear the session down for real. Subsequent sends hit
       * `session is closed` and the UI gets `session-closed`.
       */
      // FEAT-057: recorded while `busy` is still true — see the sibling call above.
      this.#recordSessionEnd(`the engine transport failed while work was in flight (${(err as Error).message})`);
      this.busy = false;
      this.turnStartedAt = null; // BUG-033: a cleared busy clears its clock
      if (!this.closed) {
        const raw = (err as Error).message;
        // Name an OOM kill for what it was: "exited with code 137" is the
        // baffling symptom, the memory limit is the cause.
        const oom = this.#oomWhy();
        this.#emit({ t: 'error', message: oom ? `${oom} (underlying error: ${raw})` : raw, fatal: true });
        void this.close(oom ? 'container OOM-killed the session' : `agent transport failed: ${raw}`);
      }
    }
  }

  #handle(msg: RuntimeMessage): void {
    const m = msg as Record<string, any>;
    /*
     * BUG-159 round 8 — the broker's turn declaration rides the frame stream in
     * order. It is the broker's word, not engine output: it is applied and never
     * recorded, rendered or counted as a frame.
     */
    if (isTurnDeclaration(m)) {
      if (this.#turnOwner === 'broker') this.#applyTurnDeclaration(m as unknown as TurnDeclaration);
      return;
    }
    this.#handleFrame(m);
    // No broker: this bridge is the first reader of the CLI's stdout, so the
    // owner runs here — after the frame's own handling, the same order the
    // broker declares in (the frame, then the decision it caused).
    if (this.#turnOwner === 'local' && !this.closed) {
      const t = this.#localTracker();
      const c = t.observe(m);
      if (isDeclarable(c)) this.#applyTurnDeclaration(t.declaration(c!.cause));
    }
  }

  #handleFrame(m: Record<string, any>): void {
    /*
     * BUG-033 — the evidence behind `busy`. EVERY inbound frame counts (deltas,
     * tool progress, subagent chatter, system notices), stamped before any
     * branch below can `return` early, so the frameless window measures real
     * engine silence and nothing else.
     */
    this.lastFrameAt = Date.now();
    /*
     * BUG-159 — the MAIN-THREAD clock, apart from `lastFrameAt` above. A frame is
     * main-thread when it carries no `parent_tool_use_id` (assistant/user content
     * and stream deltas — a background lane's frames all carry one), plus the
     * `init` that OPENS a (possibly self-woken) main turn. A background
     * `background_tasks_changed` LEVEL is lane bookkeeping, NOT main-thread work,
     * and deliberately does not count — otherwise a chatty lane would keep the
     * main clock fresh and hide a stuck woken `busy` (the exact 180-min strand).
     */
    if (m.parent_tool_use_id == null
        && (m.type === 'assistant' || m.type === 'user' || m.type === 'stream_event'
            || (m.type === 'system' && m.subtype === 'init'))) {
      this.lastMainFrameAt = Date.now();
    }
    /*
     * BUG-031 — provider/API error relay. The RUNTIME owns the mapping from
     * its engine's native failure dialect to the provider-agnostic
     * `ProviderError` (see runtime.ts); the bridge only relays a non-null
     * classification as a `provider-error` StationEvent. Guard: an interrupt
     * WE requested surfaces as the same `result` error subtype as a genuine
     * failure — never report the user's own Stop as a provider error.
     */
    const pe = this.#runtime.classifyProviderError?.(m as RuntimeMessage);
    if (pe && !(m.type === 'result' && this.#interruptRequested)) {
      this.#emit({ t: 'provider-error', ...pe });
      /*
       * FEAT-057 — LATCH it as evidence for this turn. `retrying` means the
       * engine is still trying and the turn is alive, so it is not (yet) a
       * cause of death; a terminal one is exactly what the outcome record and
       * the authority's `ended` slot quote when this turn stops. Recorded as
       * received — never re-classified here.
       *
       * BUG-041 — `pending` is ALSO not a cause: BUG-035's "MCP tool server
       * still starting" notice is deliberately non-fatal (the capability
       * attaches after turn one) and CANNOT kill a turn. Latching it here is
       * exactly how a live completed turn got reported as "ended without
       * completing — tooling-unavailable". It is remembered separately, as
       * quotable CONTEXT for records whose real cause is unknown.
       */
      if (pe.pending) {
        this.#advisoryNotice = `${pe.kind} (${pe.provider}) notice was active — "${pe.detail}" — advisory, still attaching; cannot end a turn`;
      } else if (outcomes.isTerminalCause(pe)) {
        const turnStart = this.turnStartedAt ?? Date.now();
        this.lastProviderError = {
          kind: pe.kind,
          provider: pe.provider,
          detail: pe.detail,
          retryable: pe.retryable,
          // Epoch seconds or ms depending on the engine — normalised in ONE
          // place (outcomes.resetsAtMs) so no renderer has to guess.
          resetsAt: outcomes.resetsAtMs(pe.resetsAt),
        };
        /*
         * FEAT-057 gap #2 — the engines settle their agents BEFORE saying why
         * the turn failed (probed, not assumed: the fixture and the real Codex
         * path both emit `task_updated killed` for every open agent and only
         * then the failed `turn/completed`). So the deaths of THIS turn are
         * already on disk as bare `killed`/`failed` rows by the time the cause
         * arrives. Attach it to them — bounded to this turn, and additive: the
         * engine's own word about the agent is kept, the turn's failure is
         * added as the context it happened in.
         */
        try { outcomes.attachProviderError([this.id, this.sdkSessionId], turnStart, this.lastProviderError); }
        catch { /* the ledger must never break a turn */ }
      }
    }
    // FEAT-037 P2b: Orchard-owned capture — persist every renderable frame in
    // the Claude-store entry shape (the recorder filters to main-thread
    // assistant/user content itself). BEFORE the switch so no early `return`
    // below can drop a frame from the durable record.
    this.#recorder?.recordRuntimeMessage(m);
    /*
     * BUG-278 r14 — keep the send-uuid uniqueness guard current for the
     * persistedTranscript (Claude CLI) path, which has NO Orchard recorder to
     * fire `onEntry`: the CLI stamps each streamed assistant/user frame with the
     * transcript entry's own top-level `uuid` (SDKAssistantMessage.uuid etc.), so
     * marking it taken here stops a later send from being handed an id the CLI
     * already wrote. Best-effort and idempotent — a frame without a canonical
     * uuid (codex frames, older producers) is simply skipped, and the codex path
     * stays covered by the recorder's onEntry callback.
     */
    if (this.#runtime.capabilities.persistedTranscript && isCanonicalUuid(m.uuid)) this.#sentUuids.add(m.uuid);
    switch (m.type) {
      case 'system':
        return this.#handleSystem(m);

      case 'assistant': {
        const agentId = this.#agentIdFor(m.parent_tool_use_id);
        const agentType = this.#agentTypeFor(agentId) ?? m.subagent_type;
        /*
         * FEAT-042 — surface the wire model that ACTUALLY produced this
         * message. Main thread only (subagents legitimately run other models),
         * skipping synthetic frames (the CLI stamps e.g. '<synthetic>' on
         * messages no API model produced), deduped so a long turn does not
         * spam an event per message. This is the per-turn ground truth behind
         * the always-visible model chip: a provider-side switch that has no
         * dedicated notification still shows up here the moment the new model
         * speaks.
         */
        if (m.parent_tool_use_id == null && typeof m.message?.model === 'string'
            && m.message.model && !m.message.model.startsWith('<')
            && m.message.model !== this.#lastWireModel) {
          this.#lastWireModel = m.message.model;
          this.#emit({ t: 'model-observed', model: m.message.model });
        }
        /*
         * BUG-031: a terminal API failure arrives as a SYNTHETIC assistant
         * frame whose text block is the provider's error message ("API Error:
         * 529 Overloaded…"). That text just went out verbatim as the
         * `provider-error` detail above — do not ALSO emit it as ordinary
         * assistant text, which renders as if the model said it.
         */
        if (m.is_api_error_message === true) return;
        // FEAT-126 — observe the ORCHESTRATOR's own turn for a declared
        // `orchard-request` block and upsert the server-owned binding store.
        // Main thread only (subagents do not open user requests); the store holds
        // ONLY the binding+title+source, never a status. Written from a frame this
        // session already receives — the outcomes.ts precedent, zero model tokens.
        let mainText = '';
        for (const block of (m.message?.content ?? []) as Record<string, any>[]) {
          if (block.type === 'text' && typeof block.text === 'string' && block.text.length) {
            if (m.parent_tool_use_id == null) mainText += (mainText ? '\n' : '') + block.text;
            this.#emit({ t: 'text', text: block.text, agentId, agentType });
          } else if (block.type === 'thinking' || block.type === 'redacted_thinking') {
            // Thinking text is empty by design — only the token estimate is real.
            this.#emit({ t: 'thinking-tokens', tokens: 0, agentId });
          } else if (block.type === 'tool_use') {
            // ARCH-003: this frame OPENS a tool call, and its `parent_tool_use_id`
            // says who issued it — non-null ⇒ a subagent, null ⇒ the main thread.
            // That is the whole write: the call joins (or leaves) the set of open
            // subagent calls. Nothing is stamped onto a lane here, so there is no
            // moment at which a wrong owner can be frozen onto a row, and the lane's
            // `task_started` may arrive before or after this frame — the sweep reads
            // the registry later, not a value captured at either frame.
            //
            // The MAIN-THREAD branch is not a special case bolted on: re-issuing an
            // id is itself evidence that any earlier call under that id is over, so
            // the entry is dropped for the same reason every other entry is dropped.
            // It is also what keeps id reuse safe in the dangerous direction — a main
            // lane can never resolve to a stale subagent owner and have its genuine
            // death suppressed.
            if (m.parent_tool_use_id != null) {
              this.#openToolCalls.issuedBySubagent(String(block.id), String(m.parent_tool_use_id));
            } else {
              this.#openToolCalls.issuedByMainThread(String(block.id));
              // BUG-159 — a MAIN-THREAD tool call is open. Exclude a
              // `run_in_background` dispatch: it returns at once and its work is a
              // LANE, so counting it would make a live lane look like main-thread
              // work and defeat the honest main-turn gate. Reclaimed on tool_result.
              if ((block.input as Record<string, unknown> | undefined)?.run_in_background !== true) {
                this.#openMainToolCalls.add(String(block.id));
              }
            }
            // BUG-043 pre-signal race: a dispatch that will become a background
            // task (Task agents and background Bash both) is visible HERE,
            // seconds before the engine's level frame reports it. Record the
            // sighting so workLifetime() refuses to trust the still-empty level
            // in between (cleared by any level frame; bounded by a window).
            if ((block.input as Record<string, unknown> | undefined)?.run_in_background === true) {
              this.#bgDispatchAt = Date.now();
              // BUG-068: remember WHICH dispatch, so its task_started (same
              // tool_use_id) can be tagged a background lane before the level
              // frame arrives — the sweep must not fabricate a death for it.
              this.#bgDispatchToolUseIds.add(String(block.id));
            }
            // BUG-178 — the POSITIVE-FOREGROUND dispatch. An `Agent` runs in the
            // BACKGROUND by default (sdk-tools.d.ts:502), so a foreground subagent
            // is always EXPLICIT: `run_in_background:false`. `isolation:"remote"`
            // is always background and wins, so it is excluded. Remembered by
            // tool_use id; the matching `task_started` promotes it into
            // `#fgBornTasks`. This is the ONLY affirmative "this lane blocks the
            // main-turn boundary" signal — read only by `isBackgroundLane()` for
            // the dock chip, never by the liveness gate. Gated to the subagent
            // tools so a rare `run_in_background:false` on a plain Bash does not
            // accrue an id that never becomes a lane.
            const bin = block.input as Record<string, unknown> | undefined;
            if (bin?.run_in_background === false && bin?.isolation !== 'remote'
                && (String(block.name) === 'Agent' || String(block.name) === 'Task')) {
              this.#fgDispatchToolUseIds.add(String(block.id));
            }
            this.#emit({
              t: 'tool-call',
              toolUseId: String(block.id),
              name: String(block.name),
              input: block.input,
              agentId,
              agentType,
            });
            // FEAT-126 — a Task dispatch carries its lane's charter as `prompt`,
            // whose first line is the `Dispatch:` declaration. Read the declared
            // ticket/request ONCE, here, and remember it by this tool_use_id; the
            // lane's `task_started` (same id) consumes it and stamps the LiveAgent.
            // Only the main thread opens lanes with a request binding; a subagent's
            // own Task calls are attributed by ticket alone if it declares one.
            if (String(block.name) === 'Task') {
              const prompt = (block.input as Record<string, unknown> | undefined)?.prompt;
              if (typeof prompt === 'string' && prompt.length) {
                const d = parseDispatchDeclaration(prompt);
                if (d.present && (d.tickets || d.request)) {
                  this.#dispatchDeclByToolUse.set(String(block.id), {
                    ticket: d.tickets ?? null,
                    request: d.request ?? null,
                  });
                }
              }
            }
          }
        }
        // FEAT-126 — after collecting this main turn's text, upsert any request
        // it declared. Guarded internally to a no-op when nothing was declared.
        if (mainText) {
          try {
            requests.observeAssistantText(this.id, this.project?.id ?? null, mainText, this.sdkSessionId, this.#lastUserMsgUuid);
          } catch {
            /* a store write must never take a turn down — the binding is advisory */
          }
        }
        return;
      }

      case 'user': {
        const agentId = this.#agentIdFor(m.parent_tool_use_id);
        const content = m.message?.content;
        if (!Array.isArray(content)) return;
        for (const block of content as Record<string, any>[]) {
          if (block.type !== 'tool_result') continue;
          /*
           * BUG-041 — a tool_result for a Task call IS the agent's delivered
           * final report: evidence of completion, whatever terminal frame does
           * or does not follow. The turn-boundary sweep consults this so an
           * agent that finished and said so is never logged as a death.
           */
          const finished = this.#toolUseToAgent.get(String(block.tool_use_id));
          if (finished && block.is_error !== true) this.#resultDelivered.add(finished);
          /*
           * ARCH-003 — this tool call is OVER. That is the positive evidence the
           * open-call registry reclaims on, and it is why no cap is needed: the
           * entries that used to leak (a FOREGROUND subagent's tool call, which
           * never produces a `task_started`) do produce this frame like any other
           * call, so they are reclaimed by the same rule rather than evicted by a
           * size policy that could not tell them from a live child's.
           */
          this.#openToolCalls.ended(String(block.tool_use_id));
          // BUG-159 — a main-thread tool call (parent null) is done; reclaim it.
          if (m.parent_tool_use_id == null) this.#openMainToolCalls.delete(String(block.tool_use_id));
          this.#emit({
            t: 'tool-result',
            toolUseId: String(block.tool_use_id),
            isError: block.is_error === true,
            preview: previewOf(block.content),
            agentId,
          });
        }
        return;
      }

      case 'tool_progress':
        this.#emit({
          t: 'tool-progress',
          toolUseId: String(m.tool_use_id),
          name: String(m.tool_name),
          elapsedSeconds: Number(m.elapsed_time_seconds ?? 0),
          agentId: this.#agentIdFor(m.parent_tool_use_id),
        });
        return;

      case 'stream_event': {
        // parent_tool_use_id is ALWAYS null here — deltas are main-thread only.
        const ev = m.event as Record<string, any> | undefined;
        if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
          this.#emit({ t: 'text-delta', text: String(ev.delta.text ?? '') });
        }
        return;
      }

      case 'rate_limit_event': {
        const info = m.rate_limit_info ?? {};
        this.#emit({
          t: 'rate-limit',
          status: String(info.status ?? 'unknown'),
          rateLimitType: info.rateLimitType,
          utilization: info.utilization,
          resetsAt: info.resetsAt,
        });
        return;
      }

      case 'result':
        /*
         * BUG-159 round 8 — `result` is the turn's DATA (cost, subtype, text), not
         * the decision that the turn is over: that is the turn owner's
         * (turn-state.mjs — the broker's in-band declaration, or this bridge's own
         * tracker when there is no broker). Stash it; #finishTurn runs every
         * turn-end effect once the owner declares the close, which also covers a
         * turn that ended with NO result (error frame, then the CLI's idle).
         */
        this.#pendingResult = m;
        return;

      default:
        return;
    }
  }

  /**
   * BUG-159 round 8 — every turn-end effect, run exactly once per turn when the
   * turn OWNER declares the close (#applyTurnDeclaration). `m` is the turn's
   * `result` when one arrived, else a synthesized stand-in naming why the turn
   * ended without one (`ended-without-result`, the CLI's own idle).
   */
  #finishTurn(m: Record<string, any>): void {
    const interrupted = this.#interruptRequested;
    this.#interruptRequested = false;
    if (!this.busy) this.turnStartedAt = null; // BUG-033: a cleared busy clears its clock (busy itself is the owner's — #applyTurnDeclaration)
    this.#openMainToolCalls.clear(); // BUG-159: main-thread calls end with their turn
    // FEAT-126 — any dispatch decl not consumed by a task_started this turn
    // never became a lane; drop it so the map cannot grow across turns.
    this.#dispatchDeclByToolUse.clear();
    // BUG-178 (round 4) — the foreground dispatch set has the SAME lifetime:
    // a `run_in_background:false` dispatch is consumed by its own
    // `task_started` (promoted to `#fgBornTasks`); if the turn ends with the
    // id still pending it never became a lane, so drop it here. This is the
    // set's ONLY unconditional clear — a sibling background lane's level
    // frame no longer erases a still-pending foreground dispatch mid-birth.
    this.#fgDispatchToolUseIds.clear();
    // BUG-159: the awaited turn is done; the next open re-marks (an input of ours still in flight keeps its mark)
    if (this.#inputsSent <= this.#inputsAcked) this.#turnUserInitiated = false;
    this.lastMainFrameAt = Date.now(); // BUG-159: the boundary is main-thread activity
    if (typeof m.total_cost_usd === 'number') this.totalCostUsd += m.total_cost_usd;
    /*
     * FEAT-144 — mirror the Claude CLI's own jsonl into Orchard's durable
     * store at the turn boundary, so the conversation survives the CLI's
     * age-based pruning (cleanupPeriodDays). Only for engines that keep their
     * own store (persistedTranscript:true — Claude); persistedTranscript:false
     * engines are already fully captured by the recorder above, and have no
     * CLI store to mirror. Append-only + idempotent (mirrorClaudeStore copies
     * only the bytes past the mirror's end), so re-running at every turn end
     * never duplicates. Best effort — a mirror failure must never break a turn.
     */
    if (this.#runtime.capabilities.persistedTranscript && this.sdkSessionId) {
      try {
        mirrorClaudeStore(this.storeEncodedDir, this.sdkSessionId, {
          onError: (message) => this.#emit({ t: 'error', message, fatal: false, advisory: true }),
        });
      } catch { /* the durable mirror must never break a turn */ }
    }
    /*
     * BUG-037 — "any agent still running at turn end has ended" was FALSE,
     * and it was the whole defect.
     *
     * A BACKGROUND subagent outlives the turn that dispatched it: the
     * orchestrator's `result` fires, the agent keeps working, and its real
     * terminal frame (task_updated / task_notification, both handled below
     * with the ENGINE's own word) arrives during a later turn. This sweep
     * settled it as `completed` and wrote an `unknown`/`provider-error`
     * DEATH for it anyway — a fabricated end for a process that was still
     * running, which is the §C failure this ledger exists to avoid.
     *
     * Measured on 2026-08-10 (three clusters, ticket BUG-037): four agents
     * recorded dead here kept appending to their own transcripts for 229s,
     * 361s, 575s and 629s afterwards; two of them were still running at
     * diagnosis time and all four landed their commits. The false record
     * then reached the orchestrator through `takeBriefing()` as "N agents
     * ended without completing", so it abandoned and re-dispatched work
     * that was live — the defect paid for itself twice.
     *
     * The engine tells us which ids are background; skip exactly those and
     * leave them to their own terminal frame. Foreground agents (BUG-030's
     * `local_bash` rows included) are settled here exactly as before —
     * nothing may keep spinning past a `result` that really did contain it.
     */
    /*
     * BUG-041 — everything this boundary writes is ONE moment: a single
     * `result` sweeping several rows is one host-level event, not N
     * independent deaths. One timestamp + one cluster id, so reporting
     * surfaces can say so instead of narrating a same-millisecond cluster
     * as separate failures.
     */
    const sweepAt = Date.now();
    const sweepCluster = `turn-end-${sweepAt.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    /*
     * ARCH-003 — IS THIS ROW'S OWNER A LIVE BACKGROUND AGENT? A background
     * agent (spared by the `continue` below) can have spawned a FOREGROUND
     * `local_bash` — a SEPARATE task id, a `kind:'tool'` row that is never
     * tagged background. Recording a death for it fabricated one for a step
     * that then SUCCEEDED (death written 3.2s before the successful
     * tool_result) and briefed the orchestrator to distrust/re-dispatch live
     * work (BUG-037 harm).
     *
     * The parentage the three prior BUG-096 fixes believed unavailable IS on
     * the frames (confirmed on real CLI 2.1.220): the child bash's tool_use
     * rides an assistant frame carrying the owning agent's `parent_tool_use_id`
     * BEFORE its `task_started`, so `LiveAgent.owner` is now stamped per row.
     * The guard is therefore PER ROW, not the old global "is any background
     * agent live" — which over-suppressed, swallowing a genuine main-thread
     * orphan's honest death whenever any background agent happened to be live.
     *   - `owner` null (a MAIN-THREAD call) is NEVER spared — its death records.
     *   - `owner` a live background agent (`#ownerIsLiveBackgroundAgent`) IS
     *     spared — the child of a still-working worker.
     *   - `owner` that resolves to no tracked task (the re-attach DEGRADE,
     *     `#ownerIsUntrackedSubagent`) is spared too: a non-null owner proves a
     *     subagent issued it, and a `local_bash` task row for a subagent bash
     *     only ever comes from a background agent — honest-by-omission, never a
     *     fabrication. The row still SETTLES below (BUG-030: nothing spins past
     *     `result`); only the death write is held.
     */
    for (const a of this.#agents.values()) {
      // BUG-037: a lane the engine's level lists as background outlives this
      // turn — leave it to its own terminal frame. BUG-068: so does one the
      // level has not caught up on yet but that we KNOW is background because
      // it was born from a run_in_background dispatch — otherwise the sweep
      // fabricates a death for it and evicts its still-running row.
      if (a.status === 'running'
          && (this.#backgroundTasks.has(a.agentId) || this.#bgBornTasks.has(a.agentId))) continue;
      /*
       * BUG-105 — A SUBAGENT ROW WHOSE OWNER IS STILL WORKING IS NOT CONTAINED BY
       * THIS TURN EITHER, AND THIS TURN'S END IS NOT ITS BOUNDARY.
       *
       * The shape, probed live on the real bridge (`allEnded=["fgSub:unknown", …]`):
       * a background worker — spared by the `continue` above — dispatches its OWN
       * subagent in the FOREGROUND. That subagent gets a `kind:'agent'` lane the
       * engine's background level never lists, because it is not background work;
       * it is a child of work that is. The main thread's `result` then settled the
       * row and wrote an `unknown` DEATH for an agent that was still working.
       * ARCH-003 already resolves ownership per row and holds the death of a lane
       * whose CHAIN holds a live background agent — but only for `kind:'tool'`
       * rows, because BUG-096's incident was a child BASH. Ownership liveness is a
       * fact about the CHAIN, not about the row's kind; the restriction was the bug.
       *
       * WHY A `continue` RATHER THAN THE `kind:'tool'` TREATMENT (settle, hold only
       * the ledger write). A `local_bash` row is a tool call the engine will close
       * with its own notification, and BUG-030 requires it not to spin past a
       * `result`; that carve-out is preserved verbatim below. An AGENT row is not a
       * tool call — settling it is itself a report that live work ended (the row
       * leaves the live strip), and it has a second-order cost proved by this
       * ticket's guard: a settled lane is terminal EVIDENCE to the reap, so the
       * subagent's ownership record is dropped and the next bash it issues has its
       * own death fabricated on a truncated chain — the ARCH-003 6th verdict,
       * re-entered through this door.
       *
       * POSITIVE EVIDENCE ONLY, AND RE-ASKED EVERY BOUNDARY — this is what stops it
       * being a blanket over the `kind:'agent'` row class:
       *  - a MAIN-THREAD subagent has an EMPTY chain and is NEVER spared, so the
       *    common case (the orchestrator's own foreground subagents) is untouched
       *    and property (a) is preserved by construction;
       *  - the un-observed-owner DEGRADE (`#ownerIsUntrackedSubagent`) is
       *    deliberately NOT extended here. Its justification is kind-specific — the
       *    real-CLI capture that a subagent-issued bash only ever gets a task row
       *    from a BACKGROUND agent — and no equivalent fact licenses silencing a
       *    whole class of AGENT deaths on absence of knowledge;
       *  - the spare is LEVEL-triggered: the moment nothing in the chain is a live
       *    background agent, the next sweep settles the row and records its honest
       *    death. A death here is DEFERRED, never lost;
       *  - a genuine death that has real evidence never comes through this path at
       *    all — the agent's own terminal frame records it (`#recordAgentEnd`)
       *    whatever the owner is doing.
       */
      if (a.status === 'running' && a.kind === 'agent'
          && this.#chainHasLiveBackgroundAgent(this.#openToolCalls.ownerChainOf(a.toolUseId))) continue;
      if (a.status === 'running') {
        a.status = interrupted ? 'killed' : 'completed';
        a.elapsedMs = Date.now() - a.startedAt;
        this.#emit({ t: 'agent-completed', agent: { ...a } });
        /*
         * FEAT-057/BUG-041 — the OUTCOME is not the display status. The row
         * settles (BUG-030's invariant: nothing may keep spinning past a
         * `result`) while what is RECORDED is `outcomes.turnEndOutcome`'s
         * decision on the evidence: a delivered Task tool_result means the
         * agent finished — record NOTHING (a completion is not a death); a
         * user's interrupt is `killed`; a terminal provider error names
         * itself; anything else is the honest `unknown`, with any advisory
         * MCP notice quoted as context, never as cause.
         */
        const decision = outcomes.turnEndOutcome({
          interrupted,
          resultDelivered: this.#resultDelivered.has(a.agentId),
          lastProviderError: this.lastProviderError,
          advisoryNotice: this.#advisoryNotice,
        });
        // ARCH-003: a `kind:'tool'` lane (a `local_bash`) is settled here but
        // its DEATH is held only when THIS row's owner is (or, on re-attach,
        // could only be) a live background agent whose foreground child it is.
        // A main-thread orphan (owner null) always records; a live background
        // BASH owner never arises (a bash is a leaf, not an owner). The row
        // still settled above; only the write is held.
        //
        // ARCH-003: the owner is RESOLVED HERE, at the only moment it is needed,
        // from the calls that are open right now — never read off a field stamped
        // onto the row earlier. `parentOf` returns the issuing subagent's raw
        // `parent_tool_use_id` (null ⇒ the main thread issued it), and
        // `#agentIdFor` maps it to a task id NOW, so an owner whose own
        // `task_started` arrived after its child's frame still resolves.
        //
        // ARCH-003 (6th clean-room verdict): the WHOLE CHAIN, not the immediate
        // owner. A background root's intermediate agent can read as terminal while
        // its own leaf lane is genuinely in flight — asking only the immediate
        // owner recorded a death for live work under a live root.
        const ownerChain = this.#openToolCalls.ownerChainOf(a.toolUseId);
        const ownedByLiveBackground = a.kind === 'tool' && this.#ownershipSpares(ownerChain);
        if (decision && !ownedByLiveBackground) {
          this.#recordOutcome({
            agentId: a.agentId,
            row: a.kind === 'tool' ? 'tool' : 'agent',
            label: a.agentType,
            description: a.description,
            ...decision,
            clusterId: sweepCluster,
            at: sweepAt,
          });
        }
      }
    }
    this.#resultDelivered.clear(); // evidence was per-turn; the sweep consumed it
    /*
     * ARCH-003 — reap, AFTER the sweep has read what it needed. Two reclamations:
     * the calls whose `tool_result` arrived, and (the 5th clean-room verdict's fix)
     * the OPEN calls that positively cannot still be in flight — their own lane has
     * gone terminal, or their owner is no longer live. The second one is the route
     * that needs NO end signal, which is what stops the fifth leak from becoming a
     * sixth: `ended` > `reap` > `issued` leaves a record whose every end signal is
     * already spent, and only liveness can still bound it.
     *
     * A still-OPEN call of a LIVE owner is untouched, so a child whose assistant
     * frame straddles this `result` and whose lane lands in a later turn still
     * resolves to its owner (the shape that would otherwise re-fabricate its
     * death). The terminal-lane ids are collected from `#agents` HERE — after the
     * sweep above settled this turn's rows, so a lane the sweep just completed is
     * reclaimed in the same boundary rather than a turn later.
     */
    const terminalLaneCallIds = new Set<string>();
    for (const a of this.#agents.values()) {
      if (a.status !== 'running' && a.toolUseId) terminalLaneCallIds.add(a.toolUseId);
    }
    this.#openToolCalls.reap(
      (toolUseId, ownerChain) => this.#callCannotStillBeInFlight(toolUseId, ownerChain, terminalLaneCallIds),
    );
    this.#publishResidency(sweepAt);
    /*
     * FEAT-057 — the MAIN turn's own death. Recorded only where there is a
     * real cause to name: a terminal provider error (the reported case —
     * "agents run into usage limit and stop"). A turn that simply finished,
     * or one the user stopped on purpose, is not news and is not stored.
     * BUG-041: `lastProviderError` now only ever holds TERMINAL causes —
     * an advisory pending-MCP notice can no longer put the main turn here.
     */
    if (this.lastProviderError && !interrupted) {
      this.#recordOutcome({
        agentId: 'main',
        row: 'main',
        label: 'main',
        description: '',
        kind: 'provider-error',
        detail: `the turn ended after ${this.lastProviderError.kind} (${this.lastProviderError.provider}): ${this.lastProviderError.detail}`,
        providerError: this.lastProviderError,
        clusterId: sweepCluster,
        at: sweepAt,
      });
    }
    this.#emit({
      t: 'turn-end',
      subtype: String(m.subtype ?? 'unknown'),
      interrupted,
      isError: m.is_error === true || String(m.subtype ?? '').startsWith('error'),
      durationMs: m.duration_ms,
      costUsd: m.total_cost_usd,
      numTurns: m.num_turns,
      resultText: typeof m.result === 'string' ? m.result : undefined,
      // BUG-031: an API-error turn ends subtype:'success' + is_error:true +
      // terminal_reason:'api_error' — pass the reason so the client never
      // labels an error turn with the word "success".
      terminalReason: typeof m.terminal_reason === 'string' ? m.terminal_reason : undefined,
    });
    // BUG-034: the turn is over — publish the (now empty) running set so a
    // client cannot be left holding rows past the boundary. Forced: this is
    // the one moment where "the answer did not change" must not suppress it.
    this.pushRunningSnapshot(true);
    const budget = this.effective.maxBudgetUsd;
    if (budget != null && this.totalCostUsd >= budget && !this.budgetStopped) {
      this.budgetStopped = true;
      // budgetStopped:true is the client's cue to LOCK the composer — see
      // BUG-013. Not `fatal`: the session and its transcript stay alive
      // and readable, only further sends are refused (send() throws
      // 'session stopped: budget exceeded' below).
      this.#emit({
        t: 'error',
        message: `budget stop: $${this.totalCostUsd.toFixed(4)} spent, limit $${budget.toFixed(2)}`,
        fatal: false,
        budgetStopped: true,
      });
    }
    // FEAT-022: the autonomous auto-continue seam. Runs AFTER the budget
    // check (so a budget stop this same boundary wins) and BEFORE the
    // detached-close (a detached session hands back to close-on-detach
    // rather than auto-continuing headless). Bounded by the stop condition.
    this.#maybeAutoContinue(interrupted);
    // A detached session that just finished its turn has done its duty —
    // close at the boundary unless a socket re-attached meanwhile. The
    // grace delay lets the final writes land and a fast reattach win.
    // BUG-043: the fuse now asks the lifetime question too — a detached
    // session whose background agents are still working must NOT close
    // (close reaps the broker, and the broker's SIGTERM is what kills them).
    if (this.detached) this.#armDetachedClose();
  }

  #handleSystem(m: Record<string, any>): void {
    switch (m.subtype) {
      // BUG-037 — the engine's own list of what is running in the BACKGROUND.
      // Level signal, REPLACE semantics; ids only, never correlated with the
      // task_started/task_notification edges (the SDK documents their relative
      // ordering as unspecified).
      case 'background_tasks_changed': {
        const tasks = Array.isArray(m.tasks) ? m.tasks : [];
        // BUG-096: keep each task's AGENT/TOOL kind alongside its id. The level
        // frame carries `task_type` per task (sdk.d.ts:2921); mirror
        // `task_started`'s discriminant — a subagent is `local_agent`, a bash
        // lane is `local_bash` — so `#ownerIsLiveBackgroundAgent()` can classify a
        // live background owner straight from this authoritative mirror, with no
        // `#agents` row required (the resume/re-attach + skip_transcript shapes).
        /*
         * BUG-105 (1st clean-room verdict) — THE INVARIANT'S SECOND WRITE SITE. A
         * task whose own terminal frame we already saw is over, and a later level
         * frame that still lists it is a stale snapshot, not news: membership is
         * read as liveness by four separate rules, so re-admitting a retired task
         * would restore exactly the staleness the withdrawal removed.
         *
         * BUG-105 (5th clean-room verdict) — SO THE FRAME IS KEPT RAW AND THE
         * FILTER IS A DERIVATION, not a decision taken once at arrival. What the
         * engine declared and what this bridge vetoes are two facts that change
         * independently; folding them together here made the answer depend on which
         * frame arrived first, and a veto withdrawn afterwards could never re-admit
         * a task the engine had already declared. `#rebuildBackgroundLevel()` is the
         * one place the two are combined.
         */
        this.#levelFrameAt = Date.now(); // BUG-187 round 2: first-hand level evidence, stamped
        this.#levelRaw = new Map(
          tasks
            .map((t: any): [string, 'agent' | 'tool'] => [
              String(t?.task_id),
              (t?.subagent_type != null || t?.task_type === 'local_agent') ? 'agent' : 'tool',
            ])
            .filter(([id]: [string, 'agent' | 'tool']) => Boolean(id)),
        );
        // FEAT-154 (round 6) — keep the engine's description + first-seen time per
        // listed lane (REPLACE lifetime, like `#levelRaw`).
        {
          const meta = new Map<string, { description: string; since: number | null }>();
          const seenAt = Date.now();
          for (const t of tasks) {
            const id = String(t?.task_id ?? '');
            if (!id) continue;
            const prev = this.#levelMeta.get(id);
            const description = typeof t?.description === 'string' && t.description ? t.description : (prev?.description ?? '');
            meta.set(id, { description, since: prev ? prev.since : seenAt });
          }
          this.#levelMeta = meta;
        }
        this.#rebuildBackgroundLevel();
        // BUG-043: any level frame supersedes the dispatch-observed hint — from
        // here on the level itself is the authority (including an empty one).
        this.#bgDispatchAt = null;
        // BUG-068: and supersedes the dispatch-born tags — a live background lane
        // is IN the authoritative level (REPLACE semantics), so #backgroundTasks
        // now carries every lane worth sparing; drop the pre-level hints.
        this.#bgBornTasks.clear();
        this.#bgDispatchToolUseIds.clear();
        // BUG-178 (round 4) — the foreground DISPATCH set is NOT cleared here.
        // A level frame is the authority for the BACKGROUND sets (REPLACE
        // semantics: `#backgroundTasks` now carries every live background lane,
        // so the pre-level born hints above are redundant and safe to drop). It
        // is NOT any authority over foreground lanes — a live foreground lane
        // never appears in the background level. Clearing `#fgDispatchToolUseIds`
        // on ANY `background_tasks_changed` erased a still-pending
        // `run_in_background:false` dispatch whenever a CONCURRENT background
        // lane's level frame landed in the window between the foreground
        // dispatch's tool-call frame and its own `task_started` — so
        // `task_started` found nothing to promote, the lane stayed `undefined`,
        // and the chip degraded to the friendly "delivers at the next pause" for
        // a lane that actually BLOCKS the main turn (the original BUG-178
        // incident returning; round-3 verifier, CONFIRMED). The dispatch set's
        // lifetime is now scoped to the id's OWN events, not a sibling's churn:
        // its `task_started` consumes it (below), and the turn-end `result`
        // sweep drops any decl that never became a lane (FEAT-126 lifetime).
        // NOTE: `#fgBornTasks` is likewise not cleared here — retired per-task at
        // its terminal frame.
        // BUG-043: the level going EMPTY is the moment a detached session that
        // was held open for its background work becomes genuinely finished —
        // nudge the close fuse so holding it open never becomes a leak (a no-op
        // when the recheck loop is already armed).
        if (this.detached && !this.busy && !this.closed && this.#backgroundTasks.size === 0) {
          this.#armDetachedClose();
        }
        return;
      }

      case 'init':
        /*
         * BUG-043 (review finding 5 + live SDK probe): `init` must NOT clear
         * `#backgroundTasks`. BUG-037 cleared it here on the assumption that
         * `init` fires once per CLI process; measured live, the CLI emits a
         * FRESH `init` when a task notification wakes it into a new turn — one
         * probe showed `background_tasks_changed [live work]` immediately
         * followed by `init`, so the clear wiped a level the engine had just
         * asserted, and the close decision then read the session as idle (the
         * exact defect this ticket exists to fix). Staleness across a resume is
         * not a concern the clear was actually protecting against: a resume
         * constructs a NEW AgentSession (fresh set); one AgentSession only ever
         * drives one CLI process. Within that process the level's REPLACE
         * semantics are the correction mechanism — every frame supersedes the
         * whole set, so a stale id cannot outlive the next frame.
         */
        // BUG-157 (fix A) — a woken turn's `init` opens it. Since BUG-159 round 8
        // that decision is the turn OWNER's (turn-state.mjs: `init` announced by the
        // CLI's `running`, or armed by an input); its open declaration runs the
        // woken-turn effects (#onTurnOpened). Nothing here sets `busy`.
        this.sdkSessionId = String(m.session_id);
        this.#persistLaunchBinding(this.sdkSessionId); // BUG-255 r4 — before the start is settled
        // BUG-313 — a FRESH launch's explicit posture becomes the server-owned record
        // (once, never clobbering an existing one), so other devices read the true
        // state the instant this session's driver detaches.
        this.#persistBirthSettings(this.sdkSessionId);
        // BUG-313 — an ADOPT attached to an already-running CLI: bring the running
        // session to the recorded posture via the control API (never seed/paint).
        if (this.#launchedAsAdopt) void this.#reconcileFromRecord(this.sdkSessionId);
        // BUG-253: the session the first message started has an id — the record settles as delivered, once.
        if (this.#firstPromptHooks) {
          const h = this.#firstPromptHooks;
          this.#firstPromptHooks = null;
          try { h.onInit(this.sdkSessionId); } catch (err) { console.error(`[orchard] BUG-253: first-message record (init) failed: ${(err as Error).message}`); }
        }
        // FEAT-197 r3 — the first turn's sender, now that the session has an id (once; a later init is a later turn).
        if (this.#firstFrom) {
          const from = this.#firstFrom;
          this.#firstFrom = null;
          recordSenderTag(this.sdkSessionId, this.firstUuid, from);
          if (this.#ledgerFirst) {
            const text = this.#ledgerFirst;
            this.#ledgerFirst = null;
            try { appendChatLedger(dataDir(), { session: this.sdkSessionId, uuid: this.firstUuid, text, via: 'resume' }); } catch (err) { console.error(`[orchard] FEAT-218: chat ledger append failed: ${(err as Error).message}`); }
          }
        }
        // FEAT-197 r3 — a fork's copied history keeps its message uuids under the new id, so its captions come
        // along. After the first turn's own tag: first write wins, so a parent tag can never re-attribute it.
        if (this.#forkTagsPending) {
          this.#forkTagsPending = false;
          if (this.#forkFrom && this.#forkFrom !== this.sdkSessionId) copySenderTags(this.#forkFrom, this.sdkSessionId);
        }
        this.cwd = String(m.cwd ?? this.cwd);
        // Declare who started this session, write-once, now that the engine's
        // session id exists (session-provenance.mjs). Default 'user' keeps a row
        // visible; the picker folds only rows explicitly recorded 'agent'.
        recordSessionProvenance(this.sdkSessionId, this.#startedBy, {
          source: 'agent-bridge',
          // FEAT-120 — write the continuation link on the CHILD's own id,
          // write-once (no flip surface). Omitted keys are ignored by the writer.
          ...(this.#continuedFrom ? { continuedFrom: this.#continuedFrom } : {}),
          ...(this.#handoffMode ? { handoffMode: this.#handoffMode } : {}),
        });
        // FEAT-132 — write the SESSION CONFIGURATION record, write-once, keyed by
        // the engine's session id (same moment provenance is declared). This is
        // the only place the composed docs, the live board snapshot, the CLI's
        // real tool list and the attached MCP set are all known AND the id to key
        // them by exists. Best-effort: recordSessionConfig never throws.
        this.#recordConfig(m);
        // FEAT-037 P2b: the engine's session/thread id names the Orchard
        // transcript file (it IS the resume handle). Buffered entries (the
        // first prompt) flush here; a resume already adopted the same id.
        if (this.#recorder) {
          this.#recorder.setModel(typeof m.model === 'string' ? m.model : null);
          this.#recorder.adoptSessionId(this.sdkSessionId);
        }
        // The fork has written its own self-contained transcript by now, so the
        // staged copy has done its job. Dropping it here (rather than only on
        // close) keeps the user's real store clean during long sessions.
        this.#dropStaged('fork established');
        // Back-fill the SDK session id onto the session-start snapshot. The
        // snapshot had to be taken BEFORE the SDK spawned (that is the whole
        // point), so this id did not exist yet; the UI needs it to label the
        // snapshot "start of <session>".
        if (this.startSnapshotId) {
          snapshots.attachSdkSessionId(this.project.id, this.startSnapshotId, this.sdkSessionId);
        }
        this.#emit({
          t: 'session-init',
          sessionId: this.sdkSessionId,
          cwd: this.cwd,
          // BUG-252 — the host store dir this session's transcript lands in, as
          // its OWNER declares it (FEAT-155). A container session's store is
          // `-workspace-<id>`, not the project's encoded host path; the tab writes
          // this into its URL, so a reload must find the session where it lives.
          encodedDir: this.storeEncodedDir,
          model: String(m.model ?? 'unknown'),
          tools: Array.isArray(m.tools) ? m.tools : [],
          permissionMode: m.permissionMode,
          // BUG-196 — the engine this session dispatches on, so a new session made
          // real by its first turn locks its provider surfaces immediately.
          lockedProvider: String(this.effective.provider ?? 'anthropic'),
          // BUG-255 — the Claude account this launch ACTUALLY runs under (the
          // server-owned launch fact, after the FEAT-160 binding override above
          // was applied). The client renders the indicator from this, never from
          // its own override chain, so it cannot show an account the CLI is not on
          // (ARCH-010). `null` = the implicit default account; a string = a minted
          // account id. Anthropic only — a non-Claude engine carries no account.
          account: this.effective.provider === 'openai' ? undefined : (this.effective.claudeAccount ?? null),
          // What THIS session's CLI says it answers to — powers the composer's
          // "/" autocomplete. Typed as a prompt, the CLI executes them itself.
          slashCommands: Array.isArray(m.slash_commands) ? m.slash_commands.map(String) : [],
        });
        rememberSlashCommands(Array.isArray(m.slash_commands) ? m.slash_commands.map(String) : []);
        // BUG-255 r2 — a launch now holds this session id: re-publish its account fact.
        notifyAccountLaunch(this.sdkSessionId);
        return;

      case 'task_started': {
        if (m.skip_transcript === true) return;
        const agent: LiveAgent = {
          agentId: String(m.task_id),
          toolUseId: m.tool_use_id ? String(m.tool_use_id) : null,
          agentType: String(m.subagent_type ?? m.task_type ?? 'task'),
          // BUG-030: a task announced WITHOUT a subagent_type and with a
          // non-agent task_type (observed: "local_bash", one per Bash call a
          // subagent makes) is a TOOL CALL surfaced as a task, not an agent.
          // The client renders it in the live strip but never as a "ran" row.
          kind: (m.subagent_type != null || m.task_type === 'local_agent') ? 'agent' : 'tool',
          description: String(m.description ?? ''),
          status: 'running',
          lastTool: null,
          totalTokens: 0,
          toolUses: 0,
          elapsedMs: 0,
          startedAt: Date.now(),
          // BUG-046: the stall detector's evidence clock starts at the start.
          lastProgressAt: Date.now(),
        };
        // FEAT-126 — stamp the DECLARED attribution the dispatching tool_use
        // recorded for this exact tool_use_id. A charter-stated, 1:1 fact — not
        // the arrival-time owner resolution ARCH-003 forbids (that resolved
        // parentage from a side map whose answer depended on frame order; this is
        // the lane's own charter, keyed to its own dispatch id). Consumed here.
        if (agent.toolUseId) {
          const decl = this.#dispatchDeclByToolUse.get(agent.toolUseId);
          if (decl) {
            if (decl.ticket && decl.ticket.length) agent.ticket = decl.ticket;
            if (decl.request) agent.request = decl.request;
            this.#dispatchDeclByToolUse.delete(agent.toolUseId);
          }
        }
        this.#agents.set(agent.agentId, agent);
        if (agent.toolUseId) this.#toolUseToAgent.set(agent.toolUseId, agent.agentId);
        /*
         * BUG-105 (5th clean-room verdict) — THE ANNOUNCEMENT IS THE ENGINE SAYING
         * THIS TASK IS LIVE NOW, so it withdraws a liveness veto that no per-task
         * verdict is behind (a session-wide teardown blanket that landed while this
         * bridge had no row). It does NOT withdraw an established outcome — that
         * task is finished, and the settle a few statements below is what this
         * handler does with it instead. First, so every liveness decision in the
         * rest of this frame sees the withdrawn state.
         */
        this.#withdrawLivenessVeto(agent.agentId);
        // ARCH-003: NOTHING IS STAMPED HERE. Earlier attempts read the owner out of a
        // side map at this point and deleted the entry; that made this frame's arrival
        // time decide the lane's fate (a lane announced before its parentage frame was
        // mislabelled main-thread) and made a second lane echoing the same tool_use id
        // find nothing. The sweep resolves ownership from `#openToolCalls` when it
        // needs it instead, so this frame carries no ownership decision at all.
        // BUG-068: a lane born from a run_in_background dispatch IS background,
        // even before the engine's level frame lists it. Tag it so the turn-end
        // sweep spares it in the pre-level window (the reported invisibility).
        if (agent.toolUseId && this.#bgDispatchToolUseIds.delete(agent.toolUseId)
            // BUG-105 — the invariant's third write site: never (re-)admit a task
            // whose terminal frame has already been observed (a terminal frame that
            // raced ahead of this `task_started`). 5th verdict: the veto asked here
            // is `#retiredTasks`, and the withdrawal above has already run — so a
            // task the engine gave a verdict on is still refused, and one only a
            // blanket ever touched is born background exactly as if the blanket had
            // never mentioned it.
            && !this.#retiredTasks.has(agent.agentId)) {
          // BUG-096: record the lane's kind — a background Task subagent can PARENT
          // a foreground child bash; a run_in_background Bash (kind:'tool') cannot.
          this.#bgBornTasks.set(agent.agentId, agent.kind ?? 'tool');
        }
        // BUG-178: the foreground twin. A `run_in_background:false` dispatch's
        // task_started echoes its tool_use id — promote it to a positive
        // foreground tag on the lane's agent id, so `isBackgroundLane()` can
        // answer `false` (foreground, earns the honest blocked-boundary copy)
        // instead of `undefined`. Same terminal-frame retirement guard as the
        // background tag: a task the engine already ended is never (re-)tagged.
        if (agent.toolUseId && this.#fgDispatchToolUseIds.delete(agent.toolUseId)
            && !this.#retiredTasks.has(agent.agentId)) {
          this.#fgBornTasks.add(agent.agentId);
        }
        /*
         * BUG-105 (the `b0dfaf6` REGRESSION) — A TERMINAL REPORT MARKS THE EVENTUAL
         * ROW TERMINAL, WHENEVER THAT ROW APPEARS.
         *
         * The terminal frame handlers retire from the FRAME, before any row lookup,
         * so a task the level lists but this bridge has no row for still retires
         * (the re-attach and `skip_transcript` shapes the level mirror exists for).
         * That left the other half of the report — HOW it ended — with nowhere to
         * go: the handler returned on `if (!a) return`, the row was later built
         * `running`, and the turn-end sweep settled a task that had positively
         * reported `completed` as an `unknown` DEATH. An unmarked death for work
         * that said it finished is wrong under any ordering, so the report is
         * applied here rather than only where the row happened to exist first.
         *
         * This is the ENGINE'S OWN evidence being applied late, never an inference:
         * `#establishedOutcomes` is written by the two terminal-frame handlers and
         * by nothing else — least of all the turn-end sweep's settle.
         *
         * BUG-105 (4th clean-room verdict) — AND ONLY WHAT THE ENGINE ESTABLISHED.
         * This used to read `#terminallyReportedTasks`, which is mere EVIDENCE that
         * some terminal frame was seen, so a teardown blanket that arrived before
         * this row existed was applied here as a `killed` death for a task the
         * engine never gave a per-task verdict on. A frame that could not have
         * settled the row at the moment it arrived never reaches this map.
         */
        /*
         * BUG-105 (3rd clean-room verdict) — AND THE ANNOUNCEMENT ITSELF MUST NOT
         * LIE. This used to `#emit` `agent-started` (status `running`) FIRST and
         * settle the row a few statements later, so every consumer of the live
         * display was told a task was starting that this bridge already knew had
         * finished. app.js's `agent-started` handler hardcodes `th.status =
         * 'running'`, so the row genuinely enters the strip as live and is only
         * corrected by the event behind it — and a consumer that samples between
         * them, or replays only starts, is left with a permanent ghost.
         *
         * So the report is applied BEFORE anything is announced, and exactly one
         * event goes out: `agent-completed` for a row that is already settled.
         * That is not a new convention — `replayAgents()` above documents and uses
         * the same one (`agent-started` for a `running` row, `agent-completed` for
         * a settled one), and the client's handler is written to be replay-safe for
         * an agent it has never seen.
         */
        const reported = this.#establishedOutcomes.get(agent.agentId);
        if (reported) {
          /*
           * BUG-157 — this is a REVIVAL: a fresh `task_started` for a task that
           * already established an outcome (SendMessage to a finished agent). The
           * ROW/LEVEL treatment stays exactly as BUG-105 left it (settle to the
           * prior outcome, keep the id retired — no staleness reopened), but the
           * task IS live work again, so record it in the separate liveness signal
           * the close decision reads. Cleared by its own next terminal frame.
           */
          this.#revivedTasks.set(agent.agentId, Date.now());
          agent.status = reported;
          agent.elapsedMs = Date.now() - agent.startedAt;
          this.#emit({ t: 'agent-completed', agent: { ...agent } });
          this.#recordAgentEnd(agent, reported); // FEAT-057 — `completed` is dropped by the store
        } else {
          this.#emit({ t: 'agent-started', agent: { ...agent } });
        }
        this.pushRunningSnapshot(); // BUG-034: the running SET changed
        return;
      }

      case 'task_progress': {
        const a = this.#agents.get(String(m.task_id));
        if (!a) return;
        a.totalTokens = Number(m.usage?.total_tokens ?? a.totalTokens);
        a.toolUses = Number(m.usage?.tool_uses ?? a.toolUses);
        a.elapsedMs = Number(m.usage?.duration_ms ?? Date.now() - a.startedAt);
        // BUG-046: a frame ABOUT this row is evidence it is being worked —
        // the stall detector's clock moves on frames, never on guesses.
        a.lastProgressAt = Date.now();
        if (m.last_tool_name) a.lastTool = String(m.last_tool_name);
        if (m.tool_use_id && !a.toolUseId) {
          a.toolUseId = String(m.tool_use_id);
          this.#toolUseToAgent.set(a.toolUseId, a.agentId);
        }
        this.#emit({ t: 'agent-progress', agent: { ...a } });
        this.pushRunningSnapshot();
        return;
      }

      case 'task_updated': {
        const status = m.patch?.status;
        /*
         * BUG-105 (1st clean-room verdict) — the RETIREMENT is recorded from the
         * FRAME, before any row lookup. A background task the level lists but that
         * this bridge has no row for (the resume/re-attach and `skip_transcript`
         * shapes `#ownerIsLiveBackgroundAgent` reads the level for in the first
         * place) is exactly the case where a lingering level entry has nothing else
         * to correct it, so the terminal frame must count whether or not a row
         * exists.
         */
        const a = this.#agents.get(String(m.task_id));
        // FEAT-176: every terminal frame, settling or not, row or no row (adopted session).
        if (status === 'completed' || status === 'failed' || status === 'killed') this.#laneEnded([{ taskId: String(m.task_id), status, a, optional: !a }]);
        // BUG-105 (4th clean-room verdict): the row's state at THIS instant is what
        // the one settle-predicate is asked about — `'absent'` when there is no row.
        let settles = false;
        if (status === 'completed' || status === 'failed' || status === 'killed') {
          settles = this.#retireTask(String(m.task_id), status, 'patch', a ? a.status : 'absent');
        }
        // BUG-105 (the `b0dfaf6` regression) — returning here used to DROP the
        // reported status when no row existed yet. It no longer can: `#retireTask`
        // kept it, and `task_started` applies it the moment the row appears.
        if (!a) return;
        a.lastProgressAt = Date.now(); // BUG-046: any patch frame is progress evidence
        if (m.patch?.description) a.description = String(m.patch.description);
        if (settles && (status === 'completed' || status === 'failed' || status === 'killed')) {
          a.status = status;
          a.elapsedMs = Date.now() - a.startedAt;
          this.#emit({ t: 'agent-completed', agent: { ...a } });
          // FEAT-057: a terminal frame is the ENGINE's own word for what
          // happened, which is the best evidence that will ever exist for this
          // agent. `completed` is dropped by the store (deaths only).
          this.#recordAgentEnd(a, status);
          // ARCH-003 (6th clean-room verdict): this used to call
          // `#openToolCalls.ownerEnded(a.toolUseId)` — dropping every record whose
          // IMMEDIATE parent was this agent, on the claim that "a lane whose owner is
          // terminal is not spared, entry or no entry". That claim is false one level
          // down: this agent may itself be the child of a background root that is
          // still running, and its leaf lane's record is the only thing that can name
          // that root. Deleting it here made the sweep fabricate the leaf's death.
          // Reclamation is now the boundary's job alone, where the whole chain is
          // read; it is strictly more conservative and costs at most one turn's
          // residency.
          this.pushRunningSnapshot();
        } else if (status) {
          this.#emit({ t: 'agent-progress', agent: { ...a } });
          this.pushRunningSnapshot();
        }
        return;
      }

      case 'task_notification': {
        /*
         * BUG-030: for a tool-call task (task_type "local_bash") THIS
         * notification is the ONLY terminal frame the CLI ever emits — there
         * is no task_updated for it (probe-verified on v2.1.220: normal
         * completion → status:"completed"; a SIGTERM'd CLI emits
         * status:"stopped" for every still-open task on its way out, plus
         * task_updated status:"killed" for agent tasks). Pre-fix the status
         * was dropped here, so the #agents entry stayed `running` forever and
         * the client's card spun ◐ with a growing timer long after the call
         * finished — the observed 16-row forever-in-flight list.
         */
        const a = this.#agents.get(String(m.task_id));
        const s = String(m.status ?? '');
        const terminal =
          s === 'completed' ? 'completed' as const
            : (s === 'failed' || s === 'error') ? 'failed' as const
              : (s === 'stopped' || s === 'killed') ? 'killed' as const
                : null;
        // FEAT-176: a terminal notification ends a lane too (row or no row).
        if (terminal) this.#laneEnded([{ taskId: String(m.task_id), status: terminal, a, optional: !a }]);
        // BUG-105 — the engine's own word that this task is over, taken from the
        // FRAME (see `task_updated` above: a level-listed task with no row here is
        // precisely where a lingering entry has nothing else to correct it).
        // BUG-105 (4th clean-room verdict) — and whether this frame may SETTLE a row
        // is the one predicate's answer, asked with `'absent'` when there is no row.
        // BUG-105 (7th clean-room verdict): this is now STRICTLY narrower than the
        // original `a.status === 'running'` test, and deliberately so — a teardown
        // blanket does not settle a running row either. See `#terminalFrameSettles`.
        const settles = terminal
          ? this.#retireTask(String(m.task_id), terminal, 'notification', a ? a.status : 'absent')
          : false;
        if (a && terminal && settles) {
          a.status = terminal;
          a.elapsedMs = Date.now() - a.startedAt;
          this.#emit({ t: 'agent-completed', agent: { ...a } });
          this.#recordAgentEnd(a, terminal); // FEAT-057
          // ARCH-003 — no `ownerEnded` here either; see task_updated above.
          this.pushRunningSnapshot();
        }
        this.#emit({ t: 'status', status: String(m.message ?? m.summary ?? m.description ?? 'task notification') });
        return;
      }

      case 'thinking_tokens':
        this.#emit({ t: 'thinking-tokens', tokens: Number(m.estimated_tokens ?? 0), agentId: null });
        return;

      case 'status':
        /*
         * The CLI reports the session's CURRENT permission mode on this
         * message, and that is the only notification of a mode change it did
         * not receive from us — approving an ExitPlanMode plan drops `plan`
         * back to `default` (observed live). Reconcile before anything else so
         * the UI cannot keep showing a mode the session left.
         *
         * #applyPermissionMode no-ops when the value already agrees, which is
         * the overwhelmingly common case, so this does not churn events.
         */
        if (typeof m.permissionMode === 'string') this.#applyPermissionMode(m.permissionMode, 'agent');
        this.#emit({ t: 'status', status: String(m.status?.type ?? m.status ?? 'status') });
        return;

      case 'compact_boundary':
        this.#emit({ t: 'compact-boundary', trigger: m.compact_metadata?.trigger });
        return;

      /*
       * FEAT-042 — the ONE dedicated model-switch push signal the SDK has:
       * the model refused (stop_reason "refusal") and the CLI retried the turn
       * on a fallback model, making the swap PERSISTENT for the session
       * (SDKModelRefusalFallbackMessage). This is precisely the silent
       * safeguard-downgrade the model chip exists to catch, so it is emitted
       * as its own loud event AND folded into the effective config
       * (#applyModel re-emits `effective-config`, keeping the drawer/picker/
       * HTTP route truthful). #lastWireModel adopts the fallback so the next
       * assistant frame does not double-report the same switch.
       */
      case 'model_refusal_fallback': {
        const from = String(m.original_model ?? this.#lastWireModel ?? 'unknown');
        const to = String(m.fallback_model ?? 'unknown');
        this.#lastWireModel = to;
        this.#emit({
          t: 'model-changed',
          from,
          to,
          reason: 'refusal-fallback',
          category: m.api_refusal_category ?? null,
        });
        this.#applyModel(to);
        return;
      }

      /*
       * The model refused and NO fallback ran — the model did not change, but
       * silence here would hide why the turn ended the way it did.
       */
      case 'model_refusal_no_fallback':
        this.#emit({
          t: 'error',
          message: `model refused to answer (${m.api_refusal_category ?? 'no category'}) and no fallback model ran — still on ${m.original_model ?? 'the same model'}`,
          fatal: false,
        });
        return;

      case 'permission_denied':
        this.#emit({
          t: 'permission-denied',
          toolName: String(m.tool_name ?? m.denial?.tool_name ?? 'unknown'),
          reason: m.reason ?? m.message,
        });
        return;

      default:
        return;
    }
  }
}

function previewOf(content: unknown, max = 600): string {
  let s: string;
  if (typeof content === 'string') s = content;
  else if (Array.isArray(content)) {
    s = content
      .map((c: any) => (typeof c === 'string' ? c : c?.type === 'text' ? String(c.text ?? '') : `[${c?.type ?? 'block'}]`))
      .join('\n');
  } else s = JSON.stringify(content ?? null);
  s = s.replace(/\x00/g, '');
  return s.length > max ? `${s.slice(0, max)}\n… (${s.length - max} more chars)` : s;
}

/* ------------------------------------------------------------ session store */

const sessions = new Map<string, AgentSession>();
let seq = 0;

/* ---------------------------------------------- BUG-033: the zombie reaper */

/*
 * ARCH-001 — `FRAMELESS_MS` / `REAP_SWEEP_MS` moved to `liveness.ts` with the
 * rung that uses them (env vars unchanged: `CLAUDE_STATION_FRAMELESS_MS`,
 * `CLAUDE_STATION_REAP_SWEEP_MS`). A window that lives apart from the check it
 * bounds is a second place to get the answer wrong.
 */

/**
 * BUG-033 — one pass of the reaper. Drops every bridge that claims to be
 * running but has no live process behind it, announcing each one honestly.
 * Exported (and separate from the interval) so verification can drive a sweep
 * deterministically instead of sleeping on a timer.
 */
export function sweepZombieSessions(): { stationSessionId: string; kind: string; reason: string }[] {
  const reaped: { stationSessionId: string; kind: string; reason: string }[] = [];
  for (const s of [...sessions.values()]) {
    if (s.closed || !s.busy) continue;
    // A frameless-window reap is only ever a backstop; a disabled window still
    // leaves the ground-truth (dead process) half armed — the authority applies
    // that rule itself, so there is nothing to re-check here.
    const v = s.livenessVerdict();
    if (v.live) continue;
    reaped.push({ stationSessionId: s.id, kind: v.kind, reason: v.reason });
    s.reapAsZombie(v);
  }
  return reaped;
}

let reapTimer: ReturnType<typeof setInterval> | null = null;
/** Start the periodic zombie sweep. Idempotent; unref'd so it never holds the process open. */
export function startZombieReaper(): void {
  if (reapTimer || !(REAP_SWEEP_MS > 0)) return;
  reapTimer = setInterval(() => {
    try { sweepZombieSessions(); } catch (err) { console.warn(`[orchard] zombie sweep failed: ${(err as Error).message}`); }
  }, REAP_SWEEP_MS);
  reapTimer.unref?.();
}

/**
 * Start a session, honouring the project's isolation mode.
 *
 * Async because "container" has to have a live container BEFORE the SDK
 * spawns. If the container cannot be made ready this REJECTS — it never falls
 * back to host execution, which would silently defeat the isolation the user
 * asked for.
 */
export async function prepareDispatchForSession(opts: Pick<StartOptions, 'project' | 'onEvent'>): Promise<string | undefined> {
  if (!toolSettingsOf(opts.project).openaiDispatch) return undefined;
  opts.onEvent({ t: 'status', status: 'starting host OpenAI dispatch broker…' });
  try {
    const socket = await dispatchBroker.start(opts.project);
    opts.onEvent({ t: 'status', status: `OpenAI dispatch broker ready (socket ${socket})` });
    return undefined;
  } catch (err) {
    const reason = `host broker could not start: ${(err as Error).message}`;
    opts.onEvent({ t: 'error', message: `OpenAI dispatch broker unavailable: ${reason}`, fatal: false, advisory: true });
    opts.onEvent({ t: 'status', status: 'starting session without OpenAI dispatch capability' });
    return reason;
  }
}

/**
 * BUG-196 round 3 — THE dir list a resume of `project` searches for a session's
 * transcript: the resume-encoded dir the client named, the project's host dir,
 * and (container) the declared container store dir. One owner, so the resume's
 * P2b engine resolution and the server's door check on a `start` frame's
 * provider override (index.ts) look in exactly the same places and cannot
 * disagree about which engine a session id is pinned to.
 */
export function resumeDirCandidates(
  project: Pick<Project, 'id' | 'hostPath' | 'isolation'>,
  resumeEncodedDir?: string | null,
): string[] {
  return [
    ...(resumeEncodedDir ? [resumeEncodedDir] : []),
    encodeCwd(project.hostPath),
    ...(project.isolation === 'container' ? [containerStoreDirName(project)] : []),
  ];
}

export async function startSession(opts: StartOptions): Promise<AgentSession> {
  /*
   * BUG-255 r4 — STRUCTURAL TRIPWIRE. The account a launch uses is decided ONLY by
   * launch-account.ts `effectiveLaunchAccount` (in the constructor). A caller that hands
   * a spawn its own account via `overrides.claudeAccount` is a second decider — refused,
   * loudly, before anything runs. Callers strip the client's pick with `takeAccountPick`
   * and pass a NEW session's pick as `initialBinding`.
   */
  if (opts.overrides && 'claudeAccount' in opts.overrides) {
    throw new Error('BUG-255: overrides.claudeAccount must not reach a spawn — the launch account is decided only by effectiveLaunchAccount (pass a new session\'s pick as initialBinding)');
  }
  if (opts.initialBinding && opts.resumeSessionId) {
    throw new Error('BUG-255: initialBinding is only for a NEW session — an existing session\'s account is its binding or its project\'s');
  }
  // ARCH-022: a container session's exec tag exists before its admission, so the lease it is granted
  // covers the exec from the moment it can be submitted. A start that fails after admission drains it:
  // protection ends only once the authority proves none of its processes run (the constructor may have
  // spawned before it threw, BUG-217 round 5).
  const execTag = opts.project.isolation === 'container' ? newExecTag('cs') : undefined;
  try {
    return await startSessionAdmitting(execTag ? { ...opts, execTag } : opts);
  } catch (err) {
    if (execTag) drainLease(execTag);
    throw err;
  }
}

async function startSessionAdmitting(opts: StartOptions): Promise<AgentSession> {
  // Same fail-closed rule as the constructor, applied before anything else runs.
  const iso: string = opts.project.isolation;
  if (iso !== 'direct' && iso !== 'container' && iso !== 'sandbox') {
    const msg =
      `unknown isolation ${JSON.stringify(iso)} on project ${opts.project.id} — refusing to start a session. ` +
      `Valid values are "direct", "container", "sandbox".`;
    opts.onEvent({ t: 'error', message: msg, fatal: true });
    throw new Error(msg);
  }
  /*
   * FEAT-151 finding #1 — NO SKEW WINDOW. A host (direct) session runs the CLI
   * bundled inside the in-process SDK JS; those ship version-locked. Once a
   * runtime update has started replacing the on-disk SDK, a NEW host session
   * would pair the new binary with the still-loaded old JS (or hit half-replaced
   * files). So block new HOST sessions from the moment install starts until a
   * restart reconciles loaded-JS == on-disk. Already-running sessions keep their
   * in-memory runtime and their already-spawned CLI process — nothing here
   * touches them. Container sessions run a separate baked CLI and are unaffected.
   */
  /*
   * ARCH-022 decision (b-i): the SERVER never starts the Docker sandbox (that acts on the host daemon, outside its
   * claim and its lifecycle authority). A new direct session whose project declares the sandbox, with the sandbox
   * down, FAILS LOUDLY here — it is never sent to the host and nothing starts the sandbox for it.
   */
  if (iso === 'direct' && !opts.adopt) {
    const ld = laneDockerEnv({ projectPath: opts.project.hostPath, project: getProject(opts.project.id) ?? null });
    if (ld.decision === 'sandbox') {
      try { await requireSandboxUp(); } catch (e) {
        const msg = (e as Error).message;
        opts.onEvent({ t: 'error', message: msg, fatal: true });
        throw e;
      }
    }
  }
  if (iso === 'direct') {
    const block = runtimeUpdate.hostSessionBlock();
    if (block) {
      // BUG-190 round 3: a transient block (boot check / re-hash in flight) is
      // marked with a structured code, so a client or harness retries on the
      // signal, never on a substring of the prose.
      opts.onEvent({ t: 'error', message: block.reason, fatal: true, ...(block.transient ? { code: 'runtime-check-pending' as const } : {}) });
      throw new Error(block.reason);
    }
  }
  /*
   * BUG-138 — THE WORKING DIRECTORY, BEFORE ANYTHING TRIES TO USE IT.
   *
   * A renamed or deleted project directory is the single most explainable
   * failure a session can have, and it was reaching the user as the bare word
   * "Error": with `direct` isolation the path is handed to the CLI as its cwd
   * and the spawn dies with an ENOENT that names nothing the user recognises;
   * with `container` it is a bind source. Checked HERE, first, so the reader
   * gets the path Orchard expected and the one thing to do about it — the same
   * discipline as the mount detail in the first half of BUG-136, not a second
   * mechanism for it.
   *
   * NOTHING IS WRITTEN. The project keeps pointing where it points; restore or
   * rename the directory back and the next session starts normally.
   */
  {
    const hostPath = opts.project.hostPath;
    let isDir = false;
    try { isDir = fs.statSync(hostPath).isDirectory(); } catch { isDir = false; }
    if (!isDir) {
      const msg =
        `this project's working directory is missing: ${hostPath}\n` +
        `Orchard has "${opts.project.name}" recorded at that path and nothing is there now — ` +
        'a session cannot start without it. Either restore/rename the directory back (nothing was changed, ' +
        'so it will simply work again), or open Settings › Directory and point this project at its new location — ' +
        'repointing carries this project\'s existing sessions with it.';
      opts.onEvent({ t: 'error', message: msg, fatal: true });
      throw new Error(msg);
    }
  }
  /*
   * BROWSER BEFORE CONTAINER, on purpose — but ONLY for a container.
   *
   * ENABLING THE BROWSER IS NOT USING IT. Starting a session used to launch
   * Chrome unconditionally, so every browser-enabled project popped a real,
   * headful, logged-in Chrome window sitting on about:blank the moment a session
   * took its first message — including the overwhelming majority of sessions
   * that never make a single browser tool call. Nothing then closed it until the
   * daemon's idle timeout expired. That is a window the user did not ask for and
   * a Chrome-sized resident set held for nothing.
   *
   * NEITHER SHAPE LAUNCHES CHROME HERE ANY MORE (ARCH-007, option A). Laziness
   * moved into the thing that owns the browser: the adapter's daemon serves
   * before Chrome exists and launches it on the first page-dependent tool call.
   * The station no longer has to interpose anything to arrange that.
   *
   * DIRECT — nothing is started here at all. The adapter's own MCP shim runs on
   * the host with autostart ON (see `mcpServerFor`) and brings the daemon up on
   * the first browser tool call, waiting up to 60s for the socket while the tool
   * call's own budget is 180s.
   *
   * CONTAINER — the DAEMON is started here, and that is structural rather than
   * eagerness. The container bind-mounts the socket FILE, and docker creates a
   * ROOT-OWNED DIRECTORY at a missing mount source: it would fail to be a socket
   * and would leave a root-owned turd in the user's state dir. The container's
   * shim is deliberately run with SBMCP_AUTOSTART=0 (a container must never
   * spawn Chrome — it would be the wrong, detectable Chrome), so nothing inside
   * can create the socket later. `browser.start()` now returns as soon as that
   * socket answers, having launched no browser; the first in-container tool call
   * launches Chrome on the host, through the mounted socket.
   *
   * The AVAILABILITY check stays on both paths — and also refuses an adapter
   * that cannot declare lazy start, because attaching an eager one would put the
   * unwanted window straight back.
   *
   * BUG-152 — AN UNAVAILABLE BROWSER DEGRADES THE SESSION; IT NO LONGER KILLS IT.
   *
   * This used to `fatal: true` and throw, on the reasoning that "handing back a
   * session silently missing the browser the user enabled just moves the failure
   * to mid-task". SILENTLY was the load-bearing word, and it is no longer what
   * happens: FEAT-105's `browserAvailabilityNote` has an enabled-but-UNAVAILABLE
   * state that states the reason in the system prompt, and the reason now also
   * keeps the toolset out of the tool list (tools.ts `plannedMcpServers`), so
   * there is nothing left to discover mid-task. What the refusal actually cost
   * was everything else: an unavailable adapter turned EVERY session in EVERY
   * browser-enabled project into "Error" at start.
   *
   * That is not hypothetical. `CLAUDE_STATION_SBMCP_REPO` is host configuration
   * that lives outside the repo, so it can go missing for reasons that have
   * nothing to do with the session being started — on 2026-08-25 a reboot
   * dropped it from the user's systemd environment and a project that had not
   * been touched in weeks could not start a session at all. Refusing to run an
   * agent because an OPTIONAL tool is unconfigured trades the whole product for
   * one feature. Same call the OpenAI dispatch broker above already makes
   * (`prepareDispatchForSession`, FEAT-102) and the same call the README already
   * documents for this toggle: "or the toggle degrades with a clear message".
   *
   * The error event stays — the user still sees, in red, exactly what is wrong
   * and what to set. It is `fatal: false`, so the session lives.
   */
  let browserUnavailableReason: string | undefined;
  if (browserSettingsOf(opts.project).enabled) {
    try {
      const avail = browser.available();
      if (!avail.ok) throw new browser.BrowserError('adapter-missing', avail.message);
      if (iso === 'container') {
        opts.onEvent({ t: 'status', status: 'arming stealth browser…' });
        const st = browser.start(opts.project, browserSettingsOf(opts.project).idleMs ?? undefined);
        /*
         * Assert the thing the user actually complained about. `start` is meant
         * to have created a socket and nothing else; if a Chrome exists at this
         * point the adapter regressed to eager and a window just opened, so say
         * so in the transcript rather than let it pass as normal.
         */
        const eager = st.chrome_procs_live > 0;
        opts.onEvent({
          t: 'status',
          status: eager
            ? `stealth browser socket ready (${st.socket}) — WARNING: ${st.chrome_procs_live} chrome process(es) already running; ` +
              'this adapter started a browser before anything asked for one'
            : `stealth browser armed — socket ready (${st.socket}); Chrome starts on the first browser tool call, not now`,
        });
      } else {
        opts.onEvent({
          t: 'status',
          status: `stealth browser armed — Chrome starts on the first browser tool call, not now (socket ${browser.socketPath(opts.project)})`,
        });
      }
    } catch (err) {
      const e = err as Error;
      const be = err instanceof browser.BrowserError ? err : null;
      browserUnavailableReason = `${be ? `${be.code}: ` : ''}${e.message}${be?.detail ? `\n${be.detail}` : ''}`;
      opts.onEvent({ t: 'error', message: `stealth browser unavailable — ${browserUnavailableReason}`, fatal: false, advisory: true });
      opts.onEvent({
        t: 'status',
        status: 'starting session WITHOUT the stealth browser; no `mcp__stealth-browser__*` tools are attached',
      });
    }
  }

  const dispatchUnavailableReason = await prepareDispatchForSession(opts);

  if (iso === 'container' && (turnHoldSource || admissionGateFn)) {
    /*
     * FEAT-175 — the START chokepoint of the git-grant container rebuild. A RESUME (it carries the user's
     * typed message) is refused retryably, so the client / outbox keeps it in the durable outbox journal and
     * delivers it after the rebuild. A NEW session waits here, before admission (no lease, nothing run),
     * showing why; it is dropped before admission if its caller went away, and refused if the rebuild failed
     * with the container gone (the text goes back to the composer).
     */
    const hold = turnHoldOf(opts.project);
    if (hold && opts.resumeSessionId && !opts.fork) {
      opts.onEvent({ t: 'error', message: hold.message, fatal: false, retryable: true, code: 'rebuild-hold' });
      throw rebuildHoldError(hold.message);
    }
    if (admissionGateFn) {
      try {
        await admissionGateFn(opts.project.id, (s) => opts.onEvent({ t: 'status', status: s.slice(0, 300) }), opts.abandoned ?? (() => false));
      } catch (err) {
        const msg = (err as Error).message;
        opts.onEvent({ t: 'error', message: msg, fatal: true });
        throw err;
      }
    }
  }
  let launchProjectSnapshot: Project | undefined;
  if (iso === 'container') {
    /*
     * ARCH-022 — ADMISSION. Services (FEAT-112: before the container, so the network exists to join), the
     * container and the network join happen inside ONE lifecycle operation in this project's FIFO slot, and
     * the authority grants this session's LEASE before the slot is released. No stop, remove, rebuild or
     * delete can run between "the container is ready" and "this session holds it", and every later one
     * sees the lease. A newly built image never recreates the container under another session's lease
     * (FEAT-155 r5, BUG-214): that is the authority's decision, not a liveness sample taken here.
     */
    try {
      const pid = opts.project.id;
      const admitted = await admitContainer(opts.project, opts.execTag!, {
        onLog: (s) => opts.onEvent({ t: 'status', status: s.trim().slice(0, 300) }),
        // A registered project is re-read under the slot: deleted meanwhile = refused, never re-created (F6).
        current: getProject(pid) ? () => getProject(pid) : undefined,
      });
      // BUG-255 r4 — the launch account is decided against the project snapshot admission bound the
      // container's credentials from, so the declared launch account IS the container's account.
      if (admitted.admittedProject) launchProjectSnapshot = admitted.admittedProject;
    } catch (err) {
      const e = err as Error;
      /*
       * BUG-136 (second report) — `detail` is where a ContainerError puts the only actionable sentence it
       * has; keep it. A service that will not start fails the start loudly and specifically (FEAT-112).
       */
      const detail = (err instanceof ContainerError || err instanceof ServiceError) && err.detail ? `\n${err.detail}` : '';
      const msg =
        err instanceof ServiceError
          ? `service sidecar unavailable (${err.code}): ${e.message}${detail}`
          : err instanceof ContainerError
            ? `container isolation unavailable (${err.code}): ${e.message}${detail}`
            : `container isolation unavailable: ${e.message}`;
      opts.onEvent({ t: 'error', message: msg, fatal: true });
      throw new Error(msg);
    }
  } else if (opts.project.isolation === 'sandbox') {
    const msg = 'isolation "sandbox" (bubblewrap) is modelled but not implemented — set the project to "direct" or "container"';
    opts.onEvent({ t: 'error', message: msg, fatal: true });
    throw new Error(msg);
  }
  /*
   * FORK PLANNING — after ensureContainer on purpose. For isolation "container"
   * the target store dir is a host directory bind-mounted into the container, and
   * ensureContainer is what pre-creates it with the right ownership; staging into
   * it beforehand would race that.
   */
  let forkPlan: ForkPlan | undefined;
  if (opts.fork && opts.resumeSessionId) {
    /*
     * FEAT-037 P2b — forking an Orchard-owned (Codex) session is REFUSED, not
     * faked. planFork's staging copies a CLAUDE store file for the Claude CLI
     * to resume; a Codex fork would instead need thread/fork (which the wire
     * supports, fixture-proven) PLUS seeding the new thread's Orchard
     * transcript with the ancestor history so the fork's file doesn't render
     * as amnesia. That seeding is honest follow-up work; until then the
     * refusal names the alternative.
     */
    const dirs = [opts.resumeEncodedDir, encodeCwd(opts.project.hostPath)].filter((d): d is string => !!d);
    /*
     * BUG-215 round 2 — the refusal must key on the transcript's PROVIDER, not on
     * the mere presence of an Orchard-owned transcript. Since FEAT-144 a mirrored
     * CLAUDE session lives in the SAME store under provider `anthropic`
     * (CLAUDE_MIRROR_PROVIDER), so `resolveOrchardSessionFile` now hits for every
     * Claude session that has been mirrored too. Only a NON-Claude (Codex) capture
     * is the unforkable case: a Claude mirror forks via the CLAUDE store exactly
     * like any Claude session (planFork stages the CLI store file, which is where
     * the real transcript still lives). Refusing on presence alone misclassified
     * every mirrored container→direct Claude session as Codex and blocked the fork.
     */
    const orchardHit = dirs
      .map((d) => resolveOrchardSessionFile(d, opts.resumeSessionId!))
      .find((h): h is NonNullable<typeof h> => !!h);
    if (orchardHit && orchardHit.provider !== CLAUDE_MIRROR_PROVIDER) {
      const msg =
        `fork failed: ${opts.resumeSessionId} is an Orchard-owned (Codex) transcript — forking a Codex session ` +
        'is not supported yet (FEAT-037 P2b follow-up). Resume it instead, which continues the same thread.';
      opts.onEvent({ t: 'error', message: msg, fatal: true });
      throw new Error(msg);
    }
    try {
      forkPlan = planFork(opts.project, opts.resumeSessionId, opts.resumeEncodedDir);
      if (forkPlan.stagedFile) {
        opts.onEvent({
          t: 'status',
          status:
            `fork: source session lives in ${forkPlan.sourceEncodedDir} but this project resolves to ` +
            `${forkPlan.targetEncodedDir} — staged a ${forkPlan.bytes}B read-only copy as ${forkPlan.resumeSessionId} ` +
            `(resolved by ${forkPlan.resolvedBy})`,
        });
      }
    } catch (err) {
      // Truthful and specific — never a silent no-op, and never the SDK's opaque
      // error_during_execution.
      const msg = `fork failed: ${(err as Error).message}`;
      opts.onEvent({ t: 'error', message: msg, fatal: true });
      throw new Error(msg);
    }
  } else if (opts.resumeSessionId) {
    // Plain resume: catch an unresolvable id HERE, where we can say why, rather
    // than letting the SDK return `error_during_execution`.
    const why = explainUnresumable(opts.project, opts.resumeSessionId);
    if (why) {
      // BUG-090: when the id only failed because it lives under a pre-isolation
      // store dir, surface a STRUCTURED needs-fork signal the client turns into a
      // one-click fork — the prose `message` stays a readable fallback.
      opts.onEvent({
        t: 'error',
        message: why.message,
        fatal: true,
        ...(why.fork ? { needsFork: { resumeSessionId: opts.resumeSessionId, ...why.fork } } : {}),
      });
      throw new Error(why.message);
    }
  }

  /*
   * BUG-215 r3 — UNIFY AGENT MEMORY ACROSS ISOLATION MODES, before the CLI spawns
   * and reads it. A project's memory is scoped to its session-store dir, whose
   * name follows the CLI's cwd — the host path when `direct`, `/workspace/<id>`
   * when in a container. Switching isolation (or forking across it, as the
   * container→direct fork that reopened this ticket does) otherwise strands the
   * accumulated memory in the other encoding's dir and the new session starts
   * "without my notes". `ensureUnifiedMemoryDir` makes the host/direct encoding's
   * `memory` a symlink to the single canonical dir (merging, never losing, any
   * files it already held). Runs for every mode: container start funnels prior
   * direct memory into the canonical dir the container reads; direct start (incl.
   * the fork) picks up container-recorded memory. INSURANCE MUST NOT BREAK THE
   * SESSION — a failure here is a non-fatal status, exactly like the snapshot.
   */
  try {
    const u = ensureUnifiedMemoryDir(opts.project);
    if (u.linkedFrom) {
      const parts = [`agent memory unified — ${u.linkedFrom} now points at ${u.canonical}`];
      if (u.merged.length) parts.push(`merged ${u.merged.length} file(s)`);
      if (u.conflicts.length) parts.push(`kept BOTH copies of ${u.conflicts.length} name clash(es): ${u.conflicts.map((c) => `${c.name}→${c.keptAs}`).join(', ')}`);
      opts.onEvent({ t: 'status', status: parts.join('; ') });
    }
  } catch (err) {
    opts.onEvent({ t: 'error', message: `agent memory could not be unified across isolation modes (memory may not carry over): ${(err as Error).message}`, fatal: false, advisory: true });
  }

  const id = `cs-${Date.now().toString(36)}-${(++seq).toString(36)}`;

  /*
   * SESSION-START SNAPSHOT.
   *
   * Here, and not earlier: the container must already be up (so the snapshot
   * reflects the tree the agent will actually see), and not later, because the
   * SDK starts editing as soon as it spawns.
   *
   * INSURANCE MUST NOT BREAK THE THING IT INSURES. `snapshotOnSessionStart`
   * never throws — a snapshot failure is emitted as a NON-FATAL error event and
   * the session proceeds. Refusing to start a session because a backup failed
   * would trade a real capability for a hypothetical one. The UI can tell the
   * difference: `ack.startSnapshotId` is null when there is no restore point.
   */
  const snap = snapshots.snapshotOnSessionStart(opts.project, id, {
    onStatus: (status) => opts.onEvent({ t: 'status', status }),
    onError: (message) => opts.onEvent({ t: 'error', message, fatal: false, advisory: true }),
  });

  let s: AgentSession;
  try {
    s = new AgentSession(id, { ...opts, ...(launchProjectSnapshot ? { launchProject: launchProjectSnapshot } : {}), forkPlan, dispatchUnavailableReason, browserUnavailableReason });
  } catch (err) {
    discardStaged(forkPlan?.stagedFile ?? null);
    // BUG-217 round 5: the constructor spawns the CLI with the first prompt, so a
    // throw from here may come AFTER the prompt was handed over — say so, so a
    // caller never treats it as a clean pre-spawn refusal.
    if (err && typeof err === 'object') (err as { mayHaveSpawned?: boolean }).mayHaveSpawned = true;
    throw err;
  }
  s.startSnapshotId = snap.meta?.id ?? null;
  s.startSnapshotStatus = snap.status;
  s.startSnapshotError = snap.status === 'failed' ? snap.reason : null;
  sessions.set(id, s);
  if (opts.execTag) attachLease(opts.execTag, id); // ARCH-022: the lease now belongs to a registered session
  notifyAccountLaunch(s.resumeOf); // BUG-255 r2 — a resume holds its session id (and account) from construction
  return s;
}

/**
 * BUG-187 B1/I1 — adopt a surviving broker's running CLI as a live session of
 * THIS server, under the station id it already had (a tab that lived through
 * the restart reattaches to it by that id or by its sdk id). Spawns nothing,
 * sends no prompt; see AgentSession's `adopt` option. Throws when there is no
 * project to hold it (the caller then leaves the broker to its own floor).
 */
export function adoptSession(
  st: HostStatus,
  facade: { proc: SpawnedProcessLike; handle: AttachHandle },
  project: Project,
  onEvent: (e: StationEvent) => void = () => { /* detached until a tab attaches */ },
): AgentSession {
  const id = st.stationSessionId ?? `cs-adopt-${st.hostPid}`;
  const existing = sessions.get(id);
  if (existing && !existing.closed) throw new Error(`a live session ${id} already exists in this server`);
  const s = new AgentSession(id, { project, firstPrompt: '', onEvent, adopt: { st, ...facade } });
  sessions.set(id, s);
  notifyAccountLaunch(s.sdkSessionId ?? s.resumeOf); // BUG-255 r2
  return s;
}

/**
 * BUG-255 r2 — the account fact's owner (index.ts) is told whenever a launch
 * starts holding, or stops holding, an SDK session id, so it can push the
 * session's account fact to every tab. A setter, not an import, because
 * index.ts imports this module.
 */
let accountLaunchNotifier: ((sid: string) => void) | null = null;
export function setAccountLaunchNotifier(fn: ((sid: string) => void) | null): void { accountLaunchNotifier = fn; }
function notifyAccountLaunch(sid: string | null | undefined): void {
  if (!sid || !accountLaunchNotifier) return;
  try { accountLaunchNotifier(sid); } catch (err) { console.error(`[orchard] BUG-255: account launch notifier failed: ${(err as Error).message}`); }
}

export function getSession(id: string): AgentSession | undefined {
  return sessions.get(id);
}

/** Every session still live. Sessions remove themselves on close(). */
export function liveSessions(): AgentSession[] {
  return [...sessions.values()].filter((s) => !s.closed);
}

/**
 * BUG-217 round 5 — the live bridge that holds SDK session `sid`, declared by
 * its owner: the id its CLI reported, or — before the CLI's system:init — the
 * id it was started to resume. Reading only `sdkSessionId` missed a resume in
 * that window, and a second CLI could be spawned onto the same transcript (the
 * BUG-022 shape): the outbox did exactly that in testing.
 */
export function bridgeForSession(sid: string): AgentSession | undefined {
  return liveSessions().find((s) => s.sdkSessionId === sid || (s.sdkSessionId == null && s.resumeOf === sid));
}

/** Live sessions belonging to one project — used to refuse destructive container ops. */
export function liveSessionsForProject(projectId: string): AgentSession[] {
  return liveSessions().filter((s) => s.project.id === projectId);
}

/**
 * Close every live session. With `{ handoff: true }` (server restart/shutdown),
 * survivable "direct" sessions are HANDED OFF instead of closed — their broker +
 * CLI keep running in their own scope so a restart does not kill the in-flight
 * turn (FEAT-015). Non-survivable sessions (container, or survival disabled)
 * still close normally, so a container's exec is never left stranded.
 */
export async function closeAllSessions(reason = 'shutdown', opts: { handoff?: boolean } = {}): Promise<void> {
  await Promise.all([...sessions.values()].map((s) => {
    // A BUSY survivable session is handed off — that is the in-flight work
    // FEAT-015 protects. BUG-044: `busy` alone is TURN-scoped (ARCH-002), and
    // this decision closed a not-busy session whose BACKGROUND agents were
    // still working — close() reaps the broker, whose stdin-EOF the CLI obeys
    // within seconds even with a live background task (measured: heartbeat cut
    // ~4s after the shutdown SIGTERM, before boot re-adopt ever ran). So the
    // handoff also consults the SAME declared-lifetime answer the socket-close
    // paths consult: work that outlives the turn (or an unknown lifetime —
    // never coerced) is handed off too, bounded downstream by the broker's own
    // lifetime-aware abandon net + drain (session-host.mjs). Only a session
    // with nothing running and nothing outliving the turn closes here.
    if (opts.handoff && s.survivable) {
      /*
       * BUG-187 B4 — the handoff choice reads the BROKER's lifetime (the same
       * one close gate as the detached fuse and the socket release). Busy, yes
       * or unknown → hand off; only the broker's `no` closes here.
       */
      if (s.busy) { try { s.handoff(); } catch { /* best effort */ } return Promise.resolve(); }
      return s.closeLifetime().then((cl) => {
        if (cl.lifetime !== 'no') {
          try { s.handoff(); } catch { /* best effort */ }
          return;
        }
        console.log(`[orchard] ${reason}: closing idle session ${s.id} — the broker's lifetime is no (${cl.source})`);
        return s.close(reason).catch(() => {});
      }, () => { try { s.handoff(); } catch { /* best effort */ } });
    }
    return s.close(reason).catch(() => {});
  }));
  sessions.clear();
}
