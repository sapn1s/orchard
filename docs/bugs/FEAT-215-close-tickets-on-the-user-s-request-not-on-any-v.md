```orchard-ticket
{
  "id": "FEAT-215",
  "type": "feature",
  "title": "Close tickets on the user's request, not on any verifier finding",
  "summary": "Every request takes hours because any verifier finding blocks closure, and the verifier breaks 93% of runs even on changes that shipped fine. The ticket will carry the user's verbatim request and acceptance test; only a reachable finding against that or a fixed hard set blocks, and everything else becomes a counted follow-up.",
  "impact_if_we_wait": "Ordinary requests keep costing a median $45.5 and hours of verify rounds, most of them on findings nobody asked about.",
  "current_need": "Cross-provider review of the plan, then the build in a worktree after FEAT-191 and BUG-307 land, then go-live after FEAT-208's 4 December read.",
  "severity": "high",
  "area": "methodology/verify loop",
  "reported": "2026-11-26",
  "reported_by": "agent",
  "owner": "agent",
  "work_state": "in_verification",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [
    {
      "id": "d5661e78-31e2-47f5-a39c-cc3e5778eba4",
      "asked_on": "2026-11-28",
      "question": "Should a pass against your words plus the must-not-break set (regression, data loss, security, false proof) count as verified for closing and pushing?",
      "mode": "single",
      "options_keys": [
        "A",
        "B"
      ],
      "chosen": "A",
      "chosen_on": "2026-11-29",
      "chosen_by": "you",
      "note": "Answered by the user; retired to history on 2026-11-29 when the build it chose (option A) was verified.",
      "answers": [
        {
          "answer_id": "884caa76-9d1a-46d1-aa51-f6b8a9db67b3",
          "kind": "decision",
          "followup": false,
          "chose": {
            "key": "A",
            "label": "Yes, contract pass counts"
          },
          "note": "215 yes",
          "question": "Should a pass against your words plus the must-not-break set (regression, data loss, security, false proof) count as verified for closing and pushing?",
          "by": "user",
          "via": "chat",
          "on": "2026-11-29",
          "recorded_at": "2026-11-29T11:44:52.182Z",
          "recorded_by": "server",
          "decision_key": "rec:dcf76f565f789b5b06b1fd33c8b53fc9ad6dea42be94c4cf671b3a6b7d755de3",
          "log_k": 9,
          "heading_sha": "a7d098f30c46219fd3182499a3cc3c727abec9bffda837776052120b13152b86",
          "chat_ref": {
            "session": "6c9de2c9-b1d8-44c7-9bcc-8ba5a6934ed0",
            "uuid": "9e5fc8a6-19fd-4ae5-8a33-47f5ce8a2688",
            "span": "215 yes",
            "clause": "215 yes",
            "graded": "FEAT-215 A",
            "line": 175,
            "ledger_via": "seed",
            "ledger_at": "2026-11-29T05:24:45.874Z"
          }
        }
      ]
    }
  ],
  "success_criteria": [
    "Median cost per closed ticket falls at least 30% from $45.5 over 30 contract tickets",
    "At most 1 of 30 enrolled tickets reopens on a user-reported symptom within 14 days",
    "At most 10% of deferred findings later become real reports",
    "A seeded ordinary-use regression still blocks closure in at least 9 of 10 live runs"
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "21a97cd6-96fa-422b-85bc-e765b862fb18",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T12:05:23.228Z",
      "author": "worker (FEAT-215 fixing r1)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "a9e4ad536b33a784eb2c66acc69ba99fc1b4b1c5f7e4ff6f22f40545f0c12641",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "c18c67e0-dc52-43b1-b3f9-859478139300",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T12:17:07.111Z",
      "author": "worker (FEAT-215 fixing r1)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "7bfa36d7ee7670faefcfe1079e04485a73953e172e56edfd006d704a20d57492",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "74b7090e-5203-4aa9-9745-8486dc7db212",
      "verdict": "broken",
      "verdict_on": "2026-11-26",
      "recorded_at": "2026-11-26T12:27:40.842Z",
      "author": "worker (FEAT-215 fixing r1)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "b92a0260a50388beb4b4ab5dd4a3838f9cef680908ab5820eb9f4622f5b32873",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "mx1tqfeu-046918b4",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T12:46:40.615Z",
      "author": "FEAT-215 r7 lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-provider-abort"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "mx1u2s7u-03fc5c49",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T12:54:35.606Z",
      "author": "FEAT-215 r8 lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "d74e263096d3423a44a585c8dc431ebc30a27df5013223800f65c6eea95aa058",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "mx1une9q-740e9ea2",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T13:07:13.161Z",
      "author": "FEAT-215 r9 lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "3a02463f214f9a3e4a65ae7ef83f6a5631c5fecffce863b78e9b8e2f1ffa456e",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "mx1usqrz-497ab1ce",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T13:15:52.066Z",
      "author": "FEAT-215 r10 lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "6bafeea4df4d92fdfd122f6b0dcaf9c79bafc8da021474de65cdf261bbdc44df",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "mx1v4532-e8c2f057",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T13:24:01.588Z",
      "author": "FEAT-215 r11 lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "2127092403dba06196c2c18cbe5e1c484680c0e9c99152f34c86da54dcc4b7e8",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "mx1vemr8-5fd0fce2",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T13:26:39.653Z",
      "author": "FEAT-215 r12 lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "34a9108fb382e686ffeec34301cdd42edc915db5dd448d5571a2b03e64aa78e6",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "48f6de8b-9776-4407-99e5-68bc524c2189",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T18:30:27.670Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "0fef33f36cd41f56322427caa619f4237e924322b7bbe0c100d05d3b9b010079",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "426f4f07-9b50-4aca-875c-b5e71271eb81",
      "verdict": "holds",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T19:31:51.950Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "75139b142a6277869631f8b15be9a4702b022e5dee8adda6e959bcada1c28536",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "4ba60982-aaab-4fa1-81e7-19d2b4694303",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T23:16:32.369Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "f2170fc6-9366-446f-9fdb-07e1c75222d8",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T23:26:06.363Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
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

# FEAT-215 — Close tickets on the user's request, not on any verifier finding

Plan source: `~/.local/state/claude-station/research/why-orchard-slow/PLAN-C1.md` (planner lane, 2026-11-26; evidence ANALYSIS.md, DATA.md, C2-CALIBRATION.md in the same directory). The plan is copied below.

Related, not linked: FEAT-208 (advisory reach tags, built on here), FEAT-194 and FEAT-207 (overlap; re-scope against C1's results), FEAT-191 and BUG-307 (uncommitted hunks in the same files; build after they land).

## Plan

Planner lane, 2026-11-26. Dispatch: phase=finding round=1 class=plan+review. Ticket: FEAT-215.
Evidence: ANALYSIS.md, DATA.md and C2-CALIBRATION.md in this directory; FEAT-208 (advisory reach tags,
and the 2026-11-20 rescope that followed three breaks).

### 0. Goal, in the user's words

> "i am trying to improve general pattern … everything i ask … in orchard … always taking several hours
> at least … pls check if the work is truly unavoidable … the issue might be elsewhere."

Earlier, on the wrapper project: "if the hole is unlikely, do not spend hours."

Why it matters: the user wants ordinary requests done fast without shipping real breakage. Today the
verifier returns BROKEN on 93% of runs [69–99], even on changes that shipped 30 or more days ago without
complaint (C2). Any finding blocks closure. Nothing bounds the loop except the user stepping in.

### 1. Read first: what shaped this plan

1. **FEAT-208's lesson is binding.** Its first design let a label move verdict state through a sealed
   verdict store. That design broke three times and regressed a sibling suite. The cause was a new trust
   surface: an HMAC store, ordering by sequence number, and fixer-reachable writers. C1 adds no store and
   no seal, and it leaves the proof fold (`outstandingBroken`) untouched. The only new decision is made in
   one place, the harness, at the moment it composes the verdict. That is the same place and the same
   trust level as today's verdict word.
2. **Only two labels can turn a finding non-blocking: `HIT: NONE` and `REACH: UNREACHABLE`.** Both fail
   safe: a missing tag, a malformed tag or a WHY that is too short counts as blocking. Severity never
   changes whether a finding blocks. It is used for triage only, which keeps the surface for false proof
   small.
3. **The fixer has no writer.** The contract is written once, by the session that heard the user. With a
   contract present, `--requirement` is refused. A verdict on a contract ticket is recorded by the harness
   itself. A manual record must carry the harness's verdict file, and the record must match it.
4. **Expected yield (ANALYSIS, C2), stated honestly.**
   - On round 1, C1 removes only the noise share: 38% of C2 BROKENs and 44% [29–56] of loop BROKENs.
     Known-good commits with a real in-contract defect will still block, and that is correct.
   - Most of the saving comes from three other places:
     - no re-verify after a HOLDS (34% of BROKENs came after one);
     - a requirement that no longer drifts, because the fixer rewrites it today (median Jaccard 0.00);
     - out-of-contract findings going to a queue instead of starting new rounds.
   - ANALYSIS estimate: loop BROKENs fall 15–45%, and BUG-315 costs $16–35 instead of $76.
5. **Not addressed here:**
   - idle wall time (RC6, 87% of wall);
   - per-round prompt size (C3);
   - code structure (RC4).

   C1 should not be credited with changes in those.
6. **File collision.** FEAT-191 and BUG-307 have uncommitted hunks in `independent-verify.mjs`,
   `board-tool.mjs`, `verification-source.mjs` and `ticket-schema.mjs`. Build in a worktree off HEAD after
   both land, or serialize the work (WA §I/§J).
7. **Go-live comes after FEAT-208's 12-04 read.** C1 uses the verifier's reach label to unblock. FEAT-208's
   blind audit of that label is C1's precondition (gate G0). Going live earlier would also confound
   FEAT-208's measurement.

### 2. Mechanism

### 2.1 The contract (ARCH-010: declared once by its owner, read everywhere)

New optional record key `contract`, added to `OPTIONAL_KEYS` (absent means legacy mode, as with `flow`):

```json
"contract": {
  "schema": "orchard-closure-contract/1",
  "origin": "user" | "agent",
  "user_words": ["<verbatim quote>", "..."],
  "source": { "session": "<session id>", "checked": true | false },
  "acceptance": ["<observable test, derived from the user's words>", "..."],
  "budget_words": "<verbatim user budget/risk words>" | null,
  "threat_model": "careless-agent" | "adversarial",
  "declared_by": "<author>",
  "declared_at": "<ISO>",
  "hash": "<sha256 over canonical {ticket id, user_words, acceptance, budget_words, threat_model}>"
},
"contract_history": [ { "...prior contract...", "superseded_at": "<ISO>", "why": "<new user words>" } ]
```

Field rules:
- `origin: "user"` needs at least one `user_words` entry.
- `origin: "agent"` (a defect an agent found, with no user request behind it) has `user_words: []`. It
  needs `acceptance`, and the verifier is told that no user words exist. Measurement counts it in its own
  stratum.
- `acceptance`: one or more items, each a single line of at most 40 words, labelled C1..Cn in the prompt.
  The user's verbatim acceptance test, if they gave one, is carried word for word, never paraphrased into
  a metric (WA §I).
- `threat_model` defaults to careless-agent (BUG-240 answer A, the same text as FEAT-208's `REACH_RULE`).
  `adversarial` is allowed only when a `user_words` or `budget_words` quote asks for it.

**The one writer is `board-tool contract`:**

```
node scripts/board-tool.mjs contract --id T --user-words "…" [--user-words "…"] --acceptance "…" \
  [--budget-words "…"] [--threat-model adversarial] [--session <id>] --author "…"
