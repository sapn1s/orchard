#!/usr/bin/env node
/**
 * verify-feat-211-ui.mjs — the USER-OBSERVABLE half of FEAT-211, driven in a
 * REAL headless browser (brave over CDP) against a REAL scratch server
 * (isolatedServerEnv, ephemeral port, scratch CLAUDE_STATION_DATA +
 * CLAUDE_PROJECTS_DIR). The Node suite (scripts/verify-feat-211.mjs, 22/22)
 * already proves the server author predicate against 600 REAL transcripts; this
 * proves the CLIENT wiring: that `from:me <word>` / `from:ai <word>` in the
 * finder returns only that author's sessions, that the `from:` popover offers a
 * me/ai pick Discord-style, and that plain search is unchanged.
 *
 * FIXTURE: a BUSY store — dozens of REAL transcripts copied from
 * ~/.claude/projects (the realistic backdrop + screenshots) PLUS four SYNTHETIC
 * probe sessions carrying a unique sentinel word placed deliberately, so the
 * visible result list is deterministic:
 *   H  — the HUMAN types the sentinel (assistant does not)
 *   A  — the ASSISTANT says the sentinel (human does not)
 *   Bo — BOTH say it
 *   L  — a dispatched LANE briefing (user-role) that contains the sentinel
 * The probe sessions are SYNTHETIC (declared here); the author predicate they
 * exercise is the same one verified against real transcripts in the Node suite.
 *
 * Expected visible sessions for the sentinel:
 *   plain    → H, A, Bo, L   (4 — the briefing's text is findable too)
 *   from:me  → H, Bo         (2 — not the assistant-only A, not the lane L)
 *   from:ai  → A, Bo         (2 — not the human-only H)
 *
 * Run (brave present): node scripts/verify-feat-211-ui.mjs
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
const REAL_PROJECTS = path.join(os.homedir(), '.claude', 'projects');
const SENTINEL = 'quxzzprobe42';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, name, observed) => { console.log(`  ${c ? 'PASS' : 'FAIL'}  ${name}${observed === undefined ? '' : `\n        observed: ${typeof observed === 'string' ? observed : JSON.stringify(observed)}`}`); c ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
async function freePort() { return new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'feat211ui-'));
const DATA = path.join(SCRATCH, 'data'), STORE = path.join(SCRATCH, 'store'), WORK = path.join(SCRATCH, 'work'), PROF = path.join(SCRATCH, 'brave');
const WORK_PROJ = path.join(WORK, 'proj');
for (const d of [DATA, STORE, WORK, WORK_PROJ, PROF]) fs.mkdirSync(d, { recursive: true });
const FAKE = path.join(WORK, 'fake-claude.mjs');
fs.writeFileSync(FAKE, 'process.stdin.resume();\n');

let server = null; let brave = null; let browser = null;
function cleanup() {
  // Kill only what we spawned, by pid (never pkill): brave's process tree is
  // addressed by our unique profile dir via pgrep, then signalled per-pid.
  try {
    const pids = spawnSync('pgrep', ['-f', PROF], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number);
    for (const p of pids) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }
  } catch { /* */ }
  try { if (brave && brave.exitCode === null) process.kill(brave.pid, 'SIGKILL'); } catch { /* */ }
  try { if (server && server.exitCode === null) process.kill(server.pid, 'SIGKILL'); } catch { /* */ }
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* */ }
}
process.on('exit', cleanup);

const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const encOf = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
let projectId = null, encodedDir = null;

