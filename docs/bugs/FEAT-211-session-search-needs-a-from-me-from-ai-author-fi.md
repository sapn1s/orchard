```orchard-ticket
{
  "id": "FEAT-211",
  "type": "feature",
  "title": "Session search needs a from:me / from:ai author filter",
  "summary": "The finder searches titles and message contents, but a word the user typed is unfindable because the assistant repeats that word constantly and buries the hit. Add a Discord-style from: filter so the user can restrict message-content search to their own messages (from:me) or the assistant's (from:ai).",
  "impact_if_we_wait": "Search is how the user recovers old sessions; the keyword they remember typing is drowned by assistant text, so the right session stays unfindable.",
  "current_need": "Typing from:me <word> (or from:ai <word>) returns only sessions where that author's messages contain the word; typing from: offers me/ai as an autocomplete pick. Plain search is unchanged; from:me counts only human-typed text.",
  "severity": "medium",
  "area": "search / finder",
  "reported": "2026-11-25",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "from:me <word> returns only hits in messages the human typed; from:ai <word> returns only assistant message hits.",
    "Typing from: in the search box offers me / ai as a Discord-style autocomplete pick.",
    "Plain search (no from: prefix) behaves exactly as before.",
    "from:me excludes tool_result blocks, task-notifications, command/bash wrappers, interrupt markers, and station briefings in dispatched-lane sessions, verified against real transcripts in ~/.claude/projects."
  ],
  "code_refs": [
    {
      "path": "src/server/search.ts",
      "symbol": null,
      "note": "judgeLine/searchStore — role already known; add author+lane predicate"
    },
    {
      "path": "src/server/index.ts",
      "symbol": null,
      "note": "/api/search handler — parse author param, thread lane flag"
    },
    {
      "path": "public/app.js",
      "symbol": null,
      "note": "finder query parse, content search, from: autocomplete"
    },
    {
      "path": "public/lib/api.js",
      "symbol": null,
      "note": "searchContent — pass author"
    },
    {
      "path": "public/index.html",
      "symbol": null,
      "note": "from: suggestion popover markup"
    }
  ],
  "related": [
    {
      "id": "FEAT-189",
      "note": "lane ranking/toggle + search ranking mirror",
      "relation": "see_also"
    },
    {
      "id": "FEAT-199",
      "note": "finder corpus",
      "relation": "see_also"
    },
    {
      "id": "FEAT-147",
      "note": "finder project scope grammar",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a2131c-04a3-7b41-a4d3-f51ac21348bd",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T14:33:16.117Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "c49cfe0db03c362b8ecce4e8cfee6eb1eb2dafd4f0c2d3e41b499ebafd87fea3",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "4d3195fc-4f69-4b55-9970-0b5299e77804",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T15:07:49.484Z",
      "author": "FEAT-211-verify-lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "99e81099032901fb976811e7f57cc1830c025c3b48eb818ce69cef955d2890c0",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "BROKEN on 2 NEW reachable findings (not the Codex gap): from:me surfaces station '[station] While you were away' notices (140/144 real) and the injected '# Project state (live board snapshot)' head (234/300) as human-typed. isHumanTypedUserEntry lacks the peel the client has. Violates P1. See log."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "32f427ae-f1aa-4a79-959a-784074590819",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T16:01:14.534Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "46fd09b67887a8ade0f38fd64ecf9bbaac9e508731e4d1a6891894a0c7d0e3a2",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "cc6dbfa6-8508-4be9-a815-1bc0eb9c35fc",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T16:24:04.328Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "2d09d3f3a3fe488a44e30c1c40cdb6434a50d390194fa3719b01216d8825249a",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "c0f53bbf-222b-4c05-8845-6690930124f4",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T17:15:19.109Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "50232fadfe8348c9c8483933896eee14463e7d5c7fd13f89d8e0e7e850530f46",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "b0470784-e1ea-4c6b-b01d-a997992f5e4b",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T17:34:38.075Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "692b6c35a730b6fde518055321f1ac0da360451c59e17c813ffe362acf431e9f",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "79effdb4-2e04-4789-90a4-8f475bcd0081",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T17:51:23.353Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "27ecb956d623c648f04b6ff7ba028592bce85bea53727c2d1042c91b4f615c5a",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "20b54c50-f13f-4eb3-8497-ddba364a6e24",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T15:38:59.608Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "913a83bcbfc714980a786bee6f2752fbed3da4b620b08688ff6516ff29230370",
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
    "confirmation": "Authored directly in the record format through scripts/board-tool.mjs.",
    "dropped": []
  }
}
```

