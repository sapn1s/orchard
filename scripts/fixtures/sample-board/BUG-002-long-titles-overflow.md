# BUG-002 — Long note titles run out of the card

- **Status:** OPEN
- **Severity:** medium
- **Area:** notes list
- **Verification class:** fix
- **Reported by:** agent, 2026-01-05
- **Files involved:** `src/app.js`

## Symptom

Long note titles run out of the card.

## Root cause

The list is redrawn on every key press.

## Activity log

### 2026-01-07 — agent (triage)

Filed. Happens from about 60 characters.
