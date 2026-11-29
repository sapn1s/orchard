#!/usr/bin/env node
/**
 * verify-bug-313-two-device-live.mjs — the r4 IV break, as a standing proof.
 *
 * The author's browser-sync test always opens a FRESH device context AFTER each
 * change, so it only ever proves a reopen converges. The user's reported reality
 * is TWO devices with the SAME idle session open AT ONCE (phone + PC), one toggles,
 * and the OTHER must reflect it with NO reload — and a stale device must still be
 * able to change the mode, never deadlock on a stale rev.
 *
 * This drives TWO browser contexts (two devices) kept open on the same detached
 * session simultaneously:
 *   P1  A turns skip ON  → B (no reload) shows ON within a few seconds.
 *   P2  B turns skip OFF → A (no reload) shows OFF.
 *   P3  a device holding a STALE rev clicks → its write recovers (adopts the fresh
 *       rev, re-applies once) instead of 409-deadlocking forever.
 *   P4  a phone-width screenshot of B for visual review.
 *
 * Pre-fix (rounds 1–4): the POST route persists but never pushes, so B never learns
 * A's change without a reload; and finishPermMode drops the 409 currentRev so the
 * stale device re-sends the stale expectedRev forever. Both are REACHABLE in the
 * reported flow. This test FAILS on the pre-fix tree and PASSES on the fix.
 *
 * Toolchain identical to verify-bug-313-browser-sync.mjs (brave + playwright +
 * systemd-run user scope). Screenshots land in docs/bugs/assets/.
 *
 *   node scripts/verify-bug-313-two-device-live.mjs
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as net from 'node:net';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID, randomBytes } from 'node:crypto';
import { chromium } from 'playwright';
import { isolatedServerEnv } from './lib/station-boot.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const ENTRY = path.join(ROOT, 'src', 'server', 'index.ts');
const ASSETS = path.join(ROOT, 'docs', 'bugs', 'assets');
fs.mkdirSync(ASSETS, { recursive: true });
const BRAVE = process.env.VERIFY_ROUTING_BROWSER ?? process.env.QA_BRAVE_PATH ?? path.join(os.homedir(), '.local', 'bin', 'brave');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, name, observed) => { console.log(`  ${c ? 'PASS' : 'FAIL'}  ${name}${observed === undefined ? '' : `\n        observed: ${typeof observed === 'string' ? observed : JSON.stringify(observed)}`}`); c ? pass++ : fail++; };
async function freePort() { return new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }

if (spawnSync('systemd-run', ['--version']).status !== 0) { console.log('FAIL systemd-run is required (the driving browser must escape the agent cgroup to be a user caller)'); process.exit(1); }

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'bug313two-'));
const DATA = path.join(SCRATCH, 'data'), STORE = path.join(SCRATCH, 'store'), WORK = path.join(SCRATCH, 'work');
const PROF_U = path.join(SCRATCH, 'brave-user');
for (const d of [DATA, STORE, WORK, PROF_U]) fs.mkdirSync(d, { recursive: true });
const tag = randomBytes(3).toString('hex');

const FAKE = path.join(WORK, 'fake-claude.mjs');
fs.writeFileSync(FAKE, `process.stdin.resume();\n`);

let server = null; const braves = []; let userBrowser = null;
function killBrave(b) { try { for (const p of b.pids()) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } } } catch { /* gone */ } }
function cleanup() {
  for (const b of braves) killBrave(b);
  try { if (server && server.exitCode === null) process.kill(server.pid, 'SIGKILL'); } catch { /* gone */ }
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* best effort */ }
}
process.on('exit', cleanup);

const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;

async function recordOf(sid) {
  try { const r = await fetch(`${BASE}/api/sessions/${encodeURIComponent(sid)}/settings`); const d = await r.json(); return d.record; }
  catch { return undefined; }
}

