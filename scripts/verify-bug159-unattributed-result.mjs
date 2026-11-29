#!/usr/bin/env node
/**
 * BUG-159 round 12 — a result the owner cannot attribute is the CLI's end word:
 * it never leaves the session busy forever, and it never frees a genuinely
 * running turn early.
 *
 *   node scripts/verify-bug159-unattributed-result.mjs
 *   B159_TRACKER=/path/to/turn-state.mjs node scripts/verify-bug159-unattributed-result.mjs   (must-FAIL a candidate)
 *   B159_BASELINE=/path/to/older/turn-state.mjs …   (optional [R2]: declaration-for-declaration equality on every real run)
 *
 * The break (round-11 verify, anthropic run 51847cea, adversarial run
 * 14f1dd78b3d3, case K1): on a correlating CLI a NAMED input acknowledged by
 * `command_lifecycle queued`, answered only by an id-less result with no
 * `system/init` before it and no `idle` after it, was classed `result-stale`.
 * That is not a rest point, so the QUIET fallback never armed and busy stuck
 * forever. Round 11 armed QUIET there only for ANONYMOUS pending inputs.
 *
 * Sections:
 *   [K] K1 (recreated verbatim from the verifier's adv-cost.mjs) and the
 *       variants: unknown-id result; interrupt before init then an id-less
 *       error result; two named inputs, one result correlated and one not
 *       (with and without progress between). SYNTHETIC frame orderings — the
 *       real CLI 2.1.281 never emits a result without an init before it
 *       (0 of 352 results in scripts/fixtures/bug-159/, see [R0]).
 *       Each must stay BUSY up to the window and be CLOSED by QUIET at it.
 *   [L] the verifier's 7 long-silent-tool cases (adv-longtool.mjs, run
 *       bb684824afcf) verbatim, plus two with a PROVEN-stale (duplicate)
 *       result injected mid-tool: all stay busy for 300 s.
 *   [R] every REAL capture, timed: QUIET never fires inside a real run, 0
 *       false-free reads, every run closes on the CLI's own signals.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { b159Fixture, B159_CLI_VERSION } from './lib/b159-fixtures.mjs';

const HERE = import.meta.dirname;
const REPO = path.resolve(HERE, '..');
const TRACKER = process.env.B159_TRACKER || path.join(REPO, 'src', 'server', 'turn-state.mjs');
const mod = await import(TRACKER);
const { createTurnTracker } = mod;
const LEGACY_OPTS = mod.LEGACY_BROKER_TRACKER_OPTS ?? {};
const FX = path.join(HERE, 'fixtures', 'bug-159');
const Q = 90_000;

let failures = 0, passes = 0;
function check(name, cond, detail) {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (cond) passes++; else failures++;
}
console.log(`tracker under test: ${path.relative(REPO, TRACKER) || TRACKER}`);

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function mk(seed = {}, opts = {}) {
  let T = 0;
  const t = createTurnTracker(seed, { ...opts, now: () => T, quietMs: Q });
  const runFor = (ms) => { let fired = null; for (let i = 0; i < ms; i += 1000) { T += 1000; const c = t.tick(); if (c?.cause === 'quiet') fired = T; } return fired; };
  return { t, runFor, advance: (ms) => { T += ms; } };
}
const queued = (id) => ({ type: 'command_lifecycle', command_uuid: id, state: 'queued' });
const started = (id) => ({ type: 'command_lifecycle', command_uuid: id, state: 'started' });
const INIT = { type: 'system', subtype: 'init' };
const IDLE = { type: 'system', subtype: 'session_state_changed', state: 'idle' };

/** Bounded fail-busy: busy just before the window after the CLI's last word, closed by QUIET at it. */
function bounded(name, m, extra = '') {
  const busyNow = m.t.state.midTurn === true;
  m.runFor(Q - 1000);
  const busyBefore = m.t.state.midTurn === true;
  m.runFor(1000);
  const d = m.t.declaration('probe');
  const closed = m.t.state.midTurn === false && d.closedBy === 'quiet';
  m.runFor(600_000);
  check(name, busyNow && busyBefore && closed && m.t.state.midTurn === false,
    `busy-at-result=${busyNow} busy-at-89s=${busyBefore} closed-at-90s=${closed} closedBy=${d.closedBy} lastEnd=${d.lastEnd} pending=${m.t.state.pending.size}${extra}`);
  return d;
}

