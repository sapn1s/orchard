```orchard-ticket
{
  "id": "BUG-264",
  "type": "bug",
  "title": "Adopted sessions lose OpenAI dispatch after a service restart",
  "summary": "After the claude-station service restarts, a session adopted across the restart can no longer dispatch to OpenAI: its agents get connect ECONNREFUSED and report 'OpenAI dispatch is not available'. The per-project broker socket stays on disk with no listener, because only a fresh session launch or resume re-binds it, never boot adoption.",
  "impact_if_we_wait": "Any project with a session running across a restart silently loses OpenAI dispatch until the user launches or resumes a session there. Observed live: one project lost it for about 7 hours, and six others currently hold stale sockets with no listener.",
  "current_need": "Ensure a live broker on boot for every dispatch-enabled project with an adopted or live session, make broker start() safe over a stale socket file, and independent-verify the restart-adopt path re-binds.",
  "severity": "high",
  "area": "server / dispatch",
  "reported": "2026-10-15",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-10-15",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "After a scratch-server restart that adopts a dispatch-enabled session, the project broker socket has a live listener (connect succeeds) without any new session launch.",
    "A must-FAIL proof shows the synthesized pre-fix path (adopt without the boot ensure) gives connect ECONNREFUSED, and the fixed path succeeds.",
    "broker start() never unlinks a socket that has a live listener; it unlinks only when connect is refused or the file is absent.",
    "FEAT-102 and BUG-187 verify suites still pass (anti-regression)."
  ],
  "code_refs": [
    {
      "path": "src/server/dispatch-broker.ts"
    },
    {
      "path": "src/server/agent-bridge.ts"
    },
    {
      "path": "src/server/index.ts"
    }
  ],
  "related": [
    {
      "id": "FEAT-015",
      "relation": "see_also"
    },
    {
      "id": "FEAT-102",
      "relation": "see_also"
    },
    {
      "id": "BUG-187",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [],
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

# PLACEHOLDER

## Symptom
After the claude-station service is restarted (the user's deploy step), a session that was **adopted** across the restart — i.e. it was still running and its surviving broker/CLI was re-attached at boot — can no longer dispatch to OpenAI. Its agents get `connect ECONNREFUSED` from the dispatch client and report "OpenAI dispatch is not available".

Observed live 2026-10-15: one project's adopted session lost dispatch for roughly a 7h window after the service restart, and six other dispatch-enabled projects currently hold stale `dispatch/<project>/dispatch.sock` files with no listener behind them.

## Repro
1. Launch a dispatch-enabled project session; it binds a broker at `~/.local/share/claude-station/dispatch/<project>/dispatch.sock` (lazily, via `prepareDispatchForSession`).
2. Restart the claude-station service while that session is live (so boot adopts it as a surviving host).
3. From within the adopted session, run `dispatch-client.mjs --provider openai …`.
→ `connect ECONNREFUSED` against the on-disk socket, which has no listener.

## Expected
An adopted/live dispatch-enabled session has a live broker listener on its socket after the restart, exactly as a freshly launched session does.

## Root cause (verified at code level, round 1)
The broker listeners live only in the in-memory `daemons` map (`src/server/dispatch-broker.ts` `start()`). `start()` is called only from `prepareDispatchForSession` (`src/server/agent-bridge.ts:6072`), which runs on the `startSession` launch/resume path (line 6304). Boot adoption goes through `index.ts` (~7312) → `adoptSession` (`agent-bridge.ts:6518`), which constructs the `AgentSession` directly via its `adopt` branch and **never calls `prepareDispatchForSession`**. So an adopted session never re-binds the broker; the previous process's socket file persists on disk with no listener. A normal RESUME does re-bind (it goes through `startSession`), which is why the gap only bites sessions that stay adopted/background and are not resumed by the user. Hypothesis from the dispatch confirmed; the gap is NOT a failed bind over a stale file.

## Plan (round 1) — one chokepoint + a safe start()
1. **Boot chokepoint.** Add `ensureDispatchBrokersForLiveSessions(log)` to `agent-bridge.ts`: iterate `liveSessions()`, dedupe by project id, and for each project whose `toolSettingsOf(project).openaiDispatch` is on, call `dispatchBroker.start(project)` (best-effort, logged on failure). Call it once in `index.ts` immediately AFTER the `adoptSurvivingHosts` loop, so every adopted dispatch-enabled session has a live listener before anyone clicks. `start()` is already idempotent (its `daemons` early-return), so a project the launch path later touches is a no-op.
2. **Make start() safe over a stale socket file.** Today `start()` unconditionally `unlinkSync`s the socket before `listen()`. Add a connect-probe first: if a live listener answers, do NOT unlink (never steal a live listener) — return the existing socket path and log; if connect is refused/ENOENT (the restart case: previous process dead), unlink and bind. This keeps the single-server restart path working while honouring "unlink only if connect is refused".
3. **Resume already covered** — a resume runs through `startSession`→`prepareDispatchForSession`, so no extra resume hook is needed; noted so a reviewer does not ask for one.

## Context pack
- Files/functions in play: `src/server/dispatch-broker.ts` (`start`, `daemons`, socket paths); `src/server/agent-bridge.ts` (`prepareDispatchForSession` ~6068, `adoptSession` ~6518, new `ensureDispatchBrokersForLiveSessions`, `liveSessions`, `toolSettingsOf`); `src/server/index.ts` (~7312 adoption loop, boot sequence); `src/server/survival.ts` (`adoptSurvivingHosts`).
- Related tickets: FEAT-015 (survival/re-adopt), FEAT-102 (host dispatch broker), BUG-187 (responderless adopted CLI), BUG-117 (adoption entitlement), BUG-223 (broker re-reads project by id).
- Repro test: new `scripts/verify-bug-264-adopted-dispatch.mjs` — scratch server, dispatch-enabled survivable session, restart→adopt, assert socket has a live listener (connect + capabilities) after; must-FAIL against synthesized pre-fix (adopt without the ensure chokepoint → ECONNREFUSED).
- Known dependencies / blockers: none. Never restart the real service; isolated scratch server only.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-15 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-10-15 — worker (BUG-264 filing, plan+review r1)
- **Filed with verified root cause, invariant, reviewed plan, and proof bar (file-only):** Filed for a future engineer (file-only, per user scope change 2026-10-15). NO source files were modified in this lane.

  INVARIANT to restore: every session entitled to OpenAI dispatch has a live listener on its project socket, including across service restarts.

  Hypothesis VERIFIED at code level (not merely trusted from the finding lane a86775ebb6fda85e9): the gap is that boot adoption (index.ts ~7312 adoptSurvivingHosts -> adoptSession, agent-bridge.ts:6518) builds the AgentSession via its 'adopt' constructor branch and never calls prepareDispatchForSession (agent-bridge.ts:6072), which is the ONLY caller of dispatchBroker.start() (dispatch-broker.ts:661). A normal resume DOES re-bind (it runs through startSession line 6304). So only sessions that stay adopted/background across the restart lose their listener. It is NOT a failed bind over a stale file.

  Recommended design (one chokepoint + safe start): (1) ensureDispatchBrokersForLiveSessions(log) in agent-bridge.ts that iterates liveSessions(), dedupes by project id, and for each project with toolSettingsOf(project).openaiDispatch calls dispatchBroker.start(project) best-effort; call it once in index.ts right after the adoptSurvivingHosts loop. (2) make start() idempotent and safe over a stale socket file.

  OpenAI plan-review (codex, run 01a140fa, static review) findings the engineer MUST address:
  - start() is NOT concurrency-idempotent: the daemons.get() early-return sits BEFORE the awaits (claimWriter + listen), and daemons.set() only runs after listen(). Two concurrent start()s (boot ensure + a launch during boot) can both pass the Map check and one can unlink the other's freshly bound socket. Add a per-project in-flight Promise guard set BEFORE any await (cleared on settle), so a second concurrent call returns the first's promise. Coordinate stop() with a pending start.
  - The connect-probe for stale-socket safety is TOCTOU and is only defensive, not ownership arbitration. If you keep it: bound its duration, destroy the probe socket, treat ONLY ECONNREFUSED/ENOENT as safe-to-unlink, and NEVER report a foreign live listener as this broker's (refuse rather than claim). The in-flight guard above is what actually fixes the same-process race.
  - There is an unavoidable transient window: while the service is down the broker literally does not exist, so dispatches during downtime fail regardless. The boot ensure closes the PERMANENT gap (the ~7h outage). Closing the transient window would additionally need a bounded ECONNREFUSED retry in dispatch-client.mjs (today socketRequest fails immediately, line ~191) or an explicit execution gate — recommended as a SEPARATE smaller follow-up, not bundled here.
  - Resume needs no extra hook (already re-binds via startSession).

  Proof bar (independent verify): isolated scratch server only (CLAUDE_STATION_DATA via scripts/lib/station-boot.mjs isolatedServerEnv; never the live data dir / real sockets / port 4317; the bug-187 harness boots survivable sessions). Boot a scratch server, launch a dispatch-enabled survivable session, restart the scratch server so the session is ADOPTED, then connect to dispatch/<project>/dispatch.sock and run capabilities/dispatch. MUST-FAIL against synthesized pre-fix behavior: adopt WITHOUT the boot ensure -> connect ECONNREFUSED; WITH the fix -> capabilities ok. Add a concurrent-start test (boot ensure + launch) proving no socket is unlinked out from under a live listener. Anti-regression: scripts/verify-feat-102-dispatch-broker.mjs and scripts/verify-bug-187-responderless-cli.mjs must still pass.

  Evidence (live, 2026-10-15): an adopted session (sdk id 4846de18) got connect ECONNREFUSED ('OpenAI dispatch is not available') for ~7h after the 13:31 service restart; six other dispatch-enabled projects currently hold stale dispatch/<project>/dispatch.sock files with no listener. (Real project names are private tokens and are redacted for the public board; the orchestrator/user holds them.)
