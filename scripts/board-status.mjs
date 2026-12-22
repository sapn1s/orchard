#!/usr/bin/env node
/**
 * board-status.mjs — ground truth for an ORCHESTRATOR that cannot read files.
 *
 * WHY THIS EXISTS (ARCH-018 / the measured failure it fixes)
 * ----------------------------------------------------------
 * An Orchard orchestrator runs under an enforced tool profile that removes
 * `Read`, `Grep` and `git grep`; it can run npm/node/git-status commands and
 * little else. So the one artifact the whole project cites — a ticket's durable
 * record — is the one thing it cannot look at. On 2026-09-23 an orchestrator
 * asserted ARCH-017's review history to the user FOUR times, from three lane
 * reports that gave three contradictory counts ("11 rejections", then "7", then
 * "8"), and relayed each as settled fact. The user could see on their own board
 * that the ticket was marked Done; the orchestrator could not check the ticket
 * at all, and appended a review verdict to a ticket the board presented as
 * closed.
 *
 * This command answers "what is the CURRENT state of ticket X" from the board's
 * own durable record, in a shape compact enough to paste into an orchestrator's
 * context: status / work_state, the INDEX row, whether the file is dirty in the
 * working tree, the last N Activity-log entry HEADERS (dates + one-line
 * summaries, never bodies), any `Verified-by:` lines, and the recorded commit if
 * Done. Zero args prints a whole-board open/needs-you summary. `--json` for
 * machine use.
 *
 * ARCH-010 COMPLIANCE — it does NOT introduce a second ticket parser. Every fact
 * is read through the ONE shared reader: `readTickets` / `readIndex` from
 * board.mjs (which import scripts/lib/ticket-schema.mjs), `classifyLegacyStatus`
 * from ticket-schema.mjs, and the typed verification entries from
 * verification-source.mjs (via readTickets). This
 * file composes their output; it re-derives nothing.
 *
 * Usage:
 *   node scripts/board-status.mjs                 # whole-board summary
 *   node scripts/board-status.mjs ARCH-017        # one ticket
 *   node scripts/board-status.mjs ARCH-017 --json
 *   node scripts/board-status.mjs ARCH-017 --entries=8   # last 8 log headers
 *   [--dir=docs/bugs]
 */

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';

import { readTickets, readIndex } from './board.mjs';
import { resolveBoardDir } from './lib/board-path.mjs';
import { classifyLegacyStatus, TICKET_ID_RE } from './lib/ticket-schema.mjs';
import { readRoundHistory, ESCALATION_ACTIONS } from './round-ceiling.mjs';
// FEAT-215 (advisory display): the closure contract and the contract policy's count over the
// verifier's labels. Read-only; it is shown beside the proof, never folded into it.
import { readContract, policyLine, recordBelongsTo } from './lib/closure-contract.mjs';
import { readReachLog } from './lib/reach-tags.mjs';
import { readTicketFlow } from './lib/ticket-flow.mjs'; // FEAT-215 r13
import { decorrelationLabel } from './lib/verification-source.mjs';

const DEFAULT_ENTRIES = 5;
const STATUS_CELL_MAX = 200; // one-line status header, truncated for pasteability

/** Normalise an id the way the board does: case-insensitive, zero-pad-insensitive. */
function normalizeId(raw) {
  const m = /^(arch|bug|feat|deploy)-0*(\d+)$/i.exec(String(raw ?? '').trim());
  return m ? `${m[1].toUpperCase()}-${m[2]}` : null;
}

/** One line, whitespace collapsed, hard-capped. Never a body — headers only. */
function oneLine(s, max = STATUS_CELL_MAX) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * The Activity-log entry HEADERS, newest first. Anchored to the `## Activity
 * log` section so design-body `### ` sub-headings above it are never counted.
 * Returns the raw heading text (`### 2026-09-23 — …`) trimmed to one line — a
 * date + one-line summary, which is exactly what the header already is. Bodies
 * are never read.
 */
