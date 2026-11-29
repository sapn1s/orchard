#!/usr/bin/env node
/*
 * BUG-313 r7 — the ONE-WRITER regression check.
 *
 * The property "a device never rolls its permission toggle back to an older
 * record" broke twice because `state.followPerm` (the client's per-session
 * permission state) had multiple writers, and each new ingestion path needed its
 * own rev guard. Round 7 made the property true BY CONSTRUCTION: a single
 * chokepoint `ingestPermRecord(...)` is the only function allowed to assign
 * `state.followPerm`, and it applies a record only when strictly newer by rev.
 *
 * This check FAILS if any code OUTSIDE `ingestPermRecord` assigns `state.followPerm`
 * (or a sub-field of it). That is the regression the ticket asked for: a future edit
 * that re-introduces a bypassing writer trips this suite instead of silently
 * reopening the rollback bug.
 *
 * Static, repo-only, no server. Exit 0 = invariant holds; exit 1 = a bypassing
 * writer exists (or the chokepoint has gone missing).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appPath = path.join(root, 'public', 'app.js');
const src = fs.readFileSync(appPath, 'utf8');
const lines = src.split('\n');

let pass = 0;
let fail = 0;
const note = (ok, msg) => { if (ok) { pass++; console.log(`  ok  ${msg}`); } else { fail++; console.log(`FAIL  ${msg}`); } };

// 1) The chokepoint exists.
const fnStartIdx = lines.findIndex((l) => /^function ingestPermRecord\s*\(/.test(l));
note(fnStartIdx >= 0, 'ingestPermRecord(...) chokepoint is defined');
if (fnStartIdx < 0) { summarize(); process.exit(1); }

// 2) Find the chokepoint's line range by brace matching from its opening brace.
let depth = 0;
let started = false;
let fnEndIdx = -1;
for (let i = fnStartIdx; i < lines.length; i++) {
  for (const ch of lines[i]) {
    if (ch === '{') { depth++; started = true; }
    else if (ch === '}') { depth--; }
  }
  if (started && depth === 0) { fnEndIdx = i; break; }
}
note(fnEndIdx > fnStartIdx, `ingestPermRecord body spans lines ${fnStartIdx + 1}..${fnEndIdx + 1}`);

// 3) Every assignment of state.followPerm (or a sub-field) must be inside that range.
//    Assignment = `state.followPerm =` or `state.followPerm.<field> =`, excluding
//    comparisons (===, ==, !=, <=, >=). Comments are stripped line-wise first so a
//    comment mentioning `state.followPerm =` is not a false positive.
const assignRe = /\bstate\.followPerm(\.[A-Za-z_$][\w$]*)?\s*=(?!=)/;
const offenders = [];
for (let i = 0; i < lines.length; i++) {
  // strip a trailing line comment (best-effort; app.js has no `//` inside strings on these lines)
  const code = lines[i].replace(/\/\/.*$/, '');
  if (!assignRe.test(code)) continue;
  const inside = i >= fnStartIdx && i <= fnEndIdx;
  if (!inside) offenders.push({ line: i + 1, text: lines[i].trim() });
}
note(offenders.length === 0,
  offenders.length === 0
    ? 'state.followPerm is assigned ONLY inside ingestPermRecord'
    : `state.followPerm assigned OUTSIDE the chokepoint at: ${offenders.map((o) => `L${o.line}`).join(', ')}`);
for (const o of offenders) console.log(`        L${o.line}: ${o.text}`);

// 4) The known ingestion points route through the chokepoint (defence against a
//    silent re-wire that drops a caller). Each must call ingestPermRecord.
const callers = ['onPermFact', 'finishPermMode', 'sendPermMode', 'noteFollowPerm', 'openSession'];
function bodyOf(name) {
  const start = lines.findIndex((l) => new RegExp(`\\bfunction ${name}\\s*\\(`).test(l)
    || new RegExp(`\\b${name}\\s*=\\s*(async\\s*)?function`).test(l)
    || new RegExp(`\\basync function ${name}\\s*\\(`).test(l));
  if (start < 0) return null;
  let d = 0, s = false, end = -1;
  for (let i = start; i < lines.length; i++) {
    for (const ch of lines[i]) { if (ch === '{') { d++; s = true; } else if (ch === '}') d--; }
    if (s && d === 0) { end = i; break; }
  }
  return end > start ? lines.slice(start, end + 1).join('\n') : null;
}
for (const c of callers) {
  const body = bodyOf(c);
  note(!!body && /ingestPermRecord\s*\(/.test(body), `${c} routes its perm write through ingestPermRecord`);
}

function summarize() {
  console.log(`\nverify-bug-313-one-writer: ${pass} passed / ${fail} failed`);
}
summarize();
process.exit(fail === 0 ? 0 : 1);
