#!/usr/bin/env node
/**
 * FEAT-217 r8 — with survival OFF (CLAUDE_STATION_SURVIVE=0, the operator kill-switch)
 * a DIRECT Claude session's CLI must still land in agents.slice.
 *
 *   node scripts/verify-feat-217-survive0.mjs
 *
 * IV mx1fjj4o (run 428c678b) found it REACHABLE: survival off left the SDK's own
 * in-cgroup spawn, so the CLI was a plain child of the Orchard server, outside the
 * memory cap. The fix hands the SDK a scope-only spawn from the shared chokepoint
 * (agent-bridge.ts, `agentSpawnArgs`).
 *
 * REAL: server (src/server/index.ts), WS start, AgentSession, ClaudeRuntime + SDK,
 * the spawn seam, systemd-run. SCRIPTED: only the model process — a fake `claude`
 * (CLAUDE_STATION_CLAUDE_BIN) that records /proc/self/cgroup and answers one turn,
 * so the stdio through the scope wrapper is proven too (the turn must end).
 *
 * Legs:
 *   S0   SURVIVE=0                      → CLI cgroup under agents.slice; turn ends.
 *   OPT  SURVIVE=0 + slice opt-out ('') → plain spawn (documented opt-out), turn ends.
 *   ON   survival on (default)          → CLI under agents.slice (regression guard).
 * Must-FAIL: S0 fails on the pre-r8 agent-bridge (recorded in the FEAT-217 log).
 *
 * SAFETY: free ports, scratch data/store/cwd; kills only the servers it spawned, by
 * pid; a survival host it created is stopped through the server's own DELETE.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import WebSocket from 'ws';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENTRY = path.join(ROOT, 'src', 'server', 'index.ts');
const SLICE = 'agents.slice';
let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}\n        observed: ${typeof observed === 'string' ? observed : JSON.stringify(observed)}`);
  ok ? pass++ : (fail++, failures.push(name));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function freePort() {
  const net = await import('node:net');
  return new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'feat217-s0-'));
const FAKE = path.join(TMP, 'fake-claude.mjs');
fs.writeFileSync(FAKE, `
import * as fs from 'node:fs';
import * as readline from 'node:readline';
try { fs.writeFileSync(process.env.F217_CG_OUT, fs.readFileSync('/proc/self/cgroup', 'utf8')); } catch {}
const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const rl = readline.createInterface({ input: process.stdin });
let started = false;
rl.on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.type === 'control_request') { say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } }); return; }
  if (m.type !== 'user' || started) return;
  started = true;
  say({ type: 'system', subtype: 'init', session_id: 'fakesdk-' + process.pid, cwd: process.cwd(), model: 'haiku', tools: [], slash_commands: [] });
  say({ type: 'assistant', message: { model: 'claude-haiku-4-5', content: [ { type: 'text', text: 'S0-OK' } ] } });
  say({ type: 'result', subtype: 'success', total_cost_usd: 0 });
});
process.stdin.resume();
`);

const servers = new Set();
async function leg(label, extraEnv) {
  const dir = fs.mkdtempSync(path.join(TMP, `${label}-`));
  const data = path.join(dir, 'data'); const store = path.join(dir, 'store'); const work = path.join(dir, 'work');
  for (const d of [data, store, work]) fs.mkdirSync(d, { recursive: true });
  const cgOut = path.join(dir, 'cgroup.txt');
  const port = await freePort();
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', CLAUDE_STATION_DATA: data, CLAUDE_PROJECTS_DIR: store,
    CLAUDE_STATION_CLAUDE_BIN: FAKE, CLAUDE_STATION_MCP_READY_TIMEOUT_MS: '0', F217_CG_OUT: cgOut };
  delete env.CLAUDE_STATION_SURVIVE; delete env.CLAUDE_STATION_AGENT_SLICE;
  Object.assign(env, extraEnv);
  const srv = spawn(process.execPath, [ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.add(srv);
  // The server's own cgroup. A lane running this suite may itself sit in agents.slice,
  // so "under agents.slice" alone cannot tell an escaped plain child (which inherits the
  // server's cgroup) from a contained one: the CLI must be in a scope of its OWN.
  await sleep(300);
  let srvCg = ''; try { srvCg = fs.readFileSync(`/proc/${srv.pid}/cgroup`, 'utf8').trim(); } catch {}
  let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  let healthy = false;
  for (let i = 0; i < 160 && !healthy; i++) { try { await fetch(`http://127.0.0.1:${port}/api/health`); healthy = true; } catch { await sleep(250); } }
  if (!healthy) { check(`${label}: server healthy`, false, log.slice(-400)); return null; }
  const reg = await (await fetch(`http://127.0.0.1:${port}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hostPath: work, name: `f217-${label}`, isolation: 'direct' }) })).json();
  // FEAT-151: a fresh server refuses host starts until its boot runtime check completes
  // (code runtime-check-pending) — retry only that refusal, on a fresh socket.
  let events = [], ws = null;
  for (let i = 0; i < 60; i++) {
    events = [];
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const evs = events;
    ws.on('message', (raw) => { try { evs.push(JSON.parse(String(raw))); } catch {} });
    ws.on('error', () => {});
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ type: 'start', projectId: reg.project.id, overrides: { model: 'haiku' }, prompt: 'hi' }));
    const t1 = Date.now(); let settled = null;
    while (Date.now() - t1 < 10_000 && !(settled = events.find((e) => (e.t === 'ack' && e.of === 'start') || e.t === 'error'))) await sleep(100);
    if (settled?.t === 'error' && settled.code === 'runtime-check-pending') { try { ws.close(); } catch {} await sleep(1000); continue; }
    break;
  }
  const t0 = Date.now(); let ended = null;
  while (Date.now() - t0 < 45_000 && !(ended = events.find((e) => e.t === 'turn-end'))) await sleep(150);
  const ack = events.find((e) => e.t === 'ack' && e.of === 'start');
  const cg = fs.existsSync(cgOut) ? fs.readFileSync(cgOut, 'utf8').trim() : '<no cgroup file: the CLI never ran>';
  const text = events.filter((e) => e.t === 'text' || e.t === 'assistant').map((e) => JSON.stringify(e)).join(' ');
  // Stop the session (and a survival host, if any) through the server, then the server by pid.
  if (ack?.stationSessionId) { try { await fetch(`http://127.0.0.1:${port}/api/sessions/${ack.stationSessionId}`, { method: 'DELETE' }); } catch {} }
  try { ws.close(); } catch {}
  await sleep(500);
  try { srv.kill('SIGTERM'); } catch {}
  await sleep(800);
  if (process.env.F217_DEBUG) console.log(JSON.stringify(events).slice(0, 1500), log.slice(-1500));
  return { cg, srvCg, ended: !!ended, sawText: /S0-OK/.test(text), log };
}

async function main() {
  console.log('S0 — survival OFF: the direct Claude CLI joins agents.slice\n');
  const s0 = await leg('s0', { CLAUDE_STATION_SURVIVE: '0' });
  if (s0) {
    check('S0: CLI /proc/self/cgroup is under agents.slice', s0.cg.includes(`/${SLICE}/`), s0.cg.replace(/\n/g, ' '));
    check('S0: CLI is in its OWN scope, not the server\'s cgroup (no plain-child escape)', !!s0.srvCg && s0.cg !== s0.srvCg && /\.scope$/.test(s0.cg), `cli=${s0.cg} server=${s0.srvCg}`);
    check('S0: the turn ends through the scope wrapper (stdio intact)', s0.ended, `turn-end=${s0.ended} text=${s0.sawText}`);
  }
  if (process.env.F217_ONLY_S0) return;
  console.log('\nOPT — survival OFF + documented slice opt-out: plain spawn, still works\n');
  const opt = await leg('opt', { CLAUDE_STATION_SURVIVE: '0', CLAUDE_STATION_AGENT_SLICE: '' });
  if (opt) {
    check('OPT: CLI shares the server\'s cgroup (opt-out honoured: plain spawn, no scope)', !!opt.srvCg && opt.cg === opt.srvCg, `cli=${opt.cg} server=${opt.srvCg}`);
    check('OPT: the turn ends', opt.ended, `turn-end=${opt.ended}`);
  }
  console.log('\nON — survival on (default): unchanged, CLI under agents.slice\n');
  if (process.env.F217_ONLY_S0) return;
  const on = await leg('on', {});
  if (on) {
    check('ON: CLI /proc/self/cgroup is under agents.slice', on.cg.includes(`/${SLICE}/`), on.cg.replace(/\n/g, ' '));
    check('ON: CLI is in its own scope, not the server\'s cgroup', !!on.srvCg && on.cg !== on.srvCg, `cli=${on.cg} server=${on.srvCg}`);
    check('ON: the turn ends', on.ended, `turn-end=${on.ended}`);
  }
}

try { await main(); }
catch (e) { check('suite ran without throwing', false, String(e?.stack ?? e).slice(0, 400)); }
finally {
  for (const s of servers) { try { if (s.exitCode === null) s.kill('SIGKILL'); } catch {} }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}
console.log(`\n${fail ? 'FAIL' : 'PASS'} ${pass}/${pass + fail}${failures.length ? '\n  failed: ' + failures.join('; ') : ''}`);
process.exit(fail ? 1 : 0);
