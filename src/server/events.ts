/**
 * The typed event union the UI switches on.
 *
 * This is the ONLY contract between the agent bridge and the frontend. Raw SDK
 * message shapes must not leak past `agent-bridge.ts`.
 */

import type { ProjectSettings, Provider } from './registry.ts';
import type { ProviderError, RuntimeCapabilities } from './runtime/runtime.ts';
import type { RunningSnapshot } from './running-set.ts';
import type { AttachmentRef } from './attachments.ts';

export type Isolation = 'direct' | 'container' | 'sandbox';

/** The settings fields a single session may override. Mirrors validate.ts. */
export type SessionOverridable =
  | 'provider'
  | 'model'
  | 'effort'
  // FEAT-145 step 5 — which Claude subscription this session bills to. Accepted
  // as an override for `direct` projects only; validate.ts refuses it for a
  // container project (the credential is a bind there, not an env var).
  | 'claudeAccount'
  | 'permissionMode'
  | 'maxBudgetUsd'
  | 'allowedTools'
  | 'disallowedTools';

/**
 * What a live session is ACTUALLY running with, after per-session overrides.
 * Reported so the UI can show what applied instead of what was requested.
 */
export interface EffectiveConfig {
  projectId: string;
  isolation: Isolation;
  /** FEAT-037 P3 — the RESOLVED engine this session runs on (never absent). */
  provider: Provider;
  /**
   * FEAT-037 P3 — the runtime's honest capability descriptor. The UI grays
   * out features the engine lacks (plan mode, cost budget, subagent panel)
   * from THESE flags, never from a hardcoded provider check.
   */
  capabilities: RuntimeCapabilities;
  /** Resolved value of every overridable field. */
  effective: Pick<ProjectSettings, SessionOverridable>;
  /** The project's stored value, for side-by-side display. */
  projectDefault: Pick<ProjectSettings, SessionOverridable>;
  /** Fields where an override actually changed the value. */
  overridden: SessionOverridable[];
  /**
   * Overrides accepted by validation but not honourable in this isolation mode.
   * Empty in practice today — see the note in agent-bridge.ts.
   */
  ignoredOverrides: { field: string; value: unknown; reason: string }[];
  /**
   * Where `effective.permissionMode` came from:
   *  - 'session-override'  — a per-session override set it
   *  - 'container-default' — isolation is `container` and nothing set it, so it
   *                          defaulted to bypassPermissions (the UI should label
   *                          it e.g. "skip approvals — container default")
   *  - 'project'           — the project's stored setting (or the plain default)
   *  - 'live-change'       — a `set-permission-mode` command changed it AFTER
   *                          the session started, and the CLI accepted it
   *  - 'session-record'    — BUG-313: the server-owned per-session settings record
   *                          seeded it on a resume-relaunch (the value the user last
   *                          chose, surviving across detach/reattach and devices)
   */
  permissionModeSource: 'session-override' | 'container-default' | 'project' | 'live-change' | 'session-record';
  /**
   * A live permission-mode change the engine ACCEPTED but that is not in force
   * yet: made mid-turn on an engine with no mid-turn switch (Codex), it governs
   * from the NEXT turn. Present only during that window; `effective.permissionMode`
   * still reflects the mode the RUNNING turn actually uses (which keeps prompting).
   * The UI paints the toggle as armed-for-next-turn rather than claiming skip is
   * already in force. Absent (undefined) whenever nothing is pending.
   */
  permissionModePendingNextTurn?: string;
  instructionMode: 'none' | 'append' | 'replace';
  appliedTemplates: string[];
}

