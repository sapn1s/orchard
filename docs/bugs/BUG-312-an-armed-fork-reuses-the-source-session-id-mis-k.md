```orchard-ticket
{
  "id": "BUG-312",
  "type": "bug",
  "title": "An armed fork reuses the source session id, mis-keying per-view state",
  "summary": "When a fork is armed, the composer and the message queue key to the SOURCE session, not the fork, because the armed fork reuses the source session id as its own. BUG-310 patched the draft three times; the queue has the same latent mis-key. The durable fix makes an armed fork a real pending-new view.",
  "impact_if_we_wait": "Every per-view subsystem reading state.current.sessionId keeps needing its own fork special case, so the bug class recurs instead of closing and the BUG-310 finding-(b) residual stays.",
  "current_need": "An engineer to make an armed fork a pending-new view (source id moved to an explicit field) and re-verify the blast radius.",
  "severity": "medium",
  "area": "composer & queue (fork view), public/app.js",
  "reported": "2026-11-24",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-28",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "BUG-310 r9/r10/r11 suites still pass with the f\\u0000 fork draft special case REMOVED",
    "A message queued in a fork init window delivers to the FORK, never the source (must-FAIL then PASS)",
    "The BUG-310 finding-(b) residual is gone: a fork init-window follow-up rekeys to the fork, not the source",
    "Transcript staging, isDriving, setBusy and override persistence unchanged for real fork creation",
    "npm run gate exit 0"
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "7887673d-8d7c-4712-95df-298811a9b0e3",
      "verdict": "holds",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T22:24:56.748Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "57234e4f1a69f4fb0d58db686d1def44117cca06285ef4ccff8965971c498935",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    }
  ],
  "verification_class": "fix",
  "body_slots": {
    "Diagnosis": true,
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

# BUG-312 — An armed fork reuses the source session id, mis-keying per-view state

## Diagnosis

An armed fork is not its own view. `armFork` (and the frozen-bar / needs-fork path)
leaves the user looking at a branch-to-be, but instead of giving it a fresh identity
it **overloads `state.current.sessionId` with the SOURCE session's id** and records the
real intent in a side channel (`state.forkFrom`, and now `state.forkProject`). So for
every subsystem that reads `state.current.sessionId`, an armed fork is indistinguishable
from a plain resume of the source session. The transcript, the store dir and the queue
genuinely need the source id to stage the copy — but the PENDING-NEW nature of the view
(it has no session of its own yet) is lost.

The cost is a recurring class of bug where a per-view fact gets written under the
source session's key instead of the fork's own pending slot. BUG-310 is the composer
draft: rounds 9/10/12 each patched one more site (`renderUnresolvedRoute`, `armFork`,
then the derive-vs-cache rewrite) because the view's identity lies. The draft is now
keyed off `forkFrom`/`forkProject` as a special case layered on top of the overload —
a guard around a design smell, not a fix of it.

## Evidence

- BUG-310 r12 had to add a dedicated `f\0<forkProject>\0<forkFrom>` draft key and make
  `setCurrentView` clear the fork arming between flush and restore, purely because
  `state.current.sessionId` names the source. See BUG-310's Activity log (r9–r12).
- The PARALLEL queue subsystem has the same latent mis-key: `adoptQueueRows` sets
  `queueKey = draftKey(state.current)`, and `retargetQueue` at session-init only moves
  the queue when `queueKey.startsWith('p\0')`. An armed fork's `state.current` yields an
  `s\0<source>` queue key (not `p\0…`), so a message queued in a fork's init window is
  retargeted/keyed against the SOURCE session, not the new fork — the same defect shape
  as the draft bug, in a subsystem BUG-310 did not touch.

## The invariant we want

An armed fork is a PENDING-NEW view: `state.current.sessionId == null` until its own
`session-init` names the fork's id, exactly like `startNew`. The source id it needs to
stage the copy lives in an explicit field (e.g. `state.forkFrom` + `state.forkEncodedDir`,
already present), never in `state.current.sessionId`. Then every per-view fact — draft,
queue, busy, transcript ownership — keys to the pending-new view by the SAME rule a new
session uses, with no fork special case.

## Design sketch

- `armFork` / the frozen-bar fork set `state.current = { projectId: target, sessionId: null,
  encodedDir: <target's own, for the pending view>, … }` and keep the SOURCE coordinates in
  `state.forkFrom` / `state.forkEncodedDir` (as today).
- The composer key becomes plain `p\0<project>` again for a fork (no `f\0` special case);
  `draftKeyFor` collapses back to `draftKey`.
- session-init's rekey moves the `p\0…` draft to the fork's real `s\0…` id — identical to
  a new session, so the fork's post-send init-window residual (BUG-310 finding (b)) is
  removed, because the follow-up is a `p\0` draft that rekeys, not an `s\0<source>` draft
  that is stranded.
- The queue retarget `p\0`-prefix guard then fires for a fork too, fixing the latent
  queue mis-key with no new branch.

## Blast radius (must be re-verified, not assumed)

`state.current.sessionId` is read by, at least: `resetTranscript` (queue↔session binding
and transcript ownership), `isDriving` / the live socket's `sdkSessionId` comparison
(BUG-301), `setBusy` and the turn clock, the queue (`adoptQueueRows` / `retargetQueue` /
`queueOwnerKey`), `stampUserSubmit`, override persistence (`adoptPendingOverrides`), and
the URL/route. Each must be checked: which ones legitimately need the SOURCE id while a
fork is armed (transcript staging, dir) vs. which must see a pending-new view (draft,
queue, busy, recency). The likely shape is that the few that need the source read it from
`state.forkFrom`/`state.forkEncodedDir`, and the rest get the honest `null`.

## Proof bar

- Re-run BUG-310's three suites (`/tmp/bug310/r9/suite.mjs`, `r10/deadlink.mjs`,
  `r11/fork.mjs`) — all must still pass with the `f\0` special case REMOVED.
