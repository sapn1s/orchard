```orchard-ticket
{
  "id": "FEAT-195",
  "type": "feature",
  "title": "Sessions cannot schedule a durable wake-up or find reusable recipes",
  "summary": "A session that hits a usage limit sometimes needs to wake itself once the limit resets, but no reliable way exists. One project managed it with a background timer that dies on restart; another never got it working. Separately, there is no catalog of reusable recipes a project can discover and load on demand.",
  "impact_if_we_wait": "Projects keep hand-rolling fragile timers that die on restart or at lane hand-back, so a session meant to resume after a reset silently never wakes. Bounded: this affects self-scheduling and shared know-how, not user data, and manual re-prompting still works.",
  "current_need": "Review the proposed three-part design and decide whether to build the durable server-side wake, the recipes catalog, and the allowlist change, or a cheaper subset.",
  "severity": "medium",
  "area": "Session scheduling and recipes",
  "reported": "2026-10-25",
  "reported_by": "worker (finding dispatch)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "review",
  "updated": "2026-10-25",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A scheduled wake fires into the right session at the right time even after the server restarts between scheduling and firing.",
    "A wake whose deadline passed while the server was down is delivered exactly once, neither dropped nor duplicated.",
    "A recipe stays out of injected context yet is discoverable and loads its instructions on demand inside a real session.",
    "Scheduling a wake-up becomes available to the main session as an explicit recorded choice, not an accidental allowlist gap.",
    "The first shipped recipe captures the wake-after-reset pattern including the background-timer fallback and its limits."
  ],
  "code_refs": [
    {
      "path": "scripts/lib/orchestrator-profile.mjs",
      "note": "ENFORCE_ALLOWED_TOOLS list ~:264-281; decide() ~:1028-1070; allowed commands ~:302-305; Monitor refused :213-216"
    },
    {
      "path": "src/server/outbox.ts",
      "note": "disk-persisted outbox; add deliver-at / notBefore"
    },
    {
      "path": "src/server/index.ts",
      "note": "POST /api/outbox, /api/outbox/send ~:2741"
    },
    {
      "path": "src/server/provider-usage.ts",
      "note": "resetsAt from usage endpoint :15-18, :361-375"
    },
    {
      "path": "src/server/templates.ts",
      "note": "composeInstructions optional-section seam :755-955 for the recipes pointer"
    },
    {
      "path": "src/server/park-guard.ts",
      "note": "background child killed at lane hand-back :1-36 (BUG-239)"
    }
  ],
  "related": [
    {
      "id": "FEAT-140",
      "relation": "see_also"
    },
    {
      "id": "FEAT-120",
      "relation": "see_also"
    },
    {
      "id": "FEAT-116",
      "relation": "see_also"
    },
    {
      "id": "FEAT-119",
      "relation": "see_also"
    },
    {
      "id": "FEAT-161",
      "relation": "see_also"
    },
    {
      "id": "BUG-226",
      "relation": "see_also"
    },
    {
      "id": "BUG-239",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "plan+review",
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

# FEAT-XXX — Sessions cannot schedule a durable wake-up or find reusable recipes

## Diagnosis

Three capabilities a project asked for are missing or only accidentally present.

**1. Durable self-wake.** A session that stops at a usage limit sometimes needs to resume once the limit resets. There is no first-class way to do this. The orchestrator (main) session cannot call ScheduleWakeup or CronCreate — not by deliberate design, but because those tool names are absent from the allowlist `ENFORCE_ALLOWED_TOOLS` in `scripts/lib/orchestrator-profile.mjs` (list ~:264-281; `decide()` ~:1028-1070). This is the same accidental-gap class as BUG-226 (ListAgents was refused the same way). By contrast Monitor IS deliberately refused (:213-216, FEAT-096), so the allowlist genuinely encodes intent elsewhere — the wake tools just fell through.

The background-`sleep` trick one project used —
```
sleep $(( $(date -d '<reset time>' +%s) - $(date +%s) )); echo "hb: <plan>"
```
— works only because `sleep` and `echo` are allowed commands (:302-305) and a finished background Bash command re-invokes the agent. In a DISPATCHED lane that background sleep is killed at lane hand-back (`src/server/park-guard.ts`:1-36, BUG-239) — the likely (inferred, unverified) reason the second project never got it working. Neither the sleep trick nor an in-CLI ScheduleWakeup survives a session, server, or machine restart: the timer lives in the CLI process.

**2. No recipes catalog.** There is no skills mechanism (no `.claude/skills`, no `SKILL.md`) and no recipe/pointer-index of reusable patterns a project can discover and load on demand. `composeInstructions` in `src/server/templates.ts`:755-955 folds optional sections, and `docs/prompts/patterns/` exists but is unreferenced — nothing surfaces these to a session.

**3. Allowlist is an unrecorded gap, not a decision.** Whatever is decided about durable wake, the ScheduleWakeup/CronCreate absence should become an explicit recorded choice rather than an accident.

## Evidence (explore lane, 2026-10-25)

- Orchestrator allowlist + decide(): `scripts/lib/orchestrator-profile.mjs` list ~:264-281, `decide()` ~:1028-1070; allowed commands incl. sleep/echo ~:302-305; Monitor deliberately refused :213-216 (FEAT-096).
- Background child killed at lane hand-back: `src/server/park-guard.ts`:1-36 (BUG-239).
- Server ALREADY owns the pieces a durable wake needs:
  - usage-limit reset times from the usage endpoint — `src/server/provider-usage.ts`:15-18, :361-375; `scripts/usage.mts`.
  - rate-limit events — `src/server/agent-bridge.ts` ~:5188.
  - a disk-persisted outbox that posts a user message INTO a session — `POST /api/outbox`, `/api/outbox/send` in `src/server/index.ts` ~:2741; `src/server/outbox.ts`.
  - MISSING: a deliver-at-time / notBefore on outbox rows.
- Related, NOT duplicates: FEAT-116 / FEAT-119 / FEAT-161 (usage display), FEAT-120 (provider handoff at limit), FEAT-140 (wake when a lane group settles). This ticket is the self-scheduling + catalog gap, distinct from all of them.

## Implementation notes (proposed design — recommended, three parts)

**Part 1 — durable server-side wake (high-stakes: send + session-lifecycle).**
- Add a deliver-at / `notBefore` time to outbox rows; the server delivers at that time instead of immediately. Because the outbox is disk-persisted, a scheduled wake survives session/server/machine restart — the property the sleep trick and the in-CLI timer both lack.
- Expose it to the orchestrator as an allowed script, e.g. `npm run wake -- --at reset|"<local datetime>" "<plan text>"`. `reset` resolves from the server-owned `resetsAt` (provider-usage), so the session never computes the clock itself.
- The `<plan text>` is the message delivered on wake — the plan rides in the message, not in a volatile timer.
- Optional later: auto-resume a parked session when its limit resets.
- MUST define behaviour for: a missed deadline (server down at fire time → deliver once on next boot, never zero, never twice); session gone/closed at fire time; duplicate-delivery guard; and a way to LIST and CANCEL pending wakes.
- Dispatch as plan+review with independent clean-room verification (touches outbox send + session lifecycle).

**Part 2 — recipes catalog.**
- Ship recipes as Claude Code skills: `.claude/skills/<name>/SKILL.md` — only the one-line description is in context; the body loads on demand. This is the "mentioned briefly with how to find them, not injected everywhere" shape the user asked for.
- For providers without skills (Codex), inject a short one-line POINTER section (reuse the `composeInstructions` optional-section seam in `src/server/templates.ts`) naming where recipes live.
- First recipe: "wake after a usage-limit reset" — document the durable `npm run wake` path AND the background-`sleep` fallback with its lessons: compute the delay from a fixed clock time, re-check `date`/usage on wake, put the plan in the message, and note it is NOT durable across restart or lane hand-back.

**Part 3 — allowlist decision.**
- Add ScheduleWakeup (and decide on CronCreate) to `ENFORCE_ALLOWED_TOOLS` as an explicit, commented decision — not a silent gap. Record why, alongside the Monitor/FEAT-096 precedent.

**Alternative priced.** Allowlisting ScheduleWakeup alone is cheap (one-line change) but is NOT restart-durable — it only unblocks the same in-CLI timer that already fails to survive a restart. It does not satisfy the proof bar below and is at best a stopgap.

## Verification plan (proof bar)

Use an isolated scratch server per CONVENTIONS (`CLAUDE_STATION_DATA` via `scripts/lib/station-boot.mjs`), free ephemeral port, scratch dataDir.

1. A scheduled wake fires into the RIGHT session at the RIGHT time after a server restart that happens between scheduling and firing.
2. A wake whose deadline passed while the server was down is delivered EXACTLY once on next boot — not zero, not twice.
3. A recipe's body is NOT present in injected context, yet is discoverable and loads on demand inside a real session.

High-stakes (send / session-lifecycle): an independent clean-room verify pass is warranted; generation must not be its own only verifier.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-25 — worker (finding dispatch, round 1)
- **Filed:** through the board tool; the record was validated before it was written. Design, findings and proof bar captured from the explore lane. Status: filed / not started — build nothing per the user ("file as ticket for now").

### 2026-11-22 — finding lane (user friction sweep r1)
- **Reinforcement:** Reinforced 2026-11-22 from another project's long orchestrator session. Concrete friction for the orchestrator role specifically: scheduled-job tools (CronCreate etc.) are blocked for that role, so the orchestrator keeps itself alive with background sleeps capped at 2h and loops; and the reactive wake fails exactly when it is rate-limited at the same moment. User wants a built-in durable 'wake me at the reset' and 'every N minutes' that survives restart and does not depend on a background timer. This is the same durable-wake need this ticket tracks; adds the orchestrator-role + 2h-cap + wake-fails-when-rate-limited detail. See FEAT-187 (resume keyed to reset) and FEAT-116 (reset signal).
