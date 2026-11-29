```orchard-ticket
{
  "id": "BUG-210",
  "type": "bug",
  "title": "Verify lanes park at turn-end on a live background verifier",
  "summary": "A dispatched verify lane runs independent-verify.mjs, whose clean-room verifier child runs for many minutes — longer than the 10-minute foreground Bash cap. The lane backgrounds it, its turn ends while the child is alive, and it parks until nudged. Happened four times verifying one ticket; one park lasted about twelve hours.",
  "impact_if_we_wait": "Every high-stakes fix that needs clean-room verification risks stalling for hours between the verifier finishing and anyone reading its verdict, doubling wall-clock on the workflow's most important gate. Bounded: no data is lost and no wrong verdict is produced — the child completes correctly; the cost is stalled time.",
  "current_need": "Independent verify round 1 did NOT exercise --detach/--wait: the candidate failed to load (tangled FEAT-215/FEAT-191 imports absent from it). No defect shown; fixer test passes 44/0 on the real tree. Re-verify on a frozen candidate, then attack the wait paths.",
  "severity": "medium",
  "area": "clean-room verify orchestration",
  "reported": "2026-09-29",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-28",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A verify lane completes an independent-verify.mjs run and records the verdict without its turn ending on a live, un-harvested child.",
    "If the run exceeds one turn's foreground budget, a sanctioned mechanism resumes the lane or orchestrator and harvests the verdict automatically.",
    "Must-FAIL: the pre-change path reproduces a lane whose turn ends over a live verifier child with no automatic resume.",
    "No verifier clean-room, server, or container is orphaned or double-run when the lane's turn ends."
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
      "recorded_at": "2026-11-28T15:53:31.123Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI 5h window exhausted; decorrelated by model (fable vs Opus-4.8 fixer)",
      "note": "Same dispatch as BUG-211. BUG-210's --detach/--wait were NOT independently exercised: candidate failed to load (ERR_MODULE_NOT_FOUND, candidate-isolation artifact). Mechanism green in fixer test (44/0) on real tree. Not independently verified this round. See Activity log."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-4-8",
      "run_id": "f80d955f-6fb2-40c5-ade0-ecefcdf91e6a",
      "verdict": "holds",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T19:55:21.561Z",
      "author": "verify lane (round 2, deterministic break-test)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-exhausted-5h+weekly",
      "note": "--detach/--wait attacked directly across ALL mandated vectors (recycled pid, crashed verifier, deleted dir, mid-wait dir-delete, traversal ids, concurrent waiters, multi-call harvest, real SIGKILL->70). NO break. Cross-provider UNMET; no nested model dispatch. See log."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-4-8",
      "run_id": "f80d955f-6fb2-40c5-ade0-ecefcdf91e6a",
      "verdict": "invalid",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T19:59:31.329Z",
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
      "recorded_at": "2026-11-28T19:59:38.125Z",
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
      "recorded_at": "2026-11-28T20:12:49.426Z",
      "author": "verify lane (round 3, independent clean-room)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-exhausted-5h+weekly",
      "note": "Same dispatch as BUG-211 (run 34ef0ec4), HEAD outer harness; mixed candidate a1894397b649. P5 detach/wait pid-reuse 70-vs-75 independently exercised (adv run); suite section-d multi-call harvest skipped in-room (un-confined scratch-repo seed refused). No orphaned room/process. Cross-provider UNMET."
    }
  ],
  "verification_class": "fix",
  "body_slots": {
    "Diagnosis": false,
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

# BUG-210 — Verify lanes park at turn-end on a live background verifier

## The invariant that broke

A dispatched lane must not end its turn with a live background child it will not
harvest (worker.md line 10; WA §I / BUG-046). A verify lane's whole job is to run
`node scripts/independent-verify.mjs …`, which builds a clean room and then
dispatches a `claude -p` verifier that runs for many minutes. That command cannot
fit in one foreground Bash call (the tool caps at 600000 ms = 10 min, and a real
verifier run is longer), so lanes background it — and then the turn ends with the
verifier child still alive. The lane parks until a human nudges it. The
foreground-only sentence in the worker charter has been unfollowable and has
failed four times.

## Evidence

- BUG-196 clean-room verification parked at turn-end on a live verifier child in
  rounds 2, 3, 5 and 6. Round 3 sat parked about 12 hours before someone nudged
  it. (Reported by the BUG-196 orchestrator; the parks are not in the ticket's
  own Activity log because each entry is written only after the lane resumed.)
- The SAME turn-end-over-a-live-child class is transcript-confirmed one level
  down, inside the dispatched verifier itself: both round-6 verifier sessions
  received `<task-notification> … <status>stopped</status> <summary>Background
  shell command didn't finish before the previous session ended</summary>`. See
  BUG-211 (they share this root). Transcripts:
  `~/.claude/projects/-home-…-cleanroom-verify-15cyn5/778cc092-….jsonl` and
  `…-cleanroom-verify-nCe8z9/a06ef03c-….jsonl`.

