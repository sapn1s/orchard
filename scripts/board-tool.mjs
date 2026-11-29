#!/usr/bin/env node
/**
 * board-tool.mjs — the board as a TOOL: query it, file a ticket, update a row,
 * and commit the result. FEAT-097.
 *
 * WHY THIS EXISTS. `docs/analysis/orchestrator-surface-retroactive-2026-08-20.md`
 * counted what an orchestrator session actually reached for over three days of
 * orchestrator-role work. The refusals under a dispatch-only profile were not a
 * long tail of ad-hoc shell: 63% of refused Bash calls were board and ticket
 * content, 25% were `board:gen`/`board:check`, 20% were `git add`/`commit`, and
 * 15 of the 22 refused Writes/Edits were ticket files and `INDEX.md`. One tool
 * that does all four verbs makes that cluster VANISH rather than relocate —
 * which is why `commit` is in scope. Without it, denying the shell does not
 * restrict the orchestrator, it makes the orchestrator non-compliant with its
 * own commit discipline.
 *
 * WHY IT ALSO RETIRES A DEFECT CLASS. `INDEX.md` has been maintained all day
 * with in-place `python3 - <<'PY'` heredocs. BUG-123 (a curated Status cell
 * flattened to four characters), BUG-127, BUG-128 and BUG-133 (an index rebuilt
 * from a partial set) are all failures of that mechanism. Nothing here edits
 * `INDEX.md` by string surgery: every row change goes through `genBoard()`,
 * which is the code that knows which columns are curated and preserves them by
 * id, and the one cell that exists nowhere else (Open.Owner) is written by
 * `setBoardOwner` in src/server/tickets.ts — one writer, not two.
 *
 * REUSE, NOT REIMPLEMENTATION. This file is orchestration and a CLI. Every rule
 * it applies is owned elsewhere and imported:
 *
 *   · what a valid ticket is        → `validateTicket`   (lib/ticket-schema.mjs)
 *   · how a record is serialized    → `formatTicket`     (lib/ticket-schema.mjs)
 *   · how a ticket file is read     → `parseTicket` / `extractTicketBlock`
 *   · which sections a body has     → `deriveBodySlots`  (lib/ticket-schema.mjs)
 *   · what a legacy Status word means → `classifyLegacyStatus`
 *   · what the board rows should be → `genBoard` / `checkBoard`   (board.mjs)
 *   · listing, search, id allocation, appending, the Owner cell, the freshness
 *     gate                          → src/server/tickets.ts
 *   · what must pass before a commit → scripts/gate.mjs, by its EXIT STATUS
 *
 * The one rule that had to move so it could be shared is `deriveBodySlots`: the
 * migration composed records and now so does this, and one loop in two files is
 * how two writers come to disagree. It moved INTO the schema module and
 * `migrate-tickets.mjs` calls it there. Nothing else is duplicated; if something
 * has to be, that is a finding to report, not a copy to make.
 *
 * SAFE FROM A RESTRICTED PROFILE. The interface takes no shell command and no
 * path — ever. Arguments are a verb, ticket ids (checked against the schema's own
 * id pattern), enum values (checked against the schema's own enums), free text
 * that is only ever written into a ticket field, and a commit message. Every path
 * it touches is derived internally from the board directory; a caller cannot name
 * one, cannot escape `docs/bugs/`, and cannot stage a file outside it.
 * `--ids` is REQUIRED on `commit`, so the tool has no "commit whatever is dirty"
 * mode at all — the `git add -A` hazard that swept BUG-004's uncommitted code
 * into an unrelated commit cannot be expressed here.
 *
 * REFUSALS RETURN A REASON, NOT A DIAGNOSIS. A ticket that fails `validateTicket`
 * is not written and the violations come back as data. A commit whose gate is red
 * does not happen and the gate's own failing lines come back as data. Nothing is
 * summarised into prose for the caller to re-interpret.
 *
 * USAGE (all output is JSON on stdout; exit 0 = ok, 1 = refused/failed, 2 = usage)
 * Values may be given as `--flag=value` or `--flag value`.
 *
 *   node scripts/board-tool.mjs query   [--id=BUG-133] [--state=open,blocked]
 *                                       [--section=open|done] [--owner=you|agent|unassigned]
 *                                       [--type=bug|feature|architecture|deploy]
 *                                       [--severity=low|medium|high] [--text=…]
 *                                       [--limit=50] [--include-body]
 *   node scripts/board-tool.mjs check
 *   node scripts/board-tool.mjs reconcile
 *   node scripts/board-tool.mjs file    --json='{"type":"bug","title":…,"body":"…"}'
 *   node scripts/board-tool.mjs update  --id=BUG-133 [--work-state=…] [--severity=…]
 *                                       [--owner=…] [--human-action=…] [--current-need=…]
 *                                       [--status-line='FIXED — …']   (legacy tickets)
 *                                       [--log='what happened'] [--log-author=…] [--log-label=…]
 *                                       [--rev=<token>]
 *   node scripts/board-tool.mjs verified --id=BUG-133 --provider=anthropic
 *                                       [--model=claude-opus-5] --run=<dispatch run id>
 *                                       --verdict=HOLDS|BROKEN|INVALID [--note='…']
 *                                       [--work-state=…] [--author='verify lane'] [--rev=<token>]
 *                                       (writes a TYPED entry — BUG-225 r3; prose is not proof)
 *   node scripts/board-tool.mjs decide  --id=FEAT-164 --question='Which …?'
 *                                       --option='A=label | what changes | gains | costs | why not obvious'
 *                                       --option='B=…' [--option=…] [--recommend=A --why='…']
 *                                       [--replace] [--work-state=blocked] [--author='worker (fixing r2)'] [--rev=<token>]
 *                                       --decider=<hard stop> --consequence='…'   (BUG-259: required)
 *                                       (a fork that needs the user — FEAT-166; never Activity-log prose)
 *   node scripts/board-tool.mjs own     --id=FEAT-087 --basis=recommendation|judgement|criteria|settled|verify-owed
 *                                       [--chose=A] [--ref=sc:1|BUG-240] --why='…' --author='worker (…)'
 *                                       [--next='the work it implies'] [--handoff='what stays the user's'] [--rev=<token>]
 *                                       (BUG-259: an agent's OWN decision, recorded as the agent's; the user can reopen it)
 *   node scripts/board-tool.mjs adopt   --id=FEAT-182 --delegation=<id the user recorded>
 *                                       --author='worker (…)' [--option=A] [--note='…']
 *                                       (FEAT-184: adopt the RECOMMENDATION under a user's recorded
 *                                       delegation, through the server; never a user answer)
 *   node scripts/board-tool.mjs chat-answer --id=FEAT-215 --session=<session id> --message=<uuid> --quote='215 a'
 *                                       (FEAT-218: the USER's answer stated in chat, by reference; the
 *                                       server checks its own ledger of what the user submitted)
 *   node scripts/board-tool.mjs contract --id=FEAT-215 --user-words='<verbatim quote>' [--user-words=…]
 *                                       [--acceptance='<the user's own test, verbatim>'] [--derived-acceptance='<observable test>']
 *                                       [--threat-model=careless-agent|adversarial] [--session=<user session id>]
 *                                       [--origin=user|agent] --author='orchestrator' [--amend --why='…']
 *                                       (FEAT-215, ADVISORY: the closure contract; display + measurement only)
 *   node scripts/board-tool.mjs commit  --ids=BUG-133,FEAT-097 --message='…'
 *
 * The board directory is this repo's own `docs/bugs/`. `ORCHARD_BOARD_TOOL_ROOT`
 * re-points it and exists FOR THE TEST SUITE, which drives every verb against a
 * scratch copy of the real board in a scratch git repo. It is not a hole in the
 * profile property: setting an environment variable requires a shell, which is
 * the thing the profile denies, and the allowlisted invocation is a fixed argv.
 */

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

import {
  TICKET_TYPES, WORK_STATES, SEVERITIES, HUMAN_ACTIONS, OWNERS, TICKET_ID_RE,
  parseTicket, validateTicket, formatTicket, extractTicketBlock, deriveBodySlots,
  classifyLegacyStatus, statusIssue, typeFromId, VERDICTS,
} from './lib/ticket-schema.mjs';
import { genBoard, checkBoard, decisionShapeFails, reachabilityFails } from './board.mjs';
import * as VS from './lib/verification-source.mjs';
import { warnIfLaneWorkLost } from './lib/lane-snapshot.mjs';
// FEAT-106 — resolve the board dir (docs/bugs legacy / .orchard/bugs flat) for
// whatever root the tool is pointed at; ORCHARD_BOARD_TOOL_ROOT semantics are
// unchanged (it still names the host, the resolver just finds the board under it).
import { resolveBoardDir, resolveBoardRoot } from './lib/board-path.mjs';
// FEAT-184 — the shared per-ticket write lock (the server's answer/adopt writers take it too).
import { withTicketLock, READS_AS_USER } from './lib/delegation-source.mjs';
// BUG-259 — the ONE closed hard-stop list and verdict, shared with the turn-end ask check.
import { deciderOf, hardStopDefect, HARD_STOPS } from './lib/format-metrics.mjs';
import { ownRefusal, ownRecord, withdrawRefusal, withdrawRecord } from './lib/owned-decision.mjs';
import { activityHeadings } from './lib/answer-source.mjs';
// FEAT-215 (advisory) — the closure contract's one writer lives here; its one reader is the lib.
import * as CC from './lib/closure-contract.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, '..');

/** 👤 / 🤖 — the two glyphs the Needs-You rail reads out of the Owner cell. */
const NEEDS_YOU = '\u{1F464}';
const IN_FLIGHT = '\u{1F916}';

const TODAY = () => new Date().toISOString().slice(0, 10);

/* ────────────────────────────────────────────────────────── the ticket API */

/**
 * src/server/tickets.ts, loaded lazily and by name. It is the existing owner of
 * listing, search, id allocation, the append-only writer, the freshness gate and
 * the Owner cell; this tool adds no second implementation of any of them.
 *
 * Dynamic, like board.mjs's own ride-alongs, so the failure when it is absent is
 * a sentence rather than a stack trace.
 */
let TICKETS = null;
async function ticketsApi() {
  if (TICKETS) return TICKETS;
  const mod = path.resolve(DEFAULT_ROOT, 'src', 'server', 'tickets.ts');
  if (!fs.existsSync(mod)) {
    throw new Refusal('no-ticket-api', `src/server/tickets.ts is not present at ${path.relative(DEFAULT_ROOT, mod)} — this tool is Orchard's, not a copied board tool`);
  }
  TICKETS = await import(url.pathToFileURL(mod).href);
  return TICKETS;
}

/**
 * The private-token detector, loaded lazily and by name — the SAME token list
 * the commit-time leak-gate uses (scripts/lib/leak-tokens.mjs), never a second
 * matcher. This is the authoring-time half of the defence: a ticket carrying a
 * home path, username or private project name is REFUSED before it is written,
 * so the leak never reaches a public-bound file (this board is public; a leaked
 * path is an exposure the moment it is pushed, and the recovery is a history
 * rewrite — BUG-155, BUG-156). Detection at commit already worked; what was
 * missing was a stop at the moment of writing.
 *
 * FAIL CLOSED: if the detector module is absent this REFUSES the write rather
 * than writing unscanned. board-tool.mjs runs only in Orchard's own tree, where
 * the module is always present; a missing one means a broken checkout, not a
 * reason to ship a ticket past no guard.
 */
let LEAK = null;
async function leakScanner() {
  if (LEAK) return LEAK;
  const mod = path.resolve(HERE, 'lib', 'leak-tokens.mjs');
  if (!fs.existsSync(mod)) {
    throw new Refusal('no-leak-detector', `scripts/lib/leak-tokens.mjs is not present at ${path.relative(DEFAULT_ROOT, mod)} — refusing to write a ticket that was never scanned for private tokens`);
  }
  LEAK = await import(url.pathToFileURL(mod).href);
  return LEAK;
}

/**
 * Refuse a ticket write whose content carries a private token. `fields` is a
 * list of `{ label, text }` — only the free text the caller is INTRODUCING, so
 * a pre-existing leak in an untouched body never blocks an unrelated update.
 * The offending line + token class come back as data (the gate's own shape), so
 * the author can redact — path → `~`, private project → a neutral description —
 * and retry. Legitimate discussion of a token SHAPE does not trip this: the
 * detector matches literal values, and the convention (used by leak-tokens.mjs
 * on itself) is to describe the shape or split the literal, never paste it —
 * exactly what the commit-time gate already requires, moved one step earlier.
 */
async function assertNoLeak(fields, where) {
  const { findLeaks } = await leakScanner();
  const hits = [];
  for (const { label, text } of fields) {
    if (!text) continue;
    for (const h of findLeaks(text)) {
      const at = h.lineNo > 1 ? `${label} (line ${h.lineNo})` : label;
      hits.push(`${at}: [${h.token}] ${h.line.trim().slice(0, 160)}`);
    }
  }
  if (hits.length) {
    throw new Refusal(
      'private-token-leak',
      `${where}: ${hits.length} private-token hit(s) — this board is public, so nothing was written. Redact home paths to \`~\`, name private projects neutrally, keep the facts, and retry.`,
      hits,
    );
  }
}

/** A refusal the caller should READ, not a crash. Carries a machine code. */
class Refusal extends Error {
  constructor(code, message, detail = []) {
    super(message);
    this.code = code;
    this.detail = Array.isArray(detail) ? detail : [detail];
  }
}

/* ─────────────────────────────────────────────────────────── argument shapes */

/**
 * `--flag=value` only. An argument this tool does not understand is REJECTED
 * rather than ignored — board.mjs learned that the hard way: it used to accept a
 * bare path, silently check `docs/bugs` instead, and print `OK — no drift` about
 * a board the caller never asked about.
 */
/**
 * Flags that take no value. Every other flag also accepts the space-separated
 * form `--flag value` (FEAT-166): docs/CONVENTIONS.md has long shown
 * `verified --id BUG-123 --provider anthropic …`, and lanes type it that way, but
 * the parser only knew `--flag=value` and refused the documented line. A token
 * that follows a value-taking flag and does not itself start with `--` is that
 * flag's value; anything that was valid before parses exactly as before.
 */
const BOOLEAN_FLAGS = new Set(['include-body', 'replace', 'same-provider', 'contract-pass']);

function parseArgs(argv) {
  const verb = argv[0] ?? '';
  const flags = new Map();
  const unknown = [];
  // Flags given more than once (last value wins in the Map). A verb whose
  // meaning a repeat could silently flip — `verified --verdict=BROKEN
  // --verdict=HOLDS` — refuses them (BUG-225 r3 verify). `flags.all` keeps EVERY
  // value in order, for the one flag that is repeatable by design
  // (`decide --option`).
  flags.repeated = [];
  flags.all = new Map();
  const rest = argv.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const m = /^--([a-z0-9][a-z0-9-]*)(?:=([\s\S]*))?$/.exec(a);
    if (!m) { unknown.push(a); continue; }
    let value = m[2];
    if (value === undefined && !BOOLEAN_FLAGS.has(m[1]) && i + 1 < rest.length && !rest[i + 1].startsWith('--')) {
      value = rest[++i];
    }
    if (flags.has(m[1])) flags.repeated.push(m[1]);
    const v = value === undefined ? 'true' : value;
    flags.set(m[1], v);
    if (!flags.all.has(m[1])) flags.all.set(m[1], []);
    flags.all.get(m[1]).push(v);
  }
  return { verb, flags, unknown };
}

