#!/usr/bin/env node
/**
 * BUG-301 — a session view paints another session's live turns, and the
 * composer under it sends somewhere other than what the screen shows.
 *
 * THE USER'S REALITY, driven end to end: a REAL headless browser against a REAL
 * scratch server (isolated CLAUDE_STATION_DATA / CLAUDE_PROJECTS_DIR /
 * CLAUDE_CONFIG_DIR / CODEX_HOME) with the schema-validated fake `codex
 * app-server` as the engine (the only synthetic piece; declared). The browser
 * talks to the server through a TCP proxy that can DELAY a WebSocket's
 * server→client bytes — real network latency on the socket's open handshake,
 * which is the window the race lives in. Nothing in the page is mocked.
 *
 * Two real sessions, ALPHA and BRAVO, exist on the server. Legs:
 *   S0  open ALPHA, switch to BRAVO, then ANOTHER CLIENT runs a live turn on
 *       ALPHA — BRAVO's view must not show it (baseline / anti-regression).
 *   S1  the ticket's producer: Enter in ALPHA while its socket is still opening,
 *       switch to BRAVO before it opens. BRAVO's view must never show ALPHA's
 *       turn, and a message typed in BRAVO must land in BRAVO's transcript.
 *   S1b the incident's exact shape: BRAVO is live, so opening it re-joins over
 *       its own socket — which opens AFTER ALPHA's slow one. ALPHA's socket is
 *       then orphaned while BRAVO's is current: pre-fix, ALPHA's turn paints
 *       inside BRAVO while the composer sends to BRAVO.
 *   S2  rapid switching ALPHA → BRAVO → ALPHA with the same slow socket, then on
 *       to BRAVO: no view shows the other's turn; the composer sends to the URL's
 *       session; the typed ALPHA text is not lost.
 *   S3  BRAVO driving live, the scratch server RESTARTS (same port), the tab
 *       recovers; another client then runs a live turn on ALPHA — BRAVO's view
 *       must not show it and BRAVO's composer must still send to BRAVO.
 *
 * Composer target is judged by where the text LANDS (the session transcripts on
 * the scratch server's disk), never by client state alone.
 *
 *   node scripts/verify-bug-301-foreign-frames.mjs                    # the live client (public/app.js)
 *   node scripts/verify-bug-301-foreign-frames.mjs --client=<app.js>  # serve THAT app.js instead (must-FAIL witness)
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as net from 'node:net';
import { chromium } from '@playwright/test';
import { isolatedServerEnv } from './lib/station-boot.mjs';
import { mkdtempScratch } from './lib/scratch.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENTRY = path.join(ROOT, 'src', 'server', 'index.ts');
const FAKE = path.join(ROOT, 'scripts', 'fixtures', 'codex-fake-app-server.mjs');
const BRAVE = process.env.QA_BRAVE_PATH ?? '/usr/bin/brave';
const ARGV = process.argv.slice(2);
const CLIENT = (ARGV.find((a) => a.startsWith('--client=')) ?? '').slice('--client='.length) || null;
const ONLY = (ARGV.find((a) => a.startsWith('--only=')) ?? '').slice('--only='.length) || null;
const SLOW_MS = 1500; // how long a "slow" socket's open is held back

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  const line = typeof observed === 'string' ? observed : JSON.stringify(observed);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}\n        observed: ${line}`);
  if (ok) pass++; else { fail++; failures.push(name); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function freePort() {
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

const tmpRoot = mkdtempScratch('bug301-');
const SCRATCH = typeof tmpRoot === 'string' ? tmpRoot : tmpRoot.dir;
const DATA = path.join(SCRATCH, 'data');
const WORK = path.join(SCRATCH, 'work');
const CFG = path.join(SCRATCH, 'claude-config');
const CODEX_HOME = path.join(SCRATCH, 'codex-home');
for (const d of [DATA, WORK, path.join(CFG, 'projects'), CODEX_HOME]) fs.mkdirSync(d, { recursive: true });

let srv = null;
let serverPort = 0, proxyPort = 0;
function startServer() {
  const env = isolatedServerEnv({
    PORT: String(serverPort), HOST: '127.0.0.1',
    CLAUDE_STATION_DATA: DATA,
    CLAUDE_PROJECTS_DIR: path.join(CFG, 'projects'),
    CLAUDE_CONFIG_DIR: CFG,
    CODEX_HOME,
    CLAUDE_STATION_CODEX_BIN: FAKE,
    CODEX_FAKE_UNIQUE_THREADS: '1',
    CLAUDE_STATION_SURVIVE: '0',
    CLAUDE_STATION_ALLOWED_ORIGINS: `http://127.0.0.1:${proxyPort}`,
    CLAUDE_STATION_ALLOWED_HOSTS: `127.0.0.1:${proxyPort}`,
  }, { requireStore: true });
  const child = spawn(process.execPath, [ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'] });
  child.stderr?.on('data', (d) => { if (process.env.CS_VERBOSE) process.stderr.write(`  [srv] ${d}`); });
  srv = child;
  return child;
}
async function stopServer() {
  if (!srv) return;
  const child = srv; srv = null;
  if (child.exitCode != null || child.signalCode != null) return;
  const gone = new Promise((r) => child.once('exit', r));
  try { process.kill(child.pid, 'SIGTERM'); } catch { /* gone */ }
  const t = setTimeout(() => { try { process.kill(child.pid, 'SIGKILL'); } catch { /* gone */ } }, 4000);
  await gone; clearTimeout(t);
}
async function waitHealth(ms = 40000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const r = await fetch(`http://127.0.0.1:${serverPort}/api/health`); if (r.ok) return true; } catch { /* not up */ }
    await sleep(200);
  }
  return false;
}

