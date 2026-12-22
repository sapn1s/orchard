```orchard-ticket
{
  "id": "ARCH-001",
  "type": "architecture",
  "title": "One owner for where notes are stored",
  "summary": "Three modules each work out the storage path. BUG-004 and FEAT-002 both come from that.",
  "impact_if_we_wait": "It stays annoying, nothing is lost.",
  "current_need": "An agent to pick it up.",
  "severity": "medium",
  "area": "storage",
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
  "related": [
    {
      "id": "BUG-004",
      "relation": "blocks"
    },
    {
      "id": "FEAT-002",
      "relation": "blocks"
    }
  ],
  "recurrence_evidence": [
    "BUG-001",
    "BUG-004"
  ],
  "verification": [],
  "verification_class": "arch",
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

# ARCH-001 — One owner for where notes are stored

## Diagnosis

Three modules each work out the storage path. BUG-004 and FEAT-002 both come from that.

## Evidence

Seen in `src/app.js` with a list of 40 notes.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-12-22 — agent
- **Filed:** through the board tool; the record was validated before it was written.
