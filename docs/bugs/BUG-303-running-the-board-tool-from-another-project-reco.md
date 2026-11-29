```orchard-ticket
{
  "id": "BUG-303",
  "type": "bug",
  "title": "Running the board tool from another project records onto Orchard's board",
  "summary": "The board tool resolves its board from where the script lives, not from the project the caller is in. Run from another repo without ORCHARD_BOARD_TOOL_ROOT set, it reads and writes Orchard's docs/bugs. A session in a sibling project recorded six ARCH-006 verification results onto Orchard's unrelated ARCH-006, and files tickets, updates and verdicts against the wrong board with no warning.",
  "impact_if_we_wait": "Foreign verdicts, tickets and log entries land silently on Orchard's board. A HOLDS recorded for another project's ARCH-006 becomes a false proof on Orchard's ticket of the same id. Cross-project contamination corrupts the record the board exists to keep honest.",
  "current_need": "Resolve the board from the caller's own repository root, or refuse when the working directory is not the board's project and ORCHARD_BOARD_TOOL_ROOT is unset. Today's guard only checks tickets.ts exists under the script's root, always true for Orchard.",
  "severity": "high",
  "area": "board tool / root resolution",
  "reported": "2026-11-22",
  "reported_by": "user (another project)",
  "owner": "unassigned",
  "work_state": "done",
  "human_action": "none",
  "updated": "2026-11-24",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "The board tool invoked from a different project's working directory, with no ORCHARD_BOARD_TOOL_ROOT, does not read or write Orchard's docs/bugs.",
    "It either targets the caller repo's own board or refuses with a message naming the mismatch.",
    "ORCHARD_BOARD_TOOL_ROOT and the scratch test-suite path keep working unchanged.",
    "A must-FAIL proof reproduces a foreign write landing on Orchard's board against the pre-fix code."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "ARCH-006",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "806ad0ec-f9db-421a-b060-eb58ba5106c8",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T01:09:19.812Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "59e425eb49eaca204fe110f51a35afd01deec0ddc564a55265c26131ecf94793",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "c1971a9b-488a-4fe2-8573-598ea4a97011",
      "verdict": "holds",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T01:16:11.024Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "110513ae68fd979252cc83b4369c410832c81486e15a380b0452eaa2383730fb",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "3c9d8a1a-e179-45cd-908a-0bac762116e9",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T19:39:46.338Z",
      "author": "commit-captain (worker)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-quota-exhausted",
      "note": "Exact commit tree HEAD+BUG-303 hunks. Removed cwd: env-set path throws uv_cwd ENOENT (req 3 regression); env-unset throws instead of no-board-root refusal. Fixed: cwd read after env check, removed cwd -> null."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "e265448b-8fbf-4c65-9e48-3b0e72a29155",
      "verdict": "holds",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T19:53:17.072Z",
      "author": "commit-captain (worker)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-quota-exhausted",
      "note": "Verified the exact committed tree (ecf09d4, tree 1be85c07) after the removed-cwd fix. Existing board-tool suites: identical pass/fail vs HEAD baseline."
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

# BUG-303 — Running the board tool from another project records onto Orchard's board

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-22 — user (another project)
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-22 — board tool
- **Note:** **Fix (BUG-303, round 1):** hypothesis confirmed — board-tool.mjs root = opts.root || ORCHARD_BOARD_TOOL_ROOT || DEFAULT_ROOT (install dir); cwd never consulted (board.mjs/board-status.mjs/arch-watch.mjs already use env||cwd; only board-tool had the install-dir default for the BOARD path; DEFAULT_ROOT still used for tool code imports). New shared resolver resolveBoardRoot() in scripts/lib/board-path.mjs (env > nearest ancestor of cwd with a board, stopping at the git toplevel; else null); board-tool refuses code no-board-root, exit 1. Demo (scratch /tmp/b303.sh, output): (a) orchard cwd query -> BUG-303 found, ok:true. (b) scratch project cwd, env unset, update --log -> written to scratch proj board (1 hit), orchard docs/bugs tree hash 82bee8fcad2d2d44 before == after. (c) cwd with .git and no board -> ok:false no-board-root, exit=1; /tmp also exit=1. (d) must-FAIL: synthesized pre-fix variant (root:=install-dir stand-in) run from the scratch project cwd wrote to the install-dir board (1 hit) and 0 to the cwd project. Anti-regression: verify-feat-191-lifecycle 56 PASS 0 FAIL (incl. F3). verify-feat-097-board-tool under confined-run has commit-verb FAILs citing pre-existing board drift (ORPHAN INDEX ROW FEAT-162), not run pre-change so unattributed. Not independently verified (OpenAI quota exhausted); high-stakes board write path, independent verify owed. Files: scripts/board-tool.mjs, scripts/lib/board-path.mjs, scripts/lib/board-path.d.mts.

### 2026-11-22 — board tool
- **Note:** **Follow-up:** verify-feat-097-board-tool commit-verb FAILs vs a synthesized pre-fix board-tool (root line reverted; suite copy pointed at it), both under confined-run, no git writes: post-fix 4 FAIL, pre-fix 4 FAIL, FAIL lists IDENTICAL (diff empty; a red gate refuses the commit / refusal carries gate lines / commit succeeds once green (board-drift FEAT-162 orphan row) / commit reports sha). Pre-existing, not caused by BUG-303; no fix needed. Temp copies removed.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 806ad0ec-f9db-421a-b060-eb58ba5106c8 — VERDICT: BROKEN — mixed-state candidate 59e425eb49ea. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run c1971a9b-488a-4fe2-8573-598ea4a97011 — VERDICT: HOLDS — mixed-state candidate 110513ae68fd. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — commit-captain (worker)
- **Verification recorded:** dispatch anthropic run 3c9d8a1a-e179-45cd-908a-0bac762116e9 — VERDICT: BROKEN — Exact commit tree HEAD+BUG-303 hunks. Removed cwd: env-set path throws uv_cwd ENOENT (req 3 regression); env-unset throws instead of no-board-root refusal. Fixed: cwd read after env check, removed cwd -> null.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — commit-captain (worker)
- **Verification recorded:** dispatch anthropic run e265448b-8fbf-4c65-9e48-3b0e72a29155 — VERDICT: HOLDS — Verified the exact committed tree (ecf09d4, tree 1be85c07) after the removed-cwd fix. Existing board-tool suites: identical pass/fail vs HEAD baseline.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — commit-captain (worker)
- **Note:** Committed ecf09d4 (code only: board-path.mjs, board-path.d.mts, board-tool.mjs BUG-303 hunks; board files left for board-tool commit). Round 1 IV 3c9d8a1a on the exact commit tree BROKEN: a removed cwd made the tool throw uv_cwd ENOENT even with ORCHARD_BOARD_TOOL_ROOT set (regression) and threw instead of refusing when unset. Fix: resolveBoardRoot reads cwd only after the env check and treats a removed cwd as no board; the refusal message no longer calls process.cwd() unguarded. Round 2 IV e265448b HOLDS on tree 1be85c07 (= committed tree). Residuals from the verifier: relative env root + removed cwd still throws (identical to pre-change); a non-git dir under a boarded parent writes the parent's board (the stated nearest-ancestor rule). verify-board-tool 27/7 and verify-feat-097 identical on HEAD baseline (pre-existing env failures).
