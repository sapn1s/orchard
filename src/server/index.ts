/**
 * Claude Station server: static UI + JSON API + one WebSocket per live session.
 * Binds 127.0.0.1 only. Single user, no auth tier — deliberately out of scope.
 */
import { recentIncidents, lateAnswerCounts, DATA_ONLY_KINDS } from './lane-incidents.ts';
import { fmtMinutes, approvalDeadlineConfig } from './approval-deadline.ts';
import * as http from 'node:http';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as zlib from 'node:zlib';
import * as crypto from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';

import { projectRoot, dataDir, dataDirMode, assertDataDirIntent, ensureDir, isInside, markSanctionedRealStoreWriter } from '../lib/paths.ts';
import * as hist from '../lib/session-history.ts';
import { loadProvenanceMap, resolveStartedBy, foldsFromDefaultList, laneSessionForAuthorFilter } from '../lib/session-provenance.mjs';
import * as reg from './registry.ts';
import * as tpl from './templates.ts';
import { readSessionConfig } from './session-config.ts';
import { wiringStatus, coherentWaStack, hasEnabledWaRef } from './wiring.ts';
import * as cm from './container-manager.ts';
import * as svc from './service-manager.ts';
import * as lifecycle from './lifecycle.ts';
import { boundInstance } from './instance-owner.ts';
import * as sub from './subagents.ts';
import * as browser from './browser.ts';
import * as tx from './transcript.ts';
import * as watcher from './watcher.ts';
import { startHarnessWatchdog } from './harness-watchdog.ts'; // BUG-290 — scratch-server self-defence
import * as ot from './orchard-transcripts.ts';
import { buildHandoffSeed } from './session-handoff.ts'; // FEAT-120 — cross-provider conversation handoff seed
import * as cn from './codex-native.ts';
import * as snaps from './snapshots.ts';
import { agentSpawnArgs } from './agent-slice.ts'; // FEAT-217 r5 — release runner + land CLI join agents.slice
import * as smut from './session-mutations.ts';
import * as sessionClosed from './session-closed.ts'; // FEAT-168 — the Orchard-owned CLOSED record + its one derived read (never the transcript tag)
import * as search from './search.ts';
import * as mem from './memories.ts';
import * as gitcli from './git.ts';
// FEAT-108 round 2 — the runtime, per-project git-write grant store. Host-memory
// only (see git-grant-store.mjs): the ONLY mutator is these user-driven routes,
// so an agent cannot plant a grant by writing config or exporting an env var.
import { grantGitWrite, revokeGitWrite, grantView, listGitWrites, setGitWriteAuditSink, confirmGitWrite, setPermanentGrantSource, permanentGrantOf, timedGrantView, recordCrossRepoReach, crossRepoReachFor, setCrossRepoReachSink, loadCrossRepoReach, isFixtureReach } from '../../scripts/lib/git-grant-store.mjs';
import { isUserCaller, requireUserCaller } from './caller-provenance.ts';
import { enrollPairing, listPairings, revokePairing } from './device-pairing.ts';
import { handleDelegationRoute } from './delegations.ts'; // FEAT-184
import { grantBindingOf, bindingHolds, resolvedRemotesOf } from '../../scripts/lib/repo-identity.mjs';
import { decideByTarget, describeRegisteredRepo, validatePolicyInput, policySummary, normalizeGitWrite, NEVER_RELEASES_PREFIX, branchModeActive } from '../../scripts/lib/agent-git-policy.mjs';
import { getBranchBinding, loadPersistedBindings } from './branch-binding-store.ts';
// FEAT-191 Phase 5 — pilot metric events (best-effort; emission never changes a decision).
import { eventsPath, recordBranchRefusal, recordLedgerAlarm } from '../../scripts/lib/ticket-branch-metrics.mjs';
// FEAT-164 — the PERMANENT grant is a declared project setting; the store reads it
// from the registry (its one owner) at call time, for the hook and the shim alike.
// Wired at import so it is in force before the first request or adopted session.
setPermanentGrantSource(reg.gitWritePermanentOf);

/*
 * FEAT-164 — soft releases run as a CHILD process (`scripts/release.mjs`): the cut runs
 * the gate and tests for minutes and uses synchronous git, so it must never run on this
 * event loop. The child runs OUTSIDE any agent shim, with this server's data dir.
 */
const releaseBusy = new Set<string>();
function runReleaseCli(args: string[], timeoutMs: number): Promise<{ json: Record<string, unknown> | null; error: string | null }> {
  return new Promise((resolve) => {
    // FEAT-217 r5 — release.mjs runs `npm run gate` + the full test suite (up to
    // 30 min) via spawnSync sh -c; route it through agents.slice so that whole
    // subtree is memory-capped instead of running in the server's own cgroup.
    const relUnit = `orchard-release-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const relPlan = agentSpawnArgs(process.execPath, [path.join(projectRoot(), 'scripts', 'release.mjs'), ...args], { collect: true, unitName: relUnit });
    const child = spawn(relPlan.command, relPlan.args, {
      env: { ...process.env, CLAUDE_STATION_DATA: dataDir() },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { if (out.length < 4_000_000) out += d; });
    child.stderr.on('data', (d) => { if (err.length < 200_000) err += d; });
    const timer = setTimeout(() => { try { child.kill('SIGTERM'); } catch { /* gone */ } }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ json: null, error: e.message }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      try { resolve({ json: JSON.parse(out) as Record<string, unknown>, error: null }); }
      catch { resolve({ json: null, error: `release.mjs exited ${code}: ${(err || out).trim().split('\n').slice(-3).join(' | ')}` }); }
    });
  });
}
interface ReachedRepoRow { key: string; toplevel: string | null; remotes: string[]; firstReachedAt: string | null; disabled: boolean; commit: boolean; push: boolean }
/** FEAT-190 — "the other repos this grant reached", for the git page: each repo the session's
 * grant has touched (frozen reach log) merged with the user's per-repo opt-out, plus any repo the
 * user opted out before a write reached it. `commit`/`push` default true (covered) unless the
 * override turns them off. */
function reachedReposView(projectId: string, policy: ReturnType<typeof reg.gitWritePolicyOf>): ReachedRepoRow[] {
  const overrides = (policy?.repoOverrides ?? {}) as Record<string, { disabled?: boolean; commit?: boolean; push?: boolean }>;
  const seen = new Set<string>();
  // FEAT-190 r8 (RESCOPE): the reach log is keyed by repo commonDir only (no grant incarnation) and
  // has no decision role — it is purely the list of repos this grant has reached, so the user can
  // switch any of them off via the per-repo opt-out (repoOverrides, keyed by the same commonDir).
  const out: ReachedRepoRow[] = crossRepoReachFor(projectId).map((e) => {
    seen.add(e.targetCommonDir);
    const ov = overrides[e.targetCommonDir] ?? {};
    return { key: e.targetCommonDir, toplevel: e.targetToplevel, remotes: [...e.networkKeys, ...e.localCommonDirs], firstReachedAt: e.at as string | null, disabled: ov.disabled === true, commit: ov.commit !== false, push: ov.push !== false };
  });
  for (const [k, ov] of Object.entries(overrides)) {
    if (seen.has(k)) continue;
    if (isFixtureReach({ targetCommonDir: k })) continue; // a throwaway (scratch/tmp/confined) repo is never listed
    out.push({ key: k, toplevel: null, remotes: [], firstReachedAt: null, disabled: ov.disabled === true, commit: ov.commit !== false, push: ov.push !== false });
  }
  return out;
}

/** The automatic release tick: release-mode projects only; ORCHARD_RELEASE_TICK=0 turns it off.
 *  ORCHARD_RELEASE_TICK_MS (≥ 1000) shortens it for tests; default 15 min. */
const RELEASE_TICK_MS = (() => { const n = Number(process.env.ORCHARD_RELEASE_TICK_MS); return Number.isInteger(n) && n >= 1000 ? n : 15 * 60_000; })();
/*
 * 2026-10-13 (re-verify 4f107ae8) — the "soft releases can never happen" card is OPEN only
 * while the condition holds, judged by the SAME predicate the Settings warning shows:
 * release mode AND scripts/lib/release.mjs boardVerdictSource(...).ok === false (the
 * warning reads that function's result via `release.mjs plan`). The tick RAISES it; this
 * reconcile CLOSES it the moment the predicate is false (a typed verdict appeared, the
 * mode changed), on every tick and every board read, so the two can never disagree.
 */
/**
 * FEAT-191 Phase 5 — the host <state> dir that holds the ticket-branch journal AND the metric event
 * log (resolved the SAME way the ref-ledger journal is, so the events file sits beside the journal).
 */
function ticketBranchStateDir(): string {
  return process.env.CLAUDE_STATION_TMPDIR
    || path.join(process.env.XDG_STATE_HOME || path.join(process.env.HOME || '', '.local', 'state'), 'claude-station', 'scratch');
}
/**
 * FEAT-191 IV r1 finding 8 — the server-start land reconcile (called once from the boot path via
 * setImmediate). Best-effort and total: every error is logged and swallowed; it never blocks boot.
 */
async function reconcileBranchLandsAtBoot(): Promise<void> {
  try {
    let projects: reg.Project[] = [];
    try { projects = reg.listProjects(); } catch { return; }
    const branchProjects = projects.filter((p) => { try { return !!p.hostPath && branchModeActive(reg.gitWritePolicyOf(p.id)); } catch { return false; } });
    if (!branchProjects.length) return;
    const { reconcileLandsAtBoot } = await import('../../scripts/lib/ticket-land.mjs');
    const journalPath = path.join(ticketBranchStateDir(), 'ticket-branch-journal.jsonl');
    reconcileLandsAtBoot({ projects: branchProjects.map((p) => ({ id: p.id, hostPath: p.hostPath })), journalPath, log: (m: string) => console.log(m) });
  } catch (err) {
    console.warn(`[orchard] FEAT-191 boot land reconcile skipped (server unaffected): ${(err as Error).message}`);
  }
}
const NEVER_CARD_PREFIX = 'Soft releases can never happen';
const NEVER_CARD_CLEARED = 'Cleared automatically';
let boardVerdictSourceFn: ((top: string) => Promise<{ ok: boolean; reason: string | null }>) | null = null;
async function neverReleasesNow(p: reg.Project): Promise<boolean> {
  let mode = 'none';
  try { mode = reg.gitWritePolicyOf(p.id).mode; } catch { return false; }
  if (mode !== 'release' || !p.hostPath) return false;
  const fn = boardVerdictSourceFn ?? (boardVerdictSourceFn = (await import('../../scripts/lib/release.mjs')).boardVerdictSource);
  try { return (await fn(p.hostPath)).ok === false; } catch { return false; }
}
async function reconcileNeverReleasesCard(p: reg.Project): Promise<void> {
  const open = decisions.listOpenForProject(p.id).filter((d) => d.question.startsWith(NEVER_CARD_PREFIX));
  if (!open.length || await neverReleasesNow(p)) return;
  for (const d of open) decisions.resolve(d.id, `${NEVER_CARD_CLEARED}: soft releases can happen now (a typed verdict was recorded, or the project left soft-release mode).`, false);
}

async function releaseTick(): Promise<void> {
  let projects: reg.Project[] = [];
  try { projects = reg.listProjects(); } catch { return; }
  for (const p of projects) {
    try { await reconcileNeverReleasesCard(p); } catch { /* never breaks the tick */ }
    let mode = 'none';
    try { mode = reg.gitWritePolicyOf(p.id).mode; } catch { continue; }
    if (mode !== 'release' || releaseBusy.has(p.id)) continue;
    releaseBusy.add(p.id);
    try {
      const r = await runReleaseCli(['auto', p.id, '--json'], 2 * 60 * 60_000);
      const j = r.json ?? {};
      if (j.released) console.warn(`[orchard] soft release ${String(j.version)} cut for ${p.id} (${(j.tickets as string[] | undefined)?.join(', ') ?? ''}) (FEAT-164).`);
      else if (j.error) console.warn(`[orchard] soft release for ${p.id} refused: ${String(j.reason ?? j.error)} (FEAT-164).`);
      else if (r.error) console.warn(`[orchard] soft release tick for ${p.id} failed: ${r.error} (FEAT-164).`);
      const alarm = typeof j.alarm === 'string' ? j.alarm : null;
      if (alarm && alarm.startsWith(NEVER_RELEASES_PREFIX)) {
        // 2026-10-13 — release mode on a board with no typed verdicts can NEVER release.
        // A STANDING condition: one card, not one per tick — re-raised only if the user
        // answered the last one more than a week ago and it is still true. The mode is
        // never changed here; Settings → Agent git offers the choice.
        // Keyed on the project id + a name-free prefix, so a rename does not re-raise it.
        const prefix = `${NEVER_CARD_PREFIX} for ${p.name}`;
        const last = decisions.latestForProject(p.id, NEVER_CARD_PREFIX);
        // An auto-cleared card (the condition went away) does not silence a recurrence.
        const userAnswered = last?.resolved && !String(last.answer ?? '').startsWith(NEVER_CARD_CLEARED);
        const quiet = last && (!last.resolved || (userAnswered && Date.now() - Date.parse(last.answeredAt ?? last.createdAt) < 7 * 24 * 60 * 60_000));
        if (!quiet) {
          decisions.raise({ projectId: p.id, sessionId: 'station', sdkSessionId: null, options: ['Seen'],
            question: `${prefix}: ${alarm.slice(NEVER_RELEASES_PREFIX.length)}. Agent commits are granted with a blank scope note (soft-release mode), and a release only ships tickets with a recorded independent verdict. Choose in Settings → Agent git: write a scope note (agents commit directly), turn agent commits off, or keep soft releases and start recording verdicts with \`board-tool verified … --candidate\`. Nothing changes until you do.` });
          console.warn(`[orchard] soft releases can never happen for ${p.id}: ${alarm} (raised a Needs-You card).`);
        }
      } else if (alarm && !decisions.listOpenForProject(p.id).some((d) => d.question.startsWith('Soft release blocked'))) {
        decisions.raise({ projectId: p.id, sessionId: 'station', sdkSessionId: null, question: `Soft release blocked for ${p.name}: ${alarm}. Run \`node scripts/release.mjs plan ${p.id}\` for the reasons.`, options: ['Seen'] });
      }
    } catch (e) {
      console.warn(`[orchard] soft release tick for ${p.id} threw: ${(e as Error).message} (FEAT-164).`);
    } finally { releaseBusy.delete(p.id); }
  }
}
if (process.env.ORCHARD_RELEASE_TICK !== '0') {
  const t = setInterval(() => { void releaseTick(); }, RELEASE_TICK_MS);
  t.unref?.();
}
// BUG-173 — the invocation-layer shim consults the SAME grant authority as the
// FEAT-108 hook, over loopback, at call time. `evaluateGitWrite` is that one
// authority; `runLeakGateForRepo` is the one leak gate a granted publish must pass.
import { redeemGitWriteAsync } from '../../scripts/lib/git-grant.mjs';
// BUG-173 round 3 — the decide route authenticates the shim caller with a
// host-minted per-process secret, so it is not an open localhost endpoint.
import { isShimSecretValid, getShimBootId } from '../../scripts/lib/git-shim-secret.mjs';
import { runLeakGateForRepoAsync, runLeakCheckForRepoAsync, runPushLeakCheckForRepoAsync } from './runtime/claude-runtime.ts';
import { repoContentFingerprintAsync } from './leak-gate-host.ts';
import * as rt from './runtime/runtime-update.ts';
// FEAT-157 — base releases + the one target/notice policy (the container CLI pin left provision.json).
import { applyBaseUpdate, baseRailItem, baseStatusOf, registerBaseOp } from './base-updates.ts';
import * as procs from './processes.ts';
import * as board from './board.ts';
import * as ownedDecisions from './owned-decisions.ts'; // BUG-259
// FEAT-058 — the ticket dashboard's read/write layer over the SAME docs/bugs/
// files the rail reads. All board-file logic (append-only discipline, the
// freshness check, the board-tool reconciliation) lives there; the routes below
// are a thin HTTP skin over it.
import * as tickets from './tickets.ts';
import * as chatLedger from '../../scripts/lib/chat-ledger.mjs'; // FEAT-218 — the user's submitted messages
import * as decisions from './decisions.ts';
/*
 * FEAT-057 — the server's own record of what ended and why, and the shared
 * empty-snapshot builder (ARCH-001 phase 2). Both exist so the answer a client
 * renders is authored HERE, not assembled from whatever events it caught.
 */
import * as outcomes from './outcomes.ts';
import * as laneDrain from './lane-drain.ts';
import * as lanes from './lanes.ts';
import * as storeVersions from './store-versions.ts';
import * as requests from './requests.ts';
import { emptySnapshot, snapshotOfSurvivor } from './running-set.ts';
import { validateProjectPatch, validateCreateProject, validateSessionOverrides, validateSessionPatch, validateSessionSettingsPatch, intParam, validateServices, validatePorts } from './validate.ts';
import { buildRecord } from './project-dockerfile.ts'; // FEAT-155 round 5
import { startSession, getSession, closeAllSessions, liveSessions, liveSessionsForProject, bridgeForSession, knownSlashCommands, knownModels, startZombieReaper, adoptSession, resumeDirCandidates, type AgentSession, type EventSink } from './agent-bridge.ts'; // BUG-196 round 3: resumeDirCandidates
import { readGlobalDefaults, patchGlobalDefaults } from './global-settings.ts';
import { listAccounts, listAccountsWithHealth, createAccount, deleteAccount, resolveLaunchAccountDir, AccountError } from './claude-accounts.ts';
// FEAT-145 step 3 — the "Add account" login relay (one attempt at a time, over
// the WebSocket below). It owns the CLI child and its process group.
import { startClaudeLogin, submitClaudeLoginCode, cancelClaudeLogin, type LoginEvent } from './claude-login.ts';
import { adoptSurvivingHosts, attachSurvivable, reapHost, survivingHostForSdkSession, survivingHostForSession, scanSurvivingHosts, dropDeadSurvivorHost, type HostStatus } from './survival.ts';
import { activeDeliveryFor, deliverIntoSurvivor, deliveryEvidenceFor, survivorAdmits, type SurvivorDelivery } from './survivor-delivery.ts';
/*
 * ARCH-001 — every "is it alive / mid-turn" answer this file publishes or acts
 * on comes from the one authority. No route re-derives it.
 */
import { livenessOfSurvivor, livenessWire, livenessWindowsSummary, sessionStateLabel, survivorWork } from './liveness.ts';
// BUG-046 — the stall escalation threshold, for the advisory rail card.
import { stallEscalated } from './stalls.ts';
import { detectCodex } from './runtime/codex-runtime.ts';
// FEAT-116 — provider rate-limit window usage (dispatch-now-vs-park); a cached,
// bounded, fail-quiet reader that never blocks the request path.
import * as providerUsage from './provider-usage.ts';
import type { ClaudeLoginCommand, ClientCommand, SenderTag, StationEvent } from './events.ts';
import { recordSenderTag, attachSenderTags, senderOf, newConnId, newBrowserKey, isBrowserKey } from './sender-tags.ts'; // FEAT-197 — identity is the connection's (round 2)
import {
  storeUpload, loadBlob, resolveRefs, needsImageCapability, AttachmentError, AttachmentUnsupportedError,
  validProjectId, MAX_ATTACHMENT_BYTES, type AttachmentRef,
} from './attachments.ts';
import {
  startOutbox, stopOutbox, outboxView, outboxExists, createOutboxRow, editOutboxRow, discardOutboxRow, sendOutboxRow, dismissOutboxDamage,
  outboxHasPending, validSessionId, OutboxError, type ResumeSettings, type OutboxWiring, type Probe, type HandOutcome,
  nudgeOutbox, outboxRow,
  isStartBox, mintStartRow, settleStartRow, startsView, unwatchStartRow, startRowOf, type StartSettle,
} from './outbox.ts';
import { createGrantRebuild, type SessionLike as GrantSessionLike } from './grant-rebuild.ts'; // FEAT-175
import * as access from './access-requests.ts'; // FEAT-200
import * as accessChannel from './access-channel.ts'; // FEAT-200
import { setTurnHold } from './agent-bridge.ts'; // FEAT-175
import { setAccountLaunchNotifier } from './agent-bridge.ts'; // BUG-255 r2 — launch start/stop re-publishes the account fact
import { onBindingChange } from './session-accounts.ts'; // BUG-255 r2 — a committed rebind re-publishes the account fact
import { setSessionAccount, getSessionAccount, restoreSessionAccount } from './session-accounts.ts'; // FEAT-160 — the switch writes the server-owned session→account binding before it reaps.
import { getSessionSettings, setSessionSetting } from './session-settings.ts'; // BUG-313 — the server-owned per-session permissionMode/model/effort record.
import { effectiveLaunchAccount, projectLaunchAccount, takeAccountPick } from './launch-account.ts'; // BUG-255 r4 — the one launch-account authority; a client pick is never a launch override.
// FEAT-038 UI action: the server route reuses the SAME onboarding core the CLI
// runs (`node scripts/onboard.mjs`) — imported, not reimplemented, so the button
// and the command can never diverge. The CLI entry (main()) only runs when the
// file is invoked directly, so importing it here has no side effects.
import { onboard as onboardProject } from '../../scripts/onboard.mjs';
import { augmentedPathEnv } from './path-env.mjs';

/*
 * BUG-091 (root fix, §N) — augment THIS server process's own PATH ONCE, as
 * early as practical, so EVERY descendant host-side engine spawn inherits the
 * user's local tool dirs (`~/.local/bin`, `~/.cargo/bin`). A cold-booted
 * systemd unit hands the service a minimal PATH (`/usr/local/bin:/usr/bin`) that
 * omits `~/.local/bin`, and the engine is spawned host-side by SEVERAL sites,
 * each inheriting `process.env`:
 *   - the survival broker (session-host.mjs, when survival is ON),
 *   - codex-runtime.ts (`{ ...process.env }`, when the engine is codex),
 *   - claude-runtime.ts via the SDK `query()` child (which sets no env).
 * The first BUG-091 fix patched only session-host.mjs and MISSED the two runtime
 * sites (proven by the clean-room verifier: survival-off / codex host spawns
 * still got a PATH with no `~/.local/bin`). Augmenting `process.env.PATH` HERE
 * fixes the DESIGN, not one more site: every current and future descendant spawn
 * inherits the corrected PATH. Container isolation is unaffected — its
 * in-container PATH is built from a fixed passthrough list (container-manager
 * `execArgv`), never from host `process.env`.
 */
process.env.PATH = augmentedPathEnv(process.env).PATH;

/**
 * FEAT-047: the canonical methodology repo — the ONE resolution rule shared
 * with scripts/wa-consolidate.mjs (env METHODOLOGY_DIR, else ~/projects/
 * methodology), so the board route reads the exact needs-human.json the boot /
 * post-capture consolidation passes write.
 */
function methodologyDir(): string {
  const env = process.env.METHODOLOGY_DIR;
  return env && env.trim() ? path.resolve(env) : path.join(os.homedir(), 'projects', 'methodology');
}

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT ?? 4317);
const PUBLIC = path.join(projectRoot(), 'public');

/* ------------------------------------------------------------------- utils */

/** An error that already knows its HTTP status. */
class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/**
 * FEAT-040 machine-facing ground truth: is a survival broker's process
 * ACTUALLY sitting in a cgroup distinct from this server's own — the correct
 * indicator that it escaped a `systemctl restart` control-group kill.
 *
 * A hand-check that used PPID instead falsely declared FEAT-015 broken and
 * alarmed the user (see FEAT-040's Activity log) — PPID is not the same
 * question `systemd-run --user --scope` answers (a scope's process is
 * reparented but that says nothing about which CGROUP it landed in; a
 * `--scope` child's PPID can even still be this process's while its cgroup
 * is a completely separate one under app.slice/user.slice). Reading
 * `/proc/<pid>/cgroup` (cgroup v2 unified hierarchy: a single `0::/path`
 * line) and comparing the PATH is the actual mechanism `survival.ts` relies
 * on, so it is the only honest way to verify it after the fact.
 */
function cgroupPathOf(pid: number): string | null {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim();
    if (!raw) return null;
    const lines = raw.split('\n');
    // Prefer the cgroup v2 unified entry ("0::/path…"); fall back to the last
    // line for a v1 host (each line is "hierarchy-id:controller-list:path").
    const line = lines.find((l) => l.startsWith('0::')) ?? lines[lines.length - 1];
    const path2 = line.slice(line.indexOf(':', line.indexOf(':') + 1) + 1);
    return path2 || null;
  } catch {
    return null; // pid gone, or no /proc (non-Linux) — fail closed, not "protected"
  }
}

/** This server process's own cgroup — computed once; it never moves cgroups mid-run. */
const SELF_CGROUP = cgroupPathOf(process.pid);

/**
 * GROUND TRUTH: does this survival broker's cgroup differ from the server's
 * own? That is exactly what `systemd-run --user --scope` is FOR (see
 * survival.ts's header) — a real escape lands the broker (and the CLI under
 * it) in a distinct cgroup under app.slice/user.slice, immune to a
 * control-group kill of THIS service. Unreadable cgroups (process just
 * exited, no /proc) report `false` rather than guessing "protected".
 */
function isCgroupScoped(pid: number): boolean {
  const hostCgroup = cgroupPathOf(pid);
  if (!hostCgroup || !SELF_CGROUP) return false;
  return hostCgroup !== SELF_CGROUP;
}

function sendJson(res: http.ServerResponse, code: number, body: unknown): void {
  let buf = Buffer.from(JSON.stringify(body, null, 2));
  const headers: http.OutgoingHttpHeaders = { 'content-type': 'application/json; charset=utf-8', vary: 'accept-encoding' };
  // Remote clients (phone via `tailscale serve`) pay for every byte: session lists
  // run to MBs of indented JSON and gzip ~10x. Local loopback clients are unaffected.
  if (buf.length > 1024 && /\bgzip\b/.test(String(res.req?.headers['accept-encoding'] ?? ''))) {
    buf = zlib.gzipSync(buf, { level: 6 });
    headers['content-encoding'] = 'gzip';
  }
  headers['content-length'] = buf.length;
  res.writeHead(code, headers);
  res.end(buf);
}

/**
 * FEAT-202 — a CONDITIONAL JSON response for the hot rail polls (board,
 * agent-outcomes, lanes-pending, processes-summary). Those bodies are
 * byte-identical across the ~95%+ of polls where nothing changed, so a strong
 * ETag (sha256 over the serialized body) plus `Cache-Control: no-cache` lets the
 * browser REVALIDATE on every poll and get back a bodyless 304 whenever nothing
 * moved — per-tab bytes drop ~20x while freshness stays within one poll interval.
 *
 * No client change is needed: fetch()'s default cache mode stores the 200,
 * sends `If-None-Match` on the next poll, and transparently rehydrates the
 * cached body on a 304 (the JS caller still sees a 200 with the body). The ETag
 * is computed on the UNCOMPRESSED JSON, so it is stable whether or not the body
 * is gzipped on the wire.
 */
function sendJsonConditional(req: http.IncomingMessage, res: http.ServerResponse, body: unknown): void {
  const json = JSON.stringify(body, null, 2);
  const etag = `"${crypto.createHash('sha256').update(json).digest('base64url')}"`;
  if (ifNoneMatchHits(req.headers['if-none-match'], etag)) {
    res.writeHead(304, { etag, 'cache-control': 'no-cache', vary: 'accept-encoding' });
    res.end();
    return;
  }
  let buf = Buffer.from(json);
  const headers: http.OutgoingHttpHeaders = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-cache',
    etag,
    vary: 'accept-encoding',
  };
  if (buf.length > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    buf = zlib.gzipSync(buf, { level: 6 });
    headers['content-encoding'] = 'gzip';
  }
  headers['content-length'] = buf.length;
  res.writeHead(200, headers);
  res.end(buf);
}

/** True when the client's If-None-Match (a token, a comma list, or `*`) matches
 *  our strong ETag. Weak-prefix tolerant on both sides so a proxy that weakened
 *  the validator still revalidates. */
function ifNoneMatchHits(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (raw.trim() === '*') return true;
  const want = etag.replace(/^W\//, '');
  return raw.split(',').some((t) => t.trim().replace(/^W\//, '') === want);
}

async function readBody(req: http.IncomingMessage, limit = 2 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new HttpError(413, `request body too large (limit ${limit} bytes)`);
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/** FEAT-177 — read a raw (binary) request body, capped at `limit` BEFORE buffering grows past it (review #7). */
async function readRawBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new HttpError(413, `attachment too large (limit ${limit} bytes)`);
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function serveStatic(res: http.ServerResponse, urlPath: string): boolean {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const file = path.join(PUBLIC, rel);
  if (!isInside(PUBLIC, file)) return false;
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return false;
  }
  if (!st.isFile()) return false;
  // FEAT-139 — inject the persisted machine theme onto <html> for index.html, so
  // the FIRST paint matches the server (the source of truth for appearance) even
  // when the client's localStorage cache is cold or was just cleared: no flash of
  // the wrong theme. 'system' injects nothing (the CSS default), matching the
  // client's applyTheme. The client still reads/writes localStorage as a fast
  // cache and reconciles against GET /api/settings.
  if (rel === 'index.html') {
    let html = fs.readFileSync(file, 'utf8');
    const theme = readGlobalDefaults().theme;
    if (theme === 'light' || theme === 'dark') {
      html = html.replace(/<html((?:\s[^>]*)?)>/i, (_m, attrs) => `<html${attrs} data-theme="${theme}">`);
    }
    const buf = Buffer.from(html, 'utf8');
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-length': buf.length,
      'cache-control': 'no-store',
    });
    res.end(buf);
    return true;
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
    'content-length': st.size,
    'cache-control': 'no-store',
  });
  fs.createReadStream(file).pipe(res);
  return true;
}

/* ------------------------------------------------------------------ guide */
/*
 * FEAT-075 Phase 3 — the in-app Guide reader reads docs/guide/*.md from THIS
 * server's own repo dir (projectRoot()), because the guide SHIPS WITH THE APP;
 * it is not per-project content. Onboarded repos that never copied docs/ simply
 * have no guide dir — every read degrades to empty/404, never a throw.
 */
const GUIDE_DIR = path.join(projectRoot(), 'docs', 'guide');

/** Split a guide page into its title (first `# heading`) and frontmatter-free body. */
function readGuidePage(file: string, name: string): { title: string; body: string } {
  // ARCH-006 (option A) — canonicalize at the file ingest boundary (was CRLF-only
  // `/\r\n/g`, which let a lone/bare CR survive into the guide renderer).
  const raw = board.normalizeLineEndings(fs.readFileSync(file, 'utf8'));
  // Drop a leading YAML frontmatter block (the `sources:` pin) so the reader
  // shows prose, not the machine-readable header the freshness checker uses.
  const fm = /^---\n[\s\S]*?\n---\n?/.exec(raw);
  const body = fm ? raw.slice(fm[0].length) : raw;
  const h = /^#\s+(.+?)\s*$/m.exec(body);
  return { title: h ? h[1].trim() : name.replace(/\.md$/, ''), body };
}

/**
 * Sessions on disk for a registered project, merged across OS copies.
 *
 * A containerised project writes its history under `-workspace-<project.id>`,
 * whose internal cwd (`/workspace/<id>`) only groups with the host path when
 * `project.id` happens to equal `logicalKeyForCwd(hostPath)`. They diverge as
 * soon as the project name differs from the directory basename, or a duplicate
 * id picked up a `-2` suffix — and the container's whole history then went
 * silently missing from the list. So the container dir is looked up EXPLICITLY
 * and merged in, de-duplicated by sessionId.
 */
/**
 * FEAT-155 — the store-dir -> address lookup the session-mutation guard reads.
 * A per-project container store dir (`-workspace-<id>`) has exactly one
 * address, `/workspace/<id>`, declared by container-manager
 * (`containerStoreAddressOfDir`, the exact inverse of `containerStoreDirName`),
 * whether or not the project that wrote it is still registered — a deleted
 * project's kept history is listed by basename like any other and must stay
 * renamable/deletable. A session in it may have run at that address or at bare
 * `/workspace` (workspaceRoot); handing the SDK the address reaches this very dir.
 */
const declaredStore: smut.DeclaredStoreLookup = (encodedDir) => {
  const address = cm.containerStoreAddressOfDir(encodedDir);
  if (address) return { address, recordedCwds: [address, cm.CONTAINER_WORKSPACE] };
  /*
   * BUG-243 — a project RELOCATED on disk. Its moved transcripts sit under the
   * project's CURRENT store dir (`encodeCwd(hostPath)`) but still record the
   * pre-move cwd, so the mismatch guard refuses pin/rename/delete. The registry
   * owns the fact "this store dir belongs to project P, addressed by hostPath"
   * (ARCH-010): when a registered project's current hostPath encodes to this
   * dir, declare it with `ownsDir` so dir membership — not the stale recorded
   * cwd — authorizes the mutation. hostPath encodes to the dir by construction,
   * so the SDK targets exactly this store (the one the file sits in).
   */
  const owner = reg.listProjects().find((p) => hist.sdkEncodeDir(p.hostPath) === encodedDir);
  return owner ? { address: owner.hostPath, recordedCwds: [owner.hostPath, ...reg.pastPathsOf(owner)], ownsDir: true } : null;
};

/**
 * BUG-255 — the one-key spread that declares a session's server-owned next-resume
 * account binding on a payload. The three producers (sessions list, transcript
 * tail, transcript page) use it so the fact is shaped identically everywhere.
 * `getSessionAccount` returns `{account}` for a real binding (`account` may be
 * `null` = the implicit default) or `undefined` for "never switched". The key is
 * present ONLY when a binding exists, so the client distinguishes a `null`
 * default binding from an absent one ("no server fact — fall back to the launch
 * declaration, else unknown").
 */
function boundAccountField(sessionId: string): { boundAccount?: string | null } {
  const bound = getSessionAccount(sessionId);
  return bound === undefined ? {} : { boundAccount: bound.account };
}

/*
 * FEAT-199 r13 — the ONE activity comparator. Recency is ordered by the numeric
 * INSTANT (`Date.parse`), with a stable tiebreak on the raw string for the rare
 * case of two different strings naming the same instant. This is used EVERYWHERE
 * recency is compared — the full list sort (`sessionsForProject`), and
 * `projectRecencyAt`'s best-pick AND its early-stop — so the cheap per-project
 * recency and the full list cannot disagree by construction.
 *
 * Why not the raw-string `localeCompare` r11/r12 used in both places: mixed
 * timestamp formats that name the SAME or an EARLIER instant with a
 * LEXICALLY-LARGER string (`…:05+05:00` is instant …:00Z but sorts after `…:05Z`;
 * `…:05.000Z` vs `…:05Z`) make lexical order and numeric order disagree. r11
 * picked `best` by `localeCompare` but early-stopped on `Date.parse(best)`: the
 * walk could stop on a numerically-newer file before reaching the
 * lexically-larger-but-older file the full list ranked on top, so the sidebar's
 * recency differed from the project's actual top session (anthropic run
 * 841cff48, BROKEN — the x-eq / x-off fixtures). One numeric comparator removes
 * the disagreement: order and label now follow the real instant, and the
 * full-list sort follows the same instant, so they match for every project whose
 * timestamps parse. A timestamp that does NOT parse sorts LAST, never first.
 *
 * `Array.sort(cmpActivity(a, b))` yields recency-DESCending (newest first).
 */
function activityInstant(iso: string | null | undefined): number {
  if (!iso) return NaN;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? NaN : ms;
}
function cmpActivity(a: string | null | undefined, b: string | null | undefined): number {
  const ma = activityInstant(a);
  const mb = activityInstant(b);
  const aNan = Number.isNaN(ma);
  const bNan = Number.isNaN(mb);
  if (aNan && bNan) return (b ?? '').localeCompare(a ?? ''); // both unparseable: stable, deterministic
  if (aNan) return 1; // a unparseable → a sorts after b (last)
  if (bNan) return -1; // b unparseable → b sorts after a (last)
  if (ma !== mb) return mb - ma; // newer instant first
  return (b ?? '').localeCompare(a ?? ''); // same instant, different string: stable tiebreak
}

/*
 * BUG-315 r7 — the EXACT fold-bearing facts of a candidate, read from ONE source.
 * `foldsFromDefaultList` consumes exactly `{ entrypoint, firstUserMessage }` (plus
 * the provenance record and sessionId). A claude `file` candidate's pair comes
 * from the head index (`canonicalSessionIndex` → `readSessionHeadFacts` — the
 * single exact reader: no sampling, late-entrypoint- and delayed-first-prompt-safe);
 * an Orchard/native `row` candidate carries its own authored pair. The pool
 * classifier (`foldCand`) folds on these, and `parseCand` STAMPS the SAME pair onto
 * the SessionMeta it returns — so the per-row `foldByDefault`/`startedBy` the route
 * derives read identical inputs, and the pool's `nonFoldedIds` cannot diverge from
 * them (ARCH-010; closes the r5/r6 divergence class structurally, not by overlay).
 */
function candEntrypoint(c: SessionPoolCand): string | null {
  return c.row ? c.row.entrypoint : (c.entrypoint ?? null);
}
function candFirstUser(c: SessionPoolCand): string | null {
  return c.row ? c.row.firstUserMessage : (c.firstUserText ?? null);
}
/**
 * Parse a pool candidate into a SessionMeta whose fold-bearing fields are the
 * head-index facts, not `readSessionMeta`'s head+tail SAMPLE (which can miss a
 * delayed first prompt or a late entrypoint). COPY first — `readSessionMeta` is
 * memoised, so the cached meta must never be mutated.
 */
function parseCand(c: SessionPoolCand): hist.SessionMeta | null {
  if (c.row) return c.row;
  if (!c.file) return null;
  const base = hist.readSessionMeta(c.file.filePath, c.file.encodedDir);
  if (!base) return null;
  return { ...base, firstUserMessage: candFirstUser(c), entrypoint: candEntrypoint(c) };
}

function sessionsForProject(p: reg.Project): { sessions: hist.SessionMeta[]; dirs: string[] } {
  /*
   * FEAT-199 r5 — ONE derivation of the canonical copy. The full list, the
   * paginated page (`sessionPageForProject`) and the by-id deep link
   * (`sessionByIdForProject`) ALL read the SAME candidate pool
   * (`buildSessionCandidatePool` → `hist.canonicalSessionIndex` over the
   * COMPLETE claude dir set — the logical group, the container store AND every
   * past-path store — then the Orchard-owned / native-codex merge). ARCH-010:
   * the choice of WHICH copy of a same-id cross-store twin is canonical is made
   * in exactly one place and read everywhere; this function chooses nothing, it
   * only PARSES each pool entry.
   *
   * Before this (run 0675f242, BROKEN): the full list ran
   * `canonicalSessionIndex` over the GROUP dirs only, then merged the container,
   * past-path and Orchard dirs with its OWN first-seen-wins dedupe. That was a
   * second derivation — the host-dir copy, already "seen", shadowed the real
   * past-dir/container transcript, so the full list could serve a truncated host
   * stub while the page and the deep link (which read the complete index) served
   * the real transcript. The page/resolver were correct; the full list was the
   * laggard. Now they cannot diverge: one pool, one choice.
   *
   * The grouping / container-address / shared-bare-dir handling and the
   * Orchard/native merge all live in `buildSessionCandidatePool`; nothing is
   * dropped, only unified.
   */
  const { byId, contributingDirs } = buildSessionCandidatePool(p);
  const sessions: hist.SessionMeta[] = [];
  for (const cand of byId.values()) {
    // An Orchard/native row is already a parsed SessionMeta; a claude candidate
    // is parsed here (memoised, so the page's later parse of the same winner is
    // a cache hit).
    const base = parseCand(cand);
    if (!base) continue;
    // The full list's "duplicate copy ignored" warnings: the twins the canonical
    // index beat for this id. Copy before attaching — never mutate the
    // memo-cached meta (set only on claude `file` candidates).
    const meta =
      cand.droppedCopies && cand.droppedCopies.length
        ? {
            ...base,
            warnings: base.warnings.concat(
              cand.droppedCopies.map((d) => `duplicate copy ignored: ${d.encodedDir}/${d.sessionId}.jsonl`),
            ),
          }
        : base;
    sessions.push(meta);
  }
  sessions.sort((a, b) => cmpActivity(a.lastActivityAt, b.lastActivityAt)); // FEAT-199 r13: numeric instant, not raw-string localeCompare
  return { sessions, dirs: Array.from(contributingDirs) };
}

/*
 * FEAT-199 — the CHEAP, paginated sibling of `sessionsForProject`. The full
 * function above samples ~512 KB from EVERY session file (cold list ≈ 3.2 s on a
 * 2.6 k-session project) and the list route then reads a title window from every
 * one of those files too (cold readTitleMeta ≈ 6 s) — the whole cost scales with
 * the file count, and it is all paid before the first row can paint.
 *
 * This returns only the page the sidebar shows first. It enumerates the SAME
 * store dirs and the same Orchard-owned / native-codex sources as the full
 * function (so the union of all pages is the same set — none lost), but the
 * claude-store dirs are read STAT-ONLY (`listSessionStubs`) and ordered by file
 * mtime; only the files that fall inside the requested `[offset, offset+limit)`
 * window are actually parsed. Orchard-owned and native-codex rows are already
 * cheap head-only scans, so they are gathered in full and compete for the page
 * by recency exactly like the claude rows.
 *
 * Deliberately a SEPARATE function, not a mode flag on `sessionsForProject`: the
 * full path is carried-over, regression-covered code that search and several
 * internal callers depend on, and it stays byte-for-byte unchanged. The
 * union-equivalence (every paged session is also in the full set) is asserted in
 * verify-feat-199-pagination.mjs so the two cannot silently diverge.
 */
/*
 * FEAT-199 — an OPAQUE keyset cursor. The page is a window of the total order
 * (recency desc, true-sessionId asc as a stable, store-dir-independent
 * tiebreak); the cursor is the (recency, id) of the LAST row a page returned, so
 * the next page is the rows STRICTLY AFTER it in that order. Unlike an offset,
 * an insertion or deletion ABOVE the cursor between fetches cannot shift a later
 * page (no row skipped, none doubled). Encoded base64url so the client treats it
 * as a token; decode validates the shape and returns null for anything forged or
 * garbage (the route answers 400, never crashes).
 */
/*
 * FEAT-199 — the SINGLE recency/true-id index both the paginated list and the
 * by-id resolver read from. Keyed by the IN-FILE sessionId (recovered cheaply
 * from each file's head, no full parse), so a session occupies ONE slot however
 * its file was named/copied, and both callers agree on which twin a given id
 * maps to — the row the list SHOWS is the row a deep link OPENS. The resolver
 * used to derive its answer independently through resolveSessionFile
 * (filename→file), which missed any file whose stem ≠ its in-file id (the
 * off-page deep-link break in run b757f33e). One index, one derivation; a stem
 * match is just the common case where a file's name already equals its id.
 */
type SessionPoolCand = {
  sessionId: string;
  recencyMs: number;
  file?: { filePath: string; encodedDir: string };
  row?: hist.SessionMeta;
  // BUG-315 — the launch channel for a `file` candidate (from the cheap head
  // index), so the page can classify fold for EVERY candidate (not just the
  // parsed window) and declare the non-folded set. A `row` candidate carries
  // its own `entrypoint` on the SessionMeta.
  entrypoint?: string | null;
  // BUG-315 r5 — the first real user prompt (capped) from the SAME head index,
  // the last input the fold classifier needs so a record-less, entrypoint-less
  // legacy `Dispatch:` lane classifies folded in the pool EXACTLY as the per-row
  // classifier does. A `row` candidate's prompt is on its SessionMeta.
  firstUserText?: string | null;
  // FEAT-199 r5 — the same-id twins canonicalSessionIndex beat for this id, so
  // the FULL list (which reads this pool) can emit the "duplicate copy ignored"
  // warnings it always has. Only ever set on a claude `file` candidate.
  droppedCopies?: { encodedDir: string; sessionId: string }[];
};
/*
 * FEAT-199 r10 — the claude-store dir set for a project, derived in ONE place
 * and shared by the candidate pool AND the cheap recency decoration on
 * GET /api/projects (ARCH-010: the dir list has one owner). An optional
 * pre-scanned `logicalProjects` lets a batch caller (the projects route) run the
 * whole-store `listProjectDirs()` scan ONCE instead of per project.
 */
type ClaudeStoreDirs = { encoded: string; containerDir: string; pastDirs: string[]; claudeDirs: string[] };
function scanLogicalProjects(): hist.LogicalProject[] {
  return hist.groupByLogicalProject(hist.listProjectDirs().map((d) => {
    if ((d.cwd ?? d.cwdGuess) !== cm.CONTAINER_WORKSPACE) return d;
    const address = cm.containerStoreAddressOfDir(d.encodedDir);
    return address ? { ...d, cwd: address } : d;
  }));
}
function claudeStoreDirsForProject(p: reg.Project, logicalProjects?: hist.LogicalProject[]): ClaudeStoreDirs {
  const encoded = hist.encodeCwd(p.hostPath);
  const projects = logicalProjects ?? scanLogicalProjects();
  const logical =
    projects.find((lp) => lp.dirs.some((d) => d.encodedDir === encoded)) ??
    projects.find((lp) => lp.key === hist.logicalKeyForCwd(p.hostPath));
  const containerDir = cm.containerStoreDirName(p);
  const sharedBareDir = cm.encodeCwdForStore(cm.CONTAINER_WORKSPACE);
  const groupDirs = logical ? logical.dirs.filter((d) => d.encodedDir !== sharedBareDir || d.encodedDir === encoded).map((d) => d.encodedDir) : [];
  const pastDirs = reg.pastPathsOf(p).map((q) => hist.encodeCwd(q));

  // The claude-store dirs to read, in the same order the full path merges them:
  // the logical group, then the container store, then the past-path stores. A
  // dir joins only when it actually holds session files (mirrors the full path's
  // "only when listSessions returned rows" guard).
  const claudeDirs: string[] = [];
  const addDir = (d: string): void => { if (d && !claudeDirs.includes(d)) claudeDirs.push(d); };
  for (const d of groupDirs) addDir(d);
  for (const d of [containerDir, ...pastDirs]) {
    if (claudeDirs.includes(d)) continue;
    if (hist.listSessionStubs(d).length) addDir(d);
  }
  return { encoded, containerDir, pastDirs, claudeDirs };
}

/*
 * FEAT-199 — the project's newest activity for the sidebar's recency sort +
 * "N ago" label, computed WITHOUT the full `sessionsForProject` parse. The old
 * decoration read `sessionsForProject(p).sessions[0].lastActivityAt`, which
 * `readSessionMeta`-parsed (~512 KB sampled) EVERY session file of EVERY project
 * on every GET /api/projects — ~4 s warm, ~13 s cold for 22 projects, blocking
 * the sidebar's first paint.
 *
 * r10 read the newest file MTIME stat-only, assuming mtime == the last message's
 * write time. That was BROKEN (anthropic run 85032d3a): a restored or copied old
 * session, or a timestamp-less `summary` line appended to an old transcript,
 * bumps the file mtime without adding a newer message, so the project looked
 * fresh and the sidebar reordered.
 *
 * r11 computes the newest-message time cheaply instead: each file's value is
 * `readSessionMeta(...).lastActivityAt` (the SAME per-file parser the full list
 * uses, so head/tail sampling + the no-timestamp mtime fallback agree), and the
 * max is taken by the SAME comparator the full list sorts by — `cmpActivity`
 * (numeric instant, stable raw-string tiebreak; r13 fixed r11's lexical-vs-
 * numeric split), keeping the raw stored string. The cheapness is in the WALK:
 * files are visited in
 * mtime-DESC order (stat-only stubs) and the walk STOPS once the next file's
 * mtime <= the best time found — usually 1-2 memoised parses per project, not a
 * head/full read of every file of every project. It is EXACTLY the full-parse
 * value except for the rare, benign cases the function body documents (a dropped
 * same-id twin / shadowed Orchard row with a newer real message; a file whose
 * mtime was rewritten below its own messages) — matching those would require the
 * pool's canonicalSessionIndex, which reads every file and costs ~3.7 s warm,
 * the full-parse cost this ticket removes. The per-session exact `lastActivityAt`
 * still comes from the parsed rows the list/page routes return.
 */
function projectRecencyAt(p: reg.Project, logicalProjects?: hist.LogicalProject[]): string | null {
  const { encoded, containerDir, pastDirs, claudeDirs } = claudeStoreDirsForProject(p, logicalProjects);
  // Track the max by the ONE activity comparator the full list now sorts
  // `lastActivityAt` by (`cmpActivity` — numeric INSTANT, stable raw-string
  // tiebreak), keeping the RAW stored string. Picking `best` and early-stopping
  // on the SAME numeric instant is what fixes r11's BROKEN (anthropic run
  // 841cff48): r11 picked best by raw-string localeCompare but early-stopped on
  // Date.parse(best), so mixed formats (`…Z` vs `…​.000Z`, `+05:00` offsets) that
  // sort one way lexically and the other numerically made the walk stop on a
  // numerically-newer file before the lexically-larger-but-older file the full
  // list ranked on top. cmpActivity(iso, best) < 0 ⇒ iso is the newer instant.
  let best: string | null = null;
  const consider = (iso: string | null | undefined): void => {
    if (iso && (best === null || cmpActivity(iso, best) < 0)) best = iso;
  };
  // The mtime-desc early-stop floor. A NUMERIC sentinel (0) for "nothing found
  // yet" was a bug (openai run 01a1aac0, BROKEN — unix-epoch boundary): a real
  // file with mtime 0 (or a negative mtime) satisfies `mtime <= 0`, so the walk
  // stopped before parsing it even though `best` was still null and no floor
  // existed. The floor is now a null (`best === null` ⇒ no floor ⇒ never stop),
  // which no mtime value can collide with. When `best` is a parseable string the
  // floor is its instant; when `best` is set but unparseable there is still no
  // numeric floor (NaN), so the walk parses on — correct, just not early-stopped.
  const bestFloorMs = (): number | null => {
    if (best === null) return null;
    const ms = activityInstant(best);
    return Number.isNaN(ms) ? null : ms;
  };

  // Orchard-owned and native-codex rows contribute their own already-parsed
  // lastActivityAt (cheap head-only listings), the SAME rows the exact path
  // merges. Folded first so the claude walk below can stop early.
  for (const d of new Set([...claudeDirs, encoded, containerDir, ...pastDirs])) {
    for (const s of ot.listOrchardSessions(d)) consider(s.lastActivityAt);
  }
  for (const cwd of [p.hostPath, ...reg.pastPathsOf(p)]) {
    for (const s of cn.listNativeCodexSessions(cwd)) consider(s.lastActivityAt);
  }

  // r11 (fixes r10 BROKEN, anthropic run 85032d3a): the newest MESSAGE time of
  // the claude stores, NOT the newest file mtime — a restored/copied old session
  // or a timestamp-less `summary` appended to an old transcript bumps mtime
  // without a newer message. Each file's value is `readSessionMeta(...)
  // .lastActivityAt` — the SAME per-file parser the full list uses, so head/tail
  // sampling and the no-timestamp mtime fallback agree by construction. The
  // cheapness is in the WALK (stat-only stubs, no per-file head read of the whole
  // store): files are visited in mtime-DESC order and the walk STOPS once the
  // next file's mtime <= the best time found (a message's timestamp <= its file's
  // mtime on a real single-clock machine) — ~1-2 memoised parses per project.
  //
  // KNOWN exact-equality limits vs the full `sessionsForProject` pool, each
  // rare and benign for a coarse recency sort (and each only fixable by running
  // the pool's canonicalSessionIndex here, which head-reads EVERY file of EVERY
  // project — measured ~3.7 s warm, i.e. the full-parse cost this ticket exists
  // to remove): (1) a same-id twin the canonical dedupe drops, or an Orchard row
  // a claude file shadows, whose dropped/shadowed copy carries a NEWER message —
  // but that message genuinely exists in a real file of the project, so recency
  // is not falsely inflated the way r10's fresh-mtime-on-old-content was; (2) a
  // file whose mtime was rewritten BACKWARDS below its own messages (touch/utimes
  // to the past; cp -p / rsync -t / restore all preserve mtime >= messages).
  const stubs: hist.SessionStub[] = [];
  for (const d of claudeDirs) for (const st of hist.listSessionStubs(d)) stubs.push(st);
  stubs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const st of stubs) {
    const floor = bestFloorMs();
    if (floor !== null && st.mtimeMs <= floor) break; // mtime-desc: no remaining file can beat best
    const meta = hist.readSessionMeta(st.filePath, st.encodedDir);
    if (meta) consider(meta.lastActivityAt);
  }
  return best;
}

function buildSessionCandidatePool(p: reg.Project): {
  byId: Map<string, SessionPoolCand>;
  contributingDirs: Set<string>;
  encoded: string;
} {
  const { encoded, containerDir, pastDirs, claudeDirs } = claudeStoreDirsForProject(p);

  // Unified recency-ordered candidate pool, keyed by the TRUE in-file
  // sessionId. The choice of which copy of a same-id cross-dir twin is canonical
  // is owned by hist.canonicalSessionIndex and READ here — ARCH-010: the SAME
  // index the full list (listLogicalProjectSessions) and the by-id resolver read,
  // so a session occupies ONE slot however its file was named/copied and the row
  // the list SHOWS is the row a deep link OPENS. No second tie-break here (an
  // earlier host-dir proxy rule chose a different twin than the full list: runs
  // b757f33e / c44745cb). Claude rows win over an Orchard/native twin of the same
  // id (the full path's precedence) via mergeRow's "already owns this id" guard.
  const byId = new Map<string, SessionPoolCand>();
  // Every scanned claude source dir contributes — matching the full list's
  // historical `dirs` (all group dirs plus any container/past store that held
  // files), so memories/search/dir-GC still see a store dir whose every session
  // lost a twin tie-break. Orchard/native dirs are added by mergeRow below.
  const contributingDirs = new Set<string>(claudeDirs);
  for (const entry of hist.canonicalSessionIndex(claudeDirs).values()) {
    byId.set(entry.sessionId, {
      sessionId: entry.sessionId,
      recencyMs: entry.mtimeMs,
      file: { filePath: entry.filePath, encodedDir: entry.encodedDir },
      entrypoint: entry.entrypoint,
      firstUserText: entry.firstUserText,
      droppedCopies: entry.droppedCopies,
    });
    contributingDirs.add(entry.encodedDir);
  }
  const mergeRow = (s: hist.SessionMeta): void => {
    if (byId.has(s.sessionId)) return; // a claude (or earlier) row already owns this id
    byId.set(s.sessionId, { sessionId: s.sessionId, recencyMs: Date.parse(s.lastActivityAt ?? '') || 0, row: s });
    if (s.encodedDir) contributingDirs.add(s.encodedDir);
  };
  for (const d of new Set([...claudeDirs, encoded, containerDir, ...pastDirs])) {
    for (const s of ot.listOrchardSessions(d)) mergeRow(s);
  }
  for (const cwd of [p.hostPath, ...reg.pastPathsOf(p)]) {
    for (const s of cn.listNativeCodexSessions(cwd)) mergeRow(s);
  }
  return { byId, contributingDirs, encoded };
}

type PageCursor = { m: number; s: string };
function encodePageCursor(c: PageCursor): string {
  return Buffer.from(JSON.stringify({ m: c.m, s: c.s }), 'utf8').toString('base64url');
}
function decodePageCursor(raw: string): PageCursor | null {
  try {
    const obj = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
    if (
      obj &&
      typeof obj === 'object' &&
      typeof (obj as { m?: unknown }).m === 'number' &&
      Number.isFinite((obj as { m: number }).m) &&
      typeof (obj as { s?: unknown }).s === 'string'
    ) {
      return { m: (obj as PageCursor).m, s: (obj as PageCursor).s };
    }
    return null;
  } catch {
    return null;
  }
}

function sessionPageForProject(
  p: reg.Project,
  { limit, cursor, since = null }: { limit: number; cursor: PageCursor | null; since?: PageCursor | null },
): {
  sessions: ReturnType<typeof hist.listSessions>;
  newer: ReturnType<typeof hist.listSessions>;
  dirs: string[];
  total: number;
  nonFoldedIds: string[];
  hasMore: boolean;
  nextCursor: string | null;
  headCursor: string | null;
} {
  const { byId, contributingDirs } = buildSessionCandidatePool(p);

  // Total order: recency desc, then id asc. The sort tiebreak and the cursor
  // filter below MUST use the SAME id comparison, or the "strictly after"
  // boundary falls on a different row than the sort placed there and the keyset
  // partition leaks (anthropic run 0ebe209e: localeCompare in the sort vs a
  // code-unit `>` in the filter dropped/doubled rows at equal mtimes with
  // mixed-case ids). One code-unit comparator, used in both places.
  const cmpId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const ordered = Array.from(byId.values()).sort((a, b) =>
    b.recencyMs - a.recencyMs || cmpId(a.sessionId, b.sessionId),
  );
  const total = ordered.length;
  // BUG-315 r5 — the IDENTITY of every non-folded (user-visible) session across
  // the WHOLE pool, not just the returned page. The client loads exactly these
  // ids, so a real session is reachable IFF it is non-folded — independent of
  // page size, fold ratio, cursor split, or field presence. This replaces the
  // r2–r4 COUNT (`listedTotal`): a count forced the client to INFER completeness
  // from a boundary-prone ratio/threshold, and the count itself DIVERGED from the
  // per-row fold on legacy lanes (the round-5 two-break root cause — IV run
  // 01a215dc). The pool now folds every candidate through the SAME classifier the
  // per-row `foldByDefault` uses, fed the SAME three inputs (record, programmatic
  // entrypoint, first-user `Dispatch:` text) — carried by the head index
  // (`c.entrypoint`/`c.firstUserText`) for a file candidate, by the parsed
  // SessionMeta for a row one — so the two classifiers AGREE by construction
  // (asserted on the window rows below).
  const provenanceForFold = loadProvenanceMap();
  const foldCand = (c: SessionPoolCand): boolean => foldsFromDefaultList({
    sessionId: c.sessionId,
    entrypoint: candEntrypoint(c),
    firstUserMessage: candFirstUser(c),
    record: provenanceForFold.get(c.sessionId),
  });
  const nonFolded = ordered.filter((c) => !foldCand(c));
  // Emit the non-folded identities ONLY when the pool actually FOLDS something.
  // A fold-free project buries nothing — its sessions are all reachable by
  // ordinary pagination (FEAT-199), so shipping all N ids would both bloat the
  // page and make the client escalate to a needless full-list fetch (the plan's
  // named anti-regression: "normal big project, 0 folded, >1 page → no
  // escalation"). An empty array is the explicit "nothing folds" signal; an
  // ABSENT field (an old pre-restart server) is a different case the client
  // degrades safe on. When folds DO exist the client loads exactly these ids, so
  // a buried real session is reachable regardless of how pagination split it.
  const nonFoldedIds = nonFolded.length < total ? nonFolded.map((c) => c.sessionId) : [];
  // Keyset: the rows STRICTLY AFTER the cursor in the total order. Because the
  // order is already sorted, these form a contiguous suffix — so a delete or an
  // insert ABOVE the cursor between page fetches cannot skip or double a row the
  // way an offset would.
  const afterCursor = (c: SessionPoolCand): boolean =>
    cursor === null || c.recencyMs < cursor.m || (c.recencyMs === cursor.m && cmpId(c.sessionId, cursor.s) > 0);
  const rest = ordered.filter(afterCursor);
  const window = rest.slice(0, limit);
  const hasMore = rest.length > window.length;
  // The next cursor is the (recency, id) of the last candidate in this window,
  // taken from the MTIME order (not the display re-sort below), so the client
  // echoes back a token anchored in the server's own ordering.
  const tail = window[window.length - 1];
  const nextCursor = tail ? encodePageCursor({ m: tail.recencyMs, s: tail.sessionId }) : null;
  // FEAT-199 (r8) — the NEWEST row in the total order, encoded as the client's
  // initial high-water mark. The client captures it on the first page and echoes
  // it back as `since` on every load-more; the server then also returns rows
  // STRICTLY NEWER than that mark (below). This closes the hole the cursor walk
  // alone leaves: a session an EXTERNAL process (a CLI outside Orchard, firing no
  // live tick) bumps above the already-consumed cursor between fetches jumps from
  // below the cursor to above it, so the "rows after cursor" slices never include
  // it and the page-1 refresh that would have surfaced it never fires. "Rows
  // newer than the mark" catch exactly that bumped row (openai run 01a17fdd).
  const head = ordered[0];
  const headCursor = head ? encodePageCursor({ m: head.recencyMs, s: head.sessionId }) : null;
  // Rows strictly ABOVE the mark in the total order (recency desc, id asc):
  // newer recency, or equal recency with an id that sorts earlier. These are the
  // sessions bumped above the client's newest-seen since it began paging. Only
  // computed when the client sent a mark (load-more); the first page omits it.
  const newerThanMark = (c: SessionPoolCand): boolean =>
    since !== null && (c.recencyMs > since.m || (c.recencyMs === since.m && cmpId(c.sessionId, since.s) < 0));
  // The pool is already deduped on the true sessionId, so no two window
  // candidates share an id; the parsed rows keep that invariant. `parseCand`
  // (module scope) stamps the head-index fold facts onto each meta.
  const byDisplayRecency = (a: hist.SessionMeta, b: hist.SessionMeta): number =>
    // Restore the true last-human-submit ordering (the stub pass ordered by
    // mtime, a close proxy); the client re-sorts on recencyKey too, so appended
    // pages and merged newer rows settle into global order as they arrive.
    // FEAT-199 r13: the SAME cmpActivity (numeric instant) the full list sorts by,
    // so the PAGED list the sidebar expands into cannot show an older session on
    // top while projectRecencyAt names a newer one under mixed offsets/formats
    // (the r11 symptom, caught by the independent verify of the first r13 pass).
    cmpActivity(a.lastUserMessageAt ?? a.lastActivityAt, b.lastUserMessageAt ?? b.lastActivityAt);
  const sessions = window.map(parseCand).filter((m): m is hist.SessionMeta => m !== null).sort(byDisplayRecency);
  const newer = since === null
    ? []
    : ordered.filter(newerThanMark).map(parseCand).filter((m): m is hist.SessionMeta => m !== null).sort(byDisplayRecency);
  // Invariant guard (ARCH-010): the pool classifier that built `nonFoldedIds` and
  // the per-row classifier the route emits as `foldByDefault` MUST agree. BUG-315
  // r7 makes this STRUCTURAL — `parseCand` stamps the SAME head-index facts
  // (`candFirstUser`/`candEntrypoint`) onto each meta that `foldCand` folded on, so
  // `s.firstUserMessage`/`s.entrypoint` here equal `foldCand`'s inputs by
  // construction and this can no longer fire. Kept as a tripwire (and asserted,
  // gating, over the real store + fixtures in verify-bug-315): a future edit that
  // reintroduces a second derivation trips it. Log loudly, never throw in prod.
  for (const s of sessions) {
    const cand = byId.get(s.sessionId);
    if (!cand) continue;
    const rowFold = foldsFromDefaultList({
      sessionId: s.sessionId,
      entrypoint: s.entrypoint,
      firstUserMessage: s.firstUserMessage,
      record: provenanceForFold.get(s.sessionId),
    });
    if (foldCand(cand) !== rowFold) {
      console.warn(`[BUG-315] pool/row fold disagree for ${s.sessionId}: pool=${foldCand(cand)} row=${rowFold} — head facts incomplete`);
    }
  }
  return { sessions, newer, dirs: Array.from(contributingDirs), total, nonFoldedIds, hasMore, nextCursor, headCursor };
}

/*
 * FEAT-199 — resolve ONE session by id for an off-page deep link / sidebar
 * highlight. Goes through the SAME true-id index the list pool builds
 * (`buildSessionCandidatePool`), so a given id resolves to the EXACT row the
 * list would show — including a file whose stem ≠ its in-file id (which the old
 * resolveSessionFile-by-filename path could not find) and the list's chosen
 * copy of a same-id cross-store twin. No second derivation: the id is a map key,
 * and only the single matching candidate's file is parsed (via `readSessionMeta`
 * for a stub; an Orchard/native row is already parsed).
 */
function sessionByIdForProject(p: reg.Project, sessionId: string): hist.SessionMeta | null {
  const { byId } = buildSessionCandidatePool(p);
  const c = byId.get(sessionId);
  if (!c) return null;
  return parseCand(c);
}

/* --------------------------------------------------------------- API routes */

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  const seg = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const m = req.method ?? 'GET';
  const rest = seg.slice(1);

  if (rest[0] === 'runtime' && rest.length <= 2) {
    return await handleRuntimeRoute(req, res, rest[1], m);
  }

  if (rest[0] === 'health' && m === 'GET') {
    /*
     * FEAT-040: the machine half of session-state legibility. Per LIVE
     * session, report GROUND TRUTH — not what was configured, not a guess —
     * so nobody has to hand-improvise a PPID/`ps` check again (that is
     * precisely the mistake that alarmed the user in FEAT-040's Activity
     * log). `survival.ts` is read ONLY through its existing exports
     * (`scanSurvivingHosts`); this file never touches its internals.
     */
    const hosts = scanSurvivingHosts();
    const hostBySession = new Map<string, HostStatus>();
    for (const h of hosts) if (h.stationSessionId) hostBySession.set(h.stationSessionId, h);
    const brokerOf = (host: HostStatus) => ({
      hostPid: host.hostPid,
      claudePid: host.claudePid,
      state: host.state,
      sock: host.sock,
      updatedAt: host.updatedAt ?? null,
      // FEAT-064 drain truth surface — what the broker's own heartbeats say is
      // holding it (null = a status file written by an older broker).
      backgroundLive: host.backgroundLive ?? null,
      backgroundTaskIds: host.backgroundTaskIds ?? null,
      backgroundLifetime: host.backgroundLifetime ?? null,
      drainHeldSince: host.drainHeldSince ?? null,
      // FEAT-065 — the delivery gate's foreground-idle evidence.
      midTurn: host.midTurn ?? null,
    });
    const live = liveSessions().map((s) => {
      const host = hostBySession.get(s.id) ?? null;
      // Coarse, HONEST state — only what a live AgentSession truthfully knows
      // server-side. Finer distinctions (thinking vs streaming, reconnecting)
      // are per-socket transport facts the client observes directly off the
      // StationEvent stream (see public/app.js's paintSessStatus) — reporting
      // them here would mean guessing, which this endpoint exists to replace.
      // ARCH-001: the label is DERIVED FROM THE VERDICT, never from the raw
      // `busy` flag. Before this, a zombie bridge reported `state:'busy'` in
      // the same payload whose own `liveness.live` said false — /api/health,
      // the one endpoint that exists so nobody has to guess, contradicting
      // itself. `busy` below is deliberately still the RAW in-memory claim:
      // this endpoint is the diagnostic self-report, and showing the claim
      // beside the verdict is what made BUG-033 diagnosable at all. Every
      // OTHER route publishes only the verdict.
      const v = s.livenessVerdict();
      const state = sessionStateLabel(s, v);
      return {
        stationSessionId: s.id,
        sdkSessionId: s.sdkSessionId,
        projectId: s.project.id,
        isolation: s.project.isolation,
        busy: s.busy,
        detached: s.detached,
        state,
        // BUG-033 ground truth behind `busy`/`state`.
        turnStartedAt: s.turnStartedAt,
        lastFrameAt: s.lastFrameAt || null,
        processAlive: s.processProbe().state, // 'alive' | 'dead' | 'unknown' — never guessed
        liveness: livenessWire(v), // the authority's verdict, with its evidence
        busyClaimed: s.busy, // the raw in-memory flag, named as the claim it is
        // This entry is a live in-memory AgentSession this server is driving.
        adopted: true,
        // BUG-187 — how this server came to hold it: `none` = it spawned the CLI;
        // `adopted` / `responder-only` / `pending` = re-attached to a surviving broker.
        adoptState: s.adoptState,
        // FEAT-108 round 2 — is a runtime git-write grant currently ACTIVE for
        // this session's project? Surfaced so the session can show that agent
        // git writes are permitted; a grant must never be invisible.
        gitWriteGrant: grantView(s.project.id),
        // Was survival even ATTEMPTED for this session (isolation "direct" +
        // survival enabled at spawn time)? A claim, not a verified fact.
        survivalConfigured: s.survivable,
        // GROUND TRUTH: is the broker actually sitting in a cgroup distinct
        // from this server's own, verified by reading /proc right now? null
        // when there is no broker to check at all (not configured, or its
        // status file/pid is already gone).
        survivalScoped: host ? isCgroupScoped(host.hostPid) : null,
        broker: host ? brokerOf(host) : null,
      };
    });
    /*
     * BUG-027: survivors that are NOT (yet) an in-memory session. After a
     * restart, a FEAT-015 broker + CLI can be alive in their own scope while
     * this server holds no AgentSession for them (boot's adoptSurvivingHosts
     * SIGTERMs the broker but the in-flight turn can drain for minutes, and
     * no live bridge exists until a client resumes). The old health payload
     * was a left-join on liveSessions(), so exactly after the event this
     * endpoint exists to illuminate — a restart — it reported `sessions: []`
     * while the survivor was alive on disk, and doctor said "No live
     * sessions" (the inverse false signal of BUG-024). Surface every scanned
     * survivor not consumed by the live join, explicitly `adopted: false`,
     * with its broker/CLI pids + state, so the self-report can never claim
     * "nothing" while a scoped survivor exists.
     */
    const liveIds = new Set(live.map((s) => s.stationSessionId));
    const survivors = hosts
      .filter((h) => !(h.stationSessionId && liveIds.has(h.stationSessionId)))
      .map((h) => {
        /*
         * ARCH-001: `scanSurvivingHosts()` above now only returns records the
         * authority has NOT proven dead (a corpse is swept there), so this
         * `surviving-unadopted` row can no longer be the lie it used to be —
         * doctor printed "SURVIVED a restart … turn draining" for a broker
         * whose CLI had already exited. The verdict rides along so the reader
         * never has to take the row's existence as the evidence.
         */
        const hv = livenessOfSurvivor(h);
        /*
         * BUG-072: `busy: null` was true of the SERVER's knowledge and false
         * about the world — while FEAT-065 delivers turns into this survivor,
         * the session runs turns all day and this row (the only row it has)
         * said nothing was known. The authority answers it now from the
         * broker's own declarations plus this server's delivery-relay
         * evidence: `busy` is the turn claim (null stays null ONLY when an
         * older broker never published boundaries — unknown, never coerced),
         * and `work` names the main turn + the background lanes so doctor and
         * /api/health cannot report "nothing" while a delivered turn runs.
         */
        const sdkId = h.sdkSessionId ?? h.resumeHint ?? null;
        const delivery = deliveryEvidenceFor(sdkId);
        const work = survivorWork(h, delivery);
        return {
          stationSessionId: h.stationSessionId ?? null,
          sdkSessionId: sdkId,
          projectId: null, // the broker status file does not record the project; unknown, not guessed
          isolation: 'direct' as const, // survival brokers exist only for direct sessions
          busy: work.turnRunning,
          detached: null,
          // The delivered turn's honest start (null = not knowable), and this
          // server's own relay state: `true` means WE wrote the frame that is
          // running — the closest thing to ownership that exists without
          // spawning a second CLI (which BUG-022 forbids).
          turnStartedAt: work.turnSince,
          deliveryActive: !!delivery,
          work: { turnRunning: work.turnRunning, turnSince: work.turnSince, reason: work.reason, lanes: work.lanes },
          state: 'surviving-unadopted' as const,
          adopted: false,
          liveness: livenessWire(hv),
          processAlive: hv.state,
          survivalConfigured: true, // a broker exists at all only because survival was on
          survivalScoped: isCgroupScoped(h.hostPid),
          broker: brokerOf(h),
        };
      });
    const sessions = [...live, ...survivors];
    // `watches` is here so a leaked fs.watch is assertable from outside.
    sendJson(res, 200, {
      ok: true, dataDir: dataDir(), pid: process.pid, watches: watcher.activeWatchCount(),
      liveBridges: live.length, sessions,
    });
    return true;
  }

  /*
   * FEAT-058: which registered projects have a board at all, with their ticket
   * counts — the ticket dashboard's project switcher. Separate from
   * /api/projects so the sidebar's payload (which every boot fetches) does not
   * grow a per-project directory scan it has no use for.
   */
  if (rest[0] === 'boards' && rest.length === 1 && m === 'GET') {
    sendJson(res, 200, {
      boards: reg.listProjects().map((p) => {
        const l = tickets.listTickets(p.hostPath);
        return {
          id: p.id,
          name: p.name,
          hostPath: p.hostPath,
          hasBoard: l.hasBoard,
          total: l.tickets.length,
          open: l.tickets.filter((t) => t.section === 'open').length,
          needsYou: l.tickets.filter((t) => t.needsYou).length,
        };
      }).filter((b) => b.hasBoard),
    });
    return true;
  }

  /*
   * FEAT-075 — the in-app Guide reader. Read-only, no writes, no per-project
   * scope: it serves the app's OWN docs/guide/*.md.
   *   GET /api/guide            → { pages: [{ page, title }] }  (README first)
   *   GET /api/guide/:page      → { page, title, markdown }     (frontmatter stripped)
   * Path safety: a page id is one bare filename segment (letters/digits/._-),
   * `.md` is appended HERE (never accepted from the client), and the resolved
   * path is asserted INSIDE the guide dir — so `..`, absolute paths, and nested
   * traversal all resolve to a 404, not a file outside docs/guide.
   */
  if (rest[0] === 'guide') {
    if (rest.length === 1 && m === 'GET') {
      let pages: { page: string; title: string }[] = [];
      try {
        pages = fs.readdirSync(GUIDE_DIR)
          .filter((f) => f.endsWith('.md'))
          .map((f) => ({ page: f.slice(0, -3), title: readGuidePage(path.join(GUIDE_DIR, f), f).title }))
          .sort((a, b) =>
            a.page === 'README' ? -1 : b.page === 'README' ? 1 : a.page.localeCompare(b.page));
      } catch {
        pages = []; // docs/guide absent (onboarded repo) → empty list, not a 500
      }
      sendJson(res, 200, { pages });
      return true;
    }
    if (rest.length === 2 && m === 'GET') {
      const page = rest[1];
      if (!/^[A-Za-z0-9._-]+$/.test(page) || page.includes('..')) {
        return notFound(res, `guide: bad page ${JSON.stringify(page)}`);
      }
      const file = path.join(GUIDE_DIR, `${page}.md`);
      if (!isInside(GUIDE_DIR, file) || !file.endsWith('.md')) {
        return notFound(res, `guide: bad page ${JSON.stringify(page)}`);
      }
      try {
        if (!fs.statSync(file).isFile()) return notFound(res, `guide: no page ${JSON.stringify(page)}`);
      } catch {
        return notFound(res, `guide: no page ${JSON.stringify(page)}`);
      }
      const { title, body } = readGuidePage(file, `${page}.md`);
      sendJson(res, 200, { page, title, markdown: body });
      return true;
    }
    return notFound(res, `guide: no route ${m} ${url.pathname}`);
  }

  /* projects */
  if (rest[0] === 'projects') {
    if (rest.length === 1 && m === 'GET') {
      // `lastActivityAt` rides along so the sidebar can show recency WITHOUT
      // loading any session list — recency must never trigger the expensive
      // operation (expansion). FEAT-199 r10: it is the newest session-file mtime
      // of the project's stores (stat-only, `projectRecencyAt`), NOT a full
      // `sessionsForProject` parse of every file of every project — that parse
      // cost ~4 s warm / ~13 s cold here and blocked the first paint. The
      // whole-store dir scan runs ONCE for all projects, not per project.
      const logicalProjects = (() => { try { return scanLogicalProjects(); } catch { return undefined; } })();
      sendJson(res, 200, {
        projects: reg.listProjects().map((p) => {
          let lastActivityAt: string | null = null;
          try {
            lastActivityAt = projectRecencyAt(p, logicalProjects);
          } catch { /* store unreadable — recency is a nicety, the list is not */ }
          // BUG-138: whether the project's directory is still there. One stat,
          // on the payload every boot already fetches, so the UI can say "this
          // project's directory is gone" instead of the user finding out when a
          // session dies with a bare "Error".
          // BUG-255 r4 — the account a NEW session here launches on with no pick (machine default under
          // the project setting), declared by the one authority so the new-session chip never re-derives it.
          return { ...p, lastActivityAt, pathMissing: reg.hostPathMissing(p), launchAccount: projectLaunchAccount(p) };
        }),
      });
      return true;
    }
    if (rest.length === 1 && m === 'POST') {
      const body = await readBody(req);
      let input: reg.CreateProjectInput;
      try {
        // Same validator as PATCH. Without this, `isolation:"Container"` created a
        // project that ran on the HOST while reporting itself as containerised.
        input = validateCreateProject(body);
      } catch (err) {
        sendJson(res, 400, { error: (err as Error).message });
        return true;
      }
      // FEAT-200 — creating a project that ALREADY carries env, ports, the docker socket, mounts or services is
      // the same widening as patching them in, so it is the user's act too.
      {
        const touched = accessFieldsTouched(null, { settings: input.settings as Partial<reg.ProjectSettings> | undefined });
        if (touched.length) {
          const refusal = requireUserCaller(req, `creating a project with ${touched.join(', ')}`, { code: 'agent-not-user', agentError: `a project created with ${touched.join(', ')} widens what its sessions can reach, so only the user creates one like that.` });
          if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
        }
        const adds = addedPorts(null, { settings: input.settings as Partial<reg.ProjectSettings> | undefined });
        if (adds.length) {
          const conflicts = await accessPortConflicts({ id: '\u0000new', name: input.name ?? 'new project', settings: input.settings ?? {} } as unknown as reg.Project, adds);
          if (conflicts.length) { sendJson(res, 409, { error: `cannot publish: ${conflicts.join('; ')}`, code: 'port-conflict', conflicts }); return true; }
        }
      }
      const created = reg.createProject(input);
      /*
       * FEAT-089 — adding a project to Orchard applies the full METHOD
       * automatically, not opt-in. `applyMethod` is a request-level directive
       * (stripped by validateCreateProject before it reaches the settings
       * validator): DEFAULT true; a client adds a project purely to browse
       * history by sending `applyMethod:false`, which leaves the target
       * repository byte-for-byte untouched and attaches nothing.
       *
       * When applied, in order:
       *   1. onboard() — the idempotent file scaffold (board, drift-guard,
       *      conventions stub, format Stop hook + its closure, gate wrapper).
       *      Runs FIRST so the machinery the WA assumes (a board, the gate)
       *      actually exists before the WA is attached.
       *   2. The COHERENT Working-Agreement stack (v1 base first, then v2), via
       *      the SAME validated PATCH path the wiring panel uses (BUG-099) —
       *      never a hand-rolled registry write.
       *   3. The response format is ENABLED by default already
       *      (defaultResponseDigestSettings), so injection (FEAT-084, gated on
       *      that same flag) is on by construction; we surface its state rather
       *      than re-set it.
       * Every write is idempotent and never clobbers; the reports are returned
       * so the UI can show exactly what was created, never leaving the user to
       * discover the side effect. A scaffold failure is reported, NOT fatal —
       * the project is already registered and usable.
       */
      const applyMethod = !(body && typeof body === 'object' && (body as Record<string, unknown>).applyMethod === false);
      let method: {
        applied: boolean;
        declined: boolean;
        reports?: import('../../scripts/onboard.mjs').OnboardReport[];
        waAttached?: boolean;
        responseFormatEnabled?: boolean;
        wiring?: ReturnType<typeof wiringStatus>;
        error?: string;
      };
      if (!applyMethod) {
        // BUG-144 — a deliberate opt-out is a RECORDED decision, not an absence.
        // Stamp the method version (with instructions left empty) so a later
        // backfill sees the decision was made and never silently re-attaches the
        // WA to a project where the user declined it.
        const declinedPatch = validateProjectPatch({ settings: { methodVersion: reg.CURRENT_METHOD_VERSION } });
        const declined = reg.updateProject(created.id, declinedPatch);
        method = { applied: false, declined: true };
        sendJson(res, 201, { project: declined, method });
        return true;
      }
      try {
        const reports = onboardProject(created.hostPath);
        // Attach the coherent WA stack through the validated PATCH path (shared
        // helper — same code as the wiring "Apply"), and stamp the method version
        // (BUG-144) so the applied decision is recorded on the row.
        const waPatch = validateProjectPatch({ settings: { instructions: coherentWaStack(created), methodVersion: reg.CURRENT_METHOD_VERSION } });
        const withWa = reg.updateProject(created.id, waPatch);
        const wiring = wiringStatus(withWa);
        method = {
          applied: true,
          declined: false,
          reports,
          waAttached: hasEnabledWaRef(withWa),
          responseFormatEnabled: reg.responseDigestOf(withWa).enabled,
          wiring,
        };
        sendJson(res, 201, { project: withWa, method });
      } catch (err) {
        // The project is already created; the method-apply failed. Surface it
        // (repairable later via the wiring panel) instead of failing the add.
        method = { applied: false, declined: false, error: `method apply failed: ${(err as Error).message}` };
        sendJson(res, 201, { project: reg.getProject(created.id) ?? created, method });
      }
      return true;
    }
    if (rest[1] === 'scan' && m === 'GET') {
      sendJson(res, 200, { suggestions: reg.scanForProjects() });
      return true;
    }
    /*
     * FEAT-059 — get-or-create the Orchard-owned scratch project. Called by
     * the sidebar's global "New session" button (never by the per-project
     * ones, which already know their project id). Idempotent: creates the
     * scratch dir + registry row on first call only, so a fresh install has
     * neither until a user actually clicks the global New button once.
     */
    if (rest[1] === 'scratch' && rest[2] === 'ensure' && rest.length === 3 && m === 'POST') {
      sendJson(res, 200, { project: reg.ensureScratchProject() });
      return true;
    }
    const id = rest[1];
    if (id && rest.length === 2 && m === 'GET') {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `no project ${id}`);
      sendJson(res, 200, { project: { ...p, pathMissing: reg.hostPathMissing(p), launchAccount: projectLaunchAccount(p) } });
      return true;
    }
    if (id && rest.length === 2 && (m === 'PATCH' || m === 'PUT')) {
      const before = reg.getProject(id);
      if (!before) return notFound(res, `no project ${id}`);
      const body = await readBody(req);
      let patch: Partial<reg.Project>;
      try {
        patch = validateProjectPatch(body);
      } catch (err) {
        sendJson(res, 400, { error: (err as Error).message });
        return true;
      }
      // FEAT-200 — env, published ports, the docker socket, mounts, services and the isolation mode widen what the
      // project's sessions can reach: changing any of them is the USER's act. An agent asks with an access request.
      {
        const touched = accessFieldsTouched(before, patch);
        if (touched.length) {
          const refusal = requireUserCaller(req, `change of ${touched.join(', ')} on project ${before.id}`, { code: 'agent-not-user', agentError: `${touched.join(', ')} widen what this project's sessions can reach, so only the user changes them. From a container session, raise a container access request instead (see "Container access" in your instructions); the user approves it on a card.` });
          if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
        }
        const adds = addedPorts(before, patch);
        if (adds.length) {
          const conflicts = await accessPortConflicts(before, adds);
          if (conflicts.length) { sendJson(res, 409, { error: `cannot publish: ${conflicts.join('; ')}`, code: 'port-conflict', conflicts }); return true; }
        }
      }
      /*
       * BUG-138 — a repoint is the one PATCH field that can lose something, so
       * it is the one with real preconditions. Resolve `~` and relatives the
       * same way createProject does, refuse a path that is not an existing
       * directory (a typo must not become the recorded truth), and refuse one
       * another project already owns (two rows on one directory would merge
       * their histories). The reply REPORTS the carry — how many sessions still
       * list under this project afterwards, and from which store dirs — so the
       * user is told the history survived instead of having to go and check.
       */
      let pathChange: {
        from: string; to: string; carriedSessions: number; carriedFrom: string[]; pastPaths: string[];
      } | null = null;
      if (patch.hostPath !== undefined) {
        // FEAT-164 grant binding: a project's path decides which repo its git grants reach, so
        // changing it is a user-only action (an agent PATCH is refused before anything changes).
        const refusal = requireUserCaller(req, `path change of project ${before.id}`);
        if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
        const to = path.resolve(patch.hostPath.startsWith('~')
          ? path.join(os.homedir(), patch.hostPath.slice(1))
          : patch.hostPath);
        let isDir = false;
        try { isDir = fs.statSync(to).isDirectory(); } catch { isDir = false; }
        if (!isDir) {
          sendJson(res, 400, { error: `cannot repoint "${before.name}": ${to} is not an existing directory` });
          return true;
        }
        const clash = reg.listProjects().find((q) => q.id !== id && q.hostPath === to);
        if (clash) {
          sendJson(res, 400, { error: `cannot repoint "${before.name}": project "${clash.name}" already points at ${to}` });
          return true;
        }
        patch.hostPath = to;
        pathChange = { from: before.hostPath, to, carriedSessions: 0, carriedFrom: [], pastPaths: [] };
      }
      // FEAT-200 r6 — this save does NOT decide anything about access requests. `updateProject` stamps the edit
      // versions of every container env key / host port it changes, in the same atomic write; the access layer's
      // commit pass (access-channel checkResumes) is the one place an approved-pending request named by an edited
      // key or port is cancelled. A write that throws stamps nothing, so nobody is told about an edit that never landed.
      // updateProject writes through writeAtomic(), so a crash mid-write leaves
      // the previous registry intact rather than a truncated file.
      const project = reg.updateProject(id, patch);
      // FEAT-200 r6 — run the commit pass now (it decides; this only wakes it), so a cancelled requester hears promptly.
      if (patch.settings?.container && ('env' in patch.settings.container || 'ports' in patch.settings.container)) setImmediate(kickAccess);
      // BUG-255 r4 — isolation or the project account decides its sessions' launch account: re-declare it.
      if ('isolation' in patch || (patch.settings && 'claudeAccount' in patch.settings)) republishAccountFactsFor(id);
      // FEAT-164 grant binding: a (user) path change voids every git-write grant of the
      // project; the user re-grants for the new repo (the old seal no longer verifies after
      // the move, so the stored note/cadence are not carried over either).
      if (pathChange && pathChange.from !== pathChange.to) {
        const hadTimed = revokeGitWrite(id);
        const hadStanding = reg.gitWritePolicyOf(id).mode !== 'none' || !!(project.settings as { gitWrite?: { commit?: boolean } } | undefined)?.gitWrite?.commit;
        if (hadStanding) reg.setGitWritePolicy(id, null, { via: 'path-change' });
        if (hadTimed || hadStanding) console.warn(`[orchard] project ${id} repointed ${pathChange.from} → ${pathChange.to}: its git-write grants are VOIDED (FEAT-164 grant binding); re-grant for the new repo.`);
        grantRebuild.nudge();
      }
      // FEAT-155 — a settings change can change the container's drift verdict;
      // the status cache must not report the pre-PATCH answer for its TTL.
      cm.invalidate(id);
      if (pathChange && pathChange.from !== pathChange.to) {
        try {
          const after = sessionsForProject(project);
          pathChange.carriedSessions = after.sessions.length;
          pathChange.carriedFrom = after.dirs;
        } catch { /* the count is a courtesy; the repoint itself already landed */ }
        pathChange.pastPaths = reg.pastPathsOf(project);
      }
      sendJson(res, 200, { project: { ...project, launchAccount: projectLaunchAccount(project) }, pathChange: pathChange && pathChange.from !== pathChange.to ? pathChange : null });
      return true;
    }
    /*
     * BUG-138 — where might this project have gone? Read-only: it writes
     * nothing, decides nothing, and is explicit about how much its offer is
     * worth (see registry.repointCandidates — a `match` is only ever against
     * the project's own recorded identity, never a name resemblance).
     */
    if (id && rest[2] === 'repoint-candidates' && rest.length === 3 && m === 'GET') {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `no project ${id}`);
      sendJson(res, 200, reg.repointCandidates(p));
      return true;
    }
    /*
     * FEAT-038 — "Onboard this project to Orchard" as a one-click UI action.
     * Runs the SAME idempotent core the CLI does (scripts/onboard.mjs), against
     * the project's own hostPath. Re-running is safe: onboard() reports each
     * artifact as `created` vs. already-present, never double-scaffolds, and we
     * surface `alreadyOnboarded` so the UI can say so honestly instead of
     * pretending it did work. A bad target dir (hostPath gone / not a dir) or
     * an I/O failure becomes a clean 400 with the core's own message — never a
     * 500 stack leak.
     */
    if (id && rest[2] === 'onboard' && rest.length === 3 && m === 'POST') {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `onboard: no project ${JSON.stringify(id)}`);
      let reports;
      try {
        reports = onboardProject(p.hostPath);
      } catch (err) {
        sendJson(res, 400, { error: `onboard: ${(err as Error).message}` });
        return true;
      }
      const createdCount = reports.filter(
        (r) => r.status.startsWith('created') || r.status.startsWith('added'),
      ).length;
      sendJson(res, 200, {
        ok: true,
        projectId: p.id,
        hostPath: p.hostPath,
        alreadyOnboarded: createdCount === 0,
        createdCount,
        reports,
      });
      return true;
    }
    /*
     * FEAT-076 — per-project "Wiring" health panel.
     *
     *   GET  /api/projects/:id/wiring         → { wiring }  (pure read, no side effects)
     *   POST /api/projects/:id/wiring/apply   → { wiring, reports? }  (one Apply)
     *
     * The GET recomputes from true sources every call (registry refs + fs under
     * the project's OWN hostPath) — see wiring.ts. It writes NOTHING and, in
     * particular, never runs onboard: scaffolding a tree merely because a panel
     * was opened would be a real, unasked-for side effect on that repo.
     *
     * The POST is the ONLY thing that mutates, and only for the check the user
     * clicked. hostPath is read from the registry here too, never from the body.
     * Two Apply kinds:
     *   - 'onboard'   → shell-free call into the SAME idempotent core the CLI /
     *     FEAT-038 button use (onboardProject), against p.hostPath ONLY. Never
     *     against the station's own cwd.
     *   - 'attach-wa' → attach the COHERENT Working-Agreement stack — the stable
     *     base (working-agreement / v1) FIRST, then the living extension
     *     (working-agreement-v2 / v2) — both enabled, through the validated
     *     project-PATCH path (validateProjectPatch + updateProject), never a
     *     hand-rolled registry write. Idempotent: existing (possibly disabled) WA
     *     refs are enabled in place rather than duplicated. Repairs a v2-only
     *     stack by inserting v1 immediately before v2 (base first) without
     *     disturbing other refs. See BUG-099.
     * Either way the response carries the freshly-recomputed wiring so the client
     * re-render flips the row to ✅ without a second round-trip.
     */
    if (id && rest[2] === 'wiring' && rest.length <= 4) {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `wiring: no project ${JSON.stringify(id)}`);
      if (rest.length === 3 && m === 'GET') {
        sendJson(res, 200, { wiring: wiringStatus(p) });
        return true;
      }
      if (rest[3] === 'apply' && rest.length === 4 && m === 'POST') {
        const body = (await readBody(req)) as Record<string, unknown>;
        const check = typeof body.check === 'string' ? body.check : '';
        try {
          if (check === 'working-agreement' || check === 'attach-wa') {
            // Attach the COHERENT WA stack (v1 base FIRST, then v2 extension) via
            // the validated PATCH path. The full new stack is sent because
            // updateProject replaces `instructions` wholesale. This is idempotent
            // and repairs a v2-only stack in place (BUG-099). The stack itself is
            // built by the single shared helper (wiring.coherentWaStack), reused by
            // the FEAT-089 add-project auto-apply so both take the identical path.
            const stack = coherentWaStack(p);
            const patch = validateProjectPatch({ settings: { instructions: stack } });
            const updated = reg.updateProject(id, patch);
            sendJson(res, 200, { ok: true, applied: 'working-agreement', wiring: wiringStatus(updated) });
            return true;
          }
          if (check === 'conventions' || check === 'board' || check === 'drift-guard') {
            // Scaffolding checks all share the idempotent onboard core, run
            // against the project's OWN hostPath — never the station's cwd.
            let reports;
            try {
              reports = onboardProject(p.hostPath);
            } catch (err) {
              sendJson(res, 400, { error: `wiring: onboard failed: ${(err as Error).message}` });
              return true;
            }
            const fresh = reg.getProject(id) ?? p;
            sendJson(res, 200, { ok: true, applied: check, reports, wiring: wiringStatus(fresh) });
            return true;
          }
          sendJson(res, 400, { error: `wiring: nothing to apply for check ${JSON.stringify(check)}` });
          return true;
        } catch (err) {
          sendJson(res, 400, { error: `wiring: ${(err as Error).message}` });
          return true;
        }
      }
      return notFound(res, `wiring: no route ${m} ${url.pathname}`);
    }
    if (id && rest[2] === 'container' && rest.length <= 4) {
      return await handleContainerRoute(res, id, rest[3], m, url);
    }
    if (id && rest[2] === 'browser' && rest.length <= 4) {
      return handleBrowserRoute(res, id, rest[3], m, url);
    }
    if (id && rest[2] === 'snapshots' && rest.length <= 5) {
      return await handleSnapshotsRoute(req, res, id, rest[3], rest[4], m, url);
    }
    /* git: status + actions via the git/gh CLIs — see git.ts */
    if (id && rest[2] === 'git' && rest.length <= 4) {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `git: no project ${JSON.stringify(id)}`);
      const action = rest[3];
      try {
        if (m === 'GET' && (!action || action === 'status')) {
          sendJson(res, 200, { status: await gitcli.statusOf(p.hostPath) });
          return true;
        }
        if (m === 'GET' && action === 'changes') {
          sendJson(res, 200, await gitcli.changes(p.hostPath));
          return true;
        }
        if (m === 'GET' && action === 'branches') {
          // Carry an authoritative live-session count so the panel can WARN
          // before a switch changes the ground under a running agent (the
          // user's "sessions keep working on some branch" hazard). The count is
          // the liveness authority's, not a client re-derivation.
          sendJson(res, 200, { ...(await gitcli.branches(p.hostPath)), liveSessions: liveSessionsForProject(id).length });
          return true;
        }
        if (m === 'GET' && action === 'stashes') { sendJson(res, 200, await gitcli.stashList(p.hostPath)); return true; }
        if (m === 'GET' && action === 'stash-show') {
          sendJson(res, 200, await gitcli.stashShow(p.hostPath, url.searchParams.get('ref'), url.searchParams.has('path') ? url.searchParams.get('path') : undefined));
          return true;
        }
        if (m === 'GET' && action === 'log') {
          sendJson(res, 200, await gitcli.log(p.hostPath, { limit: url.searchParams.get('limit'), before: url.searchParams.get('before') ?? undefined, cursor: url.searchParams.get('cursor') ?? undefined }));
          return true;
        }
        if (m === 'GET' && action === 'commit-files') { sendJson(res, 200, await gitcli.commitFiles(p.hostPath, url.searchParams.get('sha'))); return true; }
        if (m === 'GET' && action === 'commit-diff') { sendJson(res, 200, await gitcli.commitDiff(p.hostPath, url.searchParams.get('sha'), url.searchParams.get('path'))); return true; }
        if (m === 'POST' && action) {
          // FEAT-164 option A (independent verify 9bd8c5d3): these are the USER's git panel
          // actions, run by the server outside any shim and outside the grant/ledger. An
          // agent session calling them would commit/push with no grant at all, so every
          // mutating action is user-only (`diff` is a read). Agents write git only through
          // the shim, under a user grant.
          if (action !== 'diff') {
            const refusal = requireUserCaller(req, `git panel action "${action}" on ${p.id}`);
            if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
          }
          const body = (await readBody(req)) as Record<string, unknown>;
          switch (action) {
            case 'init': sendJson(res, 200, { status: await gitcli.init(p.hostPath) }); return true;
            case 'stage': sendJson(res, 200, await gitcli.stage(p.hostPath, body.paths ?? body.path, body.staged === true)); return true;
            case 'diff': sendJson(res, 200, await gitcli.diff(p.hostPath, body.path)); return true;
            case 'commit': sendJson(res, 200, await gitcli.commit(p.hostPath, body)); return true;
            case 'push': sendJson(res, 200, await gitcli.push(p.hostPath)); return true;
            case 'pull': sendJson(res, 200, await gitcli.pull(p.hostPath)); return true;
            case 'fetch': sendJson(res, 200, await gitcli.fetch(p.hostPath)); return true;
            case 'switch-branch': sendJson(res, 200, await gitcli.switchBranch(p.hostPath, body.name)); return true;
            case 'create-branch': sendJson(res, 200, await gitcli.createBranch(p.hostPath, body.name)); return true;
            case 'checkout-remote': sendJson(res, 200, await gitcli.checkoutRemote(p.hostPath, body.name)); return true;
            case 'create-repo':
              sendJson(res, 200, await gitcli.createRepo(p.hostPath, String(body.name ?? path.basename(p.hostPath)), { public: body.public === true }));
              return true;
          }
        }
        return notFound(res, `git: no route ${m} .../git/${action ?? ''}`);
      } catch (err) {
        const status = err instanceof gitcli.GitError ? err.status : 500;
        sendJson(res, status, { error: (err as Error).message, ...(err instanceof gitcli.GitError && err.gitStatus ? { status: err.gitStatus } : {}) });
        return true;
      }
    }
    if (id && rest[2] === 'terminal' && rest.length === 3 && m === 'POST') {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `terminal: no project ${JSON.stringify(id)}`);
      try {
        sendJson(res, 200, await gitcli.openTerminal(p.hostPath));
      } catch (err) {
        sendJson(res, err instanceof gitcli.GitError ? err.status : 500, { error: (err as Error).message });
      }
      return true;
    }

    /*
     * FEAT-108 round 2 — the runtime git-write grant, per project.
     *   GET    /api/projects/:id/git-write-grant  → { grant, recentWrites }
     *   POST   /api/projects/:id/git-write-grant  → grant one occasion or a window
     *          body: { scope:'once'|'duration'|'permanent', minutes? }  (default: once)
     *          'permanent' (FEAT-164) writes the declared project setting instead
     *          of the memory map; it survives restarts until revoked.
     *   DELETE /api/projects/:id/git-write-grant  → revoke (timed AND permanent)
     * This is a USER action surface: the grant lives only in this host process's
     * memory (git-grant-store.mjs) and is consulted by the runtime's PreToolUse
     * git-write decision, so it lifts the block for a LIVE session with no
     * relaunch. It never lifts the mandatory leak gate (a granted commit/push is
     * still refused on a leak — see claude-runtime.ts / git-grant.mjs).
     */
    if (id && rest[2] === 'git-write-grant' && rest.length === 3) {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `git-write-grant: no project ${JSON.stringify(id)}`);
      if (m === 'GET') {
        // FEAT-164 — `policy`: the project's agent git policy (mode none | scoped | release), so
        // the git panel can say "soft releases" / "scoped" instead of a bare "permanent".
        const gwPolicy = reg.gitWritePolicyOf(p.id);
        sendJson(res, 200, { projectId: p.id, grant: grantView(p.id), timedGrant: timedGrantView(p.id), policy: gwPolicy, revision: reg.gitWriteRevisionOf(p.id), summary: policySummary(gwPolicy), reachedRepos: reachedReposView(p.id, gwPolicy), recentWrites: listGitWrites(p.id, 50) });
        return true;
      }
      if (m === 'POST') {
        // FEAT-164 option A (O1): only the USER grants. An agent session (or anything it
        // launched) is refused here before anything is written; revoking stays open to it.
        // FEAT-196: also accept the user's PAIRED remote device (phone over Tailscale) — the
        // one route that opts in, so the user can grant from their phone; agents still can't.
        const refusal = requireUserCaller(req, `git-write grant for ${p.id}`, { allowPaired: true });
        if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
        const body = (await readBody(req)) as Record<string, unknown>;
        if (body.scope === 'permanent') {
          // FEAT-164 — an explicit, per-project, PERMANENT opt-in. Written once, to
          // the registry (the one owner); the store reads it per decision. Still
          // never lifts the leak gate. Only this user route writes it.
          reg.setGitWritePermanent(p.id, true, { via: 'dashboard' });
          const grant = grantView(p.id);
          console.warn(`[orchard] git-write PERMANENT grant SET for project ${p.id} (${p.name}) — no expiry until revoked; the leak gate still runs on every granted commit/push (FEAT-164).`);
          grantRebuild.nudge(); // FEAT-175: a container project's .git becomes writable once it is idle
          sendJson(res, 200, { ok: true, projectId: p.id, grant, ...containerGrantNote(p, 'permanent') });
          return true;
        }
        const scope = body.scope === 'duration' ? 'duration' : 'once';
        const minutes = Number(body.minutes);
        const ttlMs = Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes * 60_000) : undefined;
        // FEAT-164 grant binding: the grant is FOR the repo the project points at now.
        const repo = grantBindingOf(p.hostPath); // identity + local remotes recorded at grant time
        if (!repo) { sendJson(res, 409, { error: `git-write grant: ${p.hostPath} does not resolve to a directory, so there is no repo to grant`, code: 'no-repo' }); return true; }
        const grant = grantGitWrite(p.id, {
          scope,
          ttlMs,
          repo,
          grantedVia: 'dashboard',
          note: typeof body.note === 'string' ? body.note : '',
        });
        // Visible, never silent: the server log records who was granted what.
        console.warn(`[orchard] git-write GRANTED for project ${p.id} (${p.name}) — scope=${grant.scope}, expires ${grant.expiresAt} (FEAT-108).`);
        grantRebuild.nudge(); // FEAT-175
        sendJson(res, 200, { ok: true, projectId: p.id, grant, ...containerGrantNote(p, scope) });
        return true;
      }
      if (m === 'DELETE') {
        // One control revokes everything: the timed/single-use grant in memory AND
        // the permanent project setting (FEAT-164). Clearing the setting takes
        // effect on a running session's very next git write — nothing caches it.
        const hadPermanent = !!permanentGrantOf(p.id);
        if (hadPermanent) reg.setGitWritePermanent(p.id, false, { via: 'dashboard' });
        const hadTimed = revokeGitWrite(p.id);
        const had = hadPermanent || hadTimed;
        console.warn(`[orchard] git-write grant REVOKED for project ${p.id} (${p.name}) — ${had ? `was active (${[hadPermanent && 'permanent', hadTimed && 'timed'].filter(Boolean).join(' + ')})` : 'none active'} (FEAT-108/FEAT-164).`);
        grantRebuild.nudge(); // FEAT-175: the container goes back to a read-only .git once no session is working
        sendJson(res, 200, { ok: true, projectId: p.id, revoked: had, grant: grantView(p.id) });
        return true;
      }
      return notFound(res, `git-write-grant: no route ${m} ${url.pathname}`);
    }

    /*
     * FEAT-164 — the AGENT GIT POLICY (Settings → Agent git): may agents' work reach this
     * project's real repo (commit), its remote (push), under what scope note (blank =
     * soft releases), with the release cadence. ONE writer (reg.setGitWritePolicy).
     *   GET    → { policy, summary, timedGrant, release: <release.mjs plan --json> }
     *   PUT    { commit, push, scope, release? } → { policy }
     *   DELETE → commit/push revoked (the note and cadence are kept)
     */
    if (id && rest[2] === 'git-write-policy' && rest.length === 3) {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `git-write-policy: no project ${JSON.stringify(id)}`);
      if (m === 'GET') {
        // FEAT-190 r3 (IV 01a13c85) — read the policy AND its revision together AFTER the awaited
        // release-plan CLI, with NO await between them, so the returned {policy, revision} pair is
        // always internally consistent. Reading policy BEFORE the await and the revision after let a
        // concurrent save during the await return a stale policy with the NEW revision, which would
        // let a client store that stale view through the optimistic-concurrency guard.
        const release = await runReleaseCli(['plan', p.id, '--json'], 60_000);
        const policy = reg.gitWritePolicyOf(p.id);
        const revision = reg.gitWriteRevisionOf(p.id);
        sendJson(res, 200, { projectId: p.id, policy, revision, summary: policySummary(policy), timedGrant: timedGrantView(p.id), reachedRepos: reachedReposView(p.id, policy), release: release.json ?? { error: release.error } });
        return true;
      }
      if (m === 'PUT' || m === 'DELETE') {
        let value = null;
        if (m === 'PUT') {
          // FEAT-164 option A (O1): setting the policy is a grant — user only. DELETE (revoke) is not gated.
          const refusal = requireUserCaller(req, `agent git policy change for ${p.id}`);
          if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
          let body: unknown;
          try { body = await readBody(req); } catch { sendJson(res, 400, { error: 'unreadable body' }); return true; }
          // FEAT-190 r3 — OPTIMISTIC CONCURRENCY (coordinator redesign, two-break rule). The save
          // MUST carry the `revision` it was rendered from; the server refuses (409) if the stored
          // revision has moved on since, so a stale panel can never store a policy other than what
          // the user saw. A PUT with no revision is refused (the panel always has one from GET; a
          // CLI/board caller reads the current revision first). The check-then-write runs with NO
          // await between them, so two concurrent PUTs carrying the same revision serialise on the
          // event loop and exactly one wins — the other sees the moved revision and gets 409.
          const submittedRevision = body && typeof body === 'object' ? (body as Record<string, unknown>).revision : undefined;
          if (submittedRevision === undefined || submittedRevision === null) {
            sendJson(res, 400, { error: 'revision-required', reason: 'the agent-git policy save must carry the `revision` it was rendered from (optimistic concurrency, FEAT-190); GET the current policy for its revision first' });
            return true;
          }
          const currentRevision = reg.gitWriteRevisionOf(p.id);
          if (String(submittedRevision) !== currentRevision) {
            const policy = reg.gitWritePolicyOf(p.id);
            sendJson(res, 409, { error: 'revision-conflict', reason: 'the agent-git policy changed since you opened it — review the current settings and save again', policy, revision: currentRevision, summary: policySummary(policy), reachedRepos: reachedReposView(p.id, policy) });
            return true;
          }
          const { revision: _rev, ...policyBody } = body as Record<string, unknown>;
          const v = validatePolicyInput(policyBody);
          if (v.error || !v.value) { sendJson(res, 400, { error: v.error ?? 'invalid policy' }); return true; }
          value = v.value;
        }
        reg.setGitWritePolicy(p.id, value, { via: 'dashboard' });
        const policy = reg.gitWritePolicyOf(p.id);
        // FEAT-190 D7 — the stored policy must NEVER grant MORE than the panel submitted (the
        // dangerous direction the reviewer named). Granting LESS (e.g. the grant binding voided
        // because the path is not a resolvable repo) is fail-closed and fine — we report the real,
        // lesser allowance. Granting MORE is a bug: refuse to report a larger allowance than saved.
        if (value) {
          const grantsMore = (policy.commit && !value.commit) || (policy.push && !(value.commit && value.push));
          if (grantsMore) {
            console.error(`[orchard] FEAT-190 INVARIANT VIOLATION: stored git policy for ${p.id} grants MORE than saved (stored commit=${policy.commit} push=${policy.push}; saved commit=${value.commit} push=${value.commit && value.push}).`);
            sendJson(res, 500, { error: 'policy-grants-more-than-saved', reason: 'the stored policy would allow more than the panel showed; the write was refused to avoid a silent over-grant', policy });
            return true;
          }
        }
        console.warn(`[orchard] agent git policy for ${p.id} (${p.name}): ${policySummary(policy)}${policy.scope ? ' — with a scope note' : ''} (FEAT-164/FEAT-190).`);
        grantRebuild.nudge(); // FEAT-175: a container's .git follows the policy once it is idle
        sendJson(res, 200, { ok: true, projectId: p.id, policy, revision: reg.gitWriteRevisionOf(p.id), summary: policySummary(policy), reachedRepos: reachedReposView(p.id, policy) });
        return true;
      }
      return notFound(res, `git-write-policy: no route ${m} ${url.pathname}`);
    }

    /*
     * FEAT-164 — cut a soft release under the project's grant (agents: `release.mjs cut
     * <project> --via-station`; the Settings button). The body must be `{}`: every
     * parameter comes from the registry, so a caller cannot force past the cadence or
     * override push (plan review #6). Runs `release.mjs cut --as-agent` as a CHILD process,
     * outside any shim; one cut per project at a time.
     */
    if (id && rest[2] === 'release' && rest.length === 3 && m === 'POST') {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `release: no project ${JSON.stringify(id)}`);
      let body: unknown;
      try { body = await readBody(req); } catch { body = null; }
      const extra = body && typeof body === 'object' ? Object.keys(body as object) : [];
      if (extra.length) { sendJson(res, 400, { released: false, error: 'bad-request', reason: `the release route takes no parameters (got ${extra.join(', ')}); the cadence and push come from the project's settings` }); return true; }
      const policy = reg.gitWritePolicyOf(p.id);
      if (policy.mode === 'none') { sendJson(res, 403, { released: false, error: 'not-granted', reason: 'agent commits are not granted for this project (the default) — nothing is released' }); return true; }
      if (releaseBusy.has(p.id)) { sendJson(res, 409, { released: false, error: 'busy', reason: 'a release is already being cut for this project' }); return true; }
      releaseBusy.add(p.id);
      try {
        const r = await runReleaseCli(['cut', p.id, '--as-agent', '--json'], 2 * 60 * 60_000);
        sendJson(res, r.json ? 200 : 500, r.json ?? { released: false, error: 'release-failed', reason: r.error });
      } finally { releaseBusy.delete(p.id); }
      return true;
    }

    /* processes: what is running FROM this project's directory */
    if (id && rest[2] === 'processes' && rest.length <= 4) {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `processes: no project ${JSON.stringify(id)}`);
      try {
        if (m === 'GET' && rest.length === 3) {
          sendJson(res, 200, { processes: procs.listProjectProcesses(p.hostPath) });
          return true;
        }
        if (m === 'POST' && rest.length === 4) {
          const pid = Number(rest[3]);
          const body = (await readBody(req)) as Record<string, unknown>;
          sendJson(res, 200, procs.killProjectProcess(p.hostPath, pid, body.signal === 'KILL' ? 'KILL' : 'TERM'));
          return true;
        }
      } catch (err) {
        sendJson(res, err instanceof procs.ProcessError ? err.status : 500, { error: (err as Error).message });
        return true;
      }
    }

    /* memories: list / read / delete — see memories.ts for the discipline */
    if (id && rest[2] === 'memories' && rest.length <= 3) {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `memories: no project ${JSON.stringify(id)}`);
      const { dirs } = sessionsForProject(p);
      // The project's own encoded dir always counts, even with no sessions yet:
      // memory can exist before any transcript does.
      const own = hist.encodeCwd(p.hostPath);
      if (!dirs.includes(own)) dirs.push(own);
      // FEAT-155 — likewise the project's own DECLARED container store: its
      // `memory/` exists independently of transcripts (e.g. after every session
      // was deleted), and sessionsForProject only adds the dir when it lists one.
      const ownStore = cm.containerStoreDirName(p);
      if (!dirs.includes(ownStore)) dirs.push(ownStore);
      try {
        if (m === 'GET' && !url.searchParams.get('name')) {
          sendJson(res, 200, { dirs, memories: mem.listMemories(dirs) });
          return true;
        }
        const dir = url.searchParams.get('dir') ?? '';
        const name = url.searchParams.get('name') ?? '';
        if (!dirs.includes(dir)) {
          sendJson(res, 400, { error: `memories: dir ${JSON.stringify(dir)} does not belong to this project` });
          return true;
        }
        if (m === 'GET') {
          sendJson(res, 200, { dir, name, ...mem.readMemory(dir, name) });
          return true;
        }
        if (m === 'DELETE') {
          sendJson(res, 200, mem.deleteMemory(dir, name));
          return true;
        }
      } catch (err) {
        const status = err instanceof mem.MemoryError ? err.status : 500;
        sendJson(res, status, { error: (err as Error).message });
        return true;
      }
    }
    /*
     * FEAT-157 — Orchard base releases for one project.
     *   GET  /api/projects/:id/base          → { notice, pin, target, observed, releases }
     *   POST /api/projects/:id/base-update   { action: adopt|defer|skip|dismiss|pin-dev, version?, rev }
     * The POST is the rail's (the user's). It names the notice revision it was
     * shown and is refused (409) when that is stale; the security floor and who
     * may do what are `base-releases.ts` `applyAction`'s. The pin it writes is the
     * DESIRED base; the container moves at its next launch with no live session.
     */
    if (id && rest[2] === 'base' && rest.length === 3 && m === 'GET') {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `base: no project ${JSON.stringify(id)}`);
      sendJson(res, 200, baseStatusOf(p));
      return true;
    }
    if (id && rest[2] === 'base-update' && rest.length === 3 && m === 'POST') {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `base-update: no project ${JSON.stringify(id)}`);
      return handleBaseUpdate(req, res, p, 'user');
    }
    /* board: the opt-in per-project docs/bugs/ surface, read for the Needs-You
       rail. A project without docs/bugs/ returns an empty board, never a 404 —
       "no board" is a valid state, not an error (FEAT-018). */
    /*
     * FEAT-200 — container access requests. GET lists the project's requests (pending first). POST …/decide is
     * the ONE way an access change is authorised, and it is the USER's: an agent caller is refused (403
     * agent-not-user) before anything is read or written. Approval re-checks port conflicts and that the project
     * still has the values the card showed, then records the request APPROVED-PENDING (FEAT-200 r5: it joins the
     * desired container config; the settings are written only once a running container carries it).
     */
    if (id && rest[2] === 'access-requests' && rest.length === 3 && m === 'GET') {
      if (!reg.getProject(id)) return notFound(res, `no project ${id}`);
      const list = access.listAccessForProject(id).sort((a, b) => Number(!!a.decision) - Number(!!b.decision) || b.createdAt.localeCompare(a.createdAt));
      sendJson(res, 200, { requests: list.slice(0, 50).map(accessView) });
      return true;
    }
    if (id && rest[2] === 'access-requests' && rest[3] && rest[4] === 'decide' && rest.length === 5 && m === 'POST') {
      const rid = rest[3];
      const notUser = requireUserCaller(req, `deciding container access request ${rid}`, { code: 'agent-not-user', agentError: 'approving or rejecting a container access request is the USER\'s act. An agent raises the request and waits; the user decides on the card.' });
      if (notUser) { sendJson(res, notUser.status, notUser.body); return true; }
      const p0 = reg.getProject(id);
      if (!p0) return notFound(res, `no project ${id}`);
      let body: Record<string, unknown> = {};
      try { body = ((await readBody(req)) ?? {}) as Record<string, unknown>; } catch (err) { sendJson(res, 400, { error: (err as Error).message }); return true; }
      const verdict: access.AccessVerdict | null = body.verdict === 'approve' ? 'approved' : body.verdict === 'reject' ? 'rejected' : null;
      if (!verdict) { sendJson(res, 400, { error: 'verdict must be "approve" or "reject"' }); return true; }
      const rec0 = access.getAccess(rid);
      if (!rec0 || rec0.projectId !== id) return notFound(res, `no access request ${rid} in project ${id}`);
      // Decided once; r8: raised for an earlier incarnation of this project id (removed, then re-added): never decided here
      // (beginDecision refuses it again inside the synchronous step); the pass closes it as removed. r11: one function,
      // driven by the standing text property (scripts/verify-feat-200-text-property.mjs).
      const refusal = accessChannel.decideRefusal(rec0);
      if (refusal) { if (refusal.code === 'project-removed') kickAccess(); sendJson(res, 409, { error: refusal.error, code: refusal.code, request: accessView(rec0) }); return true; }
      try {
        if (verdict === 'approved') {
          if (p0.isolation !== 'container') { sendJson(res, 409, { error: `project ${p0.name} no longer uses a container; nothing to apply`, code: 'not-container' }); return true; }
          const ports = rec0.changes.flatMap((c) => (c.kind === 'port' ? [{ hostPort: c.hostPort, containerPort: c.containerPort }] : []));
          const conflicts = ports.length ? await accessPortConflicts(p0, ports) : [];
          if (conflicts.length) { sendJson(res, 409, { error: `cannot approve: ${conflicts.join('; ')}`, code: 'port-conflict', conflicts }); return true; }
          // From here to the end, synchronous: nothing else can interleave a decision or a settings write.
          const p = reg.getProject(id);
          if (!p) return notFound(res, `no project ${id}`);
          const stale = accessStaleness(p, rec0);
          if (stale.length) { sendJson(res, 409, { error: `the project changed since this request was raised (${stale.join('; ')}); reject it and let the agent ask again`, code: 'changed-since-request', detail: stale }); return true; }
          // FEAT-200 r5 (COMMIT ON SUCCESS): validate the desired config this approval makes, but write NO setting.
          // The record joins the overlay; the settings are written only once a running container carries it.
          try { accessMergedPatch(p, rec0); } catch (err) { sendJson(res, 400, { error: `cannot approve: ${(err as Error).message}` }); return true; }
          // FEAT-200 r6: record the edit versions of the keys/ports it names, in this same synchronous step.
          access.beginDecision(rid, 'approved', access.basisFor(rec0.changes, reg.accessEditsOf(p), p.createdAt ?? null));
          cm.invalidate(id);
          console.warn(`[orchard] FEAT-200: access request ${rid} APPROVED by the user for project ${id} (${p.name}): ${access.summarise(rec0.changes)}. Approved-pending: in the desired container config, written to the settings once a running container carries it (recreated once no session is working).`);
          grantRebuild.nudge();
        } else {
          access.beginDecision(rid, 'rejected');
          console.warn(`[orchard] FEAT-200: access request ${rid} REJECTED by the user for project ${id}: ${access.summarise(rec0.changes)}. Nothing written.`);
        }
      } catch (err) {
        if (err instanceof access.AccessStoreError) {
          // r8: 'project-removed' = raised for an earlier incarnation of this id; beginDecision refused it, the pass closes it.
          if (err.code === 'project-removed') kickAccess();
          sendJson(res, err.code === 'unknown' ? 404 : err.code === 'already-decided' || err.code === 'project-removed' ? 409 : 500, { error: err.message, code: err.code });
          return true;
        }
        throw err;
      }
      kickAccess();
      try { liveSessionBySdk(id, rec0.sdkSessionId)?.announce({ t: 'access-request', id: rid, projectId: id, state: 'decided' }); } catch { /* the card re-reads on open */ }
      const after = access.getAccess(rid);
      sendJson(res, 200, { ok: true, request: after ? accessView(after) : null });
      return true;
    }
    /*
     * FEAT-200 r6 — POST …/access-requests/:rid/cancel: the USER withdraws an approval that has not been applied yet
     * (approved-pending). User-only (403 agent-not-user before anything is read). The request leaves the desired
     * container config at once and its session is told "cancelled". 409 when it is not approved-pending (undecided:
     * reject it; committed / closed: nothing to cancel).
     */
    if (id && rest[2] === 'access-requests' && rest[3] && rest[4] === 'cancel' && rest.length === 5 && m === 'POST') {
      const rid = rest[3];
      const notUser = requireUserCaller(req, `cancelling container access request ${rid}`, { code: 'agent-not-user', agentError: 'cancelling an approved container access request is the USER\'s act.' });
      if (notUser) { sendJson(res, notUser.status, notUser.body); return true; }
      if (!reg.getProject(id)) return notFound(res, `no project ${id}`);
      const r = accessChannel.cancelByUser(rid, id);
      if (!r.ok) { sendJson(res, r.code === 'unknown' ? 404 : r.code === 'unreadable' ? 500 : 409, { error: r.error, code: r.code }); return true; }
      console.warn(`[orchard] FEAT-200: approved-pending access request ${rid} CANCELLED by the user for project ${id}: ${access.summarise(r.rec.changes)}. Never written to the settings.`);
      cm.invalidate(id);
      grantRebuild.nudge();
      kickAccess();
      try { liveSessionBySdk(id, r.rec.sdkSessionId)?.announce({ t: 'access-request', id: rid, projectId: id, state: 'decided' }); } catch { /* the card re-reads on open */ }
      sendJson(res, 200, { ok: true, request: accessView(access.getAccess(rid) ?? r.rec) });
      return true;
    }
    if (id && rest[2] === 'board' && rest.length <= 4) {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `board: no project ${JSON.stringify(id)}`);
      const action = rest[3];
      try {
        if (m === 'GET' && !action) {
          const b = board.readBoard(p.hostPath);
          // FEAT-029: runtime-raised decision records are the OTHER source of
          // Needs-You cards. Merge the project's open decisions in FRONT of the
          // board 👤 tickets — a live session waiting on the user outranks a
          // standing board item — so both flow through the one rail. A project
          // with no docs/bugs/ still surfaces its decisions (hasBoard flips true
          // the moment there is anything the user must answer).
          try { await reconcileNeverReleasesCard(p); } catch { /* never breaks the board read */ }
          const open = decisions.listOpenForProject(id).map((d): board.BoardItem => ({
            id: d.id,
            title: d.question,
            owner: '\u{1F464}',
            status: 'open',
            sev: '',
            kind: 'decision',
            question: d.question,
            options: d.options,
            // FEAT-108 r3 — a git-write permission request rides the same rail;
            // the marker tells the client to render Allow/Decline in context.
            gitWrite: d.gitWrite ?? null,
            // FEAT-112 — a service-sidecar proposal rides the same rail too.
            services: d.services
              ? { services: d.services.services.map((s) => ({ name: s.name, image: s.image })), reason: d.services.reason }
              : null,
          }));
          if (open.length) {
            b.needsYou = [...open, ...b.needsYou];
            b.hasBoard = true;
          }
          // FEAT-157 — Orchard's base-update notice, DERIVED here from the release
          // catalog + this project's pin + what its container runs (never stored,
          // never raised by a session). Leads the rail: it is Orchard asking.
          const baseItem = baseRailItem(p);
          if (baseItem) {
            b.needsYou = [baseItem, ...b.needsYou];
            b.hasBoard = true;
          }
          // FEAT-175 — a git-grant container rebuild that FAILED, is blocked by work it would stop, or has
          // let git writes run past a grant's end for 10+ minutes. Derived on every read, never stored.
          const grItems = grantRebuild.railItems().filter((x) => x.projectId === p.id).map((x) => ({
            id: x.id, title: x.title, owner: '\u{1F464}', status: 'open', sev: x.severity === 'high' ? 'high' : '',
            kind: 'decision' as const, question: x.question, options: [] as string[],
            grantRebuild: { projectId: x.projectId, actions: x.actions },
          }));
          if (grItems.length) {
            b.needsYou = [...(grItems as unknown as typeof b.needsYou), ...b.needsYou];
            b.hasBoard = true;
          }
          // FEAT-200 — a pending container access request leads the rail: a session is stopped waiting on it.
          // Its own card and its own typed decide route; never the generic answer route.
          // r10: only a request still WAITING for the user (one classification): never one already closed, nor a removed
          // incarnation's leftover shown on a project re-added under the same id (it has nothing to decide).
          const accMemo: access.ProjectMemo = new Map();
          const accItems = access.listAccessForProject(p.id).filter((r) => { if (r.decision) return false; const k = access.classOf(r, accMemo).kind; return k === 'undecided' || k === 'unknown'; }).map((r) => ({
            id: r.id, title: `Container access for ${r.projectName}: ${access.summarise(r.changes)}`, owner: '\u{1F464}', status: 'open', sev: '',
            kind: 'decision' as const, question: r.reason, options: [] as string[],
            access: accessView(r),
          }));
          if (accItems.length) {
            b.needsYou = [...(accItems as unknown as typeof b.needsYou), ...b.needsYou];
            b.hasBoard = true;
          }
          // FEAT-191 (C3/§4) — a ref-ledger ALARM: the branch-mode detection backstop
          // found a ref change with no journal entry (an env-scrubbed ref write, a
          // direct .git/refs poke, a missed shell write). It BLOCKS land until the user
          // clears it, and surfaces here as a user-only decision card.
          //
          // GATED on branchMode active — the precise "this is the pilot project" signal —
          // so git ref-hashing never runs on every board GET for every project (perf +
          // irrelevance). NOTE: the ticket-branch journal is a SINGLE global file (the
          // clear-alarm/land routes resolve it from CLAUDE_STATION_TMPDIR, not per
          // project), so a bare `journalExists` trigger would run detect against EVERY
          // project's own refs vs the pilot's baseline and raise a cross-project FALSE
          // alarm. branchMode is therefore the only safe gate while the journal is global;
          // the land flow itself refuses on the alarm as a precondition, so blocking is
          // correct even in the stop-rule window (branchMode off, journal/branches remain)
          // where this board surface is intentionally quiet.
          // Best-effort — a thrown error never breaks the board read, and raises no card.
          try {
            let branchMode = false;
            try { branchMode = branchModeActive(reg.gitWritePolicyOf(p.id)); } catch { branchMode = false; }
            const ledgerState = process.env.CLAUDE_STATION_TMPDIR
              || path.join(process.env.XDG_STATE_HOME || path.join(process.env.HOME || '', '.local', 'state'), 'claude-station', 'scratch');
            const journalPath = path.join(ledgerState, 'ticket-branch-journal.jsonl');
            if (branchMode) {
              const refLedger = await import('../../scripts/lib/ref-ledger.mjs');
              const detected = refLedger.detectUnjournalledChange(p.hostPath, { journalPath });
              if (detected.alarm && detected.diff) {
                const d = detected.diff;
                const parts: string[] = [];
                if (d.added.length) parts.push(`${d.added.length} ref(s) added (${d.added.slice(0, 3).join(', ')}${d.added.length > 3 ? '…' : ''})`);
                if (d.removed.length) parts.push(`${d.removed.length} removed (${d.removed.slice(0, 3).join(', ')}${d.removed.length > 3 ? '…' : ''})`);
                if (d.changed.length) parts.push(`${d.changed.length} changed (${d.changed.slice(0, 3).join(', ')}${d.changed.length > 3 ? '…' : ''})`);
                // IV r1 findings 2/3 — a worktree HEAD detach/retarget and unaccounted main reflog
                // entries (a move away-and-back leaves main's tip unchanged) are drift too.
                const dh = (d as { heads?: Array<{ worktree: string; kind: string }> }).heads ?? [];
                if (dh.length) parts.push(`${dh.length} worktree HEAD change(s) (${dh.slice(0, 2).map((h) => `${h.kind} ${h.worktree}`).join(', ')}${dh.length > 2 ? '…' : ''})`);
                const rn = (d as { reflogNew?: unknown[] }).reflogNew ?? [];
                if (rn.length) parts.push(`${rn.length} unjournalled main reflog entr${rn.length === 1 ? 'y' : 'ies'}`);
                else if (d.reflogMoved) parts.push('main reflog moved');
                const summary = parts.length ? parts.join('; ') : 'refs changed with no journal entry';
                // FEAT-191 — best-effort: record the DETECTION as a DEDUPED `alarm` metric event
                // (Plan §6 "Guard events … alarms"). The board GET re-runs detection on every poll,
                // so recordLedgerAlarm → emitAlarmOnce suppresses the SAME unchanged drift (same
                // snapshot hash); only the user's clear (triaged) resolves it. The ticket is the one
                // the drift names, else the project id. Never changes the card / board read.
                try {
                  recordLedgerAlarm(eventsPath(ledgerState), { diff: d, snapshot: detected.snapshot, fallbackTicket: p.id, source: 'board-detection' });
                } catch { /* metric emission is best-effort */ }
                b.needsYou = [{
                  id: `ledger-alarm-${p.id}`,
                  title: '⛔ Ref-ledger alarm — a git ref changed with no journaled transaction',
                  owner: '\u{1F464}',
                  status: 'open',
                  sev: 'high',
                  kind: 'decision' as const,
                  question: `An unjournalled ref change was detected in this project's git (${summary}). Landing is blocked until you clear it. Clearing ACCEPTS the current ref state as the new baseline.`,
                  ledgerAlarm: { grantKey: p.id, summary },
                } as unknown as (typeof b.needsYou)[number], ...b.needsYou];
                b.hasBoard = true;
              }
            }
          } catch { /* the ledger surface must never break the board read */ }
          // FEAT-047/079: WA consolidation needs-human findings (boot +
          // post-capture passes persist them to
          // $METHODOLOGY_DIR/.station/needs-human.json) surface as read-only
          // rows — but ONLY on the methodology's HOME project (this repo: the
          // consolidation tooling and the docs/prompts mirror live here), so they
          // don't spam every project's rail. FEAT-079: they are standing
          // attention, NOT asks — so they land in the read-only OBSERVATIONS lane,
          // never the decision rail (WA §H). The lone exception is a finding that
          // carries a concrete ask (`findingIsAsk` — the promotion seam): that one
          // is a real decision and rejoins `needsYou`.
          b.observations = b.observations ?? [];
          if (path.resolve(p.hostPath) === projectRoot()) {
            const findings = board.consolidationFindings(methodologyDir());
            if (findings.length) {
              for (const f of findings) (board.findingIsAsk(f) ? b.needsYou : b.observations).push(f);
              b.hasBoard = true;
            }
          }
          // FEAT-056/079: architecture-recurrence findings are PER PROJECT (a
          // cluster in project B belongs on project B's rail), so — unlike the
          // methodology findings above — every project surfaces its own, read
          // from its own docs/bugs/.arch/findings.json. Same split: a bare
          // recurrence count is an Observation; only a promoted decision is a
          // needsYou ask.
          const archFindings = board.archRecurrenceFindings(p.hostPath);
          if (archFindings.length) {
            for (const f of archFindings) (board.findingIsAsk(f) ? b.needsYou : b.observations).push(f);
            b.hasBoard = true;
          }
          /*
           * BUG-046 — a work row stalled past the SECOND window (stalls.ts
           * STALL_ESCALATE_MS) surfaces as an advisory Needs-You card. Computed
           * fresh from each live session's running snapshot on every read:
           * nothing is persisted, so a row that recovers (or ends) simply stops
           * producing the card — no residue, nothing to dismiss. ARCH-002:
           * evidence-carrying and ADVISORY — the card asks a human to look; the
           * server never kills, settles or re-dispatches anything from it.
           */
          try {
            const stallCards: board.BoardItem[] = [];
            for (const s of liveSessionsForProject(id)) {
              if (s.closed) continue;
              const snap = s.runningSnapshot();
              for (const r of snap.running) {
                if (r.state !== 'stalled' || !r.stall || !stallEscalated(r.stall)) continue;
                stallCards.push({
                  id: `stall-${s.id}-${r.id}`,
                  title: `⚠ stalled: ${r.label}${r.description ? ` — ${r.description}` : ''} `
                    + `(no progress for ${Math.round(r.stall.stalledForMs / 60000)}m)`,
                  owner: '⚠',
                  status: 'stalled',
                  sev: '',
                  kind: 'stall',
                  detail: `${r.stall.checked} — advisory: the station never kills work on this evidence; check the process yourself before acting.`,
                });
              }
            }
            if (stallCards.length) {
              b.needsYou = [...b.needsYou, ...stallCards];
              b.hasBoard = true;
            }
          } catch { /* the stall surface must never break the board read */ }
          /*
           * BUG-239 — lanes Orchard bounded on the user's behalf, never silently:
           * (1) a permission card overdue past its escalation (still answerable on
           * the session — this card says where and when it will be refused), and
           * (2) the persisted ledger's last 24 h: permissions refused for no answer
           * and lanes that ended with background work outstanding. Computed fresh
           * on every read; the ledger survives restarts (lane-incidents.ts).
           * Rendered as the advisory `stall` kind (no new UI kind yet).
           */
          try {
            const laneCards: board.BoardItem[] = [];
            for (const s of liveSessionsForProject(id)) {
              if (s.closed) continue;
              for (const a of s.overdueApprovals()) {
                laneCards.push({
                  id: `perm-wait-${s.id}-${a.requestId}`,
                  title: `⏳ ${a.lane} has waited ${fmtMinutes(a.waitedMs)} for your answer: ${a.what}`,
                  owner: '⚠',
                  status: 'stalled',
                  sev: '',
                  kind: 'stall',
                  detail: a.expiresAt
                    ? `Answer it in that session. If nobody answers by ${new Date(a.expiresAt).toLocaleTimeString()}, Orchard REFUSES it (never approves) and the lane reports it as blocked.`
                    : 'Answer it in that session. This is the session\'s own request, so it waits for you and is never refused automatically.',
                });
              }
            }
            for (const inc of recentIncidents({ projectId: id })) {
              if (DATA_ONLY_KINDS.has(inc.kind)) continue; // late answers are a count, not a card
              laneCards.push({
                id: `lane-incident-${inc.kind}-${inc.sessionId ?? ''}-${inc.agentId ?? ''}-${inc.at}`,
                title: `${inc.kind === 'permission-expired' ? '⛔ Refused for no answer' : '⚠ Lane ended with work outstanding'}: ${inc.summary}`,
                owner: '⚠',
                status: 'stalled',
                sev: '',
                kind: 'stall',
                detail: `${inc.detail ?? ''} (${new Date(inc.at).toLocaleString()}; shown for 24 h)`.trim(),
              });
            }
            if (laneCards.length) {
              b.needsYou = [...b.needsYou, ...laneCards];
              b.hasBoard = true;
            }
          } catch { /* the lane-bounds surface must never break the board read */ }
          // FEAT-067: attach the rail's status summary LAST — after every merge
          // above — so its `focus` and counts reflect the exact lists the rail
          // will render (needsYou = decisions/asks/stalls; observations =
          // read-only findings, FEAT-079). Pure
          // + derived on every GET: the card is an index over live sections, so
          // it cannot drift from them (BUG-041/074 — an observability surface
          // must not lie). Nothing is stored; the next poll recomputes it.
          // FEAT-157 (attack round 1, c): the id base:<project> is Orchard's derived notice alone; no other row may carry it.
          b.needsYou = b.needsYou.filter((x) => !String(x.id).startsWith('base:') || !!x.baseUpdate);
          if (b.observations) b.observations = b.observations.filter((x) => !String(x.id).startsWith('base:'));
          // BUG-259 — what agents decided themselves lately: those cards left the rail,
          // so the digest names them (each links to its ticket, where you can reopen it).
          try { (b as unknown as Record<string, unknown>).agentDecided = ownedDecisions.recentAgentDecisions(p.hostPath, 14); } catch { /* never break the board read */ }
          b.summary = board.boardSummary(b);
          sendJsonConditional(req, res, b); // FEAT-202 — ETag/304: the board is byte-identical across most polls
          return true;
        }
        if (m === 'POST' && action === 'dismiss') {
          // FEAT-047: acknowledge a consolidation finding. Records {id → the
          // finding's current date} beside the findings JSON, so the row stays
          // gone (across reloads and while the finding merely persists) until a
          // LATER pass re-detects it with a newer date. Only meaningful on the
          // methodology-home project — same scoping as the rows themselves.
          const body = (await readBody(req)) as Record<string, unknown>;
          const findingId = String(body.id ?? '').trim();
          if (!findingId) { sendJson(res, 400, { error: 'dismiss requires a finding id' }); return true; }
          // FEAT-056: an architecture-recurrence finding is the PROJECT's own —
          // dismiss it against that project's board, on any project. Everything
          // else is a methodology (FEAT-047) finding and stays home-scoped.
          if (board.isArchFindingId(findingId)) {
            board.dismissArchFinding(p.hostPath, findingId);
            sendJson(res, 200, { ok: true, id: findingId });
            return true;
          }
          if (path.resolve(p.hostPath) !== projectRoot()) {
            sendJson(res, 400, { error: 'dismiss: consolidation findings only surface on the methodology-home project' });
            return true;
          }
          board.dismissConsolidationFinding(methodologyDir(), findingId);
          sendJson(res, 200, { ok: true, id: findingId });
          return true;
        }
        if (m === 'POST' && action === 'answer') {
          const body = (await readBody(req)) as Record<string, unknown>;
          const ticketId = String(body.id ?? '').trim();
          const answer = String(body.answer ?? '');
          if (!ticketId) { sendJson(res, 400, { error: 'answer requires a ticket id' }); return true; }
          if (!answer.trim()) { sendJson(res, 400, { error: 'answer text is empty' }); return true; }
          // FEAT-157 — a base-update notice is answered ONLY through its own route, which
          // names the notice revision and enforces the security floor. Never through here.
          if (ticketId.startsWith('base:')) {
            sendJson(res, 409, { error: 'a base-update notice is answered with POST /api/projects/:id/base-update { action, version, rev } (the rail\'s Adopt / Defer / Skip), not the generic answer route', code: 'use-base-update' });
            return true;
          }
          // FEAT-029: a runtime-raised decision record answers differently from a
          // board ticket — deliver the answer back to the SPECIFIC session that
          // raised it (never a ticket file), then resolve the record so it leaves
          // the rail. If that session is gone, the answer is still recorded.
          // FEAT-200 — a container access request is decided only by its own typed, user-only route.
          if (ticketId.startsWith('acc-')) {
            sendJson(res, 409, { error: 'a container access request is decided with POST /api/projects/:id/access-requests/:rid/decide { verdict: "approve" | "reject" } (the card\'s Approve / Reject), not the generic answer route', code: 'use-access-decide' });
            return true;
          }
          const rec = decisions.get(ticketId);
          if (rec && rec.projectId === id) {
            // FEAT-164 r2 — an approval that MINTS authority (a git-write grant, a
            // services write) is answered once. Re-answering a resolved record used
            // to re-run the mint, so replaying one past "Allow" re-issued a grant
            // the user had since revoked or spent. Refuse, and change nothing.
            if (rec.resolved && (rec.gitWrite || rec.services)) {
              sendJson(res, 409, { error: `decision ${ticketId} was already answered; an approval is honoured once`, code: 'already-answered' });
              return true;
            }
            // FEAT-164 option A (O1): a git-write request is answered by the USER only. An
            // agent's answer (Allow or otherwise) is refused and the request stays pending
            // on the rail, so an agent can neither approve its own request nor clear it.
            if (rec.gitWrite) {
              const refusal = requireUserCaller(req, `answer to git-write request ${ticketId}`);
              if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
            }
            // FEAT-200 (plan review finding 4) — a services proposal WRITES project settings on "Allow", so it is
            // answered by the user only, exactly like a git-write request (it was not gated before).
            if (rec.services) {
              const refusal = requireUserCaller(req, `answer to services proposal ${ticketId}`, { code: 'agent-not-user', agentError: 'approving a services proposal writes the project\'s settings, so only the user answers it.' });
              if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
            }
            // FEAT-108 r3 — a git-write REQUEST is a decision that carries a
            // gitWrite payload. Approving it (answer begins "Allow") is the ONE
            // user action that mints a runtime grant: the request route that
            // created this record minted nothing, so an agent that raised the
            // request cannot grant itself — it can only produce inert pending
            // records until a human acts HERE (an agent answering is refused just
            // above, FEAT-164 option A). Declining, or any non-"Allow" answer,
            // mints nothing. The mandatory leak gate on a permitted commit/push is
            // untouched — a grant never lifts it (git-grant.mjs).
            if (rec.gitWrite) {
              if (/^allow\b/i.test(answer.trim())) {
                const mins = rec.gitWrite.minutes;
                const ttlMs = typeof mins === 'number' && mins > 0 ? Math.round(mins * 60_000) : undefined;
                const grant = grantGitWrite(id, {
                  scope: rec.gitWrite.scope,
                  ttlMs,
                  repo: grantBindingOf(reg.getProject(id)?.hostPath), // FEAT-164 grant binding + recorded local remotes (null → inert)
                  grantedVia: 'request-approval',
                  note: rec.gitWrite.reason,
                });
                console.warn(`[orchard] git-write GRANTED via request approval for project ${id} — scope=${grant.scope}, expires ${grant.expiresAt} (FEAT-108).`);
                grantRebuild.nudge(); // FEAT-175
              } else {
                console.warn(`[orchard] git-write request ${ticketId} DECLINED for project ${id} — no grant minted (FEAT-108).`);
              }
            }
            // FEAT-112 — a services PROPOSAL. Approving it (answer begins "Allow")
            // is the ONE action that writes the proposed services into the
            // project; the request route wrote nothing, so a proposing agent
            // cannot apply its own proposal. The services take effect on the next
            // session start / container ensure (consistent with the drift model:
            // a live container keeps its config until rebuilt). Declining writes
            // nothing.
            if (rec.services) {
              if (/^allow\b/i.test(answer.trim())) {
                try {
                  const patch = validateProjectPatch({ settings: { services: rec.services.services } });
                  reg.updateProject(id, patch);
                  console.warn(`[orchard] services APPLIED via proposal approval for project ${id} — ${rec.services.services.map((s) => s.name).join(', ')} (FEAT-112). Effective next session start.`);
                } catch (err) {
                  console.warn(`[orchard] services proposal ${ticketId} approved but could not be applied: ${(err as Error).message}`);
                }
              } else {
                console.warn(`[orchard] services proposal ${ticketId} DECLINED for project ${id} — no settings written (FEAT-112).`);
              }
            }
            const target =
              (getSession(rec.sessionId) && !getSession(rec.sessionId)!.closed ? getSession(rec.sessionId) : null) ??
              liveSessions().find((s) => !s.closed && s.sdkSessionId && s.sdkSessionId === rec.sdkSessionId) ??
              null;
            let delivered = false;
            let deliverError: string | null = null;
            if (target) {
              try { target.send(answer); delivered = true; }
              catch (err) {
                deliverError = (err as Error).message;
                // FEAT-175: held by a container rebuild — the answer is queued in the session's outbox and
                // delivered once the container is ready, never dropped as "not delivered".
                const sdk = target.sdkSessionId ?? target.resumeOf ?? null;
                if ((err as { code?: string }).code === 'rebuild-hold' && sdk) {
                  try {
                    createOutboxRow(sdk, { nonce: `decision-${ticketId}`.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 128), text: answer, origin: 'direct',
                      resume: { projectId: target.project.id, encodedDir: null, overrides: null, templateIds: null } });
                    nudgeOutbox(sdk);
                    deliverError = `queued: ${deliverError}`;
                  } catch (e2) { deliverError = `${deliverError} (could not queue it: ${(e2 as Error).message})`; }
                }
              }
            }
            decisions.resolve(ticketId, answer, delivered);
            sendJson(res, 200, { ok: true, id: ticketId, kind: 'decision', delivered, deliverError });
            return true;
          }
          // FEAT-090: answering a TICKET records the decision and hands it back
          // to an agent via the BOARD (the answered-awaiting lane + the launch
          // snapshot / the open-session briefing) — it never dispatches. The old
          // "find an idle live session and send the raw answer into it" auto-start
          // was removed (the user explicitly ruled it out): recording a decision is
          // not the same act as starting work, and work begins only when the user
          // says go. (A live session genuinely BLOCKED on a reply it asked for is
          // the kind:'decision' branch above — that is a reply, not a dispatch.)
          // FEAT-166 r3 — the rail carries no rev, so it names the decision it was
          // SHOWN (BoardItem.decisionKey). Missing or changed → 409: an answer
          // composed for an earlier decision never binds to a newer one.
          // FEAT-184 — a TICKET answer is the user's alone. An agent writing one here
          // recorded `by: user` for a decision the user never clicked (FEAT-164, FEAT-170);
          // an agent with a delegation adopts through POST tickets/:id/adopt instead.
          const notUser = requireUserCaller(req, `answering ticket ${ticketId}`, { code: 'agent-not-user', agentError: 'a ticket answer is recorded as the USER\'s, so only the user writes one. Under a delegation the user recorded, adopt the recommendation with: node scripts/board-tool.mjs adopt --id=<ticket> --delegation=<id> --author=<you, the agent>.' });
          if (notUser) { sendJson(res, notUser.status, notUser.body); return true; }
          const shown = typeof body.decisionKey === 'string' ? body.decisionKey : null;
          if (!shown) {
            sendJson(res, 409, { error: 'this answer does not name the decision it answers — reload the board and answer the current question' });
            return true;
          }
          let file: string;
          try {
            file = board.appendAnswer(p.hostPath, ticketId, answer, shown);
          } catch (err) {
            if (err instanceof board.StaleAnswerError) { sendJson(res, 409, { error: err.message }); return true; }
            throw err;
          }
          sendJson(res, 200, { ok: true, id: ticketId, file, dispatched: false });
          return true;
        }
        return notFound(res, `board: no route ${m} .../board/${action ?? ''}`);
      } catch (err) {
        sendJson(res, 400, { error: (err as Error).message });
        return true;
      }
    }
    /* ═══════════════ FEAT-058 — ticket dashboard (#/tickets, second tab) ═══
     *
     * The rail answers "what needs you NOW"; these routes are the FULL ARCHIVE
     * behind it — list, full-text search over ticket BODIES, the real file
     * markdown, and the four writes (note / reopen / 👤 flag / file new).
     *
     * Read routes mutate nothing. Every WRITE goes through src/server/tickets.ts,
     * which owns the append-only discipline, the `rev` freshness check (409 on a
     * concurrent agent edit — never a silent clobber) and the board tool's own
     * reconciliation, and reports `board.fails` so a write that would leave
     * `npm run board:check` red says so in its own response.
     */
    // FEAT-184 — standing delegations (user-only record/revoke) and an agent's adopt.
    if (id && (rest[2] === 'delegations' || (rest[2] === 'tickets' && rest[4] === 'adopt'))) {
      const dp = reg.getProject(id);
      if (!dp) return notFound(res, `delegations: no project ${JSON.stringify(id)}`);
      try {
        if (await handleDelegationRoute(req, res, m, rest, dp, sendJson, readBody)) return true;
      } catch (err) {
        sendJson(res, 500, { error: (err as Error).message });
        return true;
      }
    }
    if (id && rest[2] === 'tickets' && rest.length <= 5) {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `tickets: no project ${JSON.stringify(id)}`);
      const ticketId = rest[3];
      const action = rest[4];
      try {
        if (m === 'GET' && !ticketId) {
          const q = (url.searchParams.get('q') ?? '').trim();
          if (q) {
            const r = tickets.searchTickets(p.hostPath, q);
            sendJson(res, 200, { hasBoard: r.hasBoard, q, tickets: r.hits });
            return true;
          }
          sendJson(res, 200, tickets.listTickets(p.hostPath));
          return true;
        }
        if (m === 'POST' && !ticketId) {
          const body = (await readBody(req)) as Record<string, unknown>;
          sendJson(res, 200, tickets.createTicket(p.hostPath, {
            prefix: String(body.prefix ?? 'BUG'),
            title: String(body.title ?? ''),
            severity: body.severity === undefined ? undefined : String(body.severity),
            area: body.area === undefined ? undefined : String(body.area),
            summary: body.summary === undefined ? undefined : String(body.summary),
            needsYou: body.needsYou === true,
          }));
          return true;
        }
        if (m === 'GET' && ticketId && !action) {
          sendJson(res, 200, tickets.readTicket(p.hostPath, ticketId));
          return true;
        }
        if (m === 'POST' && ticketId && action) {
          const body = (await readBody(req)) as Record<string, unknown>;
          const rev = body.rev === undefined ? undefined : String(body.rev);
          if (action === 'note') {
            sendJson(res, 200, tickets.appendNote(p.hostPath, ticketId, String(body.text ?? ''), rev));
            return true;
          }
          if (action === 'reopen') {
            sendJson(res, 200, tickets.reopenTicket(p.hostPath, ticketId, String(body.reason ?? ''), rev));
            return true;
          }
          // BUG-259 — the USER reopens a decision an agent took with `board-tool own`.
          // User-only: an agent faking the user's reopen would put words in their mouth.
          if (action === 'reopen-decision') {
            const notUser = requireUserCaller(req, `reopening an agent decision on ${ticketId}`, { code: 'agent-not-user', agentError: 'reopening an agent\'s decision is the user\'s act, so only the user does it from the ticket view.' });
            if (notUser) { sendJson(res, notUser.status, notUser.body); return true; }
            sendJson(res, 200, ownedDecisions.reopenOwnedDecision(p.hostPath, ticketId, String(body.decision ?? ''), rev, String(body.note ?? '')));
            return true;
          }
          if (action === 'owner') {
            sendJson(res, 200, tickets.setNeedsYou(p.hostPath, ticketId, body.needsYou === true));
            return true;
          }
          // FEAT-218 — a decision the user STATED IN CHAT, cited {session, uuid, span}. Deliberately not
          // user-gated: an agent cites the user's message, and the chat ledger is the gate (tickets.chatAnswerTicket).
          if (action === 'chat-answer') {
            const r = tickets.chatAnswerTicket(p.hostPath, ticketId, { session: body.session, uuid: body.uuid, span: body.span }, { dataDir: dataDir() });
            if (!r.ok) { sendJson(res, r.status, { error: r.error, code: r.code }); return true; }
            sendJson(res, 200, r);
            return true;
          }
          if (action === 'answer') {
            // FEAT-184 — the user's alone (see the board/answer ticket branch).
            const notUser = requireUserCaller(req, `answering ticket ${ticketId}`, { code: 'agent-not-user', agentError: 'a ticket answer is recorded as the USER\'s, so only the user writes one. Under a delegation the user recorded, adopt the recommendation with: node scripts/board-tool.mjs adopt --id=<ticket> --delegation=<id> --author=<you, the agent>.' });
            if (notUser) { sendJson(res, notUser.status, notUser.body); return true; }
            // FEAT-090 — a user REPLY through the ticket view. Routed through the
            // tickets write layer (rev freshness gate + board reconciliation),
            // NOT board.appendAnswer. NO session code here: answering a ticket
            // records a decision (or hands ownership to the agent for a question/
            // counter) and starts nothing.
            const choseRaw = body.chose && typeof body.chose === 'object' ? body.chose as Record<string, unknown> : null;
            sendJson(res, 200, tickets.answerTicket(p.hostPath, ticketId, {
              kind: String(body.kind ?? 'decision') as tickets.ReplyKind,
              question: body.question === undefined ? null : String(body.question ?? ''),
              chose: choseRaw && choseRaw.key ? { key: String(choseRaw.key), label: String(choseRaw.label ?? '') } : null,
              note: body.note === undefined ? '' : String(body.note ?? ''),
              followup: body.followup === true,
            }, rev));
            return true;
          }
        }
        return notFound(res, `tickets: no route ${m} .../tickets/${[ticketId, action].filter(Boolean).join('/')}`);
      } catch (err) {
        // A freshness conflict must arrive as its own status with the current
        // rev attached — the client re-reads and shows what changed, instead of
        // being told "400" and guessing.
        const status = err instanceof tickets.TicketError ? err.status : 500;
        const rev = err instanceof tickets.TicketError ? err.rev : null;
        sendJson(res, status, { error: (err as Error).message, ...(rev ? { rev } : {}) });
        return true;
      }
    }
    if (id && rest.length === 2 && m === 'DELETE') {
      // Deleting only the registry row used to ORPHAN the project's container:
      // it stayed `Up` with the OAuth credentials bind-mounted rw, and because
      // every /container route 404s on an unknown project there was no API left
      // to stop it. Tear it down here, and refuse while sessions are live.
      const p = reg.getProject(id);
      if (!p) return notFound(res, `no project ${id}`);
      /*
       * ARCH-022: whether sessions hold the project is the lifecycle authority's lease set, decided inside
       * the delete OPERATION (the project's slot), which also deletes the registry row — so a launch queued
       * behind it finds no project, and one admitted before it is protected. No guard here decides anything.
       * ?force=1 = the leases live NOW (captured before their sessions are closed); later ones stay protected.
       */
      const force = url.searchParams.get('force') === '1';
      const forceOver = force ? lifecycle.leasesOf(id).map((l) => l.id) : undefined;
      const closed: string[] = [];
      if (force) {
        for (const s of liveSessionsForProject(id)) {
          closed.push(s.id);
          void s.close('project deleted').catch(() => {});
        }
      }
      // Same reasoning as the container: leaving a Chrome running for a project
      // that no longer exists is an orphan holding a logged-in profile.
      let browserStop: unknown = null;
      if (reg.browserSettingsOf(p).enabled && browser.available().ok) {
        try {
          browserStop = browser.stop(p);
        } catch (err) {
          browserStop = { error: (err as Error).message };
        }
      }
      let container: unknown = null;
      let buildState: unknown = null;
      let deleted = false;
      try {
        const r = await cm.deleteProjectResources(p, {
          container: p.isolation === 'container',
          current: () => reg.getProject(id),
          forceOver,
          commit: () => { deleted = reg.deleteProject(id); },
        });
        container = r.container;
        buildState = r.buildState;
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code === 'live-sessions' || code === 'project-gone' || code === 'lifecycle-uncertain') {
          sendJson(res, code === 'project-gone' ? 404 : 409, {
            error: (err as Error).message, code, deleted: false, closedSessions: closed, browser: browserStop, holders: lifecycle.describe(id).leases,
          });
          return true;
        }
        throw err;
      }
      // The session history under ~/.claude/projects/-workspace-<id> is the
      // user's own transcript data and is deliberately KEPT — reported, not deleted.
      sendJson(res, 200, {
        deleted,
        closedSessions: closed,
        container,
        buildState,
        browser: browserStop,
        keptSessionHistory: p.isolation === 'container' ? cm.containerHistoryDir(p) : null,
        // Same reasoning as the session history: these are restore points for a
        // directory that still exists on disk. Deleting the registry row is not
        // consent to destroy the user's only undo for it. Reported, not deleted.
        keptSnapshots: (() => {
          const u = snaps.usage(p.id);
          return u.count ? { ...u, dir: snaps.projectSnapshotDir(p.id) } : null;
        })(),
      });
      return true;
    }
    if (id && rest[2] === 'sessions' && m === 'GET') {
      const p = reg.getProject(id);
      if (!p) return notFound(res, `no project ${id}`);
      /*
       * FEAT-199 — three shapes, picked by query, so the cheap paginated path is
       * opt-in and the full path (search, deep links, every existing caller) is
       * byte-for-byte what it was:
       *   ?session=<id> → resolve that ONE row (off-page deep link / highlight).
       *   ?limit=N[&cursor=<opaque>] → the recency-ordered page of N rows after
       *     the keyset cursor (first page when no cursor), parsed cheaply.
       *   (neither) → the whole list, exactly as before.
       */
      const sessionParam = (url.searchParams.get('session') ?? '').trim();
      const limitParam = url.searchParams.get('limit');
      let sessions: ReturnType<typeof hist.listSessions>;
      let newer: ReturnType<typeof hist.listSessions> = [];
      let dirs: string[];
      let page: { limit: number; total: number; nonFoldedIds: string[]; hasMore: boolean; cursor: string | null; headCursor: string | null } | null = null;
      if (sessionParam) {
        const one = sessionByIdForProject(p, sessionParam);
        sessions = one ? [one] : [];
        dirs = one && one.encodedDir ? [one.encodedDir] : [];
      } else if (limitParam !== null) {
        const limit = Math.min(500, Math.max(1, Number.parseInt(limitParam, 10) || 30));
        const cursorParam = url.searchParams.get('cursor');
        let cursor: PageCursor | null = null;
        if (cursorParam !== null && cursorParam !== '') {
          cursor = decodePageCursor(cursorParam);
          // A forged or garbage cursor is a client error, not a crash.
          if (!cursor) return badRequest(res, 'invalid session page cursor');
        }
        // FEAT-199 (r8) — the client's high-water mark (newest row it has seen),
        // echoed from the headCursor the first page returned. Same opaque shape as
        // a cursor; a forged one is a client error, not a crash.
        const sinceParam = url.searchParams.get('since');
        let since: PageCursor | null = null;
        if (sinceParam !== null && sinceParam !== '') {
          since = decodePageCursor(sinceParam);
          if (!since) return badRequest(res, 'invalid session page since mark');
        }
        const paged = sessionPageForProject(p, { limit, cursor, since });
        sessions = paged.sessions;
        newer = paged.newer;
        dirs = paged.dirs;
        page = { limit, total: paged.total, nonFoldedIds: paged.nonFoldedIds, hasMore: paged.hasMore, cursor: paged.nextCursor, headCursor: paged.headCursor };
      } else {
        ({ sessions, dirs } = sessionsForProject(p));
      }
      // One stat per file, reusing the same window as /api/sessions/live so a
      // badge rendered from either source cannot disagree. Orchard-owned
      // (codex) transcripts are part of the same window (FEAT-037 P2b).
      const liveNow = new Set(
        [...watcher.liveSessions(), ...watcher.orchardLiveSessions()].map((s) => `${s.dir}\0${s.sessionId}`),
      );
      // Session provenance (who STARTED each row) for the picker's fold. Loaded
      // ONCE per request (not a read per row — BUG-158 keeps listing cheap); a
      // row with no record falls back to the conservative declaration-line test,
      // then to 'user'. Presentation only: the row, its transcript and its URL
      // are unaffected — the client just folds 'agent' rows out of the default view.
      const provenance = loadProvenanceMap();
      const isClosed = sessionClosed.closedReader(); // FEAT-168 — one store read per list; the ONE closed read (r6: derived, never written on reopen)
      const shapeRow = (s: hist.SessionMeta): Record<string, unknown> => {
        /*
         * Custom title + pin come from the SAME read, so the sidebar can sort
         * pinned-first and badge "renamed" without a second request.
         *
         * `displayTitle` is overridden by the custom title when there is one:
         * session-history builds it from the model-generated `ai-title` only
         * (it predates renaming and is carried-over verified code, so it is not
         * modified here). `autoTitle` keeps the original summary alongside, so
         * the UI can show both and a rename never destroys what it replaced.
         */
        const tm = smut.readTitleMeta(s.filePath);
        noteSessionProject(s.sessionId, p.id); // BUG-255 r3 — placement for the declared account fact's `next`
        return {
          live: liveNow.has(`${s.encodedDir}\0${s.sessionId}`),
          sessionId: s.sessionId,
          encodedDir: s.encodedDir,
          // Who started this session: 'user' or 'agent'. Explicit record wins;
          // else the conservative pre-existing fallback; else 'user'. The picker
          // folds non-live 'agent' rows by default (still reachable via "N more"/URL).
          startedBy: resolveStartedBy({
            sessionId: s.sessionId,
            firstUserMessage: s.firstUserMessage,
            record: provenance.get(s.sessionId),
          }),
          // Whether this row folds out of the DEFAULT nav list (server-owned, so
          // the client never re-derives it — ARCH-010). True for Orchard dispatch
          // lanes AND external programmatic sessions Orchard never launched (an
          // `sdk-cli`/`sdk-ts` transcript with no provenance record); false for
          // interactive `cli`, legacy no-entrypoint rows, and dashboard sessions
          // the user launched through Orchard. Presentation only — the transcript
          // and its URL are untouched, so a folded row still opens on a deep link.
          foldByDefault: foldsFromDefaultList({
            sessionId: s.sessionId,
            entrypoint: (s as { entrypoint?: string | null }).entrypoint ?? null,
            firstUserMessage: s.firstUserMessage,
            record: provenance.get(s.sessionId),
          }),
          // FEAT-037 P2b: which engine recorded this session. 'anthropic' for
          // the Claude store; Orchard-owned rows carry their provider dir.
          provider: (s as { provider?: string }).provider ?? 'anthropic',
          // BUG-255 — the server-owned next-resume account binding (FEAT-160),
          // so the sidebar/opened session shows the account the next resume will
          // run under. Present only when a binding exists (null = default).
          ...boundAccountField(s.sessionId),
          displayTitle: tm.customTitle ?? s.displayTitle,
          customTitle: tm.customTitle,
          autoTitle: tm.autoTitle ?? s.title,
          titleSource: smut.titleSourceOf(tm),
          // true = only the file's head+tail were scanned, so `titleSource`
          // 'unknown' means "not found in the window", not "not present".
          titleMetaSampled: tm.sampled,
          pinned: tm.pinned,
          closed: isClosed(s.sessionId, s.filePath), // FEAT-168 — closed iff this file's latest input prompt is the one recorded at close (session-closed.ts)
          tag: tm.tag,
          messageCount: s.messageCount,
          statsExact: s.statsExact,
          lastActivityAt: s.lastActivityAt,
          // The recency signal the sidebar ORDERS by: the last HUMAN submit,
          // not transcript mtime (which moves on agent output too). Null for
          // rows where no human prompt was found — the client falls back to
          // lastActivityAt.
          lastUserMessageAt: s.lastUserMessageAt,
          startedAt: s.startedAt,
          gitBranch: s.gitBranch,
          os: s.os,
          models: s.models,
          fileBytes: s.fileBytes,
        };
      };
      sendJson(res, 200, {
        projectId: p.id,
        encodedDir: hist.encodeCwd(p.hostPath),
        dirs,
        ...(page ? { page } : {}), // FEAT-199 — present only on a paginated request
        // FEAT-199 (r8) — rows bumped above the client's high-water mark since it
        // began paging (an external append that fired no live tick). Present only
        // on a paginated request that carried `since`; the client merges these at
        // the top, deduped by sessionId, so an off-page bumped row is never lost.
        ...(page ? { newer: newer.map(shapeRow) } : {}),
        sessions: sessions.map(shapeRow),
      });
      return true;
    }
  }

  /* processes summary: what runs where, for the ambient indicators */
  if (rest[0] === 'processes' && rest[1] === 'summary' && rest.length === 2 && m === 'GET') {
    sendJsonConditional(req, res, { byProject: procs.summarize(reg.listProjects().map((p) => ({ id: p.id, hostPath: p.hostPath }))) }); // FEAT-202 — ETag/304
    return true;
  }

  /* 2026-10-13 — late answers to lane cards the BUG-239 deadline already refused, counted
   * from the lane-incident ledger so the 30-min default can be judged on data.
   *   GET /api/lane-incidents/late-answers[?days=30][&project=<id>]
   *   → { windowDays, projectId, deadlineMs, refused, lateAnswers, lateApproved, lateDenied,
   *       lateAnswered, latePassed, medianLateByMs, lateShare } */
  if (rest[0] === 'lane-incidents' && rest[1] === 'late-answers' && rest.length === 2 && m === 'GET') {
    const daysRaw = Number(url.searchParams.get('days') ?? 30);
    const days = Number.isInteger(daysRaw) && daysRaw >= 1 && daysRaw <= 366 ? daysRaw : null;
    if (days === null) { sendJson(res, 400, { error: 'days must be an integer from 1 to 366' }); return true; }
    const project = url.searchParams.get('project');
    const { windowMs: _w, ...counts } = lateAnswerCounts({ windowMs: days * 24 * 60 * 60_000, ...(project ? { projectId: project } : {}) });
    sendJson(res, 200, { windowDays: days, projectId: project ?? null, deadlineMs: approvalDeadlineConfig().deadlineMs, ...counts });
    return true;
  }

  /*
   * FEAT-196 — device pairings so the USER can grant agent git-write from a trusted REMOTE
   * device (their phone over `tailscale serve`). ENROLMENT is gated to a LOCALHOST user
   * (requireUserCaller WITHOUT allowPaired): the first pairing is created at the desktop and
   * a paired phone cannot mint more pairings (it grants git, nothing else). The raw token is
   * returned ONCE here and never stored (the store keeps only a sealed sha256). See
   * device-pairing.ts and caller-provenance.ts acceptPairedCaller.
   */
  if (rest[0] === 'pairings' && rest.length === 1 && m === 'GET') {
    const refusal = requireUserCaller(req, 'listing device pairings', { code: 'agent-not-user', agentError: 'device pairings are the user\'s own; only a localhost user may list them.' });
    if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
    sendJson(res, 200, { pairings: listPairings() });
    return true;
  }
  if (rest[0] === 'pairings' && rest.length === 1 && m === 'POST') {
    const refusal = requireUserCaller(req, 'pairing a device', { code: 'agent-not-user', agentError: 'pairing a device mints a credential that can grant agent git-write, so only a localhost user may do it (never an agent, never a paired phone).' });
    if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
    const body = (await readBody(req)) as Record<string, unknown>;
    const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim() : 'device';
    const result = enrollPairing(label);
    if ('error' in result) { sendJson(res, 409, { error: result.error, code: 'pairing-store-unreadable' }); return true; }
    console.warn(`[orchard] device pairing ENROLLED (${result.id}, "${result.label}") — a trusted remote device may now grant agent git-write (FEAT-196).`);
    sendJson(res, 200, { ok: true, id: result.id, label: result.label, token: result.token });
    return true;
  }
  if (rest[0] === 'pairings' && rest.length === 2 && m === 'DELETE') {
    const refusal = requireUserCaller(req, 'revoking a device pairing', { code: 'agent-not-user', agentError: 'revoking a device pairing is the user\'s act; only a localhost user may do it.' });
    if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
    const revoked = revokePairing(decodeURIComponent(rest[1]));
    sendJson(res, 200, { ok: true, revoked });
    return true;
  }

  /* slash commands: the last list any session's CLI reported (persisted) */
  if (rest[0] === 'slash-commands' && rest.length === 1 && m === 'GET') {
    sendJson(res, 200, { commands: knownSlashCommands() });
    return true;
  }
  /* FEAT-116: provider rate-limit window usage, for the dispatch-now-vs-park
   * decision. Serves the CACHED per-provider snapshots and never awaits the
   * network — `getUsageSnapshots` revalidates in the background, so this route
   * cannot block a UI control (each snapshot carries its own `asOf`). */
  if (rest[0] === 'usage' && rest.length === 1 && m === 'GET') {
    sendJson(res, 200, { providers: providerUsage.getUsageSnapshots(), at: Date.now() });
    return true;
  }
  /* models: the CLI's own names/descriptions — versions included.
   * FEAT-045: per-provider — `?provider=openai` serves the Codex catalog
   * (`model/list`, remembered from that engine's sessions); no query keeps the
   * pre-045 contract byte-identical (the Claude list). */
  if (rest[0] === 'models' && rest.length === 1 && m === 'GET') {
    const provider = url.searchParams.get('provider') ?? 'anthropic';
    if (provider !== 'anthropic' && provider !== 'openai') {
      sendJson(res, 400, { error: `unknown provider ${JSON.stringify(provider)} — one of: anthropic, openai` });
      return true;
    }
    sendJson(res, 200, { models: knownModels(provider) });
    return true;
  }

  /*
   * FEAT-037 P3: provider availability, polled by the settings drawer when it
   * opens. Anthropic is the engine this server is built on (always offered);
   * OpenAI reports the LIVE detectCodex() verdict — connected / installed but
   * not signed in (hint: `codex login`) / not installed (hint: install, see
   * docs/PROVIDERS.md) — so the picker can mark an unusable choice honestly
   * instead of letting the launch be the first place the user learns.
   */
  if (rest[0] === 'providers' && rest.length === 1 && m === 'GET') {
    sendJson(res, 200, {
      providers: {
        anthropic: { status: 'connected', label: 'Claude (Anthropic) — default engine' },
        openai: detectCodex(),
      },
    });
    return true;
  }

  /*
   * FEAT-118 — app-wide (global) defaults. The GET is what the settings surface
   * reads to show the current global default and to seed its picker; the PATCH
   * writes a partial change (a field absent is left as-is, an explicit null
   * clears it). The merge under each project happens in pickOverridable, not
   * here — this route only owns the global layer itself.
   */
  if (rest[0] === 'settings' && rest.length === 1 && m === 'GET') {
    sendJson(res, 200, { settings: readGlobalDefaults() });
    return true;
  }
  if (rest[0] === 'settings' && rest.length === 1 && m === 'PATCH') {
    const body = await readBody(req);
    const result = patchGlobalDefaults(body);
    if (!result.ok) {
      sendJson(res, 400, { error: result.error });
      return true;
    }
    // BUG-255 r4 — the machine default account feeds every inheriting session's launch account.
    if (body && typeof body === 'object' && 'claudeAccount' in (body as Record<string, unknown>)) republishAccountFactsFor(null);
    sendJson(res, 200, { settings: result.value });
    return true;
  }

  /*
   * FEAT-145 step 2 — the Claude account registry. The GET lists accounts with
   * the implicit default FIRST (synthesised, never a row on disk); the POST
   * takes a free-text `label`, mints an opaque id, materialises the overlay dir
   * (symlinks `projects`/`settings.json` into ~/.claude) and returns the new
   * row as `state:'pending'` (login is a later step); the DELETE removes a row
   * and moves its dir aside, refusing the default. `resolveAccountDir` is the
   * one id→dir authority (ARCH-010); this route never derives a dir itself.
   */
  if (rest[0] === 'claude-accounts' && rest.length === 1 && m === 'GET') {
    // BUG-254 — the list carries a LIVE health probe per account, not just the
    // stored login-time `state`, so an expired/revoked credential is reported
    // honestly instead of showing "signed in" forever. `?force=1` bypasses the
    // short probe cache (the drawer forces it when the Accounts pane opens).
    const force = url.searchParams.get('force') === '1';
    sendJson(res, 200, { accounts: await listAccountsWithHealth({ force }) });
    return true;
  }
  if (rest[0] === 'claude-accounts' && rest.length === 1 && m === 'POST') {
    const body = await readBody(req);
    const label = body && typeof body === 'object' ? (body as Record<string, unknown>).label : undefined;
    try {
      const row = createAccount(label);
      sendJson(res, 201, { account: row });
    } catch (err) {
      const status = err instanceof AccountError ? err.status : 500;
      sendJson(res, status, { error: (err as Error).message });
    }
    return true;
  }
  if (rest[0] === 'claude-accounts' && rest.length === 2 && m === 'DELETE') {
    try {
      const result = deleteAccount(rest[1]);
      sendJson(res, 200, result);
    } catch (err) {
      const status = err instanceof AccountError ? err.status : 500;
      sendJson(res, status, { error: (err as Error).message });
    }
    return true;
  }

  /* filesystem: directory listing for the add-project browser */
  if (rest[0] === 'fs' && rest[1] === 'dirs' && rest.length === 2 && m === 'GET') {
    let p = url.searchParams.get('path')?.trim() || os.homedir();
    if (p === '~' || p.startsWith('~/')) p = path.join(os.homedir(), p.slice(1));
    p = path.resolve(p);
    let st: fs.Stats;
    try {
      st = fs.statSync(p);
    } catch {
      return notFound(res, `fs/dirs: ${JSON.stringify(p)} does not exist`);
    }
    if (!st.isDirectory()) {
      sendJson(res, 400, { error: `fs/dirs: ${JSON.stringify(p)} is not a directory` });
      return true;
    }
    const registered = new Set(reg.listProjects().map((x) => x.hostPath));
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(p, { withFileTypes: true });
    } catch (err) {
      sendJson(res, 403, { error: `fs/dirs: cannot read ${JSON.stringify(p)}: ${(err as Error).message}` });
      return true;
    }
    const dirs = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 500)
      .map((e) => {
        const full = path.join(p, e.name);
        let hasGit = false;
        try { hasGit = fs.existsSync(path.join(full, '.git')); } catch { /* unreadable child */ }
        return { name: e.name, path: full, hasGit, alreadyRegistered: registered.has(full) };
      });
    const parent = path.dirname(p);
    sendJson(res, 200, { path: p, parent: parent !== p ? parent : null, dirs, alreadyRegistered: registered.has(p) });
    return true;
  }

  /* search */
  if (rest[0] === 'search' && rest.length === 1 && m === 'GET') {
    const q = (url.searchParams.get('q') ?? '').trim();
    if (q.length < 2) {
      sendJson(res, 400, { error: 'search: q must be at least 2 characters' });
      return true;
    }
    const projectId = url.searchParams.get('project');
    // FEAT-211 — the Discord-style `from:me` / `from:ai` author filter. The
    // client sends the already-resolved author ('me'|'ai'); anything else is no
    // filter (plain search, unchanged). `me` matches only human-typed user prose
    // in NON-lane sessions; see search.ts judgeLine.
    const authorRaw = url.searchParams.get('author');
    const authorParam: search.AuthorFilter | undefined =
      authorRaw === 'me' || authorRaw === 'ai' ? authorRaw : undefined;
    let projects = reg.listProjects();
    if (projectId) {
      const p = projects.find((x) => x.id === projectId);
      if (!p) return notFound(res, `search: no project ${JSON.stringify(projectId)}`);
      projects = [p];
    }
    const searchAbort = new AbortController();
    const abandonSearch = () => searchAbort.abort();
    req.once('aborted', abandonSearch);
    res.once('close', abandonSearch);
    /*
     * Debounced typing sends a request per pause and abandons the one before
     * it. The store walk below is SYNCHRONOUS and, on a large store, costs far
     * more than the rg scan itself — so a superseded request that pays for it
     * anyway blocks the loop and pushes the live query seconds into the future.
     * Yield to the poll phase first (a timer, not setImmediate — setImmediate
     * runs before the socket reads that carry the disconnect): an abandoned
     * request then learns it is abandoned and walks nothing. Measured on a
     * 993-session store, this took a slow typist's wait from 9.6s to 2.4s.
     */
    await new Promise<void>((r) => setTimeout(r, 0));
    if (searchAbort.signal.aborted || res.destroyed) {
      req.off('aborted', abandonSearch);
      res.off('close', abandonSearch);
      return true;
    }
    // Every store dir belonging to a registered project, deduped, with an
    // owner map so each hit can name the project it belongs to.
    const searchTargets: search.SearchTarget[] = [];
    const hitOwner = new Map<string, string>();
    const seenSearchFiles = new Set<string>();
    // FEAT-211 — a `from:me` filter must exclude AGENT-started sessions (their
    // "user" entries are agent briefings / orchestrator dispatches, not the
    // human). `laneSessionForAuthorFilter` decides this from DECLARED provenance
    // first — an 'agent' record or the legacy `Dispatch:` first-message line —
    // then a BOUNDED agent-briefing-opener fallback for record-less sibling-agent
    // sessions (`CANDIDATE FACTS …`, `YOUR PREVIOUS ANSWER WAS REJECTED …`, the
    // agent codex review lanes `You are a maintainer of this product …`, …).
    // The codex `originator` is NOT consulted (FEAT-211 r11, IV 64b6dcc3): Orchard
    // launches the user's OWN dashboard codex sessions with originator `orchard` /
    // `claude-station`, the same values an agent codex lane carries, so folding on
    // it dropped a real 31-turn human session — a contract-(2) break.
    //
    // It is DELIBERATELY NARROWER than the nav list's fold (foldsFromDefaultList):
    // it does NOT fold on a bare programmatic `sdk-ts`/`sdk-cli` entrypoint, because
    // a record-less sdk session is just as often the user's OWN genuine Orchard
    // dashboard/container session (which DOES type "me" text — e.g. "green leather
    // bag 5 slots", "buddy u have no access to prod"; independent-verify 9c5f1e06,
    // 6/6 real) as an agent lane. Folding those would silently drop the human's
    // words — a contract-(2) break. Declared provenance + the briefing fallback
    // separate the two without that collateral.
    const provenance = authorParam ? loadProvenanceMap() : null;
    for (const p of projects) {
      const listed = sessionsForProject(p);
      for (const s of listed.sessions) {
        if (!s.filePath) continue;
        const resolved = path.resolve(s.filePath);
        if (!seenSearchFiles.has(resolved)) {
          seenSearchFiles.add(resolved);
          const laneSession = provenance
            ? laneSessionForAuthorFilter({
                sessionId: s.sessionId,
                firstUserMessage: s.firstUserMessage,
                record: provenance.get(s.sessionId),
              })
            : undefined;
          searchTargets.push({ path: resolved, encodedDir: s.encodedDir, sessionId: s.sessionId, format: (s as any).native ? 'codex-rollout' : 'claude', ...(laneSession !== undefined ? { laneSession } : {}) });
        }
        hitOwner.set(`${s.encodedDir}\0${s.sessionId}`, p.id);
      }
    }
    try {
      const r = await search.searchStore(q, searchTargets, { signal: searchAbort.signal, author: authorParam });
      if (searchAbort.signal.aborted || res.destroyed) return true;
      sendJson(res, 200, {
        ...r,
        hits: r.hits.map((h) => ({
          ...h,
          projectId: hitOwner.get(`${h.encodedDir}\0${h.sessionId}`) ?? null,
          os: /^[A-Za-z]--/.test(h.encodedDir) ? 'windows' : 'linux',
        })),
      });
    } catch (err) {
      // rg missing is an environment fact the UI must state, not an empty list.
      sendJson(res, 500, { error: `search failed: ${(err as Error).message}` });
    } finally {
      req.off('aborted', abandonSearch);
      res.off('close', abandonSearch);
    }
    return true;
  }
  if (rest[0] === 'search' && rest[1] === 'locate' && rest.length === 2 && m === 'GET') {
    const dir = url.searchParams.get('dir') ?? '';
    const sessionId = url.searchParams.get('sessionId') ?? '';
    // intParam THROWS on a non-numeric ?line (e.g. "abc") — must be inside this
    // try/catch, mirroring the transcript route below, so a malformed client
    // param yields a clean 400 rather than falling through to the top-level
    // handler's 500 (BUG-012).
    let line: number;
    try {
      line = intParam(url.searchParams.get('line'), 0, 1, Number.MAX_SAFE_INTEGER);
    } catch (err) {
      sendJson(res, 400, { error: (err as Error).message });
      return true;
    }
    if (!dir || !sessionId || !line) {
      sendJson(res, 400, { error: 'search/locate: dir, sessionId and line are required' });
      return true;
    }
    const file = hist.resolveSessionFile(dir, sessionId) ?? ot.resolveOrchardSessionFile(dir, sessionId)?.filePath ?? null;
    const native = file ? null : cn.findRolloutBySessionId(sessionId);
    if (!file && !native) return notFound(res, `search/locate: no session file for ${JSON.stringify(dir)}/${JSON.stringify(sessionId)}`);
    if (native && cn.readRolloutHead(native).cwd && hist.encodeCwd(cn.readRolloutHead(native).cwd as string) !== dir) {
      return notFound(res, `search/locate: no session file for ${JSON.stringify(dir)}/${JSON.stringify(sessionId)}`);
    }
    const loc = native ? await search.locateCodex(native, line) : await search.locate(file as string, line);
    if (!loc) {
      // The file shrank since the search ran — an honest 410, not a guess.
      sendJson(res, 410, { error: 'search/locate: the matched line no longer exists in this file' });
      return true;
    }
    sendJson(res, 200, loc);
    return true;
  }

  /* transcripts */
  /*
   * FEAT-132 — GET /api/session-config/<sessionId>
   *
   * The session-configuration record persisted at launch (session-config.ts):
   * which docs were injected, which were TRUNCATED (BUG-146) or missing, the
   * composition mode, model, tools and MCP set. Keyed by the engine's session id
   * (the same id the transcript route uses), so the transcript view reads it for
   * ANY session — live or long finished — not just one this server still holds
   * in memory (the live effective-config route below is memory-only). A 404 is a
   * KNOWN state: the session predates this feature, and the UI shows a
   * clearly-labelled partial card rather than one implying full knowledge.
   */
  if (rest[0] === 'session-config' && rest.length === 2 && m === 'GET') {
    const rec = readSessionConfig(rest[1]!);
    if (!rec) return notFound(res, `no configuration record for session ${JSON.stringify(rest[1])}`);
    sendJson(res, 200, rec);
    return true;
  }

  if (rest[0] === 'transcript' && rest.length === 3 && m === 'GET') {
    const [, encodedDir, sessionId] = rest as [string, string, string];
    try {
      // Claude store first, then the Orchard-owned transcript store (FEAT-037
      // P2b — engines with persistedTranscript:false). Same entry shapes, so
      // tail/forward/count below serve both identically.
      //
      // FEAT-199 (r7) — resolve the claude file THROUGH the one canonical-index
      // owner (ARCH-010), NOT by filename. A plain resolveSessionFile(<id>.jsonl)
      // re-derives the choice and loses: it serves a truncated <id>.jsonl stub
      // over the canonical renamed copy the list shows, and serves <Y>.jsonl
      // (which can hold a DIFFERENT session) when a stem collides with another
      // file's in-file id. Both are the twin-shadowing the list/page/deep-link
      // resolver already route through this index to avoid — a file whose stem ≠
      // its in-file id (openai run 01a17fbc) is just the simplest case. Keyed by
      // the IN-FILE id with the same twin tie-break, so the read can never
      // disagree with the row the user clicked (IV run 5824d6f4).
      const claudeFile = hist.resolveCanonicalSessionFile(encodedDir, sessionId);
      /*
       * FEAT-144 — opportunistically mirror the live Claude store into Orchard's
       * durable copy on read, so a session viewed after a server restart (whose
       * final turn the turn-end hook missed) or one predating this feature is
       * captured before the CLI prunes it. Idempotent + stat-gated inside
       * mirrorClaudeStore, and only while the authoritative CLI file still exists;
       * a read must never fail because the mirror did.
       */
      if (claudeFile) {
        try { ot.mirrorClaudeStore(encodedDir, sessionId); } catch { /* mirror is best-effort */ }
      }
      let file = claudeFile ?? ot.resolveOrchardSessionFile(encodedDir, sessionId)?.filePath;
      /*
       * FEAT-078 — a NATIVE codex session has no file in either store until it
       * is opened. Backfill it into the Orchard transcript store now (bounded to
       * this encodedDir so a mismatched id cannot write elsewhere); every read
       * below then serves it identically to an Orchard-run codex session.
       */
      if (!file) {
        const imported = cn.importNativeCodexSession(sessionId, { expectedEncodedDir: encodedDir });
        if (imported) file = imported.filePath;
      }
      if (!file) return notFound(res, `session-history: no session file for ${JSON.stringify(encodedDir)}/${JSON.stringify(sessionId)}`);
      const includeToolResults = url.searchParams.get('tools') === '1';
      const tailParam = url.searchParams.get('tail');

      /*
       * ?tail=N — the last N messages, by scanning BACKWARD from EOF.
       *
       * This is the fix for the 286 MB session whose newest month of history was
       * unreachable at any ?offset: readSession scans forward from byte 0 and
       * gives up at 128 MiB. A backward scan is O(N) in messages and never
       * touches the bytes it does not need.
       */
      if (tailParam !== null) {
        const n = intParam(tailParam, 100, 1, 2000);
        const t0 = Date.now();
        // CANONICAL SPACE = renderable-filtered (requireRenderable defaults true),
        // shared by tail, forward and count so an index means the same message
        // in all three. Historical note: this briefly used requireRenderable:false
        // to match readSession's 916-entry space — which made the main route
        // disagree with the subagent route about what "a message" is and listed
        // empty bubbles. Renderable is what the client actually shows.
        /*
         * ?before=K — page BACKWARD: the N messages ending just before absolute
         * index K. This is scroll-up on files ?offset cannot reach: skip the
         * (total-K) newest messages, then collect N, all in one backward scan.
         * Absent, ?tail is the plain newest-N.
         */
        /*
         * Two ways to page up, both in canonical space:
         *  - ?beforeBytes=C&before=K  — EFFICIENT: resume the backward scan at
         *    the byte cursor `cursorBytes` a previous page returned, O(page size)
         *    at any depth. `before` (K) is that page's `offset`, so the new block
         *    indexes as [K - len, K).
         *  - ?before=K alone          — skip (total-K) from EOF; correct but
         *    re-reads from the end, so bytes grow with depth. Use it only for the
         *    first jump when no cursor is held.
         */
        const beforeParam = url.searchParams.get('before');
        const beforeBytesParam = url.searchParams.get('beforeBytes');
        // BUG-190: clamp to the real end. The block is labelled [before - len, before), so an
        // unclamped `before` past the end relabelled the newest messages with indices that do
        // not exist (before=123 on a 3-message file answered 120..122). Only when the count is
        // exact — a lower-bound total on a huge file cannot say where the end is.
        // Reading view: ALWAYS full message text (BUG-234 r7). This route does not
        // accept a caller-supplied `maxTextChars`, so it can never return a
        // `truncated:true` block — the whole class of mid-fence cuts that rendered
        // table source as raw <pre> is removed by construction. A cap lives only on
        // non-reading callers (transcript.ts emptiness check), never here.
        // BUG-245 r3 (F2): count and tail read ONE prefix — the tail is clamped to
        // the count's snapshot, so `base = before - len` cannot label a message the
        // count never saw (an append between the two used to shift every index).
        const { counted, tail: r, extra: before, raced } = tx.countThenTail(file, { includeToolResults }, (c) => {
          const b = beforeParam !== null ? intParam(beforeParam, c.total, 0, c.isLowerBound ? Number.MAX_SAFE_INTEGER : c.total) : c.total;
          return {
            extra: b,
            tail: beforeBytesParam !== null
              ? { limit: n, startByte: intParam(beforeBytesParam, c.snapshot.fileBytes, 0, Number.MAX_SAFE_INTEGER), includeToolResults }
              : { limit: n, skip: Math.max(0, c.total - b), includeToolResults },
          };
        });
        // The collected block sits at [before - len, before) in canonical space —
        // EXCEPT past the 512 MiB ceiling, where the count is a floor and the newest
        // messages cannot be numbered; labelBackwardPage marks those unnumbered
        // rather than fabricating a colliding index (BUG-245 r3 Gap 2).
        const base = tx.labelBackwardPage(r.messages, before, counted.isLowerBound);
        sendJson(res, 200, {
          sessionId, encodedDir, filePath: file,
          // FEAT-197 r4 — each user message carries its sender; the client paints it, never asks.
          messages: attachSenderTags(sessionId, r.messages),
          mode: 'tail',
          // BUG-196 — the engine this session's next turn WILL resume on, from the
          // single owner of that fact (resumeProviderOf, the exact resolver
          // agent-bridge P2b applies). The UI reads this so its per-session
          // provider indicator shows the real engine and the selector can refuse a
          // switch the resume would silently ignore — never re-deriving it from the
          // project setting or a stale per-session override (ARCH-010).
          lockedProvider: ot.resumeProviderOf([encodedDir], sessionId),
          // BUG-255 — the server-owned next-resume account binding for this
          // session (FEAT-160), declared on the same channel as the locked
          // provider so a resumable (not-live) session's indicator shows the
          // account its next resume WILL run under, never the client override.
          // Present only when a binding exists; `null` is a real default binding,
          // distinct from an absent key ("never switched — no binding").
          ...boundAccountField(sessionId),
          // BUG-255 r2 — the versioned declared account fact (the client renders only this).
          ...(validSessionId(sessionId) ? { accountFact: accountFactOf(sessionId, encodedDir) } : {}),
          offset: base,
          before,
          cursorBytes: r.blockStartByte, // feed back as ?beforeBytes for the next page
          total: counted.total,
          totalIsLowerBound: counted.isLowerBound,
          hasMore: base > 0, // older history still exists before this block
          scannedMessages: counted.total,
          bytesRead: r.bytesRead,
          fileBytes: r.fileBytes,
          budgetExhausted: r.budgetExhausted,
          malformedLines: r.malformedLines,
          // Failed quality gates (hook_non_blocking_error) rolled up over the
          // WHOLE session by the same count scan — a gate that never ran is
          // otherwise invisible on every turn (BUG-177).
          hookErrors: counted.hookErrors,
          warnings: [
            ...(r.budgetExhausted ? [`tail scan stopped at its byte ceiling before collecting ${n} messages`] : []),
            ...(raced ? ['transcript was replaced or truncated during this read; indices may be stale — reopen'] : []),
          ],
          tookMs: Date.now() - t0,
        });
        return true;
      }

      /*
       * Forward page in the SAME canonical (renderable) space as ?tail — via our
       * own reader, not readSession, which counted a different population. Parsed
       * with intParam (NaN used to slip past the clamp and dump the whole file).
       */
      const offset = intParam(url.searchParams.get('offset'), 0, 0, Number.MAX_SAFE_INTEGER);
      const limit = intParam(url.searchParams.get('limit'), 300, 1, 1000);
      // Reading view: ALWAYS full text (BUG-234 r7). No caller-supplied cap, so a
      // forward page can never return a truncated block.
      const t = tx.readForward(file, { offset, limit, includeToolResults });
      const counted = tx.countMessages(file, { includeToolResults });
      // The forward budget caps how far into a huge file paging can reach; the
      // count does a full pass, so total is exact and larger. Say exactly how
      // many newest messages are ONLY reachable via ?tail — never imply the page
      // reached the end when it hit the budget.
      const reachable = t.budgetExhausted ? t.scannedMessages : counted.total;
      sendJson(res, 200, {
        sessionId, encodedDir, filePath: file,
        messages: attachSenderTags(sessionId, t.messages), // FEAT-197 r4
        mode: 'page',
        // BUG-196 — see the tail branch: the transcript-owned resume engine, so
        // every page of a session carries the same locked-provider fact.
        lockedProvider: ot.resumeProviderOf([encodedDir], sessionId),
        // BUG-255 — the next-resume account binding (see the tail branch).
        ...boundAccountField(sessionId),
        // BUG-255 r2 — the versioned declared account fact (the client renders only this).
        ...(validSessionId(sessionId) ? { accountFact: accountFactOf(sessionId, encodedDir) } : {}),
        offset: t.offset,
        total: counted.total,
        totalIsLowerBound: counted.isLowerBound,
        scannedMessages: t.scannedMessages,
        hasMore: t.offset + t.messages.length < reachable,
        budgetExhausted: t.budgetExhausted,
        bytesRead: t.bytesRead,
        fileBytes: t.fileBytes,
        malformedLines: t.malformedLines,
        warnings: t.budgetExhausted ? [`forward scan stopped at its 128 MiB budget; the newest ${Math.max(0, counted.total - reachable)} messages are reachable only via ?tail`] : [],
        forwardReachableMessages: reachable,
        unreachableForward: t.budgetExhausted ? Math.max(0, counted.total - reachable) : 0,
        // Session-wide failed-gate roll-up (BUG-177), same as the tail branch.
        hookErrors: counted.hookErrors,
      });
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.startsWith('expected an integer')) {
        sendJson(res, 400, { error: msg });
        return true;
      }
      return notFound(res, msg);
    }
    return true;
  }

  /*
   * Live session introspection. `stationSessionId` comes back on the `start` ack.
   * This is the same object the `effective-config` event carries — served over
   * HTTP too so the drawer can re-read it without replaying the event stream.
   */
  /*
   * GET /api/sessions/live[?windowMs=]
   *
   * Sessions being written RIGHT NOW, anywhere in the store. Cheap enough to
   * poll (one readdir per store dir + one stat per .jsonl) and it is the same
   * signal the `live` field on the project-sessions response uses, so a badge
   * from either source agrees.
   */
  /*
   * BUG-217 round 5 — THE SESSION OUTBOX (src/server/outbox.ts). A queued
   * message is a row the server mints and persists; a tab only renders it and
   * asks for edit / discard / send by the server's id.
   *
   *   GET  /api/outbox?session=<id>                        → { sessionId, rows, hold, damaged }
   *   POST /api/outbox { session, dir, project, nonce, text, origin?, initial?, reason?, overrides?, templateIds?, legacyId? }
   *   POST /api/outbox/edit    { session, id, text }
   *   POST /api/outbox/discard { session, id }
   *   POST /api/outbox/send    { session, id, interrupt?, now? }
   *   POST /api/outbox/dismiss-damage { session }
   *   GET  /api/outbox/starts?project=<id>                  → BUG-253: first messages that did not start a session
   *        (edit / discard / send take their `box` as `session`)
   *
   * A create names a session that must EXIST (a live bridge, or a transcript
   * under the project's dirs), so a client cannot mint journals for made-up ids.
   */
  // FEAT-177 — attachment blob store. POST uploads bytes (returns a validated AttachmentRef);
  // GET serves the bytes back for thumbnails, scoped to a registered project + a stored blob.
  if (rest[0] === 'uploads') {
    if (m === 'POST' && rest.length === 1) {
      const origin = req.headers.origin as string | undefined;
      if (origin !== undefined && !originAllowed(origin)) { sendJson(res, 403, { error: `forbidden: Origin "${origin}" not allowed` }); return true; }
      const projectId = url.searchParams.get('projectId') ?? '';
      if (!validProjectId(projectId) || !reg.getProject(projectId)) { sendJson(res, 404, { error: 'unknown project' }); return true; }
      let bytes: Buffer;
      try { bytes = await readRawBody(req, MAX_ATTACHMENT_BYTES + 4096); }
      catch (err) { if (err instanceof HttpError) { sendJson(res, err.status, { error: err.message }); return true; } throw err; }
      const nameHdr = req.headers['x-upload-name'];
      let name = 'attachment';
      try { name = decodeURIComponent(Array.isArray(nameHdr) ? nameHdr[0] : (nameHdr ?? '')) || 'attachment'; } catch { /* keep default */ }
      try {
        const ref = storeUpload(projectId, bytes, { name });
        sendJson(res, 201, ref);
      } catch (err) {
        if (err instanceof AttachmentError) { sendJson(res, err.status, { error: err.message }); return true; }
        throw err;
      }
      return true;
    }
    if (m === 'GET' && rest.length === 3) {
      const projectId = rest[1];
      const uploadId = rest[2];
      if (!validProjectId(projectId) || !reg.getProject(projectId)) return notFound(res, 'uploads: unknown project');
      let blob;
      try { blob = loadBlob(projectId, uploadId); }
      catch (err) { if (err instanceof AttachmentError) { sendJson(res, err.status, { error: err.message }); return true; } throw err; }
      res.writeHead(200, {
        'Content-Type': blob.mediaType,
        'Content-Length': blob.bytes.length,
        // Harden content serving (review #8): never sniff, never inline-execute, cache immutably (content-addressed).
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': blob.kind === 'image' ? 'inline' : 'attachment',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, max-age=31536000, immutable',
      });
      res.end(blob.bytes);
      return true;
    }
    return notFound(res, 'uploads: unknown route');
  }

  if (rest[0] === 'outbox') {
    const outboxFail = (err: unknown): boolean => {
      if (err instanceof OutboxError) { sendJson(res, err.status, { error: err.message, ...err.extra }); return true; }
      sendJson(res, 500, { error: (err as Error).message });
      return true;
    };
    if (rest.length === 1 && m === 'GET') {
      const sid = url.searchParams.get('session') ?? '';
      if (!validSessionId(sid)) { sendJson(res, 400, { error: 'a valid session id is required' }); return true; }
      if (!outboxExists(sid)) { sendJson(res, 200, { sessionId: sid, rows: [], hold: null, damaged: null }); return true; }
      try { sendJson(res, 200, outboxView(sid)); } catch (err) { return outboxFail(err); }
      return true;
    }
    // BUG-253: a project's first messages that did not start a session (and the ones that just did).
    if (rest.length === 2 && rest[1] === 'starts' && m === 'GET') {
      const pid = url.searchParams.get('project') ?? '';
      if (!pid || !reg.getProject(pid)) return notFound(res, `outbox: no project ${pid}`);
      sendJson(res, 200, startsView(pid));
      return true;
    }
    if (m !== 'POST' || rest.length > 2) return notFound(res, 'outbox: unknown route');
    // Same mutation guard as the provisioning route: no foreign Origin, JSON only.
    const origin = req.headers.origin as string | undefined;
    if (origin !== undefined && !originAllowed(origin)) { sendJson(res, 403, { error: `forbidden: Origin "${origin}" not allowed` }); return true; }
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) { sendJson(res, 415, { error: 'application/json required' }); return true; }
    let body: Record<string, unknown>;
    try { body = ((await readBody(req, 512 * 1024)) ?? {}) as Record<string, unknown>; } catch (err) { sendJson(res, 400, { error: `invalid JSON body: ${(err as Error).message}` }); return true; }
    const sid = typeof body.session === 'string' ? body.session : '';
    if (!validSessionId(sid)) { sendJson(res, 400, { error: 'a valid session id is required' }); return true; }
    try {
      if (rest.length === 1) {
        const projectId = typeof body.project === 'string' ? body.project : '';
        const project = reg.getProject(projectId);
        if (!project) return notFound(res, `outbox: no project ${projectId}`);
        const dir = typeof body.dir === 'string' && body.dir ? body.dir : null;
        const dirs = [...new Set([...(dir ? [dir] : []), ...resumeDirCandidates(project, dir ?? undefined)])];
        const exists = liveSessions().some((x) => x.sdkSessionId === sid)
          || dirs.some((d) => !!(hist.resolveSessionFile(d, sid) ?? ot.resolveOrchardSessionFile(d, sid)));
        if (!exists) return notFound(res, `outbox: no session ${sid}`);
        // The tab's session settings, used only if the SERVER must resume the session to deliver. Validated
        // now, by the same validator a start uses; a resume's engine is the transcript's, so provider is dropped (BUG-196).
        let overrides: Record<string, unknown> | null = null;
        if (body.overrides && typeof body.overrides === 'object' && !Array.isArray(body.overrides)) {
          const { provider: _dropped, ...rest2 } = body.overrides as Record<string, unknown>;
          // BUG-255 r4 — an EXISTING session's account is never a request: its binding or its
          // project's account decides (effectiveLaunchAccount, at the spawn). The pick is taken
          // off unread — never validated (a stale/deleted id cannot 400 the enqueue), never stored.
          const stripped = takeAccountPick(rest2, { newSession: false }).rest as Record<string, unknown> | undefined;
          if (stripped && Object.keys(stripped).length) {
            try { validateSessionOverrides(stripped, { isolation: project.isolation }); } catch (err) { sendJson(res, 400, { error: `overrides rejected: ${(err as Error).message}` }); return true; }
            overrides = stripped;
          }
        }
        const templateIds = Array.isArray(body.templateIds) ? body.templateIds.filter((x): x is string => typeof x === 'string').slice(0, 64) : null;
        let initial = body.initial === 'uncertain' || body.initial === 'failed' ? body.initial : 'queued';
        let reason = typeof body.reason === 'string' ? body.reason : null;
        /*
         * A row an OLDER client kept in the browser. The round-4 ledger's record is
         * read (read-only, once) so a row it knew was delivered or withdrawn is not
         * brought back; anything else arrives `uncertain` — it may have gone.
         */
        if (typeof body.legacyId === 'string') {
          let was: unknown = null;
          try {
            const f = path.join(dataDir(), 'queue-ledger', `s_${sid}.json`);
            was = (JSON.parse(fs.readFileSync(f, 'utf8'))?.entries ?? {})[body.legacyId]?.s ?? null;
          } catch { /* no ledger record */ }
          if (was === 'delivered' || was === 'discarded') { sendJson(res, 200, { skipped: was, view: outboxExists(sid) ? outboxView(sid) : null }); return true; }
          initial = 'uncertain';
          reason = 'kept from before an Orchard update, which cannot tell whether it was already sent — check the conversation, then Send anyway or Discard';
        }
        const resume: ResumeSettings = { projectId: project.id, encodedDir: dir, overrides, templateIds };
        // FEAT-177: resolve attachment references against THIS project's blob store (server owns
        // media type / size / path — the client ref is display-only). A missing blob throws loudly.
        let attachments: AttachmentRef[];
        try { attachments = resolveRefs(project.id, body.attachments); }
        catch (err) { if (err instanceof AttachmentError) { sendJson(res, err.status, { error: err.message }); return true; } throw err; }
        const r = createOutboxRow(sid, {
          nonce: String(body.nonce ?? ''), text: String(body.text ?? ''),
          attachments,
          origin: body.origin === 'direct' ? 'direct' : 'queued',
          initial: initial as 'queued' | 'uncertain' | 'failed', reason, resume,
          discard: body.discard === true,
          // BUG-302 — the identity of the send this row stands in for (validated by createOutboxRow).
          ...(typeof body.uuid === 'string' ? { uuid: body.uuid } : {}),
          // FEAT-197 round 2 — display only, and derived from THIS request (its secret
          // browser key header + its own User-Agent), never from a body field.
          from: senderOf(String(req.headers['x-orchard-sender-key'] ?? '') || null, req.headers['user-agent'], newConnId()),
        });
        sendJson(res, r.created ? 201 : 200, r);
        return true;
      }
      if (!outboxExists(sid)) return notFound(res, `outbox: session ${sid} has no queued messages`);
      const id = typeof body.id === 'string' ? body.id : '';
      // FEAT-197 round 2 — the edited text is the EDITOR's: re-stamped from THIS request's identity.
      if (rest[1] === 'edit') { sendJson(res, 200, editOutboxRow(sid, id, body.text, senderOf(String(req.headers['x-orchard-sender-key'] ?? '') || null, req.headers['user-agent'], newConnId()))); return true; }
      if (rest[1] === 'discard') { sendJson(res, 200, discardOutboxRow(sid, id)); return true; }
      if (rest[1] === 'send') { sendJson(res, 200, sendOutboxRow(sid, id, { interrupt: body.interrupt === true, now: body.now === true })); return true; }
      if (rest[1] === 'dismiss-damage') { sendJson(res, 200, dismissOutboxDamage(sid)); return true; }
      return notFound(res, 'outbox: unknown route');
    } catch (err) {
      return outboxFail(err);
    }
  }

  if (rest[0] === 'sessions' && rest[1] === 'live' && m === 'GET') {
    const windowMs = intParam(url.searchParams.get('windowMs'), watcher.LIVE_WINDOW_MS, 1000, 10 * 60 * 1000);
    const t0 = Date.now();
    // Claude store + Orchard-owned (codex) transcripts — one liveness signal.
    const live = [...watcher.liveSessions(windowMs), ...watcher.orchardLiveSessions(windowMs)];
    // Per driven session: is it busy (a turn in flight) and detached (its tab
    // went away)? A reloaded tab needs this to reflect the REAL state instead
    // of presenting a still-running session as finished history.
    const bridges = new Map(liveSessions().map((s) => [s.sdkSessionId, s]).filter(([k]) => !!k) as [string, AgentSession][]);
    /*
     * ARCH-001 — TWO corrections, both the same mistake in different
     * directions:
     *
     *  1. `busy` used to be the bridge's RAW in-memory flag, so a zombie
     *     bridge kept this route reporting a running turn for as long as it
     *     took the reaper's next sweep to notice. It is now the authority's
     *     verdict, and the verdict rides along so nobody has to infer it.
     *  2. the list used to be the mtime window ALONE, so a session that was
     *     genuinely running but quiet on disk (thinking, or inside a long tool
     *     call — BUG-033's 10-minute case) was simply ABSENT from the "what is
     *     live" route. Absence read as "not running". Every bridge the
     *     authority still vouches for is unioned in, with its real file facts
     *     where they exist. This is the server-side half of BUG-034; the
     *     client's own union (app.js `liveRecordFor`) becomes redundant rather
     *     than load-bearing.
     */
    /*
     * BUG-072 — the same union, one rung out: a restart survivor this server
     * does NOT drive can still be running turns (FEAT-065 delivers into it), so
     * a row whose only claim was `busy:false, liveness:null` told a tab that
     * nothing was happening while the model was mid-answer. Survivors are
     * consulted here exactly as bridges are: the authority's verdict, and the
     * broker's own turn declaration (plus this server's delivery relay) as
     * `busy`. `drivenByDashboard` stays FALSE — the honest statement is "alive
     * and running, but this server holds no bridge for it".
     */
    const survivorRows = scanSurvivingHosts().map((h) => {
      const sdkId = h.sdkSessionId ?? h.resumeHint ?? null;
      return { h, sdkId, v: livenessOfSurvivor(h), work: survivorWork(h, deliveryEvidenceFor(sdkId)) };
    }).filter((r) => r.sdkId && r.v.live);
    const survivorBySdk = new Map(survivorRows.map((r) => [r.sdkId as string, r]));
    const rows = live.map((s) => {
      const b = bridges.get(s.sessionId);
      const v = b?.livenessVerdict() ?? null;
      const sv = b ? null : survivorBySdk.get(s.sessionId) ?? null;
      if (sv) {
        return {
          ...s,
          drivenByDashboard: false,
          survivingUnadopted: true,
          busy: sv.work.turnRunning === true,
          detached: false,
          turnStartedAt: sv.work.turnSince,
          liveness: livenessWire(sv.v),
          // BUG-313 — a survivor this server does not drive has no bridge to ask;
          // the stored record is the true permissionMode/model/effort for its row.
          ...storedSessionFacts(s.sessionId),
        };
      }
      // BUG-033 `turnStartedAt`: the honest age of the in-flight turn, so a
      // tab reopening a live session shows the turn's real duration instead of
      // starting a fresh stopwatch (null = no turn / not knowable → the client
      // must render an unknown, not a timer).
      return {
        ...s,
        drivenByDashboard: !!b,
        busy: !!b?.busy && !!v?.live,
        detached: b?.detached ?? false,
        turnStartedAt: b?.turnStartedAt ?? null,
        liveness: v ? livenessWire(v) : null,
        // BUG-313 — a bridge is the freshest owner; a row without one reads the
        // server-owned record so a detached/parked session still shows true state.
        ...(b ? livePermissionFacts(b, s.sessionId) : storedSessionFacts(s.sessionId)),
      };
    });
    const seen = new Set(rows.map((r) => r.sessionId));
    /*
     * BUG-072 — and the survivor half of the SAME correction the bridge union
     * below makes: a session running a delivered turn can be silent on disk for
     * minutes (thinking, long tool call), so the mtime scan misses it and its
     * absence reads as "not running". Union in every survivor the authority
     * vouches for, with its real file facts where the transcript can be found.
     */
    for (const r of survivorRows) {
      const sdkId = r.sdkId as string;
      if (seen.has(sdkId) || bridges.has(sdkId)) continue;
      seen.add(sdkId);
      /*
       * No store-wide search for this row's file facts: the broker records no
       * cwd, so finding the transcript would mean scanning every project dir —
       * on EVERY poll of a route every open tab polls (measured: it pushed
       * verify:resume-refusal's 37 planted survivors past its 3s refusal
       * window). A row that reached this union is by definition one the mtime
       * scan did NOT find, so its file facts are stale anyway; `dir:''` +
       * `ageMs:0` say "not knowable from here", and the broker's own heartbeat
       * time is the honest recency signal. Rows the mtime scan DID find keep
       * their real facts in the branch above.
       */
      rows.push({
        sessionId: sdkId,
        dir: '',
        lastWriteAt: r.h.updatedAt ?? new Date().toISOString(),
        ageMs: 0,
        fileBytes: 0,
        drivenByDashboard: false,
        survivingUnadopted: true,
        busy: r.work.turnRunning === true,
        detached: false,
        turnStartedAt: r.work.turnSince,
        liveness: livenessWire(r.v),
        ...storedSessionFacts(sdkId), // BUG-313 — no bridge here; the record is the owner
      });
    }
    for (const [sdkId, b] of bridges) {
      if (seen.has(sdkId)) continue;
      const v = b.livenessVerdict();
      if (!v.live) continue; // a bridge the authority no longer vouches for is not "live"
      const f = watcher.sessionFileFacts(b.storeEncodedDir, sdkId);
      rows.push({
        sessionId: sdkId,
        dir: f?.dir ?? '',
        lastWriteAt: f?.lastWriteAt ?? new Date(b.turnStartedAt ?? Date.now()).toISOString(),
        ageMs: f?.ageMs ?? 0,
        fileBytes: f?.fileBytes ?? 0,
        drivenByDashboard: true,
        busy: b.busy && v.live,
        detached: b.detached,
        turnStartedAt: b.turnStartedAt ?? null,
        liveness: livenessWire(v),
        ...livePermissionFacts(b, sdkId),
      });
    }
    sendJson(res, 200, { windowMs, tookMs: Date.now() - t0, sessions: rows });
    return true;
  }

  /*
   * FEAT-057 — GET /api/agent-outcomes[?projectId=&sessionId=&all=1]
   *            POST /api/agent-outcomes/dismiss  {ids:[…] | all:true}
   *
   * WHAT DIED AND WHY, readable with NO model in the loop and NO live session:
   * the records are on disk, written at the moment of death, so a fresh page
   * load surfaces them even though the orchestrator never ran a turn — which is
   * the entire point of this ticket (an account-wide usage limit stops the very
   * turn that would otherwise have had to notice).
   *
   * Dismissal is PERSISTED, not client-side: a banner the user cleared must not
   * come back on the next reload, and one they did not clear must.
   */
  /*
   * ARCH-017 step 2 — the `#railPending` surface.
   *
   *   GET  /api/lanes/pending[?projectId=]      what is waiting, drain-shaped
   *   POST /api/lanes/process  {ids:[…]|all}    collect — stamps the handoff,
   *                                             returns the bundle + a receipt
   *   POST /api/lanes/ack      {laneIds,receipt} the consumer's half
   *   POST /api/lanes/dismiss  {ids:[…]|all}    discard without collecting
   *
   * WHY A NEW RAIL SECTION AND NOT AN EXISTING SURFACE. The Needs-You rail is
   * hardwired to board tickets — a held lane result is not a ticket and cannot
   * be rendered there without lying about what it is. Agent cards are
   * ephemeral: they vanish with the session, and the entire point here is a
   * durable actionable item that survives a restart and a fresh page load with
   * no model in the loop. Modelled on FEAT-057's outcomes rail because that is
   * the one surface already built for exactly that property.
   *
   * 503, NOT 500, when the ledger is unreadable: a corrupt ledger is refused
   * whole (round 7's deliberate choice — a partial read would let the next
   * write delete the records it could not parse), and the rail must say so in
   * the store's own words rather than render an empty list that reads as
   * "nothing is waiting for you".
   */
  if (rest[0] === 'lanes' && rest[1] === 'pending' && rest.length === 2 && m === 'GET') {
    try {
      const items = laneDrain.pending({ projectId: url.searchParams.get('projectId') });
      sendJsonConditional(req, res, { pending: items, capacity: lanes.capacity() }); // FEAT-202 — ETag/304
    } catch (err) {
      sendJson(res, 503, { error: (err as Error).message, pending: null });
    }
    return true;
  }
  if (rest[0] === 'lanes' && (rest[1] === 'process' || rest[1] === 'dismiss' || rest[1] === 'ack') && rest.length === 2 && m === 'POST') {
    let body: Record<string, unknown>;
    try {
      body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
    } catch (err) {
      sendJson(res, err instanceof HttpError ? err.status : 400, { error: (err as Error).message });
      return true;
    }
    const projectId = body.projectId == null ? null : String(body.projectId);
    try {
      if (rest[1] === 'ack') {
        const laneIds = Array.isArray(body.laneIds) ? body.laneIds.map(String) : [];
        // `{bytes, digest, nonce, channel}` — the drain enforces all four.
        const receipt = (body.receipt ?? {}) as { bytes: number; digest: string; nonce?: string; channel?: string };
        if (!laneIds.length) { sendJson(res, 400, { error: 'ack: pass {laneIds:[…], receipt:{bytes,digest}}' }); return true; }
        sendJson(res, 200, laneDrain.acknowledge(laneIds, receipt, 'user'));
        return true;
      }
      // `all:true` means every item the rail would currently SHOW — which for
      // `process` is deliberately only the READY ones. "Process all" must never
      // silently pull a result out of a group that is still filling; the early
      // pull is a per-item choice the user makes explicitly.
      const items = laneDrain.pending({ projectId });
      const ids = body.all === true
        ? items.filter((i) => rest[1] === 'dismiss' || i.ready).map((i) => i.id)
        : (Array.isArray(body.ids) ? body.ids.map(String) : []);
      if (!ids.length) { sendJson(res, 400, { error: `${rest[1]}: pass {ids:[…]} or {all:true} — nothing matched`, ids: [] }); return true; }
      if (rest[1] === 'dismiss') {
        const laneIds = items.filter((i) => ids.includes(i.id)).flatMap((i) => i.laneIds);
        sendJson(res, 200, { dismissed: lanes.dismiss(laneIds), laneIds });
        return true;
      }
      const bundle = laneDrain.process(ids, { projectId });
      /*
       * A DRAIN THAT HANDED OVER NOTHING IS NOT A SUCCESS.
       *
       * Reproduced by an independent verifier: a server that lost the writer
       * claim at boot (a restart overlap on the same data dir) answered HTTP
       * 200 with the full `bundle`, `lanes: []` and the real reason buried in
       * `skipped[]`. The client ignored `skipped`, removed the row
       * optimistically, and the row silently came back — the user was told
       * nothing at all, which is the worst available behaviour for a surface
       * whose entire job is "these results are waiting for you". 503 with the
       * store's OWN words, because the recovery path is in them.
       */
      if (bundle.skipped.length && !bundle.lanes.length) {
        /*
         * ONE REASON, NOT ONE PER LANE.
         *
         * Every lane in a refused drain fails for the SAME cause — the store
         * refused the whole write — so joining `skipped.map(s => s.why)`
         * emitted the identical ~545-character writer-claim message once per
         * lane. Measured by a verifier on the primary button: `process all`
         * over 18 lanes produced a **9,820-character, ~335-line** body of which
         * 17 of the 18 copies were pure repetition, and the rail could show
         * 2.4% of it. Two rounds of work making that row readable were wasted
         * on text that was 18 copies of one sentence. De-duplicating puts the
         * message back UNDER the row's height cap.
         *
         * `lanes` is still carried per-lane: which lanes were skipped is real
         * information. Only the REASON is collapsed, and only when identical.
         */
        const reasons = [...new Set(bundle.skipped.map((s) => s.why))];
        const lanesWord = bundle.skipped.length === 1 ? 'result' : 'results';
        sendJson(res, 503, {
          error: `nothing could be handed over (${bundle.skipped.length} ${lanesWord} still held): ${reasons.join('; ')}`,
          reasons,
          skipped: bundle.skipped,
        });
        return true;
      }
      sendJson(res, 200, bundle);
    } catch (err) {
      sendJson(res, 503, { error: (err as Error).message });
    }
    return true;
  }
  if (rest[0] === 'versions' && rest.length === 1 && m === 'GET') {
    // FEAT-202 (round 3) — the ONE aggregate "did anything change" signal. The
    // client polls this on a single 5s timer and fires round 1's conditionalGet
    // only for a store whose fingerprint moved. Each fingerprint is derived on
    // demand from a cheap stat scan (dir ino + entry mtimes/sizes/inos), cached
    // ~1s and shared across all tabs, so a recreated dir / atomic rename / edit
    // all move it by construction — no watcher state to go deaf (round-2
    // regression; anthropic 5b838160). `boot` prefixes the (reset-on-restart)
    // in-process bump counters that are folded into the fingerprints, so a
    // restart re-syncs every client (BUG-255 pattern).
    const projects = reg.listProjects();
    const boards = projects.map((p) => ({ id: p.id, dir: board.boardDir(p.hostPath) }));
    // pendingTimeEpoch: pending readiness also changes when a group-close deadline
    // or the starvation bound elapses with NO file write — fold it in so the client
    // refetches pending within one cycle of that (pure read, no sweep/write here).
    let pendingTimeEpoch = 0;
    try { pendingTimeEpoch = laneDrain.pendingTimeEpoch(); } catch { /* best-effort; file fp still carries writes */ }
    sendJsonConditional(req, res, { boot: accountFactBoot(), ...storeVersions.snapshot(dataDir(), boards, methodologyDir(), pendingTimeEpoch) });
    return true;
  }
  if (rest[0] === 'agent-outcomes' && rest.length === 1 && m === 'GET') {
    const list = outcomes.list({
      projectId: url.searchParams.get('projectId'),
      sessionIds: url.searchParams.getAll('sessionId'),
      includeDismissed: url.searchParams.get('all') === '1',
      limit: intParam(url.searchParams.get('limit'), 50, 1, 200),
    });
    sendJsonConditional(req, res, { outcomes: list, headline: outcomes.headline(list) }); // FEAT-202 — ETag/304
    return true;
  }
  if (rest[0] === 'agent-outcomes' && rest[1] === 'dismiss' && rest.length === 2 && m === 'POST') {
    let body: Record<string, unknown>;
    try {
      body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
    } catch (err) {
      sendJson(res, err instanceof HttpError ? err.status : 400, { error: (err as Error).message });
      return true;
    }
    const ids = body.all === true ? '*' as const : (Array.isArray(body.ids) ? body.ids.map(String) : []);
    if (ids !== '*' && !ids.length) {
      sendJson(res, 400, { error: 'dismiss: pass {ids:[…]} or {all:true}' });
      return true;
    }
    sendJson(res, 200, { dismissed: outcomes.dismiss(ids) });
    return true;
  }

  /*
   * ARCH-001 phase 2 / BUG-034 — GET /api/sessions/:sessionId/running
   *
   * THE POLLABLE HALF of the running-set snapshot: the same structure the
   * `running-snapshot` event pushes, fetched on demand. It exists because push
   * alone cannot be trusted to have arrived — a dropped frame, a tab that was
   * in the background, a socket that died mid-turn, or a server that restarted
   * under an open tab all produce a client whose picture the server denies.
   * This route is how that client is CORRECTED.
   *
   * `:sessionId` accepts a station id OR an SDK id (same dual lookup as the
   * subagents route). An id this server is not driving is NOT an error: it
   * answers with an EMPTY snapshot, which is the honest answer "nothing is
   * running here" and is exactly what empties a stale strip. The 404 case is
   * reserved for a malformed request, never for "no session" — a client that
   * cannot tell those apart is how phantom rows survive.
   */
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'running' && rest.length === 3 && m === 'GET') {
    const sid = rest[1];
    const s = getSession(sid) ?? liveSessions().find((x) => x.sdkSessionId === sid) ?? null;
    const ended = outcomes.list({ sessionIds: [sid, s?.id, s?.sdkSessionId], limit: 20 });
    /*
     * BUG-072 — the third answer this route needs. "No bridge" used to collapse
     * straight to the empty snapshot, which is why a session whose restart
     * survivor was running a FEAT-065-delivered turn rendered `rows:[]` for a
     * whole day: the server does not OWN the session, but it knows exactly what
     * is running in it (the broker's declarations + its own delivery relay).
     * Answering "nothing" there is the ARCH-001 violation, not the honest
     * default. A survivor the authority has proven dead is swept by the scan
     * and never reaches here, so this cannot resurrect a corpse.
     */
    const survivor = s && !s.closed ? null : survivingHostForSession(sid);
    sendJson(res, 200, {
      snapshot: s && !s.closed
        ? s.runningSnapshot()
        : survivor
          ? snapshotOfSurvivor(survivor, {
            ended,
            delivery: deliveryEvidenceFor(survivor.sdkSessionId ?? survivor.resumeHint ?? sid),
          })
          : emptySnapshot(
            { stationSessionId: s?.id ?? null, sdkSessionId: s?.sdkSessionId ?? sid },
            'this server is not driving a live session for that id — nothing is running',
            ended,
          ),
    });
    return true;
  }

  /*
   * FEAT-154 (round 7) — STOP ONE running task, addressed by (session, task).
   *
   * Routed server-side to whichever bridge OWNS the session — the same dual
   * lookup (station id or SDK id) as the running-set GET above — whether or not
   * any socket is attached to it. Round 6 put this on the websocket, where it
   * could only reach the socket's own attached session: a stop from a tab that
   * VIEWS a session (the strip is filled by the HTTP poll) but does not drive it —
   * exactly the adopted-after-restart 7f7e39a1 case — was refused with "no
   * session on this socket" and never reached the engine.
   *
   * Answers are explicit, never a silent no-op: 200 {ok:true} once the engine
   * accepted `stop_task` (the row leaves when its terminal frame lands); 404
   * {reason:'no-bridge'} when this server drives no live session for that id
   * (the bridge is gone); 409 {reason:'not-running'} when the session does not
   * list that task; 501 when the engine cannot stop one task. Destructive, so the
   * Origin + JSON content-type guard applies (a foreign page cannot text/plain
   * POST a stop).
   */
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'running' && rest[3] && rest[4] === 'stop' && rest.length === 5 && m === 'POST') {
    const origin = req.headers.origin as string | undefined;
    if (origin !== undefined && !originAllowed(origin)) {
      sendJson(res, 403, { ok: false, error: `forbidden: Origin "${origin}" not allowed` });
      return true;
    }
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) {
      sendJson(res, 415, { ok: false, error: 'content-type must be application/json' });
      return true;
    }
    const sid = rest[1];
    const taskId = rest[3];
    const s = getSession(sid) ?? liveSessions().find((x) => x.sdkSessionId === sid) ?? null;
    if (!s || s.closed) {
      sendJson(res, 404, {
        ok: false, reason: 'no-bridge', sessionId: sid, taskId,
        error: 'this server is not driving that session any more, so there is nothing to stop the command through — it may already have ended; reload to refresh the list',
      });
      return true;
    }
    try {
      await s.stopTask(taskId);
    } catch (err) {
      const msg = (err as Error)?.message ?? String(err);
      const notRunning = /not running in this session/.test(msg);
      const cannot = /cannot stop a single task/.test(msg);
      sendJson(res, notRunning ? 409 : cannot ? 501 : 502, {
        ok: false, reason: notRunning ? 'not-running' : cannot ? 'unsupported' : 'engine-error', sessionId: sid, taskId, error: msg,
      });
      return true;
    }
    s.pushRunningSnapshot(true);
    sendJson(res, 200, { ok: true, sessionId: sid, taskId, stationSessionId: s.id, sdkSessionId: s.sdkSessionId });
    return true;
  }

  // BUG-255 r2 — READ the declared account fact (the client's re-read after a lost
  // ack, a reconnect, or an open). Same shape and ordering as the pushed frame.
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'account' && rest.length === 3 && m === 'GET') {
    if (!validSessionId(rest[1])) { sendJson(res, 400, { error: 'a valid session id is required' }); return true; }
    // BUG-255 r3 — the client names where it opened the session (its project + store dir), so the
    // server can place a session whose store dir is not its project's own (a container's /workspace
    // store) and declare `next`. A hint naming no registered project is ignored.
    const hintProject = url.searchParams.get('projectId');
    if (hintProject && reg.getProject(hintProject)) noteSessionProject(rest[1], hintProject);
    sendJson(res, 200, accountFactOf(rest[1], url.searchParams.get('dir')));
    return true;
  }

  // BUG-255 — switch the Claude account of a session that is NOT live on a socket
  // (a re-opened resumable session, which on the client has no ws to send over).
  // Delegates to the ONE offline-rebind operation; it rebinds a proven-stopped
  // session durably and refuses visibly for anything still running (the server's
  // lifetime authorities decide, never a client view predicate).
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'account' && rest.length === 3 && m === 'POST') {
    const origin = req.headers.origin as string | undefined;
    if (origin !== undefined && !originAllowed(origin)) { sendJson(res, 403, { ok: false, error: `forbidden: Origin "${origin}" not allowed` }); return true; }
    const sid = rest[1];
    let body: Record<string, unknown>;
    try { body = ((await readBody(req)) ?? {}) as Record<string, unknown>; }
    catch (err) { sendJson(res, err instanceof HttpError ? err.status : 400, { ok: false, error: (err as Error).message }); return true; }
    const account = body.account === null || typeof body.account === 'string' ? (body.account as string | null) : null;
    const r = offlineRebindAccount({
      sessionId: sid,
      encodedDir: typeof body.encodedDir === 'string' ? body.encodedDir : undefined,
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
      account,
      inherit: body.inherit === true,
      requestId: body.requestId,
    });
    if (r.ok) { sendJson(res, 200, { ok: true, account: r.account, sessionId: sid, rebound: true }); return true; }
    sendJson(res, r.retryable ? 409 : 400, { ok: false, error: r.error, retryable: r.retryable ?? false });
    return true;
  }

  /*
   * BUG-313 — the server-owned per-session settings record (permissionMode/model/
   * effort). GET is the LIVENESS-INDEPENDENT idle/detached read (finding 5): it
   * returns the sealed record for one id whether or not this server drives it, so a
   * second device reading a session idle beyond the live window still sees the true
   * chosen mode. An id with no record is NOT a 404 — it is `{record:null}` (today's
   * behaviour: the client falls back to the live bridge / project default). A live
   * bridge, when present, is the fresher owner and its facts are merged in.
   */
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'settings' && rest.length === 3 && m === 'GET') {
    const sid = rest[1];
    if (!validSessionId(sid)) { sendJson(res, 400, { error: 'a valid session id is required' }); return true; }
    const record = getSessionSettings(sid) ?? null;
    const b = bridgeForSession(sid);
    sendJson(res, 200, { sessionId: sid, record, live: b ? livePermissionFacts(b, sid) : null });
    return true;
  }

  /*
   * BUG-313 — THE one writer for per-session permissionMode/model/effort. Gated
   * exactly like the git-write grant (requireUserCaller{allowPaired:true}): a
   * localhost agent (same uid, loopback, no pairing token) is 'unknown' → 403, so
   * an agent can never arm its own bypassPermissions through this path; a paired
   * phone (root tailscale proxy + valid token) is allowed, the trust FEAT-196 grants.
   * Behaviour (finding 7): if THIS server drives the session, apply to the live CLI
   * FIRST, await its word, and persist (sealed, rev+1) ONLY on acceptance — a CLI
   * rejection persists NOTHING (no durable/live disagreement). With no live bridge,
   * persist directly (the chosen next-run posture). `expectedRev` is a compare-and-set
   * so two racing devices converge instead of clobbering.
   */
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'settings' && rest.length === 3 && m === 'POST') {
    const origin = req.headers.origin as string | undefined;
    if (origin !== undefined && !originAllowed(origin)) { sendJson(res, 403, { ok: false, error: `forbidden: Origin "${origin}" not allowed` }); return true; }
    const sid = rest[1];
    if (!validSessionId(sid)) { sendJson(res, 400, { ok: false, error: 'a valid session id is required' }); return true; }
    const refusal = requireUserCaller(req, `session settings for ${sid}`, {
      allowPaired: true,
      code: 'agent-not-user',
      agentError: 'changing a session\'s permission mode / model / effort is the USER\'s act — an agent arming its own bypassPermissions is exactly what this gate refuses. Only a localhost user or a paired device may write here.',
    });
    if (refusal) { sendJson(res, refusal.status, refusal.body); return true; }
    let body: Record<string, unknown>;
    try { body = ((await readBody(req)) ?? {}) as Record<string, unknown>; }
    catch (err) { sendJson(res, err instanceof HttpError ? err.status : 400, { ok: false, error: (err as Error).message }); return true; }
    // A PRESENT expectedRev must be a valid integer. A non-integer (e.g. the string
    // "0") must be REFUSED, never silently dropped to "no compare-and-set" — dropping it
    // would let a malformed write clobber unconditionally. (Found by independent-verify.)
    let expectedRev: number | undefined;
    if (body.expectedRev !== undefined && body.expectedRev !== null) {
      if (typeof body.expectedRev !== 'number' || !Number.isInteger(body.expectedRev)) {
        sendJson(res, 400, { ok: false, error: 'expectedRev must be an integer when present', code: 'invalid' }); return true;
      }
      expectedRev = body.expectedRev;
    }
    const { expectedRev: _drop, ...fields } = body;
    let patch: ReturnType<typeof validateSessionSettingsPatch>;
    try { patch = validateSessionSettingsPatch(fields); }
    catch (err) { sendJson(res, 400, { ok: false, error: (err as Error).message }); return true; }

    // The whole read-rev → apply-live-CLI → persist sequence is serialized per session
    // so a stale write touches NEITHER the live CLI NOR the record (finding 7 / the
    // independent-verify finding): the rev pre-check runs BEFORE the CLI apply, and the
    // lock keeps the rev it read valid through the persist.
    type SettleOutcome =
      | { kind: 'stale'; currentRev: number }
      | { kind: 'cli-refused'; status: number; field?: string; error: string; partialRev?: number; partialRecord?: unknown }
      | { kind: 'persisted'; w: ReturnType<typeof setSessionSetting>; liveBridge: boolean; applied: Record<string, unknown> };
    const outcome = await withSessionSettingsLock<SettleOutcome>(sid, async () => {
      // rev pre-check: reject a stale write before anything observable happens.
      if (expectedRev !== undefined) {
        const curRev = getSessionSettings(sid)?.rev ?? 0;
        if (expectedRev !== curRev) return { kind: 'stale', currentRev: curRev };
      }
      // A live bridge on THIS server is asked to apply permissionMode FIRST, and the record
      // is persisted ONLY on the CLI's acceptance — so the durable record never disagrees
      // with the running engine. A refusal persists nothing and reports the error. With no
      // live bridge the chosen mode is persisted as the next-run posture. (BUG-313 as shipped
      // owns ONLY permissionMode; model/effort are refused at validation — see BUG-314.)
      const b = bridgeForSession(sid);
      const applied: Record<string, unknown> = {};
      let refusal: { field?: string; error: string } | null = null;
      if (b && typeof patch.permissionMode === 'string') {
        try {
          const r = await b.setPermissionMode(patch.permissionMode);
          if (r.ok) applied.permissionModeAppliesFrom = r.appliesFrom ?? 'now';
          else refusal = { field: 'permissionMode', error: r.error ?? 'the engine refused the permission-mode change' };
        } catch (err) {
          refusal = { error: `the live session did not accept the change: ${(err as Error).message}` };
        }
      }
      // A refusal means the CLI did not switch, so the record must not move either.
      if (refusal) {
        return { kind: 'cli-refused', status: 409, field: refusal.field, error: refusal.error };
      }
      const w = setSessionSetting(sid, patch, { via: b ? 'user-route-live' : 'user-route', expectedRev });
      return { kind: 'persisted', w, liveBridge: !!b, applied };
    });

    if (outcome.kind === 'stale') {
      sendJson(res, 409, { ok: false, error: `the record changed since it was read (expected rev ${expectedRev}, current ${outcome.currentRev})`, code: 'stale-rev', currentRev: outcome.currentRev });
      return true;
    }
    if (outcome.kind === 'cli-refused') {
      sendJson(res, outcome.status, {
        ok: false, error: outcome.error,
        ...(outcome.field ? { field: outcome.field } : {}),
        // BUG-313 — when some fields WERE accepted and persisted (record == live) and a
        // later field refused, report the partial so the caller knows the record is current.
        ...(outcome.partialRev !== undefined ? { partial: true, rev: outcome.partialRev, record: outcome.partialRecord } : {}),
      });
      return true;
    }
    const { w, liveBridge, applied } = outcome;
    if (!w.ok) {
      const status = w.code === 'stale-rev' ? 409 : w.code === 'invalid' ? 400 : 500;
      sendJson(res, status, { ok: false, error: w.error, code: w.code, ...(w.currentRev !== undefined ? { currentRev: w.currentRev } : {}) });
      return true;
    }
    // BUG-313 r5 — fan the committed record out to every device viewing this session
    // (the reported two-devices-open case converges with no reload).
    publishPermFact(sid);
    sendJson(res, 200, { ok: true, sessionId: sid, record: w.record, rev: w.rev, liveBridge, ...applied });
    return true;
  }

  // FEAT-126 — the DECLARED request bindings for a session. Server-owned store,
  // NO status (every status is joined live client-side from board/snapshot). An
  // id this server is not driving is not a 404 — it is an honest empty list.
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'requests' && rest.length === 3 && m === 'GET') {
    const sid = rest[1];
    const s = getSession(sid) ?? liveSessions().find((x) => x.sdkSessionId === sid) ?? null;
    // FEAT-126 r9 — resolve bindings by the DURABLE conversation identity, not
    // only the ephemeral station id. A restart mints a new station id, so a
    // binding filed before it would be orphaned if we looked up by station id
    // alone; `listForIds` matches the recorded `sdkSessionId` across the store so
    // a resumed session still reaches its own requests.
    const ids = [sid, s?.id, s?.sdkSessionId].filter((x): x is string => !!x);
    // FEAT-126 r24 — the "not sorted yet" net reads the server-owned typed-SEND
    // store (requests.ts), which has NO 1,200-entry / 8 MB horizon, instead of the
    // bounded transcript read r23 used (netUserMessages → readUniformSession, which
    // went empty again on a real 56 MB / 29k-entry session — r23 cross-provider
    // verify finding 1). The hot path (agent-bridge recordSend) writes each typed
    // send O(1); a one-time, size+mtime-cached backfill seeds pre-r24 history from
    // the FULL transcript (streamed). The transcript dir is derived from the SESSION
    // the server owns (storeEncodedDir + resumeDirCandidates) — the client no longer
    // supplies `?dir=` (Item 2): the session owns which store holds its transcript,
    // so no client value can redirect the read to a sibling project's transcript.
    // The injected-vs-typed peel stays client-side (netBubbleText), so this ships
    // the user-text PREVIEW, exactly as r23 (now ≤280 chars/record; FEAT-126 r25).
    // FEAT-126 r25 (item 1) — the server ships ALL unsorted sends (every typed send
    // minus whatever the client peels as declared/injected), NEVER a silent slice: the
    // r24 `.slice(-300)` dropped the oldest sends with no count, so a session with >300
    // sends showed a truncated net that claimed to be whole. The UI pages the full set
    // (newest N + a visible total + a "show older" control) — the server's job is to be
    // COMPLETE and to report what, if anything, write-time pruning dropped (`omitted`).
    if (s) {
      const sdkId = s.sdkSessionId ?? sid;
      const dirs = [...new Set([s.storeEncodedDir, ...resumeDirCandidates(s.project, undefined)])];
      for (const dir of dirs) {
        try {
          const sig = ot.sessionFileSig(dir, sdkId);
          if (sig && requests.sendBackfillNeeded(sdkId, sig)) {
            const msgs = ot.streamNetUserMessages(dir, sdkId);
            requests.applySendBackfill(s.id, s.sdkSessionId ?? null, sdkId, sig, msgs);
          }
        } catch { /* backfill is best-effort; the hot path still feeds the store */ }
      }
    }
    const sends = requests.sendsForIdsWithMeta(ids);
    const userMessages: ot.NetUserMessage[] = sends.records.map((r) => ({ uuid: r.uuid, text: r.text }));
    // FEAT-126 Questions half — answer bindings ride the same response (the rail
    // joins question state from them). Both are durable-id resolved.
    // `userMessagesOmitted` = sends dropped by WRITE-time store pruning (normally 0);
    // the client adds it to its own "show older" total so the banner never lies.
    sendJson(res, 200, { requests: requests.listForIds(ids), answers: requests.answersForIds(ids), userMessages, userMessagesOmitted: sends.omitted });
    return true;
  }

  if (rest[0] === 'sessions' && rest.length === 1 && m === 'GET') {
    sendJson(res, 200, {
      sessions: liveSessions().map((s) => {
        // ARCH-001: `busy` is the VERDICT, not the raw flag — a bridge whose
        // process is gone must not read as running here either, however few
        // seconds remain until the reaper's next sweep.
        const v = s.livenessVerdict();
        return {
          stationSessionId: s.id,
          projectId: s.project.id,
          sdkSessionId: s.sdkSessionId,
          // BUG-252 — where this live session's transcript lands (the bridge owns
          // it, FEAT-155), so a deep link can resolve a live session whose
          // transcript is not listed yet without re-encoding a cwd.
          storeEncodedDir: s.storeEncodedDir,
          isolation: s.project.isolation,
          containerName: s.containerName,
          busy: s.busy && v.live,
          liveness: livenessWire(v),
          // FEAT-154 — WAITING ON YOU, published by the OWNER of pending
          // questions/permissions (the bridge's `#approvals`, BUG-166's server
          // side). True while a `can_use_tool` / AskUserQuestion / ExitPlanMode
          // request is outstanding for this session. The session list reads THIS
          // (per ARCH-010) so a non-open row can show the amber waiting state;
          // the client never re-derives it from busy flags.
          awaitingUser: s.approvalsSnapshot().requestIds.length > 0,
          // BUG-033 — the honest turn clock + the evidence behind `busy`.
          turnStartedAt: s.turnStartedAt,
          lastFrameAt: s.lastFrameAt || null,
          totalCostUsd: s.totalCostUsd,
          overridden: s.overriddenFields,
        };
      }),
    });
    return true;
  }
  /*
   * SUBAGENT HISTORY.
   *
   * `:sessionId` accepts EITHER a station session id (from the start ack) or a
   * real SDK session id — the UI has the former for a live session and the
   * latter for one picked out of the sidebar, and both must work.
   *
   * `?dir=` names the encoded store dir. When omitted we look it up; if the same
   * session id exists under several dirs (normal on this dual-boot machine) we
   * refuse to guess and list the candidates, exactly like the fork resolver.
   */
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'subagents' && m === 'GET') {
    return handleSubagentRoute(res, url, rest[1], rest[3], rest[4]);
  }

  /*
   * FEAT-029 — a RUNNING session raises a decision the user must answer.
   *
   *   POST /api/sessions/:sid/needs-you  {question, options?}
   *
   * `:sid` is the raising session — accepted as EITHER the station session id
   * or the SDK session id (a session knows one or the other), mirroring the
   * subagent route's dual lookup. Persists a lightweight decision record tagged
   * with that session + its project; the record surfaces as a Needs-You rail
   * card via the board feed and is answered back to THIS session. 400 on an
   * empty question or an unknown/dead session.
   */
  /*
   * FEAT-157 — the AGENT's base-update surface (`npm run base -- …`).
   *   GET  /api/sessions/:sid/base          → the session's OWN project's notice
   *   POST /api/sessions/:sid/base-update   { action, version?, rev }
   * The project is the live session's project — never a parameter — so an agent
   * acts only on its own project's notice. `applyAction` refuses what an agent may
   * not do (skip a security release, move the pin back, move to dev).
   */
  if (rest[0] === 'sessions' && rest[1] && (rest[2] === 'base' || rest[2] === 'base-update') && rest.length === 3) {
    const sid = rest[1];
    const target = getSession(sid) ?? liveSessions().find((s) => s.sdkSessionId === sid) ?? null;
    if (!target || target.closed) {
      sendJson(res, 400, { error: `base: no live session ${JSON.stringify(sid)}` });
      return true;
    }
    const p = reg.getProject(target.project.id);
    if (!p) return notFound(res, `base: the session's project ${target.project.id} is no longer registered`);
    if (rest[2] === 'base' && m === 'GET') { sendJson(res, 200, baseStatusOf(p)); return true; }
    if (rest[2] === 'base-update' && m === 'POST') return handleBaseUpdate(req, res, p, 'agent');
    sendJson(res, 405, { error: `method ${m} not allowed here` });
    return true;
  }

  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'needs-you' && rest.length === 3 && m === 'POST') {
    const sid = rest[1];
    const target =
      getSession(sid) ??
      liveSessions().find((s) => s.sdkSessionId === sid) ??
      null;
    if (!target || target.closed) {
      sendJson(res, 400, { error: `needs-you: no live session ${JSON.stringify(sid)} to raise a decision from` });
      return true;
    }
    let body: Record<string, unknown>;
    try {
      body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
    } catch (err) {
      sendJson(res, err instanceof HttpError ? err.status : 400, { error: (err as Error).message });
      return true;
    }
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) { sendJson(res, 400, { error: 'needs-you: question is required and must be a non-empty string' }); return true; }
    if (body.options !== undefined && !Array.isArray(body.options)) {
      sendJson(res, 400, { error: 'needs-you: options must be an array of strings when provided' });
      return true;
    }
    const rec = decisions.raise({
      projectId: target.project.id,
      sessionId: target.id,
      sdkSessionId: target.sdkSessionId,
      question,
      options: body.options,
    });
    sendJson(res, 201, {
      id: rec.id,
      projectId: rec.projectId,
      sessionId: rec.sessionId,
      question: rec.question,
      options: rec.options,
      createdAt: rec.createdAt,
    });
    return true;
  }

  /*
   * BUG-173 — the invocation-layer git shim's CALL-TIME grant consult.
   *
   *   POST /api/git-shim/decide  { grantKey, argv:[...], sessionLabel? }
   *     → { allow, reason?, offender? }
   *
   * The FEAT-135 PATH shim (scripts/lib/git-shim.mjs) runs in the SESSION
   * subprocess and cannot read the host-memory grant (git-grant-store.mjs). For a
   * classified WRITE it asks here, and this runs the SAME `evaluateGitWrite` the
   * FEAT-108 hook runs — ONE grant authority (ARCH-010): the store, asked at the write (claimGrant→useClaim, FEAT-164 r4) + leak gate on a
   * publish + single-use consume. So the shim and the hook can never disagree, an
   * expired/revoked grant re-blocks on the next invocation, and a granted publish
   * still cannot leak. The shim FAILS CLOSED on any non-allow, so a malformed or
   * partial request here simply denies. `grantKey` is the project id the shim
   * baked at launch, so a grant for another project can never unblock this call.
   */
  if (rest[0] === 'git-shim' && rest[1] === 'decide' && rest.length === 2 && m === 'POST') {
    let body: Record<string, unknown>;
    try {
      body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
    } catch {
      sendJson(res, 200, { allow: false, reason: 'git-shim decide: unreadable body — failing closed', refusalKind: 'error' });
      return true;
    }
    const grantKey = typeof body.grantKey === 'string' && body.grantKey ? body.grantKey : null;
    const argv = Array.isArray(body.argv) ? body.argv.filter((a): a is string => typeof a === 'string') : null;
    const sessionLabel = typeof body.sessionLabel === 'string' ? body.sessionLabel : null;
    // BUG-173 round 3 — authenticate the caller as an Orchard-launched shim with
    // the host-minted secret baked into that shim at launch. A caller without the
    // current secret (any non-session localhost process, or a stale secret from a
    // previous host boot) is refused — fail closed. This does NOT stop a same-uid
    // agent that reads the secret out of its own shim file, but possessing it only
    // lets it call THIS route (which still runs the full grant + leak gate), never
    // mint a grant; see git-shim-secret.mjs for the residual note.
    const shimAuth = typeof body.shimAuth === 'string' ? body.shimAuth : null;
    // BUG-242 — the shim's per-boot nonce (baked next to the secret). NOT part of the
    // auth decision; only used, strictly AFTER the fail-closed secret check below, to
    // name the cause when a secret is rejected because it is STALE (a shim from a
    // previous server boot) rather than forged.
    const shimBootId = typeof body.shimBootId === 'string' ? body.shimBootId : null;
    if (!grantKey || !argv) {
      sendJson(res, 200, { allow: false, reason: 'git-shim decide: grantKey and argv[] required — failing closed', refusalKind: 'error' });
      return true;
    }
    if (!isShimSecretValid(shimAuth)) {
      // BUG-242 — fail closed FIRST (the line above already decided deny), then pick
      // the message. A shim baked by a previous boot presents that boot's nonce,
      // which differs from this process's: say so, instead of the generic reason,
      // so the cause (a restart, self-healing on the next tool call) is legible.
      const stale = shimBootId && shimBootId !== getShimBootId();
      sendJson(res, 200, {
        allow: false,
        reason: stale
          ? 'git-shim decide: server restarted; this shim\'s secret is stale — it re-bakes to the new secret on the session\'s next tool call (BUG-242), then retry'
          : 'git-shim decide: missing or invalid shim secret — failing closed',
        refusalKind: 'error',
      });
      return true;
    }
    const p = reg.getProject(grantKey);
    // FEAT-164 r2 (verify adb2b039 P1) — the TARGET repo chooses the policy, never the session:
    // the shim resolved what this write is aimed at with the real git; the registered project
    // that OWNS that repo (or, for a push, the destination) decides (decideByTarget). Release
    // mode refuses direct writes; an ungranted target refuses; a scoped target allows. The
    // grant claim, the leak gate and the ledger record then run against THAT project (`key`).
    // An unregistered local repo (fixture/scratch) stays under the session's own grant.
    let key = grantKey;
    let sourceGateRepo: string | null = null; // FEAT-164 decidePush: a push's leak gate scans the SOURCE repo
    {
      let refusal: string | null = null;
      try {
        // FEAT-164 grant binding (coordinator ruling, verify f8f4bf80): a TIMED grant counts only
        // while its project's path resolves to the repo identity it was given for. One that no
        // longer matches (path PATCHed, registry edited, symlink swapped) or was never bound is
        // REVOKED here, before anything below can see or claim it. The standing grant's binding
        // is checked inside reg.gitWritePolicyOf, the store's permanent source.
        for (const q of reg.listProjects()) {
          const tv = timedGrantView(q.id);
          if (tv && !bindingHolds(tv.repo ?? null, q.hostPath)) {
            revokeGitWrite(q.id);
            console.warn(`[orchard] git-write timed grant for ${q.id} VOIDED: the project's path no longer resolves to the repo it was granted for (FEAT-164 grant binding). The user must re-grant.`);
          }
        }
        const projects = reg.listProjects().filter((q) => typeof q.hostPath === 'string' && !!q.hostPath).map((q) => {
          const policy = reg.gitWritePolicyOf(q.id);
          const tv = timedGrantView(q.id);
          // FEAT-164 single authority: the identity each live grant was GIVEN for; decideByTarget
          // asks grantCoversTarget(binding, target) before any grant lets a write through.
          const binding = tv ? (tv.repo ?? null) : policy.mode !== 'none' ? reg.gitWriteBindingOf(q.id) : null;
          // FEAT-191 — attach the host-recorded per-ticket branch binding to the CALLING session's
          // entry when branch mode is active, so decideByTarget/decidePush's branch arm fires. The
          // store is keyed by the session id the shim sends (ORCHARD_SESSION == declaredSessionId);
          // the host set it, so it is authoritative (never the agent's claim). The worktree/toplevel
          // equality check in decideTicketWrite is the real boundary, so a spoofed sessionLabel only
          // loses branch mode (fails to the no-grant refusal), never escalates.
          const branchBinding = q.id === grantKey && branchModeActive(policy) ? getBranchBinding(sessionLabel) : null;
          return { id: q.id, name: q.name, ...describeRegisteredRepo(q.hostPath), policy, timedGrantLive: !!tv, binding, branchBinding };
        });
        const d = decideByTarget({ argv, target: body.target ?? null, sessionProjectId: grantKey, projects });
        refusal = d.refusal; key = d.key; sourceGateRepo = typeof d.gateRepo === 'string' && d.gateRepo ? d.gateRepo : null;
        // FEAT-190 cross-repo: a scoped grant covers the OTHER repos the session works in. Record
        // (for the git-page display / per-repo opt-out list) each OTHER repo the grant reaches — the
        // reach log has NO decision role (FEAT-190 r8 RESCOPE removed the frozen-remote veto), so it
        // is NOT fed into decideByTarget; a push goes to whatever remote the repo has (the leak gate
        // still runs). The reach entry is keyed by the repo commonDir only, no grant incarnation.
        // FEAT-190 r10 — record ONLY for an ALLOWED write and ONLY from the RESOLVED target
        // (body.target.commonDir/.toplevel), with NO cwd fallback: the cwd fallback logged the
        // session's own repo and dropped the real redirected target (IV 027bd822 FINDING 2), and a
        // redirected/bare target is refused above, so an allowed write's target IS the real repo.
        if (!refusal) {
          const sessionEntry = projects.find((q) => q.id === grantKey) ?? null;
          const canGovern = !!sessionEntry && (sessionEntry.policy.mode === 'scoped' || !!timedGrantView(grantKey));
          if (sessionEntry && canGovern) {
            const tgt = (body.target as { commonDir?: unknown; toplevel?: unknown } | null) ?? null;
            const targetCommon = typeof tgt?.commonDir === 'string' && tgt.commonDir ? tgt.commonDir : null;
            const targetTop = typeof tgt?.toplevel === 'string' && tgt.toplevel ? tgt.toplevel : null;
            // Only log OTHER repos (not the session's own project repo) — "other repos this grant reached".
            if (targetCommon && targetCommon !== sessionEntry.commonDir) {
              const resolved = targetTop ? resolvedRemotesOf(targetTop) : null;
              recordCrossRepoReach(grantKey, { targetCommonDir: targetCommon, targetToplevel: targetTop, resolved });
            }
          }
        }
      } catch (err) {
        refusal = `orchard: git write refused — the target-repo guard could not read the project policies (${(err as Error).message}); failing closed`;
      }
      if (refusal) {
        // FEAT-191 — best-effort: record a BRANCH-MODE refusal as a guard-metric event (Plan §6
        // "Guard events: refusals by reason"). The decision was already made above; this never
        // changes it and never throws. recordBranchRefusal counts ONLY FEAT-191-marked refusals.
        try {
          const bb = getBranchBinding(sessionLabel);
          recordBranchRefusal(eventsPath(ticketBranchStateDir()), { refusal, ticket: bb?.ticket ?? grantKey, lane: sessionLabel, source: 'git-shim-decide' });
        } catch { /* metric emission is best-effort — never affects the decision */ }
        // BUG-261 — a target-repo-guard refusal (release mode, unregistered target, …) is a
        // host POLICY message that already says what to do; typed so the shim renders it verbatim.
        sendJson(res, 200, { allow: false, reason: refusal, refusalKind: 'policy' });
        return true;
      }
    }
    // A push publishes the SOURCE repo's history, so its leak gate scans the source (decidePush gateRepo),
    // never the destination; a non-push write gates the repo it writes, as before.
    // FEAT-190 r11 — the gate scans ONLY the repo the decision RESOLVED (`sourceGateRepo` = the
    // decision's `gateRepo`). The old `?? target?.hostPath ?? repoPath` fallback SUBSTITUTED a
    // DIFFERENT repo — the session's own clean project — whenever the decision produced no resolved
    // gateRepo. A bare source pushing to a registered project's real remote resolved to no work
    // tree, so the gate scanned the clean project and PASSED while the unscanned scratch history
    // published (IV 184b8f70). No substitution: a null here means no resolved repo to scan, so the
    // gate fails closed below (runLeakGateForRepoAsync(null) returns ok:false). Every ALLOWED write
    // now carries its resolved gateRepo (decideByTarget/decidePush, incl. the fixture/creating paths).
    const gateRepo = sourceGateRepo;
    // BUG-231 — `windowKey` is the session's binding, baked into its shim. Inside a Bash
    // call the PreToolUse hook already decided, this invocation REDEEMS that decision
    // (no second claim, a publish gated once, at the write). Without a key, or with no
    // live window for this verb, it decides independently exactly as before.
    const windowKey = typeof body.windowKey === 'string' && body.windowKey ? body.windowKey : null;
    // FEAT-190 r9 — the audit entry records the ONE resolved target repo (commonDir + toplevel from
    // git-target), so the ledger names the repo the write actually reached, the same repo the
    // permission decision, leak gate and reach log used — never re-derived from the cwd.
    // FEAT-190 r10 — the audit records the RESOLVED target only (commonDir + toplevel from
    // git-target); the old `?? gateRepo` fallback paired a bare target's commonDir with the cwd's
    // toplevel (IV 4f6c97c8 FINDING 3). An allowed write has a real resolved toplevel (the invariant
    // guarantees it); a null here means the write was refused and no ledger entry lands.
    const tgtForAudit = (body.target as { commonDir?: unknown; toplevel?: unknown } | null) ?? null;
    const auditTargetRepo = {
      commonDir: typeof tgtForAudit?.commonDir === 'string' && tgtForAudit.commonDir ? tgtForAudit.commonDir : null,
      toplevel: typeof tgtForAudit?.toplevel === 'string' && tgtForAudit.toplevel ? tgtForAudit.toplevel : null,
    };
    const decision = await redeemGitWriteAsync({
      targetRepo: auditTargetRepo,
      sourceProjectKey: grantKey,
      // The hook's window was decided for the SESSION's project; a write aimed at another
      // project's repo decides independently under that project's grant (FEAT-164 r2).
      binding: key === grantKey ? windowKey : null,
      argv,
      projectKey: key,
      sessionLabel,
      // BUG-249 — the async gate runs the leak scan off the event loop.
      runLeakGate: (scope) => runLeakGateForRepoAsync(gateRepo, scope),
      repoFingerprint: () => repoContentFingerprintAsync(gateRepo),
    });
    if (decision.allow && decision.granted) {
      console.warn(`[orchard] git-write PERMITTED via invocation shim (subprocess) for project ${key}${key !== grantKey ? ` (session project ${grantKey})` : ''}: \`${decision.offender}\` — grant honoured (BUG-173, recorded PENDING; the shim confirms the real git outcome, BUG-184).`);
    }
    // BUG-184 — hand the ledger record id AND its single-use capability token back
    // so the shim can CONFIRM the real git exit after it execs. The token is minted
    // per-record and returned ONLY here to this executor (round 3): a same-uid peer
    // cannot guess it, so it cannot forge another write's outcome. The record is
    // 'permitted' (pending) until confirmed, never a false 'executed'.
    sendJson(res, 200, {
      allow: !!decision.allow, reason: decision.reason ?? null, offender: decision.offender ?? null,
      // BUG-261 — a TYPED outcome the shim renders by, so a granted-but-gate-failed refusal
      // is no longer mistaken for an ungranted one (the shim used to sniff the reason's
      // prefix and fall back to the generic refusal). `gateFailed` is the grant-lifted-but-
      // gate-blocked case; any other non-allow here is an ordinary ungranted refusal.
      refusalKind: decision.allow ? null : (decision.gateFailed ? 'gate-failed' : 'ungranted'),
      recordId: decision.record?.id ?? null,
      confirmToken: decision.allow && decision.granted ? (decision.record?.confirmToken ?? null) : null,
      // FEAT-164 r2 — the project the record belongs to (the TARGET's), so the shim confirms it.
      projectKey: key,
    });
    return true;
  }

  /*
   * BUG-268 — the READ-ONLY, on-demand authoritative leak scan.
   *
   *   POST /api/git-shim/leak-check  { grantKey, shimAuth, shimBootId? }
   *     → { ok, verdict:'pass'|'fail'|'error', repo, hits:[{at,token,kind}], waivers, counts }
   *
   * Why: a container agent's commit was refused by the host leak gate, but it had
   * no way to SEE every hit or confirm a fix without attempting a write (the only
   * host gate path was /decide, which needs the grant machinery and returns a
   * capped refusal). This route runs the SAME commit-scope scan a commit would
   * (runLeakCheckForRepoAsync), so the agent — container included — gets the exact
   * verdict and the FULL listing on demand.
   *
   * Security posture (BUG-268 review P2/P3):
   *  - Authenticated by the SAME host-minted shim secret the decide route uses; a
   *    caller without it is refused (fail-closed), exactly like /decide.
   *  - The repo is resolved SOLELY from the authenticated grantKey → the registry's
   *    hostPath. NO caller-supplied path is read, so this can never be pointed at an
   *    arbitrary directory to turn it into a token oracle. No registered project /
   *    host path → refused.
   *  - NO grant required and NO write performed (this preserves the "confirm my fix"
   *    use); it is a deliberate, read-only probing oracle, so EVERY call is logged.
   *  - Returns LABELS ONLY (file:line + the hit label + its kind) — never the matched
   *    value, never an excerpt, never the private token list.
   */
  if (rest[0] === 'git-shim' && rest[1] === 'leak-check' && rest.length === 2 && m === 'POST') {
    let body: Record<string, unknown>;
    try { body = ((await readBody(req)) ?? {}) as Record<string, unknown>; }
    catch { sendJson(res, 200, { ok: false, verdict: 'error', reason: 'git-shim leak-check: unreadable body — failing closed' }); return true; }
    const grantKey = typeof body.grantKey === 'string' && body.grantKey ? body.grantKey : null;
    const shimAuth = typeof body.shimAuth === 'string' ? body.shimAuth : null;
    const shimBootId = typeof body.shimBootId === 'string' ? body.shimBootId : null;
    if (!isShimSecretValid(shimAuth)) {
      const stale = shimBootId && shimBootId !== getShimBootId();
      sendJson(res, 200, {
        ok: false, verdict: 'error',
        reason: stale
          ? 'git-shim leak-check: server restarted; this shim\'s secret is stale — it re-bakes on the session\'s next tool call (BUG-242), then retry'
          : 'git-shim leak-check: missing or invalid shim secret — failing closed',
      });
      return true;
    }
    if (!grantKey) { sendJson(res, 200, { ok: false, verdict: 'error', reason: 'git-shim leak-check: grantKey required — failing closed' }); return true; }
    const p = reg.getProject(grantKey);
    if (!p || !p.hostPath) { sendJson(res, 200, { ok: false, verdict: 'error', reason: `git-shim leak-check: no registered project / host path for ${grantKey} — failing closed` }); return true; }
    // BUG-272 — `mode:'push'` returns the PUSH-scope verdict the ARCH-023 pre-push hook
    // would give for the current branch vs its upstream (so an agent can see and fix what
    // the user's `git push` will be refused for, BEFORE the user pushes). Labels only, same
    // read-only/no-grant posture as the commit-scope check.
    const pushMode = body.mode === 'push';
    // P3 — EVERY call logged (a read-only probing oracle); labels only, no grant, no write.
    console.warn(`[orchard] git-shim leak-check (${pushMode ? 'PUSH scope' : 'commit scope'}, read-only, NO grant) for project ${p.id} (${p.name}) at ${p.hostPath} — labels-only verdict returned (BUG-268/BUG-272).`);
    if (pushMode) {
      const pr = await runPushLeakCheckForRepoAsync(p.hostPath);
      sendJson(res, 200, {
        ok: pr.ok, verdict: pr.verdict, scope: 'push', repo: p.name ?? p.id,
        reason: pr.reason ?? null, text: pr.text ?? null, range: pr.range ?? null,
      });
      return true;
    }
    const r = await runLeakCheckForRepoAsync(p.hostPath);
    sendJson(res, 200, {
      ok: r.ok, verdict: r.verdict, scope: 'commit', repo: p.name ?? p.id, reason: r.reason ?? null,
      mode: r.mode ?? null, hits: r.hits, waivers: r.waivers ?? null, counts: r.counts ?? null,
    });
    return true;
  }

  /*
   * FEAT-191 (C3) — land a verified ticket branch onto LOCAL main as one squash commit.
   *
   *   POST /api/ticket-branch/land  { grantKey, ticket, shimAuth?, shimBootId? }  → { ok, result }
   *
   * WHO may land (review #8): the USER always (a dashboard caller that passes requireUserCaller); an
   * AGENT only in a branch-mode project whose grant sets `agentLand: true` (authenticated like the
   * shim, with the host-minted secret). The route then spawns `scripts/ticket-branch.mjs land`
   * WITHOUT the agent env marker (ORCHARD_AGENT/ORCHARD_TICKET stripped), so ITS ref writes pass the
   * reference-transaction hook — an agent could never advance main itself; only this host route can.
   * The CLI runs every step (reconcile → preconditions → rebase → land-check → squash → raw-object
   * scan → preflight → ff-only publish → record → cleanup) and journals each step for recovery.
   */
  if (rest[0] === 'ticket-branch' && rest[1] === 'land' && rest.length === 2 && m === 'POST') {
    let body: Record<string, unknown>;
    try { body = ((await readBody(req)) ?? {}) as Record<string, unknown>; }
    catch { sendJson(res, 200, { ok: false, reason: 'error', message: 'ticket-branch land: unreadable body — failing closed' }); return true; }
    const grantKey = typeof body.grantKey === 'string' && body.grantKey ? body.grantKey : null;
    const ticket = typeof body.ticket === 'string' && body.ticket ? body.ticket : null;
    if (!grantKey || !ticket) { sendJson(res, 200, { ok: false, reason: 'error', message: 'ticket-branch land: grantKey and ticket required' }); return true; }
    const p = reg.getProject(grantKey);
    if (!p || !p.hostPath) { sendJson(res, 200, { ok: false, reason: 'error', message: `ticket-branch land: no registered project / host path for ${grantKey}` }); return true; }
    // User caller? The dashboard passes requireUserCaller; an agent does not.
    const notUser = requireUserCaller(req, `land ticket ${ticket}`);
    const isUser = !notUser;
    if (!isUser) {
      // Agent path: authenticate the shim secret AND require the agentLand grant.
      const shimAuth = typeof body.shimAuth === 'string' ? body.shimAuth : null;
      if (!isShimSecretValid(shimAuth)) { sendJson(res, 200, { ok: false, reason: 'agent-land-denied', message: 'ticket-branch land: missing or invalid shim secret — failing closed' }); return true; }
      let policy: ReturnType<typeof reg.gitWritePolicyOf> | null = null;
      try { policy = reg.gitWritePolicyOf(p.id); } catch { policy = null; }
      const agentLand = !!(policy && branchModeActive(policy) && (policy as { branchMode?: { agentLand?: boolean } }).branchMode?.agentLand === true);
      if (!agentLand) { sendJson(res, 200, { ok: false, reason: 'agent-land-denied', message: 'an agent may land only under a branch-mode grant with agentLand:true; this grant does not allow agent landing, so only the user can land' }); return true; }
    }
    // Spawn the land CLI WITHOUT the agent env marker (its ref writes must pass the hook).
    const env: NodeJS.ProcessEnv = { ...process.env, ORCHARD_BOARD_TOOL_ROOT: p.hostPath };
    delete env.ORCHARD_AGENT; delete env.ORCHARD_TICKET;
    const args = [path.join(projectRoot(), 'scripts', 'ticket-branch.mjs'), 'land', '--id', ticket, '--repo', p.hostPath];
    // FEAT-217 r5 — scope the land CLI itself: defaultLandCheck already scopes the
    // verify SUITE, but the CLI's own node_modules copy + leak-gate scan ran in
    // the server cgroup. Its own scope caps that whole subtree.
    const landUnit = `orchard-land-${String(ticket).replace(/[^a-zA-Z0-9:_.-]/g, '-').slice(0, 40)}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const landPlan = agentSpawnArgs(process.execPath, args, { collect: true, unitName: landUnit });
    const child = spawn(landPlan.command, landPlan.args, { cwd: p.hostPath, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let sout = ''; let serr = '';
    child.stdout.on('data', (d) => { sout += String(d); });
    child.stderr.on('data', (d) => { serr += String(d); });
    const code: number = await new Promise((resolve) => { child.on('close', (c) => resolve(c ?? 1)); });
    let result: unknown = null;
    try { const m2 = sout.match(/\{[\s\S]*\}\s*$/); result = m2 ? JSON.parse(m2[0]) : null; } catch { result = null; }
    sendJson(res, 200, { ok: code === 0, exit: code, result, stdout: sout.slice(-4000), stderr: serr.slice(-2000), by: isUser ? 'user' : 'agent' });
    return true;
  }

  /*
   * FEAT-191 (C3) — the USER-ONLY route that clears a ref-ledger alarm. An unjournalled ref change
   * raises a Needs-You alarm (ref-ledger detectUnjournalledChange) that BLOCKS land. Only the user
   * clears it, and "clearing" means the user ACCEPTS the current ref state as the new journaled
   * baseline: the route appends a fresh snapshot to the journal, so the next detectUnjournalledChange
   * sees no diff. ARCH-010: there is no second alarm flag — the journal IS the authority land reads.
   */
  if (rest[0] === 'ticket-branch' && rest[1] === 'clear-alarm' && rest.length === 2 && m === 'POST') {
    let body: Record<string, unknown>;
    try { body = ((await readBody(req)) ?? {}) as Record<string, unknown>; }
    catch { sendJson(res, 200, { ok: false, message: 'clear-alarm: unreadable body' }); return true; }
    const grantKey = typeof body.grantKey === 'string' && body.grantKey ? body.grantKey : null;
    const p = grantKey ? reg.getProject(grantKey) : null;
    if (!p || !p.hostPath) { sendJson(res, 200, { ok: false, message: 'clear-alarm: no registered project / host path' }); return true; }
    const notUser = requireUserCaller(req, `clear the ref-ledger alarm for ${grantKey}`);
    if (notUser) { sendJson(res, notUser.status ?? 403, notUser.body ?? { ok: false, message: 'clear-alarm: only the user clears a ref-ledger alarm' }); return true; }
    const refLedger = await import('../../scripts/lib/ref-ledger.mjs');
    const state = ticketBranchStateDir();
    const journalPath = path.join(state, 'ticket-branch-journal.jsonl');
    // Detect the outstanding drift BEFORE re-baselining, so the triaged metric event carries the
    // SAME fingerprint + ticket the detection sites emitted (so computeReport collapses them into
    // one logical alarm). The current ref state (which the user is ACCEPTING) IS the drifted state,
    // so its snapshot hash equals the detection fingerprint.
    const detected = refLedger.detectUnjournalledChange(p.hostPath, { journalPath });
    const snapshot = detected.snapshot;
    const rec = refLedger.appendJournal(journalPath, { type: 'user-cleared-alarm', actor: 'user', snapshot });
    // FEAT-191 — record the user's TRIAGE of the alarm (Plan §6: "each alarm triaged as true or
    // false"). Default false: clearing ACCEPTS the current ref state as benign (a false positive);
    // an explicit `triage: true` in the body records a REAL escape (which trips the §7 stop rule).
    // Best-effort — never breaks the clear.
    try {
      const triage = body.triage === true;
      const fallbackTicket = typeof body.ticket === 'string' && body.ticket ? body.ticket : grantKey!;
      recordLedgerAlarm(eventsPath(state), { diff: detected.diff, snapshot, fallbackTicket, lane: null, source: 'user-clear', triage });
    } catch { /* metric emission is best-effort */ }
    sendJson(res, 200, { ok: true, clearedAt: rec.at, message: 'the current ref state is the new journaled baseline; land is unblocked' });
    return true;
  }

  /*
   * BUG-184 — the shim reports the OBSERVED git exit after it execs, so the ledger
   * records what HAPPENED, not just what the host DECIDED.
   *
   *   POST /api/git-shim/confirm  { recordId, status, token, projectKey, shimAuth }
   *     → { ok, outcome, reason }
   *
   * The host recorded a decide-time PERMIT ('permitted') on /decide; only the shim
   * (running in the session subprocess) observes whether git actually ran and with
   * what status (ARCH-010: the executor owns the fact). `status === 0` → 'executed'
   * (the write landed); anything else → 'failed'. A permit whose shim aborts (the
   * BUG-173 timeout residual) or is never confirmed stays 'permitted' — honest, and
   * never mistakable for a landed commit.
   *
   * ROUND 3 — a same-uid peer must not be able to forge another write's outcome
   * (attacks A1/A2). The shim-secret gate keeps NON-session localhost callers off
   * the route, but the shim secret is extractable host-wide, so it is NOT the
   * binding. The binding is the per-record single-use capability `token` (minted at
   * decide, returned only to that write's executor) plus the owner `projectKey`;
   * `confirmGitWrite` verifies both and records any mismatch as an anomaly. So even
   * a caller holding the shim secret cannot confirm a record it does not own.
   */
  if (rest[0] === 'git-shim' && rest[1] === 'confirm' && rest.length === 2 && m === 'POST') {
    let body: Record<string, unknown>;
    try {
      body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
    } catch {
      sendJson(res, 200, { ok: false, reason: 'git-shim confirm: unreadable body' });
      return true;
    }
    const recordId = typeof body.recordId === 'string' && body.recordId ? body.recordId : null;
    const status = typeof body.status === 'number' ? body.status : (body.status === null ? null : Number.NaN);
    const token = typeof body.token === 'string' ? body.token : null;
    const projectKey = typeof body.projectKey === 'string' ? body.projectKey : null;
    const shimAuth = typeof body.shimAuth === 'string' ? body.shimAuth : null;
    if (!isShimSecretValid(shimAuth)) {
      sendJson(res, 200, { ok: false, reason: 'git-shim confirm: missing or invalid shim secret' });
      return true;
    }
    if (!recordId || Number.isNaN(status)) {
      sendJson(res, 200, { ok: false, reason: 'git-shim confirm: recordId and numeric status required' });
      return true;
    }
    const result = confirmGitWrite(recordId, { token, projectKey, exitStatus: status });
    if (!result.ok && result.reason === 'unauthorized-confirm') {
      console.warn(`[orchard] git-write confirm REJECTED (unauthorized) for record ${recordId} project ${projectKey ?? '?'} — recorded as an anomaly (BUG-184 r3).`);
    }
    sendJson(res, 200, { ok: result.ok, outcome: result.record?.outcome ?? null, reason: result.reason });
    return true;
  }

  /*
   * FEAT-108 round 3 — an agent REQUESTS permission to run git writes.
   *
   *   POST /api/sessions/:sid/git-write-request  { reason, scope?, minutes? }
   *
   * This raises a git-write permission card on the SAME Needs-You rail the user
   * already uses (FEAT-029 reuse — no second approval surface). It creates an
   * INERT pending request and NOTHING ELSE: no grant, ever, no matter how many
   * times an agent calls it. Only the user answering the card with "Allow" (the
   * board/answer route) mints the grant, so an agent cannot approve its own
   * request — that is the self-grant defence, structural, not a check. Requires
   * a LIVE raising session so the Allow/Decline is delivered back to it (the
   * agent learns the outcome, then does the git work the user approved). The
   * grant that an Allow eventually mints still runs the mandatory leak gate on
   * every commit/push (git-grant.mjs) — this path never lifts it.
   */
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'git-write-request' && rest.length === 3 && m === 'POST') {
    const sid = rest[1];
    const target =
      getSession(sid) ??
      liveSessions().find((s) => s.sdkSessionId === sid) ??
      null;
    if (!target || target.closed) {
      sendJson(res, 400, { error: `git-write-request: no live session ${JSON.stringify(sid)} to raise a request from` });
      return true;
    }
    let body: Record<string, unknown>;
    try {
      body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
    } catch (err) {
      sendJson(res, err instanceof HttpError ? err.status : 400, { error: (err as Error).message });
      return true;
    }
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!reason) { sendJson(res, 400, { error: 'git-write-request: a reason is required and must be a non-empty string' }); return true; }
    const scope: 'once' | 'duration' = body.scope === 'duration' ? 'duration' : 'once';
    const minsRaw = Number(body.minutes);
    const minutes = scope === 'duration' && Number.isFinite(minsRaw) && minsRaw > 0 ? Math.round(minsRaw) : null;
    const scopeLabel = scope === 'duration' ? `${minutes ?? 30}-minute window` : 'one write';
    const rec = decisions.raise({
      projectId: target.project.id,
      sessionId: target.id,
      sdkSessionId: target.sdkSessionId,
      question: `Allow git writes (commit/push) for “${target.project.name}”? ${reason} — grant: ${scopeLabel}.`,
      options: ['Allow', 'Decline'],
      gitWrite: { scope, minutes, reason },
    });
    // Visible, never silent — and explicitly NOT a grant: the request is inert.
    console.warn(`[orchard] git-write REQUEST raised by session ${target.id} for project ${target.project.id} (${target.project.name}) — scope=${scope}, reason=${JSON.stringify(reason)}. INERT until the user approves (FEAT-108).`);
    sendJson(res, 201, {
      id: rec.id,
      projectId: rec.projectId,
      sessionId: rec.sessionId,
      question: rec.question,
      gitWrite: rec.gitWrite,
      pending: true,
      granted: false,
      createdAt: rec.createdAt,
    });
    return true;
  }

  /*
   * FEAT-112 — an agent PROPOSES a set of service sidecars; the user approves in
   * one click on the Needs-You rail. Mirrors git-write-request exactly: this
   * route validates the proposal and raises an INERT decision — it writes NO
   * project settings and brings up NO container. Only the user answering "Allow"
   * on the answer route writes the services into the project (an agent proposing
   * is never an agent applying). The verdict is delivered back to the raising
   * session so the agent learns whether to expect the services next start.
   */
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'services-request' && rest.length === 3 && m === 'POST') {
    const sid = rest[1];
    const target =
      getSession(sid) ??
      liveSessions().find((s) => s.sdkSessionId === sid) ??
      null;
    if (!target || target.closed) {
      sendJson(res, 400, { error: `services-request: no live session ${JSON.stringify(sid)} to raise a request from` });
      return true;
    }
    let body: Record<string, unknown>;
    try {
      body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
    } catch (err) {
      sendJson(res, err instanceof HttpError ? err.status : 400, { error: (err as Error).message });
      return true;
    }
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!reason) { sendJson(res, 400, { error: 'services-request: a reason is required and must be a non-empty string' }); return true; }
    let services;
    try {
      services = validateServices(body.services);
    } catch (err) {
      sendJson(res, 400, { error: `services-request: ${(err as Error).message}` });
      return true;
    }
    if (services.length === 0) { sendJson(res, 400, { error: 'services-request: propose at least one service' }); return true; }
    const names = services.map((s) => `${s.name} (${s.image})`).join(', ');
    const rec = decisions.raise({
      projectId: target.project.id,
      sessionId: target.id,
      sdkSessionId: target.sdkSessionId,
      question: `Add service sidecars to “${target.project.name}”? ${reason} — proposed: ${names}.`,
      options: ['Allow', 'Decline'],
      services: { services, reason },
    });
    // Visible, never silent — and explicitly NOT applied: the proposal is inert.
    console.warn(`[orchard] services PROPOSAL raised by session ${target.id} for project ${target.project.id} (${target.project.name}) — ${names}. INERT until the user approves (FEAT-112); no settings written, no container touched.`);
    sendJson(res, 201, {
      id: rec.id,
      projectId: rec.projectId,
      sessionId: rec.sessionId,
      question: rec.question,
      services: rec.services,
      pending: true,
      applied: false,
      createdAt: rec.createdAt,
    });
    return true;
  }

  /*
   * FEAT-200 — a session's own container access requests (its card). `:sid` is the SDK session id or the
   * station id of a live session. Read-only.
   */
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'access-requests' && rest.length === 3 && m === 'GET') {
    const live = getSession(rest[1]);
    const sdk = live ? (live.sdkSessionId ?? live.resumeOf ?? rest[1]) : rest[1];
    const list = access.listAccessForSession(sdk).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20);
    sendJson(res, 200, { requests: list.map(accessView) });
    return true;
  }

  /*
   * SESSION MUTATION — rename, pin, delete. `live` is a route, not a session id.
   */
  if (rest[0] === 'sessions' && rest[1] && rest[1] !== 'live' && (m === 'PATCH' || m === 'DELETE' || m === 'POST')) {
    if (rest.length === 2 && (m === 'PATCH' || m === 'DELETE')) {
      return await handleSessionMutation(req, res, url, rest[1], m);
    }
    if (rest[2] === 'pin' && rest.length === 3 && (m === 'POST' || m === 'DELETE')) {
      return await handleSessionPin(req, res, url, rest[1], m === 'POST');
    }
    if (rest[2] === 'close' && rest.length === 3 && (m === 'POST' || m === 'DELETE')) {
      return await handleSessionClose(req, res, url, rest[1], m === 'POST');
    }
  }

  if (rest[0] === 'sessions' && rest[1] && m === 'GET') {
    const s = getSession(rest[1]);
    if (!s) return notFound(res, `no live session ${rest[1]}`);
    // FEAT-022: the autonomous mode + its stop condition, on its own so the UI
    // can poll it cheaply (e.g. at every turn boundary) without the whole config.
    if (rest[2] === 'autonomous' && rest.length === 3) {
      sendJson(res, 200, s.autonomousState());
      return true;
    }
    if (rest[2] === 'effective-config' || rest.length === 2) {
      sendJson(res, 200, {
        stationSessionId: s.id,
        sdkSessionId: s.sdkSessionId,
        cwd: s.cwd,
        containerName: s.containerName,
        closed: s.closed,
        totalCostUsd: s.totalCostUsd,
        budgetStopped: s.budgetStopped,
        // FEAT-022: default interactive; a live session reports its real mode.
        autonomous: s.autonomousState(),
        fork: s.forkInfo(),
        ...s.effectiveConfig(),
      });
      return true;
    }
  }

  /*
   * FEAT-022 — set the session's mode. POST {action:'start', maxTurns:N} arms
   * autonomous with a bounded stop condition; {action:'stop'} returns it to
   * interactive. Never a registry write — the mode lives on the live session
   * object exactly as long as it does (survives a browser reload, which just
   * re-reads it; a server restart legitimately drops back to interactive).
   */
  if (rest[0] === 'sessions' && rest[1] && rest[2] === 'autonomous' && rest.length === 3 && m === 'POST') {
    const s = getSession(rest[1]);
    if (!s) return notFound(res, `no live session ${rest[1]}`);
    const body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
    try {
      if (body.action === 'stop') {
        sendJson(res, 200, { ok: true, autonomous: s.stopAutonomous('manual') });
        return true;
      }
      if (body.action === 'start') {
        sendJson(res, 200, { ok: true, autonomous: s.enableAutonomous(Number(body.maxTurns)) });
        return true;
      }
      sendJson(res, 400, { ok: false, error: "action must be 'start' or 'stop'" });
      return true;
    } catch (err) {
      sendJson(res, 400, { ok: false, error: (err as Error).message });
      return true;
    }
  }

  /*
   * Orphan sweep: containers THIS instance created whose project is gone from
   * its registry. GET lists, POST removes. Without this an orphan keeps the OAuth
   * credentials bind-mounted rw with no route able to reach it.
   *
   * BUG-216: ownership is the owner label the creator wrote (`instance-owner.ts`),
   * never "absent from my registry" — every other Orchard server's projects are
   * absent from this registry too, and a scratch server's POST here once removed
   * 44 containers across the host, live projects included. Containers and service
   * infra with NO owner label (made before it existed) come back as `unowned`:
   * listed for a person to judge, never removed by this route.
   */
  if (rest[0] === 'containers' && rest[1] === 'orphans') {
    const known = new Set(reg.listProjects().map((p) => p.id));
    // BUG-214 round 7: a container with a live session is never an orphan, even if its project row is
    // gone (a session that started while its project was being deleted).
    for (const s of liveSessions()) known.add(s.project.id);
    let orphans: ReturnType<typeof cm.findOrphanContainers>;
    let unowned: ReturnType<typeof cm.findUnownedContainers>;
    try {
      orphans = cm.findOrphanContainers(known);
      unowned = cm.findUnownedContainers(known);
    } catch (err) {
      sendJson(res, 503, { error: `docker unavailable: ${(err as Error).message}` });
      return true;
    }
    // ARCH-020: a project's own builder (and its cache volume) is an orphan
    // too once the project is gone; it carries no claude-station=1 label, and is
    // scoped by the same owner key (`dataKey()` reads `ownerKey()`).
    if (m === 'GET') {
      sendJson(res, 200, { orphans, unowned, builders: cm.findOrphanProjectBuilders(known) });
      return true;
    }
    if (m === 'POST') {
      // ARCH-022: one lifecycle operation PER orphan project, each re-checking under that project's slot
      // that the registry still does not know it (a project registered meanwhile is never swept). Its
      // containers, builders and service infra (FEAT-112: network + data volumes) go in that operation.
      const swept = await cm.sweepOrphans((pid) => !!reg.getProject(pid));
      sendJson(res, 200, { removed: swept.removed, unowned, builders: swept.builders, serviceInfra: { ...swept.infra, unowned: svc.unownedServiceInfra(known) } });
      return true;
    }
  }

  /* templates */
  if (rest[0] === 'templates') {
    if (rest.length === 1 && m === 'GET') {
      // FEAT-077: cheap usage signal — how many registered projects attach each
      // template (any ref for that id in settings.instructions, enabled or not).
      // Makes never-used templates (the opt-in patterns show 0) obvious at a
      // glance. Pure read over the registry; no injection semantics touched.
      const projects = reg.listProjects();
      const attachedCount = (id: string) =>
        projects.filter((p) => (p.settings.instructions ?? []).some((r) => r.templateId === id)).length;
      sendJson(res, 200, {
        templates: tpl
          .listTemplates()
          .map(({ body, ...meta }) => ({ ...meta, bodyChars: body.length, attachedCount: attachedCount(meta.id) })),
      });
      return true;
    }
    if (rest.length === 1 && m === 'POST') {
      const raw = (await readBody(req)) as Record<string, unknown>;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        sendJson(res, 400, { error: 'body must be a JSON object' });
        return true;
      }
      if (typeof raw.name !== 'string' || !raw.name.trim()) {
        sendJson(res, 400, { error: 'name must be a non-empty string' });
        return true;
      }
      if (typeof raw.body !== 'string') {
        sendJson(res, 400, { error: 'body must be a string' });
        return true;
      }
      if (raw.defaultMode !== undefined && raw.defaultMode !== 'append' && raw.defaultMode !== 'replace') {
        sendJson(res, 400, { error: 'defaultMode must be "append" or "replace"' });
        return true;
      }
      try {
        sendJson(res, 200, { template: tpl.saveTemplate(raw as unknown as tpl.SaveTemplateInput) });
      } catch (err) {
        if (err instanceof tpl.TemplateConflictError) {
          sendJson(res, 409, { error: err.message, code: 'template-exists', id: err.id });
          return true;
        }
        throw err;
      }
      return true;
    }
    const id = rest[1];
    if (id && rest.length === 2 && m === 'GET') {
      const t = tpl.readTemplate(id);
      if (!t) return notFound(res, `no template ${id}`);
      sendJson(res, 200, { template: t });
      return true;
    }
    if (id && rest.length === 2 && m === 'DELETE') {
      sendJson(res, 200, { deleted: tpl.deleteTemplate(id) });
      return true;
    }
  }

  /* preview the composed system prompt for a project — makes the stack auditable */
  if (rest[0] === 'compose' && rest[1] && m === 'GET') {
    const p = reg.getProject(rest[1]);
    if (!p) return notFound(res, `no project ${rest[1]}`);
    const c = tpl.composeInstructions(p.settings.instructions);
    sendJson(res, 200, {
      mode: c.mode,
      appliedIds: c.appliedIds,
      supersededIds: c.supersededIds,
      missingIds: c.missingIds,
      chars: typeof c.systemPrompt === 'string' ? c.systemPrompt.length : (c.systemPrompt?.append.length ?? 0),
      preview:
        typeof c.systemPrompt === 'string'
          ? c.systemPrompt.slice(0, 800)
          : (c.systemPrompt?.append.slice(0, 800) ?? ''),
    });
    return true;
  }

  return false;
}

function notFound(res: http.ServerResponse, message: string): boolean {
  sendJson(res, 404, { error: message });
  return true;
}

function badRequest(res: http.ServerResponse, message: string): boolean {
  sendJson(res, 400, { error: message });
  return true;
}

/* --------------------------------------------------------- subagent history */

/**
 * GET /api/sessions/:sessionId/subagents            [?dir=<encodedDir>]
 * GET /api/sessions/:sessionId/subagents/:agentId/messages
 *       [?dir=&limit=&offset=&tools=1]
 *
 * Same `intParam` discipline as the main transcript route: `?limit=abc` is a
 * 400, never a silent full dump.
 */
function handleSubagentRoute(
  res: http.ServerResponse,
  url: URL,
  sessionRef: string,
  agentId: string | undefined,
  tail: string | undefined,
): boolean {
  // Station session id -> the SDK session id its transcript is filed under.
  const live = getSession(sessionRef);
  const sessionId = live?.sdkSessionId ?? sessionRef;
  if (live && !live.sdkSessionId) {
    sendJson(res, 409, { error: `session ${sessionRef} has not reported an SDK session id yet — no transcript exists on disk to read` });
    return true;
  }

  let encodedDir = url.searchParams.get('dir') ?? undefined;
  if (!encodedDir) {
    const dirs = sub.findDirsForSession(sessionId);
    if (dirs.length === 0) {
      // An honest empty list, not a 404: a session that spawned no subagents is
      // a normal state and the UI should render "none", not an error.
      if (!agentId) {
        sendJson(res, 200, { sessionId, encodedDir: null, dirs: [], subagents: [] });
        return true;
      }
      return notFound(res, `no subagent transcripts on disk for session ${sessionId}`);
    }
    if (dirs.length > 1) {
      sendJson(res, 409, {
        error: `session ${sessionId} has subagent transcripts under ${dirs.length} store dirs (${dirs.join(', ')}) — pass ?dir= to say which`,
        dirs,
      });
      return true;
    }
    encodedDir = dirs[0]!;
  }

  try {
    if (!agentId) {
      const subagents = sub.listSubagents(encodedDir, sessionId);
      // Live sessions know better than the disk does: an agent still running has
      // no parent tool_result yet, so it would otherwise read 'unknown'.
      if (live) {
        const byId = new Map(live.liveAgents().map((a) => [a.agentId, a]));
        for (const s of subagents) {
          const a = byId.get(s.agentId);
          if (!a) continue;
          s.status = a.status === 'running' ? 'running' : a.status === 'failed' || a.status === 'killed' ? 'failed' : 'completed';
          if (s.usage.total_tokens === null && a.totalTokens) s.usage.total_tokens = a.totalTokens;
          if (!s.usage.tool_uses && a.toolUses) s.usage.tool_uses = a.toolUses;
          if (s.usage.duration_ms === null && a.elapsedMs) s.usage.duration_ms = a.elapsedMs;
        }
      }
      sendJson(res, 200, { sessionId, encodedDir, subagents });
      return true;
    }
    if (tail !== 'messages') return notFound(res, `no route GET /api/sessions/:id/subagents/${agentId}/${tail ?? ''}`);
    // Same ?tail=N contract as the main transcript route.
    const tailParam = url.searchParams.get('tail');
    if (tailParam !== null) {
      const dir = sub.subagentsDir(encodedDir, sessionId);
      const file = dir ? path.join(dir, `agent-${agentId}.jsonl`) : null;
      if (!file || !fs.existsSync(file)) return notFound(res, `no subagent ${agentId} for session ${sessionId}`);
      const n = intParam(tailParam, 100, 1, 2000);
      const t0 = Date.now();
      const tools = url.searchParams.get('tools') === '1';
      const beforeParam = url.searchParams.get('before');
      // BUG-190: clamp to the real end. The block is labelled [before - len, before), so an
      // unclamped `before` past the end relabelled the newest messages with indices that do
      // not exist (before=123 on a 3-message file answered 120..122). Only when the count is
      // exact — a lower-bound total on a huge file cannot say where the end is.
      // BUG-245 r3 (F2): one prefix for count and tail (see the main tail route).
      const { counted, tail: r, extra: before, raced } = tx.countThenTail(file, { entryFilter: tx.subagentEntryFilter, cacheKeySuffix: 'sub', includeToolResults: tools }, (c) => {
        const b = beforeParam !== null ? intParam(beforeParam, c.total, 0, c.isLowerBound ? Number.MAX_SAFE_INTEGER : c.total) : c.total;
        return {
          extra: b,
          tail: {
            limit: n,
            skip: Math.max(0, c.total - b),
            includeToolResults: tools,
            // Subagent reading view: ALWAYS full text (BUG-234 r7) — no caller cap.
            entryFilter: tx.subagentEntryFilter,
          },
        };
      });
      // Past the 512 MiB ceiling the count is a floor; mark the newest messages
      // unnumbered rather than fabricating a colliding index (BUG-245 r3 Gap 2).
      const base = tx.labelBackwardPage(r.messages, before, counted.isLowerBound);
      sendJson(res, 200, {
        sessionId, encodedDir, agentId, filePath: file,
        messages: r.messages, mode: 'tail', offset: base, before,
        total: counted.total, totalIsLowerBound: counted.isLowerBound,
        scannedMessages: counted.total, hasMore: base > 0,
        bytesRead: r.bytesRead, fileBytes: r.fileBytes,
        budgetExhausted: r.budgetExhausted, malformedLines: r.malformedLines,
        warnings: raced ? ['transcript was replaced or truncated during this read; indices may be stale — reopen'] : [], tookMs: Date.now() - t0,
      });
      return true;
    }
    const t = sub.getSubagentMessages(encodedDir, sessionId, agentId, {
      limit: intParam(url.searchParams.get('limit'), 300, 1, 2000),
      offset: intParam(url.searchParams.get('offset'), 0, 0, Number.MAX_SAFE_INTEGER),
      // Subagent reading view: ALWAYS full text (BUG-234 r7) — no caller cap.
      includeToolResults: url.searchParams.get('tools') === '1',
    });
    sendJson(res, 200, { ...t, mode: 'page', total: t.scannedMessages, totalIsLowerBound: t.budgetExhausted });
    return true;
  } catch (err) {
    const msg = (err as Error).message;
    if (err instanceof sub.SubagentError) {
      sendJson(res, err.status, { error: msg });
      return true;
    }
    if (msg.startsWith('expected an integer')) {
      sendJson(res, 400, { error: msg });
      return true;
    }
    sendJson(res, 500, { error: msg });
    return true;
  }
}

/* ------------------------------------------------------ session mutation API */

/**
 * Is this session being written to right now — by the CLI, or by us?
 *
 * Two independent signals, because either alone lies: the file-mtime window
 * misses a session that is idle mid-conversation but still owned by a live
 * bridge, and the bridge list misses a `claude` process the dashboard did not
 * start. Renaming under a live writer is merely racy; DELETING under one
 * destroys a transcript that is still being appended to.
 *
 * `ignoreMetadataWrite` is passed ONLY by the append-only mutations: a rename
 * bumps the mtime itself, and without this the pin that follows it 409s. Delete
 * never sets it — for the one irreversible route the strict mtime window is
 * exactly the caution wanted, and waiting out the 30s window costs nothing next
 * to destroying a transcript that is still being written.
 */
function liveHoldersOf(target: smut.ResolvedSession, ignoreMetadataWrite = false): { fileLive: boolean; bridges: { stationSessionId: string; busy: boolean }[] } {
  const bridges = liveSessions()
    .filter((s) => s.sdkSessionId === target.sessionId)
    .map((s) => ({ stationSessionId: s.id, busy: s.busy }));
  const fileLive =
    watcher.isSessionLive(target.encodedDir, target.sessionId) &&
    !(ignoreMetadataWrite && smut.lastWriteWasMetadata(target.filePath));
  return { fileLive, bridges };
}

function sessionMutationFail(res: http.ServerResponse, err: unknown): boolean {
  if (err instanceof smut.SessionMutationError) {
    sendJson(res, err.status, { error: err.message, code: err.code, ...err.detail });
    return true;
  }
  if (err instanceof sessionClosed.SessionCloseError) { // FEAT-168 r6 — a close never stores a guessed watermark
    sendJson(res, err.status, { error: err.message, code: err.code });
    return true;
  }
  sendJson(res, 500, { error: (err as Error).message, code: 'unknown' });
  return true;
}

/** The shape the UI re-renders a row from after any mutation. */
function sessionStateOf(t: smut.ResolvedSession, meta: smut.TitleMeta) {
  const hm = hist.readSessionMeta(t.filePath, t.encodedDir);
  return {
    sessionId: t.sessionId,
    encodedDir: t.encodedDir,
    cwd: t.cwd,
    displayTitle: meta.customTitle ?? hm?.displayTitle ?? '(untitled session)',
    customTitle: meta.customTitle,
    autoTitle: meta.autoTitle ?? hm?.title ?? null,
    titleSource: smut.titleSourceOf(meta),
    titleMetaSampled: meta.sampled,
    pinned: meta.pinned,
    closed: sessionClosed.isSessionClosed(t.sessionId, t.filePath), // FEAT-168 — the same derived read the list uses
    tag: meta.tag,
  };
}

/**
 * PATCH  /api/sessions/:sessionId   {title?, pinned?, dir?}
 * DELETE /api/sessions/:sessionId   ?dir=&confirm=<sessionId>
 *
 * `dir` is the ENCODED store dir the sidebar already holds. It is optional only
 * while exactly one store dir holds the id; otherwise the resolver 409s with
 * the candidates rather than guessing (this machine dual-boots, so the same
 * transcript routinely exists under two dirs).
 */
async function handleSessionMutation(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  sessionId: string,
  method: 'PATCH' | 'DELETE',
): Promise<boolean> {
  let body: Record<string, unknown>;
  try {
    body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
  } catch (err) {
    sendJson(res, err instanceof HttpError ? err.status : 400, { error: (err as Error).message });
    return true;
  }

  if (method === 'DELETE') {
    /*
     * CONFIRMATION IS THE ECHOED SESSION ID, not a boolean.
     *
     * A bare `DELETE /api/sessions/:id` — the request a mis-wired button or a
     * retried fetch would send — does nothing. `?confirm=1` is not enough
     * either: the caller has to name the exact session it means, so a confirm
     * token copied onto the wrong row cannot fire.
     */
    const confirm = url.searchParams.get('confirm') ?? (typeof body.confirm === 'string' ? body.confirm : null);
    if (confirm !== sessionId) {
      sendJson(res, 400, {
        error:
          `refusing to delete session ${sessionId}: this route destroys real transcript history, so it requires the session id echoed back as confirmation ` +
          `(?confirm=${sessionId}, or {"confirm":"${sessionId}"} in the body). Received ${JSON.stringify(confirm)}.`,
        code: 'confirmation-required',
        deleted: false,
        sessionId,
      });
      return true;
    }
    let target: smut.ResolvedSession;
    try {
      target = smut.resolveSession(sessionId, url.searchParams.get('dir') ?? (typeof body.dir === 'string' ? body.dir : null), declaredStore);
    } catch (err) {
      return sessionMutationFail(res, err);
    }
    const live = liveHoldersOf(target);
    if (live.fileLive || live.bridges.length) {
      // Deliberately NOT overridable by ?force=1: unlike stopping a container,
      // there is no recovery path worth offering for deleting a transcript that
      // is still being appended to. Close the session first.
      sendJson(res, 409, {
        error:
          `refusing to delete session ${sessionId}: it is LIVE (${live.fileLive ? 'its file was written to within the live window' : 'no recent write'}` +
          `${live.bridges.length ? `, ${live.bridges.length} dashboard bridge(s) attached` : ''}). ` +
          `Close the session and let it settle, then retry. There is no force flag for this.`,
        code: 'live-session',
        deleted: false,
        sessionId,
        encodedDir: target.encodedDir,
        fileLive: live.fileLive,
        liveSessions: live.bridges,
      });
      return true;
    }
    try {
      const report = await smut.destroy(target);
      sendJson(res, 200, { deleted: true, ...report });
    } catch (err) {
      return sessionMutationFail(res, err);
    }
    return true;
  }

  /* ---- PATCH ---- */
  let patch;
  try {
    patch = validateSessionPatch(body);
  } catch (err) {
    sendJson(res, 400, { error: (err as Error).message });
    return true;
  }
  let target: smut.ResolvedSession;
  try {
    target = smut.resolveSession(sessionId, patch.dir ?? url.searchParams.get('dir'), declaredStore);
  } catch (err) {
    return sessionMutationFail(res, err);
  }
  /*
   * A rename or a pin only APPENDS a metadata entry, so it cannot corrupt a
   * transcript the way a delete can — but a live CLI holds its own view of the
   * title and would keep writing under it. Refuse unless forced, and say so.
   */
  // FEAT-168: `closed` is Orchard's own label (session-closed.ts) and never
  // touches the transcript, so it is independent of pin/title. A close-only PATCH has the /close route's contract: closing is a LABEL, so a
  // live session may be closed (no live refusal). Title/pin keep the live guard.
  const closeOnly = patch.closed !== undefined && patch.title === undefined && patch.pinned === undefined;
  const live = liveHoldersOf(target, true);
  if (!closeOnly && (live.fileLive || live.bridges.length) && url.searchParams.get('force') !== '1') {
    sendJson(res, 409, {
      error:
        `session ${sessionId} is live — a rename/pin appends to the file it is currently writing, and the running CLI will not notice the change. ` +
        `Close it first, or retry with ?force=1.`,
      code: 'live-session',
      sessionId,
      encodedDir: target.encodedDir,
      fileLive: live.fileLive,
      liveSessions: live.bridges,
    });
    return true;
  }
  try {
    let meta = smut.readTitleMeta(target.filePath);
    if (patch.title !== undefined) meta = await smut.rename(target, patch.title);
    if (patch.pinned !== undefined) meta = await smut.setPinned(target, patch.pinned, url.searchParams.get('force') === '1');
    // FEAT-168: Orchard's own store; the transcript is only READ (the close watermark), never written.
    if (patch.closed !== undefined) sessionClosed.setSessionClosed(target, patch.closed);
    sendJson(res, 200, { session: sessionStateOf(target, meta) });
  } catch (err) {
    return sessionMutationFail(res, err);
  }
  return true;
}

/**
 * POST   /api/sessions/:sessionId/pin  [?dir=&force=1]
 * DELETE /api/sessions/:sessionId/pin  [?dir=&force=1]
 *
 * The same operation PATCH {pinned} performs, given its own verb because the
 * context menu fires a pin toggle on its own and a POST/DELETE pair is the
 * honest shape for "add/remove this one flag" — no body to get wrong, and it
 * cannot accidentally carry a title along with it. PATCH stays the rename path.
 */
async function handleSessionPin(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  sessionId: string,
  pinned: boolean,
): Promise<boolean> {
  let body: Record<string, unknown> = {};
  try {
    body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
  } catch {
    body = {};
  }
  let target: smut.ResolvedSession;
  try {
    target = smut.resolveSession(sessionId, url.searchParams.get('dir') ?? (typeof body.dir === 'string' ? body.dir : null), declaredStore);
  } catch (err) {
    return sessionMutationFail(res, err);
  }
  const live = liveHoldersOf(target, true);
  if ((live.fileLive || live.bridges.length) && url.searchParams.get('force') !== '1') {
    sendJson(res, 409, {
      error: `session ${sessionId} is live — pinning appends to the file it is currently writing. Close it first, or retry with ?force=1.`,
      code: 'live-session',
      sessionId,
      encodedDir: target.encodedDir,
      fileLive: live.fileLive,
      liveSessions: live.bridges,
    });
    return true;
  }
  try {
    const meta = await smut.setPinned(target, pinned, url.searchParams.get('force') === '1');
    sendJson(res, 200, { session: sessionStateOf(target, meta) });
  } catch (err) {
    return sessionMutationFail(res, err);
  }
  return true;
}

/**
 * POST   /api/sessions/:sessionId/close  [?dir=]   — mark CLOSED (done)
 * DELETE /api/sessions/:sessionId/close  [?dir=]   — reopen
 *
 * FEAT-168. Shaped like the pin route, but the label is Orchard's OWN fact
 * (session-closed.ts in the data dir), so the transcript is never written (a
 * close only READS its latest input prompt as the watermark; 503 if it cannot):
 * there is no tag to collide with, no force, and no live-session
 * refusal (closing is a label — "nothing pending" — not a lifecycle action, so a
 * running session may be closed). The session must exist (resolveSession), so a
 * label is never minted for an id with no transcript.
 */
async function handleSessionClose(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  sessionId: string,
  closed: boolean,
): Promise<boolean> {
  let body: Record<string, unknown> = {};
  try {
    body = ((await readBody(req)) ?? {}) as Record<string, unknown>;
  } catch {
    body = {};
  }
  let target: smut.ResolvedSession;
  try {
    target = smut.resolveSession(sessionId, url.searchParams.get('dir') ?? (typeof body.dir === 'string' ? body.dir : null), declaredStore);
  } catch (err) {
    return sessionMutationFail(res, err);
  }
  try {
    sessionClosed.setSessionClosed(target, closed);
    sendJson(res, 200, { session: sessionStateOf(target, smut.readTitleMeta(target.filePath)) });
  } catch (err) {
    return sessionMutationFail(res, err);
  }
  return true;
}

/* ------------------------------------------------------------- browser API */

/**
 * GET  /api/projects/:id/browser/status
 * POST /api/projects/:id/browser/start | /stop | /reap
 *
 * Mirrors the container routes: real errors with the adapter's own output
 * attached, and a 409 when a destructive action would pull the browser out from
 * under live sessions.
 */
function handleBrowserRoute(
  res: http.ServerResponse,
  projectId: string,
  action: string | undefined,
  method: string,
  url: URL,
): boolean {
  const project = reg.getProject(projectId);
  if (!project) return notFound(res, `no project ${projectId}`);

  const avail = browser.available();
  const settings = reg.browserSettingsOf(project);

  const fail = (err: unknown) => {
    const e = err as Error;
    const be = err instanceof browser.BrowserError ? err : null;
    sendJson(res, be?.code === 'adapter-missing' ? 503 : 500, {
      error: e.message,
      code: be?.code ?? 'unknown',
      detail: be?.detail || undefined,
      running: false,
      projectId,
    });
    return true;
  };

  try {
    if ((action === 'status' || action === undefined) && method === 'GET') {
      // Status answers even when the adapter is missing or the browser is off —
      // the UI needs to render *why* it cannot be used, not a bare error.
      if (!avail.ok) {
        sendJson(res, 200, {
          projectId, enabled: settings.enabled, available: false, reason: avail.message,
          running: false, socket: null, repo: browser.repoDir(),
        });
        return true;
      }
      const st = browser.status(project);
      sendJson(res, 200, {
        projectId,
        enabled: settings.enabled,
        idleMs: settings.idleMs,
        available: true,
        repo: browser.repoDir(),
        ...st,
        // Mounted into the container only when isolation is container.
        containerMounts: project.isolation === 'container' ? browser.browserBinds(project) : [],
      });
      return true;
    }
    if (method !== 'POST') {
      sendJson(res, 405, { error: `method ${method} not allowed on /browser/${action ?? ''}` });
      return true;
    }
    if (!avail.ok) return fail(new browser.BrowserError('adapter-missing', avail.message));

    switch (action) {
      case 'start': {
        if (!settings.enabled && url.searchParams.get('force') !== '1') {
          sendJson(res, 409, {
            error: `project ${projectId} does not have the stealth browser enabled — turn on settings.browser.enabled first, or retry with ?force=1`,
            code: 'not-enabled',
            enabled: false,
          });
          return true;
        }
        sendJson(res, 200, { projectId, ...browser.start(project, settings.idleMs ?? undefined) });
        return true;
      }
      case 'stop': {
        /*
         * Live sessions have the MCP shim connected to this socket. Stopping the
         * browser under them makes every later browser tool call fail with a
         * connection error the model cannot explain, so it needs the same
         * explicit force as the container routes.
         */
        const live = liveSessionsForProject(projectId).filter((s) => s.browserAttached);
        if (live.length && url.searchParams.get('force') !== '1') {
          sendJson(res, 409, {
            error: `refusing to stop the browser: ${live.length} live session(s) have it attached and their browser tools would start failing. Close them first, or retry with ?force=1.`,
            code: 'live-sessions',
            liveSessions: live.map((s) => ({ stationSessionId: s.id, sdkSessionId: s.sdkSessionId })),
          });
          return true;
        }
        const r = browser.stop(project);
        sendJson(res, 200, { projectId, ...r, forcedOverLiveSessions: live.map((s) => s.id) });
        return true;
      }
      case 'reap':
        sendJson(res, 200, browser.reap());
        return true;
      default:
        return notFound(res, `no browser action "${action}"`);
    }
  } catch (err) {
    return fail(err);
  }
}

/* ---------------------------------------------------------- snapshots API */

/**
 * GET    /api/projects/:id/snapshots
 * POST   /api/projects/:id/snapshots                  {label?}
 * POST   /api/projects/:id/snapshots/:snapId/restore  [?force=1]
 * DELETE /api/projects/:id/snapshots/:snapId
 *
 * Failure discipline is the container route's: a reflink that could not happen
 * is a real error carrying the real reason, never a cheerful 200. In particular
 * nothing here EVER falls back to a byte-for-byte copy.
 */
async function handleSnapshotsRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  projectId: string,
  snapId: string | undefined,
  tail: string | undefined,
  method: string,
  url: URL,
): Promise<boolean> {
  const project = reg.getProject(projectId);
  if (!project) return notFound(res, `no project ${projectId}`);

  const fail = (err: unknown) => {
    const e = err as Error;
    const se = err instanceof snaps.SnapshotError ? err : null;
    // 409 for "this machine/layout cannot do it" (a conflict with reality the
    // user can fix), 500 for anything genuinely unexpected.
    const status = se && ['cross-filesystem', 'reflink-unsupported', 'store-inside-project', 'no-project-dir'].includes(se.code)
      ? 409
      : se?.code === 'no-snapshot'
        ? 404
        : 500;
    sendJson(res, status, { error: e.message, code: se?.code ?? 'unknown', detail: se?.detail ?? null, projectId });
    return true;
  };

  try {
    /* ---- collection ---- */
    if (snapId === undefined) {
      if (method === 'GET') {
        const cfg = reg.snapshotSettingsOf(project);
        sendJson(res, 200, {
          projectId,
          // Resolved, so the UI never has to re-implement the `enabled: null`
          // auto rule and disagree with the server about it.
          settings: cfg,
          store: snaps.projectSnapshotDir(projectId),
          fsType: snaps.fsTypeOf(project.hostPath),
          snapshots: snaps.list(projectId).map(snaps.toSummary),
        });
        return true;
      }
      if (method === 'POST') {
        const body = (await readBody(req)) as { label?: unknown };
        if (body.label !== undefined && body.label !== null && typeof body.label !== 'string') {
          sendJson(res, 400, { error: 'label must be a string or null' });
          return true;
        }
        const r = snaps.create(project, { reason: 'manual', label: (body.label as string | null) ?? null });
        sendJson(res, r.deduped ? 200 : 201, {
          snapshot: snaps.toSummary(r.meta),
          // Truthful: a dedupe is NOT a new snapshot, and the UI must not append
          // a second row for it.
          deduped: r.deduped,
          pruned: r.pruned,
        });
        return true;
      }
      sendJson(res, 405, { error: `method ${method} not allowed on /snapshots` });
      return true;
    }

    /* ---- one snapshot ---- */
    if (tail === undefined && method === 'DELETE') {
      const existed = snaps.remove(projectId, snapId);
      if (!existed) return notFound(res, `no snapshot ${snapId} for project ${projectId}`);
      sendJson(res, 200, { deleted: snapId, remaining: snaps.list(projectId).length });
      return true;
    }
    if (tail === undefined && method === 'GET') {
      const m = snaps.get(projectId, snapId);
      if (!m) return notFound(res, `no snapshot ${snapId} for project ${projectId}`);
      sendJson(res, 200, { snapshot: m });
      return true;
    }

    if (tail === 'restore') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: `method ${method} not allowed on /snapshots/${snapId}/restore` });
        return true;
      }
      /*
       * LIVE-SESSION GUARD. Same shape as the container route.
       *
       * Restoring under a live session swaps the working tree out from beneath
       * an agent that is mid-edit: its next write lands in a tree it never read,
       * and the transcript stops describing reality. Refuse, and on ?force=1 say
       * exactly who gets disrupted rather than reporting a bare success.
       */
      const live = liveSessionsForProject(projectId);
      const forced = url.searchParams.get('force') === '1';
      if (live.length && !forced) {
        sendJson(res, 409, {
          error:
            `refusing to restore snapshot ${snapId} into ${project.hostPath}: ${live.length} session(s) are LIVE on this project. ` +
            `A restore replaces the working tree underneath them — an agent mid-edit would continue against a tree it never read, ` +
            `and any file it writes next could resurrect the state you are trying to undo. ` +
            `Close them first, or retry with ?force=1.`,
          code: 'live-sessions',
          liveSessions: live.map((s) => ({
            stationSessionId: s.id,
            sdkSessionId: s.sdkSessionId,
            busy: s.busy,
            // "busy" is the sharp end: a busy session is actively mid-turn.
            disruption: s.busy
              ? 'MID-TURN: the agent is running right now and will keep writing into the restored tree'
              : 'idle but attached: its next turn starts from a tree it has not read',
          })),
          containerName: project.isolation === 'container' ? cm.containerName(projectId) : null,
        });
        return true;
      }
      const report = snaps.restore(project, snapId, { forced: forced && live.length > 0 });
      sendJson(res, 200, {
        ...report,
        // Anything forced over a live session says so in the success payload too,
        // so "it worked" is never mistaken for "nothing was disrupted".
        forcedOverLiveSessions: forced ? live.map((s) => ({ stationSessionId: s.id, sdkSessionId: s.sdkSessionId, busy: s.busy })) : [],
        note:
          `Restored the tree as of ${report.snapshotCreatedAt}. ` +
          `Excluded directories were NOT captured and were left exactly as they are: ` +
          `${report.preservedExcluded.length ? report.preservedExcluded.join(', ') : 'none present'} ` +
          `(exclusions: ${report.exclusions.join(', ') || 'none'}). ` +
          `${report.removed.length ? `Removed ${report.removed.length} top-level entr(y/ies) that did not exist in the snapshot: ${report.removed.join(', ')}. ` : 'Nothing extra needed removing. '}` +
          `Undo this with snapshot ${report.preRestoreSnapshotId}.` +
          (report.cleanupWarning ? ` Note: ${report.cleanupWarning}` : ''),
      });
      return true;
    }

    return notFound(res, `no route ${method} ${url.pathname}`);
  } catch (err) {
    return fail(err);
  }
}

/* ---------------------------------------------------------- container API */

/**
 * GET  /api/projects/:id/container/status
 * POST /api/projects/:id/container/start | /stop | /rebuild
 *
 * Every failure here is reported as a real error with the docker detail
 * attached. Nothing in this file may answer "ok" for a container that isn't
 * actually running.
 */
/**
 * FEAT-151 — the runtime version + on-demand host-SDK update surface.
 *
 * A dedicated sub-handler mirroring handleContainerRoute, reusing sendJson /
 * readBody. Two runtimes are surfaced (host SDK-bundled CLI, container baked
 * CLI); only the HOST one updates in place here — the container update WRITES the
 * provision.json pin (finding #5) and leaves the rebuild to each project's own
 * schedule (never force-restarting a live container).
 */
async function handleRuntimeRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  action: string | undefined,
  method: string,
): Promise<boolean> {
  // GET /api/runtime/version — versions + update-available. Best-effort registry;
  // never 500 on a network error (the payload carries latest.error instead).
  if ((action === 'version' || action === undefined) && method === 'GET') {
    const base = await rt.runtimeVersionPayload();
    // Container is PER-PROJECT (finding #8): the machine-level facts are the
    // desired pin and the target it must track (the host SDK's bundled CLI),
    // plus each container project's ACTUAL baked image CLI. Nothing is inferred
    // "up to date" from an unknown; a missing label reads as null.
    // FEAT-157: containers no longer carry a pinned CLI. Each gets the host SDK's own
    // boot-proven binary as a layer, so "desired" IS the host's; nothing can lag it.
    const targetCli = rt.bundledCliVersion(); // the CLI the host SDK bundles (disk)
    const desiredCli = rt.BOOT_CLI_VERSION ?? targetCli ?? 'unknown';
    const pinBehindTarget = false;
    const projects = reg.listProjects()
      .filter((p) => p.isolation === 'container')
      .map((p) => {
        try {
          const st = cm.containerProvisionState(p);
          return { id: p.id, name: p.name, state: st.state, custom: st.custom, imageClaudeVersion: st.imageClaudeVersion };
        } catch (err) {
          return { id: p.id, name: p.name, state: 'unknown', custom: false, imageClaudeVersion: null, error: (err as Error).message };
        }
      });
    sendJson(res, 200, {
      ...base,
      container: {
        desiredCli,
        targetCli,
        latestCli: base.latest.cli,
        pinBehindTarget,
        projects,
      },
    });
    return true;
  }

  if (method !== 'POST') {
    sendJson(res, 405, { error: `method ${method} not allowed on /runtime/${action ?? ''}` });
    return true;
  }

  /*
   * finding #2 — ORIGIN + CONTENT-TYPE GUARD on the mutation. The global Host
   * check runs already; readBody parses any content-type, and the WS Origin
   * allowlist does not cover HTTP. So a foreign page could text/plain-POST valid
   * JSON to localhost. Reject cross-origin/null-listed origins and any non-JSON
   * content type BEFORE spawning npm or touching provision.json. A browser always
   * sends Origin on a cross-site fetch; a missing Origin is a non-browser client
   * (CLI/curl) and is allowed, exactly like the WS handshake rule.
   */
  const origin = req.headers.origin as string | undefined;
  if (origin !== undefined && !originAllowed(origin)) {
    sendJson(res, 403, { error: `forbidden: Origin "${origin}" not allowed` });
    return true;
  }
  const ctype = String(req.headers['content-type'] ?? '');
  if (!/^application\/json\b/i.test(ctype)) {
    sendJson(res, 415, { error: `unsupported content-type ${JSON.stringify(ctype || '(none)')}; application/json required` });
    return true;
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await readBody(req)) as Record<string, unknown>;
  } catch (err) {
    sendJson(res, 400, { error: `invalid JSON body: ${(err as Error).message}` });
    return true;
  }

  // POST /api/runtime/update { target:'host', version? } — install & pin the SDK.
  if (action === 'update') {
    const target = body.target ?? 'host';
    if (target !== 'host') {
      sendJson(res, 400, { error: `target ${JSON.stringify(target)} is not updatable in place; use the container pin route`, code: 'bad-target' });
      return true;
    }
    const version = body.version === undefined ? undefined : String(body.version);
    try {
      const result = await rt.updateHostRuntime({ version });
      if (!result.ok) {
        sendJson(res, 500, result);
        return true;
      }
      sendJson(res, 200, result);
      return true;
    } catch (err) {
      if (err instanceof rt.UpdateInProgressError) {
        sendJson(res, 409, { ok: false, error: err.message, code: 'update-in-progress' });
        return true;
      }
      sendJson(res, 500, { ok: false, error: (err as Error).message });
      return true;
    }
  }

  // POST /api/runtime/container-pin — RETIRED by FEAT-157. The container CLI is no
  // longer a pin in provision.json: every container gets the host SDK's own
  // boot-proven CLI as a thin layer, so there is nothing to update by hand. 410 with
  // the reason, rather than a silent success that changes nothing.
  if (action === 'container-pin') {
    sendJson(res, 410, {
      ok: false,
      code: 'container-cli-follows-host',
      error: 'The container Claude CLI now follows the host SDK automatically (FEAT-157): each container gets the host\'s CLI as a thin layer at its next launch with no live session. There is no container pin to update.',
      version: rt.BOOT_CLI_VERSION,
    });
    return true;
  }

  return notFound(res, `no runtime action "${action ?? ''}"`);
}

async function handleContainerRoute(
  res: http.ServerResponse,
  projectId: string,
  action: string | undefined,
  method: string,
  url: URL,
): Promise<boolean> {
  const project = reg.getProject(projectId);
  if (!project) return notFound(res, `no project ${projectId}`);

  if (project.isolation === 'sandbox') {
    sendJson(res, 501, {
      error: 'isolation "sandbox" (bubblewrap) is modelled but not implemented',
      isolation: 'sandbox',
      projectId,
    });
    return true;
  }
  if (project.isolation !== 'container') {
    sendJson(res, 409, {
      error: `project ${projectId} has isolation "${project.isolation}" — set it to "container" first`,
      isolation: project.isolation,
    });
    return true;
  }

  const fail = (err: unknown) => {
    const e = err as Error;
    const ce = err instanceof cm.ContainerError ? err : null;
    sendJson(res, ce?.code === 'docker-missing' || ce?.code === 'docker-unavailable' ? 503 : ce?.code === 'live-sessions' ? 409 : 500, {
      error: e.message,
      code: ce?.code ?? 'unknown',
      state: 'error',
      containerName: cm.containerName(projectId),
    });
    return true;
  };

  /*
   * ARCH-022 — no guard here. Whether start/stop/rebuild/remove may destroy anything is decided by the
   * container lifecycle authority INSIDE the operation (the project's FIFO slot), from the lease set it
   * holds, and enforced again at the docker call itself. A refusal comes back as `live-sessions` (409).
   * The per-route cached-status guard that used to stand here was one of the enumerated doors (BUG-214).
   */

  try {
    if ((action === 'status' || action === undefined) && method === 'GET') {
      if (cm.isBuilding(project.id)) {
        sendJson(res, 200, {
          state: 'building', containerName: cm.containerName(project.id), image: cm.imageNameFor(project),
          ...(cm.imageSourceOf(project) === 'dockerfile' ? { dockerfile: cm.dockerfileStatus(project) } : {}),
          ...(grantRebuild.viewOf(project.id) ? { grantRebuild: grantRebuild.viewOf(project.id) } : {}),
          access: accessDrawerView(project),
        });
        return true;
      }
      // FEAT-175: a pending/running/failed git-grant rebuild rides on the status the drawer already reads.
      const gr = grantRebuild.viewOf(project.id);
      // FEAT-200 r6: approved-pending requests (the drawer warns before a save that would cancel one) and a host port
      // the user set that docker refused (shown with docker's reason, so a failing launch is not a mystery).
      sendJson(res, 200, { ...cm.statusOf(project), ...(gr ? { grantRebuild: gr } : {}), access: accessDrawerView(project) });
      return true;
    }
    /*
     * FEAT-175 — POST /api/projects/:id/container/grant-rebuild[?force=1]: the user's action on a
     * pending/failed git-grant rebuild. Without force: retry now (still only when no session is working).
     * With force: consent to stop the work that blocks it — those sessions are closed (they resume on their
     * next message) and the container is recreated. 404 when nothing is pending.
     */
    if (action === 'grant-rebuild' && method === 'POST') {
      const force = url.searchParams.get('force') === '1';
      const r = await grantRebuild.request(project.id, { force });
      console.warn(`[orchard] FEAT-175: ${project.name}: grant rebuild ${force ? '"Rebuild now"' : 'retry'} by the user — ${r.outcome}`);
      sendJson(res, 200, { ok: !/^(refused|dropped)/.test(r.outcome), outcome: r.outcome, grantRebuild: r.view });
      return true;
    }
    /*
     * FEAT-155 round 5 — GET /api/projects/:id/container/build: the project
     * Dockerfile build — state, error, the last good image, and the (sanitised)
     * log tail. Read-only; 404 when the project does not build from a Dockerfile.
     */
    if (action === 'build' && method === 'GET') {
      if (cm.imageSourceOf(project) !== 'dockerfile') {
        sendJson(res, 404, { error: `project ${projectId} does not build its image from a Dockerfile (set container.dockerfile)` });
        return true;
      }
      const rec = buildRecord(project.id);
      sendJson(res, 200, { ...cm.dockerfileStatus(project), log: rec.log });
      return true;
    }
    if (method !== 'POST') {
      sendJson(res, 405, { error: `method ${method} not allowed on /container/${action ?? ''}` });
      return true;
    }
    /*
     * ?force=1 is consent for the sessions holding the project AT REQUEST TIME only: their leases are
     * captured now, their sessions closed, and the operation reaps and waits for exactly those. A session
     * admitted after this request is protected.
     */
    const force = url.searchParams.get('force') === '1';
    const forceOver = force && action !== 'start' ? lifecycle.leasesOf(projectId).map((l) => l.id) : undefined;
    const forcedSessions = force && action !== 'start' ? liveSessionsForProject(projectId).map((s) => s.id) : [];
    if (forceOver) for (const s of liveSessionsForProject(projectId)) void s.close(`container ${action} (forced)`).catch(() => {});
    const withCasualties = (status: unknown) =>
      forcedSessions.length ? { ...(status as object), forcedOverLiveSessions: forcedSessions } : status;
    const current = () => reg.getProject(projectId);
    // FEAT-175: a user Start/Stop/Rebuild/Remove may resolve (or create) a pending git-grant rebuild — look again after it.
    res.once('finish', () => grantRebuild.nudge());
    switch (action) {
      case 'start': {
        // An image-only change defers under held leases; any other drift refuses (409) — never recreates.
        sendJson(res, 200, await cm.ensureContainer(project, { current }));
        return true;
      }
      case 'stop': {
        sendJson(res, 200, withCasualties(await cm.stopContainer(project, { current, forceOver })));
        return true;
      }
      case 'rebuild': {
        sendJson(res, 200, withCasualties(await cm.rebuildContainer(project, { current, forceOver })));
        return true;
      }
      case 'remove': {
        sendJson(res, 200, withCasualties(await cm.removeProjectContainer(project, { current, forceOver })));
        return true;
      }
      default:
        return notFound(res, `no container action "${action}"`);
    }
  } catch (err) {
    return fail(err);
  }
}

/* ------------------------------------------------------------------- server */

/**
 * BUG-076 — the browser same-origin policy does NOT gate WebSocket *connection
 * establishment*: a cross-origin attacker page can open `ws://127.0.0.1:PORT/ws`
 * and send a `start` (incl. `bypassPermissions`) unless the SERVER checks the
 * Origin header it is required to send. The 127.0.0.1 binding is not, on its
 * own, the boundary the README implied. Two proportionate checks close it:
 *
 *  - Origin allowlist on the WS upgrade: a browser ALWAYS attaches `Origin` to a
 *    cross-site handshake, so a foreign origin is rejected — while a MISSING
 *    Origin (the CLI, dispatch runner, any non-browser client) is allowed, and
 *    the same-origin dashboard's `http://127.0.0.1:PORT` matches.
 *  - Host allowlist on both HTTP and WS: blunts DNS-rebinding, where a stable
 *    attacker domain resolves to 127.0.0.1 so the page is "same-origin" to
 *    itself — the Host header then carries the attacker domain, not
 *    127.0.0.1/localhost, and the request is rejected before any handler runs.
 *
 * Both allowlists are env-overridable (comma-separated, ADDED to the localhost
 * defaults) for legitimate reverse-proxy setups.
 */
const ALLOWED_ORIGINS = new Set<string>([
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`,
  ...(process.env.CLAUDE_STATION_ALLOWED_ORIGINS ?? '')
    .split(',').map((s) => s.trim()).filter(Boolean),
]);
const ALLOWED_HOSTS = new Set<string>([
  `127.0.0.1:${PORT}`,
  `localhost:${PORT}`,
  ...(process.env.CLAUDE_STATION_ALLOWED_HOSTS ?? '')
    .split(',').map((s) => s.trim()).filter(Boolean),
]);
/* ═══════════════ FEAT-157 — base-update answers over HTTP (logic: base-updates.ts) ═══ */

async function handleBaseUpdate(req: http.IncomingMessage, res: http.ServerResponse, p: reg.Project, actor: 'user' | 'agent'): Promise<boolean> {
  const origin = req.headers.origin as string | undefined;
  if (origin !== undefined && !originAllowed(origin)) { sendJson(res, 403, { error: `forbidden: Origin "${origin}" not allowed` }); return true; }
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) {
    sendJson(res, 415, { error: 'application/json required' });
    return true;
  }
  let body: Record<string, unknown>;
  try { body = ((await readBody(req)) ?? {}) as Record<string, unknown>; } catch (err) { sendJson(res, 400, { error: (err as Error).message }); return true; }
  const out = await applyBaseUpdate(p.id, actor, body);
  sendJson(res, out.status, out.body);
  return true;
}

// FEAT-157 — a container project's agent answers its OWN project's notice over its dispatch socket.
registerBaseOp();

/**
 * No `Origin` header = a non-browser client (CLI / dispatch / curl): browsers
 * always attach one to a cross-site WS handshake, so absence means the same-
 * origin policy is simply not in play. Present ⇒ must be on the allowlist.
 */
function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  return ALLOWED_ORIGINS.has(origin);
}
/** HTTP/1.1 requires Host; a foreign/absent Host is a rebinding signal → reject. */
function hostAllowed(host: string | undefined): boolean {
  return host !== undefined && ALLOWED_HOSTS.has(host);
}

const server = http.createServer((req, res) => {
  if (!hostAllowed(req.headers.host)) {
    // BUG-076: DNS-rebinding guard — a foreign Host means the request did not
    // arrive via the localhost boundary. Reject before routing.
    res.writeHead(403, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'forbidden: Host not allowed' }));
    return;
  }
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);
  void (async () => {
    try {
      if (url.pathname.startsWith('/api/')) {
        if (await handleApi(req, res, url)) return;
        sendJson(res, 404, { error: `no route ${req.method} ${url.pathname}` });
        return;
      }
      if (serveStatic(res, url.pathname)) return;
      sendJson(res, 404, { error: `not found: ${url.pathname}` });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      sendJson(res, status, { error: (err as Error).message });
    }
  })();
});

/**
 * BUG-043 — THE ONE PLACE that decides what a dropped driving socket does to a
 * session. Both ways a socket goes away route here: the client's explicit
 * `{type:'close'}` (sent by `closeSocket()` on EVERY session switch / New /
 * navigation / reopen) and a raw `ws.on('close')`.
 *
 * The decision used to be `busy ? detach() : close()`, and `busy` is TURN-scoped:
 * it goes false at `result` while background subagents keep working. So a
 * session with live background agents looked idle, got CLOSED, and `close()`
 * reaps the broker — whose unconditional SIGTERM at 150s then killed the agents
 * (measured 3/3 at 150.1/149.2/150.0s). The close decision therefore has to ask
 * BOTH questions: is a turn in flight (BUG-018's detach, unchanged), and does
 * live work exist that OUTLIVES the turn (ARCH-002's question, answered by
 * `workLifetime()` from the engine's own declaration).
 *
 * THE `unknown` BIAS, stated rather than silently chosen: `unknown` DETACHES.
 * A wrong `close` destroys in-flight work silently and unrecoverably (the whole
 * cost of this bug); a wrong `detach` leaves one idle CLI alive, visible in the
 * registry, closable by hand — and BOUNDED: the detach-close fuse rechecks the
 * lifetime on a loop and closes the moment it resolves to `no` or the process
 * probe (the liveness authority's rung) says the CLI is gone. The costs are not
 * symmetric, so the tie goes to keeping the work. `unknown` is reachable two
 * ways, both transient by construction: (1) a `reported` runtime inside the
 * pre-signal window (a background dispatch was observed but the engine's level
 * frame has not landed yet — resolved by the frame, or by a bounded expiry);
 * (2) an `absent` runtime (Codex) with an agent row still running — resolved
 * when the row settles (and every row settles at `result` on such a runtime,
 * so its idle sessions answer `no` and close exactly as before this fix).
 */
/**
 * BUG-187 I1 — which registered project a surviving broker belongs to. A
 * broker spawned since BUG-187 records `projectId` in its meta; an older one
 * does not, so its CLI's working directory (the project's hostPath, which is
 * the cwd every direct session is spawned in) is matched against the registry.
 */
function projectForSurvivor(st: HostStatus): ReturnType<typeof reg.getProject> {
  if (st.projectId) {
    const p = reg.getProject(st.projectId);
    if (p) return p;
  }
  for (const pid of [st.claudePid, st.hostPid]) {
    if (!pid) continue;
    let cwd: string | null = null;
    try { cwd = fs.realpathSync(`/proc/${pid}/cwd`); } catch { cwd = null; }
    if (!cwd) continue;
    for (const p of reg.listProjects()) {
      if (p.isolation !== 'direct') continue;
      let hp = p.hostPath;
      try { hp = fs.realpathSync(p.hostPath); } catch { /* keep as-is */ }
      if (hp === cwd) return p;
    }
  }
  return null;
}

/**
 * BUG-293 — the session's LIVE permission mode, for a client that is not
 * attached to its stream (a history-parked tab, or one whose join has not
 * landed yet). An attached client gets the same facts pushed (effective-config
 * fans out to every client — FEAT-197); this is the read for everyone else, so
 * no tab falls back to its own localStorage guess for a session that is running.
 */
function livePermissionFacts(b: AgentSession, sdkId?: string): Record<string, unknown> {
  try {
    const ec = b.effectiveConfig() as {
      effective?: { permissionMode?: string; model?: string | null; effort?: string | null };
      permissionModeSource?: string;
      permissionModePendingNextTurn?: string;
    };
    const mode = ec.effective?.permissionMode;
    const out: Record<string, unknown> = {};
    // BUG-313 r7 — carry the server-owned record's monotonic `settingsRev` on the
    // live-bridge row too. The bridge is the freshest owner of the MODE, but the
    // client's per-session chokepoint (ingestPermRecord) gates every ingestion on a
    // strictly-newer rev, so a row WITHOUT a rev was the one hole a late/out-of-order
    // poll could use to roll a device back. The record is the one rev authority
    // (applied-then-persisted on every accepted change, same counter the push carries).
    if (sdkId) {
      const rec = getSessionSettings(sdkId);
      if (rec) out.settingsRev = rec.rev;
    }
    if (typeof mode === 'string') {
      out.permissionMode = mode;
      out.permissionModeSource = ec.permissionModeSource ?? null;
      if (ec.permissionModePendingNextTurn) out.permissionModePendingNextTurn = ec.permissionModePendingNextTurn;
    }
    // BUG-313 — model/effort travel on the same live row so an attached tab paints
    // the true live values (not just permissionMode). A driving bridge is the
    // freshest owner; the stored record backfills rows that have no bridge.
    if (ec.effective && 'model' in ec.effective) out.model = ec.effective.model ?? null;
    if (ec.effective && 'effort' in ec.effective) out.effort = ec.effective.effort ?? null;
    return out;
  } catch { return {}; }
}

/**
 * BUG-313 — the server-owned per-session settings for a row that has NO live
 * bridge on this server (detached, parked, or driven elsewhere). This is the read
 * that makes a second device (the user's phone) see the TRUE chosen permissionMode/
 * model/effort for a session it is not attached to — the ARCH-010 fix. A live row
 * that DOES have a bridge keeps the bridge's fresher facts (this only fills gaps).
 */
function storedSessionFacts(sdkId: string): Record<string, unknown> {
  const rec = getSessionSettings(sdkId);
  if (!rec) return {};
  const out: Record<string, unknown> = { settingsRev: rec.rev };
  if (rec.permissionMode !== undefined) {
    out.permissionMode = rec.permissionMode;
    out.permissionModeSource = 'session-record';
  }
  if (rec.model !== undefined) out.model = rec.model ?? null;
  if (rec.effort !== undefined) out.effort = rec.effort ?? null;
  return out;
}

/**
 * BUG-313 — per-session serialization for THE settings writer. The route's critical
 * section is rev-pre-check → apply to the live CLI (an `await`) → persist (compare-and-set).
 * The `await` on the CLI yields the event loop, so without this lock two devices writing
 * the same session could both pass the rev pre-check, both switch the running CLI, and
 * leave the sealed record disagreeing with the live mode. Serializing per sid makes the
 * sequence atomic: the second writer re-reads the (now bumped) rev and is rejected stale
 * BEFORE it touches the CLI. (Found by independent-verify: a stale write returned 409 yet
 * had already switched the live CLI.) A simple per-key promise queue; the entry is dropped
 * once it is the tail so the map cannot grow without bound.
 */
const sessionSettingsLocks = new Map<string, Promise<unknown>>();
function withSessionSettingsLock<T>(sid: string, fn: () => Promise<T>): Promise<T> {
  const prev = sessionSettingsLocks.get(sid) ?? Promise.resolve();
  const run = prev.then(fn, fn); // run after the previous holder settles, either way
  const tail = run.then(() => {}, () => {}); // a non-rejecting link so the chain never breaks
  sessionSettingsLocks.set(sid, tail);
  void tail.then(() => { if (sessionSettingsLocks.get(sid) === tail) sessionSettingsLocks.delete(sid); });
  return run;
}

/**
 * FEAT-197 — tell EVERY client of `session` that a message was accepted into
 * it. The sender already shows the bubble (it carries the same uuid, re-stamped
 * by the ack that precedes this frame on its socket) and skips it; every other
 * client paints it. Ringed, so a client reconnecting mid-turn replays it.
 */
function announceUserTurn(
  session: AgentSession,
  turn: { text: string; uuid?: string; attachments?: AttachmentRef[]; queued?: boolean; from?: SenderTag },
): void {
  recordSenderTag(session.sdkSessionId, turn.uuid, turn.from); // FEAT-197 — the caption survives a reload
  // FEAT-218 — every caller is a client's ws send / prompt-bearing reattach: the user's own message, recorded
  // in the chat ledger under its delivered identity (the authority a chat answer is checked against).
  try { chatLedger.appendChatLedger(dataDir(), { session: session.sdkSessionId, uuid: turn.uuid, text: turn.text, via: 'composer' }); }
  catch (err) { console.error(`[orchard] FEAT-218: chat ledger append failed: ${(err as Error).message}`); }
  try {
    session.announce({
      t: 'user-turn', sessionId: session.sdkSessionId ?? null, text: turn.text,
      // The server's turn clock (BUG-033) — a queued message does not start a turn (review F10).
      turnStartedAt: turn.queued ? null : (session.turnStartedAt ?? null),
      ...(turn.uuid ? { uuid: turn.uuid } : {}),
      ...(turn.attachments?.length ? { attachments: turn.attachments } : {}),
      ...(turn.queued ? { queued: true } : {}),
      ...(turn.from ? { from: turn.from } : {}),
    });
  } catch { /* a peer that misses it reads the transcript */ }
}

/**
 * FEAT-197 — `sink` is the leaving socket's own sink. A session other clients
 * still hold is left exactly as it is (it is not this socket's to detach or
 * close); only the LAST client leaving takes the lifecycle path below.
 */
function releaseSocketSession(session: AgentSession | null, reason: string, sink?: EventSink): void {
  if (!session || session.closed) return;
  if (sink) {
    if (!session.hasSink(sink)) return; // never attached (or already released): not this socket's session to decide
    if (session.clientCount > 1) { session.detachSink(sink); return; }
    // The last client: fall through — the lifecycle decision below detaches (or closes) it.
  }
  // BUG-018: a busy session detaches — an open approval card and the running
  // turn must survive an ordinary "I'm looking at something else now".
  // BUG-157 (round 4): `detach()` now ARMS the close-on-detach fuse on every path
  // (it used to rely on a later `result` or an empty level frame, neither of which
  // arrives on these post-turn detaches — the real CLI emits no level at all, and
  // the turn has already ended — so the session leaked). The fuse re-checks and
  // closes once the work is actually done; for a container that verdict is a
  // process probe, not a timeout.
  if (session.busy) { session.detach(); return; }
  /*
   * BUG-187 B4/I2 — a BROKERED session's close reads the BROKER's lifetime (the
   * one close gate shared with the detached fuse and shutdown). Detach first —
   * nothing is closed on the bridge's own filtered view — then close only if
   * the broker itself says no work outlives the turn. The fuse `detach()` arms
   * is the same gate, so a `yes`/`unknown` is simply re-checked later.
   */
  if (session.survivable) {
    session.detach();
    void session.closeLifetime().then((cl) => {
      if (session.closed || !session.detached || session.busy) return;
      if (cl.lifetime === 'no') {
        console.log(`[orchard] ${reason}: closing idle session ${session.id} — the broker's lifetime is no (${cl.source})`);
        void session.close(reason).catch(() => {});
        return;
      }
      console.log(
        `[orchard] ${reason}: session ${session.id} detached instead of closed — ` +
        `work outlives the turn (${cl.lifetime}: per its broker — ${cl.source})`,
      );
    }, () => { /* unknown: stay detached — the fuse re-checks */ });
    return;
  }
  const lifetime = session.workLifetime();
  if (lifetime.outlivesTurn !== 'no') {
    console.log(
      `[orchard] ${reason}: session ${session.id} detached instead of closed — ` +
      `work outlives the turn (${lifetime.outlivesTurn}: ${lifetime.detail})`,
    );
    session.detach();
    return;
  }
  // BUG-157: a container session has no host-side broker, so an empty level (or a
  // `no` lifetime) is not enough to reap it in the same instant — a still-running
  // tool call the level never carried would be destroyed. DETACH instead and let
  // the fuse's container ground-truth probe decide the real close. `detach()` arms
  // the fuse, so this is bounded (a genuinely-idle container closes within seconds).
  if (session.containerName != null) {
    console.log(
      `[orchard] ${reason}: container session ${session.id} detached instead of closed — ` +
      'deferring the close to the container-ground-truth fuse (process probe, not a timeout)',
    );
    session.detach();
    return;
  }
  void session.close(reason).catch(() => {});
}

/**
 * BUG-191 — one confirmed delivery at a time per session. A gated delivery
 * (`AgentSession.sendGated`, the broker's correlated `deliver_ack`) awaits the
 * broker; for that window the session is RESERVED here, keyed by its SDK
 * session id and owned by the socket that started it. Acquired synchronously
 * before the await, released in `finally` when the delivery settles — never
 * by a socket close (a delivery in flight is still in flight). Every resume
 * route checks it first, so a second tab can neither take the driving socket
 * nor race a second delivery into the same moment.
 */
const deliveryInFlight = new Map<string, symbol>();
/** BUG-217 round 3 — sessions a prompt-bearing resume `start` is spawning right now (see the start handler). */
const resumeStarting = new Set<string>();

/* ====================== BUG-255 r2/r3: the declared account fact ===========================
 * The server OWNS "which Claude account is this session on". It declares it as ONE versioned fact
 * and pushes it to EVERY connected socket whenever it changes; the client renders only the newest
 * fact it has received and never mutates it from a request's response (or its absence). That is
 * what keeps a second tab, a lost ack and a late read from ever misrepresenting the account.
 *   launch    present iff a live bridge holds the session and this server spawned it (the account
 *             its CLI actually runs under; null = the implicit default ~/.claude account).
 *   bound     present iff a durable FEAT-160 binding exists (the next resume's account).
 *   next      BUG-255 r3 — the account a resume of this session launches under, resolved HERE from
 *             the server's own state (the binding, else the session's project account under the
 *             machine default — exactly the AgentSession constructor's chain; a resume never carries
 *             a client account any more). Present whenever the server knows the session's project, so
 *             a stopped, never-switched session (and every container session) has a real server fact
 *             and the client has NO fallback source to render. Absent only when the server cannot
 *             place the session; the client then renders "account unknown — checking" and re-reads.
 *   switching a live switch between validation and its close, else null.
 *   last      the most recent switch outcome for this session (in-memory), carrying the CLIENT's
 *             requestId so a tab whose ack was lost learns its own request's outcome; `recent` keeps
 *             the last few, so a concurrent refusal cannot erase another request's record.
 *   boot/rev  BUG-255 r3 — a TOTAL order across restarts. `boot` is a number that strictly increases
 *             with every server start (persisted in the data dir, never below the wall clock), and
 *             `rev` bumps on every publish within a boot. The version is (boot, rev), compared
 *             lexicographically: a fact from a NEWER boot replaces the held one whatever its rev; a
 *             fact from an OLDER boot never wins. (r2 used a random boot id, so "different boot" had
 *             no order and a late old-boot read overwrote a newer boot's fact.)
 * ------------------------------------------------------------------------------------------- */
let accountFactBootValue: number | null = null;
function accountFactBoot(): number {
  if (accountFactBootValue !== null) return accountFactBootValue;
  const file = path.join(dataDir(), 'account-fact-boot.json');
  let prev = 0;
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { boot?: unknown }; if (typeof j.boot === 'number' && Number.isFinite(j.boot)) prev = j.boot; } catch { /* first boot, or unreadable: the clock floor still orders it */ }
  const boot = Math.max(prev + 1, Date.now());
  try { ensureDir(dataDir()); fs.writeFileSync(`${file}.tmp`, `${JSON.stringify({ boot })}\n`); fs.renameSync(`${file}.tmp`, file); }
  catch (err) { console.error(`[orchard] BUG-255: could not persist the account-fact boot (${(err as Error).message}) — ordering falls back to the clock`); }
  accountFactBootValue = boot;
  return boot;
}
let accountFactRev = 0;
/** Every open ws (watch + driving sockets of every tab) — the push audience. */
const accountFactSockets = new Set<WebSocket>();
type SwitchOutcome = { requestId: string | null; outcome: 'switched' | 'refused' | 'failed'; account?: string | null; reason?: string | null; stopped?: boolean; at: number };
const accountSwitching = new Map<string, { requestId: string | null; target: string | null }>();
const accountLast = new Map<string, SwitchOutcome>();
const accountRecent = new Map<string, SwitchOutcome[]>();
/** BUG-255 r3 — sid → the project it was last seen under (a transcript read, a list, a hinted GET, a
 *  switch). A placement hint for `next` only; a live bridge's own project always wins. */
const accountFactProject = new Map<string, string>();

function noteSessionProject(sid: string | null | undefined, projectId: string | null | undefined): void {
  if (!sid || !projectId || !validSessionId(sid)) return;
  if (accountFactProject.size > 20_000) accountFactProject.clear(); // bounded; re-learned on the next read
  accountFactProject.set(sid, projectId);
}

/** The registered project a session belongs to, from the server's own records (or null). */
function projectOfSessionForFact(sid: string, dirHint?: string | null): reg.Project | null {
  const br = bridgeForSession(sid);
  if (br && !br.closed) return reg.getProject(br.project.id) ?? br.project;
  if (typeof dirHint === 'string' && dirHint) {
    const byDir = reg.listProjects().filter((p) => hist.encodeCwd(p.hostPath) === dirHint || hist.sdkEncodeDir(p.hostPath) === dirHint);
    if (byDir.length === 1) { noteSessionProject(sid, byDir[0].id); return byDir[0]; }
  }
  const known = accountFactProject.get(sid);
  if (known) { const p = reg.getProject(known); if (p) return p; }
  return null;
}

/**
 * BUG-255 r4 — the account a resume of `sid` launches under: effectiveLaunchAccount, THE SAME
 * function the spawn calls (launch-account.ts), so the declared `next` cannot differ from what a
 * launch uses. Unknown (no `next`) when the session cannot be placed in a project: the answer
 * depends on the project's isolation and account, and the client then shows "checking", never a guess.
 */
function nextResumeAccountOf(sid: string, proj: reg.Project | null): { known: true; account: string | null } | { known: false } {
  if (!proj) return { known: false };
  return { known: true, account: effectiveLaunchAccount({ sessionId: sid }, proj) };
}

/**
 * BUG-255 r4 — a project's isolation/account, or the machine default account, changed: every
 * session the server has placed under an affected project now resumes on a different account, so
 * its fact is re-published to every tab (a tab holding a known fact does not poll). `null` = the
 * machine default changed (every placed session). Live bridges of the project are included.
 */
function republishAccountFactsFor(projectId: string | null): void {
  const sids = new Set<string>();
  for (const [sid, pid] of accountFactProject) if (projectId === null || pid === projectId) sids.add(sid);
  for (const s of liveSessions()) {
    if (projectId !== null && s.project.id !== projectId) continue;
    const sid = s.sdkSessionId ?? s.resumeOf;
    if (sid) sids.add(sid);
  }
  for (const sid of sids) publishAccountFact(sid);
}

/** BUG-255 r4 — a NEW session's raw start overrides → its validated launch overrides plus its account
 *  pick as the initial BINDING (never an override). Throws the validator's message. */
function splitNewSessionOverrides(raw: unknown, project: reg.Project):
  { overrides?: ReturnType<typeof validateSessionOverrides>; initialBinding?: { account: string | null } } {
  const { rest, pick } = takeAccountPick(raw, { newSession: true });
  const overrides = rest !== undefined && rest !== null ? validateSessionOverrides(rest, { isolation: project.isolation }) : undefined;
  if (!pick) return { overrides };
  const v = validateSessionOverrides({ claudeAccount: pick.value }, { isolation: project.isolation });
  return { overrides, initialBinding: { account: (v.claudeAccount ?? null) as string | null } };
}

function accountFactOf(sid: string, dirHint?: string | null): Record<string, unknown> {
  const fact: Record<string, unknown> = { sessionId: sid, boot: accountFactBoot(), rev: accountFactRev };
  const br = bridgeForSession(sid);
  if (br && !br.closed && br.launchAccountKnown && br.effective.provider !== 'openai') fact.launch = br.effective.claudeAccount ?? null;
  const bound = getSessionAccount(sid);
  if (bound !== undefined) fact.bound = bound.account;
  const next = nextResumeAccountOf(sid, projectOfSessionForFact(sid, dirHint));
  if (next.known) fact.next = next.account;
  fact.switching = accountSwitching.get(sid) ?? null;
  fact.last = accountLast.get(sid) ?? null;
  fact.recent = accountRecent.get(sid) ?? [];
  return fact;
}

function publishAccountFact(sid: string | null | undefined): void {
  if (!sid || !validSessionId(sid)) return;
  accountFactRev++;
  const frame = JSON.stringify({ t: 'session-account', ...accountFactOf(sid) });
  for (const ws of accountFactSockets) {
    try { if (ws.readyState === ws.OPEN) ws.send(frame); } catch { /* a dying socket; its reconnect re-reads */ }
  }
}

/*
 * BUG-313 (round 5) — the per-session permissionMode record's FAN-OUT. The POST
 * route is the one durable writer; this pushes each successful write to EVERY tab's
 * socket (the same page-lifetime `accountFactSockets` set session-account uses), so a
 * second device with the SAME idle session open converges with NO reload. Convergence
 * is by construction: one write → one push → every viewer. An agent cannot make this
 * fire for a forged elevation — only the user-gated POST reaches it, and it broadcasts
 * only the mode already sealed into the record. The client renders the toggle from the
 * pushed record (a detached tab) or simply agrees (an attached tab, whose effective-
 * config stays authoritative); the rev keeps every device's next compare-and-set fresh.
 */
function publishPermFact(sid: string | null | undefined): void {
  if (!sid || !validSessionId(sid)) return;
  const rec = getSessionSettings(sid);
  if (!rec || typeof rec.permissionMode !== 'string') return;
  const frame = JSON.stringify({ t: 'session-perm', sessionId: sid, permissionMode: rec.permissionMode, rev: rec.rev });
  for (const ws of accountFactSockets) {
    try { if (ws.readyState === ws.OPEN) ws.send(frame); } catch { /* a dying socket; its reconnect re-reads via GET */ }
  }
}

/** Record a switch outcome for `sid` and publish the fact (refusals included — a tab waiting on an
 *  unknown outcome must be able to learn "refused" from the server, not from a missing ack).
 *  BUG-255 r3 — only the request that OWNS the in-progress switch clears it: a concurrent pick that
 *  is refused records its own outcome without erasing the running switch's marker. */
function settleAccountSwitch(sid: string | null | undefined, o: Omit<SwitchOutcome, 'at'>): void {
  if (!sid || !validSessionId(sid)) return;
  const sw = accountSwitching.get(sid);
  if (sw && sw.requestId === o.requestId) accountSwitching.delete(sid);
  const rec = { ...o, at: Date.now() };
  accountLast.set(sid, rec);
  const recent = [rec, ...(accountRecent.get(sid) ?? []).filter((r) => r.requestId !== o.requestId || o.requestId === null)].slice(0, 6);
  accountRecent.set(sid, recent);
  publishAccountFact(sid);
}

onBindingChange((sid) => publishAccountFact(sid));
setAccountLaunchNotifier((sid) => publishAccountFact(sid));

/**
 * BUG-255 — the ONE offline-rebind operation, shared by the ws `switch-account`
 * handler's no-live-session branch AND the HTTP route (`POST /api/sessions/:sid/
 * account`). A re-opened session usually has NO ws on the client, so the HTTP
 * route is its real transport; both delegate here so there are not two
 * independently-gated switching paths (review correction). It rebinds a PROVEN-
 * STOPPED session durably, and refuses visibly for anything the server's own
 * lifetime authorities show is still running (another tab's bridge, the detached
 * outbox pump, a restart survivor, or a delivery/resume in flight) — never
 * trusting a client view predicate. The LIVE reap+rebind of a session attached to
 * THIS socket stays in the ws handler (it needs the socket's session object).
 */
function offlineRebindAccount(opts: { sessionId: unknown; encodedDir?: unknown; projectId?: unknown; account: string | null; inherit?: boolean; requestId?: unknown }):
  { ok: true; account: string | null; rebound: true } | { ok: false; error: string; retryable?: boolean } {
  // BUG-255 r2 — every outcome (refusal included) is recorded in the declared fact under the
  // client's requestId and pushed to every tab, so a lost ack can be resolved from the server.
  const r = offlineRebindAccountInner(opts);
  const sid = typeof opts.sessionId === 'string' ? opts.sessionId : null;
  const requestId = typeof opts.requestId === 'string' ? opts.requestId.slice(0, 120) : null;
  settleAccountSwitch(sid, r.ok
    ? { requestId, outcome: 'switched', account: r.account, reason: null }
    : { requestId, outcome: 'refused', reason: r.error });
  return r;
}
function offlineRebindAccountInner(opts: { sessionId: unknown; encodedDir?: unknown; projectId?: unknown; account: string | null; inherit?: boolean }):
  { ok: true; account: string | null; rebound: true } | { ok: false; error: string; retryable?: boolean } {
  const targetSid = typeof opts.sessionId === 'string' ? opts.sessionId : null;
  if (!targetSid || !validSessionId(targetSid)) return { ok: false, error: 'a valid target session id is required to switch an account offline' };
  // The AUTHORITATIVE project (the caller's current project id, else the project
  // that owns the target store dir) — never a stale session-held snapshot.
  const proj = (typeof opts.projectId === 'string' ? reg.getProject(opts.projectId) : null)
    ?? (typeof opts.encodedDir === 'string'
      ? reg.listProjects().find((p) => hist.sdkEncodeDir(p.hostPath) === opts.encodedDir || hist.encodeCwd(p.hostPath) === opts.encodedDir)
      : undefined);
  if (!proj) return { ok: false, error: 'could not find the project this session belongs to — reopen it and try again' };
  noteSessionProject(targetSid, proj.id); // BUG-255 r3 — placement for the declared `next`
  // Validate EXACTLY as the live path does, BEFORE any commit.
  let normalized: string | null;
  try {
    const requested = opts.inherit === true
      ? projectLaunchAccount(proj)
      : opts.account;
    const v = validateSessionOverrides({ claudeAccount: requested }, { isolation: proj.isolation });
    normalized = (v.claudeAccount ?? null) as string | null;
    resolveLaunchAccountDir(normalized);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
  // Hold the delivery reservation across classify+commit so no pump delivery or
  // second switch interleaves (one check before an await is not enough).
  if (deliveryInFlight.has(targetSid) || resumeStarting.has(targetSid) || activeDeliveryFor(targetSid)) {
    return { ok: false, retryable: true, error: 'a message is being delivered into this session right now — try the switch again in a moment' };
  }
  const token = Symbol('offline-rebind');
  deliveryInFlight.set(targetSid, token);
  try {
    const bridge = bridgeForSession(targetSid);
    if (bridge && !bridge.closed) return { ok: false, error: 'this session is running in another window — switch its account there, or stop it, then try again' };
    if (survivingHostForSdkSession(targetSid)) return { ok: false, error: 'this session is still finishing earlier work after a restart — wait for it to finish, then switch' };
    try { setSessionAccount(targetSid, normalized); }
    catch (err) { return { ok: false, error: `could not record the account switch (${(err as Error).message}) — not switching, so the session keeps its account` }; }
    return { ok: true, account: normalized, rebound: true };
  } finally {
    if (deliveryInFlight.get(targetSid) === token) deliveryInFlight.delete(targetSid);
  }
}

/* ====================== FEAT-175: the container follows its git-write grant ================
 * grant-rebuild.ts decides; this is its wiring. The timed half of the grant (a DURATION grant only — a
 * once grant cannot be expressed as a mount, plan review B2) is read from the git-grant store's display
 * view, read-only. Holds are enforced at the agent-bridge chokepoints (setTurnHold).
 * ------------------------------------------------------------------------- */
cm.setTimedGrantSource((id) => { const v = grantView(id) as { scope?: string } | null; return !!v && v.scope === 'duration'; });
/** What a grant means for a CONTAINER project's in-container git (returned by the grant route). */
function containerGrantNote(p: reg.Project, scope: string): { containerNote?: string } {
  if (p.isolation !== 'container') return {};
  if (scope === 'once') return { containerNote: 'A one-time grant cannot reach this project\'s container: its .git stays read-only there (a mount cannot express "one write"). Use a 30-minute grant or a scoped standing grant for in-container git writes.' };
  // Decided by the SAME rule the container uses (gitGuardOn on the project as saved now), never by the scope name:
  // under FEAT-164 a standing grant in release mode keeps the container's .git read-only.
  const now = reg.getProject(p.id) ?? p;
  if (cm.gitGuardOn(now)) return { containerNote: 'This grant does not open this project\'s container .git (a standing grant opens it only with a scope note — release mode cuts releases on the host). In-container git writes stay read-only.' };
  return { containerNote: 'The container is recreated with a writable .git once no session in this project is working (idle sessions resume on their next message). Until then in-container git writes still fail read-only.' };
}
function grantSessionLike(s: AgentSession): GrantSessionLike {
  return {
    id: s.id,
    get label() { return `session ${(s.sdkSessionId ?? s.resumeOf ?? s.id).slice(0, 8)}`; },
    get sdkKey() { return s.sdkSessionId ?? s.resumeOf ?? null; },
    get closed() { return s.closed; },
    get busy() { return s.busy; },
    working: () => { try { return s.livenessVerdict().working === true; } catch { return true; } },
    turnKey: () => s.turnStartedAt || null,
    closeLifetime: () => s.closeLifetime(),
    close: (reason, o) => s.close(reason, o),
  };
}
const grantRebuild = createGrantRebuild<reg.Project>({
  listProjects: () => reg.listProjects(),
  // DESIRED, read live: throws (→ unknown, fail closed) when the project or its grant cannot be read.
  desiredOf: (id) => { const p = reg.getProject(id); if (!p) throw new Error(`no project ${id}`); return cm.desiredGitMode(p); },
  readActual: (p) => cm.actualGitModeOf(p),
  // BUG-254 r4 — route stale-credential-bind drift through the SAME idle-only reconciler so a
  // container whose account `.credentials.json` was replaced on the host (a re-login or host-side
  // rotation) is healed by a recreate once no session of the project is working. `leasesReady` holds
  // that recreate until boot lease-recovery has run, so a restart's surviving (recovered) leases
  // protect a mid-turn container before the reconciler could act on it.
  readCredDrift: (p) => cm.credBindDriftOf(p),
  // FEAT-200 — an approved access change (container.env / container.ports) is one more level fact the SAME
  // reconciler compares (desired settings vs the running container): recreated when idle, never holding turns.
  readAccessDrift: (p) => cm.accessDriftOf(p),
  leasesReady: () => lifecycle.isReady(),
  sessionsOf: (pid) => liveSessionsForProject(pid).map(grantSessionLike),
  leasesOf: (pid) => lifecycle.leasesOf(pid),
  deliveryBusy: (k) => deliveryInFlight.has(k) || resumeStarting.has(k) || outboxReserved.has(k),
  reserve: (k) => {
    const token = Symbol('grant-rebuild');
    deliveryInFlight.set(k, token);
    return () => { if (deliveryInFlight.get(k) === token) deliveryInFlight.delete(k); };
  },
  recreate: async (p, o) => {
    await cm.recreateContainer(p, { onLog: o.onLog, current: () => reg.getProject(p.id), ...(o.force ? { forceOver: o.captured } : {}) });
  },
  settled: (pid, keys) => {
    for (const k of keys) nudgeOutbox(k);
    for (const s of liveSessionsForProject(pid)) nudgeOutbox(s.sdkSessionId ?? s.resumeOf ?? null);
    kickAccess(); // FEAT-200: a rebuild that just landed may be what an approved access request waits for
  },
  logFile: path.join(dataDir(), 'grant-rebuild.log.jsonl'),
});
// FEAT-175 r2: every container create reports its declared .git mode synchronously (the ACTUAL fact).
cm.onContainerGitMode((pid, mode) => grantRebuild.recordActual(pid, mode));
setTurnHold((pid) => grantRebuild.turnHoldOf(pid), (pid, onStatus, abandoned) => grantRebuild.admissionGate(pid, onStatus, abandoned));

/* ====================== FEAT-200: container access requests =================================
 * access-requests.ts is the typed record; access-channel.ts the raise-only inbox, the collision check and the
 * level-based resume checker. This is their wiring. The ONLY writer of an approved change is the user-only
 * decide route below; the inbox can only raise.
 * ------------------------------------------------------------------------- */
function accessConflictDeps(): accessChannel.ConflictDeps {
  return {
    otherProjects: (p) => reg.listProjects().filter((q) => q.id !== p.id).map((q) => ({ id: q.id, name: q.name, ports: cm.accessSettingsOf(q).ports ?? [] })), // FEAT-200 r5: an approved-pending publish claims its port too
    publishedElsewhere: (p) => { let own: string | null = null; try { own = cm.containerName(p.id); } catch { own = null; } return cm.publishedHostPorts(own); },
    ownHolds: (p, hostPort) => { const live = cm.liveAccessOf(p); return !!live && live.ports.some((x) => x.startsWith(`${cm.PUBLISH_HOST_IP}:${hostPort}->`)); },
    hostPortFree: accessChannel.hostPortFree,
  };
}
function accessPortConflicts(p: reg.Project, ports: reg.PortPublish[]): Promise<string[]> {
  return accessChannel.findPortConflicts(p, ports, accessConflictDeps());
}
const accessParseDeps: accessChannel.ParseDeps = {
  // The SAME validator the settings PATCH uses, so a refused request reads exactly like a refused setting.
  validateEnv: (env) => ((validateProjectPatch({ settings: { container: { env } } }).settings?.container as reg.ContainerSettings | undefined)?.env ?? {}),
  validatePorts: (x) => validatePorts(x),
  currentEnv: (p) => ({ ...(reg.containerSettingsOf(p).env ?? {}) }),
  currentPorts: (p) => [...(reg.containerSettingsOf(p).ports ?? [])],
  desired: (p) => cm.accessSettingsOf(p),
};
/**
 * FEAT-200 r5 — the DESIRED container config approving `rec` would make (base + approved-pending overlay + rec),
 * validated exactly as a settings write. Nothing is written; it refuses what could never be applied (a host port this
 * project already publishes, or is approved to publish, to another container port).
 */
function accessMergedPatch(p: reg.Project, rec: access.AccessRequest): Partial<reg.Project> {
  const want = cm.accessSettingsOf(p);
  for (const c of rec.changes) {
    if (c.kind === 'port' && want.ports.some((x) => x.hostPort === c.hostPort && x.containerPort !== c.containerPort)) {
      throw new Error(`host port ${c.hostPort} is already published (or approved to be published) by this project to another container port`);
    }
  }
  const after = access.foldAccess(want, [rec]);
  return validateProjectPatch({ settings: { container: { env: after.env, ports: after.ports } } });
}
/** Reasons the project changed since the card was raised, so approving would overwrite something the user did not see. */
function accessStaleness(p: reg.Project, rec: access.AccessRequest): string[] {
  const cs = reg.containerSettingsOf(p);
  const env = cs.env ?? {};
  const out: string[] = [];
  for (const c of rec.changes) {
    if (c.kind === 'env') {
      const now = Object.prototype.hasOwnProperty.call(env, c.key) ? env[c.key]! : null;
      if (now !== c.previous && now !== c.value) out.push(`${c.key} is now ${now === null ? 'unset' : JSON.stringify(now)}, not ${c.previous === null ? 'unset' : JSON.stringify(c.previous)} as the card showed`);
    } else {
      const same = (cs.ports ?? []).find((x) => x.hostPort === c.hostPort);
      if (same && same.containerPort !== c.containerPort) out.push(`host port ${c.hostPort} is now published to container port ${same.containerPort}`);
    }
  }
  return out;
}
const accessResumeDeps: accessChannel.ResumeDeps = {
  getProject: (id) => reg.getProject(id) ?? null,
  accessDriftOf: (p) => cm.accessDriftOf(p),
  rebuildPhaseOf: (p) => grantRebuild.phaseOf(p.id),
  liveAccessOf: (p) => cm.liveAccessOf(p),
  // FEAT-200 r5 — the COMMIT: fold the approved-pending records' ops into the CURRENT base settings (re-read; ops,
  // not a snapshot, so a user edit made since is kept) and write. Desired is unchanged by construction (same fold).
  commitBase: (p, recs) => {
    const fresh = reg.getProject(p.id);
    if (!fresh) throw new Error(`no project ${p.id}`);
    const cs = reg.containerSettingsOf(fresh);
    // r7: ops + the committed set naming these records, in ONE atomic registry save (commitPlanFor is the one builder).
    const after = accessChannel.commitPlanFor({ env: { ...(cs.env ?? {}) }, ports: [...(cs.ports ?? [])] }, fresh.accessCommitted ?? [], recs);
    // r6: { accessCommit } — folding approvals in is not a user edit, so it bumps no edit version.
    reg.updateProject(p.id, validateProjectPatch({ settings: { container: { env: after.env, ports: after.ports } } }), { accessCommit: true, committed: after.committed });
    cm.invalidate(p.id);
  },
  enqueue: (rec, nonce, text) => {
    // BUG-284: the row is bound to the incarnation the REQUEST was raised for (not whatever holds its id now).
    // 'direct': framed "held until the session could take it" — never "composed while the previous response…".
    const r = createOutboxRow(rec.sdkSessionId, { nonce, text, origin: 'direct', resume: { projectId: rec.projectId, encodedDir: null, overrides: null, templateIds: null, ...(rec.projectIncarnation ? { projectIncarnation: rec.projectIncarnation } : {}) } });
    nudgeOutbox(rec.sdkSessionId);
    return r.row.id;
  },
  // FEAT-200 r3: with no running container, create it (create-only, in the slot) before anything is frozen.
  ensureNotRunning: (p) => cm.ensureIfNotRunning(p, { current: () => reg.getProject(p.id) }),
  kick: () => kickAccess(),
  // r8: a removed-and-re-added project's request is told only to a RUNNING session (never resumed into the new project).
  sessionLive: (rec) => !!liveSessionBySdk(rec.projectId, rec.sdkSessionId),
  // r8: the same request as `enqueue` (so the payload matches its nonce) with discard: a queued row is withdrawn, a
  // missing one is recorded withdrawn (never sendable); a row already sent/sending comes back as it is.
  withdraw: (rec, nonce, text) => {
    const r = createOutboxRow(rec.sdkSessionId, { nonce, text, origin: 'direct', discard: true, resume: { projectId: rec.projectId, encodedDir: null, overrides: null, templateIds: null, ...(rec.projectIncarnation ? { projectIncarnation: rec.projectIncarnation } : {}) } });
    return { state: r.row.state, rowId: r.row.id };
  },
};
/*
 * FEAT-200 r5 (COMMIT ON SUCCESS) — docker refused a host port a recreate ADDED (taken after every pre-check). The
 * chokepoint has already kept the previous container; here the approved-pending request(s) needing that port FAIL
 * and leave the desired config — no setting is touched, so nothing is reverted. A retry applies the rest.
 */
cm.onPortRefused((r) => {
  const p = reg.getProject(r.projectId);
  const basePorts = p ? (reg.containerSettingsOf(p).ports ?? []).map((x) => x.hostPort) : [];
  const out = accessChannel.failRefused(r, basePorts, undefined, p);
  kickAccess();
  return out === 'retry';
});
/*
 * FEAT-200 r5 — the desired access config = base settings + approved-pending overlay. An unreadable store THROWS
 * (never "no overlay"): read as no overlay, a container already carrying an approved-pending change would read as
 * drifted and be recreated without it. The reconciler reads a throw as 'unknown' and never acts on it.
 */
cm.setAccessOverlay((p, base) => accessChannel.overlayFor(p, base)); // r6: LIVE records only (a user edit of a named key/port drops it at once)
function liveSessionBySdk(projectId: string, sid: string): AgentSession | null {
  return liveSessionsForProject(projectId).find((s) => !s.closed && (s.sdkSessionId === sid || s.resumeOf === sid)) ?? null;
}
const accessChannelDeps: accessChannel.ChannelDeps = {
  listContainerProjects: () => reg.listProjects().filter((p) => p.isolation === 'container'),
  inboxDirOf: (p) => cm.accessInboxPaths(p).host,
  sessionLive: (p, sid) => !!liveSessionBySdk(p.id, sid),
  parseChanges: (p, body) => accessChannel.parseChanges(p, body, accessParseDeps),
  portConflicts: accessPortConflicts,
  onRaised: (rec) => {
    // The session's waiting state: its open tab paints the card at once (it also reads the list on open).
    try { liveSessionBySdk(rec.projectId, rec.sdkSessionId)?.announce({ t: 'access-request', id: rec.id, projectId: rec.projectId, state: 'pending' }); } catch { /* the card is read on open anyway */ }
  },
};
/** Run the resume checker now (after a decision, after a rebuild). Never throws. */
function kickAccess(): void {
  try { accessChannel.checkResumes(accessResumeDeps); } catch (err) { console.warn(`[orchard] FEAT-200: resume check failed: ${(err as Error).message}`); }
}
/**
 * One record as the UI sees it: the record, plus the REAL delivery state of its resume message and any rebuild wait.
 * The reading itself (one classification → committed / removed / cancellable) is `access.accessCardView` (pure, unit-
 * tested against the real accessStatusText); this only supplies the outbox row's state and the rebuild wait.
 */
function accessView(rec: access.AccessRequest): Record<string, unknown> {
  let delivery: string | null = null;
  if (rec.resume?.rowId) {
    try { delivery = outboxRow(rec.sdkSessionId, rec.resume.rowId)?.state ?? 'unknown'; } catch { delivery = 'unknown'; }
  }
  return access.accessCardView(rec, access.classOf(rec), delivery, (pid) => grantRebuild.viewOf(pid) ?? null);
}
/**
 * FEAT-200 r6 — what the drawer needs about access requests: the LIVE approved-pending ones (with the env keys and
 * host ports each names, so a save touching one can warn first) and a user-set host port docker refused.
 */
function accessDrawerView(p: reg.Project): Record<string, unknown> {
  let pending: Array<Record<string, unknown>> = [];
  try {
    pending = (access.pendingOverlayFor(p.id) ?? []).filter((rec) => accessChannel.liveFor(rec, p)).map((rec) => ({
      id: rec.id, summary: access.summarise(rec.changes), sdkSessionId: rec.sdkSessionId,
      env: rec.changes.flatMap((c) => (c.kind === 'env' ? [c.key] : [])),
      ports: rec.changes.flatMap((c) => (c.kind === 'port' ? [c.hostPort] : [])),
    }));
  } catch { pending = []; }
  const basePorts = (reg.containerSettingsOf(p).ports ?? []).map((x) => x.hostPort);
  const live = () => { try { return cm.liveAccessOf(p)?.ports ?? null; } catch { return null; } };
  return { pending, portRefusal: accessChannel.userPortRefusalOf(p, basePorts, live) };
}
/**
 * The settings an AGENT must not be able to write: everything that changes what the project's container RUNS or
 * can REACH (FEAT-200 plan review findings 1/2/4; independent verify r1). Container env and published ports (this
 * feature); the image and the Dockerfile path (an image of the agent's choosing can bake any non-reserved ENV —
 * IV r1's break); the docker socket and GPU (device/daemon access); mounts, service sidecars, the stealth browser
 * and the OpenAI dispatch socket (each puts something new into the container); and the isolation mode. A patch or
 * create touching any of them needs the USER caller. Resource limits and display preferences stay open.
 */
function accessFieldsTouched(before: reg.Project | null, patch: { isolation?: unknown; settings?: Partial<reg.ProjectSettings> }): string[] {
  const out: string[] = [];
  const st = patch.settings ?? {};
  const c = (st.container ?? null) as Partial<reg.ContainerSettings> | null;
  const bc = before ? reg.containerSettingsOf(before) : reg.defaultContainerSettings();
  const differs = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
  if (c && 'env' in c && differs(c.env, before ? bc.env : {})) out.push('container.env');
  if (c && 'ports' in c && differs(c.ports, before ? bc.ports : [])) out.push('container.ports');
  if (c && 'dockerSocket' in c && differs(c.dockerSocket, before ? bc.dockerSocket : false)) out.push('container.dockerSocket');
  if (c && 'image' in c && differs(c.image || null, before ? (bc.image || null) : null)) out.push('container.image');
  if (c && 'dockerfile' in c && differs(c.dockerfile || null, before ? (bc.dockerfile || null) : null)) out.push('container.dockerfile');
  // GPU: only a move toward MORE device access is gated (off→auto/on, auto→on; created 'on').
  if (c && 'gpu' in c) {
    const rank = (g: unknown) => (g === 'on' ? 2 : g === 'off' ? 0 : 1);
    if (before ? rank(c.gpu) > rank(bc.gpu) : c.gpu === 'on') out.push('container.gpu');
  }
  {
    const b = (st as { browser?: { enabled?: unknown } }).browser;
    const bb = before ? (before.settings as { browser?: { enabled?: unknown } }).browser : undefined;
    if (b && 'enabled' in b && differs(!!b.enabled, !!bb?.enabled)) out.push('browser.enabled');
    const t = (st as { tools?: { openaiDispatch?: unknown } }).tools;
    const bt = before ? (before.settings as { tools?: { openaiDispatch?: unknown } }).tools : undefined;
    if (t && 'openaiDispatch' in t && differs(!!t.openaiDispatch, !!bt?.openaiDispatch) && (before !== null || !!t.openaiDispatch)) out.push('tools.openaiDispatch');
  }
  if ('mounts' in st && differs(st.mounts, before ? (before.settings.mounts ?? []) : [])) out.push('mounts');
  if ('services' in st && differs(st.services, before ? (before.settings.services ?? []) : [])) out.push('services');
  if (before && patch.isolation !== undefined && patch.isolation !== before.isolation) out.push('isolation');
  return out;
}
/** Host ports a patch ADDS (not already in the project's settings), for the collision check. */
function addedPorts(before: reg.Project | null, patch: { settings?: Partial<reg.ProjectSettings> }): reg.PortPublish[] {
  const want = ((patch.settings?.container ?? null) as Partial<reg.ContainerSettings> | null)?.ports;
  if (!want) return [];
  const had = before ? (reg.containerSettingsOf(before).ports ?? []) : [];
  return want.filter((x) => !had.some((h) => h.hostPort === x.hostPort && h.containerPort === x.containerPort));
}

/* ─────────────────── BUG-254: re-login credential propagation ──────────────
 * A successful IN-PLACE re-login replaces an account's `.credentials.json`. But
 * every running session on that account holds a PERSISTENT CLI process that
 * already loaded the OLD OAuth token into memory, and a container session's
 * single-file bind still points at the pre-replace inode (BUG-136) — so the
 * next turn on the SAME process keeps using the stale credential.
 *
 * The lean, correct fix: close each affected session RESUMABLY. The user's next
 * message resumes it (same id, full history) through the ordinary resume path —
 * a fresh CLI reads the fresh token, and a container's resume rebinds the new
 * credential (staleFileBinds recreate while running, or `docker start`
 * re-resolving the bind). No idle-point/busy machinery: a session failing on an
 * expired credential is logged out, not mid-reply. A session that IS mid-turn is
 * by that fact still authenticating fine on its current credential, so it is
 * left alone (never truncated) and picks up the change on its next natural
 * resume. No new standing reconciler, no second recreate trigger (BUG-214).
 */
function reloginSessionAccount(s: AgentSession): string {
  // BUG-255 r4 — the session's launch account, decided by effectiveLaunchAccount: for a
  // container project that IS the project account its container binds (PROJECT scope).
  return s.effective.claudeAccount ?? 'default';
}

/** Called after a confirmed re-login (claude-login.ts `onReady`). */
function applyRelogin(accountId: string): void {
  const target = accountId || 'default';
  if (target === 'default') return; // the default (~/.claude) is never re-logged-in here
  for (const s of liveSessions()) {
    if (s.closed || s.busy || reloginSessionAccount(s) !== target) continue;
    void s.close('signed in again — resuming under the refreshed credential on your next message', { resumable: true })
      .catch(() => { /* already gone, or pump never settled — the resume path re-provisions */ });
  }
  // BUG-254 r7 — the re-login replaced the account credential WHOLESALE (new inode), so EVERY running
  // container bound to that account now holds a frozen old inode (BUG-136). Nudge the idle reconciler
  // so each such container is recreated the moment its project goes idle (never under a working
  // session), without waiting for the next lazy ensure. Direct sessions are handled by the resumable
  // close above (they re-provision a fresh CLI that reads the new account credential on next message);
  // container sessions re-bind the current inode when the reconciler recreates the container.
  grantRebuild.nudge();
}

/* ====================== BUG-217 round 5: the outbox's hands ================
 * src/server/outbox.ts owns queued rows and decides nothing about bridges; this
 * is the wiring it calls. `probe` is synchronous: the answer and the handover
 * happen in one tick, under the session's delivery reservation (the same
 * `deliveryInFlight` map every socket path checks), so nothing can slip a
 * second prompt into the session in between.
 * ------------------------------------------------------------------------- */
/** Sessions whose reservation is held by the outbox (so a socket's refusal can say so). */
const outboxReserved = new Set<string>();
const OUTBOX_PENDING_MESSAGE = 'queued messages for this session go first — yours joins them and is sent in order';
/** Queued rows exist, or the outbox is mid-delivery: a typed prompt must join the queue, not jump it. */
function outboxBlocks(sid: string | null | undefined): boolean {
  return !!sid && (outboxReserved.has(sid) || outboxHasPending(sid));
}
/** When a bridge of THIS server last held each session — its own writes are not "another program". */
const ownBridgeSeen = new Map<string, number>();
setInterval(() => { const t = Date.now(); for (const s of liveSessions()) { const k = s.sdkSessionId ?? s.resumeOf; if (k) ownBridgeSeen.set(k, t); } }, 1000).unref();
/** Consecutive failed resumes per session — a non-transient one becomes `failed` after a few. */
const outboxResumeFailures = new Map<string, number>();

function outboxTranscriptFile(sid: string, resume: ResumeSettings): string | null {
  const project = reg.getProject(resume.projectId);
  const dirs = [...new Set([...(resume.encodedDir ? [resume.encodedDir] : []), ...(project ? resumeDirCandidates(project, resume.encodedDir ?? undefined) : [])])];
  for (const d of dirs) {
    const f = hist.resolveSessionFile(d, sid) ?? ot.resolveOrchardSessionFile(d, sid)?.filePath ?? null;
    if (f) return f;
  }
  return null;
}

/*
 * BUG-253 — THE ONE CHOKEPOINT for starting a NEW session with a first message that is already on disk
 * (outbox.ts `mintStartRow`). Both callers go through it: the WS `start` (settle:true — its hooks write the
 * outcome) and the outbox's Send again (`route:'new'`, settle:false — the pump writes the outcome it
 * returns). One writer per attempt either way. The outcome is decided ONCE, by whichever comes first:
 *   - the session's `system:init` → delivered (startedAs = its id);
 *   - the session closing before init (a closed tab, a dead CLI, a reap) → uncertain;
 *   - startSession refusing: before anything was spawned → failed (or, for the pump, a retryable hold →
 *     refused, the row goes back to queued); after it may have spawned → uncertain.
 */
function runNewSessionStart(a: {
  project: reg.Project;
  prompt: string;
  attachments?: AttachmentRef[]; // FEAT-177 — first-turn attachments
  firstUuid?: string; // BUG-278 — the first turn's client identity uuid
  firstFrom?: SenderTag; // FEAT-197 r3 — the first turn's sender; the session records it at init
  birthRecordAllowed?: boolean; // BUG-313 r11 — only a USER's start seals the birth settings record
  instructions?: { templateId: string; enabled: boolean }[];
  overrides?: Parameters<typeof startSession>[0]['overrides'];
  /** BUG-255 r4 — the new session's account pick, its initial binding (never an override). */
  initialBinding?: { account: string | null };
  /** FEAT-120 — cross-provider continuation link, forwarded to provenance. */
  continuedFrom?: { sessionId: string; provider: 'openai' | 'anthropic' };
  handoffMode?: 'replay-text' | 'summary';
  onEvent: (e: StationEvent) => void;
  abandoned?: () => boolean;
  startRow: { box: string; id: string; attempt: number } | null;
  settle: boolean;
}): { session: Promise<AgentSession>; outcome: Promise<HandOutcome> } {
  let resolveOutcome!: (o: HandOutcome) => void;
  const outcome = new Promise<HandOutcome>((r) => { resolveOutcome = r; });
  let decided = false;
  const decide = (settle: StartSettle | null, hand: HandOutcome): void => {
    if (decided) return;
    decided = true;
    if (a.settle && settle && a.startRow) settleStartRow(a.startRow.box, a.startRow.id, a.startRow.attempt, settle);
    resolveOutcome(hand);
  };
  const uncertainWhy = (why: string) => `${why} — if no new session with this message is in the list, press Send anyway, otherwise Discard`;
  // The dock row names the cause in one line; the full error was already shown when it happened.
  const brief = (m: string) => { const l = String(m ?? '').split('\n')[0].trim(); return l.length > 140 ? `${l.slice(0, 139)}…` : l; };
  let lastError: { message?: string; code?: string } | null = null;
  const onEvent = (e: StationEvent): void => {
    if (e.t === 'error' && e.fatal && !decided) {
      lastError = e;
      // The fatal frame reaches the tab BEFORE startSession rejects: say on the frame itself that the words are kept.
      if (a.startRow) e = { ...e, kept: { box: a.startRow.box, id: a.startRow.id } };
    }
    a.onEvent(e);
  };
  const session = startSession({
    project: a.project,
    firstPrompt: a.prompt,
    firstAttachments: a.attachments, // FEAT-177
    firstUuid: a.firstUuid, // BUG-278
    ...(a.firstFrom ? { firstFrom: a.firstFrom } : {}), // FEAT-197 r3
    birthRecordAllowed: a.birthRecordAllowed === true, // BUG-313 r11
    instructions: a.instructions,
    overrides: a.overrides,
    ...(a.initialBinding ? { initialBinding: a.initialBinding } : {}),
    ...(a.continuedFrom ? { continuedFrom: a.continuedFrom } : {}),
    ...(a.handoffMode ? { handoffMode: a.handoffMode } : {}),
    onEvent,
    // FEAT-197 — `onEvent` wraps the caller's sink; key it by the caller's own, so
    // that socket's close releases it (found by mutant M2: without this the
    // creating tab's close released nothing and a last-client close leaked).
    sinkKey: a.onEvent,
    abandoned: a.abandoned,
    firstPromptHooks: {
      onInit: (sdk) => decide({ kind: 'started', sdkSessionId: sdk }, { kind: 'delivered', via: 'start', startedAs: sdk }),
      onEndBeforeInit: (reason) => {
        const why = uncertainWhy(`the new session for this message ended before it confirmed it had started (${brief(reason)})`);
        decide({ kind: 'uncertain', reason: why }, { kind: 'uncertain', reason: why });
      },
    },
  }).catch((err: unknown) => {
    const le = lastError as { message?: string; code?: string } | null;
    const msg = le?.message ?? (err as Error).message;
    const code = le?.code ?? (err as { code?: string }).code;
    if ((err as { mayHaveSpawned?: boolean }).mayHaveSpawned) {
      const why = uncertainWhy(`starting the new session failed after it may have taken this message (${brief(msg)})`);
      decide({ kind: 'uncertain', reason: why }, { kind: 'uncertain', reason: why });
    } else if (!a.settle && code === 'rebuild-hold') {
      decide(null, { kind: 'refused', hold: { kind: 'rebuild', text: msg }, retryMs: 2000 });
    } else if (!a.settle && code === 'runtime-check-pending') {
      decide(null, { kind: 'refused', hold: { kind: 'starting', text: 'Orchard is still checking its runtime — it starts in a moment' }, retryMs: 1500 });
    } else {
      const why = `the new session did not start (${brief(msg)})`;
      decide({ kind: 'failed', reason: why }, { kind: 'failed', reason: why });
    }
    throw err;
  });
  return { session, outcome };
}

const outboxWiring: OutboxWiring = {
  probe(sid, resume, { overrideExternal }): Probe {
    const wait = (kind: string, text: string, retryMs = 0, drain?: unknown): Probe => ({ kind: 'wait', hold: { kind, text, ...(drain ? { drain } : {}) }, retryMs });
    if (deliveryInFlight.has(sid)) return wait('reserved', 'another delivery into this session is finishing first');
    // BUG-253: a start box's row starts a NEW session (Send again on a first message that never started one).
    if (isStartBox(sid)) {
      let iso: string | null = null;
      try { iso = reg.getProject(resume.projectId)?.isolation ?? null; } catch { iso = 'container'; } // unreadable: fail closed
      const rh = iso === 'container' ? grantRebuild.turnHoldOf(resume.projectId) : null;
      if (rh) return wait('rebuild', rh.message, 2000);
      return { kind: 'go', route: 'new' };
    }
    if (resumeStarting.has(sid)) return wait('starting', 'the session is starting');
    // FEAT-175: the project's container is (about to be) recreated for a git-write grant change. The rows wait
    // here — never spending a resume attempt — and the reconciler nudges the outbox when the hold clears.
    {
      let iso: string | null = null;
      try { iso = reg.getProject(resume.projectId)?.isolation ?? null; } catch { iso = 'container'; } // unreadable: fail closed
      const rh = iso === 'container' ? grantRebuild.turnHoldOf(resume.projectId) : null;
      if (rh) return wait('rebuild', rh.message, 2000);
    }
    let running = bridgeForSession(sid);
    if (running) {
      const v = running.livenessVerdict();
      if (!v.live) {
        // BUG-033: a frameless bridge may still be running — wait for it; a proven-dead one is dropped.
        if (v.kind === 'frameless') return wait('silent', `the session went quiet (${v.reason}) — waiting for it to answer or end`, 2000);
        running.reapAsZombie(v);
        running = undefined;
      } else if (v.state === 'dead' && !running.busy) {
        // The bridge's own verdict: its process is gone and no turn runs (e.g. a retired older
        // host, BUG-191 B5). An empty shell can take nothing; close it and resume from the transcript.
        console.log(`[orchard] BUG-217: outbox closing the idle bridge of session ${sid} — ${v.evidence?.probeDetail ?? v.reason}`);
        void running.close('its process is gone (idle) — the outbox resumes the session').catch(() => {});
        running = undefined;
      }
    }
    if (running) {
      if (running.budgetStopped) return { kind: 'go', route: 'bridge', ctx: running }; // handOver reports the budget stop
      // Owner declarations only: the bridge's own send gate (BUG-187/191), decided before any strand shortcut.
      const gate = running.sendGate();
      if (!gate.ok) return wait('adopting', gate.message, 3000, gate.drain);
      if (running.adoptGated) return { kind: 'go', route: 'gated', ctx: running };
      if (running.busy) {
        // BUG-159: the bridge's own snapshot declares its main turn is NOT running (a stuck
        // `busy` behind background lanes): the runtime holds the message for the next boundary.
        let snap: ReturnType<AgentSession['runningSnapshot']> | null = null;
        try { snap = running.runningSnapshot(); } catch { snap = null; }
        if (snap && snap.turn.running === false && snap.running.some((r) => r.row !== 'main')) return { kind: 'go', route: 'strand', ctx: running };
        return wait('busy', 'sends when Claude pauses');
      }
      return { kind: 'go', route: 'bridge', ctx: running };
    }
    const survivor = survivingHostForSdkSession(sid);
    if (survivor) {
      const probe = livenessOfSurvivor(survivor);
      if (probe.state === 'alive') {
        if (survivorAdmits(survivor) && !activeDeliveryFor(sid)) return { kind: 'go', route: 'survivor', ctx: survivor };
        return wait('draining', 'the session is still finishing earlier work after a restart — it sends when that is done', 3000, {
          backgroundLive: typeof survivor.backgroundLive === 'number' ? survivor.backgroundLive : 0,
          backgroundTaskIds: Array.isArray(survivor.backgroundTaskIds) ? survivor.backgroundTaskIds : [],
          backgroundLifetime: survivor.backgroundLifetime ?? null,
          brokerState: survivor.state,
        });
      }
      dropDeadSurvivorHost(survivor);
    }
    /*
     * HEURISTIC, and it can only DELAY: a transcript written in the last live
     * window, by nothing this server holds, is taken to mean another program (a
     * terminal) is using the session; resuming would put a second CLI on one
     * transcript. The user's Send now (`overrideExternal`) goes past it.
     */
    if (!overrideExternal) {
      const f = outboxTranscriptFile(sid, resume);
      let mtime = 0;
      try { if (f) mtime = fs.statSync(f).mtimeMs; } catch { /* unreadable: not evidence of a writer */ }
      const own = ownBridgeSeen.get(sid) ?? 0;
      if (mtime && Date.now() - mtime < watcher.LIVE_WINDOW_MS && mtime > own + 2000) {
        return wait('external', 'another program is writing this session — it sends once that stops, or press Send now', 2000);
      }
    }
    return { kind: 'go', route: 'resume' };
  },

  // BUG-284: the project under this id NOW (its incarnation + creation time); the outbox never resumes or starts a
  // session into a project other than the one a row was queued for. getProject throws when the registry is unreadable.
  projectIdentity(projectId) {
    const p = reg.getProject(projectId);
    return p ? { incarnation: reg.incarnationOf(p), createdAt: Date.parse(p.createdAt) } : null;
  },

  reserve(sid) {
    const token = Symbol('outbox');
    deliveryInFlight.set(sid, token);
    outboxReserved.add(sid);
    return () => {
      if (deliveryInFlight.get(sid) === token) deliveryInFlight.delete(sid);
      outboxReserved.delete(sid);
    };
  },

  async handOver(sid, go, prompt, resume, attachments, uuid): Promise<HandOutcome> {
    if (go.route === 'new') {
      // BUG-253: start a new session with the first message (no tab: it runs detached and closes itself after the turn).
      const project = reg.getProject(resume.projectId);
      if (!project) return { kind: 'failed', reason: 'its project is no longer registered' };
      let split: ReturnType<typeof splitNewSessionOverrides>;
      // BUG-255 r4 — the start row keeps the new session's account pick; it becomes the session's initial binding.
      try { split = splitNewSessionOverrides(resume.overrides, project); }
      catch (err) { return { kind: 'failed', reason: `the settings it was sent with are no longer valid (${(err as Error).message}) — Edit it into a new message instead` }; }
      const instructions = resume.templateIds ? resume.templateIds.map((templateId) => ({ templateId, enabled: true })) : undefined;
      const row = startRowOf(sid);
      // FEAT-197 — the handover holds its OWN sink and releases only that (a full
      // detach only when it was the last): a client that joined meanwhile keeps its stream.
      const handSink: EventSink = () => {};
      // FEAT-197 r3 — Send again keeps the first message's sender (stored on its start row).
      const run = runNewSessionStart({ project, prompt, attachments, instructions, overrides: split.overrides, initialBinding: split.initialBinding, onEvent: handSink, startRow: row ? { box: sid, id: row.id, attempt: row.attempt } : null, ...(row?.from ? { firstFrom: row.from } : {}), birthRecordAllowed: row?.userCaller === true /* BUG-313 r11 */, settle: false });
      let startedUuid: string | undefined;
      try { const sess = await run.session; startedUuid = sess.firstUuid ?? undefined; sess.detachSink(handSink); } catch { /* the outcome says what happened */ }
      const out = await run.outcome;
      if (out.kind === 'delivered') console.log(`[orchard] BUG-253: outbox started session ${out.startedAs} with a first message that had not started one (${sid})`);
      // BUG-278 — carry the first turn's minted identity so the outbox-turn bubble is reconcilable.
      return out.kind === 'delivered' ? { ...out, uuid: startedUuid } : out;
    }
    if (go.route === 'bridge' || go.route === 'strand') {
      const live = go.ctx as AgentSession;
      let sent: { delivered: boolean; queued: boolean; uuid: string };
      try { sent = live.send(prompt, attachments, uuid); } catch (err) { // BUG-302 — the row's message identity
        const e = err as Error & { retryable?: boolean; code?: string };
        if (e.code === 'rebuild-hold') return { kind: 'refused', hold: { kind: 'rebuild', text: e.message }, retryMs: 2000 }; // FEAT-175
        if (e.retryable) return { kind: 'refused', hold: { kind: 'adopting', text: e.message }, retryMs: 3000 };
        if (live.closed) return { kind: 'refused', hold: { kind: 'closing', text: 'the session just ended — resuming it' }, retryMs: 300 };
        return { kind: 'failed', reason: `the session would not take it (${e.message})` };
      }
      return { kind: 'delivered', via: go.route, uuid: sent.uuid }; // BUG-278
    }
    if (go.route === 'gated') {
      const r = await (go.ctx as AgentSession).sendGated(prompt, attachments, uuid); // BUG-302
      if (r.outcome === 'delivered') return { kind: 'delivered', via: 'gated', uuid: r.uuid }; // BUG-278
      if (r.outcome === 'refused') return { kind: 'refused', hold: { kind: 'adopting', text: r.message, ...(r.drain ? { drain: r.drain } : {}) }, retryMs: 3000 };
      return { kind: 'uncertain', reason: `${r.message}` };
    }
    if (go.route === 'survivor') {
      const handle = await deliverIntoSurvivor({ survivor: go.ctx as HostStatus, sdkSessionId: sid, prompt, client: null, attachments });
      if (!handle) return { kind: 'refused', hold: { kind: 'draining', text: 'the session is still finishing earlier work after a restart — it sends when that is done' }, retryMs: 3000 };
      if (handle === 'uncertain') return { kind: 'uncertain', reason: 'the surviving session did not confirm it in time — it may or may not have arrived. Check the conversation, then Send anyway or Discard' };
      // No tab owns this turn: an approval it raises is denied at once, the existing FEAT-065 posture for a gone tab.
      handle.attachClient(null);
      console.log(`[orchard] BUG-217: outbox delivered into the drain-held survivor of session ${sid}`);
      return { kind: 'delivered', via: 'survivor' };
    }
    // Resume from the transcript, with no socket: the bridge runs detached and closes itself after the turn.
    const project = reg.getProject(resume.projectId);
    if (!project) return { kind: 'failed', reason: 'its project is no longer registered' };
    resumeStarting.add(sid);
    let lastError: { message?: string; code?: string; needsFork?: unknown } | null = null;
    const resumeSink: EventSink = (e) => { if (e.t === 'error') lastError = e as typeof lastError; };
    try {
      const enc = resume.encodedDir ?? hist.encodeCwd(project.hostPath);
      if (!(hist.resolveSessionFile(enc, sid) ?? ot.resolveOrchardSessionFile(enc, sid)?.filePath)) {
        try { cn.importNativeCodexSession(sid, { expectedEncodedDir: enc }); } catch { /* the resume vetting reports it */ }
      }
      const instructions = resume.templateIds ? resume.templateIds.map((templateId) => ({ templateId, enabled: true })) : undefined;
      let overrides;
      // BUG-255 r4 — a row frozen at enqueue (an OLDER client may have stored an account in it)
      // never decides the account of the session it resumes: the pick is taken off unread, and
      // effectiveLaunchAccount decides at the spawn (binding, else the project account).
      const resumeOverrides = takeAccountPick(resume.overrides, { newSession: false }).rest as Record<string, unknown> | undefined;
      if (resumeOverrides) {
        try { overrides = validateSessionOverrides(resumeOverrides, { isolation: project.isolation }); }
        catch (err) { return { kind: 'failed', reason: `this session's saved settings are no longer valid (${(err as Error).message}) — open it and Send again` }; }
      }
      const s = await startSession({
        project,
        firstPrompt: prompt,
        firstAttachments: attachments, // FEAT-177
        ...(uuid ? { firstUuid: uuid } : {}), // BUG-302 — the row's message identity
        resumeSessionId: sid,
        resumeEncodedDir: resume.encodedDir ?? undefined,
        instructions,
        overrides,
        onEvent: resumeSink,
      });
      const resumedUuid = s.firstUuid ?? undefined; // BUG-278 — the resumed turn's identity
      s.detachSink(resumeSink); // FEAT-197 — only the handover's own sink; full detach when it was the last
      outboxResumeFailures.delete(sid);
      console.log(`[orchard] BUG-217: outbox resumed session ${sid} (no tab driving) to deliver queued messages`);
      return { kind: 'delivered', via: 'resume', uuid: resumedUuid };
    } catch (err) {
      if ((err as { mayHaveSpawned?: boolean }).mayHaveSpawned) {
        return { kind: 'uncertain', reason: `starting the session failed after it may have taken the message (${(err as Error).message}) — check the conversation, then Send anyway or Discard` };
      }
      const le = lastError as { message?: string; code?: string; needsFork?: unknown } | null;
      const msg = le?.message ?? (err as Error).message;
      if (le?.needsFork) return { kind: 'failed', reason: 'this session has to be forked before it can continue — open it, use the fork bar, then Send again' };
      if (le?.code === 'runtime-check-pending') return { kind: 'refused', hold: { kind: 'starting', text: 'Orchard is still checking its runtime — it sends in a moment' }, retryMs: 1500 };
      // FEAT-175: a container rebuild hold is a wait, never one of the three strikes that fail a row.
      if (le?.code === 'rebuild-hold' || (err as { code?: string }).code === 'rebuild-hold') return { kind: 'refused', hold: { kind: 'rebuild', text: msg }, retryMs: 2000 };
      const n = (outboxResumeFailures.get(sid) ?? 0) + 1;
      outboxResumeFailures.set(sid, n);
      if (n >= 3) { outboxResumeFailures.delete(sid); return { kind: 'failed', reason: `the session could not be resumed (${msg})` }; }
      return { kind: 'refused', hold: { kind: 'retry', text: `the session could not be resumed (${msg}) — trying again` } };
    } finally {
      resumeStarting.delete(sid);
    }
  },

  // BUG-302 — the session's own record of a message identity: the live bridge's HANDED-OVER ids (an id the bridge
  // reserved for a send its gate or broker refused is not one — reading it as delivered would lose the message),
  // then the transcript on disk. A uuid is never a substring of anything but itself, so a byte search is exact enough.
  holdsMessage(sid, resume, uuid) {
    const running = bridgeForSession(sid);
    if (running && !running.closed && running.holdsSendUuid(uuid)) return true;
    return outboxWiring.transcriptHas(sid, resume, uuid, 0);
  },

  transcriptHas(sid, resume, needle, from) {
    const f = outboxTranscriptFile(sid, resume);
    if (!f) return null;
    try {
      const size = fs.statSync(f).size;
      const start = from > 0 && from <= size ? from : Math.max(0, size - 64 * 1024 * 1024);
      const fd = fs.openSync(f, 'r');
      try {
        const buf = Buffer.alloc(size - start);
        fs.readSync(fd, buf, 0, buf.length, start);
        return buf.includes(needle);
      } finally { fs.closeSync(fd); }
    } catch { return null; }
  },

  transcriptSize(sid, resume) {
    const f = outboxTranscriptFile(sid, resume);
    try { return f ? fs.statSync(f).size : null; } catch { return null; }
  },

  interrupt(sid) {
    const running = bridgeForSession(sid);
    if (!running || !running.busy) return null;
    return running.interrupt();
  },

  announce(sid, e) {
    // FEAT-197 — keep the device caption past a reload (keyed by the delivered uuid).
    if (e.uuid && e.from) recordSenderTag(sid, e.uuid, e.from);
    const running = bridgeForSession(sid);
    running?.announce(e);
  },
};

const wss = new WebSocketServer({
  server,
  path: '/ws',
  // BUG-076: reject a browser page on a foreign Origin, and any foreign Host,
  // at the handshake — before a socket (and its `start` surface) exists.
  verifyClient: (info: { origin?: string; req: http.IncomingMessage }) => {
    const host = info.req.headers.host;
    if (!hostAllowed(host)) {
      console.warn(`[orchard] WS handshake rejected: Host "${host ?? '(none)'}" not allowed`);
      return false;
    }
    const origin = info.origin ?? (info.req.headers.origin as string | undefined);
    if (!originAllowed(origin)) {
      console.warn(`[orchard] WS handshake rejected: Origin "${origin}" not allowed`);
      return false;
    }
    return true;
  },
});

/*
 * BUG-278 — WS KEEPALIVE. Without it, a stateful middlebox (carrier NAT, the
 * tailscale `serve` proxy) silently EVICTS an idle flow during a quiet subagent
 * turn: it stops forwarding but sends no FIN/RST, so both ends still believe the
 * socket is open (half-open). The final event of the turn is then emitted to a
 * sink nobody reads and lost from the live view until a reload — the exact
 * reported symptom. A periodic ping/pong keeps bytes crossing the middlebox in
 * both directions so an idle flow is never evicted (the reported socket stays
 * alive end-to-end and the final reply is delivered live), AND it detects a
 * genuinely dead client — a socket that misses a whole ping cycle without a
 * pong is terminated, which routes through `ws.on('close')` → `releaseSocketSession`
 * and DETACHES a busy session (the work survives; only the dead socket is
 * reaped). So keepalive never keeps a dead client attached forever.
 *
 * `CLAUDE_STATION_WS_PING_MS` tunes the period (default 15000; comfortably under
 * common NAT idle timeouts); 0 disables it — the verification harness pins it to
 * reproduce the pre-fix loss. This is transport only: the one-driver sink model
 * (BUG-149) is unchanged, so it is forward-compatible with a future multi-client
 * fan-out (FEAT-197) without building any of it.
 */
const WS_PING_MS = (() => {
  const raw = process.env.CLAUDE_STATION_WS_PING_MS;
  if (raw == null || raw === '') return 15_000;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 15_000;
})();
const wsKeepalive = WS_PING_MS > 0
  ? setInterval(() => {
      for (const ws of wss.clients) {
        const w = ws as WebSocket & { isAlive?: boolean };
        if (w.readyState !== w.OPEN) continue;
        // Missed the previous cycle with no pong → genuinely dead. Terminate it;
        // the close handler detaches a busy session so the work is not lost.
        if (w.isAlive === false) { try { w.terminate(); } catch { /* already gone */ } continue; }
        w.isAlive = false;
        try { w.ping(); } catch { /* raced a terminate between the check and the ping */ }
      }
    }, WS_PING_MS)
  : null;
wsKeepalive?.unref();
/**
 * FEAT-197 — TEST KNOB, off by default: `CLAUDE_STATION_DISABLE_REPLAY_FASTPATH=1`
 * makes every reconnect replay request answer `replay-gap`, so a dropped tab
 * always takes the transcript-recovery path. The fast path (a reconnecting tab
 * handed exactly the frames it missed from the stream ring — see
 * CLAUDE_STATION_STREAM_RING in agent-bridge.ts) recovers a still-live session
 * before the transcript is ever read, which hides the transcript fallback from
 * suites that exist to test it (verify:bug-278-quiet-turn-reply legs N and P).
 * Never set it on a real server: a dropped tab then repaints from disk.
 */
const REPLAY_FASTPATH_OFF = process.env.CLAUDE_STATION_DISABLE_REPLAY_FASTPATH === '1';

wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
  // BUG-278 — the keepalive's liveness flag. A `pong` (or a fresh connection)
  // marks the socket live for the next cycle; a missed cycle terminates it.
  const wsLive = ws as WebSocket & { isAlive?: boolean };
  wsLive.isAlive = true;
  ws.on('pong', () => { wsLive.isAlive = true; });
  accountFactSockets.add(ws); // BUG-255 r2 — every tab's socket hears every account-fact change
  /*
   * FEAT-197 round 2 — WHO this socket is, decided here, once, by the server.
   * `connId` names it when its answer settles a card; `sender` tags what it says.
   * No client field is ever read as identity (an independent verify forged both
   * `by` and `from` when they were client fields). A browser upgrades `sender`
   * to its stable per-browser identity with `hello` (a secret key it holds).
   */
  const connId = newConnId();
  const userAgent = req?.headers?.['user-agent'];
  let sender: SenderTag = senderOf(null, userAgent, connId);
  let helloDone = false;
  let session: AgentSession | null = null;
  /** BUG-253: the start boxes this socket minted (its tab shows their "starting…" itself while it is open). */
  const startBoxes: string[] = [];
  let starting = false;
  let closedEarly = false;
  /**
   * FEAT-065 — the survivor-delivery relay this socket's `start` established
   * (no AgentSession exists for it). Kept so `approval-response` can answer a
   * `can_use_tool` the injected turn raised; detached on socket close (the
   * delivery then falls back to its bounded deny for anything still pending).
   */
  let delivery: SurvivorDelivery | null = null;
  /** File-follow subscriptions owned by THIS socket, so close() releases them all. */
  const follows = new Map<string, watcher.WatchHandle>();

  const send = (e: StationEvent | { t: 'ack'; [k: string]: unknown }) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(e));
  };

  /*
   * FEAT-145 step 3 — the "Add account" login relay rides THIS socket: the same
   * transport every other server→client event uses, not a second channel. A
   * login is not a session, so these commands are handled ahead of the session
   * switch below and share none of its state; the client opens its own
   * connection for them the way app.js's passive watch socket does.
   *
   * `loginAccountId` is what makes cleanup honest: the attempt is OWNED by the
   * socket that started it, so a closed tab kills the CLI's process GROUP and
   * removes the half-made account instead of leaving both behind.
   *
   * The frames are `ClientCommand` / `StationEvent` members (events.ts), like
   * every other frame on this socket. The runtime `typeof` checks below stay:
   * the union describes the WIRE CONTRACT, and the bytes arriving here are
   * untrusted JSON that has merely been cast to it.
   */
  let loginAccountId: string | null = null;
  const sendLogin = (e: LoginEvent) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(e));
  };
  const handleLoginCommand = (c: ClientCommand): c is ClaudeLoginCommand => {
    if (c.type !== 'claude-login-start' && c.type !== 'claude-login-code' && c.type !== 'claude-login-cancel') {
      return false;
    }
    try {
      if (c.type === 'claude-login-start') {
        if (typeof c.accountId !== 'string') throw new AccountError('claude-login-start requires an accountId', 400);
        // BUG-254 — on a confirmed sign-in, propagate the replaced credential to
        // every running session on this account (reap idle, defer busy).
        const begun = startClaudeLogin(c.accountId, sendLogin, { onReady: (id) => applyRelogin(id) });
        loginAccountId = begun.accountId;
        send({ t: 'ack', of: 'claude-login-start', accountId: begun.accountId, label: begun.label });
      } else if (c.type === 'claude-login-code') {
        if (typeof loginAccountId !== 'string') throw new AccountError('this socket has no login in progress', 409);
        // The code is never logged and never echoed back: it goes to the child's
        // stdin, and is kept only to redact it out of the relayed output.
        submitClaudeLoginCode(loginAccountId, c.code);
        send({ t: 'ack', of: 'claude-login-code' });
      } else {
        const stopped = cancelClaudeLogin(loginAccountId ?? undefined, 'cancelled from the dashboard');
        loginAccountId = null;
        send({ t: 'ack', of: 'claude-login-cancel', stopped });
      }
    } catch (err) {
      // `error.code` is a closed union of session-reattach codes, so the HTTP-ish
      // status goes in the MESSAGE (which is what the panel shows) rather than
      // widening that union from here — the refusals are all human-readable.
      const status = err instanceof AccountError ? err.status : 500;
      send({ t: 'error', message: `${c.type} refused (${status}): ${(err as Error).message}`, fatal: false });
    }
    return true;
  };

  ws.on('message', (raw) => {
    let cmd: ClientCommand;
    try {
      cmd = JSON.parse(String(raw));
    } catch {
      return send({ t: 'error', message: 'malformed command JSON', fatal: false });
    }
    /*
     * BUG-217 round 5 — a tab still running the round-3/4 client sends its
     * queued rows with `queueIds` and expects the (deleted) ledger to arbitrate.
     * Nothing arbitrates that any more, so it is refused, never delivered: the
     * tab keeps the row, and a reload hands it to the server's outbox.
     */
    if ((cmd?.type === 'start' || cmd?.type === 'send') && Array.isArray((cmd as { queueIds?: unknown }).queueIds)) {
      return send({
        t: 'error', fatal: false, code: 'client-outdated', of: cmd.type,
        sendId: typeof (cmd as { sendId?: unknown }).sendId === 'string' ? (cmd as { sendId: string }).sendId : undefined,
        message: 'this tab is running an older version of Orchard — reload it. This message was NOT sent; it is still in the dock, and after the reload Orchard asks before sending it.',
      });
    }
    try {
      // FEAT-145 — the login frames are not session commands; they are handled
      // (and answered) here, ahead of the session switch.
      if (handleLoginCommand(cmd)) return;
      switch (cmd.type) {
        case 'hello': {
          // FEAT-197 round 2 — the browser presents its SECRET key (or has none: one
          // is minted and handed to this socket only). The public id is its hash.
          // ONE hello per socket, before it starts/joins anything: a socket's identity
          // never changes under a session it is already part of.
          if (helloDone || session || starting) return send({ t: 'error', fatal: false, message: 'hello refused: this socket already has its identity' });
          helloDone = true;
          const presented = isBrowserKey(cmd.key) ? cmd.key : null;
          const key = presented ?? newBrowserKey();
          sender = senderOf(key, userAgent, connId);
          return send({ t: 'hello', connId, sender, ...(presented ? {} : { key }) });
        }
        case 'start': {
          // FEAT-175: the grant rebuild closed this socket's (idle) session — it is resumable, so the socket is free
          // again, exactly as FEAT-160's account switch frees it.
          if (session?.closed && grantRebuild.wasReaped(session.id)) {
            if (delivery) { delivery.attachClient(null); delivery = null; }
            session = null;
          }
          if (session || starting || (delivery && !delivery.done)) return send({ t: 'error', message: 'this socket already has a session', fatal: false });
          const project = reg.getProject(cmd.projectId);
          if (!project) return send({ t: 'error', message: `no project ${cmd.projectId}`, fatal: true });
          // BUG-278 — the client's identity uuid for this start's first turn (when
          // it carries a prompt). Threaded into startSession / the reattach send so
          // the first user entry's transcript uuid is the one the client's bubble
          // carries; the ack echoes the resolved value.
          const startUuid = typeof cmd.uuid === 'string' ? cmd.uuid : undefined;
          // FEAT-177 — resolve first-message attachments against this project's blob store (server-owned).
          let startAttachments: AttachmentRef[];
          try { startAttachments = resolveRefs(project.id, cmd.attachments); }
          catch (err) { if (err instanceof AttachmentError) return send({ t: 'error', fatal: true, message: err.message }); throw err; }
          const instructions = cmd.templateIds
            ? cmd.templateIds.map((templateId) => ({ templateId, enabled: true }))
            : undefined;
          // Per-session overrides: validated by the SAME code the registry PATCH
          // uses, and reported as a fatal start error rather than silently
          // dropped — a drawer showing `overridden` while the agent ignores it is
          // exactly the failure this replaces.
          let overrides;
          /*
           * BUG-196 round 6 — ON A RESUME THE CLIENT'S PROVIDER IS DROPPED BEFORE
           * ANY VALIDATION. The engine of an existing id is the server's alone (see
           * below), so the client's `provider` is not a request here and must never
           * be able to kill the resume: round 5 dropped it only AFTER
           * validateSessionOverrides, which FATALLY rejected "gemini", null or
           * "OpenAI" first. Whatever it is — valid, stale, garbage — it is taken off
           * the raw frame here, remembered only to announce it once the pinned engine
           * is known, and the rest of the overrides are validated as usual.
           */
          let resumeClientProvider: { value: unknown } | null = null;
          let rawOverrides: unknown = cmd.overrides;
          if (cmd.resumeSessionId && rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides)
            && 'provider' in rawOverrides) {
            const { provider: dropped, ...rest } = rawOverrides as Record<string, unknown>;
            resumeClientProvider = { value: dropped };
            rawOverrides = Object.keys(rest).length ? rest : undefined;
          }
          /*
           * FEAT-160 round 4 — ON A RESUME OF A SESSION THE SERVER OWNS THE ACCOUNT FOR,
           * the client's `claudeAccount` is dropped BEFORE validation, exactly like
           * `provider` above. The account of a switched session is a server-owned fact
           * (session-accounts.ts, read at the one spawn chokepoint), so a stale tab still
           * carrying an account that has since been DELETED must not FATAL the resume
           * ("claudeAccount must be null or the id of an existing account") when the server
           * already decides the account for that id. An UNBOUND session keeps its override
           * (the legitimate FEAT-145 launch account), validated as before.
           */
          // The start row (below) keeps a NEW session's pick, so the outbox's Send again re-splits it.
          const rawWithPick = rawOverrides;
          const accountSplit = takeAccountPick(rawOverrides, { newSession: !cmd.resumeSessionId });
          rawOverrides = accountSplit.rest;
          let initialBinding: { account: string | null } | undefined;
          if (accountSplit.pick) {
            try {
              const v = validateSessionOverrides({ claudeAccount: accountSplit.pick.value }, { isolation: project.isolation });
              initialBinding = { account: (v.claudeAccount ?? null) as string | null };
            } catch (err) {
              return send({ t: 'error', message: `start.overrides rejected: ${(err as Error).message}`, fatal: true });
            }
          }
          if (rawOverrides !== undefined) {
            try {
              // FEAT-145 step 5: the project's isolation is part of the dialect —
              // `claudeAccount` is a legal per-session override for a `direct`
              // project and refused for a container one (the credential is a
              // container bind). The parameter is required, so a new start path
              // cannot skip that refusal by omission.
              overrides = validateSessionOverrides(rawOverrides, { isolation: project.isolation }); // BUG-196 round 6: a resume's provider is already off
            } catch (err) {
              return send({ t: 'error', message: `start.overrides rejected: ${(err as Error).message}`, fatal: true });
            }
          }
          /*
           * BUG-196 round 4 — ON A RESUME THE SERVER ALONE DECIDES THE ENGINE.
           * A session id is meaningful only to the engine that minted it, so the
           * engine a resume runs on is a fact about the id, owned by the stores
           * the resume reads — never by a client value. Round 3 judged the
           * client's `overrides.provider` at this door and REJECTED a mismatch
           * (fatal), which (a) missed a NATIVE Codex rollout not yet imported
           * (its only store is $CODEX_HOME, which the door never read) and (b)
           * killed the resume of a session the user never switched whenever a
           * stale client override rode the frame.
           *
           * Now: bring every store the resume can read into the one the resolver
           * reads FIRST (the FEAT-078 native-Codex backfill, moved up from just
           * before startSession so nothing below judges the id before it exists),
           * then resolve the engine with the SAME resolver over the SAME dir list
           * agent-bridge P2b uses (resumeProviderOf ∘ resumeDirCandidates), and
           * DROP the client's provider for this start. A stale value is ignored,
           * announced, never fatal; the engine the session actually runs on is
           * declared back on `session-init.lockedProvider`. A provider override
           * is a fresh-session concept only.
           */
          if (cmd.resumeSessionId) {
            const enc = cmd.resumeEncodedDir ?? hist.encodeCwd(project.hostPath);
            const already =
              hist.resolveSessionFile(enc, cmd.resumeSessionId) ??
              ot.resolveOrchardSessionFile(enc, cmd.resumeSessionId)?.filePath;
            if (!already) {
              try {
                cn.importNativeCodexSession(cmd.resumeSessionId, { expectedEncodedDir: enc });
              } catch {
                /* import is best-effort — if it fails, the normal resume vetting reports honestly */
              }
            }
            // BUG-196 round 6 — the client's provider was taken off the RAW frame
            // before validation (above); here it is only announced, now that the
            // pinned engine is known. Nothing it held can reach the validator.
            if (resumeClientProvider) {
              const locked = ot.resumeProviderOf(resumeDirCandidates(project, cmd.resumeEncodedDir), cmd.resumeSessionId);
              if (resumeClientProvider.value !== locked) {
                const runs = locked === 'openai' ? 'OpenAI Codex' : 'Claude';
                const shown = typeof resumeClientProvider.value === 'string'
                  ? resumeClientProvider.value
                  : JSON.stringify(resumeClientProvider.value) ?? String(resumeClientProvider.value);
                send({
                  t: 'status',
                  status: `ignored a stale provider choice (${shown.slice(0, 60)}) — this session's transcript pins it to ${runs}, so it resumes on ${runs}`,
                });
              }
            }
          }
          /*
           * RE-ATTACH before spawn. If the resume target is STILL RUNNING in
           * this server (detached when its tab looked away), spawning a second
           * CLI onto the same transcript file would be a disaster — take over
           * the running session's event stream instead. An attached-elsewhere
           * session is refused: two tabs must not both believe they drive it.
           */
          if (cmd.resumeSessionId) {
            /*
             * BUG-191 — another socket is mid-way through a confirmed delivery
             * into this session. A message is refused RETRYABLY (the tab queues
             * it and retries in a few seconds); a promptless reattach is told the
             * session is being driven elsewhere, exactly as BUG-149 does.
             */
            if (deliveryInFlight.has(cmd.resumeSessionId)) {
              if (typeof cmd.prompt === 'string' && cmd.prompt.trim()) {
                return send({
                  t: 'error', fatal: false, retryable: true,
                  ...(outboxReserved.has(cmd.resumeSessionId) ? { code: 'outbox-pending' as const } : {}),
                  message: outboxReserved.has(cmd.resumeSessionId)
                    ? OUTBOX_PENDING_MESSAGE
                    : 'another tab is delivering a message into this session right now — your message is queued and sends itself in a moment',
                });
              }
              /*
               * FEAT-197 — a promptless JOIN during another client's confirmed
               * delivery is still held off (the BUG-191 window is short and the
               * delivering socket reattaches when it lands), but it is now
               * TRANSIENT: `retryable` tells the client to try joining again in
               * a moment instead of settling into read-only for good.
               */
              return send({
                t: 'error', code: 'live-elsewhere', fatal: true, retryable: true,
                message: 'another device is delivering a message into this session right now — this tab joins it in a moment.',
              });
            }
            /*
             * BUG-217 round 5 — queued messages for this session go first: the
             * server's outbox says so (it owns the order), and this prompt joins
             * them. FEAT-197: whoever else is attached — there is no longer a
             * "driven elsewhere" exception (a co-driver joins the session; its
             * prompt must still not jump the outbox).
             */
            if (typeof cmd.prompt === 'string' && cmd.prompt.trim() && outboxBlocks(cmd.resumeSessionId)) {
              return send({ t: 'error', fatal: false, retryable: true, code: 'outbox-pending', message: OUTBOX_PENDING_MESSAGE });
            }
            /*
             * BUG-033 — LIVENESS GATE, before the bridge is treated as live.
             * A bridge in the registry used to be proof enough that the session
             * was running; it is not. A CLI killed mid-turn leaves the bridge
             * behind, `busy: true`, with nothing behind it — reattaching to it
             * hands the user a session that can never answer and silently eats
             * every message. Re-check the claim against ground truth (the CLI's
             * pid / the frameless backstop) and, if it fails, DROP the corpse
             * here and fall through to the ordinary resume-from-disk path — the
             * user's prompt then starts a real turn instead of vanishing.
             * `reapAsZombie` deletes it from the registry synchronously, so the
             * `liveSessions()` re-read below cannot see it again.
             */
            // BUG-217 round 5: the owner's declaration — including a resume whose CLI has not reported its id yet.
            let running = bridgeForSession(cmd.resumeSessionId);
            if (running) {
              const v = running.livenessVerdict();
              if (!v.live) {
                running.reapAsZombie(v); // synchronous registry removal — see reapAsZombie
                running = undefined;
                /*
                 * How the corpse is disposed of depends on how sure we are, and
                 * the two cases are NOT the same:
                 *
                 *  - 'dead-process': the CLI is PROVEN gone (its pid is not
                 *    there / its broker deleted its status file). Nothing can be
                 *    racing us, so fall through to the ordinary
                 *    resume-from-disk below — the user's prompt starts a real
                 *    turn instead of vanishing into a queue.
                 *  - 'frameless': the timer backstop fired where no pid could be
                 *    checked. Silence is evidence, not proof. Spawning a second
                 *    `claude --resume` onto a transcript a maybe-alive CLI is
                 *    still writing is the BUG-022 disaster, so REFUSE the prompt
                 *    retryably instead: the client rolls the un-acked start back
                 *    and hands the text back to the composer (BUG-029), the
                 *    stale bridge is gone either way, and the next Enter resumes
                 *    cleanly. Refusing is never silent; swallowing was.
                 */
                if (v.kind === 'frameless' && cmd.prompt) {
                  return send({
                    t: 'error',
                    fatal: false,
                    retryable: true,
                    message:
                      `this session went silent — ${v.reason}. The server cannot confirm its turn is still running, ` +
                      'so your message was NOT delivered rather than queued behind a turn that may never end. ' +
                      'The stale bridge has been dropped; press Enter again to resume the session from its transcript and send it.',
                  });
                }
                send({ t: 'status', status: `the previous bridge for this session was dead (${v.reason}) — dropped it and resuming from the transcript` });
              }
            }
            if (running) {
              /*
               * FEAT-197 — a session ATTACHED to another client is no longer
               * refused (BUG-149's live-elsewhere): the bridge fans every event
               * out to every attached client, so this socket JOINS the session
               * as a co-driver instead of blinding the first one. Input order
               * stays the server's: a busy session holds a message (BUG-159),
               * and the outbox goes first (checked above).
               *
               * A RECONNECTING client names its stream position. It is handed
               * exactly the frames it missed — or, when the ring no longer holds
               * them (or it is a different bridge), refused with `replay-gap`
               * BEFORE anything attaches, so it falls back to the transcript.
               */
              // Promptless only: a message-bearing start is a send, not a catch-up.
              const replayReq = cmd.replay && typeof cmd.replay === 'object' && !(typeof cmd.prompt === 'string' && cmd.prompt.trim()) ? cmd.replay : null;
              if (replayReq && (REPLAY_FASTPATH_OFF || !running.canReplaySince(replayReq.epoch, replayReq.sinceSeq))) {
                return send({
                  t: 'error', code: 'replay-gap', fatal: false,
                  message: 'this tab missed more of the live stream than the server still holds — re-reading the transcript instead',
                });
              }
              /*
               * BUG-033 — everything below this line is now reached ONLY for a
               * bridge whose liveness was just re-verified by the gate above.
               * That is what makes the mid-turn "deliver at the next pause"
               * branch further down honest: it is an accepted delay behind a
               * turn known to be running, not a silent swallow behind a claim.
               */
              const resumeId: string = cmd.resumeSessionId;
              const reattach = (live: AgentSession, ackExtra: Record<string, unknown> = {}) => {
                // FEAT-197 — decided BEFORE attach, in the same tick as the replay,
                // so no live frame can land between the missed ones and the new.
                const replayOk = !!replayReq && !REPLAY_FASTPATH_OFF && live === running && live.canReplaySince(replayReq.epoch, replayReq.sinceSeq);
                live.attach(send);
                session = live;
                send({
                  t: 'ack', of: 'start', reattached: true, busy: live.busy, ...ackExtra,
                  // FEAT-197 — the shared stream's identity + position, so a client
                  // that joins on an idle session still has a reconnect baseline.
                  streamEpoch: live.streamEpoch, streamSeq: live.streamSeq,
                  clients: live.clientCount,
                  ...(replayReq ? { replay: { ok: replayOk } } : {}),
                  // BUG-033: the REAL start of the in-flight turn (null when none).
                  // The client must not stamp "now" — a timer counting from when
                  // the tab found out is a fabricated duration.
                  turnStartedAt: live.turnStartedAt,
                  stationSessionId: live.id, isolation: project.isolation,
                  containerName: live.containerName,
                  instructionMode: live.composed.mode, appliedTemplates: live.composed.appliedIds,
                  overridden: live.overriddenFields, effective: live.effective,
                  capabilities: live.capabilities, // FEAT-037 P3: engine honesty flags
                  permissionModeSource: live.permissionModeSource,
                  fork: live.forkInfo(),
                  startSnapshotId: live.startSnapshotId,
                  startSnapshotStatus: live.startSnapshotStatus,
                  startSnapshotError: live.startSnapshotError,
                });
                send({
                  t: 'session-init', sessionId: live.sdkSessionId ?? resumeId, cwd: live.cwd,
                  model: String(live.effective?.model ?? 'unknown'), tools: [],
                  permissionMode: live.effective?.permissionMode,
                  // BUG-196 — declare the reattached session's dispatch engine too, so
                  // a reattach (no transcript refetch) still locks the provider surfaces.
                  lockedProvider: String(live.effective?.provider ?? 'anthropic'),
                  // BUG-255 — the account this reattached launch runs under, so a
                  // reattach (which never refetches the transcript) still delivers
                  // the server-owned launch fact to the indicator (ARCH-010).
                  account: live.effective?.provider === 'openai' ? undefined : (live.effective?.claudeAccount ?? null),
                  slashCommands: knownSlashCommands(),
                });
                /*
                 * BUG-008: a card (permission/question/plan) that was open when the
                 * old socket died is still pending in this session, unanswered and
                 * invisible — it lives only in memory, never in the transcript, so
                 * file-follow can't surface it. Replay it to THIS socket now (after
                 * the handshake) so the user can answer the still-open turn instead
                 * of watching a "still working" session that is blocked forever.
                 */
                /*
                 * FEAT-197 — a reconnecting client gets the frames it missed, in
                 * order, BEFORE the snapshots below (which then correct anything
                 * the replayed deltas left stale).
                 */
                if (replayOk && replayReq) {
                  const n = live.replaySince(send, replayReq.sinceSeq);
                  // The watermark (review F11): the client counts its recovery done
                  // HERE, and the snapshots below land after it, so current state wins.
                  send({ t: 'replay-complete', count: n, busy: live.busy, turnStartedAt: live.turnStartedAt, streamSeq: live.streamSeq });
                }
                // FEAT-197 (review F7) — the FULL effective config, pending next-turn
                // mode included, to the joining client: it missed every earlier broadcast.
                send({ t: 'effective-config', ...live.effectiveConfig() });
                // FEAT-197 — every snapshot below goes to THIS client only: the
                // clients already attached hold them, and must not see cards twice.
                live.replayPending(send);
                /*
                 * BUG-187 I4 — then the AUTHORITATIVE list of what is still
                 * pending, so a card this tab kept from before a restart (or that
                 * was answered elsewhere) settles as expired instead of re-arming
                 * into nothing. `complete:false` while an adoption is recovering.
                 */
                live.emitApprovalsSnapshot(send);
                /*
                 * BUG-020: `replayPending()` only covers open approval/question/
                 * plan cards. A sub-agent (Task tool) keeps running server-side
                 * across a detach (BUG-018 lineage) but the reattaching client's
                 * live "agents running" strip was seeded ONLY by future events —
                 * an already-completed sub-agent was never mentioned at all.
                 * Replay the session's current agent snapshot so the strip shows
                 * ground truth immediately, not by luck.
                 */
                live.replayAgents(send);
                /*
                 * ARCH-001 phase 2 / BUG-034 — and the CORRECTING answer right
                 * behind the replay: the server's own running-set snapshot. The
                 * replay above re-emits per-agent deltas (BUG-020, still needed
                 * for threads and "ran" rows); THIS says what is running, as one
                 * authoritative list, so a tab that lived through a cut and is
                 * holding rows the server does not believe in is corrected — and
                 * EMPTIED if that is the truth — without a page reload.
                 */
                live.pushRunningSnapshot(true, send);
              };
              const prompt = typeof cmd.prompt === 'string' && cmd.prompt.trim() ? cmd.prompt : null;
              /*
               * BUG-191 — an ADOPT-GATED session (BUG-187 B2: adoption `pending`,
               * or settled `responder-only`) does not own its CLI. Its message is
               * decided BEFORE anything is acknowledged:
               *  - the gate refuses → a retryable refusal with the `drain` payload,
               *    no attach, no ack — the tab's BUG-045 queue keeps the text;
               *  - the gate passes → the message goes in through the broker's
               *    correlated acceptance (`sendGated`), and the tab is acked only
               *    once the broker has WRITTEN it (`promptDelivered:true`), or
               *    refused retryably if it did not, or told `uncertain` (never a
               *    blind resend) if the broker did not answer.
               * Before this, the ack went out first and the refusal after it, so
               * the tab retired a message that was never delivered.
               */
              /*
               * BUG-191 round 2 (B5) — the gate is decided for EVERY prompt-bearing
               * reattach, not only an adopt-gated one: a session held by an older
               * broker (protocol < 2) that settled `adopted` cannot confirm a
               * delivery either, and must be refused here, before the ack.
               */
              const gate = prompt ? running.sendGate() : null;
              if (gate && !gate.ok) {
                return send({ t: 'error', fatal: false, retryable: true, message: gate.message, drain: gate.drain });
              }
              if (prompt && running.adoptGated) {
                const sid = resumeId;
                const token = Symbol('delivery');
                deliveryInFlight.set(sid, token);
                starting = true;
                const live = running;
                // FEAT-197 (review F9) — the resolved attachments ride the delivery; they used to be dropped here.
                void live.sendGated(prompt, startAttachments.length ? startAttachments : undefined, startUuid) // BUG-278
                  .then((r) => {
                    if (r.outcome === 'refused') return send({ t: 'error', fatal: false, retryable: true, message: r.message, drain: r.drain });
                    if (r.outcome === 'uncertain') return send({ t: 'error', fatal: false, uncertain: true, message: r.message });
                    // Delivered. A closed socket has nobody to tell — its tab
                    // treats the silent attempt as unconfirmed (never resent).
                    if (closedEarly) return;
                    if (live.closed) return send({ t: 'error', fatal: false, uncertain: true, message: 'the message was handed to the session, which then ended before this tab could re-attach — it is not resent automatically; check the transcript before sending it again' });
                    // BUG-278 — echo the resolved send identity so the client re-stamps its
                    // optimistic first bubble if the server replaced a malformed/duplicate uuid.
                    reattach(live, { promptDelivered: true, uuid: r.uuid });
                    announceUserTurn(live, { text: prompt, uuid: r.uuid, attachments: startAttachments, from: sender });
                  })
                  .catch((err) => { send({ t: 'error', fatal: false, uncertain: true, message: `the delivery could not be confirmed (${(err as Error).message}) — it is not resent automatically; check the transcript before sending it again` }); })
                  .finally(() => {
                    starting = false;
                    if (deliveryInFlight.get(sid) === token) deliveryInFlight.delete(sid);
                  });
                return;
              }
              /*
               * BUG-278 r14 — a reattach carrying a prompt into an IDLE session
               * resolves its send identity FIRST (running.send), THEN reattaches
               * echoing the RESOLVED uuid, so a replayed/duplicate id the seeded
               * uniqueness guard REPLACES is reported back and the client rebinds
               * its optimistic bubble (r13 wrongly assumed the client's fresh v4
               * is always kept verbatim; the seeded guard can now replace it). The
               * send is enqueued synchronously before attach, so the turn's own
               * frames (emitted on a later tick) still reach the newly-attached
               * sink — this mirrors the gated path, which also resolves then
               * reattaches with r.uuid. A BUSY session takes no send (status only);
               * a promptless or failed send needs no echo.
               */
              if (prompt && !running.busy) {
                let sent: { delivered: boolean; queued: boolean; uuid: string };
                try { sent = running.send(prompt, startAttachments.length ? startAttachments : undefined, startUuid); } // FEAT-197 F9
                catch (err) {
                  reattach(running);
                  const e = err as Error & { retryable?: boolean; code?: string };
                  // FEAT-175: a rebuild hold is retryable — the tab queues the prompt instead of losing it.
                  if (e.retryable) send({ t: 'error', message: e.message, fatal: false, retryable: true, ...(e.code === 'rebuild-hold' ? { code: 'rebuild-hold' as const } : {}) });
                  else send({ t: 'error', message: e.message, fatal: false });
                  return;
                }
                /*
                 * BUG-302 — say it was DELIVERED. `send` has just opened the turn, so `busy` on this ack is
                 * true BECAUSE OF this prompt; without `promptDelivered` the tab read "busy, so your prompt was
                 * not handed over", moved the text into the outbox, and the outbox sent it a second time at the
                 * pause. (regressed-from: BUG-278 r14, which moved the send ahead of this ack.)
                 */
                reattach(running, { promptDelivered: true, ...(startUuid && sent.uuid !== startUuid ? { uuid: sent.uuid } : {}) });
                announceUserTurn(running, { text: prompt, uuid: sent.uuid, attachments: startAttachments, queued: sent.queued, from: sender });
                return;
              }
              reattach(running);
              if (prompt && running.busy) {
                // Verified mid-flight (see the refusal belt above) — the honest
                // "later", now with the evidence that backs it named out loud.
                send({
                  t: 'status',
                  status: `re-attached mid-turn — the running work continues (${running.livenessVerdict().reason}); deliver your message at the next pause`,
                });
              }
              return;
            }
            /*
             * BUG-160 — a PROMPTLESS resume is a request to re-take the driving
             * socket of a bridge this server still holds (a sole tab that
             * reloaded; see reattachDriving in public/app.js). If we reached here
             * the bridge is gone (never held, or just reaped as a zombie above),
             * so there is nothing to reattach to. Refuse rather than fall through
             * and spawn a `claude --resume` with no prompt — an empty turn. This
             * is inert for every existing caller: the client always sends a
             * non-empty prompt with `start`, so only reattachDriving hits it.
             */
            if (!(typeof cmd.prompt === 'string' && cmd.prompt.trim().length > 0)) {
              return send({
                t: 'error',
                code: 'nothing-to-reattach',
                fatal: false,
                message: 'this session is no longer running here — send a message to resume it.',
              });
            }
            /*
             * BUG-022: the in-memory check above only sees sessions driven by
             * THIS process. Right after a restart that map is empty, but a
             * prior server's FEAT-015 survivor broker may still be alive and
             * draining the SAME sdkSessionId's turn (boot's `adoptSurvivingHosts`
             * SIGTERMs it but does NOT await the drain). Spawning a fresh
             * `claude --resume` now would put a SECOND CLI onto the same
             * transcript file — the two turns interleave and the in-flight
             * turn's final reply + marker are lost. Consult on-disk survivor
             * state and refuse until that broker has fully drained + been reaped
             * (at which point it drops out of the scan and the normal
             * resume-from-disk path proceeds). Retryable, not fatal.
             *
             * BUG-038: a `HostStatus` record on disk used to be treated as proof
             * enough by itself — exactly the bug BUG-033 fixed for in-memory
             * bridges (a corpse blocking resumes/sends). A survivor whose turn
             * had ALREADY finished (broker + CLI both exited) but whose status
             * file had not yet been swept refused every send with "still
             * finishing its previous turn" even though nothing was running —
             * observed live right after a restart. Probe ground truth
             * (ARCH-001's authority: the broker's own recorded verdict, then
             * live-pid checks) before refusing: alive → refuse (now naming the
             * evidence); dead → drop the corpse's files and fall through to the
             * ordinary resume-from-disk path below, same disposition as
             * BUG-033's `dead-process` case for in-memory bridges.
             */
            const survivor = survivingHostForSdkSession(cmd.resumeSessionId);
            if (survivor) {
              const probe = livenessOfSurvivor(survivor);
              if (probe.state === 'alive') {
                /*
                 * FEAT-064: say WHAT holds the drain, not just that it drains.
                 * The broker's own heartbeats carry the background task count,
                 * the sniffed ids and when the hold began (see HostStatus);
                 * surface them in the message AND as a structured `drain`
                 * payload the BUG-045 chip renders. A status file from an
                 * older broker lacks the fields — the payload then reports
                 * zero/null and the message keeps its bare shape.
                 */
                const refuseDrainHeld = () => {
                  const bgCount = typeof survivor.backgroundLive === 'number' ? survivor.backgroundLive : 0;
                  const heldSinceMs = survivor.drainHeldSince ? Date.parse(survivor.drainHeldSince) : NaN;
                  const heldForMs = Number.isFinite(heldSinceMs) ? Math.max(0, Date.now() - heldSinceMs) : null;
                  const taskIds = Array.isArray(survivor.backgroundTaskIds) ? survivor.backgroundTaskIds : [];
                  const heldNote = bgCount > 0
                    ? ` — the drain is held${heldForMs != null ? ` ${Math.round(heldForMs / 1000)}s so far` : ''} by ${bgCount} background agent${bgCount === 1 ? '' : 's'}${taskIds.length ? ` (${taskIds.join(', ')})` : ''} still working; your message retries itself when they settle`
                    : '';
                  send({
                    t: 'error',
                    message: `this session is still finishing its previous turn after a server restart (${probe.reason})${heldNote} — try resuming again in a few seconds`,
                    fatal: false,
                    // BUG-029: the turn never began — the client keeps the typed
                    // message and re-arms the next Enter rather than losing it.
                    retryable: true,
                    drain: {
                      backgroundLive: bgCount,
                      backgroundTaskIds: taskIds,
                      backgroundLifetime: survivor.backgroundLifetime ?? null,
                      drainHeldSince: survivor.drainHeldSince ?? null,
                      heldForMs,
                      brokerState: survivor.state,
                    },
                  });
                };
                /*
                 * FEAT-065 (BUG-048 (c+)) — DELIVER instead of refusing, when
                 * every probe-backed condition holds:
                 *  - the broker is actually holding a drain (`draining`), its
                 *    FOREGROUND is provably idle (`midTurn === false`, live
                 *    boundary-refreshed evidence — an older broker without the
                 *    field is never injected), and
                 *  - the hold is for DECLARED live background work
                 *    (`backgroundLifetime === 'yes'`). `unknown` deliberately
                 *    keeps the queue-and-wait: an unknown-held drain can
                 *    commit at any moment (empty level frame / window expiry),
                 *    so an injected turn would race the stdin-EOF decision —
                 *    ARCH-002's posture is to wait, and the unknown window is
                 *    short (bounded) anyway. A mid-foreground-drain survivor
                 *    (turn still running) also keeps queue-and-wait.
                 * The write rides THIS start and is acked to it (probe 5:
                 * exactly-once via BUG-045's retry loop — never out-of-band);
                 * on any establishment failure it falls back to the ordinary
                 * retryable refusal above, so the message stays queued.
                 */
                /*
                 * BUG-074: reconcile delivery with the broker's bounded-trust
                 * downgrade. A level that has gone UNCORROBORATED past
                 * BG_STALE_MS is reported as `unknown` while still non-empty
                 * (`backgroundLive > 0`) — the drain is genuinely still held (no
                 * EOF races the injection), so this stale/quiet 'yes' must not
                 * strand the user's message; deliver into it exactly as a fresh
                 * 'yes'. The dispatch-observed `unknown` (backgroundLive === 0, a
                 * level frame imminent — the commit could fire at any moment)
                 * still keeps FEAT-065's queue-and-wait.
                 */
                // The conditions live in ONE place, the delivery route's owner
                // (survivor-delivery.ts `survivorAdmits`), read here and by the outbox.
                const deliverable = ((typeof cmd.prompt === 'string' && cmd.prompt.trim().length > 0) || startAttachments.length > 0)
                  && survivorAdmits(survivor)
                  && !activeDeliveryFor(cmd.resumeSessionId);
                if (deliverable) {
                  starting = true; // hold this socket's session slot while the injection settles
                  const resumeId = cmd.resumeSessionId;
                  void deliverIntoSurvivor({ survivor, sdkSessionId: resumeId, prompt: cmd.prompt, client: send, attachments: startAttachments })
                    .then((handle) => {
                      starting = false;
                      if (!handle) return refuseDrainHeld();
                      // BUG-191: the envelope went out and the broker never
                      // answered — it may have arrived. Never a blind retry.
                      if (handle === 'uncertain') {
                        return send({
                          t: 'error', fatal: false, uncertain: true,
                          message: 'the surviving session did not confirm the delivery in time — your message may or may not have reached it. It is not resent automatically; check the transcript before sending it again.',
                        });
                      }
                      if (closedEarly) { handle.attachClient(null); return; }
                      delivery = handle;
                      console.log(
                        `[orchard] FEAT-065: delivered the message into the drain-held survivor ` +
                        `(broker pid ${survivor.hostPid}, CLI pid ${survivor.claudePid ?? '?'}) as a normal turn — session ${resumeId}`,
                      );
                      // The distinct ack the client renders as "delivered — the
                      // reply arrives from the transcript"; it retires the
                      // BUG-045 drain-wait row exactly once.
                      send({ t: 'ack', of: 'start', deliveredVia: 'survivor', sdkSessionId: resumeId });
                      /*
                       * BUG-072 — and immediately, the answer to "what is
                       * running": the client's ack handler clears its own
                       * optimistic busy state, so without this the strip is
                       * EMPTY for up to a poll interval while the turn we just
                       * injected runs. Same snapshot structure, same authority
                       * (the broker's declarations + this delivery's first-hand
                       * evidence); the 4s poll keeps it corrected afterwards.
                       */
                      const fresh = survivingHostForSession(resumeId) ?? survivor;
                      send({
                        t: 'running-snapshot',
                        snapshot: snapshotOfSurvivor(fresh, {
                          delivery: deliveryEvidenceFor(resumeId),
                          ended: outcomes.list({ sessionIds: [resumeId, fresh.stationSessionId], limit: 20 }),
                        }),
                      });
                    });
                  return;
                }
                return refuseDrainHeld();
              }
              // probe.state === 'dead' — the survivor is a corpse; do not block
              // the send behind a turn that is not actually running.
              dropDeadSurvivorHost(survivor);
              send({ t: 'status', status: `the previous survivor for this session was already finished (${probe.reason}) — dropped it and resuming from the transcript` });
            }
          }
          // Starting is async now: isolation "container" must have a live
          // container before the SDK spawns. `starting` holds the slot so a
          // second 'start' racing on the same socket can't open two sessions.
          /*
           * BUG-217 round 3 (plan review #6) — one prompt-bearing resume of a
           * session at a time, across sockets AND the outbox: two starts of one
           * session would put two CLIs onto one transcript (the BUG-022 shape).
           * `starting` is per socket, so it cannot say this. Retryable: the tab
           * hands the text to the session's outbox, which delivers it once the
           * first start is a live bridge.
           */
          const resumeOne = cmd.resumeSessionId && typeof cmd.prompt === 'string' && cmd.prompt.trim() ? cmd.resumeSessionId : null;
          if (resumeOne && resumeStarting.has(resumeOne)) {
            return send({
              t: 'error', fatal: false, retryable: true,
              message: 'another tab is starting this session right now — your message is queued and sends itself in a moment',
            });
          }
          /*
           * BUG-253 — a NEW session's first message goes to disk BEFORE anything else happens to it: its own
           * start box in the outbox (`mintStartRow`, fsync'd). Until then it lived only in this process's memory,
           * and an admission failure, a closed tab, a restart or a CLI that died before init lost it without a
           * trace. If it cannot be saved, the session is not started: nothing runs that Orchard could not keep.
           */
          /*
           * FEAT-120 — a CROSS-PROVIDER CONTINUATION. The client asked to carry
           * this conversation onto the other engine; it sent only the SOURCE id
           * (`continueFrom`), never the transcript. The seed is built SERVER-SIDE
           * from the source's uniform entries (read-only — the original session
           * is never touched), rides the FIRST TURN as the prompt (BUG-165: never
           * the system prompt), and the continuation link is recorded write-once
           * on the new (child) session's provenance. The target engine is the
           * start's own provider override; on-demand, no after-reset gate.
           */
          let continuation: { sessionId: string; provider: 'openai' | 'anthropic' } | undefined;
          let handoffMode: 'replay-text' | 'summary' | undefined;
          if (!cmd.resumeSessionId && cmd.continueFrom && typeof cmd.continueFrom === 'object') {
            const cf = cmd.continueFrom as { encodedDir?: unknown; sessionId?: unknown };
            const srcDir = typeof cf.encodedDir === 'string' && cf.encodedDir ? cf.encodedDir : hist.encodeCwd(project.hostPath);
            const srcId = typeof cf.sessionId === 'string' ? cf.sessionId : '';
            if (!srcId) return send({ t: 'error', fatal: true, message: 'continueFrom.sessionId is required to continue a conversation' });
            const read = ot.readUniformSession(srcDir, srcId);
            if (!read.found || !read.entries.length) {
              return send({ t: 'error', fatal: true, message: `cannot continue: no readable conversation for ${JSON.stringify(srcId)}` });
            }
            const sourceProvider = read.provider === 'openai' || read.provider === 'anthropic' ? read.provider : null;
            cmd.prompt = buildHandoffSeed(read.entries, { sourceProvider, elided: read.elided }).seed;
            handoffMode = 'replay-text';
            if (sourceProvider) continuation = { sessionId: srcId, provider: sourceProvider };
          }
          // BUG-313 r11 (IV mx1fjj3f) — WHO launched it, by caller provenance (never a client field).
          // A WS start has no requireUserCaller (an agent may launch a session), but only the
          // user's launch may seal its explicit permissionMode into the per-session record.
          const userStart = isUserCaller(req, { allowPaired: true });
          let startRow: { box: string; id: string; attempt: number } | null = null;
          if (!cmd.resumeSessionId && ((typeof cmd.prompt === 'string' && cmd.prompt.trim()) || startAttachments.length)) {
            try {
              startRow = mintStartRow({
                projectId: project.id, text: typeof cmd.prompt === 'string' ? cmd.prompt : '',
                attachments: startAttachments, // FEAT-177 — durable across restart / Send again
                // The overrides as the start received them (BUG-196's resume drop does not apply to a new session): the
                // pump's Send again re-validates them with the same validator, as the resume route does.
                overrides: rawWithPick && typeof rawWithPick === 'object' && !Array.isArray(rawWithPick) ? rawWithPick as Record<string, unknown> : null,
                templateIds: Array.isArray(cmd.templateIds) ? cmd.templateIds.filter((x): x is string => typeof x === 'string') : null,
                from: sender, // FEAT-197 r3 — Send again keeps the caption
                userCaller: userStart, // BUG-313 r11 — the server's caller verdict, for Send again
              }, { watched: true });
              startBoxes.push(startRow.box);
            } catch (err) {
              return send({ t: 'error', fatal: true, message: `Orchard could not save your message (${(err as Error).message}), so it did not start the session — nothing was sent` });
            }
          }
          if (resumeOne) resumeStarting.add(resumeOne);
          starting = true;
          // FEAT-078 native-Codex backfill: now done at the door (BUG-196 round 4), before the engine is resolved.
          send({ t: 'status', status: project.isolation === 'container' ? 'preparing container…' : 'starting…' });
          (startRow
            ? runNewSessionStart({
              project, prompt: cmd.prompt, attachments: startAttachments, instructions, overrides, initialBinding, onEvent: send,
              ...(continuation ? { continuedFrom: continuation, handoffMode } : {}), // FEAT-120
              firstUuid: startUuid, // BUG-278
              firstFrom: sender, // FEAT-197 r3 — tagged by the session at init, when its id exists
              birthRecordAllowed: userStart, // BUG-313 r11
              // FEAT-175: a start waiting for a git-grant container rebuild is dropped before admission if this socket closes.
              abandoned: () => closedEarly,
              startRow, settle: true,
            }).session
            : startSession({
              project,
              firstPrompt: cmd.prompt,
              firstAttachments: startAttachments, // FEAT-177
              firstUuid: startUuid, // BUG-278
              // FEAT-197 r3 — a fork's / prompt-bearing resume's first turn, tagged by the session at init.
              ...((typeof cmd.prompt === 'string' && cmd.prompt.trim()) || startAttachments.length ? { firstFrom: sender } : {}),
              resumeSessionId: cmd.resumeSessionId,
              fork: cmd.fork,
              resumeEncodedDir: cmd.resumeEncodedDir,
              birthRecordAllowed: userStart, // BUG-313 r11 (a fork is a fresh launch)
              instructions,
              overrides,
              ...(initialBinding ? { initialBinding } : {}),
              ...(continuation ? { continuedFrom: continuation, handoffMode } : {}), // FEAT-120
              onEvent: send,
              // FEAT-175: a start waiting for a git-grant container rebuild is dropped before admission if this socket closes.
              abandoned: () => closedEarly,
            }))
            .then((s) => {
              starting = false;
              if (closedEarly) {
                // FEAT-197 — another client that joined meanwhile keeps the session:
                // this socket releases only its own sink (none can today — registration
                // and this continuation share one macrotask — but never close under a peer).
                if (s.clientCount > 1 && s.hasSink(send)) { s.detachSink(send); return; }
                void s.close('socket closed during start').catch(() => {});
                return;
              }
              session = s;
              send({
                t: 'ack',
                of: 'start',
                stationSessionId: s.id,
                uuid: s.firstUuid ?? undefined, // BUG-278 — the first turn's resolved identity
                isolation: project.isolation,
                containerName: s.containerName,
                instructionMode: s.composed.mode,
                appliedTemplates: s.composed.appliedIds,
                overridden: s.overriddenFields,
                effective: s.effective,
                capabilities: s.capabilities, // FEAT-037 P3: engine honesty flags
                permissionModeSource: s.permissionModeSource,
                fork: s.forkInfo(),
                // null = this session has NO restore point. Branch on
                // startSnapshotStatus, NOT on this being null: 'disabled' is a
                // setting, 'failed' is a problem, and they must not read alike.
                startSnapshotId: s.startSnapshotId,
                startSnapshotStatus: s.startSnapshotStatus,
                startSnapshotError: s.startSnapshotError,
              });
              // BUG-034: the client resets its view on the ack, so the running
              // set is re-published AFTER it — the first turn's `main` row must
              // not depend on the client having kept a frame that arrived
              // before it knew which session it was looking at.
              s.pushRunningSnapshot(true);
            })
            .catch(() => {
              // startSession already emitted a fatal 'error' event with the
              // real reason; re-emitting here would double-report it.
              starting = false;
            })
            .finally(() => { if (resumeOne) resumeStarting.delete(resumeOne); });
          return;
        }
        case 'send': {
          if (!session) return send({ t: 'error', message: 'no session on this socket', fatal: false });
          /*
           * FEAT-168 r6 — there is deliberately NO auto-reopen call here (or in
           * any other delivery path). CLOSED is derived: a session reads closed
           * only while its transcript's latest input prompt is the one recorded
           * at close (session-closed.ts), so this message reopens it the moment
           * the CLI records it — as does every other route, listed or not.
           */
          /*
           * Agent-targeted turns: refused, not faked. The SDK exposes no way to
           * deliver a message into a live subagent — pushing it would just run it
           * on the main thread while the UI showed it inside the agent's pane,
           * which is exactly the kind of lie this project exists to avoid.
           */
          if (cmd.targetAgentId) {
            const agent = session.liveAgents().find((a) => a.agentId === cmd.targetAgentId);
            send({
              t: 'subagent-send-unsupported',
              targetAgentId: cmd.targetAgentId,
              agentStatus: agent?.status ?? null,
              reason:
                'The Claude Agent SDK has no channel for sending a message into a running subagent. ' +
                'Its Query interface exposes no send-to-task method, and the only inbound task operations in the ' +
                'control protocol are stop_task and background_tasks — neither carries a message payload. ' +
                'Subagent transcripts are readable, but the conversation is one-way. ' +
                'Steer the main thread instead, or start a new turn describing what you want changed.',
            });
            return send({ t: 'ack', of: 'send', delivered: false, targetAgentId: cmd.targetAgentId });
          }
          // BUG-159 — send() no longer throws when a turn is in flight; it HOLDS
          // the message in the runtime input queue and reports `queued:true`. The
          // ack carries that through so the tab can caption it honestly ("queued
          // behind background work") instead of the old bare marker or a refusal.
          /*
           * BUG-191 — an ADOPT-GATED session takes a message only with the
           * broker's correlated acceptance, so this ack is sent only once the
           * broker has WRITTEN it. A refusal goes back retryable, tagged
           * `of:'send'` + the client's `sendId`, so the tab recovers exactly that
           * attempt's rows into its queue; an unanswered delivery is `uncertain`
           * (never a blind resend). Before this, the gate's throw reached the
           * socket catch-all below, which dropped `retryable`, and the tab kept a
           * bubble for a message that was never delivered.
           */
          const sendId = typeof cmd.sendId === 'string' ? cmd.sendId : undefined;
          // BUG-278 — the client's send-identity uuid. Validated + replaced-if-dup
          // by the session; the resolved value is echoed on the ack so the client
          // binds its optimistic bubble to the identity actually in flight.
          const clientUuid = typeof cmd.uuid === 'string' ? cmd.uuid : undefined;
          // FEAT-177: resolve attachment references against this session's project store (server owns
          // media type / size / path) and refuse LOUDLY up front if the engine cannot take an image —
          // never a silent text-only send. A missing blob also fails here, before any turn opens.
          let sendAttachments: AttachmentRef[];
          try { sendAttachments = resolveRefs(session.project.id, cmd.attachments); }
          catch (err) {
            if (err instanceof AttachmentError) return send({ t: 'error', fatal: false, of: 'send', sendId, message: err.message });
            throw err;
          }
          if (needsImageCapability(sendAttachments) && !session.capabilities.imageAttachments) {
            return send({ t: 'error', fatal: false, of: 'send', sendId, message: `This session runs on ${session.capabilities.imageAttachments ? 'this provider' : 'codex'}, which can't receive images or PDFs yet — remove the image attachment or switch the session to a Claude provider. (Text files can be attached to any provider.)` });
          }
          // FEAT-175: this socket still points at a bridge the grant rebuild closed. The message goes to the
          // outbox (retryable), which resumes the same session once the container is ready.
          if (session.closed && grantRebuild.wasReaped(session.id)) {
            return send({ t: 'error', fatal: false, retryable: true, code: 'rebuild-hold', of: 'send', sendId,
              message: grantRebuild.turnHoldOf(session.project.id)?.message ?? 'the container was recreated for a git-write grant change — your message resumes the session' });
          }
          // BUG-217 round 5: queued messages go first, and the outbox's own delivery is never raced.
          if (outboxBlocks(session.sdkSessionId)) {
            return send({ t: 'error', fatal: false, retryable: true, code: 'outbox-pending', of: 'send', sendId, message: OUTBOX_PENDING_MESSAGE });
          }
          if (session.adoptGated) {
            const sid = session.sdkSessionId;
            if (sid && deliveryInFlight.has(sid)) {
              return send({ t: 'error', fatal: false, retryable: true, of: 'send', sendId, message: 'another delivery into this session is in flight — your message is queued and sends itself in a moment' });
            }
            const token = Symbol('delivery');
            if (sid) deliveryInFlight.set(sid, token);
            const gatedSession = session;
            void session.sendGated(cmd.prompt, sendAttachments, clientUuid)
              .then((r) => {
                if (r.outcome === 'delivered') {
                  send({ t: 'ack', of: 'send', delivered: true, queued: false, sendId, uuid: r.uuid });
                  return announceUserTurn(gatedSession, { text: cmd.prompt, uuid: r.uuid, attachments: sendAttachments, from: sender });
                }
                if (r.outcome === 'refused') return send({ t: 'error', fatal: false, retryable: true, of: 'send', sendId, message: r.message, drain: r.drain });
                return send({ t: 'error', fatal: false, uncertain: true, of: 'send', sendId, message: r.message });
              })
              .catch((err) => { send({ t: 'error', fatal: false, uncertain: true, of: 'send', sendId, message: `the delivery could not be confirmed (${(err as Error).message}) — it is not resent automatically; check the transcript before sending it again` }); })
              .finally(() => { if (sid && deliveryInFlight.get(sid) === token) deliveryInFlight.delete(sid); });
            return;
          }
          let sent: { delivered: boolean; queued: boolean; uuid: string };
          try {
            sent = session.send(cmd.prompt, sendAttachments, clientUuid);
          } catch (err) {
            const e = err as Error & { retryable?: boolean; drain?: unknown; code?: string };
            if (e.retryable) return send({ t: 'error', fatal: false, retryable: true, of: 'send', sendId, message: e.message, drain: e.drain as never, ...(e.code === 'rebuild-hold' ? { code: 'rebuild-hold' as const } : {}) });
            throw err;
          }
          send({ t: 'ack', of: 'send', delivered: sent.delivered, queued: sent.queued, sendId, uuid: sent.uuid });
          // FEAT-197 — every other client of this session shows the message too (after the ack, so the sender's bubble already carries the resolved uuid).
          if (sent.delivered || sent.queued) announceUserTurn(session, { text: cmd.prompt, uuid: sent.uuid, attachments: sendAttachments, queued: sent.queued, from: sender });
          return;
        }
        case 'interrupt':
          if (!session) return send({ t: 'error', message: 'no session on this socket', fatal: false });
          void session.interrupt();
          return send({ t: 'ack', of: 'interrupt' });
        case 'approval-response': {
          /*
           * FEAT-065: a turn delivered into a drain-held survivor has no
           * AgentSession — its `can_use_tool` was relayed by the delivery
           * handle, and the answer goes back the same way (same ack shape, so
           * the client's approval card settles identically).
           */
          if (!session && delivery) {
            const ok = delivery.answerApproval(cmd.requestId, cmd.allow, cmd.message);
            return send({ t: 'ack', of: 'approval-response', requestId: cmd.requestId, matched: ok, allow: cmd.allow });
          }
          if (!session) return send({ t: 'error', message: 'no session on this socket', fatal: false });
          // Echo the request id: with concurrent approvals in flight the UI
          // cannot match a bare {matched} ack positionally without guessing.
          // 2026-10-13 — read BEFORE answering: an answer to a card the deadline already
          // refused is recorded as a late-answer incident and the client is told why.
          const late = session.wasRefusedForNoAnswer(cmd.requestId, 'approval');
          // FEAT-197 round 2 — the answerer is THIS socket (`connId`), never a client field.
          const ok = session.answerApproval(cmd.requestId, cmd.allow, cmd.message, connId);
          return send({ t: 'ack', of: 'approval-response', requestId: cmd.requestId, matched: ok, allow: cmd.allow, ...(late ? { refusedForNoAnswer: true } : {}) });
        }
        case 'question-response': {
          if (!session) return send({ t: 'error', message: 'no session on this socket', fatal: false });
          /*
           * Matched by requestId, never by order: two questions can be pending
           * at once, and a stale answer for one that already resolved must come
           * back `matched:false` rather than settle its neighbour.
           *
           * `answered` distinguishes a real answer from the deliberate "carry on
           * without me" pass — the UI must not show "answered" for the latter.
           */
          const lateQ = session.wasRefusedForNoAnswer(cmd.requestId, 'question');
          const r = session.answerQuestion(cmd.requestId, cmd.answers, connId);
          return send({
            t: 'ack',
            of: 'question-response',
            requestId: cmd.requestId,
            matched: r.matched,
            answered: r.answered,
            ...(lateQ ? { refusedForNoAnswer: true } : {}),
          });
        }
        case 'plan-response': {
          if (!session) return send({ t: 'error', message: 'no session on this socket', fatal: false });
          const lateP = session.wasRefusedForNoAnswer(cmd.requestId, 'plan');
          const ok = session.answerPlan(cmd.requestId, cmd.approved, cmd.message, connId);
          return send({
            t: 'ack',
            of: 'plan-response',
            requestId: cmd.requestId,
            matched: ok,
            approved: cmd.approved,
            ...(lateP ? { refusedForNoAnswer: true } : {}),
          });
        }
        case 'set-permission-mode': {
          /*
           * BUG-313 — a BORN session's permissionMode has ONE owner: the sealed record,
           * written only through the user-gated POST /api/sessions/:id/settings route
           * (which applies it to the live CLI AND persists atomically). This legacy WS op
           * changed the live CLI WITHOUT touching the record, so a stale tab (one loaded
           * before this change) that still sent it drove the live mode and the record out
           * of sync — the record then re-armed the OLD mode on the next resume (the exact
           * reported symptom, via the drift path). The current client no longer sends this
           * op; refuse it so it can never be a second, un-gated, un-provenanced writer of
           * the live mode. Pre-start arming still rides start.overrides (no session yet).
           */
          return send({
            t: 'ack', of: 'set-permission-mode', requestId: cmd.requestId, mode: cmd.mode, ok: false,
            error: session
              ? 'permissionMode is owned by the per-session settings record — change it through POST /api/sessions/:id/settings, not this socket'
              : 'no live session on this socket — set permissionMode in start.overrides instead',
          });
        }
        case 'set-model': {
          if (!session) {
            // Honest and specific: nothing to change on this socket, and the
            // caller should use start.overrides.model for a not-yet-started one.
            return send({
              t: 'ack', of: 'set-model', requestId: cmd.requestId, model: cmd.model, ok: false,
              error: 'no live session on this socket — set model in start.overrides instead',
            });
          }
          void session
            .setModel(cmd.model ?? null)
            .then((r) =>
              send({ t: 'ack', of: 'set-model', requestId: cmd.requestId, model: r.model, ok: r.ok, error: r.error }),
            )
            .catch((err: Error) =>
              send({ t: 'ack', of: 'set-model', requestId: cmd.requestId, model: cmd.model, ok: false, error: err.message }),
            );
          return;
        }
        case 'switch-account': {
          /*
           * FEAT-160 — switch the Claude account of a RUNNING session. The account
           * is a spawn-time env var (CLAUDE_CONFIG_DIR), so unlike set-model/
           * set-permission-mode it cannot be changed in place: this reaps the idle
           * CLI under the old account and the client re-resumes the SAME session id
           * under the new account via the ordinary start{resumeSessionId,
           * overrides:{claudeAccount}} path (BUG-022 survivor guard included).
           */
          const requestId = cmd.requestId;
          // BUG-255 r2 — a live-switch refusal is also recorded in the declared fact (and pushed), so a
          // tab whose ack is lost resolves it from the server instead of guessing.
          const liveSid = session ? (session.sdkSessionId ?? session.resumeOf ?? null) : null;
          const ackFail = (error: string, retryable?: boolean) => {
            if (liveSid) settleAccountSwitch(liveSid, { requestId: typeof requestId === 'string' ? requestId : null, outcome: 'refused', reason: error });
            send({ t: 'ack', of: 'switch-account', requestId, ok: false, error, ...(retryable ? { retryable: true } : {}) });
          };
          if (!session) {
            /*
             * BUG-255 — OFFLINE REBIND. No live session drives THIS socket, but the
             * pick still targets a specific session: the resumable one in the dock.
             * The old handler refused here, so a bound-but-not-live pick fell back to
             * a client override that `dropBoundAccountOverride` then silently discarded
             * on resume — the reported bug. Route it through this one switching
             * operation instead, deciding reap-vs-rebind-vs-refuse from the SERVER's
             * own lifetime authorities, never the client's view predicate (`dockLive`):
             * a session not live on this socket may still be running via another tab's
             * bridge, the detached outbox pump, or a restart survivor, and rebinding
             * under a running launch would not reach it (the binding is read only at
             * the next spawn). So a durable rebind is allowed ONLY for a PROVEN-stopped
             * session; anything live refuses visibly.
             */
            if (typeof cmd.sessionId !== 'string') {
              return ackFail('no live session on this socket — set the account with start.overrides.claudeAccount when you start one');
            }
            const r = offlineRebindAccount({ sessionId: cmd.sessionId, encodedDir: cmd.encodedDir, projectId: cmd.projectId, account: cmd.account, inherit: cmd.inherit, requestId });
            if (r.ok) return send({ t: 'ack', of: 'switch-account', requestId, ok: true, account: r.account, sessionId: cmd.sessionId, rebound: true });
            return send({ t: 'ack', of: 'switch-account', requestId, ok: false, retryable: r.retryable, error: r.error });
          }
          /*
           * BUG-255 r5 — read the CURRENT project from the registry, never
           * `session.project` (the START-TIME snapshot). `effectiveLaunchAccount`
           * (the one launch authority, which the next spawn and the indicator fact
           * both call) reads the live project: if this session's project was PATCHed
           * to `container` while it ran, a per-session account pick is no longer valid
           * (the credential is a container-wide bind, FEAT-145) and the next launch
           * will use the PROJECT account whatever the binding says. Validating against
           * the stale snapshot (isolation `direct`) let the container refusal below
           * miss, so a pick of B was ACKed "switched to B", the binding written to B
           * and the old CLI reaped — yet the next launch stayed on the project account
           * (independent verify r4, run c36f27a6). Re-reading `reg.getProject` keeps
           * this gate's accept/refuse in lockstep with what the launch actually does:
           * the SAME live project feeds both. (The offline-rebind path already reads
           * `reg.getProject`; only the live path had the hole.)
           */
          const proj = reg.getProject(session.project.id) ?? session.project;
          /*
           * Validate BEFORE touching the running session: existence + normalization
           * + the container refusal (validateSessionOverrides), then the loud
           * ready/credential gate (resolveLaunchAccountDir). A missing, container,
           * logged-out or credential-less account therefore fails here with the OLD
           * session still running and untouched — never silently spends the wrong
           * (or default) plan's quota.
           */
          let normalized: string | null;
          try {
            /*
             * FEAT-160 round 4 — resolve an "inherit / Project default" pick HERE, the
             * same way a FRESH session resolves its account: the project setting UNDER the
             * machine-wide default (`applyGlobalDefaults`). The client used to resolve it
             * as `project.settings.claudeAccount ?? null`, which omits the machine-default
             * layer that lives only on the server — so on a session billing the machine
             * default M, picking "Project default" bound `{account:null}` (~/.claude) and,
             * because the binding is authoritative, that mis-bind could not be corrected by
             * re-picking M. The client now sends the RAW choice (`inherit`) and the server
             * owns the full chain, so the binding gets the concrete account a new session
             * on this project would run on.
             */
            const requested = cmd.inherit === true
              ? projectLaunchAccount(proj)
              : cmd.account;
            const v = validateSessionOverrides({ claudeAccount: requested }, { isolation: proj.isolation });
            normalized = (v.claudeAccount ?? null) as string | null;
            resolveLaunchAccountDir(normalized); // throws (AccountError) if not ready / no credential
          } catch (err) {
            return ackFail((err as Error).message);
          }
          /*
           * A turn in flight (a pending permission/question/plan card also keeps the
           * session busy) must finish first: reaping mid-turn truncates it and the
           * new CLI cannot pick up a half-delivered turn. Do NOT auto-interrupt.
           */
          if (session.busy) {
            return ackFail('finish or interrupt the current turn before switching accounts — the account applies to the next turn, which cannot start until this one ends');
          }
          const live = session;
          const sessionId = live.sdkSessionId ?? live.resumeOf ?? null;
          /*
           * FEAT-160 round 3 (plan review refuted the owed-work-gate plan) — the
           * account a session runs on is now a SERVER-OWNED fact (session-accounts.ts),
           * written HERE before the reap and read at the one spawn chokepoint (the
           * AgentSession constructor). So billing-correctness is no longer this gate's
           * job: whoever resumes this session next — this tab, another tab with a stale
           * override, the outbox pump replaying a queued row, a boot re-pump — reads the
           * bound account and cannot run it on the old one. A queued outbox row is
           * therefore SAFE to carry across the switch (it resumes under the NEW bound
           * account — "switch and continue", not a silent per-tab move), so it is NOT a
           * reason to refuse.
           *
           * This gate's ONLY remaining job is not to TRUNCATE live work by reaping it:
           *   - a turn in flight (checked above, and re-checked after the await);
           *   - work that OUTLIVES the turn — `closeLifetime()`, the SAME authority
           *     `releaseSocketSession`/`closeAllSessions` read (ARCH-002/ARCH-010), a
           *     background lane/subagent/Bash or a draining broker; anything but a
           *     settled `no` refuses (a lifetime-query error refuses too — biased to
           *     NOT reaping live work);
           *   - an ACTIVE delivery into the CLI right now (`deliveryInFlight` — which
           *     the outbox pump's reserve also sets — or a `resumeStarting` spawn):
           *     reaping mid-delivery truncates it, so refuse RETRYABLE.
           */
          if (!sessionId) {
            return ackFail('the session has not reported its id yet — wait a moment and switch again');
          }
          if (deliveryInFlight.has(sessionId) || resumeStarting.has(sessionId)) {
            return ackFail('a message is being delivered into this session right now — try the switch again in a moment', true);
          }
          // Hold the session's delivery reservation (the SAME map the outbox pump's
          // probe and the send path respect) across the whole reap, so no pump
          // delivery or second switch can interleave the close. Released in `finally`.
          const switchToken = Symbol('switch-account');
          deliveryInFlight.set(sessionId, switchToken);
          const releaseSwitch = () => { if (deliveryInFlight.get(sessionId) === switchToken) deliveryInFlight.delete(sessionId); };
          // BUG-255 r2 — declare the switch IN PROGRESS to every tab (pending, never current).
          accountSwitching.set(sessionId, { requestId: typeof requestId === 'string' ? requestId : null, target: normalized });
          publishAccountFact(sessionId);
          void (async () => {
            try {
              let cl: { lifetime: 'yes' | 'unknown' | 'no'; source: string };
              try { cl = await live.closeLifetime(); }
              catch (err) { return ackFail(`could not determine whether background work is still running under the current account (${(err as Error)?.message ?? err}) — not switching, so no in-flight work is reaped or mis-billed`); }
              if (live.closed) return ackFail('the session ended before the account could be switched — reopen it and switch before starting a turn');
              if (live.busy) return ackFail('finish or interrupt the current turn before switching accounts — the account applies to the next turn, which cannot start until this one ends');
              if (resumeStarting.has(sessionId)) return ackFail('a resume of this session started while switching — try the switch again in a moment', true);
              if (cl.lifetime !== 'no') {
                return ackFail(
                  `background work is still running under the current account (${cl.source}) — ` +
                  'wait for it to finish or stop it before switching, so the next turn does not bill the old account',
                );
              }
              /*
               * Commit: record the server-owned binding DURABLY before the reap. A
               * crash between here and the client's re-resume still resumes on the new
               * account, because every resume reads this binding. Only after it is
               * written do we reap.
               */
              // BUG-255 r3 — what the binding was before this switch, so a failed stop can put it back.
              const prevBinding = getSessionAccount(sessionId);
              try { setSessionAccount(sessionId, normalized); }
              catch (err) { return ackFail(`could not record the account switch (${(err as Error).message}) — not switching, so the session keeps its current account`); }
              // Detach this socket and reap the old CLI. close() sends a graceful
              // stdin-EOF, drains, removes the bridge — so the next resume takes the
              // clean resume path and reads the new bound account. Ack only AFTER the
              // reap, so the client never races a still-draining broker when it re-resumes.
              const heldBySocket = session === live;
              if (heldBySocket) {
                if (delivery) { delivery.attachClient(null); delivery = null; }
                session = null;
              }
              try { await live.close('account switch (FEAT-160)'); }
              catch (err) {
                /*
                 * BUG-255 r3 — THE STOP FAILED: the switch did NOT happen. r2 left the new binding
                 * committed ("deferred") with this socket detached, so the old CLI kept running on the
                 * OLD account owned by nobody, and every "next resume" was refused as "driven in another
                 * tab" (the bridge never closed). Now a failed stop is a FAILED switch, everywhere:
                 *   1. the binding goes back to what it was (so bound == the account the CLI is on);
                 *   2. the old process is never orphaned. DECISION — keep vs reap, by what close() left:
                 *      - the bridge is intact (close() threw before tearing anything down, `!live.closed`):
                 *        it KEEPS SERVING the session under the old account. It is a fully working
                 *        session; reaping it would need the very stop that just failed, or a hard kill
                 *        that could truncate work. If this socket still exists it drives it again
                 *        exactly as before the pick; if the tab went away meanwhile, it is released the
                 *        way that socket's close would have released it (idle → closed, busy → detached).
                 *      - teardown had begun (`live.closed`): no bridge can serve it any more, so the
                 *        leftover CLI is REAPED (reapAfterFailedClose) — a process nobody can answer is
                 *        exactly the orphan this rule forbids.
                 *   3. the outcome is `failed` (pushed to every tab) and the ack is a failure, so the
                 *      indicator stays on the old account as current, with nothing pending.
                 */
                const stopWhy = (err as Error)?.message ?? String(err);
                let restoreNote = '';
                try { restoreSessionAccount(sessionId, prevBinding); }
                catch (rerr) { restoreNote = ` (and the previous binding could not be restored: ${(rerr as Error).message} — the indicator shows the recorded binding as pending)`; }
                let processNote: string;
                if (!live.closed) {
                  if (heldBySocket && !closedEarly && session === null) session = live;
                  else if (heldBySocket) releaseSocketSession(live, 'socket closed', send);
                  processNote = 'the session keeps running on its current account';
                } else {
                  try { live.reapAfterFailedClose(); } catch (rerr) { console.error(`[orchard] BUG-255: reap after a failed account-switch stop failed: ${(rerr as Error).message}`); }
                  processNote = 'its process was stopped; the next message resumes it on its current account';
                }
                const why = `could not stop the current session to switch accounts (${stopWhy}) — the switch did NOT happen; ${processNote}${restoreNote}`;
                console.warn(`[orchard] BUG-255: account switch for session ${sessionId} failed at the stop: ${stopWhy}`);
                const stopped = live.closed; // the process was reaped: the tab is no longer live (resumes on its next message)
                settleAccountSwitch(sessionId, { requestId: typeof requestId === 'string' ? requestId : null, outcome: 'failed', account: prevBinding?.account ?? null, reason: why, ...(stopped ? { stopped: true } : {}) });
                return send({ t: 'ack', of: 'switch-account', requestId, ok: false, error: why, ...(stopped ? { stopped: true, sessionId } : {}) });
              }
              settleAccountSwitch(sessionId, { requestId: typeof requestId === 'string' ? requestId : null, outcome: 'switched', account: normalized, reason: null });
              return send({ t: 'ack', of: 'switch-account', requestId, ok: true, account: normalized, sessionId });
            } finally {
              releaseSwitch();
              // never leave a stale "switching" behind (an exception path that did not settle)
              if (accountSwitching.get(sessionId)?.requestId === (typeof requestId === 'string' ? requestId : null)) { accountSwitching.delete(sessionId); publishAccountFact(sessionId); }
            }
          })();
          return;
        }
        case 'follow': {
          if (!cmd.sessionId || !cmd.dir) return send({ t: 'error', message: 'follow requires sessionId and dir', fatal: false });
          const fkey = `${cmd.dir}\0${cmd.sessionId}`;
          if (follows.has(fkey)) return send({ t: 'ack', of: 'follow', already: true });
          /*
           * NEVER double-emit. If any live bridge is driving this SDK session,
           * that bridge already streams its messages; adding a file watch would
           * deliver every message twice.
           */
          // A DETACHED bridge streams to nobody — the file is then the only
          // truthful window into the running work, so watching it is right.
          const drivenHere = liveSessions().some((s) => s.sdkSessionId === cmd.sessionId && !s.detached);
          if (drivenHere) {
            send({
              t: 'follow-status', sessionId: cmd.sessionId, dir: cmd.dir, following: false,
              live: true,
              reason: 'this session is being driven by the dashboard — its live bridge is already the source of truth, so the file is not watched as well',
            });
            return send({ t: 'ack', of: 'follow', following: false });
          }
          const h = watcher.watchSession(cmd.dir, cmd.sessionId, (batch) => {
            send({
              t: 'session-appended',
              sessionId: batch.sessionId, dir: batch.dir,
              messages: attachSenderTags(String(batch.sessionId ?? cmd.sessionId), batch.messages), bytesRead: batch.bytesRead, // FEAT-197 r4
              fileBytes: batch.fileBytes, resynced: batch.resynced,
            });
          });
          if (!h) {
            send({ t: 'follow-status', sessionId: cmd.sessionId, dir: cmd.dir, following: false, live: false, reason: 'no session file on disk for that dir/sessionId' });
            return send({ t: 'ack', of: 'follow', following: false });
          }
          follows.set(fkey, h);
          send({ t: 'follow-status', sessionId: cmd.sessionId, dir: cmd.dir, following: true, live: watcher.isSessionLive(cmd.dir, cmd.sessionId) });
          return send({ t: 'ack', of: 'follow', following: true, startCursor: h.startCursor });
        }
        case 'unfollow': {
          // No args = stop following everything on this socket (navigating away).
          const keys = cmd.sessionId && cmd.dir ? [`${cmd.dir}\0${cmd.sessionId}`] : [...follows.keys()];
          let n = 0;
          for (const k of keys) {
            const h = follows.get(k);
            if (!h) continue;
            h.close();
            follows.delete(k);
            n++;
          }
          return send({ t: 'ack', of: 'unfollow', stopped: n });
        }
        case 'close':
          // BUG-018: the client sends this EXPLICIT close on every session
          // switch/reopen (closeSocket() at the top of openSession()), not just
          // on a deliberate shutdown. It must be no more destructive than a raw
          // socket drop: a BUSY session with an open (unanswered) permission/
          // plan/question card must DETACH — preserving it in the live registry
          // and KEEPING its #approvals for reattach/replay (BUG-008) — NOT
          // close+auto-deny+vacate. This mirrors the ws.on('close') path below;
          // an IDLE session with no work outliving its turn still closes
          // normally (BUG-043 added the second half of that test).
          // FEAT-065: an explicit close detaches the delivery relay too — the
          // injected turn keeps running in the survivor; any later approval it
          // raises takes the bounded deny (nobody is attached to answer).
          if (delivery) { delivery.attachClient(null); delivery = null; }
          releaseSocketSession(session, 'client closed', send);
          session = null;
          return send({ t: 'ack', of: 'close' });
        default:
          return send({ t: 'error', message: `unknown command ${(cmd as { type: string }).type}`, fatal: false });
      }
    } catch (err) {
      send({ t: 'error', message: (err as Error).message, fatal: false });
    }
  });

  ws.on('close', () => {
    accountFactSockets.delete(ws); // BUG-255 r2
    closedEarly = true;
    // BUG-253: nobody watches this socket's new-session starts any more — a first message still waiting for its
    // session's init is listed in the project's dock from now on.
    for (const b of startBoxes) unwatchStartRow(b);
    /*
     * FEAT-145 — a login belongs to the socket that started it. A closed tab is
     * an abandoned attempt: kill the CLI's whole process group and remove the
     * half-made account, rather than leaving a blocked-on-stdin CLI and a
     * pending row behind with nothing able to finish either.
     */
    if (loginAccountId) {
      cancelClaudeLogin(loginAccountId, 'the dashboard connection closed');
      loginAccountId = null;
    }
    // A leaked fs.watch is a real leak: release every follow this socket held.
    for (const h of follows.values()) h.close();
    follows.clear();
    // FEAT-065: the delivery relay's client is gone — detach it. The injected
    // turn keeps running in the survivor; pending/future approvals take the
    // bounded deny path instead of waiting on a dead socket.
    if (delivery) { delivery.attachClient(null); delivery = null; }
    // A BUSY session must not die because its tab looked away — detach it and
    // let the work finish (it self-closes at the turn boundary, or a returning
    // socket re-attaches). An idle session closes as before: resume recreates
    // it cheaply, and keeping idle CLIs alive would just leak processes —
    // UNLESS live background work outlives the turn (BUG-043).
    releaseSocketSession(session, 'socket closed', send);
    session = null;
  });
});

/* ------------------------------------------------------------------ startup */

/*
 * A local dashboard must not lose every other live session because one session's
 * transport misbehaved. The Agent SDK rejects its internal pending control
 * responses during cleanup ("Query closed before response received") with no
 * catcher, which killed the whole server — observed while closing a session
 * mid-request. Log loudly, keep serving. Nothing is swallowed silently.
 */
process.on('unhandledRejection', (reason) => {
  const e = reason as Error;
  console.error(`[orchard] UNHANDLED REJECTION (server kept running): ${e?.stack ?? String(reason)}`);
});
process.on('uncaughtException', (err) => {
  console.error(`[orchard] UNCAUGHT EXCEPTION (server kept running): ${err?.stack ?? String(err)}`);
});

/*
 * BUG-117 — a boot that MEANT to be isolated and missed must find out here, not
 * from the user's session ending. `assertDataDirIntent` throws when a
 * data-dir-shaped variable is set while the one real knob (`CLAUDE_STATION_DATA`)
 * is not: that combination means the caller believes it is pointed at a scratch
 * tree while every destructive path in this process — chiefly the survivor
 * re-adopt below — is aimed at the real one.
 */
try {
  assertDataDirIntent();
} catch (err) {
  console.error(`[orchard] REFUSING TO START — ${(err as Error).message}`);
  process.exit(78); // EX_CONFIG
}

// This process IS the production station server — the one sanctioned writer of
// real ~/.claude/projects transcripts through ClaudeRuntime. Mark it so the
// fixture-pollutes-reality guard (assertSessionStoreIsolated) lets the user's
// real sessions through while still refusing an in-process verification harness
// that reaches a real-store write. A spawned TEST server also runs this line,
// but such suites isolate CLAUDE_STATION_DATA, which the guard's other arm
// catches independently.
markSanctionedRealStoreWriter();

ensureDir(dataDir());
/*
 * BUG-290 — scratch-server self-defence. Armed ONLY for a test-harness server
 * (CLAUDE_STATION_TEST_HARNESS, injected by isolatedServerEnv) on an ISOLATED
 * data dir, so the production server (shared data dir, neither flag) is never
 * affected. It EXITS the moment its launcher dies or its cwd/data dir is deleted,
 * so a killed verify script can never leave a CPU-spinning orphan behind.
 */
{
  const harnessFlag = (process.env.CLAUDE_STATION_TEST_HARNESS ?? '').trim();
  const enabled = harnessFlag !== '' && harnessFlag !== '0' && dataDirMode() === 'isolated';
  if (enabled) {
    const launcherPid = Number(process.env.CLAUDE_STATION_LAUNCHER_PID);
    let cwd = '';
    try { cwd = process.cwd(); } catch { cwd = ''; }
    startHarnessWatchdog({
      enabled: true,
      launcherPid: Number.isInteger(launcherPid) && launcherPid > 1 ? launcherPid : null,
      cwd: cwd || dataDir(),
      dataDir: dataDir(),
    });
    console.log(`[orchard] test-harness self-defence armed (launcher pid ${process.env.CLAUDE_STATION_LAUNCHER_PID ?? 'unset'}, cwd ${cwd || '(gone)'})`);
  }
}
/*
 * BUG-217 rounds 7–9 (and BUG-220) — ONE SERVER PER DATA DIR, enforced by the
 * kernel. Two servers on one CLAUDE_STATION_DATA each loaded the outbox into
 * their own memory and both handed the same queued message to the CLI (CLI ×2);
 * they also race the registry, the session hosts, the containers and the lane
 * ledger. The lock (`lanes.claimDataDir`) is an exclusive flock on the data
 * DIRECTORY's own inode: a symlink, a bind mount (a container volume), another
 * namespace or a rename all reach the same lock, there is no lock file to
 * delete or replace, and the kernel frees it when the holder dies, even by
 * kill -9. If the path later names a different directory (moved and copied
 * back), the holder stops and exits — see `onWriterLost` below. It
 * is taken HERE, before anything below reads or writes the data dir. A restart
 * that overlaps its predecessor waits for it, bounded; a holder still there
 * after that is another server, and this one refuses to start.
 */
{
  const waitMs = (() => { const v = Number(process.env.CLAUDE_STATION_DATA_LOCK_WAIT_MS); return Number.isFinite(v) && v >= 0 ? v : 30_000; })();
  const lock = await lanes.claimDataDir({
    port: PORT,
    waitMs,
    onWait: (h) => console.log(`[orchard] data dir ${dataDir()} is held by another Orchard server (${lanes.describeHolder(h)}) — waiting up to ${Math.round(waitMs / 1000)}s for it to exit (a restart overlap)`),
  });
  if (!lock.ok && lock.reason === 'held') {
    console.error(
      `[orchard] REFUSING TO START — another Orchard server is using the data dir ${dataDir()} (${lanes.describeHolder(lock.holder)}; it holds the lock on the directory ${lock.name}), ` +
      `and it was still there after ${Math.round(lock.waitedMs / 1000)}s. One data dir has exactly one server: two would each send the same queued ` +
      'message and race the registry, the session hosts and the containers. Stop that server, or point CLAUDE_STATION_DATA at another directory.',
    );
    process.exit(78); // EX_CONFIG, the same refusal as a mis-set data dir above
  }
  if (!lock.ok) {
    console.error(`[orchard] REFUSING TO START — cannot lock the data dir ${dataDir()}, so nothing guarantees it has one server: ${lock.reason}`);
    process.exit(78);
  }
  if (lock.waitedMs >= 200) console.log(`[orchard] data dir lock taken after waiting ${(lock.waitedMs / 1000).toFixed(1)}s for the previous server to exit`);
}
// BUG-245 r3 (F3): persist transcript fold states under the (now locked) data dir,
// so a cold open of a previously-counted session resumes instead of re-scanning.
tx.enableCountPersistence(path.join(dataDir(), 'transcript-index'));
/*
 * ARCH-022 — container lifecycle RECOVERY, right after the data-dir claim and before anything can admit a
 * session (the outbox below can start one): persisted leases and every session exec still running in a
 * container become draining leases, so a crashed or restarted server's work is protected. Every
 * lifecycle operation waits for this to finish; none can run before it.
 */
void lifecycle.recover().then(() => {
  // ARCH-022 / BUG-219: who this instance IS, as declared in its data dir (never inferred from a path or env).
  const b = boundInstance();
  if (b) {
    console.log(`[orchard] instance ${b.identity.id} (declared in ${b.dir}/orchard-instance.json)${b.identity.legacyKey ? `, also owning its pre-identity objects (key ${b.identity.legacyKey})` : ''}; ` +
      (b.liveDeclared ? 'LIVE instance (declared by the user): adopts pre-label objects'
        : 'NOT declared live: adopts no unlabelled or pre-identity object (refuses and reports them). If this is your live Orchard: node scripts/orchard-live-instance.mjs declare, then restart'));
  }
}).catch((err) => console.error(`[orchard] container lifecycle recovery FAILED — no container operation will run: ${(err as Error).message}`));
/*
 * FEAT-157 — the one-time base-pin migration: every container project without a pin is pinned to exactly the base
 * its container runs (`legacy:<tag>` for a pre-release base); nothing is rebuilt or recreated. One lifecycle
 * operation per project (ARCH-022), queued behind recovery.
 */
void (async () => {
  try {
    const mig = await cm.migrateAllBasePins((l) => console.log(l.trimEnd()));
    console.log(`[orchard] base-pin migration done: migrated ${mig.migrated.length}, pending ${mig.pending.length}${mig.pending.length ? ` (${mig.pending.join(', ')}: decided at their next launch)` : ''}`);
  } catch (err) { console.warn(`[orchard] base-pin migration skipped: ${(err as Error).message}`); }
})();
// BUG-217 round 5: load every session's outbox and start delivering — a row
// queued before this boot goes by itself, whether or not any tab ever opens.
startOutbox(outboxWiring);
grantRebuild.start(); // FEAT-175 — BUG-297 round 6: no boot identity settle needed (fs identity is fresh per read)
// FEAT-200 — read container-access request files and deliver decided requests' resume messages. Level-based:
// each pass looks at the files and records as they are; a missed pass is just the next one.
{
  try { const kept = access.recoverAccessStoreAtBoot(); if (kept) console.warn(`[orchard] FEAT-200: the access-request store was unreadable at boot; preserved (${kept}) and started fresh.`); } catch { /* a raise refuses until it can read */ }
  const t = setInterval(() => { void accessChannel.pollInboxes(accessChannelDeps); kickAccess(); }, Number(process.env.ORCHARD_ACCESS_POLL_MS) || 2000);
  t.unref?.();
}
/*
 * BUG-217 round 9: the data dir this server locked is no longer the one at its path (moved away, a copy put
 * back). The outbox has already stopped and marked its in-flight rows "not confirmed" in the dir it holds
 * (it registered first); this server must not carry on as a writer of a path it does not own, so it exits.
 * Exit 75 (EX_TEMPFAIL): systemd's Restart=on-failure starts a fresh server, which locks whatever directory
 * the path names now — or refuses, if another server already holds that one.
 */
lanes.onWriterLost((why) => {
  console.error(`[orchard] EXITING — ${why}. Nothing more is sent from this process. Start Orchard again to serve the directory now at ${dataDir()}; the moved directory's unsent messages are kept there, marked "not confirmed".`);
  process.exit(75);
});
const seedResult = tpl.seedTemplates();

server.listen(PORT, HOST, () => {
  console.log(`[orchard] http://${HOST}:${PORT}`);
  console.log(`[orchard] data dir: ${dataDir()} (${dataDirMode() === 'isolated' ? 'ISOLATED — explicit CLAUDE_STATION_DATA' : 'SHARED default — this is the real data dir, session hosts here may be the user\'s'})`);
  console.log(`[orchard] templates seeded: ${JSON.stringify(seedResult)}`);
  console.log(`[orchard] projects registered: ${reg.listProjects().length}`);
  // BUG-247 round 4: if the boot runtime proof was cut short (a timeout under a
  // frozen/throttled cold boot), re-run it once now that we are serving, so new
  // host sessions are admitted before anyone clicks. No-op when it already passed.
  rt.scheduleRuntimeRecheck();
  /*
   * FEAT-015 re-adopt. A prior server may have been restarted while driving
   * `direct` sessions whose CLI was launched to survive (its own systemd scope +
   * broker). Those brokers are still running with the in-flight turn draining;
   * re-adopt them so the turn completes and they are reaped cleanly rather than
   * left idling. The thread then continues by normal resume-from-disk. A boot
   * with no survivors is a no-op.
   */
  try {
    /*
     * BUG-187 I1 — a survivor holding live work (lanes, a turn, pending
     * requests) is ADOPTED: a responder is re-attached to its running CLI
     * (attach facade → the SDK's initialize becomes the CLI's repeated
     * initialize). Idle survivors are reaped as before. Each broker's
     * disposition is logged by the session once its adoption settles.
     */
    const adopted = adoptSurvivingHosts((m) => console.log(m), (st, why) => {
      const project = projectForSurvivor(st);
      if (!project) {
        /*
         * Nothing to adopt it INTO: fall back to the pre-BUG-187 disposition —
         * the graceful reap, whose drain HOLDS while its lanes are live (no EOF,
         * BUG-044) and keeps FEAT-065 delivery possible (it gates on
         * `draining`). A protocol-2 broker's request floor then bounds any lane
         * that cannot get an answer.
         */
        console.warn(
          `[orchard] BUG-187: cannot adopt broker pid ${st.hostPid} (${why}) — no registered project matches it ` +
          `(record projectId ${st.projectId ?? 'absent'}). Falling back to the graceful reap (its drain holds while its lanes live).`,
        );
        reapHost(st.status);
        return;
      }
      const facade = attachSurvivable(st);
      adoptSession(st, facade, project);
    });
    if (adopted) console.log(`[orchard] re-adopted ${adopted} surviving session host(s) from a prior run`);
  } catch (err) {
    console.warn(`[orchard] survivor re-adopt scan failed: ${(err as Error).message}`);
  }
  /*
   * BUG-033 — the zombie reaper. `busy` used to be a claim nothing ever
   * re-checked: a CLI killed mid-turn leaves the stream half-dead with no
   * terminal frame, so the bridge sat `busy: true` for the server's whole
   * lifetime, the UI rendered "Running ◐" over nothing, and every message the
   * user typed was accepted-and-queued into a queue that could never drain.
   * The sweep re-checks the claim against ground truth (the CLI's pid) and
   * drops any bridge that cannot still be running, announcing it.
   */
  startZombieReaper();
  console.log(`[orchard] zombie reaper armed (${livenessWindowsSummary()})`);
  /*
   * ARCH-017 step 1 — a `running` lane record is a CLAIM, not a fact. The
   * settle write lives in this process; a server restart mid-lane would leave
   * the record `running` forever (and, from step 2 on, silently freeze every
   * already-settled sibling in its group). Re-check each claim against ground
   * truth — the child's pid AND a lane-id token in its argv — and resolve it
   * honestly. Records owned by another LIVE server are left alone. Never fatal:
   * the ledger is write-only in this step and nothing reads it yet.
   */
  void (async () => {
    try {
      /*
       * The ledger has ONE writer, arbitrated by the kernel (see `claimWriter`).
       * Taking it is an awaited startup act: a second Orchard server against the
       * same data dir is refused here and writes nothing, rather than quietly
       * interleaving writes and losing records.
       */
      // Already held since boot (the data-dir lock above); this re-confirms it, and cannot fail while this process lives.
      const claim = await lanes.claimWriter();
      if (!claim.ok) {
        console.warn(`[orchard] lane ledger: another process holds the writer claim for ${dataDir()} (${claim.reason}) — this server will not write or reconcile lane records`);
        return;
      }
      const laneRecon = lanes.reconcileBoot();
      if (laneRecon.checked || laneRecon.groupsClosedByDeadline) {
        // STEP 2 added two outcomes to this pass; a boot that adopts a live
        // fan-out or closes a forgotten group must SAY so, or the two most
        // consequential things reconciliation now does are invisible.
        console.log(`[orchard] lane ledger reconciled: ${laneRecon.checked} non-terminal record(s) — ${laneRecon.adopted} adopted, ${laneRecon.cut} cut, ${laneRecon.leftRunning} left to a live owner; ${laneRecon.groupsClosedByDeadline} group(s) closed by a passed deadline`);
        for (const d of laneRecon.details) console.log(`[orchard]   ${d}`);
      }
      // FEAT-191 Phase 5 — eagerly re-establish branch-mode session bindings from the durable store
      // at boot (next to the lane-ledger reconcile), so a restart-orphaned branch-mode lane has its
      // ORCHARD_AGENT/ORCHARD_TICKET markers back WITHOUT waiting for its first git tool call to
      // lazily resolve one. Each entry is validated against gitbin ground truth; a stale/forged
      // entry is dropped, not restored. Best-effort: never blocks boot.
      try {
        const lb = loadPersistedBindings();
        if (lb.restored.length || lb.dropped.length) {
          console.log(`[orchard] FEAT-191 branch bindings re-established at boot: ${lb.restored.length} restored${lb.restored.length ? ` (${lb.restored.slice(0, 6).join(', ')}${lb.restored.length > 6 ? '…' : ''})` : ''}, ${lb.dropped.length} dropped as stale`);
        }
      } catch (err) {
        console.warn(`[orchard] FEAT-191 branch-binding reload skipped (server unaffected): ${(err as Error).message}`);
      }
    } catch (err) {
      console.warn(`[orchard] lane ledger reconciliation failed (server unaffected): ${(err as Error).message}`);
    }
  })();
  /*
   * FEAT-191 IV r1 finding 8 — Plan §2 step 6: an interrupted land (a journal entry with no `done`) is
   * reconciled "on server start, and before any land". The land CLI does the before-land half; this is
   * the SERVER-START half. Deferred off the boot path (setImmediate) and best-effort: it never blocks
   * startup and never throws into it. Only branch-mode projects; the journal is the global
   * ticket-branch journal (ticketBranchStateDir), the same file the land CLI reconciles.
   */
  setImmediate(() => { void reconcileBranchLandsAtBoot(); });
  /*
   * FEAT-108 round 2 — durable trail of PERMITTED agent git writes. The store's
   * ledger is memory-only (cleared on restart, fail-closed); this appends each
   * record to a host-side log under the data dir so the user can see, after the
   * fact, exactly which grants let which git writes through. dataDir() is host-
   * only, never the project repo, so nothing is written into a public-bound tree.
   */
  try {
    const auditFile = path.join(dataDir(), 'git-write-audit.jsonl');
    setGitWriteAuditSink((rec) => {
      try { fs.appendFileSync(auditFile, JSON.stringify(rec) + '\n'); } catch { /* audit must never break a decision */ }
    });
    console.log(`[orchard] git-write audit log: ${auditFile} (FEAT-108)`);
  } catch (err) {
    console.warn(`[orchard] could not arm git-write audit log: ${(err as Error).message}`);
  }
  /*
   * FEAT-190 — durable cross-repo first-contact REACH log. The in-memory reach map freezes
   * each (source project, target repo) remote set at first contact (the push safeguard); this
   * replays it on boot and appends new entries, so a restart cannot lose a reach the user is
   * about to opt a repo out of (reviewer SHOULD-4). Host-only, like the audit log.
   */
  try {
    const reachFile = path.join(dataDir(), 'git-cross-repo-reach.jsonl');
    try {
      if (fs.existsSync(reachFile)) {
        for (const line of fs.readFileSync(reachFile, 'utf8').split('\n')) {
          const s = line.trim(); if (!s) continue;
          try { loadCrossRepoReach(JSON.parse(s)); } catch { /* skip a torn line */ }
        }
      }
    } catch { /* a missing/unreadable reach log is not fatal */ }
    setCrossRepoReachSink((e) => {
      try { fs.appendFileSync(reachFile, JSON.stringify(e) + '\n'); } catch { /* durability must never break a decision */ }
    });
    console.log(`[orchard] git cross-repo reach log: ${reachFile} (FEAT-190)`);
  } catch (err) {
    console.warn(`[orchard] could not arm git cross-repo reach log: ${(err as Error).message}`);
  }
  /*
   * FEAT-019 (2026-08-05, user decision): automatic Working-Agreement consolidation.
   * Every project captures into the same canonical methodology repo, so drift
   * accumulates from anywhere; a boot-time safe-class pass (`wa-consolidate --apply`:
   * relocate project-specific leaks / merge near-dups / mechanical cleanup — each
   * pass one revertable git commit + CHANGELOG entry) catches it. NON-BLOCKING and
   * FAILURE-TOLERANT by contract: a broken/missing methodology repo must NEVER
   * affect server startup — log honestly and keep serving. Contradictions are never
   * auto-applied; the pass lists them as needs-human. Opt out (e.g. test fleets
   * booting many servers) with CLAUDE_STATION_NO_WA_CONSOLIDATE=1.
   */
  if (!process.env.CLAUDE_STATION_NO_WA_CONSOLIDATE) {
    try {
      /*
       * BUG-040 — the pass acts on the SERVER'S configured world, never on a
       * module-relative path. Bare `--apply` used to let wa-consolidate default
       * its conventions/board dir to the repo the SCRIPT lives in, so ANY boot
       * (scratch verify servers included) mutated the real repo's
       * docs/bugs/.arch/findings.json and could append to its CONVENTIONS.md.
       * Now: the project-side half targets the methodology-home project ONLY if
       * THIS server's registry contains it (same hostPath === projectRoot()
       * rule the board route uses); a server whose world does not include this
       * repo runs with --no-arch and points conventions inside its own dataDir,
       * so it cannot touch a repo it was never configured with. The WA half is
       * already env-scoped (METHODOLOGY_DIR).
       */
      const home = reg
        .listProjects()
        .map((p) => path.resolve(p.hostPath))
        .find((h) => h === projectRoot());
      const passArgs = [path.join(projectRoot(), 'scripts', 'wa-consolidate.mjs'), '--apply'];
      if (home) passArgs.push('--conventions-dir', home);
      else passArgs.push('--no-arch', '--conventions-dir', path.join(dataDir(), 'consolidation'));
      const child = spawn(process.execPath, passArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => (out += String(d)));
      child.stderr.on('data', (d) => (out += String(d)));
      child.on('error', (err) => {
        console.warn(`[orchard] WA consolidation pass could not start (server unaffected): ${err.message}`);
      });
      child.on('close', (code) => {
        const tail = out.trim().split('\n').slice(-4).join(' | ');
        if (code === 0) console.log(`[orchard] WA consolidation pass ok: ${tail || '(no output)'}`);
        else console.warn(`[orchard] WA consolidation pass failed (exit ${code}) — server unaffected: ${tail}`);
      });
      child.unref();
    } catch (err) {
      console.warn(`[orchard] WA consolidation pass skipped (server unaffected): ${(err as Error).message}`);
    }
  }
});

/*
 * Periodic orphan sweep for stealth browsers.
 *
 * `sbmcp reap` only touches projects whose socket is DEAD, so it can never kill
 * a live browser — it cleans up after a daemon that was SIGKILLed and left
 * Chrome behind. Deliberately NOT a stop-everything timer: shutting a browser
 * down on idle is the adapter's own job (SBMCP_IDLE_MS) and reimplementing it
 * here would fight it.
 */
const BROWSER_REAP_MS = 5 * 60 * 1000;
const browserReaper = setInterval(() => {
  if (!browser.available().ok) return;
  try {
    const r = browser.reap();
    if (r.output && !/no orphans found/.test(r.output)) console.log(`[orchard] browser reap: ${r.output}`);
  } catch (err) {
    console.warn(`[orchard] browser reap failed: ${(err as Error).message}`);
  }
}, BROWSER_REAP_MS);
browserReaper.unref();

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  /*
   * BUG-290 — ARM THE FORCED EXIT FIRST, before any await below. The previous
   * order placed `setTimeout(process.exit, …)` AFTER `await closeAllSessions(…)`,
   * so if that await never resolved (a survivable-session handoff or a container
   * exec that hangs when the cwd/data dir has vanished) the backstop was never
   * even scheduled and SIGTERM hung indefinitely — the "ignored SIGTERM, force-
   * killed after 10s" half of this incident. Armed here, a wedged drain can delay
   * a clean close but can no longer stop the process from exiting within FORCE_MS.
   */
  const FORCE_MS = Number(process.env.CLAUDE_STATION_SHUTDOWN_FORCE_MS) || 2000;
  const forceTimer = setTimeout(() => {
    console.error(`[orchard] ${signal} — forced exit after ${FORCE_MS}ms (a session close or drain did not finish in time)`);
    process.exit(0);
  }, FORCE_MS);
  forceTimer.unref();
  stopOutbox(); // BUG-217 round 5: hand nothing more over while going down — queued rows wait on disk for the next boot
  clearInterval(browserReaper);
  console.log(`[orchard] ${signal} — closing sessions`);
  /*
   * HAND OFF, don't kill (FEAT-015). Survivable "direct" sessions keep their
   * broker + CLI running in their own scope across this restart, so an in-flight
   * turn (and its in-process sub-agents) is not reaped with the server; the next
   * server re-adopts them. Container / non-survivable sessions still close
   * normally so no exec is stranded. NB: under KillMode=control-group the
   * survivors are spared only because they live in a SEPARATE cgroup — this
   * handoff just makes the server not close them itself.
   */
  await closeAllSessions(signal, { handoff: true });
  /*
   * Browsers are deliberately LEFT RUNNING on shutdown. They are per-project
   * host daemons with their own idle timeout, independent of this server's
   * lifetime — killing a logged-in browser because the dashboard restarted
   * would lose the user's sessions. `reap` sweeps genuinely broken ones.
   */
  try {
    if (browser.available().ok) {
      const live = reg
        .listProjects()
        .filter((p) => reg.browserSettingsOf(p).enabled)
        .map((p) => {
          try {
            return browser.status(p);
          } catch {
            return null;
          }
        })
        .filter((s): s is browser.BrowserStatus => !!s && s.running);
      if (live.length) {
        console.log(
          `[orchard] leaving ${live.length} stealth browser(s) running (idle timeout owns them): ` +
            live.map((s) => `${s.project}@${s.socket}`).join(', '),
        );
      }
    }
  } catch {
    /* best effort — never block shutdown on this */
  }
  if (wsKeepalive) clearInterval(wsKeepalive); // BUG-278 — stop the keepalive before closing
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

export { server, getSession };
