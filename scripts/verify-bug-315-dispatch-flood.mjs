/**
 * BUG-315 — a dispatch-heavy project buries the user's own sessions in the sidebar.
 *
 * Real symptom (trading_volume, live :4317): the store holds ~5600 sessions, of
 * which almost all are FOLDED dispatch/subagent lanes (foldByDefault=true) and
 * only a handful are the user's real interactive sessions. The server-owned fold
 * is correct. But the CLIENT sidebar:
 *   (1) shows ZERO real sessions by DEFAULT — the reals are all OUT of the recency
 *       window, and visibleSessions gated the windowed pool on
 *       (withinRecentWindow || attention), so an all-old project surfaced nothing;
 *   (2) under "N more" has no FOLD tier in the seat ranking, so the thousands of
 *       MORE-RECENT folded lanes sort ahead of the real rows and bury them.
 *
 * Fix (public/app.js, visibleSessions) — the SEATING half:
 *   - the recency-window gate is LIFTED for non-folded rows WHEN it would
 *     otherwise empty the windowed pool, so the user's real (old) sessions
 *     surface in the default view, seat-capped;
 *   - a foldRank tier leads the seat ranking so "N more" reveals non-folded rows
 *     before folded lanes.
 *
 * Fix (round 5) — the REACHABILITY half, REDESIGNED after the property broke four
 * times via four different count/ratio paths. The server now declares the IDENTITY
 * of the non-folded sessions across the WHOLE pool (`page.nonFoldedIds`), computed
 * by the SAME `foldsFromDefaultList` classifier the per-row `foldByDefault` uses,
 * fed the SAME inputs (record, programmatic entrypoint, first-user `Dispatch:`
 * text carried cheaply by the head index). The client loads the full list the
 * instant any declared non-folded id is NOT in hand — a SET-MEMBERSHIP test, no
 * count, ratio, threshold, or field-presence inference. Invariant: a real session
 * is reachable IFF it is non-folded, independent of page size, fold ratio, cursor
 * split, or field presence.
 *
 * This file proves BOTH halves against REAL app.js in happy-dom over a REAL server,
 * and exercises the four prior break paths as must-FAIL tests on realistic
 * legacy-shape fixtures, plus the REAL trading_volume store read-only.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Window } from 'happy-dom';
import WebSocket from 'ws';
import { findNeighborProject } from './lib/neighbor-project.mjs';
import * as hist from '../src/lib/session-history.ts';
import { foldsFromDefaultList } from '../src/lib/session-provenance.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENTRY = path.join(ROOT, 'src', 'server', 'index.ts');
const APP_JS = path.join(ROOT, 'public', 'app.js');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-bug315-data-'));
const NEIGHBOR = findNeighborProject({ excludePath: ROOT });
const NB = path.basename(NEIGHBOR);
// The user's REAL dispatch-heavy project (read-only): the exact artifact the bug
// was reported against. Derived from the home dir (never hard-code the home path —
// leak-gate), encodeCwd matches its on-disk store dir.
const REAL_HOST = path.join(os.homedir(), 'temp_things', 'trading_volume');
const REAL_ENC = hist.encodeCwd(REAL_HOST);
const REAL_STORE_DIR = path.join(os.homedir(), '.claude', 'projects', REAL_ENC);

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  const line = typeof observed === 'string' ? observed : JSON.stringify(observed);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}\n        observed: ${line}`);
  ok ? pass++ : (fail++, failures.push(name));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

async function freePort() {
  const net = await import('node:net');
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}
async function waitFor(fn, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (fn()) return true; await sleep(100); }
  return false;
}

/* The busy-state fixture, driven through whichever app.js variant is passed.
 * `reveal` chooses windowed default (false) vs the "N more" lifted view (true).
 * Returns the seated REAL-session count, whether any folded lane is seated, and
 * the ids of the first `reveal` rows for ordering assertions. */
async function runFixture(appJsPath, BASE, PORT, { reveal = false, scenario = 'flood' } = {}) {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const win = new Window({ url: `${BASE}/` });
  const doc = win.document;
  doc.write(html.replace(/<link[^>]*>/g, '').replace(/<script[^>]*><\/script>/g, ''));
  doc.close();
  const realFetch = globalThis.fetch;
  win.fetch = (input, init) => realFetch(input.startsWith('http') ? input : BASE + input, init);
  const openSockets = [];
  class TrackedWebSocket extends WebSocket {
    constructor(...a) { super(...a); this.on('error', () => {}); openSockets.push(this); }
  }
  win.WebSocket = TrackedWebSocket;
  win.location.host = `127.0.0.1:${PORT}`;
  const prev = { WebSocket: globalThis.WebSocket, fetch: globalThis.fetch, document: globalThis.document, window: globalThis.window, location: globalThis.location };
  globalThis.document = doc; globalThis.window = win; globalThis.WebSocket = win.WebSocket;
  globalThis.location = win.location; globalThis.fetch = win.fetch;

  try {
    await import(`${appJsPath}?ui=${Date.now()}-${Math.random()}`);
    const qa = (s) => [...doc.querySelectorAll(s)];
    const booted = await waitFor(() => qa('#tree button.proj').length > 0);
    if (!booted) throw new Error(`app.js never rendered a project row (${appJsPath})`);

    const S = win.__station;
    const st = S.state;
    const isOpen = scenario === 'open-recent';
    const PID = isOpen ? 'p-normal' : 'p-flood';
    const ENC = isOpen ? 'enc-normal' : 'enc-flood';
    const PNAME = isOpen ? 'Normal' : 'Flood';
    st.projects = [{ id: PID, name: PNAME, lastActivityAt: iso(1 * HOUR), hostPath: `/tmp/${PID}` }];
    st.projSort = 'recency'; S.resortProjects();
    st.expanded = new Set([PID]);

    let lanes, reals, list, current;
    if (isOpen) {
      // BUG-315 r2 regression case (IV run 01a215ae): a NORMAL project — no lanes —
      // whose ONLY recent non-folded session is currently OPEN, plus 5 OLD seen
      // non-folded sessions (out of window). The open row bypasses the pool into
      // alwaysIds (isAlwaysVisible keys on state.current.sessionId), so it is
      // EXCLUDED from inWindowPool; the 5 old are out of window, so inWindowPool is
      // empty. The r1 unguarded backfill then wrongly surfaced the 5 old rows. The
      // user sees a real session (the open one) WITHOUT any backfill, so the view
      // must be byte-identical to pre-BUG-315: just the open row.
      lanes = [];
      const open = { sessionId: 'OPEN0', encodedDir: ENC, displayTitle: 'Live working session', os: 'linux',
        lastActivityAt: iso(6 * 60 * 1000), messageCount: 40, startedBy: 'user', foldByDefault: false };
      const olds = Array.from({ length: 5 }, (_, i) =>
        ({ sessionId: `OLD${i}`, encodedDir: ENC, displayTitle: `Old ticket ${i}`, os: 'linux',
           lastActivityAt: iso((6 + i) * DAY), messageCount: 90, startedBy: 'user', foldByDefault: false }));
      reals = [open, ...olds];
      list = [open, ...olds];
      current = { projectId: PID, encodedDir: ENC, sessionId: 'OPEN0', title: 'Live working session', os: 'linux' };
    } else {
      // 40 FOLDED dispatch lanes, RECENT (1h..5d) — the clutter that buries the human.
      lanes = Array.from({ length: 40 }, (_, i) =>
        ({ sessionId: `LANE${i}`, encodedDir: ENC, displayTitle: `Dispatch: ticket=FEAT-${i}`, os: 'linux',
           lastActivityAt: iso((1 + i * 3) * HOUR), messageCount: 30, startedBy: 'agent', foldByDefault: true }));
      // 6 NON-folded user sessions, all OLD (6..11 days — out of the 72h substantial
      // window) and substantial. These are the real conversations the user wants.
      reals = Array.from({ length: 6 }, (_, i) =>
        ({ sessionId: `REAL${i}`, encodedDir: ENC, displayTitle: `Backtesting analysis ${i}`, os: 'linux',
           lastActivityAt: iso((6 + i) * DAY), messageCount: 90, startedBy: 'user', foldByDefault: false }));
      list = [...lanes, ...reals];
      current = { projectId: null, encodedDir: null, sessionId: null, title: null, os: null };
    }
    // Every row SEEN well AFTER its last activity => NOTHING reads as attention.
    // This is the live case (the user last opened these days ago) and the exact
    // state in which the old window-gated pool surfaced nothing.
    st.seen = new Map(list.map((x) => [`${ENC} ${x.sessionId}`, iso(0)]));
    st.current = current;
    // reveal=false → windowed default (shown=PAGE). reveal=true → "N more" lifted
    // to a SMALL budget (10): the real test of ordering is whether the 6 real rows
    // beat 40 more-recent lanes into a 10-row reveal.
    const sess = { loaded: true, loading: false, error: null, list, encodedDir: ENC, dirs: [] };
    sess.shown = reveal ? 10 : 6;
    sess.windowed = !reveal;
    st.sessions = new Map([[PID, sess]]);

    S.renderTree();
    const group = qa('#tree .pgroup').find((gr) => gr.querySelector('.proj .nm')?.textContent.trim() === PNAME);
    const rows = [...(group?.querySelectorAll('.kids button.row') ?? [])]
      .map((r) => r.textContent.replace(/\s+/g, ' ').trim());
    const realSeated = reals.filter((r) => rows.some((s) => s.endsWith(r.displayTitle))).length;
    const laneSeated = lanes.filter((l) => rows.some((s) => s.endsWith(l.displayTitle))).length;
    return { rows, realSeated, laneSeated };
  } finally {
    try {
      const st2 = win.__station?.state;
      if (st2?.snapPollTimer) { clearInterval(st2.snapPollTimer); st2.snapPollTimer = null; }
      if (st2?.liveTimer) { clearInterval(st2.liveTimer); st2.liveTimer = null; }
    } catch { /* never booted */ }
    for (const s of openSockets) { try { s.on('error', () => {}); s.close(); } catch { /* closed */ } }
    await sleep(150);
    globalThis.WebSocket = prev.WebSocket; globalThis.fetch = prev.fetch;
  }
}