function assertKnownFlags(flags, allowed, verb) {
  const bad = [...flags.keys()].filter((k) => !allowed.includes(k));
  if (bad.length) {
    throw new Refusal(
      'unknown-flag',
      `${verb}: unrecognised flag(s): ${bad.map((b) => `--${b}`).join(' ')}`,
      [`${verb} accepts: ${allowed.map((a) => `--${a}`).join(' ')}`],
    );
  }
}

/** A ticket id, or a refusal naming what one looks like. No path can be one. */
function assertId(raw, where = 'id') {
  const id = String(raw ?? '').trim().toUpperCase();
  if (!TICKET_ID_RE.test(id)) {
    throw new Refusal('bad-id', `${where} ${JSON.stringify(raw)} is not a ticket id (expected ${TICKET_ID_RE.source})`);
  }
  return id;
}

function assertEnum(value, set, where) {
  const v = String(value ?? '').trim();
  if (!set.includes(v)) {
    throw new Refusal('bad-value', `${where} is ${JSON.stringify(value)} — must be one of ${set.join(' | ')}`);
  }
  return v;
}

function csv(raw) {
  return String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/* ─────────────────────────────────────────────────────────────────── reading */

function boardDirOf(root) {
  return resolveBoardDir(root);
}

/** Repo-relative, always. An absolute home path in output is a leak-gate hit. */
function rel(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

/** The Owner CELL (a glyph) as the record's own vocabulary. '' ⇒ no Open row. */
function ownerOfCell(cell) {
  const c = String(cell ?? '');
  if (c.includes(NEEDS_YOU)) return 'you';
  if (c.includes(IN_FLIGHT)) return 'agent';
  return c.trim() ? 'unassigned' : null;
}

/** The stable public shape of one ticket. Fields, not prose. */
function publicTicket(root, t) {
  return {
    id: t.id,
    type: typeFromId(t.id),
    title: t.title,
    section: t.section,
    work_state: t.workState,
    done: t.section === 'done',
    owner: ownerOfCell(t.owner),
    severity: t.sev || null,
    area: t.area || null,
    status: t.status,
    board_status: t.boardStatus,
    updated: t.lastActivity,
    file: rel(root, t.file),
    rev: t.rev,
    // The loud channel rides along, exactly as it does for every other consumer:
    // a ticket whose state could not be read must never be reported as if it was.
    status_error: t.statusError,
    status_warning: t.statusWarning,
  };
}

/* ───────────────────────────────────────────────────────────────────── query */

const QUERY_FLAGS = ['id', 'ids', 'state', 'section', 'owner', 'type', 'severity', 'text', 'limit', 'include-body'];

async function verbQuery(root, flags) {
  assertKnownFlags(flags, QUERY_FLAGS, 'query');
  const { listTickets, searchTickets, readTicket } = await ticketsApi();

  const text = flags.get('text');
  const base = text ? searchTickets(root, text).hits : listTickets(root).tickets;

  const ids = [...csv(flags.get('id') ?? ''), ...csv(flags.get('ids') ?? '')].map((i) => assertId(i));
  const states = csv(flags.get('state') ?? '').map((s) => assertEnum(s, WORK_STATES, '--state'));
  const section = flags.has('section') ? assertEnum(flags.get('section'), ['open', 'done'], '--section') : null;
  const owner = flags.has('owner') ? assertEnum(flags.get('owner'), OWNERS, '--owner') : null;
  const type = flags.has('type') ? assertEnum(flags.get('type'), TICKET_TYPES, '--type') : null;
  const severity = flags.has('severity') ? assertEnum(flags.get('severity'), ['low', 'medium', 'high', 'med'], '--severity') : null;

  let hits = base.filter((t) => {
    if (ids.length && !ids.includes(t.id)) return false;
    if (states.length && !states.includes(t.workState)) return false;
    if (section && t.section !== section) return false;
    if (owner && ownerOfCell(t.owner) !== owner) return false;
    if (type && typeFromId(t.id) !== type) return false;
    // The board writes `med`, the record writes `medium`; compare on the prefix
    // rather than teaching this file a third severity vocabulary.
    if (severity && !String(t.sev || '').toLowerCase().startsWith(severity.slice(0, 3))) return false;
    return true;
  });

  const total = hits.length;
  const limit = flags.has('limit') ? Math.max(1, Math.min(500, Number(flags.get('limit')) || 50)) : 50;
  hits = hits.slice(0, limit);

  const includeBody = flags.get('include-body') === 'true';
  const tickets = hits.map((t) => {
    const out = publicTicket(root, t);
    if (text) {
      out.match_count = t.matchCount;
      out.matched_in = Object.entries(t.where).filter(([, v]) => v).map(([k]) => k);
      out.matches = t.matches;
    }
    if (includeBody) {
      const detail = readTicket(root, t.id);
      const parsed = parseTicket(detail.markdown, { file: path.basename(detail.file), mode: 'auto', boardDir: path.dirname(detail.file) });
      out.format = parsed.format;
      // FEAT-215 r14: the record's work_state is the READ-TIME one (the chokepoint's summary); when a
      // contract pass does not count now, what the file stores is named beside it, never instead.
      out.record = parsed.format === 'block'
        ? (parsed.summary.contractWithdrawn ? { ...parsed.record, work_state: parsed.summary.work_state, stored_work_state: parsed.summary.storedWorkState } : parsed.record)
        : null;
      // The file's bytes, verbatim (what `cat` shows): stored state, not a read of it.
      out.markdown = detail.markdown;
    }
    return out;
  });

  return { verb: 'query', total, returned: tickets.length, truncated: total > tickets.length, tickets };
}

/* ──────────────────────────────────────────────────────────── check/reconcile */

/**
 * The board's health, as `npm run board:check` computes it: the drift check PLUS
 * both ride-alongs. Running only `checkBoard` here would let this tool call a
 * board clean that the project's own command calls broken — and then commit it.
 * (`docs:fresh` is deliberately left out: it is advisory about guide docs, not
 * about the board, and it never fails board:check's own exit either.)
 */
/**
 * @param {{ warns?: 'full' | 'summary' }} [opts]
 *   `summary` returns a COUNT instead of the list. Used by `file` and `update`,
 *   whose answer is "did my write land". The board currently carries ~87
 *   standing advisory warnings, none of which are about the ticket just
 *   written; printing all of them pushed the one line the caller needs —
 *   `"ok": true` — off the top of the output, and a result nobody can find is
 *   a result nobody reads. FAILS are never summarised: they are few, they are
 *   blocking, and they are the reason to look.
 */
async function boardReport(root, opts = {}) {
  const dir = boardDirOf(root);
  const r = checkBoard(dir);
  const fails = [...r.fails, ...(await reachabilityFails(dir)), ...(await decisionShapeFails(dir))];
  const base = { ticket_count: r.ticketCount, clean: fails.length === 0, fails };
  if (opts.warns === 'summary') {
    return {
      ...base,
      warn_count: r.warns.length,
      warns_note: r.warns.length
        ? `${r.warns.length} standing advisory warning(s) on the board, not necessarily about this ticket — run \`npm run board:tool check\` to read them`
        : null,
    };
  }
  return { ...base, warns: r.warns };
}

async function verbCheck(root, flags) {
  assertKnownFlags(flags, [], 'check');
  return { verb: 'check', board: await boardReport(root) };
}

async function verbReconcile(root, flags) {
  assertKnownFlags(flags, [], 'reconcile');
  const dir = boardDirOf(root);
  const before = fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8');
  genBoard(dir);
  const after = fs.readFileSync(path.join(dir, 'INDEX.md'), 'utf8');
  return { verb: 'reconcile', index_changed: before !== after, board: await boardReport(root) };
}

/* ──────────────────────────────────────────────────────────────────── filing */

const FILE_FLAGS = ['json'];

/**
 * The keys this tool fills in when the caller does not, and the reason each one
 * is safe to fill: it is mechanical (an id, today's date), or it is the explicit
 * empty (the schema's rule is that absence is stated, never omitted).
 *
 * NOTHING ELSE IS DEFAULTED. A missing `severity`, `summary`, `impact_if_we_wait`
 * or `current_need` is refused by `validateTicket` with its own words. Guessing a
 * severity would be inventing a claim, and the whole point of the schema is that
 * the record says what somebody actually asserted.
 */
function fillDefaults(record, { id, body }) {
  const out = { ...record };
  const defaulted = [];
  const put = (k, v) => { if (out[k] === undefined) { out[k] = v; defaulted.push(k); } };
  out.id = id;
  put('type', typeFromId(id));
  put('reported', TODAY());
  put('updated', TODAY());
  put('reported_by', 'agent');
  put('owner', 'unassigned');
  put('work_state', 'open');
  put('human_action', 'none');
  put('decision', null);
  put('decision_history', []);
  put('code_refs', []);
  put('related', []);
  put('recurrence_evidence', []);
  put('verification', []);
  // Derived from the body by the schema's own rule, never asserted by a caller —
  // so `body_slots` cannot claim an Activity log the file does not have.
  out.body_slots = deriveBodySlots(body);
  const src = out.source && typeof out.source === 'object' && !Array.isArray(out.source) ? out.source : {};
  out.source = {
    archived_path: src.archived_path ?? null,
    sha256: src.sha256 ?? null,
    original_title: src.original_title ?? null,
    migrated_on: src.migrated_on ?? null,
    migrated_by: src.migrated_by ?? null,
    confirmation: src.confirmation ?? 'Authored directly in the record format through scripts/board-tool.mjs. There is no legacy original.',
    dropped: Array.isArray(src.dropped) ? src.dropped : [],
  };
  delete out.body;
  return { record: out, defaulted };
}

/**
 * The body a filed ticket gets. The caller's markdown is kept verbatim; the H1
 * and an Activity log are added only when they are absent, because a ticket
 * without an append-only log is not a ticket on this board (docs/bugs/README.md)
 * and a placeholder entry in one is a lie waiting to be inherited.
 */
function composeBody(id, title, raw, author) {
  const given = String(raw ?? '').replace(/\r\n/g, '\n').trim();
  const parts = [];
  if (!/^#\s/.test(given)) parts.push(`# ${id} — ${title}`);
  if (given) parts.push(given);
  let body = `\n${parts.join('\n\n')}\n`;
  if (!/^## Activity log\b/m.test(body)) {
    body += '\n## Activity log (APPEND-ONLY — never edit or delete a prior entry)\n\n'
      + `### ${TODAY()} — ${author}\n`
      + '- **Filed:** through the board tool; the record was validated before it was written.\n';
  }
  return body;
}

async function verbFile(root, flags) {
  assertKnownFlags(flags, FILE_FLAGS, 'file');
  if (!flags.has('json')) throw new Refusal('missing-arg', 'file: --json=<the ticket record, as JSON> is required');
  let input;
  try {
    input = JSON.parse(flags.get('json'));
  } catch (err) {
    throw new Refusal('bad-json', `file: --json is not valid JSON — ${err.message}`);
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Refusal('bad-json', 'file: --json must be a JSON object (the ticket record)');
  }

  const { nextTicketId, slugify, currentRev } = await ticketsApi();
  const type = input.type ?? (input.id ? typeFromId(input.id) : null);
  if (!TICKET_TYPES.includes(type)) {
    throw new Refusal('bad-value', `file: "type" is ${JSON.stringify(input.type)} — must be one of ${TICKET_TYPES.join(' | ')}`);
  }
  const prefix = { bug: 'BUG', feature: 'FEAT', architecture: 'ARCH', deploy: 'DEPLOY' }[type];
  // The id is ALLOCATED, never accepted: two agents filing at once must not be
  // able to agree on a number, and a caller-chosen id is how BUG-133/BUG-134
  // collided in the first place.
  const id = nextTicketId(root, prefix);
  const title = String(input.title ?? '').trim();

  const body = composeBody(id, title || id, input.body, input.reported_by ?? 'agent');
  const { record, defaulted } = fillDefaults(input, { id, body });

  const dir = boardDirOf(root);
  const file = path.join(dir, `${id}-${slugify(title || id)}.md`);
  const base = path.basename(file);

  // THE REFUSAL. Validated BEFORE anything is written, against the one validator,
  // and the violations are returned as data — not a diagnosis to interpret.
  const v = validateTicket(record, { file: base });
  if (!v.ok) {
    throw new Refusal('invalid-ticket', `file: the record fails validateTicket (${v.violations.length} violation(s)) — nothing was written`, v.violations);
  }
  if (fs.existsSync(file)) throw new Refusal('exists', `file: refusing to overwrite ${rel(root, file)}`);

  // THE LEAK REFUSAL. Scan the FULLY-rendered ticket (every byte headed for this
  // public-bound file) against the shared leak-gate token list, before the write.
  const content = formatTicket(record, body);
  await assertNoLeak([{ label: `${base} content`, text: content }], `file ${id}`);
  fs.writeFileSync(file, content, { flag: 'wx' });

  // The row is PLACED by the board tool, which is the code that knows which
  // columns are curated. No string surgery on INDEX.md happens anywhere here.
  genBoard(dir);
  const board = await boardReport(root, { warns: 'summary' });
  const row = indexRowOf(root, id);
  return {
    verb: 'file', id, file: rel(root, file), rev: currentRev(file),
    defaulted, index_row: row, board,
  };
}

/** The ticket's current Open/Done row, verbatim, so a caller can see what landed. */
function indexRowOf(root, id) {
  const text = fs.readFileSync(path.join(boardDirOf(root), 'INDEX.md'), 'utf8');
  const hit = text.split('\n').find((l) => l.trimStart().startsWith(`| ${id} |`));
  return hit ?? null;
}

/* ────────────────────────────────────────────────────────────────── updating */

const UPDATE_FLAGS = [
  'id', 'work-state', 'status-line', 'severity', 'owner', 'human-action',
  'current-need', 'flow', 'log', 'log-author', 'log-label', 'rev',
];

/** Record fields this tool will set, and the enum each is checked against. */
const RECORD_SETTERS = {
  'work-state': { key: 'work_state', enum: WORK_STATES },
  severity: { key: 'severity', enum: SEVERITIES },
  'human-action': { key: 'human_action', enum: HUMAN_ACTIONS },
  'current-need': { key: 'current_need', enum: null },
  owner: { key: 'owner', enum: OWNERS },
  // FEAT-191 — the per-ticket git flow. Normally set by the host at the ticket's
  // first branch-mode lane (via scripts/lib/ticket-flow.mjs); exposed here so the
  // user can also set/switch it by hand.
  flow: { key: 'flow', enum: ['branch', 'legacy'] },
};

async function verbUpdate(root, flags) {
  assertKnownFlags(flags, UPDATE_FLAGS, 'update');
  const api = await ticketsApi();
  const { readTicket, appendNote, setBoardOwner, assertFresh, currentRev, TicketError } = api;
  const id = assertId(flags.get('id'), '--id');

  const touched = [];
  const detail = readTicket(root, id); // throws TicketError(404) if there is none
  const file = detail.file;
  const base = path.basename(file);
  // Optimistic concurrency for the CALLER: if they read the ticket and it moved
  // underneath them, the whole update is refused before any part of it lands.
  if (flags.has('rev')) assertFresh(file, flags.get('rev'));

  // THE LEAK REFUSAL. Only the free text this update INTRODUCES is scanned — a
  // pre-existing leak in the untouched body must not block an unrelated update
  // (and is caught by the commit-time gate regardless). Enum fields cannot leak.
  await assertNoLeak([
    { label: '--log', text: flags.get('log') },
    { label: '--status-line', text: flags.get('status-line') },
    { label: '--current-need', text: flags.get('current-need') },
  ], `update ${id}`);

  // BUG-259 — THE HIDING PATH, closed. Moving a ticket with an OPEN decision off
  // the Needs-You rail (owner away from you, or a different human_action) without
  // anyone deciding is how a card vanished with no record of who decided what.
  // An agent's own call is recorded with `own`; the user's is answered by the user.
  if ((flags.has('owner') && flags.get('owner') !== 'you') || flags.has('human-action')) {
    if (await openDecisionOn(root, detail)) {
      throw new Refusal('open-decision', `update: ${id} has an open decision nobody has answered — moving it off the Needs-You rail would hide it; nothing was written`, [
        'If the decision is the agent\'s own call: node scripts/board-tool.mjs own --id=… --basis=… --chose=… --why=… --author=…',
        'If it is the user\'s, it stays until they answer it (or adopt under a delegation they recorded, FEAT-184).',
      ]);
    }
  }

  const wantsRecordChange = [...Object.keys(RECORD_SETTERS)].some((f) => flags.has(f) && f !== 'owner');
  const parsed = parseTicket(detail.markdown, { file: base, mode: 'auto' });

  let record = null;
  let violations = null;

  if (parsed.format === 'block') {
    if (wantsRecordChange || flags.has('owner')) {
      record = { ...parsed.record };
      for (const [flag, spec] of Object.entries(RECORD_SETTERS)) {
        if (!flags.has(flag)) continue;
        const raw = flags.get(flag);
        record[spec.key] = spec.enum ? assertEnum(raw, spec.enum, `--${flag}`) : String(raw);
      }
      record.updated = TODAY();
      const v = validateTicket(record, { file: base });
      if (!v.ok) {
        throw new Refusal(
          'invalid-ticket',
          `update: ${id} would fail validateTicket after this change (${v.violations.length} violation(s)) — nothing was written`,
          v.violations,
        );
      }
      violations = [];
      // The BODY is carried across byte-for-byte: only the leading record block is
      // re-serialized. An append-only log cannot be touched by an update, by
      // construction rather than by care.
      const { body } = extractTicketBlock(detail.markdown);
      const next = formatTicket(record, body);
      // FEAT-166 r3 — the rev of the bytes this update READ, as late as physically
      // possible: a concurrent writer (e.g. the server recording a user answer into
      // the record) since that read makes this refuse instead of erasing it.
      withTicketLock(file, () => { assertFresh(file, detail.rev); fs.writeFileSync(file, next); }); // FEAT-184 r2
      touched.push('record');
    }
    if (flags.has('status-line')) {
      throw new Refusal('not-applicable', `update: ${id} carries a ticket record — set its state with --work-state; --status-line is for a legacy prose ticket`);
    }
  } else {
    // LEGACY (prose) ticket. Its `- **Status:**` line is a human's curated
    // sentence — BUG-123 is what happens when a tool paraphrases one — so this
    // tool will not compose one. The caller supplies the whole line, and the
    // schema's own classifier checks it says what they claim it says.
    if (wantsRecordChange && !flags.has('status-line')) {
      throw new Refusal(
        'legacy-ticket',
        `update: ${id} is a legacy prose ticket with no record to set fields on`,
        [
          'Its state lives in a curated `- **Status:**` sentence, and this tool does not paraphrase one (BUG-123).',
          'Pass the whole replacement line as --status-line=\'FIXED — what actually changed.\', optionally with',
          '--work-state=<state> to assert what that line means; the leading word is classified and must agree.',
        ],
      );
    }
    if (flags.has('status-line')) {
      const line = String(flags.get('status-line')).replace(/\r?\n/g, ' ').trim();
      const cls = classifyLegacyStatus(line);
      if (!cls.matched) {
        // The sentence the schema already writes for exactly this condition,
        // including the list of words a human types. Not a second wording.
        throw new Refusal('unclassifiable-status', `update: ${id} — the supplied status line was not written`, [statusIssue(base, true, cls)]);
      }
      if (flags.has('work-state')) {
        const want = assertEnum(flags.get('work-state'), WORK_STATES, '--work-state');
        if (cls.workState !== want) {
          throw new Refusal('status-disagrees', `update: --work-state=${want} but the supplied status line classifies as ${cls.workState} — nothing was written`);
        }
      }
      const before = fs.readFileSync(file, 'utf8');
      if (!/^- \*\*Status:\*\*.*$/m.test(before)) {
        throw new Refusal('no-status-line', `update: ${id} has no "- **Status:**" line to replace`);
      }
      const next = before.replace(/^- \*\*Status:\*\*.*$/m, `- **Status:** ${line}`);
      const revNow = currentRev(file);
      withTicketLock(file, () => { assertFresh(file, revNow); fs.writeFileSync(file, next); }); // FEAT-184 r2
      touched.push('status-line');
    }
    if (flags.has('severity') || flags.has('human-action') || flags.has('current-need')) {
      throw new Refusal('legacy-ticket', `update: ${id} is a legacy prose ticket — only --status-line, --owner and --log apply to it`);
    }
  }

  // The append-only log, through the ONE appender (freshness-gated, appendFileSync
  // at EOF — a prior entry cannot be rewritten even by a concurrent writer).
  let appended = null;
  if (flags.has('log')) {
    const r = appendNote(root, id, flags.get('log'), currentRev(file), {
      author: flags.get('log-author') || 'board tool',
      label: flags.get('log-label') || 'Note',
    });
    appended = r.appended;
    touched.push('log');
  }

  // The curated Owner cell — the one column that exists nowhere but INDEX.md,
  // written by tickets.ts's single writer and handed straight back to genBoard.
  let ownerCell = null;
  if (flags.has('owner')) {
    const want = assertEnum(flags.get('owner'), OWNERS, '--owner');
    try {
      ownerCell = setBoardOwner(root, id, want).owner;
      touched.push('owner');
    } catch (err) {
      if (err instanceof TicketError) throw new Refusal('no-open-row', `update: ${err.message}`);
      throw err;
    }
  }

  if (!touched.length) {
    throw new Refusal('nothing-to-do', `update: ${id} — no field was given. Pass at least one of ${UPDATE_FLAGS.filter((f) => f !== 'id' && f !== 'rev').map((f) => `--${f}`).join(' ')}`);
  }

  genBoard(boardDirOf(root));
  return {
    verb: 'update', id, file: rel(root, file), rev: currentRev(file),
    format: parsed.format, touched, appended, owner_cell: ownerCell,
    violations, index_row: indexRowOf(root, id), board: await boardReport(root, { warns: 'summary' }),
  };
}

/* ────────────────────────────────────────────────────────── verified (record) */

const VERIFIED_FLAGS = ['id', 'provider', 'model', 'run', 'verdict', 'work-state', 'author', 'note', 'rev', 'candidate', 'branch-tip', 'case', 'cases-file', 'same-provider', 'fallback-reason', 'contract-pass'];

/**
 * `verified` — the ONE writer of an independent-verification entry (BUG-225 r3).
 *
 * Proof is a TYPED entry, not a prose line (scripts/lib/verification-source.mjs):
 * `{provider, model, run_id, verdict: holds|broken|invalid, verdict_on,
 * recorded_at, author, recorded_by: "board-tool", harness, note?}`, stored in the
 * record's `verification[]` (record-format ticket) or the board ledger (legacy
 * prose ticket — no migration). The first typed entry on a ticket carries its
 * frozen legacy history forward, so the one structured place holds the whole
 * ordered record. The Activity log gets a "Verification recorded:" echo that no
 * reader treats as proof. `work_state` advances to `verified` only on HOLDS (or an
 * explicit `--work-state`), and only on a record-format ticket.
 */
async function verbVerified(root, flags) {
  assertKnownFlags(flags, VERIFIED_FLAGS, 'verified');
  // --case is repeatable by design (one adversarial case command per flag; FEAT-191 branch land
  // replays them). Every OTHER field must be said once.
  const badRepeats = (flags.repeated || []).filter((k) => k !== 'case');
  if (badRepeats.length) {
    throw new Refusal('repeated-flag', `verified: --${[...new Set(badRepeats)].join(', --')} given more than once — say each field once`);
  }
  const api = await ticketsApi();
  const { readTicket, appendNote, assertFresh, currentRev } = api;
  const id = assertId(flags.get('id'), '--id');

  for (const k of ['verdict', 'author', 'model', 'run', 'note', 'provider', 'candidate', 'fallback-reason']) {
    if (flags.has(k) && /[\r\n\u2028\u2029]/.test(String(flags.get(k)))) {
      throw new Refusal('multi-line', `verified: --${k} must be a single line`);
    }
  }
  // BUG-307: the verdict's decorrelation provenance. --same-provider marks that the verifying
  // provider was the SAME one that authored the change (cross-provider decorrelation did NOT
  // happen); --fallback-reason=<reason> says why (e.g. openai-quota-exhausted, same-provider-requested).
  const sameProvider = flags.has('same-provider') && String(flags.get('same-provider')).trim().toLowerCase() !== 'false';
  const fallbackReason = flags.has('fallback-reason') ? String(flags.get('fallback-reason')).trim() || null : null;
  if (fallbackReason && !sameProvider) {
    throw new Refusal('bad-flags', 'verified: --fallback-reason is only meaningful with --same-provider (it explains why the cross-provider path was unavailable)');
  }
  if (fallbackReason && fallbackReason.length > 120) throw new Refusal('bad-flags', 'verified: --fallback-reason must be at most 120 characters');
  const provider = assertEnum(flags.get('provider'), VS.PROVIDERS, '--provider');
  const model = flags.has('model') ? String(flags.get('model')).trim() || null : null;
  if (model && !VS.MODEL_RE.test(model)) {
    throw new Refusal('bad-model', `verified: --model ${JSON.stringify(flags.get('model'))} is not one token (no whitespace, backtick or parenthesis)`);
  }
  const runId = String(flags.get('run') ?? '').trim();
  if (!runId) throw new Refusal('missing-arg', 'verified: --run=<the dispatch run id it printed> is required');
  if (!VS.RUN_ID_RE.test(runId)) {
    throw new Refusal('bad-run-id', `verified: --run ${JSON.stringify(flags.get('run'))} is not a run id (expected ${VS.RUN_ID_RE.source})`);
  }
  // BUG-307 r4 (WA §N redesign): the decorrelation fact is taken from the run's OWN record
  // (independent-verify writes one per composed verdict to the reach log, same_provider boolean
  // since r2) — never from an operator flag alone. Stored on EVERY entry:
  //   · false ONLY when the run's record says cross-provider (no flag can claim it);
  //   · true when the record says same-provider, or --same-provider is given and no record exists;
  //   · null (provenance unknown) when there is no record and no flag — never refused, so a verdict
  //     from another machine is not lost, and never read as cross-provider (decorrelation()).
  // The record is matched by run id ALONE: decorrelation is a property of the run, and one run may
  // judge several tickets. A reach log that exists but cannot be read is a refusal, not a skip.
  let storedSame = sameProvider ? true : null;
  let storedReason = sameProvider ? fallbackReason : null;
  let runRecs = [];
  let allRunRecs = [];
  {
    let recs;
    try {
      const RT = await import('./lib/reach-tags.mjs');
      const log = RT.readReachLog();
      // BUG-307 r5 (IV mx1gws09): a torn line in the MIDDLE of the log is corruption — it may be
      // this run's own record, so "no record" would be a guess. Refuse. A torn TRAILING line is a
      // write in progress (readReachLog skips it) and is not refused.
      if (log.torn?.length) {
        throw new Error(`${log.file} has ${log.torn.length} torn (unparseable) line(s) mid-file at line ${log.torn.slice(0, 5).join(', ')}${log.torn.length > 5 ? ', …' : ''} — remove or repair them`);
      }
      allRunRecs = log.records;
      recs = log.records.filter((r) => r.run_id === runId);
    } catch (e) {
      throw new Refusal('reach-log-unreadable', `verified: cannot read the reach log to look up run ${runId}'s own provenance record (${e.message}) — fix the log (or ORCHARD_REACH_LOG) and retry; nothing was written`);
    }
    const providers = [...new Set(recs.map((r) => r.provider).filter(Boolean))];
    const facts = [...new Set(recs.map((r) => r.same_provider).filter((v) => typeof v === 'boolean'))];
    if (providers.length > 1 || facts.length > 1) {
      throw new Refusal('run-record-conflict', `verified: run ${runId} has ${recs.length} reach records that disagree (provider ${providers.join('/') || '?'}, same_provider ${facts.join('/') || '?'}) — its provenance cannot be stated; nothing was written`);
    }
    const runRec = recs.length ? recs[recs.length - 1] : null;
    if (providers.length && providers[0] !== provider) {
      throw new Refusal('provider-mismatch', `verified: run ${runId} was reviewed by ${providers[0]}, not ${provider} — --provider must name the provider that actually reviewed`);
    }
    if (facts[0] === false && sameProvider) {
      throw new Refusal('same-provider-contradicts-run', `verified: run ${runId} was a CROSS-PROVIDER verification by its own record — do not mark it --same-provider`);
    }
    if (facts[0] === true && !sameProvider) {
      const why = runRec?.fallback_reason ? ` --fallback-reason=${runRec.fallback_reason}` : '';
      throw new Refusal('same-provider-missing', `verified: run ${runId} was a SAME-PROVIDER verification (${runRec?.fallback_reason ?? 'no cross-provider decorrelation'}); record it with --same-provider${why} so the ticket does not read it as cross-provider`);
    }
    if (facts[0] === false) { storedSame = false; storedReason = null; }
    if (facts[0] === true) { storedSame = true; storedReason = fallbackReason ?? runRec?.fallback_reason ?? null; }
    runRecs = recs;
  }
  // FEAT-215 option A: --contract-pass records the run as a HOLDS under the ticket's closure
  // contract (checked below, against the run's own record, by CC.contractPassCheck).
  const contractPass = flags.has('contract-pass') && String(flags.get('contract-pass')).trim().toLowerCase() !== 'false';
  const verdictRaw = String(flags.get('verdict') ?? '').trim();
  if (!verdictRaw) throw new Refusal('missing-arg', 'verified: --verdict=HOLDS|BROKEN|INVALID is required — an entry without a verdict proves nothing');
  const verdict = verdictRaw.toLowerCase();
  if (!VERDICTS.includes(verdict)) {
    throw new Refusal('bad-verdict', `verified: --verdict ${JSON.stringify(verdictRaw)} must be exactly one of HOLDS, BROKEN, INVALID (put anything else in --note)`);
  }
  const note = flags.has('note') ? String(flags.get('note')).trim() || null : null;
  if (note && note.length > 300) throw new Refusal('bad-note', 'verified: --note must be at most 300 characters');
  const author = flags.has('author') ? String(flags.get('author')).trim() || null : null;
  // FEAT-170: the verdict is BOUND to the frozen candidate it verified (the hash
  // independent-verify --candidate printed). It must be a full hash that THIS repo's
  // candidate store can reproduce — a typo or a foreign hash binds to nothing.
  let candidate = null;
  let verifyMode = null;
  let branchTip = null; let branchBase = null; let branchTree = null; let cases = null; let candidateManifest = null; let committedBinding = null;
  if (flags.has('candidate') && flags.has('branch-tip')) {
    throw new Refusal('bad-flags', 'verified: --candidate and --branch-tip are mutually exclusive — a verdict binds to a frozen candidate (legacy flow) OR a ticket-branch tip (FEAT-191 branch flow), never both');
  }
  if (flags.has('candidate')) {
    candidate = String(flags.get('candidate')).trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(candidate)) throw new Refusal('bad-candidate', `verified: --candidate ${JSON.stringify(flags.get('candidate'))} is not a full 64-hex candidate hash`);
    const CS = await import('./lib/candidate-store.mjs');
    // The MODE is read from the stored candidate, never from a flag: a mixed-state
    // verdict (other tickets' hunks were in the verified files) is recorded as such.
    try { candidateManifest = CS.loadCandidate(CS.repoInfo(root).store, candidate); verifyMode = candidateManifest.mode === 'mixed' ? 'mixed-state' : candidateManifest.mode === 'committed' ? 'committed' : 'clean-candidate'; }
    catch (e) { throw new Refusal('unknown-candidate', `verified: --candidate ${candidate.slice(0, 12)} cannot be reproduced from this repo's candidate store — ${e.message}`); }
    if (candidateManifest.mode === 'committed') {
      // FEAT-215 r15: a COMMITTED candidate binds T's code as committed at its freeze HEAD. Any verdict on
      // it (plain or contract) is for the ticket it was frozen for only, and only while HEAD is still the
      // one the run judged: a moved HEAD means the run saw code that may no longer be what is pushed.
      if (candidateManifest.ticket !== id) throw new Refusal('candidate-mismatch', `verified: committed candidate ${candidate.slice(0, 12)} was frozen for ${candidateManifest.ticket}'s commits, not ${id} — a verdict over another ticket's files never counts for ${id}; nothing was written`);
      const headNow = (() => { const r = spawnSync('git', ['-C', root, 'rev-parse', '--verify', 'HEAD^{commit}'], { encoding: 'utf8' }); return (r.status ?? 1) === 0 ? String(r.stdout).trim() : null; })();
      if (headNow !== candidateManifest.head) throw new Refusal('head-moved', `verified: HEAD is ${String(headNow).slice(0, 12)}, but committed candidate ${candidate.slice(0, 12)} was frozen (and verified) at ${String(candidateManifest.head).slice(0, 12)} — HEAD moved since the run, so record nothing; verify again at the current HEAD`);
      const VSm = await import('./lib/verification-source.mjs');
      const bound = candidateManifest.files.map((f) => ({ path: f.path, blob: f.deleted ? null : f.blob, mode: f.deleted ? null : f.mode })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const drift = VSm.committedBindingDrift(root, bound);
      if (drift) throw new Refusal('head-moved', `verified: committed candidate ${candidate.slice(0, 12)}'s frozen files are not what HEAD holds (${drift}); nothing was written`);
      committedBinding = { bound_head: candidateManifest.head, bound_ticket: candidateManifest.ticket, bound_files: bound };
    }
  } else if (flags.has('branch-tip')) {
    // FEAT-191 (review #7): a NEW typed record bound to a ticket/<ID> tip. base and tree are DERIVED
    // from the repo at record time (merge-base(main,tip) and tip^{tree}), never claimed by a flag, so
    // the record cannot disagree with the commit tree it names. cases[] (the verifier's adversarial
    // commands) are persisted so land can replay them against the combined tree.
    branchTip = String(flags.get('branch-tip')).trim().toLowerCase();
    if (!/^[0-9a-f]{40,64}$/.test(branchTip)) throw new Refusal('bad-branch-tip', `verified: --branch-tip ${JSON.stringify(flags.get('branch-tip'))} is not a git object id`);
    const gitAt = (...a) => { const r = spawnSync('git', ['-C', root, ...a], { encoding: 'utf8' }); return (r.status ?? 1) === 0 ? String(r.stdout).trim() : null; };
    const resolvedTip = gitAt('rev-parse', '--verify', '--quiet', `${branchTip}^{commit}`);
    if (!resolvedTip) throw new Refusal('unknown-branch-tip', `verified: --branch-tip ${branchTip.slice(0, 12)} is not a commit in this repo — commit the ticket branch first, then verify its tip`);
    branchTip = resolvedTip;
    branchTree = gitAt('rev-parse', '--verify', '--quiet', `${branchTip}^{tree}`);
    branchBase = gitAt('merge-base', 'refs/heads/main', branchTip);
    if (!branchTree || !branchBase) throw new Refusal('bad-branch-tip', `verified: could not derive the base/tree for --branch-tip ${branchTip.slice(0, 12)} (is refs/heads/main present?)`);
    verifyMode = 'branch';
    const caseList = [...(flags.all.get('case') || [])];
    if (flags.has('cases-file')) {
      let text; try { text = fs.readFileSync(path.resolve(root, String(flags.get('cases-file'))), 'utf8'); }
      catch (e) { throw new Refusal('bad-cases-file', `verified: --cases-file unreadable: ${e.message}`); }
      for (const l of text.split('\n')) { const t = l.trim(); if (t && !t.startsWith('#')) caseList.push(t); }
    }
    cases = caseList.filter(Boolean);
    const MULTILINE = new RegExp('[\\r\\n\\u2028\\u2029]');
    for (const c of cases) if (MULTILINE.test(c)) throw new Refusal('multi-line', 'verified: each --case must be a single line');
  }

  await assertNoLeak([
    { label: '--model', text: model },
    { label: '--note', text: note },
    { label: '--author', text: author },
    { label: '--fallback-reason', text: fallbackReason },
  ], `verified ${id}`);

  const detail = readTicket(root, id); // throws TicketError(404) if there is none
  const file = detail.file;
  const base = path.basename(file);
  if (flags.has('rev')) assertFresh(file, flags.get('rev'));
  const parsed = parseTicket(detail.markdown, { file: base, mode: 'auto' });
  const boardDir = boardDirOf(root);

  // FEAT-215 option A (decision d5661e78): a contract ticket's record must say what the run said.
  const rc = CC.readContract(boardDir, id);
  let pass = null;
  if (contractPass) {
    if (parsed.format !== 'block') throw new Refusal('not-a-record', `verified: ${id} is a legacy prose ticket; a contract pass needs a record ticket with a closure contract`);
    if (verdict !== 'holds') throw new Refusal('bad-verdict', 'verified: --contract-pass records a HOLDS under the contract — give --verdict=HOLDS (the raw BROKEN is stored beside it)');
    // r13 (orchestrator decision a, IV mx1vemr8 #1): a branch-flow (FEAT-191) ticket closes ONLY on
    // a plain verdict — its runs bind to a branch tip, never a frozen candidate, so no contract pass.
    if (branchTip || parsed.record?.flow === 'branch') throw new Refusal('branch-flow', `verified: ${id} is a branch-flow ticket (FEAT-191): it closes only on a plain verdict — record what the run said (--verdict=${branchTip ? 'BROKEN --branch-tip=…' : 'BROKEN'}), fix and verify again; a contract pass is not available in branch flow; nothing was written`);
    if (rc.problems.length) throw new Refusal('contract-unreadable', `verified: ${id}'s contract file is invalid — nothing was written`, rc.problems);
    const CSr = await import('./lib/candidate-store.mjs');
    const rowsOf = (h) => { try { return CC.candidateContentRows(CSr.loadCandidate(CSr.repoInfo(root).store, h)); } catch { return null; } };
    pass = CC.contractPassCheck({ contract: rc.contract, runRecords: runRecs, allRecords: allRunRecs, ticket: id, boardDir, candidate, rowsOf });
    if (pass.code) throw new Refusal(pass.code, `verified: run ${runId} cannot close ${id} on its contract — ${pass.problems.join('; ')}; nothing was written`, pass.problems);
    if (candidateManifest?.ticket && !String(candidateManifest.ticket).split(/[\s,+]+/).includes(id)) {
      throw new Refusal('candidate-mismatch', `verified: candidate ${candidate.slice(0, 12)} was frozen for ${candidateManifest.ticket}, not ${id}; nothing was written`);
    }
  } else if (rc.contract || rc.problems.length) {
    // A contract ticket's record must say what the run said; and since a HOLDS on it now counts for
    // pushing, a HOLDS must be one this machine's harness composed for THIS ticket.
    const said = [...new Set(runRecs.map((r) => String(r.verdict ?? '').toLowerCase()))];
    if (said.length && !said.includes(verdict)) {
      throw new Refusal('verdict-mismatch', `verified: run ${runId}'s own record says ${said.join('/').toUpperCase()}, not ${verdict.toUpperCase()} — ${id} has a closure contract, so record what the run said${said[0] === 'broken' && !branchTip && parsed.record?.flow !== 'branch' ? ' (or --verdict=HOLDS --contract-pass if nothing blocks under the contract)' : ''}; nothing was written`);
    }
    if (verdict === 'holds') {
      const r = runRecs[runRecs.length - 1];
      if (!r) throw new Refusal('no-run-record', `verified: ${id} has a closure contract, and run ${runId} has no record in the reach log — a HOLDS on a contract ticket must be one independent-verify --ticket composed here; nothing was written`);
      if (r.ticket !== id) throw new Refusal('contract-mismatch', `verified: run ${runId} verified ${r.ticket ?? 'no ticket (no --ticket)'}, not ${id}; nothing was written`);
      if (candidate && r.candidate && r.candidate !== candidate) throw new Refusal('candidate-mismatch', `verified: run ${runId} verified candidate ${String(r.candidate).slice(0, 12)}, not ${candidate.slice(0, 12)}; nothing was written`);
    }
  }

  const now = new Date();
  const entry = {
    provider, model, run_id: runId, verdict,
    ...(pass ? { raw_verdict: 'broken', closure: 'contract', contract_hash: rc.contract.hash, blocking: 0, deferred: pass.deferred } : {}),
    verdict_on: now.toISOString().slice(0, 10),
    recorded_at: now.toISOString(),
    author: author ?? `dispatch ${provider}`,
    recorded_by: 'board-tool',
    harness: 'scripts/independent-verify.mjs',
    ...(candidate ? { candidate, verify_mode: verifyMode } : {}),
    ...(committedBinding ?? {}),
    ...(branchTip ? { verify_mode: verifyMode, branch_tip: branchTip, base: branchBase, tree: branchTree, cases: cases || [] } : {}),
    same_provider: storedSame,
    ...(storedSame === true && storedReason ? { fallback_reason: storedReason } : {}),
    ...(note ? { note } : {}),
  };
  const probs = VS.entryProblems(entry);
  if (probs.length) throw new Refusal('invalid-entry', `verified: the entry is invalid — ${probs.join('; ')}`, probs);

  // The history this ticket's ONE structured place must hold before the new entry.
  const current = VS.ticketVerifications(boardDir, { id, markdown: detail.markdown });
  // BUG-307 r3: any repeat of the same run and verdict is a duplicate (the r2 correcting
  // re-record allowance was removed: it admitted provider swaps and left the unmarked entry standing).
  const sameRun = current.entries.filter((e) => e.run_id === runId && e.verdict === verdict);
  if (sameRun.length) {
    throw new Refusal('duplicate', `verified: ${id} already records run ${runId} as ${verdict.toUpperCase()}`);
  }
  // FEAT-215 option A: a run that already closed the ticket on its contract is not re-recorded as
  // its raw BROKEN (that would silently undo the user's rule); a new verify is a new run.
  // r9 (IV mx1u2s7u #4): unless that pass no longer stands (kill switch off, or the contract was
  // amended since) — then recording the run's raw verdict is exactly the advised revert.
  if (current.entries.some((e) => e.run_id === runId && e.closure === 'contract' && (current.counted ?? current.entries).includes(e))) {
    throw new Refusal('duplicate', `verified: ${id} already records run ${runId} as a contract pass`);
  }
  if (pass) {
    // Retry-shopping, recorded side: a BROKEN already on the ticket for the SAME candidate from
    // another run is not overridden unless that run's own record shows it did not block under the
    // current contract.
    // r9 (IV mx1u2s7u #3): "the same candidate" includes byte-identical files re-frozen on a new base.
    const myKey = CC.candidateContentKey(candidateManifest);
    const CSm = await import('./lib/candidate-store.mjs');
    const keyOf = (h) => { try { return CC.candidateContentKey(CSm.loadCandidate(CSm.repoInfo(root).store, h)); } catch { return null; } };
    // r15 (critique #1): also the same code when one candidate's files are a byte-identical subset of the other's.
    const myRows = CC.candidateContentRows(candidateManifest);
    const rowsOfH = (h) => { try { return CC.candidateContentRows(CSm.loadCandidate(CSm.repoInfo(root).store, h)); } catch { return null; } };
    const sameContent = (h) => h === candidate || (typeof h === 'string' && /^[0-9a-f]{64}$/.test(h) && ((!!myKey && keyOf(h) === myKey) || CC.sameCodeRows(myRows, rowsOfH(h))));
    // A raw BROKEN re-instated for a WITHDRAWN contract pass (r11: amendment / kill switch) is not
    // a block: that run deferred everything; it simply no longer stands.
    const stands = current.entries.filter((e) => e.verdict === 'broken' && e.run_id !== runId && sameContent(e.candidate)
      && !current.entries.some((x) => x.run_id === e.run_id && x.closure === 'contract')
      && !allRunRecs.some((r) => r.run_id === e.run_id && r.policy?.contract_hash === rc.contract.hash && r.policy.would_block === 0));
    if (stands.length) {
      throw new Refusal('earlier-block', `verified: ${id} already records BROKEN for the same candidate from run(s) ${stands.map((e) => e.run_id).join(', ')}, which blocked (or have no contract record) — a retry does not override a block; fix it (new candidate) and verify again; nothing was written`);
    }
  }
  const carried = current.source === 'legacy-frozen'
    ? current.entries.map(({ origin, ...e }) => ({ ...e, origin: 'legacy-prose-freeze' }))
    : [];

  // work_state is DERIVED from the ONE proof rule (isIndependentlyVerified) over
  // the WHOLE verification history, in BOTH directions (BUG-225 r5, decision 4) —
  // never a second rule, and never a one-way latch. The bug this closes: a HOLDS
  // write advanced work_state to `verified`, and a later BROKEN left it there, so
  // a refuted ticket kept reading verified until a lane reset it by hand.
  //   · a HOLDS with no later BROKEN ⇒ `verified`;
  //   · a BROKEN after a standing HOLDS ⇒ demote to `in_verification`;
  //   · a verdict that does not change isIndependentlyVerified (INVALID, or a
  //     BROKEN with no prior HOLDS) leaves work_state untouched — the transition
  //     of the rule, not the verdict word, decides.
  // An explicit --work-state still overrides the derivation. `current.entries` is
  // the history BEFORE this write (record.verification[], ledger, or frozen), from
  // the one reader; the new entry is appended to it below.
  const explicitState = flags.has('work-state') ? assertEnum(flags.get('work-state'), WORK_STATES, '--work-state') : null;
  const nextList = [...current.entries, entry];
  // FEAT-215 r13 (orchestrator decision b): the STORED state is derived from the record as written
  // (a contract pass counts as the HOLDS it was recorded as); whether a contract pass counts NOW
  // (ORCHARD_CONTRACT_GATING, amendments) is evaluated at READ time by ticketVerifications /
  // effectiveWorkState. So the switch never bakes into a record: turn it back on and the ticket
  // reads as stored, with no second command.
  const wasVerified = VS.recordReadsVerified(current.entries);
  const nowVerified = VS.recordReadsVerified(nextList);
  const derivedState = nowVerified ? 'verified' : (wasVerified ? 'in_verification' : null);
  const wantState = explicitState ?? derivedState;

  const touched = [];
  let stateSet = null;
  let stateSkipped = null;
  let where;
  if (parsed.format === 'block') {
    const record = {
      ...parsed.record,
      verification: nextList,
      ...(wantState ? { work_state: wantState } : {}),
      updated: TODAY(),
    };
    const v = validateTicket(record, { file: base });
    if (!v.ok) {
      throw new Refusal('invalid-ticket', `verified: ${id} would fail validateTicket (${v.violations.length} violation(s)) — nothing was written`, v.violations);
    }
    const { body: keepBody } = extractTicketBlock(detail.markdown);
    // FEAT-166 r3: the rev READ, so a user answer since is never erased; FEAT-184 r2: under the ticket lock.
    withTicketLock(file, () => {
      assertFresh(file, detail.rev);
      if (pass && CC.readContract(boardDir, id).contract?.hash !== rc.contract.hash) throw new Refusal('stale-contract', `verified: ${id}'s contract changed while recording (amended concurrently) — verify again; nothing was written`);
      fs.writeFileSync(file, formatTicket(record, keepBody));
    });
    where = 'the record\'s verification[]';
    touched.push('verification');
    if (wantState) { stateSet = wantState; touched.push('work-state'); }
  } else {
    VS.appendLedger(boardDir, [...carried.map((e) => ({ id, ...e })), { id, ...entry }]);
    where = VS.LEDGER_FILE;
    touched.push('ledger');
    // A legacy prose ticket has no record field to advance.
    if (wantState) stateSkipped = wantState;
  }

  // Human-readable echo. Its label is NOT `Verified-by`, so no reader of prose
  // (legacy or migration) mistakes it for a record; the typed entry is the proof.
  const echo = `dispatch ${provider}${model ? `/${model}` : ''} run ${runId} — VERDICT: ${verdict.toUpperCase()}` +
    `${pass ? ` (CONTRACT PASS: raw BROKEN; 0 blocking, ${pass.deferred.length} deferred follow-up(s) under contract ${rc.contract.hash.slice(0, 12)} — FEAT-215 decision A)` : ''}` +
    `${candidate ? ` — ${verifyMode} candidate ${candidate.slice(0, 12)}` : ''}` +
    `${branchTip ? ` — branch tip ${branchTip.slice(0, 12)} (base ${String(branchBase).slice(0, 12)} → tree ${String(branchTree).slice(0, 12)}, ${(cases || []).length} case(s))` : ''}` +
    // BUG-307 r2: the prose echo states the decorrelation too, so a reader skimming the ticket
    // body never reads a same-provider check as a cross-provider one.
    // r4: EVERY echo states it, from the one classifier (decorrelationLabel).
    (storedSame === true
      ? ` — SAME-PROVIDER (fallback: ${storedReason ?? 'unspecified'}; cross-provider decorrelation did not happen)`
      : storedSame === false
        ? ` — ${VS.decorrelationLabel(entry)} (per the run's own record)`
        : ` — ${VS.decorrelationLabel(entry)} (no local record of this run; NOT claimed cross-provider)`) +
    `${note ? ` — ${note}` : ''}. Typed entry in ${where}; this line is an echo, not proof.`;
  const appended = appendNote(root, id, echo, currentRev(file), {
    author: entry.author,
    label: 'Verification recorded',
  }).appended;
  touched.push('echo');

  genBoard(boardDir);
  const after = VS.ticketVerifications(boardDir, { id, markdown: fs.readFileSync(file, 'utf8') });
  return {
    verb: 'verified', id, file: rel(root, file), rev: currentRev(file),
    format: parsed.format, entry, stored_in: where, carried_forward: carried.length,
    independently_verified: after.verified, source: after.source,
    work_state: stateSet, work_state_skipped: stateSkipped, touched, appended,
    index_row: indexRowOf(root, id), board: await boardReport(root, { warns: 'summary' }),
  };
}

/* ──────────────────────────────────────────────────────────── decide (record) */

const DECIDE_FLAGS = ['id', 'question', 'option', 'recommend', 'why', 'replace', 'work-state', 'author', 'rev', 'decider', 'consequence'];
/** The option-key shape the Decide parser accepts (OPTION_BULLET_RE in src/server/board.ts). */
const OPTION_KEY_RE = /^[A-Za-z0-9]{1,6}$/;
const OPTION_FIELDS = ['label', 'what_changes', 'benefit', 'cost', 'why_not_obvious'];
const OPTION_SHAPE = '--option "KEY=label | what changes | gains | costs | why it is not obviously best"';

/** src/server/board.ts, lazily — for `ticketAnswerState`, the ONE reader of "was it answered". */
let BOARD_TS = null;
async function boardApi() {
  if (BOARD_TS) return BOARD_TS;
  BOARD_TS = await import(url.pathToFileURL(path.resolve(DEFAULT_ROOT, 'src', 'server', 'board.ts')).href);
  return BOARD_TS;
}

/** One `--option` value → a record option, or a refusal naming the shape. */
function parseOption(raw, i) {
  const s = String(raw ?? '');
  const eq = s.indexOf('=');
  const key = eq === -1 ? '' : s.slice(0, eq).trim();
  if (!OPTION_KEY_RE.test(key)) {
    throw new Refusal('bad-options', `decide: --option #${i + 1} has no valid KEY= prefix (1-6 letters/digits, e.g. A=…)`, [OPTION_SHAPE]);
  }
  const parts = s.slice(eq + 1).split('|').map((p) => p.replace(/\s+/g, ' ').trim());
  if (parts.length !== OPTION_FIELDS.length || parts.some((p) => !p)) {
    throw new Refusal('bad-options', `decide: --option ${key} has ${parts.filter(Boolean).length} of the 5 "|"-separated fields the Decide card shows — nothing was written`, [
      OPTION_SHAPE,
      'Every field is required: the card renders each one, and an empty field would be a placeholder, which the record forbids.',
    ]);
  }
  const o = { key };
  OPTION_FIELDS.forEach((f, k) => { o[f] = parts[k]; });
  return o;
}

/** Date of the last `- **Decision declared:**` entry in the Activity log, or null. */
function lastDeclaredOn(markdown) {
  let on = null;
  let date = null;
  for (const line of String(markdown).split('\n')) {
    const h = /^###\s+(\d{4}-\d\d-\d\d)\s+—\s+/.exec(line.trim());
    if (h) { date = h[1]; continue; }
    if (date && /^[-*]\s*\*\*Decision declared:?\*\*/i.test(line.trim())) on = date;
  }
  return on;
}

/**
 * `decide` — the ONE writer of a ticket's open decision (FEAT-166, ARCH-010).
 *
 * The Decide card and the Needs-You rail render a decision only from the record's
 * `decision` (src/server/board.ts `decisionFromRecord`) — deliberately never from
 * prose (BUG-025). Without a writer, a lane at a fork wrote options as Activity-log
 * prose and the user saw nothing (FEAT-164). This verb writes the exact record the
 * parser reads, sets `human_action: decide` + owner `you` (the INDEX 👤 the rail
 * reads), appends a `Decision declared:` log entry, and regenerates INDEX.
 *
 * It NEVER writes a user answer. An existing decision with no user answer is
 * "open" and is only overwritten with --replace; an answered one is superseded
 * freely. Either way the old one moves to `decision_history` (with its typed
 * answers, as history), and the new decision starts with none — so the earlier
 * answer cannot count against the new question (FEAT-166 r3: binding by
 * containment, not by reading the `Decision declared:` prose).
 */
async function verbDecide(root, flags) {
  assertKnownFlags(flags, DECIDE_FLAGS, 'decide');
  const repeatedBad = [...new Set(flags.repeated)].filter((k) => k !== 'option');
  if (repeatedBad.length) {
    throw new Refusal('repeated-flag', `decide: --${repeatedBad.join(', --')} given more than once — say each field once (only --option repeats)`);
  }
  const api = await ticketsApi();
  const { readTicket, appendNote, setBoardOwner, assertFresh, currentRev, TicketError } = api;
  const { ticketAnswerState } = await boardApi();
  const id = assertId(flags.get('id'), '--id');

  for (const k of ['question', 'recommend', 'why', 'author', 'option', 'decider', 'consequence']) {
    if ((flags.all.get(k) ?? []).some((v) => /[\r\n\u2028\u2029]/.test(String(v)))) {
      throw new Refusal('multi-line', `decide: --${k} must be a single line`);
    }
  }
  const question = String(flags.get('question') ?? '').trim();
  if (!question) throw new Refusal('missing-arg', 'decide: --question="…?" is required');

  const rawOptions = flags.all.get('option') ?? [];
  if (rawOptions.length < 2) {
    throw new Refusal('bad-options', `decide: ${rawOptions.length} --option given — a decision needs at least 2 (one option is not a choice)`, [OPTION_SHAPE]);
  }
  const options = rawOptions.map(parseOption);
  const keys = options.map((o) => o.key);
  const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  if (dup.length) throw new Refusal('bad-options', `decide: duplicate option key(s) ${[...new Set(dup)].join(', ')} — keys must be unique`);

  const recommend = flags.has('recommend') ? String(flags.get('recommend')).trim() : null;
  const why = flags.has('why') ? String(flags.get('why')).trim() : null;
  if (recommend !== null && !keys.includes(recommend)) {
    throw new Refusal('bad-recommend', `decide: --recommend ${JSON.stringify(recommend)} is not one of the option keys (${keys.join(', ')})`);
  }
  if (recommend && !why) throw new Refusal('missing-arg', 'decide: --recommend needs --why="the reason" — a recommendation without a reason is not reviewable');
  if (!recommend && why) throw new Refusal('missing-arg', 'decide: --why was given without --recommend');

  const author = (flags.has('author') ? String(flags.get('author')).trim() : '') || 'agent';
  if (/^(you|user)\b/i.test(author)) {
    throw new Refusal('bad-author', `decide: --author ${JSON.stringify(author)} reads as the user — this verb declares a question and never writes a user's answer`);
  }

  // BUG-259 — THE GATE. A card on the Needs-You rail must say why the decision is
  // the USER's, in the SAME grammar the turn-end ask check reads (format-metrics
  // deciderOf/hardStopDefect, BUG-256): `--decider` is exactly one closed-list code
  // and `--consequence` says what happens to the user. Without both, the decision
  // is the agent's own: take it with `own`, or just do the work. This checks the
  // DECLARATION, not its truth — the stop is shown on the card, in front of the
  // person it claims to need.
  const deciderRaw = String(flags.get('decider') ?? '').trim();
  const consequenceRaw = String(flags.get('consequence') ?? '').trim();
  const declared = deciderRaw ? deciderOf(`decider: ${deciderRaw}\nconsequence: ${consequenceRaw}`) : null;
  const stopDefect = hardStopDefect(declared);
  if (stopDefect) {
    const msg = stopDefect === 'decider-no-consequence'
      ? `decide: --decider=${declared.hardStop} needs --consequence="what happens to the user if the agent picks" (at least 3 words) — nothing was written`
      : `decide: ${deciderRaw ? `--decider=${JSON.stringify(deciderRaw)} is not exactly one hard stop` : '--decider=<hard stop> is required'} — this is the agent's own decision, so nothing was written`;
    throw new Refusal(stopDefect === 'decider-no-consequence' ? 'decider-no-consequence' : 'not-hard-stop', msg, [
      `A decision card is the USER's only for exactly one of: ${HARD_STOPS.join(', ')}, plus the consequence, e.g. --decider=live --consequence="restarting the service ends your three running sessions".`,
      'Implementation, sequencing, which-option-when-recommended, file-or-fix, another round, and bookkeeping are the agent\'s: decide and continue, or record it with `board-tool own`.',
    ]);
  }

  await assertNoLeak([
    { label: '--question', text: question },
    { label: '--decider', text: deciderRaw },
    { label: '--consequence', text: consequenceRaw },
    { label: '--why', text: why },
    { label: '--author', text: author },
    ...rawOptions.map((t, i) => ({ label: `--option #${i + 1}`, text: t })),
  ], `decide ${id}`);

  const detail = readTicket(root, id); // throws TicketError(404) if there is none
  const file = detail.file;
  const base = path.basename(file);
  if (flags.has('rev')) assertFresh(file, flags.get('rev'));
  const parsed = parseTicket(detail.markdown, { file: base, mode: 'auto' });
  if (parsed.format !== 'block' || !parsed.record) {
    // A record block that does not parse (half-written by a concurrent writer, or
    // invalid) is NOT a legacy ticket — say which it is.
    const isLegacy = parsed.format === 'legacy' && !/^\s*```orchard-ticket\b/.test(detail.markdown);
    const why2 = isLegacy
      ? `${id} is a legacy prose ticket with no record`
      : `${id}'s record could not be read (half-written, or invalid)`;
    throw new Refusal(isLegacy ? 'legacy-ticket' : 'unreadable-ticket', `decide: ${why2} — nothing was written`, [
      'A legacy ticket declares a decision with a `## Decision — …?` section of `- **A — label.** …` bullets (docs/bugs/README.md).',
    ]);
  }
  const old = parsed.record;
  if (['done', 'not_a_bug'].includes(old.work_state)) {
    throw new Refusal('not-applicable', `decide: ${id} is ${old.work_state} — reopen it before asking a new question`);
  }

  // Supersede rule. "Answered" is read by the ONE reader the Decide card uses.
  const history = Array.isArray(old.decision_history) ? [...old.decision_history] : [];
  let superseded = null;
  if (old.decision && typeof old.decision === 'object') {
    const ans = ticketAnswerState(detail.markdown, file);
    const answered = ans && ans.kind === 'decision';
    if (!answered && flags.get('replace') !== 'true') {
      throw new Refusal('open-decision', `decide: ${id} already has an open decision the user has not answered ("${old.decision.question}") — pass --replace to supersede it`);
    }
    // BUG-259 — a replacement may not change the stop an open card already
    // declared (an access card re-filed as taste is how a real stop would be
    // laundered toward something easier to wave through).
    if (!answered && old.decision.stop && old.decision.stop !== declared.hardStop) {
      throw new Refusal('stop-change', `decide: ${id}'s open card declares the hard stop "${old.decision.stop}"; a replacement must keep it (got "${declared.hardStop}") — only the user's answer retires that stop`);
    }
    superseded = answered ? 'answered' : 'unanswered';
    history.push({
      id: old.decision.id ?? null,
      asked_on: lastDeclaredOn(detail.markdown) ?? old.updated ?? null,
      question: old.decision.question ?? null,
      mode: old.decision.mode,
      options_keys: Array.isArray(old.decision.options) ? old.decision.options.map((o) => o && o.key) : [],
      chosen: answered ? (ans.chose?.key ?? null) : null,
      chosen_on: answered ? ans.on : null,
      // FEAT-184 — an adoption stays an adoption in history: never 'you'.
      chosen_by: answered ? (ans.by === 'agent-under-delegation' ? 'agent-under-delegation' : 'you') : null,
      ...(answered && ans.by === 'agent-under-delegation' ? { delegation_id: ans.delegation?.id ?? null } : {}),
      note: answered
        ? (ans.by === 'agent-under-delegation'
          ? `Adopted by ${ans.delegation?.adopted_by ?? 'an agent'} under the user's delegation ${ans.delegation?.id ?? '?'} (not a user answer); superseded on ${TODAY()} by a new decision declared with board-tool decide.`
          : `Answered by the user; superseded on ${TODAY()} by a new decision declared with board-tool decide.`)
        : `Superseded unanswered on ${TODAY()} with board-tool decide --replace.`,
      // FEAT-166 r3 — the typed answers move with their decision, as HISTORY: no
      // reader counts decision_history; board:check uses their heading shas to
      // account for the display headings they wrote. The new decision below is
      // built fresh from flags, so it starts with no answers.
      ...(Array.isArray(old.decision.answers) && old.decision.answers.length ? { answers: old.decision.answers } : {}),
    });
  }

  const workState = flags.has('work-state') ? assertEnum(flags.get('work-state'), WORK_STATES, '--work-state') : 'blocked';
  // FEAT-166 r2 — mint the decision's OWN identity, once, here (ARCH-010: declared
  // by its owner, never reconstructed). A full UUID, so re-use is not a concern.
  // FEAT-166 r3 — the decision object is built FRESH from flags, so it carries no
  // `answers`: the user's typed answers (written only by the server's answer route)
  // live inside the decision they answered, and a re-declaration starts empty.
  const decisionId = randomUUID();
  const record = {
    ...old,
    decision: {
      id: decisionId,
      mode: 'single',
      question,
      options,
      recommendation: recommend,
      recommendation_reason: recommend ? why : null,
      prerequisite: null,
      stop: declared.hardStop,
      stop_consequence: declared.consequence,
      // BUG-263 — a decision the USER reopened stays the user's across a
      // replacement. Without this, `decide --replace` on a reopened open card
      // minted a fresh decision with no `reopened_from`, and `board-tool own` /
      // `withdraw` (which refuse a reopened card) then no longer saw the reopen —
      // laundering the user's take-back (the clean-room verify finding; root of
      // BUG-259 break #5). Carried only when superseding an UNANSWERED reopened
      // card; an answered one is history.
      ...(superseded === 'unanswered' && old.decision && old.decision.reopened_from ? { reopened_from: old.decision.reopened_from } : {}),
    },
    decision_history: history,
    human_action: 'decide',
    owner: 'you',
    work_state: workState,
    updated: TODAY(),
  };
  const v = validateTicket(record, { file: base });
  if (!v.ok) {
    throw new Refusal('invalid-ticket', `decide: ${id} would fail validateTicket (${v.violations.length} violation(s)) — nothing was written`, v.violations);
  }

  // Record first (body byte-for-byte), then the log through the one appender.
  const { body } = extractTicketBlock(detail.markdown);
  // FEAT-166 r3 — against the rev of the bytes we READ (not a fresh rev, which is
  // a tautology): a user answer recorded since that read is never overwritten.
  withTicketLock(file, () => { assertFresh(file, detail.rev); fs.writeFileSync(file, formatTicket(record, body)); }); // FEAT-184 r2

  const summary = options.map((o) => `${o.key} — ${o.label}`).join('; ');
  const logText = `${question} Options: ${summary}.`
    + (recommend ? ` Recommended: ${recommend} — ${why}` : ' No recommendation.')
    + ` Why it is the user's: ${declared.hardStop} — ${declared.consequence}.`
    + (superseded ? ` Supersedes the earlier ${superseded} decision (kept in decision_history).` : '')
    + ' Written to the record with board-tool decide; the Decide card reads the record, not this line.';
  const appended = appendNote(root, id, logText, currentRev(file), { author, label: 'Decision declared' }).appended;

  let ownerCell = null;
  try {
    ownerCell = setBoardOwner(root, id, 'you').owner;
  } catch (err) {
    if (err instanceof TicketError) throw new Refusal('no-open-row', `decide: the decision was written but ${err.message}`);
    throw err;
  }
  genBoard(boardDirOf(root));

  return {
    verb: 'decide', id, file: rel(root, file), rev: currentRev(file),
    decision: record.decision, superseded, work_state: workState, owner_cell: ownerCell, appended,
    index_row: indexRowOf(root, id), board: await boardReport(root, { warns: 'summary' }),
  };
}

/* ──────────────────────────────────────────────────────────── own (BUG-259) */

/**
 * Is there a decision on this ticket that nobody has answered (the user) or
 * adopted (an agent under the user's delegation)? Record tickets read the record;
 * a legacy prose ticket counts only while its INDEX row is 👤 and its prose
 * `## Decision` parses — the shape the Needs-You rail itself shows.
 */
async function openDecisionOn(root, detail) {
  const { ticketAnswerState, ticketDecision } = await boardApi();
  const parsed = parseTicket(detail.markdown, { file: path.basename(detail.file), mode: 'auto' });
  if (ticketAnswerState(detail.markdown, detail.file)) return false;
  if (parsed.format === 'block' && parsed.record) return !!(parsed.record.decision && typeof parsed.record.decision === 'object');
  const row = indexRowOf(root, detail.id ?? parsed.id ?? '') ?? '';
  return row.includes(NEEDS_YOU) && !!ticketDecision(detail.markdown);
}

const OWN_FLAGS = ['id', 'basis', 'chose', 'ref', 'why', 'next', 'handoff', 'author', 'rev'];

/**
 * `own` — BUG-259. The agent records a decision that was never the user's as ITS
 * OWN: who decided, on what typed basis, why, and what happens next. The card
 * leaves the Needs-You rail; the user can reopen it from the ticket view (a
 * user-only server route). It writes NO answer — that is what separates it from a
 * user answer (by: user) and from FEAT-184's adoption (by: agent-under-delegation,
 * a USER-owned decision taken under the user's recorded delegation).
 *
 * Refused: a card that declares a hard stop (the agent filed it as the user's), a
 * decision the user reopened, an answered or adopted one, an author that reads as
 * the user, an option that is not on the card. The record and its log entry land
 * in ONE locked, rev-checked write; INDEX is regenerated after.
 */
async function verbOwn(root, flags) {
  assertKnownFlags(flags, OWN_FLAGS, 'own');
  const repeated = [...new Set(flags.repeated)];
  if (repeated.length) throw new Refusal('repeated-flag', `own: --${repeated.join(', --')} given more than once`);
  for (const k of OWN_FLAGS) {
    if ((flags.all.get(k) ?? []).some((v) => /[\r\n\u2028\u2029]/.test(String(v)))) throw new Refusal('multi-line', `own: --${k} must be a single line`);
  }
  const api = await ticketsApi();
  const { readTicket, setBoardOwner, assertFresh, currentRev, composeLogEntry, TicketError } = api;
  const { ticketAnswerState, ticketDecision } = await boardApi();
  const id = assertId(flags.get('id'), '--id');
  const opts = {
    basis: String(flags.get('basis') ?? '').trim(),
    chose: flags.has('chose') ? String(flags.get('chose')).trim() : null,
    ref: flags.has('ref') ? String(flags.get('ref')).trim() : null,
    why: String(flags.get('why') ?? '').trim(),
    next: flags.has('next') ? String(flags.get('next')).trim() : null,
    handoff: flags.has('handoff') ? String(flags.get('handoff')).trim() : null,
    author: String(flags.get('author') ?? '').trim(),
  };
  if (READS_AS_USER.test(opts.author)) throw new Refusal('bad-author', `own: --author ${JSON.stringify(opts.author)} reads as the user — an owned decision is the agent's and is recorded as one`);
  await assertNoLeak(['why', 'next', 'handoff', 'author', 'ref', 'chose'].map((k) => ({ label: `--${k}`, text: opts[k] })), `own ${id}`);

  const detail = readTicket(root, id);
  const file = detail.file;
  const base = path.basename(file);
  if (flags.has('rev')) assertFresh(file, flags.get('rev'));
  if (ticketAnswerState(detail.markdown, file)) {
    throw new Refusal('answered', `own: ${id}'s decision is already answered (or adopted) — there is nothing left for an agent to own`);
  }
  const parsed = parseTicket(detail.markdown, { file: base, mode: 'auto' });
  const refExists = (ref) => {
    if (TICKET_ID_RE.test(ref)) { try { readTicket(root, ref); return true; } catch { return false; } }
    return detail.markdown.includes(ref); // an answer id recorded on this ticket
  };

  let next;
  let logText;
  let legacy = false;
  if (parsed.format === 'block' && parsed.record) {
    const refusal = ownRefusal(parsed.record, opts, { refExists });
    if (refusal) throw new Refusal(refusal.code, `own: ${id} — ${refusal.message}; nothing was written`);
    const { record } = ownRecord(parsed.record, { ...opts, today: TODAY(), askedOn: lastDeclaredOn(detail.markdown) });
    record.owner = 'unassigned';
    const v = validateTicket(record, { file: base });
    if (!v.ok) throw new Refusal('invalid-ticket', `own: ${id} would fail validateTicket (${v.violations.length} violation(s)) — nothing was written`, v.violations);
    const { body } = extractTicketBlock(detail.markdown);
    next = (entry) => formatTicket(record, body.replace(/\s*$/, '\n') + entry);
  } else {
    // A legacy prose card: there is no record to move, so the decision stays in
    // its prose section and the typed log entry plus the Owner cell carry the act.
    legacy = true;
    if (/\*\*Decision reopened:\*\*/.test(detail.markdown)) {
      throw new Refusal('reopened-by-user', `own: the user reopened an agent decision on ${id} — it is theirs now; nothing was written`);
    }
    if (!(await openDecisionOn(root, detail))) throw new Refusal('no-open-decision', `own: ${id} has no open decision on the Needs-You rail`);
    if (!ticketDecision(detail.markdown)) throw new Refusal('no-open-decision', `own: ${id} has no parseable decision`);
    const stub = { decision: { mode: 'single', options: [] }, success_criteria: [] };
    const r = ownRefusal(stub, { ...opts, chose: null }, { refExists });
    if (r && !['missing-arg', 'bad-choice', 'not-recommendation'].includes(r.code)) throw new Refusal(r.code, `own: ${id} — ${r.message}; nothing was written`);
    if (!opts.why || !opts.author || !['settled', 'verify-owed', 'judgement', 'recommendation'].includes(opts.basis)) {
      throw new Refusal('bad-basis', 'own: a legacy prose card takes --basis=settled|verify-owed|judgement|recommendation with --why and --author (and --ref for settled)');
    }
    if (opts.basis === 'settled' && !(opts.ref && refExists(opts.ref))) throw new Refusal('bad-ref', 'own: --basis=settled needs --ref naming what settled it');
    next = (entry) => detail.markdown.replace(/\s*$/, '\n') + entry;
  }
  const sentence = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);
  logText = `Decided by the agent, not by you. Basis: ${opts.basis}${opts.ref ? ` (${opts.ref})` : ''}.`
    + (opts.chose ? ` Chose: ${opts.chose}.` : '')
    + ` Why: ${sentence(opts.why)}`
    + (opts.next ? ` Next: ${sentence(opts.next)}` : '')
    + (opts.handoff ? ` Still yours: ${sentence(opts.handoff)}` : '')
    + ' You can reopen this decision from the ticket view.';
  const entry = composeLogEntry(logText, { author: opts.author, label: 'Decided by agent (own)' });
  withTicketLock(file, () => { assertFresh(file, detail.rev); fs.writeFileSync(file, next(entry)); });

  let ownerCell = null;
  try {
    ownerCell = setBoardOwner(root, id, 'unassigned').owner;
  } catch (err) {
    if (err instanceof TicketError) throw new Refusal('no-open-row', `own: the decision was recorded but ${err.message}`);
    throw err;
  }
  genBoard(boardDirOf(root));
  return {
    verb: 'own', id, legacy, file: rel(root, file), rev: currentRev(file), basis: opts.basis, chose: opts.chose,
    next: opts.next, handoff: opts.handoff, owner_cell: ownerCell, appended: entry,
    index_row: indexRowOf(root, id), board: await boardReport(root, { warns: 'summary' }),
  };
}

/* ──────────────────────────────────────────────────── contract (FEAT-215, advisory) */

const CONTRACT_FLAGS = ['id', 'user-words', 'acceptance', 'derived-acceptance', 'threat-model', 'session', 'origin', 'author', 'amend', 'why'];

/**
 * `contract` — FEAT-215. Declare a ticket's CLOSURE CONTRACT once, at work start: the user's
 * request quoted verbatim (`--user-words`, repeatable), the acceptance test (`--acceptance` = the
 * user's own words, checked verbatim; `--derived-acceptance` = an agent's observable reading of
 * them, labelled derived), the threat model, and the transcript ref (`--session`, else
 * $ORCHARD_SESSION / $CLAUDE_CODE_SESSION_ID). Declaring it ENROLS the ticket for measurement.
 *
 * Written to `<board>/contracts/<ID>.json`, never into the ticket record; no proof reader reads
 * it. Since FEAT-215 decision A (d5661e78) ONE writer does: `verified --contract-pass` records a
 * raw-BROKEN run whose every finding is deferred under it as a HOLDS (see CC.contractPassCheck). Write-once; `--amend --why` needs at least one
 * NEW user quote that is found verbatim in the named session (a changed request comes from the
 * user, not from the fixer). Quotes are checked against the session's own user messages (tool
 * results and server-injected briefings excluded); a session whose transcript cannot be found is
 * recorded `words: unchecked` and shown that way — never a silent pass. A quote that IS checked
 * and not found is refused.
 */
async function verbContract(root, flags) {
  assertKnownFlags(flags, CONTRACT_FLAGS, 'contract');
  const repeated = [...new Set(flags.repeated)].filter((k) => !['user-words', 'acceptance', 'derived-acceptance'].includes(k));
  if (repeated.length) throw new Refusal('repeated-flag', `contract: --${repeated.join(', --')} given more than once`);
  for (const k of CONTRACT_FLAGS) {
    if ((flags.all.get(k) ?? []).some((v) => /[\r\n\u2028\u2029]/.test(String(v)))) throw new Refusal('multi-line', `contract: --${k} must be a single line (give several quotes as repeated flags)`);
  }
  const { readTicket, appendNote, currentRev } = await ticketsApi();
  const id = assertId(flags.get('id'), '--id');
  const detail = readTicket(root, id); // 404 if there is no such ticket
  const all = (k) => (flags.all.get(k) ?? []).map((v) => String(v).trim()).filter(Boolean);
  const origin = flags.has('origin') ? assertEnum(flags.get('origin'), CC.ORIGINS, '--origin') : 'user';
  const threatModel = flags.has('threat-model') ? assertEnum(flags.get('threat-model'), CC.THREAT_MODELS, '--threat-model') : 'careless-agent';
  const userWords = all('user-words');
  const userAcc = all('acceptance');
  const derivedAcc = all('derived-acceptance');
  const author = String(flags.get('author') ?? '').trim();
  const amend = flags.has('amend');
  const why = String(flags.get('why') ?? '').trim();
  const session = String(flags.get('session') ?? process.env.ORCHARD_SESSION ?? process.env.CLAUDE_CODE_SESSION_ID ?? '').trim() || null;
  if (!author) throw new Refusal('missing-arg', 'contract: --author=<who heard the user, e.g. "orchestrator"> is required');
  if (origin === 'agent' && (userWords.length || userAcc.length)) throw new Refusal('bad-shape', 'contract: --origin=agent is an agent-found defect — it has no user words; give --derived-acceptance only');
  if (origin === 'user' && !userWords.length) throw new Refusal('bad-shape', 'contract: give the user\'s request verbatim with --user-words="…" (repeat for several quotes), or --origin=agent for an agent-found defect');
  if (!userAcc.length && !derivedAcc.length) throw new Refusal('bad-shape', 'contract: give at least one --acceptance (the user\'s own test, verbatim) or --derived-acceptance (an observable test read from their words)');
  if (threatModel === 'adversarial' && origin !== 'user') throw new Refusal('bad-shape', 'contract: --threat-model=adversarial must come from the user\'s own words (origin user)');
  if (amend && why.length < 10) throw new Refusal('missing-arg', 'contract: --amend needs --why="what the user newly said" (at least 10 characters)');
  if (!amend && flags.has('why')) throw new Refusal('bad-shape', 'contract: --why goes with --amend');
  await assertNoLeak([...userWords, ...userAcc, ...derivedAcc, author, why].map((text, i) => ({ label: `contract value ${i + 1}`, text })), `contract ${id}`);

  const prev = CC.readContract(boardDirOf(root), id);
  if (prev.problems.length) throw new Refusal('contract-unreadable', `contract: ${id}'s existing contract file is invalid — nothing was written`, prev.problems);
  if (prev.contract && !amend) throw new Refusal('already-declared', `contract: ${id} already has a contract (declared ${prev.contract.declared_at} by ${prev.contract.declared_by}); a changed request is --amend --why with the user's NEW words`);
  if (!prev.contract && amend) throw new Refusal('nothing-to-amend', `contract: ${id} has no contract yet — declare it without --amend`);

  // FEAT-215 r4: an amendment carries forward quotes the previous contract already checked; only
  // the NEW words are checked against --session (they are usually in a later session).
  // Not carried when the previous check ran against an agent-started session (re-checked instead).
  const carry = amend && prev.contract?.source?.words === 'checked' && !(prev.contract.source.session && CC.isLaneSession(prev.contract.source.session));
  const carriedWords = carry ? new Set(prev.contract.user_words) : new Set();
  const carriedAcc = carry ? new Set(prev.contract.acceptance.filter((a) => a.source === 'user').map((a) => a.text)) : new Set();
  const quotes = [...userWords.filter((w) => !carriedWords.has(w)), ...userAcc.filter((a) => !carriedAcc.has(a))];
  const check = origin === 'agent' ? { words: 'not-applicable', message: null, missing: [], files: [] } : CC.checkUserWords(session, quotes);
  if (check.words === 'lane-session') {
    throw new Refusal('lane-session', `contract: session ${session} was started by an agent (a dispatched lane): its "user" turns are a briefing, not the user's words — declare from the user's own session, or pass --session=<the session where the user said it>; nothing was written`);
  }
  if (check.files.length && check.missing.length) {
    throw new Refusal('not-verbatim', `contract: ${check.missing.length} quote(s) are not in any of the user's own messages in session ${session} — quote the user exactly (whitespace may differ); nothing was written`, check.missing.map((q) => JSON.stringify(q)));
  }
  if (amend) {
    const fresh = userWords.filter((w) => !prev.contract.user_words.includes(w));
    if (!fresh.length) throw new Refusal('amend-without-new-words', 'contract: an amendment must quote user words that are not already in the contract');
    if (check.words !== 'checked') throw new Refusal('amend-unchecked', `contract: an amendment's new words must be found verbatim in the user's session (${session ?? 'no session given'}: transcript not found) — nothing was written`);
  }
  const c = CC.buildContract({
    ticket: id, origin, userWords,
    acceptance: [...userAcc.map((text) => ({ text, source: 'user' })), ...derivedAcc.map((text) => ({ text, source: 'derived' }))],
    threatModel, session, message: check.message, words: check.words, declaredBy: author,
  });
  const probs = CC.contractProblems(c);
  if (probs.length) throw new Refusal('bad-shape', `contract: ${id} — the contract is not valid; nothing was written`, probs);

  const file = CC.contractFile(boardDirOf(root), id);
  const doc = prev.contract
    ? { schema: 'orchard-closure-contract-file/1', ticket: id, enrolled_at: prev.enrolled_at, current: c, history: [...prev.history, { ...prev.contract, superseded_at: c.declared_at, why }] }
    : { schema: 'orchard-closure-contract-file/1', ticket: id, enrolled_at: c.declared_at, current: c, history: [] };
  doc.seal = CC.contractSeal(doc);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  if (!prev.contract && fs.existsSync(file)) { fs.rmSync(tmp, { force: true }); throw new Refusal('already-declared', `contract: ${id} was declared concurrently — nothing was written`); }
  fs.renameSync(tmp, file);

  const words = c.source.words === 'checked' ? 'quotes checked verbatim against the session' : c.source.words === 'unchecked' ? 'quotes NOT checked (transcript not found)' : 'agent-found, no user words';
  const note = `${amend ? 'Closure contract amended' : 'Closure contract declared; ticket enrolled for FEAT-215 measurement'} (FEAT-215 decision A: a run recorded under it with verified --contract-pass counts as HOLDS). ${c.acceptance.length} acceptance item(s), threat model ${c.threat_model}, ${words}; hash ${c.hash.slice(0, 12)}.${amend ? ` Why: ${why}` : ''}`;
  const { appended } = appendNote(root, id, note, currentRev(detail.file), { author, label: 'Closure contract' });
  // r13 (orchestrator decision b): a pass judged under the superseded contract stops counting at
  // READ time (ticketVerifications compares its contract_hash with the current one); nothing in the
  // ticket record is rewritten here.
  return { verb: 'contract', id, file: rel(root, file), amended: amend, contract: c, enrolled_at: doc.enrolled_at, appended };
}

/* ──────────────────────────────────────────────────────── withdraw (BUG-263) */

const WITHDRAW_FLAGS = ['id', 'reason', 'decided', 'author', 'rev'];

/**
 * `withdraw` — BUG-263. An agent filed a Decide card as the USER's (a hard-stop
 * card, so `own` refuses it and only the user can clear it) but the decision was
 * actually the agent's own call, already made and built, and neither card option
 * matches what shipped. `decide --replace` only swaps the question; `update` hides
 * the card; the answer routes refuse an agent (BUG-258). This is the honest take-
 * back: it records the agent's decision as its OWN (a typed owned-decision entry,
 * never a user answer) with the reason and what was decided, closes the card from
 * the Decide rail, and leaves the user a one-click Reopen — the user's authority is
 * preserved, the stop is not laundered into an easier class.
 *
 * Refused: a decision the user already answered or adopted (that is the user's, and
 * only the user reopens it), one the user reopened, a missing reason/decided, an
 * author that reads as the user, and a legacy prose or unreadable ticket. The
 * record and its log entry land in ONE locked, rev-checked write; INDEX after.
 */
async function verbWithdraw(root, flags) {
  assertKnownFlags(flags, WITHDRAW_FLAGS, 'withdraw');
  const repeated = [...new Set(flags.repeated)];
  if (repeated.length) throw new Refusal('repeated-flag', `withdraw: --${repeated.join(', --')} given more than once`);
  for (const k of WITHDRAW_FLAGS) {
    if ((flags.all.get(k) ?? []).some((v) => /[\r\n\u2028\u2029]/.test(String(v)))) throw new Refusal('multi-line', `withdraw: --${k} must be a single line`);
  }
  const api = await ticketsApi();
  const { readTicket, setBoardOwner, assertFresh, currentRev, composeLogEntry, TicketError } = api;
  const { ticketAnswerState } = await boardApi();
  const id = assertId(flags.get('id'), '--id');
  const opts = {
    reason: String(flags.get('reason') ?? '').trim(),
    decided: String(flags.get('decided') ?? '').trim(),
    author: String(flags.get('author') ?? '').trim(),
  };
  if (READS_AS_USER.test(opts.author)) throw new Refusal('bad-author', `withdraw: --author ${JSON.stringify(opts.author)} reads as the user — a withdrawal is the agent's own act and is recorded as one`);
  await assertNoLeak(['reason', 'decided', 'author'].map((k) => ({ label: `--${k}`, text: opts[k] })), `withdraw ${id}`);

  const detail = readTicket(root, id);
  const file = detail.file;
  const base = path.basename(file);
  if (flags.has('rev')) assertFresh(file, flags.get('rev'));

  // THE INVARIANT: a withdrawal may NEVER touch a decision the user answered or
  // adopted. ticketAnswerState is the ONE reader of answered-state (FEAT-166 r3);
  // an agent can never create or erase an answer, so a user-answered card is
  // refused here before anything is written.
  if (ticketAnswerState(detail.markdown, file)) {
    throw new Refusal('answered', `withdraw: ${id}'s decision is already answered (or adopted) by you — an agent cannot withdraw your answer; reopening it is yours`);
  }
  const parsed = parseTicket(detail.markdown, { file: base, mode: 'auto' });
  if (parsed.format !== 'block' || !parsed.record) {
    throw new Refusal('legacy-ticket', `withdraw: ${id} has no record decision to withdraw (legacy prose ticket, or an unreadable record) — nothing was written`);
  }
  // FAIL CLOSED on a user answer whose verification source is tampered. ticketAnswerState
  // (above) and withdrawRefusal's decision.answers scan (below) both fall back to
  // PENDING when a seal store is damaged/key-unreadable or the frozen snapshot is
  // unpinned — so a withdrawal that trusted only them would CLOSE a card carrying a
  // genuine user answer and ERASE it (clean-room verify r2/r4). The user-answer DISPLAY
  // heading, by contrast, lives in the ticket markdown itself (the server writes one on
  // every answer, FEAT-166 r3) and no store tamper can remove it. Refuse if any
  // user-answer-shaped heading is BOUND to the CURRENT decision — by its
  // `· decision <id>` envelope, or null===null for a legacy id-less decision. Fenced
  // headings are included: a false refusal is safe (the user still decides); erasing an
  // answer is not. Bound-only, so a heading from a SUPERSEDED decision never false-refuses.
  const curDecisionId = (parsed.record.decision && parsed.record.decision.id) ?? null;
  const ANSWER_AUTHOR_RE = /^you\s+\((?:answer|follow-?up|question|counter|via Needs-You rail)/i;
  const HEADING_DECISION_RE = /·\s*decision\s+([A-Za-z0-9][A-Za-z0-9._-]*)\s*\)\s*$/i;
  // Match an answer heading bound to the CURRENT decision (id, or both-null legacy),
  // OR any id-LESS (pre-FEAT-166-r2 / legacy) answer heading. The latter matters
  // because withdraw sets decision:null, which turns the ticket's decision key back
  // to `none` — and a pre-r3 frozen/ledger answer keyed `none` then RE-BINDS,
  // resurrecting a stale user answer the withdrawal would otherwise mask (clean-room
  // verify r5: ARCH-010/011/007/004). A heading proven to belong to a SUPERSEDED
  // id-bearing decision does not re-bind (its answer moved to decision_history under
  // its own id), so it is correctly allowed.
  const answeredHeading = activityHeadings(detail.markdown, { includeFenced: true })
    .some((h) => {
      if (!ANSWER_AUTHOR_RE.test(h.author)) return false;
      const hid = HEADING_DECISION_RE.exec(h.author)?.[1] ?? null;
      return hid === curDecisionId || hid === null;
    });
  if (answeredHeading) {
    throw new Refusal('answered', `withdraw: ${id} carries a user reply on a decision (an Activity-log answer heading) — only the user reopens it; an agent never withdraws a decision the user answered, even when the seal store or frozen snapshot cannot be verified`);
  }
  const refusal = withdrawRefusal(parsed.record, opts);
  if (refusal) throw new Refusal(refusal.code, `withdraw: ${id} — ${refusal.message}; nothing was written`);
  const { record } = withdrawRecord(parsed.record, { ...opts, today: TODAY(), askedOn: lastDeclaredOn(detail.markdown) });
  record.owner = 'unassigned';
  const v = validateTicket(record, { file: base });
  if (!v.ok) throw new Refusal('invalid-ticket', `withdraw: ${id} would fail validateTicket (${v.violations.length} violation(s)) — nothing was written`, v.violations);
  const { body } = extractTicketBlock(detail.markdown);
  const sentence = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);
  const logText = 'Withdrawn by the agent, not answered by you. This card was filed as yours, but the decision was the agent\'s own call — already made and built — and neither card option matched what shipped.'
    + ` Decided: ${sentence(opts.decided)}`
    + ` Reason: ${sentence(opts.reason)}`
    + ' You can reopen this decision from the ticket view.';
  // Label matches `own`'s (`Decided by agent (own)`) so the reopen route's legacy
  // guard and the test-support rewind read a withdrawal identically; on a record
  // ticket (the only kind withdraw writes) the reopen reads the typed entry anyway.
  const entry = composeLogEntry(logText, { author: opts.author, label: 'Decided by agent (own)' });
  withTicketLock(file, () => { assertFresh(file, detail.rev); fs.writeFileSync(file, formatTicket(record, body.replace(/\s*$/, '\n') + entry)); });

  let ownerCell = null;
  try {
    ownerCell = setBoardOwner(root, id, 'unassigned').owner;
  } catch (err) {
    if (err instanceof TicketError) throw new Refusal('no-open-row', `withdraw: the decision was recorded but ${err.message}`);
    throw err;
  }
  genBoard(boardDirOf(root));
  return {
    verb: 'withdraw', id, file: rel(root, file), rev: currentRev(file),
    decided: opts.decided, reason: opts.reason, owner_cell: ownerCell, appended: entry,
    index_row: indexRowOf(root, id), board: await boardReport(root, { warns: 'summary' }),
  };
}

/* ─────────────────────────────────────────────────────────── adopt (FEAT-184) */

const ADOPT_FLAGS = ['id', 'delegation', 'option', 'note', 'author'];

/**
 * `adopt` — record that an AGENT chose a decision's own recommendation under a
 * delegation the USER recorded on the dashboard (FEAT-184). It is a thin client of
 * the server's adopt route (POST /api/projects/:id/tickets/:tid/adopt), which is the
 * one writer: it checks the delegation is live and covers this ticket, that the
 * option is the recommendation, and writes a typed `agent-under-delegation` entry
 * naming the delegation — never a user answer. This tool signs and writes nothing
 * itself. With no delegation for the ticket, there is nothing to adopt: leave the
 * Decide card to the user (`GET /api/projects/:id/delegations` lists them).
 *
 * The server is found at ORCHARD_URL, else http://127.0.0.1:$PORT (default 4317);
 * the project by the board root's real path.
 */
async function verbAdopt(root, flags) {
  assertKnownFlags(flags, ADOPT_FLAGS, 'adopt');
  const id = assertId(flags.get('id'), '--id');
  const delegation = String(flags.get('delegation') ?? '').trim();
  if (!delegation) {
    throw new Refusal('missing-arg', 'adopt: --delegation=<id> is required — an adoption always names the delegation the USER recorded', [
      'With no recorded delegation covering this ticket, do not adopt: the decision is the user\'s (leave the Decide card).',
      'The user records one on the dashboard (Decide card → "Delegate to agents"); list them: GET /api/projects/<project>/delegations.',
    ]);
  }
  const author = String(flags.get('author') ?? '').trim();
  if (!author) throw new Refusal('missing-arg', 'adopt: --author=<the agent adopting, e.g. "worker (FEAT-182 fixing r1)"> is required');
  if (READS_AS_USER.test(author) || /[\r\n\u2028\u2029]/.test(author)) {
    throw new Refusal('bad-author', `adopt: --author ${JSON.stringify(author)} reads as the user (or spans lines) — an adoption is an agent's act and is recorded as one`);
  }
  const base = String(process.env.ORCHARD_URL || `http://127.0.0.1:${process.env.PORT || 4317}`).replace(/\/+$/, '');
  let projects;
  try {
    const r = await fetch(`${base}/api/projects`);
    projects = (await r.json())?.projects ?? [];
  } catch (err) {
    throw new Refusal('no-server', `adopt: cannot reach the Orchard server at ${base} (${err.message}) — the server is the one writer of an adoption`);
  }
  const realRoot = (() => { try { return fs.realpathSync(root); } catch { return path.resolve(root); } })();
  const proj = projects.find((pp) => { try { return fs.realpathSync(pp.hostPath) === realRoot; } catch { return false; } });
  if (!proj) throw new Refusal('no-project', `adopt: no Orchard project at ${realRoot} on ${base}`);
  const body = { delegation_id: delegation, author };
  if (flags.has('option')) body.option = String(flags.get('option')).trim();
  if (flags.has('note')) body.note = String(flags.get('note'));
  const r = await fetch(`${base}/api/projects/${encodeURIComponent(proj.id)}/tickets/${encodeURIComponent(id)}/adopt`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  let d = null;
  try { d = await r.json(); } catch { /* not json */ }
  if (!r.ok || !d?.ok) throw new Refusal(d?.code || `http-${r.status}`, `adopt: ${d?.error || `the server answered ${r.status}`}`);
  return { verb: 'adopt', id, project: proj.id, adopted: d.adopted, appended: d.appended, board_error: d.board_error ?? null };
}

/* ──────────────────────────────────────────────────────── chat-answer (FEAT-218) */

const CHAT_ANSWER_FLAGS = ['id', 'session', 'message', 'quote'];

/**
 * `chat-answer` — record a decision the USER stated in chat ("215 a"), cited by
 * reference: --session=<sdk session id> --message=<the message's uuid> --quote='<verbatim
 * span>'. A thin client of the server's chat-answer route, which is the one writer: it
 * accepts the reference only when that exact message is in the server's chat ledger (what
 * the user submitted through Orchard's composer — never an agent prompt or a transcript
 * line), the quote is verbatim in it, and the user's words there name this ticket and
 * exactly one option. The answer is the USER's (via chat, linked to the message); the user
 * changes it on the card. Anything ambiguous is refused: leave the card to the user.
 */
async function verbChatAnswer(root, flags) {
  assertKnownFlags(flags, CHAT_ANSWER_FLAGS, 'chat-answer');
  const id = assertId(flags.get('id'), '--id');
  const session = String(flags.get('session') ?? '').trim();
  const uuid = String(flags.get('message') ?? '').trim();
  const span = String(flags.get('quote') ?? '');
  if (!session || !uuid || !span.trim()) {
    throw new Refusal('missing-arg', 'chat-answer: --session=<session id> --message=<message uuid> --quote=\'<the user\'s words, verbatim>\' are all required', [
      'The message uuid is the transcript entry\'s `uuid` of the user\'s own message (not a tool result or your prompt).',
    ]);
  }
  const base = String(process.env.ORCHARD_URL || `http://127.0.0.1:${process.env.PORT || 4317}`).replace(/\/+$/, '');
  let projects;
  try {
    const r = await fetch(`${base}/api/projects`);
    projects = (await r.json())?.projects ?? [];
  } catch (err) {
    throw new Refusal('no-server', `chat-answer: cannot reach the Orchard server at ${base} (${err.message}) — the server is the one writer of an answer`);
  }
  const realRoot = (() => { try { return fs.realpathSync(root); } catch { return path.resolve(root); } })();
  const proj = projects.find((pp) => { try { return fs.realpathSync(pp.hostPath) === realRoot; } catch { return false; } });
  if (!proj) throw new Refusal('no-project', `chat-answer: no Orchard project at ${realRoot} on ${base}`);
  const r = await fetch(`${base}/api/projects/${encodeURIComponent(proj.id)}/tickets/${encodeURIComponent(id)}/chat-answer`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session, uuid, span }),
  });
  let d = null;
  try { d = await r.json(); } catch { /* not json */ }
  if (!r.ok || !d?.ok) throw new Refusal(d?.code || `http-${r.status}`, `chat-answer: ${d?.error || `the server answered ${r.status}`}`);
  return { verb: 'chat-answer', id, project: proj.id, chose: d.answer?.chose ?? null, rule: d.chat?.rule ?? null, ref: d.chat?.ref ?? null, appended: d.appended, board: d.board?.ok ?? null };
}

