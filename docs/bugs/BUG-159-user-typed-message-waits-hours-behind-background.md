```orchard-ticket
{
  "id": "BUG-159",
  "type": "bug",
  "title": "user-typed message waits hours behind background work; session shows phantom running turn",
  "summary": "In an orchestrator with a live background lane, a TYPED user message is not delivered until the next real turn boundary — possibly hours away — and the UI shows the main thread running though no main turn is in flight. Measured: typed 14:25, delivered 180m42s later, behind machine notifications, after ~196 min dormant behind one quiet lane.",
  "impact_if_we_wait": "A person waits hours for their own input to be seen, with no way to tell why; destructive force-send is the only escape. The phantom 'main running Nmin' indicator misleads about session state on every such session.",
  "current_need": "Build the server-authoritative delivery fix (hold-not-throw; push into the runtime input queue at send time, exactly once) and make main-turn liveness honest so a stuck woken busy shielded by a lane stops reading as running.",
  "severity": "high",
  "area": "session lifecycle: send-path + liveness",
  "reported": "2026-08-27",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-11",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A message typed while a background lane is alive reaches the assistant at the next turn boundary, not after the whole chain drains.",
    "Nothing dropped: count of held user messages in equals count delivered out (exactly once), including a boundary/interject race.",
    "Ordinary delivery with nothing pending is unchanged (non-vacuity).",
    "A session idle behind a live background lane no longer reports the MAIN turn as running; the phantom 'main running' indicator reflects real main-thread state.",
    "Mid-turn/drain-wait delivery (FEAT-065/BUG-045) still works; the lifecycle regression set (BUG-157/033/034/065, verify-zombie-busy, verify-liveness-conformance) stays green.",
    "An independent clean-room pass confirms the fix."
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "0a58170e-900a-4197-890f-e2dbd8630f4a",
      "verdict": "broken",
      "raw_verdict": "broken",
      "verdict_on": "2026-09-29",
      "harness": "scripts/independent-verify.mjs",
      "line_sha256": "5e9b15ffc745abe1b0fa5c38b042504a2ee7e57ceb180eb0864b71c70d08cd58",
      "origin": "legacy-prose-freeze"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "1791f15b-5377-4fc1-a4eb-a44b409dad02",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T11:55:32.713Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "3997670fb9eb5366526af29f4a22fffcb36c550f48b57efd9ab0f41b3b403cdc",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "62aa3ef6-ece7-43b2-ac52-5e747c4edfae",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T12:51:06.542Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "765d8d0e341f6dcf2a94e77d8f41b06b8d9f66dc9699da79935a1eeff0639572",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a1cb7d-cf7c-7fc0-801d-6636b72e4242",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T16:47:44.062Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "be6c4b9457ff414a49241795fefffb16956950a3b4b343b7da871b7dd87aa4f4",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "5156f825-7306-4968-8d11-5182e225d54b",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T18:38:49.739Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "2885871431edf924be1579386131c26b5d7d6cd988e5a37b15fa5c0f53d0e69f",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "09a3c158-b12f-49b0-82eb-3d985b15bed9",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T20:52:57.803Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "d6bbda63a083d698180d5337562f2b2e9f7a92ea1a2c948d0494799f93ed14cf",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "51847cea-cbba-4d2a-b140-8acb8a46aa80",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T21:57:57.425Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "add3694ff459821b1e690e11721046079c6ea1b2b2f971dbbb8edae6008ab032",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "2831ee8d-5300-4285-964f-1a5e5bba1f99",
      "verdict": "broken",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T22:38:11.621Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "e3ebe07ca71445de814eaa696aaef01a7be34e9cb5a850c39362c2a32b72b221",
      "verify_mode": "mixed-state"
    }
  ],
  "verification_class": "fix",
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

# BUG-159 — user-typed message waits hours behind background work; session shows phantom running turn

## The report

The user typed a message into a running orchestrator session; it reached the assistant **180 minutes later**, tagged as queued and predating several intervening responses. Their words: *"that means your turn was over 3h for some reason, something went wrong."* The same session showed *"main claude station development as running 17min?"* — that phantom indicator is this bug's other face.

## Measured incident (real transcript `87564f3e-…`)

- Typed **14:25:38Z**; delivered/answered **17:26:20Z** — gap **180m42s**.
- The session was **dormant ~196 min (14:07:13 → 17:23:52)**: the prior main turn ended cleanly at 14:07:13, then zero entries until an **unrelated background task re-notified "finished" at 17:23:52**, whose resulting turn's `turn-end` finally flushed the held message. Two machine notifications were processed **before** the 3-hour-old human message.
- The `[Queued 180m42s ago … predates that response]` tag is generated **client-side** by `queueItemNote` (public/app.js:8404) at flush time — proof the message sat in the dashboard's `state.queue` the whole time and was pushed to the server only at 17:26.

## The real ordering/delivery rule (not FIFO)

1. A user send while the session looks busy is **refused, never queued server-side** — `AgentSession.send()` throws at src/server/agent-bridge.ts:1367 before anything reaches the runtime `InputQueue`. The user message is never in any queue, so it cannot be reordered.
2. The client holds typed text in `state.queue` and delivers it **only** via `flushQueue()`, which runs **only on a `turn-end` event with `!state.busy`** (public/app.js:7348/8051, guard 8635).
3. Lane-completion turns are **CLI/SDK-native** self-woken turns (`agent-bridge.ts` `#markForegroundTurnLive` at 2572 sets `busy=true` on the woken `init`; `result` clears it). No Orchard re-send is involved.
4. Consequence: a queued message is delivered only in a `busy=false` window that (a) the CLI's self-woken turns race for and win, and (b) may not occur for hours when the last main turn ended and the next self-wake is a long-idle background lane away.

## Discriminator — SETTLED as SERVER-SIDE (a BUG-157 regression)

Settled with live reproductions (real haiku sessions on scratch servers):

- **Ordinary background lane does NOT strand.** At the dispatching turn's `result` the server correctly reports `busy:false, state:idle, "no turn is running"`, and a message sent during the idle-behind-a-live-lane window is delivered immediately. So the simple case is fine.
- **A background lane's completion wakes a NEW main turn** (`busy` toggles false→true via `#markForegroundTurnLive`) and in the happy path clears at that woken turn's `result`.
- **The strand requires a woken-turn `busy` that never clears.** `livenessOfBridge` (src/server/liveness.ts:559-563) returns `running:true, kind:'ok'` whenever `busy && processProbe()==='alive'` — and a live background lane keeps the broker+CLI process alive, so a stuck woken-turn `busy` is trusted as a running MAIN turn indefinitely. The frameless backstop (liveness.ts:567) is never reached because `probe.state==='alive'` short-circuits first.
- **Client `busy` has no independent source** — it mirrors the server's `e.busy` on reattach (public/app.js:7567/7576) and is cleared only by the server's `turn-end`. So both faces (queued-and-stranded delivery + phantom "main running") are downstream of the SERVER reporting the session as busy/main-running.

