```orchard-ticket
{
  "id": "BUG-318",
  "type": "bug",
  "title": "restore fails on read-only directories and reports a finished swap as failed",
  "summary": "restore() of a readable project holding a 0555 dir throws a raw EACCES from rmSync(staging) and leaves a stray staging dir. Nested: the swap happened but failure is reported. Top-level: rolls back but untyped. No data lost. Identical on origin/main, so it predates BUG-266. A 0644 project root also gives an empty snapshot, not a fatal error.",
  "impact_if_we_wait": "Projects with read-only dirs (Go module cache, vendored trees, container-written 0555 dirs) get a restore that claims failure after succeeding, or a raw error, plus a stray staging dir per attempt.",
  "current_need": "A staging-removal helper that restores u+w on dirs before deleting; a completed swap never reported as failed; type the top-level rollback restore-rolled-back; root X_OK check.",
  "severity": "medium",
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
    "Restore of a readable tree with a 0555 dir (top-level and nested) succeeds, leaves no staging dir, and keeps that dir 0555.",
    "A cleanup failure after a completed swap is a warning on a successful restore, never a failure.",
    "A failed swap that rolls back cleanly is typed restore-rolled-back.",
    "create() on a 0644 project root is fatal."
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

# BUG-318 — restore fails on read-only directories and reports a finished swap as failed

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-29 — agent
- **Filed:** through the board tool; the record was validated before it was written.
