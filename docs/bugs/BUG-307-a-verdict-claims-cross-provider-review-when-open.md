```orchard-ticket
{
  "id": "BUG-307",
  "type": "bug",
  "title": "A verdict claims cross-provider review when OpenAI quota is spent",
  "summary": "When the OpenAI quota runs out, independent verification silently falls back to Claude reviewing Claude. The quota exhaustion is not shown, and the verdict does not say the cross-provider decorrelation it implies never happened, so a same-provider check is read as an independent one.",
  "impact_if_we_wait": "A verdict is trusted as cross-provider independent when it was Claude checking Claude, a false proof the whole independent-verify step exists to prevent. The reader never learns the quota was spent or that the decorrelation was lost, so a correlated failure passes as verified.",
  "current_need": "Orchestrator call: authorise one test-only round (F4/F4b and C3/C4 must stop depending on HOME state) + one IV; the code property held in r5",
  "severity": "high",
  "area": "independent verify / verdict provenance",
  "reported": "2026-11-22",
  "reported_by": "user (another project)",
  "owner": "unassigned",
  "work_state": "verified",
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
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "7123c110-6071-4ea5-99d4-a99a26918a45",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T06:41:09.196Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-quota-window",
      "note": "r4 redesign, range b3fa99d..57a4e50. REACHABLE: (1) verify-bug-307 copies live docs/bugs, fails in a clean checkout; (2) torn reach-log line for the run is skipped silently, entry stored unknown not refused. 4 UNREACHABLE (crafted). Review budget spent."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "7cb2d7c6-d29f-46cb-b711-d043d5342069",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T09:45:05.103Z",
      "author": "drain-r3-lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r5 IV mx1nhfnq-690790ca: code property HELD (torn mid-file refused, trailing partial skipped, 51/0); BROKEN on suite reproducibility: F4/F4b index the HOME reach log, C3/C4 the HOME iv-runs dir, so a fresh HOME fails 47/2. Cross-provider owed."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "b08de4e5-6bcd-4489-8968-57205eaf507a",
      "verdict": "holds",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T10:22:26.872Z",
      "author": "drain-r4-lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r6 IV mx1oto5s-c9521eb2 HOLDS: suite 52/0 under empty, poisoned, unset and degenerate HOME/XDG with an fs tracer showing no watched access; mutation-vacuity probe survived. Cross-provider owed."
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

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 7123c110-6071-4ea5-99d4-a99a26918a45 — VERDICT: BROKEN — SAME-PROVIDER (fallback: openai-quota-window; cross-provider decorrelation did not happen) — r4 redesign, range b3fa99d..57a4e50. REACHABLE: (1) verify-bug-307 copies live docs/bugs, fails in a clean checkout; (2) torn reach-log line for the run is skipped silently, entry stored unknown not refused. 4 UNREACHABLE (crafted). Review budget spent.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (drain r2)
- **r4 IV BROKEN — redesign budget spent, parked:** IV mx1gws09-caaaec44 (anthropic run 7123c110, same-provider fallback openai-quota-window; cross-provider owed) on range b3fa99d (synthetic: HEAD minus r2-r4 code hunks)..57a4e50. Classifier, refusals, conflict detection and labels otherwise held (adversarial ok 1-3, 7). REACHABLE: (1) scripts/verify-bug-307.mjs cpSyncs the live docs/bugs board, so the 43/0 is not reproducible in a clean checkout (suite must build its own scratch board). (2) readReachLog counts a torn/unparseable line in 'skipped' and verbVerified ignores that count: a run whose own (torn) record said same_provider:true is stored null/'provenance unknown' instead of refused. Note (2) under-claims (never claims cross-provider), so the core property 'never CLAIM cross-provider' held; the contract item 'unreadable log = refusal' did not. UNREACHABLE (crafted records/flags): label truncated by a 130-char --model at oneLine 200; conflict detection ignores shape-invalid sibling records; provider:null record skips the provider-mismatch check; --note text can echo label wording. Design-review budget (1 build + 1 verify, non-renewable) is SPENT: no further round in this lane. Orchestrator decision needed: accept residual (2) and fix the suite as a test-only change, or authorise one more round. Not pushable: 57a4e50 sits after 433c323 anyway.

### 2026-11-29 — orchestrator (via drain r3 lane)
- **decision: one more round, scoped to the 2 reachable findings:** ORCHESTRATOR DECISION (relayed by the drain r3 lane, 2026-11-29; the orchestrator's call, reopenable from this ticket): after the r4 IV (run 7123c110) spent the redesign budget, authorise ONE more round, scoped to the two REACHABLE findings: fix the suite so it never copies the live board and passes from a clean checkout (test-only); in the reach-log reader, skip a trailing partial line (a write in progress) and REFUSE a torn line in the middle of the file. Add tests for both, then verify once. The four UNREACHABLE (crafted) findings from r4 stay accepted residuals.

### 2026-11-29 — worker (drain r3)
- **r5 build: self-built suite board; torn mid-file reach line refused:** r5 build (both r4 REACHABLE findings). (1) SUITE (test-only): scripts/verify-bug-307.mjs no longer cpSyncs the live docs/bugs. buildSyntheticBoard() makes its own scratch board: a SYNTHETIC but realistic-state BUG-307 record carrying every verification[] shape the real board has (3 pre-r2 entries with no same_provider field, one of them openai; one r2-era same_provider:true with fallback_reason; r4 false; r4 null), an Activity log with legacy prose echoes, a neighbour ticket, and an INDEX.md in the real layout. P0 asserts it is built, not copied. (2) READER: scripts/lib/reach-tags.mjs readReachLog now returns torn[] (1-based line numbers of unparseable newline-terminated lines, i.e. mid-file corruption) and partial (an unterminated trailing line that does not parse: a write in progress, skipped). A newline-less tail that already parses as a valid record is kept. skipped still counts torn plus bad-shape lines, so reach-report is unchanged. scripts/board-tool.mjs verified refuses reach-log-unreadable when torn is non-empty, naming the line numbers; a torn trailing line is not refused. New section F: F1 mid-file torn line (it could be this run's own same-provider record) refused, nothing written; F1b torn=[2], good records kept; F2 trailing tear = partial; F2b another run not refused (stored unknown); F2c a complete same-provider record before the tail still binds; F3 a complete newline-less tail is kept; F4/F4b the REAL reach log (140 records) truncated mid-last-record (partial, one fewer record) and with one record torn mid-file (reported torn). Must-FAIL: new suite against the HEAD scripts gives 44/5 (F1, F1b, F2, F3 fail, and F4 throws a fixture error); F2b/F2c pass on both trees (anti-regression). Clean checkout: the OLD suite in a checkout without docs/bugs gives 0/1 (fixture error); the NEW suite there gives 51/0. Current tree: 51/0 (was 43/0). Real log: 0 torn, newline-terminated, so nothing is refused today. Anti-regressions: feat-215 104/0, feat-208 48/0, ticket-schema 64/0; verify-board-tool 33/1 (the (c) BUG-016 restored-row title check) is identical with HEAD's board-tool and reach-tags swapped in, so pre-existing; reach-report runs. Gate exit 0. regressed-from: BUG-307 r4 (suite board copy; readReachLog skip-all). Bucket: verification-integrity, so a clean-room IV follows (anthropic, same-provider; cross-provider owed).

### 2026-11-29 — drain-r3-lane
- **Verification recorded:** dispatch anthropic run 7cb2d7c6-d29f-46cb-b711-d043d5342069 — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — r5 IV mx1nhfnq-690790ca: code property HELD (torn mid-file refused, trailing partial skipped, 51/0); BROKEN on suite reproducibility: F4/F4b index the HOME reach log, C3/C4 the HOME iv-runs dir, so a fresh HOME fails 47/2. Cross-provider owed.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — drain-r3-lane
- **r5 IV BROKEN — parked:** r5 IV BROKEN, one-verify budget spent, PARKED for an orchestrator call. IV mx1nhfnq-690790ca (anthropic run 7cb2d7c6, same-provider; cross-provider owed), range 457af2b..82060d3. The code property HELD: a torn mid-file line is refused, a trailing partial line is skipped, and the fixer suite passes 51/0 here. The two REACHABLE findings are both about the suite: (1) F4/F4b pick out the real HOME reach log by its last two newlines, so a HOME log with one record, or an empty one, fails both checks; (2) C3/C4 read a real run from the HOME iv-runs dir, so under another HOME the suite gives 47 passed, 2 failed. Proposed fix (test-only, about 15 lines): make F4/F4b build a realistic synthetic multi-record log, or skip with a printed note when the real log has fewer than 3 records; make C3/C4 fall back to a synthetic run dir when there is no real run. Then one IV. No change made in this lane.

### 2026-11-29 — orchestrator
- **Orchestrator decision (r5 park):** ORCHESTRATOR DECISION (relayed by drain r4 lane): one TEST-ONLY round. The suite must read only fixtures and scratch dirs, never the machine's real reach log or run records; prove it passes in a fresh checkout with an empty HOME-like data dir; then ONE clean-room IV.

### 2026-11-29 — drain-r4-lane
- **r6 build (test-only: hermetic suite):** r6 test-only build, both IV r5 findings. scripts/verify-bug-307.mjs: (1) C3/C4 no longer scan $HOME/.local/state/claude-station/scratch/iv-runs; the default input is a checked-in fixture scripts/fixtures/bug-307/same-provider-run.out.txt trimmed from a REAL same-provider run out.log (IV mx1ofyqg, 2026-11-29: head lines + the record block, verbatim; no paths). BUG307_IV_RUN=<run dir> opts into a live run. (2) F4/F4b no longer read $HOME reach-tags.jsonl; they build a SYNTHETIC realistic-state log in scratch (40 records from RT.buildReachRecord: HOLDS/BROKEN mix, openai/anthropic, same-provider with two fallback reasons, finding lines with REACH tags, three tickets) and apply the same mid-last-record and mid-file truncations; a new F4 precondition asserts >=3 records and every line valid, so a degenerate log fails loudly instead of skipping. BUG307_REACH_LOG=<file> opts into a live log. No code change outside the suite. MUST-FAIL / fresh-checkout proof (git archive HEAD into /tmp, node_modules linked, XDG_STATE_HOME/ORCHARD_REACH_LOG/BUG307_IV_RUN unset): OLD suite with HOME=empty dir 47/0 with 4 checks silently SKIPPED; OLD suite with HOME holding a 1-record reach log + an iv-runs run lacking the preface 47/4 (C3, C4, F4, F4b fail); NEW suite with empty HOME 52/0, with the poisoned HOME 52/0 (unaffected), on the real machine 52/0. Anti-regressions: feat-215 104/0, feat-208 48/0, ticket-schema 64/0. regressed-from: BUG-307 r5 (its F4 and C3/C4 read HOME). Bucket: verification-integrity, so a clean-room IV follows (anthropic, same-provider; cross-provider owed). Evidence: drain-2026-11-29/r4/b307-*.txt.

### 2026-11-29 — drain-r4-lane
- **Verification recorded:** dispatch anthropic run b08de4e5-6bcd-4489-8968-57205eaf507a — VERDICT: HOLDS — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — r6 IV mx1oto5s-c9521eb2 HOLDS: suite 52/0 under empty, poisoned, unset and degenerate HOME/XDG with an fs tracer showing no watched access; mutation-vacuity probe survived. Cross-provider owed.. Typed entry in the record's verification[]; this line is an echo, not proof.
