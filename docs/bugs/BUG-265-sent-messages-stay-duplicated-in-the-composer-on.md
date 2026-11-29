```orchard-ticket
{
  "id": "BUG-265",
  "type": "bug",
  "title": "Sent messages stay duplicated in the composer on snapshot failure",
  "summary": "In a session whose start snapshot fails, every sent message is delivered but its text reappears in the composer as a duplicate. The server emits the snapshot failure as a non-fatal error BEFORE the start ack; the client misread any pre-ack non-fatal error as a refused start and ran rollBackPendingStart, refilling the just-cleared composer while the send went through.",
  "impact_if_we_wait": "Any session hitting a non-fatal startup warning leaves a composer duplicate on every send, and it self-perpetuates: the rollback closes the socket, so the next send re-starts and re-warns. Bounded to display correctness; the message is sent and nothing is lost.",
  "current_need": "Mark non-fatal advisory errors so the client never treats one as a pre-ack refusal; keep genuine refusal recovery intact.",
  "severity": "high",
  "area": "composer / client event handling",
  "reported": "2026-10-16",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "done",
  "human_action": "none",
  "updated": "2026-11-24",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "After a successful send in a session whose start snapshot failed, the composer is EMPTY and the message is not duplicated.",
    "A non-fatal ADVISORY error arriving while a start is pending does not run rollBackPendingStart (no composer refill, no socket close).",
    "Genuine pre-ack refusals (fatal, and retryable survivor-drain / rebuild-hold) still recover as before.",
    "A must-FAIL proof against a synthesized pre-fix client (advisory guard removed) refills the composer."
  ],
  "code_refs": [
    {
      "path": "public/app.js",
      "symbol": "onEvent error case",
      "note": "advisory guard before the pre-ack rollback chain"
    },
    {
      "path": "src/server/agent-bridge.ts",
      "note": "non-fatal advisory emits marked advisory:true"
    },
    {
      "path": "src/server/events.ts",
      "symbol": "StationEvent error variant",
      "note": "advisory?: boolean"
    }
  ],
  "related": [
    {
      "id": "BUG-029",
      "relation": "see_also"
    },
    {
      "id": "BUG-149",
      "relation": "see_also"
    },
    {
      "id": "BUG-215",
      "relation": "see_also"
    },
    {
      "id": "BUG-038",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "2d367f0d-6ca8-4fe3-9c89-9fcb6ee363ec",
      "verdict": "holds",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T20:10:20.682Z",
      "author": "commit-captain (worker)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-quota-exhausted",
      "note": "Exact commit tree 53065693 (HEAD 675236d + BUG-265 lines only), committed as afae7f2."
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

# BUG-265 — Sent messages stay duplicated in the composer on snapshot failure

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-16 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-24 — commit-captain (worker)
- **Verification recorded:** dispatch anthropic run 2d367f0d-6ca8-4fe3-9c89-9fcb6ee363ec — VERDICT: HOLDS — Exact commit tree 53065693 (HEAD 675236d + BUG-265 lines only), committed as afae7f2.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — commit-captain (worker)
- **Note:** Committed afae7f2 (code only). Built the commit tree from HEAD 675236d + only BUG-265's lines: the app.js advisory guard in onEvent, the events.ts advisory?: boolean field, the nine advisory: true flags on non-fatal emit sites in agent-bridge.ts (applied to HEAD's lines; the rest of agent-bridge's uncommitted BUG-159/FEAT-197 work left unstaged), and the verify script. Gate PASS. Fixer script: 6 passed / 2 failed identically on this tree and the full dev tree (both harness artefacts per the verifier: the ack lands ~20 ms after the advisory so pending=false/live=true is the settled state; the script also exits 0 despite failures). Independent verify 2d367f0d HOLDS on the exact tree. Verifier residuals: only 2 of 9 advisory emit sites triggered for real; resume/fork starts with a failing snapshot driven only by injected frames; container projects not driven; the fixer script's exit code cannot signal a regression.
