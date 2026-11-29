# FEAT-126 (Questions half) — spec: a per-question view in the "Your requests" rail

- **Status:** Design spec (Questions half). Implementation and verification state is tracked on the parent ticket FEAT-126, not here.
- **Parent:** FEAT-126 (`docs/bugs/FEAT-126-your-requests-a-persistent-request-centred-status-view.md`)
  — the Tasks half (declared `orchard-request` → board-joined status) is built and
  IN-VERIFICATION. This spec adds the **Questions half**.
- **Request (verbatim, user, 2026-11-22):** "when i ask many q and many tasks given todo,
  ideallyl id have some uix way to see my own QA once answers come in, simialrly tasks which
  i eg requested feature or smtn and it currnet state etc" — pointed at a private bot
  project's sessions as the corpus to study.
- **Rule in force:** ARCH-010 (`docs/CONVENTIONS.md:7`) — the question↔answer binding is
  DECLARED by its owner (the answering agent), never inferred from chat by a heuristic.

---

## 1. What the real data says (hypothesis test FIRST)

**Corpus.** 21 transcripts for one private bot project, under the Claude Code projects dir
(`~/.claude/projects/`, the Linux-path dirs for that project; the three Windows-path
`C--Users-…` dirs hold only `sessions-index.json`, no transcripts). Of the 21, only
**3** carried any human-TYPED message (`promptSource:"typed"`); the rest are SDK/dispatched
subagent transcripts (`promptSource` ∈ sdk/system, `turnOrigin` task_notification) with no
human at the keyboard. Human-typed messages total: **N = 32**, concentrated in one long
WhatsApp/Twilio-number setup session plus two short ones. Real artifact, not a fixture.

**Measured (real user messages only, tool-results/injected context excluded):**

