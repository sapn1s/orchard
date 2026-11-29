```orchard-ticket
{
  "id": "FEAT-171",
  "type": "feature",
  "title": "Use Orchard from a phone: the chat gets the screen",
  "summary": "The user opens Orchard from their phone over tailscale. On a phone-width screen the sidebars and the tall session header should get out of the way so the conversation fills most of the screen, with the sidebars a tap away instead of open by default.",
  "impact_if_we_wait": "Remote use from a phone stays impractical: the transcript gets a small slice of the screen and only a message or two is readable at once.",
  "current_need": "A phone layout below a narrow breakpoint: sidebars collapsed by default and reopened as overlays, a compact header, a composer that survives the on-screen keyboard, and desktop unchanged.",
  "severity": "medium",
  "area": "client layout / responsive",
  "reported": "2026-10-07",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "in_progress",
  "human_action": "none",
  "updated": "2026-10-20",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "At 390x844 and 360x800 the transcript area is at least 75% of the viewport height with the keyboard closed.",
    "Everything above the transcript is at most 48px tall on a phone.",
    "Both sidebars are closed on first load on a phone and each opens and closes from a visible control.",
    "No horizontal scroll on a phone.",
    "Desktop at 1024px and wider looks the same as before."
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "98d900fe-808d-4e25-b30c-3517edcb6e53",
      "verdict": "broken",
      "verdict_on": "2026-10-07",
      "recorded_at": "2026-10-07T13:42:38.370Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "clean-room verify r1; openai fallback (quota-window); same-provider decorrelation reduced; landscape transcript 70.3-72.6% < 75%"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "9e6bf858-0892-4a2c-900e-ab1c9ba08909",
      "verdict": "broken",
      "verdict_on": "2026-10-20",
      "recorded_at": "2026-10-20T16:15:36.745Z",
      "author": "agent (verify lane, round 4)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "96e252986fd982505eb0252a771af44c9f6fc21775e6f542d72de4a73c7d8d8e",
      "verify_mode": "mixed-state",
      "note": "clean-room r4; openai quota-window -> separate-process anthropic (same-provider, decorrelation reduced); fixer suite 60/60; two-break: running sheet reopens unrequested (agents 0->6 after finishing while open; session switch with sheet open); scrim-dismiss tap clicks through to tool card"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "ed40cac4-39b0-4072-b7cc-ebbf5caaf7ca",
      "verdict": "broken",
      "verdict_on": "2026-10-20",
      "recorded_at": "2026-10-20T16:55:32.893Z",
      "author": "agent (verify lane, round 6)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "0757764d6e52d2d2033b12fe5701fdf0b85613dfc2770db54a7aef2729eeaca6",
      "verify_mode": "mixed-state",
      "note": "clean-room r6; openai quota-window -> anthropic (same-provider); fixer 70/70; P1: sheet survives agents 5->0->5 in a subagent thread; P2: Escape on sheet also runs backToMain; P3: landscape 844x390 share drops 8.7pts with 3-6 agents; no two-break"
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a15a4d-339b-7912-a845-b87ce4492a41",
      "verdict": "broken",
      "verdict_on": "2026-10-20",
      "recorded_at": "2026-10-20T17:16:26.527Z",
      "author": "agent (verify lane, round 8)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "457ef44dff6be0279fe4e9d8230166ad5d96d0f79eb409c07c6075f1d67aa476",
      "verify_mode": "mixed-state",
      "note": "clean-room r8; openai (cross-provider); fixer 81/81; P2: touch scrim-dismiss swallows the next immediate Enter on the strip (main+thread; one path, not two-break); P1 doors and P3 desktop not exercised by verifier"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "103b7fd8-26e6-41e8-8ad9-1f41e352fcc3",
      "verdict": "broken",
      "verdict_on": "2026-10-20",
      "recorded_at": "2026-10-20T18:06:36.002Z",
      "author": "agent (verify lane, round 10)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "e21440562966424a5e2ee4ef440569070320f9e0b786af444bb27642c43be5e8",
      "verify_mode": "mixed-state",
      "note": "clean-room r10; openai quota -> anthropic (same-provider); fixer 85/85; own 103/115, desktop 8/8; two-break P1: sheet stays open via history to/from thread URL + #/tickets round-trip, same-count identity swap, offline->online, rotation; P2, P3 PASS"
    }
  ],
  "verification_class": "plan+review",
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

# FEAT-171 — Use Orchard from a phone: the chat gets the screen

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-07 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-10-07 — agent (build lane)
- **baseline + plan + review:** - **Board check (WA B):** no prior mobile/responsive ticket (searched mobile|phone|tailscale|viewport|narrow). The client already had narrow rules: a `max-width:720px` icon-strip sidebar and a `max-width:1040px` off-canvas board rail.
  - **Baseline (must-FAIL), measured before any change** with `node scripts/verify-feat-171-mobile.mjs --label before --no-assert`. That is headless Chromium with touch + isMobile, on an isolated scratch server holding a REAL transcript copy (e5ca715a…), a SYNTHETIC 5-exchange short chat, a busy sidebar and a copy of the real board. Result: 21/52 checks passed. Numbers (transcript % | px above transcript | messages full+partial | visible chars):
    - 390 chat: 20.9% | 443px | 0+1 | 17
    - 390 real: 11.6% | 522px | 0+1 | 2
    - 360 chat: 7.3% | 472px | 0+1 | 0
    - 360 real: 0% | 551px | 0+0 | 0 (composer pushed off-screen)
    - landscape 844x390: 9.6%
  - **Root cause:** the 720px icon-strip rule is beaten by source order. The later 1040px rail rule re-sets `.window` grid columns, so the 272px sidebar stays fully open on a phone and the main column is about 118px wide. The crown's pills wrap into a tall column.
  - Also found: the rail's floating badge covers the composer (y=775 vs dock top 620), the textarea is 15px (iOS zooms on focus), and the send button is 29px.
  - And: even a working 720px strip hides session rows, so no session could be picked on a phone.
  - Screenshots: `docs/bugs/assets/FEAT-171-before-*.png`.
  - **Plan:** one phone breakpoint, `(max-width:720px), (max-height:480px) and (pointer:coarse)`, at the end of styles.css; the broken strip is removed. Parts:
    - the sidebar becomes an off-canvas drawer opened by a hamburger in the crown;
    - the crown becomes one row of 48px or less: menu, title, status, a "more" button that reveals the seal strip as a drop panel, and a board button;
    - the composer gets 16px text, safe-area insets, height from `visualViewport` and larger touch targets;
    - desktop and the 721-1040px layout are untouched.
  - **Review:** OpenAI dispatch failed `[quota-window]` (usage limit). Used a separate-process Claude reviewer instead (`dispatch --provider anthropic`, run fed169c7-ce84-42a1-816b-3d4e6ff34389). Adopted:
    - phone selectors also beat `.window.collapsed`, and fold on a phone closes the drawer;
    - the "more" button carries a warning marker when a seal item is risky, warning or flagged; the status label shows for every non-idle state;
    - an explicit z-order: drawer above pops-host, pops above the drawer on a phone, badge hidden while the drawer is open;
    - Escape and outside-tap steps for the drawer and details panel, ignoring taps inside `.pop`;
    - hover-open popovers gated to `(hover:hover)`; row and project affordances visible on a phone;
    - `inert` on the closed drawer;
    - `visualViewport` resize+scroll setting `--app-h`, plus stick-to-bottom;
    - 16px on all inputs;
    - a crown button proxying the rail badge, so BUG-160's sibling placement is kept;
    - the jump, left-off and bookmark pills re-placed;
    - the drawer closed from the session-open path and on hashchange;
    - no edge-swipe.
    - Could-not-test noted: real iOS keyboard, safe-area, long-press, and WebKit (not installed).

### 2026-10-07 — agent (build lane)
- **built + verified (self) — needs independent verify:** - **Built.** Phone layout = one media block at the end of `public/styles.css`: `(max-width:720px), (max-height:480px) and (pointer:coarse)`. The broken 720px icon-strip block is removed. `--layout: phone` is declared there and read by app.js (`phoneLayout()`), so the query exists once.
    - Sidebar: an off-canvas drawer (visibility-hidden when closed, so out of tab order) with a scrim. Opened by `#navBtn`. Closed by the scrim, Escape, its fold button, opening or starting a session, or hashchange. The desktop `.collapsed` state is set aside on a phone and handed back on leaving.
    - Crown: one 47px row (menu, title with ellipsis, status — label for every non-idle state, more, board). `#crownMore` reveals the model chip and seal strip in flow; it carries an "!" marker plus an aria reason when the strip hides a risky permission, usage warn/danger/maxed, a model switch or a merge conflict.
    - Board: `#crownRail` proxies `#railBadge`, which stays a sibling of .rail (BUG-160). The floating badge is hidden on a phone because it covered the composer. The rail has a scrim, a phone-only close button and a 2-column card grid.
    - Composer: 16px fields (no iOS zoom), 36/40px targets, safe-area insets, height from `visualViewport` (`--app-h`/`--app-top`) with re-stick to bottom. The calm permission line is hidden on a phone; the risky one stays. In landscape the composer is a single row and the plain status line yields.
    - Touch: hover previews of git/usage skip touch-driven mouseenter. Long-press on a row or project opens its menu (iOS has no contextmenu). The project's + and cog are always shown, and the row no longer reflows on tap — that reflow made a tap on + land on the project head, found by the real click path.
    - Viewport meta: `viewport-fit=cover, interactive-widget=resizes-content`.
  - **Files (this lane only):** `public/styles.css`, `public/index.html`, `public/app.js` (11 hunks), new `scripts/verify-feat-171-mobile.mjs`, this ticket, `docs/bugs/assets/FEAT-171-*`.
    - NOTE: `public/app.js` ALSO carries another lane's uncommitted BUG-234 r7 edits, made before this lane started. This lane's own app.js diff is saved at `~/.local/state/claude-station/scratch/feat171/feat171-app.js.patch` (plus styles/index patches) for a selective commit.
  - **Verified** with `node scripts/verify-feat-171-mobile.mjs --label after`: **88/88 PASS**. Before, the same suite with `--label before --no-assert` against a pre-change copy (`FEAT171_SERVE_ROOT`) passed 24/58. Rows are transcript % | px above transcript | messages full+partial | visible chars, before → after:
    - 390 chat: 20.9→80.6% | 443→47 | 0+1→8+1 | 17→407
    - 390 real: 11.6→80.6% | 522→47 | 0+1→0+1 | 2→729
    - 360 chat: 7.3→79.5% | 472→47 | 0+1→7+1 | 0→407
    - 360 real: 0→79.5% | 551→47 | 0+0→0+1 | 0→615
    - landscape 844x390: 9.6→72.6% (3+1 messages)
    - The real transcript's last message is one long reply, which is why its count stays 0+1 while its visible characters go 2→729.
  - **Checks covered:** sidebar and rail closed on load; no horizontal overflow; composer on screen; drawer open, pick-session, scrim, Escape; scrim covers controls; rail open, close button, outside tap; details open/close with controls kept on row 1; long title ellipsis; long-press row menu above the drawer; alert marker; Tab never enters the closed drawer/rail; desktop folded → phone → desktop round trip.
  - **Desktop/tablet unchanged:** 8 element boxes identical before/after at 1280x860, 1024x768 and 800x1000. Screenshots differ by 374-473 px (<0.05%), confined to live-state indicators: the session dot and the loading usage ring.
  - **Anti-regression** (post vs pre-change copy):
    - verify-needs-you-rail 19/19, feat-070-sidebar 14/14, bug-085-sidebar-cap 11/11, bug-082-proc-chip 13/13, feat-161 42/42 (one run hit a 1-second "2d 5h vs 2d 4h" boundary flake; it passed on both reruns).
    - The first post run of 070/085/082/161 FAILED: `MutationObserver` was absent in the node UI harness, and a `(hover:hover)` gate broke 161's hover tests. Both were fixed with a per-event touch check and a guard.
    - Pre-existing and identical on the pre-change copy: feat-168 (crash after 187/187), bug-106 (32/33), feat-146 (11-categories fail), verify:ui (3 live-turn fails).
    - verify-git cannot run under the agent git-write hook.
  - **Visual review:** two independent design-critic passes. The first found the title not ellipsizing, the details panel wrapping the board button off row 1, a clipped focus ring, a rail shadow band, no rail dimming or close, and a tall landscape composer — all fixed. The second found no blockers. Its remaining nits were not done: bookmark pill alignment, unlabeled tray icons, inline-code hyphen breaks.
  - **Could not test:**
    - Sending real messages (`--live`): in this scratch setup a UI send produces no turn at all. It fails identically on the pre-change client and at desktop width, and verify:ui's live-turn checks fail the same way, so it is environmental and not investigated further.
    - Real iOS keyboard / visualViewport offset, safe-area insets, a real long-press, WebKit (not installed) — these need the user's phone.
  - **Plan review:** OpenAI quota-window; Claude separate process fed169c7-ce84-42a1-816b-3d4e6ff34389.
  - **Bucket:** UI, regression-prone file (app.js). An independent clean-room verify is warranted before VERIFIED.

