```orchard-ticket
{
  "id": "BUG-305",
  "type": "bug",
  "title": "The usage command prints two unlabelled window lines",
  "summary": "The usage command prints two separate 5h window lines with no account name on either, so the reader cannot tell which account each line is for. With more than one account in play the output is ambiguous and the reader has to guess which window belongs to which account.",
  "impact_if_we_wait": "A reader cannot tell the two 5h usage lines apart, so they misread which account has budget left and may dispatch against the wrong one or hold back the wrong one. The ambiguity defeats the purpose of the usage check before fanning out.",
  "current_need": "Label each usage window line with its account name so the reader can tell the two 5h lines apart at a glance.",
  "severity": "low",
  "area": "usage command",
  "reported": "2026-11-22",
  "reported_by": "user (another project)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-22",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "Each usage window line names the account it belongs to.",
    "With two accounts the output is unambiguous about which window is which."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "FEAT-116",
      "relation": "see_also"
    },
    {
      "id": "FEAT-119",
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

# BUG-305 — The usage command prints two unlabelled window lines

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-22 — user (another project)
- **Filed:** through the board tool; the record was validated before it was written.
