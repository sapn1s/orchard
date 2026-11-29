/**
 * BUG-149 (repointed for FEAT-197) — a second tab's typed text is never lost.
 *
 * ORIGINAL BUG, as reported: the user sent a message from a SECOND tab, the
 * server refused it (`live-elsewhere` — the session was being driven in another
 * tab), the client only `console.log`ed the refusal, and the typed text sat in
 * `state.pendingStart` which the fatal branch returned from without reclaiming —
 * so it was in no store and a reload destroyed it. BUG-149 shipped the fix:
 * never lose the text (durable `QUEUE_KEY` store, visible dock row, survives a
 * reload, recoverable into the composer).
 *
 * WHAT CHANGED (FEAT-197): the single-driver lock is gone. A session ATTACHED to
 * another client is no longer refused — the bridge fans every event out to every
 * attached client, so a second tab JOINS the session as a CO-DRIVER (index.ts,
 * the start handler: the `live-elsewhere` refusal for a non-detached running
 * bridge was removed). On the idle-session path this suite exercised, NOTHING
 * refuses anymore: the banner, the "another tab is driving" dead row, the
 * read-only state and the constructed pre-fix `live-elsewhere` mutant are all
 * RETIRED (they asserted a refusal the server no longer sends; the sole
 * surviving `live-elsewhere` refusal — the brief BUG-191 delivery-in-flight
 * window — is owned by verify:bug-191 P8, and the co-driver JOIN/one-Enter send
 * happy path is owned by verify:feat-197). See the Activity log on BUG-149.
 *
 * WHAT SURVIVES, and is asserted here against the REAL server + REAL client over
 * TWO real tabs: BUG-149's own invariant — the second tab's typed text is NEVER
 * only in a tab's heap / the console. A co-driver message the session cannot
 * take at once lands in the server's outbox, and BEFORE the server has accepted
 * it the text is held in the durable browser store (`QUEUE_KEY`, the BUG-129/150
 * guarantee), on screen as a dock row, and it SURVIVES A RELOAD, recoverable
 * without retyping; once the server accepts it, it is delivered to the live
 * session. To isolate the client-durability window this suite BLOCKS the
 * `POST /api/outbox` accept, so only the client's own durability can save the
 * row across a reload — which is exactly the loss BUG-149 fixed.
 *
 *   FIXED leg (real client): the text is durable, survives the reload, and once
 *     the accept is unblocked it is delivered to the session.
 *   MUST-FAIL leg (CONSTRUCTED pre-fix client — `writePendingStore` disabled, so
 *     accepted text is left only in the tab's heap exactly as before BUG-129/149):
 *     the same actions lose the text on reload. The baseline is CONSTRUCTED, never
 *     `git show HEAD`, so committing cannot turn this proof into decoration.
 *
 *   node scripts/verify-bug-149-live-elsewhere.mjs
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import WebSocket from 'ws';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRATCH_ROOT = process.env.ORCHARD_SCRATCH || path.join(os.homedir(), 'scratch');
fs.mkdirSync(SCRATCH_ROOT, { recursive: true });
const SCRATCH = fs.mkdtempSync(path.join(SCRATCH_ROOT, 'bug149-'));
const DATA = path.join(SCRATCH, 'data');
const PROFILE = path.join(SCRATCH, 'chrome');
const WORK = path.join(SCRATCH, 'work');
for (const d of [DATA, PROFILE, WORK]) fs.mkdirSync(d, { recursive: true });
const BRAVE = process.env.VERIFY_ROUTING_BROWSER ?? 'brave';

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}\n        observed: ${typeof observed === 'string' ? observed : JSON.stringify(observed)}`);
  ok ? pass++ : (fail++, failures.push(name));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const net = await import('node:net');
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

/* ------------------------------------------------------------------- CDP */
class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.waiting = new Map(); this.on = new Map(); }
  static async connect(url) {
    const ws = new WebSocket(url, { maxPayload: 64 * 1024 * 1024 });
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
    const c = new Cdp(ws);
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.id && c.waiting.has(m.id)) {
        const { res, rej } = c.waiting.get(m.id);
        c.waiting.delete(m.id);
        m.error ? rej(new Error(m.error.message)) : res(m.result);
      } else if (m.method && c.on.has(m.method)) c.on.get(m.method)(m.params);
    });
    return c;
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.waiting.set(id, { res, rej }));
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page threw: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result?.value;
  }
  async waitFor(label, expr, timeoutMs = 30_000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      try { if (await this.eval(expr)) return true; } catch { /* navigating */ }
      await sleep(150);
    }
    console.log(`        (timed out waiting for ${label} after ${timeoutMs}ms)`);
    return false;
  }
  close() { try { this.ws.close(); } catch { /* gone */ } }
}