/** A subagent currently running inside a turn — powers the live agent strip. */
export interface LiveAgent {
  /** task_id from the SDK (stable for the agent's lifetime). */
  agentId: string;
  /** tool_use_id of the Task call, i.e. the `parent_tool_use_id` its inner messages carry. */
  toolUseId: string | null;
  agentType: string;
  description: string;
  /**
   * BUG-030: what this row IS. 'agent' = a real subagent (Task tool /
   * task_type "local_agent"). 'tool' = a single tool call the CLI surfaces as
   * its own task (e.g. task_type "local_bash" — a subagent's or background
   * Bash call). The client keeps 'tool' rows out of the "N agents ran"
   * transcript stack and settles them silently. Optional so events from an
   * older server (no field) default to 'agent'.
   */
  kind?: 'agent' | 'tool';
  /*
   * ARCH-003 — there is deliberately NO `owner` field here. A lane's owner used to
   * be stamped on at `task_started` and trusted at the turn-end sweep; a derived
   * value written at one moment and read at another is exactly what carried a stale
   * owner onto an unrelated task (and what made a lane announced before its
   * parentage frame decide wrongly). The sweep resolves ownership from the OPEN TOOL
   * CALLS at the instant it needs it — see `open-tool-calls.ts`.
   */
  status: 'running' | 'completed' | 'failed' | 'killed';
  lastTool: string | null;
  totalTokens: number;
  toolUses: number;
  elapsedMs: number;
  startedAt: number;
  /**
   * BUG-046 — SERVER clock of the last frame the engine emitted ABOUT this row
   * (task_started/task_progress/task_updated). The stall detector's evidence
   * clock: flat past the window with no live process signal → the row is marked
   * ⚠ stalled (advisory; never removed, never recorded as a death). Optional so
   * events from an older server (no field) simply carry no stall evidence.
   */
  lastProgressAt?: number;
  /*
   * FEAT-126 — the DECLARED attribution of this lane, read once from its charter's
   * `Dispatch:` line (the tool_use that dispatched it) and stamped at task_started.
   * This is NOT a derived value the ARCH-003 note forbids: it is a fact the
   * charter states, keyed 1:1 to the dispatching tool_use_id, stable for the
   * lane's life. It lets the "Your requests" surface attribute a LIVE lane to the
   * specific request/ticket it is working, instead of gating the whole session's
   * liveness onto the board's owner column. Absent ⇒ the lane declared nothing
   * (undeclared, a gap not a guess) or an older server — the surface degrades to
   * the owner-column read.
   */
  ticket?: string[];
  request?: string | null;
}

/**
 * One option of an `AskUserQuestion` question, as the SDK's tool schema defines
 * it (`AskUserQuestionInput`). Carried through structurally — never flattened to
 * a display string — so the UI renders the real choice, not a paraphrase.
 */
export interface QuestionOption {
  label: string;
  description: string;
  /** Optional HTML fragment the model attached to preview this option. */
  preview?: string;
}

export interface QuestionSpec {
  question: string;
  /** Short chip label (<= 12 chars by the tool's own schema). */
  header: string;
  multiSelect: boolean;
  options: QuestionOption[];
}

/**
 * One question's answer, as the UI collects it.
 *
 * `question` is the MATCH KEY: the CLI keys its answers record by the exact
 * question text, so an answer whose `question` does not appear in the pending
 * request is refused rather than guessed at.
 */
export interface QuestionAnswer {
  question: string;
  header?: string;
  /** Chosen option labels. More than one only makes sense when multiSelect. */
  selected: string[];
  /** Free text the user typed instead of / alongside an option ("Other"). */
  other?: string | null;
}

/**
 * FEAT-197 — which client/device a message came from: `id` is a hash the
 * SERVER derived from the sending connection's own secret browser key, `label`
 * the device class of that connection's own User-Agent (sender-tags.ts
 * senderOf — the only producer). Never read from a client field. Display
 * metadata only — it is NEVER part of the prompt the model sees.
 */
export interface SenderTag { id: string; label: string }

