```orchard-ticket
{
  "id": "BUG-301",
  "type": "bug",
  "title": "A session view paints another session live turns",
  "summary": "The orchard orchestrator view showed a second session live turns (text, tools, turn-end cost line); the user typed a message meant for that session and it went to the orchard one. Transcripts and server mapping are clean; the client applies frames from a superseded driving socket to whatever view is on screen.",
  "impact_if_we_wait": "Any tab that hits the race shows one session while sending to another: messages land in the wrong session, with the screen lying about where they go, until reload.",
  "current_need": "Fix: gate driving-socket frames on ws === state.ws, close superseded sockets, and add a supersede check to startTurn; must-FAIL repro on a scratch server first.",
  "severity": "high",
  "area": "ui/session-socket",
  "reported": "2026-11-20",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "done",
  "human_action": "none",
  "updated": "2026-11-20",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A session view never renders a live frame from any session other than the one on screen",
    "A socket superseded by a newer driving socket is closed and detached server-side"
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "b837f1c1-3de5-47eb-99e3-e7d06e94b8dd",
      "verdict": "holds",
      "verdict_on": "2026-11-20",
      "recorded_at": "2026-11-20T13:45:45.713Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "f16c24761ff693fe42d2a35dc2c57d199991cbbb25b3eaca9bc5039ca701d5e6",
      "verify_mode": "mixed-state"
    }
  ],
  "verification_class": "fix",
  "body_slots": {
    "Diagnosis": false,
    "Evidence": true,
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

# BUG-301 — A session view paints another session live turns

## Report
The user had the Orchard orchestrator session (`38471cd4-1871-4223-9f50-d610b27dd288`, station `cs-mwoaejgt-m`, URL `#/project/claude-station/session/38471cd4-…&i=126`) on screen and saw another project's orchestrator session (station `cs-mwo50m24-h`, CLI `74cc4195-…`, a video-ad project) rendered INSIDE it: "Round 17 is running…", tool rows (`npm run -s usage`, `sleep 3300`, three `SendMessage` usage-stop calls), and a turn-outcome line `success · 19.6s · ~$6915.7275 est. · 2 turns`. Believing that was the video session, they typed their "v15 feedback" message there; it was delivered to the Orchard orchestrator (12:44:26Z), which correctly said it had no context.

## Evidence (finding lane, 2026-11-20)
- **The transcripts are NOT mixed (H1 refuted).** `~/.claude/projects/<orchard-store>/38471cd4-….jsonl` is one inode (262608267) symlinked into all four account stores; 698 lines, ONE distinct sessionId, cwd only `<orchard checkout>` (289 lines) or empty (409). The video-session strings occur in it only inside the user's own messages at 12:44–12:47Z (lines 655/657/680/682/688/690: the v15 text, "wait have u been working on jojo…", and the user PASTING what the view showed) plus the assistant replies to them. The video session's real transcript is a separate file in another project's store (sessionId `74cc4195-…`, 22977 lines, its own cwd); the pasted "Round 17 is running" turn is its line 22845 (10:36:28Z), the usage-stop SendMessages are 10:52:07–08Z.
- **The server keeps them apart (server half of H2 refuted).** `/api/health`: two bridges, `cs-mwo50m24-h ↔ 74cc4195-…` and `cs-mwoaejgt-m ↔ 38471cd4-…`, distinct brokers/CLIs. `GET /api/transcript/<orchard-store>/38471cd4-…` returns 160 messages, all from the orchard file — none of the video turns. So a reload of this URL would NOT show the mix.
- **What the user saw can only have come from live frames.** The line `success · 19.6s · ~$6915.7275 est. · 2 turns` is built ONLY by `appendTurnOutcome` from a live `turn-end` frame on the DRIVING socket (`public/app.js` `onEvent` case `'turn-end'`, ~L14653–14710); no transcript render produces it. The `$6915` cumulative cost fits the video session (running since 2026-10-06), not the orchard one (since 2026-11-19).
- **Build:** service started 2026-11-19 15:34 EET; HEAD 4484080 (2026-11-20 06:29). The client code below is unchanged in that window for the relevant paths — this is not deploy lag.

