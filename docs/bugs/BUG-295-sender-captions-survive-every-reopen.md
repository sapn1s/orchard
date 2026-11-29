```orchard-ticket
{
  "id": "BUG-295",
  "type": "bug",
  "title": "Sender captions survive every reopen",
  "summary": "A phone-sent message can lose its sender caption after a reopen; desktop then reads it as \"sent from this device\" though it was not. Caused by a global 5000-tag cap today, plus five undecided paths: codex key mismatch, no-uuid survivor delivery, first-turn race, restart before fork init, external forks.",
  "impact_if_we_wait": "A long-lived or active account hits the cap during normal use, not only adversarially, so captions silently go missing and mislead about which device sent what. Bounded: never a WRONG caption, only a missing one.",
  "current_need": "Build the per-session sidecar store (spec in body) with retention, boot sweep and an idempotent migration, decide each of the five open paths explicitly, and pass the must-FAIL legs plus the inherited verify legs before closing.",
  "severity": "medium",
  "area": "server/sender-tags",
  "reported": "2026-11-11",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-11",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A message's caption is correct and present after any reopen, never shown as sent from this device when missing",
    "Must-FAIL legs M-cap and M-mig fail on the old design before the fix lands",
    "Inherited verify legs P18 to P22 and U9 to U13 and their mutants pass on the new store",
    "Each of the five missing-caption paths has an explicit fix-or-scope decision recorded"
  ],
  "code_refs": [
    {
      "path": "src/server/sender-tags.ts"
    },
    {
      "path": "src/server/agent-bridge.ts"
    },
    {
      "path": "src/server/index.ts"
    },
    {
      "path": "src/server/session-mutations.ts"
    },
    {
      "path": "docs/CONVENTIONS.md"
    }
  ],
  "related": [
    {
      "id": "FEAT-197",
      "relation": "recurrence_of"
    }
  ],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "plan+review",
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

# BUG-295 — Sender captions survive every reopen

## Symptom
A message sent from one device (e.g. a phone) sometimes shows no sender
caption after the session is reopened. On the desktop that reads as "sent
from this device" even though it was not — not a wrong caption, but a
missing one presented with no caveat.

## Invariant
A message's caption is correct and present after ANY reopen, and a missing
caption is never shown as "sent from this device".

## Regressed from
FEAT-197 round 4 (verify run `5961d3c5-6945-4538-bb8a-0b06df3d887d`), split
out by the round-5 independent adjudicator (WA §N) after the third caption
break (r2 server first-turn race, r3 client uuid cache, r4 global 5000-tag
cap). FEAT-197 keeps the live caption and the current global store as-is;
this ticket owns the reopen-persistence property end to end.

## Build spec (adjudicator, round 5 — copy faithfully)
- **Storage.** One sidecar per session at `dataDir()/sender-tags/<sessionId>.json`,
  a flat `{uuid: {id,label}}` written with `writeAtomic`. Not next to the
  transcript (`~/.claude/projects` is CLI-owned; `cleanupPeriodDays` would
  delete it; account overlays make "next to" ambiguous) and not inside the
  transcript record (the CLI would resume it into the model's context, and
  codex alone would need a second mechanism).
- **No global cap, no eviction.** Memory holds only recently-read sessions: a
  small LRU of parsed sidecars, a cache over the file, not a bound on the data.
- **One owner.** `sender-tags.ts` stays the ONE writer and reader; its exported
  API (record/attach/copy) is unchanged so callers don't move. Declare it in
  `docs/CONVENTIONS.md` under ARCH-010: "the session's sender-tag sidecar owns
  which device sent each of its messages".
- **Fork semantics.** Copy at fork init as today, file to file, first-write-wins
  per uuid. The fork then owns its own sidecar; later parent edits/deletions
  can't change it. Fork-of-a-fork chains naturally. Fix the restart-before-init
  gap by persisting the pending fork edge (`forkFrom`) with the launch binding
  (`#persistLaunchBinding`), not in memory.
- **Retention.** The sidecar lives and dies with its session. `session-mutations.ts`
  `destroy()` moves it into `deleted-sessions/` beside the transcript (restore
  brings it back). A boot sweep deletes sidecars whose session no longer
  resolves (`findDirsForSession` empty) and are older than 30 days.
- **Migration.** Once at boot: if `sender-tags.json` (the old global file)
  exists, group its keys by sessionId, merge into each sidecar (first-write-wins,
  never overwriting a sidecar entry), then rename the old file to
  `sender-tags.json.migrated-<ts>`. The migration must be idempotent.

## Must-FAIL legs (prove these fail on the OLD design before claiming fixed)
- **M-cap** — restore the global MAX at a small value; a leg that opens an old
  page after 6k other tags must FAIL (caption missing) on the capped design.
- **M-mig** — skip the migration; a leg seeded with an old global
  `sender-tags.json` must FAIL (caption missing) with no migration step.

## Inherited verify legs (from FEAT-197 r2–r4; re-run against the new store)
P18–P22, U9–U13, and their mutants.

## Five other missing-caption paths — each needs an EXPLICIT decision
(fixed, or declared out of scope in this ticket's acceptance criteria — not
left silent):
1. **Codex key mismatch** — the codex URL-id vs `sdkSessionId` key used to
   look up the sidecar can diverge.
2. **Survivor-delivered no-uuid messages** — messages delivered by the
   survivor path that carry no uuid have nothing to key a caption on.
3. **First-turn race** — the first turn's tag write can race the read that
   serves the live caption.
4. **Restart before fork init** — a restart between fork launch and fork
   init can lose the pending fork-copy edge (see Fork semantics above for the
   fix direction).
5. **External forks** — a fork created outside Orchard has no sidecar to
   copy from.

## Residual to retire once this ticket closes
R-cap (recorded on FEAT-197): "captions are best-effort after reopen: the
newest 5000 tags across all sessions; an older message shows uncaptioned,
never mis-captioned." This ticket replaces the cap with an uncapped
per-session store, so R-cap should be closed here, not carried forward.

## Context pack
- Files in play: `src/server/sender-tags.ts` (sole owner), `src/server/agent-bridge.ts`
  (`#resolveSendUuid` ~2442, `start` ~2036, `init` ~6110), `src/server/index.ts`
  (`announceUserTurn` ~5978, outbox announce ~6956), `src/server/session-mutations.ts`
  (`destroy()`), `docs/CONVENTIONS.md` (ARCH-010 entry to add).
- Related: FEAT-197 (multiple clients / caption fan-out; this ticket is the
  round-5 split-off of its reopen-persistence property).
- Known dependency: FEAT-197's core must close first (or independently) since
  this ticket assumes the live caption plumbing (`from` on user-turn/outbox
  announce) is unchanged.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-11 — agent
- **Filed:** through the board tool; the record was validated before it was written.
