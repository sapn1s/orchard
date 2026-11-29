```orchard-ticket
{
  "id": "BUG-304",
  "type": "bug",
  "title": "Two worktrees file the same ticket number",
  "summary": "When agents work in separate worktrees of one project, each worktree has its own docs/bugs, and the board tool allocates the next id by scanning only the caller's worktree. BUG-116, BUG-117 and BUG-118 were each filed twice — once per worktree — because neither allocation saw the other's new ticket.",
  "impact_if_we_wait": "Two tickets share one id, so a later merge collides or silently overwrites one and the board index lists duplicates. Work filed in one worktree is invisible to the id allocator in another, so colliding numbers keep being minted whenever lanes run in parallel worktrees.",
  "current_need": "Allocate the next ticket id by scanning every worktree of the project, not just the caller's, or route allocation through a single shared counter, so two worktrees filing at once cannot mint the same number.",
  "severity": "medium",
  "area": "board tool / id allocation",
  "reported": "2026-11-22",
  "reported_by": "user (another project)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-22",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "Two worktrees of the same project each filing a ticket receive different ids.",
    "Id allocation accounts for tickets that exist in sibling worktrees not yet merged.",
    "A must-FAIL proof reproduces a duplicate id across two worktrees against the pre-fix allocator."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "BUG-303",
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

# BUG-304 — Two worktrees file the same ticket number

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-22 — user (another project)
- **Filed:** through the board tool; the record was validated before it was written.