console.log('\n[K] a result the owner cannot attribute, no init before it, no idle after it (SYNTHETIC orderings)');
{ // K1 — verbatim shape from the verifier (adv-cost.mjs)
  const m = mk();
  m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1)));
  const c = m.t.observe({ type: 'result', subtype: 'success', result: 'Total cost: $0.01' });
  const d = bounded('K1 named + queued, then an id-less result: busy until QUIET, then closed (was: busy forever)', m, ` cause=${c?.cause}`);
  check('K1b that result is PARTIAL (the bridge keeps it as the outcome) and the QUIET close says lastEnd=result', c?.cause === 'result-partial' && d.lastEnd === 'result', `cause=${c?.cause} lastEnd=${d.lastEnd}`);
}
{ // K1u — a result naming only an id this owner never wrote
  const m = mk();
  m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1)));
  const c = m.t.observe({ type: 'result', subtype: 'success', user_message_uuids: [U(77)] });
  bounded('K1u named + queued, then a result naming an UNKNOWN id: bounded by QUIET', m, ` cause=${c?.cause}`);
}
{ // K1s — same with lifecycle started too (more progress before the result)
  const m = mk();
  m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1))); m.t.observe(started(U(1)));
  m.t.observe({ type: 'result', subtype: 'success' });
  bounded('K1s named + queued + started, then an id-less result: bounded by QUIET', m);
}
{ // K2 — named, then an interrupt before the CLI opened a turn, answered by an id-less error result (no cancelled lifecycle)
  const m = mk();
  m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1)));
  m.t.observe({ type: 'result', subtype: 'error_during_execution', is_error: true, terminal_reason: 'aborted_streaming' });
  bounded('K2 named, interrupted before init, id-less error result: bounded by QUIET', m);
}
{ // K2i — the verifier's K3 (with init): must still free (non-regression)
  const m = mk();
  m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1))); m.t.observe(INIT);
  m.t.observe({ type: 'result', subtype: 'error_during_execution' });
  m.runFor(600_000);
  check('K2i named, init, interrupt id-less result (verifier K3): frees', m.t.state.midTurn === false);
}
{ // K3 — two named inputs: one result correlated, the other answered only id-less; progress between
  const m = mk();
  m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1))); m.t.observe(INIT); m.t.observe({ type: 'assistant' });
  m.t.noteInput({ uuid: U(2) }); m.t.observe(queued(U(2)));
  const c1 = m.t.observe({ type: 'result', subtype: 'success', user_message_uuids: [U(1)] });
  m.t.observe(started(U(2)));
  m.advance(5000);
  const c2 = m.t.observe({ type: 'result', subtype: 'success' });
  check('K3a the correlated result for U1 does not free U2 (partial)', c1?.cause === 'result-partial' && m.t.state.midTurn === true, `cause=${c1?.cause}`);
  bounded('K3 two named, U1 named back, U2 only id-less (progress between): bounded by QUIET', m, ` second=${c2?.cause}`);
}
{ // K3n — same, no progress between the two results
  const m = mk();
  m.t.noteInput({ uuid: U(1) }); m.t.noteInput({ uuid: U(2) });
  m.t.observe(queued(U(1))); m.t.observe(queued(U(2))); m.t.observe(INIT);
  m.t.observe({ type: 'result', subtype: 'success', user_message_uuids: [U(1)] });
  m.advance(30_000);
  m.t.observe({ type: 'result', subtype: 'success' });
  bounded('K3n two named, no progress between the results: QUIET counts from the LAST result', m);
}
{ // K4 — legacy-broker owner (requireCorrelation): named send, then an id-less result with no init
  const m = mk({}, LEGACY_OPTS);
  m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1)));
  m.t.observe({ type: 'result', subtype: 'success' });
  bounded('K4 legacy-broker owner: named + queued, id-less result: bounded by QUIET', m);
}
{ // K5 — non-vacuity: a later progress frame ends the rest point (the CLI was not done)
  const m = mk();
  m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1)));
  m.t.observe({ type: 'result', subtype: 'success' });
  m.runFor(30_000); m.t.observe(INIT); m.t.observe({ type: 'assistant' });
  m.runFor(300_000);
  check('K5 progress after the unattributed result: the turn it opens stays busy through a 300 s silent tool', m.t.state.midTurn === true);
}
{ // K7 — (critique #4) a result naming only an input a lifecycle CANCELLED is not proof of staleness
  // (that input was never answered): with another input pending and no turn open it is a rest point.
  const m = mk();
  m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1)));
  m.t.observe({ type: 'command_lifecycle', command_uuid: U(1), state: 'cancelled' });
  m.t.noteInput({ uuid: U(2) }); m.t.observe(queued(U(2)));
  const c = m.t.observe({ type: 'result', subtype: 'error_during_execution', user_message_uuids: [U(1)] });
  bounded('K7 result naming only a CANCELLED input, another pending: partial + bounded by QUIET (deliberate)', m, ` cause=${c?.cause}`);
}
{ // K6 — non-vacuity: with nothing pending and no turn, an id-less result is still dropped as stale
  const m = mk();
  m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1))); m.t.observe(INIT);
  m.t.observe({ type: 'result', user_message_uuids: [U(1)] }); m.t.observe(IDLE);
  const c = m.t.observe({ type: 'result', subtype: 'success' });
  check('K6 an id-less result with nothing pending and no turn open: stale, not busy', c?.cause === 'result-stale' && m.t.state.midTurn === false, `cause=${c?.cause}`);
}

