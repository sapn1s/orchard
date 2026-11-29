```orchard-ticket
{
  "id": "BUG-291",
  "type": "bug",
  "title": "Clean-room vrun.mjs recorder heartbeat goes stale under openai",
  "summary": "FEAT-199 verify of commit 853e3ca went INVALID 3x: the clean-room vrun.mjs run-recorder heartbeat goes stale mid-session under the openai provider, failing the harness freshness check.",
  "impact_if_we_wait": "Independent-verify rounds under openai keep landing VERDICT-CONTRACT INVALID for reasons unrelated to the code under test, burning retries and operator time on every high-stakes fix.",
  "current_need": "Reproduce the heartbeat staleness under a long openai dispatch and either lengthen the heartbeat window or have vrun.mjs re-touch it around tool calls.",
  "severity": "medium",
  "area": "scripts/independent-verify.mjs, scripts/lib (vrun.mjs run-recorder)",
  "reported": "2026-11-07",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-07",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A long openai independent-verify session (multiple tool calls, several minutes) completes with a VALID verdict-contract citation, not an INVALID heartbeat-stale failure."
  ],
  "code_refs": [],
  "related": [],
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

# BUG-291 — Clean-room vrun.mjs recorder heartbeat goes stale under openai

## Summary
FEAT-199 independent-verify of commit 853e3ca went INVALID three separate times because the clean-room vrun.mjs run-recorder heartbeat goes stale mid-session under the openai provider, so the verifier run citation fails the harness freshness check (VERDICT-CONTRACT INVALID) even though the underlying verify work completed correctly. Seen again during a BUG-289/FEAT-204 dispatch in a related form (two separate INVALID rounds from citation-command mismatch and a failed live-precondition exit) — same INVALID-on-retry pattern recurring under openai, worth investigating alongside the specific heartbeat symptom.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-07 — agent
- **Filed:** through the board tool; the record was validated before it was written.