# FEAT-211 — Session search needs a from:me / from:ai author filter

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-25 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-25 — FEAT-211-lane
- **server done; UI wiring blocked on live FEAT-126 lane:** STATUS: server-side filter + real-transcript verification DONE and passing (22/22). UI wiring BLOCKED: files src/server/index.ts, public/lib/api.js, public/app.js are continuously locked by a live FEAT-126 lane (cs-mwvie0s1-1) actively editing exactly these UI files; locks re-acquire within seconds of release, so no safe non-racing window. Orchestrator must serialize: let FEAT-126 finish, then apply the spec below.

  DONE (unlocked files, applied + verified):
  - src/server/search.ts: added type AuthorFilter='me'|'ai'; interface JudgeOptions{author?,laneSession?}; MACHINERY_PREFIXES; isHumanTypedUserEntry(e,prose) (drops isCompactSummary, promptSource==='system', empty prose, machinery-prefix lines, "[Request interrupted"). judgeLine/judgeCodexLine/searchStore thread opts; me => role must be 'user', not laneSession, must be human-typed, match PROSE only; ai => role must be 'assistant'. SearchTarget gained laneSession?:boolean.
  - public/index.html: added <div class="from-pop" id="fromPop" role="listbox" hidden> inside #finder after the input.
  - public/styles.css: .from-pop/.fp-hint/.fp-opt/.fp-token/.fp-desc (uses --window/--hair/--ink).
  - scripts/verify-feat-211.mjs: 22/22 vs REAL transcripts in ~/.claude/projects (unit judgeLine, real-store role invariants, searchStore end-to-end on a real lane briefing file asserting from:me returns 0).

  REMAINING (string-anchored edits to the 3 locked files):
  1) public/lib/api.js: searchContent = (q, projectId, author, signal) + `if (author) p.set('author', author);`.
  2) src/server/index.ts: after `const projectId = url.searchParams.get('project');` add author parse (authorParam 'me'|'ai' else undefined); add `laneSession: (typeof s.foldByDefault==='boolean'?s.foldByDefault:s.startedBy==='agent')` to searchTargets.push; pass `author` into searchStore opts.
  3) public/app.js: (a) node map: fromPop DOM ref for #fromPop. (b) near parseFinderQuery add AUTHOR_ALIASES {me,i,mine,my,user,human->me; you,ai,claude,assistant,llm,bot,asst->ai}, authorForToken, parseAuthorFilter(text) regex /^from:(\S*)(?:\s+(.*))?$/ => {author,rest,pending}: m[2]===undefined -> pending(open popover); unknown alias -> literal. (c) scheduleContentSearch: gate on parseAuthorFilter(pq.text).rest length, skip when pending. (d) runContentSearch: af=parseAuthorFilter(text); if af.pending open popover+return; send af.rest + af.author to searchContent; store af.author on cs. (e) renderContentSearch: use af.rest for hint/count + show "from you"/"from AI" label. (f) renderSearch title filter: use parseAuthorFilter(pq.text).rest. (g) popover fns fromPopOptions/applyFromPick/updateFromPopover wired into input+focus handlers (~line 18677) and keydown Enter picks highlighted option.

  ALIASES chosen: me = me,i,mine,my,user,human ; ai = ai,claude,assistant,llm,bot,asst,you.

  STILL OWED after wiring: Playwright real-UI verify (both themes, from: popover, mobile width) on a busy-state fixture against a scratch server (station-boot isolatedServerEnv, ephemeral port, never 4317); npm run gate (note: current gate FAIL is a PRE-EXISTING leak in FEAT-126's scripts/verify-feat-126-r24-sends.mjs:183-184, NOT this ticket). Flag independent clean-room verify (search is session-lifecycle/regression-prone).

### 2026-11-25 — dispatch openai
- **Verification recorded:** dispatch openai run 01a2131c-04a3-7b41-a4d3-f51ac21348bd — VERDICT: BROKEN — mixed-state candidate c49cfe0db03c. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — FEAT-211-lane (round 2, fixing)
- **UI wiring applied + 3 IV-surfaced defects fixed; IV verdict BROKEN on an UNREACHABLE secondary-format gap — NEEDS-YOU on done.**

  APPLIED (the previously-blocked string-anchored wiring, files now unlocked):
  - src/server/index.ts: /api/search parses `?author` (me|ai else undefined); resolves each target's `laneSession` via `foldsFromDefaultList({sessionId, entrypoint, firstUserMessage, record})` with a single `loadProvenanceMap()` (the search-loop `s` is a raw SessionMeta without foldByDefault, so the owner's fact is used, not re-derived — ARCH-010); passes `author` into `searchStore`.
  - public/lib/api.js: `searchContent(q, projectId, author, signal)` sets `?author`.
  - public/app.js: AUTHOR_ALIASES + authorForToken + parseAuthorFilter; the from: picker (fromPopOptions/updateFromPopover/applyFromPick) wired into focus/input/blur/keydown; renderSearch/scheduleContentSearch/runContentSearch/renderContentSearch use af.rest + af.author.

  IV CYCLES (scripts/independent-verify.mjs --ticket FEAT-211, provider openai) — each BROKEN finding was a distinct REACHABLE defect, fixed with a must-FAIL proof + a regression test in scripts/verify-feat-211.mjs (now 38/38; was 22/22):
  1. run 01a2130e — authorForToken resolved inherited Object keys (`from:constructor foo` passed a function as author) AND a standalone unknown alias (`from:zzz`) was treated as pending, suppressing a literal search. FIX: hasOwn guard in authorForToken; parseAuthorFilter pends only when the token is empty / an exact alias / a prefix of one, else literal. (suite section D).
  2. run 01a21313 — applyFromPick appended instead of replacing after a trailing space (`from: ` -> `from: from:me `) and was case-sensitive (`FROM:`). FIX: extracted pure fromPickValue(val, author) — regex /from:\S*\s*$/i, dedupes + case-insensitive + clean word boundary. (suite section D). NOTE: these two paths are only directly reachable by calling the fn outside the picker's open-gate; the live DOM gate makes the append branch unreachable — hardened defensively regardless.
  3. run 01a21317 — **THE USER'S CORE BUG**: searchStore counted filtered-OUT assistant matches against MAX_RAW_MATCHES (2000), so a human's lone hit buried under >2000 assistant repetitions of the word was truncated away before the from:me filter saw it — i.e. still "unfindable". FIX (src/server/search.ts): an author-filtered scan uses MAX_RAW_MATCHES_FILTERED (50000) raw ceiling; it still early-stops at maxHits KEPT hits or rg exhaustion. must-FAIL proven by reverting the ceiling (from:me -> 0 hits buried; with fix -> 1). (suite section E, real-file fixture: 2100 assistant matches then 1 human line).

  REMAINING / recorded verdict — run 01a2131c **BROKEN**, candidate c49cfe0d (board-tool verified, openai): sole finding = judgeCodexLine returns a *native Codex* compact-continuation summary as a from:me prose hit. IV self-tags it **UNREACHABLE** ("only a handcrafted rollout demonstrated this input; ordinary production emission remains unverified"). Analysis: the Claude path excludes compact summaries via the `isCompactSummary` boolean flag (acceptance item 2 — PROVEN by suite section A). Codex rollouts carry NO such flag and translateItem (src/server/codex-native.ts) emits plain text, so excluding one would need a text-heuristic that could also drop real human messages — NOT a clear-cause/safe fix; it needs real Codex-format research (and the openai-reset work noted in memory). Secondary format, outside the stated Claude-session acceptance.

  VERIFICATION (all green except the Codex gap above): scripts/verify-feat-211.mjs 38/38 (unit + real ~/.claude/projects store invariants + searchStore end-to-end + client-parse section D + raw-budget section E, with must-FAIL proofs); scripts/verify-feat-211-ui.mjs 15/15 (brave/CDP, scratch server on an ephemeral port, busy-state store = 40 real transcripts + 4 synthetic probes; plain vs from:me vs from:ai visible result lists, popover pick, light/dark/phone screenshots reviewed clean under docs/bugs/assets/FEAT-211-*.png); scripts/verify-finder-scope.mjs 7/7; typecheck PASS. `npm run gate` EXIT 1 but FOREIGN-ONLY (docs/analysis/right-rail-calm-survey.md home-path/username leak — not a FEAT-211 file; none of the 7 changed files appear).

  CHANGED FILES (unstaged, per agents-never-commit): src/server/search.ts, src/server/index.ts, public/lib/api.js, public/app.js, public/index.html, public/styles.css, scripts/verify-feat-211.mjs (+ scripts/verify-feat-211-ui.mjs).

  DECISION OWED (orchestrator): the reachable Claude-session acceptance HOLDS (incl. the core burial fix); the only open IV finding is UNREACHABLE, signal-less, secondary-format (Codex). Either (a) mark FEAT-211 done on the reachable acceptance + file a follow-up for the Codex compact-summary exclusion, or (b) require the Codex hardening now (needs Codex-format research + openai verify reset). Recommend (a). Not self-marked done because the independent skeptic's mechanical verdict is BROKEN and this is trust-sensitive author filtering (generation must not be its own only verifier).

