# <ID> — <short title>

- **Status:** OPEN
- **Severity:** low | medium | high
- **Area:** (subsystem)
- **Reported:** <date> by <who>

## Symptom
What the user sees. Verbatim quote if there is one.

## Repro
Exact steps → wrong behavior.

## Expected
What should happen instead.

## Context pack (grows — the "where to look", so no agent cold-starts)
- Files/functions in play: …
- Related tickets: …
- Repro test: `npm run verify:<x>` (add one if none exists)
- Known dependencies / blockers: …

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### <date> — <agent/who>
- **Understood:** …
- **Changed:** files, and the commit sha once committed
- **Verified:** commands + PASS/FAIL lines + screenshot paths
- **Still open / handoff:** if not fully solved, the precise next step and WHY
  (so the next agent does not repeat this)
- **Symptom of a deeper design flaw?** (no / yes → ARCH-### filed) — required
  when you CLOSE the ticket; "yes" costs one ARCH ticket (`TEMPLATE-ARCH.md`),
  silence loses the only structural suspicion anyone had.