### 2026-10-07 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 98d900fe-808d-4e25-b30c-3517edcb6e53 — VERDICT: BROKEN — clean-room verify r1; openai fallback (quota-window); same-provider decorrelation reduced; landscape transcript 70.3-72.6% < 75%. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-07 — agent (verify lane, round 1)
- **Independent clean-room verify: BROKEN** (contract VALID). Run `98d900fe-808d-4e25-b30c-3517edcb6e53`, anthropic/claude-opus-5-5, separate `claude -p` process via `scripts/independent-verify.mjs`.
  - **Provider fallback:** openai was tried first (codex thread `01a1167c-653b-7d43-8470-d753f32116f3`). It died mid-run on `quota-window` and returned INVALID (infra, not recorded). Anthropic is the same provider as the author, so decorrelation is reduced. A second anthropic attempt (`1f79d6f5-5e4d-4c27-9398-416781ec9309`) came back INVALID because I passed the fixer command wrapped in `./vrun.mjs`. That was a harness-input error on my side, so it is not recorded.
  - **Room:** HEAD `e79aada970fe` plus FEAT-171 only. That is the saved app.js patch (applied cleanly, offsets only), `git diff` of styles.css and index.html, and the new suite. BUG-234's app.js edits are excluded. It is a scratch copy at `~/.local/state/claude-station/scratch/feat171/vroom-repo` (a filesystem copy of `.git`; I ran no git writes), and I used `--working-tree` on it. The diff had 4/4 paths and was not truncated. The verifier was fed the requirement, the diff, how to run, and the fixer's test code only.
  - **Fixer suite:** 72/72 PASS (run `5294f7def037`).
  - **Broken property:** in phone landscape the transcript is under 75% of the height.
    - On a fresh load: 72.6% at 844x390, 70.3% at 740x360, 71.5% at 812x375 (run `13b4927b33e2`).
    - After rotating a live portrait page: the same numbers (run `5d233157b29c`).
    - The verifier flagged this as **"two-break: route to design review"**. Both paths are the same landscape geometry: a 47px crown plus the dock under the `max-height:480px` block.
    - The fixer's suite asserts only ≥50% in landscape, which is why it passed.
  - **Held:**
    - persisted desktop state reloaded at 375 (`3e6468873ec7`)
    - drawer open, then hash or history-back navigation (`ffe6f1b2ee8f`, partial)
    - 500-char token, long URL, wide code and table at 360/375 (`e45df892af78`)
    - keyboard at vh 400/300 (`0fa3cbbba97d`)
    - settings, git and usage popovers and the board view at 360 (`7702ae22fe36`)
    - breakpoint 719/720/721/1023/1024/1025 (`d1d4f5c3c425`; the phone breakpoint is 720)
    - light and dark contrast (`fc063b83180a`)
  - **Could not test (verifier):**
    - the desktop before/after pixel comparison
    - tapping a second project, "+" new session, and the Ctrl+K finder (its script aborted)
    - the row context menu at 360 (its synthetic event had no coordinates, so this is a test fault and not evidence)
    - the ticket modal
    - real iOS keyboard, visualViewport and safe-area
    - live send
  - **Unconfirmed lead from the INVALID openai run (not a verdict):** with the RIGHT rail open, changing session by hash left the rail and scrim covering the new session. The anthropic run tested the left drawer only (it held). The fix lane should check this.
  - **Artifacts:**
    - verdict: `~/.local/state/claude-station/scratch/feat171/verdict-r1-anthropic-b.md`
    - room: `~/.local/state/claude-station/scratch/cleanroom-verify-kSrGJx`
    - records: `~/.local/state/claude-station/scratch/cleanroom-record-Hf8oZM`

