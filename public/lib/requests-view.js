/**
 * FEAT-126 — "Your requests": the LIVE JOIN that turns a set of declared request
 * bindings into row view-models, reading every status from its existing owner.
 *
 * THE INVARIANT THIS MODULE EXISTS TO GUARANTEE: execution status is STRUCTURALLY
 * distinct from completion status. "0 lanes running" must never render as
 * "everything is done". The two are computed here as TWO INDEPENDENT READS, from
 * TWO DIFFERENT SOURCES, into TWO SEPARATE fields on the row:
 *
 *   · exec       — is work RUNNING for this request, right now? Read from the
 *                  live running snapshot (session liveness / stall) gated onto
 *                  the board's OWNER column (a bound ticket a lane is on — the
 *                  🤖 in-flight set). Driven by lane/owner presence only.
 *   · completion — is this request DONE? Read ONLY from the board's STATUS column
 *                  (a bound ticket's done/verified state). Driven by ticket
 *                  status only. Never sees a lane count.
 *
 * They are different board COLUMNS (owner vs status) plus the live snapshot, so
 * they cannot collapse into one derived field. `completion:'done'` requires every
 * bound ticket done, whatever the lane count; `exec:'idle'` with any open ticket
 * still reads NOT-done. That is the whole point.
 *
 * The binding record carries NO status of its own (see src/server/requests.ts) —
 * this module is the ONLY place status is computed, and it recomputes on every
 * render from the current board / snapshot, so the surface cannot go stale: it
 * has no independent copy to disagree from.
 *
 * PER-LANE ATTRIBUTION (FEAT-126 round 2 — the closed gap). A running lane now
 * carries its DECLARED `request`/`ticket` from its charter Dispatch line onto the
 * snapshot entry (running-set.ts), so a live lane IS attributed to the specific
 * request it works. `executionOf` reads that first: a request with a running lane
 * declared to it (by request id, or by a ticket it binds) reads `running` with a
 * TRUE lane count — never lighting up a sibling request that merely shares a live
 * session. When NO lane in the snapshot carries attribution for a request (an
 * undeclared dispatch, a survivor lane, or an older server), it DEGRADES to the
 * coarse read: the board's OWNER cell (🤖) gated by whether the session has any
 * live lane, so it still never claims motion the snapshot does not confirm.
 *
 * Pure data in, pure data out — no DOM — so it is headless-testable and the rail
 * renderer stays thin.
 */

/**
 * Index the rail board's split lists into one id → {state, item} map.
 * `state` is the ticket's coarse board state, from WHICH LIST it is in:
 *   done    — board.doneToday (completed; done/verified)
 *   answered— board.answeredAwaiting (👤 answered, awaiting an agent to act — FEAT-090)
 *   needs   — board.needsYou (👤, waiting on the user)
 *   prog    — board.inflight (🤖, a lane assigned)
 *   queued  — board.queued (open, unowned backlog)
 * A ticket in none of these is absent from the rail board (open tickets and
 * done-today only) — reported honestly as `missing`, never a fabricated status.
 *
 * FEAT-126 (finding 3b, LANDED): both halves are now closed. `answeredAwaiting`
 * is indexed (it used to read `missing`), and a ticket VERIFIED/Done more than 24h
 * ago — which `doneToday` (24h-gated by readBoard) does not carry — is indexed
 * from `board.doneIds`, the full Done-id set the server payload now exposes. A
 * done ticket therefore reads `done`, never a fabricated/`missing` status.
 */
export function indexBoardTickets(board) {
  const map = new Map();
  const add = (list, state) => {
    for (const it of list ?? []) {
      if (it && it.id && !map.has(it.id)) map.set(it.id, { state, item: it });
    }
  };
  // done first so a done ticket is never masked by a stale open row of the same id.
  add(board?.doneToday, 'done');
  // FEAT-126 (3b): doneToday is gated to 24h by readBoard, so a ticket verified
  // >24h ago is in no list above and would read `missing`. board.doneIds carries
  // every Done id regardless of recency; index them as `done` (ids only, no item
  // body) so the completion join is honest, never masking a richer doneToday row.
  for (const id of board?.doneIds ?? []) if (id && !map.has(id)) map.set(id, { state: 'done', item: { id } });
  add(board?.answeredAwaiting, 'answered');
  add(board?.needsYou, 'needs');
  add(board?.inflight, 'prog');
  add(board?.queued, 'queued');
  return map;
}

