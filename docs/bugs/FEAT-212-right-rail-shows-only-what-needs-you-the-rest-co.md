```orchard-ticket
{
  "id": "FEAT-212",
  "type": "feature",
  "title": "Right rail shows only what needs you; the rest collapse to badges",
  "summary": "The user never uses the right rail because it lists too much at full detail. Make it calm: only items needing the user's reaction stay expanded (asks, decisions, unanswered or unseen-answered questions, permission cards); every other section collapses to a one-line header with a badge count. Presentation only — each section keeps its data and owner (ARCH-010).",
  "impact_if_we_wait": "The rail stays unused: reaction items are buried among 200+ info cards and 48 stale held results, so the surface the user should rely on to see what needs them is the one they ignore.",
  "current_need": "Default rail expands only reaction items; everything else collapses to a badge header, muted when it needs nothing, accented when it does. Clicking or keying a header toggles it, persisted per section per user. No data deleted.",
  "severity": "medium",
  "area": "dashboard / right rail",
  "reported": "2026-11-25",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "By default only reaction items expand: board asks/decisions (owner 👤), unanswered or unseen-answered Your-requests questions, and permission cards; all else collapses to a badge header.",
    "A badge is muted when its section needs nothing from the user and accented only when it does.",
    "Clicking or keyboard-activating a header toggles expand/collapse; the choice persists per section across reload, stored per-user in localStorage not per-session.",
    "local_bash design kills do not make Stopped an alarm; stale results-ready show stale, not a call to action; nothing is deleted or auto-dismissed.",
    "When nothing needs the user, the rail shows one calm line at the top saying so.",
    "Proven in a real headless browser on a seeded scratch server: default shows only reaction items, badges count correctly, toggles persist across reload, nothing lost."
  ],
  "code_refs": [
    {
      "path": "public/app.js",
      "symbol": "renderRail",
      "note": "rail render order ~9487; per-section collapse+badge, persistence"
    },
    {
      "path": "public/app.js",
      "symbol": "renderRailSummary",
      "note": "~9908 summary chips as expand controls"
    },
    {
      "path": "public/app.js",
      "symbol": "observationRow",
      "note": "~10588 Observations rows"
    }
  ],
  "related": [
    {
      "id": "FEAT-126",
      "note": "Your requests rail — reaction surface this builds on",
      "relation": "see_also"
    },
    {
      "id": "FEAT-079",
      "note": "Observations lane — collapse-to-badge candidate",
      "relation": "see_also"
    },
    {
      "id": "ARCH-010",
      "note": "presentation only; each section keeps its data and owner",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "4c05ba93-fea0-4476-be95-18e139b5bca0",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T05:59:17.302Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "IV mx1feyxy on committed bytes: calm rail not wired into public/app.js (no railCalm/applyRailCollapse use, no collapse opt); #railCalm stays hidden. Matches the 2026-11-25 PARTIAL build (app.js lock-blocked). Cross-provider owed."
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

# FEAT-212 — Right rail shows only what needs you; the rest collapse to badges

## Context

From docs/analysis/right-rail-calm-survey.md (FEAT-126 finding round). The user: "ive actually never used it because it lists too much; perhaps most items should be collapsed and only show badges, to see if i ever need them, and only whatever needs my reaction should show up."

Thresholds drawn from the survey evidence:
- Results ready: every live held result is 13.8–77 days old; none recent. Items older than a staleness threshold show as stale, not a call to action.
- Stopped: of 21 recent, ~14 are local_bash/killed by design; these are noise and must not accent the badge.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-25 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-25 — agent (build, PARTIAL — app.js lock-blocked)
- **Done + tested (files unlocked, changes landed in working tree):**
  - `public/lib/requests-view.js` — `renderRequestsInto` grew an optional `collapse = { open, onToggle }` opt. When present (calm layout), only reaction questions (state `waiting` / `answered-new`) render above the fold; seen questions + every task + the whole not-sorted net collapse into ONE muted "More requests" group (`.req-more` / `.req-more-head` / `.req-more-body`) whose badge counts the WHOLE collapsed set (seenQ + tasks + net total). Header is `role=button` + `tabindex=0` + `aria-expanded`, toggles on click AND Enter/Space. The legacy (no-`collapse`) path is byte-identical, so the FEAT-126 join harness is unaffected.
  - `public/styles.css` — FEAT-212 block after `.req-net-more`: `.rail-calm` (the one calm line), `.sub-h.rc-toggle` + `.rc-chev` (collapsible section header), `.rc-badge` + `.rc-badge.needs` (muted default / decision-tint accent), `.rail-sub.rc-collapsed > :not(.sub-h){display:none}`, `.req-more*`. Strictly the rail's existing vocabulary (ink ramp, hairlines, mono eyebrows, --st-needs).
  - `public/index.html` — `<div class="rail-calm" id="railCalm" hidden>` added as the first child after `.rail-head`, above `#railSummary`.
