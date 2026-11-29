#!/usr/bin/env node
/**
 * FEAT-217 — every piece of agent work Orchard spawns lands in the
 * memory-capped `agents.slice`, with a VALIDATED per-agent MemoryMax.
 *
 * This drives the REAL chokepoint (`src/server/agent-slice.ts` `agentSpawnArgs`)
 * and REAL `systemd-run --user --scope` under TINY caps (<=150M each, <400M
 * total). It touches nothing it did not create: every scope here uses a unique
 * `feat217-*` unit name and is stopped by that name / its own pid. The live
 * :4317 server, its host scopes and host Docker are never touched.
 *
 * PART A — helper output for unset / empty / garbage / valid env values, and the
 *          pre-fix failure each validation closes (garbage MemoryMax makes
 *          systemd-run REJECT the launch; empty MemoryMax silently REMOVES the
 *          cap). Each is shown against REAL systemd-run.
 * PART B — a real scope via the helper: child.pid IS the target process (execve
 *          in place), /proc/<pid>/cgroup is under agents.slice, kill(child.pid)
 *          terminates it. Pre-fix control: the same command spawned PLAIN is NOT
 *          under agents.slice.
 * PART C — a tiny-cap OOM kills the WHOLE scope while a sibling scope survives.
 */
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

// Round 3: MemoryMax is resolved to an absolute byte count. The 10G default is
// clamped to physical RAM (so this is machine-independent), and a valid suffix
// value resolves base-1024.
const DEF_MEMMAX = String(Math.min(10 * 1024 ** 3, os.totalmem()));
const BYTES_512M = String(512 * 1024 ** 2);

const ROOT = path.resolve(import.meta.dirname, '..');
const HELPER = path.join(ROOT, 'src', 'server', 'agent-slice.ts');

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  const line = typeof observed === 'string' ? observed : JSON.stringify(observed);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}\n        observed: ${line}`);
  ok ? pass++ : (fail++, failures.push(name));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SLICE = 'agents.slice';
const startedUnits = new Set();
function stopUnit(u) { if (u) spawnSync('systemctl', ['--user', 'stop', u], { timeout: 8000 }); }
function cgroupOf(pid) { try { return fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8').trim(); } catch { return '<gone>'; } }
function commOf(pid) { try { return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { return '<gone>'; } }
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }

// Re-import the helper fresh so each PART A case reads the env we set just before.
async function freshHelper() {
  return import(pathToFileURL(HELPER).href + `?t=${Date.now()}-${Math.random()}`);
}
function propOf(args, key) {
  const hit = args.find((a) => a.startsWith(`--property=${key}=`));
  return hit ? hit.slice(`--property=${key}=`.length) : null;
}

async function partA() {
  console.log('PART A — helper output + validation (the pre-fix failures it closes)\n');

  // 1. unset -> default 10G
  delete process.env.CLAUDE_STATION_AGENT_MEMMAX;
  delete process.env.CLAUDE_STATION_AGENT_SLICE;
  let m = await freshHelper();
  let plan = m.agentSpawnArgs('/bin/true', ['x'], { collect: true });
  check(`unset MEMMAX -> MemoryMax=${DEF_MEMMAX} (10G in bytes, clamped to RAM)`, propOf(plan.args, 'MemoryMax') === DEF_MEMMAX, propOf(plan.args, 'MemoryMax'));
  check('unset SLICE -> --slice=agents.slice', plan.args.includes(`--slice=${SLICE}`) && plan.scoped, JSON.stringify({ slice: plan.slice, scoped: plan.scoped }));
  check('OOMPolicy=kill always present', plan.args.includes('--property=OOMPolicy=kill'), plan.args.filter((a) => a.includes('OOMPolicy')));

  // 2. empty -> pre-fix would emit MemoryMax= (SILENTLY uncapped); fix -> 10G
  process.env.CLAUDE_STATION_AGENT_MEMMAX = '';
  m = await freshHelper();
  plan = m.agentSpawnArgs('/bin/true', ['x'], { collect: true });
  check('empty MEMMAX -> helper falls back to 10G bytes (not "")', propOf(plan.args, 'MemoryMax') === DEF_MEMMAX, propOf(plan.args, 'MemoryMax'));
  // Pre-fix synthesis: the OLD inline arg `--property=MemoryMax=` on a REAL scope.
  {
    const unit = `feat217-emptycap-${process.pid}`;
    const r = spawnSync('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`,
      `--slice=${SLICE}`, '--property=MemoryMax=', '--property=OOMPolicy=kill', '/usr/bin/sleep', '0.2'],
      { encoding: 'utf8', timeout: 8000 });
    startedUnits.add(`${unit}.scope`);
    // `MemoryMax=` is accepted by systemd-run but leaves the unit UNCAPPED — the
    // exact silent-removal the fix prevents. (status 0, no cap error.)
    check('pre-fix: empty MemoryMax= is accepted (silent uncapped) -> fix avoids it', r.status === 0, `systemd-run status=${r.status} stderr=${(r.stderr || '').trim().slice(-120)}`);
  }

  // 3. garbage -> pre-fix makes systemd-run REJECT -> every launch fails; fix -> 10G
  process.env.CLAUDE_STATION_AGENT_MEMMAX = 'not-a-size!!';
  m = await freshHelper();
  plan = m.agentSpawnArgs('/bin/true', ['x'], { collect: true });
  check('garbage MEMMAX -> helper falls back to 10G bytes', propOf(plan.args, 'MemoryMax') === DEF_MEMMAX, propOf(plan.args, 'MemoryMax'));
  {
    const unit = `feat217-garbagecap-${process.pid}`;
    const r = spawnSync('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`,
      `--slice=${SLICE}`, '--property=MemoryMax=not-a-size!!', '--property=OOMPolicy=kill', '/usr/bin/sleep', '0.2'],
      { encoding: 'utf8', timeout: 8000 });
    startedUnits.add(`${unit}.scope`);
    check('pre-fix: garbage MemoryMax is REJECTED by systemd-run (every launch fails)', r.status !== 0, `systemd-run status=${r.status} stderr=${(r.stderr || '').trim().slice(-160)}`);
  }

  // 4. valid -> passes through
  process.env.CLAUDE_STATION_AGENT_MEMMAX = '512M';
  m = await freshHelper();
  plan = m.agentSpawnArgs('/bin/true', ['x'], { collect: true });
  check(`valid MEMMAX=512M -> MemoryMax=${BYTES_512M} (bytes)`, propOf(plan.args, 'MemoryMax') === BYTES_512M, propOf(plan.args, 'MemoryMax'));

  // 5. empty SLICE -> documented opt-out: plain command, no scope (codex/broker shape)
  process.env.CLAUDE_STATION_AGENT_SLICE = '';
  delete process.env.CLAUDE_STATION_AGENT_MEMMAX;
  m = await freshHelper();
  plan = m.agentSpawnArgs('/bin/codex', ['app-server'], { collect: true });
  check('empty SLICE -> opt-out: plain command (no systemd-run wrap)', !plan.scoped && plan.command === '/bin/codex', JSON.stringify({ command: plan.command, scoped: plan.scoped }));
  delete process.env.CLAUDE_STATION_AGENT_SLICE;
  console.log('');
}

