```orchard-ticket
{
  "id": "BUG-293",
  "type": "bug",
  "title": "Session permission-skip mode does not sync across devices/tabs",
  "summary": "On a session open in two places (phone over Tailscale + PC), the permission-skip indicator (skipped vs require-approvals) is independent per device. The session-level override lives only in the opening browser's localStorage, and the server's live mode reaches only the driving socket — a follower tab never learns the real mode and shows the project default instead.",
  "impact_if_we_wait": "A safety-relevant control reads the WRONG state on a second device: the phone can show 'require approvals' while the PC session actually runs tools with no prompt. The warning cannot be trusted off the driving tab, and arming skip on one device does nothing on another.",
  "current_need": "independent verify with FEAT-197; idle-session override parity (approach B) still open",
  "severity": "medium",
  "area": "dashboard client / session settings sync",
  "reported": "2026-11-11",
  "reported_by": "user",
  "owner": "agent",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-11",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A session running with bypassPermissions in force shows 'Permissions skipped' on a second device/tab that opens it read-only, not 'require approvals'",
    "A session-level permission-mode choice is visible to all clients of that session, not only the browser that set it",
    "The indicator never claims a mode the server does not report for that session"
  ],
  "code_refs": [],
  "related": [
    {
      "id": "BUG-001",
      "relation": "see_also"
    },
    {
      "id": "FEAT-197",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": "dispatch-default-cause2-fallback-from-openai",
      "run_id": "f3c9d26a-1678-41eb-a27b-597a6870b592",
      "verdict": "holds",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T03:22:41.918Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "44c4bb2e46fc476d6295995db147ed1a47658bc3744982d07a54962180009440",
      "verify_mode": "mixed-state",
      "note": "Shared candidate 44c4bb2e46fc w/ FEAT-197 (openai aborted, anthropic cause-2). BUG-293 HOLDS: fixer P4 PASS (mode A->B; live-row acceptEdits for non-attached tab; late joiner handed mode). Break doesn't touch perm-mode. BUT rides FEAT-197 BROKEN candidate (C); can't land until forged tags fixed."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-5-5",
      "run_id": "5f607b5b-9569-456c-9acc-3f4d0ddc3013",
      "verdict": "holds",
      "verdict_on": "2026-11-11",
      "recorded_at": "2026-11-11T14:14:54.890Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "6251abd5a3c1e4cc7ac5af9645eb3ad31a68a7e9e35f9c5b97252b3e5c9cea89",
      "verify_mode": "mixed-state"
    }
  ],
  "verification_class": "fix",
  "body_slots": {
    "Diagnosis": true,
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

# BUG-293 — Session permission-skip mode does not sync across devices/tabs

## Diagnosis

Permission mode resolves in `effectivePerm()` (public/app.js:4184-4206): live server effective -> `state.overrides.permissionMode` (localStorage OVR_KEY) -> project default -> container default.

Two propagation gaps make it per-device:

1. A session-level override is stored ONLY in the opening browser's localStorage via `persistOverrides`/`restoreOverrides` (app.js:1279-1294, 1298; SESSION_OVERRIDABLE includes `permissionMode`, app.js:57). It rides `start.overrides` for that launch but is never persisted server-side per session nor broadcast, so another device has no copy.
2. The server's authoritative live effective mode + source is emitted only to the DRIVING socket — `session-init` (events.ts:179), `effective-config`, and the start/reattach ack (index.ts:7324-7333, 7753). A FOLLOWER reaches the session through the `follow` watch, which streams transcript events only (no effective-config), so `state.effective` stays null on followers and `effectivePerm()` falls through to local storage / project default.

Result: the mode shown off the driving tab is whatever that browser last stored (usually nothing) or the project default — never the session's real mode.

## Recommended approaches

- **A (narrow, server truth to followers):** include live `permissionMode` + `permissionModeSource` in the `follow` ack / a per-session status push, and broadcast live permission-mode changes to all sockets watching the session, not only the driver. Fixes the live case; not the idle-not-started case. Overlaps FEAT-197 fan-out.
- **B (persist session override server-side):** store the session-level permissionMode override in a server per-session record and return it in the session list / follow payload so every client's `effectivePerm()` reads one source. Covers idle sessions too; larger (new persistence + precedence vs project default and live effective).
- **C (fold into FEAT-197):** the multi-client fan-out already broadcasts the event stream and approval resolution; extend it to broadcast effective-config so all joined clients share permission mode. Cleanest end-state but gated on FEAT-197.

Trade-off: A is the smallest honest fix for the safety-relevant live case; B is needed for full session/project-setting parity across devices; C supersedes both if FEAT-197 is built.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-11 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-11 — agent
- **Fix + verification (with FEAT-197):** Fixed with FEAT-197 (approach C, plus A's follower read). regressed-from: none (gap since the mode indicator existed).
  WHAT: (1) attached clients — FEAT-197's fan-out delivers `permission-mode` / `effective-config` to EVERY client of a live session, and a client that JOINS later gets a full `effective-config` (incl. permissionModePendingNextTurn) in its join handshake. (2) not-attached tabs (history-parked, or before the join lands) — /api/sessions/live bridge rows now carry permissionMode / permissionModeSource / permissionModePendingNextTurn; public/lib/api.js passes them through (its mapper dropped unknown fields); app.js noteFollowPerm + effectivePerm use that live server mode ahead of localStorage / project default for the session on screen, cleared at the session boundary.
  PROOF (npm run verify:feat-197, see FEAT-197 log): P4 — set-permission-mode on A reaches B; the live route reports acceptEdits for a non-attached reader; a late joiner is handed acceptEdits. Browser U5 — A turns skip on, B's #skipBtn reads aria-pressed=true and the "Permissions skipped" strip shows (screenshot ui-fixed-5-skip-on-B.png). MUST-FAIL: M4 (mode frames to one client only) fails P4; ui-M0 (pre-fix server + client without the live-mode read) fails U5 (B reads false). A side observation that is itself evidence for the follower read: in an earlier ui-M0 run with ONLY the server reverted, B could not join yet its indicator still read ON — the live-row read alone carried the truth.
  NOT DONE: success criterion 2 for an IDLE / not-running session (approach B — a session override that lives only in one browser's localStorage is still per-device until the session runs). Needs a server-side per-session override record; not built.

### 2026-11-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/dispatch-default-cause2-fallback-from-openai run f3c9d26a-1678-41eb-a27b-597a6870b592 — VERDICT: HOLDS — mixed-state candidate 44c4bb2e46fc — Shared candidate 44c4bb2e46fc w/ FEAT-197 (openai aborted, anthropic cause-2). BUG-293 HOLDS: fixer P4 PASS (mode A->B; live-row acceptEdits for non-attached tab; late joiner handed mode). Break doesn't touch perm-mode. BUT rides FEAT-197 BROKEN candidate (C); can't land until forged tags fixed.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-11 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/claude-opus-5-5 run 5f607b5b-9569-456c-9acc-3f4d0ddc3013 — VERDICT: HOLDS — mixed-state candidate 6251abd5a3c1. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker
- **HOLDS on older bytes, re-verify owed:** Drain 2026-11-29 finish lane: the latest verdict is HOLDS, but on OLDER bytes. Shared files in its candidate changed since (mostly public/app.js, src/server/index.ts and agent-bridge.ts, through other drained tickets). So the HOLDS does not cover HEAD, and the ticket blocks pushing origin/main..main until re-verified with independent-verify --range over the drain commits. Not re-dispatched this round (quota). Own suites not re-run this round.
