#!/usr/bin/env node
/**
 * README hero screenshots over SYNTHETIC data (companion to
 * scripts/capture-guide-screenshots.mjs).
 *
 *   npm run docs:readme-screenshots      # → docs/assets/screenshot-*.png
 *   README_SHOTS_OUTDIR=/tmp/x node scripts/capture-readme-screenshots.mjs
 *
 * The three un-annotated, full-window 1680×843 shots the README embeds:
 *   screenshot-dashboard.png    — sidebar + a live transcript + the For-You rail
 *   screenshot-model-picker.png — the same, with the Model+Effort picker open
 *   screenshot-settings.png     — the same, with the Project settings drawer open
 *
 * Boots a SCRATCH server on an OS-assigned free port (never :4317) with a
 * throwaway data dir + Claude store, seeds the SAME synthetic dataset the guide
 * shots use (scripts/lib/guide-fixture.mjs — fictional atlas-api / aurora-web /
 * lumen-cli, a generic board; no real names, home paths or transcript text),
 * drives a headless brave over raw CDP, and lights every widget from the app's
 * OWN render functions (renderTree, renderMessages, paintCrown, refreshRail,
 * drawer.open) over injected synthetic state. Nothing here re-implements the UI
 * and nothing captures real project data. Re-runnable: fixed output paths.
 */
import { spawn, execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import WebSocket from 'ws';
import { PROJECTS, SESSIONS, BOARD } from './lib/guide-fixture.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUTDIR = process.env.README_SHOTS_OUTDIR
  ? path.resolve(process.env.README_SHOTS_OUTDIR)
  : path.join(ROOT, 'docs', 'assets');
const MANIFEST = process.env.README_SHOTS_MANIFEST
  ? path.resolve(process.env.README_SHOTS_MANIFEST)
  : path.join(OUTDIR, 'readme-capture-manifest.json');
const BRAVE = process.env.GUIDE_SHOTS_BROWSER ?? 'brave';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-readmeshot-data-'));
const STORE = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-readmeshot-store-'));
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-readmeshot-brave-'));
const PROJ_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-readmeshot-proj-'));

const VIEW = { width: 1680, height: 843 };

/* The synthetic transcript rendered into the main pane — a neutral, coherent
 * exchange for the selected (pinned) aurora-web session. No real code, names or
 * paths; keyset-pagination is generic engineering content. */
const SESSION_TITLE = 'cursor pagination for the activity feed';
const MESSAGES = [
  {
    role: 'user', index: 0, timestamp: new Date(Date.now() - 4 * 60000).toISOString(),
    blocks: [{ type: 'text', text: 'Add cursor-based pagination to the activity feed endpoint. Keep the page stable when new rows arrive while someone is scrolling.' }],
  },
  {
    role: 'assistant', index: 1, timestamp: new Date(Date.now() - 3 * 60000).toISOString(),
    blocks: [{ type: 'text', text:
`Here's a keyset (cursor) approach that stays stable as new rows land:

\`\`\`ts
// GET /activity?after=<cursor>&limit=20
const rows = await db.query(
  \`SELECT id, body, created_at FROM activity
   WHERE (created_at, id) < ($ts, $id)
   ORDER BY created_at DESC, id DESC
   LIMIT $limit\`,
  cursor,
);
const nextCursor = rows.at(-1) ? encode(rows.at(-1)) : null;
\`\`\`

**Why a keyset cursor, not OFFSET:** the cursor pins each page to a \`(created_at, id)\` boundary, so a page keeps returning the same rows even as newer activity is inserted at the top. \`OFFSET\` counts from the start of the list, so every insert shifts the window and the reader sees duplicates or skipped rows.` }],
  },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const net = await import('node:net');
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

/* --------------------------------------------------------------- raw CDP */
class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.waiting = new Map(); }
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
      }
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
  async waitFor(label, expr, timeoutMs = 20_000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      try { if (await this.eval(expr)) return true; } catch { /* mid-navigation */ }
      await sleep(120);
    }
    console.log(`      (timed out waiting for ${label} after ${timeoutMs}ms)`);
    return false;
  }
  close() { try { this.ws.close(); } catch { /* already gone */ } }
}

let server = null, browser = null;
function stopByPid(child) {
  if (!child || child.exitCode !== null) return;
  try { process.kill(child.pid, 'SIGTERM'); } catch { /* gone */ }
  setTimeout(() => { try { process.kill(child.pid, 'SIGKILL'); } catch { /* gone */ } }, 2000).unref();
}

