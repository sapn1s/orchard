#!/usr/bin/env node
/**
 * FEAT-126 Step 1 — the DECLARED request binding + the server-owned store.
 *
 *   node scripts/verify-feat-126-requests-store.mjs
 *
 * WHAT IS BEING PROVEN (not "a parser parses"):
 *  1. The request is a DECLARED fact on two surfaces the orchestrator already
 *     writes — a `request=REQ-N` key on the `Dispatch:` line, and a leading
 *     `orchard-request` fenced block — read with the SAME two strictnesses the
 *     dispatch grammar uses (a quote inside a fence declares nothing; two
 *     declarations that disagree yield nothing / a gap, never a guess).
 *  2. The store holds ONLY the binding (id + title + source + tickets). It has
 *     NO status field — the keystone that makes the surface unable to go stale.
 *  3. The live JOIN (public/lib/requests-view.js) computes execution and
 *     completion as TWO INDEPENDENT READS, and MUTATING the board moves the row
 *     with it — the view has no cached copy to disagree from. The invariant:
 *     0 running lanes + an open ticket is NEVER "done".
 *  4. The store is written while it is read (another session's turn writes
 *     concurrently), so a PARTIAL/TRUNCATED read must yield the last intact
 *     ledger or an empty one — never a thrown error, never a wrong value.
 *
 * REAL vs SYNTHETIC: the store + parsers run for real against a scratch data dir
 * (CLAUDE_STATION_DATA). The assistant-frame text and board payloads are
 * SYNTHETIC but shaped like a busy real session — several requests, mixed
 * running/idle/died/verified, a missing ticket, a quoted grammar example.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseDispatchDeclaration,
  formatDispatchDeclaration,
} from '../scripts/lib/cost-model.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

let pass = 0;
const fails = [];
function T(name, fn) {
  try { fn(); pass++; console.log(`  ok   ${name}`); }
  catch (err) { fails.push(name); console.log(`  FAIL ${name}\n       ${err?.message ?? err}`); }
}

// Scratch data dir so the real store never touches the user's live one.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'feat126-'));
process.env.CLAUDE_STATION_DATA = scratch;

const requests = await import(path.join(ROOT, 'src', 'server', 'requests.ts'));
const view = await import(path.join(ROOT, 'public', 'lib', 'requests-view.js'));
const board = await import(path.join(ROOT, 'src', 'server', 'board.ts'));

/* ─────────────────────────── 1. the Dispatch `request=` key ─────────────── */

T('request= parses off the Dispatch line', () => {
  const d = parseDispatchDeclaration('Dispatch: ticket=FEAT-126 phase=fixing round=1 class=fix request=REQ-7');
  assert.equal(d.request, 'REQ-7');
  assert.deepEqual(d.tickets, ['FEAT-126']);
});

T('an absent request= is a gap (null), not a guess', () => {
  const d = parseDispatchDeclaration('Dispatch: ticket=FEAT-126 class=fix');
  assert.equal(d.request, null);
  assert.equal(d.present, true);
});

T('a malformed request id is rejected, surfaced, and left null', () => {
  const d = parseDispatchDeclaration('Dispatch: ticket=FEAT-1 request=banana');
  assert.equal(d.request, null);
  assert.ok(d.rejected.some((r) => r.includes('request=banana')));
});

T('two DISAGREEING request declarations yield nothing (conflict), never the first', () => {
  const d = parseDispatchDeclaration('Dispatch: request=REQ-7\nDispatch: request=REQ-9');
  assert.equal(d.request, null);
  assert.equal(d.conflict, true);
});

T('identical repeated request declarations collapse to one value', () => {
  const d = parseDispatchDeclaration('Dispatch: request=REQ-7\nDispatch: request=REQ-7');
  assert.equal(d.request, 'REQ-7');
  assert.equal(d.conflict, false);
});

T('a Dispatch line QUOTED inside a fence declares no request', () => {
  const d = parseDispatchDeclaration('```\nDispatch: request=REQ-7\n```\nprose');
  assert.equal(d.request, null);
  assert.equal(d.present, false);
});

T('formatDispatchDeclaration round-trips request=', () => {
  const line = formatDispatchDeclaration({ ticket: 'FEAT-126', class: 'fix', request: 'REQ-7' });
  const d = parseDispatchDeclaration(line);
  assert.equal(d.request, 'REQ-7');
  assert.deepEqual(d.tickets, ['FEAT-126']);
});

/* ─────────────────────────── 2. the orchard-request block parser ─────────── */

const BUSY_TURN = [
  'Here is where things stand.',
  '',
  '```orchard-request',
  '{ "id": "REQ-7", "title": "Persistent request-centred status view", "source": "u-abc-123", "tickets": ["FEAT-126", "FEAT-127"] }',
  '```',
  '',
  'And I am also opening a second thread:',
  '',
  '```orchard-request',
  '{ "id": "REQ-8", "title": "Fix the sidebar cap", "source": "u-def-456", "tickets": ["BUG-200"] }',
  '```',
  '',
  'For reference, the grammar looks like this (do NOT treat as a declaration):',
  '',
  '```bash',
  'echo \'```orchard-request',
  '{ "id": "REQ-999", "title": "quoted example", "tickets": [] }',
  '```\'',
  '```',
].join('\n');

T('every top-level orchard-request block is parsed; a quoted one is ignored', () => {
  const decls = requests.parseRequestsFromText(BUSY_TURN);
  const ids = decls.map((d) => d.id).sort();
  assert.deepEqual(ids, ['REQ-7', 'REQ-8']);
  assert.ok(!ids.includes('REQ-999'), 'a quoted example inside a bash fence must not declare');
});

T('a malformed / no-id / no-title block yields nothing (a gap, not a fabrication)', () => {
  assert.equal(requests.parseRequestDeclaration('{ not json'), null);
  assert.equal(requests.parseRequestDeclaration('{ "title": "no id here" }'), null);
  assert.equal(requests.parseRequestDeclaration('{ "id": "REQ-7" }'), null); // no title
  assert.equal(requests.parseRequestDeclaration('{ "id": "nope", "title": "bad id" }'), null);
});

/* ─────────────────────────── 3. the store: binding only, latest-wins ─────── */

const SID = 'station-sess-1';

T('observeAssistantText upserts every declared request for the session', () => {
  requests.observeAssistantText(SID, 'proj-1', BUSY_TURN);
  const list = requests.listForSession(SID);
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((r) => r.id), ['REQ-7', 'REQ-8']); // declaration order
});

T('the stored record holds NO status field — the anti-staleness keystone', () => {
  const [rec] = requests.listForSession(SID);
  const keys = Object.keys(rec).sort();
  // FEAT-126 r25 (item 3): `seq` is the process-monotonic WRITE-ORDER stamp that breaks
  // a same-millisecond updatedAt tie. It is insertion order, not a cached STATUS (it
  // never goes stale against the board), so the anti-staleness keystone still holds.
  assert.deepEqual(keys, ['createdAt', 'id', 'kind', 'projectId', 'sdkSessionId', 'seq', 'source', 'stationSessionId', 'tickets', 'title', 'updatedAt']);
  for (const forbidden of ['status', 'exec', 'execution', 'completion', 'verified', 'done', 'running', 'state']) {
    assert.ok(!(forbidden in rec), `a request record must never cache a "${forbidden}" status`);
  }
});

