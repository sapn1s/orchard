#!/usr/bin/env node
/**
 * BUG-159 round 11 — the LIVE path to the only anonymous / uncorrelatable
 * input: a restarted server adopting an OLDER broker that does not declare turn
 * state (this repo's committed HEAD `session-host.mjs` — protocol 2, no
 * `turnDeclarations`), so the bridge hosts the turn owner for it.
 *
 *   node scripts/verify-bug159-legacy-broker-live.mjs [--arms=L1,L2] [--keep]
 *   B159_HOST_REV=<rev> …   which committed broker plays the older one (default HEAD)
 *
 * Real server (isolated: station-boot.mjs free port, scratch CLAUDE_STATION_DATA),
 * real AgentSession + SDK, the older broker binary extracted read-only with
 * `git show <rev>:src/server/{session-host,request-floor,path-env}.mjs`, and the
 * scripted fake CLI (scripts/fixtures/bug-187/fake-cli.mjs — SYNTHETIC frames;
 * it never emits command_lifecycle and never names an input in a result).
 * QUIET is shortened to 4 s (CLAUDE_STATION_TURN_QUIET_MS) so the fallback is observable.
 *
 *   L1  `adopted` older broker, a NAMED ordinary send written while a woken turn
 *       (no input of ours) is open; the broker is SIGSTOPped so the woken turn's
 *       remaining frames, its id-less result and the CLI's idle reach the owner
 *       AFTER our write and before the CLI's answer to it (the 33/264 "idle while
 *       a written input is still unread" window, on a CLI the owner attached to
 *       mid-stream). Must hold: no turn-end and no busy:false before the CLI's
 *       answer to our input; closed by the fallback, never stuck (a).
 *       This proves the owner was built with LEGACY_BROKER_TRACKER_OPTS: without
 *       them the woken result settles our input (round 10: a false-free turn-end).
 *   L2  `responder-only` older broker (declined reclaim, a live lane holds its
 *       drain), the GATED delivery — the only anonymous input in the code (the
 *       older broker drops the top-level uuid). Must hold: busy from the send
 *       through the CLI's answer (no false-free), exactly ONE turn-end, after
 *       the QUIET window, carrying that answer's own result (not a synthesized
 *       "ended-without-result"), and not busy afterwards (bounded).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  ROOT, FAKE_CLI, sleep, makeChecker, makeWorld, bootServer, stopServer, registerProject, openWs,
  waitFor, fakeCmd, fakeLog, health, cleanupWorld, spawnBrokerDirect, rawClient, readJson, writeSyntheticTranscript,
} from './lib/bug-187-harness.mjs';

const ARGV = process.argv.slice(2);
const KEEP = ARGV.includes('--keep');
const armsArg = ARGV.find((a) => a.startsWith('--arms='));
const ARMS = armsArg ? armsArg.slice(7).split(',') : ['L1', 'L2'];
const REV = process.env.B159_HOST_REV || 'HEAD';
const QUIET_MS = 4000;
const SERVER_ENV = { CLAUDE_STATION_TURN_QUIET_MS: String(QUIET_MS) };
const worlds = [];
const stopped = new Set();
const sigstop = (pid) => { try { process.kill(pid, 'SIGSTOP'); stopped.add(pid); } catch { /* gone */ } };
const sigcont = (pid) => { try { process.kill(pid, 'SIGCONT'); } catch { /* gone */ } stopped.delete(pid); };

