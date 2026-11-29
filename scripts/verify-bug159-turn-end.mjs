/**
 * BUG-159 round 7 — the broker's foreground-turn tracking (`midTurn`, the surface
 * the server derives `busy` from) must end a turn ONLY on a signal the CLI emits
 * (`result`, or `session_state_changed: idle`), and must never show a false
 * not-busy window inside a live turn.
 *
 *   node scripts/verify-bug159-turn-end.mjs
 *   B159_HOST=<path to another session-host.mjs> node scripts/verify-bug159-turn-end.mjs   (must-FAIL leg)
 *
 * REAL CODE PATH: each scenario boots the actual broker (src/server/session-host.mjs)
 * as a subprocess with a fake CLI on the `command` seam, replays a frame sequence
 * on its stdout, and POLLS the broker's own status file every 5 ms, so a
 * transient true→false→true window is observed, not just the settled value.
 *
 * REAL FRAMES: scripts/fixtures/bug-159/real-cli-2.1.281-frames.json is verbatim
 * stdout of the real claude CLI 2.1.281 (broker flags + session-state events)
 * driven against a local fake Messages API. Scenarios that REORDER or DROP real
 * frames (C, D) are labelled SYNTHETIC ORDERING.
 *
 * No network, no model, no account; :4317 and the live service are never
 * touched. Temp dirs under the OS tmp; every broker killed by pid.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { b159Fixture, B159_CLI_VERSION } from './lib/b159-fixtures.mjs';
import { spawn, spawnSync } from 'node:child_process';
import * as net from 'node:net';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const HOST = process.env.B159_HOST || path.join(REPO, 'src', 'server', 'session-host.mjs');
const FX = JSON.parse(fs.readFileSync(b159Fixture('frames'), 'utf8'));
console.log(`fixtures: real claude CLI ${B159_CLI_VERSION} captures`);
const GAP_MS = 120;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  else { failures++; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const noState = (fr) => fr.filter((m) => !(m.type === 'system' && m.subtype === 'session_state_changed'));
const upTo = (fr, pred) => fr.slice(0, fr.findIndex(pred) + 1);
const isResult = (m) => m.type === 'result';

/** Boot the real broker over `frames`; return the observed midTurn timeline + final status + fake-CLI env. */
async function drive(frames, { client = false, sendUser = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bug159r7-'));
  const status = path.join(dir, 'status.json');
  const envOut = path.join(dir, 'env.json');
  const fakeCli = path.join(dir, 'fake-cli.mjs');
  const control = path.join(dir, 'control.json');
  fs.writeFileSync(fakeCli, `
import fs from 'node:fs';
fs.writeFileSync(${JSON.stringify(envOut)}, JSON.stringify({ emit: process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS ?? null }));
const frames = ${JSON.stringify(frames)};
let i = 0;
function emit(){ if(i<frames.length){ process.stdout.write(JSON.stringify(frames[i++])+'\\n'); setTimeout(emit, ${GAP_MS}); } }
setTimeout(emit, 300);
process.stdin.resume();
setInterval(()=>{}, 1<<30);
`);
  fs.writeFileSync(control, JSON.stringify({ sock: path.join(dir, 'b.sock'), status, errlog: path.join(dir, 'e.log'), command: process.execPath, args: [fakeCli], meta: { label: 'bug159r7' } }));
  const broker = spawn(process.execPath, [HOST, control], { stdio: ['ignore', 'ignore', 'ignore'] });
  const timeline = [];
  // BUG-159 round 8: optionally attach as the broker's CLIENT and record the
  // stream it forwards — the in-band turn declarations the live session reads.
  const seen = [];
  let sockConn = null;
  if (client) {
    const sockPath = path.join(dir, 'b.sock');
    for (let i = 0; i < 100 && !fs.existsSync(sockPath); i++) await sleep(5);
    sockConn = net.createConnection(sockPath);
    let buf = '';
    sockConn.on('data', (d) => { buf += d; let nl; while ((nl = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, nl); buf = buf.slice(nl + 1); try { seen.push(JSON.parse(l)); } catch { /* partial */ } } });
    sockConn.on('error', () => {});
    await new Promise((r) => sockConn.once('connect', r));
    if (sendUser) sockConn.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } })}\n`);
  }
  try {
    const until = Date.now() + 300 + frames.length * GAP_MS + 700;
    while (Date.now() < until) {
      try {
        const s = JSON.parse(fs.readFileSync(status, 'utf8'));
        const v = s.midTurn === true;
        if (!timeline.length || timeline[timeline.length - 1] !== v) timeline.push(v);
      } catch { /* mid-write / not yet */ }
      await sleep(5);
    }
    const last = JSON.parse(fs.readFileSync(status, 'utf8'));
    let env = null; try { env = JSON.parse(fs.readFileSync(envOut, 'utf8')); } catch { /* none */ }
    return { timeline, last, env, seen };
  } finally {
    try { sockConn?.destroy(); } catch { /* gone */ }
    try { process.kill(broker.pid, 'SIGKILL'); } catch { /* gone */ }
    await sleep(60);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
// A turn is honest when, once opened, it never reads closed until its end: no true→false→true.
const flaps = (tl) => tl.join(',').includes('true,false,true');
const fmt = (tl) => tl.map((v) => (v ? 'B' : '-')).join('');

async function run() {
  console.log(`host under test: ${path.relative(REPO, HOST)}`);

  console.log('\n[A] VERIFIER ATTACK (real frames) — mid-response server_error after a tool_use, turn continues to its result');
  const a = await drive(FX.midResponseToolError);
  check('no false not-busy window inside the live turn (never true→false→true)', !flaps(a.timeline), `timeline ${fmt(a.timeline)}`);
  check('turn closes at its end', a.last.midTurn === false, `midTurn=${a.last.midTurn}`);

  console.log('\n[A2] same, CLI without session-state events (older spawn / wrapper drops the env)');
  const a2 = await drive(noState(FX.midResponseToolError));
  check('no false not-busy window (result-only CLI)', !flaps(a2.timeline), `timeline ${fmt(a2.timeline)}`);
  check('turn closes at its result', a2.last.midTurn === false, `midTurn=${a2.last.midTurn}`);

  console.log('\n[B] TERMINAL auth error (real: expired OAuth, the live incident text) → result → idle');
  const b = await drive(FX.expiredOauthAuthError);
  check('auth-error turn does not pin busy', b.last.midTurn === false && b.last.midTurnSince == null, `midTurn=${b.last.midTurn} since=${b.last.midTurnSince}`);
  console.log('\n[B2] TERMINAL 429 rate-limit error (real), result-only CLI');
  const b2 = await drive(noState(FX.rateLimit429));
  check('rate-limit-error turn does not pin busy', b2.last.midTurn === false, `midTurn=${b2.last.midTurn}`);

  console.log('\n[C] SYNTHETIC ORDERING — auth error whose `result` never arrives, CLI then declares idle');
  const c = await drive(FX.expiredOauthAuthError.filter((m) => !isResult(m)));
  check('the CLI\'s own idle closes a turn whose result was lost', c.last.midTurn === false, `midTurn=${c.last.midTurn}`);
  console.log('\n[C2] SYNTHETIC ORDERING — rate-limit error, no result, idle');
  const c2 = await drive(FX.rateLimit429.filter((m) => !isResult(m)));
  check('idle closes the rate-limit turn without a result', c2.last.midTurn === false, `midTurn=${c2.last.midTurn}`);

  console.log('\n[D] SYNTHETIC ORDERING — non-activity frames AFTER the result (real rate_limit_event shape; SDK-typed auth_status / prompt_suggestion)');
  const first = noState(upTo(FX.okTurnWithRateLimitEvent, isResult));
  const rle = FX.okTurnWithRateLimitEvent.find((m) => m.type === 'rate_limit_event');
  const sid = rle.session_id;
  const d = await drive([...first, rle,
    { type: 'auth_status', isAuthenticating: false, output: [], error: 'OAuth session expired', uuid: 'u-auth', session_id: sid },
    { type: 'prompt_suggestion', suggestion: 'next?', uuid: 'u-ps', session_id: sid }]);
  check('a post-result non-activity frame cannot re-pin busy', d.last.midTurn === false, `midTurn=${d.last.midTurn} timeline ${fmt(d.timeline)}`);

  console.log('\n[E] NON-VACUITY — real init + real content frame, no result, no idle');
  const content = FX.okTurnWithRateLimitEvent.find((m) => m.type === 'assistant' && !m.error);
  const e = await drive([FX.okTurnWithRateLimitEvent.find((m) => m.subtype === 'init'), content]);
  check('a genuinely in-flight turn reads busy', e.last.midTurn === true, `midTurn=${e.last.midTurn}`);
  console.log('\n[E2] NON-VACUITY — the real mid-turn error frame with nothing after stays busy (it is not a turn end)');
  const errIdx = FX.midResponseToolError.findIndex((m) => m.error);
  const e2 = await drive(noState(FX.midResponseToolError.slice(0, errIdx + 1)));
  check('an API-error frame alone does not close the turn', e2.last.midTurn === true, `midTurn=${e2.last.midTurn}`);

  console.log('\n[F] a BACKGROUND-lane error frame never touches the foreground turn');
  const bgErr = { ...FX.expiredOauthAuthError.find((m) => m.error), parent_tool_use_id: 'toolu_bg_lane' };
  const f = await drive([FX.okTurnWithRateLimitEvent.find((m) => m.subtype === 'init'), content, bgErr]);
  check('sub-agent API error leaves the foreground busy', f.last.midTurn === true, `midTurn=${f.last.midTurn}`);

  // BUG-159 r10: a CLI turn opens on `system/init` itself (round 8 waited for the first activity frame after an unannounced init).
  check('the status names what opened the turn', e.last.midTurnOpenedBy === 'system/init', `midTurnOpenedBy=${e.last.midTurnOpenedBy}`);

  console.log('\n[H] SYNTHETIC ORDERING — an activity-typed frame straggling in AFTER result+idle (the live incident\'s unidentified re-opener, worst case)');
  const h = await drive([...FX.expiredOauthAuthError, content]);
  check('a frame after the CLI declared idle cannot re-pin busy', h.last.midTurn === false, `midTurn=${h.last.midTurn} timeline ${fmt(h.timeline)}`);

  console.log('\n[H2] NON-VACUITY of the idle gate (real frames) — a background bash wakes a NEW turn: idle → running → init → content');
  const bg = FX.backgroundBashThenWokenTurn;
  const wokenRunning = bg.findIndex((m, i) => i > bg.findIndex(isResult) && m.subtype === 'session_state_changed' && m.state === 'running');
  const wokenContent = bg.findIndex((m, i) => i > wokenRunning && m.type === 'assistant');
  const h2 = await drive(bg.slice(0, wokenContent + 1));
  check('the woken turn reads busy (running lifts the idle gate)', h2.last.midTurn === true, `midTurn=${h2.last.midTurn} timeline ${fmt(h2.timeline)}`);
  const h3 = await drive(bg);
  check('...and closes at its own result/idle', h3.last.midTurn === false, `midTurn=${h3.last.midTurn} timeline ${fmt(h3.timeline)}`);

  console.log('\n[G] the broker spawns the CLI with session-state events on');
  check('CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1 reaches the CLI', a.env?.emit === '1', `env=${JSON.stringify(a.env)}`);

  /*
   * BUG-159 round 8 — the broker is the turn OWNER and DECLARES each decision
   * in-band to its client; the live session's busy is that declaration.
   */
  const decls = (seen) => seen.filter((m) => m.type === 'system' && m.subtype === 'orchard_turn_state');
  console.log('\n[I] SYNTHETIC ORDERING — incident shape with an attached client: the idle close is DECLARED in-band, right after the idle frame');
  const i1 = await drive(FX.expiredOauthAuthError.filter((m) => !isResult(m)), { client: true, sendUser: true });
  const ds = decls(i1.seen);
  check('a current-state declaration on attach', ds[0]?.cause === 'attach' && ds[0]?.midTurn === false, JSON.stringify(ds[0]));
  check('the client\'s input is acknowledged and opens the turn', ds.some((d) => d.cause === 'input' && d.inputSeq === 1 && d.midTurn === true), JSON.stringify(ds.map((d) => [d.cause, d.midTurn, d.inputSeq])));
  const idleIdx = i1.seen.findIndex((m) => m.type === 'system' && m.subtype === 'session_state_changed' && m.state === 'idle');
  const after = i1.seen[idleIdx + 1];
  check('the idle frame is followed by a close declaration (closedBy idle)', after?.subtype === 'orchard_turn_state' && after.midTurn === false && after.closedBy === 'idle', JSON.stringify(after));
  check('the last declaration the client holds says NOT mid-turn', ds[ds.length - 1]?.midTurn === false, JSON.stringify(ds[ds.length - 1]));

  console.log('\n[I2] real frames, mid-response error then more streaming: the client is never told the turn closed before its result');
  const i2 = await drive(FX.midResponseToolError, { client: true, sendUser: true });
  const resIdx = i2.seen.findIndex(isResult);
  const prematureClose = i2.seen.slice(0, resIdx).some((m) => m.subtype === 'orchard_turn_state' && m.midTurn === false && m.cause !== 'attach');
  check('no close declaration before the result', resIdx > 0 && !prematureClose, `result at ${resIdx}; declarations ${JSON.stringify(decls(i2.seen).map((d) => [d.cause, d.midTurn]))}`);
  check('the result is followed by a close declaration (closedBy result)', i2.seen[resIdx + 1]?.subtype === 'orchard_turn_state' && i2.seen[resIdx + 1]?.closedBy === 'result', JSON.stringify(i2.seen[resIdx + 1]));

  /*
   * BUG-159 round 8 — REAL input races (real CLI 2.1.281 stdout interleaved with the
   * stdin lines written to it): the owner's rule run over them directly.
   */
  const { createTurnTracker } = await import(path.join(REPO, 'src', 'server', 'turn-state.mjs'));
  const RACES = JSON.parse(fs.readFileSync(b159Fixture('input-races'), 'utf8'));
  // BUG-159 r11: these REAL captures were written WITHOUT a top-level uuid, so the
  // CLI echoed nothing (no lifecycle, id-less results). Every input of ours now
  // carries a uuid (the chokepoint), so the owner's rule is run with NAMED inputs
  // over frames that do not echo them (a producer read as non-correlating); the
  // same frames with ANONYMOUS inputs must hold busy until QUIET ([R0] below).
  const replay = (seq, { anon = false, tick = null } = {}) => {
    const clock = { t: 1_000_000 };
    const t = createTurnTracker({}, { now: () => clock.t, quietMs: 90_000 }); const tl = []; const closes = [];
    let n = 0;
    for (const e of seq) {
      const c = e.stdin ? t.noteInput({ uuid: anon ? null : `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` }) : t.observe(e.frame);
      if (c?.closed && (c.changed || c.cause === 'result')) closes.push(c.cause);
      const v = t.state.midTurn; if (tl[tl.length - 1] !== v) tl.push(v);
    }
    const last = t.state.midTurn;
    let quiet = null;
    if (tick) { clock.t += tick - 1; const early = t.tick(); clock.t += 1; quiet = { early: t.state.midTurn && !early, c: early ?? t.tick() }; }
    return { tl: fmt(tl), closes, last, quiet, t };
  };
  console.log('\n[R0] r11: the same REAL no-uuid captures with ANONYMOUS inputs — never settled by inference; QUIET closes them');
  for (const k of ['slash', 'rapid', 'interject']) {
    const r = replay(RACES[k], { anon: true, tick: 90_000 });
    check(`[${k}] anonymous inputs hold busy to the end of the capture, and QUIET closes them at the window, not before`, r.tl === 'B' && r.last === true && r.quiet?.early === true && r.t.state.midTurn === false && r.t.state.closedBy === 'quiet', `timeline ${r.tl} closedBy ${r.t.state.closedBy}`);
  }
  console.log('\n[R1] REAL: a slash command sent while idle (/cost) — running, init, result, idle');
  const r1 = replay(RACES.slash);
  check('opens on the input and closes at its result', r1.tl === 'B-', `timeline ${r1.tl} closes ${JSON.stringify(r1.closes)}`);
  console.log('\n[R2] REAL: the next message written the instant the result was read — the CLI emits the OLD turn\'s idle AFTER that input');
  const r2 = replay(RACES.rapid);
  const idleAfterInput = (() => { let sawSecond = 0; for (const e of RACES.rapid) { if (e.stdin) sawSecond++; else if (sawSecond === 2 && e.frame.subtype === 'session_state_changed') return e.frame.state; } return null; })();
  check('precondition: the real CLI emitted the previous turn\'s idle after the new input', idleAfterInput === 'idle', `first state frame after input 2: ${idleAfterInput}`);
  check('the stale idle does not close the new turn (it closes on its own result)', r2.tl === 'B-B-' && JSON.stringify(r2.closes) === '["result","result"]', `timeline ${r2.tl} closes ${JSON.stringify(r2.closes)}`);
  console.log('\n[R3] REAL: an interject while a turn streams — the CLI runs it as a second turn (init, no running/idle between)');
  const r3 = replay(RACES.interject);
  // BUG-159 r9: the interjected input is still unanswered when turn 1's result lands, so that result is
  // PARTIAL and the turn the user waits on stays open until the interject's own result — round 8 closed at
  // the first result and re-opened at the second init (a false not-busy window between, now removed).
  check('one continuous busy period; it closes only at the interject\'s own result', r3.tl === 'B-' && JSON.stringify(r3.closes) === '["result"]' && r3.last === false, `timeline ${r3.tl} closes ${JSON.stringify(r3.closes)}`);

  console.log('\n[L] the LIVE busy layer (real server + session + SDK; survival and direct) — scripts/verify-bug159-bridge-turn-end.mjs');
  if (process.env.B159_SKIP_LIVE === '1') console.log('  (skipped: B159_SKIP_LIVE=1)');
  else {
    const r = spawnSync(process.execPath, [path.join(HERE, 'verify-bug159-bridge-turn-end.mjs')], { encoding: 'utf8', timeout: 560_000 });
    const tail = String(r.stdout || '').trim().split('\n').filter((l) => /passed, \d+ failed|^FAILED/.test(l)).join(' | ');
    check('live-layer suite passes (/api/health busy, turn-end, send gate)', r.status === 0, tail || String(r.stderr || '').slice(-300));
  }
}

run().then(() => {
  console.log(failures === 0 ? '\nALL PASS' : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}).catch((e) => { console.error(e); process.exit(2); });
