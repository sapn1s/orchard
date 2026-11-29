#!/usr/bin/env node
/**
 * verify-feat-218-chat-ui.mjs — FEAT-218 end to end on a SCRATCH server: the chat-answer
 * route + `board-tool chat-answer` verb, then the card in a real headless browser (both themes):
 * "You answered A in chat", the user's words as a link → the session opens, scrolls to the
 * message, the exact span is marked; "Reopen — answer it on the card instead" holds the form.
 *
 * Real artifacts, read-only: the real session transcript (copied into a scratch store) and a
 * scratch copy of this worktree's board. Free port, scratch data dir, killed by pid.
 *   node scripts/verify-feat-218-chat-ui.mjs [--shots=<dir>]
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { chromium } from '@playwright/test';
import { isolatedServerEnv } from './lib/station-boot.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENTRY = path.join(ROOT, 'src', 'server', 'index.ts');
const BRAVE = process.env.QA_BRAVE_PATH ?? '/usr/bin/brave';
const SHOTS = (process.argv.find((a) => a.startsWith('--shots=')) ?? '').slice(8) || null;
const SID = '6c9de2c9-b1d8-44c7-9bcc-8ba5a6934ed0';
const U215 = '9e5fc8a6-19fd-4ae5-8a33-47f5ce8a2688';
const U023 = '9eb8a69a-6937-4b5a-a69a-90143e42e6af';
const CRIT_SID = 'e78f184f-3573-4ea1-9ecd-314daad3057b';
const CRIT_UUID = '0b0bc125-12db-44ca-bd59-88a68510e551';

let pass = 0; let fail = 0;
const check = (name, ok, detail = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

const S = fs.mkdtempSync(path.join(os.tmpdir(), 'feat218-ui-'));
const data = path.join(S, 'data'); fs.mkdirSync(data);
const storeRoot = path.join(S, 'cfg');
const cc = await import(path.join(ROOT, 'scripts/lib/closure-contract.mjs'));
const realFile = cc.locateSessionTranscripts(SID)[0];
const critFile = cc.locateSessionTranscripts(CRIT_SID)[0];
if (!realFile || !critFile) { console.log('SKIP-FAIL: real transcripts not found'); process.exit(2); }
const host = path.join(S, 'host');
// r8 binds a cited session to its project (the cwd the session recorded). The scratch project
// lives at S/host, so the copied REAL transcripts are re-rooted there: each line's cwd under the
// original project dir is rewritten to the same place under S/host. Every other byte is the real
// session (uuids, texts, timestamps), so this stays a realistic-state fixture.
for (const f of [realFile, critFile]) {
  const d = path.join(storeRoot, 'projects', path.basename(path.dirname(f)));
  fs.mkdirSync(d, { recursive: true });
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  const orig = lines.map((l) => { try { return JSON.parse(l).cwd; } catch { return null; } }).find(Boolean);
  fs.writeFileSync(path.join(d, path.basename(f)), lines.map((l) => {
    let j; try { j = JSON.parse(l); } catch { return l; }
    if (orig && typeof j.cwd === 'string' && (j.cwd === orig || j.cwd.startsWith(orig + path.sep))) { j.cwd = host + j.cwd.slice(orig.length); return JSON.stringify(j); }
    return l;
  }).join('\n'));
}
// The worktree's board; a clean-room copy has none, so fall back to the Orchard checkout's
// (read-only: it is only COPIED into scratch; its history dates the decisions).
const realBoard = [path.join(ROOT, 'docs/bugs'), process.env.ORCHARD_HOME && path.join(process.env.ORCHARD_HOME, 'docs/bugs'), path.join(os.homedir(), 'projects/orchard/docs/bugs')]
  .find((d) => d && fs.existsSync(path.join(d, 'INDEX.md')));
if (!realBoard) { console.log('SKIP-FAIL: no board to copy (worktree, $ORCHARD_HOME, ~/projects/orchard)'); process.exit(2); }
console.log(`info  board copied from ${realBoard.replace(os.homedir(), '~')}`);
fs.cpSync(realBoard, path.join(host, 'docs/bugs'), { recursive: true });
process.env.CLAUDE_STATION_DATA = data; // before any server module loads in THIS process
const tickets = await import(path.join(ROOT, 'src/server/tickets.ts'));
const board = await import(path.join(ROOT, 'src/server/board.ts'));
const led = await import(path.join(ROOT, 'scripts/lib/chat-ledger.mjs'));
const pick = (id) => fs.readdirSync(realBoard).find((n) => n.startsWith(`${id}-`) && n.endsWith('.md'));
// The live board has since RECORDED these two chat answers (2026-11-29); the suite replays them
// from an unanswered state, so the scratch copy drops the chat answers (typed entry + its
// "via chat" Activity-log entry). The decision — and so its decisionKey — is untouched.
const schema = await import(path.join(ROOT, 'scripts/lib/ticket-schema.mjs'));
for (const id of ['FEAT-215', 'FEAT-023']) {
  const f = path.join(host, 'docs/bugs', pick(id));
  const md = fs.readFileSync(f, 'utf8');
  const p = schema.parseTicket(md, { mode: 'auto' });
  const ans = p.record?.decision?.answers;
  if (!Array.isArray(ans) || !ans.some((a) => a.chat_ref)) continue;
  const record = { ...p.record, decision: { ...p.record.decision, answers: ans.filter((a) => !a.chat_ref) } };
  const body = schema.extractTicketBlock(md).body.replace(/\n### [^\n]*you \(answer · via chat[^\n]*\n[\s\S]*?(?=\n### |$)/g, '');
  fs.writeFileSync(f, schema.formatTicket(record, body));
}
for (const id of ['FEAT-215', 'FEAT-023']) {
  const f = path.join(realBoard, pick(id));
  const t = tickets.decisionEstablishedAt(f, board.decisionKey(fs.readFileSync(f, 'utf8'))) / 1000;
  fs.utimesSync(path.join(host, 'docs/bugs', pick(id)), t, t);
}
for (const u of [U215, U023]) {
  const r = led.seedChatLedger(data, SID, u, [storeRoot]);
  check(`seed ${u.slice(0, 8)} into the scratch ledger`, r.ok, r.code ?? '');
}

const port = await freePort();
const env = isolatedServerEnv({ PORT: String(port), HOST: '127.0.0.1', CLAUDE_STATION_DATA: data, CLAUDE_PROJECTS_DIR: path.join(storeRoot, 'projects'), ORCHARD_TRANSCRIPT_ROOTS: storeRoot });
const child = spawn(process.execPath, [ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'] });
let srvErr = '';
child.stderr.on('data', (d) => { srvErr += d; });
const BASE = `http://127.0.0.1:${port}`;
let browser = null;
try {
  let up = false;
  for (let i = 0; i < 200 && !up; i++) { try { up = (await fetch(`${BASE}/api/health`)).ok; } catch { await sleep(200); } }
  if (!up) throw new Error(`scratch server did not come up: ${srvErr.slice(-800)}`);
  const reg = await (await fetch(`${BASE}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hostPath: host, name: 'feat218', applyMethod: false }) })).json();
  const pid = reg.project?.id ?? reg.id;
  check('scratch project registered', !!pid, reg);

  // The verb, through the route (the one writer).
  const tool = (args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/board-tool.mjs'), ...args], { cwd: host, encoding: 'utf8', env: { ...process.env, ORCHARD_URL: BASE, ORCHARD_BOARD_TOOL_ROOT: host } });
  const bad = tool(['chat-answer', '--id=FEAT-215', `--session=${CRIT_SID}`, `--message=${CRIT_UUID}`, '--quote=215 yes']);
  check('must-FAIL over HTTP: the agent dispatch prompt\'s "215 yes" is refused (not-in-ledger)', bad.status !== 0 && /not-in-ledger/.test(bad.stdout + bad.stderr), (bad.stdout + bad.stderr).slice(0, 200));
  const r1 = tool(['chat-answer', '--id=FEAT-215', `--session=${SID}`, `--message=${U215}`, '--quote=215 yes']);
  check('verb: FEAT-215 ← "215 yes" recorded via the route', r1.status === 0 && /"chose"/.test(r1.stdout), (r1.stdout + r1.stderr).slice(0, 300));
  {
    // FEAT-218 r2 — what `board-tool chat-answer` wrote must pass the leak scanner (public repo).
    const lt = await import(path.join(ROOT, 'scripts/lib/leak-tokens.mjs'));
    const md = fs.readFileSync(path.join(host, 'docs/bugs', pick('FEAT-215')), 'utf8');
    const hits = lt.findLeaks(md);
    check('must-FAIL r2: the ticket board-tool chat-answer wrote is leak-clean, no encoded_dir', hits.length === 0 && !/"encoded_dir"/.test(md), hits.map((h) => `L${h.lineNo}:${h.token}`).join(', '));
  }
  const r2 = tool(['chat-answer', '--id=FEAT-023', `--session=${SID}`, `--message=${U023}`, '--quote=023 park , tailscale works']);
  check('verb: FEAT-023 ← "023 park , tailscale works" recorded', r2.status === 0, (r2.stdout + r2.stderr).slice(0, 300));
  const again = tool(['chat-answer', '--id=FEAT-215', `--session=${SID}`, `--message=${U215}`, '--quote=215 yes']);
  check('must-FAIL over HTTP: answering again → already-answered', again.status !== 0 && /already-answered/.test(again.stdout + again.stderr));

  browser = await chromium.launch({ headless: true, executablePath: BRAVE });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  for (const theme of ['light', 'dark']) {
    await page.goto(`${BASE}/#/tickets/FEAT-215?project=${encodeURIComponent(pid)}`);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.waitForSelector('#tvDetail .tv-decide .dc-chat-link', { timeout: 20000 });
    const card = await page.evaluate(() => {
      const c = document.querySelector('#tvDetail .tv-decide');
      return { state: c.dataset.state, head: c.querySelector('.dc-answered-h')?.textContent ?? '', quote: c.querySelector('.dc-chat-q')?.textContent ?? '', reopen: c.querySelector('.dc-reopen > summary')?.textContent ?? '', form: !!c.querySelector('.dc-reopen input[type=radio]') };
    });
    check(`[${theme}] card reads "You answered A in chat"`, /You answered A in chat/.test(card.head), card.head);
    check(`[${theme}] the user's words are quoted on the link`, card.quote.includes('215 yes'), card.quote);
    check(`[${theme}] "Reopen — answer it on the card instead" holds the answer form`, /Reopen/.test(card.reopen) && card.form, card);
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.locator('#tvDetail .tv-decide').screenshot({ path: path.join(SHOTS, `card-${theme}.png`) }); }
    await page.click('#tvDetail .tv-decide .dc-chat-link');
    const landed = await page.waitForFunction(() => {
      const m = document.querySelector('mark.chat-ref-mark');
      if (!m) return null;
      const r = m.getBoundingClientRect();
      return { text: m.textContent, inView: r.top >= 0 && r.bottom <= innerHeight, msg: m.closest('[data-i]')?.getAttribute('data-i') ?? null };
    }, null, { timeout: 30000 }).then((h) => h.jsonValue()).catch((e) => ({ err: String(e).slice(0, 200) }));
    await sleep(900); // the smooth scroll settles
    const inView = await page.evaluate(() => { const m = document.querySelector('mark.chat-ref-mark'); if (!m) return false; const r = m.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    check(`[${theme}] click → the session opens and the exact span is marked`, landed?.text === '215 yes' && landed?.msg != null, landed);
    check(`[${theme}] the marked span is scrolled into view`, inView);
    const visible = await page.evaluate(() => {
      // The VISIBLE element at the mark's centre must be the mark (or inside it): proves the
      // landing is on screen, not behind the board overlay.
      const m = document.querySelector('mark.chat-ref-mark'); if (!m) return { ok: false };
      const r = m.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { ok: !!top && (top === m || m.contains(top)), top: top?.className ?? null, hash: location.hash };
    });
    check(`[${theme}] the marked span is the top-most element (the board is no longer over it)`, visible.ok, visible);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `landed-${theme}.png`) });
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3));
} catch (e) {
  check('harness', false, String(e?.stack ?? e).slice(0, 600));
} finally {
  if (browser) await browser.close().catch(() => {});
  try { process.kill(child.pid, 'SIGTERM'); } catch { /* gone */ }
  setTimeout(() => { try { process.kill(child.pid, 'SIGKILL'); } catch { /* gone */ } }, 2500).unref();
}
console.log(`\n${pass} passed, ${fail} failed  (scratch: ${S})`);
process.exitCode = fail ? 1 : 0;
