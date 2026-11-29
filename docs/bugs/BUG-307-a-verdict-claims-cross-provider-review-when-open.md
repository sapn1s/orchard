```orchard-ticket
{
  "id": "BUG-307",
  "type": "bug",
  "title": "A verdict claims cross-provider review when OpenAI quota is spent",
  "summary": "When the OpenAI quota runs out, independent verification silently falls back to Claude reviewing Claude. The quota exhaustion is not shown, and the verdict does not say the cross-provider decorrelation it implies never happened, so a same-provider check is read as an independent one.",
  "impact_if_we_wait": "A verdict is trusted as cross-provider independent when it was Claude checking Claude, a false proof the whole independent-verify step exists to prevent. The reader never learns the quota was spent or that the decorrelation was lost, so a correlated failure passes as verified.",
  "current_need": "Design review: the same-provider mark must not depend on typed flags; derive it from the run record. r3 tightening committed, not re-verified. Cross-provider verify owed.",
  "severity": "high",
  "area": "independent verify / verdict provenance",
  "reported": "2026-11-22",
  "reported_by": "user (another project)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-29",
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
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1a8fhw-de02343d",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T03:41:30.729Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r2 BROKEN: lower-case --id bypassed run-record check; r2 correcting re-record allowed provider swap/duplicate and left unmarked entry. r3 removes the allowance, normalises id, refuses --same-provider vs cross-provider record; 31/0; not re-verified (two-break)."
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

# BUG-307 — A verdict claims cross-provider review when OpenAI quota is spent

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-22 — user (another project)
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-24 — board tool
- **Note:** Built round 1. Hypothesis CONFIRMED (not refuted): independent-verify.mjs defaults to cross-provider (author anthropic -> verifier openai); when OpenAI quota is spent the openai dispatch aborts [quota-window] and the CAUSE-2 path falls back to anthropic in the same invocation (fellBackFrom). That fallback (and an explicit same-provider run) WAS printed to stderr at runtime but was NOT persisted: the verdict-out file and the typed verification[] entry carried only provider:anthropic, so a reader of the ticket could not tell a same-provider check from a genuine cross-provider one. Fix (additive, no migration): (a) scripts/lib/verification-source.mjs entryProblems now validates same_provider (boolean) + fallback_reason (single-line string), documented in the schema comment; scripts/board-tool.mjs verbVerified accepts --same-provider (boolean) + --fallback-reason, leak-scans the reason, and writes {same_provider:true, fallback_reason} into the entry; independent-verify.mjs computes sameProvider=(provider===authorProvider) and records the reason (openai-<abortKind> for a quota fallback, else same-provider-requested). (b) the verdict printout AND the verdict-out file now begin with 'SAME-PROVIDER (fallback: <reason>)', and the recommended board-tool command carries --same-provider --fallback-reason so the persisted entry states it. LIVE DEMO (real exhausted state, run 9d095b47): default cross-provider run -> openai ABORTED [quota-window] -> anthropic fallback -> printout+verdict-out headed 'SAME-PROVIDER (fallback: openai-quota-window)', recommended cmd includes the flags. WRITER DEMO (scratch board): --same-provider --fallback-reason recorded same_provider:true+fallback_reason in verification[]. MUST-FAIL: pre-fix board-tool rejects --same-provider/--fallback-reason as unknown-flag (field unrecordable before); HEAD had 0 occurrences of the SAME-PROVIDER notice and same_provider field, working tree has them. gate PASS (exit 0); board:check DRIFT is 4 pre-existing unrelated problems (FEAT-126, BUG-240, FEAT-170). A visible quota line already exists in npm run usage, so no new UI. High-stakes (verdict provenance): independent clean-room verify warranted. Files: scripts/lib/verification-source.mjs, scripts/board-tool.mjs, scripts/independent-verify.mjs.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run mx1a8fhw-de02343d — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — r2 BROKEN: lower-case --id bypassed run-record check; r2 correcting re-record allowed provider swap/duplicate and left unmarked entry. r3 removes the allowance, normalises id, refuses --same-provider vs cross-provider record; 31/0; not re-verified (two-break).. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker
- **two-break: route to design review:** Round 2 IV mx1a8fhw-de02343d (anthropic, same-provider) BROKEN, 4 reachable findings: (1) lower-case --id bypassed the run-record lookup; (2) the r2 correcting re-record allowance admitted a provider swap; (3) a cross-provider run could be re-recorded as same-provider; (4) the unmarked original entry stayed standing after correction. Same property (a same-provider check never reads as cross-provider) broken twice via different paths, so two-break STOP: no third IV. r3 tightening (scripts/board-tool.mjs verbVerified): the allowance is removed (any repeat of a run+verdict is a duplicate), the ticket id is normalised before the reach lookup, and --same-provider against a run whose own record says same_provider:false is refused (same-provider-contradicts-run). verify-bug-307 31/0 (D7/D8/D8b are new; the IV's adversarial cases on r2 are the must-FAIL). Anti-regressions: bug-225 95/0, feat-208 48/0, feat-215 104/0. Residual for design review: a run with no local reach record (another machine, pre-r2) still relies on the operator typing --same-provider. Suggested direction: board-tool derives the mark from the run record or IV output, never from flags. Cross-provider verify owed (OpenAI at 96% weekly).

### 2026-11-29 — worker (drain r2)
- **design review (WA §N): REDESIGN:** Non-author reviewer (anthropic session 7c18fc27, prompt+output in drain-2026-11-29/r2/bug-307-review.*) decided REDESIGN, budget 1 build round + 1 independent verify, non-renewable. PATH-FOUND at r3 bytes: board-status verificationLines and the UI Proof slot never rendered same_provider, so a marked same-provider entry printed like any verdict; write side failed open (reach-log read error swallowed, ticket-mismatch skipped the check, absent field read as cross-provider). Scope: one decorrelation(entry) classifier (cross-provider only on stored same_provider:false written from the run's own reach record; absent = unknown; lookup error = refusal), printed by every renderer. OUT OF SCOPE (stated per the review): --author-provider on independent-verify is operator-supplied (default anthropic); a wrong value there still yields a wrong same_provider:false. regressed-from: BUG-307 r2/r3.

### 2026-11-29 — worker (drain r2)
- **r4 build (the redesign):** Classifier decorrelation(entry)/decorrelationLabel in public/lib/ticket-record.js (re-exported by scripts/lib/verification-source.mjs): same_provider false -> cross-provider, true -> SAME-PROVIDER, absent/null -> 'provenance unknown'. board-tool verified: reach-log read error -> refusal reach-log-unreadable; record matched by run_id alone (ticket ignored); conflicting records -> run-record-conflict; stores same_provider always (false only from a record saying false; true from record or --same-provider; else null); echo always states the label. Renderers: board-status verificationLines and the UI Proof slot print the label (.tvr-decor, warn colour for SAME-PROVIDER, muted italic for unknown). Suite verify-bug-307.mjs: 43/0 fixed; 28 pass/15 fail against the HEAD (r3) scripts copy (must-FAIL: all 15 are the new/changed checks). Visual: real 527-ticket board copied to a scratch server (synthetic: +1 cross-provider, +1 legacy unknown entry on BUG-266 copy), Brave headless light/dark/420px: labels render, no overlap. Anti-regressions: feat-215 104/0, feat-208 48/0, ticket-schema 64/0, feat-191-land 244/0, mixed-state-verify (confined) 32/0; bug-119 3F, feat-166 x2 5F each, migrate-tickets 9F, bug-225 timeout: all identical on HEAD (pre-existing). Existing unmarked entries now read 'provenance unknown' until re-recorded (honest reading).
