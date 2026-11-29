/*
 * FEAT-126 r26 — the three round-26 items, each with a must-FAIL proof against the
 * REAL pre-fix snapshot (saved to ~/.local/state/claude-station/scratch/feat-126-r26/pre/
 * BEFORE any edit). We import both the pre-fix module and the current src module (and,
 * to model a RESTART, re-import each with a cache-busting query so it gets a fresh
 * module scope = a fresh process with a reset write-seq counter but the SAME on-disk
 * store dir). The pre-fix FAILS, the current PASSES. (WA §C: prove the bug first.)
 *
 *   item 1 — seq is MONOTONIC BY CONSTRUCTION across a real restart+resume: a resume
 *            (new station id, same durable sdk id) re-emitting REQ-N writes a seq
 *            STRICTLY GREATER than the pre-restart duplicate's, so a same-ms updatedAt
 *            tie in `listForIds` NEVER reaches station-id lexical order and never shows
 *            an obsolete title. Proven across the verifier's 2-process repro AND N≥3
 *            restarts. (pre-fix: both seq=1 → tie → OBSOLETE title.)
 *   item 2 — a send store PAST the 64 MiB read cap NEVER silently empties: it salvages
 *            the newest records + an honest omitted count + logs loudly.
 *            (pre-fix: records:[], omitted:0 — the silent empty.)
 *   item 3 — a preview is TRIMMED before the 280-char cut, so leading whitespace can't
 *            blank a row; an all-whitespace stored record lists with a placeholder.
 *            (pre-fix: 280 leading spaces → blank preview.)
 *
 * SAFETY: scratch CLAUDE_STATION_DATA + CLAUDE_PROJECTS_DIR only (temp dirs); no real
 * project data mutated; no server port. The 64 MiB fixture is a local temp file.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PRE_DIR = path.join(os.homedir(), '.local', 'state', 'claude-station', 'scratch', 'feat-126-r26', 'pre');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'feat126-r26-'));
const DATA = path.join(TMP, 'data');
const PROJECTS = path.join(TMP, 'projects');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(PROJECTS, { recursive: true });
process.env.CLAUDE_STATION_DATA = DATA;
process.env.CLAUDE_PROJECTS_DIR = PROJECTS;

let pass = 0, fail = 0;
const ok = (cond, msg, extra) => { if (cond) { pass++; console.log('  ok  ', msg); } else { fail++; console.error('  FAIL', msg, extra !== undefined ? `\n        ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''); } };

/* ── synthesize the pre-fix module from the snapshot (imports rewritten absolute) ── */
function buildPrefixModule() {
  const srcPath = path.join(PRE_DIR, 'requests.ts');
  if (!fs.existsSync(srcPath)) throw new Error(`pre-fix snapshot missing: ${srcPath}`);
  let src = fs.readFileSync(srcPath, 'utf8');
  src = src
    .replace("from '../lib/paths.ts'", `from ${JSON.stringify(path.join(ROOT, 'src', 'lib', 'paths.ts'))}`)
    .replace("from './store-io.ts'", `from ${JSON.stringify(path.join(ROOT, 'src', 'server', 'store-io.ts'))}`);
  const dest = path.join(TMP, 'requests.prefix-r26.ts');
  fs.writeFileSync(dest, src);
  return dest;
}

const PREFIX_PATH = buildPrefixModule();

/* ── r27 pre-fix: current src BEFORE the two r27 edits (the salvage path exists here;
 *    the r26 /pre snapshot PREDATES salvage, so it can't model log-once / ws-salvage).
 *    Snapshotted to feat-126-r27/requests.ts.snapshot before any r27 edit. ── */
const R27_PRE = path.join(os.homedir(), '.local', 'state', 'claude-station', 'scratch', 'feat-126-r27', 'requests.ts.snapshot');
function buildPrefixModuleFrom(srcPath, tag) {
  if (!fs.existsSync(srcPath)) throw new Error(`pre-fix snapshot missing: ${srcPath}`);
  let src = fs.readFileSync(srcPath, 'utf8')
    .replace("from '../lib/paths.ts'", `from ${JSON.stringify(path.join(ROOT, 'src', 'lib', 'paths.ts'))}`)
    .replace("from './store-io.ts'", `from ${JSON.stringify(path.join(ROOT, 'src', 'server', 'store-io.ts'))}`);
  const dest = path.join(TMP, `requests.prefix-${tag}.ts`);
  fs.writeFileSync(dest, src);
  return dest;
}
const R27_PREFIX_PATH = buildPrefixModuleFrom(R27_PRE, 'r27');

