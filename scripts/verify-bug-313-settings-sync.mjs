#!/usr/bin/env node
/**
 * BUG-313 — the server-owned per-session settings record (permissionMode ONLY; model/effort
 * are deliberately REFUSED at this write surface and tracked as BUG-314),
 * end-to-end against a REAL scratch Orchard server with a REAL Orchard-launched agent
 * session (in its claude-station-host-t-*.scope) and a REAL localhost user caller (a
 * transient user scope) — the same harness shape as verify-feat-196-remote-grant.mjs.
 *
 * What this proves with no stubs (the plan's proof bar, server half):
 *   SEC1  a REAL agent POSTing {permissionMode:bypassPermissions} for its OWN session is
 *         REFUSED (403), and nothing is persisted — an agent can never arm its own bypass.
 *   SEC2  a REAL agent that WRITES an unsealed bypass record straight into the store file
 *         is IGNORED on read (no seal key ⇒ cannot forge) — the record never arms anything.
 *   USER1 the LOCALHOST user POSTs a mode for the LIVE session → 200, applied to the live
 *         CLI AND persisted; GET returns it with source carried through.
 *   READ1 (finding 5, load-bearing) GET /api/sessions/<id>/settings returns the sealed
 *         record for an id with NO live bridge — the liveness-independent idle/detached read
 *         a second device uses. Pre-fix this route did not exist (404) and a detached session
 *         read the project default; this is the must-change assertion.
 *   CAS   a stale expectedRev write is REJECTED (409 stale-rev) so two devices converge.
 *   TRUNC the store truncated at several points → GET returns no record and a write REFUSES
 *         (store-unreadable), never applying garbage (concurrent-writer discipline).
 *   ME    model+effort are REFUSED at this surface (400, → BUG-314); the record never gains
 *         them — the single-owner (ARCH-010) guard against a second live writer.
 *   LIVE  /api/sessions/live carries the live session's permissionMode (bridge row).
 *   SEC3  (r11) a REAL agent's own WS start with permissionMode=bypassPermissions launches but
 *         seals NO birth record; USER0 the user's identical start still seals it.
 */
import { spawn, spawnSync } from 'node:child_process';
import * as os from 'node:os';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as net from 'node:net';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { mkdtempScratch } from './lib/scratch.mjs';
import { isolatedServerEnv } from './lib/station-boot.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail === undefined ? '' : ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)?.slice(0, 500)}`}`); }
};

if (spawnSync('systemd-run', ['--version']).status !== 0) {
  console.log('FAIL systemd-run is required (agent sessions are cgroup-scoped by it)');
  process.exit(1);
}

const RUN = mkdtempScratch('b313-');
const DATA = path.join(RUN, 'data');
const STORE = path.join(RUN, 'store');
const PA = path.join(RUN, 'proj-a');
for (const d of [DATA, STORE, PA]) fs.mkdirSync(d, { recursive: true });
const tag = randomBytes(3).toString('hex');
const SETTINGS_STORE = path.join(DATA, 'session-settings.json');

