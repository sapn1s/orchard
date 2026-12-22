```orchard-ticket
{
  "id": "BUG-004",
  "type": "bug",
  "title": "Deleting a note leaves its attachments behind",
  "summary": "Removing a note deletes its row but not the files attached to it.",
  "impact_if_we_wait": "The disk fills up slowly.",
  "current_need": "An agent to pick it up.",
  "severity": "high",
  "area": "storage",
  "reported": "2026-12-22",
  "reported_by": "agent",
  "owner": "agent",
  "work_state": "in_progress",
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
      "run_id": "sample-run-2",
      "verdict": "broken",
      "verdict_on": "2026-12-22",
      "recorded_at": "2026-12-22T16:12:12.233Z",
      "author": "verifier (r1)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": null,
      "note": "Attachments shared by two notes are deleted with the first one."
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

# BUG-004 — Deleting a note leaves its attachments behind

## Diagnosis

Removing a note deletes its row but not the files attached to it.

## Evidence

Seen in `src/app.js` with a list of 40 notes.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-12-22 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-12-22 — worker (fix r1)
- **Note:** Reproduced: three files stay after deleting a note.

### 2026-12-22 — verifier (r1)
- **Verification recorded:** dispatch anthropic/claude-opus-5 run sample-run-2 — VERDICT: BROKEN — provenance unknown (no local record of this run; NOT claimed cross-provider) — Attachments shared by two notes are deleted with the first one.. Typed entry in the record's verification[]; this line is an echo, not proof.
