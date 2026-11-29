#!/usr/bin/env node
/**
 * BUG-302 — a message sent on reconnect is delivered AND queued, so the model
 * receives it twice ("it schedules the same message twice").
 *
 * THE USER'S REALITY, driven end to end: a REAL headless browser against a REAL
 * scratch server (isolated CLAUDE_STATION_DATA / CLAUDE_PROJECTS_DIR /
 * CLAUDE_CONFIG_DIR / CODEX_HOME — never the live service) with the
 * schema-validated fake `codex app-server` as the engine (the only synthetic
 * piece; declared). The browser talks through a TCP proxy that can cut every
 * socket (a reconnect) or swallow a WebSocket's server→client bytes after the
 * prompt frame (a dropped ack). Nothing in the page is mocked.
 *
 * Delivery is COUNTED where it lands: user entries in the session's transcript
 * on the scratch server's disk carrying the leg's token. The property is
 * "exactly once" — two is the bug, zero (with the text nowhere in the composer
 * or queue) is a loss.
 *
 *   L1  the producer: another device drives an idle session; this tab opens it
 *       on a slow link and presses Enter before its own promptless join lands,
 *       so the Enter IS a prompt-bearing resume-start into the running bridge.
 *       Pre-fix the ack said busy (the send had just opened the turn) without
 *       promptDelivered, the tab moved the text into the outbox, and the outbox
 *       sent it again at the pause.
 *   L2  a send during a running turn (queued), with every socket cut right after
 *       Enter (the phone case: the outbox POST and the socket die together).
 *   L3  two tabs on one session, both holding the queued message (shared
 *       pending store), both reconnect.
 *   L4  the ack dropped: the start frame reaches the server, its ack never
 *       reaches the tab, the socket dies; the tab recovers.
 *   L5  the identity chokepoint over the real HTTP route: an outbox row carrying
 *       the identity of a message the session already holds is settled
 *       `already-delivered`, never sent; two requests with one identity are one
 *       row; a row with a fresh identity is still delivered (nothing lost).
 *   L6  anti-regression: a start into a BUSY session is still queued and
 *       delivered exactly once at the pause.
 *
 *   node scripts/verify-bug-302-double-delivery.mjs            # the working tree
 *   node scripts/verify-bug-302-double-delivery.mjs --broken   # must-FAIL witness: a scratch copy with the fix removed
 */
