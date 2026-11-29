```orchard-ticket
{
  "id": "BUG-314",
  "type": "bug",
  "title": "Per-session model/effort do not sync across devices (no single server owner)",
  "summary": "A session's model and effort still ride the WS set-model op plus localStorage, with no single server owner, so a second device reads the project default and cannot durably change them. This is the model/effort half of the ARCH-010 defect BUG-313 fixed for permissionMode; BUG-313 deferred it and refused model/effort at its write surface.",
  "impact_if_we_wait": "Model and effort pickers show and apply the WRONG value on a second device: a user who set Opus/high on the PC sees the default on the phone and cannot reliably change it, mirroring the permission-skip symptom that prompted BUG-313. Session cost/quality silently diverges per device.",
  "current_need": "engineer-ready: route the live model/effort change through the server-owned per-session record and neutralise the WS set-model op, symmetric to the permissionMode fix; then make the record the single owner readers converge on.",
  "severity": "medium",
  "area": "dashboard client / session settings sync",
  "reported": "2026-11-25",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-25",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "model and effort have ONE server-owned authority: the existing HMAC-sealed per-session record (session-settings.ts), the same owner permissionMode got in BUG-313",
    "the user-gated POST accepts model/effort, applies to the live CLI first, persists rev+1 only on acceptance; an agent caller is still 403",
    "the WS set-model op is neutralised as a durable writer, as BUG-313 did to set-permission-mode, so there is no second live writer (ARCH-010)",
    "every device reads model/effort from the record (liveness-independent GET, live-row merge) and the client demotes localStorage below it",
    "a stale localStorage model/effort override no longer beats the record on resume; the client stops sending state.overrides.model once a session id exists",
    "security invariant preserved: an agent cannot forge model/effort — unsealed record ignored on read, write route 403 for an agent caller"
  ],
  "code_refs": [],
  "related": [
    {
      "id": "BUG-313",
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

# BUG-314 — Per-session model/effort do not sync across devices (no single server owner)

## Why this exists

BUG-313 made the per-session **permissionMode** have one server-owned, HMAC-sealed owner (`src/server/session-settings.ts`) that every device reads and only a user-gated POST may write. It was NARROWED (round 4) to permissionMode only. **model** and **effort** were half-built in earlier BUG-313 rounds — a record data layer existed, but live convergence did not: the live model path still rode the WS `set-model` op + the opening browser's `localStorage` override, so a device's stale override beat the record on resume. Leaving that half-record live would make it a SECOND writer for a fact whose live owner was not retired — the exact ARCH-010 defect BUG-313 exists to remove. So BUG-313 **removed** model/effort from its write/apply/birth paths and from the client, and **refuses** them at the POST validation surface (400, message names this ticket). This ticket finishes the job for model/effort, symmetric to the permissionMode fix.

## Engineer-ready spec

**Server**
- `src/server/validate.ts` `validateSessionSettingsPatch`: widen `SESSION_SETTINGS_FIELDS` and `SessionSettingsPatch` to include `model` and `effort` (remove the BUG-314 refusal branch). Keep the shared `validateProjectPatch` dialect so there is no second type-checker.
- `src/server/index.ts` POST `/api/sessions/:id/settings`: inside the per-session settings lock, after applying permissionMode to the live bridge, ALSO apply model/effort to the live bridge FIRST (`b.setModel` / effort) and persist (rev+1) ONLY on CLI acceptance; a refusal returns the error and persists nothing (same contract permissionMode has). Agent caller still 403 via `requireUserCaller(...,{allowPaired:true})`.
- `src/server/agent-bridge.ts`: on resume/seed, read model/effort from the record (do NOT skip the record when the client override key is present); re-capture model/effort at birth into `#birthSettings` if that is where the owner should seed.
- Neutralise the WS `set-model` op as a DURABLE writer: it must not write state that outranks the record (mirror how BUG-313 made the WS `set-permission-mode` op refuse — see the WS-REJECT checks in `scripts/verify-bug-313-settings-sync.mjs`). Decide whether to retire the op or make it route through the record.

**Client (`public/app.js`)**
- Restore the per-session model/effort persistence the BUG-313 narrowing removed, but pointed at the RECORD route (the three `persistSessionSetting` call sites removed in BUG-313: `finishModelLive`, the model/effort popover loop, `applyModel`). Reintroduce a persist helper that POSTs to `/api/sessions/:id/settings`.
- Effective precedence: pushed effective-config > server record > localStorage (cache) > project default. Stop sending `state.overrides.model` once a session id exists; localStorage authoritative only pre-start.
- `openSession` GET-seed should seed model/effort from the record (source 'session-record') alongside permissionMode.

**Store** — `src/server/session-settings.ts` already carries `model`/`effort` fields in the store type and seal body (kept for seal-body stability during the BUG-313 narrowing); this ticket makes writers populate them again. No seal-format change needed.

## Proof bar
- Extend `scripts/verify-bug-313-settings-sync.mjs` (or a sibling) so the ME/NARROW cases assert model/effort now PERSIST+merge and are applied-live, agent POST of model/effort is 403, and a stale localStorage override loses to the record on resume.
- Real-browser multi-device proof (sibling of `scripts/verify-bug-313-browser-sync.mjs`): device A sets model Opus/effort high; fresh-storage device B sees it; B changes it while detached; A converges on reload; must-FAIL twin vs the pre-fix (localStorage-wins) behaviour; agent-caller browser POST refused.
- Anti-regression: `scripts/verify-feat-197-multi-client.mjs` P4 (the WS→POST contract BUG-313 migrated) must still hold.
- Independent clean-room verify (security/session-lifecycle change).

## Pointers (as of BUG-313 round 4)
- `src/server/validate.ts:789` `validateSessionSettingsPatch` — the refusal branch to remove is the `model`/`effort` throw naming this ticket.
- `src/server/index.ts` ~4059-4104 — the POST route, currently permissionMode-only.
- `src/server/agent-bridge.ts` — `#birthSettings` (~904), birth capture (~1717).
- `public/app.js` — the removed `persistSessionSetting` sites carry `BUG-314` comments.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-25 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-29 — worker
- **parked: never independently verified:** Drain 2026-11-29 finish lane: parked, no independent verdict recorded on any bytes. The code is committed in the drain commits (afdb2e3/d2dd8b9), unverified, so it blocks pushing origin/main..main. Next step: independent-verify --range over the committing commit (the --ticket mode cannot see committed bytes). Not run this round to keep quota (grey 5h near the stop).

### 2026-11-29 — worker (drain fixing r2)
- **not a push blocker: unbuilt:** IV mx1feyvd-f9933115 (run 5a1032b3, --range synthetic-base..e7dfba4) was BROKEN only on BUG-314 criteria; my requirement (r2/gA-req.md in the drain dir) wrongly listed BUG-314 as built. The committed bytes deliberately refuse model/effort at POST /settings with a 400 naming BUG-314, and WS set-model still drives the live model. That is the BUG-313 narrowing, not a BUG-314 fix. BUG-314 stays OPEN and unbuilt; no typed verdict recorded (the run judged absent work). The earlier 'code is committed in afdb2e3' note was wrong: only this ticket file is. BUG-293/313 re-run without BUG-314: mx1fjj3f-69ff37bb.
