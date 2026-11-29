/*
 * FEAT-126 r25 — the three design-review items, each with a must-FAIL proof against
 * the REAL pre-fix snapshot (not an inline re-implementation): the snapshot saved to
 * ~/.local/state/claude-station/scratch/feat-126-r25/pre/ before any edit. We import
 * BOTH the pre-fix module and the current src module and run the SAME assertion against
 * each — the pre-fix FAILS, the current PASSES. (WA §C: prove the bug reproduces first.)
 *
 *   item 1 — the server ships ALL unsorted sends, never a silent `.slice(-300)`.
 *   item 2 — the send store holds a ≤280-char PREVIEW, pruned at write; a store that
 *            would exceed the OLD 4 MiB read cap still LISTS (never an empty net); a
 *            legacy r24 full-text store still loads and is backed up before rewrite.
 *   item 3 — a same-millisecond tie breaks by MONOTONIC insertion order (`seq`), never
 *            station-id lexical order (which showed an obsolete title).
 *   item 4 — a session copied from the LARGEST real transcript lists correctly, with a
 *            measured per-poll cost and a bounded (preview-sized) store file.
 *
 * SAFETY: scratch CLAUDE_STATION_DATA + CLAUDE_PROJECTS_DIR only (temp dirs); no real
 * project data mutated; reads of real transcripts are read-only copies. No server port.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PRE_DIR = path.join(os.homedir(), '.local', 'state', 'claude-station', 'scratch', 'feat-126-r25', 'pre');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'feat126-r25-'));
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
  const dest = path.join(TMP, 'requests.prefix-r25.ts');
  fs.writeFileSync(dest, src);
  return dest;
}

const cur = await import('../src/server/requests.ts');
const pre = await import(buildPrefixModule());
const ot = await import('../src/server/orchard-transcripts.ts');
const { sdkEncodeDir } = await import('../src/lib/session-history.ts');

const SEND_DIR = path.join(DATA, 'claude-station', 'request-sends');
const STORE_DIR = path.join(DATA, 'claude-station', 'requests');
// dataDir() resolves CLAUDE_STATION_DATA directly (no extra 'claude-station' when the
// env is set), so compute the real send dir from dataDir semantics:
const sendDirReal = path.join(path.resolve(DATA), 'request-sends');
const storeDirReal = path.join(path.resolve(DATA), 'requests');
fs.mkdirSync(sendDirReal, { recursive: true });
fs.mkdirSync(storeDirReal, { recursive: true });

const enc = (s) => encodeURIComponent(s);
const writeSendFile = (sid, recs) => fs.writeFileSync(path.join(sendDirReal, `${enc(sid)}.json`), JSON.stringify(recs, null, 2));
const writeStoreFile = (sid, recs) => fs.writeFileSync(path.join(storeDirReal, `${enc(sid)}.json`), JSON.stringify(recs, null, 2));
const clearSends = () => { for (const f of fs.readdirSync(sendDirReal)) if (f.endsWith('.json')) fs.rmSync(path.join(sendDirReal, f)); };
const clearStore = () => { for (const f of fs.readdirSync(storeDirReal)) if (f.endsWith('.json')) fs.rmSync(path.join(storeDirReal, f)); };

let costLine = '';

/* ───────────────── item 1 — ALL unsorted sends, no silent slice ───────────────── */
console.log('\n[1] item 1 — the server ships ALL unsorted sends (no `.slice(-300)`)');
{
  clearSends();
  const SID = 'sid-item1';
  const N = 350; // > 300: the r24 slice would drop the oldest 50 with no count
  const recs = [];
  for (let i = 0; i < N; i++) {
    recs.push({ uuid: `u1-${String(i).padStart(4, '0')}`, text: `undeclared send number ${i}`, stationSessionId: SID, sdkSessionId: null, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 0) + i * 1000).toISOString() });
  }
  writeSendFile(SID, recs);

  // current: the WHOLE set is reachable with the true total, nothing dropped.
  const meta = cur.sendsForIdsWithMeta([SID]);
  ok(meta.records.length === N, `current: all ${N} undeclared sends are reachable (got ${meta.records.length})`);
  ok(meta.omitted === 0, `current: omitted count is 0 (nothing write-pruned at ${N})`, meta.omitted);
  ok(meta.records[0].uuid === 'u1-0000' && meta.records[N - 1].uuid === `u1-${String(N - 1).padStart(4, '0')}`, 'current: oldest AND newest are both present (chronological, complete)');

  // must-FAIL: the pre-fix ROUTE applied `.slice(-300)` (proven present in the index.ts
  // snapshot) to this very list — dropping the oldest 50 and reporting NO count.
  const preIndex = fs.readFileSync(path.join(PRE_DIR, 'index.ts'), 'utf8');
  ok(/sendsForIds\(ids\)\s*\n?\s*\.slice\(-300\)/.test(preIndex.replace(/\s+/g, ' ')) || /\.slice\(-300\)/.test(preIndex), 'must-FAIL witness: the pre-fix index.ts route carried `.slice(-300)`');
  const curIndex = fs.readFileSync(path.join(ROOT, 'src', 'server', 'index.ts'), 'utf8');
  ok(!/sendsForIds[A-Za-z]*\([^)]*\)[\s\S]{0,40}\.slice\(-300\)/.test(curIndex), 'current index.ts route no longer slices the send list');
  const oldRouteOutput = pre.sendsForIds([SID]).slice(-300); // reproduce the pre-fix route exactly
  ok(oldRouteOutput.length === 300 && !oldRouteOutput.some((r) => r.uuid === 'u1-0000'), `must-FAIL reproduced: the pre-fix route showed only 300/${N} and SILENTLY dropped the oldest send`, oldRouteOutput.length);
}

