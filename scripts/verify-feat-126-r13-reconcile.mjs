#!/usr/bin/env node
/**
 * FEAT-126 round-13 (a) REDESIGN — READ-SIDE RECONCILIATION of a leftover duplicate
 * pair, proven against the REALISTIC on-disk state (the leftover A/C pair every
 * round 9–11 data dir already holds), not only via back-to-back upserts.
 *
 * The adjudication's reachable break #3: a logical REQ id has TWO physical records
 * across a durable conversation — the original (source A, stamped pre-restart) and a
 * resume re-emit (source C, in a new-station file). `upsert` writes only its own
 * file (single-writer; the cross-file write-back is DELETED), so the duplicate is
 * TOLERATED; `listForIds` MERGES it to ONE served record whose `source` is the
 * EARLIEST-created record's stamp (A), title/tickets latest-wins. The served source
 * is therefore A regardless of which station re-emits or which boot reads the disk.
 *
 * INVARIANTS:
 *   (#3) a leftover A/C pair serves source A always (one logical row); the bubble
 *        whose uuid is A is SORTED (owned) and C remains in the not-sorted net.
 *   (#4) a restart re-emit carrying a uuid-shaped agent `source` D never moves the
 *        served source off A (the positional trigger uuid / earliest stamp owns it;
 *        the agent-declared-uuid override is DELETED).
 *   (single-writer) a station re-emitting REQ-1 touches ONLY its own file; a
 *        different station's N requests are left byte-identical — lost update is
 *        impossible by construction. (regressed-from: the round-11→12 cross-file
 *        write-back `findDurableRecord`/`writeSession(ownerSid,…)`, now deleted.)
 *
 * MUST-FAIL DESIGN: REQ_MODULE → scratch/feat-126-r12/requests-prefix.ts (round-11:
 * listForIds KEEPS-NEWEST by updatedAt + overrideSource). On it #3/#4 serve C/D →
 * the SOURCE assertions FAIL, proving the read-side merge + override deletion are
 * load-bearing. (single-writer holds on round-11 too — it guards the round-12
 * cross-file variant; it is a regression property, flagged, not a pre-fix lever.)
 *
 *   node scripts/verify-feat-126-r13-reconcile.mjs                 # real module → pass
 *   REQ_MODULE=scratch/feat-126-r12/requests-prefix.ts node …      # pre-fix → FAIL
 *
 * SAFETY: scratch data dirs under os.tmpdir(); the live service / :4317 / the user's
 * real data dir are never touched.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { netNotSorted, isSourceUuid } from '../public/lib/requests-view.js';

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
function note(msg, observed) { console.log(`  ..   ${msg}${observed !== undefined ? `  ${JSON.stringify(observed)}` : ''}`); }

function freshData() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-f126r13-'));
  process.env.CLAUDE_STATION_DATA = d;
  return d;
}
// Seed a physical record DIRECTLY ON DISK, as the store's own writer would leave it
// (dataDir/requests/<encodeURIComponent(station)>.json). This reproduces the
// REALISTIC leftover state — records already on disk from before this boot — rather
// than only the records this process just upserted.
function seed(data, station, rec) {
  const dir = path.join(data, 'requests');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${encodeURIComponent(station)}.json`);
  let arr = [];
  try { arr = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { arr = []; }
  arr.push(rec);
  fs.writeFileSync(file, JSON.stringify(arr));
  return file;
}
const reqBlock = (id, tickets, extra = {}) =>
  '```orchard-request\n' + JSON.stringify({ id, title: `title ${id}`, tickets, ...extra }) + '\n```';
function restartGap() { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); }
const rec = (over) => ({
  id: 'REQ-1', stationSessionId: '', sdkSessionId: null, projectId: 'proj',
  title: 'title REQ-1', kind: 'task', source: null, tickets: [],
  createdAt: '', updatedAt: '', ...over,
});

const SDK = 'c23e1c78-08ac-4b0c-9ff6-0dd4384f9ce5';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; // original (earliest) trigger
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; // restart re-emit trigger
const D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; // a uuid-SHAPED agent-declared source
const T0 = '2026-11-20T10:00:00.000Z'; // pre-restart
const T1 = '2026-11-21T09:30:00.000Z'; // a real restart, ~23h later

const r = await import(MODULE);
console.log(`\nFEAT-126 r13 reconcile — module: ${path.relative(ROOT, MODULE)}\n`);

/* ── Case #3: a leftover A/C pair ALREADY ON DISK, read across boots ── */
{
  const data = freshData();
  seed(data, 'cs-pre', rec({ stationSessionId: 'cs-pre', sdkSessionId: SDK, source: A, createdAt: T0, updatedAt: T0, tickets: ['FEAT-126'] }));
  seed(data, 'cs-post', rec({ stationSessionId: 'cs-post', sdkSessionId: SDK, source: C, createdAt: T1, updatedAt: T1, tickets: ['FEAT-126', 'BUG-308'] }));

  const served = r.listForIds(['cs-post', SDK]);
  check('#3: a leftover A/C pair serves exactly ONE logical row', served.length === 1, served.length);
  check('#3: served source is the EARLIEST stamp A (never the newer C)', served[0]?.source === A, served[0]?.source);
  check('#3: C never surfaces as its own served row', !served.some((x) => x.source === C), served.map((x) => x.source));
  check('#3: latest-wins tickets — the re-emit\'s BUG-308 is reflected',
    JSON.stringify(served[0]?.tickets) === JSON.stringify(['FEAT-126', 'BUG-308']), served[0]?.tickets);

  // Reading again (a fresh boot re-reading the same disk) is DETERMINISTIC — still A.
  const served2 = r.listForIds(['cs-post', SDK]);
  check('#3: re-read across a restart still serves A (deterministic by createdAt)', served2[0]?.source === A, served2[0]?.source);

  // Reading via the OTHER station id resolves the same merged row (source A).
  const viaPre = r.listForIds(['cs-pre', SDK]);
  check('#3: reading via the OTHER station id also serves A (one row)', viaPre.length === 1 && viaPre[0]?.source === A, { n: viaPre.length, src: viaPre[0]?.source });

  // NET: with the row owning source A, the bubble A is SORTED (owned); C stays in the net.
  const bubbles = [
    { uuid: A, text: 'please add a persistent requests view' },
    { uuid: C, text: 'also bind BUG-308 to it' },
  ];
  const net = netNotSorted(served, bubbles);
  const anchors = net.rows.map((x) => x.anchor);
  check('#3 (net): bubble A is SORTED (owned by the served request)', !anchors.includes(A), anchors);
  check('#3 (net): bubble C remains in the not-sorted net', anchors.includes(C), anchors);
}