node scripts/board-tool.mjs contract --id T --amend --user-words "<NEW user words>" … --why "…"
node scripts/board-tool.mjs contract --id T --origin agent --acceptance "…" --author "…"
```

It refuses in these cases:
- **already-declared:** write-once. A changed contract goes through `--amend`.
- **amend-without-new-words:** an amendment must quote user words that are not already in the contract.
- **not-verbatim:** each `user_words` entry, with whitespace normalized, must be a substring of a
  `type:"user"` message in the session transcript. The session is `--session`, or else
  `$ORCHARD_SESSION` / `$CLAUDE_CODE_SESSION_ID`, and tool-result turns are excluded. A fix lane's own
  session holds no user message, so a fixer cannot declare or amend.
- **Transcript not found.** If the transcript cannot be located, the contract is recorded with
  `source.checked: false`, and the INDEX row and `board:status` show "words unchecked". It is never a
  silent pass.
- **bad-shape:** a multi-line value, more than 40 words, an empty acceptance list, or `adversarial` with
  no supporting quote.

**One reader:** `contractOf(record)` in `scripts/lib/closure-contract.mjs`. Nothing else parses the key.

### 2.2 The fixed hard set (always in scope, cannot be edited per ticket)

A constant in `closure-contract.mjs`:
- **H1 — regression in ordinary use.** Something that worked before this change and that the user, or a
  careless agent, reaches in ordinary use now fails. When unsure whether a break is H1, it is H1.
- **H2 — data loss.** User or project data is lost, corrupted or silently dropped. This includes loss
  through interrupted runs, retries, stale state or concurrent sessions.
- **H3 — security under the declared threat model.**
- **H4 — false proof.** A record or check claims something was verified, recorded or safe when it was
  not.

A pre-existing defect that this change did not cause is never H1. It goes to follow-ups. That is the
queue where C2's four latent defects would have gone.

### 2.3 The verifier's input and finding grammar (independent-verify, contract mode)

Contract mode is on when `--ticket T` is given and T's record has `contract`. Then:
- `--requirement` is **refused** (exit 2, code `contract-owns-requirement`). The fixer supplies only
  `--run` and `--test-file`, as today.
- The REQUIREMENT block is composed from the contract alone:
  - `=== THE USER'S REQUEST (verbatim) ===`
  - `=== ACCEPTANCE (C1..Cn) ===`
  - `=== ALWAYS IN SCOPE (H1..H4) ===`
  - `=== THREAT MODEL ===`
  - `=== USER'S BUDGET/RISK WORDS (context; does not change the blocking rule) ===`
- Attack order for the verifier: the contract and the hard set first. It still reports anything else it
  finds.
- FINDING grammar (it extends FEAT-208's tag and stays in the FINDING text, so
  `CITATION_CONTRACT`/`validateVerdict` are unchanged):

  ```
  FINDING: <defect> || HIT: C<n>|H1|H2|H3|H4|NONE || REACH: REACHABLE|UNREACHABLE || SEV: high|medium|low || WHY: <one line>
  ```

  The prompt says: "You report; you do not decide what blocks. Label honestly; when unsure use H1 and
  REACHABLE."