const CUR_PATH = path.join(ROOT, 'src', 'server', 'requests.ts');
// Fresh module instance = a fresh PROCESS (reset in-memory seq counter) over the SAME
// on-disk store. `pathToFileURL` + a cache-busting query gives Node a distinct module.
import { pathToFileURL } from 'node:url';
const freshCur = (tag) => import(`${pathToFileURL(CUR_PATH).href}?r26cur=${tag}`);
const freshPre = (tag) => import(`${pathToFileURL(PREFIX_PATH).href}?r26pre=${tag}`);
const freshPreR27 = (tag) => import(`${pathToFileURL(R27_PREFIX_PATH).href}?r27pre=${tag}`);

const storeDirReal = path.join(path.resolve(DATA), 'requests');
const sendDirReal = path.join(path.resolve(DATA), 'request-sends');
fs.mkdirSync(storeDirReal, { recursive: true });
fs.mkdirSync(sendDirReal, { recursive: true });
const enc = (s) => encodeURIComponent(s);
const clearStore = () => { for (const f of fs.readdirSync(storeDirReal)) fs.rmSync(path.join(storeDirReal, f)); };
const clearSends = () => { for (const f of fs.readdirSync(sendDirReal)) if (f.endsWith('.json')) fs.rmSync(path.join(sendDirReal, f)); };
const readStore = (sid) => JSON.parse(fs.readFileSync(path.join(storeDirReal, `${enc(sid)}.json`), 'utf8'));
const writeStore = (sid, recs) => fs.writeFileSync(path.join(storeDirReal, `${enc(sid)}.json`), JSON.stringify(recs, null, 2));

const SDK = 'sdk-durable-conv-0001';
const SRC_UUID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

/* ───────── item 1 — seq monotonic across restart+resume, both the repro and N≥3 ───── */
console.log('\n[1] item 1 — seq is monotonic BY CONSTRUCTION across restart+resume');

async function restartSeqRun(freshMod) {
  // Two SEPARATE processes writing the SAME durable conversation. Process 1 under a
  // lexically-LARGER station id (the verifier's "zzz-before"), process 2 (resume) under
  // a lexically-SMALLER id ("aaa-after"). Each process is a fresh module instance.
  clearStore();
  const p1 = await freshMod('p1');
  p1.upsert({ stationSessionId: 'zzz-before', sdkSessionId: SDK, projectId: 'proj',
    decl: { id: 'REQ-7', title: 'OLD TITLE', kind: 'task', source: SRC_UUID, tickets: ['FEAT-126'] } });
  const seq1 = readStore('zzz-before').find((r) => r.id === 'REQ-7').seq;
  // RESTART: fresh module instance (counter back to 0), new station id, same sdk id.
  const p2 = await freshMod('p2');
  p2.upsert({ stationSessionId: 'aaa-after', sdkSessionId: SDK, projectId: 'proj',
    decl: { id: 'REQ-7', title: 'NEW TITLE', kind: 'task', source: SRC_UUID, tickets: ['FEAT-126', 'FEAT-999'] } });
  const seq2 = readStore('aaa-after').find((r) => r.id === 'REQ-7').seq;
  return { seq1, seq2 };
}

