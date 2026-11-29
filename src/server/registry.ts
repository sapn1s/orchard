/**
 * JSON-backed project registry. Single-user, single-process assumption; writes
 * are atomic so a crash cannot leave a half-written registry.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { dataDir, registryFile, slugify, writeAtomic, ensureDir, scratchDir, projectRoot } from '../lib/paths.ts';
// BUG-223 round 4 — the registration-time classification of `settings.laneDocker`.
// lane-docker.mjs imports only paths.ts and docker-sandbox.mjs, so there is no cycle.
import { classifyLaneDocker, type LaneDockerSetting } from '../../scripts/lib/lane-docker.mjs';
import { normalizeGitWrite, type AgentGitPolicy, type GitWriteSettingInput } from '../../scripts/lib/agent-git-policy.mjs';
import { ensureSealKey, sealGitWrite, sealLegacyOnKeyCreation, verifiedGitWrite } from '../../scripts/lib/git-write-seal.mjs';
import { grantBindingOf, bindingHolds, type RepoIdentity } from '../../scripts/lib/repo-identity.mjs';
import type { Isolation } from './events.ts';
// BUG-144 — the single Working-Agreement mutation source (wiring.ts imports only
// TYPES + toolSettingsOf back from here, and both sides use their imports lazily
// inside function bodies, so this cycle resolves cleanly at call time).
import { coherentWaStack } from './wiring.ts';
// FEAT-131 — creation-time preflight for the container default. Both of these
// modules import back from registry.ts (containerSettingsOf / snapshotSettingsOf),
// so this is a cycle; it resolves cleanly because BOTH sides use their imports
// only inside function bodies (never at module-eval time), the same discipline
// the wiring.ts cycle above relies on.
import { dockerAvailable } from './container-manager.ts';
import { reflinkProbe } from './snapshots.ts';
// FEAT-133 — provisioning does NOT import registry, so this is a plain (acyclic)
// dependency: the one owner of "is the host Playwright MCP present?" (ARCH-010).
import { hostPlaywrightBinExists } from './provisioning.ts';
import { readCatalog } from './base-releases.ts';
import {
  readGlobalDefaults,
  PROJECT_SETTINGS_SEED_KEYS,
  type GlobalDefaults,
  type ProjectSettingsSeedKey,
} from './global-settings.ts';

export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions';

/**
 * FEAT-037 P3 — which model-execution engine a session runs on.
 * 'anthropic' = ClaudeRuntime (the default; absent in registries written
 * before this field existed, so read it through `providerOf()`).
 * 'openai' = CodexRuntime (the Codex CLI's app-server, subscription-billed).
 */
export type Provider = 'anthropic' | 'openai';

/** Resolved provider for a project — absent stored value = 'anthropic'. */
export function providerOf(project: Project): Provider {
  return project.settings.provider ?? 'anthropic';
}

export interface Mount {
  hostPath: string;
  containerPath: string;
  readOnly: boolean;
}

/** One entry in a project's ordered instruction stack. */
export interface InstructionRef {
  templateId: string;
  /** Overrides the template's default mode when set. */
  mode?: 'append' | 'replace';
  enabled: boolean;
}

/** Per-project container knobs. Only meaningful when isolation === 'container'. */
export interface ContainerSettings {
  /**
   * Override the image. Empty/null = Claude Station builds and manages its own
   * image (src/server/container/Dockerfile) pinned to the host uid/gid.
   */
  image: string | null;
  /**
   * Mount /var/run/docker.sock into the container. OFF by default and it must
   * stay an explicit opt-in: on a rootful daemon this is equivalent to handing
   * the container root on the host, which voids every other hardening flag.
   */
  dockerSocket: boolean;
  memoryMb: number;
  pidsLimit: number;
  /**
   * GPU passthrough (`docker create --gpus all`). Tri-state:
   *   'auto' — on IFF the host actually supports it (nvidia-smi present AND the
   *            docker daemon has an nvidia runtime or CDI configured). This is
   *            the default: a project pays nothing on a host with no GPU stack,
   *            and gets the GPU automatically once the host is set up — matching
   *            "on by default when the host supports it". See hostGpuAvailable().
   *   'on'   — force it on. `docker create` will fail loudly if the host lacks
   *            the toolkit; that surfaced error is better than a silent no-op.
   *   'off'  — never, even on a capable host (a project that wants no GPU blast
   *            radius). Blast radius matters because `--gpus all` on a rootful
   *            daemon exposes ALL host GPUs, incl. the display GPU, to the
   *            container — so this stays a per-project knob, not a global on.
   */
  gpu: 'auto' | 'on' | 'off';
  /**
   * Extra environment variables set on the session container (`docker create
   * --env`). Propagates to the CLI and everything it spawns inside. Project
   * scope only — same reason mounts are (see desiredBinds / FEAT-145): env is
   * baked into the container at create time, so a per-session value would
   * recreate the container under every other session on the project. Use it for
   * things like PYTHONPATH; secrets belong in a mounted file, not here.
   */
  env: Record<string, string>;
  /**
   * FEAT-155 item 3 — mount the repo at BARE `/workspace` (and run there)
   * instead of `/workspace/<id>`, for projects whose scripts hardcode
   * `/workspace/...`. Default false. Session-history identity does NOT move with
   * it: the host store dir stays `containerStoreDirName(project)` either way
   * (container-manager.ts owns that fact), only the container side of the
   * history bind follows the cwd. Toggling it is drift (workdir + bind change),
   * so it recreates the container once.
   */
  workspaceRoot: boolean;
  /**
   * FEAT-155 round 5 — build this project's image from a Dockerfile IN ITS OWN
   * REPO (path relative to the repo root), instead of using `image` or
   * Orchard's own. Orchard builds it with the repo as context, tags it with a
   * hash of the Dockerfile + build inputs, rebuilds when that changes (checked
   * at every session launch), and keeps the last good image running when a
   * build fails. Wins over `image` when both are set (`imageSourceOf` in
   * container-manager.ts is the one place that decides). The Dockerfile
   * controls image CONTENTS only: user, entry command, capabilities, mounts,
   * GPU, memory and network are pinned by Orchard at `docker create`.
   */
  dockerfile: string | null;
  /**
   * FEAT-200 — container ports published on this machine's LOOPBACK only
   * (`docker create -p 127.0.0.1:<hostPort>:<containerPort>`). The host IP is
   * deliberately not a field: `createArgs` always writes 127.0.0.1, so a
   * non-loopback publish cannot be expressed. Written by the user (the drawer, a
   * user-only PATCH) or by the user's approval of an agent's access request —
   * never by the agent. Default empty.
   */
  ports: PortPublish[];
  /**
   * FEAT-157 — the Orchard base release this project is pinned to, plus skipped
   * and deferred versions. Written ONLY by the base-update routes, project
   * creation and the one-time migration (never the settings PATCH); read through
   * `container-manager.ts` `basePinRawOf` / `base-releases.ts` `parsePin`, and the
   * target a launch builds comes from `base-releases.ts` `baseTarget` alone.
   * Absent on registries written before FEAT-157 (the migration fills it).
   */
  base?: import('./base-releases.ts').BasePin | null;
}

/** FEAT-200 — one loopback port publish: container port `containerPort` on 127.0.0.1:`hostPort`. */
export interface PortPublish {
  hostPort: number;
  containerPort: number;
}

export function defaultContainerSettings(): ContainerSettings {
  return { image: null, dockerSocket: false, memoryMb: 8192, pidsLimit: 4096, gpu: 'auto', env: {}, workspaceRoot: false, dockerfile: null, ports: [] };
}

/** Container settings with defaults filled in for registries written earlier. */
export function containerSettingsOf(project: Project): ContainerSettings {
  return { ...defaultContainerSettings(), ...(project.settings.container ?? {}) };
}

/**
 * FEAT-112 — a per-project service sidecar (Redis, Mongo, Postgres, …). Each
 * declared service is a container Claude Station brings up on a per-project
 * Docker network alongside the session container, reachable from inside the
 * session by `name` over embedded DNS. This is the standard dev-container model:
 * it needs no elevated capability (unlike the docker-socket toggle) and keeps the
 * per-project isolation boundary intact.
 *
 * Services are OFF by default — the array is empty — so a project pays nothing
 * until it declares one. A user turns a service off by deleting its row; the next
 * `ensureServices` reconciles the running container away (see service-manager.ts).
 */
export interface ServiceEnvVar {
  key: string;
  value: string;
}
export interface ServiceSpec {
  /**
   * Hostname the session container reaches this service by, unique within the
   * project. Must be a DNS label: lowercase, starts with a letter,
   * `[a-z][a-z0-9-]{0,30}`. It is the network alias, so `redis` resolves to this
   * container from inside the session.
   */
  name: string;
  /** Image to run, e.g. `redis:7-alpine`, `mongo:7`. */
  image: string;
  /** Environment passed to the service container (`POSTGRES_PASSWORD`, …). */
  env?: ServiceEnvVar[];
  /**
   * Container path to persist to a per-project named Docker VOLUME (`/data` for
   * Redis, `/data/db` for Mongo). Empty/null = ephemeral (data is discarded when
   * the service container is removed). The volume lives in Docker's own storage,
   * NEVER in the user's project repo, and survives a session-container rebuild.
   */
  dataPath?: string | null;
}