## Root cause (best-supported; client-side, unproven which race fired)
The client has no per-socket session identity on live frames:
1. `connect()` (`public/app.js` ~L11965) sets `state.ws = ws` on EVERY `open`, without closing a previously-open `state.ws`. A second socket opening while a first is live silently SUPERSEDES it but leaves it open and attached server-side.
2. Its `message` listener calls `onEvent(e, ws)` UNCONDITIONALLY. Only the `streamPos` bookkeeping is gated on `state.ws === ws`; text, tool-call, turn-end etc. render into `mainThread()` of whatever session is on screen. Server frames (text, tool-call, turn-end) carry no session id the client checks.
3. `closeSocket()` (called by `openSession` on every switch) closes only `state.ws`, never a superseded socket — so an orphaned socket attached to session A keeps streaming A's turns into the view of session B for as long as the tab lives, while the composer's sends go over `state.ws` to B.
4. Reachable producer: `startTurn()` (~L16076) `await connect()` with NO scope/supersede check (unlike `reattachDriving`/`tryReplayReattach`, which close a superseded socket). Enter in session A, then open session B before A's socket opens: `openSession(B)` → `closeSocket()` finds nothing to close → A's socket opens and sends `start(resume A)` → B's `reattachDriving` socket opens and becomes `state.ws`. Result: exactly the observed state — B's view renders A's live turns; typed text goes to B.
The exact race that fired at ~10:36Z is not proven from logs (the server does not log socket attach/detach); a repro on a scratch server with a delayed WS open is the proof step.

## Live risk
YES, until the tab is reloaded: if an orphaned socket is still attached to the video session in that tab, every turn that session runs will keep painting into whatever session is on screen. `/api/sessions/live` shows the video session `detached:false` (≥1 sink attached) while the user is on the orchard view; 6 established brave connections to :4317. A reload clears it (the server transcript is clean). Messages themselves are routed by `state.ws`, so they go to the session in the URL — the danger is that the SCREEN lies about which session that is.

## Fix direction
- Client: gate every frame in the driving socket's `message` listener on `ws === state.ws` (drop frames from superseded sockets), and when a new socket opens while another is current, close the old one with `{type:'close'}`. Give `startTurn` the same `txScope`/supersede check `reattachDriving` has.
- Defence in depth: server stamps `sessionId` (or stationSessionId) on every bridged frame; client drops frames whose id ≠ `state.current.sessionId`.
- Must-FAIL test first: scratch server, two sessions, delay WS open, Enter in A then open B; assert B's pane never shows A's turn-end line.