/* ---------------------------------------- seed the synthetic board on disk */
function seedBoard(projectDir) {
  const bugs = path.join(projectDir, 'docs', 'bugs');
  fs.mkdirSync(bugs, { recursive: true });
  const openRows = BOARD.rows
    .map((r) => `| ${r.id} | ${r.title} | ${r.owner} | ${r.status} | ${r.sev} |`).join('\n');
  const doneRows = BOARD.done.map((d) => `| ${d.id} | ${d.title} | ${d.commit} |`).join('\n');
  fs.writeFileSync(path.join(bugs, 'INDEX.md'),
    `# Board\n\n## Open\n\n` +
    `| ID | Title | Owner | Status | Sev |\n|----|-------|-------|--------|-----|\n${openRows}\n\n` +
    `## Done\n\n| ID | Title | Commit |\n|----|-------|--------|\n${doneRows}\n`);
  for (const r of BOARD.rows) {
    fs.writeFileSync(path.join(bugs, `${r.id}-${r.id.toLowerCase()}.md`),
      `# ${r.id} — ${r.title}\n\n- **Status:** OPEN\n- **Severity:** ${r.sev}\n\n` +
      `## Activity log (APPEND-ONLY)\n\n### 2026-08-13 — orchestrator\n- filed (synthetic guide fixture).\n`);
  }
  for (const d of BOARD.done) {
    fs.writeFileSync(path.join(bugs, `${d.id}-${d.id.toLowerCase()}.md`),
      `# ${d.id} — ${d.title}\n\n- **Status:** DONE\n`);
  }
}

/* Make a scratch project dir a real git repo so the crown git chip reads a
 * believable "on a branch, N uncommitted" instead of "no git". Called AFTER the
 * server has scaffolded whatever it writes on registration, so the first commit
 * captures a CLEAN baseline; then exactly two small edits give a modest dirty
 * count. Uses an explicit git binary to sidestep any agent git-shim on PATH; all
 * data is synthetic. */
function bootstrapGit(dir) {
  const GIT = fs.existsSync('/usr/bin/git') ? '/usr/bin/git' : 'git';
  const run = (...args) => execFileSync(GIT, ['-C', dir, ...args], {
    stdio: 'ignore',
    // identities are deliberately NOT email-shaped (no @) — this is a throwaway
    // synthetic repo and an email literal has no business in a shipped script
    env: { ...process.env, GIT_AUTHOR_NAME: 'demo', GIT_AUTHOR_EMAIL: 'demo',
      GIT_COMMITTER_NAME: 'demo', GIT_COMMITTER_EMAIL: 'demo' },
  });
  run('init', '-q', '-b', 'main');
  run('add', '-A');
  run('commit', '-q', '-m', 'scaffold the activity feed service');
  // leave two small uncommitted edits so the chip shows a modest dirty count
  fs.writeFileSync(path.join(dir, 'README.md'), '# aurora-web\n\nActivity feed service.\n\nKeyset pagination for the feed.\n');
  fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '# Changelog\n\n- cursor pagination for the activity feed\n');
}