console.log('\n[L] long silent tool calls are never freed by QUIET (verifier adv-longtool.mjs, verbatim) + proven-stale results mid-tool');
{
  { const m = mk(); m.t.noteInput({ uuid: U(1) }); m.runFor(500 * 1000 / 1000);
    m.t.observe(INIT); m.t.observe({ type: 'assistant', message: { content: [{ type: 'tool_use' }] } });
    m.runFor(300_000); check('L1 fresh local long tool call stays busy', m.t.state.midTurn === true); }
  { const m = mk({}, LEGACY_OPTS); m.t.noteInput({ uuid: null });
    m.t.observe(queued(U(99))); m.t.observe({ type: 'assistant' }); m.runFor(300_000);
    check('L2 legacy anon long tool (no init) stays busy', m.t.state.midTurn === true); }
  { const m = mk({}, LEGACY_OPTS); m.t.noteInput({ uuid: null }); m.t.observe(INIT); m.t.observe({ type: 'assistant' });
    m.advance(5000); m.t.observe({ type: 'result', user_message_uuids: [U(50)] }); m.t.observe(IDLE);
    m.runFor(60_000); check('L3a anon still contained at 60s', m.t.state.midTurn === true);
    m.t.noteInput({ uuid: null }); m.runFor(2000); m.t.observe(INIT); m.t.observe({ type: 'assistant' });
    m.runFor(300_000); check('L3b second gated send long tool stays busy', m.t.state.midTurn === true); }
  { const m = mk(); m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1)));
    m.t.observe(INIT); m.t.observe({ type: 'assistant' });
    m.runFor(100_000); m.t.noteInput({ uuid: U(2) }); m.runFor(200_000);
    check('L4 interject during 300s tool stays busy', m.t.state.midTurn === true); }
  { const m = mk(); m.t.noteInput({ uuid: U(1) }); m.t.observe(INIT); m.t.observe({ type: 'assistant' });
    m.t.noteInput({ uuid: U(2) }); m.t.observe({ type: 'result' });
    m.t.observe({ type: 'assistant' }); m.runFor(300_000);
    check('L5 queued 2nd input long tool after partial (uncorrelated) busy', m.t.state.midTurn === true); }
  { const m = mk(); m.t.noteInput({ uuid: U(1) }); m.t.observe(INIT); m.t.observe({ type: 'result', user_message_uuids: [U(1)] });
    m.t.observe(IDLE); m.advance(10_000); m.t.observe(INIT); m.t.observe({ type: 'assistant' });
    m.runFor(300_000); check('L6 woken turn long tool busy', m.t.state.midTurn === true); }
  { const m = mk({ midTurn: true }, LEGACY_OPTS); m.runFor(300_000); check('L7 seeded mid-tool stays busy', m.t.state.midTurn === true); }
  { // L8 — a DUPLICATE (proven-stale) result arrives during a silent tool call of an open turn
    const m = mk(); m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1))); m.t.observe(INIT);
    m.t.observe({ type: 'result', user_message_uuids: [U(1)] }); m.t.observe(IDLE);
    m.t.noteInput({ uuid: U(2) }); m.t.observe(queued(U(2))); m.t.observe(INIT); m.t.observe({ type: 'assistant' });
    m.runFor(20_000); const c = m.t.observe({ type: 'result', user_message_uuids: [U(1)] });
    m.runFor(300_000); check('L8 duplicate result mid-tool (turn open): stale and the tool stays busy', c?.cause === 'result-stale' && m.t.state.midTurn === true, `cause=${c?.cause}`); }
  { // L9 — a duplicate result while a named input is started but no init was seen (e.g. a slow local command)
    const m = mk(); m.t.noteInput({ uuid: U(1) }); m.t.observe(queued(U(1))); m.t.observe(INIT);
    m.t.observe({ type: 'result', user_message_uuids: [U(1)] }); m.t.observe(IDLE);
    m.t.noteInput({ uuid: U(2) }); m.t.observe(queued(U(2))); m.t.observe(started(U(2)));
    m.runFor(20_000); const c = m.t.observe({ type: 'result', user_message_uuids: [U(1)] });
    m.runFor(300_000); check('L9 duplicate result while a started input runs with no init: stale, stays busy (proven-stale is never a rest point)', c?.cause === 'result-stale' && m.t.state.midTurn === true, `cause=${c?.cause}`); }
}

