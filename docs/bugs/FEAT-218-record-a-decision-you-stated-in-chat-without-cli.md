```orchard-ticket
{
  "id": "FEAT-218",
  "type": "feature",
  "title": "Record a decision you stated in chat without clicking the card",
  "summary": "When you answer a Decide card in chat (\"215 yes\"), you still have to click the card, because only the user-gated answer route writes answers. You asked for a decision stated in chat to land with no further input, while an agent still cannot decide on its own, and for the answer to link back to your message.",
  "impact_if_we_wait": "Every decision made in chat costs a second click on the card, and decisions stated in chat but not clicked stay open on the rail.",
  "current_need": "Blocked on BUG-258: the transcript-quote check this was planned on is forgeable three ways, so it needs the server to stamp each message the user types.",
  "severity": "medium",
  "area": "decisions",
  "reported": "2026-11-29",
  "reported_by": "agent",
  "owner": "agent",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A decision stated in chat (\"215 yes\") lands as the user's answer with no click, through the one answer writer.",
    "Refused (must-FAIL): a forged quote, a tool-result quote, a briefing quote, an agent-authored prompt, an option the quote does not name.",
    "The answer's provenance is a reference (session, message, quoted span) that opens the session, scrolls to the message and highlights the span, in both themes."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "BUG-258",
      "relation": "depends_on"
    },
    {
      "id": "FEAT-184",
      "relation": "see_also"
    },
    {
      "id": "FEAT-215",
      "relation": "see_also"
    },
    {
      "id": "FEAT-164",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1gdohk-017a2dc8",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T06:28:46.732Z",
      "author": "worker (FEAT-218 build r2)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI unavailable",
      "note": "r1 (34137aa): resolver accepted 16/18 negated/conditional/question non-answers; fixed in r2 (5163fb2)"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1gkphf-86739890",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T06:33:35.498Z",
      "author": "worker (FEAT-218 build r3)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI unavailable",
      "note": "r2 clean-room: 18/18 non-answers placed AFTER , . ; or newline accepted (conditions, retractions, questions without ?, contradictions); r2 read only up to the first punctuation. Fixed in r3."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1gsgwk-44d6ede0",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T06:39:43.258Z",
      "author": "worker (FEAT-218 build r4)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI unavailable",
      "note": "r3 clean-room: 13/16 mishandled — numbers parsed as tickets ('215 yes 2 caveats'), 'recommendation please', non-ASCII hedges, '> ' quotes. Fixed in r4."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1gzsd0-db6dccae",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T06:43:24.730Z",
      "author": "worker (FEAT-218 build r5)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI unavailable",
      "note": "r4 clean-room: a queued batch (one delivered uuid, one ledger row per queued message) was graded row-by-row, so a retraction in a later row was ignored. Fixed in r5."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1h42y7-9b471658",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T06:48:41.625Z",
      "author": "worker (FEAT-218 build r6)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI unavailable",
      "note": "r5 clean-room: queued rows ledgered at delivery time, so a recommendation changed while queued flipped 'yes' to B (fixed r6); uncommitted-decision mtime fallback refuses clean answers after any ticket touch (availability, declared)."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1havkd-eaa6838d",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T06:54:31.205Z",
      "author": "worker (FEAT-218 build r7)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI unavailable",
      "note": "r6 clean-room: a retraction in the user's next message was ignored; a two-ticket message landed only the first. Both fixed in r7."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1nc90u-d0e1e379",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T09:41:34.666Z",
      "author": "worker (FEAT-218 build r8)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI unavailable",
      "note": "r8 strict grammar BROKEN on the grammar itself: \"215 hold\" records B (keywords derived from any label word, not card-declared); \"215 yes\" then \"no wait, 215b\" records A (215b not seen as naming 215). Lane stopped per rescope, no patch."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1nmkvv-f6ae8576",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T09:50:47.141Z",
      "author": "worker (FEAT-218 build r9)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI unavailable",
      "note": "r9 grammar HELD (14 variants incl. unicode/zero-width). BROKEN elsewhere: bare-number ticket resolved at call time (records BUG-215 after FEAT-215 answered or asked); superseded uses ledger order not typing time. E2E not run: room had no node_modules."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1nxiis-8edc2e89",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T09:57:17.636Z",
      "author": "worker (FEAT-218 build r9b)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI unavailable",
      "note": "r9b BROKEN on the grammar (yes semantics): recommendation changed by a branch commit before typing, merged after; decisionEstablishedAt dates it by commit time, so \"215 yes\" typed under A recorded B. Lane stopped per charter, no patch."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1o7txh-3fd24338",
      "verdict": "holds",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T10:05:53.581Z",
      "author": "worker (FEAT-218 build r10)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "OpenAI unavailable",
      "note": "r10 letters-only HOLDS: live scratch server, HTTP + verb, 16 refusals (yes, hold, punctuation, zero-width, Cyrillic letter, two tickets, non-ledger uuid, second answer, relabelled-after-typing stale) + 1 accept. Same-provider."
    }
  ],
  "verification_class": "plan+review",
  "body_slots": {
    "Diagnosis": true,
    "Evidence": false,
    "Implementation notes": false,
    "Verification plan": false,
    "Migration and rollback": false,
    "Risks": true,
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

# FEAT-218 — Record a decision you stated in chat without clicking the card

## Diagnosis

The planned design (an agent submits {ticket, option, session, verbatim user quote}; the answer route accepts it when `checkUserWords` in scripts/lib/closure-contract.mjs finds the quote in a user-typed turn) is NOT safe. That check reads the CLI transcript. An agent can write user-typed turns in that transcript, or make the CLI write one for it. Three forgeries, each reproduced 2026-11-29 (see the Activity log):

1. **Agent-spawned session.** `dispatch.mjs`, `independent-verify` and any `claude -p "<text>"` from a lane's Bash store the agent-written prompt as `type:user, promptSource:sdk, entrypoint:sdk-cli`, and `isTypedByUser` accepts that. An agent that runs `claude -p "215 yes"` and cites the resulting session id passes. This is also an accidental path: an orchestrator charter that quotes the user ("215 yes") becomes a "user turn" of the lane it launches.
2. **Transcript append.** Transcripts are written by the same uid an agent runs as. One appended line, cloned from a real user turn with new text, passes.
3. **Websocket relay (BUG-258, still open).** `/ws` verifyClient checks only the Host and Origin headers, and `start`/`send` carry no caller stamp, so a relayed message is indistinguishable from typed text, even in the user's own session. This was demonstrated live on a scratch server by FEAT-184's suite.

Limiting the check to "the user's own orchestrator session" closes (1) only. (2) and (3) still pass.

## Risks

The answer is recorded as the user's (`by:user`), so a forged pass is an impersonated decision, which is the thing FEAT-164, FEAT-184 and BUG-258 exist to prevent. Build only on an unforgeable source of "what the user typed".

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-29 — worker (FEAT-218 plan r1)
- **Closure contract:** Closure contract declared; ticket enrolled for FEAT-215 measurement (advisory: it changes no proof or closure state). 1 acceptance item(s), threat model adversarial, quotes checked verbatim against the session; hash b910af798d3c.

### 2026-11-29 — worker (FEAT-218 plan r1)
- **Closure contract:** Closure contract amended (advisory: it changes no proof or closure state). 1 acceptance item(s), threat model adversarial, quotes checked verbatim against the session; hash b44ae97a1a72. Why: user amendment

### 2026-11-29 — worker (FEAT-218 plan r1)
- **Closure contract:** Closure contract amended (advisory: it changes no proof or closure state). 2 acceptance item(s), threat model adversarial, quotes checked verbatim against the session; hash b7f58ccf6370. Why: user amendment: restate the original request alongside the amendment (the first amend replaced it)

### 2026-11-29 — worker (FEAT-218 plan r1)
- **Note:** PLAN r1 STOPPED BEFORE BUILD (charter: "if that verifier can be fooled, STOP and report how"). No code changed. Every reproduction below ran 2026-11-29 against real artifacts. The live board and the transcripts were not written.
  (1) Agent-spawned session passes as the user. Real transcript a clean-room-verify transcript (session 2c27e3bf-…, in the scratch cleanroom-verify project dir): independent-verify's agent-written verifier prompt is a type:user, promptSource:sdk, entrypoint:sdk-cli turn. checkUserWords(2c27e3bf…, "Dispatch: phase=finding round=2 class=ex") returned words:checked, message ec6806e3-…. A `claude -p` prompt in an unrelated /tmp lane session (dbbff9ff-…, another agent's task) is also returned by userMessages as user text. So `claude -p "215 yes"` from any lane, then citing that session, passes. It also happens by accident: an orchestrator charter quoting "215 yes" becomes the user turn of a dispatch.mjs lane.
  (2) Transcript append passes. Scratch copy of the real 6c9de2c9 transcript (scratch/feat-chatdec-mGjf): checkUserWords("318 yes") returned unchecked. After appending one line, cloned from real user turn 9e5fc8a6 with a new uuid and content "318 yes", it returned checked, message 00000000-…0001. The real transcript is writable by the agent uid (test -w: yes).
  (3) Websocket relay. src/server/index.ts /ws verifyClient still checks only Host and Origin, and requireUserCaller is not applied to ws start/send (grep, 2026-11-29). BUG-258 is still open. FEAT-184's suite showed a relayed "I delegate …" landing as a user turn in a startedBy=user session. Not re-run live: it would mean driving a session on a scratch server.
  Restricting the check to the user's own orchestrator session closes (1) only.
  DRY RUN on the real session 6c9de2c9, using the existing checker (no new code): "215 yes" was accepted (message 9e5fc8a6-19fd-4ae5-8a33-47f5ce8a2688) and "023 park , tailscale works" was accepted (message 9eb8a69a-6937-4b5a-a69a-90143e42e6af). Forged variants "215 no", "023 yes" and "218 yes" were refused. The accepts show only that the quotes exist; per (1)-(3) the check cannot show that the user typed them.
  AMENDMENT, deep link: the UI already has one. public/lib/route.js formatHash({projectId, sessionId, dir, i}) opens a session at message index i, and search's api.searchLocate + highlightMessageAt (public/app.js ~3714, ~6971) scroll to it and highlight the whole message. To reuse it, add uuid→index locate and span-level <mark>.
  SAFE DESIGN (for the decision): the source of truth must be a server-side record of input the server itself received from a caller classified 'user', not the transcript. The BUG-258 fix stamps each ws send with requireUserCaller's classifier (FEAT-164) at the socket's peer, and the server seals {session, uuid, text, caller:user} into its own store. The chat-quote route then resolves a reference {session, uuid, span} against that store, checks that the span is verbatim in that stamped text and names this ticket plus an option (a bare id + yes means the recommended option, a bare "yes" is refused), and writes through the one answer writer with provenance chat-ref and one-click Reopen. Residuals are FEAT-164's: escaping the scope with systemd-run, or puppeting the user's own browser over CDP.
  DECISION NEEDED (orchestrator/user): A) fix BUG-258 first (stamp sends), then build FEAT-218 on the stamped record (recommended). B) accept transcript quotes under a careless-agent threat model, which is forgeable on purpose and also by accident via (1). C) keep the click.
  Cross-provider critique owed (OpenAI weekly 99%). No independent pass was run: no build exists to verify, and the refutation rests on the reproductions above.

### 2026-11-29 — worker (FEAT-218 build r1)
- **Note:** BUILD r1 (orchestrator decision: narrow A, no wait on BUG-258; user amendments 1+2). Worktree orchard-chat-decisions, branch feat/chat-decisions.
    DESIGN. A server-side append-only CHAT LEDGER (<dataDir>/chat-ledger/<sid>.jsonl, scripts/lib/chat-ledger.mjs) records each message the user submits: the composer path (announceUserTurn), the queued path (outbox delivered branch: non-start rows with a sender, not serverComposed), and a prompt-bearing resume (agent-bridge init). The chat-answer check reads the LEDGER ONLY for "the user typed it"; the transcript is used for the deep link (line) and as a second gate (the span must be in the delivered user-typed message). New route POST /api/projects/:id/tickets/:tid/chat-answer (not user-gated; the ledger is the gate) -> tickets.chatAnswerTicket -> answerTicket -> recordAnswer (the ONE writer, ARCH-010), via 'chat', sealed chat_ref {session, uuid, span, clause, line, encoded_dir, ledger_via, ledger_at}. Verb: board-tool chat-answer --id --session --message --quote. UI: the card reads "You answered A in chat", quotes the user's clause as a link (session opens, scrolls to the message, the exact span gets a <mark>), and folds the form under "Reopen — answer it on the card instead". No backfill; ONE named seed list (SEEDS) for 9e5fc8a6 "215 yes" and 9eb8a69a "023 park , tailscale works" (session 6c9de2c9), origin: seed with reason + quote; any other uuid is refused not-a-seed.
    CRITIQUE (anthropic, session e78f184f, SOUND-WITH-FIXES), each handled: F1 handoff seed via start row -> start rows skipped; F2 an edit re-stamps from -> serverComposed flag survives edits (tested); F3 from != a tab -> declared residual; F4 survivor/uncertain deliveries not ledgered -> declared (availability only, never a false accept); F5 agent picks the span -> the clause is cut from the LEDGER text, not the span; F6 bare-number ambiguity -> refused when another ticket with that number has an open unanswered decision; F7 stale message -> refused when typed before the decision was established (git: oldest commit of the newest run with this decisionKey); F8 overwrite a card answer -> refused already-answered; F9 conflicting stems -> ambiguous; F10 thin negatives -> REFUSE word list; F11 stray capital -> only an adjacent letter or "option X"; F12 per-kind gates -> ticket decisions only (runtime decisions stay user-gated); F13 the ledger owns "the user typed it" (documented). Cross-provider critique OWED (OpenAI unavailable).
    SEED DEVIATION: "215 yes" came via a DIRECT composer send (entrypoint sdk-ts, queue-operation enqueue, no q-ref), not the queued path; only "023 …" came queued (a merged batch, transcript line 215). Substitute checks passed for both: user-typed, not the session's first user turn, Orchard bridge (sdk-ts), Orchard-launched session.
    VERIFY (self, real artifacts; synthetic only where named). scripts/verify-feat-218-chat-answer.mjs: 40/40. Pre-change must-FAIL (--pre): the transcript classifies the critique lane's dispatch prompt (e78f184f msg 0b0bc125, contains "215 yes") as user-typed, and a hand-appended line reads as the user's — 2/2 holes shown. Mutation: disabling the ledger gate -> 4 FAIL. Must-FAILs held: real dispatch-prompt "215 yes" -> not-in-ledger; hand-appended transcript line -> not-in-ledger; span mismatch; non-ledger uuid; real tool_result turn; other ticket; empty span; malformed ref; ledger text not in the delivered message -> transcript-mismatch; stale; bare "yes"; "215 no"; "not sure 215 yes"; "215 yes if …"; "215 yes?"; "023 keep building" ambiguous; bare-number collision (BUG-215 given a scratch decision) -> ambiguous-number; already-answered; unlisted uuid (agent prompt AND a real same-session user message) -> not-a-seed; server-composed row (also after an edit) not ledgerable. Truncated reads of the REAL transcript at 4 points (before / mid-line torn / just after, no newline / next line torn): 2 refuse, 2 accept, none throw; torn ledger last line skipped. Positive: FEAT-215 -> A ("affirmative -> recommendation"), FEAT-023 -> A (label word "park"); a later card answer supersedes it (Reopen).
    scripts/verify-feat-218-chat-ui.mjs: 20/20 on a scratch server (free port, scratch data dir, real transcript copied into a scratch store), real headless Brave, both themes: verb over HTTP refuses the dispatch prompt (not-in-ledger) and a second answer (already-answered), records 215 and 023; card shows "You answered A in chat" + quoted link + Reopen with the form; click -> the session opens, the "215 yes" span is marked, in view and top-most (this last check caught a real bug: the board overlay hid the landing; fixed with hideTickets()). Screenshots reviewed in both themes.
    DRY RUN on a copy of the live board with the real transcript and a scratch ledger: FEAT-215 -> A (line 175), FEAT-023 -> A (line 215), "via chat" headings; second call 409 already-answered. Live board and live sealed stores not written.
    RESIDUALS (declared): deliberate forgery through the user's own composer/ws (BUG-258: ws send not caller-stamped) or by writing the data dir directly; deliveries recorded as survivor/uncertain are not ledgered (such a message cannot be cited: refused, never mis-accepted); words typed before deploy are unrecordable apart from the two seeds.
    Bucket: HIGH-STAKES (decision provenance / impersonation) -> independent clean-room verify warranted; cross-provider owed.

### 2026-11-29 — worker (FEAT-218 build r2)
- **Note:** R2 after clean-room BROKEN (run mx1gdohk-017a2dc8, anthropic same-provider): the r1 option resolver used a CLOSED refuse-word list, so 16 of 18 non-answers from the verifier were recorded as the user's decision ("215 can't say yes yet", "215 yes when tailscale works", "should 215 be yes", "215 yes\\nactually scrap that, no", "023 against parking it", "215 A is wrong", …). Finding valid. FIX (scripts/lib/chat-ledger.mjs): an ALLOW-LIST. (1) The ticket must LEAD its clause (only list punctuation before it) — code not-leading. (2) The answer is the words right after the ticket token up to the first , . ; ! or line end, and must be ENTIRELY one of: affirmative words (yes/ok/go ahead/approved…) -> recommendation; one option letter (uppercase, or 'option a') -> that option; <=4 words each an option-label word of ONE option (fillers like 'it' allowed) -> that option; else not-an-answer. (3) The WHOLE ledger message is refused on any '?', any n't-contraction (with or without apostrophe), or any word of an extended refuse list (negations, conditions when/once/assuming/provided/after/only, hedges, question words should/what/how/which, retractions actually/scrap/wrong/hate/against/avoid). Trade-off, declared: a message that answers one ticket and hedges about anything else is refused whole (refusal is the safe side; the card stays the user's). The fixer suite's clean-room ENOENT (the clean-room copy has no docs/bugs) is fixed: the suites fall back to $ORCHARD_HOME or ~/projects/orchard's board, copied read-only. VERIFY: verify-feat-218-chat-answer.mjs 66/66 (adds the verifier's 18 plus variants as regressions, and 5 positive controls). Must-FAIL: the SAME suite against the r1 resolver (34137aa) fails 17 (every r2 negated/conditional/question/retraction/rejected-letter row). verify-feat-218-chat-ui.mjs 20/20 both themes; --pre 2/2. Real answers unchanged: 215 -> A, 023 -> A.

### 2026-11-29 — worker (FEAT-218 build r2)
- **Verification recorded:** dispatch anthropic run mx1gdohk-017a2dc8 — VERDICT: BROKEN — SAME-PROVIDER (fallback: OpenAI unavailable; cross-provider decorrelation did not happen) — r1 (34137aa): resolver accepted 16/18 negated/conditional/question non-answers; fixed in r2 (5163fb2). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-218 build r3)
- **Verification recorded:** dispatch anthropic run mx1gkphf-86739890 — VERDICT: BROKEN — SAME-PROVIDER (fallback: OpenAI unavailable; cross-provider decorrelation did not happen) — r2 clean-room: 18/18 non-answers placed AFTER , . ; or newline accepted (conditions, retractions, questions without ?, contradictions); r2 read only up to the first punctuation. Fixed in r3.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-218 build r3)
- **Note:** R3 after clean-room BROKEN (run mx1gkphf-86739890, anthropic same-provider): r2 graded only the words up to the first , . ; ! or newline, so 18 of 18 non-answers placed AFTER punctuation were accepted as A ("215 yes, as long as tailscale works", "215 yes, scratch that", "215 ok, can you explain option B first", "215 yes. 215 B"). All four findings valid and reachable.
      FIX (scripts/lib/chat-ledger.mjs messageShape): the WHOLE message must be answers and nothing else. Every piece between , . ; ! and line ends must start with a ticket token (leading list markup allowed), each ticket's words are 1-4 words, and a ticket named twice (agreeing or not) refuses. Any other sentence (a condition, retraction, question without "?", reason or acknowledgement) refuses the message, which leaves the card to the user. The REFUSE scan and the per-clause allow-list stay in place on top.
      SEED: the named seed "023 park , tailscale works" carries a reviewed answer "023 park" (SEEDS[].answer, read only for via=seed entries that match a SEEDS row). The same text in any non-seed message is now refused (not-only-answers). The deep-link span stays the full quote.
      VERIFY: scripts/verify-feat-218-chat-answer.mjs 89/89, including 22 new r3 rows (the verifier's 18 plus "215 yes, 215 yes" and a long tail with no punctuation) and 3 controls ("215 yes, 023 park", a bulleted list, "215 yes!"). Must-FAIL: run against the committed r2 resolver, 19 of the new rows FAIL; 2 were already refused by r2 ("215 park, i disagree" = park is not a 215 label; the long tail). --pre: 2/2 holes shown. scripts/verify-feat-218-chat-ui.mjs 20/20: scratch server, real transcript copy, headless Brave, both themes. The verb over HTTP records 215 -> A and 023 -> A through the seed.
      COST (declared): an answer with a reason attached ("023 park, tailscale works") is now refused and goes to the card. This is the deliberate trade: refusing never records a wrong answer.
      Bucket: HIGH-STAKES; cross-provider pass owed (OpenAI unavailable).

### 2026-11-29 — worker (FEAT-218 build r4)
- **Verification recorded:** dispatch anthropic run mx1gsgwk-44d6ede0 — VERDICT: BROKEN — SAME-PROVIDER (fallback: OpenAI unavailable; cross-provider decorrelation did not happen) — r3 clean-room: 13/16 mishandled — numbers parsed as tickets ('215 yes 2 caveats'), 'recommendation please', non-ASCII hedges, '> ' quotes. Fixed in r4.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-218 build r4)
- **Note:** R4 after clean-room BROKEN (run mx1gsgwk-44d6ede0, anthropic same-provider): r3 mishandled 13 of 16 cases. All six findings were valid and reachable:
      (1) any number counted as a ticket, so "215 yes 2 caveats", "215 ok 1 question", "215 yes 0 chance" and "215 yes, 2 conditions apply" were accepted;
      (2) "215 recommendation please" was accepted, because "recommendation" counted as an affirm word;
      (3) non-ASCII hedges were invisible ("215 yes？" with a fullwidth mark, "215 yes" plus a thumbs-down emoji);
      (4) a "> " quote was stripped, so a quoted "> 215 yes" read as the user's own answer.
      FIX (scripts/lib/chat-ledger.mjs messageShape, src/server/tickets.ts chatAnswerTicket):
      - The message may hold only plain ASCII letters, digits and the characters , . ; : ! ' - *. Anything else refuses: not-plain.
      - Only "- " and "* " bullets are stripped. A "> " quote is not stripped.
      - Every OTHER number must name exactly one other ticket with an open, unanswered decision, and its piece must resolve cleanly against THAT decision. The route builds decisionFor from the board. With no decisionFor (the library default), any other number refuses.
      - "recommended" and "recommendation" are no longer affirm words.
      VERIFY: scripts/verify-feat-218-chat-answer.mjs 110/110.
      - 19 new grammar rows: the verifier's 16 plus "215 yes 023 maybe" and "215 yes 023 keep building", and controls "215 yes 023 park" and a "* " bullet. These rows use a synthetic decisionFor that mirrors the route.
      - 2 route-level rows go through the real tickets.ts decisionFor: "215 yes 2 caveats" and "215 yes 023 keep building", both refused not-only-answers. The messages are synthetic, appended to the scratch transcript copy and the scratch ledger together.
      - Must-FAIL: against the committed r3 code, 20 rows FAIL: 15 new grammar rows, 2 route rows, and 3 downstream cascades (the route row wrote an answer).
      - --pre: 2/2. scripts/verify-feat-218-chat-ui.mjs 20/20 (scratch server, real transcript copy, headless Brave, both themes; the verb over HTTP records 215 -> A and 023 -> A).
      NOT DRIVEN: a positive multi-ticket message through the route. Its real decisionFor is exercised only by the two refusals above.
      RESIDUAL (declared, not built): a session is not bound to its project. An agent in project Y could cite the user's chat message in project X to answer Y's same-numbered ticket. Reaching it needs a foreign session's message uuid. Proposed fix: stamp the project on each ledger entry and match it in the route.
      Bucket: HIGH-STAKES; cross-provider pass owed (OpenAI unavailable).

### 2026-11-29 — worker (FEAT-218 build r5)
- **Verification recorded:** dispatch anthropic run mx1gzsd0-db6dccae — VERDICT: BROKEN — SAME-PROVIDER (fallback: OpenAI unavailable; cross-provider decorrelation did not happen) — r4 clean-room: a queued batch (one delivered uuid, one ledger row per queued message) was graded row-by-row, so a retraction in a later row was ignored. Fixed in r5.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-218 build r5)
- **Note:** R5 after clean-room BROKEN (run mx1gzsd0-db6dccae, anthropic same-provider): a queued batch is ONE delivered message, but outbox.ts ledgers it as one entry per row under the delivered uuid, and checkChatRef graded only the row that held the span. So "215 yes" followed by a queued "actually scrap that, no", "215 B" or "if tailscale works" was written to the board as A. The finding is valid and reachable: the user queues a second thought while a turn runs.
      FIX (scripts/lib/chat-ledger.mjs checkChatRef): all ledger rows of the uuid are graded together, joined by newlines, so the whole-message grammar sees the retraction. A named seed still contributes its reviewed answer.
      VERIFY: scripts/verify-feat-218-chat-answer.mjs 114/114. This adds 4 route-level batch rows from the verifier's cases. The messages are synthetic: each is appended to the scratch transcript copy as one delivered message, and its rows are ledgered separately with via=queued, as outbox.ts writes them. All four are refused (negative / repeated).
      Must-FAIL: against the committed r4 code, the first batch row is WRITTEN as A. The other three are then masked as already-answered, and 3 later rows cascade. So 1 direct and 4 cascade failures are shown.
      --pre: 2/2. scripts/verify-feat-218-chat-ui.mjs: 20/20.

### 2026-11-29 — worker (FEAT-218 build r6)
- **Verification recorded:** dispatch anthropic run mx1h42y7-9b471658 — VERDICT: BROKEN — SAME-PROVIDER (fallback: OpenAI unavailable; cross-provider decorrelation did not happen) — r5 clean-room: queued rows ledgered at delivery time, so a recommendation changed while queued flipped 'yes' to B (fixed r6); uncommitted-decision mtime fallback refuses clean answers after any ticket touch (availability, declared).. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-218 build r6)
- **Note:** R6 after clean-room BROKEN (run mx1h42y7-9b471658, anthropic same-provider):
      (1) VALID, REACHABLE, FIXED. outbox.ts ledgered a queued row at DELIVERY time. A "215 yes" queued while the recommendation was A, delivered after the agent changed it to B, passed the stale check and was recorded as the user choosing B. Fix: the outbox now ledgers each queued row with at = createdAt, the time it was queued. An edit is later than that, so the error falls toward refusal. checkChatRef dates a delivered message by its EARLIEST row.
      (2) VALID, availability only (refuses, never mis-accepts), NOT FIXED, declared. When a ticket's decision is uncommitted, decisionEstablishedAt falls back to the file's mtime. Any later touch of the ticket (an Activity-log line) then makes a clean chat answer read as "stale", so it has to go on the card. Remedy today: the decision gets committed, or the user answers on the card. Proper fix (not built): stamp an asked_at on the decision when it is set.
      VERIFY: scripts/verify-feat-218-chat-answer.mjs 116/116, with two r6 checks added.
      - A source check for the queued-at stamp. Must-FAIL: FAILs on r5.
      - A route-level batch "023 park" (queued before the decision) + "215 yes" (later), which is refused as stale. Must-FAIL: on r5 the route WROTE A, with 4 downstream cascades. That also shows the real tickets.ts decisionFor accepting a clean multi-ticket message on r5.
      - The messages are synthetic: scratch transcript copy plus scratch ledger.
      - The outbox delivery loop itself was not driven live; the at stamp is checked in the source.
      --pre: 2/2. scripts/verify-feat-218-chat-ui.mjs 20/20.

### 2026-11-29 — worker (FEAT-218 build r7)
- **Verification recorded:** dispatch anthropic run mx1havkd-eaa6838d — VERDICT: BROKEN — SAME-PROVIDER (fallback: OpenAI unavailable; cross-provider decorrelation did not happen) — r6 clean-room: a retraction in the user's next message was ignored; a two-ticket message landed only the first. Both fixed in r7.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-218 build r7)
- **Note:** R7 after clean-room BROKEN (run mx1havkd-eaa6838d, anthropic same-provider). Both findings are valid and reachable; both are fixed.
      (1) A retraction in the user's NEXT message was ignored. "215 yes", then a separate "actually 215 no, hold off", recorded A.
          Fix (checkChatRef): refused "superseded" when any later ledgered message of the session names this ticket (the agent must cite the user's latest word on it). Refused "maybe-retracted" when the very next message names no ticket and hedges ("wait no, scratch that"; a "?", a REFUSE word or an n't word).
      (2) One message answering two tickets landed only the first. After "215 yes 023 park" recorded FEAT-023, decisionFor skipped the answered 023, so FEAT-215 was refused.
          Fix (tickets.ts decisionFor): it also counts a ticket this SAME message (chat_ref uuid) already answered.
      VERIFY: scripts/verify-feat-218-chat-answer.mjs 120/120, with 4 route-level r7 rows on synthetic delivered messages (scratch transcript copy plus scratch ledger):
      - superseded;
      - maybe-retracted;
      - both tickets land from one message;
      - control: a plain next message ("thanks, restarting now") does not block.
      Must-FAIL: against the committed r6 code, all 3 non-control rows FAIL. The refusal section now restores the seeded-only ledger before the collision and positive sections; their own later "215 …" rows otherwise (correctly) supersede the seeds.
      --pre: 2/2. scripts/verify-feat-218-chat-ui.mjs 20/20.
      LIVE CONSEQUENCE (declared): after deploy, if the user types anything naming 215 or 023 in session 6c9de2c9 before the two chat-answer calls run, the seeds are superseded and those two go to the card. Run the seed and the two calls right after the restart.
      NOT RUN: a clean-room pass on r7. Grey 5h usage is at 82% against an 85% stop line, so it is owed.

### 2026-11-29 — worker (FEAT-218 build r8)
- **Note:** r8: coordinator RESCOPE (WA §N two-break rule). Clean rooms r2-r6 broke ONE property ("recorded answer = what the user meant") through five different inputs, so patching the parser again is ruled out. The free-text parser is gone and a strict grammar replaces it.

  GRAMMAR (scripts/lib/chat-ledger.mjs strictAnswer):
  - The WHOLE cited message, trimmed and case-insensitive, must match exactly `<ticket number or id> <answer>` (regex ^(?:([a-z]+)-)?(\d+) ([a-z]+)$).
  - <answer> is one of:
    - an option letter;
    - `yes`, meaning the recommendation;
    - one word of 4+ letters that prefix-matches a word of exactly one option's label ("park", "build", "contract").
  - Anything else is refused to the card. Refusal codes: not-strict, no-ticket, no-option, ambiguous, no-recommendation.
  - Deleted: REFUSE, AFFIRM, clauseOf, resolveChatOption, messageShape, and the tickets.ts decisionFor block. Nothing free-text is parsed any more.

  ORDER OF CHECKS in checkChatRef:
  1. no-span / bad-ref
  2. not-in-ledger
  3. span-mismatch
  4. transcript-mismatch
  5. other-project (NEW)
  6. stale
  7. superseded
  8. strict grammar on the whole graded text

  Notes on the order:
  - The "stale" check uses typedAt = the earliest ledger row of that uuid, so a recommendation changed since the message was typed is refused.
  - "superseded" means any later ledger message in the session names the same ticket.
  - The named seed 023 ("023 park , tailscale works") is the one listed exception. It is graded on its reviewed answer "023 park" (SEEDS[1].answer).

  CROSS-PROJECT (built, no longer a residual):
  - The cwd recorded on the cited transcript line must equal the ticket's project path or sit inside it, else `other-project`.
  - The route passes projectPath ?? hostPath.
  - The real session 6c9de2c9 recorded cwd ~/projects/orchard.

  TESTS:
  - scripts/verify-feat-218-chat-answer.mjs: 136 passed, 0 failed.
    - Every r2-r6 break, and every former "accepted control", is now a must-FAIL row expecting refusal. Examples:
      - "215 yes!", a "* " bullet, "FEAT-215: B", "215 go ahead", "023 keep it parked", "215 yes, as long as X";
      - "215 yes 023 park" (two tickets: NEITHER is recorded);
      - "215 yes 2 caveats", "215 ok", "215 approve", "215 yes.", "215 yes\n215 B", "BUG-215 yes", "215 z";
      - a later message re-naming 215;
      - a batch whose first row predates the decision.
    - Accepted rows: "  215 YES  ", "FEAT-215 b", "215 B", "023 park", "23 build", "215 contract", "215  yes\n".
    - Real seeds: FEAT-215 <- "215 yes" = A; FEAT-023 <- "023 park , tailscale works" = A (graded on its seed answer).
    - Cross-project rows:
      - a synthetic session line with cwd elsewhere is refused other-project;
      - the real seed cited for a scratch project it did not run in is refused other-project.
    - Synthetic transcript lines now carry cwd (as every real line does). Synthetic = disclosed.
  - Must-FAIL vs the r7 code (HEAD chat-ledger.mjs + tickets.ts swapped in, then restored and cmp-checked): 119 passed, 17 FAILED.
    - The r7 code RECORDED "215 yes!", the bullet, "FEAT-215: B", "215 go ahead", "023 keep it parked", "215 ok", "215 approve", "215 yes." and "215 yes 023 park" (as A + A).
    - It also had no project binding.
  - --pre: 2/2 holes shown.
  - scripts/verify-feat-218-chat-ui.mjs (real headless click-path, scratch server on a free port): 20 passed, 0 failed.
    - The copied REAL transcripts have their cwd re-rooted to the scratch project (S/host). Every other byte is real.

  DECLARED RESIDUALS:
  1. BUG-258: a deliberate forgery over the ws, or direct data-dir writes.
  2. A later retraction that names no ticket ("215 yes" then "wait no, scratch that") still records A. The next-message hedge heuristic was deleted with the parser; this is shown as an info row, not graded.
  3. An uncommitted decision dates by file mtime, so any later touch of the ticket refuses a clean answer as stale. This affects availability only and fails safe.
  4. Survivor/uncertain outbox deliveries are not ledgered, so they are refused (not-in-ledger).

### 2026-11-29 — worker (FEAT-218 build r8)
- **Verification recorded:** dispatch anthropic run mx1nc90u-d0e1e379 — VERDICT: BROKEN — SAME-PROVIDER (fallback: OpenAI unavailable; cross-provider decorrelation did not happen) — r8 strict grammar BROKEN on the grammar itself: "215 hold" records B (keywords derived from any label word, not card-declared); "215 yes" then "no wait, 215b" records A (215b not seen as naming 215). Lane stopped per rescope, no patch.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-218 build r8)
- **Note:** r8 clean room mx1nc90u-d0e1e379 (range a2ef34e..49e7d93, same-provider anthropic): BROKEN on the grammar property itself. The fixer suite ran at 136/0 in the room. Two manifest-backed adversarial cases recorded answers:

  1. "215 hold" was RECORDED as B "No, keep classic HOLDS" on the real FEAT-215 card, and "023 keep" was RECORDED as A.
     - Cause: strictAnswer DERIVES keywords. Any 4+ letter word that prefix-matches any word of an option's label counts as a keyword.
     - The rescope says "one keyword the card DECLARES for an option". The card declares none, so "hold" is outside the grammar and was recorded anyway.
     - Suite gap: the keyword rows only tried each option's own meaning (park, build, contract).

  2. "215 yes" followed by a later message "no wait, 215b" still RECORDED A.
     - Cause: TICKET_TOKEN needs a non-alphanumeric after the number, so "215b" does not count as naming 215, and the superseded refusal never fires.

  Per the rescope charter ("if the clean room breaks the grammar property itself, STOP and report; don't patch") the lane STOPPED. Nothing was patched after the verdict. Commit 49e7d93 on feat/chat-decisions is r8 as verified. It is NOT mergeable.

  Possible directions for the decider (not built):
  - (a) keywords declared explicitly per option on the card, e.g. a `keyword:` field, or none at all, leaving letter|yes only;
  - (b) a superseded scan that treats any number token (including "215b" and "215:b") as naming the ticket.

  IV untested list:
  - the HTTP route and verb end to end;
  - the UI suite;
  - the real ledger-writer callers (read by grep only);
  - the diff, which was truncated at 60k of 104k bytes.

  Quota at launch: under the charter thresholds for the account this session and the IV run on (the IV inherits this session's config dir); another account's 5h window was over 85% but was not used.

### 2026-11-29 — worker (FEAT-218 build r9)
- **Note:** r9 (orchestrator decision (b) after the r8 IV mx1nc90u BROKEN): keywords are dropped entirely, and the later-message check now over-refuses. regressed-from: FEAT-218 r8 (derived keywords; TICKET_TOKEN missed "215b").

  CHANGES (scripts/lib/chat-ledger.mjs):
  - The grammar is now ^(?:prefix-)?<number> (<letter>|yes)$ on the whole trimmed, case-insensitive message. That is an option letter, or `yes` for the recommendation at typing time.
  - labelWords and the keyword branch are deleted. "215 hold", "023 keep", "023 park", "23 build" and "215 contract" are all refused not-strict.
  - The named seed 9eb8a69a "023 park , tailscale works" is the one exception. Its reviewed answer changed from "023 park" to "023 A" (FEAT-023 option A "Keep it parked"); it still grades to A.
  - Superseded: ANY later ledger message in the session that contains the ticket's number not followed by a digit (regex `<n>(?!\d)`) refuses the answer.
    - This covers "215b", "215:b", "#215", "FEAT-215", "BUG-215", "(215)" and the zero-padded "0023".
    - It deliberately also over-refuses "1215" and other strings ending in the number. That is the safe direction: the answer goes to the card.
    - TICKET_TOKEN is deleted.
  - docs/CONVENTIONS.md and chat-ledger.d.mts are updated to match.

  TESTS:
  - scripts/verify-feat-218-chat-answer.mjs: 147 passed, 0 failed. New rows:
    - must-FAIL: "215 hold", "023 keep", "023 park", "23 build", "215 contract" (all refused);
    - must-FAIL superseded: "215 yes" followed by "no wait, 215b" / "215:b" / "hold #215 for now" / "FEAT-215 reconsider" / "BUG-215 is unrelated" / "ok (215)";
    - must-FAIL superseded: "023 a" followed by "no, 0023 b actually";
    - controls: "023 a" = A, "23 B" = B, and a later "… see #2150" does not block (215 followed by a digit).
  - Must-FAIL vs the r8 code (HEAD chat-ledger.mjs swapped in, then restored and cmp-checked): 135 passed, 12 failed.
    - r8 RECORDED "215 hold" = B, "023 keep" = A, "023 park" = A, "23 build" = B, "215 contract" = A, and "215 yes" + "no wait, 215b" = A.
    - The other 5 superseded rows were masked on r8 by already-answered (that card had been recorded by the 215b row), so they are not independent proofs there.
  - scripts/verify-feat-218-chat-ui.mjs (scratch server, the board-tool verb over HTTP, headless Brave click-path): 20 passed, 0 failed.

  Declared residuals are unchanged from r8: BUG-258 forgery/data-dir writes; a retraction that names no ticket ("wait no, scratch that"); mtime dating of uncommitted decisions (availability only); survivor/uncertain deliveries not ledgered.

### 2026-11-29 — worker (FEAT-218 build r9)
- **Verification recorded:** dispatch anthropic run mx1nmkvv-f6ae8576 — VERDICT: BROKEN — SAME-PROVIDER (fallback: OpenAI unavailable; cross-provider decorrelation did not happen) — r9 grammar HELD (14 variants incl. unicode/zero-width). BROKEN elsewhere: bare-number ticket resolved at call time (records BUG-215 after FEAT-215 answered or asked); superseded uses ledger order not typing time. E2E not run: room had no node_modules.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-218 build r9b)
- **Note:** r9b, after IV mx1nmkvv. That run HELD the grammar on every variant it tried, 14 in total. Examples: "215 hold", "215 yes.", "#215 yes", zero-width characters, fullwidth digits and letters, "215b", "0x215 a", "feat-215 A B". It found two defects beside the grammar. Both are fixed in the over-refuse direction; neither changes the grammar. regressed-from: FEAT-218 r8/r9.

  1. A bare number was resolved at call time.
     - Cause: tickets.ts chatAnswerTicket counted only OPEN competing decisions. After the user asked a question on BUG-215's card, or answered it there, a retry of the same bare "215 yes" recorded BUG-215 = A.
     - Fix: a bare number is refused (ambiguous-number) when another ticket with that number has EVER carried a decision. That means a current decision in any state, or any decision_history entry; an unreadable file also counts.
     - Answering, asking and withdrawing never remove that, so a refusal cannot turn into a record later.
     - Effect on the seed: ARCH-023 carries decision_history, so the named seed 9eb8a69a is now graded on "FEAT-023 A" (full id) instead of "023 A".
     - The real BUG-215 never had a decision, so "215 yes" (seed 9e5fc8a6) is still accepted. A control row shows this.

  2. Superseded used ledger append order, not typing order.
     - Cause: a queued row's `at` is the time it was QUEUED, but the row is appended at delivery. So a "215 yes" queued at t1 and appended after a composer message typed at t2 > t1 ("no wait, 215 b") was recorded as A.
     - Fix: another message counts as later if it comes after this one in the file OR its `at` is not before this message's typing time. An unparseable `at` counts as later.

  TESTS:
  - verify-feat-218-chat-answer.mjs: 153 passed, 0 failed. New rows:
    - bare "215" refused after the user ASKED on BUG-215's card;
    - bare "215" refused after the user ANSWERED BUG-215 on its card;
    - bare "215" refused when BUG-215 has decision null plus a history entry (a fixture-shape check passes);
    - control: the real BUG-215 does not block;
    - the queued-t1 / composer-t2 ordering row.
  - Must-FAIL vs the committed r9 code: 147 passed, 6 failed.
    - r9 RECORDED the bare "215 yes" for FEAT-215 after the ask on BUG-215 (the IV's wrong-ticket record).
    - r9 RECORDED A on the ordering row.
    - The other 4 failures are already-answered cascades from that record.
  - verify-feat-218-chat-ui.mjs: 20 passed, 0 failed.

  E2E in the clean room: mx1nmkvv could not boot a server because the room had no node_modules. The worktree's untracked node_modules was a symlink into the live checkout, and the IV correctly drops out-of-room links. It is now an independent reflink copy (cp -a --reflink=auto, untracked, never staged), so the next room gets real dependencies.

### 2026-11-29 — worker (FEAT-218 build r9b)
- **Verification recorded:** dispatch anthropic run mx1nxiis-8edc2e89 — VERDICT: BROKEN — SAME-PROVIDER (fallback: OpenAI unavailable; cross-provider decorrelation did not happen) — r9b BROKEN on the grammar (yes semantics): recommendation changed by a branch commit before typing, merged after; decisionEstablishedAt dates it by commit time, so "215 yes" typed under A recorded B. Lane stopped per charter, no patch.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-218 build r9b)
- **Note:** r9b clean room mx1nxiis-8edc2e89 (range a2ef34e..0854838, full diff visible, same-provider anthropic): BROKEN on the grammar property itself, specifically the "yes = the recommendation in place when typed" half. The fixer suite ran clean in the room.

  THE CASE:
  - FEAT-215 recommends A in the project checkout.
  - A branch/worktree commit at Tc changes the recommendation to B.
  - The user types "215 yes" at T1 > Tc, while the checkout still shows A.
  - The branch is merged at Tm > T1.
  - chatAnswerTicket returns ok and records B ("yes → recommendation").

  Cause: decisionEstablishedAt (src/server/tickets.ts) dates the decision by the branch commit's %ct (Tc < T1), not by when the decision landed in the project, so the stale refusal never fires.

  Reachable: agents routinely edit tickets on branches and worktrees, and FEAT-191 ticket-branch mode lands squash commits later.

  Per the charter ("if that room breaks the grammar property again, STOP and report") the lane STOPPED. Nothing was patched after this verdict.

  Options for the decider (not built):
  - (a) drop `yes`, leaving letters only, so the recorded option never depends on WHEN a recommendation landed;
  - (b) date a decision by when it reached the project checkout (e.g. reflog or first-seen time recorded by the server) instead of commit time;
  - (c) keep `yes` only when the recommendation has not changed in the git history since the earliest commit that could precede the typing time (over-refuse).

  IV untested list:
  - the HTTP route and verb on a live scratch server (budget spent on the in-process route function);
  - the UI;
  - the live ledger writers;
  - an SDK resume that changes the session id and could split a conversation across two ledgers.

### 2026-11-29 — worker (FEAT-218 build r10)
- **Note:** r10 (orchestrator decision (a), letters only, after IV mx1nxiis broke the "yes = recommendation at typing time" half of the grammar). regressed-from: FEAT-218 r8/r9: "yes" bound the recorded option to when a recommendation landed.

  GRAMMAR (scripts/lib/chat-ledger.mjs):
  - ^(?:prefix-)?<number> <one letter>$ on the whole trimmed, case-insensitive message.
  - "yes" is deleted, along with its recommendation lookup. "215 yes" and "FEAT-215 yes" are refused (not-strict) and go to the card.

  SEEDS: both are explicit letters under the named-exception list.
  - 9e5fc8a6 "215 yes" is graded on "FEAT-215 A". Confirmed before building:
    - FEAT-215's decision_history is empty;
    - git shows its recommendation was "A" from the commit that introduced the decision (7525cb2, 2026-11-29T02:40:03Z) and was never changed (42bf4d4 at 03:42Z touched only logs);
    - the message was typed at 2026-11-29T05:24:45.874Z (transcript), so A was in place.
  - 9eb8a69a "023 park , tailscale works" is graded on "FEAT-023 A" ("Keep it parked").

  DEEP LINK FIX: chat_ref.clause now quotes the user's OWN words. A new field, chat_ref.graded, holds what the grammar graded.
  - The UI suite caught this: with the seed graded on "FEAT-215 A", the card quoted "FEAT-215 A" instead of "215 yes".
  - Since r8 the 023 seed's quote had been its reviewed answer ("023 park" / "FEAT-023 A") rather than the user's words. Fixed with the same change.

  Help and docs (board-tool.mjs, CONVENTIONS.md, chat-ledger.d.mts) now show "215 a".

  TESTS:
  - verify-feat-218-chat-answer.mjs: 155 passed, 0 failed.
    - New rows: must-FAIL "215 yes" and "FEAT-215 yes"; control "215 a" = A.
    - The yes-based controls were converted to letters.
    - The bare-number collision rows now cite a synthetic bare "215 a", because the seeds are graded on full ids.
    - Real seeds: FEAT-215 = A, FEAT-023 = A.
  - Must-FAIL vs the committed r9b chat-ledger.mjs: 153 passed, 2 failed. r9b RECORDED "215 yes" and "FEAT-215 yes" as A.
  - verify-feat-218-chat-ui.mjs: 20 passed, 0 failed. It covers the live scratch server, the board-tool verb over HTTP (one accepted, two refused), and the headless click-path in both themes.
  - The IV mx1nxiis break (a merged branch recommendation) cannot occur structurally: no part of the grammar reads the recommendation any more.

### 2026-11-29 — worker (FEAT-218 build r10)
- **Note:** Gate before the r10 amend: leak-gate, check-nul, check-unicode-separators, prompt-privacy and typecheck all PASS. Only pre-push-hook FAILS: the installed hook in the main checkout is an older one, because the main-tree lane is changing the push gate (ARCH-023). Committed anyway, as the orchestrator sanctioned. A re-gate is OWED after ARCH-023 lands.

### 2026-11-29 — worker (FEAT-218 build r10)
- **Verification recorded:** dispatch anthropic run mx1o7txh-3fd24338 — VERDICT: HOLDS — SAME-PROVIDER (fallback: OpenAI unavailable; cross-provider decorrelation did not happen) — r10 letters-only HOLDS: live scratch server, HTTP + verb, 16 refusals (yes, hold, punctuation, zero-width, Cyrillic letter, two tickets, non-ledger uuid, second answer, relabelled-after-typing stale) + 1 accept. Same-provider.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (FEAT-218 build r10)
- **Note:** Final clean room mx1o7txh-3fd24338 (range a2ef34e..268c8b6, full diff visible, same-provider anthropic, OpenAI unavailable): HOLDS.

  - The fixer suite passed in the room.
  - The verifier booted a LIVE scratch server on a free port with its own data dir and drove both the HTTP route and the board-tool verb. Refused, each over both paths:
    - "215 yes"
    - "215 hold"
    - "FEAT-215 a."
    - "215 a b"
    - a zero-width space inside the id
    - a Cyrillic option letter
    - "FEAT-215 a, FEAT-023 a"
    - a transcript-only (non-ledger) uuid
  - Over the verb: "FEAT-023 b" was ACCEPTED as B, and a second answer was refused already-answered.
  - Options relabelled after typing were refused as stale.

  Could-not-test (carried as owed or residual):
  1. Options RELABELLED by a commit made on a branch BEFORE the user typed and merged AFTER. By code reading, decisionEstablishedAt dates by commit time, so a letter answer would record the relabelled option. This is the same timing class as the r9b "yes" break, now limited to option relabels. Not run: the session's git wrapper blocked a scratch git init/commit.
  2. Supersession over HTTP: the room's row hit no-decision. In-process rows cover it.
  3. Real ledger writers under live traffic (H3).
  4. A later message delivered by a non-ledgered survivor/uncertain path does not supersede (declared residual).
  5. The UI suite and --pre (the author ran both: 20/0 and 2/2).
  6. Must-not-break routes beyond the fixer suite.

### 2026-11-29 — worker (ARCH-023/FEAT-218 fixing r5)
- **Landed:** Merged feat/chat-decisions (539a658) into main as 277ad67 (git merge --no-ff). The only conflict was docs/bugs/INDEX.md, regenerated with board:gen. Suites on the merged tree: verify-feat-218-chat-answer 155/0, verify-feat-218-chat-ui 20/0. Main-side anti-regressions for the auto-merged files: verify-bug-307 52/0; verify-snapshots (BUG-318) 100/5, the same 5 pre-existing /tmp reflink preconditions as its recorded baseline. npm run gate PASS. Worktree orchard-chat-decisions removed and branch deleted.

  Residual ACCEPTED by the orchestrator: options relabelled by a commit made on a branch BEFORE the user types and merged AFTER can go unnoticed by the stale check, because decisionEstablishedAt dates by commit time. The recovery is to reopen the decision and use the deep link to the cited message. Cross-provider verify is still owed (both IV passes were same-provider anthropic).

### 2026-11-29 — worker (FEAT-218 fixing r2 leak)
- **Note:** **Leak fix (r2, public-repo urgent).** The chat-answer writer persisted `chat_ref.encoded_dir` (the transcript store's encoded project dir, which embeds the home path and username) into the two live answers: FEAT-023 L68 and FEAT-215 L68. The stop-hook leak scan flagged both. regressed-from: FEAT-218 r1-r5 (the field was added with the deep link).
  - **Redacted:** removed only the `encoded_dir` line from each ticket, under withTicketLock. Each answer's receipt digest covers chat_ref, so the redacted answer was re-sealed through the board's own store writer (delegation-source `appendEntry` + `answerReceiptEntry`; no hash computed by hand). Before the edit the script checked that the original answer's receipt was valid. After it, ticketAnswerState still reads chose A with chat_ref on both tickets. `findLeaks` reports 0 hits on both files.
  - **Cause fixed:** scripts/lib/chat-ledger.mjs checkChatRef no longer emits encoded_dir. src/server/board.ts recordAnswer now persists chat_ref through an allowlist (`chatRefToPersist`: session, uuid, span, clause, graded, line, ledger_via, ledger_at), so no caller can write a path through it. The type is updated to match. public/app.js openChatRef now finds the session by id in the project's session list (the full list if page 1 misses it). A pre-r2 `ref.encoded_dir` is still honoured.
  - **Tests:** verify-feat-218-chat-answer.mjs has 6 new r2 checks: findLeaks plus no-encoded_dir over the tickets the chat-answer route wrote, the ref has no encoded_dir, and recordAnswer drops a caller-supplied encoded_dir and file path. With the two source edits reverted: 155 pass, 6 fail, reproducing the live hit exactly (`L68:encoded home path, L68:username`). With the fix: 161/161. verify-feat-218-chat-ui.mjs (scratch server, headless Brave, both themes): 21/21. That includes a new check that the board-tool-written ticket is leak-clean, and the deep link still opens the session and marks the span with the dir derived at render time. Both suites now reset the scratch FEAT-215/023 copy to unanswered, because the live board holds those answers now. Without that reset the pre-existing suite failed 32 checks with already-answered. `npm run gate` exit 0.
  - **Open:** the LIVE server on :4317 still runs the pre-fix chat-ledger until its next restart (not done by this lane). Any chat-answer recorded before then will write encoded_dir again, so re-scan new chat answers or restart first.

### 2026-11-29 — worker (FEAT-218 fixing r2 leak)
- **leak-fix commit verified:** Clean-room IV of commit d149cb3 (range dc3056f..d149cb3, IV mx25e4dp-c2027d98, anthropic run 8ee844ae-6350-44b7-b694-48ce1a5ed0ef, SAME-PROVIDER same-provider-requested): VERDICT HOLDS, VERDICT-CONTRACT VALID. Fixer suite chat-answer 161/0 (manifest dfb2896774e0); adversarial extra-fields (own, prototype, getter, pre-r2 shape) 0 leaks (416ba282a058); UI deep-link suite exit 0 both themes (efa60631b105). Not recordable as a typed verified entry: FEAT-218 has a closure contract and board-tool requires a --ticket-composed run for a HOLDS (refused contract-mismatch: run verified no ticket). Verifier UNTESTED: deep link with the session off page 1 (full-list fallback), pre-r2 answers still carrying encoded_dir, worktree-cwd sessions; type-confused values in allowed chatRef keys still persist (forged-caller only; checkChatRef emits typed values).