/*
 * BUG-315 r5 — drive the REAL render branch over a PAGINATED first page and report
 * whether the reachability escalation fired (`needsFullList`). The client holds
 * page 1 only, plus the server's whole-pool facts: `serverTotal` (all candidates)
 * and `nonFoldedIds` (the IDENTITY of every non-folded session). A real session
 * beyond page 1 is reachable ONLY if the client fetches the full list, so
 * `needsFullList` firing is the reachability guarantee. `page1` is the rows in hand
 * (each `{sessionId, foldByDefault}`). We set BOTH `nonFoldedIds` (the live design)
 * AND `listedTotal` (so a count-design SIBLING finds its field) on the session;
 * each client reads only the one it cares about. `nonFoldedIds: undefined` models
 * an OLD pre-restart server that omits the field. Returns the synchronously-set
 * `needsFullList` (the queueMicrotask full fetch targets an unregistered project
 * and harmlessly no-ops).
 */
async function runEscalation(appJsPath, BASE, PORT, { page1, serverTotal, nonFoldedIds, listedTotal }) {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const win = new Window({ url: `${BASE}/` });
  const doc = win.document;
  doc.write(html.replace(/<link[^>]*>/g, '').replace(/<script[^>]*><\/script>/g, ''));
  doc.close();
  const realFetch = globalThis.fetch;
  win.fetch = (input, init) => realFetch(input.startsWith('http') ? input : BASE + input, init);
  const openSockets = [];
  class TrackedWebSocket extends WebSocket {
    constructor(...a) { super(...a); this.on('error', () => {}); openSockets.push(this); }
  }
  win.WebSocket = TrackedWebSocket;
  win.location.host = `127.0.0.1:${PORT}`;
  const prev = { WebSocket: globalThis.WebSocket, fetch: globalThis.fetch, document: globalThis.document, window: globalThis.window, location: globalThis.location };
  globalThis.document = doc; globalThis.window = win; globalThis.WebSocket = win.WebSocket;
  globalThis.location = win.location; globalThis.fetch = win.fetch;
  try {
    await import(`${appJsPath}?ui=${Date.now()}-${Math.random()}`);
    const qa = (s) => [...doc.querySelectorAll(s)];
    if (!(await waitFor(() => qa('#tree button.proj').length > 0))) throw new Error(`app.js never rendered (${appJsPath})`);
    const S = win.__station;
    const st = S.state;
    const PID = 'p-paged', ENC = 'enc-paged';
    st.projects = [{ id: PID, name: 'Paged', lastActivityAt: iso(1 * HOUR), hostPath: `/tmp/${PID}` }];
    st.projSort = 'recency'; S.resortProjects();
    st.expanded = new Set([PID]);
    st.seen = new Map(page1.map((x) => [`${ENC} ${x.sessionId}`, iso(0)]));
    st.current = { projectId: null, encodedDir: null, sessionId: null, title: null, os: null };
    // A paginated page-1 state: the rows in hand plus the server's whole-pool facts
    // and "more pages exist". nonFoldedIds is the live design; listedTotal is set
    // too so a count-design sibling has its field.
    const sess = { loaded: true, loading: false, error: null, list: page1, encodedDir: ENC, dirs: [],
      shown: 6, windowed: true, serverHasMore: true, serverTotal, nonFoldedIds, listedTotal };
    st.sessions = new Map([[PID, sess]]);
    S.renderTree();
    return sess.needsFullList === true;
  } finally {
    try {
      const st2 = win.__station?.state;
      if (st2?.snapPollTimer) { clearInterval(st2.snapPollTimer); st2.snapPollTimer = null; }
      if (st2?.liveTimer) { clearInterval(st2.liveTimer); st2.liveTimer = null; }
    } catch { /* never booted */ }
    for (const s of openSockets) { try { s.on('error', () => {}); s.close(); } catch { /* closed */ } }
    await sleep(150);
    globalThis.WebSocket = prev.WebSocket; globalThis.fetch = prev.fetch;
  }
}

// A page-1 row of the given fold class (minimal shape visibleSessions/listedCount read).
const pagedRow = (id, folded, i = 0) => ({
  sessionId: id, encodedDir: 'enc-paged',
  displayTitle: folded ? `Dispatch: ticket=FEAT-${i}` : `Backtesting analysis ${i}`,
  os: 'linux', lastActivityAt: iso((1 + i) * HOUR), messageCount: 30,
  startedBy: folded ? 'agent' : 'user', foldByDefault: folded,
});

/* The pre-fix visibleSessions: my two changes reverted (window-gated pool, no
 * fold tier), written to a public/ sibling so its ./lib/* imports still resolve. */
// The r2 pool-decision TAIL (structural "would the user see zero real sessions?"
// trigger). Shared by both sibling builders, which rewrite only this tail.
const TAIL_POST = `  const pinnedReal = pinned.some((x) => !foldsFromList(x));
  const wouldShowNoReal = alwaysIds.size === 0 && !pinnedReal && inWindowPool.length === 0;
  const pool = (windowed && wouldShowNoReal)
    ? rest.filter((x) => !alwaysIds.has(x.sessionId) && !closedAway(x) && !foldsFromList(x))
    : inWindowPool;`;
// TRUE pre-BUG-315 baseline: a plain window-gated pool, NO backfill at all. (The
// now-unused inWindowFn/inWindowPool decls above are harmless dead code in the
// sibling — they change no rendered row.)
const TAIL_PRE_BASELINE = `  const pool = rest.filter((x) => !alwaysIds.has(x.sessionId)
    && (!windowed || (!closedAway(x) && !foldsFromList(x) && (withinRecentWindow(x) || isAttentionSession(x)))));`;
// The r1 BUGGY variant (what IV run 01a215ae caught): the backfill fires on an
// empty inWindowPool WITHOUT the structural guard, so an open/pinned real row
// (excluded from inWindowPool) wrongly triggers it. Only the guard is removed;
// foldRank + the display sort stay, so this is exactly the r1 state.
const TAIL_PRE_R1 = `  const pool = (windowed && inWindowPool.length === 0)
    ? rest.filter((x) => !alwaysIds.has(x.sessionId) && !closedAway(x) && !foldsFromList(x))
    : inWindowPool;`;

// BUG-315 r5 — the LIVE reachability-escalation block (set membership against the
// server's declared non-folded identity set). Sibling builders replace this exact
// block to reproduce each PRIOR broken design and prove it strands a real session
// where the live design does not.
const ESCALATE_BLOCK = `          let escalate;
          if (Array.isArray(s.nonFoldedIds)) {
            if (s.nonFoldedIds.length === 0) escalate = false; // pool folds nothing
            else {
              const have = new Set(s.list.map((x) => x.sessionId));
              const missing = s.nonFoldedIds.some((sid) => !have.has(sid));
              const displaced = s.list.some((x) => foldsFromList(x)); // a folded row took a loaded slot
              escalate = missing && displaced;
            }
          } else {
            escalate = s.list.some((x) => foldsFromList(x)); // old server (no set) → fail safe
          }`;
// PRIOR BREAK #5 — the r7 MISSING-ONLY set-membership design (no displacement
// guard): escalates whenever ANY declared non-folded id is unloaded. A project of N
// recent in-window reals plus ONE old off-page lane lists all N reals in
// `nonFoldedIds`; page 1 holds only the first pageful, so `missing` is trivially true
// and the client force-fetches the WHOLE list on first render — the FEAT-199 cost
// BUG-315 r8 removes (while the SAME project minus the lane, nonFoldedIds=[], fetches
// page 1 only).
const ESCALATE_MISSING_ONLY = `          let escalate;
          if (Array.isArray(s.nonFoldedIds)) {
            if (s.nonFoldedIds.length === 0) escalate = false; // pool folds nothing
            else {
              const have = new Set(s.list.map((x) => x.sessionId));
              escalate = s.nonFoldedIds.some((sid) => !have.has(sid));
            }
          } else {
            escalate = s.list.some((x) => foldsFromList(x)); // old server (no set) → fail safe
          }`;