import { spawn, spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as net from 'node:net';
import { chromium } from '@playwright/test';
import { isolatedServerEnv } from './lib/station-boot.mjs';
import { mkdtempScratch } from './lib/scratch.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const FAKE = path.join(ROOT, 'scripts', 'fixtures', 'codex-fake-app-server.mjs');
const BRAVE = process.env.QA_BRAVE_PATH ?? '/usr/bin/brave';
const ARGV = process.argv.slice(2);
const BROKEN = ARGV.includes('--broken');
const ONLY = (ARGV.find((a) => a.startsWith('--only=')) ?? '').slice('--only='.length) || null;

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

const tmpRoot = mkdtempScratch('bug302-');
const SCRATCH = typeof tmpRoot === 'string' ? tmpRoot : tmpRoot.dir;
const DATA = path.join(SCRATCH, 'data');
const WORK = path.join(SCRATCH, 'work');
const CFG = path.join(SCRATCH, 'claude-config');
const CODEX_HOME = path.join(SCRATCH, 'codex-home');
for (const d of [DATA, WORK, path.join(CFG, 'projects'), CODEX_HOME]) fs.mkdirSync(d, { recursive: true });

/*
 * --broken: a scratch copy of the tree with the BUG-302 fix removed by exact
 * anchored replacement. Each anchor MUST be present or the harness throws, so it
 * can never silently run the fixed tree. The client is left as is: the broken
 * server ignores the identity it sends, which is exactly the pre-fix server.
 */
function buildBrokenTree() {
  const dst = path.join(SCRATCH, 'broken');
  fs.mkdirSync(dst);
  const rc = spawnSync('cp', ['-a', path.join(ROOT, 'src'), path.join(ROOT, 'scripts'), path.join(ROOT, 'public'),
    path.join(ROOT, 'package.json'), path.join(ROOT, 'tsconfig.json'), dst], { stdio: 'inherit' });
  if (rc.status !== 0) throw new Error('cp of tree failed');
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dst, 'node_modules'));
  fs.mkdirSync(path.join(dst, 'docs'));
  for (const name of fs.readdirSync(path.join(ROOT, 'docs'))) {
    if (name === 'bugs') continue;
    const r2 = spawnSync('cp', ['-a', path.join(ROOT, 'docs', name), path.join(dst, 'docs', name)], { stdio: 'inherit' });
    if (r2.status !== 0) throw new Error(`cp of docs/${name} failed`);
  }
  const edit = (rel, pairs) => {
    const f = path.join(dst, rel);
    let s = fs.readFileSync(f, 'utf8');
    for (const [a, b] of pairs) {
      if (!s.includes(a)) throw new Error(`broken-mode anchor missing in ${rel} — update this harness:\n  ${a}`);
      s = s.replace(a, b);
    }
    fs.writeFileSync(f, s);
  };
  edit(path.join('src', 'server', 'index.ts'), [
    // (1) the idle-reattach ack no longer says the prompt was delivered (pre-fix ack)
    ['reattach(running, { promptDelivered: true, ...(startUuid && sent.uuid !== startUuid ? { uuid: sent.uuid } : {}) });',
     'reattach(running, startUuid && sent.uuid !== startUuid ? { uuid: sent.uuid } : {}); /* BUG-302 removed (witness) */'],
  ]);
  edit(path.join('src', 'server', 'outbox.ts'), [
    // (2) the pump's identity chokepoint
    ['  if (!start && wiring.holdsMessage) {', '  if (false as boolean) { /* BUG-302 chokepoint removed (witness) */'],
    // (3) create-time one-row-per-identity
    ['  if (msgUuid && !req.discard) {', '  if ((false as boolean) && msgUuid) { /* BUG-302 create dedupe removed (witness) */'],
  ]);
  return { entry: path.join(dst, 'src', 'server', 'index.ts'), cwd: dst };
}

