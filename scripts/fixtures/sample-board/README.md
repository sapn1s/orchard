# Bug tracker — accumulating-context tickets

In-repo issue tracking where **each ticket is the issue's durable memory**. The
problem this solves: multi-agent fixing cold-starts every attempt, re-derives
context, and regresses — a bug gets "fixed" three times and stays broken because
each agent lost what the last one learned. Here, context accumulates on the
ticket, so attempt N inherits attempts 1..N-1 and does not repeat their misses.

## The core mechanism: the Activity log is APPEND-ONLY

Every ticket has an `## Activity log (append-only)` section. Every agent that
touches the issue MUST:

1. **Read the whole ticket first** — especially every prior log entry. You
   inherit all prior diagnosis, every approach tried, and why each fell short.
2. **Not repeat a failed approach** the log already records, unless you state
   precisely why it will differ this time.
3. **Append your own dated entry** (never edit or delete a prior one) with:
   what you understood, what you changed (files + commit sha once committed),
   what you **verified** (commands + PASS/FAIL lines + screenshot paths), what
   is still open, and — if not fully solved — a precise **handoff**: "next agent
   should try X because Y." A dead end with a handoff is a valid outcome; a
   silent "done" that wasn't is the failure this whole system exists to prevent.
4. **Run the FULL relevant verify suite**, not just your own new test, before
   claiming a fix — anti-regression. If your change touches a file another
   ticket also touches, run that ticket's test too.
5. **Answer the closing question when you close a ticket**: TEMPLATE.md's
   "**Symptom of a deeper design flaw?** (no / yes → ARCH-### filed)" — one
   line, required, so a structural suspicion is handed forward instead of
   dropped (shared Working Agreement §N).

## Files

- `INDEX.md` — the board.
- `<ID>-<slug>.md` — one ticket. IDs: `BUG-NNN`, `FEAT-NNN`, `DEPLOY-NNN`,
  `ARCH-NNN`.
- `assets/` — screenshots, named `<ID>-*.png`.
- `TEMPLATE.md` — the shape, including the Context pack + Activity log.
- `TEMPLATE-ARCH.md` — an `ARCH-NNN` ticket: the container for a
  **re-architecture decision** (violated invariant, options + trade-offs,
  migration path, proof bar). Symptom framing is forbidden there.
- `.arch/` — derived, git-ignored: the recurrence detector's findings for
  this project's Needs-You rail. Never hand-edited.

## Architecture-review loop (`npm run arch:watch`)
`scripts/arch-watch.mjs` clusters this project's CLOSED tickets by declared
subsystem and raises a needs-human finding when one subsystem has been patched
past the recurrence threshold — the mechanical half of "a symptom fixed 2–3×
means the design is wrong". It NEVER refactors and never files a ticket: it
raises a question on this project's Needs-You rail; a human decides; if the
answer is "redesign", the work lives in an `ARCH-NNN` ticket. Full contract,
thresholds and dismissal mechanics: claude-station's
`docs/ARCHITECTURE-REVIEW.md`.

## Status: OPEN → IN-PROGRESS → VERIFIED → DONE. Also BLOCKED, NOT-A-BUG.

## Hard rules for any agent on a ticket
- NEVER kill/restart a live dev server a running session depends on.
  Verification spawns its own scratch server on a free port; kill by pid,
  never `pkill`.
- Verification is the deliverable, not the code. A check that passes on
  empty/missing input is worse than none.
- Do NOT commit unless explicitly asked. Leave changes in the working tree.
- Edit ONLY your ticket file and the code for your fix. Do **NOT** edit
  `INDEX.md` — the orchestrator owns it and rebuilds it from ticket statuses
  (two agents editing INDEX clobber each other's rows).
- Two agents must not edit the same code file at once — the orchestrator
  serializes same-file tickets.

## Board drift-guard
`npm run board:check` reconciles `INDEX.md` against the ticket files (catches
silently-dropped rows, status/severity drift, orphan rows). `npm run
board:gen` rewrites `INDEX.md` from the ticket files, preserving the
curated Owner/Status-blurb/Commit columns. See `scripts/board.mjs`.

_Scaffolded by `onboard.mjs` (claude-station FEAT-038); this file mirrors the
`tickets` skill's spec._
