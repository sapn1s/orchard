/**
 * FEAT-211 (round 10) — END-TO-END route acceptance for the `from:me` author
 * filter over AGENT-started sessions, the leak the user reopened on:
 *
 *   from:me <word> returned agent-dispatched lanes (another project's codex plan
 *   reviews, board-tool ticket agents, resume-intel CANDIDATE agents) whose
 *   user-role text was LLM-written, not typed by the human.
 *
 *   node scripts/verify-feat-211-codex-route.mjs
 *
 * Boots the REAL server (src/server/index.ts) against an ISOLATED scratch store
 * (CLAUDE_PROJECTS_DIR) + an isolated scratch codex store (CODEX_HOME) — never
 * the real stores, never the running service, ephemeral free port. It proves the
 * actual /api/search route (the client's contract) threads codex `originator`
 * and the agent-briefing fallback, over a realistic mix:
 *
 *   · a codex rollout launched by an AGENT   (originator 'orchard')      → EXCLUDED from:me
 *   · a codex rollout from the interactive TUI(originator 'codex-tui')    → KEPT    from:me (human)
 *   · a Claude agent-briefing session        (first msg 'CANDIDATE FACTS')→ EXCLUDED from:me
 *   · a genuine human Claude session         (typed prose)               → KEPT    from:me
 *
 * must-FAIL framing: PLAIN search (no author) returns ALL FOUR — so they are
 * indexed and matchable; the DELTA (from:me drops exactly the two agent-started
 * ones) is the filter doing the work, not a missing index. The pre-fix
 * derivation kept the two agent sessions (resolveStartedBy()==='user'); that
 * must-FAIL is proven at the unit layer in verify-feat-211.mjs §L.
 *
 * Kills only the server pid it spawned; removes its own scratch dir.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { isolatedServerEnv } from './lib/station-boot.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const ENTRY = path.join(ROOT, 'src', 'server', 'index.ts');
const SENTINEL = 'quxzzcodex77';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, name, observed) => { console.log(`  ${c ? 'PASS' : 'FAIL'}  ${name}${observed === undefined ? '' : `\n        observed: ${typeof observed === 'string' ? observed : JSON.stringify(observed)}`}`); c ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
async function freePort() { return new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); }); }

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'feat211cx-'));
const DATA = path.join(SCRATCH, 'data'), STORE = path.join(SCRATCH, 'store');
const CODEX_HOME = path.join(SCRATCH, 'codex'), WORK = path.join(SCRATCH, 'work');
const WORK_PROJ = path.join(WORK, 'proj');
for (const d of [DATA, STORE, WORK, WORK_PROJ]) fs.mkdirSync(d, { recursive: true });
const FAKE = path.join(WORK, 'fake-claude.mjs');
fs.writeFileSync(FAKE, 'process.stdin.resume();\n');

let server = null;
function cleanup() {
  try { if (server && server.exitCode === null) process.kill(server.pid, 'SIGKILL'); } catch { /* gone */ }
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* */ }
}
process.on('exit', cleanup);