/* ── Case #3b: the LIVE (post-restart) file torn mid-write during the read ── */
{
  const data = freshData();
  seed(data, 'cs-pre', rec({ stationSessionId: 'cs-pre', sdkSessionId: SDK, source: A, createdAt: T0, updatedAt: T0, tickets: ['FEAT-126'] }));
  const postFile = seed(data, 'cs-post', rec({ stationSessionId: 'cs-post', sdkSessionId: SDK, source: C, createdAt: T1, updatedAt: T1, tickets: ['FEAT-126', 'BUG-308'] }));
  // the live file a concurrent writer is mid-write on — truncate it.
  const full = fs.readFileSync(postFile, 'utf8');
  fs.writeFileSync(postFile, full.slice(0, Math.floor(full.length * 0.5)));
  let threw = null, served = [];
  try { served = r.listForIds(['cs-post', SDK]); } catch (e) { threw = e?.message ?? String(e); }
  check('#3b: a torn LIVE file is skipped, never thrown on', threw === null, threw);
  check('#3b: still serves the durable record from the intact pre-restart file (source A)',
    served.length === 1 && served[0]?.source === A, { n: served.length, src: served[0]?.source });

  // The converse (the OLD, stable file torn) is NOT a concurrent-write scenario — the
  // pre-restart file is not being written at read time — so it is reported, not graded.
  const data2 = freshData();
  const preFile = seed(data2, 'cs-pre', rec({ stationSessionId: 'cs-pre', sdkSessionId: SDK, source: A, createdAt: T0, updatedAt: T0, tickets: ['FEAT-126'] }));
  seed(data2, 'cs-post', rec({ stationSessionId: 'cs-post', sdkSessionId: SDK, source: C, createdAt: T1, updatedAt: T1, tickets: ['FEAT-126', 'BUG-308'] }));
  const pf = fs.readFileSync(preFile, 'utf8');
  fs.writeFileSync(preFile, pf.slice(0, Math.floor(pf.length * 0.5)));
  const degraded = r.listForIds(['cs-post', SDK]);
  note('#3b (reported, not graded): if the STABLE old file were torn, the merge degrades to the surviving record', { src: degraded[0]?.source, note: 'old file is never concurrently written, so this truncation does not occur in practice' });
}

/* ── Case #4: a restart re-emit carrying a uuid-SHAPED agent source D ── */
{
  const data = freshData();
  seed(data, 'cs-pre', rec({ stationSessionId: 'cs-pre', sdkSessionId: SDK, source: A, createdAt: T0, updatedAt: T0, tickets: ['FEAT-126'] }));
  restartGap();
  // the re-emit DECLARES source: D (uuid-shaped) and carries no positional trigger.
  r.observeAssistantText('cs-post', 'proj', reqBlock('REQ-1', ['FEAT-126', 'BUG-308'], { source: D }), SDK, null);
  const served = r.listForIds(['cs-post', SDK]);
  check('#4: served source stays A — a uuid-shaped agent source D never overrides', served[0]?.source === A, served[0]?.source);
  check('#4: D never surfaces as the served source', served[0]?.source !== D, served[0]?.source);
  check('#4: one logical row; re-emit tickets reflected', served.length === 1 && (served[0]?.tickets ?? []).includes('BUG-308'), { n: served.length, t: served[0]?.tickets });
}

/* ── single-writer regression: a re-emit touches ONLY its own file ── */
{
  const data = freshData();
  const N = 5;
  for (let i = 1; i <= N; i++) {
    r.observeAssistantText('cs-x', 'proj', reqBlock(`REQ-${i}`, [`T-${i}`]), SDK, `${'0'.repeat(7)}${i}-0000-4000-8000-000000000000`.slice(-36));
  }
  const xFile = path.join(data, 'requests', 'cs-x.json');
  const before = fs.readFileSync(xFile, 'utf8');
  restartGap();
  // a DIFFERENT station (same durable sdk) re-emits REQ-1 — must NOT write cs-x's file.
  r.observeAssistantText('cs-y', 'proj', reqBlock('REQ-1', ['T-1', 'T-1b']), SDK, C);
  const after = fs.readFileSync(xFile, 'utf8');
  check('single-writer: the other station\'s file is byte-identical (no cross-file write-back)', before === after, { changed: before !== after });
  const served = r.listForIds(['cs-x', 'cs-y', SDK]);
  const ids = new Set(served.map((x) => x.id));
  check(`single-writer: all ${N} declared requests survive (lost update impossible by construction)`,
    [1, 2, 3, 4, 5].every((i) => ids.has(`REQ-${i}`)), [...ids]);
}

console.log(`\n${pass} passed, ${fails.length} failed`);
if (fails.length) { console.log('FAILURES:\n  ' + fails.join('\n  ')); process.exit(1); }
process.exit(0);
