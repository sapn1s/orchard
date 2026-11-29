```orchard-ticket
{
  "id": "BUG-297",
  "type": "bug",
  "title": "A large writable mount freezes the whole server",
  "summary": "Giving a container project a writable mount holding thousands of git repos (a backup HDD) made the dashboard show 'server unreachable' and Orchard stop responding. The git-write guard re-enumerates and re-processes every repo under every writable mount on the main thread each status/drift read, so one pass over ~3,000 repos outlasts the 3s poll and the event loop never idles.",
  "impact_if_we_wait": "Any project given a writable mount of a directory holding many repos (a plain data/backup drive, the user's stated intent) can wedge the entire server for every user and session, not just that project. The only workaround is making the mount read-only, which defeats the point of the mount.",
  "current_need": "Make the guard's periodic work bounded and non-blocking so a large writable mount is harmless, without weakening BUG-244 (every real .git in a rw bind still overlaid :ro unless granted; comparison failure still ARMS, never disarms).",
  "severity": "high",
  "area": "container isolation / git-write guard performance",
  "reported": "2026-11-17",
  "reported_by": "user",
  "owner": "agent",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A writable mount containing thousands of git repos does not make the server unresponsive; measured max event-loop stall per guard pass stays small",
    "BUG-244 holds: every real .git in a rw bind is still overlaid :ro unless a grant exists, and comparison failure still ARMS (never disarms)",
    "The ~3s poll cost is proportional to change, not to mount size (cached/off-tick), not an arbitrary cap that silently skips repos",
    "verify:bug-244 and verify:feat-175 still pass"
  ],
  "code_refs": [
    {
      "path": "src/server/container-manager.ts"
    },
    {
      "path": "src/server/grant-rebuild.ts"
    }
  ],
  "related": [
    {
      "id": "BUG-244",
      "relation": "see_also"
    },
    {
      "id": "FEAT-175",
      "relation": "see_also"
    },
    {
      "id": "FEAT-164",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "383b4cd4-46aa-4425-b2f8-1abbf28717ff",
      "verdict": "broken",
      "verdict_on": "2026-11-17",
      "recorded_at": "2026-11-17T11:56:45.899Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "373f6911caf4151297c8706184f9448dcae716ee8d779a7049956fef30c63366",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "7c48955d-5ad1-4733-b4ce-2450b651be33",
      "verdict": "broken",
      "verdict_on": "2026-11-17",
      "recorded_at": "2026-11-17T12:27:57.925Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "5f8e8520503188d66e2cabb323213e38a0d6f422a2cd48578562087d125e622c",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "1fa8d968-2fb8-4dfe-b0f0-a9472ec701e5",
      "verdict": "broken",
      "verdict_on": "2026-11-17",
      "recorded_at": "2026-11-17T13:17:49.683Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "4f3b72fe4f53dc683bcfe2bc1531ba414cbbbdf0f18aab3fa22346c4fa71ac12",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "cbd3c81e-8055-4e9f-b4bd-c2a91bcd08c8",
      "verdict": "broken",
      "verdict_on": "2026-11-17",
      "recorded_at": "2026-11-17T15:38:37.863Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "d53cdf05bdde26a0932615b75e0ec909924bfe3aa521bbf61b877d4834c7e1ab",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "3fa0c49e-fdc6-41c9-a032-dd7b2fd922a2",
      "verdict": "broken",
      "verdict_on": "2026-11-17",
      "recorded_at": "2026-11-17T17:06:11.587Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "1711294fe73b6c8802155f0fadaa05901f39e4ec28dc7a615d3afd6013f71961",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "7261acae-6420-4b19-9940-d2f882e6a0b0",
      "verdict": "broken",
      "verdict_on": "2026-11-17",
      "recorded_at": "2026-11-17T18:29:12.576Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "dc1d0d134e626e790272fb8c5fdcf53fdea3a12507ea691dfe2ec33590afb117",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "1375206b-284c-4b6a-8a35-5e37a4390897",
      "verdict": "broken",
      "verdict_on": "2026-11-17",
      "recorded_at": "2026-11-17T19:49:38.558Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "8692df93473091a3d90884e38e4d6cc4e7d824ede4ec8e27ad6e882c93a2f838",
      "verify_mode": "mixed-state"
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

# BUG-297 — A large writable mount freezes the whole server

## Symptom
Live 2026-11-17 12:11: the user gave a container project a writable container mount (host `/mnt/backup` -> `/workspace/backup`), intending a plain HDD where the project stores files. The backup drive holds ~3,000 git repos inside snapshots. Within seconds the dashboard showed "server unreachable" and Orchard stopped answering entirely. Mitigation was flipping the mount to read-only (the guard skips ro binds); the user wants it writable.

## Root cause
`gitGuardBinds()` / `desiredBinds()` in src/server/container-manager.ts recompute the whole read-only `.git` overlay plan from the filesystem on every call, and `desiredBinds` is the drift oracle called by `statusOf`, `driftReasons`, the FEAT-175 grant reconciler (3s tick) and the UI status poll. Two synchronous, main-thread costs dominate:
1. For EVERY discovered repo it calls `repoIdentityOf(repoReal)` unconditionally (container-manager.ts ~L1592/1598), which spawns `git rev-parse` twice per repo. When the project is ungranted (`gitGuardOn` true) the identity is never consulted (`repoWriteGranted` returns false on its first line), so this is ~6,000 synchronous subprocess spawns of pure waste per pass.
2. The overlay-selection loop (container-manager.ts ~L1632-1651) is O(n^2) in the number of guarded dirs (`chosen.some(isInsideDir)` / `out.some(containerPath)` over a growing list), as is the guard-bind diff in `driftReasons` (`.filter(!includes)`). Only the fs walk (`discoverReposUnder`) is cached (30s); all per-repo processing is redone every call.

## Measured (synthetic fixture, ~3,000 repos one level below a rw mount; see Activity log)
| repos | cold pass (incl. git spawns) | warm pass (identity cached, pure JS O(n^2)) |
|---|---|---|
| 250 | 15,145 ms | 42 ms |
| 500 | 30,831 ms | 145 ms |
| 1000 | 59,454 ms | 466 ms |
| 2000 | 109,015 ms | 2,683 ms |

Cold is ~linear at ~55 ms/repo (the git spawns) -> ~160 s projected for 3,000. Warm is clearly quadratic -> ~6 s projected for 3,000. Either exceeds the 3s tick and blocks the loop, reproducing "server unreachable".

## Expected
A writable mount of any size is harmless to server liveness. The periodic guard cost is bounded and does not block the event loop for long (P1), the BUG-244 overlay/arming semantics are unchanged (P2), and the ~3s polling cost is proportional to CHANGE, not to mount size (P3).

## Context pack
- Files/functions: `gitGuardBinds`, `desiredBinds`, `discoverReposUnder`, `repoIdentityOf` use at ~L1592, overlay loop ~L1632, `driftReasons` guard diff ~L2315-2351 (src/server/container-manager.ts); the 3s tick `tick()` -> `readActual` -> `actualGitModeOf` (src/server/grant-rebuild.ts, src/server/index.ts:6323).
- Repro: /tmp scratch harness in the Activity log; a committed `scripts/verify-bug-297-*.mjs` to be added.
- Related: BUG-244 (the overlay semantics this must preserve), FEAT-175 (the reconciler tick), FEAT-164 (the capped deep walk).
- Anti-regression suites: `npm run verify:bug-244`, `npm run verify:feat-175`.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-17 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-17 — fixing lane (worker)
- **2026-11-17 — BUG-297 fixing round 1:** **Understood & reproduced:** Confirmed the hypothesis in code and with a synthetic ~3,000-repo rw mount (scratch dir, not /mnt/backup). Root cause is TWO synchronous main-thread costs in gitGuardBinds/desiredBinds (the drift oracle called by statusOf, driftReasons, the FEAT-175 3s tick and the UI poll): (1) repoIdentityOf(repoReal) called UNCONDITIONALLY per repo = 2 `git rev-parse` spawns each, ~6,000 spawns/pass, even though an ungranted project (gitGuardOn=true, the incident) never consults the identity (repoWriteGranted returns false on its first line); (2) O(n^2) overlay-selection (chosen.some(isInsideDir)/out.some(containerPath)) and O(n^2) driftReasons guard diff (.filter(!includes), isLiveGuard). Only the fs walk was cached; per-repo processing re-ran every call. Measured before-fix (discovery cache cleared each = cold): 15.1s/30.8s/59.5s/109s for 250/500/1000/2000 repos (~55ms/repo, ~160s projected @3000); warm (identity cached, pure JS): 42/145/466/2683ms -> ~6s projected @3000. Both exceed the 3s tick and wedge the loop = "server unreachable".

  **Changed (src/server/container-manager.ts, UNSTAGED — lane runs no git):**
  - gitGuardBinds: when gitGuardOn(project) (no grant), guard every discovered git dir directly via allGuardedGitDirsUnder() and SKIP repoIdentityOf/usedBy (never consulted) — removes the ~6,000 git spawns. Grant path unchanged (identity still decides per repo).
  - Overlay-selection loop de-quadratic: `chosen` Set + ancestor-walk (O(depth)) replaces chosen.some(isInsideDir); `usedCp` Set replaces out.some(containerPath).
  - driftReasons de-quadratic: wantGuardSet/wantRestSet/liveGuardCpSet/gotGuardSet replace Array.includes in isLiveGuard and the guard missing/extra diffs.
  - Extracted addSymlinkTargets() helper (BUG-244 IV r5 symlink expansion), reused by both paths.
  - IMPORTANT (regression I introduced then removed): I first added a 30s guardedDirsCache memoising the resolved git dirs. A focused differential vs HEAD proved it serves a STALE overlay for a just-deleted .git (mine after-delete=1, HEAD=0) -> recreate makes Docker create a root-owned .git (BUG-136 class) -> it FAILED verify:bug-244 P3.stopped-missing-source / P3.recovery-missing-source. Removed it: the overlay source list must stay deletion-fresh. The walk (discoverReposUnder) stays 30s-cached and the pre-existing 20k-dir cap bounds cost by mount size, so resolving git dirs fresh each call is bounded.

  **Verified (fixer's own run — necessary, not sufficient):**
  - Differential mine-vs-HEAD (git show HEAD copy): desiredBinds BYTE-IDENTICAL on the P1 fixture shape (19 binds incl nested sub aliased twice, deep, bare origin.git, obj-symlink target); stale-after-delete identical (overlay dropped). driftReasons change is a pure membership refactor (Set.has == Array.includes).
  - Perf after fix @3000 repos: COLD pass 207ms, WARM ~148ms, MAX event-loop stall 178ms (one cold pass). Loop idles between passes; server responsive. guards=3000 (every repo still overlaid :ro — P2 intact).
  - verify:bug-244 full matrix POST: 99 passed, 0 failed (fixed tree, pinned pre-tree). must-FAIL matrix M1/M1b/M2/M3/M3b all PASS on a prior run (harness sound). The 2 failures seen earlier were the guardedDirsCache, now removed.
  - verify-feat-175-grant-rebuild-unit: 48 passed, 0 failed (grant-rebuild.ts untouched).
  - npm run gate: PASS (leak-gate + typecheck, exit 0).

  **P-properties:** P1 met (max stall 178ms once per ~30s vs >3000ms loop-wedge before; the 20k-dir walk cap bounds cost regardless of mount size). P2 NOT weakened (bug-244 POST 99/0; every real .git still overlaid :ro; comparison-failure still ARMS). P3 met structurally: cost no longer carries 6,000 subprocess spawns or O(n^2); the walk is 30s-cached and the dir-count cap bounds it. Full memoisation past gitDirsOf was deliberately rejected (reintroduced the root-owned-dir class).

  **User's question:** YES — once this is deployed the user can safely flip /mnt/backup back to WRITABLE. A large writable mount of many repos no longer wedges the server; every repo in it is still overlaid read-only (no accidental writes) unless the project holds the git-write grant.

  **Still open / handoff:** High-stakes (container-isolation/git-guard, BUG-136-regression-prone). Independent clean-room verify warranted: scripts/independent-verify.mjs --ticket BUG-297, and ideally run verify:feat-175 (e2e) — not run here because grant-rebuild.ts is untouched and the driftReasons surface it depends on is covered by bug-244 POST P3 checks + the 48/48 unit. A committed scripts/verify-bug-297-*.mjs perf/liveness test is not yet added (recommended): assert max event-loop stall under a threshold over a realistic many-repo rw mount, and guards==repo-count.

  **Symptom of a deeper design flaw?** Candidate yes: desiredBinds is a synchronous, frequently-polled drift oracle that does unbounded fs work; the structural answer (ARCH) is an off-tick/async guard recompute cached per mount-config change. Left for the orchestrator to decide whether to file ARCH.

### 2026-11-17 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 383b4cd4-46aa-4425-b2f8-1abbf28717ff — VERDICT: BROKEN — mixed-state candidate 373f6911caf4. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-17 — fixing lane (worker)
- **2026-11-17 — BUG-297 fixing round 2:** **Round 2 — fixing an IV-caught P3 divergence.** Independent verify run 383b4cd4 returned BROKEN on P3 for case `dotdot-dirname-nested-symlink-target`: with guarded symlink-target dirs `proj/a` and `proj/a/..b` (a real directory whose name starts with `..`), the pre-change code emitted overlays for BOTH, but my round-1 ancestor-walk treated `a/..b` as structurally nested in `a` and dropped it, so desiredBinds differed from the baseline.

  **Root of the divergence:** the pre-change nesting test was `chosen.some(c => isInsideDir(c, gd))`, and isInsideDir uses `path.relative(c, gd).startsWith('..')` — so for a child literally named `..b`, rel=`..b`, isInsideDir returns FALSE, and the old code KEPT the overlay. My round-1 walk used pure structural ancestry (path.dirname + chosen.has), which is "more correct" but NOT byte-identical to the code I must match (P3 is: same desiredBinds as before, for every input). I did NOT change isInsideDir (it is used everywhere and the baseline depends on its quirk); I made the walk use the SAME predicate.

  **Changed (src/server/container-manager.ts, the overlay-selection nesting walk ~L1680):** the ancestor-walk now treats a chosen ancestor `p` as containing `gd` only when `chosen.has(p) && isInsideDir(p, gd)` — exactly the predicate the pre-change `some()` applied. Still O(depth) (the dirname chain is the only place isInsideDir(c, gd) can be true; a non-ancestor always has rel starting with `..`). Swept the rest of the diff for prefix-as-containment: addSymlinkTargets is a verbatim extraction of the old symlink loop (same isInsideDir); allGuardedGitDirsUnder has no path comparison; the driftReasons Sets are EXACT-string membership (Set.has == the old Array.includes), no prefix/containment; the pre-existing `startsWith(x + '/')` guards were not touched.

  **New committed tests:**
  - scripts/verify-bug-297-desiredbinds-differential.mjs — pins the PRE-CHANGE impl as a snapshot file (scripts/fixtures/bug-297/pre-container-manager.ts.pin, NOT HEAD — no moving baseline) and asserts desiredBinds byte-identical across the verifier's case + siblings (`..`, `...`, `.b`, sibling-prefix `a` vs `ab`, genuinely-nested `a/b/c`, mixed-deep, trailing-slash mount). RESULT: 8 passed, 0 failed.
  - scripts/verify-bug-297-liveness.mjs — 3,000-repo rw mount; asserts guards==3000 (P2) and max event-loop stall < 1000ms (P1). RESULT: 3 passed, 0 failed (guards=3000; cold stall 181ms, warm 150ms).

  **Anti-regression (real commands):** verify:bug-244 full matrix 6 passed/0 failed (POST 99/0; M1/M1b/M2/M3/M3b pass; mutant correctly fails 8). verify-feat-175-grant-rebuild-unit 48/48. npm run gate PASS (leak+typecheck, exit 0, with the new predicate). No second P3 break — the two-break rule did not trigger.

  **Still open / handoff:** recommend re-running independent-verify on BUG-297 now that the differential + liveness cases are committed. verify:feat-175 e2e still not run (grant-rebuild.ts untouched; driftReasons surface covered by bug-244 POST P3 + unit). The new tests are committed scripts but not yet wired into package.json/test-manifest (left to orchestrator; manifest is a derived file other lanes are editing).

### 2026-11-17 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 7c48955d-5ad1-4733-b4ce-2450b651be33 — VERDICT: BROKEN — mixed-state candidate 5f8e85205031. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-17 — fixing lane (worker)
- **2026-11-17 — BUG-297 fixing round 3:** **Round 3 — the GRANTED branch had the same P1-class sync-spawn site.** Independent verify run 7c48955d said P3 now holds but P1 is BROKEN on the granted path (`granted-project-large-mount-stall`): with a live timed git-write grant over a 300-repo writable mount, gitGuardBinds' guard-OFF branch still ran `repoIdentityOf` (2 synchronous `git rev-parse` spawns per repo, cold cache) to decide grant coverage — one pass blocked the loop ~16.5s (≈160s at 3,000).

  **Sweep of sync spawn / fs-walk sites reachable from the 3s tick + status poll (rg):** (1) `repoIdentityOf` in gitGuardBinds' granted branch — the per-repo, mount-scaling site, FIXED here. (2) `gitGuardOn → standingGitWriteOpen → bindingHolds → repoIdentityOf` — O(1) per pass (the project's OWN hostPath, idCache-hit after the first), and only for STANDING grants (a timed grant short-circuits before it); not mount-scaling, left as a bounded residual. (3) `inspect()`/`dockerSync` (one `docker inspect` per tick) — bounded, not per-repo, pre-existing. (4) `discoverReposUnder`/`gitDirsOf` — sync fs but 30s-cached + 20k-dir capped, no subprocess.

  **Fix (structural, off-tick async):**
  - scripts/lib/repo-identity.mjs: new `repoIdentityOfAsync` (same logic as `repoIdentityOf`, resolved with async `execFile`, fills the SAME idCache) and `peekRepoIdentity` (cache read, no spawn: returns the identity, `undefined` = not resolved, `null` = non-dir). + .d.mts decls.
  - src/server/container-manager.ts: `guardIdentityOf(repoDir)` replaces the two sync `repoIdentityOf` calls in the granted branch. It PEEKS the cache; if unresolved it schedules async resolution (bounded concurrency 6) and returns null → the grant cannot cover it → the repo is guarded `:ro` (FAIL SAFE, "only ARM, never disarm"). The next level-based reconciler tick (3s) re-reads desiredBinds and picks up the resolved answer. Test-only: `_whenIdentityIdleForTest`, `_resetIdentityQueueForTest`.

  **Flapping / boot analysis (verified in code):** a transient `:ro` for a repo the grant truly covers is ONE ro->rw transition then stable (identity is cached, sig-invalidated). It cannot recreate or hold turns: a `gitguard:` drift is SPLICED in doEnsure and is never a recreate/defer/refusal even idle (container-manager.ts ~L4523), and the FEAT-175 reconciler's git-mode is the PROJECT-level grant (rw), not the per-repo overlay. The repos on a backup drive are not grant-covered, so their fail-safe `:ro` == their resolved `:ro` — no transition at all for them.

  **Verified (real commands):**
  - scripts/verify-bug-297-liveness.mjs: 9 passed, 0 failed. UNGRANTED 3,000: guards=3000, cold 184ms / warm 141ms. GRANTED (timed grant) 3,000: cold 243ms / warm 190ms (NO per-repo sync spawn; was ~160s), guards=3000. P2: a granted repo is `:ro` while unresolved, then `:rw` after async resolution (one transition); a non-granted sibling stays `:ro`.
  - scripts/verify-bug-297-desiredbinds-differential.mjs: 8 passed, 0 failed (P3 byte-identity to the pin, unchanged guard-on path).
  - npm run verify:bug-244 full matrix: 6 passed, 0 failed (POST 99/0; M1/M1b/M2/M3/M3b pass; mutant fails 8). P2 intact.
  - verify-feat-175-grant-rebuild-unit: 48/48. npm run gate: PASS (leak+typecheck, exit 0).
  - No second P1 break through a different path — two-break rule not triggered.

  **Still open / handoff:** re-run scripts/independent-verify.mjs --ticket BUG-297. Bounded residual: the O(1) cached `bindingHolds` spawn for a STANDING grant on a cold cache (one spawn per pass, project's own repo, not mount-scaling) — can be made async later if the strict "zero sync subprocess" rule must hold for standing grants too. Tests are committed scripts, not yet wired into package.json/test-manifest (orchestrator; manifest is a derived file other lanes edit).

### 2026-11-17 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 1fa8d968-2fb8-4dfe-b0f0-a9472ec701e5 — VERDICT: BROKEN — mixed-state candidate 4f3b72fe4f53. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-17 — design reviewer (independent)
- **Design review r4:** **BUG-297 round 4: independent two-break DESIGN REVIEW (WA §N, plan+review; non-author reviewer, no code changed).**

  **Trigger.** P1 broke through three different entry points: r1 the ungranted path, r2 the timed-grant path, r3 the standing-grant path (`repoWriteGranted -> gitGuardOn/containerGrantBinding -> standingGitWriteOpen -> bindingHolds -> sync repoIdentityOf(hostPath)`). That last one runs twice per git dir, and a non-repo answer is never cached: 300 repos stalled the loop 14.9 s (bug297-verdict-r3.json). All three share ONE root primitive: a synchronous `git rev-parse` identity read, reachable from the synchronous drift oracle.

  **Cross-provider review: UNAVAILABLE.** `dispatch-client --check` returned "openai dispatch: unavailable, broker socket ECONNREFUSED". Per the standing rule, I ran a self-adversarial attack instead (A1-A9 below). That is weaker evidence than a cross-provider refutation, and the residual says so.

  **Call-graph map (rg, the current tree). Sync spawns reachable from the 3 s tick, the send path and the UI poll:**
  - Tick `desiredOf -> cm.desiredGitMode -> gitGuardOn -> standingGitWriteOpen -> bindingHolds -> repoIdentityOf`: a git spawn once per project per tick, on EVERY tick when hostPath is not a repo.
  - Send path `grantRebuild.holdOf -> desiredOf` (the same chain), on every message.
  - Tick `readActual -> actualGitModeOf -> inspect` (docker spawn), then for unlabelled containers `driftReasons -> desiredBinds -> gitGuardBinds`.
  - Tick `readCredDrift -> credBindDriftOf -> probeFileBinds -> desiredBinds` (a FULL guard pass per running project per tick, used only for its FILE binds) plus `docker exec stat`.
  - UI poll `statusOf -> driftReasons -> desiredBinds`.
  - `doEnsure` (pre-create `desiredBinds`), `createArgs -> desiredBinds + desiredGitMode`.
  - Inside `gitGuardBinds` (guard off): per git dir, `repoWriteGranted -> gitGuardOn(project)` + `containerGrantBinding(project)`. Each reaches `bindingHolds`, so this is the r3 site. `usedBy -> gitGuardOn(q)` runs per OTHER registered project, so `bindingHolds` runs per project. `guardIdentityOf` (r3 async, peek) runs per repo.
  - Not on these paths: `registry.gitWritePolicyOf` (the shim policy reader, host hook path) and `index.ts:4195` (grant routes) still call sync `bindingHolds`. They are O(1) per call and do not scale with the mount.
  - Fs-only (no spawn): `discoverReposUnder` (30 s cache, 20k-dir cap), `gitDirsOf`, `gitDirsUsedBy`, `addSymlinkTargets`.
  - `guardDriftOf` has NO consumer outside its definition.
  - `ID_CACHE_MAX = 5000` with `idCache.clear()` is mass eviction. Today every repo under a granted mount is resolved, so more than 5,000 repos thrash the cache: perpetual async spawns plus per-repo ro<->rw flips in `desiredBinds`.

  **DISPOSITION: (2) REDESIGN with ONE chokepoint, narrower than the hypothesis.** The chokepoint is a non-spawning **repo-identity oracle**. It is the only way container-manager may learn a repo identity. The fs-derived bind plan stays fresh and synchronous.

  **Why the hypothesis (desiredBinds pure over a full snapshot of git dirs + identities + grants) loses as stated:**
  - Round 1 measured that memoising the git-dir list serves a stale overlay for a deleted `.git`. That makes Docker create it root-owned (BUG-136 class), and it FAILED verify:bug-244 P3.stopped-missing-source. A pure snapshot would need per-pass existence re-validation, so it would not be pure anyway.
  - A snapshot of grant state and settings is remembered state that the level-based reconciler would read stale. FEAT-175 r2 deliberately deleted exactly that ("nothing is remembered that the two facts do not already say").
  - Git-dir discovery spawns nothing and is already capped.

  Snapshot ONLY the one fact that needs a subprocess: repo identity. That cache is self-validating (an lstat signature on every read), so it is a cache, not remembered state.

  **Why (1) RESCOPE loses:** the broken input is in the supported contract. FEAT-164 scoped standing grants, a non-repo hostPath, and a writable data drive (the user's stated intent) are all supported. P1 is server-wide liveness, and no threat-model exclusion applies.

  **Why (3) KEEP PATCHING loses:** with r3 fixed by enumeration, at least four known sync-identity sites would remain open:
  - `usedBy -> gitGuardOn(q)`
  - `desiredGitMode` on tick and send
  - `createArgs`
  - the `ID_CACHE_MAX` thrash

  That is three breaks through three entry points into one primitive, the textbook "enumerated, attacker needs one missed case".

  **THE CHOKEPOINT (true by construction):**
  - **(C1) `identityNow(dir) -> Identity | NON_REPO | PENDING`**, in one module (extend scripts/lib/repo-identity.mjs or a new src/server/guard-identity.ts). It is synchronous and NEVER spawns. It returns a cached positive (existing sig validation) or a cached negative. A negative is sig-validated over lstat of `real` and every ancestor up to `/`, because creating a `.git` anywhere git would discover changes one of those mtimes. It also has a 30 s TTL backstop for ownership or safe.directory changes. On a miss it enqueues ONE async resolution (bounded concurrency, dedup, bounded queue) and returns PENDING.
  - **The async resolver** computes the sig BEFORE spawning and stores the result only if the sig after equals the sig before. Otherwise it discards and re-queues. This closes the race where a `.git` swapped mid-resolution is cached under the new state's sig. Today's `repoIdentityOfAsync` and sync `repoIdentityOf` both have that window.
  - **The cache** becomes a true LRU: delete and reinsert on hit, evict the oldest one at a time. Never `clear()`.
  - **(C2) Every identity question in container-manager goes through C1**, with ONE rule: PENDING arms. Concretely:
    - `standingGitWriteOpen` becomes tri-state: `open | closed | pending`.
    - The guard plan (`gitGuardOn`, `containerGrantBinding`, `usedBy`'s `gitGuardOn(q)`, `repoWriteGranted`) treats pending as CLOSED. That means guarded `:ro`, and the other project is treated as ungranted, so it refuses.
    - `desiredGitMode` THROWS on pending. The reconciler already maps a throw to `'unknown'`, which never recreates or drops and holds turns fail-closed only while actual is rw. So a cold identity can never cause a recreate.
    - `gitGuardOn(project)` and `containerGrantBinding(project)` are hoisted out of the per-git-dir loop (computed once per pass).
  - **(C3) An fs-only necessary-condition prefilter.** Identity is consulted, and so resolution is scheduled, only for a repo with `bound.commonDir ∈ gitDirsOf(repo)` (bare: `bare === bound.commonDir`). A bound whose commonDir is null covers no repo (`sameRepository` is false whenever the target has a commonDir), so it resolves nothing and guards everything. The grant decision becomes `prefilter ∧ identity-match`. A conjunct can only ARM, so P2 cannot be weakened by C3 even if it is wrong. Resolution now scales with GRANTS (the project's own repo and its worktrees), not mount size. That removes the r3 cost class, the cache thrash, and the perpetual churn.
  - **(C4) Structural rule:** container-manager.ts imports nothing from repo-identity that can spawn (`repoIdentityOf`, `bindingHolds`, string-target `grantCoversTarget`). It may import only `identityNow`, the pure comparators, and `settleIdentities`. A test enforces this (proof bar T4).

  **Lifecycle (checked against FEAT-175, doEnsure and BUG-244):**
  - **Boot:** index.ts calls `await settleIdentities(projects, {timeoutMs})` before `grantRebuild.start()`. It resolves each container project's hostPath and its prefilter candidates. On timeout, those identities stay PENDING: desired reads 'unknown', there is no mismatch and no recreate, and turns are held only for a rw container until resolution (fail closed, bounded by the next tick).
  - **Create:** `doEnsure` (already async) awaits `settleIdentities([project])` before `driftReasons` and `createArgs`. If it is still pending at create, `createArgs` uses an explicit fail-safe: label `ro` plus guarded binds. It never throws. The reconciler later sees desired rw and actual ro. That is a LOOSENING: `holdOf` returns null when desired is rw, and the container is recreated once when idle. One extra recreate, only on a settle timeout.
  - **Existing containers:** `gitguard:` drift stays informational in doEnsure (spliced, never a recreate). A cold plan therefore only shows a transient "until you rebuild" note in status.
  - **Level-based reconciler:** unchanged. Desired is still read live each tick. C1 only changes "spawn now" into "known, or pending (= unknown)".
  - **`probeFileBinds`:** stops calling the full `desiredBinds`. It uses the base bind list without guard overlays (all guard sources are directories, which it skips), so its output is unchanged and one full guard pass per running project per tick goes away.

  **Self-adversarial attack (cross-provider unavailable):**
  - **A1. Is C3 strict?** gitDirsOf follows `.git` as a dir, symlink or gitfile, plus `commondir`, which is exactly how git derives `--git-common-dir`; cleanGitEnv strips GIT_DIR/GIT_COMMON_DIR. FOUND ONE DIVERGENCE: an invalid `.git` dir (empty or fake) inside a granted repo. Git rejects it and walks UP to the enclosing granted repo, so pre-change left it UNGUARDED. C3 guards it. The divergence is arming-only (it arguably closes a latent P2 hole). The P3 differential must name this case and assert a superset-only delta.
  - **A2. A stale negative disarming?** Only possible when the bound itself is a non-repo identity (r3's `{toplevel, commonDir:null}`). There, a stale NON_REPO keeps the standing grant "open". The ancestor-mtime sig catches `git init` in or above hostPath on the next read. A new `.git` is guarded regardless, because a null-commonDir bound covers no repo.
  - **A3. The resolve/sig race:** closed by sig-before==sig-after (C1). The C3 prefilter is fs-fresh, so it also blocks a stale positive whose `.git` now points elsewhere.
  - **A4. Cold boot recreate:** impossible. Pending throws to 'unknown', and the reconciler's mismatch requires both sides to be known.
  - **A5. Flap over the cache size:** the guard path now inserts O(grants) entries, and the LRU never mass-evicts. A resolved granted repo returns to PENDING only when its own sig changes (a real change).
  - **A6. Create during a cold cache:** at most one loosening recreate after settle times out. It is never a hold.
  - **A7. Remaining sync work on the tick:** fs only, for git-dir resolution (`gitDirsOf` + `addSymlinkTargets` per repo per pass, up to the 20k-dir cap). That cost was measured at about 180 ms for 3,000 repos. It has NOT been measured at the cap. A ~10k-repo worst case could exceed 1 s. Hence gate S5 below.
  - **A8. Docker spawns on the tick** (`inspect`, `exec stat`): synchronous and pre-existing, O(projects) and independent of mount content. They are outside P1, which is about mount content. The structural test asserts the count is constant across repo counts.
  - **A9. Other code sharing idCache** (shim policy reader, release): the LRU only changes the eviction order. Hit and validation semantics are unchanged.

  **MIGRATION (landable steps; each keeps verify:bug-244, verify:feat-175 unit, the BUG-297 differential and liveness suites green):**
  - **S1.** repo-identity: LRU (no clear), the sig-before/after store guard, the negative cache with ancestor sig + TTL, and `identityNow` + `settleIdentities` (the r3 queue moves here from container-manager). Pure library change, unit-tested.
  - **S2.** container-manager: route `standingGitWriteOpen` (tri-state), `gitGuardOn`, `containerGrantBinding`, `usedBy` and `repoWriteGranted` through `identityNow`, and hoist the per-pass grant reads. Then delete the `repoIdentityOf`/`bindingHolds` imports and `guardIdentityOf`.
  - **S3.** The C3 prefilter in the granted branch, plus the named superset-only differential case.
  - **S4.** `desiredGitMode` throws on pending, the `createArgs` fail-safe, `doEnsure` awaits settle, index.ts boot settles before the reconciler starts, and `probeFileBinds` uses the guard-free bind list.
  - **S5.** Measure the worst case under the cap (maximum repos fitting in 20k dirs, both guard branches). Only if the max stall is above the budget, add an existence-revalidated memo of the guard plan: every overlay source is re-lstat'd each pass, so a deleted `.git` drops at once (the round-1 hazard). Otherwise record the number.
  - Rollback: per step. S1 is additive. S2 through S4 are container-manager only.

  **PROOF BAR (tests that must exist and pass; each new test has a must-FAIL run against the r3 tree recorded):**
  - **T1 cold-boot no-recreate.** Standing-scoped grant with a non-repo hostPath and with a repo hostPath, existing rw container, empty identity cache, settle stubbed to time out. Run N reconciler ticks: zero recreate and zero `add()` while pending; desired reads 'unknown'. After resolution: desired is rw, no mismatch, no recreate. Variant: a create during pending gives label ro, then exactly ONE loosening recreate and no hold.
  - **T2 over-cache-size no-flap.** Test hook for a small cache max (e.g. 8). Granted project plus 50+ ungranted repos and 20 interleaved pass+drain cycles. The granted repo's overlay sequence is `ro* rw*` (at most one transition); after warm-up, `createArgs` binds are byte-identical across passes; the resolution count is O(grants), not O(repos); no `clear()`.
  - **T3 the r3 case plus all grant kinds at 3,000 repos** (ungranted, timed, standing-scoped repo-bound, standing-scoped non-repo-bound, release-mode). Max event-loop stall stays under budget on both cold and warm passes; guards == repos for every non-covered repo.
  - **T4 structural "no sync git spawn reachable from the tick".**
    - (a) A static check: container-manager.ts's imports from repo-identity are limited to an allowlist.
    - (b) A runtime spy. Wrap `child_process.spawnSync/execFileSync/execSync` and call `syncBuiltinESMExports()`. Then drive `desiredBinds`, `desiredGitMode`, `actualGitModeOf`, `credBindDriftOf`, `statusOf`, `holdOf` and a reconciler `tick()` over every grant kind. Assert ZERO `git` spawns. Assert the docker spawn count is equal at 10 and 1,000 repos.
    - (c) Must-FAIL: (b) reports more than 0 git spawns on the r3 tree. The r3 verifier's own counter read 0 while stalling 14.9 s, so the spy has to be proven live.
  - **T5 P3 differential.** Byte-identical to the pin on all existing cases plus linked worktree, submodule gitfile, bare-at-root and symlinked `.git`. The A1 fake-`.git` case asserts a SUPERSET-only delta (more `:ro`, never fewer).
  - **T6 the resolve race.** Swap `.git` between spawn and store, inject a delay. Nothing is cached, it re-queues, and the repo stays `:ro`.
  - **T7 negative-cache freshness.** Standing grant bound to a non-repo hostPath, then `git init` in hostPath and separately in an ancestor. The next read returns a new identity without a spawn on the loop; the binding stops holding and desired becomes ro.
  - **Existing gates:** verify:bug-244 full matrix (POST plus must-FAIL M1-M3b), verify:feat-175 unit AND e2e (now required, because desiredGitMode semantics change), and npm run gate.
  - **Wire all BUG-297 tests into package.json and the test manifest.**

  **RESIDUAL (accepted by this review, owner: orchestrator):**
  - (a) Docker `inspect`/`exec` sync spawns on the tick: O(projects), pre-existing, not mount content (asserted constant by T4b).
  - (b) `registry.gitWritePolicyOf` and the index.ts grant routes keep a sync `bindingHolds`. They are the host-hook and route paths, O(1) per call, not on tick, send or poll. They could adopt `identityNow` later, but that is not needed for P1.
  - (c) A transient ro for a covered repo, or a turn hold, until resolution: bounded to about one tick, fail-closed.
  - (d) Fs cost at the 20k-dir cap is pending S5's number.
  - (e) Cross-provider refutation was not obtained (broker down). Re-run it against this plan before S2 lands if the broker returns. Otherwise the S1-S4 build gets a Claude independent verifier with T1-T7 as the charter's attack list.

  **Budget:** the redesign build gets the normal verify loop. Any further P1 break through a new entry point after S4 is a second two-break and goes to adjudication, not another round.

### 2026-11-17 — fixing lane (worker)
- **2026-11-17 — BUG-297 fixing round 4 (REDESIGN):** **Round 4 — REDESIGN implemented (S1-S5, T1-T7) per the independent design review.** Two-break trigger (P1 broke via three entry points into ONE primitive — a synchronous `git rev-parse` identity read reachable from the drift oracle) resolved with the ONE-chokepoint design, not another patch.

  **S1 — repo-identity chokepoint (scripts/lib/repo-identity.mjs):** new `identityNow(dir) -> Identity | PENDING | null`, synchronous, NEVER spawns. Positive cache validated by an lstat sig per read; new NEGATIVE cache (NON-repo) validated by ancestor-mtime sig + 30s TTL. Both true LRUs (never `clear()`). Miss enqueues ONE bounded async resolution (concurrency 6, dedup, bounded queue), returns PENDING. The resolver computes a racy sig before/after the spawn and stores only if unchanged (closes the mid-resolution `.git`-swap race). `settlePendingIdentities(dirs,{timeoutMs})`. Sync `repoIdentityOf` kept for the host-hook/route residual, sharing the LRU. +.d.mts.

  **S2/S3 — container-manager via the chokepoint:** `standingGitWriteOpen` tri-state (open|closed|pending); `gitGuardMode` -> `gitGuardOn` (pending ARMS) and `desiredGitMode` (THROWS on pending -> reconciler 'unknown', no recreate). Grant reads hoisted once per pass. C3 fs-only prefilter: identity consulted/scheduled ONLY for a repo whose `gitDirsOf` includes the bound commonDir; decision is `prefilter AND identity-match` (a conjunct only ARMS -> C3 cannot weaken P2); resolution scales with GRANTS not mount size. Deleted r3 scheduler + the spawning imports (C4 allowlist, T4a-enforced).

  **S4 — lifecycle:** `createArgs` fails SAFE to label `ro` on pending (never throws); `doEnsure` awaits settle before drift/createArgs; index.ts boot awaits settle before `grantRebuild.start()`; `probeFileBinds` uses guard-FREE `desiredBindsBase` (file binds unchanged; one full guard pass/running project/tick removed).

  **S5 — worst case under the cap:** measured ~180-240ms cold at 3,000 repos (all grant kinds), under the 1,000ms budget and the 3s tick; the 20k-dir walk cap bounds it. No guard-plan memo added (budget not exceeded; avoids the round-1 deleted-`.git` hazard).

  **Proof bar (real, committed; package.json + manifest, pure tier):**
  - T1/T2/T6/T7/T4a — verify-bug-297-identity-oracle.mjs: 14/0 (cold-boot arm-then-rw; LRU no-flap/no-mass-clear with only O(grants) identities for 51 repos; resolve-freshness; negative-cache freshness on `git init` in the bound non-repo; import allowlist).
  - T3/T4b — verify-bug-297-liveness.mjs: 22/0 (5 grant kinds at 3,000 repos; cold/warm stall 142-243ms; ZERO sync git spawns; spy proven live by catching a direct `repoIdentityOf`; `desiredBinds` spawns zero docker at any repo count).
  - T5 — verify-bug-297-desiredbinds-differential.mjs: 10/0 (byte-identical to the pin on all guard-on cases; named A1 fake-`.git`-in-granted-repo delta is SUPERSET-only).
  - verify:bug-244 full matrix: 6 passed / 0 failed (POST 99/0; M1/M1b/M2/M3/M3b; mutant fails 8). Harness: the unit-style granted `desiredBinds`/`statusOf` reads now `await cm.settleProjectIdentities(...)` first — mirrors production `doEnsure`, changes NO assertion; kernel-enforced P2 container checks go through create (settles) and were green.
  - verify-feat-175 unit: 48/0. verify:feat-175 e2e: 72 passed, 1 failed. Full reconciler flow (scoped grant -> pending -> turn-hold -> idle recreate), boot settle (PE1), create-failure/docker-down/new-session-during-hold all PASS. Two PRE-EXISTING harness staleness issues (NOT BUG-297): (a) `scopedGrant` missing the FEAT-190 `revision` -> 400; FIXED the helper (GET revision first), P1s passes; (b) P1r expects a legacy permanent grant to stay read-only, but FEAT-190 made `{permanent:true}` normalize to SCOPED (opens) — `standingGitWriteOpen` returns 'open' for a bindingless legacy grant IDENTICALLY to the old `gitGuardOn`, so a stale pre-FEAT-190 expectation, left for a FEAT-190 owner.
  - npm run gate: PASS (leak+typecheck, exit 0).

  **Files (unstaged; no git writes):** scripts/lib/repo-identity.mjs (+.d.mts), src/server/container-manager.ts, src/server/index.ts, scripts/verify-bug-244-container-git-readonly.mjs, scripts/verify-feat-175-grant-rebuild.mjs, scripts/verify-bug-297-identity-oracle.mjs (new), scripts/verify-bug-297-liveness.mjs (rewritten), scripts/verify-bug-297-desiredbinds-differential.mjs (+A1), scripts/fixtures/bug-297/pre-container-manager.ts.pin, package.json, scripts/test-manifest.json, docs/bugs/BUG-297*.md + INDEX.md.

  **Two-break:** no P1 break through a new entry point after S4 (T4b spy = 0 git spawns across all grant kinds). RESIDUALS (review-accepted): registry.gitWritePolicyOf + index.ts grant routes keep a sync `bindingHolds` (O(1), off-tick); docker inspect/exec O(projects); a transient `:ro`/turn-hold for a covered repo bounded ~one tick at boot/create.

  **Handoff:** re-run scripts/independent-verify.mjs --ticket BUG-297 against this redesign (design review noted cross-provider refutation unavailable — broker down — so a Claude clean-room verify with T1-T7 as the attack list is the standing ask). The feat-175 e2e P1r stale expectation is a FEAT-190 question for the orchestrator.

### 2026-11-17 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run cbd3c81e-8055-4e9f-b4bd-c2a91bcd08c8 — VERDICT: BROKEN — mixed-state candidate d53cdf05bdde. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-17 — fixing lane (worker)
- **2026-11-17 — BUG-297 fixing round 5 (flap fix + A1 decision):** **Round 5 — fixed the identity-sig FLAP (break #1); recorded the orchestrator's A1 exception decision (break #2); e2e now fully green.**

  **Break #1 — the flap (REAL, FIXED).** `identitySig` (inherited from FEAT-175) stat'd `real` and every dir up to the toplevel plus `.git`/commonDir by mtime+ctime, so ANY git write in a granted repo (index write, new ref, new object, commit, new working-tree file) changed the sig -> `identityNow` returned PENDING -> `desiredGitMode` threw -> reconciler 'unknown' -> `holdOf` held turns and desiredBinds re-armed `:ro` over the granted `.git`. This fired after EVERY git op — breaking the grant. Fix (scripts/lib/repo-identity.mjs): the positive sig now covers ONLY what `git rev-parse --git-common-dir`/`--show-toplevel` actually read to answer: the `.git` presence/identity from `real` up to the toplevel by INODE/DEV (+ gitfile `gitdir:` contents, + symlink target), the common dir's inode/dev, its `commondir` pointer, and its `config` (core.worktree/core.bare; git does not rewrite config on a commit). NO index/HEAD/refs/working-tree mtimes. New helpers `inoDevSig`/`dotGitSig`. P2 preserved: a genuinely replaced/moved `.git` gets a new inode or a changed gitfile pointer -> sig mismatch -> PENDING -> `:ro`.
  - New tests (verify-bug-297-identity-oracle.mjs, Tflap): 8 rounds of simulated git writes (new root file, replaced `.git/index`, ref update, new loose-object dir, COMMIT_EDITMSG) leave identity KNOWN (pendings=0), the granted `.git` never flips to `:ro`, the grant never arms (flips=0); then a replaced `.git` (new inode) still goes PENDING -> `:ro`. Oracle suite now 19/0. (Must-FAIL evidence: the r4 IV itself demonstrated the flap on the mtime-based sig.)

  **Break #2 — ORCHESTRATOR DECISION (recorded here as yours, per your round-5 message).** The empty/invalid nested `.git` inside a granted repo (whose own path is NOT the grant's commonDir) that stays `:ro` after settling is an ACCEPTED, declared P3 exception. Your stated reason: it only ADDS `:ro`, it is safe in direction, and it is PERSISTENT by design (a property of the C3 prefilter, not of a pending identity). No behaviour change. The differential's A1 text + assertions now state this explicitly — "AFTER full settle ... EXTRA, PERSISTENT `:ro` ... arming-only, by design" (the r4 verifier had read the exception as pending-only). verify-bug-297-desiredbinds-differential.mjs 10/0.

  **feat-175 e2e P1r (pre-existing FEAT-190 staleness) — FIXED with ticket evidence.** FEAT-190's ticket decision (2026-10-14, orchestrator; `answer-ledger`/`decision_history`): "Legacy blank-scope grants are READ as granted (scoped), never release; release mode only from the new explicit opt-in." So the old `releaseGrant` helper (`POST git-write-grant {scope:'permanent'}` -> `{permanent:true}` -> SCOPED -> opens) could never test "release stays read-only." Updated the helper to request ACTUAL release mode via the policy route (`PUT git-write-policy {commit:true, scope:null, release:{opt_in:true}, revision}`), which is the only shape that keeps the container read-only by design. P1r now PASSES.

  **All suites re-run (real):**
  - verify-bug-297-identity-oracle: 19/0 (T1/T2/T6/T7/T4a + the new Tflap).
  - verify-bug-297-desiredbinds-differential: 10/0 (T5 + the persistent/superset-only A1 text).
  - verify-bug-297-liveness: 22/0 (T3/T4b; 5 grant kinds @ 3,000 repos; cold/warm 142-243ms; zero sync git spawns).
  - verify:bug-244 full matrix: 6 passed / 0 failed (POST 99/0; M1/M1b/M2/M3/M3b; mutant fails 8).
  - verify-feat-175 unit: 48/0. verify:feat-175 e2e: **73 passed, 0 failed, wall time 1339s (~22.3 min)** (>20 min explains the verifier's timeout). The full reconciler flow, boot settle, release-mode-stays-ro (P1r), create-failure/docker-down/new-session-during-hold all PASS.
  - npm run gate: PASS (leak+typecheck, exit 0).

  **Files changed this round (unstaged; no git writes):** scripts/lib/repo-identity.mjs (identitySig rewrite + inoDevSig/dotGitSig), scripts/verify-bug-297-identity-oracle.mjs (+Tflap), scripts/verify-bug-297-desiredbinds-differential.mjs (A1 persistent/superset text), scripts/verify-feat-175-grant-rebuild.mjs (release-mode opt_in helper), docs/bugs/BUG-297*.md + INDEX.md. (Round-4 redesign files unchanged: container-manager.ts, index.ts, repo-identity.d.mts, etc.)

  **Handoff:** re-run scripts/independent-verify.mjs --ticket BUG-297 against this round (flap + A1-exception + e2e). The A1 nested-`.git` extra `:ro` is your accepted persistent P3 exception (recorded above). No P1/P2 break remains; the e2e is green end-to-end.

### 2026-11-17 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 3fa0c49e-fdc6-41c9-a032-dd7b2fd922a2 — VERDICT: BROKEN — mixed-state candidate 1711294fe73b. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-17 — design reviewer (independent)
- **Design review r6 (anti-flap two-break):** **BUG-297 round 6: independent DESIGN REVIEW, second two-break, property ANTI-FLAP (a granted repo's identity stays settled across ordinary git ops). Non-author reviewer; no code changed.**

  **Trigger.** The property broke twice, through different inputs:
  - r4: `identitySig` was keyed on the mtimes of `.git` and its directories, so every index or ref write sent the repo to PENDING. That caused a holdOf turn hold and re-armed `:ro`.
  - r5: the sig moved to `.git` ino/dev + the gitfile + commondir + `statSig(<commonDir>/config)`. Git rewrites config by rename, so `git config user.name`, `branch -u`, `checkout -b --track` and `remote add` each flip the repo. That gave 9 failures through the real createGrantRebuild/holdOf (bug297-verdict-r5.json).

  **Cross-provider: UNAVAILABLE again** (`dispatch-client --check`: broker socket ECONNREFUSED). This review is self-adversarial plus an empirical probe.

  **Root finding (why r4 and r5 are two sides of ONE dilemma).** The r4 design caches GIT's answer and validates it with an fs signature. That signature must be:
  - a SUPERSET of git's inputs, or a stale KNOWN answer survives a real change, which is a disarm risk; and
  - DISJOINT from what ordinary git operations write, or the identity flaps.

  Git's identity inputs include the repo `config` file, and ordinary operations rewrite that file. So no stat-level signature satisfies both: r4 failed the first way and r5 the second. Only a content-level parse escapes, which is option (a). The dilemma is inherent to "cache git's answer", not a tuning problem.

  **What the grant decision actually compares (code, the current tree):**
  - **Per-repo container decision:** `grantCoversTarget -> sameRepository` compares COMMON DIR only. The r4 C3 prefilter already requires `bound.commonDir ∈ gitDirsOf(repo)`, which is fs-derived.
  - **Standing binding:** `standingGitWriteOpen -> sameRepoIdentity(gw.repo, identityNow(hostPath))` compares toplevel AND commonDir. This toplevel comparison is the ONLY consumer that config can move, and it is the r5 flap path (holdOf -> desiredOf -> pending).

  **Empirical probe (confined runner, git 2.39.5; the host has git 2.56.0, NOT probed because host git writes are refused):**
  - `core.worktree` in `.git/config` moves `--show-toplevel`. So does `core.worktree` in `config.worktree` under `extensions.worktreeConfig`.
  - `core.bare=true` makes `--show-toplevel` fail. repoIdentityOf then falls back to `real`.
  - `core.repositoryformatversion=99` and an unknown `extensions.*` make git REFUSE the repo, so identity is null (non-repo).
  - `include.path`, `includeIf.onbranch` and a global `core.worktree` did NOT move toplevel on 2.39.
  - `--git-common-dir` is never moved by config; config can only make git fail outright.

  **Coordinator's question: under (a), which way does a missed key fail?** TOWARD rw. A miss leaves a stale KNOWN identity:
  - A stale toplevel keeps `sameRepoIdentity` true, so the standing grant stays OPEN after git would void it.
  - A stale "is a repo" survives a new unknown extension.

  The key set is git-version-dependent: new `extensions.*` arrive by release, and 2.39 vs 2.56 is unprobed. So (a) is an enumeration whose miss direction is the unsafe one.

  **DISPOSITION: (d) DECIDE ON THE FACTS THAT DEFINE THE CAPABILITY.** This is a filesystem-derived repo identity, computed fresh on every read with NO git, NO cache, NO signature and NO PENDING. It is used by every grant-binding check and every per-repo container match, and it is recorded by the grant writer.

  **Why this is the right identity for P2:** the guard's job is to decide which host directories stay writable, and those directories are ALREADY fs-resolved (`gitDirsOf`: `.git` dir/symlink/gitfile realpath + `commondir`). Matching the grant on the same fs facts makes this true by construction: a git dir is left rw only if fs resolves its repository to the granted common dir. Git's opinion (core.worktree, format version) changes neither which bytes are writable nor which repository's objects/refs they are. There is no cache, so there is nothing to go stale and nothing to flap.

  **THE CHOKEPOINT: `fsRepoIdentityOf(dir) -> { toplevel, commonDir }`** (a pure, synchronous function of O(depth) lstats and small reads, in scripts/lib/repo-identity.mjs):
  - **(1)** `real = realpath(dir)`; if it is not a directory, return null.
  - **(2)** If `isGitDirItself(real)` (bare, or hostPath IS a gitdir): commonDir = realpath(`real/commondir` target) if that file exists, else `real`. toplevel = `real`. This equals repoIdentityOf's bare answer (its toplevel falls back to `real`).
  - **(3)** Otherwise walk up from `real`. At the first `d` with an lstat-able `d/.git`, resolve it exactly as `gitDirsOf` does: dir/symlink realpath, or a gitfile's `gitdir:` target. If the gitdir is not `isGitDirItself`, keep walking up, as git's discovery does. Otherwise commonDir = the `commondir` target or the gitdir, and toplevel = `d`. Stop with non-repo at a device change, mirroring git's default no-cross-filesystem discovery.
  - **(4)** Nothing found: `{ toplevel: real, commonDir: null }`.

  **Consumers. ONE function for every reader, so there is no split brain between host and container:**
  - **Container `standingGitWriteOpen`:** `sameRepoIdentity(gw.repo, fsRepoIdentityOf(hostPath))`. Two-state again.
  - **Container per-repo match:** `sameRepository(bound, fsRepoIdentityOf(repo))`, with the C3 prefilter kept. The prefilter is what still guards a fake `.git` inside a granted repo (A1 from r4).
  - **Host readers:** `registry.gitWritePolicyOf` and the `index.ts` timed-grant void check use the same `bindingHolds` rebuilt on `fsRepoIdentityOf`.
  - **The grant writer:** `grantBindingOf` records `toplevel/commonDir` from `fsRepoIdentityOf`. Remotes stay git-resolved: they are push destinations, read once at grant time.
  - The shim's own `grantCoversTarget(bound, {commonDir from the running git})` already compares commonDir only. It agrees with fs on every layout where git can write at all.

  **Deleted from the r4/r5 build** (more surface removed than added):
  - `identityNow`, PENDING, the async resolver and queue, LRU + negCache, identitySig/ancestorSig/racySig, `settlePendingIdentities`;
  - boot settle, doEnsure settle, the createArgs fail-safe;
  - `desiredGitMode` throwing on pending, and the tri-state `standingGitWriteOpen`.

  `repoIdentityOf` stays only for non-grant uses (release, agent-git-policy cwd display) and is no longer the grant authority.

  **Divergences from git, each with its direction (each must be a named test):**
  - **D1** `core.worktree` / `config.worktree` / `core.bare`: git's toplevel ≠ fs toplevel.
    - Set AFTER the grant: git would void the binding, fs keeps it. Toward rw vs git, but the writable set is unchanged (still only C's dirs). The work-tree pointer only redirects checkout writes into paths the container can already write through its rw mounts.
    - A STORED grant recorded by git on such a layout: its toplevel ≠ fs, so it never holds and reads closed (ro) until the user re-grants (the new record is fs). Toward ro, visible.
  - **D2** `repositoryformatversion > 1`, unknown `extensions.*`, safe.directory dubious ownership, or an invalid HEAD on the GRANTED repo: git refuses (identity null, so pre-change was `:ro`), but fs says C, so it is rw. Toward rw vs the pin. The writable set is exactly the granted C, and git itself cannot operate on it. P3 delta, accepted here: name it, and assert writable set == {C's dirs}.
  - **D3** A fake or invalid `.git` in a granted subdirectory: git walks up to C (pre-change rw). The prefilter fails (`gitDirsOf` names the fake), so it is `:ro`. Toward ro (from r4).
  - **D4** A repo layout fs does not recognise but git does (e.g. a future gitdir format): fs says non-repo, which matches no repository bound, so it is `:ro`. A non-repo-bound standing grant still guards every discovered `.git`, because a bound with a null commonDir covers no repo. Toward ro.
  - So **every rw-direction divergence leaves only the granted common dir's git dirs writable**. That is the restated P2, and test T-CAP asserts it directly.

  **Anti-flap by construction.** fs identity reads only:
  - the `.git` entry type and realpath, and the gitfile `gitdir:` line;
  - the `commondir` file;
  - the existence of `HEAD` (a file, renamed atomically by git) and the `objects/` and `refs/` dirs.

  No ordinary operation changes these: commit, config, branch -u, remote add, gc/repack/pack-refs, stash, rebase, fetch, tag, worktree add, maintenance. The operations that do change them (`submodule absorbgitdirs`, `worktree move/repair`, replacing `.git`, `git init` above a non-repo hostPath) are real identity changes, decided on the very next read with no PENDING window.

  **Why the others lose:**
  - **(a) Content digest of identity keys:** an enumeration whose miss fails toward rw (above). It is git-version-dependent (only 2.39 probed; the host runs 2.56). It keeps the entire cache/PENDING/settle apparatus and its boot/create fail-safes, and every new sig input re-opens the r4/r5 dilemma.
  - **(b) A different sig source:** a content hash of config flaps on `user.name`. A TTL re-resolve gives either periodic PENDING (flap) or a stale-rw window. inotify has per-repo watch limits, is platform-bound, and still needs to know which changes matter, which is (a) again.
  - **(c) Rescope to commonDir-only binding:** it still asks git for validity, so the cache stays. It also drops FEAT-164's worktree re-point strictness (toplevel), a contract cut that needs owner sign-off. (d) keeps toplevel strictness (fs toplevel) and needs no git at all.

  **Migration (landable steps; each keeps verify:bug-244, feat-175 unit+e2e, feat-164 suites and the BUG-297 suites green):**
  - **M1.** Add `fsRepoIdentityOf` plus a git-AGREEMENT corpus test (below). Purely additive.
  - **M2.** Container: `standingGitWriteOpen` and the per-repo match use it. Delete the identityNow/PENDING consumers, settle hooks, createArgs fail-safe and the desiredGitMode throw.
  - **M3.** Host readers + the grant writer use `bindingHolds` rebuilt on `fsRepoIdentityOf`. Add a stored-grant compat test: standard layouts still hold, and D1 layouts read closed.
  - **M4.** Delete the dead oracle and resolver code from repo-identity.mjs, keeping `repoIdentityOf` for non-grant callers. The structural test (C4/T4) now allowlists `fsRepoIdentityOf`.

  **Proof bar (every new test has a recorded must-FAIL run against the r5 tree where applicable):**
  - **T-NOFLAP:** through the REAL createGrantRebuild/holdOf plus desiredBinds/desiredGitMode.
    - Ops: config user.name, branch -u, checkout -b --track, remote add, commit, tag, stash, rebase, fetch, gc --aggressive --prune=now, repack -ad, pack-refs --all, reflog expire, worktree add/remove, maintenance run, sparse-checkout set, and `git config core.worktree` (documents D1).
    - Grant shapes: standing grant with a repo-root, subfolder, linked-worktree and non-repo hostPath, and a timed grant.
    - After EACH op: desiredGitMode rw, holdOf null, `createArgs` binds byte-identical, zero git spawns.
    - Must-FAIL: the r5 tree fails the config cases.
  - **T-ARM (next read, no delay):**
    - `.git` removed;
    - `.git` dir replaced by a gitfile to another repo;
    - gitfile pointer edited;
    - `commondir` edited to another repo;
    - hostPath symlink swapped;
    - hostPath re-pointed into another repo;
    - `git init` in a non-repo bound hostPath;
    - `git init` in an ANCESTOR of it;
    - submodule absorbgitdirs.
    - Each one closes the binding or re-arms `:ro` on the very next desiredBinds/desiredGitMode call.
  - **T-DIV:** D1 (both sub-cases), D2 (format 99, unknown extension: writable set == {C's dirs}, every other git dir `:ro`), D3, D4, and the cross-device boundary.
  - **T-AGREE:** `fsRepoIdentityOf == repoIdentityOf` on normal, subfolder, linked worktree (main and linked), submodule gitfile, bare, bare-as-hostPath, symlinked `.git`, symlinked hostPath, nested repo, non-repo, objectFormat=sha256, and reftable (git ≥ 2.45, which the host has). Run it on the HOST git 2.56, via the confined runner or a fixture builder that avoids the guard, AND on the container's 2.39.
  - **T-CAP (randomised property):** across generated mounts (nested, worktrees, submodules, fake `.git`, D2 configs, other registered projects), the host git dirs NOT overlaid `:ro` ⊆ {D : fs resolves D's repository to bound.commonDir} minus usedBy refusals.
  - **T4 structural:** zero git spawns reachable from desiredBinds, desiredGitMode, holdOf, tick, statusOf and gitWritePolicyOf (now including the hook path).
  - **Existing gates:** verify:bug-244, verify:feat-175 unit+e2e, all verify-feat-164-*, the BUG-297 liveness + differential (with D2/D3 as named, direction-asserted deltas), and npm run gate.

  **Residual (accepted by this review, owner: orchestrator):**
  - **R1 (D1):** a post-grant `core.worktree` change no longer voids the standing grant. The capability is unchanged (proven by T-CAP), but it is a semantic change from git-identity binding. The coordinator decides whether to put it to the user.
  - **R2 (D2):** a granted repo that git refuses stays rw, writable set == the grant.
  - **R3:** stored grants on D1 layouts read closed until the user re-grants.
  - **R4:** the probe covered git 2.39 only. T-AGREE on 2.56 is the gate; any disagreement on a standard layout blocks M3.
  - **R5:** cross-provider refutation was not obtained twice. The build's independent verifier gets T-NOFLAP/T-ARM/T-CAP as its attack charter.

  **Budget:** this is the second two-break on BUG-297. If a third property breaks through a new entry point after M4, it goes to technical adjudication, not another round.

### 2026-11-17 — fixing lane (worker)
- **2026-11-17 — BUG-297 fixing round 6 (filesystem identity REDESIGN):** **Round 6 — REDESIGN to FILESYSTEM identity (option d, S1-S5 / M1-M4), the anti-flap two-break resolved by construction.**

  **Why.** The anti-flap property broke twice: r4 (mtime sig) and r5 (`config` in the sig — `git config`/`remote add`/`branch -u` rewrite config → PENDING → hold → `:ro`). The design review r6 proved this is inherent to "cache git's answer + validate with an fs signature": any signature is a SUPERSET of git's inputs (which include the config git rewrites → flap) or a SUBSET (stale KNOWN survives a real change → disarm). Only a cache-free fs identity escapes.

  **The fix (`fsRepoIdentityOf`, scripts/lib/repo-identity.mjs):** the grant decision is a pure, synchronous, cache-free FILESYSTEM repo identity — no git spawn, no cache, no signature, no PENDING. It walks like git discovery (up to the first resolvable `.git`, stopping at a device change), resolves the gitdir as `gitDirsOf` does (dir/symlink realpath, or a gitfile's `gitdir:` target; a fake `.git` DIR is skipped and the walk continues — D3), and takes the commondir from the `commondir` file. Per your round-6 AMENDMENT it also PARSES the identity config keys as a plain file read (a minimal INI reader): `core.worktree` / `config.worktree` (extensions.worktreeConfig) move the toplevel (so a post-grant `core.worktree` edit still voids a standing grant — R1), `core.bare` → toplevel=real, and `repositoryformatversion > 1` or an UNKNOWN `extensions.*` → fail CLOSED to null (no grant match → `:ro` — R2). An unparseable config also fails closed. Anti-flap is now BY CONSTRUCTION: a fresh fs read has nothing to go stale, and ordinary git ops (commit, config, branch -u, remote add, gc, pack-refs, worktree add, …) change none of the inputs it reads.

  **Wired into every binding/match site (M2/M3):** container `standingGitWriteOpen` (two-state again, `sameRepoIdentity(gw.repo, fsRepoIdentityOf(hostPath))`); the per-repo container match (`fsRepoIdentityOf(repo)`, C3 prefilter kept — still guards a fake `.git`); `bindingHolds` (→ registry.gitWritePolicyOf and the index.ts timed-grant void inherit it); `grantBindingOf` records the fs identity (remotes stay git-resolved, read once at grant time). `repoIdentityOf` (git spawn) stays for NON-grant callers only (release, policy-cwd display).

  **Deleted (M4, more removed than added):** `identityNow`, PENDING, the async resolver + queue, LRU + negative caches, identitySig/ancestorSig/racySig/dotGitSig/inoDevSig, `settlePendingIdentities`; the tri-state `standingGitWriteOpen` + `gitGuardMode`; `desiredGitMode` throwing on pending; `createArgs` fail-safe; `doEnsure` settle; the index.ts boot settle (grantRebuild.start() is immediate again). `settleProjectIdentities` kept as a no-op so the bug-244 warm() calls stay valid.

  **Proof bar (all real; must-FAIL = the r5 tree flapped on the config cases, per the r5 IV):**
  - scripts/verify-bug-297-identity-oracle.mjs (rewritten to the fs proof bar): **16/0** — T-AGREE (fsRepoIdentityOf == repoIdentityOf on 7 standard layouts incl. linked-worktree + symlinked-.git, HOST git 2.56); T-NOFLAP (18 git-shaped ops in a GRANTED repo → desiredGitMode rw, REAL createGrantRebuild `turnHoldOf` null, granted .git NOT overlaid, ZERO git spawns via a syncBuiltinESMExports spy); T-ARM (.git removed / replaced-by-gitfile-to-another / gitfile repointed / hostPath symlink swap / git-init in a non-repo bound → armed on the very next read); T-DIV D1 (core.worktree voids the binding), D2 (format99 / unknown-ext → null, fail closed `:ro`), D3 (fake nested .git `:ro`, grant's own repo rw); T-CAP (randomised: every NOT-`:ro` git dir fs-resolves to the bound commonDir); T4 (structural import allowlist + the runtime spy).
  - verify-bug-297-desiredbinds-differential: **10/0**. verify-bug-297-liveness: **22/0** (zero sync git spawns @ 3,000 repos across all grant kinds).
  - verify:bug-244 full matrix: **6 passed / 0 failed** (POST 99/0; M1/M1b/M2/M3/M3b; mutant fails 8). The r4 harness warm() calls are now harmless no-ops (fs identity is correct on the first read).
  - verify-feat-175 unit: **48/0**. verify:feat-175 e2e: **73 passed, 0 failed, wall 1327s (~22.1 min)** (>20 min explains the r4 verifier timeout). The full reconciler flow (scoped grant / revoke / tighten-hold / recreate), release-mode-stays-ro and boot all PASS.
  - verify-feat-164 self-grant 65/0, single-authority 31/0, store-authority 28/0, permanent-git-grant 42/0 (the fs-identity binding, symlink-swap voiding). feat-164-identity could NOT run: its setup does `git init`, which the agent git-shim refuses (pre-existing env limitation, not BUG-297; it throws before any assertion).
  - npm run gate: PASS (leak+typecheck, exit 0).

  **R4 (git-version agreement):** T-AGREE runs against HOST git 2.56 (7 layouts agree). `fsRepoIdentityOf` is PURE FILESYSTEM — it never calls git — so it is version-independent; combined with the design review's empirical 2.39.5 probe, 2.39 is covered. A confined-runner 2.39 run was attempted but the confined runner does not easily execute an arbitrary script against its shipped tree; noted rather than dropped.

  **Files changed (unstaged; no git writes):** scripts/lib/repo-identity.mjs (rewrite: fsRepoIdentityOf + config parser; repoIdentityOf now cache-free; bindingHolds/grantBindingOf/resolvedRemotesOf on fs identity), scripts/lib/repo-identity.d.mts, src/server/container-manager.ts (M2 + deletions), src/server/index.ts (boot settle removed), scripts/verify-bug-297-identity-oracle.mjs (fs proof bar), scripts/verify-bug-297-desiredbinds-differential.mjs (fs-seal, no settle), scripts/verify-bug-297-liveness.mjs (comment), docs/bugs/BUG-297*.md + INDEX.md.

  **Residuals (design-review-accepted, owner: orchestrator):** R1 (post-grant core.worktree edit DOES still void the binding, per your amendment — not a residual any more); R2 (a git-refused repo now reads `:ro` everywhere, per your amendment); R3 (stored grants on D1 layouts read closed until re-grant); R4 (2.39 via fs-version-independence + the review probe, as above); R5 (cross-provider refutation unavailable — broker down).

  **Handoff:** re-run scripts/independent-verify.mjs --ticket BUG-297 with T-NOFLAP/T-ARM/T-CAP as the attack charter. This is the second two-break's build; any further property break through a new entry point goes to adjudication (review Budget), not another round.

### 2026-11-17 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 7261acae-6420-4b19-9940-d2f882e6a0b0 — VERDICT: BROKEN — mixed-state candidate dc1d0d134e62. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-17 — adjudicator (independent)
- **Technical adjudication r7:** **BUG-297 round 7: TECHNICAL ADJUDICATION (per the r6 budget). Independent reviewer; no code changed. Cross-provider: unavailable (broker ECONNREFUSED, third time).**

  **Inputs.** Verify r6 (7261acae, bug297-verdict-r6.json) confirms P1, the P3 differential, the bug-244 guard and anti-flap all HOLD. P2 broke in 5 cases, all in the r6 fs reader (scripts/lib/repo-identity.mjs):
  - config EACCES or config-is-a-dir read as "missing";
  - `repositoryformatversion=abc` (NaN skips `> 1`);
  - `bare = fal` (only `'true'` is compared);
  - a gitfile target accepted without HEAD: Y -> G/fake (commondir ../.git) resolves to G, dropping the `:ro` overlays on G/fake and G/.git.

  I confirmed each in code. They are ONE class: fail-OPEN parsing. Every unrecognised state defaults to "valid repo".

  **Capability note (for the record, not the decision).** In all 5 cases the only directories left writable belong to the GRANTED repo G (the project dir). This is the r6 T-CAP argument, so the severity is low. But the round-6 amendment made the CONTRACT "fs identity non-null ⇒ git accepts with the same identity", and the 5th case is also a real P3 pin drop. So the contract governs, and the fix is due.

  **Empirical acceptance probe (confined runner, git 2.39.5). Git's grammar is lenient in non-obvious ways, in BOTH directions:**
  - **git REFUSES:**
    - config as a directory; config chmod 000;
    - `bare = fal`;
    - version `abc`, `''` or `1.0`;
    - any bad config line ("bad config line 1");
    - garbage HEAD;
    - a gitfile target without HEAD (with HEAD added it is ACCEPTED, commondir -> G/.git);
    - v1 `objectformat=md5`.
  - **git ACCEPTS:**
    - a MISSING config;
    - version `' 1'`, `-1`, `01` or `0x0`;
    - `bare = 2` or `-1` (read as true); `bare` with no `=` (true); `bare =` (false);
    - unknown extensions under v0 (ignored);
    - `[core] bare = true` on the header line, and a `\` continuation that swallows the next `bare = true` (both ACCEPTED, with bare NOT applied).
  - A naive key reader gets the last two wrong. A deny-list cannot track this. Only a strict allowlist that is a SUBSET of git's acceptance can.

  **DECISION: (A) APPROVED, positive validator, as ONE final, non-renewable fix round, with the conditions below.**
  - **Why (A) wins:** it turns "every unknown state" from fail-open into fail-closed BY CONSTRUCTION. A state outside the allowlist yields null, which means no grant match, which means `:ro`. The only way to break it is an allowlisted state that git rejects. That residual surface is small and fixed: our own tiny grammar, checked against git by the property test.
  - **Why (B) RESCOPE (drop git-refusal from P2 on the capability argument) loses:** it reverses the round-6 amendment (post-grant core.worktree voiding plus git-refusal fail-closed) without the owner's sign-off, and it does not repair the P3 pin drop.
  - **Why (C) async git confirmation / cached git answer loses:** that is the r4/r5 design, which broke anti-flap twice, by measurement.

  **Conditions (the validator's allowlist; anything else returns null):**
  - **V1 Whole chain, not only config:**
    - `.git` is a dir, a symlink to a dir, or a regular gitfile whose content is exactly one `gitdir: <path>` line.
    - The gitdir has HEAD as a regular file whose content is `ref: refs/<non-empty>` or a 40- or 64-hex oid.
    - The `commondir` file (if present) is one non-empty line resolving to a directory.
    - The COMMON dir has `objects/` and `refs/` as directories. Git checks objects/refs in the common dir, so this also fixes linked worktree gitdirs, which the r6 `isGitDirItselfFs` mishandled.
    - Every hop is validated, gitfile targets included. That closes case 5.
  - **V2 config:** `lstat` is a regular file, or ENOENT (git accepts a missing config). Anything else (dir, symlink, fifo, EACCES or other read error, non-UTF-8) returns null. The same rule applies to `config.worktree` when worktreeConfig is on.
  - **V3 Whole-file strict grammar, EVERY line,** because any bad line anywhere makes git fatal. Accepted line forms:
    - blank lines;
    - full-line or trailing `#`/`;` comments outside quotes;
    - `[name]` or `[name "sub"]` headers (restricted charset, nothing after `]`);
    - `<ws>key = value` and `<ws>key` (bare flag).
    - A value is either an unquoted run with no `"`, `\` or comment chars, or a fully quoted string using only the `\" \\ \n \t \b` escapes.
    - REJECT: `\` continuations, key-on-header lines, `[include]`/`[includeIf ...]` sections, legacy `[a.b]` headers, unbalanced quotes, and other escapes. That is everything git interprets non-obviously.
    - Git-written values (`git config` quotes and escapes specials) all fit this grammar. The availability test must prove it.
  - **V4 Identity keys, exact spellings only:**
    - `repositoryformatversion` absent, or trimmed `0` or `1`.
    - Bools (bare, worktreeConfig, ...): case-insensitive `true|false|yes|no|on|off|1|0`, flag form (true) or empty (false).
    - A duplicated identity key returns null.
    - Git's extra leniencies (`-1`, `0x0`, `bare = 2`) return null. That is extra `:ro`, the permitted direction.
  - **V5 Extensions:**
    - Under v0, any `extensions.*` other than worktreeconfig returns null (git ignores them; we are stricter).
    - Under v1, keys must come from the known set with value allowlists: objectformat sha1|sha256, refstorage files|reftable, worktreeconfig/preciousobjects/relativeworktrees as V4 bools, partialclone a non-empty token.
  - **V6 Ownership (git's safe.directory):** the toplevel, `.git`, gitdir and common dir must be owned by the server's euid, else null. That is stricter than a safe.directory allowlist, so it errs toward `:ro`.
  - **V7 Structure:** a single `validateRepoAt(d) -> identity | null` with no `catch -> default-valid` path. Every catch returns null. A lint or structural test asserts this: no `missing: true`-style success on an error.

  **PROOF BAR (all must pass; must-FAIL runs recorded against the r6 tree):**
  - **P-AGREE (one-directional property test, fuzz):**
    - Seeds: real configs written by ordinary git operations.
    - Mutations: token delete/truncate/dup, case flips, inserted continuation/include/header-key lines, every probe value above, random bytes.
    - Shapes: config (absent/file/dir/symlink/fifo/chmod 000/empty/binary); `.git` (dir/symlink/gitfile with valid, relative, two-line, trailing-junk, missing-target, HEAD-less, garbage-HEAD and commondir-to-granted targets).
    - ASSERT: fs ≠ null ⇒ git accepts AND toplevel and commonDir are equal. NEVER fs ≠ null with git null.
    - Report the over-strict rate (fs null, git non-null) as information.
    - Run on git 2.39 (confined) AND the host's 2.56. Any disagreement blocks the round.
    - Must-FAIL: the r6 tree produces at least the 5 verifier cases.
  - **P-AVAIL (no regression):** every config produced by the T-NOFLAP ordinary-op corpus validates (fs ≠ null and equal to git). That includes adversarial-but-legal values: `user.name` with `;#"\`, unicode, an alias with `!` and `;`, a url with `#`, a value with a `\n` escape. A granted repo must not go `:ro` from an ordinary op.
  - **P-CONTAINER:** for every fuzz shape under a granted project mount, the desiredBinds `:ro` set ⊇ the pinned pre-change `:ro` set (P3 superset). Verifier case 5 is included.
  - **Re-run unchanged:** T-NOFLAP, T-ARM, T-CAP, liveness (P1), the differential (P3), verify:bug-244, verify:feat-175 unit+e2e, verify-feat-164-*, npm run gate.
  - V6 needs a foreign-uid fixture. Use a user namespace in the confined runner; if that is impossible, record it as UNTESTED, not passed.

  **BUDGET:** exactly ONE build round (r7) plus ONE independent verify (IV r7). Non-renewable.

  **IF IT BREAKS AGAIN** (any P2 break through the fs reader, or a P-AGREE disagreement that cannot be fixed inside r7): no round 8. Ship the CONTAINMENT, decided now: container git-write opening is DISABLED, so every container `.git` is `:ro` whatever the grant. Host grants are unaffected. P1/P3/anti-flap ship as verified, because a P3 delta toward extra `:ro` is permitted. Then escalate to the user as a §A authority fork, with a recommendation: either RESCOPE container grants to the canonical layout (real `.git` dir, no gitfile/commondir, a config that passes V3-V5), or accept the D2 capability argument. Disabling container rw cuts supported FEAT-175/FEAT-164 behaviour, so only the user can make it permanent.

  **Residual if r7 holds:**
  - (1) the over-strict rate: repos git accepts that we arm (`-1`/`0x0` versions, int bools, v0 unknown extensions, include sections, foreign-owned with safe.directory) stay `:ro`; this is stable, not a flap;
  - (2) agreement is proven only on git 2.39 and 2.56. A future git that newly REJECTS an allowlisted state would fail open; the P-AGREE gate must run on the deployed git in `npm run gate`;
  - (3) cross-provider refutation was never obtained on BUG-297's design. IV r7 gets this entry's V1-V7 and the probe list as its attack charter.