export type StationEvent =
  /** Session is live. Carries the real SDK session_id, which is what resume/fork need. */
  // BUG-196 — lockedProvider: the engine THIS session dispatches on, declared by
  // the bridge (this.effective.provider — the same fact the transcript is pinned to
  // and resumeProviderOf returns on reopen). The client records it so a session made
  // real by its first turn locks its provider surfaces, without a transcript refetch.
  // BUG-255 — account: the Claude account this launch ACTUALLY runs under (the
  // server-owned launch fact, FEAT-160 binding applied). `null` = the implicit
  // default account; a string = a minted account id; absent = not declared
  // (a non-Claude engine, or an older server). The indicator renders from this.
  | { t: 'session-init'; sessionId: string; cwd: string; model: string; tools: string[]; permissionMode?: string; slashCommands?: string[]; lockedProvider?: string; encodedDir?: string; account?: string | null }
  /**
   * Emitted once, before the first SDK message: what this session is really
   * running with. `overridden` is the authoritative answer to "did my session
   * override apply?" — the drawer's `overridden` tags can be reconciled against it.
   */
  | ({ t: 'effective-config' } & EffectiveConfig)
  /** Complete assistant text block. `agentId` null = main thread. */
  | { t: 'text'; text: string; agentId: string | null; agentType?: string }
  /** Streaming delta. ALWAYS main-thread: stream_event.parent_tool_use_id is always null. */
  | { t: 'text-delta'; text: string }
  /** Thinking has no readable text — only an estimated token count. */
  | { t: 'thinking-tokens'; tokens: number; agentId: string | null }
  | { t: 'tool-call'; toolUseId: string; name: string; input: unknown; agentId: string | null; agentType?: string }
  | { t: 'tool-result'; toolUseId: string; isError: boolean; preview: string; agentId: string | null }
  | { t: 'tool-progress'; toolUseId: string; name: string; elapsedSeconds: number; agentId: string | null }
  | { t: 'agent-started'; agent: LiveAgent }
  | { t: 'agent-progress'; agent: LiveAgent }
  | { t: 'agent-completed'; agent: LiveAgent }
  /**
   * ARCH-001 phase 2 / BUG-034 — THE SERVER'S ANSWER to "what is running right
   * now", pushed whenever that answer CHANGES and available on demand from
   * `GET /api/sessions/:id/running`.
   *
   * This is a SNAPSHOT, not a delta: it names everything running, so a client
   * that receives one can render the whole strip from it and must not union it
   * with anything it accumulated. An empty `running` is a real answer — it is
   * what corrects (and empties) a tab holding rows the server does not believe
   * in, with no page reload. The `agent-*` events above still flow and still
   * drive threads / "ran" rows; they no longer decide what is ALIVE.
   */
  | { t: 'running-snapshot'; snapshot: RunningSnapshot }
  | { t: 'status'; status: string }
  | { t: 'compact-boundary'; trigger?: string }
  /** canUseTool surfaced for the UI to answer. Reply with {type:'approval-response'}. */
  | { t: 'approval-request'; requestId: string; toolName: string; input: unknown; title?: string; description?: string; agentId: string | null }
  /**
   * Claude called `AskUserQuestion` and is BLOCKED until an answer arrives.
   *
   * Mechanism (established by reading the SDK/CLI and by running it — see the
   * long note on `#onCanUseTool` in agent-bridge.ts): `AskUserQuestion` is an
   * ordinary tool whose permission request carries the question, and the answer
   * travels back as the permission result's `updatedInput.answers`. So this is
   * the SAME control-protocol request as `approval-request` — the bridge splits
   * it out because allowing it without answers is not "approved", it is
   * "the user did not answer the questions", which is what the model then sees.
   *
   * `requestId` is the answer key (reply `{type:'question-response'}`);
   * `toolUseId` is the same id the `tool-call` event carried, so a card already
   * drawn from the tool call can be upgraded in place rather than duplicated.
   * `input` is the raw tool input, kept alongside the typed `questions` so a
   * future field is not silently dropped by this bridge.
   */
  | {
      t: 'question-request';
      requestId: string;
      toolUseId: string;
      questions: QuestionSpec[];
      input: unknown;
      agentId: string | null;
    }
  /**
   * Claude called `ExitPlanMode` and is BLOCKED until approve/reject.
   * Same channel as `question-request` — see that comment. Approving also flips
   * the session out of plan mode, which arrives separately as `permission-mode`.
   */
  | {
      t: 'plan-request';
      requestId: string;
      toolUseId: string;
      plan: string;
      input: unknown;
      agentId: string | null;
    }
  /**
   * The session's permission mode CHANGED, confirmed by the CLI.
   *
   * `source: 'client'` — a `set-permission-mode` command was accepted.
   * `source: 'agent'`  — the CLI changed it on its own; in practice this is a
   *                      plan approval dropping `plan` back to `default`.
   * Never emitted for a change that was requested and refused.
   */
  | { t: 'permission-mode'; mode: string; source: 'client' | 'agent' }
  | { t: 'permission-denied'; toolName: string; reason?: string }
  /**
   * FEAT-065 — a `start` whose prompt was DELIVERED into a drain-held
   * restart survivor (acked with `deliveredVia:'survivor'`) later reports the
   * injected turn's end here. The client's socket stayed open only as the
   * approval relay for that turn; on `turn-done` it closes the relay
   * deliberately (a routine close, not a drop) and the drain-wait retry loop
   * resumes for anything still queued. The turn's output itself arrives by
   * transcript file-follow (`session-appended`), never on this socket.
   */
  | { t: 'survivor-delivery'; phase: 'turn-done'; sessionId: string; note?: string }
  /**
   * BUG-217 round 5 — the server's outbox handed this session a turn made of
   * queued rows (`ids`). A driving tab paints `text` as the user's bubble and
   * goes busy; the rows leave every tab's dock as it next reads the outbox.
   */
  | { t: 'outbox-turn'; sessionId: string; text: string; ids: string[]; uuid?: string; attachments?: AttachmentRef[]; from?: SenderTag }
  /**
   * FEAT-197 — a client of this session sent a message directly (an idle
   * `send`, or a prompt-bearing reattach) and the session accepted it.
   * Broadcast to EVERY attached client (and ringed, so a reconnecting client
   * replays it): a client that already shows a bubble with this `uuid` (the
   * sender's optimistic one) does nothing; every other paints it and goes busy.
   * `queued` = the session held it behind a running turn (BUG-159).
   */
  | { t: 'user-turn'; sessionId: string | null; text: string; uuid?: string; attachments?: AttachmentRef[]; queued?: boolean; from?: SenderTag; turnStartedAt: number | null }
  /**
   * FEAT-197 — a control request (approval / question / plan) was SETTLED —
   * answered by one client (first answer wins), refused by the deadline, or
   * aborted. Every attached client closes its copy of the card.
   */
  /**
   * FEAT-197 — the end of a reconnect replay (to the reconnecting client only):
   * every missed frame has been sent; `busy`/`turnStartedAt` are the CURRENT
   * truth. Snapshots follow it, so current state is what the client ends on.
   */
  | { t: 'replay-complete'; count: number; busy: boolean; turnStartedAt: number | null; streamSeq: number }
  /**
   * `by` = the server-minted connId of the socket whose answer won (absent for
   * the deadline / an abort / any other settle). A client compares it with the
   * connIds its own `hello` replies gave it — never with anything it chose.
   */
  | { t: 'control-resolved'; requestId: string; kind: 'approval' | 'question' | 'plan'; outcome: 'allowed' | 'denied'; by?: string }
  /**
   * FEAT-197 round 2 — reply to a client `hello`, to that socket only: its
   * server-minted `connId`, its sender identity, and `key` ONLY when the server
   * minted a new browser key (the browser stores it; it is never broadcast).
   */
  | { t: 'hello'; connId: string; sender: SenderTag; key?: string }
  | {
      t: 'turn-end';
      subtype: string;
      /**
       * True when WE called interrupt(). The SDK reports an interrupt as
       * `error_during_execution`, indistinguishable from a real failure, so the
       * bridge tracks the interrupt itself rather than inferring it.
       */
      interrupted: boolean;
      isError: boolean;
      durationMs?: number;
      costUsd?: number;
      numTurns?: number;
      resultText?: string;
      /**
       * BUG-031: the engine's stated reason the turn terminated, when it gave
       * one (Claude: result.terminal_reason — an API-error turn reports
       * subtype 'success' with terminal_reason 'api_error', so a client that
       * labels error turns by `subtype` alone would literally print "success").
       */
      terminalReason?: string;
    }
  | { t: 'rate-limit'; status: string; rateLimitType?: string; utilization?: number; resetsAt?: number }
  /**
   * BUG-031 — a provider/API failure, normalized by the RUNTIME into the
   * provider-agnostic taxonomy (see runtime.ts `ProviderError`): kind ∈
   * overloaded | rate-limited | quota-window | auth-expired | network |
   * model-unavailable | internal, with the provider's own detail text
   * verbatim. `retrying` present = the engine is retrying it itself and the
   * turn is STILL ALIVE (busy stays true); absent = terminal for the turn —
   * a `turn-end` (or fatal error) follows, so the composer always resolves.
   * The UI must render this attributed (provider + kind + detail), never as
   * generic noise, with a retry affordance when `retryable`.
   */
  | ({ t: 'provider-error' } & ProviderError)
  /**
   * FEAT-042 — the wire model id that ACTUALLY produced a main-thread assistant
   * message (`message.model` on the SDK assistant frame), emitted only when it
   * differs from the last one observed. This is the per-turn ground truth the
   * always-visible model chip tracks: the provider can swap the model without
   * any user action, and the first assistant message the new model produces is
   * the earliest per-turn evidence. Subagent messages are deliberately excluded
   * — subagents legitimately run different models than the main thread.
   * Detection boundary: a switch is only visible here once the new model
   * SPEAKS on the main thread; a turn producing no main-thread assistant
   * message cannot be caught by this signal (see `model-changed` for the one
   * dedicated push signal that exists).
   */
  | { t: 'model-observed'; model: string }
  /**
   * FEAT-042 — the CLI's DEDICATED model-switch notification: the model ended
   * the stream with stop_reason "refusal" and the CLI retried on a fallback
   * model, making the swap persistent for the session
   * (SDK `system/model_refusal_fallback`). This is exactly the "provider
   * auto-switched on a safeguard and I might miss it" case the model chip
   * exists to catch, so the UI must flag it loudly, not merely repaint.
   */
  | { t: 'model-changed'; from: string; to: string; reason: 'refusal-fallback'; category?: string | null }
  /**
   * `budgetStopped: true` marks the ONE error that means "this session can
   * never send again" without being `fatal` (the session itself is still
   * alive — read-only, not closed). `fatal` covers "the turn/session died";
   * this covers "the session refuses all future turns on purpose". A client
   * must latch a composer lock on this flag, not parse `message` text, and
   * must NOT clear that lock on the next unrelated `error` — see BUG-013.
   *
   * `retryable: true` marks an error the client can recover from by simply
   * retrying — it accompanies a PRE-TURN refusal (the turn never began), e.g.
   * the BUG-022 survivor-drain guard. The client keeps the typed message and
   * re-arms the next send rather than losing it — see BUG-029.
   */
  /*
   * `drain` (FEAT-064) rides on the retryable survivor-drain refusal: what the
   * broker's own heartbeats say is HOLDING the drain — background task count +
   * ids, when the hold began and its server-computed elapsed — so the client's
   * drain-wait chip can name the reason instead of a bare "try again".
   */
  | { t: 'error'; message: string; fatal: boolean; budgetStopped?: boolean; retryable?: boolean;
      /**
       * BUG-253 — a new session's start failed before it began, and its first message is KEPT on disk: the
       * project's dock lists it (GET /api/outbox/starts) with Send again / Discard. The tab need not keep a copy.
       */
      kept?: { box: string; id: string };
      /**
       * BUG-090 — the resume was refused ONLY because the session lives under a
       * different (pre-isolation) encoded-cwd store dir than this project now
       * resolves to (e.g. a session recorded before the container was enabled).
       * Forking recovers it: this carries the machine-readable inputs the client
       * needs to offer a one-click fork (`fork:true` + `resumeEncodedDir`) —
       * `message` stays a readable fallback for a client that ignores this field.
       * `cause` lets the UI choose plain, context-aware copy (container vs
       * cross-OS) instead of a hard-coded label.
       */
      // BUG-138 adds 'path-changed': the project's directory was renamed, so
      // this session is recorded against the path it had before.
      // `toContainer` (isolation-changed only) names the direction so the fork bar
      // copy is right both ways — true = direct→container, false = container→direct.
      needsFork?: { resumeSessionId: string; resumeEncodedDir: string; cause: 'isolation-changed' | 'cross-os' | 'path-changed'; toContainer?: boolean };
      drain?: { backgroundLive: number; backgroundTaskIds: string[];
        backgroundLifetime: 'yes' | 'unknown' | 'no' | null;
        drainHeldSince: string | null; heldForMs: number | null; brokerState: string;
        /** BUG-191: set when the refusal came from an adopt-gated session (BUG-187 B2) — which state, and why. */
        adoptState?: string; why?: string };
      /**
       * BUG-191 — which client command this refusal answers. `'send'` means a
       * `send` over an attached socket was NOT delivered; `sendId` echoes the
       * client's id for that attempt so the tab recovers exactly its rows.
       */
      of?: 'send' | 'start';
      sendId?: string;
      /**
       * BUG-191 — the delivery went out but its acceptance was never confirmed
       * (a broker that did not answer in time). The message may or may not
       * have arrived: the client judges it against the transcript and never
       * resends it automatically. Never set together with `retryable`.
       */
      uncertain?: boolean;
      /**
       * BUG-265 — an ADVISORY non-fatal error: an "insurance failed" warning
       * emitted WHILE a session is starting or running that does NOT refuse the
       * start and does NOT interrupt the turn — the session proceeds and its own
       * `ack` settles the pending start. Examples: the session-start snapshot
       * failed (no restore point), agent-memory could not be unified, an
       * instruction template is missing, or an OPTIONAL capability (OpenAI
       * dispatch, the stealth browser) is unavailable.
       *
       * The client MUST NOT treat an advisory frame as a pre-ack refusal: doing
       * so rolled the just-cleared composer text BACK on top of a message that
       * was actually sent, so every send left a duplicate in the composer
       * (BUG-265, reported against the "snapshot FAILED (copy-failed)" session).
       * `message` stays the readable text shown either way. Never set together
       * with `fatal`, `retryable`, or `uncertain`.
       */
      advisory?: boolean;
      /**
       * BUG-149 — a machine-readable name for a refusal whose `fatal` flag does
       * NOT mean "this session is dead". `message` stays the readable fallback.
       *
       * 'live-elsewhere': another socket is already driving this session. The
       * session is perfectly healthy; it is simply not available to THIS client
       * right now (see the guard in index.ts for why one driver at a time is
       * structural). A client that understands this code must keep the user's
       * typed text instead of treating the refusal as a dead end — that loss is
       * the bug this code exists to end.
       *
       * 'nothing-to-reattach' (BUG-160): a PROMPTLESS resume (reattachDriving)
       * found no surviving bridge to re-take. Not a dead end for any typed text
       * — the reattach carried none — so the client rolls the socket back quietly
       * and leaves the restored queue for the "To composer" affordance.
       *
       * 'runtime-check-pending' (BUG-190 round 3): a NEW host session was refused
       * only because the boot runtime check (or a re-hash) is still running; it
       * clears on its own, so retrying is correct. Never set for a block that
       * needs a restart.
       *
       * 'outbox-pending' (BUG-217 round 5): retryable — the session's outbox
       * holds queued messages (or is delivering them), which go first. Nothing
       * was sent; the tab hands this prompt to the outbox, behind them.
       *
       * 'client-outdated' (BUG-217 round 5): the frame came from a round-3/4
       * client (it carried `queueIds`). Nothing was sent; the tab must reload.
       *
       * 'rebuild-hold' (FEAT-175): retryable — the project's container is being
       * (or is about to be) recreated for a git-write grant change. Nothing was
       * sent or started; the tab hands the prompt to the outbox, which delivers
       * it once the container is ready.
       */
      code?: 'live-elsewhere' | 'nothing-to-reattach' | 'replay-gap' | 'runtime-check-pending' | 'outbox-pending' | 'client-outdated' | 'rebuild-hold' }
  /**
   * A `send` carried `targetAgentId`, and the Agent SDK has no channel for it.
   *
   * Verified exhaustively against @anthropic-ai/claude-agent-sdk: the `Query`
   * interface's 27 members contain no send-to-task method, the 40 control-request
   * subtypes include only `stop_task` (by task_id) and `background_tasks` (by
   * tool_use_id) as inbound task operations — neither carries a message — and
   * `SDKUserMessage` has no agent-targeting field (`subagent_type` /
   * `task_description` are outbound provenance). Messages pushed via streamInput
   * always land on the main thread's input queue.
   *
   * Distinct from `error` so the UI can switch straight to its read-only state
   * instead of parsing a message string.
   */
  | { t: 'subagent-send-unsupported'; targetAgentId: string; agentStatus: string | null; reason: string }
  /**
   * New messages appended to a session file by a process the dashboard did NOT
   * spawn (a session running in another terminal).
   *
   * PERSISTED MESSAGES, not token deltas — deltas exist only inside the process
   * driving the model and cannot be recovered from disk. `messages` is in the
   * same shape the transcript route returns, so the UI appends them with its
   * existing renderer. `sessionId` + `dir` identify the source so a client can
   * ignore appends for a session it is not currently viewing.
   *
   * `resynced:true` means the file shrank (truncated/rotated) and the cursor
   * restarted: refetch rather than append, or the transcript will be spliced.
   */
  | { t: 'session-appended'; sessionId: string; dir: string; messages: unknown[]; bytesRead: number; fileBytes: number; resynced: boolean }
  /** Answer to `follow` / `unfollow`. `live` reflects mtime recency at that instant. */
  | { t: 'follow-status'; sessionId: string; dir: string; following: boolean; live: boolean; reason?: string }
  /*
   * FEAT-145 step 3 — the "Add account" login relay. These ride the SAME socket
   * as every other server→client event (a login is not a session, so index.ts
   * answers them ahead of the session switch and they share none of its state).
   *
   * `src/server/claude-login.ts` derives its `LoginEvent` from THESE members
   * (`ClaudeLoginEvent` below) rather than declaring a parallel union — one
   * place holds the wire shape, per ARCH-010.
   */
  /** One chunk of the CLI's output, with every pasted code already redacted out. */
  | { t: 'claude-login-output'; accountId: string; stream: 'stdout' | 'stderr'; text: string }
  /**
   * The authorize URL scraped out of that output, for the user to open. Scraped
   * generically (`/oauth/authorize?`), never by host — the real host is
   * `claude.com/cai/…`, not `claude.ai/oauth/…`.
   */
  | { t: 'claude-login-url'; accountId: string; url: string }
  /**
   * Progress the panel shows. `urlFound:false` carries the RAW output, so a CLI
   * whose wording changed reads as "no URL found, here is what it said" rather
   * than as a hang.
   */
  | { t: 'claude-login-status'; accountId: string; message: string; urlFound?: boolean; raw?: string }
  /**
   * The verdict, once. `loggedIn` comes from `claude auth status --json`, NEVER
   * from the child's exit code (logged out exits 1 while printing valid JSON).
   * `accountRemoved` says the half-made pending row was cleaned up.
   */
  | {
      t: 'claude-login-done';
      accountId: string;
      ok: boolean;
      loggedIn: boolean;
      subscriptionType: string | null;
      reason: string;
      cancelled?: boolean;
      timedOut?: boolean;
      accountRemoved?: boolean;
    }
  /** Bridge lifecycle, not an SDK message. */
  /** FEAT-175: `resumable` — Orchard closed an IDLE session to recreate its container; the same session id
   *  resumes from its transcript on the next message (the tab re-arms resume-on-next-send). */
  | { t: 'session-closed'; reason: string; resumable?: boolean }
  /** FEAT-168 — a new message auto-reopened this session's CLOSED label (Orchard's own store). */
  /**
   * BUG-187 B6 — the server's AUTHORITATIVE list of pending approval/question/
   * plan request ids for this session. `complete:false` while an adopted
   * session is still recovering (the engine may yet redeliver a prompt), so a
   * client must expire nothing on it; `complete:true` = any card whose id is
   * absent no longer exists and settles as expired.
   */
  | { t: 'approvals-snapshot'; requestIds: string[]; complete: boolean }
  /** FEAT-200 — this session raised (or had decided) a container access request: the tab re-reads its access cards. */
  | { t: 'access-request'; id: string; projectId: string; state: 'pending' | 'decided' };

