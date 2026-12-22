```orchard-ticket
{
  "id": "FEAT-003",
  "type": "feature",
  "title": "Dark theme",
  "summary": "Colours that follow the system setting.",
  "impact_if_we_wait": "It stays annoying, nothing is lost.",
  "current_need": "An agent to pick it up.",
  "severity": "low",
  "area": "theme",
  "reported": "2026-12-22",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "done",
  "human_action": "none",
  "updated": "2026-12-22",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "The case in the summary works, shown by a test that failed before."
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": "claude-opus-5",
      "run_id": "sample-run-1",
      "verdict": "holds",
      "verdict_on": "2026-12-22",
      "recorded_at": "2026-12-22T16:12:12.577Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": null,
      "note": "Both themes checked on every page."
    }
  ],
  "verification_class": "fix",
  "body_slots": {
    "Diagnosis": true,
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

# FEAT-003 — Dark theme

## Diagnosis

Colours that follow the system setting.

## Evidence

Seen in `src/app.js` with a list of 40 notes.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-12-22 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-12-22 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5 run sample-run-1 — VERDICT: HOLDS — provenance unknown (no local record of this run; NOT claimed cross-provider) — Both themes checked on every page.. Typed entry in the record's verification[]; this line is an echo, not proof.
