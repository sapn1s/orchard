```orchard-ticket
{
  "id": "BUG-266",
  "type": "bug",
  "title": "One unreadable file fails the whole session-start snapshot",
  "summary": "A session's start snapshot fails with 'copy-failed: cp failed with exit 1 / cp: cannot open ... for reading: Permission denied' when the project tree holds one file the server cannot read — a root-owned mode-0600 artifact a container left behind. cp --reflink refuses that file and the whole snapshot was fatal, so the project got no restore point.",
  "impact_if_we_wait": "Any project that ever ran a container writing a root-owned file keeps losing its session-start restore point on every launch, silently and repeatedly, until the file is removed by hand. The session's whole data-loss insurance is disabled by one unreadable byte.",
  "current_need": "Design review of restore's no-data-loss guarantee (undo point vs swap). r3 committed, not re-verified; BUG-316 holds the nested-exclusion loss. Cross-provider verify owed.",
  "severity": "high",
  "area": "server / snapshots",
  "reported": "2026-10-16",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A snapshot of a tree containing an unreadable file (root-owned 0600, or mode 000) SUCCEEDS instead of throwing copy-failed.",
    "Readable files are captured byte-exact; the unreadable entry is absent from the tree AND listed in meta.unreadableSkipped.",
    "An unreadable sub-directory is skipped+recorded the same way, and the project root being unreadable is still fatal.",
    "snapshotOnSessionStart returns status 'taken' (a restore point exists) and warns via onError that the snapshot is partial.",
    "A must-FAIL proof against the pre-fix code throws 'cp failed with exit 1' on the same fixture."
  ],
  "code_refs": [
    {
      "path": "src/server/snapshots.ts",
      "symbol": "planCopy / runCopy",
      "note": "detect unreadable files (accessSync R_OK) and unreadable dirs (readdir EACCES/ENOENT), record in Plan.unreadableSkipped, mark ancestor prefix dirs so cp -a never bulk-copies them"
    },
    {
      "path": "src/server/snapshots.ts",
      "symbol": "snapshotOnSessionStart",
      "note": "emit a partial-snapshot warning through onError when unreadableSkipped is non-empty; still status 'taken'"
    },
    {
      "path": "public/lib/api.js",
      "symbol": "snapshot summary parse",
      "note": "surface unreadableSkipped to the UI"
    },
    {
      "path": "public/lib/drawer.js",
      "note": "list unreadable entries in the restore drawer"
    },
    {
      "path": "scripts/verify-snapshots.ts",
      "symbol": "s4bUnreadable",
      "note": "regression section reproducing the real .work/batch8 root:root artifact condition with a user-owned mode-000 fixture"
    }
  ],
  "related": [
    {
      "id": "BUG-265",
      "relation": "see_also"
    },
    {
      "id": "BUG-007",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "d2a22d30-7e0e-41a0-a9d8-8fc870b9903d",
      "verdict": "broken",
      "verdict_on": "2026-11-24",
      "recorded_at": "2026-11-24T19:34:17.902Z",
      "author": "commit-captain (worker)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-quota-exhausted",
      "note": "Exact commit tree (HEAD+BUG-266 hunks). Restore of a partial snapshot deletes/strands the skipped unreadable entry (data loss); 0644 dir w/ symlink still fails create; deduped partial gives no advisory."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "mx1azy46-7e40e8ee",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T03:56:58.791Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r2 BROKEN: refused restore at keep limit evicted a snapshot; unreadable file in 0555 dir failed create; nested excluded dir lost on restore (pre-existing, filed BUG-316). r3 fixes the first two (86/5, 5 env). Not re-verified (two-break)."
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

# BUG-266 — One unreadable file fails the whole session-start snapshot

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-16 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-10-16 — worker (BUG-266 fixing r1)
- **fix + must-FAIL proof + regression suite:** Understood: the session-start snapshot failed with "copy-failed: cp failed with exit 1 / cp: cannot open ... for reading: Permission denied" on a user project. Root cause confirmed by read-only inspection: the project tree held `.work/batch8/dev-grafana-data.tgz`, a root:root mode-0600 file a container had written. `cp --reflink=always -a` exits 1 on that one file; cpReflink threw SnapshotError('copy-failed'); snapshotOnSessionStart caught it and returned status 'failed', leaving the project with no restore point on every session start. (The user project's files were NOT modified.)

  Changed: src/server/snapshots.ts — planCopy now detects unreadable regular files (accessSync R_OK) and unreadable/vanished directories (readdir EACCES/EPERM/ENOENT), records them in Plan.unreadableSkipped + SnapshotMeta.unreadableSkipped, and marks their ancestor dirs as prefix dirs so runCopy hand-walks and skips them instead of handing a whole subtree to one `cp -a` (the nested-file case a first attempt missed). The project ROOT being unreadable stays fatal. snapshotOnSessionStart now returns 'taken' for a partial snapshot and emits an onError advisory naming the skipped entries and that a restore will not bring them back. toSummary + public/lib/api.js + public/lib/drawer.js surface unreadableSkipped to the UI.

  Verified (fixer's own run, necessary not sufficient): must-FAIL proof — a focused driver on a mode-000-file fixture (owner-unreadable is the same EACCES as a root:root 0600 file) threw "copy-failed - cp failed with exit 1" on HEAD snapshots.ts, and SUCCEEDED (fileCount=1, unreadableSkipped=[.work/batch8/dev-grafana-data.tgz]) on the fixed code. Added regression section s4bUnreadable to scripts/verify-snapshots.ts (reproduces the real `.work/batch8` path plus an unreadable directory): 6/6 PASS incl. the partial-snapshot onError warning and the API contract carrying unreadableSkipped. Full `node scripts/verify-snapshots.ts`: 75 passed, 5 failed — the 5 failures are ALL the pre-existing cross-filesystem cluster, which needs /tmp to be tmpfs; /tmp is on the btrfs root on this machine, so that precondition fails environmentally. My diff does not touch that section (s4Failures). `npm run gate` PASS (exit 0, unpiped) after scrubbing the private project name from two comments.

  Deploy: the live claude-station service started 2026-10-15 13:31 EEST, BEFORE this fix — the running server does NOT contain it. A restart is required to deploy (orchestrator/user decision; not restarted here).

  Still open / handoff: independent clean-room verify WARRANTED — data-loss-relevant (a snapshot is a restore point) and the fixture + suite were written by the fixer. A verifier should test a case the fixture does not cover: a MIX of readable + unreadable at several depths; dedupe across two runs with the unreadable file stable (fingerprint must match -> reuse); and that restore of a partial snapshot does not resurrect the skipped entry. The restore-time consequence (a partial snapshot's restore drops the still-unreadable nested file) is an accepted tradeoff vs the current "no snapshot at all" — flag if it needs its own ticket.

  Symptom of a deeper design flaw? no — the module's stated philosophy already is "skip is fine if recorded, silent-incomplete is the sin"; this extends that from excluded dirs to unreadable entries. Related: BUG-265 (composer-side symptom of the same snapshot-failure error path), BUG-007 (snapshot restore/prune).

### 2026-11-24 — commit-captain (worker)
- **Verification recorded:** dispatch anthropic run d2a22d30-7e0e-41a0-a9d8-8fc870b9903d — VERDICT: BROKEN — Exact commit tree (HEAD+BUG-266 hunks). Restore of a partial snapshot deletes/strands the skipped unreadable entry (data loss); 0644 dir w/ symlink still fails create; deduped partial gives no advisory.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-24 — commit-captain (worker)
- **Note:** Commit attempt 2026-11-24: built the exact commit tree (HEAD 4484080 + BUG-266's hunks only: snapshots.ts, api.js normaliseSnapshot, drawer.js unreadable line, verify-snapshots.ts s4b) in a scratch worktree; gate PASS, verify-snapshots 75/5 (5 = environmental cross-fs cluster). Independent verify run d2a22d30 (anthropic, same-provider) BROKEN with REACHABLE data-loss findings: restore() of a partial snapshot deletes or strands the skipped unreadable entry in the live project (nested file .work/batch8/x.tgz removed with the staging dir; nested unreadable dir stranded under .claude-station-restore-*/old after a raw EACCES with no rollback); a top-level unreadable dir makes every restore roll back; a readable-but-not-searchable (0644) dir holding a symlink still fails create() entirely; a deduped partial snapshot emits no partial advisory. Not a small fix (restore must preserve skipped entries) - NOT committed; working tree untouched.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run mx1azy46-7e40e8ee — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — r2 BROKEN: refused restore at keep limit evicted a snapshot; unreadable file in 0555 dir failed create; nested excluded dir lost on restore (pre-existing, filed BUG-316). r3 fixes the first two (86/5, 5 env). Not re-verified (two-break).. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker
- **two-break: route to design review:** Re-ran the prior BROKEN finding (d2a22d30) on HEAD and it REPRODUCES: committed code (afdb2e3) deleted a live mode-000 nested file on restore, because create() now skips unreadable entries, so the pre-restore undo point no longer holds them while the swapped-out staging dir is removed (H2 data loss, regressed-from: BUG-266 r1). r2: restore refuses (pre-restore-failed) when the undo point is partial; planCopy treats a 0644 (listable, not searchable) dir as unreadable; the partial advisory also fires on a deduped snapshot. IV mx1azy46-7e40e8ee (anthropic, same-provider) BROKEN, 3 reachable findings: (1) the refusal ran after the pre-restore create(), whose prune evicted an older snapshot; (2) an unreadable file in a 0555 dir still failed create() (mirrorDir set the read-only mode before the children were copied); (3) a live nested excluded dir (pkg/node_modules) is destroyed by restore, which is pre-existing (initial release) and filed as BUG-316. The same property (restore never loses data) broke twice via different paths, so two-break STOP: no third IV. r3: the refusal now runs BEFORE the pre-restore create() via a planCopy of the live tree (the post-create check stays as a race backstop that keeps the undo point); the dest dir mode is applied after the children are copied. verify-snapshots 86 passed / 5 failed (the 5 = environmental cross-fs cluster whose /tmp non-reflink precondition is false here; pre-existing). New section 4c: 11 cases; on r2 bytes the keep-limit and 0555 cases FAIL; on HEAD the section dies with ENOENT (the file was deleted). Anti-regressions: verify-feat-176-lane-snapshot (confined) 59/0; verify-running-snapshot and verify-bug-265-advisory-composer fail identically with HEAD's snapshots.ts swapped in (fixture-engine preconditions, environmental). High-stakes data-loss change: a cross-provider verify is owed (OpenAI at 96% weekly).
