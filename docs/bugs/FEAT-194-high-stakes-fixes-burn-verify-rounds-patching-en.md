```orchard-ticket
{
  "id": "FEAT-194",
  "type": "feature",
  "title": "High-stakes fixes burn verify rounds patching enumerated guards",
  "summary": "High-stakes guard, harness and git-lifecycle fixes routinely take five to seven verify rounds. A study of three tonight and fourteen past tickets found most recorded breaks were doors the verifier hit that the fixer never built for: enumerated designs patched case-by-case, and scope pinned only after building. The Working Agreement already prescribes the cure; nothing operationalises it at dispatch time.",
  "impact_if_we_wait": "Each broken round costs roughly twenty to sixty minutes of dispatch and operator time, and the pattern repeats on every adversarial-surface ticket, so the tax compounds across the whole board.",
  "current_need": "Review a plan to carry the verifier's attack list and a scope decision into the fixer's charter, and to force a structural-or-enumerated answer before building adversarial-surface work, then pilot and measure against matched tickets.",
  "severity": "medium",
  "area": "verification process",
  "reported": "2026-10-25",
  "reported_by": "worker (explore dispatch)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-10-25",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A fix charter for an adversarial-surface ticket carries the same attack list the verifier runs, plus the threat-model scope, so proof covers the verifier's doors.",
    "Sharing the attack list does not narrow the independent verifier: it still hunts new variants, measured by whether new-door breaks keep appearing.",
    "Guard/harness/git-lifecycle work records a 'structural or enumerated?' and 'threat model?' answer before building, surfaced at dispatch, not hard-blocked.",
    "A measured pilot compares total lane-effort against matched enumerated-fix tickets, so the avoidable-rounds claim is tested, not asserted.",
    "The change enforces existing WA doctrine (section N and section I) without editing the Working Agreement."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "FEAT-181",
      "relation": "see_also"
    },
    {
      "id": "FEAT-061",
      "relation": "see_also"
    },
    {
      "id": "BUG-273",
      "relation": "see_also"
    },
    {
      "id": "FEAT-191",
      "relation": "see_also"
    },
    {
      "id": "BUG-276",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "plan+review",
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

# FEAT-194 — High-stakes fixes burn verify rounds patching enumerated guards

## Diagnosis

High-stakes fixes here (guard, verification-harness, git-lifecycle, leak-gate, clean-room containment) routinely absorb 5-7 independent-verify rounds, each a BROKEN verdict costing ~20-60 min of dispatch + operator time. This explore lane classified every recorded BROKEN round on tonight's three tickets and a 14-ticket history sample into: H1 a door named in the VERIFIER's attack brief or an adjudication but absent from the FIXER's charter; H2 a consequence of an ENUMERATED design (denylist / shell-text parser / per-path / per-namespace guard) built then broken one door at a time, with the structural redesign arriving only after a two-break; H3 a property later RESCOPED as out of the threat model; other genuinely unforeseeable.

## Evidence

**Tonight (3 tickets, 12 BROKEN rounds): H1=2, H2=7, H3=3, other=0.**
- BUG-273 (5 rounds then HOLDS): clean-room containment broke via inherited GIT_* env, then PATH-substituted git (enumerated env denylist), and the whole property was ultimately RESCOPED as out-of-threat-model (H3 x2); the fallback classifier broke via stderr-scraping (H2), then via stale meta that was explicitly listed as verifier attack-surface #1 but was not in the fixer's build spec (H1).
- BUG-276 (2 rounds then rescope): a quote-aware command-normaliser broke twice on escaped-quote / backslash / quoted-env-value (H2 x2); the tightening was then RESCOPED to the long-lived HEAD behaviour as N=0 realised harm.
- FEAT-191 (6 rounds, still in verification): a branch-mode guard surface broken door-by-door - hooks bypass, reflog anchor, per-worktree refs enumerated one namespace at a time (H2 x4); one reconcile TOCTOU rescoped (H3); one round (skip-prunable / moved / newline worktrees) named in the brief but not the charter (H1).

**History (14 sampled tickets, each with >=3 IV rounds; ~140 BROKEN rounds): 12-13 of 14 are DOMINANTLY H2.** FEAT-164, FEAT-170, FEAT-190, BUG-225, BUG-244, BUG-236, ARCH-022, BUG-120, BUG-240, BUG-231, BUG-105, BUG-223 all show adversarial surfaces (git-grant push-target resolution, container repo ownership, leak-gate content matching, clean-room strip, shadow-vcs land windows) broken one door at a time, converging on a single-authority / by-construction STRUCTURAL redesign only after repeated 'two-break STOP -> single-authority redesign' events. H3 (rescope / accepted residual) is a common terminal disposition; H1 appears occasionally as a residual self-named but not closed; other is rare. The sample is listed so the coding can be re-checked.

## Cross-provider refutation (OpenAI, run 01a172a3-7b74-7e00-adba-2bf0ebcce90b)

Asked to REFUTE. What SURVIVED: the coding shows H2-labelled failures outnumber H1 tonight; charter omissions (H1) and scope changes (H3) really occurred; upfront scrutiny MERITS TESTING. What did NOT survive as ESTABLISHED claims:
- **H2 as the proven dominant CAUSE.** Its definition bakes in 'redesign came after breaks', so finding that is partly tautological; break sequence does not prove the structural design was available, economical, or sufficient at round 1 - the breaks may have SUPPLIED the requirements that made redesign possible. The >=3-round sample also selects on outcome (excludes fast enumerated passes), and ticket-level dominance is not round-level attribution.
- **The ~40-55% 'avoidable' figure.** No counterfactual identifies which rounds an upfront review would have removed; a rescope changes the success criterion rather than proving the original investigation was waste; net savings must subtract added planning, redesign, false-positive blocks and later verification.
- **'Enforcement gap' as the established explanation.** Needs evidence the doctrine applied, was understood, and was bypassed - ambiguity, thin architecture knowledge or deliberate tradeoffs could explain the same logs; two declared answers can become checkbox compliance.
- **The proposed gate as the smallest/sufficient remedy.** area/code_refs are imperfect risk proxies and plan+review is a label, not architectural quality; sharing attacks risks teaching-to-the-test.

So the classification stands as DESCRIPTIVE evidence (H2 labels outnumber H1; H1 and H3 rounds are real), the causal ranking and the avoidable share are HYPOTHESES to be measured, and the remedy should be the refuter's cheaper, reversible pilot, not a hard dispatch block.

## Recommendation (smallest reversible change, to be reviewed as a plan)

1. **Carry the attack list + scope into the fixer charter (cheap, directly closes the H1 rounds).** When the orchestrator writes a verify charter's attack list for an adversarial-surface ticket, the SAME list and the ticket's threat-model scope go into the FIXER's charter, so the fixer's proof is built against the doors the verifier will try. No new gate - a charter-content change.
2. **Keep the verifier adversarial (guard against the refuter's teaching-to-the-test risk).** Sharing the list must not narrow the independent verifier (§I): it still hunts new variants. Track whether new-door breaks keep appearing as the honest signal of whether the shared list helped or just taught the test.
3. **Prompt the plan-time decision for adversarial surfaces (addresses H2/H3, as a SURFACE not a block).** Reuse the FEAT-181 / round-ceiling-preflight dispatch seam to RAISE at round 1 when a guard/harness/git-lifecycle/leak-gate/containment ticket is dispatched as `fix` rather than `plan+review`, asking for a recorded 'structural or enumerated?' and 'threat model: in/out of scope?' before building. It raises; a human routes (arch-watch contract) - it never hard-blocks.
4. **Pilot and MEASURE, do not mandate.** Run it on new adversarial-surface tickets and compare total lane-effort against matched enumerated-fix tickets, so the dominant-cause and avoidable-share claims are tested, per the refutation. This keeps the change reversible.

## What the Working Agreement already says (this is ENFORCEMENT, not new doctrine)

WA v4 §N already contains 'Review the PLAN, not just the finished code' + 'High-stakes work is dispatched as plan+review', 'Structural before enumerated' ('Enumeration loses by default'), and the RESCOPE / REDESIGN / KEEP-PATCHING options keyed on the stated threat model. §I already says 'if you cannot NAME the attack a round will run before you commission it, do not commission it', and every verify charter already carries the two-break STOP. The doctrine is complete; what is missing is anything that operationalises it at the moment of dispatch and carries the attack list from the verifier side to the fixer side. Do NOT edit the Working Agreement - this ticket proposes tooling/charter mechanics that enforce it.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-25 — worker (explore dispatch)
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-10-25 — worker (plan+review, fixing round 1)

**Hypothesis VERIFIED (code, not faith): the FEAT-181 round-ceiling preflight is a live dispatch-time seam that already sees ticket id, class and round.** `scripts/dispatch.mjs:414-430` calls `preflightRoundCeiling(...)` inside `if (declaration)` on every declared dispatch; the declaration carries `{ticket, phase, round, class}` (dispatch.mjs:271/283), and `declaration.fields.class` is in scope at that call site. It raises advisory stderr via `progress()` and never blocks (arch-watch contract). So Piece 2 can reuse this exact seam. Confirmed the ticket schema has an OPTIONAL_KEYS mechanism (`scripts/lib/ticket-schema.mjs:1259`) that lets a new declared field be added with no migration, and that `scripts/lib/verification-source.mjs:214 ticketVerifications()` is THE canonical verdict reader (record|ledger|legacy-frozen|none) — Piece 3 must read through it, not raw `verification[]`.

**PLAN v2 (after cross-provider review — the review reshaped it materially; v1 and what changed are recorded below).**

1. **Carry the attack BRIEF + threat-model scope into the implementation charter, captured BEFORE round 1.** New OPTIONAL ticket fields `attack_surface` (named doors) + `threat_model {scope_in[], scope_out[]}` via `ticket-schema.mjs` OPTIONAL_KEYS (no migration). Semantics = "known attack brief so far" with explicit amendment precedence (NOT naive append — review hit #6: naive append accumulates contradictions). `scripts/dispatch.mjs` prepends the brief + scope to the task prompt for EVERY implementation lane — `class ∈ {fix, plan+review, arch}`, not only `fix` (review hit #6: restricting to `fix` excludes the plan+review lane Piece 2 steers toward) — exactly as it already prepends the declaration line (dispatch.mjs:287). One CONVENTIONS rule documents the field; enforcement is the auto-injection. **The injected context is FROZEN per dispatch and linked to the candidate+verdict** so measurement can later establish what the fixer actually received (review hit #3). Fixer is asked to show evidence against each known door before handoff.
2. **Keep the verifier independent — measured directly, not inferred.** The independent verifier writes its own attack plan BEFORE reading the shared brief, then reconciles, and keeps a SEPARATE exploration budget. Independence is evidenced by attempted exploration (hypotheses, variants tested, budget) — NOT by "new-door breaks keep appearing" (review hit #2: a structural fix that closes a family and a narrowed verifier produce the IDENTICAL no-new-break signal, so that signal is void).
3. **Piece-2 RAISE is DESIGNED but SEQUENCED SECOND, gated on Piece 1 proving useful** (review's strongest process point #6 + its cheaper-pilot recommendation). Design when shipped: reuse the live FEAT-181 preflight seam (`round-ceiling-preflight.mjs` + the dispatch.mjs:414 block) with a sibling advisory check; fires when `round<=1 AND class ∈ {fix,trivial} AND` adversarial-surface by a DECLARED FACT — primary the optional `adversarial_surface` field, secondary a code_ref match against an enumerated path allowlist (agent-git-policy, git-shim, git.ts, leak-gate*, cleanroom*, container*, lifecycle*, branch-*); never prose heuristics. Advisory only. Acknowledged NOT a security control: omitting the declaration, relabelling round 2, or leaving the field unset all evade it (review hit #5) — it is a nudge, so measure warnings-per-eligible-dispatch, repeats, and whether they CHANGE a decision, with the noise threshold fixed up front; `adversarial_surface:false` overrides a path match.
4. **Measurement (Piece 3) through the canonical reader, over a fixed window, reporting trajectories not a median-of-5.** `ticketVerifications()` (verification-source.mjs:214), not raw arrays (review hit #4). Distinguish three quantities — recorded-verdict count vs candidate iterations vs total lane effort — and reconcile a sample against dispatch history before trusting the count (BROKEN entries ≠ sequential repair rounds: parallel lanes, aborted/unrecorded runs). Cohort = a fixed eligibility WINDOW of adversarial-surface tickets reaching a terminal state (fast, unfinished AND rescoped included), reporting individual trajectories + scope changes + total effort; the 14-ticket history sample stays DESCRIPTIVE context only (it is selected-on-outcome, ≥3 rounds — review hit #1) and the FEAT-193 journey-defect tickets are dropped from the causal baseline (different task type). First 5 tickets = feasibility check, not a causal verdict. H1 attribution audited against the frozen injected context + candidate diff, allowing "unknown" and overlapping H1∩H2; historical missing-field data is never coded "not H1".

**Metric + falsifier.** Primary metric: over the pilot window, with frozen-context evidence, the share of verifier breaks attributable to doors that WERE in the delivered brief ("built-but-missed"), plus fixer handoff coverage (evidence-against-each-known-door present at handoff). FALSIFIER: that built-but-missed share does not fall AND handoff coverage does not rise vs the descriptive baseline → the handoff is not working → revert. Teaching-to-the-test falsifier (separate): the verifier's pre-brief independent exploration budget/variety collapses → revert. Re-measure trigger: after 5 new adversarial-surface tickets reach a terminal state, or a 3-week window, whichever first (feasibility gate before any causal claim).

**Cross-provider review — OpenAI, run `01a172a8-e0d2-7b20-a79f-d7103761fe92` (transcript …/openai/…/01a172a8-e0d2-7b20-a79f-d7103761fe92.jsonl). Verdict: would REJECT v1 as an effectiveness experiment — the mechanism is worth trying but v1's measurements could report improvement without better fixes (and revert when fixes improve).** What the review KILLED or CHANGED in v1:
  - KILLED v1's teaching-to-the-test detector ("track whether new-door breaks keep appearing"): a structural family-closing fix and a narrowed verifier give the identical no-new-break signal. Replaced by measuring the verifier's independent exploration directly + a pre-brief attack plan (Piece 2 above).
  - KILLED v1's "first HOLDS over a median of 5 fast-finishers vs the 14-ticket sample" comparison: the baseline is selected-on-outcome and 5 HOLDS favours fast finishers; first-HOLDS ignores later refutation; rescope lowers rounds without improving the property; more planning cuts rounds but raises total effort. Replaced by a fixed-window cohort incl. unfinished/rescoped, reporting trajectories + total effort, 5 as feasibility only.
  - CHANGED the carrier: v1 accumulated an after-the-fact `attack_surface` the verifier appends; a list of doors "already tried" arrives too late to prevent the FIRST charter omission. Now the brief is captured before round 1 and injected into fix AND plan+review AND arch lanes, with frozen per-dispatch context so H1 is auditable (v1 redefined H1 in a way notes cannot recover: a note can't establish what the fixer received/implemented/tested).
  - CHANGED metric plumbing to the canonical `ticketVerifications()` reader and forced reconciliation of verdict-count vs candidate-iteration vs effort.
  - SEQUENCED Piece 2 (the raise) after Piece 1 proves useful, per the review's "defer the warning and taxonomy until the handoff proves useful" cheaper pilot — Piece 1 IS essentially that cheaper pilot.
  What SURVIVED: carrying a ticket-linked attack brief + prior BROKEN evidence into the implementation charter and saving the delivered context; asking the fixer for evidence against each known door; giving the verifier a separate exploration budget. Review self-limits: inspected source + history only; did not replay the classifier or reconcile the full cohort, so noise rates and historical completeness remain unverified — the pilot's feasibility phase must establish them.

**DECISION FOR THE ORCHESTRATOR:** the charter asked for three pieces shipped together; the review argues (and this plan adopts) shipping Piece 1 + the independence guard FIRST and gating the Piece-2 raise on Piece 1 proving useful. Confirm that sequencing, or override to ship Piece 2 in the first wave. No code was written; no git writes. This is a dispatch-governance + charter-mechanics change (regression-prone files: dispatch.mjs, ticket-schema.mjs) — an independent clean-room verify is warranted when it is built.

### 2026-10-25 — worker (fix, fixing round 1) — BUILD BLOCKED on a forbidden file; design proven; baseline recorded

**Hypothesis (plan is a go): HOLDS in design, but the BUILD IS BLOCKED.** PLAN v2 is coherent and its enforcement seams are exactly where the prior round located them — and that is the problem. Both enforcement pieces live in `scripts/dispatch.mjs`: Piece 1 prepends the attack brief + threat-model scope to the task prompt at the `dispatch.mjs:287` declaration-prepend pattern; Piece 2's raise reuses the `dispatch.mjs:414` preflight seam. My dispatch charter forbids touching `scripts/dispatch.mjs` (owned by FEAT-191/BUG-273/BUG-240/BUG-276) and instructs STOP-and-report if the plan requires it. It does. Additionally the whole tree is a dense mixed state of ~80 uncommitted files from the concurrent lanes — `scripts/dispatch.mjs`, `scripts/lib/verification-source.mjs`, `scripts/lib/ticket-schema.mjs` and `docs/CONVENTIONS.md` are all ` M` right now — so editing the schema/conventions shared files would stack this ticket's hunks onto other lanes' in-flight work and race their index (my standing no-concurrent-in-place-mutation rule). Nothing fires without the dispatch.mjs wire-up, so building only the standalone modules + schema fields would leave dead code tangled into that mixed tree. I therefore built nothing into the tree and left it unchanged.

**What WAS proven (design feasibility against REAL artifacts, throwaway `/tmp/feat194_demo.mjs`, not committed).** The Piece-2 raise predicate `round<=1 AND class∈{fix,trivial} AND adversarial-surface(declared fact)` was run against the real ticket records:
- MUST-FAIL baseline (synthesized pre-change state — no raise exists): BUG-273 r1/fix surfaces NOTHING (this is the H1 gap the piece targets).
- POSITIVE: real `BUG-273` r1 class=fix (area "Independent verification harness") RAISES — both via a declared `adversarial_surface:true` and via a code_ref path match on `scripts/independent-verify.mjs`.
- NEGATIVE: real `BUG-265` r1 class=fix (area "composer / client event handling", code_refs public/app.js, agent-bridge.ts, events.ts) does NOT raise.
- GATES: `adversarial_surface:false` suppresses a path match; round=3 does not raise; class=plan+review does not raise. All as the charter predicted ("BUG-273 r1 fix should raise; an ordinary UI fix should not").

**DESIGN CORRECTION found while proving it (for whoever builds Piece 2):** the plan's sample path allowlist (`agent-git-policy, git-shim, git.ts, leak-gate*, cleanroom*, container*, lifecycle*, branch-*`) does NOT literally cover the BUG-273 exemplar's code_ref path `scripts/independent-verify.mjs`. So with today's data BUG-273 raises ONLY via the primary declared `adversarial_surface` field — the secondary path fallback misses it. The allowlist must add the IV/clean-room-harness paths (`independent-verify`, `git-write-policy`) or the exemplar silently fails the fallback. Proof used that corrected allowlist.

**MEASUREMENT BASELINE (recorded per charter; descriptive, pre-change).** From this ticket's Evidence, tonight's cohort = 3 tickets / 12 BROKEN rounds classed H1=2, H2=7, H3=3, other=0.
- Built-but-missed share (primary metric) baseline = **0** delivered briefs existed, so 0 breaks were against a delivered door; the handoff targets the **H1 = 2/12 ≈ 17%** charter-omission rounds.
- Fixer handoff coverage (evidence-against-each-known-door present at handoff) baseline = **0** (the mechanism did not exist tonight).
- The 14-ticket history sample stays DESCRIPTIVE only (selected-on-outcome, ≥3 rounds); FEAT-193 journey-defect tickets excluded from the causal baseline.
- **Re-measure trigger:** after 5 NEW adversarial-surface tickets reach a terminal state, OR a 3-week window (by ~2026-11-15), whichever first; the first 5 are a feasibility check, not a causal verdict. FALSIFIER unchanged from PLAN v2: built-but-missed share does not fall AND handoff coverage does not rise → revert; and the verifier's pre-brief independent-exploration budget/variety collapsing → revert (teaching-to-the-test).

**DECISION OWED BY THE ORCHESTRATOR (two items):** (1) the PLAN v2 sequencing confirm/override is still unanswered from the prior entry; (2) NEW — grant/route the `scripts/dispatch.mjs` edit. Options: (a) reassign the FEAT-194 wire-up (schema fields in ticket-schema.mjs + the ~3-line dispatch.mjs prepend + the sibling raise module wired at :414) to the lane that OWNS dispatch.mjs, to land after its current work, avoiding the index race; or (b) grant this ticket dispatch.mjs in an ISOLATED WORKTREE once the owner lanes' dispatch.mjs edits have landed to main (a worktree off the current dirty HEAD would miss their uncommitted changes and wire against stale code). No git writes performed; tree left unchanged. An independent clean-room verify remains warranted when it is built (regression-prone: dispatch.mjs, ticket-schema.mjs).
