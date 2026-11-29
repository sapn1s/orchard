#!/usr/bin/env node
// FEAT-217 item 5 (r4) + r5 — the ~/.bashrc __claude_capped wrapper must only use
// systemd-run when the user manager actually ANSWERS, fall back to plain claude
// otherwise, pass args/stdin/exit-code through, and never retry claude on a
// non-zero exit.
//
// r5 defect 4: a bus SOCKET can exist yet be STALE (nothing listening). The r4
// guard `[[ -S "$XDG_RUNTIME_DIR/bus" ]]` passes on a stale socket, so systemd-run
// still runs, fails, and claude never runs. The fix probes the bus for real
// (`systemctl --user show-environment`).
//
// Safety: the real `claude` is NEVER started here except with --version. Every
// case puts a stand-in `claude` FIRST on PATH, so the function resolves to the
// stub, not the real CLI. systemd-run is likewise a stub so nothing is actually
// scoped/launched on the live bus.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'feat217-bashrc-'));
const BASHRC = path.join(os.homedir(), '.bashrc');
let pass = 0, fail = 0;
function check(name, cond, observed) {
  if (cond) { pass++; console.log(`  PASS  ${name}\n        observed: ${observed}`); }
  else { fail++; console.log(`  FAIL  ${name}\n        observed: ${observed}`); }
}

// Extract just the __claude_capped function from the real ~/.bashrc so we test
// the SHIPPED code, not a copy.
const rc = fs.readFileSync(BASHRC, 'utf8');
const m = rc.match(/__claude_capped\(\)\s*\{[\s\S]*?\n\}/);
if (!m) { console.error('could not find __claude_capped() in ~/.bashrc'); process.exit(2); }
const fnSrc = m[0];

const binDir = path.join(TMP, 'bin');
fs.mkdirSync(binDir);
const marker = path.join(TMP, 'claude-ran.txt');
const stdinMarker = path.join(TMP, 'claude-stdin.txt');
// Stand-in `claude`: records its args + piped stdin, exits CLAUDE_STUB_EXIT.
const stubClaude = `#!/usr/bin/env bash
# stand-in claude — NEVER the real CLI
if [[ "$1" == "--version" ]]; then echo "stub-claude 0.0.0"; exit 0; fi
echo "stub-claude invoked: $*" >> ${JSON.stringify(marker)}
cat >> ${JSON.stringify(stdinMarker)} 2>/dev/null
exit \${CLAUDE_STUB_EXIT:-0}
`;
fs.writeFileSync(path.join(binDir, 'claude'), stubClaude, { mode: 0o755 });
// Stub systemd-run: records if it ran; exits 1 to mimic a launch that fails
// because the bus is not really reachable.
const sdMarker = path.join(TMP, 'systemd-run-ran.txt');
fs.writeFileSync(path.join(binDir, 'systemd-run'), `#!/usr/bin/env bash
echo "systemd-run invoked: $*" >> ${JSON.stringify(sdMarker)}
exit 1
`, { mode: 0o755 });

// Run a given function body as the wrapper. Returns what the stubs observed.
function run(body, { env = {}, args = ['--help'], input = undefined, stubExit = 0 } = {}) {
  try { fs.rmSync(marker, { force: true }); } catch {}
  try { fs.rmSync(sdMarker, { force: true }); } catch {}
  try { fs.rmSync(stdinMarker, { force: true }); } catch {}
  const argStr = args.map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(' ');
  const script = `${body}\n__claude_capped ${argStr} >/dev/null 2>&1; echo "RC=$?"`;
  // DBUS_SESSION_BUS_ADDRESS is unset so `systemctl --user` cannot reach the real
  // manager via a leaked address — the fake XDG_RUNTIME_DIR must be the only path.
  const childEnv = { ...process.env, CLAUDE_STUB_EXIT: String(stubExit), ...env, PATH: `${binDir}:${process.env.PATH}` };
  delete childEnv.DBUS_SESSION_BUS_ADDRESS;
  let out = '';
  try { out = execFileSync('bash', ['-c', script], { encoding: 'utf8', input, env: childEnv }); }
  catch (e) { out = (e.stdout || '') + (e.stderr || ''); }
  const claudeRuns = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  const claudeArgs = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : '';
  const stdinSeen = fs.existsSync(stdinMarker) ? fs.readFileSync(stdinMarker, 'utf8') : '';
  const sdRan = fs.existsSync(sdMarker);
  const rcMatch = (out.match(/RC=(\d+)/) || [])[1];
  return { out, claudeRuns, claudeArgs, stdinSeen, sdRan, rc: rcMatch };
}

