```orchard-ticket
{
  "id": "BUG-311",
  "type": "bug",
  "title": "Two board files sharing a ticket id resolve silently to the first",
  "summary": "A second file named like an existing ticket (FEAT-126-*.md) is read as the same ticket, and board-tool silently picked the alphabetically first. On 2026-11-24 update --id FEAT-126 wrote a status line and close entry into a design spec instead of the ticket.",
  "impact_if_we_wait": "Any stray file sharing a ticket id prefix can receive ticket writes silently, corrupting a spec or hiding the real ticket update.",
  "current_need": "Refuse a duplicate ticket id loudly in board-tool and board:check instead of resolving it silently.",
  "severity": "medium",
  "area": "board tooling (scripts/board.mjs TICKET_FILE_RE; scripts/board-tool.mjs)",
  "reported": "2026-11-24",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-24",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "board-tool refuses any verb on an id that matches two or more files, naming both",
    "board:check FAILs when two files share a ticket id",
    "A must-FAIL test reproduces the mis-write on a synthesized two-file board"
  ],
  "code_refs": [
    {
      "path": "scripts/board.mjs",
      "note": "TICKET_FILE_RE derives id from the numeric capture; find/sort picks the first"
    },
    {
      "path": "scripts/board-tool.mjs",
      "note": "id resolution for update/verbs"
    }
  ],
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

# BUG-311 — Two board files sharing a ticket id resolve silently to the first

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-24 — user
- **Filed:** through the board tool; the record was validated before it was written.