/**
 * Declared services with per-item defaults filled in. Read services through this,
 * never `project.settings.services` directly, so a caller never re-derives the
 * `env: []` / `dataPath: null` defaults (CONVENTIONS: whoever owns a fact writes
 * it once).
 */
export function servicesOf(project: Project): ServiceSpec[] {
  return (project.settings.services ?? []).map((s) => ({
    name: s.name,
    image: s.image,
    env: s.env ?? [],
    dataPath: s.dataPath ?? null,
  }));
}

/**
 * Per-project stealth browser. Only meaningful when `enabled`; the browser
 * itself always runs on the HOST regardless of isolation (see browser.ts).
 */
export interface BrowserSettings {
  enabled: boolean;
  /** Idle shutdown for the daemon. Adapter default is 15 min when omitted. */
  idleMs?: number | null;
}

export function defaultBrowserSettings(): BrowserSettings {
  return { enabled: false, idleMs: null };
}

/** Browser settings with defaults filled in for registries written earlier. */
export function browserSettingsOf(project: Project): BrowserSettings {
  return { ...defaultBrowserSettings(), ...(project.settings.browser ?? {}) };
}

/**
 * Per-project attachable dev tools (FEAT-025). These are MCP servers Claude
 * Station hands a launched session, governed by the same attach seam the stealth
 * browser uses (see src/server/tools.ts `plannedMcpServers`). Each is a plain
 * per-project opt in/out that actually changes the `mcpServers` config the
 * session receives — not just a stored flag.
 *
 * `serena` defaults ON: it is the repo's dogfooded default (LSP-backed symbol
 * tools, see FEAT-025) and making it default-off would silently regress every
 * current session.
 *
 * FEAT-133 split the "default" into two facts that used to be one:
 *   - `defaultToolSettings()` below is the READ-TIME backfill for a project whose
 *     stored `tools` object is absent or partial (rows written before a key
 *     existed). It stays CONSERVATIVE — `playwright:false`, `openaiDispatch:false`
 *     — precisely so an EXISTING project's effective launch config never changes
 *     when a new-project default flips. Do NOT read this to decide what a NEW
 *     project gets.
 *   - `resolveNewProjectToolSettings()` is the CREATION default for a NEW project
 *     (owner's decision, FEAT-133): OpenAI dispatch ON, and Playwright ON when a
 *     preflight says it will actually work. It is server-only and stored
 *     concretely, so there is no client copy of it to drift (ARCH-010).
 */
export interface ToolSettings {
  /** Serena LSP MCP — symbol-level code tools. Repo default is ON. */
  serena: boolean;
  /** Playwright MCP — browser automation. New projects default ON iff its binary preflights. */
  playwright: boolean;
  /** Host-brokered OpenAI dispatch. Credentials remain on the host. New projects default ON. */
  openaiDispatch: boolean;
}

/**
 * READ-TIME backfill only (see the interface note). Conservative on purpose — the
 * NEW-project default lives in `resolveNewProjectToolSettings`, not here.
 */
export function defaultToolSettings(): ToolSettings {
  return { serena: true, playwright: false, openaiDispatch: false };
}

/** Tool settings with defaults filled in for registries written earlier. */
export function toolSettingsOf(project: Project): ToolSettings {
  return { ...defaultToolSettings(), ...(project.settings.tools ?? {}) };
}

/**
 * Per-project reflink snapshots. See src/server/snapshots.ts for the mechanism.
 *
 * `enabled: null` means AUTO, and auto is not the same as off: it resolves to ON
 * for `isolation: 'container'` and OFF for everything else. Container sessions
 * bind-mount the real project directory, which is the gap this closes; `direct`
 * sessions are opt-in because the user is watching them. Read the resolved value
 * through `snapshotSettingsOf()` and never re-derive it in a caller.
 */
export interface SnapshotSettings {
  enabled: boolean | null;
  /** How many snapshots to retain per project, newest first. */
  keep: number;
  /**
   * Directory NAMES (not paths) skipped at any depth. These are the file-count
   * cost driver and are all recreatable from a lockfile or a build.
   * `.git` is rejected by the validator — it is the single thing most worth restoring.
   */
  exclude: string[];
}

export const DEFAULT_SNAPSHOT_EXCLUDE = [
  'node_modules', '.venv', 'venv', '__pycache__', 'target', 'dist', 'build', '.next', '.cache',
];

export function defaultSnapshotSettings(): SnapshotSettings {
  return { enabled: null, keep: 10, exclude: [...DEFAULT_SNAPSHOT_EXCLUDE] };
}

/** Snapshot settings with defaults filled in AND `enabled: null` resolved. */
export function snapshotSettingsOf(project: Project): SnapshotSettings & { enabled: boolean; source: 'project' | 'auto-container' | 'auto-off' } {
  const merged = { ...defaultSnapshotSettings(), ...(project.settings.snapshots ?? {}) };
  if (typeof merged.enabled === 'boolean') return { ...merged, enabled: merged.enabled, source: 'project' };
  const auto = project.isolation === 'container';
  return { ...merged, enabled: auto, source: auto ? 'auto-container' : 'auto-off' };
}

/**
 * FEAT-083: the structured response digest (a leading ```orchard-digest fence
 * the transcript renderer lifts into a compact, importance-weighted list). This
 * is a CLIENT-side render feature; the only server surface is this opt-OUT flag.
 * Default ENABLED. A project sets `enabled: false` to suppress parsing entirely,
 * so the renderer falls back to plain prose. Read through `responseDigestOf()`.
 *
 * FEAT-084: `enabled` now ALSO gates INJECTION — a project with the digest on
 * gets the condensed `orchard-digest` instruction folded into every session's
 * system prompt (templates.ts#responseFormatSection, at the agent-bridge launch
 * site), so the format works by construction and not by the agent's memory.
 * `guidance` is an optional short per-project nudge (verbosity/detail/style/when
 * to emit) appended under a `## Project override` subhead inside that injected
 * section. It can only steer tone — it cannot change the fixed JSON schema, the
 * fence name, or the fail-closed fallback — and is validated (length-capped,
 * control-char-rejected) in validate.ts. Absent/undefined for old registries.
 */
export interface ResponseDigestSettings {
  enabled: boolean;
  guidance?: string | null;
}

export function defaultResponseDigestSettings(): ResponseDigestSettings {
  return { enabled: true };
}

/** Response-digest settings with defaults filled in for registries written earlier. */
export function responseDigestOf(project: Project): ResponseDigestSettings {
  return { ...defaultResponseDigestSettings(), ...(project.settings.responseDigest ?? {}) };
}

/**
 * FEAT-096 phase 2 — per-project enforcement of the orchestrator tool profile.
 *
 * DEFAULT OFF, and that is not timidity: turning this on removes tools from a
 * session, so it is tried on ONE project before the fleet and reverts by
 * setting `enabled: false` (no restart, no migration, nothing to undo — the
 * next session simply launches without the hook).
 *
 * WHY IT IS NOT `allowedTools` / `disallowedTools`, which already exist two
 * fields above and are what FEAT-096's ticket said to use: `allowedTools` is an
 * auto-approve list and does not restrict anything (SDK sdk.d.ts:1368-1374),
 * and `disallowedTools` is process-wide — it strips the tool from dispatched
 * SUBAGENTS too, which was proven live on 2026-08-25 and is the one outcome
 * this must not produce. The policy therefore rides a `PreToolUse` hook, the
 * only place in this harness carrying `agent_id` (the orchestrator-vs-lane
 * discriminator). The decision itself lives in
 * `scripts/lib/orchestrator-profile.mjs#decide` and is imported, never
 * reimplemented (ARCH-008). Consumed at claude-runtime.ts.
 */
export interface OrchestratorProfileSettings {
  enabled: boolean;
}

export function defaultOrchestratorProfileSettings(): OrchestratorProfileSettings {
  // FEAT-096 (fixing round 3): the orchestrator profile is on by default.
  // It only strips inline read tools so an orchestrator session dispatches
  // instead of investigating inline; it does NOT isolate a session from the
  // host, so it is safe for every project (including live-bot ones). The user
  // endorsed profile-on fleet-wide, so a newly-created/added project — and any
  // legacy registry row written before FEAT-096 with no field — reads as
  // enabled unless a stored `enabled: false` explicitly turns it off (the
  // per-project toggle remains the escape hatch; an explicit false persists
  // through updateProject's merge).
  return { enabled: true };
}

/** Profile settings with defaults filled in for registries written before FEAT-096. */
export function orchestratorProfileOf(project: Project): OrchestratorProfileSettings {
  return { ...defaultOrchestratorProfileSettings(), ...(project.settings.orchestratorProfile ?? {}) };
}

/**
 * BUG-144 — the current Working-Agreement method version. Bumping this is how a
 * future method change re-qualifies every project for a re-backfill (a row
 * stamped at an older version becomes a candidate again). Kept deliberately
 * simple: the coherent v1+v2 stack is version 1, the standalone condensed v3
 * default is version 2, and the standalone v4 default (supersedes v1/v2/v3) is
 * version 3.
 */
export const CURRENT_METHOD_VERSION = 3;

