```orchard-ticket
{
  "id": "BUG-269",
  "type": "bug",
  "title": "onboard ships the private-project token roster (leak-tokens.mjs) into every onboarded repo",
  "summary": "onboard.mjs copies scripts/lib/leak-tokens.mjs (the full private-project roster) to .orchard/lib/leak-tokens.mjs, and .orchard/.gitignore does not exclude it, so a public push of a current-layout onboarded project ships the entire roster in near-plaintext.",
  "impact_if_we_wait": "Any onboarded project pushed to a public remote publishes the operator full private roster; irreversible once pushed.",
  "current_need": "Stop shipping the roster (the BUG-268 preflight defers to the host and no longer needs a local token list), migrate it out of already-onboarded repos, and gitignore it.",
  "severity": "high",
  "area": "onboard / leak-gate",
  "reported": "2026-10-23",
  "reported_by": "worker (BUG-268 fixing r1, adjacent finding P7)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-10-23",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "onboard.mjs no longer copies scripts/lib/leak-tokens.mjs into .orchard/lib/ (removed from ORCHARD_LIB_SOURCES); a fresh onboard git ls-files shows no leak-tokens.mjs.",
    "The onboarded .orchard/leak-gate.mjs tolerates a missing token list: it reports non-authoritative / defers to the host rather than crashing or printing a bare PASS.",
    "Already-onboarded repos carrying .orchard/lib/leak-tokens.mjs have it moved out of the tracked tree on re-onboard, and .orchard/.gitignore excludes it.",
    "must-FAIL: the pre-fix onboard places .orchard/lib/leak-tokens.mjs, so a TREE-mode publish scan of the onboarded tree carries the private roster."
  ],
  "code_refs": [],
  "related": [
    {
      "id": "BUG-268",
      "relation": "depends_on"
    }
  ],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "plan+review",
  "body_slots": {
    "Diagnosis": false,
    "Evidence": false,
    "Implementation notes": false,
    "Verification plan": true,
    "Migration and rollback": false,
    "Risks": true,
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

# (title set by tool) — onboard ships the private-project token roster into every onboarded repo

## Symptom
`onboard.mjs` copies `scripts/lib/leak-tokens.mjs` to `.orchard/lib/leak-tokens.mjs`
in every onboarded project (listed in ORCHARD_LIB_SOURCES as "leak-gate.mjs dep").
That module is the FULL private-project token roster. `.orchard/.gitignore` excludes only
`bugs/.arch/` and `.legacy-backup-*/`, so the roster is a TRACKABLE, committable file in the
target repo. A public push of a current-layout onboarded project ships the entire roster in
near-plaintext: the split-literals in that module only stop it tripping its OWN gate, they do
not make it unreadable, and the pre-push gate tokens are split too, so the gate would not catch
its own roster shipping out.

## Impact if we wait
Any onboarded project pushed to a public remote publishes the operator full private roster
(every registered project / client name). Irreversible once pushed.

## Root cause
The onboarded repo-local leak-gate was assumed to NEED the token list to run as a preflight.
BUG-268 removed that assumption: the onboarded preflight (`.orchard/gate.mjs`) now DEFERS to the
host authoritative read-only `/api/git-shim/leak-check` (which holds the token list host-side),
or declares itself NOT AUTHORITATIVE; it never needs a local copy of the private roster.

## Design (engineer-ready)
1. STOP shipping the roster: remove `scripts/lib/leak-tokens.mjs` from `ORCHARD_LIB_SOURCES` in
   onboard.mjs so new onboards never place it. The onboarded `.orchard/leak-gate.mjs` must then
   tolerate a MISSING token list: guard its `import ... from './lib/leak-tokens.mjs'` so an absent
   module makes the local preflight report "no local token list; host gate authoritative (POST
   /api/git-shim/leak-check)" without a bare PASS, rather than crashing. Pairs with BUG-268 gate.mjs.
2. MIGRATE already-onboarded repos: on the next onboard of a repo still carrying
   `.orchard/lib/leak-tokens.mjs`, MOVE it into `.orchard/.legacy-backup-*/` (the existing
   never-clobber legacy-cleanup move) so it leaves the tracked tree.
3. HARDEN `.orchard/.gitignore` (ORCHARD_GITIGNORE): add `lib/leak-tokens.mjs` as defense-in-depth.
4. Decide whether `.orchard/leak-gate.mjs` should ship at all once the preflight is pure
   host-defer, or ship only as a thin host-defer client (removes the stale-copy class entirely;
   see BUG-268 corrected root cause: the uploader frozen local gate).

## Verification plan
- A scratch onboard: after onboard, `git ls-files` in the target shows NO `leak-tokens.mjs`, and
  a TREE-mode publish gate over the onboarded tree is clean of the roster.
- must-FAIL: the PRE-FIX onboard places `.orchard/lib/leak-tokens.mjs`, so a TREE scan carries it.
- The onboarded preflight with NO local token list reports non-authoritative / defers to the host.

## Risks
- No local detection when the host is unreachable: acceptable, BUG-268 makes the preflight say so
  rather than pass. A repo whose leak-gate.mjs still imports the roster must be resynced/guarded in
  the same change (BUG-268 kept leak-gate.mjs never-clobber precisely to avoid this coupling).

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-23 — worker (BUG-268 fixing r1, adjacent finding P7)
- **Filed:** through the board tool; the record was validated before it was written.
