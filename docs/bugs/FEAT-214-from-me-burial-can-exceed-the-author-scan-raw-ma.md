```orchard-ticket
{
  "id": "FEAT-214",
  "type": "feature",
  "title": "from:me burial can exceed the author-scan raw-match ceiling (FEAT-211 P4)",
  "summary": "An author-filtered content scan raises the raw ripgrep-match ceiling to MAX_RAW_MATCHES_FILTERED = 50000 rather than removing it. A lone human hit after 50,100 raw matches of the word — including lines where the word is only in JSON scaffolding (cwd, metadata) — is dropped with truncated:true, which is the burial case from:me exists to solve.",
  "impact_if_we_wait": "The core promise of from:me (dig the human's lone keyword out from under thousands of assistant repetitions) silently fails for the most-repeated words on a large store — the user gets a truncated result and the session is still unfindable.",
  "current_need": "Resolve the author-scan raw ceiling: lift it and rely on the KEPT-hit early-stop plus ripgrep exhaustion, or stop scaffolding-only lines consuming the budget. Tradeoff: lifting scans the full store per burial search, so bound or debounce it.",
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
    "A from:me hit that is the only human occurrence, after >50,000 raw matches of the word, is still returned, on a realistic large-store fixture.",
    "The per-search cost in the burial case (word common for the assistant, rare for the human) is measured, bounded, or debounced off keystrokes.",
    "Plain (non-author) search ceiling behaviour (MAX_RAW_MATCHES) is unchanged.",
    "Lines where the word appears only in JSON scaffolding (cwd, metadata) do not alone exhaust the budget ahead of a real message hit."
  ],
  "code_refs": [
    {
      "path": "src/server/search.ts",
      "symbol": "searchStore",
      "note": "rawCeiling = opts.author ? MAX_RAW_MATCHES_FILTERED : MAX_RAW_MATCHES; the filtered branch RAISES to 50000 rather than lifting. Early-stop is on raw>ceiling OR kept hits>=maxHits."
    },
    {
      "path": "src/server/search.ts",
      "symbol": "MAX_RAW_MATCHES_FILTERED",
      "note": "the 50000 constant to lift/relax"
    }
  ],
  "related": [
    {
      "id": "FEAT-211",
      "note": "parent: author filter; P4 (burial) raw-ceiling gap deferred here",
      "relation": "see_also"
    }
  ],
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

# FEAT-214 — from:me burial can exceed the author-scan raw-match ceiling (FEAT-211 P4)

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-25 — agent
- **Filed:** through the board tool; the record was validated before it was written.
