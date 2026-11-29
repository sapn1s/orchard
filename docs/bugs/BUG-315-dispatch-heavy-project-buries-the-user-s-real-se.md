```orchard-ticket
{
  "id": "BUG-315",
  "type": "bug",
  "title": "Dispatch-heavy project buries the user's real sessions in the sidebar",
  "summary": "trading_volume holds 8912 sessions; 8906 are folded dispatch/subagent lanes, only 6 real. The server fold is CORRECT (API: 6 shown), but the client shows ZERO by default (the 6 are out of the recency window that gates the windowed pool), and N more lacks a fold tier so recent lanes sort ahead of the 6 and bury them.",
  "impact_if_we_wait": "A user cannot find their own conversations in a project an orchestrator dispatches into. Sessions are intact on disk and in the API; the sidebar denies them, the class BUG-193/BUG-286 set out to prevent.",
  "current_need": "Server+client redesign: server emits `nonFoldedIds` (non-folded sessions' identity, one classifier fed complete inputs); client loads full list iff a declared id is absent — set membership, no count/ratio. Empty when nothing folds; safe on old server (needs :4317 restart).",
  "severity": "high",
  "area": "ui/session-list",
  "reported": "2026-11-26",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-26",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A dispatch-heavy project whose only non-folded sessions are out-of-window shows those real sessions (seat-capped) in the DEFAULT sidebar view",
    "When N more is expanded, non-folded sessions are revealed before folded lanes",
    "Projects with in-window non-folded rows render byte-identical to pre-BUG-315; one whose reals are out-of-window now shows them (reachability fix), not HEAD's empty list (r6 NO-CHANGE)",
    "Folded lanes remain reachable (BUG-193) via N more / search / URL; the fold decision stays server-owned (ARCH-010)",
    "Live-verified against the real server over the real trading_volume store"
  ],
  "code_refs": [
    {
      "path": "public/app.js",
      "note": "visibleSessions pool membership (~2671) and seat ranking (~2697)"
    },
    {
      "path": "src/lib/session-provenance.mjs",
      "note": "foldsFromDefaultList - correct, not the bug"
    }
  ],
  "related": [
    {
      "id": "BUG-286",
      "relation": "see_also"
    },
    {
      "id": "BUG-193",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "openai",
      "model": "codex",
      "run_id": "01a215ae-39cb-7653-b3d0-bc2ad4cd5a7f",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T02:29:33.854Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "b66d9931de9aeaa3035e0ab49e71eabb8c2a36aab9cd30a9f391e28ee897c2d8",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "openai",
      "model": "codex",
      "run_id": "01a215b6-aa4b-7220-bc5c-abf9e78ad28b",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T02:38:20.971Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "fa7d7091e1328966650c42a17779fa2f542b57bac0c25bb0be54fefa80d64ead",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "openai",
      "model": "codex",
      "run_id": "01a215d4-656e-7a70-9c0f-da4c4b52eb85",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T03:11:39.887Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "dde348cad10309045142fe0d6d6e423183b043a09dbd0b7e86529785bc2681f8",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "openai",
      "model": "codex",
      "run_id": "01a215dc-01fc-7813-bec7-96a279b0630f",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T03:21:58.906Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs"
    },
    {
      "provider": "openai",
      "model": "codex",
      "run_id": "01a215fc-19f2-7d10-88d9-5d77953b42ce",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T03:55:07.022Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "1765595ed0f4038274b7e01abfc8d90e913d3714db83f90c7abd23dcb2776be4",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": "opus-4-8",
      "run_id": "8b214e1d-b123-4694-a3e1-8fa7e0471c6e",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T04:17:46.146Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "5f5e39240f61f1164adc58a38484e7fb5ae2dfc8965dfccb539dd517ebcc4a20",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": "opus-4-8",
      "run_id": "90600e60-88be-4eff-b87a-8699d51dfd9c",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T04:58:19.082Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "39e3e84c2fd8bb86633a25ea07c3cda795fa3e1e898f4df135a5c7a48e65f2b1",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": "opus-4-8",
      "run_id": "43c85b52-10a4-4d8c-ab62-901b146c0aac",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T10:19:23.817Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "9b42ece61606b3d66b26a5a375f20c05c1780c27ca2f920a577251c8dad918e2",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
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

# BUG-315 — Dispatch-heavy project buries the user's real sessions in the sidebar

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-26 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-26 — fix lane (diagnosed, fixed, verified)
- **Root cause (confirmed, live :4317 + live store):** the server fold is CORRECT
  (live API: 6 shown / 8906 folded of 8912). Three CLIENT defects in
  `public/app.js` `visibleSessions` + the render escalation buried the user's 6
  real sessions:
  1. the windowed seat pool gated membership on `(withinRecentWindow ||
     isAttentionSession)`, so a project whose only non-folded rows are OLD (all 6
     here are 6–11 days, seen, not attention) surfaced ZERO by default;
  2. the seat ranking had no fold tier, so recent folded lanes won the reveal
     seats (live repro: first "N more" = 25 lanes + 1 real row dead last);
  3. the display order of the reveal re-sorted the kept rows by recency, so even
     once foldRank SELECTED the real rows they still rendered BENEATH more-recent
     lanes — and FEAT-199 pagination only loads page 1 (60 rows), on which just 1
     of the 6 real sessions happened to land, so BUG-286's escalation (fires only
     when page-1 is 100% folded) never triggered and the other 5 stayed unloaded.
- **Fix (client-only, `public/app.js`):**
  - pool: lift the recency-window gate for non-folded rows WHEN it would
    otherwise empty the windowed pool (`inWindowPool.length === 0` → backfill with
    all non-folded). A project with ≥1 in-window non-folded row is byte-identical.
  - seat ranking: a leading `foldRank` tier (non-folded before folded) so the
    user's rows win the scarce reveal seats over more-recent lanes.
  - display order: `shown` sorts non-folded ahead of folded (stable → recency
    preserved within each group); no-op for the folded-free windowed default pool.
  - escalation: generalised BUG-286's full-list trigger from "page-1 100% folded
    (`listedCount==0`)" to "page-1 folded-DOMINATED (`listedCount*10 < list.length`
    with `serverHasMore`)", so a flood project with a stray real row on page 1
    still fetches the full list once and seats every non-folded session. Gated to
    folded-dominated projects, so normal projects never pay FEAT-199 cold-start.
- **Server untouched; NO service restart needed** — `app.js` is served from disk,
  so a browser reload picks up the fix (verified by cache-busted reload live).
- **Verification (all commands from repo root):**
  - Live, real :4317 over the real trading_volume store (Playwright, real
    `visibleSessions`/`renderTree`): escalation fired (`needsFullList=true`, full
    8912-row list in hand); DEFAULT view = 4 rows, ALL `startedBy:user` /
    `foldByDefault:false`, 0 lanes; first "N more" reveal = all 6 real sessions at
    indices 0–5, first lane at index 6.
  - `node scripts/verify-bug-315-dispatch-flood.mjs` → 6/6 (real app.js in
    happy-dom vs a real server; busy fixture = 40 recent folded lanes + 6 old
    non-folded user sessions, all seen; asserts default seats ≥4 real / 0 lanes,
    reveal all-6-real AND reals-displayed-above-lanes; pre-fix sibling with all
    edits reverted = 0 real by default and 0 real in the reveal — must-FAIL proof).
  - Anti-regression: `verify-feat-070-seat-ranking.mjs` 5/5;
    `verify-feat-199-pagination.mjs` PASS; `verify-bug-286-all-folded-first-page.mjs`
    7/10 — vs pristine HEAD app.js 6/10 (same run): my change REPAIRS check B and
    introduces no new failure; the 3 remaining fails (precondition `pageListed=1`,
    F, G) are PRE-EXISTING/environmental (the test's store drifted to 1 non-folded
    on page 1), present identically on HEAD.
- **Files changed:** `public/app.js` (visibleSessions pool, foldRank seat tier,
  shown display sort; render-branch full-list escalation),
  `scripts/verify-bug-315-dispatch-flood.mjs` (new test + display-order assertion),
  `scripts/verify-feat-070-seat-ranking.mjs` (pre-fix sibling strings updated for
  the new foldRank line). Left UNSTAGED (agents never commit).
- **Gate:** `npm run gate` → FAIL, but ONLY on a pre-existing leak in
  `docs/analysis/right-rail-calm-survey.md` (an untracked file from another lane,
  NOT touched here); typecheck PASSED and my two changed files are leak-clean.
  When committing BUG-315, stage ONLY `public/app.js` +
  `scripts/verify-bug-315-dispatch-flood.mjs` (+ the feat-070 test), not the
  unrelated analysis doc.
- **Independent verify warranted:** session-list UI is regression-prone
  (BUG-085/FEAT-070/BUG-193/BUG-286/FEAT-199 history) — recommend
  `node scripts/independent-verify.mjs --ticket BUG-315`.

### 2026-11-26 — fix lane round 2 (criterion-3 regression repaired)
- **IV verdict harvested:** run 01a215ae-39cb-7653-b3d0-bc2ad4cd5a7f (openai,
  cross-provider) returned BROKEN on criterion 3 ("normal projects render
  byte-identical"). Finding (REACHABLE): a NORMAL project whose only recent
  non-folded session is currently OPEN — that row bypasses the seat pool into
  `alwaysIds` (`isAlwaysVisible` keys on `state.current.sessionId`), so it is
  EXCLUDED from `inWindowPool`; the 5 old seen rows are out of window, so
  `inWindowPool` is empty and the r1 backfill (`inWindowPool.length === 0`) fired,
  surfacing 4 old rows. Pre-fix showed only the open row; r1 showed 5.
- **Root cause of the r1 defect:** the backfill trigger tested an EMPTY in-window
  pool, but "pool empty" is not "the user sees no real session" — an open/live
  row (in `alwaysIds`) or a pinned row (rendered above `rest`, never in the pool)
  is already on screen.
- **Fix (structural, `public/app.js` visibleSessions):** replaced the trigger with
  a structural "would the user see ZERO real sessions without the backfill?":
  `const pinnedReal = pinned.some((x) => !foldsFromList(x));`
  `const wouldShowNoReal = alwaysIds.size === 0 && !pinnedReal && inWindowPool.length === 0;`
  (`alwaysIds` holds only non-folded rows by construction). This covers open,
  live, and pinned real rows uniformly — ONE condition, not a per-case guard — so
  it is not the whack-a-mole the §N two-break rule warns against (the pinned case
  is the SAME structural path the open case exposed, now closed by the same check).
- **Verification:** `node scripts/verify-bug-315-dispatch-flood.mjs` → 9/9. Added
  the IV's open-recent case: r2 default view = `["Live working session"]`
  (1 row) == the true pre-BUG-315 baseline (byte-identical, criterion 3 HOLDS);
  a new r1-buggy sibling (structural guard removed, foldRank/display-sort kept)
  reproduces the exact IV finding — `["Live working session","Old ticket 0..3"]`
  (5 rows) — as the must-FAIL-before-fix proof; and an assertion that the flood
  fix is unchanged by the guard (floodDefault=4, floodReveal=6). Anti-regression
  re-run: feat-070 5/5, feat-199-pagination PASS, bug-286 7/10 (unchanged: same 3
  pre-existing/environmental fails; HEAD is 6/10). `npm run gate` FAIL only on the
  same pre-existing unrelated leak in docs/analysis/right-rail-calm-survey.md;
  typecheck PASS. No service restart (app.js served from disk). Files changed this
  round: `public/app.js`, `scripts/verify-bug-315-dispatch-flood.mjs`. Unstaged.

### 2026-11-26 — dispatch openai
- **Verification recorded:** dispatch openai/codex run 01a215ae-39cb-7653-b3d0-bc2ad4cd5a7f — VERDICT: BROKEN — mixed-state candidate b66d9931de9a. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-26 — dispatch openai
- **Verification recorded:** dispatch openai/codex run 01a215b6-aa4b-7220-bc5c-abf9e78ad28b — VERDICT: BROKEN — mixed-state candidate fa7d7091e132. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-26 — fix lane round 3 (pagination reachability, structural, ARCH-010)
- **IV verdict (r2) harvested:** run 01a215b6-aa4b-7220-bc5c-abf9e78ad28b
  confirmed criterion 3 repaired but found a NEW reachable break: page 1 with 54
  folded + 6 real (exactly 10% real) plus a 7th older real session on page 2 —
  the r2 client ratio heuristic `listedCount*10 < list.length` does NOT fire at
  exactly 10%, so the reveal seated 20 folded lanes and the 7th real session
  never loaded. Any ratio threshold has a next boundary; this was an enumerated
  guard, so it is replaced with a structural one.
- **Fix (structural, server declares the fold — ARCH-010):**
  - `src/lib/session-history.ts`: head-fact scan now also captures `entrypoint`
    OPPORTUNISTICALLY from the bytes `canonicalSessionIndex` ALREADY reads (the
    entrypoint sits on the first transcript entry alongside sessionId/cwd), so no
    extra read/parse. `readSessionHeadFacts*`, `headFactsCache`,
    `CanonicalSessionEntry` extended with `entrypoint`.
  - `src/server/index.ts`: `sessionPageForProject` now returns `listedTotal` —
    the EXACT count of non-folded sessions across the WHOLE pool (not the page),
    computed by folding every candidate with `foldsFromDefaultList` over the head
    entrypoint + provenance. Emitted on `page.listedTotal`. Per-row
    `foldByDefault` emission is UNCHANGED (operates on fully-parsed SessionMeta).
  - `public/app.js`: the ratio heuristic is replaced by an exact-count trigger —
    escalate to a full-list fetch when `listedCount(s) < s.listedTotal &&
    s.listedTotal < serverTotal` (last clause = "project actually has folds",
    protects normal projects: FEAT-199 cold-start cost preserved byte-for-byte
    when nothing is folded). No ratio. The user's real sessions are reachable
    regardless of how pagination splits them.
  - Known safe imprecision (documented in code): a record-less lane folding ONLY
    by its `Dispatch:` first message with no programmatic entrypoint is counted
    as listed in `listedTotal` (firstUserMessage is unavailable for non-window
    candidates) → a safe OVER-count: at worst one extra full fetch, never hides a
    real session.
- **Verification:** `node scripts/verify-bug-315-dispatch-flood.mjs` → 14/14 (the
  9 rounds-1/2 checks + 5 new r3 checks): the IV boundary (54 folded + 6 real =
  exactly 10%, 7th on page 2) now FETCHES the full list; a must-FAIL sibling that
  restores the pre-r3 ratio does NOT escalate (7th stranded); a ratio-independent
  case (1 real/page × 3) fetches full; a normal big project (0 folded, >1 page)
  does NOT escalate (FEAT-199 cost preserved); and a REAL spawned server over a
  real `.jsonl` fixture store (500 sdk-cli lanes + 5 cli reals) declares
  `page.listedTotal === 5` of `total === 505`, `hasMore === true` — proving the
  server computes the exact non-folded total cheaply from the head read.
- **Anti-regression:** feat-070-sidebar 14/14, feat-199-pagination PASS (hot-path
  cost intact: first-page 65KB, cold-ish 1880ms, zero session loss), bug-286 7/10
  — the SAME 3 environmental fails as r2 and HEAD-equivalent+1 (the 3 are the
  precondition "page 1 ZERO non-folded" and F/G `=== 5`, which are exact-count
  assertions against the user's LIVE `trading_volume` store; it now holds 6
  interactive sessions, not 5 — reality drift, not this change. B/C/H pass:
  escalation still fires and all 6 real sessions remain reachable including
  KNOWN_INTERACTIVE titles). `npm run gate` FAIL only on the same pre-existing
  unrelated leak in `docs/analysis/right-rail-calm-survey.md` (6 hits, 1 file,
  another lane's); my files are leak-clean; typecheck PASS.
- **Restart note:** the `app.js` change takes effect on browser reload; the
  SERVER change (`listedTotal`) needs a service RESTART of the live :4317 server
  to go live. NOT restarted (standing rule). State this to the user.
- **High-stakes flag:** touches the FEAT-199 hot path (`readSessionHeadFacts` /
  `canonicalSessionIndex`) and session-lifecycle fold classification, and is
  regression-prone (this is round 3). An independent clean-room verify pass is
  warranted (`scripts/independent-verify.mjs --ticket BUG-315`).
- Files changed this round (unstaged): `src/lib/session-history.ts`,
  `src/server/index.ts`, `public/app.js`,
  `scripts/verify-bug-315-dispatch-flood.mjs`, this ticket.

### 2026-11-26 — dispatch openai
- **Verification recorded:** dispatch openai/codex run 01a215d4-656e-7a70-9c0f-da4c4b52eb85 — VERDICT: BROKEN — mixed-state candidate dde348cad103. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-26 — fix lane round 4 (fail-safe on an un-restarted server)
- **IV verdict (r3) harvested:** run 01a215d4-656e-7a70-9c0f-da4c4b52eb85
  (detail `/tmp/bug315-verify-r3b.log`) rated the r3 server+client design sound
  but found one REACHABLE break: the r3 client requires `typeof s.listedTotal ===
  'number'` to escalate, so run against a server WITHOUT the field it never
  escalates and real sessions stay unloaded. This is real, not stale-requirement
  text: `app.js` is served from disk, so the instant the new client lands a
  browser reload runs it against the not-yet-restarted :4317 server (no
  `listedTotal`) — the user's exact case would REGRESS during the restart window.
- **Fix (`public/app.js`, escalation trigger):** the escalate decision now
  degrades SAFE. With `listedTotal` present it uses the exact r3 condition
  (`listedCount < listedTotal && listedTotal < serverTotal`); with `listedTotal`
  ABSENT (old server → null) it falls back to "any folded row on the page in hand
  ⇒ full fetch", which guarantees every real session is reachable without the
  field. The fallback stays NARROW: an all-real page (0 folded) never escalates,
  so a normal project pays no FEAT-199 cold-start cost even on the old server; a
  folded project pays one full fetch during the restart window only. Once the
  server is restarted the precise trigger governs again.
- **Requirement text corrected:** the ticket `current_need` no longer says
  "client-only / reload suffices" — it now states server+client, a :4317 RESTART
  needed for `listedTotal`, and the client degrading safely on an old server.
- **Verification:** `node scripts/verify-bug-315-dispatch-flood.mjs` → 17/17 (14
  r1-r3 checks + 3 new r4 checks): (a) MISSING `listedTotal` + folded page → the
  r4 client FETCHES the full list; (b) MUST-FAIL — an r3-strict sibling (the
  r4 fail-safe removed, exact-field gate kept) does NOT escalate on the same
  missing-field input, stranding the reals (the exact IV break, reproduced as the
  pre-fix proof); (c) MISSING `listedTotal` + 0 folded rows → does NOT escalate
  (fail-safe stays narrow, cost preserved). Anti-regression (app.js render path):
  feat-070-sidebar 14/14, feat-199-pagination PASS (hot-path cost intact),
  bug-286 7/10 (same 3 environmental/exact-count fails against the live
  trading_volume store as r2/r3 — reality drift, not this change). Typecheck PASS
  (app.js is not typechecked; the TS head-fact/server changes are unchanged from
  r3). `npm run gate` FAIL only on the same pre-existing unrelated leak in
  `docs/analysis/right-rail-calm-survey.md` (another lane's file); my files clean.
- **Restart note (unchanged from r3):** the SERVER `listedTotal` needs a :4317
  restart to go live; the client change takes effect on browser reload and is now
  safe BEFORE that restart. NOT restarted (standing rule).
- **High-stakes flag (unchanged):** FEAT-199 hot path + fold classification,
  round 4 — independent clean-room verify warranted
  (`scripts/independent-verify.mjs --ticket BUG-315`).
- Files changed this round (unstaged): `public/app.js`,
  `scripts/verify-bug-315-dispatch-flood.mjs`, this ticket (`current_need` +
  this entry).

### 2026-11-26 — independent design review (round 5, WA §N two-break trigger)
- **Role:** independent reviewer (did NOT write r1–r4); decide §N, do not build.
- **Hypothesis CONFIRMED — this is an ARCH-010 violation, not four separate bugs.**
  The "is this session folded" fact is derived in THREE places with DIFFERENT
  inputs, which is why the same property has broken four times down different
  paths:
  1. **Per-row `foldByDefault`** (`src/server/index.ts` ~2804) — full `SessionMeta`
     parse, so `firstUserMessage` is present → `looksAgentDispatched` fires →
     CORRECT fold. This is the ground truth; the client reads it verbatim
     (`foldsFromList`, app.js 2531, "never recomputes").
  2. **`listedTotal` pool counter** (`src/server/index.ts` 987) — folds every
     candidate from HEAD FACTS only, passing `firstUserMessage: null` for
     out-of-window file candidates (line 991). So a legacy `Dispatch:`-only lane
     (no provenance record, no programmatic entrypoint) that (1) folds, (2) counts
     as LISTED. The two classifiers DISAGREE exactly on legacy dispatch lanes.
  3. **Client escalation** (app.js 2190) — a THIRD reconstruction that infers
     "are real sessions unloaded?" from the count, via a boundary-prone chain:
     ratio (r2) → exact `listedTotal` (r3) → missing-field fail-safe (r4).
- **Why r4 is broken (IV run 01a215dc, `/tmp/bug315-verify-r4.log`):** the r3
  author documented the `firstUserMessage:null` gap as a "safe over-count: at
  worst one extra fetch." That reasoning is WRONG. When the pool is ALL legacy
  dispatch lanes, the over-count drives `listedTotal → total`, which collapses the
  escalation's own guard clause `listedTotal < serverTotal` to FALSE → escalation
  NEVER fires → reals stranded (IV: declared listedTotal=76 for 6 real/70 folded;
  page of 1 real + 59 folded did not escalate, 5 reals unloaded). An unbounded
  over-count is not a safe over-count. The prior rounds' fixtures all gave folded
  lanes an `sdk-cli` entrypoint, so they never modelled the REAL legacy shape
  (record-less, entrypoint-less, folds by `Dispatch:` first message) — that
  fixture gap is why the break survived to round 5.
- **DECISION: REDESIGN (§N option 2), minimal-structural variant.** Collapse the
  two server classifiers into ONE fed by COMPLETE inputs, and change the
  server→client contract from a COUNT to the IDENTITY of the non-folded sessions,
  so the client checks set-membership, never infers completeness from a
  count/ratio/threshold/field-presence.
  - *Why not RESCOPE (1):* no user hard stop. The need (find my own sessions in a
    flood project) is legitimate and concrete; the fix is tractable.
  - *Why not KEEP PATCHING (3):* four breaks down four paths off one root is the
    exact whack-a-mole §N forbids; each round patched reconstruction #3's heuristic
    and never the #1/#2 divergence. The next boundary/field would break it again.
  - *Why not the DEEPER redesign (fold as a server-side pagination WHERE-clause →
    a real-only default stream, folded lanes behind a separate query):* that is the
    eventual ARCH-010 end-state and should be filed, but it reshapes default-list
    semantics and the BUG-193 "reach a folded lane" affordance — too large a
    regression surface for this fix. The minimal variant already removes every
    reconstruction that broke.
- **Invariant (one testable sentence):** For every project and pagination state,
  the server returns `nonFoldedIds` = exactly the ids `foldsFromDefaultList`
  classifies non-folded over the WHOLE candidate pool using the SAME three inputs
  the per-row `foldByDefault` uses (record, programmatic entrypoint, first-user-
  message `Dispatch:` fact); and the client loads every id in that set — so a real
  session is reachable IFF it is non-folded, independent of page size, fold ratio,
  cursor split, or whether the server declares the field.
- **Build plan:**
  - `src/lib/session-history.ts` — the head-fact scan (`readSessionHeadFactsChecked`)
    ALSO captures whether the first USER message is a `Dispatch:` declaration
    (equivalently the capped first-user-message text `looksAgentDispatched` needs),
    from bytes it ALREADY reads (first ≤32KB; the Dispatch marker is the first line
    of the first user entry). SHORT-CIRCUIT: only do the extra in-buffer scan when
    the candidate has NO provenance record AND a non-programmatic entrypoint (the
    only case where the Dispatch fact changes the fold) — so recorded/`sdk-cli`
    lanes and normal projects pay nothing. Extend `CanonicalSessionEntry`,
    `headFactsCache`, `readSessionHeadFacts*` with the new fact. This is the
    load-bearing hot-path change — MEASURE it (feat-199-pagination bytes+ms).
    Failure direction is SAFE: a missing fact → under-fold → a lane shows as a real
    id (client loads it, harmless) → never hides a real.
  - `src/server/index.ts` `sessionPageForProject` — compute `nonFoldedIds` from the
    SAME completed classifier (replaces the `listedTotal` reduce at 987; the loop
    already folds every candidate, so this is the same cost, emitting ids not a
    count). Assert the pool classifier AGREES with per-row `foldByDefault` for every
    window row. Emit `page.nonFoldedIds`. Keep `total`/`hasMore`/cursors.
  - `public/app.js` — DELETE the escalation block at 2190–2196 (the
    `listedTotal`/ratio/`serverTotal` comparison AND the r4 missing-field fail-safe)
    and the `s.listedTotal` plumbing (1689, 1878). REPLACE with: collect
    `page.nonFoldedIds`; if any id is not in the loaded model, escalate once
    (full-list fetch as the safe baseline; a by-id batch load is a cheaper
    optional follow-up via the existing deep-link path). KEEP `foldRank`
    (2783) + the display sort — they ORDER the N-more reveal (reals above lanes,
    BUG-193) and consume `foldByDefault`, they do not re-derive the fold. Absent
    `nonFoldedIds` (old server) → degrade to the current "any folded row ⇒ fetch"
    behavior (the r4 fail-safe, kept ONLY as the old-server fallback).
  - `scripts/verify-bug-315-dispatch-flood.mjs` — must-FAIL case per prior break,
    on REALISTIC legacy-shape fixtures (record-less + entrypoint-less Dispatch
    lanes — the shape the prior suite never modelled; fold in the IV's own
    `iv315-legacy.mjs`): (a) r4 legacy over-count — pool of legacy Dispatch lanes +
    6 real → `nonFoldedIds` === the 6 real ids (NOT all), head read classifies the
    lanes folded; pre-fix server strands reals; (b) r2 exact-10% boundary (54 folded
    + 6 real, 7th on page 2) → 7th's id in `nonFoldedIds`, loaded; (c) r3
    missing-field — old server (no `nonFoldedIds`) → degrade safe, reals reachable;
    must-FAIL: a strict client requiring the field strands reals; (d) ANTI-REGRESSION
    MEASURED — normal big project (0 folded, many real, >1 page): no escalation,
    `nonFoldedIds` payload + first-page bytes/ms within FEAT-199 budget. Plus the
    LIVE real `trading_volume` store check over real :4317.
- **Deletable from app.js:** the `listedTotal` field plumbing and the entire
  count/ratio/`serverTotal`/fail-safe escalation decision (2190–2196, 1689, 1878)
  — replaced by a set-membership check with no boundary and no missing-field
  ambiguity.
- **High-stakes — independent clean-room verify MANDATORY** (FEAT-199 hot path +
  fold classification + session lifecycle, round 5). The IV MUST exercise the
  LEGACY Dispatch shape (record-less, entrypoint-less) — that gap is precisely why
  the bug reached round 5; `scripts/independent-verify.mjs --ticket BUG-315` with
  the legacy fixture is the canonical attack.
- **No user hard stop.** Reviewer decided; no build performed; no files edited.

### 2026-11-26 — dispatch openai
- **Verification recorded:** dispatch openai/codex run 01a215dc-01fc-7813-bec7-96a279b0630f — VERDICT: BROKEN. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-26 — dispatch worker (round 5, REDESIGN built)
- **Built the two-break redesign.** Collapsed the three divergent "is folded"
  derivations into ONE classifier fed COMPLETE inputs, and changed the server→client
  contract from a COUNT (`listedTotal`) to the IDENTITY (`nonFoldedIds`) of the
  non-folded sessions. The client now checks SET MEMBERSHIP (is every declared
  non-folded id in hand?) — no count, ratio, threshold, or field-presence inference,
  the shape that broke the property four times.
- **Files:**
  - `src/lib/session-history.ts` — head-scan now captures `firstUserText` (the first
    real user prompt, capped as readSessionMeta's firstUserMessage) from bytes the
    head scan already reads, with a programmatic-entrypoint short-circuit so sdk-cli /
    normal projects pay nothing. Added to headFacts cache + `CanonicalSessionEntry`.
  - `src/server/index.ts` — `sessionPageForProject` emits `nonFoldedIds` computed over
    the WHOLE pool via `foldsFromDefaultList` fed the SAME inputs the per-row
    `foldByDefault` uses (record, entrypoint, firstUser text — from the head index for
    a file candidate, the parsed row otherwise). Emits `[]` when nothing folds (a plain
    project — so a fold-free big project is NOT dragged into a full fetch). A
    window-row agreement assertion logs (never throws) any pool/row divergence.
  - `public/app.js` — DELETED the `listedTotal` plumbing (1689, 1878) and the
    count/ratio/`serverTotal`/fail-safe escalation block; REPLACED with set-membership
    escalation. Absent field (old pre-restart server) → degrade safe (any folded row ⇒
    fetch full). Kept foldRank + display sort.
  - `scripts/verify-bug-315-dispatch-flood.mjs` — rewritten for `nonFoldedIds`; must-FAIL
    per prior break path on realistic legacy-shape fixtures.
- **Verified 22/22** (real app.js in happy-dom over a real spawned server):
  - SEATING half (8): default-view seating + N-more fold-tier ordering; pre-fix sibling
    seats ZERO (must-FAIL); criterion-3 byte-identical for normal/open-recent; r1 guard
    must-FAIL.
  - SERVER half (3): entrypoint-shape `nonFoldedIds` === exactly the 5 real ids (505
    pool); **legacy-shape (record-less, entrypoint-less `Dispatch:`-only lanes)**
    `nonFoldedIds` === exactly the 4 real ids, 0 of 200 lanes leak — the r4 over-count
    path, now fixed by the head firstUserText capture.
  - REAL `trading_volume` store (read-only, in-process via the same classifier): 4839
    sessions → **6 non-folded** (the reported symptom reproduced + folded correctly).
  - FEAT-199 hot path MEASURED: real head-index build (~4839 files, incl. firstUserText)
    = ~2.7 s, within budget; fixture page fetches unaffected.
  - CLIENT escalation (8): boundary (10%), legacy count-divergence, missing-field
    fail-safe — each with a reverted sibling proving the PRIOR design strands a real
    session (must-FAIL #1 ratio, #2/#4 count, #3 strict); normal project + all-in-hand
    do NOT escalate (FEAT-199 preserved).
- **Anti-regression:** feat-070-sidebar 14/14, feat-070-seat-ranking 5/5,
  feat-199-pagination EXIT 0, feat-199-r6-exact-count EXIT 0. bug-286 7/10 — the 3
  fails are PRE-EXISTING environmental (its precondition asserts the real store's page 1
  has ZERO non-folded rows; the live store now has interactive sessions there — reality
  drift). My firstUserText change can only fold MORE, never create non-folded rows, so
  it cannot cause this; HEAD was 6/10 before this change, 7/10 after.
- **Gate:** typecheck PASS; leak-gate clean for all my files (after deriving the real
  host path from `os.homedir()` rather than hard-coding it). The only gate FAIL is the
  PRE-EXISTING leak in `docs/analysis/right-rail-calm-survey.md` (another lane's file —
  untouched).
- **regressed-from:** this round fixes the r4 break (over-count of legacy Dispatch-only
  lanes) that the r2/r3/r4 count/ratio contract kept re-introducing; root-caused by the
  round-5 independent design review.
- **Restart needed:** the server change (`nonFoldedIds`) is live only after a :4317
  restart (NOT done — standing rule). Until then app.js served from disk degrades safe
  against the old server (verified). app.js + the session-history head change also need
  the restart to take effect server-side.
- **High-stakes — independent clean-room verify WARRANTED** (FEAT-199 hot path + fold
  classification + session lifecycle; regression-prone — four prior breaks). The IV must
  exercise the LEGACY `Dispatch:`-only shape (record-less, entrypoint-less):
  `scripts/independent-verify.mjs --ticket BUG-315` with that fixture is the canonical
  attack. My self-verified suite is not the last word.

### 2026-11-26 — dispatch openai
- **Verification recorded:** dispatch openai/codex run 01a215fc-19f2-7d10-88d9-5d77953b42ce — VERDICT: BROKEN — mixed-state candidate 1765595ed0f4. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-26 — fix lane round 6 (delayed-first-prompt exact fallback)
- **Addresses** IV run 01a215fc (VERDICT BROKEN, candidate 1765595ed0f4), finding #1:
  the byte-bounded head scan in `readSessionHeadFactsChecked` straddled a legacy
  `Dispatch:`-only lane whose first user prompt sits in the un-sampled MIDDLE of a large
  transcript (verifier: bytes=900667 → `firstUserText=null` → lane classified NON-folded
  → shown as a real session). Finding #2 (visibleSessions backfills old rows in a
  no-folded project) is the coordinator's NO-CHANGE decision — recorded in criterion 3.
- **Fix** (`src/lib/session-history.ts`, `readSessionHeadFactsChecked`): after the
  bounded head+tail samples, when the fold STILL hinges on the first prompt
  (`firstUserText===null`, `sessionId` known, entrypoint NON-programmatic), stream the
  file from byte 0 (`iterLinesFrom`, cap `DEFAULT_FULL_MAX_BYTES`) and stop at the first
  real user message — the SAME input a full `readSessionMeta` parse would yield. NOT
  fold-on-unknown: hiding a real session is worse than one stray lane, so we only fold
  when we POSITIVELY recover a `Dispatch:` prompt; a real session's genuine delayed
  prompt is recovered too and stays non-folded. Only large files (> head+tail) that
  defeated BOTH samples and are not already fold-decided reach the stream, so the
  FEAT-199 hot path (small files, programmatic lanes) pays nothing.
- **Tests** (`scripts/verify-bug-315-dispatch-flood.mjs`, now 27/27): added the
  delayed-first-prompt block — (a) fixture asserts the prompt is provably past head and
  before tail; (b) MUST-FAIL pre-fix: a bounded head+tail-only scan returns null for the
  delayed Dispatch lane → classified non-folded (the stray-lane bug); (c) POST-fix: the
  streamed fallback recovers the Dispatch prompt → the lane FOLDS; (d) anti-regression:
  a REAL session with a delayed genuine prompt STAYS non-folded; (e) FEAT-199: the
  delayed read stops early (2 ms).
- **FEAT-199 cost on the real store:** head-index build over 4839 files 2773 ms (r5) →
  3526 ms (r6) — the +750 ms is the fallback streaming a handful of large legacy files
  that defeated both samples; well within the 15 s budget. Real-store nonFolded stayed
  6 (the fix only ADDS folding; the real store had no leaking delayed-prompt files, so
  the user-visible count is unchanged — the fix is a correctness guard against the shape
  the verifier constructed).
- **Anti-regression:** bug-286 unchanged at 7/10 (same 3 pre-existing environmental
  fails; my change leaves real-store nonFolded at 6, so it cannot move them).
- **Gate:** typecheck PASS; my two files leak-clean. Only gate FAIL is the PRE-EXISTING
  leak in `docs/analysis/right-rail-calm-survey.md` (another lane's file — untouched).
- **Scope note (per directive):** the head-scan fix makes the POOL classifier
  (`nonFoldedIds`) exact, which kills the flood (stray tail lanes were surfaced via
  escalation). A delayed-prompt lane recent enough to sit IN the window is still shown by
  the per-row `shapeRow` fold (readSessionMeta sample, unchanged) — one stray, not a
  flood; out of scope per "one stray lane" guidance.
- **Restart needed:** server change — live only after a :4317 restart (NOT done).
- **High-stakes — independent clean-room verify still WARRANTED** (FEAT-199 hot path +
  fold classification; regression-prone). Re-run `scripts/independent-verify.mjs
  --ticket BUG-315` against the LEGACY delayed-first-prompt shape.

### 2026-11-26 — fix lane round 6 (addendum: one derivation, not two)
- **Corrects the prior round-6 entry's "Scope note".** That note left the per-row
  `shapeRow` fold (sampled `readSessionMeta.firstUserMessage`) reading a DIFFERENT fact
  than the pool classifier (`nonFoldedIds`, now exact via the head-scan streamed
  fallback). For an IN-WINDOW delayed-prompt lane that is the round-5 divergence again
  (ARCH-010): folded by the pool, shown by the row. The coordinator flagged it; it is
  now fixed, not deferred.
- **Fix** (`src/server/index.ts`): new `metaForCand(c)` — the SINGLE place a pool
  candidate becomes a SessionMeta. It overlays the head index's exact `firstUserText`
  onto the parsed meta's `firstUserMessage` whenever the sampled parse found nothing
  (the delayed case), COPYING first (readSessionMeta is memoised — never mutate the
  cached meta). All three parse sites now route through it: `sessionsForProject` (full
  list / search), `parseCand` (the paged window + the ARCH-010 invariant guard), and
  `sessionByIdForProject` (deep-link resolve). So every consumer of a candidate's fold
  reads the SAME first message — one derivation.
- **Test** (`scripts/verify-bug-315-dispatch-flood.mjs`, now 29/29): new E2E block drives
  the REAL server over a delayed-first-prompt store where all rows are in-window —
  asserts the delayed LANE row has `foldByDefault=true` AND is absent from
  `nonFoldedIds`, and the delayed REAL row has `foldByDefault=false` AND is present.
  Observed: `laneFold=true realFold=false nonFoldedIds=[delayed-real,plain-real-1,plain-real-0]`.
- **FEAT-199:** the overlay adds no read — it reuses the head index's already-cached
  `firstUserText`; `readSessionMeta` is unchanged. Real-store head-index build still
  ~3.5 s (within the 15 s budget); suite's delayed read stops early (2 ms).
- **Gate:** typecheck PASS; my three files leak-clean (the lone gate FAIL is the
  pre-existing `docs/analysis/right-rail-calm-survey.md` leak — another lane's file).
- **Restart still needed** (:4317) for the server change to go live.

### 2026-11-26 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/opus-4-8 run 8b214e1d-b123-4694-a3e1-8fa7e0471c6e — VERDICT: BROKEN — mixed-state candidate 5f5e39240f61. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-26 — fix lane round 7 (structural: one cached fold-fact reader)
- **Replaces r6's `metaForCand` overlay.** r6 made the pool exact but patched fields;
  r6's verify (run 8b214e1d) found two NEW pool/row divergence paths — (1) late-entrypoint
  (first user entry lacks `entrypoint`, a later entry has `sdk-cli`; the head scan
  short-circuited at the first prompt, freezing entrypoint null -> pool non-folded while
  readSessionMeta sampled further and folded) and (2) tail-shadow (the head scan's 256 KB
  TAIL sample filled `firstUserText` with a LATER user message, so the byte-0 fallback
  never ran and the true first `Dispatch:` was shadowed). The agreement invariant kept
  breaking by new paths — the overlay was patching, not the redesign's "one classifier".
- **Fix — ONE exact fold-fact reader, both consumers read it:**
  - `src/lib/session-history.ts` `readSessionHeadFactsChecked` (the single reader behind
    the cached `readSessionHeadFactsCached` the pool index already uses): (a) NO mid-buffer
    short-circuit — the whole fast buffer is scanned so a late entrypoint on the entry
    after the first prompt is caught; (b) `firstUserText` is captured ONLY from byte-0-
    anchored reads, NEVER the tail sample (tail-shadow killed) — the tail is read only to
    recover a still-missing sessionId/cwd; (c) escalation: once the first user prompt is in
    hand after the 32 KB fast read, facts are COMPLETE (entrypoint re-emitted on every entry,
    so 32 KB without one = legacy/absent) — only a delayed first prompt escalates, preserving
    the FEAT-199 hot path.
  - `src/server/index.ts`: deleted `metaForCand`; `parseCand` now STAMPS the head-index
    fold facts (`candFirstUser`/`candEntrypoint`) onto every SessionMeta leaving the pool
    (full list, paged window, by-id). `foldCand` reads the same two helpers. So the per-row
    `foldByDefault`/`startedBy` and the pool `nonFoldedIds` derive from IDENTICAL inputs —
    agreement is now STRUCTURAL. The `[BUG-315] pool/row fold disagree` guard becomes a
    tripwire (kept as a prod log).
- **Tests** (`scripts/verify-bug-315-dispatch-flood.mjs`, now 42/42): E2E (real server)
  late-entrypoint + tail-shadow lane/real pairs (fold <=> absent from nonFoldedIds); UNIT
  must-FAIL showing the pre-fix short-circuit reads entrypoint=null and the pre-fix tail scan
  reads the later message (both misclassify the lane), with post-fix recovery; a PROPERTY
  gate over every mixed fixture page (foldByDefault <=> membership for every row); and a
  REAL-store property — cheap head-index fold === authoritative full-parse fold for 255
  strided sampled sessions, 0 divergent. Real store: total=4839, nonFolded=6 (flood folded).
- **FEAT-199 measured:** real head-index build 3689 ms cold (ceiling 15000; consistent with
  r6 ~3.5 s — 32 KB fast path preserved, only delayed-prompt files escalate).
- **Anti-regressions GREEN:** feat-204-headfacts-cache (29/29), feat-199 r4-canonical,
  r5-sources, r6-exact-count, pagination. `verify-session-provenance-fold` 5/7 — the two
  failures are client-side live/open fold suppression in `public/app.js` (that test injects
  mock rows straight into client state, never consults the server); pre-existing in the
  shared tree, untouched by this server-only change.
- **Gate:** typecheck PASS; my three files leak-clean. Lone gate FAIL remains the
  pre-existing `docs/analysis/right-rail-calm-survey.md` leak (another lane's file).
- **Restart still needed** (:4317) for the server change to go live. No git writes.
- **High-stakes — independent clean-room verify WARRANTED** (fold classification + FEAT-199
  hot path; two prior rounds broke by new paths). Attack late-entrypoint, tail-shadow, and
  the real-store head-vs-full-parse property.

### 2026-11-26 — fix lane round 8 (fetch-cost displacement guard + exact fallback entrypoint)
- r7 verify (run 90600e60, /tmp/bug315-verify-r7.log) found the one-reader redesign HOLDS on
  agreement (0/13004 real transcripts diverge) and reachability, with ONE REACHABLE break and
  one UNREACHABLE finding. Both fixed here.
- **Fix (d) — FEAT-199 fetch cost (REACHABLE).** A project of 150 recent in-window real
  sessions + ONE old folded lane off-page got `nonFoldedIds` of all 150 reals; the client's
  set-membership escalation force-fetched the WHOLE list on first render (any unloaded
  non-folded id → escalate), while the SAME project with no lane (`nonFoldedIds=[]`) fetched
  page 1 only. `public/app.js` renderProjectGroup escalation now requires BOTH halves:
  `missing` (a declared non-folded id is unloaded) AND `displaced` (a folded row actually sits
  on the loaded page — `s.list.some(foldsFromList)`, reading the server's `foldByDefault`,
  ARCH-010). When no folded row is on the loaded page there is no displacement, so the fetch
  matches the no-lane twin exactly; when the user reveals more and a lane lands on a loaded
  page, displacement turns true and it re-fires to surface any stranded real. The old-server
  (no `nonFoldedIds`) fail-safe is unchanged.
- **Fix (2) — exact fallback entrypoint (UNREACHABLE, closed cheaply).** `readSessionHeadFacts`
  (`src/lib/session-history.ts`) byte-0 streamed fallback now captures `entrypoint` as it
  streams. Previously a >512KB sdk lane whose first USER prompt and entrypoint-bearing entry
  both sat past the 256KB head sample reached the fallback, which found the prompt but never
  read entrypoint → entrypoint=null → classified non-folded. Streaming from byte 0 passes every
  entry before the delayed prompt, so the field is now read exactly as a full parse would.
- **Tests** (`scripts/verify-bug-315-dispatch-flood.mjs`, now 47/47): added (e) the 150+1 case
  — live fetch behaviour EQUALS the no-lane twin (both no force-fetch) AND a must-FAIL against a
  reverted r7 "missing-only" sibling that force-fetches; and a >512KB fallback-late-entrypoint
  lane (E2E folds + absent from nonFoldedIds; UNIT must-FAIL pre-fix reads entrypoint=null, POST
  captures sdk-cli → folds). All prior cases re-run GREEN (flood, 10% boundary, legacy count,
  old-server, all-in-hand, delayed, late-entrypoint, tail-shadow, real-store property 0/255).
- **Anti-regressions GREEN:** feat-204-headfacts-cache 29/29 (cold 3642ms, warm 25ms),
  feat-199 r4-canonical / r5-sources / r6-exact-count / pagination.
- **Gate:** typecheck PASS; my changed files leak-clean. Lone gate FAIL remains the pre-existing
  `docs/analysis/right-rail-calm-survey.md` leak (another lane's file — untouched).
- **Restart still needed** (:4317) for the server-side change to go live. No git writes.
- Files: `src/lib/session-history.ts`, `public/app.js`, `scripts/verify-bug-315-dispatch-flood.mjs`.

### 2026-11-26 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/opus-4-8 run 90600e60-88be-4eff-b87a-8699d51dfd9c — VERDICT: BROKEN — mixed-state candidate 39e3e84c2fd8. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-26 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/opus-4-8 run 43c85b52-10a4-4d8c-ab62-901b146c0aac — VERDICT: BROKEN — mixed-state candidate 9b42ece61606. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker
- **parked: multi-round BROKEN, needs dedicated lane:** Drain 2026-11-29 finish lane: parked, not worked this round. Latest typed verdict is BROKEN after a multi-round history; the code is committed in the drain's server-core/web-UI commits (afdb2e3/d2dd8b9) with that BROKEN standing, so it blocks pushing origin/main..main. It is beyond a drain's 2-fix-round cap and needs a dedicated lane or design review. Committed bytes can be verified with independent-verify --range (not --ticket, which only sees uncommitted diffs).

### 2026-11-29 — orchestrator
- **Closure contract:** Closure contract declared; ticket enrolled for FEAT-215 measurement (FEAT-215 decision A: a run recorded under it with verified --contract-pass counts as HOLDS). 1 acceptance item(s), threat model careless-agent, quotes checked verbatim against the session; hash 44e7dcfd0ced.

### 2026-11-29 — orchestrator
- **Closure contract:** Closure contract amended (FEAT-215 decision A: a run recorded under it with verified --contract-pass counts as HOLDS). 1 acceptance item(s), threat model careless-agent, quotes checked verbatim against the session; hash 5eada31a73f2. Why: drop a private project name from the quoted words (public repo)

### 2026-11-29 — worker (drain finish-12)
- **blocked: contract verify cannot target committed code:** Verify lane finish-12 (2026-11-29): did NOT run, blocked by tooling. This ticket's code is already committed (afdb2e3/d2dd8b9, unpushed). The contract-pass route needs --ticket plus a frozen candidate. A mixed freeze of committed files is refused with "none of the files differs from HEAD" (candidate-store.mjs freezeMixed, no-change), and independent-verify refuses --ticket together with --range. Reproduced on BUG-297 with --files. So no contract run is possible on committed bytes until independent-verify accepts a committed range under --ticket. Decision owed to the orchestrator. No verdict was recorded, and no quota was spent on a model call.

### 2026-11-29 — board tool
- **Note:** BLOCKING (FEAT-215 r16 lane, 2026-11-30): no verify run. (1) The committed-code verify tool (3ed42b7+067fce7) is BROKEN at clean-room run f2170fc6 (rename gap), so a verdict from it is not yet trustworthy. (2) Size: whole coverage of the commits naming BUG-315 over origin/main..HEAD is 3.4-3.7MB of diff. 47de285 alone is 2.8MB, names all 5 drain tickets, and exceeds the verifier's context, so a per-commit fallback cannot cover it either. No truncation (WA §I). Needs: split/revert 47de285 and afdb2e3 into per-ticket commits (or drop bulk fixtures from them), then re-verify. Detail: drain-2026-11-29/finish-14.md