T('re-declaring the same id is latest-wins (title/tickets update in place, no duplicate row)', () => {
  requests.observeAssistantText(SID, 'proj-1',
    '```orchard-request\n{ "id": "REQ-7", "title": "Renamed", "source": "u-abc-123", "tickets": ["FEAT-126"] }\n```');
  const list = requests.listForSession(SID);
  assert.equal(list.length, 2, 'still two requests, not three');
  const r7 = list.find((r) => r.id === 'REQ-7');
  assert.equal(r7.title, 'Renamed');
  assert.deepEqual(r7.tickets, ['FEAT-126']);
});

T('bindings survive a fresh read of the store (server-owned, persisted)', () => {
  // Per-session storage (the FEAT-126 r3 data-loss fix): each session's bindings
  // live in dataDir()/requests/<enc(sid)>.json. Reading that file directly proves
  // the on-disk round-trip.
  const sessFile = path.join(scratch, 'requests', encodeURIComponent(SID) + '.json');
  const raw = JSON.parse(fs.readFileSync(sessFile, 'utf8'));
  assert.equal(raw.filter((r) => r.stationSessionId === SID).length, 2);
});

T('a different session sees only its own requests', () => {
  requests.observeAssistantText('station-sess-2', 'proj-2',
    '```orchard-request\n{ "id": "REQ-1", "title": "Other session", "tickets": [] }\n```');
  assert.equal(requests.listForSession(SID).length, 2);
  assert.equal(requests.listForSession('station-sess-2').length, 1);
});

/* ─────────────────────────── 4. the LIVE JOIN — two independent reads ─────── */

// A synthetic board shaped like a busy session: one verified, one in-flight
// (a lane on it), one queued-open, and a request referencing a missing ticket.
function boardWith({ inflight = [], queued = [], done = [], needsYou = [], answeredAwaiting = [] } = {}) {
  return {
    hasBoard: true,
    inflight: inflight.map((id) => ({ id, title: id, owner: '🤖', status: 'IN-PROGRESS' })),
    queued: queued.map((id) => ({ id, title: id, owner: '—', status: 'OPEN' })),
    doneToday: done.map((id) => ({ id, title: id, owner: '', status: 'done' })),
    needsYou: needsYou.map((id) => ({ id, title: id, owner: '👤', status: 'OPEN' })),
    answeredAwaiting: answeredAwaiting.map((id) => ({ id, title: id, owner: '👤', status: 'OPEN' })),
  };
}
const bindingsForJoin = [
  { id: 'REQ-7', title: 'Big feature', source: 'u1', tickets: ['FEAT-126', 'FEAT-127'] },
  { id: 'REQ-8', title: 'Small fix', source: 'u2', tickets: ['BUG-200'] },
  { id: 'REQ-9', title: 'Ghost', source: 'u3', tickets: ['BUG-999'] }, // ticket not on the board
];

T('THE INVARIANT: 0 running lanes + an open ticket renders NOT done (idle · open)', () => {
  const board = boardWith({ queued: ['FEAT-126', 'FEAT-127'] });
  const snap = { v: 1, running: [] }; // nothing live
  const [r7] = view.joinRequests(bindingsForJoin, { board, snap });
  assert.equal(r7.exec.state, 'idle');
  assert.notEqual(r7.completion.kind, 'done');
  assert.equal(view.completionLabel(r7.completion), 'open');
  assert.equal(view.executionLabel(r7.exec), 'idle');
});

T('done requires EVERY bound ticket done — regardless of lane count', () => {
  const board = boardWith({ done: ['FEAT-126', 'FEAT-127'] });
  const snap = { v: 1, running: [] };
  const [r7] = view.joinRequests(bindingsForJoin, { board, snap });
  assert.equal(r7.completion.kind, 'done');
  // Only one of two done → partial, never done.
  const board2 = boardWith({ done: ['FEAT-126'], queued: ['FEAT-127'] });
  const [r7b] = view.joinRequests(bindingsForJoin, { board: board2, snap });
  assert.equal(r7b.completion.kind, 'partial');
  assert.equal(view.completionLabel(r7b.completion), '1/2 verified');
});

T('execution reads the OWNER column (🤖) gated by live session liveness', () => {
  const board = boardWith({ inflight: ['FEAT-126'], queued: ['FEAT-127'] });
  const liveSnap = { v: 1, running: [{ id: 'a', row: 'agent', state: 'running' }] };
  const [r7] = view.joinRequests(bindingsForJoin, { board, snap: liveSnap });
  assert.equal(r7.exec.state, 'running');
  assert.equal(r7.exec.count, 1);
  // Board says 🤖 but the live snapshot shows nothing running → idle, not a lie.
  const [r7idle] = view.joinRequests(bindingsForJoin, { board, snap: { v: 1, running: [] } });
  assert.equal(r7idle.exec.state, 'idle');
  // A stalled live lane surfaces as stalled, never as moss motion.
  const stallSnap = { v: 1, running: [{ id: 'a', row: 'agent', state: 'stalled' }] };
  const [r7stall] = view.joinRequests(bindingsForJoin, { board, snap: stallSnap });
  assert.equal(r7stall.exec.state, 'stalled');
});

T('PER-LANE ATTRIBUTION: a lane declared to REQ-7 (by ticket) marks ONLY REQ-7 running', () => {
  // Two requests, distinct tickets, both OPEN on the board (queued — no 🤖 owner).
  // One live lane carries ticket=FEAT-126 (REQ-7's). The session is live.
  const board = boardWith({ queued: ['FEAT-126', 'FEAT-127', 'BUG-200'] });
  const snap = { v: 1, running: [{ id: 'lane-a', row: 'agent', state: 'running', ticket: ['FEAT-126'] }] };
  const [r7, r8] = view.joinRequests(bindingsForJoin, { board, snap });
  // REQ-7: attributed lane → running, true count 1, attributed flag set.
  assert.equal(r7.exec.state, 'running');
  assert.equal(r7.exec.count, 1);
  assert.equal(r7.exec.attributed, true);
  // REQ-8 (BUG-200) has NO attributed lane and NO 🤖 owner cell → idle, even though
  // the session is live. This is the gap the coarse owner-column read could not close.
  assert.equal(r8.exec.state, 'idle');
});

T('PER-LANE ATTRIBUTION: a lane declared to REQ-7 by request id (no ticket match) still attributes', () => {
  const board = boardWith({ queued: ['FEAT-126', 'FEAT-127'] });
  const snap = { v: 1, running: [{ id: 'lane-a', row: 'agent', state: 'running', request: 'REQ-7' }] };
  const [r7] = view.joinRequests(bindingsForJoin, { board, snap });
  assert.equal(r7.exec.state, 'running');
  assert.equal(r7.exec.attributed, true);
});

T('PER-LANE ATTRIBUTION: a stalled attributed lane surfaces stalled, not moss motion', () => {
  const board = boardWith({ queued: ['FEAT-126'] });
  const snap = { v: 1, running: [{ id: 'lane-a', row: 'agent', state: 'stalled', ticket: ['FEAT-126'] }] };
  const [r7] = view.joinRequests(bindingsForJoin, { board, snap });
  assert.equal(r7.exec.state, 'stalled');
  assert.equal(r7.exec.attributed, true);
});

T('PER-LANE ATTRIBUTION never fabricates completion: an attributed running lane on an OPEN ticket is still NOT done', () => {
  const board = boardWith({ queued: ['FEAT-126', 'FEAT-127'] });
  const snap = { v: 1, running: [{ id: 'lane-a', row: 'agent', state: 'running', ticket: ['FEAT-126'] }] };
  const [r7] = view.joinRequests(bindingsForJoin, { board, snap });
  // Execution and completion remain TWO INDEPENDENT reads — running does not imply done.
  assert.equal(r7.exec.state, 'running');
  assert.notEqual(r7.completion.kind, 'done');
});

