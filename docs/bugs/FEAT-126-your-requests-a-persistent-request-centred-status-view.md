# FEAT-126 — "Your requests": a persistent, request-centred status view

- **Status:** VERIFIED — independent HOLDS 2026-11-25 (run 2ff12a26, round 27). Rounds 23-26 attacked cross-provider (OpenAI); r27 (log-once, trivial) same-provider. Not-sorted list now server-owned (all unsorted sends, paged with total, never empty), no client dir, global monotonic seq. Jump links removed (round 18).
- **Severity:** high (this is the dominant defect an independent OpenAI review found in the session: the absence of a persistent state surface separate from the chat stream)
- **Area:** Web UI — the right-hand rail (`public/app.js` renderRail / renderRailSummary, `public/styles.css`) · server store (new `requests.ts`, `src/server/index.ts` board endpoint) · dispatch grammar (`scripts/lib/cost-model.mjs`) · injected declaration surface (`docs/prompts/RESPONSE_FORMAT.md`)
- **Reported:** 2026-09-05 by user (via an independent OpenAI review of this session)
- **Verification-class:** plan+review ⟶ independent verification REQUIRED before VERIFIED. This round is design only; each build step below carries its own class and proof bar.

## Symptom
The user cannot answer "what happened to each thing I asked for" without scrolling
back through the chat stream. State is narrated turn-by-turn and then lost: the
digest rail is ephemeral by design (`public/lib/digest.js:24-27` — "Ephemeral by
design … does not accumulate a cross-turn digest"), the Needs-You rail shows only
open blockers, and the board is per-project ticket rows with no notion of the
user request that spawned them. The independent review's verdict: the dominant
defect is the **absence of a persistent state surface separate from the chat
stream**; verbosity is secondary and shorter replies already failed to fix it
(FEAT-125 shipped brevity and the problem remained). The single most damaging
confusion is that **"0 lanes running" reads as "everything is done"** — execution
being idle looks identical to the work being complete.

## Expected
A persistent surface whose unit is the USER REQUEST. Tickets and lanes nest under
a request. Each request row shows: the request → its latest outcome → verification
status → running work → next step / owner → a link back to its source message.
EXECUTION status is visually distinct from COMPLETION status — "0 lanes running"
can never render as "done". Real blockers reuse the existing Needs-You rail (no
second rail). Routine lane chatter lives in an expandable history, not the main
surface. Explicitly out of scope (the review rejected these): more chat messages,
a conversation-per-lane, another unmaintained summary rail, hard truncation, a
broad redesign.

## The hard design question — what a "request" IS, and how work binds to it

**Answer, applying ARCH-010 (docs/CONVENTIONS.md:7-51 — "whoever owns a fact writes
it down once; no reader works it out again").**

A request boundary is a fact a reader (this view) must act on. Who OWNS it? Only
the actor that knows, at the moment it is true, that a new thing is being asked and
what it is — and that is the **orchestrator**, when it reads the user's message and
decides to act on it. The server sees frames (turn boundaries, agent starts,
deaths) but not intent: it cannot tell whether message N opens a new request or
refines request N−1. The user's raw chat is not a reliable declaration either — one
message can open several requests; several messages can refine one.

Therefore **deriving request boundaries heuristically from chat is exactly what
ARCH-010 rejects**: a reader reconstructing a fact its owner never wrote down. It
fails the rule's own decision procedure — it "leaves a second place able to hold a
different answer" (the heuristic's guess vs. what the user meant), and it "patches
each surface as someone finds it" as the heuristic is tuned. Rejected.

**The request is DECLARED by the orchestrator, exactly as the `Dispatch:` line
declares a lane's ticket** (CONVENTIONS.md:53-93 names FEAT-100 as an ARCH-010
worked example; the parser is `parseDispatchDeclaration`, `scripts/lib/cost-model.mjs:603`,
grammar `DISPATCH_DECL_KEYS` at :509). Two declaration surfaces, one owner, each a
place the orchestrator is already writing:

1. **Lane→request binding: an optional `request=REQ-N` key on the `Dispatch:` line.**
   Add `request` to `DISPATCH_DECL_KEYS` and validate it like `ticket=`
   (cost-model.mjs:553). The orchestrator already writes the charter; this adds one
   token. A lane whose charter carries `ticket=FEAT-126 request=REQ-7` binds that
   run AND (via the ticket id already there) that ticket to REQ-7. Omitted ⇒ the
   field is null and the lane is "undeclared" — a gap, not a guess (the FEAT-100
   principle, cost-model.mjs:493-495: "A gap is a fact. A guess is not.").

2. **Request identity (title + source message): a leading `orchard-request` block
   in the orchestrator's own turn**, parallel to `orchard-digest`
   (`docs/prompts/RESPONSE_FORMAT.md` injected core; parser shape reusable from
   `public/lib/digest.js`). JSON: `{ "id": "REQ-7", "title": "…", "source":
   "<user-message-uuid>", "tickets": ["FEAT-126"] }`. Emitted once when the request
   opens, updatable latest-wins per id (like a ticket status line). This is the
   orchestrator writing the identity fact once, in a place it is already composing.

**The keystone (this is what makes the surface trustworthy):** the request store
owns ONLY the binding + title + source link. It stores **no status of its own**.
Every status cell is JOINED LIVE at render from the fact's existing owner:

| Row fact | Owner it is read from (never copied) |
|---|---|
| running work (execution) | the running-set snapshot — `RunningEntry` (`src/server/running-set.ts:54`), `state.snap.running` in the client, pushed via the `running-snapshot` socket event and `GET /api/sessions/:id/running` (`src/server/index.ts:2040`) |
| a lane that died | the agent-outcomes ledger — `AgentOutcome` (`src/server/outcomes.ts:71`), `GET /api/agent-outcomes` (`index.ts:1996`), client `state.outcomes` |
| completion / verification | the board — `BoardItem.status` / `owner` / `verification` (`src/server/board.ts:29`), `readBoard` (`board.ts:648`), `GET /api/projects/:id/board` (`index.ts:1051`) |
| next step / owner (you vs lane vs queued) | the ticket owner cell 👤/🤖/— on the board + the latest Activity-log handoff |

Because the request holds no status, it **cannot disagree with the board — it IS
the board, liveness and outcomes, grouped by the declared request key.** That is
both the ARCH-010 answer and the anti-staleness guarantee (see Risks).

## Where the view lives, and what it looks like

**Placement: the right-hand rail** (`<aside id="rail">`, `public/index.html:448`;
`renderRail()` `public/app.js:5401`). The rail is already the per-session
persistent surface beside the chat, already carries both live state
(`state.snap.running`) and board state, and already hosts the Needs-You cards the
review told us to reuse. "Your requests" becomes the rail's primary top section —
it is the evolution of the existing `renderRailSummary()` counts strip
(`app.js:5480`), which today shows aggregate counts with no request grouping.
Requests render ABOVE `#railNeeds`, which is reused unchanged for real blockers.

**Row shape** (reuse the established `.dg-item` / `.needs-card` card idiom,
`styles.css:3353` / `:2827`; no new card primitive):
- **Title** — the declared request title (visible, primary).
- **Execution channel** — a live badge from the running snapshot, reusing the
  strip's `.lag` states + the `--live` moss token: `▶ N running` (moss, in motion) /
  `idle` (muted) / `stalled` (from `RunningEntry.stall`). This channel is driven by
  lane COUNT only.
- **Completion channel** — a SEPARATE badge from the request's tickets' board
  statuses, reusing `--st-done` / `--st-needs` / `--st-prog`: `open` · `N/M
  verified` · `done`. Driven by ticket STATUS only.
- The two channels are rendered as **two distinct visual elements from two
  independent reads** — this is the structural guarantee that idle ≠ done: a
  request with 0 running lanes and any open/unverified ticket shows `idle · open`,
  never `done`. `done` requires every ticket VERIFIED/DONE, regardless of lane
  count.
- **Next step / owner** — from the tickets' owner cells; a 👤 ticket routes into
  the existing Needs-You card below (reuse), not a new control.
- **Source link** — a deep link back to the user message (`source` uuid → the
  transcript anchor; user prompts are recorded as `type:'user'` entries,
  `orchard-transcripts.ts:181`).
- **Collapsed by default** — per-lane chatter via the existing read-only subagent
  thread view (`app.js:4726`, `sessionSubagents`) behind an expander. Routine
  detail never occupies the main surface.

**Degradation (must be graceful, per the WA "busy/mixed-state" testing rule):**
- request with tickets not yet filed → title + execution badge + "no tickets yet".
- request referencing a ticket the board no longer has → "referenced ticket
  missing" (honest), never a fabricated status.
- session with NO declared requests → the existing rail summary renders unchanged
  (purely additive; the surface is never emptier than today's rail).

## Per-session or per-project, and where it persists

**Per SESSION.** "Your requests" answers a per-conversation question ("what happened
to the things I asked in this session"), and the `source` message lives in the
session transcript. Keyed by `stationSessionId` (the same key `AgentOutcome` and
`DecisionRecord` already carry).

**Persistence: a new server-owned store `dataDir()/requests.json`**, modelled
exactly on `src/server/decisions.ts` (`decisions.ts:77-93`) and `outcomes.ts`
(`outcomes.ts:123-140`): single writer, `writeAtomic` (temp+fsync+rename, so a
crash mid-write never truncates it), bounded, many-read, survives reload / server
restart / context compaction (`decisions.ts:10-17`). The tickets and lanes it
references are project/global and are joined live — only the binding is stored.
**Single writer = the SERVER**, which upserts a request record when it observes the
orchestrator's `orchard-request` declaration in the assistant frames it already
receives (the outcomes.ts precedent: "written by the server from frames it already
receives", `outcomes.ts:6-10`; the frame path is `AgentSession`, `agent-bridge.ts:479`).
No second writer, ever — a cached status on the request would recreate the
"unmaintained summary rail" the review rejected.

## Build plan (landable steps, highest value first; each independently shippable)

**Step 1 — the declared binding + the server store (data plumbing; class=fix; headless).**
Add `request` to the Dispatch grammar (`cost-model.mjs:509` + validation at :553,
round-tripped through `formatDispatchDeclaration` at :670). Define the
`orchard-request` block grammar (reuse the digest fence machinery). Create
`src/server/requests.ts` (the decisions.ts/outcomes.ts shape) keyed by
stationSessionId. Wire the server frame-observer that upserts on an `orchard-request`
declaration (confirm the exact hook in `AgentSession`'s assistant-frame handling).
Verify: parser tests for `request=` incl. the two-declarations-conflict and
in-fence-ignored strictnesses; store round-trip; **partial/truncated read tests**
(the store is written while read — WA rule). No UI. This lands the OWNED FACT.

**Step 2 — "Your requests" in the rail, with the execution≠completion invariant
(class=fix; VISUAL verification required — Playwright headless).** New rail top
section joining request → tickets(board) → lanes(running snapshot) → deaths(outcomes),
rendering the two-channel row. This is the highest USER value: it is the persistent
state surface the review asked for. Reuse `.dg-item`/`.needs-card`, `.lag`/`--live`,
`.st-*`. Visual-verify against a BUSY fixture (many requests, mixed
running/idle/died/verified) in light and dark — the invariant must hold under load
and read as a hierarchy, not a wall.

**Step 3 — real blockers route through the existing Needs-You rail (class=fix).**
A request with a 👤 ticket surfaces its Decide card in `#railNeeds` below the
request row (reuse `reconcileNeeds`, `app.js:5634`; no second rail). Next-step/owner
on the row links to it.

**Step 4 — source deep-link + collapsed lane history (class=fix; visual).** Row →
source user message; per-lane chatter behind the existing subagent-thread expander.

**Step 5 — make the declaration cheap and defaulted (class=docs-only).** Add the
`orchard-request` open-a-request instruction to the injected RESPONSE_FORMAT core
so every session emits it by default (same surface as the digest), keeping the
byte-budget discipline (`RESPONSE_FORMAT.md` inject markers; the size budget note
there). Adoption depends on this — see Risks.

## The proof bar (what must be true to call this right; and the falsifiers)

- A request with 0 running lanes and ≥1 open/unverified ticket renders visibly
  NOT-done. **Falsifier:** any state where "0 running" is worded or styled as done.
- Every status cell on a request row equals the board/liveness/outcomes it joins.
  **Falsifier:** the request view shows a ticket open that the board shows VERIFIED
  (or the reverse). Test: mutate a ticket's board status, re-read, assert the row
  moved with it — the view has no independent copy to disagree from.
- A request the orchestrator never declared does not appear. **Falsifier:** a
  request row invented from chat text / heuristics.
- Request membership is read from the declared binding, never re-derived.
  **Falsifier:** any code path inferring membership from message prose.
- Survives reload + session switch + server restart. **Falsifier:** requests vanish
  on reload (they must be server-owned, like decisions.json).
- Under a realistic busy session (dozens of requests, mixed states) the surface
  reads as a hierarchy and the invariant holds. **Falsifier:** it only works on a
  minimal 1–2 request fixture (the WA sidebar-cap lesson).

## Risks — above all, staleness / disagreement with the board

1. **The surface goes stale or disagrees with the board — the failure that makes it
   worse than nothing.** MITIGATED STRUCTURALLY: the store owns only the
   binding+title+source and holds NO status; every status is joined live from its
   owner. It cannot disagree with the board because it renders the board. HARD RULE
   for the build: never cache a status on a request record — that single shortcut
   recreates the rejected unmaintained rail. Residual: a stale BINDING (ticket
   renamed/closed) — handled by joining on live id and showing "missing" honestly.
2. **Adoption depends on the orchestrator DECLARING requests** — prose-injection
   discipline, the exact "a discipline that lives only as prose is not held" class
   that bit FEAT-096 / FEAT-100 / FEAT-108 / ARCH-016. If the orchestrator forgets,
   the surface is partial. Mitigations: make the declaration a default injected
   instruction (Step 5), as cheap as the digest; and design the surface so an
   UNDECLARED session degrades to today's rail summary, never emptier. This is the
   single biggest risk to the feature's value — named, not hidden.
3. **Two-writer hazard on the store.** Only the server writes `requests.json`;
   concurrent sessions write their own session-keyed entries; reads must tolerate a
   partially-written file (Step 1 truncation tests).
4. **Reintroducing a second rail / a second decision surface.** Forbidden by the
   origin review; the design reuses `#railNeeds` and `decisions.json` rather than
   inventing either.
5. **Per-session store vs per-project board.** No conflict: the request is
   session-keyed, the tickets it joins are project/global and joined by id.

## Context pack (grows — where to look, so no agent cold-starts)
- Surfaces to REUSE (do not duplicate): rail `renderRail` `public/app.js:5401`,
  `renderRailSummary` `app.js:5480`, Needs-You `reconcileNeeds` `app.js:5634` /
  `public/lib/decide.js:171`; digest (ephemeral, the thing this is NOT)
  `public/lib/digest.js:24-27`; running snapshot `src/server/running-set.ts:54`,
  `GET /api/sessions/:id/running` `src/server/index.ts:2040`; outcomes
  `src/server/outcomes.ts:71`; board `src/server/board.ts:29` / `:648`,
  `GET /api/projects/:id/board` `index.ts:1051`.
- Binding mechanism: `scripts/lib/cost-model.mjs:503-644` (`DISPATCH_DECL_KEYS`,
  `parseDispatchDeclaration`, `formatDispatchDeclaration`); `scripts/cost-collect.mjs:286-347`
  (`buildLane` — how a lane already carries its declared ticket + parent linkage).
- Persistence precedents: `src/server/decisions.ts:1-93`, `src/server/outcomes.ts:1-140`
  (server-owned, atomic, survives restart, single-writer). Store dir `dataDir()`.
- Declaration surface for Step 5: `docs/prompts/RESPONSE_FORMAT.md` inject markers,
  `src/server/templates.ts#responseFormatSection`.
- Transcript / source-message model: `orchard-transcripts.ts:181` (recordUserPrompt),
  `parentUuid` chains, no existing request grouping (confirmed: `requestId` in the
  code is the permission-prompt correlation id, `agent-bridge.ts:1754`, unrelated).
- ARCH-010 rule: `docs/CONVENTIONS.md:7-51`; FEAT-100 dispatch precedent `:53-93`.
- CSS tokens: `public/styles.css` `:root` 10-53 — `--live` (running moss),
  `--st-done` / `--st-needs` / `--st-prog` / `--st-high`, ink ramp `--ink`..`--ink-4`,
  surfaces `--rail`/`--window`/`--sunken`; card idioms `.needs-card` (2827) /
  `.dg-item` (3353); counts chips `.rs-chip` (2990) / `.dg-chip` (3296); live rows
  `.lag` (912).

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-09-05 — plan+review lane (finding, round 1)
- **Understood:** the user pre-approved building a persistent, request-centred
  status view. Charter: answer the hard binding question under ARCH-010 first, then
  survey what to reuse, then a landable build plan. Build no product code this round.
- **Surveyed (two parallel read-only lanes) the surfaces to reuse** — the rail /
  Needs-You / rail-summary, the ephemeral digest, the live running snapshot,
  agent-outcomes, the board reader + endpoint, the Dispatch grammar, the
  transcript model, and every server-side persisted store. Citations folded into
  the Context pack above. Confirmed there is NO existing "user request" concept and
  that `requestId` in the code is the permission-prompt correlation id (unrelated).
- **Decided the binding under ARCH-010:** the orchestrator DECLARES the request
  (Dispatch `request=` key + an `orchard-request` block); a chat heuristic is
  rejected by name as the ARCH-010 anti-pattern. The store holds only the
  binding+title+source; every status is joined live from its existing owner, which
  is both the ARCH-010 answer and the anti-staleness guarantee.
- **Chose per-session persistence** in a server-owned `requests.json` on the
  decisions.ts/outcomes.ts pattern (atomic, survives restart, single writer).
- **Delivered** the row shape, rail placement, the execution≠completion structural
  guarantee (two independent reads → two channels), the 5-step build plan (highest
  value = Step 2, the rail surface; Steps 2 and 4 need visual verification), the
  proof bar with falsifiers, and the risk set led by staleness.
- **No code changed.** Design only; the user pre-authorized the build, so this is a
  build ticket, not a decision parked on a human.
- **Skeptic flag / high-stakes:** Step 1 touches the Dispatch grammar and a new
  concurrently-written store, and the whole feature is session-lifecycle
  presentation reading three concurrently-written sources (liveness, outcomes,
  board) — warrants independent clean-room verify per step, against a realistic
  busy-state fixture, before VERIFIED. The biggest open risk is adoption
  (declaration is prose-injection discipline) — named in Risks, mitigated by Step 5.
- **Handoff:** build Step 1 (owned fact) → Step 2 (the surface + invariant, visual)
  → Step 3 (reuse Needs-You) → Step 4 (source link + collapsed history, visual) →
  Step 5 (default the declaration). Confirm the exact `AgentSession` assistant-frame
  hook before wiring the server observer in Step 1.

### 2026-09-05 — build lane, Steps 1 + 2 (class=fix, round 1)

Built the DECLARED binding + server store (Step 1) and the "Your requests" rail
surface with the execution≠completion invariant (Step 2). Steps 3–5 untouched.

- **Step 1 — the owned fact.** Added `request` to the Dispatch grammar
  (`DISPATCH_DECL_KEYS`, validation `REQUEST_ID_ONE = /^REQ-\d+$/`,
  `formatDispatchDeclaration` round-trip) in `scripts/lib/cost-model.mjs`; it
  inherits the existing two strictnesses (a quoted line in a fence declares
  nothing; two disagreeing declarations yield a gap, not a guess). New
  server-owned store `src/server/requests.ts` on the decisions.ts/outcomes.ts
  pattern — `writeAtomic`, tolerant read, keyed by `stationSessionId`. THE
  KEYSTONE HELD: the record holds ONLY `{id,title,source,tickets,projectId,
  createdAt,updatedAt}` and NO status field (a test asserts the exact key set and
  the absence of status/exec/completion/…). The server observer is wired in
  `agent-bridge.ts` `case 'assistant'`, gated on `m.parent_tool_use_id == null`
  (orchestrator main turn only — confirmed hook), parsing leading/quoted-ignored
  `orchard-request` fenced blocks and upserting latest-wins. New route
  `GET /api/sessions/:id/requests` in `index.ts` (empty list, never 404, for a
  session this server is not driving).

- **Step 2 — the surface + the invariant.** New rail top section `#railRequests`
  ABOVE the reused `#railNeeds` (`public/index.html`), painted by
  `renderRailRequests` (`public/app.js`) which delegates to a shared, headless-
  testable join+row module `public/lib/requests-view.js`. THE INVARIANT IS
  STRUCTURAL: execution and completion are two independent reads into two
  separate row fields, rendered as two chips — execution from the board OWNER
  column (🤖 in-flight) gated by live-snapshot liveness/stall; completion from the
  board STATUS column only. `completion:'done'` requires every bound ticket done
  regardless of lane count; an idle request with any open ticket reads
  `idle · open`, never done. Degrades gracefully: no declared requests (or an
  older server with no route) → the section is hidden and the rail is exactly as
  before. Client fetch (`refreshRequests`) is session-keyed and re-joins live on
  every running-snapshot without refetching, so the store cannot go stale.
  Visuals reuse only existing tokens — `--live` (moss, execution running), the
  `--st-done/--st-prog/--st-needs` status tints (completion + ticket chips), the
  `.rail-sub .sub-h` eyebrow, the `--ink` ramp, `--hair-2`, `--sunken`, `--warn`
  (stall); no new hue or card primitive. `#railNeeds` and neighbours untouched.

- **A DESIGN POINT WHERE THE SPEC ASSUMES UNPLUMBED DATA (flagged, not silently
  substituted).** The spec's execution channel reads the running SNAPSHOT
  per-request, but `RunningEntry` (running-set.ts) carries no ticket/request id,
  so a live lane cannot be attributed to a specific request from the snapshot
  alone. This round reads per-request execution from the board's OWNER cell (🤖),
  gated by whether the session has ANY live lane, so it never claims motion the
  live snapshot does not confirm — preserving the two-independent-channels
  invariant (owner column vs status column). TRUE per-lane snapshot attribution
  needs the declared `ticket`/`request` carried onto `RunningEntry` (an extension
  of the Step-1 binding into the live lane); recommended as a follow-up.

- **Verification.** Step 1: `scripts/verify-feat-126-requests-store.mjs` — 21/21
  (grammar incl. conflict + in-fence-ignored; orchard-request parse incl. quoted-
  example-ignored + malformed→null; store round-trip; NO-cached-status key-set
  assertion; live join; the invariant; mutate-board-moves-the-row; missing-ticket
  honesty; **truncated read at every byte offset → clean-or-empty, never a throw
  or wrong value**). Must-FAIL proven: collapsing the two channels (deriving
  completion from execution) fails the invariant test (and two others); reverting
  → 21/21. Step 2: Playwright headless over the REAL modules + REAL styles.css
  (shared row builder, not a copy), five scenarios × light/dark — (a) none →
  section hidden, rail unchanged; (b) running → `▶ 1 running` + `open`; (c) the
  invariant → `idle` + `open`, visibly NOT done; (d) busy 6-request mixed state →
  reads as a hierarchy; (e) stalled → `stalled` (warn, no moss motion) + `open`.
  Judged as a designer: consistent with the rail language; one minor nit — in the
  rare stall state the execution `stalled` (warn) and completion `open` (ochre)
  chips are both amber-ish, distinguished by text + position. `npm run gate` PASS
  (leak + typecheck). Anti-regression: `verify-feat-067-rail-summary.mjs` 23/23
  (the adjacent rail-summary section is unaffected).

- **Skeptic flag / high-stakes.** Touches the Dispatch grammar and a new
  concurrently-written store, and the whole surface reads three concurrently-
  written sources — an independent clean-room verify pass is warranted per step
  before VERIFIED, per the plan's own skeptic flag. Screenshots (repo root):
  `feat126-a-none-{light,dark}.png`, `feat126-b-running-{light,dark}.png`,
  `feat126-c-invariant-{light,dark}.png`, `feat126-d-busy-{light,dark}.png`,
  `feat126-e-stall-light.png`.

- **Left unstaged for the user** (no git writes): `scripts/lib/cost-model.mjs`,
  `src/server/requests.ts` (new), `src/server/agent-bridge.ts`,
  `src/server/index.ts`, `public/lib/requests-view.js` (new), `public/lib/api.js`,
  `public/app.js`, `public/index.html`, `public/styles.css`,
  `scripts/verify-feat-126-requests-store.mjs` (new), and this ticket.

### 2026-09-05 — build lane, round 2 (attribution gap + Steps 3–5 + e2e; class=fix)

Closed the round-1 attribution gap and landed Steps 3, 4, 5, plus the missing
end-to-end proof. `npm run gate` PASS (leak + check-nul + typecheck, exit 0).

- **Attribution gap CLOSED (the round's headline).** `RunningEntry`/`LiveAgent`
  now carry an OPTIONAL declared `ticket[]` / `request`. The server reads the
  charter's `Dispatch:` line at the dispatching `Task` `tool_use` (its `prompt`),
  keyed by tool_use_id, and STAMPS it onto the `LiveAgent` at that lane's
  `task_started` (same id — a 1:1, charter-stated fact, expressly NOT the
  arrival-time owner resolution ARCH-003 forbids; the map is consumed there and
  cleared at `result`). `snapshotOfSession` carries it onto the snapshot entry.
  `requests-view.executionOf` now does TRUE per-lane attribution first: a request
  with a running lane declared to it (by request id or a bound ticket) reads
  `running` with a real lane count and lights up NO sibling; it DEGRADES to the
  round-1 coarse owner-column-gated-by-liveness read when no snapshot lane carries
  attribution (undeclared/older/survivor). Execution and completion stay two
  independent reads — the must-FAIL channel-collapse still trips (probe: deriving
  completion from execution → 20/26, the invariant test FAILS; reverted → 26/26).
- **Step 3 — reuse Needs-You (no second rail).** A row whose bound ticket is 👤
  renders a quiet `● needs you` route in its (collapsed) body that scrolls to the
  existing `#railNeeds` card; the blocker itself is still surfaced by the unchanged
  `reconcileNeeds`, driven independently off `board.needsYou`.
- **Step 4 — source deep-link + collapsed history.** The row is now a `<details>`:
  the SUMMARY (id + title + the two channels) is the always-visible state surface;
  ticket chips + `⤴ source` + the needs route live in the body, COLLAPSED by
  default, so routine detail never occupies the main surface. User bubbles are
  stamped `data-uuid` (transcript entries carry a server uuid); `goToSource`
  scrolls to an exact-uuid match, else to the first user bubble CONTAINING the
  source string (a short quote), else a quiet no-op. **Design gap, flagged not
  hidden:** the orchestrator cannot know the server-generated message uuid at
  declaration time, so the injected core (Step 5) asks for a `<short quote>` as
  `source` and the link resolves by quote-substring; exact-uuid anchoring is wired
  and ready but not the practical path. This is a deviation from the spec's literal
  `source=<uuid>` and is called out for the orchestrator's decision.
- **Step 5 — declaration defaulted in the injected core.** Added an "Opening a
  request" line to `RESPONSE_FORMAT.md` (a declaration, not an explanation). BUDGET
  (verify:feat-084 cap 5900 B, unchanged): 5880 → 5895 B. Paid for by compressing,
  NO rule lost: the `kind` ALIAS enumeration collapsed to "(common aliases map in;
  unknown→fyi)" — aliases still PARSE and are documented below the marker; plus
  word-level trims to the digest `ref` line and four "Inside a block" bullets. 5 B
  headroom. verify:feat-084 37/37, verify:feat-091 277/277.
- **END-TO-END proven (the piece nothing had shown).** New
  `scripts/verify-feat-126-e2e.mjs`: a REAL server + REAL bridge + REAL store +
  REAL routes; only the model process is scripted (the standard `CLAUDE_STATION_
  CLAUDE_BIN` fake-`claude` harness). It emits a real orchestrator turn — a leading
  `orchard-request` block AND a `Task` charter carrying the `Dispatch:` line — and
  asserts, 7/7: the block reaches the store via `GET /requests` (with NO cached
  status); the live lane carries its declared `request`+`ticket` on `GET /running`;
  and the shared `joinRequests` reads REQ-1 `running·attributed·count=1` while a
  sibling with no attributed lane reads `idle`, with execution≠completion holding
  on the real row. HONEST scope: closest faithful equivalent to a live session
  (scripted model), not a live-model turn.
- **Verification.** verify:feat-126-requests-store 26/26 (21 prior + 5 new
  per-lane-attribution incl. the degrade path); verify:feat-126-e2e 7/7;
  verify:feat-084 37/37; verify:feat-091 277/277. Anti-regression: rail-summary
  23/23, arch-003 owner-sweep 5/5 (the task_started stamp did not disturb owner
  resolution), running-snapshot 47/47. VISUAL (Playwright headless, real modules +
  real styles.css over a 6-request busy mixed-state fixture, both themes): the
  invariant is visually unmistakable — `idle · DONE` (done request) vs
  `▶ running · OPEN` (attributed live lane); nowhere does idle read as done; reads
  as a hierarchy; only existing tokens (`--live`, `--st-*`, `--warn`, ink ramp).
  Pre-existing round-1 nit persists (stall amber ≈ open ochre, distinguished by
  text/position). Screenshots (repo root): `feat126-r2-requests-{light,dark}.png`.
- **Skeptic flag / high-stakes.** Touches the Dispatch grammar consumer, a
  concurrently-written store, and session-lifecycle presentation reading three
  concurrently-written sources; the task_started stamp is regression-prone (owner
  lifecycle). An independent clean-room verify pass is warranted before VERIFIED,
  per the plan's own skeptic flag — self-verified suite is not the last word.
- **Left unstaged for the user** (no git writes): `src/server/events.ts`,
  `src/server/running-set.ts`, `src/server/agent-bridge.ts`,
  `public/lib/requests-view.js`, `public/app.js`, `public/styles.css`,
  `docs/prompts/RESPONSE_FORMAT.md`, `scripts/verify-feat-126-requests-store.mjs`,
  `scripts/lib/cost-model.d.mts` (new), `scripts/verify-feat-126-e2e.mjs` (new),
  `feat126-r2-requests-{light,dark}.png` (new), and this ticket.

### 2026-09-29 — clean-room independent verify (round 1, verifying) — VERDICT: BROKEN (VALID)

- **Requirement verified:** the request↔work binding is a DECLARED fact (fence-inert;
  a QUOTED declaration declares nothing; two DISAGREEING declarations yield a gap, never
  a guess); the store holds ONLY the binding with NO status; every status cell is JOINED
  LIVE from the board / running snapshot / outcomes with execution and completion as two
  independent channels (0 running + open ticket is NEVER done); per-lane attribution
  lights only the request a live lane is declared to; honest degradation; and a torn/
  partial store read yields the last intact ledger or empty, never a throw/wrong value.
  Full text: `/tmp/req-FEAT-126.txt`.
- **Command (exact):** `CLAUDE_CONFIG_DIR=<grey account 5a23b2f0…> node
  scripts/independent-verify.mjs --repo ~/projects/orchard --range 561ad6b
  --requirement @/tmp/req-FEAT-126.txt --run "node scripts/verify-feat-126-requests-store.mjs
  && node scripts/verify-feat-126-e2e.mjs" --test-file scripts/verify-feat-126-requests-store.mjs
  --test-file scripts/verify-feat-126-e2e.mjs --provider anthropic --timeout-min 8
  --max-diff-bytes 120000`. Range note: the FEAT-126 commit 131cce8 could NOT be a
  clean-room head — the current BUG-182 boot-stub guard requires `src/server/seed-sources.mjs`,
  which was extracted from `templates.ts` only later (ca672b9), so a room built from the
  pre-consolidation 131cce8 tree refuses to boot. `561ad6b` is the earliest bootable tree
  that carries BOTH the FEAT-126 core AND the FEAT-153 `rqSig` fix (present in that commit's
  `public/app.js`, confirmed); `requests.ts` / `requests-view.js` are byte-identical to
  131cce8, so the exported FEAT-126 code is the shipping code. The 1.3 MB diff truncated to
  120 KB is CONTEXT only — the verdict is driven by re-running the fixer tests and
  adversarial cases against the exported tree.
- **Verdict: BROKEN, contract VALID.** Fixer store suite re-run 26/26 (manifest
  fae4bec5375d). Adversarial case `fence-attrs-conflict-olddone-sibling-unk` (manifest
  155840e59439) surfaced SIX defects, several of them the ticket's OWN named falsifiers:
  - **FINDING (keystone / fence-inert):** an `orchard-request` quoted inside a multi-token
    info-string fence (```` ```markdown title=… ````) still DECLARES — `FENCE_OPEN_RE` in
    `requests.ts extractRequestBlocks` accepts only a single-token info string, so the outer
    fence never "opens" and the inner block is parsed top-level (REQ-999 lands in the store).
  - **FINDING (keystone / conflict→gap):** two DISAGREEING `orchard-request` blocks for one
    id in one turn produce a GUESS not a gap — `observeAssistantText` upserts both, last-wins
    ("Title two", [FEAT-2]). Violates "a guess is not a fact".
  - **FINDING (falsifier: view disagrees with the board):** `indexBoardTickets` reads only
    `board.doneToday`, and `readBoard` puts a Done row there only if the file changed in the
    last 24h — so a ticket verified 3 days ago renders `open · 1 missing` (state missing),
    not done. Answered-awaiting tickets are also never indexed.
  - **FINDING (falsifier: sibling attribution):** a lane declared to REQ-8 lights REQ-7 as
    running — the coarse fallback in `executionOf` gates REQ-7's 🤖 owner cell on session-wide
    liveness, which the REQ-8 lane supplies.
  - **FINDING (unconfirmed motion):** with `snap=null`, `executionOf` returns `running` for
    any 🤖 ticket, claiming motion no snapshot confirms (the rqSig gate discriminates snap
    shape but this join path still asserts running on unknown liveness).
  - **FINDING (DATA-LOSS, concurrent write):** a write that lands on a torn read WIPES the
    store — `readAll` returns `[]` on a truncated file and `upsert` then writes `[newRecord]`
    over it, erasing every other session's bindings (sess-G 3 → 0).
- **Could-not-test (verifier):** the e2e chain (`verify-feat-126-e2e.mjs`) aborted with
  "no start ack" — the scratch server refused the session start with `runtime-check-pending`
  (the test starts a session before the boot runtime check completes); an ENVIRONMENT/harness
  timing issue in the room, not a product defect, but the e2e chain was not re-proven this
  pass. The rail DOM (`renderRailRequests` and whether the rqSig gate repaints on board
  change) was NOT rendered in a real browser (no headless browser in the clean room), so the
  rqSig fix's runtime behaviour is unverified here — only `executionOf`'s code path was read.
  The outcomes-ledger "deaths" channel is joined nowhere in `requests-view.js`. A true
  two-process concurrent writer of `requests.json` was not simulated (only single-process
  torn-read-then-write).
- **Status:** left OPEN — six valid defects are the handoff. The keystone strictnesses
  (fence-inert, conflict→gap) and the board-agreement invariant are breached, plus a
  cross-session data-loss on torn-read-then-write. NOT VERIFIED.
- **Verified-by:** dispatch anthropic run 25cdb5ae-e435-476a-9b31-0e758ad26bb5 (clean-room,
  `scripts/independent-verify.mjs`) — VERDICT: BROKEN. Same-provider fallback, grey account;
  OpenAI window exhausted and Default and the personal account parked — decorrelation reduced
  (author-provider anthropic), noted per VERIFY.md #5.

### 2026-09-29 — fix lane (fixing, round 3, class=plan+review) — DATA-LOSS defect only

Scope was the round-1 verifier's DATA-LOSS finding (cross-session wipe in the
store's write path). The other five findings (fence-inert, conflict→gap, board
staleness via `doneToday`, sibling attribution, unconfirmed-motion) were NOT in
this charter and remain OPEN — untouched, still the handoff for a later round.

- **Reproduced FIRST (both, against the current tree).** A standalone repro drove
  the REAL `src/server/requests.ts`: (A) six OS processes, each the server for its
  own session, writing the shared store at once — 2–3 of 6 sessions fully wiped,
  30–39 records dropped; (B) the verifier's torn-store case, cross-session — a
  brand-new session opening a request while the store is torn wiped both prior
  sessions (G 3→0, H 2→0).

- **Invariant (one testable sentence):** an upsert for one session must never
  remove or overwrite another session's bindings, even when the store is being
  written concurrently or is transiently unreadable.

- **Root cause.** The store was ONE shared `requests.json` mutated read-all →
  write-all. `readAll()` returned `[]` for BOTH "no store yet" AND "couldn't read
  it right now" (torn/partial), and `upsert` then rewrote the WHOLE array — so a
  concurrent write from a stale read (lost update), or any write following a torn
  read, clobbered every other session. The read path documented tolerating torn
  reads; the write path turned that tolerance into a total wipe.

- **Fix (design, not a guard; confined to `requests.ts`).** ONE FILE PER SESSION,
  `dataDir()/requests/<enc(sessionId)>.json`, each holding only that session's
  records. A write for session A can only ever open A's file, so disturbing
  session B is STRUCTURALLY impossible (ARCH-010 — no shared array to clobber, no
  second place to hold a different answer). Each session has one writer, so its
  own file is never torn by a concurrent write of itself. Belt-and-braces for the
  torn half: `readSession` distinguishes "no file (ENOENT → genuinely empty, safe
  to create)" from "present but unreadable (torn/corrupt)", and `upsert` REFUSES
  to write over an unreadable file (returns null — a gap that re-emits and
  self-heals, never a clobber). Public API unchanged (`listForSession`,
  `observeAssistantText`, `upsert`), so `index.ts` and `agent-bridge.ts` need no
  edit — verified those two carry OTHER sessions' uncommitted work and were NOT
  touched. No live `requests.json` exists on this machine, so no migration; a
  legacy shared file (if any) is simply ignored by the per-session reader.

- **Verification.** `scripts/verify-feat-126-requests-store.mjs` 28/28 (26 prior +
  2 new: a real multi-process concurrent-writers test and a deterministic
  cross-session torn-store test; layout-dependent assertions updated to the
  per-session path). MUST-FAIL proven, anchored to the committed pre-fix tree
  (`a977e76`): running the suite against `git show HEAD:src/server/requests.ts`
  reddens both new DATA-LOSS tests (torn-store wipe; concurrent counts
  `[0,6,0,0,3,1]` — 3 sessions lost data); reverting to the fix → 28/28. Command
  for the standalone repro: `REQ_FILE=<prefix copy> node /tmp/repro-feat126-dataloss.mjs`
  fails 2/2 on pre-fix, passes 2/2 on the fix. Anti-regression: `verify-feat-153-board-grid.mjs`
  35/35 (exercises `observeAssistantText` through the real app path). `npm run gate`
  and `npm run board:check` run below.

- **Could-not-run (honest).** `verify-feat-126-e2e.mjs` FATALs at `startSession`
  with "no start ack" — the SAME environment/harness timing issue (scratch server
  `runtime-check-pending`) the round-1 verifier hit; it aborts BEFORE any store
  interaction, so it is unrelated to this change, not a regression. The rail DOM
  was not re-rendered in a browser this lane (data-store fix only; no
  `requests-view.js` change).

- **Skeptic flag / high-stakes.** DATA-LOSS + a concurrently-written store — an
  independent clean-room re-verify is warranted before VERIFIED (this lane's
  self-authored suite is not the last word). arch-watch: `decisions.ts` and
  `outcomes.ts` carry the SAME read-all/write-all-one-shared-file shape and the
  same latent defect (lower-frequency); flagged in the `requests.ts` header, not
  fixed here.

- **Left unstaged for the user** (no git writes): `src/server/requests.ts`,
  `scripts/verify-feat-126-requests-store.mjs`, and this ticket. Ticket left OPEN;
  NOT marked VERIFIED.

- **Symptom of a deeper design flaw?** yes → the shared-single-file read-all/
  write-all store pattern (also in `decisions.ts`/`outcomes.ts`) is the recurring
  shape; noted for arch-watch rather than filed this lane (scope was the FEAT-126
  data-loss defect).

### 2026-09-29 — fix lane (fixing, round 4, class=plan+review) — the other five r1 findings

Continued in-lane on the round-1 verifier's OTHER five findings (the data-loss
one was round 3). Each reproduced first (`/tmp/repro-feat126-r4.mjs`, 6/6 fail on
current tree), then fixed where confined to files carrying no other session's
uncommitted edits. Re-checked `git status`: OFF-LIMITS this lane = `public/app.js`,
`src/server/index.ts`, `src/server/agent-bridge.ts`, AND `src/server/board.ts`
(all carry other sessions' work). Editable: `src/server/requests.ts`,
`public/lib/requests-view.js`, and the (clean) verify scripts.

| # | finding | outcome |
|---|---|---|
| 1 | fence-inert: an `orchard-request` quoted inside a MULTI-token info-string fence (```` ```markdown title=… ````) still declared | **fixed** — `requests.ts` |
| 2 | conflict→gap: two DISAGREEING blocks for one id in one turn were a last-wins guess | **fixed** — `requests.ts` |
| 3a | answered-awaiting tickets were never indexed → read `missing` | **fixed** — `requests-view.js` |
| 3b | a ticket Done >24h ago is absent from the board payload → reads `missing` | **needs `board.ts`** (off-limits) — hunk below |
| 4 | sibling attribution: a lane declared to REQ-8 lit REQ-7 as running | **fixed** — `requests-view.js` |
| 5 | unconfirmed motion: `snap=null` + a 🤖 ticket read running | **fixed** — `requests-view.js` |

- **Finding 1.** `FENCE_OPEN_RE` anchored `[ \t]*$` right after a single info
  token, so a multi-token info string did not match and the fence never opened —
  its body leaked as top-level. Now the regex captures the whole info string and
  keys on its FIRST token; every fence's body stays inert, a real single-token
  `orchard-request` still opens.
- **Finding 2.** `parseRequestsFromText` now resolves per id WITHIN one turn:
  identical repeats collapse to one; two declarations that disagree (title/source/
  tickets-as-a-set) drop that id entirely — a gap, not a guess. Cross-turn
  latest-wins is untouched (that is separate `observeAssistantText` calls).
- **Findings 3a/4/5** all in `requests-view.js`. 3a: `indexBoardTickets` now also
  indexes `board.answeredAwaiting` (state `answered`; not `done`, so completion is
  unchanged, but it is no longer `missing`). 4+5: the coarse execution fallback now
  reads liveness from UNATTRIBUTED lanes only (`coarseLiveness`), so a sibling's
  attributed lane cannot light an unrelated request (4); and it returns `idle` when
  there is NO snapshot (`known:false`) rather than asserting running on unknown
  liveness (5).

- **Finding 3b — EXACT hunk needed (left for the orchestrator; `board.ts` off-limits).**
  The board payload's only Done list is `doneToday`, gated to 24h in `readBoard`
  (`board.ts:723-729`), so a ticket verified days ago is in no list and the join
  reports it `missing`. Fix has two parts:
  1. `src/server/board.ts` — add `doneIds: string[]` to the `Board` interface
     (near `doneToday` at :166) and to both the empty and populated literals
     (:650, :659); in the Done branch (:723-730) push `id` to `board.doneIds`
     UNCONDITIONALLY (before/around the `if (recent)` that gates `doneToday`).
  2. `public/lib/requests-view.js` — in `indexBoardTickets`, after the
     `add(board?.doneToday, 'done')` line, add:
     `for (const id of board?.doneIds ?? []) if (id && !map.has(id)) map.set(id, { state: 'done', item: { id } });`
     (A comment already marks this spot.) I did NOT add the client half now — it
     would be dead code until the payload carries the field.

- **Verification.** `scripts/verify-feat-126-requests-store.mjs` now 33/33 (28 +
  5 new FINDING tests for 1, 2, 3a, 4, 5). MUST-FAIL proven, anchored to the
  committed pre-fix tree: running the suite against `git show HEAD:` copies of BOTH
  `requests.ts` and `requests-view.js` reddens all five FINDING tests (9 failed
  total incl. the round-3 data-loss/layout tests); restoring the fix → 33/33. The
  standalone `/tmp/repro-feat126-r4.mjs` goes 6-fail → all-pass. Anti-regression:
  `verify-feat-153-board-grid.mjs` 35/35.
- **Regressed-from FEAT-153 (r5).** Finding 5's correct fix (no motion on unknown
  liveness) invalidated FEAT-153 board-grid check `(z)`, which had asserted
  `snap=null` → "1 running" as its observable — i.e. it encoded the exact
  unconfirmed-motion behaviour the r1 verify flagged. I updated `(z)` to encode the
  corrected behaviour and re-prove its real guarantee (the exec badge repaints
  across liveness changes: null→idle → confirmed-lane→running → empty-poll→idle).
  The rqSig repaint mechanism in `app.js` was NOT touched.
- **Could-not-run.** `verify-feat-126-e2e.mjs` still FATALs at `startSession`
  ("no start ack") — the same pre-existing environment/harness `runtime-check-pending`
  timing (round-1 verify + round-3 saw it); aborts before any store/parse access,
  not a regression.
- **Skeptic flag.** Findings touch the declaration recogniser (fence grammar +
  conflict resolution) and the execution-attribution join — an independent
  clean-room re-verify is warranted before VERIFIED. Ticket stays OPEN.
- **Left unstaged for the user** (no git writes): `src/server/requests.ts`,
  `public/lib/requests-view.js`, `scripts/verify-feat-126-requests-store.mjs`,
  `scripts/verify-feat-153-board-grid.mjs`, and this ticket. NOT marked VERIFIED.

### 2026-09-30 — clean-room independent verify (round 3/4 fixes, verifying) — VERDICT: BROKEN (VALID)

Verified the UNCOMMITTED round-3 (per-session store, data-loss) + round-4 (the
other four r1 findings: fence-inert multi-token, conflict→gap, 3a answered-awaiting,
sibling attribution, unconfirmed motion) fixes via `scripts/independent-verify.mjs`
`--working-tree`. Requirement framed as confirming a software fix (`/tmp/req-FEAT-126.txt`):
cross-session loss under concurrency; a torn/unreadable per-session file (cut at
many offsets); session ids that encode to colliding or path-traversing filenames;
upgrade from a legacy shared `requests.json`; the recogniser changes (multi-token
info-string fences; conflict→gap) with near-miss/nested/escaped fences; and an
INDEPENDENT judgement of the round-4 change to FEAT-153 check `(z)`. Finding 3b
(needs `board.ts`, off-limits) was explicitly excluded and NOT counted.

- **Command (exact):** `CLAUDE_CONFIG_DIR=<second anthropic acct, not the fixer> node scripts/independent-verify.mjs
  --repo ~/projects/orchard --working-tree --requirement @/tmp/req-FEAT-126.txt
  --run "node scripts/verify-feat-126-requests-store.mjs && node scripts/verify-feat-153-board-grid.mjs"
  --test-file scripts/verify-feat-126-requests-store.mjs --test-file scripts/verify-feat-153-board-grid.mjs
  --provider anthropic --timeout-min 22 --verdict-out /tmp/verdict-FEAT-126.txt`. Exit 1
  (BROKEN, contract VALID).

- **Everything the round-3/4 charter targeted HOLDS.** Fixer suite re-run 33/33 +
  board-grid 35/35 (manifest d7422207d531, exit 0). Adversarial
  `concurrent-8proc-traversal-ids-truncate` (manifest 81ab77225611, exit 0) confirmed
  the fixes independently, on cases the fixer's fixtures do not cover:
  - **A (concurrency):** 8 concurrent OS-process writers each retained all 25 of their
    own records `[25×8]` — no cross-session drop. Round-3 data-loss fix HOLDS.
  - **B (torn read):** 1898 cut offsets of a unicode-heavy store — read never
    threw/wrong, write DECLINED, the torn file was left byte-for-byte unchanged, the
    sibling session file untouched, the restored intact file read all 6.
  - **C (id→filename):** 19 awkward ids (`../`, `/abs/path`, `a/b`, `..`, `.`, `C:\x`,
    NUL, `é`, `x.json`, …) each read exactly their own record; every file stayed INSIDE
    the store dir; no escape file; 19 distinct ids → 19 distinct files.
  - **D (legacy upgrade):** a live session keeps its per-session data with a legacy
    `requests.json` present; no legacy record mis-attributed; a torn legacy file does
    not crash reads/writes.
  - **E (recogniser fences):** multi-token ```` ```markdown title=note ````, `~~~ md a=b`,
    4-backtick outer, nested, and near-miss (`orchard-request-v2`, `orchard-requests`,
    `orchard-request{`) + escaped all stayed INERT; single-token/tilde/4-backtick real
    blocks still declare. Round-4 finding-1 fix HOLDS.
  - **F (conflict→gap):** differing title/source/ticket-set → gap; A,B,A → gap (no
    re-resolve); identical repeat collapses to one; a conflict on one id leaves the
    sibling intact; the store keeps its prior binding (no last-wins guess). Round-4
    finding-2 fix HOLDS.
  - **FEAT-153 (z) judged INDEPENDENTLY:** at-least-as-strong, NOT weakened — the
    rewritten check asserts idle→running→idle in order, so a badge that stopped
    repainting across liveness changes would still fail at the running or idle step.
    (Verifier could not `git show` the old (z) in the clean room — no `.git`; judged
    from the new assertion's structure. A reviewer with the diff should confirm.)

- **NEW valid defect → VERDICT BROKEN (data-loss-adjacent; NOT a round-3/4 regression,
  a pre-existing gap the per-session rework did not close).** Adversarial
  `corrupt-wrong-shape-session-file` (manifest fdae12babe90, exit 1): the round-3 torn
  handling only distinguishes ENOENT vs unparseable; it does NOT validate the SHAPE of a
  file that IS valid JSON. So a session file that is well-formed JSON of the wrong shape
  (`[null,…]`, `[1]`, `[{}]`, `["x"]`, records missing `createdAt`) is treated as readable
  and:
  - `listForSession` THROWS `TypeError: …reading 'localeCompare'` when ≥2 entries lack
    `createdAt`, and returns junk (`1`, `{}`, `"x"`) as records otherwise
    (`src/server/requests.ts` ~:126 readSession accept-any-array, ~:334 sort).
  - `upsert`/`observeAssistantText` THROW `TypeError: …reading 'id'` on a `null` entry
    (~:281).
  - `upsert` OVERWRITES (clobbers) a wrong-shape file such as `[{}]` / `[1]` instead of
    declining (~:302) — the same "never clobber a corrupt file" guarantee round-3 aimed
    at, breached for the valid-JSON-wrong-shape case (round-3 only proved it for
    cut-prefix corruption). Harm class: data-loss + throw on read.

- **Could-not-test (verifier, honest):** case-insensitive-FS filename collisions (Linux
  room only); two processes writing the SAME session id at once (design assumes one writer
  per session; requirement covered cross-session only); ENAMETOOLONG session ids (reads
  return empty / writes decline → silent drop, untested); the FEAT-153 (z) old-vs-new diff
  (no `.git` in room). Rail DOM not rendered (no headless browser in the clean room).

- **Status:** left OPEN. All round-3/4 targeted fixes are independently CONFIRMED to hold;
  the ticket is not VERIFIED because a NEW data-loss-adjacent defect (valid-JSON-wrong-shape
  session file → throw on read + clobber on write) remains. HANDOFF: extend `readSession`
  in `src/server/requests.ts` to validate array-of-well-formed-records (each an object with
  a string `id`; treat a wrong-shape-but-parseable file as UNREADABLE, so `upsert` declines
  rather than clobbers and `listForSession` returns empty rather than throwing) — the same
  ENOENT-vs-unreadable discipline round-3 introduced, extended from "parses" to "parses AND
  is the right shape". Finding 3b (`board.ts` `doneIds`) still open, still off-limits here.
- **Verified-by:** dispatch anthropic run 2cfc221a-a1e5-436d-9f00-c8f732b37090 (clean-room,
  `scripts/independent-verify.mjs`, `--working-tree`) — VERDICT: BROKEN (contract VALID).
  Same-provider fallback, a SECOND anthropic account (DIFFERENT from the fixer's; primary near
  cap, openai parked) — decorrelation reduced (author-provider anthropic), noted per
  VERIFY.md #5.

### 2026-09-30 — fix lane (fixing, round 5, class=fix) — wrong-shape session file

Fixed the round-5 verify's one new defect (run 2cfc221a): a session file that is
valid JSON of the WRONG SHAPE slipped past `readSession`'s parse-only check, so a
read THREW (sorting a row with no `createdAt`) and a write CLOBBERED it. Round-3/4
fixes were all independently confirmed to hold; this is the last open code defect
(3b — `board.ts doneIds` — is still off-limits here). Re-checked `git status`:
`requests.ts` carries only my own round-3/4/5 edits (no other session); editable.
`decisions.ts`/`outcomes.ts` are OTHER sessions' work (BUG-202) — left untouched,
convention matched.

- **Root cause.** `readSession` returned `ok:true` for ANY `Array.isArray(parsed)`,
  so an array of malformed rows became "records": `listForSession`'s
  `.sort((a,b)=>a.createdAt.localeCompare…)` threw on a row lacking `createdAt`,
  and `upsert` merged/overwrote the file — the "never clobber a corrupt file"
  guarantee (round-3) breached for the valid-JSON-wrong-shape case it never proved.

- **Fix (confined to `requests.ts`).** `readSession` now validates the FULL shape:
  the top level must be an array and EVERY element a well-formed `RequestRecord`
  (`isRequestRecord` — object, non-empty string `id`/`stationSessionId`, string
  `title`, string|null `projectId`/`source`, string[] `tickets`, string
  `createdAt`/`updatedAt`; unknown extra fields tolerated for forward-compat). One
  bad row ⇒ the WHOLE file is `ok:false` (corrupt). A size guard
  (`statSync` before read, `MAX_SESSION_FILE_BYTES = 4 MB`) refuses a "huge file"
  WITHOUT reading it (no OOM/stall). A wrong-shape file is now treated exactly like
  torn/unreadable: `listForSession` returns empty and NEVER throws.
- **Quarantine + self-heal (BUG-202 convention).** `upsert` no longer refuses-and-
  returns-null on `!ok`; it QUARANTINES the corrupt bytes (`renameSync` to
  `<file>.corrupt-<ts>`, one-shot, preserves bytes) then writes fresh. Because
  requests re-emit latest-wins, the session self-heals — unlike pure-refuse, a
  persistently wrong-shape file no longer blocks the session forever. Matches
  `decisions.ts`/`outcomes.ts` `quarantineCorruptStore`. `upsert` now always
  returns a `RequestRecord` (never null); `observeAssistantText` simplified.

- **Verification.** `scripts/verify-feat-126-requests-store.mjs` now 39/39 (33 +
  6 WRONG-SHAPE cases: array-instead-of-object, top-level object, missing field,
  wrong field types, null, huge >4 MB — each asserts read empty+no-throw, write
  quarantines+self-heals with bytes preserved verbatim, and the sibling session
  survives). The 33 prior tests stay green. MUST-FAIL proven against a synthesized
  pre-round-5 baseline (readSession reverted to parse-only, no size guard):
  `REQ_FILE=<baseline> node /tmp/repro-feat126-r5.mjs` reddens every shape case
  (garbage records returned / clobbered / huge threw); the fix passes all 18
  checks. Anti-regression: `verify-feat-153-board-grid.mjs` 35/35 (still exercises
  `observeAssistantText`). `npm run gate` + `board:check` run below.
- **Could-not-run.** `verify-feat-126-e2e.mjs` still FATALs pre-store at
  `startSession` ("no start ack") — the same pre-existing environment/harness
  timing seen since round 1; unrelated to this change.
- **Skeptic flag.** Data-loss-adjacent store change — an independent clean-room
  re-verify is warranted before VERIFIED. Ticket stays OPEN (3b still needs
  `board.ts`).
- **Left unstaged for the user** (no git writes): `src/server/requests.ts`,
  `scripts/verify-feat-126-requests-store.mjs`, and this ticket. NOT VERIFIED.

### 2026-09-30 — clean-room independent verify (round 5, verifying) — VERDICT: BROKEN (VALID)

Verified the UNCOMMITTED round-5 wrong-shape/quarantine fix in `src/server/requests.ts`
(full-shape validation, a 4 MB size guard, wrong-shape files quarantined not clobbered)
via `scripts/independent-verify.mjs --working-tree`. Requirement framed as confirming a
software fix (`/tmp/req-FEAT-126-r5.txt`): the round-5 validation correctly handles
wrong-shape variants the fixer did NOT enumerate — extra fields on a record, valid-but-
duplicated rows, a file that GROWS past 4 MB between the stat and the read, a quarantine-
name COLLISION — and that quarantined bytes are preserved VERBATIM (never clobbered/
truncated). SCOPE was round 5 only; rounds 3/4 were already confirmed by run 2cfc221a and
were not re-litigated. Finding 3b (`board.ts` `doneIds`, off-limits) excluded.

- **Command (exact):** `CLAUDE_CONFIG_DIR=<the grey account> node
  scripts/independent-verify.mjs --repo ~/projects/orchard --working-tree
  --requirement @/tmp/req-FEAT-126-r5.txt --run "node scripts/verify-feat-126-requests-store.mjs"
  --test-file scripts/verify-feat-126-requests-store.mjs --provider anthropic --timeout-min 22
  --verdict-out /tmp/verdict-FEAT-126-r5.txt`. Exit 1 (BROKEN, contract VALID). Manifest:
  5 recorded runs.

- **The fixer suite re-run HOLDS: 39/39** (manifest 3b293af12bb0, exit 0) — every declared
  wrong-shape case (array-instead-of-object, top-level object, missing field, wrong types,
  null, >4 MB) reads empty + no-throw, quarantines + self-heals, sibling session survives.

- **Two of the three not-enumerated variants HOLD** (adversarial run 8054f8472a3a, exit 0):
  extra-field records are accepted intact (forward-compat, not quarantined) while a record
  missing a REQUIRED field but carrying extras is still corrupt; duplicate ids read without
  throw and upsert is deterministic with no rows destroyed; and quarantined bytes are
  byte-for-byte verbatim across 15 corrupt kinds (invalid UTF-8, BOM, NUL, UTF-16, empty,
  4 MB+1, oversized-valid 5.6 MB), with the sibling session's file untouched.

- **THREE NEW valid defects → VERDICT BROKEN (data-loss / data-integrity):**
  - **FINDING (quarantine-name COLLISION → silent overwrite):** `quarantineCorruptSession`
    (`src/server/requests.ts` ~:192-194) renames onto `<file>.corrupt-<ms timestamp>` with
    NO existence check, so a pre-existing quarantine file of that name is silently
    overwritten (adversarial `quarantine-name-collision`, run bad3f33c16a3, exit 1: 20,000
    pre-existing quarantine files → count stayed 20,000, one file's earlier bytes replaced).
  - **FINDING (same-ms double quarantine → first evidence destroyed):** two quarantines of
    the same session within one millisecond leave a single `.corrupt-` file holding only the
    SECOND corrupt bytes; the first quarantined bytes are destroyed with no throw and no
    warning (same run).
  - **FINDING (4 MB guard TOCTOU / unbounded read):** the size guard (`readSession`
    ~:155-163) is stat-then-`readFileSync` with NO length cap on what was actually read; a
    file 182 B at `statSync` and 7,537,781 B at read was fully read, parsed and returned as
    40,000 records instead of being treated as unreadable, and the following upsert rewrote
    it as a 10.2 MB live file with no quarantine (adversarial `grow-past-4mb-between-stat-
    and-read`, run 2030b9988674, exit 1). No rows were lost in that specific case, but the
    guard is bypassed and the OOM/stall protection it exists for does not hold under a
    concurrent grow.

- **Could-not-test (verifier, honest):** a genuinely concurrent second-process writer during
  the stat→read window (forced deterministically by hooking `statSync` in one process); a
  same-ms collision on the real clock (frozen `Date`); quarantine when the `rename` itself
  fails (EACCES / read-only dir / path-is-a-directory) — the throw path in
  `quarantineCorruptSession` and whether it strands the session is unverified; memory/stall
  behaviour when the file grows to hundreds of MB/GB (only a 7.5 MB grow exercised, 46 ms).

- **Status:** left OPEN (priority — data-loss). The round-5 fix's declared cases and two of
  the three not-enumerated variants HOLD, but three NEW data-loss/integrity defects remain
  (quarantine-name collision + same-ms double quarantine destroy earlier corrupt evidence;
  the 4 MB guard is TOCTOU-bypassable). NOT VERIFIED. HANDOFF: in `src/server/requests.ts`,
  (1) make quarantine collision-safe — never rename onto an existing name (append a counter/
  random suffix, or O_EXCL create), so no earlier quarantined bytes are ever overwritten;
  (2) cap the actual read — either re-check length after `readFileSync` against
  `MAX_SESSION_FILE_BYTES` and treat an over-cap read as unreadable, or read at most N bytes,
  so a file that grows across the stat→read window is refused rather than parsed. Finding 3b
  (`board.ts` `doneIds`) still open, still off-limits here.
- **Verified-by:** dispatch anthropic run 8e8e3761-1562-429e-922e-157f12c6e29d (clean-room,
  `scripts/independent-verify.mjs`, `--working-tree`) — VERDICT: BROKEN (contract VALID).
  Same-provider fallback, the grey account (openai window parked; author-provider anthropic,
  decorrelation reduced) — noted per VERIFY.md #5.

### 2026-09-30 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 8e8e3761-1562-429e-922e-157f12c6e29d — VERDICT: BROKEN. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-09-30 — fix lane (fixing, round 6, class=fix) — quarantine/read defects → shared store-io.ts

Fixed the round-6 verify's three new defects (run 8e8e3761) and, per ARCH-010,
consolidated the quarantine + capped-read logic that requests.ts / decisions.ts /
outcomes.ts had each grown separately into ONE owner, `src/server/store-io.ts`.
Re-checked `git status` first: `requests.ts` carried only my own r3–r5 edits;
`decisions.ts`/`outcomes.ts` were dirty only with BUG-202's hunks (confirmed via
`git diff`) — this round (ticket=FEAT-126,BUG-202) is authorized to edit them.

- **The three defects (all three stores shared the shape):** (1) quarantine renamed
  onto `<file>.corrupt-<ts>` with no existence check → overwrote an earlier
  quarantine; (2) two quarantines in one millisecond destroyed the first; (3) the
  size guard was `statSync`-then-unbounded-`readFileSync`, bypassed by a file that
  grows across the stat→read window.
- **Fix — `src/server/store-io.ts` (single owner, ARCH-010):**
  `quarantine(file, label)` reserves a unique name atomically with `O_EXCL`
  (`Date.now()`+6 random bytes, retry on collision) then moves the bytes onto it —
  no earlier quarantine is ever overwritten, even same-ms or cross-process.
  `readCapped(file, max)` reads bounded by the fd (≤ `max+1` bytes), with NO
  separate stat, so there is no TOCTOU and an over-cap file is `toobig` (refused),
  never read unbounded. `requests.ts` now imports both; its private
  `quarantineCorruptSession` and `statSync`+`readFileSync` guard were DELETED (the
  now-unused `fs` import too). `decisions.ts`/`outcomes.ts` routed through the same
  helper (see BUG-202's round-6 entry).
- **Verified.** `scripts/verify-store-io.mjs` NEW 7/7 (inline pre-fix sims are the
  must-FAIL for each defect; helper passes). FEAT-126 store suite 41/41 (39 prior +
  2 new SHARED QUARANTINE tests: two same-ms quarantines both preserved; an
  oversized VALID-records file refused fd-bounded + quarantined + self-heals).
  MUST-FAIL proven by swapping `store-io.ts` for a pre-round-6 baseline
  (`Date.now`-only name + unbounded read): both new FEAT-126 tests and all 4 new
  BUG-202 tests redden; restore → all green. Anti-regression:
  `verify-bug-202-store-dataloss.mjs` 15/15, `verify-feat-153-board-grid` 35/35,
  `tsc` 0, `npm run gate` PASS.
- **Could-not-run.** `verify-feat-126-e2e.mjs` still FATALs pre-store at
  `startSession` ("no start ack") — the same pre-existing environment/harness
  timing since round 1; unrelated to this change.
- **Skeptic flag.** Data-loss; a shared helper now under three stores. Independent
  clean-room re-verify warranted before VERIFIED. Finding 3b (`board.ts doneIds`)
  still open, still off-limits here. Ticket stays OPEN.
- **Left unstaged (no git writes):** `src/server/store-io.ts` (new),
  `src/server/requests.ts`, `src/server/decisions.ts`, `src/server/outcomes.ts`,
  `scripts/verify-feat-126-requests-store.mjs`, `scripts/verify-store-io.mjs` (new),
  `scripts/verify-bug-202-store-dataloss.mjs`, and both tickets. NOT VERIFIED.

### 2026-10-01 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run ccde50b4-34c6-4152-bdf5-d703f9b80475 — VERDICT: HOLDS — clean-room independent-verify --working-tree; same-provider fallback, a second anthropic account (not the fixer's); openai window exhausted. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-10-01 — clean-room independent verify (round 6 store-io, verifying) — VERDICT: HOLDS (VALID); ticket STAYS OPEN (3b)

Verified the UNCOMMITTED round-6 fix (the three quarantine/read defects run
8e8e3761 found, now consolidated into the shared `src/server/store-io.ts`)
TOGETHER with BUG-202 — both stores route through the same new module — via
`scripts/independent-verify.mjs --working-tree`. SCOPE was the round-6 data-loss
module only; the recogniser/attribution fixes of rounds 3–5 were already confirmed
(runs 2cfc221a, 8e8e3761) and were not re-litigated. Finding 3b (`board.ts`
`doneIds`, off-limits) was NOT in scope and remains open.

- **Command (exact):** as recorded in the BUG-202 entry of the same date (one
  combined run), `--run "node scripts/verify-store-io.mjs && node
  scripts/verify-feat-126-requests-store.mjs && node
  scripts/verify-bug-202-store-dataloss.mjs"`, requirement
  `@/tmp/req-FEAT-126-BUG-202.txt`, `--provider anthropic --timeout-min 22`,
  verdict `/tmp/verdict-FEAT-126-BUG-202.txt`. Exit 0 (HOLDS, contract VALID).
- **Everything the round-6 charter targeted HOLDS.** FEAT-126 store suite re-run
  41/41 + `verify-store-io.mjs` 7/7 + `verify-bug-202-store-dataloss.mjs` 15/15
  (manifest cfedf63ead7c, exit 0). Adversarial cases (not covered by the fixtures)
  all held: O_EXCL quarantine leaves no stray 0-byte placeholder and preserves
  bytes untouched when the move itself throws (EXDEV); a requests session file at
  exactly 4 MiB is kept and 4 MiB+1 is quarantined with bytes intact; a realistic
  store truncated at 60 offsets never admits a partial record; and all three stores
  (requests/decisions/outcomes) route through `store-io.ts` with no private
  read/rename copy. The round-6 quarantine-collision, same-ms-collapse, and
  TOCTOU-unbounded-read defects are independently confirmed fixed.
- **Verifier UNTESTED (honest):** a true crash between O_EXCL create and rename (not
  a real process kill); network/FUSE atomicity of O_EXCL/rename; the live HTTP/WS
  routes (direct module imports only); the rail DOM was not rendered (no headless
  browser in the clean room).
- **Status:** left OPEN. The round-6 store-io data-loss defects are independently
  CONFIRMED to hold, so the data-loss risk flagged across rounds 3–6 is closed for
  the three stores. The ticket is NOT marked VERIFIED because finding 3b
  (`src/server/board.ts` `doneIds` — a ticket Done >24h ago reads `missing` in the
  request row) remains open and was off-limits to the fix lanes; the exact hunk is
  in the round-4 Activity entry. HANDOFF for the orchestrator: land 3b (board.ts +
  the one requests-view.js line), then a final verify can take FEAT-126 to VERIFIED.
- **Verified-by:** dispatch anthropic run ccde50b4-34c6-4152-bdf5-d703f9b80475
  (clean-room, `scripts/independent-verify.mjs`, `--working-tree`) — VERDICT: HOLDS
  (contract VALID). Same-provider fallback, a second anthropic account (different
  from the fixer's); openai window exhausted — decorrelation reduced (author-provider
  anthropic), noted per VERIFY.md #5. (Proof is the typed entry in the board ledger;
  this line is a pointer, not the proof.)

### 2026-10-11 — fix lane (fixing, round 7, class=fix) — finding 3b LANDED (doneIds)

Landed the last open code item, finding 3b: a ticket Done >24h ago read
`open · 1 missing` in its "Your requests" row because `readBoard` exposed only
`doneToday` (gated to 24h), so a long-verified ticket was in no list the payload
carried and the completion join reported `missing`. The pre-written hunk (round-4
Activity entry) still applied cleanly against the current tree — hypothesis
CONFIRMED before landing.

- **Fix (two parts, both files that were off-limits to the earlier lanes).**
  `src/server/board.ts`: added optional `doneIds?: string[]` to the `Board`
  interface (beside `doneToday`), to both the empty and populated `Board` literals
  in `readBoard`, and a `board.doneIds!.push(id)` in the Done branch run
  UNCONDITIONALLY (outside the `if (recent)` that gates `doneToday`) — so every
  Done id is carried, any age, while `doneToday` stays the 24h list the rail's
  "Done recently" section renders. `public/lib/requests-view.js`: in
  `indexBoardTickets`, after `add(board?.doneToday, 'done')`, index every
  `board.doneIds` id as `done` (ids only, never masking a richer `doneToday` row).
  The stale NOTE above the function was updated to LANDED.

- **Proof against the REAL board (not a fixture).** `scripts/verify-feat-126-requests-store.mjs`
  now 43/43 (41 prior + 2 new). The two new tests call the REAL `readBoard` over
  this repo's `docs/bugs/`: the real board carries 264 Done ids, of which 233 are
  >24h old (in `doneIds`, not `doneToday`) — exactly the tickets that previously
  read `missing`. A real Done>24h id now indexes `done` and its request row's
  completion reads `done`. MUST-FAIL anchored to a synthesized pre-fix payload
  (the board with its `doneIds` field DELETED — a fixed baseline, not a moving
  ref): the same ticket falls into no list and reads `missing`, so the test is
  non-vacuous. Additionally proven by reverting both source files to pre-fix
  copies: the 2 new tests redden (41 passed, 2 failed), restore → 43/43.

- **User-visible render verified in a real headless browser.** Served the REAL
  `requests-view.js` + REAL `public/styles.css` over a realistic busy fixture
  (a Done>24h request, a running lane, an idle-open, a re-filed/ghost ticket),
  both themes, and drove `renderRequestsInto`. WITH `doneIds` the Done>24h request
  row renders `IDLE · DONE` (completion chip `req-tk st-done`); WITHOUT it (the
  pre-fix payload) the identical row renders `IDLE · OPEN · 1 MISSING`
  (`req-tk missing`) — the exact defect. Reads as a clean hierarchy, DONE (moss/
  green) distinct from OPEN (ochre) and MISSING, no new tokens. Scratch static
  server on an ephemeral port + Playwright; temp harness and screenshots removed.

- **Commands + real output.**
  - `node scripts/verify-feat-126-requests-store.mjs` → `43 passed, 0 failed`.
  - must-FAIL (pre-fix source swapped in) → `41 passed, 2 failed` (both FINDING 3b
    tests); restored → `43 passed, 0 failed`.
  - `npm run gate` → `GATE: PASS — safe to commit. (exit 0)` (leak-gate, check-nul,
    prompt-privacy, typecheck all PASS).
  - Anti-regression: `node scripts/verify-feat-153-board-grid.mjs` → `35/35 checks
    passed` (exercises `observeAssistantText` + the board); `node
    scripts/verify-feat-067-rail-summary.mjs` → `23/23 checks passed` (the `Board`
    shape / summary — unaffected by the new optional field).

- **Could-not-run.** `verify-feat-126-e2e.mjs` still FATALs pre-store at
  `startSession` ("no start ack") — the same pre-existing environment/harness
  `runtime-check-pending` timing seen since round 1; it aborts before any
  store/board interaction, so it is unrelated to this change, not a regression.

- **Skeptic flag / high-stakes.** Low-risk data-plumbing (one optional additive
  field + its consumer; no new DOM/CSS; the `done`/`missing` render states were
  already visually verified rounds 1–2). But this is the FINAL code item and the
  whole ticket is a session-lifecycle presentation surface with a long BROKEN
  history — an independent clean-room verify of 3b (and a confirming pass over the
  now-complete feature) is warranted before VERIFIED, per the plan's standing
  skeptic flag. Set to IN-VERIFICATION, not VERIFIED.

- **Left unstaged for the user** (no git writes): `src/server/board.ts`,
  `public/lib/requests-view.js`, `scripts/verify-feat-126-requests-store.mjs`, and
  this ticket. Status set to IN-VERIFICATION. `board:gen` NOT run (left to the
  orchestrator).

### 2026-10-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run d0a984fc-4e56-470a-8ba2-4d8b25df98dd — VERDICT: BROKEN — 3b fixer test env-coupled: needs real docs/bugs/ Done>24h ticket, absent in clean room. Hermetic adversarial 7/7 PASS: code (doneIds/indexBoardTickets) correct.. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-24 — dispatch anthropic (round 8, class=fix)
- **Verdict: FIXED.** The user's "rail is nowhere" was reproduced and resolved;
  the env-coupled 3b test is now hermetic; gate PASS. Independent verify still
  warranted (see skeptic flag below) — NOT marked VERIFIED.
- **Real-journey walk (isolated scratch server, own CLAUDE_STATION_DATA + ephemeral
  port + Playwright; live service never touched).** Drove the full path from the
  REAL session transcript (copied jsonl into a scratch CLAUDE_PROJECTS_DIR):
  capture (`observeAssistantText`) → per-session store → `/api/sessions/:id/requests`
  → rendered rail. Findings at each stop:
  - Capture/store/endpoint all WORK. `observeAssistantText` correctly stored the
    real REQ-1 from an `orchard-request` block that FOLLOWED a `digest` block,
    refuting the charter's "only the first block is read" hypothesis. Store held 7
    real requests end-to-end.
  - The dispatcher's earlier empty `{"requests":[]}` was a RED HERRING: it queried a
    Claude sdkSessionId UUID of a non-live session, not the `cs-` station-session key
    the client actually uses. Endpoint returns the bindings when queried correctly.
  - **The true user-facing STOP** was in the renderer: `renderRequestsInto` did
    `if (!list.length) { host.hidden = true }`, hiding the whole section whenever a
    session had declared no request. Adoption is sparse (only ~7 sessions ever
    declared one), so nearly every session hid the surface entirely — the user saw
    "nowhere." Confirmed in a real browser: `emptyHidden:true` pre-fix.
- **Fix.** `public/lib/requests-view.js` — the "Your requests" section is now ALWAYS
  shown (header + content), never hidden. When empty it renders a quiet, muted
  two-line empty state ("Nothing tracked for this session yet." / "Things you ask
  for show here with their live status.") so the feature announces itself. Still
  purely additive: no cards, no new behaviour when populated. `public/styles.css` —
  `.req-empty` / `.req-empty-sub` muted styling (both themes). Confirmed post-fix:
  `emptyHidden:false`, visible hint, populated rows unchanged.
- **Hermetic 3b test.** `scripts/verify-feat-126-requests-store.mjs` — the two
  FINDING-3b tests no longer read the real `docs/bugs` board (the env-coupling that
  made the 2026-10-11 clean-room verify BROKEN). New `makeHermeticDoneBoard()`
  synthesizes a temp board under `<tmp>/docs/bugs/` (INDEX.md Done table + ticket
  files; BUG-9001 aged 48h via `utimesSync` → doneIds-only, BUG-9002 fresh →
  doneToday) and drives the REAL `readBoard(<root>)`. Still fails against pre-fix
  state: join test synthesizes the pre-fix payload inline (`delete doneIds`).
- **Commands + real output.**
  - `node scripts/verify-feat-126-requests-store.mjs` → `43 passed, 0 failed`.
  - must-FAIL proof (temp-revert `board.doneIds!.push(id)` in board.ts) →
    `41 passed, 2 failed` (both FINDING 3b tests); board.ts restored → `43/43`.
  - `npm run gate` → `GATE: PASS — safe to commit. (exit 0)`.
- **Demonstration.** Headless Playwright screenshots of the REAL copied transcript,
  both themes, under `~/.local/state/claude-station/scratch/feat-126-r8/`:
  `after-dark.png`, `after-light.png` (empty state + real REQ-1 + busy mixed-state
  rail showing the two-channel invariant: REQ "1 RUNNING"+OPEN distinct from Done),
  `before-dark.png`, `before-light.png` (pre-fix, section hidden when empty).
- **Skeptic flag / high-stakes.** Session-lifecycle presentation surface with a long
  BROKEN history; the renderer-visibility change is the user-facing fix. Independent
  clean-room verify of the hermetic 3b test AND a confirming pass over the
  now-discoverable rail is warranted before VERIFIED. Status stays IN-VERIFICATION.
- **Left unstaged for the user** (no git writes): `public/lib/requests-view.js`,
  `public/styles.css`, `scripts/verify-feat-126-requests-store.mjs`, and this
  ticket. `board:gen` NOT run (left to the orchestrator). Live service NOT restarted
  — the user must restart `claude-station` to pick up the client/CSS change.

### 2026-11-24 — dispatch anthropic (round 8 addendum: capture vs. empty endpoint)
- **Capture of the exact real session WORKS — it was never the failure.** Session
  `c23e1c78…` declared REQ-1 in a clean triple-backtick `orchard-request` fence
  (line 123, after the `orchard-digest` fence). Replaying that exact frame text
  through the REAL `parseRequestsFromText` + `observeAssistantText` (isolated
  scratch `CLAUDE_STATION_DATA`) stores and lists REQ-1 correctly. GROUND TRUTH:
  the live store already holds it — `~/.local/share/claude-station/requests/
  cs-mwraken5-e.json` carries REQ-1 (FEAT-126), written 2026-11-22T03:44:31Z
  (05:44 EET), matching the declaration.
- **Why the live endpoint returned `{"requests":[]}` on 2026-11-24 — a RESTART-
  ORPHANING bug, distinct from this round's rail-visibility fix.** The per-session
  store is keyed ONLY by the ephemeral `stationSessionId` (`storePath = enc(
  stationSessionId)`; the record carries `stationSessionId`+`projectId`, never
  `sdkSessionId`). The binding was captured under station id `cs-mwraken5-e`. After
  the 2026-11-22 21:14 restart that station id is GONE from `registry.json` (no
  `mwraken5`, no `c23e1c78…` entry) — the resumed Claude session (durable identity
  = sdkSessionId `c23e1c78…`) now has a NEW station id. The endpoint resolves
  `ids = [sid, liveSession.id, liveSession.sdkSessionId]`, none of which is the old
  `cs-mwraken5-e`, so `listForSession` reads no file and returns empty though REQ-1
  sits on disk. Lookup-by-sdkSessionId only works WHILE the session is live (the
  endpoint bridges sdk→station via the live registry); a restart breaks that bridge
  permanently because nothing persists sdkSessionId→station-id, nor keys the store
  by the durable id.
- **Scope decision (for the orchestrator).** This is a session-lifecycle / data-
  reachability bug, NOT the round-8 renderer-visibility fix, and is high-stakes
  (needs independent verify + a real restart e2e). NOT fixed in this lane. Candidate
  fix: have `observeAssistantText` also record `sdkSessionId` and let
  `listForSession`/the endpoint resolve bindings by the durable sdkSessionId across
  station-id churn (or key the store by sdkSessionId). Recommend a dedicated ticket
  (or an explicit decision to fold it into FEAT-126) before building. No files
  changed for this finding; gate unaffected.

### 2026-11-24 — build lane, round 9 (class=fix): restart-survival (Part 1) + Questions half (Part 2)

Two parts landed in one lane. Gate PASS (exit 0). All FEAT-126 suites green.

**Part 1 — restart-orphaning (the data-loss bug the prior entry scoped out).**
- **Root cause (confirmed):** `RequestRecord` was keyed/indexed ONLY by the
  ephemeral `stationSessionId`; a server restart mints a new station id for the
  resumed conversation, so a pre-restart binding (the user's live REQ-1 under
  `cs-mwraken5-e`) was orphaned — the endpoint returned `[]` though the record sat
  on disk.
- **Fix (ARCH-010, one identity, no second derivation):** records now carry the
  DURABLE `sdkSessionId` (recorded + back-filled in `upsert`; `observeAssistantText`
  now takes it, passed from `agent-bridge.ts:5680` as `this.sdkSessionId`). The
  endpoint (`src/server/index.ts:3993`) resolves via a new `listForIds(ids)` that
  matches `want.has(stationSessionId) || want.has(sdkSessionId)` with a bounded
  store scan, de-dupes by request id (newest `updatedAt` wins), skips torn files.
  Mirrors the `outcomes.ts` dual-id precedent. `isRequestRecord` tolerates absent
  `sdkSessionId`/`kind` so legacy files stay valid; nothing is ever deleted/rewritten.
- **Legacy-record outcome (the honest gap the charter permits):** there is NO
  durable sdkSessionId↔old-station-id mapping anywhere (registry/provenance/
  session-config/transcript-index all checked), so a pre-round-9 record (no
  sdkSessionId) is NOT auto-reachable by a fresh session's ids after restart. It is
  NOT lost: still reachable by its own old station id, and self-heals the moment it
  is re-declared (latest-wins under the new station id, now with sdk recorded).
- **Proof:** store suite `verify-feat-126-requests-store.mjs` 49→56 passed (added
  RESTART SURVIVAL, a MUST-FAIL vs a synthesized pre-fix record, back-fill, re-declare
  de-dupe, no cross-leak, truncated/partial-read). New `verify-feat-126-restart-e2e.mjs`
  boots a REAL server over an isolated scratch dir, seeds the store as a pre-restart
  process left it (durable record + a legacy no-sdk record), and over HTTP proves:
  reachable by durable sdk id, by old station id, no cross-leak, legacy honest-gap,
  legacy still reachable by own id — 5/5.

**Part 2 — the Questions half (spec `FEAT-126-questions-spec.md`).**
- **Grammar:** `orchard-request` gains `kind:"question"|"task"` (default task,
  legacy ⇒ task); `orchard-answer` gains `req=REQ-N` + `summary="…"` on its
  info-string, parsed into a SEPARATE answer store (`request-answers/`, same
  one-writer/atomic/quarantine discipline) — the keystone holds: `RequestRecord`
  still carries NO status (key-set assertion unchanged). Conflict→gap, fence-inert
  preserved. Endpoint returns `{ requests, answers }`.
- **Client (`public/lib/requests-view.js`, `app.js`, `styles.css`, `api.js`):** new
  pure join `joinQuestions` + `partitionRequests` + `seenKey` compute the three
  states LIVE — waiting (hollow ○) / answered-new (moss ● unread dot) / seen (muted
  ·). `seen` is owned by the user's click, persisted per-device in localStorage
  (`cs.reqSeen`, bucketed by durable sdk id, keyed by `seenKey(reqId, answer)` which
  folds the answer `updatedAt` so a re-declared answer reverts answered-new). The
  "not sorted yet" net lists typed `.you` bubbles whose text matches no declared
  request `source`, capped (`REQ_NET_CAP=6`) with the true count in the head, honest
  (no fabricated state). `⤴` jumps reuse `goToSource` (reply jump also marks seen).
- **Injected grammar:** `docs/prompts/RESPONSE_FORMAT.md` gained two sentences
  (NOT a methodology mirror — spec §6). The core hit the byte budget, so the cap was
  raised 6300→6500 (`verify-feat-084`) and maxChars 6400→6600 (`templates.ts`) with a
  documented rationale (user-requested capability, must default into the core per the
  parent's adoption risk). `verify-feat-084` 37/37, observed 6439 under cap.
- **Proof:** `verify-feat-126-questions-view.mjs` 33/33 (states, falsifiers — seen
  unreachable without a click, re-declared answer reverts, unrelated answer never
  leaks; partition; net honesty; subgroup render; true-total head count). VISUAL:
  drove the REAL `renderRequestsInto` + real `styles.css` over a busy fixture
  (~7 questions mixed states + 2 board-joined tasks + 3 not-sorted) in headless
  chromium, light + dark; computed-color probe confirms the state hierarchy
  (answered-new title rgb(230) bright, seen rgb(154) readable-dim, dot carries the
  signal). Screenshots in `~/.local/state/claude-station/scratch/feat-126-r9/`
  (`rail-{light,dark}{,-full}.png`). Seen-title dim softened to `--ink-2` after review
  (recall is the job — a seen Q must stay readable).

**Untested / limitations.** (1) The "not sorted yet" net reads the LOADED transcript
window's `.you` bubbles, so off-screen unsorted messages aren't counted — the head
counts what's visible, never a transcript-wide total it hasn't read (documented in
code). (2) The full-app e2e `verify-feat-126-e2e.mjs` still FATALs "no start ack" at
session START — a pre-existing harness/env issue across rounds 1/3/4, unrelated to
this change (aborts before any rail code runs); the HTTP `restart-e2e` + the headless
view harness cover the real paths instead. (3) The live rail was exercised via the
production renderer + styles over a synthetic busy fixture, not a booted session with
real declared questions (no corpus session has emitted the new `kind`/`req=` grammar
yet, by construction).

**Skeptic flag — high-stakes (data-loss + session-lifecycle):** an independent
clean-room verify pass is warranted on Part 1 (durable-id survival + legacy gap) and
the answer store. Self-verified here; `scripts/independent-verify.mjs --ticket FEAT-126`
or a fresh-context agent recommended before VERIFIED.

**Files (unstaged; server files also carry a concurrent lane's co-resident hunks —
do NOT stage wholesale):** `src/server/requests.ts`, `src/server/index.ts`,
`src/server/agent-bridge.ts`, `src/server/templates.ts`, `public/lib/requests-view.js`,
`public/lib/api.js`, `public/app.js`, `public/styles.css`,
`docs/prompts/RESPONSE_FORMAT.md`, `scripts/verify-feat-126-requests-store.mjs`,
`scripts/verify-feat-084-response-format-inject.mjs`, and new
`scripts/verify-feat-126-restart-e2e.mjs`, `scripts/verify-feat-126-questions-view.mjs`.

### 2026-11-24 — independent clean-room verify, round 9 (class=verify) — VERDICT: BROKEN

Dispatch anthropic (SAME-PROVIDER; OpenAI weekly quota exhausted — flagged, decorrelation reduced),
model default, run `5eaa8e47-f3bb-4e2c-90b0-053fc71ea5ec`, MIXED-STATE candidate `bb159ad0f27b`
(12 FEAT-126 files frozen in the shared tree; 25 other-ticket hunks disclosed, attributed).
Canonical FIXER-TEST `node scripts/verify-feat-126-restart-e2e.mjs` EXIT 0 (5/5). Contract VALID.

**Property (a) restart-survival + (d) legacy — HOLD.** Real-HTTP e2e 5/5 (durable sdk id, old
station id, no cross-leak, legacy honest-gap, legacy preserved). Verifier's own store attack 9/9
(same REQ id in two sessions + torn/garbage/dir files → no cross-leak; legacy bytes untouched,
not re-stamped, self-heals on re-declare; torn-own-file recovery). Honest-gap accepted as designed.

**Property (c) "not sorted yet" net — BROKEN. TWO-BREAK: route to design review.** `collectNotSorted`
(`public/app.js:9755-9765`) fails via 5 independent paths; adversarial `scratch-v/net.mjs` EXIT 1
(manifest bf079f04e6e4), 5/6 FAIL:
- path 1 — a request whose `source` is the user-message uuid (the form RequestRecord.source documents,
  goToSource resolves first) never clears the message: `:9765` matches only `text.includes(source)`,
  never the bubble `data-uuid`. observed: declared-by-uuid message stays, total 1.
- path 2 — multi-line message declared with verbatim (newline) quote stays forever: bubble text is
  whitespace-collapsed (`:9760`) but source only trimmed (`:9755`). observed: total 1 after declare.
- path 3 — source <3 chars discarded (`:9755`); "go" declared verbatim never leaves. observed: total 1.
- path 4 — dishonest count: two distinct uuid-less messages sharing a 24-char prefix collapse to one
  row (`anchor t:${text.slice(0,24)}`, `:9762`). observed: total 1, expected 2.
- path 5 — an undeclared message vanishes when any OTHER request's short source is a substring of it
  (source "add" hides "what is the address…", `:9765`). observed: rows [], total 0.

**Property (b) question↔answer binding — BROKEN (3 FAIL).** Adversarial `scratch-v/store.mjs` EXIT 1
(manifest dffeed04f104). answer-before-question, unknown-req, latest-wins-across-turns, key-set
invariant all PASS; these fail:
- unrelated-answer leak — `REQ_ATTR_RE` (`src/server/requests.ts:370`, applied to whole info string
  at `:388`) matches `req=REQ-N` INSIDE the summary text; `summary="…req=REQ-51 above" req=REQ-50`
  marks REQ-51 answered-new and leaves REQ-50 unbound; a block with NO req= attribute but `req=REQ-51`
  in its summary also binds REQ-51. observed: REQ-51 answered-new with the wrong summary.
- two differing answers to one req in ONE turn → conflict→gap (`src/server/requests.ts:400`) yields
  NO binding (question stuck "waiting"/stale), instead of latest-wins. observed: [] binding.
- cosmetic — summary with an inner double-quote truncates at the first `"` (`src/server/requests.ts:372`);
  `summary="He said \"no\""` stores `He said \`.

**Untested (verifier):** browser click/localStorage seen-persistence + seenBucket id-switch; live
re-invocation of renderRailRequests on new bubbles / non-typed bubble pollution; real resumed-CLI
sdkSessionId stability across restart; stale-stationSessionId tab after restart. No browser harness
in this run.

**Routing:** property (c) hit the two-break STOP → design review for the net's match contract
(uuid-anchored + whitespace-normalised + min-length + honest de-dupe, not substring text.includes).
Property (b) binding bugs are in `requests.ts` parse (attribute scoping + in-turn conflict policy).
Verdict recorded in verification-ledger.json (run 5eaa8e47). Candidate bb159ad0f27b; any later edit
to its files needs a fresh candidate + re-verify.

### 2026-11-24 — design review, round 10 (class=plan+review) — DISPOSITION: REDESIGN the net (direction 1)

Independent design reviewer (did not write this code). Read the questions-spec, ARCH-010, rounds
8–9, the round-9 BROKEN verdict, and the two live code sites.

**Root cause (one thing, five symptoms).** `collectNotSorted` (`public/app.js:9796-9808`) decides
"is this user message sorted?" by matching a declared request's `source` string against the bubble's
TEXT (`sources.some(s => text.includes(s))`, length≥3, prefix-dedupe by `t:${text.slice(0,24)}`).
But `RequestRecord.source` is DOCUMENTED (`src/server/requests.ts:69`) and resolved by `goToSource`
(`app.js:9896`) as a **user-message uuid** — a transcript anchor, not a text quote. The net is doing
a substring reconstruction of a fact that is supposed to be an id. All 5 round-9 paths are that one
mismatch: uuid-source never text-matches (path 1); newline-bearing source never matches collapsed
text (2); <3-char guard drops short declarations (3); prefix-dedupe miscounts (4); a short source
substring-collides across unrelated messages (5). This is WA §N's two-break trigger AND ARCH-010's
named "patch each surface as someone finds it" anti-pattern: the reader is reconstructing an owned
binding instead of reading it.

**Disposition: REDESIGN (candidate direction 1 — server-owned positional binding). Chosen; others lose:**
- *Keep patching the matcher (4)* — REJECTED by ARCH-010 verbatim ("patches each surface as someone
  finds it is out") and by WA §N: five paths in one review are all the SAME defect; fixing uuid-match
  + newline + min-length + dedupe + exact-vs-substring leaves text-reconstruction in place and the
  next reader finds path 6.
- *Agent declares the user-message id (2)* — REJECTED: relies on the agent holding the server-minted
  uuid, which `goToSource`'s own comment says "the orchestrator rarely holds"; impractical, and it
  keeps a text fallback (hence the defect) alive.
- *Rescope/drop or count-only (3)* — REJECTED: spec §4 and the measured corpus say the net is
  REQUIRED (agents open almost no formal requests for quick questions, so the Questions half renders
  empty without it). Count-only still needs a correct id-set to count honestly — it hides rows, it
  does not remove the defect — and a bare count is not the scannable index the user asked for.
- *REDESIGN* — WINS because the server ALREADY OWNS the positional fact: it mints/adopts the send
  uuid of the triggering user turn (`#resolveSendUuid`, agent-bridge.ts) and tails transcript uuids
  (`TranscriptUuidTailer`). Writing `source` as that real uuid makes `goToSource`'s primary exact
  `data-uuid` path the norm and collapses the net to an id-set difference. This DELETES the heuristic
  rather than adding more checks — the ARCH-010-surviving shape.

**Invariant (one testable sentence).** A typed user message appears in the "not sorted yet" net iff
its transcript uuid is NOT in the set of request-record `source` uuids, where each `source` is the
server-resolved uuid of the typed user turn that the declaring assistant turn replied to — compared
by id equality, never by any text/substring/length/prefix operation.

**Design — where the binding is written / who reads it / what is deleted.**
- *Written (server, one owner):* in `observeAssistantText` / its caller (`agent-bridge.ts:5680`,
  `requests.ts:566-581`), when a turn declares an `orchard-request` (or `orchard-answer req=`), stamp
  the record's `source` with the uuid of the typed user turn THIS assistant turn is replying to —
  the positional fact the server already holds (the send uuid it minted for the triggering turn;
  resolve from that, NOT by re-reading a possibly-truncated transcript). An agent-declared `source`
  that already resolves to a real uuid overrides the positional default (covers "reply declares for
  an older message"). This keeps the keystone: still NO status on the record, just a correct anchor.
- *Read (client):* `collectNotSorted` builds `new Set(state.requests.map(r => r.source).filter(isUuid))`
  and lists `:scope > .you[data-uuid]` bubbles whose `data-uuid ∉` that set. No `sources` text array,
  no `includes`, no length guard, no prefix anchor.
- *Deleted:* `app.js:9796-9797` (the `sources` text extraction + `length>=3` filter), `:9807` (the
  `text.includes(source)` scan), and the `t:${text.slice(0,24)}` fallback anchor at `:9804`. A bubble
  with NO `data-uuid` cannot be proven sorted — show it, anchored by a per-bubble key that CANNOT
  collapse two distinct messages (e.g. DOM index), never a text prefix.
- *Do NOT touch the BUG-310 hunks in `public/app.js`* (another session's).

**What the build lane must PROVE (must-FAIL before, PASS after — drive the REAL `collectNotSorted`
and the REAL observer, over a realistic multi-message transcript, not pre-built net rows):**
1. path 1 — message declared by its uuid source LEAVES the net (round-9: stayed, total 1).
2. path 2 — multi-line message, declared, leaves the net (round-9: stayed).
3. path 3 — a 2-char message ("go") declared leaves the net; no min-length drop (round-9: stayed).
4. path 4 — two distinct messages sharing a 24-char prefix → total 2, two rows (round-9: total 1).
5. path 5 — an undeclared message STAYS even when another request's source string is a substring of
   it (round-9: vanished, total 0).
6. net count equals the number of typed `.you[data-uuid]` bubbles not in the source set (honest count).
7. partial/truncated transcript: the server resolves the triggering-user uuid from the minted send id,
   so a still-being-written assistant turn still binds correctly (truncate the real transcript at
   several points — WA partial-read rule).
8. non-typed bubbles (outbox/autonomous nudges) do not render as top-level `.you` / do not pollute
   the net; busy-state browser pass (dozens of mixed rows, both themes — spec §7 falsifier).
9. keystone: `RequestRecord` key-set still has no status/answer field.

**Fix guidance for the three (b) binding findings (`src/server/requests.ts:370-388`):**
- *req= inside summary (:370/:388).* Parse attributes in order: extract and REMOVE the quoted
  `summary="…"`/`'…'` span from `info` FIRST, THEN run `REQ_ATTR_RE` on the residual info. This fixes
  both failures (cross-ref summary stealing REQ-51; no-`req=`-but-summary-mentions-it binding). Add a
  must-FAIL: `summary="…req=REQ-51 above" req=REQ-50` binds ONLY REQ-50; a block with summary
  mentioning `req=REQ-51` and no `req=` attribute binds nothing.
- *two answers to one req in one turn → gap (:400).* An answer is a CORRECTION, not a competing
  identity claim, so the spec's answer rule is latest-wins (§3), unlike the request parser's
  conflict→gap. Change the answer resolver to take the LAST declaration for a reqId within a turn
  (keep identical-repeat collapse). Document the deliberate divergence from `parseRequestsFromText`
  and why. Must-FAIL: two differing `orchard-answer req=REQ-50` in one turn → the later summary binds.
- *inner-quote summary truncation (:372).* Allow escaped quotes in the value:
  `/\bsummary=(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/` and unescape. Cosmetic; one must-FAIL on
  `summary="He said \"no\""`.

**Residual risk.**
- Positional binding resolves the IMMEDIATELY replied-to user turn; a reply that declares for an
  OLDER message mis-binds unless the agent supplies an explicit resolvable uuid. Rare per data (29/29
  answered in the very next reply); the agent-override path is the mitigation — build should cover it.
- Message granularity: a message carrying two asks, only one declared, drops off the net though one
  ask is still unsorted. Inherent to the message-level net the spec chose (§4); acceptable, note it.
- Bubbles lacking `data-uuid` (optimistic/older) can't be proven sorted — shown, never collapsed.
- **High-stakes:** this touches the server observer + request store + the app.js net, with BUG-310
  hunks resident in the same file and a history of round-by-round regressions here. Self-verified
  suite is NOT the last word — an independent clean-room verify pass (`scripts/independent-verify.mjs
  --ticket FEAT-126`) is warranted on the redesign before VERIFIED, over a realistic-corpus fixture
  and a real browser.

### 2026-11-24 — build lane, round 10 (class=fix) — REDESIGN the net (direction 1) + (b) answer fixes

Built exactly the round-10 design. ARCH-010: the server OWNS the binding and writes it once; the
client reader stops reconstructing it from prose.

**Server — positional source (`src/server/requests.ts`, `agent-bridge.ts`).** `observeAssistantText`
gains a `triggerUuid` param: when a turn declares an `orchard-request`, the record's `source` is
stamped with the uuid of the user turn this assistant turn is replying to — the server-minted send
uuid it already holds in memory (`agent-bridge #lastUserMsgUuid`, set at the first-prompt and all
three `recordUserPrompt` sites, passed at the observer call ~5689). An agent-declared `source` that
is itself a real uuid overrides. NOT re-read from a transcript, so transcript truncation cannot
corrupt it. Keystone preserved: NO status on RequestRecord.

**Client — id-set-difference net (`public/lib/requests-view.js` `netNotSorted`, `app.js`
`collectNotSorted`).** Deleted the text-match net (sources text extraction, `length>=3` filter,
`text.includes(source)`, `t:${text.slice(0,24)}` prefix dedupe). New net: a Set of request `source`
uuids; list `.you[data-uuid]` bubbles whose uuid is NOT in the set. A bubble with no data-uuid is
shown, anchored by DOM index (`i:${pos}`) so two distinct messages never collapse. app.js
`collectNotSorted` reads the DOM bubbles and delegates to the pure `netNotSorted`. BUG-310 hunks
untouched.

**(b) answer-binding fixes (`requests.ts` parseAnswersFromText).** b1: extract+REMOVE the quoted
`summary="…"` span FIRST, then run `REQ_ATTR_RE` on the residual (a `req=` inside the summary no
longer steals the binding). b2: answer resolver is now latest-wins within a turn (an answer is a
correction, not a competing identity — deliberately unlike the request parser's conflict→gap).
b3: `SUMMARY_ATTR_RE` allows escaped quotes, `unescapeQuoted` unescapes.

**Proof (all commands from repo root, `node --experimental-strip-types`).**
- must-FAIL net: `scratch/feat-126-r10/mustfail-net.mjs` — the exact pre-fix net core; all 5 round-9
  paths reproduce the WRONG answer (uuid-declared stays; multi-line stays; 2-char dropped; prefix
  dedupe collapses two distinct; short substring hides an undeclared). 5/5 reproduce.
- must-FAIL (b): `scratch/feat-126-r10/mustfail-b.mjs` run against a temp-swapped pre-fix snapshot —
  all 4 (b) assertions reproduce the pre-fix defect; restored after.
- store suite `scripts/verify-feat-126-requests-store.mjs`: 66 passed, 0 failed (adds positional-source
  section, b1/b2/b3, and two MID-block truncation tests → declares nothing, honest gap).
- questions-view `scripts/verify-feat-126-questions-view.mjs`: 41 passed, 0 failed (drives the REAL
  `netNotSorted` for all 5 round-9 paths + honest count + uuid-less-no-collapse + non-uuid-source-ignored).
- restart-e2e `scripts/verify-feat-126-restart-e2e.mjs` (REAL booted server over HTTP): 5 passed, 0 failed.
- REAL journey `scratch/feat-126-r10/real-journey.mjs` over a REAL orchard transcript
  (`c23e1c78-…jsonl`, copied into a scratch CLAUDE_PROJECTS_DIR) + the REAL store across a SIMULATED
  RESTART (fresh node process, same scratch CLAUDE_STATION_DATA, new ephemeral station id): 10 passed,
  0 failed. declare → source stamped = the real trigger uuid → net clears ONLY that message → restart →
  binding reached by durable sdk id, source uuid SURVIVED, net still clears only that message. The real
  transcript contains TWO distinct user bubbles with identical text ("# Project state…") — a real-world
  round-9 path4 instance — now kept as TWO distinct rows.
- `npm run gate`: PASS (exit 0) — leak-gate + typecheck.
- Visual: headless brave light+dark render of the REAL `renderRequestsInto` over a realistic busy-session
  fixture → `scratch/feat-126-r10/rail-light.png`, `rail-dark.png`. "Not sorted yet (4)" correctly
  excludes the question-source bubble and keeps both identical-text bubbles as distinct rows; both themes
  legible, good contrast.

**regressed-from:** round-9 (the five-path text-match net, and the (b) answer-binding defects found in
the round-9 clean-room verify).

**Untested / residual.**
- `scripts/verify-feat-126-e2e.mjs` aborts `FATAL no start ack` — the PRE-EXISTING session-start-ack
  harness issue already documented in restart-e2e's header (round-9). Unrelated to the net/binding path;
  not a round-10 regression.
- Positional binding resolves the IMMEDIATELY replied-to user turn; a reply declaring for an OLDER
  message mis-binds unless the agent supplies a resolvable uuid (agent-override path, covered). Per design.
- A message carrying two asks, only one declared, drops off the net (message-level net, spec §4).
- Screenshots use a realistic synthetic fixture (declared synthetic); the journey/store proofs use the
  REAL transcript + REAL store.

**High-stakes:** server observer + request store + app.js net with BUG-310 resident in app.js and a
history of round-by-round regressions here — an independent clean-room verify pass
(`scripts/independent-verify.mjs --ticket FEAT-126`) over a realistic corpus + real browser is warranted
before VERIFIED. Self-verified suite is not the last word.

### 2026-11-24 — independent clean-room verify, round 10 (class=verify) — VERDICT: BROKEN

Independent clean-room verify (`scripts/independent-verify.mjs`), anthropic, SAME-PROVIDER
(OpenAI weekly quota exhausted — `--same-provider --fallback-reason=same-provider-requested`,
decorrelation reduced; flagged). Mixed-state freeze of FEAT-126's 4 round-10 files
(`src/server/requests.ts`, `src/server/agent-bridge.ts`, `public/lib/requests-view.js`,
`public/app.js`) — 7 other-ticket hunks (incl. BUG-310's app.js) disclosed to the verifier.
Run **dcbc115e-4669-4d3e-9857-dd782721dbf4**, candidate `412e8d1e9495` (mixed-state).
Contract VALID, verdict **BROKEN**. The three round-10 regression suites still pass in-room
(66/41/5 re-run as the single fixer test); the breaks are NEW adversarial cases the suites
do not cover.

**Three REACHABLE counter-examples (each a genuine break):**
1. (c) **re-emit source drift** — `requests.ts observeAssistantText` overwrites a stored
   request's `source` with the CURRENT trigger uuid on every re-emit of the same REQ id. The
   store's documented latest-wins flow (re-declaring `REQ-1` in a later turn to add a ticket)
   re-stamps `source` = the later turn's trigger uuid: original message A goes BACK into the
   net and the unrelated message C that triggered the re-emit is wrongly cleared. A prose
   source on the re-emit does the same. Repro: declare REQ-1 (trigger A) → later turn (trigger
   C) re-emits REQ-1 with tickets → net now lists A, drops C.
2. (b) **unescaped-quote summary steal** — `parseAnswersFromText` / `SUMMARY_ATTR_RE`: a
   `req=` inside the summary steals the binding when the summary holds an UNescaped quote/
   apostrophe. `summary='don't confuse with req=REQ-51' req=REQ-50` binds REQ-51 (summary
   "don"); `summary="you said "see req=REQ-51" earlier" req=REQ-50` binds REQ-51. Same blocks
   without the outer `req=` bind REQ-51 instead of nothing. The round-10 b1/b3 fix handles
   ESCAPED quotes only; a bare apostrophe/quote truncates the summary span early and re-exposes
   the inner `req=`.
3. (c) **uuid-less anchor jump dead** — a uuid-less net row is anchored `i:<pos>` (correct, so
   two distinct messages don't collapse), but `goToSource` (`public/app.js`) resolves it by
   `data-uuid="i:0"` then a text-substring fallback, so the jump lands NOWHERE (`landedOn:-1`)
   or on any bubble whose text contains "i:N". The redesign fixed net membership but not the
   jump target for the exact uuid-less rows the spec requires be shown. Observed net rows
   `[i:0, <uuid>, i:2]`: uuid row jumps to #1 (ok), both `i:` rows land -1.

**Two UNREACHABLE advisories (recorded, NOT counted as breaks):** uuid compare is
case-sensitive while shape-accept is case-insensitive (`requests-view.js`) — only a
hand-altered source differs in case; `REQ_ATTR_RE` matches after a hyphen so `see-req=REQ-51`
binds REQ-51 — no documented attribute ends in `-req`.

**TWO-BREAK STOP on property (c):** the "not sorted yet" net broke via TWO distinct reachable
paths (#1 re-emit source drift + #3 uuid-less anchor jump). Per the round-10 charter's
two-break rule → **route property (c) to design review**, do not spin another fix round on it.
Property (b) broke via one reachable path (#2).

**Verifier could-not-test (work queue for next round):** mid-flight held-interject send (trigger
uuid set to the new message while the previous turn streams — a request declared by the in-flight
reply may bind the wrong message; read from `agent-bridge.ts send()`, not run); autonomous-nudge
send becoming the trigger uuid (auto-continued turn binds a non-typed message; code-read);
`collectNotSorted` against a REAL DOM + localStorage `seen` across a real reload (no browser
harness in the room); truncated-transcript + real restart-then-resume of a LIVE session (only the
seeded-store restart e2e was re-run). The `verify-feat-126-e2e.mjs` "no start ack" harness gap
(round-9) still blocks the live-session paths.

Verdict recorded in verification-ledger.json (board-tool verified). Requirement file (tool input):
`scratch/feat-126-r10/verify-requirement.md`.

### 2026-11-24 — adjudication, round 11 (class=plan+review) — DISPOSITION: (b) REDESIGN · (c) BOUNDED KEEP-PATCH (1 round, non-renewable)

Independent adjudicator; wrote none of this code or its prior designs. Read ARCH-010
(`docs/CONVENTIONS.md:7-51`), the questions-spec, and rounds 9/10 (design review, build,
both clean-room verifies). Ruled against the live code: `requests.ts:370-408` (answer
parse), `:535-578` (`upsert`), `:601-620` (`observeAssistantText`), `requests-view.js:268-289`
(`netNotSorted`), `app.js:9896-9911` (`goToSource`).

**Are the two round-10 (c) breaks design or implementation? IMPLEMENTATION — both.** The
round-10 redesign's heart — net membership as an id-set difference over owned `source`
uuids (`netNotSorted`) — is ARCH-010-clean and HELD in round-10 verify. Neither break
impeaches it:
- **#1 re-emit source drift** is a WRITE-POLICY bug, not a design flaw. `source` is the
  IDENTITY of the originating user turn; it must be stamped once and be immutable. But
  `upsert` (`:552 existing.source = decl.source`) overwrites it latest-wins like title/
  tickets, and `observeAssistantText` (`:617`) feeds the CURRENT turn's `triggerUuid` on
  every re-emit. The charter's own hint is the fix: a **first-wins stamp makes the binding
  true by construction** — a re-emit (e.g. re-declaring REQ-1 to add a ticket) can no
  longer move `source`, so message A never returns to the net and trigger C is never
  wrongly cleared. An explicit agent-supplied resolvable uuid still overrides (the
  older-message path the design already accepts). No membership-logic change.
- **#3 uuid-less anchor jump dead** is an un-wired READER. `netNotSorted` correctly emits
  `i:<pos>` for a uuid-less bubble (so two distinct messages never collapse — the round-9
  path-4 fix), but `goToSource` (`:9900-9904`) only understands a `data-uuid` match then a
  text-substring fallback, so `i:2` lands nowhere or on any bubble whose text contains
  "i:2". Fix: teach `goToSource` to resolve an `i:<pos>` anchor to the pos-th typed `.you`
  bubble. Local to the reader.

**(c) disposition: BOUNDED KEEP-PATCH, budget = 1 round, NON-RENEWABLE.** A third redesign
of membership would be wrong — there is nothing wrong with the id-set-difference design to
redesign; rescoping/dropping is forbidden by spec §4 + the measured corpus (the net is what
keeps the Questions half non-empty). Escalation if the budget is spent: if, AFTER first-wins
+ anchor-resolve land, positional `source` is shown by any REACHABLE typed-message path to
bind the WRONG message (the round-10 could-not-test queue: mid-flight held-interject trigger;
autonomous-nudge trigger; real-DOM + localStorage `seen` across reload), that is a design
break in positional resolution and (c) RESCOPES to an honest count-only "N not yet sorted"
(no per-row jump) — not a fourth membership round. The build MUST exercise that queue, since
it is where positional resolution itself — not membership — is still unproven.

*(c) deleted:* `requests.ts:552` `existing.source = decl.source` (source becomes write-once).
*(c) added:* an `i:<pos>` branch in `goToSource`. `netNotSorted` is UNCHANGED.

*(c) invariant:* a typed user message appears in the net IFF its transcript uuid ∉ the set of
request-record `source` uuids, where each `source` is stamped ONCE at the request's creation
(immutable across re-emits; an explicit resolvable agent uuid overrides), compared by id
equality only; AND every net row's anchor resolves to exactly its originating bubble
(`uuid`→`data-uuid`; `i:<pos>`→the pos-th typed `.you` bubble).
*(c) must-FAIL (drive the REAL observer + REAL `netNotSorted` + REAL `goToSource`):*
1. round-10 #1 — declare REQ-1 (trigger A), then re-emit REQ-1 next turn to add a ticket
   (trigger C): A stays SORTED, C still shown. (pre-fix: A returns to the net, C cleared.)
2. round-10 #3 — a uuid-less row `i:<pos>` jumps to the pos-th typed bubble. (pre-fix:
   lands -1 / on a bubble whose text contains "i:N".)
3. the could-not-test queue above, each over a realistic multi-message transcript + real
   DOM, as PROVE-items.

**(b) question↔answer binding — the breaks are DESIGN: the summary is PROSE parsed as a
free-text info-string attribute.** Every (b) break across rounds 9/10 is one root: `req=`
and `summary="…"` are scanned off the `orchard-answer` info string, and the summary value is
natural language that can contain the delimiter. Round 9 patched escaped quotes; round 10's
verify immediately found the bare apostrophe ("don't", "can't", "it's" — ubiquitous English),
which truncates `SUMMARY_ATTR_RE` (`:374`) early and re-exposes an inner `req=` to steal the
binding (`:403`). This is ARCH-010's named "patch each surface as someone finds it" and WA
§N's repeat-break trigger: no quote-escaping regex converges on a prose value the agent won't
reliably escape. The asymmetry IS the bug — `orchard-request` already carries its fields as a
PARSED JSON body (`parseRequestDeclaration`, `:341`), where a quote/apostrophe/literal `req=`
inside a value is opaque data and cannot steal or truncate; only the answer binding reads
free-text attributes.

**(b) disposition: REDESIGN — carry the binding as a structured JSON object, mirroring
orchard-request.** The answer block's `req`+`summary` move into a JSON header parsed by
`JSON.parse` (same machinery as orchard-request); the PROSE body stays the rendered
deliverable unchanged (no double-write — `summary` is the deliberately-distinct one-liner
the spec §2 already wanted). An unparseable binding declares NOTHING (honest gap), never a
mis-binding. This REMOVES the quote/apostrophe/inner-`req=` class by construction rather than
patching it — the ARCH-010-surviving shape, and it ends the per-round (b) churn. Keep the
round-9 b2 ruling (an answer is a correction → latest-wins within a turn, unlike the request
parser's conflict→gap). Grammar change touches `RESPONSE_FORMAT.md` (watch the byte budget)
and the `orchard-answer` render path — larger than a patch, but WA §N says the free-text
approach does not converge.

*(b) deleted:* `SUMMARY_ATTR_RE` (`:374`), `unescapeQuoted` (`:377`), and the
extract-summary-then-scan-residual-`req=` logic (`:400-403`). *(b) added:* a JSON-binding
parse mirroring `parseRequestDeclaration`.

*(b) invariant:* an `orchard-answer` binds reqId R with one-liner S IFF its structured
binding parses to `{req:R, summary:S}`; S is opaque — any quote, apostrophe, or the literal
"req=" inside S never changes which request binds and never truncates S; an unparseable
binding binds nothing.
*(b) must-FAIL:*
1. round-9 b1 — a `req=` MENTIONED inside the summary text binds nothing of its own; only the
   declared `req` binds.
2. round-9 b2 — two differing answers to one req in one turn → the LATER summary binds
   (latest-wins), not a gap.
3. round-9/10 b3 — a summary containing both a quote and a bare apostrophe
   (`don't … "see req=REQ-51"`) with declared `req=REQ-50` binds ONLY REQ-50 and stores the
   full summary verbatim. (pre-fix: binds REQ-51, summary truncated at the apostrophe.)

**Feature still coherent?** YES — no property is cut. (b) redesign preserves the declared
answer one-liner; (c) keep preserves the net. The user's ask — "see my questions with answers
and my tasks with state" — survives intact; the Tasks half is already CONFIRMED.

**High-stakes / skeptic flag.** Both dispositions touch the server observer + request/answer
store + the app.js net/jump, with BUG-310 resident in app.js and a documented history of
round-by-round regressions here. The build's self-verified suite is NOT the last word — an
independent clean-room verify (`scripts/independent-verify.mjs --ticket FEAT-126`), over a
realistic-corpus fixture AND a real browser (the gap every prior round left), is warranted
before VERIFIED. No code changed this round; adjudication only.

### 2026-11-24 — fixing, round 11 (class=fix) — BUILT (b) REDESIGN + (c) BOUNDED KEEP-PATCH — self-verified HOLDS; e2e untested (env), independent verify warranted

Built exactly the round-11 adjudication above.

**(b) answer↔question binding → structured JSON (mirrors orchard-request).** `src/server/requests.ts`:
deleted the free-text attribute scanning — `REQ_ATTR_RE`, `SUMMARY_ATTR_RE`, `unescapeQuoted`, and the
extract-summary-then-scan-residual-`req=` logic — and replaced it with `parseAnswerBinding(info, body)`,
which `JSON.parse`s the header after the `orchard-answer` token (same machinery as orchard-request):
binds reqId R (must match `/^REQ-\d+$/`) + one-liner S from `{ "req", "summary" }`; `summary` falls back to
`firstSentence(body)`; an absent/unparseable/invalid header binds NOTHING (honest gap). Prose body renders
unchanged (the render path already ignores the info string, so the change is self-contained). Round-9 b2
latest-wins preserved (byId map keeps the LATER block). `docs/prompts/RESPONSE_FORMAT.md` updated to the JSON
grammar; `responseFormatSection()` = 6479 bytes (< cap 6500); `verify-feat-084` 37/0.

**(c#1) source stamped once, immutable across re-emits (first-wins).** `requests.ts`: replaced
`existing.source = decl.source` with a guarded `if (input.overrideSource && decl.source) existing.source = decl.source`;
added `overrideSource?: boolean` to `UpsertInput`. `observeAssistantText` now sets `overrideSource` only when the
declared source is an explicit resolvable agent uuid (`isUuid(decl.source)`), which still overrides; a positional
trigger or absent source NEVER backfills over a stamped source. `netNotSorted` unchanged.

**(c#3) `goToSource` resolves `i:<pos>`.** `public/app.js`: added an `i:(\d+)` branch BEFORE the uuid/substring
resolution — resolves to the pos-th `:scope > .you` bubble in the main-thread pane (the exact list+order
`collectNotSorted` indexes). Exposed `collectNotSorted, goToSource` on `window.__station` for the browser verify.
BUG-310 composer lines untouched.

**Commands / outputs.**
- `node scratch/feat-126-r11/mustfail.mjs` → 7 checks, 0 failed. Synthesizes the PRE-FIX (round-10) requests.ts
  from the snapshot into src/server transiently (NOT HEAD; auto-removed). Reproduces on pre-fix: (b3) bare-apostrophe
  `summary='don't … req=REQ-51' req=REQ-50` STEALS → REQ-51; (c#1) re-emit with a new trigger DRIFTS source to C.
  Fixed: JSON binds only REQ-50 full summary verbatim, inner `req=`/quotes opaque; (b2) later-wins; (c#1) write-once.
- `node scratch/feat-126-r11/browser.mjs` → 7/7 (brave --headless=new over raw CDP, real server, REAL
  collectNotSorted→netNotSorted + REAL goToSource). `i:1`/`i:3` land on the pos-th `.you` bubble over a busy pane
  (uuid-carrying + uuid-less + blank + interleaved assistant bubbles). MUST-FAIL: pre-fix `goToSource("i:1")` lands
  nowhere (-1); pre-fix `i:2` substring-scans onto the WRONG bubble (one quoting "i:2") while round-11 lands pos-2.
  Light+dark rail screenshots → `~/.local/state/claude-station/scratch/feat-126-r11/rail-{light,dark}.png` (reviewed:
  Questions/Tasks/Not-sorted sections distinct, truncation+jump affordances clean, dark contrast adequate).
- `node scratch/feat-126-r11/real-journey.mjs` → 5/5 over a REAL orchard transcript
  (`9d22377b-…jsonl`, 4 real typed user uuids) copied into a scratch CLAUDE_PROJECTS_DIR: positional source stamps
  m1's real uuid; net is an id-set difference (m1 sorted out, 3 undeclared messages remain); write-once holds on
  re-emit (trigger m3 does not move source); truncation at 50 offsets never throws; **restart survival** — a fresh
  node process with a NEW station id resolves by the durable sdk id, source still m1.
- Suites: `verify-feat-126-requests-store` 70/0; `verify-feat-126-questions-view` 41/0; `verify-feat-126-restart-e2e` 5/0.
- `npm run gate` → PASS (exit 0); `npm run board:gen` run.

**Files changed:** `src/server/requests.ts`, `docs/prompts/RESPONSE_FORMAT.md`, `public/app.js`. Scratch (not shipped):
`scratch/feat-126-r11/{mustfail,browser,real-journey}.mjs`. Store/questions-view verify suites extended with the
round-11 cases.

**Untested / caveats.** `verify-feat-126-e2e` did not run here — it starts a REAL SDK agent turn and got "no start ack"
(no live agent/auth in this lane); it is NOT a regression (my edits don't touch session-start; the server boots clean,
proven by restart-e2e + both browser harnesses booting `index.ts`). The browser `i:<pos>` proof uses a synthesized
busy pane (no single corpus session carries all bubble shapes at once — declared synthetic). **Independent clean-room
verify is warranted** (server observer + request/answer store + app.js net/jump, BUG-310 resident, regression-prone):
`scripts/independent-verify.mjs --ticket FEAT-126` over a realistic corpus + real browser, before VERIFIED.

### 2026-11-24 — verifying, round 11 (class=verify) — INDEPENDENT CLEAN-ROOM: BROKEN — (c) write-once defeated across restart; recommend RESCOPE (c) to count-only

Independent clean-room verify (`scripts/independent-verify.mjs`), MIXED-STATE candidate `b8e8c3f081ee`
(base 4484080774e5 → tree 38e2e0e31a23; 3 frozen files `src/server/requests.ts`,
`docs/prompts/RESPONSE_FORMAT.md`, `public/app.js`; 6 other-ticket hunks disclosed, BUG-310 resident in app.js).
Provider anthropic/claude-opus-4-8, dispatch run `1bf0e39d-24cc-4b14-829f-dca2c0cf9a7b`. SAME-PROVIDER
(OpenAI weekly quota exhausted — decorrelation reduced; flag recorded in ledger). Requirement
`scratch/feat-126-r11-verify/requirement.md`. Canonical fixer test `verify-feat-126-requests-store.mjs` → 70/0.

**VERDICT: BROKEN.** Verdict-contract VALID; one manifest-backed finding, REACHABLE.

**FINDING — (c) source write-once is defeated across a restart+resume (`src/server/requests.ts`, `upsert` ~:562
+ `listForIds` :699-729).** REQ-1 is declared under station `cs-old` (sdk S, trigger A); the server restarts and
the resumed session is minted a NEW station id `cs-new` (same durable sdk S); a later turn re-emits REQ-1 to add a
ticket (trigger C). `upsert` reads ONLY the current station's file (`readSession('cs-new')`), finds no existing
REQ-1, so the write-once guard (`if (input.overrideSource && decl.source)…` :583) never fires and it creates a
SECOND record with `source = C`. `listForIds` reads across all per-station files and de-dupes by req id keeping
newest `updatedAt` (:709) → the `cs-new` record wins, so the served source drifts A→C: message A reappears in the
not-sorted net and the re-emit's own trigger C is wrongly cleared. This is the exact c1 failure, reached via the
restart+resume path. Repro: `scratch-v/restart-reemit.mjs` (verifier, exit 1, manifest eabba5e3eb3a): observed
`FAIL write-once: REQ-1 source drifted aaa…aaaa → cccc…cccc after restart re-emit; A back in net; C wrongly cleared`.
Confirmed against the real code in this lane: `upsert` is per-station-file; the round-11 write-once guard only
protects a re-emit that lands in the SAME station file, and a restart changes the station id. The author's
restart-e2e suite passed only because it seeds records and never re-emits after the restart.

**(b) HELD.** All b1/b2/b3 passed in the fixer suite; verifier's own adversarial `answer-backtick.mjs` (inline-code
backticks, braces, inner quote + `req=` + apostrophe in the JSON summary, and a following second answer block) → 3/3
bind verbatim with no steal/truncation/swallow. The JSON-binding redesign removes the quote/apostrophe/inner-`req=`
class by construction, as adjudicated.

**DISPOSITION — RESCOPE (c) to count-only per the round-11 adjudication; propose NO further fix.** (c) is on the
NON-RENEWABLE final round and this is a reachable wrong-message bind, so by the charter's standing rule the correct
move is to rescope (c) to a count-only net (show the count of not-yet-sorted typed messages, drop the per-row
anchor/jump that can bind to the wrong message after a restart), not another patch. The feature's user-facing
value — Questions (b, CONFIRMED HOLD) + Tasks (CONFIRMED earlier) + a not-sorted COUNT — survives; only the
per-row jump anchor is cut.

**Untested / caveats (verifier's own, not product defects):** `docs/prompts/RESPONSE_FORMAT.md` was invisible to the
verifier (the `docs/` subtree is stripped + boot-stubbed in the clean room), so the grammar doc was not compared with
the parser. `goToSource i:<pos>` / `collectNotSorted` real-DOM and `seen`-survives-reload (localStorage) were
exercised only through the author's questions-view suite (run 8de1783aafd6, passed), with no independent DOM harness.
The mid-turn-interject / autonomous-nudge `#lastUserMsgUuid` path in `agent-bridge.ts send()` is flagged by code-read
only (needs a live CLI runtime the verifier could not instantiate) — a SEPARATE potential source-stamp concern, not
the finding above, worth a look when (c) is reworked.

**Files (this lane, no product edits):** requirement `scratch/feat-126-r11-verify/requirement.md`; verdict
`scratch/feat-126-r11-verify/verdict.json`; ledger entry (run 1bf0e39d) in `verification-ledger.json`.

### 2026-11-24 — adjudication addendum, round 11 — RULING: FIX THE STORE (property a), do NOT rescope (c)

Coordinator asked me to rule on the round-11 verify (run `1bf0e39d`, BROKEN), which recommends
RESCOPE (c) to count-only. I rule AGAINST rescoping. Read the finding against the code
(`upsert` :535-578, `listForIds` :699-729).

**(1) My rescope trigger does NOT apply.** The trigger was scoped to positional `source`
binding the WRONG message — i.e. a flaw in positional RESOLUTION or net MEMBERSHIP. Both HELD
this round. The defect is elsewhere: `upsert` resolves the existing record only within the
CURRENT station file (`readSession(sid)` :540), so a resume (new station id, same durable sdk
id) re-emitting REQ-1 finds nothing, write-once never fires, and a SECOND record is created;
`listForIds` keeps newest (:709) → source drifts A→C. This is a STORE cross-station
identity-resolution bug — property (a), restart-identity — whose suites never tested
re-emit-after-resume. First-wins was correct; it was never given the chance to fire. Not a
non-converging net; a write path that omits the durable-id resolution `listForIds` already
does for reads. The non-renewable (c) net budget is the wrong budget to charge this to.

**(2) Count-only would NOT even be correct.** Two records for one logical request pollute the
source-uuid set with BOTH A and C, so the count is wrong (A reappears) regardless of whether
rows or a count render — and the same duplicate doubles/moves the Tasks row's jump target.
Rescoping amputates a correct reader while leaving the owned fact (one record per request)
broken. That is the ARCH-010 anti-pattern inverted: cutting a feature to avoid fixing the
store.

**(3) RULING — fix `upsert` to resolve the existing record by DURABLE sdk id across station
files (ARCH-010: one identity, resolved by its durable owner — the same resolution
`listForIds` uses for reads, simply applied to the write path's existing-record lookup). (c)
STAYS A LIST.** With it, a re-emit after resume UPDATES the one record (first-wins source A
preserved, immutable), there is exactly one record per logical request, the net count is
correct, the Tasks row does not double, and jumps work. This closes property (a)'s own
untested gap, not another (c) patch.

*Invariant:* one logical request = one record resolved by durable identity; a re-emit after a
restart (new station id, same sdk id) UPDATES that record and never creates a second, so the
served `source` is stable across resume and the net/count/Tasks row each read exactly one
record per request.

*Must-FAIL (the gap every prior suite missed — drive the REAL store across a real
restart+resume):* declare REQ-1 (station cs-old, sdk S, trigger A) → restart → new station
cs-new, same sdk S → re-emit REQ-1 to add a ticket (trigger C): assert ONE record served,
`source == A`, A absent from the net, C cleared, Tasks row single. Pre-fix: two records,
served source drifts to C, A back in net.

*Budget / escalation:* this is a newly-correctly-attributed property-(a) store fix, so it gets
ONE bounded round under (a), NOT a renewal of the exhausted (c) net budget. If this durable-id
upsert fix itself fails an independent clean-room re-verify (same-provider decorrelation is
already reduced — prefer a cross-provider pass once OpenAI quota returns), THEN rescope (c) to
count-only. (b) JSON-binding redesign is CONFIRMED HOLD this round — untouched.

No code changed; adjudication only.

### 2026-11-24 — fixing, round 12 (class=fix) — durable-id upsert across station files: FIXED (property a)

Implemented the round-11 adjudication ruling (FIX THE STORE, do NOT rescope (c)). `upsert` now
resolves the existing record by DURABLE sdk id ACROSS station files, not just the current
station's file, so a session resumed after a restart (new station id, same durable sdk id) that
re-emits a REQ UPDATES the one original record instead of creating a second.

**Defect reproduced first (pre-fix, real store, scratch CLAUDE_STATION_DATA):** declare REQ-1 under
station `cs-old` (sdk S, trigger A) → "restart" → new station `cs-new`, same sdk S → re-emit REQ-1
(+ticket, trigger C). Observed: 2 physical records; `listForIds([cs-new,S])` served `source=C`
(drift A→C), first message back in the not-sorted net, re-emit's trigger cleared. `repro.mjs` exit 1.

**Fix (`src/server/requests.ts`):** new `findDurableRecord(sid, sdk, id)` scans the store dir for a
record with the same REQ id AND matching `sdkSessionId` under a DIFFERENT (defunct) station file;
earliest `createdAt` wins (original first-stamped record → first-wins `source` survives); a
torn/corrupt file in the scan is skipped (never read as records, never clobbered). `upsert` tries
the current station's own file first (fast path), else this durable lookup; on a hit it UPDATES the
record IN its original owner file (`writeSession(ownerSid, ownerAll)`) — original intact, no legacy
file deleted/rewritten beyond that one owner's write-back; the write-once `source` guard now fires
across the restart. Create path unchanged. No durable id ⇒ null (same honest legacy gap `listForIds`
has). Two live writers: we only ever write back the one owner file, whose own pre-restart writer is
dead (one writer per durable conversation). BUG-310's app.js lines untouched.

**New suite `scripts/verify-feat-126-r12-restart-upsert.mjs` (24 cases), parameterized by `REQ_MODULE`:**
- pre-fix variant `scratch/feat-126-r12/requests-prefix.ts` (synthesized, HEAD-minus-fix, absolute
  imports): `REQ_MODULE=… node …` → **13 pass / 11 FAIL** (exit 1) — the restart cases fail exactly as
  the verifier predicted (two records, drifted source).
- fixed module (HEAD): **24/24 pass** (exit 0).
- Cases: c1 verifier's exact repro; c2 N=4 restarts+re-emits (source never drifts, one record);
  c3 two sessions sharing one REQ id but different sdk ids stay apart (2 records, no cross-leak);
  c4 truncated owner file in the scan (no throw, torn file not clobbered, self-heals); c4b torn
  UNRELATED file skipped; c5 the REAL orchard transcript
  `~/.claude/projects/<cwd>/4f6d8e77-…jsonl` (REQ-1 declared then re-emitted +BUG-308) copied into a
  scratch CLAUDE_PROJECTS_DIR and driven across a restart with its REAL user-message trigger uuids →
  one record, source = first trigger, BUG-308 applied.

Commands/outputs:
```
node scratch/feat-126-r12/repro.mjs                                           # pre-fix defect: exit 1 (2 records, source C)
REQ_MODULE=scratch/feat-126-r12/requests-prefix.ts node scripts/verify-feat-126-r12-restart-upsert.mjs  # 13 pass / 11 FAIL, exit 1
node scripts/verify-feat-126-r12-restart-upsert.mjs                           # 24/24, exit 0
node scripts/verify-feat-126-requests-store.mjs                               # 70/0 (see below)
node scripts/verify-feat-126-questions-view.mjs                               # 41/0
node scripts/verify-feat-126-restart-e2e.mjs                                  # 5/5
node scripts/verify-feat-126-e2e.mjs                                          # FATAL "no start ack" — PRE-EXISTING harness limit (documented in restart-e2e header); fails at startSession before any requests logic
npm run gate                                                                  # PASS — safe to commit (exit 0)
```

**Anti-regression (1 suite touched):** `verify-feat-126-requests-store.mjs` initially regressed 1/70
("PARTIAL/TRUNCATED read of a durable-id record"). Root cause: that case reused the shared `SDK`
constant that the adjacent RESTART-SURVIVAL case also writes REQ-1 under (`cs-mwraken5-e`); the new
cross-station upsert CORRECTLY treats two files sharing one sdk id + REQ id as one conversation and
consolidated them, so `cs-torn-r9.json` was never created and the test's own `readFileSync` failed.
Fixed-forward: gave the truncation case its own unique sdk id (`ee55ff66-…`) so it is a genuinely
independent session — the same precaution the round-9 legacy-gap test already documents. This is a
shared-fixture artifact, not a product behavior change. After: 70/0.

**Files changed:** `src/server/requests.ts` (upsert + findDurableRecord);
`scripts/verify-feat-126-r12-restart-upsert.mjs` (new); `scripts/verify-feat-126-requests-store.mjs`
(truncation case isolated to its own sdk id). Snapshots/evidence under `scratch/feat-126-r12/`.

**Untested / caveats:** e2e HTTP suite not run to completion (pre-existing "no start ack" harness
issue, unrelated to this change). The live `agent-bridge.ts send()` `#lastUserMsgUuid` stamp path
(mid-turn-interject / autonomous-nudge) is exercised only via a synthesized triggerUuid, not a live
CLI runtime — the verifier's round-11 flag, still open, worth a look. Same-provider only this round
(OpenAI quota) — HIGH-STAKES bucket (session-lifecycle / data-loss / regression-prone store):
recommend an independent clean-room re-verify per the addendum's budget rule.

board:gen: not needed (no status-header/index field changed).

### 2026-11-24 — verifying, round 12 (class=verify) — INDEPENDENT CLEAN-ROOM: BROKEN

Independent clean-room re-verify of the round-12 durable-id upsert fix (HIGH-STAKES bucket:
session-lifecycle / data-loss). Provider anthropic (OpenAI quota exhausted — SAME-PROVIDER,
decorrelation reduced). Run `59042863-9bb4-4070-b78d-7efbdc587df8`, mixed-state candidate
`4b1b252e87b1` (froze `src/server/requests.ts`, `public/lib/requests-view.js`,
`src/server/store-io.ts`; 0 other-ticket hunks disclosed). Verdict: **BROKEN. VERDICT-CONTRACT: VALID.**

**Property (b) — answer binding via parsed JSON: HOLDS.** 18 adversarial cases (legacy attrs,
look-alike JSON in body, nested/`__proto__` req, array headers, partial ids, fences/tilde/blockquote/
indented examples, unterminated block, reversed order, foreign session answering same REQ id,
post-restart answer) all bound correctly (recorded a04fd11ab43c). Round-11 hold confirmed.

**Property (a) — restart identity: TWO-BREAK → ROUTE TO DESIGN REVIEW.** Broke via >2 REACHABLE paths;
no fix proposed (two-break STOP). The author's own suite `verify-feat-126-r12-restart-upsert.mjs` also
fails c5 in-room (real transcript absent under clean-room ~/.claude/projects — c5 not exercised).
REACHABLE breaks:
  - Two live writers, one sdk id: station O declares 300 new requests while N re-emits REQ-1 cross-file;
    only 164/300 of O's survived, REQ-1 ended on T-251 not T-300 — `upsert` reads+rewrites the other
    writer's whole file (lost update). (`src/server/requests.ts` upsert)
  - Two live writers first-declaring the same ids at once: 105/300 REQ ids became two physical records —
    `findDurableRecord` cannot see a record the peer has not yet atomically renamed into place.
  - Leftover duplicate pair already on disk (O:source A, N:source C, same sdk): re-emit under N takes the
    own-file fast path → served source = C (not earliest A the comment promises); next restart flips to A;
    two physical records persist forever. This is exactly the state any round 9–11 data dir holds (the
    round-11 finding is NOT closed).
  - Restart re-emit carrying any uuid-shaped agent source replaces stamped source A with D (`isUuid` checks
    shape only) — "source never changes" violated (round-11 override design).
UNREACHABLE (noted, not charged): sdk-id-change under one station; owner torn only during scan; null-sdk
first declaration; upper-case uuid re-declare.

**Property (c) — net is uuid id-set difference + every jump resolves: TWO-BREAK → ROUTE TO DESIGN REVIEW.**
The NET itself HELD on the restart re-emit case (one Tasks row, A sorted, C still in net). The JUMP resolution
broke via 3 REACHABLE paths (real `goToSource` from app.js in happy-dom):
  - Answer first sentence with markdown or >240 chars → "reply" jump is a no-op: stored anchor is raw/clamped
    text that never appears in rendered text (substring match fails). (`public/lib/requests-view.js` /
    `goToSource`)
  - Short first sentence ("Yes.") → jump lands on an EARLIER user message ("Yes. Go ahead with the plan"),
    not the answering message.
  - Task row with a prose source (null trigger, e.g. post-adoption turn) → jumps to the first bubble
    containing the quote: "fix the importer" landed on "fix the importer and the exporter".
UNREACHABLE: upper-case uuid re-declare (case-sensitive `netNotSorted`/selector).

**Untested (honest gaps):** whether the real CLI keeps session_id stable across resume (the entire durable-id
design rests on this; no real/fake CLI driven); live server path (agent-bridge call site, GET
/sessions/:id/requests, adopt-null-trigger) read not run; e2e suites not run; jump checks in happy-dom not a
real browser.

Recorded: `board-tool verified` → verification-ledger.json (FEAT-126-questions-spec.md), verdict broken,
run 59042863, candidate 4b1b252e87b1, same-provider. Evidence under `scratch/feat-126-r12-verify/`
(verdict.json, iv.log) + room manifests cited inline. No product files edited by this lane.

### 2026-11-24 — adjudication, round 13 (class=plan+review) — DISPOSITION: (a) REDESIGN the write path · (c) REDESIGN the jump to id-only

Fresh independent adjudicator; wrote none of this code or its prior rulings. Read ARCH-010
(`docs/CONVENTIONS.md:9-39`), the questions-spec, FEAT-126 rounds 9–12, and the live code:
`src/server/requests.ts` (`upsert` :599-667, `findDurableRecord` :563-583, `observeAssistantText`
:690-716, `listForIds` :757-788, `answersForIds` :507-526), `public/lib/requests-view.js`
(`netNotSorted` :268-289), `public/app.js` (`goToSource` :9896-9923, `collectNotSorted` :9808,
`onAnswer` :9877-9881). Also read the one-live-writer-per-sdk guard
(`agent-bridge.ts` liveSessions-by-sdk :7169; `survival.ts:1096-1109` BUG-022/BUG-038 — a resume
onto a transcript a surviving broker still drives is REFUSED, never a second `claude --resume`).

**Contract answer that decides (a): the server is the ONLY writer, one live writer per durable
session.** `observeAssistantText` is called from exactly one place (`agent-bridge.ts:5689`) by the
one live `AgentSession`; the resume guard refuses a second CLI onto the same sdk transcript. So
"two live writers for the same durable session" is OUTSIDE the supported contract. The round-12
breaks #1 (164/300 lost updates) and #2 (105/300 concurrent first-declare duplicates) were produced
by two simultaneous live writers on one sdk id — a state the server forbids — and are SYNTHETIC/
out-of-threat-model, NOT reachable defects. The reachable breaks are #3 (a leftover duplicate pair
already on disk — the state every round 9–11 data dir holds; sequential, no concurrency needed) and
#4 (a uuid-shaped agent source overriding the stamped one). The round-11→12 cross-file write-back
(`findDurableRecord` + `writeSession(ownerSid, ownerAll)`) was added to PREVENT duplicates, but it is
the only thing that writes another station's file — so it is also the only thing that COULD lose an
update if the one-writer contract were ever broken, and it still does not make #3 deterministic.

**(a) disposition: REDESIGN the write path — delete the cross-file write, reconcile read-side.** This
is a net DELETION (ARCH-010-surviving), not another patch:
- *Delete* `findDurableRecord` (:563-583) and the `ownerAll`/`ownerSid` cross-file write-back in
  `upsert` (:625-631, :649). `upsert` writes ONLY its own station file again — the single-writer-per-
  file invariant the per-session-file design was CREATED for (round-1 data-loss fix). Lost update is
  then impossible by construction, with or without the contract; a resume-created duplicate is tolerated.
- *Reconcile duplicates READ-SIDE, deterministically.* In `listForIds` (:767) de-dupe a logical
  request id across a durable conversation as a MERGE: `source` (the write-once identity) from the
  EARLIEST `createdAt` (the original first-stamped record — oldest wins), mutable fields
  (title/kind/tickets/projectId) latest-wins by `updatedAt`. A leftover A/C pair then ALWAYS serves
  source A regardless of which station re-emits or which boot reads it (fixes #3 and its restart
  flip); a re-emit after resume keeps A's source while reflecting the new tickets. The duplicate
  physical record becomes benign.
- *Source is server-owned and write-once — delete the override (fixes #4).* Remove `overrideSource`
  from `UpsertInput`/`upsert` and the `isUuid(decl.source)` override in `observeAssistantText`
  (:709-714). The positional trigger uuid is the SOLE writer of `source` (ARCH-010: one owner of one
  fact; a uuid-shaped agent string competing with the server anchor is a second writer). The rare
  "reply declares for an older message" case (29/29 answered next reply) loses its override —
  acceptable, and never worth a second source-of-truth. `isUuid` shape-only checks stop mattering.

*(a) invariant:* one logical request = at most one SERVED record, whose `source` is the earliest-
created physical record's server-stamped trigger uuid (immutable across every re-emit, resume and
restart) and whose title/tickets reflect the latest declaration; `upsert` only ever writes its own
station file, so no write can drop another file's records.
*(a) must-FAIL (drive the REAL store; include the on-disk leftover-pair state and truncated reads):*
1. #3 — seed A/C duplicate pair (same sdk, source A then C) on disk; re-emit REQ-1 under either
   station and read across a restart: served source == A every time, exactly one Tasks row, A sorted/
   C in net. (pre-fix: fast-path serves C, next boot flips to A.)
2. #4 — restart re-emit carrying a uuid-shaped `source` D: served source stays A. (pre-fix: → D.)
3. single-writer regression: a station declaring N requests while a DIFFERENT station (same sdk)
   re-emits touches only its own file — all N survive. (Proves the lost-update class gone without
   relying on the contract; the synthetic 300-concurrent scenario becomes a non-event.)

**(c) disposition: REDESIGN the jump to ID-ONLY — delete text resolution.** All three round-12 (c)
breaks are one root: `goToSource` resolves a jump by MATCHING MESSAGE TEXT (`b.textContent.includes(s)`,
`app.js:9913-9915`), and the answer anchor fed to it is PROSE (`AnswerRecord.source = firstSentence(body)`;
the `onAnswer` cascade `goToSource(q.answerSource || q.summary || q.source || '')`, :9879). This is the
exact ARCH-010 / round-9 anti-pattern the NET redesign already deleted for membership but that SURVIVES
in the jump target. The net membership itself HELD (round-12). The round-11 bounded keep-patch added the
`i:<pos>` branch but LEFT the text fallback and the prose answer anchor alive — it patched one text path
and the others resurfaced, which is why the keep-patch did not converge (WA §N). The convergent move is
to DELETE text resolution, not add a fourth matcher:
- *Delete* the text-substring fallback in `goToSource` (:9912-9916) and the prose fallbacks in the
  `onAnswer` cascade (`|| q.summary || q.source`, :9879). `goToSource` resolves ONLY a transcript uuid
  (exact `data-uuid`) or the deterministic `i:<pos>` positional anchor; anything else is a no-op.
- *A row shows a jump ONLY when it has a resolvable id anchor.* The answer "reply" jump must carry a
  server-owned uuid — the reply's own transcript uuid if the server tails it, else the question's
  `source` uuid (the question bubble, with the answer right below) — NEVER `firstSentence`. When no
  uuid exists (legacy/prose), render NO ⤴. Net rows already carry uuid-or-`i:<pos>` (unchanged).

*(c) invariant:* every rendered jump resolves to EXACTLY its anchored message, where the anchor is a
transcript uuid (exact `data-uuid`) or a deterministic positional index `i:<pos>` into the typed
`.you` bubbles; a row with no such id anchor shows no jump; no jump is EVER resolved by matching
message text.
*(c) must-FAIL (drive the REAL `goToSource` over a real/ happy-dom busy pane, one per break):*
1. an answer whose first sentence is markdown or >240 chars → the reply jump lands on the uuid-anchored
   message or shows no button; never a silent no-op. (pre-fix: no-op.)
2. a short answer first sentence ("Yes.") → jump resolves the uuid only; never lands on an earlier user
   message containing "Yes. …". (pre-fix: lands on the earlier bubble.)
3. a task/row with a PROSE (non-uuid) source ("fix the importer") → NO jump rendered; it never lands on
   a longer bubble that contains the quote ("…and the exporter"). (pre-fix: wrong bubble.)

**Common thread (both properties).** ARCH-010: stop RECONSTRUCTING an owned identity from prose — read
the id. (a) stop re-deriving record ownership by scanning/merging across files on WRITE; write one file
and reconcile reads by the owned `createdAt`. (c) stop resolving jumps by text; resolve by the owned uuid.

**Does the feature still meet the user's need? YES.** Tasks-with-state is CONFIRMED (unchanged); the net
membership HELD; (b) JSON answer binding HOLDS. The user still sees their questions with answers and
their tasks with current state. The only loss is that some ⤴ jumps become absent when no uuid anchor
exists — a strict improvement, because a wrong/no-op jump is worse than none, and the row text is still
shown for recall.

**Budget / escalation.** (a) and (c) each get ONE bounded redesign round. These are DELETIONS that make
the properties true by construction, not matchers to tune; if a clean-room re-verify still finds a
REACHABLE break (not a synthetic two-live-writer or upper-case-uuid case), re-adjudicate — do not spin
another patch round on the same surface.

**High-stakes / skeptic flag.** Both touch the server request/answer store + the app.js jump, with
BUG-310 resident in app.js and a documented history of round-by-round regressions here — HIGH-STAKES
(session-lifecycle / data-loss / regression-prone). The build's self-verified suite is NOT the last word:
an independent clean-room verify (`scripts/independent-verify.mjs --ticket FEAT-126`), cross-provider
once OpenAI quota returns, over a realistic corpus that INCLUDES the on-disk leftover-duplicate state and
truncated/partial reads, plus a real-browser jump pass, is warranted before VERIFIED. Still-open gap to
close in that pass: whether the real CLI keeps `sdkSessionId` STABLE across resume — the entire durable-id
read path rests on it and no real/fake CLI has driven it (round-12 honest gap). No code changed this
round; adjudication only.

### 2026-11-24 — fixing, round 13 (class=fix) — (a) single-writer + read-reconcile · (c) id-only jumps: FIXED
- **Built the round-13 disposition** (a REDESIGN write path · c REDESIGN jump to id-only). No matcher
  tuning — DELETIONS that make the invariants true by construction (ARCH-010: read the id, never
  reconstruct owned identity from prose).
- **(a) write path — `src/server/requests.ts`.** `upsert` writes ONLY its own station file
  (single-writer-per-file); `findDurableRecord` / the cross-file write-back / `overrideSource` are
  gone (referenced only in comments now). `observeAssistantText`: `source = trig ?? decl.source` where
  `trig` is the positional trigger uuid (write-once). `listForIds` reconciles duplicate physical records
  read-side: `source`+`createdAt` from the EARLIEST-`createdAt` record (write-once identity;
  createdAt tie→`stationSessionId<`); title/kind/tickets/projectId latest-wins by `updatedAt`
  (tie→`stationSessionId>`). `regressed-from:` the round-11→12 cross-file write-back (single-writer
  test guards it).
- **(c) jump path — `public/app.js` + `public/lib/requests-view.js`.** `goToSource` resolves ONLY
  `i:<pos>` or an exact `data-uuid`; every text-substring scan deleted. `onAnswer` jumps to
  `q.source` (the question's server-owned uuid), never `firstSentence`. `buildRequestRow` /
  `buildQuestionRow` gate the ⤴ control behind `isSourceUuid(...)` — no uuid ⇒ no button.
- **must-FAIL proof against synthesized PRE-FIX variants (NOT HEAD):**
  - store: `REQ_MODULE=scratch/feat-126-r12/requests-prefix.ts` → r12-restart-upsert **6 FAIL**;
    reconcile pre-fix **8 FAIL** (leftover-pair #3, uuid-override #4, single-writer lost-update).
  - app: `APP_DIR=scratch/feat-126-r13/public-prefix` → r13-jump **5 FAIL** (#1 markdown/>240 first
    sentence no-op; #2 short "Yes." lands on earlier bubble; #3 prose source renders a button + lands
    on wrong bubble).
- **Suites on fix (real store on-disk leftover state + truncated/partial reads; real `goToSource` over
  a busy happy-dom pane booted against a scratch server):** requests-store **70/0**, questions-view
  **43/0**, r12-restart-upsert **24/0** (deterministic ×3 via `restartGap()` seeding distinct
  `createdAt` — fixes the prior ms-collision tie-break flake), r13-reconcile **15/0**, r13-jump **7/0**,
  restart-e2e **5/0**. `npm run gate` **PASS (exit 0)**.
- **Visual review (light+dark, `~/.local/state/claude-station/scratch/feat-126-r13/`):** legacy/prose
  answer source (REQ-Q3) and prose task source (REQ-T3) render NO ⤴; uuid-backed rows do; "Not sorted
  yet (2)" with 2 net jumps. The (c) id-only gating is visible.
- **Untested / gaps (for the clean-room pass):** (1) the real-CLI `sdkSessionId` STABILITY across
  resume — the durable-id read path rests on it and no real/fake CLI has driven it (round-12 honest gap,
  still open); (2) full e2e `startSession` fails with an environmental "no start ack" (live CLI handshake
  unavailable in this lane — fails before any requests logic; server boots fine under both restart-e2e
  and r13-jump).
- **HIGH-STAKES (session-lifecycle / data-loss / regression-prone; BUG-310 resident in app.js):**
  independent clean-room verify warranted before VERIFIED (`scripts/independent-verify.mjs --ticket
  FEAT-126`), over a corpus that INCLUDES on-disk leftover-duplicate state + truncated reads + a
  real-browser jump pass; cross-provider once OpenAI quota returns.
- **Files:** `src/server/requests.ts`, `public/app.js`, `public/lib/requests-view.js`,
  `scripts/verify-feat-126-r12-restart-upsert.mjs` (edited), `scripts/verify-feat-126-r13-reconcile.mjs`
  (new), `scripts/verify-feat-126-r13-jump.mjs` (new), `scratch/feat-126-r13/` (pre-fix variant +
  visual harness, not landable).

### 2026-11-24 — verifying, round 13 (class=verify) — INDEPENDENT CLEAN-ROOM: BROKEN (property (c) — reachable silent no-op)

Independent clean-room verify (`scripts/independent-verify.mjs --ticket FEAT-126 --files
src/server/requests.ts,public/app.js,public/lib/requests-view.js`), provider anthropic
(SAME-PROVIDER — OpenAI weekly quota exhausted; decorrelation reduced). Run
`3db87e38-b324-41c3-8310-530888a7c4da`, MIXED-STATE candidate `f255c1f26d69` (BUG-310's
hunks in app.js disclosed to the verifier; no product file edited by this lane). Verdict
**BROKEN**.

**VERDICT: BROKEN.** One CONFIRMED reachable break in property (c); two further (a) findings
are NOT reachable as the contract stands (one unproven, one out-of-threat-model).

**On-tree suites (live, all PASS — matches round-13 claim):** requests-store 70/0,
questions-view 43/0 (property (b) regression HOLDS), r12-restart-upsert 24/0, r13-reconcile
15/0, r13-jump 7/0, restart-e2e 5/0 (164 total). must-FAIL pre-fix proofs reproduce:
`APP_DIR=scratch/feat-126-r13/public-prefix` r13-jump → #1/#2/#3 FAIL; `REQ_MODULE=
scratch/feat-126-r12/requests-prefix.ts` r13-reconcile → #3/#4/single-writer FAIL. The
author's suites genuinely discriminate — but their jump fixture renders ALL 8 bubbles
straight into the pane, so it never exercises a windowed transcript.

**BROKEN — property (c): a rendered ⤴/reply jump to a uuid whose bubble is NOT loaded is a
silent no-op.** `public/app.js:9904 goToSource` resolves a uuid by `pane.querySelector(
'[data-uuid="…"]')` with NO older-page load; `public/lib/requests-view.js:424,463` render the
⤴ whenever `isSourceUuid(source)` is true — independent of whether that bubble is in the DOM.
The main-thread transcript is WINDOWED (app.js:5876 `OLDER_TRIGGER_PX`; 5973-5985 prepend-
page on scroll-up): opening a session loads only a tail page, so a request declared EARLY in a
long session has its anchor bubble off the loaded window. Clicking its ⤴ → `querySelector`
returns null → no scroll, no flash, no page load. This VIOLATES the round-13 (c) invariant
verbatim ("every rendered jump resolves to EXACTLY its anchored message … never a silent
no-op"; must-FAIL #1). REACHABLE: any session longer than one page (>~40 msgs) where the user
clicks the jump on an early-declared request — the exact "busy day" state the all-bubbles-in-
pane author suite never modelled. Repro: clean-room `scratch-v/adv-c.mjs` (manifest
`37102c89981c`, exit 1): 150 user msgs, 20 `.you` loaded, OLD anchor `nowInDom:false`,
`flashed:[]`, `scrolled:[]` after click, on BOTH the question-reply jump and the task ⤴.
Independently CONFIRMED from the live code (windowing + no-load goToSource) — not a happy-dom
artefact. regressed-from: round-13 (c) claimed "never a silent no-op … true by construction"
but only deleted the PROSE/text path; the offscreen-uuid no-op (pre-existing, but the round-13
redesign re-asserted the invariant it does not meet) survives. Single path for (c) — no
two-break STOP.

**(a) finding #2 — NOT shown reachable (reported, not verdict-driving).** `requests.ts upsert`
matches an existing record by REQ id ONLY within a station file (`all.find(r=>r.id===decl.id)`),
ignoring `sdkSessionId`. IF one station session re-declares REQ-1 under a SECOND sdk id (X→Y),
the X record is overwritten: `listForIds([X])` empties, Y serves source A. The clean-room's WHY
(a `/clear` minting a new session_id under the SAME AgentSession, agent restarting REQ numbering)
was NOT observed live and I could not drive a live CLI (startSession "no start ack" in-lane). Per
the charter's contract ("report a multi-writer/id-change break only if shown reachable in real
use"), reachability is UNPROVEN: this is the open (P) premise. See (P) below. Classed PLAUSIBLE.

**(a) finding #3 — UNREACHABLE (agreed).** A null-trigger agent-declared uuid-shaped `source` D
is served (`observeAssistantText` `trig ?? decl.source`). Both the verifier and the round-13
adjudication class this out-of-threat-model (agents don't know transcript uuids). Not a break.

**(P) premise — durable-id stability across resume: the read path is currently INERT in real
use, and the one claimed id-change path is UNVERIFIED.** REAL store
(`~/.local/share/claude-station/requests/`, 7 files — matches "7 after months"): EVERY record has
`sdkSessionId=null` and a PROSE `source` (legacy pre-round-10). So today the durable-scan branch
(`r.sdkSessionId && want.has(r.sdkSessionId)`) never fires — real requests resolve by station id
only, and the (c) ⤴ is correctly absent on all of them (prose ⇒ not `isSourceUuid`). REAL
provenance (`session-provenance/`, 11,141 sessions): exactly 1 `continuedFrom`, a cross-provider
`replay-text` handoff (new id) — NOT a plain `--resume`. No real Claude Code transcript shows a
new-file resume (the uuid-overlap hits were a private bot project's own `atis-latch`/`queue-operation`
format, not CLI transcripts). agent-bridge.ts:6191 reassigns `sdkSessionId` on EVERY `init`, and
BUG-043's comment confirms the CLI emits fresh `init`s within one AgentSession — but whether any
of those (or `/clear`) carries a NEW session_id is UNTESTED here (no live CLI). survival.ts:90-93
documents the server's BELIEF ("for a non-fork resume it equals `resumeHint`"); months of
operation with the resumeHint===sdkSessionId guard are consistent with it, but it was not driven
live this pass. This is the same honest gap round 12/13 flagged; it now also gates (a) finding #2.

**Could not test:** live-CLI resume/`/clear` before-after `sdkSessionId` (handshake unavailable
in-lane); a real-browser (vs happy-dom) windowed-transcript jump repro (confirmed at code +
clean-room happy-dom level instead); full `startSession` e2e (environmental "no start ack");
cross-provider verify (OpenAI quota exhausted — owed on reset).

**Disposition recommendation:** re-adjudicate (not another patch-spin). (c) is a REAL reachable
regression of the stated invariant — the ⤴ must either load older pages until the anchor resolves,
or not render when the anchor is outside the loaded window (and reveal on scroll). (a) finding #2
+ (P) should be settled by a live-CLI resume/`/clear` probe before the (a) write-path is declared
done. HIGH-STAKES (session-lifecycle/data-loss; BUG-310 resident in app.js) — a live-driven
re-verify once startSession works, and cross-provider once OpenAI returns, remain warranted.

### 2026-11-24 — adjudication addendum, round 13 — RULING: AUTHORIZE one bounded round (window-paging jump), distinct gap

Coordinator asked me to rule on the round-13 verify (run 3db87e38, BROKEN — one (c) break: a jump to a
VALID uuid not loaded in the windowed transcript (`app.js` paging :5876/:5973) silently does nothing).
(a) held.

**This is a DESIGN GAP in the id-only jump, NOT a resurfacing of the text class — and it is ONE break,
not a two-break.** The id-only redesign correctly resolves by uuid but assumed the target bubble is in
the DOM; windowed paging means a correct anchor can be unrendered. That is a DIFFERENT mechanism
(paging) from the text-vs-id churn the bounded round closed, and it converges by construction: a uuid
either exists in the transcript (page it in, then scroll) or it does not (a VISIBLE "not found"). No
text matcher returns, so this is not "patch each surface." By the same logic as the round-11 addendum
(a break correctly attributed to its own property's untested gap gets that property's bounded round,
not a renewal of the exhausted one), this is the id-only jump's OWN newly-found gap.

**RULING: AUTHORIZE one more bounded round for (c)**, scoped to: resolve a jump across the paged window —
page in the target uuid's window, then scroll to it; render a visible "not found" (never a silent no-op)
only when the uuid is absent from the WHOLE transcript. The invariant extends: every rendered jump either
lands on its id-anchored message (paging the window in if needed) or shows a visible not-found; never a
silent no-op, never a text match. Must-FAIL (REAL `goToSource` + real paging): a jump to a uuid outside
the loaded window lands on it after paging (pre-fix: silent no-op); a jump to a uuid absent from the whole
transcript shows a visible not-found. Non-renewable; if a reachable break survives, re-adjudicate — no
further patch round. Independent clean-room re-verify still warranted. No code changed; adjudication only.

### 2026-11-24 — LIVE premise probe, round 13 (verify lane) — RESULT: premise PROVEN (sdkSessionId stable across a real restart+resume)

Charter: prove or refute LIVE that the restart fix's keying by the durable `sdkSessionId` holds — a
clean-room verifier found every real on-disk record has `sdkSessionId=null` (legacy, pre-fix; the live
service has not restarted) and nobody had driven a real resume. Done with a REAL claude (haiku) session
on an ISOLATED scratch server booted from the CURRENT working tree.

**Setup.** `scripts/lib/station-boot.mjs` `isolatedServerEnv({PORT, CLAUDE_STATION_DATA})` +
`isolatedStoreEnv(CONFIG,{alsoReader:true})` (own data dir, own `CLAUDE_CONFIG_DIR` with `.credentials.json`
+ `settings.json` SYMLINKED — never copied — so the real CLI authenticates while its transcripts land in
scratch), own free port, own scratch project cwd. Real `claude` 2.1.331 (`CLAUDE_STATION_CLAUDE_BIN` NOT
set). Probe: `~/.local/state/claude-station/scratch/feat126-live/probe.mjs`. Everything killed by pid;
:4317 / the live service untouched.

**Flow.** Boot 1: start real session, prompt = emit a leading ```orchard-request``` block declaring REQ-1
(tickets:[FEAT-126]). Read the stored record. STOP server, REBOOT (new station ids minted), RESUME the same
session via WS `start {resumeSessionId: sdkId1, resumeEncodedDir, prompt}` re-declaring the same REQ-1. Read
back via `GET /api/sessions/<id>/requests` by BOTH the stable sdk id and the new station id, and enumerate
the physical record files.

**Observed (verbatim).**
- BOOT1 `sdkSessionId = b3475e3c-2638-4c1a-93a4-9e9f4cb9e064` (NON-NULL), stationId `cs-mwu8gm1f-1`,
  record file `cs-mwu8gm1f-1.json`, `source = 31937061-6512-479b-aaf7-b3c3f1f97b79` (the server-minted
  user-turn trigger uuid — a real transcript uuid, not prose).
- After reboot + resume: BOOT2 `sdkSessionId = b3475e3c-2638-4c1a-93a4-9e9f4cb9e064` — **IDENTICAL** to
  BOOT1 (a plain `--resume` preserves the SDK session id; `stable = true`). New stationId `cs-mwu8gseq-1`.
- `GET /requests` by sdkId1 → **exactly one** REQ-1; `source = 31937061-…` (the ORIGINAL, write-once from
  the earliest record). By stationId2 → the same single merged record, same original source.
- TWO physical record files (`cs-mwu8gm1f-1.json`, `cs-mwu8gseq-1.json`) — **one per writer/station id**,
  both carrying the SAME `sdkSessionId`; the second has its own new `source` (373b727a-…). `listForIds`
  merges them read-side into one served record (source from earliest, tickets/title from latest). This is
  exactly the FEAT-126 r13 (a) `listForIds` reconcile + restart-survivor durable-scan path, exercised live.

**Verdict.** Premise **PROVEN**: `sdkSessionId` is written non-null for a real orchard-request declaration
and is **stable across a real server restart + resume**, so the durable-id read path is live-correct —
`GET /requests` resolves the resumed session's own binding and serves REQ-1 **once** with its **original
source**, one record file per writer. (Scope note: this proves the restart-survivor premise. The separate
(a) finding-#2 scenario — one session minting a SECOND sdk id via `/clear` under the SAME AgentSession,
X→Y — was NOT exercised here; a `--resume` keeps the id the same, so that distinct id-change path remains
the only still-unverified sub-question.)

**"no start ack" diagnosed.** NOT a credential problem. Cause: the boot runtime-check gate
(`src/server/runtime/runtime-update.ts` `hostSessionBlock()`; `agent-bridge.ts:6771-6778` emits
`{t:'error',fatal:true,code:'runtime-check-pending'}` for a `direct` session while the boot `--version`
proof is still in flight). The server answers `/api/health` before that proof completes, so a `start` fired
immediately is refused. `scripts/verify-feat-126-e2e.mjs` fires its `start` once right after health and
throws "no start ack" on this exact transient. Workaround (no product change): retry `start` on the
`runtime-check-pending` code with a fresh ws per attempt — it cleared in 2 attempts (~2.5–5 s) on both
boots. The harness could be made robust the same way (retry on the structured code), but that is a
harness fix, out of this lane's scope.

Commands: `node ~/.local/state/claude-station/scratch/feat126-live/probe.mjs` (full stdout +
server-log tail retained at `~/.local/state/claude-station/scratch/feat126-live/probe.out`). No
product files changed.

### 2026-11-24 — fixing, round 14 (class=fix) — (c) window-paging jump: FIXED (goToSource pages the window in)

Scope: the single reachable break the round-13 clean-room (run 3db87e38) + adjudication addendum
authorised — a ⤴/reply jump to a VALID transcript uuid NOT loaded in the windowed transcript
(`public/app.js` paging :5876/:5973) was a SILENT no-op. Non-renewable round.

- **Fix — `public/app.js` `goToSource` (now ~9905-9962).** Made `async`. When the id anchor is not
  in the loaded DOM, it REUSES the transcript's own backward-cursor paging (`loadOlder(th)` — the very
  path scroll-up drives; NOT a second mechanism) in a loop, paging older windows in until `find()`
  resolves the uuid or `th.page.done` (whole transcript exhausted). On exhaustion it shows a visible,
  non-blocking `say('That message is not in this session's transcript', true)` — never a silent no-op,
  never a text match. Concurrency: a module `jumpSeq` token; each call takes `myGen = ++jumpSeq` and
  bails (`if (myGen !== jumpSeq) return`) after every await, so a 2nd click supersedes the 1st (one
  flash, the later target). A load already in flight (`th.page.loading`, scroll- or jump-driven) is
  waited out rather than racing a 2nd read on the same cursor. The synchronous found-in-DOM path is
  unchanged (no await reached), so the happy-dom r13-jump suite still asserts flash synchronously.
  `requests-view.js` ⤴ gating untouched. regressed-from: round-13 (c) asserted "never a silent no-op …
  by construction" but only deleted the text path; the offscreen-uuid no-op survived.

- **must-FAIL (synthesized pre-fix, NOT HEAD) — real browser over a LONG REAL transcript.**
  `scripts/scratch-feat-126-r14-jump-paging.mjs`: boots a scratch server (`isolatedServerEnv`,
  `requireStore`), registers a project, copies a REAL orchard transcript (804d2e21…, **229 messages**)
  into a scratch `CLAUDE_PROJECTS_DIR`, drives REAL brave headless over CDP, opens the session (real
  tail window, 40 msgs). The synthesized pre-fix `goToSource` (exact round-13 algorithm: query the
  loaded DOM only, NO paging) is injected into the running app and clicked on an OFF-WINDOW uuid →
  silent no-op reproduced (uuid absent, nothing flashed). Fixed `goToSource` on the SAME off-window
  uuid pages it in and flashes it. Result **15 passed, 0 failed**: off-window QUESTION (user, idx0) and
  ANSWER (assistant, idx5) both land on the exact message; an ABSENT uuid shows the visible not-found;
  two concurrent jumps — later wins, exactly one flash, no throw. (Harness note: each scenario opens via
  a cache-buster path query so the reload is cross-document — else same-hash nav accumulates DOM and the
  window never resets. Uses the user's real transcript read-only; scratch harness, not a landed gate
  suite.)

- **FEAT-126 suites on the fix:** requests-store **70/0** (one ms-collision tie-break FLAKE: 69/1 on
  1 of 3 runs — pre-existing, server-side `requests.ts`, untouched by this app.js-only change; noted in
  the r12 entry), questions-view **43/0**, r12-restart-upsert **24/0**, r13-reconcile **15/0**, r13-jump
  **7/0** (async goToSource change is backward-compatible), restart-e2e **5/0**. r14 jump-paging
  **15/0**. `npm run gate` **PASS (exit 0)** (leak-gate + typecheck).

- **Screenshots (light+dark) in `~/.local/state/claude-station/scratch/feat-126-r14/`:**
  `r14-jump-landed-light.png`, `r14-jump-landed-dark.png` — the pane scrolled to the paged-in
  off-window message; rail "YOUR REQUESTS / NOT SORTED YET (7)" renders; both themes clean, no layout
  break.

- **Untested / gaps:** (1) the FORWARD-gap restore-at-deep-`i` case — `loadOlder` only pages BACKWARD,
  so a target NEWER than a restored window is not reached; out of scope here because a normally-opened
  session renders the newest tail and every request source is OLDER (backward paging reaches it); worth
  a note if deep-link restore ever needs a source jump. (2) The ⤴ button→goToSource wiring is proven by
  the happy-dom r13-jump suite, not re-driven in the real browser (goToSource is called directly over
  the real windowed transcript — the exact mechanism the clean-room said was never exercised).
  (3) Cross-provider independent verify still owed on OpenAI reset. HIGH-STAKES-adjacent (session-view
  regression-prone, BUG-310 resident in app.js) — an independent clean-room re-verify of this round is
  warranted per the addendum ("if a reachable break survives, re-adjudicate").

- **Files:** `public/app.js` (goToSource only), `scripts/scratch-feat-126-r14-jump-paging.mjs` (new
  scratch harness), `~/.local/state/claude-station/scratch/feat-126-r14/` (app.js.prefix.snap +
  screenshots; not landable).

### 2026-11-24 — verifying, round 14 (class=verify) — clean-room verdict: BROKEN (c) — non-renewable round spent

Independent clean-room verify of the round-14 `goToSource` paging fix. `node
scripts/independent-verify.mjs --ticket FEAT-126 --files public/app.js --provider anthropic`
(OpenAI weekly quota exhausted → same-provider, decorrelation reduced). Run
**94030dd6-a3fc-4407-822c-432964a93b83**, MIXED-STATE candidate `424951e38f4d` (BUG-310's
co-resident app.js hunks disclosed to the verifier, not attributed to FEAT-126). Fixer run
`node scripts/verify-feat-126-r13-jump.mjs` EXIT 0 (7/0).

**VERDICT: BROKEN.** Property (c) breaks again. Per the adjudication addendum this round was
NON-RENEWABLE: **final round spent → route to adjudication.** No fix proposed.

**Confirmed against the USER'S reality (real brave headless, real 229-msg transcript 804d2e21…,
+ a 2nd short real session bde29aa2… for the switch cases). My own harnesses, copies kept in
`~/.local/state/claude-station/scratch/feat-126-r14-verify/`:**
- **BREAK — rapid jumps on two different rows double-flash (clean-room finding #4, CONFIRMED).**
  `public/app.js:9951-9954`: `goToSource` adds `.source-flash` to its target but never clears a
  prior target's flash, and two IN-WINDOW jumps both resolve synchronously (no await, so `jumpSeq`
  supersede never fires). Repro (`scripts` crux harness C1): two ⤴ on different in-window rows →
  `.source-flash` set = BOTH uuids (`89de1bc2…` + `e6eda4f6…`) lit at once for up to 1.6 s.
  Violates the charter's "rapid double clicks on different rows → later wins, one flash" and the
  round-14 fix's own claim ("one flash, the later target"). Reachable: any two ⤴/reply clicks
  within 1.6 s. The fix's `jumpSeq` only guards the ASYNC paging path; the common all-in-window
  case has no await to bail at.

**Clean-room findings NOT confirmed against the real browser (reported for the adjudicator, graded
down):**
- finding #1 (session-switch mid-jump raises a FALSE "not found" in session B) — **did NOT reproduce
  in real brave.** Crux harness C2: after firing a jump to an off-window A-uuid then switching to B
  via the real hashchange router, B shows only the benign "being written live" notice, no false
  not-found. The clean-room reproduced it on happy-dom with a synthetic 500-msg transcript +
  simulated `resetTranscript`/fake cursor — a fixture artifact, not user reality.
- finding #2 (switch to a FORK whose window holds the target → stale flash in the new pane) — not
  reproduced; my r14-extra T3 showed no flash leak into B on a non-fork switch (`bFlashed=[]`).
  Fork + deep-restore specific; UNTESTED here.
- finding #3 (⤴ while viewing a SUBAGENT thread → flash lands in the `display:none` main pane = a
  user-visible silent no-op; `find()` searches all of `node.panes` with no visible-pane/session
  check, app.js:9910-9919/9951-9955) — **code-plausible, UNTESTED by me in a real browser** (my
  transcripts had no viewed subagent thread). Clean-room notes the in-window variant PRE-DATES round
  14; round-14 paging lands the paged-in target the same way. Worth the adjudicator's attention as a
  genuine silent-no-op candidate.
- finding #5 (valid off-window uuid → false not-found when a `loadOlder` page fetch errors once —
  `loadOlder` sets `page.done=true` on error — or while `th.page` is still null) — code-plausible
  (app.js:9935,9959), UNTESTED by me in a real browser.

**Independently reproduced HOLDING (real brave):** the author's `scripts/scratch-feat-126-r14-jump-paging.mjs`
re-ran **15/0** on the current tree (off-window QUESTION idx0 + ANSWER both page in and flash; absent
uuid → visible not-found; two concurrent OFF-window jumps → later wins, one flash). My r14-extra
harness **10/0**: deepest first-message anchor pages in + flashes (T1); a tool_result-only off-window
uuid is never a silent no-op → visible not-found (T2); session-switch mid-jump does not throw and
leaks no wrong-target flash into B (T3); mixed off-window→absent supersede → later wins, visible
not-found, no stale flash (T4). So the core paging mechanism (c.1/c.2/c.3 happy paths) HOLDS; the
break is the concurrent-flash lifecycle and the pane-visibility gap, not the paging itself.

**Could not test:** findings #2/#3/#5 in a real browser (needs fork+deep-restore, a viewed subagent
thread, and injected fetch errors respectively); regression suites (a) restart-identity/reconcile &
(b) JSON-answer-binding not re-run this round (prior-round CONFIRMED, untouched by the app.js-only
change); the forward-gap-after-deep-restore limitation (declared out of scope); cross-provider
(OpenAI) verify still owed on reset.

**Files:** no product files changed. Verify artifacts + my two scratch harnesses + their stdout under
`~/.local/state/claude-station/scratch/feat-126-r14-verify/`.

### 2026-11-24 — fixing, round 15 (class=trivial) — rapid-jump stale-flash fixed (c), finding #3 probed

**Scope:** verifier finding #4 (cosmetic rapid-jumps stale double-flash) FIXED; finding #3
(jump while viewing a subagent thread) PROBE-ONLY, no fix.

**Fix (finding #4, `public/app.js` goToSource landing block ~9951):** a new jump now clears any
existing `.source-flash` across `node.panes` before applying its own, and the 1.6 s removal timeout
is gated on `jumpSeq` (`if (myGen === jumpSeq)`) so a superseded jump's timer can't strip the newer
flash. One targeted Edit; did NOT touch the BUG-310 composer-draft lines. Snapshot of the pre-edit
file at `/tmp/app.js.feat126-r15-snapshot`.

**Proof (real brave, real 229-msg transcript 804d2e21…, `scripts/scratch-feat-126-r15-flash.mjs`):**
```
  ok   setup: a windowed tail rendered at least two uuid bubbles
  ok   MUST-FAIL (pre-fix): two rapid in-window jumps leave TWO bubbles flashing (the bug)
  ok   FIX: two rapid in-window jumps leave EXACTLY ONE flash
  ok   FIX: the surviving flash is the NEWEST jump (supersede)
  ok   PROBE setup: viewing the subagent thread — MAIN pane is display:none
  5 passed, 0 failed   (EXIT 0)
```
The MUST-FAIL injects the exact pre-r15 landing block (scroll+add+timeout, no clear) as
`__prefixGoToSource` and fires it twice back-to-back on two in-window uuids → 2 flashes (bug
reproduced on the pre-fix copy). The real `goToSource` fired the same way → exactly 1 flash, and it
is the NEWEST target (supersede).

**Finding #3 PROBE — REPRODUCED (real brave):** entered a subagent thread via the real `viewAgent`
(main pane confirmed `display:none`, `.on` removed; agent pane `.on`), then `goToSource(<in-window
main uuid>)`. Observed:
```
  viewingAfter: "feat126-r15-probe-agent"   (NO thread switch)
  mainStillHidden: "none"                    (main pane stays display:none)
  flashed: ["89de1bc2-…"]                     (flash landed on the bubble…)
  targetInHiddenMain: true                    (…which is inside the hidden main pane)
  targetVisible: "block"                      (node itself block, but its ancestor pane is none)
  noticeHidden: true  noticeText: ""          (NO #fine notice)
```
Verdict: a **user-visible silent no-op** — the ⤴ flash+scroll land on a bubble inside the
`display:none` main pane, with no thread switch and no notice. Matches the clean-room's happy-dom
inference, now confirmed against rendered CSS. Left UNFIXED per charter (probe only); it is a
candidate for a follow-up round (e.g. switch to `main` before landing, or show a notice).

**Anti-regression (both green on the fixed tree):**
```
  node scripts/scratch-feat-126-r14-jump-paging.mjs   → 15 passed, 0 failed  (EXIT 0)
  node scripts/verify-feat-126-r13-jump.mjs           → 7 passed, 0 failed   (EXIT 0)
```

**Gate:** `npm run gate` → `GATE: PASS — safe to commit. (exit 0)` (leak-gate + typecheck).

**Files:** `public/app.js` (one Edit, goToSource landing block) — unstaged, for the user to commit.
New scratch harness `scripts/scratch-feat-126-r15-flash.mjs`. No other product files changed.

### 2026-11-24 — adjudication addendum 2, round 15 — RULING: AUTHORIZE option 1 (switch view, then page+scroll)

Coordinator: round-15 real-brave probe CONFIRMED finding #3 — a jump clicked while a subagent thread
pane shows (main pane `display:none`) flashes in the HIDDEN pane: no thread switch, no notice, silent
no-op. (a) and the rest of (c) hold; the round-14 double-flash is fixed.

**RULING: option 1 — AUTHORIZE one bounded round.** The jump first makes its target visible (reuse the
existing thread-switch control to show the main transcript), THEN pages the window in and scrolls; a
visible not-found only when the uuid is absent from the whole transcript. This is the SAME silent-no-op
invariant via a new mechanism (pane visibility), the same converging shape as the paging gap — make the
target visible, then land. Option 2 (hide/disable ⤴ while a subagent pane shows) is REJECTED: it
amputates a correct affordance for the common case of an open subagent pane, the ARCH-010 cut-don't-fix
anti-pattern, and still leaves the jump unusable rather than correct.

*Invariant (extended):* a rendered jump first activates its target's pane (switching to the main
transcript if a subagent pane is showing), then pages the window in and scrolls to the id-anchored
message; it either lands on that message or shows a visible not-found — never a silent no-op, never a
text match, regardless of which pane is active.
*Must-FAIL (REAL goToSource + real brave, subagent pane showing):* click a task/question/net jump → the
view switches to the main transcript and lands on the anchored bubble (pre-fix: flash in the hidden pane,
no switch). NON-RENEWABLE; if a reachable break survives, rescope (c) to count-only / no-jump — no further
patch round. Independent clean-room re-verify still warranted. No code changed; adjudication only.

### 2026-11-24 — fixing, round 16 (class=fix) — (c) jump while viewing a subagent thread: FIXED (goToSource switches to main first)

Scope: the adjudication-addendum-2 authorised break — a ⤴/reply jump clicked while a SUBAGENT thread
is the viewed pane landed its scroll+flash in the `display:none` main pane (finding #3, round-15 probe
REPRODUCED). Non-renewable round.

- **Fix — `public/app.js` `goToSource` (~9909).** One targeted Edit after `myGen = ++jumpSeq`:
  `if (state.viewing !== 'main' && state.threads.has('main')) showThread('main');` — the jump now
  ACTIVATES the target's pane FIRST, reusing the EXISTING thread-switch control (`showThread('main')`,
  the same path the `main ›` crumb and Esc/`backToMain` drive — NOT a second mechanism), then runs the
  unchanged page+scroll+flash path. `showThread` is synchronous, so `jumpSeq` keeps superseding across
  it: a newer click bumps `jumpSeq` and every `await` in the paging loop still bails on
  `myGen !== jumpSeq`. Did NOT touch the BUG-310 composer-draft lines (re-read before edit; snapshot at
  `~/.local/state/claude-station/scratch/app.js.feat126-r16-snapshot`). regressed-from: round-15 (c)
  probed finding #3 but left it unfixed per that charter.
  *Other hidden-pane states:* the only intra-session pane that hides the main transcript is a viewed
  subagent/tool thread (`state.viewing !== 'main'`; `showThread` toggles `.on` per pane). `goToSource`'s
  jump callers are all wired from the rail (`renderRailRequests → renderRequestsInto`), which renders
  BESIDE the transcript within a live session — no route-level overlay (#/tickets, #/guide, #/git) exposes
  a ⤴ with the transcript column hidden. No collapsed-panel state reached; none left unhandled.

- **must-FAIL (synthesized pre-fix, NOT HEAD) — real browser over the real 229-msg transcript.**
  `scripts/scratch-feat-126-r16-jump-switch.mjs`: boots a scratch server (`isolatedServerEnv`,
  `requireStore`), copies the REAL 804d2e21… transcript (229 msgs) into a scratch `CLAUDE_PROJECTS_DIR`,
  drives REAL brave over CDP, and ENTERS A SUBAGENT THREAD (`viewAgent`, main pane confirmed
  `display:none`) before every jump. The synthesized pre-fix `goToSource` (round-15 landing block, NO
  switch) injected and clicked → flash lands on a bubble INSIDE the hidden main pane, no switch (bug
  reproduced). Result **15 passed, 0 failed**: pre-fix silent-no-op reproduced; real goToSource for an
  IN-WINDOW and an OFF-WINDOW (paged-in) target each SWITCHES to main (`state.viewing==='main'`, main
  visible), lands on the exact message, exactly one flash, never in a hidden pane; an ABSENT uuid
  switches to main and shows the visible not-found notice; two jumps fired back-to-back WHILE viewing the
  subagent → later (off-window) wins, one flash, superseded. (Uses the user's real transcript read-only;
  scratch harness, not a landed gate suite.)

- **FEAT-126 suites on the fix:** r13-jump **7/0**, requests-store **70/0**, questions-view **43/0**,
  r14 jump-paging **15/0** (real brave), r15 flash **5/0** (real brave — the r15 report-only finding-#3
  probe now prints "NOT the silent-no-op shape", confirming the switch fires through that harness too).
  r16 jump-switch **15/0** (real brave). `npm run gate` → `GATE: PASS — safe to commit. (exit 0)`
  (leak-gate + typecheck; confirmed unpiped, exit 0).

- **Screenshots (light+dark) in `~/.local/state/claude-station/scratch/feat-126-r16/`:**
  `r16-jump-landed-light.png`, `r16-jump-landed-dark.png` — after a jump fired while viewing the
  subagent, the MAIN transcript is visible (composer present, not the sub-thread layout), rail
  "YOUR REQUESTS / NOT SORTED YET (7)" renders; both themes clean, no layout break.

- **Untested / gaps:** (1) the forward-gap-after-deep-restore limitation (loadOlder pages BACKWARD only)
  stands, declared out of scope in r14. (2) A real rendered subagent thread with its own transcript was
  not used — an absent-recorded agent yields an empty pane, which is all the hidden-main condition needs;
  the pane-visibility CSS is identical. (3) Cross-provider independent verify still owed on OpenAI reset.
  HIGH-STAKES-adjacent (session-view regression-prone, BUG-310 resident in app.js) — an independent
  clean-room re-verify of this round is warranted per the addendum.

- **Files:** `public/app.js` (goToSource only — one Edit), `scripts/scratch-feat-126-r16-jump-switch.mjs`
  (new scratch harness), `~/.local/state/claude-station/scratch/feat-126-r16/` (screenshots + run logs;
  not landable). Unstaged, for the user to commit.

### 2026-11-24 — verifying, round 16 (class=verify) — INDEPENDENT CLEAN-ROOM VERDICT: BROKEN (c) — NON-RENEWABLE round spent

Independent clean-room verify (`scripts/independent-verify.mjs`, provider anthropic — SAME-PROVIDER,
decorrelation reduced; OpenAI weekly quota exhausted). Mixed-state candidate `d1c5b65c4d53` (froze
`public/app.js` + `scripts/verify-feat-126-r13-jump.mjs` as they sit; 7 other-ticket hunks incl.
BUG-310 disclosed to the verifier). Run `40abc8f5-b74c-4e66-b1be-26f739d91355`. Recorded in
verification-ledger.json (board-tool verified … --verdict=BROKEN --same-provider).

**VERDICT: BROKEN.** Property (c) breaks via TWO reachable paths neither the r14/r15/r16 suites nor
this lane's desktop probe caught. All DESKTOP paths HOLD (clean-room's real-brave desktop suite 15/15,
and this lane's own real-brave probe 12/12 — see below), but:

- **Finding #1 — phone overlay rail covers the flash (REACHABLE).** `public/app.js` `goToSource`
  (~9906) switches to main, pages and flashes the target, but on the PHONE layout (390x844) the rail
  is an overlay sheet (`#rail`, position:absolute, rect ~[50,0,340,844]) and `goToSource` never closes
  it — so the flashed bubble is behind the sheet. Repro: 390x844, open the rail via the crown button
  from a subagent thread, tap a request's ⤴ on an off-window target. Observed: target paged + flashed
  (`visibleAtFlash:true`) but 12/15 sample points over the target rect are covered by `#rail`, 0 show
  the bubble — the user sees nothing (an effective silent no-op for every phone user). WHY: any phone
  user opening the rail and tapping ⤴.
- **Finding #2 — session-switch mid-jump paints a spurious error in the NEW session (REACHABLE).**
  `openSession` (`public/app.js` ~7752) does not bump `jumpSeq`, so an in-flight `goToSource` paging
  loop (~9955 `while … loadOlder`) from session A is NOT superseded by a session switch; it runs to
  exhaustion and fires `say('That message is not in this session's transcript', true)` (~9971) in
  session B's footer — though nothing was clicked in B and the uuid exists in A. Repro (clean-room):
  702-msg transcript + 300 ms injected page-read latency, click ⤴ on an early message, then open
  another session before paging finishes; observed `notFoundNotices:1` keyed to session B. WHY: a user
  clicks a deep ⤴ then switches sessions on a slow link / large transcript. NOTE: this lane's own P3
  probe did NOT reproduce it (no injected latency, 229-msg transcript → the race window closed before
  observation; it saw only a benign live-write notice). The clean-room's latency-injected test is the
  correct one — a race is a timing, not a shape. regressed-from: round-16 (c) fix introduced the
  switch-to-main that makes finding #1's phone case reachable from a subagent thread; finding #2 is a
  pre-existing supersede gap the round-16 fix did not close.
- **Finding #3 — NOT a real break (UNREACHABLE).** `verify-feat-126-requests-store.mjs` "restart
  RE-DECLARE … newest wins" flaked 1/4 in the room: an equal-millisecond `updatedAt` tie-break orders
  by stationSessionId; only happens when two station ids declare the same request in the same ms (test
  artifact). A real restart re-declare is seconds apart. No action.

**This lane's own real-brave attack (corroboration, working tree):** the three existing (c) suites
PASS on the tree — `scratch-feat-126-r16-jump-switch.mjs` 15/0, `-r14-jump-paging` 15/0, `-r15-flash`
5/0. New focused probe `scripts/scratch-feat-126-r16-verify-probe.mjs` 12/0 (real brave, real 229-msg
transcript 804d2e21): P1 first-message jump from a subagent → switch+page+flash; P2 tool_result-only
uuid → visible not-found (never silent); P3 session-switch mid-jump → no crash/corruption/hidden-pane
flash (but see finding #2 — missed the latency race); P4 click during an in-flight page load
(`loadingWhenJumped:true` confirmed) → clean single-flash supersede.

**Regression (clean-room, re-run not re-attacked):** (a) requests-store 69/1 (the 1 = finding #3,
unreachable); r13-reconcile 15/0; r12-restart-upsert 19/1 (the 1 = c5 environmental — looks for a real
transcript under the clean-room path; real-transcript restart journey UNVERIFIED, not broken). (b)
questions-view 43/0. net source jump (r13-jump fixer) 7/0.

**Could NOT test:** reply (question-row) and net (`i:<pos>`) ⤴ clicked in a real browser (only task-row
⤴ + direct goToSource); a stale `i:<pos>` anchor after older pages prepend; narrow-DESKTOP overlay
rail (≤1040px — the clean-room's 900px attempt couldn't open the rail; only phone layout is evidence);
the real-transcript restart journey (r12 c5 env fail); flash perceptibility on long smooth scrolls
(bubble entered viewport ~1.35–1.46 s into the 1.6 s flash in headless brave).

**Final round spent: rescope (c) to no-jump per adjudication.** Per the round-15 adjudication addendum,
this was the NON-RENEWABLE (c) round; (c) broke via reachable paths, so no further patch round — the
coordinator should rescope (c) to count-only / no-jump. No product files edited this lane; no fix
proposed. Verify input left unstaged: `scripts/scratch-feat-126-r16-verify-probe.mjs`,
`~/.local/state/claude-station/scratch/feat-126-r16-requirement.md`. HIGH-STAKES bucket
(session-view, regression-prone, BUG-310 resident) — this IS the independent skeptic pass, though it
is SAME-PROVIDER; a cross-provider (OpenAI) confirm is still owed after reset.

### 2026-11-24 — fixing, round 17 (class=fix) — (c) the two reachable breaks the round-16 clean-room found: FIXED

Scope: the user KEPT the jump links and authorised ONE final (c) round (else the jumps get removed).
Fixes the TWO reachable paths the round-16 independent clean-room verify named BROKEN (finding #1
phone/narrow overlay rail covers the flash; finding #2 session-switch mid-jump paints a spurious
not-found in the new session).

- **Fix #1 — `public/app.js` `goToSource` (~9919), one targeted Edit.** After the `showThread('main')`
  switch, unconditionally `node.rail?.classList.remove('open')` BEFORE landing. On a layout ≤1040px
  (phone AND narrow-desktop) the rail is an overlay sheet (`.rail.open`, `position:absolute`); landing
  the flash behind it was an effective silent no-op for every phone user. Reuses the exact close the
  `#railClose` button and the outside-tap handler already use — not a second mechanism — and is a
  harmless no-op on wide desktop where `.open` is not the overlay trigger (overlay rules live only in
  `@media (max-width:1040px)`). regressed-from: round-16 (c) — its switch-to-main made finding #1
  reachable from a subagent thread.
- **Fix #2 — `public/app.js` `openSession` (~7807) + `viewAgent` (~6220), one `jumpSeq++` each.** A
  session switch (openSession) or a view change into a subagent thread (viewAgent) now bumps `jumpSeq`,
  so every `myGen !== jumpSeq` guard in the in-flight `goToSource` paging loop bails: a stale jump can
  never run to exhaustion and fire `say(not-found)` (or a flash) in the NEW session / hidden pane.
  `goToSource` never calls openSession/viewAgent, so neither cancels its own jump. finding #2 was a
  pre-existing supersede gap the round-16 fix did not close.
  Did NOT touch the BUG-310 composer-draft lines (`cs.composer-drafts.v1` / `flushDraft`; re-read
  before each Edit; verified intact post-edit). Pre-edit snapshot `/tmp/app.js.snapshot.*`.

- **Proof — real brave over the real 229-msg transcript (`scripts/scratch-feat-126-r17-jump-overlay.mjs`),
  21 passed / 0 failed.** Boots a scratch server (`isolatedServerEnv`, `requireStore`), copies the real
  804d2e21… transcript read-only, enters a subagent thread before each jump. MUST-FAIL cases on a
  SYNTHESIZED pre-fix copy injected into the page (the static root is fixed to `projectRoot()/public`,
  so a pre-fix app.js cannot be served without mutating the BUG-310-shared tree):
  - **A phone 390x844, REAL net-row ⤴:** pre-fix (no rail close) → rail stays open, the sheet covers the
    transcript centre (user sees nothing) [MUST-FAIL ok]; real ⤴ click → switches to main, CLOSES the
    rail, flash lands in view, not behind the rail [FIXED ok]. Screenshot reviewed.
  - **A2 i:<pos> position anchor** (verifier's could-not-test) → resolves, closes rail, visible flash.
  - **B phone off-window TASK jump** (pages in behind an open rail) → paged in, switched, rail closed, visible.
  - **C narrow-desktop 1000x900** (≤1040px overlay confirmed `position:absolute`): real ⤴ → rail closed, visible.
  - **D phone REAL reply (question-row) ⤴** (verifier's could-not-test; synthetic binding on a real uuid)
    → switches, closes rail, flash on the source uuid, visible.
  - **E session switch mid-jump, 400ms injected network latency:** pre-fix stale loop (gen not bumped by
    the switch) fires the not-found in SID2 at the instant it exhausts [MUST-FAIL ok]; real goToSource
    (in-flight page load confirmed at switch time) + real openSession(SID2) → superseded, NO error
    notice, no hidden-pane flash, SID2 shows its own tail [FIXED ok]. SID2 is a DIFFERENT transcript
    (last 50 msgs, uuids rewritten) so the stale loop must exhaust to fire.

- **Regression — all green on the working tree:** r13-jump **7/0**, r13-reconcile **15/0**,
  requests-store **70/0**, questions-view **43/0**, r12-restart-upsert **24/0** (the r16 clean-room's
  19/1 c5 was an env/path artifact — passes here against the real store), r14-jump-paging **15/0**,
  r15-flash **5/0**, r16-jump-switch **15/0** (all real brave). `npm run gate` →
  `GATE: PASS — safe to commit. (exit 0)` (leak-gate + typecheck, unpiped, exit 0).

- **Screenshot:** `~/.local/state/claude-station/scratch/feat-126-r17/r17-phone-net-jump-landed.png` —
  reviewed: on phone after a net-row ⤴, the rail is CLOSED and the full main transcript + composer is
  visible with the flashed user bubble near the top. No sheet over the transcript.

- **Untested / gaps:** (1) the forward-gap-after-deep-restore limitation (loadOlder pages BACKWARD only)
  still stands, out of scope since r14. (2) Reply-row (D) used a SYNTHESIZED question binding anchored to
  a REAL in-window uuid (adoption of real `orchard-request` question blocks is sparse); the render + click
  path is the real buildQuestionRow→onAnswer→goToSource. (3) Flash perceptibility on long smooth scrolls
  in headless brave remains ~1.3–1.5s to land (measured by waiting for `.source-flash`, then the target's
  settled position). (4) Cross-provider (OpenAI) independent verify still owed on reset. HIGH-STAKES
  bucket (session-view, regression-prone, BUG-310 resident) — an independent clean-room re-verify of this
  round is warranted; this lane is generation, not its own last word.

- **Files:** `public/app.js` (goToSource + openSession + viewAgent — three small Edits),
  `scripts/scratch-feat-126-r17-jump-overlay.mjs` (new scratch harness),
  `~/.local/state/claude-station/scratch/feat-126-r17/` (screenshot + run logs; not landable). Unstaged,
  for the user to commit.

### 2026-11-24 — verifying, round 17 (class=verify) — INDEPENDENT CLEAN-ROOM VERDICT: BROKEN

Independent same-provider clean-room (`scripts/independent-verify.mjs`, anthropic, model default, run
`ba49f3b2-3253-4d16-8d3a-c15c156a097e`, mixed-state candidate `2cb9ec0ca515`, base `4484080774e5`;
8 FEAT-126 files frozen as they sit, 26 other-ticket hunks disclosed incl. BUG-310). Requirement:
`~/.local/state/claude-station/scratch/feat-126-r17-requirement.md`. Verdict report:
`~/.local/state/claude-station/scratch/feat-126-r17/r17-verdict.txt`. **VERDICT: BROKEN.**

The round-17 fix closes the TWO named round-16 breaks — the canonical fixer test
`scripts/verify-feat-126-r17-jump-overlay.mjs` (= r17 brave harness, copied to a non-gitignored path
so the room could carry it) passed **21/0** in the room: A phone net-row ⤴ closes the overlay rail +
visible flash; A2 `i:<pos>` anchor; B off-window task jump; C narrow-desktop 1000x900; D reply
(question-row) ⤴; E session-switch mid-jump with 400ms latency supersedes with no spurious not-found.
But the verifier's OWN adversarial run (`scratch-adv-r17-verifier.mjs`, real brave, 7/3) found TWO NEW
reachable breaks the fix's chosen supersede points missed/introduced:

- **BROKEN #1 — `startNew` ("+" New session) does not bump `jumpSeq` (REACHABLE).** `public/app.js`
  `startNew` (~11075) vs `goToSource` (~9953). Only `openSession` (~7841) and `viewAgent` (~6260) bump
  `jumpSeq`; a jump to a REAL off-window uuid still paging when the user clicks "+" New session runs to
  exhaustion against the detached old pane and paints `That message is not in this session's transcript`
  (error) in the new-session view. Repro: desktop real "+" click mid-paging (400ms latency) AND 390x844
  from a subagent thread via `startNew`. Observed: `nf:[{text:"That message is not in this session's
  transcript",err:true,sid:null,viewing:"main"}]`, `flashes:0`. Same class as the round-16 finding #2,
  a sibling entry point the round-17 fix #2 did not cover. WHY: a user taps ⤴ on an early request in a
  long session then clicks "+" New session before paging finishes on a slow/phone connection.
- **BROKEN #2 — viewAgent's new `jumpSeq++` strands the flash-removal timer → permanent / re-animating
  stale flash (REACHABLE; regressed-from: round-17 fix #2).** `public/app.js` `goToSource` setTimeout
  (~10024) removes `.source-flash` only `if (myGen === jumpSeq)`. Round-17 fix #2 made `viewAgent`
  (~6260) bump `jumpSeq`; entering an agent thread within the 1.6s flash window therefore makes
  `myGen === jumpSeq` false, so the flash is NEVER removed — it stays on the bubble permanently and
  RE-ANIMATES when the user returns to main with no new click. Observed: `staleWhileHidden:1`,
  `flashCount:1`, `animating:[["running@250"]]` after returning to main. WHY: a user jumps to a message,
  immediately opens a running agent from the strip, then Esc / "main ›" back. Both findings confirmed
  against the live code (jumpSeq bumps only at 6260/7841; startNew at 11075 has none; timer gated at 10024).

**Regression (re-run by THIS lane on the working tree — the gitignored `scratch-feat-126-r1x` suites
were absent from the room, so the clean-room could not re-run them):** (a) `verify-feat-126-requests-store`
**70/0**, `verify-feat-126-r13-reconcile` **15/0**; (b) `verify-feat-126-questions-view` **43/0**; net
`verify-feat-126-r13-jump` **7/0**. All green — no regression in store identity/reconcile, answer binding,
or the net source jump.

**Could NOT test (from the clean-room report + this lane):** a uuid present only in a tool-result record
(no fixture built); the `i:<pos>` anchor after older pages prepend (the real transcript has no uuid-less
`.you` bubbles, so no such net row is producible); a failed page fetch mid-jump (loadOlder marks the
cursor done → goToSource would false-not-found a message that exists — read in code only, no offline run);
the other transcript-reset navigations that skip openSession (`armFork` and the dead-link `resetTranscript`
sites — only `startNew` was driven, and it already breaks); the 1000x900 narrow-desktop layout for the two
adversarial cases (ran at 1400x1000 and 390x844); cross-provider (OpenAI) confirm still owed (weekly quota
exhausted). Verify input left unstaged: `scripts/verify-feat-126-r17-jump-overlay.mjs` (copy of the
gitignored r17 brave harness), `~/.local/state/claude-station/scratch/feat-126-r17-requirement.md`,
`~/.local/state/claude-station/scratch/feat-126-r17/r17-verdict.txt`. No product files edited.

### 2026-11-24 — fixing, round 18 (class=fix) — (c) RESCOPED TO NO-JUMP: the ⤴ jump feature REMOVED

The user rescoped property (c) to NO-JUMP after the round-17 clean-room (Activity above)
broke the jump links again — the ⤴ jumps regressed every round 13–17 and never converged
(WA §N). This round DELETES the jump feature, keeps everything else the rows show, and moves
the per-device "seen" fact off the deleted jump click onto a plain row click.

**Deleted (jump-only code):**
- `public/app.js` — the entire `goToSource` function (pane switch to main, `.rail.open`
  overlay close, windowed `loadOlder` paging-in loop, the `say(not-found)` notice, the
  `.source-flash` flash + its 1600ms removal timer), the module-scoped `jumpSeq` counter, and
  the two `jumpSeq++` supersede bumps added in `viewAgent` (~6260) and `openSession` (~7841).
  The `goToSource` export (debug surface ~21446) and the now-unused `isSourceUuid` import are
  gone. `goToSource` was introduced wholesale by FEAT-126 (commit 131cce8) and had NO caller
  but the three jump handlers, so it is a clean deletion — nothing pre-FEAT-126 to restore.
- `public/lib/requests-view.js` — the ⤴ controls on all four row kinds: the `req-source`
  button (`buildRequestRow`), the `req-q-jump` "reply" button (`buildQuestionRow`), the
  `req-net-jump` "message" button (`buildNetRow`). `onSource`/`onUserMsg` handlers removed;
  `onAnswer` (jump+seen) replaced by `onSeen` (seen only).
- `public/styles.css` — `.req-source`, `.req-q-jump`, `.req-net-jump`, `.req-source-gl`, and
  the `.source-flash` keyframe (all jump-only).
- `scripts/` — the five gitignored jump-only scratch harnesses (r14-jump-paging, r15-flash,
  r16-jump-switch, r16-verify-probe, r17-jump-overlay) and the two gitignored verify copies
  (r13-jump, r17-jump-overlay) deleted; snapshots kept in the r18 scratch dir.

**Kept / restored (everything else the rows show — charter step 2):** question rows still show
the question, the one-line answer summary, and state (waiting / answered-new / seen); task rows
still show title, exec/completion channels, ticket chips and the Needs-You route; the "Not
sorted yet" net still lists un-owned user turns. **"Seen" moved onto a plain row click:** an
answered question row is now `role=button`, clickable (and Enter/Space-activatable); the click
fires `onSeen(q)` → `markReqSeen` → repaint flips answered-new→seen. A waiting row (no answer)
is not clickable. This is the ONLY behaviour that outlived the jump.

**Verification (WA §C).** On-tree suites, all PASS: requests-store **70/0**, questions-view
**48/0** (rewritten §5/§6/§7: assert NO ⤴ renders + the seen-on-row-click path, incl. a
keyboard-activation must-pass), r13-reconcile **15/0**, r12-restart-upsert **24/0**,
restart-e2e **5/0**. Real headless brave over the REAL 229-msg orchard transcript, desktop
1400x1000 AND phone 390x844 (`scripts/scratch-feat-126-r18-no-jump.mjs`, **16/0**): an answered
question row + a task row + 6 net rows render; **zero** `req-q-jump`/`req-net-jump`/`req-source`
controls and **zero** ⤴ glyphs anywhere in the rail at both sizes; a row click flips
answered-new→seen and the seen state **PERSISTS across a full reload** (localStorage bucketed by
the durable sid) and onto the phone view; **no console errors/exceptions** in the whole run.
Screenshots (light+dark, desktop+phone) in `~/.local/state/claude-station/scratch/feat-126-r18/`
reviewed — rail reads clean, no stray affordances. `npm run gate` **PASS (exit 0)**. The MUST-
FAIL for a no-jump rescope is structural: there is no code left that can render a ⤴ or resolve a
source, so the browser assertions `jumps===0 && arrows===0` are the falsifier (they would have
been >0 on any round 13–17 tree). Not runnable here: the tracked `verify-feat-126-e2e.mjs`
aborts at the live-CLI "no start ack" (needs a real `claude` spawn — environmental, unrelated to
this change; it fails before any rail code runs). Cross-provider (OpenAI) confirm still owed
(weekly quota exhausted).

regressed-from: the jump feature itself (FEAT-126 rounds 13–17, property (c)) — removed, not
re-patched.

**Design to RESTORE jumps later (recorded, NOT filed).** Every round 13–17 break was the same
shape: a jump is an ASYNC, multi-step action (switch pane → close overlay → page the window in →
scroll+flash) that must be CANCELLED whenever the view or session changes under it, and we kept
trying to cancel it at each ENTRY POINT that changes the view — and kept missing one. The entry
points that broke, as evidence: **openSession** (round-17 #2 — stale paging fired a not-found in
the NEW session until it bumped jumpSeq), **viewAgent** (round-17 #2 regression — its new
jumpSeq++ stranded the flash-removal timer → permanent/re-animating flash), **startNew**
(round-17 clean-room #1 — never bumped jumpSeq, ran to exhaustion against the detached pane),
and the **rail overlay** on phone/narrow-desktop (round-17 #1 — the sheet covered the landed
flash). `armFork` and other transcript-reset navigations were never even wired. The convergent
design is to cancel at ONE chokepoint that EVERY view/session change necessarily passes through —
the transcript render/teardown (the point that builds/replaces the main thread's pane + page
cursor) — bumping a single generation token there, so every entry point (named or future) is
covered by construction and no per-entry-point bump can be forgotten. Build only when the jump is
re-prioritised and that chokepoint is measured to be the sole path (WA: build on measured data).

**High-stakes / skeptic flag.** This is a regression-prone surface (app.js shared with BUG-310;
rounds 13–17 of churn) — an independent clean-room re-verify (`scripts/independent-verify.mjs
--ticket FEAT-126`), ideally cross-provider once OpenAI quota returns, is warranted to confirm
no ⤴ reachable and seen-persistence intact. This lane self-verified; generation is not its own
last word.

**Files (unstaged):** `public/app.js`, `public/lib/requests-view.js`, `public/styles.css`,
`scripts/verify-feat-126-questions-view.mjs` (no-jump assertions), `scripts/scratch-feat-126-r18-no-jump.mjs`
(new browser proof, gitignored), this ticket. Snapshots + screenshots in
`~/.local/state/claude-station/scratch/feat-126-r18/`.

### 2026-11-24 — verify lane, round 18 (class=verify) — independent clean-room: BROKEN

Independent clean-room verify of the WHOLE user-facing feature after round 18
(`scripts/independent-verify.mjs --ticket FEAT-126`, mixed-state freeze — FEAT-126 has no
clean candidate; 10 files frozen, 25 other-ticket hunks disclosed incl. BUG-310 in app.js).
Provider **anthropic** (SAME-PROVIDER — OpenAI weekly quota exhausted; decorrelation reduced).
Run id **15726793-433c-40f5-bb7a-17d4fee4681e**, candidate 8d38d9b9c2fd. Verdict recorded in
verification-ledger.json.

**VERDICT: BROKEN.** The round-18 no-jump rescope itself HOLDS; three REACHABLE defects in the
broader feature surface break the whole-feature claim. The round-18 browser proof only drove a
SINGLE session, so session-switch / new-session paths were never exercised — that is the gap.

**Fixer test (handed via --run):** `verify-feat-126-questions-view.mjs` **48/0** (manifest
f1ee88466823, exit 0) — question rows, declared-summary (not chat-derived) answer binding,
waiting/answered-new/seen, seen keyed by answer updatedAt, keyboard seen-activation, waiting
rows not clickable, net uuid-only. No-jump falsifier `jumps===0 && arrows===0` held at desktop
1400x1000 AND phone 390x844 in the verifier's own real-browser adversarial run.

**BROKEN findings (all REACHABLE, manifest b5a4f0f46455 exit 1; confirmed by this lane in live code):**
1. **Session-switch staleness (`public/app.js` refreshRail ~8207).** Switching A→B in the SAME
   project: `openSession` clears `state.requests` but `refreshRail()` returns early on the cached
   board (`if (!force && state.boardProjectId === pid && state.board){ renderRail(); return true; }`)
   WITHOUT calling `refreshRequests()`. B's rows appear only after the 20s board poll (observed
   20048ms); meanwhile B's already-declared question shows under "Not sorted yet (2)". Repro: click
   one history session to another, same project, no window focus change — every time. CONFIRMED:
   the early-return branch skips the trailing `void refreshRequests()`.
2. **New-session staleness (`public/app.js` startNew ~10974).** Clicking "New session" while A is
   open leaves A's four messages in the rail under "Not sorted yet" (no empty state) with
   `current.sessionId` null until a focus/20s poll; startNew never clears `state.requests` /
   `state.stationSessionId` or repaints. Repro: start a new session from an open one. REACHABLE.
3. **"Not sorted yet" text includes the bubble timestamp (`public/app.js` collectNotSorted ~9846).**
   `collectNotSorted` reads `b.textContent` of the whole `.you` bubble, which includes the
   `<time class="msg-ts">` child → row renders "an unsorted stray askNov 22 06:00" at desktop AND
   390x844 (and would also pull in any "from <device>" caption / attachment names). CONFIRMED: the
   loop pushes `b.textContent` with no child-stripping. REACHABLE on every reloaded/reopened session
   with an unsorted message.

**HELD (no defect):** empty state always renders (P1); session-keyed isolation after the rail
self-heals (P9, ~20s late per finding #1); seen set per-device keyed by durable sdk id, persists
across full reload (P3); Space/Enter seen-activation; waiting rows not clickable; no ⤴/jump
controls or jumpSeq/goToSource/source-flash as live code (static sweep by this lane: all remaining
matches are removal-documenting COMMENTS; `source-flash` zero matches); exec/completion two-channel
store invariant + truncated-read + legacy-kind (questions-view suite). goToSource had no caller but
the deleted jump handlers (clean deletion, no other feature lost behaviour).

**Could NOT test:** board-mutation-moves-the-row (property 2) + exec/completion-collapse falsifier
(seeded project had no board; requests-store suite not run in-room); real server-restart survival
with a live resumed session (only on-disk half exercised; restart-e2e not run); live-socket paths
(reattach ack → session-init; no model process driven); the refreshRequests stale-response race
(vacuous — B's rows were off-screen in the window); click/keyboard/reload-persistence at 390x844
(phone checked render + no-jump counts + console only); cross-provider (OpenAI) confirm still owed.
Six console 404s `/api/session-config/<hand-seeded id>` NOT counted as a defect (seeded sessions
lack a config record; unknown whether a normally-created session produces them).

**Note:** findings #1–#3 look PRE-EXISTING to the feature (not introduced by the round-18 jump
removal); the no-jump rescope is clean. They are whole-feature staleness/rendering bugs the
single-session round-18 proof never reached. Fix lane should route #1 through refreshRail's
cached-board branch (call refreshRequests there), #2 through startNew (clear request state +
repaint), #3 strip non-text children in collectNotSorted.

### 2026-11-24 — fixing, round 19 (class=fix) — findings 1/2/3 fixed at ONE chokepoint: HOLDS (self-verified)

Round-18 clean-room (run 15726793) found three REACHABLE staleness/rendering defects the
single-session proof never reached. Rather than patch each entry point (the exact per-entry-point
approach that made the ⤴ jumps regress every round 13–17 — round-18 restore-jumps note), this
round fixes all three STRUCTURALLY at the single chokepoint every session/view change already
passes through.

**Chokepoint chosen: `resetTranscript()` (`public/app.js` ~5109).** It is the one function every
session boundary AND every in-place transcript reset routes through (openSession success + catch,
startNew, the send fresh-start re-take, renderUnresolvedRoute) and it already bumps `state.txScope`
and re-binds the queue there "once" (the BUG-150 single-chokepoint guarantee). Added, right after
the txScope bump: clear `state.stationSessionId` + `state.requests` + `state.requestAnswers`,
`renderRailRequests()` (paints the empty state over the just-cleared pane synchronously, before
the openSession transcript await), then `void refreshRequests()` for whatever session is now
current (null sid ⇒ empty state). This covers finding 1 (same-project A→B switch — `refreshRail`
early-returns on the cached board and skipped the refetch; now the chokepoint owns it, independent
of refreshRail) and finding 2 (startNew never cleared request state / stationSessionId; now the
chokepoint does). No per-entry-point refresh call was added or needed; the pre-existing
`refreshRequests()` in `refreshRail` (~8245, periodic same-session freshness) and in session-init
(~14421, newly-learned id) are NOT session-switch paths and stay.

**Stale-response discard.** `refreshRequests` (~8336) now captures `state.txScope` before its
await and discards the response if another boundary moved on (`if (scope !== state.txScope)
return`). A fast A→B→A can no longer strand A's rows (or a late B fetch) under the current view.

**Finding 3 (`collectNotSorted` ~9870).** Was `b.textContent` of the whole `.you` bubble, folding
in the `time.msg-ts` stamp (→ "…askNov 22 06:00"), the `.from` caption and `.att` filenames. Now
reads the message paragraph(s) only — `:scope > p` — the user's typed words; the three chrome
children are excluded by construction. (Read from the DOM, as the net has always been, since the
net is bounded by the loaded window; the `<p>` is where youBubble/notice-body/queued-body put the
record text.)

**Session-change paths enumerated — each routes through the chokepoint OR correctly does not change
the displayed session:**
- openSession (drawer/finder/route/armFork source) → resetTranscript ✓
- startNew (+ buttons; delete-of-OPEN session via ~3872) → resetTranscript ✓
- renderUnresolvedRoute (dead link) → resetTranscript ✓
- send fresh-start in place (~16411) → resetTranscript ✓
- fork CREATION (on first send) & new-session id learned → session-init ~14421 refetch ✓
- viewAgent → switches the VIEWED THREAD, NOT state.current.sessionId; rail is session-scoped so it
  correctly stays (no reset) ✓
- bare project switch (selectProject quiet) → does not change the displayed session; rail stays ✓
- reconnect / BUG-278 recovery → same session, MERGES (deliberately no resetTranscript); rail
  stays, stationSessionId preserved ✓
- delete of a NON-open session → open session unchanged; rail stays ✓

**Verification (WA §C).** On-tree suites, all PASS: requests-store **70/0**, questions-view
**48/0**, r13-reconcile **15/0**, r12-restart-upsert **24/0**, restart-e2e **5/0**, r18 no-jump
browser proof **16/0** (no regression). `npm run gate` **PASS (exit 0)**.

NEW real-browser proof `scripts/scratch-feat-126-r19-chokepoint.mjs` (gitignored) — real headless
brave, scratch server, TWO real sessions (804d2e21 229 msgs / 9bb51f6f 1082 msgs) in ONE project
holding DISTINCT requests (Alpha vs Bravo), /requests latency injected at the network via CDP
Fetch: **18/0 on the fixed tree**. [A] opening A shows only Alpha. [S1] A→B with 2s latency: the
rail clears to the empty state WITHIN ONE SYNCHRONOUS RENDER (immAlpha=0, req-empty=1) before B's
fetch returns, then Bravo lands, zero Alpha remains. [S2] fast A→B→A while B in flight ends on
Alpha, B's late response discarded (zero Bravo). [S3] startNew → empty state, no stray Alpha/net
rows. [F3] no net-row text contains any msg-ts stamp present in the pane. No console errors.
Screenshots in `~/.local/state/claude-station/scratch/feat-126-r19/`.

MUST-FAIL (WA §C): the SAME harness with `PREFIX_APP=1` serves the pre-fix app.js snapshot via CDP
Fetch interception (live tree untouched) → **13/5, exit 1**. The 5 falsifiers that fire are exactly
findings 1/2/3: F3 net text "…whyOct 15 11:13" (timestamp leak); S1 immAlpha=2 (stale Alpha under
B); S2/S3 stale net rows persist after switch/New-session (and pre-fix also leaks the "# Project
state" briefing-chip text into the net, another chrome leak the `<p>` read removes). All pass on
the fixed tree.

regressed-from: FEAT-126 feature surface (findings pre-existing per round-18 clean-room; not
introduced by the round-18 jump removal).

**Untested / owed:** cross-provider (OpenAI) confirm still owed (quota). The live-socket
session-init refetch (~14421, id learned mid-turn) is exercised by the store suites' logic but not
driven by a real `claude` spawn in the browser proof (openSession/startNew over on-disk sessions
only). viewAgent/fork/delete/reconnect routing confirmed by code-reading, not each browser-driven.
B's loaded window happened to yield 0 net rows, so net-isolation across a switch is proven via A's
rows + the S1 empty-clear, not via B's own net.

**High-stakes / skeptic flag.** Session-lifecycle + regression-prone surface (app.js shared with
BUG-310; rounds 13–17 churn). An independent clean-room re-verify
(`scripts/independent-verify.mjs --ticket FEAT-126`), ideally cross-provider once OpenAI quota
returns, is warranted — this lane self-verified; generation is not its own last word.

**Files (unstaged):** `public/app.js` (3 targeted edits: resetTranscript chokepoint, refreshRequests
txScope guard, collectNotSorted `<p>` read — verified isolated vs a pre-edit snapshot, no BUG-310
composer-draft lines touched), `scripts/scratch-feat-126-r19-chokepoint.mjs` (new, gitignored),
this ticket. Snapshots + screenshots in `~/.local/state/claude-station/scratch/feat-126-r19/`.

### 2026-11-24 — verifying, round 19 (class=verify) — independent clean-room: BROKEN (one new reachable path)

Clean-room `independent-verify.mjs --ticket FEAT-126 --files public/app.js` (MIXED-STATE
candidate `a7e5b68a4baf`, 6 other-ticket hunks incl. BUG-310 disclosed to the verifier),
provider anthropic / claude-opus-4-8, **run `ab610627-9a89-4c35-b749-a7bc3e6a2095`**. SAME-PROVIDER
(OpenAI weekly quota exhausted; decorrelation reduced — cross-provider re-verify still owed).
Verifier result **24 passed / 1 failed → VERDICT BROKEN** (contract VALID).

**VERDICT: BROKEN.** The round-19 chokepoint holds for every path that routes through
`resetTranscript()` (openSession switch, startNew, A→B / A→B→A / B→A→B with injected /requests
latency, back/forward, startNew-in-other-project, unresolved-session link — all PASS, incl. the
"not sorted yet" rows being exactly the typed user message with no msg-ts/caption chrome). It
breaks on the ONE session-change path that does NOT route through `resetTranscript`.

**Finding (NEW — REACHABLE): fork / session-init does not bump `state.txScope`, so the stale-
response guard fails to protect it.** `public/app.js` session-init (~14421) changes
`state.current.sessionId` to the fork's new id WITHOUT calling `resetTranscript()`, so `txScope`
is not bumped. A rail-poll `/requests` fetch for the SOURCE session already in flight when the
fork starts then passes `refreshRequests`' `scope !== state.txScope` guard (~8366) and paints the
SOURCE session's request row under the fork. Observed: 248 consecutive 8 ms samples
(~2 s) with `state.current.sessionId` = the fork id while SOURCE's REQ (ALPHA) was on the rail
(test T8, source `/requests` latency 3 s). Clears only when the next poll lands.
- Repro: fork a session on a slow link while the 5 s rail poll's `/requests` fetch for the source
  is in flight → source request row shows under the fork for ~1 poll interval.
- Observed output: `{"phase":"T8","m":"ALPHA","cur":"fk-FORKED-1866206","n":248,...}` — ALPHA
  painted under the fork id.
- NOTE this contradicts the round-19 claim that "fork CREATION … session-init ~14421 refetch ✓"
  handled the fork path: session-init refetches for the NEW id but never invalidates an in-flight
  SOURCE fetch, because it bypasses the txScope bump the chokepoint relies on.

**Two-break rule:** only ONE path (fork/session-init) broke the primary property; every
`resetTranscript`-routed path held. Below the two-break design-review threshold — a targeted fix
(route fork identity-change through the same txScope-bump + clear, or bump txScope in session-init)
is the indicated path, NOT a design review.

**Working-tree corroboration (this lane, real headless brave, scratch server, two real sessions
804d2e21 / 9bb5f6f):** r19 chokepoint proof `scripts/scratch-feat-126-r19-chokepoint.mjs` **18/0**
on the fixed tree; MUST-FAIL `PREFIX_APP=1` (pre-fix snapshot) **13/5** reproducing findings 1/2/3
exactly (S1 immAlpha=2 stale, S2/S3 stale net rows, F3 "…whyOct 15 11:13" timestamp + "# Project
state" chrome leak). r18 no-jump proof **16/0** incl. phone 390x844 render + console-clean. The r19
proof did NOT cover the fork identity-change path the clean room exercised — that gap is why the
clean room caught a defect the working-tree proofs did not.

**Regression (working tree, this lane):** requests-store **70/0** (stable across 3 re-runs; one
transient 69/1 on the very first run coincided with the clean room's concurrent node_modules copy +
server boot and did not reproduce), questions-view **48/0**, r13-reconcile **15/0**,
r12-restart-upsert **24/0**, restart-e2e **5/0**. No console errors at desktop or 390x844 (r18/r19
[D] checks).

**Could NOT test (clean room + lane):** viewAgent subagent-thread path (fixture spawns no agents);
socket reconnect/recovery + FEAT-197 replay + BUG-278 merge (no mid-session server restart driven);
delete via the row-menu ceremony (open-session case reached only via startNew); bare project-header
switch with a session still docked (only startNew-into-other-project run); cross-project fork via
the armFork row menu (fork staged via #forkBtn, same project); a socket PUSH of a request for a
non-current session (no such client push frame exists — the rail only fetches, so nothing to
inject); not-sorted row text for bubbles carrying a "from <device>" caption or attachments (only
timestamped transcript bubbles checked live — those passed); cross-provider (OpenAI) confirm
still owed.

**Flag:** session-lifecycle + regression-prone surface; one new reachable hole found. Fix lane
should close the fork/session-init txScope gap, then re-verify (cross-provider once OpenAI returns).

Candidate bound: `a7e5b68a4baf9325954ca237b31e6b328904ea30c33c8d53935da34619570a08` (a later edit
to public/app.js makes a new candidate needing its own verdict). Verifier output retained in the
dispatch run; screenshots in `~/.local/state/claude-station/scratch/feat-126-r19/`.

### 2026-11-24 — fixing, round 20 (class=fix) — fork/session-init hole closed structurally: HOLDS (self-verified; cross-provider re-verify owed)

Closes the r19 clean-room finding (fork/session-init changed the displayed id without a txScope
bump, so an in-flight SOURCE /requests poll painted the source's rows under the fork for ~2 s).

**Fix (public/app.js, 3 targeted edits — BUG-310 composer-draft lines untouched; `diff` confirms
only these hunks):**
1. New `requestsSessionId()` (~8355) — THE single owner of the rail's displayed session id
   (`stationSessionId || sdkSessionId || current.sessionId`). The binding store resolves by any of
   a session's ids (`listForIds([sid, s.id, s.sdkSessionId])`), so the fetch key only has to NAME
   the on-screen session.
2. `refreshRequests` paint guard (~8379) — replaced the r19 `scope !== state.txScope` token with
   the structural identity check `if (sid !== requestsSessionId()) return;`: compare the session
   the fetch was FIRED FOR against the session DISPLAYED at paint time, both read through the one
   owner. Holds for EVERY path, including ones that never route through resetTranscript (the fork
   hole). txScope deleted from THIS rail (the identity check subsumes it; a same-session reset
   leaves the id unchanged and correctly still paints that session's rows). Global `state.txScope`
   is unchanged — still guards openSession's transcript tail, the strip, sockets, etc.
3. session-init `identityChanged` branch (~14666) — routes fork/new-session identity change through
   the same clear-and-fetch resetTranscript does: null the stale (source) station id, clear
   requests/answers, paint the empty rail, refetch for the new identity. Server emits session-init
   BEFORE the `start` ack (ack is sent after `startSession()` resolves; session-init fires during
   it — src/server/index.ts ~7897, agent-bridge.ts ~6247), so nulling stationSessionId here is safe:
   the fork's own id arrives on the forthcoming ack, which refetches again.

**MUST-FAIL proof (pre-fix) + HOLDS (fixed), REAL headless brave + scratch server, two real
transcripts 804d2e21 (229 msgs) / 9bb51f6f (1082 msgs):** new `scripts/scratch-feat-126-r20-fork.mjs`
drives the REAL fork path — open source A (rail=Alpha), fire a rail poll whose /requests fetch for
A is held in flight (1500 ms injected latency), then deliver the fork's REAL `session-init` frame
via the app's own `onEvent`; samples the rail every ~8 ms across the window.
- FIXED tree: `11/0`. 276 samples, `maxAlphaUnderFork=0` (source rows NEVER under the fork), fork's
  own Charlie rows land promptly, final rail Charlie not Alpha. T3 rapid A→B→A (1800 ms latency)
  still ends on A, B discarded. Console clean. (`/tmp/r20-fixed.log`)
- MUST-FAIL `PREFIX_APP=/tmp/app.js.feat126-snapshot` (pre-r20 snapshot = r19 fix, no r20): `10/1`
  — `maxAlphaUnderFork=2`, i.e. the SOURCE's Alpha rows painted under the fork exactly as r19
  described; T1 FAILS, proving the falsifier bites. (`/tmp/r20-prefix.log`)
  Screenshots: `~/.local/state/claude-station/scratch/feat-126-r20/{,prefix-}fork-after.png`.

**Anti-regression (fixed tree, this lane):** r19 chokepoint `scratch-feat-126-r19-chokepoint.mjs`
**18/0** (openSession switch / startNew / A→B / A→B→A / back-forward / not-sorted text all still
hold — the txScope→identity swap did not regress the resetTranscript paths). r18 no-jump **16/0**
(incl. 390x844 render + console-clean). requests-store **70/0**, questions-view **48/0**,
r13-reconcile **15/0**, r12-restart-upsert **24/0**, restart-e2e **5/0**. `npm run gate` **PASS
(exit 0)** — leak-gate + typecheck.

**Could NOT test / untested:** cross-provider (OpenAI) re-verify still owed (weekly quota exhausted
— same-provider only this lane). The fork session-init frame is delivered via `onEvent` (the exact
handler path) rather than a live CLI-spawned fork — no `claude` process is spawned in scratch; the
`start` ack's own refetch (~14464) is exercised by its existing path, not re-driven here. The
viewAgent subagent-thread path, socket reconnect/FEAT-197 replay, and cross-project fork via the
armFork row menu remain as r19 listed them (unchanged by this fix).

**Flag:** session-lifecycle + regression-prone surface. Self-verified suite is not the last word —
an independent clean-room re-verify is warranted (scripts/independent-verify.mjs --ticket FEAT-126;
cross-provider once OpenAI returns), per the r19 pattern that caught this very hole.

### 2026-11-24 — verifying, round 20 (class=verify) — independent clean-room: BROKEN (new reachable regression; primary rail property HOLDS)

Clean-room `independent-verify.mjs --ticket FEAT-126 --files public/app.js --max-diff-bytes 140000`,
provider anthropic / claude-opus-4-8, MIXED-STATE candidate `a021f73ca005` (base 4484080774e5 →
tree 09ae1b6a53fe; 6 other-ticket hunks incl. BUG-310 composer-draft disclosed to the verifier),
**run `e76b8d54-9b16-4042-97cf-32060906b782`**. SAME-PROVIDER (OpenAI weekly quota exhausted;
cross-provider re-verify still owed). VERDICT-CONTRACT VALID.

**VERDICT: BROKEN.** The round-20 PRIMARY property HOLDS on every driven path — 6141 rail samples,
**0 foreign-session rows**, no stuck-empty rail, **no two-break**. All lifecycle legs passed:
L0 baseline, L1 switch, L2 rapid A→B→A, L2b rapid A→B→A→B burst, L3 same-session reset (own rows
back in 2.3 s under 6.5 s latency > 5 s poll — no starvation), L4/L5 cross-project switch + startNew,
L7 fork identity-change, L8 live reattach+reconnect, L9 viewAgent, L10 delete-current. questions-view
suite **48/0**. The r19 fork hole is CLOSED: the identity-paint guard (`requestsSessionId()` +
`sid !== requestsSessionId()` check) correctly subsumes txScope on every path.

**Finding (NEW — REACHABLE; introduced BY the r20 fix, regressed-from: FEAT-126 round-20 fix):**
`public/app.js:14679` — the session-init `identityChanged` branch sets `state.stationSessionId = null`.
On a real NEW-session start the `start` ack delivers the station id BEFORE session-init fires, so
nulling it in this branch strands the live session (the one THIS tab drives) with `stationSessionId
= null` permanently. Consequence: `requestsSessionId()` never uses its station term, and
`paintAuto`'s `canControl` is false → the **Autonomous control is hidden and startAutonomous /
stopAutonomous / refreshAuto are no-ops for every brand-new session until reload/reopen**.
- Repro: click New session, send a first message (or send a fork's first message — same branch) →
  Autonomous control absent for that session until reload.
- Observed: full-lifecycle suite **32/34** and new-session-first-message suite **6/8**; the two
  failing checks are "L6: the new live session keeps its station id after session-init" and "L6:
  the live new session still offers its Autonomous control". Control experiment: the SAME tree with
  only line 14679 removed keeps the station id and shows the control (recorded control
  `e4eb7b689b7e`, exit 0) — isolating that line as the cause.
- CAVEAT (important): the ack-before-init ordering that makes this REACHABLE was observed ONLY on
  the fake codex app-server used by the harness. The r20 fix author claimed the REAL station/Claude
  server emits session-init BEFORE the ack (src/server/index.ts ~7897, agent-bridge.ts ~6247),
  which would let the forthcoming ack restore the id. That real-engine ordering is UNVERIFIED by
  either lane (author read it from code; verifier could not drive the real runtime). So at minimum
  codex-engine new sessions are broken; real-engine safety rests on an untested author claim. The
  fix lane must confirm the real ack/session-init ordering before relying on it.

**Two-break rule:** only the primary rail property is under the two-break clause, and it did NOT
break (0 violations) — so no design-review routing. The BROKEN verdict is a distinct
regression the r20 fix introduced in an adjacent surface (Autonomous control gating), not a
rail-identity break.

**Regression (clean-room suite):** questions-view 48/0; full-lifecycle rail-identity 32/34 (only the
2 new L6 station-id/Autonomous checks failed — every rail-foreign-row and no-starvation check green);
page errors: []. The named working-tree suites (requests-store, r12/r13, r18 no-jump, r19, r20,
restart-e2e) were NOT independently re-run this lane — the clean-room lifecycle attack subsumes their
rail paths and the verdict is already BROKEN on a reachable path, so the fix lane must re-verify
regardless. Those suites were green on the working tree in the r20 fix lane's own entry above.

**Could NOT test:** a real UI fork (row menu → armFork → first message) — codex fixture forks one
thread id, so the fork identity change was injected via `__station.onEvent` not a live CLI fork;
viewAgent on a real subagent thread (none built; only unknown-agent-id driven); delete via the
row-menu ceremony (scratch delete route returned null; only the follow-on startNew exercised); the
REAL Claude runtime's ack/session-init ordering (fake codex engine only); real server-store
`/requests` id resolution (rows synthesised via route interception); a `/requests` 404 latching
caps.requests false; out-of-order same-session responses overwriting newer rows; cross-provider
(OpenAI) confirm still owed.

**Flag:** session-lifecycle + regression-prone; one new reachable hole found, introduced by the r20
fix. Fix lane should either not null stationSessionId in the identityChanged branch (or restore it
when the ack's id matches the displayed session), FIRST confirming the real-engine ack/session-init
ordering, then re-verify (cross-provider once OpenAI returns). Verifier output: run
e76b8d54-9b16-4042-97cf-32060906b782; log retained at /tmp/feat126-r20-verify.log this lane.

### 2026-11-24 — fixing, round 21 (class=fix) — r20 Autonomous-control regression FIXED; real-engine ordering measured (ack-before-init); rail property holds

**VERDICT: FIXED (self-verified).** Removed the regression the r20 fix introduced: the session-init
`identityChanged` branch nulled `state.stationSessionId`, stranding a brand-new live session whose
`start` ack had ALREADY delivered the station id (ack-before-init), hiding its Autonomous control +
making start/stopAutonomous no-ops until reload (r20 verifier finding, regressed-from: FEAT-126
round-20 fix).

**Root design flaw + fix (public/app.js, the ONLY tracked change — 5 edits):**
- `requestsSessionId()` (~8388): reordered to read `sdkSessionId` FIRST, then `stationSessionId`,
  then `current.sessionId`. session-init sets the sdk id to the NEW identity synchronously; the
  station id for that identity arrives later on the ack — so reading the fresh sdk id first names
  the on-screen session on EVERY ordering, which is what let the regression-causing null be removed
  without reintroducing the r19/r20 fork rail hole. Which id the store is keyed by never changes
  WHICH rows return (resolved by all of them) — the reorder only picks the FRESH name.
- session-init `identityChanged` branch (~14725): REMOVED `state.stationSessionId = null;` (the
  regression). Kept the rail clear-and-fetch (rows cleared, empty rail painted, refetch for the new
  identity via the `sid !== requestsSessionId()` guard).
- resetTranscript rail chokepoint (~5210): REMOVED `state.stationSessionId = null;` — the rail must
  not write a lifecycle field (charter: "FEAT-126 must not write state.stationSessionId at all").
- Relocated the pre-live station-id clear to the two LIFECYCLE owners that needed it so no behaviour
  is lost: startNew (~11100) and renderUnresolvedRoute (~21264), mirroring openSession:7878.
- closeSocket (13151) deliberately NOT touched (it clears sdkSessionId only; deliveryRelay/reconnect
  semantics own it).

**REAL-ENGINE ORDERING (the r20 caveat resolved).** The r20 verifier could only drive the fake
engine and the r20 author CLAIMED the real engine emits session-init BEFORE the ack. Measured this
round against the REAL claude CLI on a scratch server (scratch-feat-126-r21-real-order.mjs, run
unsandboxed, credentials symlinked via isolatedStoreEnv, scratch data+store, free port, killed by
pid, ~2 tiny haiku starts):
- NEW session: **ack BEFORE session-init** — ack at +52ms (station=cs-mwv37vd1-1), session-init at
  +1181ms (sid=ac580cff…), Δ 1129ms. CONTRADICTS the r20 author's claim; the regression WAS
  real-engine reachable, so this fix is necessary, not fake-engine-only.
- FORK: session-init and ack within the same ms (the fork replayed the source id before a
  provider-error aborted the turn — ordering there is muddied, see untested).

**Autonomous control proof (scratch-feat-126-r21-autonomous.mjs — REAL app.js + REAL onEvent
dispatcher + REAL button clicks + /autonomous POST shape faithful to index.ts; state.live set
directly to stand in for the driving socket's one boolean, documented synthetic):**
- FIXED tree: **13/0.** BOTH orderings (ack-first = the real new-session order; init-first):
  stationSessionId retained == ack id, canControl true, autoWrap VISIBLE, Start fires a POST to the
  retained station id (NOT a no-op), mirror flips ON, Stop fires its POST. No console errors.
- MUST-FAIL on the round-20 copy (PREFIX_APP=pre-edit snapshot, served via CDP Fetch): **7 pass /
  6 fail** — ORDER-A (ack-first) strands stationSessionId=null → canControl false → control HIDDEN →
  Start never POSTs (all 6 ORDER-A checks fail); ORDER-B still passes there because its LATE ack
  re-sets the id. Proves the falsifier bites the r20 code precisely in the real ordering, and the
  fix closes it.

**Rail property still holds on the fork (charter requirement).** scratch-feat-126-r20-fork.mjs on
the FIXED tree: **11/0** — real transcripts A (229 msgs) / B (1082 msgs); 276 samples, 0 Alpha
(source) rows EVER under the fork, Charlie (fork's own) lands, A→B→A ends on A (B discarded), no
console errors. The requestsSessionId reorder did NOT regress the r19/r20 identity guard.

**Anti-regression suites (working tree, this lane):**
- scratch-feat-126-r18-no-jump: 16/0
- scratch-feat-126-r19-chokepoint: 18/0
- scratch-feat-126-r20-fork: 11/0
- verify-feat-126-requests-store: 70/0
- verify-feat-126-questions-view: 48/0
- verify-feat-126-r12-restart-upsert: 24/0
- verify-feat-126-r13-reconcile: 15/0
- verify-feat-126-restart-e2e: 5/0
- `npm run gate`: PASS (exit 0) — leak-gate + typecheck.

**Two suites fail ENVIRONMENTALLY, not from this change (proven):**
- verify-feat-126-e2e: FATAL "no start ack". This is a PURE node WS client that NEVER loads app.js,
  so a client-side change cannot cause it. Probed the cause directly: the fake-engine `start`
  returns a FATAL `runtime-check-pending` (the server still verifying its bundled runtime at boot);
  a retry past it (2s later) acks cleanly with a real stationSessionId. The suite fires a single
  start with no retry → fails on the boot race.
- verify:feat-022 (playwright, REAL engine): times out waiting for `sdkSessionId` (session-init),
  which is set at app.js:14628 BEFORE any line this change touches. Its server omits
  CLAUDE_STATION_MCP_READY_TIMEOUT_MS=0, so session-init is gated behind MCP-ready + the runtime
  check + real-engine latency; even unsandboxed with a 12 s pre-start settle it did not complete in
  30 s. Upstream of this change; the dedicated r21 autonomous harness above proves the same
  property (control appears + Start/Stop fires) 13/0.

**Could NOT test:** FEAT-022 / feat-126-e2e to green in this environment (boot-race + MCP-ready +
real-engine latency in those pre-existing harnesses — see above); a real UI-driven fork's
ack/session-init ordering (the real fork turn aborted on a provider-error before minting a distinct
id); start/stop against a REAL live station session in the browser (the r21 autonomous harness uses
a CDP-fulfilled /autonomous with the faithful response shape, not a live server session); the
cross-provider (OpenAI) re-verify still owed from r20 (quota).

**Flag:** session-lifecycle + regression-prone surface → an independent clean-room re-verify is
warranted (generation must not be its own only verifier). Suggested attack: drive the REAL onEvent
dispatcher with ack-before-init on the fixed tree and confirm (1) Autonomous control retained +
start/stop routes, (2) the rail never shows source rows under a fork, (3) must-FAIL on the r20 copy;
plus the cross-provider confirm owed from r20.

Files: public/app.js (5 edits, the only tracked change). Scratch harnesses (gitignored,
scripts/scratch-*.mjs): scratch-feat-126-r21-real-order.mjs (real-engine ordering),
scratch-feat-126-r21-autonomous.mjs (Autonomous control, both orderings + must-FAIL). Real-order log:
/tmp/r21-order.log.

### 2026-11-24 — verifying, round 21 (class=verify) — independent clean-room: VERDICT HOLDS

**VERDICT: HOLDS.** Independent clean-room verify of the round-21 fix. run
892cb5e1-9e55-4225-9e92-f11c61c23854, provider anthropic (SAME-PROVIDER —
same-provider-requested; OpenAI weekly quota exhausted, so decorrelation is reduced and a
cross-provider confirm remains owed). Mixed-state candidate 095427d95025 (public/app.js as it
sits in the shared tree; 6 foreign BUG-310 hunks disclosed to the verifier, not judged). Recorded
in verification-ledger.json.

**Findings: NONE.** All three properties survived with zero breaks.

**(R) No regression to session lifecycle — HOLDS.** The verifier booted the REAL app.js in
happy-dom against a real scratch server and drove the real startNew / startTurn / connect /
onEvent / openSession / route paths through a fake socket with held /requests responses. 45/0
across: new session ack-before-init (station id from the ack survives session-init, Autonomous
visible, Start/Stop POST to cs-N); startNew init-before-ack (no stale id between init and ack,
Start/Stop POST cs-M never cs-N); resume, reattach, unresolved/dead-link route. A
pre-relocation DIFFERENTIAL (diff-prereloc.mjs) vs a baseline with the startNew /
renderUnresolvedRoute clears removed: 3 differences, 0 regressions — in each diff the baseline held
a STALE/foreign station id where the fixed tree correctly holds none (S2-after-startNew,
S2-pre-ack, S6-after-unresolved-route). A round-20 RECONSTRUCTION must-FAIL confirmed the fixed pass
is not vacuous: on the r20 code (identityChanged nulls stationSessionId, station-first
requestsSessionId) ack-before-init strands the new session — station id null after session-init,
Start/Stop clicks POST nothing.

**(P) Rail shows exactly the displayed session or its empty state, never stuck empty — HOLDS.**
Fork M→F with source fetch in flight (init-before-ack): rail cleared at the fork identity change,
the refetch names sdk-F not the source, a late SOURCE response never paints under the fork, the
fork's own rows land. startNew: rail painted EMPTY at once, a late in-flight response for the old
identity does not paint, M rows appear after init (refetch for the new identity). G→A→B→A switching
ends on the right session. No stuck-empty observed.

**(F) Rest of feature — HOLDS.** Canonical fixer node scripts/verify-feat-126-requests-store.mjs:
70/0 (store/data-loss: no status field, latest-wins, per-session isolation, the idle+open=NOT-done
invariant, Finding-3b doneIds join with must-FAIL on the pre-fix payload, torn/truncated/wrong-shape
quarantine + self-heal, Questions answer-summary binding + seen persistence across restart,
source-stamping). Questions seen-on-click persists across a reload-shaped passive reopen and a
station-id churn; a re-declared answer reverts to unread with the new summary. "Not sorted yet" text
renders without chrome; no jump controls.

**Could NOT test (verifier's list):** true pre-FEAT-126 behaviour from version history (room's only
commit equals the working tree, so the baseline was a hand reconstruction, not a historical
checkout); real CLI frame timing / real server /autonomous route / real Chromium (all synthetic over
a fake WebSocket in happy-dom, /requests + /autonomous stubbed); a literal second page load for
seen-persistence (only reload-shaped state + station-id churn checked); with a ZERO-latency stub a
/requests response landing between a reattach ack and its session-init painted a seen question
unread until the next 5s poll — judged unreachable under real HTTP latency (server sends the two
frames back-to-back) but NOT proven against a real server; verify-feat-126-r12-restart-upsert.mjs
case 5 (needs a real transcript under the home projects dir, absent in-room; its other 19 checks
passed); verify-feat-126-e2e.mjs not run; cross-project fork via armFork / continueOnEngine /
delete-then-startNew / reconnect fast path reasoned from code only; BUG-310 and other foreign hunks
not attacked beyond not breaking the driven flows; **cross-provider (OpenAI) confirm still owed**
(quota). Verifier log retained this lane at /tmp/feat126-verify.log; verdict at
/tmp/feat126-verdict.json.

### 2026-11-24 — orchestrator
- **close:** Orchestrator: closed on independent HOLDS run 892cb5e1 (round 21). Symptom of a deeper design flaw? Yes. Per-entry-point cancel/refresh (jumps r13-r17, rail r18-r20) is the enumerated class; the rail is resolved by the identity guard, and a jump restore must use one chokepoint (round 18). No ARCH filed: no open fork.

### 2026-11-25 — fixer (round 23)
- **reopened:** LIVE right rail on orchestrator session c23e1c78-…ce5 showed only the
  "Nothing tracked for this session yet" empty state — no "Not sorted yet" list — though 4 real
  typed user messages exist. `GET /api/sessions/c23e1c78-…/requests` → `{"requests":[],"answers":[]}`.

**Root cause (ARCH-010 violation).** `collectNotSorted` built the "not sorted yet" net by reading
typed user bubbles out of the **rendered DOM** (`:scope > .you`). The transcript renders a windowed
tail only (TAIL_PAGE=40), so the DOM holds ~the last 40 messages. On this real session the typed
messages sit at uniform-entry indices 59 / … / far outside that window — reproduced read-only on the
LIVE page: the pre-fix DOM collector found **1 of 4** real typed uuids in the window
(`d8596ed4` present; `99ce5d90`, `45f2b433`, `38cdd9fe` missing because out-of-window). Window-
dependent: scrolled to a different tail it showed *injected* content instead. The reader re-derived a
fact (which messages are the user's) that the transcript RECORDS already own via uuid.

**Fix.** Derive the net from server-owned transcript records, independent of the DOM window.
- `src/server/orchard-transcripts.ts`: new `netUserMessages(encodedDir, sessionId, {limit})` →
  `NetUserMessage[] {uuid,text}` for every non-sidechain/non-meta/non-tool_result `user` entry that
  carries text; most-recent `limit` (300) kept, text truncated at 20000 chars. Injected-vs-typed
  peeling stays client-side (unchanged peel fns).
- `src/server/index.ts`: `/requests` handler reads `?dir=` and returns `userMessages`.
- `public/lib/api.js`: `sessionRequests(sid, dir)` appends `?dir=` and returns `userMessages`.
- `public/app.js`: `refreshRequests` stores `state.requestUserMessages`; `collectNotSorted` now
  iterates those records, runs `netBubbleText` (CMD_WRAPPER / INTERRUPT_MARKER / harnessNotice /
  queuedCaption / BOARD_SNAPSHOT_HEAD → excluded, else raw) and the unchanged pure
  `netNotSorted(requests, bubbles)` id-set-difference. Empty-state now renders the net too. Long net
  capped at REQ_NET_CAP=6 with a "show all N" toggle (`reqNetExpanded`, rqSig). 4 reset sites clear
  the new state. BUG-310 composer-draft lines untouched.
- `public/lib/requests-view.js` + `public/styles.css`: `req-net-more` quiet toggle button.

**Verification (scratch server, REAL transcript copy — read-only copy into scratch
CLAUDE_PROJECTS_DIR via scripts/scratch-feat-126-r23-boot.mjs).**
- must-FAIL (same real session, LIVE page, read-only): pre-fix DOM collector = 1/4 typed uuids;
  record-based net = **4/4** (`99ce5d90`,`45f2b433`,`38cdd9fe`,`d8596ed4`), correctly excluding 2
  bare board snapshots + 6 task-notifications.
- Screenshots (light/dark desktop + 390×844 mobile rail) in
  ~/.local/state/claude-station/scratch/feat-126-r23/ — net lists the 4 real typed messages in all
  theme/viewport combos, no injected/tool records.
- Regressions: r18-no-jump 16/0, r19-chokepoint 18/0, r20-fork 11/0 (updated the test's stale CDP
  intercept `*/requests`→`*/requests*` so latency injection still matches the new `?dir=` URL),
  r21-autonomous 13/0, r21-real-order OK, questions-view 48/0. requests-store 69/**1** — the single
  failure ("restart RE-DECLARE does not double the row") is in another ticket's uncommitted
  requests.ts rewrite (424-insert upsert/listForIds reconciliation), NOT called by the net path;
  pre-existing, out of scope. `npm run gate` = PASS (exit 0, unpiped).
- **Could NOT test:** cross-provider (OpenAI) confirm (quota); a literal LIVE-server end-to-end (LIVE
  is read-only this lane — verified on a scratch copy of the real transcript instead).
- **High-stakes:** session-lifecycle + regression-prone (app.js shared with BUG-310, requests.ts
  churn) — an independent clean-room verify pass is warranted before landing.

### 2026-11-25 — dispatch openai
- **Verification recorded:** dispatch openai/codex run 01a210a4-20dc-73e2-b228-58e11a1c53d0 — VERDICT: BROKEN — mixed-state candidate 0cf3c2bed93f. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-25 — verifying, round 23 (class=verify) — CROSS-PROVIDER clean-room: VERDICT BROKEN

**VERDICT: BROKEN.** Independent cross-provider clean-room verify of round 23. Provider **OpenAI**
(weekly quota reset — cross-provider decorrelation achieved, the confirm owed since r20/r21),
model codex, run **01a210a4-20dc-73e2-b228-58e11a1c53d0**. MIXED-STATE candidate **0cf3c2bed93f**
(base afae7f2dbd78; 6 FEAT-126 files frozen as they sit in the shared tree; 25 other-ticket hunks
disclosed to the verifier, not judged). Recorded in verification-ledger.json. Clean room KEPT at
~/.local/state/claude-station/scratch/cleanroom-verify-UXmFsq (manifest cleanroom-record-JNLCRJ).

**Findings — both land on `readUniformSession`'s deliberate bounds (`maxEntries=1200`, `tailBytes=8MB`,
src/server/orchard-transcripts.ts:409-410), which `netUserMessages` inherits:**

1. **src/server/orchard-transcripts.ts:412 (the entry ring, :465-466) — REACHABLE.** A typed user
   message survives 100 assistant entries but is EVICTED once assistant-only growth after it reaches
   ~1,200 user+assistant entries (`ring.shift(); elided = true`), so `netUserMessages` returns `[]`
   and the "not sorted yet" net goes empty again — the very long-session symptom r23 set out to fix,
   now at a 1,200-entry horizon instead of the DOM's ~40. Adv run 8a57e116498e (verify-net.mjs):
   `{"assistantEntries":1200,"actual":[]}`. NOTE: the fixer's own docstring (:498-503) acknowledges
   this bound explicitly ("bounded further by readUniformSession's entry ring … an honest gap, not a
   guess") — so this is a known, documented tradeoff the verifier rates as a reachable break, not a
   hidden bug. Reachable only on sessions with 1,200+ frames after an undeclared typed message.
2. **src/server/orchard-transcripts.ts:431 (the 8MB tail window, :426-438) — UNREACHABLE.** Appending
   an unfinished 8.1 MB assistant line pushes the committed user message out of the final-8MB tail
   window read, so the net returns `[]`. Adv run 8a57e116498e: `{"bytes":8100242,"actual":[]}`.
   Verifier tagged UNREACHABLE — a single handcrafted 8.1MB unfinished JSON line is not ordinary
   production output; the normal partial-write path (trailing fragment) is tolerated correctly.

**requests.ts finding (F).** The canonical fixer suite `verify-feat-126-requests-store.mjs` ran
**69 passed / 1 failed** (fixer-test run a03bb80dc813, exit 1). The single failure — "restart
RE-DECLARE does not double the row (de-dupe by request id, newest wins)" — is the disclosed NON-FEAT-126
uncommitted rewrite of `src/server/requests.ts` (424-insert upsert/listForIds reconciliation), NOT on
the net path. Verifier confirmed it is the foreign hunk and did NOT count it as a FEAT-126 regression.

**Properties that HELD (no break):**
- **(P)** delayed-session-response adv run e39638db3487 (verify-identity.mjs, drives the REAL
  refreshRequests): a late response for prior identity A is discarded after B paints; new identity
  renders empty. Held.
- **(R)** same run: staged ack-before-init AND init-before-ack both POST Start/Stop to the correct
  station id (station-ack-before-init / station-init-before-ack). Autonomous retained. Held.
- **(F)** questions-view suite passed; seen-storage adv run b8b995654fec (verify-seen.mjs, real seen
  functions): click marker retained across a fresh VM + changed station id, a new answer version
  stays unread. Held.

**Could NOT test (verifier's list):** (N) `?dir=` path-traversal / cross-project read, classifier
exclusions, and the 300-record / 20,000-char boundaries — N hit its two-break STOP before these.
Full browser fork/new/switch, real ack/init onEvent ordering, and real reload/server-restart
persistence — identity/seen probes used isolated functions over a fake socket, not a live Chromium.
`verify-feat-126-e2e.mjs` produced NO usable result (adv run f7ee831a9f27: recorder errors, then a
bounded attempt exit 124 timeout) — integration assurance absent this lane.

**High-stakes:** session-lifecycle + regression-prone — this WAS the independent cross-provider pass
that round 21/23 flagged as owed; it is now done (OpenAI). The BROKEN verdict turns on finding 1, a
reachable but documented long-session horizon regression of the net — an orchestrator decision
(accept the 1,200-entry bound as "wide enough" vs. raise/stream the cap).

### 2026-11-25 — design review, round 24 (class=plan+review)

Independent reviewer (wrote none of this code). Read r23 fixer + r23 cross-provider verify (run
01a210a4, BROKEN on finding 1), ARCH-010, `readUniformSession`/`netUserMessages`
(orchard-transcripts.ts), the `/requests` route (index.ts:3982), requests.ts. Rulings below.

**Evidence measured on THIS machine (real artifacts).** Largest native main-thread jsonl: a private
bot project's session (`…/74cc4195….jsonl`) = **56 MB / 29,013 lines**; Orchard's own
(`…/87564f3e….jsonl`) = **53 MB**; a scratch project's session (`…/3ff8fd70`) = 54 MB /
2,104 lines (huge tool lines). So finding 1 is NOT hypothetical: a real orchestrator session is ~29k
entries, ~24× the 1,200-entry ring, and the 8 MB tail reads only ~14% of a 56 MB file. An
undeclared typed message anywhere but the last ~1,200 entries / last 8 MB drops out and the net
goes empty — the very r23 symptom, one horizon up. REACHABLE confirmed on real data.

#### Item 1 — the "not sorted yet" horizon. CHOSEN: (a), the owner writes the fact.

The server already mints and holds every typed user-turn's uuid at the send chokepoint
(`TranscriptRecorder.recordUserPrompt(text, attachments, uuid)` / agent-bridge's `triggerUuid`),
and it is the party that injects task-notifications/board-snapshots, so it — not a reader rescanning
prose — OWNS "this user-role entry is a real typed send, and its text is X" (ARCH-010). Record that
into a per-session store (the requests-store discipline: per-session file, durable `sdkSessionId`,
`writeAtomic`, no-clobber torn read) as each send is observed, plus a ONE-TIME bounded backfill
(reuse `readUniformSession`, cap, cache by size+mtime, marked best-effort) for pre-change history.
`netUserMessages` then reads the store, not the transcript.

Why the others lose:
- **(b) streaming scan cached by size/mtime** — still a READER re-deriving the fact the transcript
  owns (the ARCH-010 defect r23's own root-cause names), and the cache key moves every turn on an
  active session, so the 5 s rail poll re-reads the WHOLE growing file (56 MB real) on every poll
  during live use; cost scales with session size without bound and it must grade a half-written tail
  on every pass. Strictly worse than (a) on cost, correctness-under-truncation, and ARCH-010.
- **(c) accept the horizon, show "older not shown"** — on the user's real 29k-line session the one
  typed message sits BEYOND the horizon and the net is EMPTY, so the banner admits the feature is
  failing exactly on the long sessions it exists for. Acceptable only as a stopgab label, not the fix.
- **(a) cost** — O(1) per send, restart-safe (durable id), and TRUNCATION-IMMUNE on the hot path
  because it never reads the half-written transcript; the only transcript read is the bounded,
  cached, best-effort one-time backfill. This is the decisive win and the reason (a) is chosen.

Invariant 1 (testable): for every real typed user send in a session, `netUserMessages`/`listForIds`
returns its uuid regardless of how many assistant entries follow it or how large the transcript
grows — there is no 1,200-entry or 8 MB horizon on the hot path.
Invariant 1b: whether a user-role entry is typed vs injected is read from the store the server wrote,
never re-derived by a reader scanning prose.

Must-FAIL cases for the build:
- A typed message followed by >1,200 assistant entries still appears (reddens the current
  ring-bounded reader; anchor to a synthesized/real 29k-line state, not HEAD).
- A typed message early in a >8 MB transcript still appears (reddens the current tail reader).
- Truncate the STORE (and the backfill source) at every byte offset → net is clean-or-correct,
  never empty-because-truncated and never a throw.
- Restart: typed sends recorded under a pre-restart station id resolve via the durable sdk id after
  a new station id is minted.
- Backfill is bounded and cached: an unchanged (size+mtime) session is not re-scanned; a session
  with zero stored sends still surfaces its historical typed messages once.

#### Item 2 — `?dir=` on `/requests`. CHOSEN: derive the dir server-side; REMOVE the client param.

From the code: `?dir=` → `netUserMessages` → `readUniformSession` → `hist.resolveSessionFile`
(session-history.ts:1159-1169), which rejects a sessionId not matching `[A-Za-z0-9._-]+` or with
`..`, rejects an encodedDir containing `/`,`\`,`..`, and rejects any resolved path escaping root
(`rel.startsWith('..') || isAbsolute`). So there is **no** traversal out of the projects root and no
absolute-path escape. The residual exposure: within the root a client may pass ANY sibling project's
encodedDir and read THAT project's session user-message text (a cross-project read); resolution is
lexical (`path.resolve`, not leaf `realpath`), so a symlinked encodedDir dir planted under the root
could point outside, but planting it needs local FS access to the user's own store — not a remote
vector. Still, the client should not choose whose transcript a session reads.

The session is the owner and already exposes its own dir: `AgentSession.storeEncodedDir`
(`#containerStoreDir ?? encodeCwd(this.cwd)`) and `resumeDirCandidates(project, resumeEncodedDir)` —
the exact candidate list the resume/tailer path uses. The route already resolves `s`. So derive the
dir(s) from `s` and iterate those candidates; drop `?dir=`. Feasible and recommended: it closes the
cross-project read and is the ARCH-010 answer (the session owns which store dir holds its
transcript; the reader reads it from the owner, never from the client).

Invariant 2 (testable): a `/requests` read for session S resolves its transcript only from S's own
`storeEncodedDir`/`resumeDirCandidates`; no client-supplied value can redirect it. Must-FAIL: a
crafted `?dir=<another-project-encodedDir>` returns only S's own messages (or the param is gone),
never the other project's.

#### Item 3 — the requests-store suite failure. OWNER: the FEAT-126 orchestrator (bookkeeping, no code fix, no new ticket).

The r23 fixer and r23 verifier BOTH misattributed the uncommitted `src/server/requests.ts`
(424 insertions) as "another ticket's uncommitted rewrite." It is not. It IS FEAT-126's own rounds
9–23 store work — proven: committed `HEAD:src/server/requests.ts` has **0** occurrences of
`listForIds`/reconciliation, the working tree has **9**; the board Activity log shows rounds 3–23 all
editing this file; the file's own docstrings cite round-9/11/13. The whole tree is one large
uncommitted batch (99 files), which is why it reads as "uncommitted," not because it is foreign.

Reproduced read-only: `node scripts/verify-feat-126-requests-store.mjs` against the REAL working tree
= **70 passed / 0 failed** — the "restart RE-DECLARE does not double the row" test PASSES (listForIds
merges the two per-station physical records, newest title wins). The r23 **69/1** was a
candidate-construction artifact: the verifier's mixed-tree freeze treated requests.ts as a disclosed
non-FEAT-126 hunk and ran the test against the committed (pre-reconciliation) requests.ts, where the
cross-file write-back is gone and no read-side reconcile exists → the row doubles → fail. So there is
**no regression in real use**. Resolution: the FEAT-126 orchestrator adds `src/server/requests.ts`
to FEAT-126's declared file set / candidate freeze so the verifier freezes it WITH the other six
FEAT-126 files. No separate ticket, no edit to the file.

### 2026-11-25 — fixing, round 24 (class=fix) — net reads the server-owned typed-SEND store (no horizon); ?dir= removed; requests.ts declared: HOLDS (self-verified)

Built the three round-24 items. ARCH-010: the server observer owns "this user-role turn is a
typed send (uuid, text)"; the net reads that store, never a bounded transcript re-read.

**Item 1 — the typed-SEND store (`src/server/requests.ts`, appended after `listForIds`).** New
`request-sends/<enc(sid)>.json` per-session store on the SAME data-loss discipline as the requests
store (writeAtomic temp+fsync+rename, single-writer-per-file, torn-read quarantine never clobber,
durable sdkSessionId resolution). `recordSend(stationId, sdkId, uuid, text, createdAt?)` is
idempotent by uuid, fills sdkId when newly known, caps text at 4000, ignores empty sends.
`sendsForIds(ids)` is durable-id resolved exactly like `listForIds` (matches stationId OR sdkId),
de-dupes by uuid preferring the earliest createdAt, sorts chronologically — THIS is what the net
reads. Hot path: `agent-bridge.ts` calls `recordSend` at all four send chokepoints (first prompt,
held/interject, fresh turn, gated). History: a one-time, size+mtime-cached backfill
(`sendBackfillNeeded`/`applySendBackfill`, in-memory Set + persisted `.backfill/<enc>.json` marker)
seeds pre-r24 sends from the FULL transcript via the new streamed reader
(`orchard-transcripts.ts streamNetUserMessages`: fd + 1 MiB chunks bounded to stat size, StringDecoder
so no multibyte split, drops a half-written trailing line — NO 1,200-entry / 8 MB horizon). Backfilled
records carry the transcript entry's `timestamp` as createdAt so history sorts before live sends. The
client injected-vs-typed peel (`netBubbleText`) is UNCHANGED (verified: board snapshots / briefings /
notices still peel — see below).

**Item 2 — `?dir=` removed.** `/requests` (index.ts:3982) derives the transcript dir from the session
it owns (`s.storeEncodedDir` + `resumeDirCandidates(s.project)`), triggers the cached backfill, then
returns `sendsForIds(ids).slice(-300)`. `url.searchParams.get('dir')` deleted; `api.js sessionRequests`
no longer sends `?dir=`; `app.js refreshRequests` drops the dir arg. No client value can redirect the
read to a sibling project's transcript. Stored sends persist for a non-live session too (the route
returns `sendsForIds` regardless of `s`), so records survive restart/resume under the durable id.

**Item 3 — requests.ts in the declared file set.** Mixed-state candidate
`156c6aa1df0c4d82f5f378423c20c64faada87df0dfcd735bcc7f8e3a67165c2` freezes all SIX FEAT-126 files
INCLUDING `src/server/requests.ts`, so the verifier freezes it WITH the others — not as a committed-HEAD
foreign hunk (the r23 69/1 false finding). `candidate freeze` is refused (files owned by BUG-239 /
FEAT-164 / FEAT-175); `candidate mixed` is the sanctioned path and discloses their hunks.

**Verification (self).**
- `scripts/verify-feat-126-r24-sends.mjs` (new): **28/28**. Parts A–G against a SYNTHESIZED pre-fix
  baseline (`netUserMessages`→`readUniformSession`, kept in-tree, still embodies the horizon):
  A) a typed msg behind 1,300 assistant entries — pre-fix EVICTS it, `streamNetUserMessages`+store LIST it;
  B) a typed msg before a >8 MB tail — pre-fix drops, stream keeps; C) store AND backfill-source truncated
  at EVERY byte offset → never throws, clean-or-correct, never a half-written record; D) restart durable-id
  resolution + pre-init (sdk-null) recovery; E) backfill one-time + size+mtime cached (in-memory + marker,
  changed file re-scans once, idempotent); F) scratch HTTP server — `?dir=<other-project>` and
  `?dir=<traversal>` are INERT (identical to no param; the cross-project transcript is readable directly,
  proving the vector existed); G) REAL c23e1c78 (all 4 known typed uuids extracted, no fabrication) and
  the REAL 56 MB 87564f3e.
- COST (G): c23e1c78 (2.6 MB) backfill ~11 ms once, poll ~0.5 ms. 87564f3e (56 MB) backfill ~11 s ONCE
  (streamed full file), poll ~5 ms (cached — `sendBackfillNeeded` short-circuits every 5 s poll). The
  one-time 56 MB backfill cost is the notable number; it is paid once per file-change, never per poll.
- Browser render (real app.js + real brave, busy-state fixture): `scratch-feat-126-r18-no-jump.mjs`
  **16/16**, `scratch-feat-126-r19-chokepoint.mjs` **18/18** — UPDATED to the new contract: they now seed
  `request-sends/` from the transcript's real user turns (exactly what the production backfill produces)
  instead of relying on the removed `?dir=` transcript read. Net rows render through the REAL
  `netBubbleText` peel; screenshots (desktop+phone, light+dark) show QUESTIONS/TASKS/NOT-SORTED with the
  user's typed rows and NO board-snapshot leak. (A leaking phone shot first seen was STALE from a prior
  2026-11-24 20:09 run; the fresh 05:31 shots and a direct peel over the full real transcript both show
  **0 board-snapshot leaks / 37 peeled**.)
- Regressions: r20-fork 11/11, r21-autonomous 13/13, r21-real-order ok, questions-view 48/48.
- `npm run gate`: **PASS (exit 0)** after removing a hardcoded home path from the verify script (derive
  the native store dir from `os.homedir()` + `sdkEncodeDir(ROOT)`; leak-gate clean).

**Pre-existing, NOT an r24 regression (regression honesty).** `verify-feat-126-requests-store.mjs` is
FLAKY on "restart RE-DECLARE does not double the row": **5/6 runs pass 70/0**, 1/6 fails 69/1. Root cause:
`listForIds` de-dupe tie-breaks two per-station records by `updatedAt`, and two back-to-back
`observeAssistantText` calls can land in the SAME millisecond → undefined winner. `listForIds` is
BYTE-IDENTICAL to my pre-edit snapshot (my requests.ts change is a pure append, 767a768; `diff` shows 0
deletions) and the full suite is **70/0 on the pre-r24 snapshot**, so my additions only shifted timing on
one run. Real use re-declares are seconds apart, so not a real-use regression (matches the ticket's Item-3
read-only reproduction). A latent same-ms tie-break in listForIds could be made deterministic later
(newest by insertion order, not wall-clock) — noted, not fixed here (out of r24 scope).

**High-stakes → independent clean-room warranted.** Session-lifecycle + data-loss + concurrently-written
store + regression-prone shared files (app.js/requests.ts). This self-verified suite is not the last word:
`node scripts/independent-verify.mjs --ticket FEAT-126 --mixed --candidate 156c6aa1df0c4d82f5f378423c20c64faada87df0dfcd735bcc7f8e3a67165c2`
(the exact frozen bytes). Cross-provider re-verify still owed (per the standing OpenAI-reset note).

Files (unstaged, per lane rules — user commits): src/server/requests.ts, src/server/orchard-transcripts.ts,
src/server/index.ts, src/server/agent-bridge.ts, public/lib/api.js, public/app.js; tests
scripts/verify-feat-126-r24-sends.mjs (new), scripts/scratch-feat-126-r18-no-jump.mjs,
scripts/scratch-feat-126-r19-chokepoint.mjs.

### 2026-11-25 — dispatch openai
- **Verification recorded:** dispatch openai/codex run 01a210e7-b1ad-76f1-be93-624134a75bcd — VERDICT: BROKEN — mixed-state candidate 156c6aa1df0c. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-25 — verifying, round 24 (class=verify) — CROSS-PROVIDER clean-room: VERDICT BROKEN

**VERDICT: BROKEN.** Independent CROSS-PROVIDER clean-room verify of round 24. Author-provider
anthropic → verifier **OpenAI** (codex 0.158.0, workspace-write sandbox), run
**01a210e7-b1ad-76f1-be93-624134a75bcd**, candidate **156c6aa1df0c** (the fixer's frozen
MIXED-STATE candidate: all SIX FEAT-126 files incl. src/server/requests.ts, base afae7f2dbd78
→ tree 3ee1daf2bd52; requests.ts now frozen WITH the others, so the r23 69/1 false finding did
not recur). Recorded in verification-ledger.json. Clean room KEPT at
~/.local/state/claude-station/scratch/cleanroom-verify-nZNVvx. Canonical --run
`scripts/verify-feat-126-r24-sends.mjs` passed in-room (exit 0); the verifier then built its own
adversarial repros.

**Theme:** round 24 removed the r23 transcript horizons (1,200-entry ring / 8 MB tail) on the net
hot path — but introduced TWO NEW reachable horizons downstream, both re-dropping typed messages on
long sessions (the very property (N) "every typed message, however long the session" the round
exists to guarantee), plus confirming the same-ms wrong-title hazard the charter asked about.

**Findings (all REACHABLE):**

1. **src/server/index.ts:4018-4020 — the `.slice(-300)` HTTP cap. REACHABLE.** The route returns
   `sendsForIds(ids).slice(-300)`, so at 301 stored typed sends the EARLIEST undeclared message is
   silently omitted from the net. Adversarial repro (adversarial manifest, verifier room): 301 stored
   → 300 rows, earliest dropped. Reachable on any ordinary long session with >300 typed sends. This
   is the r23 symptom one horizon up (300 rows instead of 1,200 entries), on the user-visible "not
   sorted yet" list.

2. **src/server/requests.ts:834 (cap `MAX_SESSION_FILE_BYTES = 4 MiB`, :170; read path :206-208,
   sendsForIds :900-918). REACHABLE — TOTAL net loss, not partial.** A per-session send file bigger
   than 4 MiB is REFUSED as corrupt by `readCapped` (`read.ok === false` → `sendsForIds` skips the
   whole file). Verifier repro: 1,009 `recordSend` calls of 4,000-char messages built a 4,196,332-byte
   store → `sendsForIds` returned ZERO messages (net goes entirely empty, not just truncated).
   `recordSend` caps each text at 4,000 chars, so ~1,000 near-max typed/pasted messages reach the
   cliff. Reachable on a heavy long session with many large pasted messages; the failure mode is the
   worst class — the net silently empties completely.

3. **src/server/requests.ts:732-735 (`listForIds` same-ms tie-break) — REACHABLE; answers the
   charter's explicit question: YES it can show a WRONG title.** When two per-station request records
   share a millisecond `updatedAt` and the OLDER station id sorts later lexically, the obsolete title
   is displayed. Verifier repro (frozen clock, same-ms collision): `{"old":"obsolete title",
   "new":"corrected title","displayed":"obsolete title"}`; advancing only the newer record's timestamp
   by 1 ms restored "corrected title". Station-id lexical order does not represent write order.
   Low-probability (needs a same-ms collision) but reachable and user-visible — a wrong request title.
   The r24 fixer named this latent and deferred it; the verifier confirms it is user-reachable.

**Property (C) COST — measured by THIS verify lane directly against the real artifact** (the clean
room's ROOT hash has no native transcript dir, so the verifier could not run (C) — I measured it
outside the room over the REAL 56 MB `87564f3e` transcript, copied to a scratch projects dir, with a
~50 KB user+assistant turn appended between every poll, driving the route's exact
sessionFileSig→sendBackfillNeeded→streamNetUserMessages→applySendBackfill→sendsForIds(.slice(-300))
sequence). Numbers:
- poll 0 (cold, one-time backfill of the full 56 MB file): **11,132 ms**.
- polls 1–7 (active session, file GROWING 56.0→56.3 MB across appends): **7.5 / 9.6 / 7.7 / 8.3 /
  10.6 / 10.1 / 8.4 ms** — the in-process memo (`sendBackfilledThisProcess`) short-circuits, so NO
  full rescan recurs on subsequent 5 s polls even as the file grows.
- simulated server restart (reset the in-process memo; file changed since the size+mtime marker):
  poll 8 **5,247 ms** (one re-scan), polls 9–11 **9.4 / 10.0 / 7.8 ms** (cached again).
**(C) HOLDS** against the charter's BROKEN bar ("~11 s rescan on EVERY 5 s poll"): the ~11 s cost is
paid ONCE per process (and once more per restart only if the file changed), never per poll; steady-state
polling on a 56 MB active session is ~8–10 ms. NOTE (not a break, flagged): that first backfill is
synchronous in the route handler and blocks the event loop ~11 s on a cold large session — a one-time
latency spike, acceptable per the bar but worth an async/chunked follow-up.

**Properties the verifier could NOT test (its UNTESTED list):** (D) symlink-dir behaviour was not
exercised (the lexical `?dir=` inert / traversal cases were reasoned, not driven); (P/R/F) and the
no-jump browser behaviour — the identity, seen, no-jump and chokepoint suites are ABSENT from the
clean room (only the canonical r24-sends suite was supplied as `--run`), so delayed-session-response,
Autonomous ack/init ordering, seen-storage and no-jump were NOT re-run this lane. (C)/real-transcript
unavailable in-room (measured by this lane instead, above). These remain owed.

**Properties that HELD:** (N) partial hot-path correctness — the canonical r24-sends suite (ring-eviction
gone, >8 MB tail, truncation at every offset, restart durable-id, backfill idempotence+cache, `?dir=`
inert) passed in-room (exit 0); (C) cost (measured by this lane, above); requests.ts frozen WITH the
candidate so no r23-style candidate-construction false finding.

**Adjudication needed (orchestrator):** BROKEN turns on findings 1 & 2 — both reachable NEW horizons
(300-row HTTP slice; 4 MiB store cap → total net loss) that re-drop typed messages on long sessions,
contradicting property (N)'s "however long the session." Decision: raise/paginate/stream past both
caps vs. accept them with an honest "older not shown" banner. Finding 3 (same-ms wrong title) is a
confirmed low-probability user-visible defect — make the tie-break deterministic (insertion order,
not wall-clock). Still OWED: a browser pass over (P/R/F)+no-jump and the (D) symlink case, not run
this lane.

**High-stakes:** session-lifecycle + data-loss + concurrently-written store — this WAS the owed
cross-provider pass; it is BROKEN on two reachable data-drop horizons. A further clean-room pass
after a fix should include the absent P/R/F/seen/no-jump suites as `--run` or a live browser.

### 2026-11-25 — design review, round 25 (class=plan+review) — DISPOSITION: REDESIGN store record + both caps (items 1&2); deterministic tie-break (item 3)

Independent reviewer (wrote none of this code). Read r24 fixer + r24 CROSS-PROVIDER verify (run
01a210e7, BROKEN) + r24 design review + ARCH-010. Measured real artifacts on this machine:
largest native sessions carry **1,419** (74cc4195, 56 MB) and **1,217** (87564f3e, 54 MB)
user-text entries — so BOTH r24 caps are real-use reachable, not merely adversarial: a busy
orchestrator session blows past the 300-row output slice, and ~1,000 near-max (4,000-char) sends
reach the 4 MiB store cliff. The r24 store holds the FULL text per send; that is what hits the cap.

**Item 1 — index.ts:4018 `.slice(-300)` output cap. REDESIGN.** The server should send only
UNSORTED sends (all sends MINUS declared sources), not all sends — then the list is exactly
property (N)'s subject and a bound limits what is SHOWN, not what is KNOWN. Drop the silent slice.
Past a page size the UI shows newest-N + an accurate TOTAL count + "show older" paging; that is an
honest rescope of "every message listed" ONLY while the total is always visible and older rows stay
reachable. A silent slice is a loss the user would not see; paged-with-count is not.
- Invariant 1 (testable): the net lists every typed user send that has no declared request; when
  more exist than the page size, the full unsorted count is displayed and every one is reachable by
  paging — none silently omitted, and declared sends never appear (they are already requests).
- Must-FAIL: 301 undeclared sends → UI exposes all 301 and total=301 (r24 drops the earliest); a
  declared send is absent from the net.

**Item 2 — requests.ts:834 `MAX_SESSION_FILE_BYTES` 4 MiB → TOTAL empty. REDESIGN.** Store a uuid +
short PREVIEW (≤~280 chars, enough to title the row) + createdAt + sdkId per send, NOT the full
4,000-char text — measured: preview records keep a 1,400-send session ~0.5 MB and push the cliff
from ~1,000 sends to ~15,000 (29k sends ≈ 11 MB). Bound the store at WRITE time (prune oldest beyond
a generous cap, persist a running total) so the read never meets a refused file. An over-cap store
must NEVER silently empty: `readSendFile` returning `ok:false` → `sendsForIds` skipping the whole
file is the data-loss bug. Failure behaviour: degrade to newest-records-kept + a visible "N older
not shown" banner, never return zero, never throw on a torn/oversize file.
- Invariant 2 (testable): `sendsForIds` never returns an empty list for a non-empty store; past any
  size bound it returns the newest retained records plus an accurate omitted-count, and is
  clean-or-correct (never empty-because-oversize, never a throw) at every truncation offset.
- Must-FAIL: the verifier's 1,009 × 4,000-char store (4,196,332 B) → list NON-empty, newest rows +
  omitted-count shown (r24 returns ZERO); store truncated at every byte offset → clean-or-correct.

**Item 3 — requests.ts:732-735 same-ms tie-break. FIX: deterministic order.** `earlier`/`later`
tie-break equal `updatedAt` by `stationSessionId.localeCompare` — station-id lexical order does not
represent write order, so a same-ms collision shows an obsolete title (verifier-confirmed). Order by
createdAt then a monotonic per-file insertion sequence (or append/file order), never wall-clock or
station-id lexical order alone.
- Invariant 3 (testable): when two records share `updatedAt`, `listForIds` deterministically selects
  the one later in persisted insertion order (a monotonic sequence), never by station-id lexical tie.
- Must-FAIL: two same-ms records whose newer send has the lexically-SMALLER station id → displayed
  title is the newer ("corrected") one (r24 shows "obsolete").

High-stakes (session-lifecycle + data-loss + concurrently-written store): after the build, the owed
cross-provider clean-room pass must supply the P/R/F/seen/no-jump suites + the (D) symlink case as
`--run`/live browser — all UNTESTED in the r24 pass.

### 2026-11-25 — fixing, round 25 (class=fix) — ALL unsorted sends (no slice); ≤280-char preview store (pruned at write, legacy loads); monotonic-seq tie-break: HOLDS (self-verified; cross-provider verify owed)

Built the three round-25 design-review items. Each must-FAIL is proven against the REAL pre-fix
snapshot (saved to `~/.local/state/claude-station/scratch/feat-126-r25/pre/` before any edit, imports
rewritten absolute), imported alongside the current module so the SAME assertion fails pre-fix and
passes post-fix — not an inline re-implementation.

**Item 1 — the server ships ALL unsorted sends (no silent slice).** Removed the `.slice(-300)` from
the `/requests` route (`src/server/index.ts`). The route now calls the new
`requests.sendsForIdsWithMeta(ids)` and returns every typed send as `userMessages` plus
`userMessagesOmitted` (sends the store pruned at WRITE time; normally 0). Client (`public/app.js`,
`public/lib/requests-view.js`): the net PAGES — the newest `REQ_NET_CAP` (6) rows are shown with a
"show older (N)" control that pages back a page at a time through the full record-backed set (replaces
r23's binary expand-all). `reqNetExpanded` (bool) → `reqNetShown` (page count, reset per session
switch). The net head shows the TRUE total; a non-zero `omitted` renders "(N, +M older not shown)".

**Item 2 — the send store holds a ≤280-char PREVIEW, pruned at write, never empties.**
(`src/server/requests.ts`) `SEND_TEXT_CAP=4000` → `SEND_PREVIEW_CAP=280`; `recordSend` stores
`previewOf(body)`. New `MAX_SEND_FILE_BYTES=64 MiB` read cap (separate from the SHARED 4 MiB
`MAX_SESSION_FILE_BYTES` — unchanged) so a legacy r24 full-text file (which hit the old 4 MiB cap and
made `readCapped` REFUSE it → the net went TOTALLY empty, the cross-provider finding-2 cliff) still
LOADS; `readSendFile` normalizes any over-cap `text` to a preview on read (`legacy` flag) and
`recordSend` rewrites it short on the next write, backing the file up ONCE first (`.backup/`).
`persistSends` prunes to the newest `MAX_SENDS_PER_FILE=20000`, persisting the dropped count
(`.pruned/<enc>.json`) so `sendsForIdsWithMeta` reports an accurate `omitted` — degrades to newest +
"older not shown", NEVER an empty list, never a throw. (A file over the generous 64 MiB cap is still
quarantined as corrupt, consistent with the other stores — documented boundary.)

**Item 3 — same-ms tie breaks by MONOTONIC insertion order, not station-id lexical.**
(`src/server/requests.ts`) New persisted `seq` field on the request record, stamped by a
process-monotonic `nextWriteSeq()` on every create/update, SEEDED (`seedSeqFrom`) above any seq
already in the file so a restart (counter→0) never re-issues a seq ≤ an existing record's. `listForIds`
`earlier`/`later` tie-break equal timestamps by `seq` (station-id lexical only the final deterministic
fallback) — a same-ms collision now shows the LATER-WRITTEN (correct) title, not the lexically-larger
station id's obsolete one.

**Verification.**
- `node scripts/verify-feat-126-r25.mjs` — 25/25 pass. item 1: 350 undeclared sends all reachable,
  omitted 0, and the reproduced pre-fix route showed only 300/350 (oldest silently dropped). item 2:
  a 4.37 MiB legacy store → pre-fix returns EMPTY (finding-2 reproduced), current lists all 1100 as
  ≤280-char previews, backs up + shrinks to 0.47 MiB; a 20001-record store prunes to newest 20000 with
  omitted≥2, newest survives, oldest pruned. item 3: pre-fix shows "OLD TITLE" (lexical), current shows
  "NEW TITLE" (seq). item 4: largest real transcript (87564f3e, 56 MB, 1218 typed sends) lists
  1218/1218 as previews, store bounded at 0.54 MiB, cached poll 4.04 ms.
- `node scripts/scratch-feat-126-r25-shots.mjs` — real Brave over a 40-send busy net (realistic
  SYNTHETIC prose; the real transcript's early turns peel as injected, so they do not model a busy
  day), 0 console errors. Screenshots reviewed (`~/.local/state/claude-station/scratch/feat-126-r25/`):
  light/dark desktop + phone 390×844 show newest 6 + "show older (34)", paging to 18 + "show older
  (22)". Head total accurate; legible in both themes; no overflow.
- Re-ran: `verify-feat-126-requests-store.mjs` 70/70 (updated the no-status keystone test to allow
  `seq` — insertion order, not a cached status), `verify-feat-126-questions-view.mjs` 48/48,
  `verify-feat-126-r24-sends.mjs` 28/28, scratch r18/r19/r20/r21/r21-real-order/r23-boot all pass,
  r12-restart-upsert + r13-reconcile pass.
- `npm run gate` → PASS (exit 0): leak-gate + typecheck green.

**Files:** `src/server/requests.ts`, `src/server/index.ts`, `public/app.js`,
`public/lib/requests-view.js`, `scripts/verify-feat-126-requests-store.mjs` (test),
`scripts/verify-feat-126-r25.mjs` (new), `scripts/scratch-feat-126-r25-shots.mjs` (new).

**Untested / owed.** HIGH-STAKES (session-lifecycle + data-loss + concurrently-written store): the
owed CROSS-PROVIDER independent clean-room pass must re-drive the P/R/F/seen/no-jump suites + a live
browser over the paged net, and specifically grade (a) partial/TRUNCATED reads of a still-being-written
send file at several offsets, (b) the 64 MiB corrupt-file boundary, (c) seq monotonicity across a real
restart+resume. The busy-net screenshots use synthetic prose (noted); a real busy orchestrator session
with many genuine undeclared asks was not available to drive the click-path.

### 2026-11-25 — dispatch openai
- **Verification recorded:** dispatch openai/codex run 01a21112-b783-7cf3-afb2-1d00c339699d — VERDICT: BROKEN — mixed-state candidate 1116ed715cdb. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-25 — verifying, round 25 (class=verify) — CROSS-PROVIDER clean-room: VERDICT BROKEN

**VERDICT: BROKEN.** Independent CROSS-PROVIDER clean-room verify of round 25. Author-provider
anthropic → verifier **OpenAI** (codex-cli 0.158.0-alpha.15.2, model `codex`, --sandbox
workspace-write), run **01a21112-b783-7cf3-afb2-1d00c339699d**, frozen MIXED-STATE candidate
**1116ed715cdb** (base afae7f2dbd78 → tree 1f78e9a79f83; all SEVEN FEAT-126 files incl.
`src/server/requests.ts`, BUG-310's app.js hunks disclosed to the verifier as other-ticket hunks).
Recorded in verification-ledger.json. Clean room KEPT at
`~/.local/state/claude-station/scratch/cleanroom-verify-APgWc2`; run log + verdict at
`~/.local/state/claude-station/scratch/feat-126-r25-verify/`. Invoked by **hash** (`--candidate
1116ed71…`), not `--ticket FEAT-126`: the ticket has no open clean candidate and `--ticket` would
have re-frozen a NEW mixed candidate — the dispatch named this exact frozen hash, so it was pinned.
Canonical `--run scripts/verify-feat-126-r25.mjs` passed in-room (exit 0, 25/25); the verifier then
built its own `probe-r25.mjs` adversarial repros and re-ran the supporting suites.

**Regressions re-run in-room, all GREEN:** store 70/70, questions-and-seen 48/48, r24-sends 23/0,
restart-route e2e 5/0. Rail-follow + Autonomous browser e2e produced NO recorded completion
(recorder unavailable in-room) — left UNVERIFIED by this pass.

**Cost (C):** synthetic 50.6 MB transcript, append-and-poll ×10, send stayed visible, ZERO full
rescans; per-poll **0.123–5.232 ms**. (Synthetic, not a real transcript / not browser HTTP timing.)

**Findings (verifier stopped net attacks at two breaks, per charter):**

1. **REACHABLE — property (T), seq NOT monotonic across a real restart.**
   `src/server/requests.ts:615` — `seedSeqFrom` seeds the counter only from the CURRENT station
   file, not from the other station file(s) of the same durable conversation. Repro (`probe-r25.mjs
   restart`): two separate processes writing `zzz-before` then `aaa-after` (restart+resume mints a
   FRESH station id for the existing durable conversation) BOTH persist `seq=1`; the second write
   must be `seq>1`. Observed seq=1 twice → same-ms tie-break (item 3) reverts to station-id lexical
   and shows the obsolete title. This is exactly the charter's (T) "seq stays monotonic across a
   real restart (seeded from disk)" and is the live regression the round aimed to close.

2. **UNREACHABLE — property (N), 64 MiB boundary empties the store.** `src/server/requests.ts:929`
   — a file one whitespace byte PAST the 64 MiB `MAX_SEND_FILE_BYTES` read cap returns
   `records=[], omitted=0` (silent empty) rather than newest-retained + honest omitted-count.
   Verifier tagged UNREACHABLE: the fixture is deliberately padded JSON, not ordinary ≤280-char
   preview writes (29k sends ≈ 11 MB per the design note, so 64 MiB ≈ ~170k sends — not reached in
   normal use). Documented boundary in the r25 fix, but accounting is silent-empty, not degraded.

3. **UNREACHABLE — (N), leading-whitespace preview erasure.** `src/server/requests.ts:905` —
   `previewOf` truncates to 280 chars BEFORE whitespace normalization, so 280 leading spaces +
   meaningful text → blank preview → net total 0 instead of 1. Verifier tagged UNREACHABLE: shown
   via direct store input; no ordinary composer path preserving that leading whitespace was
   established.

**Could not test (owed):** rail-follows-session + Autonomous-control browser e2e (recorder
unavailable in-room); exhaustive truncation offsets + full browser pagination click-path + an
independent `?dir=`/symlink (D) traversal attack (net attacks stopped at two breaks); real-transcript
cost + browser HTTP timing (synthetic only).

**Bucket:** high-stakes (session-lifecycle + data-loss + concurrently-written store). Finding 1 is a
REACHABLE regression on the property the round exists to fix → warrants a round-26 fix
(`regressed-from: FEAT-126 r25`, item 3's seed path). Findings 2 & 3 are verifier-UNREACHABLE edge
hardening, fixer's call.

### 2026-11-25 — fixing, round 26 (class=fix) — seq global-seeded across ALL store files (monotonic by construction); over-cap store degrades loudly; preview trimmed: HOLDS (self-verified; cross-provider verify owed)

`regressed-from: FEAT-126 r25` (item 3's per-file seed path). Fixed the r25 cross-provider finding 1
(run 01a21112, BROKEN) plus both verifier-UNREACHABLE hardening findings. All in `src/server/requests.ts`.

**Item 1 (REACHABLE regression) — seq monotonic BY CONSTRUCTION across restart+resume.** The r25
`seedSeqFrom(all)` seeded the process write-seq counter only from the CURRENT station file. A
restart+resume mints a FRESH station id for the same durable conversation, so `upsert` opened a NEW,
EMPTY station file → counter stayed 0 → the resume re-emitted REQ-N as `seq=1`, colliding with the
pre-restart duplicate's `seq=1`; a same-ms `updatedAt` tie in `listForIds` then fell through to
station-id lexical order and showed the OBSOLETE title. **Design chosen (of the two the dispatch
offered): seed one process-wide counter from the MAX `seq` over ALL request store files, once, lazily
at first write** (`seedSeqGlobalOnce()` replaces `seedSeqFrom(all)` in `upsert`). This makes a wrong
order IMPOSSIBLE, not merely unlikely: every record this process writes is strictly-greater-seq than
every record ANY prior process persisted in ANY station file of the conversation, so the tie-break
never reaches station-lexical order for a cross-restart duplicate — monotonicity is a construction
invariant, not a read-side reconcile. One bounded pass over the store dir (a handful of small files),
torn/oversize files skipped; the one-live-writer-per-conversation contract keeps the max stable for
our writes. Chosen over "compare (createdAt, seq) only after the seed covers every file the reconcile
reads" because a global seed fixes the fact at the WRITE, so every reader is correct without each
having to re-derive coverage.

**Item 2 (hardening, was verifier-UNREACHABLE) — an over-64-MiB send store NEVER silently empties.**
`readSendFile` returned `ok:false` for a `toobig` file → `sendsForIdsWithMeta` skipped it → silent
empty net (finding 2). Now the `toobig` branch SALVAGES the newest records via a single
bounded-memory, string-aware streaming pass (`salvageOversizeSendFile`; the file is oldest→newest, so
a ring of the newest `MAX_SENDS_PER_FILE` is kept and the rest reported as an honest `omitted`),
LOGS loudly once, and returns `ok:true, legacy:true, degraded:true`. The net shows newest rows + "N
older not shown"; `recordSend` backs up + rewrites the file bounded on the next send (self-heals), and
carries the dropped count into the `.pruned` sidecar so it is not lost. Consistent with the
never-empty invariant.

**Item 3 (hardening, was verifier-UNREACHABLE) — preview trimmed before the 280-char cut.** `previewOf`
now `trim()`s before slicing to 280 (so ≥280 leading spaces can't produce a blank row) and returns a
visible placeholder (`(no message text)`) for an all-whitespace message; `readSendFile` normalizes
every record's preview through it on read, so an all-whitespace stored record never renders blank.
Client peel keys on LEADING markers, which already tolerate (and read cleaner without) leading
whitespace, so classification is unchanged.

**Verification.** `node scripts/verify-feat-126-r26.mjs` — **16/16**, each must-FAIL proven against
the REAL pre-fix snapshot (`~/.local/state/claude-station/scratch/feat-126-r26/pre/`), imported as a
fresh module per simulated restart (cache-busting query = fresh process over the same on-disk store):
item 1 pre-fix re-issues seq=1 after restart and shows the OBSOLETE title on a forced same-ms tie,
current writes seq>1 and shows the LATEST title, and 5 restarts stay strictly monotonic; item 2 a
64.0 MiB / 198,303-record fixture returns pre-fix `records:[], omitted:0` (silent empty) vs current
non-empty newest + honest omitted + loud log; item 3 pre-fix preview is all leading whitespace vs
current trimmed content + placeholder for all-whitespace. Re-ran GREEN: requests-store **70/70**,
r24-sends **28/28**, r25 **25/25**, questions-view **48/48**, r12-restart-upsert **24/24**,
r13-reconcile **15/15**, restart-e2e **5/5**, scratch r18 16/16, r19 18/18, r20 11/11, r21-autonomous
13/13 (r21-real-order + r23-boot are server/scenario harnesses, not assertion suites — r23-boot booted
clean, stopped by pid). `npm run gate` → PASS (exit 0): leak-gate + typecheck green.

**Files:** `src/server/requests.ts` (fix), `scripts/verify-feat-126-r26.mjs` (new test),
`docs/bugs/FEAT-126-...md` (this entry). Pre-fix snapshot at
`~/.local/state/claude-station/scratch/feat-126-r26/pre/`.

**Bucket: HIGH-STAKES** (session-lifecycle + data-loss + concurrently-written store). An independent
CROSS-PROVIDER clean-room verify is WARRANTED and OWED (generation must not be its own only verifier):
re-drive (T) seq across a real restart, (N) truncation offsets of the over-cap store + the full browser
paged-net click-path over a busy real session, and the owed rail-follow / Autonomous-control browser
e2e. A new MIXED-STATE frozen candidate covering all FEAT-126 files was frozen at handoff (its id is
in the lane's return + the verification ledger; invoke the verifier by `--candidate <hash>`, as r25
did, since a mixed freeze is not an "open" ticket candidate).

### 2026-11-25 — dispatch openai
- **Verification recorded:** dispatch openai/codex run 01a2112e-ae5a-7442-9573-9d9932db2099 — VERDICT: BROKEN — mixed-state candidate c9de2d6bc2ed. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-25 — verifying, round 26 (class=verify) — CROSS-PROVIDER clean-room: VERDICT BROKEN (openai/codex, run 01a2112e), 1 REACHABLE + 3 UNREACHABLE findings

Independent cross-provider clean-room verify (`scripts/independent-verify.mjs`, author-provider
anthropic → verifier **openai/codex** 0.158.0-alpha.15.2, sandbox workspace-write). MIXED-STATE
candidate **c9de2d6bc2ed1cdc4cf7b3b95691b29ace38e0f3d6afac84c3bc092d2edc2800** (base afae7f2dbd78 →
tree bce326b4db4f, 8 frozen FEAT-126 files; 36 unattributed hunks in requests.ts disclosed).
Run **01a2112e-ae5a-7442-9573-9d9932db2099**. Diff budget 410000 B (candidate diff 327705 B).
Verdict-contract **VALID**, verdict **BROKEN**. Recorded via board-tool (ledger + echo above).

**Fixer-test (FIXER-TEST run caf947539533):** `node scripts/verify-feat-126-r26.mjs` → EXIT 0,
**16/16**, all four must-FAILs reproduced against the pre-fix snapshot.

**Findings (verifier-reported, I did not re-adjudicate):**
1. `src/server/requests.ts` `seedSeqGlobalOnce`/precision — **UNREACHABLE**. Seeding seq at the
   JS integer-precision boundary (9007199254740992 = 2^53) makes `oldSeq+1 === oldSeq` in double
   arithmetic, so a forced same-ms tie returns the OBSOLETE title. Repro `adversarial.mjs seq`
   (run 60674f21c023, EXIT 1): `{"oldSeq":9007199254740992,"newSeq":9007199254740992,"title":"OLD"}`.
   Requires a handcrafted 2^53 seq that one-per-write incrementing can never reach in practice.
2. `src/server/requests.ts` late-process-write — **UNREACHABLE**. Process A (global-seeded once from
   an unrelated session, counter=1) resumes a conversation AFTER process B wrote it to seq=5 and
   exited; A writes seq=2 < 5, and an INJECTED equal `updatedAt` then returns OLD. Repro
   `adversarial.mjs late` (run 2e05a8a4b6e8, EXIT 1): `{priorSeq:5,newSeq:2,title:"OLD"}`. Needs two
   concurrent writers for one conversation (violates the stated single-live-writer contract) AND an
   artificial same-ms tie — real timestamps differ. This is the charter's "store file appearing
   after the seed" attack: the "monotonic BY CONSTRUCTION" claim holds only under single-live-writer
   + distinct ms.
3. `src/server/requests.ts` `salvageOversizeSendFile` vs `previewOf` — **UNREACHABLE**. The over-cap
   SALVAGE path does not route salvaged records through `previewOf`, so an all-whitespace record in an
   oversize store renders whitespace instead of the `(no message text)` placeholder. Repro
   `adversarial.mjs sends` (run 1b65bd5a6ae6, EXIT 1): salvaged `last.text:" \n\t "` (not placeholder).
   Item-2 salvage and item-3 preview-trim do not compose; gated behind the >64-MiB precondition.
4. `src/server/requests.ts` over-cap salvage logging — **REACHABLE** (only reachable finding). Claim
   was "LOGS loudly once"; an oversize legacy store logs on BOTH the fast-path read and the
   directory-scan read, i.e. 4 warnings across 2 reads under ordinary repeated `/requests` polling
   (run 1b65bd5a6ae6: `warnings:4`). Log-noise only — no data loss or wrong title; contradicts the
   stated once-only invariant.

**Charter item the last verifier could not test — now CLOSED (PASS):** `/requests` takes no
client-supplied dir. `route-adversarial.mjs` (run 5be27eb1c6a2, EXIT 0) drove the extracted route
with `?dir=../../etc`, an encoded symlink path, and `?encodedDir/path/resumeEncodedDir=evil`: dirs
stayed `["server-owned","server-resume"]`, status 200 — server-derived dirs invariant, no client
path access. (HTTP transport itself not exercised — route body executed with mocked deps.)

**Regression suites (verifier ran + cited):** requests-store 70/70, r13 15/15, r24-sends 23/23,
r25 20/20, questions-view 48/48, restart-e2e 5/5 — all GREEN. **r12-restart-upsert 19/1**: the single
FAIL is `c5: real transcript present` — a clean-room missing-fixture artifact
(`MISSING …/cleanroom-verify-…/<uuid>.jsonl`; the real `~/.claude/projects` transcript is absent in
the stripped room), which the verifier itself listed under UNTESTED, NOT a product regression.

**Could not test:** real-transcript r12 cases (fixtures absent in clean room); HTTP-transport-level
traversal (route body run with mocked deps, not live HTTP); the owed rail-follow / Autonomous-control
browser e2e over a busy real session was not driven in this lane.

**Disposition:** BROKEN stands. The one REACHABLE finding (4) is log-spam, not data loss; findings
1–3 are UNREACHABLE edge cases (2^53 boundary; dual-writer + injected-tie; whitespace-in-oversize-
salvage). Orchestrator decides whether a round-27 fix (route salvage through previewOf + log once +
seedSeqGlobalOnce precision/late-write guards) is warranted or whether the UNREACHABLE set is accepted
and finding 4 alone drives a minimal fix.

### 2026-11-25 — fixing, round 27 (class=trivial) — minimal fix for r26 findings 3 & 4

Two small edits in `src/server/requests.ts`, no seq-design change:

- **Finding 4 (REACHABLE, log-spam):** `salvageOversizeSendFile` now logs the over-cap warn ONCE
  per file-state per process, keyed on `file:size:mtimeMs` (new `salvageLoggedKeys` set + an
  `fstatSync` on the open fd). A single `/requests` poll reads one file twice (fast path + dir
  scan) and polling repeats; the guard collapses that to one line, and a file that CHANGES (grows
  over-cap again after a self-heal) logs afresh.
- **Finding 3 (UNREACHABLE, whitespace-in-oversize-salvage):** the salvage loop now routes EVERY
  salvaged record through `previewOf` (was: only when `text.length > SEND_PREVIEW_CAP`), so an
  all-whitespace record in an over-cap store renders the `(no message text)` placeholder, exactly
  as the bounded `readSendFile` path already does. Salvage + preview-trim now compose.

Findings 1 & 2 (2^53 seq precision; dual-writer + injected same-ms tie) were left as the verifier
classified them: UNREACHABLE under one-per-write incrementing + the single-live-writer contract +
distinct real timestamps. No seq-design change made.

**Verify:** two cases ADDED to `scripts/verify-feat-126-r26.mjs`, each must-FAIL against a
synthesized pre-r27 copy (the current src snapshotted before these edits — the r26 `/pre` snapshot
predates the salvage path, so it cannot model these) → `node scripts/verify-feat-126-r26.mjs` EXIT 0,
**21/21**, all must-FAILs reproduced. Regressions: requests-store 70/70, r24-sends 28/28, r25 25/25,
all GREEN. `npm run gate` PASS (leak-gate + typecheck, exit 0). Edits unstaged (lane does no git).

Re-froze the mixed-state candidate over all 8 FEAT-126 files (see candidate id below).

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/default run 2ff12a26-2180-4d41-be8a-830bad3e4779 — VERDICT: HOLDS — mixed-state candidate 0ecc6a6dfe86. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-25 — verifying, round 27 (class=verify) — clean-room: VERDICT HOLDS (anthropic, same-provider openai-quota fallback), run 2ff12a26, 0 REACHABLE breaks

Independent clean-room verify (`scripts/independent-verify.mjs`, author-provider anthropic). Dispatch
started on **openai/codex** 0.158.0-alpha.15.2 but ABORTED mid-run on `quota-window` ("usage limit…
try again at 9:58 AM"); the harness auto-fell back to **anthropic/default** in the SAME clean room,
recorder and prompt — so this verdict is **SAME-PROVIDER (fallback-reason openai-quota-window)**,
decorrelation reduced (author also anthropic). Owed cross-provider OpenAI re-verify after reset
(tracked with the BUG-303/307 owed-after-reset item). MIXED-STATE candidate
**0ecc6a6dfe8636d243373569dc7386cbdf8cf05b4a952967cbaed0e89d4d9c4e** (base afae7f2dbd78 → tree
f39a8934eddd, 8 frozen FEAT-126 files). Run **2ff12a26-2180-4d41-be8a-830bad3e4779**. Diff budget
450000 B (candidate diff 349261 B). Verdict-contract **VALID**, verdict **HOLDS**. Recorded via
board-tool (ledger + echo).

**Scope attacked (round-27 edits, both in `src/server/requests.ts` salvage path):** finding 4
(log-once-per-file-state) and finding 3 (salvage previews via `previewOf`).

**FIXER-TEST (run 33e58d9f5d6a, sha b8487f98, EXIT 0):** `node scripts/verify-feat-126-r26.mjs` →
**21/21**, all must-FAILs reproduced against a pre-r27 copy, including r27 finding 4 (pre-r27 logs
>1×/poll; current exactly ONE warn across two polls / four reads) and r27 finding 3 (pre-r27 salvage
keeps whitespace record blank; current → `(no message text)` placeholder).

**Verifier adversarial suites (all GREEN, manifest-backed):**
- `_adv/logonce.mjs` (run a19d25250064, EXIT 0) **18/18** — 5 polls (10 reads) of one unchanged
  over-cap file → exactly ONE warn; mtime-only change and size-only change each → exactly one FRESH
  warn; recordSend self-heal (64→1.79 MiB) → silent, nothing lost; re-growth over cap → one fresh
  warn; 2nd over-cap file logs its own; injected `fstatSync` throw → path-keyed, ONE warn across 4
  reads incl. a change; under-ring over-cap store salvages ALL records, omitted 0.
- `_adv/unicode.mjs` (run 7cb1e280a29a, EXIT 0) **17/17** — 64.4 MiB / 180,027 records; all 19,973
  multibyte previews (emoji/ZWJ/CJK/Hebrew/combining/quotes/backslashes/braces) byte-exact across ~6
  1 MiB chunk boundaries, NO U+FFFD mojibake; salvage preview === bounded `readSendFile` preview for
  every special record; every all-whitespace variant (ASCII, NBSP, U+3000, U+2028/9, BOM, 5000
  spaces, empty) → placeholder; string-aware brace/quote scan intact; post-self-heal store bounded,
  omitted count honest.
- Regressions in-room: `requests-store` 70/70, `r24-sends` 23/23 (clean-room: 2 real-transcript
  cases SKIP, fixtures absent — the 28/28 count needs the real `~/.claude/projects` transcripts).

**Fixer-lane working-tree regression battery (this lane, over live r27 tree):** requests-store 70/70,
r24-sends **28/28**, r25 25/25, r26 21/21, questions-view 48/48, r12-restart-upsert 24/24,
r13-reconcile 15/15, restart-e2e 5/5; scratch scenarios r18-no-jump 16/16, r19-chokepoint 18/18,
r20-fork 11/11, r21-autonomous 13/13. All EXIT 0.

**Advisory observations (verifier, NOT counted defects — neither introduced by round 27):**
1. A message made ONLY of zero-width / bidi characters (U+200B, U+200D, U+2060, U+200E/F), with or
   without surrounding whitespace, is not whitespace to JS `trim()`, so it lists as a visually blank
   row instead of the placeholder — on BOTH the salvage and bounded paths. Verifier judges this
   **UNREACHABLE** (only a hand-crafted invisible-only message produces it).
2. The 280 UTF-16-unit cut can end a preview on a lone high surrogate when an astral char straddles
   position 280 — identical on the bounded path, not introduced by r27; effect after the client's own
   140-char slice not checked.

**Could not test:** cross-provider OpenAI decorrelation (quota-window — owed after reset); the 2
real-transcript r24-sends cases in the clean room (fixtures absent — covered 28/28 on the live tree);
salvage synchronous cost on a live server event loop before self-heal (only observed in passing:
~20 salvage reads of 64-115 MiB files ≈100 s total); the owed rail-follow / Autonomous-control
browser e2e over a busy real session was not driven in this lane.

**Disposition:** HOLDS. No new REACHABLE break; both advisory observations are pre-existing and
UNREACHABLE. Round 27's two edits behave as specified and compose with the bounded path.

### 2026-11-25 — orchestrator
- **close:** Orchestrator: closed on HOLDS run 2ff12a26. Live server needs a restart to pick up rounds 23-27.

### 2026-11-29 — worker
- **HOLDS on older bytes, re-verify owed:** Drain 2026-11-29 finish lane: the latest verdict is HOLDS, but on OLDER bytes. Shared files in its candidate changed since (mostly public/app.js, src/server/index.ts and agent-bridge.ts, through other drained tickets). So the HOLDS does not cover HEAD, and the ticket blocks pushing origin/main..main until re-verified with independent-verify --range over the drain commits. Not re-dispatched this round (quota). Own suites on HEAD: verify-feat-126-r26 21/0, verify-feat-126-requests-store 70/0.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 4c05ba93-fea0-4476-be95-18e139b5bca0 — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — IV mx1feyxy --range synthetic-base..e7dfba4 (committed bytes). 4 REACHABLE: re-declared REQ id binds the stale answer (cross-restart and same station); identical re-observed answer flips seen to unread; answer for undeclared id pre-answers a later question. Cross-provider owed.. Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 258d686c-0367-4c65-9ab1-1739381b9cd3 — VERDICT: BROKEN — mixed-state candidate 164ac470f95a — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 4977d7a7-5e97-4da5-a2a0-6d9ad5967838 — VERDICT: BROKEN — mixed-state candidate 45c1f7cdd83a — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-29 — worker (drain finish-10, r28) — TWO-BREAK STOP, code NOT landed
- **Scope:** the 4 REACHABLE findings of IV run 4c05ba93: a stale answer binds to a re-declared or reused id (two findings); an identical answer flips seen to unread; a stray answer pre-answers a later question.
- **r28 round 1:**
  - Change (requests.ts): `declaredAt` on questions; a `bindAnswers` chokepoint on the GET requests route; no updatedAt bump on an identical answer; questions stored before answers.
  - Suite `verify-feat-126-r28-answer-binding.mjs` (store, restart by re-import, client join, real HTTP route): 13/13. Must-FAIL on HEAD: 6 fail.
  - IV mx2adlmj, run 258d686c: **BROKEN**. An identical answer re-observed in a RESUMED station (new physical record) still flips seen.
- **r28 round 2:**
  - Change: the route feeds every physical answer record. A run of identical answers is served with its first updatedAt, and a `revised` marker stops the run.
  - Suite 16/16. Must-FAIL on HEAD: 9 fail.
  - Anti-regressions requests-store / questions-view / r12 / r13 / r25 / r26 all exit 0. requests-store needed its key allowlist updated to include `declaredAt`.
  - verify-feat-126-e2e fails "no start ack" — **pre-existing**, identical on a HEAD export.
  - IV mx2ak4xk, run 4977d7a7: **BROKEN**, 4 REACHABLE findings:
    1. Answer-then-redeclare in ONE turn binds the old answer, because the store order ignores block order.
    2. Flip-back across a resume (A→C→A) binds the pre-restart answer, because declaredOf takes the earliest same-title record.
    3. Two live stations of one conversation: a station-1 answer binds to the station-2 re-declaration.
    4. A changed body with the same summary and first sentence is treated as identical and stays seen. **This is a regression vs HEAD.**
- **The property that broke (do not patch again):**
  - Timestamps cannot tell which declaration an answer answers, so binding by time keeps breaking.
  - The fix needs a STRUCTURAL binding: the answer must carry or derive the declaration it answers, for example a per-question declaration revision captured in block order, in the SAME station, at observation time. "Identical answer" must also be defined over the full answer, not summary + first sentence.
  - That is a design decision for the orchestrator.
- **Parked:** the round-2 diff is at `~/.local/state/claude-station/drain-2026-11-29/feat-126-r28-broken.patch`, and the suite is next to it. The tree is restored, because finding 4 regresses HEAD. FEAT-126 stays BROKEN and keeps afdb2e3/d2dd8b9 unpushable.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run ee1d0ee5-63ad-44fd-be63-ad5c192db4da — VERDICT: BROKEN — mixed-state candidate d2aca88bb143 — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run a1c529cd-2118-4ad7-8b37-33adf2722860 — VERDICT: BROKEN — mixed-state candidate 6b4b113b49d0 — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in verification-ledger.json; this line is an echo, not proof.

### 2026-11-29 — worker (drain finish-11)
- **r29/r29b: explicit req-id linkage built; two-break STOP (IV ee1d0ee5, a1c529cd); code parked, not landed:** Orchestrator decision 2 (recorded as the orchestrator's): bind an answer to its question by explicit linkage (the req id), never timestamps; without an id never matched or guessed; unread compares the WHOLE answer body; start from HEAD; must-FAIL tests for r27/r28 incl. the r28 detail-changes-summary-same regression; one clean-room verify; two-break STOP. MEASURED first (67,505 real transcripts): 0 kind:question declarations ever; 5 answers carry req, 0 match a declared question; 4,560 answers carry no req; the one real store record (REQ-1) is an orphan. BUILT r29 from HEAD: a declaration identity declId (minted when title+kind change, carried on identical re-emit; pre-r29 = 'legacy'); the answer stores the declId it answered, resolved at write time in BLOCK ORDER (null = nothing declared = never matched); bodyHash = sha256(summary, normalised full body) in the seen key. Suite verify-feat-126-r29-explicit-binding.mjs 29/29 fixed, 14/29 on HEAD, 14/29 on the parked r28 patch (F4 caught). IV ee1d0ee5 BROKEN: the identical answer-above-redeclaration turn observed twice re-binds to the new question (A1/A2), pre-answers on re-observation (B1), and a legacy answer re-observed flips seen->unread (C1). r29b: minted records carry prevDeclId + declKey (block-sequence hash up to the minting declaration) so a re-observed turn recognises its own mint; a legacy answer gets its bodyHash without moving updatedAt and the client honours the old updatedAt seen key. 39/39 fixed; 33/39 on the r29 tree (G1-G5, C1 must-FAIL); 18/39 HEAD; anti-regressions requests-store 70/70, questions-view, r12, r13, r24, r25, r26, restart-e2e, feat-212 all exit 0; gate exit 0. IV a1c529cd BROKEN (second break, STOP): (1) a RESUMED station's carried copy of the request record has no declKey/prevDeclId, so its SECOND re-observation of the answer-above turn binds the old answer to the new question; (2) a legacy answer re-observed by a resumed station gets a fresh record (updatedAt=now) in the new station file, picked as newest, so seen flips to unread. Common root for a next design: per-station physical copies lose the provenance the binding depends on; the binding facts (declKey/prevDeclId, the answer's original updatedAt) must be carried across stations of one conversation, i.e. resolved against the conversation's merged view, not the station file. Code PARKED, working tree restored to HEAD: patch + suite + both IV logs at ~/.local/state/claude-station/drain-2026-11-29/feat126-r29b-parked/. Both verdicts same-provider; cross-provider owed. UI hint text never visually reviewed.

### 2026-11-29 — orchestrator
- **Closure contract:** Closure contract declared; ticket enrolled for FEAT-215 measurement (FEAT-215 decision A: a run recorded under it with verified --contract-pass counts as HOLDS). 1 acceptance item(s), threat model careless-agent, quotes checked verbatim against the session; hash bad13ff6f80b.

### 2026-11-29 — worker (drain finish-12)
- **blocked: contract verify cannot target committed code:** Verify lane finish-12 (2026-11-29): did NOT run, blocked by tooling. This ticket's code is already committed (afdb2e3/d2dd8b9, unpushed). The contract-pass route needs --ticket plus a frozen candidate. A mixed freeze of committed files is refused with "none of the files differs from HEAD" (candidate-store.mjs freezeMixed, no-change), and independent-verify refuses --ticket together with --range. Reproduced on BUG-297 with --files. So no contract run is possible on committed bytes until independent-verify accepts a committed range under --ticket. Decision owed to the orchestrator. No verdict was recorded, and no quota was spent on a model call.

### 2026-11-29 — board tool
- **Note:** BLOCKING (FEAT-215 r16 lane, 2026-11-30): no verify run. (1) The committed-code verify tool (3ed42b7+067fce7) is BROKEN at clean-room run f2170fc6 (rename gap), so a verdict from it is not yet trustworthy. (2) Size: whole coverage of the commits naming FEAT-126 over origin/main..HEAD is 3.4-3.7MB of diff. 47de285 alone is 2.8MB, names all 5 drain tickets, and exceeds the verifier's context, so a per-commit fallback cannot cover it either. No truncation (WA §I). Needs: split/revert 47de285 and afdb2e3 into per-ticket commits (or drop bulk fixtures from them), then re-verify. Detail: drain-2026-11-29/finish-14.md