- **Thresholds chosen (from survey evidence, STATED):**
  - Staleness `STALE_PENDING_MS = 7 days` — all 48 held results were 13.8–77 days old, so a 7-day line marks every real one stale while still flagging a genuinely fresh ready result as a call to action.
  - Stopped noise = `o.row==='tool' || o.kind==='killed' || o.kind==='provider-error'` — matches the survey's ~14/21 local_bash kills + 7 provider-error self-resets. Stopped is NOT in the reaction set (asks/decisions, waiting/answered-unseen questions, fresh ready results, permission cards), so its badge stays muted by design.
- **Tests (run, green):**
  - `scripts/verify-feat-212-requests-collapse.mjs` (NEW) — 22/22. Realistic busy fixture (3 reaction Qs, 2 seen, 2 tasks, net total 9): reaction above fold, rest in body, badge=13, muted; open/collapsed class; click+keyboard toggle; nothing lost.
  - `scripts/verify-feat-126-questions-view.mjs` — 48/48 (non-regression: legacy path unchanged).
- **BLOCKED — not yet done (all require editing `public/app.js`):**
  - app.js wiring: import `partitionRequests, joinQuestions`; `#railCalm` node ref; localStorage helpers (`cs.rail.collapse.v1`, per-user, default collapsed); `railHasReaction()` / `reactionQuestionCount()`; `applyRailCalm()`; `collapseSection(host,key,count,{needs})` decorating each section's `.sub-h`; wiring into `renderRail` (observations/done), `renderOutcomes` (stopped), `renderPending` (results, with staleness → fresh-ready accent), `renderRailRequests` (pass `collapse` opt + add `requestsMore` open-state to `rqSig`); expose `renderOutcomes/renderPending/applyRailCalm/railHasReaction` on `window.__station`.
  - Real-browser e2e over a realistic-mix fixture (default collapse, badge counts, persist-across-reload, nothing lost) + before/after screenshots (desktop light/dark/390x844) — depend on the app.js wiring.
  - `npm run gate` NOT run: the shared working tree currently holds a concurrent lane's half-finished BUG-313 `src/server/*.ts` edits, so a tree-wide typecheck would conflate their in-progress failures with mine. To run after app.js lands and the tree settles.
- **Why blocked:** `public/app.js` has been held under the FEAT-129 advisory edit-lock by a live BUG-313 lane (`owner cs-mwvkhniv-5:a4142190af01c8718`) for ~68 min and still heartbeating; forcing it would silently drop that lane's uncommitted work (charter forbids). Waited ~24 min in bounded chunks; no ETA. app.js edit anchors must be RE-READ after release (that lane is editing app.js, so line numbers will have moved).
- **Scope decisions (deliberate, follow-up):** the board grid (#railBoardGrid, its own `boardOthers` collapse) and the board summary strip (#railSummary, already a compact index) are left untouched this round — folding the grid risks hiding non-session needs-you asks, which is outside the enumerated hard-rule set. Note as a follow-up if the user wants the 184-queued "others" collapsed by default too.
- **High-stakes flag:** app.js is session-lifecycle/regression-prone (long regression history); once the wiring lands, an independent clean-room verify pass is warranted (generation must not be its own only verifier).

### 2026-11-29 — worker
- **parked: never independently verified:** Drain 2026-11-29 finish lane: parked, no independent verdict recorded on any bytes. The code is committed in the drain commits (afdb2e3/d2dd8b9), unverified, so it blocks pushing origin/main..main. Next step: independent-verify --range over the committing commit (the --ticket mode cannot see committed bytes). Not run this round to keep quota (grey 5h near the stop).

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 4c05ba93-fea0-4476-be95-18e139b5bca0 — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — IV mx1feyxy on committed bytes: calm rail not wired into public/app.js (no railCalm/applyRailCollapse use, no collapse opt); #railCalm stays hidden. Matches the 2026-11-25 PARTIAL build (app.js lock-blocked). Cross-provider owed.. Typed entry in the record's verification[]; this line is an echo, not proof.
