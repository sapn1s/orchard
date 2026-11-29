#!/usr/bin/env node
/**
 * BUG-159 round 10 — busy is a conjunction of facts the CLI DECLARES.
 *
 *   node scripts/verify-bug159-declared-turn-state.mjs
 *   B159_TRACKER=/path/to/turn-state.mjs node scripts/verify-bug159-declared-turn-state.mjs   (must-FAIL a candidate)
 *
 * Runs THE owner (src/server/turn-state.mjs) over:
 *   [K] the CLI CONTRACT itself, counted on REAL captures (no tracker): every
 *       uuid input is acknowledged (`command_lifecycle queued`), terminated and
 *       named by a result; NO `idle` arrives while an acknowledged input is
 *       unfinished; idles DO arrive while a written input is still unread.
 *   [R] the tracker over every real capture (round 10's 74 scenario runs —
 *       /cost /context /compact, unknown slash, interrupts, auth / 429 errors,
 *       queued interjects, background-bash woken turns, duplicate uuids, and 10
 *       runs of a CLI WITHOUT session-state events — plus round 9's 57 race
 *       runs), graded against the CLI's own answers: never not-busy while an
 *       input is unanswered, every run ends closed with no QUIET needed, no real
 *       result judged stale.
 *   [A] the round-9 attacker's cases, recreated (an id-less /cost result with no
 *       lifecycle while correlated; the same with no session states — a
 *       container that never emits idle): busy is held (the input was never
 *       acknowledged) and QUIET closes it, bounded; and the REAL /cost frames
 *       (with a uuid) close at their result.
 *   [Q] the QUIET fallback's safety: never shortens a long silent tool call, a
 *       pending permission card, a seeded (adopted) turn; a stale result does
 *       not arm it; a `running` after the rest point does not disarm it; a new
 *       input restarts its clock.
 *   [X] correlation is known before a turn of ours can be confused (any
 *       lifecycle frame); codex `serial` answers a result-only rejection.
 *   [E] the container exec sets the env the owner needs (not via passthrough).
 *
 * Fixtures: scripts/fixtures/bug-159/real-cli-2.1.281-contract.json (round 10,
 * REAL CLI 2.1.281, frames reduced to tracker-relevant fields) and
 * real-cli-2.1.281-correlation-races.json (round 9). [A]/[Q]/[X] orderings
 * that are not captured verbatim are labelled SYNTHETIC.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { b159Fixture, B159_CLI_VERSION } from './lib/b159-fixtures.mjs';

const HERE = import.meta.dirname;
const REPO = path.resolve(HERE, '..');
const TRACKER = process.env.B159_TRACKER || path.join(REPO, 'src', 'server', 'turn-state.mjs');
const { createTurnTracker } = await import(TRACKER);
const C10 = JSON.parse(fs.readFileSync(b159Fixture('contract'), 'utf8'));
const C9 = JSON.parse(fs.readFileSync(b159Fixture('correlation-races'), 'utf8'));
const RACES = JSON.parse(fs.readFileSync(b159Fixture('input-races'), 'utf8'));
console.log(`fixtures: real claude CLI ${B159_CLI_VERSION} captures`);

let failures = 0, passes = 0;
function check(name, cond, detail) {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (cond) passes++; else failures++;
}
console.log(`tracker under test: ${path.relative(REPO, TRACKER)}`);

const QUIET = 90_000;
/** A tracker on a fake clock. */
function mk(seed) {
  const clock = { t: 1_000_000 };
  let t;
  try { t = createTurnTracker(seed ?? {}, { now: () => clock.t, quietMs: QUIET }); } catch { t = createTurnTracker(seed ?? {}); }
  return { t, clock, tick: (ms) => { clock.t += ms; return typeof t.tick === 'function' ? t.tick() : null; } };
}
const idsOf = (m) => new Set([...(m.user_message_uuids ?? []), ...(m.user_message_uuid ? [m.user_message_uuid] : [])]);
const isIdle = (f) => f.type === 'system' && f.subtype === 'session_state_changed' && f.state === 'idle';
const isState = (f) => f.type === 'system' && f.subtype === 'session_state_changed';

