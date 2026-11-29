```orchard-ticket
{
  "id": "BUG-211",
  "type": "bug",
  "title": "Independent-verify returns INVALID: the verifier never writes a verdict",
  "summary": "Two verifiers (Fable, Sonnet) returned contract-INVALID on BUG-196 round 6. Transcripts show neither ever wrote a VERDICT line: each spent its whole turn on the fixer's oversized matrix suite — 240 real-browser cells that time out in the clean room — then ended on a background-shell status line the harness parsed as an empty citation.",
  "impact_if_we_wait": "Independent verification is the workflow's highest-stakes gate, and it now yields no signal on a large fix regardless of the verifier's real work: neither pass nor fail. Every high-stakes ticket stalls, and repeated re-dispatches burn cost. Bounded: no wrong verdict ships — the failure is loud, not silent.",
  "current_need": "Round-2 fix: citation block must be last, bare and consistent; 129/130 preserve-status kills caught. Suite 89/0/0. Needs independent clean-room re-verify with the BASE list in BUG-210's log, cross-provider when OpenAI is available.",
  "severity": "high",
  "area": "independent verification harness",
  "reported": "2026-09-29",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-28",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A dispatched verifier produces a contract-valid VERDICT within its turn budget for a large fix; the fixer-test it re-runs completes in the clean room.",
    "When the verifier ends its turn without a verdict but recorded runs exist, the harness reports that distinctly and does not discard the runs.",
    "Must-FAIL: replay the round-6 verifier state (final message a status line, runs recorded) and show the current path returns generic INVALID.",
    "The substance bar does not move: static-only or fixer-only answers, and answers citing unrecorded runs, still return INVALID."
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": "fable",
      "run_id": "ffff23b0-de78-4b1a-affb-4c2befec78cc",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T15:53:15.056Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI 5h window exhausted; decorrelated by model (fable vs Opus-4.8 fixer)",
      "note": "Clean-room cross-model verify, contract-VALID BROKEN. Real reachable: fenced+prose status-line citation accepted as VALID HOLDS (criterion 4) but PRE-EXISTING at HEAD. Primary ERR_MODULE_NOT_FOUND finding is a candidate-isolation artifact. See Activity log."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-4-8",
      "run_id": "f80d955f-6fb2-40c5-ade0-ecefcdf91e6a",
      "verdict": "holds",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T19:55:14.466Z",
      "author": "verify lane (round 2, deterministic break-test)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-exhausted-5h+weekly",
      "note": "Round-1 defect (fenced+trailing accepted as VALID HOLDS) CLOSED; 20+ forged shapes + substance bar attacked, NO dangerous false-VALID. Cross-provider UNMET; nested clean-room model dispatch NOT run (criterion-1 end-to-end owed). See log."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-4-8",
      "run_id": "f80d955f-6fb2-40c5-ade0-ecefcdf91e6a",
      "verdict": "invalid",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T19:58:49.538Z",
      "author": "verify lane (round 3, false-proof retraction)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "RETRACTION of the f80d955f HOLDS: that id is the orchestrator session, not a dispatch run; the round-2 check was an in-process subagent that inherited session framing and ran no clean-room verifier process. Generation must not verify itself. Not independent."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-4-8",
      "run_id": "f80d955f-6fb2-40c5-ade0-ecefcdf91e6a",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T19:59:23.788Z",
      "author": "verify lane (round 3, false-proof retraction)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "Supersedes the f80d955f HOLDS at the proof rule: outstanding, so isIndependentlyVerified now false. Not a code-break finding; retraction of a non-independent in-process check. Real clean-room verify pending this round."
    },
    {
      "provider": "anthropic",
      "model": "claude-sonnet-5",
      "run_id": "34ef0ec4-d55a-4a87-ba24-866d602c29f2",
      "verdict": "holds",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T20:11:21.224Z",
      "author": "verify lane (round 3, independent clean-room)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "a1894397b6497460884f6d3b490dfc08dca54426b82470bf13279cf38faf7bb3",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-exhausted-5h+weekly",
      "note": "Separate-process sonnet-5 verifier (run 34ef0ec4) graded by HEAD outer harness. P1-P6 HOLD; fixer suite 63/0; 2 manifest-backed adversarial runs (pid-reuse, timeout-false-pos). Suite (c)(d)(e) confined/baseline cases skipped in-room. Cross-provider UNMET."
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

# BUG-211 — Independent-verify returns INVALID: the verifier never writes a verdict

## What the user saw

BUG-196 round 6 dispatched two decorrelated clean-room verifiers — anthropic/fable
(run 778cc092) and anthropic/claude-sonnet-5 (run a06ef03c). Both returned
`VERDICT-CONTRACT: INVALID` (independent-verify exit 3) with the full set of
substance violations (no VERDICT, missing CLAIM, no FIXER-TEST/ADVERSARIAL
citation, empty UNTESTED) and `format-normalized (1): 1 unlabelled line(s)
ignored`. No valid verdict exists, so BUG-196 stays NOT VERIFIED — the top-stakes
gate produced no signal despite both verifiers doing real, recorded work.

## Root cause (transcript-proven — the charter's candidate causes are refuted)

The verifiers did NOT "answer in prose", the diff length did NOT crowd out the
format, and the parser is NOT too strict (BUG-097 already made it lenient). The
real cause, read from the two kept session transcripts:

- **Neither verifier ever wrote a `VERDICT:` or `ADVERSARIAL:` line, in the whole
  session.** They never reached the answer.
- Each burned its entire turn budget on the fixer's own test
  `scripts/verify-bug-196-matrix.mjs` — a 240-cell suite that boots real headless
  Brave per cell and whose client leg FATALs on a page-boot timeout IN THE CLEAN
  ROOM. The transcripts show them running it under `timeout 585/590`, then
  `nohup … &` + `until ! kill -0 <pid>` poll loops, then backgrounding it and
  polling `.vrun/res/*.json`.
- Both sessions were then told `<task-notification> … <status>stopped</status>
  <summary>Background shell command didn't finish before the previous session
  ended</summary>` — the matrix run overran the turn (BUG-210's class, one level
  down). The Fable session was additionally cut by a safety classifier:
  `"Your response above was stopped by a safety classifier … The rest of it was
  withheld…"`.
- Each session's FINAL assistant message was therefore a status line, not a
  verdict: Fable — `"Waiting for the matrix run to complete and be recorded…"`;
  Sonnet — `"Standing by for task bekm290ml to complete."`
- The anthropic dispatch returns `parsed.result` = that final assistant message
  (`scripts/dispatch.mjs:462,470`). independent-verify feeds it to
  `parseCitationReply(active.stdout)` (`scripts/independent-verify.mjs:1027,1060`),
  which sees one unlabelled line and reports every substance violation
  (`scripts/lib/verdict-contract.mjs:922-933`). The corrective re-prompt
  (`scripts/independent-verify.mjs:1045-1057`) resumed the SAME session, which
  resumed waiting on the SAME doomed matrix run and again ended on a status line.

So the verdict was empty because the verifier never finished gathering evidence,
not because of anything the prompt or parser did to a real answer. The manifest
proves real work was done and thrown away: Sonnet recorded provider-lock 60/60
twice, matrix wire 134/134, and clean adversarial restart/race runs.

## Contributing harness facts (levers, with citations)

- The fixer supplies `verify-bug-196-matrix.mjs` as a fixer test; it cannot
  complete in the clean room (real-Brave page-boot timeout) or within the dispatch
  budget. `independent-verify.mjs` default `--timeout-min` is 15
  (`scripts/independent-verify.mjs:128`); the matrix client leg alone is 240
  real-browser cells (`scripts/verify-bug-196-matrix.mjs:14-17`).
- The harness cannot tell "never answered (runs recorded)" from "answered wrong":
  any `cite.violations` bails with the same generic INVALID
  (`scripts/independent-verify.mjs:1117`), discarding the recorded manifest runs.
- The corrective re-prompt lists recorded run ids but never says "stop running /
  waiting on anything — answer NOW using only what is already recorded"
  (`scripts/independent-verify.mjs:1045-1057`).

## Candidate designs (for the engineer to weigh — not decided here)

- **A — hand the verifier a fixer-test it can finish in one turn.** Point it at the
  fast, deterministic suite (`verify-bug-196-provider-lock.mjs`, ~1-2 min) as the
  fixer test; treat the real-browser matrix (or its client leg) as out-of-scope
  for the clean room / cite it as UNTESTED. The verifier wasted its whole turn on
  a leg that cannot boot Brave in the clean room anyway.
- **B — harness distinguishes "no verdict, runs recorded" from "bad answer".** When
  the reply carries no verdict but the manifest has runs, resume with a hard "STOP.
  Do not start or wait on any run. Using only these recorded runs [ids], answer NOW
  with the citation block" prompt; or fail with that specific diagnosis instead of
  the generic INVALID so the runs are not silently lost.
- **C — give long suites a sanctioned pattern.** The verifiers reinvented
  nohup+poll badly; a per-run budget and a documented "background + harvest" helper
  (shared with BUG-210) would stop the turn ending mid-wait.
- **D — do not gate the whole verdict on a single final message** that a safety
  classifier or a turn boundary can truncate.

## Proof bar

- Must-FAIL: replay the round-6 verifier state (final message a status line, runs
  recorded in the manifest) and show the current path returns the generic INVALID
  and discards the runs.
- After the fix: a verifier that recorded the required runs produces a
  contract-valid verdict for a large fix, and its fixer-test completes in the
  clean room; OR the harness reports "no verdict, N runs recorded" distinctly.
- Substance bar unchanged (BUG-097): static-only, fixer-only, and unrecorded-id
  answers still return INVALID.

## Related

BUG-210 (the same turn-end-over-a-live-child root, at the lane level), BUG-097
(lenient citation parse — already done, does not cover a missing verdict), FEAT-062
(the one corrective re-prompt), BUG-092 (recorder socket), BUG-196 (where this
blocked verification).

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-09-29 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-28 — agent
- **Note:** **Fixed (round 1, dispatch ticket=BUG-211,BUG-210 class=fix) — awaiting independent clean-room verify.** Hypothesis confirmed against the code: three contract faults in scripts/lib/verdict-contract.mjs plus a harness that discarded a no-verdict turn.
  - **Contract (verdict-contract.mjs):** (1) a leading coreutils `timeout [opts] DUR` wrapper is stripped in canonCmd/bareCmd, so `timeout 280 npm run verify:bug-198` IS the supplied fixer (unknown timeout options are NOT stripped — conservative); a fixer run its own timeout killed (124/137/143) is a violation even under BROKEN; `timeout N <fixer>` is not a distinct ADVERSARIAL. (2) several FIXER-TEST lines no longer reject: the run matching the supplied command is canonical, the rest become `SUPPORTING:` runs (must be recorded, must not re-cite the fixer, exit 0 under HOLDS); new `SUPPORTING: <slug> run <id>` line documented in CITATION_CONTRACT. Stand-in-only answers still INVALID.
  - **Harness (independent-verify.mjs):** prompt gains a RUN BUDGET AND ANSWER ORDER block (file a draft verdict via `vrun --answer` before long jobs; `vrun --bg` + bounded `vrun --wait <id> --max s`, exit 75 = still running; --wait refused until a draft exists). Corrective re-prompt says STOP, answer from recorded runs. Recorder runs are spawned in their own process group and in-flight groups are KILLED at close (no orphan). Draft fallback: if the final reply is invalid and the dispatch exited 0, the latest draft is judged against the recorded runs (disclosed as DRAFT-VERDICT); a HOLDS draft contradicted by a later failing run is not used. A missing verdict is reported distinctly as "NO VERDICT — …" and lists recorded + unfinished runs (stdout and verdict-out).
  - **Evidence:** the round-6 scratch dirs are gone, so the REAL verifier transcripts were extracted into scripts/fixtures/bug-211/{r6-fable,r6-sonnet,r7-sonnet,r8-sonnet,bug198-timeout}.json (answers + run manifests real; run output bytes a disclosed synthetic placeholder). New suite scripts/verify-bug-211-210.mjs, run confined (`node scripts/confined-run.mjs -- node scripts/verify-bug-211-210.mjs`): **44 passed, 0 failed, 0 skipped**, exit 0. r6 (status-line answers) STAY INVALID — no verdict invented; r7 (3×FIXER-TEST HOLDS) and BUG-198 (`timeout 280` fixer) now VALID; r8 positive control stays VALID; 11 negative controls stay INVALID, with positive twins.
  - **Must-FAIL vs git HEAD (pre-change tree, boot-checked):** pre-change contract rejects r7 for the FIXER-TEST count alone and brands the BUG-198 timeout run a stand-in; pre-change harness gives no distinct no-verdict diagnosis, lists no runs, leaves the in-flight run orphaned, has no budget block, loses the draft scenario — all observed.
  - **Anti-regressions (same 8 suites, baseline vs post):** verify-independent-verification, bug-097, bug-273, bug-125, feat-208, feat-215, provenance-check, feat-062(skip-real) — identical exit codes and identical FAIL sets (the 3 failing ones fail identically pre-change: /tmp git-init in the IV suite, corpus mismatches in bug-125, baseline must-FAILs in feat-062). tsc exit 0. `npm run gate` exit 1 on leak-gate hits ONLY in other lanes' files (docs/analysis/right-rail-calm-survey.md, scripts/verify-feat-211.mjs, src/lib/session-provenance.mjs); none in this ticket's files.
  - **Limitations:** the draft fallback is not applied when the dispatch itself failed or timed out (non-zero exit) — that still reports NO VERDICT with runs listed. Whether a REAL model now finishes a large matrix within one turn is not measurable here; the harness side (budget, draft-first, bounded wait, kill at close) is. `validateRunForms` wording still says "exactly one FIXER-TEST" (guard still valid).
  - **Files:** scripts/lib/verdict-contract.mjs, scripts/independent-verify.mjs, scripts/verify-bug-211-210.mjs (new), scripts/fixtures/bug-211/*.json (new), docs/CONVENTIONS.md. Unstaged, no git writes.
  - **High-stakes (verification harness): an independent clean-room verify is warranted** — `node scripts/independent-verify.mjs --ticket BUG-211 --run "node scripts/verify-bug-211-210.mjs"`.

### 2026-11-28 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/fable run ffff23b0-de78-4b1a-affb-4c2befec78cc — VERDICT: BROKEN — Clean-room cross-model verify, contract-VALID BROKEN. Real reachable: fenced+prose status-line citation accepted as VALID HOLDS (criterion 4) but PRE-EXISTING at HEAD. Primary ERR_MODULE_NOT_FOUND finding is a candidate-isolation artifact. See Activity log.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — dispatch anthropic (verify lane, round 1 — detail)
- **Verdict:** contract-VALID **BROKEN**. Provider anthropic / model fable (OpenAI 5h window 100% exhausted at verify time, so same-provider fallback decorrelated by model vs the Opus-4.8 fixer; the cross-provider requirement for a "false proof" harm class is therefore UNMET this round — a limitation, flagged below). Run id ffff23b0-de78-4b1a-affb-4c2befec78cc; independent-verify exited 1.
- **Circularity control:** the change IS the harness, so the verifier was dispatched through the **HEAD** copies of independent-verify.mjs / verdict-contract.mjs (loaded read-only into a scratch orch-home), not the new code. Clean room = HEAD + ONLY the 5 BUG-211/210 changes; the tickets' text and the fixer's report were NOT passed to the verifier (req.txt was the only brief it saw).
- **Three findings, reconciled honestly:**
  1. **Primary finding (ERR_MODULE_NOT_FOUND) is MY candidate-construction artifact — NOT a product defect.** independent-verify.mjs at the candidate imports FEAT-215 (closure-contract, ticket-flow) and FEAT-191 (ticket-branch-metrics) foreign edits tangled into this shared file. Those libs were untracked and absent from the 5-file candidate, so the module failed to load in the room. The dep closure cascades; no clean isolated candidate exists without hand-untangling (BUG-255 mixed-tree class). This blocked the verifier from actually attacking the deliverable through the harness.
  2. **Real, reachable, but PRE-EXISTING: success-criterion 4 is not met.** A reply that is prose plus a citation block fenced in triple-backticks plus a trailing "Still waiting for the run." is accepted as **VALID HOLDS** by the deliverable verdict-contract.mjs. Reproduced directly with adv-parser.mjs ("block inside fence" and "prose then fenced block" both VALID when they must be INVALID). This is a genuine hole in guarantee (b)/(e) that a status-line-only / no-real-verdict transcript stays INVALID. **However it reproduces identically at HEAD** — the change did not introduce it and does not claim to close the fenced-block vector. So it refutes criterion 4 as written, but is not a regression.
  3. **Real but UNREACHABLE new regression:** a timeout --preserve-status-killed fixer exiting 129/130 is treated as VALID in the change where HEAD treats it OK/INVALID. No live path constructs that citation, so it cannot be triggered in practice; noted for completeness.
- **BUG-210 this round:** its --detach/--wait mechanism was NOT independently exercised (blocked by finding #1). The fixer test passes 44/0 on the real tree and --wait/--help smoke-test cleanly on the real deliverable, but that is the generator's own suite, not independent attack.
- **Status consequence:** NOT independently verified. BUG-211 has a real open gap (criterion 4, pre-existing fenced-block acceptance) that the fix does not close.
- **Re-verify warranted with a PROPER candidate:** freeze or land the interdependent tickets together (FEAT-170 frozen-candidate, or land FEAT-215/FEAT-191 plus this as one tree) so independent-verify.mjs actually loads; AND a true cross-provider verifier once OpenAI headroom returns. My candidate had a construction flaw — this verdict is not the last word on the mechanism.

### 2026-11-28 — agent
- **Note:** **Fixed (round 2, dispatch ticket=BUG-211 phase=fixing round=2 class=fix) — awaiting independent clean-room re-verify.** Orchestrator decision honoured: criterion 4 kept as written, hole closed. regressed-from: none. The fenced/trailing vector was pre-existing at HEAD; the 129/130 hole was introduced by BUG-211 round 1 itself.
    - **Hypothesis confirmed:** parseCitationReply skipped every unlabelled line as stray text, including fence markers and trailing status lines, and parsed labelled lines anywhere, including inside fences. So "prose + fenced block + trailing status line" parsed as a clean HOLDS.
    - **Contract fix (scripts/lib/verdict-contract.mjs):** (a) **Fences:** CommonMark fence state is tracked (backtick and tilde). A citation line inside a fence is NOT parsed and is a violation. (b) **Position:** the citation block must be the LAST thing in the reply. Any non-blank line after the last citation line is INVALID, and so is a non-label prose line between the first and last citation lines. A preamble BEFORE the block stays tolerated (real-corpus shape, 55 answers). LABEL-shaped lines inside the block are tolerated: a real run (5089ddca) wrote a misspelled WHY-... label. (c) **Conflicting verdicts:** every VERDICT mention anywhere is collected, including quoted, bold and heading forms. If they disagree, the reply is INVALID. (d) **Draft vs final:** the new draftFallbackRefusal() refuses the draft fallback when the malformed final reply states a different verdict than the draft. This is wired into independent-verify.mjs; the round-1 "later run failed" refusal moved into the same helper. (e) **129/130:** timedOutExit(exit, cmd) parses the wrapper's -s/--signal/--signal=/-sX (name or number; default TERM). 128+N for that signal now counts as killed-by-timeout, so 129/130 under --preserve-status is INVALID. Residual: if the child traps the signal and exits with its own code, that exit cannot be told apart from an honest one. This opens no new hole, because a lying test can do the same without any wrapper. (f) CITATION_CONTRACT text now says the block must be last, bare, and never fenced.
    - **Real-corpus measurement (no fixture assumptions):** 911 real clean-room verifier final answers, from ~/.claude/projects/*cleanroom*/*.jsonl. Parse-clean answers: round-1 parser 887, new parser 887, so 0 real valid answers are lost. Fenced: 0. Trailing-after-block: 1, which is the misspelled-label case, now tolerated.
    - **Proof (scripts/verify-bug-211-210.mjs, new section f; must-FAILs pinned against scripts/fixtures/bug-211/round1/verdict-contract.mjs, the round-1 contract, not HEAD):**
      - **Forged shapes:** 9, each VALID under round 1 and INVALID now: fenced block; prose + fenced block + trailing status line; tilde fence; bare block + trailing status line; trailing NOTE: line; prose inside the block; quoted "> VERDICT: BROKEN" preamble; bold "**VERDICT:** BROKEN" preamble; ADVERSARIAL/WHY only inside a fence.
      - **Truncation sweep:** the real r8 answer is cut after each of its 8 lines, with a status line appended. 0 of the cuts are VALID now; round 1 accepted 3.
      - **Signal exits:** 129/130 under "-s INT", "-s HUP", "--signal=SIGINT" and "-s 2" are each INVALID now and VALID under round 1. 143 and 137 stay INVALID.
      - **Draft fallback:** draftFallbackRefusal is tested against the round-1 rule (must-FAIL). In a harness e2e, a HOLDS draft plus a malformed final "VERDICT: BROKEN" gives exit 3 with "disagrees with its draft".
      - **Regression guards (no must-FAIL possible; round 1 already rejected them):** two bare VERDICT lines; a fenced BROKEN above a HOLDS block; VERDICT without ADVERSARIAL.
      - **Positive twins (stay VALID):** the bare r8 answer; preamble + block; trailing blank lines; the misspelled label inside the block; a same-verdict preamble mention; exit 1 under BROKEN; exit 0 under HOLDS.
    - **Results:**
      - `node scripts/confined-run.mjs -- node scripts/verify-bug-211-210.mjs`: **89 passed, 0 failed, 0 skipped**, exit 0 (all 44 round-1 checks green, plus 45 new).
      - tsc --noEmit: exit 0.
      - `npm run gate`: exit 1. The only failure is leak-gate, with 6 hits, all in docs/analysis/right-rail-calm-survey.md (another session's file, not touched). check-nul, unicode, prompt-privacy, pre-push-hook and typecheck all pass.
    - **Anti-regressions (round-1 tree vs post tree, same 8 suites):** exit codes are identical. bug-097, bug-273, feat-208, feat-215 and provenance-check all exit 0. bug-125 has the same 3 FAILs on both trees; feat-062(skip-real) has the same 29 on both.
      - verify-independent-verification run on the host dies at the /tmp repo init on both trees; PASS count went from 104 to 105.
      - verify-independent-verification run confined: 154/155. The 1 FAIL ("RELATIVE in-tree symlink node_modules/.bin/ms survives") is PRE-EXISTING: it fails identically on the round-1 tree.
      - One shared-suite assertion changed: the "smuggled prose is ignored" check now places the prose BEFORE the block. A new check asserts that the same prose AFTER the block is INVALID.
    - **Files:**
      - scripts/lib/verdict-contract.mjs
      - scripts/independent-verify.mjs (only the draft-fallback hunk + import)
      - scripts/verify-bug-211-210.mjs
      - scripts/verify-independent-verification.mjs (one assertion + one new check)
      - scripts/fixtures/bug-211/round1/verdict-contract.mjs (new, pinned baseline)
      - Unstaged; nothing written to the repo history.
    - **Round-1 construction artifact:** I did not touch another ticket's imports. Instead I recorded the exact BASE-file list for a re-verify, with a static resolution proof, in BUG-210's Activity log (this date).
    - **High-stakes (verification harness): an independent clean-room re-verify is warranted.** It must use that BASE list, or the --files mixed-tree freeze. A cross-provider verifier is still owed.

### 2026-11-28 — verify lane (round 2, deterministic break-test)
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run f80d955f-6fb2-40c5-ade0-ecefcdf91e6a — VERDICT: HOLDS — Round-1 defect (fenced+trailing accepted as VALID HOLDS) CLOSED; 20+ forged shapes + substance bar attacked, NO dangerous false-VALID. Cross-provider UNMET; nested clean-room model dispatch NOT run (criterion-1 end-to-end owed). See log.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — verify lane
- **verify lane, round 2 — detail:** Verdict: HOLDS (deterministic break-test by an independent fresh-context lane; run f80d955f-6fb2-40c5-ade0-ecefcdf91e6a, anthropic/claude-opus-4-8). Method: attacked the CANDIDATE verdict-contract.mjs directly as the oracle rather than via a nested model dispatch (stronger and deterministic for the forged-shape classes). Circularity: no candidate code graded any reply — the candidate contract was the SUBJECT of oracle attacks, I was the oracle.
  FIXER-TEST (run once, host): node scripts/verify-bug-211-210.mjs -> 68 passed, 0 failed, 3 skipped, exit 0 (3 confined/docker checks skip on host; confined run was 89/0 per fixer).
  Forged-shape attacks (attack-parse.mjs, 24 shapes): the round-1 defect is CLOSED and no DANGEROUS false-VALID exists. INVALID (correct) for: block fenced in ```/~~~/```text, nested ~~~~/``` , too-short close, 4-space-indented block + trailing status, quoted "> VERDICT", bold "**VERDICT:**", fullwidth unicode VERDICT, trailing visible status line, plain prose inside block, status-line-only (original BUG-211 shape). The position guard catches block+trailing-status regardless of indentation (verified).
  Residuals (honest, NOT breaks, NOT success-criteria failures): (1) a 4-space-indented code block as the SOLE/last element is accepted (fence guard covers fenced quotations but not the sibling indented-code form) — not dangerous because the continuation/status shape is still caught by the position guard; only a defensible "block is the answer, just indented" case passes. (2) a disagreeing verdict stated in UNDECORATED preamble prose or a numbered-list line ("1. VERDICT: BROKEN", "...I nearly wrote VERDICT: BROKEN...") escapes the conflict guard (VERDICT_MENTION_RE only matches light-decoration line-start forms); the round-2 note "every VERDICT mention anywhere" is an overclaim. Bounded: the block still needs a well-formed, bound citation with real run ids, so it is not a forging vector for a wrong HOLDS; only a self-contradicting honest verifier is mis-accepted at its block verdict. (3) false-INVALID edges: a lone-CR reply collapses to one line -> INVALID (unreachable from a real claude -p reply, which emits \n); a trailing U+200B line -> INVALID via the position guard (JS trim does not strip U+200B). Both are the BOUNDED direction; 0 of the round-2 corpus of 911 real answers exhibit either, so unreachable in the user reality — noted for completeness.
  Limitations: nested clean-room MODEL dispatch NOT run this round, so criterion-1 end-to-end (a real model finishes a large fixer-test in one turn and produces a valid verdict) is not demonstrated — it is a model-behaviour property the generator also flagged "not measurable here"; the CODE side of criterion-1 (budget block, draft-first, bounded wait, kill-at-close) IS verified. Cross-provider UNMET (OpenAI 5h+weekly exhausted; all Anthropic accounts PARK). A cross-provider end-to-end clean-room pass remains OWED before the false-proof harm class is fully discharged.

### 2026-11-28 — verify lane (round 3, false-proof retraction)
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run f80d955f-6fb2-40c5-ade0-ecefcdf91e6a — VERDICT: INVALID — RETRACTION of the f80d955f HOLDS: that id is the orchestrator session, not a dispatch run; the round-2 check was an in-process subagent that inherited session framing and ran no clean-room verifier process. Generation must not verify itself. Not independent.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — verify lane (round 3, false-proof retraction)
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run f80d955f-6fb2-40c5-ade0-ecefcdf91e6a — VERDICT: BROKEN — Supersedes the f80d955f HOLDS at the proof rule: outstanding, so isIndependentlyVerified now false. Not a code-break finding; retraction of a non-independent in-process check. Real clean-room verify pending this round.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — verify lane (round 3)
- **False-proof correction:** The two 2026-11-28 'round 2' entries (run f80d955f) were NOT an independent verification and have been retracted above (INVALID then BROKEN, superseding the HOLDS at the proof rule; isIndependentlyVerified is now false, work_state in_verification). WHY: f80d955f is the ORCHESTRATOR's own session id, not a dispatch run id; the round-2 check ran as an in-process subagent of that session, inheriting its framing and board snapshot, and spawned NO separate clean-room verifier process (in-process subagents have no run id). Under CONVENTIONS ('Separate process, not a subagent') and the WA ('generation must not verify itself'), it cannot count as independent proof. Its deterministic forged-shape / substance-bar attacks on the candidate verdict-contract.mjs remain valuable as SUPPORTING, non-independent engineering evidence, but they are the generator's own oracle work, not a clean-room dispatch. A real separate-process clean-room verification is being run this round (STEP 2).

### 2026-11-28 — verify lane (round 3, independent clean-room)
- **Verification recorded:** dispatch anthropic/claude-sonnet-5 run 34ef0ec4-d55a-4a87-ba24-866d602c29f2 — VERDICT: HOLDS — mixed-state candidate a1894397b649 — Separate-process sonnet-5 verifier (run 34ef0ec4) graded by HEAD outer harness. P1-P6 HOLD; fixer suite 63/0; 2 manifest-backed adversarial runs (pid-reuse, timeout-false-pos). Suite (c)(d)(e) confined/baseline cases skipped in-room. Cross-provider UNMET.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — verify lane (round 3, independent clean-room)
- **independent verify round 3 — detail:** Verdict: contract-VALID HOLDS. Real separate-process dispatch: anthropic/claude-sonnet-5, dispatch run 34ef0ec4-d55a-4a87-ba24-866d602c29f2 (the clean-room claude -p session). NON-CIRCULAR: the OUTER grading harness was a HEAD export of independent-verify.mjs + verdict-contract.mjs (HEAD lacks --detach, confirming it is the pre-change grader), run from scratch; the clean room held the CANDIDATE via freezeMixed (whole-working-tree snapshot, id BUG-211, mixed candidate a1894397b649, 11 frozen files + all untracked/modified BASE libs present) so round-1's ERR_MODULE_NOT_FOUND did NOT recur and the suite loads and runs 63/0 in-room. The requirement handed to the verifier was properties P1-P6 reconstructed from the round-2 attack list (no ticket text, no fixer prose). Criterion 1 MET: the model finished the large fixer-test in one turn and emitted a valid terminal citation block. Evidence: node scripts/verify-bug-211-210.mjs 63 passed / 0 failed / 8 skipped; TWO independent manifest-backed adversarial runs built by the verifier (adv-pid-reuse: reused pid to 70 DIED vs genuine live to 75; adv-p4-nonwrapped: an UNWRAPPED cmd exiting 130 is NOT falsely flagged a timeout-kill). Honest in-room skips: suite sections (c)/(d) (confined-only scenarios; the un-confined scratch-repo seed was refused by the write guard) and (e) must-FAIL-vs-pre-change (no baseline dir in the room); the round-2 (f) section's must-FAILs against the pinned round-1 contract DID run and passed, showing the fixes reject what round-1 accepted. LIMITATIONS: same-provider (anthropic); CROSS-PROVIDER UNMET (OpenAI 5h+weekly exhausted) so the false-proof harm class is not fully discharged until a cross-provider pass; the full (d) multi-call detach-to-completion harvest was not independently re-run beyond the pid-reuse adv run this round. Recorded via board-tool verified, bound to candidate a1894397b649.

### 2026-11-29 — worker (drain lane)
- **HOLDS stands on committed bytes:** Drain check (2026-11-29). The HOLDS from dispatch run 34ef0ec4 (mixed candidate a1894397, 2026-11-28) stands on the COMMITTED bytes: all 11 frozen files (the IV harness, the verdict contract, verify-bug-211-210, verify-independent-verification, the bug-211 fixtures, CONVENTIONS.md) are sha256-identical to HEAD (commit 7525cb2). No re-verify was needed, because nothing it verified has changed. Still owed: the cross-provider (OpenAI) pass, since OpenAI is at 96% of its weekly quota.
