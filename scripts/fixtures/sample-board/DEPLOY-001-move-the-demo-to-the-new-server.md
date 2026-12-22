```orchard-ticket
{
  "id": "DEPLOY-001",
  "type": "deploy",
  "title": "Move the demo to the new server",
  "summary": "The demo still runs on the old machine.",
  "impact_if_we_wait": "It stays annoying, nothing is lost.",
  "current_need": "An agent to pick it up.",
  "severity": "low",
  "area": "hosting",
  "reported": "2026-12-22",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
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
  "verification": [],
  "verification_class": "docs-only",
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

# DEPLOY-001 — Move the demo to the new server

## Diagnosis

The demo still runs on the old machine.

## Evidence

Seen in `src/app.js` with a list of 40 notes.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-12-22 — agent
- **Filed:** through the board tool; the record was validated before it was written.
