#!/usr/bin/env node
/**
 * FEAT-126 round-13 (a) REDESIGN — a session RESUMED after a restart (new station
 * id, same durable sdk id) that re-emits a REQ may create a SECOND physical record
 * in its OWN new-station file (the duplicate is TOLERATED); `listForIds` then
 * RECONCILES the pair into ONE served logical record deterministically — `source`
 * from the EARLIEST-created record (write-once identity, so it never drifts),
 * title/kind/tickets latest-wins. `upsert` writes ONLY its own station file (the
 * single-writer-per-file invariant; the round-11→12 cross-file write-back is
 * DELETED), so no write can ever drop another file's records.
 *
 * WHY (round-11 BROKEN + round-12 adjudicated BROKEN, both in the ticket): round-11
 * `upsert` resolved only within the CURRENT station file, so a restart re-emit
 * created a 2nd record and `listForIds` KEPT THE NEWEST (`updatedAt`) → served
 * `source` drifted A→C. Round-12 added a cross-file write-back to merge on WRITE —
 * one physical record, but it was the only thing that wrote another file, so the
 * only thing that could LOSE an update, and it still did not make a leftover
 * duplicate deterministic. Round-13 deletes the write-back and merges on READ by
 * the owned `createdAt`, so the served source is deterministic regardless of
 * which station re-emits or which boot reads, with no lost-update surface.
 *
 * INVARIANT PROVEN: one REQ id per durable session serves exactly ONE logical
 * record whose `source` is the earliest-created record's stamp (never changes
 * after the first stamp, across any number of restarts); each station writes only
 * its own file (no cross-file write-back / migration).
 *
 * MUST-FAIL DESIGN: every assertion runs against the REAL store (a scratch
 * CLAUDE_STATION_DATA per case). Point REQ_MODULE at the synthesized PRE-FIX
 * variant (scratch/feat-126-r12/requests-prefix.ts — round-11: own-file upsert +
 * listForIds keeps-newest + overrideSource) and the SOURCE assertions FAIL (served
 * source drifts to the re-emit's trigger C/D) — the proof the read-side merge is
 * load-bearing, not a tautology on the fixed code. The physical-record-count
 * assertions document the tolerated-duplicate / single-writer shape (they hold on
 * both round-11 and round-13, since both write own-file-only; only the merge differs).
 *
 *   node scripts/verify-feat-126-r12-restart-upsert.mjs            # real module
 *   REQ_MODULE=scratch/feat-126-r12/requests-prefix.ts node …      # pre-fix → FAIL
 *
 * SAFETY: scratch data dirs under os.tmpdir(); the live service / :4317 / the
 * user's real data dir are never touched. The real orchard transcript (case 5) is
 * COPIED into a scratch CLAUDE_PROJECTS_DIR, read-only, never mutated in place.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const MODULE = process.env.REQ_MODULE
  ? path.resolve(ROOT, process.env.REQ_MODULE)
  : path.join(ROOT, 'src', 'server', 'requests.ts');

let pass = 0;
const fails = [];
function check(name, ok, observed) {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fails.push(name); console.log(`  FAIL ${name}\n       observed: ${JSON.stringify(observed)}`); }
}

function freshData() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-f126r12-'));
  process.env.CLAUDE_STATION_DATA = d;
  return d;
}
// A real restart is seconds/minutes apart, so the pre- and post-restart records
// carry DISTINCT createdAt — the read-side merge then picks the earliest by time,
// never the stationSessionId tie-break. (A same-millisecond collision across two
// station files for one sdk requires two live writers at once — the forbidden
// contract; the lexical tie-break is only a determinism backstop for it.) We seed
// that realistic wall-clock gap with a small sync sleep before each restart turn,
// instead of firing back-to-back (which would collide the ms and flake).
function restartGap() { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); }
const reqBlock = (id, tickets, extra = {}) =>
  '```orchard-request\n' + JSON.stringify({ id, title: `title ${id}`, tickets, ...extra }) + '\n```';
function reqRecordsOnDisk(data, id) {
  const dir = path.join(data, 'requests');
  let total = 0, files = [];
  try { files = fs.readdirSync(dir); } catch { return { total: 0, byFile: {} }; }
  const byFile = {};
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    let recs; try { recs = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    const mine = recs.filter((r) => r.id === id);
    if (mine.length) byFile[f] = mine.map((r) => ({ src: r.source, station: r.stationSessionId, tickets: r.tickets }));
    total += mine.length;
  }
  return { total, byFile };
}

const SDK = 'c23e1c78-08ac-4b0c-9ff6-0dd4384f9ce5';
const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

const r = await import(MODULE);
console.log(`\nFEAT-126 r12 restart-upsert — module: ${path.relative(ROOT, MODULE)}\n`);

/* ── Case 1: the verifier's EXACT repro — restart + re-emit, source write-once ── */
{
  const data = freshData();
  r.observeAssistantText('cs-old', 'proj', reqBlock('REQ-1', ['FEAT-126']), SDK, A);
  // restart: new station id, SAME durable sdk id; re-emit REQ-1 to add a ticket.
  restartGap();
  r.observeAssistantText('cs-new', 'proj', reqBlock('REQ-1', ['FEAT-126', 'FEAT-200']), SDK, C);
  const served = r.listForIds(['cs-new', SDK]);
  const disk = reqRecordsOnDisk(data, 'REQ-1');
  check('c1: exactly one record served after restart re-emit', served.length === 1, served.length);
  check('c1: served source stays the FIRST trigger A (write-once across restart)',
    served[0]?.source === A, served[0]?.source);
  check('c1: resume creates a 2nd physical record in its OWN file — TOLERATED (round-13: no cross-file write)', disk.total === 2, disk);
  check('c1: re-emitted ticket applied (FEAT-200 added) on the served record',
    JSON.stringify(served[0]?.tickets) === JSON.stringify(['FEAT-126', 'FEAT-200']), served[0]?.tickets);
  check('c1: single-writer — cs-old file intact (still source A) AND cs-new owns its own (no cross-file write-back/migration)',
    disk.byFile['cs-old.json']?.length === 1 && disk.byFile['cs-old.json'][0]?.src === A
      && disk.byFile['cs-new.json']?.length === 1, disk.byFile);
}