/**
 * The recorded method version for a project. 0 = no decision recorded yet (the
 * row predates FEAT-089's auto-attach) — i.e. a backfill candidate. Any positive
 * value = the method decision was made at that version and must not be
 * re-touched by a backfill for that version (this is what keeps a deliberate
 * opt-out expressible; see ProjectSettings.methodVersion).
 */
export function methodVersionOf(p: Project): number {
  const v = p.settings?.methodVersion;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

export interface ProjectSettings {
  /**
   * Optional in stored JSON (older registries have no key); read it through
   * `providerOf()`. Default 'anthropic' — zero behaviour change for existing
   * projects.
   */
  provider?: Provider;
  model: string | null;
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null;
  /**
   * FEAT-145 step 4 — the Claude account this project's sessions use. `null` =
   * inherit the machine default (`GlobalDefaults.claudeAccount`), resolved LIVE
   * at session start by `pickOverridable` → `applyGlobalDefaults`. A non-null
   * value is an account id minted by `claude-accounts.ts` and pins the project
   * to that account regardless of the machine default. Optional in stored JSON
   * (older registries have no key → treated as `null`/inherit). Seeded onto new
   * rows via the `'projectSettings'` SEED_CHANNEL, and (step 5) the base for the
   * per-session override on `direct` projects.
   */
  claudeAccount: string | null;
  maxBudgetUsd: number | null;
  permissionMode: PermissionMode;
  allowedTools: string[];
  disallowedTools: string[];
  mounts: Mount[];
  instructions: InstructionRef[];
  /** Optional in stored JSON; read it through `containerSettingsOf()`. */
  container?: ContainerSettings;
  /**
   * FEAT-112: per-project service sidecars. Optional in stored JSON (absent =
   * none); read it through `servicesOf()`. An array PATCH REPLACES the whole list
   * (like `mounts`), which is how deleting a row removes a service.
   */
  services?: ServiceSpec[];
  /** Optional in stored JSON; read it through `browserSettingsOf()`. */
  browser?: BrowserSettings;
  /** Optional in stored JSON; read it through `toolSettingsOf()`. */
  tools?: ToolSettings;
  /** Optional in stored JSON; read it through `snapshotSettingsOf()`. */
  snapshots?: SnapshotSettings;
  /** FEAT-083: optional in stored JSON; read it through `responseDigestOf()`. */
  responseDigest?: ResponseDigestSettings;
  /** FEAT-096: optional in stored JSON; read it through `orchestratorProfileOf()`. */
  orchestratorProfile?: OrchestratorProfileSettings;
  /**
   * BUG-144 — the Working-Agreement method version whose DECISION has been
   * recorded for this project. Absent/0 (`methodVersionOf`) = the row predates
   * the FEAT-089 auto-attach and is a backfill candidate. A non-zero stamp means
   * the method decision has been made once — applied (WA in `instructions`) OR
   * deliberately declined (`applyMethod:false` → `instructions: []` AND stamped)
   * — so a backfill re-run skips it and can never silently override an opt-out.
   * Read it through `methodVersionOf()`.
   */
  methodVersion?: number;
  /**
   * BUG-223 round 4 — which Docker daemon this project's DIRECT sessions and its
   * dispatched lanes reach: 'sandbox' (the FEAT-158 sandbox: DOCKER_HOST at its socket,
   * inherited by every child) or 'host' (the host daemon, for a project whose own
   * compose stack lives there). DECLARED, never derived at spawn (ARCH-010): written
   * once at registration by `classifyLaneDocker` (sandbox iff the project holds an
   * Orchard checkout), once for older rows by scripts/classify-lane-docker.mjs, and
   * flipped by the user in Settings → Isolation. Read only by `laneDockerEnv`
   * (scripts/lib/lane-docker.mjs), from this registry. Absent = undeclared, which that
   * reader treats as 'sandbox' (fail-safe) and logs. Container sessions are unaffected
   * (their `docker exec` runs with the server's env).
   */
  laneDocker?: LaneDockerSetting;
  /**
   * FEAT-164 — the AGENT GIT POLICY for this project: may agents' work reach the real
   * repo (`commit`), its remote (`push`), and under what scope (`scope`, the user's
   * note; blank = undetermined = soft releases), with the release cadence overrides.
   * DECLARED here, once (ARCH-010): written only by `setGitWritePolicy` (the settings
   * route and the legacy grant route), never by the generic settings PATCH (which
   * rejects the key); read only through `gitWritePolicyOf`, which applies the ONE rule
   * (scripts/lib/agent-git-policy.mjs normalizeGitWrite). Absent = no agent commits
   * (the default). Legacy `{ permanent: true }` (r1) still reads, as release mode.
   */
  gitWrite?: GitWriteSetting | null;
}

/** FEAT-164 — the stored shape of `settings.gitWrite` (see ProjectSettings.gitWrite). */
export interface GitWriteSetting {
  commit?: boolean;
  push?: boolean;
  scope?: string | null;
  release?: GitWriteSettingInput['release'];
  /** FEAT-190 — per-repo cross-repo opt-out map (keyed by the target repo's git common dir). */
  repoOverrides?: GitWriteSettingInput['repoOverrides'];
  /** FEAT-191 — the per-project branch-mode pilot grant; persisted so it survives a sealed save. */
  branchMode?: GitWriteSettingInput['branchMode'];
  /** r1 legacy shape only; never written any more. */
  permanent?: boolean;
  /** FEAT-164 option A — HMAC by the one writer (scripts/lib/git-write-seal.mjs); unsealed = none. */
  seal?: string;
  /** FEAT-164 grant binding — the repo identity granted (scripts/lib/repo-identity.mjs); a mismatch voids it. */
  repo?: RepoIdentity | null;
  grantedAt?: string;
  grantedVia?: string;
}

/** FEAT-164 — THE reader of a project's agent git policy (normalised; mode none on any
 * unreadable/absent value). Throws only if the registry itself is unreadable. */
export function gitWritePolicyOf(projectId: string): AgentGitPolicy {
  const p = getProject(projectId);
  const gw = p?.settings?.gitWrite ?? null;
  const policy = normalizeGitWrite(gw);
  // FEAT-164 grant binding: a standing grant counts only while the project's path resolves
  // to the repo identity it was given for (sealed in `repo`). A changed path, symlink
  // target or .git voids it; no binding = void (fail closed). Mode none needs no check.
  if (policy.mode !== 'none' && !bindingHolds((gw as GitWriteSetting | null)?.repo ?? null, p?.hostPath)) {
    return normalizeGitWrite(null);
  }
  return policy;
}

/** FEAT-164 — the repo identity the project's standing grant is bound to (display/tests). */
export function gitWriteBindingOf(projectId: string): RepoIdentity | null {
  return (getProject(projectId)?.settings?.gitWrite as GitWriteSetting | null | undefined)?.repo ?? null;
}

/**
 * FEAT-190 r3 — the OPTIMISTIC-CONCURRENCY revision of a project's stored agent-git policy
 * (coordinator decision, two-break rule). Every setGitWritePolicy write refreshes `grantedAt` and
 * so re-seals the value, so a hash of the stored seal is a per-write revision token that changes on
 * every change (grant, revoke, path-change revoke) and is tamper-evident (the seal is the one
 * writer's HMAC). No grant yet → the seal is absent → a fixed "empty" revision, which the first PUT
 * carries and matches. The git-write-policy PUT route refuses a save whose carried revision differs
 * from this (409), making "a save stores something other than what the user saw" impossible by
 * construction, independent of any client race. It is a concurrency token, NOT a security boundary
 * (the seal still guards the policy content); a tampered seal at worst yields a spurious 409.
 */
export function gitWriteRevisionOf(projectId: string): string {
  const gw = getProject(projectId)?.settings?.gitWrite as GitWriteSetting | null | undefined;
  const seal = gw && typeof gw.seal === 'string' ? gw.seal : '';
  return createHash('sha256').update(`orchard-feat190-gitwrite-rev-v1\0${seal}`).digest('hex').slice(0, 16);
}

/** FEAT-164 — the git-grant store's projection: a STANDING grant exists iff agent commits
 * are granted (mode ≠ none). It lets agents write scratch/fixture repos; which REAL repo
 * writes are allowed is the shim-decide guard's job (agent-git-policy decideByTarget).
 * `grantedAt` is the incarnation the store binds claims to: every save stamps a new one,
 * so a claim minted under one policy never survives a change. Throws only if the registry
 * is unreadable, which the store treats as "no grant" (fail closed). */
export function gitWritePermanentOf(projectId: string): { permanent: boolean; grantedAt?: string; grantedVia?: string } | null {
  const p = gitWritePolicyOf(projectId);
  if (p.mode === 'none') return null;
  return { permanent: true, grantedAt: p.grantedAt ?? 'legacy', grantedVia: p.grantedVia ?? 'user' };
}

/** FEAT-164 — THE ONE WRITER of the agent git policy. `value: null` revokes commit and
 * push but keeps the scope note and cadence for a later re-grant. */
export function setGitWritePolicy(projectId: string, value: GitWriteSettingInput | null, opts: { via?: string } = {}): Project {
  const cur = getProject(projectId)?.settings?.gitWrite ?? null;
  const prev = normalizeGitWrite(cur);
  const keepRelease = cur && typeof cur === 'object' && cur.release && typeof cur.release === 'object' ? cur.release : undefined;
  // FEAT-190 — preserve the per-repo cross-repo opt-out map across a save unless the caller
  // sends a new one, and keep it across a revoke (it is inert while mode is none).
  const keepOverrides = cur && typeof cur === 'object' && cur.repoOverrides && typeof cur.repoOverrides === 'object' ? cur.repoOverrides : undefined;
  const overrides = value && value.repoOverrides !== undefined ? value.repoOverrides : keepOverrides;
  // FEAT-191 — preserve the branch-mode pilot grant across a save unless the caller sends a new one,
  // and keep it across a revoke (inert while commit is false). Without this the sealed `next` object
  // dropped branchMode on every save, so branch mode could never be persisted and the pilot could
  // never be turned on. Mutual exclusivity with release.opt_in is enforced at the PUT route
  // (validatePolicyInput) and again fail-closed on read (normalizeGitWrite).
  const keepBranchMode = cur && typeof cur === 'object' && cur.branchMode && typeof cur.branchMode === 'object' ? cur.branchMode : undefined;
  const branchMode = value && value.branchMode !== undefined ? value.branchMode : keepBranchMode;
  // FEAT-190 — ALWAYS store a release object carrying an explicit `opt_in`, so the reader can tell a
  // NEW record from a legacy one (normalizeGitWrite). CRITICAL (IV run 93ad10c2 BROKEN): when the
  // caller does NOT specify release intent, `opt_in` PRESERVES the record's CURRENT effective mode
  // (`prev.mode === 'release'`) rather than defaulting false — otherwise a compat/CLI re-grant
  // (setGitWritePermanent, which sends no release) would stamp opt_in:false on a LEGACY blank-scope
  // release grant and silently flip it to scoped + direct push. A plain NEW grant (no prior record,
  // prev.mode 'none') still gets opt_in:false → scoped, which is the intended default.
  const relOptIn = value && value.release && typeof value.release.opt_in === 'boolean'
    ? value.release.opt_in
    : prev.mode === 'release';
  const next: GitWriteSetting = value
    ? { commit: value.commit, push: value.commit && value.push, scope: value.scope, release: { ...(keepRelease || {}), ...(value.release || {}), opt_in: relOptIn }, ...(overrides ? { repoOverrides: overrides } : {}), ...(branchMode ? { branchMode } : {}) }
    : { commit: false, push: false, scope: prev.scope, ...(keepRelease ? { release: keepRelease } : {}), ...(overrides ? { repoOverrides: overrides } : {}), ...(branchMode ? { branchMode } : {}) };
  next.grantedAt = new Date().toISOString();
  next.grantedVia = String(opts.via || 'user');
  // FEAT-164 option A (S1): the one writer seals; every load verifies (sealGateOnLoad).
  const row = getProject(projectId);
  if (!row) throw new Error(`setGitWritePolicy: no project ${JSON.stringify(projectId)}`);
  // The grant binding: the repo identity this policy is given for, inside the seal.
  next.repo = grantBindingOf(row.hostPath); // identity + local remotes recorded NOW (the user's act)
  const sealed = sealGitWrite(ensureSealKey(dataDir()).key, row, next as Record<string, unknown>);
  return updateProject(projectId, { settings: { gitWrite: sealed } as unknown as ProjectSettings });
}

/** FEAT-164 r1 route compatibility (`POST git-write-grant {scope:'permanent'}`, the CLI's
 * --permanent): grant/revoke COMMIT keeping the note, push and cadence as they were.
 * Goes through the one writer. */
export function setGitWritePermanent(projectId: string, on: boolean, opts: { via?: string } = {}): Project {
  const cur = normalizeGitWrite(getProject(projectId)?.settings?.gitWrite ?? null);
  // FEAT-190 r3 (IV run fd9c30b8) — a FRESH standing grant made through this route (the
  // dashboard "Allow permanently" and `git-grant.mjs --permanent`) must default push ON, exactly
  // like the panel's PUT (success criterion: "a grant with defaults allows commit AND push").
  // Before this it inherited cur.push (false on a fresh project), so the CLI/legacy route stored a
  // commit-only grant and the host refused pushes. An EXISTING grant's explicit push is preserved
  // (mode !== 'none'), so a prior push:false opt-out is never silently re-enabled.
  const push = on ? (cur.mode === 'none' ? true : cur.push) : false;
  return setGitWritePolicy(projectId, on ? { commit: true, push, scope: cur.scope } : null, opts);
}

/**
 * BUG-138 — WHAT IDENTIFIES THIS PROJECT, recorded per project while the
 * directory still exists.
 *
 * Sessions are indexed by the WORKING DIRECTORY (`~/.claude/projects/<encoded
 * cwd>/`), and the registry row's only link to them is `hostPath`. Rename the
 * directory and that link is a fact re-derived from an artifact that no longer
 * carries it: nothing left on disk says "this row and that history are the same
 * project".
 *
 * There is deliberately NO single identity rule here, because there isn't one:
 *  - a directory that is not a repo has nothing but its path;
 *  - a worktree, a fork or a second checkout SHARES a remote with another
 *    project, so a remote match there would repoint the wrong row;
 *  - a plain one-checkout repo has a remote that really is unique to it.
 * So identity is a per-project fact, declared once at the moment the row is
 * written, and corrected later if it was wrong — never re-derived at the moment
 * of need, when the evidence is exactly what has gone missing.
 *
 * `kind: 'path-only'` is a real, honest answer: such a project cannot be
 * followed automatically and must ask. Absent field = a row written before this
 * existed, treated as 'path-only' (see `identityOf`) — and unknowable in
 * retrospect once the directory is gone, which is precisely the gap this closes
 * going forward. Identity NEVER decides on its own; it only lets a candidate be
 * offered as a verified match instead of a guess.
 */
export interface ProjectIdentity {
  /** 'git-remote' = matchable. 'path-only' = the path is all there is. */
  kind: 'git-remote' | 'path-only';
  /** `git remote get-url origin` when kind is 'git-remote', else null. */
  remoteUrl: string | null;
  capturedAt: string;
  /** The path it was captured from — so a stale capture is legible. */
  capturedFrom: string;
}

/** Recorded identity, or the honest default for a row written before it existed. */
export function identityOf(p: Project): ProjectIdentity {
  const i = p.identity;
  if (i && (i.kind === 'git-remote' || i.kind === 'path-only')) return i;
  return { kind: 'path-only', remoteUrl: null, capturedAt: p.createdAt, capturedFrom: p.hostPath };
}

/**
 * Read a directory's identity NOW. Only ever called with a path that exists —
 * an absent directory cannot be interrogated, which is the whole problem.
 */
export function captureIdentity(hostPath: string): ProjectIdentity {
  const capturedAt = new Date().toISOString();
  let remoteUrl: string | null = null;
  try {
    if (fs.existsSync(path.join(hostPath, '.git'))) {
      const out = execFileSync('git', ['-C', hostPath, 'remote', 'get-url', 'origin'], {
        encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      remoteUrl = out || null;
    }
  } catch {
    remoteUrl = null; // no repo, no origin, or git missing — 'path-only' is the truth then
  }
  return remoteUrl
    ? { kind: 'git-remote', remoteUrl, capturedAt, capturedFrom: hostPath }
    : { kind: 'path-only', remoteUrl: null, capturedAt, capturedFrom: hostPath };
}

export interface Project {
  id: string;
  name: string;
  hostPath: string;
  /**
   * BUG-138 — every hostPath this project has had before the current one,
   * newest first. NOT history for its own sake: `sessionsForProject` merges the
   * store dir of each, so repointing a renamed project carries its sessions
   * instead of stranding them under the old encoded cwd. Maintained by
   * `updateProject`; repointing BACK removes that path from the list again, so
   * the whole thing is reversible in both directions.
   */
  pastPaths?: string[];
  /** BUG-138 — see ProjectIdentity. Captured on add and on repoint only. */
  identity?: ProjectIdentity;
  isolation: Isolation;
  /**
   * FEAT-131 — an audit trail of the creation-time isolation preflight, present
   * ONLY on projects created after that landed and ONLY when the container
   * default was in play (an explicit `isolation` on the create request skips the
   * preflight entirely, so honours the caller and leaves this absent). It records
   * what the default WANTED and what it RESOLVED to, so a project that came out
   * `direct` on a container-default machine explains itself instead of looking
   * like a bug. Never read to drive behaviour — `isolation` is the ground truth.
   */
  isolationPreflight?: IsolationPreflight;
  /**
   * FEAT-133 — audit trail of the creation-time tool-default preflight, present
   * ONLY on projects created after that landed and ONLY when the NEW-project tool
   * defaults were in play (an explicit `settings.tools` on the create request
   * skips it, honouring the caller). It records that Playwright was WANTED on and
   * whether the host binary preflight let it stay on, so a project that came out
   * with Playwright OFF on a default-ON machine explains itself. Never read to
   * drive behaviour — `settings.tools` is the ground truth.
   */
  toolPreflight?: ToolPreflight;
  settings: ProjectSettings;
  /**
   * FEAT-200 r6 — monotonic EDIT VERSIONS of `settings.container.env` (per key) and `settings.container.ports` (per
   * host port). Stamped ONLY by `updateProject`, in the same atomic registry write as the edit: every write that
   * CHANGES a key's value (set, change, delete) or a host port's mapping (add, remap, remove) bumps that key's
   * version, except the access layer's commit of approved requests (`{ accessCommit: true }`). Structural, not by
   * value: K old→new→old is two bumps, an add-then-delete is two bumps. An approved-but-unapplied access request
   * records the versions of the keys/ports it names; any change cancels it (access-channel.ts `editsSince`).
   * Never accepted from a patch. Optional in stored JSON (absent = no edits yet); read through `accessEditsOf`.
   */
  accessEdits?: AccessEdits;
  /**
   * FEAT-200 r7 — the ONE owner of the fact "access request R was committed": the ids of the approved requests whose
   * ops were folded into `settings.container` BY THE SAME atomic registry write that put this list here (written only
   * by `updateProject(…, { accessCommit: true, committed })`; a patch can never set it, every other write keeps it).
   * Every reader of request state (access-requests.ts `committedInSettings`) treats an id here as committed, never
   * cancelled / refused / superseded, whatever the access store says; the store's own mark is a derived convenience
   * reconciled from this. An id leaves the list on a later commit once the store has recorded it as committed.
   */
  accessCommitted?: string[];
  /**
   * FEAT-200 r8 — this row's INCARNATION: an immutable random token set once, when the row is created
   * (`createProject`, `ensureScratchProject`), and copied by every later write (`updateProject` forces it; a patch
   * can never set it). A project id can be REUSED (delete + re-add under the same name, scratch delete + re-ensure);
   * an incarnation never is. Access requests are bound to the incarnation they were raised against, so a request of
   * a removed project is never read against the row that took its id (access-requests.ts `classify`). Rename and
   * repoint keep it (same project). Absent on rows created before r8: read through `incarnationOf` (= createdAt,
   * which is just as immutable).
   */
  incarnation?: string;
  createdAt: string;
  updatedAt: string;
}

/** FEAT-200 r8 — see Project.incarnation. Legacy rows (no token) are identified by their immutable createdAt. */
export function incarnationOf(p: Pick<Project, 'incarnation' | 'createdAt'>): string {
  return typeof p.incarnation === 'string' && p.incarnation ? p.incarnation : `created:${p.createdAt}`;
}

function newIncarnation(): string {
  return `inc-${randomUUID()}`;
}

/** FEAT-200 r6 — see Project.accessEdits. Keys: env var name; host port as a decimal string. */
export interface AccessEdits {
  env: Record<string, number>;
  ports: Record<string, number>;
}

/** FEAT-200 r6 — the project's container env/port edit versions (absent key = 0). */
export function accessEditsOf(p: Project): AccessEdits {
  const e = p.accessEdits;
  return { env: { ...(e?.env ?? {}) }, ports: { ...(e?.ports ?? {}) } };
}

/**
 * FEAT-200 r6 — the edit versions after a write from `before` to `after` container settings: every env key whose
 * value or presence changed and every host port whose mapping changed (added, remapped, removed) is bumped by one.
 * Pure. Used only by `updateProject`.
 */
export function bumpAccessEdits(prev: AccessEdits, before: Partial<ContainerSettings> | undefined, after: Partial<ContainerSettings> | undefined): AccessEdits {
  const out: AccessEdits = { env: { ...prev.env }, ports: { ...prev.ports } };
  const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
  const be = (before?.env && typeof before.env === 'object' ? before.env : {}) as Record<string, string>;
  const ae = (after?.env && typeof after.env === 'object' ? after.env : {}) as Record<string, string>;
  for (const k of new Set([...Object.keys(be), ...Object.keys(ae)])) {
    const a = own(be, k) ? be[k] : undefined;
    const b = own(ae, k) ? ae[k] : undefined;
    if (a !== b) out.env[k] = (out.env[k] ?? 0) + 1;
  }
  const map = (list: unknown): Map<string, string> => {
    const m = new Map<string, string>();
    for (const x of Array.isArray(list) ? list as Array<{ hostPort?: unknown; containerPort?: unknown }> : []) {
      if (x && (typeof x.hostPort === 'number' || typeof x.hostPort === 'string')) m.set(String(x.hostPort), JSON.stringify(x.containerPort ?? null));
    }
    return m;
  };
  const bp = map(before?.ports);
  const ap = map(after?.ports);
  for (const h of new Set([...bp.keys(), ...ap.keys()])) {
    if (bp.get(h) !== ap.get(h)) out.ports[h] = (out.ports[h] ?? 0) + 1;
  }
  return out;
}

/** Previous hostPaths, newest first. Absent field = none. */
export function pastPathsOf(p: Project): string[] {
  return Array.isArray(p.pastPaths) ? p.pastPaths.filter((s) => typeof s === 'string' && s) : [];
}

/** True when the directory this project points at is not there any more. */
export function hostPathMissing(p: Project): boolean {
  try {
    return !fs.statSync(p.hostPath).isDirectory();
  } catch {
    return true;
  }
}

/** How many previous paths we keep. Enough for a few renames, not a log. */
const MAX_PAST_PATHS = 10;

interface RegistryFile {
  version: 1;
  projects: Project[];
}

const EMPTY: RegistryFile = { version: 1, projects: [] };

export function defaultSettings(): ProjectSettings {
  return {
    provider: 'anthropic',
    model: null,
    effort: null,
    // FEAT-145 step 4 — null = inherit the machine default account (~/.claude
    // unless a machine default is set). Seeded from the machine default on
    // creation via PROJECT_SETTINGS_SEED_KEYS, like model/effort.
    claudeAccount: null,
    maxBudgetUsd: null,
    // Least privilege by default: 'default' routes risky tools through canUseTool
    // so the UI can approve them. Widen per project deliberately.
    permissionMode: 'default',
    allowedTools: [],
    disallowedTools: [],
    mounts: [],
    instructions: [],
    container: defaultContainerSettings(),
    browser: defaultBrowserSettings(),
    tools: defaultToolSettings(),
    snapshots: defaultSnapshotSettings(),
    responseDigest: defaultResponseDigestSettings(),
    orchestratorProfile: defaultOrchestratorProfileSettings(),
  };
}

function load(): RegistryFile {
  const file = registryFile();
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ...EMPTY, projects: [] };
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    // Fail loudly: silently starting from empty would look like data loss.
    throw new Error(`registry: ${file} is not valid JSON (${(err as Error).message}). Fix or move it aside.`);
  }
  const obj = parsed as Partial<RegistryFile>;
  if (!obj || !Array.isArray(obj.projects)) {
    throw new Error(`registry: ${file} has no "projects" array.`);
  }
  const projects = obj.projects as Project[];
  sealGateOnLoad(projects);
  return { version: 1, projects };
}

/**
 * FEAT-164 option A (S1) — every project row read from disk passes its `settings.gitWrite`
 * through the seal check BEFORE anything in the server sees it, so all readers (the policy
 * reader, the container guard, the prompt note, the shim decide route) only ever get a
 * value the one writer sealed for THAT project. An unsealed, re-sealed-for-another-project
 * or edited value reads as no grant (null) — and the next save drops it from disk.
 * The first load after the upgrade creates the key and seals the grants that already
 * existed (git-write-seal.mjs sealLegacyOnKeyCreation), then persists them.
 */
const warnedUnsealed = new Set<string>();
function sealGateOnLoad(projects: Project[]): void {
  const dir = dataDir();
  let migrated: string[] = [];
  try { migrated = sealLegacyOnKeyCreation(dir, projects); } catch (err) {
    console.warn(`[orchard] git-write seal key unavailable (${(err as Error).message}) — every standing agent git-write permission reads as none (FEAT-164).`);
  }
  if (migrated.length) {
    save({ version: 1, projects });
    console.warn(`[orchard] git-write seal key created; sealed the existing agent git-write permissions of ${migrated.join(', ')} (FEAT-164 option A migration).`);
  }
  for (const p of projects) {
    const gw = (p?.settings as { gitWrite?: unknown } | undefined)?.gitWrite;
    if (gw === undefined || gw === null) continue;
    if (verifiedGitWrite(dir, p, gw)) continue;
    const tag = `${p.id}:${JSON.stringify(gw)}`;
    if (!warnedUnsealed.has(tag)) {
      warnedUnsealed.add(tag);
      console.warn(`[orchard] project ${p.id}: settings.gitWrite is not sealed by Orchard's writer (edited or copied outside it) — it permits NOTHING and is dropped on the next save (FEAT-164 option A).`);
    }
    (p.settings as { gitWrite?: unknown }).gitWrite = null;
  }
}

function save(reg: RegistryFile): void {
  ensureDir(dataDir());
  writeAtomic(registryFile(), `${JSON.stringify(reg, null, 2)}\n`);
}

export function listProjects(): Project[] {
  return load().projects.slice().sort((a, b) => a.name.localeCompare(b.name));
}

export function getProject(id: string): Project | null {
  return load().projects.find((p) => p.id === id) ?? null;
}

export interface CreateProjectInput {
  name?: string;
  hostPath: string;
  isolation?: Isolation;
  settings?: Partial<ProjectSettings>;
}

/**
 * FEAT-131 — the isolation a NEW project gets when the create request does not
 * name one. The safe, non-breaking form: newly-created projects default to
 * `container` (which auto-enables reflink snapshots via snapshotSettingsOf), but
 * only after a preflight confirms the machine can actually run it — otherwise
 * they fall back to `direct` (see resolveNewProjectIsolation). EXISTING projects
 * are never touched by this; it is consulted only at creation.
 */
export const NEW_PROJECT_DEFAULT_ISOLATION: Isolation = 'container';

/** FEAT-131 — creation-time record of how the container default resolved. */
export interface IsolationPreflight {
  /** The default we tried to apply. */
  wanted: Isolation;
  /** What it actually resolved to after the preflight. */
  applied: Isolation;
  /**
   * Why it fell back. `null` when `applied === wanted` (the default held).
   * A human-readable one-liner from the docker/reflink probe otherwise.
   */
  reason: string | null;
  at: string;
}

/**
 * FEAT-131 — resolve the isolation for a new project whose create request did
 * not name one. Tries the container default and falls SAFE to `direct` when the
 * machine can't honour it (no reachable Docker daemon, or no reflink support for
 * snapshots). Fail-safe, never fail-blocking: a project is always created.
 *
 * The docker-socket opt-in is intentionally NOT touched here — a container
 * default still ships with `dockerSocket: false` (defaultContainerSettings), so
 * the host-root escape hatch stays an explicit, separate decision.
 */
export function resolveNewProjectIsolation(hostPath: string): { isolation: Isolation; preflight: IsolationPreflight } {
  const at = new Date().toISOString();
  // FEAT-139 — a machine-wide isolation default (set in Settings → Machine) is
  // the "wanted" tier for a new project; absent, the built-in container default
  // applies. Either way the container preflight below still decides whether it
  // holds or falls safe to direct — the global default changes what we TRY, not
  // whether the machine can honour it.
  const wanted = readGlobalDefaults().isolation ?? NEW_PROJECT_DEFAULT_ISOLATION;
  if (wanted !== 'container') {
    return { isolation: wanted, preflight: { wanted, applied: wanted, reason: null, at } };
  }
  const docker = dockerAvailable();
  if (!docker.ok) {
    return { isolation: 'direct', preflight: { wanted, applied: 'direct', reason: docker.message, at } };
  }
  const reflink = reflinkProbe(hostPath);
  if (!reflink.ok) {
    return { isolation: 'direct', preflight: { wanted, applied: 'direct', reason: reflink.message, at } };
  }
  return { isolation: 'container', preflight: { wanted, applied: 'container', reason: null, at } };
}

/**
 * FEAT-133 — the owner's decision: a NEW project gets OpenAI dispatch ON by
 * default. It degrades gracefully at runtime (the host broker start is non-fatal
 * and `dispatch-client --check` reports unavailable + reason), so there is no
 * host-capability preflight to run — the flag is simply on.
 */
export const NEW_PROJECT_DEFAULT_OPENAI_DISPATCH = true;

/**
 * FEAT-133 — the owner's decision: a NEW project gets the headless Playwright MCP
 * ON by default — but only behind the preflight below, which falls back to OFF on
 * a machine that has no Playwright binary. (The headful stealth browser,
 * `settings.browser.enabled`, is a separate decision and stays OFF.)
 */
export const NEW_PROJECT_DEFAULT_PLAYWRIGHT = true;

/** FEAT-133 — creation-time record of how the Playwright default resolved. */
export interface ToolPreflight {
  playwright: {
    /** The default we tried to apply (true). */
    wanted: boolean;
    /** What it resolved to after the host-binary preflight. */
    applied: boolean;
    /** Why it fell back. `null` when it held; a one-liner from the probe otherwise. */
    reason: string | null;
  };
  at: string;
}

/**
 * FEAT-133 — resolve the tool settings for a NEW project whose create request
 * did not name `settings.tools`. OpenAI dispatch is simply ON (degrades safely at
 * runtime). Playwright is ON only when it will actually launch:
 *   - `container` — the binary is BAKED into the image (trusted, as Serena is);
 *   - `direct` — ON only when the host binary is already provisioned, else OFF
 *     with a reason, so a machine with no Playwright install gets a working
 *     project (Serena + dispatch) rather than a dead MCP server.
 * Fail-safe, never fail-blocking: a project is always created. Serena keeps its
 * ON default. The record is written only when Playwright was WANTED on.
 */
export function resolveNewProjectToolSettings(
  hostPath: string,
  isolation: Isolation,
): { tools: ToolSettings; preflight: ToolPreflight } {
  const at = new Date().toISOString();
  // FEAT-139 — machine-wide new-project tool defaults (Settings → Machine)
  // override the built-in "wanted" values; absent, the FEAT-133 defaults apply.
  // Playwright is still gated by the host-binary preflight; serena/dispatch
  // degrade safely at runtime, so a global default for them is simply honoured.
  const g = readGlobalDefaults();
  const wanted = g.playwright ?? NEW_PROJECT_DEFAULT_PLAYWRIGHT;
  // container: the image guarantees the baked binary; direct: it must be present.
  const available = isolation === 'container' || hostPlaywrightBinExists();
  const applied = wanted && available;
  const reason = wanted && !available
    ? `host Playwright MCP is not provisioned on this machine; defaulting Playwright OFF (run provisionAllHost() and enable it per-project to turn it on)`
    : null;
  return {
    tools: {
      serena: g.serena ?? true,
      playwright: applied,
      openaiDispatch: g.openaiDispatch ?? NEW_PROJECT_DEFAULT_OPENAI_DISPATCH,
    },
    preflight: { playwright: { wanted, applied, reason }, at },
  };
}

/**
 * FEAT-139 — copy one 'projectSettings'-channel machine default onto a new
 * project's settings when it is set. The constraint `& keyof ProjectSettings`
 * is the structural guard: if a future field is classified 'projectSettings' in
 * SEED_CHANNEL but is not a ProjectSettings field, the call site in
 * `createProject` fails to typecheck — the seed can never silently no-op. model
 * and effort share a value type with their GlobalDefaults twin, so the write is
 * sound; TS cannot correlate two indexed reads on a union key, so the assignment
 * goes through the standard record cast (the KEY-level soundness is what the
 * constraint enforces).
 */
function seedProjectSetting<K extends ProjectSettingsSeedKey & keyof ProjectSettings>(
  settings: ProjectSettings,
  globals: GlobalDefaults,
  key: K,
): void {
  const gv = globals[key];
  if (gv != null) (settings as unknown as Record<string, unknown>)[key] = gv;
}

export function createProject(input: CreateProjectInput): Project {
  const hostPath = path.resolve(expandHome(input.hostPath));
  if (!fs.existsSync(hostPath) || !fs.statSync(hostPath).isDirectory()) {
    throw new Error(`createProject: hostPath is not an existing directory: ${hostPath}`);
  }
  const name = (input.name ?? path.basename(hostPath)).trim() || path.basename(hostPath);
  const reg = load();
  const baseId = slugify(name);
  let id = baseId;
  let n = 2;
  while (reg.projects.some((p) => p.id === id)) id = `${baseId}-${n++}`;
  if (reg.projects.some((p) => p.hostPath === hostPath)) {
    throw new Error(`createProject: a project already points at ${hostPath}`);
  }
  const now = new Date().toISOString();
  // FEAT-131 — an explicit isolation on the request is honoured as-is (no
  // preflight, no fallback: the caller has decided). Only when the request is
  // silent does the container default + its safe-to-direct preflight apply.
  const resolved = input.isolation
    ? { isolation: input.isolation, preflight: undefined as IsolationPreflight | undefined }
    : resolveNewProjectIsolation(hostPath);
  const settings: ProjectSettings = { ...defaultSettings(), ...(input.settings ?? {}) };
  // FEAT-139 / ARCH-010 — seed the machine defaults that ride the 'projectSettings'
  // channel (model, effort) onto the new row, unless the create request set the
  // field explicitly (an explicit value — including an explicit null — WINS, req 4).
  // Driven by PROJECT_SETTINGS_SEED_KEYS (the SEED_CHANNEL declaration owned by
  // global-settings.ts), so a machine default of this channel added later seeds
  // here automatically rather than becoming the dead toggle model/effort were.
  // A null machine default is left as null so the field still LIVE-inherits a
  // later machine change (applyGlobalDefaults); a non-null one freezes onto the
  // row so its stored config reflects the machine default (req 3). The isolation
  // and tool channels seed via their resolvers below.
  const globals = readGlobalDefaults();
  for (const key of PROJECT_SETTINGS_SEED_KEYS) {
    if (input.settings && key in input.settings) continue; // explicit request wins
    seedProjectSetting(settings, globals, key);
  }
  // FEAT-133 — when the create request does NOT name `settings.tools`, apply the
  // NEW-project tool defaults (OpenAI dispatch ON; Playwright ON iff it will
  // launch, resolved by preflight). An EXPLICIT `settings.tools` is the escape
  // hatch: honoured as-is with no preflight, mirroring how an explicit isolation
  // is honoured above. Existing projects are never touched — this is creation-only.
  let toolPreflight: ToolPreflight | undefined;
  if (!input.settings?.tools) {
    const t = resolveNewProjectToolSettings(hostPath, resolved.isolation);
    settings.tools = t.tools;
    toolPreflight = t.preflight;
  }
  // BUG-223 round 4 — declare the project's lane Docker daemon now, once, unless the
  // request named it. Never re-derived later: laneDockerEnv reads this value.
  if (!input.settings?.laneDocker) {
    const c = classifyLaneDocker(hostPath, { checkouts: [projectRoot()] });
    settings.laneDocker = c.value;
    console.log(`[orchard] BUG-223: project ${id} (${hostPath}) declared laneDocker=${c.value}: ${c.reason}`);
  }
  // FEAT-157 — a new container project is pinned to the newest base release at
  // creation (it has nothing running to preserve), unless the request set a pin.
  if (resolved.isolation === 'container' && !(input.settings?.container && 'base' in (input.settings.container as object))) {
    const cat = readCatalog();
    if (cat.ok) settings.container = { ...defaultContainerSettings(), ...(settings.container ?? {}), base: { pinned: cat.newest.version, hash: cat.newest.hash, skipped: [], deferred: null } };
  }
  const project: Project = {
    id,
    name,
    hostPath,
    // BUG-138 — declare what identifies this project while the directory is
    // right here to be asked. After it is renamed away, nobody can.
    identity: captureIdentity(hostPath),
    isolation: resolved.isolation,
    ...(resolved.preflight ? { isolationPreflight: resolved.preflight } : {}),
    ...(toolPreflight ? { toolPreflight } : {}),
    settings,
    incarnation: newIncarnation(), // FEAT-200 r8
    createdAt: now,
    updatedAt: now,
  };
  reg.projects.push(project);
  save(reg);
  return project;
}

/**
 * FEAT-059 — the reserved id of the Orchard-owned scratch project. The
 * global "New session" button always lands here rather than binding a
 * throwaway question to whatever project happens to be selected.
 */
export const SCRATCH_PROJECT_ID = 'scratch';

export const SCRATCH_PROJECT_NAME = 'Scratch — throwaway';

/**
 * Get-or-create the scratch project, creating its directory on demand.
 *
 * Idempotent and cheap to call on every "start a scratch session" click:
 * a fresh install has NEITHER the directory NOR the registry row until this
 * runs for the first time (verified by verify-scratch.mjs). Once created,
 * scratch is a completely normal `Project` row — same settings shape, same
 * PATCH route, same everything — so provider/model/permissions/tools all
 * default the ordinary way and the user can change them the ordinary way.
 *
 * If `CLAUDE_STATION_SCRATCH_DIR` changes between runs, the existing row's
 * `hostPath` is kept in sync so the project never silently points at a
 * directory nobody is reading the env var for any more.
 */
export function ensureScratchProject(): Project {
  const hostPath = scratchDir();
  ensureDir(hostPath);
  const reg = load();
  const existing = reg.projects.find((p) => p.id === SCRATCH_PROJECT_ID);
  if (existing) {
    if (existing.hostPath === hostPath) return existing;
    return updateProject(SCRATCH_PROJECT_ID, { hostPath });
  }
  const now = new Date().toISOString();
  const project: Project = {
    id: SCRATCH_PROJECT_ID,
    name: SCRATCH_PROJECT_NAME,
    hostPath,
    isolation: 'direct',
    settings: defaultSettings(),
    incarnation: newIncarnation(), // FEAT-200 r8: a re-ensured scratch row is a NEW incarnation under the same id
    createdAt: now,
    updatedAt: now,
  };
  // BUG-144 — scratch is a real launchable project, so it must launch with the
  // method like any other. defaultSettings() alone gives it `instructions: []`
  // (no Working Agreement); FEAT-089 only covers POST /api/projects, and scratch
  // is created here instead. Attach the SAME coherent stack through the SAME
  // single mutation source (coherentWaStack) and stamp the decision so a later
  // backfill sees it as already handled.
  project.settings.instructions = coherentWaStack(project);
  project.settings.methodVersion = CURRENT_METHOD_VERSION;
  // BUG-223 round 4 — scratch is registered here, not through createProject, so it
  // declares its lane Docker daemon here. Round 5 (attacker p1 break 2): it is ALWAYS
  // 'sandbox', never classified. Scratch is Orchard's own throwaway catch-all; its
  // directory outlives the row, so classifying it after a delete/re-ensure read a
  // previous session's leftovers and declared 'host' that nobody chose. The user can
  // still flip it in Settings.
  project.settings.laneDocker = 'sandbox';
  console.log(`[orchard] BUG-223: project ${SCRATCH_PROJECT_ID} (${hostPath}) declared laneDocker=sandbox: the scratch project always starts on the safe side`);
  reg.projects.push(project);
  save(reg);
  return project;
}

export function updateProject(
  id: string,
  patch: Partial<Omit<Project, 'id' | 'createdAt' | 'incarnation' | 'accessEdits' | 'accessCommitted'>>,
  /**
   * FEAT-200 r6 — `accessCommit`: this write is the access layer folding approved requests in; it bumps no edit version.
   * r7 — `committed` (only with `accessCommit`): the full new `accessCommitted` list, written in this same atomic save.
   */
  opts: { accessCommit?: boolean; committed?: string[] } = {},
): Project {
  const reg = load();
  const idx = reg.projects.findIndex((p) => p.id === id);
  if (idx < 0) throw new Error(`updateProject: no project ${id}`);
  const cur = reg.projects[idx]!;
  // `container` merges one level deeper than the rest: a PATCH that sets only
  // `container.dockerSocket` must not silently drop the memory/pids limits.
  const settings = patch.settings
    ? {
        ...cur.settings,
        ...patch.settings,
        container: patch.settings.container
          ? { ...defaultContainerSettings(), ...(cur.settings.container ?? {}), ...patch.settings.container }
          : (cur.settings.container ?? defaultContainerSettings()),
        // Same one-level-deeper merge: toggling `browser.enabled` must not drop
        // a previously configured idleMs.
        browser: patch.settings.browser
          ? { ...defaultBrowserSettings(), ...(cur.settings.browser ?? {}), ...patch.settings.browser }
          : (cur.settings.browser ?? defaultBrowserSettings()),
        // Same one-level-deeper merge: flipping `tools.serena` must not drop a
        // previously-set `tools.playwright` (FEAT-025).
        tools: patch.settings.tools
          ? { ...defaultToolSettings(), ...(cur.settings.tools ?? {}), ...patch.settings.tools }
          : (cur.settings.tools ?? defaultToolSettings()),
        // Same one-level-deeper merge again: a PATCH that only flips
        // `snapshots.enabled` must not drop a customised `exclude` list.
        snapshots: patch.settings.snapshots
          ? { ...defaultSnapshotSettings(), ...(cur.settings.snapshots ?? {}), ...patch.settings.snapshots }
          : (cur.settings.snapshots ?? defaultSnapshotSettings()),
        // FEAT-083: a PATCH that flips the digest on/off merges over defaults.
        responseDigest: patch.settings.responseDigest
          ? { ...defaultResponseDigestSettings(), ...(cur.settings.responseDigest ?? {}), ...patch.settings.responseDigest }
          : (cur.settings.responseDigest ?? defaultResponseDigestSettings()),
        // FEAT-096: a PATCH that flips enforcement on/off merges over defaults,
        // so turning it on for one project never rewrites the other fields and
        // turning it off is a one-key patch.
        orchestratorProfile: patch.settings.orchestratorProfile
          ? { ...defaultOrchestratorProfileSettings(), ...(cur.settings.orchestratorProfile ?? {}), ...patch.settings.orchestratorProfile }
          : (cur.settings.orchestratorProfile ?? defaultOrchestratorProfileSettings()),
      }
    : cur.settings;
  const next: Project = {
    ...cur,
    ...patch,
    settings,
    id: cur.id,
    createdAt: cur.createdAt,
    updatedAt: new Date().toISOString(),
  };
  // FEAT-200 r8 — the incarnation is the row's, never the patch's (whatever the caller sent); a legacy row stays legacy.
  if (cur.incarnation !== undefined) next.incarnation = cur.incarnation;
  else delete next.incarnation;
  /*
   * FEAT-200 r6 — the ONE place container env/port edit versions are stamped, in this same atomic save: a write that
   * fails stamps nothing, and a patch can never set them (`patch.accessEdits` is ignored, whatever the caller sent).
   */
  {
    const prevEdits = accessEditsOf(cur);
    const edits = opts.accessCommit ? prevEdits : bumpAccessEdits(prevEdits, cur.settings.container, next.settings.container);
    if (Object.keys(edits.env).length || Object.keys(edits.ports).length) next.accessEdits = edits;
    else delete next.accessEdits;
  }
  /*
   * FEAT-200 r7 — the committed set rides in this same atomic save, so "R's ops are in the settings" and "R is
   * committed" land together or not at all. Only the access commit sets it; every other write keeps the current list
   * (`patch.accessCommitted` is ignored, whatever the caller sent).
   */
  {
    const list = opts.accessCommit && Array.isArray(opts.committed) ? opts.committed : cur.accessCommitted;
    const ids = Array.isArray(list) ? [...new Set(list.filter((x): x is string => typeof x === 'string' && x.length > 0))] : [];
    if (ids.length) next.accessCommitted = ids;
    else delete next.accessCommitted;
  }
  /*
   * BUG-138 — REPOINTING CARRIES THE SESSIONS.
   *
   * A project's sessions live under `~/.claude/projects/<encodeCwd(hostPath)>/`
   * and are grouped by the normalised BASENAME of that path. So moving a
   * directory keeps its history (same basename), and RENAMING it strands the
   * history under a key nothing points at any more. Writing the new path
   * without recording the old one is the silent-loss move: the files are still
   * on disk, and nothing can find them.
   *
   * So the old path is remembered here, and `sessionsForProject` merges its
   * store dir back in. Nothing on disk is moved or copied — which is what makes
   * it reversible: repoint BACK (or rename the directory back and repoint) and
   * the now-current path drops off the list, leaving exactly the state before.
   */
  if (patch.hostPath !== undefined && patch.hostPath !== cur.hostPath) {
    const seen = new Set<string>([next.hostPath]);
    const past: string[] = [];
    for (const q of [cur.hostPath, ...pastPathsOf(cur)]) {
      if (!q || seen.has(q)) continue;
      seen.add(q);
      past.push(q);
    }
    next.pastPaths = past.slice(0, MAX_PAST_PATHS);
    if (!next.pastPaths.length) delete next.pastPaths;
    // Re-declare identity from the directory we were just pointed at. A repoint
    // is a user-initiated write of this row, so this is not a silent capture.
    next.identity = captureIdentity(next.hostPath);
    /*
     * BUG-223 round 4 (attacker break 2) — the declared laneDocker was classified for the
     * OLD directory. A repoint is a re-registration of the row's directory, so classify the
     * new one now, and move the value only to the SAFE side: a new directory that holds an
     * Orchard checkout (or is empty) becomes 'sandbox'; a 'sandbox' row is never moved to
     * 'host' by a repoint. A laneDocker named in the same PATCH wins.
     */
    if (!patch.settings?.laneDocker && next.settings.laneDocker !== 'sandbox') {
      const c = classifyLaneDocker(next.hostPath, { checkouts: [projectRoot()] });
      if (c.value === 'sandbox') {
        next.settings = { ...next.settings, laneDocker: 'sandbox' };
        console.log(`[orchard] BUG-223: project ${next.id} repointed to ${next.hostPath}; laneDocker ${cur.settings.laneDocker ?? '(undeclared)'} -> sandbox: ${c.reason}`);
      }
    }
  }
  reg.projects[idx] = next;
  save(reg);
  return next;
}

export function deleteProject(id: string): boolean {
  const reg = load();
  const before = reg.projects.length;
  reg.projects = reg.projects.filter((p) => p.id !== id);
  if (reg.projects.length === before) return false;
  save(reg);
  return true;
}

function expandHome(p: string): string {
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;
}

export interface Suggestion {
  name: string;
  hostPath: string;
  suggestedId: string;
  alreadyRegistered: boolean;
  hasGit: boolean;
  lastModified: string | null;
}

/** Scan the user's usual project roots and suggest registrations. */
export function scanForProjects(roots?: string[]): Suggestion[] {
  const home = os.homedir();
  const searchRoots = roots ?? [path.join(home, 'projects'), path.join(home, 'random_projects')];
  const existing = new Set(listProjects().map((p) => p.hostPath));
  const out: Suggestion[] = [];
  for (const root of searchRoots) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue; // root absent — not an error
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const hostPath = path.join(root, e.name);
      let mtime: string | null = null;
      try {
        mtime = fs.statSync(hostPath).mtime.toISOString();
      } catch {
        continue;
      }
      out.push({
        name: e.name,
        hostPath,
        suggestedId: slugify(e.name),
        alreadyRegistered: existing.has(hostPath),
        hasGit: fs.existsSync(path.join(hostPath, '.git')),
        lastModified: mtime,
      });
    }
  }
  out.sort((a, b) => (b.lastModified ?? '').localeCompare(a.lastModified ?? ''));
  return out;
}

