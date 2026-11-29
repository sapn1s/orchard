#!/usr/bin/env node
/**
 * FEAT-126 round-9 (Questions half) — the CLIENT JOIN, headless.
 *
 * Tests the pure view functions in public/lib/requests-view.js that turn declared
 * question bindings + declared answer bindings + a per-device seen-set into the
 * three-state rail (waiting / answered-new / seen), the Questions/Tasks partition,
 * and the "not sorted yet" net — the SAME code the rail renders. DOM is a tiny
 * stub (el/clear) so no browser is needed; the real click-path render is checked
 * separately by the Playwright screenshot pass over a busy fixture.
 *
 * Proof bar (spec §7):
 *  · a question with a bound answer renders `answered` with the DECLARED summary
 *    (never chat-derived); with no answer it renders `waiting`.
 *  · `seen` is reachable ONLY via the seen-set (a user click), and a re-declared
 *    answer (new updatedAt) reverts answered-new.
 *  · legacy / kind-absent bindings partition to Tasks, never Questions.
 *  · the net lists only rows handed in; it never invents a question state.
 */
import {
  seenKey, partitionRequests, joinQuestions,
  buildQuestionRow, buildNetRow, renderRequestsInto, netNotSorted,
} from '../public/lib/requests-view.js';

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}\n        observed: ${JSON.stringify(observed)}`);
  ok ? pass++ : (fail++, failures.push(name));
}

/* ---- a tiny DOM stub: records tag/class/text/children, no browser ---------- */
function el(tag, attrs = {}, ...kids) {
  const n = {
    tag, attrs: { ...attrs }, children: [],
    _text: attrs.text != null ? String(attrs.text) : '',
    classList: { add(c) { n.attrs.class = `${n.attrs.class ?? ''} ${c}`.trim(); } },
    listeners: {},
    get childNodes() { return n.children; },
    append(...cs) { for (const c of cs) if (c != null) n.children.push(c); },
    setAttribute(k, v) { n.attrs[k] = String(v); },
    addEventListener(ev, fn) { (n.listeners[ev] ||= []).push(fn); },
    get hidden() { return n._hidden; }, set hidden(v) { n._hidden = v; },
  };
  for (const k of kids) if (k != null) n.children.push(k);
  return n;
}
const clear = (host) => { host.children = []; };
// walk helper: flatten the node tree to {class,text} for assertions
function flat(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push({ class: node.attrs?.class ?? '', text: node._text ?? '' });
  for (const c of node.children ?? []) flat(c, out);
  return out;
}
function textsWithClass(node, cls) {
  return flat(node).filter((e) => (e.class || '').split(/\s+/).includes(cls)).map((e) => e.text);
}

/* ---- fixtures: modelled on the measured session (spec §1) -------- */
// FEAT-126 round-13 (c): a question's `source` is the SERVER-STAMPED trigger uuid
// of the user turn that asked it; the "reply" jump resolves it (id-only, never
// prose). Fixtures carry a real uuid so the jump renders, as in production.
const qUuid = (id) => `aaaaaaaa-aaaa-4aaa-8aaa-${(id.match(/\d+/)?.[0] ?? '0').padStart(12, '0')}`;
const Q = (id, title, kind = 'question', source = qUuid(id)) => ({ id, kind, title, source, tickets: [] });
const A = (reqId, summary, updatedAt = '2026-11-22T04:00:00.000Z', source = null) =>
  ({ reqId, summary, source, updatedAt });

console.log('\n[1] seenKey — stable, and answer-version-sensitive');
check('seenKey folds reqId + the answer updatedAt',
  seenKey('REQ-7', A('REQ-7', 's', '2026-11-22T04:00:00.000Z')) === 'REQ-7\u00002026-11-22T04:00:00.000Z',
  seenKey('REQ-7', A('REQ-7', 's', '2026-11-22T04:00:00.000Z')));
check('a re-declared answer (new updatedAt) yields a DIFFERENT seen key',
  seenKey('REQ-7', A('REQ-7', 's', 't1')) !== seenKey('REQ-7', A('REQ-7', 's', 't2')), true);
check('no answer → a defined (empty-version) key, never a throw',
  typeof seenKey('REQ-7', null) === 'string', seenKey('REQ-7', null));

console.log('\n[2] partitionRequests — kind:"question" vs task/legacy');
{
  const { questions, tasks } = partitionRequests([
    Q('REQ-1', 'a question'),
    { id: 'REQ-2', kind: 'task', title: 'a task', tickets: ['FEAT-1'] },
    { id: 'REQ-3', title: 'legacy no-kind', tickets: [] }, // legacy ⇒ task
  ]);
  check('questions holds only kind:"question"', questions.length === 1 && questions[0].id === 'REQ-1', questions.map((q) => q.id));
  check('tasks holds task + legacy (kind absent ⇒ task)', tasks.length === 2 && tasks.every((t) => t.kind !== 'question'), tasks.map((t) => t.id));
  check('a non-array input degrades to two empty lists', JSON.stringify(partitionRequests(null)) === '{"questions":[],"tasks":[]}', partitionRequests(null));
}

console.log('\n[3] joinQuestions — the three states, all joined live');
{
  const questions = [Q('REQ-7', 'Monthly or yearly?'), Q('REQ-8', 'Why did the test fail?'), Q('REQ-9', 'Reuse X for Y?')];
  const answers = [
    A('REQ-7', 'Yearly — monthly costs more'),
    A('REQ-8', 'No webhook; call dropped at 0s'),
    // REQ-9 has NO answer ⇒ waiting
  ];
  const seen = new Set([seenKey('REQ-8', answers[1])]); // user has opened REQ-8 only
  const rows = joinQuestions(questions, answers, seen);
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  check('REQ-7 answered, not seen ⇒ answered-new', byId['REQ-7'].state === 'answered-new', byId['REQ-7'].state);
  check('REQ-7 carries the DECLARED summary (not chat-derived)', byId['REQ-7'].summary === 'Yearly — monthly costs more', byId['REQ-7'].summary);
  check('REQ-8 answered + in seen-set ⇒ seen', byId['REQ-8'].state === 'seen', byId['REQ-8'].state);
  check('REQ-9 no bound answer ⇒ waiting, no summary', byId['REQ-9'].state === 'waiting' && byId['REQ-9'].summary === null, byId['REQ-9']);
  check('order preserved (newest-declared first, as handed in)', rows.map((r) => r.id).join(',') === 'REQ-7,REQ-8,REQ-9', rows.map((r) => r.id));
}

console.log('\n[4] joinQuestions — falsifier guards (spec §7)');
{
  // a re-declared answer (new updatedAt) must revert answered-new even if the OLD
  // key is still in the seen-set — the user has not seen THIS version.
  const q = [Q('REQ-7', 'x')];
  const oldA = A('REQ-7', 'v1', 't-old');
  const newA = A('REQ-7', 'v2', 't-new');
  const seen = new Set([seenKey('REQ-7', oldA)]);
  check('re-declared answer reverts to answered-new (seen keyed by updatedAt)',
    joinQuestions(q, [newA], seen)[0].state === 'answered-new',
    joinQuestions(q, [newA], seen)[0].state);
  check('seen is UNREACHABLE without the click (empty seen-set ⇒ never seen)',
    joinQuestions(q, [oldA], new Set())[0].state === 'answered-new',
    joinQuestions(q, [oldA], new Set())[0].state);
  // an answer bound to a DIFFERENT req never leaks onto this question.
  check('an unrelated answer does not answer this question',
    joinQuestions(q, [A('REQ-99', 'nope')], new Set())[0].state === 'waiting', true);
}

console.log('\n[5] buildQuestionRow — state glyph + seen-on-row-click (NO jump, round-18)');
{
  const [waiting] = joinQuestions([Q('REQ-9', 'Reuse X?')], [], new Set());
  const wNode = buildQuestionRow(waiting, { el, onSeen: () => {} });
  check('waiting row has the hollow ○ glyph and a "waiting" line',
    textsWithClass(wNode, 'req-q-dot')[0] === '○' && textsWithClass(wNode, 'req-q-wait').length === 1,
    { dot: textsWithClass(wNode, 'req-q-dot'), wait: textsWithClass(wNode, 'req-q-wait') });
  // round-18: the jump is gone; a waiting row is NOT clickable (no answer to mark seen).
  check('waiting row is NOT clickable (no onSeen wiring, no req-q-clickable)',
    (wNode.attrs.class || '').split(/\s+/).includes('req-q-clickable') === false
      && (wNode.listeners.click == null),
    { class: wNode.attrs.class, hasClick: wNode.listeners.click != null });

  const ans = A('REQ-7', 'Yearly — cheaper');
  const [answered] = joinQuestions([Q('REQ-7', 'Yearly plan?')], [ans], new Set());
  let seenFired = null;
  const aNode = buildQuestionRow(answered, { el, onSeen: (q) => { seenFired = q.id; } });
  check('answered-new row has the filled ● unread dot', textsWithClass(aNode, 'req-q-dot')[0] === '●', textsWithClass(aNode, 'req-q-dot'));
  check('answered row shows the declared summary', textsWithClass(aNode, 'req-q-summary')[0] === 'Yearly — cheaper', textsWithClass(aNode, 'req-q-summary'));
  // round-18: NO ⤴ reply jump renders anywhere on the row — property (c) is no-jump.
  check('answered row renders NO ⤴ reply jump (req-q-jump absent)',
    findByClass(aNode, 'req-q-jump') == null, { jump: findByClass(aNode, 'req-q-jump') != null });
  // the seen fact moved onto a plain CLICK ON THE ROW ITSELF.
  check('answered row is clickable (req-q-clickable + role=button)',
    (aNode.attrs.class || '').split(/\s+/).includes('req-q-clickable') && aNode.attrs.role === 'button',
    { class: aNode.attrs.class, role: aNode.attrs.role });
  aNode.listeners?.click?.[0]?.();
  check('a click on the answered ROW calls onSeen(question) — marks seen client-side', seenFired === 'REQ-7', seenFired);
  // keyboard activation also marks seen (accessibility — role=button + Enter/Space).
  let seenKbd = null;
  const kNode = buildQuestionRow(answered, { el, onSeen: (q) => { seenKbd = q.id; } });
  kNode.listeners?.keydown?.[0]?.({ key: 'Enter', preventDefault() {} });
  check('Enter on the answered row also marks it seen', seenKbd === 'REQ-7', seenKbd);

  // A PROSE source used to suppress the jump; now there is no jump either way, and the
  // row is still clickable + still shows the summary (recall preserved).
  const [proseSrc] = joinQuestions([Q('REQ-7', 'Yearly plan?', 'question', 'fix the importer')], [ans], new Set());
  const pNode = buildQuestionRow(proseSrc, { el, onSeen: () => {} });
  check('answered question with a PROSE source renders no jump and stays clickable',
    findByClass(pNode, 'req-q-jump') == null && (pNode.attrs.class || '').includes('req-q-clickable'),
    { jump: findByClass(pNode, 'req-q-jump') != null, class: pNode.attrs.class });
  check('…and still shows the declared summary (recall preserved)',
    textsWithClass(pNode, 'req-q-summary')[0] === 'Yearly — cheaper', textsWithClass(pNode, 'req-q-summary'));

  const [seenRow] = joinQuestions([Q('REQ-7', 'Yearly plan?')], [ans], new Set([seenKey('REQ-7', ans)]));
  const sNode = buildQuestionRow(seenRow, { el, onSeen: () => {} });
  check('seen row has NO unread dot (glyph is the muted ·)', textsWithClass(sNode, 'req-q-dot')[0] === '·', textsWithClass(sNode, 'req-q-dot'));
}

console.log('\n[6] buildNetRow — honest, no invented state, NO jump (round-18)');
{
  const net = { anchor: 'uuid-123', text: 'what does the yearly plan include' };
  const n = buildNetRow(net, { el });
  check('net row shows the message text', textsWithClass(n, 'req-net-text')[0] === 'what does the yearly plan include', textsWithClass(n, 'req-net-text'));
  check('net row has NO state glyph/badge (it is not a question)', textsWithClass(n, 'req-q-dot').length === 0, textsWithClass(n, 'req-q-dot'));
  check('net row renders NO ⤴ jump (req-net-jump absent — round-18 no-jump)',
    findByClass(n, 'req-net-jump') == null, { jump: findByClass(n, 'req-net-jump') != null });
}

console.log('\n[7] renderRequestsInto — the three subgroups, each shown only when non-empty');
{
  const host = el('div');
  const bindings = [
    Q('REQ-7', 'Yearly plan?'),
    { id: 'REQ-2', kind: 'task', title: 'Billing setup doc', tickets: ['FEAT-1'] },
  ];
  const answers = [A('REQ-7', 'Yearly — cheaper')];
  const notSorted = [{ anchor: 'u1', text: 'is there a way to test calls' }];
  const shown = renderRequestsInto(host, bindings, { board: null, snap: null }, {
    el, clear, onTicket: () => {}, onNeeds: () => {}, onSeen: () => {},
    answers, seen: new Set(), notSorted,
  });
  const subs = textsWithClass(host, 'req-sub');
  check('renders and returns true', shown === true, shown);
  check('a Questions subhead is present', subs.includes('Questions'), subs);
  check('a Tasks subhead is present', subs.includes('Tasks'), subs);
  check('a "Not sorted yet" subhead is present (with a count)', subs.some((s) => s.startsWith('Not sorted yet')) && subs.some((s) => s.includes('(1)')), subs);
  check('the question row rendered (one req-q node)', findAllByClassPrefix(host, 'req-q').length >= 1, findAllByClassPrefix(host, 'req-q').length);
  check('the task row rendered (req-row present)', findByClass(host, 'req-row') != null, findByClass(host, 'req-row') != null);
  check('the net row rendered', findByClass(host, 'req-net-row') != null, true);
  // round-18: NO jump control of ANY kind renders in the whole section.
  check('NO ⤴ jump control renders anywhere in the section (round-18 no-jump)',
    findByClass(host, 'req-q-jump') == null && findByClass(host, 'req-net-jump') == null
      && findByClass(host, 'req-source') == null,
    { q: findByClass(host, 'req-q-jump') != null, net: findByClass(host, 'req-net-jump') != null, src: findByClass(host, 'req-source') != null });
}

console.log('\n[8] renderRequestsInto — empty state only when NOTHING at all');
{
  const host = el('div');
  const shown = renderRequestsInto(host, [], { board: null, snap: null }, { el, clear, answers: [], seen: new Set(), notSorted: [] });
  check('no bindings + no net ⇒ returns false and shows the empty hint', shown === false && findByClass(host, 'req-empty') != null, shown);

  // but a net alone (no declared requests — the common real corpus) still shows the section.
  const host2 = el('div');
  const shown2 = renderRequestsInto(host2, [], { board: null, snap: null }, {
    el, clear, answers: [], seen: new Set(), notSorted: [{ anchor: 'u1', text: 'quick q' }],
  });
  check('a net with NO declared requests still renders the section (the real corpus)', shown2 === true && findByClass(host2, 'req-net-row') != null, shown2);
  check('Questions/Tasks subheads are ABSENT when only the net exists', !textsWithClass(host2, 'req-sub').includes('Questions') && !textsWithClass(host2, 'req-sub').includes('Tasks'), textsWithClass(host2, 'req-sub'));

  // the head counts the TRUE total even when shown rows are capped by the caller.
  const host3 = el('div');
  renderRequestsInto(host3, [], { board: null, snap: null }, {
    el, clear, answers: [], seen: new Set(),
    notSorted: [{ anchor: 'u1', text: 'a' }, { anchor: 'u2', text: 'b' }], notSortedTotal: 17,
  });
  check('net head shows the TRUE total (17), not just the shown-row count (2)', textsWithClass(host3, 'req-sub').some((s) => s.includes('(17)')), textsWithClass(host3, 'req-sub'));
}

/* ---- [9] the "not sorted yet" net: a PURE id-set difference (round-10) -------
 * Drives the REAL netNotSorted (the same logic app.js's collectNotSorted feeds the
 * DOM bubbles into). Each case is a round-9 failure PATH that must now hold. */
console.log('\n[9] netNotSorted — id-set difference (the five round-9 paths + honest count)');
{
  const U = (n) => `${String(n).repeat(8).slice(0, 8)}-2222-4333-8444-555555555555`;
  const req = (source) => ({ id: 'REQ-x', title: 't', source });
  // path 1 — a message DECLARED by its uuid source leaves the net (r9: stayed, total 1).
  {
    const r = netNotSorted([req(U(1))], [{ uuid: U(1), text: 'please do the thing' }]);
    check('path1: a uuid-declared message LEAVES the net', r.total === 0, r);
  }
  // path 2 — a MULTI-LINE declared message leaves (r9: collapsed text never matched).
  {
    const r = netNotSorted([req(U(2))], [{ uuid: U(2), text: 'line one\nline two\nline three' }]);
    check('path2: a multi-line declared message LEAVES the net', r.total === 0, r);
  }
  // path 3 — a 2-char ("go") declared message leaves; NO min-length drop (r9: stayed).
  {
    const r = netNotSorted([req(U(3))], [{ uuid: U(3), text: 'go' }]);
    check('path3: a 2-char declared message LEAVES the net (no min-length)', r.total === 0, r);
  }
  // path 4 — two distinct UNDECLARED messages sharing a 24-char prefix → total 2
  // (r9: prefix-dedupe collapsed them to total 1).
  {
    const pre = 'exactly-the-same-prefix!!';
    const r = netNotSorted([], [
      { uuid: U(4), text: `${pre} first tail` },
      { uuid: U(5), text: `${pre} second tail` },
    ]);
    check('path4: two distinct messages with a shared 24-char prefix → total 2', r.total === 2 && r.rows.length === 2, r);
  }
  // path 5 — an undeclared message STAYS even when another request's (non-uuid) source
  // string is a substring of it (r9: vanished via text.includes, total 0).
  {
    const r = netNotSorted([req('add')], [{ uuid: U(6), text: 'what is the mailing address for billing' }]);
    check('path5: an undeclared message STAYS despite a short source substring', r.total === 1, r);
  }
  // 6 — honest count: total === number of bubbles whose uuid is NOT in the source set.
  {
    const r = netNotSorted(
      [req(U(1)), req(U(2))],
      [{ uuid: U(1), text: 'a' }, { uuid: U(2), text: 'b' }, { uuid: U(7), text: 'c' }, { uuid: U(8), text: 'd' }],
    );
    check('6: honest count = typed bubbles not in the source set (2 of 4)', r.total === 2, r);
  }
  // uuid-less bubble can't be PROVEN sorted → shown, anchored by POSITION (no collapse).
  {
    const r = netNotSorted([], [
      { uuid: null, text: 'same text' }, { uuid: null, text: 'same text' },
    ]);
    const anchors = new Set(r.rows.map((x) => x.anchor));
    check('uuid-less identical-text bubbles do NOT collapse (position anchors)', r.total === 2 && anchors.size === 2, r);
  }
  // a non-uuid source never enters the set, so it can never remove any bubble.
  {
    const r = netNotSorted([req('a short quote'), req(null)], [{ uuid: U(9), text: 'unrelated' }]);
    check('a non-uuid source is ignored (only uuids form the set)', r.total === 1, r);
  }
}

/* ---- tree search helpers ---------------------------------------------------- */
function findByClass(node, cls) {
  if (!node || typeof node !== 'object') return null;
  if ((node.attrs?.class || '').split(/\s+/).includes(cls)) return node;
  for (const c of node.children ?? []) { const hit = findByClass(c, cls); if (hit) return hit; }
  return null;
}
function findAllByClassPrefix(node, prefix, out = []) {
  if (!node || typeof node !== 'object') return out;
  if ((node.attrs?.class || '').split(/\s+/).some((c) => c.startsWith(prefix))) out.push(node);
  for (const c of node.children ?? []) findAllByClassPrefix(c, prefix, out);
  return out;
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.error('FAILURES:\n  ' + failures.join('\n  ')); process.exit(1); }