## Ruled out
- **H3 (foreign run id on FEAT-206's verdict): refuted.** The FEAT-206 verify lane is subagent `agent-a22a0dd5517c3ebb8` under `38471cd4-…/subagents/` ("Dispatch: ticket=FEAT-206 phase=verifying round=1"); a subagent's transcript carries its PARENT's sessionId, so the run id names the orchard orchestrator that dispatched it, not the video session. Not a false proof (imprecise only: the lane's agent id would be the sharper pointer).

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-20 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-20 — worker (fixing r1)
- **Note:** Root cause CONFIRMED + a 2nd path. (1) startTurn awaits connect() with no view-scope check; connect() replaced state.ws without closing the old socket and the message listener applied frames from ANY socket -> an orphan socket kept painting session A into the view of B. (2) Second path: the orphan socket's session-init rewrote state.current.sessionId + the URL, so the view took on A's identity and the composer on screen B then sent B's message into A (the incident: typed into "video" view, landed in the orchestrator). Fix (public/app.js only): connect() captures txScope; a socket that opens after its view changed is retired and the start rejects as superseded; on replace the previous socket is retired (sends {type:close} + close()); one owner, state.ws; message listener drops frames unless state.ws===ws; close listener ignores retired sockets; startTurn restores a superseded message to its ORIGIN session composer/draft ("not sent — you left X before its connection opened") rather than delivering it anywhere; composer submit refuses when the live socket's sdkSessionId != the displayed session. Harness: scripts/verify-bug-301-foreign-frames.mjs (real scratch server, isolated CLAUDE_STATION_DATA/CODEX_HOME, headless brave via playwright, a TCP delay proxy widening the WS-open race, fake codex engine = SYNTHETIC engine; landing judged from on-disk transcripts). Fixture: codex-fake-app-server.mjs gains opt-in CODEX_FAKE_UNIQUE_THREADS=1 (additive). Must-FAIL (pre-fix client served via --client=snapshot): 16 pass / 4 FAIL, all S1 (A turn painted in B, view relabelled to A, URL names A, B's message landed in ALPHA). S1b (incident shape) is timing-dependent pre-fix: isolated pre-fix run failed 3, full run passed. Post-fix: 21/21 PASS. Anti-regressions: verify-codex-runtime 54/0; bug-087 EXIT 0; bug-083 EXIT 1 PRE-EXISTING (identical "session row 0 never appeared" with the pre-fix client, sidebar-rows env issue, before any socket path); bug-278 / bug-191 results in the next entry. Not done: server-side sessionId stamping on every frame (defence in depth; needs a service restart). Bucket: session-lifecycle/high-stakes -> independent verify warranted. Pickup: browser reload only (client-only).

### 2026-11-20 — worker (fixing r1)
- **Note:** Anti-regressions, continued. verify-bug-191-adopt-window-send: 37/39; the 2 FAILs are arm P1, a raw-WebSocket server-protocol arm that never loads app.js (the last attempt was ackedBusy rather than acked), so they cannot come from this client-only diff. verify-bug-278-quiet-turn-reply: the full run timed out at 400s, and legs A/B/C fail their PRECONDITION (no turn starts). Cause: the scratch server refuses the first start with "runtime check pending — Orchard is verifying the bundled runtime" (src/server/runtime/runtime-update.ts:789, already committed), and the client correctly keeps the message in the dock. With app.js served instantly (playwright route), the same fixed client passes leg A 4/4; the pre-fix client failed leg A identically under load. So this is boot-timing on the server, not this diff. bug-083 EXIT 1 is pre-existing (pre-fix client: identical failure). npm run gate: exit 0.

### 2026-11-20 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run b837f1c1-3de5-47eb-99e3-e7d06e94b8dd — VERDICT: HOLDS — mixed-state candidate f16c24761ff6. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-20 — worker (fixing r1)
- **Note:** Independent verify HOLDS: anthropic run b837f1c1-3de5-47eb-99e3-e7d06e94b8dd (OpenAI quota-window, so it fell back to Anthropic in the same invocation; decorrelation reduced), mixed-state candidate f16c24761ff6. The verifier ran our 21-check harness plus its own S4 (switch to a live session between start and open) and S5 (new-session view, slow socket, switch): 12/12 pass. Its UNTESTED list: two real dashboard tabs on one session; a server restart racing a slow-opening socket; a reload losing an in-memory draft returned to another session (pre-existing); forks/handoff/continueFrom/survivor relay; Claude-provider sessions. Left UNCOMMITTED (the charter says no git writes). Pickup: browser reload only.

### 2026-11-20 — worker (commit lane)
- **Note:** NOT committed: the tree fails alone. I split BUG-301's own hunks out of public/app.js, index-free in a scratch file (89 changed lines: connect() rules 1-3, the composer refusal, the reattachDriving catch, startTurn origin and keepUnsentStart; no FEAT-197 lines). I applied them with the fixture and the verify script to HEAD 4484080 in a scratch worktree. `npm run gate` exit 0. verify-bug-301-foreign-frames: 19/20 twice, EXIT 1. The failing check is S1b "the tab's driving socket is BRAVO's" (observed live:false, sdk:null). On HEAD the server refuses a second tab on a session another client drives (live-elsewhere, single sink), so this check needs FEAT-197's multi-client join, which is uncommitted. Must-FAIL on the same standalone tree with the HEAD client (--only=S1b): 3 FAIL (ALPHA painted in BRAVO, relabelled, sdk=ALPHA). So the fix's safety properties hold alone. Only the FEAT-197-premised check fails. Decision for the orchestrator: land FEAT-197 first, or accept S1b-c3 as out of scope on HEAD. Working tree untouched (checksums equal before and after).

### 2026-11-29 — worker
- **HOLDS on older bytes, re-verify owed:** Drain 2026-11-29 finish lane: the latest verdict is HOLDS, but on OLDER bytes. Shared files in its candidate changed since (mostly public/app.js, src/server/index.ts and agent-bridge.ts, through other drained tickets). So the HOLDS does not cover HEAD, and the ticket blocks pushing origin/main..main until re-verified with independent-verify --range over the drain commits. Not re-dispatched this round (quota). Own suite on HEAD: verify-bug-301-foreign-frames 20/0.
