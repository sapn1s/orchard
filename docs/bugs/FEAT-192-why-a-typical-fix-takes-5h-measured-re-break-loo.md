```orchard-ticket
{
  "id": "FEAT-192",
  "type": "feature",
  "title": "why a typical fix takes ~5h, measured: re-break loop vs idle",
  "summary": "A measurement study (42 recent closed tickets, 230 verify verdicts) of why an Orchard fix takes ~5h wall-clock. Finding: wall-clock is idle-dominated (6.4:1 idle:active fleet-wide), while active agent-work is dominated by the serial fix<->verify re-break loop (median 4 verify rounds, 69% BROKEN, 26% reopen after HOLDS). Ranks the orchestrator hypotheses and proposes three A/B-testable changes.",
  "impact_if_we_wait": "Fixes keep spending active hours in avoidable re-fix/re-verify rounds and operators keep reading ~5h wall-clock as per-ticket slowness when it is mostly schedulable idle; without the measured ranking the pipeline is tuned by anecdote.",
  "current_need": "Review the ranking and decide whether to A/B test recommendation A (front-loaded property enumeration) first, measuring total agent-hours not round count.",
  "severity": "medium",
  "area": "process / verification pipeline",
  "reported": "2026-10-24",
  "reported_by": "explore lane (finding)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-10-24",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "An A/B test of recommendation A measures total agent-hours and elapsed time per ticket (not round count) and shows median verify-rounds falling from 4.",
    "Reopen-after-HOLDS rate is tracked per release window and falls from the measured 26% once HOLDS is gated on a real-artifact end-to-end run.",
    "Verify rounds citing untangle/mixed-state/candidate-freeze or INVALID-from-git-init fall toward 0 after ticket-branch mode plus a clean-room git-init fix."
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "docs-only",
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

# FEAT-192 — why a typical fix takes ~5h, measured: re-break loop vs idle

## What was asked
Why does a typical Orchard bug fix take ~5h of wall-clock, and is it avoidable? Answered with measurements across history, not anecdote.

## Method
Source of truth = each ticket's typed `verification[]` records (verdict + recorded_at timestamps + notes) and `reported` date, parsed from the `orchard-ticket` block; plus the fleet roll-up from `scripts/cost-collect.mjs` (idle vs active, phases, dispatch occupancy). Sample = the 42 most-recently-closed tickets that reached a HOLDS (BUG-091 .. BUG-272, 2026-08-14 .. 2026-10-24). 230 verify verdicts in that window. Closed-only sampling is a known survivorship bias (stalled tickets excluded) — stated, not hidden.

## Headline numbers
- verify rounds/ticket: median 4, p90 10, max 24 (FEAT-164). 83% of tickets need >1 verify round.
- Of 230 verify verdicts: 159 BROKEN (69%), 61 HOLDS (27%), 10 INVALID (4.3%).
- 57 of 117 noted BROKEN rounds cite a NEW/additional defect (verifier finds one more hole, back to fixing, repeat).
- 11/42 (26%) got a HOLDS that was LATER followed by a BROKEN/INVALID in the same ticket.
- Gap between consecutive verify rounds: median 0.41h (~25 min); 166/188 gaps <6h. Latency per round is low; the cost is the NUMBER of rounds.
- filed -> first verify verdict: median 17.1h (mostly idle/queue). verify-loop span first->final HOLDS: median 4.7h.
- Fleet-wide (cost-collect): active 446h vs idle 2853h = 6.4:1. INVALID notes are overwhelmingly harness/citation artifacts (clean room blocks `git init`, BUG-203; verdict-contract citation format), not product defects.
- "openai quota -> same-provider fallback" appears in 17/42 tickets (40%), degrading verifier independence.

## Hypotheses ranked by measured impact
The ~5h WALL-CLOCK is idle-dominated (6.4:1 idle:active fleet-wide; filed->first-verify median 17.1h is mostly queue/dispatch/human wait). The ACTIVE agent-work per ticket is dominated by the fix<->verify re-break loop.

1. H4+H2 (merged) — serial fix<->verify re-break loop is the top ACTIVE-work driver. 69% of verdicts BROKEN; median 4 rounds; 83% >1 round; 57/117 noted BROKENs cite a NEW defect; 26% reopen even after a HOLDS. The verifier attacks one property per round and the fixer patches point defects, so holes surface one per round. H2 (fixtures not the real flow) and H4 (serial full-scope rounds) are the same phenomenon seen from two angles.
2. H5 — mixed dirty-tree / candidate-freeze + clean-room git-init block + docker setup. Real but moderate: untangle/mixed-state in ~2 tickets by note, docker/sandbox friction in 7, git-init INVALID in ~4 (BUG-146, BUG-268, FEAT-163). The BUG-255 untangle saga is the worst case.
3. NEW cause (not in the hypotheses) — IDLE / queueing / quota-wait / human-and-orchestrator latency dominates WALL-CLOCK. 6.4:1 idle:active. This is the honest answer to "why 5 hours": most of it is waiting, not compute — though async occupancy (80.3%, 1.12x parallelism) means much of that wait overlaps other tickets' work, so it is not all pure waste.
4. H1 (INVALID harness friction) — REFUTED as a large driver. Only 4.3% of rounds. Each INVALID wastes a round-trip but they are rare.
5. H3 (lanes stop to ask) — WEAK. 11/42 logs show an orchestrator round-trip, but decision_history records only 2 agent-owned vs 6 user decisions, and most round-trips are legitimate two-break design forks, not decisions a lane could own.

## Recommendations (top 3), with arithmetic and a failure metric
Every hours-saved figure is a HYPOTHESIS to A/B test, not a measured result (see refutation). Measure total agent-hours AND elapsed time, not round count (round count is gameable by batching).

A. Front-load adversarial PROPERTY ENUMERATION before the first fix: a one-shot attack-surface pass enumerates the full property/edge set; the fixer builds against ALL of them; the first verify runs the whole battery (parallel per-property) instead of discovering properties one per round. Est: cut median verify rounds 4->2 ~ 1.5h/ticket (2 rounds x ~0.75h combined verify+refix; the 0.75h is an assumption, not measured). Failure metric: median verify-rounds stays >=4, OR BROKEN-share stays ~69%, OR total agent-hours/ticket does not fall (i.e. the rounds merely relocated earlier).

B. Gate HOLDS on a REAL-artifact end-to-end run (real browser click-path over a busy-state fixture; real transcript truncated at several points; real store) rather than a self-authored fixture. Est: ~0.5h/ticket amortized (0.26 reopens/ticket x ~2h/reopen; the 2h is unmeasured). Failure metric: reopen-after-HOLDS rate stays ~26%. Backfire risk: flaky/expensive E2E infra, and one "real" path breeding false confidence.

C. Adopt FEAT-191 ticket-branch mode (clean per-ticket commit candidate, no untangle/mixed freeze) + fix the clean room to allow `git init` (BUG-203). Est: ~0.3-0.5h/ticket amortized. Failure metric: verify rounds citing untangle/mixed-state/candidate-freeze or INVALID-from-git-init do not fall toward 0, OR branch drift/merge-conflict setup hours rise to match.

## Cross-provider refutation (openai, run 01a16fc8-abdf-78c0-8d49-063fcc76c1b1)
What SURVIVED:
- Causal ranking is directionally plausible; A/B/C are reasonable directions.
- The reframe that WALL-CLOCK is idle-dominated survived and was reinforced: the refuter independently flagged that the 22 gaps >=6h contribute >=132 ticket-hours (~3.1h/ticket averaged) and that queueing/quota/human delay/long-tail setup is the likely wall-clock dominator — matching the 6.4:1 fleet idle:active ratio.
What did NOT survive / was downgraded:
- The 2.5-3h/ticket figure for cause 1 is NOT established. Median gap x rounds = 3 x 0.41h = 1.23h active between rounds; the 0.75h/round in fix A is unsupported. All hours-saved numbers are hypotheses.
- "NEW defect" in a BROKEN note does not prove an upfront pass would have caught it (fix A may merely relocate discovery, same total work). 42/159 BROKENs have no note at all.
- Reopen-after-HOLDS does not prove fixture failure — candidate change, scope expansion, or harness failure are alternative explanations; classify before attributing to fix B.
- Low INVALID frequency does not by itself imply low TIME cost (duration not attributed).
- Same-provider fallback may be a MARKER of congestion, not a cause of weaker verification.
- Round count and BROKEN-share are manipulable by batching; the honest success metric is total agent-hours/cost + blinded final quality, measured by randomizing A/B/C across comparable tickets.

## Bottom line
Avoidable? Partly. The active-work waste is real and concentrated in the fix<->verify re-break loop (recommendation A, to be A/B tested on agent-hours not rounds). But most of the ~5h WALL-CLOCK is idle/queue/latency that overlaps other work, so compressing it buys less wall-clock than it looks and is better treated as a scheduling/throughput question than a per-ticket-speed one.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-24 — explore lane (finding)
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-10-24 — explore lane (finding, round 2)
- **idle breakdown — who/what the 2853h was waiting on:** Broke down the idle figure by RE-DERIVING per-lane inter-turn idle from live transcripts (same method cost-collect uses: inter-turn gap >5min, minus any portion overlapping an outstanding dispatch interval — pairDispatches waits, merged — so the sum reconciles to cost-collect's idle_gap line). Then classified each idle gap. Live total 4154.3h over 2357 lanes / 2547 gaps vs the ledger's 2853.26h / 2122 lanes: the gap is live-vs-snapshot (~235 more lanes accrued Oct24->25; --report-only reads the older ledger). Proportions below hold regardless. Caveat: FEAT-192's "across 42 tickets" framing is loose — 2853h is FLEET-wide per-lane idle, not the 42-ticket verify sample.

  BUCKETS (live hours / N dominant gaps / median whole-gap size; boundary = how detected):
  - (a) waiting on user / session parked: 3360.9h (80.9%). = overnight 1756.6h (N=940, med 0.16h; gap-ms whose LOCAL time Europe/Riga falls in 22:00-08:00, 5-min integration) + daytime orchestrator-park 1604.3h (N=702, med 0.15h; daytime portion of ORCHESTRATOR-lane gaps — nothing dispatched and not acting, dispatch-waits already removed => waiting on the human).
  - (e) lane alive but stalled mid-work: 769.1h (18.5%), N=1425 day gaps, med ~0.16h. Daytime portion of non-orchestrator (worker/subagent/process) gaps not matching the above. ALL mid-lane (0h finished-but-open) — i.e. a worker produced a turn, went idle in daytime, then produced another. Much is likely machine-suspend.
  - (b) orchestrator notice latency (finished lane -> next dispatch): 23.9h (0.6%), N=23, med 0.16h. Tiny BY CONSTRUCTION: dispatch->completion wait is already carved to blocked_on_lane (BUG-175); this residual is only the sliver after a completion-notification turn before the next dispatch. Detected: END turn text matches completion/task-notification pattern.
  - (c) provider quota/rate-limit: 0.3h (~0%), N=4. Negligible — the CLI auto-retries overloads in seconds. A naive quota regex first reported 1271h then 183h; inspection showed the 183h was ONE 313h gap (a ~13-day parked orchestrator session) whose bounding digest prose merely contained "rate_limit". Tightened to real tokens (overloaded_error|rate_limit_error|"usage limit, resets"|...) AND gap<6h; that reclassified it to (a).
  - (d) filed-but-never-scheduled backlog: STRUCTURALLY 0 in this measure. Per-lane idle cannot see time before a ticket's first lane exists. Backlog lives in the ticket-level filed->first-verify median 17.1h, NOT in the 2853h. Flagged as a measurement gap: the two idle numbers are different axes and should not be added.
  - other: 0h.

  SHAPE (the real story): idle is long-tail park-dominated, not many small latencies. By gap size: <30m 295.0h/N=2144; 30m-6h 564.6h/N=269; 6h-24h 1264.1h/N=108; >24h 2030.6h/N=26. So 79% of idle (3294h) comes from just 134 gaps >6h — overnight and multi-day sessions left open. This reinforces FEAT-192's reframe: most "idle" overlaps nothing and costs no compute; it is the operator asleep / away with a session open, better treated as a scheduling/accounting question than per-ticket slowness.

  TOP TWO BUCKETS + cheapest mechanism (HYPOTHESES, evidence = the breakdown above; no refutation pass yet):
  1. (a) 3360.9h. Mechanism: standing-authorization AUTONOMOUS NEXT-ROUND DISPATCH — when the orchestrator has no outstanding lane and ready-to-advance work exists, auto-dispatch the next fix/verify round instead of blocking for the user's next turn. (NB the dispatch's own example "auto-dispatch next round when a lane finishes" actually attacks bucket (a), not (b): the finished-lane wait is already in blocked_on_lane; the measured idle lever is the orchestrator's OWN parked time.) For the 1756h overnight share: either extend autonomy overnight, OR accept it as non-schedulable human-presence time and EXCLUDE 22:00-08:00 gaps from the idle:active ratio (recomputes 6.4:1 sharply downward). Falsifiable: daytime orchestrator-park idle (1604h/702 gaps) and count of >30m daytime orchestrator gaps fall >=X% with NO rise in reverted/bad-dispatch agent-hours; overnight tickets-advanced rises from ~0 if overnight autonomy on. Refuted if daytime orchestrator idle does not fall, or falls but reverted-work hours rise to match.
  2. (e) 769.1h. Mechanism: lane liveness/heartbeat + reap — detect a nominally-active worker idle >Nmin and resume-ping or close+re-dispatch rather than let it sit; AND mark machine-suspend spans so they are excluded rather than counted as pipeline idle. Falsifiable: count and summed hours of mid-lane worker gaps >30m fall after heartbeat/reap, with ~0 false-kills of legitimately long tool calls. Refuted if the gaps persist (confirming machine-suspend, not actionable stalls) — in which case reclassify (e) as non-schedulable.

  Method is auditable and read-only (scratch script, no repo/board writes beyond this log). Survivorship/other FEAT-192 caveats carry over.