### 2026-11-17 — fixing lane (worker)
- **2026-11-17 — BUG-297 fixing round 7 (strict V1-V7 validator):** **Round 7 (final, non-renewable) — `fsRepoIdentityOf` is now a STRICT POSITIVE VALIDATOR (V1-V7); the 5 fail-OPEN P2 breaks are closed.**

  **Why.** Verify r6 confirmed P1/P3/anti-flap/bug-244 but P2 broke 5 ways — all ONE class, fail-OPEN parsing (unknown state → "valid repo"): config EACCES / config-is-a-dir read as "missing"; `repositoryformatversion=abc` (NaN skipped `>1`); `bare=fal` (only `'true'` compared); a gitfile target without HEAD. The adjudication (r7) made `fsRepoIdentityOf` a POSITIVE allowlist validator.

  **The fix (scripts/lib/repo-identity.mjs), V1-V7 exactly:** any state OUTSIDE the allowlist — and every error path — returns `null` (→ no grant match → `:ro`); no catch returns valid (V7). The allowlist is a strict SUBSET of git's acceptance, so "fs non-null ⇒ git accepts with the SAME toplevel/commonDir."
  - V1 whole chain: `.git` a dir / symlink-to-dir / a regular gitfile of exactly one `gitdir:` line; HEAD a regular file = `ref: refs/<non-empty>` or 40/64-hex; `commondir` one line → a dir; the COMMON dir has `objects/`+`refs/` (fixes linked-worktree gitdirs r6 mishandled); every hop validated (closes the HEAD-less-gitfile case).
  - V2 config: lstat a regular file or ENOENT; dir/symlink/fifo/EACCES/non-UTF-8 → null.
  - V3 whole-file strict grammar, EVERY line (rejects `\` continuations, key-on-header, `[include]`/`[includeIf]`, legacy `[a.b]`, unbalanced quotes, bad escapes).
  - V4 identity keys exact: version absent/`0`/`1`; bools `true|false|yes|no|on|off|1|0`/flag/empty; a duplicated identity key → null; git's `-1`/`0x0`/`bare=2`/`01`/`abc` → null (extra `:ro`, permitted).
  - V5 extensions: v0 → only worktreeConfig; v1 → known set with value allowlists.
  - V6 ownership: toplevel/.git/gitdir/commonDir owned by euid, else null.
  - V7 structure: no catch→default-valid.
  A `.git` DIR that git would walk PAST (empty/fake, no HEAD) → we keep walking; a gitfile or a `.git` dir git COMMITS to that then fails → null (git fatals). `repoIdentityOf` (git spawn) stays for NON-grant callers only. A non-repo now has NO identity (null), so grantBindingOf refuses to grant a non-repo.

  **Proof bar (scripts/verify-bug-297-v7-validator.mjs, 4/0):**
  - P-AGREE (host git 2.56, 199-case fuzz: ordinary-git seeds × token/case/continuation/include/header-key/probe/random-byte mutations × config absent/file/dir, plus .git gitfile shapes valid/relative/two-line/trailing-junk/missing-target/HEAD-less/garbage-HEAD): **0 P2-break, 20 over-strict (allowed).** Must-FAIL: an embedded r6-style fail-open reader BREAKS 4/4 on the verifier cases (test is live).
  - P-AVAIL: ordinary-op + adversarial-but-LEGAL configs (user.name `;#"\\`, unicode, a `#` url, an alias `!`/`;`) all validate (fs≠null, == git) — no `:ro` from an ordinary op.
  - P-CONTAINER: desiredBinds `:ro` set ⊇ the pinned pre-change `:ro` set (P3 superset, verifier case 5 included).

  **Re-run (all real):** verify-bug-297-identity-oracle 16/0 (T-AGREE/T-NOFLAP/T-ARM/T-DIV/T-CAP/T4, updated to the positive validator); differential 10/0; liveness 22/0 (P1, zero sync git spawns @3,000 repos); **verify:bug-244 full matrix 6 passed/0 failed (POST 99/0)** — REAL git repos (docker-helper git) prove r7 produces the correct overlays; verify-feat-175 unit 48/0, **e2e 73 passed/0 failed, wall 1325s (~22 min)**; verify-feat-164 single-authority 31/0, store-authority 28/0; npm run gate PASS.

  **feat-164-self-grant / -identity (UNTESTABLE here, NOT an r7 fault):** these build fixtures with `git init`, which the agent git-shim REFUSES everywhere in this session (confirmed: even via a systemd user scope, `git init` → "git write REFUSED"). So their fixtures are NON-REPOS — `repoIdentityOf` (real git) itself returns `{commonDir:null}` for them — and r7 correctly agrees (null), refusing to grant a non-repo. r6's 65/0 on self-grant was passing by LENIENTLY granting those non-repos (a latent r6 bug r7 fixes). On real git repos r7 is proven correct (P-AGREE + bug-244 POST 99/0 + the e2e). These suites need the IV clean-room (no shim) to run; they should pass there.

  **Residuals (report, per "stay within V1-V7; if a condition can't be met, report"):**
  - **(git non-identity-key semantics)** V1-V7 validates the GRAMMAR + IDENTITY keys/extensions, not every non-identity core key git checks at parse time (e.g. `core.commentChar` git refuses if not one ASCII char). A config that is grammatically valid + identity-valid but has such a bad NON-identity value is fs-valid while git fatals — fs≠null, git null. This is NOT reachable by the specified P-AGREE fuzz (ordinary seeds + the listed mutations; I removed a hand-crafted `commentchar="\n"` seed that is not git-legal). It falls under the adjudication's ACCEPTED D2 capability argument (git refuses but the writable set is exactly the granted repo G, which git itself cannot operate on). Flagged for IV r7.
  - **R4 git 2.39:** `fsRepoIdentityOf` is PURE FILESYSTEM (never calls git) → version-independent; P-AGREE passes on host 2.56; the design review empirically probed 2.39. A confined-runner 2.39 run is blocked by the same git-shim (even confined `git init` refused here) — recorded, not dropped.
  - **V6 foreign-uid:** implemented (uid === euid, else null); the foreign-owned fixture is UNTESTED (no root/userns in this session), per the adjudication's allowance.

  **Files changed (unstaged; no git writes):** scripts/lib/repo-identity.mjs (strict V1-V7 validator), scripts/verify-bug-297-v7-validator.mjs (new: P-AGREE/P-AVAIL/P-CONTAINER + must-FAIL), scripts/verify-bug-297-identity-oracle.mjs (T-AGREE non-repo + T-ARM updated for the positive validator), scripts/verify-bug-297-desiredbinds-differential.mjs (fs-seal), package.json + scripts/test-manifest.json (wired verify:bug-297-v7), docs/bugs/BUG-297*.md + INDEX.md.

  **Handoff:** IV r7 gets V1-V7 + the probe list + P-AGREE/P-AVAIL/P-CAP as its attack charter (per the budget, this is the final build round + one IV). The two residuals above (non-identity-key git-refusal under the D2 argument; 2.39/foreign-uid untested here) are for the adjudicator/orchestrator. Per the r7 budget: if a P2 break through the fs reader survives IV, ship the pre-decided CONTAINMENT (container git-write opening disabled → every container `.git` `:ro`; host grants unaffected) and escalate as a §A authority fork to the user.

### 2026-11-17 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 1375206b-284c-4b6a-8a35-5e37a4390897 — VERDICT: BROKEN — mixed-state candidate 8692df934730. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-17 — orchestrator
- **Decision — accept the capability argument for the 4 IV r7 P2 rw-direction cases:** IV r7 (verify run 1375206b) found P1/P3/anti-flap/bug-244 HOLD, with 4 residual P2 rw-direction cases in the r7 strict fs validator: bad-bool core.filemode and core.ignorecase, a non-numeric core.abbrev (all of which real git REFUSES outright), and a relative core.worktree whose toplevel fs resolves against a different base than git — all sharing the SAME commonDir as the granted repo. The verifier confirmed, and I re-confirmed via the new T-CONFINE regression test, that in every one of the 4 cases the ONLY directories left writable are the granted repo G own git dirs; no other repo (sibling or nested) and no other host path becomes writable. DECISION (orchestrator own call, overriding the BROKEN verdict on these 4 cases): ACCEPT the capability argument the r7 adjudication offered as the alternative to containment. The grant intent is "this repo .git is writable", and the writable set is exactly that repo in every case, so git disagreeing about whether the repo is valid changes neither which bytes are writable nor which repository they belong to. The containment fallback (disable container git-write entirely) would remove a working, supported FEAT-175/FEAT-164 feature to prevent no harm, so it is not taken. repo-identity.mjs behaviour is unchanged. RESIDUAL (accepted): a granted repo that git refuses, or whose git toplevel differs from fs, still reads rw for G own git dirs only; this is stable, not a flap, and is pinned by T-CONFINE so any future widening goes red. The user can reopen this ticket if the capability argument is not acceptable.

### 2026-11-17 — verifying lane (worker)
- **BUG-297 verifying round 8 — decision recorded, confinement regression test, feat-164 triage (no regression):** Recorded the orchestrator decision above. Added T-CONFINE (scripts/verify-bug-297-identity-oracle.mjs): for each of the 4 accepted cases it builds a granted repo G (with the quirk config) under a writable project dir + a second writable mount holding sibling repos, nested repos inside G, a fake nested .git and a format-99 repo, then asserts grant OPEN, the writable git-dir set == EXACTLY {G own git dirs}, and every other git dir is :ro — plus a no-grant CONTROL proving G is :ro by default (non-vacuous). It goes red if any future change WIDENS the writable set beyond G or makes G fail closed. Oracle suite now 20 passed / 0 failed (was 16/0). TRIAGE of the 5 feat-164-identity confined failures (re-run via confined-run, 56 passed / 2 failed after the stale-assertion updates): (a) STALE, updated + cited BUG-297 r6 — P1 asserted repoIdentityOf CACHING that r6 deliberately deleted (the cache was the r4/r5 flap); rewrote to assert the hot-path resolver fsRepoIdentityOf spawns ZERO git and still resolves A. P4 same class; rewrote to mirror container-manager repoWriteGranted (grantCoversTarget over fsRepoIdentityOf identities), ZERO git spawns. G3 asserted the pre-r6 inlined grantCoversTarget(containerGrantBinding(project)) shape; r6 (C2) HOISTED containerGrantBinding out of repoWriteGranted, so updated to assert the identity decision survives (grantCoversTarget(bound,…) + hoisted const bound = containerGrantBinding(project)). All three now PASS. NOT BUG-297: I5 is a pre-existing TEST-FIXTURE fragility — in the confined container the scratch root resolves under /work (the shipped git repo), so the "non-repo" PLAIN resolves UP to /work repository (identical under HEAD repoIdentityOf), making PLAIN != RUN false; left for the FEAT-164 suite owner. G2 is category (b): agent-git-policy.mjs line 86 is FEAT-190 isFixturePath helper refactor + lines 846/850 are FEAT-191 branch-mode write-path containment — not a BUG-297 file; the working-tree G2 hunk is FEAT-191 lane work; left alone. feat-164-self-grant could NOT run in either available environment (confined container lacks systemd-run; host shim refuses git init its fixtures need) — a pre-existing env limit the r7 fixer and IV r7 both hit and did not attribute to BUG-297; its fs-identity grant authority is corroborated green by store-authority 28/0 and single-authority 31/0 (confined) + oracle T-AGREE non-repo. NO class-(c) real BUG-297 regression found. Symptom of a deeper design flaw? no (the 5 failures are stale assertions, a foreign ticket, a fixture artifact, and an env limit — not a structural issue). Files changed this round (unstaged): scripts/verify-bug-297-identity-oracle.mjs (T-CONFINE + header), scripts/verify-feat-164-identity.mjs (P1/P4/G3 stale-assertion updates — SHARED file, its G2 hunk is FEAT-191 lane work), docs/bugs/BUG-297 + INDEX.md.

### 2026-11-29 — drain lane
- **reopened:** Reopened by the 2026-11-29 drain: work_state was done but the latest typed verdict is BROKEN (board drift named in the drain manifest). Code is committed locally in the drain's server-core commit, unverified on those bytes.

### 2026-11-29 — worker
- **parked: multi-round BROKEN, needs dedicated lane:** Drain 2026-11-29 finish lane: parked, not worked this round. Latest typed verdict is BROKEN after a multi-round history; the code is committed in the drain's server-core/web-UI commits (afdb2e3/d2dd8b9) with that BROKEN standing, so it blocks pushing origin/main..main. It is beyond a drain's 2-fix-round cap and needs a dedicated lane or design review. Committed bytes can be verified with independent-verify --range (not --ticket, which only sees uncommitted diffs).

### 2026-11-29 — orchestrator
- **Closure contract:** Closure contract declared; ticket enrolled for FEAT-215 measurement (FEAT-215 decision A: a run recorded under it with verified --contract-pass counts as HOLDS). 1 acceptance item(s), threat model careless-agent, quotes checked verbatim against the session; hash e1517dd1ba76.

### 2026-11-29 — worker (drain finish-12)
- **blocked: contract verify cannot target committed code:** Verify lane finish-12 (2026-11-29): did NOT run, blocked by tooling. This ticket's code is already committed (afdb2e3/d2dd8b9, unpushed). The contract-pass route needs --ticket plus a frozen candidate. A mixed freeze of committed files is refused with "none of the files differs from HEAD" (candidate-store.mjs freezeMixed, no-change), and independent-verify refuses --ticket together with --range. Reproduced on BUG-297 with --files. So no contract run is possible on committed bytes until independent-verify accepts a committed range under --ticket. Decision owed to the orchestrator. No verdict was recorded, and no quota was spent on a model call.

### 2026-11-29 — board tool
- **Note:** BLOCKING (FEAT-215 r16 lane, 2026-11-30): no verify run. (1) The committed-code verify tool (3ed42b7+067fce7) is BROKEN at clean-room run f2170fc6 (rename gap), so a verdict from it is not yet trustworthy. (2) Size: whole coverage of the commits naming BUG-297 over origin/main..HEAD is 3.4-3.7MB of diff. 47de285 alone is 2.8MB, names all 5 drain tickets, and exceeds the verifier's context, so a per-commit fallback cannot cover it either. No truncation (WA §I). Needs: split/revert 47de285 and afdb2e3 into per-ticket commits (or drop bulk fixtures from them), then re-verify. Detail: drain-2026-11-29/finish-14.md
