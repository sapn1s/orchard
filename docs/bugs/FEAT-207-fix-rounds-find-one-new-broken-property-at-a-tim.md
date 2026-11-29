```orchard-ticket
{
  "id": "FEAT-207",
  "type": "feature",
  "title": "Fix rounds find one new broken property at a time",
  "summary": "Rework build lanes cost $1,083 in 30 days, nearly half of lane spend. In FEAT-199 and BUG-278 each verify round broke a different property, so the two-break stop never fired. The proposal: give the fixer the accumulated property list up front, and stop serial rounds after three breaks on new properties for one parallel sweep. It caps no rounds.",
  "impact_if_we_wait": "Tickets keep paying one fix round per newly discovered property, an estimated $150 to $350 per 30 days.",
  "current_need": "Draft the Working Agreement text, get a cross-provider refutation of it, then land it and measure rounds per ticket for 30 days.",
  "severity": "medium",
  "area": "methodology/verify loop",
  "reported": "2026-11-19",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-19",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "Build-lane spend after the third round per ticket falls to at most 20% of lane spend",
    "First-pass HOLDS rate reaches at least 35%"
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [],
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

# FEAT-207 — Fix rounds find one new broken property at a time

Plan source: `~/.local/state/claude-station/scratch/orchestration-cost-2026-11-19/PLAN.md` (orchestration-cost planner lane, 2026-11-19). Measurement scripts are in that directory's `plan/`.

## Plan

### B — would capping rounds conflict with WA §I/§N: YES, as proposed. Reshaped.

- WA §N says "Bound it by **harm class, not round number** … the round count so far is not
  evidence of a hard problem". The §I table gives silent-loss changes "until a round returns only
  wording/cosmetics". A cap of "3 BROKEN rounds, then escalate" contradicts both.
- The WA already has a stop: the two-break trigger (same property broken twice through different
  paths → independent design review, non-renewable budget). It was in force for the whole window
  (CHANGELOG 2026-10-07) and **did fire** in FEAT-197 and FEAT-200.
- What it misses is the expensive pattern: FEAT-199 ran ~14 fix rounds and ~25 BROKEN verdicts
  with no two-break, and BUG-278 had 17 rounds. Each round broke a *different* property, one per
  round. No rule catches "a new property every round", and the fixer never receives the
  verifier's property list before it builds.
- So the lever becomes: (1) **property list first**, an accumulating list the fixer must pass
  before hand-back; (2) a **breadth trigger**: three consecutive BROKEN rounds, each on a property
  not on the list, mean the spec is incomplete. Then stop serial rounds and run one parallel
  per-property sweep (§I "parallel attack", already canonical) before the next fix. Neither
  caps rounds, so both are compatible with the harm-class table.


## 4. Lever B — property list first, breadth trigger (no round cap)

- **Class:** plan+review (a process rule; memory rule "recommendations need evidence + refutation"
  requires a cross-provider refute of the text before it lands). **Harm class:** docs-only for the
  edit itself; its effect is on every verify loop, hence the review.
- **Changes:**
  1. `~/projects/methodology/WORKING_AGREEMENT.v4.md` §I, "Every verify charter carries the
     two-break STOP": add **property list first**. Before fix round 1 of any change whose harm
     class has ≥1 round, the plan step or the first verify charter writes the property list,
     with one named attack per property, into the ticket. Each fix charter carries the whole
     list, and the fixer runs every listed attack before hand-back, recording commands and output.
     A verifier that breaks a property not on the list appends it and its attack to the list. The
     next fixer therefore starts with every property found so far, not with orchestrator prose.
  2. Same file §N, next to the two-break trigger: add the **breadth trigger**. Three consecutive
     BROKEN rounds, each on a property not on the list, mean the spec is incomplete, not that the
     code is unlucky. Stop serial fix rounds and commission one parallel per-property attack
     sweep (§I "parallel attack") to surface every remaining break at once. Then run one fix round
     against the full list. Say explicitly that this does not cap rounds and the harm-class table
     still sets how many.
  3. `docs/prompts/patterns/VERIFY.md`: the verify charter template gains "append any new property
     you attacked to the ticket's property list".
  4. Methodology CHANGELOG entry; `npm run sync:methodology`.
- **Proof that nothing broke:** `npm run verify:wa-injected`, `npm run verify:wa-selfmaintain`,
  `node scripts/verify-ticket-writing-contract.mjs`, `npm run gate`. A cross-provider (OpenAI)
  refute of the drafted text, recorded on the ticket, before landing.
- **Proof the saving is real:** a 30-day comparison from typed `verification[]` and lane
  transcripts (dispatch lines give ticket/phase/round). Before: rework build lanes $1,083; build
  lanes after the 3rd per ticket $705 (32% of lane $). The verdict mix was about 3:1 BROKEN to
  HOLDS (REVIEW-fable regex, crude). **Pass:** after-3rd build $ ≤ 20% of lane $ and first-pass
  HOLDS rate ≥ 35%.
- **Risk / failure metric:** longer round-1 charters and fixer self-attack add cost to every
  ticket, including those that would have passed first time. It failed if median $ per ticket
  that needed one build lane rises > 25%, or tickets closed under the new rule reopen.
  Causation is unproven: some late rounds were real scope discovery.
- **Expected:** $150–350/30d, low confidence. The data cannot predict the fall in the BROKEN rate.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-19 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-19 — agent (finding, round 2)
- Not built: premise unmeasured (OpenAI plan review run 01a1f132…, DON'T BUILD as written). Would be
  justified by: a per-ticket count of how many properties were first discovered broken in a verify
  round ≥2 (i.e. not present in the round-1 property list), computed from the typed `verification[]`
  verdicts and lane dispatch lines across the 30-day window. The lever (property-list-first +
  breadth trigger) is only worth its per-ticket cost if that count is routinely ≥1 on expensive
  tickets (the FEAT-199 ~14-round / BUG-278 17-round pattern); measure it before drafting WA text.