/* ── Case 2: N≥3 restarts, each re-emitting with a new trigger ── */
{
  const data = freshData();
  r.observeAssistantText('cs0', 'proj', reqBlock('REQ-1', []), SDK, A);
  const triggers = [B, C, '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222'];
  // 4 restarts (N=4 ≥ 3): cs1..cs4, each adds a ticket under a distinct trigger.
  for (let i = 1; i <= 4; i++) {
    restartGap();
    r.observeAssistantText(`cs${i}`, 'proj', reqBlock('REQ-1', Array.from({ length: i }, (_, k) => `T-${k + 1}`)), SDK, triggers[i - 1]);
  }
  const served = r.listForIds(['cs4', SDK]);
  const disk = reqRecordsOnDisk(data, 'REQ-1');
  check('c2: one record served after 4 restarts+re-emits', served.length === 1, served.length);
  check('c2: source still A after 4 restarts (never drifts)', served[0]?.source === A, served[0]?.source);
  check('c2: one physical record PER BOOT (5 tolerated across 5 station files), reconciled read-side to one served', disk.total === 5, disk);
  check('c2: latest re-emit tickets applied', JSON.stringify(served[0]?.tickets) === JSON.stringify(['T-1', 'T-2', 'T-3', 'T-4']), served[0]?.tickets);
}

