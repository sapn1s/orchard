```orchard-ticket
{
  "id": "BUG-270",
  "type": "bug",
  "title": "leak-check (and git-shim decide) trust a caller-supplied grantKey — cross-project hit-label oracle",
  "summary": "POST /api/git-shim/leak-check authenticates with the per-HOST shared shim secret, then resolves the repo from the grantKey in the REQUEST BODY. A session for project A (holding shimAuth) can send project B's grantKey and receive B's hit labels + file:line. The endpoint trusts the caller's claim, not its identity.",
  "impact_if_we_wait": "Any same-host session can enumerate another project's credential-hit locations/labels without a grant and without write access; a read-only cross-project disclosure oracle. (BUG-268 r3 removed the fingerprint, closing the guess-VERIFICATION oracle, but the label/location disclosure remains.)",
  "current_need": "Bind the leak-check project to the AUTHENTICATED caller (a per-session secret the host minted, mapped to the session's project), so the endpoint derives the project and a cross-project grantKey is rejected. New registry needed; not contained.",
  "severity": "medium",
  "area": "server / git-shim / leak-gate",
  "reported": "2026-10-24",
  "reported_by": "worker (BUG-268 fixing r3)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-10-24",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A session authenticated as project A cannot obtain project B's leak-check hits by sending B's grantKey; the project is resolved from a per-session host-minted credential.",
    "A body grantKey that disagrees with the authenticated session's project is rejected (fail-closed) or ignored in favour of the derived project.",
    "The same binding is evaluated for /api/git-shim/decide's cross-project path (decide is grant-gated, lower risk, but shares the trust-the-body-grantKey shape).",
    "must-FAIL: against today's build, a cross-project grantKey returns the other project's hits; after the fix it does not."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "BUG-268",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "plan+review",
  "body_slots": {
    "Diagnosis": true,
    "Evidence": false,
    "Implementation notes": false,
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

# cross-project leak-check: the project comes from the caller's claim, not the caller's identity

## Diagnosis
`POST /api/git-shim/leak-check` (src/server/index.ts ~3686) authenticates the caller with `isShimSecretValid(shimAuth)` — the per-HOST secret shared by EVERY session's shim (`getShimSecret`, re-minted per boot, baked into every shim) — and then does `reg.getProject(body.grantKey)` to resolve the repo. `grantKey` is a PROJECT id (shared by all of that project's sessions), supplied in the request body. So authentication proves only "some session on this host", while the project scanned is whatever grantKey the body names. A session launched for project A (which legitimately holds `shimAuth` + its own baked `grantKey=A`) can POST `grantKey=B` and get project B's hit labels + file:line + `waivable` + `source`. No grant is required (leak-check is deliberately grant-less), so this is a pure read-only cross-project disclosure.

BUG-268 r3 (option b) already removed the `line:sha256` fingerprint from the response, which closed the offline guess-VERIFICATION oracle (the fingerprint is now rebuilt client-side from the caller's OWN bytes, which a cross-project caller does not have). What remains is the label/location disclosure.

`/api/git-shim/decide` has the same shape (`sessionProjectId: grantKey` from the body; it even allows `key !== grantKey` cross-repo writes) but is GRANT-gated for the target project, so the exposure is far smaller; fold it into the review rather than treating it as the primary.

## Why it is not contained (investigated under BUG-268 r3)
There is no existing durable per-session credential the endpoint can bind the project to:
- `grantKey` = `config.gitGrantKey` is per-PROJECT, not per-session, and is exactly the value the caller supplies.
- `shimAuth` is one per-HOST secret shared by all shims.
- `gitWindowKey` (BUG-231 `binding`) IS per-session and baked, but the host only learns a `binding -> projectKey` mapping transiently, inside the call-claim store (`git-grant-store.mjs`: `binding -> Map(toolUseId -> {projectKey})`), created by the PreToolUse hook when a git-WRITE Bash tool call opens a decision window. A leak-check call runs outside any such window, so there is usually no open call-claim to consult.
- The branch-binding store is keyed by sessionLabel but only exists in branch mode.

So binding requires NEW machinery, hence a separate ticket.

## Proposed design (engineer-ready)
1. At session launch (`claude-runtime.ts`, alongside `gitWindowKey`), mint a per-session random `leakCheckKey` (or reuse `gitWindowKey`/the session id) and register it host-side in a durable in-memory map `sessionSecret -> { projectKey, sessionId }` for the life of the session (cleared on session end, like the window). The registry owner is the host; the agent never writes it.
2. Bake `leakCheckKey` into the `orchard-leak-check` helper source the SAME way grantKey/shimAuth are baked (git-shim.mjs `leakCheckSource`), and send it in the POST body.
3. The endpoint resolves the project from `registry[leakCheckKey].projectKey` (fail-closed if the key is unknown/expired). A body `grantKey` is either dropped entirely or accepted only if it EQUALS the derived project (else 403). Keep `isShimSecretValid(shimAuth)` as the first gate.
4. Evaluate the same derivation for `decide`'s `sessionProjectId` (keep its grant gate; this only removes the body's say over WHICH project's identity it runs as).

Alternatives considered: (a) sign the grantKey at launch with a per-session key (equivalent machinery); (b) require an open call-claim window for the project (breaks the grant-less "confirm my fix on demand" use-case). Prefer the session-secret registry.

## Verification plan
- must-FAIL: a mini-host mirroring the route with the FIXED grantKey->path map replaced by the registry; a helper baked for project A sending `grantKey=B` must be refused after the fix and (as the must-FAIL baseline) succeed before it.
- Anti-regression: BUG-268 leak-check + client suites, FEAT-135 git-shim, the decide-path suites.
- High-stakes (cross-project disclosure): independent clean-room verify.

## Activity log (APPEND-ONLY)
