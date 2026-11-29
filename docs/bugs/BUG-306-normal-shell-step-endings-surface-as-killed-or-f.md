```orchard-ticket
{
  "id": "BUG-306",
  "type": "bug",
  "title": "Normal shell-step endings surface as killed or failed agent notices",
  "summary": "Most 'agent ended' notices marked killed or failed are the normal completion of an internal shell step, not a real agent dying. The notices do not distinguish a benign internal end from a genuine failure, so the reader learns to ignore them and can miss a real one.",
  "impact_if_we_wait": "A stream of killed/failed notices for normal internal shell steps trains the reader to ignore agent-ended notices, so a genuine agent failure hides in the noise. The signal that an agent really died is lost among benign ends.",
  "current_need": "Distinguish a normal internal shell-step end from a real agent failure in the notice, filtering or marking the benign ones so a genuine failure stands out.",
  "severity": "medium",
  "area": "agent-ended notices",
  "reported": "2026-11-22",
  "reported_by": "user (another project)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-22",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A normal internal shell-step end is not shown as a killed or failed agent.",
    "A genuine agent failure remains visible and distinguishable from benign ends."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "BUG-239",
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

# BUG-306 — Normal shell-step endings surface as killed or failed agent notices

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-22 — user (another project)
- **Filed:** through the board tool; the record was validated before it was written.
