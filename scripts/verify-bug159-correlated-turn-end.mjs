#!/usr/bin/env node
/**
 * BUG-159 round 9 — turn-end signals are CORRELATED to the inputs they answer.
 *
 *   node scripts/verify-bug159-correlated-turn-end.mjs
 *   B159_TRACKER=/path/to/turn-state.mjs node scripts/verify-bug159-correlated-turn-end.mjs   (must-FAIL a candidate)
 *
 * Runs THE owner (src/server/turn-state.mjs) — the pure tracker both the broker
 * and the bridge host — over:
 *   [RC] REAL: 57 captured runs of the real claude CLI 2.1.281 (stdout frames
 *        interleaved with the stdin lines written to it, every line with a
 *        top-level uuid), the 2nd/3rd message written at result / just after /
 *        at message_stop / at first assistant / at first delta / at idle, on
 *        instant, slow-stream and background-bash (woken turn) replies. Fixture:
 *        scripts/fixtures/bug-159/real-cli-2.1.281-correlation-races.json.
 *        Graded against the CLI's OWN correlation (result.user_message_uuids):
 *        the turn must be open whenever a written input is unanswered, closed
 *        after the last answer, and a capture must end closed.
 *   [RU] the same captures with the ids STRIPPED (an uncorrelated producer):
 *        never a stuck busy (each ends closed) — the fallback's boundary.
 *   [S*] SYNTHETIC ORDERINGS of real frame shapes (labelled): the round-8 verify's
 *        idle-before-result + new send (correlated and uncorrelated), result for
 *        turn N after turn N+1 opened, duplicate result, idle with no turn open,
 *        refused input, absorbed input, codex-style serial turns, adopted seed.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { b159Fixture, B159_CLI_VERSION } from './lib/b159-fixtures.mjs';

const HERE = import.meta.dirname;
const REPO = path.resolve(HERE, '..');
const TRACKER = process.env.B159_TRACKER || path.join(REPO, 'src', 'server', 'turn-state.mjs');
const { createTurnTracker } = await import(TRACKER);
const FX = JSON.parse(fs.readFileSync(b159Fixture('correlation-races'), 'utf8'));
console.log(`fixtures: real claude CLI ${B159_CLI_VERSION} captures`);

let failures = 0, passes = 0;
function check(name, cond, detail) {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (cond) passes++; else failures++;
}
console.log(`tracker under test: ${path.relative(REPO, TRACKER)}`);

/** Feed a sequence ({stdin:{uuid?}} | {frame}) through a tracker; returns the busy timeline per step. */
function run(seq, { seed, stripIds = false } = {}) {
  const t = createTurnTracker(seed);
  const steps = [];
  let closes = 0, staleOrPartial = [];
  for (const e of seq) {
    let c;
    // BUG-159 r11: every input of ours carries a top-level uuid (the chokepoint), so
    // an UNCORRELATED producer is modelled by stripping the CLI's echo of it (its
    // lifecycle frames and result ids), not by making our input anonymous — an
    // anonymous input is never settled by inference (scripts/adv-b159-anon.mjs).
    if (e.stdin) c = t.noteInput({ uuid: e.stdin.uuid ?? null, accepted: e.stdin.accepted !== false });
    else {
      let f = e.frame;
      if (stripIds) {
        if (f.type === 'command_lifecycle') { steps.push({ e, mid: t.state.midTurn }); continue; }
        if (f.type === 'result') { f = { ...f }; delete f.user_message_uuid; delete f.user_message_uuids; }
      }
      c = t.observe(f);
    }
    if (c?.closed && (c.changed || c.cause === 'result')) closes++;
    if (c && (c.cause === 'result-stale' || c.cause === 'result-partial')) staleOrPartial.push(c.cause);
    steps.push({ e, mid: t.state.midTurn, c });
  }
  return { t, steps, closes, staleOrPartial, tl: compress(steps.map((s) => s.mid)) };
}
function compress(bs) { const out = []; for (const b of bs) { const v = b ? 'B' : '-'; if (out[out.length - 1] !== v) out.push(v); } return out.join(''); }