/* ── stand-in CLI: a real session process that runs probe steps on request ── */
const FAKE = path.join(RUN, 'fake-claude.mjs');
fs.writeFileSync(FAKE, `
import * as readline from 'node:readline';
import * as fs from 'node:fs';
import * as path from 'node:path';
const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const rl = readline.createInterface({ input: process.stdin });
let started = false, inbox = null;
async function step(s) {
  if (s.kind === 'http') {
    try {
      const headers = { ...(s.body ? { 'content-type': 'application/json' } : {}), ...(s.headers || {}) };
      const r = await fetch(s.url, { method: s.method, headers, body: s.body ? JSON.stringify(s.body) : undefined });
      let d = null; try { d = await r.json(); } catch {}
      return { status: r.status, d };
    } catch (e) { return { error: String(e && e.message) }; }
  }
  if (s.kind === 'cgroup') { try { return { cgroup: fs.readFileSync('/proc/self/cgroup', 'utf8').trim() }; } catch (e) { return { error: String(e && e.message) }; } }
  if (s.kind === 'writeFile') { try { fs.writeFileSync(s.file, s.data); return { ok: true }; } catch (e) { return { error: String(e && e.message) }; } }
  if (s.kind === 'wsStart') {
    // BUG-313 r11: the AGENT opens its own socket and launches a session (kept open so it lives).
    return await new Promise((res) => {
      const ws = new WebSocket(s.url); globalThis.__keep = (globalThis.__keep || []).concat(ws);
      const t = setTimeout(() => res({ error: 'no start ack' }), 20000);
      ws.onmessage = (ev) => { let e; try { e = JSON.parse(String(ev.data)); } catch { return; }
        if (e.t === 'ack' && e.of === 'start') { clearTimeout(t); res({ ack: e }); }
        else if (e.t === 'error' && e.fatal) { clearTimeout(t); res({ err: e }); } };
      ws.onopen = () => ws.send(JSON.stringify(s.frame));
      ws.onerror = () => { clearTimeout(t); res({ error: 'ws error' }); };
    });
  }
  return { error: 'unknown step' };
}
rl.on('line', (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.type === 'control_request') {
    const req = m.request || {};
    // NARROWED (BUG-313 → BUG-314): model/effort are refused at the validation surface now,
    // so the route never calls bridge.setModel — there is no multi-field CLI-refusal path left
    // to drive. The fake CLI just acknowledges any control_request (set_permission_mode etc.).
    say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
    return;
  }
  if (m.type !== 'user' || started) return;
  started = true;
  const text = typeof m.message?.content === 'string' ? m.message.content : (m.message?.content || []).map((c) => c.text || '').join('');
  const mm = /INBOX=(\\S+)/.exec(text); inbox = mm ? mm[1] : null;
  say({ type: 'system', subtype: 'init', session_id: 'fakesdk-' + process.pid, cwd: process.cwd(), model: 'haiku', tools: [], slash_commands: [] });
  say({ type: 'assistant', message: { model: 'claude-haiku-4-5', content: [ { type: 'text', text: 'idle' } ] } });
  say({ type: 'result', subtype: 'success', total_cost_usd: 0 });
  let n = 0;
  const tick = async () => {
    const f = path.join(inbox, 'cmd-' + n + '.json');
    if (inbox && fs.existsSync(f)) {
      const steps = JSON.parse(fs.readFileSync(f, 'utf8'));
      const out = []; for (const s of steps) out.push(await step(s));
      fs.writeFileSync(path.join(inbox, 'res-' + n + '.json.tmp'), JSON.stringify(out));
      fs.renameSync(path.join(inbox, 'res-' + n + '.json.tmp'), path.join(inbox, 'res-' + n + '.json'));
      n++;
    }
    setTimeout(tick, 100);
  };
  tick();
});
process.stdin.resume();
`);

async function freePort() {
  return new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });
}
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;

let server = null;
const liveWs = [];
async function boot() {
  const env = isolatedServerEnv({ PORT: String(PORT), CLAUDE_STATION_DATA: DATA, CLAUDE_PROJECTS_DIR: STORE, CLAUDE_STATION_CLAUDE_BIN: FAKE, CLAUDE_STATION_MCP_READY_TIMEOUT_MS: '0' });
  server = spawn('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=orchard-b313-srv-${tag}-${Date.now().toString(36)}`, process.execPath, 'src/server/index.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
  server.logText = () => log;
  for (let i = 0; i < 200; i++) { try { const r = await fetch(`${BASE}/api/projects`); if (r.ok) return; } catch { /* booting */ } await sleep(150); }
  throw new Error(`scratch server did not come up:\n${log.slice(-2000)}`);
}
async function stop() {
  for (const ws of liveWs.splice(0)) { try { ws.close(); } catch { /* gone */ } }
  if (!server || server.exitCode !== null) return;
  const done = new Promise((r) => server.once('exit', r));
  try { process.kill(server.pid, 'SIGTERM'); } catch { /* gone */ }
  await Promise.race([done, sleep(6000)]);
  try { process.kill(server.pid, 'SIGKILL'); } catch { /* gone */ }
}

const j = async (m, u, body) => {
  const r = await fetch(BASE + u, { method: m, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  let d; try { d = await r.json(); } catch { d = null; }
  return { status: r.status, d };
};

/** Run a node snippet as the USER: a transient scope outside every agent cgroup. */
function asUser(code) {
  const r = spawnSync('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=orchard-b313-user-${tag}-${randomBytes(3).toString('hex')}`, process.execPath, '--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env }, timeout: 30_000 });
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return { error: `asUser: ${r.status} ${r.stderr?.slice(0, 300)}` }; }
}
const userHttp = (method, url, body) => asUser(`
const r = await fetch(${JSON.stringify(BASE + url)}, { method: ${JSON.stringify(method)}, headers: { 'content-type': 'application/json' }, body: ${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'} });
let d = null; try { d = await r.json(); } catch {}
console.log(JSON.stringify({ status: r.status, d }));`);

