#!/usr/bin/env node
/**
 * verify-bug-313-browser-sync.mjs — the USER-OBSERVABLE half of BUG-313, driven
 * in REAL headless browsers against a REAL scratch server. This is the proof the
 * Node suite (scripts/verify-bug-313-settings-sync.mjs, 27/27) cannot give: that
 * the CLIENT reads and writes the per-session permission mode through the one
 * server-owned record, so the toggle shows the true state and can be changed
 * from any device — the user's reported symptom:
 *
 *   "the permissions skipped toggle ... does not sync with other devices, like I
 *    opened orchard via phone tailscale and ... toggle was off for a session I
 *    have it already on, but enabling it wasn't working either."
 *
 * Devices are modelled as SEPARATE browser contexts (fresh localStorage each —
 * the exact thing that did NOT sync pre-fix). The DRIVING browser is launched
 * inside a transient `systemd-run --user --scope` so its HTTP peer classifies as
 * a localhost USER (the settings POST is user-gated, FEAT-196); a SECOND browser
 * launched plainly inherits this lane's `claude-station-host-*.scope` and so is
 * an AGENT caller — used to prove an agent write is refused in a real browser.
 *
 * Sessions are DETACHED history (transcript fixtures, backdated mtime): no live
 * bridge, so the toggle's only possible source of truth is the sealed record —
 * precisely the idle/detached read a second device hits. Pre-fix there was no
 * record route, so a detached read fell back to the project default (OFF). The
 * must-FAIL twin synthesizes that pre-fix reality by intercepting GET /settings
 * → 404 and shows the toggle then reads OFF while the record says ON.
 *
 * Screenshots land in docs/bugs/assets/ for visual review.
 *
 * Run (brave + playwright present; see verify-bug-255-ui.mjs for the toolchain):
 *   node scripts/verify-bug-313-browser-sync.mjs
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

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'bug313ui-'));
const DATA = path.join(SCRATCH, 'data'), STORE = path.join(SCRATCH, 'store'), WORK = path.join(SCRATCH, 'work');
const PROF_U = path.join(SCRATCH, 'brave-user'), PROF_A = path.join(SCRATCH, 'brave-agent');
for (const d of [DATA, STORE, WORK, PROF_U, PROF_A]) fs.mkdirSync(d, { recursive: true });
const tag = randomBytes(3).toString('hex');

/* a stand-in CLI so the server boots happily; no live session is ever started here */
const FAKE = path.join(WORK, 'fake-claude.mjs');
fs.writeFileSync(FAKE, `process.stdin.resume();\n`);

let server = null; const braves = []; let userBrowser = null, agentBrowser = null;
function killBrave(b) { try { for (const p of b.pids()) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } } } catch { /* gone */ } }
function cleanup() {
  for (const b of braves) killBrave(b);
  try { if (server && server.exitCode === null) process.kill(server.pid, 'SIGKILL'); } catch { /* gone */ }
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* best effort */ }
}
process.on('exit', cleanup);

const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;

/* read the sealed record straight off the server (GET is not user-gated) */
async function recordOf(sid) {
  try { const r = await fetch(`${BASE}/api/sessions/${encodeURIComponent(sid)}/settings`); const d = await r.json(); return d.record; }
  catch { return undefined; }
}

/** Launch a headless brave inside a transient `systemd-run --user --scope`. The
 *  scope's NAME decides how the server's caller-provenance classifies it:
 *   - `kind:'user'`  → an `orchard-b313-user-*` scope: a plain localhost user caller.
 *   - `kind:'agent'` → a `claude-station-host-*.scope`: an Orchard session-host scope,
 *     which classifyPid rule 5 (FEAT-164 r8) treats as an AGENT — the exact condition a
 *     real agent-owned browser meets (it lives in its session's host scope). This is the
 *     faithful synthesis of an agent caller, not a stub.
 *  Returns a playwright Browser over CDP. */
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

