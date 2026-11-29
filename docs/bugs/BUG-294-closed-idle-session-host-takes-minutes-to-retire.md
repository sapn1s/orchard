```orchard-ticket
{
  "id": "BUG-294",
  "type": "bug",
  "title": "Closed idle session host takes minutes to retire, blocking fork/resume",
  "summary": "After an idle session is closed, its session host keeps reporting midTurn:true and takes about 2.5-3 minutes to retire. Until it does, forking or resuming that session is refused with a retryable message that reads like a short wait (\"try again in a few seconds\"), but the user sees the refusal for minutes.",
  "impact_if_we_wait": "Anyone who closes a session and immediately tries to fork or resume it hits a refusal that undersells the real wait by roughly two orders of magnitude, and keeps hitting it on every retry for minutes.",
  "current_need": "Diagnose why a closed idle host's midTurn/retirement check takes ~3 min to clear, and either shorten that window or make the refusal name the real wait instead of implying seconds.",
  "severity": "medium",
  "area": "server/session-host lifecycle",
  "reported": "2026-11-11",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-11",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A closed idle session can be resumed or forked within a few seconds",
    "OR, if the host genuinely needs longer to retire, the refusal states accurately how long to wait instead of implying seconds"
  ],
  "code_refs": [],
  "related": [
    {
      "id": "FEAT-197",
      "relation": "see_also"
    },
    {
      "id": "BUG-191",
      "relation": "see_also"
    },
    {
      "id": "FEAT-064",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [],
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

# BUG-294 — Closed idle session host takes minutes to retire, blocking fork/resume

## Symptom
After closing an idle session, forking or resuming it is refused with a message implying a short ("a few seconds") wait. The actual wait before the host retires and the fork/resume succeeds is about 2.5-3 minutes (hostWaitS measured 138-181s).

## Repro
1. Open a session, let it go idle, close it.
2. Immediately try to fork it, or resume it (a fork also carries the parent id as its resume hint, so resuming the parent is blocked too).
3. Observe the refusal, and that it keeps recurring on retry for roughly 2.5-3 minutes before the host actually retires and the fork/resume succeeds.

## Expected
Either the closed idle host retires within a few seconds so fork/resume succeeds quickly, or the refusal names the real wait (not "a few seconds") so the user is not misled.

## Context pack (grows)
- Observed and logged (not fixed) during FEAT-197 round 3 (2026-11-11): see that ticket's Activity log entry "Fix round 3", paragraph starting "OBSERVED, NOT FIXED (pre-existing, not FEAT-197)". Raw logs/evidence referenced there live under ~/scratch/feat197-r3/ on the machine that ran that round.
- That entry notes the closed idle host keeps reporting midTurn:true and takes ~3+ min to retire (hostWaitS 138-181 measured); a fork's host also carries the parent id as its resume hint, so it blocks resuming the parent too.
- Related: BUG-191 documents a similar-sounding slow retirement, but for an *adopted old broker during a restart/reattach*, bounded by a hard-coded 90s backstop plus DRAIN_MIDTURN_MS — a different code path/trigger (restart-time adoption, not a plain idle close). FEAT-064 fixed the *wording* of a restart refusal (naming what holds it) but that was for the restart case, not plain idle-close.
- Likely area to start: whatever marks a closed idle session's host midTurn, and the session-host shutdown/retirement check referenced in src/server/session-host.mjs (comment near line 90 about not presenting a bare "try again in a few seconds").
- Repro test: none yet; FEAT-197's verify-feat-197-multi-client.mjs harness incidentally measured hostWaitS 138-181 while waiting for a closed session's host to retire (see that ticket's round-3 entry) — could be a starting point for a dedicated repro.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-11 — agent
- **Filed:** through the board tool; the record was validated before it was written.