async function launchBrowser(profile, { kind }) {
  const unit = kind === 'agent'
    ? `claude-station-host-b313-${tag}-${randomBytes(2).toString('hex')}`
    : `orchard-b313-user-${tag}-${randomBytes(2).toString('hex')}`;
  const braveArgs = ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--disable-extensions', '--window-size=1280,900', 'about:blank'];
  const argv = ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`, BRAVE, ...braveArgs];
  const child = spawn('systemd-run', argv, { stdio: ['ignore', 'ignore', 'pipe'] });
  const handle = { child, pids: () => { try { return spawnSync('pgrep', ['-f', profile], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number); } catch { return []; } } };
  braves.push(handle);
  let devPort = 0;
  for (let i = 0; i < 160 && !devPort; i++) { try { devPort = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { await sleep(250); } }
  if (!devPort) throw new Error(`brave (${kind}) never opened a devtools port`);
  return chromium.connectOverCDP(`http://127.0.0.1:${devPort}`);
}

const encOf = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
let projectId = null, encodedDir = null, WORK_PROJ = null;
function writeTranscript(sid, { ageSec = 3600 } = {}) {
  const dir = path.join(STORE, encodedDir); fs.mkdirSync(dir, { recursive: true });
  const ts = new Date(Date.now() - ageSec * 1000).toISOString();
  const lines = [
    { type: 'user', sessionId: sid, cwd: WORK_PROJ, timestamp: ts, uuid: `u-${sid}`, message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } },
    { type: 'assistant', sessionId: sid, cwd: WORK_PROJ, timestamp: ts, uuid: `a-${sid}`, message: { role: 'assistant', model: 'claude-haiku-4-5', content: [{ type: 'text', text: 'ok' }] } },
  ];
  const f = path.join(dir, `${sid}.jsonl`);
  fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const old = Date.now() - ageSec * 1000; fs.utimesSync(f, old / 1000, old / 1000);
}
const deepLink = (sid) => `${BASE}/#/project/${encodeURIComponent(projectId)}/session/${encodeURIComponent(sid)}?dir=${encodeURIComponent(encodedDir)}`;

async function openDevice(browser, sid) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.addInitScript(() => { try { localStorage.clear(); } catch { /* ignore */ } });
  await page.goto(deepLink(sid), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__station !== undefined, null, { timeout: 45000 });
  await page.waitForFunction((s) => window.__station.state.current?.sessionId === s, sid, { timeout: 60000 });
  return { ctx, page };
}
const skipState = (page) => page.evaluate(() => {
  const b = document.getElementById('skipBtn');
  return { hidden: !!b?.hidden, pressed: b?.getAttribute('aria-pressed') === 'true', followMode: window.__station.state.followPerm?.mode ?? null, followSrc: window.__station.state.followPerm?.source ?? null, rev: window.__station.state.followPerm?.rev ?? null };
});
async function clickSkip(page, wantMode) {
  await page.evaluate(() => document.getElementById('skipBtn').click());
  await page.waitForFunction((m) => window.__station.state.followPerm?.mode === m, wantMode, { timeout: 15000 }).catch(() => {});
  return skipState(page);
}
// wait up to `ms` for the page's toggle to reach `mode` WITHOUT a reload (push convergence)
async function waitMode(page, mode, ms = 8000) {
  try { await page.waitForFunction((m) => window.__station.state.followPerm?.mode === m, mode, { timeout: ms }); } catch { /* fall through to observe */ }
  return skipState(page);
}
const shot = async (page, name) => { try { await page.screenshot({ path: path.join(ASSETS, name) }); console.log(`        screenshot: ${path.join(ASSETS, name)}`); } catch (e) { console.log(`        (screenshot ${name} failed: ${e.message})`); } };

