#!/usr/bin/env node
/**
 * FEAT-217 proof (b) — the two previously-escaping spawn paths, driven through
 * their REAL code, land their child under agents.slice.
 *
 *   CODEX — the real CodexRuntime.start() `else` branch (no survival/container
 *           seam) spawns a stub `codex` whose only job is to record its own
 *           /proc/self/cgroup. Pre-fix that child was a plain server child
 *           (server cgroup, OUTSIDE agents.slice).
 *   BROKER — the real dispatch-broker `start` + a `dispatch` request spawns the
 *           lane (`node <dispatch script>`); the stub script records its cgroup.
 *           Pre-fix that lane was a plain server child too.
 *
 * Tiny/no memory pressure here — this proves CONTAINMENT (cgroup membership),
 * not OOM (that is verify-feat-217-slice.mjs PART C). Scratch data dir + stubs;
 * kills only what it starts.
 */
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SLICE = 'agents.slice';
let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}\n        observed: ${typeof observed === 'string' ? observed : JSON.stringify(observed)}`);
  ok ? pass++ : (fail++, failures.push(name));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const underSlice = (cg) => typeof cg === 'string' && cg.includes(`/${SLICE}/`);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const cgroupOf = (pid) => { try { return fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim(); } catch { return '<gone>'; } };
const unitActive = (u) => { try { return spawnSync('systemctl', ['--user', 'is-active', u], { encoding: 'utf8', timeout: 5000 }).stdout.trim(); } catch { return 'unknown'; } };
const stopUnit = (u) => { try { spawnSync('systemctl', ['--user', 'stop', u], { timeout: 8000 }); } catch {} };
const startedUnits = new Set();
// The scope unit leaf of a cgroup path, e.g. "orchard-lane-x.scope".
const scopeLeaf = (cg) => { const m = /\/([^/]+\.scope)(?:$|\n)/.exec(cg); return m ? m[1] : null; };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'feat217-pathways-'));
process.env.CLAUDE_STATION_DATA = path.join(TMP, 'data');
fs.mkdirSync(process.env.CLAUDE_STATION_DATA, { recursive: true });

async function codexProof() {
  console.log('CODEX — real CodexRuntime host spawn lands in agents.slice\n');
  const cgFile = path.join(TMP, 'codex-cgroup.txt');
  // A stub `codex app-server`: record our cgroup to a FILE and exit at once — the
  // test reads the file, not live /proc, so nothing lingers (no stray scope for a
  // verifier to reap). The runtime will see the exit as a transport error, which
  // we drain and ignore; the spawn (the thing under test) has already happened.
  const stub = path.join(TMP, 'codex-stub.mjs');
  fs.writeFileSync(stub, `import * as fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(cgFile)}, fs.readFileSync('/proc/self/cgroup','utf8'));\nprocess.exit(0);\n`);
  process.env.CLAUDE_STATION_CODEX_BIN = stub;
  const { CodexRuntime } = await import('../src/server/runtime/codex-runtime.ts');
  const rt = new CodexRuntime();
  try {
    rt.start({ cwd: TMP, firstPrompt: 'x', permissionMode: 'default', onApproval: async () => ({ behavior: 'deny', message: 'n/a' }) });
    // Drain messages so a transport error can't become an unhandled rejection.
    (async () => { try { for await (const _ of rt.messages()) void _; } catch { /* expected: stub never handshakes */ } })();
  } catch { /* start is sync; spawn already happened */ }
  for (let i = 0; i < 40 && !fs.existsSync(cgFile); i++) await sleep(100);
  const cg = fs.existsSync(cgFile) ? fs.readFileSync(cgFile, 'utf8').trim() : '<no cgroup recorded>';
  check('real codex child /proc/<pid>/cgroup is under agents.slice', underSlice(cg), cg);
  try { rt.close?.(); } catch {}
  delete process.env.CLAUDE_STATION_CODEX_BIN;
  console.log('');
}

async function brokerProof() {
  console.log('BROKER — real dispatch-broker lane spawn lands in agents.slice\n');
  const cgFile = path.join(TMP, 'broker-cgroup.txt');
  // A stub dispatch script that records its cgroup then returns a clean result.
  const stub = path.join(TMP, 'dispatch-stub.mjs');
  fs.writeFileSync(stub, [
    "import * as fs from 'node:fs';",
    "const args = process.argv.slice(2); const val = (f) => args[args.indexOf(f) + 1];",
    `fs.writeFileSync(${JSON.stringify(cgFile)}, fs.readFileSync('/proc/self/cgroup','utf8'));`,
    "try { fs.readFileSync(0, 'utf8'); } catch {}",
    "const metaOut = val('--meta-out'); if (metaOut) fs.writeFileSync(metaOut, JSON.stringify({ provider:'openai', sessionId:'feat217', exitCode:0, failureKind:null }));",
    "process.stdout.write(JSON.stringify({ ok: true }));",
  ].join('\n'));
  process.env.ORCHARD_DISPATCH_SCRIPT = stub;

  const broker = await import('../src/server/dispatch-broker.ts');
  const host = path.join(TMP, 'proj'); fs.mkdirSync(host, { recursive: true });
  const project = { id: 'feat217-broker', name: 'proj', hostPath: host, isolation: 'direct', settings: { tools: { serena: false, playwright: false, openaiDispatch: true } } };
  const { registerFixtureProjects } = await import('./lib/broker-fixture.mjs');
  registerFixtureProjects(process.env.CLAUDE_STATION_DATA, project);

  const sock = await broker.start(project);
  const result = await new Promise((resolve, reject) => {
    const s = net.createConnection(sock); let b = ''; s.setEncoding('utf8');
    s.on('connect', () => s.write(JSON.stringify({ op: 'dispatch', provider: 'openai', prompt: 'feat217 cgroup probe', sandbox: 'read-only', timeoutMin: 1 }) + '\n'));
    s.on('data', (x) => (b += x));
    s.on('end', () => resolve(b.trim().split('\n').filter(Boolean).map(JSON.parse)));
    s.on('error', reject);
  });
  const terminal = result.at(-1);
  check('broker returned a terminal result for the dispatched lane', !!terminal && terminal.op === 'result', JSON.stringify(terminal).slice(0, 160));
  for (let i = 0; i < 20 && !fs.existsSync(cgFile); i++) await sleep(100);
  const cg = fs.existsSync(cgFile) ? fs.readFileSync(cgFile, 'utf8').trim() : '<no cgroup recorded>';
  check('real broker lane /proc/<pid>/cgroup is under agents.slice', underSlice(cg), cg);
  await broker.stop(project);
  delete process.env.ORCHARD_DISPATCH_SCRIPT;
  console.log('');
}

// A dispatch stub that spawns a DETACHED grandchild inheriting its stdio pipes,
// records its own cgroup + the grandchild pid, then blocks forever — the orphan
// shape (`sh -c 'sleep 600 & exec sleep 600'`) that outlived a single SIGTERM.
function writeOrphanStub(stubPath, cgFile, gcPidFile) {
  fs.writeFileSync(stubPath, [
    "import { spawn } from 'node:child_process';",
    "import * as fs from 'node:fs';",
    `fs.writeFileSync(${JSON.stringify(cgFile)}, fs.readFileSync('/proc/self/cgroup','utf8'));`,
    // stdio:'inherit' makes the grandchild hold the parent's stdout/stderr pipes,
    // so the broker's child 'close' cannot fire until the grandchild also dies.
    "const gc = spawn('sleep', ['600'], { stdio: 'inherit', detached: true });",
    `fs.writeFileSync(${JSON.stringify(gcPidFile)}, String(gc.pid));`,
    "setInterval(() => {}, 1000);",
  ].join('\n'));
}

async function brokerTimeoutProof() {
  console.log('BROKER TIMEOUT — a timed-out lane is torn down WHOLE (orphan + scope gone), not one pid\n');
  const cgFile = path.join(TMP, 'bt-cg.txt'); const gcFile = path.join(TMP, 'bt-gc.txt');

  // 1. MUST-FAIL-BEFORE — reconstruct the pre-r4 killTimer: a single SIGTERM to
  //    the scope's MAIN pid leaves the backgrounded grandchild AND the scope.
  {
    const stub = path.join(TMP, 'orphan-prefix.mjs'); writeOrphanStub(stub, cgFile, gcFile);
    try { fs.unlinkSync(cgFile); } catch {} try { fs.unlinkSync(gcFile); } catch {}
    const unit = `feat217-bt-prefix-${process.pid}`;
    const child = spawn('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`,
      `--slice=${SLICE}`, '--property=MemoryMax=134217728', process.execPath, stub],
      { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    startedUnits.add(`${unit}.scope`);
    for (let i = 0; i < 40 && !fs.existsSync(gcFile); i++) await sleep(100);
    const gcPid = fs.existsSync(gcFile) ? Number(fs.readFileSync(gcFile, 'utf8').trim()) : 0;
    child.kill('SIGTERM'); // the OLD behaviour: one SIGTERM to child.pid only
    await sleep(1500);
    check('pre-r4: one SIGTERM to the main pid leaves the orphan grandchild ALIVE', gcPid > 0 && alive(gcPid), `gcPid=${gcPid} alive=${gcPid ? alive(gcPid) : false}`);
    check('pre-r4: the scope unit stays ACTIVE (leak)', unitActive(`${unit}.scope`) === 'active', `is-active=${unitActive(`${unit}.scope`)}`);
    try { if (gcPid) process.kill(gcPid, 'SIGKILL'); } catch {}
    stopUnit(`${unit}.scope`);
  }

  // 2. FIX — the REAL broker with a tiny timeout and the orphan stub: on timeout
  //    it stops the WHOLE unit, so the orphan dies and the scope is gone.
  {
    const stub = path.join(TMP, 'orphan-fix.mjs'); writeOrphanStub(stub, cgFile, gcFile);
    try { fs.unlinkSync(cgFile); } catch {} try { fs.unlinkSync(gcFile); } catch {}
    process.env.ORCHARD_DISPATCH_SCRIPT = stub;
    process.env.ORCHARD_DISPATCH_TIMEOUT_GRACE_MS = '0';
    process.env.ORCHARD_DISPATCH_SCOPE_KILL_GRACE_MS = '500';
    const broker = await import('../src/server/dispatch-broker.ts');
    const host = path.join(TMP, 'proj2'); fs.mkdirSync(host, { recursive: true });
    const project = { id: 'feat217-bt', name: 'proj2', hostPath: host, isolation: 'direct', settings: { tools: { serena: false, playwright: false, openaiDispatch: true } } };
    const { registerFixtureProjects } = await import('./lib/broker-fixture.mjs');
    registerFixtureProjects(process.env.CLAUDE_STATION_DATA, project);
    const sock = await broker.start(project);
    const result = await new Promise((resolve, reject) => {
      const s = net.createConnection(sock); let b = ''; s.setEncoding('utf8');
      // timeoutMin 0.03 => ~1.8s timeout (+0 grace).
      s.on('connect', () => s.write(JSON.stringify({ op: 'dispatch', provider: 'openai', prompt: 'orphan', sandbox: 'read-only', timeoutMin: 0.03 }) + '\n'));
      s.on('data', (x) => (b += x));
      s.on('end', () => resolve(b.trim().split('\n').filter(Boolean).map(JSON.parse)));
      s.on('error', reject);
    });
    const terminal = result.at(-1);
    check('broker settled the timed-out lane (broker-timeout)', !!terminal && terminal.op === 'result' && terminal.failureKind === 'broker-timeout', JSON.stringify(terminal).slice(0, 140));
    for (let i = 0; i < 30 && !fs.existsSync(cgFile); i++) await sleep(50);
    const unit = scopeLeaf(fs.existsSync(cgFile) ? fs.readFileSync(cgFile, 'utf8') : '');
    const gcPid = fs.existsSync(gcFile) ? Number(fs.readFileSync(gcFile, 'utf8').trim()) : 0;
    await sleep(1500); // let the SIGKILL escalation (500ms) + teardown land
    check('fix: the lane ran in its own orchard-lane scope', !!unit && unit.startsWith('orchard-lane-'), `unit=${unit}`);
    check('fix: the orphan grandchild is DEAD after timeout', gcPid > 0 && !alive(gcPid), `gcPid=${gcPid} alive=${gcPid ? alive(gcPid) : 'n/a'}`);
    check('fix: the scope unit is GONE after timeout', unit ? unitActive(unit) !== 'active' : false, `is-active=${unit ? unitActive(unit) : 'n/a'}`);
    try { if (gcPid && alive(gcPid)) process.kill(gcPid, 'SIGKILL'); } catch {}
    if (unit) stopUnit(unit);
    await broker.stop(project);
    delete process.env.ORCHARD_DISPATCH_SCRIPT; delete process.env.ORCHARD_DISPATCH_TIMEOUT_GRACE_MS; delete process.env.ORCHARD_DISPATCH_SCOPE_KILL_GRACE_MS;
  }
  console.log('');
}