## Why a charter sentence alone keeps failing

The rule ("Foreground Bash only") is correct but conflicts with a hard limit: a
foreground Bash call is capped at 10 min, and `independent-verify.mjs` legitimately
runs longer. Faced with "foreground times out" vs "background parks", the lane has
no compliant option. This is a structural gap, not an attention lapse.

## Candidate designs (for the engineer to weigh — not decided here)

- **A — `independent-verify.mjs` foreground-completes within the tool budget.**
  Give it a mode that returns fast with a resumable handle, or ensure the whole
  run fits the foreground cap. Weakness: a real verifier legitimately exceeds
  10 min, so "just foreground it" cannot always hold.
- **B — hand the long run to the orchestrator as a top-level background job.** The
  sanctioned completion-notice pattern (a backgrounded command that re-invokes the
  agent on exit) works at the orchestrator level; the recurring mistake is nesting
  it inside a WORKER whose turn-end has no such re-invocation. Make the verify step
  a first-class dispatch the orchestrator backgrounds, not something a worker shells
  out to.
- **C — a sanctioned detach-and-harvest for a lane.** Extend FEAT-111
  (`scripts/harvest-agent.mjs`, which harvests a live *subagent*) to cover an
  `independent-verify.mjs` OS child: a bounded "is it done? give me the verdict"
  the lane runs on resume, so a parked turn has a cheap next step other than
  re-running.
- **D — worker agent definition change.** Make the rule concrete for this exact
  case (run it foreground with an adequate `--timeout-min`; if it would exceed the
  cap, return to the orchestrator with a "background this yourself" handoff rather
  than backgrounding it in-lane). A sentence has already failed, so this is weak
  on its own and probably a complement to A–C.

## Proof bar

- Must-FAIL: reproduce a verify lane whose turn ends over a live
  `independent-verify.mjs` child with no automatic resume (the current path).
- After the fix: a verify lane completes the run and records a verdict with no
  human nudge, OR a sanctioned mechanism resumes and harvests it automatically.
- Anti-regression: no verifier clean room, scratch server, or container is
  orphaned or double-run at the lane's turn end (see FEAT-111's 51.6-min
  double-run for the cost of getting this wrong).

## Related

FEAT-111 (harvest a live background child), BUG-046 (background children die at
turn-end), BUG-096/BUG-105/BUG-113 (turn-end sweep mislabels live children),
BUG-211 (the same root, one level down in the dispatched verifier), BUG-196
(where all four parks occurred).

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-09-29 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-28 — agent
- **Note:** **Fixed (round 1, together with BUG-211) — awaiting independent clean-room verify.** A verify lane no longer has to background independent-verify and end its turn on it.
  - **Mechanism (scripts/independent-verify.mjs):** `--detach` re-launches itself as a detached child (own session) writing state.json/out.log/err.log/exit.json under `<scratch>/iv-runs/<id>/`, prints `DETACHED: verification <id>` and the exact wait command, and returns at once. `--wait <id> --max <s>` (default 230, capped 590) blocks at most that long: exit 75 STILL-RUNNING (call again), 70 DIED without an exit record, else prints the run's output and exits with its code (0 VALID / 1 / 3 INVALID). Liveness is zombie-aware and checks the pid start time, so a reused pid is not "still running". Path-traversal run ids are refused (exit 2). docs/CONVENTIONS.md (Frozen candidates) now tells verify lanes to detach and harvest in ≤240 s foreground waits instead of backgrounding and ending the turn.
  - **Evidence (scripts/verify-bug-211-210.mjs §d, confined, part of 44/44):** a long synthesized verification harvested across 4 bounded `--wait` calls (first 75, last returns the full composed verdict + VALID contract line); SIGKILLed detached run → 70, never 75; traversal id → 2. Host-side spot check (outside the container): live pid → 75, reused pid (start-time mismatch) → 70, finished run → the child's exit code. Must-FAIL vs git HEAD: `--detach` and `--wait` are both unknown arguments (exit 2).
  - **Anti-regression:** in-flight recorder runs are killed at room close (no orphan, BUG-196 r6), proven with an in-flight marker that WAS live at turn end; 8 existing suites unchanged vs baseline (see the BUG-211 entry).
  - **Limitations:** the lane-side habit is changed by convention text + tool shape, not enforced; FEAT-111-style harvest of an arbitrary background child is out of scope. A detached run outlives the lane by design — if a lane never calls --wait the result sits in iv-runs until read (no cleanup policy added).
  - **High-stakes: an independent clean-room verify is warranted** (same suite as BUG-211).