/* ─────────────────────────────────────────────────────────────── committing */

const COMMIT_FLAGS = ['ids', 'message'];

/**
 * `stdout` is RAW, deliberately. `git status --porcelain` puts the two status
 * columns in the first two characters, so a leading space is DATA: trimming the
 * output turned ` M docs/bugs/X.md` into `M docs/bugs/X.md`, and the fixed-width
 * slice below then reported the file as `ocs/bugs/X.md`. Callers that want a
 * single token trim that token, not the stream.
 */
function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout || '', stderr: (r.stderr || '').trim() };
}

/**
 * The gate, by its EXIT STATUS (BUG-102). `npm run gate` IS scripts/gate.mjs;
 * it is spawned directly and `status` is read off the child — there is no shell,
 * so there is no pipeline whose last command could mask a failure. This is the
 * clause that makes the whole tool honest: a red gate returns the gate's own
 * failing lines and no commit happens.
 */
function runGate(root) {
  // FEAT-106: onboard consolidates the gate under `.orchard/`; Orchard's own
  // repo keeps it at `scripts/gate.mjs`. Prefer the consolidated location, fall
  // back to the legacy one, so both a migrated target and Orchard itself resolve.
  const orchardGate = path.join(root, '.orchard', 'gate.mjs');
  const legacyGate = path.join(root, 'scripts', 'gate.mjs');
  const gate = fs.existsSync(orchardGate) ? orchardGate : legacyGate;
  if (!fs.existsSync(gate)) {
    return { ran: false, ok: false, status: null, output: `no gate at ${rel(root, legacyGate)} or ${rel(root, orchardGate)} — refusing to commit without one` };
  }
  const r = spawnSync(process.execPath, [gate], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ran: true, ok: r.status === 0, status: r.status, output: ((r.stdout || '') + (r.stderr || '')).trim() };
}

