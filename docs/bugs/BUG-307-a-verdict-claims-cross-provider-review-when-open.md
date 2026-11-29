```orchard-ticket
{
  "id": "BUG-307",
  "type": "bug",
  "title": "A verdict claims cross-provider review when OpenAI quota is spent",
  "summary": "When the OpenAI quota runs out, independent verification silently falls back to Claude reviewing Claude. The quota exhaustion is not shown, and the verdict does not say the cross-provider decorrelation it implies never happened, so a same-provider check is read as an independent one.",
  "impact_if_we_wait": "A verdict is trusted as cross-provider independent when it was Claude checking Claude, a false proof the whole independent-verify step exists to prevent. The reader never learns the quota was spent or that the decorrelation was lost, so a correlated failure passes as verified.",
  "current_need": "Show a provider quota line, and make every verdict state which provider actually reviewed and name an explicit same-provider fallback when the cross-provider path was unavailable, so a decorrelation that did not happen is never read as one.",
  "severity": "high",
  "area": "independent verify / verdict provenance",
  "reported": "2026-11-22",
  "reported_by": "user (another project)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-22",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A verdict names the provider that actually performed the review.",
    "When the cross-provider path was unavailable, the verdict says so explicitly as a same-provider fallback.",
    "Provider quota state is visible before and after a verification run."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "FEAT-116",
      "relation": "see_also"
    },
    {
      "id": "ARCH-013",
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

# BUG-307 — A verdict claims cross-provider review when OpenAI quota is spent

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-22 — user (another project)
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-24 — board tool
- **Note:** Built round 1. Hypothesis CONFIRMED (not refuted): independent-verify.mjs defaults to cross-provider (author anthropic -> verifier openai); when OpenAI quota is spent the openai dispatch aborts [quota-window] and the CAUSE-2 path falls back to anthropic in the same invocation (fellBackFrom). That fallback (and an explicit same-provider run) WAS printed to stderr at runtime but was NOT persisted: the verdict-out file and the typed verification[] entry carried only provider:anthropic, so a reader of the ticket could not tell a same-provider check from a genuine cross-provider one. Fix (additive, no migration): (a) scripts/lib/verification-source.mjs entryProblems now validates same_provider (boolean) + fallback_reason (single-line string), documented in the schema comment; scripts/board-tool.mjs verbVerified accepts --same-provider (boolean) + --fallback-reason, leak-scans the reason, and writes {same_provider:true, fallback_reason} into the entry; independent-verify.mjs computes sameProvider=(provider===authorProvider) and records the reason (openai-<abortKind> for a quota fallback, else same-provider-requested). (b) the verdict printout AND the verdict-out file now begin with 'SAME-PROVIDER (fallback: <reason>)', and the recommended board-tool command carries --same-provider --fallback-reason so the persisted entry states it. LIVE DEMO (real exhausted state, run 9d095b47): default cross-provider run -> openai ABORTED [quota-window] -> anthropic fallback -> printout+verdict-out headed 'SAME-PROVIDER (fallback: openai-quota-window)', recommended cmd includes the flags. WRITER DEMO (scratch board): --same-provider --fallback-reason recorded same_provider:true+fallback_reason in verification[]. MUST-FAIL: pre-fix board-tool rejects --same-provider/--fallback-reason as unknown-flag (field unrecordable before); HEAD had 0 occurrences of the SAME-PROVIDER notice and same_provider field, working tree has them. gate PASS (exit 0); board:check DRIFT is 4 pre-existing unrelated problems (FEAT-126, BUG-240, FEAT-170). A visible quota line already exists in npm run usage, so no new UI. High-stakes (verdict provenance): independent clean-room verify warranted. Files: scripts/lib/verification-source.mjs, scripts/board-tool.mjs, scripts/independent-verify.mjs.
