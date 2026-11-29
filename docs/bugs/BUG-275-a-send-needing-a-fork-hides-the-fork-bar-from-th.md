```orchard-ticket
{
  "id": "BUG-275",
  "type": "bug",
  "title": "A send needing a fork hides the fork bar from the user",
  "summary": "A user on a session switched from container to direct mode tried to send, and got a refusal telling them to open the session and use the fork bar, but no fork bar appeared while an unsent queued message existed. The bar only showed after discarding the queued message and reloading the page.",
  "impact_if_we_wait": "The refusal names the fork bar as the remedy, yet the bar is not shown while a queued unsent message exists. The user is stuck unless they find the undocumented workaround of discarding the message and reloading, so a recoverable session reads as broken.",
  "current_need": "When a send is refused with needsFork, the fork bar must be immediately visible and actionable, and the queued message kept so it can be resent after the fork — no discard and no reload required.",
  "severity": "low",
  "area": "composer / fork / UI",
  "reported": "2026-10-25",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-10-24",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A send refused with needsFork shows the fork bar immediately, actionable, with no page reload and no need to discard the queued message.",
    "The queued unsent message is preserved across the fork so it can be resent to the new session.",
    "Must-FAIL: a session in the isolation-changed unresumable state with a queued unsent message reproduces the missing fork bar on send under current behavior."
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

# BUG-275 — A send needing a fork hides the fork bar from the user

## Symptom
User: "terrible UX but it worked". On sending to an old container-mode session after the project was switched to direct, the send was refused with: "Not sent — this session has to be forked before it can continue — open it, use the fork bar, then Send again". No fork bar or fork option was visible. The fork bar only appeared after the user discarded the queued unsent message, reloaded the page, and sent a new message.

## Repro
1. A project was switched container → direct.
2. Open an old container-mode session whose transcript lives only under the `-workspace-<project>` dir.
3. Send a message → refusal: "this session has to be forked before it can continue — open it, use the fork bar, then Send again".
4. Observe: no fork bar / fork affordance is shown while the queued unsent message exists.
5. Discard the queued message, reload the page, send again → the fork bar now appears and the fork works (byte-copies the transcript to a new id).

## Expected
When a send is refused with `needsFork`, the fork bar is immediately visible and actionable, and the queued message is kept to resend after the fork — with no reload and no discard needed.

## Context pack
- The refusal message is emitted around `src/server/index.ts` ~5947.
- `needsFork` is set at `agent-bridge.ts` ~6440 via `explainUnresumable()` in `fork.ts` lines 237–298 (cause: isolation-changed).
- Fork itself works: it byte-copies the transcript to a new id. The defect is purely that the fork affordance is suppressed in the UI while a queued unsent message is present.
- Hypothesis to confirm when worked: the fork bar's render condition is gated such that a pending/queued unsent message hides it, so the very state that produces the needsFork refusal is the state in which the remedy is not shown.

## Status
Filed at the user's request (2026-10-25): "file a bug and leave as is, nothing else." Not being worked on.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-24 — user
- **Filed:** through the board tool; the record was validated before it was written.