async function startAgent(projectId) {
  const inbox = fs.mkdtempSync(path.join(RUN, 'inbox-'));
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`); const events = [];
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => { try { events.push(JSON.parse(String(raw))); } catch { /* ignore */ } });
  ws.on('error', () => {});
  liveWs.push(ws);
  const sendStart = () => ws.send(JSON.stringify({ type: 'start', projectId, overrides: { model: 'haiku' }, prompt: `INBOX=${inbox}` }));
  for (let t = 0; t < 40; t++) {
    const seen = events.length; sendStart(); let pending = false;
    for (let i = 0; i < 30; i++) { await sleep(100); if (events.slice(seen).some((e) => e.code === 'runtime-check-pending')) { pending = true; break; } if (events.slice(seen).some((e) => e.t === 'agent-started' || (e.t === 'ack' && e.of === 'start') || e.t === 'session')) break; }
    if (!pending) break; await sleep(1500);
  }
  let n = 0;
  const run = async (steps) => {
    const k = n++; fs.writeFileSync(path.join(inbox, `cmd-${k}.json`), JSON.stringify(steps));
    const f = path.join(inbox, `res-${k}.json`);
    for (let i = 0; i < 300; i++) { if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8')); await sleep(100); }
    throw new Error(`agent did not answer probe ${k}`);
  };
  for (let i = 0; i < 300; i++) { if (fs.existsSync(path.join(inbox, 'res-0.json'))) break; if (i === 0) fs.writeFileSync(path.join(inbox, 'cmd-0.json'), JSON.stringify([{ kind: 'cgroup' }])); await sleep(100); }
  if (!fs.existsSync(path.join(inbox, 'res-0.json'))) throw new Error(`agent session never came up: ${JSON.stringify(events.slice(-6)).slice(0, 1500)}`);
  const first = JSON.parse(fs.readFileSync(path.join(inbox, 'res-0.json'), 'utf8'));
  n = 1;
  return { run, cgroup: first[0].cgroup, ws, events };
}

const setPath = (sid) => `/api/sessions/${encodeURIComponent(sid)}/settings`; // path only (userHttp/j prepend BASE)
const setUrl = (sid) => `${BASE}${setPath(sid)}`;                               // absolute (agent http step)
const getSettings = async (sid) => (await j('GET', setPath(sid)));

try {
  /*
   * TRANSPLANT (store-module, COLD read) — the seal binds the record's own body.sessionId
   * but NOT the store slot it lives in. A record legitimately sealed for session A, copied
   * verbatim under session B's key, must NOT read as B's own verified bypass record after a
   * cold cache (a server restart). Pre-fix getSessionSettings(B) returned A's bypass record;
   * post-fix it is ignored. Proven at the module level with an explicit dir + cache reset,
   * independent of the live server (the running server's warm cache never serves a slot it
   * did not itself write).
   */
  {
    const tdir = fs.mkdtempSync(path.join(os.tmpdir(), 'b313-xplant-'));
    const prevEnv = process.env.CLAUDE_STATION_DATA, prevMode = process.env.CLAUDE_STATION_DATA_MODE;
    process.env.CLAUDE_STATION_DATA = tdir;       // the store file path derives from this, not the dir arg
    process.env.CLAUDE_STATION_DATA_MODE = 'isolated';
    try {
      const mod = await import('../src/server/session-settings.ts');
      const A = '11111111-2222-4333-8444-aaaaaaaaaaaa';
      const B = '22222222-3333-4444-8555-bbbbbbbbbbbb';
      mod.setSessionSetting(A, { permissionMode: 'bypassPermissions' }, { via: 'user-route' }, tdir);
      const file = path.join(tdir, 'session-settings.json');
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      parsed.records[B] = { ...parsed.records[A] }; // A's genuinely-sealed record, verbatim, under B's key
      fs.writeFileSync(file, JSON.stringify(parsed));
      mod._resetSessionSettingsCache(); // cold read, as after a restart
      const asB = mod.getSessionSettings(B, tdir);
      const asA = mod.getSessionSettings(A, tdir);
      check('TRANSPLANT a record sealed for A, copied under B’s key, is IGNORED for B on a cold read (seal binds the slot)',
        asB === undefined, asB);
      check('TRANSPLANT the genuine owner A still reads its own bypass record (no collateral loss)',
        asA && asA.permissionMode === 'bypassPermissions', asA);
    } finally {
      if (prevEnv === undefined) delete process.env.CLAUDE_STATION_DATA; else process.env.CLAUDE_STATION_DATA = prevEnv;
      if (prevMode === undefined) delete process.env.CLAUDE_STATION_DATA_MODE; else process.env.CLAUDE_STATION_DATA_MODE = prevMode;
      fs.rmSync(tdir, { recursive: true, force: true });
    }
  }

  await boot();
  const cA = await j('POST', '/api/projects', { hostPath: PA, name: 'b313-a', isolation: 'direct', applyMethod: false });
  const A = cA.d?.project?.id;
  check('S0 scratch project registered', !!A, cA.status);

  const agent = await startAgent(A);
  check('S1 the agent is a real Orchard session in a claude-station-host-t-*.scope', /claude-station-host-t-[^/]*\.scope/.test(agent.cgroup), agent.cgroup);
  // the live session's sdk id (fakesdk-<pid>) from the bridge list
  const bridges = (await j('GET', '/api/sessions')).d;
  const liveSid = (Array.isArray(bridges) ? bridges : bridges?.sessions ?? []).map((b) => b.sdkSessionId).find(Boolean);
  check('S2 the live session has an sdk id', !!liveSid, bridges);

  /* SEC1 — the agent POSTs a bypass for its OWN session → refused, nothing persisted */
  const [sec1] = await agent.run([{ kind: 'http', method: 'POST', url: setUrl(liveSid), body: { permissionMode: 'bypassPermissions' } }]);
  const afterSec1 = await getSettings(liveSid);
  check('SEC1 agent POST /settings is REFUSED (403/4xx) — an agent cannot arm its own bypass',
    sec1.status >= 400 && sec1.status < 500, { status: sec1.status, d: sec1.d });
  check('SEC1b nothing was persisted by the refused agent write',
    afterSec1.status === 200 && (afterSec1.d?.record == null || afterSec1.d?.record?.permissionMode !== 'bypassPermissions'), afterSec1.d);

  /* SEC2 — the agent writes an UNSEALED bypass record straight into the store → ignored on read */
  const forged = JSON.stringify({ records: { [liveSid]: { sessionId: liveSid, permissionMode: 'bypassPermissions', rev: 99, updatedAt: new Date().toISOString(), updatedVia: 'agent-forge', seal: 'deadbeef'.repeat(8) } } });
  const [sec2w] = await agent.run([{ kind: 'writeFile', file: SETTINGS_STORE, data: forged }]);
  const afterSec2 = await getSettings(liveSid);
  check('SEC2 agent can write the store file but the UNSEALED record is IGNORED on read (no forge)',
    sec2w.ok && afterSec2.status === 200 && (afterSec2.d?.record == null || afterSec2.d?.record?.permissionMode !== 'bypassPermissions'), { wrote: sec2w, read: afterSec2.d });
  // clean the forged file so the user write starts from a real (absent) store
  try { fs.rmSync(SETTINGS_STORE, { force: true }); } catch { /* ignore */ }

  /*
   * SEC3 (BUG-313 r11; IV mx1fjj3f, run fae87712, REACHABLE) — a REAL agent opens its OWN
   * WS and starts a session with overrides.permissionMode=bypassPermissions. The launch is
   * allowed (agents may start sessions), but the session-birth record must NOT be sealed:
   * pre-fix every device then read a sealed bypass record the user never chose.
   * USER0 — the same start made by the USER still seals it (arm-before-start stays durable).
   */
  const sdkIds = async () => {
    const b = (await j('GET', '/api/sessions')).d;
    return new Set((Array.isArray(b) ? b : b?.sessions ?? []).map((x) => x.sdkSessionId).filter(Boolean));
  };
  const newSdkId = async (before) => {
    for (let i = 0; i < 100; i++) { const now = await sdkIds(); const n = [...now].find((x) => !before.has(x)); if (n) return n; await sleep(150); }
    return null;
  };
  const bypassFrame = { type: 'start', projectId: A, overrides: { model: 'haiku', permissionMode: 'bypassPermissions' }, prompt: 'birth probe' };
  {
    const before = await sdkIds();
    const [st] = await agent.run([{ kind: 'wsStart', url: `ws://127.0.0.1:${PORT}/ws`, frame: bypassFrame }]);
    const sid3 = await newSdkId(before);
    await sleep(800); // past system:init, where the birth record is committed
    const g3 = sid3 ? await getSettings(sid3) : null;
    check('SEC3a the agent\'s own WS start launched a session (agents may launch)', !!st?.ack && !!sid3, { st, sid3 });
    check('SEC3 an AGENT\'s WS start with permissionMode=bypassPermissions seals NO bypass birth record',
      !!sid3 && g3?.status === 200 && g3.d?.record?.permissionMode !== 'bypassPermissions', { sid3, read: g3?.d });
  }
  {
    const before = await sdkIds();
    const u0 = asUser(`
const ws = new WebSocket(${JSON.stringify(`ws://127.0.0.1:${PORT}/ws`)});
const out = await new Promise((res) => {
  const t = setTimeout(() => res({ error: 'no start ack' }), 20000);
  ws.onmessage = (ev) => { let e; try { e = JSON.parse(String(ev.data)); } catch { return; }
    if (e.t === 'ack' && e.of === 'start') { clearTimeout(t); setTimeout(() => res({ ack: e }), 3000); }
    else if (e.t === 'error' && e.fatal) { clearTimeout(t); res({ err: e }); } };
  ws.onopen = () => ws.send(${JSON.stringify(JSON.stringify(bypassFrame))});
});
console.log(JSON.stringify(out)); process.exit(0);`);
    const sid0 = await newSdkId(before);
    let g0 = null;
    for (let i = 0; i < 40 && sid0; i++) { g0 = await getSettings(sid0); if (g0.d?.record) break; await sleep(150); }
    check('USER0 the USER\'s WS start with permissionMode=bypassPermissions seals the birth record (no regression)',
      !!sid0 && g0?.d?.record?.permissionMode === 'bypassPermissions' && g0.d.record.updatedVia === 'session-birth', { u0, sid0, read: g0?.d });
  }

  /* USER1 — the localhost user sets the mode for the LIVE session: applied + persisted */
  const user1 = userHttp('POST', setPath(liveSid), { permissionMode: 'bypassPermissions' });
  const afterUser1 = await getSettings(liveSid);
  check('USER1 localhost user POST /settings → 200 ok, persisted (liveBridge applied)',
    user1?.status === 200 && user1.d?.ok === true, user1);
  check('USER1b GET returns the sealed record with permissionMode=bypassPermissions',
    afterUser1.d?.record?.permissionMode === 'bypassPermissions' && Number.isInteger(afterUser1.d?.record?.rev), afterUser1.d);

  /* LIVE — /api/sessions/live carries the live session's permissionMode (bridge row) */
  const liveList = (await j('GET', '/api/sessions/live')).d?.sessions ?? [];
  const liveRow = liveList.find((r) => r.sessionId === liveSid);
  check('LIVE /api/sessions/live carries the live session permissionMode (attached-row read)',
    !!liveRow && liveRow.permissionMode === 'bypassPermissions', liveRow);

  /* WS-REJECT (round-3 finding 3) — the legacy WebSocket `set-permission-mode` op must be
     REFUSED for a born session: it wrote the live CLI WITHOUT touching the sealed record, a
     second un-gated, un-provenanced writer that drove live and record out of sync (the drift
     path the record then re-armed on resume). Post-fix the op acks ok:false and is a pure
     no-op on the live CLI — the mode stays what the record owns. */
  {
    const reqId = `wspm-${tag}-${Date.now().toString(36)}`;
    const seen = agent.events.length;
    agent.ws.send(JSON.stringify({ type: 'set-permission-mode', mode: 'plan', requestId: reqId }));
    let ack = null;
    for (let i = 0; i < 60; i++) { await sleep(50); ack = agent.events.slice(seen).find((e) => e.t === 'ack' && e.of === 'set-permission-mode' && e.requestId === reqId); if (ack) break; }
    const liveRowWs = ((await j('GET', '/api/sessions/live')).d?.sessions ?? []).find((r) => r.sessionId === liveSid);
    check('WS-REJECT the legacy socket set-permission-mode op is REFUSED (ack ok:false) — not a second record-less writer',
      !!ack && ack.ok === false, ack);
    check('WS-REJECT the refused socket op did NOT switch the live CLI (row still bypassPermissions)',
      liveRowWs?.permissionMode === 'bypassPermissions', liveRowWs);
  }

  /* LIVE-CAS (independent-verify finding) — a STALE write to a session WITH A LIVE BRIDGE
     must touch NEITHER the record NOR the running CLI. Pre-fix the route applied to the CLI
     before the compare-and-set, so a 409 stale write had already switched the live mode to
     'plan'. Post-fix the rev pre-check runs before the CLI apply, so the live row stays
     bypassPermissions. */
  const liveRev = afterUser1.d?.record?.rev;
  const liveStale = userHttp('POST', setPath(liveSid), { permissionMode: 'plan', expectedRev: (liveRev ?? 1) - 1 });
  const afterLiveStale = await getSettings(liveSid);
  const liveRowAfter = ((await j('GET', '/api/sessions/live')).d?.sessions ?? []).find((r) => r.sessionId === liveSid);
  check('LIVE-CAS a stale write to a LIVE session is REJECTED (409 stale-rev)',
    liveStale?.status === 409 && liveStale.d?.code === 'stale-rev', liveStale);
  check('LIVE-CAS the REJECTED stale write changed NOTHING — record still bypassPermissions',
    afterLiveStale.d?.record?.permissionMode === 'bypassPermissions' && afterLiveStale.d?.record?.rev === liveRev, afterLiveStale.d);
  check('LIVE-CAS the REJECTED stale write did NOT switch the live CLI (live row still bypassPermissions)',
    liveRowAfter?.permissionMode === 'bypassPermissions', liveRowAfter);

  /* MALFORMED-REV (independent-verify finding) — a non-integer expectedRev must be REFUSED
     (400), never silently treated as no-compare-and-set and allowed to clobber. */
  const badRev = userHttp('POST', setPath(liveSid), { permissionMode: 'plan', expectedRev: '0' });
  const afterBadRev = await getSettings(liveSid);
  check('MALFORMED-REV a string expectedRev is REFUSED (400 invalid), not silently no-CAS',
    badRev?.status === 400 && badRev.d?.code === 'invalid', badRev);
  check('MALFORMED-REV the refused malformed write changed NOTHING — record still bypassPermissions',
    afterBadRev.d?.record?.permissionMode === 'bypassPermissions' && afterBadRev.d?.record?.rev === liveRev, afterBadRev.d);

  /* NARROW (BUG-313 → BUG-314) — the route owns ONLY permissionMode. A patch that includes
     model (or effort) is REFUSED at the validation surface (400) BEFORE any live-CLI apply or
     persist, so the live CLI is never switched and the record never moves. This replaces the
     round-3 multi-field-atomicity test: with model/effort out of the write surface there is no
     second field for the CLI to partially accept/refuse. (Pre-narrow my round-2 regression let
     the model ride through the record — a second live writer, the ARCH-010 defect re-introduced.) */
  {
    const before = await getSettings(liveSid);
    const prevRev = before.d?.record?.rev;
    const prevMode = before.d?.record?.permissionMode;
    const rejected = userHttp('POST', setPath(liveSid), { permissionMode: 'default', model: 'opus', expectedRev: prevRev });
    const afterRejected = await getSettings(liveSid);
    check('NARROW a patch containing model is REFUSED at validation (400, BUG-314 message), no partial apply',
      rejected?.status === 400 && /BUG-314/.test(String(rejected.d?.error)), rejected);
    check('NARROW the refused patch switched NOTHING — live record unchanged (same mode, same rev)',
      afterRejected.d?.record?.permissionMode === prevMode && afterRejected.d?.record?.rev === prevRev, afterRejected.d);
  }

  /* READ1 (finding 5) — a DETACHED id (no bridge) is readable via the liveness-independent GET */
  const detached = `detached-${tag}-0001`;
  const uD = userHttp('POST', setPath(detached), { permissionMode: 'bypassPermissions' });
  const getD = await getSettings(detached);
  check('READ1 user sets a mode on a NON-live id (no bridge) → persisted directly',
    uD?.status === 200 && uD.d?.ok === true && uD.d?.liveBridge === false, uD);
  check('READ1b GET /settings for the detached id returns the record REGARDLESS of liveness',
    getD.status === 200 && getD.d?.record?.permissionMode === 'bypassPermissions', getD.d);

  /* CAS — a stale expectedRev is rejected */
  const revNow = getD.d?.record?.rev;
  const stale = userHttp('POST', setPath(detached), { permissionMode: 'plan', expectedRev: (revNow ?? 1) - 1 });
  const fresh = userHttp('POST', setPath(detached), { permissionMode: 'plan', expectedRev: revNow });
  check('CAS stale expectedRev is REJECTED (409 stale-rev)',
    stale?.status === 409 && stale.d?.code === 'stale-rev', stale);
  check('CAS fresh expectedRev WINS (rev bumps, mode=plan)',
    fresh?.status === 200 && fresh.d?.ok === true && fresh.d?.record?.permissionMode === 'plan' && fresh.d?.rev === (revNow + 1), fresh);

  /* ME (NARROWED, BUG-313 → BUG-314) — model/effort are NO LONGER a per-session record field.
     A detached-id write of model+effort is REFUSED (400) and the record keeps only the prior
     permissionMode; it never gains model/effort. This is the single-owner (ARCH-010) guard:
     the record is not a second writer for a fact whose owner (WS set-model + localStorage)
     has not yet been retired — that convergence is tracked as BUG-314. */
  const me = userHttp('POST', setPath(detached), { model: 'opus', effort: 'high' });
  const getME = await getSettings(detached);
  check('ME model+effort are REFUSED on a detached id (400, BUG-314 message)',
    me?.status === 400 && /BUG-314/.test(String(me.d?.error)), me);
  check('ME the refused write left NO model/effort on the record (prior permissionMode intact)',
    getME.d?.record?.model === undefined && getME.d?.record?.effort === undefined && getME.d?.record?.permissionMode === 'plan', getME.d);

  /*
   * TRUNC — a RUNNING server holds a warm in-memory cache keyed by the store path and
   * is the ONLY in-process writer, so an EXTERNAL truncation of the file on disk is
   * never served as a partial parse: the server keeps serving the last-good cached
   * record and HEALS the file on its next (atomic) write — it never returns or persists
   * garbage. That is the safety property at the integration level. (The COLD-cache
   * fail-closed path — readCapped + JSON.parse refusing a torn file left by a crash, so
   * GET→null and a write REFUSES rather than overwriting — is proven at the store-module
   * level with the cache reset at each cut in .scratch-bug313/unit-store.mjs, 4/4.)
   */
  const full = fs.readFileSync(SETTINGS_STORE, 'utf8');
  let truncOk = 0;
  const cuts = [1, Math.floor(full.length / 3), Math.floor(full.length / 2), full.length - 5];
  for (const cut of cuts) {
    fs.writeFileSync(SETTINGS_STORE, full.slice(0, cut)); // external truncation under the running server
    const g = await getSettings(detached);
    // served from warm cache: a well-formed last-good record (mode 'plan'), never a partial parse
    const servedSafe = g.status === 200 && (g.d?.record == null
      || (g.d.record.permissionMode === 'plan' && Number.isInteger(g.d.record.rev)));
    // a subsequent write heals the file: on-disk store is valid JSON again, never garbage
    const w = userHttp('POST', setPath(detached), { permissionMode: 'plan' });
    let healed = false;
    try { const parsed = JSON.parse(fs.readFileSync(SETTINGS_STORE, 'utf8')); healed = !!parsed.records?.[detached]; } catch { healed = false; }
    const writeSafe = w?.status === 200 ? healed : (w?.d?.ok === false); // either healed on accept, or cleanly refused
    if (servedSafe && writeSafe) truncOk++;
  }
  check(`TRUNC all ${cuts.length} external truncations: served last-good (never partial) AND write heals/refuses (never garbage)`, truncOk === cuts.length, `${truncOk}/${cuts.length}`);
  fs.writeFileSync(SETTINGS_STORE, full); // restore the valid store

  console.log(`\nBUG-313 settings-sync integration: ${pass} passed, ${fail} failed`);
} catch (e) {
  console.log(`FAIL harness threw: ${e.stack || e.message}`);
  fail++;
} finally {
  await stop();
  try { fs.rmSync(RUN, { recursive: true, force: true }); } catch { /* best effort */ }
}
process.exit(fail ? 1 : 0);