/* ------------------------------- [RC] real ------------------------------- */
console.log(`\n[RC] REAL CLI ${B159_CLI_VERSION} — 57 captured runs, graded against the CLI's own result.user_message_uuids`);
{
  let falseFree = 0, stuck = 0, runs = 0, inputs = 0, idleBeforeResult = 0, staleSeen = 0;
  const bad = [];
  for (const [key, seq] of Object.entries(FX.runs)) {
    runs++;
    const r = run(seq);
    // Ground truth: an input is outstanding from its write until the result naming it.
    const outstanding = new Set();
    let sawResultThisTurn = true;
    for (const s of r.steps) {
      if (s.e.stdin) { inputs++; outstanding.add(s.e.stdin.uuid); }
      else if (s.e.frame.type === 'result') {
        for (const u of s.e.frame.user_message_uuids ?? []) outstanding.delete(u);
        if (s.e.frame.user_message_uuid) outstanding.delete(s.e.frame.user_message_uuid);
        sawResultThisTurn = true;
      } else if (s.e.frame.type === 'system' && s.e.frame.subtype === 'init') sawResultThisTurn = false;
      else if (s.e.frame.subtype === 'session_state_changed' && s.e.frame.state === 'idle' && !sawResultThisTurn) idleBeforeResult++;
      if (outstanding.size > 0 && !s.mid) { falseFree++; bad.push(`${key}: not busy at ${s.e.stdin ? 'stdin' : s.e.frame.type + '/' + (s.e.frame.subtype ?? s.e.frame.state ?? '')} with ${outstanding.size} unanswered`); }
    }
    if (r.t.state.midTurn) { stuck++; bad.push(`${key}: ends busy (timeline ${r.tl})`); }
    staleSeen += r.staleOrPartial.filter((x) => x === 'result-stale').length;
  }
  console.log(`  ${runs} runs, ${inputs} inputs; real idle-before-its-result orderings in the captures: ${idleBeforeResult}`);
  check('precondition: the captures carry the CLI\'s correlation (every input-driven result names its inputs)', inputs === 171 && runs === 57, `runs=${runs} inputs=${inputs}`);
  check('never NOT busy while an input the owner wrote is unanswered (false-free reads)', falseFree === 0, falseFree ? bad.slice(0, 4).join(' | ') : '0 reads');
  check('every capture ends closed (no stuck busy)', stuck === 0, stuck ? bad.filter((b) => b.includes('ends busy')).slice(0, 4).join(' | ') : `${runs}/${runs} closed`);
  check('no real result is judged stale', staleSeen === 0, `stale=${staleSeen}`);
  // The specific real window round 8 left open: input written before R2, read by the CLI after the idle.
  const k = 'message_stop-0-ok-0';
  const r = run(FX.runs[k]);
  check(`[${k}] input written before the previous result but read after its idle: one continuous busy period`, r.tl === 'B-' , `timeline ${r.tl}`);
}

/* ---------------------------- [RU] uncorrelated ---------------------------- */
console.log('\n[RU] the same 57 real captures with ids and lifecycle STRIPPED (uncorrelated producer) — fallback');
{
  let stuck = 0; const bad = [];
  for (const [key, seq] of Object.entries(FX.runs)) {
    const r = run(seq, { stripIds: true });
    if (r.t.state.midTurn) { stuck++; bad.push(`${key} ${r.tl}`); }
  }
  check('every uncorrelated capture ends closed (the fallback never pins busy)', stuck === 0, stuck ? bad.slice(0, 4).join(' | ') : '57/57 closed');
}

/* ------------------------------ [S] synthetic ------------------------------ */
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';
const F = {
  running: { type: 'system', subtype: 'session_state_changed', state: 'running' },
  idle: { type: 'system', subtype: 'session_state_changed', state: 'idle' },
  init: { type: 'system', subtype: 'init' },
  asst: { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'x' }] } },
  lc: (u, s) => ({ type: 'command_lifecycle', command_uuid: u, state: s }),
  res: (...ids) => ({ type: 'result', subtype: 'success', is_error: false, ...(ids.length ? { user_message_uuid: ids[0], user_message_uuids: ids } : {}) }),
  resNo: { type: 'result', subtype: 'success', is_error: false },
};
const IN = (uuid = null, accepted = true) => ({ stdin: { uuid, accepted } });
const fr = (f) => ({ frame: f });
/** The busy value right after the step at index i (1-based count of steps). */
const at = (r, i) => r.steps[i].mid;