/* ── Claude transcript lines (the server's own store format) ── */
const encOf = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
function claudeEntry(role, sid, text) {
  return JSON.stringify({ type: role, sessionId: sid, cwd: WORK_PROJ, timestamp: new Date().toISOString(), uuid: `${role}-${randomUUID().slice(0, 8)}`,
    message: { role, ...(role === 'assistant' ? { model: 'claude-haiku-4-5' } : {}), content: [{ type: 'text', text }] }, entrypoint: 'sdk-ts' });
}
function writeClaude(encodedDir, sid, lines, ageSec = 60) {
  const dir = path.join(STORE, encodedDir); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${sid}.jsonl`);
  fs.writeFileSync(f, lines.join('\n') + '\n');
  const t = (Date.now() - ageSec * 1000) / 1000; fs.utimesSync(f, t, t);
}

/* ── native codex rollout (CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl) ── */
function writeCodex(sid, originator, userText, ageSec = 60) {
  const day = path.join(CODEX_HOME, 'sessions', '2026', '11', '28');
  fs.mkdirSync(day, { recursive: true });
  const meta = JSON.stringify({ timestamp: '2026-11-28T10:00:00.000Z', type: 'session_meta', payload: {
    session_id: sid, id: sid, timestamp: '2026-11-28T10:00:00.000Z', cwd: WORK_PROJ,
    originator, cli_version: '0.0.0-test', model: 'gpt-5', model_provider: 'openai' } });
  const userMsg = JSON.stringify({ timestamp: '2026-11-28T10:00:05.000Z', type: 'response_item', payload: {
    type: 'message', role: 'user', content: [{ type: 'input_text', text: userText }] } });
  const asst = JSON.stringify({ timestamp: '2026-11-28T10:00:06.000Z', type: 'response_item', payload: {
    type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ack' }] } });
  const f = path.join(day, `rollout-2026-11-28T10-00-00-${sid}.jsonl`);
  fs.writeFileSync(f, [meta, userMsg, asst].join('\n') + '\n');
  const t = (Date.now() - ageSec * 1000) / 1000; fs.utimesSync(f, t, t);
}

async function main() {
  const env = isolatedServerEnv({
    PORT: '0', HOST: '127.0.0.1', CLAUDE_STATION_DATA: DATA, CLAUDE_PROJECTS_DIR: STORE,
    CODEX_HOME, CLAUDE_STATION_CLAUDE_BIN: FAKE, CLAUDE_STATION_MCP_READY_TIMEOUT_MS: '0',
  });
  const PORT = await freePort();
  env.PORT = String(PORT);
  const BASE = `http://127.0.0.1:${PORT}`;
  server = spawn(process.execPath, [ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
  let up = false;
  for (let i = 0; i < 200 && !up; i++) { try { const r = await fetch(`${BASE}/api/projects`); if (r.ok) up = true; } catch { await sleep(150); } }
  if (!up) throw new Error(`scratch server never came up:\n${log.slice(-1500)}`);

  const reg = await (await fetch(`${BASE}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hostPath: WORK_PROJ, name: 'feat211cx', isolation: 'direct' }) })).json();
  const projectId = reg.project?.id;
  const encodedDir = reg.project?.encodedDir ?? encOf(WORK_PROJ);
  if (!projectId) throw new Error(`register failed: ${JSON.stringify(reg)}`);

  // Fixtures.
  const H = randomUUID();      // genuine human Claude session
  const BRF = randomUUID();    // Claude agent-briefing (CANDIDATE FACTS) — record-less
  const CXA = randomUUID();    // codex rollout, originator 'orchard', briefing first turn (agent)
  const CXH = randomUUID();    // codex rollout, originator 'codex-tui', human prose (human)
  const CXT = randomUUID();    // agent codex lane WITH an Orchard/claude twin owning the id
  const CXD = randomUUID();    // HUMAN dashboard codex session, originator 'orchard', with twin
  writeClaude(encodedDir, H, [claudeEntry('user', H, `ok please ${SENTINEL} the remaining work`), claudeEntry('assistant', H, 'on it')], 40);
  writeClaude(encodedDir, BRF, [claudeEntry('user', BRF, `CANDIDATE FACTS. This is the whole of what is known about him. Mention ${SENTINEL} in the writeup.`), claudeEntry('assistant', BRF, 'done')], 80);
  writeCodex(CXA, 'orchard', `You are reviewing the production plan. Confirm ${SENTINEL} is handled.`, 50);
  writeCodex(CXH, 'codex-tui', `can you ${SENTINEL} this for me, i typed it myself`, 70);
  // Twinned agent codex lane: Orchard drives a codex review lane, so a claude-format
  // twin transcript shares the id and WINS the pool. The twin's first turn is the
  // AGENT BRIEFING — folded by the bounded opener fallback (NOT the originator; r11).
  writeClaude(encodedDir, CXT, [claudeEntry('user', CXT, `You are a maintainer of this product. ${SENTINEL} the review.`), claudeEntry('assistant', CXT, 'ack')], 55);
  writeCodex(CXT, 'claude-station', `You are a maintainer of this product. ${SENTINEL} the review.`, 55);
  // r11 REGRESSION GUARD (IV 64b6dcc3): the user's OWN dashboard codex session also
  // carries originator 'orchard' and has an Orchard twin, but its first turn is HUMAN
  // prose and there is no provenance record. It MUST stay in from:me — folding on the
  // originator (pre-r11) dropped real human session 01a06236 (31 typed turns).
  writeClaude(encodedDir, CXD, [claudeEntry('user', CXD, `can u ${SENTINEL} based on ur given instrctruions, i typed this myself`), claudeEntry('assistant', CXD, 'sure')], 45);
  writeCodex(CXD, 'orchard', `can u ${SENTINEL} based on ur given instrctruions, i typed this myself`, 45);

  const apiSessions = async (author) => {
    const p = new URLSearchParams({ q: SENTINEL, project: projectId });
    if (author) p.set('author', author);
    const r = await (await fetch(`${BASE}/api/search?${p}`)).json();
    return new Set((r.hits || []).map((h) => h.sessionId));
  };

  const plain = await apiSessions(null);
  // must-FAIL framing: all six indexed + matchable, else the from:me delta is meaningless.
  ok(plain.has(H) && plain.has(BRF) && plain.has(CXA) && plain.has(CXH) && plain.has(CXT) && plain.has(CXD),
    'PLAIN search indexes all six (human + briefing + codex-agent + codex-human + codex-twin-agent + codex-dashboard-human)', { got: [...plain] });

  const me = await apiSessions('me');
  ok(eq(me, new Set([H, CXH, CXD])),
    'from:me KEEPS human Claude + codex-tui + human dashboard codex, DROPS CANDIDATE briefing + agent codex lanes', { me: [...me], expected: [H, CXH, CXD] });
  ok(!me.has(CXA), 'from:me EXCLUDES the agent codex session (user lead example: a codex plan review)');
  ok(!me.has(BRF), 'from:me EXCLUDES the record-less CANDIDATE agent-briefing session');
  ok(!me.has(CXT), 'from:me EXCLUDES the Orchard-TWINNED agent codex lane via its briefing opener (not originator)');
  ok(me.has(CXH), 'from:me KEEPS the interactive codex-tui session (a human typed it)');
  ok(me.has(CXD), 'from:me KEEPS the human DASHBOARD codex session (originator orchard, no record) — IV 64b6dcc3 regression guard');
  ok(me.has(H), 'from:me KEEPS the genuine human Claude session');

  console.log(`\nFEAT-211 codex-route: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