/** The older broker: committed bytes, read-only from git; `decline` = it refuses the reclaim (→ responder-only). */
function olderBroker(w, { decline = false } = {}) {
  const dir = path.join(w.base, `older-host-${decline ? 'declining' : 'plain'}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['session-host.mjs', 'request-floor.mjs', 'path-env.mjs']) {
    fs.writeFileSync(path.join(dir, f), execFileSync('git', ['-C', process.env.B159_GIT_ROOT || ROOT, 'show', `${REV}:src/server/${f}`]));
  }
  const p = path.join(dir, 'session-host.mjs');
  const s = fs.readFileSync(p, 'utf8');
  if (s.includes('turnDeclarations')) throw new Error(`${REV}'s broker declares turn state — it is not an older broker`);
  if (decline) {
    const anchor = 'else { reclaim(); reply = { ok: true }; }';
    if (s.split(anchor).length !== 2) throw new Error('older broker: reclaim anchor not found exactly once');
    fs.writeFileSync(p, s.replace(anchor, "else { reply = { ok: false, reason: 'declined-by-test-variant' }; }"));
  }
  return p;
}

async function seed(name, { decline }) {
  const w = makeWorld(`b159r11-${name}`);
  worlds.push(w);
  const srv0 = await bootServer(w, SERVER_ENV);
  const port = srv0.port;
  const pid = await registerProject(srv0, w);
  await stopServer(srv0);
  const station = `b159r11-${name}-${Date.now().toString(36)}`;
  const b = spawnBrokerDirect(w, { hostScript: olderBroker(w, { decline }), command: process.execPath, args: [FAKE_CLI], stationSessionId: station, env: { CLAUDE_STATION_HOST_ABANDON_MS: '600000' } });
  const st = await waitFor(() => { const r = readJson(b.statusPath); return r?.claudePid ? r : null; }, 8_000);
  if (!st) throw new Error('older broker never recorded its CLI');
  const orig = await rawClient(b.sock); // the "previous server"
  orig.write({ type: 'control_request', request_id: 'orig-init', request: { subtype: 'initialize', hooks: {} } });
  await sleep(300);
  fakeCmd(w, st.claudePid, { op: 'lane_start', id: 'LIVE' }); // a live background lane (holds the drain)
  await sleep(400);
  fakeCmd(w, st.claudePid, { op: 'result' }); // the older broker's catch-all took the lane frames as a turn; end it
  const sdk = await waitFor(() => readJson(b.statusPath)?.sdkSessionId ?? null, 8_000);
  await waitFor(() => (readJson(b.statusPath)?.midTurn === false ? true : null), 8_000);
  await sleep(300);
  orig.close();
  await sleep(300);
  writeSyntheticTranscript(w, sdk, ['earlier: a long-running job', 'earlier: checked on it']);
  const srv = await bootServer(w, SERVER_ENV, { port });
  const live = async () => ((await health(srv))?.sessions ?? []).find((x) => x.stationSessionId === station) ?? null;
  const adopted = await waitFor(async () => { const x = await live(); return x && x.adoptState && x.adoptState !== 'pending' ? x : null; }, 25_000);
  return { w, srv, pid, station, b, cli: st.claudePid, hostPid: st.hostPid, sdk, live, adoptState: adopted?.adoptState ?? null };
}

/** Poll /api/health busy every ~10 ms into a timeline until stop() — returns [{at, busy}]. */
function busyProbe(live) {
  const tl = [];
  let on = true;
  (async () => { while (on) { const x = await live().catch(() => null); tl.push({ at: Date.now(), busy: x ? x.busy === true : null }); await sleep(10); } })();
  return { tl, stop: () => { on = false; } };
}
const answerSeen = (c, marker) => c.events.find((e) => JSON.stringify(e).includes(`: ${marker}`) && e.t !== 'user' && e.t !== 'ack') ?? null;

async function armL1() {
  const k = makeChecker('L1');
  const d = await seed('l1', { decline: false });
  k.check('L1 PRECONDITION: the older (non-declaring) broker is adopted', d.adoptState === 'adopted', { adoptState: d.adoptState });
  const c = await openWs(d.srv);
  // Attach this socket to the adopted session (a promptless start), as a tab does.
  c.send({ type: 'start', projectId: d.pid, resumeSessionId: d.sdk });
  await waitFor(() => c.events.find((e) => e.t === 'ack' && e.of === 'start') ?? null, 15_000);
  // A woken turn of the CLI's own (a lane notification): init + streaming, no input of ours.
  fakeCmd(d.w, d.cli, { op: 'mid_turn_open' });
  const openBusy = await waitFor(async () => ((await d.live())?.busy === true ? true : null), 8_000);
  k.check('L1 PRECONDITION: the woken turn reads busy', !!openBusy, { busy: !!openBusy });
  const marker = `B159R11-L1-${Date.now()}`;
  // Hold the broker: our line waits in its socket; the CLI's next frames wait in its stdout pipe.
  if (process.env.B159_L1_NOSTOP !== '1') sigstop(d.hostPid);
  // The busy session HOLDS it (BUG-159 Part A: pushed into the CLI's input at send time, a named uuid).
  c.send({ type: 'send', prompt: `${marker} sent during the woken turn` });
  const ack = await waitFor(() => c.events.find((e) => (e.t === 'ack' && e.of === 'send') || e.t === 'error') ?? null, 15_000);
  const probe = busyProbe(d.live);
  const sentAt = Date.now();
  // The woken turn finishes: more streaming, its id-less result, the CLI's idle — all BEFORE the CLI reads our line.
  fakeCmd(d.w, d.cli, { op: 'emit', frames: [
    { type: 'assistant', message: { content: [{ type: 'text', text: 'woken turn: lane LIVE reported' }] }, session_id: 'x' },
    { type: 'result', subtype: 'success', total_cost_usd: 0, session_id: 'x' },
    { type: 'system', subtype: 'session_state_changed', state: 'idle', session_id: 'x' },
  ] });
  await waitFor(() => (fakeLog(d.w, d.cli).some((l) => l.ev === 'cmd' && l.op === 'emit') ? true : null), 8_000);
  await sleep(300);
  sigcont(d.hostPid);
  const answered = await waitFor(() => answerSeen(c, marker), 15_000, 20);
  const end = await waitFor(() => c.events.find((e) => e.t === 'turn-end' && e.at >= sentAt && answered && e.at >= answered.at) ?? null, QUIET_MS * 4, 50);
  await sleep(500);
  probe.stop();
  const endsBeforeAnswer = c.events.filter((e) => e.t === 'turn-end' && e.at >= sentAt && (!answered || e.at < answered.at));
  const freeBeforeAnswer = probe.tl.filter((p) => p.busy === false && (!answered || p.at < answered.at)).length;
  k.check('L1 the send was taken (ack queued:true — held into the busy CLI\'s input)', ack?.t === 'ack' && ack.queued === true, { ack: ack ? { t: ack.t, queued: ack.queued ?? null, message: String(ack.message ?? '').slice(0, 100) } : null });
  k.check('L1 (b) the woken turn\'s id-less result + idle, arriving before the CLI read our input, end NOTHING: no turn-end and no busy:false before the CLI\'s answer',
    !!answered && endsBeforeAnswer.length === 0 && freeBeforeAnswer === 0,
    { answered: !!answered, turnEndsBeforeAnswer: endsBeforeAnswer.map((e) => e.subtype), busyFalseReadsBeforeAnswer: freeBeforeAnswer, reads: probe.tl.length });
  const after = await d.live();
  k.check('L1 (a) closed afterwards — by the fallback at the latest, never stuck', !!end && after?.busy === false, { turnEnd: end ? { subtype: end.subtype, terminalReason: end.terminalReason ?? null, msAfterAnswer: answered ? end.at - answered.at : null } : null, busyAfter: after?.busy ?? null });
  c.close();
  fakeCmd(d.w, d.cli, { op: 'lane_end', id: 'LIVE' });
  return k.results;
}

async function armL2() {
  const k = makeChecker('L2');
  const d = await seed('l2', { decline: true });
  k.check('L2 PRECONDITION: the older broker declined the reclaim → responder-only (adopt-gated; the gated delivery is the path)', d.adoptState === 'responder-only', { adoptState: d.adoptState });
  const c = await openWs(d.srv);
  const marker = `B159R11-L2-${Date.now()}`;
  const probe = busyProbe(d.live);
  const sentAt = Date.now();
  c.send({ type: 'start', projectId: d.pid, resumeSessionId: d.sdk, prompt: `${marker} into the older host` });
  const ack = await waitFor(() => c.events.find((e) => (e.t === 'ack' && e.of === 'start') || e.t === 'error') ?? null, 15_000);
  const answered = await waitFor(() => answerSeen(c, marker), 15_000, 20);
  const end = await waitFor(() => c.events.find((e) => e.t === 'turn-end' && e.at >= sentAt) ?? null, QUIET_MS * 4, 50);
  await sleep(QUIET_MS + 1000);
  probe.stop();
  const ends = c.events.filter((e) => e.t === 'turn-end' && e.at >= sentAt);
  const firstBusy = probe.tl.find((p) => p.busy === true);
  const freeWhileOpen = probe.tl.filter((p) => firstBusy && p.at > firstBusy.at && p.busy === false && end && p.at < end.at - 50).length;
  const delivered = fakeLog(d.w, d.cli).filter((l) => l.ev === 'user-frame' && String(l.text).includes(marker)).length;
  k.check('L2 PRECONDITION: the gated delivery reached the CLI exactly once (anonymous: the older broker wrote it without a top-level uuid)', ack?.t === 'ack' && delivered === 1, { ack: ack?.t ?? null, delivered });
  k.check('L2 (b) busy from the send through the CLI\'s answer and its result — no false-free read', !!firstBusy && !!answered && freeWhileOpen === 0 && (!end || end.at > answered.at),
    { firstBusyMsAfterSend: firstBusy ? firstBusy.at - sentAt : null, busyFalseReadsWhileOpen: freeWhileOpen, answered: !!answered });
  k.check('L2 (a) exactly ONE turn-end, after the QUIET window — bounded, never stuck', ends.length === 1 && !!answered && end.at - answered.at >= QUIET_MS - 500, { turnEnds: ends.length, msAfterAnswer: end && answered ? end.at - answered.at : null, quietMs: QUIET_MS });
  k.check('L2 the turn-end carries the CLI\'s own result for that turn (not a synthesized ended-without-result)', end?.subtype === 'success' && end?.isError === false, { subtype: end?.subtype ?? null, terminalReason: end?.terminalReason ?? null });
  const after = await d.live();
  k.check('L2 not busy afterwards', after?.busy === false, { busy: after?.busy ?? null });
  c.close();
  fakeCmd(d.w, d.cli, { op: 'lane_end', id: 'LIVE' });
  return k.results;
}

const FNS = { L1: armL1, L2: armL2 };
const all = [];
let fatal = null;
try {
  for (const a of ARMS) {
    console.log(`\n=== ${a} ===`);
    try { all.push(...await FNS[a]()); } catch (e) { fatal = e; console.log(`  FATAL [${a}] ${e?.stack ?? e}`); all.push({ arm: a, name: 'FATAL', ok: false }); }
  }
} finally {
  for (const p of [...stopped]) sigcont(p);
  for (const w of worlds) await cleanupWorld(w, { keep: KEEP });
}
const failed = all.filter((r) => !r.ok);
console.log(`\n${all.length - failed.length} passed, ${failed.length} failed${fatal ? ' (with FATAL)' : ''}`);
console.log(failed.length ? `${failed.length} CHECK(S) FAILED` : 'ALL PASS');
process.exit(failed.length ? 1 : 0);