console.log('\n[S1] SYNTHETIC ORDERING — the round-8 verify: turn 1 idle BEFORE its result, the next message sent at that idle, then turn 1\'s late result (correlated)');
{
  const seq = [IN(U1), fr(F.running), fr(F.lc(U1, 'queued')), fr(F.lc(U1, 'started')), fr(F.init), fr(F.asst), fr(F.idle), IN(U2), fr(F.res(U1)), fr(F.lc(U1, 'completed')),
    fr(F.running), fr(F.lc(U2, 'queued')), fr(F.lc(U2, 'started')), fr(F.init), fr(F.asst), fr(F.res(U2)), fr(F.idle)];
  const r = run(seq);
  check('turn 2 stays busy across turn 1\'s late result', at(r, 8) === true, `busy after the late result: ${at(r, 8)}`);
  check('the late result is declared stale (dropped, no turn-end)', r.steps[8].c?.cause === 'result-stale', `cause=${r.steps[8].c?.cause}`);
  check('two closes for two turns (idle, then turn 2\'s own result)', r.closes === 2 && r.tl === 'B-B-', `closes=${r.closes} timeline ${r.tl}`);
}
console.log('\n[S2] SYNTHETIC ORDERING — the same with NO ids (the verifier\'s fake CLI replays id-less real frames)');
{
  const seq = [IN(U1), fr(F.running), fr(F.init), fr(F.asst), fr(F.idle), IN(U2), fr(F.resNo), fr(F.running), fr(F.init), fr(F.asst), fr(F.resNo), fr(F.idle)];
  const r = run(seq, { stripIds: true });
  // r12: with U2 pending and no turn open, an id-less result cannot be PROVEN stale (it could be
  // U2's own answer), so it is declared 'result-partial' — a rest point bounded by QUIET — and
  // still closes nothing: what this check guards is that turn 2 stays busy across it.
  check('turn 2 stays busy across turn 1\'s late id-less result (an idle-closed turn owes it; no init since)', at(r, 6) === true && r.steps[6].c?.cause === 'result-partial', `busy=${at(r, 6)} cause=${r.steps[6].c?.cause}`);
  check('two closes for two turns', r.closes === 2 && r.tl === 'B-B-' && r.t.state.midTurn === false, `closes=${r.closes} timeline ${r.tl}`);
}
console.log('\n[S3] SYNTHETIC ORDERING — result for turn N arriving after turn N+1 has OPENED (init seen), correlated');
{
  const seq = [IN(U1), fr(F.running), fr(F.lc(U1, 'started')), fr(F.init), fr(F.idle), IN(U2), fr(F.running), fr(F.lc(U2, 'started')), fr(F.init), fr(F.asst), fr(F.res(U1)), fr(F.res(U2)), fr(F.idle)];
  const r = run(seq);
  check('turn N+1 stays busy across turn N\'s result', at(r, 10) === true && r.steps[10].c?.cause === 'result-stale', `busy=${at(r, 10)} cause=${r.steps[10].c?.cause}`);
  check('turn N+1 closes at its own result', at(r, 11) === false && r.t.state.midTurn === false, `timeline ${r.tl}`);
}
console.log('\n[S4] SYNTHETIC ORDERING — a duplicate result (same turn twice), correlated and id-less');
{
  const r = run([IN(U1), fr(F.running), fr(F.lc(U1, 'started')), fr(F.init), fr(F.res(U1)), fr(F.res(U1)), fr(F.idle), IN(U2), fr(F.running), fr(F.init), fr(F.res(U1)), fr(F.asst)]);
  check('the duplicate is stale while closed (no second close)', r.steps[5].c?.cause === 'result-stale' && r.closes === 1 + 0, `cause=${r.steps[5].c?.cause} closes=${r.closes}`);
  check('the duplicate is stale during the NEXT turn too (does not close it)', r.steps[10].c?.cause === 'result-stale' && r.t.state.midTurn === true, `cause=${r.steps[10].c?.cause} busy=${r.t.state.midTurn}`);
  const r2 = run([IN(U1), fr(F.init), fr(F.asst), fr(F.resNo), fr(F.resNo)], { stripIds: true }); // r11: named input, a producer that echoes nothing
  check('id-less duplicate with nothing since the close is stale (codex/result-only producers)', r2.steps[4].c?.cause === 'result-stale' && r2.closes === 1, `cause=${r2.steps[4].c?.cause} closes=${r2.closes}`);
}
console.log('\n[S5] idle with no turn open');
{
  const r = run([fr(F.idle), fr(F.idle), fr(F.running), fr(F.idle)]);
  check('no open, no close, no declaration', r.tl === '-' && r.steps.every((s) => s.c == null), `timeline ${r.tl}`);
}
console.log('\n[S6] SYNTHETIC ORDERING — an input the CLI refuses (lifecycle refused): never a stuck busy');
{
  const r = run([IN(U1), fr(F.running), fr(F.lc(U1, 'started')), fr(F.init), fr(F.res(U1)), IN(U2), fr(F.idle), fr(F.lc(U2, 'queued')), fr(F.lc(U2, 'refused'))]);
  check('the owed idle is held while U2 is pending, then the refusal closes the turn', at(r, 6) === true && r.t.state.midTurn === false, `timeline ${r.tl} last cause=${r.steps[8].c?.cause}`);
  const r2 = run([IN(U1), fr(F.running), fr(F.init), fr(F.res(U1)), fr(F.idle), IN(U2), fr(F.lc(U2, 'refused')), fr(F.idle)]);
  check('a refusal with no owed idle: the CLI\'s next idle closes it', r2.t.state.midTurn === false, `timeline ${r2.tl}`);
}
console.log('\n[S7] REAL SHAPE — an input absorbed into the running turn (lifecycle started+completed before the result naming both)');
{
  const r = run([IN(U1), fr(F.running), fr(F.lc(U1, 'started')), fr(F.init), IN(U2), fr(F.lc(U2, 'queued')), fr(F.lc(U2, 'started')), fr(F.lc(U2, 'completed')), fr(F.res(U1, U2)), fr(F.lc(U1, 'completed')), fr(F.idle)]);
  check('one turn, closes at the result naming both', r.tl === 'B-' && r.steps[8].c?.cause === 'result' && r.closes === 1, `timeline ${r.tl} cause=${r.steps[8].c?.cause}`);
}
console.log('\n[S8] codex-style — one init per THREAD, no session states, no ids, strictly serial (queued sends)');
{
  const r = run([IN(U1), fr(F.init), fr(F.asst), IN(U2), fr(F.resNo), fr(F.asst), fr(F.resNo), IN(U3), fr(F.asst), fr(F.resNo)], { stripIds: false });
  check('busy through the queued send, closed after each last answer', r.tl === 'B-B-' && r.steps[4].c?.cause === 'result-partial' && r.t.state.midTurn === false, `timeline ${r.tl}`);
}
console.log('\n[S9] adopted seed (an older broker\'s record said midTurn) — id-less result or idle closes it');
{
  const r = run([fr(F.asst), fr(F.res('99999999-9999-4999-8999-999999999999'))], { seed: { midTurn: true } });
  check('a result naming an unknown input closes a seeded turn with nothing pending', r.t.state.midTurn === false, `timeline ${r.tl}`);
  const r2 = run([fr(F.idle)], { seed: { midTurn: true } });
  check('idle closes a seeded turn', r2.t.state.midTurn === false, `timeline ${r2.tl}`);
}
console.log('\n[S10] the live incident shape (error frame, NO result, idle), then a fresh send');
{
  const r = run([IN(U1), fr(F.running), fr(F.lc(U1, 'started')), fr(F.init), fr({ ...F.asst, error: 'authentication_failed', isApiErrorMessage: true }), fr(F.idle), IN(U2), fr(F.running), fr(F.lc(U2, 'started')), fr(F.init), fr(F.res(U2)), fr(F.idle)]);
  check('idle closes the result-less turn; the next turn opens and closes on its own result', at(r, 5) === false && at(r, 6) === true && r.t.state.midTurn === false && r.tl === 'B-B-', `timeline ${r.tl}`);
}

console.log(`\n${passes} passed, ${failures} failed`);
console.log(failures === 0 ? 'ALL PASS' : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
