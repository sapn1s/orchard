```orchard-ticket
{
  "id": "BUG-272",
  "type": "bug",
  "title": "onboard never installs the ARCH-023 pre-push hook before a project`s first push",
  "summary": "scripts/onboard.mjs sets up a project (board, convention docs) but never runs scripts/install-hooks.mjs, so the hooks directory keeps only .sample files. Every host push path calls checkPrePushHook and fails closed when the ARCH-023 pre-push gate is absent, so a project`s first push is refused. Observed live in an onboarded project after BUG-268.",
  "impact_if_we_wait": "Every newly-onboarded project hits a hard push refusal on its first push with no hook, until someone knows to run install-hooks by hand. The refusal looks like a station bug rather than a one-time setup step, and users lose a round each time a new project is set up.",
  "current_need": "Decide whether onboard.mjs should call installPrePushHook for the project it onboards, idempotently. The refusal already prints the exact fix (node scripts/install-hooks.mjs <repo>), so no message change is needed.",
  "severity": "medium",
  "area": "onboard / push-gate",
  "reported": "2026-10-24",
  "reported_by": "worker (dispatch, fixing r1)",
  "owner": "unassigned",
  "work_state": "done",
  "human_action": "none",
  "updated": "2026-11-19",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "Onboarding a project installs or verifies the ARCH-023 pre-push hook in its hooks directory, idempotently, via installPrePushHook (no bespoke hook writing).",
    "A foreign/pre-existing pre-push hook is never overwritten (installPrePushHook already refuses that) and onboarding surfaces the refusal instead of failing silently.",
    "Must-FAIL demonstration: a freshly-onboarded scratch repo has no pre-push hook before the change and an in-force hook after, confirmed by checkPrePushHook.",
    "Already-onboarded projects without the hook are covered by a documented one-liner (node scripts/install-hooks.mjs <repo>) or a migration pass."
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "4ed5457a-af80-4df0-91f1-12efe877180e",
      "verdict": "holds",
      "verdict_on": "2026-10-24",
      "recorded_at": "2026-10-24T20:11:59.966Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "23c494a7629b0444887a20d7b338676290d99d4b9b0e7bd7c7e54dc5349e7ad8",
      "verify_mode": "mixed-state",
      "note": "onboard installs ARCH-023 hook + install-hooks --all-registered repair; 43/43 confined, onboard 57/57, arch-023 68/68; found+fixed 4 edges (fatal-abort, nested-repo, chmod-repair reporting, unreadable/dangling foreign clobber)"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "e7556d0b-0877-4f91-88e1-99ff14129122",
      "verdict": "broken",
      "verdict_on": "2026-10-24",
      "recorded_at": "2026-10-24T21:20:27.299Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "1d4d683dc7e38fa33f35701a94dbf863ab38342e6b20a894ef02df2a68358b56",
      "verify_mode": "mixed-state",
      "note": "r3: user-facing props + all regression suites HOLD. BROKEN only on the 'all 25 hits fit cap' claim — a fixed cap cannot keep ALL hits as paths grow; real behaviour is as-many-as-fit + a '+N more -> orchard-leak-check' pointer. Over-claim, not a defect. Two-break STOP."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "ed4fcfa1-5d95-4ce0-a2e4-6da2565a136d",
      "verdict": "broken",
      "verdict_on": "2026-10-24",
      "recorded_at": "2026-10-24T21:51:10.388Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "c92a212a9ccf7bc94ddac0406e7a4fd4b90aabd64fbeb1a4db4c47c58083e45f",
      "verify_mode": "mixed-state",
      "note": "r3 current. Single-branch commit+push, both r2 fail-open fixes, budget+abort-reason HOLD; acceptance (fresh agent, refusal-only) PASS. BROKEN only on MULTI-REF push (groups.size>1: each ref-group is a separate child gate, outside the summaryFail re-order). Needs a unified FAIL path. Two-break STOP."
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a1f466-8079-79f3-b78f-7d6bda6b14e6",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T15:23:15.649Z",
      "author": "worker (BUG-272/ARCH-023 fixing r4)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "9dac041aadf9b6d7405ddaa80b54e476f9960bab4839a5ee16650eee511568ad",
      "verify_mode": "mixed-state",
      "note": "install-hooks --all-registered --check ignores --check: installs an absent hook and exits 0."
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a1f468-fd70-7390-8dee-df850aa3e0db",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T15:26:20.058Z",
      "author": "worker (BUG-272/ARCH-023 fixing r4)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "e831a04234330ce3e890771820cee34b2dd4a64d14b4b5754c7670c61aabd2b8",
      "verify_mode": "mixed-state",
      "note": "r4 --check fix held (P14 47/0); new: an oversized first hit (multi-KB path) is printed past the budget and host-capped mid-path without a (+N more) pointer. Two-break STOP."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "87f3a8aa-ddfc-4bf5-b1cf-bbde9f22de19",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T15:58:30.064Z",
      "author": "worker (ARCH-023/BUG-272 fixing r7)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "4f2e5774e23590656d97fd42e924282b3f23114b7a7591bd12db30b0c3f83b55",
      "verify_mode": "mixed-state",
      "note": "Formatter-bound refusals held (fuzz, huge hits, multibyte, multi-group). THIRD break of the bound: a staged path with ~40 embedded newlines makes the cannot-read-blob ABORT 106 lines / 16415 chars (per-line clip, no line-count bound). STOP."
    },
    {
      "provider": "anthropic",
      "model": "opus",
      "run_id": "522cc244-78e0-415a-a53d-012c98bdddc7",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T23:05:06.517Z",
      "author": "adjudicator (r8)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "955b5932d408f4379cb503f11c8e9e8204e0127b733e3aec3d929b9c7fadb564",
      "verify_mode": "mixed-state",
      "note": "r8 escaping held for console ABORTs; non-console exits break the bound: ENOBUFS uncaught dump (21 KB) on >1 MB index, inherited git stderr. Fixed r8b: summary exit guard + captured git stderr + 1 GiB buffer."
    },
    {
      "provider": "anthropic",
      "model": "opus",
      "run_id": "1b6d406f-1d78-465e-9059-6b2844d9bfc2",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T23:11:35.507Z",
      "author": "adjudicator (r8)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "ea976d523f5cb4dfbbd49e299c4365dc64a0b40676cb058b38f5f91b61f25c3d",
      "verify_mode": "mixed-state",
      "note": "4000 bound held on every exit incl. r8b guard; only finding: U+061C not in the hand-listed escape set. r8c: escape by Unicode category Cc/Cf/Zl/Zp."
    },
    {
      "provider": "anthropic",
      "model": "opus",
      "run_id": "4a2eff12-c3bd-4334-928c-e6d6ee417f93",
      "verdict": "holds",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T23:43:27.857Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "20677923c740527b4dda91c2d5f770b774dcf6ca5f83c7b2ec5f17007a9c0111",
      "verify_mode": "mixed-state",
      "note": "final IV under careless-agent threat model: summary cap and escaping hold on every non-PASS exit; r7, push-range, bug-272-r3, bug-272 regressions re-run green."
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

# BUG-272 — onboard never installs the ARCH-023 pre-push hook before a project`s first push

## What happened

An onboarded project (committed after BUG-268) attempted a push; it was refused with the message that the pre-push leak-gate hook is not installed.

## Investigation

- The refusal text is produced by checkPrePushHook in scripts/lib/pre-push-hook.mjs and surfaced by the three host push paths: src/server/git.ts:461 (dashboard), src/server/runtime/claude-runtime.ts:380,457 (agent shim), scripts/lib/release.mjs:525 (release).
- The affected project`s effective hooks directory (which resolves to its .git/hooks, with no hooks-path override) held only the stock .sample files from its original repo init. The ARCH-023 pre-push hook was NEVER installed.
- Root cause in Orchard: scripts/onboard.mjs has no reference to install-hooks / installPrePushHook / pre-push. Onboarding a project does everything EXCEPT install the push gate, so the first push is always refused.
- The sanctioned installer is node scripts/install-hooks.mjs [<repo>] (wraps installPrePushHook). It only writes the hook FILE into the effective hooks directory; it does not alter any repository settings. The affected project has no hooks-path override, so nothing beyond the file write was needed.

## Fix applied this round (operational, not code)

Ran node scripts/install-hooks.mjs <repo> for the affected project. No existing pre-push hook to back up (only .sample files). Confirmed in force with the same checkPrePushHook the push path runs:

    install-hooks: pre-push leak gate installed at <repo>/.git/hooks/pre-push
    install-hooks: pre-push leak gate in force at <repo>/.git/hooks/pre-push   (--check, exit 0)

Installed hook is orchard-pre-push-leak-gate v2 (ARCH-023), naming the Orchard checkout`s scripts/leak-gate.mjs (which exists). The project can now push.

## Note on the refusal message (charter step 4)

No message change needed: checkPrePushHook already appends the exact copy-paste fix — install it with: node <orchard>/scripts/install-hooks.mjs <repo> — to every refusal reason. The reported text was a truncation of that fuller message.

## Related

Same onboarding + leak-gate surface as BUG-268 (container leak-gate refusal) and BUG-269 (onboard ships the token roster). Those describe onboarding/leak-gate migration gaps; this is the push-gate install gap in the same onboard.mjs.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-24 — worker (dispatch, fixing r1)
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-10-24 — worker (dispatch, fixing r2) — own-project exemption missing on the PUSH path
- **Scope follow-on:** r1 installed the ARCH-023 pre-push hook for the affected project (the private uploader project — label `[private project B (uploader)]`). That immediately exposed a SECOND defect on the same push-gate surface: the installed hook refused the user's `git push` with `FAIL — 410 hit(s) in 36 file(s)`, every visible hit being that project's OWN registered name in its OWN repo.
- **Root cause (verified):** the FEAT-156 own-project exemption is only ever applied when a caller passes `--own-project=<name>`. The commit path supplies it (src/server/leak-gate-host.ts → ownProjectArgs). The pre-push hook runs the gate straight from git (`node scripts/leak-gate.mjs --summary --push-range --push-remote=$1`) with NO name, and the gate never derived one itself (ARCH-010 comment: "the gate never derives a project identity itself"). So on every push the own name was a hit in every file.
- **Fix (structural):** new shared resolver `scripts/lib/own-project.mjs` (+ `.d.mts`) holds the ONE match — the registered project whose `hostPath` realpath's to exactly this repo's git toplevel (exactly one owner, else []). `leak-gate.mjs` now calls it to resolve `--own-project` when NO caller supplied one and it is not TREE mode (the publish gate still never waives a project name). `src/server/leak-gate-host.ts` (`ownProjectNamesFor` + async twin) was refactored to delegate to the SAME resolver, so there is a single derivation, not two. The installed hook calls Orchard's gate directly, so the fix takes effect with NO hook reinstall (confirmed: the affected project's installed hook names the Orchard checkout's `scripts/leak-gate.mjs`).
- **Scope guard:** exemption applies ONLY to the project registered at that exact path; another project's name in this repo is still a hit. Proven by a scratch must-FAIL: repo registered as project X (dir named for X) containing X's and Y's names, run through push-range with NO `--own-project` → X waived (registry-resolved), Y a hit. The gate's own checkout still refuses the exemption (self-checkout guard), verified by `npm run gate` ("1 name(s) supplied, 0 waivable").
- **Before/after on the REAL artifact (the affected project's real repo, read-only, exact hook command):** BEFORE `FAIL — 410 hit(s) in 36 file(s)` (403 under label `[private project B (uploader)]` + 7 `[personal email]`). AFTER `FAIL — 7 hit(s) in 4 file(s)` — the 403 own-name hits are waived; 7 remain.
- **Remaining REAL hits (NOT the own name; user must resolve before `git push` succeeds):** 7 `[personal email]` hits, all role mailboxes at the project's OWN public web domain, published on the site (a noreply address in .env.example:83; a privacy address in app/privacy/page.js:176; a support address in app/terms/page.js:133; a contact address in components/layout/Footer.js:17/20/22/23). These are a generic email-shape class the own-project exemption never covers. Fix: commit a `.leakgate-allow` into the pushed branch with 4 `match:<the exact address> because: <reason>` lines (verified to parse), one per distinct mailbox (noreply, privacy, support, contact) at that domain. For push-range the allowlist that counts is the one carried at the PUSHED TIP, so it must be committed on the branch, not just left on disk.
- **Anti-regression (all green, run with the orchard git-shim scrubbed from PATH so scratch repos use real git — scratch dirs only, no real repo touched):** feat-156 73/73, feat-130 173/173, bug-268 leak-check 19/19, bug-268 leak-check-client 43/43, arch-023 push-range 68/68. `npm run gate` PASS (exit 0, leak-gate + typecheck).
- **Independent verify STILL OWED:** this is a session-lifecycle / leak-gate (security-adjacent) change self-verified inside a 25-min unblock timebox; an independent clean-room pass (scripts/independent-verify.mjs --ticket BUG-272) is warranted before close.
- **Files changed (unstaged; user commits):** scripts/lib/own-project.mjs (new), scripts/lib/own-project.d.mts (new), scripts/leak-gate.mjs, src/server/leak-gate-host.ts.

### 2026-10-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 4ed5457a-af80-4df0-91f1-12efe877180e — VERDICT: HOLDS — mixed-state candidate 23c494a7629b — onboard installs ARCH-023 hook + install-hooks --all-registered repair; 43/43 confined, onboard 57/57, arch-023 68/68; found+fixed 4 edges (fatal-abort, nested-repo, chmod-repair reporting, unreadable/dangling foreign clobber). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-24 — worker (dispatch, fixing r1)
- **Fix built + verified:** Orchestrator decision (no design fork — build it): scripts/onboard.mjs now installs the ARCH-023 pre-push hook via installPrePushHook (new installPushGateHook step), honouring core.hooksPath, upgrading an older Orchard hook, and NEVER clobbering a foreign hook (lstat+content fail-safe guard refuses before the installer runs; a symlink/non-regular/unreadable entry is treated as foreign). A non-git or nested-in-another-repo target is a clean SKIP. One-shot repair: scripts/install-hooks.mjs --all-registered [--dry-run] reads registry.json and installs/verifies every registered repo, reporting each one it changed; dry-run writes nothing. Independent-verify (anthropic) ran 5 rounds: r1-r4 BROKEN caught real edges (fatal uncaught ENOTDIR aborting the whole sweep; a plain dir nested in an outer repo getting the hook written to the WRONG repo; a chmod-only repair reported as no-change; an unreadable/dangling-symlink foreign hook silently overwritten) — all fixed; r5 HOLDS (run 4ed5457a, candidate 23c494a7629b). Proof: scripts/verify-bug-272.mjs 43/43 confined (incl must-FAIL P0 vs a synthesized pre-fix onboard). Anti-regression green: verify-onboard 57/57, verify-arch-023-push-range 68/68. gate PASS. Real registry dry-run (read-only, nothing mutated): 7 registered repos still missing the hook (names withheld — private), 3 in force, 9 non-git, 2 dir-gone. Files (unstaged): scripts/onboard.mjs, scripts/install-hooks.mjs, scripts/verify-bug-272.mjs.

### 2026-10-24 — dispatch anthropic (verify r2, round 2)
- **r2 own-project PUSH-path exemption — REFUTED (2 holes):** Independent clean-room verify of r2 (files: scripts/lib/own-project.mjs, own-project.d.mts, scripts/leak-gate.mjs, src/server/leak-gate-host.ts) on a FRESH mixed-state candidate a88785a702e7 (base ce21cd0823fe), anthropic, clean-room session d3a6ab24-4d0a-4a47-b1a3-33f1d9a7081a. r2 was NOT covered by the recorded run 4ed5457a: that run's objective and note target only r1's onboard/install-hooks edges, and its candidate predates r2. The harness emitted VERDICT-CONTRACT INVALID on both rounds (verify-lane error: the confined suite invocation needs a double separator, and an adversarial section may not re-cite a harness-supplied suite), NOT a signed verdict — but the verifier's own self-authored adversarial suite (adv-bug272.mjs) ran and found 2 GENUINE holes, both re-confirmed by reading the real r2 code:

  (1) ENV scan/resolve DIVERGENCE on the push path: own-project.mjs scrubs the GIT_DIR / GIT_WORK_TREE env before its rev-parse, but leak-gate.mjs's object enumeration (gitIn at line 226 and the scanRoot rev-parse at line 379) does NOT scrub them. With GIT_DIR pointing at repo A's dir and GIT_WORK_TREE at repo X, the gate scans repo A's pushed objects while resolving ownership from X and WAIVES A's leaked own-name (exit 0, waived=true) — a push-time fail-OPEN that r2's new auto-waiver introduced (pre-r2 the push path never waived, so the redirect produced no exemption). Fix: scrub the GIT_ env vars in the gate's child-process calls too, anchoring every call to scanRoot via cwd, matching own-project.mjs.

  (2) NON-STRING name fails OPEN: own-project.mjs ends 'return owners[0].name ? [owners[0].name] : []' — a corrupt registry row whose name is a truthy non-string (e.g. an object) returns that object inside the array, not [], violating the explicit fail-closed-on-corrupt-registry requirement. Fix: coerce to a string guard, e.g. 'const n = owners[0].name; return (typeof n === "string" && n) ? [n] : [];'.

  HELD (all correct): symlinked hostPath and symlinked repo path resolve the one owner; nested inner/outer repos stay isolated; two rows on one real dir -> []; linked worktree vs main repo isolated; subdir resolves to toplevel; all normal corrupt-registry shapes (missing/empty/garbage/null/projects-obj/projects-str/nohost/hostnum/registry-is-a-dir) -> [] with no throw; X waived while Y is still a hit; a supplied --own-project is authoritative (no double-derivation); staged no-caller resolves own; TREE mode never auto-derives and refuses --own-project; feat-156 72/73, arch-023-push-range 68/68 (confined), verify-bug-272 green.

  The single feat-156 failure (c6 'own-project refused inside the gate's own checkout', exit 1) is a LIKELY clean-room RELOCATION artifact (the self-checkout guard compares the realpath of the gate's own dir, perturbed by the scratch candidate path) — NOT re-confirmed as a real regression; flagged for the fix round to re-check in-tree.

  VERDICT: r2 REFUTED — needs a small fix round for the 2 holes, then re-verify. r1 (onboard hook install) remains independently HELD at run 4ed5457a and is unaffected. Clean room kept at ~/.local/state/claude-station/scratch/cleanroom-verify-WHhENI.

### 2026-10-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run e7556d0b-0877-4f91-88e1-99ff14129122 — VERDICT: BROKEN — mixed-state candidate 1d4d683dc7e3 — r3: user-facing props + all regression suites HOLD. BROKEN only on the 'all 25 hits fit cap' claim — a fixed cap cannot keep ALL hits as paths grow; real behaviour is as-many-as-fit + a '+N more -> orchard-leak-check' pointer. Over-claim, not a defect. Two-break STOP.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-25 — worker (dispatch, fixing r3) — agent push-scope leak check + self-sufficient refusal + the 2 r2 fail-open fixes
- **User problem addressed:** the pre-push leak gate first surfaces to the USER on `git push`; no agent sees that output, so the user hand-edits `.leakgate-allow`. r3 gives agents the push-scope verdict and makes every refusal a self-sufficient instruction so a project orchestrator, handed ONLY the pasted refusal, can fix it.
- **Hypothesis CONFIRMED:** before r3 an agent's tools (`orchard-leak-check`, the commit hook) only ever showed the COMMIT-scope verdict; nothing evaluated the pending push range, so an agent could commit cleanly and still hand the user a push that fails.
- **Built:**
  1. `orchard-leak-check --push` — new client flag (scripts/lib/git-shim.mjs runLeakCheckClient) → `mode:'push'` to the SAME `/api/git-shim/leak-check` endpoint (src/server/index.ts) → new `runPushLeakCheckForRepoAsync` (src/server/runtime/claude-runtime.ts) that runs EXACTLY what the ARCH-023 pre-push hook runs for the current branch vs its upstream (`--summary --push-range --push-remote=<remote>` fed the ref line; remote sha from the tracking ref so published tips are subtracted; NO `--own-project` — the gate self-resolves via own-project.mjs, identical to the hook). Labels-only host-side (`pushLabelsOnly` strips any excerpt/fp — BUG-268 posture). Client renders PASS / FAIL / nothing-to-push / error with exit 0/1/0/2.
  2. "AGENT: how to fix" block — every leak-gate `--summary` FAIL (commit, PUSH and TREE) now OPENS with an imperative block naming the exact `token:`/`match:`/`token:line:` waiver forms, `.leakgate-allow`, that only the COMMITTED copy counts, that the USER commits (agents never commit/push), and the two verify commands. **The key fix:** the PUSH FAIL path previously bypassed BUG-268's hits-first/collapse-waivers discipline (`summaryFail` excluded `PUSH_RANGE`), so a real `git push` of a project's own repo buried its email hits under hundreds of own-name waived lines — exactly the reported case. PUSH now gets the same discipline; the own-name waived flood collapses to one count line. `meta()` (push object hits: COMMIT/TAG/PATH-NAME) now also `recordHit` so they survive the jsonHits re-order. Cap raised 2400→4000 (gate CAP_TOTAL + capGateOutput default, kept equal).
  3. Dashboard commit (src/server/git.ts) folds a pending `.leakgate-allow` into the user-initiated commit (`foldInPendingAllowlist`, ONLY that file) and flags it in the result, so an agent-written-but-unstaged waiver takes effect when the user commits via the dashboard.
  4. Tiny doc line in docs/CONVENTIONS.md (leak-gate section).
- **r2 fail-open fixes (independent-verify of r2 found them):** (1) scripts/leak-gate.mjs now scrubs GIT_DIR/GIT_WORK_TREE/GIT_COMMON_DIR/GIT_OBJECT_DIRECTORY from process.env before any git child, so the scan can no longer read one repo's objects while own-project resolves another (GIT_INDEX_FILE left intact — a partial `git commit -- <paths>` legitimately sets it within the same repo). (2) scripts/lib/own-project.mjs accepts a non-empty STRING name only (truthy non-string → []).
- **Verification:** verify suite scripts/verify-bug-272-r3.mjs 22/22 (host + confined docker). Anti-regression all green: feat-156 73/73, arch-023-push-range 68/68, bug-268 leak-check 19/19, bug-268 leak-check-client 43/43, feat-130 173/173. `npm run gate` PASS (exit 0). Client `--push` render 4/4 via injected fetch. (Suites whose cap/stream expectations my legitimate output change shifted were recalibrated: bug-268 b1/b2 cap-independent baseline; arch-023 P1b/P4/P5b check combined stdout+stderr since hits lead on stdout.)
- **Independent verify (anthropic, run e7556d0b, candidate 1d4d683dc7e3): VERDICT BROKEN — but on a requirement OVER-CLAIM, not an implementation defect.** The verifier confirmed every user-facing property and every regression suite HOLDS (AGENT block leads commit AND push; push verdict = pre-push hook; own-name resolved+waived in push; allowlist-at-tip; both fail-open fixes via its OWN scratch repros incl. GIT_DIR/GIT_WORK_TREE/GIT_COMMON_DIR/GIT_OBJECT_DIRECTORY; c6 in a git-init copy). The ONLY failing assertion: my requirement claimed "all 25 hits fit the cap", but a FIXED cap cannot keep ALL hits as path length/count grow (95-char paths → 19/25 even in commit scope; push adds `@<sha10>` per hit). Real behaviour is as-many-as-fit-lead + a `… (+N more) → orchard-leak-check` pointer. A prior INVALID (run 937a501b) was a verifier citation-contract slip, not code. **Two-break STOP applied — no third cap chase.**
- **DECISION NEEDED (orchestrator):** accept "as-many-as-fit + orchard-leak-check pointer" as the guarantee (correct; the pointer is reliable; real refusals are ≤~10 hits) and re-verify with a corrected requirement — OR specify a different design (e.g. always-elide-to-count for >N hits). No fixed cap can satisfy a literal "all N hits always".
- **Files changed (unstaged; user commits):** scripts/leak-gate.mjs, scripts/lib/own-project.mjs, src/server/leak-gate-host.ts, src/server/runtime/claude-runtime.ts, src/server/index.ts, src/server/git.ts, scripts/lib/git-shim.mjs, docs/CONVENTIONS.md, scripts/verify-bug-272-r3.mjs (new), scripts/verify-bug-268-leak-check.mjs (recalibrated), scripts/verify-arch-023-push-range.mjs (stream-robust asserts).
- **RESTART NEEDED** for the host to serve `mode:'push'` (index.ts + claude-runtime.ts are server code). The `orchard-leak-check` client gains `--push` without a restart (it imports git-shim.mjs live), but until the host restarts it returns the commit-scope verdict for a `--push` call. I did NOT restart the service.
- **install-hooks --all-registered (coordinator's closing step):** dry-run then apply. Result: 8 installed, 2 already in force, 0 still missing, 0 refused, 0 failed, 9 non-git, 2 dir-gone (names withheld — private).

### 2026-10-25 — orchestrator decision (recorded by worker, dispatch r3) — leak-gate refusal cap
- **Decision (orchestrator's call, 2026-10-25; NOT the user's):** the leak-gate refusal guarantee is **"show as many hits as fit, followed by a `(+N more) → orchard-leak-check` pointer"** — NOT "every hit inline under the cap." A FIXED cap cannot satisfy a literal "all N hits always" (longer/more paths always overflow; e.g. 95-char paths give 19/25 even in commit scope). The `orchard-leak-check` / `orchard-leak-check --push` pointer gives the full untruncated listing on demand; real refusals are ≤~10 hits. (board-tool decide refused this as a non-hard-stop — it is a design call, not a user card — so it is recorded here, attributed to the orchestrator, per its guidance.)
- **Consequence:** r3's independent-verify BROKEN (run e7556d0b) was solely against the now-retired "all 25 hits fit the cap" over-claim; the implementation already delivers the decided guarantee. r3 re-verified against the corrected requirement (see the following entry).

### 2026-10-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run ed4fcfa1-5d95-4ce0-a2e4-6da2565a136d — VERDICT: BROKEN — mixed-state candidate c92a212a9ccf — r3 current. Single-branch commit+push, both r2 fail-open fixes, budget+abort-reason HOLD; acceptance (fresh agent, refusal-only) PASS. BROKEN only on MULTI-REF push (groups.size>1: each ref-group is a separate child gate, outside the summaryFail re-order). Needs a unified FAIL path. Two-break STOP.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-25 — worker (dispatch, fixing r3) — acceptance test PASS; iv4/iv5 edges; two-break STOP
- **Acceptance test (coordinator's sole bar) — DIRECT variant PASS.** Scratch REGISTERED project (isolated CLAUDE_STATION_DATA) seeded with its own project name + 3 role-mailbox emails at its own domain (the reported private-uploader-project shape), committed, remote + ARCH-023 hook + upstream. The REAL pre-push refusal (own-name collapsed to one waived line; 3 `[personal email]` hits lead; AGENT block opens) was fed as the ONLY prompt to a fresh real `claude` agent (`scripts/dispatch.mjs --provider anthropic`, allow-tools Bash/Read/Write/Edit, no human hint). The agent read src/contact.js, wrote 3 correct `match:<addr> because:` lines to `.leakgate-allow` (self-correcting from a rejected `token:` form), and left committing to the user. After the user commits that waiver: commit-scope gate PASS (exit 0), push-range gate PASS (exit 0), and the REAL `git push` through the installed hook succeeded (`main -> main`). Transcript: /tmp/accept-dispatch.log; refusal: /tmp/accept272-*/push-refusal.txt. CAVEAT: `npm run dispatch` spawns a bare `claude -p` WITHOUT the Orchard session git-shim, so the agent had no baked `orchard-leak-check` helper — it noticed its `orchard-leak-check` run reported on the wrong repo and flagged it, yet still produced the correct fix from the text. A real registered session has the helper wired to the host (and `--push` after a host restart). CONTAINER variant NOT separately run: the gate code paths are identical and my lane cannot wire the in-container shim/host; flagged as synthetic-equivalent.
- **Orchestrator corrected the cap guarantee** (prior entry): as-many-as-fit + `(+N more) → orchard-leak-check` pointer. Re-verified against it.
- **iv4 (run c7d2941e) BROKEN — 2 REAL defects found + FIXED:** (1) the summaryFail budget did not reserve the `(+N more)` pointer line (~110 chars), so the block could exceed CAP_TOTAL and capGateOutput sliced the MIDDLE of the hit list, mangling a hit; FIX: reserve the pointer at its max length in the budget (scripts/leak-gate.mjs). (2) `runPushLeakCheckForRepoAsync` reported the first stdout line (the "ran" banner) as an ABORT's reason, dropping the real cause on stderr; FIX: extract the gate's `ABORT` line from stderr (src/server/runtime/claude-runtime.ts). New regression test B (verify-bug-272-r3 B1-B5: realistic-path flood stays ≤4000, AGENT leads, pointer present, no mangled hit) — r3 now 27/27; data-confirmed the ABORT line is on stderr.
- **iv5 (run ed4fcfa1) BROKEN — a THIRD, distinct edge:** a MULTI-REF push (`groups.size > 1` in leak-gate.mjs — e.g. a branch + a tag with different `.leakgate-allow` versions at their tips) runs each ref-group as a SEPARATE child gate, so it is OUTSIDE the summaryFail re-ordering: an earlier passing group's header/PASS prints before the failing group's AGENT block, and several failing groups can jointly exceed the cap. NOT fixed.
- **Two-break STOP applied.** iv2→push-burying (fixed), iv4→budget+abort-reason (fixed), iv5→multi-group-push ordering: the FAIL-output-ordering surface has multiple corners and each patch exposes the next. The right next step is a UNIFIED FAIL-output path (single, multi-group, abort all re-ordered once with the AGENT block leading and ONE combined cap) by a FRESH fix lane with clean context, then independent re-verify — not another patch from me. Single-branch commit + push (the user's actual flow) and both r2 fail-open fixes HOLD and are independently confirmed; the acceptance test PASSES.

### 2026-11-19 — worker (BUG-272/ARCH-023 fixing r1)
- **intent + rescope:** fixing r1 (2026-11-19) — original intent + rescope.
  USER VERBATIM (session 9dd8eb90, 2026-10-24T19:33): "push refused — the pre-push leak-gate hook is not installed wow how many tries until i can commit this work". 20:16 (= ACCEPTANCE TEST): "ok pls understand all i want is: - i try commit, it throws error: - i paste error to that proejcts orchestartor it knows and more improtnatly CAN fix it (unlike the issues we have had so far) and fixes it without me telling how - done, i can commit and push with nothing blocking so far its pain to interact with our system". 22:30: "main q is [private project B] fixed, can i proeprly commit/poush it now without being blocked".
  RESCOPE to single-ref (drops only the agent-added multi-ref ordering constraint, no user requirement): user's real repo (the private uploader project) has 0 tags, push.default unset (simple), up to date with upstream; install-hooks --check shows the hook in force. Multi-ref demo (SYNTHETIC scratch repo, branch + tag with different allowlists, git push origin main v1): exit 1, output still carries the AGENT block and the hit line contact.js@<sha>:1: [personal email]; the passing group's line prints after it, then the final FAIL — still fixable from the pasted text, only ordering is off. Follow-up filed: BUG-300 (low).
  Coverage note: install-hooks --all-registered --dry-run = 11 in force, 1 missing (~/<a private scratch project>, .git created 2026-11-19 after the sweep). User action: node scripts/install-hooks.mjs ~/<a private scratch project>
  Regressions (this lane's ARCH-023 edit touches the same gate): verify-bug-272 43/0, verify-bug-272-r3 27/27.

### 2026-11-19 — worker (BUG-272/ARCH-023 fixing r4)
- **Verification recorded:** dispatch openai run 01a1f466-8079-79f3-b78f-7d6bda6b14e6 — VERDICT: BROKEN — mixed-state candidate 9dac041aadf9 — install-hooks --all-registered --check ignores --check: installs an absent hook and exits 0.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — worker (BUG-272/ARCH-023 fixing r4)
- **r4 --check read-only:** fixing r4 (2026-11-19) — IV run 01a1f466 (openai) BROKEN, contract VALID: install-hooks --all-registered ignored --check (effectiveCheck = dryRun only), so `--all-registered --check` INSTALLED an absent hook and exited 0.
  FIX: scripts/install-hooks.mjs — in the registry sweep, --check is read-only like --dry-run (effectiveCheck = dryRun || check), labelled "(read-only)", and keeps the per-repo --check exit contract: exit 1 when any registered repo is missing/refused/failed. --dry-run (report, exit 0) and the install mode are unchanged. Usage line updated.
  TEST: scripts/verify-bug-272.mjs P14 (missing + in-force repos in a scratch registry): --check must not install, must report MISSING (never INSTALLED), must exit 1; control: exit 0 once all are in force.
  MUST-FAIL: with the pre-r4 install-hooks swapped in, 44 passed / 3 failed (the three P14 property checks; control passes); with the fix 47/0. REAL ARTIFACT: `install-hooks --all-registered --check` on the live registry: exit 1, "0 installed, 11 already in force, 1 still missing" — read-only, the missing project was reported, not touched. verify-bug-272-r3 27/27. npm run gate exit 0.

### 2026-11-19 — worker (BUG-272/ARCH-023 fixing r4)
- **Verification recorded:** dispatch openai run 01a1f468-fd70-7390-8dee-df850aa3e0db — VERDICT: BROKEN — mixed-state candidate e831a0423433 — r4 --check fix held (P14 47/0); new: an oversized first hit (multi-KB path) is printed past the budget and host-capped mid-path without a (+N more) pointer. Two-break STOP.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — worker (BUG-272/ARCH-023 fixing r4)
- **two-break stop:** TWO-BREAK STOP (2026-11-19, fixing r4). IV run 01a1f468-fd70 (openai, VALID) BROKEN: the r4 --check fix held (P14 4/4, suite 47/0), but an adversarial case found that when the FIRST hit alone exceeds the refusal budget (a multi-KB path name), leak-gate prints it anyway; the host capGateOutput then cuts it mid-path with no (+N more) pointer (refusal 4,331 chars). The refusal-fits-the-cap property has now broken twice by different paths (r3 run e7556d0b: the "all hits fit" claim; now: an oversized first hit), so per charter this lane STOPS without fixing it.
  User-reality note: a multi-KB single hit line is not the user's observed flow (ordinary paths); the AGENT block still leads, so the pasted refusal still names the remedy, but the hit location can be truncated. Next step for the orchestrator: a fresh round to truncate an over-budget first hit line inside leak-gate itself (keep the file:line prefix, elide the middle, append the pointer), then re-verify.

### 2026-11-19 — worker (ARCH-023/BUG-272 fixing r7, plan+review)
- **two-break design review r7:** §N TWO-BREAK DESIGN REVIEW (r7, non-author reviewer+builder). Property: "the refusal fits the host cap, whole hits + '+N more'" broke twice by different doors (r3 over-claim of all-hits; r4 a multi-KB FIRST hit printed unconditionally and cut mid-path by capGateOutput). Inspection found more unbounded doors on the same property: long chrome (repo path in the footer, ref names in the FAIL line), multi-group pushes (one block per group, BUG-300), an invalid-allowlist ABORT listing, git's inherited stderr, and --json truncating a large listing mid-JSON (the listing every "+N more" points to).
    CHOICE: REDESIGN - one pure formatter scripts/lib/refusal-format.mjs (formatRefusal/clipMiddle): output (as the host joins it) <= 4000; entries whole-or-middle-clipped with an explicit marker (location + [label] kept); exact "+N more"; no split surrogate; required lines shrink before entries. Every --summary refusal goes through it: single FAIL, the multi-group push parent (children return structured reports; one block, AGENT first, failing hits before passing-group lines - closes BUG-300's criteria), the invalid-allowlist ABORT. --summary stderr lines clipped to 600 at one point; leak-source.mjs captures git stderr; --json awaits the stdout drain.
    WHY NOT: RESCOPE loses - "as many as fit + pointer" was already the rescoped contract and it still broke; KEEP PATCHING loses - each site did its own budget arithmetic, which is how each new door appeared.
    DEMO: verify-arch-023-bug-272-r7 B1-B6 (400-case formatter fuzz; 3.3 KB on-disk and 5 KB index-only path hits in commit and push scope; 31 huge hits with exact +N vs --json; astral/CJK paths; 2.9 KB repo path; 1 KB ref name; 3-group push with 80 hits; 300 invalid allowlist lines). Must-FAIL vs pre-r7 gate: B2-B6 fail (10 checks). Regressions: bug-272-r3 27/27, bug-272 47/0, feat-130 173/0, feat-156 73/0, bug-268 x3 19/43/44, feat-169 20/0, bug-261 32/0, bug-249 25/0, gatekeeper ok. npm run gate PASS.

### 2026-11-19 — worker (ARCH-023/BUG-272 fixing r7)
- **Verification recorded:** dispatch anthropic run 87f3a8aa-ddfc-4bf5-b1cf-bbde9f22de19 — VERDICT: BROKEN — mixed-state candidate 4f2e5774e235 — Formatter-bound refusals held (fuzz, huge hits, multibyte, multi-group). THIRD break of the bound: a staged path with ~40 embedded newlines makes the cannot-read-blob ABORT 106 lines / 16415 chars (per-line clip, no line-count bound). STOP.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — worker (ARCH-023/BUG-272 fixing r7, plan+review)
- **third-break stop:** THIRD-BREAK STOP (r7). IV run 87f3a8aa (anthropic; openai aborted) BROKEN: everything routed through the r7 formatter held (fuzz, huge hits, multibyte, long chrome, multi-group, invalid-allowlist listing). Third door on the bound: the --summary --staged "cannot read staged blob" ABORT prints e.message in full. A staged path with ~40 embedded newlines becomes 106 lines / 16,415 chars. The per-line 600-char stderr clip bounds width, not line count. The ABORTs bypass formatRefusal. NOT fixed, per charter. Likely shape of the fix (for the adjudicator): route every --summary exit (ABORT included) through formatRefusal, e.g. one exit helper that bounds the whole stderr stream, not each line. The other ABORT paths (--changed, --commit-msg, a pushed blob that cannot be read) have the same shape and were not run.

### 2026-11-19 — adjudicator (r8)
- **Verification recorded:** dispatch anthropic/opus run 522cc244-78e0-415a-a53d-012c98bdddc7 — VERDICT: BROKEN — mixed-state candidate 955b5932d408 — r8 escaping held for console ABORTs; non-console exits break the bound: ENOBUFS uncaught dump (21 KB) on >1 MB index, inherited git stderr. Fixed r8b: summary exit guard + captured git stderr + 1 GiB buffer.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — adjudicator (r8)
- **Verification recorded:** dispatch anthropic/opus run 1b6d406f-1d78-465e-9059-6b2844d9bfc2 — VERDICT: BROKEN — mixed-state candidate ea976d523f5c — 4000 bound held on every exit incl. r8b guard; only finding: U+061C not in the hand-listed escape set. r8c: escape by Unicode category Cc/Cf/Zl/Zp.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — adjudicator (r8, §N)
- **§N adjudication r8:** §N ADJUDICATION after the third break (non-author). User intent (session 9dd8eb90, 2026-10-24T20:16): "i try commit, it throws error ... i paste error to that proejcts orchestartor it knows and more improtnatly CAN fix it ... done, i can commit and push with nothing blocking". Paths with newlines have no real producer, but they are legal in a repo, so rejecting them would refuse a commit. DECISION: STRUCTURAL FIX. In --summary mode one console call is one line: every control/format/separator character is escaped by Unicode category (Cc/Cf/Zl/Zp, refusal-format.mjs escapeControls) BEFORE measuring, in the formatter and the console wrapper. r8b exit chokepoint: stderr of every spawned subprocess is captured, the buffer is 1 GiB (ENOBUFS gone), and an uncaught exception or rejection prints one bounded ABORT, exit 2. IV 522cc244 BROKEN (ENOBUFS dump, inherited stderr) -> r8b. IV 1b6d406f BROKEN only on U+061C missing from the hand-listed set; the 4000 bound held on every exit -> r8c escapes by category. Demo verify-arch-023-bug-272-r8 39/0 (D0-D4: 40 newlines -> 1 line / 599 chars, was 106 lines / 16 KB); must-FAIL vs pre-r8 9/28; bug-272 47/0, r3 27/27. Budget (one re-verify round) spent. STATE: not VERIFIED; next is one fresh IV on the r8c candidate.

### 2026-11-19 — orchestrator (recorded by verify lane r1)
- **Threat model:** THREAT MODEL (decided by the orchestrator; recorded by the verify lane because the ticket has no open decision card for board-tool own). Reason: the user-stated intent for the git and leak guards is to stop a CARELESS agent from committing or pushing leaks and noise, not to defend against a malicious agent hand-crafting invalid git objects. Consequence: tree entries that git fsck/object validation rejects (empty, ., .., .git, a name containing /, non-canonical modes) are refused by the gate as non-waivable hits; attacks that depend on such hand-crafted objects are out of scope (accepted residual, no further patch). Final independent verify runs under this model.

### 2026-11-19 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/opus run 4a2eff12-c3bd-4334-928c-e6d6ee417f93 — VERDICT: HOLDS — mixed-state candidate 20677923c740 — final IV under careless-agent threat model: summary cap and escaping hold on every non-PASS exit; r7, push-range, bug-272-r3, bug-272 regressions re-run green.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — worker (verify r1)
- **Note:** Final IV HOLDS (run 4a2eff12) under the careless-agent threat model; set done. ARCH-023 shares leak-gate.mjs and its final IV is BROKEN in scope, so re-run the BUG-272 suites after the ARCH-023 fix.

### 2026-11-29 — worker (drain lane)
- **HOLDS carried forward:** Drain re-verify (2026-11-29). The HOLDS 4a2eff12 (candidate 20677923, 2026-11-19) is CARRIED FORWARD on the committed bytes: comparing each frozen file's sha256 with HEAD, the refusal formatter and the r8 suite are byte-identical, and the leak gate script differs only by the ARCH-023 r9 hunk (+50/-1, the enumeratePushRange diff-tree pass, commit 77fe04a). That hunk was clean-room verified under ARCH-023 (dispatch run 852f687e: the r9 path holds; its BROKEN is a different, pre-existing range-subtraction path). Suites on the final bytes (confined): verify-bug-272 47/0, verify-bug-272-r3 27/27, arch-023-bug-272-r7 49/0, arch-023-bug-272-r8 39/0, arch-023-r9 15/0. A fresh IV was attempted (mx19jch8) but exited 2: the --ticket mixed freeze diffs against HEAD, and committed files have nothing to freeze. Cross-provider owed.
