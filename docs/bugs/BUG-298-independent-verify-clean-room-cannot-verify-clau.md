```orchard-ticket
{
  "id": "BUG-298",
  "type": "bug",
  "title": "independent-verify clean room cannot verify .claude/-resident or dependency-install changes",
  "summary": "The clean-room verifier strips .claude/ and reuses the live node_modules, so a .claude/-resident fix or a dependency bump is graded against bytes the candidate did not actually declare.",
  "impact_if_we_wait": "Every ticket whose fix touches .claude/ or bumps a dependency keeps getting spurious INVALID/BROKEN verdicts and must fall back to an in-process verify lane, weakening the independent-verify safeguard.",
  "current_need": "A decision on scope: fix the .claude/ exclusion and add a clean-room install step, or split into two tickets.",
  "severity": "medium",
  "area": "verify",
  "reported": "2026-11-19",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-19",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A candidate whose fix is only a .claude/ file (e.g. worker.md) is graded by the clean-room verifier reading that file, not INVALID/BROKEN for its absence",
    "A candidate that bumps package.json/lockfile is verified against the dependency version it declares, not whatever is already installed in the live tree"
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

# BUG-298 — independent-verify clean room cannot verify .claude/-resident or dependency-install changes

## Symptom
`scripts/independent-verify.mjs` returns spurious INVALID/BROKEN verdicts for candidates whose fix lives partly outside the files it is willing to carry into the clean room, or whose fix is a dependency bump.

## Repro
1. FEAT-205 and FEAT-206 both changed `.claude/agents/worker.md` as part of their fix. `independent-verify.mjs` strips `.claude/` from the clean room before running the verifier, so the verifier never sees that file and grades a candidate that is missing half the change - both tickets got spurious INVALID/BROKEN verdicts from this path and had to fall back to an in-process verify lane instead.
2. FEAT-206's fix bumps `@anthropic-ai/claude-agent-sdk` 0.3.281 -> 0.3.328 in `package.json`/`package-lock.json`. The clean room runs the verify command against the *live tree's* `node_modules`, which still has 0.3.281 installed, instead of installing the candidate's declared lockfile. The verifier is exercising the old SDK/CLI pair, not the one the candidate actually declares.

## Expected
A clean-room verdict should reflect the candidate's bytes as filed, including:
- any `.claude/`-resident files the fix touches (agent definitions, settings), not just `src/`/`scripts/`;
- declared dependency changes (`package.json`/lockfile), by installing them into the clean room rather than reusing whatever happens to be on disk.

The violated invariant: a clean-room verdict reflects the candidate's bytes, including declared dependencies.

## Context pack (grows - the "where to look", so no agent cold-starts)
- Files/functions in play: `scripts/independent-verify.mjs` (clean-room construction / exclusion list; the install step, if any, before running the verify command).
- Related tickets: FEAT-205 (`docs/bugs/FEAT-205-lane-waits-re-write-the-whole-prompt-cache-every.md`) and FEAT-206 (`docs/bugs/FEAT-206-worker-lanes-grow-to-900k-tokens-without-ever-co.md`) both hit this and both had to fall back to an in-process verify lane because of it.
- Known dependencies / blockers: fixing the dependency-install gap means deciding whether the clean room runs `npm ci`/`npm install` against the candidate's lockfile before verifying, which has its own cost/safety tradeoffs (network access, install time) worth scoping before implementation.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-19 — agent
- **Filed:** through the board tool; the record was validated before it was written.
