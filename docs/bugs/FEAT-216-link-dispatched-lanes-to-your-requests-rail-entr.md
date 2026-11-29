```orchard-ticket
{
  "id": "FEAT-216",
  "type": "feature",
  "title": "Link dispatched lanes to Your-requests rail entries",
  "summary": "Link each dispatched lane to the user's request in the Your-requests rail, with state and one-click open of the lane's full report.",
  "impact_if_we_wait": "Lane final messages are written for the orchestrator, so the user cannot see what a lane did for their request. The orchestrator stays: pure relay costs only $8-16/30d; it caught lane errors in 20 of 65 judgment turns.",
  "current_need": "The FEAT-126 rail has only 9 requests ever declared, no lane is linked to one, and its jump links were removed. Evidence: research/orchestrator-relay/DATA.md. Build after FEAT-215 (shared files).",
  "severity": "medium",
  "area": "Your-requests rail (FEAT-126)",
  "reported": "2026-11-28",
  "reported_by": "orchestrator",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-28",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "Each dispatched lane is linked to the user request it serves",
    "The rail shows the lane's state",
    "One click opens the lane's full report"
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

# FEAT-216 — Link dispatched lanes to Your-requests rail entries

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-28 — orchestrator
- **Filed:** through the board tool; the record was validated before it was written.
