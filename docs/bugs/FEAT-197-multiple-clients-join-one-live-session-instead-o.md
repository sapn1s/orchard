```orchard-ticket
{
  "id": "FEAT-197",
  "type": "feature",
  "title": "Multiple clients join one live session instead of seeing another driver",
  "summary": "Opening a session on the phone (Tailscale) while it is open on the PC shows it as run by another client. User wants every client attached to the same session over one websocket channel: any client may send input, all clients receive the same live stream.",
  "impact_if_we_wait": "Phone use of a session already open on the PC is blocked.",
  "current_need": "independent clean-room verify of the round-4 redesign: the server serves each user message WITH its sender (transcript tail/page + follow batch); client sender cache and /api/sender-tags deleted",
  "severity": "medium",
  "area": "sessions/transport",
  "reported": "2026-10-26",
  "reported_by": "agent",
  "owner": "agent",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-11",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "Two clients on one session both see every streamed event live",
    "Either client can send a message; neither is told the session is run by another",
    "A client that reconnects catches up without reload"
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": "dispatch-default-cause2-fallback-from-openai",
      "run_id": "f3c9d26a-1678-41eb-a27b-597a6870b592",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T03:21:44.575Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "44c4bb2e46fc476d6295995db147ed1a47658bc3744982d07a54962180009440",
      "verify_mode": "mixed-state",
      "note": "Clean-room verify (mixed freeze; openai aborted, anthropic cause-2). Fixer 27/27 PASS P0-P10. BROKEN P7 sender-tags, TWO paths=two-break design-review: forged-by (answerAs any by; peer card never closes), forged-from (senderTagOf format-only; msg persisted as peer). Runs b5fb5b3e6a03/455ac9407c32"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "7dd53cad-f81e-421d-a794-a64ff08d30f8",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T07:06:32.244Z",
      "author": "dispatch anthropic (author openai)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "BROKEN, single break (not round-1 two-break). Spoofing vectors HELD (forged by/from, replay, cross-session, simultaneous). NEW break reproduced: first msg of new session/fork never sender-tagged; adversarial run bc7c7d95a2d7. See Activity log 2026-11-11."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "94dfa358-c6ad-4e6b-8f0b-7babce6aafe2",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T09:42:10.912Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "37bf827e966652817eccd0834a40e155a9fd85bd64c429d4692a7026c5b8c479",
      "verify_mode": "mixed-state",
      "note": "BROKEN, single live break (not r2 two-break). Reopen in SAME page (hash route, not reload) loses first-msg from-phone caption: senderAsked set uuid-only/page-life/not session-scoped (app.js:7407,7412). Anti-spoof+multi-client HELD 42/0. Fork-same-page finding code-read only. adv run 94dfa358."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "5961d3c5-6945-4538-bb8a-0b06df3d887d",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T13:36:43.015Z",
      "author": "openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "THIRD BREAK (older-pages). Root: sender-tags.ts global map MAX=5000 (L33/109/152) evicts oldest tags across ALL sessions. Fixer 46/0+ui6/6, all regression props HOLD. Two-break STOP -> independent design adjudication, no guard. Cand 77d6bd617c8d; froze 9 real r4 files (1st openai run invalid)."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "5f607b5b-9569-456c-9acc-3f4d0ddc3013",
      "verdict": "holds",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T14:14:17.211Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "6251abd5a3c1e4cc7ac5af9645eb3ad31a68a7e9e35f9c5b97252b3e5c9cea89",
      "verify_mode": "mixed-state"
    }
  ],
  "verification_class": "plan+review",
  "body_slots": {
    "Diagnosis": false,
    "Evidence": false,
    "Implementation notes": false,
    "Verification plan": false,
    "Migration and rollback": false,
    "Risks": false,
    "Activity log": true
  },
  "source": {
    "archived_path": null,
    "sha256": null,
    "original_title": null,
    "migrated_on": null,
    "migrated_by": null,
    "confirmation": "Authored directly in the record format through scripts/board-tool.mjs. There is no legacy original.",
    "dropped": []
  }
}
```

# FEAT-197 — Multiple clients join one live session instead of seeing another driver

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-26 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-10-26 — board tool
- **Note:** 2026-10-26 — explore lane (relayed by orchestrator). H1 confirmed: one WebSocket per live session; AgentSession holds a SINGLE sink #emit (agent-bridge.ts:702), attach() replaces it (2637-2640), detach() nulls it (2604-2610); no subscriber set, no event seq, no WS keepalive. 'Run by another' = BUG-149 refusal code live-elsewhere (index.ts:6329-6354), protecting the single sink (blinding the first tab, redirecting approval cards) and BUG-022 two-writers-into-stdin. Recommended design A: fan-out sink (Set of sockets) + per-session seq + bounded ring-buffer replay on reattach + WS keepalive + broadcast approval resolution; sends while busy ride the server-owned outbox (queue, decided by orchestrator: user asked that any client can send and all stay in sync). Alternatives: B live read-only follower (one sender only), C explicit input queue. Session-lifecycle area: independent clean-room verify required. BUG-278 cause (inferred, high confidence, not reproduced): during a subagent turn the driving socket idles, the tailscale proxy drops it with no keepalive, the final result is emitted once to the half-open sink and lost; the driving socket has no reconnect/replay (only the passive watch socket reconnects, app.js:11215, and does not follow bridge-driven sessions, app.js:11257-11269); reload re-reads the transcript.