{
  const preR = await restartSeqRun(freshPre);
  ok(preR.seq1 === preR.seq2, 'must-FAIL reproduced: pre-fix re-issues the SAME seq after restart (per-file seed only)', preR);
  const curR = await restartSeqRun(freshCur);
  ok(curR.seq2 > curR.seq1, 'current: the resume writes a STRICTLY GREATER seq (seeded from ALL store files)', curR);

  // End-to-end: force a same-ms updatedAt tie on the two produced records, then merge.
  const forceTie = () => {
    const T = '2026-11-25T12:00:00.000Z';
    for (const [sid, title] of [['zzz-before', 'OLD TITLE'], ['aaa-after', 'NEW TITLE']]) {
      const recs = readStore(sid);
      const r = recs.find((x) => x.id === 'REQ-7');
      r.updatedAt = T; r.createdAt = T; r.title = title;
      writeStore(sid, recs);
    }
  };
  // pre-fix tie → lexical ("aaa" < "zzz") contradicts write order → OBSOLETE title.
  await restartSeqRun(freshPre); forceTie();
  const preMerged = (await freshPre('read')).listForIds(['aaa-after', 'zzz-before', SDK]).find((r) => r.id === 'REQ-7');
  ok(preMerged && preMerged.title === 'OLD TITLE', 'must-FAIL reproduced: pre-fix same-ms tie shows the OBSOLETE title', preMerged?.title);
  // current: seq2 > seq1 → tie broken by write order → the LATEST title.
  await restartSeqRun(freshCur); forceTie();
  const curMerged = (await freshCur('read')).listForIds(['aaa-after', 'zzz-before', SDK]).find((r) => r.id === 'REQ-7');
  ok(curMerged && curMerged.title === 'NEW TITLE', 'current: same-ms tie shows the LATEST title (seq, not lexical)', curMerged?.title);
}

/* N≥3 restarts: every resume issues a seq strictly above all prior, monotonic forever. */
{
  clearStore();
  const seqs = [];
  const N = 5;
  for (let i = 0; i < N; i++) {
    const m = await freshCur(`restart-${i}`);
    m.upsert({ stationSessionId: `station-restart-${i}`, sdkSessionId: SDK, projectId: 'proj',
      decl: { id: 'REQ-42', title: `title v${i}`, kind: 'task', source: SRC_UUID, tickets: [] } });
    seqs.push(readStore(`station-restart-${i}`).find((r) => r.id === 'REQ-42').seq);
  }
  let mono = true;
  for (let i = 1; i < seqs.length; i++) if (!(seqs[i] > seqs[i - 1])) mono = false;
  ok(mono, `current: ${N} restarts stay strictly monotonic in seq`, seqs);
  // and the newest title wins when they all collide on a forced same-ms updatedAt.
  const T = '2026-11-25T13:00:00.000Z';
  for (let i = 0; i < N; i++) {
    const recs = readStore(`station-restart-${i}`);
    const r = recs.find((x) => x.id === 'REQ-42'); r.updatedAt = T; r.createdAt = T;
    writeStore(`station-restart-${i}`, recs);
  }
  const ids = Array.from({ length: N }, (_, i) => `station-restart-${i}`).concat(SDK);
  const merged = (await freshCur('final-read')).listForIds(ids).find((r) => r.id === 'REQ-42');
  ok(merged && merged.title === `title v${N - 1}`, `current: after ${N} same-ms restarts the NEWEST title wins`, merged?.title);
}

/* ───────── item 2 — over-64-MiB send store degrades loudly, never silently empty ───── */
console.log('\n[2] item 2 — a send store past the 64 MiB read cap NEVER silently empties');

function writeOversizeSendFile(sid) {
  // Stream records so newest sorts last (file order oldest→newest). Pad text so the
  // file crosses 64 MiB with >MAX_SENDS_PER_FILE records (so omitted must be > 0).
  const file = path.join(sendDirReal, `${enc(sid)}.json`);
  const CAP = 64 * 1024 * 1024;
  const pad = 'x'.repeat(200); // keeps records well under the 280-char preview cap check
  const ws = fs.openSync(file, 'w');
  fs.writeSync(ws, '[\n');
  let total = 0, bytes = 2, i = 0;
  const NEWEST_UUID = 'uuid-NEWEST-send';
  // Write until we are safely past the cap, THEN one final clearly-newest record.
  while (bytes <= CAP + 4096) {
    const rec = { uuid: `u-${String(i).padStart(7, '0')}`, text: `send ${i} ${pad}`,
      stationSessionId: sid, sdkSessionId: null, createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString() };
    const s = `  ${JSON.stringify(rec)},\n`;
    fs.writeSync(ws, s); bytes += Buffer.byteLength(s); total++; i++;
  }
  const newest = { uuid: NEWEST_UUID, text: 'the newest send', stationSessionId: sid, sdkSessionId: null,
    createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString() };
  fs.writeSync(ws, `  ${JSON.stringify(newest)}\n]\n`); total++;
  fs.closeSync(ws);
  return { file, total, newestUuid: NEWEST_UUID, bytes: fs.statSync(file).size };
}