/**
 * Coarse liveness for the EXECUTION fallback, from UNATTRIBUTED running lanes
 * only — lanes carrying no declared request and no declared ticket. Attributed
 * lanes are consumed by `attributedLanes`; feeding them into the coarse read too
 * is what let a lane declared to REQ-8 light REQ-7 as running (FEAT-126 r1
 * finding). `known` reflects whether a snapshot exists at all: with a snapshot
 * present but every lane attributed, `live` is 0 (a real "no unattributed motion"
 * answer), and with NO snapshot `known` is false (liveness UNKNOWN — the fallback
 * must not then claim motion nothing confirms).
 */
function coarseLiveness(snap) {
  const running = snap && Array.isArray(snap.running) ? snap.running : null;
  if (!running) return { known: false, live: 0, stalled: false };
  const undeclared = running.filter(
    (r) => r && !r.request && !(Array.isArray(r.ticket) && r.ticket.length),
  );
  return { known: true, live: undeclared.length, stalled: undeclared.some((r) => r.state === 'stalled') };
}

/**
 * The COMPLETION read — board STATUS column only. Returns
 *   { kind: 'done'|'partial'|'open'|'none', done, total, missing }
 * `none` = the request declared no tickets yet (degradation: "no tickets yet").
 * `done` requires EVERY present ticket done AND at least one present. A missing
 * ticket (referenced but not on the board) is counted and surfaced honestly; it
 * never counts as done, so it can never let a request read complete.
 */
export function completionOf(tickets, ticketIndex) {
  const ids = Array.isArray(tickets) ? tickets : [];
  if (!ids.length) return { kind: 'none', done: 0, total: 0, missing: 0 };
  let done = 0;
  let missing = 0;
  for (const id of ids) {
    const hit = ticketIndex.get(id);
    if (!hit) { missing++; continue; }
    if (hit.state === 'done') done++;
  }
  const present = ids.length - missing;
  let kind;
  if (present > 0 && done === present && missing === 0) kind = 'done';
  else if (done > 0) kind = 'partial';
  else kind = 'open';
  return { kind, done, total: ids.length, missing };
}

/**
 * Running lanes DECLARED to this request — the precise per-lane read. A lane is
 * attributed when it carries this request's id, or a ticket this request binds.
 * Only real snapshot entries with declared attribution match; an undeclared lane
 * (no request/ticket on it) never matches here and falls to the coarse read.
 */
function attributedLanes(requestId, tickets, runningLanes) {
  const ids = Array.isArray(tickets) ? tickets : [];
  return (Array.isArray(runningLanes) ? runningLanes : []).filter((lane) => {
    if (!lane) return false;
    if (requestId && lane.request === requestId) return true;
    const lt = Array.isArray(lane.ticket) ? lane.ticket : [];
    return lt.some((t) => ids.includes(t));
  });
}

/**
 * The EXECUTION read — NEVER status/verification. Two-tier, most precise first:
 *
 *  1. PER-LANE (the closed gap): if any running snapshot lane is DECLARED to this
 *     request (by request id or a bound ticket), the request is running with a
 *     TRUE count of those lanes — `stalled` if any of them is. This attributes a
 *     live lane to the one request it works and to no sibling.
 *  2. COARSE FALLBACK (undeclared/older/survivor lanes): the board OWNER column
 *     (🤖 in-flight) gated by whether the session has any live lane, so it never
 *     claims motion the snapshot does not confirm (BUG-041 class).
 *
 * Returns { state:'running'|'idle'|'stalled', count, attributed }.
 */
export function executionOf(tickets, ticketIndex, live, opts = {}) {
  const { requestId = null, runningLanes = null } = opts;
  const lanes = attributedLanes(requestId, tickets, runningLanes);
  if (lanes.length) {
    const stalled = lanes.some((l) => l.state === 'stalled');
    return { state: stalled ? 'stalled' : 'running', count: lanes.length, attributed: true };
  }
  // Fallback: the board OWNER cell (🤖), gated by UNATTRIBUTED session liveness.
  const ids = Array.isArray(tickets) ? tickets : [];
  let count = 0;
  for (const id of ids) {
    const hit = ticketIndex.get(id);
    if (hit && hit.state === 'prog') count++;
  }
  if (count === 0) return { state: 'idle', count, attributed: false };
  // No snapshot → liveness UNKNOWN → never claim motion nothing confirms (F5).
  if (!live.known) return { state: 'idle', count, attributed: false };
  // Snapshot present but no UNATTRIBUTED live lane → a sibling's attributed lane
  // must not light this request (F4).
  if (live.live === 0) return { state: 'idle', count, attributed: false };
  if (live.stalled) return { state: 'stalled', count, attributed: false };
  return { state: 'running', count, attributed: false };
}