/**
 * The login relay's server→client events, projected out of `StationEvent` so the
 * login module and the socket handler cannot drift apart (ARCH-010: the union
 * above is the one place this wire shape is declared).
 */
export type ClaudeLoginEvent = Extract<StationEvent, { t: `claude-login-${string}` }>;

/** Messages the UI sends up the socket. */
export type ClientCommand =
  | {
      type: 'start';
      projectId: string;
      prompt: string;
      /** BUG-278 — the client-minted identity uuid for this start's first turn (when it carries a prompt). */
      uuid?: string;
      resumeSessionId?: string;
      fork?: boolean;
      templateIds?: string[];
      /**
       * The store dir `resumeSessionId` was listed from (SessionMeta.encodedDir).
       * Required to fork a session recorded under a DIFFERENT encoded dir than
       * this project's cwd implies — i.e. every Windows-origin session on a
       * dual-boot machine. Omitting it falls back to a scan that refuses to
       * guess between store dirs whose copies differ.
       */
      resumeEncodedDir?: string;
      /**
       * Per-session settings overrides. Applied to THIS session only and never
       * written to the registry. Same validation dialect as the registry PATCH;
       * an invalid or project-scope-only field fails the start loudly.
       */
      overrides?: Partial<Pick<ProjectSettings, SessionOverridable>>;
      /** FEAT-177 — attachment references for the first turn (bytes already uploaded to the blob store). */
      attachments?: AttachmentRef[];
      /**
       * FEAT-120 — start this NEW session as a CROSS-PROVIDER CONTINUATION of an
       * existing conversation. The client sends only the SOURCE id (never the
       * transcript); the server reads it read-only, builds the handoff seed and
       * uses it as the first turn, and records a write-once continuation link on
       * the new session. The target engine is `overrides.provider`. Ignored when
       * `resumeSessionId` is set (a resume is not a cross-provider move).
       */
      continueFrom?: { sessionId: string; encodedDir?: string };
      /**
       * FEAT-197 — a RECONNECTING client's position in the session's shared
       * stream. Promptless reattach only: the server hands back exactly the
       * frames after `sinceSeq`, or refuses with `replay-gap` (no attach) when
       * it cannot, so the client falls back to the transcript.
       */
      replay?: { epoch: string; sinceSeq: number };
    }
  /**
   * FEAT-197 round 2 — the first frame a browser sends on a socket. `key` is its
   * SECRET browser key (from an earlier `hello` reply); absent or malformed, the
   * server mints one and returns it. The reply (`t:'hello'`) names this socket
   * (`connId`) and its sender identity. There is no `from` on `send`/`start` and
   * no `by` on an answer: identity is the connection's, never a client field.
   */
  | { type: 'hello'; key?: string }
  | {
      type: 'send';
      prompt: string;
      /** FEAT-177 — attachment references for this turn (bytes already uploaded to the blob store). */
      attachments?: AttachmentRef[];
      /**
       * Route this turn to a specific running subagent.
       *
       * NOT SUPPORTED, and deliberately not faked — see the note on
       * `subagent-send-unsupported` below. When present the server answers with
       * that error and sends nothing; the turn does NOT silently land on the
       * main thread, which would be worse than refusing.
       */
      targetAgentId?: string;
      /**
       * BUG-191 — the client's id for THIS attempt, echoed on the ack and on a
       * refusal, so the tab recovers exactly the rows of the attempt that was
       * refused (never a neighbour's). Optional: an older client omits it.
       */
      sendId?: string;
      /**
       * BUG-278 — the client-minted identity uuid for this send's user turn.
       * Validated (and replaced if malformed/duplicate) server-side; the resolved
       * value is echoed on the ack so the client binds its optimistic bubble to
       * the identity the transcript entry carries. Optional: an older client omits
       * it and the server mints one.
       */
      uuid?: string;
    }
  | { type: 'interrupt' }
  | { type: 'approval-response'; requestId: string; allow: boolean; message?: string }
  /**
   * Answer a `question-request`. Matched by `requestId`, never by arrival order
   * — two questions can be in flight at once, and the app already learned this
   * lesson with approvals.
   *
   * `answers` may be empty (or omit questions): that is the explicit "I am not
   * answering, carry on" path, which resolves the tool with no answers so the
   * model proceeds exactly as it does today. It is distinguishable from a real
   * answer at the ack (`answered:false`).
   */
  | { type: 'question-response'; requestId: string; answers?: QuestionAnswer[] }
  /** Approve or reject a `plan-request`. */
  | { type: 'plan-response'; requestId: string; approved: boolean; message?: string }
  /**
   * Change the permission mode of the ALREADY RUNNING session.
   *
   * Distinct from `start.overrides`, which only affects a session not yet
   * started. `requestId` is client-generated and echoed on the ack so a slow
   * confirmation cannot be mistaken for a later one.
   */
  | { type: 'set-permission-mode'; requestId?: string; mode: string }
  /**
   * Switch the model of the ALREADY RUNNING session (the SDK's live
   * `Query.setModel`). `model:null` clears back to the default. Distinct from
   * `start.overrides.model`, which only affects a session not yet started.
   * `requestId` is echoed on the ack so a slow confirmation is unambiguous.
   */
  | { type: 'set-model'; requestId?: string; model: string | null }
  /**
   * FEAT-160 — switch the CLAUDE ACCOUNT of the ALREADY RUNNING session.
   *
   * Unlike `set-model`/`set-permission-mode` (SDK control-requests the live CLI
   * honours in place), the account is a SPAWN-TIME env var (`CLAUDE_CONFIG_DIR`):
   * the CLI is spawned once inside its survival broker and cannot change it
   * without a respawn. So this does not reconfigure the CLI — it REAPS the current
   * (idle) CLI under the old account and hands the client the coordinates to
   * resume the SAME session id/transcript under the new account via the ordinary
   * `start{resumeSessionId, overrides:{claudeAccount}}` path (which carries the
   * BUG-022 double-resume guard). `account`: an account id, or `null`/`'default'`
   * for the implicit `~/.claude` account. Legal only for a `direct` project (a
   * container project binds the credential, so account stays project-scope —
   * FEAT-145); refused while a turn is in flight. `requestId` is echoed on the ack.
   *
   * FEAT-160 round 4 — `inherit: true` means the user picked "Project default /
   * inherit". The client MUST NOT resolve that itself: the full chain is project
   * setting UNDER the machine-wide default (`applyGlobalDefaults`), and the
   * machine-default layer lives only on the server. The client omitting it bound
   * `{account:null}` (~/.claude) on a session actually billing the machine
   * default, an un-correctable mis-bill. So the client sends the RAW choice and
   * the server resolves `inherit` exactly as a fresh session would; `account` is
   * ignored when `inherit` is true.
   */
  // BUG-255 — `sessionId`/`encodedDir`/`projectId` name the target session for a
  // pick made when NO live session drives this socket (a resumable session the
  // user re-opened). The server resolves the authoritative project, classifies
  // the session via its own lifecycle authorities, and either rebinds a proven-
  // stopped session durably or refuses visibly — it never trusts the client's
  // view-predicate to authorize an offline rebind. Absent for the classic
  // live-socket switch, which still targets this socket's own session.
  | { type: 'switch-account'; requestId?: string; account: string | null; inherit?: boolean; sessionId?: string; encodedDir?: string; projectId?: string }
  /**
   * Follow a session file the dashboard did not spawn. Sent when the user opens
   * a session; the server watches from the file's CURRENT end, so it never
   * re-sends what the client just fetched.
   *
   * A session the dashboard IS driving is refused (`following:false` with a
   * reason): its WebSocket bridge is already the source of truth and watching
   * the file too would double-emit every message.
   */
  | { type: 'follow'; sessionId: string; dir: string }
  | { type: 'unfollow'; sessionId?: string; dir?: string }
  /*
   * FEAT-145 step 3 — the "Add account" login commands. Not session commands:
   * index.ts handles (and acks) them ahead of the session switch, on the socket
   * that sent them. The attempt is OWNED by that socket, which is what makes
   * cleanup honest — a closed tab kills the CLI's process GROUP and removes the
   * half-made account rather than leaving both behind.
   */
  /** Begin the CLI sign-in for an existing `state:'pending'` account. */
  | { type: 'claude-login-start'; accountId: string }
  /**
   * The code the user pasted back from the browser. It goes to the child's
   * stdin and is kept ONLY as a redaction secret — never logged, never echoed
   * into an event, never persisted.
   */
  | { type: 'claude-login-code'; code: string }
  /** Abandon the attempt: kill the CLI's process group and drop the pending row. */
  | { type: 'claude-login-cancel' }
  | { type: 'close' };

/** The login relay's client→server commands, projected out of `ClientCommand`. */
export type ClaudeLoginCommand = Extract<ClientCommand, { type: `claude-login-${string}` }>;
