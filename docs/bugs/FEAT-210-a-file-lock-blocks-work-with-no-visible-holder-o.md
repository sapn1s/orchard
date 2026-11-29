```orchard-ticket
{
  "id": "FEAT-210",
  "type": "feature",
  "title": "A file lock blocks work with no visible holder or age",
  "summary": "A long-held file lock from one agent blocked another agent's fast-forward for about ten rounds. Nothing on the rail shows which agent holds a lock, what it covers, or how old it is, and there is no safe way to clear a lock whose holder is gone, so the blocked agent just waits.",
  "impact_if_we_wait": "A stale or long-held lock stalls other agents for hours, and the stall is invisible: no holder, no scope, no age is shown. The blocked agent cannot tell a live lock from a dead one, so it waits instead of proceeding, and real work idles behind the lock.",
  "current_need": "Show each held lock on the rail with its holder, what it covers, and its age, and offer a safe way to clear a lock whose holder is no longer alive.",
  "severity": "high",
  "area": "file locks / rail visibility",
  "reported": "2026-11-22",
  "reported_by": "user (another project)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-22",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "The rail shows each held lock with holder, covered scope, and age.",
    "A lock whose holder process is dead can be cleared through a safe, confirmed path.",
    "A blocked fast-forward surfaces the holding lock instead of waiting silently."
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

# FEAT-210 — A file lock blocks work with no visible holder or age

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-22 — user (another project)
- **Filed:** through the board tool; the record was validated before it was written.