/**
 * Join declared bindings against the live board + running snapshot into row
 * view-models. `bindings` is the server-owned request store's records (binding +
 * title + source + tickets, NO status). The two channels are computed
 * independently — see the header.
 *
 * @param {Array} bindings
 * @param {{ board?: object, snap?: object }} live
 * @returns {Array<{ id, title, source, tickets, exec, completion }>}
 */
export function joinRequests(bindings, { board = null, snap = null } = {}) {
  const list = Array.isArray(bindings) ? bindings : [];
  const ticketIndex = indexBoardTickets(board);
  const live = coarseLiveness(snap);
  const runningLanes = snap && Array.isArray(snap.running) ? snap.running : [];
  return list.map((b) => {
    const tickets = Array.isArray(b.tickets) ? b.tickets : [];
    return {
      id: b.id,
      title: b.title,
      source: b.source ?? null,
      tickets,
      exec: executionOf(tickets, ticketIndex, live, { requestId: b.id, runningLanes }),
      completion: completionOf(tickets, ticketIndex),
      // per-ticket detail for the expandable/next-step surface (Step 3/4 reuse)
      ticketStates: tickets.map((id) => {
        const hit = ticketIndex.get(id);
        return { id, state: hit ? hit.state : 'missing', item: hit ? hit.item : null };
      }),
    };
  });
}

/* ─────────────────────────── the Questions half (FEAT-126) ──────────────────
 *
 * A request declared `kind:"question"` is answered in PROSE, not by board work, so
 * it has its own row shape: a state (waiting / answered-new / seen), the declared
 * one-line answer summary, and a jump link. The state is JOINED LIVE (the request
 * record still caches nothing — spec §7):
 *   · waiting      — no answer binding observed for this question id.
 *   · answered-new — an answer binding exists and the user has not opened it.
 *   · seen         — the user opened/jumped to it (a per-DEVICE fact in localStorage,
 *                    never server-side; keyed by the answer's updatedAt so a
 *                    re-declared answer reverts to answered-new).
 *
 * `seenKey(reqId, answer)` is the localStorage key suffix — the app passes a Set of
 * the keys it has stored. Pure data in, pure data out, so it is headless-testable.
 */
export function seenKey(reqId, answer) {
  return `${reqId}\u0000${answer ? answer.updatedAt : ''}`;
}

/** Split declared bindings into questions and tasks (legacy/no-kind ⇒ task). */
export function partitionRequests(bindings) {
  const list = Array.isArray(bindings) ? bindings : [];
  const questions = [];
  const tasks = [];
  for (const b of list) ((b && b.kind === 'question') ? questions : tasks).push(b);
  return { questions, tasks };
}

/**
 * FEAT-126 round-10 — is `s` a transcript-anchor uuid? The server writes each
 * request's `source` as the server-minted uuid of the typed user turn it was
 * declared for (the positional binding, src/server/requests.ts observeAssistantText).
 * The net is an ID-SET difference over these, never a text/substring/length/prefix
 * reconstruction — that was the round-9 five-path defect.
 */
const SOURCE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isSourceUuid(s) {
  return typeof s === 'string' && SOURCE_UUID_RE.test(s.trim());
}

/**
 * FEAT-126 round-10 — the "not sorted yet" net as a PURE id-set difference
 * (spec §4; the round-10 redesign). A typed user message is "sorted" IFF its
 * transcript uuid is in the set of request-record `source` uuids; otherwise it is
 * an un-owned gap, shown honestly. NO text match, NO substring `includes`, NO
 * length guard, NO text-prefix dedupe — all five round-9 failure paths were that
 * one mismatch (a reader reconstructing an owned binding from prose).
 *
 * @param {Array} requests — the declared request records (each may carry `source`)
 * @param {Array<{uuid:string|null,text:string}>} bubbles — the typed `.you` bubbles
 *        the caller read from the DOM, IN ORDER. `uuid` is the bubble's data-uuid
 *        (null for an optimistic/older bubble that carries none — such a bubble
 *        cannot be PROVEN sorted, so it is always shown, anchored by its POSITION so
 *        two distinct messages never collapse into one row).
 * @returns {{rows: Array<{anchor:string,text:string}>, total:number}}
 */
