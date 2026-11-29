```orchard-ticket
{
  "id": "BUG-302",
  "type": "bug",
  "title": "A message sent on reconnect is delivered and queued again",
  "summary": "A message typed while the tab is not driving the session goes as a resume start. Into an idle running bridge the server delivers it, then acks busy:true (caused by that message), so the client reads it as not delivered and moves it into the outbox, which sends it again at the next pause.",
  "impact_if_we_wait": "Every send from a tab that had lost its socket can reach the model twice, the second copy captioned as queued. It is most frequent on a phone, whose socket drops whenever the screen sleeps. The model answers the same message twice and the user's turn is spent.",
  "current_need": "Make delivery idempotent by message identity: the outbox must never hand over a message whose identity is already in the session, whatever client path queued it, and the reattach ack must say the prompt was delivered.",
  "severity": "high",
  "area": "composer / outbox / reattach",
  "reported": "2026-11-20",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A prompt-bearing start that reattaches to an idle running session is delivered exactly once; no outbox row is made for it.",
    "An outbox row carrying the identity of a message the session already holds is settled as delivered and never handed over, whatever path queued it.",
    "Two tabs on one session, a reconnect mid-turn, and a dropped ack then reconnect each deliver a message exactly once and lose none.",
    "A message that genuinely was not delivered (a start into a busy session) is still queued and still delivered once.",
    "An edited queued row is treated as a new message and is delivered.",
    "A must-FAIL proof against the pre-fix code reproduces the double delivery."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "BUG-278",
      "relation": "see_also"
    },
    {
      "id": "BUG-265",
      "relation": "see_also"
    },
    {
      "id": "BUG-191",
      "relation": "see_also"
    },
    {
      "id": "BUG-301",
      "relation": "see_also"
    },
    {
      "id": "BUG-217",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": "claude-opus-5",
      "run_id": "daf8d9c6-3ba0-48f6-ac50-bd9bfa53336d",
      "verdict": "holds",
      "verdict_on": "2026-11-20",
      "recorded_at": "2026-11-20T15:41:03.606Z",
      "author": "verify lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "a284329491acc4917e332c693c101464b2164e0b5527f48fb8669bab665beede",
      "verify_mode": "mixed-state",
      "note": "Clean-room HOLDS (same provider, OpenAI quota). Residuals: multi-row batch handed over under a server-minted uuid (no harm found); BUG-265 composer-restore fresh-uuid path not driven."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "c9c9dee3-960d-48b9-9b2a-a3d83d41c78c",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T05:59:33.841Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "IV mx1feywm on committed bytes: editOutboxRow strips the row uuid, so a later create with the same uuid under a fresh nonce makes a 2nd row and both edited and original text deliver. Reach depends on a client fresh-nonce requeue (not traced). Cross-provider owed."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "75452630-f6fa-417c-9f87-50036535e027",
      "verdict": "holds",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T20:19:49.386Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "0fcc46f52e9cde997b18d5f0c06f60d35a84210ebd5ae384627eae51cd1e73d7",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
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

# BUG-302 — A message sent on reconnect is delivered and queued again

## User report (verbatim)

> sometimes, when i enter message, it gets submitted, but also put in composer, then 1st message ai replies, turn gets freed and composer sends it the second time. meaning for some reason it schedules same msg twice

The user's guess: maybe the same tab open on two devices.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-20 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-20 — worker (fix lane r1)
- **diagnosed + fixed:** **Hypotheses.** H1 (a prompt-bearing idle-reattach start is delivered by running.send() BEFORE the ack, the ack says busy:true without promptDelivered, the client moves the delivered text into the server outbox, which delivers it again at the pause) HOLDS. Real transcripts: 7 occurrences, 2026-11-11..2026-11-19, none before 2026-10-29; each duplicate outbox row was created -8 ms..+900 ms from the direct delivery by the SAME device (phone x5, desktop x2). H2 (two devices/tabs) and H3 refuted; BUG-301 not causal. regressed-from: BUG-278 r14 (5b71418, reattach path sends before ack). Browser trigger reproduced: another device drives an idle session, a tab opens it on a slow link and presses Enter before its own promptless join lands.
  **Fix (one owner of "delivered" = the session record, keyed by a client message id).** public/app.js passes the minted uuid on every path that moves a send into the outbox (refused send, unconfirmed send/start, retryable refusal, live-elsewhere, reattach-busy). src/server/outbox.ts stores the uuid, keeps ONE row per identity at create, strips it on edit (an edited row is a new message), and at the pump chokepoint settles a row whose identity the session already holds as delivered (via already-delivered) instead of sending it. src/server/index.ts: reattach ack reports promptDelivered:true (+ uuid echo if reminted); holdsMessage = live bridge handed-over ids, else transcript. src/server/agent-bridge.ts: holdsSendUuid() counts only ids actually HANDED OVER (#reservedUnsent excludes ids reserved but refused by gate/broker).
  **Verification.** scripts/verify-bug-302-double-delivery.mjs (brave headless, scratch server + isolated CLAUDE_STATION_DATA, proxy for slow link / socket kill / dropped ack): fixed tree 22/22; --broken (fix removed) 18/22, 4 FAIL (L1 delivered twice; L5 two rows per identity, held row resent, not settled) = must-FAIL. Anti-regressions: BUG-301 foreign-frames 20/20; BUG-278 resume-uuid 24/24 and its --broken still FAILs; BUG-191 adopt-window 39/39. Found+fixed during the lane: my first chokepoint read a gate/broker-REFUSED send as held (BUG-191 B1/B3 rows retired with 0 deliveries = LOSS) -> #reservedUnsent fix; one later full BUG-191 run showed B1/B3 failing once under concurrent load, an isolated and a full quiet re-run were clean, HEAD baseline B1/B3 clean (noted as load-sensitive). npm run gate exit 0.
  **Residual.** Composer-restore paths (rollBackPendingStart/Send, BUG-265) re-send with a fresh uuid, so they are not identity-deduped. **Observation (not BUG-302):** after a socket cut during a queued send a tab can be live while the stale "connection dropped" bar still hides the composer (state.dropped not cleared); the harness clicks Reconnect and prints a NOTE (2x in the fixed run).
  Pickup: service restart (server files) + browser reload (app.js). High-stakes (delivery/session lifecycle): independent verify run.

### 2026-11-20 — verify lane
- **Verification recorded:** dispatch anthropic/claude-opus-5 run daf8d9c6-3ba0-48f6-ac50-bd9bfa53336d — VERDICT: HOLDS — mixed-state candidate a284329491ac — Clean-room HOLDS (same provider, OpenAI quota). Residuals: multi-row batch handed over under a server-minted uuid (no harm found); BUG-265 composer-restore fresh-uuid path not driven.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-20 — worker (fix lane r1)
- **verified:** Independent clean-room verify run daf8d9c6-3ba0-48f6-ac50-bd9bfa53336d: HOLDS (anthropic claude-opus-5; OpenAI quota exhausted so decorrelation reduced). Its noted gaps: a coalesced multi-row batch is handed over under a server-minted uuid so the session never holds those rows identities (no harm found); browser-side co-driving and the BUG-265 composer-restore fresh-uuid residual were covered only by the fixer browser legs. BUG-217 full suite: 70/77, the 7 FAILs (A, D3, P8D and dependents) also FAIL on a HEAD export, so pre-existing and not caused by this change.

### 2026-11-20 — worker (commit lane)
- **Note:** NOT committed: the tree fails alone. I split BUG-302's hunks onto HEAD 4484080 in a scratch worktree, with no FEAT-197 or BUG-159 lines. That covers app.js (the uuid hand-on, 13 hunks), outbox.ts (uuid field, holdsMessage wiring, one-row-per-identity, edit strips the identity, the pump chokepoint, handOver uuid), index.ts (body.uuid, handOver uuid on bridge/gated/resume, the holdsMessage wiring, the reattach ack's promptDelivered) and agent-bridge.ts (#reservedUnsent, holdsSendUuid). I also included the verify-bug-302 and bug-278 scripts. One line needed adapting: the FEAT-197-mixed editOutboxRow line became `const { uuid: _id, ...rest } = row`. `npm run gate` exit 0. verify-bug-302-double-delivery: 19/22, EXIT 1. Failing checks: L1 "reaches the model exactly once" (deliveries:[]: another device drives the session, so HEAD's server refuses this tab live-elsewhere and the row goes failed); L3 PRECONDITION; L5 "settled delivered" (the row stays queued, likely behind L1's failed row in the same session). L1's premise needs FEAT-197's multi-client join (uncommitted). Decision for the orchestrator: land FEAT-197 first, then commit 301 and 302 on top. Working tree untouched.

### 2026-11-29 — worker
- **HOLDS on older bytes, re-verify owed:** Drain 2026-11-29 finish lane: the latest verdict is HOLDS, but on OLDER bytes. Shared files in its candidate changed since (mostly public/app.js, src/server/index.ts and agent-bridge.ts, through other drained tickets). So the HOLDS does not cover HEAD, and the ticket blocks pushing origin/main..main until re-verified with independent-verify --range over the drain commits. Not re-dispatched this round (quota). Own suite on HEAD: verify-bug-302-double-delivery 22/0.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run c9c9dee3-960d-48b9-9b2a-a3d83d41c78c — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — IV mx1feywm on committed bytes: editOutboxRow strips the row uuid, so a later create with the same uuid under a fresh nonce makes a 2nd row and both edited and original text deliver. Reach depends on a client fresh-nonce requeue (not traced). Cross-provider owed.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 75452630-f6fa-417c-9f87-50036535e027 — VERDICT: HOLDS — mixed-state candidate 0fcc46f52e9c — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (drain finish-10, r3)
- **Fix (r3):** closes IV run c9c9dee3. `editOutboxRow` dropped the row's message uuid, so a replay of the PRE-EDIT send under a fresh nonce (another tab, a requeue) made a second row. For a queued-only send this delivered the words the user had edited away. The holds-message chokepoint cannot catch that case, because the session never held them.
  - In `src/server/outbox.ts`, an edit now records the old identity in `row.retiredUuids`.
  - The one-row-per-identity check in `createOutboxRow` also matches retired identities and returns the edited row.
- **Test:** `scripts/verify-bug-302-double-delivery.mjs` gained leg L5r3: queue a send, edit it, replay the pre-edit identity, then check the edited row comes back and the pre-edit words are delivered 0 times. Full suite **25/25** on the fixed tree.
  - Harness fix in the same file: a `fatal:false, advisory:true` error frame (the memory-unify ENOENT) is no longer read as a start refusal. It had failed L6 once as a flake; L6 alone passed 5/5.
- **Must-FAIL:** on a HEAD export, `--only=L5` fails 2 of the 3 L5r3 checks. The replay created a new row and delivered `{editedDeliveries:1, preEditDeliveries:1}`.
- **IV:** mx2a43x1-d11e1b93, run 75452630, **HOLDS** (same-provider; OpenAI quota exhausted). Adversarial: edit-replay across restart and compaction. Not tested by the IV:
  - browser client replay paths;
  - discard-then-replay of a retired identity (folds into the discarded row, which is not sent);
  - a two-process race.
- **Risk bucket:** data-loss / delivery. A cross-provider verify is owed.