function entry(role, sid, text, extra = {}) {
  return JSON.stringify({ type: role, sessionId: sid, cwd: WORK_PROJ, timestamp: new Date().toISOString(), uuid: `${role}-${randomBytes(4).toString('hex')}`,
    message: { role, ...(role === 'assistant' ? { model: 'claude-haiku-4-5' } : {}), content: [{ type: 'text', text }] }, ...extra });
}
function writeSession(sid, lines, ageSec) {
  const dir = path.join(STORE, encodedDir); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${sid}.jsonl`);
  fs.writeFileSync(f, lines.join('\n') + '\n');
  const t = (Date.now() - ageSec * 1000) / 1000; fs.utimesSync(f, t, t);
}
/* Copy real transcripts into the project's store dir for a BUSY, realistic
 * backdrop (and honest screenshots). None contain the sentinel. */
function seedRealTranscripts(max = 40) {
  let n = 0;
  if (!fs.existsSync(REAL_PROJECTS)) return 0;
  const dirs = fs.readdirSync(REAL_PROJECTS).map((d) => path.join(REAL_PROJECTS, d)).filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
  const dst = path.join(STORE, encodedDir); fs.mkdirSync(dst, { recursive: true });
  outer: for (const d of dirs) {
    let files;
    try { files = fs.readdirSync(d).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) {
      try {
        const src = path.join(d, f);
        if (fs.statSync(src).size > 3_000_000) continue; // keep the copy bounded
        fs.copyFileSync(src, path.join(dst, `real-${n}-${f}`));
        n++; if (n >= max) break outer;
      } catch { /* skip */ }
    }
  }
  return n;
}

async function main() {
  const env = isolatedServerEnv({ PORT: String(PORT), HOST: '127.0.0.1', CLAUDE_STATION_DATA: DATA, CLAUDE_PROJECTS_DIR: STORE, CLAUDE_STATION_CLAUDE_BIN: FAKE, CLAUDE_STATION_MCP_READY_TIMEOUT_MS: '0' });
  server = spawn(process.execPath, [ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
  let up = false;
  for (let i = 0; i < 200 && !up; i++) { try { const r = await fetch(`${BASE}/api/projects`); if (r.ok) up = true; } catch { await sleep(150); } }
  if (!up) throw new Error(`scratch server never came up:\n${log.slice(-1500)}`);

  const reg = await (await fetch(`${BASE}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hostPath: WORK_PROJ, name: 'feat211ui', isolation: 'direct' }) })).json();
  projectId = reg.project?.id; encodedDir = reg.project?.encodedDir ?? encOf(WORK_PROJ);
  if (!projectId) throw new Error(`register failed: ${JSON.stringify(reg)}`);

  const realN = seedRealTranscripts(40);

  // Four probe sessions. IDs kept so we can assert the visible session set.
  const H = randomUUID(), A = randomUUID(), Bo = randomUUID(), L = randomUUID();
  writeSession(H, [entry('user', H, `my private note about ${SENTINEL} here`), entry('assistant', H, 'Sure, I can help with that note.')], 60);
  writeSession(A, [entry('user', A, 'please explain the pattern'), entry('assistant', A, `The ${SENTINEL} identifier appears in the logs.`)], 90);
  writeSession(Bo, [entry('user', Bo, `remember ${SENTINEL} for later`), entry('assistant', Bo, `Noted ${SENTINEL}, I will remember it.`)], 120);
  // A dispatched LANE: the first user message is the orchestrator briefing (makes
  // foldsFromDefaultList classify it a lane); it contains the sentinel as user-role
  // text — exactly what from:me must EXCLUDE.
  writeSession(L, [entry('user', L, `Dispatch: ticket=FEAT-999 phase=test round=1 class=fix\n\nFind the ${SENTINEL} occurrences in the store.`), entry('assistant', L, 'Done, located them.')], 150);

  const expect = {
    plain: new Set([H, A, Bo, L]),
    me: new Set([H, Bo]),
    ai: new Set([A, Bo]),
  };

  // Sanity: the raw server API (the client's contract) before any browser.
  const apiSessions = async (author) => {
    const p = new URLSearchParams({ q: SENTINEL, project: projectId });
    if (author) p.set('author', author);
    const r = await (await fetch(`${BASE}/api/search?${p}`)).json();
    return new Set((r.hits || []).map((h) => h.sessionId));
  };
  ok(eq(await apiSessions(null), expect.plain), 'API plain: all four sentinel sessions', { got: [...await apiSessions(null)].length });
  ok(eq(await apiSessions('me'), expect.me), 'API from:me: human-typed sessions only (lane briefing excluded)');
  ok(eq(await apiSessions('ai'), expect.ai), 'API from:ai: assistant sessions only');

  // ── REAL BROWSER ──────────────────────────────────────────────────────────
  const braveArgs = ['--headless=new', `--user-data-dir=${PROF}`, '--remote-debugging-port=0', '--no-first-run', '--disable-extensions', '--window-size=1280,900', 'about:blank'];
  brave = spawn(BRAVE, braveArgs, { stdio: ['ignore', 'ignore', 'pipe'] });
  let devPort = 0;
  for (let i = 0; i < 160 && !devPort; i++) { try { devPort = Number(fs.readFileSync(path.join(PROF, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { await sleep(250); } }
  if (!devPort) throw new Error('brave never opened a devtools port');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${devPort}`);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__station !== undefined, null, { timeout: 45000 });

  const openFinder = () => page.evaluate(() => {
    document.getElementById('finder').classList.add('on');
    const i = document.getElementById('findInput'); i.value = ''; i.focus();
  });
  // Phone layout: the sidebar is an off-canvas drawer. Open it the way the user
  // does (menu button), then let the drawer's own focus-into-drawer settle before
  // the user taps search — otherwise the drawer's rAF focus races the input.
  const openPhoneDrawer = async () => {
    await page.evaluate(() => { if (!document.getElementById('win')?.classList.contains('nav-open')) document.getElementById('navBtn')?.click(); });
    await page.waitForFunction(() => document.getElementById('win')?.classList.contains('nav-open'), null, { timeout: 5000 }).catch(() => {});
    await sleep(300);
  };
  // Type a query char-by-char through REAL key events (debounce + input handlers fire).
  async function typeQuery(text) {
    await openFinder();
    await page.click('#findInput');
    await page.fill('#findInput', '');
    await page.type('#findInput', text, { delay: 12 });
  }
  async function runAndRead(text) {
    await typeQuery(text);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => { const cs = window.__station.state.contentSearch; return cs && cs.loading === false && cs.result; }, null, { timeout: 25000 });
    return page.evaluate(() => {
      const cs = window.__station.state.contentSearch;
      const hits = cs.result.hits || [];
      return { author: cs.author ?? null, sessions: [...new Set(hits.map((h) => h.sessionId))], groups: document.querySelectorAll('.cs-group').length };
    });
  }
  const shot = async (name) => { try { await page.screenshot({ path: path.join(ASSETS, name) }); console.log(`        screenshot: ${path.join(ASSETS, name)}`); } catch (e) { console.log(`        (screenshot ${name} failed: ${e.message})`); } };

  console.log(`\n== busy store: ${realN} real transcripts + 4 probe sessions`);

  // 1) plain search unchanged — all four sentinel sessions
  const rPlain = await runAndRead(SENTINEL);
  ok(eq(new Set(rPlain.sessions), expect.plain), 'UI plain search: 4 sentinel sessions (unchanged behaviour)', rPlain);
  ok(rPlain.groups === 4, 'UI plain: 4 visible message groups', { groups: rPlain.groups });

  // 2) from:me — only the human's sessions, lane briefing excluded
  const rMe = await runAndRead(`from:me ${SENTINEL}`);
  ok(rMe.author === 'me', 'UI from:me: client sent author=me', rMe);
  ok(eq(new Set(rMe.sessions), expect.me), 'UI from:me: ONLY human-typed sessions (H, Bo) — A and the lane L excluded', rMe);
  ok(rMe.groups === 2, 'UI from:me: 2 visible groups', { groups: rMe.groups });

  // 3) from:ai — only the assistant's sessions
  const rAi = await runAndRead(`from:ai ${SENTINEL}`);
  ok(rAi.author === 'ai', 'UI from:ai: client sent author=ai', rAi);
  ok(eq(new Set(rAi.sessions), expect.ai), 'UI from:ai: ONLY assistant sessions (A, Bo) — H excluded', rAi);

  // 4) the from: popover — Discord-style pick
  await typeQuery('from:');
  await page.waitForFunction(() => { const p = document.getElementById('fromPop'); return p && !p.hidden; }, null, { timeout: 5000 }).catch(() => {});
  const popAfterColon = await page.evaluate(() => { const p = document.getElementById('fromPop'); return { hidden: !!p.hidden, opts: [...p.querySelectorAll('.fp-opt')].map((o) => o.querySelector('.fp-token')?.textContent) }; });
  ok(!popAfterColon.hidden && popAfterColon.opts.length === 2, 'typing "from:" opens the picker with me + ai', popAfterColon);
  await shot('FEAT-211-popover-light.png');
  await page.type('#findInput', 'm', { delay: 12 });
  const popAfterM = await page.evaluate(() => { const p = document.getElementById('fromPop'); return { hidden: !!p.hidden, opts: [...p.querySelectorAll('.fp-opt')].map((o) => o.querySelector('.fp-token')?.textContent) }; });
  ok(!popAfterM.hidden && popAfterM.opts.length === 1 && popAfterM.opts[0] === 'from:me', 'typing "from:m" narrows the picker to from:me', popAfterM);
  // pick it (real mousedown on the option)
  await page.dispatchEvent('#fromPop .fp-opt', 'mousedown');
  const valAfterPick = await page.evaluate(() => document.getElementById('findInput').value);
  ok(valAfterPick === 'from:me ', 'picking "me" inserts the "from:me " token into the search box', { value: valAfterPick });

  // 5) complete the picked query and confirm it filters
  await page.type('#findInput', SENTINEL, { delay: 12 });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const cs = window.__station.state.contentSearch; return cs && cs.loading === false && cs.result; }, null, { timeout: 25000 });
  const rPicked = await page.evaluate(() => { const cs = window.__station.state.contentSearch; return { author: cs.author, sessions: [...new Set((cs.result.hits || []).map((h) => h.sessionId))] }; });
  ok(rPicked.author === 'me' && eq(new Set(rPicked.sessions), expect.me), 'the picked from:me query filters to the human-typed sessions', rPicked);
  await shot('FEAT-211-results-me-light.png');

  // ── screenshots: dark + phone ───────────────────────────────────────────────
  const setTheme = (t) => page.evaluate((th) => { document.documentElement.setAttribute('data-theme', th); try { localStorage.setItem('cs.theme', th); } catch { /* */ } }, t);
  await setTheme('dark');
  await runAndRead(`from:ai ${SENTINEL}`);
  await typeQuery('from:');
  await page.waitForFunction(() => { const p = document.getElementById('fromPop'); return p && !p.hidden; }, null, { timeout: 5000 }).catch(() => {});
  await shot('FEAT-211-popover-dark.png');
  await runAndRead(`from:me ${SENTINEL}`);
  await shot('FEAT-211-results-me-dark.png');

  // phone width — the sidebar (with the finder) is an off-canvas drawer behind
  // the menu button (FEAT-171); open it the way the user does before searching.
  await page.setViewportSize({ width: 390, height: 844 });
  await setTheme('light');
  await openPhoneDrawer();
  await typeQuery('from:');
  await page.waitForFunction(() => { const p = document.getElementById('fromPop'); return p && !p.hidden; }, null, { timeout: 5000 }).catch(() => {});
  const popPhone = await page.evaluate(() => {
    const p = document.getElementById('fromPop'), i = document.getElementById('findInput');
    const pr = p.getBoundingClientRect(), ir = i.getBoundingClientRect();
    return { visible: !p.hidden, popBelowInput: pr.top >= ir.bottom - 2, within: pr.left >= -1 && pr.right <= window.innerWidth + 1 };
  });
  ok(popPhone.visible && popPhone.popBelowInput && popPhone.within, 'phone width: popover sits under the input and stays on-screen', popPhone);
  await shot('FEAT-211-popover-phone.png');
  await runAndRead(`from:me ${SENTINEL}`);
  await shot('FEAT-211-results-me-phone.png');

  await browser.close().catch(() => {});
  console.log(`\nFEAT-211-UI: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