| Metric | Result |
|---|---|
| Asks per typed message | ≈ **1.0** (median 1). Only 4/32 messages carried >1 `?`, and reading them, the true distinct-ask count is ~1–2 (e.g. #31 = one change + one FYI). The `?`-sum of 32 is inflated by one `"????????"` frustration message and by `?` inside pasted web UI. |
| Answered in the VERY NEXT assistant reply | **29/29** messages that had any following reply (100%). None answered "later" across turns; none left unanswered before the next human message. |
| Wall time to first reply | median **18 s**, mean 19 s, max 42 s. |
| Tool-turns before the first text reply | median **1**, max 7. |
| Answer buried in a long reply | reply length median **~1000 chars**; only **5/29** replies exceeded 2000 chars. |
| Agents already emit `orchard-*` blocks here | YES, heavily: digest 391, status 737, finding 400, judgment 320, outcome 298, **ask 209**, **answer 65** (across these project dirs). NONE of them binds a user question to the answer. |

**Verdict on the hypothesis: REFUTED as stated, but the need is real and reframes the design.**
The hypothesis was that users pack several questions into one message and answers arrive late,
buried, or never. In this corpus the opposite holds: ~1 ask per message, answered in the next
reply within ~18 s, in a short reply. These are rapid interactive turn-by-turn exchanges, not
a dispatch-many-and-wait pattern.

**What the data DOES support** (the reframed need): across one session the user asked ~29
distinct things (CV wording, Twilio vs Meta, toll-free vs local, which menu, why the call
failed, business-name reuse…), each answered immediately and then **lost into a long chat
stream interleaved with tool calls, screenshots and pasted web dumps.** The value is not a
live "waiting for my answer" tracker (waiting is near-instant here) — it is a **retrospective,
scannable index: my question → its one-line answer → a jump link**, so the user can re-find
"what did I ask, and what was the answer" after the fact. This changes the emphasis below:
the dominant state is `answered` (new vs seen), not `waiting`.

**Design consequences of the data (each drives a decision in §3–§5):**
1. Optimise for RECALL, not for live waiting. The `waiting` state is real but rare/brief;
   `answered-new` vs `seen` is the axis that earns its pixels.
2. Binding is usually 1 question : 1 next-reply — simple — but ARCH-010 still forbids inferring
   it; the answering agent declares it (§2).
3. The answering agent in these sessions is the SAME agent replying directly (not an
   orchestrator dispatching lanes). The declaration surface must be emitted by whoever answers,
   in a plain interactive turn — not only by a dispatching orchestrator.
4. Agents will NOT open a formal `orchard-request` for a quick "whats toll free vs local". So
   without a safety net the Questions half would be nearly empty on exactly this corpus. The
   "not sorted yet" net (§4) is therefore REQUIRED, not optional — it is what makes the surface
   non-empty for the real pattern.

---

## 2. The declaration grammar (ARCH-010: owner-declared, never inferred)

Two facts must be owned: (a) that a user message contained a QUESTION, and what it was;
(b) that a given answer ANSWERS that question. Both are owned by the answering agent.

### Recommendation (one line)
**Extend the existing `orchard-request` block with `kind:"question"|"task"` (default `task`),
and add an optional `req:"REQ-N"` + `summary:"…"` pair to the existing `orchard-answer` block
to bind the answer to the question. Do NOT add a new sibling block.**

### Grammar

Question identity — reuse `orchard-request`, add `kind`:
```
{ "id":"REQ-7", "kind":"question", "title":"Toll-free vs local Twilio number?",
  "source":"<short quote>", "tickets":[] }
```
`kind` defaults to `"task"` when absent, so every existing declaration and every archived
block keeps its current meaning untouched. A `question` has no `tickets` by nature (it is
answered in prose, not by board work) but the field stays legal.

Answer binding — reuse `orchard-answer`, add a header line the parser lifts (the body stays
the always-shown deliverable prose, rendering unchanged):
```
````orchard-answer  req=REQ-7 summary="Local — toll-free needs US A2P, slower to approve"
Local. Toll-free numbers require A2P brand+campaign vetting before they send…
````
```
`req` binds to the question id; `summary` is the one-line answer the rail shows. Both optional;
absent `req` ⇒ the answer is an ordinary deliverable exactly as today. `summary` absent ⇒ the
rail falls back to the answer body's first sentence.

### Why extend, and why the sibling loses
- **ARCH-010 / one owner.** A new `orchard-qa` block would re-declare identity fields
  (`id`/`title`/`source`) that `orchard-request` already owns and re-declare the deliverable
  that `orchard-answer` already owns — a THIRD place able to hold a different title/answer.
  ARCH-010 rejects "replace N derivations with one more surface that still holds the fact."
- **Reuse, not a new primitive.** `orchard-request` already owns "the user asked for something
  and here is its identity + source"; a question is that, with `kind:"question"`. The store
  (`src/server/requests.ts`), the server observer (`agent-bridge.ts` `case 'assistant'`), the
  Dispatch `request=` key, and the rail join (`public/lib/requests-view.js`) all already exist
  and need only the thin `kind` passthrough — the keystone (store holds NO status) is preserved.
- **`orchard-answer` is already parsed and rendered** (response-blocks.js `CATEGORY_BLOCKS`,
  always-open). Adding two optional header fields is strictly additive to a live grammar; a
  sibling would need new parser, new render path, new fold rules.
- **The sibling's only win** — a single self-contained Q+A object — is outweighed: it splits
  the answer from the deliverable the user reads, so the agent would write the answer twice.

### What this is NOT (do not confuse the directions)
- `orchard-ask` = the AGENT asking the USER a decision (user→reply is the opposite direction).
  Out of scope here. 209 occurrences in the corpus — do not join them into the Questions half.
- `answer-source.mjs` / `answer-ledger.json` tracks when the USER answers an agent's ask on a
  TICKET (kind ∈ decision|question|counter). Opposite direction again; reuse its ONE-WRITER /
  typed-entry discipline as a pattern, not its data.

---

## 3. States, and who owns each

Each question row shows exactly one state, all JOINED LIVE (the request store still holds NO
status — ARCH-010 keystone unchanged):

| State | Meaning | Owner / how derived |
|---|---|---|
| `waiting` | question declared, no bound answer yet | derived: a `kind:"question"` request with no `orchard-answer` carrying `req=<id>` observed. Owner = absence of the answer fact. |
| `answered-new` | an answer is bound, the user has not opened it | answer binding owned by the answering agent (`orchard-answer req=`); "new" = not in the seen-set. |
| `seen` | the user has opened/jumped to the answer | **owned by the user's click.** A view-local fact — store client-side (localStorage keyed by `{sessionId, reqId, answerUpdatedAt}`), since "have I looked at this on this device" is not a shared truth and must not round-trip to a server store. If the answer is re-declared (updatedAt changes) it reverts to `answered-new`. |

`waiting` is rare per the data; render it quietly. `answered-new` is the state that should
draw the eye (a small unread dot), because recall is the job.

---

## 4. The "not sorted yet" safety net (data REQUIRES it)

A typed user message that the agent has NOT turned into any `orchard-request` (question or
task) shows in a muted **"not sorted yet"** group at the foot of the rail section: the message's
first line + its source jump-link, no fabricated state. This is honest (a gap, not a guess —
the FEAT-100 principle the parent ticket already cites) and it is what keeps the surface useful:
on the measured corpus the agent opened almost no formal requests for quick questions, so
without this net the Questions half renders empty on exactly the sessions the user pointed at.

Source of the net's rows: typed user messages are already identifiable in the transcript
(`type:"user"`, `promptSource:"typed"`, non-sidechain, content not a tool_result). The net lists
typed messages with no `source`-quote match against any declared request. This READS user
messages but it does NOT infer question boundaries or bind answers — it only says "you typed
this; nobody has sorted it yet," which is the absence of a declaration, not a reconstruction of
one. That keeps ARCH-010 intact (we are reporting an un-owned gap, not deriving the owned fact).

---

## 5. Render sketch (reuse only; no new card primitive)

"Your requests" rail section (`#railRequests`, already built) gains a **Questions** subgroup
above/beside the existing Tasks rows, using the same `.dg-item`/`<details>` idiom:

```
QUESTIONS
  ● Toll-free vs local Twilio number?        answered    ⤴
      Local — toll-free needs US A2P, slower to approve
    Why did the verification call fail?       answered    ⤴
      No webhook on the number; call dropped at 0s
  ○ Can I reuse company X's registration for product Y? waiting
  not sorted yet (3)
    › "whats toll free vs local"              ⤴
    › "is there any service to test calling…" ⤴

TASKS            (existing request rows, board-joined — unchanged)
  Twilio setup doc        idle · open
  …
```

- Unread dot `●` (moss `--live` or `--st-prog`) for `answered-new`; hollow `○` muted for
  `waiting`; no dot for `seen`.
- One-line answer = `summary` (fallback: answer body first sentence), clamped to one line.
- `⤴` reuses the existing `goToSource` deep-link (round-4 of the parent): to the answer block
  for a question (scroll + mark seen), and to the user message for a "not sorted yet" row.
- Collapsed-by-default body (`<details>`) for anything longer, same as the Tasks rows.
- Degradation: no questions declared and nothing unsorted ⇒ subgroup hidden, rail unchanged
  (purely additive, never emptier than today).

Visual verification required (parent's standing bar): drive the real rail in a headless browser
over a BUSY fixture modelled on the real corpus — ~29 questions, mix of answered-new/seen/
waiting, several "not sorted yet", both themes. DOM assertions alone are insufficient (memory:
UI needs visual review).

---

## 6. The injected-instruction change (which canonical file)

The declaration must be defaulted into the injected core or agents will not emit it (the
adoption risk the parent names). The file to change is **`docs/prompts/RESPONSE_FORMAT.md`**
(injected by `src/server/templates.ts#responseFormatSection`).

**Finding — correct the parent charter's assumption:** `RESPONSE_FORMAT.md` is NOT a mirror of
`~/projects/methodology`. `scripts/sync-methodology.mjs` syncs ONLY `WORKING_AGREEMENT.v*.md`
and `ROUTING.md`; `RESPONSE_FORMAT.md` has no canonical in the methodology repo and is edited
directly in `docs/prompts/`. So the Questions grammar is added by editing that file directly —
no `sync:methodology` step, no methodology-repo edit. (Watch the `verify:feat-084` byte budget,
cap 5900 B; the parent's Step 5 already sat at 5895/5900. The two new fields must be added by
compressing elsewhere or the budget must be raised in that verify — flag for the build lane.)

Add two sentences near the existing "Opening a request" line (§ above): (1) a question the user
asks is `orchard-request` with `kind:"question"`; (2) when you answer it, put `req=REQ-N` and a
one-line `summary=` on the `orchard-answer`.

---

## 7. Proof bar (observed true on REAL transcripts, not only a fixture)

- A declared `kind:"question"` request with a bound `orchard-answer req=` renders `answered`
  with the declared one-line summary and a working jump-link to the answer block. **Falsifier:**
  the answer summary is derived from chat prose the agent did not declare.
- An un-sorted typed user message appears under "not sorted yet" and NOWHERE claims a state.
  **Falsifier:** a question row invented from an undeclared message (ARCH-010 breach).
- `waiting` shows only while no bound answer exists; it flips to `answered-new` the moment the
  answer block is observed, and to `seen` only after a user click. **Falsifier:** `seen`
  achievable without a click, or `answered` shown with no declared binding.
- Replaying the real WhatsApp/Twilio session (annotate its ~29 asks with the declarations an
  agent SHOULD have emitted) yields a scannable index that lets a reader answer "what did I ask
  about toll-free vs local, and what was the answer" WITHOUT scrolling the stream. This is the
  user's actual request; test THAT, over the real transcript, in a real browser.
- The request store still holds NO status field after this change (key-set assertion, as the
  parent's store suite already enforces). **Falsifier:** a cached answer/state on RequestRecord.
- Busy-state (dozens of questions, mixed states, several unsorted) reads as a hierarchy in both
  themes. **Falsifier:** works only on a 1–2 question fixture (the WA sidebar-cap lesson).

---

## Appendix — exact sources read
- Corpus: six per-project dirs under `~/.claude/projects/` whose encoded path names identify
  one private bot project (its bot, website, a security-injection variant, two workspace
  checkouts, and a tmp uploader checkout) — 21 `*.jsonl` total; 3 with human-typed msgs;
  N=32 typed. (Dir names redacted: they encode the project name and an absolute home path.)
- Grammar/code: `docs/prompts/RESPONSE_FORMAT.md` (orchard-request/answer), `public/lib/response-blocks.js`
  (`CATEGORY_BLOCKS`), `src/server/requests.ts` (store, keystone), `public/lib/requests-view.js`
  (join), `scripts/lib/answer-source.mjs` (opposite-direction answer ledger — pattern only),
  `scripts/sync-methodology.mjs` (RESPONSE_FORMAT.md is NOT synced).

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/default run 5eaa8e47-f3bb-4e2c-90b0-053fc71ea5ec — VERDICT: BROKEN — mixed-state candidate bb159ad0f27b. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run dcbc115e-4669-4d3e-9857-dd782721dbf4 — VERDICT: BROKEN — mixed-state candidate 412e8d1e9495. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run 1bf0e39d-24cc-4b14-829f-dca2c0cf9a7b — VERDICT: BROKEN — mixed-state candidate b8e8c3f081ee. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/default run 59042863-9bb4-4070-b78d-7efbdc587df8 — VERDICT: BROKEN — mixed-state candidate 4b1b252e87b1. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 3db87e38-b324-41c3-8310-530888a7c4da — VERDICT: BROKEN — mixed-state candidate f255c1f26d69 — (c) reachable silent no-op: ⤴ to an offscreen uuid in a windowed transcript does nothing (goToSource no page-load); suites 164/0 but author jump suite never windowed. (a)#2 + (P) resume id-stability UNVERIFIED (no live CLI). See Activity 2026-11-24 verifying round 13.. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run 94030dd6-a3fc-4407-822c-432964a93b83 — VERDICT: BROKEN — mixed-state candidate 424951e38f4d. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/default run 40abc8f5-b74c-4e66-b1be-26f739d91355 — VERDICT: BROKEN — mixed-state candidate d1c5b65c4d53. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/default run ba49f3b2-3253-4d16-8d3a-c15c156a097e — VERDICT: BROKEN — mixed-state candidate 2cb9ec0ca515. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/default run 15726793-433c-40f5-bb7a-17d4fee4681e — VERDICT: BROKEN — mixed-state candidate 8d38d9b9c2fd. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run ab610627-9a89-4c35-b749-a7bc3e6a2095 — VERDICT: BROKEN — mixed-state candidate a7e5b68a4baf. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run e76b8d54-9b16-4042-97cf-32060906b782 — VERDICT: BROKEN — mixed-state candidate a021f73ca005. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/default run 892cb5e1-9e55-4225-9e92-f11c61c23854 — VERDICT: HOLDS — mixed-state candidate 095427d95025. Typed entry in verification-ledger.json; this line is an echo, not proof.
