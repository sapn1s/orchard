```orchard-ticket
{
  "id": "BUG-285",
  "type": "bug",
  "title": "A background repaint closes an open drawer add-form and drops its focus",
  "summary": "An empty drawer add-form (mount, env, port, service) closed itself and dropped focus on any background repaint (container-status response, live-session event): paint() removed the focused input, Chrome fired blur on it, and commit-on-blur saw empty text and closed the form. A second click worked only because the status was cached.",
  "impact_if_we_wait": "The first click on + Add mount appears to do nothing on a container project: the input focuses for a moment and the form disappears.",
  "current_need": "Fixed in the same change as BUG-283 r3 (render-caused blur never commits; focus carried across repaints). Needs the independent verify that BUG-283 r3 gets.",
  "severity": "medium",
  "area": "ui/settings-drawer",
  "reported": "2026-10-28",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "in_progress",
  "human_action": "none",
  "updated": "2026-10-28",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "One click on + Add mount on a container project leaves the input focused 3 s later",
    "Background repaints while typing in an add-form keep the form open, the text, and the focus, and save nothing"
  ],
  "code_refs": [],
  "related": [
    {
      "id": "BUG-283",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "b464b88b-bb60-4909-8fcc-79c56bc98937",
      "verdict": "broken",
      "verdict_on": "2026-10-28",
      "recorded_at": "2026-10-28T09:18:32.928Z",
      "author": "dispatch anthropic (verify r1, property b)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "BUG-285 property: an open add-form must keep focus/text through background repaints. A refused Enter in one form steals focus to a DIFFERENT open add-form (focus carry-over doesn't check current form); banner overlaps the refused input after scroll."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "f17bc5f2-a513-4c0c-a6e6-ed86fca0acb3",
      "verdict": "broken",
      "verdict_on": "2026-10-28",
      "recorded_at": "2026-10-28T09:18:35.410Z",
      "author": "dispatch anthropic (verify r1, property c)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "Blur-commit rows (dockerfile/image/money/list) save a truncated value on a background repaint — the same render-blur mechanism BUG-285 fixed for add-forms, but left on these rows; now actively corrupts data."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "396c0b60-7cdf-48ff-8b53-3c2ebca7976c",
      "verdict": "broken",
      "verdict_on": "2026-10-28",
      "recorded_at": "2026-10-28T10:16:48.524Z",
      "author": "verify r4 property c",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "Same run as BUG-283 property c: an add-form closes on a late successful save, losing text typed after Enter; an unbound free-text field (custom global model id) loses its text and focus on repaint()."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "7e9349f9-c4a2-4e4f-b1dd-78387b60ed00",
      "verdict": "broken",
      "verdict_on": "2026-10-28",
      "recorded_at": "2026-10-28T11:00:58.696Z",
      "author": "verify r5 property c",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "Same run as BUG-283 (c): focus dropped to BODY when leaving an empty or client-refused add-form for another field; repaint() removes the container card (Base image, Dockerfile) while typing, losing keystrokes."
    }
  ],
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

# BUG-285 — A background repaint closes an open drawer add-form and drops its focus

Older than BUG-283: the pre-BUG-283 drawer fails scripts/verify-bug-283-no-render-loop.mjs (1c) and (2b): focus BODY 3 s after the click, form gone after a background repaint. The current drawer passes. BUG-283 r1 turned the same mechanism into an unbounded PATCH loop once a refused draft was re-rendered (see BUG-283 r3). Fix and evidence: BUG-283 Activity log, worker (BUG-283 fixing r3).

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-28 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-10-28 — dispatch anthropic (verify r1, property b)
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run b464b88b-bb60-4909-8fcc-79c56bc98937 — VERDICT: BROKEN — BUG-285 property: an open add-form must keep focus/text through background repaints. A refused Enter in one form steals focus to a DIFFERENT open add-form (focus carry-over doesn't check current form); banner overlaps the refused input after scroll.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-28 — dispatch anthropic (verify r1, property c)
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run f17bc5f2-a513-4c0c-a6e6-ed86fca0acb3 — VERDICT: BROKEN — Blur-commit rows (dockerfile/image/money/list) save a truncated value on a background repaint — the same render-blur mechanism BUG-285 fixed for add-forms, but left on these rows; now actively corrupts data.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-28 — dispatch anthropic (verify r1 — BROKEN)
- **Verdict: BROKEN** (shared fix with BUG-283 r3). Independent clean-room CDP attack (anthropic claude-opus-5-5): the add-forms themselves hold (230 repaintLive() calls while typing kept the form open, text exact, focus on the input, 0 writes), so BUG-285's own namesake property survived. BUT the same render-caused-blur mechanism BUG-285 fixed for the add-forms was LEFT on the other blur-commit rows (dockerfile/image/money/list), which now save a truncated value on a background repaint (run f17bc5f2…), and a refused Enter's focus carry-over steals focus from a different open add-form (run b464b88b…). Full findings + decision (not self-fixed; fix round recommended) in BUG-283 Activity log, dispatch anthropic (verify r1 — consolidated).

### 2026-10-28 — verify r4 property c
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 396c0b60-7cdf-48ff-8b53-3c2ebca7976c — VERDICT: BROKEN — Same run as BUG-283 property c: an add-form closes on a late successful save, losing text typed after Enter; an unbound free-text field (custom global model id) loses its text and focus on repaint().. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-28 — worker (BUG-283 fixing r4)
- **r4 redesign + verify:** Shared fix with BUG-283 r4 (one edit model + one commit path in public/lib/drawer.js; see BUG-283 Activity log, "BUG-283 fixing r4 (redesign)" and "verify r4 consolidated"). The namesake property holds in the new suite scripts/verify-bug-283-r4-edit-model.mjs (F1 rows and F4 two-form focus, must-fail on r3) and in verify-bug-283-no-render-loop 18/18. Independent verify r4 property (c), run 396c0b60-7cdf-48ff-8b53-3c2ebca7976c: BROKEN via two paths: an add-form closes on a late successful save, losing text typed after Enter; the custom global model id field is outside the edit model and loses text and focus on repaint(). Two-break STOP: routed to design review with BUG-283.

### 2026-10-28 — verify r5 property c
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 7e9349f9-c4a2-4e4f-b1dd-78387b60ed00 — VERDICT: BROKEN — Same run as BUG-283 (c): focus dropped to BODY when leaving an empty or client-refused add-form for another field; repaint() removes the container card (Base image, Dockerfile) while typing, losing keystrokes.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-28 — worker (BUG-283 fixing r5)
- **r5 + verify r5:** Shared with BUG-283 r5 (see its Activity log: "BUG-283 fixing r5 (final bounded round)" and "verify r5 consolidated"). Property (c) re-attack, run 7e9349f9-c4a2-4e4f-b1dd-78387b60ed00: r4 breaks held; BROKEN via two new paths (focus to BODY when leaving an empty or client-refused add-form for another field; repaint() swapping the container card for a loading stub while typing). Final-round STOP; routed to owner with BUG-283.