function activityHeaders(text) {
  const lines = String(text ?? '').split('\n');
  const logStart = lines.findIndex((l) => /^##\s+Activity log\b/i.test(l.trim()));
  const from = logStart === -1 ? 0 : logStart + 1;
  const heads = [];
  for (let i = from; i < lines.length; i++) {
    if (/^###\s+/.test(lines[i])) heads.push(oneLine(lines[i], 160));
  }
  return heads.reverse(); // newest first
}

/**
 * The ticket's independent-verification evidence — the TYPED entries from the ONE
 * source (`readTickets` → `ticketVerifications`, BUG-225 r3), one line each. Prose
 * `Verified-by:` lines are not proof and are not listed as if they were.
 */
function verificationLines(t) {
  return t.verification.entries.map((e) => oneLine(
    `${String(e.verdict).toUpperCase()}${e.closure === 'contract' ? ` (CONTRACT PASS: raw ${String(e.raw_verdict).toUpperCase()}, ${Array.isArray(e.deferred) ? e.deferred.length : 0} deferred${t.verification.suspended && !(t.verification.counted ?? []).includes(e) ? '; SUSPENDED: not counted (contract gating off, or the contract was amended since)' : ''})` : ''} — dispatch ${e.provider}${e.model ? `/${e.model}` : ''} run ${e.run_id}` +
    `${e.verdict_on ? ` (${e.verdict_on})` : ''}${e.recorded_by ? ` [${e.recorded_by}]` : ''}` +
    // BUG-307 r4: the decorrelation label, from the one classifier, on every line.
    ` · ${decorrelationLabel(e)}`, 200));
}

/**
 * Is the ticket file dirty in the working tree? Read from git's own porcelain
 * (never a second guess) and decoded into words an orchestrator can act on.
 */
function worktreeState(dir, file) {
  let line;
  try {
    // From the board's own folder: the ticket log may be ignored here, or be its own repository.
    line = execFileSync('git', ['status', '--porcelain', '--ignored', '--', file], { cwd: dir, encoding: 'utf8' });
  } catch (err) {
    return { code: null, label: `unknown (git status failed: ${err?.message ?? err})`, dirty: null };
  }
  if (!line.trim()) return { code: '', label: 'clean (committed, no pending changes)', dirty: false };
  const code = line.slice(0, 2);
  if (code === '!!') return { code, label: 'local file (this ticket log is not kept in git)', dirty: false };
  const x = code[0]; // staged
  const y = code[1]; // unstaged/worktree
  const parts = [];
  if (x === 'A') parts.push('staged add');
  else if (x === 'M') parts.push('staged modification');
  else if (x === 'D') parts.push('staged delete');
  else if (x === 'R') parts.push('staged rename');
  else if (x === '?') parts.push('untracked');
  if (y === 'M') parts.push('unstaged modifications');
  else if (y === 'D') parts.push('unstaged delete');
  const label = `DIRTY (${code.trim() || code}${parts.length ? ' — ' + parts.join(' + ') : ''})`;
  return { code: code.trim(), label, dirty: true };
}

/**
 * FEAT-181 — the automatic surface for the round ceiling. Over-ceiling tickets
 * are read through the ONE canonical round reader (round-ceiling.mjs over the
 * durable cost ledger — never a second count here), then filtered to tickets
 * still LIVE on this board. A closed ticket absorbed its rounds in the past;
 * re-raising it on every status call is the "notification theatre" the
 * cross-provider refutation warned against, so it is dropped. Every raised item
 * keeps its named owner + actionable choices from the reader. Degrades to a
 * NAMED gap (available:false + reason), never an empty success and never a throw
 * that could break board:status — a missing ledger is "unknown", not "none".
 */
function overCeiling(tickets, { ticketId = null } = {}) {
  // FEAT-181 r2: usability (and its reason) is owned by the ONE reader
  // (readRoundHistory) — board-status renders that fact instead of re-deriving it.
  // This also closes the r1 gap where a ledger with zero declared rounds read as a
  // vacuous "none" (code 'no-declared-round' now flows through as a NAMED gap).
  const hist = readRoundHistory({});
  if (!hist.usable) return { available: false, reason: hist.reason, code: hist.code, raised: [] };
  let raised = hist.result.raised.filter((r) => { const t = tickets.get(r.ticket); return t && !t.done; });
  if (ticketId) raised = raised.filter((r) => r.ticket === ticketId);
  return { available: true, minRound: hist.result.minRound, raised };
}

function buildTicketReport(dir, id, entries) {
  const { tickets } = readTickets(dir);
  // Match zero-pad- and case-insensitively (ARCH-17 ≡ ARCH-017) against the real
  // map key, so the id the caller typed need not match the filename's padding.
  let t = tickets.get(id);
  if (!t) for (const cand of tickets.values()) { if (normalizeId(cand.id) === id) { t = cand; break; } }
  if (!t) {
    return { ok: false, id, error: `no ticket file for ${id} in ${dir} (looked for ${id}-*.md)` };
  }
  id = t.id; // canonical id as the board records it
  const indexPath = path.join(dir, 'INDEX.md');
  let idx = null;
  try { idx = readIndex(indexPath); } catch { idx = null; }

  const inOpen = !!idx && idx.openRows.has(id);
  const inDone = !!idx && idx.doneRows.has(id);
  const openRow = inOpen ? idx.openRows.get(id) : null;
  const doneRow = inDone ? idx.doneRows.get(id) : null;

  const cls = classifyLegacyStatus(t.statusRaw);
  const text = fs.readFileSync(path.join(dir, t.file), 'utf8');
  const heads = activityHeaders(text);
  const wt = worktreeState(dir, t.file);
  const oc = overCeiling(tickets, { ticketId: id });
  const ocMe = oc.raised.find((r) => r.ticket === id) ?? null;

  return {
    ok: true,
    id,
    over_ceiling: ocMe
      ? { max_round: ocMe.maxRound, severity: ocMe.severity, owner: ocMe.owner, actions: ocMe.actions, by_phase: ocMe.byPhase }
      : (oc.available ? null : { unavailable: oc.reason }),
    title: t.title,
    file: t.file,
    work_state: t.workState ?? null,
    // FEAT-215 r13: the stored state said verified/done, but its proof was a contract pass that
    // does not count now (gating off / contract amended) — work_state above is the read-time one.
    contract_withdrawn: t.verification?.withdrawn === true,
    done: t.done,
    leading_status_word: cls.token ? String(cls.token).trim() : null,
    status_ambiguous: !!cls.ambiguous,
    ambiguity_reason: cls.ambiguous ? cls.reason : null,
    status_matched: cls.matched,
    status_header: oneLine(t.statusRaw),
    severity: t.severity ?? null,
    // FEAT-215 r14: INDEX.md is a stored cache; while a contract pass does not count now its Done
    // row is stale (board:check flags it) — say so rather than report the ticket placed Done.
    board_placement: inOpen && inDone ? 'BOTH (duplicate)'
      : inDone ? (t.verification?.withdrawn === true ? 'Done row in INDEX.md is STALE (its contract pass does not count now; board:gen moves it to Open)' : 'Done')
      : inOpen ? 'Open' : 'NOT ON BOARD',
    board_owner: openRow ? oneLine(openRow.owner, 8) : null,
    commit: doneRow ? oneLine(doneRow.commit, 40) : null,
    index_status_cell: openRow ? oneLine(openRow.status) : null,
    worktree: wt.label,
    worktree_dirty: wt.dirty,
    verified_by: verificationLines(t),
    verification_source: t.verification.source,
    independently_verified: t.verification.verified,
    last_entries: heads.slice(0, entries),
    total_entries: heads.length,
    contract: contractSummary(dir, id),
    // FEAT-215 r13 (decision a): a branch-flow ticket closes only on a plain verdict.
    branch_flow: (() => { try { return readTicketFlow(dir, id) === 'branch'; } catch { return false; } })(),
  };
}

/**
 * FEAT-215 — the ticket's closure contract and, from the newest verifier run on the ticket that
 * was classified under it, "would block under the contract policy: N; deferred: M". Advisory:
 * `independently_verified` above is the proof; this line is what the labels WOULD do.
 */
export function contractSummary(dir, id, { log = readReachLog() } = {}) {
  const rc = readContract(dir, id);
  if (!rc.contract) return rc.problems.length ? { declared: false, invalid: rc.problems } : null;
  const c = rc.contract;
  const runs = log.records.filter((r) => r.ticket === id && recordBelongsTo(r, dir));
  const classified = runs.filter((r) => r.policy && r.policy.contract_hash === c.hash);
  const last = classified[classified.length - 1] ?? null;
  return {
    declared: true, hash: c.hash, enrolled_at: rc.enrolled_at, words: c.source.words, origin: c.origin,
    acceptance: c.acceptance.length, amendments: rc.history.length,
    runs: runs.length, classified_runs: classified.length,
    latest: last ? { run_id: last.run_id, verdict: last.verdict, would_block: last.policy.would_block, deferred: last.policy.deferred, unclear: last.policy.unclear, line: policyLine(last.policy) } : null,
    deferred_total: classified.reduce((n, r) => n + r.policy.deferred, 0),
  };
}

function printTicketReport(r) {
  if (!r.ok) {
    process.stderr.write(`board:status — ${r.error}\n`);
    return;
  }
  const L = [];
  L.push(`${r.id} — ${r.title ?? '(no title)'}`);
  const doneMark = r.done ? 'done' : 'open';
  let ws = `  work_state:      ${r.work_state ?? '(unclassifiable)'}  [board places in: ${doneMark}]${r.contract_withdrawn ? '  (stored verified; its contract pass does not count now — contract gating off or the contract amended since)' : ''}`;
  if (r.status_ambiguous) {
    ws += `\n  ⚠ AMBIGUOUS:     ${r.ambiguity_reason}`;
    ws += `\n                   → the LEADING word is "${r.leading_status_word}" (open) but the board CLASSIFIES it done. Trust the leading word, not the placement.`;
  } else if (!r.status_matched) {
    ws += `\n  ⚠ UNMAPPABLE:    the Status header has no recognised leading state word; board treats it as OPEN.`;
  }
  L.push(ws);
  L.push(`  ticket Status:   ${r.status_header}`);
  L.push(`  board placement: ${r.board_placement}` +
    (r.commit ? `   commit: ${r.commit}` : '') +
    (r.board_owner ? `   owner: ${r.board_owner}` : '') +
    (r.severity ? `   sev: ${r.severity}` : ''));
  if (r.index_status_cell) L.push(`  INDEX status:    ${r.index_status_cell}`);
  L.push(`  working tree:    ${r.worktree}`);
  L.push(`  Verified-by:     ${r.independently_verified ? 'YES (a standing HOLDS)' : 'NO'}` +
    `  [${r.verified_by.length} typed entr${r.verified_by.length === 1 ? 'y' : 'ies'}, source: ${r.verification_source}]`);
  for (const v of r.verified_by) L.push(`    ${v}`);
  if (r.contract?.declared) {
    const k = r.contract;
    L.push(`  contract:        declared ${String(k.enrolled_at).slice(0, 10)} (enrolled), ${k.acceptance} acceptance item(s), words ${k.words}${k.amendments ? `, amended ${k.amendments}x` : ''}, hash ${k.hash.slice(0, 12)}`);
    L.push(`  contract policy: ${k.latest ? `${k.latest.line} — run ${k.latest.run_id} (raw ${k.latest.verdict}); ${r.branch_flow ? 'branch-flow ticket: it closes only on a plain verdict, never a contract pass (FEAT-215 r13)' : 'it counts as verified only once recorded with board-tool verified --contract-pass (FEAT-215 A)'}` : 'no verifier run classified under this contract yet'}`);
  } else if (r.contract?.invalid) L.push(`  contract:        INVALID file — ${r.contract.invalid.join('; ')}`);
  L.push(`  activity log:     ${r.total_entries} entr${r.total_entries === 1 ? 'y' : 'ies'}; newest ${r.last_entries.length}:`);
  for (const h of r.last_entries) L.push(`    ${h}`);
  if (r.over_ceiling && r.over_ceiling.max_round != null) {
    const oc = r.over_ceiling;
    const phases = Object.entries(oc.by_phase || {}).map(([p, n]) => `${p}:${n}`).join(' ');
    L.push(`  ⚠ ROUND CEILING: [${String(oc.severity).toUpperCase()}] max declared round ${oc.max_round} (by phase ${phases}) — OWNER: ${oc.owner}. DECIDE one of:`);
    for (const a of ESCALATION_ACTIONS) L.push(`      - ${a.label}`);
  } else if (r.over_ceiling && r.over_ceiling.unavailable) {
    L.push(`  round ceiling:   not checked (${r.over_ceiling.unavailable})`);
  }
  process.stdout.write(L.join('\n') + '\n');
}

function buildBoardSummary(dir) {
  const { tickets } = readTickets(dir);
  const indexPath = path.join(dir, 'INDEX.md');
  let idx = null;
  try { idx = readIndex(indexPath); } catch { idx = null; }

  let open = 0, done = 0, needsYou = 0, ambiguous = 0, unmappable = 0, dirty = 0;
  const needsYouIds = [];
  for (const t of tickets.values()) {
    if (t.done) done++; else open++;
    if (t.statusAmbiguous) ambiguous++;
    if (t.statusMatched === false) unmappable++;
    const row = idx && idx.openRows.get(t.id);
    if (row && String(row.owner || '').includes('👤')) { needsYou++; needsYouIds.push(t.id); }
  }
  // Working-tree dirtiness across the board, from git in one call.
  try {
    const out = execFileSync('git', ['status', '--porcelain', '--', '.'], { cwd: dir, encoding: 'utf8' });
    dirty = out.split('\n').filter((l) => /-\d+-.*\.md$/.test(l)).length;
  } catch { dirty = null; }

  const oc = overCeiling(tickets);
  const SEV_RANK = { critical: 3, high: 2, elevated: 1 };
  const overCeilingList = oc.raised
    .map((r) => ({ ticket: r.ticket, max_round: r.maxRound, severity: r.severity, owner: r.owner, actions: r.actions }))
    .sort((a, b) => b.max_round - a.max_round || (SEV_RANK[b.severity] ?? 0) - (SEV_RANK[a.severity] ?? 0) || (a.ticket < b.ticket ? -1 : 1));

  return {
    ok: true,
    dir,
    total: tickets.size,
    open,
    done,
    needs_you: needsYou,
    needs_you_ids: needsYouIds.sort(),
    ambiguous_status: ambiguous,
    unmappable_status: unmappable,
    dirty_ticket_files: dirty,
    // FEAT-181 — live tickets at or over the round ceiling, owned by the
    // orchestrator with an actionable choice. `available:false` is a NAMED gap.
    over_ceiling: {
      available: oc.available,
      reason: oc.available ? null : oc.reason,
      code: oc.available ? null : (oc.code ?? null),
      min_round: oc.minRound ?? null,
      count: overCeilingList.length,
      tickets: overCeilingList,
    },
  };
}

function printBoardSummary(s) {
  const L = [];
  L.push(`board:status — ${s.total} ticket(s) in ${s.dir}`);
  L.push(`  open: ${s.open}    done: ${s.done}    needs-you (👤): ${s.needs_you}`);
  if (s.needs_you_ids.length) L.push(`  awaiting you: ${s.needs_you_ids.join(', ')}`);
  L.push(`  ambiguous-DONE status: ${s.ambiguous_status}    unmappable status: ${s.unmappable_status}    dirty ticket files: ${s.dirty_ticket_files ?? 'unknown'}`);
  const oc = s.over_ceiling;
  if (oc && !oc.available) {
    L.push(`  round ceiling (≥ default): not checked (${oc.reason})`);
  } else if (oc && oc.count === 0) {
    L.push(`  round ceiling (≥ ${oc.min_round}): no LIVE ticket over the ceiling`);
  } else if (oc) {
    L.push(`  ⚠ round ceiling (≥ ${oc.min_round}): ${oc.count} LIVE ticket(s) absorbing too many verify rounds — orchestrator to decide rescope / redesign / stop:`);
    for (const r of oc.tickets) L.push(`      [${String(r.severity).toUpperCase()}] ${r.ticket} — max declared round ${r.max_round}`);
    L.push(`      (run \`npm run board:status -- <ID>\` for the §N question + choices, or \`npm run arch:rounds -- --ledger\`)`);
  }
  L.push(`  (run \`npm run board:status -- <ID>\` for one ticket's full record)`);
  process.stdout.write(L.join('\n') + '\n');
}

function parseArgs(argv) {
  let dir = null;
  let json = false;
  let entries = DEFAULT_ENTRIES;
  let id = null;
  const unknown = [];
  for (const a of argv) {
    let m;
    if ((m = /^--dir=(.*)$/.exec(a))) dir = m[1];
    else if (a === '--json') json = true;
    else if ((m = /^--entries=(\d+)$/.exec(a))) entries = Number(m[1]);
    else if (a.startsWith('--')) unknown.push(a);
    else if (id === null) id = a;
    else unknown.push(a);
  }
  // FEAT-191 — honour ORCHARD_BOARD_TOOL_ROOT so a worktree lane's board status reads MAIN's board,
  // not the throwaway worktree copy (ARCH-010, same root board-tool.mjs uses). Unset → cwd as before.
  const resolvedDir = dir === null ? resolveBoardDir(process.env.ORCHARD_BOARD_TOOL_ROOT || process.cwd()) : path.resolve(dir);
  return { dir: resolvedDir, json, entries, id, unknown };
}

function main() {
  const { dir, json, entries, id, unknown } = parseArgs(process.argv.slice(2));
  if (unknown.length) {
    process.stderr.write(`board:status: unrecognised argument(s): ${unknown.join(' ')}\n`);
    process.stderr.write('usage: node scripts/board-status.mjs [<TICKET-ID>] [--json] [--entries=N] [--dir=docs/bugs]\n');
    process.exit(2);
  }

  if (id === null) {
    const s = buildBoardSummary(dir);
    if (json) process.stdout.write(JSON.stringify(s, null, 2) + '\n');
    else printBoardSummary(s);
    process.exit(0);
  }

  const norm = normalizeId(id);
  if (!norm) {
    process.stderr.write(`board:status: "${id}" is not a ticket id (expected e.g. ARCH-017, BUG-123, FEAT-42).\n`);
    process.exit(2);
  }
  const r = buildTicketReport(dir, norm, entries);
  if (json) {
    process.stdout.write(JSON.stringify(r, null, 2) + '\n');
  } else {
    printTicketReport(r);
  }
  // A ticket that does not exist FAILS loudly — a missing record must never read
  // as an empty success (this command exists because a confident empty answer is
  // exactly the failure that produced it).
  process.exit(r.ok ? 0 : 3);
}

const isMain = process.argv[1] && url.pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) main();

export { buildTicketReport, buildBoardSummary, activityHeaders, verificationLines, normalizeId };