/*
 * The MUST-FAIL baseline, CONSTRUCTED rather than checked out. `writePendingStore`
 * is the one function that makes a typed row reload-proof (it writes the
 * BUG-129/150 durable `QUEUE_KEY` store). Neutering it to a no-op reproduces the
 * pre-BUG-129/149 arrangement byte for byte: accepted text stays only in the
 * tab's heap (`state.queueUnfiled`, in memory), so a reload destroys it — the
 * exact loss the user reported. The hit count is asserted, so a transform that
 * stops matching throws instead of quietly proving nothing.
 */
function preFixClient() {
  const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  const from = `function writePendingStore(o) {`;
  const to = `function writePendingStore(o) { return false; /* PRE-FIX: durable store disabled — accepted text stays only in the heap */ } function __writePendingStoreDead(o) {`;
  const hits = src.split(from).length - 1;
  if (hits !== 1) throw new Error(`pre-fix transform matched ${hits}x (expected 1)`);
  return src.replace(from, to);
}

/** A REAL reload, proved to be one (a same-document nav would pass vacuously). */
async function reload(cdp, label) {
  await cdp.eval(`window.__reloadMarker149 = 'same-document'`);
  await cdp.send('Page.reload', { ignoreCache: true });
  if (!await cdp.waitFor(`reboot (${label})`, `window.__station !== undefined`, 45_000)) {
    throw new Error(`the page never came back after the ${label} reload`);
  }
  if (await cdp.eval(`window.__reloadMarker149 ?? null`) !== null) {
    throw new Error(`the ${label} "reload" did not reload the document — the check would be vacuous`);
  }
}

/* A screenshot per decisive moment — this fix is about what a person can SEE. */
const SHOTS = path.join(SCRATCH_ROOT, 'bug149-shots');
fs.mkdirSync(SHOTS, { recursive: true });
async function shot(cdp, name) {
  try {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const f = path.join(SHOTS, `${name}.png`);
    fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
    console.log(`        screenshot: ${f}`);
  } catch (e) { console.log(`        (screenshot ${name} failed: ${e.message})`); }
}

const DOCK = `(() => ({
  rows: [...document.querySelectorAll('#queueBox .qrow')].map((r) => ({
    status: r.querySelector('.qs')?.textContent ?? '',
    text: r.querySelector('.qedit')?.value ?? '',
    dead: r.classList.contains('dead'),
    restored: r.classList.contains('restored'),
    acts: [...r.querySelectorAll('.cacts button')].map((b) => b.textContent),
  })),
  label: document.querySelector('#queueBox .q-l')?.textContent ?? '',
  hidden: document.querySelector('#queueBox').hidden,
}))()`;

// The retired refusal banner. offsetParent === null catches a banner that
// exists in the DOM but is hidden. FEAT-197: it must NEVER show on this path.
const BANNER = `(() => {
  const b = document.querySelector('#liveElsewhere');
  if (!b) return { present: false };
  return { present: true, hidden: !!b.hidden, visible: b.offsetParent !== null, text: b.textContent ?? '' };
})()`;

/* ------------------------------------------------------------------- run */
let server = null, browser = null, tabA = null;
function stopByPid(child) {
  if (!child || child.exitCode !== null) return;
  try { process.kill(child.pid, 'SIGTERM'); } catch { /* gone */ }
  setTimeout(() => { try { process.kill(child.pid, 'SIGKILL'); } catch { /* gone */ } }, 2000).unref();
}

const PORT = Number(await freePort());
const BASE = `http://127.0.0.1:${PORT}`;

const MSG = 'Reply with exactly: SECOND-TAB-MESSAGE';
const PRE_QUEUED = 'Reply with exactly: ALREADY-QUEUED';

/** Start tab A's real session, retrying past the BUG-190 boot runtime check. */
async function startSessionA(wsA, pid, events) {
  const fire = () => wsA.send(JSON.stringify({
    type: 'start', projectId: pid, overrides: { model: 'haiku' },
    prompt: 'Reply with exactly: FIRST-TAB-READY',
  }));
  fire();
  const t0 = Date.now();
  while (Date.now() - t0 < 180_000) {
    if (events.find((e) => e.t === 'session-init')) return events.find((e) => e.t === 'session-init');
    const pending = events.find((e) => e.t === 'error' && /runtime check pending/i.test(e.message ?? ''));
    if (pending) { events.length = 0; await sleep(2000); fire(); }
    await sleep(300);
  }
  return null;
}