export function netNotSorted(requests, bubbles) {
  const sorted = new Set(
    (Array.isArray(requests) ? requests : [])
      .map((r) => String(r?.source ?? '').trim())
      .filter(isSourceUuid),
  );
  const rows = [];
  const seenUuid = new Set();
  let pos = -1;
  for (const b of Array.isArray(bubbles) ? bubbles : []) {
    pos += 1;
    const text = String(b?.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const uuid = b?.uuid ? String(b.uuid) : '';
    if (uuid && sorted.has(uuid)) continue; // owned by a declared request ⇒ sorted
    if (uuid) { if (seenUuid.has(uuid)) continue; seenUuid.add(uuid); } // one row per uuid
    // Position anchor for a uuid-less bubble: it CANNOT collapse two distinct
    // messages the way the round-9 `t:${text.slice(0,24)}` prefix did (path 4/5).
    rows.push({ anchor: uuid || `i:${pos}`, text: text.slice(0, 140) });
  }
  return { rows, total: rows.length };
}

/**
 * Join question bindings against the answer bindings + the seen-set into row
 * view-models, newest-declared first (recall is the job — spec §1).
 *
 * @param {Array} questions  — request records with kind:"question"
 * @param {Array} answers    — AnswerRecord[] from the server (reqId, summary, …)
 * @param {Set<string>} seen — seenKey() values the user has marked on this device
 */
export function joinQuestions(questions, answers, seen = new Set()) {
  const qs = Array.isArray(questions) ? questions : [];
  const byReq = new Map();
  for (const a of Array.isArray(answers) ? answers : []) if (a && a.reqId) byReq.set(a.reqId, a);
  return qs.map((q) => {
    const answer = byReq.get(q.id) ?? null;
    let state;
    if (!answer) state = 'waiting';
    else state = seen.has(seenKey(q.id, answer)) ? 'seen' : 'answered-new';
    return {
      id: q.id,
      title: q.title,
      source: q.source ?? null,
      answer,
      summary: answer ? answer.summary : null,
      answerSource: answer ? (answer.source ?? null) : null,
      state,
    };
  });
}

/** A short, human completion label for the badge, from a completion read. */
export function completionLabel(c) {
  if (c.kind === 'none') return 'no tickets yet';
  if (c.kind === 'done') return 'done';
  if (c.kind === 'partial') return `${c.done}/${c.total} verified`;
  const missNote = c.missing ? ` · ${c.missing} missing` : '';
  return `open${missNote}`;
}

/** A short, human execution label for the badge, from an execution read. */
export function executionLabel(e) {
  if (e.state === 'stalled') return e.count > 1 ? `stalled · ${e.count}` : 'stalled';
  if (e.state === 'running') return `${e.count} running`;
  return 'idle';
}

/* ─────────────────────────── the row DOM (rendered, shared) ────────────────
 *
 * The row is built HERE, from injected DOM primitives (`el`, and an `onTicket`
 * click handler), so the app and any visual harness render the SAME code — the
 * two channels can never diverge into two implementations. `el(tag, attrs,
 * ...children)` is public/lib/dom.js's helper; a null child is skipped.
 */

/**
 * One request row. The SUMMARY (always visible) carries the state surface: the id,
 * the title, and the two INDEPENDENT channels. The BODY (collapsed by default —
 * Step 4) carries the routine detail: ticket chips, the source deep-link, and the
 * Needs-You route (Step 3). Routine per-lane detail never occupies the main
 * surface; the two channels always do, so "0 running" can never read as "done".
 *
 * Injected DOM primitives: `el` (public/lib/dom.js), `onTicket` (open a ticket),
 * `onNeeds` (route to the reused Needs-You rail for a 👤 blocker — Step 3). The
 * ⤴ source jump was removed in round-18 (property (c) rescoped to no-jump).
 */
export function buildRequestRow(r, { el, onTicket, onNeeds }) {
  const row = el('details', { class: 'req-row' });

  const head = el('summary', { class: 'req-head' },
    el('div', { class: 'req-head-line' },
      el('span', { class: 'req-id', text: r.id }),
      el('span', { class: 'req-title', text: r.title, title: r.title })));

  // The two channels — DELIBERATELY two elements from two independent reads. They
  // live in the summary so they are visible without expanding the row.
  const badges = el('div', { class: 'req-badges' });
  const execCls = r.exec.state === 'running' ? 'run' : r.exec.state === 'stalled' ? 'stall' : 'idle';
  badges.append(el('span', {
    class: `req-ch req-exec ${execCls}`,
    title: 'Execution — is work running for this request right now (live)',
  },
    r.exec.state === 'running' ? el('span', { class: 'req-gl', text: '▶', 'aria-hidden': 'true' }) : null,
    el('span', { class: 'req-ch-t', text: executionLabel(r.exec) })));

  const comp = r.completion;
  const compCls = comp.kind === 'done' ? 'st-done'
    : comp.kind === 'partial' ? 'st-prog'
    : comp.kind === 'none' ? 'none'
    : 'st-needs';
  badges.append(el('span', {
    class: `req-ch req-comp ${compCls}`,
    title: 'Completion — are this request’s tickets verified/done (from the board status)',
  }, el('span', { class: 'req-ch-t', text: completionLabel(comp) })));
  head.append(badges);
  row.append(head);

  // Body — collapsed by default (the <details> is closed).
  if (r.ticketStates.length) {
    const chips = el('div', { class: 'req-tickets' });
    for (const t of r.ticketStates) {
      const kind = t.state === 'done' ? 'st-done'
        : t.state === 'prog' ? 'st-prog'
        : t.state === 'needs' ? 'st-needs'
        : t.state === 'missing' ? 'missing'
        : 'open';
      const chip = el('button', {
        type: 'button',
        class: `req-tk ${kind}`,
        title: t.state === 'missing' ? `${t.id} — referenced ticket not on the board` : `${t.id} — open the ticket`,
      }, el('span', { class: 'req-tk-id', text: t.id }));
      if (t.state !== 'missing' && onTicket) chip.addEventListener('click', () => onTicket(t.id));
      else chip.disabled = true;
      chips.append(chip);
    }
    row.append(chips);
  }

  // Step 3 + 4 — the next-step / source meta line, in the collapsed body.
  const needsTicket = r.ticketStates.find((t) => t.state === 'needs');
  const meta = el('div', { class: 'req-meta' });
  if (needsTicket) {
    // Reuse the Needs-You rail (no second blocker surface). The row's next-step
    // routes DOWN to the existing Decide card for the 👤 ticket.
    const b = el('button', { type: 'button', class: 'req-needs', title: `${needsTicket.id} needs you — jump to the card below` },
      el('span', { class: 'req-needs-dot', text: '●', 'aria-hidden': 'true' }),
      el('span', { text: 'needs you' }));
    if (onNeeds) b.addEventListener('click', () => onNeeds(needsTicket.id));
    meta.append(b);
  }
  // FEAT-126 round-18 — the ⤴ "source" jump is REMOVED (property (c) rescoped to
  // no-jump; the jump broke every round 13–17). The row text still carries recall.
  if (meta.childNodes.length) row.append(meta);
  return row;
}

/**
 * One QUESTION row. A question is answered in prose, so the row carries no board
 * channels — only its live state and (when answered) the declared one-line answer
 * summary. The state glyph:
 *   · waiting      — hollow ○, "waiting for a reply".
 *   · answered-new — filled ● (the unread dot) and the summary.
 *   · seen         — no dot, the summary stays.
 * FEAT-126 round-18 — the ⤴ "reply" jump is REMOVED (property (c) rescoped to
 * no-jump). `onSeen(q)` is now fired by a CLICK ON THE ROW ITSELF (answered rows
 * only) and marks the question seen — the seen fact moved off the deleted jump
 * click onto a plain row click. The app persists it in localStorage; the handler
 * is injected so this stays DOM-pure for the headless harness.
 */
export function buildQuestionRow(q, { el, onSeen }) {
  const answered = q.state !== 'waiting';
  const row = el('div', { class: `req-q req-q-${q.state}${answered ? ' req-q-clickable' : ''}` });
  const glyph = q.state === 'answered-new' ? '●' : q.state === 'waiting' ? '○' : '·';
  const head = el('div', { class: 'req-q-head' },
    el('span', { class: 'req-q-dot', text: glyph, 'aria-hidden': 'true' }),
    el('span', { class: 'req-id', text: q.id }),
    el('span', { class: 'req-q-title', text: q.title, title: q.title }));
  row.append(head);
  if (!answered) {
    row.append(el('div', { class: 'req-q-wait', text: 'waiting for a reply' }));
  } else {
    const ans = el('div', { class: 'req-q-answer' },
      el('span', { class: 'req-q-summary', text: q.summary || 'answered', title: q.summary || '' }));
    row.append(ans);
    // A click anywhere on an answered row marks it seen (answered-new → seen).
    if (onSeen) {
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');
      row.addEventListener('click', () => onSeen(q));
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSeen(q); }
      });
    }
  }
  return row;
}

