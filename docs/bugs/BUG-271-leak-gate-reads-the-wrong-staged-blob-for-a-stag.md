```orchard-ticket
{
  "id": "BUG-271",
  "type": "bug",
  "title": "leak gate reads the wrong staged blob for a stage-selector-shaped path",
  "summary": "The commit-scope leak gate reads each staged blob with git show :<path>. For a file named 0:x.js git parses the leading 0: as a stage selector, so the gate scans stage 0 of x.js instead of the file that is really staged. It scans the wrong bytes and a secret in the oddly-named file can pass unseen.",
  "impact_if_we_wait": "A staged secret in a stage-selector-shaped filename can slip past the gate as a false negative, the one failure the leak gate exists to prevent; it stays latent until someone hits the collision.",
  "current_need": "Implement the object-id read: resolve each path to its blob oid and read that with git cat-file blob, so the scanned bytes always belong to the enumerated path.",
  "severity": "medium",
  "area": "server / leak-gate",
  "reported": "2026-10-24",
  "reported_by": "worker (dispatch, finding)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-10-24",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A scratch repo staging both x.js and 0:x.js with different secret-shaped content has both files scanned as their own bytes.",
    "The reader resolves the blob by object id (ls-files -s / rev-parse) and reads it with git cat-file blob, not git show :<path>.",
    "Must-FAIL proof: the current git show :<path> reader scans x.js twice and misses the secret in 0:x.js."
  ],
  "code_refs": [],
  "related": [],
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

# BUG-271 — leak gate reads the wrong staged blob for a stage-selector-shaped path

## Symptom
The commit-scope leak gate reads each staged blob from the index with `git show :<path>`. Git's revision grammar treats `:<path>` as `:0:<path>`, and a leading `<n>:` as an explicit merge-stage selector. So for a file whose repo-relative path is literally `0:x.js`, the reader builds the argument `:0:x.js`, which git resolves as *stage 0 of `x.js`* — a different file. The gate then scans `x.js`'s bytes while recording the hit (or clean result) against `0:x.js`. If `0:x.js` holds a secret and `x.js` does not, the gate sees no secret and the commit passes: a false negative on the file that is really staged. (If `x.js` is not staged at all, the read throws and the gate fails closed — safe but still wrong; the dangerous case is when both are staged.)

The same selector collision affects any staged path that git's `:` grammar can reinterpret — merge-stage prefixes `1:`/`2:`/`3:` (`1:conflict.js`), and in principle other `:`-prefixed forms.

## Invariant
The bytes the leak gate scans for an enumerated path MUST be the staged content of *that* path, never another object the path string happens to alias through git's revision grammar.

## Repro
1. In a scratch git repo, create two files with different secret-shaped content: `x.js` and a second file named literally `0:x.js`.
2. `git add x.js '0:x.js'` (both at stage 0).
3. The staged scan enumerates `0:x.js` and reads it via `readCommitScopeBlob(repoRoot, '0:x.js', 'staged')` → `git show ':0:x.js'`.
4. Observe: `git show ':0:x.js'` returns the contents of `x.js`, not `0:x.js`. `git show ':x.js'` and `git show ':0:x.js'` return the SAME bytes. The gate scans `x.js` twice; the secret unique to `0:x.js` is never seen.

(Confirmed read path: `scripts/leak-gate.mjs:438` sets `readBuf` to `readCommitScopeBlob(scanRoot, rel, 'staged', …)`; the staged branch of `readCommitScopeBlob` at `scripts/lib/leak-source.mjs:46` is `execFileSync(gitBin, ['show', \`:${relPath}\`], …)`. The `git show :<path>` pattern is also what predates leak-source.mjs — the allowlist read at `scripts/leak-gate.mjs:554` and the client reader `clientWaiverDraft` in `scripts/lib/git-shim.mjs` use the same form; the allowlist read is a fixed filename so it does not collide, but the per-file scan reader and the client reader do.)

## Fix
Read the staged blob by OBJECT ID instead of by the `:<path>` revision string, so git never reparses the path as a stage selector:
1. Get the stage-0 object id for the path from a pathspec-safe enumeration: `git ls-files -s -z -- <path>` (the second field is the oid), or `git rev-parse ":<path>"` with the path properly separated by `--`/escaped. `ls-files -s -z` is preferred because its fields are positional and immune to the `:` reinterpretation, and it already distinguishes stage 0 from a conflicted/unmerged entry.
2. Read the content with `git cat-file blob <oid>`.

Apply the same object-id read in every reader that currently uses `git show :<path>` on an enumerated (caller/tree-derived) path: `readCommitScopeBlob` (staged branch) in `scripts/lib/leak-source.mjs`, and `clientWaiverDraft` in `scripts/lib/git-shim.mjs` (the client must stay byte-identical to the host — ARCH-010/BUG-268 — so both change together or the fingerprint input diverges). Keep fail-closed behaviour on an unreadable/absent blob.

## Proof bar
A scratch repo (built via `npm run confined` / inside a sandbox so scratch git is allowed) that stages BOTH `x.js` and `0:x.js`, each carrying DIFFERENT secret-shaped content, where the gate must scan each file as ITS OWN bytes and catch the secret in each. The must-FAIL anchor is the current `git show :<path>` reader, which scans `x.js` twice and misses the secret unique to `0:x.js`. Cover the merge-stage variants (`1:x.js`) too.

**Symptom of a deeper design flaw?** no — a single under-escaped git revision string in the shared blob reader; the object-id read is the standard safe form.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-24 — worker (dispatch, finding)
- **Filed:** through the board tool; the record was validated before it was written.