/** Replay a real run; grade busy against the CLI's own answers. */
function grade(seq, { dropStates = false } = {}) {
  const { t } = mk();
  const out = new Set();
  let falseFree = 0, stale = 0, closes = 0; const bad = [];
  for (const e of seq) {
    if (e.stdin) {
      if (e.stdin.interrupt) continue;
      t.noteInput({ uuid: e.stdin.uuid ?? null });
      if (!e.stdin.dup) out.add(e.stdin.uuid);
    } else {
      const f = e.frame;
      if (dropStates && isState(f)) continue;
      const c = t.observe(f);
      if (c?.cause === 'result-stale') stale++;
      if (c?.closed) closes++;
      if (f.type === 'result') for (const u of idsOf(f)) out.delete(u);
      if (f.type === 'command_lifecycle' && ['cancelled', 'discarded', 'refused'].includes(f.state)) out.delete(f.command_uuid);
    }
    if (out.size > 0 && !t.state.midTurn) { falseFree++; if (bad.length < 3) bad.push(e.stdin ? 'stdin' : `${e.frame.type}/${e.frame.subtype ?? e.frame.state ?? ''}`); }
  }
  return { falseFree, stale, closes, endsBusy: t.state.midTurn, bad };
}
const r10runs = Object.entries(C10.runs);
const r9runs = Object.entries(C9.runs).map(([k, seq]) => [k, { seq }]);

/* --------------------------------- [K] contract --------------------------------- */
console.log('\n[K] the CLI contract, counted on REAL captures (no tracker involved)');
{
  const k = { runs: 0, inputs: 0, acked: 0, terminal: 0, named: 0, idles: 0, idleAckedOpen: 0, idleUnread: 0, idless: 0, idlessWhileAckedOpen: 0, shapes: new Set() };
  for (const [, run] of [...r10runs, ...r9runs]) {
    k.runs++;
    const st = new Map();
    for (const e of run.seq) {
      if (e.stdin) { if (e.stdin.uuid && !e.stdin.dup) { k.inputs++; st.set(e.stdin.uuid, { read: false, term: false, named: false }); } continue; }
      const f = e.frame;
      if (f.type === 'command_lifecycle') { const s = st.get(f.command_uuid); if (!s) continue; if (!s.read) { s.read = true; k.acked++; } if (!['queued', 'started'].includes(f.state) && !s.term) { s.term = true; k.terminal++; } }
      else if (f.type === 'result') {
        const ids = idsOf(f);
        if (ids.size) { k.shapes.add(`${f.subtype}/${f.terminal_reason ?? '-'}`); for (const u of ids) { const s = st.get(u); if (s && !s.named) { s.named = true; k.named++; } } }
        else { k.idless++; if ([...st.values()].some((s) => s.read && !s.term && !s.named)) k.idlessWhileAckedOpen++; }
      } else if (isIdle(f)) {
        k.idles++;
        if ([...st.values()].some((s) => s.read && !s.term)) k.idleAckedOpen++;
        if ([...st.values()].some((s) => !s.read)) k.idleUnread++;
      }
    }
  }
  console.log(`  ${k.runs} real runs, ${k.inputs} uuid inputs, ${k.idles} idles, ${k.idless} id-less results; result shapes naming inputs: ${[...k.shapes].sort().join(', ')}`);
  check('every uuid input is acknowledged by the CLI (command_lifecycle)', k.acked === k.inputs && k.inputs >= 300, `${k.acked}/${k.inputs}`);
  check('every uuid input gets a terminal lifecycle and is named by a result', k.terminal === k.inputs && k.named === k.inputs, `terminal ${k.terminal}, named ${k.named} of ${k.inputs}`);
  check('NO idle while an ACKNOWLEDGED input is unfinished (idle is authoritative for what the CLI read)', k.idleAckedOpen === 0, `${k.idleAckedOpen} of ${k.idles}`);
  check('idles DO arrive while a WRITTEN input is still unread (the server-side window the owner must hold)', k.idleUnread > 0, `${k.idleUnread} of ${k.idles}`);
  check('id-less results are woken turns only (never while an acknowledged input is open)', k.idlessWhileAckedOpen === 0, `${k.idlessWhileAckedOpen} of ${k.idless}`);
}

