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
  "work_state": "blocked",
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
  "verification": [],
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