/**
 * One "not sorted yet" row — a typed user message the orchestrator has not (yet)
 * reflected into a declared request. It is NOT a request and carries no status: an
 * honest "we noticed you asked, nothing tracks it" line. `net` is { anchor, text }.
 * FEAT-126 round-18 — the ⤴ "message" jump is REMOVED (property (c) rescoped to
 * no-jump); the row shows the message text only.
 */
export function buildNetRow(net, { el }) {
  const row = el('div', { class: 'req-net-row' });
  const text = el('span', { class: 'req-net-text', text: net.text, title: net.text });
  row.append(text);
  return row;
}

/**
 * Paint the "Your requests" section into `host`. The section is ALWAYS shown (see
 * r8 note below). It has up to three subgroups, each shown only when non-empty:
 *   · Questions    — kind:"question" bindings, with waiting/answered/seen state.
 *   · Tasks        — kind:"task" bindings, the board-joined rows (unchanged).
 *   · Not sorted yet — typed user messages no declared request covers (the net).
 * All DOM primitives and click handlers are injected so this is the one renderer
 * both the app and the headless harness drive.
 *
 * @param {object} opts
 *  - el, clear                         DOM primitives (public/lib/dom.js)
 *  - onTicket, onNeeds                 task-row handlers (unchanged)
 *  - answers   AnswerRecord[]          answer bindings from the endpoint
 *  - seen      Set<string>             seenKey() values marked on this device
 *  - notSorted {anchor,text}[]         the "not sorted yet" net rows to SHOW
 *  - notSortedTotal number             the TRUE net total (≥ notSorted.length) so
 *                                      the head counts honestly even when the shown
 *                                      rows are capped (the FEAT-139 cap idiom: the
 *                                      full set stays reachable by scrolling the
 *                                      stream, never silently dropped)
 *  - onSeen(q)                         mark a question seen (fired by a row click;
 *                                      the ⤴ jump was removed in round-18)
 */