{
  clearSends();
  const SID = 'sid-oversize';
  const t0 = Date.now();
  const meta = writeOversizeSendFile(SID);
  ok(meta.bytes > 64 * 1024 * 1024, `fixture: send file is ${(meta.bytes / 1048576).toFixed(1)} MiB (> 64 MiB), ${meta.total} records`, meta.bytes);

  const preRes = (await freshPre('oversize')).sendsForIdsWithMeta([SID]);
  ok(preRes.records.length === 0 && preRes.omitted === 0,
    'must-FAIL reproduced: pre-fix returns a SILENT EMPTY net for an over-cap store', { n: preRes.records.length, omitted: preRes.omitted });

  // capture the loud log
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...a) => { warns.push(a.join(' ')); };
  let curRes;
  try { curRes = (await freshCur('oversize')).sendsForIdsWithMeta([SID]); }
  finally { console.warn = origWarn; }
  ok(curRes.records.length > 0, 'current: the net is NON-empty — newest records salvaged', curRes.records.length);
  ok(curRes.records.some((r) => r.uuid === meta.newestUuid), 'current: the NEWEST send is among the salvaged records');
  ok(curRes.omitted > 0 && curRes.omitted === meta.total - curRes.records.length,
    'current: an HONEST omitted count ("N older not shown")', { omitted: curRes.omitted, kept: curRes.records.length, total: meta.total });
  ok(warns.some((w) => /exceeds the .*read cap/.test(w)), 'current: it LOGGED loudly about the over-cap degrade', warns.slice(0, 1));
  console.log(`      (oversize salvage took ${Date.now() - t0} ms)`);
  fs.rmSync(meta.file);
}

/* ───────── item 3 — preview trimmed before the cut; whitespace → placeholder ───────── */
console.log('\n[3] item 3 — a preview is trimmed before the 280-char cut');
{
  clearSends();
  const SID = 'sid-ws';
  const leadingWs = ' '.repeat(300) + 'REAL CONTENT after lots of leading spaces';
  // A record whose RAW text is 300 leading spaces + content, stored directly (as a
  // legacy/backfill record could be). Read it back through the store.
  const recWs = { uuid: 'u-ws', text: leadingWs, stationSessionId: SID, sdkSessionId: null, createdAt: '2026-01-02T00:00:00.000Z' };
  const recBlank = { uuid: 'u-blank', text: '          \n\t   ', stationSessionId: SID, sdkSessionId: null, createdAt: '2026-01-03T00:00:00.000Z' };
  fs.writeFileSync(path.join(sendDirReal, `${enc(SID)}.json`), JSON.stringify([recWs, recBlank], null, 2));

  const preRows = (await freshPre('ws')).sendsForIdsWithMeta([SID]).records;
  const preWs = preRows.find((r) => r.uuid === 'u-ws');
  ok(preWs && preWs.text.trim() === '', 'must-FAIL reproduced: pre-fix preview is ALL leading whitespace (a blank row)', JSON.stringify(preWs?.text?.slice(0, 20)));

  const curRows = (await freshCur('ws')).sendsForIdsWithMeta([SID]).records;
  const curWs = curRows.find((r) => r.uuid === 'u-ws');
  ok(curWs && curWs.text.startsWith('REAL CONTENT'), 'current: the preview is TRIMMED before the cut (content visible, not blank)', curWs?.text?.slice(0, 20));
  ok(curWs && curWs.text.length <= 280, 'current: the trimmed preview still respects the ≤280 cap', curWs?.text?.length);
  const curBlank = curRows.find((r) => r.uuid === 'u-blank');
  ok(curBlank && curBlank.text.trim().length > 0, 'current: an all-whitespace stored record lists with a non-blank PLACEHOLDER', curBlank?.text);
}