/*
 * The latency proxy: forwards everything; a WebSocket flow's server→client
 * bytes are held for `ctl.wsDelayMs` (sampled when the flow begins), so the
 * browser's `open` event fires that much later. HTTP is never delayed.
 */
function startProxy() {
  const ctl = { wsDelayMs: 0, pairs: new Set() };
  const s = net.createServer((client) => {
    const up = net.connect(serverPort, '127.0.0.1');
    const pair = { client, up };
    ctl.pairs.add(pair);
    let decided = false, holdUntil = 0;
    const queue = [];
    let flushing = null;
    const end = () => { ctl.pairs.delete(pair); try { client.destroy(); } catch { /* */ } try { up.destroy(); } catch { /* */ } };
    client.on('data', (d) => {
      if (!decided) { decided = true; if (/upgrade:\s*websocket/i.test(d.toString('latin1')) && ctl.wsDelayMs > 0) holdUntil = Date.now() + ctl.wsDelayMs; }
      try { up.write(d); } catch { /* */ }
    });
    up.on('data', (d) => {
      const wait = holdUntil - Date.now();
      if (wait <= 0 && !queue.length) { try { client.write(d); } catch { /* */ } return; }
      queue.push(d);
      if (!flushing) flushing = setTimeout(() => { for (const q of queue.splice(0)) { try { client.write(q); } catch { /* */ } } flushing = null; }, Math.max(0, wait));
    });
    for (const x of [client, up]) { x.on('error', end); x.on('close', () => setTimeout(end, Math.max(0, holdUntil - Date.now()) + 50)); }
  });
  s.listen(proxyPort, '127.0.0.1');
  ctl.close = () => { try { s.close(); } catch { /* */ } for (const p of ctl.pairs) { try { p.client.destroy(); p.up.destroy(); } catch { /* */ } } };
  return ctl;
}

/* A raw WS client — "another device" that drives a session. */
async function openWs() {
  const WebSocket = (await import('ws')).default;
  const ws = new WebSocket(`ws://127.0.0.1:${serverPort}/ws`);
  const frames = [];
  ws.on('message', (d) => { try { frames.push(JSON.parse(d.toString())); } catch { /* */ } });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  return {
    frames,
    send(o) { ws.send(JSON.stringify(o)); },
    async waitFor(pred, ms = 30000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) { const h = frames.find(pred); if (h) return h; await sleep(50); }
      return null;
    },
    async startAcked(frame, ms = 45000) {
      const t0 = Date.now(); let from = 0;
      while (Date.now() - t0 < ms) {
        this.send(frame);
        const dl = Date.now() + 3000;
        while (Date.now() < dl) {
          const sl = frames.slice(from);
          const ack = sl.find((f) => f.t === 'ack' && f.of === 'start');
          if (ack) return ack;
          if (sl.find((f) => f.t === 'error' && f.code === 'runtime-check-pending')) { from = frames.length; break; }
          const fatal = sl.find((f) => f.t === 'error' && f.code !== 'runtime-check-pending');
          if (fatal) throw new Error(`start refused: ${JSON.stringify(fatal)}`);
          await sleep(100);
        }
      }
      return null;
    },
    close() { try { ws.send(JSON.stringify({ type: 'close' })); } catch { /* */ } try { ws.close(); } catch { /* */ } },
  };
}

