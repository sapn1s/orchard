#!/usr/bin/env node
/**
 * FEAT-212 (the calm rail) — the "Your requests" INTERNAL fold, headless.
 *
 * renderRequestsInto grew an optional `collapse` opt. When present (the rail's
 * calm layout), ONLY the questions that need a reaction — waiting (unanswered)
 * and answered-but-unseen — stay expanded; every other row (seen questions,
 * every task, the whole not-sorted net) collapses behind ONE muted "More
 * requests" badge that expands on click. When absent (the headless join harness,
 * verify-feat-126-questions-view.mjs) the layout is byte-for-byte the legacy one.
 *
 * Proof bar:
 *  · reaction questions render ABOVE the fold, never inside the "more" group;
 *  · seen questions + tasks + net all land INSIDE the fold's body (nothing lost);
 *  · the badge counts the WHOLE collapsed set (never a surprise on expand);
 *  · open:false adds req-more-collapsed; open:true does not;
 *  · the header is keyboard-operable and calls onToggle on click AND Enter/Space;
 *  · with NO reaction question, the section still shows its header + the badge.
 *
 * DOM is the same tiny stub the FEAT-126 join test uses — no browser. The real
 * click-path render over a busy fixture is proven separately in the browser pass.
 */
import {
  seenKey, joinQuestions, renderRequestsInto,
} from '../public/lib/requests-view.js';

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}\n        observed: ${JSON.stringify(observed)}`);
  ok ? pass++ : (fail++, failures.push(name));
}

/* ---- the same DOM stub as verify-feat-126-questions-view.mjs ---------------- */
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
function flat(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  out.push(node);
  for (const c of node.children ?? []) flat(c, out);
  return out;
}
const hasClass = (node, cls) => (node.attrs?.class || '').split(/\s+/).includes(cls);
function findByClass(node, cls) {
  if (!node || typeof node !== 'object') return null;
  if (hasClass(node, cls)) return node;
  for (const c of node.children ?? []) { const hit = findByClass(c, cls); if (hit) return hit; }
  return null;
}
function allByClass(node, cls) { return flat(node).filter((n) => hasClass(n, cls)); }
function textsWithClass(node, cls) { return allByClass(node, cls).map((n) => n._text ?? ''); }

const qUuid = (id) => `aaaaaaaa-aaaa-4aaa-8aaa-${(id.match(/\d+/)?.[0] ?? '0').padStart(12, '0')}`;
const Q = (id, title) => ({ id, kind: 'question', title, source: qUuid(id), tickets: [] });
const A = (reqId, summary, updatedAt = '2026-11-22T04:00:00.000Z') => ({ reqId, summary, source: null, updatedAt });

/* A REALISTIC busy mix (not the minimal case): two unanswered questions, one
 * freshly-answered (unseen) question, two already-seen answered questions, two
 * tasks, and a four-row not-sorted net with a true total of 9 (five older rows
 * write-pruned/paged away). This mirrors "the user has been using it a while". */
const bindings = [
  Q('REQ-1', 'Toll-free vs local number?'),          // waiting
  Q('REQ-2', 'Why did the 7pm call drop?'),           // waiting
  Q('REQ-3', 'Reuse the importer for CSV too?'),      // answered-new (unseen)
  Q('REQ-4', 'What timezone are the logs in?'),       // seen
  Q('REQ-5', 'Is the staging key rotated?'),          // seen
  { id: 'REQ-6', kind: 'task', title: 'Twilio A2P registration', tickets: ['FEAT-1'] },
  { id: 'REQ-7', kind: 'task', title: 'Write the migration doc', tickets: ['BUG-9'] },
];
const answers = [
  A('REQ-3', 'Yes — share the row mapper'),
  A('REQ-4', 'UTC, always'),
  A('REQ-5', 'Rotated nightly at 02:00'),
];
const seen = new Set([seenKey('REQ-4', answers[1]), seenKey('REQ-5', answers[2])]);
const netRows = [
  { anchor: 'u1', text: 'can we test outbound calls somehow' },
  { anchor: 'u2', text: 'whats the deadline again' },
  { anchor: 'u3', text: 'did the webhook ever land' },
  { anchor: 'u4', text: 'ping me when staging is up' },
];
const NET_TOTAL = 9;

// sanity: the join gives 2 waiting + 1 answered-new (reaction) and 2 seen.
const jr = joinQuestions(bindings.filter((b) => b.kind === 'question'), answers, seen);
const reactionCount = jr.filter((q) => q.state === 'waiting' || q.state === 'answered-new').length;
const seenCount = jr.filter((q) => q.state === 'seen').length;
console.log(`\n[0] fixture: ${reactionCount} reaction questions, ${seenCount} seen, 2 tasks, net total ${NET_TOTAL}`);
check('fixture has 3 reaction questions and 2 seen', reactionCount === 3 && seenCount === 2, { reactionCount, seenCount });

function renderCalm(open) {
  const host = el('div');
  let toggled = 0;
  const shown = renderRequestsInto(host, bindings, { board: null, snap: null }, {
    el, clear, onTicket: () => {}, onNeeds: () => {}, onSeen: () => {},
    answers, seen, notSorted: netRows, notSortedTotal: NET_TOTAL, notSortedOmitted: 0,
    collapse: { open, onToggle: () => { toggled++; } },
  });
  return { host, shown, toggled: () => toggled };
}

console.log('\n[1] collapsed (open:false) — reaction above the fold, the rest behind the badge');
{
  const { host, shown } = renderCalm(false);
  check('renders and returns true', shown === true, shown);

  const more = findByClass(host, 'req-more');
  check('a single "more" group exists', allByClass(host, 'req-more').length === 1, allByClass(host, 'req-more').length);
  check('collapsed: the group carries req-more-collapsed', more && hasClass(more, 'req-more-collapsed'), more?.attrs?.class);

  const head = findByClass(host, 'req-more-head');
  check('the head is a keyboard button (role=button, tabindex=0, aria-expanded=false)',
    head && head.attrs.role === 'button' && head.attrs.tabindex === '0' && head.attrs['aria-expanded'] === 'false',
    { role: head?.attrs?.role, tabindex: head?.attrs?.tabindex, aria: head?.attrs?.['aria-expanded'] });

  // The 3 reaction questions must be OUTSIDE the more-group (direct section children).
  const body = findByClass(host, 'req-more-body');
  const qAbove = allByClass(host, 'req-q').filter((n) => !findByClass(body, (n.attrs.class || '').split(/\s+/)[0]));
  // simpler: count req-q nodes that are NOT descendants of body
  const inBody = new Set(allByClass(body, 'req-q'));
  const allQ = allByClass(host, 'req-q');
  const aboveQ = allQ.filter((n) => !inBody.has(n));
  check('all 3 reaction questions render ABOVE the fold (outside the more-group)', aboveQ.length === 3, aboveQ.length);
  check('the 2 seen questions render INSIDE the fold body', inBody.size === 2, inBody.size);

  // tasks + net inside the body (nothing lost).
  const taskRows = allByClass(body, 'req-row');
  check('both tasks render inside the fold body', taskRows.length === 2, taskRows.length);
  const netRowsRendered = allByClass(body, 'req-net-row');
  check('all 4 net rows render inside the fold body', netRowsRendered.length === 4, netRowsRendered.length);
  const netHead = textsWithClass(body, 'req-sub-net')[0] ?? '';
  check('the net head inside the fold shows the TRUE total (9)', netHead.includes('(9)'), netHead);

  // the badge counts the WHOLE collapsed set: 2 seen + 2 tasks + 9 net total = 13.
  const badge = textsWithClass(host, 'rc-badge')[0];
  check('the badge counts the whole collapsed set (2 seen + 2 tasks + 9 net = 13)', badge === '13', badge);
  check('the badge is MUTED (no .needs modifier — nothing here needs the user)',
    !allByClass(host, 'rc-badge').some((n) => hasClass(n, 'needs')), allByClass(host, 'rc-badge').map((n) => n.attrs.class));
}

console.log('\n[2] expanded (open:true) — same content, no collapsed class');
{
  const { host } = renderCalm(true);
  const more = findByClass(host, 'req-more');
  check('expanded: NO req-more-collapsed class', more && !hasClass(more, 'req-more-collapsed'), more?.attrs?.class);
  const head = findByClass(host, 'req-more-head');
  check('aria-expanded=true when open', head?.attrs?.['aria-expanded'] === 'true', head?.attrs?.['aria-expanded']);
  // content identical — nothing is only-rendered-when-open.
  const body = findByClass(host, 'req-more-body');
  check('body still holds 2 seen + 2 tasks + 4 net rows when open',
    allByClass(body, 'req-q').length === 2 && allByClass(body, 'req-row').length === 2 && allByClass(body, 'req-net-row').length === 4,
    { q: allByClass(body, 'req-q').length, t: allByClass(body, 'req-row').length, n: allByClass(body, 'req-net-row').length });
}

console.log('\n[3] the header toggles — click AND keyboard');
{
  const { host, toggled } = renderCalm(false);
  const head = findByClass(host, 'req-more-head');
  head.listeners?.click?.[0]?.();
  check('a click on the head calls onToggle', toggled() === 1, toggled());
  head.listeners?.keydown?.[0]?.({ key: 'Enter', preventDefault() {} });
  check('Enter on the head calls onToggle', toggled() === 2, toggled());
  head.listeners?.keydown?.[0]?.({ key: ' ', preventDefault() {} });
  check('Space on the head calls onToggle', toggled() === 3, toggled());
  head.listeners?.keydown?.[0]?.({ key: 'a', preventDefault() {} });
  check('an unrelated key does NOT toggle', toggled() === 3, toggled());
}

console.log('\n[4] no reaction question — section still shows header + the badge');
{
  const host = el('div');
  // only seen questions + a net: nothing needs the user, but the section is never hidden.
  const b2 = [Q('REQ-4', 'What timezone?'), { id: 'REQ-6', kind: 'task', title: 'a task', tickets: [] }];
  const a2 = [A('REQ-4', 'UTC')];
  const s2 = new Set([seenKey('REQ-4', a2[0])]);
  renderRequestsInto(host, b2, { board: null, snap: null }, {
    el, clear, onSeen: () => {}, onTicket: () => {}, onNeeds: () => {},
    answers: a2, seen: s2, notSorted: [{ anchor: 'u1', text: 'quick q' }], notSortedTotal: 1,
    collapse: { open: false, onToggle: () => {} },
  });
  check('the "Your requests" header still renders', textsWithClass(host, 'sub-h').includes('Your requests'), textsWithClass(host, 'sub-h'));
  check('NO reaction question rendered above the fold', allByClass(host, 'req-q').filter((n) => {
    const body = findByClass(host, 'req-more-body'); const inB = new Set(allByClass(body, 'req-q')); return !inB.has(n);
  }).length === 0, 'none above');
  const badge = textsWithClass(host, 'rc-badge')[0];
  check('the badge counts 1 seen + 1 task + 1 net = 3', badge === '3', badge);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.error('FAILURES:\n  ' + failures.join('\n  ')); process.exit(1); }
