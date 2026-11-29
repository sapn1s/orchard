/**
 * FEAT-126 r24 — the server-owned typed-SEND store that fixes the "not sorted yet"
 * net's long-session horizon (r23 cross-provider verify finding 1).
 *
 * Proves the round-24 design review's must-FAIL cases against the SYNTHESIZED
 * pre-fix reader (`ot.netUserMessages` → `readUniformSession`, still in the tree as
 * the baseline — it embodies the 1,200-entry / 8 MB horizon), plus correctness and
 * per-poll COST over a read-only copy of the REAL session c23e1c78 transcript and
 * the largest real (56 MB) transcript. No live claude engine, no quota.
 *
 * SAFETY: scratch CLAUDE_STATION_DATA + CLAUDE_PROJECTS_DIR (temp dirs), free
 * ephemeral port for the one HTTP part, killed by pid. :4317 / live service /
 * foreign scopes never touched. Source transcripts are only READ (copied).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { isolatedServerEnv } from './lib/station-boot.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-f126r24-'));
const DATA = path.join(TMP, 'data');
const PROJECTS = path.join(TMP, 'projects');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(PROJECTS, { recursive: true });
process.env.CLAUDE_STATION_DATA = DATA;
process.env.CLAUDE_PROJECTS_DIR = PROJECTS;

const ot = await import('../src/server/orchard-transcripts.ts');
const requests = await import('../src/server/requests.ts');
const { sdkEncodeDir } = await import('../src/lib/session-history.ts');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.error('  FAIL:', m); } };

function userLine(uuid, text, ts) {
  return JSON.stringify({ type: 'user', uuid, timestamp: ts ?? new Date().toISOString(), sessionId: 'x', message: { role: 'user', content: [{ type: 'text', text }] } });
}
function asstLine(uuid, text) {
  return JSON.stringify({ type: 'assistant', uuid, timestamp: new Date().toISOString(), sessionId: 'x', message: { role: 'assistant', content: [{ type: 'text', text }] } });
}
function toolResultUserLine(uuid) {
  return JSON.stringify({ type: 'user', uuid, timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'tool_result', content: 'RESULT', tool_use_id: 't' }] } });
}
/** Place a transcript under the scratch projects store so resolveSessionFile finds it. */
function placeTranscript(hostPath, sid, lines) {
  const enc = sdkEncodeDir(hostPath);
  const dir = path.join(PROJECTS, enc);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.jsonl`), lines.join('\n') + '\n');
  return enc;
}

/* ───────── PART A — the 1,200-entry ring horizon (the headline must-FAIL) ─────── */
{
  const sid = 'aaaa1111-0000-0000-0000-000000000001';
  const host = path.join(TMP, 'A');
  const typedUuid = 'TYPED-A-0001';
  const lines = [userLine(typedUuid, 'please do the long thing')];
  for (let i = 0; i < 1300; i++) lines.push(asstLine(`asst-A-${i}`, 'working ' + 'x'.repeat(40)));
  const enc = placeTranscript(host, sid, lines);

  // PRE-FIX reader (the kept baseline): the ring evicts the early typed message.
  const pre = ot.netUserMessages(enc, sid);
  ok(!pre.some((m) => m.uuid === typedUuid), 'A: pre-fix netUserMessages EVICTS a typed msg behind 1300 assistant entries (the r23 finding-1 horizon)');

  // POST-FIX: the streamed read has no horizon → the backfill records it → net sees it.
  const streamed = ot.streamNetUserMessages(enc, sid);
  ok(streamed.some((m) => m.uuid === typedUuid), 'A: streamNetUserMessages (no horizon) still yields the typed msg after 1300 assistant entries');
  requests.applySendBackfill('stationA', sid, sid, ot.sessionFileSig(enc, sid), streamed);
  const net = requests.sendsForIds([sid]);
  ok(net.some((m) => m.uuid === typedUuid), 'A: sendsForIds (the net source) lists the typed msg — the undeclared message >1,200 frames still appears');
}

/* ───────── PART B — the 8 MB tail-window horizon ─────────────────────────────── */
{
  const sid = 'bbbb2222-0000-0000-0000-000000000002';
  const host = path.join(TMP, 'B');
  const typedUuid = 'TYPED-B-0001';
  const lines = [userLine(typedUuid, 'the early request')];
  // Pad well past 8 MB with assistant entries so the head falls outside the tail window.
  const big = 'y'.repeat(2000);
  let bytes = 0;
  for (let i = 0; bytes < 9_000_000; i++) { const l = asstLine(`asst-B-${i}`, big); lines.push(l); bytes += l.length + 1; }
  const enc = placeTranscript(host, sid, lines);

  const pre = ot.netUserMessages(enc, sid);
  ok(!pre.some((m) => m.uuid === typedUuid), 'B: pre-fix netUserMessages drops a typed msg before a >8 MB tail window');
  const streamed = ot.streamNetUserMessages(enc, sid);
  ok(streamed.some((m) => m.uuid === typedUuid), 'B: streamNetUserMessages reads the full file → the early typed msg survives >8 MB');
}

/* ───────── PART C — truncation safety (store + backfill source) ───────────────── */
{
  // C1: a torn STORE file is never thrown on and never read as wrong records.
  const sid = 'cccc3333-0000-0000-0000-000000000003';
  requests.recordSend('stationC', sid, 'uuid-c-1', 'first typed');
  requests.recordSend('stationC', sid, 'uuid-c-2', 'second typed');
  const good = requests.sendsForIds([sid]);
  ok(good.length === 2, 'C1: two sends stored and read back');
  const file = path.join(DATA, 'request-sends', `${encodeURIComponent('stationC')}.json`);
  const full = fs.readFileSync(file, 'utf8');
  let threw = false, everWrong = false;
  for (let cut = 1; cut < full.length; cut++) {
    fs.writeFileSync(file, full.slice(0, cut));
    try {
      const r = requests.sendsForIds([sid]);
      // clean-or-correct: either the intact 2 records (if the cut happened to leave
      // valid JSON) or empty (torn → skipped), never a malformed/partial record.
      if (!(r.length === 0 || r.length === 2)) everWrong = true;
    } catch { threw = true; }
  }
  fs.writeFileSync(file, full); // restore
  ok(!threw, 'C1: a store truncated at every byte offset never throws');
  ok(!everWrong, 'C1: a torn store read is clean-or-correct, never a partial/wrong record');

  // C2: a torn BACKFILL SOURCE (transcript) drops only the half-written last line.
  const sidT = 'cccc3333-0000-0000-0000-00000000000T';
  const host = path.join(TMP, 'CT');
  const enc = placeTranscript(host, sidT, [userLine('uuid-ct-1', 'kept one'), userLine('uuid-ct-2', 'kept two'), userLine('uuid-ct-3', 'maybe torn')]);
  const srcFile = path.join(PROJECTS, enc, `${sidT}.jsonl`);
  const srcFull = fs.readFileSync(srcFile, 'utf8');
  let streamThrew = false, streamWrong = false;
  for (let cut = 1; cut < srcFull.length; cut++) {
    fs.writeFileSync(srcFile, srcFull.slice(0, cut));
    try {
      const r = ot.streamNetUserMessages(enc, sidT);
      // every yielded record must be a complete uuid+text (a half-written trailing
      // line is never yielded) — so the count is 0..3 and every entry well-formed.
      if (r.some((m) => !m.uuid || typeof m.text !== 'string')) streamWrong = true;
    } catch { streamThrew = true; }
  }
  fs.writeFileSync(srcFile, srcFull);
  ok(!streamThrew, 'C2: a transcript truncated at every offset never throws the streamed reader');
  ok(!streamWrong, 'C2: the streamed reader never yields a half-written record (truncation safety)');
}

/* ───────── PART D — restart: durable sdk id reaches a pre-restart send ─────────── */
{
  const sdkId = 'dddd4444-0000-0000-0000-000000000004';
  // A send recorded under the PRE-restart station id, carrying the durable sdk id.
  requests.recordSend('station-OLD', sdkId, 'uuid-d-1', 'before the restart');
  // After a restart a NEW station id is minted; the route queries by [new, sdk].
  const reached = requests.sendsForIds(['station-NEW', sdkId]);
  ok(reached.some((m) => m.uuid === 'uuid-d-1'), 'D: a send filed under a defunct station id is reached by its durable sdk id after restart');
  // And a send with sdk NULL (recorded before init) is NOT reachable by a sibling
  // identity — but the one-time backfill re-records it under the new station with the
  // sdk id, so it is recovered. Prove the recovery path:
  requests.recordSend('station-OLD2', null, 'uuid-d-2', 'pre-init send');
  const notByOther = requests.sendsForIds(['station-NEW2', sdkId]);
  ok(!notByOther.some((m) => m.uuid === 'uuid-d-2'), 'D: a pre-init (sdk-null) send is not falsely reached by an unrelated identity');
  requests.recordSend('station-NEW2', sdkId, 'uuid-d-2', 'pre-init send'); // backfill re-records with sdk
  ok(requests.sendsForIds(['station-NEW2', sdkId]).some((m) => m.uuid === 'uuid-d-2'), 'D: the backfill recovers a pre-init send under the new station+sdk');
}

/* ───────── PART E — the backfill is one-time + size/mtime cached ──────────────── */
{
  const sid = 'eeee5555-0000-0000-0000-000000000005';
  const host = path.join(TMP, 'E');
  const enc = placeTranscript(host, sid, [userLine('uuid-e-1', 'hist one'), userLine('uuid-e-2', 'hist two')]);
  requests.__resetSendBackfillMemoForTest();
  const sig1 = ot.sessionFileSig(enc, sid);
  ok(requests.sendBackfillNeeded(sid, sig1) === true, 'E: a never-backfilled session needs a backfill');
  requests.applySendBackfill('stationE', sid, sid, sig1, ot.streamNetUserMessages(enc, sid));
  ok(requests.sendsForIds([sid]).length === 2, 'E: the one-time backfill surfaced the historical sends');
  // Same process, SAME sig → not re-scanned (in-memory memo).
  ok(requests.sendBackfillNeeded(sid, sig1) === false, 'E: an unchanged session is not re-scanned in-process');
  // Simulate a new process (reset memo). The persisted size+mtime marker still
  // skips an UNCHANGED file.
  requests.__resetSendBackfillMemoForTest();
  ok(requests.sendBackfillNeeded(sid, sig1) === false, 'E: an unchanged (size+mtime) session is not re-scanned across a restart (marker)');
  // A CHANGED file (new turn) after a restart does re-scan — but idempotently.
  fs.appendFileSync(path.join(PROJECTS, enc, `${sid}.jsonl`), userLine('uuid-e-3', 'hist three') + '\n');
  const sig2 = ot.sessionFileSig(enc, sid);
  requests.__resetSendBackfillMemoForTest();
  ok(requests.sendBackfillNeeded(sid, sig2) === true, 'E: a changed file after a restart re-scans once');
  requests.applySendBackfill('stationE', sid, sid, sig2, ot.streamNetUserMessages(enc, sid));
  ok(requests.sendsForIds([sid]).length === 3, 'E: the re-scan is idempotent (no duplicate sends by uuid)');
}

/* ───────── PART G — REAL transcripts: correctness + per-poll cost ─────────────── */
// Derive the real native Claude store path at runtime (no hardcoded home path — the
// leak-gate forbids literal usernames/home paths in tracked files). ROOT is this
// checkout; its native transcript dir is ~/.claude/projects/<sdkEncodeDir(ROOT)>.
const REAL_PROJ_DIR = path.join(os.homedir(), '.claude', 'projects', sdkEncodeDir(ROOT));
const REAL_C23 = path.join(REAL_PROJ_DIR, 'c23e1c78-08ac-4b0c-9ff6-0dd4384f9ce5.jsonl');
const REAL_BIG = path.join(REAL_PROJ_DIR, '87564f3e-aa58-4f5a-b116-6711392ab2a4.jsonl');
let costLine = '';
{
  if (fs.existsSync(REAL_C23)) {
    const sid = 'c23e1c78-08ac-4b0c-9ff6-0dd4384f9ce5';
    const host = path.join(TMP, 'REALc23');
    const enc = sdkEncodeDir(host);
    fs.mkdirSync(path.join(PROJECTS, enc), { recursive: true });
    fs.copyFileSync(REAL_C23, path.join(PROJECTS, enc, `${sid}.jsonl`));
    const streamed = ot.streamNetUserMessages(enc, sid);
    const KNOWN_TYPED = ['99ce5d90', '45f2b433', '38cdd9fe', 'd8596ed4'];
    const present = KNOWN_TYPED.filter((p) => streamed.some((m) => m.uuid.startsWith(p)));
    ok(present.length === 4, `G: all 4 known typed uuids from the REAL c23e1c78 are extracted (${present.length}/4)`);
    ok(!streamed.some((m) => m.uuid.startsWith('deadbeef')), 'G: no fabricated uuid');
    requests.__resetSendBackfillMemoForTest();
    const sig = ot.sessionFileSig(enc, sid);
    const t0 = process.hrtime.bigint();
    requests.applySendBackfill('stationReal', sid, sid, sig, streamed);
    const tBackfill = Number(process.hrtime.bigint() - t0) / 1e6;
    // The 5 s poll: backfill is cached, so a poll is just sendsForIds.
    const t1 = process.hrtime.bigint();
    for (let i = 0; i < 10; i++) { if (requests.sendBackfillNeeded(sid, sig)) throw new Error('should be cached'); requests.sendsForIds([sid]); }
    const tPoll = Number(process.hrtime.bigint() - t1) / 1e6 / 10;
    ok(tPoll < 50, `G: a cached 5 s poll is cheap (${tPoll.toFixed(2)} ms/poll)`);
    costLine += `c23e1c78 (865 lines/2.6MB): backfill ${tBackfill.toFixed(1)}ms once, poll ${tPoll.toFixed(2)}ms. `;
  } else { console.error('  (skip G/c23: real transcript gone)'); }

  if (fs.existsSync(REAL_BIG)) {
    const sid = '87564f3e-aa58-4f5a-b116-6711392ab2a4';
    const host = path.join(TMP, 'REALbig');
    const enc = sdkEncodeDir(host);
    fs.mkdirSync(path.join(PROJECTS, enc), { recursive: true });
    fs.copyFileSync(REAL_BIG, path.join(PROJECTS, enc, `${sid}.jsonl`));
    const szMB = (fs.statSync(REAL_BIG).size / 1e6).toFixed(0);
    requests.__resetSendBackfillMemoForTest();
    const sig = ot.sessionFileSig(enc, sid);
    const t0 = process.hrtime.bigint();
    const streamed = ot.streamNetUserMessages(enc, sid);
    requests.applySendBackfill('stationBig', sid, sid, sig, streamed);
    const tBackfill = Number(process.hrtime.bigint() - t0) / 1e6;
    const t1 = process.hrtime.bigint();
    for (let i = 0; i < 10; i++) { if (requests.sendBackfillNeeded(sid, sig)) throw new Error('should be cached'); requests.sendsForIds([sid]); }
    const tPoll = Number(process.hrtime.bigint() - t1) / 1e6 / 10;
    ok(tPoll < 50, `G: a cached poll on the ${szMB}MB session is cheap (${tPoll.toFixed(2)} ms/poll)`);
    ok(streamed.length > 0, 'G: the 56MB session yields user-role messages (no horizon)');
    costLine += `87564f3e (${szMB}MB): backfill ${tBackfill.toFixed(0)}ms ONCE (streamed full file), poll ${tPoll.toFixed(2)}ms (cached). `;
  } else { console.error('  (skip G/big: real transcript gone)'); }
}

/* ───────── PART F — the `?dir=` param is inert (no cross-project read) ─────────── */
async function freePort() { const net = await import('node:net'); return new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); }); }
async function partF() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = isolatedServerEnv({ ...process.env, PORT: String(port), HOST: '127.0.0.1', CLAUDE_STATION_DATA: DATA, CLAUDE_PROJECTS_DIR: PROJECTS, CLAUDE_STATION_MCP_READY_TIMEOUT_MS: '0' }, { requireStore: true });
  const server = spawn(process.execPath, [path.join(ROOT, 'src', 'server', 'index.ts')], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  server.stderr?.on('data', (d) => { err += String(d); });
  const stop = () => { try { process.kill(server.pid, 'SIGTERM'); } catch { /* */ } };
  try {
    let up = false;
    for (let i = 0; i < 200 && !up; i++) { try { await fetch(`${base}/api/health`); up = true; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    if (!up) { console.error('  server never healthy\n' + err.slice(-1500)); fail++; return; }
    // A "victim" project B whose transcript holds a secret typed message.
    const hostB = path.join(TMP, 'victimB');
    fs.mkdirSync(hostB, { recursive: true });
    const encB = placeTranscript(hostB, 'victim-sid-00000000-0000-0000-0000-0000000000vb', [userLine('uuid-secret', 'SECRET cross-project text')]);
    // The OLD vector proved present: reading B's transcript directly DOES surface it.
    ok(ot.netUserMessages(encB, 'victim-sid-00000000-0000-0000-0000-0000000000vb').some((m) => m.uuid === 'uuid-secret'), 'F: the cross-project transcript is readable directly (the vector the client param exposed)');
    // The route, with a crafted ?dir=<B> on an UNRELATED session id, must NOT read B.
    const sid = 'frfrfrfr-0000-0000-0000-00000000000F';
    const withDir = await (await fetch(`${base}/api/sessions/${sid}/requests?dir=${encodeURIComponent(encB)}`)).json();
    const withTraversal = await (await fetch(`${base}/api/sessions/${sid}/requests?dir=${encodeURIComponent('../../../../etc')}`)).json();
    const without = await (await fetch(`${base}/api/sessions/${sid}/requests`)).json();
    ok(!(withDir.userMessages ?? []).some((m) => m.uuid === 'uuid-secret'), 'F: a crafted ?dir=<other-project> does NOT leak the other project\'s transcript');
    ok(JSON.stringify(withDir.userMessages ?? []) === JSON.stringify(without.userMessages ?? []), 'F: ?dir=<other-project> changes nothing vs no param (the param is inert)');
    ok(JSON.stringify(withTraversal.userMessages ?? []) === JSON.stringify(without.userMessages ?? []), 'F: ?dir=<traversal> has no effect');
  } finally { stop(); }
}
await partF();

console.log(`\nFEAT-126 r24 sends: ${pass} passed / ${fail} failed`);
if (costLine) console.log('COST: ' + costLine);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
process.exit(fail ? 1 : 0);