/* Everything persisted in one session's Orchard-owned transcript, as text. */
function transcriptText(sessionId) {
  const base = path.join(DATA, 'transcripts', 'openai');
  let out = '';
  let dirs = [];
  try { dirs = fs.readdirSync(base); } catch { return ''; }
  for (const d of dirs) { try { out += fs.readFileSync(path.join(base, d, `${sessionId}.jsonl`), 'utf8'); } catch { /* */ } }
  return out;
}
async function waitLanded(token, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const a = transcriptText(ALPHA).includes(token), b = transcriptText(BRAVO).includes(token);
    if (a || b) { await sleep(300); return { alpha: transcriptText(ALPHA).includes(token), bravo: transcriptText(BRAVO).includes(token) }; }
    await sleep(150);
  }
  return { alpha: false, bravo: false };
}

let projectId = '', ALPHA = '', BRAVO = '';

async function makeSession(label) {
  const c = await openWs();
  c.send({ type: 'hello', key: 'f'.repeat(64) });
  const ack = await c.startAcked({ type: 'start', projectId, prompt: `${label} session — say hi` });
  const init = await c.waitFor((f) => f.t === 'session-init' && f.sessionId);
  await c.waitFor((f) => f.t === 'turn-end', 30000);
  c.close();
  if (!ack || !init) throw new Error(`could not create ${label}`);
  return init.sessionId;
}

/* Another client runs a live turn on `sid` (a reattach-or-resume start with a prompt). */
async function otherClientTurn(sid, prompt, waitEnd = true) {
  const c = await openWs();
  c.send({ type: 'hello', key: 'e'.repeat(64) });
  await c.startAcked({ type: 'start', projectId, prompt, resumeSessionId: sid });
  if (waitEnd) { await c.waitFor((f) => f.t === 'turn-end', 30000); await sleep(500); c.close(); }
  return c;
}

const route = (sid) => `#/project/${encodeURIComponent(projectId)}/session/${encodeURIComponent(sid)}`;

async function view(page) {
  return page.evaluate(() => ({
    pane: document.querySelector('#panes')?.textContent ?? '',
    hash: location.hash,
    current: window.__station?.state?.current?.sessionId ?? null,
    composer: document.querySelector('#prompt')?.value ?? '',
  }));
}
async function openVia(page, sid) {
  // The route chokepoint — the same path a sidebar click / link takes.
  await page.evaluate((h) => { location.hash = h; }, route(sid));
  await page.waitForFunction((s) => window.__station?.state?.current?.sessionId === s
    && !(document.querySelector('#panes')?.textContent ?? '').includes('reading the transcript'), sid, { timeout: 20000 });
}
async function typeEnter(page, text) {
  await page.fill('#prompt', text);
  await page.focus('#prompt');
  await page.keyboard.press('Enter');
  // (non-blocking: the legs' timing IS the race, so debug must not add a wait)
  if (process.env.B301_DEBUG) setTimeout(() => { page.evaluate(() => document.querySelector('#fine')?.textContent ?? '?').then((t) => console.log(`    [fine] ${t}`), () => {}); }, 1500);
}

/*
 * Sample the visible pane while the user has navigated to `sid` and done nothing
 * else: did `token` (the other session's turn) EVER appear, and did the view's
 * identity EVER stop being `sid` (a foreign session-init re-labelling the view)?
 */
async function watchPane(page, sid, token, ms) {
  const t0 = Date.now();
  const seen = [];
  const relabelled = [];
  while (Date.now() - t0 < ms) {
    const v = await view(page).catch(() => null);
    if (v && v.pane.includes(token)) seen.push(Date.now() - t0);
    if (v && (v.current !== sid || !v.hash.includes(sid))) relabelled.push({ at: Date.now() - t0, current: v.current });
    await sleep(100);
  }
  seen.relabelled = relabelled;
  return seen;
}