### 2.4 The effective verdict (one function, fail-safe)

`effectiveVerdict(rawVerdict, findingLines, contract)` in `closure-contract.mjs` returns
`{ verdict, raw_verdict, blocking:[…], deferred:[…] }`.

A finding is **blocking** unless all of the following hold:
- `HIT` is well-formed. `C<n>` must exist in the contract; `C9` against 3 items is malformed and blocks.
- Either `HIT: NONE` with a WHY of at least 20 characters, or `REACH: UNREACHABLE` with a WHY of at least
  20 characters.

The remaining cases:
- No tag, a malformed tag or an unknown value means blocking.
- `SEV` missing means `high`. It never affects blocking.
- Raw BROKEN with zero parseable findings means effective BROKEN.
- Raw INVALID stays INVALID.

Effective verdict:
- **BROKEN** if any finding is blocking.
- **HOLDS** if the raw verdict is HOLDS, or if it is BROKEN and every finding is deferred.

The harness then:
- prints `EFFECTIVE: HOLDS|BROKEN (raw <v>; B blocking, D deferred)`;
- writes the verdict file with a header line
  `CONTRACT: <ticket> <contract.hash> RUN: <run id> CANDIDATE: <hash>`;
- sets its exit code from the effective verdict;
- still appends the FEAT-208 advisory reach log, now with hit/sev.

### 2.5 Recording: the harness records its own verdict; no fixer writer

- In contract mode, independent-verify ends by invoking `board-tool verified --id T --verdict-file <f>`
  itself. This is the one writer, as today. The lane types nothing.
- `board-tool verified` on a contract ticket **requires** `--verdict-file`. It derives verdict,
  raw_verdict, blocking, deferred and contract_hash from that file using the same `effectiveVerdict`.

  | Refusal | When |
  |---|---|
  | `verdict-mismatch` | `--verdict` differs from the verdict derived from the file |
  | `contract-mismatch` | the file header names another ticket or another contract hash; this covers a lane copying a run from another ticket |
  | `stale-contract` | the hash is not the current contract's; it was amended since |
  | `run-mismatch` / `duplicate-run` | the run in the header does not match, or that run is already recorded |

- New optional entry fields, checked by `entryProblems`:
  - `raw_verdict`;
  - `contract_hash`;
  - `blocking` (an integer);
  - `deferred: [{k, finding, hit, reach, sev, why}]`.

  Invariants: `verdict: holds` ⇒ `blocking === 0`; `deferred` present ⇒ `contract_hash` present; every
  string is a single line.
- `outstandingBroken` / `isIndependentlyVerified` are **not changed**. A deferred-only run is recorded as
  `verdict: holds`, so the existing fold clears earlier BROKENs only through a real effective HOLDS.

### 2.6 The first independent pass on the contract closes

- An effective HOLDS on the ticket's current candidate under the current contract hash closes the ticket
  through the existing path (`update --work-state verified`, which already requires
  `isIndependentlyVerified`).
- **Re-verify refusal.** `independent-verify --ticket T` refuses (exit 2, `closed-on-contract`) when T
  already has an effective HOLDS for the same candidate hash and contract hash. The message reads:
  "closed on its contract; findings are follow-ups; change the code or amend the contract with new user
  words to verify again."
- `--reverify-why "<text>"` overrides the refusal. The override is logged to the ticket's Activity log
  and counted (metric M6). This is how a single suspect HOLDS can be challenged without a silent loop.
- A code change after HOLDS produces a new candidate, which needs its own verify, as today. A real
  regression in new code is therefore never covered by an old HOLDS.

### 2.7 Follow-ups: typed, visible, counted, triaged, never silently dropped

- **Source.** Every `deferred[]` item on a recorded entry. One reader, `openFollowups(record)`, in
  `public/lib/ticket-record.js` next to the proof rule. An item is open until a triage entry exists.
- **Triage** (optional record key `followup_triage: [{ref:"<run>#<k>", action:"filed"|"accepted",
  ticket?, why, by, at}]`, written only by board-tool):
  - `board-tool followup --id T --ref <run>#<k> --file` files a BUG through the existing `file` verb.
    The BUG carries the finding, its severity, hit, reach and source ref. The command then records
    `filed`.
  - `board-tool followup --id T --ref <run>#<k> --accept --why "…"` records an accepted risk. `--why` is
    required, at least 20 characters.
- **Visible:**
  - the INDEX status cell gets `· N follow-ups`;
  - `board:status` lists them by severity;
  - `board-tool query --followups` lists open follow-ups board-wide, high severity first;
  - ticketView exposes them.
- **Loud.** `board:check` WARNs on an untriaged `sev: high` follow-up older than 7 days.
- There is no delete path. The count can only move through triage entries.

### 3. Exact files

**New:**
- `scripts/lib/closure-contract.mjs`. Contains:
  - schema validation, `contractOf`, `contractHash`;
  - `HARD_SET`, `THREAT_MODELS` (reuses the FEAT-208 `REACH_RULE` text);
  - `contractPromptBlock`, `parseContractFinding`, `effectiveVerdict`;
  - `CONTRACT_GATING` (a const, used for revert).
- `scripts/lib/user-words.mjs`, which checks verbatim quotes against the session transcript. It reuses
  the account-dir walk in `scripts/harvest-agent.mjs` `locateTranscript`, extracted. Main sessions are
  `<configDir>/projects/<proj>/<session>.jsonl`.
- `scripts/verify-feat-215-closure-contract.mjs` plus fixtures `scripts/fixtures/closure-contract/*`.
  These are composed verdict files, tiny ticket records and a fake transcript.

**Modified:**
- `scripts/lib/ticket-schema.mjs`: `OPTIONAL_KEYS += contract, contract_history, followup_triage`, with
  validators.
- `scripts/board-tool.mjs`:
  - new verbs `contract` and `followup`;
  - `verified` gets `--verdict-file` and the refusals in §2.5;
  - `query --followups`.
- `scripts/independent-verify.mjs`:
  - contract mode;
  - the `--requirement` refusal;
  - the `closed-on-contract` refusal and `--reverify-why`;
  - EFFECTIVE line, verdict-file header, auto-record, exit code from the effective verdict.
- `scripts/lib/verification-source.mjs`: `entryProblems` validates the new optional fields.
- `public/lib/ticket-record.js`: `openFollowups`, `ticketView.followups`. `outstandingBroken` is **not**
  touched.
- `scripts/board.mjs` (INDEX cell) and `scripts/board-status.mjs`.
- `scripts/lib/reach-tags.mjs`: the parser also accepts HIT/SEV segments; the advisory log records them.
- `package.json` (`verify:closure-contract`) and `test-manifest.json` (through `gen-test-manifest`).
- Docs:
  - methodology canonical WA plus CHANGELOG, then `npm run sync:methodology`;
  - `docs/prompts/patterns/VERIFY.md`;
  - `docs/CONVENTIONS.md`: a new section, "A ticket's closure contract is declared once with
    `board-tool contract`";
  - `docs/bugs/README.md` rule 5.

**Not touched:**
- `outstandingBroken` / `isIndependentlyVerified`;
- candidate-store;
- `verification-legacy.frozen.json` / `answers-legacy.frozen.json`;
- `verdict-contract.mjs` `CITATION_CONTRACT`.

No service restart is needed: the changes are scripts plus a UI lib that is read at render.

### 4. Migration (no archived record is rewritten)