/* ───────── item 2 — ≤280 preview, pruned at write, >4 MiB still lists ─────────── */
console.log('\n[2] item 2 — preview store: a >4 MiB legacy store still LISTS (never empty)');
{
  clearSends();
  const SID = 'sid-item2-legacy';
  // A legacy r24 FULL-TEXT store: ~1,100 records each ~4 KB → > 4 MiB (the OLD read cap).
  const big = 'x'.repeat(4000);
  const recs = [];
  for (let i = 0; i < 1100; i++) recs.push({ uuid: `u2-${i}`, text: `${big}-${i}`, stationSessionId: SID, sdkSessionId: 'sdk-2', createdAt: new Date(Date.UTC(2026, 0, 2, 0, 0, i, 0)).toISOString() });
  writeSendFile(SID, recs);
  const bytes = fs.statSync(path.join(sendDirReal, `${enc(SID)}.json`)).size;
  ok(bytes > 4 * 1024 * 1024, `precondition: the legacy store is ${(bytes / 1048576).toFixed(2)} MiB (over the OLD 4 MiB cap)`);

  // must-FAIL: the pre-fix module's 4 MiB readCapped REFUSES the file → the net is EMPTY.
  const preEmpty = pre.sendsForIds([SID, 'sdk-2']);
  ok(preEmpty.length === 0, 'must-FAIL reproduced: the pre-fix store returns an EMPTY net for a >4 MiB file (finding-2 cliff)', preEmpty.length);

  // current: the generous read cap LISTS every record, each text truncated to a preview.
  const meta = cur.sendsForIdsWithMeta([SID, 'sdk-2']);
  ok(meta.records.length === 1100, `current: all 1100 sends LIST from the >4 MiB legacy store (got ${meta.records.length})`);
  ok(meta.records.every((r) => r.text.length <= 280), 'current: every listed record is a ≤280-char preview (full text not shipped)');

  // migrate-on-write: a recordSend backs the legacy file up ONCE, then rewrites it short.
  cur.recordSend(SID, 'sdk-2', 'u2-new', 'a fresh live send');
  const backupDir = path.join(sendDirReal, '.backup');
  ok(fs.existsSync(backupDir) && fs.readdirSync(backupDir).some((f) => f.startsWith(enc(SID))), 'current: the legacy full-text file was BACKED UP before its first rewrite');
  const afterBytes = fs.statSync(path.join(sendDirReal, `${enc(SID)}.json`)).size;
  ok(afterBytes < bytes / 3, `current: the rewritten store shrank to previews (${(afterBytes / 1048576).toFixed(2)} MiB < ${(bytes / 1048576).toFixed(2)} MiB)`);
  const onDisk = JSON.parse(fs.readFileSync(path.join(sendDirReal, `${enc(SID)}.json`), 'utf8'));
  ok(onDisk.every((r) => r.text.length <= 280), 'current: the on-disk records are now all previews (persisted short)');
}

console.log('\n[2b] item 2 — write-time pruning degrades to newest + "older not shown", never empty');
{
  clearSends();
  const SID = 'sid-item2-prune';
  const N = 20001; // > MAX_SENDS_PER_FILE (20000)
  const recs = [];
  for (let i = 0; i < N; i++) recs.push({ uuid: `u3-${String(i).padStart(5, '0')}`, text: `send ${i}`, stationSessionId: SID, sdkSessionId: null, createdAt: new Date(Date.UTC(2026, 0, 3, 0, 0, 0, 0) + i * 1000).toISOString() });
  writeSendFile(SID, recs);
  // one more live send trips the write-time prune.
  cur.recordSend(SID, null, 'u3-live', 'the newest live send');
  const meta = cur.sendsForIdsWithMeta([SID]);
  ok(meta.records.length > 0, 'current: an over-cap store still LISTS (never degrades to empty)', meta.records.length);
  ok(meta.records.length === 20000, `current: the store is pruned to the newest 20000 (got ${meta.records.length})`);
  ok(meta.omitted >= 2, `current: the omitted ("older not shown") count surfaces the pruned tail (got ${meta.omitted})`);
  ok(meta.records.some((r) => r.uuid === 'u3-live'), 'current: the NEWEST send survives the prune');
  ok(!meta.records.some((r) => r.uuid === 'u3-00000'), 'current: the OLDEST send was the one pruned (newest-kept)');
}