Both faces = one server-side root: a self-woken `busy` (introduced by BUG-157's `#markForegroundTurnLive`) that a live background lane shields from the only backstop that would clear it, because `livenessOfBridge` cannot distinguish "the CLI process is alive" from "the MAIN thread is mid-turn." **Record on BUG-157 as a regression.**

## Accepted fix design

**Part A — delivery (server-authoritative).** `AgentSession.send()` while busy: do NOT throw. Hold the text and push it into the runtime `InputQueue` **at send time** (mid-turn interject), exactly once — the CLI's own input queue holds it and runs it at the next boundary, ahead of any later self-woken notification turn; a dormant session (idle behind a quiet lane) delivers it immediately, and the resulting real `result` also clears the stuck `busy`. Ack honestly as `{delivered:true, queued:true}`. Prove exactly-once by counting in vs out. Do not disturb the fresh-turn accounting for a genuinely-idle send (nothing-pending path unchanged). Preserve the existing mid-turn/drain-wait delivery (survivor-delivery.ts, BUG-045/FEAT-065).

**Part B — honest main-turn liveness (the phantom).** `livenessOfBridge` must not report a MAIN turn as running when the main thread is idle behind a background lane. Distinguish main-thread work from background-lane work (the bridge already knows both: `#openToolCalls`/`#agents` vs `#backgroundTasks`), analogous to the container quiet gate, so a `busy` with no live main-thread work and no recent main-thread frame past the frameless window reads as not-a-running-main-turn — WITHOUT reaping the session or its lanes, and WITHOUT false-positiving a genuinely long silent main-thread tool call (the BUG-033 guard). Touches the ARCH-001 authority (liveness.ts) and its conformance guard (scripts/verify-liveness-conformance.mjs) — high-stakes.

**Client.** Route a typed message to the server promptly (server holds+pushes) rather than holding it in `state.queue` until a `turn-end` that may never come; keep the queue's edit/batch UX (FEAT-031/BUG-129). Caption: say **"queued behind background work"**, not a bare queued marker. public/app.js carries 3 other tickets' uncommitted hunks — keep to own hunks.

**Do NOT bound the notification chain** — the session was dormant behind one quiet lane, not spinning. A silent-lane watchdog is a separate ticket if it earns its place.

## Verification bar

- Must-FAIL reproducing the strand before the fix (scripted fake-CLI seam CLAUDE_STATION_CLAUDE_BIN: a woken `init` with a live lane and no `result`, then a user send is refused/stranded; label synthetic).
- Non-vacuity: ordinary delivery with nothing pending unchanged; nothing dropped (in==out).
- Full lifecycle regression set (BUG-157/BUG-033/BUG-034/FEAT-065; verify-zombie-busy.mjs, verify-liveness-conformance.mjs).
- Independent clean-room pass afterwards (scripts/independent-verify.mjs / fresh-context agent) — high-stakes, regression-prone.

## Determination status

Discriminator settled (server-side, BUG-157 regression) with live reproductions. Fix NOT yet built — filed for the build with the design above so a rushed, unverifiable multi-surface edit to the most contested lifecycle code was not started under insufficient budget. Repro scripts: ~/scratch/repro-strand.mjs, ~/scratch/repro-woken.mjs.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-08-27 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-08-28 — build lane (round 1, class=fix)
- **Built all three parts (server files left UNSTAGED for the user to commit):**
  - **A — hold-not-throw (`src/server/agent-bridge.ts` `send()`, `src/server/index.ts` send ack).** A busy `send()` no longer throws; it prepends the briefing, pushes the text into the runtime `InputQueue` at send time (the CLI's own multi-turn channel), records it, and returns `{delivered:true, queued:true}`. The idle CLI runs it at the next boundary — for the stuck-woken-busy strand that is immediately, and the real `result` also clears the stuck `busy`. `index.ts` acks `{delivered, queued}` honestly. The nothing-pending fresh-turn path is byte-identical (`queued:false`).
  - **B — honest main-turn liveness (`src/server/liveness.ts`, `src/server/agent-bridge.ts`).** In `livenessOfBridge`'s `probe==='alive'` branch, a new gate (`mainTurnIdleBehindLane`) reports `running:false, live:true` when a live background lane is shielding the process AND the main thread has no work in flight AND has been main-frame-silent past the frameless window. Facts come from three OPTIONAL `BridgeLike` members (`hasLiveBackgroundLane()`, `hasMainThreadWork()`, `lastMainFrameAt`) — absent ⇒ historical "alive ⇒ running" (BUG-033 guard intact). The DECISION stays in `liveness.ts` (ARCH-001). The bridge tracks a separate `lastMainFrameAt` (main-thread frames only, NOT background-lane chatter) and `#openMainToolCalls` (main-thread tool calls, excluding `run_in_background` dispatches). `live:true` ⇒ the reaper never drops it; the running-snapshot `main` row disappears so the "main running Nmin" phantom clears via the client's poll.
  - **C — client routing + honesty (`public/app.js`).** New `idleBehindBackground()` reads the server's authoritative snapshot (`turn.running:false` + a background row). `submit()` routes a typed message straight to the server (which holds+pushes it — A) instead of stranding it in `state.queue`; `applySnapshot` flushes any pre-queued items during a strand (`deliverQueuedBehindBackground`); the queue caption reads **"queued behind background work"** rather than "Claude is working". Batch/edit UX for a genuinely-running turn is unchanged.
- **Verification (scratch scripts under `~/scratch/verify-bug159-*.mjs`):** Part A real server + fake CLI **7/7** (hold-not-throw, exactly-once in==out=3, idle unchanged); Part B must-FAIL via git-HEAD dual-import **12/12** (strand reads running pre-fix, not-running post-fix; BUG-033 silent-tool-call guard preserved; provably INERT for probe=`unknown`); Part B end-to-end real server + survival **7/7** (phantom gone, not reaped, lane row persists); Part C real headless-brave review **3/3** both themes (no phantom main row; honest caption; screenshots read).
- **Regression set:** `verify-liveness-conformance` **96/96** (incl. L4 regrowth guard), `verify-bug-157-woken-turn-and-revival` **12/12**, `verify-detach` **7/7**, `verify-queue` **15/15**, `verify-feat-065-delivery` load-bearing exactly-once (engine-log + on-disk store) PASS.
- **Pre-existing / not-mine (flagged for the independent pass):** `verify-zombie-busy` **35/39** — the 4 failures are Section E (Codex approval-blocked, probe `unknown`, reaped by the FRAMELESS backstop) which is provably outside this diff (the gate lives only in the `alive` branch; dual-import shows IDENTICAL pre/post verdicts for probe `unknown`; `lastFrameAt` bump + reap path untouched). `src/server/codex-native.ts` is dirty from the concurrent reorder lane. **regressed-from:** BUG-157 round 1 (containers got a ground-truth probe in round 4, direct sessions did not).
- **Independent clean-room verify pass WARRANTED** (session-lifecycle + regression-prone, contested code): confirm the strand must-FAIL on a clean HEAD, and confirm zombie-busy Section E reproduces without this diff.

### 2026-08-27 — independent verify lane
- **round 2, class=verify (adversarial):** **Verdict per part: A CONFIRMED · B BROKEN · C BROKEN (inherits B) · the two dismissals CONFIRMED.**

  **(i) Must-FAIL re-run, once** — `node ~/scratch/verify-bug159-liveness.mjs` → **12/12**, pre-fix `running:true` / post-fix `running:false` on the strand fixture. The claim is not already false. Everything below is new work.

  **Attack 1 — the two dismissed suites, MEASURED at clean HEAD (not argued).** A clean HEAD tree was materialised read-only (`git ls-tree`+`git show` per file, no git writes, node_modules symlinked) and both suites run there:
  - `verify-zombie-busy` at HEAD: **35/39**, failing set IDENTICAL to the current tree's — the 4 Section-E approval-blocked checks (`reaping zombie session … (frameless): no output … the SDK owns this child and exposes no pid`).
  - `verify-feat-065-delivery`: **32/35 at HEAD and 32/35 on the current tree, byte-identical failing names** (S3 bounded deny; S5 renders live; S5 exactly-once in the client DOM).
  **Both dismissals CONFIRMED — pre-existing, not caused by this diff.** These two runs used NO uncommitted work at all, so the concurrent lane's dirty `session-history.ts` / `codex-native.ts` cannot be confounding them.

  **(ii) Attack 2 — the gate's FALSE-NEGATIVE direction. BROKEN, two reproductions.** New harness `~/scratch/bug159v/attack-liveness.mjs` (real server, free port, scripted fake CLI via `CLAUDE_STATION_CLAUDE_BIN` — SYNTHETIC frames, survival armed so probe='alive', `FRAMELESS_MS=4000`). 10/10 of my checks fired, i.e. every predicted defect reproduced:

  - **S2 — the stale main clock beats the fresh turn.** `mainTurnIdleBehindLane` reads `session.lastMainFrameAt ?? session.turnStartedAt` — the stamp from the PREVIOUS turn's `result` wins over `turnStartedAt`, which `send()` has just set to now. Sequence: turn 1 ends behind a live lane → dormant past the window → **the user sends** (`ack {delivered:true, queued:false}`, `busy:true`, a real fresh turn). 2.6 s later the authority reports `running:false, kind:'idle'`, no `main` row, reason *"no main-thread frame for 9s"* — 9 s measured from the previous turn. The same turn reads `running:true` the moment the CLI's first frame lands, so this is a transient lie, not a design stance. Real shape: dormancy > `FRAMELESS_MS` behind a lane is the ticket's own scenario; the window is however long the CLI takes to first frame (hook, MCP init, backoff), which Orchard does not bound. Suggested repair: `Math.max(lastMainFrameAt ?? 0, turnStartedAt ?? 0)`.
  - **S3 — a genuinely running main turn declared idle.** Same run: the turn speaks, then goes frame-silent past the window with NO open main-thread tool call (`hasMainThreadWork()` false — the BUG-033 guard only covers an OPEN `tool_use`). Observed `busy:true, running:false, main row gone`, reason *"no main-thread frame for 7s"* — and then **the turn completed normally**, proving it was running throughout. A main turn can be frame-silent with no open tool call (API 429/529 backoff, long non-streamed generation, a slow prompt hook); the sibling-ticket datum that a live 7-minute call yields two frames then silence is the same failure family. The gate does not reap (`live:true` held), so this is an honesty defect, not data loss — but it is the phantom inverted, and success criterion 4 ("the indicator reflects real main-thread state") is not met in this direction.

  **(ii) Attack 5 — the client acts on B's error. BROKEN by inheritance.** The SHIPPED `idleBehindBackground()` was extracted from `public/app.js` and evaluated against the snapshot my S3 run actually observed (`{turn:{running:false}, running:[{row:'agent'}]}`) → **true** (`~/scratch/bug159v/attack-client.mjs`). So while a real turn runs the tab captions *"queued behind background work — the idle session delivers it at the next pause"*, and `deliverQueuedBehindBackground()` (guard `state.busy && idleBehindBackground()`, both true) ships the user's staged batch mid-turn and empties `state.queue`, taking the edit/discard affordance with it. Not destructive to delivery (see below), but it is the batch-at-the-next-pause contract broken without the user's say-so.

  **(ii) Attack 3 — exactly-once under a race. Part A CONFIRMED.** From inside S3's mis-declared-idle window: two sends in flight while the CLI was genuinely mid-turn, plus one fired to race the turn boundary, on top of the earlier fresh-turn send. Counted on the fake CLI's own stdin log: `{S2:1, A:1, B:1, C:1}` — **in==out==4, no duplicate, no drop**; the busy sends acked `{delivered:true, queued:true}`, the idle one `{queued:false}` (nothing-pending path unchanged). A boundary and a send-time push racing did not double-deliver.

  **Attack 4 — optional-member fallback.** The "has the clock but it is stale" hazard is real and is exactly S2. `#bgBornTasks` (the other half of the shield) was code-read: it is cleared per task id on any terminal frame (`task_updated` terminal / `task_notification`) and wholesale on any level frame, so the shield does not stick on after a lane finishes — blast radius stays "sessions with a genuinely live lane".

  **(iii) Could not test.** (a) A REAL claude CLI — every frame above is synthetic through the fake-CLI seam, so how often a real main turn is frame-silent past 600 s with no open tool call is unmeasured; S3's realism rests on the mechanism, not on a measured real turn. (b) Container sessions (different probe path) — direct/systemd-survival only. (c) The browser-side flush race (`deliverQueuedBehindBackground` vs `flushQueue` on `turn-end`) was code-read, not run in a browser: the flush removes items from `state.queue` synchronously before the ws send, so a duplicate needs a reentrant path I did not find — but that is a reading, not a measurement. (d) A third-party `BridgeLike` with only 2 of the 3 optional members. (e) Attribution note: the attack harness ran on the full dirty tree; the defect is emitted by this diff's own reason string from `liveness.ts`, and the two regression suites were run at clean HEAD, so the concurrent lane's dirty files are excluded as a cause of anything reported here.

  **Bar for a round 3:** S2 needs the max() of the two clocks (and arguably a rule that a turn opened by an explicit `send()` is never downgraded before its first frame); S3 needs a positive signal that the main thread is NOT working rather than the absence of one. Part A and the regression dismissals need no further work.

### 2026-09-07 — fix lane (round 3, class=fix)
- **Verdict: S2 and S3 are FIXED in the committed tree; verified with a real must-FAIL. No new code change was required — the fix is already present at HEAD (`d687709`).** Round 2 tested the round-1 build (unstaged); the round-3 repair was subsequently committed but never verified with a must-FAIL nor logged. This entry closes that gap.

- **The two round-3 repairs, confirmed present at HEAD and each doing exactly what round 2's bar asked:**
  - **S2 — `mainClock()` (src/server/liveness.ts:559-564)** returns `Math.max(frame ?? 0, start ?? 0)` (was `lastMainFrameAt ?? turnStartedAt`). A fresh turn's own `turnStartedAt` can no longer be out-aged by the previous turn's `result` frame stamp.
  - **S3 — `hasMainThreadWork()` (src/server/agent-bridge.ts:2544-2561)** now returns `true` when `#turnUserInitiated && this.busy` — a POSITIVE provenance signal, not the absence of an open tool call. `#turnUserInitiated` is set true at the three user-awaited turn opens (first prompt 1447; explicit send 1623; nudge 1617), set false on the self-woken `#markForegroundTurnLive` open (2889), and cleared at every `result` (3774). Only a SELF-WOKEN turn can now reach the silence gate; a user-awaited turn that goes momentarily frame-silent (API backoff, long non-streamed generation, a slow hook) stays running.

- **Must-FAIL, on the REAL code path round 2 attacked (probe='alive', isolation:'direct' + systemd survival; scripted fake-CLI seam `CLAUDE_STATION_CLAUDE_BIN`, SYNTHETIC frames labelled; free port, scratch dirs, kill-by-pid).** Harness `~/scratch/bug159v/verify-r3-direct.mjs`, same S2/S3/S4 scenario as round 2's `attack-liveness.mjs`, re-pointed to direct (see container note below), asserting the FIXED behavior positively.
  - **BROKEN leg** — the two fix lines temporarily reverted in place (`Math.max`→`frame ?? start`; the `#turnUserInitiated` line commented), then restored byte-for-byte (verified: no `MUSTFAIL` markers remain, `git diff src/server/liveness.ts` empty, no BUG-159 lines in the agent-bridge working diff): **both defects reproduced on real code** — S2 fresh turn (2.5 s old, pre-first-frame) read `running:false, kind:'idle'`, reason *"no main-thread frame for 9s"* (9 s = the PREVIOUS turn's dormancy, round 2's exact S2 signature); S3 user-awaited silent turn read `running:false`, reason *"…for 7s"* (round 2's exact S3 signature). Command: `B159_MODE=BROKEN node ~/scratch/bug159v/verify-r3-direct.mjs`.
  - **FIX leg** — HEAD as committed: **10/10** — S2 fresh pre-first-frame turn reads `running:true` (`rows:["main","agent"]`); S3 user-awaited turn frame-silent 5 s with no open main tool call STAYS `running:true`; S4 exactly-once under send-time push held (interject×2 + a boundary racer + the fresh-turn send → `{S2:1,A:1,B:1,C:1}`, in==out, no dup/drop); the nothing-pending idle send is unchanged (`queued:false`). Command: `node ~/scratch/bug159v/verify-r3-direct.mjs`.

- **Non-vacuity / Part A unchanged:** the idle-nothing-pending send still acks `{queued:false}`; the busy sends ack `{delivered:true, queued:true}`; dormant-behind-a-live-lane still reads not-running by design.

- **Regression set — nothing attributable to BUG-159; two independent failures traced to the CONCURRENT sibling lanes' uncommitted work, one to the new project default:**
  - `verify-liveness-conformance` **86/88**. L4 (`no ad-hoc liveness check outside the authority`) fails on `const isOwnerLive` in `src/server/runtime/claude-runtime.ts` — that symbol is ABSENT from HEAD (`git show HEAD:… | grep -c isOwnerLive` → 0); it is the FEAT-129/130 advisory-file-lock lane's uncommitted addition, not BUG-159. L2b is a real-runtime PRECONDITION (a turn started then silent) sensitive to the container default; not a BUG-159 assertion.
  - `verify-zombie-busy` **FATAL** at scenario A on `claudePid:null` — the session provisioned as a CONTAINER (no host pid) because the project default is now container (FEAT-131 sibling lane); the test assumes direct isolation. Pre-existing to BUG-159 and outside its diff.
  - `verify-bug-157-woken-turn-and-revival` exceeds 260 s (heavy real-runtime suite, slowed by the container default) — did not complete in budget; the BUG-159 code it exercises (`mainTurnIdleBehindLane`, the woken-turn `busy` toggle) is proven by the must-FAIL above. Flag for the independent pass.
  - The fixer's dual-import `~/scratch/verify-bug159-liveness.mjs` now reads **11/12**: its "MUST-FAIL pre-fix" leg imports git-HEAD as "pre-fix", but HEAD now CONTAINS the fix, so that leg correctly reads `running:false` and the stale assertion fails. Expected artefact of the fix being committed, not a regression.

- **Container-default interaction (FEAT-131) — flagged, NOT expanded into here.** The honest-main-turn gate lives only in `livenessOfBridge`'s `probe==='alive'` branch, which is the incident's shape (direct session, systemd survival keeps the process alive). Container sessions have `probe='unknown'` and fall to the frameless backstop; for the ticket's own QUIET-lane scenario that backstop clears a stuck `busy` via silence, so containers self-heal there. A NOISY lane refreshing `lastFrameAt` could still keep a container phantom running, but that is a different (spinning) shape the ticket explicitly deferred, and it predates this fix. Part A (hold-not-throw delivery) is runtime-agnostic and protects both isolations. Recommend FEAT-131 verify that its default change does not regress these direct-assuming lifecycle suites, or a new ticket to give container sessions the same main-turn gate — the orchestrator's call.

- **Independent clean-room pass WARRANTED** (session-lifecycle, regression-prone, contested code): confirm the must-FAIL reproduces both S2 and S3 on a freshly-materialised clean HEAD, and separately confirm the three regression failures above are sibling/default-caused and not BUG-159. `scripts/verify-bug-157-woken-turn-and-revival.mjs` should be run to completion with a longer budget.

- **Files changed: NONE in the repo** (the fix is already committed at HEAD; my temporary in-place reverts were restored byte-for-byte and verified clean). Only this Activity-log entry (append-only, sanctioned) is added. Verification harness lives at `~/scratch/bug159v/verify-r3-direct.mjs` (outside the repo).

### 2026-09-07 — fix lane (round 4, class=fix)
- **Verdict: the hypothesis is CONFIRMED and the gap is CLOSED. The honest-main-turn gate now also runs on the CONTAINER / no-pid path (`probe==='unknown'`), which became the DEFAULT runtime (FEAT-131). Containers were NOT structurally immune — round 3's "self-heal" only covers the QUIET-lane case; a NOISY lane keeps a container phantom running, exactly as round 3 predicted. One file changed: `src/server/liveness.ts` (UNSTAGED for the user to commit).**

- **Root of the gap (verified in code, not argued):** the gate's three facts — `hasLiveBackgroundLane()`, `hasMainThreadWork()`, `mainClock()` (`lastMainFrameAt`/`turnStartedAt`) — are ALL runtime-agnostic: set from generic frame processing (`agent-bridge.ts` 3503/3516 bump `lastFrameAt` on every frame but `lastMainFrameAt` only on a main-thread frame). The ONLY thing that differed was `processProbe()`: a container returns `'unknown'` (no host pid; `agent-bridge.ts` 2512-2523), and `livenessOfBridge`'s `probe==='alive'` gate was never consulted there. The reason it was not applied to the container path is that the incident happened on a DIRECT session — not container immunity. **Container is now the default, so the default mode was the unprotected one.**

- **The container-path POSITIVE liveness signal (the requirement):** the RECENT FRAME itself. Reaching the gate means the frameless backstop above did NOT fire (`silentMs <= FRAMELESS_MS`), so SOMETHING emitted a frame within the window → the broker/CLI is up. The gate additionally requires that frame's source be a LIVE background lane, the main thread to have NO work in flight, and the main clock past the window — every condition POSITIVE evidence, not inferred from absence (round 2's failure, not repeated). Placed AFTER the frameless return, so it only converts the fall-through `running:true` phantom → `running:false, live:true` and leaves the frameless refuse semantics (BUG-022, `live:false`) untouched: a QUIET-lane container still self-heals exactly as before.

- **Change:** `src/server/liveness.ts` — in `livenessOfBridge`, after the `probe==='unknown'` frameless backstop and before the final `running:true` fall-through, call the SAME `mainTurnIdleBehindLane(session, now)` gate and return `{state:'unknown', running:false, live:true, kind:'idle', reason:'the main thread is idle — kept alive by a live background lane, not a running turn'}`. Also updated the authority's rung-5 order-comment for honesty. No new helper, no new ad-hoc predicate (L4 clean); the DECISION stays in the authority (ARCH-001). `mainTurnIdleBehindLane`/`mainClock` reused unchanged.

- **Must-FAIL — harm class SILENT LOSS, proven BEFORE and AFTER on real code (gate temporarily reverted in place via `if (false /*MUSTFAIL-R4*/ && …)`, then restored byte-for-byte; `grep -c MUSTFAIL` → 0, `git diff --stat` shows only `liveness.ts`):**
  - **Unit, container-shaped bridge (`~/scratch/bug159v/verify-r4-container-unit.ts`, real `livenessOfBridge`, `processProbe()→'unknown'` with `containerName`):** BROKEN 6/7 — the phantom reads `running:true, kind:'ok', reason:"last frame 1s ago"`. FIX 7/7 — reads `running:false, live:true, kind:'idle'`. Non-regression PASS both legs: genuine main turn (`hasMainThreadWork`) stays running; no-lane (no shield) stays running; streaming main frame stays running; QUIET lane (stale `lastFrameAt`) still hits the frameless backstop `live:false`.
  - **e2e, full stack, real server (`~/scratch/bug159v/verify-r4-container-e2e.mjs`, `CLAUDE_STATION_SURVIVE=0` → the IDENTICAL `probe==='unknown'` branch a container hits; SYNTHETIC frames via `CLAUDE_STATION_CLAUDE_BIN`; free port, scratch dirs, kill-by-pid).** Phantom recipe: dispatch a lane, end the turn, then the CLI self-wakes a fresh `init` (busy stuck true, `#turnUserInitiated` false) and chatters the lane every 1s (refreshes `lastFrameAt`, never `lastMainFrameAt`). The strand is modeled as the SHIPPED client decides it (`idleBehindBackground()` @ public/app.js:6757, read read-only): send the message ONLY if `snap.turn.running===false && a non-main row`. **BROKEN 7/7 (defect reproduced): `/running` snapshot reads `turn.running:true, reason:"last frame 1s ago"`, rows `["main","agent"]` (phantom main row present), the client predicate STRANDS, the message reaches the CLI 0 times.** **FIX 7/7: `turn.running:false, kind:'idle'`, rows `["agent"]` (main row gone), the client predicate DELIVERS, the message reaches the CLI exactly once.** Real commands, real server, real `/api/health` + `/running` output.

- **Non-regression — the DIRECT path (round-3) re-run: `node ~/scratch/bug159v/verify-r3-direct.mjs` → 10/10** (S2 fresh pre-first-frame turn running; S3 user-awaited silent turn stays running; S4 exactly-once in==out). The `probe==='alive'` branch is untouched.

- **Gate + suites:** `npm run gate` → **PASS (exit 0)** (leak-gate + typecheck). `verify-liveness-conformance` **86/88** — the two failures are the pre-existing ones the dispatch flagged and are NOT in `liveness.ts`: L4 `isOwnerLive` in `runtime/claude-runtime.ts` (absent from HEAD, `git show HEAD:… | grep -c isOwnerLive` → 0 — a sibling FEAT-129/130 lane's uncommitted symbol) and L2b PRECONDITION (a real-runtime turn-then-silent precondition, container-default slowdown). **My change makes neither better nor worse** (different file / precondition).

- **The other flagged pre-existing failures (`verify-zombie-busy` FATAL on `claudePid:null`; `verify-bug-157-woken` >260s budget) — reasoned INERT, not re-run (per "do not chase them"):** my gate sits AFTER the frameless return and fires only when `hasLiveBackgroundLane()` is true; zombie / Section-E (Codex approval-blocked) scenarios have no live lane and their FATAL is at container provisioning, before liveness is consulted. So the container-default change, not this diff, owns those.

- **Independent clean-room pass WARRANTED** (session-lifecycle, ARCH-001 authority, regression-prone): confirm the container must-FAIL reproduces on a freshly-materialised clean HEAD + this one-file diff, and that the direct path (round-3 10/10) is unregressed. `scripts/independent-verify.mjs` / a fresh-context agent.

- **Files changed: `src/server/liveness.ts` (UNSTAGED — the user commits).** Harnesses (outside the repo): `~/scratch/bug159v/verify-r4-container-unit.ts`, `~/scratch/bug159v/verify-r4-container-e2e.mjs`; plus the round-3 `verify-r3-direct.mjs` re-run for the direct anti-regression. This Activity-log entry (append-only) is the only doc change.

### 2026-09-29 — independent clean-room verify (round 1, class=verify) — VERDICT: BROKEN (VALID)
- **Requirement handed to the verifier (plain terms, no fixer prose):** (A) a user send while a background lane is alive must be held server-side and pushed into the runtime input queue at send time, delivered exactly once (in==out, no dup/drop, idle-nothing-pending unchanged); (B) a session merely idle behind a live background lane must NOT report the MAIN turn as running — on BOTH the direct `probe='alive'` and container `probe='unknown'` paths, `running:false kind:idle live:true` without reaping the session or its lanes — while a genuinely-running user-awaited turn that goes frame-silent (incl. a fresh interjected turn before its first frame) must STAY `running:true`.
- **Strategy: CARRIER-TREE.** The BUG-159 fix commits (`dc1f4ea` rounds 1–3, plus the round-4 container gate) predate `src/server/seed-sources.mjs` (added `ca672b9`), so a clean room checked out at those revisions REFUSES to boot. Used a recent bootable commit `b11e71f` as `--range` head — it carries `seed-sources.mjs` and the full shipped BUG-159 code (`turnUserInitiated` ×8, `mainClock` ×5, the container gate reason string ×2, all verified present at `b11e71f`) — and told the verifier in the requirement that the shown diff is a boot carrier, NOT the change under test: attack `liveness.ts`/`agent-bridge.ts`/`index.ts` directly and re-run the supplied authority suite (fake-CLI seam, no real model needed).
- **Command (tilde form):** `CLAUDE_CONFIG_DIR=<grey-account> node scripts/independent-verify.mjs --repo ~/projects/orchard --range b11e71f --requirement @<req> --run "node scripts/verify-liveness-conformance.mjs" --run "node scripts/verify-zombie-busy.mjs" --test-file scripts/verify-liveness-conformance.mjs --author-provider anthropic --provider anthropic --timeout-min 20 --verdict-out <verdict>`
- **Verdict: BROKEN, VALID** (`--check-only` re-confirms VALID; harness-composed, exit 1). Two ADVERSARIAL findings attributable to BUG-159's OWN shipped code, both cited to recorded run `ed246c3f4227` (`adv-interject.mjs`, uncovered by the supplied suite):
  - **FINDING (S3 regression, interject path):** `send()` sets `#turnUserInitiated=true`, but the self-woken turn's `result` resets it to false (`agent-bridge.ts:3904`) AND the interjected turn's `init` → `#markForegroundTurnLive` resets it to false again (`agent-bridge.ts:2997`). So an INTERJECTED, genuinely user-awaited main turn is treated as self-woken: once main-silent past the frameless window behind a noisy lane it reads `running:false kind:idle` (`liveness.ts:703`) and the "main" row vanishes WHILE THE USER WAITS on the reply — a re-appearance of the S2/S3 false-negative the ticket's own criterion 4 forbids, on a path the round-3/4 fixtures never drove.
  - **FINDING (container QUIET-lane reap):** on the no-pid (`probe='unknown'`) path with a stuck self-woken busy behind a QUIET live lane, the frameless rung (`liveness.ts:673`) fires BEFORE the honest-main-turn gate and returns `kind:frameless, live:false`; `sweepZombieSessions` reaps on `live:false` (`agent-bridge.ts:4697`), so a session whose background lane is still LIVE becomes reapable — contrary to the requirement's "WITHOUT reaping the session or its lanes." (Round 4 asserted a QUIET-lane container "self-heals exactly as before"; the verifier shows self-heal here means reaping a still-live-lane session.)
- **FIXER-TEST re-run (`verify-liveness-conformance` run `3c5b051c4bc4`, exit 1, 86/88):** the two failures are NOT BUG-159's and were already flagged by round 4 — **L4 regrowth guard** trips on `pidAlive`/`process.kill(pid,0)` in `lanes.ts` and `isOwnerLive` in `runtime/claude-runtime.ts` (sibling FEAT-129/130 advisory-lock code that shipped in the tree), and **L2b PRECONDITION** is environmental (the Codex fake emitted no session-init in the room). Neither lives in `liveness.ts`. Part-A delivery (hold-not-throw + push at send time, ack `{delivered:true,queued:true}`) was CONFIRMED by the verifier's own setup checks (interject accepted, pushed once); `verify-zombie-busy` was UNTESTED (both attempts lost to a transient vrun recorder-unavailable).
- **Could-not-test (verifier's own list, carried forward as the round-2 work queue):** the direct `probe='alive'` path with a real systemd survival handle (only the no-pid path was driven on a prototype-patched runtime); exactly-once across a REAL CLI InputQueue under a boundary/send race (only the send-time push was observed, SDK delivery stubbed); the `index.ts` WebSocket send-ack + idle-send non-vacuity end-to-end.
- **Status: STAYS OPEN.** BROKEN via a genuine clean room → not VERIFIED. Handoff for a round-2 fix: (1) preserve user-awaited provenance across an interject — an interjected turn opened while a `#turnUserInitiated`-flagged send is pending must NOT be downgraded before its first frame (the `result`/`init` resets clobber it); (2) reorder or guard so a container QUIET-lane-shielded session is NOT reaped while `hasLiveBackgroundLane()` is true (the frameless rung must not win over the honest gate when a lane is genuinely live). **regressed-from:** BUG-157 round 1 (the self-woken `busy` this gate exists to tame). High-stakes (session-lifecycle, ARCH-001 authority) — a round-2 fix again warrants an independent pass.
- **Verified-by:** dispatch anthropic run 0a58170e-900a-4197-890f-e2dbd8630f4a (clean-room, `scripts/independent-verify.mjs`; grey account, SAME-provider fallback — decorrelation reduced; carrier-tree head `b11e71f`) — VERDICT: BROKEN

### 2026-09-29 — fix lane (round 5, class=fix) — VERDICT: FIXED (proven in a clean HEAD room), BLOCKED on a live collision for the working-tree commit
- **Both round-1-verify findings reproduced with my own commands FIRST, then fixed. Root design, not another guard (WA §N): rounds 3/4 already treated main-turn provenance as one mutable flag and the container gate as a late rung; the verifier found both models break at a boundary. This round makes provenance SURVIVE the interject boundary and makes a live-lane the positive evidence that OUTRANKS frame-silence.**

- **Invariant (two clauses, one per finding):** (1) *A turn's user-awaited provenance survives the interject boundary* — a `send()` while busy latches `#pendingUserInput`, and the turn that CONSUMES the interject restores `#turnUserInitiated` at its own `init`, so neither the prior turn's `result` nor the interject `init` (both of which reset the flag) can strand a genuinely user-awaited turn as self-woken. (2) *On the no-pid container path a genuinely live background lane is positive evidence that outranks frame-silence* — the honest-main-turn gate (`mainTurnIdleBehindLane`) is consulted BEFORE the frameless reaper rung, so a QUIET-lane-shielded session reads `live:true` (never reaped) while a truly dead, unshielded container still falls through to `frameless`/`live:false`.

- **Finding 1 (interject S3 regression) — REPRODUCED (must-FAIL-before), full-stack, real server + `probe='alive'` direct/systemd path.** Harness `~/scratch/bug159v/verify-r5-interject.mjs` (real server, fake-CLI seam `CLAUDE_STATION_CLAUDE_BIN`, SYNTHETIC frames, free port, scratch dirs, kill-by-pid; 3 serial turns: dispatch-lane → ordinary user turn → INTERJECT turn). On the working tree: after the ordinary turn's `result` + the interject `init`, the genuinely user-awaited interject turn (still `busy:true`) reads `turn.running:false, kind:idle`, the **"main" row vanished**, reason *"the main thread is idle … no main-thread frame for 6s"* — the S3 false-negative on the interject path, criterion-4 violation. Command: `node ~/scratch/bug159v/verify-r5-interject.mjs` (default BROKEN mode) → 9/9, defect reproduced. Cause confirmed in code: `send()` sets `#turnUserInitiated=true`, then `result` (`agent-bridge.ts` case 'result') resets it false, then the interject turn's `init`→`#markForegroundTurnLive` resets it false again.

- **Finding 2 (container QUIET-lane reap) — REPRODUCED (must-FAIL-before), unit-level against the REAL authority.** The shipped round-4 unit `~/scratch/bug159v/verify-r4-container-unit.ts` case D shows a QUIET-lane container **with a live lane** returns `{running:false, live:false, kind:frameless}`; `sweepZombieSessions` reaps any busy session with `live:false` (`agent-bridge.ts` `sweepZombieSessions`), so a session whose background lane is still LIVE is reapable — contrary to "WITHOUT reaping the session or its lanes." The frameless rung fires BEFORE the round-4 gate on the `probe==='unknown'` path.

- **The fix (two files, HEAD-anchored; full patch `~/scratch/bug159v/round5-fix.patch`):**
  - **`src/server/liveness.ts`** — REORDER on the `probe==='unknown'` fall-through: move the existing `mainTurnIdleBehindLane` gate ABOVE the `if (FRAMELESS_MS>0 && silentMs>FRAMELESS_MS)` frameless rung (no new logic; the gate's own conditions — live lane + `!hasMainThreadWork()` + main clock past window — are all positive evidence). Round-4 comment rewritten to match.
  - **`src/server/agent-bridge.ts`** — new field `#pendingUserInput=false`; busy `send()` sets it true (alongside the existing `#turnUserInitiated=true`); `#markForegroundTurnLive()` now consumes it: `if (#pendingUserInput){ #turnUserInitiated=true; #pendingUserInput=false } else { #turnUserInitiated=false }`; belt-and-braces reset on the resume path. The idle-send path is untouched (it sets `busy` before its `init`, so `#markForegroundTurnLive` early-returns).

- **PASS-after — proven in a clean HEAD room (`git archive HEAD` → `/tmp`, node_modules symlinked; NO foreign FEAT-154 edits present), with the two hunks applied:**
  - Finding 1: `B159_ROOT=<room> B159_MODE=FIX node ~/scratch/bug159v/verify-r5-interject.mjs` → **9/9** — the interject turn STAYS `running:true`, `rows:["main","agent"]`, `kind:ok` while frame-silent behind the live lane. Idle-send turn unaffected (running throughout).
  - Finding 2: `CLAUDE_STATION_FRAMELESS_MS=4000 npx tsx ~/scratch/bug159v/verify-r5-f2-container-reap-unit.ts` (imports the room's real `livenessOfBridge`) → **5/5** — QUIET-lane-live-lane container now `{running:false, live:true, kind:idle}` (NOT reaped); NOISY-lane phantom still downgraded+live; genuine main turn stays running; **no live lane + total silence still `frameless`/`live:false` (a truly dead unshielded container still reaps)**; open main tool call (BUG-033) unchanged (`frameless`, gate not consulted).
  - Anti-regression: a genuinely SELF-WOKEN turn stays downgradable — the `#markForegroundTurnLive` else-branch is byte-identical to pre-fix behavior when no interject is pending (proven by the F2 unit's `mainWork:false` NOISY leg → still `running:false`).

- **Regression suite:** `node scripts/verify-liveness-conformance.mjs` in the room → **86/88** — the two failures are PRE-EXISTING at clean HEAD and in files this diff does NOT touch: **L4** trips on `pidAlive`/`process.kill(pid,0)` in `lanes.ts` and `isOwnerLive` in `runtime/claude-runtime.ts` (FEAT-129/130 advisory-lock code now at HEAD), and **L2b** is an environmental precondition. Rounds 3/4 flagged both. My change adds NO ad-hoc liveness check (the DECISION stays in `liveness.ts`/ARCH-001). `npx tsc --noEmit` in the room → **exit 0** (both hunks compile).

- **BLOCKED — collision on BOTH fix files.** `src/server/liveness.ts` and `src/server/agent-bridge.ts` carry another lane's LIVE uncommitted edits (FEAT-154: `hasLiveBackgroundAgent`, the `working` field, the `livenessOfBridge`/`livenessOfBridgeCore` wrapper split; `agent-bridge.ts`'s uncommitted insert count grew mid-session, i.e. the sibling lane is actively writing it). Per the dispatch collision rule I did NOT edit the working tree — applying my hunks would race the sibling lane's git index. **To commit: apply `~/scratch/bug159v/round5-fix.patch` to the working tree once FEAT-154's edits settle** (the hunks are textually disjoint from FEAT-154's — different regions of both files — so it should apply cleanly; verify no overlap at apply time).

- **Files that WOULD change: `src/server/liveness.ts`, `src/server/agent-bridge.ts` (patch in `~/scratch/bug159v/round5-fix.patch`; NOT applied to the working tree — collision).** Harnesses (outside the repo): `~/scratch/bug159v/verify-r5-interject.mjs`, `~/scratch/bug159v/verify-r5-f2-container-reap-unit.ts`. This Activity-log entry (append-only) is the only in-repo change from this lane.

- **regressed-from:** BUG-157 round 1 (the self-woken `busy` this gate exists to tame). **Independent clean-room pass WARRANTED** (session-lifecycle, ARCH-001 authority, regression-prone): after the patch is applied, confirm both findings must-FAIL on a freshly-materialised clean HEAD without the patch and PASS with it, and re-run `verify-liveness-conformance` + `verify-zombie-busy` (the latter was untested by round-1 verify) + the direct-path `verify-r3-direct.mjs`.

### 2026-11-11 — fix lane (round 6, class=fix) — NEW incident: a turn ending on an API-error frame pins the broker "working" forever

- **Verdict: hypothesis CONFIRMED and FIXED. A NEW root cause, in a DIFFERENT file from rounds 1–5 (`src/server/session-host.mjs`, the broker/host layer — not `liveness.ts`/`agent-bridge.ts`). The broker's `midTurn` was ONE-SIDED: opened by any foreground frame, closed ONLY by a `result`. A turn that ends on an API-error frame emits NO `result`, so `midTurn` stayed true forever, the server derived `busy:true` (index.ts snapshot), and the session read "working" with a blocked composer until a service restart.**

- **Root cause — `src/server/session-host.mjs`, `onStreamJsonLine` turn-boundary chain (the `else` catch-all at the old line 503).** A foreground `assistant` frame the SDK emits when the turn errors out at the API (top-level `error: SDKAssistantMessageError` — `authentication_failed`, `rate_limit`, `overloaded`, …; the transcript form also carries `isApiErrorMessage:true`) is turn-terminal but was NOT recognised: it fell to `else → state.midTurn = true` and nothing cleared it. Confirmed against the REAL live transcript `c8d394b5-…`: its final frame (2026-11-11T10:29:27Z) is exactly this — `error:"authentication_failed", isApiErrorMessage:true, model:"<synthetic>"`, no `result` after. Measured across that whole transcript: **69 terminal error frames (`authentication_failed` + `rate_limit`), every one carrying BOTH fields; 2001 normal assistant frames, every one with `error` ABSENT** — a clean discriminator, zero false positives. The earlier 68 errors recovered (a later turn's `result` cleared `midTurn`); the 69th stuck because no further turn came.

- **Fix (ONE file, structural, UNSTAGED for the user): `src/server/session-host.mjs`.** The turn-end branch now fires on BOTH terminal signals the CLI can emit — `m.type === 'result' || isForegroundTurnError(m)` — where `isForegroundTurnError(m) = m.type === 'assistant' && (m.isApiErrorMessage === true || typeof m.error === 'string')`. It reuses the identical close (`midTurn=false`, clear `midTurnCommitWaitSince`, release a pending reap's drain commit). This is turn-end **by construction** for ANY surfaced API error, not a special case for auth. Background-lane error frames carry `parent_tool_use_id` and are caught by the pre-existing `isBackgroundLaneFrame` guard first, so a sub-agent's API error never closes the foreground turn. `api_retry` is a `type:'system'` frame (not an assistant error) and is untouched — a retried turn still reads busy.

- **Must-FAIL + anti-regression — REAL code path, REAL frame. `scripts/verify-bug159-autherror-strand.mjs` (new, in-repo regression guard).** Each scenario boots the ACTUAL broker (`session-host.mjs`) as a subprocess with a fake CLI on the `command` seam (no model/account/network; free socket, OS tmp, killed by pid) and reads the broker's own status file. Fixture [1] is the live incident's exact tail (`init → content → the real auth-error frame`, no result).
  - **must-FAIL (fix reverted in place, then restored byte-for-byte):** `[1] midTurn=true` (stuck, `midTurnSince` set — the phantom), `[2] rate_limit` also stuck. `3 CHECK(S) FAILED`.
  - **PASS (HEAD + fix):** `[1]` auth-error → `midTurn=false, midTurnSince=null`; `[2]` rate_limit → `false`; `[3]` normal `result` still closes; `[4]` NON-VACUITY — a content frame with no result still reads `midTurn=true` (close is not over-eager); `[5]` a BACKGROUND-lane error frame leaves the foreground turn busy. `ALL PASS`. Command: `node scripts/verify-bug159-autherror-strand.mjs`.
- **Gate:** `npm run gate` → **PASS (exit 0)** (leak-gate + typecheck).
- **Not run (environmental, NOT my change):** `verify-bug-074-ghost-drain` and the other session-host suites seed a REAL haiku turn ("seed turn never started" in this lane — no reachable model), so they could not run here; flag for the independent pass. My change is covered by the real-broker subprocess test above plus scenarios [3]/[4]/[5] as its anti-regression.

- **LIVE instance `c8d394b5` (host `h-mvnxe6jt-c9ib1z`, broker pid 3183391 / CLI 3183399) — remedy WITHOUT restart, WITHOUT losing history, WITHOUT touching `bmitccj6s`.** Read from ground truth (host status + `ps`): both processes alive on the OLD (pre-fix) code; `state:draining` but `acceptingInput:true`, `stdinEnded` unset — **the CLI's stdin is still OPEN**; the drain is parked because `backgroundLive:1` (the BUG-044 lifetime gate holds EOF while `bmitccj6s` lives), so nothing EOFs the CLI. The CLI is `--resume=c8d394b5` (full transcript history). The code fix does NOT reach this host (it runs old code), and a service restart would respawn the broker and so KILL `bmitccj6s` — do NOT restart; it is neither needed nor safe here.
  - **What unsticks it:** the OLD broker still clears `midTurn` on a real `result`. The user has re-authenticated, so delivering ONE message to the still-open stdin runs a real turn whose `result` self-heals the stuck `midTurn`. The server's shipped hold-not-throw send (`agent-bridge.ts:2460`, a busy `send()` pushes the text into the runtime InputQueue at send time → the broker socket → the CLI stdin, `{delivered:true, queued:true}`) is exactly that path — it works WHILE `busy:true`, so the blocked composer is bypassed via the session's send/interject (force-send) affordance. There is no live foreground turn to interrupt (it errored 3h ago) and a foreground interrupt does not stop a `run_in_background` task, so this does not disturb `bmitccj6s`. Once that turn's `result` lands, `midTurn→false`, "working" clears, the composer unblocks, history intact.
  - **Not executed by this lane** (it is the user's real session; a send consumes their input — the user/orchestrator performs it). Preconditions verified from ground truth; the Part-A send path is shipped at HEAD but was not driven against this specific `draining`+`responder:none` host.

- **regressed-from:** the one-sided `midTurn` (opened by frames, closed only by `result`) predates the liveness work of rounds 1–5; BUG-187 H9 refined the `else`/`system` handling of this same chain but never added the error-frame close. Not a regression from a BUG-159 round — a pre-existing gap the same ticket's "a turn that ends without a terminal signal sticks busy" theme now closes for the broker layer.

- **Independent clean-room pass WARRANTED** (session-lifecycle, broker turn-boundary, high-stakes): confirm `verify-bug159-autherror-strand.mjs` must-FAILs on a freshly-materialised clean HEAD without the one-line fix and PASSes with it, and run the real-haiku session-host suites (`verify-bug-074`, `verify-bug-044`, `verify-bug-187`, `verify-feat-065-delivery`) to completion in an environment with a reachable model.

- **Files changed: `src/server/session-host.mjs` (fix, UNSTAGED), `scripts/verify-bug159-autherror-strand.mjs` (new regression test, UNSTAGED).** This Activity-log entry (append-only) is the only ticket change.

### 2026-11-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 1791f15b-5377-4fc1-a4eb-a44b409dad02 — VERDICT: BROKEN — mixed-state candidate 3997670fb9eb. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-11 — design-review + fix lane (round 7, class=plan+review) — VERDICT: round 6's premise REFUTED; REDESIGNED (turn end = CLI-emitted signals only)
- **Hypothesis settled from evidence — API-error frames are NOT always terminal, and terminal ones DO get a `result`.**
  - *Transcripts (source: all 1821 main transcripts under `~/.claude/projects` carrying an API-error frame; scanner `/tmp/b159r7/scan2.mjs`):* 2072 foreground error frames. Followed by more foreground assistant/tool frames in the SAME turn: **4** (server_error "mid-response" ×2 on 2.1.220/2.1.261; invalid_request ×2 on 2.1.158). Otherwise turn-end marker 23, next user/meta input 259, EOF 1786. By kind: rate_limit 1995, authentication_failed 44, server_error 16, invalid_request 8, model_not_found 6, unknown 2, oauth_org_not_allowed 1. Transcripts never record `result`, so they cannot show whether one followed. Round 6 inferred "no result" from them.
  - *Real CLI stdout (source: the broker's own binary, 2.1.281, broker flags, local fake Messages API; driver `/tmp/b159r7/cli/drive.mjs`; captures `/tmp/b159cli-*/frames.json`):* a `result` (is_error:true) follows the error frame within 1–2 ms in **every** terminal case driven: api-key 401, OAuth-token 401, expired stored OAuth (the live incident's exact text "Failed to authenticate: OAuth session expired and could not be refreshed"), and 429. A mid-stream server error after a yielded tool_use is **non-terminal**: the tool runs, the turn continues, and `result` comes at the end. Under round-6 logic that turn reads busy `-B-B-`, which is the verifier's window on real frames. The CLI code confirms it: a partial response is finalized with stop_reason tool_use, and the loop continues. A `max_output_tokens` error frame with a continue path also exists.
  - *Broker stdout log:* none exists. The live stdout cannot be recovered.
  - *Live session:* the CLI's own registry (`claude-accounts/5a23…/sessions/3183399.json`) reads `status:"idle"` at 10:29:27.382. The broker set `midTurn` true at .383. Whether that session got no `result`, or got one and a later frame re-opened the turn, cannot be told from the evidence.
- **Disposition: REDESIGN.** (1) RESCOPE loses because non-terminal error frames occur in real transcripts and on real stdout. (3) KEEP PATCHING loses because it needs a case list (error kind × open tool_use × max-tokens recovery), and it still would not cover the live strand, whose terminal error got its `result`.
  - **Turn END** is now one of two signals the CLI itself emits: `result`, or `system/session_state_changed` state `idle`. The broker spawns the CLI with `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`. Measured on 2.1.281: `idle` comes right after the result, including with a live background bash. With a background AGENT it comes late (BUG-187 A17), so `running` never opens a turn.
  - An API-error frame is ordinary turn activity.
  - **Turn OPEN** is an allow-list: assistant, user, stream_event, tool_progress. It is not a catch-all, so rate_limit_event, auth_status, prompt_suggestion and unknown types can never re-pin busy.
  - New field `midTurnOpenedBy` in the status file.
- **Critique.** OpenAI's quota was spent (dispatch failed `[quota-window]`), so one Claude Plan subagent served as critic. Verdict: SOUND-WITH-CHANGES. Adopted: (A) an idle gate: after `idle`, an activity frame cannot open a turn until `running`. This covers the live re-opener whatever it was; the real woken turn emits `running` first, which test H2 pins. (B) `midTurnOpenedBy`. Recorded, NOT done: (C) `system/init` force-closing at every turn start, plus system-only stretches (api_retry backoff, hooks) reading not-busy. Both predate this change; a separate ticket is needed.
- **Files:**
  - `src/server/session-host.mjs` (round-6 close reverted, redesign applied).
  - `scripts/verify-bug159-turn-end.mjs` (new; replaces round 6's `scripts/verify-bug159-autherror-strand.mjs`, which asserted the refuted premise and was deleted).
  - `scripts/fixtures/bug-159/real-cli-2.1.281-frames.json` (real stdout frames).
- **Verification:**
  - `node scripts/verify-bug159-turn-end.mjs` → **17/17 PASS**. It polls the status file every 5 ms, so a transient window would be seen.
  - Must-FAIL: a synthesized round-6 broker (HEAD plus the round-6 hunk) passes 10/17 and fails 7, including [A]/[A2] `-B-B-`. HEAD passes 11/17 and fails 6. Command: `B159_HOST=/tmp/b159r7/room/{r6,head}/session-host.mjs node scripts/verify-bug159-turn-end.mjs`.
  - C/C2/D/H are SYNTHETIC ORDERINGS of real frames, and are labelled so.
  - `verify-bug-187-responderless-cli` (fake arms) 104/104. `verify-feat-064-drain-truth` broker sections S1–S2 8/8; S3 FATAL at session start (memory symlink ENOENT, environmental).
  - `verify-bug-072` FATAL at the same start step (environmental).
  - `npm run gate` exit 0.
- **Live session `c8d394b5` — "send one message" is NOT supported by code.**
  - Its host runs the old broker, has `responder:none`, and is a draining survivor.
  - Delivery into a survivor requires `midTurn===false` (`survivorAdmits`, `src/server/survivor-delivery.ts:110`), and forced rows go through the same gate.
  - The only busy-send UI is the queued row's **"Interrupt & send"** button (`public/app.js:15680` → `forceSend` → outbox `interrupt:true`). Its server side (`index.ts:6948`) interrupts only an attached in-process bridge that is busy, and returns null when there is none.
  - So by code reading, neither Send nor Interrupt & send reaches this host while `midTurn` is stuck. Not driven live.
  - Non-destructive exit: the broker commits its drain when background task `bmitccj6s` ends. The next send then resumes the session.
  - Ending it sooner (stop that task, or restart) kills `bmitccj6s`. That is the user's decision.
- **Could not test:** the live stdout of the incident (no log exists); a background-AGENT lane with an error turn on the real CLI; container sessions (they do not use this broker); the UI path against the live host; the real-haiku suites (074/044/065).
- **regressed-from:** BUG-159 round 6. Its fix rested on a premise inferred from transcripts, which never record `result`. Session-lifecycle, high-stakes: an **independent clean-room verify is warranted**.

### 2026-11-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 62aa3ef6-ece7-43b2-ac52-5e747c4edfae — VERDICT: BROKEN — mixed-state candidate 765d8d0e341f. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-11 — independent verify lane
- **round 7 verify, class=verify:** VERDICT: BROKEN (VALID, manifest-backed). dispatch anthropic run 62aa3ef6-ece7-43b2-ac52-5e747c4edfae (openai quota-window → same-room anthropic fallback; author anthropic too → decorrelation reduced). Mixed-state candidate 765d8d0e341f (src/server/session-host.mjs + the two round-7 harness/fixture files, 3 frozen).

  TWO-BREAK → ROUTE TO DESIGN REVIEW; no guard proposed. The round-6/7 fix lives entirely in the BROKER layer (session-host.mjs midTurn status file). The verifier's adversarial run (scripts/adv-b159-bridge-idle.mjs, run 84965f1a522c, exit 1) boots a REAL server + real AgentSession + real SDK with only a fake CLI, replays the real expired-OAuth frames with NO result, then reads /api/health sessions[].busy — the flag the UI and server act on. Control (error→result): busy=false. Incident (error→NO result→CLI idle): broker midTurn=false BUT session busy=true, state 'busy', no turn-end — stuck busy forever, the original incident unfixed for an attached in-process session.

  ROOT (verifier, code-cited): in src/server/agent-bridge.ts, AgentSession.busy clears ONLY on case 'result' (~line 5576), stream end, or close. #handleSystem has NO session_state_changed handling, so the CLI's idle never ends the SESSION's turn. The bridge reads the broker's midTurn only at ADOPT (agent-bridge.ts:2063, this.busy = st.midTurn===true), never live. So patching the broker's midTurn (rounds 6-7) does not reach the live busy the requirement covers. This is a DIFFERENT path than every break in the log (rounds 2-5 = liveness.ts gate ordering + turnUserInitiated provenance; round 6 = broker one-sided midTurn). The busy-clears-on-turn-end property has now broken in a second distinct location; successive broker-layer point fixes relocate rather than close it → design review, not another guard.

  FIXER-TEST verify-bug159-turn-end.mjs: 23/23 ALL PASS (exit 0) — but it polls ONLY the broker status-file midTurn, never the live AgentSession.busy, which is why it stays green while the user-facing bug survives.

  COULD-NOT-TEST (verifier): whether real CLI 2.1.281 ever emits idle without result for a real expired-OAuth (fixture = real frames with result removed); survival-off/container sessions where broker+EMIT_SESSION_STATE_EVENTS are absent; CLI crash/EOF mid-turn (child-exit writes state 'exited' but leaves midTurn true); truncated/>16MB result lines; late idle after next turn's running; a new turn whose first activity frame precedes running.

  regressed-from: BUG-159 round 6. Status STAYS OPEN. High-stakes session-lifecycle — this verify IS the independent clean-room pass round 7 asked for.

### 2026-11-11 — design adjudication + fix lane (round 8, class=plan+review) — VERDICT: REDESIGNED to ONE turn owner (ARCH-010); built; live busy layer verified
- **Hypothesis CONFIRMED (code-cited).** "Is the foreground turn over?" had THREE owners, each deriving it from CLI frames with its own rule, and they disagreed:
  1. broker `midTurn` — `src/server/session-host.mjs` `onStreamJsonLine` (round-7 chain): close on `result`|`idle`, **`system/init` CLOSED the turn**;
  2. bridge `AgentSession.busy` — `src/server/agent-bridge.ts` open at start (~2081), `send()` (~2555), `sendGated` (~4077), **`init` OPENED the turn** (`#markForegroundTurnLive`, ~4434); closed only by `result` (~5576), stream end, `close()`; `session_state_changed` ignored; broker `midTurn` read only at adopt (~2063);
  3. survivor-delivery relay — `src/server/survivor-delivery.ts:206` finished the delivered turn only on `result` → `deliveryEvidenceFor().turnLive` → `liveness.ts:477` → `index.ts:3636` busy for unadopted survivor rows.
  Readers (not owners): `liveness.ts:485-494` and `survival.ts:945` read broker `midTurn`; `survivor-delivery.ts:110` (`survivorAdmits`), `agent-bridge.ts:4011` (`sendGate`); `/api/health` (`index.ts:1095`) and `index.ts:3653` read `busy`; the client (`public/app.js` `turn-end` → `setBusy(false)`) mirrors it. `claude-runtime.ts` `messages()` keys its git-window end on `result` (a per-turn cleanup, not the busy fact — left as is). `liveness.ts` `livenessOfBridge` keeps its own main-thread downgrade gate (ARCH-001 liveness, reads `busy`; not changed).
- **Disposition: REDESIGN to a single owner.** RESCOPE loses (the user-facing busy IS the bridge's; the incident is exactly what the user sees). KEEP PATCHING loses (adding `idle` handling to the bridge and the relay = a 3rd/4th copy of a rule the copies already disagreed on — init open vs close — and ARCH-010 rejects it by name).
  - **Owner:** new pure module `src/server/turn-state.mjs`. Per session exactly ONE tracker runs, in the first process that reads the CLI's stdout: the broker for a survival session (it sees frames first and decides alone when no server is attached); the bridge's frame ingress when there is no broker (survival off, container, codex). The broker DECLARES every decision in-band on the stream it forwards (`{type:'system', subtype:'orchard_turn_state', midTurn, since, openedBy, closedBy, cause, inputSeq}`, written in the SAME write as the frame that caused it; held while a giant line is mid-passthrough); a current-state declaration is sent on every client attach. Readers consume it: the bridge (`#applyTurnDeclaration`) and the survivor-delivery relay. `orchard_broker_*` lines were NOT usable: survival.ts consumes them out of order with the frames.
  - **Rule (measured on real CLI 2.1.281):** OPEN on an input the owner saw on the CLI's stdin, on `init` announced by `running` (or following an input), or on foreground activity once an input/init ARMED the turn — a lone activity frame after a close no longer re-opens it. CLOSE on `result` or the CLI's `idle`. STALE IDLE: a `result` owes an `idle`; if an input lands in between, that ONE idle is swallowed (`init`/`running` cancel the swallow). Never: lane frames, `running`, other types.
  - **Bridge:** `busy` = owner's declared turn OR this bridge's own unacknowledged input (`#inputsSent > #inputsAcked`, per-connection count echoed as `inputSeq`; transport latency only). `result` is now the turn's DATA: stashed, and every turn-end effect (sweep, outcome record, `turn-end` event, budget stop, auto-continue, detached-close fuse) runs in `#finishTurn` on the owner's declared close — so a turn closed by `idle` with no `result` also emits `turn-end` (subtype `ended-without-result`) and clears the client. Adopting a broker without `turnDeclarations` (pre-change) falls back to a local tracker seeded from its record (bounded migration path).
  - All Claude CLIs (direct/container too) now get `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` (`claude-runtime.ts`).
- **Critique (BEFORE build).** OpenAI dispatch failed `[quota-window]`; one Claude Plan subagent critic. Verdict SOUND-WITH-CHANGES. ADOPTED: (1) stale-idle rule narrowed to "one owed idle, cancelled by init/running" (the plan's awaitRunning could pin busy); (2) real-CLI measurements of the races (below); (3) per-connection input sequence, refusals counted, no count for the broker `deliver` path; (4)+(5) frame+declaration in one write and ALL turn-end effects moved to the declared close (auto-continue no longer races the declaration); (6) snapshot declaration on attach; nice-2 (activity reopens only after input/init). NOT ADOPTED: (7) a codex-specific owner — codex keeps the local tracker; its queued-send turns read not-busy between turns exactly as before (pre-existing, unchanged); nice-3 (declare close on child exit — stream end already tears down), nice-5 (fuse re-check).
- **Real-CLI measurements (new fixture `scripts/fixtures/bug-159/real-cli-2.1.281-input-races.json`, real CLI 2.1.281 + local fake API, driver `/tmp/b159r8/cli/drive2.mjs`):** `/cost` while idle → running, init, assistant, result, idle; a message written the instant the result was read → the CLI emits the OLD turn's `idle` AFTER that input (the stale-idle race is real); an interject mid-stream → result, then `init` (no running/idle) and a second turn.
- **Files:** NEW `src/server/turn-state.mjs`, `src/server/turn-state.d.mts`, `scripts/verify-bug159-bridge-turn-end.mjs`, `scripts/adv-b159-bridge-idle.mjs` (RECREATED from the verify entry — the verifier's original lived in its room and is not on disk), `scripts/fixtures/bug-159/real-cli-2.1.281-input-races.json`. CHANGED `src/server/session-host.mjs`, `src/server/agent-bridge.ts`, `src/server/survivor-delivery.ts`, `src/server/runtime/claude-runtime.ts`, `scripts/verify-bug159-turn-end.mjs` (+[I] in-band declarations, +[R] real races, +[L] runs the live-layer suite). Collateral test fixes: `scripts/verify-bug-187-responderless-cli.mjs`, `scripts/verify-bug-191-adopt-window-send.mjs`, `scripts/verify-bug-114-orphan-bound.mjs` (their scratch copies of the broker now also copy `turn-state.mjs`), `scripts/verify-feat-064-drain-truth.mjs` (its fake opens the injected turn with `init` first, as the real CLI always does — a lone activity frame no longer opens a turn). All UNSTAGED.
- **Verification (fixed tree):** `node scripts/verify-bug159-turn-end.mjs` → **28/28** (broker 18 + [I] 5 + [R] 4 + [L] live layer). `node scripts/verify-bug159-bridge-turn-end.mjs` → **36/36** (survival AND direct × incident/control/midturn/bgframes/newturn; `/api/health` busy polled every ~10 ms; turn-end events; send ack `queued`). `node scripts/adv-b159-bridge-idle.mjs` → **6/6**. `npm run gate` → **exit 0**.
- **Must-FAIL (synthesized pre-fix = the exact pre-round-8 bytes of the 4 changed source files, taken from the round-7 verify's mixed-tree object `5d6d0cd6`, in a scratch copy `/tmp/b159r8/room`):** live layer **30/36, 6 FAIL** — incident in both modes: `busy:true, state:busy, brokerMidTurn:false`, 0 turn-end events, follow-up ack `queued:true` (send gate reads busy) — the verifier's finding reproduced. adv **3/6**. Round-7 suite 18 pass, 5 FAIL, then crash at [R] (no owner module). Non-vacuity mutants: swallow disabled → newturn 4 FAIL and [R2] FAIL; round-6-style "close on error frame" → midturn FAIL (`first not-busy read 1439 ms before the result's turn-end`).
- **Anti-regressions (fixed tree; harness shim `/tmp/b159r8/wait-runtime-preload.mjs` waits out the scratch server's boot runtime check, which these suites do not retry):** `verify-bug-157-woken-turn-and-revival` 12/12 (scenarios run singly; the combined run's 2nd server never becomes healthy — harness, same DATA dir). `verify-bug-187-responderless-cli` **103/104** — A5.3 FAILS identically on the pre-fix room (pre-existing). `verify-bug-191-adopt-window-send` 33/39 in a concurrent run; alone: P1 (2) FAIL identically pre-fix (pre-existing), B1 2/2 (2 of 3 standalone runs; 1 flaked under load), B4 2/2 (exercises the OLD-broker local-fallback path). `verify-feat-064-drain-truth` S1–S2 **8/8** (S3 FATAL: memory symlink ENOENT, environmental, as round 7). `verify-bug-044-restart-background` **15/15**. `verify-zombie-busy` A 13/13, B 5/5, D 8/8; C FATAL and E 1/5 — **both identical on the pre-fix room** (pre-existing). `verify-liveness-conformance` 86/88 (L2b env, L4 lanes.ts/claude-runtime `isOwnerLive`/harness-watchdog — pre-existing, none in this diff). NOT RUN to completion (environmental, identical pre-fix where tried): `verify-detach` (writes the real store; refused), `verify-bug-072`, `verify-feat-065` (memory symlink FATAL), `verify-bug-074` (seed turn needs a model). `verify-bug-217`: see the follow-up line below.
- **Service restart (the user's call) IS needed** for the bridge half: the running server's `agent-bridge.ts` still derives busy from `result`. Brokers spawned from disk after this change already declare; the old server ignores the unknown `system` subtype (its `#handleSystem` default returns), so nothing breaks before a restart. After a restart, surviving PRE-change brokers (incl. the stuck `c8d394b5` host) are adopted on the local-fallback tracker seeded from their record — a host whose record says `midTurn:true` stays busy until its next `result`/`idle`; this change does not rescue that one host.
- **Could not test:** a real expired-OAuth turn that genuinely omits `result` (fixture = real frames with result removed, as the verifier); container sessions end to end; the codex path under the new owner (typecheck + design only); a broker restart mid-turn; the UI click-path in a browser for the idle-close `turn-end` (asserted on the event stream, not visually).
- **regressed-from:** BUG-159 round 6/7 (fixed the broker copy only) and BUG-157 fix A (the bridge's init-opens rule that contradicted the broker). High-stakes session-lifecycle redesign: an **independent clean-room verify is warranted** (scripts/independent-verify.mjs --ticket BUG-159), attacking the live busy layer, the stale-idle rule, adopt of old vs new brokers, and codex.
- **Follow-up (same lane):** `verify-bug-217-queued-message-strand` (fixed tree, 45-min cap) → 60 PASS, 1 FAIL before the cap (reached the P8D must-fail arm): D3 (data-dir drift, holder exit 0 not 75) FAILS identically on the pre-fix room — pre-existing, in that ticket's lock code, not this diff.

### 2026-11-11 — dispatch openai
- **Verification recorded:** dispatch openai run 01a1cb7d-cf7c-7fc0-801d-6636b72e4242 — VERDICT: BROKEN — mixed-state candidate be6c4b9457ff. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-11 — design adjudication + fix lane (round 9, class=plan+review) — VERDICT: REDESIGNED (turn end CORRELATED to the inputs it answers); built inside turn-state.mjs
- **Hypothesis CONFIRMED (code + real CLI).** Round 8's owner closed "the current turn" on ANY `result`/`idle`; nothing tied an end signal to the turn it ended. The round-8 verify (openai 01a1cb7d, adversarial run 8f0a1a8b406f) held turn 1's `result` past its `idle` and a new send, and that stale result closed turn 2.
- **Evidence (real claude CLI 2.1.281, stream-json, session-state events on, local fake Messages API; driver `/tmp/b159r9/cli/stress.mjs`; fixture `scripts/fixtures/bug-159/real-cli-2.1.281-correlation-races.json`):** 57 runs, 171 stdin inputs written when the CLI emitted result / 2–10 ms after it / message_stop / the first assistant / the first delta / idle, on instant, 2.5 s-stream and background-bash (woken-turn) replies.
  - 177 turns, 177 results (exactly one per turn). An idle before its own turn's result: **0**. A result after the next turn's init: **0**. The CLI's own SDK schema text says "'idle' fires after heldBackResult flushes … authoritative turn-over signal". Every idle site in the bundled code is guarded by `!drain.running`, which is cleared in the turn's finally after the result is routed. **The round-8 verify's ordering cannot occur on the real CLI.**
  - **The correlation exists:** when the user line carries a top-level `uuid`, the CLI emits `command_lifecycle` queued/started/completed for it (171/171 each). Every input-driven result names the inputs it answered in `user_message_uuid(s)`. An input written mid-turn can be ABSORBED into the running turn, and that turn's result then names both. Woken-turn results have no ids. Without a top-level uuid there are no lifecycle frames and no ids (1 control run).
  - **Round 8 has a REAL false-free window**, not only the synthetic one. Replayed over the 57 captures, the round-8 tracker reads not-busy while an input it wrote is unanswered in **27/57 runs (150 frame reads)**. The shape: an input written before the previous result, read by the CLI only after that turn's idle (`IN u3, R2, idle, running, queued(u3) … init3`), or an interject (`R1 … init2`).
  - Inputs the broker wrote did not all carry a top-level uuid. The `deliver` path (survivor delivery; the gated deliver puts the uuid INSIDE `message`) wrote none.
- **Disposition: REDESIGN (correlate).**
  - RESCOPE loses: the contract holds on the real CLI, but the uncorrelated rule has a real false-free window on real frames, and the charter requires fail-safe when the contract is broken.
  - Keep-patching loses: this was the third relocation of the same "any end signal closes the current turn" rule.
- **Design (all in `src/server/turn-state.mjs`, single owner, no second derivation):**
  - The owner keeps `pending`, the inputs it wrote (keyed by top-level uuid, else anonymous).
  - A result settles the ids it names. The turn closes only when nothing is pending; otherwise the result is `result-partial` and the turn the user waits on goes on.
  - A result is `result-stale` and is DROPPED only on positive proof:
    - every id it names was already answered or idle-closed;
    - or it is id-less after an idle closed a result-less turn, with no init since;
    - or it is id-less with nothing at all since the last close (a duplicate).
  - Unknown ids settle ANONYMOUS pending inputs only. Id-less results from uncorrelated producers (codex is strictly serial) settle FIFO.
  - The idle owed by the last result is swallowed while correlated inputs are still pending. Uncorrelated: only when an input came after that result (round 8's rule). Any other idle closes and clears everything, so the CLI's idle bounds any stay-busy.
  - A lifecycle refusal of the last pending input after a swallowed idle closes the turn.
  - The broker stamps a top-level uuid on every user line it writes: it lifts `message.uuid` on `deliver`, else mints one. Raw lines without one are re-serialised.
  - The broker and the bridge's local owner both declare `result-partial`/`result-stale` too. The bridge drops a stale stashed result with no turn-end. For a partial result it keeps only the cost.
- **Critique (BEFORE build): OpenAI dispatch run 01a1cb91 — UNSOUND, 5 defects, ALL ADOPTED:**
  1. `queued` must not settle an input; only explicit terminal states may.
  2. Lifecycle `completed` is not "answered": it neither settles nor closes. Only refused/discarded/etc. do.
  3. FIFO for unknown ids is restricted to anonymous inputs, and the settled-id memory was raised to 4096.
  4. Partial/stale are forwarded in the bridge-local path too.
  5. Every flag's reset is explicit (`activitySinceClose` at close, `inputSinceResult` at result).
- **Files changed:**
  - `src/server/turn-state.mjs`, `src/server/turn-state.d.mts`, `src/server/session-host.mjs`, `src/server/agent-bridge.ts`.
  - `scripts/verify-bug159-turn-end.mjs`: the [R3] assertion now expects one continuous busy period. It had encoded round 8's R1→init2 false-free window.
  - NEW `scripts/verify-bug159-correlated-turn-end.mjs`.
  - NEW `scripts/fixtures/bug-159/real-cli-2.1.281-correlation-races.json`.
  - NEW `scripts/independent-idle-before-result.mjs`: RECREATED from the verifier transcript (its four textual edits) plus ONE labelled harness edit. The verifier sampled "turn 2 still busy" 100 ms after `pollBusy` saw a 2nd turn-end. On round 8 that 2nd turn-end was the stale close; once fixed it is turn 2's real end, so the sample landed after the turn. The edit samples at 900 ms after the send, i.e. ~200 ms after the late result and before turn 2's frames. It still must-FAILs on round 8 (below).
  - All UNSTAGED.
- **Verification (fixed tree):**
  - `node scripts/verify-bug159-correlated-turn-end.mjs` → **24/24**. Cases:
    - [RC] 57 real runs: 0 false-free reads, 57/57 end closed, 0 real results judged stale.
    - [RU] the same runs with ids and lifecycle stripped: 57/57 end closed.
    - Synthetic orderings: S1 idle-before-result + new send (correlated), S2 the same id-less, S3 a result for turn N after N+1's init, S4 a duplicate (closed, during the next turn, id-less), S5 an idle with no turn open, S6 a refused input (owed idle held, then closed; next idle closes).
    - S7 absorbed input (real shape). S8 codex-style serial. S9 adopted seed. S10 the incident then a fresh send.
  - `env B159_ONLY=newturn node scripts/independent-idle-before-result.mjs` → **10/10** (survival + direct). With the verifier's untouched timing it is 8/10: only the mis-timed sample fails, explained above.
  - `node scripts/verify-bug159-turn-end.mjs` → **28/28 ALL PASS**, including [L] the live layer.
  - `node scripts/verify-bug159-bridge-turn-end.mjs` → **36/36**. `node scripts/adv-b159-bridge-idle.mjs` → **6/6**.
  - **REAL broker + REAL CLI** (`/tmp/b159r9/cli/broker-real.mjs`): `session-host.mjs` drove CLI 2.1.281 against the fake API with raw lines without uuid, a second at the result, and a `deliver` with the uuid inside `message`.
    - Fixed: 3/3 inputs correlated, deliver uuid echoed, declarations `attach:- input:B result:- input:B input:B result-partial:B result:-`, timeline `-B-B-`.
    - Round-8 broker: 0 correlated, timeline `-B-B-B-` (closes at R2, re-opens at init3).
  - `npm run gate` → **exit 0**.
- **Must-FAIL (round-8 state):** the exact pre-change bytes of the 3 changed source files plus `.d.mts` were saved before editing. They were run in a scratch copy of the repo, `/tmp/b159r9/room` (md5-checked).
  - The new suite with `B159_TRACKER=<r8 turn-state.mjs>`: **11/24, 13 FAIL**. These include the real-frame false-free reads, S1/S2/S3 (busy:false at the late result, 3 closes for 2 turns), S4 duplicates, S6 (round 8 STAYS BUSY after a refused input), and S8.
  - `independent-idle-before-result.mjs` in the room: **4/10, 6 FAIL** in both modes. That is the verifier's finding plus the busy-throughout check.
- **Anti-regressions (fixed tree):**
  - `verify-bug-187-responderless-cli` **104/104**. `verify-bug-114-orphan-bound` **17/17**.
  - `verify-feat-064-drain-truth` S1–S2 **8/8**. S3 FATAL: memory symlink ENOENT, environmental, as in rounds 7 and 8.
  - `verify-bug-157-woken-turn-and-revival`, scenarios run singly with round 8's runtime-check shim: **12/12**.
  - `verify-liveness-conformance` **86/88**: L2b env, L4 lanes.ts/claude-runtime, both pre-existing.
  - `verify-zombie-busy`: A 9/13 + B 5/5, then FATAL at C. These are **identical in the round-8 room** (the same 4 A FAILs and the same C FATAL), so pre-existing in today's tree, not this diff.
  - `verify-bug-191-adopt-window-send`:
    - P1 (2) FAILS everywhere (pre-existing).
    - B1 FLAKES in full runs on BOTH trees. Fixed: 0/4 full runs, 2/2 alone, 1/1 in the 11-arm subset. Round-8 room with the same pinned tree: 1 pass and 1 fail in 2 full runs, the same signature (the typed text never reaches the server).
    - Round 8 logged the same flake. Recorded with counts; not attributed to this diff, but not fully exonerated.
- **Could not test:**
  - A real CLI that genuinely emits idle before result (none exists in the evidence; synthetic only).
  - Codex end to end (pure-tracker S8 + typecheck only).
  - Container sessions end to end.
  - A broker restart mid-turn.
  - The UI click-path for a partial result (event stream and health only).
  - Interrupt with queued inputs on the real CLI. The lifecycle path covers refused/cancelled states, but the states were not driven live.
- **Fail-safe boundary (documented in turn-state.mjs):** on UNCORRELATED frames (no ids/lifecycle — codex, fakes, a CLI given no uuid), a stale result arriving AFTER the next turn's `init` cannot be told from that turn's own result. On the real CLI every input now carries a uuid, so this needs a non-real producer.
- **regressed-from:** BUG-159 round 8. Its owner was uncorrelated: it had the synthetic stale-result break plus a measured real false-free window.
- **High-stakes session-lifecycle change: an independent clean-room verify is warranted.** Attack correlated vs uncorrelated producers, the broker's uuid stamping on `deliver`, lifecycle refusals, and codex.

### 2026-11-11 — dispatch openai
- **Verification recorded:** dispatch openai run 5156f825-7306-4968-8d11-5182e225d54b — VERDICT: BROKEN — mixed-state candidate 2885871431ed. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-11 — final adjudication + build lane (round 10, class=plan+review) — VERDICT: hypothesis CONFIRMED; REDESIGNED to declared facts; built; one verify round remains
- **Evidence (REAL claude CLI 2.1.281, stream-json, every stdin line with a top-level uuid, local fake Messages API; driver `/tmp/b159r10/cli/drive.mjs`; new fixture `scripts/fixtures/bug-159/real-cli-2.1.281-contract.json`, 74 runs, plus round 9's 57).** 131 runs, 333 uuid inputs. Scenarios: /cost (idle, after a turn, at result, mid-turn, twice), /context, /compact, an unknown slash command, interrupt (mid-stream, with a queued input, late, while idle, before read), auth error, auth with a queued input, ok-then-auth, 429, a mid-tool server error, interject during a tool, background-bash woken turns, duplicate uuids, and 10 runs with session states OFF.
  - Inputs the CLI acknowledged with `command_lifecycle queued`: **333/333**. Inputs with exactly one terminal state: 333/333. Inputs named by a result: **333/333**.
  - Result shapes that name ids: success/completed, api_error (auth and 429), local slash with no terminal_reason, and error_during_execution/aborted_streaming (interrupt). Id-less results: 17, all woken turns. None arrived while an acknowledged input was open.
  - **Idle with an ACKNOWLEDGED input unfinished: 0 of 264. Idle with a WRITTEN input still unread: 33 of 264.** The hypothesis holds: idle is authoritative for what the CLI has read, and the false-free window is server-side in flight. The round-9 attacker's "id-less /cost" was an artefact of a capture written without a uuid. With a uuid, /cost is acknowledged and named.
  - Is there a "queue empty" signal? No dedicated frame. The CLI's schema says "'idle' fires after heldBackResult flushes and the bg-agent do-while exits — authoritative turn-over signal", and its dedup path emits idle only when the queue is empty. Together with 0/264 above, idle plus every write acknowledged is the equivalent.
  - Ack latency from write to `queued`: p50 3 ms, max 355 ms. In 3 of the 33 unread cases, stream frames from the old turn arrived after the write, so progress cannot stand in for an acknowledgement on a correlating CLI. An init came before the ack in 0 of 33.
  - A duplicate uuid gets NO lifecycle frame (a lone redundant idle). Round 9's tracker **ends busy on these real captures** (dup-idle and dup-mid).
  - BUG-187 A17 still applies: `running` spans a background agent. So the charter's "busy = written-unacked OR CLI not idle" would rebuild the original phantom "main running" behind a lane. The CLI-turn term is init → result/idle instead.
- **Design (`src/server/turn-state.mjs`, the single owner):** `midTurn = (an input this owner wrote is unsettled) OR (a CLI turn is open)`.
  - An input is settled by: a result naming it; a cancelled, discarded or refused lifecycle; or idle, if the CLI acknowledged the input before that idle.
  - A CLI turn opens on init and closes on a non-stale result or on idle.
  - A result is stale only if every id it names was already answered. Stale results close nothing and are not a rest point.
  - No case list on result shapes, and no swallowed idles: an idle never needs to be ignored, because whatever it does not cover is exactly what the CLI never acknowledged.
  - Non-correlating producers:
    - codex: `serial` (every result answers the oldest input).
    - Others: ack is inferred from progress until any lifecycle frame is seen. This boundary is documented.
  - **Liveness fallback QUIET:** 90 s, the broker's DRAIN_MIDTURN_MS idea, with its own knob `CLAUDE_STATION_TURN_QUIET_MS`. If the CLI's last foreground word was a result or an idle and nothing has followed (no progress, no new input) for 90 s, everything closes (`closedBy:'quiet'`).
    - Mid-turn silence is never a rest point: long tool calls and permission cards are safe.
    - `running` does not end a rest point.
    - Ticked on a timer by the broker and by the bridge's local tracker.
  - **Container:** `container-manager.ts` `execArgv` SETS `CLI_TURN_ENV` (`CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`, exported by turn-state.mjs) as an Orchard-owned exec env, like HOME and the exec tag. It does not go through ENV_PASSTHROUGH. The `CLAUDE_CODE_` prefix stays reserved for container.env. session-host and claude-runtime use the same constant.
- **Critique BEFORE build: openai dispatch, UNSOUND, 5 defects.**
  - Adopted: (1) a stale result no longer arms QUIET; (2) a seeded/adopted turn is not at rest; (4) `running` and control_request no longer end a rest point; (5) codex `serial` answers a result-only rejection. The container mechanism was judged right.
  - (3) partly adopted: any lifecycle frame now marks the CLI correlating. Rebutted: their ordering needs a woken turn in a fresh CLI before any lifecycle frame. On 2.1.281 that is not reachable: woken turns need earlier turns, and internal commands emit lifecycle. The residual stays a documented boundary.
  - Their point stands that a 90 s timeout is a liveness bound, not proof. See the residual below.
- **The side chosen to fail (residual, on a CONTRACT VIOLATION only):** a correlating CLI that never acknowledges a written input (the round-9 attacker's synthetic frames) stays busy until QUIET (90 s) and then closes.
  - Closing at the idle instead would re-open the real 33/264 window, where that exact state means "still unread".
  - Price: up to 90 s of stale busy on a broken CLI. If a CLI is silent for over 90 s and only then reads the line, busy reads free in between until its init re-opens it.
  - On the real contract QUIET never fires: all 131 real runs close on the CLI's own signals.
- **Files changed (UNSTAGED):** `src/server/turn-state.mjs`, `src/server/turn-state.d.mts`, `src/server/session-host.mjs`, `src/server/agent-bridge.ts`, `src/server/runtime/claude-runtime.ts`, `src/server/container-manager.ts`. Tests: `scripts/verify-bug159-declared-turn-state.mjs` (NEW), `scripts/fixtures/bug-159/real-cli-2.1.281-contract.json` (NEW), `scripts/verify-bug159-bridge-turn-end.mjs` (+`quiet` live scenario), `scripts/verify-bug159-turn-end.mjs` (one assertion: openedBy is now `system/init`, because init opens the CLI turn itself), and `scripts/verify-bug-091-path-augment.mjs` (wiring regex accepts the `{...augmentedPathEnv(process.env), …}` spread; regressed-from BUG-159 r7, which failed it identically).
- **Verification (fixed tree):**
  - `node scripts/verify-bug159-declared-turn-state.mjs` → **40/40**. [K] contract counts above. [R] 0 false-free reads and every run closed without QUIET, across 64 states-on runs, 10 states-off runs, 64 runs with states stripped and 57 r9 runs. [A] the attacker, recreated in both direct and container (no idle) form: held, not closed at 89 s, closed by QUIET at 90 s; the real /cost closes at its result. [Q] QUIET safety. [X] early correlation and codex serial. [E] container argv.
  - `B159_ONLY=quiet node scripts/verify-bug159-bridge-turn-end.mjs` (live /api/health, survival and direct) → 8/8. The full suite → **44/44**.
  - `verify-bug159-turn-end` **28/28**. `verify-bug159-correlated-turn-end` **24/24**. `adv-b159-bridge-idle` **6/6**. `independent-idle-before-result` **38/38** (all scenarios).
  - **REAL broker + REAL CLI** (`/tmp/b159r10/cli/broker-real.mjs`; session-host.mjs drives CLI 2.1.281; the client writes raw lines without uuid and interrupts): cost, cost-at-result, interrupt-queued, interject, auth, auth-queued → **6/6 with 0 false-free reads, all closed, every input correlated**. The round-9 broker also passes these six, so they do not separate the rounds; the dup captures and the synthetic cases do.
  - **REAL container** (Orchard runtime image `claude-station-rt:2.1.281`, isolated Docker sandbox, real `execArgv`; driver `/tmp/b159r10/ctr/run.mjs`): fixed → the CLI emits running/idle. Round 9 → **no session states at all** (the verifier's finding #2, reproduced).
  - `npm run gate` → **exit 0**.
- **Must-FAIL (round-9 state):** the exact pre-change bytes of the 6 source files are saved under `/tmp/b159r10/r9/` (md5 recorded), in a repo copy at `/tmp/b159r10/room`.
  - New suite → **31/40, 9 FAIL**: real dup-uuid captures end busy; both attacker cases never close; Q5b, Q6, X1, X1b; E1 (no env in argv).
  - Live `quiet` scenario → **4/8, 4 FAIL**: busy never clears and there is no turn-end, in both modes.
  - Container run → no idle.
- **Anti-regressions (fixed tree):**
  - `verify-bug-187-responderless-cli` 104/104. `verify-bug-114-orphan-bound` 17/17.
  - `verify-bug-157-woken-turn-and-revival` 12/12 (scenarios run singly, with round 8's runtime-check shim).
  - `verify-feat-064-drain-truth` S1–S2 8/8, then S3 FATAL (memory symlink ENOENT, environmental, as rounds 7–9).
  - `verify-zombie-busy` A 14/14, B 5/5, then C FATAL (pre-existing; round 9 had A 9/13).
  - `verify-liveness-conformance`: L2b and L4 fail, both pre-existing.
  - `verify-bug-091` 21/21 after the regex fix. `verify-bug-118` 110/111: C1 PATH fails identically in the round-9 room (pre-existing).
  - `verify-bug-191-adopt-window-send`: see the follow-up line.
- **Could not test:**
  - A background AGENT lane on the real CLI with this tracker (needs a real model; A17 is from BUG-187).
  - A container session end to end through the server and the bridge (container proof is CLI plus real argv only).
  - Codex live (pure tracker plus typecheck).
  - The UI click-path for a `quiet` close (event stream and health only).
  - An older CLI without lifecycle frames (synthetic "auto" path only).
- **regressed-from:** BUG-159 round 9. Its id-less-result and swallowed-idle rules stuck busy on a contract violation and on real duplicate-uuid frames. Its container env gap dates from round 8.
- **Independent clean-room verify WARRANTED** (session lifecycle, high stakes). Attack: QUIET (any real path to a 90 s silent rest with work pending), the unacked-input hold, codex serial, container exec env, adoption seeds.

### 2026-11-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 09a3c158-b12f-49b0-82eb-3d985b15bed9 — VERDICT: BROKEN — mixed-state candidate d6bbda63a083. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-11 — adjudication + build lane (round 11, class=plan+review) — VERDICT: RESCOPE + contain (fail-busy); built; must-FAIL proven on the round-10 state
- **Hypothesis, checked first: it holds.** Every stdin write path, listed:
  1. Bridge → SDK: `agent-bridge.ts` send() at 2573 (interject) and 2603 (fresh turn), plus the first prompt (`claude-runtime.ts` 1898/1929/1930). All go through `userMessage()` (`claude-runtime.ts:143`), which sets a top-level uuid. `#resolveSendUuid` (`agent-bridge.ts:2442`) always returns one.
  2. New broker (`session-host.mjs`): `deliver()` lifts or mints a top-level uuid (806–807); `onClientLine()` mints one for any user line without it (855–862). `writeToCli()` otherwise writes only control frames.
  3. Bridge → broker `deliver` (`sendGated`, `agent-bridge.ts:4093`). A new broker stamps it. An OLDER broker (HEAD `session-host.mjs` 735–745: protocol 2, no `turnDeclarations`) writes `{type:'user', message}`, so the uuid is inside `message` and not top-level.
  4. `survivor-delivery.ts:410` (FEAT-065 relay). It feeds no turn tracker.
  5. Codex: a separate protocol; the tracker runs `serial`.
  - So the chokepoint already exists for all new code. The only anonymous input is (3) on an older broker, noted at `agent-bridge.ts` ~4120 `#noteOwnInput(null)`. It is reachable only in `responder-only` (a declined reclaim on a protocol-2 non-declaring broker that is draining behind a live lane).
  - The real CLI names every uuid input (round 10: 333/333).
- **Disposition: RESCOPE + contain.**
  - A full chokepoint REDESIGN loses. Those older brokers are running processes and their `deliver` cannot be changed. Writing a raw uuid line instead would forfeit their `deliver_ack` (BUG-191's written-evidence), so a message could be lost silently.
  - Refusing delivery into them loses too: it brings back the original incident (a message stranded behind a lane drain).
  - Further inference loses: no CLI fact ties an input to anything without a top-level uuid.
- **Built (`src/server/turn-state.mjs`, `.d.mts`, `src/server/agent-bridge.ts`):**
  - (1) An ANONYMOUS input is never settled by inference on any producer except `serial`. Progress, idle, id-less results and unknown-id results no longer settle it (the unknown-id→anon FIFO is deleted). Only QUIET settles it, so it fails toward busy and stays bounded.
  - (2) New `LEGACY_BROKER_TRACKER_OPTS = {requireCorrelation:true}`. The bridge passes it when it hosts the owner for an adopted non-declaring broker, so there is no progress inference there. The reason is a NEW hole (D5/L1): an owner attached in the middle of a woken turn settled a NAMED unread send on the woken turn's id-less result. Its own named result was then judged stale, and the turn stuck.
  - (3) Per critique #1, an input that only QUIET can settle always reaches QUIET. An anonymous input written with no turn open arms a rest point. An unattributable result is a rest point (`result-partial`, not stale).
  - (4) Per critique #3, the bridge keeps the last PARTIAL result. When the turn then closes by QUIET with `lastEnd:'result'` (new declaration field), turn-end carries that result, error included, not a synthesized ended-without-result.
- **Critique (BEFORE build): openai dispatch (transcript `01a1cc6b`), SOUND-WITH-CHANGES, 4 defects, all adopted.**
  - (1) QUIET could never arm. This is fixed and tested in C1–C4.
  - (2) The (b) claim needs a stated boundary. ADOPTED as the boundary: QUIET settles whatever is still open, so a CLI that leaves a written input unread for the whole window after its last end reads free afterwards. In the timed replay QUIET never fires inside a real run (T1).
  - (3) Error and outcome loss. Fixed; see (4) above.
  - (4) The test enumerated every second adopt point instead of all of them, and option propagation was unproven. Now every adopt point is replayed, and option propagation is proven live in L1.
- **Verification (fixed tree):**
  - `node scripts/adv-b159-anon.mjs` (NEW; recreates the verifier's `adv/anon.mjs`, whose room is gone) → **21/21**:
    - [V] 57 r9 runs + 74 r10 runs, inputs anonymous: 0 false-free (was 12).
    - [S] the real no-uuid shape (lifecycle and ids stripped): 0.
    - [D] adoption at every frame index (5140 adopt points named, all points for the anonymous case): 0, none stuck.
    - D5/D5b, then [C] C1–C5.
    - [T] timed replay of the r10 runs (named and anonymous): QUIET never fires inside a run, 0 false-free.
    - [N] named inputs: 0 false-free, all closed without the fallback.
  - `node scripts/verify-bug159-legacy-broker-live.mjs` (NEW; real isolated server, the COMMITTED HEAD broker extracted with `git show` as the older broker, fake CLI = SYNTHETIC frames, QUIET 4 s) → **11/11**:
    - L1 (`adopted`, named send during a woken turn, broker SIGSTOPped so the woken result and idle precede the read): no turn-end and no busy:false before the CLI's answer; closed afterwards.
    - L2 (`responder-only`, gated anonymous delivery): busy throughout, exactly one turn-end 4.8 s after the answer, carrying `subtype:success`, then not busy.
  - Existing BUG-159 suites:
    - `verify-bug159-declared-turn-state` 40/40.
    - `verify-bug159-correlated-turn-end` 24/24.
    - `verify-bug159-turn-end` ALL PASS, including [L], the live layer 44/44, and new [R0].
    - `adv-b159-bridge-idle` 6/6.
    - `independent-idle-before-result` 38/38.
    - Test edits: the [RU]/[S2]/[S4b] inputs in the correlated suite, and the [R1–R3] inputs in the turn-end suite, were ANONYMOUS stand-ins for "a producer that echoes nothing". They now pass a named uuid over the same stripped frames, and every expected outcome is unchanged. The anonymous variant is asserted fail-busy (new [R0]).
  - `npm run gate` → **exit 0**.
- **Must-FAIL (round-10 state):** the exact pre-change bytes are saved in `/tmp/b159r11/r10/` (md5 turn-state `dbbb9d05`, agent-bridge `d4cea5f9`) and run in the repo copy `/tmp/b159r11/room`.
  - anon → **11/21, 10 FAIL**: V1 12 false-free (the verifier's number), S1, D3 1749 reads, D5/D5b (false-free, then stuck), C1/C3 stuck forever, C2/C4/C5.
  - Live → L1 FAILS: a `turn-end success` arrives before the CLI's answer, which is the false-free, live.
  - L2 differs only by price on round 10: it closes at the fake's prompt result, which is not a defect demonstration.
- **Anti-regressions:**
  - `verify-bug-187-responderless-cli` 104/104.
  - `verify-bug-114-orphan-bound`: 17/17 on the 3rd run. Run 1 (under parallel load) failed case2 and run 2 failed case5, so a different check failed each time. The round-10 room gave 17/17 in its one run.
  - `verify-liveness-conformance` 86/88: L2b and L4, pre-existing.
  - `verify-bug-191` 35/39: P1 ×2 pre-existing, and B1 ×2, the known flake on both trees.
  - `verify-zombie-busy` (real model):
    - Run 1: A 14/14, then B 2/5 (the "long" turn ended in under 3 s with no marker), then FATAL at C.
    - Runs 2–3: FATAL "session never initialised", and A 11/14 then FATAL.
    - The round-10 room: FATAL "session never initialised" twice.
    - The real-model environment was failing, so B is UNATTRIBUTED, not cleared.
- **Residual and price:**
  - (i) A gated message into an older draining broker reads busy until 90 s after its answer. Its turn-end comes then, carrying the result. The older broker's own record gates the next delivery, so it is not delayed.
  - (ii) If the CLI behind an adopted older broker predates `command_lifecycle`, every send on it reads busy up to 90 s past its end.
  - (iii) Boundary (b) after QUIET, stated above.
  - All of this is transitional: no non-declaring broker is spawned after deploy.
- **Could not test:**
  - A real CLI behind a real older broker (fake CLI only).
  - zombie-busy B and C, and bug-157 (the real-model environment failed).
  - Two gated deliveries within one QUIET window (one turn-end; reasoned, not run).
  - The UI click-path for the delayed turn-end.
- **regressed-from:** BUG-159 round 10. **Independent clean-room verify WARRANTED** (session lifecycle). Attack: anonymous and legacy-opts inputs, the partial→QUIET outcome, and the QUIET boundary.

### 2026-11-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 51847cea-cbba-4d2a-b140-8acb8a46aa80 — VERDICT: BROKEN — mixed-state candidate add3694ff459. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-12 — independent adjudication + build lane (round 12, class=plan+review) — VERDICT: disposition (1) GENERALIZE, refined; built; must-FAIL proven on the round-11 state
- **Hypothesis, checked first: it holds, with one refinement.** Round 11's containment asked "is a pending input anonymous?" (`uncorrelatablePending()` in `onResult`). The right question is "can this result be PROVEN stale?" Round 9's own principle was "stale only on positive proof", and the `!settledAny && !turnWasOpen` branch broke it: it labelled an UNPROVABLE result (id-less or unknown-id, input pending, no turn open) stale, so no rest point, so QUIET never armed. K1 reproduced from the verifier's own `adv-cost.mjs` (recreated verbatim from transcript 51847cea): round-11 tracker `cause=result-stale restSince=null pending=1`, busy forever.
  - The charter's literal form ("arm QUIET on ANY result") LOSES: a PROVEN-stale duplicate result during an open turn's silent tool call would arm QUIET and free a running turn at 90 s, breaking (b). New checks L8/L9 pin that a proven-stale result is never a rest point.
- **Disposition (1), refined: a result is a rest point unless proven stale.** One branch changes in `src/server/turn-state.mjs`: `uncorrelatablePending()` becomes `st.pending.size > 0` (the helper is deleted), and the comments are rewritten.
  - (b) holds: the branch fires only when no CLI turn is open, so no known turn is in flight, and any later progress or input ends the rest point. Turns already open close on any result and arm rest at line ~262, as before.
  - **Real frames never reach the branch:** 139 real CLI 2.1.281 sequences in `scripts/fixtures/bug-159/` (131 replayable runs) hold 352 results, and **0** arrive without a `system/init` since the previous one (/cost /context /compact, interrupts, auth and 429 errors, woken turns included). On all 131 runs the new tracker makes frame-for-frame identical decisions to round 11 (R2, 0 differ).
  - (2) PARK loses. HEAD has no turn owner, and its stuck-busy happens live: c8d394b5 (2026-11-11, round 6) and the 87564f3e 180 min hold. A scan of 5701 transcripts since 2026-08-01 found user messages delivered after ≥3 h queues 3 times (180m, 361m, 712m). Not every one is proven to be stuck busy; some may be long turns. The remaining defect is one keying error on a contract-violation path.
  - (3) Nothing better: a new `result-unattributed` cause would touch the bridge and broker contract for a path that real frames never reach.
- **Critique (BEFORE build).** `dispatch-client --check` showed openai unavailable (broker socket ECONNREFUSED), so one Claude Plan subagent served. Verdict SOUND-WITH-CHANGES; it found no reachable path where pending>0, no turn is open, silent work is in flight, and an unprovable result arrives.
  - Adopted: (1) the [S2] expectation in `verify-bug159-correlated-turn-end.mjs` is now `result-partial`. Turn 2 still stays busy, which is what the check guards. (3) Stale comments rewritten. (4) A result naming only a CANCELLED input is deliberately a rest point (new K7).
  - (2) Recorded, not built: an unprovable result is now `result-partial`, so the bridge counts its cost and may carry it as the outcome of a QUIET close. That is correct for K1 (it IS the answer) and for S2 (turn 1's uncounted cost). An id-less DUPLICATE would count its cost twice. No real frame reaches this.
- **Files:**
  - `src/server/turn-state.mjs` (fix).
  - NEW `scripts/verify-bug159-unattributed-result.mjs`.
  - `scripts/verify-bug159-bridge-turn-end.mjs` (+ live `k1` scenario).
  - `scripts/verify-bug159-correlated-turn-end.mjs` (S2 expectation).
  - All UNSTAGED. Round-11 bytes are saved at `/tmp/b159r12/r11/` (turn-state md5 `c315d2c8`).
- **Verification (fixed tree):**
  - `node scripts/verify-bug159-unattributed-result.mjs` → **25/25**:
    - K1, K1b, unknown-id K1u, K1s.
    - K2: named, then an interrupt before init, then an id-less error result.
    - K3 and K3n: two named inputs, one result correlated and one not.
    - K4: legacy owner. K5 and K6: non-vacuity. K7: the cancelled-input result.
    - The verifier's 7 long-tool cases L1–L7, verbatim, plus L8/L9.
    - R0/R1 on the real runs: QUIET never fires in a run, 0 false-free reads, every run closed.
    - With `B159_BASELINE=/tmp/b159r12/r11/turn-state.mjs`, R2 → 131 runs, 0 differ.
  - The verifier's own `adv-cost.mjs` gives 3/3, and `adv-longtool.mjs` gives 8/8, all 7 cases busy at 300 s.
  - `B159_ONLY=k1 node scripts/verify-bug159-bridge-turn-end.mjs` → **8/8**, live through real server, bridge and broker, survival and direct, with a SYNTHETIC frame ordering. Busy is held at 2 s, QUIET frees it at about 5.1 s, and the turn-end carries the CLI's `success` result.
  - The other BUG-159 suites:
    - The full bridge suite → **52/52**.
    - `verify-bug159-turn-end` 31/31. `verify-bug159-declared-turn-state` 40/40. `verify-bug159-correlated-turn-end` 24/24.
    - `adv-b159-anon` 21/21. `adv-b159-bridge-idle` 6/6. `independent-idle-before-result` 38/38. `verify-bug159-legacy-broker-live` 11/11.
  - Anti-regressions: `verify-bug-187-responderless-cli` 104/104, `verify-bug-114-orphan-bound` 17/17.
  - `npm run gate` → exit 0.
- **Must-FAIL (round-11 state):**
  - New suite with `B159_TRACKER=/tmp/b159r12/r11/turn-state.mjs` → **17/25, 8 FAIL** (K1, K1b, K1u, K1s, K2, K3, K3n, K4). K3n fails the other way: it frees 60 s after the second result.
  - Live `k1` in a repo copy with the round-11 tracker → **4/8, 4 FAIL**: busy is still true at 14 s and no second turn-end arrives, in both modes.
  - `adv-cost.mjs` on round 11 → K1 FAIL.
- **Could not test:**
  - A real CLI producing K1's shape (none does in the captures; every K case is synthetic).
  - Container sessions end to end.
  - Codex live.
  - The UI click-path for the QUIET turn-end.
  - zombie-busy and bug-157 were not rerun this round. The changed branch is unreached by their frames, by reasoning, not measured.
- **regressed-from:** BUG-159 round 11 (the containment was keyed on anonymity). High-stakes session lifecycle: an **independent clean-room verify is warranted**. Attack unprovable results with no turn open, proven-stale results during silent work, and the partial-outcome accounting.

### 2026-11-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 2831ee8d-5300-4285-964f-1a5e5bba1f99 — VERDICT: BROKEN — mixed-state candidate e3ebe07ca714. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker
- **parked: multi-round BROKEN, needs dedicated lane:** Drain 2026-11-29 finish lane: parked, not worked this round. Latest typed verdict is BROKEN after a multi-round history; the code is committed in the drain's server-core/web-UI commits (afdb2e3/d2dd8b9) with that BROKEN standing, so it blocks pushing origin/main..main. It is beyond a drain's 2-fix-round cap and needs a dedicated lane or design review. Committed bytes can be verified with independent-verify --range (not --ticket, which only sees uncommitted diffs).

### 2026-11-29 — worker (drain finish-11)
- **needs-you: 2831ee8d break is indistinguishable from L8; measured, not built:** Charter ordered max 2 fix rounds here. Did NOT build round 13, on measured data. (1) The standing break (IV 2831ee8d, on the round-12 candidate): a woken turn (system/init, no input) whose result names only already-answered uuids returns result-stale before cliTurn=false/rest(), so on a CLI with no idle signal it stays busy forever. (2) That frame shape is byte-for-byte the shape round 12 pinned as L8 (a proven-stale DUPLICATE result during an open turn's silent tool call must NOT close or arm QUIET, or a running tool is freed at QUIET). The stream carries no fact that separates them; any fix for one breaks the other. (3) Measured on all 8 real captures in scripts/fixtures/bug-159 (CLI 2.1.281 + 2.1.328): 262 runs, 659 main results, 0 results naming only already-answered uuids, 0 result-stale returns at all, 0 runs ending busy; every capture carries session_state_changed (idle) frames (222-282 per contract/races file), so a real CLI closes the woken turn on idle. Script: ~/.local/state/claude-station/drain-2026-11-29/b159-measure-stale-open.mjs. DECISION OWED (orchestrator/user; round ceiling already elevated): (a) contract-close with the residual stated: 'on a CLI that emits no idle signal AND echoes an answered uuid in a woken turn's result, busy holds until the next input/idle' (FEAT-215 contract must be declared from a USER session; a lane is refused), or (b) redesign with a new distinguishing fact (e.g. a per-turn id from the CLI), or (c) stop. Recommendation: (a) - 0/659 real reach, and the opposite choice frees running tools, which is the worse failure.

### 2026-11-29 — orchestrator
- **Closure contract:** Closure contract declared; ticket enrolled for FEAT-215 measurement (FEAT-215 decision A: a run recorded under it with verified --contract-pass counts as HOLDS). 1 acceptance item(s), threat model careless-agent, agent-found, no user words; hash 1d6ce7bc3c71.

### 2026-11-29 — worker (drain finish-12)
- **blocked: contract verify cannot target committed code:** Verify lane finish-12 (2026-11-29): did NOT run, blocked by tooling. This ticket's code is already committed (afdb2e3/d2dd8b9, unpushed). The contract-pass route needs --ticket plus a frozen candidate. A mixed freeze of committed files is refused with "none of the files differs from HEAD" (candidate-store.mjs freezeMixed, no-change), and independent-verify refuses --ticket together with --range. Reproduced on BUG-297 with --files. So no contract run is possible on committed bytes until independent-verify accepts a committed range under --ticket. Decision owed to the orchestrator. No verdict was recorded, and no quota was spent on a model call. Also: this contract is origin=agent with no user words, so verified --contract-pass is refused for it under CONVENTIONS (contract has no user words). BUG-159 closes only on a plain HOLDS or a contract re-declared with the user's words.

### 2026-11-29 — board tool
- **Note:** BLOCKING (FEAT-215 r16 lane, 2026-11-30): no verify run. (1) The committed-code verify tool (3ed42b7+067fce7) is BROKEN at clean-room run f2170fc6 (rename gap), so a verdict from it is not yet trustworthy. (2) Size: whole coverage of the commits naming BUG-159 over origin/main..HEAD is 3.4-3.7MB of diff. 47de285 alone is 2.8MB, names all 5 drain tickets, and exceeds the verifier's context, so a per-commit fallback cannot cover it either. No truncation (WA §I). Needs: split/revert 47de285 and afdb2e3 into per-ticket commits (or drop bulk fixtures from them), then re-verify. Detail: drain-2026-11-29/finish-14.md