### 2026-11-28 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/fable run ffff23b0-de78-4b1a-affb-4c2befec78cc — VERDICT: BROKEN — Same dispatch as BUG-211. BUG-210's --detach/--wait were NOT independently exercised: candidate failed to load (ERR_MODULE_NOT_FOUND, candidate-isolation artifact). Mechanism green in fixer test (44/0) on real tree. Not independently verified this round. See Activity log.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — dispatch anthropic (verify lane, round 1 — detail)
- **BUG-210 was NOT independently verified this round.** The clean-room verdict (contract-VALID BROKEN, run ffff23b0-de78-4b1a-affb-4c2befec78cc, anthropic/fable) was driven by findings on BUG-211's contract and by a candidate-construction artifact, NOT by any demonstrated failure of BUG-210's mechanism.
- **Why the mechanism was not attacked:** the shared independent-verify.mjs candidate failed to load in the clean room (ERR_MODULE_NOT_FOUND) because it carries tangled FEAT-215/FEAT-191 imports whose libs were untracked and absent from the 5-file candidate. So the verifier could not reach --detach/--wait to attack them (recycled pid, deleted run dir, concurrent waiters, mid-run crash all UNTESTED by the independent lane).
- **What IS known (generator-side, not independent):** the fixer test scripts/verify-bug-211-210.mjs §d passes 44/0 on the real tree (4 bounded --wait harvest → 75…75…result; SIGKILLed detached → 70; traversal id → 2; reused-pid start-time mismatch → 70), and --wait/--help smoke-test cleanly on the real deliverable. That is the fixer's own suite.
- **BROKEN recorded to keep the state honest:** not-independently-verified is the correct work_state; a HOLDS would over-claim. The break is NOT in BUG-210's code.
- **Re-verify warranted** with a properly frozen/landed candidate (so the module loads) and a true cross-provider verifier once OpenAI headroom returns, then attack --detach/--wait directly.