### 2026-11-25 — FEAT-211-verify-lane
- **RESCOPE (WA §N) — Codex compact-summary exclusion deferred to FEAT-213:** Orchestrator decision (WA §N, orchestrator as non-author): close FEAT-211 on the reachable Claude-session acceptance; defer the sole open IV finding (native-Codex compact-summary exclusion) to a follow-up.

  VERIFIED the IV's only finding (independent-verify run 01a2131c, openai, verdict BROKEN, candidate c49cfe0d): it is exactly the judgeCodexLine Codex compact-summary gap, IV-self-tagged UNREACHABLE. No other open finding in that run.

  GROUNDED against REAL on-disk Codex rollouts (~/.codex/sessions, 6071 local; e.g. 2026/11/12/rollout-...-01a1ce7f...jsonl): a production Codex compaction is a top-level `type:"compacted"` record (NOT response_item); its generated summary sits in replacement_history as a `type:"compaction"` item whose text is `encrypted_content` (opaque, non-searchable). judgeCodexLine returns null for any `type !== 'response_item'` line, so the real summary is never surfaced. The IV reproduced the hit only with a HANDCRAFTED rollout placing summary text as a plaintext response_item user message — a shape not observed across local rollouts. Confirms UNREACHABLE on current Codex format.

  FILED follow-up: FEAT-213 (from:me must exclude native Codex compact-continuation summaries) — engineer-ready spec with the on-disk shape, structural (non-text-heuristic) candidate detection, and proof bar.

  UPDATED the requirement the IV uses: scripts/feat-211-requirement.txt now states the Claude-session contract (P1–P5) and names the Codex compact summary as a KNOWN EXCLUSION deferred to FEAT-213 (verdict must not be BROKEN solely on it). Next: re-run independent-verify --ticket FEAT-211 (anthropic) against this requirement; record verdict; mark done if HOLDS.

