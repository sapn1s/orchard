```orchard-ticket
{
  "id": "BUG-310",
  "type": "bug",
  "title": "A composer draft typed but not sent is lost on page reload",
  "summary": "The user typed a message in the composer, reloaded the page, and the text was gone; switching to another session and back preserved it, so only a full reload dropped it.",
  "impact_if_we_wait": "Any half-written message is lost on an accidental or deliberate reload, so the user re-types work the app appeared to be holding.",
  "current_need": "Persist the per-session composer draft across a full page reload without regressing switch-away, clear-on-send, or per-session isolation.",
  "severity": "medium",
  "area": "composer",
  "reported": "2026-11-24",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-28",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "Type text in a session composer, reload the page, and the composer shows the same text",
    "After a message is sent (or the text deleted), a reload shows an empty composer — a sent message never reappears",
    "Two sessions each keep their own distinct draft across a reload; a draft never rides into the wrong session",
    "Switching session away and back still preserves the draft (no regression of BUG-083)",
    "Draft storage drops empty drafts and is bounded, not unbounded growth",
    "Proven on the real page via an isolated scratch server with a pre-change failing proof"
  ],
  "code_refs": [
    {
      "path": "public/app.js",
      "note": "draftKey/saveDraft/restoreDraft, state.drafts, submit/startTurn clears, pagehide, boot loadDrafts"
    }
  ],
  "related": [
    {
      "id": "BUG-083",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "7c47c90f-a324-4305-ace4-48e8e898e6bb",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T02:04:36.177Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "2782cda32bdc83c608ff36cfff6dca9f2e322008637fcd1231c4989f86d8b909",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "e0c40561-244a-48d8-9987-b788c41e08b7",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T02:38:10.180Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "2bf8bb646185816a886a5d1a6d40b419edfd6abfe4df334a6d51f30bb3f986b2",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "f1cbc792-3f3c-48df-aedd-a51046e1e861",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T03:13:02.517Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "40bb732160670f89983ada167fada1e060f6e45c6b615b2e4d8e8704134e2dc8",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "5ce0a7c1-2a14-450a-8e1a-a49788aee6b3",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T17:34:27.638Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "2d6f040e0c71325c30655d19288042be7596f43396e68cac22b934a2010dcdae",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "ef0abcd7-bf50-49ab-bcb9-899230c04557",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T18:05:23.403Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "203e9ca4f102a6c07394b4b06bcc5ea3db946d31b37b9572952f9b3a42fcdae1",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "ea587cbf-69e5-45ef-8be0-97043b1bd8b5",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T18:48:34.281Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "40efec828cdd28c24e8c3e5ccfbcf9c2d4561ef0d9c3ce9341f14634c466e70f",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "33a184cc-fe47-42ff-8301-738d1957e0ae",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T19:17:00.513Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "d2fee958545aa5448807e94f75cdc2a8cbb983d4708bf6f52ccfb6b1830ede60",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "10cd9210-7721-410b-aba1-b370aed7e32c",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T20:28:18.780Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "6f564d18b758feebd100f51268d201b24e9f3bff1a57cfd4f0e2fe81b223aa33",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "7104a10a-0bc5-4d0d-8a1e-60a8b3302f5a",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T20:56:44.223Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "2b93a15b58d7cc7d9229435f2f2fb3c437ee72bef8cdfd4ced22868330dd05ec",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "688706ac-0dbb-4eba-9a72-8320361206a4",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T21:28:40.355Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "6e6e66fb04daa9ab9c6eaab2e859a9bc95b2b445a90c5c4b8e5797d203e112d8",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a22284-0272-7f00-868a-c395a208ee4a",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T14:19:20.441Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "151a0b023af58ceb02a106cf396877f7273a20e7e77f605b6cf8baee5cd18739",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a22298-6d71-7b00-be27-1d43ae0b316a",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T14:42:15.734Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "6554da0af2669d4f8a16bbf11d3e2b728557d043d38a73d4fcacc83f3ea3c960",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a222a6-1d60-7313-a148-001a9856132a",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T15:02:21.148Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "603b1cfe49c412a8cd0a445ffa211aa2373dec9da1086e0f191037d4cd4a9b68",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a2239e-c4fe-7332-a9f7-f5831bf724c0",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T19:32:08.550Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "c37ce4c02ee32b96bc618a9be00b1ffcc77b0e248af0774003c32cf181f561f5",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "1a79bf00-c06a-4848-bac6-564c439a3c1e",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T19:44:36.788Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "b7b355569f4cf865481446ed46dc5612c15e79c80ed353cec1a9a587123456aa",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "10db220c-d302-4b07-b605-4c573f2314bc",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T20:14:07.585Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "b955f62fbea04882aa846468b3a6cf6a99ef09813ddcd08815de8d8a8d48a098",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "31704dff-b5dc-4103-98c6-56e2e7edc08e",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T21:00:53.366Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "7351595fdd772e4745857abbda4778f25a6ecc6780b1a1812a78d71bf35a9f82",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "72a9f13f-3752-48ef-af90-56b0ddd3da95",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T21:19:58.811Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "07cccba0a0634bf5d3c139e8ee38f59eaf05efd9a126ee465b001f6986c6bcbf",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "34766a36-9057-48d2-963a-5e72bbb62d26",
      "verdict": "broken",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T21:38:33.071Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "fbe2920800c127907f31eb3c227a514a025710c9ecdd4e244cb8482da73d7e7b",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "7887673d-8d7c-4712-95df-298811a9b0e3",
      "verdict": "holds",
      "verdict_on": "2026-11-28",
      "recorded_at": "2026-11-28T22:24:54.286Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "57234e4f1a69f4fb0d58db686d1def44117cca06285ef4ccff8965971c498935",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "openai-quota-window"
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

# BUG-310 — A composer draft typed but not sent is lost on page reload

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-24 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-24 — worker (fixing r1)
- **Understood:** The composer draft lived only in `state.drafts` (a `new Map()` in the tab heap). A session SWITCH saves the outgoing draft into that Map and restores the target's (BUG-083), which is why a switch preserved the text; a full page RELOAD threw the Map away, so the typed-but-unsent text was gone. Hypothesis (in-memory-only, never persisted) CONFIRMED by code read AND by observation (pre-fix: typing writes nothing to localStorage).
- **Changed (public/app.js only; no git writes; other lanes' pre-existing uncommitted hunks in this file preserved — restore verified byte-identical via `diff -q`):**
  - New `DRAFTS_KEY`/`DRAFTS_MAX=50` + `loadDrafts()`/`persistDrafts()`/`persistDraftsSoon()` next to `draftKey`/`saveDraft`/`restoreDraft`. The Map is now mirrored to `localStorage` (`cs.composer-drafts.v1`): written debounced (400 ms) as the user types, flushed synchronously on `pagehide`, loaded at boot BEFORE `applyRoute` opens its session so `restoreDraft` finds it. Empty drafts dropped; capped to the most-recent 50 keys (bounded).
  - `saveDraft` now calls `persistDraftsSoon()`. New composer `input` listener calls `saveDraft(state.current)` so an abrupt reload (no switch first) keeps the text. `pagehide` handler also `saveDraft(current)+persistDrafts()`.
  - Dropped the draft at every send/commit clear so a sent message never reappears: the two queue paths, the live-send path, the `/model` clear, `startTurn`'s keepComposer-false clear, and `keepUnsentStart`.
- **Verified (REAL headless browser via mcp__playwright against an ISOLATED scratch server — `isolatedServerEnv({PORT,CLAUDE_STATION_DATA})` on a free port, a neighbor project (chosen by `findNeighborProject`) with 7 real on-disk sessions; live service untouched; server killed by pid, data dir removed). TRUE reloads done as `about:blank` -> deep-link (a same-hash `goto` is same-document and does NOT reload — an early mistake, corrected):**
  - FIX, true reload: type `TRUE-RELOAD draft` in session A, about:blank->reopen -> composer shows the exact text. PASS.
  - MUST-FAIL, pre-fix (HEAD app.js swapped onto disk, true reload): typing writes nothing to storage; after reload composer is EMPTY — the reported bug reproduced. PASS (fails as required).
  - Clear paths: deleting all text, and the exact send-commit clear (`value=''; saveDraft(current)`), both remove the key from storage -> reload empty. PASS.
  - Two sessions: A and B hold distinct drafts under distinct keys across reloads; B lands empty (A's draft never rides in); reopening A shows A's draft, not B's. PASS.
  - BUG-083 anti-regression (in-tab switch, NO reload, real page): A->B leaves B empty + saves A under its key; B->A restores A's own draft; B saved under its key. PASS.
  - `npm run gate` — PASS, exit 0 (leak-gate + typecheck), unpiped.
  - NOTE: `node scripts/verify-bug-083-project-switch-state.mjs` FATALs in this env (happy-dom `ownRows()` finds 0 — the project's 7 sessions are folded behind a "7 more" button; it never reaches a draft assertion). Pre-existing test-env fragility unrelated to this edit (tree/fold rendering untouched); covered instead by the live-browser in-tab switch above.
- **Could not test:** a REAL send (needs the `claude` CLI, not runnable in scratch) — tested the clear-on-send at the code level by invoking the exact `value=''; saveDraft(current)` the commit paths run, and stated that limit.
- **Risk bucket:** regression-prone (touches the BUG-083 draft save/restore area). An independent clean-room verify pass is warranted before VERIFIED (generation is not its own verifier).
- **Still open / handoff:** none functional. Orchestrator: commit public/app.js's BUG-310 hunks only (the file carries other lanes' uncommitted work — no `git add -A`). Then route to independent verify.
- **Symptom of a deeper design flaw?** no — per-session draft was simply never persisted; the fix reuses the existing Map keying.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 7c47c90f-a324-4305-ace4-48e8e898e6bb — VERDICT: BROKEN — mixed-state candidate 2782cda32bdc. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — worker (fixing r2, multi-tab)
- **Root cause of the three BROKEN findings:** round 1 persisted by writing the tab's WHOLE in-memory `state.drafts` Map to `localStorage` on every change. With two tabs sharing one origin that is wrong three ways: (1) a tab that switched away still holds a since-SENT draft in its Map and its `pagehide` flush writes the whole Map back, RESURRECTING the sent draft; (2) a tab with a stale/empty Map overwrites the shared object, WIPING another tab's draft; (3) the cap was `slice(-DRAFTS_MAX)` by Map insertion order, so a draft being actively edited (inserted long ago, 50 newer keys since) was EVICTED though it is the freshest intent.
- **Changed (public/app.js only — the BUG-310 draft hunks; no git writes; FEAT-126's concurrent hunks in this file left untouched, edits made by exact-match on the draft functions only):**
  - Storage shape is now `{ key: { text, at } }` (was `{ key: text }`); `readDraftsStore()` tolerantly parses and NORMALIZES the round-1 legacy string shape to `{text, at:0}` so an upgrade mid-session drops nothing.
  - Writes are now PER-KEY and CHANGE-BASED. A `draftsDirty` Set records the keys THIS tab changed since its last successful persist. `persistDrafts()` read-merge-writes: it reads the current shared object, applies ONLY the dirty keys (set with `at:Date.now()`, or delete), and leaves every other key exactly as the owning tab wrote it. `draftsDirty.clear()` only after the write lands (else retry). This fixes finding 1 (pagehide now flushes only the current key, never a stale one) and finding 2 (no whole-object overwrite).
  - The cap now evicts the OLDEST by `at` (sort ascending, keep the freshest `DRAFTS_MAX`), so the draft being typed (`at:now`, freshest) is never the one dropped. Fixes finding 3.
  - Stale-writeback guard (two mechanisms, both kept): `restoreDraft()` flushes this tab's pending edits then reads the AUTHORITATIVE value from storage (not the possibly-stale Map) and reconciles the Map, so reopening a session another tab sent shows empty; and a drafts-specific `storage` event listener refreshes the Map for every key this tab has NOT dirtied whenever another tab rewrites the store, so a later edit here can never merge a stale copy back. The pre-existing `storage` listener (queue/outbox) is untouched; mine is separate and guards on `DRAFTS_KEY`.
- **Verified (REAL headless multi-tab Playwright — chromium, TWO pages in ONE browser context so they share `localStorage` and cross-tab `storage` events, exactly like two real tabs — against an ISOLATED scratch server via `isolatedServerEnv({PORT,CLAUDE_STATION_DATA})` on a free port, a neighbor project with 7 real on-disk sessions; live service untouched; the chosen `app.js` variant served per-run via `context.route` so the live file on disk — which FEAT-126 is editing — is NEVER swapped. TRUE reloads via `about:blank`->deep-link. Harness: `/tmp/bug310/multitab.mjs`; baseline = `/tmp/bug310/app.fixed.js` = the round-1 code):**
  - MUST-FAIL on round-1 baseline, deterministic across 3 runs: break1 (sent draft returns on reload) = got the draft back; break2 (other tab's draft lost) = got empty; break3 (actively-typed draft evicted by cap) = got empty. All three reproduce exactly the independent verifier's findings.
  - FIX (live working-tree public/app.js) = 9/9 pass across 6 consecutive runs; all three breaks now hold AND the round-1 journey re-run passes: J1 draft survives true reload, J2 survives in-tab switch (BUG-083 path), J3 cleared/sent draft does not reappear, J4 two sessions keep distinct drafts, J5 empty drafts not persisted (bounded).
  - break3 uses a REALISTIC busy-day fixture (the edited session is the OLDEST of 51 drafts), not the minimal case.
  - `npm run gate` — PASS, exit 0 (leak-gate + typecheck), unpiped.
- **Could not test:** a REAL send (needs the `claude` CLI, not runnable in scratch); break1/break2 model the post-send/clear store effect by clearing the composer (the send paths run the same `saveDraft` → key removed), stated as synthetic.
- **Two-break rule:** multi-tab consistency now holds by a single mechanism (per-key change-based writes + authoritative-read on open). No new break surfaced; rule not triggered.
- **Risk bucket:** regression-prone (BUG-083 draft area, cross-tab/session-lifecycle). Independent clean-room re-verify warranted before VERIFIED.
- **Owned files:** `public/app.js` (BUG-310 draft hunks only — `readDraftsStore`/`loadDrafts`/`persistDrafts`/`persistDraftsSoon`/`saveDraft`/`restoreDraft` near `draftKey`, plus the drafts `storage` listener by the `pagehide` handler). Test harness (scratch, not for commit): `/tmp/bug310/multitab.mjs`.
- **Handoff:** Orchestrator — commit public/app.js's BUG-310 hunks only (file carries other lanes' uncommitted work; no `git add -A`), then route to independent re-verify of the multi-tab fix.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run e0c40561-244a-48d8-9987-b788c41e08b7 — VERDICT: BROKEN — mixed-state candidate 2bf8bb646185. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — worker (fixing r3, §N design review + redesign)
- **regressed-from:** BUG-310 r2 (and r1). Two-break trigger fired on "multi-tab drafts stay consistent".
- **Hypothesis (structural, not local) CONFIRMED by code read + must-FAIL:** r2 still wrote storage from SNAPSHOTS of a tab's composer — `pagehide` (`saveDraft(current); persistDrafts()`) and every switch (`openSession`/`startNew` → `saveDraft(outgoing)`) marked the key dirty and stamped `at:now`. A snapshot from an idle or stale tab is indistinguishable from an edit, so it wipes (idle tab, empty composer), resurrects (stale tab, sent text), or restamps a merely-viewed draft (cap evicts the wrong one). Stop-condition checked: snapshot writes ARE load-bearing for one thing — programmatic composer fills with no input event (queue "move to box" ~15841, queue-edit conflict ~15796, failed-send give-back ~13431/13461, retry ~13829, slash pick ~16570) relied on the switch/pagehide snapshot to persist. Not a reason to stop: handled by change-detection (below), not by a snapshot.
- **§N decision — REDESIGN.** RESCOPE loses: two tabs on one session is ordinary use, and every break is a real loss or resurrection of the user's text, not an exotic edge. KEEP PATCHING loses: r2 already patched per key and the same root (snapshot writes) broke through three different doors (pagehide, switch, cap stamp); guarding each door separately leaves the next caller-as-snapshot open. The redesign makes the property true by construction: a tab that changed nothing cannot write.
- **Changed (public/app.js, BUG-310 draft hunks only; app.js verified byte-identical to my pre-edit snapshot at edit time, so no concurrent hunk was overwritten; no git writes):**
  - `saveDraft(cur)` now means "an EDIT of cur's composer happened": a one-key read-merge-write via new `writeDraft(key,text)` with `at` = edit time; empty deletes the key (the send/clear paths already call it, unchanged). Typing calls `saveDraftSoon()` (400 ms debounce).
  - New `flushDraft(cur)`, used by `pagehide`, `openSession` and `startNew`: writes ONLY if the composer differs from `draftBase`, i.e. what this tab last restored from or wrote to storage for that key. An idle or stale tab is equal, so it writes nothing. A programmatic fill differs, so it is written (anti-regression P1).
  - `restoreDraft` reads storage as the truth (the Map is a cache, used only when localStorage throws) and sets `draftBase`.
  - Cap: evicts the least-recently-EDITED by `at`; viewing never writes, so it never restamps.
  - Removed: `draftsDirty`, `persistDrafts`, `persistDraftsSoon`, and the r2 drafts `storage` listener (no snapshot can carry a stale Map value back any more). The `keepUnsentStart` off-screen path now calls `writeDraft` with the merged text.
- **Verified (REAL headless chromium, several pages in ONE context = shared localStorage like real tabs; ISOLATED scratch server via `isolatedServerEnv` on a free port with its own data dir and a neighbor project with 7 real on-disk sessions; variant app.js served via `context.route`, live file never swapped; my server and boot process killed by pid, data dir removed). Harness `/tmp/bug310/r3/multitab3.mjs` (the r2 harness plus new cases):**
  - MUST-FAIL on the r2 code (`/tmp/bug310/r3/app.r2.js`): all 4 breaks FAIL as required (5 checks) — R2-A idle tab B's reload wiped A's draft (fresh tab C saw `""`, B saw `""`); R2-B stale B's reload resurrected the sent draft (`"r2b-draft"`); R2-C stale B's in-app switch resurrected it (`"r2c-draft"`); R2-D cap kept the viewed-only oldest and evicted the newer (`true|false|true|50`). The other 15 checks passed.
  - FIX (working-tree app.js): 20/20 in each of 3 consecutive runs — R2-A..D, r2 break1–3 (break3 on a busy 51-draft fixture), J1 reload, J2 in-tab switch (BUG-083), J3 sent → empty, J4 distinct drafts, J5 empty not stored, P1 programmatic fill survives a switch and a reload, P2 an edit still inside the debounce survives an immediate reload.
  - `scripts/verify-feat-073-new-session-row.mjs` 12/12 (BUG-083 pending-new draft save/restore through the real functions, using a programmatic fill). `scripts/verify-bug-083-project-switch-state.mjs` FATAL "session row 0 never appeared" after its 2/2 preconditions — the same pre-existing happy-dom fold fragility r1 logged; it never reaches a draft assertion.
  - `npm run gate` — PASS, exit 0, unpiped.
- **Partial/truncated reads:** the store is a single localStorage value, written atomically per `setItem`; garbage and the legacy shape are tolerated by `readDraftsStore`. There is no partial-write window to truncate.
- **Could not test:** a REAL send (needs the `claude` CLI); send is modelled by clearing the composer (the send paths call the same `saveDraft`, which deletes the key) — synthetic. IME composition was not driven (input events fire during composition, the same path as typing). A live cross-tab composer refresh is NOT a goal: a stale tab still DISPLAYS the old text until it reopens the session; if the user then edits there, the last real edit wins by design.
- **Risk bucket:** regression-prone (BUG-083 draft area, multi-tab). An independent clean-room verify is warranted. Attack the new invariant (only a changed composer writes), e.g. code paths that set `state.current` without `restoreDraft`.
- **Owned files:** `public/app.js` (the draft block near `draftKey`; the `openSession`/`startNew` flush lines; `keepUnsentStart`; the input listener; `pagehide`; the removed drafts `storage` listener). Test harness (scratch): `/tmp/bug310/r3/multitab3.mjs`.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run f1cbc792-3f3c-48df-aedd-a51046e1e861 — VERDICT: BROKEN — mixed-state candidate 40bb73216067. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — worker (fixing r4, draft key changes under a live draft)
- **regressed-from:** BUG-310 r1–r3 (the draft key was recomputed from `state.current` at write time since r1; r3 did not change that).
- **Root cause (confirmed by must-FAIL):** every write computed its key as `draftKey(state.current)` at write time, but the view's identity can change underneath a live composer. The sweep of every `state.current` key-field mutation found three doors: (1) **session-init** (~app.js:14575/14609) sets `sessionId` (and may adopt `encodedDir`): a new session's first id, a fork's new id replacing its source's, a resume that gets a new id — a follow-up typed in the init window stayed under `p\0<project>` and the send cleared only the session key (the f1cbc792 finding); (2) **a bare project-header click** (`selectProject`, ~8146) moves `current.projectId` while a pending-new draft is live, so further typing went to the OTHER project's new-session key (a new instance of the success criterion "a draft never rides into the wrong session"); (3) **an unresolved link** (`renderUnresolvedRoute`) resets `state.current` to a pending-new identity without rebinding the composer. These cannot change the key: `armFork` (openSession binds the source key first; it only changes `projectId`, which an `s\0` key does not contain), a rename (the title is not in the key), and `openSession`/`startNew` (full switches that flush then rebind).
- **Fix (structural, one mechanism, not per-door guards):** the composer has ONE owner key, `draftBase.key`, bound by `restoreDraft` and recorded with the session id it was bound for. `saveDraft`/`flushDraft`/`keepUnsentStart` write to that bound key (`composerKey`), never a recomputed one, which closes doors 2 and 3 by construction. The only legitimate key change, the bound conversation getting its real/new identity (door 1, which covers new, fork and resume-new-id), goes through `rekeyDraft(newKey)`: it moves the storage entry and the cache from the old key to the new one in ONE `setItem` and rebinds, called once in session-init after the id and dir are final, and only when the composer is bound to the conversation whose id is changing (`draftBase.sid === sessionId before`).
- **Changed:** `public/app.js` draft code only (the draft block near `draftKey`; 2 lines + 1 call in the session-init handler; `keepUnsentStart`'s compare). File re-read before the edit; the edit was exact-match with refuse-on-mismatch (FEAT-126 had changed other parts of the file meanwhile; none touched).
- **Verified (REAL headless chromium, ISOLATED scratch servers on free ports, variant app.js via `context.route`, live file never swapped):**
  - New harness `/tmp/bug310/r4/keychange.mjs` with `/tmp/bug310/r4/boot4.mjs` (the repo's fake CLI `scripts/fixtures/bug-187/fake-cli.mjs` via `bug-187-harness` `bootServer`, `FAKE_INIT_DELAY_MS=8000`, two projects). It is a separate file from `multitab3.mjs` because it needs a fake-CLI server; `multitab3` needs the real-session neighbour project. K1 = the f1cbc792 finding (real Enter, a follow-up typed in the 8 s init window, a real send after init); K2 = an unsent follow-up must live under the session key only; K3 = a real project-header click during a pending-new draft.
  - MUST-FAIL on the r3 code (`/tmp/bug310/r3/app.r3.pre-r4.js`): 6 FAIL / 5 setup or unaffected PASS — K1 the sent follow-up stayed in storage, and a reload into the next new session showed `"K1-FOLLOWUP"`; K2 the store was `p:K2-UNSENT`, and the next new session showed it; K3 project B's new session showed `"K3-draft more"` and project A kept only `"K3-draft"`.
  - FIX: keychange 11/11 in 2 runs; `multitab3.mjs` (all round-1 to round-3 checks: R2-A..D, break1–3, J1–J5, P1, P2) 20/20 in 2 runs; `scripts/verify-feat-073-new-session-row.mjs` 12/12; `npm run gate` exit 0, unpiped.
  - Cleanup: both servers and their boot processes killed by pid, scratch dirs removed, no fake-cli left.
- **Could not test:** fork and resume-with-new-id through the browser (they take the same session-init `rekeyDraft` path as K1; covered by code reading, not driven); the unresolved-route door (door 3) was not driven (closed by the same binding as K3); the BUG-301 `keepUnsentStart` off-screen branch was not driven.
- **Two-break note for "a sent draft never reappears":** I found the extra doors (2, 3) during the sweep the dispatch asked for. They are the same class as the finding (key change under a live draft), not a new class, and one mechanism closes all three. I did not add a separate guard for any of them. Orchestrator's call whether this still counts as "two-break: design review".
- **Risk bucket:** regression-prone (BUG-083 draft area, session-lifecycle). An independent clean-room verify is warranted. Attack: any path that rebinds the composer without `restoreDraft`, or a session-init on a socket whose view the composer no longer belongs to.
- **Owned files:** `public/app.js` (BUG-310 draft hunks). Scratch: `/tmp/bug310/r4/{boot4,keychange,seedB}.mjs`, `/tmp/bug310/r3/multitab3.mjs`.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 5ce0a7c1-2a14-450a-8e1a-a49788aee6b3 — VERDICT: BROKEN — mixed-state candidate 2d6f040e0c71. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — worker (fixing r5, §N design review + RESCOPE/REDESIGN — per-tab storage)
- **regressed-from:** BUG-310 r1–r4. Every round-4 finding (and r2/r3's before them) traces to ONE decision made in r1 and never revisited: drafts were persisted in **localStorage**, which every tab of one origin SHARES. r2–r4 then spent three rounds patching the symptoms of cross-tab sharing (per-key writes, change-detection, one-owner-key, rekey) and a fourth found more (cross-tab rekey corruption, resurrection, same-key send-wipe, quota override).
- **§N decision — REDESIGN by RESCOPE of the storage backend to sessionStorage.** Checked the code and ticket for any dependency on cross-tab drafts: there is none — no feature reads another tab's draft; before r1 the draft lived only in one tab's heap, so cross-tab sharing is behaviour **nobody asked for and the app never had**. The user's report is strictly about RELOAD. sessionStorage is scoped to one browsing context (tab): it survives a reload of that tab and is never shared with another tab, so all five r4 findings (and the whole cross-tab class) are gone **by construction** — no other tab can wipe, re-key or resurrect a draft. **Excluded behaviour (named):** a draft is NOT shared across tabs and does NOT survive closing the tab (only reloading it). Why the others lose: KEEP PATCHING already failed four times because each patch guards one door of a shared store while leaving the store shared; RESCOPE-to-nothing (drop persistence) would reintroduce the original reported bug. Stop-conditions from the dispatch were checked and cleared: no service worker in `public/`; a reload is an ordinary same-URL navigation; **probed in a real browser** that sessionStorage survives both `page.reload()` and the about:blank→deep-link path, that two pages in one context have INDEPENDENT sessionStorage (models two tabs) but SHARED localStorage (so the r4 baseline reproduces), confirming the design.
- **Changed (public/app.js, BUG-310 draft hunks only; file re-read immediately before each edit — FEAT-126 held the FEAT-129 lock and was editing OTHER parts; edits exact-match, no concurrent hunk touched):**
  - Storage backend localStorage → **sessionStorage** (`readDraftsStore`, `mirrorDrafts`, `loadDrafts`). The in-memory `state.drafts` Map is now **authoritative at runtime**; sessionStorage is only a mirror, read once at boot and written best-effort per edit.
  - **Removed the cross-tab machinery** the shared store needed: read-merge-write and the `{text,at}`/timestamp cap in `writeDraft` (now a plain whole-Map serialize with an LRU-by-edit cap via Map insertion order, re-inserting a key on each edit), and the authoritative-read-from-storage in `restoreDraft` (now reads the Map). The r3 `storage` listener was already gone. `keepUnsentStart`'s else-branch reads the Map, not storage.
  - **Quota fix (finding 5):** the Map is updated before the best-effort `setItem`, and `saveDraft` sets `draftBase` whether or not the mirror landed, so a failed write never reverts the composer to older stored text on an in-tab switch.
  - **Kept** the r4 one-owner-key invariant (`draftBase.key`/`composerKey`/`rekeyDraft`, session-init rekey, the `flushDraft` change-compare) — still needed WITHIN a tab for the pending-new→session id move and to stop a project-header click riding a draft into the wrong key.
  - `loadDrafts` best-effort clears the stale pre-r5 localStorage copy.
- **Verified — REAL headless chromium, ISOLATED fake-CLI scratch server (`scripts/lib/bug-187-harness.mjs` bootServer, `FAKE_INIT_DELAY_MS=8000`, two projects) on a free port; variant app.js served via `context.route`, live file NEVER swapped; two pages in ONE context = two real tabs. Suite `/tmp/bug310/r5/suite.mjs` (boot `/tmp/bug310/r5/boot.mjs`):**
  - MUST-FAIL on the r4 baseline (`/tmp/bug310/r4/app.r4.js`, localStorage): 6 FAIL — T5 (two tabs clobber the shared key), G1/finding1 (A's session-init re-keys B's unsent p-draft → B wiped), G1/finding2 (B's text resurrected under A's session key), G2/finding3 (B's send on a shared real-session key deletes A's unsent draft), G3/finding4 (same wipe on the new-session view), Q/finding5 (quota-failed write loses the in-memory draft on an in-tab switch). Journeys T1–T4 pass on the baseline too (single-tab, unaffected). 13/19.
  - FIX (`/tmp/bug310/r5/app.r5.js` = working tree): **19/19 in each of 2 consecutive runs** — all 6 above now HOLD, plus T1 single-tab reload restore (the reported bug), T2 in-tab switch-and-back (BUG-083), T3 sent→empty after reload incl a follow-up sent during the 8 s init window, T4 distinct drafts per view.
  - `scripts/verify-feat-073-new-session-row.mjs` 12/12 (BUG-083 pending-new draft save/restore through the real functions). `npm run gate` — PASS, exit 0 (leak-gate + typecheck), unpiped.
- **Could not test:** a REAL send (needs the `claude` CLI) — send/clear is driven via real Enter on the fake CLI, which runs the same `saveDraft` key-drop; the sent-reappears checks model the post-send store state. The quota case patches `setItem` to throw for a large drafts value (synthetic, faithful model of a multi-MB paste exceeding quota) rather than filling real quota — deterministic. Fork / resume-with-new-id take the same session-init `rekeyDraft` path as T3 (covered by code, not driven). A private-mode (sessionStorage unavailable) session keeps the Map-only path; not driven in-browser.
- **Partial/truncated reads:** sessionStorage is a single value written atomically per `setItem`; garbage and the legacy object shape are tolerated by `readDraftsStore`. No concurrent external writer, no partial-write window.
- **Risk bucket:** regression-prone + session-lifecycle (BUG-083 draft area, session-init). An independent clean-room verify is warranted before VERIFIED (generation is not its own verifier). Attack suggestion: confirm sessionStorage is the right scope for the user's reload path on their deployment (no SPA deep-link that opens a fresh tab), and any path that rebinds the composer without `restoreDraft`.
- **Owned files:** `public/app.js` (BUG-310 draft block near `draftKey`; `keepUnsentStart` else-branch). Scratch (not for commit): `/tmp/bug310/r5/{boot,suite,probe_ss}.mjs`, baseline `/tmp/bug310/r4/app.r4.js`.
- **Handoff:** Orchestrator — commit public/app.js's BUG-310 hunks only (file carries FEAT-126's concurrent uncommitted work; no `git add -A`), then route to independent clean-room re-verify.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run ef0abcd7-bf50-49ab-bcb9-899230c04557 — VERDICT: BROKEN — mixed-state candidate 203e9ca4f102. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — worker (fixing r6, two edge breaks from verify ef0abcd7)
- **regressed-from:** BUG-310 r5 (the per-tab REDESIGN held — all two-tab attacks failed — but left two edge breaks of "a sent/cleared draft never reappears, newer text never shows older").
- **Break A — quota left a stale mirror.** A draft over sessionStorage quota (a 6M-char paste) made every later `mirrorDrafts` `setItem` throw, so storage kept its OLD snapshot: a reload then restored a cleared/sent draft, or showed older text than the box. **Fix (structural, `mirrorDrafts`):** (1) mirror only drafts `≤ MIRROR_MAX` (100k chars) — a giant paste stays in memory/the box but is EXCLUDED from the serialized object, so it can never be the value that blows the quota; (2) if `setItem` still throws, `removeItem` the mirror so NO stale snapshot survives. Invariant now holds by construction: storage is the current small-drafts subset OR empty — never a draft memory dropped, never an older version. Worst case is "nothing restored", never "wrong text restored".
- **Break B — init-window follow-up then a project switch.** In a brand-new session, a follow-up typed before the session id arrives lived under the reusable `p\0<project>` key; switching project (`startNew` → `flushDraft` writes it under `p\0<project>`, then `closeSocket` so session-init's rekey never reaches this tab) orphaned it under that key, where it surfaced as the project's NEXT new-session draft. **Fix (owner level, `startTurn`):** when a brand-new session's start goes in flight (`!resumeSessionId && !fork && !state.current.sessionId`, in the `!keepComposer` clear), rebind the composer to a per-start token key `n\0<N>` (monotonic `newDraftSeq`). The follow-up then lives under the token, never `p\0<project>`. **Why it holds:** the token is unique per start, so it can never collide with the reusable project key nor another in-flight start; still-viewing, the existing session-init rekey moves the token → `s\0<dir>\0<id>` (draftBase.sid is null = draftSidBefore for a new session, so the condition matches — unchanged line); switched-away, the socket is closed so no rekey fires and the orphan sits under the token, lost (acceptable — the user abandoned that view), never polluting the project key. keepUnsentStart's never-id'd superseded-start path still returns its text to `p\0<project>` (BUG-301, a different and correct path — the start was never sent).
- **Two-break:** the dispatch named exactly these two paths (quota, init-window) for "a sent draft never reappears"; I fixed both and found NO third independent path, so I did not stop-and-report. Fail-toward direction is explicit in both fixes.
- **Changed (public/app.js, BUG-310 draft code only; file re-read immediately before each edit — FEAT-126 held the FEAT-129 lock on other parts and I waited out the lock; edits exact-match, no concurrent hunk touched):** `MIRROR_MAX` const + `mirrorDrafts` rewrite (Break A); `newDraftSeq` counter + a 1-branch token rebind in `startTurn`'s clear block (Break B). The session-init rekey line is UNCHANGED (the token rides the existing path).
- **Verified — REAL headless chromium, ISOLATED fake-CLI scratch server (`/tmp/bug310/r5/boot.mjs`, bug-187-harness, `FAKE_INIT_DELAY_MS=8000`, two projects) on a free port; variant app.js via `context.route`, live file NEVER swapped; two pages in one context = two real tabs. Suite `/tmp/bug310/r5/suite.mjs` (+3 round-6 tests: Q6a, Q6b, B6).**
  - Break A tested with a **REAL quota fill** (a 6,000,000-char paste that makes `setItem` genuinely throw `QuotaExceededError`), NOT the synthetic throw — Q6a (newer edit survives a quota-frozen mirror), Q6b (a cleared draft does not reappear). Break B tested with the fake CLI's init window — B6 (follow-up typed pre-init, project switch inside the window, then open the project's next new session).
  - MUST-FAIL on the r5 working-tree baseline (`/tmp/bug310/r6/baseline.app.js`, pre-r6): Q6a got `"Q6a-keep"` (older), Q6b got `"Q6b-keep"` (cleared draft reappeared), B6 got `"B6-FOLLOWUP"` (became the project's next new-session draft) — 3 FAIL / 20 PASS (the whole r5 suite still holds on the baseline).
  - FIX (`/tmp/bug310/r6/app.r6.js` = working tree): **23/23 in each of 2 consecutive runs** — all three breaks now HOLD plus the full r5 suite (T1–T5, G1–G3, Q/finding5).
  - `npm run gate` — PASS, exit 0 (leak-gate + typecheck), unpiped.
  - Cleanup: scratch server + boot process killed by pid; scratch dir removed.
- **Could not test:** a real multi-MB paste on the user's actual browser quota (the harness fill is real QuotaExceededError in chromium, deterministic — but a specific browser's quota value is not asserted); a reload DURING the init window (URL still `#/project/<id>`) loses the follow-up on the fix — this is deliberate (fail toward nothing restored; the tab cannot key to an id it does not yet know), a behaviour change from r5 where it would have (wrongly) restored under `p\0<project>`; fork/resume-new-id still take the shared session-init rekey (code-covered, not driven).
- **Risk bucket:** regression-prone + session-lifecycle. Independent clean-room re-verify warranted before VERIFIED (generation is not its own verifier). Attack: a brand-new start whose token is never rekeyed AND never abandoned (does the orphan ever leak into a real session key?); a mix of one giant draft + 49 near-cap drafts (does removeItem-on-throw thrash persistence? — correctness holds, persistence degrades, acceptable).
- **Owned files:** `public/app.js` (BUG-310 draft hunks: `MIRROR_MAX`/`mirrorDrafts`, `newDraftSeq`, `startTurn` token rebind). Scratch (not for commit): `/tmp/bug310/r5/{boot,suite}.mjs`, `/tmp/bug310/r6/{baseline.app,app.r6}.js`.
- **Handoff:** Orchestrator — commit public/app.js's BUG-310 hunks only (file carries FEAT-126's concurrent uncommitted work; no `git add -A`), then route to independent clean-room re-verify.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run ea587cbf-69e5-45ef-8be0-97043b1bd8b5 — VERDICT: BROKEN — mixed-state candidate 40efec828cdd. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — worker (fixing r7, §N disposition + RESCOPE the init window)
- **regressed-from:** BUG-310 r6 (the r6 Break-B token `n\0<N>` was mirrored to sessionStorage, so it survived a reload). The property "a follow-up typed in the init window ends up in the right place" has now broken in r4 (session-init rekey), r5 (switch-away keeps the project key), and r6 (reused token + stale entry).
- **§N disposition — RESCOPE the init window to MEMORY ONLY (orchestrator's decision, verified here before building).** A draft keyed to a pending new-session start — the `n\0<N>` token keys — is NEVER mirrored to sessionStorage and is ignored if ever found there at boot. Rekeying the token onto the real session id when it arrives (same page lifetime, the existing session-init `rekeyDraft`) keeps working, and from that moment the draft lives under `s\0<dir>\0<id>`, which IS mirrored. This makes verify ea587cbf findings 1 & 2 impossible BY CONSTRUCTION: no token key can survive a reload, so there is never a stale `n\01` for session-init to re-key onto an unrelated new session (finding 1), and a follow-up typed in the init window can never be orphaned in storage (finding 2, the feeder of finding 1). The token counter resetting to 0 on reload is harmless CONFIRMED: since no token is ever stored, a reset `newDraftSeq` can never collide with a stored one.
  - **Why REDESIGN loses:** the cross-tab/lifecycle redesign already landed in r5 (sessionStorage per-tab) and is correct; the only remaining leak is the init-window token itself being persistable. Re-architecting again would churn a working design to fix a 3-line scoping error.
  - **Why KEEP PATCHING (guard each door) loses:** the token was introduced in r6 precisely to isolate the init window; the bug is that it was then written to durable storage. The single correct scoping rule — a token is memory-only — closes the whole class (reload-stale rekey AND orphan) in one place, where a per-door guard would leave the next persistence path open.
- **ACCEPTED, DOCUMENTED residuals:**
  - A follow-up typed during the few-second init window is LOST if the page is reloaded INSIDE that window — this is the pre-BUG-310 behaviour for that window; the tab cannot key to a session id it does not yet know. Fail toward "nothing restored", never "wrong-key pollution".
  - Finding 3 (a draft > `MIRROR_MAX` = 100,000 chars is not restored after a reload) is the ACCEPTED bound chosen in r6 to fix the quota-staleness break. `MIRROR_MAX` is UNCHANGED by design: ~100k chars is orders of magnitude above any real typed message, and the box/Map still hold the giant paste at runtime.
- **Changed (public/app.js, BUG-310 draft hunks only; file re-read immediately before each edit — FEAT-126 held the FEAT-129 lock on OTHER parts of the file and I waited it out; edits exact-match, no concurrent hunk touched; the diff carries FEAT-126's pre-existing uncommitted hunks which are NOT mine):** new `isInitWindowKey(k)` predicate (`k.startsWith('n\x00')`); `mirrorDrafts` now skips token keys (`!isInitWindowKey(k) && t.length <= MIRROR_MAX`); `loadDrafts` now skips token keys when seeding the Map from storage. The session-init rekey line and the r6 `startTurn` token rebind are UNCHANGED (the token rides the existing path; it is simply never persisted).
- **Verified — REAL headless chromium, ISOLATED fake-CLI scratch server (`/tmp/bug310/r7/boot.mjs`, bug-187-harness, `FAKE_INIT_DELAY_MS=8000`, two projects) on a free port; variant app.js via `context.route`, live file NEVER swapped; two pages in one context = two real tabs. Suite `/tmp/bug310/r7/suite.mjs` = the full r5/r6 suite + R7 (finding 1) + R7b (finding 2).**
  - MUST-FAIL on the pre-r7 working-tree baseline (`/tmp/bug310/r7/baseline.app.js`): 28/31 — 3 discriminating FAILs — R7 the pre-seeded stale `n\01` was re-keyed onto the new session (got `"R7-STALE-TOKEN"`), R7b the init-window follow-up WAS mirrored to sessionStorage, R7b the token orphan survived a reload. The whole r5/r6 suite still holds on the baseline.
  - FIX (`/tmp/bug310/r7/app.r7.js` = working tree): **31/31 in each of 2 consecutive runs** — R7 the stale token is never loaded or re-keyed; R7b the follow-up is never mirrored and no orphan survives; the init-window follow-up is gone after an in-window reload (accepted residual, asserted); plus the full r5/r6 suite (T1–T5, G1–G3, Q/finding5, Q6a/Q6b/Break A, B6/Break B).
  - `scripts/verify-feat-073-new-session-row.mjs` 12/12 (BUG-083 pending-new draft save/restore through the real functions). `npm run gate` — PASS, exit 0 (leak-gate + typecheck), unpiped.
  - Cleanup: scratch server + boot process killed by pid; scratch data dir removed.
- **Could not test:** a REAL send (needs the `claude` CLI) — send/clear is driven via real Enter on the fake CLI, which runs the same `saveDraft` key-drop. Fork / resume-with-new-id take the same session-init `rekeyDraft` path (code-covered, not driven). A private-mode (sessionStorage unavailable) session keeps the Map-only path; not driven in-browser.
- **Partial/truncated reads:** sessionStorage is a single value written atomically per `setItem`; garbage and the legacy object shape are tolerated by `readDraftsStore`. No concurrent external writer, no partial-write window.
- **Risk bucket:** regression-prone + session-lifecycle (BUG-083 draft area, session-init). An independent clean-room re-verify is warranted before VERIFIED (generation is not its own verifier). Attack: any path that persists or loads a token-shaped key; confirm no code reads `state.drafts` for a token key expecting it to survive a reload.
- **Owned files:** `public/app.js` (BUG-310 draft hunks: `isInitWindowKey`, `mirrorDrafts` filter, `loadDrafts` filter). Scratch (not for commit): `/tmp/bug310/r7/{boot,suite}.mjs`, baseline `/tmp/bug310/r7/baseline.app.js`.
- **Handoff:** Orchestrator — commit public/app.js's BUG-310 hunks only (file carries FEAT-126's concurrent uncommitted work; no `git add -A`), then route to independent clean-room re-verify.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 33a184cc-fe47-42ff-8301-738d1957e0ae — VERDICT: BROKEN — mixed-state candidate d2fee958545a. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — worker (fixing r8, verify 33a184cc findings 1 & 2 — FINAL budgeted round)
- **regressed-from:** BUG-310 r6 (the r6 Break-B token `n\0<N>`). r7 made the token memory-only; this round fixes the OTHER half the token opened: a brand-new session's start that ENDS WITHOUT EVER NAMING AN ID left the composer bound to that memory-only token forever, because only session-init's `rekeyDraft` ever moved it off. A follow-up typed after the failure went under the token (never mirrored) and a reload — or a project switch (`flushDraft` wrote the token while `restoreDraft` read `p\0<project>`) — lost it (verify 33a184cc finding 1).
- **Finding 1 — FIXED at the owner (one end-of-pending-start function).** New module binding `pendingStartToken = { key, projectId }`, set the instant `startTurn` mints the `n\0<N>` token and cleared the instant the start ENDS, however it ends. One function, `failPendingStartDraft()`: if a token is live, clear it and (when the composer is still on it) `rekeyDraft` the draft back onto the mirrored `p\0<project>` key. It is idempotent and a no-op unless a token is live, so EVERY terminal path calls it unconditionally. Routed through it: (F) `rollBackPendingStart` (fatal-with-pendingStart / BUG-029 refusal / needs-fork), (G) `handleLiveElsewhere`, (H) the socket-close handler **guarded by `!state.closingOnPurpose`** (a deliberate close — user navigation/`startNew` — must NOT rebind: the token stays live so a switch-back inside a still-pending start restores from it), (I) `session-closed`, (J) the **bare `e.fatal`** branch. `rekeyDraft` itself clears the token when session-init re-keys it onto the real id (the success path). `restoreDraft` now reads the token key for a still-pending new-session view (`pendingStartToken && !cur.sessionId && cur.projectId === token.projectId`), so switch-away-and-back DURING a still-pending start shows the follow-up instead of an empty `p\0` read.
  - **Measured mechanism of the real failure (die-before-init).** Instrumented the real frames: the fake CLI exits(3) on the first user frame, but the server still ACKs the start (so `pendingStart` settles the NORMAL way — the `e.fatal && pendingStart` branch is MISSED), and reports the death only LATER — a `fatal` `error` frame then a `session-closed` ("zombie bridge reaped (dead-process)"), ~6-9s after the exit. That is why (J) the bare-`e.fatal` branch is the load-bearing site here (it is the FIRST terminal signal, with `pendingStart` already null); (I)/(H) are idempotent belt-and-braces for close-shaped endings. This is "yet another path", but I did NOT stop-and-report: it is closed by ROUTING it through the ONE function (not a per-door guard), exactly as the charter framed the fix.
- **Finding 2 — a DUPLICATED TAB showing a sent draft: BY DESIGN, NOT fixed (accepted residual).** Two pages in one context share localStorage but not sessionStorage; a tab duplicated after a send inherits nothing of the first tab's per-tab draft mirror. Confirmed unchanged; the per-tab (sessionStorage) model is the r5 redesign's deliberate choice.
- **ACCEPTED, DOCUMENTED residual (new, narrow).** A follow-up typed in the WINDOW between the CLI death and the server REPORTING the failure (~6-9s, zombie-reaper latency) is still lost on a reload INSIDE that window — identical to r7's accepted init-window residual: the client cannot know the start has failed until told, so it cannot distinguish this from a slow init. Fail toward "nothing restored", never "wrong-key pollution". Once the failure is DELIVERED (`state.sessError` latched), the draft is rebound to `p\0<project>` and survives.
- **Changed (public/app.js, BUG-310 draft hunks only; file re-read immediately before each edit — BOTH FEAT-126 (`cs-mwuy38os-14`) and another lane (`cs-mwv2s8r7-16`) held the FEAT-129 lock on OTHER parts and I waited each out; edits exact-match, no concurrent hunk touched; the working tree also carries those lanes' uncommitted hunks which are NOT mine):** module `pendingStartToken`; `rekeyDraft` clears the token on the success re-key; `restoreDraft` token-aware read for a still-pending view; new `failPendingStartDraft()`; `startTurn` sets `pendingStartToken` when it mints the token; calls in `rollBackPendingStart`, `handleLiveElsewhere`, the close handler (guarded), `session-closed`, and the bare-`e.fatal` branch.
- **Verified — REAL headless chromium, ISOLATED fake-CLI scratch servers on free ports; variant app.js via `context.route`, live file NEVER swapped.**
  - **Must-FAIL** (NEW harness `/tmp/bug310/r8/dieinit.mjs`, boots its OWN server with `FAKE_EXIT_BEFORE_INIT=1`; D1/D2 wait for the failure to be DELIVERED — `state.sessError` — before typing; D3 covers the still-pending switch) on the pre-r8 baseline `/tmp/bug310/r7/baseline.app.js`: **4/7 — the 3 property checks FAIL** (D1 reload empty, D2 switch-back empty, D3 still-pending switch-back empty; all setups pass, so the failure IS reliably delivered).
  - **FIX** (`/tmp/bug310/r8/app.r8.js` = working tree): dieinit **7/7**; full r7 suite `/tmp/bug310/r7/suite.mjs` **31/31** (no regression — B6, T3, G1/G2/G3, Q/Q6a/Q6b, R7/R7b all hold); `scripts/verify-feat-073-new-session-row.mjs` **12/12**.
  - `npm run gate` — **PASS, exit 0** (leak-gate + typecheck), unpiped.
  - Cleanup: scratch servers + boot process killed by pid; scratch data dirs removed.
- **Could not test:** a REAL CLI death (needs the `claude` CLI) — reproduced via the fake CLI's `FAKE_EXIT_BEFORE_INIT`, which drives the real server's ack-then-zombie-reap sequence. Fork / resume-with-new-id take the same session-init `rekeyDraft` path (code-covered, not driven). Private-mode (sessionStorage unavailable) keeps the Map-only path; not driven.
- **Risk bucket:** regression-prone + session-lifecycle. An independent clean-room re-verify is warranted before VERIFIED (generation is not its own verifier). Attack: any additional pending-start terminal path that does NOT call `failPendingStartDraft` (confirm the five sites cover every end); a deliberate-close path that SHOULD rebind but is wrongly gated by `closingOnPurpose`.
- **Owned files:** `public/app.js` (BUG-310 draft hunks). Scratch (not for commit): `/tmp/bug310/r8/dieinit.mjs`, `/tmp/bug310/r7/{boot,suite}.mjs`, baseline `/tmp/bug310/r7/baseline.app.js`.
- **Handoff:** Orchestrator — commit public/app.js's BUG-310 hunks only (file carries FEAT-126 + `cs-mwv2s8r7-16` concurrent uncommitted work; no `git add -A`), then route to independent clean-room re-verify.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 10cd9210-7721-410b-aba1-b370aed7e32c — VERDICT: BROKEN — mixed-state candidate 6f564d18b758. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — worker (fixing r9, §N budget exhausted — REMOVE the init-window token machinery)
- **regressed-from:** BUG-310 r6 (and r7, r8). The whole init-window token machinery — r6's per-start `n\0<N>` keys, r7's memory-only scoping, r8's `pendingStartToken`/`failPendingStartDraft` — broke in every round it existed. Verify 10cd9210 finding (a): a start ABANDONED by a project switch inside the init window left `pendingStartToken` live (the deliberate close skips `failPendingStartDraft`, nothing else clears it), so a later new-session draft in that project bound to the memory-only token key and was LOST on reload — a regression the token itself created.
- **Adjudication (orchestrator, WA §N budget exhausted) — REMOVE the token machinery entirely and go back to the simple model.** Verified the hypothesis FIRST (code read + must-FAIL) before building: removing the tokens removes finding (a), r7 finding 1 (a failed start leaves a memory-only binding) and r6 finding B's wrong-session leak, without breaking the kept invariants.
- **Removed (public/app.js, BUG-310 draft hunks only; file re-read before each edit — other lanes' concurrent hunks in this file left untouched, edits exact-match):** `newDraftSeq`, `pendingStartToken`, `isInitWindowKey`, `failPendingStartDraft` (+ its 5 call sites: the close handler, `rollBackPendingStart`, `handleLiveElsewhere`, the bare-`e.fatal` branch, `session-closed`), the `startTurn` token rebind block, the `restoreDraft` token path, the `rekeyDraft` token-clear line, and the `loadDrafts`/`mirrorDrafts` token filters. **KEPT:** the round-4 session-init rekey `p\0<project>` → `s\0<dir>\0<id>` (app.js ~14719) which fires while the tab is still on that view, so a follow-up typed in the init window moves with its session; also the r5 sessionStorage per-tab backend, r4 one-owner-key (`draftBase`/`composerKey`/`rekeyDraft`), r6 `MIRROR_MAX`+removeItem-on-throw quota handling.
- **The simple model:** a project's new-session composer is keyed `p\0<project>` and persisted like any other draft. A follow-up SENT in the init window (queue path clears composer → `saveDraft` deletes `p\0`; rekey then finds nothing to move) does NOT stay under `p\0` nor reappear (asserted: T3). A follow-up typed then the id arrives moves to `s\0<id>` via the kept rekey (asserted: T3).
- **ACCEPTED, DOCUMENTED residual:** if the user switches away inside the init window, the unsent follow-up STAYS as that project's new-session draft (keyed `p\0`, mirrored). This is the pre-BUG-310 behaviour (it was in memory then); the text is visible and unsent, and nothing is lost or resurrected after being sent. On an in-window RELOAD the follow-up now SURVIVES as the project's new-session draft — strictly better than r7/r8, where the memory-only token LOST it (r7's accepted residual is gone).
- **Prior checks UPDATED to the new accepted-residual semantics (named):** `B6` — was "init-window follow-up after a project switch comes back EMPTY" (token isolation); now "STAYS as pidA new-session draft" (`'B6-FOLLOWUP'`). `R7b` — was "follow-up NOT mirrored / gone after in-window reload" (token memory-only); now "IS mirrored under the project key / SURVIVES the reload as pidA new-session draft". `R7` — comment reframed: a stray `n\0`-shaped key left in storage is harmless (nothing writes or reads one); its assertions (no wrong draft in the wrong session) are unchanged and still pass.
- **Verified — REAL headless chromium, ISOLATED fake-CLI scratch server (`/tmp/bug310/r9/boot.mjs`, bug-187-harness, `FAKE_INIT_DELAY_MS=8000`, two projects) on a free port; variant app.js via `context.route`, live file NEVER swapped; two pages in one context = two real tabs. Suite `/tmp/bug310/r9/suite.mjs` = full r5/r6/r7 suite with B6 & R7b updated + new FA (finding a).**
  - **MUST-FAIL** on the r8 token baseline (`/tmp/bug310/r9/baseline.app.js`, candidate 6f564d18): **28/32 — the 4 discriminating checks FAIL** — FA (a later new-session draft in that project LOST on reload, finding a), B6 (token isolated → empty), R7b×2 (follow-up under token, not mirrored, lost on reload). The rest of the r5/r6/r7 suite still holds on the baseline.
  - **FIX** (`/tmp/bug310/r9/app.r9.js` = working tree): **32/32** — all 4 discriminating checks hold plus T1–T5, G1–G3, Q/finding5, Q6a/Q6b, R7. `scripts/verify-feat-073-new-session-row.mjs` **12/12** (BUG-083 pending-new draft save/restore through the real functions).
  - `npm run gate` — **PASS, exit 0** (leak-gate + typecheck), unpiped.
  - Cleanup: scratch server + boot process killed by pid; scratch data dir removed.
- **Could not test:** a REAL send/CLI death (needs the `claude` CLI) — send/clear driven via real Enter on the fake CLI (same `saveDraft` key-drop); the die-before-init path (r8 dieinit cases D1/D2/D3) now all resolve to `p\0<project>` under the simple model and were covered by code reading, not re-driven this round. Fork/resume-with-new-id take the same session-init `rekeyDraft` path (code-covered). Private-mode (sessionStorage unavailable) keeps the Map-only path; not driven.
- **Risk bucket:** regression-prone + session-lifecycle (BUG-083 draft area, session-init). An independent clean-room re-verify is warranted before VERIFIED (generation is not its own verifier). Attack: confirm no remaining reader of a token-shaped key; the kept session-init rekey still fires for every brand-new/fork/resume-new-id start; the switch-away accepted residual is acceptable.
- **Owned files:** `public/app.js` (BUG-310 draft hunks). Scratch (not for commit): `/tmp/bug310/r9/{boot,suite}.mjs`, variants `/tmp/bug310/r9/{app.r9,baseline.app}.js`.
- **Handoff:** Orchestrator — commit public/app.js's BUG-310 hunks only (file carries other lanes' concurrent uncommitted work; no `git add -A`), then route to independent clean-room re-verify.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 7104a10a-0bc5-4d0d-8a1e-60a8b3302f5a — VERDICT: BROKEN — mixed-state candidate 2b93a15b58d7. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — worker (fixing r10, verify 7104a10a finding — dead-link view bypassed the draft rebind)
- **regressed-from:** not a prior BUG-310 fix — a long-standing gap the r9 rewrite surfaced. r9's simple model held everywhere the verifier (7104a10a) pushed EXCEPT one entry point: `renderUnresolvedRoute` (a dead/unresolvable session link — a deleted session, a stale shared link, or browser **Back** to a session that no longer resolves) reassigned `state.current` with NEITHER a `flushDraft` of the outgoing view NOR a `restoreDraft`/rebind of the incoming one. So `draftBase` stayed bound to the PREVIOUS session S1: (a) the dead-link view showed S1's draft; (b) typing/sending there wrote to S1's key — the new session was empty on reload, the text corrupted S1, and the session-init rekey guard `draftBase.sid === draftSidBefore` fell out of step.
- **Fixed STRUCTURALLY, not at the one door — ONE view-binder all view changes route through.** New `setCurrentView(cur)` (public/app.js ~5157): `flushDraft(state.current)` → `state.current = cur` → `restoreDraft(state.current)` (the three-step bind, flush-before-restore the only ordering constraint; `flushDraft` writes to the outgoing `draftBase.key` independent of `state.current`). A long doc-comment states it is THE place the composer's view changes and that the ONLY legitimate bypass is session-init naming a new/fork/resume id (key moves, view does not → `rekeyDraft`).
- **Every site that assigns `state.current`, and how it is now routed (audited `grep -nE 'state\.current\s*='` + every `state.current.<field> =`):**
  - **(1) `openSession` (~7884)** — real-session view → NOW `setCurrentView({projectId, encodedDir, sessionId, …})`; removed its early `flushDraft` and late `restoreDraft` (folded into the binder).
  - **(2) `startNew` (~11120)** — new-session view → NOW `setCurrentView({…, encodedDir:null, sessionId:null})`; early flush / late restore likewise folded in.
  - **(3) `renderUnresolvedRoute` (~21285)** — dead/unresolvable link → NOW `setCurrentView({projectId: p.id, encodedDir:null, sessionId:null, title:null, os:null})`. **This is the bug fix.** The unresolved view belongs to project `p` and its composer is a would-be new message in `p`, so it binds to **`p\0<project>`** — the SAME key `startNew(p)` uses, making dead-link → New session seamless — after flushing the outgoing session's draft to its own key. (Justification for `p\0<project>` over no-key: the view already selects project `p` via `selectProject`, so a reload of the replaceState'd `#/project/<p>` URL lands on `p`'s new session reading that exact key; binding elsewhere would strand the typed text.)
  - **session-init (~14653, `state.current.sessionId = e.sessionId`)** — identity ARRIVES on the SAME view → stays on `rekeyDraft` (key moves, view does not); the one sanctioned bypass. Unchanged.
  - **`armFork` (~3775-3780)** — mutates `projectId/encodedDir/sessionId/os` AFTER `openSession(src,sess)` already bound; `encodedDir`+`sessionId` stay the source's, and the real-session key is `s\0<encodedDir>\0<sessionId>` (projectId not in it), so `draftBase.key` is unchanged — not a view rebind. Reviewed, left.
  - **`selectProject` (~8242, `state.current.projectId = id`)** — moves only the sidebar projectId; `composerKey = draftBase.key` is unaffected. Reviewed, left.
  - **boot fallback (~21412-21413)** — the no-route branch sets `state.current.title = null` after `selectProject`; a real route goes through `applyRoute` → `startNew`/`openSession` (the binder). The bare no-hash fallback does not bind `draftBase` (pre-existing; out of scope for the dead-link fix). Reviewed, left.
  - Title/closed/os field mutations elsewhere (3617/3696/16559/16831/21413) change display fields, not which key the composer owns. Reviewed, left.
- **Verified — REAL headless chromium, ISOLATED fake-CLI scratch server (`/tmp/bug310/r10/boot.mjs`, bug-187-harness, `FAKE_INIT_DELAY_MS=8000`, two projects) on a free port; variant app.js via `context.route`, live file NEVER swapped. Dead-link URL `#/project/<pid>/session/<well-formed-but-absent id>` → resolves `{missing}` → `renderUnresolvedRoute`. Suite `/tmp/bug310/r10/deadlink.mjs` (DL1 same-project finding a; DL2 same-project finding b; DL3 CROSS-project findings a+b).**
  - **MUST-FAIL** on the r9 baseline (`/tmp/bug310/r10/baseline.app.js` = `app.r9.js`, which has the `renderUnresolvedRoute` bug): **2/8 — the 6 property checks FAIL** — DL1-a (dead-link shows S1's draft), DL2-b×2 (text lost from new session + S1 corrupted), DL3-a + DL3-b×2 (cross-project: same). The 2 passes are a setup and DL1's S1-intact (DL1 does not type on the dead-link view).
  - **FIX** (`/tmp/bug310/r10/app.r10.js` = working tree): deadlink **8/8**; regression `/tmp/bug310/r9/suite.mjs` **32/32** (T1–T5, G1–G3, Q/Q6a/Q6b, B6, R7/R7b, FA all hold).
  - `npm run gate` — **PASS, exit 0** (leak-gate + typecheck), unpiped.
  - Cleanup: scratch server + boot process killed by pid; scratch data dir removed.
- **Could not test:** the live browser-**Back**-button gesture specifically (driven here by direct navigation to a `{missing}` link, which reaches the identical `renderUnresolvedRoute` path); `{starting}`/`{unknown}`/`{ambiguous}` unresolved kinds (same binder, same `p\0<project>` bind — code-covered, not each driven); a REAL deleted-session resolve (needs the `claude` CLI — modelled by an absent id over the real server resolver).
- **Residual (unchanged from r9):** a follow-up typed in the init window then switched away stays as the project's new-session draft (accepted). No new residual.
- **Risk bucket:** regression-prone + session-lifecycle (draft binding, route rendering). An independent clean-room re-verify is warranted before VERIFIED (generation is not its own verifier). Attack: a `state.current` view reassignment that skips `setCurrentView` (grep confirms none remain); whether any non-session route rendering (tickets/guide siblings) also needs the binder.
- **Owned files:** `public/app.js` (BUG-310 draft hunks — `setCurrentView` + the 3 routed call sites). Scratch (not for commit): `/tmp/bug310/r10/{boot,deadlink}.mjs`, variants `/tmp/bug310/r10/{app.r10,baseline.app}.js`.
- **Handoff:** Orchestrator — commit public/app.js's BUG-310 hunks only (file carries other lanes' concurrent uncommitted work; no `git add -A`), then route to independent clean-room re-verify.

### 2026-11-24 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 688706ac-0dbb-4eba-9a72-8320361206a4 — VERDICT: BROKEN — mixed-state candidate 6e6e66fb04da. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — worker (r11 investigation — STOP-and-report per charter: derivation cannot hold for finding (b))
- **Charter (r11):** verify 688706ac found `armFork` mutates `state.current` in place, bypassing r10's `setCurrentView`, so the draft stays keyed to the source session — (a) an armed cross-project fork's typed draft vanishes on reload and turns up in the SOURCE session's composer; (b) a follow-up typed in a fork's init window then a switch persists as the SOURCE session's draft. Proposed fix: stop CACHING the bound key (`draftBase.key`); make it DERIVED from `state.current` via one pure `draftKeyFor(state.current)` so no in-place mutation can leave a stale binding. **Explicit instruction: if derivation can't hold, STOP and report the blocker instead of adding another guard. I verified the hypothesis by code trace FIRST — and it does not hold for (b).**
- **Finding (a) — IS a stale-cache bug; derivation WOULD fix it.** `armFork` (app.js ~3762): `openSession(src, sess)` binds `draftBase.key = s\0<srcDir>\0<srcId>` (the r10 binder restores the source's draft), then armFork mutates `state.current.projectId/encodedDir/sessionId/os` in place (3775-3781) WITHOUT routing through `setCurrentView`, and sets `state.forkFrom = sess.sessionId` (3781). So a draft typed while armed writes to the cached source key → reload (URL still = the source session, armFork never navigated) opens the source → the text appears there. A `draftKeyFor` that returns a fork-pending key WHEN `state.forkFrom` is set derives the right key at write time; the stale cache is gone. **(a) is fixable by the proposed derivation.**
- **Finding (b) — NOT a stale-cache bug; pure derivation from `state.current` CANNOT fix it. This is the blocker.** Trace of the fork init window:
  - `submit()` fork branch (16392-16397) sets `const from = state.forkFrom` then **clears `state.forkFrom = null`** and calls `startTurn(text, { resumeSessionId: from, fork: true })`. So by the time the follow-up is typed, `forkFrom` is already null — the armed-phase signal is gone.
  - `startTurn` with a truthy `resumeSessionId` (16548) SKIPS the `!resumeSessionId` block, so it **does not touch `state.current.sessionId`** — it stays the SOURCE id that armFork set (3779). `state.sdkSessionId` is set only later, at `session-init` (14652), so during the window it is null. `state.pendingStartResume` is set to the source id (16621) — **but a plain resume sets it identically**, so it does not discriminate.
  - Net: during a fork's post-send init window the observable view state is `{ sessionId: <SOURCE>, forkFrom: null, sdkSessionId: null, pendingStartResume: <SOURCE> }` — **byte-for-byte identical to a plain resume of that same source session's init window.** `draftKey(state.current)` (4967) therefore returns `s\0<srcDir>\0<srcId>` in BOTH cases. A follow-up typed here is keyed to the source — exactly finding (b) — and NO pure function of `state.current` can return a different key for the fork without also breaking a real resume.
  - The ONLY thing that distinguishes fork-birth from resume at this moment is the `bornFresh`/`fork` argument threaded to `stampPendingStart(state.ws, !resumeSessionId || !!fork)` (16626), which lands in the overrides-token module var `ovrStart` (1265) — the token/socket layer, NOT `state.*`. Reading it from `draftKeyFor` would re-couple the draft key to the pending-start token machinery — precisely the draft↔token coupling r9 tore out (r6-r8 `n\0<N>`/`pendingStartToken`). That is "another guard," which the charter forbids.
- **Two ways to actually fix (b), both OUTSIDE "touch only draft/view-binding code" — orchestrator's call:**
  - **(A)** Add a persisted, observable "this start births a session (new OR fork), id pending" flag that `draftKeyFor` consults → fork/new init-window drafts key to a pending key, rekeyed at session-init. Couples draft derivation to the pending-start lifecycle (the coupling r9 removed) and needs set/clear across every start/error/close path.
  - **(B, cleaner, recommended for evaluation)** Stop OVERLOADING `state.current.sessionId` with the SOURCE id for a fork: at fork-send make the view a genuine pending-new view (`sessionId: null`), carrying the source only as the `startTurn` `resumeSessionId` arg (submit already reads `state.forkFrom`, not `state.current.sessionId`, for the source — 16393). Then the fork's init window is literally a new-session init window: `draftKey` → `p\0<targetProject>`, and session-init's rekey `p\0 → s\0<newForkId>` already handles it (`retargetQueue` even REQUIRES `queueKey` start with `p\0`). This UNIFIES fork with new-session and also fixes the **parallel latent bug in the QUEUE subsystem** (`adoptQueueRows` sets `queueKey = draftKey(state.current)` = `s\0<source>` during a fork, and `retargetQueue` at 15903 won't retarget because `queueKey` isn't `p\0` — so a message queued in a fork's init window is also mis-keyed to the source). BUT nulling `state.current.sessionId` at fork-send ripples into transcript ownership (BUG-129 resetTranscript keys on sessionId), `isDriving` (12931), `setBusy`, the frozen bar and the queue — i.e. session-lifecycle code, not draft-only. Needs an explicit decision + its own verification.
- **No code changed this round** (the r10 fix — `setCurrentView` + its 3 routed sites — stands, still the pending candidate; `node --check` clean). Investigation only; this is a code-trace STOP, I did NOT build a browser reproduction of (a)/(b) this round because the finding is that the PRESCRIBED fix is blocked, not that a built fix needs grading. A fork is drivable in the bug-187 harness (the fake CLI emits its own `session-init` id for a fork; `FAKE_INIT_DELAY_MS` opens the window), so a reproduction is feasible once the (A)/(B) direction is chosen.
- **Risk bucket:** session-lifecycle + regression-prone (this is the SECOND bypass of the "composer bound to the right view" property — r9 renderUnresolvedRoute, r10 armFork — and option B touches the same fork lifecycle that r6-r8 churned). Recommend the orchestrator pick (A) vs (B) before the next build round; (B) is architecturally cleaner and fixes the queue too, but is the larger blast radius.
- **Owned files:** none changed. Pending candidate unchanged: `public/app.js` (r10 BUG-310 hunks).
- **Handoff:** Orchestrator — DECISION NEEDED: finding (b) cannot be fixed by `state.current`-only derivation (fork post-send init window is indistinguishable from a resume in observable state). Choose (A) couple draftKeyFor to a births-session pending flag, or (B) stop overloading `state.current.sessionId` for forks (cleaner, also fixes the queue, but session-lifecycle scope). Finding (a) is fixable by derivation under either.

### 2026-11-25 — worker (r12 build — derivation for finding (a); residual (b) accepted; BUG-312 filed)
- **Decision being executed is the ORCHESTRATOR's, recorded as theirs (explicitly "my call, not the user's"):** (1) BUILD finding (a) with derivation — `draftKeyFor(state.current)` pure, read at every save/restore, no cached key; armed fork derives to its OWN pending key, never the source; keep `setCurrentView`'s flush. (2) Finding (b) is an ACCEPTED residual for BUG-310 (fork counterpart of the accepted new-session residual — unsent visible text, nothing lost/resurrected, identical to pre-BUG-310 in-memory behaviour). (3) FILE a new ticket for option B. Verification terms unchanged (must-FAIL first via `context.route`, re-run r9 + r10 suites, `npm run gate`).
- **Built (all in `public/app.js`):**
  - `draftKeyFor(cur)` — pure derivation. `draftBase` (cached key) and `composerKey` REMOVED. An armed fork derives to `f\0<forkProject>\0<forkFrom>`; everything else to `draftKey(cur)`.
  - `saveDraft`/`flushDraft`/`restoreDraft` rewritten to derive the key fresh. `rekeyDraft` → `rekeyPendingDraft(oldKey,newKey)` with a `p\0|f\0 → s\0` prefix guard; session-init captures `draftOldKey` BEFORE the sessionId assignment and calls it. The fork-submit branch clears the `f\0` draft BEFORE clearing `forkFrom`. `keepUnsentStart` uses `draftKeyFor`.
  - **Two corrections found by the browser repro, NOT in the original r12 sketch — both needed for derivation to actually hold (they make the derived key STABLE, they are not new caches of the key):**
    - **`state.forkProject`** (new field, set in `armFork` and the frozen-bar fork, cleared with `forkFrom`): the fork draft key keys off this STABLE target id, not `cur.projectId`. Without it, `openSession`'s `selectProject(p.id)` (which moves `state.current.projectId` BEFORE the binder) mis-keyed the outgoing fork flush and LEAKED the fork text into the source session on switch-away. `setCurrentView` now clears `forkFrom`+`forkProject` BETWEEN flush and restore, so the outgoing fork flushes to `f\0` while the incoming plain session restores from `s\0` (a view change abandons any arming; `armFork` re-arms AFTER its own `openSession`).
    - **`boundComposerText`** (dirty-detection baseline = what `restoreDraft` last showed / `saveDraft` last wrote): `flushDraft` compares to THIS, not the Map. Comparing to the Map wiped the loaded draft at BOOT — `loadDrafts` fills the Map before the composer is ever restored, so an empty boot composer read as "user cleared it" (regressed T1/T4/T5/G1/G3/Q6a/B6/R7b/FA — 13 of 32 — until fixed). This caches the last-shown TEXT for dirty-detection, never WHICH key the composer owns (the key stays derived).
- **Verified — REAL headless chromium, ISOLATED fake-CLI scratch server (`/tmp/bug310/r11/boot.mjs`, bug-187-harness, `FAKE_INIT_DELAY_MS=8000`, two projects) on a free port; variant app.js via `context.route`, live file NEVER swapped. Finding-(a) suite `/tmp/bug310/r11/fork.mjs` drives the REAL fork UI (right-click row → "Fork to another project…" → pick project B), then types a draft and checks the SOURCE session.**
  - **MUST-FAIL** on the r10 baseline (`/tmp/bug310/r10/app.r10.js`, which has the `armFork` bug): **3/8** — FA1/FA2/FA3 behavioural checks FAIL, the fork text (`FA1/2/3-forktext`) turning up in / corrupting the source session (the 3 passes are setup + the unrelated "reload lands on an empty pending-new view").
  - **FIX** (`/tmp/bug310/r11/app.r11.js` = working tree): fork `8/8`; regression `/tmp/bug310/r9/suite.mjs` **32/32**; `/tmp/bug310/r10/deadlink.mjs` **8/8**.
  - `npm run gate` — **PASS, exit 0** (leak-gate + typecheck), unpiped.
- **Accepted residual (b), documented per the decision:** after a fork's first SEND, a follow-up typed in the fork's init window then a switch away stays as the SOURCE session's unsent draft. The fork's post-send `oldKey` is `s\0<source>` (not `p\0`/`f\0`), so `rekeyPendingDraft`'s prefix guard deliberately does NOT move it. Unsent text the user can see, nothing lost or resurrected; the fork counterpart of the accepted new-session residual. Removing it needs the overload removed — **filed as BUG-312**.
- **Filed BUG-312** — "An armed fork reuses the source session id, mis-keying per-view state" (option B). Written for the engineer: the invariant (an armed fork is a pending-new view, `sessionId == null`), the design sketch (source id → explicit field; `draftKeyFor` collapses to `draftKey`; session-init rekey removes residual (b)), the blast radius (`resetTranscript`/`isDriving`/`setBusy`/queue/`stampUserSubmit`/override persistence), and the proof bar. Includes the PARALLEL queue mis-key as evidence (`adoptQueueRows` keys `s\0<source>`, `retargetQueue` requires a `p\0` prefix, so a fork init-window queued message is mis-keyed to the source too).
- **Risk bucket:** session-lifecycle + regression-prone (THIRD bypass of the "composer bound to the right view" property — r9 renderUnresolvedRoute, r10 armFork, r12 the openSession `selectProject`-before-binder + boot-flush interactions). An independent clean-room re-verify is warranted before VERIFIED (generation is not its own verifier). Suggested attack: whether any OTHER view reassignment reaches the binder with `state.current.projectId` already moved (fork-flush key stability); whether the boot `boundComposerText='' ` baseline holds for a tab that reloads mid-edit with a pending debounce; the frozen-bar / needs-fork same-project fork draft (code-covered via `forkProject = state.current.projectId`, not driven in a browser this round).
- **Could not test this round:** the frozen-bar / Windows / isolation-change fork path in a browser (shares the `forkFrom`/`forkProject` mechanism; `forkProject` is set there too, but the repro drove only the cross-project row-menu fork); the queue mis-key itself (out of scope for BUG-310 — it is BUG-312's proof bar).
- **Owned files:** `public/app.js` (BUG-310 draft hunks). Scratch (not for commit): `/tmp/bug310/r11/{boot,fork,probe,probe2}.mjs`, `optionb-body.md`, `optionb.json`, variant `/tmp/bug310/r11/app.r11.js`; repointed `/tmp/bug310/{r9,r10}/info.json` to the r11 server.
- **Handoff:** Orchestrator — finding (a) fixed and self-verified (fork 8/8 must-FAIL→PASS, r9 32/32, r10 8/8, gate 0); residual (b) accepted + documented; option B filed as **BUG-312**. Commit `public/app.js`'s BUG-310 hunks ONLY (file carries other lanes' concurrent uncommitted work; no `git add -A`), then route to an independent clean-room re-verify before VERIFIED (high-stakes: session-lifecycle + regression-prone).

### 2026-11-28 — dispatch openai
- **Verification recorded:** dispatch openai run 01a22284-0272-7f00-868a-c395a208ee4a — VERDICT: BROKEN — mixed-state candidate 151a0b023af5. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — worker (r13 build — structural fix: synchronous keyed Map write; mirror-only debounce)
- **Orchestrator decision executed (round 13):** the cross-provider verify (run 01a22284, BROKEN) confirmed the risk named in r11 — the outgoing flush needs the OLD key AFTER state.current was already mutated. Repro: leaving project A's pending-new composer for project B WITHIN the 400 ms debounce stored A's text under `p\0<B>`, because `startNew`/`openSession` call `selectProject(B)` (which mutates `state.current.projectId` IN PLACE) BEFORE `setCurrentView`'s flush, so `draftKeyFor` derives B's key; waiting >400 ms hid it (the debounced save had already fired under A). Scoped to PENDING-NEW views: a real session's key is `s\0<encodedDir>\0<id>` (projectId-independent), so only `p\0<project>` is misdirected by a projectId move.
- **Structural fix (all in `public/app.js`, draft code only):**
  - The TYPED-edit path now writes the in-memory Map **synchronously** on every `input` event, under `draftKeyFor(state.current)` evaluated AT INPUT TIME (`recordComposerEdit`), and `boundComposerText` tracks the composer edit-by-edit. Only the sessionStorage MIRROR is debounced (`mirrorSoon`, keyless whole-Map copy). Split `writeDraft` into `putDraft` (Map surgery, no mirror) + `writeDraft` (putDraft+mirror). A `Map.set` of a string reference is O(1) — negligible per keystroke even on a 100k paste, and IME composition events just re-store the same key, so the synchronous write holds (no STOP needed).
  - `flushDraft` reduced to a MIRROR flush for the typed case (composer === bound → just land the pending mirror); it still saves under `cur`'s own key only if `composer !== bound` (a safety net for any programmatic fill that did not record). Because the Map is already current at input time, `setCurrentView`'s flush has nothing key-dependent left to misdirect.
  - Every programmatic composer write now records synchronously under the current view's key at that moment (`saveDraft(state.current)`): failed-send give-back (`rollBackPendingSend`), refused-start give-back (`rollBackPendingStart`), queue edit-conflict (`saveQueueEdit`), move-row-to-box (`moveRowToComposer`), slash pick (`pickSlash`). The send/clear/retry/keep-unsent paths already recorded.
- **Verified — REAL headless chromium over the ISOLATED fake-CLI scratch server** (two projects, `FAKE_INIT_DELAY_MS=8000`, a pre-listed synthetic source session for the fork arm); variant app.js via `context.route`, live file never swapped. Suite `~/.local/state/claude-station/scratch/bug310/r13/suite.mjs`:
  - **MUST-FAIL** on the pre-r13 baseline (`app.pre13.js`, my r13 hunks reversed on a copy of the working file — git writes/stash forbidden, HEAD lacks the uncommitted r12 work): **MF1** (cross-project pending-new→new within the debounce) and **MF2** (bare cross-project `selectProject` within the debounce) FAIL — 5 checks; A's text turns up under `p\0<B>` / in B's composer. 21/26.
  - **FIX** (`app.fix.js` = working tree): **26/26**. MF1/MF2 pass; the regression set passes on BOTH baseline and fix (so it is a real guard, and the fix regresses nothing): R1 reload-restore, R1b fast-then-reload (pagehide mirror flush), R2 switch A→B→A, R3 sent→empty, R3b init-window follow-up rekey `p\0A`→`s\0…`, R4 per-tab independence, R5 MIRROR_MAX exclusion (no freeze), R6 dead-link flush-to-own-key, R7 armed-fork finding-(a) via the real row menu.
- **Gate:** `npm run gate` run UNPIPED — **exit 1, but on TWO OTHER lanes' files, not mine.** leak-gate: 6 hits in `docs/analysis/right-rail-calm-survey.md` (home-path/username, 07:58, not my file); typecheck: `src/server/index.ts(18,69)` imports `laneSessionForAuthorFilter` from `../lib/session-provenance.mjs`, which does not exist on disk (a live lane's in-progress work, index.ts touched 16:36). `public/app.js` has ZERO references to either symbol, `node --check` passes, and it is browser JS outside the server tsconfig — it introduces no gate failure. The round-12 gate (earlier today) was exit 0, so both failures landed since, from concurrent lanes. My change is gate-clean in isolation; the tree-wide gate cannot reach 0 until those lanes fix their files (not mine to touch).
- **Risk bucket:** session-lifecycle + regression-prone (touches the composer-view-binding + the debounce timing that r9/r10/r12 each re-broke). Independent clean-room re-verify warranted before VERIFIED — suggested attack: a programmatic fill (give-back / slash / queue→box) FOLLOWED by a cross-project `selectProject` within the debounce (now covered by the synchronous record at each fill — confirm no fill site was missed); IME/composition on a real keyboard; and a pending mirror that is interrupted by `pagehide` mid-debounce (R1b covers the happy path).
- **Owned files:** `public/app.js` (BUG-310 draft hunks only). Scratch (persistent, NOT for commit): `~/.local/state/claude-station/scratch/bug310/r13/{boot,suite,probe,probe2,make-baseline}.mjs`, `app.fix.js`, `app.pre13.js`, `info.json`.
- **Handoff:** Orchestrator — the r11 risk is fixed structurally and self-verified (MF1/MF2 must-FAIL→PASS, 26/26 on the fix, 21/26 baseline with only the 5 must-FAIL checks red). Gate blocked by two OTHER lanes' files (named above), not mine. Commit `public/app.js`'s BUG-310 hunks ONLY once the tree's foreign gate failures clear (no `git add -A`); route to an independent clean-room re-verify before VERIFIED.

### 2026-11-28 — dispatch openai
- **Verification recorded:** dispatch openai run 01a22298-6d71-7b00-be27-1d43ae0b316a — VERDICT: BROKEN — mixed-state candidate 6554da0af266. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — worker (r14 build — fork send no longer deletes the SOURCE session's own draft)
- **Orchestrator decision executed (round 14):** the cross-provider verify (run 01a22298, BROKEN) found one residual on top of the r13 fix: start a fork from a source session that has its OWN saved unsent draft, type DIFFERENT text in the fork, and SEND — the source's draft was DELETED (reopening + reloading the source showed an empty composer). Root cause: the fork branch in `submit()` clears `state.forkFrom` BEFORE `startTurn`'s send-clear runs; `startTurn` then did `saveDraft(state.current)`, which re-derives the key with `forkFrom` already null → the source session's `s\0<encodedDir>\0<srcId>` key (armFork overloads `state.current.sessionId` with the source id), and wrote `''` there — deleting the source's own draft.
- **Fix (all in `public/app.js`, draft code only):** capture `const sentKey = draftKeyFor(state.current)` ONCE at the very top of `submit()`, before ANY state mutation (so for a fork send it is the armed-fork `f\0<forkProject>\0<srcId>` key, while `forkFrom` is still set). Thread `sentKey` through the three `submit`→`startTurn` calls (fork, resume-on-next-send, normal). `startTurn`'s send-clear now drops exactly `sentKey` (`writeDraft(sentKey, ''); boundComposerText = node.prompt.value;`) instead of re-deriving `draftKeyFor(state.current)` after the view moved. The handoff caller (`continueFrom`, line ~17867) passes no `sentKey` → falls back to the prior `saveDraft(state.current)` unchanged. The fork branch's existing r12 `writeDraft(draftKeyFor(state.current),'')` (clears the fork draft before clearing forkFrom) is kept — now redundant with the `sentKey` clear but harmless (both target `f\0`, neither the source `s\0`).
- **Verified — REAL headless chromium over the ISOLATED fake-CLI scratch server** (`~/.local/state/claude-station/scratch/bug310/r14/`, port chosen free; two projects + a pre-listed synthetic source session; variant app.js via `context.route`, live file never swapped). Suite `suite.mjs` (r13 set + the new MF-r14, 31 checks):
  - **MUST-FAIL** on the pre-r14 baseline (`app.pre14.js` = the working tree with ONLY my 6 r14 hunks reversed on a copy, so it carries the r13 fix but not r14): **MF-r14** FAILs — `the source session draft SURVIVES the fork send` got `null` (deleted), and `reopen+reload the source shows its draft` got `""`. **29/31** (the 3 MF-r14 SETUP checks pass; only the 2 behavioural assertions red). The clear is synchronous and pre-`connect()`, so the proof does not depend on the fake fork-start succeeding.
  - **FIX** (`app.fix.js` = working tree, r13+r14): **31/31**. MF-r14 passes (source draft survives the fork send AND restores on reopen+reload); the full r13 regression set (MF1, MF2, R1, R1b, R2, R3, R3b, R4, R5, R6, R7) still passes — no regression.
  - **Robustness (r14 dispatch ask):** the verifier's clean room timed out on R3's session-init. Suite now waits for init via `waitInit` (hash `/session/` + sid reconciliation, 45s) and reports a NON-landing as a loud `… SETUP: session-init landed` failure rather than a silent property failure.
- **Gate:** `npm run gate` run UNPIPED — **exit 1, on ONE OTHER lane's file, not mine.** leak-gate: 6 hits in `docs/analysis/right-rail-calm-survey.md` (home-path/username, lines 11/149/153 — not my file). **Typecheck now PASSES** (r13's foreign `src/server/index.ts` import failure has been resolved by that lane). `public/app.js` passes `node --check` and is not in any leak hit. My change is gate-clean in isolation; the tree-wide gate cannot reach 0 until that one doc lane fixes its file (not mine to touch).
- **Risk bucket:** session-lifecycle + regression-prone (composer-view key binding on the fork path). Independent clean-room re-verify still warranted before VERIFIED — suggested attack beyond MF-r14: a same-project fork send (armFork line ~17484 keeps the project; `sentKey` is `f\0<thisProject>\0<srcId>`) with the source holding its own draft; and a fork send whose `connect()` is superseded (goes to `keepUnsentStart` — confirm the source draft is untouched since the send-clear already ran correctly under `sentKey`).
- **Owned files:** `public/app.js` (BUG-310 draft hunks only; r13 + the 6 r14 hunks). Scratch (persistent, NOT for commit): `~/.local/state/claude-station/scratch/bug310/r14/{boot,suite,make-baseline}.mjs`, `app.fix.js`, `app.pre14.js`, `info.json`, `run.{pre14,fix}.out`.
- **Handoff:** Orchestrator — the r14 fork-source-draft residual is fixed and self-verified (MF-r14 must-FAIL→PASS, 31/31 on the fix, 29/31 baseline with only the 2 MF-r14 assertions red). Gate blocked only by `docs/analysis/right-rail-calm-survey.md` (another lane), not mine; typecheck is green again. Commit `public/app.js`'s BUG-310 hunks ONLY once that foreign leak-gate hit clears (no `git add -A`); route to an independent clean-room re-verify before VERIFIED.

### 2026-11-28 — dispatch openai
- **Verification recorded:** dispatch openai run 01a222a6-1d60-7313-a148-001a9856132a — VERDICT: BROKEN — mixed-state candidate 603b1cfe49c4. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — worker (BUG-312 plan review — cross-ref; residual (b) still open)

- Finding-(b) (the fork init-window follow-up rekeying to the source, run 01a222a6 BROKEN) is owned by **BUG-312**, whose durable fix is now blocked on a user/engineer design decision — see BUG-312's 2026-11-28 "plan + independent review" entry. The independent review found the ticket's literal mechanism (collapse the fork key to the target project's `p\0<target>` slot) would make a fork adopt/overwrite that project's in-progress new-session draft AND misroute its server-filed queued starts into the fork (`refreshStarts`/`retargetQueue` are keyed on `projectId`, not the draft key). Worker recommends the distinct-pending-identity variant (`state.current.forkPending` → `f\0` as a first-class pending key, start-adoption suppressed for forks). No `public/app.js` change this round; residual (b) stays open pending that decision.

### 2026-11-28 — orchestrator (engineering call)
- **Decision: DISTINCT IDENTITY** (not the user's; no hard stop). A fork must NEVER adopt or overwrite the target project's new-session draft or its queued starts; the `p\0<target>` collapse loses user data, so it is OUT. Build: `state.current.forkPending` (source id in an explicit field, `sessionId` null until the fork's own id arrives); a first-class `f\0` pending draft key rekeyed to `s\0<forkId>` at session-init; start-adoption + queue retargeting suppressed for forks; Finding #2 handled as the plan review left it.

### 2026-11-28 — worker (BUG-312 build cross-ref — r14 source-draft fix preserved)

- The BUG-312 distinct-identity fork redesign (built + self-verified this round — see BUG-312's "BUILD + self-verify" entry) REMOVES the r12 armed-fork draft key `f\0<forkProject>\0<source>` and the `state.forkProject` field, replacing them with a `state.current.forkPending` pending-identity and a first-class `f\0<project>\0<forkPending>` draft key. **BUG-310's r14 source-draft fix is preserved and re-verified:** the BUG-312 suite's MF-C assertion is exactly the r14 must-FAIL (a fork send must not delete the source session's own unsent draft) and PASSES on both the pre-312 baseline and the fix. The full r14 regression set (MF1/MF2, R1–R7) runs green in the BUG-312 suite (43/43 on the fix). No new BUG-310 change this round.

### 2026-11-28 — dispatch openai
- **Verification recorded:** dispatch openai run 01a2239e-c4fe-7332-a9f7-f5831bf724c0 — VERDICT: BROKEN — mixed-state candidate c37ce4c02ee3. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 1a79bf00-c06a-4848-bac6-564c439a3c1e — VERDICT: BROKEN — mixed-state candidate b7b355569f4c. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — worker (round 15 — selectProject bypass; state.current made IMMUTABLE)

- **Finding (verify 1a79bf00, BROKEN — same-provider, OpenAI out of quota):** a sidebar project-HEADER click calls `selectProject`, which set `state.current.projectId` IN PLACE with no flush/restore. Type a pending-new draft in project A, click project B's header, then: **C1 send** → B's composer still showed A's text, so Enter sent A's words as a B session AND left them under `p\0A` (double-lived; reappears on reload); **C2 clear** → the user clears what looks like their draft but the clear keys to `p\0B` while `p\0A` persists, so it "comes back" on reload; **C3 keep typing** → appended keystrokes land on top of A's carried-over text and `recordComposerEdit` writes `A-text+new` under `p\0B`, duplicating A's text across `p\0A` and `p\0B`. This was the **THIRD** bypass of the view binder (r9 `renderUnresolvedRoute`, r10 `armFork`, r15 `selectProject`). Patching each call site had failed three times.
- **Fix (structural, all in `public/app.js`, draft/view code only): `state.current` is now IMMUTABLE.** `Object.freeze` at the initial literal (line ~98) and at every assignment (`setCurrentView` → `state.current = freezeView(cur)`). The ONLY ways to change the view:
  - `setCurrentView(next)` — a VIEW change: flush outgoing draft → swap → restore (pre-existing binder; now freezes).
  - `rebindViewIdentity(partial)` — session-init ONLY: the SAME conversation gains/changes its real id (sessionId/encodedDir/forkPending); no flush/restore (the draft MOVE is `rekeyPendingDraft`); THROWS if `projectId` is in the partial.
  - `setViewMeta(partial)` — title/closed ONLY (non-identity metadata); no flush/restore; THROWS on any other key.
  Served as a strict-mode ES module, so any missed in-place write now **throws at its source** instead of silently mis-keying a draft three rounds later.
- **Enumerated in-place mutations (via `rg -n 'state\.current\.[A-Za-z_]+\s*=[^=]|Object\.assign\(state\.current|delete state\.current'` + bracket/compound/`++` scan) and their conversions — NO `Object.assign(state.current)` or `delete state.current` existed; all were `state.current.X = …`:**
  1. init literal (~98) — now `Object.freeze({...})`.
  2. `doRename` (~4028) `title` → `setViewMeta({ title })`.
  3. `doClose` (~4107) `closed` → `setViewMeta({ closed: next })`.
  4. `armFork` (r10 site) in-place sessionId/encodedDir/forkPending/os block → `setCurrentView({ ...state.current, projectId: target.id, encodedDir: null, sessionId: null, forkPending: sess.sessionId, os: 'linux' })` (forkFrom/forkEncodedDir re-armed AFTER the binder).
  5. **`selectProject` (~8972) `projectId` → `setCurrentView({ ...state.current, projectId: id })`** — THE r15 fix (guarded by `if (state.current.projectId !== id)`, so only a real project change routes through the binder).
  6. `session-init` sessionId/forkPending/encodedDir → `rebindViewIdentity({...})` (same-view identity refinement; no flush/restore).
  7. `startTurn` (~17378) `title` → `setViewMeta({ title: titleFrom(text) })`.
  8. startNew frozen-bar fork (~17661) in-place sessionId/encodedDir/forkPending/os block → `setCurrentView(forkView)` (source dir captured before; forkFrom/forkEncodedDir re-armed AFTER; redundant `restoreDraft` removed).
  9. boot fallback (~22279) `title = null` → `setViewMeta({ title: null })`.
  After conversion the `rg` enumeration returns only 2 comment lines; `node --check` passes.
- **Design decision (header click expand/collapse):** a project-header click (handler ~2241) toggles expansion AND calls `selectProject(p.id)`. Clicking a project header IS a "look at / compose for this project" selection (the intended BUG-106 behaviour — it re-scopes the dock). So it SHOULD change the view, via the binder, which correctly parks the outgoing draft. The one case that must NOT churn the draft — collapsing the ALREADY-current project — is already a no-op: `selectProject`'s `if (state.current.projectId !== id)` guard skips `setCurrentView` entirely when the project is unchanged. No separate handling needed; S2 below proves it.
- **Verified — REAL headless chromium over the ISOLATED fake-CLI scratch server** (`~/.local/state/claude-station/scratch/bug310/r15/`, free port; two ACTIVE projects — B given a recent synthetic session so it renders as an active sidebar row, the realistic busy-day two-project state, not folded into "inactive"; the header click driven through the REAL DOM `.pgroup[data-pid] .proj`, not `window.__station`; variant app.js via `context.route`, live file never swapped). Suite `suite.mjs` (C1/C2/C3 + S1–S3, 14 checks):
  - **MUST-FAIL** on the pre-r15 baseline (`app.pre15.js` = working tree with ONLY the `selectProject` fix reverted to the in-place write + `freezeView`/init-literal freeze neutralized, isolating exactly the r15 target): **10/14** — **C1** (composer shows B's empty view) FAIL got `"C1-A-TEXT"`; **C2** (composer the user clears is empty) FAIL got `"C2-A-TEXT"`; **C3** (B's draft is only new text) FAIL got `"C3-AXEND"` (A's text duplicated into B); plus **S1** (switch-back restores A's draft) FAIL got `"S1-B"`. The must-FAIL assertions are deterministic (no session-init dependency).
  - **FIX** (`app.fix.js` = working tree): **14/14** — C1/C2/C3 pass (switch shows B's empty view, A's draft parked under `p\0A`, no duplication, a B send leaves A's draft intact); S1 (A→B→A keeps each draft), S2 (collapsing current project keeps its draft — the guard no-op), S3 (browsing a foreign project does not disturb a docked session's `s\0` draft) all pass.
- **Anti-regression (all against the current working-tree app.js):** r14 suite (`bug310/r14/suite.mjs`, MF-r14 + MF1/2 + R1–R7) **31/31**; BUG-312 suite (`bug312/suite.mjs`, the distinct-identity fork redesign incl. the r14 source-draft must-FAIL) **43/43**; `verify-feat-073-new-session-row` **12/12**; `verify-bug-forkbar-direction` **16/16**. No regression.
- **R3/R3b session-init timeout (r15 dispatch ask):** the two checks the clean room saw time out are a wait-budget issue, not a logic bug — they PASS here (init lands within the 45s `waitInit` budget on this host). The r14/r15 suites already report a NON-landing as a LOUD `… SETUP: session-init landed` failure (`check(name,'timeout','landed')`), not a silent property red, so a slow room cannot masquerade as a broken draft property.
- **Gate:** `npm run gate` run UNPIPED — **exit 1, on ONE OTHER lane's file, not mine.** leak-gate: 6 hits in `docs/analysis/right-rail-calm-survey.md` (home-path/username, lines 11/149/153). **Typecheck PASSES.** `public/app.js` passes `node --check`, is not in any leak hit, and freezes cleanly. My change is gate-clean in isolation; the tree-wide gate cannot reach 0 until that one doc lane fixes its file (not mine to touch).
- **Risk bucket:** session-lifecycle + regression-prone (composer-view key binding; a structural immutability change touching every view mutation). Independent clean-room re-verify warranted before VERIFIED — suggested attacks beyond C1/C2/C3: drive a real cross-provider verify of the SEND path (a B session actually created carrying A's text on baseline vs nothing on fix); exercise `renderUnresolvedRoute`/dead-link routes and the fork init-window follow-up to confirm the freeze throws nowhere in normal flow (all suites green suggests it does not); confirm `setViewMeta`/`rebindViewIdentity` throw-guards never fire in a full session lifecycle.
- **Owned files:** `public/app.js` (BUG-310 draft/view hunks only; r13 + r14 + the r15 freeze/binder conversions). Scratch (persistent, NOT for commit): `~/.local/state/claude-station/scratch/bug310/r15/{boot,suite,make-baseline}.mjs`, `app.fix.js`, `app.pre15.js`, `info.json`, `run.{pre15,fix}.out`.
- **Handoff:** Orchestrator — the selectProject view-binder bypass (verify 1a79bf00) is fixed structurally: `state.current` is frozen, every in-place view mutation is converted, a missed one throws. Self-verified: C1/C2/C3 must-FAIL→PASS (10/14 baseline → 14/14 fix), r14 31/31, BUG-312 43/43, feat-073 12/12, forkbar 16/16. Gate blocked only by `docs/analysis/right-rail-calm-survey.md` (another lane); typecheck green. Commit `public/app.js`'s BUG-310 hunks ONLY once that foreign leak hit clears (no `git add -A`); route to an independent clean-room re-verify before VERIFIED.

### 2026-11-28 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 10db220c-d302-4b07-b605-4c573f2314bc — VERDICT: BROKEN — mixed-state candidate b955f62fbea0. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — worker (round 16 — session-init rekeyed the CURRENT view's key, not the born start's)

- **Finding (verify 10db220c, BROKEN — same-provider; OpenAI out of quota):** the r15 freeze held. The remaining defect is the r14 class one level up: the ENTIRE session-init identity-adoption block (public/app.js ~15481–15618) assumed `state.current` IS the session being born. It is not, when the user sends project A's FIRST message and then clicks project B's sidebar header BEFORE A's `system:init` lands. A sidebar header click (`selectProject`) does NOT change the driving socket (BUG-301: only `connect()` owns it, and `selectProject` does not reconnect), so A's delayed session-init still arrives with `state.current` = B. The baseline then (a) `draftOldKey = draftKeyFor(state.current)` = `p\0B`, and `rekeyPendingDraft(p\0B, s\0<dirA>\0<Asid>)` **moves B's own unsent draft INTO A's new session** — destroying it; (b) `rebindViewIdentity({sessionId})` + `syncUrl('replace')` **rebind B's view to A's session id and stamp A's URL onto B**. After a fresh load of B its composer is empty — the reported symptom.
- **Fix (all in `public/app.js`, BUG-310 draft/view code) — a pending start OWNS the key it was started from:**
  - New field `state.pendingStartDraftKey` (decl ~221), captured in `startTurn` in the SAME tick as `pendingStart` (~17511): `state.pendingStartDraftKey = sentKey ?? draftKeyFor(state.current)`. `sentKey` is the r14 submit-time capture, so it is the armed-fork `f\0…` key for a fork and the `p\0…` new-session key for a fresh start — **the exact key session-init must move, whatever view is on screen when init lands.**
  - session-init computes `bornKey` (the carried key, fallback `draftKeyFor(state.current)` for legacy/reattach) and `onBornView` (false only when `identityChanged && pendingStartDraftKey != null && draftKeyFor(state.current) !== bornKey` — i.e. a navigated-away birth). When **off the born view**, an early branch records ONLY the by-id facts the session owns (`declareLockedProvider`, `refreshAccountFact`, `adoptPendingOverrides(e.encodedDir,…)`, `persistOverrides`), moves the born draft+rows (`rekeyPendingDraft(bornKey, s\0<e.dir>\0<e.sid>)`, `retargetFiledRows(bornKey,…)`), consumes the key, and **returns without touching the on-screen view** — no `sdkSessionId`, no `rebindViewIdentity`, no surface repaint, no `syncUrl`, no requests clear. On the born view the existing body runs with `draftOldKey = bornKey` (identical to before: on-view `bornKey === draftKeyFor(state.current)`).
  - Lifecycle: consumed (nulled) in session-init both branches; cleared on the genuine ABANDON paths (`rollBackPendingStart`, `handleLiveElsewhere`, `keepUnconfirmedStart`, `queueRetryableRefusal`, survivor-delivery, both reattach settles). **Deliberately NOT cleared at the fresh-start success ack** (that ack can PRECEDE session-init — the ack-first ordering the r20 note documents — and session-init still needs the key) **nor in `clearPendingDelivery`** (an `openSession`/`startNew` nav whose born session still inits). The single-slot model matches `pendingStart`'s own (startTurn guards on `pendingStart != null`, so two starts cannot overlap); a stale key is additionally guarded harmless by the `identityChanged && key-mismatch` condition.
- **Other "acts on the current view's key" async sites found + handled (the dispatch's list):**
  1. **session-init draft rekey** (`rekeyPendingDraft(draftOldKey=draftKeyFor(state.current), …)`) — the reported defect; fixed via `bornKey` + the off-view branch. The whole view-identity/surface/URL/requests body is now gated behind `onBornView`.
  2. **`retargetQueue` → `retargetFiledRows`** (the filed-rows sibling): `retargetQueue` keyed the move off `draftKey(state.current)`. Extracted a pure `retargetFiledRows(fromKey,toKey,target)` that keys off an EXPLICIT born key and touches no live-queue binding / repaint; `retargetQueue` now calls it (on-view behaviour unchanged), and the off-view branch calls it with `bornKey` + the real `s\0` key + an A-identity target. (Verified by `probe-q.mjs`: on the fix A's queued row retargets to A's own dir+session then delivers; the baseline retargets it to a CORRUPTED B-dir/A-session target produced by the view rebind. Both empty the client store, so this difference is observable only server-side — not a suite red/green, hence a probe not a must-FAIL case.)
  - Audited and left unconditional because they are by-id/by-socket, not view-keyed: `declareLockedProvider(e.sessionId,…)`, `refreshAccountFact(e.sessionId)`, `adoptPendingOverrides(dir,e.sessionId,fromWs)` (socket-gated `st.ws===fromWs`), `persistOverrides` (writes only the born session's bag). The model/`liveWireModel`, `paintProvSurfaces`/`paintIntegrations`, `refreshCurrentProjectSessions`, requests-clear and `syncUrl` are all now inside the on-born-view body (they repaint the on-screen view and MUST NOT run for a foreign one).
- **Verified — REAL headless chromium over the ISOLATED fake-CLI scratch server** (`~/.local/state/claude-station/scratch/bug310/r16/`, free port, two ACTIVE projects; `FAKE_INIT_DELAY_MS=8000` widens the init window; header click driven through the REAL DOM `.pgroup[data-pid] .proj`; the first message SENT via real `#prompt` Enter; variant app.js via `context.route`, live file never swapped). `suite.mjs`:
  - **MUST-FAIL** on `app.pre16.js` (= `app.fix.js` with ONLY the session-init bornKey/onBornView block reverted to `draftOldKey = draftKeyFor(state.current)`, isolating exactly the r16 behaviour): **7/12** — the 5 M1 core assertions RED: B's draft moved out of `p\0B` (got `null`), B's text captured under `s\0<dirA>\0<sid>`, B's view rebound to A's session id, B's URL stamped with `/session/`, and (the durable user reality) loading B's project URL fresh shows an EMPTY composer (draft destroyed).
  - **FIX** (`app.fix.js` = working tree): **12/12** — all M1 pass (B's draft stays under `p\0B`, no `s\0` captures it, B's view stays pending-new in B, B's URL unstamped, loading B's URL restores the draft); regression **SN1** (on the born view the init-window follow-up still moves onto A's real `s\0` key, not left under `p\0A`) and **SN2** (plain A→B→A header switches keep each draft with its own view) pass.
  - NOTE on the reload probe: a sidebar header click never writes the URL (`selectProject` moves the SELECTION, not the route — pre-existing), so a raw `reload()` lands on A's URL regardless of the fix; the live composer DOM can also still *show* B's text after the store is wiped. The durable, honest probe is therefore **loading B's project URL fresh** (reads sessionStorage), which cleanly separates baseline (destroyed→empty) from fix (intact).
- **Anti-regression (all against the current working-tree `public/app.js`):** r15 suite **14/14**; r14 suite **31/31**; BUG-312 suite **43/43**; `verify-feat-073-new-session-row` **12/12**; `verify-bug-forkbar-direction` **16/16**. No regression.
- **Gate:** `npm run gate` run UNPIPED — **exit 1, FOREIGN only.** leak-gate: 8 hits in 2 OTHER lanes' files — `docs/analysis/right-rail-calm-survey.md` (lines 11/149/153) and `src/server/agent-slice.ts:273` (home-path/username). **Typecheck PASSES.** My only edited file `public/app.js` is in NO leak hit and passes `node --check`. My change is gate-clean in isolation; the tree-wide gate cannot reach 0 until those two foreign files clear (not mine to touch).
- **Risk bucket:** session-lifecycle + regression-prone (session-init identity adoption; the key that moves a draft from pending→real). Independent clean-room re-verify warranted before VERIFIED — suggested attacks: (a) the concurrent-starts edge (start A, let its ack clear `pendingStart`, start B during A's still-open init window, then confirm A's late init does not misuse B's carried key); (b) server-side confirmation that the off-view queue row delivers to A's session, not the corrupted B-dir target the baseline produced; (c) the openSession/startNew (not header-click) navigation during the init window, which DOES call `clearPendingDelivery` yet still inits the born session — confirm the draft still moves to the born session there too.
- **Owned files:** `public/app.js` (BUG-310 draft/view hunks only; r13+r14+r15+r16). Scratch (persistent, NOT for commit): `~/.local/state/claude-station/scratch/bug310/r16/{boot,suite,make-baseline,probe,probe-q}.mjs`, `app.fix.js`, `app.pre16.js`, `info.json`, `run.{pre16,fix}.out`.
- **Handoff:** Orchestrator — the session-init off-view rekey (verify 10db220c) is fixed: a pending start carries the key it was typed under (`pendingStartDraftKey`), and session-init moves ONLY that key to the real `s\0` id and touches the on-screen view only when it is still the born one; the filed-queue sibling (`retargetFiledRows`) is fixed the same way. Self-verified: M1 must-FAIL→PASS (7/12 baseline → 12/12 fix), r15 14/14, r14 31/31, BUG-312 43/43, feat-073 12/12, forkbar 16/16. Gate blocked only by two FOREIGN files (right-rail-calm-survey.md, agent-slice.ts); typecheck green. Commit `public/app.js`'s BUG-310 hunks ONLY once those foreign leak hits clear (no `git add -A`); route to an independent clean-room re-verify (high-stakes: session-lifecycle) before VERIFIED.

### 2026-11-28 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 31704dff-b5dc-4103-98c6-56e2e7edc08e — VERDICT: BROKEN — mixed-state candidate 7351595fdd77. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — worker (round 17 — the composer accepted input while bound to NO view)

- **Finding (verify 31704dff, BROKEN — same-provider):** round 16 held. The remaining defect is earlier in the lifecycle than any rekey: after a RELOAD of a session deep link, the composer is painted, enabled and EMPTY while `applyRoute` is still resolving the link — `state.current` is still the boot default `{projectId:null,…}`, so `draftKeyFor(state.current)` is null. On a SLOW link (the phone over Tailscale; `resolveRouteSession` awaits the cold `/api/projects/<id>/sessions` list before it can `openSession`→`setCurrentView`) that window is open for seconds. Text typed in it is recorded under NO key (`recordComposerEdit` returns on a null key — public/app.js ~5803), and the moment the route binds, `setCurrentView`→`restoreDraft` overwrites the composer with the bound view's stored draft. The user's keystrokes vanish.
- **Fix (by construction — the composer must not accept input while bound to no view):**
  - `public/index.html`: the `#prompt` textarea now ships **`disabled` with placeholder `"Loading…"`**. The browser paints it disabled before app.js even runs, so the unbound window is shut from the first frame — no enabled-then-disabled flash on the fast path.
  - `public/app.js`: new `reflectComposerBinding()` (after `restoreDraft`, ~5843) — `const bound = draftKeyFor(state.current) != null; node.prompt.disabled = !bound; placeholder = bound ? 'Message Claude…' : 'Loading…'`. Called at the end of **`setCurrentView`** (the ONE binder — every view change routes through it, so a bound view enables the composer and an unbound one keeps it disabled) and in **`paintComposerFor`**'s main-thread branch (replacing the old unconditional `disabled = false` / `placeholder = 'Message Claude…'`, so a repaint can never enable an unbound composer either). `disabled` (not `readOnly`) was chosen so the element is also untypeable AND skipped in the tab order while unbound; no autofocus/share-target/prefill path writes the composer before the first bind (all `node.prompt.focus()` sites fire after a view is open), so disabling needs no escape hatch.
  - Net: no unkeyed composer text can ever exist — the data-loss path is removed at its source, not patched at the rekey.
- **Verified — REAL headless chromium over the ISOLATED fake-CLI scratch server** (`~/.local/state/claude-station/scratch/bug310/r17/`, free port, ONE project A with a REAL listed session to deep-link to). The SLOW link is simulated honestly by **delaying the real `/api/projects/<id>/sessions` response ~5 s via `context.route` (then `route.continue()` to the real server)** — not a fabricated body — which blocks `applyRoute`'s bind while the composer is already painted. The variant document (fix ships the textarea disabled, baseline enabled) AND app.js are both served via `context.route`. `suite.mjs`:
  - **MUST-FAIL** on the reverted baseline (`app.pre17.js` + `index.pre17.html` = the live files with ONLY the r17 hunks reverted — `reflectComposerBinding` + its two call sites removed, the textarea restored to enabled): **12/15**, the 3 M1 window assertions RED — during the loading window the composer is NOT disabled (enabled), the placeholder is `"Message Claude…"` not `"Loading…"`, and text typed in the window LANDS in the composer (then the `[witness] baseline-would-lose = true` line confirms that text is gone after the bind — the exact reported data loss).
  - **FIX** (live `public/app.js` + `public/index.html`): **15/15** — during the window the composer is disabled + `"Loading…"` and typing lands no text; once the route binds the composer is enabled, placeholder returns to `"Message Claude…"`, shows the session's own (empty) draft with no orphaned loading text, and accepts input again (no focus/input regression). SN1 (fast deep link: binds promptly, enabled, typeable — no flash) and SN2 (plain project view: pending-new composer enabled and its draft recorded under `p\0<project>`) both pass.
- **Anti-regression (all against the live working-tree `public/app.js`; the scratch servers serve the live `index.html` with the new `disabled` attribute, so these also prove the attribute does not break a normal bound composer):** r16 suite **12/12**; r15 **14/14**; r14 **31/31**; BUG-312 **43/43**; `verify-feat-073-new-session-row` **12/12**; `verify-bug-forkbar-direction` **16/16**. No regression.
- **Gate:** `npm run gate` run UNPIPED — **exit 1, FOREIGN only.** leak-gate: 6 hits in 1 OTHER lane's file — `docs/analysis/right-rail-calm-survey.md` (lines 11/149/153, home-path/username). **Typecheck PASSES.** My edited files `public/app.js` and `public/index.html` are in NO leak hit and `node --check` passes. My change is gate-clean in isolation; the tree-wide gate cannot reach 0 until that foreign file clears (not mine to touch).
- **Risk bucket:** session-lifecycle (composer binding / data-loss-prevention) — but a SMALL, self-contained UI-gating change (disable-until-bound), not a rekey. An independent clean-room re-verify is reasonable but lower-stakes than r16; suggested attacks: (a) a share-target / prefill / autofocus path that writes the composer before the first `setCurrentView` (I found none, but a clean-room should confirm); (b) a view that legitimately has a null binding AFTER boot (e.g. a dead-link `renderUnresolvedRoute`) — confirm the composer is correctly disabled there and re-enables on the next real open; (c) confirm no visible "Loading…"→"Message Claude…" flash on a genuinely fast local load.
- **Owned files:** `public/app.js` (BUG-310 r17 hunks: `reflectComposerBinding` + its 2 call sites), `public/index.html` (the `#prompt` `disabled`/`"Loading…"` change). Scratch (persistent, NOT for commit): `~/.local/state/claude-station/scratch/bug310/r17/{boot,suite,make-baseline}.mjs`, `app.fix.js`/`index.fix.html`, `app.pre17.js`/`index.pre17.html`, `info.json`.
- **Handoff:** Orchestrator — the unbound-composer data-loss (verify 31704dff) is fixed by construction: the composer ships disabled and `reflectComposerBinding()` enables it only once a view binds, so text can never be typed under a null key. Self-verified: M1 must-FAIL→PASS (baseline 12/15 with the 3 window asserts red → fix 15/15), r16 12/12, r15 14/14, r14 31/31, BUG-312 43/43, feat-073 12/12, forkbar 16/16. Gate blocked only by the FOREIGN `right-rail-calm-survey.md`; typecheck green; `public/app.js` + `public/index.html` leak-clean. Commit those two files' BUG-310 r17 hunks ONLY once that foreign leak clears (no `git add -A`); an independent clean-room re-verify is reasonable (session-lifecycle, lower-stakes than r16).

### 2026-11-28 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 72a9f13f-3752-48ef-af90-56b0ddd3da95 — VERDICT: BROKEN — mixed-state candidate 07cccba0a063. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-28 — worker (round 18 — a plain resume whose init renames the id stranded the pre-init follow-up)

- **Finding (verify 72a9f13f, BROKEN — same-provider; the verifier itself tagged this UNREACHABLE on the real CLI):** everything reachable held. The one residual: when a plain RESUME's session-init names a NEW session id, a follow-up typed before init stays under the OLD `s\0<oldId>` key, because `rekeyPendingDraft` only moved `p\0…` and `f\0…` keys (its guard `return`ed on any `s\0` oldKey). The captured `pendingStartDraftKey` for a resume IS `s\0<oldId>` (sentKey/`draftKeyFor(state.current)` at submit), so the on-born-view move `rekeyPendingDraft(draftOldKey=s\0<oldId>, draftKeyFor(state.current)=s\0<newId>)` was rejected — the follow-up stranded. Sending it then clears only `s\0<newId>`, so the text reappears in the old session after a reload. The REAL CLI keeps the id on a plain resume (so oldKey === newKey, a no-op), which is why this is unreachable there; the fake CLI (SDK_ID is per-process) renames it, and the fix costs one line and makes the invariant hold regardless of CLI behaviour.
- **Fix (one line, minimal — `public/app.js` `rekeyPendingDraft`):** relaxed the prefix guard from `(oldKey p\0 || f\0)` to `(oldKey p\0 || f\0 || s\0)`, so the key THIS start owns is moved to `s\0<newId>` whatever its prefix. The pre-existing `oldKey === newKey` early-return keeps the common same-id resume (the real CLI) a no-op, so the change is inert everywhere except an id-renaming resume. No new call site, no new state, no change to the r16 on-born-view rebinding (the move already runs through the same `draftOldKey`/`rekeyPendingDraft` path). Updated the function doc (the old "accepted s\0 residual" note was stale post-BUG-312).
- **Verified — REAL headless chromium over the ISOLATED fake-CLI scratch server** (`~/.local/state/claude-station/scratch/bug310/r18/`, free port, ONE project A with a REAL listed session to resume; `FAKE_INIT_DELAY_MS=8000` widens the init window; the fake CLI's per-process SDK_ID renames the id on resume, reproducing the precondition). The flow is driven through the REAL DOM: open the session via its deep link, SEND a resume message (`#prompt` Enter), then type the follow-up during the init window, then let session-init land with the new id. `suite.mjs`:
  - **MUST-FAIL** on `app.pre18.js` (= live `public/app.js` with ONLY the one-line guard reverted — the `|| oldKey.startsWith('s\x00')` clause dropped): **6/9**, the 3 M1 core assertions RED — after the id rename the follow-up still lives under the OLD `s\0<oldId>` key (not the new one), the old key is NOT cleared, and sessionStorage still carries it under the old key (the durable reappear-after-reload symptom). The setup asserts and the SN regression pass on the baseline too, isolating the defect to exactly the `s\0` move.
  - **FIX** (live `public/app.js`): **9/9** — after the rename the follow-up lives under the NEW `s\0<newId>` key only, the old key is cleared, and sessionStorage holds it only under the new key. SN (a NORMAL new-session init with the SAME relaxed guard still moves `p\0A → s\0<newId>` and leaves nothing under `p\0A`) passes — proving the guard relaxation does not disturb the common pending→real path.
- **Anti-regression (all against the live working-tree `public/app.js`):** r17 suite **15/15**; r16 **12/12**; r14 **31/31**; BUG-312 **43/43**. No regression. (r17's `index.html` `disabled` change is unaffected by this round; it was re-exercised via the scratch servers serving the live HTML.)
- **Gate:** `npm run gate` run UNPIPED — **exit 1, FOREIGN only.** leak-gate: 6 hits in 1 OTHER lane's file — `docs/analysis/right-rail-calm-survey.md` (lines 11/149/153). **Typecheck PASSES.** My only edited file `public/app.js` is in NO leak hit and `node --check` passes. My change is gate-clean in isolation.
- **Risk bucket:** session-lifecycle (the pending→real draft move) but a ONE-LINE, inert-unless-id-renames guard relaxation — very low blast radius, and the case it fixes is unreachable on the real CLI today. An independent clean-room re-verify is optional; if run, confirm (a) a same-id resume is still a no-op (no spurious move/clear), (b) the off-born-view branch (navigate away during an id-renaming resume) also moves the `s\0` born key correctly, (c) no `s\0`→`s\0` move fires for an already-real session that merely re-emits init with its own id.
- **Owned files:** `public/app.js` (BUG-310 r18: the one-line `rekeyPendingDraft` guard + its doc comment). Scratch (persistent, NOT for commit): `~/.local/state/claude-station/scratch/bug310/r18/{boot,suite,make-baseline}.mjs`, `app.fix.js`, `app.pre18.js`, `info.json`.
- **Handoff:** Orchestrator — the resume-renames-id strand (verify 72a9f13f, UNREACHABLE on the real CLI) is fixed by one line: `rekeyPendingDraft` now also moves an `s\0` born key to `s\0<newId>`, inert for the common same-id resume. Self-verified: M1 must-FAIL→PASS (baseline 6/9 with the 3 core asserts red → fix 9/9), r17 15/15, r16 12/12, r14 31/31, BUG-312 43/43. Gate blocked only by the FOREIGN `right-rail-calm-survey.md`; typecheck green; `public/app.js` leak-clean. Commit the one-line BUG-310 r18 hunk ONLY once that foreign leak clears (no `git add -A`); independent re-verify optional (very low-stakes, unreachable on the real CLI).

### 2026-11-28 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 34766a36-9057-48d2-963a-5e72bbb62d26 — VERDICT: BROKEN — mixed-state candidate fbe2920800c1. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (round 19 — the r15 freeze regressed three live paths)

- **Step 0 — IS THE r15 FREEZE LIVE?** YES. `systemctl --user show claude-station` → `ExecStart=node <repo>/src/server/index.ts`, `WorkingDirectory=<repo>` (the project checkout); `src/server/index.ts:322` serves `PUBLIC = path.join(projectRoot(), 'public')` per-request (`fs.readFileSync`/`createReadStream`, `cache-control: no-store`, ~L495-514). So the running service serves the **working-tree** `public/app.js` on every request — the r15-freeze regression is live on any page reload, not hypothetical.
- **Finding (verify 34766a36, BROKEN):** r15 froze `state.current` (`Object.freeze` via `freezeView` at every assignment) and rewrote the then-known writers to go through `setViewMeta`/`setCurrentView`/`rebindViewIdentity`. Three write paths survived because they mutate `state.current` through a LOCAL ALIAS (`const cur = state.current; cur.X = …`) — a shape the r15 literal enumeration did not match — and so now throw `TypeError: Cannot assign to read only property` or silently drop a field at runtime. **Alias audit (ast-grep `const $V = state.current` + data-flow read of every write through each alias): the ONLY alias writes that reach the frozen object are two `cur.closed =` sites — `loadSessions` (~L1881) and `doCloseCurrent` (~L4446).** Every other `state.current` alias is read-only or aliases a different object (the `settleCut` thread param, `reconnectCtl`, `state.agents.get`, DOM `v`, the read-only `outboxTarget` and ~L18194 reads). `doClose` (row menu, ~L4142) already used `setViewMeta` and was never affected. Fixes 2 and 3 are not alias-writes but two more freeze-era regressions in the same lifecycle (fork identity split across a view change; a live-send into the wrong session).
- **Fix 1 — the two alias writes (crown Close/Reopen + list-reload closed-derivation):**
  - `doCloseCurrent` (~L4446): `cur.closed = next` → **`if (state.current.sessionId === cur.sessionId && state.current.encodedDir === cur.encodedDir) setViewMeta({ closed: next });`** — routes the metadata write through the one sanctioned mutator, and only when the view still on screen IS this session (the `await` above yields; if the user moved on, the refetch reconciles instead).
  - `loadSessions` (~L1881): `cur.closed = api.closedOf(row)` → **`setViewMeta({ closed: api.closedOf(row) })`** (inside the existing disagreement guard).
- **Fix 2 — fork identity is one fact (`setCurrentView` ~L5926):** the unconditional `state.forkFrom = null; state.forkEncodedDir = null;` on a view change dropped the module-level fork half while the view kept `forkPending` — so after arming A→B then clicking A's header then B's header the composer still showed the fork text but `forkFrom` was null, and Enter sent a plain new session. Changed to **`if (!cur.forkPending) { state.forkFrom = null; state.forkEncodedDir = null; }`** — the fork identity is kept whole or dropped whole, keyed off the restored view's own `forkPending`.
- **Fix 3 — submit targets the on-screen identity, not the pending start (`submit` ~L17306):** after starting a session in A then browsing to B (a bare `selectProject`, which does NOT move `openProjectId`), `dockIsForeign()` is true (`openProjectId=A ≠ current.projectId=B`). The live-send block `if (state.live && state.ws)` fired on B's Enter and delivered B's text into A's still-open socket (and cleared `p\0B`). Guarded to **`if (state.live && state.ws && !dockIsForeign())`** — when the on-screen view is foreign to the live dock, submit falls through to the start gate and begins B's OWN session instead of live-sending into A. The legitimate same-project init window is unaffected (`dockIsForeign` false there).
- **Verified — REAL headless chromium over an ISOLATED fake-CLI scratch server** (`~/.local/state/claude-station/scratch/bug310/r19/`, free port, `FAKE_INIT_DELAY_MS=8000` to widen the init race; TWO projects — A with a real session to open/fork/close, B empty). Every page carries a `pageerror` listener filtering `TypeError|read only property|Cannot assign` (the freeze net). The baseline `app.pre19.js` = live `public/app.js` with ONLY the four fix hunks' BEHAVIOUR reverted (each revert string verified unique). `suite.mjs`:
  - **MUST-FAIL on baseline — 17/25**, all three fixes' discriminators RED: **M1a** crown Close throws the TypeError, does not toggle closed, label stays "Close" (4 red); **M1b** a server-side close out-of-band then list-reload does NOT reconcile the open view to closed (the ~L1881 alias write throws mid-`loadSessions`); **M2** `forkFrom`/`forkEncodedDir` are cleared across the two `selectProject` hops (fork identity split); **M3** submit INSTANTLY adopts A's live session id (the live-send into A grafts A's id onto the B view within ~300 ms — a fresh start cannot yield an id until the 8 s init window, so "sessionId still null at +2 s" is the decisive discriminator).
  - **FIX (live `public/app.js`) — 25/25:** crown Close/Reopen toggles with no TypeError; the list-reload reconciles closed with no throw; the fork survives both hops with its whole identity (`forkFrom`+`forkEncodedDir`+view `forkPending` all intact, text restored under `f\0`); submit takes the start gate (sessionId null at +2 s) and births B's OWN session, not a live-send into A. No uncaught TypeError in any arm.
  - **Pageerror sweep:** the TypeError net rides M1a/M1b/M2/M3; M1a fires it on baseline and is clean on the fix. Rename/archive/title/busy-closed-derivation have **no alias writes** (the audit above is the stronger guarantee that they cannot hit the frozen object), so they are covered by construction rather than a per-action click.
- **Anti-regression (all against the live working-tree `public/app.js`):** r18 **9/9**; r17 **15/15** (live `index.html`); r16 **12/12**; r14 **31/31**; BUG-312 **43/43**; `verify-feat-073-new-session-row` **12/12**; `verify-bug-forkbar-direction` **16/16**. No regression.
- **Gate:** `npm run gate` run UNPIPED — **exit 1, FOREIGN only.** leak-gate: 6 hits in 1 OTHER lane's file — `docs/analysis/right-rail-calm-survey.md` (lines 11/149/153, home-path/username). **Typecheck PASSES.** My only edited file `public/app.js` is in NO leak hit and `node --check` passes. My change is gate-clean in isolation; the tree-wide gate cannot reach 0 until that foreign file clears (not mine to touch).
- **Risk bucket:** session-lifecycle + regression-prone (fixes a regression a prior fix introduced — `regressed-from: BUG-310 r15 freeze`). An independent clean-room re-verify is WARRANTED. Suggested attacks: (a) another alias-write to `state.current` the audit missed (re-run the ast-grep on a fresh tree); (b) a `doCloseCurrent` race where the user moves on during the `await` — confirm the guard + refetch reconcile and never write the wrong view; (c) Fix-2 — a view change that SHOULD drop a stale fork (e.g. opening a real session while a fork was armed) still clears `forkFrom` (confirm `forkPending` is false on those targets); (d) Fix-3 — confirm a legitimate same-project send during init still live-sends (dockIsForeign false) and that a queued/busy send in a foreign dock is handled.
- **Owned files:** `public/app.js` (BUG-310 r19: the four hunks at ~L1881, ~L4446, ~L5926, ~L17306). Scratch (persistent, NOT for commit): `~/.local/state/claude-station/scratch/bug310/r19/{boot,suite,make-baseline}.mjs`, `app.fix.js`, `app.pre19.js`, `info.json`.
- **Handoff:** Orchestrator — the r15-freeze regression (verify 34766a36) is LIVE-serving (step 0 confirmed) and fixed in three places: the two surviving `cur.closed=` alias writes (loadSessions L1881, doCloseCurrent L4446) now route through `setViewMeta`; fork identity is kept/dropped whole in `setCurrentView`; and submit guards its live-send with `!dockIsForeign()` so a foreign-dock Enter starts the on-screen session instead of live-sending into the old one. Self-verified: must-FAIL→PASS for all three (baseline 17/25 → fix 25/25), r18 9/9, r17 15/15, r16 12/12, r14 31/31, BUG-312 43/43, feat-073 12/12, forkbar 16/16. Gate blocked only by the FOREIGN `right-rail-calm-survey.md`; typecheck green; `public/app.js` leak-clean. Commit the four BUG-310 r19 hunks ONLY once that foreign leak clears (no `git add -A`); route to an independent clean-room re-verify (session-lifecycle, regressed-from r15) before VERIFIED.

### 2026-11-28 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 7887673d-8d7c-4712-95df-298811a9b0e3 — VERDICT: HOLDS — mixed-state candidate 57234e4f1a69. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker
- **HOLDS stands on current bytes:** Drain 2026-11-29 finish lane: the latest HOLDS candidate 57234e4f (run 7887673d, same-provider) matches HEAD byte-for-byte for every frozen file (public/app.js, public/index.html), so the HOLDS covers the committed bytes. Cross-provider verify owed.