- **Closed tickets:** untouched. They have no `contract` and stay in legacy mode forever.
- **Legacy prose tickets** (ledger-based): not supported, so they stay in legacy mode. `--requirement`
  works exactly as today.
- **In-flight record tickets** (open, in_progress, in_verification or blocked at go-live):
  - Opt-in, per ticket: the orchestrator runs `board-tool contract --id T --session <originating
    session>`, and only if the user's words are found verbatim there.
  - From the next verify on, the contract governs.
  - Earlier BROKEN entries are **not reclassified**: the fold still sees them. They clear only through a
    new effective HOLDS under the contract.
  - Tickets whose words cannot be found stay in legacy mode.
- **New tickets after go-live** (`reported >= G`):
  - `independent-verify --ticket` refuses `--requirement` on a record ticket with no contract. The
    message reads "declare it: board-tool contract …".
  - An agent-found defect declares `--origin agent`.
  - The legacy path is therefore unavailable for new work without a visible declaration.
- **Data shape:** every key is optional and every entry field is additive. Old entries validate
  unchanged. `board:check` stays clean on the current board.
- **Revert:**
  - Set `CONTRACT_GATING = false`. That is a one-line change.
  - Effective verdict then equals raw verdict. Deferred lists are still recorded, so nothing is lost.
  - Tickets already closed with deferrals stay closed. `query --followups --closed-with-deferrals` lists
    them for re-review.

### 5. WA text (canonical `~/projects/methodology/WORKING_AGREEMENT.v4.md`, then `npm run sync:methodology`)

Reconciled per §L. The table lists every rule this touches and what happens to it.

| Where | Today | Change |
|---|---|---|
| Short form, para 1 | "until you'd be confident handing it to real users" | Append: "…for what they asked: their request and its acceptance test, with no regression, data loss, security hole or false proof in ordinary use. Anything else found is a queued follow-up, not another round." |
| §I "Its entire input" | "the requirement in plain terms" | → "the ticket's **closure contract** (the user's verbatim words + observable acceptance test), the fixed hard set, the diff, how to run things, the fixer's test code. **The fixer never writes or rewrites the requirement**" |
| §I new paragraph after "Executed evidence" | — | **"The closure contract decides what blocks."** Text below. |
| §I harm-class table, row "Silent loss" | "Until a round returns only wording/cosmetics; then stop" (never measured to fire) | → "≥1, one attacker per property; data loss is in the hard set, so any reachable loss blocks" |
| §I table caption | "Rounds are spent by HARM CLASS" | Keep the harm class for HOW MUCH attack (attackers, provider); add: "rounds END by the closure contract: the first independent pass with no blocking finding closes." |
| §I two-break STOP charter text | "If property X breaks…" | Scoped: "If a BLOCKING property (contract item or hard set) breaks via a different path…". Non-blocking findings never count toward two-break. |
| §N "The stopping rule" para | harm class + "two consecutive rounds returning only wording/cosmetics means STOP" | **Removed.** Replaced by: "The stopping rule is the closure contract (§I). A finding already on the previous round's handoff list bought nothing (the fault is the handoff rule)." The round-count sentence stays. |
| §N two-break, "Leftovers are resolved now … a follow-up ticket is fine only when it carries a real, already-scoped-and-owned fix, never a dump of residue" | conflicts with the follow-up queue | → "BLOCKING leftovers are resolved now (fixed, contained by a regression test, or closed with evidence). NON-blocking findings go to the typed follow-up queue (§I) with severity and are triaged to a ticket or an accepted risk with a reason; that is not residue-dumping because every entry is counted and triaged." |
| §A "another round?" never the user's | unchanged | Consistent: the contract now answers it mechanically. |

**New §I paragraph (draft):**
> **The closure contract decides what blocks.** A ticket carries the user's request verbatim, an
> observable acceptance test taken from their words, and any budget or risk words they gave. It is
> declared once by whoever heard the user and is never written or edited by the fixer. A fixed hard set
> is always in scope:
> - a regression in ordinary use;
> - data loss;
> - security under the declared threat model;
> - false proof.
>
> Every finding names the contract item or hard property it violates (or none), whether real use reaches
> it, and its severity. Only a reachable finding that hits the contract or the hard set blocks closure. A
> missing or unsure label counts as blocking.
>
> Every other finding goes to a visible, counted follow-up queue and is triaged. It is never dropped and
> never a reason for another round. The first independent pass with no blocking finding closes the
> ticket. Do not re-verify unchanged code after it.
>
> Where the project provides it, the harness enforces all of this: Orchard uses `board-tool contract` and
> independent-verify contract mode. (Measured 2026-11: the unchanged verifier broke 13 of 14 runs on
> changes shipped 30 or more days ago without complaint, and 44% [29–56] of loop BROKENs were
> unreachable or out of scope; ANALYSIS/C2.)

**CHANGELOG entry** (methodology): the lesson, the measured N, the rules removed (the cosmetic stop in
§N and the silent-loss row), the reconciliations above, and this ticket's id.

**Ordering:** the WA text lands **together with** the harness at go-live, not before. Prose without
enforcement is exactly the failure ANALYSIS found: three earlier round rules had no effect.

### 6. False-proof analysis: how a real ordinary-use regression still blocks

The target: a change that breaks something users rely on must never close on effective HOLDS. Each row
is one way it could close anyway, and how C1 closes that path.

| # | Path to a false close | Closed by |
|---|---|---|
| F1 | The verifier never attacks it, because its focus is narrowed to the contract | H1 is in every prompt as an always-in-scope property, with the instruction "exercise existing behaviour the diff touches". README rule 4 (the fixer runs the full relevant suite) is unchanged. Gate G2 measures live sensitivity on seeded regressions. |
| F2 | It is found but labelled `HIT: NONE` | `NONE` needs a WHY of at least 20 characters, and the prompt says "unsure ⇒ H1". **Weekly blind audit** during measurement: an other-provider rater relabels every deferred `NONE`+`REACHABLE` item of medium or high severity. Kill K4 fires if more than 10% are judged blocking. |
| F3 | It is labelled `UNREACHABLE` | The WHY rule applies. The careless-agent model names retries, copied commands, stale state, interrupts and concurrency. Gate G0 is the FEAT-208 12-04 blind audit, which must find at most 20% mislabelled. |
| F4 | The contract is too narrow: a weak acceptance test | The hard set does not depend on the contract. The user's verbatim words sit beside the acceptance test, and the verifier attacks both. |
| F5 | The fixer rewrites the requirement or the contract | No writer path. `--requirement` is refused in contract mode. The contract is write-once. An amendment needs new verbatim user words found in a user message, and a fix lane's session has none. |
| F6 | A HOLDS is recorded that the harness did not produce, or that belongs to another ticket or contract | The harness auto-records. A manual record needs the verdict file; header binding catches a mismatched ticket, contract hash or run, and `verdict-mismatch` catches a typed verdict that differs. |
| F7 | An old HOLDS covers new code | HOLDS is bound to the candidate, as today. New code means a new candidate, which needs a new verify. |
| F8 | The parse fails or the format drifts | Every parse failure is blocking. A raw BROKEN with no parseable finding is BROKEN. |
| F9 | A pre-existing latent defect is relabelled as "not a regression" | It is correctly non-blocking: the change did not cause it. It is not lost; it goes to follow-ups with severity. |
| F10 | The follow-up queue grows untriaged | Count on the INDEX row; `board:check` WARN on high severity older than 7 days; tracked as metric M5. |