/* open a detached history session in a fresh-storage context (a "device") */
const encOf = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
let projectId = null, encodedDir = null;
function writeTranscript(sid, { ageSec = 120 } = {}) {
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

async function openDevice(browser, sid, { intercept404 = false } = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  if (intercept404) {
    await ctx.route('**/api/sessions/*/settings', (route) => {
      if (route.request().method() === 'GET') route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'no such route (pre-fix server)' }) });
      else route.continue();
    });
  }
  await page.addInitScript(() => { try { localStorage.clear(); } catch { /* ignore */ } });
  await page.goto(deepLink(sid), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__station !== undefined, null, { timeout: 45000 });
  await page.waitForFunction((s) => window.__station.state.current?.sessionId === s, sid, { timeout: 60000 });
  return { ctx, page };
}
// read the toggle the way the user sees it: aria-pressed on #skipBtn
const skipState = (page) => page.evaluate(() => {
  const b = document.getElementById('skipBtn');
  return { hidden: !!b?.hidden, pressed: b?.getAttribute('aria-pressed') === 'true', followMode: window.__station.state.followPerm?.mode ?? null, followSrc: window.__station.state.followPerm?.source ?? null };
});
// drive the REAL click and wait for the server round-trip to settle followPerm
async function clickSkip(page, wantMode) {
  await page.evaluate(() => document.getElementById('skipBtn').click());
  await page.waitForFunction((m) => window.__station.state.followPerm?.mode === m, wantMode, { timeout: 15000 }).catch(() => {});
  return skipState(page);
}
const shot = async (page, name) => { try { await page.screenshot({ path: path.join(ASSETS, name) }); console.log(`        screenshot: ${path.join(ASSETS, name)}`); } catch (e) { console.log(`        (screenshot ${name} failed: ${e.message})`); } };

