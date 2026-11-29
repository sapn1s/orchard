#!/usr/bin/env node
/**
 * FEAT-126 round-9 — the REAL restart journey, end to end over HTTP.
 *
 * The data-loss bug (round-8 addendum): a request binding is filed under the
 * EPHEMERAL station id. A server restart mints a new station id for the resumed
 * conversation, so the pre-restart binding was orphaned — `GET /requests`
 * returned `[]` though the record sat on disk (the user's live REQ-1 did exactly
 * this). Fix: records carry the DURABLE sdkSessionId and the endpoint resolves
 * `listForIds` by it. This proves the fix against a REAL booted server:
 *
 *  1. Seed the store exactly as a PRE-restart process left it: a record under an
 *     OLD station id, carrying the durable sdkSessionId — written to the scratch
 *     data dir BEFORE the server (the "restart") comes up.
 *  2. Boot a FRESH server on that data dir (the restart). It never saw the old
 *     station id — that session is gone from its registry, as after a real
 *     restart.
 *  3. `GET /api/sessions/<durable sdk id>/requests` — the id a reopened client
 *     resolves to — LISTS the binding, reached purely by the durable id.
 *  4. `GET /api/sessions/<old station id>/requests` still lists it (fast path).
 *  5. `GET /api/sessions/<unrelated id>/requests` is empty — no cross-leak.
 *  6. A legacy record (NO durable id) is NOT reachable by a fresh session's ids —
 *     the honest gap: no durable mapping exists for pre-round-9 records.
 *
 * SAFETY: free ephemeral port, scratch CLAUDE_STATION_DATA, killed by pid. The
 * live service / :4317 / scopes not ours are never touched. No session is started
 * (the endpoint path under test needs none), so the pre-existing e2e "no start
 * ack" harness issue does not apply here.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as net from 'node:net';

import { isolatedServerEnv } from './lib/station-boot.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENTRY = path.join(ROOT, 'src', 'server', 'index.ts');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-f126restart-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}\n        observed: ${JSON.stringify(observed)}`);
  ok ? pass++ : (fail++, failures.push(name));
}
function freePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}

const OLD_STATION = 'cs-mwraken5-e';
const SDK = 'c23e1c78-08ac-4b0c-9ff6-0dd4384f9ce5';
const LEGACY_STATION = 'cs-legacy-pre-r9';

// (1) Seed the store as a PRE-restart process left it, before the server boots.
const reqDir = path.join(DATA, 'requests');
fs.mkdirSync(reqDir, { recursive: true });
fs.writeFileSync(path.join(reqDir, `${encodeURIComponent(OLD_STATION)}.json`), JSON.stringify([{
  id: 'REQ-1', stationSessionId: OLD_STATION, sdkSessionId: SDK, projectId: 'claude-station',
  title: 'See my questions and tasks', source: 'some uix way', tickets: ['FEAT-126'],
  createdAt: '2026-11-22T03:44:31.576Z', updatedAt: '2026-11-22T03:44:31.576Z',
}], null, 2));
// A legacy record with NO durable id (pre-round-9).
fs.writeFileSync(path.join(reqDir, `${encodeURIComponent(LEGACY_STATION)}.json`), JSON.stringify([{
  id: 'REQ-0', stationSessionId: LEGACY_STATION, projectId: 'claude-station',
  title: 'legacy ask', source: null, tickets: [],
  createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z',
}], null, 2));

const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const env = isolatedServerEnv({ ...process.env, PORT: String(PORT), CLAUDE_STATION_DATA: DATA, CLAUDE_STATION_WS_PING_MS: '0' });
const server = spawn(process.execPath, [ENTRY], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverErr = '';
server.stderr.on('data', (d) => { serverErr += d.toString(); });

async function get(sid) {
  const r = await fetch(`${BASE}/api/sessions/${encodeURIComponent(sid)}/requests`);
  return r.json();
}

try {
  let up = false;
  for (let i = 0; i < 120 && !up; i++) { try { await fetch(`${BASE}/api/health`); up = true; } catch { await sleep(250); } }
  if (!up) throw new Error(`server did not come up on ${PORT}\n${serverErr.slice(-800)}`);

  // (3) reached by the DURABLE sdk id (what a reopened client resolves to).
  const bySdk = await get(SDK);
  check('restart: GET /requests by durable sdk id lists the pre-restart REQ-1',
    Array.isArray(bySdk.requests) && bySdk.requests.length === 1 && bySdk.requests[0].id === 'REQ-1',
    bySdk);

  // (4) still reachable by the old station id (fast path).
  const byOld = await get(OLD_STATION);
  check('restart: GET /requests by the old station id still lists REQ-1',
    byOld.requests?.length === 1 && byOld.requests[0].id === 'REQ-1', byOld);

  // (5) no cross-leak to an unrelated session.
  const other = await get('cs-unrelated-zz');
  check('an unrelated session sees no bindings (no cross-leak)',
    Array.isArray(other.requests) && other.requests.length === 0, other);

  // (6) legacy record (no durable id) is NOT reachable from a fresh session id.
  const legacyFresh = await get('cs-fresh-after-restart');
  check('a legacy record with no durable id is NOT reachable by a fresh session (honest gap)',
    Array.isArray(legacyFresh.requests) && legacyFresh.requests.length === 0, legacyFresh);
  // ...but is still reachable by its own (old) station id — never lost from disk.
  const legacyOwn = await get(LEGACY_STATION);
  check('the legacy record is still reachable by its own station id (preserved on disk)',
    legacyOwn.requests?.length === 1 && legacyOwn.requests[0].id === 'REQ-0', legacyOwn);
} finally {
  try { server.kill('SIGKILL'); } catch { /* */ }
  await sleep(200);
  fs.rmSync(DATA, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.error('FAILURES:\n  ' + failures.join('\n  ')); process.exit(1); }
