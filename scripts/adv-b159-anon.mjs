#!/usr/bin/env node
/**
 * BUG-159 round 11 — ANONYMOUS / UNCORRELATABLE inputs never read false-free,
 * and never stay busy past the liveness fallback (QUIET).
 *
 *   node scripts/adv-b159-anon.mjs
 *   B159_TRACKER=/path/to/turn-state.mjs node scripts/adv-b159-anon.mjs   (must-FAIL a candidate)
 *
 * RECREATED from the round-10 verify (anthropic run 09a3c158, its room's
 * `adv/anon.mjs`, manifest ba8994c5a72d: "runs=57 false-free reads with
 * anonymous inputs: 12"). That file lived in the verifier's clean room, which
 * is gone; [V] below is the same replay (the 57 round-9 REAL race captures,
 * every input handed to the owner as anonymous — uuid null — exactly how
 * agent-bridge.ts's gated delivery into an older, non-declaring broker noted
 * it), graded against the CLI's own answers.
 *
 * Sections (all frames REAL claude CLI 2.1.281 captures; the transformations
 * are labelled):
 *   [V] verbatim: real frames, inputs anonymous (the verifier's replay), round-9
 *       57 runs and round-10 states-on runs.
 *   [S] real shape of a line WITHOUT a top-level uuid: the CLI emits no
 *       lifecycle for it and names no id in its result — so those frames are
 *       STRIPPED from the capture (SYNTHETIC transformation of real frames).
 *   [D] adopted legacy broker: the bridge's local owner attaches MID-RUN (every
 *       frame index is an adopt point — truncated reads of a stream already in
 *       flight), seeded busy if work was open, and created with the options
 *       the bridge uses for a non-declaring broker; later inputs are the
 *       ordinary named sends.
 *   [B] bounded: every run, after its last frame, is closed by QUIET at the
 *       window and not before a rest point of QUIET length.
 * Ground truth for "unanswered": an input is answered when a result in the
 * ORIGINAL capture names its uuid or a cancelled/discarded/refused lifecycle
 * ends it (the CLI's own word, read before any stripping).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

const HERE = import.meta.dirname;
const REPO = path.resolve(HERE, '..');
const TRACKER = process.env.B159_TRACKER || path.join(REPO, 'src', 'server', 'turn-state.mjs');
const mod = await import(TRACKER);
const { createTurnTracker } = mod;
/** The options the bridge gives the owner it hosts for an adopted NON-declaring broker (absent on older trackers). */
const LEGACY_OPTS = mod.LEGACY_BROKER_TRACKER_OPTS ?? {};
const C9 = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'bug-159', 'real-cli-2.1.281-correlation-races.json'), 'utf8'));
const C10 = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'bug-159', 'real-cli-2.1.281-contract.json'), 'utf8'));
const QUIET = 90_000;

let failures = 0, passes = 0;
function check(name, cond, detail) {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (cond) passes++; else failures++;
}
console.log(`tracker under test: ${path.relative(REPO, TRACKER)}  legacy opts: ${JSON.stringify(LEGACY_OPTS)}`);

const r9 = Object.entries(C9.runs).map(([k, seq]) => [`r9:${k}`, seq]);
const r10 = Object.entries(C10.runs).filter(([k]) => !k.endsWith('-nostates')).map(([k, r]) => [`r10:${k}`, r.seq]);
const r10ns = Object.entries(C10.runs).filter(([k]) => k.endsWith('-nostates')).map(([k, r]) => [`r10:${k}`, r.seq]);
const idsOf = (m) => new Set([...(m.user_message_uuids ?? []), ...(m.user_message_uuid ? [m.user_message_uuid] : [])]);
const ENDS = new Set(['cancelled', 'discarded', 'refused']);

function mk(seed, opts = {}) {
  const clock = { t: 1_000_000 };
  const t = createTurnTracker(seed ?? {}, { ...opts, now: () => clock.t, quietMs: QUIET });
  return { t, clock, tick: (ms) => { clock.t += ms; return t.tick(); } };
}

/** Strip, from one real frame, everything the CLI would NOT emit for inputs written without a top-level uuid. */
function stripFor(f, anonIds) {
  if (f.type === 'command_lifecycle' && anonIds.has(f.command_uuid)) return null;
  if (f.user_message_uuid || f.user_message_uuids) {
    const keep = [...idsOf(f)].filter((u) => !anonIds.has(u));
    const g = { ...f };
    delete g.user_message_uuid; delete g.user_message_uuids;
    if (keep.length) { g.user_message_uuid = keep[0]; g.user_message_uuids = keep; }
    return g;
  }
  return f;
}