/* --------------------------------- [R] real replay -------------------------------- */
console.log('\n[R] the owner over every REAL capture, graded against the CLI\'s own answers');
for (const [label, runs, opts] of [
  ['round-10 scenarios (session states on)', r10runs.filter(([k]) => !k.endsWith('-nostates')), {}],
  ['round-10 scenarios on a CLI WITHOUT session states (a container without the env)', r10runs.filter(([k]) => k.endsWith('-nostates')), {}],
  ['round-10 scenarios with session states STRIPPED', r10runs.filter(([k]) => !k.endsWith('-nostates')), { dropStates: true }],
  ['round-9 race runs', r9runs, {}],
]) {
  let ff = 0, stuck = 0, stale = 0; const bad = [];
  for (const [k, run] of runs) {
    const g = grade(run.seq, opts);
    ff += g.falseFree; stale += g.stale;
    if (g.falseFree) bad.push(`${k}: false-free at ${g.bad.join(',')}`);
    if (g.endsBusy) { stuck++; bad.push(`${k}: ends busy`); }
  }
  check(`${label}: never not-busy while an input is unanswered`, ff === 0, ff ? bad.slice(0, 3).join(' | ') : `${runs.length} runs, 0 reads`);
  check(`${label}: every run ends closed on the CLI's own signals (no QUIET needed)`, stuck === 0, stuck ? bad.filter((b) => b.includes('ends busy')).slice(0, 3).join(' | ') : `${runs.length}/${runs.length}`);
  check(`${label}: no real result judged stale`, stale === 0, `stale=${stale}`);
}

/* ---------------------------------- [A] attacker ---------------------------------- */
console.log('\n[A] the round-9 attacker\'s cases, recreated (SYNTHETIC: an id-less /cost result with no lifecycle for a uuid input)');
const ATT_UUID = 'aaaaaaaa-1111-4111-8111-111111111111';
function attacker({ withStates }) {
  const m = mk();
  // turn 1: a real correlated run, first message only, up to its idle (the verifier's setup)
  const seq = C9.runs['idle-0-ok-0'];
  let i = 0;
  for (const e of seq) {
    if (e.stdin) { if (i++ > 0) break; m.t.noteInput({ uuid: e.stdin.uuid }); continue; }
    if (!withStates && isState(e.frame)) continue;
    m.t.observe(e.frame);
    if (withStates ? isIdle(e.frame) : e.frame.type === 'result') break;
  }
  const afterTurn1 = m.t.state.midTurn;
  m.t.noteInput({ uuid: ATT_UUID });
  for (const e of RACES.slash) { if (e.stdin) continue; if (!withStates && isState(e.frame)) continue; m.t.observe(e.frame); }
  return { m, afterTurn1 };
}
for (const withStates of [true, false]) {
  const tag = withStates ? 'direct (CLI emits idle)' : 'container (no session states, no idle)';
  const { m, afterTurn1 } = attacker({ withStates });
  check(`[${tag}] precondition: turn 1 closed and the CLI is correlated`, afterTurn1 === false && m.t.state.correlated === true, `afterTurn1=${afterTurn1} correlated=${m.t.state.correlated}`);
  check(`[${tag}] after the id-less frames: still busy — the input was never acknowledged (on the real contract: still unread)`, m.t.state.midTurn === true, `midTurn=${m.t.state.midTurn}`);
  const early = m.tick(QUIET - 1000);
  check(`[${tag}] not closed before the QUIET window`, m.t.state.midTurn === true && !early, `midTurn=${m.t.state.midTurn} at ${(QUIET - 1000) / 1000}s`);
  const c = m.tick(1000);
  check(`[${tag}] QUIET closes it at 90 s — bounded, never stuck`, m.t.state.midTurn === false && c?.closed === true && c?.cause === 'quiet', `midTurn=${m.t.state.midTurn} cause=${c?.cause}`);
}
{
  // the REAL /cost with a uuid (round-10 capture): closes at its own result, both with and without session states
  for (const dropStates of [false, true]) {
    const run = C10.runs['cost-after-turn-0'];
    const m = mk();
    let costResultBusy = null, n = 0;
    for (const e of run.seq) {
      if (e.stdin) { n++; m.t.noteInput({ uuid: e.stdin.uuid }); continue; }
      if (dropStates && isState(e.frame)) continue;
      m.t.observe(e.frame);
      if (n === 2 && e.frame.type === 'result') { costResultBusy = m.t.state.midTurn; break; }
    }
    check(`REAL /cost written with a uuid${dropStates ? ' (states stripped)' : ''}: closes at its own result`, costResultBusy === false, `busy after the /cost result: ${costResultBusy}`);
  }
}

