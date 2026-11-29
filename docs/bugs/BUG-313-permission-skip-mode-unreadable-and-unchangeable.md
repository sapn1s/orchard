```orchard-ticket
{
  "id": "BUG-313",
  "type": "bug",
  "title": "Permission-skip mode unreadable and unchangeable from a second device (BUG-293 approach B)",
  "summary": "The per-session permission mode has no server-side record: it lives only in the live bridge's memory and the originating browser's localStorage. /api/sessions/live surfaces it only while a bridge streams the session; on detach or idle it vanishes, so a second device (phone) shows the project default for a session that is ON and cannot change it. BUG-293's deferred approach B.",
  "impact_if_we_wait": "A safety control lies on the phone: it shows 'require approvals' for a session armed to skip them, and enabling it from the phone changes nothing the PC or next run sees. The user drives sessions from the phone, so the toggle is untrustworthy where relied on.",
  "current_need": "A server-owned per-session permission-mode record every device reads, plus a change path usable from a non-driving device, gated (FEAT-196 provenance) so an agent can never arm its own bypass.",
  "severity": "medium",
  "area": "dashboard client / session settings sync",
  "reported": "2026-11-25",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A session armed bypassPermissions shows 'Permissions skipped' on a second device opening it while idle or detached, not the project default.",
    "Changing the mode from a non-driving device takes effect for the session (live bridge if present, else arms next run) and reaches every device.",
    "The stored per-session mode is writable only by a user caller; a localhost agent cannot arm bypassPermissions for its own session.",
    "model/account/effort per-session live-changes are at least readable from a second device, or the gap is recorded as out of scope."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "BUG-293",
      "relation": "see_also"
    },
    {
      "id": "FEAT-196",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "7796a7dd-619a-4df9-91d5-88da2e16f947",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T07:46:02.477Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "659be9840041cc378674c4905f5f2f18807cda8f4d1fdb239f0255aaecebeafe",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "8ce02885-ed6e-47e6-b834-0cfd41ba3420",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T07:47:16.565Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "d7a9f4bfc4d5a25569f3c444c96bf648b01371bea2d80f13cab418d3881a28ae",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "7283a754-0a19-4898-b6ae-3394ca046fc8",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T08:45:10.776Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "aee11663ef0c7c8895caefbc3b0816b08a010705fa6e0bdaf635220021c103bb",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "permissionMode narrowing HOLDS at data/API (27/27, browser 13/13). BROKEN on CLIENT: two already-open devices on an idle session don't converge w/o reload AND the stale device deadlocks (finishPermMode drops the 409 currentRev). User's exact symptom. NEW path vs r2/r3. model/effort -> BUG-314."
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a211f4-f242-7f83-9696-6d5da24bcff8",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T09:14:30.288Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "55c2f74fc935950c8f281c55e7dfaede7ee61ece7abd48e3418d6fa16cdcbba9",
      "verify_mode": "mixed-state",
      "note": "IV found NEW related path: delayed/out-of-order success response rolled a device back to an older record (last-writer-wins violation). Fixed in-lane with monotonic-rev guards; P5 added + must-fail proven. Independent re-verify warranted."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "202685f1-c44f-48c6-b71e-82999597338f",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T10:39:51.610Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "be4cb7ed394de44e540f642708cf5988ee83b4dd7cc5485a8a2a7a5ae1bc75db",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "BROKEN: noteFollowPerm (app.js:13284, /api/sessions/live poll path) lacks the rev guard onPermFact/finishPermMode have, so a late poll rolls a device back to an OLDER record (ON rev1 over pushed OFF rev2, ~4.3s). Two-device suite 10/10 holds. Property: Claim 7 monotonic/no-rollback."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "fe23a992-1e73-458d-9336-4fb6c565b7a9",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T11:40:32.243Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "739cb3aa15b182d14ea76261ffe7ed9771007ac89f21f17278953dd5fe7b695f",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a212a9-8b18-73e1-86dc-8df77bee1d1c",
      "verdict": "broken",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T12:26:38.309Z",
      "author": "dispatch openai",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "3d66b01eb8ce439348a0957490cc3245cc27f4e08df5cb9495e884bd93c7e816",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "4b27564a-4421-47d5-8f7e-e5029ceb528f",
      "verdict": "holds",
      "verdict_on": "2026-11-25",
      "recorded_at": "2026-11-25T13:19:55.862Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "99e7434169cacbc3bae617bcd111a855690ad8197571a03e3e5e8848c547c969",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "fae87712-67d6-4acb-bbdb-0c272e960a3e",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T06:11:13.764Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-quota-window",
      "note": "IV mx1fjj3f on committed bytes (BUG-314 scoped out). REACHABLE: an agent's WS start with overrides.permissionMode=bypassPermissions gets a SEALED bypass record (session-birth); WS start has no requireUserCaller. Replay after restart: unreachable. Cross-provider owed."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "e93ff7a1-67fa-4398-8915-1e9e68900698",
      "verdict": "holds",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T20:14:22.210Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "9958ed6195aca89f11196fbce1954eb2a147675b597f32d1f0e7c755af2bd110",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    }
  ],
  "verification_class": "plan+review",
  "body_slots": {
    "Diagnosis": true,
    "Evidence": true,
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

# BUG-313 — Permission-skip mode unreadable and unchangeable from a second device (BUG-293 approach B)

## Diagnosis

Confirmed root cause for both reported symptoms (phone shows OFF for a session that is ON; enabling from the phone does nothing). The transport hypothesis was REFUTED first: the phone's WebSocket is NOT origin/host-rejected — the live service sets `CLAUDE_STATION_ALLOWED_ORIGINS`/`CLAUDE_STATION_ALLOWED_HOSTS` to the tailnet name, and a WS handshake carrying that Origin is accepted. The bug is the per-session permission-mode plumbing, not the Tailscale boundary.

The per-session mode has NO persisted owner:
- Project-settings `permissionMode` (registry.ts:433) is only the DEFAULT for new sessions.
- A live change is applied by `AgentSession.#applyPermissionMode` (agent-bridge.ts:2820): it mutates `this.effective.permissionMode` in memory and emits events; it is never written to any store.
- The only cross-device read is `livePermissionFacts(b)` (index.ts:5990), spread into `/api/sessions/live` rows ONLY when this server holds a live bridge `b` (index.ts:3604, 3660). Survivor/mtime-only rows carry no `permissionMode`.
- Client-side, a not-live change is stored by `persistOverrides` in the opening browser's localStorage, keyed per session. Another browser (the phone) has no copy, and `effectivePerm()` falls through server-live -> localStorage -> project default.

So: no live bridge, or a device that is not the bridge's driver => no server mode => the phone reads the project default (OFF), and cannot write it (set-permission-mode needs a bound session on the socket; the not-live client path writes only localStorage). This is approach B from BUG-293, which fixed only the live-and-attached case (approaches A + C via FEAT-197) and explicitly left this unbuilt. model/effort/claudeAccount share the class and are worse: they are SESSION_OVERRIDABLE localStorage values with NO live-row surface at all.

## Evidence