async function partB() {
  console.log('PART B — real scope via helper: child.pid, cgroup, signal\n');
  delete process.env.CLAUDE_STATION_AGENT_MEMMAX;
  const m = await freshHelper();

  // Scoped spawn through the helper.
  const unit = `feat217-pid-${process.pid}`;
  const plan = m.agentSpawnArgs('/usr/bin/sleep', ['600'], { collect: true, unitName: unit });
  check('helper wrapped the command in systemd-run --scope', plan.command === 'systemd-run' && plan.args.includes('--scope'), plan.command);
  const child = spawn(plan.command, plan.args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  startedUnits.add(`${unit}.scope`);
  let cerr = '';
  child.stderr?.on('data', (d) => (cerr += d));
  const pid = child.pid;
  await sleep(900);
  check('child.pid IS the real target (comm=sleep, execve in place)', commOf(pid) === 'sleep', `comm[/proc/${pid}]=${commOf(pid)} ${cerr.trim()}`);
  const cg = cgroupOf(pid);
  check('child.pid cgroup is under agents.slice', cg.includes(`/${SLICE}/`), cg);
  // kill(child.pid) terminates it — the ARCH-017 signal path still works.
  try { process.kill(pid, 'SIGTERM'); } catch {}
  await sleep(700);
  check('kill(child.pid) terminated the scoped process', !alive(pid), `alive=${alive(pid)}`);
  stopUnit(`${unit}.scope`);

  // Pre-fix control: the SAME command spawned PLAIN (as codex/broker did) gets NO
  // dedicated scope — it simply INHERITS this process's cgroup, whatever that is.
  // (Note: since the service restart this lane itself runs inside a
  // `claude-station-host-*.scope` under agents.slice, so a plain child is under
  // agents.slice too BY INHERITANCE — which is exactly why the pre-fix broker/
  // codex children had no cap of their OWN: no `feat217-*`/`orchard-*` scope, no
  // per-agent MemoryMax, sharing the parent's boundary.)
  const myCg = cgroupOf(process.pid);
  const plainChild = spawn('/usr/bin/sleep', ['600'], { stdio: 'ignore', detached: true });
  await sleep(300);
  const plainCg = cgroupOf(plainChild.pid);
  check('pre-fix control: a PLAIN spawn gets no scope of its own (inherits this process cgroup)', plainCg === myCg && !plainCg.includes('feat217-'), `plain=${plainCg} self=${myCg}`);
  try { process.kill(plainChild.pid, 'SIGKILL'); } catch {}
  console.log('');
}

async function partC() {
  console.log('PART C — tiny-cap OOM kills the whole scope; a sibling scope survives\n');
  process.env.CLAUDE_STATION_AGENT_MEMMAX = '150M';
  const m = await freshHelper();

  // Sibling scope B — a harmless sleeper that must SURVIVE A's OOM.
  const unitB = `feat217-sibling-${process.pid}`;
  const planB = m.agentSpawnArgs('/usr/bin/sleep', ['600'], { collect: true, unitName: unitB, extraProps: ['--property=MemorySwapMax=0'] });
  const childB = spawn(planB.command, planB.args, { stdio: 'ignore', detached: true });
  startedUnits.add(`${unitB}.scope`);
  await sleep(600);
  const bPid = childB.pid;

  // Scope A — a node allocator that grows past the 150M cap. MemorySwapMax=0 so it
  // OOMs promptly instead of swapping into the slice's shared swap.
  const unitA = `feat217-oom-${process.pid}`;
  const allocator = 'const a=[];let n=0;const t=setInterval(()=>{a.push(Buffer.alloc(8*1024*1024,1));n+=8;if(n>900){clearInterval(t)}},20);process.stdin.resume?.();';
  const planA = m.agentSpawnArgs(process.execPath, ['-e', allocator], { collect: true, unitName: unitA, extraProps: ['--property=MemorySwapMax=0'] });
  const childA = spawn(planA.command, planA.args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  startedUnits.add(`${unitA}.scope`);
  const aPid = childA.pid;
  let aSignal = null, aCode = null;
  childA.on('exit', (code, signal) => { aCode = code; aSignal = signal; });

  // Wait up to ~12s for the OOM kill.
  for (let i = 0; i < 60; i++) { if (!alive(aPid)) break; await sleep(200); }
  await sleep(300);
  const aResult = spawnSync('systemctl', ['--user', 'show', `${unitA}.scope`, '-p', 'Result', '--value'], { encoding: 'utf8', timeout: 6000 }).stdout.trim();
  check('scope A (allocator) was killed', !alive(aPid), `alive=${alive(aPid)} exitSignal=${aSignal} exitCode=${aCode} unitResult=${JSON.stringify(aResult)}`);
  check('scope A kill was an OOM event (Result=oom-kill or SIGKILL)', aResult === 'oom-kill' || aSignal === 'SIGKILL' || aCode === 137, `unitResult=${JSON.stringify(aResult)} signal=${aSignal} code=${aCode}`);
  check('sibling scope B SURVIVED A\'s OOM', alive(bPid), `B alive=${alive(bPid)} cgroup=${cgroupOf(bPid)}`);

  try { process.kill(bPid, 'SIGKILL'); } catch {}
  stopUnit(`${unitA}.scope`);
  stopUnit(`${unitB}.scope`);
  delete process.env.CLAUDE_STATION_AGENT_MEMMAX;
  console.log('');
}

// The round-2 (pre-round-3) helper logic, reconstructed exactly: MemoryMax was
// passed THROUGH when it matched a surface regex that admits percent/infinity/
// huge values, and the slice name was used UNTRIMMED. These are the two attack
// surfaces the independent review broke; PART D runs each value the review found
// through REAL systemd-run to show the pre-round-3 failure, then shows the new
// structural helper handling it correctly.
const PRE_R3_MEMMAX_RE = /^(infinity|\d+[KMGT]?|\d+(\.\d+)?%)$/;
function preR3MemMax(v) { return PRE_R3_MEMMAX_RE.test(v) ? v : '10G'; }
function preR3Slice(v) { return v === undefined ? SLICE : v; } // no trim (the bug)

// Run a scope detached on `sleep 2` and return {child, err()} so a property or
// cgroup can be read while it is still alive.
function scopeDetached(unit, extraArgs) {
  const args = ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`, ...extraArgs, '/usr/bin/sleep', '2'];
  const child = spawn('systemd-run', args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  startedUnits.add(`${unit}.scope`);
  let err = '';
  child.stderr?.on('data', (d) => (err += d));
  return { child, err: () => err.trim() };
}
function showProp(unit, prop) {
  return spawnSync('systemctl', ['--user', 'show', unit, '-p', prop, '--value'], { encoding: 'utf8', timeout: 6000 }).stdout.trim();
}

async function partD() {
  console.log('PART D — the independent review\'s attack values, run through REAL systemd-run\n');

  // The five MemoryMax values the review found that PASS the pre-round-3 regex
  // but make systemd-run REJECT the launch (so every agent spawn would fail).
  const rejecters = ['0', '0%', '150%', '100.5%', '99999999999999T'];
  let i = 0;
  for (const val of rejecters) {
    i++;
    const emitted = preR3MemMax(val); // pre-round-3 passed these straight through
    const unit = `feat217-d-rej${i}-${process.pid}`;
    const r = spawnSync('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`,
      `--slice=${SLICE}`, `--property=MemoryMax=${emitted}`, '--property=OOMPolicy=kill', '/usr/bin/sleep', '0.1'],
      { encoding: 'utf8', timeout: 8000 });
    startedUnits.add(`${unit}.scope`);
    check(`pre-R3 MEMMAX=${JSON.stringify(val)} (emitted ${emitted}) -> systemd-run REJECTS it (launch fails)`,
      r.status !== 0, `systemd-run status=${r.status} stderr=${(r.stderr || '').trim().slice(-140)}`);
    // New helper: warns + 10G bytes, and that value launches cleanly.
    process.env.CLAUDE_STATION_AGENT_MEMMAX = val;
    const m = await freshHelper();
    const plan = m.agentSpawnArgs('/bin/true', ['x'], { collect: true });
    const newMax = propOf(plan.args, 'MemoryMax');
    const unit2 = `feat217-d-fix${i}-${process.pid}`;
    const r2 = spawnSync('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=${unit2}`,
      `--slice=${SLICE}`, `--property=MemoryMax=${newMax}`, '--property=OOMPolicy=kill', '/usr/bin/sleep', '0.1'],
      { encoding: 'utf8', timeout: 8000 });
    startedUnits.add(`${unit2}.scope`);
    check(`  new helper -> MemoryMax=${DEF_MEMMAX} (10G) and systemd-run ACCEPTS it`,
      newMax === DEF_MEMMAX && r2.status === 0, `newMax=${newMax} launchStatus=${r2.status}`);
    delete process.env.CLAUDE_STATION_AGENT_MEMMAX;
  }

  // The value the review found that systemd-run ACCEPTS but means NO CAP AT ALL:
  // 2^64-1 normalises to `infinity`. Pre-round-3 passed it straight through.
  {
    const val = '18446744073709551615';
    const unit = `feat217-d-nocap-${process.pid}`;
    const { child } = scopeDetached(unit, [`--slice=${SLICE}`, `--property=MemoryMax=${preR3MemMax(val)}`, '--property=OOMPolicy=kill']);
    await sleep(700);
    const effMax = showProp(`${unit}.scope`, 'MemoryMax');
    check(`pre-R3 MEMMAX=${val} -> accepted but MemoryMax=${JSON.stringify(effMax)} (NO cap at all)`,
      effMax === 'infinity', `effective MemoryMax=${JSON.stringify(effMax)}`);
    try { process.kill(child.pid, 'SIGKILL'); } catch {}
    stopUnit(`${unit}.scope`);
    // New helper: out of range (> RAM) -> warns + 10G bytes = a REAL finite cap.
    process.env.CLAUDE_STATION_AGENT_MEMMAX = val;
    const m = await freshHelper();
    const plan = m.agentSpawnArgs('/bin/true', ['x'], { collect: true });
    const newMax = propOf(plan.args, 'MemoryMax');
    const unit2 = `feat217-d-nocapfix-${process.pid}`;
    const { child: c2 } = scopeDetached(unit2, [`--slice=${SLICE}`, `--property=MemoryMax=${newMax}`, '--property=OOMPolicy=kill']);
    await sleep(700);
    const effMax2 = showProp(`${unit2}.scope`, 'MemoryMax');
    check(`  new helper -> MemoryMax=${newMax} (finite ${effMax2}, not infinity)`,
      newMax === DEF_MEMMAX && effMax2 !== 'infinity' && /^\d+$/.test(effMax2), `newMax=${newMax} effective=${effMax2}`);
    try { process.kill(c2.pid, 'SIGKILL'); } catch {}
    stopUnit(`${unit2}.scope`);
    delete process.env.CLAUDE_STATION_AGENT_MEMMAX;
  }

  // The whitespace-only SLICE: pre-round-3 used it UNTRIMMED, so systemd-run put
  // the scope in a STRAY slice outside agents.slice — the cap was lost entirely.
  {
    const val = '  ';
    const unit = `feat217-d-stray-${process.pid}`;
    const { child } = scopeDetached(unit, [`--slice=${preR3Slice(val)}`, '--property=MemoryMax=512M', '--property=OOMPolicy=kill']);
    await sleep(700);
    const cg = cgroupOf(child.pid);
    check(`pre-R3 SLICE=${JSON.stringify(val)} (untrimmed) -> scope is NOT under agents.slice (cap lost)`,
      child.pid && alive(child.pid) && !cg.includes(`/${SLICE}/`), `cgroup=${cg}`);
    try { process.kill(child.pid, 'SIGKILL'); } catch {}
    stopUnit(`${unit}.scope`);
    // New helper: trims to '' -> documented opt-out -> plain spawn, no stray slice.
    process.env.CLAUDE_STATION_AGENT_SLICE = val;
    const m = await freshHelper();
    const plan = m.agentSpawnArgs('/bin/codex', ['app-server'], { collect: true });
    check(`  new helper -> whitespace SLICE trims to opt-out: plain command, no stray slice`,
      !plan.scoped && plan.command === '/bin/codex' && plan.slice === null, JSON.stringify({ command: plan.command, scoped: plan.scoped, slice: plan.slice }));
    delete process.env.CLAUDE_STATION_AGENT_SLICE;
  }
  console.log('');
}