/* ── Case 3: two DIFFERENT sessions share the REQ id — must stay apart ── */
{
  const data = freshData();
  const SDK2 = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  // session 1 (sdk S) and session 2 (sdk S2) each declare REQ-1 under their own station.
  r.observeAssistantText('cs-s1', 'proj', reqBlock('REQ-1', ['S1']), SDK, A);
  r.observeAssistantText('cs-s2', 'proj', reqBlock('REQ-1', ['S2']), SDK2, B);
  // each restarts and re-emits (distinct boot times).
  restartGap();
  r.observeAssistantText('cs-s1b', 'proj', reqBlock('REQ-1', ['S1', 'S1b']), SDK, C);
  restartGap();
  r.observeAssistantText('cs-s2b', 'proj', reqBlock('REQ-1', ['S2', 'S2b']), SDK2, C);
  const s1 = r.listForIds(['cs-s1b', SDK]);
  const s2 = r.listForIds(['cs-s2b', SDK2]);
  const disk = reqRecordsOnDisk(data, 'REQ-1');
  check('c3: session 1 sees exactly its own REQ-1 (source A, S1 tickets)',
    s1.length === 1 && s1[0].source === A && s1[0].tickets.includes('S1'), s1);
  check('c3: session 2 sees exactly its own REQ-1 (source B, S2 tickets)',
    s2.length === 1 && s2[0].source === B && s2[0].tickets.includes('S2'), s2);
  check('c3: four physical records (two per session restart); each sdk reconciles to its OWN served record (never merged across sdk)',
    disk.total === 4, disk);
  check('c3: no cross-leak — session 1 never shows S2 tickets', !s1[0]?.tickets.includes('S2'), s1[0]?.tickets);
}

/* ── Case 4: a TRUNCATED owner file in the cross-station scan ── */
{
  const data = freshData();
  r.observeAssistantText('cs-old', 'proj', reqBlock('REQ-1', ['FEAT-126']), SDK, A);
  const ownerFile = path.join(data, 'requests', 'cs-old.json');
  const full = fs.readFileSync(ownerFile, 'utf8');
  // truncate mid-JSON (a partially written file, as a concurrent writer leaves it).
  const truncated = full.slice(0, Math.floor(full.length * 0.6));
  fs.writeFileSync(ownerFile, truncated);
  let threw = null;
  restartGap();
  try {
    r.observeAssistantText('cs-new', 'proj', reqBlock('REQ-1', ['FEAT-126', 'FEAT-200']), SDK, C);
  } catch (e) { threw = e?.message ?? String(e); }
  const afterOwner = fs.readFileSync(ownerFile, 'utf8');
  const served = r.listForIds(['cs-new', SDK]);
  check('c4: re-emit over a truncated owner file does not throw', threw === null, threw);
  check('c4: the truncated (unreadable) owner file is NOT clobbered/rewritten by the scan',
    afterOwner === truncated, { same: afterOwner === truncated });
  check('c4: still serves a usable record (self-heals, no crash/empty)', served.length >= 1, served.length);
}

/* ── Case 4b: a TRUNCATED UNRELATED session file during the scan is skipped ── */
{
  const data = freshData();
  // an unrelated live session's file, left mid-write.
  const dir = path.join(data, 'requests');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'cs-unrelated.json'), '[{"id":"REQ-9","stationSess');
  r.observeAssistantText('cs-old', 'proj', reqBlock('REQ-1', ['FEAT-126']), SDK, A);
  let threw = null;
  restartGap();
  try { r.observeAssistantText('cs-new', 'proj', reqBlock('REQ-1', ['FEAT-126', 'X']), SDK, C); }
  catch (e) { threw = e?.message ?? String(e); }
  const served = r.listForIds(['cs-new', SDK]);
  const unrelatedAfter = fs.readFileSync(path.join(dir, 'cs-unrelated.json'), 'utf8');
  check('c4b: scan tolerates a torn unrelated file (no throw)', threw === null, threw);
  check('c4b: the torn unrelated file is left intact (not clobbered)', unrelatedAfter === '[{"id":"REQ-9","stationSess', unrelatedAfter.slice(0, 20));
  check('c4b: REQ-1 still one record, source A', served.length === 1 && served[0].source === A, served);
}