### 2026-10-07 — agent (fix lane, round 2: landscape rescope)
- **Design review decision (orchestrator): RESCOPE, not a layout change.**
  - The 75% transcript share was the orchestrator's own charter number, not the user's requirement. The user asked for the "main chat to take most of the interface".
  - A landscape phone is only ~360-390px tall. A 47px top bar plus the one-row composer is close to the floor, so ~70-73% meets "most of the interface".
  - The verifier's "fresh landscape load" and "rotate a live portrait page" are the same landscape geometry, so they count as ONE finding, not two independent breaks.
- **Provider note on round 1:** the verify round ran on anthropic (same provider as the author) because OpenAI was out of quota (`quota-window`). It was NOT cross-provider; decorrelation was reduced.
- **New thresholds** in `scripts/verify-feat-171-mobile.mjs`: portrait transcript >= 75% (unchanged); landscape transcript >= 70% (was >= 50%, which made the suite a weak guard). The landscape check now prints crown px and px above the transcript.
- **Must-FAIL proof:** the suite gained an env-only probe, `FEAT171_FORCE_CROWN_PX=120`, that injects a 120px top bar. Under it the run exits 1, 75/88: `FAIL  land chat: transcript >= 70% of a landscape phone's height — observed: 53.8% (crown 120px, above transcript 120px)`. All four portrait share checks also FAIL (70.4%). 53.8% would have PASSED the old >= 50% bar. The probe's screenshots were deleted.
- **Real run** (`--label after`): **88/88 PASS**, exit 0. Landscape 844x390 = 72.6% (crown 47px, 4 full messages); portrait 390 = 80.6%, 360 = 79.5%.
- **Not addressed in this round:** the unconfirmed lead from round 1, where the right rail stayed open after a hash session change. This dispatch was scoped to the rescope only.

