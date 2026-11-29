```orchard-ticket
{
  "id": "BUG-318",
  "type": "bug",
  "title": "restore fails on read-only directories and reports a finished swap as failed",
  "summary": "restore() of a readable project holding a 0555 dir throws a raw EACCES from rmSync(staging) and leaves a stray staging dir. Nested: the swap happened but failure is reported. Top-level: rolls back but untyped. No data lost. Identical on origin/main, so it predates BUG-266. A 0644 project root also gives an empty snapshot, not a fatal error.",
  "impact_if_we_wait": "Projects with read-only dirs (Go module cache, vendored trees, container-written 0555 dirs) get a restore that claims failure after succeeding, or a raw error, plus a stray staging dir per attempt.",
  "current_need": "independent verify (BUG-266 + BUG-318 together, --range on the fix commit)",
  "severity": "medium",
  "area": "server / snapshots",
  "reported": "2026-11-29",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "Restore of a readable tree with a 0555 dir (top-level and nested) succeeds, leaves no staging dir, and keeps that dir 0555.",
    "A cleanup failure after a completed swap is a warning on a successful restore, never a failure.",
    "A failed swap that rolls back cleanly is typed restore-rolled-back.",
    "create() on a 0644 project root is fatal."
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "e9ba01e3-4540-4f91-8267-4607791e5b89",
      "verdict": "holds",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T06:22:08.574Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-quota-window",
      "note": "Committed bytes 537fe81 vs synthetic base 3d55496 (BUG-266+318 files reverted). Verifier ran TMPDIR=/dev/shm verify-snapshots exit 0; adversarial: mixed-depth unreadables + symlink escape, exclusion list changed. Cross-provider owed (openai quota to Dec 2)."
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

# BUG-318 — restore fails on read-only directories and reports a finished swap as failed

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-29 — agent
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-29 — worker (drain fixing r2)
- **fix r1: structural cleanup chokepoint:** Fix round 1 in src/server/snapshots.ts: one rmTree() for every tree this module deletes (rmSync; on EACCES/EPERM/ENOTEMPTY, lstat-walk making each real dir u+rwx, symlinks never followed, then retry). remove() first renames the snapshot to a dot-prefixed .trash-<id>-<hex> in the same parent (list() ignores it), so a failed delete can never leave a LISTED gutted snapshot; prune() sweeps .trash-* litter. restore(): moveEntry() lifts u+w on a read-only top-level dir for the cross-parent rename and puts its mode back on whichever side it lands, never throwing after the rename happened (an unrecorded move would escape rollback); cleanup failures on stage/rollback never replace the typed error; a cleanup failure AFTER a completed swap returns the report with cleanupWarning (shown in the HTTP note and the drawer toast) instead of throwing. F2: planCopy X_OK-checks the root too, so a 0644 root is copy-failed. Tests: scripts/verify-snapshots.ts section 4d, 14 checks. Must-FAIL: with HEAD snapshots.ts swapped in, 90 pass / 15 fail (10 of the 14 new + 5 env); fixed: 100 pass / 5 fail, the 5 being the pre-existing /tmp-is-reflink precondition checks (baseline 86/5). Probes r2/t266 (drain dir): HEAD restore EACCES + strays, prune listed=4 gutted=2; fixed: ok/ok strays=0, listed=2 gutted=0. Anti-regressions: verify-snapshots sections 1,3,3b,4,4b,4c,5 all green in the same run. NOT run: section 6 (--live) and 2 (--big); cleanupWarning path untested (needs a non-owned dir in staging). regressed-from: none (pre-existing since the snapshot module, not a prior fix). Bucket: data-loss path, so an independent clean-room verify is required.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run e9ba01e3-4540-4f91-8267-4607791e5b89 — VERDICT: HOLDS — SAME-PROVIDER (fallback: openai-quota-window; cross-provider decorrelation did not happen) — Committed bytes 537fe81 vs synthetic base 3d55496 (BUG-266+318 files reverted). Verifier ran TMPDIR=/dev/shm verify-snapshots exit 0; adversarial: mixed-depth unreadables + symlink escape, exclusion list changed. Cross-provider owed (openai quota to Dec 2).. Typed entry in the record's verification[]; this line is an echo, not proof.