/**
 * Replay one real run. `anonFrom`: inputs at or after this stdin index are
 * handed over anonymous. `strip`: also remove what the CLI would not emit for
 * them. `adoptAt`: frames before this index are not seen (the owner attaches
 * there), inputs before it are not the owner's.
 */
function replay(seq, { anon = true, strip = false, adoptAt = 0, opts = {} } = {}) {
  const open = new Set();       // ground truth: the owner's inputs the CLI has not answered
  const anonIds = new Set();
  if (anon && strip) for (const e of seq) if (e.stdin?.uuid) anonIds.add(e.stdin.uuid);
  // ground-truth work open at the adopt point (for the seed) — the CLI's own frames before it
  let seedBusy = false;
  {
    const gt = new Set(); let turn = false;
    for (let i = 0; i < adoptAt; i++) {
      const e = seq[i];
      if (e.stdin) { if (!e.stdin.interrupt && e.stdin.uuid && !e.stdin.dup) gt.add(e.stdin.uuid); continue; }
      const f = e.frame;
      if (f.type === 'system' && f.subtype === 'init') turn = true;
      if (f.type === 'result') { turn = false; for (const u of idsOf(f)) gt.delete(u); }
      if (f.type === 'system' && f.subtype === 'session_state_changed' && f.state === 'idle') turn = false;
      if (f.type === 'command_lifecycle' && ENDS.has(f.state)) gt.delete(f.command_uuid);
    }
    seedBusy = turn || gt.size > 0;
  }
  const m = mk(adoptAt > 0 ? { midTurn: seedBusy } : {}, opts);
  let ff = 0; const bad = [];
  for (let i = adoptAt; i < seq.length; i++) {
    const e = seq[i];
    if (e.stdin) {
      if (e.stdin.interrupt) continue;
      m.t.noteInput({ uuid: anon ? null : (e.stdin.uuid ?? null) });
      if (e.stdin.uuid && !e.stdin.dup) open.add(e.stdin.uuid);
    } else {
      const f = e.frame;
      if (f.type === 'result') for (const u of idsOf(f)) open.delete(u);
      if (f.type === 'command_lifecycle' && ENDS.has(f.state)) open.delete(f.command_uuid);
      const g = strip ? stripFor(f, anonIds) : f;
      if (g) m.t.observe(g);
    }
    if (open.size > 0 && !m.t.state.midTurn) { ff++; if (bad.length < 2) bad.push(e.stdin ? `#${i} stdin` : `#${i} ${e.frame.type}/${e.frame.subtype ?? e.frame.state ?? ''}`); }
  }
  // [B] bounded: after the stream ends, the fallback closes whatever is still open, at the window
  const busyAtEnd = m.t.state.midTurn;
  const restArmed = m.t.state.restSince != null;
  m.tick(QUIET - 1);
  const busyJustBefore = m.t.state.midTurn;
  m.tick(1);
  const closedAt = m.t.state.midTurn === false;
  return { ff, bad, busyAtEnd, restArmed, busyJustBefore, closedAt };
}

function section(label, runs, opt) {
  let ff = 0, stuck = 0, earlyAfterRest = 0; const bad = [];
  for (const [k, seq] of runs) {
    const g = replay(seq, opt);
    ff += g.ff;
    if (g.ff) bad.push(`${k}: ${g.ff} at ${g.bad.join(',')}`);
    if (!g.closedAt) { stuck++; bad.push(`${k}: still busy past QUIET`); }
  }
  return { ff, stuck, bad, n: runs.length };
}

console.log('\n[V] verbatim — real frames, every input handed to the owner ANONYMOUS (the round-10 verifier\'s replay)');
{
  const a = section('r9', r9, { anon: true });
  console.log(`  runs=${a.n} false-free reads with anonymous inputs: ${a.ff}`);
  check('V1 round-9 57 race runs: no false-free read for an anonymous input', a.ff === 0, a.ff ? a.bad.slice(0, 3).join(' | ') : `${a.n} runs, 0 reads`);
  check('V2 ...and none stays busy past the QUIET fallback', a.stuck === 0, `${a.stuck} stuck`);
  const b = section('r10', [...r10, ...r10ns], { anon: true });
  check('V3 round-10 74 scenario runs (incl. no-states), anonymous: no false-free read', b.ff === 0, b.ff ? b.bad.slice(0, 3).join(' | ') : `${b.n} runs, 0 reads`);
  check('V4 ...and none stays busy past the QUIET fallback', b.stuck === 0, `${b.stuck} stuck`);
}

