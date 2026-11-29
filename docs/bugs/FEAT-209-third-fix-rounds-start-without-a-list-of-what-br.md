```orchard-ticket
{
  "id": "FEAT-209",
  "type": "feature",
  "title": "Third fix rounds start without a list of what broke before",
  "summary": "After a fix fails verification twice, the next fixer starts without one list of everything that broke, so it patches one more door per round. Two thirds of repeat breaks hit a property already on the list through a new input. The 14-day experiment makes verification refuse to run until the fixer writes that list, grouped by property.",
  "impact_if_we_wait": "Tickets past their second failed verification keep costing about $81 and five more failures each in the following week.",
  "current_need": "Nothing: not built. Revisit only after an offline test against historic fix charters shows an effect.",
  "severity": "medium",
  "area": "methodology/verify loop",
  "reported": "2026-11-20",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "not_a_bug",
  "human_action": "none",
  "updated": "2026-11-20",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "Failures after the second, per enrolled ticket, fall at least 15% from 5.0 within seven days",
    "Spend per enrolled ticket in the following week falls at least 15% from $80.9",
    "No ticket stalls over a day on a refusal its lane cannot satisfy"
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [],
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

# FEAT-209 — Third fix rounds start without a list of what broke before

Plan source: `~/.local/state/claude-station/scratch/optimisation-effects-2026-11-20/PLAN-EXPERIMENTS.md` (planner lane, 2026-11-20; evidence REPORT.md, FABLE-PROPOSALS.md, OPENAI-PROPOSALS.md, SECOND-RATER.md in the same directory). Baseline and re-measure script: `experiments-baseline.mjs` there.

Related, not linked: FEAT-194 and FEAT-207 overlap this experiment; FEAT-191 holds uncommitted hunks in the same files (build after it lands).

## Plan

### 0. Findings that changed the plan (read first)

1. **BROKEN per closure is partly mechanical under E1.** E1 moves UNREACHABLE findings out of BROKEN by
   definition, so a lower BROKEN count proves only that the relabelling happened. E1's efficacy metric is
   therefore **$ and fix lanes per enrolled ticket**. BROKEN per closure is kept as an engagement and safety
   metric, next to "findings per closure including residuals".
2. **No "fix-dispatch record" exists in board-tool to refuse.** Fix lanes are Task subagents, declared only
   by the charter's `Dispatch:` line, and a round-3 fixer is often a *continued* lane (FEAT-062) that no
   dispatch hook sees. A PreToolUse gate in `claude-runtime.ts` would miss continuations and Codex, and it
   needs a service restart. The one chokepoint every round passes through is **`independent-verify.mjs
   --ticket`**, which appears in about 2,600 of about 3,000 harness mentions in the last 30 days of
   transcripts (rough count). It goes live without a restart. So E2 enforces the rule there: no verify of
   a ticket that has two or more BROKEN verdicts until a complete packet is on the ticket.
3. **A reachability label set by the fixer would be the false proof the brief forbids.** Today `board-tool
   verified --verdict` trusts whatever verdict the lane types. E1 removes that freedom: the verdict and
   residuals are **derived from the harness's composed verdict file**. The fixer has no writer path for
   residuals at all.
4. **File collision.** FEAT-191 has uncommitted hunks in `independent-verify.mjs`, `board-tool.mjs`,
   `verification-source.mjs` and `ticket-schema.mjs`, and E1 and E2 both touch the same four files.
   Serialize: FEAT-191 lands → E1 → E2. Otherwise each needs its own worktree (WA §I/§J).
5. **E2 is probably underpowered at 14 days.** Over 2026-11-06..19 only 3 tickets reached a 2nd BROKEN
   with 7 days of follow-up. E1 will shrink that cohort further, because UNREACHABLE breaks stop counting.
   The 12-04 read of E2 is an engagement read. The decision read is 12-18, after one extension.
6. **Overlap with existing tickets.** FEAT-194 (threat-model scope at dispatch, not hard-blocked) and
   FEAT-207 (accumulated property list for the fixer) overlap E1 and E2. Both are open and unbuilt. E1 and
   E2 are the measured, enforced versions. Close or re-scope 194/207 against the results; do not build them
   in parallel.

### 1. Baselines (computed 2026-11-20 from real data)

Command (transcripts through 2026-11-19 via `extract.mjs`, run 01:49 today; board read live through
`ticketVerifications`, the repo's one verification reader):

```
cd ~/.local/state/claude-station/scratch/optimisation-effects-2026-11-20
node --max-old-space-size=8000 experiments-baseline.mjs --as-of 2026-11-20 --days 14 --follow 7 --json > baseline-14d-f7.json
node --max-old-space-size=8000 experiments-baseline.mjs --as-of 2026-11-20 --days 30 --follow 7 --json > baseline-30d-f7.json
node --max-old-space-size=8000 experiments-baseline.mjs --as-of 2026-11-20 --days 30 --follow 14 --json > baseline-30d-f14.json
```

Cross-check: the 30-day run reproduces FABLE-PROPOSALS' 143 BROKEN / 30 closures = 4.77 exactly.

| metric | 14 d (11-06..19) | 30 d (10-21..11-19) |
|---|---|---|
| BROKEN verdicts / closures | 37 / 12 = **3.08** | 143 / 30 = **4.77** |
| post-HOLDS BROKEN share (BROKEN on a ticket that already had a HOLDS) | 10/37 = **27%** | 49/143 = **34%** |
| E1 enrolled (≥1 typed verdict in window) | 14 | 35 |
| E1 attributed $ per enrolled ticket (mean / median) | **$43.3** / $15 | **$64.7** / $24 |
| E1 fix lanes (`phase=fixing`) per enrolled ticket | 2.07 | 3.97 |
| E2 cohort (2nd BROKEN in window, 7 d follow-up) | 3 | 15 |
| E2 $ per enrolled, 7 d after the 2nd BROKEN (mean / median) | $90.1 / $99 | **$80.9** / $51 |
| E2 BROKEN after the 2nd, per enrolled (7 d) | 2.67 | **5.00** |
| E2 fix lanes per enrolled (7 d) | 3.67 | 4.47 |
| E2 resolved (standing HOLDS) within 7 d | 1/3 | **7/15 (47%)** |
| E2, 14 d follow-up (30 d window, n=12): $ / BROKEN after / resolved | — | $83.7 / 6.25 / 6 of 12 |
| lanes on tickets already ≥2 BROKEN: with `Dispatch:` line / `phase=fixing` | 41: 38 / 21 | 169: 164 / 93 |

Definitions:
- **$** is Claude-side only (rows.json): lane + clean-room + orchestrator sessions, attributed to the first
  ticket id in the description or first prompt (REPORT.md rule).
- **OpenAI verifier spend is not included.** Codex tokens are not in the transcripts.
- **Closures and closedOn** follow REPORT.md's rule.
- Outputs are saved as `baseline-*.json`. Input hashes (sha256, first 16 hex): rows.json `ce295492b81fc5c3`,
  meta.json `418f0e28b2973b87`.

**Re-measure on 2026-12-04.** Run it in a copy, so this directory's evidence is not overwritten:

```
cp -r ~/.local/state/claude-station/scratch/optimisation-effects-2026-11-20 ~/.local/state/claude-station/scratch/experiments-2026-12-04
cd ~/.local/state/claude-station/scratch/experiments-2026-12-04
node --max-old-space-size=8000 extract.mjs
node --max-old-space-size=8000 experiments-baseline.mjs --as-of 2026-12-04 --days 14 --follow 7 --json > post-14d-f7.json
```

- If go-live (G) is later than 11-20, use `--days <12-04 minus G>` and label the read as partial.
- The extension read is on 2026-12-18 (`--as-of 2026-12-18 --days 28 --follow 7`), compared with the
  30-day baseline.
- The script also reports the post-go-live engagement fields, which read 0 at baseline:
  - `residuals_recorded`
  - `residual_reopens`
  - `unreachable_finding_share`
  - `entries_with_reach_tags`
  - `failure_packets_written`

### 3. E2 — consolidated failure packet after the 2nd BROKEN (FEAT-209)

**Hypothesis (verify FIRST).** 66% of loop BROKENs are a new input or entry point for an already-listed
property (SECOND-RATER class (b)). A fixer who never sees all prior breaks together, grouped by property,
patches one door per round. Writing the packet before round 3 forces the §N structural-vs-enumerated
question while the full door list is visible. **If the first enrolled packets show the breaks were already
grouped in the fix charters, stop: the packet adds nothing.**

#### Packet (typed, on the ticket)

- **Storage.** Optional record key `failure_packets[]` (append-only; added to `OPTIONAL_KEYS`). Each packet:
  ```
  { written_at, author, covers_runs: [run_id…],
    properties: [{ property, listed_before: bool,
                   entry_points: [{ run_id, via }],
                   design: "structural"|"enumerated", chokepoint: <line|null>,
                   decision: "single-fix"|"redesign"|"rescope"|"keep-patching",
                   budget_rounds?: int, residual_owner?: string, why }],
    regression_checks: ["<command re-running every prior BROKEN case>"] }
  ```
- **Writer.** New verb `board-tool packet --id T --file packet.json --author …`. It validates through
  `scripts/lib/failure-packet.mjs packetProblems` and refuses if any rule fails:
  - `covers_runs` must equal the set of every BROKEN run on the ticket, read through `ticketVerifications`
    (so reopened residuals count and E1 residual-only HOLDS do not);
  - every covered run appears in ≥1 entry point;
  - a property with ≥2 distinct entry points cannot be `single-fix`: the two-break trigger → §N choice;
  - `enumerated` + `keep-patching` needs `budget_rounds` and `residual_owner`;
  - `regression_checks` must be non-empty.
- **One reader.** `failure-packet.mjs packetStatus(boardDir, id)` returns `{ required, ok, missingRuns,
  latest }`. "Required" means ≥2 BROKEN entries. "ok" means the latest packet covers every BROKEN run.
  Both the gate and `board-status.mjs` call it.

#### Enforcement (structural)

- **`scripts/independent-verify.mjs`.** Pre-flight check, before the room is built, for `--ticket`,
  `--candidate` and branch mode:
  - `packetStatus.required && !ok` → exit 2 with an agent-fixable message: *"T has N BROKEN verdicts; no
    failure packet covers runs X, Y. Write one: node scripts/board-tool.mjs packet --id T --file …"*.
  - On a clean candidate, the packet's `written_at` must also precede the candidate's `frozenAt`; on a
    branch tip, it must precede the tip's commit time. This rejects a packet written after the fix.
  - A new BROKEN after the packet re-arms the gate, because the packet no longer covers every run.
- **Off switch.** `ORCHARD_PACKET_GATE=0`, logged on every use.
- **Known gaps (counted, not hidden):**
  - legacy prose tickets have no record, so the gate is inert there;
  - `--range` / `--working-tree` runs carry no ticket;
  - mixed-state freezes are created at verify time, so ordering is unenforced there.
- **Prose.** WA §N, canonical in methodology: "before fix round 3 the fixer writes the failure packet; the
  harness refuses to verify without it". FEAT-207's property-list idea folds into this.

#### Tests (new `scripts/verify-feat-209-failure-packet.mjs`)

Must-FAIL on HEAD:
1. A fixture ticket with 2 BROKEN and no packet → `independent-verify --ticket` exits 2 with the
   message. HEAD proceeds.
2. A packet missing one BROKEN run → `board-tool packet` is refused.
3. A property with 2 entry points marked `single-fix` → refused.
4. A packet `written_at` later than the candidate `frozenAt` → the verify is refused.

Must-hold:

5. A ticket with ≤1 BROKEN → prompt and verdict path byte-identical to HEAD (`--print-prompt` diff is empty).
6. A new BROKEN after the packet → the gate fires again.
7. An all-UNREACHABLE (E1) verdict does not count toward the two.
8. Ledger (legacy) ticket → the gate does not fire, and board-status says "gate inert: legacy ticket".
9. Re-run the existing independent-verify, board-tool and feat-191 suites.

#### Harm class and rounds (WA §I table)

- The change can only **refuse** a verification. It cannot create proof. But it edits the false-proof
  harness, so it gets **1 cross-provider round**, scoped to:
  - (a) the refusal fires exactly when required;
  - (b) a non-gated verify is byte-identical to HEAD.
- Dispatch class `fix`: the cause and blast radius can be named.

#### Kill criteria (read 2026-12-04 = engagement; decision 2026-12-18)

- **Power floor.** A cohort under 5 enrolled tickets (2nd BROKEN with 7 d follow-up) is inconclusive.
  Expect about 2–4 by 12-04, since enrolment runs only 11-20..11-27. Extend once to 12-18; no second
  extension.
- **Efficacy (12-18, `--days 28 --follow 7`, compared with the 30 d baseline).** Kill if **both** hold:
  - BROKEN-after-2nd per enrolled ticket is above **4.25** (−15% from 5.00);
  - $ per enrolled ticket is above **$68.8** (−15% from $80.9). Packet-writing turns are included, since
    they are attributed to the ticket.
- **Harm.**
  - Kill if the resolved-within-7-d share falls below **32%** (baseline 47% minus 15 points).
  - Kill if any ticket stalls for more than 24 h on a refusal its lane could not satisfy, meaning the
    gate wedges work.
  - Kill if the median packet costs more than $5 to write.
- **Integrity.** A verify run on an enrolled ticket without a covering packet (a bypass) is a bug: fix it.
  More than one bypass path means the gate is not structural: kill.

**Main risk.** It is underpowered, and E1 confounds it, because residuals delay or prevent the 2nd BROKEN.
The surviving cohort is the harder, genuinely reachable tickets, which biases E2 toward null. A second risk
is a packet written as a rationalisation after the fix (ordering is unenforced on mixed-state freezes).

### 4. Interaction, sequencing, attribution

- **Build order:** FEAT-191 lands → E1 → E2. Same files; serialize, or give each a worktree.
- **Go-live.** Both are script-level, so neither needs a service restart. Go-live is the build+verify date,
  recorded on each ticket.
- **Attribution.**
  - E1 is judged on all verified tickets.
  - E2 is judged only on its cohort, conditional on a 2nd **reachable** BROKEN.
  - The shared metrics (BROKEN/closure, post-HOLDS share) cannot separate the two. Say so in the 12-04
    report, and do not credit either with a shared-metric move.
- **Not done here.**
  - No concurrent control. Every ticket is enrolled, because the board is small.
  - Codex verifier spend is unmeasured.
  - The $ attribution is first-ticket-id (81% lane coverage).

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-20 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-20 — fixing lane (FEAT-208 charter)
- **Closed as not built:** Closed as NOT BUILT (orchestrator charter 2026-11-20, per PLAN-EXPERIMENTS-REVIEW.md verdict E2: DON'T BUILD). Reasons: (1) the gate is bypassable: the consolidated-failure-packet step hangs off the verify path, and 79% of verifies run in mixed state where the packet would not bind to the fix being re-dispatched, so engagement could not be enforced or even measured; (2) n is too small: the 14-day baseline cohort of tickets reaching a 2nd BROKEN with a full follow-up window is a handful, so a 14-day read cannot separate an effect from noise. Before any rebuild, test the idea offline against HISTORIC fix charters: take past 3rd-round fix dispatches, add the packet a consolidated list would have produced, and measure whether a fresh fixer given it avoids the re-break the real round hit. Nothing was built for this ticket; FEAT-208 (E1) is the experiment that runs.