### 2026-11-11 — agent
- **Plan (round 1):** PLAN (round 1, pre-review) — FEAT-197 + BUG-293 (C: folded into the fan-out). Hypothesis CHECKED against current code before planning: holds, with two corrections (below).

  Facts re-verified at HEAD d4db9a4: AgentSession has ONE sink `#emit` (agent-bridge.ts:773), set by the ctor (1331), REPLACED by attach() (2837), nulled by detach() (2804) and shutdown (3990). index.ts start handler refuses a non-detached running bridge with code live-elsewhere (index.ts ~7290) and, during a BUG-191 gated delivery, a promptless reattach (~7206). WS keepalive ALREADY EXISTS (BUG-278, index.ts ~6917) — not rebuilt. permission-mode / effective-config are emitted through #emit (agent-bridge 2648-2703), so the fan-out carries BUG-293's live case for free. Outbox deliveries already announce through the bridge (`outbox-turn`).
  Correction 1: the reattach handshake replays (replayPending, replayAgents, approvals-snapshot, running-snapshot force, budget-stop) go through #emit; with a fan-out they would hit EVERY attached client, so they must be TARGETED at the joining sink only.
  Correction 2: an idle direct `send` does not ride the outbox (socket `send` -> session.send); a peer client never learns the prompt text. A `peer-turn` broadcast (to all sinks except the sender) is required.

  INVARIANT: every event a live bridge emits reaches every currently attached socket, in one order, stamped {epoch, seq}; a bridge is `detached` iff it has zero sinks; a socket leaving never detaches/closes a bridge another socket still holds; a control request (approval/question/plan) resolves exactly once and every attached client learns the resolution.

  SERVER — src/server/agent-bridge.ts
   S1 `#sinks: Set<Sink>` replaces the single sink. `#emit(e)` = clone {...e, seq: ++#seq, epoch: #epoch} -> push to a bounded ring (4000 events) -> deliver to each sink (per-sink try/catch, one bad sink cannot starve the rest). #epoch = random id per bridge instance.
   S2 attach(sink) ADDS; new detachSink(sink): number removes one and returns how many remain; detach() (all) keeps its exact semantics (clears sinks, runtime.detach, arms the BUG-157 fuse). `detached` = sinks.size === 0.
   S3 Handshake replays take a target: replayPending(to), replayAgents(to), emitApprovalsSnapshot(to), pushRunningSnapshot(force, to). Targeted frames are NOT stamped/ringed (they are snapshots, not history).
   S4 replaySince(to, epoch, sinceSeq) -> {ok, count}: ok iff same epoch and the ring still holds sinceSeq+1 (or nothing was missed). Pure; called before attach.
   S5 `control-resolved {requestId, kind: approval|question|plan, outcome}` broadcast when answerApproval/answerQuestion/answerPlan MATCHES (first answer wins — the existing `once` + delete), and on the deadline refusal.
   S6 announceExcept(sink, e) for peer-turn.

  SERVER — src/server/index.ts
   I1 Remove the live-elsewhere refusal for a non-detached running bridge: the socket joins as a co-driver (attach adds a sink). KEEP the BUG-191 deliveryInFlight promptless refusal (transient window; BUG-191 P8 asserts it).
   I2 Outbox order: a prompt-bearing reattach is refused retryably `outbox-pending` whenever outboxBlocks(sid) — before, only when the holder was detached (a driven holder answered live-elsewhere instead).
   I3 reattach(live): attach(send) then the handshake targeted at `send`. If start carries `replay:{epoch,sinceSeq}`: decide replaySince FIRST; not ok -> {t:'error', code:'replay-gap', fatal:false} with NO attach (client falls back to the existing transcript recovery); ok -> attach, ack {replay:{ok,count}}, session-init, missed ring events in order, then targeted replays. All synchronous in one tick, so no live event can interleave.
   I4 After a successful direct send (case 'send', and the prompt-bearing idle reattach), session.announceExcept(send, {t:'peer-turn', sessionId, text, uuid, attachments?, queued, from?}).
   I5 releaseSocketSession(session, reason, sink): if session.detachSink(sink) > 0 return (others hold it — nothing detaches or closes). Otherwise unchanged. Every caller (ws close, `close` cmd, switch-account failure path) passes its own send.
   I6 BUG-293 follower case (a tab that is not attached: history-parked, or before its reattach lands): the live-sessions rows for a bridge carry permissionMode + permissionModeSource (+ pendingNextTurn).
   I7 events.ts: add peer-turn, control-resolved, replay-gap code, seq/epoch optional on frames, `replay` on start.

  CLIENT — public/app.js
   C1 Track state.streamPos {sessionId, epoch, seq} from every seq-stamped frame on the driving socket.
   C2 `peer-turn`: paint the other client's bubble (uuid-stamped so recovery reconciles it), set busy with a real clock.
   C3 `control-resolved`: an open card this tab is NOT itself answering settles as "answered on another device — allowed/denied/answered"; buttons removed; the tab that answered settles via its own ack as today.
   C4 reattachDriving: unchanged call sites; it now succeeds against a driven bridge, so a second tab becomes a co-driver and one Enter sends via `send`. handleLiveElsewhere stays (BUG-191 transient + older servers) — its comments updated. The `drivenHere` follow guard in index.ts stays correct (an attached tab gets the bridge stream, not the file).
   C5 Drop recovery fast path: attemptReconnect, after its reachability probe, if streamPos is for this session: open a socket, promptless start with replay coords, await the outcome (ack replay.ok -> recovered in place, no pane re-render, settle; replay-gap / nothing-to-reattach / timeout -> close it and run the existing transcript path unchanged).
   C6 effectivePerm: when state.effective is absent, use the live row's permissionMode (followEffective, live:true) seeded at openSession/refreshLive.

  SENDER LABEL (coordinator addition, SEPARATE FINAL STEP): stable per-browser client id + UA-derived label (phone/tablet/desktop) rides `send`/`start`/outbox-enqueue as `from`; stored on the outbox row, carried on peer-turn/outbox-turn; shown as a small caption on the user bubble. Never in the prompt. Persistence across reload = a small server map keyed by message uuid, only if cheap; otherwise logged as not done.

  MIGRATION / ROLLBACK: wire-additive only (new fields/events ignored by an old client; an old client sending no `replay` gets today's handshake). No persisted state changes (except optional sender map). Rollback = revert the commit; no data to migrate.

  PROOF BAR — scripts/verify-feat-197-multi-client.mjs (npm run verify:feat-197), isolated scratch server (isolatedServerEnv + CLAUDE_STATION_DATA in ~/scratch), two REAL websocket clients on one real haiku session:
   P1 both receive the stream of a turn (same seq sequence on both).
   P2 client B sends with ONE `send` -> delivered (ack delivered:true), turn output on A and B, A gets peer-turn.
   P3 a permission card (default mode, Bash write) reaches both; answered on A -> B gets control-resolved; B's late answer is matched:false.
   P4 set-permission-mode on A -> permission-mode/effective-config on B (BUG-293).
   P5 B closes mid-turn, events continue on A, B reconnects with replay coords -> receives exactly the missed seq range, contiguous, no gaps/dupes; replay-gap when coords are stale.
   P6 A closing does not detach the bridge while B holds it (B keeps streaming).
   MUST-FAIL: the same script run against a SYNTHESIZED pre-fix server (attach() restored to replace-the-sink + the live-elsewhere refusal restored, built as a transformed copy in scratch — never anchored to HEAD) must fail P1/P2/P3/P4/P5.
   Browser click-path: a headless-brave two-tab run (tab B opens the session A drives; one Enter sends; B's permission indicator reads A's mode; card answered in A closes in B) + screenshots.
   ANTI-REGRESSIONS: verify:bug-149 (expected to change — its refusal premise is superseded; to be updated, not silenced), verify:bug-191-adopt-window-send, verify:detach, verify:reload-live, verify:queue, verify:bug-129, BUG-278 reconnect suite, BUG-008/020 reattach replay checks, npm run gate.

### 2026-11-11 — agent
- **Plan review (openai) + revised plan (round 2):** Cross-provider plan review — openai (codex default, read-only, dispatch thread 01a1c7fe-cc16-7bd1-84f9-2a336335dd3a; input = requirement + plan + file paths, no rationale). 12 findings, 11 major, 1 minor. Raw output: ~/scratch/feat197/critique-out.txt. Disposition, finding by finding, and the REVISED plan (round 2):
   F1 initial-join gap (transcript fetched, message completes, THEN attach -> message in neither): ACCEPTED as real but PRE-EXISTING (today's BUG-160 promptless reattach has the identical window). Not regressed; NOT fixed this round — recorded as residual. Mitigation in scope: the join ack now carries streamEpoch/streamSeq so every later drop has a baseline.
   F2 announceExcept vs a contiguous replay log: ACCEPTED. Replaced by a `user-turn` frame broadcast to EVERY client and ringed; the client UPSERTS by uuid (the sender's optimistic bubble already carries it, re-stamped by the ack which precedes the broadcast on the sender's socket). announceExcept removed.
   F3 BUG-191 promptless refusal strands a joiner: ACCEPTED. The refusal keeps code live-elsewhere (BUG-191 P8) but is now `retryable:true`; the client re-tries the promptless join on a short bounded backoff instead of settling read-only.
   F4 ignoring control-resolved while answering loses the winner: ACCEPTED. control-resolved is AUTHORITATIVE: it settles the card, drops the local pending answer + its timer, and a later ack cannot reopen it.
   F5 fast reconnect socket replacement: ACCEPTED. connect()'s close handler ignores a socket that is no longer state.ws (a superseded socket can never clear the live one — this also closes a pre-existing hole). The fast path keeps the reconnect controller inFlight for its whole attempt and only runs when no send is unconfirmed (F6).
   F6 lost-ack send across replay: ACCEPTED (scoped). The fast path is skipped whenever the tab holds an unconfirmed send/start attempt; those keep today's transcript reconciliation.
   F7 joiner misses pending permission-mode (pendingNextTurn): ACCEPTED. The join handshake sends a targeted full `effective-config` snapshot.
   F8 attribution: ACCEPTED in part. Server persists sender tags keyed by the resolved message uuid (bounded store) and serves them per session; outbox rows keep their own `from`, a merged batch announces every contributor's label; never in composeOutboxPrompt or runtime input. Separate final step.
   F9 reattach sends drop attachments: ACCEPTED (pre-existing bug on a path this feature widens) — both reattach delivery branches pass the resolved attachments.
   F10 queued user-turn must not reset the clock: ACCEPTED. user-turn carries `queued` and the server's turnStartedAt; a queued one paints the bubble only.
   F11 replay completion boundary: ACCEPTED. Order on the wire: ack -> session-init -> missed frames -> targeted `replay-complete {busy, turnStartedAt}` -> targeted snapshots (cards, approvals list, agents, running set, effective-config). The client counts recovery done at replay-complete, not at the ack, and the snapshots land last so current state wins.
   F12 must-fail breadth: ACCEPTED. Besides the pre-fix baseline (single replace-sink + live-elsewhere refusal), the verify runs independent MUTANTS of the fixed server, each of which must fail its own property: no control-resolved broadcast; one socket's close detaches all sinks; replay off-by-one; effective-config not fanned out (single-sink for that frame).
  Revised PROOF BAR adds: B joins MID-TURN; a question/plan card is not needed for the proof (approval path shares `once`) — logged as unverified; simultaneous answers on A and B (exactly one matched:true, both cards closed with the same outcome); queued concurrent send does not move the clock; sender disconnect between accept and ack is NOT covered (fast path is skipped when a send is unconfirmed — logged).

### 2026-11-11 — agent
- **Build + self-verification (round 1):** BUILD + SELF-VERIFICATION (round 1). Mixed tree: other lanes have uncommitted hunks in the same files (public/app.js, public/styles.css, src/server/index.ts, public/lib/api.js, package.json); FEAT-197's hunks are the ones named below. No git writes.

  WHAT CHANGED (FEAT-197 hunks only):
   - src/server/agent-bridge.ts: `#sinks` Map (key = the client's own send, or `sinkKey` for a creator whose onEvent is a wrapper) replaces the single `#emit` sink; `#emit` stamps {epoch, seq}, keeps a 4000-frame ring (CLAUDE_STATION_STREAM_RING), fans out per sink with per-sink try/catch. attach() ADDS; new detachSink/hasSink/clientCount; detach() and handoff() clear all; adopt clears its placeholder sink. Handshake replays (replayPending, replayAgents, emitApprovalsSnapshot, pushRunningSnapshot(force,to), budget stop) are targeted at the joining sink, unstamped. canReplaySince/replaySince/streamSeq/streamEpoch. `control-resolved {requestId, kind, outcome, by}` emitted from the permission handler's single `once` latch (covers answer, deadline, abort) once a card was shown; answerAs(by, fn) names the winning tab.
   - src/server/index.ts: the BUG-149 live-elsewhere refusal for a driven bridge is GONE — the socket joins. The BUG-191 delivery-in-flight promptless refusal stays (code live-elsewhere, now retryable:true). A prompt-bearing reattach is refused outbox-pending whenever outboxBlocks (was: only when the holder was detached). start.replay {epoch,sinceSeq}: refused `replay-gap` with NO attach when not replayable; else ack {replay:{ok}} -> session-init -> missed frames -> `replay-complete {busy,turnStartedAt}` -> targeted snapshots incl. a full effective-config. Join ack carries streamEpoch/streamSeq/clients. announceUserTurn -> `user-turn` broadcast (all clients, ringed; sender skips by uuid) after every accepted direct send / prompt reattach / gated delivery. releaseSocketSession(session, reason, sink): another client still attached -> only that sink leaves. Reattach sends now pass the resolved attachments (review F9, pre-existing drop). senderTagOf validation; live-sessions rows carry permissionMode/permissionModeSource/permissionModePendingNextTurn (BUG-293). GET /api/sender-tags. `sinkKey: a.onEvent` in runNewSessionStart.
   - src/server/events.ts: user-turn, control-resolved, replay-complete, SenderTag, start.replay/from, send.from, *-response.by, replay-gap code.
   - src/server/outbox.ts: rows carry `from` (not in payload identity, never in composeOutboxPrompt); outbox-turn announces one tag or a mixed label.
   - src/server/sender-tags.ts (new): bounded uuid -> device tag store (data dir sender-tags.json).
   - public/app.js: TAB_ID + senderTag()/deviceLabel(); send() adds `from` to send/start and `by` to card answers; stream position from every stamped frame; a superseded socket's close can no longer clear the live one (review F5); handlers for user-turn (upsert by uuid, queued paints no clock), control-resolved (authoritative close; own win waits for its ack), replay-complete; replay-gap / retryable live-elsewhere (scheduleRejoin, bounded) branches; tryReplayReattach fast path in attemptReconnect (skipped when a send/start is unconfirmed); effectivePerm reads the live row's mode when the tab is not attached (noteFollowPerm, BUG-293); captions on reopened transcripts via /api/sender-tags; outbox enqueues tagged.
   - public/lib/api.js: liveSessions passes the permission facts through (the mapper dropped unknown fields — found while building); senderTags().
   - public/styles.css: `.you > .from` caption.
   - scripts/verify-feat-197-multi-client.mjs + package.json `verify:feat-197`.

  A BUG THE MUTANTS CAUGHT THAT THE FIXED RUN PASSED: runNewSessionStart wraps the creating socket's `send`, so hasSink(send) was false for the creator and its close released NOTHING — a session whose creator was the last client would never detach (leak). P6 passed vacuously; mutant M2 did not fail, which exposed it. Fixed with `sinkKey`; P8 (last client leaving takes the lifecycle path) and P9 (creator-only session released on close) added, with mutant M5 reproducing the bug.

  PROOF — `npm run verify:feat-197` (isolated scratch servers: isolatedServerEnv + CLAUDE_STATION_DATA under ~/scratch, free ports, isolation:'direct', real haiku CLI, two real websocket clients; plus headless Brave as tab B over the real click-path). RESULT (run-full-2, one invocation, 2026-11-11): fixed tree 27 pass / 0 fail (P0-P10); every mutant FAILED its own property — M0 pre-fix shape (refusal + replace-sink) P0 0/1; M1 no control-resolved P3 5/2; M2 one close takes the whole lifecycle P6 2/2; M3 replay off-by-one P5 5/1; M4 mode reaches one client P4 4/1; M5 creator sink unkeyed P9 2/1; M7 device tag dropped P10 3/2. Browser: ui-fixed U1-U7 7/0 (join by click, one-Enter send, "from phone" caption, card answered on A closes on B "allowed on another device", B's skip indicator ON after A turns skip on, in-place reconnect with no repaint, caption survives reload); ui-M0 (pre-fix server + client without the BUG-293 read) 0/7 — U1/U2/U5 required. The same invocation then died in the ui-M6 leg on a harness sidebar timing (live row folded under "47 more"); harness fixed (falls back to the session's own link, logged which path) and ui-M6 re-run alone: U6 FAILED as required (probeKept:false — the transcript fallback repaints), U1-U5,U7 PASS. Screenshots looked at, not just asserted: ~/scratch/feat197-ui-fixed-*/shots/. Raw: ~/scratch/feat197/run-full-2.txt, run-ui-M6-2.txt.

  ANTI-REGRESSIONS (run against this tree; HEAD = an exact `git archive HEAD` copy for comparison):
   - verify:bug-187-responderless-cli 104/104; verify:bug-278-resume-uuid 24/24.
   - verify:detach 7/7, verify:reload-live 3/3, verify:reattach-approval 11/11 (BUG-008 card replay, now targeted) — run as copies differing ONLY by `isolation:'direct'` + a 30s wait for the boot runtime check: the unmodified suites fail BEFORE any assertion on this machine AT HEAD TOO ("turn never initialised" — default isolation is now container, and new host sessions are refused `runtime-check-pending` right after boot). Pre-existing, environmental.
   - verify:reattach-agent-backfill 14/15: the one FAIL is its HONEST PRE-CONDITION "immediately after reload the client knows nothing yet" — the reattach landed before the probe (agentsSize 3). HEAD could not reach that point (sub-agents never started). Not a fix property; recorded, not explained away.
   - verify:queue 7/15 on this tree vs 3/15 at HEAD with the identical patched copy: pre-existing stale suite (predates the BUG-217 outbox dock).
   - verify:bug-129 inconclusive: one FAIL ("batch in flight recorded on disk") then a page TypeError; HEAD could not start its session. Unverified.
   - verify:bug-191-adopt-window-send: P1's two FAILs reproduce AT HEAD (pre-existing). B1 failed twice and passed once on this tree, passes at HEAD: the instrumented run showed the failing runs never sent the message — the page said "pick a project first" (Enter raced the project list load, under concurrent suite load); the passing run delivered exactly once. Classified timing-sensitive, NOT proven unrelated — flagged for the independent verify.
   - verify:bug-217 68 PASS, timed out at 900s; its FAILs are the data-dir lock arms (D3/P8D) and env-blocked seed turns — none on FEAT-197 paths; its real-tab arm N never ran.
   - verify:bug-278-quiet-turn-reply 48/69 (timed out); AT HEAD it fails far more (harness cannot establish a turn). DESIGN INTERACTION, not noise: legs N and P inject failing transcript gap reads after a successful probe; the FEAT-197 fast path now recovers a still-live session from the stream first, so those faults are never reached (P's own precondition fails). The legs need the fast path disabled to keep testing the fallback — handoff below.
   - verify:bug-149 0/1: its premise (a second tab is refused live-elsewhere) no longer exists; it fails at its precondition. NOT silenced, NOT rewritten — decision for the orchestrator (retire it in favour of verify:feat-197 U1/U2, or re-point it at the BUG-191 transient refusal).
   - npm run gate: exit 0 (leak-gate, typecheck, check-nul, unicode, prompt-privacy, pre-push-hook).

  LEFTOVERS I CAUSED AND CLEANED: four `claude-station-host-t-*` scopes from my scratch servers (one from a run `timeout` killed, one when the harness SIGKILLed a server still closing) — stopped by their own unit names; harness grace now 30s. OBSERVATION for the verifier: the two later ones came from ui-M6 legs (one crashed, one normal) — a session host outliving its stopped scratch server after a browser drop/rejoin; ui-M0 hosts exited by themselves. Cause not established. Two docker images built by my FIRST run before I set isolation:'direct' (claude-station-rt:2.1.281-…, claude-station-base:v1-…, 02:40–02:41) — LEFT in place (content-addressed tags the live service may share); no container was left.

  NOT VERIFIED / RESIDUAL: (1) initial-join gap (review F1): a message completed between a joining tab's transcript fetch and its attach is in neither — pre-existing (BUG-160 path), not fixed. (2) a sender that drops between its send being accepted and its ack: the fast path is skipped while a send is unconfirmed (falls back to the transcript path) — not separately exercised. (3) question/plan cards resolved elsewhere: same `once` latch as approvals, client path written, NOT exercised live. (4) BUG-293 for an idle/not-running session (session override only in one browser's localStorage) — approach B, not built. (5) the first message of a brand-new session is not attribution-tagged in the store. (6) a connect() that opens after tryReplayReattach's timeout could adopt a late socket (narrow; not exercised).
  HANDOFF: bug-278 quiet-turn legs N/P need a seam to disable the FEAT-197 fast path (or a session that has ended) to keep testing the transcript fallback.
  INDEPENDENT VERIFY WARRANTED: yes — session-lifecycle + regression-prone files (agent-bridge attach/detach, releaseSocketSession, drop recovery).

### 2026-11-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/dispatch-default-cause2-fallback-from-openai run f3c9d26a-1678-41eb-a27b-597a6870b592 — VERDICT: BROKEN — mixed-state candidate 44c4bb2e46fc — Clean-room verify (mixed freeze; openai aborted, anthropic cause-2). Fixer 27/27 PASS P0-P10. BROKEN P7 sender-tags, TWO paths=two-break design-review: forged-by (answerAs any by; peer card never closes), forged-from (senderTagOf format-only; msg persisted as peer). Runs b5fb5b3e6a03/455ac9407c32. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-11 — agent (fix lane r2)
- **Redesign (round 2, pre-review):** REDESIGN (round 2, two-break on P7 "client identity can be spoofed"; paths: forged `by` via answerAs, forged `from` via senderTagOf). Hypothesis CHECKED against the code before writing this: holds. Both breaks share one root, not two bugs: identity is a CLIENT-SUPPLIED FIELD that the server validates for shape and then trusts (index.ts senderTagOf(cmd.from) at 5 call sites + the outbox POST body.from; answerAs(cmd.by) at 3 answer sites), and every broadcast echoes the trusted value back to all peers, so any peer learns a value it can replay. A third path of the same class found while checking: sender tags are stored in ONE global uuid-keyed map (sender-tags.ts) and the send uuid is client-chosen (deduped only against the SAME session's transcript), so a client can write a tag onto a message uuid of ANOTHER session. A fourth, non-adversarial: answerAs sets an ambient #resolvingBy for the duration of fn(); any OTHER card that settles synchronously inside it (an abort cascade) is attributed to the answering tab, whose client then skips closing it (the "own answer won" early return) with no ack ever coming for it — a stuck card without any forgery.

  INVARIANT: who a frame came from is a property of the CONNECTION it arrived on, minted by the server; no client-supplied field is ever read as identity, anywhere. A client may learn any peer's public id (they are broadcast) and that knowledge confers nothing.

  ONE CHOKEPOINT — src/server/sender-tags.ts owns identity (renamed role: client identity, not just tag storage):
   D1 connId: minted per websocket in wss.on('connection') (random, server-side). It names a socket in `control-resolved.by`. Never accepted from a client.
   D2 sender {id,label}: derived ONLY by `senderOf(key, userAgent)` in sender-tags.ts. label = device class from the request's own User-Agent header (the socket describing itself, server-side; a client can lie about ITS OWN device, never someone else's). id = 'b' + sha256('orchard-sender\0' + key)[0:16] when the connection presented a well-formed browser key, else 'c' + connId (per-connection, no reload continuity).
   D3 browser key (reload continuity — the point the charter asked me to decide): a SECRET, not a label hint. On socket open the client sends `{type:'hello', key?}`. A missing/malformed key → the server mints a 128-bit key and returns it in the hello reply; the client keeps it in localStorage. The reply carries {connId, sender} (sender.id = the HASH). The key itself is never broadcast, never stored in a tag, never in a frame to any other client. DECISION vs the charter's "label hint, worst case cosmetic": rejected that option because P7 as written ("cannot spoof another client's sender tag") would still be broken by design — a hint replayed from a broadcast IS the peer's id. With a hashed secret, replaying a broadcast id at attach yields hash(id) ≠ id: the forger gets a fresh identity of its own. Cost: one sha256 + one hello round trip. Residual, stated: whoever can read a browser's localStorage (same-origin script / that device) can act as that browser — that actor already owns the session.
   D4 HTTP outbox POST (no socket): the same senderOf(key, req UA), key from header `x-orchard-sender-key`; body.from ignored.
   D5 tag store keyed by (sessionId, uuid), first write wins; GET /api/sender-tags requires `session`. Closes the cross-session overwrite.
   D6 `by` bound to the REQUEST, not ambient: answerApproval/answerQuestion/answerPlan(…, by) pass `by` into that request's own resolver (pending.resolve(r, by) → once(r, by)); answerAs and #resolvingBy deleted. A card settled by anything else (deadline, abort, a cascade) carries no `by`.
   D7 events.ts: `from` removed from start/send commands, `by` removed from *-response commands (a client still sending them is ignored — the server never reads them); `hello` command + `hello` event added. The server sends `hello` ONLY in reply to a client hello (no unsolicited first frame: harnesses that read the first frame keep working).

  CLIENT (public/app.js): TAB_ID/senderTag()/CLIENT_ID_KEY deleted. connect() sends hello first on every socket it opens (driving, reconnect fast path). state.ownConnIds = every connId this page has been given (a reconnect mints a new one; a replayed control-resolved from this page's earlier socket is still recognised as its own). state.senderId = the server-given hash. settleResolvedElsewhere: "own answer won" ONLY when e.by ∈ ownConnIds AND this tab has a pending answer for that requestId; otherwise the card closes (belt-and-braces against any future stuck-card path). foreignSenderLabel compares to state.senderId (absent → caption shown: an unknown is a peer). outboxCreate sends the key header, no `from`. senderTags(sessionId, uuids).

  ALSO IN SCOPE (verifier's open list):
   V1 outbox handOver `sess.detach()` / `s.detach()` and the start-window `closedEarly → s.close()`: registration (`sessions.set`) and those continuations are in the same macrotask (startSession returns synchronously after `sessions.set`; the continuation is a microtask), so a peer's socket message cannot interleave — not reachable today. Hardened anyway to the per-sink rule (a creator/handover releases ONLY its own sink; full detach/close only when it was the last), so a future await between them cannot reopen it.
   V2 ring overflow: proven live with CLAUDE_STATION_STREAM_RING small: coords older than the ring → replay-gap, no attach; coords inside → exact range.
   V3 browser-side stuck card: proven in the real browser — a raw peer forges `by` = the page's connId (learned from a broadcast) and answers; the page's card must close.

  PROOF (verify:feat-197 additions, each with a must-FAIL mutant that restores trust in the client field):
   P11 forged `by`: B answers with by = A's connId (taken from a control-resolved) → control-resolved.by = B's own connId; A's copy closes. Mutant M8: answer sites use cmd.by ?? connId.
   P12 forged `from`: B sends with from = A's sender (taken from a user-turn) → user-turn.from.id = B's own id, persisted tag = B's. Mutant M9: senderTagOf(cmd.from) ?? conn.sender restored.
   P13 replayed peer id at attach: B's hello presents A's broadcast sender id as its key → B's sender.id ≠ A's; and a well-formed key minted by A presented by A again on a new socket → same id (continuity). Mutant M10: id = key (no hash).
   P14 simultaneous answers with forged by on BOTH: exactly one matched:true; control-resolved.by on both == the connId of the socket whose ack matched. Covered by M8.
   P15 cross-session tag overwrite: B sends into session Y with a uuid of session X's message → X's tag unchanged. Mutant M11: tag key = uuid only.
   Plus the existing P0–P10 + U1–U7 (U-legs: A is a raw client with a phone User-Agent; captions now come from the server's UA read) + U8 browser stuck-card (forged by from a raw peer; the page's card closes) with ui mutant restoring the client `by`-trust.

### 2026-11-11 — agent (fix lane r2)
- **Redesign critique (separate claude process; openai quota) + revision:** Cross-provider critique of the round-2 redesign. openai was unavailable (dispatch failed [quota-window], thread 01a1c8b9-3e56-72b2-8ba1-32063c5fd2a4), so per the charter a SEPARATE claude process reviewed it (`claude -p --model opus`, read-only tools, input = the design + file paths, no rationale). Raw: ~/scratch/feat197-r2/critique-claude-out.txt. 4 major, 6 minor, 1 aside. Disposition and the REVISED design:
   M1 an outbox EDIT keeps the original author's `from` (editOutboxRow spreads the row; the edit route has no owner check) -> B rewrites A's queued text and it is delivered + stored as A's. ACCEPTED, same class: the edit route re-stamps `from` with the EDITOR's identity, derived from that request (senderOf), as the create route does. Proof P16 + mutant M12 (edit keeps the old from).
   M2 own messages captioned "from desktop" after a reload until the hello reply lands. ACCEPTED: the client keeps its public sender id in localStorage beside the key (seeded before the socket opens) and, when hello lands, re-evaluates every caption already painted (a bubble whose tag id is its own loses the caption).
   M3 U8 cannot fail once the server stops trusting `by`; the "client by-trust" mutant was undefined. ACCEPTED: U8 runs the page against a server mutant M8 (server trusts cmd.by): with the FIXED client the card must still close (the client rule alone: own-win requires e.by in ownConnIds AND a pending answer of this tab); ui-M8 = M8 server + client rule reduced to `ownConnIds.has(e.by)` must FAIL U8. The protocol half of P11 is carried by M8 against the fixed client harness.
   M4 the existing legs assert client-chosen values (res.by === A.tab; label 'phone' from a raw client with no UA) and the P10 leak check becomes trivially true; no leg proves the key never leaks. ACCEPTED: legs compare `by` with the server-given connIds from each socket's hello; raw clients carry a real phone User-Agent header (ws headers / fetch header); new P17: the browser key never appears in any frame a PEER receives (live or replayed from the ring), in sender-tags.json, in the outbox journal, or in the transcript — mutant M13 puts the key in the broadcast sender.
   m1 an own answer whose ack was lost (socket drop / 6 s timeout clears pendingAnswers) is closed by the replayed control-resolved but worded "on another device". ACCEPTED: the wording uses ownConnIds membership ("allowed here").
   m2 first user-turn of a brand-new session has no session id (tag dropped — the existing residual 5, unchanged); a fork's copied uuids lose captions (cosmetic, ACCEPTED as residual); load() regex — already changed to the sid/uuid key; an old cached client calling /api/sender-tags without `session` gets an empty map, not an error.
   m3 a keyless HTTP outbox POST has no connection to fall back to (per-request id). ACCEPTED as is: the shipped client always sends its key header; a keyless caller (curl, an old tab) gets a fresh per-request identity, i.e. its rows show as from "a device", never as another client's. Rows written by round 1 with client-chosen `from`: round 1 never shipped (uncommitted), so no migration.
   m4 hello ordering. ACCEPTED: sender is assigned at connection (a socket that never says hello is still tagged, per-connection); hello is answered on the socket's own `send`, synchronously; ONE hello per socket and only before start/send (a later one is refused, non-fatal) — so a socket's identity can never change mid-session.
   m5 version skew. New client + old server: the client ignores the `unknown command hello` error. Old client + new server: its own winning card is labelled "on another device" (cosmetic; the stale tab still works). ACCEPTED as residual.
   m6 two first tabs both minting a key, last write wins. ACCEPTED, changed: the BROWSER generates its key (crypto.getRandomValues, available on plain-http origins) synchronously check-then-set in localStorage before its first hello; the server mints only for a keyless hello (harnesses). The server still only validates the shape and hashes it.
   Aside: the FEAT-065 survivor-delivery answer path sends no control-resolved — that relay has no AgentSession, so no second client can hold its card; not a multi-client path. Logged, unchanged.
   V1 not verified by the reviewer; verified by reading: startSession ends `sessions.set(id, s); …; return s;` with no await after registration, and both continuations (`.then` in the start handler, `await run.session` / `await startSession` in handOver) run as microtasks of that same macrotask, so no websocket message can interleave. Hardened regardless (per-sink release).

### 2026-11-11 — agent (fix lane r2)
- **Build + self-verification (round 2):** BUILD + SELF-VERIFICATION (round 2 — identity redesign; regressed-from: FEAT-197 round 1, independent verify run f3c9d26a BROKEN P7). Mixed tree; the FEAT-197 hunks this round are named below. No git writes.

  WHAT CHANGED:
   - src/server/sender-tags.ts: now the ONE owner of client identity. newConnId (per-socket, server-minted), newBrowserKey, isBrowserKey, deviceLabelOf(UA), senderOf(key, UA, fallback) = {id: 'b'+sha256(key)[0:16] | 'c'+connId, label from the connection's OWN User-Agent} — the only producer of a SenderTag. Tag store keyed by (session, uuid), first write wins; senderTagsFor(session, uuids).
   - src/server/index.ts: wss 'connection' mints connId + a per-connection sender before any frame; `hello` (one per socket, only before start/send; reply on the socket's own send) upgrades the sender from the browser's secret key (minted when absent). senderTagOf deleted; every user-turn carries the CONNECTION's sender. Answers pass the socket's connId (answerAs deleted). Outbox POST and EDIT derive the sender from the request (x-orchard-sender-key header + UA), body.from ignored; an edit re-stamps the row with the editor. GET /api/sender-tags takes `session`. handOver (new + resume) and the start-window closedEarly release ONLY their own sink (full detach/close only when last). CLAUDE_STATION_DISABLE_REPLAY_FASTPATH test knob (off by default; documented beside CLAUDE_STATION_WS_PING_MS) in the promptless-reattach replay gate.
   - src/server/agent-bridge.ts: `by` bound to the REQUEST: answerApproval/Question/Plan(…, by) -> pending.resolve(r, by) -> once(r, by). The ambient #resolvingBy and answerAs removed (closes the non-adversarial stuck-card path where a card settled inside another answer was attributed to that answerer).
   - src/server/events.ts: `hello` command + event; `from` removed from start/send, `by` removed from *-response; SenderTag/control-resolved docs.
   - src/server/outbox.ts: editOutboxRow(sid, id, text, from) re-stamps.
   - public/app.js: TAB_ID/senderTag deleted. Browser key generated client-side (getRandomValues, check-then-set) in localStorage `cs.sender.v2` with the server-given public id; `hello` is the first frame on every driving socket; ownConnIds; settleResolvedElsewhere: own win only when e.by is one of OUR connIds AND this tab has a pending answer, every other case closes the card (an own answer whose ack was lost is worded "here"); captions compare to the server-given id and are re-evaluated when hello lands; outbox create/edit send the key header; the "unknown command hello"/"hello refused" errors are swallowed.
   - public/lib/api.js: outboxCreate/outboxEdit(…, senderKey) header; senderTags(session, uuids).
   - scripts/verify-feat-197-multi-client.mjs: clients speak hello with a real User-Agent; existing legs compare with server-given ids; new P11 (forged by, approval AND question card), P12 (forged from), P13 (replayed id at hello; continuity; one hello), P14 (simultaneous forged answers), P15 (cross-session uuid), P16 (edit re-stamp), P17 (key never leaks), RING (ring overflow), U8 (browser stuck card); mutants M8-M14, ui-M8s, ui-M8. Harness fix: click the row THIS server drives (data-live="here") — an earlier run clicked another run's still-written transcript row and opened the wrong session; U1 now also asserts the session id.
   - scripts/verify-bug-278-quiet-turn-reply.mjs: legs N and P boot with the knob.
   - scripts/verify-bug-217-queued-message-strand.mjs: leg D re-pointed (logged on BUG-217).

  PROOF — `npm run verify:feat-197` ONE invocation, final tree (raw ~/scratch/feat197-r2/run-full-2.txt), exit 0:
    fixed: 38 pass / 0 fail · ring: 2 pass / 0 fail
    M0 P0 0/1 · M1 P3 3/2 · M2 P6 0/2 · M3 P5 3/1 · M7 P10 1/2 · M5 P9 0/1 · M8 P11 1/2 + P14 0/1 · M9 P12 0/1 · M10 P13 2/1 · M11 P15 0/1 · M12 P16 0/1 · M13 P17 0/1 · M14 RING 1/1 · M4 P4 2/1 — every mutant FAILED its property.
    ui-fixed 9/0 (U1-U8; U8 + wording) · ui-M0 U1/U2/U5 FAILED · ui-M6 U6 FAILED · ui-M8s U8 HELD on the page rule alone (server trusting `by`, fixed page) · ui-M8 U8 FAILED (server trusts `by` AND page trusts any frame naming its socket: card left open with Deny/Allow).
    Screenshots looked at: ~/scratch/feat197-ui-fixed-*/shots (card closed "allowed on another device"; "from phone" caption after reload; own message uncaptioned).
   Ring overflow (verifier open item): a client that missed 37-38 frames with a 20-frame ring is refused replay-gap and NOT attached; inside the ring it gets exactly the 5 missed frames. CLOSED.
   Browser stuck card (open item): U8 above. CLOSED.
   handOver/closedEarly detach-after-join (open item): not reachable — startSession ends `sessions.set(id, s); …; return s;` and both continuations run as microtasks of the same macrotask, so no socket message can interleave; hardened to per-sink release regardless. NOT live-tested (no seam reaches it).

  SIBLING-LANE EDITS:
   (a) knob: verify-bug-278-quiet-turn-reply --leg=N 5/5 exit 0; --leg=P 6/6 exit 0. MUST-FAIL (a scratch copy with the knob unset, deleted after): P 4/6 — "the fault reached probe-success followed by failing gap reads" and "the retry hint is shown" FAIL (the fast path recovers before the faulted reads). N passed 5/5 even WITHOUT the knob, so the knob is not what N needs; it keeps N on the fallback deterministically. (The first N run on this tree failed its harness precondition "a live driving turn was established" while two other suites shared the machine; the rerun alone passed.)
   (b) verify:bug-217 --only D: 4/4 exit 0 (logged on BUG-217).

  ANTI-REGRESSIONS (this tree): verify-bug-187-responderless-cli 104/104; verify-late-answers 18/0; verify-decisions 0/1 harness error "timed out waiting for start ack" both as-is and with isolation:'direct' — environmental, not diagnosed (its question/plan path is instead covered by the new question-card P11 leg; plan cards NOT live-tested). npm run gate: exit 0.

  STOP-RULE: no property broke twice in my testing. Failures seen and classified: ui-fixed U1 in the first full run (harness clicked another run's row — fixed in the harness, not the product); bug-278 N harness precondition under load (passed alone).

  LEFTOVERS: each U8-only UI mutant leg (ui-M8s, ui-M8; two runs each) left one `claude-station-host-t-*` scope after its scratch server stopped (same observation as round 1); stopped by unit name. One run I stopped myself (SIGTERM to my harness) left a brave + one host scope; stopped by pid/unit.

  NOT VERIFIED / RESIDUAL: (1) plan cards: forged by not live-tested (same code shape as approval/question). (2) handOver/closedEarly hardening not exercised (unreachable). (3) A version-skewed OLD tab on a new server: its own winning card is worded "on another device" (cosmetic). (4) first message of a brand-new session still untagged; a fork's copied uuids lose captions. (5) whoever can read a browser's localStorage can act as that browser (they already own the session). (6) a must-FAIL for the re-pointed BUG-217 leg D. (7) initial-join gap (round-1 F1) unchanged.
  INDEPENDENT VERIFY WARRANTED: yes — session-lifecycle + identity (security-flavoured), regression-prone files.

### 2026-11-11 — agent (fix lane r2)
- **Correction to the round-2 redesign entry:** The redesign entry's 'fourth, non-adversarial' path (a card settled synchronously inside another answer being attributed to that answerer via the ambient #resolvingBy) was a structural possibility read from the code, NOT a demonstrated cascade — no test reproduced it. It is closed by construction (by is now bound to the request), not by a proof.

### 2026-11-11 — dispatch anthropic (author openai)
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 7dd53cad-f81e-421d-a794-a64ff08d30f8 — VERDICT: BROKEN — BROKEN, single break (not round-1 two-break). Spoofing vectors HELD (forged by/from, replay, cross-session, simultaneous). NEW break reproduced: first msg of new session/fork never sender-tagged; adversarial run bc7c7d95a2d7. See Activity log 2026-11-11.. Typed entry in the record's verification[]; this line is an echo, not proof.
- **Round-2 independent clean-room verify — full findings (verify lane).** Mixed-state freeze of the 6 FEAT-197 files (candidate 44912978b4c0, base d4db9a447e89); 22 other-ticket hunks disclosed. Provider: openai Codex rejected model `default` ([model-unavailable] — "'default' not supported with a ChatGPT account"), so ran anthropic claude-opus-5-5 per the charter fallback; **author-provider openai → cross-provider preserved**.
  - **Identity redesign HOLDS against the spoofing class.** The verifier could NOT reproduce any round-1-style identity leak: forged/copied `by` on approval & question cards, forged `from` on send, replayed peer hash at hello, cross-session uuid reuse, and simultaneous forged answers all failed to spoof. The round-1 two-break (client-supplied identity) is resolved by server-derived connId + hashed browser-secret sender id.
  - **NEW single break — reproduced at runtime.** The first message of a brand-new session (and of a fork) is never sender-tagged. `src/server/index.ts` `runNewSessionStart`/`startSession` (~7851–7876) never call `recordSenderTag`/`announceUserTurn`; only `send` (7562, 8005) and the prompt-bearing reattach (7596, 8024) do. Adversarial clean-room run **bc7c7d95a2d7**: a phone (iPhone UA + valid `hello` key) opens a new session with a prompt+uuid; `GET /api/sender-tags?session=<sid>&ids=<uuid>` returns NO tag though the uuid is in the transcript — a later `send` from the same socket IS tagged. On reopen the phone's first message shows uncaptioned (as if the local device sent it). This is exactly the charter-prioritised "no sender tag on the first message of a new session or in a fork" vector, and matches the fixer's own round-2 build-log RESIDUAL #4 ("first message of a brand-new session still untagged; a fork's copied uuids lose captions"), which the fixer had marked cosmetic/ACCEPTED.
  - **ORCHESTRATOR DECISION:** fix the first-message/fork tag gap, or reword the success criteria to exclude first-message attribution and formally accept residual #4. The verifier treated the requirement's "includes the first message of a new session and of a fork" clause as in-scope → BROKEN.
  - **Code-read-only, UNTESTED at runtime:** forged `by` on a plan/ExitPlanMode card (haiku won't reliably emit a plan request; `answerPlan` does receive the server connId by code); handOver/closedEarly detach racing a late peer join; the fork leg itself (fork `start` gave no session-init in the wait window). Browser legs U1–U8 and mutant runs not re-run (need headless Brave + many haiku turns).
  - **Harness mechanics (transparency):** the one completed verifier run's verdict-out was machine-flagged `VERDICT-CONTRACT: INVALID` on a **citation technicality only** — the FIXER-TEST section cited run 67cb024c0e65 executed as `… --only=fixed` (a subset) instead of the exact supplied `node scripts/verify-feat-197-multi-client.mjs`. This weakens the fixer-baseline citation, NOT the adversarial break, which stands on run bc7c7d95a2d7. Two attempts to obtain a contract-clean FULL-suite verdict timed out (25 min on the anthropic-default fallback; 40 min on opus-5-5) because the multi-client browser suite exceeds the verifier budget. A faster fixer harness (or a first-message-only leg) would let a full-suite run complete.
  - BUG-293 (permission-mode fan-out) NOT recorded — it ships with FEAT-197 and only carries when FEAT-197 HOLDS.

### 2026-11-11 — board tool
- **Note:** **Fix round 3 — first message of a new session / fork / prompt-bearing resume is now sender-tagged** (regressed-from: FEAT-197 round 2 — its own residual #4; independent verify run 7dd53cad BROKEN, adversarial run bc7c7d95a2d7).

    HYPOTHESIS CHECKED FIRST: holds, with one correction. A start carries its prompt BEFORE the session has an id, so the caller cannot record the tag (the store is keyed (sessionId, uuid)); `announceUserTurn` at start time would have had no id. The id first exists at the session's first `system:init`. Every prompt-bearing START (ws new, ws fork, ws resume-with-prompt of a non-live session, outbox handOver 'new') goes through agent-bridge `startSession`, so that is the one point: StartOptions.firstFrom (the connection's server-derived sender, never a client field) is recorded ONCE by the session at its first init, keyed (sdkSessionId, firstUuid). `send` and the prompt-bearing reattach keep tagging through index.ts announceUserTurn (unchanged). No announce is added for the first turn: no peer can be attached before the start registers, a later joiner reads the transcript + /api/sender-tags. Prompt-bearing resume was a THIRD untagged path the verifier did not name; covered by the same point.
    FORK CAPTIONS (round-2 residual): measured that a fork's transcript keeps the parent's message uuids (P18c observed copiedInTranscript:true), so at the fork's first init the parent's tags are copied to the fork id (copySenderTags; after the fork's own first-turn tag, first write wins).

    CHANGED (this round's hunks): src/server/agent-bridge.ts (StartOptions.firstFrom; #firstFrom/#forkTagsPending recorded at first init), src/server/sender-tags.ts (copySenderTags), src/server/index.ts (firstFrom: sender on both ws start branches + runNewSessionStart; start row stores from; handOver 'new' passes row.from), src/server/outbox.ts (StartRowRequest.from, startRowOf returns from), scripts/verify-feat-197-multi-client.mjs, scripts/verify-decisions.mjs.

    PROOF (raw logs ~/scratch/feat197-r3/):
     - must-FAIL: M15 (first-turn tag removed = the round-2 shape) P18 0 pass / 3 fail (new, fork, resume); ui-M15 U9 FAILED (page shows the phone's first message with caption:null — the user's report reproduced in the real browser); M16 (no fork copy) P18c 0/1.
     - fixed `--only=fixed --phases=FIRST`: 6 pass / 0 fail (P0x2, P18 new/fork/resume, P18c), 3m22s.
     - `npm run verify:feat-197` ONE full run, final tree: exit 0, real 50m24s. fixed 42/0 · ring 2/0 · M0-M16 + M4 every mutant FAILED its property (M15 P18 0/3, M16 P18c 0/1) · ui-fixed 10/0 (U1-U9) · ui-M0, ui-M6, ui-M15, ui-M8 FAILED as required · ui-M8s HELD. Screenshot looked at: ~/scratch/feat197-ui-fixed-aGyea2/shots/ui-fixed-9-first-message-after-reopen.png ("from phone" over the session's first message after reload).
     - `--quick` (new, documented in the script header): fixed ws legs P0-P18 + M15 (new-session leg) + U1/U9. Real wall time 5m56s alone (quick-2: fixed 42/0, M15 P18 FAILED 0/1, ui-fixed 2/0, PASS). The first attempt (9m43s) was over budget; cause: the fork/resume legs wait for the closed parent's session host to retire, fixed by running FIRST early and its fork/resume tail late, and by M15 taking only the new-session leg in quick.
     - verify-decisions section 5 repointed (expected session-closed; the server deliberately detaches a busy session — releaseSocketSession, BUG-018/BUG-157): now ack, then detach (no session-closed after 3s, live row detached:true), the SAME question replayed to a reattaching client, its answer matched:true answered:true, and the model's tool_result carries the picked (second) label; then an idle close confirmed by the bridge leaving GET /api/sessions. Must-FAIL of the old expectation: observed sessionClosed:null + detached:true, i.e. the event the old check waited 30s for never comes. Also fixed two harness causes found on the way: (a) the "timed out waiting for start ack" of round 2 was the fresh server's `runtime-check-pending` refusal — start now retries on that code (as verify-feat-197 does); (b) an idle brokered close never sends session-closed to the closing socket (its sink is released before the close; same in HEAD) — sections 6/10 teardown and 5's idle close now assert the bridge leaving the registry. `node scripts/verify-decisions.mjs` full: 37/37 checks passed.
     - npm run gate: exit 0.

    HARNESS: the suite now stops the session hosts its own scratch server started (records in its own data dir, owner.dataDir match) after the server exits — earlier rounds left claude-station-host-t-* scopes behind after every run; the 50-min full run left none. Earlier in this round 13 such scopes from my own runs were stopped by unit name (all ~/scratch/feat197-* of this lane).

    OBSERVED, NOT FIXED (pre-existing, not FEAT-197): a closed idle session's host keeps reporting midTurn:true and takes ~3+ min to retire (hostWaitS 138-181 measured); until then a fork or resume of that session is refused retryably ("still finishing its previous turn after a server restart") — BUG-191's noted slow retirement. A fork's host carries the parent id as its resume hint, so it also blocks resuming the parent.
    NOT VERIFIED / RESIDUAL: (1) the outbox 'new' route's tag (Send again of a failed start) — wired (row.from → firstFrom), not exercised live. (2) Codex-engine sessions: recorded at the same init handler, not exercised. (3) the outbox announce for a start box still also writes a tag under the start-box id (harmless, never read). (4) a peer that joins a brand-new session BEFORE its first init sees the first message uncaptioned until a reload (no live announce for the first turn).
    INDEPENDENT VERIFY WARRANTED: yes — session-lifecycle + identity, regression-prone files. An independent verifier can now finish: `node scripts/verify-feat-197-multi-client.mjs --quick` (~6 min).

### 2026-11-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 94dfa358-c6ad-4e6b-8f0b-7babce6aafe2 — VERDICT: BROKEN — mixed-state candidate 37bf827e9666 — BROKEN, single live break (not r2 two-break). Reopen in SAME page (hash route, not reload) loses first-msg from-phone caption: senderAsked set uuid-only/page-life/not session-scoped (app.js:7407,7412). Anti-spoof+multi-client HELD 42/0. Fork-same-page finding code-read only. adv run 94dfa358.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-11 — agent (fix lane r4)
- **Note:** **Round 4 — design review (WA §N, two-break: the caption property broke via the server in r2 and via the client in r3).**

  HYPOTHESIS CHECKED FIRST (holds): the defect class is that the CLIENT reconstructs the caption. public/app.js `scheduleSenderCaptions` (7406-7423) runs after every `renderMessages`, scans the DOM for uncaptioned `.you[data-uuid]`, filters out uuids in `senderAsked` (a page-lifetime Set keyed by uuid ONLY, never cleared), then lazily GETs /api/sender-tags under `state.sdkSessionId ?? state.current.sessionId`. That is a second holder of the answer (ARCH-010): (a) same-page reopen via the hash route re-renders bubbles whose uuids are already in the Set -> never re-asked -> caption gone (r3 break); (b) a fork's copied history has the parent's uuids -> skipped after viewing the parent; (c) a tag recorded after the page first asked is never seen in that page; (d) NEW, code-read only (not reproduced): the sid it asks under prefers `state.sdkSessionId`, which can still name the PREVIOUS session during a route change, so even an un-cached uuid can be asked under the wrong session. Server side: the store (sender-tags.ts, keyed (session, uuid), first write wins) is sound; the live frames `user-turn`/`outbox-turn` (and the replay ring, which replays those same frames) already carry `from`. Only the transcript-served messages lack it.

  Serving points for a main-session message (all in src/server/index.ts): GET /api/transcript ?tail and forward page (the open/reopen/scroll/gap reads), and the ws `follow` watch batch `session-appended`. Subagent transcripts carry no user-device messages (not tagged; unchanged).

  OPTION A (chosen) — the server attaches the tag to each user message where it serves messages: one helper `attachSenderTags(sessionId, messages)` in sender-tags.ts, called at the three serving points, sets `from: {id,label}` on user-role messages whose (session, uuid) is tagged. The client paints the caption from the message it already holds (renderMessages -> markSender). DELETED: `senderAsked`, `scheduleSenderCaptions`, `api.senderTags`, and the GET /api/sender-tags route (no reader left; keeping it would leave a second read path a future client could cache again). Fork history: a fork's transcript carries its parent's uuids; its tags already exist under the fork's own id (copySenderTags at the fork's first init, r3), so the fork's serve resolves them for the fork's session with no client involvement; a fork of a fork copies its parent's (already-copied) tags the same way.
  OPTION B (rejected) — keep the client fetch, scope `senderAsked` per session and clear it on route change. Loses because it keeps the class: the page still holds a cached answer that can disagree with the store (a tag recorded after the first ask, issue (c), is still missed for the rest of the page's visit to that session), it must find and hook every route-change/reopen/fork/reconnect path (r3 missed exactly such a path), and the wrong-sid issue (d) is a second reconstruction bug in the same code. A fix that needs every future navigation path to remember to clear a cache is the shape that broke twice.
  Fork tags — considered and NOT changed this round: replacing copySenderTags with a persisted fork edge resolved at read time (purer ARCH-010, no duplicated rows, no 5000-cap pressure from big forks). Rejected for this round: the copy is a server-owned, write-once materialisation made at the one moment the fork's id exists, it cannot go stale for the copied uuids (a parent's tag for a message is always recorded before that message reaches its transcript, so before any fork can copy it), and changing fork mechanics widens a two-break fix. Residual: a big parent forked many times consumes the 5000-entry cap faster.

  TESTS PLANNED (verify:feat-197, full + --quick), each with a must-FAIL mutant: same-page reopen via hash route (browser; mutant ui-M17 = the r3 client cache restored, route included); fork opened after its parent was viewed in the same page (browser; ui-M17); fork of a fork (ws, transcript route `from`; M16 no fork copy); resume after the parent gained a new phone-tagged message, reopened in the same page (browser; ui-M17); two clients starting sessions concurrently (ws; M18 = ambient last-start sender); resume refused during host retirement then retried (ws; M15); outbox Send again of a kept first message, live in the browser (ui; ui-M19 = handOver 'new' drops the row's sender). Existing probes of /api/sender-tags move to the transcript route the page reads.

### 2026-11-11 — agent (fix lane r4)
- **Note:** **Round 4 — cross-provider critique + disposition.** OpenAI first, through src/server/dispatch-client.mjs with an explicit model (`--provider openai --model gpt-5.6-sol`): thread 01a1ca01-e843-7322-8c8a-6c39f6e114f5 failed `[quota-window]` ("You've hit your usage limit ... try again at 12:11 PM"). Fallback per charter: a separate `claude -p --model opus` process, read-only tools (Read/Grep/Glob), 1m09s, raw text ~/scratch/feat197-r4/critique-claude.txt (prompt critique-prompt.md). NOT cross-provider: same provider family as this lane.
  Critique verdict: A is right and B loses (B keeps a page-lifetime copy that every route must remember to clear; A answers from the store on every serve, so a late tag shows on the next read). Its points and my disposition:
   1. One helper all three serving points call (index.ts tail ~3245, page ~3312, follow ~8369); subagent tail correctly excluded — ADOPTED (attachSenderTags in sender-tags.ts).
   2. Key match: the route is keyed by the URL (in-file) session id; tags by the bridge's sdkSessionId / outbox sid. Same id for Claude; for Orchard-store/codex sessions not checked — ACCEPTED AS UNVERIFIED (no codex quota this round; logged in residuals).
   3. A merged queued batch must store the tagged uuid in the transcript — ADOPTED as a test: P10 now asserts the transcript route serves the phone's queued (outbox-merged) message with `from`.
   4. First-message race: a follow batch / tail read between the CLI writing the first line and the init-time tag goes out without `from`; under A it heals on the next read (before, the client re-asked) — ACCEPTED RESIDUAL (the starter's own page never captions its own message; a peer re-reads on reopen).
   5. Paint additively; a re-render must not strip a live caption — markSender only ever adds; a live bubble replaced by its stored copy gets `from` from the store, which the send path records before delivery. Only the first-turn race (4) can lose it until reopen. ACCEPTED as (4).
   6. copySenderTags misses: server restart between fork launch and fork init (pending flag in memory), forks made outside Orchard, parent tags already evicted by the 5000 cap (copies fill it faster) — ACCEPTED, documented as residuals; fork edge only if a test shows them. Not tested this round.
   7. Missing tests: codex session (NOT DONE: no quota/engine), queued/merged (ADOPTED, 3), follow batch with no live bridge where the phone message arrives after the page opened (ADOPTED: a follower socket on the resume leg must get the phone's message in `session-appended` WITH `from`; must-FAIL mutant M20 drops the attach at the follow site), restart before fork init (NOT DONE, residual), live caption kept on re-render (covered by U3/U6 existing legs), own-id change removes own captions (kept: noteHello unchanged; U7 asserts own message uncaptioned).

### 2026-11-11 — agent (fix lane r4)
- **Note:** **Fix round 4 — BUILT: the caption is SERVED on the message; the client cache is gone** (regressed-from: FEAT-197 round 3 client path, independent verify run 94dfa358 BROKEN; two-break per WA §N, design review + critique logged above).

  CHANGED (this round's hunks only; the tree carries other tickets' hunks): src/server/sender-tags.ts (+attachSenderTags, the one place a served message gets `from`; -senderTagsFor), src/server/index.ts (attachSenderTags at GET /api/transcript tail + page and the ws `follow` batch; GET /api/sender-tags route DELETED), public/app.js (renderMessages paints markSender from `m.from`; `senderAsked` / `scheduleSenderCaptions` DELETED), public/lib/api.js (api.senderTags DELETED), scripts/verify-feat-197-multi-client.mjs.

  TESTS ADDED (verify:feat-197; every reopen probe now reads the transcript route the page opens with, never a side store): P19 two clients start concurrently (phone + tablet); P20 fork of a fork (3 generations); P21 resume refused during host retirement then retried; P22 ws follow batch carries `from`; P10 now asserts the outbox-merged queued message is served with `from`; U10 same-page hash-route reopen (live + closed session, caption required before AND after); U11 fork opened after its parent in the same page; U12 a session viewed earlier gains a phone message, reopened in the same page; U13 phone's kept first message, Send again clicked in the page. Mutants: M18 ambient starter -> P19; M20 follow batch without senders -> P22; M16 also -> P20; M15 also -> P21; ui-M17 = the ROUND-3 CLIENT restored (uuid cache + lazy /api/sender-tags, route re-added) -> U10/U11/U12; ui-M19 Send again drops the row's sender -> U13. `--check-mutants` builds every mutant tree (all 20 apply). --quick now = fixed ws (incl. P19-P22) + M15 + U1, U9-U13.

  PROOF (raw logs ~/scratch/feat197-r4/):
   - must-FAIL of the round-3 shape on REAL artifacts (synthetic only in being a copy): probe-u10.mjs boots the r3 client (ui-M17 tree) on a copy of a real run's data dir + its real transcripts: first view "from phone", reopen via project view -> "" , via another session -> "" ; same probe on the fixed tree: "from phone" all three.
   - full run #1 (full-1.txt, 75m09s, exit 1): fixed 46/0, ring 2/0, every ws mutant FAILED its property (M15 P18 0/3 + P21 0/1, M16 P18c 0/1 + P20 0/1, M18 P19 0/1, M20 P22 0/1), ui-fixed 14/0, ui-M19 U13 FAILED, ui-M17 U11 FAILED (parent captioned, fork "") and U12 FAILED (old "" , new "from phone") — but U10 PASSED under ui-M17: VACUOUS. Cause: the live-session reopen did not exercise the cache. U10 rebuilt (caption required before leaving + a closed session S4).
   - full run #2 (full-final.txt, 67m14s, exit 1): fixed 46/0, ring 2/0, all 23 ws mutant targets FAILED as required, ui-M0/M6/M15/M17/M19/M8 FAILED as required, ui-M8s HELD; ui-M17 U10 now FAILS (live before:true after:false; closed before:true after:false — the round-3 break exactly). ui-fixed 13/1: U1 FAILED = HARNESS, not caption: the busy setup leaves several rows `data-live=here` (closed sessions whose hosts are still retiring; a row carries no session id) and U1 clicked the first one (the fork). U1 now clicks `here` rows in turn until the page is on A's session.
   - after the U1 harness fix: `--only=ui` (ui-final.txt) ui-fixed 14/0 exit 0; `--quick` (quick-final2.txt) fixed 46/0, M15 P18 FAILED 0/1, ui-fixed 6/0, PASS, real 3m53s; `--only=ui-M17` (m17-final.txt) U10/U11/U12 FAILED as required, 3m31s. Earlier --quick on the pre-U1-fix script: 10m21s and 10m38s, both PASS.
   - npm run gate: exit 0 (PASS, typecheck included).
   - caption property on the FIXED tree: never broke in any run of this round (no third break).
   - screenshots looked at: ~/scratch/feat197-ui-fixed-CvgEnL/shots/ui-fixed-11-fork-after-parent.png, ui-fixed-12-resume-after-tags-changed.png ("from phone"/"from desktop" over the right bubbles).

  OBSERVED, NOT FIXED: (1) host retirement time varies a lot — 57-59 refusals / ~180s in most runs, 0-1 refusal / ~10s in the last two: P21 requires >=1 refusal, so if a host ever retires before the retry it FAILS as "case not exercised" (flaky-by-environment, BUG-294). (2) the round-3 client also failed FIRST views under ui-M17 in the last runs (parent "" on its first view after another session; live session "" after a hash return) — consistent with code-read issue (d) (asks under a stale state.sdkSessionId), not isolated; moot now the code is deleted. (3) brave processes of 4 earlier runs (feat197-ui-fixed-DefEOo/JQ0xRL/oy6PQu, feat197-ui-M0-3Jt1f5, created 07:50-11:40, before this lane) are still running; not mine, left alone. (4) closed sessions show as `data-live=here` rows while their hosts retire (the U1 harness cause) — UI truthfulness question, pre-existing.
  NOT VERIFIED / RESIDUAL: codex / Orchard-store sessions (key = URL id vs bridge sdkSessionId, not exercised); survivor-delivered messages (deliverIntoSurvivor carries no uuid -> never tagged, code-read, needs a drain held by background agents); first-turn race (a follow batch or tail read between the CLI writing the first line and the init-time tag is served without `from` until the next read); copySenderTags residuals (restart between fork launch and fork init, forks made outside Orchard, 5000-cap pressure); a peer joined before a new session's first init sees its first message uncaptioned until a reopen (r3 residual 4, unchanged).
  INDEPENDENT VERIFY WARRANTED: yes (session-lifecycle + identity, regression-prone files, two-break) — not commissioned by this lane per charter. `node scripts/verify-feat-197-multi-client.mjs --quick` (4-11 min depending on host retirement).

### 2026-11-11 — agent (fix lane r4)
- **Note:** Correction to the round-4 build entry: "U1 clicked the first one (the fork)" is confirmed only for the ui-M17 run (opened 91882888 = that run's fork fSid); in the ui-fixed run it opened 73cf9028, NOT identified. And the new U1 row-iteration path is UNEXERCISED so far: in the post-fix ui-fixed and --quick runs the live row was not shown in time and U1 used the session-link fallback (as round 3 allowed).

### 2026-11-11 — openai
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 5961d3c5-6945-4538-bb8a-0b06df3d887d — VERDICT: BROKEN — THIRD BREAK (older-pages). Root: sender-tags.ts global map MAX=5000 (L33/109/152) evicts oldest tags across ALL sessions. Fixer 46/0+ui6/6, all regression props HOLD. Two-break STOP -> independent design adjudication, no guard. Cand 77d6bd617c8d; froze 9 real r4 files (1st openai run invalid).. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-11 — agent (independent adjudicator, round 5)
- **Note:** **Round 5 — WA §N design adjudication after the third caption break. DECISION: option 1, RESCOPE.** Captions-after-reopen move to a new ticket. The FEAT-197 core lands with the caption code KEPT as it is, plus a documented residual.
  EVIDENCE. (a) The original scope (Activity log, first build entry) names reload persistence as a coordinator addition, wanted "only if cheap; otherwise logged as not done". After three breaks through three different paths (r2 server first turn, r3 client uuid cache, r4 global 5000 cap), it is not cheap. (b) The property "correct after ANY reopen" is open-ended. Beyond the cap, r4 already lists five more missing-caption paths: the codex URL-id vs sdkSessionId key, survivor-delivered messages that carry no uuid, the first-turn race, a restart between fork launch and fork init, and forks made outside Orchard. Fixing the store fixes only the cap. Any of the other five is a ready-made fourth break, so the verified core would stay held by an add-on. (c) The kept code fails safe (see below).
  WHY THE OTHERS LOSE. (2) REDESIGN inside FEAT-197 is the right design but the wrong gate: it removes the cap and fork-copy pressure but leaves the five paths above open, so FEAT-197 would stay blocked on an unbounded add-on property. It becomes the follow-up ticket's design (spec below). (3) KEEP PATCHING (raise MAX, cap per session, LRU-on-read) is a fourth patch on the same defect class: a global, size-bounded store that the fact's owner (the session) does not own. That is exactly the reflex WA §N forbids, and no budget changes that.
  WRONG vs MISSING (code-read: src/server/sender-tags.ts, agent-bridge.ts #resolveSendUuid ~2442 / start ~2036 / init ~6110, index.ts announceUserTurn ~5978 and outbox announce ~6956). The store cannot serve a WRONG caption on any path I could build:
   - Keys are `${sessionId}/${uuid}`, so uuids from different sessions never meet.
   - Writes are first-write-wins, and attach only reads.
   - Every recorded uuid comes from BUG-278 `#resolveSendUuid`. That function remints any uuid already in the transcript, the resumed or forked parent's history included (seeded via collectTranscriptUuids, kept current by #catchUpSentUuids). So a new message can never take the uuid of an older one, evicted or not.
   - Fork order: the fork's own first-turn tag is written BEFORE copySenderTags. Its uuid is unique against the parent history, and the copy is first-write-wins, so the copy can only add the parent's own tags for the parent's own uuids.
   - The copy may carry extra keys for messages a rewound fork doesn't contain. Those keys are unused and harmless.
   - The session-key mismatches (codex) and eviction yield absence, not a different tag.
  Theoretical only: a wrong caption needs three things at once. The original tag must be evicted, the best-effort uuid catch-up must fail, and a DIFFERENT device must present that exact old uuid. Browsers mint random UUIDs, so in practice that means a malicious holder of a browser key, who already owns the session. The precise residual wording: on a desktop, a phone message whose tag is missing shows uncaptioned, i.e. it reads like "sent here". That is the "missing" case, and the residual must say so in those words.
  SPLIT PLAN. (i) File a new ticket "Sender captions survive every reopen", regressed-from FEAT-197 r4 (verify run 5961d3c5). Move into it: the caption-after-reopen property, verify legs P18–P22, U9–U13 and their mutants, and every r2–r4 caption residual. (ii) FEAT-197 keeps the live caption (user-turn/outbox-turn `from`, ringed) and the current store as-is. Removing them would churn verified code for no safety gain. Record residual R-cap: "captions are best-effort after reopen: the newest 5000 tags across all sessions; an older message shows uncaptioned (never mis-captioned); tracked in <new ticket>". (iii) Close FEAT-197 on the core properties only after a recorded verification on the CURRENT tree. If the tree still equals candidate 77d6bd617c8d (the r4 run where every core and regression property HOLDS), a confirm-only run that re-runs the non-caption legs is enough. Any drift means a full core re-verify. The BROKEN verdict stays in the record; the rescope entry is what makes it non-blocking.
  DESIGN FOR THE NEW TICKET (option 2, build-ready):
   - Storage: one sidecar per session at `dataDir()/sender-tags/<sessionId>.json`, a flat `{uuid: {id,label}}` written with writeAtomic. Don't put it next to the transcript, because ~/.claude/projects is owned by the CLI: its cleanupPeriodDays would delete it, and account overlays make "next to" ambiguous. Don't put it in the transcript record either: the CLI would resume it into the model's context, and codex alone would need a second mechanism.
   - No global cap and no eviction. Memory holds only the sessions read recently: a small LRU of parsed sidecars, which is a cache with the file as the source.
   - Owner: sender-tags.ts stays the ONE writer and reader, and its exported API (record/attach/copy) is unchanged so callers don't move. Declare it in docs/CONVENTIONS.md under ARCH-010: "the session's sender-tag sidecar owns which device sent each of its messages".
   - Fork semantics: copy at fork init as today, file to file, first write wins per uuid. The fork then owns its own sidecar, so later parent edits or deletions can't change it. Fork of a fork chains naturally. Fix the restart-before-init gap by persisting the pending fork edge (forkFrom) with the launch binding (#persistLaunchBinding), not in memory.
   - Retention: the sidecar lives and dies with its session. session-mutations.ts destroy() moves it into deleted-sessions/ beside the transcript (so restore brings it back). A boot sweep deletes sidecars whose session no longer resolves (findDirsForSession is empty) and are older than 30 days.
   - Migration: once at boot, if sender-tags.json exists, group its keys by sessionId, merge them into each sidecar (first write wins, never overwriting a sidecar entry), then rename the old file to sender-tags.json.migrated-<ts>. The migration must be idempotent.
   - The ticket must also decide the five non-cap paths explicitly, each either fixed or declared out of scope in its acceptance: the codex key, survivor delivery uuid, the first-turn race, the external fork, and the peer joined before init.
   - Must-FAIL tests: M-cap (restore the global MAX at a small value) fails a new "old page after 6k other tags" leg. M-mig (skip the migration) fails a leg seeded with an old global file.

### 2026-11-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 5f607b5b-9569-456c-9acc-3f4d0ddc3013 — VERDICT: HOLDS — mixed-state candidate 6251abd5a3c1. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker
- **HOLDS on older bytes, re-verify owed:** Drain 2026-11-29 finish lane: the latest verdict is HOLDS, but on OLDER bytes. Shared files in its candidate changed since (mostly public/app.js, src/server/index.ts and agent-bridge.ts, through other drained tickets). So the HOLDS does not cover HEAD, and the ticket blocks pushing origin/main..main until re-verified with independent-verify --range over the drain commits. Not re-dispatched this round (quota). Own suites not re-run this round.
