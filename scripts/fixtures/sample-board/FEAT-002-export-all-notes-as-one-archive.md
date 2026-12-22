```orchard-ticket
{
  "id": "FEAT-002",
  "type": "feature",
  "title": "Export all notes as one archive",
  "summary": "One button that saves every note and its attachments.",
  "impact_if_we_wait": "It stays annoying, nothing is lost.",
  "current_need": "An agent to pick it up.",
  "severity": "medium",
  "area": "export",
  "reported": "2026-12-22",
  "reported_by": "agent",
  "owner": "you",
  "work_state": "blocked",
  "human_action": "decide",
  "updated": "2026-12-22",
  "decision": {
    "id": "3370fe88-fded-40e8-842f-716c7bb8b094",
    "mode": "single",
    "question": "Which format should the export use?",
    "options": [
      {
        "key": "A",
        "label": "Zip of Markdown files",
        "what_changes": "Each note becomes a file",
        "benefit": "Opens anywhere",
        "cost": "Loses note colours",
        "why_not_obvious": "Colours may matter to some"
      },
      {
        "key": "B",
        "label": "One JSON file",
        "what_changes": "Everything in one file",
        "benefit": "Keeps every field",
        "cost": "Only this app reads it",
        "why_not_obvious": "Harder to leave the app"
      }
    ],
    "recommendation": "A",
    "recommendation_reason": "People export to read notes elsewhere.",
    "prerequisite": null,
    "stop": "taste",
    "stop_consequence": "It is the format people keep their notes in."
  },
  "decision_history": [],
  "success_criteria": [
    "The case in the summary works, shown by a test that failed before."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "FEAT-001",
      "relation": "blocks"
    }
  ],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "plan+review",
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

# FEAT-002 — Export all notes as one archive

## Diagnosis

One button that saves every note and its attachments.

## Evidence

Seen in `src/app.js` with a list of 40 notes.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-12-22 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-12-22 — worker (plan r1)
- **Decision declared:** Which format should the export use? Options: A — Zip of Markdown files; B — One JSON file. Recommended: A — People export to read notes elsewhere. Why it is the user's: taste — It is the format people keep their notes in.. Written to the record with board-tool decide; the Decide card reads the record, not this line.
