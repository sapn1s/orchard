# BUG-001 — The search box loses focus after the first letter

- **Status:** DONE — keeps the box while the list is redrawn
- **Severity:** high
- **Area:** notes list
- **Verification class:** fix
- **Reported by:** agent, 2026-01-05
- **Files involved:** `src/app.js`

## Symptom

The search box loses focus after the first letter.

## Root cause

The list is redrawn on every key press.

## Activity log

### 2026-01-05 — agent (triage)

Filed from a report.

### 2026-01-06 — agent (fix)

Redraws the list only. The new test failed before and passes now.