**Named residual, outside the threat model:** a deliberately malicious same-uid agent that hand-edits a
verdict file or a ticket record. This is no worse than today, where `verified --verdict HOLDS` is already
trusted. BUG-240 answer A puts it out of scope. A ticket whose user words ask for `adversarial` gets that
model instead.

**Main risk:** F2. A verifier files a real ordinary-use regression under `NONE`. It is closed in three
layers:
1. structurally, through fail-safe parsing and "unsure ⇒ H1";
2. before go-live, by gate G2 (sensitivity on seeded known-bad changes);
3. after go-live, by the weekly blind audit and kills K2/K4.

### 7. Tests: new `scripts/verify-feat-215-closure-contract.mjs`, confined

Must-FAIL on HEAD: run against a HEAD worktree through `CC_TREE=HEAD`, and print the observed value
(CONVENTIONS: not anchored to a moving baseline).
1. `independent-verify --ticket T --requirement X --print-prompt` with T carrying a contract → exit 2
   `contract-owns-requirement`. HEAD accepts it.
2. `--print-prompt` for a contract ticket contains the verbatim user words, C1..Cn, H1..H4 and the
   threat-model block, and no fixer text. HEAD has no such block.
3. Composed verdict fixture: raw BROKEN; findings `HIT:NONE REACH:REACHABLE` (WHY ok) and
   `HIT:C1 REACH:UNREACHABLE` (WHY ok). Expected:
   - entry `verdict: holds`, `raw_verdict: broken`, `deferred.length === 2`;
   - `isIndependentlyVerified === true`;
   - `openFollowups === 2`;
   - INDEX shows `· 2 follow-ups`.

   HEAD records BROKEN.
4. **Regression still blocks.** The same fixture plus one `HIT:H1 REACH:REACHABLE` finding gives
   effective BROKEN and `isIndependentlyVerified === false`. Must-FAIL against mutant
   `CC_MUTANT=ignore-hard-set`, a parser that treats H-hits as deferred.
5. **Fail-safe.** Each of the following gives effective BROKEN:
   - an untagged finding;
   - `HIT: C9` against 3 items;
   - `NONE` with a WHY under 20 characters;
   - `UNREACHABLE` with a WHY under 20 characters;
   - an unknown REACH word;
   - raw BROKEN with zero findings.

   Must-FAIL against mutant `CC_MUTANT=default-deferred`.
6. `board-tool verified --verdict HOLDS --verdict-file <effective BROKEN>` → `verdict-mismatch`. A file
   for ticket A recorded on B → `contract-mismatch`. A file from before an amendment → `stale-contract`.
   HEAD records whatever `--verdict` says.
7. `board-tool contract`:
   - a second declare → `already-declared`;
   - `--amend` with no new words → refused;
   - a quote not in any user message of the fixture transcript → `not-verbatim`;
   - a quote present only in an assistant or tool-result turn → `not-verbatim`.
8. Re-verify after HOLDS, same candidate and contract → `closed-on-contract`. `--reverify-why` runs and
   appends a counted log entry. After an edit (new candidate), it runs.
9. `followup --accept` without `--why` → refused. There is no verb that removes a deferred item. The
   count drops only by triage.

Must-hold:

10. **Legacy invariant.** A ticket with no contract: prompt, exit code and recorded entry are
    byte-identical to HEAD. `verify:feat-208` passes 48/48 unchanged. Frozen pins and existing ledger
    entries validate. `board:check` is clean.
11. `outstandingBroken` source is byte-identical to HEAD (grep plus hash), so there is still one proof
    rule.
12. Anti-regression re-runs: `verify:independent-verify*`, `verdict-contract`, `verify-board-tool`,
    bug-225, bug-119, mixed-state-verify, feat-164-release and `verify-feat-191*`. The PASS/FAIL sets must
    be identical to HEAD.

Live gates before go-live (LLM-in-the-loop, about $5–15 per run; method as in C2):
- **G0 — reach-label audit.** FEAT-208's 12-04 blind audit judges at most 20% of UNREACHABLE tags
  reachable. If it fails, C1 ships with the UNREACHABLE downgrade disabled (only `NONE` defers), or not
  at all.
- **G1 — ANALYSIS's relabel gate.** An other-provider blind relabel of the 191 loop BROKENs finds at
  least 15% non-blocking under C1's rule, and none of those later became a real user report. SECOND-RATER
  already gives 44% [29–56] for the share. Only the "never a real report" check is still owed.
- **G2 — sensitivity.** Ten seeded known-bad candidates: the pre-fix candidates of SECOND-RATER class (i)
  findings (reachable fix-introduced regressions), with their tickets' original user words as the
  contract. Under contract mode, effective BROKEN on at least 9 of the 10 that the unchanged verifier
  breaks, and any miss is judged out of contract by a blind rater.
- **G3 — specificity.** The C2 commits FEAT-134 and BUG-166 (nothing reachable) give effective HOLDS on
  both providers. BUG-180 (a reachable in-contract defect that reproduces on main) still gives effective
  BROKEN.

### 8. Harm class and rounds for building C1

- **Harm class: False proof.** It changes what counts as verified. Per the WA §I table: **≥1 round,
  cross-provider, highest priority.**
- Dispatch: this plan → **plan+review** by the other provider (OpenAI default; Claude Opus if OpenAI
  quota is spent) → build lane in a worktree → IV batch.
- **Parallel attack: one attacker per property, one batch:**
  - **P1 no-downgrade:** no path makes a blocking finding deferred, and no path records a HOLDS over a
    blocking finding.
  - **P2 contract owner:** write-once, verbatim, no fixer writer, `--requirement` refused.
  - **P3 binding:** ticket, contract hash, run and candidate; re-verify refusal.
  - **P4 legacy invariant:** non-contract tickets are byte-identical; frozen pins; the FEAT-208 suite.
  - **P5 follow-ups:** visible, counted, never dropped.
- **Threat model for the build's own verify:** careless-agent. Same-uid forgery is out of scope (see
  FEAT-208's lesson; do not build a seal store).
- **Budget, in the user's words "if the hole is unlikely, do not spend hours":** at most 2 fix rounds,
  only for reachable blocking findings on P1–P5. A two-break on any property goes to design review per
  §N. Everything else goes to follow-ups.
- **Bootstrap:** the build verifies in legacy mode with a hand-written requirement equal to §0's verbatim
  words plus §7. That is the last ticket allowed to do so.

### 9. Measurement: 30 tickets

- **Enrollment.** The first 30 contract-mode tickets to close (effective HOLDS, then work_state
  verified/done) after go-live G (≥ 2026-12-05). Strata: `origin: user` and `origin: agent`. At the
  30-day closure rate (30/30 d), expect about 30–40 days.
- **Scripts.** `work/tickets.mjs`, `work/requests.mjs` and `work/verdicts.mjs` in this directory, re-run
  with `--since G` in a copy (`why-orchard-slow-post/`), plus `board-tool query --followups --json`.