// PRIOR BREAK #1 — the r2 RATIO (`listedCount*10 < length`). Missed 54 folded + 6
// real = exactly 10% (6*10 < 60 is FALSE) and stranded a 7th real on page 2.
const ESCALATE_RATIO = `          const escalate = listedCount(s) * 10 < s.list.length;`;
// PRIOR BREAK #2/#4 — the r3/r4 exact-COUNT design (`listedTotal`). On legacy
// record-less `Dispatch:`-only lanes the count DIVERGED from the per-row fold and
// over-counted them as listed, so `listedTotal` collapsed to `serverTotal`, the
// `listedTotal < serverTotal` guard went FALSE, and escalation never fired (IV run
// 01a215dc: declared 76 listed for 6 real / 70 folded).
const ESCALATE_COUNT = `          const escalate = typeof s.listedTotal === 'number' && listedCount(s) < s.listedTotal && s.listedTotal < (s.serverTotal ?? Infinity);`;
// PRIOR BREAK #3 — a STRICT set client with NO old-server fallback: when the field
// is absent (new client served from disk vs not-yet-restarted server) it does
// nothing and the reals stay stranded until the restart.
const ESCALATE_STRICT = `          let escalate = false;
          if (Array.isArray(s.nonFoldedIds) && s.nonFoldedIds.length > 0) {
            const have = new Set(s.list.map((x) => x.sessionId));
            escalate = s.nonFoldedIds.some((sid) => !have.has(sid));
          }`;

function buildSibling(tag, needle, replacement) {
  let src = fs.readFileSync(APP_JS, 'utf8');
  if (!src.includes(needle)) throw new Error(`could not find the ${tag} needle to build its sibling — update this test`);
  src = src.replace(needle, replacement);
  const p = path.join(ROOT, 'public', `.bug315-${tag}-${process.pid}.js`);
  fs.writeFileSync(p, src);
  return p;
}

/*
 * A REAL fixture store under `storeDir`: `nFolded` folded lanes + `nReal`
 * interactive sessions as actual .jsonl transcripts the server reads through its
 * real head index. Two shapes:
 *   - entrypoint mode (legacy=false): lanes carry `entrypoint: 'sdk-cli'`
 *     (programmatic → folded); reals carry `entrypoint: 'cli'` (interactive).
 *   - legacy mode (legacy=true): NO entrypoint field and NO provenance record on
 *     ANY row — folding must rest SOLELY on the first user message. Lanes open
 *     with a `Dispatch:` declaration (record-less pre-provenance lanes → folded via
 *     looksAgentDispatched); reals open with plain prose (shown). This is the exact
 *     round-4 divergence shape (IV iv315-legacy): the OLD count classified these
 *     lanes as LISTED because the head pass lacked the first-message text; the r5
 *     server captures `firstUserText` in the SAME head read and folds them.
 * Returns the real/lane id sets for exact-identity assertions.
 */
function seedFixtureStore(storeDir, hostPath, { nFolded, nReal, legacy = false }) {
  fs.mkdirSync(hostPath, { recursive: true }); // the registry requires a real host dir
  const enc = hist.encodeCwd(hostPath);
  const dir = path.join(storeDir, enc);
  fs.mkdirSync(dir, { recursive: true });
  const laneIds = [], realIds = [];
  const write = (id, { entrypoint, firstMsg, i }) => {
    const ts = iso((i + 1) * HOUR);
    const userEntry = { type: 'user', sessionId: id, cwd: hostPath, timestamp: ts,
      message: { role: 'user', content: firstMsg } };
    if (entrypoint) userEntry.entrypoint = entrypoint;
    const asstEntry = { type: 'assistant', sessionId: id, cwd: hostPath, timestamp: ts,
      message: { role: 'assistant', model: 'claude-x', content: 'ok' } };
    if (entrypoint) asstEntry.entrypoint = entrypoint;
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), [JSON.stringify(userEntry), JSON.stringify(asstEntry)].join('\n') + '\n');
  };
  for (let i = 0; i < nFolded; i++) {
    const id = `lane-${String(i).padStart(4, '0')}`;
    laneIds.push(id);
    write(id, {
      entrypoint: legacy ? null : 'sdk-cli',
      firstMsg: `Dispatch: ticket=FEAT-${i} phase=fixing round=1 class=fix`,
      i,
    });
  }
  for (let i = 0; i < nReal; i++) {
    const id = `real-${String(i).padStart(4, '0')}`;
    realIds.push(id);
    write(id, {
      entrypoint: legacy ? null : 'cli',
      firstMsg: `Backtesting analysis ${i}: please review the strategy results`,
      i: nFolded + i,
    });
  }
  return { laneIds: new Set(laneIds), realIds: new Set(realIds) };
}

// BUG-315 r6 — a store of DELAYED-first-prompt transcripts: the first real user
// message sits in the un-sampled middle of a large file (big injected preamble
// before the `Dispatch:` charter / genuine prompt), so the sampled readSessionMeta
// misses it and ONLY the head index's streamed fallback recovers it. Small enough
// that every row is IN-WINDOW on one page — the case where the per-row fold and the
// pool classifier must still agree (ARCH-010).
function seedDelayedStore(storeDir, hostPath) {
  fs.mkdirSync(hostPath, { recursive: true });
  const enc = hist.encodeCwd(hostPath);
  const dir = path.join(storeDir, enc);
  fs.mkdirSync(dir, { recursive: true });
  const writeDelayed = (id, firstMsg, i) => {
    const ts = iso((i + 1) * HOUR);
    const pad = (tag) => JSON.stringify({ type: 'assistant', sessionId: id, cwd: hostPath, timestamp: ts,
      message: { role: 'assistant', model: 'claude-x', content: 'x'.repeat(4000) + tag } });
    const lines = [];
    let b = 0;
    for (let k = 0; b < 320 * 1024; k++) { const l = pad(`pre${k}`); lines.push(l); b += l.length + 1; }
    lines.push(JSON.stringify({ type: 'user', sessionId: id, cwd: hostPath, timestamp: ts,
      message: { role: 'user', content: firstMsg } }));
    b = 0;
    for (let k = 0; b < 320 * 1024; k++) { const l = pad(`post${k}`); lines.push(l); b += l.length + 1; }
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.join('\n') + '\n');
  };
  // Two normal (fast-path) reals so the project is not degenerate, then the two
  // delayed sessions as the NEWEST rows (guaranteed in-window on page 1).
  const laneId = 'delayed-lane', realId = 'delayed-real';
  writeDelayed('plain-real-0', 'Review the quarterly backtest results please', 0);
  writeDelayed('plain-real-1', 'Walk me through the storage layout', 1);
  writeDelayed(realId, 'Backtesting analysis: please review the strategy for the quarter', 2);
  writeDelayed(laneId, 'Dispatch: ticket=BUG-315 phase=fixing round=6 class=fix', 3);
  return { laneId, realId };
}

// BUG-315 r7 — a store exercising the TWO divergence paths r6's overlay left open,
// as real transcripts the server reads end-to-end:
//   • LATE-ENTRYPOINT — the first USER entry carries no `entrypoint`; a later
//     (assistant) entry does. A reader that stops at the first user prompt freezes
//     `entrypoint` at null and classifies an sdk lane as a real session.
//   • TAIL-SHADOW — the first real user message (a `Dispatch:` charter) sits in the
//     un-sampled MIDDLE; a LATER user message sits in the sampled tail. A reader
//     that fills firstUserText from the tail sample shadows the true first with the
//     later one, so the lane no longer looks dispatched.
// Each shape has a lane (must FOLD) and a real control (must SHOW).
function seedLateAndShadowStore(storeDir, hostPath) {
  fs.mkdirSync(hostPath, { recursive: true });
  const enc = hist.encodeCwd(hostPath);
  const dir = path.join(storeDir, enc);
  fs.mkdirSync(dir, { recursive: true });
  const ids = {};
  // Late-entrypoint: the user entry has NO entrypoint; the assistant does.
  const writeLate = (id, firstMsg, ep, i) => {
    const ts = iso((i + 1) * HOUR);
    const userEntry = { type: 'user', sessionId: id, cwd: hostPath, timestamp: ts, message: { role: 'user', content: firstMsg } };
    const asstEntry = { type: 'assistant', sessionId: id, cwd: hostPath, timestamp: ts, entrypoint: ep, message: { role: 'assistant', model: 'claude-x', content: 'ok' } };
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), [JSON.stringify(userEntry), JSON.stringify(asstEntry)].join('\n') + '\n');
  };
  writeLate(ids.lateLane = 'late-lane', 'kick off the parameter sweep', 'sdk-cli', 10);
  writeLate(ids.lateReal = 'late-real', 'walk me through the results', 'cli', 11);
  // Tail-shadow: Dispatch/real-prose first prompt in the middle, a LATER user
  // message within the sampled tail. (No entrypoint — fold rests on the message.)
  const writeShadow = (id, firstMsg, laterMsg, i) => {
    const ts = iso((i + 1) * HOUR);
    const pad = (tag) => JSON.stringify({ type: 'assistant', sessionId: id, cwd: hostPath, timestamp: ts, message: { role: 'assistant', model: 'claude-x', content: 'x'.repeat(4000) + tag } });
    const lines = [];
    let b = 0;
    for (let k = 0; b < 320 * 1024; k++) { const l = pad(`pre${k}`); lines.push(l); b += l.length + 1; }
    lines.push(JSON.stringify({ type: 'user', sessionId: id, cwd: hostPath, timestamp: ts, message: { role: 'user', content: firstMsg } }));
    b = 0;
    for (let k = 0; b < 380 * 1024; k++) { const l = pad(`mid${k}`); lines.push(l); b += l.length + 1; }
    lines.push(JSON.stringify({ type: 'user', sessionId: id, cwd: hostPath, timestamp: ts, message: { role: 'user', content: laterMsg } }));
    b = 0;
    for (let k = 0; b < 20 * 1024; k++) { const l = pad(`post${k}`); lines.push(l); b += l.length + 1; }
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.join('\n') + '\n');
  };
  writeShadow(ids.shadowLane = 'shadow-lane', 'Dispatch: ticket=BUG-315 phase=fixing round=7 class=plan+review', 'what is the status now?', 12);
  writeShadow(ids.shadowReal = 'shadow-real', 'Please analyse the drawdown profile for the quarter', 'and the sharpe ratio?', 13);
  // Fallback-late-entrypoint (BUG-315 r8): a >512 KB file where BOTH the first USER
  // prompt and the `entrypoint`-bearing entry sit PAST the 256 KB head sample, so the
  // reader reaches its byte-0 STREAMED fallback. The sdk-cli entry precedes the prompt
  // in byte order; the fallback must capture entrypoint as it streams (r8) or it
  // returns entrypoint=null and this sdk lane surfaces as a real session. sessionId/cwd
  // sit on the first entry (captured in the fast window) so the tail scan never runs.
  const writeFallbackLate = (id, firstMsg, ep, i) => {
    const ts = iso((i + 1) * HOUR);
    const base = { sessionId: id, cwd: hostPath, timestamp: ts };
    const pad = (tag) => JSON.stringify({ ...base, type: 'assistant', message: { role: 'assistant', model: 'claude-x', content: 'x'.repeat(4000) + tag } });
    const lines = [];
    let b = 0;
    for (let k = 0; b < 300 * 1024; k++) { const l = pad(`pre${k}`); lines.push(l); b += l.length + 1; } // no entrypoint, fills past the 256KB head
    lines.push(JSON.stringify({ ...base, type: 'assistant', entrypoint: ep, message: { role: 'assistant', model: 'claude-x', content: 'ok' } })); // the entrypoint entry, past the head
    lines.push(JSON.stringify({ ...base, type: 'user', message: { role: 'user', content: firstMsg } })); // the delayed first prompt, after it
    b = 0;
    for (let k = 0; b < 260 * 1024; k++) { const l = pad(`post${k}`); lines.push(l); b += l.length + 1; } // push total past HEAD+TAIL (512KB)
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.join('\n') + '\n');
  };
  writeFallbackLate(ids.fallbackLane = 'fallback-late-lane', 'kick off the nightly parameter sweep', 'sdk-cli', 14);
  return ids;
}

