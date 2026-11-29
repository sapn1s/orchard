```orchard-ticket
{
  "id": "FEAT-213",
  "type": "feature",
  "title": "from:me must exclude native Codex compact-continuation summaries (FEAT-211 follow-up)",
  "summary": "FEAT-211's from:me excludes Claude compact summaries via the isCompactSummary flag, but the Codex search path (judgeCodexLine) has no equivalent guard. A Codex compact summary emitted as a plaintext response_item user message would show as a from:me hit. On current Codex format this is unreachable; the code property is unguarded.",
  "impact_if_we_wait": "If a future Codex rollout format emits the compaction bridge as a plaintext response_item user message, from:me would resurface the exact machinery FEAT-211 promised to hide — the human's keyword buried again — now on the Codex corpus.",
  "current_need": "A structural (not text-heuristic) guard on judgeCodexLine so a Codex compact-continuation summary is excluded from from:me the way isCompactSummary excludes it on the Claude path, proven against a realistic fixture derived from a real Codex rollout.",
  "severity": "low",
  "area": "search / finder",
  "reported": "2026-11-25",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-25",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A Codex compact-continuation summary emitted as a response_item user message is NOT returned by from:me, on a realistic real-rollout fixture.",
    "from:me STILL returns the genuine retained human messages (AGENTS.md, first prompt) in the same rollout — no over-filtering.",
    "Detection is structural (compaction-boundary / marker), never a text heuristic that could drop real human messages.",
    "The current production format (encrypted_content inside type:'compacted') remains correctly skipped."
  ],
  "code_refs": [
    {
      "path": "src/server/search.ts",
      "symbol": "judgeCodexLine",
      "note": "no isCompactSummary equivalent on the Codex path; add a structural guard"
    },
    {
      "path": "src/server/codex-native.ts",
      "symbol": "translateItem",
      "note": "emits plaintext user prose; compaction summary lives in a type:'compacted' record (encrypted_content), skipped today"
    }
  ],
  "related": [
    {
      "id": "FEAT-211",
      "note": "parent: author filter; Claude path done, Codex exclusion deferred here",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "fix",
  "body_slots": {
    "Diagnosis": true,
    "Evidence": true,
    "Implementation notes": true,
    "Verification plan": true,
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

# FEAT-213 — from:me must exclude native Codex compact-continuation summaries (FEAT-211 follow-up)

## Diagnosis

FEAT-211 added a Discord-style `from:me` / `from:ai` author filter to session
content search. Its stated contract is **Claude sessions**: `from:me` returns
only human-typed prose, excluding machinery (tool_result, task-notifications,
command/bash wrappers, interrupt markers, station briefings, and
compact-continuation summaries). For the Claude path a compact summary is
excluded structurally via the `isCompactSummary === true` flag on the transcript
entry (src/server/search.ts judgeLine, proven by scripts/verify-feat-211.mjs
section A).

The FEAT-211 final IV (independent-verify run 01a2131c, openai) returned BROKEN on
exactly ONE finding, which the IV itself tagged UNREACHABLE: `judgeCodexLine`
(src/server/search.ts) can surface a **native Codex** compact-continuation summary
as a `from:me` prose hit, because a Codex rollout carries no `isCompactSummary`
marker to key on and translateItem (src/server/codex-native.ts) emits plain text.
This is a SECONDARY format outside FEAT-211's Claude-session contract. FEAT-211 was
rescoped (WA §N, orchestrator as non-author) to close on the reachable Claude
acceptance; this ticket owns the Codex exclusion.

## Evidence

On-disk shape of a REAL native Codex compaction (verified against
~/.codex/sessions, 6071 local rollouts; a representative one:
2026/11/12/rollout-2026-11-12T08-43-52-01a1ce7f-...jsonl):

- The compaction is a single JSONL record with top-level `type: "compacted"`
  (NOT `type: "response_item"`). Its payload carries `message`,
  `replacement_history[]`, `retained_context`, `window_id`,
  `compaction_response_id`, etc.
- The GENERATED summary lives in `replacement_history` as an item with
  `type: "compaction"` whose text is in `encrypted_content` (opaque base64,
  NOT searchable plaintext). The other replacement_history items are the real
  retained developer/user messages (AGENTS.md, the first user prompt) — those
  ARE genuine human messages and SHOULD remain findable by `from:me`.
- The search path (searchStore) greps raw `.jsonl` lines; `judgeCodexLine`
  parses each match and returns null unless `raw.type === 'response_item'`.
  A `type: "compacted"` record is therefore skipped ENTIRELY, and its summary
  text is encrypted anyway. So an ordinary production Codex compact summary is
  never surfaced as a `from:me` hit.

Scanned 2026/11 compaction rollouts: the generated summary never appears as a
standalone plaintext `response_item` user message. The IV reproduced its finding
only with a HANDCRAFTED rollout that placed summary text as a `response_item`
message with `role: "user"` — an input shape not observed in production emission.

Net: the finding is real as a code property (no structural guard on the Codex
path) but has no demonstrated production trigger on current Codex rollout format.

## Implementation notes

If a future Codex version DOES emit a compact bridge as a plaintext
`response_item` user message, there is no per-message flag like Claude's
`isCompactSummary` to key on. Candidate detections, in preference order:

1. **Boundary tracking (preferred, structural):** when importing/scanning a
   Codex rollout, remember that a `type: "compacted"` (or the `ContextCompaction`
   event_msg item) just occurred, and mark the synthetic bridge message that
   follows it as a non-human continuation (the equivalent of `isCompactSummary`),
   so `judgeCodexLine` can drop it the same way the Claude path does. This keys on
   rollout STRUCTURE, never on message text, so it cannot drop a real human
   message.
2. **Marker propagation:** if the Codex format ever stamps the bridge message
   with its own field, thread that through translateItem into the judged entry.

Explicitly REJECTED: a text heuristic (e.g. "looks like a summary") — it would
risk dropping real human messages and is not a clear-cause safe fix.

## Verification plan

Proof bar before claiming done:
1. Must-FAIL: a REALISTIC fixture built from a REAL Codex rollout containing a
   `compacted` record (truncate/realistic-state, documented as synthetic where
   fabricated) where `from:me <word>` currently surfaces the bridge; show the fix
   drops it to 0.
2. Anti-regression: `from:me` STILL returns the genuine retained human messages
   (AGENTS.md, first prompt) in the same rollout — the fix must not over-filter.
3. Confirm the current production format (encrypted_content inside a
   `type:"compacted"` record) remains correctly skipped.
4. If no production Codex version emits a plaintext bridge response_item, record
   that the fix is a guard against a format that does not yet occur, and keep the
   handcrafted-rollout regression test.

Needs OpenAI-provider verify reset (see MEMORY: BUG-303/307 cross-provider verify
owed ~2026-11-25) for an independent cross-provider pass on the Codex path.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-25 — agent
- **Filed:** through the board tool; the record was validated before it was written.