async function main() {
  WORK_PROJ = path.join(WORK, 'proj'); fs.mkdirSync(WORK_PROJ, { recursive: true });
  const env = isolatedServerEnv({ PORT: String(PORT), HOST: '127.0.0.1', CLAUDE_STATION_DATA: DATA, CLAUDE_PROJECTS_DIR: STORE, CLAUDE_STATION_CLAUDE_BIN: FAKE, CLAUDE_STATION_MCP_READY_TIMEOUT_MS: '0' });
  server = spawn(process.execPath, [ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
  let up = false;
  for (let i = 0; i < 200 && !up; i++) { try { const r = await fetch(`${BASE}/api/projects`); if (r.ok) up = true; } catch { await sleep(150); } }
  if (!up) throw new Error(`scratch server never came up:\n${log.slice(-1500)}`);

  const reg = await (await fetch(`${BASE}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hostPath: WORK_PROJ, name: 'bug313two', isolation: 'direct' }) })).json();
  projectId = reg.project?.id; encodedDir = reg.project?.encodedDir ?? encOf(WORK_PROJ);
  if (!projectId) throw new Error(`register failed: ${JSON.stringify(reg)}`);

  const S = randomUUID();
  writeTranscript(S); // idle beyond the live window: the only truth source is the record + the push
  userBrowser = await launchBrowser(PROF_U, { kind: 'user' });

  console.log('\n== both devices open the SAME idle session at once');
  const A = await openDevice(userBrowser, S);
  const B = await openDevice(userBrowser, S);
  const a0 = await skipState(A.page), b0 = await skipState(B.page);
  ok(!a0.pressed && !b0.pressed, 'setup: A and B both open and both read OFF (no record yet)', { a0, b0 });

  console.log('\n== P1: A turns skip ON; B (session still open, NO reload) must SEE it ON');
  const a1 = await clickSkip(A.page, 'bypassPermissions');
  ok(a1.pressed && a1.followMode === 'bypassPermissions', 'A: toggle ON after click', a1);
  const b1 = await waitMode(B.page, 'bypassPermissions');
  await shot(B.page, 'BUG-313-two-B-pushed-on.png');
  ok(b1.pressed && b1.followMode === 'bypassPermissions' && b1.followSrc === 'session-record',
    'P1 PUSH: B converges to ON with no reload (server broadcast)', b1);

  console.log('\n== P2: B turns skip OFF; A (NO reload) must converge to OFF');
  const b2 = await clickSkip(B.page, 'default');
  ok(!b2.pressed && b2.followMode === 'default', 'B: toggle OFF after click', b2);
  const a2 = await waitMode(A.page, 'default');
  ok(!a2.pressed && a2.followMode === 'default', 'P2 PUSH: A converges to OFF with no reload', a2);

  console.log('\n== P3: a STALE-rev device still changes the mode (no 409 deadlock)');
  // Force B to hold a stale rev, as it would during the race window before a push lands,
  // then have the user click. Pre-fix: finishPermMode drops the 409 currentRev, so every
  // retry re-sends the stale expectedRev and the record never moves. Post-fix: B adopts the
  // fresh rev from the 409 and re-applies once.
  const recBefore = await recordOf(S);
  await B.page.evaluate(() => { if (window.__station.state.followPerm) window.__station.state.followPerm.rev = 0; });
  const b3 = await clickSkip(B.page, 'bypassPermissions');
  await sleep(1500);
  const b3b = await skipState(B.page);
  const recAfter = await recordOf(S);
  ok(recAfter && recAfter.permissionMode === 'bypassPermissions' && recAfter.rev > recBefore.rev,
    'P3 RECOVER: the stale-rev write landed (record ON, rev advanced) — no deadlock', { recBefore, recAfter });
  ok(b3b.pressed && b3b.followMode === 'bypassPermissions', 'P3: B\'s own toggle agrees with the record after recovery', { b3, b3b });
  const a3 = await waitMode(A.page, 'bypassPermissions');
  ok(a3.pressed && a3.followMode === 'bypassPermissions', 'P3 PUSH: A converges to B\'s recovered change', a3);

  console.log('\n== P5: a DELAYED success response must not roll back a NEWER pushed record (IV r5)');
  // Bring both to a known baseline.
  await clickSkip(A.page, 'default');
  await waitMode(B.page, 'default');
  const base = await recordOf(S); // rev N, default
  // Hold A's next POST *response* (the write still lands server-side via route.fetch) until
  // B has made a newer change and pushed it to A — then release A's now-stale response.
  let releaseA;
  const aHeld = new Promise((r) => { releaseA = r; });
  await A.ctx.route('**/api/sessions/*/settings', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const resp = await route.fetch();           // performs the real write now (rev N+1, bypass)
    const bodyText = await resp.text();
    await aHeld;                                 // wait for B's newer write + push to reach A
    await route.fulfill({ response: resp, body: bodyText });
  });
  // A clicks bypass; its response is held. Wait until the record actually moved to N+1.
  const aClick = A.page.evaluate(() => document.getElementById('skipBtn').click());
  for (let i = 0; i < 60; i++) { const r = await recordOf(S); if (r && r.rev === base.rev + 1) break; await sleep(100); }
  // B makes a NEWER change (default), rev N+2, pushed to A.
  await waitMode(B.page, 'bypassPermissions'); // B first learns A's N+1 via push
  const b5 = await clickSkip(B.page, 'default');
  for (let i = 0; i < 60; i++) { const r = await recordOf(S); if (r && r.rev === base.rev + 2) break; await sleep(100); }
  // A has converged to the newer pushed record (default, N+2) over its watch socket.
  const a5pre = await waitMode(A.page, 'default');
  // Release A's HELD stale response (bypass, rev N+1). It must NOT roll A back.
  releaseA();
  await aClick.catch(() => {});
  await sleep(1500);
  const a5 = await skipState(A.page);
  await A.ctx.unroute('**/api/sessions/*/settings').catch(() => {});
  const recEnd = await recordOf(S);
  ok(b5.followMode === 'default', 'P5 setup: B\'s newer change landed (default)', { base, b5 });
  ok(a5.followMode === 'default' && !a5.pressed && a5.rev === base.rev + 2,
    'P5 MONOTONIC: A\'s delayed stale response did NOT roll it back — shows the newest record', { a5pre, a5, recEnd });

  console.log('\n== P6: a LATE /api/sessions/live poll carrying an OLDER rev must NOT roll a device back (r6 IV, poll path)');
  // Bring B to a known NEW record via a push: A sets bypass, rev M, pushed to B.
  await clickSkip(A.page, 'bypassPermissions');
  const b6 = await waitMode(B.page, 'bypassPermissions');
  const recNow = await recordOf(S); // rev M, bypass — the newest committed record
  ok(b6.followMode === 'bypassPermissions' && b6.rev === recNow.rev, 'P6 setup: B holds the newest record (ON)', { b6, recNow });
  // Doctor B's NEXT live poll to carry a STALE older row (OFF at rev M-1), exactly as a
  // /api/sessions/live snapshot FETCHED BEFORE A's write but arriving now would. The poll
  // path (noteFollowPerm → ingestPermRecord) must reject it by rev. Pre-fix noteFollowPerm
  // had no rev guard, so it clobbered followPerm and rolled B back to OFF (the r6 IV break).
  let servedStale = 0;
  await B.ctx.route('**/api/sessions/live', async (route) => {
    const resp = await route.fetch();
    let body; try { body = JSON.parse(await resp.text()); } catch { return route.fulfill({ response: resp }); }
    body.sessions = body.sessions || [];
    let row = body.sessions.find((x) => x.sessionId === S);
    if (!row) { row = { sessionId: S, dir: '', drivenByDashboard: false, busy: false }; body.sessions.push(row); }
    row.permissionMode = 'default';                 // the OLDER mode
    row.permissionModeSource = 'session-record';
    row.settingsRev = Math.max(0, (recNow.rev || 1) - 1); // the OLDER rev
    servedStale++;
    await route.fulfill({ response: resp, body: JSON.stringify(body) });
  });
  // Force a poll now (and let the 5s timer fire too), then let noteFollowPerm process it.
  await B.page.evaluate(() => window.__station.refreshLive?.());
  for (let i = 0; i < 80 && servedStale === 0; i++) await sleep(100);
  await sleep(1500);
  const a6b = await skipState(B.page);
  await B.ctx.unroute('**/api/sessions/live').catch(() => {});
  ok(servedStale > 0, 'P6: a stale older-rev live poll was served to B', { servedStale });
  ok(a6b.followMode === 'bypassPermissions' && a6b.rev === recNow.rev,
    'P6 MONOTONIC: the older poll row did NOT roll B back — B still shows the newest record', { a6b, recNow });

  console.log('\n== P7: a device that MISSED a push (watch socket DOWN at toggle) must converge on reconnect / on becoming visible (IV fe23a992 — the phone-asleep case)');
  // Bring both to a clean OFF baseline first.
  await clickSkip(A.page, 'default');
  await waitMode(B.page, 'default');
  // (a) WATCH-RECONNECT leg. Drop B's watch socket and HOLD it down: swap state.watchWs
  // for a sentinel so the socket's own `retry` (guarded by `watchWs !== ws`) does NOT
  // auto-reconnect. B now holds NO live subscription — exactly a phone whose tab socket
  // died while the screen was off.
  await B.page.evaluate(() => {
    const st = window.__station.state;
    const ws = st.watchWs;
    st.watchWs = { __sentinel: true, close() {} }; // not === ws, so retry() returns without reconnecting
    try { ws && ws.close(); } catch { /* already gone */ }
  });
  await sleep(300);
  // A toggles ON. The server broadcasts `session-perm` to the CURRENTLY-connected sockets;
  // B's is closed, so B MISSES it. An idle session has no live row for the poll to heal.
  const a7 = await clickSkip(A.page, 'bypassPermissions');
  ok(a7.pressed && a7.followMode === 'bypassPermissions', 'P7 setup: A armed bypass while B was socket-down', a7);
  await sleep(1500);
  const b7missed = await skipState(B.page);
  ok(!b7missed.pressed && b7missed.followMode !== 'bypassPermissions',
    'P7 setup: B MISSED the push while its socket was down (still OFF) — the gap is real', b7missed);
  // Now B's watch socket reconnects for real (phone wakes). Pre-fix: the open handler
  // re-reads only the account fact, never the permission record, so B stays stale forever
  // without a reload. Post-fix: the open handler calls refreshPermRecord() and B converges.
  await B.page.evaluate(() => { window.__station.state.watchWs = null; window.__station.watch(); });
  const b7 = await waitMode(B.page, 'bypassPermissions', 10000);
  await shot(B.page, 'BUG-313-two-B-reconnect-converge.png');
  ok(b7.pressed && b7.followMode === 'bypassPermissions' && b7.followSrc === 'session-record',
    'P7a RECONNECT RESYNC: B converges to ON on watch reconnect with no reload', b7);

  // (b) VISIBILITY leg. Same missed-push gap, but B's socket stays technically connected
  // (a suspended tab, not a dropped socket); the push never gets processed. On return to
  // the foreground (visibilitychange → visible) B must resync. Reset to OFF via a real push.
  await clickSkip(A.page, 'default');
  await waitMode(B.page, 'default');
  await B.page.evaluate(() => {
    const st = window.__station.state;
    const ws = st.watchWs;
    st.watchWs = { __sentinel: true, close() {} };
    try { ws && ws.close(); } catch { /* already gone */ }
  });
  await sleep(300);
  await clickSkip(A.page, 'bypassPermissions');
  await sleep(1200);
  const bVisMissed = await skipState(B.page);
  ok(!bVisMissed.pressed, 'P7b setup: B again missed the push (socket suspended)', bVisMissed);
  // The tab returns to the foreground. document.hidden is false in headless, so the real
  // visibilitychange handler fires refreshPermRecord().
  await B.page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  const bVis = await waitMode(B.page, 'bypassPermissions', 10000);
  ok(bVis.pressed && bVis.followMode === 'bypassPermissions',
    'P7b VISIBILITY RESYNC: B converges to ON when the tab becomes visible, no reload', bVis);
  // Restore B's real socket so later cleanup is clean.
  await B.page.evaluate(() => { window.__station.state.watchWs = null; window.__station.watch(); });

  console.log('\n== P8: attach-DURING-await TOCTOU — a passive resync/poll whose async read resolves AFTER the tab became the live driver must leave the attached tab alone (round-8 IV 01a212a9)');
  // `api` is a read-only ES-module namespace, so the TOCTOU is injected at the fetch
  // layer: a sentinel record carrying rev SENTINEL (999, far above any real server rev
  // ~11) is returned by the intercepted GET, and the intercept flips state.live=true to
  // model the tab ATTACHING to the live stream DURING the await. If the resync ingests
  // it, followPerm.rev becomes 999 and MONOTONICITY then LOCKS it there (no real lower-rev
  // push can displace it) — so "rev === 999 ever" is an unambiguous fingerprint of the
  // break, robust against legitimate background convergence to the true record.
  const SENTINEL = 999;
  // (a) RESYNC leg — refreshPermRecord(): pre-await `state.live` guard passes (B detached),
  // the GET is dispatched, and DURING the await the tab attaches. Pre-fix re-checked live
  // only BEFORE the await, so the sentinel was ingested (rev→999). Post-fix the chokepoint
  // re-checks live and drops it (noop-live).
  await B.page.evaluate((rev) => {
    const st = window.__station.state;
    st.live = false;
    st.followPerm = { sessionId: st.current.sessionId, mode: 'default', source: 'session-record', pendingNextTurn: null, rev: 10 };
    window.__b313real = window.__b313real || window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const method = (init && init.method) || 'GET';
      if (url.includes('/settings') && method === 'GET') {
        st.live = true; // the tab becomes the live stream owner mid-await
        return Promise.resolve(new Response(JSON.stringify({ record: { permissionMode: 'bypassPermissions', rev } }), { status: 200, headers: { 'content-type': 'application/json' } }));
      }
      return window.__b313real(input, init);
    };
  }, SENTINEL);
  const p8a = await B.page.evaluate(async () => {
    const st = window.__station.state;
    const before = { mode: st.followPerm?.mode ?? null, rev: st.followPerm?.rev ?? null };
    try { await window.__station.refreshPermRecord(); } finally { window.fetch = window.__b313real; st.live = false; }
    return { before, after: { mode: st.followPerm?.mode ?? null, rev: st.followPerm?.rev ?? null } };
  });
  ok(p8a.after.rev !== SENTINEL,
    'P8a RESYNC TOCTOU: a tab that ATTACHED during the settings GET never adopts the sentinel (resync suppressed while live)', p8a);

  // (b) POLL leg — refreshLive() → noteFollowPerm(): same shape via the live-sessions poll.
  await B.page.evaluate((rev) => {
    const st = window.__station.state;
    st.live = false;
    st.followPerm = { sessionId: st.current.sessionId, mode: 'default', source: 'session-record', pendingNextTurn: null, rev: 10 };
    const sid = st.current.sessionId, dir = st.current?.encodedDir || 'x';
    window.__b313real = window.__b313real || window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('/api/sessions/live')) {
        st.live = true;
        return Promise.resolve(new Response(JSON.stringify([{ sessionId: sid, dir, encodedDir: dir, permissionMode: 'bypassPermissions', settingsRev: rev }]), { status: 200, headers: { 'content-type': 'application/json' } }));
      }
      return window.__b313real(input, init);
    };
  }, SENTINEL);
  const p8b = await B.page.evaluate(async () => {
    const st = window.__station.state;
    const before = { mode: st.followPerm?.mode ?? null, rev: st.followPerm?.rev ?? null };
    try { await window.__station.refreshLive(); } finally { window.fetch = window.__b313real; st.live = false; }
    return { before, after: { mode: st.followPerm?.mode ?? null, rev: st.followPerm?.rev ?? null } };
  });
  ok(p8b.after.rev !== SENTINEL,
    'P8b POLL TOCTOU: a tab that ATTACHED during the live-sessions poll never adopts the sentinel (resync suppressed while live)', p8b);
  // Restore B to a converged, detached baseline so cleanup/screenshots are honest.
  await B.page.evaluate(() => { window.__station.state.followPerm = null; window.__station.state.live = false; });
  await B.page.evaluate(() => window.__station.refreshPermRecord());

  console.log('\n== P4: phone-width screenshot of B');
  await B.page.setViewportSize({ width: 390, height: 844 });
  await sleep(300);
  await shot(B.page, 'BUG-313-two-B-phone.png');

  console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAIL'} — ${pass} passed, ${fail} failed`);
  try { await userBrowser.close(); } catch { /* ignore */ }
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