/* ----------------------------------- [Q] QUIET ------------------------------------ */
console.log('\n[Q] QUIET safety (SYNTHETIC orderings of real frame shapes)');
const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const F = {
  running: { type: 'system', subtype: 'session_state_changed', state: 'running' },
  reqAct: { type: 'system', subtype: 'session_state_changed', state: 'requires_action' },
  idle: { type: 'system', subtype: 'session_state_changed', state: 'idle' },
  init: { type: 'system', subtype: 'init' },
  toolUse: { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use' }] } },
  perm: { type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool' } },
  lc: (u, s) => ({ type: 'command_lifecycle', command_uuid: u, state: s }),
  res: (...ids) => ({ type: 'result', subtype: 'success', is_error: false, ...(ids.length ? { user_message_uuid: ids[0], user_message_uuids: ids } : {}) }),
  resNo: { type: 'result', subtype: 'success', is_error: false },
};
const feed = (m, steps) => { for (const s of steps) { if (s.in !== undefined) m.t.noteInput({ uuid: s.in }); else m.t.observe(s); } };
{
  const m = mk();
  feed(m, [{ in: U1 }, F.running, F.lc(U1, 'queued'), F.lc(U1, 'started'), F.init, F.toolUse]);
  m.tick(10 * 60_000);
  check('Q1 a long SILENT tool call (10 min, no frames) stays busy', m.t.state.midTurn === true, `midTurn=${m.t.state.midTurn}`);
}
{
  const m = mk();
  feed(m, [{ in: U1 }, F.running, F.lc(U1, 'queued'), F.lc(U1, 'started'), F.init, F.toolUse, F.perm, F.reqAct]);
  m.tick(60 * 60_000);
  check('Q2 a permission card pending for an hour stays busy', m.t.state.midTurn === true, `midTurn=${m.t.state.midTurn}`);
}
{
  const m = mk();
  feed(m, [{ in: U1 }, F.lc(U1, 'queued'), F.init, F.res(U1), { in: U2 }, F.lc(U2, 'queued'), F.lc(U2, 'started'), F.init, F.toolUse, F.res(U1)]);
  m.tick(QUIET + 5000);
  check('Q3 a duplicate (stale) result during a live turn does not arm QUIET (critique #1)', m.t.state.midTurn === true, `midTurn=${m.t.state.midTurn}`);
}
{
  const m = mk({ midTurn: true });
  m.tick(QUIET * 3);
  check('Q4 an adopted (seeded) busy turn is not "at rest": a silent tool after adoption stays busy (critique #2)', m.t.state.midTurn === true, `midTurn=${m.t.state.midTurn}`);
  m.t.observe(F.idle);
  check('Q4b ...and the CLI\'s idle closes it', m.t.state.midTurn === false, `midTurn=${m.t.state.midTurn}`);
}
{
  const m = mk();
  feed(m, [{ in: U1 }, F.lc(U1, 'queued'), F.init, F.res(U1), F.idle]);
  m.tick(QUIET - 10_000);
  feed(m, [{ in: U2 }]);
  m.tick(QUIET - 10_000);
  check('Q5 a new input restarts the QUIET clock (not closed 80 s after it)', m.t.state.midTurn === true, `midTurn=${m.t.state.midTurn}`);
  m.tick(10_000);
  check('Q5b ...closed once the CLI has ignored it for the full window', m.t.state.midTurn === false && m.t.state.closedBy === 'quiet', `midTurn=${m.t.state.midTurn} closedBy=${m.t.state.closedBy}`);
}
{
  const m = mk();
  feed(m, [{ in: U1 }, F.lc(U1, 'queued'), F.init, F.res(U1), F.lc(U1, 'completed'), { in: U2 }, F.init, F.resNo, F.running]);
  m.tick(QUIET + 1000);
  check('Q6 a `running` after the rest point (a background agent) does not disarm QUIET (critique #4)', m.t.state.midTurn === false, `midTurn=${m.t.state.midTurn}`);
}

/* ------------------------------- [X] correlation / serial ------------------------------- */
console.log('\n[X] correlation known early; codex serial');
{
  const m = mk();
  // a CLI-internal command's lifecycle (unknown uuid) proves the CLI correlates — critique #3's ordering then holds busy
  feed(m, [{ type: 'command_lifecycle', command_uuid: '99999999-9999-4999-8999-999999999999', state: 'started' }, F.init, { in: U1 }, F.toolUse, F.resNo, F.idle]);
  check('X1 any lifecycle frame marks the CLI correlating: an unacknowledged input survives an old turn\'s progress, result and idle', m.t.state.midTurn === true, `midTurn=${m.t.state.midTurn} correlated=${m.t.state.correlated}`);
  feed(m, [F.lc(U1, 'queued'), F.running, F.lc(U1, 'started'), F.init, F.res(U1)]);
  check('X1b ...and it closes on its own answer', m.t.state.midTurn === false, `midTurn=${m.t.state.midTurn}`);
}
{
  let t;
  try { t = createTurnTracker({}, { serial: true, now: () => 0, quietMs: QUIET }); } catch { t = createTurnTracker(); }
  t.noteInput({ uuid: U1 }); t.observe(F.init); t.observe({ type: 'assistant', parent_tool_use_id: null }); t.observe(F.resNo);
  t.noteInput({ uuid: U2 });
  const c = t.observe({ ...F.resNo, is_error: true, subtype: 'error_during_execution' });
  check('X2 codex (serial): a result-only rejection answers its input and closes the turn (critique #5)', t.state.midTurn === false && c?.cause === 'result', `midTurn=${t.state.midTurn} cause=${c?.cause}`);
}

/* ------------------------------------ [E] container env ------------------------------------ */
console.log('\n[E] the container exec carries the env the owner needs');
{
  let cm = null;
  try { cm = await import(path.join(REPO, 'src', 'server', 'container-manager.ts')); } catch (e) { console.log(`  (container-manager not importable: ${e.message})`); }
  if (cm) {
    const project = { id: 'proj-b159r10', isolation: 'container', settings: { browser: { enabled: false } } };
    let argv = null;
    try { argv = cm.execArgv(project, { command: 'claude', args: ['--x'], env: {}, execId: 'b159r10exec' }); } catch (e) { console.log(`  (execArgv threw: ${e.message})`); }
    const envs = [];
    for (let i = 0; argv && i < argv.length - 1; i++) if (argv[i] === '--env') envs.push(argv[i + 1]);
    check('E1 docker exec sets CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1 even when the spawn env lacks it', envs.includes('CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1'), argv ? `--env: ${envs.filter((x) => !x.startsWith('ORCHARD_')).join(' ')}` : 'no argv');
    check('E2 a project still cannot set it in container.env (CLAUDE_CODE_ stays reserved)', !!cm.reservedContainerEnvReason('CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS'), String(cm.reservedContainerEnvReason('CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS')).slice(0, 60));
  } else check('E container-manager importable', false);
}

console.log(`\n${passes} passed, ${failures} failed`);
console.log(failures === 0 ? 'ALL PASS' : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