async function verbCommit(root, flags) {
  assertKnownFlags(flags, COMMIT_FLAGS, 'commit');
  const message = String(flags.get('message') ?? '').trim();
  if (!message) throw new Refusal('missing-arg', 'commit: --message=<what this change is> is required');
  const idsRaw = csv(flags.get('ids') ?? '');
  if (!idsRaw.length) {
    throw new Refusal('missing-arg', 'commit: --ids=<the tickets this commit is about> is required', [
      'There is deliberately no "commit whatever is dirty" mode. An explicit file list is the rule',
      '(WA §J), and a blanket stage once swept BUG-004\'s uncommitted code into an unrelated commit.',
    ]);
  }
  const ids = idsRaw.map((i) => assertId(i, '--ids'));

  const { readTicket } = await ticketsApi();
  const dir = boardDirOf(root);

  // 1. The board owns its own rows: reconcile BEFORE checking, so the row this
  //    commit carries is the derived one rather than whatever was left behind.
  genBoard(dir);
  const board = await boardReport(root);
  if (!board.clean) {
    throw new Refusal('board-drift', `commit: the board has ${board.fails.length} drift problem(s) — refusing to commit a broken board`, board.fails);
  }

  // 2. The paths. Derived from the ids, never accepted from the caller, and
  //    asserted to sit inside docs/bugs/ before anything is staged.
  const wanted = [path.join(dir, 'INDEX.md')];
  for (const id of ids) wanted.push(readTicket(root, id).file);
  for (const p of wanted) {
    if (!path.resolve(p).startsWith(path.resolve(dir) + path.sep)) {
      throw new Refusal('path-escape', `commit: ${rel(root, p)} is outside the board directory — refusing`);
    }
  }

  const status = git(root, ['status', '--porcelain', '--', dir]);
  if (status.status !== 0) throw new Refusal('git-failed', `commit: git status failed — ${status.stderr}`);
  const dirty = new Set(
    status.stdout.split('\n').filter((l) => l.length > 3)
      // `XY <path>` — the path starts at column 3. A rename reads `R  old -> new`;
      // only the destination is a path this tool could have written.
      .map((l) => l.slice(3).replace(/^.* -> /, '').trim().replace(/^"|"$/g, ''))
      .map((p) => path.resolve(root, p)),
  );
  const staged = wanted.filter((p) => dirty.has(path.resolve(p))).map((p) => rel(root, p));
  const leftBehind = [...dirty].filter((p) => !wanted.some((w) => path.resolve(w) === p)).map((p) => rel(root, p));
  if (!staged.length) {
    throw new Refusal('nothing-to-commit', 'commit: none of the named tickets (or INDEX.md) has an uncommitted change', [
      leftBehind.length ? `Other uncommitted board paths, left alone: ${leftBehind.join(', ')}` : 'The board directory is clean.',
    ]);
  }

  // FEAT-176: a commit is a moment the user looks — warn (stderr, never refuse)
  // when a finished lane's work is gone from the live tree.
  warnIfLaneWorkLost({ top: root });

  // 3. The gate. Exit status, read directly.
  const gate = runGate(root);
  if (!gate.ok) {
    throw new Refusal('gate-failed', `commit: the gate exited ${gate.status} — nothing was committed`, gate.output.split('\n'));
  }

  // 4. Stage the EXPLICIT list — never `-A`, never `.`. A newly filed ticket is
  //    untracked, and `git commit --only` refuses a pathspec git has never seen
  //    ("did not match any file(s) known to git"), so the add is what makes a new
  //    ticket committable at all. It names every path individually, so a
  //    concurrent lane's dirty files cannot ride along.
  const add = git(root, ['add', '--', ...staged]);
  if (add.status !== 0) throw new Refusal('git-failed', `commit: git add exited ${add.status}`, [add.stderr]);
  // `--only` with the same explicit list: whatever else happens to be in the
  // index is left in it, not committed.
  const c = git(root, ['commit', '--only', '-m', message, '--', ...staged]);
  if (c.status !== 0) {
    throw new Refusal('git-failed', `commit: git commit exited ${c.status}`, [c.stdout.trim(), c.stderr].filter(Boolean));
  }
  const sha = git(root, ['rev-parse', '--short', 'HEAD']).stdout.trim();

  return {
    verb: 'commit', commit: sha, message, staged,
    left_uncommitted: leftBehind,
    gate: { passed: true, status: gate.status },
    board,
  };
}