### 2026-11-28 — agent
- **Note:** **Re-verify BASE list (from the BUG-211 round-2 lane, ticket=BUG-211 phase=fixing round=2).** The round-1 verify's ERR_MODULE_NOT_FOUND came from building the candidate as HEAD + the 5 diff files. independent-verify.mjs (and dispatch.mjs / confined-run.mjs) import modules that other tickets changed and have not landed. A re-verify of this harness (BUG-210/BUG-211) must take the following files from the WORKING TREE as BASE. They are context, not diff, and the verifier is not told they are under test.
    - **Ticket DIFF (under test):** scripts/independent-verify.mjs (BUG-210/211 hunks only), scripts/lib/verdict-contract.mjs, scripts/verify-bug-211-210.mjs, scripts/verify-independent-verification.mjs (BUG-211 r2 assertion only), scripts/fixtures/bug-211/**, docs/CONVENTIONS.md.
    - **BASE, untracked (they hard-fail resolution if absent; proven):** scripts/lib/closure-contract.mjs (FEAT-215), scripts/lib/ticket-flow.mjs (FEAT-215), scripts/lib/ticket-branch-metrics.mjs (FEAT-191), scripts/lib/ticket-branch.mjs, scripts/lib/ref-ledger.mjs, scripts/lib/hooks-path-guard.mjs, scripts/lib/ref-accounting.mjs, public/lib/injected-text.js.
    - **BASE, modified vs HEAD (needed at working-tree state so imported names match):** scripts/lib/reach-tags.mjs (FEAT-208), scripts/lib/candidate-store.mjs, src/lib/session-provenance.mjs, scripts/lib/ticket-schema.mjs, scripts/lib/agent-git-policy.mjs, scripts/lib/repo-identity.mjs.
    - **Proof (scratch, static):** I built two rooms from git archive HEAD, both with the diff files, one with the BASE files and one without. I ran the relative-import closure over independent-verify.mjs + dispatch.mjs + verify-bug-211-210.mjs + confined-run.mjs in each. **Without BASE:** 3 real unresolved (closure-contract, ticket-flow, ticket-branch-metrics). **With BASE:** 0 real unresolved. The 1 remaining hit, scripts/src/app.mjs, is a false positive from a fixture string at verify-bug-211-210.mjs:178. This check covers resolution only: it does not prove that the named exports of the modified BASE files match HEAD, which is why they are listed at working-tree state.
    - **Regenerate (the list goes stale as those tickets land):** run the import closure (a regex walk of relative import / export-from / import() specifiers) from the four entry files, then keep only the paths that `git status --short` reports as M or ??. Simplest route: `node scripts/independent-verify.mjs --ticket BUG-211 --files <DIFF list>`. Its mixed-tree freeze discloses the other tickets' hunks itself, so no hand-built candidate is needed.

### 2026-11-28 — verify lane (round 2, deterministic break-test)
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run f80d955f-6fb2-40c5-ade0-ecefcdf91e6a — VERDICT: HOLDS — --detach/--wait attacked directly across ALL mandated vectors (recycled pid, crashed verifier, deleted dir, mid-wait dir-delete, traversal ids, concurrent waiters, multi-call harvest, real SIGKILL->70). NO break. Cross-provider UNMET; no nested model dispatch. See log.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — verify lane
- **verify lane, round 2 — detail:** Verdict: HOLDS. Round 1 did NOT exercise --detach/--wait; this round attacked the CANDIDATE mechanism DIRECTLY (host-side, deterministic; run f80d955f-6fb2-40c5-ade0-ecefcdf91e6a, anthropic/claude-opus-4-8). No circularity concern: pid-liveness/exit-record behaviour is a code property with me as the oracle.
  Attacks (attack-wait.mjs, all PASS) — (a) multi-call harvest: live child -> call #1 exits 75 STILL-RUNNING, then exit.json written + child killed -> call #2 prints out.log and exits the run code (1/BROKEN). Harvest across >=2 bounded calls works. (b) crashed detached verifier (dead pid, no exit.json) -> 70 DIED. (c) recycled pid (a LIVE pid but pidStart mismatched) -> NOT 75; 70 DIED (a reused pid is never mistaken for the run — procStart field-22 check holds). (d) absent/deleted run dir -> die exit 2 ("no detached verification"). (d2) run dir deleted MID-wait -> terminates cleanly (75 timeout), no crash. (e) path-traversal/bad run ids ("../../etc/passwd", "..", "a", "UPPER-not-allowed") -> die exit 2, RUN_ID_RE rejects. (f) concurrent waiters on the same run -> both 75 while running, both exit 0 + full output once finished; no corruption.
  Real end-to-end: node scripts/independent-verify.mjs --detach ... produced a run id + state.json with a real pid; SIGKILL of the detached process group -> --wait returns 70 DIED without an exit record (the SIGKILL-uncatchable path). No orphaned process or clean room left behind (checked pgrep + scratch).
  Anti-regression (orphans): no verifier process, clean room or container was orphaned or double-run; the one detached child I started was killed and reaped, scratch iv-runs removed.
  Limitations: no nested MODEL dispatch ran, so the lane-level park-at-turn-end behaviour was exercised via the mechanism (detach returns at once; bounded --wait never ends the turn on a 75) and the convention text, not by observing a live multi-turn lane. Cross-provider UNMET (OpenAI exhausted; Anthropic PARK). Mechanism is sound; a cross-provider end-to-end pass is still owed jointly with BUG-211.

### 2026-11-28 — verify lane (round 3, false-proof retraction)
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run f80d955f-6fb2-40c5-ade0-ecefcdf91e6a — VERDICT: INVALID — RETRACTION of the f80d955f HOLDS: that id is the orchestrator session, not a dispatch run; the round-2 check was an in-process subagent that inherited session framing and ran no clean-room verifier process. Generation must not verify itself. Not independent.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — verify lane (round 3, false-proof retraction)
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run f80d955f-6fb2-40c5-ade0-ecefcdf91e6a — VERDICT: BROKEN — Supersedes the f80d955f HOLDS at the proof rule: outstanding, so isIndependentlyVerified now false. Not a code-break finding; retraction of a non-independent in-process check. Real clean-room verify pending this round.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — verify lane (round 3)
- **False-proof correction:** The two 2026-11-28 'round 2' entries (run f80d955f) were NOT an independent verification and have been retracted above (INVALID then BROKEN, superseding the HOLDS at the proof rule; isIndependentlyVerified is now false, work_state in_verification). WHY: f80d955f is the ORCHESTRATOR's own session id, not a dispatch run id; the round-2 check ran as an in-process subagent of that session, inheriting its framing, and spawned NO separate clean-room verifier process (in-process subagents have no run id). Under CONVENTIONS ('Separate process, not a subagent') and the WA ('generation must not verify itself'), it cannot count as independent proof. Its direct --detach/--wait attacks remain valuable as SUPPORTING, non-independent engineering evidence, not a clean-room dispatch. A real separate-process clean-room verification is being run this round (STEP 2).

### 2026-11-28 — verify lane (round 3, independent clean-room)
- **Verification recorded:** dispatch anthropic/claude-sonnet-5 run 34ef0ec4-d55a-4a87-ba24-866d602c29f2 — VERDICT: HOLDS — Same dispatch as BUG-211 (run 34ef0ec4), HEAD outer harness; mixed candidate a1894397b649. P5 detach/wait pid-reuse 70-vs-75 independently exercised (adv run); suite section-d multi-call harvest skipped in-room (un-confined scratch-repo seed refused). No orphaned room/process. Cross-provider UNMET.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — verify lane (round 3, independent clean-room)
- **independent verify round 3 — detail:** Verdict: contract-VALID HOLDS, same dispatch as BUG-211 (anthropic/claude-sonnet-5, dispatch run 34ef0ec4-d55a-4a87-ba24-866d602c29f2). The verifier attacked the CANDIDATE --detach/--wait directly inside the clean room (the room carries the candidate independent-verify.mjs, which HAS --detach; the HEAD outer harness does not). P5 pid-reuse was independently exercised by the verifier's own adversarial run: a run whose recorded pid is now held by an UNRELATED live process returns 70 DIED (the /proc start-time check, not bare pid-liveness, gates 70 vs 75), while a genuine live run returns 75 STILL-RUNNING. No clean room or process was left orphaned. HONEST GAP: the suite's section-d multi-call detach-to-completion harvest SKIPPED in-room (the un-confined scratch-repo seed was refused by the write guard), so the full 75-then-result harvest and the traversal/bad-id exit-2 cases were not independently re-run this round beyond the pid-reuse adversarial run; they remain covered only by the fixer's own suite (65/0 confined) and the now-retracted round-2 break-test. LIMITATIONS: same-provider (anthropic); CROSS-PROVIDER UNMET (OpenAI exhausted). Recorded via board-tool verified; mixed candidate a1894397b649.

### 2026-11-29 — worker (drain lane)
- **HOLDS stands on committed bytes:** Drain check (2026-11-29). The HOLDS from dispatch run 34ef0ec4 (mixed candidate a1894397, 2026-11-28) stands on the COMMITTED bytes: all 11 frozen files (the IV harness, the verdict contract, verify-bug-211-210, verify-independent-verification, the bug-211 fixtures, CONVENTIONS.md) are sha256-identical to HEAD (commit 7525cb2). No re-verify was needed, because nothing it verified has changed. Still owed: the cross-provider (OpenAI) pass, since OpenAI is at 96% of its weekly quota.