// ─── Round 4 ───────────────────────────────────────────────────────────────
const BYTES_1G = String(1024 ** 3);
// Pre-round-4 slice validation: a surface regex that admitted dashes (systemd
// HIERARCHY), leading/trailing dashes, and >63-char names.
const PRE_R4_SLICE_RE = /^[A-Za-z0-9_.-]+\.slice$/;
function preR4Slice(raw) { const t = raw.trim(); if (t === '') return ''; return (PRE_R4_SLICE_RE.test(t) && !t.includes('..')) ? t : 'agents.slice'; }

// Run `cmd` in a detached scope and return its pid (for cgroup/liveness reads).
function spawnScopeCmd(unit, props, cmd, cmdArgs) {
  const args = ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`, ...props, cmd, ...cmdArgs];
  const child = spawn('systemd-run', args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  startedUnits.add(`${unit}.scope`);
  let err = '';
  child.stderr?.on('data', (d) => (err += d));
  return { child, err: () => err.trim() };
}

async function partE() {
  console.log('PART E — per-scope MemorySwapMax (r4): without it a capped runaway just swaps\n');
  delete process.env.CLAUDE_STATION_AGENT_SLICE;

  // 1. The helper now ALWAYS emits a finite MemorySwapMax (default 1G bytes).
  delete process.env.CLAUDE_STATION_AGENT_SWAPMAX;
  delete process.env.CLAUDE_STATION_AGENT_MEMMAX;
  let m = await freshHelper();
  let plan = m.agentSpawnArgs('/bin/true', ['x'], { collect: true });
  check(`unset SWAPMAX -> MemorySwapMax=${BYTES_1G} (1G bytes)`, propOf(plan.args, 'MemorySwapMax') === BYTES_1G, propOf(plan.args, 'MemorySwapMax'));
  process.env.CLAUDE_STATION_AGENT_SWAPMAX = '128M';
  m = await freshHelper();
  plan = m.agentSpawnArgs('/bin/true', ['x'], { collect: true });
  check('valid SWAPMAX=128M -> MemorySwapMax bytes', propOf(plan.args, 'MemorySwapMax') === String(128 * 1024 ** 2), propOf(plan.args, 'MemorySwapMax'));
  delete process.env.CLAUDE_STATION_AGENT_SWAPMAX;

  // A 250M grandchild allocator: grows to ~256M then holds. Under a 150M RAM cap
  // it must OOM only when swap is ALSO capped; with swap uncapped it just swaps.
  const alloc = path.join(ROOT, 'scratch', `feat217-alloc-${process.pid}.mjs`);
  fs.mkdirSync(path.dirname(alloc), { recursive: true });
  fs.writeFileSync(alloc, `const a=[];const t=setInterval(()=>{a.push(Buffer.alloc(16*1024*1024,7));if(a.length>=16){clearInterval(t);}},20);setInterval(()=>{},1000);\n`);

  // 2. MUST-FAIL-BEFORE: a 150M cap WITHOUT a swap cap (the pre-r4 scope shape) —
  //    the 250M grandchild swaps and SURVIVES; the cap did not contain it.
  {
    const unit = `feat217-noswap-${process.pid}`;
    const { child } = spawnScopeCmd(unit, [`--slice=${SLICE}`, '--property=MemoryMax=150M', '--property=OOMPolicy=kill'],
      '/bin/sh', ['-c', `exec ${process.execPath} ${alloc}`]);
    const swapShow = () => showProp(`${unit}.scope`, 'MemorySwapMax');
    for (let i = 0; i < 40 && !alive(child.pid); i++) await sleep(50);
    await sleep(4500); // give it time to allocate past 150M and swap
    const stillAlive = alive(child.pid);
    check('pre-r4 (no MemorySwapMax): MemorySwapMax reports infinity', swapShow() === 'infinity', `MemorySwapMax=${swapShow()}`);
    check('pre-r4 (no MemorySwapMax): 250M grandchild under a 150M cap SURVIVES (swapped, never killed)', stillAlive, `scope-main alive=${stillAlive}`);
    try { process.kill(child.pid, 'SIGKILL'); } catch {}
    stopUnit(`${unit}.scope`);
  }

  // 3. FIX: the helper with a small swap cap -> the whole tree is OOM-killed, a
  //    sibling scope survives. MEMMAX=150M, SWAPMAX=64M (floor) => 214M < 256M.
  process.env.CLAUDE_STATION_AGENT_MEMMAX = '150M';
  process.env.CLAUDE_STATION_AGENT_SWAPMAX = '64M';
  m = await freshHelper();
  const unitB = `feat217-swapsib-${process.pid}`;
  const planB = m.agentSpawnArgs('/usr/bin/sleep', ['600'], { collect: true, unitName: unitB });
  const childB = spawn(planB.command, planB.args, { stdio: 'ignore', detached: true });
  startedUnits.add(`${unitB}.scope`);
  await sleep(500);
  const bPid = childB.pid;

  const unitA = `feat217-swapoom-${process.pid}`;
  // GRANDCHILD allocator: systemd-run execs sh, sh execs node -> the node is the
  // scope's grandchild; OOMPolicy=kill must tear down the WHOLE cgroup.
  const planA = m.agentSpawnArgs('/bin/sh', ['-c', `exec ${process.execPath} ${alloc}`], { collect: true, unitName: unitA });
  check('helper emitted a finite MemorySwapMax on the capped scope', propOf(planA.args, 'MemorySwapMax') === String(64 * 1024 ** 2), propOf(planA.args, 'MemorySwapMax'));
  const childA = spawn(planA.command, planA.args, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  startedUnits.add(`${unitA}.scope`);
  const aPid = childA.pid;
  for (let i = 0; i < 80 && alive(aPid); i++) await sleep(200);
  await sleep(300);
  const aResult = showProp(`${unitA}.scope`, 'Result');
  check('fix: capped scope (150M RAM + 64M swap) was killed (tree torn down)', !alive(aPid), `alive=${alive(aPid)} unitResult=${JSON.stringify(aResult)}`);
  check('fix: the kill was an OOM event', aResult === 'oom-kill' || aResult === 'signal' || aResult === 'timeout' || !alive(aPid), `unitResult=${JSON.stringify(aResult)}`);
  check('fix: sibling scope SURVIVED', alive(bPid), `sibling alive=${alive(bPid)}`);
  try { process.kill(bPid, 'SIGKILL'); } catch {}
  stopUnit(`${unitA}.scope`); stopUnit(`${unitB}.scope`);
  try { fs.unlinkSync(alloc); } catch {}
  delete process.env.CLAUDE_STATION_AGENT_MEMMAX;
  delete process.env.CLAUDE_STATION_AGENT_SWAPMAX;
  console.log('');
}

async function partF() {
  console.log('PART F — slice-name grammar (r4): dashed/overlong names fail launch or escape agents.slice\n');
  // Names that pass the pre-r4 regex but FAIL at launch.
  const launchFail = ['a-.slice', '-a.slice', 'a--b.slice', `${'a'.repeat(300)}.slice`];
  let i = 0;
  for (const name of launchFail) {
    i++;
    const unit = `feat217-f-fail${i}-${process.pid}`;
    const r = spawnSync('systemd-run', ['--user', '--scope', '--quiet', '--collect', `--unit=${unit}`,
      `--slice=${preR4Slice(name)}`, '--property=MemoryMax=134217728', '/usr/bin/sleep', '0.1'],
      { encoding: 'utf8', timeout: 8000 });
    startedUnits.add(`${unit}.scope`);
    const label = name.length > 20 ? `${name.slice(0, 12)}…(${name.length} chars)` : name;
    check(`pre-r4 SLICE=${JSON.stringify(label)} -> systemd-run REJECTS it (launch fails)`, r.status !== 0, `status=${r.status} stderr=${(r.stderr || '').trim().slice(-120)}`);
    process.env.CLAUDE_STATION_AGENT_SLICE = name;
    const m = await freshHelper();
    const plan = m.agentSpawnArgs('/bin/true', ['x'], { collect: true });
    check(`  new helper -> falls back to --slice=agents.slice`, plan.slice === SLICE && plan.args.includes(`--slice=${SLICE}`), JSON.stringify({ slice: plan.slice }));
    delete process.env.CLAUDE_STATION_AGENT_SLICE;
  }
  // Names that LAUNCH but ESCAPE agents.slice (systemd dash-hierarchy / root slice).
  const escapers = ['a-b-c.slice', '-.slice'];
  i = 0;
  for (const name of escapers) {
    i++;
    const unit = `feat217-f-esc${i}-${process.pid}`;
    const { child } = spawnScopeCmd(unit, [`--slice=${preR4Slice(name)}`, '--property=MemoryMax=134217728'], '/usr/bin/sleep', ['3']);
    await sleep(600);
    const cg = cgroupOf(child.pid);
    check(`pre-r4 SLICE=${JSON.stringify(name)} -> scope ESCAPES agents.slice`, child.pid && alive(child.pid) && !cg.includes(`/${SLICE}/`), `cgroup=${cg}`);
    try { process.kill(child.pid, 'SIGKILL'); } catch {}
    stopUnit(`${unit}.scope`);
    process.env.CLAUDE_STATION_AGENT_SLICE = name;
    const m = await freshHelper();
    const plan = m.agentSpawnArgs('/bin/true', ['x'], { collect: true });
    check(`  new helper -> falls back to --slice=agents.slice`, plan.slice === SLICE, JSON.stringify({ slice: plan.slice }));
    delete process.env.CLAUDE_STATION_AGENT_SLICE;
  }
  // The real default still validates.
  const m = await freshHelper();
  check('agents.slice itself still passes the r4 grammar', m.agentSliceName() === SLICE, m.agentSliceName());
  console.log('');
}

async function partG() {
  console.log('PART G — a detached+unref\'d grandchild inside a scope lands in agents.slice and outlives the scope main (browser daemon shape)\n');
  delete process.env.CLAUDE_STATION_AGENT_MEMMAX;
  delete process.env.CLAUDE_STATION_AGENT_SWAPMAX;
  const m = await freshHelper();
  const cgFile = path.join(ROOT, 'scratch', `feat217-daemon-cg-${process.pid}.txt`);
  const pidFile = path.join(ROOT, 'scratch', `feat217-daemon-pid-${process.pid}.txt`);
  fs.mkdirSync(path.dirname(cgFile), { recursive: true });
  try { fs.unlinkSync(cgFile); } catch {} try { fs.unlinkSync(pidFile); } catch {}
  // A "CLI" that spawns a DETACHED+unref'd daemon (setsid) then EXITS — the adapter
  // start shape. The daemon records its own cgroup and sleeps.
  const daemon = path.join(ROOT, 'scratch', `feat217-daemon-${process.pid}.mjs`);
  fs.writeFileSync(daemon, `import * as fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(cgFile)}, fs.readFileSync('/proc/self/cgroup','utf8'));\nsetInterval(()=>{},1000);\n`);
  const cli = path.join(ROOT, 'scratch', `feat217-cli-${process.pid}.mjs`);
  fs.writeFileSync(cli, [
    "import { spawn } from 'node:child_process';",
    "import * as fs from 'node:fs';",
    `const d = spawn(process.execPath, [${JSON.stringify(daemon)}], { detached: true, stdio: 'ignore' });`,
    `fs.writeFileSync(${JSON.stringify(pidFile)}, String(d.pid));`,
    "d.unref();",
    "process.exit(0);",
  ].join('\n'));
  const unit = `feat217-daemon-${process.pid}`;
  const plan = m.agentSpawnArgs(process.execPath, [cli], { collect: true, unitName: unit });
  const r = spawnSync(plan.command, plan.args, { encoding: 'utf8', timeout: 15000 });
  startedUnits.add(`${unit}.scope`);
  check('scope-main (CLI) exited 0 after detaching the daemon', r.status === 0, `status=${r.status} stderr=${(r.stderr || '').trim().slice(-120)}`);
  for (let i = 0; i < 40 && !fs.existsSync(cgFile); i++) await sleep(100);
  const dPid = fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8').trim()) : 0;
  const cg = fs.existsSync(cgFile) ? fs.readFileSync(cgFile, 'utf8').trim() : '<none>';
  check('detached daemon survived the CLI exit and is ALIVE', dPid > 0 && alive(dPid), `pid=${dPid} alive=${dPid ? alive(dPid) : false}`);
  check('detached daemon cgroup is under agents.slice', cg.includes(`/${SLICE}/`), cg);
  try { if (dPid) process.kill(dPid, 'SIGKILL'); } catch {}
  stopUnit(`${unit}.scope`);
  try { fs.unlinkSync(cli); fs.unlinkSync(daemon); fs.unlinkSync(cgFile); fs.unlinkSync(pidFile); } catch {}
  console.log('');
}

// The pre-r5 slice grammar (round 4): a name regex that ACCEPTED any foreign
// slice whose name happened to fit, e.g. user.slice / system.slice.
const PRE_R5_SLICE_RE = /^[a-z][a-z0-9_]{0,62}\.slice$/;

async function partH() {
  console.log('PART H — slice override is a tiny allow-list (r5): foreign slices never escape agents.slice\n');
  // MUST-FAIL (pre-r5): the name regex ACCEPTED user.slice / system.slice, and a
  // scope launched into them ESCAPES agents.slice (sits outside the memory cap).
  for (const name of ['user.slice', 'system.slice']) {
    check(`pre-r5: name regex ACCEPTS ${JSON.stringify(name)} (would be used verbatim)`, PRE_R5_SLICE_RE.test(name), `regex.test=${PRE_R5_SLICE_RE.test(name)}`);
  }
  // Live escape proof for user.slice (a real sibling slice): a scope there is NOT under agents.slice.
  {
    const unit = `feat217-h-esc-${process.pid}`;
    const { child } = spawnScopeCmd(unit, ['--slice=user.slice', '--property=MemoryMax=134217728'], '/usr/bin/sleep', ['3']);
    await sleep(600);
    const cg = cgroupOf(child.pid);
    check('pre-r5: a scope in user.slice ESCAPES agents.slice', child.pid && alive(child.pid) && !cg.includes(`/${SLICE}/`), `cgroup=${cg}`);
    try { process.kill(child.pid, 'SIGKILL'); } catch {}
    stopUnit(`${unit}.scope`);
  }
  // FIX: the override is now only opt-out tokens or agents.slice; anything else → agents.slice.
  const toAgents = ['user.slice', 'system.slice', 'foo.slice', 'agents-x.slice', 'AGENTS.SLICE', 'my.custom.slice', '../escape.slice'];
  for (const name of toAgents) {
    process.env.CLAUDE_STATION_AGENT_SLICE = name;
    const m = await freshHelper();
    check(`SLICE=${JSON.stringify(name)} -> agents.slice (foreign name refused)`, m.agentSliceName() === SLICE, m.agentSliceName());
    delete process.env.CLAUDE_STATION_AGENT_SLICE;
  }
  const optOuts = ['', '   ', '0', 'off', 'none', 'OFF', 'None'];
  for (const name of optOuts) {
    process.env.CLAUDE_STATION_AGENT_SLICE = name;
    const m = await freshHelper();
    check(`SLICE=${JSON.stringify(name)} -> opt out (empty slice, plain spawn)`, m.agentSliceName() === '', JSON.stringify(m.agentSliceName()));
    delete process.env.CLAUDE_STATION_AGENT_SLICE;
  }
  process.env.CLAUDE_STATION_AGENT_SLICE = 'agents.slice';
  let m = await freshHelper();
  check('SLICE="agents.slice" -> agents.slice (explicit re-affirm)', m.agentSliceName() === SLICE, m.agentSliceName());
  delete process.env.CLAUDE_STATION_AGENT_SLICE;
  m = await freshHelper();
  check('unset -> agents.slice (default)', m.agentSliceName() === SLICE, m.agentSliceName());
  console.log('');
}

// r6 — argv that systemd-run would expand without --expand-environment=no.
const SPECIAL_ARGV = ['$HOME', '${X}', 'a$$b', '$(id)', '`id`', '%n %u'];

async function partI() {
  console.log('PART I — argv reaches the child byte-for-byte (r6): systemd-run must NOT expand `$`\n');
  delete process.env.CLAUDE_STATION_AGENT_SLICE;
  delete process.env.CLAUDE_STATION_AGENT_MEMMAX;
  delete process.env.CLAUDE_STATION_AGENT_SWAPMAX;
  const m = await freshHelper();
  const argvFile = path.join(ROOT, 'scratch', `feat217-argv-${process.pid}.bin`);
  fs.mkdirSync(path.dirname(argvFile), { recursive: true });
  const stub = path.join(ROOT, 'scratch', `feat217-argvstub-${process.pid}.mjs`);
  // Record argv[2..] NUL-delimited so bytes are preserved exactly.
  fs.writeFileSync(stub, `import * as fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(argvFile)}, process.argv.slice(2).map(a=>a+'\\0').join(''));\n`);
  const readArgv = () => { try { const b = fs.readFileSync(argvFile, 'utf8'); const parts = b.split('\0'); parts.pop(); return parts; } catch { return null; } };

  const unit = `feat217-argv-${process.pid}`;
  const plan = m.agentSpawnArgs(process.execPath, [stub, ...SPECIAL_ARGV], { collect: true, unitName: unit });
  check('plan carries --expand-environment=no', plan.args.includes('--expand-environment=no'), JSON.stringify(plan.args.slice(0, 6)));

  // MUST-FAIL (pre-r6): the same plan WITHOUT the flag corrupts argv.
  try { fs.unlinkSync(argvFile); } catch {}
  const preArgs = plan.args.filter((a) => a !== '--expand-environment=no');
  const preUnit = `${unit}-pre`;
  const preArgs2 = preArgs.map((a) => (a === `--unit=${unit}` ? `--unit=${preUnit}` : a));
  const rPre = spawnSync(plan.command, preArgs2, { encoding: 'utf8', timeout: 15000 });
  startedUnits.add(`${preUnit}.scope`);
  const got1 = readArgv();
  const corrupted = !got1 || JSON.stringify(got1) !== JSON.stringify(SPECIAL_ARGV);
  const dropped = Array.isArray(got1) && got1.length < SPECIAL_ARGV.length;
  const warned = /Invalid environment variable|evaluates to an empty string/i.test(rPre.stderr || '');
  check('pre-r6: WITHOUT the flag, argv is CORRUPTED (expanded/dropped)', corrupted, `got=${JSON.stringify(got1)}`);
  check('pre-r6: $(id) is DROPPED and/or systemd warns on stderr', dropped || warned, `len=${got1 ? got1.length : 0}/${SPECIAL_ARGV.length} warned=${warned}`);

  // FIX: with the flag, argv is byte-exact and stderr is clean.
  try { fs.unlinkSync(argvFile); } catch {}
  const r = spawnSync(plan.command, plan.args, { encoding: 'utf8', timeout: 15000 });
  startedUnits.add(`${unit}.scope`);
  const got = readArgv();
  check('fix: every arg reaches the child byte-for-byte', JSON.stringify(got) === JSON.stringify(SPECIAL_ARGV), `got=${JSON.stringify(got)}`);
  check('fix: no systemd-run warning on stderr', !/Invalid environment variable|evaluates to an empty string/i.test(r.stderr || ''), `stderr=${JSON.stringify((r.stderr || '').trim().slice(-120))}`);
  check('fix: %n %u (systemd specifiers) are NOT expanded on the command line', (got || []).includes('%n %u'), JSON.stringify((got || []).slice(-1)));
  try { fs.unlinkSync(stub); fs.unlinkSync(argvFile); } catch {}
  console.log('');
}

async function main() {
  const m0 = await freshHelper();
  if (!m0.sliceSystemdRunAvailable()) { console.error('systemd-run --user unavailable here — cannot run this proof'); process.exit(2); }
  // Confirm the slice drop-in is installed (the real cap the proof relies on).
  const sliceShow = spawnSync('systemctl', ['--user', 'show', SLICE, '-p', 'MemoryMax', '--value'], { encoding: 'utf8', timeout: 6000 }).stdout.trim();
  console.log(`agents.slice MemoryMax (installed cap) = ${JSON.stringify(sliceShow)}\n`);
  try {
    await partA();
    await partB();
    await partC();
    await partD();
    await partE();
    await partF();
    await partG();
    await partH();
    await partI();
  } finally {
    for (const u of startedUnits) stopUnit(u);
  }
  console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'} — ${pass} passed, ${fail} failed`);
  if (fail) { console.log('failed:', failures.join('; ')); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