T('DEGRADES: an undeclared lane (no ticket/request) falls back to the owner-column read', () => {
  const board = boardWith({ inflight: ['FEAT-126'], queued: ['FEAT-127'] });
  const snap = { v: 1, running: [{ id: 'lane-a', row: 'agent', state: 'running' }] }; // no attribution
  const [r7] = view.joinRequests(bindingsForJoin, { board, snap });
  assert.equal(r7.exec.state, 'running');
  assert.equal(r7.exec.attributed, false); // coarse read, exactly today's behaviour
});

T('NO CACHED STATUS: mutating the board moves the row with it (join has no copy)', () => {
  const snap = { v: 1, running: [] };
  const open = view.joinRequests(bindingsForJoin, { board: boardWith({ queued: ['FEAT-126', 'FEAT-127'] }), snap });
  assert.notEqual(open[0].completion.kind, 'done');
  // Same bindings, board flipped to verified — the row must now read done.
  const verified = view.joinRequests(bindingsForJoin, { board: boardWith({ done: ['FEAT-126', 'FEAT-127'] }), snap });
  assert.equal(verified[0].completion.kind, 'done');
});

T('a referenced ticket the board no longer has is reported missing, never fabricated done', () => {
  const [, , r9] = view.joinRequests(bindingsForJoin, { board: boardWith({}), snap: { v: 1, running: [] } });
  assert.equal(r9.completion.missing, 1);
  assert.notEqual(r9.completion.kind, 'done');
  assert.equal(r9.ticketStates[0].state, 'missing');
});

T('a request with no tickets degrades to "no tickets yet", not an error', () => {
  const [r] = view.joinRequests([{ id: 'REQ-0', title: 'Nothing filed', tickets: [] }], { board: boardWith({}), snap: null });
  assert.equal(r.completion.kind, 'none');
  assert.equal(view.completionLabel(r.completion), 'no tickets yet');
});

/* ─── FEAT-126 finding 3b — a ticket Done >24h ago reads `done`, NOT `missing`.
      HERMETIC (r8): the earlier version read this repo's REAL docs/bugs/ board,
      which the clean-room verifier (run d0a984fc, 2026-10-11) could not reproduce
      — the exported tree had no Done>24h ticket, so `older.length > 0` failed
      loudly and 3b went untested there. We now SYNTHESIZE a temp board (a Done>24h
      ticket whose file mtime is set 48h back, plus a Done-today ticket) and drive
      the REAL readBoard over it, so the finding is exercised ANYWHERE while the
      must-FAIL stays anchored to the fixed PRE-FIX payload shape (no `doneIds`).
      SYNTHETIC by design — stated here per the WA testing rule. ─── */

function makeHermeticDoneBoard() {
  // readBoard(hostPath) appends docs/bugs/, so the synthesized board lives there.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'feat126-3b-'));
  const dir = path.join(root, 'docs', 'bugs');
  fs.mkdirSync(dir, { recursive: true });
  const OLD = 'BUG-9001'; // Done, verified >24h ago (file mtime 48h back) → doneIds only
  const NEW = 'BUG-9002'; // Done today (fresh file)                      → doneToday + doneIds
  fs.writeFileSync(path.join(dir, 'INDEX.md'),
    `# Board\n\n## Open\n\n| ID | Title | Owner | Status | Sev |\n|----|-------|-------|--------|-----|\n\n` +
    `## Done\n\n| ID | Title | Commit |\n|----|-------|--------|\n` +
    `| ${OLD} | verified long ago | aaa111 |\n| ${NEW} | verified today | bbb222 |\n`);
  // Both tickets exist as files (the realistic 3b case: the ticket is real, just old).
  fs.writeFileSync(path.join(dir, `${OLD}-old.md`), `# ${OLD} — verified long ago\n\n- **Status:** VERIFIED\n`);
  fs.writeFileSync(path.join(dir, `${NEW}-new.md`), `# ${NEW} — verified today\n\n- **Status:** VERIFIED\n`);
  // Age the OLD ticket's file 48h back so readBoard's 24h gate drops it from doneToday
  // (it stays in doneIds) — exactly the state that used to read `missing`.
  const back = new Date(Date.now() - 48 * 60 * 60 * 1000);
  fs.utimesSync(path.join(dir, `${OLD}-old.md`), back, back);
  // readBoard wants the HOST ROOT (it appends docs/bugs/ itself), not the bugs dir.
  return { root, dir, OLD, NEW };
}

