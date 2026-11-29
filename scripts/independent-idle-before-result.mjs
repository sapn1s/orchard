#!/usr/bin/env node
// BUG-159 round-8 verify (openai run 01a1cb7d, adversarial run 8f0a1a8b406f) — RECREATED by the round-9 lane from the
// verifier transcript: the verifier's exact four textual edits applied to verify-bug159-bridge-turn-end.mjs.
// newturn: turn 1's result is held back until AFTER its idle (+700 ms); the next message is sent at turn-end;
// turn 2 waits 1.5 s more. SYNTHETIC ORDERING (the real CLI 2.1.281 never emits idle before result — see the ticket).
/**
 * BUG-159 round 8 — the LIVE busy layer. The turn-end fact the UI and the send
 * gate act on is `AgentSession.busy` (surfaced as /api/health sessions[].busy,
 * the `turn-end` event, and the send ack's `queued`). This suite asserts THERE,
 * not at the broker's status file.
 *
 *   node scripts/verify-bug159-bridge-turn-end.mjs            (both modes)
 *   B159_MODES=survival node scripts/verify-bug159-bridge-turn-end.mjs
 *   B159_ONLY=incident,midturn node scripts/verify-bug159-bridge-turn-end.mjs
 *
 * REAL CODE PATH: a real server (src/server/index.ts) on a free port with an
 * isolated CLAUDE_STATION_DATA (scripts/lib/station-boot.mjs), a real
 * AgentSession + ClaudeRuntime + SDK, and — in `survival` mode — the real
 * session-host broker under `systemd-run --user`. Only the model process is a
 * scripted fake (CLAUDE_STATION_CLAUDE_BIN). Modes: `survival` (brokered) and
 * `direct` (CLAUDE_STATION_SURVIVE=0, no broker).
 *
 * FRAMES: verbatim real CLI 2.1.281 stdout (scripts/fixtures/bug-159/
 * real-cli-2.1.281-frames.json). Scenarios that DROP or REORDER real frames are
 * labelled SYNTHETIC ORDERING.
 *
 * Scenarios:
 *   incident  SYNTHETIC ORDERING — the live incident's shape: running, init,
 *             api_retry, the real expired-OAuth error frame, NO result, idle.
 *             busy must clear, a turn-end must reach the client, and a follow-up
 *             send must open a FRESH turn (ack queued:false — the send gate
 *             reads not-busy), which then runs and ends normally.
 *   control   the same real frames WITH their result → busy clears (control).
 *   midturn   real: a mid-response server_error after a tool_use, then more
 *             streaming, then result. Polled every ~10 ms: busy never reads
 *             false between the send ack and the turn-end (no false window).
 *   bgframes  SYNTHETIC ORDERING — a background sub-agent's frames (incl. an
 *             API-error frame) carrying parent_tool_use_id, both INSIDE a live
 *             turn (must not close it) and AFTER the turn (must not open one).
 *   newturn   SYNTHETIC ORDERING — the next message is sent the instant the
 *             turn-end arrives, while the previous turn's `idle` is still in
 *             flight (delayed 700 ms). The stale idle must not close the new turn.
 *
 * SAFETY: free ephemeral ports, scratch data/store/cwd under the OS tmp, every
 * process we spawned killed BY PID. :4317 and the live service never touched.
 */
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as net from 'node:net';
import WebSocket from 'ws';
import { isolatedServerEnv } from './lib/station-boot.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENTRY = path.join(ROOT, 'src', 'server', 'index.ts');
const FX = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'fixtures', 'bug-159', 'real-cli-2.1.281-frames.json'), 'utf8'));
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'b159r8-work-'));
const FAKE = path.join(WORK, 'fake-claude.mjs');
const DEBUG = !!process.env.B159_DEBUG;

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${observed !== undefined ? `\n        observed: ${typeof observed === 'string' ? observed : JSON.stringify(observed)}` : ''}`);
  if (ok) pass++; else { fail++; failures.push(name); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function freePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}

/* ------------------------------ frame scripts ------------------------------ */
const isRes = (m) => m.type === 'result';
const isIdle = (m) => m.type === 'system' && m.subtype === 'session_state_changed' && m.state === 'idle';
const okFirst = FX.okTurnWithRateLimitEvent.slice(0, FX.okTurnWithRateLimitEvent.findIndex(isIdle) + 1);
const okContent = FX.okTurnWithRateLimitEvent.find((m) => m.type === 'assistant' && !m.error);
const authErr = FX.expiredOauthAuthError.find((m) => m.error);
const bg = (m) => ({ ...m, parent_tool_use_id: 'toolu_bg_lane_b159' });
const bgUser = { type: 'user', parent_tool_use_id: 'toolu_bg_lane_b159', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_inner', content: 'ok' }] }, session_id: okContent.session_id };

/** Per scenario: the frames played for the Nth user message (0-based). `{ sleep }` steps pause. */
const SCRIPTS = {
  incident: [FX.expiredOauthAuthError.filter((m) => !isRes(m)), okFirst],
  control: [FX.expiredOauthAuthError],
  midturn: [FX.midResponseToolError],
  bgframes: [
    // inside a live turn: bg content + a bg API-error frame between real foreground frames
    (() => { const t = okFirst.slice(); const i = t.indexOf(okContent); return [...t.slice(0, i + 1), bg(okContent), bgUser, bg(authErr), { sleep: 400 }, ...t.slice(i + 1)]; })(),
  ],
  newturn: [
    // first turn: its idle is held back 700 ms after the result
    (() => { const t = okFirst.slice(); const r = t.findIndex(isRes); return [...t.slice(0, r), ...t.slice(r + 1), { sleep: 700 }, t[r]]; })(),
    // second turn: waits until the stale idle above has gone out, then a normal turn
    [{ waitStaleIdle: true }, { sleep: 1500 }, ...okFirst],
  ],
};
// After the scenario's first turn the bgframes fake also emits lane frames with no turn open.
const AFTER = { bgframes: [{ sleep: 500 }, bg(okContent), bgUser, bg(authErr), { type: 'system', subtype: 'task_progress', task_id: 'tbg', description: 'x', session_id: okContent.session_id }] };

fs.writeFileSync(FAKE, `
import * as readline from 'node:readline';
const SCRIPTS = ${JSON.stringify(SCRIPTS)};
const AFTER = ${JSON.stringify(AFTER)};
const S = process.env.B159_SCENARIO;
const GAP = Number(process.env.B159_GAP_MS || '120');
const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rl = readline.createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
let n = 0, staleIdleOut = false, chain = Promise.resolve();
async function play(steps, idx) {
  for (const st of steps) {
    if (st.sleep) { await sleep(st.sleep); continue; }
    if (st.waitStaleIdle) { while (!staleIdleOut) await sleep(20); await sleep(50); continue; }
    say(st);
    if (idx === 0 && st.type === 'system' && st.subtype === 'session_state_changed' && st.state === 'idle') staleIdleOut = true;
    await sleep(GAP);
  }
  if (idx === 0 && AFTER[S]) await play(AFTER[S], -1);
}
rl.on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.type === 'control_request') { say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); return; }
  if (m.type !== 'user') return;
  const idx = n++;
  const steps = (SCRIPTS[S] || [])[idx];
  if (!steps) return;
  // newturn: the second message must run CONCURRENTLY with turn one's held idle.
  if (S === 'newturn') { void play(steps, idx); return; }
  chain = chain.then(() => play(steps, idx));
});
setInterval(() => {}, 1 << 30);
`);

/* --------------------------------- harness -------------------------------- */
const procs = new Set();
const dirs = [WORK];
function bootServer(mode, scenario) {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), `b159r8-data-${mode}-`));
  const STORE = fs.mkdtempSync(path.join(os.tmpdir(), `b159r8-store-${mode}-`));
  dirs.push(DATA, STORE);
  return { DATA, STORE, start: async () => {
    const port = await freePort();
    const env = isolatedServerEnv({
      PORT: String(port), HOST: '127.0.0.1', CLAUDE_STATION_DATA: DATA, CLAUDE_PROJECTS_DIR: STORE,
      CLAUDE_STATION_CLAUDE_BIN: FAKE, CLAUDE_STATION_MCP_READY_TIMEOUT_MS: '0', B159_SCENARIO: scenario,
      ...(mode === 'direct' ? { CLAUDE_STATION_SURVIVE: '0' } : {}),
    });
    const s = spawn(process.execPath, [ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    s.stdout.on('data', (d) => { if (DEBUG) process.stderr.write(`  [srv] ${d}`); });
    s.stderr.on('data', (d) => { if (DEBUG) process.stderr.write(`  [srv!] ${d}`); });
    procs.add(s);
    for (let i = 0; i < 240; i++) { try { await fetch(`http://127.0.0.1:${port}/api/health`); return { port, server: s, DATA }; } catch { await sleep(250); } }
    throw new Error('server never healthy');
  } };
}
function openWs(port) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); const events = [];
    ws.on('message', (raw) => { try { const e = JSON.parse(String(raw)); e._at = Date.now(); events.push(e); } catch {} });
    ws.once('open', () => res({ ws, events, send: (o) => ws.send(JSON.stringify(o)) }));
    ws.once('error', rej); ws.on('error', () => {});
  });
}
const waitEv = async (events, pred, ms = 30_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const h = events.find(pred); if (h) return h; await sleep(15); } return null; };
async function health(port, stationId) {
  const h = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  const s = (h?.sessions ?? []).find((x) => x.stationSessionId === stationId);
  return s ?? null;
}
async function register(port, cwd) {
  const r = await (await fetch(`http://127.0.0.1:${port}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hostPath: cwd, name: `b159r8-${path.basename(cwd)}`, isolation: 'direct' }) })).json();
  if (!r.project?.id) throw new Error('register failed ' + JSON.stringify(r));
  return r.project.id;
}
/** Poll /api/health busy until `stop()` is true; returns the compressed B/- timeline. */
async function pollBusy(port, stationId, stop, everyMs = 10) {
  const tl = [];
  firstIdleAt = null;
  while (!stop()) {
    try {
      const s = await health(port, stationId); const v = s ? (s.busy ? 'B' : '-') : 'x';
      if (v === '-' && firstIdleAt == null) firstIdleAt = Date.now();
      if (tl[tl.length - 1] !== v) tl.push(v);
    } catch { /* transient */ }
    await sleep(everyMs);
  }
  return tl.join('');
}
/** When the last pollBusy first read not-busy (ms epoch), or null. */
let firstIdleAt = null;
async function settleBusy(port, stationId, want, ms = 8000) {
  const t0 = Date.now(); let s = null;
  while (Date.now() - t0 < ms) { s = await health(port, stationId); if (s && s.busy === want) return s; await sleep(50); }
  return s;
}
function brokerPids(DATA) {
  const dir = path.join(DATA, 'session-hosts'); const out = [];
  try { for (const f of fs.readdirSync(dir)) { if (!f.endsWith('.json') || f.endsWith('.ctl.json')) continue; try { const h = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); out.push(h.hostPid, h.claudePid); } catch {} } } catch {}
  return out.filter((p) => Number.isInteger(p));
}

async function scenario(mode, name) {
  const b = bootServer(mode, name);
  const { port, server, DATA } = await b.start();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), `b159r8-cwd-${name}-`)); dirs.push(cwd);
  const pid = await register(port, cwd);
  let c = null, ack = null;
  // The boot-time runtime check refuses starts until it completes; retry like verify-bug-217.
  for (let i = 0; i < 60 && !ack; i++) {
    c = await openWs(port);
    c.send({ type: 'start', projectId: pid, overrides: { model: 'haiku', permissionMode: 'bypassPermissions' }, prompt: 'go' });
    const e = await waitEv(c.events, (x) => (x.t === 'error' && !x.advisory) || (x.t === 'ack' && x.of === 'start'));
    if (e?.code === 'runtime-check-pending') { try { c.ws.close(); } catch {} await sleep(1000); continue; }
    ack = e?.t === 'ack' ? e : null;
    break;
  }
  try {
    if (!ack) throw new Error('no start ack: ' + JSON.stringify(c.events.slice(-4)).slice(0, 900));
    const sid = ack.stationSessionId;
    const turnEnds = () => c.events.filter((e) => e.t === 'turn-end').length;
    const tag = `[${mode}/${name}]`;

    if (name === 'incident' || name === 'control') {
      const s = await settleBusy(port, sid, false, 10_000);
      check(`${tag} /api/health busy clears after the turn${name === 'incident' ? ' that ended with an error frame, NO result, then idle' : ''}`, s?.busy === false, { busy: s?.busy, state: s?.state, brokerMidTurn: s?.broker?.midTurn ?? null });
      check(`${tag} the client is told the turn ended (a turn-end event)`, turnEnds() >= 1, `turn-end events: ${turnEnds()}`);
      if (name === 'incident') {
        await sleep(300);
        const before = c.events.length;
        c.send({ type: 'send', prompt: 'are you there?', sendId: 'b159-s2' });
        const sAck = await waitEv(c.events, (e) => e.t === 'ack' && e.of === 'send' && e.sendId === 'b159-s2', 10_000);
        check(`${tag} send gate reads not-busy: the follow-up opens a FRESH turn (ack queued:false)`, sAck?.queued === false, sAck ?? 'no ack');
        const ended2 = await waitEv(c.events, (e) => e.t === 'turn-end' && c.events.indexOf(e) >= before, 15_000);
        const s2 = await settleBusy(port, sid, false, 8000);
        check(`${tag} the follow-up turn runs and ends normally`, !!ended2 && s2?.busy === false, { turnEnd: !!ended2, busy: s2?.busy });
      }
      return;
    }

    if (name === 'midturn' || name === 'bgframes') {
      // the start ack is the send ack for turn one: poll from here until the turn-end lands
      // Poll until the turn's OWN result-borne turn-end (or a hard bound): a premature
      // close would show as a '-' in the timeline before it, or as an extra turn-end.
      const realEnd = () => c.events.some((e) => e.t === 'turn-end' && e.subtype === 'success') || c.events.some((e) => e.t === 'session-closed');
      const t0 = Date.now();
      const tl = await pollBusy(port, sid, () => realEnd() || Date.now() - t0 > 20_000);
      const s = await settleBusy(port, sid, false, 8000);
      await sleep(1500);
      const ends = c.events.filter((e) => e.t === 'turn-end').map((e) => e.subtype);
      const endAt = c.events.find((e) => e.t === 'turn-end' && e.subtype === 'success')?._at ?? Infinity;
      const early = firstIdleAt != null ? endAt - firstIdleAt : 0;
      check(`${tag} no false not-busy window inside the live turn (busy polled from start to the turn's own result)`, (tl === 'B' || tl === 'B-') && early < 150, `timeline ${tl}; first not-busy read ${firstIdleAt == null ? 'never' : `${early} ms before the result's turn-end`}`);
      check(`${tag} the turn ends: busy clears`, s?.busy === false, { busy: s?.busy });
      check(`${tag} exactly one turn-end for one turn, borne by its result`, ends.length === 1 && ends[0] === 'success', `turn-end subtypes: ${JSON.stringify(ends)}`);
      if (name === 'bgframes') {
        const tlAfter = await pollBusy(port, sid, (() => { const t0 = Date.now(); return () => Date.now() - t0 > 2500; })(), 10);
        check(`${tag} background sub-agent frames after the turn never re-open it`, !tlAfter.includes('B'), `timeline after turn ${tlAfter}`);
        check(`${tag} ...and produce no extra turn-end`, turnEnds() === 1, `turn-end events: ${turnEnds()}`);
      }
      return;
    }

    if (name === 'newturn') {
      const first = await waitEv(c.events, (e) => e.t === 'turn-end', 15_000);
      if (!first) throw new Error('turn one never ended');
      c.send({ type: 'send', prompt: 'next', sendId: 'b159-nt' }); // the instant turn one ends
      const sAck = await waitEv(c.events, (e) => e.t === 'ack' && e.of === 'send' && e.sendId === 'b159-nt', 10_000);
      // ROUND-9 HARNESS EDIT (labelled): the verifier sampled `during` 100 ms after pollBusy saw a 2nd turn-end —
      // on round 8 that 2nd turn-end WAS the stale close, but once fixed it is turn 2's real end, so the sample
      // landed after the turn and read not-busy correctly. Sample instead where the claim lives: ~200 ms after
      // turn 1's late result (written 700 ms after its idle) and well before turn 2's frames (held 1.5 s more).
      await sleep(900); const during = await health(port, sid); check(tag + ' second turn remains busy while its own CLI response is still delayed', during?.busy === true, {busy:during?.busy, ends:c.events.filter(e=>e.t==='turn-end').map(e=>({subtype:e.subtype,at:e._at}))});
      const tl = await pollBusy(port, sid, () => turnEnds() >= 2, 10);
      const s = await settleBusy(port, sid, false, 8000);
      check(`${tag} the next message sent at turn-end is taken as a fresh turn`, sAck?.delivered === true, sAck ?? 'no ack');
      const second = c.events.filter((e) => e.t === 'turn-end')[1];
      check(`${tag} the previous turn's late idle does not close the new turn (it ends on its OWN result, busy throughout)`, tl.startsWith('B') && !/B-+B/.test(tl) && second?.subtype === 'success', `timeline from send to its turn-end ${tl}; second turn-end subtype=${second?.subtype}`);
      await sleep(4000);
      check(`${tag} ...exactly two turn-ends for two turns`, turnEnds() === 2, `turn-end events: ${turnEnds()}`);
      check(`${tag} the new turn ends: busy clears`, s?.busy === false, { busy: s?.busy });
      return;
    }
  } finally {
    try { c.ws.close(); } catch {}
    try { process.kill(server.pid, 'SIGTERM'); } catch {}
    await sleep(800);
    try { process.kill(server.pid, 'SIGKILL'); } catch {}
    for (const p of brokerPids(DATA)) if (pidAlive(p)) { try { process.kill(p, 'SIGKILL'); } catch {} }
    procs.delete(server);
  }
}

async function main() {
  const modes = (process.env.B159_MODES || 'survival,direct').split(',');
  const only = process.env.B159_ONLY ? process.env.B159_ONLY.split(',') : null;
  if (modes.includes('survival') && spawnSync('systemd-run', ['--version'], { encoding: 'utf8' }).status !== 0) {
    console.error('FATAL: survival mode needs systemd-run --user'); process.exitCode = 2; return;
  }
  for (const mode of modes) {
    for (const name of ['incident', 'control', 'midturn', 'bgframes', 'newturn']) {
      if (only && !only.includes(name)) continue;
      console.log(`\n=== ${mode} / ${name} ===`);
      try { await scenario(mode, name); } catch (e) { check(`[${mode}/${name}] scenario ran`, false, String(e?.message ?? e)); }
    }
  }
}

main().catch((e) => { console.error(e); fail++; }).finally(async () => {
  for (const s of procs) { try { process.kill(s.pid, 'SIGKILL'); } catch {} }
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  console.log(`\n${pass} passed, ${fail} failed${fail ? `\nFAILED: ${failures.join(' | ')}` : '\nALL PASS'}`);
  process.exit(fail ? 1 : 0);
});