/* ───────────── item 3 — same-ms tie breaks by insertion order, not lexical ──────── */
console.log('\n[3] item 3 — a same-millisecond tie shows the LATEST title (seq, not lexical)');
{
  clearStore();
  const T = '2026-01-04T00:00:00.000Z'; // identical createdAt AND updatedAt (the tie)
  const SDK = 'sdk-3';
  const SRC = '11111111-2222-4333-8444-555555555555';
  // Station "zzz" written FIRST (seq 1), carries the OLD title; station "aaa" written
  // SECOND (seq 2), carries the NEW title. Lexical order ("aaa" < "zzz") CONTRADICTS
  // write order, so a lexical tie-break picks the obsolete "zzz"/OLD record.
  const recZ = { id: 'REQ-7', stationSessionId: 'zzz-old', sdkSessionId: SDK, projectId: 'p', title: 'OLD TITLE', kind: 'task', source: SRC, tickets: ['FEAT-1'], createdAt: T, updatedAt: T, seq: 1 };
  const recA = { id: 'REQ-7', stationSessionId: 'aaa-new', sdkSessionId: SDK, projectId: 'p', title: 'NEW TITLE', kind: 'task', source: SRC, tickets: ['FEAT-1'], createdAt: T, updatedAt: T, seq: 2 };
  writeStoreFile('zzz-old', [recZ]);
  writeStoreFile('aaa-new', [recA]);

  const preMerged = pre.listForIds(['aaa-new', 'zzz-old', SDK]).find((r) => r.id === 'REQ-7');
  ok(preMerged && preMerged.title === 'OLD TITLE', 'must-FAIL reproduced: the pre-fix lexical tie-break shows the OBSOLETE title', preMerged?.title);
  const curMerged = cur.listForIds(['aaa-new', 'zzz-old', SDK]).find((r) => r.id === 'REQ-7');
  ok(curMerged && curMerged.title === 'NEW TITLE', 'current: the seq tie-break shows the LATEST (later-written) title', curMerged?.title);
}

/* ───────────── item 4 — the largest real transcript lists + per-poll cost ──────── */
console.log('\n[4] item 4 — the LARGEST real transcript lists correctly, bounded, with a measured poll');
{
  clearSends();
  const REAL_DIR = path.join(os.homedir(), '.claude', 'projects', sdkEncodeDir(ROOT));
  const SID = '87564f3e-aa58-4f5a-b116-6711392ab2a4';
  const REAL = path.join(REAL_DIR, `${SID}.jsonl`);
  if (!fs.existsSync(REAL)) { console.error('  (skip item 4: largest real transcript gone)'); }
  else {
    const host = path.join(TMP, 'REALbig');
    const encDir = sdkEncodeDir(host);
    fs.mkdirSync(path.join(PROJECTS, encDir), { recursive: true });
    fs.copyFileSync(REAL, path.join(PROJECTS, encDir, `${SID}.jsonl`));
    const szMB = (fs.statSync(REAL).size / 1e6).toFixed(0);
    cur.__resetSendBackfillMemoForTest?.();
    const sig = ot.sessionFileSig(encDir, SID);
    const streamed = ot.streamNetUserMessages(encDir, SID);
    const t0 = process.hrtime.bigint();
    cur.applySendBackfill('stationBig', SID, SID, sig, streamed);
    const tBackfill = Number(process.hrtime.bigint() - t0) / 1e6;
    const t1 = process.hrtime.bigint();
    let polled;
    for (let i = 0; i < 10; i++) { if (cur.sendBackfillNeeded(SID, sig)) throw new Error('should be cached'); polled = cur.sendsForIdsWithMeta([SID]); }
    const tPoll = Number(process.hrtime.bigint() - t1) / 1e6 / 10;
    ok(streamed.length > 0, `item4: the ${szMB} MB session yields ${streamed.length} typed user sends`);
    ok(polled.records.length === streamed.length, `item4: every typed send lists (got ${polled.records.length}/${streamed.length})`);
    ok(polled.records.every((r) => r.text.length <= 280), 'item4: every listed send is a ≤280-char preview');
    const storeBytes = fs.statSync(path.join(sendDirReal, `${enc('stationBig')}.json`)).size;
    ok(storeBytes < 4 * 1024 * 1024, `item4: the preview store is bounded at ${(storeBytes / 1048576).toFixed(2)} MiB (well under the OLD 4 MiB cliff)`);
    ok(tPoll < 50, `item4: a cached poll is cheap (${tPoll.toFixed(2)} ms/poll)`);
    costLine = `item4 87564f3e (${szMB}MB, ${streamed.length} sends): backfill ${tBackfill.toFixed(0)}ms ONCE, poll ${tPoll.toFixed(2)}ms (cached), store ${(storeBytes / 1048576).toFixed(2)}MiB.`;
  }
}

console.log(`\nFEAT-126 r25: ${pass} passed / ${fail} failed`);
if (costLine) console.log('COST:', costLine);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
process.exit(fail ? 1 : 0);