async function startServer(label, { projectsDir } = {}) {
  const PORT = await freePort();
  const BASE = `http://127.0.0.1:${PORT}`;
  const DATADIR = fs.mkdtempSync(path.join(os.tmpdir(), `cs-bug315-${label}-data-`));
  const env = { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', CLAUDE_STATION_DATA: DATADIR };
  if (projectsDir) env.CLAUDE_PROJECTS_DIR = projectsDir;
  const proc = spawn(process.execPath, [ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  proc.stderr?.on('data', (d) => process.stderr.write(`  [${label}!] ${d}`));
  let up = false;
  for (let i = 0; i < 150 && !up; i++) { try { await fetch(`${BASE}/api/health`); up = true; } catch { await sleep(200); } }
  if (!up) throw new Error(`${label} server never became healthy`);
  return { proc, PORT, BASE, DATADIR };
}

async function register(BASE, hostPath, name) {
  const reg = await fetch(`${BASE}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hostPath, name }),
  });
  if (!reg.ok) throw new Error(`could not register ${name}: ${await reg.text()}`);
  return (await reg.json()).project.id;
}

const servers = [];
const siblings = [];
const seededHosts = [];

async function main() {
  console.log('\n========== BUG-315 — dispatch flood buries the user\'s own sessions ==========');
  if (!fs.existsSync(NEIGHBOR)) throw new Error(`precondition failed: ${NEIGHBOR} missing`);

  // ---- SEATING half (happy-dom over a REAL server): the user's own sessions seat
  // in the default view and lead the "N more" reveal; normal projects unchanged.
  const srv = await startServer('seat');
  servers.push(srv.proc);
  await register(srv.BASE, NEIGHBOR, NB);
  const { BASE, PORT } = srv;

  const postDefault = await runFixture(APP_JS, BASE, PORT, { reveal: false });
  console.log(`  [post default] ${JSON.stringify(postDefault.rows)}`);
  check('post-fix DEFAULT view: the user\'s own (old, non-folded) sessions are SEATED',
    postDefault.realSeated >= 4, `realSeated=${postDefault.realSeated}/6`);
  check('post-fix DEFAULT view: NO folded dispatch lane is seated (default view stays clean)',
    postDefault.laneSeated === 0, `laneSeated=${postDefault.laneSeated}`);

  const lastRealThenFirstLane = (rows, reals, lanes) => {
    const isReal = (s) => reals.some((r) => s.endsWith(r.displayTitle));
    const isLane = (s) => lanes.some((l) => s.endsWith(l.displayTitle));
    const lastReal = rows.reduce((acc, s, i) => (isReal(s) ? i : acc), -1);
    const firstLane = rows.findIndex(isLane);
    return { lastReal, firstLane };
  };
  const REALS = Array.from({ length: 6 }, (_, i) => ({ displayTitle: `Backtesting analysis ${i}` }));
  const LANES = Array.from({ length: 40 }, (_, i) => ({ displayTitle: `Dispatch: ticket=FEAT-${i}` }));

  const postReveal = await runFixture(APP_JS, BASE, PORT, { reveal: true });
  console.log(`  [post reveal ] ${JSON.stringify(postReveal.rows)}`);
  check('post-fix "N more": ALL 6 real sessions reach the reveal (fold tier seats them over lanes)',
    postReveal.realSeated === 6, `realSeated=${postReveal.realSeated}/6 of a 10-row reveal`);
  const postOrder = lastRealThenFirstLane(postReveal.rows, REALS, LANES);
  check('post-fix "N more": every real session is DISPLAYED above every lane (reals lead the reveal)',
    postOrder.lastReal >= 0 && (postOrder.firstLane === -1 || postOrder.lastReal < postOrder.firstLane),
    `lastRealIdx=${postOrder.lastReal} firstLaneIdx=${postOrder.firstLane}`);

  const prefixPath = buildSibling('prefix', TAIL_POST, TAIL_PRE_BASELINE);
  siblings.push(prefixPath);
  // the prefix sibling also reverts the rank + shown blocks (foldRank removed):
  {
    let src = fs.readFileSync(prefixPath, 'utf8');
    const RANK_POST = `  const foldRank = (x) => (foldsFromList(x) ? 1 : 0);
  const windowRank = (x) => (withinRecentWindow(x) ? 0 : 1);
  const briefRank = (x) => (isBriefSession(x) ? 1 : 0);
  const ranked = pool.slice().sort((a, b) =>
    foldRank(a) - foldRank(b)
    || windowRank(a) - windowRank(b)
    || briefRank(a) - briefRank(b)
    || (isAttentionSession(b) ? 1 : 0) - (isAttentionSession(a) ? 1 : 0));`;
    const RANK_PRE = `  const windowRank = (x) => (withinRecentWindow(x) ? 0 : 1);
  const briefRank = (x) => (isBriefSession(x) ? 1 : 0);
  const ranked = pool.slice().sort((a, b) =>
    windowRank(a) - windowRank(b)
    || briefRank(a) - briefRank(b)
    || (isAttentionSession(b) ? 1 : 0) - (isAttentionSession(a) ? 1 : 0));`;
    const SHOWN_POST = `  const shown = rest.filter((x) => keep.has(x.sessionId)).sort((a, b) => foldRank(a) - foldRank(b));`;
    const SHOWN_PRE = `  const shown = rest.filter((x) => keep.has(x.sessionId));`;
    if (!src.includes(RANK_POST) || !src.includes(SHOWN_POST)) throw new Error('could not find post-fix RANK/SHOWN blocks to revert — update this test');
    src = src.replace(RANK_POST, RANK_PRE).replace(SHOWN_POST, SHOWN_PRE);
    fs.writeFileSync(prefixPath, src);
  }
  const preDefault = await runFixture(prefixPath, BASE, PORT, { reveal: false });
  console.log(`  [pre  default] ${JSON.stringify(preDefault.rows)}`);
  check('MUST-FAIL pre-fix DEFAULT view: ZERO real sessions seated (empty list over a huge "N more")',
    preDefault.realSeated === 0, `realSeated(pre)=${preDefault.realSeated}`);

  const preReveal = await runFixture(prefixPath, BASE, PORT, { reveal: true });
  console.log(`  [pre  reveal ] ${JSON.stringify(preReveal.rows)}`);
  check('MUST-FAIL pre-fix "N more": real sessions BURIED — fewer reach the 10-row reveal than post-fix',
    preReveal.realSeated < postReveal.realSeated, `realSeated(pre)=${preReveal.realSeated} post=${postReveal.realSeated}`);

  const r2Open = await runFixture(APP_JS, BASE, PORT, { scenario: 'open-recent', reveal: false });
  const baseOpen = await runFixture(prefixPath, BASE, PORT, { scenario: 'open-recent', reveal: false });
  check('CRITERION 3: normal project with an OPEN recent session renders byte-identical to pre-BUG-315',
    JSON.stringify(r2Open.rows) === JSON.stringify(baseOpen.rows)
      && r2Open.rows.length === 1 && r2Open.rows.some((s) => s.endsWith('Live working session')),
    `r2=${JSON.stringify(r2Open.rows)} base=${JSON.stringify(baseOpen.rows)}`);

  const r1Path = buildSibling('r1', TAIL_POST, TAIL_PRE_R1);
  siblings.push(r1Path);
  const r1Open = await runFixture(r1Path, BASE, PORT, { scenario: 'open-recent', reveal: false });
  check('MUST-FAIL r1 (no structural guard): the open-recent normal project gains backfilled OLD rows',
    r1Open.rows.length > baseOpen.rows.length && r1Open.rows.some((s) => s.endsWith('Old ticket 0')),
    `r1Rows=${r1Open.rows.length} baseRows=${baseOpen.rows.length}`);

  // ---- SERVER half (ARCH-010): the REAL server declares the exact non-folded
  // IDENTITY set from REAL fixture stores over the CHEAP head read (never a full
  // parse). One scratch projects dir holds both fixture shapes + a read-only
  // symlink to the user's real store; one server serves all three.
  const FX_STORE = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-bug315-store-'));
  const SDK_HOST = `/tmp/cs-bug315-sdk-${process.pid}`;
  const LEGACY_HOST = `/tmp/cs-bug315-legacy-${process.pid}`;
  seededHosts.push(SDK_HOST, LEGACY_HOST);
  const sdk = seedFixtureStore(FX_STORE, SDK_HOST, { nFolded: 500, nReal: 5, legacy: false });
  const legacy = seedFixtureStore(FX_STORE, LEGACY_HOST, { nFolded: 200, nReal: 4, legacy: true });

  const fx = await startServer('fx', { projectsDir: FX_STORE });
  servers.push(fx.proc);
  const { BASE: FX_BASE, PORT: FX_PORT } = fx;

  // (1) entrypoint-shape: nonFoldedIds = EXACTLY the 5 real ids, over the head read.
  const sdkPid = await register(FX_BASE, SDK_HOST, 'sdk-fixture');
  const sdkPage = await (await fetch(`${FX_BASE}/api/projects/${sdkPid}/sessions?limit=2`)).json();
  const sdkIds = sdkPage.page?.nonFoldedIds ?? null;
  const sdkOk = Array.isArray(sdkIds) && sdkIds.length === 5 && sdkIds.every((id) => sdk.realIds.has(id));
  console.log(`  [sdk page] total=${sdkPage.page?.total} nonFoldedIds=${JSON.stringify(sdkIds)} hasMore=${sdkPage.page?.hasMore}`);
  check('SERVER entrypoint-shape: page.nonFoldedIds = EXACTLY the 5 real ids (5 of 505), cheaply from the head read',
    sdkOk && sdkPage.page?.total === 505 && sdkPage.page?.hasMore === true,
    `ids=${JSON.stringify(sdkIds)} total=${sdkPage.page?.total}`);

  // (2) LEGACY-shape (the round-4 two-break root cause): record-less, entrypoint-less
  // Dispatch-only lanes. nonFoldedIds must = EXACTLY the real ids — NOT over-counted.
  const legacyPid = await register(FX_BASE, LEGACY_HOST, 'legacy-fixture');
  const legacyPage = await (await fetch(`${FX_BASE}/api/projects/${legacyPid}/sessions?limit=2`)).json();
  const legacyIds = legacyPage.page?.nonFoldedIds ?? null;
  const legacyOk = Array.isArray(legacyIds) && legacyIds.length === 4 && legacyIds.every((id) => legacy.realIds.has(id));
  console.log(`  [legacy page] total=${legacyPage.page?.total} nonFoldedIds=${JSON.stringify(legacyIds)} hasMore=${legacyPage.page?.hasMore}`);
  check('SERVER legacy-shape (record-less Dispatch-only lanes): nonFoldedIds = EXACTLY the 4 real ids — NO over-count (r4 fix)',
    legacyOk && legacyPage.page?.total === 204,
    `ids=${JSON.stringify(legacyIds)} total=${legacyPage.page?.total}`);
  check('SERVER legacy-shape: every record-less Dispatch-only lane is FOLDED out (0 of 200 counted non-folded)',
    Array.isArray(legacyIds) && legacyIds.every((id) => !legacy.laneIds.has(id)),
    `laneLeak=${Array.isArray(legacyIds) ? legacyIds.filter((id) => legacy.laneIds.has(id)).length : 'n/a'}`);

  // (2c) BUG-315 r6 — ONE DERIVATION, END-TO-END (ARCH-010). An in-window
  // delayed-first-prompt lane must be folded by the per-row `foldByDefault` AND
  // absent from `nonFoldedIds` (not: folded by the pool, shown by the row). The
  // real server reads these ~660 KB files through BOTH the head index (pool) and
  // readSessionMeta (per-row) — the overlay in `metaForCand` makes them agree.
  const DELAYED_HOST = `/tmp/cs-bug315-delayed-${process.pid}`;
  seededHosts.push(DELAYED_HOST);
  const delayed = seedDelayedStore(FX_STORE, DELAYED_HOST);
  const delayedPid = await register(FX_BASE, DELAYED_HOST, 'delayed-fixture');
  const delayedPage = await (await fetch(`${FX_BASE}/api/projects/${delayedPid}/sessions?limit=60`)).json();
  const dRows = delayedPage.page?.sessions ?? delayedPage.sessions ?? [];
  const dNon = delayedPage.page?.nonFoldedIds ?? null;
  const laneRow = dRows.find((r) => r.sessionId === delayed.laneId);
  const realRow = dRows.find((r) => r.sessionId === delayed.realId);
  console.log(`  [delayed page] total=${delayedPage.page?.total} nonFoldedIds=${JSON.stringify(dNon)} laneFold=${laneRow?.foldByDefault} realFold=${realRow?.foldByDefault}`);
  check('E2E in-window delayed LANE: row foldByDefault=TRUE AND absent from nonFoldedIds (one derivation — no pool/row split)',
    !!laneRow && laneRow.foldByDefault === true && Array.isArray(dNon) && !dNon.includes(delayed.laneId),
    `laneRow=${!!laneRow} fold=${laneRow?.foldByDefault} inNonFolded=${Array.isArray(dNon) ? dNon.includes(delayed.laneId) : 'n/a'}`);
  check('E2E in-window delayed REAL: row foldByDefault=FALSE AND present in nonFoldedIds (shown, reachable)',
    !!realRow && realRow.foldByDefault === false && Array.isArray(dNon) && dNon.includes(delayed.realId),
    `realRow=${!!realRow} fold=${realRow?.foldByDefault} inNonFolded=${Array.isArray(dNon) ? dNon.includes(delayed.realId) : 'n/a'}`);

  // (2b) BUG-315 r6 — DELAYED FIRST PROMPT. A legacy dispatch lane whose first
  // real user message sits in the un-sampled MIDDLE of a large transcript (a big
  // injected preamble before the `Dispatch:` charter) defeated BOTH bounded head
  // and tail samples → firstUserText=null → the lane classified NON-folded and
  // shown as a real session (IV run 01a215fc, bytes=900667). The streamed EXACT
  // fallback recovers the first prompt; a bounded-only scan (the pre-fix sibling)
  // still misses it. Tested directly on readSessionHeadFacts (the pool-classifier
  // input), over files where the prompt is provably past head+tail.
  {
    const DELAY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-bug315-delay-'));
    const HOST = `/tmp/cs-bug315-delay-host-${process.pid}`;
    const HEAD = 256 * 1024, TAIL = 256 * 1024;
    const writeDelayed = (id, firstMsg) => {
      const ts = iso(HOUR);
      const pad = (tag) => JSON.stringify({ type: 'assistant', sessionId: id, cwd: HOST, timestamp: ts,
        message: { role: 'assistant', model: 'claude-x', content: 'x'.repeat(4000) + tag } });
      const lines = [];
      let b = 0;
      for (let i = 0; b < 320 * 1024; i++) { const l = pad(`pre${i}`); lines.push(l); b += l.length + 1; }
      const promptOffset = b;
      lines.push(JSON.stringify({ type: 'user', sessionId: id, cwd: HOST, timestamp: ts,
        message: { role: 'user', content: firstMsg } }));
      b = 0;
      for (let i = 0; b < 320 * 1024; i++) { const l = pad(`post${i}`); lines.push(l); b += l.length + 1; }
      const fp = path.join(DELAY_DIR, `${id}.jsonl`);
      fs.writeFileSync(fp, lines.join('\n') + '\n');
      return { fp, promptOffset, size: fs.statSync(fp).size };
    };
    // The pre-fix sibling: a bounded head+tail scan with NO streamed fallback.
    const boundedFirstUser = (fp) => {
      const size = fs.statSync(fp).size;
      const fd = fs.openSync(fp, 'r');
      try {
        const rd = (pos, len) => { const buf = Buffer.alloc(len); const n = fs.readSync(fd, buf, 0, len, pos); return buf.subarray(0, n); };
        const scan = (buf, dropFirst, dropLast) => {
          const ls = buf.toString('utf8').split('\n');
          if (dropLast) ls.pop();
          if (dropFirst) ls.shift();
          for (const line of ls) {
            let e; try { e = JSON.parse(line); } catch { continue; }
            if (e?.type === 'user' && typeof e?.message?.content === 'string') return e.message.content;
          }
          return null;
        };
        if (size <= HEAD + TAIL) return scan(rd(0, size), false, false);
        return scan(rd(0, HEAD), false, true) ?? scan(rd(size - TAIL, TAIL), true, false);
      } finally { fs.closeSync(fd); }
    };
    const laneMsg = 'Dispatch: ticket=BUG-315 phase=fixing round=6 class=fix';
    const realMsg = 'Backtesting analysis: please review the strategy results for the quarter';
    const lane = writeDelayed('delayed-lane', laneMsg);
    const real = writeDelayed('delayed-real', realMsg);
    const gapOk = (d) => d.size > HEAD + TAIL && d.promptOffset > HEAD && d.promptOffset < d.size - TAIL;
    check('DELAYED fixture: first prompt is provably in the un-sampled middle (past head, before tail)',
      gapOk(lane) && gapOk(real),
      `lane{size=${lane.size},off=${lane.promptOffset}} real{size=${real.size},off=${real.promptOffset}}`);

    const laneBounded = boundedFirstUser(lane.fp);
    check('MUST-FAIL pre-fix (bounded head+tail only): the delayed Dispatch lane is NOT found → firstUserText=null → classified NON-folded (the stray-lane bug)',
      laneBounded === null && !foldsFromDefaultList({ sessionId: 'delayed-lane', entrypoint: null, firstUserMessage: laneBounded }),
      `boundedFirstUser=${JSON.stringify(laneBounded)}`);

    const t0 = Date.now();
    const laneFacts = hist.readSessionHeadFacts(lane.fp);
    const laneMs = Date.now() - t0;
    check('POST-fix: the streamed fallback recovers the delayed Dispatch prompt → the lane FOLDS',
      laneFacts.firstUserText === laneMsg &&
      foldsFromDefaultList({ sessionId: 'delayed-lane', entrypoint: laneFacts.entrypoint ?? null, firstUserMessage: laneFacts.firstUserText }),
      `firstUserText=${JSON.stringify(laneFacts.firstUserText)} ms=${laneMs}`);

    const realFacts = hist.readSessionHeadFacts(real.fp);
    check('POST-fix anti-regression: a REAL session with a delayed genuine prompt STAYS non-folded (fallback never folds on unknown)',
      realFacts.firstUserText === realMsg &&
      !foldsFromDefaultList({ sessionId: 'delayed-real', entrypoint: realFacts.entrypoint ?? null, firstUserMessage: realFacts.firstUserText }),
      `firstUserText=${JSON.stringify(realFacts.firstUserText)}`);

    // FEAT-199: the fallback only reads a file that defeated both samples; a SMALL
    // normal file (fold-decided in the fast path) must never trigger the stream.
    // Measured indirectly by the real-store budget below; here assert the delayed
    // read itself is bounded (one streamed pass, stops at the first prompt).
    check('FEAT-199: the streamed fallback stops early (bounded cost on a delayed lane)',
      laneMs < 2000, `delayed read ${laneMs}ms (ceiling 2000ms)`);
    fs.rmSync(DELAY_DIR, { recursive: true, force: true });
  }

  // (2d) BUG-315 r7 — LATE-ENTRYPOINT + TAIL-SHADOW, END-TO-END through the server.
  // The two divergence paths r6's overlay left open, now closed by the single
  // head-index fold-fact reader. Driven through the real route (foldByDefault +
  // nonFoldedIds) over real transcripts.
  const LAS_HOST = `/tmp/cs-bug315-las-${process.pid}`;
  seededHosts.push(LAS_HOST);
  const las = seedLateAndShadowStore(FX_STORE, LAS_HOST);
  const lasPid = await register(FX_BASE, LAS_HOST, 'late-shadow-fixture');
  const lasPage = await (await fetch(`${FX_BASE}/api/projects/${lasPid}/sessions?limit=60`)).json();
  const lasRows = lasPage.page?.sessions ?? lasPage.sessions ?? [];
  const lasNon = lasPage.page?.nonFoldedIds ?? null;
  const rowOf = (id) => lasRows.find((r) => r.sessionId === id);
  console.log(`  [late/shadow page] total=${lasPage.page?.total} nonFoldedIds=${JSON.stringify(lasNon)} ` +
    `lateLane=${rowOf(las.lateLane)?.foldByDefault} lateReal=${rowOf(las.lateReal)?.foldByDefault} ` +
    `shadowLane=${rowOf(las.shadowLane)?.foldByDefault} shadowReal=${rowOf(las.shadowReal)?.foldByDefault}`);
  check('E2E LATE-ENTRYPOINT lane: foldByDefault=TRUE AND absent from nonFoldedIds (entrypoint on a later entry still caught)',
    rowOf(las.lateLane)?.foldByDefault === true && Array.isArray(lasNon) && !lasNon.includes(las.lateLane),
    `fold=${rowOf(las.lateLane)?.foldByDefault} inNonFolded=${Array.isArray(lasNon) ? lasNon.includes(las.lateLane) : 'n/a'}`);
  check('E2E LATE-ENTRYPOINT real (cli on a later entry): foldByDefault=FALSE AND present in nonFoldedIds (not over-folded)',
    rowOf(las.lateReal)?.foldByDefault === false && Array.isArray(lasNon) && lasNon.includes(las.lateReal),
    `fold=${rowOf(las.lateReal)?.foldByDefault} inNonFolded=${Array.isArray(lasNon) ? lasNon.includes(las.lateReal) : 'n/a'}`);
  check('E2E TAIL-SHADOW lane: foldByDefault=TRUE AND absent from nonFoldedIds (true first Dispatch beats a later tail message)',
    rowOf(las.shadowLane)?.foldByDefault === true && Array.isArray(lasNon) && !lasNon.includes(las.shadowLane),
    `fold=${rowOf(las.shadowLane)?.foldByDefault} inNonFolded=${Array.isArray(lasNon) ? lasNon.includes(las.shadowLane) : 'n/a'}`);
  check('E2E TAIL-SHADOW real: foldByDefault=FALSE AND present in nonFoldedIds (shown, reachable)',
    rowOf(las.shadowReal)?.foldByDefault === false && Array.isArray(lasNon) && lasNon.includes(las.shadowReal),
    `fold=${rowOf(las.shadowReal)?.foldByDefault} inNonFolded=${Array.isArray(lasNon) ? lasNon.includes(las.shadowReal) : 'n/a'}`);
  check('E2E FALLBACK-LATE-ENTRYPOINT lane (>512KB, entrypoint + prompt both past the head sample): foldByDefault=TRUE AND absent from nonFoldedIds',
    rowOf(las.fallbackLane)?.foldByDefault === true && Array.isArray(lasNon) && !lasNon.includes(las.fallbackLane),
    `fold=${rowOf(las.fallbackLane)?.foldByDefault} inNonFolded=${Array.isArray(lasNon) ? lasNon.includes(las.fallbackLane) : 'n/a'}`);

  // (2e) BUG-315 r7 — UNIT must-FAIL on the exact fold-fact reader. A reader that
  // short-circuits at the first user prompt (the r6 scan) freezes the entrypoint;
  // a reader that fills firstUserText from the tail sample (the r6 tail scan)
  // shadows the true first. Both misclassify a LANE as a real session. The fixed
  // readSessionHeadFacts classifies both correctly.
  {
    const encLas = hist.encodeCwd(LAS_HOST);
    const lasDir = path.join(FX_STORE, encLas);
    const fp = (id) => path.join(lasDir, `${id}.jsonl`);
    // Pre-fix LATE-ENTRYPOINT: stop at the first user prompt → entrypoint frozen null.
    const shortCircuitFacts = (file) => {
      const size = fs.statSync(file).size;
      const fd = fs.openSync(file, 'r');
      try {
        const buf = Buffer.alloc(Math.min(size, 64 * 1024));
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        let entrypoint = null, firstUserText = null;
        for (const line of buf.subarray(0, n).toString('utf8').split('\n')) {
          let e; try { e = JSON.parse(line); } catch { continue; }
          if (!entrypoint && typeof e?.entrypoint === 'string' && e.entrypoint) entrypoint = e.entrypoint;
          if (firstUserText === null && e?.type === 'user' && typeof e?.message?.content === 'string') { firstUserText = e.message.content; break; }
        }
        return { entrypoint, firstUserText };
      } finally { fs.closeSync(fd); }
    };
    const preLate = shortCircuitFacts(fp(las.lateLane));
    check('MUST-FAIL pre-fix (short-circuit at first prompt): the LATE-ENTRYPOINT sdk lane reads entrypoint=null → classified NON-folded (stray lane)',
      preLate.entrypoint === null && !foldsFromDefaultList({ sessionId: 'x', entrypoint: preLate.entrypoint, firstUserMessage: preLate.firstUserText }),
      `preFix=${JSON.stringify(preLate)}`);
    const lateFacts = hist.readSessionHeadFacts(fp(las.lateLane));
    check('POST-fix: readSessionHeadFacts catches the later entrypoint → the LATE-ENTRYPOINT lane FOLDS',
      lateFacts.entrypoint === 'sdk-cli' && foldsFromDefaultList({ sessionId: 'x', entrypoint: lateFacts.entrypoint, firstUserMessage: lateFacts.firstUserText }),
      `facts=${JSON.stringify(lateFacts)}`);
    // Pre-fix TAIL-SHADOW: head+tail bounded scan fills firstUserText from the tail.
    const HEAD = 256 * 1024, TAIL = 256 * 1024;
    const boundedFirstUser = (file) => {
      const size = fs.statSync(file).size;
      const fd = fs.openSync(file, 'r');
      try {
        const rd = (pos, len) => { const b = Buffer.alloc(len); const n = fs.readSync(fd, b, 0, len, pos); return b.subarray(0, n); };
        const scan = (buf, dropFirst, dropLast) => {
          const ls = buf.toString('utf8').split('\n');
          if (dropLast) ls.pop();
          if (dropFirst) ls.shift();
          for (const line of ls) { let e; try { e = JSON.parse(line); } catch { continue; } if (e?.type === 'user' && typeof e?.message?.content === 'string') return e.message.content; }
          return null;
        };
        if (size <= HEAD + TAIL) return scan(rd(0, size), false, false);
        return scan(rd(0, HEAD), false, true) ?? scan(rd(size - TAIL, TAIL), true, false);
      } finally { fs.closeSync(fd); }
    };
    const preShadow = boundedFirstUser(fp(las.shadowLane));
    check('MUST-FAIL pre-fix (tail-sampled first prompt): the TAIL-SHADOW lane reads a LATER tail message, not the Dispatch → classified NON-folded',
      preShadow === 'what is the status now?' && !foldsFromDefaultList({ sessionId: 'x', entrypoint: null, firstUserMessage: preShadow }),
      `preFix=${JSON.stringify(preShadow)}`);
    const shadowFacts = hist.readSessionHeadFacts(fp(las.shadowLane));
    check('POST-fix: readSessionHeadFacts returns the TRUE first Dispatch (never the tail) → the TAIL-SHADOW lane FOLDS',
      shadowFacts.firstUserText === 'Dispatch: ticket=BUG-315 phase=fixing round=7 class=plan+review' &&
      foldsFromDefaultList({ sessionId: 'x', entrypoint: shadowFacts.entrypoint ?? null, firstUserMessage: shadowFacts.firstUserText }),
      `firstUserText=${JSON.stringify(shadowFacts.firstUserText)}`);

    // BUG-315 r8 — FALLBACK ENTRYPOINT. The byte-0 streamed fallback runs on a >512KB
    // file whose first prompt defeated both bounded samples. A fallback that finds the
    // prompt but never reads `entrypoint` returns entrypoint=null → NON-folded (the
    // sdk lane surfaces). The fixed reader captures entrypoint as it streams → FOLDS.
    const fallbackNoEp = (file) => {
      // Simulate the pre-r8 fallback: stream from 0, stop at the first real user
      // prompt, NEVER read entrypoint. (sessionId/cwd already in hand, so the real
      // reader skips its tail scan; this mirrors reaching the fallback with ep=null.)
      const fd = fs.openSync(file, 'r');
      try {
        const buf = fs.readFileSync(file, 'utf8');
        for (const line of buf.split('\n')) {
          let e; try { e = JSON.parse(line); } catch { continue; }
          if (e?.type === 'user' && typeof e?.message?.content === 'string') return { entrypoint: null, firstUserText: e.message.content };
        }
        return { entrypoint: null, firstUserText: null };
      } finally { fs.closeSync(fd); }
    };
    const preFallback = fallbackNoEp(fp(las.fallbackLane));
    check('MUST-FAIL pre-fix (byte-0 fallback never reads entrypoint): the >512KB sdk lane reads entrypoint=null → classified NON-folded (stray lane)',
      preFallback.entrypoint === null && !foldsFromDefaultList({ sessionId: 'x', entrypoint: preFallback.entrypoint, firstUserMessage: preFallback.firstUserText }),
      `preFix=${JSON.stringify({ entrypoint: preFallback.entrypoint, firstUserText: (preFallback.firstUserText ?? '').slice(0, 40) })}`);
    const fallbackFacts = hist.readSessionHeadFacts(fp(las.fallbackLane));
    check('POST-fix: the byte-0 fallback captures the later entrypoint while streaming → the >512KB sdk lane FOLDS',
      fallbackFacts.entrypoint === 'sdk-cli' && foldsFromDefaultList({ sessionId: 'x', entrypoint: fallbackFacts.entrypoint, firstUserMessage: fallbackFacts.firstUserText }),
      `facts=${JSON.stringify({ entrypoint: fallbackFacts.entrypoint, firstUserText: (fallbackFacts.firstUserText ?? '').slice(0, 40) })}`);
  }

  // (2f) BUG-315 r7 — PROPERTY: over every generated fixture page, the per-row
  // foldByDefault AGREES with nonFoldedIds set membership for EVERY row (folded ⟺
  // absent). This is the invariant that broke repeatedly (ARCH-010); the gating
  // assertion now lives in the suite. Only mixed stores are checked (an all-folded
  // or all-shown store returns an ambiguous empty nonFoldedIds).
  const foldMembershipMismatches = (page) => {
    const rows = page.page?.sessions ?? page.sessions ?? [];
    const non = page.page?.nonFoldedIds;
    if (!Array.isArray(non) || non.length === 0) return null; // not a mixed page — skip
    const set = new Set(non);
    return rows.filter((r) => (r.foldByDefault === true) === set.has(r.sessionId)).map((r) => r.sessionId);
  };
  for (const [label, page] of [['sdk', sdkPage], ['legacy', legacyPage], ['delayed', delayedPage], ['late/shadow', lasPage]]) {
    const mism = foldMembershipMismatches(page);
    check(`PROPERTY [${label}]: every row's foldByDefault agrees with nonFoldedIds membership (folded ⟺ absent)`,
      mism !== null && mism.length === 0,
      mism === null ? 'page not mixed (skipped shape)' : `mismatches=${mism.join(',') || 'none'}`);
  }

  // (3) REAL trading_volume store (read-only, IN-PROCESS via the SAME head index +
  // `foldsFromDefaultList` the server's `nonFoldedIds` is built from): the exact
  // reported artifact. The server route can't read it here (a happy-dom/CLAUDE_
  // PROJECTS_DIR server does not traverse a SYMLINKED project dir), so we exercise
  // the classifier directly on the real files — read-only, no mutation. The server
  // fixture checks above already prove the route EMITS nonFoldedIds correctly
  // end-to-end from these same facts. Assert the flood folds to a small handful,
  // and MEASURE the head-index build (FEAT-199 hot path incl. firstUserText).
  if (fs.existsSync(REAL_STORE_DIR)) {
    const t0 = Date.now();
    const realIdx = hist.canonicalSessionIndex([REAL_ENC]);
    const ms = Date.now() - t0;
    const entries = [...realIdx.values()];
    const nonFolded = entries.filter((e) => !foldsFromDefaultList({
      sessionId: e.sessionId, entrypoint: e.entrypoint ?? null, firstUserMessage: e.firstUserText ?? null,
    }));
    console.log(`  [REAL trading_volume] total=${entries.length} nonFolded=${nonFolded.length} headIndex=${ms}ms`);
    check('REAL store: the flood is folded — non-folded is a small handful, not the whole pool',
      entries.length > 1000 && nonFolded.length > 0 && nonFolded.length < 100 && nonFolded.length < entries.length * 0.05,
      `nonFolded=${nonFolded.length} of total=${entries.length}`);
    check('FEAT-199 hot path: REAL head-index build (~4800 files, firstUserText capture) within budget',
      ms < 15000, `headIndex=${ms}ms (ceiling 15000ms)`);

    // PROPERTY (real store, read-only): the CHEAP head-index fold must equal the
    // AUTHORITATIVE full-parse fold for every session — the ground truth a complete
    // read would decide. A tail-shadow or late-entrypoint bug in the head reader
    // would make them diverge on real transcripts. Sampled across the store (strided
    // for variety) so the full parses stay within budget. Same (absent) record for
    // both sides, so only the entrypoint/first-message paths are under test.
    const stride = Math.max(1, Math.floor(entries.length / 250));
    const sample = entries.filter((_, i) => i % stride === 0);
    const tS = Date.now();
    const divergent = [];
    for (const e of sample) {
      const full = hist.readSessionMeta(e.filePath, e.encodedDir, { scan: 'full' });
      const fullFold = foldsFromDefaultList({ sessionId: e.sessionId, entrypoint: full?.entrypoint ?? null, firstUserMessage: full?.firstUserMessage ?? null });
      const headFold = foldsFromDefaultList({ sessionId: e.sessionId, entrypoint: e.entrypoint ?? null, firstUserMessage: e.firstUserText ?? null });
      if (fullFold !== headFold) divergent.push(e.sessionId);
    }
    console.log(`  [REAL property] sampled=${sample.length} divergent=${divergent.length} fullParse=${Date.now() - tS}ms`);
    check('REAL property: cheap head-index fold === authoritative full-parse fold for every sampled session (no tail-shadow / late-entrypoint divergence)',
      divergent.length === 0,
      `divergent=${divergent.length} of ${sample.length}${divergent.length ? ` e.g. ${divergent.slice(0, 5).join(',')}` : ''}`);
  } else {
    console.log(`  [real store] ${REAL_STORE_DIR} absent — skipping real-store check`);
  }

  // ---- CLIENT half: the reachability escalation fires EXACTLY when a real session
  // is stranded behind folds, never for a plain project, and degrades safe on an
  // old server. Each prior break path is a must-FAIL via a reverted sibling.
  const ratioPath = buildSibling('ratio', ESCALATE_BLOCK, ESCALATE_RATIO);
  const countPath = buildSibling('count', ESCALATE_BLOCK, ESCALATE_COUNT);
  const strictPath = buildSibling('strict', ESCALATE_BLOCK, ESCALATE_STRICT);
  const missingOnlyPath = buildSibling('missingonly', ESCALATE_BLOCK, ESCALATE_MISSING_ONLY);
  siblings.push(ratioPath, countPath, strictPath, missingOnlyPath);

  // (a) PRIOR BREAK #1 — the 10% ratio boundary: 54 folded + 6 real on page 1, a 7th
  // real off-page. nonFoldedIds lists all 7 (one not in hand) → live escalates.
  const boundaryPage1 = [
    ...Array.from({ length: 54 }, (_, i) => pagedRow(`L${i}`, true, i)),
    ...Array.from({ length: 6 }, (_, i) => pagedRow(`R${i}`, false, i)),
  ];
  const boundaryNonFolded = [...Array.from({ length: 6 }, (_, i) => `R${i}`), 'R6']; // R6 is the off-page 7th real
  const boundaryArgs = { page1: boundaryPage1, serverTotal: 61, nonFoldedIds: boundaryNonFolded, listedTotal: 7 };
  const boundaryPost = await runEscalation(APP_JS, FX_BASE, FX_PORT, boundaryArgs);
  const boundaryRatio = await runEscalation(ratioPath, FX_BASE, FX_PORT, boundaryArgs);
  check('CLIENT boundary (54 folded + 6 real, 7th off-page): set-membership escalation FETCHES the full list',
    boundaryPost === true, `needsFullList(live)=${boundaryPost}`);
  check('MUST-FAIL #1 ratio (6*10 < 60 is false): the r2 ratio client does NOT escalate — the 7th real is stranded',
    boundaryRatio === false, `needsFullList(ratio)=${boundaryRatio}`);

  // (b) PRIOR BREAK #2/#4 — the legacy count-divergence: page 1 = 1 real + 59 folded
  // legacy lanes; nonFoldedIds lists 6 reals (5 off-page). The OLD count OVER-counted
  // the legacy lanes as listed so listedTotal == serverTotal (the guard collapses).
  const legacyFloodPage1 = [
    pagedRow('R0', false, 0),
    ...Array.from({ length: 59 }, (_, i) => pagedRow(`L${i}`, true, i)),
  ];
  const legacyFloodArgs = {
    page1: legacyFloodPage1, serverTotal: 180,
    nonFoldedIds: Array.from({ length: 6 }, (_, i) => `R${i}`), // R1..R5 off-page
    listedTotal: 180, // the OVER-COUNT the r4 server emitted (legacy lanes counted as listed)
  };
  const legacyFloodPost = await runEscalation(APP_JS, FX_BASE, FX_PORT, legacyFloodArgs);
  const legacyFloodCount = await runEscalation(countPath, FX_BASE, FX_PORT, legacyFloodArgs);
  check('CLIENT legacy flood (over-counted lanes, 5 reals off-page): set-membership escalation FETCHES the full list',
    legacyFloodPost === true, `needsFullList(live)=${legacyFloodPost}`);
  check('MUST-FAIL #2/#4 count-divergence (listedTotal==serverTotal): the r4 count client does NOT escalate — reals stranded',
    legacyFloodCount === false, `needsFullList(count)=${legacyFloodCount}`);

  // (c) PRIOR BREAK #3 — missing field (new client vs not-yet-restarted old server):
  // nonFoldedIds absent. The live client fails SAFE (any folded row ⇒ fetch).
  const missingArgs = { page1: boundaryPage1, serverTotal: 61, nonFoldedIds: undefined, listedTotal: undefined };
  const missingPost = await runEscalation(APP_JS, FX_BASE, FX_PORT, missingArgs);
  const missingStrict = await runEscalation(strictPath, FX_BASE, FX_PORT, missingArgs);
  check('CLIENT missing field (old server, folded page): live client FAILS SAFE and fetches the full list',
    missingPost === true, `needsFullList(live)=${missingPost}`);
  check('MUST-FAIL #3 missing field: the strict client (no old-server fallback) does NOT escalate — reals stranded until restart',
    missingStrict === false, `needsFullList(strict)=${missingStrict}`);

  // (d) ANTI-REGRESSION — a normal project. nonFoldedIds is EMPTY (server emits []
  // when nothing folds), so the live client never escalates; FEAT-199 cost preserved.
  const normalPage1 = Array.from({ length: 60 }, (_, i) => pagedRow(`R${i}`, false, i));
  const normalPost = await runEscalation(APP_JS, FX_BASE, FX_PORT, { page1: normalPage1, serverTotal: 100, nonFoldedIds: [], listedTotal: 100 });
  check('CLIENT normal big project (nonFoldedIds=[] — nothing folds): does NOT escalate (FEAT-199 cost preserved)',
    normalPost === false, `needsFullList=${normalPost}`);
  // and the old-server fallback stays NARROW: a normal page with 0 folded rows must
  // not escalate even without the field, or every normal project pays a full fetch
  // during the restart window.
  const missingNormal = await runEscalation(APP_JS, FX_BASE, FX_PORT, { page1: normalPage1, serverTotal: 100, nonFoldedIds: undefined, listedTotal: undefined });
  check('CLIENT missing field + 0 folded rows: does NOT escalate (fail-safe stays narrow)',
    missingNormal === false, `needsFullList=${missingNormal}`);

  // and when every declared non-folded id is ALREADY in hand, no escalation even
  // though the project folds (a folded project whose reals all landed on page 1).
  const allInHandArgs = { page1: boundaryPage1, serverTotal: 61, nonFoldedIds: Array.from({ length: 6 }, (_, i) => `R${i}`), listedTotal: 6 };
  const allInHandPost = await runEscalation(APP_JS, FX_BASE, FX_PORT, allInHandArgs);
  check('CLIENT all reals already in hand (folded project, reals on page 1): does NOT escalate (no needless full fetch)',
    allInHandPost === false, `needsFullList=${allInHandPost}`);

  // (e) BUG-315 r8 (FEAT-199 cost) — the REACHABLE r7 break: a project of 150 recent
  // in-window real sessions plus ONE old folded lane buried OFF-PAGE. page 1 holds the
  // first 60 reals (NO lane on it); nonFoldedIds lists all 150 reals; serverTotal=151.
  // The fetch MUST equal the no-lane twin: the same 150 reals with NO lane folds
  // nothing, so the server emits nonFoldedIds=[] and the client fetches page 1 only.
  // Because no folded row sits on the loaded page there is no displacement, so the live
  // client must NOT force-fetch the whole list — while the r7 missing-only design does.
  const laneFreePage1 = Array.from({ length: 60 }, (_, i) => pagedRow(`R${i}`, false, i));
  const plusLaneIds = Array.from({ length: 150 }, (_, i) => `R${i}`); // all 150 reals non-folded, R60..R149 off-page
  const plusLaneArgs = { page1: laneFreePage1, serverTotal: 151, nonFoldedIds: plusLaneIds, listedTotal: 150 };
  // the no-lane TWIN: identical 150 reals, zero lanes ⇒ server emits [] (nothing folds)
  const noLaneArgs = { page1: laneFreePage1, serverTotal: 150, nonFoldedIds: [], listedTotal: 150 };
  const plusLaneLive = await runEscalation(APP_JS, FX_BASE, FX_PORT, plusLaneArgs);
  const noLaneLive = await runEscalation(APP_JS, FX_BASE, FX_PORT, noLaneArgs);
  const plusLaneMissingOnly = await runEscalation(missingOnlyPath, FX_BASE, FX_PORT, plusLaneArgs);
  check('CLIENT 150 reals + 1 off-page lane: fetch behaviour EQUALS the no-lane twin (no force-fetch — FEAT-199 cost preserved)',
    plusLaneLive === false && noLaneLive === false && plusLaneLive === noLaneLive,
    `needsFullList(live 150+1)=${plusLaneLive} needsFullList(no-lane twin)=${noLaneLive}`);
  check('MUST-FAIL #5 r7 missing-only (no displacement guard): force-fetches the whole list for one off-page lane',
    plusLaneMissingOnly === true, `needsFullList(missing-only)=${plusLaneMissingOnly}`);
}

main().catch((err) => {
  console.error(`\nFATAL: ${err.stack ?? err.message}`);
  process.exitCode = 1;
}).finally(async () => {
  console.log(`\n${pass}/${pass + fail} checks passed`);
  if (fail) console.log(`failed: ${failures.join(' | ')}`);
  process.exitCode = fail ? 1 : (process.exitCode ?? 0);
  for (const p of siblings) { try { fs.rmSync(p, { force: true }); } catch { /* ignore */ } }
  for (const h of seededHosts) { try { fs.rmSync(h, { recursive: true, force: true }); } catch { /* ignore */ } }
  for (const proc of servers) { try { if (proc?.pid) process.kill(-proc.pid, 'SIGKILL'); } catch { /* gone */ } }
  await sleep(300);
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* ignore */ }
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref();
});