- A new must-FAIL/PASS for the queue mis-key: a message queued in a fork's init window is
  delivered to the FORK, never filed against the source session.
- A must-FAIL/PASS that removes the BUG-310 finding-(b) residual: a follow-up typed in a
  fork's init window, then a switch away, is the FORK's draft (rekeyed), not the source's.
- Transcript staging, `isDriving`, `setBusy` and override persistence unchanged for the
  real fork-creation path (the first message still branches from the source id).
- `npm run gate` exit 0.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-24 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-28 — worker (plan + independent review — STOP: design fork for the user)

- **Plan written** (`~/.local/state/claude-station/scratch/bug312/plan.txt`): per the ticket invariant, make an armed/sent fork a pending-new view — `armFork` / frozen-bar `#forkBtn` set `state.current.sessionId = null` (and `encodedDir = null`, `stationSessionId = null`), keep the SOURCE coords in `state.forkFrom` + `state.forkEncodedDir`; `draftKeyFor` collapses to `draftKey`; session-init's `rekeyPendingDraft` + `retargetQueue` then move the fork's pending draft/queue to its real `s\0…` id "for free" (identityChanged fires because sessionId was null pre-init). Enumerated readers of `state.current.sessionId`: `resetTranscript`, `isDriving`/live-socket `sdkSessionId` (BUG-301 guard ~16975), `setBusy`/turn clock, queue (`adoptQueueRows`/`retargetQueue`/`outboxTarget`/`refreshStarts`), `stampUserSubmit`, `adoptPendingOverrides`, URL/route. Fork paths: `armFork` (~4067), `draftKeyFor` (~5476), `setCurrentView` clear (~5717), `submit()` fork branch (~17034), `startTurn` fork gating (~17186), `#forkBtn` (~17470).