T('FINDING 3b (server half): readBoard exposes EVERY Done id — doneIds ⊇ doneToday (hermetic synthesized board)', () => {
  const { root, dir, OLD, NEW } = makeHermeticDoneBoard();
  try {
    const b = board.readBoard(root);
    assert.ok(b.hasBoard, 'the synthesized board must load');
    assert.ok(Array.isArray(b.doneIds), 'readBoard must populate board.doneIds');
    const doneTodayIds = new Set(b.doneToday.map((x) => x.id));
    for (const id of doneTodayIds) assert.ok(b.doneIds.includes(id), `doneToday ${id} must also be in doneIds`);
    assert.ok(doneTodayIds.has(NEW), 'the fresh Done ticket is in doneToday');
    assert.ok(!doneTodayIds.has(OLD), 'the 48h-old Done ticket is NOT in doneToday (24h gate)');
    assert.ok(b.doneIds.includes(OLD), 'the 48h-old Done ticket IS in doneIds (every age)');
    const older = b.doneIds.filter((id) => !doneTodayIds.has(id));
    assert.ok(older.includes(OLD), 'the synthesized board carries a Done ticket older than 24h');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

T('FINDING 3b (join): a Done>24h ticket reads `done` WITH doneIds and `missing` WITHOUT it (must-FAIL on the pre-fix payload)', () => {
  const { root, dir, OLD } = makeHermeticDoneBoard();
  try {
    const b = board.readBoard(root);
    const doneTodayIds = new Set(b.doneToday.map((x) => x.id));
    const target = OLD; // genuinely Done >24h ago (in doneIds, not doneToday)
    assert.ok(!doneTodayIds.has(target) && b.doneIds.includes(target), 'need a real Done>24h ticket to exercise 3b');

    // WITH the fix (the payload carries doneIds): the ticket indexes as done.
    const idx = view.indexBoardTickets(b);
    assert.equal(idx.get(target)?.state, 'done', `Done>24h ticket ${target} must index as done`);
    const [row] = view.joinRequests([{ id: 'REQ-3b', title: 'landed', tickets: [target] }], { board: b, snap: null });
    assert.equal(row.completion.kind, 'done');
    assert.equal(row.ticketStates[0].state, 'done');

    // MUST-FAIL baseline: the PRE-FIX board payload carried NO doneIds. Synthesize that
    // exact shape directly by dropping the field — a fixed baseline, not a moving ref.
    // The same ticket then falls into no list and reads `missing`, exactly the bug.
    const preFix = { ...b };
    delete preFix.doneIds;
    const preIdx = view.indexBoardTickets(preFix);
    assert.ok(!preIdx.has(target), `pre-fix (no doneIds) must NOT index ${target} — this is what made the test non-vacuous`);
    const [preRow] = view.joinRequests([{ id: 'REQ-3b', title: 'pre', tickets: [target] }], { board: preFix, snap: null });
    assert.notEqual(preRow.completion.kind, 'done');
    assert.equal(preRow.completion.missing, 1);
    assert.equal(preRow.ticketStates[0].state, 'missing');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/* ─────────────────────────── 5. PARTIAL / TRUNCATED read tolerance ────────── */

T('a truncated store file at EVERY byte offset yields a clean list or empty — never a throw or wrong value', () => {
  const sessFile = path.join(scratch, 'requests', encodeURIComponent(SID) + '.json');
  const full = fs.readFileSync(sessFile, 'utf8');
  const good = JSON.parse(full);
  // simulate the session's own file being read mid-write
  for (let cut = 0; cut <= full.length; cut++) {
    fs.writeFileSync(sessFile, full.slice(0, cut));
    let list;
    assert.doesNotThrow(() => { list = requests.listForSession(SID); }, `offset ${cut} threw`);
    // Either the intact set (only the full file parses) or an empty ledger.
    if (cut === full.length) assert.equal(list.length, 2);
    else assert.ok(list.length === 0 || list.length === 2, `offset ${cut} gave a partial/wrong set`);
  }
  // restore for cleanliness
  fs.writeFileSync(sessFile, JSON.stringify(good, null, 2));
});

/* ─── 6. DATA-LOSS: cross-session isolation under concurrency & torn reads ────
 *
 * FEAT-126 round-1 independent verify (run 25cdb5ae) found the store's write
 * path lost OTHER sessions' bindings: the old single shared requests.json was
 * mutated read-all → write-all, so a concurrent write from a stale read, or a
 * write that followed a torn/empty read, rewrote the whole file and wiped every
 * other session. These two tests reproduce that on the pre-fix tree (anchored to
 * the committed baseline — see the ticket's must-FAIL command) and pass on the
 * per-session-file design. Layout-independent: public API only. */

// (B) TORN-STORE, cross-session, deterministic: a brand-new session opening a
// request while the store is in a torn/partial state must not erase committed
// sessions. On the pre-fix shared-file design the new write reads [] from the
// torn shared file and rewrites it as [newRecord], wiping everyone. Per-session
// files keep each session's bindings in its own file, so a torn shared/legacy
// file cannot touch them, and the write path refuses to clobber an unreadable file.
T('DATA-LOSS (torn store): a new session\'s write over a torn store never erases committed sessions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feat126-torn-'));
  const prev = process.env.CLAUDE_STATION_DATA;
  process.env.CLAUDE_STATION_DATA = dir;
  try {
    requests.observeAssistantText('sess-G', 'proj', [
      '```orchard-request', '{"id":"REQ-1","title":"G one","tickets":["T1"]}', '```',
      '```orchard-request', '{"id":"REQ-2","title":"G two","tickets":["T2"]}', '```',
      '```orchard-request', '{"id":"REQ-3","title":"G three","tickets":["T3"]}', '```',
    ].join('\n'));
    requests.observeAssistantText('sess-H', 'proj',
      '```orchard-request\n{"id":"REQ-4","title":"H four","tickets":["T4"]}\n```');
    assert.equal(requests.listForSession('sess-G').length, 3);
    assert.equal(requests.listForSession('sess-H').length, 1);
    // Torn the legacy shared file (where the pre-fix design keeps EVERY session's
    // bindings and what a new session's write reads). Post-fix this is inert.
    const shared = path.join(dir, 'requests.json');
    if (fs.existsSync(shared)) {
      const full = fs.readFileSync(shared, 'utf8');
      fs.writeFileSync(shared, full.slice(0, Math.max(1, Math.floor(full.length / 2))));
    } else {
      fs.writeFileSync(shared, '[{"id":"REQ-1","stationSes'); // inert torn stray under per-session layout
    }
    // A brand-new session K opens a request while the store is torn.
    requests.observeAssistantText('sess-K', 'proj',
      '```orchard-request\n{"id":"REQ-9","title":"K nine","tickets":["T9"]}\n```');
    assert.equal(requests.listForSession('sess-G').length, 3, 'sess-G bindings were wiped by an unrelated write over a torn store');
    assert.equal(requests.listForSession('sess-H').length, 1, 'sess-H bindings were wiped by an unrelated write over a torn store');
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_STATION_DATA; else process.env.CLAUDE_STATION_DATA = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// (A) CONCURRENT, cross-session, real multi-process: N processes each the server
// for its OWN session write to the SAME data dir at once. Deterministically green
// on the per-session design (zero shared write target); reproduces lost updates
// on the pre-fix shared-file design (proven in the ticket's must-FAIL command).
async function concurrentWritersTest() {
  const name = 'DATA-LOSS (concurrent): parallel cross-session writers never drop another session\'s bindings';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feat126-conc-'));
  const NPROC = 6, PER = 8;
  try {
    const reqPath = path.join(ROOT, 'src', 'server', 'requests.ts');
    const childSrc =
      `process.env.CLAUDE_STATION_DATA = ${JSON.stringify(dir)};\n` +
      `const r = await import(${JSON.stringify(reqPath)});\n` +
      `const sid = process.argv[2];\n` +
      `for (let i = 1; i <= ${PER}; i++) {\n` +
      `  r.observeAssistantText(sid, 'proj', '\\n\\n\`\`\`orchard-request\\n' + JSON.stringify({ id: 'REQ-' + i, title: sid + ' ' + i, tickets: ['T-' + i] }) + '\\n\`\`\`\\n');\n` +
      `}\n`;
    const childFile = path.join(dir, 'child.mjs');
    fs.writeFileSync(childFile, childSrc);
    const sids = Array.from({ length: NPROC }, (_, i) => `csess-${String.fromCharCode(65 + i)}`);
    await Promise.all(sids.map((sid) => new Promise((res, rej) => {
      const p = spawn(process.execPath, ['--experimental-strip-types', childFile, sid],
        { env: { ...process.env, CLAUDE_STATION_DATA: dir }, stdio: 'ignore' });
      p.on('exit', (code) => (code === 0 ? res() : rej(new Error(`child ${sid} exit ${code}`))));
      p.on('error', rej);
    })));
    // Re-read each session from the store in a FRESH process (avoids any cache).
    const readerSrc =
      `process.env.CLAUDE_STATION_DATA = ${JSON.stringify(dir)};\n` +
      `const r = await import(${JSON.stringify(reqPath)});\n` +
      `const sids = ${JSON.stringify(sids)};\n` +
      `process.stdout.write(JSON.stringify(sids.map((s) => r.listForSession(s).length)));\n`;
    const readerFile = path.join(dir, 'reader.mjs');
    fs.writeFileSync(readerFile, readerSrc);
    const counts = await new Promise((res, rej) => {
      let out = '';
      const p = spawn(process.execPath, ['--experimental-strip-types', readerFile],
        { env: { ...process.env, CLAUDE_STATION_DATA: dir } });
      p.stdout.on('data', (d) => { out += d; });
      p.on('exit', (code) => (code === 0 ? res(JSON.parse(out)) : rej(new Error(`reader exit ${code}`))));
      p.on('error', rej);
    });
    assert.ok(counts.every((n) => n === PER),
      `some session lost bindings under concurrency: counts=${JSON.stringify(counts)} (expected all ${PER})`);
    pass++; console.log(`  ok   ${name}`);
  } catch (err) {
    fails.push(name); console.log(`  FAIL ${name}\n       ${err?.message ?? err}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
await concurrentWritersTest();

/* ─── 6b. WRONG-SHAPE session file (FEAT-126 r5 finding) ──────────────────────
 * A session file that is valid JSON of the WRONG SHAPE used to slip past the
 * parse-only check: `Array.isArray` alone accepted an array of malformed rows, so
 * a read THREW (sorting a row with no createdAt) and a write CLOBBERED the file.
 * Now readSession validates the FULL record shape (+ a size cap), so a wrong-shape
 * file is treated exactly like unreadable: the read returns empty and never
 * throws, and the write QUARANTINES the bytes aside (BUG-202 convention) and
 * self-heals, never clobbering — and never touching another session. */
{
  const VALID = { id: 'REQ-1', stationSessionId: 'x', projectId: 'p', title: 't', source: null, tickets: ['T1'], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  const noId = { ...VALID }; delete noId.id;
  const shapeCases = {
    'array-instead-of-object': '[[1,2,3]]',
    'top-level object not array': '{"id":"REQ-1"}',
    'missing field (no id)': JSON.stringify([noId]),
    'wrong field types': JSON.stringify([{ ...VALID, id: 5, tickets: 'nope', createdAt: null }]),
    'null': 'null',
    'huge file (>4MB)': '[' + '"x",'.repeat(1_200_000) + '"x"]',
  };
  for (const [label, content] of Object.entries(shapeCases)) {
    T(`WRONG-SHAPE (${label}): read empty+no-throw, write quarantines+self-heals, other session survives`, () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feat126-shape-'));
      const prev = process.env.CLAUDE_STATION_DATA;
      process.env.CLAUDE_STATION_DATA = dir;
      try {
        requests.observeAssistantText('sess-good', 'p', '```orchard-request\n{"id":"REQ-9","title":"good","tickets":["T9"]}\n```');
        const goodBefore = requests.listForSession('sess-good').length;
        assert.equal(goodBefore, 1);
        const badFile = path.join(dir, 'requests', encodeURIComponent('sess-bad') + '.json');
        fs.mkdirSync(path.dirname(badFile), { recursive: true });
        fs.writeFileSync(badFile, content);
        // read: empty, never throws
        let len;
        assert.doesNotThrow(() => { len = requests.listForSession('sess-bad').length; });
        assert.equal(len, 0);
        // write: quarantines the corrupt bytes, self-heals to the fresh record
        assert.doesNotThrow(() => requests.observeAssistantText('sess-bad', 'p', '```orchard-request\n{"id":"REQ-2","title":"fresh","tickets":["T2"]}\n```'));
        const quar = fs.readdirSync(path.join(dir, 'requests')).filter((n) => n.includes('sess-bad') && n.includes('.corrupt-'));
        assert.equal(quar.length, 1, 'exactly one quarantine file');
        assert.equal(fs.readFileSync(path.join(dir, 'requests', quar[0]), 'utf8'), content, 'quarantined bytes preserved verbatim');
        assert.equal(requests.listForSession('sess-bad').length, 1, 'session self-healed to the fresh record');
        // cross-session: the healthy session is untouched throughout
        assert.equal(requests.listForSession('sess-good').length, goodBefore);
      } finally {
        if (prev === undefined) delete process.env.CLAUDE_STATION_DATA; else process.env.CLAUDE_STATION_DATA = prev;
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }
}

/* ─── 6c. Shared quarantine helper reaches this store (FEAT-126 r6) ───────────
 * requests.ts now routes quarantine through src/server/store-io.ts. These prove
 * the store benefits from the collision-safe quarantine (round-6 defects 1 & 2):
 * two corrupt events for the same session must PRESERVE both sets of bytes, never
 * overwrite the earlier one — even in the same millisecond. */
function corruptThenUpsert(dir, sid, badBytes, freshId) {
  const f = path.join(dir, 'requests', encodeURIComponent(sid) + '.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, badBytes);
  requests.observeAssistantText(sid, 'p', `\`\`\`orchard-request\n{"id":"${freshId}","title":"t","tickets":["T"]}\n\`\`\``);
}
const reqCorruptFiles = (dir, sid) =>
  fs.readdirSync(path.join(dir, 'requests')).filter((n) => n.startsWith(encodeURIComponent(sid) + '.json.corrupt-'));

T('SHARED QUARANTINE (requests) defects 1&2: two same-millisecond quarantines both survive (no-clobber)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feat126-q1-'));
  const prev = process.env.CLAUDE_STATION_DATA; process.env.CLAUDE_STATION_DATA = dir;
  const realNow = Date.now; Date.now = () => 1_790_000_000_000; // frozen clock — a timestamp-only name would collide
  try {
    corruptThenUpsert(dir, 'sess-q', '[[1]]', 'REQ-1');           // first corrupt bytes
    corruptThenUpsert(dir, 'sess-q', '{"not":"array"}', 'REQ-2'); // second corrupt bytes, same ms
    const q = reqCorruptFiles(dir, 'sess-q');
    assert.equal(q.length, 2, 'both quarantines preserved (no overwrite despite same-ms)');
    const bodies = q.map((n) => fs.readFileSync(path.join(dir, 'requests', n), 'utf8')).sort();
    assert.deepEqual(bodies, ['[[1]]', '{"not":"array"}'].sort(), 'both sets of corrupt bytes preserved verbatim');
    assert.equal(requests.listForSession('sess-q').length, 1, 'self-healed to the latest fresh record');
  } finally {
    Date.now = realNow;
    if (prev === undefined) delete process.env.CLAUDE_STATION_DATA; else process.env.CLAUDE_STATION_DATA = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

T('SHARED QUARANTINE (requests) defect 3: an oversized VALID-JSON session file is refused (fd-bounded), quarantined, self-heals', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feat126-q3-'));
  const prev = process.env.CLAUDE_STATION_DATA; process.env.CLAUDE_STATION_DATA = dir;
  try {
    // > 4 MB and a valid array of VALID RequestRecords: an unbounded read would
    // parse it AND pass shape validation (admitting it); only the fd-bounded read
    // refuses it as too-big before reading it all.
    const rec = JSON.stringify({ id: 'REQ-9', stationSessionId: 'sess-big', projectId: 'p', title: 't', source: null, tickets: ['T'], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
    const huge = '[' + (rec + ',').repeat(35_000) + rec + ']'; // ~4.5 MB of valid records
    assert.ok(huge.length > 4 * 1024 * 1024);
    corruptThenUpsert(dir, 'sess-big', huge, 'REQ-1');
    const q = reqCorruptFiles(dir, 'sess-big');
    assert.equal(q.length, 1, 'oversized file quarantined (not read unbounded, not clobbered)');
    assert.equal(fs.statSync(path.join(dir, 'requests', q[0])).size, huge.length, 'oversized bytes preserved');
    assert.equal(requests.listForSession('sess-big').length, 1, 'self-healed to the fresh record');
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_STATION_DATA; else process.env.CLAUDE_STATION_DATA = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ─── 7. The round-1 independent-verify findings (FEAT-126 r4) ────────────────
 * Each reproduces on the pre-fix tree (proven in the ticket's must-FAIL command
 * against the committed baseline) and holds on the fix. */

T('FINDING 1 (fence-inert): an orchard-request inside a MULTI-TOKEN info-string fence declares nothing', () => {
  const turn = [
    'For reference (not a declaration):',
    '```markdown title=example',
    '```orchard-request',
    '{ "id": "REQ-999", "title": "quoted example", "tickets": [] }',
    '```',
    '```',
  ].join('\n');
  const ids = requests.parseRequestsFromText(turn).map((d) => d.id);
  assert.ok(!ids.includes('REQ-999'), `a quoted block inside \`\`\`markdown title= must stay inert; got ${JSON.stringify(ids)}`);
});

T('FINDING 2 (conflict→gap): two DISAGREEING blocks for one id in one turn yield nothing', () => {
  const turn = [
    '```orchard-request', '{ "id": "REQ-5", "title": "Title one", "tickets": ["FEAT-1"] }', '```',
    '```orchard-request', '{ "id": "REQ-5", "title": "Title two", "tickets": ["FEAT-2"] }', '```',
  ].join('\n');
  assert.equal(requests.parseRequestsFromText(turn).filter((d) => d.id === 'REQ-5').length, 0);
  // identical repeats collapse to one — not a false conflict, not two rows
  const same = [
    '```orchard-request', '{ "id": "REQ-6", "title": "Same", "tickets": ["FEAT-9"] }', '```',
    '```orchard-request', '{ "id": "REQ-6", "title": "Same", "tickets": ["FEAT-9"] }', '```',
  ].join('\n');
  assert.equal(requests.parseRequestsFromText(same).filter((d) => d.id === 'REQ-6').length, 1);
});

T('FINDING 3a: an answered-awaiting ticket is indexed (not reported missing)', () => {
  const board = boardWith({ answeredAwaiting: ['FEAT-1'] });
  const [r] = view.joinRequests([{ id: 'REQ-1', title: 't', tickets: ['FEAT-1'] }], { board, snap: { v: 1, running: [] } });
  assert.notEqual(r.ticketStates[0].state, 'missing');
  assert.equal(r.completion.missing, 0);
  assert.notEqual(r.completion.kind, 'done'); // answered ≠ done — still NOT complete
});

T('FINDING 4 (sibling attribution): a lane declared to REQ-8 does NOT light REQ-7', () => {
  const bindings = [
    { id: 'REQ-7', title: 'seven', tickets: ['FEAT-126'] },
    { id: 'REQ-8', title: 'eight', tickets: ['BUG-200'] },
  ];
  const board = boardWith({ inflight: ['FEAT-126'], queued: ['BUG-200'] });
  const snap = { v: 1, running: [{ id: 'lane-b', row: 'agent', state: 'running', ticket: ['BUG-200'] }] };
  const [r7, r8] = view.joinRequests(bindings, { board, snap });
  assert.equal(r7.exec.state, 'idle', 'REQ-7 must not be lit by REQ-8\'s attributed lane');
  assert.equal(r8.exec.state, 'running'); // REQ-8 itself is genuinely running
});

T('FINDING 5 (unconfirmed motion): with no snapshot, a 🤖 ticket reads idle, never running', () => {
  const board = boardWith({ inflight: ['FEAT-126'] });
  const [r] = view.joinRequests([{ id: 'REQ-7', title: 'seven', tickets: ['FEAT-126'] }], { board, snap: null });
  assert.equal(r.exec.state, 'idle');
});

/* ───────────── Part 1 (round-9): a binding SURVIVES a server restart ─────────
 *
 * The data-loss bug: the per-session store file is keyed by the EPHEMERAL station
 * id. A restart mints a new station id for the resumed conversation, so a binding
 * filed before the restart was unreachable — the endpoint had only the new station
 * id and the DURABLE sdkSessionId, neither of which named the old file. Fix:
 * record sdkSessionId on each record and resolve lookups by it (requests.listForIds),
 * exactly as outcomes.ts matches stationSessionId||sdkSessionId. These tests drive
 * the REAL store against a scratch CLAUDE_STATION_DATA. The "restart" is simulated
 * by minting a NEW station id for the SAME sdkSessionId — the real resume effect.
 */
const SDK = 'c23e1c78-08ac-4b0c-9ff6-0dd4384f9ce5'; // a durable sdk id (real-shaped)

T('RESTART SURVIVAL: a binding declared pre-restart is reachable via the durable sdk id', () => {
  const pre = 'cs-mwraken5-e';   // station id before the restart
  requests.observeAssistantText(pre, 'claude-station',
    '```orchard-request\n{ "id": "REQ-1", "title": "See my questions and tasks", "source": "some uix way", "tickets": ["FEAT-126"] }\n```',
    SDK);
  // After restart: a NEW station id, same durable sdk. The endpoint resolves
  // ids = [queryId, liveStation.id, liveStation.sdkSessionId].
  const post = 'cs-brandnew-9';
  const got = requests.listForIds([post, post, SDK]);
  assert.equal(got.length, 1, 'REQ-1 must be reachable after the station id churns');
  assert.equal(got[0].id, 'REQ-1');
  assert.equal(got[0].sdkSessionId, SDK);
});

T('MUST-FAIL vs pre-fix keying: WITHOUT the recorded durable id the binding is orphaned', () => {
  // Synthesized PRE-FIX variant (not HEAD): a legacy record carries NO
  // sdkSessionId and the lookup can only match the (now-defunct) station id.
  const legacyStation = 'cs-legacy-xx';
  const file = path.join(scratch, 'requests', `${encodeURIComponent(legacyStation)}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify([{
    id: 'REQ-9', stationSessionId: legacyStation, projectId: 'claude-station',
    title: 'legacy', source: null, tickets: ['FEAT-126'],
    createdAt: '2026-11-22T03:44:31.576Z', updatedAt: '2026-11-22T03:44:31.576Z',
  }], null, 2));
  // The resumed session queries by its new station id + a durable sdk that was
  // never recorded on the legacy row. Pre-fix keying (no durable id on the
  // record) CANNOT reach it — the honest legacy gap. (A unique sdk id here so the
  // shared-scratch scan cannot match any other test's durable record.)
  assert.equal(requests.listForIds(['cs-new-after-legacy', 'sdk-legacy-unreachable-xyz']).length, 0,
    'a legacy record with no durable id stays orphaned — reproduces the data-loss');
  // And the legacy file is still readable (never corrupted by the optional field).
  assert.equal(requests.listForSession(legacyStation).length, 1);
});

T('a durable record back-fills its sdk id on re-emit, then survives restart', () => {
  const st1 = 'cs-fill-1';
  // First emit before the sdk id is known (older path / race): no durable id.
  requests.observeAssistantText(st1, 'p',
    '```orchard-request\n{ "id": "REQ-5", "title": "fill me", "tickets": [] }\n```', null);
  assert.equal(requests.listForSession(st1)[0].sdkSessionId, null);
  // Re-emit in the SAME session once the sdk id is known → stamped in place.
  const SDK2 = 'aa11bb22-0000-0000-0000-000000000000';
  requests.observeAssistantText(st1, 'p',
    '```orchard-request\n{ "id": "REQ-5", "title": "fill me", "tickets": [] }\n```', SDK2);
  assert.equal(requests.listForSession(st1)[0].sdkSessionId, SDK2);
  assert.equal(requests.listForIds(['cs-other', SDK2]).length, 1, 'now restart-reachable');
});

T('restart RE-DECLARE does not double the row (de-dupe by request id, newest wins)', () => {
  const SDK3 = 'bb22cc33-0000-0000-0000-000000000000';
  requests.observeAssistantText('cs-before', 'p',
    '```orchard-request\n{ "id": "REQ-3", "title": "old title", "tickets": [] }\n```', SDK3);
  // After restart the same request is re-emitted under a new station id.
  requests.observeAssistantText('cs-after', 'p',
    '```orchard-request\n{ "id": "REQ-3", "title": "new title", "tickets": [] }\n```', SDK3);
  const got = requests.listForIds(['cs-after', SDK3]);
  assert.equal(got.length, 1, 'REQ-3 must appear once, not twice');
  assert.equal(got[0].title, 'new title', 'newest wins');
});

T('the durable scan does not leak another conversation\'s bindings', () => {
  requests.observeAssistantText('cs-mine', 'p',
    '```orchard-request\n{ "id": "REQ-11", "title": "mine", "tickets": [] }\n```', 'sdk-mine');
  requests.observeAssistantText('cs-theirs', 'p',
    '```orchard-request\n{ "id": "REQ-12", "title": "theirs", "tickets": [] }\n```', 'sdk-theirs');
  const got = requests.listForIds(['cs-x', 'sdk-mine']);
  assert.deepEqual(got.map((r) => r.id), ['REQ-11']);
});

T('PARTIAL/TRUNCATED read of a durable-id record: clean or empty at every offset, never a throw', () => {
  const st = 'cs-torn-r9';
  // A UNIQUE sdk id so this is a genuinely INDEPENDENT session: the shared SDK
  // constant is also written (under cs-mwraken5-e) by the RESTART-SURVIVAL test
  // above with the SAME REQ-1, and round-12's cross-station durable upsert would
  // (correctly) treat two files sharing one sdk id + REQ id as ONE conversation
  // and consolidate them — so a shared SDK here would route this write into that
  // other file and cs-torn-r9.json would never exist. Same precaution the
  // round-9 legacy-gap test documents at its own `sdk-legacy-unreachable-xyz`.
  const TORN_SDK = 'ee55ff66-0000-0000-0000-000000000000';
  requests.observeAssistantText(st, 'claude-station',
    '```orchard-request\n{ "id": "REQ-1", "title": "durable", "source": "q", "tickets": ["FEAT-126"] }\n```',
    TORN_SDK);
  const file = path.join(scratch, 'requests', `${encodeURIComponent(st)}.json`);
  const full = fs.readFileSync(file);
  for (let cut = 0; cut <= full.length; cut++) {
    fs.writeFileSync(file, full.subarray(0, cut));
    let out;
    assert.doesNotThrow(() => { out = requests.listForIds([st, TORN_SDK]); }, `offset ${cut} threw`);
    // Either the whole intact record (only at the full length) or empty — never a
    // half-parsed wrong value. listForIds skips a torn file in the scan.
    if (out.length) {
      assert.equal(out.length, 1);
      assert.equal(out[0].id, 'REQ-1');
      assert.equal(out[0].sdkSessionId, TORN_SDK);
    }
  }
});

/* ───────────── Part 2 (round-9): the Questions half — kind + answer binding ──── */

T('kind defaults to task; "question" selects a question; unknown → task', () => {
  const [task] = requests.parseRequestsFromText('```orchard-request\n{ "id": "REQ-20", "title": "t" }\n```');
  assert.equal(task.kind, 'task');
  const [q] = requests.parseRequestsFromText('```orchard-request\n{ "id": "REQ-21", "title": "q?", "kind": "question" }\n```');
  assert.equal(q.kind, 'question');
  const [u] = requests.parseRequestsFromText('```orchard-request\n{ "id": "REQ-22", "title": "t", "kind": "zqx" }\n```');
  assert.equal(u.kind, 'task');
});

T('a stored question carries kind:"question"; a legacy record (no kind) reads as task', () => {
  requests.observeAssistantText('cs-q', 'p',
    '```orchard-request\n{ "id": "REQ-30", "title": "Monthly or yearly?", "kind": "question", "source": "q" }\n```', 'sdk-q');
  assert.equal(requests.listForSession('cs-q')[0].kind, 'question');
  // Legacy record written directly without a kind field → normalized to task on read.
  const f = path.join(scratch, 'requests', `${encodeURIComponent('cs-legacy-k')}.json`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify([{ id: 'REQ-31', stationSessionId: 'cs-legacy-k', projectId: 'p', title: 'old', source: null, tickets: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }]));
  assert.equal(requests.listForSession('cs-legacy-k')[0].kind, 'task');
});

// FEAT-126 round-11 (b) REDESIGN: the answer binding is a JSON header on the
// orchard-answer fence info line `{ "req":"REQ-N", "summary":"…" }`, parsed by
// JSON.parse — NOT free-text `req=/summary=` attributes (prose with a delimiter the
// agent won't reliably escape). A quote/apostrophe/literal "req=" inside a value is
// opaque; an unparseable header binds NOTHING.
T('an orchard-answer with a JSON binding header binds an answer; no header binds nothing', () => {
  const bound = requests.parseAnswersFromText('````orchard-answer {"req":"REQ-30","summary":"Yearly — monthly costs more"}\nYearly. The monthly plan costs more after nine months.\n````');
  assert.equal(bound.length, 1);
  assert.equal(bound[0].reqId, 'REQ-30');
  assert.equal(bound[0].summary, 'Yearly — monthly costs more');
  const plain = requests.parseAnswersFromText('````orchard-answer\nJust a deliverable, no binding.\n````');
  assert.equal(plain.length, 0);
});

T('summary falls back to the answer body first sentence when the header has no summary', () => {
  const [a] = requests.parseAnswersFromText('````orchard-answer {"req":"REQ-40"}\nLocal numbers are faster to approve. More detail follows.\n````');
  assert.equal(a.summary, 'Local numbers are faster to approve.');
});

T('an unparseable JSON header binds nothing (a gap, never a guess)', () => {
  const none = requests.parseAnswersFromText('````orchard-answer {"req":"REQ-41", not json}\nbody.\n````');
  assert.equal(none.length, 0);
});

T('answer binding: a QUOTED orchard-answer inside a fence binds nothing (fence-inert)', () => {
  const none = requests.parseAnswersFromText('```markdown\n````orchard-answer {"req":"REQ-50","summary":"x"}\nbody\n````\n```');
  assert.equal(none.length, 0);
});

// round-9 b2 / round-11 (b): an answer is a CORRECTION, not a competing identity claim —
// two answers to one question in one turn are LATEST-WINS (spec §3), deliberately
// unlike parseRequestsFromText's conflict→gap.
T('(b2) two differing orchard-answer for one req in one turn → the LATER summary binds (latest-wins)', () => {
  const got = requests.parseAnswersFromText(
    '````orchard-answer {"req":"REQ-60","summary":"one"}\na\n````\n````orchard-answer {"req":"REQ-60","summary":"two"}\nb\n````');
  assert.equal(got.length, 1);
  assert.equal(got[0].reqId, 'REQ-60');
  assert.equal(got[0].summary, 'two');
});
T('(b2) identical repeat answers for one req collapse to one', () => {
  const got = requests.parseAnswersFromText(
    '````orchard-answer {"req":"REQ-61","summary":"same"}\nx\n````\n````orchard-answer {"req":"REQ-61","summary":"same"}\nx\n````');
  assert.equal(got.length, 1);
  assert.equal(got[0].summary, 'same');
});
// round-11 (b) must-FAIL #1 (was round-9 b1): a "req=" MENTIONED inside the summary
// VALUE binds nothing of its own; only the declared `req` binds. With JSON the inner
// "req=REQ-51" is opaque data in the string value, never a second attribute.
T('(b1) a "req=REQ-51" inside the summary value binds ONLY the declared REQ-50, with the full summary', () => {
  const got = requests.parseAnswersFromText(
    '````orchard-answer {"req":"REQ-50","summary":"see req=REQ-51 above"}\nbody text here.\n````');
  assert.equal(got.length, 1);
  assert.equal(got[0].reqId, 'REQ-50');
  assert.equal(got[0].summary, 'see req=REQ-51 above');
});
T('(b1) a block whose only "req=" is inside the summary value (no req in the header) binds nothing', () => {
  const got = requests.parseAnswersFromText(
    '````orchard-answer {"summary":"mentions req=REQ-51 only"}\nbody.\n````');
  assert.equal(got.length, 0);
});
// round-11 (b) must-FAIL #3 (round-9/10 b3): a summary with BOTH a bare apostrophe
// ("don't" — the ubiquitous English round-10 verify broke on) AND inner quotes binds
// ONLY the declared req and keeps the full summary verbatim. JSON escapes the inner
// double quotes (\"); the apostrophe is a raw char in the value. Pre-redesign this
// truncated the summary span at the apostrophe/quote and re-exposed the inner req=.
T('(b3) a summary with an apostrophe AND inner quotes binds ONLY REQ-50, summary verbatim', () => {
  const got = requests.parseAnswersFromText(
    '````orchard-answer {"req":"REQ-62","summary":"don\'t confuse with \\"see req=REQ-51\\" earlier"}\nbody.\n````');
  assert.equal(got.length, 1);
  assert.equal(got[0].reqId, 'REQ-62');
  assert.equal(got[0].summary, 'don\'t confuse with "see req=REQ-51" earlier');
});

T('answer store round-trips and resolves by the durable id across a restart', () => {
  requests.observeAssistantText('cs-ans-pre', 'p',
    '```orchard-request\n{ "id": "REQ-70", "title": "why fail?", "kind": "question" }\n```\n' +
    '````orchard-answer {"req":"REQ-70","summary":"No webhook on the number"}\nThe call dropped at 0s.\n````',
    'sdk-ans');
  const got = requests.answersForIds(['cs-after-restart', 'sdk-ans']);
  assert.equal(got.length, 1);
  assert.equal(got[0].reqId, 'REQ-70');
  assert.equal(got[0].summary, 'No webhook on the number');
});

/* ───────── round-10: positional `source` binding (the net is an id-set) ─────── */
const UUID_A = '11111111-2222-4333-8444-555555555555';
const UUID_B = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
T('(net) a declared request with NO source is stamped with the triggering user uuid', () => {
  const [r] = requests.observeAssistantText('cs-pos-1', 'p',
    '```orchard-request\n{ "id": "REQ-80", "title": "do the thing" }\n```', 'sdk-pos', UUID_A);
  assert.equal(r.source, UUID_A);
});
T('(net) a text-quote source is OVERRIDDEN by the positional user uuid (quotes never anchor)', () => {
  const [r] = requests.observeAssistantText('cs-pos-2', 'p',
    '```orchard-request\n{ "id": "REQ-81", "title": "t", "source": "a short quote" }\n```', 'sdk-pos', UUID_A);
  assert.equal(r.source, UUID_A);
});
T('(net/a#4) the POSITIONAL trigger uuid wins even over a uuid-shaped agent source (server is sole writer)', () => {
  // round-13 (a): the agent-declared-uuid override is DELETED. The server-minted
  // trigger uuid is the one writer of `source` (ARCH-010); a uuid-shaped agent
  // string competing with it is a forbidden second writer. (pre-fix: served UUID_B.)
  const [r] = requests.observeAssistantText('cs-pos-3', 'p',
    `\`\`\`orchard-request\n{ "id": "REQ-82", "title": "t", "source": "${UUID_B}" }\n\`\`\``, 'sdk-pos', UUID_A);
  assert.equal(r.source, UUID_A);
});
T('(net) no triggering uuid + a text source ⇒ honest fallback (source left as declared)', () => {
  const [r] = requests.observeAssistantText('cs-pos-4', 'p',
    '```orchard-request\n{ "id": "REQ-83", "title": "t", "source": "quote" }\n```', 'sdk-pos', null);
  assert.equal(r.source, 'quote');
});

// must-prove #7 — the positional source comes from the in-memory minted send id,
// NOT from reading the transcript, so a still-being-written / truncated assistant
// turn still binds the source correctly. A turn truncated AFTER a complete request
// block still binds (source = the trigger uuid); a turn truncated MID-block declares
// nothing (honest gap — never a wrong binding), the fence being unterminated.
T('(net #7) a turn truncated AFTER a complete request block still binds source = trigger uuid', () => {
  const full = '```orchard-request\n{ "id": "REQ-90", "title": "finish the migrat' // cut mid-word AFTER the block closes below
    ;
  const turn = '```orchard-request\n{ "id": "REQ-90", "title": "do it" }\n```\nNow I will dispa'; // trailing prose cut off
  const [r] = requests.observeAssistantText('cs-trunc-1', 'p', turn, 'sdk-trunc', UUID_A);
  assert.equal(r.id, 'REQ-90');
  assert.equal(r.source, UUID_A);
  void full;
});
T('(net #7) a turn truncated MID request-block declares nothing (gap, no wrong binding)', () => {
  const turn = '```orchard-request\n{ "id": "REQ-91", "title": "half-writ'; // fence never closes
  const got = requests.observeAssistantText('cs-trunc-2', 'p', turn, 'sdk-trunc', UUID_A);
  assert.equal(got.length, 0);
  assert.equal(requests.listForSession('cs-trunc-2').length, 0);
});

/* ───────── round-11 (c) #1: `source` is write-once (re-emit source drift) ─────── */
const UUID_C = '22222222-3333-4444-8555-666666666666';
// The round-10 clean-room break: a re-emit of REQ-N (e.g. to add a ticket) re-stamped
// `source` with the CURRENT turn's trigger — so the ORIGINAL message went back into
// the net and the UNRELATED message that triggered the re-emit was wrongly cleared.
// Fix: source is stamped ONCE at creation and immutable across re-emits.
T('(c#1) re-emitting a request next turn (new trigger) does NOT move its stamped source', () => {
  const [r1] = requests.observeAssistantText('cs-wo-1', 'p',
    '```orchard-request\n{ "id": "REQ-100", "title": "do it" }\n```', 'sdk-wo', UUID_A);
  assert.equal(r1.source, UUID_A, 'created with trigger A');
  // next turn: re-emit REQ-100 to add a ticket, triggered by a DIFFERENT user message C
  const [r2] = requests.observeAssistantText('cs-wo-1', 'p',
    '```orchard-request\n{ "id": "REQ-100", "title": "do it", "tickets": ["FEAT-1"] }\n```', 'sdk-wo', UUID_C);
  assert.equal(r2.source, UUID_A, 'source UNCHANGED (write-once) — not re-stamped to C');
  assert.deepEqual(r2.tickets, ['FEAT-1'], 're-emit still updates the mutable fields');
});
T('(c#1) a positional/absent source on a re-emit never backfills over the stamped source', () => {
  const [r1] = requests.observeAssistantText('cs-wo-2', 'p',
    '```orchard-request\n{ "id": "REQ-101", "title": "t" }\n```', 'sdk-wo', UUID_A);
  assert.equal(r1.source, UUID_A);
  const [r2] = requests.observeAssistantText('cs-wo-2', 'p',
    '```orchard-request\n{ "id": "REQ-101", "title": "t2" }\n```', 'sdk-wo', null);
  assert.equal(r2.source, UUID_A, 'no trigger this turn ⇒ stamped source still intact');
});
T('(a#4) an agent-declared uuid on a re-emit does NOT override the stamped source (override deleted)', () => {
  // round-13 (a): there is no override path any more. `source` is write-once and
  // owned solely by the server anchor, so even a resolvable uuid the agent puts on a
  // re-emit cannot move it. (pre-fix: served UUID_B — the deleted override.)
  const [r1] = requests.observeAssistantText('cs-wo-3', 'p',
    '```orchard-request\n{ "id": "REQ-102", "title": "t" }\n```', 'sdk-wo', UUID_A);
  assert.equal(r1.source, UUID_A);
  const [r2] = requests.observeAssistantText('cs-wo-3', 'p',
    `\`\`\`orchard-request\n{ "id": "REQ-102", "title": "t", "source": "${UUID_B}" }\n\`\`\``, 'sdk-wo', UUID_C);
  assert.equal(r2.source, UUID_A, 'source stays the first stamp (write-once; no override)');
});

/* ─────────────────────────────────── summary ─────────────────────────────── */
fs.rmSync(scratch, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) { console.error('FAILURES:\n  ' + fails.join('\n  ')); process.exit(1); }