async function survivalReapProof() {
  console.log('SURVIVAL REAP — reapHost backstops a scope orphaned after the broker drains (r4)\n');
  // The backstop grace/cap are read at module-eval time, so set them BEFORE a
  // (cache-busted) import, else a survival.ts already loaded by the broker holds
  // the 15s default and the backstop would not fire inside this proof's window.
  process.env.ORCHARD_HOST_REAP_GRACE_MS = '800';
  process.env.ORCHARD_HOST_REAP_MAX_MS = '600000';
  const survival = await import(`../src/server/survival.ts?t=${Date.now()}`);
  const cgFile = path.join(TMP, 'sr-cg.txt'); const gcFile = path.join(TMP, 'sr-gc.txt');
  // A stub "broker": record cgroup, spawn a detached orphan, then exit ON SIGTERM
  // (the graceful drain the real broker does) — leaving the orphan in the scope.
  const mkBroker = (p) => fs.writeFileSync(p, [
    "import { spawn } from 'node:child_process';",
    "import * as fs from 'node:fs';",
    `fs.writeFileSync(${JSON.stringify(cgFile)}, fs.readFileSync('/proc/self/cgroup','utf8'));`,
    "const gc = spawn('sleep', ['600'], { stdio: 'ignore', detached: true }); gc.unref();",
    `fs.writeFileSync(${JSON.stringify(gcFile)}, String(gc.pid));`,
    "process.on('SIGTERM', () => process.exit(0));",
    "setInterval(() => {}, 1000);",
  ].join('\n'));

  // key -> deterministic unit name claude-station-host-<key>.scope and status file.
  const run = async (grace, useBackstop) => {
    try { fs.unlinkSync(cgFile); } catch {} try { fs.unlinkSync(gcFile); } catch {}
    const key = `t-feat217r4${useBackstop ? 'fix' : 'old'}-${process.pid}`;
    const unit = `claude-station-host-${key}.scope`;
    const stub = path.join(TMP, `broker-${key}.mjs`); mkBroker(stub);
    const child = spawn('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=claude-station-host-${key}`,
      `--slice=${SLICE}`, '--property=MemoryMax=134217728', process.execPath, stub],
      { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    startedUnits.add(unit);
    for (let i = 0; i < 40 && !fs.existsSync(gcFile); i++) await sleep(100);
    const gcPid = fs.existsSync(gcFile) ? Number(fs.readFileSync(gcFile, 'utf8').trim()) : 0;
    const hostPid = child.pid; // systemd-run exec'd the stub in place => this IS the broker
    const statusPath = path.join(TMP, `${key}.json`);
    fs.writeFileSync(statusPath, JSON.stringify({ hostPid, claudePid: null, sock: '', status: statusPath, state: 'running', exitCode: null, signal: null }));
    if (useBackstop) {
      process.env.ORCHARD_HOST_REAP_GRACE_MS = String(grace);
      process.env.ORCHARD_HOST_REAP_MAX_MS = '600000';
      survival.reapHost(statusPath); // SIGTERM broker + schedule scope backstop
    } else {
      // OLD behaviour: SIGTERM the host pid only, no scope backstop.
      try { process.kill(hostPid, 'SIGTERM'); } catch {}
    }
    await sleep(grace + 2500);
    return { unit, gcPid };
  };

  // MUST-FAIL-BEFORE: old single-SIGTERM reap leaves the orphan + scope.
  {
    const { unit, gcPid } = await run(800, false);
    check('pre-r4 reap (SIGTERM hostPid only): orphan grandchild still ALIVE', gcPid > 0 && alive(gcPid), `gcPid=${gcPid} alive=${gcPid ? alive(gcPid) : false}`);
    check('pre-r4 reap: the host scope stays ACTIVE (leak)', unitActive(unit) === 'active', `is-active=${unitActive(unit)}`);
    try { if (gcPid) process.kill(gcPid, 'SIGKILL'); } catch {}
    stopUnit(unit);
  }
  // FIX: reapHost backstop tears the whole scope down once the broker is gone.
  {
    const { unit, gcPid } = await run(800, true);
    check('fix: reapHost backstop killed the orphan grandchild', gcPid > 0 && !alive(gcPid), `gcPid=${gcPid} alive=${gcPid ? alive(gcPid) : 'n/a'}`);
    check('fix: the host scope is GONE', unitActive(unit) !== 'active', `is-active=${unitActive(unit)}`);
    try { if (gcPid && alive(gcPid)) process.kill(gcPid, 'SIGKILL'); } catch {}
    stopUnit(unit);
    delete process.env.ORCHARD_HOST_REAP_GRACE_MS; delete process.env.ORCHARD_HOST_REAP_MAX_MS;
  }
  console.log('');
}

// A live event-loop stall monitor: a fixed-interval timer whose observed gap,
// minus its nominal period, is the time the loop was blocked. clearInterval →
// the max stall seen. (NOT unref'd: we want it running during the measurement.)
function stallMonitor(nominalMs = 20) {
  let last = process.hrtime.bigint(); let max = 0;
  const h = setInterval(() => {
    const now = process.hrtime.bigint();
    const d = Number(now - last) / 1e6 - nominalMs;
    if (d > max) max = d; last = now;
  }, nominalMs);
  return { stop() { clearInterval(h); return Math.round(max); } };
}
// Start a scope whose main process IGNORES SIGTERM, so a single TERM can never
// stop it — only SIGKILL (or systemd's ~90s stop timeout) will. Returns once the
// scope is active.
async function startTermIgnoringScope(unit) {
  const p = spawn('systemd-run',
    ['--user', '--scope', `--unit=${unit}`, '--collect', '-p', 'MemoryMax=64M', '-p', 'MemorySwapMax=64M',
      'bash', '-c', 'trap "" TERM; while :; do sleep 1; done'],
    { stdio: 'ignore' });
  p.unref();
  startedUnits.add(`${unit}.scope`);
  for (let i = 0; i < 100 && unitActive(`${unit}.scope`) !== 'active'; i++) await sleep(50);
  return `${unit}.scope`;
}
const hardKill = (u) => { try { spawnSync('systemctl', ['--user', 'kill', '--kill-whom=all', '--signal=KILL', u], { timeout: 5000 }); } catch {} };

async function stopStallProof() {
  console.log('STOP STALL — a scope whose process ignores SIGTERM is torn down async, no event-loop stall (r5)\n');
  const { stopScopeUnit } = await import('../src/server/agent-slice.ts');

  // MUST-FAIL (pre-r5): the old BLOCKING `spawnSync systemctl stop` against a
  // TERM-ignorer stalls the event loop for its whole timeout. (Capped at 2.5s
  // here to bound the suite; the live measurement was ~9966ms.)
  const u1 = `orchard-r5stall-pre-${Date.now().toString(36)}`;
  const unit1 = await startTermIgnoringScope(u1);
  check('pre-r5 setup: the TERM-ignoring scope is active', unitActive(unit1) === 'active', `is-active=${unitActive(unit1)}`);
  const mon1 = stallMonitor();
  await sleep(120); // let the monitor settle
  try { spawnSync('systemctl', ['--user', 'stop', unit1], { timeout: 2500 }); } catch {}
  await sleep(50); // yield so the overdue monitor tick fires and records the block
  const stallPre = mon1.stop();
  check('pre-r5: the blocking stop stalled the event loop (>1000ms)', stallPre > 1000, `maxEventLoopStall=${stallPre}ms`);
  hardKill(unit1);

  // FIX: the shared async stopScopeUnit — no spawnSync, SIGKILL escalates after a
  // short grace, and the unit is gone well under 10s with no measurable stall.
  const u2 = `orchard-r5stall-fix-${Date.now().toString(36)}`;
  const unit2 = await startTermIgnoringScope(u2);
  check('fix setup: the TERM-ignoring scope is active', unitActive(unit2) === 'active', `is-active=${unitActive(unit2)}`);
  const mon2 = stallMonitor();
  await sleep(120);
  const t0 = Date.now();
  stopScopeUnit(unit2, 800); // SIGTERM now, SIGKILL at +800ms
  await sleep(500); // sample the loop across the call window
  const stallFix = mon2.stop();
  check('fix: the async stop did NOT stall the event loop (<50ms)', stallFix < 50, `maxEventLoopStall=${stallFix}ms`);
  let gone = false, ms = 0;
  for (let i = 0; i < 100; i++) { const a = unitActive(unit2); if (a !== 'active' && a !== 'activating') { gone = true; ms = Date.now() - t0; break; } await sleep(100); }
  check('fix: the unit is GONE in under 10s', gone && ms < 10_000, `gone=${gone} afterMs=${ms}`);
  hardKill(unit2);
}

async function globGuardProof() {
  console.log('GLOB GUARD — stopScopeUnit refuses a glob/non-.scope name so it cannot match other units (r6)\n');
  const { stopScopeUnit } = await import('../src/server/agent-slice.ts');

  // MUST-FAIL (pre-r6): systemctl treats a unit name as a GLOB, so a name with
  // `?`/`*` passed straight to `systemctl stop` matches — and stops — a DIFFERENT
  // unit. Demonstrate the raw danger the guard exists to prevent.
  const victim = await startTermIgnoringScope(`f217r6-glob-x-${Date.now().toString(36)}`);
  const victimBase = victim.replace(/-x-/, '-?-'); // a glob that matches the victim
  check('pre-r6 setup: the victim scope is active', unitActive(victim) === 'active', `is-active=${unitActive(victim)}`);
  spawnSync('systemctl', ['--user', 'stop', victimBase], { timeout: 8000 }); // raw glob stop
  await sleep(300);
  check('pre-r6: a raw glob `systemctl stop` STOPPED the unrelated victim', unitActive(victim) !== 'active', `is-active=${unitActive(victim)}`);
  hardKill(victim);

  // FIX: stopScopeUnit rejects any name with glob metacharacters or not ending
  // in .scope — it stops NOTHING and logs. A literal <name>.scope still works.
  const keep = await startTermIgnoringScope(`f217r6-glob-keep-${Date.now().toString(36)}`);
  const keepGlob = keep.replace(/-keep-/, '-?-'); // would match if treated as glob
  check('fix setup: the keep scope is active', unitActive(keep) === 'active', `is-active=${unitActive(keep)}`);
  for (const bad of [keepGlob, keep.replace('.scope', ''), `${keep}*`, 'foo[a].scope', 'back\\slash.scope']) {
    stopScopeUnit(bad, 500);
  }
  await sleep(1200); // generous: if any bad name leaked to systemctl, the kill would land by now
  check('fix: a glob / non-.scope name stopped NOTHING (keep scope still active)', unitActive(keep) === 'active', `is-active=${unitActive(keep)}`);

  // Guard allows the literal name: the keep scope is actually torn down.
  const t0 = Date.now();
  stopScopeUnit(keep, 500);
  let gone = false;
  for (let i = 0; i < 100; i++) { const a = unitActive(keep); if (a !== 'active' && a !== 'activating') { gone = true; break; } await sleep(100); }
  check('fix: the LITERAL .scope name is accepted and tears the scope down', gone, `gone=${gone} afterMs=${Date.now() - t0}`);
  hardKill(keep);
}

async function releaseRunnerProof() {
  console.log('RELEASE/LAND — the release runner + land CLI spawn now joins agents.slice (r5)\n');
  const { agentSpawnArgs } = await import('../src/server/agent-slice.ts');
  const cgFile = path.join(TMP, 'release-cg.txt');
  const stub = path.join(TMP, 'release-stub.mjs');
  fs.writeFileSync(stub, `import * as fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(cgFile)}, fs.readFileSync('/proc/self/cgroup','utf8'));\nprocess.exit(0);\n`);

  // MUST-FAIL (pre-r5): a PLAIN spawn (what runReleaseCli did) inherits this
  // server process's own cgroup — no release scope, so it is not memory-capped.
  fs.rmSync(cgFile, { force: true });
  const selfCg = cgroupOf(process.pid);
  await new Promise((r) => spawn(process.execPath, [stub], { stdio: 'ignore' }).on('close', r));
  const plainCg = fs.readFileSync(cgFile, 'utf8').trim();
  check('pre-r5: an unscoped release runner shares the server cgroup (no own scope)',
    scopeLeaf(plainCg) === scopeLeaf(selfCg) && !/orchard-release-/.test(plainCg), `leaf=${scopeLeaf(plainCg)}`);

  // FIX: routed through agentSpawnArgs with its own unit (as runReleaseCli +
  // the land CLI spawn now do). /proc/<pid>/cgroup lands under agents.slice.
  fs.rmSync(cgFile, { force: true });
  const unit = `orchard-release-${Date.now().toString(36)}r5`;
  const plan = agentSpawnArgs(process.execPath, [stub], { collect: true, unitName: unit });
  startedUnits.add(`${unit}.scope`);
  await new Promise((r) => spawn(plan.command, plan.args, { stdio: 'ignore' }).on('close', r));
  const scopedCg = fs.readFileSync(cgFile, 'utf8').trim();
  check('fix: /proc/<pid>/cgroup of the release runner is under agents.slice', underSlice(scopedCg), scopedCg.replace(/\n/g, ' '));
  check('fix: it runs in its OWN release scope, not the server cgroup', /orchard-release-/.test(scopeLeaf(scopedCg) || ''), `leaf=${scopeLeaf(scopedCg)}`);
}

async function main() {
  const { sliceSystemdRunAvailable } = await import('../src/server/agent-slice.ts');
  if (!sliceSystemdRunAvailable()) { console.error('systemd-run --user unavailable — cannot run this proof'); process.exit(2); }
  try {
    await codexProof();
    await brokerProof();
    await brokerTimeoutProof();
    await survivalReapProof();
    await stopStallProof();
    await globGuardProof();
    await releaseRunnerProof();
  } finally {
    for (const u of startedUnits) { hardKill(u); stopUnit(u); }
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
  }
  console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'} — ${pass} passed, ${fail} failed`);
  if (fail) { console.log('failed:', failures.join('; ')); process.exit(1); }
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
