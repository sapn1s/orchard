# Board

See `README.md` (append-only tickets; every agent reads the whole ticket + appends).
Owner: 🤖 = subagent in flight · 👤 = needs you · — = queued/unassigned.

## Open

| ID | Title | Owner | Status | Sev |
|----|-------|-------|--------|-----|
| BUG-002 | Long note titles run out of the card | — | OPEN | med |
| BUG-003 | Old notes are listed before new ones | — | OPEN | low |
| BUG-004 | Deleting a note leaves its attachments behind | 🤖 | IN-PROGRESS An agent to pick it up. If we wait: The disk fills up slowly. | high |
| FEAT-001 | Share a note by link | 👤 | BLOCKED — NEEDS A HUMAN DECISION (2 options). Recommended: A — Forgotten links are the larger risk. If we wait: It stays annoying, nothing is lost. | med |
| FEAT-002 | Export all notes as one archive | 👤 | BLOCKED — NEEDS A HUMAN DECISION (2 options). Recommended: A — People export to read notes elsewhere. If we wait: It stays annoying, nothing is lost. | med |
| ARCH-001 | One owner for where notes are stored | — | OPEN An agent to pick it up. If we wait: It stays annoying, nothing is lost. | med |
| DEPLOY-001 | Move the demo to the new server | — | OPEN An agent to pick it up. If we wait: It stays annoying, nothing is lost. | low |

## Done

| ID | Title | Commit |
|----|-------|--------|
| BUG-001 | The search box loses focus after the first letter | (uncommitted) |
| FEAT-003 | Dark theme | (uncommitted) |

## Shipped earlier (pre-tracker)
Nothing yet — this section exists so `scripts/board.mjs` (the drift-guard) can
parse the board; note anything shipped before this board existed here.