| # | Metric | Baseline | Target |
|---|---|---|---|
| M1 (primary) | median $ per closed ticket | **$45.5** (DATA §1, 52 tickets since 10-12) | ≤ $31.9 (−30%) |
| M2 | BROKEN per closure: raw and effective, both reported | **4.77** (30 d to 11-19) | effective −15–45%; the raw drop is the honest one (the effective drop is partly mechanical) |
| M3 | median wall time per edit request | **105 min** (n=90) | report; no target (idle time RC6 is out of scope) |
| M4 | rework $ share per ticket | 45.2% | report |
| M5 | follow-ups: created, triaged (filed / accepted), open, open-high older than 7 d | 0 | report |
| M6 | post-HOLDS verifies: `--reverify-why` count, and BROKENs after a HOLDS | 34% of BROKENs | → near 0 |
| M7 | contracts with `source.checked: false`; amendments per ticket | — | report |

**Kill criteria** (from ANALYSIS, made operational):
- **K1:** a user-reported symptom on an enrolled ticket reopens it within 14 days, on more than 1 of 30.
  Immediate stop and set `CONTRACT_GATING=false`.
- **K2:** more than 10% of deferred findings on enrolled tickets become real reports within 14 days of
  closure. A real report is a user report, or a ticket citing a real-use reproduction.
- **K3:** cost per closed ticket falls by less than 30% (M1 above $31.9). That is a relabelling with no
  saving: revert.
- **K4 (safety, any time):** the weekly blind audit (F2) judges more than 10% of audited deferred items
  blocking. Stop and review the labels before continuing.
- **Power floor:** fewer than 30 closures by G+45 d means the read is inconclusive. Extend once to 60 d,
  with no second extension.

**Falsifiers for the premise:**
- G2 fails, meaning the verifier cannot label regressions.
- G3 fails, meaning known-clean commits still block under the contract.
- K3 fires, meaning the cost is not in the loop after all.

### 10. Overlap and sequencing

- **FEAT-208** stays advisory and keeps measuring until 12-04. C1 builds on its tag grammar and log, and
  supersedes its "a tag never changes state" invariant **only for contract tickets**, after G0.
- **FEAT-194** (threat-model scope at dispatch) and **FEAT-207** (property list for fixers) overlap.
  Re-scope or close them against C1's results; do not build them in parallel.
- **FEAT-182** (route verification by risk) is a blocked human decision and is orthogonal: C1 changes
  what blocks, not whether a verify runs.
- **Order:** FEAT-191 and BUG-307 land → plan review → build (worktree) → IV batch → G0 (12-04) → G2/G3 →
  go-live together with the WA text.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-26 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-26 — worker (FEAT-215 fixing r1)
- **Orchestrator decision:** Orchestrator decision (recorded here: the ticket has no decision card, so board-tool own has nothing to own). Build ADVISORY-FIRST now: the contract, the hard set and per-finding labels (hit, reach, severity, evidence) are stored, shown and counted, and change no proof or closure state. Enforcement in the harness and the proof fold is deferred until an audit on real tickets shows the labels are reliable. Why: a full enforcement build is exactly the high-stakes proof-machinery change that looped three times on FEAT-208, and the plan review (PLAN-C1-REVIEW, codex run 01a217a6) found several false-proof paths in label-driven closure.

### 2026-11-26 — orchestrator (via FEAT-215 fixing r1)
- **Closure contract:** Closure contract declared; ticket enrolled for FEAT-215 measurement (advisory: it changes no proof or closure state). 3 acceptance item(s), threat model careless-agent, quotes checked verbatim against the session; hash 95ce6fb29f37.