async function main() {
  server = spawn(process.execPath, [path.join(ROOT, 'src', 'server', 'index.ts')], {
    cwd: ROOT, env: { ...process.env, PORT: String(PORT), CLAUDE_STATION_DATA: DATA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr?.on('data', (d) => process.stderr.write(`  [server!] ${d}`));
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { try { await fetch(`${BASE}/api/health`); up = true; } catch { await sleep(250); } }
  if (!up) throw new Error('server never became healthy');

  // FEAT-131 — pin direct isolation so a scratch run does not need a container
  // broker (the container default is refused when another Orchard owns the scope).
  const reg = await (await fetch(`${BASE}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hostPath: WORK, name: 'bug149-fixture', isolation: 'direct' }),
  })).json();
  const pid = reg.project?.id;
  if (!pid) throw new Error(`register failed: ${JSON.stringify(reg)}`);

  /* --- TAB A: a real first tab, holding a real live session --------------- */
  console.log('\n=== 0. the FIRST tab starts a real session and keeps driving it ===');
  const events = [];
  const wsA = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  await new Promise((res, rej) => { wsA.once('open', res); wsA.once('error', rej); });
  tabA = wsA;
  wsA.on('message', (raw) => { try { events.push(JSON.parse(String(raw))); } catch { /* ignore */ } });
  const init = await startSessionA(wsA, pid, events);
  if (!init?.sessionId) throw new Error('the first tab never got a session — cannot set up the two-tab run');
  const sdkId = init.sessionId;
  const t1 = Date.now();
  while (Date.now() - t1 < 240_000 && !events.some((e) => e.t === 'turn-end')) await sleep(250);
  check('PRECONDITION: a real session is live and ATTACHED to the first tab (idle, not mid-turn)',
    events.some((e) => e.t === 'turn-end') && wsA.readyState === WebSocket.OPEN, sdkId);

  /* --- TAB B: the browser, the user's seat -------------------------------- */
  browser = spawn(BRAVE, ['--headless=new', `--user-data-dir=${PROFILE}`, '--remote-debugging-port=0',
    '--no-first-run', '--disable-extensions', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let devPort = 0;
  for (let i = 0; i < 120 && !devPort; i++) {
    try { devPort = Number(fs.readFileSync(path.join(PROFILE, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { await sleep(250); }
  }
  if (!devPort) throw new Error('the browser never opened a devtools port');
  const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json();
  const cdp = await Cdp.connect(targets.find((x) => x.type === 'page').webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Network.enable');
  // The pre-fix leg substitutes app.js through Fetch interception; a memory-
  // cached copy would silently defeat it and "prove" the fix against itself.
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

  const legs = [
    { name: 'FIXED (this working tree)', prefix: 'fixed', fixed: true },
    { name: 'PRE-FIX (durable QUEUE_KEY store disabled)', prefix: 'prefix', fixed: false },
  ];
  const results = {};

  for (const leg of legs) {
    console.log(`\n########## ${leg.name} ##########`);
    const body = leg.fixed ? null : preFixClient();
    // Intercept app.js (pre-fix only) AND block POST /api/outbox for BOTH legs:
    // blocking the accept isolates the CLIENT durability window — the one place
    // BUG-149 lives — so the row's survival across a reload is the client's own
    // doing, not the server-owned outbox bringing it back.
    cdp.block = true;
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*app.js*', requestStage: 'Request' }, { urlPattern: '*/api/outbox', requestStage: 'Request' }] });
    cdp.on.set('Fetch.requestPaused', (p) => {
      const url = p.request.url;
      if (/\/api\/outbox$/.test(url) && (p.request.method ?? 'GET').toUpperCase() === 'POST') {
        if (cdp.block) {
          void cdp.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 503,
            responseHeaders: [{ name: 'content-type', value: 'application/json' }],
            body: Buffer.from('{"error":"accept blocked by the verifier"}').toString('base64') }).catch(() => {});
        } else {
          void cdp.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
        }
        return;
      }
      if (!leg.fixed && /app\.js/.test(url)) {
        void cdp.send('Fetch.fulfillRequest', {
          requestId: p.requestId, responseCode: 200,
          responseHeaders: [{ name: 'content-type', value: 'text/javascript' }, { name: 'cache-control', value: 'no-store' }],
          body: Buffer.from(body).toString('base64'),
        }).catch(() => {});
        return;
      }
      void cdp.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    });

    // A clean slate per leg: the durable dock is cross-tab, so a leftover row
    // would make the second leg's assertions meaningless.
    await cdp.send('Page.navigate', { url: `${BASE}/` });
    await cdp.waitFor('boot', `window.__station !== undefined`, 45_000);
    await cdp.eval(`localStorage.clear()`);

    results[leg.prefix] = await runLeg(cdp, pid, sdkId, leg.fixed);

    cdp.on.delete('Fetch.requestPaused');
    await cdp.send('Fetch.disable');
  }

  /* --- the must-FAIL comparison ------------------------------------------ */
  console.log('\n=== 8. MUST-FAIL: the pre-fix client (no durable store) loses the text on reload ===');
  const pre = results.prefix, fix = results.fixed;
  check('PRE-FIX: the typed text is in NO durable browser storage — nothing to bring back',
    !(pre.stored ?? '').includes('SECOND-TAB-MESSAGE'), (pre.stored ?? '(nothing stored)').slice(0, 160));
  check('PRE-FIX: and AFTER A RELOAD the text is gone — the user would have to retype it',
    !pre.afterReload.rows.some((x) => x.text.includes('SECOND-TAB-MESSAGE')),
    JSON.stringify(pre.afterReload.rows.map((x) => x.text)));
  check('FIXED: the same actions keep it (durable + survives the reload) — the difference is the fix, not the fixture',
    (fix.stored ?? '').includes('SECOND-TAB-MESSAGE') && fix.afterReload.rows.some((x) => x.text.includes('SECOND-TAB-MESSAGE')),
    JSON.stringify({ stored: (fix.stored ?? '').includes('SECOND-TAB-MESSAGE'), texts: fix.afterReload.rows.map((x) => x.text) }));

  cdp.close();
}

/** One end-to-end pass of the user's story. Returns what was on screen. */
async function runLeg(cdp, pid, sdkId, fixed) {
  const label = fixed ? '' : ' [pre-fix]';
  const P = (n, ok, obs) => (fixed ? check(n, ok, obs) : console.log(`  (pre-fix) ${n}: ${JSON.stringify(obs).slice(0, 160)}`));

  console.log(`\n=== 1. the second tab opens the same session by CLICKING it in the sidebar${label} ===`);
  await cdp.waitFor('the project in the sidebar',
    `[...document.querySelectorAll('#tree .proj')].some(p => /bug149-fixture/.test(p.textContent))`, 60_000);
  await cdp.eval(`(() => {
    const p = [...document.querySelectorAll('#tree .proj')].find((x) => /bug149-fixture/.test(x.textContent));
    if (p && !document.querySelector('#tree .row')) p.click();
  })()`);
  const sawRow = await cdp.waitFor('a live session row in the sidebar',
    `[...document.querySelectorAll('#tree .row')].some(r => r.dataset.live)`, 60_000);
  if (!sawRow) throw new Error('the second tab never saw the live session in the sidebar');
  await cdp.eval(`(() => {
    [...document.querySelectorAll('#tree .row')].find((x) => x.dataset.live).click();
  })()`);

  // FEAT-197 — opening a session another client drives JOINS it as a co-driver:
  // a live socket of its own, no "another tab is driving" banner, not read-only.
  const joined = await cdp.waitFor('the session joined as a co-driver',
    `window.__station.state.current.sessionId === ${JSON.stringify(sdkId)} && window.__station.state.live === true && !!window.__station.state.ws && !window.__station.state.liveElsewhere`, 60_000);
  P('the second tab JOINS the SAME session as a co-driver (its own live socket, no refusal)', joined,
    await cdp.eval(`({ sid: window.__station.state.current.sessionId, live: window.__station.state.live, hasWs: !!window.__station.state.ws, liveElsewhere: window.__station.state.liveElsewhere })`));

  // The retired refusal must not come back: FEAT-197 removed it on this path.
  const bannerAfterJoin = await cdp.eval(BANNER);
  P('REGRESSION GUARD: the "another tab is driving" banner is NOT shown (the refusal is retired)',
    !bannerAfterJoin.visible, JSON.stringify(bannerAfterJoin).slice(0, 200));

  console.log(`\n=== 2. the co-driver types a message the session cannot take at once — it goes to the outbox${label} ===`);
  // A pre-existing row first, then the one under test. Both are typed through the
  // REAL client queue path (enqueueOutbox -> fileRequest -> QUEUE_KEY + the
  // server outbox POST, which the verifier is holding at 503 to isolate the
  // CLIENT durability window).
  await cdp.eval(`window.__station.queueMessage(${JSON.stringify(PRE_QUEUED)});`);
  await cdp.eval(`window.__station.queueMessage(${JSON.stringify(MSG)});`);
  await cdp.waitFor('both rows painted',
    `[...document.querySelectorAll('#queueBox .qrow .qedit')].filter(e => /SECOND-TAB-MESSAGE|ALREADY-QUEUED/.test(e.value)).length >= 2`, 15_000);
  await sleep(600);

  const dock = await cdp.eval(DOCK);
  const stored = await cdp.eval(`localStorage.getItem(window.__station.QUEUE_KEY)`);
  if (fixed) {
    await shot(cdp, '1-codriver-queued');
    console.log('\n=== 3. the text is ON SCREEN and DURABLE — never only in the console ===');
    const row = dock.rows.find((x) => x.text.includes('SECOND-TAB-MESSAGE'));
    check('the message is a dock row the user can read (not a console-only line)', !!row,
      JSON.stringify(dock.rows.map((x) => x.text)));
    check('the typed text is in durable browser storage (the BUG-129/150 QUEUE_KEY store)',
      typeof stored === 'string' && stored.includes('SECOND-TAB-MESSAGE'), (stored ?? '(nothing stored)').slice(0, 200));
    const other = dock.rows.find((x) => x.text.includes('ALREADY-QUEUED'));
    check('a message queued BEFORE it is not mislabelled dead — the session is alive',
      !!other && !other.dead, other ? other.status : '(no row)');
  } else {
    console.log(`  (pre-fix) durable store contents: ${(stored ?? '(nothing stored)').slice(0, 120)}`);
  }

  console.log(`\n=== 4. it SURVIVES A RELOAD — no retyping${label} ===`);
  await reload(cdp, fixed ? 'post-queue' : 'post-queue (pre-fix)');
  await cdp.waitFor('the app back', `window.__station !== undefined`, 30_000);
  // The reload deep-links back into the session (URL hash), so the dock usually
  // re-scopes on its own. Best-effort re-open as a user returning would, short
  // waits since the common case needs no click.
  await cdp.waitFor('the live row again',
    `[...document.querySelectorAll('#tree .row')].some(r => r.dataset.live)`, 8_000).catch(() => {});
  await cdp.eval(`(() => {
    const p = [...document.querySelectorAll('#tree .proj')].find((x) => /bug149-fixture/.test(x.textContent));
    if (p && !document.querySelector('#tree .row')) p.click();
  })()`);
  await cdp.waitFor('the live row to click',
    `[...document.querySelectorAll('#tree .row')].some(r => r.dataset.live)`, 8_000).catch(() => {});
  await cdp.eval(`(() => { const r = [...document.querySelectorAll('#tree .row')].find((x) => x.dataset.live); if (r) r.click(); })()`);
  await cdp.waitFor('the dock to come back after reload',
    `document.querySelectorAll('#queueBox .qrow').length > 0`, 20_000).catch(() => {});
  const afterReload = await cdp.eval(DOCK);
  if (fixed) {
    await shot(cdp, '2-after-reload');
    const row = afterReload.rows.find((x) => x.text.includes('SECOND-TAB-MESSAGE'));
    check('AFTER A RELOAD the user still has their words, without retyping', !!row,
      JSON.stringify(afterReload.rows.map((x) => x.text)));

    console.log('\n=== 5. once the accept is unblocked, the server delivers it to the live session ===');
    cdp.block = false; // let POST /api/outbox through now
    await cdp.eval(`window.__station.flushPending?.(); window.__station.refreshOutbox?.();`).catch(() => {});
    const delivered = await cdp.waitFor('the queued text reaches the live transcript',
      `[...document.querySelectorAll('#panes .you')].some(b => /SECOND-TAB-MESSAGE|ALREADY-QUEUED/.test(b.textContent))`, 90_000);
    await shot(cdp, '3-delivered');
    check('the queued text is DELIVERED to the real session — never silently lost', delivered,
      await cdp.eval(`[...document.querySelectorAll('#panes .you')].map(b => b.textContent.slice(0,40))`));
  }

  return { dock, stored, afterReload };
}

try {
  await main();
} catch (e) {
  fail++; failures.push(`harness: ${e.message}`);
  console.error('\n  HARNESS ERROR:', e.stack ?? e.message);
} finally {
  try { tabA?.close(); } catch { /* gone */ }
  stopByPid(browser);
  stopByPid(server);
  await sleep(600);
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* leave it */ }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) console.log(`failed: ${failures.join(' | ')}`);
process.exit(fail ? 1 : 0);