export function renderRequestsInto(host, bindings, live, opts) {
  const {
    el, clear, onTicket, onNeeds,
    answers = [], seen = new Set(), notSorted = [], notSortedTotal = null, notSortedOmitted = 0,
    onSeen = null, onNetShowOlder = null,
    // FEAT-212 — the calm rail. When present, only the rows that need the user's
    // reaction (waiting / answered-unseen questions) stay expanded; the rest of the
    // requests (seen questions, every task, the not-sorted net) collapse behind ONE
    // muted "more" badge that expands on click. `collapse` is { open:boolean,
    // onToggle:fn } — null keeps the legacy "render everything" layout the headless
    // join harness drives, so this is purely additive.
    collapse = null,
  } = opts;
  clear(host);
  const list = Array.isArray(bindings) ? bindings : [];
  const net = Array.isArray(notSorted) ? notSorted : [];
  // FEAT-126 r8 — the section is ALWAYS shown (header + content), never hidden.
  // Hiding it when a session declared no request made the whole feature invisible
  // and undiscoverable: adoption is sparse (the orchestrator must emit an
  // `orchard-request` block, and most sessions never do), so in the common case
  // the user saw NOTHING and reported the rail "nowhere". A quiet always-present
  // empty state announces the surface instead. Still additive: one muted hint,
  // no cards, no new hue.
  host.hidden = false;
  host.classList.add('requests');
  host.append(el('div', { class: 'sub-h', text: 'Your requests' }));

  const { questions, tasks } = partitionRequests(list);

  if (!list.length && !net.length) {
    host.append(el('div', { class: 'req-empty', text: 'Nothing tracked for this session yet.' }));
    host.append(el('div', { class: 'req-empty-sub', text: 'Things you ask for show here with their live status.' }));
    return false;
  }

  const total = Number.isFinite(notSortedTotal) ? notSortedTotal : net.length;
  const omitted = Number.isFinite(notSortedOmitted) && notSortedOmitted > 0 ? notSortedOmitted : 0;
  const netHead = omitted ? `Not sorted yet (${total}, +${omitted} older not shown)` : `Not sorted yet (${total})`;
  const netMore = (into) => {
    for (const n of net) into.append(buildNetRow(n, { el }));
    // FEAT-126 r25 — "show older" pages back through the net when the newest page
    // does not yet reach the oldest row (the WA sidebar-cap lesson: the full set stays
    // reachable, never silently dropped). The net is record-backed, so every older row
    // is a page-click away. The button names how many older rows remain to page in.
    if (typeof onNetShowOlder === 'function' && total > net.length) {
      const remaining = total - net.length;
      const more = el('button', { class: 'req-net-more', type: 'button', text: `show older (${remaining})` });
      more.addEventListener('click', onNetShowOlder);
      into.append(more);
    }
  };

  // ── Legacy layout (no calm collapse) — render every subgroup inline, unchanged.
  if (!collapse) {
    if (questions.length) {
      host.append(el('div', { class: 'req-sub', text: 'Questions' }));
      const qrows = joinQuestions(questions, answers, seen);
      for (const q of qrows) host.append(buildQuestionRow(q, { el, onSeen }));
    }
    if (tasks.length) {
      if (questions.length) host.append(el('div', { class: 'req-sub', text: 'Tasks' }));
      const rows = joinRequests(tasks, live);
      for (const r of rows) host.append(buildRequestRow(r, { el, onTicket, onNeeds }));
    }
    if (net.length) {
      host.append(el('div', { class: 'req-sub req-sub-net', text: netHead }));
      netMore(host);
    }
    return true;
  }

  // ── FEAT-212 calm layout. Split questions into the ones that need a reaction
  // (unanswered, or answered-but-unseen) and the rest. The reaction ones stay
  // expanded; seen questions, tasks and the not-sorted net all sit behind the badge.
  const qrows = questions.length ? joinQuestions(questions, answers, seen) : [];
  const reactionQ = qrows.filter((q) => q.state === 'waiting' || q.state === 'answered-new');
  const seenQ = qrows.filter((q) => q.state !== 'waiting' && q.state !== 'answered-new');

  if (reactionQ.length) {
    host.append(el('div', { class: 'req-sub', text: 'Questions' }));
    for (const q of reactionQ) host.append(buildQuestionRow(q, { el, onSeen }));
  }

  const moreCount = seenQ.length + tasks.length + total;
  if (moreCount > 0) {
    const open = !!collapse.open;
    const grp = el('div', { class: `req-more${open ? '' : ' req-more-collapsed'}` });
    const headBtn = el('div', {
      class: 'req-more-head', role: 'button', tabindex: '0',
      'aria-expanded': String(open),
      title: open ? 'Collapse the rest of your requests' : 'Show the rest of your requests',
    },
    el('span', { class: 'rc-chev', text: '▾', 'aria-hidden': 'true' }),
    el('span', { class: 'req-more-lbl', text: 'More requests' }),
    // Muted badge: nothing in here needs the user — the reaction rows are already
    // shown above. The count is the whole collapsed set so it is never a surprise.
    el('span', { class: 'rc-badge', text: String(moreCount) }));
    if (typeof collapse.onToggle === 'function') {
      const toggle = () => collapse.onToggle();
      headBtn.addEventListener('click', toggle);
      headBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
      });
    }
    grp.append(headBtn);

    const body = el('div', { class: 'req-more-body' });
    if (seenQ.length) {
      for (const q of seenQ) body.append(buildQuestionRow(q, { el, onSeen }));
    }
    if (tasks.length) {
      body.append(el('div', { class: 'req-sub', text: 'Tasks' }));
      const rows = joinRequests(tasks, live);
      for (const r of rows) body.append(buildRequestRow(r, { el, onTicket, onNeeds }));
    }
    if (net.length) {
      body.append(el('div', { class: 'req-sub req-sub-net', text: netHead }));
      netMore(body);
    }
    grp.append(body);
    host.append(grp);
  }
  return true;
}