// The pre-r5 body: the r4 `[[ -S bus ]]` guard in place of the real probe. r6
// wrapped the probe in a `timeout 2 … ; fi; } >/dev/null 2>&1` group, so replace
// that whole group (not the bare command) to reconstruct the pre-r5 behaviour.
const preR5Body = fnSrc.replace(
  /\{ if command -v timeout >\/dev\/null 2>&1; then timeout 2 systemctl --user show-environment; else systemctl --user show-environment; fi; \} >\/dev\/null 2>&1/,
  '[[ -S "$XDG_RUNTIME_DIR/bus" ]]',
);
if (preR5Body === fnSrc) { console.error('pre-r5 reconstruction did not match the shipped probe — update the regex'); process.exit(2); }

console.log('BASHRC — __claude_capped probes the bus for real and falls back to plain claude (r5)\n');

// A fake XDG_RUNTIME_DIR holding a STALE socket: the `bus` file exists (so the
// r4 `-S` guard passes) but nothing listens, so the real probe must fail.
const staleDir = path.join(TMP, 'xdg-stale');
fs.mkdirSync(staleDir);
let staleSocketMade = false;
try {
  execFileSync('python3', ['-I', '-c', 'import socket,sys; s=socket.socket(socket.AF_UNIX); s.bind(sys.argv[1])', path.join(staleDir, 'bus')]);
  staleSocketMade = fs.statSync(path.join(staleDir, 'bus')).isSocket();
} catch (e) { console.log(`  (could not create AF_UNIX socket: ${e.message})`); }
check('setup: a stale bus socket file exists (so the r4 -S guard would pass)', staleSocketMade, `isSocket=${staleSocketMade}`);

// MUST-FAIL (pre-r5): with the -S guard, the stale socket passes the guard →
// systemd-run runs (exit 1) → claude never runs. The bug.
const pre = run(preR5Body, { env: { XDG_RUNTIME_DIR: staleDir } });
check('pre-r5: stale socket passed the -S guard → systemd-run ran, claude NEVER ran (the bug)',
  pre.sdRan && pre.claudeRuns === 0 && pre.rc === '1',
  `systemd-run ran=${pre.sdRan} claude runs=${pre.claudeRuns} RC=${pre.rc}`);

// FIX (shipped): the real probe fails on the stale socket → fall to plain claude.
const c1 = run(fnSrc, { env: { XDG_RUNTIME_DIR: staleDir } });
check('fix: stale socket → systemd-run is NOT used', !c1.sdRan, `systemd-run ran=${c1.sdRan}`);
check('fix: stale socket → plain claude runs exactly once', c1.claudeRuns === 1, `claude runs=${c1.claudeRuns}`);
check('fix: stale socket → wrapper exits 0 (claude succeeded)', c1.rc === '0', `RC=${c1.rc}`);

// FIX: args + piped stdin + a non-zero exit code all pass through the plain path,
// and claude is NOT retried after it exits non-zero.
const c2 = run(fnSrc, { env: { XDG_RUNTIME_DIR: staleDir }, args: ['--model', 'opus', 'hello world'], input: 'piped-stdin-xyz\n', stubExit: 42 });
check('fix: args reach claude verbatim', /--model opus hello world/.test(c2.claudeArgs), c2.claudeArgs);
check('fix: piped stdin reaches claude', c2.stdinSeen.includes('piped-stdin-xyz'), JSON.stringify(c2.stdinSeen.trim()));
check('fix: claude exit code 42 surfaces (not masked/retried)', c2.rc === '42', `RC=${c2.rc}`);
check('fix: claude ran exactly once (no retry on non-zero exit)', c2.claudeRuns === 1, `claude runs=${c2.claudeRuns}`);

// empty XDG_RUNTIME_DIR → fallback (the `-n` guard short-circuits before the probe).
const c3 = run(fnSrc, { env: { XDG_RUNTIME_DIR: '' } });
check('empty XDG_RUNTIME_DIR: systemd-run NOT used, claude runs once', !c3.sdRan && c3.claudeRuns === 1, `sdRan=${c3.sdRan} runs=${c3.claudeRuns}`);

// REAL bus present (this session's own XDG_RUNTIME_DIR): the probe SUCCEEDS →
// the wrapper uses systemd-run (our stub exits 1) and does NOT retry claude.
// Keep DBUS address + real XDG so the probe can reach the live manager.
{
  const realEnv = { XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR };
  // run() strips DBUS_SESSION_BUS_ADDRESS, but systemctl --user reaches the
  // manager via $XDG_RUNTIME_DIR/systemd/private, so the real probe still works.
  const c4 = run(fnSrc, { env: realEnv });
  check('real bus: systemd-run IS used (probe succeeded)', c4.sdRan, `systemd-run ran=${c4.sdRan}`);
  check('real bus: claude is NOT retried after the scoped failure (no double-run)', c4.claudeRuns === 0, `claude runs=${c4.claudeRuns}`);
  check('real bus: the scoped non-zero exit surfaces (RC=1)', c4.rc === '1', `RC=${c4.rc}`);
}