/* ------------------------------------------------- BUG-138: follow a rename */

/**
 * Compare two git remotes for "same repository" without pretending to be a URL
 * parser: drop the scheme, the credentials, the scp-style colon, a trailing
 * slash and `.git`, and lowercase. `git@github.com:me/x.git` and
 * `https://github.com/Me/x` are the same repo; anything genuinely different
 * stays different.
 */
export function sameRemote(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const norm = (u: string) =>
    u.trim()
      .replace(/^[a-z+]+:\/\//i, '')
      .replace(/^[^@/]+@/, '')
      .replace(':', '/')
      .replace(/\/+$/, '')
      .replace(/\.git$/i, '')
      .toLowerCase();
  return norm(a) === norm(b);
}

export interface RepointCandidate {
  name: string;
  hostPath: string;
  /** The candidate's own origin remote, so a HUMAN can recognise it at a glance. */
  remoteUrl: string | null;
  lastModified: string | null;
  /**
   * 'match'      — the project's RECORDED identity matches this directory.
   * 'unverified' — a directory that is merely nearby. Never auto-applied.
   */
  confidence: 'match' | 'unverified';
}

export interface RepointOffer {
  hostPath: string;
  missing: boolean;
  identity: ProjectIdentity;
  /** Why we cannot decide, when we cannot. Null when `unambiguous` is true. */
  cannotDecide: string | null;
  /** Exactly one recorded-identity match, and nothing else claims that identity. */
  unambiguous: boolean;
  candidates: RepointCandidate[];
}

/**
 * Offer directories this project might have been renamed to — and be explicit
 * about how much that offer is worth.
 *
 * The conservative rule, which this function exists to enforce in one place:
 * a candidate is a `match` ONLY against the project's own recorded identity
 * (`identity.kind === 'git-remote'`). Name resemblance is never a match — a
 * wrong repoint points a project at somebody else's work, and "the directory
 * next door looks a lot like the one that vanished" is the reasoning that does
 * it. A
 * project whose identity is 'path-only', or whose remote is shared with another
 * registered row (a worktree, a fork, a second checkout), reports why it cannot
 * decide and offers the list for a human to pick from. Nothing here writes.
 */
export function repointCandidates(p: Project, roots?: string[]): RepointOffer {
  const identity = identityOf(p);
  const home = os.homedir();
  const all = listProjects();
  const takenByOthers = new Set(all.filter((q) => q.id !== p.id).map((q) => q.hostPath));

  const searchRoots = Array.from(new Set(
    roots ?? [
      path.dirname(p.hostPath),
      ...pastPathsOf(p).map((q) => path.dirname(q)),
      path.join(home, 'projects'),
      path.join(home, 'random_projects'),
    ],
  ));

  const candidates: RepointCandidate[] = [];
  let gitCalls = 0;
  for (const root of searchRoots) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue; // root absent — not an error, the project's own parent may be gone too
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const hostPath = path.join(root, e.name);
      if (hostPath === p.hostPath || takenByOthers.has(hostPath)) continue;
      if (candidates.some((c) => c.hostPath === hostPath)) continue;
      let mtime: string | null = null;
      try {
        mtime = fs.statSync(hostPath).mtime.toISOString();
      } catch {
        continue;
      }
      let remoteUrl: string | null = null;
      if (gitCalls < 200 && fs.existsSync(path.join(hostPath, '.git'))) {
        gitCalls++;
        remoteUrl = captureIdentity(hostPath).remoteUrl;
      }
      candidates.push({
        name: e.name,
        hostPath,
        remoteUrl,
        lastModified: mtime,
        confidence:
          identity.kind === 'git-remote' && sameRemote(remoteUrl, identity.remoteUrl) ? 'match' : 'unverified',
      });
    }
  }

  const matches = candidates.filter((c) => c.confidence === 'match');
  /*
   * A remote shared with ANOTHER registered project is the ambiguous case the
   * per-project framing exists for: worktrees, forks and second checkouts all
   * look identical from the remote alone, so a match there is not evidence
   * about which row moved.
   */
  const sharedWith = all.filter((q) => q.id !== p.id && sameRemote(identityOf(q).remoteUrl, identity.remoteUrl));
  let cannotDecide: string | null = null;
  if (identity.kind !== 'git-remote') {
    cannotDecide =
      'this project has no recorded identity beyond its path' +
      (p.identity ? '' : ' (it was added before Orchard recorded one)') +
      ' — its directory is gone, so there is nothing left to match against. Pick the new directory yourself.';
  } else if (!matches.length) {
    cannotDecide = `no directory found whose git origin is ${identity.remoteUrl}. Pick the new directory yourself, or the repo may not be checked out here any more.`;
  } else if (matches.length > 1) {
    cannotDecide = `${matches.length} directories share this project's git origin (${identity.remoteUrl}) — a remote alone cannot say which one this row is. Pick one.`;
  } else if (sharedWith.length) {
    cannotDecide = `another registered project (${sharedWith.map((q) => q.name).join(', ')}) has the same git origin, so a remote match is not proof this row is the one that moved. Confirm the directory yourself.`;
  }

  candidates.sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === 'match' ? -1 : 1;
    return (b.lastModified ?? '').localeCompare(a.lastModified ?? '');
  });

  return {
    hostPath: p.hostPath,
    missing: hostPathMissing(p),
    identity,
    cannotDecide,
    unambiguous: cannotDecide === null,
    candidates: candidates.slice(0, 40),
  };
}