### 2026-10-20 — agent (fix lane, round 3: density + running agents)
- **built + verified (self):** - **Round 3, density + running agents (phone breakpoint only), built and self-verified. Independent clean-room verify warranted.** The user's request (2026-10-20): "fit more of our conversations text, currently barely one message; the running subagents list above the message box consumes so much space."
    - **Diagnosis, measured BEFORE any change** on a frozen copy of the pre-change tree (it includes other lanes' uncommitted hunks): `~/.local/state/claude-station/scratch/feat171-density/pre`. The fixtures are REAL transcripts, pinned: the user's own orchestrator session c3038bf2 (6 subagent dispatches), a busy real day cb808f1c (89 user / 140 assistant turns), and r1's e5ca715a.
      - The hypothesis held. Body text was 15.5px serif at line-height 1.6, with a 26px avatar gutter, 40px list indents, padded digest/labelled-block cards and 20–36px message margins. That left about 32 characters a line.
      - The composer was a 125px two-row block plus a status line.
      - With running agents, the strip was **158px expanded in flow**, so the transcript fell from 79.6% to 60%.
      - Not in the hypothesis: tool rows were already one line (25px), and the hover timestamps were already out of flow.
    - **Built** (`public/styles.css`, all inside the existing phone media block; `public/app.js`, 2 hunks):
      - **Density.** Prose and bubbles are 14px at line-height 1.45 (bubbles 1.42). The avatar is hidden and its gutter returned to the text. Paragraph, list, blockquote, table, digest, labelled-block, notice and "agents ran" spacing is tighter. The hook badge is an inline tag, and tool rows have tighter padding.
      - **Composer.** While empty and unfocused it is one row (input, then tools at 28x36, then send). Focus or text returns the two-row layout, which grows with typing. The field stays 16px (no iOS zoom); only the idle placeholder is 14px. The fine line stays and is now one line with an ellipsis.
      - **Running agents.** One line of 30px in flow: live spark, "5 agents running · 7:00", chevron. A tap opens `.sheet-open`: the rows sit as a sheet ABOVE the line, over the transcript, with a scrim. It closes by a second tap, an outside or scrim tap, Escape, picking a row, or a layout switch. The desktop `.shut` state is untouched, and aria-expanded reports the phone sheet state.
    - **Suite:** new sibling `scripts/verify-feat-171-density.mjs`, in a scratch server, headless and touch. Running state is injected by `page.route` on `/api/sessions/:id/running` through the real applySnapshot→renderStrip path. The agent labels and descriptions are REAL (c3038bf2's subagents/*.meta.json); the running STATE is SYNTHETIC. The chat-text measure counts bubbles, prose and digest cards, averaged over 5 bottom-weighted scroll windows. The baseline is pinned at `docs/bugs/assets/FEAT-171-density-before-metrics.json`, recorded from the frozen copy and never from HEAD. That assets dir is gitignored, so a clean checkout fails loudly until it is re-recorded with `FEAT171_SERVE_ROOT=<pre-change copy> --label before --no-assert`.
    - **Result: `--label after` 60/60 PASS**, exit 0. Before → after, rows are crown | transcript px (%) | strip px | composer px | chat chars avg (multiple) | messages visible avg:
      - 390 orch: 47 | 672 (79.6%) → 727 (86.1%) | – | 125 → 70 | 913 → 1203 (1.32x) | 1.2 → 2
      - 390 busy: 987 → 1336 (1.35x); 390 e5ca: 769 → 1224 (1.59x)
      - 360 orch: 628 (78.5%) → 683 (85.4%) | 805 → 1102 (1.37x); 360 busy: 1111 → 1496 (1.35x); 360 e5ca: 654 → 1096 (1.68x)
      - With 5 agents running: strip 158 → 30px. Transcript share 60.0 → 82.1% at 390 and 57.8 → 81.1% at 360; the drop vs no agents went from 19.6/20.7 points to 4.0/4.3.
      - Body font computed at 14px everywhere; no page or transcript horizontal overflow.
    - **NOT MET: the 2.5x chat-characters target.** The achieved multiple is 1.32–1.68x. Evidence it is not reachable at a readable size: e5ca's windows are almost all prose, so its 1.59/1.68x is the typographic ratio itself. Even 14px at line-height 1.3 caps an all-prose window near 1.8x, and a 14px sans was measured: no gain over the serif. So reaching 2.5x needs body text under the 14px floor. The suite REPORTS the 2.5x target on every run ("NOTE … NOT met") and ASSERTS a 1.25x floor as the regression guard. **Decision for the orchestrator/user:** accept about 1.3–1.7x at 14px, or lower the floor (13px is about 1.15x more).
    - **Must-FAIL proofs** (none anchored to HEAD):
      - (a) The suite asserting against the frozen pre-change copy: exit 1, 38/60. Every new density and strip check FAILS: chars ≥1.25x (6), idle composer (6), strip ≤32px (2), share drop ≤5 points (2), running state at a glance (2), sheet over the transcript (2), close paths (2).
      - (b) Env probes on the working tree, `FEAT171D_FORCE_FONT_PX=12 FEAT171D_FORCE_WIDE=1 FEAT171D_FORCE_DESK_SHIFT=1 FEAT171D_FORCE_TALL_COMPOSER=1`: exit 1. Body ≥14px FAILS 8/8, desktop identical FAILS 8/8, composer FAILS 6/6.
      - (c) The overflow check did NOT trip under the wide probe at first, because #scroll contains the overflow and the document never widened. The check was extended to the transcript scroller; `FEAT171D_FORCE_WIDE=1` then FAILS (transcript sideways 531px), and the real run passes.
    - **Desktop unchanged:** 1280x860 and 1024x768, light and dark, 0 and 5 agents (8 states). 16 element boxes plus font/line-height are identical to the pinned before-run; in-transcript boxes are pane-relative and the scroll is pinned to a whole pixel. Pixel diff: 0 px in 6 states and 11 px (0.001%) in 2, all in one 20x20 spot at x929 y780.
    - **Anti-regression** (after vs the frozen pre copy):
      - Passing: verify-feat-171-mobile 88/88, feat-154-session-state-visuals 40/40, bug-187 104/104, bug-083 exit 0, feat-070-sidebar 14/14, bug-085 11/11, bug-082 13/13.
      - Failing identically on the pre copy (environmental: engine sessions never start in this scratch setup): bug-106 32/33, stall-detector 21/33, running-snapshot 0/5, stale-agent-cards, zombie-busy, bug-072, bug-105, reattach-agent-backfill (all FATAL).
      - feat-161: the r1-noted clock-boundary flake ("2d 5h vs 2d 4h"). It passed 2 of 3 on the working tree and 0 of 3 on the pre copy.
    - **Visual review:** an independent design-critic subagent, both themes, judging readability. Pass 1 verdict was fix-first: a placeholder clipped mid-letter at 360, a sheet that did not read as an overlay (no scrim, flat in dark), a clipped spark ring, a running line that did not read as tappable, plus caption, twisty and agents-ran spacing. All fixed. Pass 2 verdict: **ship**. Its remaining nits were not done: no "…" glyph on the 360 placeholder, "gate skipped" close above the running line (a 4–6px margin was declined to stay inside the 5-point budget, now at 4.0/4.3), and no sheet handle.
    - **Screenshots (gitignored, local):** `docs/bugs/assets/FEAT-171-density-{before,after}-{390,360}-{orch,busy,e5ca}[-agents][-sheet]-{light,dark}.png` and `…-desk{1280,1024}-*.png`.
    - **Could not test:** a real iOS/WebKit (Chromium only; the iOS rendering face is Charter, while headless used a fallback serif); a real keyboard opening against the idle→two-row composer switch; a live subagent run (the running state is injected); a long-press on sheet rows.
    - **Files:**
      - `public/styles.css` and `public/app.js` are shared with other lanes' uncommitted hunks; my own hunks are saved at `~/.local/state/claude-station/scratch/feat171-density/patches/{styles.css,app.js}.patch`.
      - New: `scripts/verify-feat-171-density.mjs`.
      - Pinned fixtures (private, not in the repo): `~/.local/state/claude-station/scratch/feat171-density/fixtures/`.
    - **Gate:** `npm run gate` PASS (exit 0).
    - **Bucket:** UI, regression-prone file (app.js) → an independent clean-room verify is warranted.

### 2026-10-20 — agent (verify lane, round 4)
- **Verification recorded:** dispatch anthropic run 9e6bf858-0892-4a2c-900e-ab1c9ba08909 — VERDICT: BROKEN — mixed-state candidate 96e252986fd9 — clean-room r4; openai quota-window -> separate-process anthropic (same-provider, decorrelation reduced); fixer suite 60/60; two-break: running sheet reopens unrequested (agents 0->6 after finishing while open; session switch with sheet open); scrim-dismiss tap clicks through to tool card. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-20 — agent (verify lane, round 4)
- **Verdict: BROKEN** (clean-room, `scripts/independent-verify.mjs --ticket FEAT-171`, MIXED-STATE candidate 96e252986fd9; run `9e6bf858-0892-4a2c-900e-ab1c9ba08909`). Provider: openai hit quota-window, so a separate-process **anthropic** run was used (same provider as the author, so less decorrelation). Kept room `~/.local/state/claude-station/scratch/cleanroom-verify-o2OKsM`, records `cleanroom-record-jQ2GcM`, verdict `scratch/feat171-verify-r4/verdict.md`. An earlier anthropic attempt was INVALID because the verifier ran a different command than the harness gave it. Its findings matched this run.
- **Fixer suite** (`run-fixer.sh` seeds the gitignored baseline, then `verify-feat-171-density.mjs --label after`): 60/60, exit 0.
- **Verifier's own cases:** 22/27 + 2/3, plus a pre-change control run (2/2). Held: the line is ≤32px; agents finishing while it is collapsed leave no gap; the sheet with the keyboard up (400/360px tall) stays reachable; long names cause no sideways scroll; both themes OK; widths 719–722 and crossing the breakpoint OK; all 56 wide code/table blocks scroll inside a container; collapsed tool cards expand.
- **Broke:**
  - **TWO-BREAK, "the sheet opens only when tapped":** (a) if agents drop to 0 while the sheet is open, `.sheet-open` and aria-expanded=true stay set; when agents return, the full sheet and scrim pop open without a tap (renderStrip hides the strip but never calls setStripSheet(false)). (b) Switching session with the sheet open carries the sheet and scrim over to the new session.
  - **A scrim-dismiss tap goes through to the page:** tapping the scrim closes the sheet, but the click also opens the tool card underneath. preventDefault on pointerdown does not stop the click that follows.
- **Could not test:** a real soft keyboard or visualViewport; live WebSocket running pushes (page.route poll only); WebKit/Safari; exactly 3–4 agents (5 and 6 were used); an independent desktop comparison (the 1280/1024 result rests on the fixer's pixel/box diff only).

### 2026-10-20 — agent
- **fix lane, round 5: sheet-state redesign:** **Round 5: the sheet's open state is redesigned, not guarded. Built and self-verified. An independent clean-room verify is warranted.** regressed-from: FEAT-171 r3 (round 3 introduced both breaks).
  - **Hypothesis confirmed before building.** The open state was `.sheet-open` on `#strip`, a static node in index.html that lives as long as the page. renderStrip only set `hidden` on it, so the class outlived the agent set and the session. A 0 → N count or a session switch un-hid the strip with the class still on. It was not a JS variable, but it was the same defect: state that outlived the indicator.
  - **Built** (`public/app.js` only; styles.css and index.html unchanged):
    - The state is `stripMount.open`. `stripMount` is the mounted indicator instance, with key (snapScope, sessionId, projectId, openProjectId). It exists only while the strip is shown on a phone.
    - `renderStrip()` is now `renderStripBody()` followed by `syncStripMount()`. A hidden strip (count 0 or a foreign dock), a new session scope, a session or project change, or a layout switch destroys the instance and mounts a fresh, closed one.
    - The ONLY writer of open=true is the #stripTop tap. Escape, an outside tap, a scrim tap and a row pick only set it to false.
    - `.sheet-open` and aria-expanded are painted from the state and never read back. `setStripSheet` and its class-as-state reads are deleted.
  - **Scrim tap.** The pointerdown on the scrim closes the sheet and arms a swallow that covers the whole gesture. A non-passive touchstart is cancelled, so touch produces no mouse compat events and no click. The capture phase eats pointerup, mouse events and click until the gesture's click arrives. The next pointerdown or a short grace period disarms it.
  - **Suite** (`scripts/verify-feat-171-density.mjs`): 5 new checks per phone width (390 and 360). They run AFTER the desktop compare, because the extra project they register would otherwise change the desktop sidebar. Running state is switched through the real poll path: `page.route` plus the client's own visibilitychange reconcile.
  - **Must-FAIL**, run on a frozen round-3 copy (`scratch/feat171-density/r3`, app.js sha 3fbb314e…): exit 1, 62/70. All 4 required assertions FAIL at both widths:
    - `FAIL 390 sheet-state: agents 0 -> 6 -> 0 -> 6 with the sheet open leaves it CLOSED`: at 0 agents `class=true aria=true hidden=true`; back at 6 the rows and scrim show again with no tap.
    - `FAIL 390 sheet-state: switching session with the sheet open — the new session's sheet is closed`: on busy, `rows=shown scrim=on`.
    - `FAIL 390 sheet-state: switching project with the sheet open — closed in the other project and on returning`: on return, `rows=shown scrim=on`.
    - `FAIL 390 sheet-state: a tap on the scrim over a tool card closes the sheet and leaves the card as it was`: touch gives `cardBefore:false cardAfter:true`. A mouse click did not reproduce the bug on round 3.
    - The same 4 FAIL at 360.
    - The 5th check ("the next tap on the card is not swallowed") is an anti-regression for the new swallow. It passes on round 3, as it should.
  - **After the fix:** density 70/70 exit 0 (run twice); verify-feat-171-mobile 88/88; feat-154 40/40; bug-187 104/104; session-switch-url 7/7; bug-083 and bug-079 exit 0. `npm run gate` PASS (exit 0).
  - **Desktop unchanged.** 1280 and 1024, light and dark, 0 and 5 agents: 16 element boxes are identical to the pinned before-run. Pixel diff is ≤ 0.002% (one small spot).
  - **Could not test:** real iOS/WebKit touch (Chromium touch emulation only); live WebSocket running pushes (poll path only); a real long-press or scroll-drag starting on the scrim. A drag on the scrim now closes the sheet and does not scroll the transcript.
  - **Files:** `public/app.js` (FEAT-171 hunks, r3 and r5, in `~/.local/state/claude-station/scratch/feat171-density/patches/app.js.patch`, refreshed; it round-trips to the working tree) and `scripts/verify-feat-171-density.mjs` (copy in patches/). Logs: `scratch/feat171-density/r5-{mustfail,after}.log`.
  - **Bucket:** a UI interaction in a regression-prone file → an independent clean-room verify is warranted.

### 2026-10-20 — agent (verify lane, round 6)
- **Verification recorded:** dispatch anthropic run ed40cac4-39b0-4072-b7cc-ebbf5caaf7ca — VERDICT: BROKEN — mixed-state candidate 0757764d6e52 — clean-room r6; openai quota-window -> anthropic (same-provider); fixer 70/70; P1: sheet survives agents 5->0->5 in a subagent thread; P2: Escape on sheet also runs backToMain; P3: landscape 844x390 share drops 8.7pts with 3-6 agents; no two-break. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-20 — agent (verify lane, round 6)
- **independent verify r6:** **Verdict: BROKEN** (clean-room, `scripts/independent-verify.mjs --ticket FEAT-171 --files public/app.js,public/styles.css,scripts/verify-feat-171-density.mjs`, MIXED-STATE candidate 0757764d6e52; run `ed40cac4-39b0-4072-b7cc-ebbf5caaf7ca`). Provider: openai hit quota-window (codex thread `01a15a30-627e-7ac2-8750-80897705b08a`, INVALID, not recorded), so a separate-process **anthropic** run was used (same provider as the author; decorrelation reduced). A first openai attempt aborted before dispatch because the 67 KB diff exceeded the default 60 KB cap (re-run with `--max-diff-bytes 90000`, no truncation).
    - **Framing:** new attack on the redesigned state model (P1 opens only on tap; P2 overlay tap/Escape has no effect underneath; P3 density). Requirement: `scratch/feat171-verify-r6/req.md`. The verifier got the requirement, the diff, the run command and the fixer's suite only.
    - **Fixer suite** (`run-fixer.sh`, once): 70/70, exit 0.
    - **Broke (one path each, so no two-break):**
      - **P1:** with a subagent thread open, agents 5 -> 0 -> 5 with the sheet open leaves it OPEN throughout. At 0 agents the strip stays shown ("viewing an agent thread"), so the mount key does not change and the instance is not destroyed (run 049a7677e303).
      - **P2:** Escape with the sheet open inside a subagent thread closes the sheet AND falls through to the global Escape handler (backToMain), so the view under the sheet changes from the agent thread to main (run 512786945f92).
      - **P3:** phone landscape 844x390 with 3, 4 or 6 agents: transcript share 74.1% -> 65.4% (8.7 points, limit 5). Portrait 390/360 with 3/4/5/6 agents holds (-4.0/-4.3) (run eccbc8c33e6f). **Decision for the orchestrator:** the 5-point rule was set for portrait in r3. Either the landscape running line gets fixed, or the rule is scoped to portrait (as the r2 landscape rescope did).
    - **Held:** long-press, mouse long-press and touch-drag on the scrim (card untouched, no scroll, next tap works); scrim tap over a tool card, touch and mouse (fixer); 2/3/4 quick taps end in the parity state; bfcache back restore shows the sheet closed; desktop resize and back shows it closed; line <= 32px; no sideways scroll; body text 14px.
    - **Logged, not judged:** the sheet stays open when the 3-agent set changes identity at the same count, and across a portrait -> landscape rotation. Neither opens it without a tap.
    - **Could not test (verifier):** a real SSE/WebSocket reconnect (poll + visibilitychange only); messages streaming in while the sheet is open (no live CLI); the soft keyboard, WebKit and real devices; an independent desktop 1280/1024 diff (the fixer's compare only); a scrim tap over a link or the composer/send button; a real rotation event.
    - **Artifacts:** verdict `scratch/feat171-verify-r6/verdict.md`, log `run.log`, kept room `scratch/cleanroom-verify-2RX9r3`, records `scratch/cleanroom-record-nhz6yF`.

### 2026-10-20 — agent
- **fix lane, round 7: thread-view mount key + Escape consume + landscape rescope:** **Round 7: P1 and P2 fixed, P3 rescoped. Built and self-verified. An independent clean-room verify is warranted.** regressed-from: FEAT-171 r5 (P1, the mount key) and r3 (P2, the Escape handler).
    - **P1 root cause, confirmed before building.** The verifier's own repro (adv-f171.mjs zero-agent) was run against the frozen r5 tree. The orchestrator's hypothesis was close but not exact. The strip is not hidden by CSS, and the code does not read main-view state. Inside a subagent thread, renderStripBody shows a DIFFERENT indicator at 0 agents: the "viewing an agent thread" navigator, with `hidden=false`. syncStripMount's identity was only "the strip is shown, plus the session scope". The running instance and the navigator instance therefore shared one key, so a count of 0 never destroyed the instance.
    - **P1 fix, at the chokepoint** (no thread-view guard). renderStripBody is the one owner of what the strip shows, and it now declares the indicator's kind on the node: `data-kind` = `running`, `threads`, or empty when hidden. It does this in the same three branches that write `hidden`. syncStripMount reads that kind and makes it part of the instance key; it never re-derives it. The running kind exists only while the count is above 0, in every view. So a count of 0 always destroys the running instance, by construction: on the main thread nothing is mounted, and inside a thread a fresh, closed navigator instance is mounted. The navigator still opens by a tap (an anti-regression check covers this).
    - **Audit: every place that can show or hide the indicator.**
      - `node.strip.hidden` and `data-kind` are written ONLY in renderStripBody, in four branches: foreign dock (hidden), count 0 on main (hidden), count 0 in a thread (navigator), count above 0 (running).
      - renderStripBody's only caller is renderStrip, which always calls syncStripMount next. The other renderStrip call sites (app.js lines 4584, 5572 showThread, 7435, 9992, 10248 the 1-second tick on a set change, 10399, 10695, 10723, 12388, 12952, 12961, 12984, 13223) all go through that pair.
      - syncStripMount is also called by the #stripTop tap (before it toggles) and by syncLayout, which drops the instance first.
      - The CSS hides the strip only through `.strip[hidden]`. The phone sheet rows show only under `.sheet-open`, which paintStripSheet paints from stripMount. Desktop `.shut` is overridden in the phone block.
      - The `strip.hidden` writes at lines 3688/3740 belong to a different element (the integration chip strip), not #strip.
    - **P2 fix.** The sheet's Escape handler is now a capture-phase listener on `window`, so it runs before every document or element keydown handler. While the sheet is open it calls preventDefault and stopImmediatePropagation, then closes only the sheet. When a layer that sits above the sheet is open, it steps aside and lets the global ladder handle that layer: the reply sheet, the settings drawer, the ticket modal, the git, guide or tickets route, or an open popover. A second Escape behaves as before (it walks out of the thread).
    - **P3, orchestrator decision: RESCOPE, rationale recorded.**
      - In landscape, a line of 32px or less on a 390px-tall viewport is about 8 points by itself, so no visible indicator can meet a drop of 5 points or less.
      - The 5-point figure was the orchestrator's number, not the user's.
      - New rule: portrait drop ≤5 points, landscape drop ≤10 points. The collapsed line stays ≤32px in both orientations.
      - The suite asserts it at 844x390 with 3, 5 and 6 agents. Measured: 74.1% → 65.4% (8.7 points), line 30px, no sideways scroll. The layout is unchanged; this is a scope change, not a fix.
    - **Suite** (`scripts/verify-feat-171-density.mjs`, 70 → 81 checks). New checks per phone width:
      - inside a subagent thread, agents 6 → 0 → 6 (two cycles) with the sheet open leaves it CLOSED;
      - anti-regression: at 0 agents in a thread, the navigator still opens and closes by a tap;
      - Escape on the open sheet in a thread closes only the sheet and the view stays in the thread;
      - a second Escape still walks out of the thread to main.
      - Plus 3 landscape density checks. The portrait share check is now labelled "(portrait)". The snapshot takes an agent count (`run.n`).
    - **Must-FAIL, on a frozen r5 copy** (`scratch/feat171-density/r5`, app.js sha 738d2844…, taken before any edit): exit 1, **73/81**. Log: `scratch/feat171-density/r7-mustfail.log`.
      - `FAIL 390 sheet-state: inside a subagent thread, agents 6 -> 0 -> 6 with the sheet open leaves it CLOSED`: `0 (viewing an agent thread): rows=shown scrim=on class=true aria=true` and `6 (5 agents running): rows=shown scrim=on class=true aria=true`, in both cycles.
      - `FAIL 390 sheet-state: Escape on the open sheet inside a subagent thread closes only the sheet (stays in the thread)`: `after Esc: rows=no … viewing=main`.
      - The same two FAIL at 360.
      - Two collateral FAILs at each width, both caused by the same defects:
        - The navigator anti-regression fails because the sheet was carried over open, so the tap CLOSED it.
        - "Second Escape walks out" fails because the first Escape had already left the thread.
      - The 3 landscape checks PASS on r5, as expected: this is a rescope, not a fix.
    - **After the fix:** density **81/81**, exit 0 (log: `r7-after.log`). Desktop 1280/1024, light and dark, 0 and 5 agents: 8 of 8 PASS, with all 16 element boxes identical to the pinned before-run.
    - **Anti-regression:** verify-feat-171-mobile 88/88; feat-154 40/40; bug-187 104/104; session-switch-url 7/7; bug-083 10/10; bug-079 9/9 (all exit 0). `npm run gate` PASS (exit 0).
    - **Not judged / could not test:** the verifier's two INFO items are unchanged by design and neither opens the sheet without a tap: the sheet stays open across a same-count identity change and across a portrait ↔ landscape rotation. Also not tested: a real soft keyboard, WebKit or a real device; a hardware Escape on a phone (Chromium keyboard emulation only); a live WebSocket running push (poll path only).
    - **Files:**
      - `public/app.js`: FEAT-171 hunks only; the file is shared with other lanes. The r3+r5+r7 patch is `scratch/feat171-density/patches/app.js.patch`; it round-trips to the working tree. The r7-only delta is `patches/app.js.r7-delta.patch`.
      - `scripts/verify-feat-171-density.mjs`: a copy is in patches/.
      - styles.css and index.html are unchanged this round.
    - **Bucket:** a UI interaction in a regression-prone file → an independent clean-room verify is warranted. The P1 attack should cover every view where the strip stays shown.

### 2026-10-20 — agent (verify lane, round 8)
- **Verification recorded:** dispatch openai run 01a15a4d-339b-7912-a845-b87ce4492a41 — VERDICT: BROKEN — mixed-state candidate 457ef44dff6b — clean-room r8; openai (cross-provider); fixer 81/81; P2: touch scrim-dismiss swallows the next immediate Enter on the strip (main+thread; one path, not two-break); P1 doors and P3 desktop not exercised by verifier. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-20 — agent
- **verify lane, round 8:** - **independent verify r8:** **Verdict: BROKEN** (clean-room, `scripts/independent-verify.mjs --ticket FEAT-171 --files public/app.js,public/styles.css,scripts/verify-feat-171-density.mjs`, MIXED-STATE candidate 457ef44dff6b; provider **openai** (cross-provider vs the anthropic author; quota was available); run `01a15a4d-339b-7912-a845-b87ce4492a41`).
      - **Framing:** the requirement was rewritten for r8. It covered only regressions and remaining doors: P1 (thread/main view, thread open/close with the sheet open, the agent finishing, thread→main→thread, back/forward, reconnect, rotation, breakpoint), P2 (Escape/scrim in main and thread view) and P3 (landscape limit 10 points). File: `scratch/feat171-verify-r8/req.md`. The verifier received the requirement, the diff, the run command and the fixer's suite. It did not see the fixer's prose.
      - **Fixer suite** (`run-fixer.sh`, run once): 81/81, exit 0 (manifest 6d019b329a37).
      - **Break (P2):** at 390x844 with touch, dismissing the sheet by tapping the scrim, then pressing Enter at once on the focused strip button, does NOT reopen the sheet. Pressing Enter after 600 ms works. The scrim's click-swallow window eats the next keyboard-generated click. This reproduces in main view and in a subagent thread (adversarial-171.mjs, exit 1, manifest efe4154e5d90). The verifier called this "two-break". This lane does NOT count it as two-break: it is one path, seen in two views, not two different paths.
      - **Not tested (work queue for the next round):** the verifier ran one probe only. These P1 doors were NOT exercised independently this round: reconnect, back/forward, rotation, breakpoint crossing, the agent finishing, and thread→main→thread. The P3 desktop 1280/1024 comparison was also not exercised outside the fixer's suite. Their status in r8 is unknown, not passing.
      - **Artifacts:** verdict `scratch/feat171-verify-r8/verdict.md`, log `run-openai.log`, kept room `scratch/cleanroom-verify-cxpoTo`, records `scratch/cleanroom-record-434TZk`.

### 2026-10-20 — agent
- **fix lane, round 9: the scrim swallow is scoped to its pointer gesture:** **Round 9: r8 P2 fixed. Built and self-verified. An independent clean-room verify is warranted.** regressed-from: FEAT-171 r5 (the time-window swallow).
  - **Root cause, confirmed before building.** On touch, the scrim's pointerdown cancels touchstart, so that gesture never produces a click. The r5 swallow was a time window that only a click or the next pointerdown ended, so it stayed armed for 400ms after the lift. Enter/Space on the indicator dispatches a click with no pointerdown before it, and that click was eaten. The new check on the frozen r7 copy shows mouse dismissals were unaffected: the mouse gesture's own click disarmed the swallow.
  - **Fix** (`public/app.js` only). The swallow is now a gesture token, `scrimGesture = { id: pointerId, until }`. It eats only:
    - pointerup/pointercancel events with the armed pointerId;
    - that gesture's touchend and mouse compat events;
    - its pointer click (`detail >= 1`).
    A keyboard or programmatic click (`detail 0`) is never eaten. The next pointerdown or ANY keydown (a window capture listener) ends the gesture. The 1500ms deadline only expires stale state; it no longer decides which events belong to the gesture. The r5 "400ms after the lift" narrowing was removed.
  - **Suite** (`scripts/verify-feat-171-density.mjs`, 81 → 85). New check (7), per phone width and per view (main, and a subagent thread): open the sheet, dismiss it by tapping the scrim at a point where it covers the screen (touch and mouse), focus the indicator with `focus()` (which fires no pointer events), then press Enter or Space at once. The sheet must open. The view must stay where it was.
  - **Must-FAIL, on a frozen r7 copy** (`scratch/feat171-density/r7`, app.js sha 8fe789dd…, taken before any edit): exit 1, **81/85**. All 4 new checks FAIL: 390 and 360, main and thread view. Example: `touch+Enter: … dismissed=true keyOpens=false; touch+Space: … keyOpens=false; mouse+Enter: … keyOpens=true`. Log: `scratch/feat171-density/r9-mustfail.log`.
  - **After the fix:** density **85/85**, exit 0 (`r9-after.log`). The existing tap-through checks still pass at both widths: a scrim tap over a tool card leaves the card as it was (touch and mouse), and the next tap on the card is not swallowed. Desktop 1280/1024, light and dark, 0 and 5 agents: 8 of 8 PASS, with all 16 element boxes identical to the pinned before-run.
  - **The verifier's own r8 probe** (`adversarial-171.mjs`, run in a copy of the fixed tree at `scratch/feat171-density/r9`): 2/2 PASS, exit 0. It failed 2/2 in r8.
  - **Anti-regression** (all exit 0): verify-feat-171-mobile 88/88; feat-154 40/40; bug-187 104/104; session-switch-url 7/7; bug-083 10/10; bug-079 9/9. `npm run gate` PASS (exit 0).
  - **Could not test:** real iOS/WebKit (Safari's click is a MouseEvent with no pointerId; the fix relies on `detail` and keydown, not on pointerId, for clicks); a hardware keyboard on a real phone; assistive-tech activation that sends a click with `detail >= 1` and no pointerdown (not expected).
  - **Files:** `public/app.js` (FEAT-171 hunks only; the r3+r5+r7+r9 patch is `scratch/feat171-density/patches/app.js.patch`, refreshed, and it reverses cleanly against the working tree; the r9-only delta is `patches/app.js.r9-delta.patch`) and `scripts/verify-feat-171-density.mjs` (copy in patches/). styles.css and index.html are unchanged.
  - **Bucket:** a UI interaction in a regression-prone file → an independent clean-room verify is warranted. Attack keyboard, touch, mouse and multi-pointer sequences around the scrim.

### 2026-10-20 — agent (verify lane, round 10)
- **Verification recorded:** dispatch anthropic run 103b7fd8-26e6-41e8-8ad9-1f41e352fcc3 — VERDICT: BROKEN — mixed-state candidate e21440562966 — clean-room r10; openai quota -> anthropic (same-provider); fixer 85/85; own 103/115, desktop 8/8; two-break P1: sheet stays open via history to/from thread URL + #/tickets round-trip, same-count identity swap, offline->online, rotation; P2, P3 PASS. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-20 — agent
- **verify lane, round 10:** **independent verify r10:** **Verdict: BROKEN, with two-break on P1** (clean-room, `scripts/independent-verify.mjs --ticket FEAT-171 --files public/app.js,public/styles.css,scripts/verify-feat-171-density.mjs`, MIXED-STATE candidate e21440562966; run `103b7fd8-26e6-41e8-8ad9-1f41e352fcc3`).
    - **Provider:** openai hit its quota window (codex thread `01a15a61-77c5-74e3-a331-51ed066da38f`, INVALID, not recorded). The fallback was a separate-process **anthropic** run: the same provider as the author, so decorrelation is reduced.
    - **Framing:** coverage was mandatory this round: one coverage row per item for P1a–l × {main, thread}, P2 and P3, with any skip listed with its reason. Requirement: `scratch/feat171-verify-r10/req.md`. The verifier got the requirement, the diff, the run command and the fixer's suite. It did not see the fixer's prose.
    - **Fixer suite** (`run-fixer.sh`, run once): 85/85, exit 0.
    - **Verifier's own probes:** `adv-f171.mjs` P1/P2/P3 phone: 103/115, exit 1 (manifest 85f64927b9a9). Desktop compared against a fresh pre-change server: 8/8, exit 0 (manifest 89aba4439c20).
    - **Broke (P1; the sheet is still open after an event that was not a tap):**
      - P1a (main): history.forward to the same session's agent-thread URL opens the thread and the sheet stays open.
      - P1b (thread): history.back from the thread URL to the main URL stays open. P1a and P1b passed via a sheet-row tap and via the crown main button.
      - P1f (main and thread): going to #/tickets and back stays open. Going to another session and back passed.
      - P1l (main and thread): swapping agents A..E for D..I at a count of 5 stays open.
      - P1h (main and thread): setOffline true→false followed by a poll stays open.
      - P1i (main and thread): rotating 390x844↔844x390 stays open, in both directions.
      - The verifier's diagnosis: the mount key (kind|snapScope|session|project|openProject) contains neither the thread nor agent identity, and stripMount is reset only on a phone↔desktop layout change.
    - **Two-break:** the failures come through independent paths (history nav, agent identity, reconnect, rotation), so this counts as two-break.
    - **Held (executed):**
      - P1a/P1b via in-app taps; P1c (main and thread); P1d; P1e; P1f (session round-trip); P1g reload and back-nav; P1j 390→1280→390; P1k double tap and dblclick (consistent).
      - P2 in main and thread, touch and mouse:
        - scrim/Escape: no nav change;
        - Enter and Space reopen the sheet right after an Escape or scrim dismiss;
        - Escape with the sheet closed does its normal job;
        - a link under the scrim is not followed (main view).
      - P3: line 30px; share -4.0/-4.3 points portrait and -8.7 landscape at n=3/4/5/6; font 14px; no overflow at 360, 390 and 844x390; desktop 1280/1024, light/dark, n=0/5: 17 boxes identical to the pre-change client.
    - **Not run or weak (listed by the verifier or this lane):**
      - P2-under link in thread view: no `<a>` renders in the thread transcript.
      - P2-under tool card: rests on the fixer's run only.
      - P2-under composer: the probe point hit the strip, not the scrim, so composer click-through under the scrim is effectively untested.
      - P1g bfcache: restore not confirmed (nav type undefined).
      - P1h: the WS/SSE drop was not confirmed.
      - P1b in main view: not applicable by construction, and not listed in the table.
      - Chromium emulation only.
    - **Decision for the orchestrator:** r6/r7 logged P1l (same-count identity) and P1i (rotation) as "stays open, never opens without a tap": by design, not judged. This round's charter treats them as failures. Either confirm that strict reading (close on any non-tap event) or rescope P1l/P1h/P1i. P1a/P1b history and P1f are breaks under either reading: the sheet carries across a view change.
    - **Artifacts:** run log `scratch/feat171-verify-r10/run-anthropic.log`; full probe output `scratch/cleanroom-record-TVr5gB/85f64927b9a9.out` and `89aba4439c20.out`; kept room `scratch/cleanroom-verify-C4mNM6`.

### 2026-11-29 — worker
- **parked: multi-round BROKEN, needs dedicated lane:** Drain 2026-11-29 finish lane: parked, not worked this round. Latest typed verdict is BROKEN after a multi-round history; the code is committed in the drain's server-core/web-UI commits (afdb2e3/d2dd8b9) with that BROKEN standing, so it blocks pushing origin/main..main. It is beyond a drain's 2-fix-round cap and needs a dedicated lane or design review. Committed bytes can be verified with independent-verify --range (not --ticket, which only sees uncommitted diffs).
