```orchard-ticket
{
  "id": "BUG-317",
  "type": "bug",
  "title": "restore can prune its own undo point, then delete the live tree",
  "summary": "restore() protects only the target in the pre-restore prune, not the undo point it just made. If keep or more snapshots are dated after now (clock stepped back), the undo point is pruned and restore still swaps and deletes the old tree. Code-traced by the BUG-266 design reviewer, pre-existing since BUG-007, not yet executed.",
  "impact_if_we_wait": "After a clock step-back, a restore can destroy the live project state with no undo point left. Rare (needs a clock regression), but the loss is total and silent.",
  "current_need": "Reproduce with keep=1 and a future-dated target, then make create() never prune its own new id and make restore assert the undo tree exists and is complete right before it deletes the old tree.",
  "severity": "high",
  "area": "server / snapshots",
  "reported": "2026-11-29",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A must-FAIL probe (keep=1, target createdAt in the future) shows the undo point pruned and the live state lost on the pre-fix code.",
    "create() never prunes the snapshot it just created.",
    "restore() refuses, with the project untouched, if the undo tree is missing or incomplete at the moment it would delete the swapped-out tree."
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

# BUG-317 — restore can prune its own undo point, then delete the live tree

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-29 — agent
- **Filed:** through the board tool; the record was validated before it was written.