async function registerProject(base, hostPath, name) {
  const r = await (await fetch(`${base}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hostPath, name }),
  })).json();
  if (!r.project?.id) throw new Error(`could not register ${name}: ${JSON.stringify(r)}`);
  return r.project.id;
}

/* --------- browser-side helpers (injected once after boot) --------------- */
const BROWSER_INIT = `
window.__readme = (() => {
  const S = window.__station;
  const st = S.state;
  const now = Date.now();
  const iso = (ms) => new Date(now - ms).toISOString();

  function inject(F, sessions, auroraId) {
    st.live = false; st.effective = null; st.pendingNew = null; st.snap = null;
    st.viewing = 'main';
    st.projects = F.projects.map((p) => ({
      id: p.id, name: p.name, hostPath: p.hostPath, isolation: p.isolation,
      lastActivityAt: iso(p.recencyMs),
      settings: {
        model: p.model, effort: null, permissionMode: p.permissionMode,
        instructions: (p.instructions || []).map((tid) => ({ templateId: tid, enabled: true })),
        mounts: p.mounts || [], tools: p.tools || {}, provider: 'anthropic',
        browser: { enabled: false },
      },
    }));
    st.projSort = 'recency';
    S.resortProjects();
    st.showInactive = false;
    // Populate aurora-web's session group, select its pinned session.
    const pinned = sessions.find((s) => s.pinned) || sessions[0];
    st.expanded = new Set([auroraId]);
    st.sessions = new Map([[auroraId, {
      loaded: true, loading: false, error: null, shown: 6, windowed: true,
      encodedDir: 'r-enc-aurora', dirs: [],
      list: sessions.map((s) => ({
        sessionId: s.id, encodedDir: 'r-enc-aurora', displayTitle: s.title,
        os: 'linux', lastActivityAt: iso(s.agoMs), pinned: !!s.pinned,
      })),
    }]]);
    st.current = { projectId: auroraId, encodedDir: 'r-enc-aurora', sessionId: pinned.id, title: pinned.title, os: 'linux' };
    S.renderTree();
    S.paintCrown();
    return auroraId;
  }

  function transcript(messages) {
    const th = S.mainThread();
    // wipe any boot-time empty-state lede so only the synthetic turns show
    th.paneEl.innerHTML = '';
    th.claudeBody = null; th.stream = null;
    S.renderMessages(th, messages);
    // Give the main pane the on-visibility class so the rendered turns show
    // (the pane is hidden until its thread is the viewed one).
    S.showThread('main');
    // Pin this session's engine to Anthropic so the Model picker resolves the
    // full Claude catalogue instead of the "engine not known yet" fallback row.
    if (st.current && st.current.sessionId) S.declareLockedProvider(st.current.sessionId, 'anthropic');
    // the live model chip reads as the project default (no silent-fallback flag)
    st.live = true;
    st.effective = { effective: { model: 'claude-sonnet-4-5' }, capabilities: {} };
    S.paintModelChip && S.paintModelChip();
    const chip = document.querySelector('#modelChip');
    if (chip) delete chip.dataset.flag;
  }

  return { inject, transcript };
})();
`;

async function captureFull(cdp, outFile) {
  const cap = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const buf = Buffer.from(cap.data, 'base64');
  fs.writeFileSync(path.join(OUTDIR, outFile), buf);
  return buf.length;
}

async function main() {
  fs.mkdirSync(OUTDIR, { recursive: true });
  const PORT = await freePort();
  const BASE = `http://127.0.0.1:${PORT}`;

  const dirs = {};
  for (const p of PROJECTS) {
    const d = path.join(PROJ_ROOT, p.dir);
    fs.mkdirSync(d, { recursive: true });
    dirs[p.key] = d;
    if (p.hasBoard) seedBoard(d);
  }

  server = spawn(process.execPath, [path.join(ROOT, 'src', 'server', 'index.ts')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', CLAUDE_STATION_DATA: DATA, CLAUDE_PROJECTS_DIR: STORE },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  server.stderr?.on('data', (d) => process.stderr.write(`  [server!] ${d}`));
  let up = false;
  for (let i = 0; i < 80 && !up; i++) { try { await fetch(`${BASE}/api/health`); up = true; } catch { await sleep(200); } }
  if (!up) throw new Error('server never became healthy');

  const ids = {};
  for (const p of PROJECTS) ids[p.key] = await registerProject(BASE, dirs[p.key], p.name);
  const auroraId = ids['aurora-web'];
  // Now that registration has scaffolded whatever it writes, make aurora a git
  // repo with a clean baseline + two small dirty files (believable crown chip).
  bootstrapGit(dirs['aurora-web']);

  const patched = {
    projects: PROJECTS.map((p) => ({
      id: ids[p.key], name: p.name, hostPath: dirs[p.key], isolation: p.isolation,
      model: p.model, permissionMode: p.permissionMode, recencyMs: p.recencyMs,
      instructions: p.instructions, mounts: p.mounts, tools: p.tools,
    })),
  };
  // the pinned session's title matches the transcript's first user message
  const sessions = SESSIONS['aurora-web'].map((s) => s.pinned ? { ...s, title: SESSION_TITLE } : s);

  browser = spawn(BRAVE, [
    '--headless=new', `--user-data-dir=${PROFILE}`, '--remote-debugging-port=0',
    '--no-first-run', '--disable-extensions', '--force-color-profile=srgb',
    `--window-size=${VIEW.width},${VIEW.height}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let devPort = 0;
  for (let i = 0; i < 80 && !devPort; i++) {
    try { devPort = Number(fs.readFileSync(path.join(PROFILE, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { await sleep(200); }
  }
  if (!devPort) throw new Error('browser never wrote DevToolsActivePort');
  const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json();
  const cdp = await Cdp.connect(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });

  await cdp.send('Page.navigate', { url: `${BASE}/` });
  const booted = await cdp.waitFor('app booted', 'window.__station !== undefined', 60_000);
  if (!booted) throw new Error('app.js never booted');
  await sleep(800);
  await cdp.eval(BROWSER_INIT);

  const manifest = [];
  console.log(`\nCapturing 3 README screenshots → ${OUTDIR}\n`);

  // Common base state: sidebar + transcript + rail, used by all three shots.
  async function base() {
    await cdp.eval(`window.__station.closePops && window.__station.closePops();`);
    await cdp.eval(`window.__station.drawer && window.__station.drawer.close && window.__station.drawer.close();`);
    await cdp.eval(`(() => { location.hash=''; const t=document.querySelector('#ticketsView'); if(t)t.hidden=true; const g=document.querySelector('#guideView'); if(g)g.hidden=true; })()`);
    await cdp.eval(`window.__readme.inject(${JSON.stringify(patched)}, ${JSON.stringify(sessions)}, ${JSON.stringify(auroraId)})`);
    await cdp.eval(`window.__readme.transcript(${JSON.stringify(MESSAGES)})`);
    await cdp.eval(`window.__station.refreshRail(true)`);
    // fetch the real git status for aurora so the crown chip reads a branch + dirty count
    await cdp.eval(`(async () => { await window.__station.refreshGit(${JSON.stringify(auroraId)}); window.__station.paintCrown(); })()`);
    await cdp.waitFor('transcript', `document.querySelector('#panes .you, .pane .you') !== null`, 8000);
    await cdp.waitFor('rail', `document.querySelector('#railSummary') !== null`, 8000);
    await cdp.waitFor('git chip', `document.querySelector('#gitBtn[data-repo="true"]') !== null`, 6000);
    await sleep(500);
  }

  // 1) dashboard
  await base();
  let bytes = await captureFull(cdp, 'screenshot-dashboard.png');
  manifest.push({ outFile: 'screenshot-dashboard.png', bytes });
  console.log(`  ok   screenshot-dashboard.png     (${(bytes / 1024).toFixed(0)}kB)`);

  // 2) model picker — open the Model+Effort picker at the crown chip.
  // Use the catalog ALIAS ('sonnet') as the effective model so the "Sonnet" row
  // lights by a clean value-match — instead of the inherited default resolving
  // to the wire id 'claude-sonnet-4-5', which lights the "Project default" row
  // with an "inherited" tag jammed against the id (a real but distracting label
  // quirk we do not want on the hero).
  await base();
  await cdp.eval(`(() => { const S = window.__station; S.state.effective = { effective: { model: 'sonnet', effort: null }, capabilities: {} }; S.paintModelChip && S.paintModelChip(); return true; })()`);
  await cdp.eval(`(() => { const c = document.querySelector('#modelChip'); if (c) c.click(); return true; })()`);
  const pickOpen = await cdp.waitFor('model popover', `document.querySelector('#modelPop.open') !== null`, 6000);
  await sleep(400);
  bytes = await captureFull(cdp, 'screenshot-model-picker.png');
  manifest.push({ outFile: 'screenshot-model-picker.png', bytes, pickOpen });
  console.log(`  ${pickOpen ? 'ok  ' : 'MISS'} screenshot-model-picker.png  (${(bytes / 1024).toFixed(0)}kB)`);

  // 3) settings drawer
  await base();
  await cdp.eval(`window.__station.drawer.open('settings')`);
  const drawerOpen = await cdp.waitFor('settings modal', `!!document.querySelector('#smodal:not([hidden])')`, 6000);
  await sleep(600);
  bytes = await captureFull(cdp, 'screenshot-settings.png');
  manifest.push({ outFile: 'screenshot-settings.png', bytes, drawerOpen });
  console.log(`  ${drawerOpen ? 'ok  ' : 'MISS'} screenshot-settings.png      (${(bytes / 1024).toFixed(0)}kB)`);

  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  cdp.close();
  console.log(`\n3/3 shots written → ${OUTDIR}\nmanifest → ${MANIFEST}`);
}

main().catch((err) => {
  console.error(`\nFATAL: ${err.stack ?? err.message}`);
  process.exitCode = 1;
}).finally(() => {
  stopByPid(browser);
  stopByPid(server);
  setTimeout(() => {
    for (const d of [DATA, STORE, PROFILE, PROJ_ROOT]) fs.rmSync(d, { recursive: true, force: true });
    process.exit(process.exitCode ?? 0);
  }, 2500);
});
