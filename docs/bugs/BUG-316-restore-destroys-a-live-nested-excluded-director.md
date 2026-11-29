```orchard-ticket
{
  "id": "BUG-316",
  "type": "bug",
  "title": "restore destroys a live nested excluded directory",
  "summary": "restore() deletes a live nested excluded directory (e.g. packages/x/node_modules): the undo point never captured it and only top-level excluded dirs are preserved in the swap.",
  "impact_if_we_wait": "A user restoring a monorepo project loses nested dependency or build dirs with no warning; they are recreatable but the report claims nothing was lost.",
  "current_need": "Design how restore keeps live nested excluded dirs: carry them into the restored tree, or refuse. Today the swap moves them to staging and deletes them.",
  "severity": "high",
  "area": "server / snapshots",
  "reported": "2026-11-29",
  "reported_by": "worker",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "After restore, every live nested excluded directory still exists in place (or the restore is refused with nothing changed), and the report lists it."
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

# BUG-316 — restore destroys a live nested excluded directory

Found by independent verify mx1azy46-7e40e8ee (BUG-266 r2, anthropic, REACHABLE). Snapshot exclusions are directory NAMES matched at any depth, so a nested node_modules is omitted from the pre-restore undo point. restore() preserves only TOP-LEVEL excluded dirs during the swap (preservedExcluded), so a nested one is renamed into the staging dir with its parent and removed with it. The data is gone from both the project and the undo point, and the report says preservedExcluded=[] with no refusal. This predates BUG-266 (initial-release behaviour). The fix needs a design choice (relocate into the restored tree when the parent survives, refuse, or keep staging), so it was routed out of the BUG-266 drain under the two-break rule.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-29 — worker
- **Filed:** through the board tool; the record was validated before it was written.