Reproduced against a REAL scratch server (systemd-run scope) with a REAL Orchard session driven by a fake CLI, two WS clients modelling two devices:
- Transport: a WS handshake to the LIVE server with `Origin: https://arch-desktop.tail271aae.ts.net` + loopback Host is ACCEPTED (live env allowlists it); no `handshake rejected` in the journal. Origin theory refuted.
- RUNNING + bridge live: `/api/sessions/live` row = `{permissionMode:'bypassPermissions', permissionModeSource:'session-override'}`; after the driver sets `default` the row follows. A second device reading this route WOULD see the truth (approach A works).
- DEVICE B socket with no bound session: `set-permission-mode` -> `{ok:false, error:'no live session on this socket'}`. (symptom 2)
- DETACH (close the driving socket): `/api/sessions/live` becomes `[]` immediately — the mode vanishes the instant the driver leaves. (symptom 1)
- No per-session server record: `GET /api/sessions/<id>`, `/settings`, `/effective-config` all 404 once no bridge streams it.
- Live service is NOT behind the working tree here (the repro ran the current tree; approaches A/C are present and working). The gap is genuinely unbuilt approach B.

Repro script: `.scratch-bug-perm-sync/repro.mjs` at finding time (scratch, not committed); promote to a verify script when the fix is built.

## Recommended fix (plan+review — security-sensitive)

Server-owned per-session permission-mode record (one writer, ARCH-010), returned in the session list / session-open payload so every device's `effectivePerm()` reads one source even when idle/detached; and a change path reachable from a non-driving device that arms the next run and applies to a live bridge if one exists elsewhere. The write path must NOT let an agent arm its own `bypassPermissions`: a localhost agent shares the user's uid, the phone caller is the root `tailscale serve` proxy — reuse FEAT-196 `requireUserCaller` + device-pairing provenance exactly as the git-write grant. An independent clean-room verify pass is warranted (safety control + new write surface).

## Symptom of a deeper design flaw?

yes — ARCH-010 (a fact with no single owner): per-session runtime settings (permission mode, and by the same shape model/account/effort) have no persisted owner, so every non-driving reader guesses. Consider a per-session settings record as the general home rather than patching permission mode alone.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-25 — agent (finding, round 1, fix)
- **Root cause confirmed with a real reproduction; transport hypothesis refuted.** Full diagnosis + captured run output in the Diagnosis/Evidence sections above. Both symptoms explained: (1) a second device reads the project default because the chosen mode has no server-side owner and `/api/sessions/live` carries it only while a live bridge streams the session (empty immediately on detach); (2) a non-driving device cannot change it — `set-permission-mode` is refused with no bound session, and the not-live client path writes only that browser's localStorage.
- **Not fixed this round (deliberate).** The fix is BUG-293's deferred approach B — a server-owned per-session permission record + a provenance-gated write path so an agent cannot arm its own bypass. That is a multi-file, safety-relevant change reusing FEAT-196 caller-provenance; it warrants a plan+review build and an independent clean-room verify, not a round-1 patch. Recommending dispatch of a plan+review build lane.
- **Deploy lag checked:** live service (PID per systemd, ActiveEnter 2026-11-25 04:29) runs the current working tree's `src/server/index.ts`; approaches A/C are present and working in the repro. No deploy lag for this code. The gap is genuinely unbuilt.
- **Also affects** model/account/effort per-session live-changes (SESSION_OVERRIDABLE, no live-row surface at all) — same class, folded into success criterion 4.

### 2026-11-25 — agent (fixing, round 1, plan+review)

**Reviewed implementation PLAN (build nothing). Hypothesis HOLDS** (server-persisted per-session record, user-gated writer, applied on (re)attach, surfaced to every device) — but the OpenAI cross-provider review REFUTED the first draft on 9 points, all material; the plan below is the revised version. Two evidence-based corrections to the orchestrator's pre-decided scope are flagged (account; invariant wording). No user-facing hard stop.

**INVARIANT (one sentence):** the per-session *permissionMode, model, and effort* are declared once in a server-owned, HMAC-sealed per-session record written only through a single `requireUserCaller`-gated route, and every device-read and every session (re)attach reads THAT record — no second place (localStorage, the in-memory bridge, a CLI-reported observation) is a durable authority for them.

**SCOPE CORRECTION (orchestrator decision was partly wrong — evidence):** the pre-decided scope "permission mode AND model/account/effort" must DROP `claudeAccount`. The session→account binding already has a single server owner — `session-accounts.ts` (`getSessionAccount`/`setSessionAccount`, read via `effectiveLaunchAccount` at the one spawn chokepoint, agent-bridge.ts:1624/5014, FEAT-160). Adding account to a second authoritative record is itself the ARCH-010 violation this ticket exists to remove. So the new record covers **permissionMode + model + effort only**; account is delegated to its existing owner, and criterion 4's account clause is satisfied by surfacing the EXISTING session-account fact to other devices (small follow-on), not by storing it again. (model and effort genuinely have NO server owner today — they ride localStorage/start.overrides — so they belong in the new record. Confirmed: no `session-model` store exists; there is NO live `setEffort` on the bridge, only `setModel` — so `effort` is read-only + next-run-apply, never a live hot-swap.)

**RECORD + OWNER.** New module `src/server/session-settings.ts`; store `<dataDir>/session-settings.json`, keyed by sdk sessionId; record `{sessionId, permissionMode?, model?, effort?, rev, updatedAt, updatedVia}`, each **HMAC-sealed with the FEAT-164 seal key** exactly as `device-pairing.ts` (writeAtomic; unreadable store → refuse to overwrite; an unsealed/agent-written record is IGNORED on read). `rev` is a per-session monotonic counter. Single writer `setSessionSetting(sessionId, patch, {via, expectedRev?})`. **No migration:** absent file = no record = today's behaviour (project default / live bridge). Existing registry/project records untouched.