console.log('\n[S] the REAL shape of a line with no top-level uuid (lifecycle + result ids for it STRIPPED — SYNTHETIC transform of real frames)');
{
  const a = section('r9', r9, { anon: true, strip: true });
  check('S1 round-9 runs, stripped: no false-free read', a.ff === 0, a.ff ? a.bad.slice(0, 3).join(' | ') : `${a.n} runs, 0 reads`);
  check('S2 ...none stays busy past QUIET', a.stuck === 0, `${a.stuck} stuck`);
  const b = section('r10', [...r10, ...r10ns], { anon: true, strip: true });
  check('S3 round-10 runs, stripped: no false-free read', b.ff === 0, b.ff ? b.bad.slice(0, 3).join(' | ') : `${b.n} runs, 0 reads`);
  check('S4 ...none stays busy past QUIET', b.stuck === 0, `${b.stuck} stuck`);
}

console.log('\n[D] adopted NON-declaring broker: the bridge\'s owner attaches at EVERY frame index (truncated reads), later inputs named');
{
  let ff = 0, stuck = 0, points = 0; const bad = [];
  for (const [k, seq] of [...r9, ...r10, ...r10ns]) {
    for (let at = 1; at < seq.length; at++) {
      points++;
      const g = replay(seq, { anon: false, adoptAt: at, opts: LEGACY_OPTS });
      ff += g.ff;
      if (g.ff && bad.length < 3) bad.push(`${k}@${at}: ${g.bad.join(',')}`);
      if (!g.closedAt) { stuck++; if (bad.length < 3) bad.push(`${k}@${at}: stuck`); }
    }
  }
  check('D1 named inputs after adoption: no false-free read at any adopt point', ff === 0, ff ? `${ff} reads; ${bad.join(' | ')}` : `${points} adopt points, 0 reads`);
  check('D2 ...and none stays busy past QUIET', stuck === 0, `${stuck} stuck`);
  let ffa = 0, stucka = 0;
  for (const [, seq] of [...r9, ...r10, ...r10ns]) {
    for (let at = 1; at < seq.length; at++) {
      const g = replay(seq, { anon: true, strip: true, adoptAt: at, opts: LEGACY_OPTS });
      ffa += g.ff; if (!g.closedAt) stucka++;
    }
  }
  check('D3 the gated delivery into it (anonymous, real no-uuid shape) after adoption: no false-free read', ffa === 0, `${ffa} reads`);
  check('D4 ...and none stays busy past QUIET', stucka === 0, `${stucka} stuck`);
  // D5 (SYNTHETIC ordering of real frame shapes): adopted MID a woken turn (no
  // lifecycle frame seen yet), a named send is written, the woken turn's own
  // frames + id-less result + idle follow BEFORE the CLI reads the send (the
  // 33/264 unread-at-idle window). Nothing the CLI said answers the send.
  const U = '55555555-5555-4555-8555-555555555555';
  const m = mk({ midTurn: true }, LEGACY_OPTS);
  m.t.noteInput({ uuid: U });
  const reads = [];
  for (const f of [
    { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'lane done' }] } },
    { type: 'result', subtype: 'success', is_error: false },
    { type: 'system', subtype: 'session_state_changed', state: 'idle' },
  ]) { m.t.observe(f); reads.push(m.t.state.midTurn); }
  check('D5 adopted mid woken turn: the woken turn\'s id-less result/idle does not settle an unread named send', reads.every(Boolean), `busy reads ${reads.join(',')}`);
  for (const f of [
    { type: 'command_lifecycle', command_uuid: U, state: 'queued' },
    { type: 'system', subtype: 'init' },
    { type: 'result', subtype: 'success', is_error: false, user_message_uuid: U, user_message_uuids: [U] },
  ]) m.t.observe(f);
  check('D5b ...and its own named result closes it (no QUIET needed)', m.t.state.midTurn === false && m.t.state.closedBy === 'result', `midTurn=${m.t.state.midTurn} closedBy=${m.t.state.closedBy}`);
}