let srv = null;
let serverPort = 0, proxyPort = 0;
let ENTRY = path.join(ROOT, 'src', 'server', 'index.ts'), CWD = ROOT;
const srvLog = [];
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
  const child = spawn(process.execPath, [ENTRY], { cwd: CWD, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const take = (d) => { const s = String(d); srvLog.push(s); if (process.env.CS_VERBOSE) process.stderr.write(`  [srv] ${s}`); };
  child.stdout?.on('data', take);
  child.stderr?.on('data', take);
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
 * The proxy. `killAll()` cuts every flow (HTTP and WS) — a network drop.
 * `armAckDrop(minBytes)`: the NEXT WebSocket flow that sends a client chunk of at
 * least `minBytes` (the padded prompt frame — hello is small) forwards that
 * chunk, swallows every server→client byte from then on (the ack never
 * arrives), and is cut 600 ms later.
 */
function startProxy() {
  const ctl = { pairs: new Set(), ackDrop: 0, ackDropped: 0, halfOpen: new Set(), httpDelayMs: 0, wsDelayMs: 0 };
  const s = net.createServer((client) => {
    const up = net.connect(serverPort, '127.0.0.1');
    const pair = { client, up, ws: false, black: false, half: false };
    ctl.pairs.add(pair);
    let first = true;
    const end = () => {
      ctl.pairs.delete(pair);
      try { client.destroy(); } catch { /* */ }
      // a half-open flow keeps the SERVER's side open and silent (a phone that lost its network)
      if (pair.half) ctl.halfOpen.add(up); else { try { up.destroy(); } catch { /* */ } }
    };
    let hold = 0;
    client.on('data', (d) => {
      if (first) {
        first = false; pair.ws = /upgrade:\s*websocket/i.test(d.toString('latin1'));
        // a slow network on wake: plain HTTP requests (the tab's recovery reads) crawl
        if (!pair.ws && ctl.httpDelayMs > 0) hold = Date.now() + ctl.httpDelayMs;
        // a slow mobile link: a NEW WebSocket's server→client bytes (its open, its acks) arrive late
        if (pair.ws && ctl.wsDelayMs > 0) pair.downUntil = Date.now() + ctl.wsDelayMs;
      }
      if (hold > Date.now()) { const w = hold - Date.now(); setTimeout(() => { try { up.write(d); } catch { /* */ } }, w); return; }
      else if (pair.ws && ctl.ackDrop && d.length >= ctl.ackDrop && !pair.black) {
        ctl.ackDrop = 0; ctl.ackDropped++;
        pair.black = true;
        try { up.write(d); } catch { /* */ }
        setTimeout(end, 600);
        return;
      }
      try { up.write(d); } catch { /* */ }
    });
    up.on('data', (d) => {
      if (pair.black || pair.half) return;
      const w = (pair.downUntil ?? 0) - Date.now();
      if (w > 0) { setTimeout(() => { if (!pair.black && !pair.half) { try { client.write(d); } catch { /* */ } } }, w); return; }
      try { client.write(d); } catch { /* */ }
    });
    for (const x of [client, up]) { x.on('error', end); x.on('close', end); }
  });
  s.listen(proxyPort, '127.0.0.1');
  ctl.killAll = () => { for (const p of [...ctl.pairs]) { try { p.client.destroy(); p.up.destroy(); } catch { /* */ } ctl.pairs.delete(p); } };
  /* the TAB loses its sockets; the server's ends stay open and silent until its heartbeat notices */
  ctl.dropClientSide = () => { for (const p of [...ctl.pairs]) { p.half = true; try { p.client.destroy(); } catch { /* */ } } };
  ctl.close = () => { try { s.close(); } catch { /* */ } ctl.killAll(); for (const u of ctl.halfOpen) { try { u.destroy(); } catch { /* */ } } };
  return ctl;
}

/* A raw WS client — "another device" that drives a session, then goes away. */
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
          const fatal = sl.find((f) => f.t === 'error' && f.code !== 'runtime-check-pending' && !f.advisory && f.fatal !== false); // an advisory (e.g. memory-unify) is not a refusal
          if (fatal) throw new Error(`start refused: ${JSON.stringify(fatal)}`);
          await sleep(100);
        }
      }
      return null;
    },
    /* the device vanishes WITHOUT a close (sleep, network loss): the bridge stays, detached */
    vanish() { try { ws.terminate(); } catch { /* */ } },
  };
}