- **Independent plan review — run via Claude general-purpose agent, NOT OpenAI (substitution disclosed).** The charter asked for the OTHER provider via `dispatch-client.mjs --provider openai`; that dispatch returned `[quota-window]` (usage limit, retry ~9:16 PM), EXIT 1. Per the standing memory rule "OpenAI unavailable → review/verify with Claude Opus and finish; don't park lanes waiting for reset," I dispatched a fresh-context Claude skeptic (agentId `a46ef4fe2eb9b7c1d`) instead. This is a SAME-provider review — weaker than cross-provider; a cross-provider pass is still owed after the OpenAI reset.

- **Review verdict:** plan is directionally sound and fixes several latent bugs (confirmed SAFE: transcript staging, live-socket/BUG-301 guard, drop-recovery, ordering, `forkProject` removal misses no non-draft reader; `keepUnsentStart`/`stampUserSubmit` silently improve). But it raised **one genuine regression that is a design fork for the user (Finding #1)** plus two under-specified fields (Finding #2).

- **Finding #1 (design fork — STOP condition hit).** The ticket's literal mechanism — collapse the armed-fork key `f\0<forkProject>\0<source>` into the target project's shared `p\0<target>` pending-new slot — makes a fork ADOPT AND OVERWRITE project X's in-progress new-session state when you fork INTO X:
  - arming pre-fills the fork composer with X's existing `+new` draft; sending the fork wipes it (`sentKey = p\0<X>`); 
  - **worse, and server-durable:** a fork view is `{projectId: X, sessionId: null}`, so `refreshStarts` (line ~16471, keyed on `projectId` + `!sessionId`, NOT on the draft key) FETCHES and renders X's server-filed start-outbox rows in the fork dock, and `retargetQueue` at the fork's session-init MISROUTES X's queued new-session starts into the fork's branched session. This misdelivery is inherent to "a fork IS-A pending-new view OF project X," i.e. to the ticket's chosen invariant, not merely to the draft-key detail — a distinct draft key alone does NOT fix the `refreshStarts`/`retargetQueue` adoption.
  - **The decision only the user can make:** may forking into a project ADOPT/OVERWRITE that project's in-progress new-session draft + queued starts (simpler, ticket-as-written), OR must a fork carry a DISTINCT pending identity that does not share project X's `+new` slot/starts?

- **Recommendation (worker):** take the DISTINCT-identity variant. Keep the ticket's core win (`state.current.sessionId = null` → honest pending-new view for transcript/busy/socket/recency/rekey) but give the fork its own pending key via a `state.current.forkPending = <source id>` field that `draftKey` understands (`sessionId ? s\0… : forkPending ? f\0<project>\0<forkPending> : p\0<project>`), so the draft/queue live in a slot disjoint from `p\0<target>`; make `rekeyPendingDraft`/`retargetQueue` accept the `f\0` pending prefix (they already half-do); and SUPPRESS start-row adoption for a fork view (gate `refreshStarts`/`retargetQueue`-of-starts on "not a fork"). This delivers the ticket's invariant and the queue fix WITHOUT overwriting or misrouting the target project's unrelated new-session work. Cost: more code than the literal `p\0` collapse (the `f\0` shape survives as a first-class pending variant rather than being deleted), so it deviates from the ticket's "collapse to `p\0`, no fork special case" design sketch — hence a user/engineer call, not a silent worker choice.

- **Finding #2 (fold into whichever variant is chosen).** The plan left `stationSessionId` pointing at the source, so `requestsSessionId()` leaks the source's requests into the fork window until session-init — null it in `armFork`/`#forkBtn` (as `startNew` does). `pendingNew` is unset, so there is no pending-new nav row and the source row can fold out of nav (cosmetic; recommend leaving unless the row-fold is judged user-visible).

- **BUILD NOT STARTED** — stopped here per the charter ("if the reviewer finds a genuine fork in direction that only the user could decide, STOP and report it with a recommendation"). No `public/app.js` edits made this round; no verify run; gate not re-run. Owes, once the direction is chosen: the build, the three must-FAIL/PASS proofs (fork-init-window follow-up rekey, queue mis-key, fork-send-doesn't-touch-source), the BUG-310 r14 regression suite + `verify-feat-073` + `rg -l fork scripts/verify-*`, and a cross-provider verify after the OpenAI reset.

- **Owned/scratch (NOT for commit):** `~/.local/state/claude-station/scratch/bug312/plan.txt`. No repo files changed.

### 2026-11-28 — orchestrator (engineering call)
- **Decision: DISTINCT IDENTITY** (not the user's; no hard stop). A fork must NEVER adopt or overwrite the target project's new-session draft or its queued starts; the `p\0<target>` collapse loses user data, so it is OUT. Build: `state.current.forkPending` (source id in an explicit field, `sessionId` null until the fork's own id arrives); a first-class `f\0` pending draft key rekeyed to `s\0<forkId>` at session-init; start-adoption + queue retargeting suppressed for forks; Finding #2 handled as the plan review left it.

### 2026-11-28 — worker (BUILD + self-verify: distinct-identity fork, must-FAIL→PASS)

- **Built the distinct-identity redesign** in `public/app.js` (11 hunks). An armed/sent fork is now an honest PENDING-NEW view: `state.current.sessionId = null`, `encodedDir = null`, `state.current.forkPending = <source id>`, `stationSessionId = null` (Finding #2); the SOURCE coords to stage the copy move to `state.forkFrom` + `state.forkEncodedDir`. `draftKey` gains a middle branch — `sessionId ? s\0… : forkPending ? f\0<project>\0<forkPending> : p\0<project>` — so the fork's draft/queue live in a slot DISJOINT from the target project's `p\0<target>` new-session slot. `draftKeyFor` collapses to a thin `draftKey` alias (the old `forkProject` f-key is gone; `state.forkProject` field removed). `armFork` (~4194) and the frozen-bar `#forkBtn` (~17615) set `forkPending` + call `adoptQueueRows()` to re-bind the queue to the fork's `f\0` key (the fork's first message skips `resetTranscript`, so the re-bind can't wait for send). Start-adoption suppressed for forks: `refreshStarts` + `rebuildQueue`'s start-outbox view gate on `!state.current?.forkPending`; `retargetQueue` accepts the `f\0` prefix. `submit()` fork branch keeps `forkPending` set (double-fork prevented by clearing `forkFrom`); session-init clears `forkPending` after the real id lands. session-init's existing `rekeyPendingDraft(draftOldKey, …)` moves the `f\0` init-window draft to the fork's real `s\0<forkId>` for free (`draftOldKey` captured before the sessionId assignment = the `f\0` key).

- **Verification (REAL headless Playwright over the isolated fake-CLI scratch server, persistent dir `~/.local/state/claude-station/scratch/bug312/`, free port).** Baseline `app.pre312.js` = current tree with the 10 behavioral BUG-312 hunks reversed (`make-baseline.mjs` + `pairs.txt`, string surgery on a copy, no git writes; `node --check` clean). Suite = 43 assertions: the full BUG-310 r14 regression set (MF-C=r14, MF1/MF2, R1–R7) renamed to the b312 projects, plus BUG-312 must-FAILs.
  - **Baseline: 39/43** — the 4 BUG-312 discriminators FAIL exactly: MFA "fork has its OWN distinct session id (not the source id)", MFA "follow-up NOT stranded under the SOURCE session key", MFB "queue NOT bound to the SOURCE key", MFB "queue bound to the fork's own f\0 key".
  - **Fix (current `public/app.js`): 43/43** — all discriminators PASS; the full r14 regression stays green.
  - **MFA (finding a / the 01a222a6 bug):** arm a real cross-project fork (right-click row → Fork to another project → pick b312-projB), SEND, type a follow-up DURING the 8s init window, let the fork's session-init land. On the fix the fork gets its OWN distinct id (`fake187-<pid>`, encodedDir = projB store), the follow-up rekeys to the fork's `s\0<forkId>` in BOTH the Map AND the sessionStorage mirror (`cs.composer-drafts.v1`), and is NOT stranded under the source key. On baseline the "fork" keeps the source id and the follow-up strands under the source's `s\0`.
  - **MFB (finding b / queue mis-key):** after arming, `queueOwnerKey()` is the fork's `f\0<projB>\0<source>` on the fix vs the SOURCE's `s\0<srcDir>\0<srcId>` on baseline — i.e. baseline files a message queued in the fork window against (and would resume) the SOURCE session.
  - **MFD (distinct-identity property, orchestrator's call):** forking INTO projB leaves projB's own `p\0` new-session draft UNCHANGED and the fork composer does not show it — PASS (guards the rejected `p\0<target>` collapse).
  - **MF-C (= BUG-310 r14 regression guard):** a fork send still does not delete the source session's own unsent draft — PASS on both (the pre312 baseline keeps the r14 fix; confirms the redesign did not re-introduce source-draft clobbering).
  - **Could NOT test (harness limit, documented):** a LITERAL reload-in-the-fork restoring the follow-up. A freshly-minted fake-CLI session (fork OR normal — proven identical by `ctrl.mjs`) is not yet in the project's session index, so a reload drops the `/session/` segment and the route can't resolve the id, landing on the project view with an empty composer. This is upstream of drafts and NOT fork-specific. The durable guarantee a reload WOULD read is the sessionStorage mirror, which MFA asserts directly (the follow-up is persisted under the fork's own `s\0` key). `diag.mjs` shows the full correct pre-reload state (Map + mirror both hold it under `s\0<forkId>`).
  - **Fork anti-regression scripts:** `verify-feat-073-new-session-row.mjs` 12/12; `verify-bug-forkbar-direction.mjs` 16/16 (its Part B drives the REAL `#forkBtn` arming path I edited — `pendingFork`/`forkFrom`/container source dir intact, both fork directions).
- **Gate:** `npm run gate` run UNPIPED — **exit 1, on ONE OTHER lane's file, not mine.** leak-gate: 6 hits in `docs/analysis/right-rail-calm-survey.md` (home-path/username, lines 11/149/153 — untracked, another lane). **Typecheck PASSES.** `public/app.js` passes `node --check` and is in no leak hit; my change is gate-clean in isolation.
- **Risk bucket:** session-lifecycle + data-loss + regression-prone (fork identity, composer-view key binding, queue routing). Independent clean-room re-verify warranted before VERIFIED — a second fresh-context agent / `scripts/independent-verify.mjs --ticket BUG-312`. Suggested attacks beyond the suite: a SAME-project fork send with the source holding its own draft (armFork keeps the project; `forkPending` keys to `f\0<thisProject>\0<srcId>`); a fork whose `connect()` is superseded (routes to `keepUnsentStart`, which reads `draftKey(origin)` — confirm it picks up `forkPending` off the spread origin); and a message QUEUED (not just drafted) in the fork window, confirming delivery to the fork session on the real server.
- **Cross-provider plan pass:** still OWED. OpenAI returned `[quota-window]` this round (same as the plan-review round); not re-attempted post-build. A cross-provider verify is owed once OpenAI resets.
- **Owned files:** `public/app.js` (BUG-312 fork hunks; layered on BUG-310's draft hunks). Scratch (persistent, NOT for commit): `~/.local/state/claude-station/scratch/bug312/{boot,suite,make-baseline,diag,ctrl,probe}.mjs`, `pairs.txt`, `app.pre312.js`, `info.json`, `baseline.out`, `fix.out`, `verify.out`, `plan.txt`, `review.out`.
- **regressed-from:** BUG-310 (this redesign removes the r12 `f\0<forkProject>\0<source>` draft key + the `forkProject` field that r12 introduced, replacing them with the `forkPending` pending-identity; BUG-310's r14 source-draft fix is preserved and re-verified by MF-C).

### 2026-11-28 — worker (finding r1 — BUG-198 fork plan-mode probe)
- **finding — permission-mode is an un-enumerated reader of state.current.sessionId; fix in-tree closes it:** CONFIRMED REAL on a real page: the BUG-198 report ("with a fork staged, clicking plan sends the permission mode for the SOURCE session to the server") is a specific instance of THIS ticket's root cause — an un-enumerated reader of state.current.sessionId.

  READER (not in the Blast-radius list above): setPermissionMode (public/app.js, ~L4848) reads `const sid = state.current?.sessionId`; for any non-null sid it routes the change through the BUG-313 user-gated POST /api/sessions/<sid>/settings (sendPermMode ~L4898 -> api.setSessionSettings). togglePlan (~L5413) and toggleSkip (~L5390) both call it. Pre-BUG-312 armFork set state.current.sessionId = <source>, so a plan/skip toggle on a STAGED (not-yet-born) fork POSTed to the SOURCE session and persisted a sealed permission record on it. The ticket's Blast-radius list names resetTranscript, isDriving, setBusy, queue, stampUserSubmit, adoptPendingOverrides, URL/route — NOT setPermissionMode.

  INVARIANT: a staged fork is unborn, so a permission-mode change there must take setPermissionMode's `if (!sid)` branch (arm the fork's own pending overrides, client-side only) and must NEVER mutate the source session's server-side sealed record. The bad window is BUG-313 (POST route keyed on state.current.sessionId) landing BEFORE BUG-312.

  STATUS: the BUG-312 fix now in the working tree (uncommitted) CLOSES it — armFork sets state.current.sessionId = null + state.current.forkPending = <source>, so setPermissionMode's !sid branch fires and no POST is sent.

  REPRODUCTION (real page): ~/.local/state/claude-station/scratch/bug-fork-plan/repro.mjs (scratch, not committed) — real scratch Orchard server + real idle source session + real user-caller brave (systemd user scope). 10/10.
  - FIXED-PATH legs drive the fully REAL click path: contextmenu on the source row -> openRowMenu -> "Fork to another project..." -> same-project button -> armFork(S) -> #planBtn.click(). Result: NO POST, source /settings record stays null; state.current.sessionId=null, forkFrom=S, forkPending=S.
  - MUST-FAIL leg: reconstruct the pre-BUG-312 armed-fork shape (state.current.sessionId=<source>, forkFrom=<source>, no forkPending) in-page via __station, then click the REAL #planBtn -> POST to /api/sessions/<SOURCE>/settings {permissionMode:plan}; GET shows the source record persisted (rev 1, updatedVia user-route, permissionMode:plan). setPermissionMode and sendPermMode are byte-identical HEAD<->working-tree (verified by diff), so the must-FAIL exercises the real production handler against the pre-fix state; the pre-fix armFork shape is verified by reading HEAD:public/app.js (state.current.sessionId = sess.sessionId in the armFork body). Synthetic only in that the pre-fix state is reconstructed in-page, because the git-write guard blocks a HEAD worktree.

  PROOF-BAR ADDITION recommended for this ticket: 'a skip/plan toggle on a STAGED fork makes NO /api/sessions/:id/settings POST and leaves the SOURCE session's sealed permission record unchanged' (must-FAIL on the pre-fix armFork). The current proof bar (draft key, queue mis-key, transcript/isDriving/setBusy) does not cover the permissionMode reader, so a future change re-overloading sid would not be caught.

### 2026-11-28 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 7887673d-8d7c-4712-95df-298811a9b0e3 — VERDICT: HOLDS — mixed-state candidate 57234e4f1a69. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker
- **HOLDS stands on current bytes:** Drain 2026-11-29 finish lane: the latest HOLDS candidate 57234e4f (run 7887673d, same-provider) matches HEAD byte-for-byte for every frozen file (public/app.js, public/index.html), so the HOLDS covers the committed bytes. Cross-provider verify owed.