let WORK_PROJ = null;
async function main() {
  WORK_PROJ = path.join(WORK, 'proj'); fs.mkdirSync(WORK_PROJ, { recursive: true });
  const env = isolatedServerEnv({ PORT: String(PORT), HOST: '127.0.0.1', CLAUDE_STATION_DATA: DATA, CLAUDE_PROJECTS_DIR: STORE, CLAUDE_STATION_CLAUDE_BIN: FAKE, CLAUDE_STATION_MCP_READY_TIMEOUT_MS: '0' });
  server = spawn(process.execPath, [ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
  let up = false;
  for (let i = 0; i < 200 && !up; i++) { try { const r = await fetch(`${BASE}/api/projects`); if (r.ok) up = true; } catch { await sleep(150); } }
  if (!up) throw new Error(`scratch server never came up:\n${log.slice(-1500)}`);

  const reg = await (await fetch(`${BASE}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hostPath: WORK_PROJ, name: 'bug313ui', isolation: 'direct' }) })).json();
  projectId = reg.project?.id; encodedDir = reg.project?.encodedDir ?? encOf(WORK_PROJ);
  if (!projectId) throw new Error(`register failed: ${JSON.stringify(reg)}`);

  const S = randomUUID();        // the session the user "already had on"
  writeTranscript(S);
  userBrowser = await launchBrowser(PROF_U, { kind: 'user' });

  /* ── SYMPTOM 1 — device A turns skip ON; a FRESH device B sees it ON ───────── */
  console.log('\n== device A (user) turns skip ON on a detached session');
  const A = await openDevice(userBrowser, S);
  const a0 = await skipState(A.page);
  ok(!a0.hidden && !a0.pressed, 'A: before any change the toggle shows OFF (project default, no record yet)', a0);
  const a1 = await clickSkip(A.page, 'bypassPermissions');
  await shot(A.page, 'BUG-313-A-skip-on.png');
  ok(a1.pressed && a1.followMode === 'bypassPermissions', 'A: after clicking, the toggle shows ON and followPerm is the server record', a1);
  const recA = await recordOf(S);
  ok(recA && recA.permissionMode === 'bypassPermissions' && Number.isInteger(recA.rev), 'the server now owns a sealed record permissionMode=bypassPermissions', recA);

  console.log('\n== device B (fresh storage) opens the SAME session and must SEE it ON');
  const B = await openDevice(userBrowser, S);
  const b0 = await skipState(B.page);
  await shot(B.page, 'BUG-313-B-sees-on.png');
  ok(b0.pressed && b0.followMode === 'bypassPermissions' && b0.followSrc === 'session-record',
    'B: a device with empty localStorage reads the toggle as ON from the record (THE reported symptom, fixed)', b0);

  /* ── SYMPTOM 2 — device B (not the one that set it) turns it OFF; A converges ─ */
  console.log('\n== device B turns it OFF while the session is detached');
  const b1 = await clickSkip(B.page, 'default');
  await shot(B.page, 'BUG-313-B-skip-off.png');
  ok(!b1.pressed && b1.followMode === 'default', 'B: a second device can CHANGE the mode (click OFF applied)', b1);
  const recB = await recordOf(S);
  ok(recB && recB.permissionMode === 'default' && recB.rev > recA.rev, 'the record moved to default with a higher rev (compare-and-set, one owner)', recB);

  console.log('\n== device A reopens and must CONVERGE to B\'s change');
  const A2 = await openDevice(userBrowser, S);
  const a2 = await skipState(A2.page);
  await shot(A2.page, 'BUG-313-A-converged-off.png');
  ok(!a2.pressed && a2.followMode === 'default', 'A: a reload sees the OTHER device\'s change (devices converge on the record)', a2);

  /* ── MUST-FAIL twin — synthesize the PRE-FIX reality (no record route) ──────── */
  console.log('\n== must-FAIL: set the record ON, then a device that cannot read it (pre-fix 404) shows the WRONG state');
  await clickSkip(A2.page, 'bypassPermissions'); // record ON again
  const recOn = await recordOf(S);
  ok(recOn && recOn.permissionMode === 'bypassPermissions', 'precondition: record is ON for the twin comparison', recOn);
  const Cfixed = await openDevice(userBrowser, S);
  const cf = await skipState(Cfixed.page);
  ok(cf.pressed, 'post-fix client (reads the record): toggle ON — correct', cf);
  const Cpre = await openDevice(userBrowser, S, { intercept404: true });
  const cp = await skipState(Cpre.page);
  await shot(Cpre.page, 'BUG-313-prefix-shows-off.png');
  ok(!cp.pressed, 'must-FAIL twin: the PRE-FIX path (GET /settings 404) falls back to the project default — toggle OFF though the record is ON (the reported bug)', cp);
  ok(cf.pressed !== cp.pressed, 'the record read is load-bearing: it is the ONLY difference between a right and a wrong toggle', { fixed: cf.pressed, prefix: cp.pressed });

  /* ── agent write refused in a REAL browser ──────────────────────────────────── */
  console.log('\n== an AGENT-caller browser POST is refused (agent cannot arm its own bypass)');
  agentBrowser = await launchBrowser(PROF_A, { kind: 'agent' });
  const agCtx = await agentBrowser.newContext();
  const agPage = await agCtx.newPage();
  await agPage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await agPage.waitForFunction(() => window.__station !== undefined, null, { timeout: 45000 });
  const before = await recordOf(S);
  const agResp = await agPage.evaluate(async (sid) => {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sid)}/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ permissionMode: 'default' }) });
    let d = null; try { d = await r.json(); } catch { /* ignore */ }
    return { status: r.status, d };
  }, S);
  const after = await recordOf(S);
  ok(agResp.status === 403, 'agent-caller browser POST is 403 (requireUserCaller, allowPaired)', agResp);
  ok(after && after.rev === before.rev && after.permissionMode === before.permissionMode, 'nothing was persisted by the refused agent write (record unchanged)', { before, after });

  console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAIL'} — ${pass} passed, ${fail} failed`);
  for (const b of [userBrowser, agentBrowser]) { try { await b.close(); } catch { /* ignore */ } }
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