/* ───────── r27 finding 4 — over-cap salvage LOGS ONCE per file-state, not every read ──── */
console.log('\n[4] r27 finding 4 — over-cap salvage logs ONCE per file-state per process');
{
  clearSends();
  const SID = 'sid-logonce';
  const meta = writeOversizeSendFile(SID);
  // pre-r27: the warn fires on EVERY salvage call. One sendsForIdsWithMeta reads the
  // file twice (fast path by want-id + directory scan) → ≥2 warns for a single poll.
  const preWarns = [];
  let restore = console.warn; console.warn = (...a) => preWarns.push(a.join(' '));
  try { (await freshPreR27('logonce')).sendsForIdsWithMeta([SID]); }
  finally { console.warn = restore; }
  ok(preWarns.length >= 2, 'must-FAIL reproduced: pre-r27 logs the over-cap warn >1× per poll (fast path + scan)', preWarns.length);

  // current: keyed on file:size:mtime, logged once per module instance — so TWO polls
  // (four reads) of the same unchanged file-state emit exactly ONE warn.
  const curWarns = [];
  restore = console.warn; console.warn = (...a) => curWarns.push(a.join(' '));
  let cur;
  try { cur = await freshCur('logonce'); cur.sendsForIdsWithMeta([SID]); cur.sendsForIdsWithMeta([SID]); }
  finally { console.warn = restore; }
  ok(curWarns.length === 1, 'current: exactly ONE warn across two polls (four reads) of the same file-state', curWarns.length);
  fs.rmSync(meta.file);
}

/* ───────── r27 finding 3 — a whitespace record in an OVER-CAP store salvages to the
 *           placeholder (salvage routes through previewOf, as the bounded path does) ──── */
console.log('\n[5] r27 finding 3 — whitespace record in an over-cap store → placeholder');
{
  clearSends();
  const SID = 'sid-ws-oversize';
  const file = path.join(sendDirReal, `${enc(SID)}.json`);
  const CAP = 64 * 1024 * 1024;
  const pad = 'x'.repeat(200);
  const ws = fs.openSync(file, 'w');
  fs.writeSync(ws, '[\n');
  let bytes = 2, i = 0;
  while (bytes <= CAP + 4096) {
    const rec = { uuid: `u-${String(i).padStart(7, '0')}`, text: `send ${i} ${pad}`,
      stationSessionId: SID, sdkSessionId: null, createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString() };
    const s = `  ${JSON.stringify(rec)},\n`; fs.writeSync(ws, s); bytes += Buffer.byteLength(s); i++;
  }
  // The clearly-newest record is ALL WHITESPACE (so it lands in the salvaged ring).
  const wsRec = { uuid: 'u-ws-newest', text: '   \n\t   ', stationSessionId: SID, sdkSessionId: null,
    createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString() };
  fs.writeSync(ws, `  ${JSON.stringify(wsRec)}\n]\n`); fs.closeSync(ws);
  ok(fs.statSync(file).size > CAP, `fixture: whitespace-newest over-cap file is ${(fs.statSync(file).size / 1048576).toFixed(1)} MiB`);

  const preRec = (await freshPreR27('wsoversize')).sendsForIdsWithMeta([SID]).records.find((r) => r.uuid === 'u-ws-newest');
  ok(preRec && preRec.text.trim() === '', 'must-FAIL reproduced: pre-r27 salvage keeps the whitespace record BLANK', JSON.stringify(preRec?.text));

  const curRec = (await freshCur('wsoversize')).sendsForIdsWithMeta([SID]).records.find((r) => r.uuid === 'u-ws-newest');
  ok(curRec && curRec.text === '(no message text)', 'current: the over-cap whitespace record salvages to the (no message text) placeholder', curRec?.text);
  fs.rmSync(file);
}

console.log(`\nFEAT-126 r26: ${pass} passed / ${fail} failed`);
process.exit(fail ? 1 : 0);