console.log(`\n[R] every REAL capture (claude CLI ${B159_CLI_VERSION}), timed`);
const seqs = [];
{
  const c10 = JSON.parse(fs.readFileSync(b159Fixture('contract'), 'utf8'));
  for (const [k, r] of Object.entries(c10.runs)) seqs.push([`r10:${k}`, r.seq]);
  const c9 = JSON.parse(fs.readFileSync(b159Fixture('correlation-races'), 'utf8'));
  for (const [k, s] of Object.entries(c9.runs)) seqs.push([`r9:${k}`, s]);
}
const idsOf = (f) => new Set([...(f.user_message_uuids ?? []), ...(f.user_message_uuid ? [f.user_message_uuid] : [])]);
const ENDS = new Set(['cancelled', 'discarded', 'refused']);
{
  let results = 0, noInit = 0;
  for (const [, seq] of seqs) { let init = false; for (const e of seq) { const f = e.frame; if (!f || f.parent_tool_use_id) continue;
    if (f.type === 'system' && f.subtype === 'init') init = true;
    if (f.type === 'result') { results++; if (!init) noInit++; init = false; } } }
  check('R0 real CLI: no result arrives without a system/init since the previous one (the changed branch is unreached by real frames)', results > 300 && noInit === 0, `${seqs.length} runs, ${results} results, ${noInit} without init`);
}
function replayTimed(create, seq) {
  let T = 0; const t = create(() => T);
  const out = []; let quietInRun = 0, ff = 0; const open = new Set();
  let last = seq[0]?.at ?? 0;
  for (const e of seq) {
    const dt = Math.max(0, (e.at ?? last) - last); last = e.at ?? last;
    for (let s = 0; s < dt; s += 1000) { T += Math.min(1000, dt - s); const c = t.tick(); if (c) { out.push(`tick:${c.cause}`); if (c.cause === 'quiet') quietInRun++; } }
    if (e.stdin) { if (e.stdin.interrupt) continue; const c = t.noteInput({ uuid: e.stdin.uuid ?? null }); out.push(`in:${c?.cause}:${t.state.midTurn}`); if (e.stdin.uuid && !e.stdin.dup) open.add(e.stdin.uuid); continue; }
    const f = e.frame;
    if (f.type === 'result') for (const u of idsOf(f)) open.delete(u);
    if (f.type === 'command_lifecycle' && ENDS.has(f.state)) open.delete(f.command_uuid);
    const c = t.observe(f);
    out.push(`${f.type}/${f.subtype ?? f.state ?? ''}:${c?.cause ?? '-'}:${t.state.midTurn}`);
    if (open.size > 0 && !t.state.midTurn) ff++;
  }
  return { out, quietInRun, ff, endBusy: t.state.midTurn };
}
{
  let quiet = 0, ff = 0, endBusy = 0;
  for (const [, seq] of seqs) { const r = replayTimed((now) => createTurnTracker({}, { now, quietMs: Q }), seq); quiet += r.quietInRun; ff += r.ff; if (r.endBusy) endBusy++; }
  check('R1 timed real runs: QUIET never fires in a run, 0 false-free reads, every run ends closed', quiet === 0 && ff === 0 && endBusy === 0, `${seqs.length} runs quiet-in-run=${quiet} false-free=${ff} end-busy=${endBusy}`);
}
if (process.env.B159_BASELINE) {
  const base = await import(path.resolve(process.env.B159_BASELINE));
  let diff = 0, first = '';
  for (const [k, seq] of seqs) {
    const a = replayTimed((now) => createTurnTracker({}, { now, quietMs: Q }), seq).out.join('|');
    const b = replayTimed((now) => base.createTurnTracker({}, { now, quietMs: Q }), seq).out.join('|');
    if (a !== b) { diff++; if (!first) first = k; }
  }
  check('R2 every real run: frame-for-frame identical decisions to the baseline tracker', diff === 0, `${seqs.length} runs, ${diff} differ${first ? ` (first ${first})` : ''}`);
}

console.log(`\n${passes} passed, ${failures} failed`);
console.log(failures ? `${failures} CHECK(S) FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