/* ────────────────────────────────────────────────────────────────────── CLI */

const VERBS = {
  query: verbQuery,
  check: verbCheck,
  reconcile: verbReconcile,
  file: verbFile,
  update: verbUpdate,
  verified: verbVerified,
  decide: verbDecide,
  own: verbOwn,
  withdraw: verbWithdraw,
  adopt: verbAdopt,
  'chat-answer': verbChatAnswer, // FEAT-218
  contract: verbContract,
  commit: verbCommit,
};

/**
 * The programmatic entry point. Returns `{ ok, ... }` and NEVER throws for a
 * refusal — a caller in a restricted profile has no stderr to read, so the
 * reason has to be in the value.
 */
export async function boardTool(argv, opts = {}) {
  // BUG-303 — never default to the tool's install dir: explicit root > ORCHARD_BOARD_TOOL_ROOT > the
  // nearest board above cwd; else refuse (a different project's cwd must not write Orchard's board).
  let root;
  if (opts.root) root = path.resolve(opts.root);
  else {
    const r = resolveBoardRoot();
    if (!r) {
      let cwd; try { cwd = process.cwd(); } catch { cwd = '(the current directory no longer exists)'; }
      return { ok: false, refusal: { code: 'no-board-root', message: `no board found from cwd ${cwd} (no docs/bugs or .orchard/bugs in it or any parent) and ORCHARD_BOARD_TOOL_ROOT is not set; run from inside the project, or set ORCHARD_BOARD_TOOL_ROOT=<project root>`, detail: [] } };
    }
    root = r.root;
  }
  const { verb, flags, unknown } = parseArgs(argv);
  if (!Object.prototype.hasOwnProperty.call(VERBS, verb)) {
    return {
      ok: false,
      refusal: {
        code: 'unknown-verb',
        message: verb ? `unknown verb ${JSON.stringify(verb)}` : 'no verb given',
        detail: [`verbs: ${Object.keys(VERBS).join(' | ')}`],
      },
    };
  }
  if (unknown.length) {
    return {
      ok: false,
      refusal: {
        code: 'bad-argument',
        message: `${verb}: arguments must be --flag=value; got ${unknown.map((u) => JSON.stringify(u)).join(' ')}`,
        detail: ['This tool takes no positional arguments, no paths and no shell commands.'],
      },
    };
  }
  try {
    const out = await VERBS[verb](root, flags);
    return { ok: true, ...out };
  } catch (err) {
    if (err instanceof Refusal) {
      return { ok: false, verb, refusal: { code: err.code, message: err.message, detail: err.detail } };
    }
    // A TicketError carries its own status (404 no such ticket, 409 the file moved
    // under us). It is a refusal too, and its message is already the reason.
    if (err && typeof err.status === 'number' && typeof err.message === 'string') {
      return { ok: false, verb, refusal: { code: `ticket-${err.status}`, message: err.message, detail: err.rev ? [`current rev: ${err.rev}`] : [] } };
    }
    return { ok: false, verb, refusal: { code: 'error', message: String(err?.message ?? err), detail: [] } };
  }
}

async function main() {
  const out = await boardTool(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  process.exit(out.ok ? 0 : (out.refusal?.code === 'unknown-verb' || out.refusal?.code === 'bad-argument' ? 2 : 1));
}

const isMain = process.argv[1] && url.pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) main();

export { Refusal, ownerOfCell, composeBody, fillDefaults };