/* ── Case 5: the REAL orchard transcript journey across a restart ── */
{
  // Derive the real transcript path (NO hard-coded home/username — leak-gate):
  // Claude stores per-project transcripts under ~/.claude/projects/<cwd with '/'→'-'>.
  const projectsRoot = process.env.CLAUDE_PROJECTS_DIR_SRC || path.join(os.homedir(), '.claude', 'projects');
  const encodedProject = ROOT.replace(/\//g, '-'); // this repo's cwd → its transcript dir name
  const TRANSCRIPT = '4f6d8e77-112e-4499-86ce-bfc46416c6c5.jsonl'; // a real session that declares + re-emits REQ-1
  const REAL = path.join(projectsRoot, encodedProject, TRANSCRIPT);
  if (!fs.existsSync(REAL)) {
    check('c5: real transcript present', false, 'MISSING ' + REAL);
  } else {
    const data = freshData();
    // Copy the real transcript into a scratch CLAUDE_PROJECTS_DIR (read-only source of truth).
    const projDir = path.join(data, 'projects', encodedProject);
    fs.mkdirSync(projDir, { recursive: true });
    const dest = path.join(projDir, path.basename(REAL));
    fs.copyFileSync(REAL, dest);
    process.env.CLAUDE_PROJECTS_DIR = path.join(data, 'projects');

    // Extract, from the copied transcript, the two REAL REQ-1 assistant turns and
    // the REAL user-message uuid each replies to (the server's triggerUuid).
    const lines = fs.readFileSync(dest, 'utf8').split('\n').filter(Boolean);
    const byUuid = new Map();
    const recs = [];
    for (const l of lines) { let o; try { o = JSON.parse(l); } catch { continue; } if (o.uuid) byUuid.set(o.uuid, o); recs.push(o); }
    const txt = (o) => { const c = o.message?.content; return Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : (typeof c === 'string' ? c : ''); };
    const turns = [];
    for (const o of recs) {
      if (o.type === 'assistant' && /^[ \t]{0,3}```orchard-request/m.test(txt(o))) {
        let p = byUuid.get(o.parentUuid);
        while (p && p.type !== 'user') p = byUuid.get(p.parentUuid);
        while (p && Array.isArray(p.message?.content) && p.message.content.every((x) => x.type === 'tool_result')) p = byUuid.get(p.parentUuid);
        turns.push({ text: txt(o), trigger: p ? p.uuid : null, sdk: o.sessionId });
      }
    }
    check('c5: found the two real REQ-1 turns with distinct triggers',
      turns.length === 2 && turns[0].trigger && turns[1].trigger && turns[0].trigger !== turns[1].trigger,
      turns.map((t) => t.trigger));
    const realSdk = turns[0]?.sdk ?? SDK;
    const trigA = turns[0]?.trigger;
    // Turn 1 under the pre-restart station; restart → new station, SAME durable sdk;
    // Turn 2 (re-emit adding BUG-308) under the new station with its own trigger.
    r.observeAssistantText('cs-pre', encodedProject, turns[0].text, realSdk, trigA);
    restartGap();
    r.observeAssistantText('cs-post', encodedProject, turns[1].text, realSdk, turns[1].trigger);
    const served = r.listForIds(['cs-post', realSdk]);
    const disk = reqRecordsOnDisk(data, 'REQ-1');
    check('c5: real journey yields ONE record (not doubled across restart)', served.length === 1, served.length);
    check('c5: real journey source stays the FIRST trigger (write-once)', served[0]?.source === trigA, { got: served[0]?.source, want: trigA });
    check('c5: real journey — two physical records (pre+post boot) TOLERATED, reconciled read-side to one served', disk.total === 2, disk);
    check('c5: real journey BUG-308 applied from the re-emit', (served[0]?.tickets ?? []).includes('BUG-308'), served[0]?.tickets);
    delete process.env.CLAUDE_PROJECTS_DIR;
  }
}

console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) { console.log('FAILURES:\n  ' + fails.join('\n  ')); process.exit(1); }
process.exit(0);