function transcriptFile(sid) {
  const base = path.join(DATA, 'transcripts', 'openai');
  let dirs = [];
  try { dirs = fs.readdirSync(base); } catch { return null; }
  for (const d of dirs) { const f = path.join(base, d, `${sid}.jsonl`); if (fs.existsSync(f)) return { file: f, dir: d }; }
  return null;
}
/* User entries in the session's transcript carrying `token` — each one is a delivery to the model. */
function deliveries(sid, token) {
  const t = transcriptFile(sid);
  if (!t) return [];
  const out = [];
  for (const line of fs.readFileSync(t.file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    const role = o?.message?.role ?? o?.type;
    if (role !== 'user') continue;
    if (JSON.stringify(o.message ?? o).includes(token)) out.push({ uuid: o.uuid ?? null, queued: /\[Queued /.test(JSON.stringify(o.message ?? o)) });
  }
  return out;
}

let projectId = '';
const route = (sid) => `#/project/${encodeURIComponent(projectId)}/session/${encodeURIComponent(sid)}`;

/* A real session whose driving device then vanishes without a goodbye (an idle bridge then closes; a busy one detaches). */
async function detachedSession(label) {
  const c = await openWs();
  c.send({ type: 'hello', key: crypto.randomBytes(32).toString('hex') });
  const ack = await c.startAcked({ type: 'start', projectId, prompt: `${label} session — say hi` });
  const init = await c.waitFor((f) => f.t === 'session-init' && f.sessionId);
  await c.waitFor((f) => f.t === 'turn-end', 30000);
  await sleep(300);
  c.vanish();
  if (!ack || !init) throw new Error(`could not create ${label}`);
  await sleep(800);
  return init.sessionId;
}

async function openPage(ctx, sid, { settleMs = 1200 } = {}) {
  const page = await ctx.newPage();
  page.__errs = [];
  page.on('pageerror', (e) => page.__errs.push(String(e)));
  if (process.env.B302_DEBUG) {
    page.on('websocket', (w) => {
      const id = Math.random().toString(36).slice(2, 6);
      w.on('framesent', (f) => console.log(`    [ws ${id}] >> ${String(f.payload).slice(0, 180)}`));
      w.on('framereceived', (f) => { const t = String(f.payload); if (!/"t":"(text|delta|thinking|replay)/.test(t)) console.log(`    [ws ${id}] << ${t.slice(0, 180)}`); });
    });
  }
  await page.goto(`http://127.0.0.1:${proxyPort}/${route(sid)}`);
  await page.waitForFunction(() => window.__station && document.querySelector('#prompt'), undefined, { timeout: 30000 });
  await page.waitForFunction((s) => window.__station.state.current?.sessionId === s
    && !(document.querySelector('#panes')?.textContent ?? '').includes('reading the transcript'), sid, { timeout: 20000 });
  await sleep(settleMs);
  return page;
}
/*
 * Observed (outside BUG-302, recorded in its log): after a cut during a queued
 * send, a tab can come back live with the "connection dropped — Reconnect and
 * resume" bar still covering the composer. A user clicks the button; so does this.
 */
const staleDropBars = [];
async function clearStaleDropBar(page) {
  const bar = await page.evaluate(() => ({ dropped: !document.querySelector('#dropped')?.hidden, live: !!window.__station?.state?.live })).catch(() => null);
  if (!bar?.dropped) return;
  staleDropBars.push(bar);
  await page.click('#reconnectBtn').catch(() => {});
  await page.waitForFunction(() => document.querySelector('#dropped')?.hidden && window.__station?.state?.live, undefined, { timeout: 20000 }).catch(() => {});
  await sleep(500);
}
async function typeEnter(page, text) {
  await page.bringToFront();
  await clearStaleDropBar(page);
  try { await page.fill('#prompt', text, { timeout: 15000 }); }
  catch (e) { if (process.env.B302_SHOT) await page.screenshot({ path: process.env.B302_SHOT }); throw e; }
  await page.focus('#prompt');
  await page.keyboard.press('Enter');
}
async function tabState(page) {
  return page.evaluate(() => ({
    composer: document.querySelector('#prompt')?.value ?? '',
    queue: (window.__station?.state?.queue ?? []).map((q) => ({ state: q.state, text: String(q.text ?? '').slice(0, 60) })),
    live: !!window.__station?.state?.live,
    busy: !!window.__station?.state?.busy,
    fine: document.querySelector('#fine')?.textContent ?? '',
  })).catch(() => null);
}
async function outboxRows(sid) {
  try { const r = await (await fetch(`http://127.0.0.1:${serverPort}/api/outbox?session=${encodeURIComponent(sid)}`)).json(); return r.rows ?? []; } catch { return []; }
}
/* Wait until `token` has landed and the session has been quiet for `settleMs` (a second copy would have gone by then). */
async function settle(sid, token, { atLeast = 1, ms = 30000, settleMs = 6000 } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms && deliveries(sid, token).length < atLeast) await sleep(200);
  // the outbox delivers at the pause; give it every chance to send a second copy
  let last = deliveries(sid, token).length, quietSince = Date.now();
  while (Date.now() - quietSince < settleMs && Date.now() - t0 < ms + settleMs * 3) {
    await sleep(300);
    const n = deliveries(sid, token).length;
    if (n !== last) { last = n; quietSince = Date.now(); }
  }
  return deliveries(sid, token);
}
/* "not lost": delivered, or still offered to the user (composer / queue / outbox rows not settled) */
async function stillHeld(pages, sid, token) {
  for (const p of pages) { const s = await tabState(p); if (s && (s.composer.includes(token) || s.queue.some((q) => q.text.includes(token)))) return true; }
  return (await outboxRows(sid)).some((r) => String(r.text ?? '').includes(token) && !['delivered', 'discarded'].includes(r.state));
}

async function main() {
  if (BROKEN) { const b = buildBrokenTree(); ENTRY = b.entry; CWD = b.cwd; }
  serverPort = await freePort();
  proxyPort = await freePort();
  const proxy = startProxy();
  startServer();
  if (!(await waitHealth())) throw new Error('scratch server never became healthy');
  const reg = await (await fetch(`http://127.0.0.1:${serverPort}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hostPath: WORK, name: 'b302', isolation: 'direct' }),
  })).json();
  projectId = reg.project?.id;
  if (!projectId) throw new Error(`register failed: ${JSON.stringify(reg)}`);
  await fetch(`http://127.0.0.1:${serverPort}/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ settings: { provider: 'openai', model: null, permissionMode: 'bypassPermissions' } }),
  });
  console.log(`tree: ${BROKEN ? 'BROKEN (fix removed — must FAIL)' : 'working tree'}`);

  const browser = await chromium.launch({ headless: true, ...(fs.existsSync(BRAVE) ? { executablePath: BRAVE } : {}) });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pages = [];
  const legs = ONLY ? ONLY.split(',') : ['L1', 'L2', 'L3', 'L4', 'L5', 'L6'];
  let s1 = null, page1 = null;

  if (legs.some((l) => ['L1', 'L2', 'L3', 'L5', 'L6'].includes(l))) {
    s1 = await detachedSession('ONE');
    check('PRECONDITION: a real session exists on the scratch server', !!transcriptFile(s1), { s1 });
    page1 = await openPage(ctx, s1); pages.push(page1);
    const st = await tabState(page1);
    check('PRECONDITION: the tab shows the session (its device went away, so it does not drive it yet)', st && !st.live, st);
  }

  if (legs.includes('L1')) {
    console.log('\n== L1 — another device drives the idle session; this tab opens it on a slow link and presses Enter before its own join lands');
    const c = await openWs();
    c.send({ type: 'hello', key: crypto.randomBytes(32).toString('hex') });
    const s0 = await (async () => {
      await c.startAcked({ type: 'start', projectId, prompt: 'L1 session on the other device — say hi' });
      const init = await c.waitFor((f) => f.t === 'session-init' && f.sessionId);
      await c.waitFor((f) => f.t === 'turn-end', 30000);
      return init?.sessionId;
    })();
    await sleep(500);
    // the user presses Enter as soon as the transcript is on screen — before the
    // tab's own promptless join has landed, so the Enter is a prompt-bearing join
    proxy.wsDelayMs = 2500;
    const pageL1 = await openPage(ctx, s0, { settleMs: 0 }); pages.push(pageL1);
    const pre = await tabState(pageL1);
    const tok = `L1TOK${Date.now().toString(36)}`;
    await typeEnter(pageL1, `${tok} the message`);
    proxy.wsDelayMs = 0;
    check('L1: PRECONDITION at Enter the tab did not drive the running session yet', pre && !pre.live && !pre.busy, pre);
    const d = await settle(s0, tok);
    const st = await tabState(pageL1);
    check('L1: the message reaches the model exactly once', d.length === 1, { deliveries: d, fine: st?.fine });
    check('L1: it is not left in the composer to be sent again', !(st?.composer ?? '').includes(tok), { composer: st?.composer });
    c.vanish();
  }

  if (legs.includes('L2')) {
    console.log('\n== L2 — a send during a running turn, every socket cut right after Enter');
    const st0 = await tabState(page1);
    if (!st0?.live) { await typeEnter(page1, 'L2 warmup'); await settle(s1, 'L2 warmup', { settleMs: 1500 }); }
    const long = `L2LONG${Date.now().toString(36)}`;
    await typeEnter(page1, `QUIET_THEN_REPLY:${long};QUIET:7000 long turn`);
    await sleep(1500);
    const tok = `L2TOK${Date.now().toString(36)}`;
    await typeEnter(page1, `${tok} sent while the turn runs`);
    await sleep(40);
    proxy.killAll();
    const d = await settle(s1, tok, { ms: 45000, settleMs: 8000 });
    check('L2: the message sent during the turn reaches the model exactly once across the reconnect',
      d.length === 1 || (d.length === 0 && await stillHeld(pages, s1, tok)), { deliveries: d, tab: await tabState(page1) });
    check('L2: it is delivered (not just held) once the turn ends', d.length >= 1, { deliveries: d.length });
  }

  if (legs.includes('L3')) {
    console.log('\n== L3 — two tabs on one session, both holding the queued message, both reconnect');
    const long = `L3LONG${Date.now().toString(36)}`;
    await typeEnter(page1, `QUIET_THEN_REPLY:${long};QUIET:9000 long turn`);
    await sleep(1500);
    const tok = `L3TOK${Date.now().toString(36)}`;
    await typeEnter(page1, `${tok} queued in tab one`);
    await sleep(800);
    // a second tab (the same browser: one sender key, one shared pending store) opens the
    // session and shows the queued row; then every socket is cut
    const page2 = await openPage(ctx, s1, { settleMs: 1500 }); pages.push(page2);
    const seen2 = await tabState(page2);
    proxy.killAll();
    await sleep(500);
    await page2.reload().catch(() => {});
    const d = await settle(s1, tok, { ms: 45000, settleMs: 8000 });
    check('L3: PRECONDITION the second tab holds the queued message too', (seen2?.queue ?? []).some((q) => q.text.includes(tok)), seen2?.queue);
    check('L3: with two tabs holding it, the queued message reaches the model exactly once',
      d.length === 1, { deliveries: d, tab2SawQueue: seen2?.queue });
  }

  if (legs.includes('L4')) {
    console.log('\n== L4 — the start\'s ack is dropped and the socket dies; the tab recovers');
    const s4 = await detachedSession('FOUR');
    const page4 = await openPage(ctx, s4); pages.push(page4);
    const tok = `L4TOK${Date.now().toString(36)}`;
    proxy.ackDrop = 1500;
    await typeEnter(page4, `${tok} ${'padding '.repeat(260)}`);
    const t0 = Date.now();
    while (!proxy.ackDropped && Date.now() - t0 < 10000) await sleep(100);
    const armed = proxy.ackDropped > 0;
    proxy.ackDrop = 0;
    const d = await settle(s4, tok, { ms: 40000, settleMs: 10000 });
    const held = d.length === 0 && await stillHeld(pages, s4, tok);
    check('L4: PRECONDITION the prompt frame reached the server and its ack was swallowed', armed, { ackDropped: proxy.ackDropped });
    check('L4: after a dropped ack + reconnect the message is not delivered twice', d.length <= 1, { deliveries: d });
    check('L4: … and not lost (delivered once, or still offered to the user)', d.length === 1 || held, { deliveries: d.length, held, tab: await tabState(page4) });
  }

  if (legs.includes('L5')) {
    console.log('\n== L5 — the outbox\'s identity chokepoint over the real HTTP route');
    const tok = `L5TOK${Date.now().toString(36)}`;
    await typeEnter(page1, `${tok} delivered once`);
    const d0 = await settle(s1, tok, { settleMs: 2500 });
    const uuid = d0[0]?.uuid;
    const tf = transcriptFile(s1);
    const post = async (body) => (await fetch(`http://127.0.0.1:${serverPort}/api/outbox`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: s1, dir: tf?.dir, project: projectId, origin: 'queued', ...body }),
    })).json();
    const a = await post({ nonce: `n-${crypto.randomUUID()}`, text: `${tok} delivered once`, uuid });
    const b = await post({ nonce: `n-${crypto.randomUUID()}`, text: `${tok} delivered once`, uuid });
    const d = await settle(s1, tok, { settleMs: 6000 });
    const rows = (await outboxRows(s1)).filter((r) => String(r.text ?? '').includes(tok));
    check('L5: PRECONDITION the delivered message has a canonical identity in the transcript', typeof uuid === 'string' && /^[0-9a-f-]{36}$/i.test(uuid), { uuid });
    check('L5: two requests carrying one identity are ONE row', a?.row?.id && a.row.id === b?.row?.id, { a: a?.row?.id, b: b?.row?.id, bCreated: b?.created });
    check('L5: a row standing in for a message the session already holds is never sent again', d.length === 1, { deliveries: d.length });
    // the view drops settled rows; the server's own log line names the row it settled by identity
    const settledLine = srvLog.join('').split('\n').find((l) => l.includes('BUG-302') && a?.row?.id && l.includes(a.row.id) && l.includes('settled as delivered')) ?? null;
    check('L5: … and is settled delivered (identity match), not left pending', rows.every((r) => r.state === 'delivered') && !!settledLine,
      { viewRows: rows.map((r) => ({ state: r.state, via: r.via })), settledLine: settledLine?.slice(0, 160) ?? null });
    // nothing lost: a row with a FRESH identity (a new message) is still delivered
    const tok2 = `L5NEW${Date.now().toString(36)}`;
    await post({ nonce: `n-${crypto.randomUUID()}`, text: `${tok2} a new message`, uuid: crypto.randomUUID() });
    const d2 = await settle(s1, tok2, { settleMs: 3000 });
    check('L5: a row with a fresh identity is delivered exactly once (the chokepoint loses nothing)', d2.length === 1, { deliveries: d2.length });
    // an EDITED row is a new message: its old identity (already in the session) goes with the old words.
    // A message sent directly (no row) whose ack the client lost; the client queues it under the same
    // identity while a turn runs; the user edits the queued row before the pause.
    const tokX = `L5X${Date.now().toString(36)}`;
    await typeEnter(page1, `${tokX} sent directly`);
    const dX = await settle(s1, tokX, { settleMs: 2000 });
    const uuidX = dX[0]?.uuid;
    const long = `L5LONG${Date.now().toString(36)}`;
    await typeEnter(page1, `QUIET_THEN_REPLY:${long};QUIET:6000 long turn`);
    await sleep(1200);
    const held = await post({ nonce: `n-${crypto.randomUUID()}`, text: `${tokX} sent directly`, uuid: uuidX });
    const tokE = `L5EDIT${Date.now().toString(36)}`;
    const edited = await (await fetch(`http://127.0.0.1:${serverPort}/api/outbox/edit`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: s1, id: held?.row?.id, text: `${tokE} the edited words` }),
    })).json().catch(() => null);
    const dE = await settle(s1, tokE, { ms: 40000, settleMs: 4000 });
    check('L5: PRECONDITION the row was queued (a turn was running) under an identity the session holds', held?.created === true && held?.row?.state === 'queued' && !!uuidX,
      { created: held?.created, state: held?.row?.state, uuidX });
    check('L5: an edited queued row (new words, old identity dropped) is delivered exactly once; the old words are not sent again',
      dE.length === 1 && deliveries(s1, tokX).length === 1,
      { editOk: !!edited && !edited.error, editedDeliveries: dE.length, originalDeliveries: deliveries(s1, tokX).length });
    // r3 (IV run c9c9dee3, REACHABLE): a QUEUED-only send (never delivered) is edited; a replay of the PRE-EDIT send
    // under a fresh nonce (another tab, a requeue) must fold into the edited row — never re-create the words the
    // user edited away, which the identity chokepoint cannot catch because the session does not hold them.
    const longR = `L5RLONG${Date.now().toString(36)}`;
    await typeEnter(page1, `QUIET_THEN_REPLY:${longR};QUIET:6000 long turn`);
    await sleep(1200);
    const tokQ = `L5Q${Date.now().toString(36)}`, uuidQ = crypto.randomUUID();
    const q = await post({ nonce: `n-${crypto.randomUUID()}`, text: `${tokQ} the words before the edit`, uuid: uuidQ });
    const tokR = `L5REDIT${Date.now().toString(36)}`;
    const editR = await (await fetch(`http://127.0.0.1:${serverPort}/api/outbox/edit`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: s1, id: q?.row?.id, text: `${tokR} the words after the edit` }),
    })).json().catch(() => null);
    const replay = await post({ nonce: `n-${crypto.randomUUID()}`, text: `${tokQ} the words before the edit`, uuid: uuidQ });
    const dR = await settle(s1, tokR, { ms: 40000, settleMs: 4000 });
    const dQ = deliveries(s1, tokQ);
    check('L5r3: PRECONDITION the pre-edit send was queued (not delivered) and the edit was accepted',
      q?.created === true && q?.row?.state === 'queued' && !!editR && !editR.error, { created: q?.created, state: q?.row?.state, edit: editR?.error ?? 'ok' });
    check('L5r3: a replay of the pre-edit identity under a fresh nonce is the EDITED row, not a new one',
      replay?.created === false && replay?.row?.id === q?.row?.id, { replayCreated: replay?.created, replayRow: replay?.row?.id, editedRow: q?.row?.id });
    check('L5r3: the edited words are delivered once and the words edited away are never sent',
      dR.length === 1 && dQ.length === 0, { editedDeliveries: dR.length, preEditDeliveries: dQ.length });
  }

  if (legs.includes('L6')) {
    console.log('\n== L6 — anti-regression: a start into a BUSY session is queued and delivered once');
    const s6 = await detachedSession('SIX');
    // another device starts a long turn and vanishes mid-turn
    const c = await openWs();
    c.send({ type: 'hello', key: crypto.randomBytes(32).toString('hex') });
    const long = `L6LONG${Date.now().toString(36)}`;
    await c.startAcked({ type: 'start', projectId, prompt: `QUIET_THEN_REPLY:${long};QUIET:7000 long`, resumeSessionId: s6 });
    await sleep(800);
    c.vanish();
    const page6 = await openPage(ctx, s6); pages.push(page6);
    const tok = `L6TOK${Date.now().toString(36)}`;
    await typeEnter(page6, `${tok} sent into a busy session`);
    await sleep(1500);
    const early = deliveries(s6, tok).length;
    const d = await settle(s6, tok, { ms: 45000, settleMs: 8000 });
    check('L6: not handed into the running turn (held until the pause)', early === 0 || deliveries(s6, long).length >= 1, { earlyDeliveries: early });
    check('L6: delivered exactly once at the pause', d.length === 1, { deliveries: d });
  }

  const errs = pages.flatMap((p) => p.__errs);
  check('no uncaught page errors', errs.length === 0, errs.slice(0, 3));
  if (staleDropBars.length) console.log(`\n  NOTE (not BUG-302): ${staleDropBars.length} time(s) a tab showed the "connection dropped" bar over its composer — live at the time: ${staleDropBars.map((x) => x.live).join(',')}; cleared by clicking Reconnect and resume`);
  const settledLog = srvLog.join('').split('\n').filter((l) => l.includes('BUG-302')).slice(0, 4);
  console.log(`\n  server BUG-302 log lines (${settledLog.length}): ${settledLog.join(' | ').slice(0, 400)}`);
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
  else console.log(`kept: ${SCRATCH}`);
}
console.log(`\n${pass} passed, ${fail} failed${failures.length ? `\n  - ${failures.join('\n  - ')}` : ''}`);
process.exit(fail ? 1 : 0);