// Probe latency — it runs on every interactive `claude`, so it must be fast.
try {
  const t0 = process.hrtime.bigint();
  execFileSync('systemctl', ['--user', 'show-environment'], { stdio: 'ignore' });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  check('probe latency is fast (<250ms)', ms < 250, `systemctl --user show-environment = ${ms.toFixed(1)}ms`);
} catch (e) { check('probe latency measured', false, `probe failed: ${e.message}`); }

// The shipped function carries the fix: the real probe, no -S guard, swap cap.
check('shipped fn uses the real bus probe (systemctl --user show-environment)', /systemctl --user show-environment/.test(fnSrc), 'probe present');
check('shipped fn no longer relies on the -S bus-socket guard', !/-S "\$XDG_RUNTIME_DIR\/bus"/.test(fnSrc), 'no -S guard');
check('shipped fn caps swap', /MemorySwapMax=1G/.test(fnSrc), 'MemorySwapMax=1G present');
check('shipped fn passes --expand-environment=no to systemd-run (r6)', /--expand-environment=no/.test(fnSrc), 'flag present');
check('shipped fn wraps the bus probe in `timeout 2` (r6)', /timeout 2 systemctl --user show-environment/.test(fnSrc), 'timeout guard present');

// r6 — ARGUMENT BYTE-EXACTNESS THROUGH THE WRAPPER with the REAL systemd-run.
// A stand-in `claude` (NUL-delimited argv recorder) is the ONLY thing on PATH
// besides the real systemd-run, so `$`-bearing args actually transit systemd-run.
{
  const realBinDir = path.join(TMP, 'realbin');
  fs.mkdirSync(realBinDir);
  const realArgv = path.join(TMP, 'real-argv.bin');
  // stand-in claude — records argv NUL-delimited; NEVER the real CLI.
  fs.writeFileSync(path.join(realBinDir, 'claude'), `#!/usr/bin/env bash
if [[ "$1" == "--version" ]]; then echo "stub-claude 0.0.0"; exit 0; fi
: > ${JSON.stringify(realArgv)}
for a in "$@"; do printf '%s\\0' "$a" >> ${JSON.stringify(realArgv)}; done
exit 0
`, { mode: 0o755 });

  const SPECIAL = ['$HOME', '${X}', 'a$$b', '$(id)', '`id`', '%n %u'];
  const runReal = (body) => {
    try { fs.rmSync(realArgv, { force: true }); } catch {}
    const argStr = SPECIAL.map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(' ');
    const script = `${body}\n__claude_capped ${argStr}`;
    const childEnv = { ...process.env, PATH: `${realBinDir}:${process.env.PATH}` };
    const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: childEnv, timeout: 20000 });
    let argv = null;
    try { const b = fs.readFileSync(realArgv, 'utf8'); const p = b.split('\0'); p.pop(); argv = p; } catch {}
    return { argv, stderr: r.stderr || '' };
  };

  // Only runnable where the real user manager + agents.slice are reachable.
  const busOk = spawnSync('systemctl', ['--user', 'show-environment'], { stdio: 'ignore' }).status === 0;
  if (!busOk) {
    check('real-systemd-run argv test: SKIPPED (no reachable user manager)', true, 'skipped');
  } else {
    // MUST-FAIL (pre-r6): drop --expand-environment=no → systemd-run expands/drops.
    // Remove the flag from the COMMAND line only (it also appears in a comment).
    const preR6Body = fnSrc.replace('--collect --expand-environment=no', '--collect');
    const pre = runReal(preR6Body);
    const preCorrupt = !pre.argv || JSON.stringify(pre.argv) !== JSON.stringify(SPECIAL);
    const preDropped = Array.isArray(pre.argv) && pre.argv.length < SPECIAL.length;
    const preWarned = /Invalid environment variable|evaluates to an empty string/i.test(pre.stderr);
    check('pre-r6: WITHOUT the flag, the wrapper corrupts `$` args', preCorrupt, `got=${JSON.stringify(pre.argv)}`);
    check('pre-r6: $(id) dropped and/or systemd warns on stderr', preDropped || preWarned, `len=${pre.argv ? pre.argv.length : 0}/${SPECIAL.length} warned=${preWarned}`);

    // FIX: shipped body → every arg reaches the stand-in byte-for-byte, no warning.
    const fix = runReal(fnSrc);
    check('fix: wrapper delivers every `$`/specifier arg byte-for-byte', JSON.stringify(fix.argv) === JSON.stringify(SPECIAL), `got=${JSON.stringify(fix.argv)}`);
    check('fix: no systemd-run env-expansion warning on stderr', !/Invalid environment variable|evaluates to an empty string/i.test(fix.stderr), `stderr=${JSON.stringify(fix.stderr.trim().slice(-120))}`);
  }
}

console.log(`\n${fail === 0 ? 'PASS' : 'FAIL'} — ${pass} passed, ${fail} failed`);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