**THE ONE WRITER = one user-gated route** (review findings 2,3,7). `POST /api/sessions/:id/settings`, gated `requireUserCaller(req, 'session settings for <id>', {allowPaired:true})` — identical gate/flag to the git-write-grant route (index.ts:1745). Accepted fields NARROWED to exactly `{permissionMode, model, effort}` (not the full `validateSessionOverrides` surface — provider/budget/tools refused here), validated isolation-aware against the session's resolved project. Behaviour: (a) if THIS server holds a live bridge for the session, call `b.setPermissionMode`/`b.setModel` FIRST, await the CLI's word, persist (sealed, rev+1) ONLY on acceptance recording `appliesFrom: now|next-turn`, and on rejection return the CLI error and persist NOTHING (no durable/live disagreement — finding 7); (b) if no live bridge, persist directly (the user's chosen next-run mode; nothing to reject), applied on next attach; (c) per-session serialization + `expectedRev` compare-and-set so a stale/racing write is rejected rather than silently reordered (finding 7 concurrency). The retained WS `set-permission-mode` op and the CLI-confirmed `#applyPermissionMode`/`#applyModel` updates (agent-bridge.ts:2820/2860) stay LIVE-ONLY: they update in-memory `effective` as today but are **NOT** durable writers. This closes finding 3 (a CLI-reported plan→default or any runtime observation must never be laundered into durable *authorization*) and finding 2 (the un-provenanced WS path never writes the sealed record). The client always drives a born-session toggle through the POST route, so the PC's live toggle is persisted by the user-gated route, not by the WS op.

**PRE-START ARMING HANDOFF (finding 8).** A user-authorized `start.overrides` permissionMode/model/effort carried into a fresh launch is committed to the record by SERVER code at session birth (when session-init assigns the sdk id — the server-side analogue of the client's `adoptPendingOverrides`), so "arm before start → start → detach without toggling again" leaves a durable record. Server-trusted (the launch already passed the start path), sealed, rev=1.

**READERS (every one):**
1. **Liveness-independent idle read (finding 5 — load-bearing):** `GET /api/sessions/:id/settings` returns the sealed record for one id regardless of liveness. The client fetches it on `openSession`. This is the authoritative idle/detached read; it does NOT depend on the time-windowed `/api/sessions/live` route (a session idle beyond `LIVE_WINDOW_MS` has NO live row to enrich, and `noteFollowPerm` would clear the fact — so a live-route merge ALONE does not fix symptom 1 for out-of-window history).
2. `/api/sessions/live` listing: for rows WITHOUT a live bridge on this server, merge the sealed stored facts (so the session list shows truth at a glance); rows WITH a bridge keep `livePermissionFacts(b)` (the live bridge is authoritative while present). Extend the published facts to carry model/effort too (finding 9).
3. **Session (re)attach — two DISTINCT paths (finding 6 — load-bearing):** `startSession({resumeSessionId})` RELAUNCHES the CLI (`claude -p --resume`), so seeding `effective.permissionMode`/model/effort at spawn from the record is correct (source `'session-record'`), overriding the project default — this applies a detached session's change on next run. `adoptSession` ATTACHES to an ALREADY-RUNNING CLI (agent-bridge.ts ~1883); constructor flags do NOT relaunch it, so seeding `effective` would PAINT a mode the running CLI is not using (a lie). Instead: after adoption, if the stored record differs from the observed mode, reconcile through the runtime control API (`setPermissionMode`/`setModel`), AWAIT acceptance, and until it lands report requested=pending / actual=observed. "No local bridge" != "no running session" (survivors) — report pending, never a forged value.
4. Client `effectivePerm()` precedence (app.js:4184): pushed effective-config (attached) → server record (via the openSession GET and the live-route facts) → localStorage (DEMOTED to a cache the server value overrides) → project default. localStorage is written only for a session with no id yet (pre-start); a born session's authority is the server.
5. `public/lib/api.js`: new `sessionSettings` GET/POST methods; live-row mapper passes model/effort/permissionMode through (it drops unknown fields today).

**SECURITY (findings 2,3,4 — invariant narrowed, honestly).** The write route's `requireUserCaller{allowPaired:true}` makes a localhost agent (same uid 1000, loopback peer, no pairing token, non-root peer) `'unknown'` → 403; a paired phone (uid-0 tailscaled peer + valid token) is allowed, the SAME trust level FEAT-196 already grants for git-write-from-phone. Sealing means an agent cannot FORGE a new sealed elevation (an unsealed file-written bypass record is ignored on the apply-on-reattach read). **Honest limit (finding 4):** the seal is integrity, not freshness — a same-uid agent that can read the FEAT-164 seal key or REPLAY an older sealed `bypassPermissions` record after the user reverts to default is the exact residual class FEAT-164/FEAT-196 already accept and document. So the invariant is stated as *an agent can never FORGE its own bypass elevation*, with the key-theft/replay residual named and matched to FEAT-164's accepted bar — NOT as an absolute "never" the mechanism cannot deliver. The monotonic `rev` reduces silent replay (a rolled-back rev is detectable) but on-disk state is not tamper-proof against same-uid; closing that fully is out of scope and would change FEAT-164's model.

**CONCURRENCY (two devices race).** Both POST; per-session serialization + `expectedRev` compare-and-set: the later write either wins cleanly (rev+1) or is rejected as stale and retried against the fresh rev; `writeAtomic` protects file replacement. For a live session the route awaits the CLI before persisting, so durable == what the CLI accepted. Every device converges on its next `/api/sessions/live` poll / on reopen. Freshness caveat (ARCH-010): the fact can change while being read; convergence is via the poll/reopen read, documented.

**FILES TOUCHED (build sequences AFTER the live FEAT-126 lane unlocks the three starred files):**
- NEW `src/server/session-settings.ts` (store + sealed read/write + rev; mirrors device-pairing.ts).
- `src/server/index.ts` * (POST/GET `/api/sessions/:id/settings`; live-row merge; session-birth commit) — LOCKED by FEAT-126.
- `src/server/agent-bridge.ts` (seed effective on resume-relaunch; control-API reconcile on adopt; session-birth commit hook) — not locked.
- `public/app.js` * (effectivePerm precedence; born-session toggle → POST; openSession GET; demote localStorage) — LOCKED by FEAT-126.
- `public/lib/api.js` * (sessionSettings GET/POST; live-row mapper passthrough) — LOCKED by FEAT-126.
- possibly `src/server/validate.ts` (narrowed field validator), `src/server/events.ts` (wire fields).
- NEW `scripts/verify-bug-313-*.mjs` + a multi-context Playwright test.

**PROOF BAR (REAL scratch server + REAL session driven by a fake CLI + two Playwright browser contexts = two devices):** MUST-FAIL first, pre-fix — device B opening an armed session (a) live-but-detached and (b) idle beyond `LIVE_WINDOW_MS` shows the project default, and B's change is refused (reuse `.scratch-bug-perm-sync/repro.mjs`, promoted). Then: P1 A arms bypass live → B reloads → "Permissions skipped" (criterion 1); P1b A arms then DETACHES → B opens idle (incl. beyond the live window) → reads bypass from the sealed record via the GET (finding-5 case); P2 B changes mode while detached → applied on next resume-relaunch AND reconciled on adopt of a survivor → reaches A (criterion 2); P3 (security) agent-caller POST → 403, direct UNSEALED file write of bypass → ignored on reattach, REPLAY of an older sealed record → detected by rev (documented residual, not claimed fully closed) (criterion 3); P4 model+effort change on a detached session readable from B, effort applies next-run, model applies live when a bridge exists (criterion 4); adoption test — stored change vs a running survivor reconciled via control API, never a painted lie; concurrency — two contexts race → compare-and-set converge, no lost non-stale write; truncated/partial read — truncate `session-settings.json` at several points → unreadable refuses to overwrite and ignored on read, never applies garbage. Anti-regression (named + run): `verify:feat-197` + BUG-293 live-attached fan-out still green; `verify:feat-196` provenance (self-grant, source-bind, pairing) still green; `npm run gate` exit 0.

**HIGH-STAKES:** security control + new write surface + session-lifecycle → an independent clean-room verify pass (`scripts/independent-verify.mjs --ticket BUG-313`, cross-provider) is warranted after the build; generation must not be its own only verifier.

**Cross-provider review:** OpenAI (dispatch run 01a210e2-1fee-7b70-ae52-2a1728fa2e5b, meta nonce e0f2dd0a) — VERDICT **REFUTE-and-revise**: 9 findings, all material, ALL incorporated above — (1) account has an existing owner [scope corrected], (2) WS writer un-gated, (3) CLI observation != user authorization, (4) seal is integrity not freshness [invariant narrowed], (5) live-route merge misses out-of-window idle reads [added liveness-independent GET], (6) adopt attaches to a running CLI [control-API reconcile, not constructor seed], (7) persist/writeback ordering [persist-on-accept + rev CAS], (8) pre-start arming handoff [session-birth commit], (9) field surface too broad / effort+model readers unspecified [narrowed + specified]. Source-only review; runtime bypasses and race outcomes remain for the build's adversarial tests.

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 7796a7dd-619a-4df9-91d5-88da2e16f947 — VERDICT: BROKEN — mixed-state candidate 659be9840041. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — agent (fixing, rounds 2–3, build)

**BUILT the reviewed plan** (permissionMode fully; model/effort data layer). Files: NEW `src/server/session-settings.ts` (sealed per-session store, monotonic rev, writeAtomic, warm-cache + cold fail-closed reads); `src/server/index.ts` (GET + user-gated POST `/api/sessions/:id/settings`, live-apply-then-persist, rev compare-and-set, live-row merge, session-birth commit); `src/server/agent-bridge.ts` (resume-relaunch seeds `effective` from record; adopt reconciles via control API, never painted); `src/server/validate.ts` (narrowed `validateSessionSettingsPatch` to permissionMode/model/effort); `public/app.js` (effectivePerm precedence, born-session toggle → POST, openSession GET seeds followPerm, finishPermMode drops the stale pre-start localStorage arm, noteFollowPerm preserves a record-sourced followPerm on an idle session with no live row); `public/lib/api.js` (sessionSettings GET/POST + live-row passthrough). Gated behind FEAT-126 unlock as the plan noted.

**Verification harness:** `scripts/verify-bug-313-settings-sync.mjs` — REAL scratch Orchard server + REAL Orchard-launched agent session (claude-station-host-t-*.scope) + REAL localhost/transient-scope user caller + a fake CLI. **27 passed, 0 failed** (was 22; +5 this round, below). Store-module cold-cache unit coverage in `.scratch-bug313/unit-store.mjs` (4/4). `npm run typecheck` EXIT 0. Leak-gate repo-red is a PRE-EXISTING foreign untracked file (`docs/analysis/right-rail-calm-survey.md`, another lane's) — my files are leak-clean.

**Round 2 — independent-verify BROKEN, 2 findings, BOTH FIXED:**
- (transplant) the seal bound the record body's own sessionId but NOT the store slot key, so a record sealed for A, copied under B's slot, read as B's verified bypass on a cold cache. FIX: `verified(dir, sid, r)` now rejects when `r.sessionId !== sid`. Regression: TRANSPLANT ×2 (cold read ignores the transplant; genuine owner unaffected).
- (stale pre-start localStorage) a born-session resume let a stale client `overrides.permissionMode` beat the record. FIX: record WINS over a client permissionMode override on a born-session resume (`permissionModeRecordWon`); client `finishPermMode` deletes the pre-start arm after a successful POST; `noteFollowPerm` no longer wipes a record-sourced followPerm when an idle session has no live row.

**Round 3 — independent-verify BROKEN (run 7796a7dd…, candidate 659be9840041), 5 findings — triage:**
- F1 multi-field atomicity (my round-2 regression): a POST {permissionMode, model:<CLI-rejected>} switched the live CLI's permissionMode but persisted nothing/everything → record ≠ live. **FIXED** — the POST route now persists EXACTLY the fields the live CLI ACCEPTED (acceptedPatch): accepted field committed, refused field not, 409 `cli-refused` carries `field` + `partial:true`. Regression: ATOMIC ×3 (deterministic — the suite's fake CLI now rejects sentinel model `__reject__` via a `control_response` error frame).
- F3 the legacy WS `set-permission-mode` op was a SECOND, un-gated, record-less writer of the live mode. **FIXED** — the WS op now always acks `ok:false` and is a pure no-op (the current client no longer sends it; grep confirms only the ack handler remains). Regression: WS-REJECT ×2 (op refused; live CLI unchanged).
- F4 (stale record re-arms on resume) — was DOWNSTREAM of F3's drift; with F3 fixed and F1 atomic, the record only ever holds USER-written values, so re-arming one on resume is correct behaviour. **CLOSED by F1+F3.**
- F2 (CLI self-change plan→default not recorded) — **DEFENDED by design** (req.txt R1): a runtime observation must never launder into durable authorization (round-1 plan decision, OpenAI-affirmed; the security invariant against an agent forging its own elevation). The record holds the user's durable choice and can never be made MORE permissive by a CLI self-change — not a safety regression.
- F5 (model/effort: a device's stale localStorage override beats the record on resume) — **OPEN SCOPE, ESCALATED** (req.txt R2). permissionMode one-owner + live convergence is DELIVERED; model/effort DATA layer is delivered (persist, liveness-independent GET, live-row merge, detached read) but LIVE convergence on resume is NOT — the live model path still rides the WS `set-model` op + localStorage. Making model/effort converge like permissionMode needs the symmetric client+server change (route live model through the record, neutralize WS set-model) — beyond the user's REPORTED symptom (permissionMode skip sync).

**SCOPE FORK FOR THE ORCHESTRATOR (decision needed):** the user's reported bug — permissionMode skip toggle not syncing across devices — is FIXED and locked by 27/27 regressions. Remaining: F5 model/effort live convergence. Recommend NARROWING BUG-313 to permissionMode (delivered) and filing a follow-on for model/effort one-owner + the WS set-model / CLI-frame live-writer reconciliation, rather than a 4th full verify round that cannot HOLD until the scope call is made (re-break-loop anti-pattern, cf. FEAT-192/194/207/209). This is a security/session-lifecycle change: an independent clean-room re-verify of the permissionMode fixes (F1+F3) is WARRANTED once the requirement reflects the scope decision (req.txt already narrowed: R1 by-design, R2 open-scope).

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 8ce02885-ed6e-47e6-b834-0cfd41ba3420 — VERDICT: BROKEN — mixed-state candidate d7a9f4bfc4d5. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 7283a754-0a19-4898-b6ae-3394ca046fc8 — VERDICT: BROKEN — mixed-state candidate aee11663ef0c — permissionMode narrowing HOLDS at data/API (27/27, browser 13/13). BROKEN on CLIENT: two already-open devices on an idle session don't converge w/o reload AND the stale device deadlocks (finishPermMode drops the 409 currentRev). User's exact symptom. NEW path vs r2/r3. model/effort -> BUG-314.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — dispatch anthropic (lane)
- **Round 4 — narrowed to permissionMode; independent verdict BROKEN (client two-device path):** Executed the orchestrator's round-4 scope decision: NARROWED BUG-313 to permissionMode only. Chose the smaller safe diff = option (a): REMOVE model/effort from the write/apply/birth paths and the client (not merely inert), because the POST route's live b.setModel was itself a second live writer that only removal eliminates. Changes: validate.ts refuses model/effort at the surface (400, names BUG-314); index.ts POST route is permissionMode-only; agent-bridge #birthSettings drops model/effort; app.js removed 3 persistSessionSetting model/effort sites + the dead helper. session-settings.ts store type unchanged (keeps model/effort fields for seal-body stability; nothing writes them). Proof: fixer suite reworked to assert model/effort REFUSED -> 27/27; typecheck clean; store unit 10/10; feat-197 P4 5/5 (WS->POST migration holds); REAL two-context browser proof 13/13. Gate: leak-gate clean for my files (fixed a home-path literal in the browser script via os.homedir); remaining 6 leak hits are the FOREIGN untracked docs/analysis/right-rail-calm-survey.md (another lane). Independent verify (anthropic, same-provider; OpenAI quota spent) VERDICT BROKEN: narrowing holds at data/API but the CLIENT still fails the user's exact two-device symptom - two already-open devices on an idle session don't converge without reload, and the stale device DEADLOCKS because finishPermMode (app.js ~4508) ignores the 409 currentRev so every retry re-sends the stale expectedRev (app.js ~4489). openSession seeds followPerm once with no idle re-poll (app.js ~8143). NEW break path vs r2/r3 (client live-convergence, not server CAS) = two-break; STOPPED per WA N rather than opening another in-lane fix round. Filed BUG-314 for model/effort cross-device convergence (engineer-ready spec). High-stakes (security/session-lifecycle): an independent clean-room pass already run; a client-focused fix round is the orchestrator's call.

### 2026-11-25 — agent (fixing, round 5, plan+review — DESIGN REVIEW before build)

**I did not write rounds 1–4, so per WA §N (second client break in a row) I am the non-author reviewer. Verdict: REDESIGN-lite (server push), and it is barely a redesign — it completes the sync by reusing the proven `publishAccountFact`/`accountFactSockets` channel. The server one-owner + CAS HOLDS (27/27 + IV data/API 27/27, browser 13/13); the break is purely the client never learning about a write it did not itself make, plus a 409 deadlock. Keep-patching and full-redesign both lose on evidence below.**

**Verified the orchestrator's premise against the code (it HOLDS):**
- `wss.on('connection')` adds EVERY socket — the per-page passive `watch()` socket included — to `accountFactSockets` (index.ts:7272), removed on close (8653). So an idle/detached tab that holds ONLY the watch socket is already in the broadcast set.
- `publishAccountFact(sid)` (index.ts:6418) is the exact proven pattern: build a `{t:'session-account', …}` frame, `for (const ws of accountFactSockets) ws.send(frame)`. The client watch handler (app.js:12710) already consumes `session-account` for a tab that is only VIEWING a session. A per-session `permissionMode` fact is the same shape and the same need.
- The POST route's `persisted` outcome is the single chokepoint for every durable mode change (live-apply-then-persist, or persist-direct). Broadcasting there is convergence-by-construction: one write, one push, every viewer.

**Root cause of the r4 break (two gaps, both client-adjacent):**
1. NO PUSH. The POST route persists the record and returns 200, but nothing tells other tabs. B (idle session open) read the record ONCE in `openSession`/`noteFollowPerm` and never again; `refreshLive`'s 5s poll calls `noteFollowPerm`, but an idle session beyond `LIVE_WINDOW_MS` has NO live row, so `noteFollowPerm` early-returns (preserving the stale `session-record` followPerm) and never re-reads. ⇒ B shows ON after A turned it OFF.
2. 409 DEADLOCK. `api.setSessionSettings` THROWS an `ApiError` on 409 (api.js:68); its `err.body.currentRev` carries the fresh rev, but `setPermissionMode`'s `.catch` passes only `err.message` to `finishPermMode(…, false)` (app.js:4494), which drops it. `state.followPerm.rev` never advances, so every retry re-sends the same stale `expectedRev` → 409 forever (app.js:4489).

**THE FIX (REDESIGN-lite, three small edits, one chokepoint):**
- SERVER: on the POST route's successful persist, broadcast `{t:'session-perm', sessionId, permissionMode, rev}` to `accountFactSockets` (new `publishPermFact`, mirrors `publishAccountFact`). The record is the one owner; the push is its fan-out.
- CLIENT (read): watch + driving socket handlers adopt a `session-perm` frame for the on-screen session into `state.followPerm` {mode, source:'session-record', rev} and `paintPerm()`. Always refresh `rev` (keeps the next CAS fresh); set `mode` when not attached (an attached tab's pushed effective-config stays authoritative and simply agrees).
- CLIENT (409 recovery): on a stale-rev refusal, adopt `currentRev` from the response body into `state.followPerm.rev`, then re-apply the user's intent ONCE at most (resend with the fresh rev), guarded by a single-retry flag so there is no loop. If the one retry also conflicts, stop and let the push settle the display — never spin.

Convergence is then true by construction: the toggle renders only from the latest server-delivered record (pushed or 409-adopted), and no local optimistic truth survives a reject.

**Why the alternatives lose:**
- KEEP-PATCHING (poll GET /settings for the open idle session every 5s): adds a per-idle-tab request every poll, 5s worst-case latency on a SAFETY control, AND still needs the 409 fix — more moving parts for a worse result than reusing a push channel that already exists and is proven for session-account.
- FULL REDESIGN (a general per-session settings push for all facts / server reconciliation loop): out of scope — BUG-313 is narrowed to permissionMode (model/effort → BUG-314); it reopens the exact second-live-writer hazard round 4 removed and enlarges a security-sensitive surface for no benefit to the reported symptom.

Scope stays NARROWED to permissionMode. Security invariant unchanged: the push carries only a fact already written through the user-gated POST (an agent can't write, so it can't make the server broadcast an elevation it forged). Building now.

### 2026-11-25 — dispatch openai
- **Verification recorded:** dispatch openai run 01a211f4-f242-7f83-9696-6d5da24bcff8 — VERDICT: BROKEN — mixed-state candidate 55c2f74fc935 — IV found NEW related path: delayed/out-of-order success response rolled a device back to an older record (last-writer-wins violation). Fixed in-lane with monotonic-rev guards; P5 added + must-fail proven. Independent re-verify warranted.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — agent (fixing, round 5 — BUILD + VERIFY)

**Built the REDESIGN-lite above. Change is 2 files.**

- SERVER `src/server/index.ts`: added `publishPermFact(sid)` (mirrors `publishAccountFact`) — reads the sealed record and broadcasts `{t:'session-perm', sessionId, permissionMode, rev}` to every `accountFactSockets` member; called on the POST `/api/sessions/:id/settings` persisted branch immediately before the 200. One write → one push → every viewer.
- CLIENT `public/app.js`: (1) `onPermFact(e)` adopts a `session-perm` frame for the on-screen session into `state.followPerm {mode, source:'session-record', rev}` + `paintPerm()`; wired into BOTH the watch-socket handler and the driving-socket `onEvent` switch. (2) `sendPermMode()` replaces the inline POST: on a 409 `stale-rev` it adopts `currentRev` into `followPerm.rev` and re-applies the user's intent ONCE (single-retry flag, no loop). (3) MONOTONIC guards (added after the IV finding, see below): `onPermFact` ignores a push whose `rev < followPerm.rev`; `finishPermMode` computes `superseded = rev < prevRev` and, when superseded, does NOT paint the stale confirmation into `followPerm`/`effective` — it keeps the newer pushed record and tells the user honestly. Prevents a delayed/out-of-order success response from rolling a device back (last-writer-wins violation).

**Verification (this working tree):**
- MUST-FAIL first, on the current tree before the client fix: `verify-bug-313-two-device-live.mjs` → 4 passed / 4 failed (P1 PUSH never arrives; P3 stale-rev DEADLOCKS). Reproduces the r4 IV two-concurrent-context break.
- After the fix: `verify-bug-313-two-device-live.mjs` → **10 passed / 0 failed** — two contexts on the SAME idle session, NO reloads: P1 A→B ON converges, P2 B→A OFF converges, P3 stale-rev recovers (no deadlock), P5 delayed-stale-response does NOT roll back, phone-width (390px) screenshot of B (`docs/bugs/assets/BUG-313-two-B-phone.png`).
- MUST-FAIL for the new P5: neutralised the `superseded` guard → P5 FAILS (9/1); restored byte-identical (`diff` clean) → 10/0.
- Regressions: `verify-bug-313-settings-sync` 27/0; `verify-bug-313-browser-sync` 13/0; `npm run typecheck` EXIT 0. `verify-feat-197-multi-client` — long mutation+real-browser suite; all observed checks pass (the 31 `FAIL` lines are EXPECTED mutant-kills, "MUTANT Mn … must FAIL"); see handoff for final-tally status.
- INDEPENDENT VERIFY (OpenAI, run `01a211f4-f242-7f83-9696-6d5da24bcff8`, mixed-state candidate `55c2f74fc935`): VERDICT **BROKEN** — my supplied fixer passed 8/8, but the verifier's `response-order` adversarial found a NEW related path: `finishPermMode` unconditionally overwrote newer pushed state (delayed rev-4 response restoring OFF after rev-5 enabled bypass). REACHABLE. Fixed in-lane with the monotonic guards above + P5 regression (must-fail proven). Per charter I did NOT re-run IV in-lane to bless my own fix, and did NOT open round 6.

**High-stakes (session-lifecycle, regression-prone client file): an INDEPENDENT clean-room re-verify of the monotonic-rev fix is warranted — generation must not be its own only verifier. That dispatch is the orchestrator's call.**

**feat-197 multi-client — final tally (ran to completion, ~25 min):** headless `fixed: 46 pass / 0 fail`, `ring: 2/0`, every mutant `FAILED as required` (kill-tests), browser `ui-fixed: 12 of 13 U-props PASS`. The ONE fixed-tree failure is `ui-fixed U5` (A arms skip → B's indicator). NOT a regression from this change and NOT a gap in the real path: U5 arms skip via `A.send({type:'set-permission-mode'})` — the un-gated WS op that round 4 (this ticket's own prior round) DELIBERATELY retired (`src/server/index.ts:8346-8363` now refuses it: "The current client no longer sends this op"). So A's mode never changes and B correctly shows nothing — the test's trigger is stale. The REAL live-attached path (POST → live-apply → effective-config fan-out to attached B) is PROVEN green by headless `P4` (in the 46/0 set) and by all 12 other `ui-fixed` browser U-props (U1–U4, U6–U13) passing. FOLLOW-UP (test maintenance, not a code bug): update `scripts/verify-feat-197-multi-client.mjs` U5 to arm via POST like P4 — but the U5 block is SHARED with the `ui-M0`/pre-fix section that requires U5 to FAIL, so the rework must keep that section's expected-fail intact (likely make B non-attached there or split the leg) and be validated with a full re-run. Left untouched this lane to avoid an unvalidated foreign-test edit under the stop-condition.

**Gate:** `npm run gate` EXIT 1 — the ONLY leak hits are the FOREIGN untracked `docs/analysis/right-rail-calm-survey.md` (another lane's file, 6 hits, not part of this change). All MY files are leak-clean; typecheck PASS. My lane scratch moved out of the repo tree (`~/scratch/bug313-r5/`) so it can never be staged.

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 202685f1-c44f-48c6-b71e-82999597338f — VERDICT: BROKEN — mixed-state candidate be4cb7ed394d — BROKEN: noteFollowPerm (app.js:13284, /api/sessions/live poll path) lacks the rev guard onPermFact/finishPermMode have, so a late poll rolls a device back to an OLDER record (ON rev1 over pushed OFF rev2, ~4.3s). Two-device suite 10/10 holds. Property: Claim 7 monotonic/no-rollback.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run fe23a992-1e73-458d-9336-4fb6c565b7a9 — VERDICT: BROKEN — mixed-state candidate 739cb3aa15b1. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — agent (fixing, round 7 — REDESIGN build + VERIFY; LAST ROUND, STOP)

**Built the one-writer REDESIGN. 2 source files + 2 test files.**

- CLIENT `public/app.js`: new chokepoint `ingestPermRecord(sessionId, rec, source)` (~L4555) is the ONLY writer of `state.followPerm` and the only one that paints the toggle from a record. Applies a record only when strictly newer by `rev` (null-rec = unconditional clear). ALL ingestion points now funnel through it: WS push (`onPermFact` → thin wrapper), POST success (`finishPermMode`), 409 `currentRev` recovery (`sendPermMode`), live poll (`noteFollowPerm`, ~L13284, both row + no-row paths), `openSession` sealed-record GET seed (~L8208), and `closeSocket` teardown (~L13467). Verified exactly 3 `state.followPerm =` sites remain, all inside the chokepoint.
- SERVER `src/server/index.ts`: `livePermissionFacts(b, sdkId)` now carries `settingsRev` on the LIVE-BRIDGE row (it previously carried none — the hole the r6 poll used to roll a device back). All 3 call sites + the GET route updated.
- NEW `scripts/verify-bug-313-one-writer.mjs`: static regression — FAILS if any code outside `ingestPermRecord` assigns `state.followPerm`, and asserts the 5 known callers route through it. 8/0; must-fail proven (injected bypass → 7/1).
- `scripts/verify-bug-313-two-device-live.mjs`: added P6 (late /api/sessions/live poll with an OLDER rev must not roll B back — the r6 break).

**Verification (this working tree):**
- MUST-FAIL first: neutering the single monotonic guard → P5+P6 FAIL (10/3). Fix restores 13/13.
- `verify-bug-313-two-device-live.mjs` → **13/0** (two real headless devices, same idle session, no reloads): P1 push, P2 reverse push, P3 stale-rev recovery, P5 delayed-response no-rollback, P6 late-poll no-rollback.
- `verify-bug-313-one-writer.mjs` 8/0; `verify-bug-313-settings-sync` 27/0; `verify-bug-313-browser-sync` 13/0; `npm run typecheck` EXIT 0; feat-197 multi-client fixed-tree green (U5 pre-documented stale trigger, not a regression).
- Gate: `npm run gate` leak hits are FOREIGN only (another lane's untracked `docs/analysis/right-rail-calm-survey.md`); all MY files leak-clean. Lane scratch kept OUT of the repo tree (`~/scratch/bug313-r7/`).

**INDEPENDENT VERIFY (anthropic, run `fe23a992-1e73-458d-9336-4fb6c565b7a9`, mixed-state candidate `739cb3aa15b1`): VERDICT BROKEN.** My supplied fixer passed 13/13 in the clean room, but the verifier's `watch-socket-drop-misses-push` adversarial found a NEW reachable path the REDESIGN does not cover: **a device whose watch WebSocket was DOWN when the `session-perm` push fired never converges for an idle session.** On reconnect, `watch()`'s open handler (`public/app.js:12823`) re-reads the account fact but NOT the permission record, and an idle session has no live row for the poll to heal — so B stayed skip-ON at rev 1 while the committed record was OFF at rev 2, 17s later, no reload. REACHABLE: a phone that locks its screen / backgrounds the tab / changes network drops its socket; if the PC toggles during that gap the phone shows the stale toggle until reload — **this is the user's reported symptom.** The one-writer chokepoint makes rollback impossible but does nothing to re-fetch the record on reconnect; the no-rollback property HOLDS (P5/P6 pass), the reconnect-convergence property does NOT.

**LAST ROUND per charter: recorded the BROKEN verdict, did NOT patch again.** The fix (chokepoint + server settingsRev) is sound and sits in the tree UNCOMMITTED; it closes the rollback class but the reconnect-miss gap remains open for the orchestrator to triage (likely: on `watch` reconnect, re-read the sealed permission record for the open session and feed it through `ingestPermRecord`). Files left in the working tree: `public/app.js`, `src/server/index.ts`, `scripts/verify-bug-313-one-writer.mjs` (new), `scripts/verify-bug-313-two-device-live.mjs` (P6 added).

### 2026-11-25 — dispatch openai
- **Verification recorded:** dispatch openai run 01a212a9-8b18-73e1-86dc-8df77bee1d1c — VERDICT: BROKEN — mixed-state candidate 3d66b01eb8ce. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — agent (fixing, round 8 — reconnect/visibility resync build + VERIFY; BROKEN on a new TOCTOU edge, STOP)

**Built the gap-resync the orchestrator adjudicated (round 7's reconnect-miss). 2 files: `public/app.js` + one new test leg.**
- CLIENT `public/app.js`: new `refreshPermRecord()` (~L1173) re-reads the sealed per-session permission record (`api.getSessionSettings`) and feeds it through the ONE writer `ingestPermRecord` — never bypassing the chokepoint, so a stale/echoed re-read is a monotonic no-op. Wired into every gap path: the watch-socket `open` handler (a socket that actually dropped — phone asleep), `visibilitychange`→visible, `pageshow` (bfcache), `online`. Guards `!state.live` (an attached tab owns its live effective-config; its live row carries settingsRev so the poll heals it). Exposed `watch`+`refreshPermRecord` on `__station` as test seams. The one-writer static invariant still holds (3 `state.followPerm=` sites, all inside the chokepoint).
- TEST `scripts/verify-bug-313-two-device-live.mjs`: added P7 — a REAL two-brave-context repro of the fe23a992 watch-socket-drop-misses-push case. P7a (reconnect leg): B's watch socket is held down via a sentinel so `retry()` can't auto-reconnect; A arms bypass → B misses the push (proven: still OFF) → B's watch reconnects for real → B converges ON, no reload. P7b (visibility leg): same missed-push gap, then `visibilitychange`→visible resyncs.

**Verification (this working tree):**
- MUST-FAIL first (pre-fix variant = wiring removed, test seam kept): P7a + P7b FAIL — B stays OFF (rev 8/10) while the committed record is ON. The gap is real and reproduced.
- After the fix: `verify-bug-313-two-device-live.mjs` → **18/0** (P1–P7, two real headless devices on an idle session, no reloads). `verify-bug-313-one-writer.mjs` 8/0; `verify-bug-313-settings-sync` 27/0; `verify-bug-313-browser-sync` 13/0; `npm run typecheck` EXIT 0.
- feat-197 multi-client: fixed-tree real-browser ui-fixed U1–U13 all PASS **except** U5 (the pre-documented stale trigger — arms via the WS op round 4 retired; not a regression, not touched by this change); all mutant kill-tests + M0 pre-fix shape FAIL-as-required. (The suite's final decorative M0 block was still running when its background wrapper hit the harness time limit; the fixed-tree U-props — the regression-relevant evidence — had already completed.)
- Gate: `npm run gate` leak hits are FOREIGN only (another lane's untracked `docs/analysis/right-rail-calm-survey.md`, 6 hits/1 file); MY changed files are leak-clean (not in the hit list of the 1785-file scan).

**INDEPENDENT VERIFY (OpenAI cross-provider — author anthropic, run `01a212a9-8b18-73e1-86dc-8df77bee1d1c`, mixed-state candidate `3d66b01eb8ce`): VERDICT BROKEN.** The supplied one-writer check passed, but the verifier's `attach-during-resync` adversarial found a NEW reachable TOCTOU in `refreshPermRecord`: it checks `state.live` ONLY BEFORE awaiting the GET. If the tab ATTACHES (becomes the live driver) DURING that await, the resolved record STILL mutates `state.followPerm` and repaints — violating contract 4 (a resync must leave an attached tab alone). REACH: REACHABLE — a user resumes the on-screen session while a foreground/reconnect settings read is still outstanding. The verifier confirmed a POST-await `state.live` re-guard prevents both the mutation and the repaint. (The clean room could NOT exercise the real-browser reconnect/visibility path — its browser run lost its recorder — so it verified the extracted production functions with controlled API responses; the real two-brave-context reconnect+visibility convergence is proven by P7a/P7b in this lane's working tree, 18/0.)

**PROPERTY + PATH for the orchestrator:** property = "resync must not touch an attached tab, even when attachment happens DURING the outstanding GET" (a TOCTOU on `state.live`). Path = `refreshPermRecord()` in `public/app.js` (~L1173): the `if (!sid || state.live) return;` pre-await guard is not re-checked after `await api.getSessionSettings(sid)`. One-line fix the verifier validated: re-check `state.live` (and that the session is still on screen) AFTER the await, before `ingestPermRecord`. This is a NEW, narrower property than round 8's reconnect-miss (which is DELIVERED + proven); surfacing one new edge per round is the WA §N re-break pattern, so per charter (round budget reached): recorded BROKEN, logged, STOPPED — no further patch. The reconnect/visibility resync sits in the tree UNCOMMITTED. Files left in the working tree this round: `public/app.js` (refreshPermRecord + wiring + 2 test-seam exports), `scripts/verify-bug-313-two-device-live.mjs` (P7 added), `scripts/bug-313-r8-requirement.txt` (new, the IV requirement).

### 2026-11-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 4b27564a-4421-47d5-8f7e-e5029ceb528f — VERDICT: HOLDS — mixed-state candidate 99e7434169ca. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-25 — worker (BUG-313 fixing r9)
- **fixing, round 9 — resync TOCTOU fix verified; feat-197 anti-regression cleared; DONE:** Round-9 fix (the attach-during-await TOCTOU the round-8 OpenAI IV 01a212a9 found): ingestPermRecord() gained a 4th arg `opts`; at the top it returns 'noop-live' when `opts?.resync && state.live`, so EVERY passive async ingestion path (refreshPermRecord, the openSession sealed-record seed, both noteFollowPerm live-poll ingests) is re-checked AFTER its await — a tab that ATTACHES during the outstanding GET no longer mutates/repaints state.followPerm. User-write callers (onPermFact WS push, finishPermMode POST-success, sendPermMode 409 recovery) are intentionally UNFLAGGED, preserving supersession detection (property P2). 4 resync:true callers; the one-writer invariant still holds (grep: 1 guard line, 4 flagged callers).\n\nVERIFICATION (this working tree):\n- MUST-FAIL first: disabling ONLY the chokepoint guard → P8a/P8b FAIL (attach-during-await adopts the stale sentinel rev). Guard restored → two-device-live 20/0.\n- verify-bug-313-two-device-live 20/0 (P1-P8, two real headless brave devices, idle session, no reloads); one-writer 8/0; settings-sync 27/0; browser-sync 13/0; npm run typecheck EXIT 0.\n- INDEPENDENT VERIFY anthropic run 4b27564a-4421-47d5-8f7e-e5029ceb528f, mixed-state candidate 99e7434169ca: VERDICT HOLDS (typed entry in verification[]).\n- Gate: npm run gate leak hits FOREIGN only (another lane's untracked docs/analysis/right-rail-calm-survey.md); MY files leak-clean.\n\nANTI-REGRESSION feat-197 multi-client: fixed-tree ui-fixed U1-U4,U6-U13 PASS; U5 FAILS. CONFIRMED this round (not deferred to prose): isolated U1+U5 with the guard ON vs OFF (sed toggle of L4599) gives IDENTICAL failure (both aria-pressed=false) — my round-9 guard is NOT the cause. A probe capturing A's ack proved the ROOT: the server refuses the WS op — ack ok:false error 'permissionMode is owned by the per-session settings record — change it through POST /api/sessions/:id/settings, not this socket' (frames:[] on B; followPerm stays default rev 1). U5 drives the pre-BUG-313 WS set-permission-mode path that BUG-313 DELIBERATELY retired (single owner = the settings record via POST); the refusal is correct-by-design, matching rounds 7/8's pre-documentation. feat-197's U5 leg is a stale test asserting a retired API — a feat-197 test-maintenance item, NOT a BUG-313 regression. The real cross-device sync path (POST → record → followPerm/effective) is covered green by two-device-live / settings-sync / browser-sync.\n\nFiles in the working tree (uncommitted, for the user to stage): public/app.js (round-9 guard + 4 resync flags), scripts/verify-bug-313-two-device-live.mjs (P8 regression leg), scripts/bug-313-r9-requirement.txt (new). feat-197 script restored to its original state (temporary env-override + probe reverted). All BUG-313 success_criteria met; moving work_state verified → done.

### 2026-11-25 — worker (BUG-313 fixing r10)
- **fixing, round 10 — feat-197 U5 de-staled to the POST contract; suite green:** Round-9 diagnosed U5 as a stale feat-197 test asserting the WS `set-permission-mode` op BUG-313 deliberately retired. This round updates ONLY `scripts/verify-feat-197-multi-client.mjs` (no src/app.js touch — another lane owns those): U5 now arms "skip permissions" through the ONE user-gated writer, `POST /api/sessions/:id/settings` with `{permissionMode:'bypassPermissions'}` (mirrors P4), and asserts B's #skipBtn reads aria-pressed=true. Hypothesis CONFIRMED: the property holds via POST (no BUG-313 regression).
- VERIFICATION (isolated scratch servers, free ephemeral ports, real headless brave — live service untouched):
  - `--only=ui,ui-M0` fixed tree: **ui-fixed 14 pass / 0 fail** (U5 PASS: `{post:200,ok:true,pressed:'true'}`).
  - MUST-FAIL (synthesized skip-the-POST, legs=['U5'], temp edit reverted): **U5 FAILS** (1 pass / 1 fail) — indicator never arms without the POST. Proof the leg is non-vacuous.
  - ui-M0 guard fix: U5 removed from the M0 must-fail set `['U1','U2','U5']`→`['U1','U2']` (+ legs list + banner/summary text). Rationale: M0 is the BUG-293-era mutant that removes the follower-poll read; the new POST path reaches B via the LIVE permission-mode fanout, so U5 correctly HOLDS under M0 (observed `pressed:'true'`) and no longer belongs in that must-fail set. Re-run `--only=ui-M0`: **U1/U2 FAILED as required** (non-vacuous). U5's own must-fail is skip-the-POST above.
  - `node --check` clean; no `A.send({type:'set-permission-mode'...})` remains (two residual matches are comments only).
- Scope: edited ONLY the verify script. public/app.js, src/server/index.ts, public/lib/api.js untouched (concurrent lane owns them). No git writes.

### 2026-11-29 — worker
- **HOLDS on older bytes, re-verify owed:** Drain 2026-11-29 finish lane: the latest verdict is HOLDS, but on OLDER bytes. Shared files in its candidate changed since (mostly public/app.js, src/server/index.ts and agent-bridge.ts, through other drained tickets). So the HOLDS does not cover HEAD, and the ticket blocks pushing origin/main..main until re-verified with independent-verify --range over the drain commits. Not re-dispatched this round (quota). Own suites not re-run this round.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run fae87712-67d6-4acb-bbdb-0c272e960a3e — VERDICT: BROKEN — SAME-PROVIDER (fallback: openai-quota-window; cross-provider decorrelation did not happen) — IV mx1fjj3f on committed bytes (BUG-314 scoped out). REACHABLE: an agent's WS start with overrides.permissionMode=bypassPermissions gets a SEALED bypass record (session-birth); WS start has no requireUserCaller. Replay after restart: unreachable. Cross-provider owed.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run e93ff7a1-67fa-4398-8915-1e9e68900698 — VERDICT: HOLDS — mixed-state candidate 9958ed6195ac — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (drain finish-10, r11)
- **Fix (r11):** closes IV mx1fjj3f / run fae87712 (REACHABLE): an agent's own WS start with `overrides.permissionMode=bypassPermissions` sealed a session-birth record.
  - The birth record is now written only for a USER caller (`caller-provenance.ts isUserCaller`, paired devices allowed). It fails closed via `StartOptions.birthRecordAllowed` (agent-bridge.ts).
  - The outbox start row carries `userCaller` (outbox.ts), so a pumped or deferred start keeps the caller's provenance (index.ts).
  - Agents can still launch sessions; only the durable record is gated.
- **Test:** `scripts/verify-bug-313-settings-sync.mjs` gained two legs. SEC3: a real agent WS start launches but seals no bypass record. USER0: the user's identical start still seals it. **30/30** on the fixed tree.
- **Must-FAIL:** on a HEAD export the suite gives **29/30**. SEC3 fails: record `{updatedVia:'session-birth', permissionMode:'bypassPermissions'}`.
- **Anti-regressions:**
  - Passing: verify-bug-302-double-delivery 0, verify-bug-149-live-elsewhere 0, verify-bug-284-outbox-incarnation 0.
  - verify-feat-197-multi-client and verify-bug-313-browser-sync were still running at this entry; their outcome is in the commit note and finish-10.
- **IV:** mx29wfdr-0b586cc6, run e93ff7a1, **HOLDS** (same-provider). The IV did not test:
  - the paired-phone (uid 0 proxy) start;
  - pumped Send-again across a restart;
  - a forged on-disk start-row journal.
- **Risk bucket:** SECURITY. A cross-provider verify is owed.
- **Anti-regressions (completed):**
  - verify-bug-313-browser-sync: exit 0.
  - verify-feat-197-multi-client `--only=fixed`: PASS, the same as on a HEAD export. In the full run with mutants, `[fixed] P14` saw `{"card":false}` once and the run hit its 300 s timeout (exit 124). P14 passed on the `--only=fixed` rerun, so this is load timing, not the change.
