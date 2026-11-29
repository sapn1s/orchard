```orchard-ticket
{
  "id": "BUG-274",
  "type": "bug",
  "title": "a SendMessage-revived subagent vanishes from the running rail after 5 minutes",
  "summary": "The running strip and the session working-fact see a SendMessage-revived subagent only for REVIVED_TASK_TTL_MS (300s). A revival never re-enters #backgroundTasks (BUG-105 vetoes the id), so #liveRevivedTasks() is its only liveness signal, and its stamp is set once at task_started, never refreshed. A revived subagent running longer than 5 min disappears from the rail while genuinely live.",
  "impact_if_we_wait": "A user who re-wakes a finished subagent with SendMessage and gives it real work (verify loops, long builds) sees an empty running rail minutes later, cannot trust that the subagent is live, and may re-dispatch or close over live work.",
  "current_need": "The rail must show a revived subagent while it is actually live, not for a fixed 5-minute window: refresh the revival liveness from the subagent's ongoing frames/transcript, or key it off real liveness.",
  "severity": "medium",
  "area": "server / agent-bridge / liveness",
  "reported": "2026-10-24",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-10-24",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A SendMessage-revived subagent that runs longer than REVIVED_TASK_TTL_MS still appears in GET /api/sessions/:id/running and keeps working=true while its transcript/frames show it live.",
    "When the revived subagent truly ends (terminal frame or genuine inactivity), working returns to false and it leaves the strip — no 'working forever'.",
    "Must-FAIL: a synthesized revived lane held live past 300s reproduces the empty strip / working=false under the current one-shot TTL."
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "fix",
  "body_slots": {
    "Diagnosis": false,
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

# BUG-274 — a SendMessage-revived subagent vanishes from the running rail after 5 minutes

## Symptom
User: the dashboard rail shows NO running subagents, but `node scripts/harvest-agent.mjs <id>` reports the lane RUNNING. The lane was resumed via SendMessage after it first completed.

## Repro
1. Spawn a background subagent; let it complete (establishes an outcome).
2. Resume it with SendMessage (engine emits a fresh `task_started` for the already-settled id — a revival). `#revivedTasks.set(id, Date.now())` fires (agent-bridge.ts ~5809).
3. Give it work that runs > 5 minutes.
4. After 300s, `#liveRevivedTasks()` prunes the entry (`now - at < REVIVED_TASK_TTL_MS`, agent-bridge.ts ~4019-4024). `hasLiveBackgroundAgent()` -> false and `levelOnlyLanes()` drops it. Rail shows no running subagents though the subagent is still live.

## Expected
The rail shows the revived subagent for as long as it is genuinely running, not for a fixed 5-minute window from the revival instant.

## Evidence (observed 2026-10-25)
- Subject: BUG-272 lane `af2f534056e072124`, a background subagent revived via SendMessage.
- `harvest-agent`: STATUS RUNNING, elapsed ~5790s, last transcript activity ~2.5s ago (actively redacting its ticket).
- `REVIVED_TASK_TTL_MS = 300_000` (agent-bridge.ts:598). The `#revivedTasks` timestamp is written only at the revival `task_started` (agent-bridge.ts:5809) and never refreshed by ongoing activity, so a >5-min revived lane is pruned while live.

## Root cause
A revival is deliberately kept OUT of `#backgroundTasks` (BUG-105 veto), so the TTL-bounded `#revivedTasks` set is the ONLY signal the rail/working-fact have for a revived lane. BUG-237 chose that TTL as the bound against "working forever" on a revival with no terminal frame — its success criteria explicitly accept that the agent leaves the strip when "its TTL expires". That bound mis-serves a revived subagent that legitimately runs longer than the TTL.

## Context pack
- Files/functions in play: `src/server/agent-bridge.ts` — `REVIVED_TASK_TTL_MS` (598), `#revivedTasks` (1115), `#liveRevivedTasks()` (4019), `hasLiveBackgroundAgent()` (3314), `levelOnlyLanes()` (3345), `task_started` revival writer (5809); `src/server/liveness.ts` — `working` (634-653).
- Related tickets: BUG-237 (introduced the TTL-bounded revival liveness; this is the long-running gap it left), BUG-105 (the veto that keeps a revival out of #backgroundTasks), BUG-157 (SendMessage-revived task liveness for the close decision).
- Repro test: none yet — add one driving a revival past REVIVED_TASK_TTL_MS and asserting the running strip still lists it while the transcript is live.

## Symptom of a deeper design flaw?
yes -> arguably the revival liveness should derive from the subagent's real ongoing liveness (its own frames/transcript), not a one-shot TTL; consider an ARCH ticket if the fix is more than refreshing the stamp.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-24 — agent
- **Filed:** through the board tool; the record was validated before it was written.