### 2026-11-26 — worker (FEAT-215 fixing r1)
- **Verification recorded:** dispatch anthropic run 21a97cd6-96fa-422b-85bc-e765b862fb18 — VERDICT: BROKEN — mixed-state candidate a9e4ad536b33. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-26 — worker (FEAT-215 fixing r1)
- **Verification recorded:** dispatch anthropic run c18c67e0-dc52-43b1-b3f9-859478139300 — VERDICT: BROKEN — mixed-state candidate 7bfa36d7ee76. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-26 — worker (FEAT-215 fixing r1)
- **Verification recorded:** dispatch anthropic run 74b7090e-5203-4aa9-9745-8486dc7db212 — VERDICT: BROKEN — mixed-state candidate b92a0260a503. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-26 — worker (FEAT-215 fixing r1)
- **r3 BROKEN — stopped (third break of user-words property):** Built ADVISORY-FIRST (uncommitted): closure contract sidecar docs/bugs/contracts/<ID>.json via `board-tool contract` (sealed, words checked against the session transcript); independent-verify --ticket injects contract + hard set H1-H4 and asks HIT/REACH/SEV/EVIDENCE/WHY; advisory CONTRACT POLICY line stored with the FEAT-208 reach record; board-status line; scripts/contract-report.mjs (report / audit-sample / audit-record / reopen; READ line KEEP|NO GAIN|KILL|NOT YET n/30). WA §I rule 'Close on the user's contract, not on zero findings' in ~/projects/methodology (+CHANGELOG), synced; CONVENTIONS section. Files: scripts/lib/closure-contract.mjs, scripts/lib/reach-tags.mjs, scripts/board-tool.mjs, scripts/independent-verify.mjs, scripts/board-status.mjs, scripts/contract-report.mjs, scripts/verify-feat-215-closure-contract.mjs, docs/bugs/contracts/FEAT-215.json, package.json (verify:feat-215, contract:report), scripts/test-manifest.json (own entry only), docs/CONVENTIONS.md, docs/prompts/WORKING_AGREEMENT.v4.md. Tests: verify:feat-215 104/104; mutant policy-consuming 95 pass/9 FAIL (must-FAIL holds); FEAT-208 48/48, its mutant 6 FAIL; contract:report real output NOT YET 0/30. Gate: all PASS except leak-gate on docs/analysis/right-rail-calm-survey.md (another lane's untracked file). Verify r1 21a97cd6 BROKEN (5 fixed), r2 c18c67e0 BROKEN (r2#1 quoted-label ambiguity fixed; r2#2/#3 = two-break on user-words → REDESIGNED onto the single owner humanTypedText, public/lib/injected-text.js; pre/post probe: 4/4 wrong before, 4/4 right after), r3 74b7090e BROKEN (anthropic, openai quota): a contract declared from a dispatched LANE session (no --session) accepts the orchestrator's dispatch briefing as the user's checked words (H4). That is the THIRD break of the user-words property → per §N stopped instead of round 4. DECISIONS for orchestrator: (a) rescope: refuse `board-tool contract` from any agent-started session (resolveStartedBy==='agent' / lane session, as search.ts does) so only the user-facing session declares — consistent with 'the fixer never writes the requirement'; (b) the redesign depends on FEAT-211's UNTRACKED public/lib/injected-text.js, so FEAT-215 cannot land before FEAT-211; (c) residual: AUTONOMOUS_NUDGE literal not recognised by the owner (fix belongs in FEAT-211); (d) no clean own/decide path for 'closed under contract policy' — own needs an open decision card and decide needs a hard stop; honest path documented is `update --work-state done --log 'closed under contract policy; deferred: …'`, which keeps the advisory NO INDEPENDENT VERIFICATION warning. Must-FAIL for r1 fixes rests on the verifier's repro against pre-fix code. Independent clean-room verify remains warranted (proof-adjacent, high-stakes). Nothing committed.

### 2026-11-28 — agent
- **Decision declared:** Should a pass against your words plus the must-not-break set (regression, data loss, security, false proof) count as verified for closing and pushing? Options: A — Yes, contract pass counts; B — No, keep classic HOLDS. Recommended: A — C2 calibration: 93% of known-good changes BROKEN; 44% [33–56] of loop BROKENs unreachable or out of scope; kill if the symptom reopens >1/30 or >10% of deferred findings become real reports. Evidence: research/why-orchard-slow/. Why it is the user's: direction — changes your standing rule 'push only when the latest independent verification HOLDS'. Written to the record with board-tool decide; the Decide card reads the record, not this line.

### 2026-11-29 — worker (drain lane)
- **parked: awaiting user decision:** Drain (2026-11-29), PARKED, no fix round. The latest BROKEN (74b7090e) is the third break of the user-words property (r3 stop), and the ticket waits on a user decision declared 2026-11-28 (contract pass counts for closing and pushing: A or B), plus FEAT-191 (now at two-break design review) landing first. A worker fix round would pre-empt that decision.

### 2026-11-29 — you (answer · via chat · decision d5661e78-31e2-47f5-a39c-cc3e5778eba4)
- **Question:** Should a pass against your words plus the must-not-break set (regression, data loss, security, false proof) count as verified for closing and pushing?
- **Chose:** A — Yes, contract pass counts
- **Note:** 215 yes
- **State:** answered — awaiting agent action (not dispatched)

### 2026-11-29 — orchestrator (via FEAT-215 fixing r7, decision d5661e78)
- **Closure contract:** Closure contract amended (FEAT-215 decision A: a run recorded under it with verified --contract-pass counts as HOLDS). 4 acceptance item(s), threat model careless-agent, quotes checked verbatim against the session; hash b90a9a1a3463. Why: the user answered decision d5661e78 with A (contract pass counts for closing and pushing), note 215 yes; old C2 (no proof or closure change) is reversed

### 2026-11-29 — FEAT-215 r7 lane
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run mx1tqfeu-046918b4 — VERDICT: BROKEN — SAME-PROVIDER (fallback: openai-provider-abort; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — FEAT-215 r8 lane
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run mx1u2s7u-03fc5c49 — VERDICT: BROKEN — mixed-state candidate d74e263096d3 — SAME-PROVIDER (fallback: openai-quota-window; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — FEAT-215 r9 lane
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run mx1une9q-740e9ea2 — VERDICT: BROKEN — mixed-state candidate 3a02463f214f — SAME-PROVIDER (fallback: openai-quota-window; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — FEAT-215 r10 lane
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run mx1usqrz-497ab1ce — VERDICT: BROKEN — mixed-state candidate 6bafeea4df4d — SAME-PROVIDER (fallback: openai-quota-window; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — FEAT-215 r11 lane
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run mx1v4532-e8c2f057 — VERDICT: BROKEN — mixed-state candidate 2127092403db — SAME-PROVIDER (fallback: openai-quota-window; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — FEAT-215 r12 lane
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run mx1vemr8-5fd0fce2 — VERDICT: BROKEN — mixed-state candidate 34a9108fb382 — SAME-PROVIDER (fallback: openai-quota-window; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker-feat215-r1
- **fixing:** r7-r12 IV all BROKEN, each recorded (mx1tqfeu-046918b4, mx1u2s7u-03fc5c49, mx1une9q-740e9ea2, mx1usqrz-497ab1ce, mx1v4532-e8c2f057, mx1vemr8-5fd0fce2 last). Fixes per round: retry-after-failed-fixer/draft earlier-block (r8), any-value kill switch + suspension of standing passes in the one proof fold VS.countableEntries (r8/r9), content-key earlier-block match + contract-reinstate verb / amend auto-reinstate (r10/r11), single CONTRACT_GATING constant in verification-source (r12). Counts: new suite 106/0 synthetic, 107/0 real board+real reach log; old suite 104/0; must-FAIL vs pre-r8 10 fail, pre-r9 8+throw, pre-r10 4, pre-r12 4. Anti-regs: feat-208 48/0, bug-225 95/0, bug-307 52/0, feat-170 93/0, feat-191-flow 49/0, feat-164 116/0; board-tool 27/7 and bug-119 pre-existing. Gate PASS. Not committed (BROKEN). DECISIONS OWED: (a) branch-flow tickets cannot record a contract pass (--branch-tip + --contract-pass unsupported) yet IV prints the command: extend binding to branch tips, or close branch-flow on raw verdicts + fix the hint; (b) env-only kill switch leaves stored state 'verified' until contract-reinstate --all: keep documented two-step, or make it board-visible. Cross-provider IV warranted (proof/push gate; openai resets Dec 2). Detail: drain-2026-11-29/finish-7.md

### 2026-11-29 — orchestrator (decision, relayed by the r13 worker)
- **decisions for r13:** (a) Branch-flow (FEAT-191) tickets close ONLY on plain verdicts: --branch-tip contract pass stays refused, and the IV hint must never suggest --contract-pass for branch flow. (b) The kill switch is evaluated at READ time by ticketVerifications: with ORCHARD_CONTRACT_GATING off a contract pass never counts and never shows as verified anywhere (board:status, UI, push gate); no stored-state mutation, no reinstate step; contract-reinstate is deleted as dead.

### 2026-11-29 — worker (FEAT-215 fixing r13)
- **r13 — r12 findings #1 (branch flow) and #2 (kill switch alone) fixed:** IV mx1vemr8-5fd0fce2 (r12) BROKEN on 2 findings, both fixed per the decisions above. #1: board-tool verified --contract-pass is refused 'branch-flow' for a --branch-tip or a record flow:branch ticket; the verdict-mismatch hint drops the --contract-pass suggestion for branch flow; closure-contract.mjs gains contractPassOffer (no offer for a branch tip or a run with no frozen candidate), and independent-verify prints CONTRACT POLICY PASS and the --contract-pass command only through it (else 'NO CONTRACT PASS … closes only on a plain verdict'); board-status says so for branch-flow tickets. #2: ticketVerifications now returns withdrawn (raw rule verified, counted not, suspended>0); effectiveWorkState demotes verified/done to in_verification at read time in board.mjs (placement, done, workState), board-status (work_state line + contract_withdrawn), src/server/tickets.ts (detail+list workState/section, verificationState pending, countedVerification) and public/lib/ticket-record.js migratedView (the page's proof rule runs over the counted entries); the Proof card says 'contract pass SUSPENDED'. board-tool's work_state derivation is now over the RAW record (recordReadsVerified) so the switch is never baked into stored state; contract-reinstate, reinstateRawVerdicts and the amend auto-reinstate are deleted. CONVENTIONS updated (read-time switch; server needs the env + restart; INDEX.md needs board:gen). Tests (verify-feat-215-contract-pass.mjs P/Q rewritten, R/S-equivalents added as P4/R): r13 tree 118/0 (confined); MUST-FAIL vs the r12 candidate tree be42da43: 14 fail (P1, P1b, P1c, P3, P4, P4b, P5, Q2, R1, R1b, R2, R3, R3b, R4). closure-contract 104/0 (F4 static check updated to contractPassOffer). Anti-regs: feat-208 48/0, bug-307 52/0, feat-218 chat-answer 161/0; verify-board-tool 33/1 — the failure (c) title-from-H1 is a stale test unrelated to this ticket (it reads the H1 from line 1; BUG-016 is now a record ticket). Residual: the env switch is per-process (server needs the env + restart); INDEX.md needs board:gen.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 48f6de8b-9776-4407-99e5-68bc524c2189 — VERDICT: BROKEN — mixed-state candidate 0fef33f36cd4 — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-215 fixing r13)
- **r13 IV BROKEN — two-break STOP, not patched:** Clean-room IV mx268xyo-fe84b018 (anthropic run 48f6de8b-9776-4407-99e5-68bc524c2189, SAME-PROVIDER, mixed candidate 0fef33f36cd4): VERDICT BROKEN, VERDICT-CONTRACT VALID; fixer suite 117/0 in the room. 3 findings, all H4, all REACHABLE, all the SAME property r12 #2 broke (switch off ALONE → nothing may read the contract-closed ticket as verified), reached via NEW readers: (1) scripts/triage.mjs buildDigest lists it [verified] (raw work_state, :94-95); (2) scripts/arch-watch.mjs readTicketsForArch returns done/verified (raw t.done/t.work_state, :263-268); (3) the status STRING — tickets.ts summarize status, board.mjs statusRaw, board-tool query status — still says VERIFIED beside work_state in_verification. Per the charter's two-break rule I STOPPED and did not patch. Structural note for the orchestrator: read-time evaluation needs EVERY reader of work_state/done/Status to route through ticketVerifications/effectiveWorkState; the r13 patch converted the 4 readers named in r12 but there is no single chokepoint (parseTicket-level), so each round finds another reader. Options: (i) move the effective-state derivation into the shared ticket parser (one chokepoint; touches every consumer), (ii) accept the residual readers (triage/arch-watch advisory, status string) as documented, or (iii) revert decision (b) to a stored-state demotion. Work left UNSTAGED.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 426f4f07-9b50-4aca-875c-b5e71271eb81 — VERDICT: HOLDS — mixed-state candidate 75139b142a62 — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — orchestrator (decision, recorded by worker r14)
- **Note:** **Orchestrator decision (WA §N, option 1 — a CHOKEPOINT; the orchestrator's call, not the user's):** after r12 and r13 each broke the same kill-switch property through a reader nobody had listed, stop enumerating readers. Move the switch evaluation to the one place every reader gets ticket state from, reroute the bypassing readers, and add ONE property test that discovers readers at runtime and fails on zero discovered. Then one clean-room IV; if the property breaks again, stop without patching; if it HOLDS, commit FEAT-215 as one commit (gate first, no push).

### 2026-11-29 — worker (fixing r14)
- **Note:** **r14 build (regressed-from: FEAT-215 r12 and r13 — the same property broke via unlisted readers).** Design: NEW scripts/lib/contract-gating.mjs holds the switch (CONTRACT_GATING, ORCHARD_CONTRACT_GATING), the contract hash and seal, countableEntries, and the chokepoint effectiveRecordState. ticket-schema blockSummary calls it, so parseTicket().summary carries the read-time work_state, statusRaw, statusToken and done (plus storedWorkState, contractWithdrawn); .record stays raw for writers. Rerouted readers: board.mjs (readTickets, record Status cell), tickets.ts, triage.mjs, arch-watch.mjs, ticket-record.js migratedView, board.ts readBoard (a Done INDEX row whose ticket no longer reads done is not counted done), board-status (placement labelled STALE). onboard.mjs copies the new module. Test: NEW scripts/verify-feat-215-chokepoint.mjs discovers call sites, field reads and INDEX readers at runtime over scripts/ src/ public/; FAILs on zero discovered, an unclassified site or a stale table row; drives 15 readers on a copy of the REAL board with FEAT-218 made contract-closed (switch on control, switch off incl. 0/false/disabled/typo, amended contract, anti-vacuity pair, nothing written on a flip). Results: real board 67/0, synthetic 67/0; must-FAIL on the r13 tree 24 failures (triage, arch-watch, Status string, rail doneIds, query, record Status cell). verify-feat-215-contract-pass 119/0 (new Q2c: the in-code constant reaches the chokepoint). verify-board-tool (c) stale-title test fixed: 34/0 (fails on HEAD). Anti-regressions passing: ticket-schema, feat-208, bug-307, bug-225, feat-170, feat-191-flow, feat-164-release, board-answered-decision, feat-166-board-tool-decide, feat-215-closure-contract, feat-218-chat-answer (unconfined 161/0), tsc. Pre-existing, identical on a HEAD copy: arch-watch 43/6, bug-263 W8, bug-122, board-rank, feat-181 E. **IV mx28chw4-bd0327bc: HOLDS, verdict-contract VALID, SAME-PROVIDER** (anthropic run 426f4f07, mixed candidate 75139b142a62, 28 files). UNTESTED in the room: browser rendering, a live server restart, the real board. Boundary kept: INDEX.md is a stored cache (stale after a flip until board:gen; board:check names it). The answered decision d5661e78 (user: A, "215 yes") moved to decision_history so the record could close. **High-stakes (closing and push gate): a cross-provider IV is still owed** (OpenAI quota exhausted).

### 2026-11-29 — worker (drain finish-13)
- **committed-code contract verify: design critiqued, not built (quota):** Gap: contract pass on already-committed code (FEAT-126, BUG-159, BUG-297, FEAT-211, BUG-315). No written rule excludes it (only branch flow, r13 decision a). BUG-159 agent-origin refusal is deliberate (decision d5661e78; WA §I) and stays. Plan got an independent anthropic critique; 4 blockers accepted (retry dodge via whole-set content_key; --files omission; late base; record-time binding). Measured: ticketFilesOf is empty for all five, so honest coverage is every file of drain commit afdb2e3 (+d2dd8b9) per ticket. Not built: grey 5h at 81% (stop 85%). Detail: drain-2026-11-29/finish-13.md.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 4ba60982-aaab-4fa1-81e7-19d2b4694303 — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run f2170fc6-9366-446f-9fdb-07e1c75222d8 — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — board tool
- **Note:** FEAT-215 r15/r16 (lane, 2026-11-30): built committed-code verify (`--ticket T --range A..HEAD`). Commits 3ed42b7 (r15) + 067fce7 (r16), local, unpushed. Suite scripts/verify-feat-215-committed.mjs 28/28 (pre-change tree eba4d7a: K-cases FAIL; r15 tree: 5 FAIL K3c,K4b,K5g,K5h,K5i). Anti-regressions green: feat-170 93, closure-contract 104, contract-pass 119, mixed-state 32, bug-307 52, feat-191-flow 49, chokepoint 67; verify-independent-verification 1 FAIL (node_modules/.bin/ms symlink case) identical on pre-change tree = pre-existing. Clean-room 1 run 4ba60982 BROKEN (mode-only drift, symlink swap, A..B..junk, suite needs docs/bugs) -> fixed in 067fce7. Clean-room 2 run f2170fc6 BROKEN: a later NON-T commit renaming a T file leaves the frozen set as the old path DELETED; the new path is neither frozen nor bound, so a later rewrite of it keeps the HOLDS counting (freezeCommitted --no-renames; committedBindingDrift). TWO-BREAK STOP: not fixed. Next fix: follow renames from T-touched paths to HEAD (diff-tree -M base..HEAD) and bind the destination path. Size blocker for ticket verifies: whole-coverage diffs 3.4-3.7MB; 47de285 alone 2.8MB and names all 5 drain tickets. Detail: ~/.local/state/claude-station/drain-2026-11-29/finish-14.md

### 2026-11-30 — worker
- **revert:** Committed-code verify mode (067fce7, 3ed42b7; r15/r16) reverted in 2c28926: BROKEN, H4 rename gap, not prod-ready. Design kept in drain-2026-11-29/finish-13-plan.md and finish-14.md for later.