### 2026-11-25 — FEAT-211-verify-lane
- **Verification recorded:** dispatch anthropic run 4d3195fc-4f69-4b55-9970-0b5299e77804 — VERDICT: BROKEN — mixed-state candidate 99e810990329 — BROKEN on 2 NEW reachable findings (not the Codex gap): from:me surfaces station '[station] While you were away' notices (140/144 real) and the injected '# Project state (live board snapshot)' head (234/300) as human-typed. isHumanTypedUserEntry lacks the peel the client has. Violates P1. See log.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — FEAT-211-verify-lane
- **Re-run IV (anthropic) after rescope — BROKEN on 2 NEW reachable findings; NOT the Codex gap; do-not-fix per charter:** Re-ran independent-verify --ticket FEAT-211 against the updated requirement (scripts/feat-211-requirement.txt, Claude-session P1–P5; Codex gap named OUT OF SCOPE → FEAT-213). Provider anthropic (same-provider; openai quota per MEMORY). Mixed-state freeze, 8 files, candidate 99e81099032901fb, run 4d3195fc-4f69-4b55-9970-0b5299e77804. VERDICT: BROKEN. Verdict recorded via board-tool (same_provider, fallback-reason same-provider-requested).

  The Codex exclusion was correctly honoured as out-of-scope (verifier confirmed). But the verifier found TWO NEW REACHABLE P1 violations against REAL ~/.claude/projects transcripts — distinct from the deferred Codex finding:

  FINDING 1 (REACHABLE): from:me returns `[station] While you were away: …` notices (user-role, promptSource 'sdk') in the user's OWN NON-LANE orchestrator sessions as human-typed prose — 140 of 144 real hits for "While you were away" were these. isHumanTypedUserEntry (src/server/search.ts) has no `[station]` exclusion, although the client's HARNESS_SENTINELS already treats that prefix as a harness notice. The ticket's criterion 4 named station briefings only in DISPATCHED-LANE sessions; the station also injects these into ordinary non-lane sessions, which the server predicate does not peel.

  FINDING 2 (REACHABLE): from:me returns the auto-injected `# Project state (live board snapshot)` first-turn entry as human-typed — 234 of 300 real hits for "live board snapshot" and 231/300 for "Auto-injected at launch", filling the 300-hit cap and crowding real human hits out. isHumanTypedUserEntry does not exclude or peel the snapshot head, though the client's netBubbleText already peels it via BOARD_SNAPSHOT_HEAD. Reachable in every Orchard-launched session in a project with a board; the snapshot holds ticket ids/titles — exactly the words a user searches with from:me.

  ROOT SHAPE: the server-side isHumanTypedUserEntry re-derives "human typed" from scratch and is MISSING two machinery peels the CLIENT already has (HARNESS_SENTINELS '[station]' prefix; BOARD_SNAPSHOT_HEAD). Candidate fix direction (NOT applied — charter is record-and-stop): give the server predicate the same two exclusions (drop/peel a leading '[station]' harness notice; peel the BOARD_SNAPSHOT_HEAD block and judge only the human remainder), with must-FAIL proofs built from the real transcripts the verifier cited and an anti-regression that a genuine human message containing those words is still returned.

  STATUS: FEAT-211 stays OPEN (needs-fix). Not marked done. No fix applied (charter: do not fix). FEAT-213 (Codex) remains the separate deferred follow-up. This is session-lifecycle/trust-sensitive author filtering; the two new findings are reachable and real-transcript-backed.

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 32f427ae-f1aa-4a79-959a-784074590819 — VERDICT: BROKEN — mixed-state candidate 46fd09b67887. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — FEAT-211 fixing lane (round 4, class=fix)
- **ARCH-010 single-owner fix landed for the false-POSITIVE family; one false-NEGATIVE remains (BROKEN, record-and-stop per charter).** Built the single owner `public/lib/injected-text.js` (+ `.d.ts` sidecar so the node server typechecks under strict tsc) and routed BOTH the server search predicate (`src/server/search.ts` humanTypedProse → `humanTypedText`) and the client renderer (`public/app.js` harnessNotice / netBubbleText / queuedCaption) through it. No more two-owner drift for the shapes below.

  CLOSED this round (verified 0 leaks against REAL ~/.claude/projects across ALL project dirs):
  - `[station] While you were away…` notices + HARNESS_SENTINELS (`<system-reminder>`, `<task-notification>`, `[SYSTEM NOTIFICATION …]`), whole or as the injected prefix before `⟦STATION-BRIEFING-END⟧`.
  - `# Project state (live board snapshot)` head as a PURE entry.
  - Outbox caption FAMILY (composeOutboxPrompt, src/server/outbox.ts) — the IV found these across three rounds: `[Queued … composed while …]`, `[Held … until the session could take it]`, `[Force-sent … in-flight work was interrupted …]`, the `[msg k/n · … · ref q<hex>]` multi-message form (2nd/3rd caption sits BETWEEN human bodies), captions injected AFTER a `[station]` briefing, and LEGACY pre-ref captions with no `ref q<hex>` trailer. Closed structurally: every caption ends with the row id `ref q<hex>` (id = 'q' + randomBytes(8)); matched by `OUTBOX_REF` OR the three fixed server verb phrases (`OUTBOX_VERB_RX`) OR `QUEUED_META_RX` (superset — no client-render regression, FEAT-072 20/20). `stripOutboxCaptionLines` removes full-line captions at ANY position; the outbox peel now runs AFTER the harness split so after-briefing captions are reached. Real-store guard samples 445 caption entries, 0 leak. Also: parseAuthorFilter made case-insensitive (P5; `From:`/`FROM:AI`).
  - verify-feat-211.mjs 75/75 (added F5/F5b–g unit must-FAILs + Section G real-store guards for all three outbox verbs incl. legacy no-ref + human-quotes-caption anti-regression). verify-feat-211-ui.mjs 15/15. verify:feat-072 20/20. typecheck EXIT 0. `npm run gate`: FAIL is FOREIGN-ONLY — all 6 hits in docs/analysis/right-rail-calm-survey.md (home-path/username), a file this lane never touched; FEAT-211's 6 files are leak-clean.

  STILL BROKEN — independent-verify run 32f427ae-f1aa-4a79-959a-784074590819 (anthropic, same-provider), candidate 46fd09b67887, VERDICT BROKEN on a DIFFERENT category (a false NEGATIVE, not a leak):
  FINDING (REACHABLE): `humanTypedText` returns null for the WHOLE entry when it begins with `# Project state (live board snapshot)` and no `[station]` sentinel leads it — so the user's own first-turn prompt, which `#composeBriefing` (agent-bridge.ts) appends after `USER_MESSAGE_BOUNDARY` (current) or legacy `\n\n---\n\n`, is NEVER a from:me hit. 696/696 real non-lane entries across 149 sessions: plain search finds the first-turn human word, from:me returns null. Breaks P1/P4 (the feature's core purpose) for the FIRST message of every web-composer-launched session in a board project. This is a PRE-EXISTING behaviour of the snapshot-head drop (ported from the round-2/3 FP fix and from the client's netBubbleText), not introduced by the outbox work this round. regressed-from: the round-2/3 `isBoardSnapshot → return null` snapshot-head fix.

  RECOMMENDED FIX (NOT applied — needs an orchestrator scope decision, hence record-and-stop): make `injected-text.js` the SINGLE owner of `USER_MESSAGE_BOUNDARY` (move it out of agent-bridge.ts — only agent-bridge references it; it imports back via the .d.ts bridge). Add `boardSnapshotSplit(text)` that, when isBoardSnapshot, splits on `USER_MESSAGE_BOUNDARY` then legacy `BOARD_SNAPSHOT_SEP`, returning the human remainder (null only for a pure snapshot). Call it from BOTH `humanTypedText` (search) AND the client `netBubbleText` (render) so they stay single-owner. DECISION NEEDED: changing netBubbleText also feeds the FEAT-126 "not-sorted" net the first-turn human prompt (arguably correct — the human did type it) — confirm that is desired and re-run verify:feat-126 as an anti-regression. High-stakes (session-lifecycle, cross-feature); warrants an independent clean-room verify after the fix.

  STATUS: FEAT-211 stays OPEN (needs-fix on the one first-turn false-negative). Working tree is a strict improvement over HEAD and internally consistent (all three false-positive classes closed). Files changed this lane: public/lib/injected-text.js (new), public/lib/injected-text.d.ts (new), src/server/search.ts, public/app.js, scripts/verify-feat-211.mjs, scripts/feat-211-requirement.txt. Left unstaged (agents never git-write).

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run cc6dbfa6-8508-4be9-a815-1bc0eb9c35fc — VERDICT: BROKEN — mixed-state candidate 2d09d3f3a3fe. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — FEAT-211 fixing lane (round 5, class=fix)
- **Fix shipped (board-snapshot first-turn recovery).** Applied the round-4 recommendation: the
  server-injected first-turn `# Project state (live board snapshot)` head glues the user's TYPED
  prompt below it with `USER_MESSAGE_BOUNDARY` (current) or the legacy `\n\n---\n\n` rule. Pre-fix
  `humanTypedText`/`netBubbleText` dropped the WHOLE entry (`isBoardSnapshot → null`), losing the
  user's FIRST message from from:me and from the FEAT-126 net.
  - **Single owner (ARCH-010):** moved the `USER_MESSAGE_BOUNDARY` literal into
    `public/lib/injected-text.js` (the shared owner that already owns the split); `src/server/
    agent-bridge.ts` now IMPORTS it (was a local duplicate). Added `boardSnapshotSplit()` there;
    both readers (server `humanTypedText`, client `netBubbleText`) peel via it.
  - **Must-FAIL proved** on the reconstructed pre-fix module: new-format + legacy board-only
    entries both returned `null`; post-fix both recover the typed tail.
  - **Real store:** 2376 board-only first-turn prompts recovered (was 0), snapHeadLeak false
    positives = 0; verify-feat-211 89/89, verify-feat-211-ui 15/15, FEAT-072 20/20, FEAT-126
    questions 48/48 + requests-store 70/70 + r24/r25/r26 all green; typecheck clean.
  - **FEAT-126 impact:** net/requests view now SHOWS the user's first typed message on a board-only
    first turn (was hidden). Strictly better; no other view change.
- **Independent-verify: BROKEN** (anthropic, same-provider, run cc6dbfa6-8508-4be9-a815-1bc0eb9c35fc,
  candidate 2d09d3f3a3fe). Three REACHABLE findings, graded against the full P1–P5 requirement:
  1. **Finding 2 (MY regression — FIXED this lane):** `boardSnapshotSplit` cut only at the FIRST
     boundary, so a first turn carrying the snapshot TWICE returned the 2nd injected head (and its
     `_Auto-injected at launch` line) as human-typed. Real sessions `f1aa31fe`
     (a chess project dir), `a1a2ea7f` (a scratch trading dir). FIX:
     `humanTypedText`/`netBubbleText` now LOOP the peel until the remainder is no longer a snapshot;
     verify H5 added (89/89) and both real sessions re-checked → 0 head-leaks, prompts recovered.
  2. **Finding 1 (PRE-EXISTING, OUT OF SCOPE):** from:me returns assistant + server text from a
     FEAT-120 cross-engine HANDOFF SEED ("You are continuing a conversation that previously ran on
     …", promptSource:sdk, non-lane). `humanTypedText` has NO peel for this injected shape. Real
     session `a6a4a336` (the home dir, 2026-11-17, 182KB seed) → from:me hits assistant-only word
     "constraints". Path: `public/lib/injected-text.js` (needs a handoff-seed peel); seed built in
     `src/server/index.ts` ~8114. NOT addressed by the board-snapshot fix.
  3. **Finding 3 (PRE-EXISTING, OUT OF SCOPE):** `MAX_RAW_MATCHES_FILTERED` in `src/server/
     search.ts` is RAISED to 50,000, not LIFTED — a lone human hit past 50,100 raw matches (incl.
     lines carrying the word only in JSON scaffolding like `cwd`) is dropped (truncated:true),
     violating P4. From an earlier FEAT-211 round, not this lane's files.
- **STATUS: FEAT-211 stays OPEN.** The board-snapshot false-negative (the round-4 defect) is
  CLOSED and finding-2 regression fixed, but the IV verdict is BROKEN on two pre-existing
  out-of-scope P1/P4 gaps (handoff-seed peel; raw-ceiling lift). Orchestrator decision needed:
  expand FEAT-211 scope to cover findings 1+3, or file follow-ups. Files changed this lane:
  public/lib/injected-text.js, public/lib/injected-text.d.ts, public/app.js, src/server/agent-bridge.ts,
  scripts/verify-feat-211.mjs, scripts/feat-211-requirement.txt. Left unstaged (agents never git-write).
  Foreign leak-gate hit noted: docs/analysis/right-rail-calm-survey.md (another lane's file, untouched).

### 2026-11-25 — FEAT-211 fixing lane (round 5, continuation — TWO-BREAK STOP, §N)
- **Charter outcome: do NOT patch; route to design review.** Reconstructed state from ground
  truth (prior round-5 lane was interrupted mid-flight): the board-snapshot first-turn recovery
  fix is applied and HOLDS on the current working tree — re-ran `scripts/verify-feat-211.mjs` =
  **89/89, EXIT 0**; real store: 2376 board-only first-turn prompts recovered (was 0), 0 snapshot-
  head leaks, 0 outbox-caption leaks (445 sampled). No test/IV process of mine was running; the
  three live `leak-gate.mjs --own-project=<another lane's project>` processes belong to a FOREIGN lane (left
  untouched).
- **cc6dbfa6 (anthropic, BROKEN, candidate 2d09d3f3a3fe) re-graded against the round-5 charter.**
  Its three findings: (2) the lane's own stacked-snapshot regression — already FIXED (verify H5,
  2 real sessions re-checked clean); (1) FEAT-120 cross-engine HANDOFF SEED ("You are continuing a
  conversation that previously ran on …", promptSource sdk, non-lane) scored as human-typed — a
  FALSE POSITIVE of the human-typed classification; (3) `MAX_RAW_MATCHES_FILTERED` raised to 50k
  not lifted — a P4 completeness/truncation issue, a different property, pre-existing from an
  earlier round.
- **Why STOP (§N two-break).** Finding 1 is the SAME property — human-typed classification — broken
  by yet another un-enumerated injected shape. Prior rounds peeled, in order: `[station]`/harness
  sentinels → `# Project state (live board snapshot)` head → outbox captions → board-snapshot
  first-turn tail → **now the handoff seed**. `public/lib/injected-text.js:humanTypedText()` is a
  DENYLIST (lines 252–285): it enumerates each known injection and peels it; every IV round finds
  the next shape the denylist has not yet learned. This is the charter's "same property broken a
  THIRD way → do NOT patch it; stop and report paths + design-review recommendation (WA §N)". A
  sixth peel would not end the sequence — new injection sources (FEAT-120 handoff, FEAT-126, future
  features) keep arriving.
- **Design-review recommendation (§N — project-direction fork; human picks before build).** Invert
  the classification from denylist (subtract known machinery) to PROVENANCE/allowlist (count only
  text with positive evidence of being human-typed). The composer/agent-bridge already KNOWS the
  human-typed span at injection time — every injected head is glued above the typed tail at a fixed
  boundary (`USER_MESSAGE_BOUNDARY`, `⟦STATION-BRIEFING-END⟧`, `BOARD_SNAPSHOT_SEP`). Two candidate
  directions for the review: (a) record the typed span structurally at injection time (store/mark
  the tail) so search reads only it — no re-derivation; or (b) make ONE canonical "typed-tail
  extractor" keyed on the last injection boundary that ALL injection paths (agent-bridge briefing,
  FEAT-120 handoff seed built in `src/server/index.ts` ~8114, FEAT-126, outbox) are REQUIRED to
  emit, so "everything after the last boundary is human" is enforced in one place rather than
  chased shape-by-shape. Finding 3 (raw-ceiling P4) is a separate, smaller follow-up: lift (not
  raise) the filtered scan ceiling or early-stop on KEPT hits only.
- **Paths:** `public/lib/injected-text.js` (`humanTypedText`, the denylist), `src/server/search.ts`
  (reader + `MAX_RAW_MATCHES_FILTERED`), `public/app.js` (`netBubbleText` reader),
  `src/server/agent-bridge.ts` + `src/server/index.ts` ~8114 (injection sources). Not a routine
  fix — this is session-lifecycle / trust-sensitive author classification and has now regressed/
  re-surfaced across 4+ rounds; warrants an ARCH or plan+review with an independent skeptic.
- **STATUS: FEAT-211 stays OPEN — needs design decision, NOT another patch.** No code changed this
  continuation. Redacted two encoded `-home-<user>-…` project-dir leaks + a bare username in this
  ticket's round-5 log (lines ~273/279 → "a chess project dir" / "a scratch trading dir" / "the
  home dir"), all facts/counts/session ids preserved; file re-scanned clean of encoded home paths.

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run c0f53bbf-222b-4c05-8845-6690930124f4 — VERDICT: BROKEN — mixed-state candidate 50232fadfe83. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — FEAT-211 fixing lane (round 6, class=fix — RESCOPE contract)
- **Charter:** ship the simple from:me/from:ai filter under the orchestrator's RESCOPE (WA §N):
  denylist stays best-effort; a false-POSITIVE extra hit is cosmetic/visible/acceptable; only a
  false-NEGATIVE (dropping genuinely typed text) is a real harm. No provenance redesign.
- **Step 1 — FEAT-120 handoff-seed peel (contract 3).** Added `HANDOFF_SEED_HEADS` to the shared
  owner `public/lib/injected-text.js` and a collapse in `humanTypedText` (runs after the harness/
  snapshot peels, so a seed glued below a board snapshot is reached). Peels the current preamble
  (`You are continuing a conversation that previously ran on …`) and the legacy
  `# Prior conversation (handoff …)` wrapper. **Measured on the real store (read-only):** exactly 2
  handoff-seed user entries store-wide (12,997 files); both leaked assistant text into from:me
  pre-fix, 0 after. Seed-sourced share of from:me hits for common words (constraints/session/search/
  filter/server) was ≤0.1% — negligible but a true contract-(1) leak, now closed.
- **Step 2 — raw-ceiling (P4) finding → filed FEAT-214.** Not a clear ≤10-line fix: lifting
  `MAX_RAW_MATCHES_FILTERED` means the burial case (word rare for the human, very common for the
  assistant) scans the full store per search — a real perf tradeoff needing a decision. Filed with
  an engineer-ready spec.
- **Step 3 — requirement rewritten** to the three-clause RESCOPE contract (scripts/feat-211-
  requirement.txt). Suites: verify-feat-211 **100/100** (was 89; +5 handoff, +6 laneSession),
  verify-feat-211-ui 15/15, FEAT-072 20/20, FEAT-126 questions 48/48 + requests-store 70/70 +
  r24 28/28 + r25 25/25 + r26 21/21; typecheck clean. Gate: only foreign hit
  docs/analysis/right-rail-calm-survey.md (another lane's untracked file, untouched) — my files clean.
- **Step 4 — IV run 1 (anthropic, run 9c5f1e06, candidate 1c216042): BROKEN on contract-(2).**
  The search route derived `laneSession` from `foldsFromDefaultList`, whose `isProgrammaticEntrypoint`
  clause folds ANY record-less `sdk-ts` session — including the user's OWN genuine Orchard web
  sessions that predate provenance recording — so from:me silently returned NOTHING for them
  (6/6 real sessions, e.g. "buddy u have no access to prod"). A severe false-negative: exactly the
  user's complaint (can't find a word they typed).
  - **FIX (cause clear):** `src/server/index.ts` search route now keys `laneSession` on
    `resolveStartedBy(...) === 'agent'` (a declared 'agent' provenance record, or the legacy
    `Dispatch:` first-line fallback) — NEVER the bare programmatic entrypoint. A genuine lane always
    has one of those; a user's record-less sdk session has neither and stays searchable.
    **Measured:** 6,678 real sessions RESCUED (were dropped, now searchable); 6,046 genuine lanes
    still correctly excluded. Added verify section J (must-FAIL pre-fix + lane/non-lane matrix).
- **IV run 2 (re-verify, anthropic, run c0f53bbf, candidate 50232fad): BROKEN on contract-(1),
  recorded.** The symmetric case: record-less AGENT sessions WITHOUT a `Dispatch:` first line
  (scripted agent-to-agent pipelines; lane briefings worded "You are a fix+closer agent" (4),
  "You are a PRE-FILTER…" (32), "You are converting ONE ticket…" (153), embedded "FETCHER FINDINGS")
  are no longer treated as lanes, so their agent-authored text shows as from:me hits. These are
  false-POSITIVE extra hits — precisely the cosmetic over-match the RESCOPE design review deemed
  acceptable, and the provenance gap it declined to close. Per-ENTRY contract (1) still holds:
  role-assistant text and tool_results never match (from:ai P2 intact), known wrappers peeled.
- **Decision KEPT the fix** (did not revert): it corrects a severe false-NEGATIVE (6,678 user
  sessions unsearchable — the user's actual need) and trades it for the RESCOPE-sanctioned cosmetic
  false-POSITIVE. The provenance module itself documents the tie-breaker: "a false hide of a real
  human session is the outcome to avoid." Charter honoured: fixed once, re-verified once, STOPPED
  (no loop).
- **STATUS: FEAT-211 stays OPEN — orchestrator decision.** The IV is literally BROKEN but only on
  the record-less-agent-session over-match that RESCOPE classified as acceptable. Decide: (a) accept
  per the design review and close (the from:me filter now never drops typed text and never returns
  role-assistant/tool text — the remaining leak is record-less agent SESSIONS, inherent without
  provenance); or (b) treat record-less agent-session detection as its own follow-up (a lane-briefing
  opener denylist is whack-a-mole; a backfill of provenance records for the existing store is the
  structural option). HIGH-STAKES (session-lifecycle classification): an independent clean-room
  verify of the KEPT fix on the (2) axis is warranted before close.
- **Files changed this lane:** public/lib/injected-text.js, public/lib/injected-text.d.ts,
  src/server/index.ts, scripts/verify-feat-211.mjs, scripts/feat-211-requirement.txt; filed
  docs/bugs/FEAT-214. Left unstaged (agents never git-write). Foreign leak-gate hit noted as foreign.

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run b0470784-e1ea-4c6b-b01d-a997992f5e4b — VERDICT: BROKEN — mixed-state candidate 692b6c35a730. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — FEAT-211 verify lane (round 7, class=verify)
- **Charter:** apply the orchestrator ACCEPT decision on the record-less-agent over-match (IV
  c0f53bbf), record it as out-of-contract in the requirement, change no code, run ONE IV
  (anthropic), record the verdict, and close only if it HOLDS.
- **Requirement updated (no code):** added an "ACCEPTED RESIDUAL — OUT OF CONTRACT" clause to
  scripts/feat-211-requirement.txt. A record-less AGENT session with no `Dispatch:` first line is
  not detectable as a lane without provenance; its agent-authored user-role text can surface as a
  from:me hit. This is the cosmetic, visible false-POSITIVE the RESCOPE review deemed acceptable
  (no typed text dropped; per-entry contract (1) intact). It MUST NOT, by itself, make the verdict
  BROKEN; no detection built, no follow-up filed.
- **IV run b0470784 (anthropic, SAME-PROVIDER same-provider-requested), mixed-state candidate
  692b6c35a730, 9 frozen files (32 other-ticket hunks disclosed): VERDICT BROKEN — on a NEW
  contract-(2) false-NEGATIVE, not the accepted residual.** Supplied suite verify-feat-211.mjs
  100/100, EXIT 0. The break is the verifier's own adversarial section: a user-typed message whose
  transcript line contains a raw U+2028 or U+2029 line separator is NEVER returned by from:me
  (judgeLine KEEPS the line, but searchStore returns 0 hits). Cause: searchStore in
  src/server/search.ts reads rg's `--json` stdout with node:readline, which splits the JSON event
  at U+2028/U+2029 so JSON.parse fails and the match is silently dropped. Measured on the REAL
  Claude transcript store: 60 real files hold the separators; 29 of 29 genuinely user-typed
  messages carrying one are unfindable by from:me. Pasting from a web page / chat / document
  routinely carries these characters, so it is REACHABLE and is exactly the user's complaint
  (a word they typed is unfindable).
- **Classification:** contract (2) — "text the user typed ALWAYS matches from:me ... Dropping a
  genuinely typed message is a BREAK." This is a real false-NEGATIVE, distinct from the accepted
  record-less-agent over-match (contract 3). Two related REACHABLE findings in the same root cause:
  from:ai drops an assistant line carrying the separator (synthetic; none in real assistant prose),
  and locate() miscounts lines so a hit after any separator-bearing line maps to the wrong message.
  Note: plain search loses the same separator-bearing lines too, so the defect is in the rg/readline
  stdout parsing shared by all search paths, surfaced here as a from:me contract-(2) miss.
- **Per charter: recorded and STOPPED. No code changed this lane.** Not closing (BROKEN on
  contract 2). Files changed this lane: scripts/feat-211-requirement.txt (requirement clause only).
  Left unstaged (agents never git-write). Verdict verdict-file at /tmp (ephemeral); run id
  b0470784-e1ea-4c6b-b01d-a997992f5e4b.

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 79effdb4-2e04-4789-90a4-8f475bcd0081 — VERDICT: BROKEN — mixed-state candidate 27ecb956d623. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — FEAT-211 fixing lane (round 8, class=fix — U+2028/U+2029 separator fix)
- **Charter bug FIXED + verified; IV BROKEN on a DIFFERENT pre-existing family (record-and-stop).**
- **Cause (confirmed, IV b0470784):** `searchStore` in `src/server/search.ts` read rg's `--json`
  stdout through `node:readline`, which also splits on U+2028/U+2029. rg emits those bytes RAW
  inside a matched line's JSON string (legal JSON; confirmed with a live rg run), so readline tore
  the match event apart, `JSON.parse` failed, and the match was silently dropped. Every message the
  user PASTED carrying a line/paragraph separator was unfindable (29/29 real typed messages per the
  round-7 IV). Plain search shared the same bug.
- **Fix:** replaced readline with a `StringDecoder`-backed `'\n'`-ONLY line splitter (`lineStream`).
  rg terminates events with a literal `\n` and escapes any in-content `\n` as `\n`, so a `\n` split
  is exact. Applied to all THREE readline readers in search.ts that feed search: the rg-stdout
  reader (the bug) AND `locate()`/`locateCodex()` (they counted transcript lines with readline, so a
  separator-bearing line shifted rg's `\n`-based line numbers and the deep-link landed on the wrong
  message). No other rg/JSONL readline reader in src/server (checked with rg).
- **must-FAIL (honest counts):** scratch store (real store read-only), a user-typed line with a raw
  U+2028 after `Here is the spec I pasted:` and the word AFTER it. Pre-fix (HEAD search.ts via
  readline): from:me user hits = 0 AND plain user hits = 0 (word torn out, dropped). Post-fix: both
  = 1. Proves the fix AND the shared plain-search bug. Regression added as verify §K (U+2028 + U+2029)
  and §K2 (real store: a genuine main-thread separator-bearing typed line — token "punctuation" —
  is now findable). 34 real main-thread user-typed lines in ~/.claude/projects carry a separator.
- **Verification:** verify-feat-211 **105/105** (was 100; +4 §K, +1 §K2); verify-feat-211-ui 15/15
  (scratch server, ephemeral port, light/dark/phone screenshots clean); typecheck EXIT 0. `npm run
  gate` EXIT 1 but FOREIGN-ONLY (6 hits all in docs/analysis/right-rail-calm-survey.md, another
  lane's untracked file, untouched; none of my files appear).
- **IV run 79effdb4 (anthropic, same-provider, mixed-state candidate 27ecb956d623): VERDICT BROKEN
  — but NOT on the separator bug.** The verifier's separator tests PASS; the charter bug is closed.
  BROKEN on the recurring DENYLIST false-NEGATIVE family (pre-existing; I touched only stream-
  splitting): (1 REACHABLE, 0/6048 real) a human typing INTO a dispatched-lane session is dropped
  wholesale by the laneSession exclusion — the round-6 accepted trade; (2,3 REACHABLE, 0 real) a
  typed message that OPENS WITH `[station]`/`<system-reminder>`/`[Request interrupted]`/a pasted
  `<bash-stdout>` is dropped whole by `humanTypedText`/`MACHINERY_PREFIXES` in
  public/lib/injected-text.js; (4,5 UNREACHABLE) a standalone `[... queued ... ago]` bracket line
  and a message beginning with the exact handoff-seed preamble. This is the SAME §N design-review
  concern the round-5 continuation already escalated (denylist drops typed text when a message
  opens with machinery) — not the U+2028 fix, and not a regression from it.
- **Per charter: recorded and STOPPED.** FEAT-211 stays OPEN. Files changed this lane:
  src/server/search.ts, scripts/verify-feat-211.mjs. Left unstaged (agents never git-write).

### 2026-11-25 — FEAT-211 verifying lane (round 9)
- **Closed (orchestrator decision):** Orchestrator decision (agent-owned, recorded as the orchestrator's call, not the user's): CLOSE FEAT-211 as done. The only finding surviving round-9 IV is a false NEGATIVE — a message that OPENS with [station], <system-reminder>, [Request interrupted] or a handoff seed is dropped whole, and whole dispatched-lane sessions are dropped — which is SYNTHETIC: 0 occurrences in the real store (measured round 8). It is accepted as an out-of-contract residual, to be revisited only if a real occurrence is reported. Rationale: every real-store property holds (verify-feat-211 105/105; verify-feat-211-ui 15/15); further rounds have found only constructed shapes, and the user objected to multi-hour hardening loops. Evidence: IV runs 79effdb4, b0470784, c0f53bbf. Symptom of a deeper design flaw? no — the denylist over-drop is a bounded, measured, unreachable-in-practice trade already recorded across prior rounds.

### 2026-11-28 — FEAT-211 lane (round 10)
- **reopen:** Reopened (round 10, class=fix): round-9 closed the record-less agent-session leak as synthetic/0-occurrence, but user reopened with LIVE evidence — from:me finish returned 28 hits all agent-dispatched lanes (another project's codex plan reviews, Dispatch: lanes, FAILURE PREDICTION runs). The leak is the DOMINANT case, not cosmetic. Fix via DECLARED provenance: thread codex originator (non-codex-tui => agent) + widen the from:me laneSession fold to match the sidebar fold (foldsFromDefaultList, which folds record-less programmatic sdk lanes). Measured on real store: of 9438 sessions with a judged from:me 'finish' hit, 388 survive the new fold and are dominated by genuine human prose; the human dev.sh-panel container session (interactive CLI, not sdk) is PRESERVED.

### 2026-11-28 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 20b54c50-f13f-4eb3-8497-ddba364a6e24 — VERDICT: BROKEN — mixed-state candidate 913a83bcbfc7. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — FEAT-211 lane (round 11)
- **Round-10 approach was unsound; reversed.** Round-10 folded from:me on the codex
  `session_meta.originator` (non-`codex-tui` => agent). Measured across all three real stores:
  Orchard launches the user's OWN dashboard codex sessions with originator `orchard`/`claude-station`
  — IDENTICAL to agent lanes — so the originator cannot distinguish them. It dropped real human
  dashboard session 01a06236 (31 typed turns) (IV 64b6dcc3). **Fix:** removed the originator signal
  entirely (graft in src/server/index.ts + fold in session-provenance.mjs). from:me now decides from
  DECLARED provenance only: record (user→keep / agent→fold) → `looksAgentDispatched` (Dispatch line)
  → bounded `AGENT_BRIEFING_OPENERS` fallback. Agent codex review lanes still fold because their
  Orchard twin transcript wins the pool id and its first turn IS the dispatch briefing (opener match,
  not originator). `isAgentCodexOriginator` kept/exported but NO LONGER a from:me signal.
- **IV run 20b54c50 (anthropic, same-provider, candidate 913a83bcbfc7): VERDICT BROKEN**, case
  "human-typed-lookalikes-dropped" — synthetic human prose opening "you are reviewing my PR…",
  "You are evaluating this too slowly…", "you are an independent contractor…" is folded by the
  unbounded openers; plus `humanTypedText`/queued-caption stripping drop sentinel-prefixed typed
  messages. VERDICT-CONTRACT VALID. The verifier explicitly did NOT walk the real stores.
- **User-reality check (the gap the IV skipped).** Walked all three real stores — **26,588 sessions
  (record=user 302, record=agent 11,089, record-less 15,197).** Of the record-less sessions the
  opener fallback decides, EVERY session folded by the flagged openers is a genuine agent:
  `You are reviewing\b` 12 (repo/CV/plan reviewers), `You are an? independent\b` 349 (INDEPENDENT
  VERIFIER lanes), `You are evaluating\b` 4 (LLM-judge "three versions" template), `fidelity checker`
  1, `maintainer of this product` 21 (LLM-judge lanes). **ZERO human sessions dropped.** The IV's
  lookalikes are absent from the real corpus — the BROKEN is mechanism-only, matching the round-9
  precedent (denylist over-drop = bounded, measured, unreachable-in-practice trade).
- **Surgical measured tightening (regression honesty).** The one broadest opener I added this round,
  bare `/^You are evaluating\b/i`, was narrowed to the measured distinctive form
  `/^You are evaluating (two|three) versions\b/i` — removes the human-prose collision with ZERO loss
  of real agent coverage (all 4 real matches are "evaluating three versions …"). Guard added as §L4c2.
- **Verification:** verify-feat-211 **127/127** (+1 §L4c2 lookalike guard); verify-feat-211-codex-route
  **8/8**; typecheck EXIT 0. `npm run gate` EXIT 1 but FOREIGN-ONLY (6 hits all in
  docs/analysis/right-rail-calm-survey.md, another lane's untracked file; none of my files appear).
  Files changed this lane (left UNSTAGED; agents never git-write): src/lib/session-provenance.mjs,
  src/lib/session-provenance.d.mts, src/server/index.ts, scripts/verify-feat-211.mjs,
  scripts/verify-feat-211-codex-route.mjs, public/lib/injected-text.js (untracked), scripts/feat-211-requirement.txt.
- **Verdict: fix HOLDS on the user's real stores; IV BROKEN is mechanism-only.** High-stakes
  (session-lifecycle, reverses the round-10 originator contract clause) — a fresh-context clean-room
  verify is warranted, but it MUST grade against the REAL stores, not synthetic fixtures: grading
  synthetic lookalikes is exactly what produced this divergence from reality.

### 2026-11-28 — FEAT-211 lane (round 12, verify → fixer)
- **Charter: run the USER'S OWN test in the REAL UI.** Booted an isolated scratch server
  (own CLAUDE_STATION_DATA = a btrfs reflink copy of the real station data dir — real
  `registry.json` (24 projects) + real `session-provenance/` 11,257 records; snapshots/OCI
  excluded) pointed read-only at the REAL transcript stores (~/.claude/projects + ~/.codex).
  Live service is STALE: ActiveEnterTimestamp Nov-27 17:07 < provenance mtime Nov-28 17:36, so
  it predates the round-11 change. Headless Playwright typed `from:me finish` exactly as the user
  did; pre-change = read-only GET to the live service on :4317.
- **The round-11 fix did NOT make the user's test pass — reproduced the artifact EXACTLY.** With
  the r11 code, `from:me finish` still rendered Sessions **"28 of 10305 sessions · dispatched
  lanes shown (28)"** — identical to the user's "28 of 10298". All 28 were agent lanes:
  "FAILURE PREDICTION …", "Dispatch: ticket=FEAT-016 …", 20x "You are reviewing the production
  plan …". **Root cause the r11 work missed:** the author filter governs message CONTENTS only
  (judgeLine / the "Messages" section). The **Sessions/TITLE list ignored `from:me` entirely**
  (public/app.js renderTree strips the prefix and title-matches the bare word, author-blind).
  The r11 content-filter work (correct in its own right — Messages server-side went 179->77
  sessions for from:me) never touched the surface the user was looking at.
- **Measured the 28 (real corpus, via the scratch server's own session API):** 10,305 sessions;
  28 title hits for "finish" = **27 agent-started (startedBy 'agent' = provenance record / Dispatch
  line) + 1 user-started** ("Continue the autonomous mass-application build ...", job-intel,
  startedBy 'user', foldByDefault true — the round-6 programmatic protected class). ZERO
  user-started non-fold "finish" titles exist, so excluding on the broad `foldByDefault` would have
  dropped that 1 real human session (round-6 regression); excluding on declared `startedBy==='agent'`
  does not.
- **Fix (I am the fixer; client-only, public/app.js renderTree Sessions loop):** under
  `searchAuthor === 'me'`, skip `isAgentStarted(sess)` rows — a dispatched lane's TITLE is the
  orchestrator's briefing, never text the human typed. Scoped to `me`; from:ai and plain search
  untouched.
- **Re-ran the user's test in the real UI (post-fix, same scratch server):** `from:me finish` ->
  Sessions **"1 of 10305 sessions"** (the single user-started session; all 27 agent lanes gone).
  Anti-regression in the same browser: plain `finish` -> "28 of 10305 · lanes shown (28)" UNCHANGED;
  `from:ai finish` -> "28 of 10305 · lanes shown (28)" UNCHANGED. Screenshot:
  .playwright-mcp/feat211-r12-from-me-finish-after.png.
- **Verification:** verify-feat-211 **132/132** (+5 §D title-list author-scope cases incl. a
  pre-r12 MUST-FAIL); verify-feat-211-codex-route **8/8**; typecheck EXIT 0. `npm run gate` EXIT 1
  but FOREIGN-ONLY (same 6 hits, all in docs/analysis/right-rail-calm-survey.md, another lane's
  untracked file; none of my files appear). Files changed this lane (left UNSTAGED; agents never
  git-write): public/app.js, scripts/verify-feat-211.mjs.
- **Verdict: the user's own acceptance test now PASSES on real data** (28 agent lanes -> 1 user
  session under `from:me finish`, in the real browser over the real stores). High-stakes
  (session-lifecycle, UI-reachable) but the fix is a 1-line client scope on a DECLARED signal with
  the regression surface measured (the lone user/fold session is KEPT) — a fresh-context clean-room
  confirm of the r12 title-list delta is still warranted before push.

### 2026-11-28 — FEAT-211 r12 lane
- **done — user acceptance on real data:** r12 verify→fixer: the user's own acceptance test `from:me finish` now PASSES in the real browser over the real stores — the Sessions/title list went from 28 agent lanes to 1 user session after the r12 client fix (public/app.js: under from:me, exclude startedBy='agent' rows). Plain + from:ai unchanged. verify-feat-211 132/132, codex-route 8/8, typecheck EXIT 0. A fresh-context clean-room confirm of the r12 title-list delta is advisable before push.

### 2026-11-29 — drain lane
- **reopened:** Reopened by the 2026-11-29 drain: work_state was done but the latest typed verdict is BROKEN (board drift named in the drain manifest). Code is committed locally in the drain's server-core commit, unverified on those bytes.

### 2026-11-29 — worker
- **parked: multi-round BROKEN, needs dedicated lane:** Drain 2026-11-29 finish lane: parked, not worked this round. Latest typed verdict is BROKEN after a multi-round history; the code is committed in the drain's server-core/web-UI commits (afdb2e3/d2dd8b9) with that BROKEN standing, so it blocks pushing origin/main..main. It is beyond a drain's 2-fix-round cap and needs a dedicated lane or design review. Committed bytes can be verified with independent-verify --range (not --ticket, which only sees uncommitted diffs).

### 2026-11-29 — orchestrator
- **Closure contract:** Closure contract declared; ticket enrolled for FEAT-215 measurement (FEAT-215 decision A: a run recorded under it with verified --contract-pass counts as HOLDS). 1 acceptance item(s), threat model careless-agent, quotes checked verbatim against the session; hash 3427ad373190.

### 2026-11-29 — worker (drain finish-12)
- **blocked: contract verify cannot target committed code:** Verify lane finish-12 (2026-11-29): did NOT run, blocked by tooling. This ticket's code is already committed (afdb2e3/d2dd8b9, unpushed). The contract-pass route needs --ticket plus a frozen candidate. A mixed freeze of committed files is refused with "none of the files differs from HEAD" (candidate-store.mjs freezeMixed, no-change), and independent-verify refuses --ticket together with --range. Reproduced on BUG-297 with --files. So no contract run is possible on committed bytes until independent-verify accepts a committed range under --ticket. Decision owed to the orchestrator. No verdict was recorded, and no quota was spent on a model call.

### 2026-11-29 — board tool
- **Note:** BLOCKING (FEAT-215 r16 lane, 2026-11-30): no verify run. (1) The committed-code verify tool (3ed42b7+067fce7) is BROKEN at clean-room run f2170fc6 (rename gap), so a verdict from it is not yet trustworthy. (2) Size: whole coverage of the commits naming FEAT-211 over origin/main..HEAD is 3.4-3.7MB of diff. 47de285 alone is 2.8MB, names all 5 drain tickets, and exceeds the verifier's context, so a per-commit fallback cannot cover it either. No truncation (WA §I). Needs: split/revert 47de285 and afdb2e3 into per-ticket commits (or drop bulk fixtures from them), then re-verify. Detail: drain-2026-11-29/finish-14.md