console.log('\n[C] round-11 plan critique (openai): an input only QUIET can settle must always REACH QUIET (SYNTHETIC orderings)');
{
  const A = { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'x' }] } };
  const R = { type: 'result', subtype: 'success', is_error: false };
  for (const [label, seed, opts, frames] of [
    ['C1 owner that has seen nothing, anonymous input, id-less result with no init', {}, {}, [R]],
    ['C2 ...with assistant progress before that result', {}, {}, [A, R]],
    ['C3 adopted idle (legacy opts), anonymous input, no frames at all', { midTurn: false }, LEGACY_OPTS, []],
    ['C4 adopted idle (legacy opts), anonymous input, init/assistant/result, no idle (an older CLI without session states)', { midTurn: false }, LEGACY_OPTS, [{ type: 'system', subtype: 'init' }, A, R]],
  ]) {
    const m = mk(seed, opts);
    m.t.noteInput({ uuid: null });
    for (const f of frames) m.t.observe(f);
    const held = m.t.state.midTurn;
    m.tick(QUIET - 1);
    const stillHeld = m.t.state.midTurn;
    m.tick(1);
    check(`${label}: held busy, then closed by QUIET at the window`, held && stillHeld && m.t.state.midTurn === false && m.t.state.closedBy === 'quiet', `held=${held} at-window-1=${stillHeld} closedBy=${m.t.state.closedBy}`);
  }
  // C5: the result that preceded the QUIET close is declared as the last end word (the bridge then reports IT, error included).
  const m = mk({}, LEGACY_OPTS);
  m.t.noteInput({ uuid: null });
  const c1 = m.t.observe({ type: 'system', subtype: 'init' });
  const c2 = m.t.observe({ type: 'result', subtype: 'success', is_error: true, terminal_reason: 'api_error' });
  m.tick(QUIET);
  const d = m.t.declaration('quiet');
  check('C5 an anonymous turn\'s result is PARTIAL (not dropped as stale) and the QUIET close declares lastEnd=result', c2?.cause === 'result-partial' && d.closedBy === 'quiet' && d.lastEnd === 'result', `cause=${c2?.cause} closedBy=${d.closedBy} lastEnd=${d.lastEnd} (init ${c1?.cause ?? 'no change'})`);
}

console.log('\n[T] TIMED replay of the round-10 REAL runs (their own timestamps; tick() between frames): the fallback never fires inside a real run');
{
  let quietInRun = 0, ff = 0, runs = 0;
  for (const anon of [false, true]) {
    for (const [, seq] of [...r10, ...r10ns]) {
      runs++;
      const m = mk({}, {});
      const open = new Set();
      let last = seq[0]?.at ?? 0;
      for (const e of seq) {
        const dt = Math.max(0, (e.at ?? last) - last); last = e.at ?? last;
        const c = m.tick(dt);
        if (c?.cause === 'quiet') quietInRun++;
        if (e.stdin) { if (e.stdin.interrupt) continue; m.t.noteInput({ uuid: anon ? null : (e.stdin.uuid ?? null) }); if (e.stdin.uuid && !e.stdin.dup) open.add(e.stdin.uuid); continue; }
        const f = e.frame;
        if (f.type === 'result') for (const u of idsOf(f)) open.delete(u);
        if (f.type === 'command_lifecycle' && ENDS.has(f.state)) open.delete(f.command_uuid);
        m.t.observe(f);
        if (open.size > 0 && !m.t.state.midTurn) ff++;
      }
    }
  }
  check('T1 named and anonymous inputs over every timed real run: QUIET never fires inside a run, 0 false-free reads', quietInRun === 0 && ff === 0, `${runs} runs, quiet-in-run=${quietInRun}, false-free=${ff}`);
}

console.log('\n[N] non-vacuity: the SAME runs with named inputs (the ordinary chokepoint path) close on the CLI\'s own signals, no QUIET');
{
  let ff = 0, endBusy = 0;
  for (const [, seq] of [...r9, ...r10, ...r10ns]) { const g = replay(seq, { anon: false }); ff += g.ff; if (g.busyAtEnd) endBusy++; }
  check('N1 named inputs: 0 false-free and every run ends closed without the fallback', ff === 0 && endBusy === 0, `ff=${ff} endBusy=${endBusy}`);
}

console.log(`\n${passes} passed, ${failures} failed`);
console.log(failures ? `${failures} CHECK(S) FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
