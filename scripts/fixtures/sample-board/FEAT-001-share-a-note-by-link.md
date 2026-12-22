```orchard-ticket
{
  "id": "FEAT-001",
  "type": "feature",
  "title": "Share a note by link",
  "summary": "A read-only link to one note.",
  "impact_if_we_wait": "It stays annoying, nothing is lost.",
  "current_need": "An agent to pick it up.",
  "severity": "medium",
  "area": "sharing",
  "reported": "2026-12-22",
  "reported_by": "agent",
  "owner": "you",
  "work_state": "blocked",
  "human_action": "decide",
  "updated": "2026-12-22",
  "decision": {
    "id": "aaf16555-f3db-499e-83e8-e56863fbe29e",
    "mode": "single",
    "question": "Should a shared link expire?",
    "options": [
      {
        "key": "A",
        "label": "After 30 days",
        "what_changes": "Links stop working",
        "benefit": "Old links do not pile up",
        "cost": "People must share again",
        "why_not_obvious": "Some links are meant to stay"
      },
      {
        "key": "B",
        "label": "Never",
        "what_changes": "Links work until removed",
        "benefit": "Nothing breaks later",
        "cost": "Forgotten links stay open",
        "why_not_obvious": "Easy to forget one"
      }
    ],
    "recommendation": "A",
    "recommendation_reason": "Forgotten links are the larger risk.",
    "prerequisite": null,
    "stop": "taste",
    "stop_consequence": "It decides who can still read a note next year."
  },
  "decision_history": [],
  "success_criteria": [
    "The case in the summary works, shown by a test that failed before."
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "plan+review",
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

# FEAT-001 — Share a note by link

## Diagnosis

A read-only link to one note.

## Evidence

Seen in `src/app.js` with a list of 40 notes.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-12-22 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-12-22 — worker (plan r1)
- **Decision declared:** Should a shared link expire? Options: A — After 30 days; B — Never. Recommended: A — Forgotten links are the larger risk. Why it is the user's: taste — It decides who can still read a note next year.. Written to the record with board-tool decide; the Decide card reads the record, not this line.
