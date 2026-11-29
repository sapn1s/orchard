```orchard-ticket
{
  "id": "BUG-280",
  "type": "bug",
  "title": "A lane can reset a shared file from HEAD, wiping uncommitted work",
  "summary": "On 2026-10-27 the BUG-278 lane ran git show HEAD:public/app.js > public/app.js several times for must-FAIL testing while another session had uncommitted work in the tree. A damage check found nothing lost this time, but the file-lock guard only blocks concurrent writes, not a whole-file reset of a file holding other tickets uncommitted hunks.",
  "impact_if_we_wait": "The next such reset can silently destroy another lane or session uncommitted work.",
  "current_need": "guard: refuse a redirect or git checkout/restore that overwrites a whole tracked file whose working copy differs from HEAD by hunks the lane did not write; point at the snapshot-and-restore form instead.",
  "severity": "high",
  "area": "lanes/file-lock",
  "reported": "2026-10-27",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-10-27",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A whole-file reset of a file carrying another lane uncommitted hunks is refused, naming the snapshot alternative"
  ],
  "code_refs": [],
  "related": [],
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

# BUG-280 — A lane can reset a shared file from HEAD, wiping uncommitted work

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-27 — agent
- **Filed:** through the board tool; the record was validated before it was written.