async function main() {
  serverPort = await freePort();
  proxyPort = await freePort();
  const proxy = startProxy();
  startServer();
  if (!(await waitHealth())) throw new Error('scratch server never became healthy');
  const reg = await (await fetch(`http://127.0.0.1:${serverPort}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hostPath: WORK, name: 'b301', isolation: 'direct' }),
  })).json();
  projectId = reg.project?.id;
  if (!projectId) throw new Error(`register failed: ${JSON.stringify(reg)}`);
  await fetch(`http://127.0.0.1:${serverPort}/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ settings: { provider: 'openai', model: null, permissionMode: 'bypassPermissions' } }),
  });
  ALPHA = await makeSession('ALPHA');
  BRAVO = await makeSession('BRAVO');
  console.log(`client: ${CLIENT ?? 'public/app.js (live tree)'}\nALPHA=${ALPHA}\nBRAVO=${BRAVO}`);
  check('PRECONDITION: two distinct real sessions on the scratch server', ALPHA && BRAVO && ALPHA !== BRAVO
    && transcriptText(ALPHA).includes('ALPHA') && transcriptText(BRAVO).includes('BRAVO'), { ALPHA, BRAVO });

  const browser = await chromium.launch({ headless: true, ...(fs.existsSync(BRAVE) ? { executablePath: BRAVE } : {}) });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (CLIENT) {
    const body = fs.readFileSync(CLIENT, 'utf8');
    await ctx.route(/\/app\.js(\?.*)?$/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body }));
  }
  const page = await ctx.newPage();
  const consoleErrs = [];
  page.on('pageerror', (e) => consoleErrs.push(String(e)));
  if (process.env.B301_DEBUG) {
    page.on('websocket', (w) => {
      const id = Math.random().toString(36).slice(2, 6);
      console.log(`    [ws ${id}] open ${w.url()}`);
      w.on('framesent', (f) => console.log(`    [ws ${id}] >> ${String(f.payload).slice(0, 160)}`));
      w.on('framereceived', (f) => { const t = String(f.payload); if (!/"t":"(text|delta|thinking)/.test(t)) console.log(`    [ws ${id}] << ${t.slice(0, 160)}`); });
      w.on('close', () => console.log(`    [ws ${id}] closed`));
    });
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`    [console ${m.type()}] ${m.text().slice(0, 200)}`); });
  }
  await page.goto(`http://127.0.0.1:${proxyPort}/${route(ALPHA)}`);
  await page.waitForFunction(() => window.__station && document.querySelector('#prompt'), undefined, { timeout: 30000 });
  await page.waitForFunction((s) => window.__station.state.current?.sessionId === s, ALPHA, { timeout: 20000 });
  await sleep(800);

  const legs = ONLY ? ONLY.split(',') : ['S0', 'S1', 'S1b', 'S2', 'S3'];

  if (legs.includes('S0')) {
    console.log('\n== S0 — open ALPHA, switch to BRAVO, another client runs a live turn on ALPHA');
    await openVia(page, ALPHA);
    await openVia(page, BRAVO);
    const tok = `S0TOK${Date.now().toString(36)}`;
    const watching = watchPane(page, BRAVO, tok, 6000);
    await otherClientTurn(ALPHA, `QUIET_THEN_REPLY:${tok};QUIET:800 from another client`);
    const seen = await watching;
    check('S0: BRAVO view never shows ALPHA\'s live turn, nor takes ALPHA\'s identity', seen.length === 0 && !seen.relabelled.length, { seenAtMs: seen.slice(0, 5), relabelled: seen.relabelled.slice(0, 2) });
    const mtok = `S0MSG${Date.now().toString(36)}`;
    await typeEnter(page, `${mtok} typed in BRAVO`);
    const landed = await waitLanded(mtok);
    check('S0: a message typed in BRAVO lands in BRAVO, not ALPHA', landed.bravo && !landed.alpha, landed);
    await sleep(1500);
  }

  if (legs.includes('S1')) {
    console.log('\n== S1 — Enter in ALPHA while its socket is opening, switch to BRAVO before it opens');
    await openVia(page, ALPHA);
    await sleep(500);
    const tok = `S1TOK${Date.now().toString(36)}`;
    proxy.wsDelayMs = SLOW_MS;
    await typeEnter(page, `QUIET_THEN_REPLY:${tok};QUIET:600 typed in ALPHA`);
    await sleep(150);
    proxy.wsDelayMs = 0;
    await openVia(page, BRAVO);
    const seen = await watchPane(page, BRAVO, tok, SLOW_MS + 5000);
    const v = await view(page);
    check('S1: BRAVO view never shows ALPHA\'s turn (prompt echo or reply)', seen.length === 0, { seenAtMs: seen.slice(0, 5) });
    check('S1: BRAVO view never takes ALPHA\'s identity (state + URL stay BRAVO throughout)', !seen.relabelled.length, { relabelled: seen.relabelled.slice(0, 2) });
    check('S1: the URL and the view still name BRAVO', v.current === BRAVO && v.hash.includes(BRAVO), { current: v.current, hash: v.hash });
    const mtok = `S1MSG${Date.now().toString(36)}`;
    await typeEnter(page, `${mtok} typed in BRAVO`);
    const landed = await waitLanded(mtok);
    check('S1: BRAVO\'s composer sends to BRAVO (the text lands in BRAVO\'s transcript, not ALPHA\'s)', landed.bravo && !landed.alpha, landed);
    // The ALPHA text the user typed is not silently lost: either it was delivered to
    // ALPHA, or it is still offered in ALPHA's composer when they go back.
    await sleep(1500);
    await openVia(page, ALPHA);
    await sleep(600);
    const back = await view(page);
    const delivered = transcriptText(ALPHA).includes(tok);
    check('S1: the text typed in ALPHA is not lost (delivered to ALPHA, or back in ALPHA\'s composer)',
      delivered || back.composer.includes(tok), { delivered, composer: back.composer.slice(0, 80) });
    await page.fill('#prompt', '');
    await sleep(1000);
  }

  if (legs.includes('S1b')) {
    console.log('\n== S1b — the incident shape: BRAVO is live and the tab re-joins it AFTER ALPHA\'s slow socket opened');
    const btok = `S1bB${Date.now().toString(36)}`;
    const other = await otherClientTurn(BRAVO, `QUIET_THEN_REPLY:${btok};QUIET:9000 BRAVO long turn`, false);
    await openVia(page, ALPHA);
    await sleep(500);
    const tok = `S1bTOK${Date.now().toString(36)}`;
    proxy.wsDelayMs = SLOW_MS;
    await typeEnter(page, `QUIET_THEN_REPLY:${tok};QUIET:600 typed in ALPHA`);
    await sleep(150);
    proxy.wsDelayMs = SLOW_MS * 2; // BRAVO's re-join socket opens after ALPHA's
    await openVia(page, BRAVO);
    await sleep(300);
    proxy.wsDelayMs = 0;
    const seen = await watchPane(page, BRAVO, tok, SLOW_MS * 2 + 5000);
    check('S1b: BRAVO view never shows ALPHA\'s turn', seen.length === 0, { seenAtMs: seen.slice(0, 5) });
    check('S1b: BRAVO view never takes ALPHA\'s identity', !seen.relabelled.length, { relabelled: seen.relabelled.slice(0, 2) });
    const st = await page.evaluate(() => ({ live: window.__station.state.live, sdk: window.__station.state.sdkSessionId }));
    check('S1b: the tab\'s driving socket is BRAVO\'s', st.sdk === BRAVO, st);
    await other.waitFor((f) => f.t === 'turn-end', 20000);
    other.close();
    await sleep(800);
    const mtok = `S1bMSG${Date.now().toString(36)}`;
    await typeEnter(page, `${mtok} typed in BRAVO`);
    const landed = await waitLanded(mtok, 25000);
    check('S1b: BRAVO\'s composer sends to BRAVO', landed.bravo && !landed.alpha, landed);
    await openVia(page, ALPHA);
    await sleep(600);
    const back = await view(page);
    check('S1b: the text typed in ALPHA is not lost', transcriptText(ALPHA).includes(tok) || back.composer.includes(tok), { delivered: transcriptText(ALPHA).includes(tok), composer: back.composer.slice(0, 80) });
    await page.fill('#prompt', '');
    await sleep(1000);
  }

  if (legs.includes('S2')) {
    console.log('\n== S2 — rapid switching ALPHA → BRAVO → ALPHA with a slow socket, then BRAVO');
    await openVia(page, ALPHA);
    await sleep(500);
    const tok = `S2TOK${Date.now().toString(36)}`;
    proxy.wsDelayMs = SLOW_MS;
    await typeEnter(page, `QUIET_THEN_REPLY:${tok};QUIET:2500 typed in ALPHA`);
    await sleep(100);
    proxy.wsDelayMs = 0;
    await openVia(page, BRAVO);
    await openVia(page, ALPHA);
    await sleep(SLOW_MS + 500);
    await openVia(page, BRAVO);
    const seen = await watchPane(page, BRAVO, tok, 5000);
    check('S2: after A→B→A→B, BRAVO view never shows ALPHA\'s turn nor takes its identity', seen.length === 0 && !seen.relabelled.length, { seenAtMs: seen.slice(0, 5), relabelled: seen.relabelled.slice(0, 2) });
    const mtok = `S2MSG${Date.now().toString(36)}`;
    await typeEnter(page, `${mtok} typed in BRAVO`);
    const landed = await waitLanded(mtok);
    check('S2: BRAVO\'s composer sends to BRAVO', landed.bravo && !landed.alpha, landed);
    await sleep(1500);
    await openVia(page, ALPHA);
    await sleep(600);
    const a = await view(page);
    const delivered = transcriptText(ALPHA).includes(tok);
    check('S2: the text typed in ALPHA is not lost (delivered, or back in ALPHA\'s composer)',
      delivered || a.composer.includes(tok), { delivered, composer: a.composer.slice(0, 80) });
    const atok = `S2AMSG${Date.now().toString(36)}`;
    await typeEnter(page, `${atok} typed in ALPHA`);
    const l2 = await waitLanded(atok);
    check('S2: back on ALPHA, ALPHA\'s composer sends to ALPHA', l2.alpha && !l2.bravo, l2);
    await sleep(1500);
  }

  if (legs.includes('S3')) {
    console.log('\n== S3 — BRAVO driving, scratch server restarts, tab recovers; another client runs ALPHA');
    await openVia(page, BRAVO);
    await sleep(400);
    const pre = `S3PRE${Date.now().toString(36)}`;
    await typeEnter(page, `${pre} typed in BRAVO`);
    await waitLanded(pre);
    await sleep(800);
    await stopServer();
    await sleep(1500);
    startServer();
    if (!(await waitHealth())) throw new Error('scratch server did not come back');
    // let the tab notice and recover (BUG-278 drop recovery)
    await sleep(6000);
    const tok = `S3TOK${Date.now().toString(36)}`;
    const watching = watchPane(page, BRAVO, tok, 6000);
    await otherClientTurn(ALPHA, `QUIET_THEN_REPLY:${tok};QUIET:800 another client after restart`);
    const seen = await watching;
    const v = await view(page);
    check('S3: after a server restart, BRAVO view never shows ALPHA\'s live turn', seen.length === 0 && !seen.relabelled.length && v.current === BRAVO, { seenAtMs: seen.slice(0, 5), relabelled: seen.relabelled.slice(0, 2), current: v.current });
    const mtok = `S3MSG${Date.now().toString(36)}`;
    await typeEnter(page, `${mtok} typed in BRAVO after restart`);
    const landed = await waitLanded(mtok, 25000);
    check('S3: after a server restart, BRAVO\'s composer sends to BRAVO', landed.bravo && !landed.alpha, landed);
  }

  check('no uncaught page errors', consoleErrs.length === 0, consoleErrs.slice(0, 3));
  await browser.close();
  proxy.close();
}

try {
  await main();
} catch (e) {
  console.error(`HARNESS ERROR: ${e?.stack ?? e}`);
  fail++; failures.push(`harness: ${e?.message ?? e}`);
} finally {
  await stopServer();
  if (!ARGV.includes('--keep')) { try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* */ } }
}
console.log(`\n${pass} passed, ${fail} failed${failures.length ? `\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(fail ? 1 : 0);
