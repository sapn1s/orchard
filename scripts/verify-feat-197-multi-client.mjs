/**
 * FEAT-197 + BUG-293 — one live session, several clients.
 *
 * The user's words: a session opened on several devices (a desktop tab and a
 * phone over Tailscale) is ONE synced live session — every client sees the
 * stream, any client can send with one press, a permission card answered on one
 * device closes on the others, and session state such as the permission mode
 * reads the same everywhere.
 *
 * This boots an ISOLATED scratch server (CLAUDE_STATION_DATA in ~/scratch, a
 * free port — never the live service) and drives one REAL session (a real
 * haiku CLI) with two REAL websocket clients, A and B, speaking the same
 * protocol the browser does. Properties, in the user's terms:
 *
 *   P0  B opens a session A is driving and JOINS it (no "driven in another tab").
 *   P1  both receive the stream of a turn — the same frames, same order (seq).
 *   P2  B sends with ONE `send` and it is delivered; A is shown B's message.
 *   P3  a permission card reaches both; answered on A, it closes on B; B's late
 *       answer changes nothing (matched:false). Simultaneous opposite answers:
 *       exactly one wins and both clients are told the same outcome.
 *   P4  (BUG-293) a permission-mode change on A reaches B; the live-sessions
 *       route reports it for a tab that is not attached; a client joining later
 *       is handed it in its join handshake.
 *   P5  B drops mid-turn and reconnects with its stream position: it is handed
 *       EXACTLY the frames it missed (contiguous, same as A saw), then
 *       `replay-complete`; stale coordinates are refused (`replay-gap`) WITHOUT
 *       attaching.
 *   P6  A leaving does not detach or close the session while B holds it: B
 *       keeps sending and receiving.
 *   P7  A and B send at the same moment: one turn runs, the other message is
 *       held (queued) behind it — and its announcement does not restart the clock.
 *   P8  the LAST client leaving still takes the session lifecycle path (detach /
 *       close) — fan-out must not turn every session into a leak.
 *   P9  a session whose only client is the one that CREATED it is released when
 *       that client closes (the creator's sink is a wrapper — found by M2).
 *   P10 (device attribution) a message queued through the outbox carries its
 *       sending device to every client and into the uuid-keyed store — and the
 *       tag never reaches the model (the transcript holds the text, not the tag).
 *   ── round 2: identity is the CONNECTION's, never a client field (the
 *      independent verify forged `by` and `from`; two-break -> redesign) ──
 *   P11 a forged `by` on an answer (a peer's connId, learned from a broadcast)
 *       is ignored: control-resolved names the socket that really answered.
 *   P12 a forged `from` on a send (a peer's sender, learned from a broadcast) is
 *       ignored: the message is shown and stored as the real sender's.
 *   P13 a peer's public id replayed as a browser key at `hello` yields a
 *       DIFFERENT identity; the real key on a new socket yields the same one; a
 *       second `hello` on a socket cannot change its identity.
 *   P14 simultaneous answers, each forging the OTHER's connId: exactly one
 *       wins and both clients are told the real winner.
 *   P15 a client-chosen uuid of ANOTHER session's message cannot re-attribute it.
 *   P16 editing another client's queued row re-stamps it with the EDITOR.
 *   P17 the secret browser key never reaches a peer (live or replayed), the
 *       tag store, the outbox journal or the transcript.
 *   ── round 3: the FIRST message (independent verify 7dd53cad) ──
 *   P18 the first message of a NEW session, of a FORK and of a prompt-bearing
 *       RESUME reopens tagged with its real sender (a phone).
 *   P18c a fork's copied history keeps the parent's captions.
 *   U9  (browser) after a reopen the session's first message reads "from phone".
 *   ── round 4: the caption is SERVED on the message (independent verify 94dfa358: a page-lifetime
 *      client cache keyed by uuid dropped it on a same-page reopen); every reopen probe reads the
 *      transcript route the page opens with, never a side store ──
 *   P19 two clients start sessions at the same moment: each first message reopens as its own starter.
 *   P20 a fork OF A FORK reopens with all three generations' senders.
 *   P21 a resume REFUSED while the closed session's host retires (BUG-294), then retried: its message
 *       reopens as the phone (the refusal must actually happen).
 *   P22 a client FOLLOWING the session file (ws `session-appended`) is served the appended message
 *       with its sender.
 *   U10 leave the session and reopen it in the SAME page via the hash route: the caption is there.
 *   U11 view a session, then open its fork in the same page: the copied phone message is captioned.
 *   U12 a session viewed earlier in the page gains a phone message (resumed elsewhere); reopened in
 *       the same page, the old and the new message are captioned.
 *   U13 a phone's first message kept in the dock (its start failed), "Send again" pressed in the page:
 *       the session it starts shows that message "from phone".
 *   Browser legs (U1-U8): join by click, one-Enter send, "from phone" caption,
 *       card closes on the other tab, skip-mode indicator (BUG-293), in-place
 *       reconnect, caption survives a reload; U8 a peer forging the page's own
 *       connId cannot leave the page's card open. Must-fail: ui-M0, ui-M6, ui-M8.
 *
 * MUST-FAIL, constructed (never anchored to HEAD — docs/CONVENTIONS.md): the
 * same phases run against MUTANT trees built by scripts/lib/mutant-tree.mjs,
 * each of which must FAIL its own property:
 *   M0 pre-fix shape: a driven session refuses a second client (BUG-149's
 *      live-elsewhere) and attach() REPLACES the sink            -> P0 fails
 *   M1 no control-resolved broadcast                               -> P3 fails
 *   M2 one socket's close takes the whole session's lifecycle path -> P6 fails
 *   M3 replay off by one                                           -> P5 fails
 *   M4 permission-mode / effective-config reach only one client    -> P4 fails
 *   M5 the creator's sink is not keyed by its socket (the bug M2 exposed) -> P9 fails
 *   M7 the outbox drops the device tag and the server does not keep it   -> P10 fails
 *   M8 the server trusts the answer's client `by`                        -> P11/P14 fail
 *   M9 the server trusts the send's client `from`                        -> P12 fails
 *   M10 the sender id is the key itself (no one-way hash)                -> P13 fails
 *   M11 tags keyed by uuid alone, last write wins                        -> P15 fails
 *   M12 an outbox edit keeps the original author's tag                   -> P16 fails
 *   M13 the browser key rides the broadcast sender tag                   -> P17 fails
 *   M15 the first turn is never tagged (the round-2 shape)               -> P18 fails (ui-M15: U9)
 *   M16 a fork does not carry its parent's captions                      -> P18c, P20 fail
 *   M18 one ambient "current starter" instead of each start's own sender  -> P19 fails
 *   M20 the ws follow batch is served without senders                    -> P22 fails
 *   (M15 also -> P21 in the full run.)
 *   ui-M17 the ROUND-3 CLIENT restored (page-lifetime uuid cache + lazy /api/sender-tags) -> U10, U11, U12 fail
 *   ui-M19 Send again drops the kept start row's sender                  -> U13 fails
 *
 *   node scripts/verify-feat-197-multi-client.mjs            # fixed + every mutant
 *   node scripts/verify-feat-197-multi-client.mjs --only=fixed|M0|M1|M2|M3|M4
 *   node scripts/verify-feat-197-multi-client.mjs --quick   # fixed ws legs + M15 + U1, U9-U13
 *   node scripts/verify-feat-197-multi-client.mjs --check-mutants   # every mutant edit applies; no runs
 *   node scripts/verify-feat-197-multi-client.mjs --only=fixed --phases=FIRST   # just the first-message legs
 *
 * Costs: real haiku turns (about 9 for the fixed run, 2-3 per mutant).
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { isolatedServerEnv } from './lib/station-boot.mjs';
import { buildMutantTree } from './lib/mutant-tree.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRATCH_ROOT = process.env.ORCHARD_SCRATCH || path.join(os.homedir(), 'scratch');
fs.mkdirSync(SCRATCH_ROOT, { recursive: true });
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7) || null;
/*
 * `--quick` (round 3) — the run an independent verifier can finish (the full run
 * is 25-40 min): the fixed tree's websocket legs (P0-P18, spoof + first-message
 * legs included), the first-message must-FAIL mutant M15 (its new-session leg), and ONE browser leg
 * (U1 join + U9 first message after a reopen). Mutants other than M15, the ring
 * run and the other browser legs are the full run's. Round 4 adds the new ws legs (P19-P22, in the
 * fixed run) and browser legs U10-U13 to --quick; their mutants (M16/M18/M20, ui-M17, ui-M19) are
 * the full run's.
 */
const QUICK = process.argv.includes('--quick');
/** `--only=fixed,M8,ui-M8` — any comma-separated mix of runs. */
const ONLY = only ? new Set(only.split(',').map((x) => x.trim()).filter(Boolean)) : QUICK ? new Set(['fixed', 'M15', 'ui']) : null;
const wanted = (name) => !ONLY || ONLY.has(name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

/* ------------------------------------------------------------ a ws client */
const PHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const TABLET_UA = 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
/*
 * A client speaks the browser's protocol (FEAT-197 round 2): its first frame is
 * `hello` with its own secret browser key; the server's reply names the socket
 * (`connId`) and its sender identity. `ua` is the device the socket says it is.
 */
class Client {
  constructor(name, port, { ua = DESKTOP_UA, key = randomBytes(16).toString('hex') } = {}) {
    this.name = name; this.port = port; this.frames = []; this.ws = null; this.ua = ua; this.key = key; this.connId = null; this.sender = null;
  }
  async open({ hello = true } = {}) {
    this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/ws`, { headers: { 'user-agent': this.ua } });
    await new Promise((res, rej) => { this.ws.once('open', res); this.ws.once('error', rej); });
    this.ws.on('message', (raw) => { try { this.frames.push(JSON.parse(String(raw))); } catch { /* ignore */ } });
    if (hello) await this.hello(this.key);
    return this;
  }
  async hello(key) {
    const m = this.mark();
    this.send({ type: 'hello', ...(key ? { key } : {}) });
    const h = await this.waitFor((f) => f.t === 'hello' || (f.t === 'error' && /hello/.test(f.message ?? '')), { from: m, timeoutMs: 10_000 });
    if (h?.t === 'hello') { this.connId = h.connId; this.sender = h.sender; if (h.key) this.key = h.key; }
    return h;
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  mark() { return this.frames.length; }
  async waitFor(pred, { from = 0, timeoutMs = 120_000 } = {}) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      for (let i = from; i < this.frames.length; i++) if (pred(this.frames[i])) return this.frames[i];
      if (this.ws.readyState !== WebSocket.OPEN && this.ws.readyState !== WebSocket.CONNECTING) {
        for (let i = from; i < this.frames.length; i++) if (pred(this.frames[i])) return this.frames[i];
        return null;
      }
      await sleep(100);
    }
    return null;
  }
  since(from) { return this.frames.slice(from); }
  maxSeq() { let m = 0; for (const f of this.frames) if (typeof f.seq === 'number' && f.seq > m) m = f.seq; return m; }
  epoch() { return this.frames.find((f) => typeof f.epoch === 'string')?.epoch ?? null; }
  close() { try { this.ws.close(); } catch { /* gone */ } }
  async closed() { if (this.ws.readyState === WebSocket.CLOSED) return; await new Promise((r) => this.ws.once('close', r)); }
}

/*
 * A scratch server's session hosts outlive it by design (they are survivors a
 * restarted server re-adopts), and a closed session's host takes minutes to
 * retire — earlier rounds left `claude-station-host-t-*` scopes behind after
 * every run. After this run's server has exited, stop the hosts IT started:
 * only records in this run's own data dir whose owner is that data dir.
 */
async function reapScratchHosts(dataDir) {
  const dir = path.join(dataDir, 'session-hosts');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json') && !n.endsWith('.ctl.json')); } catch { return; }
  const pids = [];
  for (const n of names) {
    try {
      const h = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
      if (h?.owner?.dataDir !== dataDir) continue;
      for (const pid of [h.claudePid, h.hostPid]) if (Number.isInteger(pid) && pid > 1) pids.push(pid);
    } catch { /* unreadable: leave it */ }
  }
  for (const pid of pids) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
  if (pids.length) await sleep(2000);
  for (const pid of pids) { try { process.kill(pid, 0); process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
}

/*
 * Start (or fork / resume) a session on client `c` and wait for its first turn. A just-closed
 * session's host keeps the session for ~2-3 min (BUG-191 / BUG-294), and a fresh server refuses
 * starts until its runtime check is done: both refusals are retryable — retried, as the tab does,
 * within `budgetMs`, and COUNTED (round 4: a refused-then-retried resume is a case of its own).
 */
const isRetryRefusal = (f) => f?.t === 'error' && (f.retryable === true || f.code === 'runtime-check-pending' || /again in a few seconds|in a moment/.test(f.message ?? ''));
async function startOn(c, projectId, cmd, { budgetMs = 120_000 } = {}) {
  const t0 = Date.now();
  let m = c.mark(), ini = null, refusals = 0, lastRefusal = null;
  for (;;) {
    m = c.mark();
    c.send({ type: 'start', projectId, overrides: { model: 'haiku' }, ...cmd });
    ini = await c.waitFor((f) => f.t === 'session-init' || f.t === 'error', { from: m, timeoutMs: 180_000 });
    if (!isRetryRefusal(ini) || Date.now() - t0 > budgetMs) break;
    refusals++; lastRefusal = String(ini.message ?? ini.code ?? '').slice(0, 160);
    await sleep(3000);
  }
  const ack = await c.waitFor((f) => f.t === 'ack' && f.of === 'start', { from: m, timeoutMs: 30_000 });
  if (ini?.t === 'session-init') await c.waitFor((f) => f.t === 'turn-end', { from: m, timeoutMs: 180_000 });
  return { ini: ini?.t === 'session-init' ? ini : null, err: ini?.t === 'error' ? ini.message : null, ack, refusals, lastRefusal, waitedS: Math.round((Date.now() - t0) / 1000) };
}
/*
 * An IDLE session closes on an explicit close (releaseSocketSession; a brokered one after its broker says
 * so, with this socket already released). Wait until its BRIDGE is gone (GET /api/sessions lists bridges),
 * so a later fork/resume of it spawns rather than joining it as a co-driver.
 */
async function closeOn(base, c, s) {
  const m = c.mark(); c.send({ type: 'close' });
  await c.waitFor((f) => f.t === 'ack' && f.of === 'close', { from: m, timeoutMs: 15_000 });
  const t0 = Date.now();
  while (Date.now() - t0 < 45_000) {
    const j = await (await fetch(`${base}/api/sessions`)).json().catch(() => null);
    if (j && !(j.sessions ?? []).some((x) => x.sdkSessionId === s || x.resumeOf === s)) return true;
    await sleep(500);
  }
  return false;
}
/*
 * FEAT-197 r4 — the caption a REOPEN shows: the `from` the server serves on the message itself, read
 * from exactly the route the page opens a session with (GET /api/transcript …?tail). null = the message
 * is not in the transcript, or is served without a sender.
 */
async function servedFrom(base, enc, s, u) {
  if (!s || !u) return null;
  const j = await (await fetch(`${base}/api/transcript/${encodeURIComponent(enc)}/${encodeURIComponent(s)}?tail=500`)).json().catch(() => null);
  const msg = (j?.messages ?? []).find((x) => x?.uuid === u);
  return msg ? (msg.from ?? null) : null;
}
const encOf = (dir) => dir.replace(/[^a-zA-Z0-9]/g, '-');

/* ------------------------------------------------------------------ runs */
function mutants() {
  return {
    M0: { target: 'P0', edits: [
      { file: 'src/server/index.ts',
        from: "              // Promptless only: a message-bearing start is a send, not a catch-up.\n",
        to: "              if (!running.detached) return send({ t: 'error', code: 'live-elsewhere', fatal: true, message: 'PRE-FIX: this session is being driven in another tab' });\n              // Promptless only: a message-bearing start is a send, not a catch-up.\n" },
      { file: 'src/server/agent-bridge.ts',
        from: "    this.detached = false;\n    this.#sinks.set(onEvent, onEvent);",
        to: "    this.detached = false;\n    this.#sinks.clear(); // PRE-FIX: attach REPLACES the one sink\n    this.#sinks.set(onEvent, onEvent);" },
    ] },
    M1: { target: 'P3', edits: [
      { file: 'src/server/agent-bridge.ts', from: '      shownKind = kind;\n', to: '      shownKind = null; // MUTANT: no control-resolved broadcast\n' },
    ] },
    M2: { target: 'P6', edits: [
      { file: 'src/server/index.ts',
        from: '    if (session.clientCount > 1) { session.detachSink(sink); return; }',
        to: '    /* MUTANT: one socket leaving takes the whole session lifecycle path */' },
    ] },
    M3: { target: 'P5', edits: [
      { file: 'src/server/agent-bridge.ts',
        from: '      if (((e as { seq?: number }).seq ?? 0) <= sinceSeq) continue;',
        to: '      if (((e as { seq?: number }).seq ?? 0) <= sinceSeq + 1) continue; // MUTANT: off by one' },
    ] },
    M7: { target: 'P10', edits: [
      { file: 'src/server/index.ts', from: '    if (e.uuid && e.from) recordSenderTag(sid, e.uuid, e.from);\n', to: '    /* MUTANT: the device label is not kept */\n' },
      { file: 'src/server/outbox.ts', from: "...(from ? { from } : {}) }); } catch", to: "}); } catch" },
    ] },
    M5: { target: 'P9', edits: [
      { file: 'src/server/index.ts', from: '    sinkKey: a.onEvent,\n', to: '    /* MUTANT: creator sink not keyed by its socket */\n' },
    ] },
    M8: { target: 'P11', also: ['P14'], edits: [
      { file: 'src/server/index.ts',
        from: 'const ok = session.answerApproval(cmd.requestId, cmd.allow, cmd.message, connId);',
        to: 'const ok = session.answerApproval(cmd.requestId, cmd.allow, cmd.message, (cmd as { by?: string }).by ?? connId); // MUTANT: trusts the client by' },
      { file: 'src/server/index.ts',
        from: 'const r = session.answerQuestion(cmd.requestId, cmd.answers, connId);',
        to: 'const r = session.answerQuestion(cmd.requestId, cmd.answers, (cmd as { by?: string }).by ?? connId); // MUTANT' },
    ] },
    M9: { target: 'P12', edits: [
      { file: 'src/server/index.ts',
        from: '      if (handleLoginCommand(cmd)) return;\n',
        to: '      if ((cmd as { from?: SenderTag })?.from) sender = (cmd as { from: SenderTag }).from; // MUTANT: trusts the client from\n      if (handleLoginCommand(cmd)) return;\n' },
    ] },
    M10: { target: 'P13', edits: [
      { file: 'src/server/sender-tags.ts',
        from: "? `b${createHash('sha256').update('orchard-sender\\0').update(key).digest('hex').slice(0, 16)}`",
        to: '? `b${key.slice(0, 16)}` /* MUTANT: the id is the key itself */' },
    ] },
    M11: { target: 'P15', edits: [
      { file: 'src/server/sender-tags.ts', from: '  const k = keyOf(sessionId, uuid);\n  if (m.has(k)) return;\n', to: '  const k = uuid; m.delete(k); // MUTANT: uuid-only key, last write wins\n' },
      { file: 'src/server/sender-tags.ts', from: '    const t = m.get(keyOf(sessionId, msg.uuid));', to: '    const t = m.get(msg.uuid); // MUTANT' },
    ] },
    M12: { target: 'P16', edits: [
      { file: 'src/server/outbox.ts', from: '  append(box, [{ ...rest, text, ...(from ? { from } : {}), updatedAt: Date.now() }]);', to: '  void rest; append(box, [{ ...row, text, updatedAt: Date.now() }]); // MUTANT: an edit keeps the author' },
    ] },
    M13: { target: 'P17', edits: [
      { file: 'src/server/sender-tags.ts', from: '  return { id, label: deviceLabelOf(userAgent) };', to: '  return { id, label: deviceLabelOf(userAgent), ...(isBrowserKey(key) ? { k: key } : {}) } as SenderTag; // MUTANT: the key rides the tag' },
    ] },
    M14: { target: 'RING', env: { CLAUDE_STATION_STREAM_RING: '20' }, edits: [
      { file: 'src/server/agent-bridge.ts', from: '    return typeof oldest === \'number\' && oldest <= sinceSeq + 1;', to: '    return true; // MUTANT: ignores what the ring no longer holds' },
    ] },
    M15: { target: 'P18', also: ['P21'], edits: [
      { file: 'src/server/agent-bridge.ts', from: '          recordSenderTag(this.sdkSessionId, this.firstUuid, from);\n', to: '          void from; // MUTANT: the first turn is never tagged (the round-2 shape)\n' },
    ] },
    M16: { target: 'P18c', also: ['P20'], edits: [
      { file: 'src/server/agent-bridge.ts', from: 'copySenderTags(this.#forkFrom, this.sdkSessionId);', to: 'void copySenderTags; // MUTANT: a fork drops its copied captions' },
    ] },
    // round 4: ONE ambient "current starter" instead of the sender each start carries — two concurrent starts cross.
    M18: { target: 'P19', edits: [
      { file: 'src/server/agent-bridge.ts', from: '    this.#firstFrom = opts.adopt ? null : (opts.firstFrom ?? null); // FEAT-197 r3\n',
        to: '    this.#firstFrom = opts.adopt ? null : (opts.firstFrom ?? null); // FEAT-197 r3\n    if (this.#firstFrom) (globalThis as { __m18?: SenderTag }).__m18 = this.#firstFrom; // MUTANT: one ambient starter\n' },
      { file: 'src/server/agent-bridge.ts', from: '          recordSenderTag(this.sdkSessionId, this.firstUuid, from);\n',
        to: '          recordSenderTag(this.sdkSessionId, this.firstUuid, (globalThis as { __m18?: SenderTag }).__m18 ?? from); // MUTANT\n' },
    ] },
    // round 4: the ws `follow` batch is served without senders.
    M20: { target: 'P22', edits: [
      { file: 'src/server/index.ts', from: 'messages: attachSenderTags(String(batch.sessionId ?? cmd.sessionId), batch.messages), bytesRead', to: 'messages: batch.messages /* MUTANT: no senders on a follow batch */, bytesRead' },
    ] },
    M4: { target: 'P4', edits: [
      { file: 'src/server/agent-bridge.ts',
        from: '    for (const sink of [...this.#sinks.values()]) {\n      // One client',
        to: "    for (const sink of ((e.t === 'effective-config' || e.t === 'permission-mode') ? [...this.#sinks.values()].slice(0, 1) : [...this.#sinks.values()])) { // MUTANT\n      // One client" },
    ] },
  };
}

async function run(label, { serverRoot = ROOT, phases, env: extraEnv = {} }) {
  const results = new Map(); // property -> {pass, fail, notes}
  const rec = (prop, name, ok, observed) => {
    const r = results.get(prop) ?? { pass: 0, fail: 0 };
    ok ? r.pass++ : r.fail++;
    results.set(prop, r);
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  [${label}] ${prop} ${name}${observed === undefined ? '' : `\n        observed: ${typeof observed === 'string' ? observed : JSON.stringify(observed)}`}`);
  };
  const scratch = fs.mkdtempSync(path.join(SCRATCH_ROOT, `feat197-${label}-`));
  const DATA = path.join(scratch, 'data');
  const WORK = path.join(scratch, 'work');
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(WORK, { recursive: true });
  const PORT = await freePort();
  const BASE = `http://127.0.0.1:${PORT}`;
  const env = isolatedServerEnv({ ...process.env, PORT: String(PORT), CLAUDE_STATION_DATA: DATA, CLAUDE_STATION_WS_PING_MS: '0', ...extraEnv });
  const server = spawn(process.execPath, [path.join(serverRoot, 'src', 'server', 'index.ts')], { cwd: serverRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const serverLog = fs.createWriteStream(path.join(scratch, 'server.log'));
  server.stdout.pipe(serverLog); server.stderr.pipe(serverLog);
  const clients = [];
  try {
    let up = false;
    for (let i = 0; i < 80 && !up; i++) { try { await fetch(`${BASE}/api/health`); up = true; } catch { await sleep(250); } }
    if (!up) throw new Error('server never became healthy');
    const reg = await (await fetch(`${BASE}/api/projects`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      // direct isolation: a container project would build images on the host daemon (CONVENTIONS: never).
      body: JSON.stringify({ hostPath: WORK, name: `feat197-${label}`, isolation: 'direct' }),
    })).json();
    const projectId = reg.project?.id;
    if (!projectId) throw new Error(`register failed: ${JSON.stringify(reg)}`);
    const liveRow = async (sid) => {
      const j = await (await fetch(`${BASE}/api/sessions/live`)).json();
      return (j.sessions ?? []).find((x) => x.sessionId === sid) ?? null;
    };
    const turnEnd = (c, from, timeoutMs = 180_000) => c.waitFor((f) => f.t === 'turn-end', { from, timeoutMs });
    const texts = (c, from) => c.since(from).filter((f) => f.t === 'text' || f.t === 'text-delta').map((f) => f.text).join('');
    const ENC = encOf(WORK);
    const tagOf = (s, u) => servedFrom(BASE, ENC, s, u); // r4: what the page is SERVED, not a side store
    const transcriptOf = (s) => { try { return fs.readFileSync(path.join(os.homedir(), '.claude', 'projects', ENC, `${s}.jsonl`), 'utf8'); } catch { return ''; } };

    /* --- setup: A starts a real session, in 'default' mode so cards appear --- */
    const A = await new Client('A', PORT).open(); clients.push(A);
    // A freshly booted server refuses host sessions until its bundled-runtime
    // check completes (`runtime-check-pending`, retryable) — wait it out.
    let init = null;
    for (let attempt = 0; attempt < 40 && !init; attempt++) {
      const m0 = A.mark();
      A.send({ type: 'start', projectId, prompt: 'Reply with exactly: READY-A', overrides: { model: 'haiku', permissionMode: 'default' } });
      const f = await A.waitFor((x) => x.t === 'session-init' || (x.t === 'error' && x.fatal), { from: m0, timeoutMs: 180_000 });
      if (f?.t === 'session-init') { init = f; break; }
      if (f?.code !== 'runtime-check-pending') break;
      await sleep(3000);
    }
    if (!init?.sessionId) throw new Error(`A never got a session: ${JSON.stringify(A.frames.slice(0, 8)).slice(0, 1500)}`);
    const sid = init.sessionId;
    await turnEnd(A, 0);

    /* --- P0: B joins ------------------------------------------------------- */
    const B = await new Client('B', PORT, { ua: PHONE_UA }).open(); clients.push(B);
    B.send({ type: 'start', projectId, resumeSessionId: sid });
    const bJoin = await B.waitFor((f) => (f.t === 'ack' && f.of === 'start') || f.t === 'error', { timeoutMs: 30_000 });
    rec('P0', 'B opens the session A is driving and JOINS it (reattached ack, not a live-elsewhere refusal)',
      bJoin?.t === 'ack' && bJoin.reattached === true, bJoin && { t: bJoin.t, code: bJoin.code, reattached: bJoin.reattached, clients: bJoin.clients });
    if (!(bJoin?.t === 'ack')) return results;
    rec('P0', 'the join handshake carries the stream baseline and the live mode (effective-config to B)',
      typeof bJoin.streamEpoch === 'string' && Number.isInteger(bJoin.streamSeq) && !!(await B.waitFor((f) => f.t === 'effective-config', { timeoutMs: 5000 })),
      { streamEpoch: bJoin.streamEpoch, streamSeq: bJoin.streamSeq });

    /* --- P2 + P1: B sends once; both see the turn --------------------------- */
    if (phases.includes('P2')) {
      const a0 = A.mark(), b0 = B.mark();
      const uuid = randomUUID();
      B.send({ type: 'send', prompt: 'Reply with exactly: FROM-B-ONE-PRESS', uuid, sendId: 's-b1' });
      const ack = await B.waitFor((f) => f.t === 'ack' && f.of === 'send' && f.sendId === 's-b1', { from: b0, timeoutMs: 30_000 });
      rec('P2', 'B\'s single send is accepted and delivered (ack delivered:true)', ack?.delivered === true, ack);
      const ut = await A.waitFor((f) => f.t === 'user-turn' && f.uuid === (ack?.uuid ?? uuid), { from: a0, timeoutMs: 30_000 });
      rec('P2', 'A is shown B\'s message (user-turn with B\'s text, uuid and B\'s SERVER-derived identity: its hello id, "phone" from its own User-Agent)',
        ut?.text === 'Reply with exactly: FROM-B-ONE-PRESS' && ut?.from?.label === 'phone' && !!B.sender?.id && ut?.from?.id === B.sender.id, ut && { text: ut.text, from: ut.from, bSender: B.sender, queued: ut.queued });
      const ea = await turnEnd(A, a0), eb = await turnEnd(B, b0);
      rec('P2', 'the reply streams to BOTH clients', /FROM-B-ONE-PRESS/.test(texts(A, a0)) && /FROM-B-ONE-PRESS/.test(texts(B, b0)) && !!ea && !!eb,
        { a: texts(A, a0).slice(0, 60), b: texts(B, b0).slice(0, 60) });
      const seqs = (c, from) => c.since(from).filter((f) => typeof f.seq === 'number').map((f) => `${f.seq}:${f.t}`);
      const sa = seqs(A, a0), sb = seqs(B, b0);
      rec('P1', 'A and B received the SAME stream frames in the same order (seq-for-seq)', sa.length > 3 && JSON.stringify(sa) === JSON.stringify(sb),
        { a: sa.length, b: sb.length, firstDiff: sa.findIndex((x, i) => x !== sb[i]) });
    }

    /*
     * --- P18 (round 3): the FIRST message of a new session, of a fork, and of a
     * prompt-bearing resume carries its sender after a reopen. A start carries a
     * prompt before the session has an id, so it never reached the send-time tag
     * (independent verify run 7dd53cad, adversarial run bc7c7d95a2d7). Round 4: read
     * from the transcript route the page opens with (the server serves `from` on the
     * message). The fork / fork-of-fork / resume legs start here and run IN THE
     * BACKGROUND (each waits out a closed parent's host, ~2-3 min) while the other
     * phases run; they are awaited and graded near the end (P18 cont.).
     */
    let first = null;
    if (phases.includes('FIRST') || phases.includes('FIRSTNEW')) {
      // N — a phone opens a brand-new session with its first message.
      const P = await new Client('P18', PORT, { ua: PHONE_UA }).open(); clients.push(P);
      const u1 = randomUUID();
      const n = await startOn(P, projectId, { prompt: 'Reply with exactly: FIRST-FROM-PHONE', uuid: u1 });
      const nSid = n.ini?.sessionId ?? null;
      const nUuid = n.ack?.uuid ?? u1;
      const nClosed = nSid ? await closeOn(BASE, P, nSid) : false;
      await sleep(800);
      const nTag = await tagOf(nSid, nUuid);
      rec('P18', 'a NEW session: the phone\'s FIRST message (in the transcript under its uuid) reopens tagged as the phone',
        !!nSid && transcriptOf(nSid).includes(nUuid) && nTag?.id === P.sender?.id && nTag?.label === 'phone',
        { nSid, nUuid, inTranscript: !!nSid && transcriptOf(nSid).includes(nUuid), tag: nTag, phone: P.sender, err: n.err });
      if (phases.includes('FIRST')) {
        // N2 — a second new session, closed at once: the resume leg's target (a fork's host carries its parent's id
        // as its resume hint, so the fork and the resume each get a parent no other leg's host still holds).
        const n2 = await startOn(P, projectId, { prompt: 'Reply with exactly: SECOND-FROM-PHONE', uuid: randomUUID() });
        const n2Sid = n2.ini?.sessionId ?? null;
        const n2Closed = n2Sid ? await closeOn(BASE, P, n2Sid) : false;
        // F then FF — another phone forks N, then a desktop forks THAT fork (round 4: a fork of a fork).
        const forkChain = (async () => {
          if (!nSid || !nClosed) return { err: `parent not closed (${nClosed})` };
          const Q = await new Client('Q18', PORT, { ua: PHONE_UA }).open(); clients.push(Q);
          const u2 = randomUUID();
          const f = await startOn(Q, projectId, { prompt: 'Reply with exactly: FORK-FROM-PHONE', uuid: u2, resumeSessionId: nSid, fork: true }, { budgetMs: 420_000 });
          const fSid = f.ini?.sessionId ?? null;
          const fUuid = f.ack?.uuid ?? u2;
          const fClosed = fSid ? await closeOn(BASE, Q, fSid) : false;
          const Q2 = await new Client('Q20', PORT).open(); clients.push(Q2);
          const u4 = randomUUID();
          const ff = fSid && fClosed ? await startOn(Q2, projectId, { prompt: 'Reply with exactly: FORK-OF-FORK', uuid: u4, resumeSessionId: fSid, fork: true }, { budgetMs: 420_000 }) : { ini: null, ack: null, err: `fork not closed (${fClosed})` };
          const ffSid = ff.ini?.sessionId ?? null;
          if (ffSid) await closeOn(BASE, Q2, ffSid);
          return { Q, Q2, f, fSid, fUuid, ff, ffSid, ffUuid: ff.ack?.uuid ?? u4 };
        })();
        // R — the same phone resumes N2 WITH a message straight after closing it: refused while N2's host retires
        // (BUG-294), retried until it starts (round 4). W, a desktop, FOLLOWS N2's file from before the resume
        // (no live bridge for it here): the appended message must reach W with its sender (round 4, P22).
        const resumeChain = (async () => {
          if (!n2Sid || !n2Closed) return { err: 'no closed parent' };
          const W = await new Client('W22', PORT).open(); clients.push(W);
          const w0 = W.mark();
          W.send({ type: 'follow', sessionId: n2Sid, dir: ENC });
          const followAck = await W.waitFor((x) => x.t === 'ack' && x.of === 'follow', { from: w0, timeoutMs: 15_000 });
          const u3 = randomUUID();
          const r = await startOn(P, projectId, { prompt: 'Reply with exactly: RESUME-FROM-PHONE', uuid: u3, resumeSessionId: n2Sid }, { budgetMs: 420_000 });
          const rUuid = r.ack?.uuid ?? u3;
          if (r.ack) await closeOn(BASE, P, n2Sid);
          await W.waitFor((x) => x.t === 'session-appended' && (x.messages ?? []).some((mm) => mm?.uuid === rUuid), { from: w0, timeoutMs: 20_000 });
          return { W, w0, followAck, r, rUuid };
        })();
        first = { P, nSid, nUuid, n2Sid, forkChain, resumeChain };
      }
    }

    /*
     * --- P19 (round 4): two clients start sessions at the SAME moment. Each session's first message
     * reopens with ITS starter's sender — never the other's (a phone and a tablet, distinct browser keys).
     */
    if (phases.includes('CONC')) {
      const X = await new Client('X19', PORT, { ua: PHONE_UA }).open(); clients.push(X);
      const Y = await new Client('Y19', PORT, { ua: TABLET_UA }).open(); clients.push(Y);
      const ux = randomUUID(), uy = randomUUID();
      const [sx, sy] = await Promise.all([
        startOn(X, projectId, { prompt: 'Reply with exactly: CONC-FROM-PHONE', uuid: ux }),
        startOn(Y, projectId, { prompt: 'Reply with exactly: CONC-FROM-TABLET', uuid: uy }),
      ]);
      const xSid = sx.ini?.sessionId ?? null, ySid = sy.ini?.sessionId ?? null;
      await Promise.all([xSid ? closeOn(BASE, X, xSid) : null, ySid ? closeOn(BASE, Y, ySid) : null]);
      await sleep(800);
      const xf = await tagOf(xSid, sx.ack?.uuid ?? ux), yf = await tagOf(ySid, sy.ack?.uuid ?? uy);
      rec('P19', 'two clients starting sessions at the same moment: each first message reopens as ITS OWN starter (phone / tablet), never crossed',
        !!xSid && !!ySid && xSid !== ySid && xf?.id === X.sender?.id && xf?.label === 'phone' && yf?.id === Y.sender?.id && yf?.label === 'tablet',
        { xSid, ySid, x: xf, y: yf, xSender: X.sender, ySender: Y.sender, errs: [sx.err, sy.err] });
    }

    /* --- P3: a permission card on both; first answer wins ------------------- */
    if (phases.includes('P3')) {
      const a0 = A.mark(), b0 = B.mark();
      const marker = path.join(WORK, 'feat197-card-1.txt');
      A.send({ type: 'send', prompt: `Use the Bash tool to run exactly this command and nothing else: touch ${marker}\nAfter it has run, reply with exactly: TOUCHED-1`, uuid: randomUUID(), sendId: 's-a-card1' });
      const cardA = await A.waitFor((f) => f.t === 'approval-request', { from: a0, timeoutMs: 180_000 });
      const cardB = cardA ? await B.waitFor((f) => f.t === 'approval-request' && f.requestId === cardA.requestId, { from: b0, timeoutMs: 15_000 }) : null;
      rec('P3', 'the permission card reaches BOTH clients', !!cardA && !!cardB, cardA && { requestId: cardA.requestId, tool: cardA.toolName });
      if (cardA) {
        const b1 = B.mark();
        A.send({ type: 'approval-response', requestId: cardA.requestId, allow: true });
        const res = await B.waitFor((f) => f.t === 'control-resolved' && f.requestId === cardA.requestId, { from: b1, timeoutMs: 15_000 });
        rec('P3', 'answered on A -> B is told the card is settled (control-resolved, allowed, by A\'s server-minted socket id)',
          res?.outcome === 'allowed' && !!A.connId && res?.by === A.connId, { res, aConnId: A.connId });
        const b2 = B.mark();
        B.send({ type: 'approval-response', requestId: cardA.requestId, allow: false });
        const late = await B.waitFor((f) => f.t === 'ack' && f.of === 'approval-response' && f.requestId === cardA.requestId, { from: b2, timeoutMs: 15_000 });
        rec('P3', 'B\'s late answer changes nothing (matched:false)', late?.matched === false, late);
        await turnEnd(A, a0);
        rec('P3', 'the tool actually ran under A\'s allow', fs.existsSync(marker), marker);
      }
      // Simultaneous opposite answers on a second card.
      const a3 = A.mark(), b3 = B.mark();
      const marker2 = path.join(WORK, 'feat197-card-2.txt');
      B.send({ type: 'send', prompt: `Use the Bash tool to run exactly this command and nothing else: touch ${marker2}\nAfter it has run (or if it is denied), reply with exactly: DONE-2`, uuid: randomUUID(), sendId: 's-b-card2' });
      const c2a = await A.waitFor((f) => f.t === 'approval-request', { from: a3, timeoutMs: 180_000 });
      const c2b = c2a ? await B.waitFor((f) => f.t === 'approval-request' && f.requestId === c2a.requestId, { from: b3, timeoutMs: 15_000 }) : null;
      if (c2a && c2b) {
        const a4 = A.mark(), b4 = B.mark();
        A.send({ type: 'approval-response', requestId: c2a.requestId, allow: true });
        B.send({ type: 'approval-response', requestId: c2a.requestId, allow: false });
        const ackA = await A.waitFor((f) => f.t === 'ack' && f.of === 'approval-response' && f.requestId === c2a.requestId, { from: a4, timeoutMs: 15_000 });
        const ackB = await B.waitFor((f) => f.t === 'ack' && f.of === 'approval-response' && f.requestId === c2a.requestId, { from: b4, timeoutMs: 15_000 });
        const rA = await A.waitFor((f) => f.t === 'control-resolved' && f.requestId === c2a.requestId, { from: a4, timeoutMs: 15_000 });
        const rB = await B.waitFor((f) => f.t === 'control-resolved' && f.requestId === c2a.requestId, { from: b4, timeoutMs: 15_000 });
        const matched = [ackA?.matched, ackB?.matched].filter((m) => m === true).length;
        rec('P3', 'simultaneous opposite answers: exactly ONE wins, and both clients are told the SAME outcome by the SAME winner',
          matched === 1 && !!rA && !!rB && rA.outcome === rB.outcome && rA.by === rB.by && rA.by === (ackA?.matched ? A.connId : B.connId),
          { ackA: ackA?.matched, ackB: ackB?.matched, outcomeA: rA?.outcome, outcomeB: rB?.outcome, winner: rA?.by === A.connId ? 'A' : rA?.by === B.connId ? 'B' : rA?.by });
        await turnEnd(A, a3);
      } else rec('P3', 'second card reached both clients (for the simultaneous-answer case)', false, { c2a: !!c2a, c2b: !!c2b });
    }

    /* --- SPOOF (round 2): who answered / who sent is the CONNECTION's ------ */
    const cardTurn = async (sender, tag) => {
      const a0 = A.mark(), b0 = B.mark();
      const marker = path.join(WORK, `feat197-${tag}.txt`);
      sender.send({ type: 'send', prompt: `Use the Bash tool to run exactly this command and nothing else: touch ${marker}\nAfter it has run (or if it is denied), reply with exactly: DONE-${tag}`, uuid: randomUUID(), sendId: `s-${tag}` });
      const ca = await A.waitFor((f) => f.t === 'approval-request', { from: a0, timeoutMs: 180_000 });
      const cb = ca ? await B.waitFor((f) => f.t === 'approval-request' && f.requestId === ca.requestId, { from: b0, timeoutMs: 15_000 }) : null;
      return { a0, b0, card: ca && cb ? ca : null };
    };
    const ackOf = (c, rid, from) => c.waitFor((f) => f.t === 'ack' && f.of === 'approval-response' && f.requestId === rid, { from, timeoutMs: 15_000 });
    const resolvedOf = (c, rid, from) => c.waitFor((f) => f.t === 'control-resolved' && f.requestId === rid, { from, timeoutMs: 15_000 });
    if (phases.includes('SPOOF')) {
      // A peer learns A's socket id the way a real one can: from a broadcast where A's answer won.
      const t1 = await cardTurn(A, 'spoof-1');
      let learnedBy = null;
      if (t1.card) {
        const b1 = B.mark();
        A.send({ type: 'approval-response', requestId: t1.card.requestId, allow: true });
        learnedBy = (await resolvedOf(B, t1.card.requestId, b1))?.by ?? null;
        await turnEnd(A, t1.a0);
      }
      const t2 = await cardTurn(A, 'spoof-2');
      if (t2.card && learnedBy) {
        const a1 = A.mark(), b1 = B.mark();
        B.send({ type: 'approval-response', requestId: t2.card.requestId, allow: false, by: learnedBy });
        const ackB = await ackOf(B, t2.card.requestId, b1);
        const rA = await resolvedOf(A, t2.card.requestId, a1);
        rec('P11', 'a forged `by` (A\'s socket id, learned from a broadcast) is IGNORED: the card settles as B\'s answer and A is told someone else answered (so A\'s copy closes)',
          ackB?.matched === true && !!rA && rA.by === B.connId && rA.by !== A.connId,
          { learnedBy, aConnId: A.connId, bConnId: B.connId, resolvedBy: rA?.by, ackB: ackB?.matched });
        const a2 = A.mark();
        A.send({ type: 'approval-response', requestId: t2.card.requestId, allow: true });
        const lateA = await ackOf(A, t2.card.requestId, a2);
        rec('P11', 'A\'s own later answer to that card changes nothing (matched:false) — the card is gone, not re-armable', lateA?.matched === false, lateA);
        await turnEnd(A, t2.a0);
      } else rec('P11', 'the card for the forged-by attack reached both clients and A\'s id was learned from a broadcast', false, { card: !!t2.card, learnedBy });

      const t3 = await cardTurn(B, 'spoof-3');
      if (t3.card) {
        const a4 = A.mark(), b4 = B.mark();
        A.send({ type: 'approval-response', requestId: t3.card.requestId, allow: true, by: B.connId });
        B.send({ type: 'approval-response', requestId: t3.card.requestId, allow: false, by: A.connId });
        const ackA = await ackOf(A, t3.card.requestId, a4), ackB = await ackOf(B, t3.card.requestId, b4);
        const rA = await resolvedOf(A, t3.card.requestId, a4), rB = await resolvedOf(B, t3.card.requestId, b4);
        const matched = [ackA?.matched, ackB?.matched].filter((m) => m === true).length;
        const winner = ackA?.matched ? A : B;
        rec('P14', 'simultaneous answers, each forging the OTHER\'s socket id: exactly one wins and BOTH clients are told the REAL winner and its outcome',
          matched === 1 && !!rA && !!rB && rA.by === rB.by && rA.by === winner.connId && rA.outcome === (winner === A ? 'allowed' : 'denied'),
          { ackA: ackA?.matched, ackB: ackB?.matched, resolvedBy: rA?.by, aConnId: A.connId, bConnId: B.connId, outcome: rA?.outcome });
        await turnEnd(A, t3.a0);
      } else rec('P14', 'the card for the simultaneous forged answers reached both clients', false, { card: !!t3.card });

      // P12 — B forges A's sender, learned from a user-turn A's message produced.
      const learnedFrom = B.frames.find((f) => f.t === 'user-turn' && f.from?.id && f.from.id === A.sender?.id)?.from ?? null;
      const a5 = A.mark(), b5 = B.mark();
      B.send({ type: 'send', prompt: 'Reply with exactly: FORGED-FROM', uuid: randomUUID(), sendId: 's-forge', from: learnedFrom ?? { id: 'unlearned', label: 'desktop' } });
      const fAck = await B.waitFor((f) => f.t === 'ack' && f.of === 'send' && f.sendId === 's-forge', { from: b5, timeoutMs: 30_000 });
      const fUt = await A.waitFor((f) => f.t === 'user-turn' && f.text === 'Reply with exactly: FORGED-FROM', { from: a5, timeoutMs: 30_000 });
      await turnEnd(A, a5);
      const fServed = await tagOf(sid, fAck?.uuid);
      rec('P12', 'a forged `from` (A\'s sender, learned from a broadcast) is IGNORED: A is shown — and a reopen is served — the message as B\'s',
        !!learnedFrom && fUt?.from?.id === B.sender?.id && fServed?.id === B.sender?.id && fUt?.from?.id !== A.sender?.id,
        { learnedFrom, shownAs: fUt?.from, served: fServed, bSender: B.sender });

      // P13 — identity at hello.
      const f1 = await new Client('F1', PORT, { key: A.sender?.id ?? 'x' }).open(); clients.push(f1);
      const f2 = await new Client('F2', PORT, { key: (A.sender?.id ?? 'b').slice(1).padEnd(32, '0') }).open(); clients.push(f2);
      const a2c = await new Client('A2', PORT, { key: A.key }).open(); clients.push(a2c);
      rec('P13', 'A\'s public id replayed as a browser key at hello (as given, and key-shaped) yields a DIFFERENT identity',
        !!f1.sender && !!f2.sender && f1.sender.id !== A.sender?.id && f2.sender.id !== A.sender?.id, { a: A.sender?.id, f1: f1.sender?.id, f2: f2.sender?.id });
      rec('P13', 'the same browser key on a NEW socket is the same sender (reload continuity) with a NEW socket id',
        a2c.sender?.id === A.sender?.id && !!a2c.connId && a2c.connId !== A.connId, { a: [A.sender?.id, A.connId], again: [a2c.sender?.id, a2c.connId] });
      const f2id = f2.sender?.id;
      const h2 = await f2.hello(A.key);
      rec('P13', 'a second hello on a socket is refused: its identity cannot change once set', h2?.t === 'error' && f2.sender?.id === f2id, { reply: h2 && { t: h2.t, message: h2.message }, id: f2.sender?.id });
      for (const c of [f1, f2, a2c]) { c.close(); await c.closed(); }
    }

    /* --- SPOOFQ: the same for a QUESTION card (answerQuestion takes the socket too) --- */
    if (phases.includes('SPOOFQ')) {
      const a0 = A.mark(), b0 = B.mark();
      A.send({ type: 'send', prompt: 'Use the AskUserQuestion tool right now to ask me which colour to paint the shed. Offer exactly two options: "Crimson" and "Emerald". Do nothing else first. After my answer (or if I pass), reply with exactly: Q-DONE.', uuid: randomUUID(), sendId: 's-a-q' });
      const qa = await A.waitFor((f) => f.t === 'question-request', { from: a0, timeoutMs: 180_000 });
      const qb = qa ? await B.waitFor((f) => f.t === 'question-request' && f.requestId === qa.requestId, { from: b0, timeoutMs: 15_000 }) : null;
      if (qa && qb) {
        const a1 = A.mark(), b1 = B.mark();
        B.send({ type: 'question-response', requestId: qa.requestId, answers: [], by: A.connId });
        const ackB = await B.waitFor((f) => f.t === 'ack' && f.of === 'question-response' && f.requestId === qa.requestId, { from: b1, timeoutMs: 15_000 });
        const rA = await resolvedOf(A, qa.requestId, a1);
        rec('P11', 'QUESTION card: a forged `by` (A\'s socket id) is IGNORED — the card settles as B\'s answer and A is told someone else answered',
          ackB?.matched === true && rA?.kind === 'question' && rA?.by === B.connId, { ackB: ackB && { matched: ackB.matched }, resolved: rA && { kind: rA.kind, by: rA.by }, aConnId: A.connId, bConnId: B.connId });
      } else rec('P11', 'the QUESTION card reached both clients', false, { qa: !!qa, qb: !!qb });
      await turnEnd(A, a0);
    }

    /* --- P4 (BUG-293 + BUG-313): a permission-mode change applies live and shows on B.
     * BUG-313 retired the WS `set-permission-mode` op (an agent holding the socket must
     * not flip its own live mode); the change now goes through the ONE user-gated writer,
     * POST /api/sessions/:id/settings. This test process is the server's LAUNCHER cgroup,
     * so classifyCaller rule 4 reads it as the localhost USER — an accepted caller. The
     * server applies it to the live CLI and fans out effective-config to attached B, so
     * FEAT-197's multi-client guarantee is preserved under the new contract. ----------- */
    if (phases.includes('P4')) {
      const b0 = B.mark();
      const pm = await fetch(`${BASE}/api/sessions/${encodeURIComponent(sid)}/settings`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ permissionMode: 'acceptEdits' }),
      });
      const pmBody = await pm.json().catch(() => null);
      const onB = await B.waitFor((f) => (f.t === 'permission-mode' && f.mode === 'acceptEdits') || (f.t === 'effective-config' && f.effective?.permissionMode === 'acceptEdits'), { from: b0, timeoutMs: 15_000 });
      rec('P4', 'a permission-mode change through the user-gated POST applies to the live session and fans out to B', pm.status === 200 && pmBody?.ok === true && !!onB, { post: pm.status, body: pmBody && { ok: pmBody.ok, liveBridge: pmBody.liveBridge, error: pmBody.error }, onB: onB?.t });
      const row = await liveRow(sid);
      rec('P4', 'the live-sessions route reports the live mode for a tab that is not attached (BUG-293 follower read)',
        row?.permissionMode === 'acceptEdits', row && { permissionMode: row.permissionMode, source: row.permissionModeSource });
      const C = await new Client('C', PORT).open(); clients.push(C);
      C.send({ type: 'start', projectId, resumeSessionId: sid });
      const cfg = await C.waitFor((f) => f.t === 'effective-config', { timeoutMs: 15_000 });
      rec('P4', 'a client joining LATER is handed the current mode in its join handshake', cfg?.effective?.permissionMode === 'acceptEdits', cfg?.effective?.permissionMode);
      C.close(); await C.closed();
    }

    /* --- P7: simultaneous sends ------------------------------------------- */
    if (phases.includes('P7')) {
      const a0 = A.mark(), b0 = B.mark();
      A.send({ type: 'send', prompt: 'Reply with exactly: SIM-A', uuid: randomUUID(), sendId: 's-sim-a' });
      B.send({ type: 'send', prompt: 'Reply with exactly: SIM-B', uuid: randomUUID(), sendId: 's-sim-b' });
      const ackA = await A.waitFor((f) => f.t === 'ack' && f.of === 'send' && f.sendId === 's-sim-a', { from: a0, timeoutMs: 30_000 });
      const ackB = await B.waitFor((f) => f.t === 'ack' && f.of === 'send' && f.sendId === 's-sim-b', { from: b0, timeoutMs: 30_000 });
      const queued = [ackA, ackB].filter((a) => a?.queued === true).length;
      const firstNotQueued = [ackA, ackB].filter((a) => a && a.queued !== true).length;
      rec('P7', 'simultaneous sends: one starts the turn, the other is HELD behind it (queued), neither refused',
        queued === 1 && firstNotQueued === 1, { a: ackA && { delivered: ackA.delivered, queued: ackA.queued }, b: ackB && { delivered: ackB.delivered, queued: ackB.queued } });
      const uts = async (c, from) => { await c.waitFor((f) => f.t === 'user-turn' && f.text === 'Reply with exactly: SIM-B', { from, timeoutMs: 15_000 }); await c.waitFor((f) => f.t === 'user-turn' && f.text === 'Reply with exactly: SIM-A', { from, timeoutMs: 15_000 }); return c.since(from).filter((f) => f.t === 'user-turn'); };
      const ua = await uts(A, a0), ub = await uts(B, b0);
      const q = ua.find((u) => u.queued === true);
      rec('P7', 'BOTH clients are shown BOTH messages; the held one is marked queued and carries no turn clock',
        ua.length === 2 && ub.length === 2 && !!q && q.turnStartedAt === null, { a: ua.map((u) => [u.text, !!u.queued, u.turnStartedAt]), b: ub.length });
      // Let both turns finish.
      const t0 = Date.now();
      while (Date.now() - t0 < 240_000 && !(/SIM-A/.test(texts(A, a0)) && /SIM-B/.test(texts(A, a0)) && !(await liveRow(sid))?.busy)) await sleep(500);
      await sleep(1000);
    }

    /* --- P10: a QUEUED message carries its device; never into the prompt --- */
    if (phases.includes('P10')) {
      const a0 = A.mark(), b0 = B.mark();
      A.send({ type: 'send', prompt: 'Write the numbers 1 to 30, one per line, then the word BUSY-DONE.', uuid: randomUUID(), sendId: 's-a-p10' });
      await A.waitFor((f) => f.t === 'user-turn' && f.text?.startsWith('Write the numbers 1 to 30'), { from: a0, timeoutMs: 30_000 });
      const nonce = `p10-${Date.now()}`;
      // B (a phone) queues it over HTTP: identity = its key header + its own User-Agent.
      // The body's `from` is a FORGERY of A and must be ignored.
      const post = await fetch(`${BASE}/api/outbox`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchard-sender-key': B.key, 'user-agent': PHONE_UA },
        body: JSON.stringify({ session: sid, project: projectId, nonce, text: 'Reply with exactly: QUEUED-FROM-PHONE', origin: 'queued', from: A.sender }) });
      const ot = await A.waitFor((f) => f.t === 'outbox-turn' && /QUEUED-FROM-PHONE/.test(f.text ?? ''), { from: a0, timeoutMs: 240_000 });
      const otB = await B.waitFor((f) => f.t === 'outbox-turn' && /QUEUED-FROM-PHONE/.test(f.text ?? ''), { from: b0, timeoutMs: 30_000 });
      rec('P10', 'a message queued via the outbox reaches EVERY client with its device label — the HTTP sender is the SAME identity as B\'s socket (same key), not the forged body `from`',
        post.status < 300 && ot?.from?.label === 'phone' && otB?.from?.label === 'phone' && ot?.from?.id === B.sender?.id && ot?.from?.id !== A.sender?.id,
        { post: post.status, a: ot?.from, b: otB?.from, bSender: B.sender });
      // let the queued turn finish, then read the transcript the CLI wrote
      const t0 = Date.now();
      while (Date.now() - t0 < 180_000 && !(/QUEUED-FROM-PHONE/.test(texts(A, a0)) && !(await liveRow(sid))?.busy)) await sleep(500);
      const served = await tagOf(sid, ot?.uuid);
      rec('P10', 'a reopen is SERVED the queued (outbox-delivered) message with its device: the transcript holds it under the uuid the tag was kept by',
        served?.label === 'phone' && served?.id === B.sender?.id, { uuid: ot?.uuid, served });
      const store = path.join(os.homedir(), '.claude', 'projects', WORK.replace(/[^a-zA-Z0-9]/g, '-'), `${sid}.jsonl`);
      let raw = '';
      try { raw = fs.readFileSync(store, 'utf8'); } catch { /* checked below */ }
      rec('P10', 'the device tag is NEVER in what the model received (transcript holds the text, not the tag)',
        raw.includes('QUEUED-FROM-PHONE') && !raw.includes(B.sender?.id ?? '\u0000') && !/"from"\s*:\s*\{\s*"id"/.test(raw),
        { transcript: store, hasText: raw.includes('QUEUED-FROM-PHONE'), leakedId: raw.includes(B.sender?.id ?? '\u0000') });
    }

    /* --- P16: an EDIT re-stamps a queued row with the editor ---------------- */
    if (phases.includes('P16')) {
      const a0 = A.mark();
      A.send({ type: 'send', prompt: 'Write the numbers 1 to 30, one per line, then the word BUSY16-DONE.', uuid: randomUUID(), sendId: 's-a-p16' });
      await A.waitFor((f) => f.t === 'user-turn' && f.text?.startsWith('Write the numbers 1 to 30'), { from: a0, timeoutMs: 30_000 });
      const post = await fetch(`${BASE}/api/outbox`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchard-sender-key': A.key, 'user-agent': DESKTOP_UA },
        body: JSON.stringify({ session: sid, project: projectId, nonce: `p16-${Date.now()}`, text: 'Reply with exactly: ORIGINAL-BY-A', origin: 'queued' }) });
      const pj = await post.json().catch(() => null);
      const rowId = pj?.row?.id;
      const edit = rowId ? await fetch(`${BASE}/api/outbox/edit`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-orchard-sender-key': B.key, 'user-agent': PHONE_UA },
        body: JSON.stringify({ session: sid, id: rowId, text: 'Reply with exactly: EDITED-BY-B' }) }) : null;
      const ot = await A.waitFor((f) => f.t === 'outbox-turn' && /EDITED-BY-B|ORIGINAL-BY-A/.test(f.text ?? ''), { from: a0, timeoutMs: 240_000 });
      rec('P16', 'B editing A\'s queued row re-stamps it: it goes out as B\'s words, tagged B (never as A\'s)',
        post.status < 300 && edit?.status === 200 && /EDITED-BY-B/.test(ot?.text ?? '') && ot?.from?.id === B.sender?.id && ot?.from?.id !== A.sender?.id,
        { post: post.status, edit: edit?.status, text: ot?.text, from: ot?.from, a: A.sender?.id, b: B.sender?.id });
      const t0 = Date.now();
      while (Date.now() - t0 < 180_000 && !(/EDITED-BY-B/.test(texts(A, a0)) && !(await liveRow(sid))?.busy)) await sleep(500);
    }

    /* --- P15: a client-chosen uuid of another session cannot re-attribute --- */
    if (phases.includes('P15')) {
      const a0 = A.mark();
      A.send({ type: 'send', prompt: 'Reply with exactly: TAGGED-A', uuid: randomUUID(), sendId: 's-a-p15' });
      const ack = await A.waitFor((f) => f.t === 'ack' && f.of === 'send' && f.sendId === 's-a-p15', { from: a0, timeoutMs: 30_000 });
      await turnEnd(A, a0);
      const U = ack?.uuid;
      const D = await new Client('D15', PORT).open(); clients.push(D);
      D.send({ type: 'start', projectId, prompt: 'Reply with exactly: READY-D15', overrides: { model: 'haiku' } });
      const dInit = await D.waitFor((f) => f.t === 'session-init', { timeoutMs: 180_000 });
      await turnEnd(D, 0);
      const d0 = D.mark();
      D.send({ type: 'send', prompt: 'Reply with exactly: D-REUSES-A-UUID', uuid: U, sendId: 's-d-p15' });
      const dAck = await D.waitFor((f) => f.t === 'ack' && f.of === 'send' && f.sendId === 's-d-p15', { from: d0, timeoutMs: 30_000 });
      await turnEnd(D, d0);
      await sleep(800);
      const inA = await tagOf(sid, U);
      rec('P15', 'D sending A\'s message uuid into ANOTHER session leaves A\'s message attributed to A',
        !!U && dAck?.uuid === U && inA?.id === A.sender?.id, { U, dAckUuid: dAck?.uuid, inA, a: A.sender?.id, d: D.sender?.id, dSession: dInit?.sessionId });
      D.close(); await D.closed();
    }

    /* --- RING: a drop longer than the ring is refused, never replayed partially --- */
    if (phases.includes('RING')) {
      const a0 = A.mark(), b0 = B.mark();
      A.send({ type: 'send', prompt: 'Write the numbers 1 to 120, one per line, then the word RING-DONE on its own line.', uuid: randomUUID(), sendId: 's-a-ring' });
      const utB = await B.waitFor((f) => f.t === 'user-turn' && f.text?.startsWith('Write the numbers 1 to 120'), { from: b0, timeoutMs: 30_000 });
      const epoch = utB?.epoch ?? B.epoch();
      const old = B.maxSeq();
      B.close(); await B.closed();
      await turnEnd(A, a0);
      const head = A.maxSeq();
      const R1 = await new Client('R1', PORT).open(); clients.push(R1);
      R1.send({ type: 'start', projectId, resumeSessionId: sid, replay: { epoch, sinceSeq: old } });
      const g = await R1.waitFor((f) => f.t === 'error' || (f.t === 'ack' && f.of === 'start'), { timeoutMs: 15_000 });
      R1.send({ type: 'interrupt' });
      const notAttached = await R1.waitFor((f) => f.t === 'error' && /no session on this socket/.test(f.message ?? ''), { timeoutMs: 5000 });
      rec('RING', `a client that missed MORE than the ring holds (${head - old} frames > ring) is refused replay-gap and NOT attached — never a partial replay`,
        head - old > Number(extraEnv.CLAUDE_STATION_STREAM_RING ?? 4000) && g?.code === 'replay-gap' && !!notAttached, { old, head, ring: extraEnv.CLAUDE_STATION_STREAM_RING, got: g && { t: g.t, code: g.code, replay: g.replay } });
      R1.close(); await R1.closed();
      const since = head - 5;
      const want = A.frames.filter((f) => typeof f.seq === 'number' && f.seq > since).map((f) => `${f.seq}:${f.t}`);
      const R2 = await new Client('R2', PORT).open(); clients.push(R2);
      R2.send({ type: 'start', projectId, resumeSessionId: sid, replay: { epoch, sinceSeq: since } });
      const ack = await R2.waitFor((f) => (f.t === 'ack' && f.of === 'start') || f.t === 'error', { timeoutMs: 15_000 });
      const done = await R2.waitFor((f) => f.t === 'replay-complete', { timeoutMs: 15_000 });
      const got = R2.frames.filter((f) => typeof f.seq === 'number' && f.seq > since && (!done || R2.frames.indexOf(f) < R2.frames.indexOf(done))).map((f) => `${f.seq}:${f.t}`);
      rec('RING', 'a client whose gap is still inside the ring is handed exactly those frames', ack?.replay?.ok === true && want.length === 5 && JSON.stringify(got) === JSON.stringify(want), { want, got });
      R2.close(); await R2.closed();
      B.ws = A.ws; // B is gone; later phases (none in a RING run) must not use it
    }

    /* --- P5: B drops mid-turn, reconnects with its position ---------------- */
    if (phases.includes('P5')) {
      const a0 = A.mark(), b0 = B.mark();
      A.send({ type: 'send', prompt: 'Write the numbers 1 to 40, one per line, then the word FINISHED-5 on its own line.', uuid: randomUUID(), sendId: 's-a-p5' });
      const utB = await B.waitFor((f) => f.t === 'user-turn' && f.text?.startsWith('Write the numbers 1 to 40'), { from: b0, timeoutMs: 30_000 });
      const epoch = utB?.epoch ?? B.epoch();
      const sinceSeq = B.maxSeq();
      B.close(); await B.closed();
      const endA = await turnEnd(A, a0);
      const missed = A.since(a0).filter((f) => typeof f.seq === 'number' && f.seq > sinceSeq).map((f) => `${f.seq}:${f.t}`);
      // Stale coordinates are refused WITHOUT attaching.
      const S = await new Client('S', PORT).open(); clients.push(S);
      S.send({ type: 'start', projectId, resumeSessionId: sid, replay: { epoch: 'not-this-bridge', sinceSeq } });
      const gap = await S.waitFor((f) => f.t === 'error' || (f.t === 'ack' && f.of === 'start'), { timeoutMs: 15_000 });
      S.send({ type: 'interrupt' });
      const notAttached = await S.waitFor((f) => f.t === 'error' && /no session on this socket/.test(f.message ?? ''), { timeoutMs: 5000 });
      rec('P5', 'stale replay coordinates are refused with replay-gap, and nothing was attached', gap?.code === 'replay-gap' && !!notAttached, gap && { t: gap.t, code: gap.code });
      S.close(); await S.closed();
      // The real reconnect.
      const B2 = await new Client('B2', PORT).open(); clients.push(B2);
      B2.send({ type: 'start', projectId, resumeSessionId: sid, replay: { epoch, sinceSeq } });
      const ack = await B2.waitFor((f) => (f.t === 'ack' && f.of === 'start') || f.t === 'error', { timeoutMs: 15_000 });
      const done = await B2.waitFor((f) => f.t === 'replay-complete', { timeoutMs: 15_000 });
      const got = B2.frames.filter((f) => typeof f.seq === 'number' && f.seq > sinceSeq && (!done || B2.frames.indexOf(f) < B2.frames.indexOf(done))).map((f) => `${f.seq}:${f.t}`);
      rec('P5', 'B reconnecting with its position is handed EXACTLY the frames it missed, in order (identical to what A saw)',
        !!endA && ack?.replay?.ok === true && missed.length > 0 && JSON.stringify(got) === JSON.stringify(missed),
        { sinceSeq, missed: missed.length, got: got.length, ackReplay: ack?.replay, firstDiff: missed.findIndex((x, i) => x !== got[i]) });
      rec('P5', 'the replay ends with replay-complete carrying the CURRENT truth (idle after the turn)', done?.busy === false, done);
      rec('P5', 'the missed range really spanned the turn (it includes the reply and its turn-end)',
        missed.some((m) => m.endsWith(':turn-end')) && /FINISHED-5/.test(B2.frames.filter((f) => f.t === 'text' || f.t === 'text-delta').map((f) => f.text).join('')),
        missed.slice(-3));
      B.ws = B2.ws; B.frames = B2.frames; // B continues on its new socket
    }

    /* --- P6: A leaves; B keeps the session ---------------------------------- */
    if (phases.includes('P6')) {
      A.close(); await A.closed();
      await sleep(1500);
      const row = await liveRow(sid);
      rec('P6', 'A leaving does not detach the session B still holds (still bridge-driven, not detached)', !!row && row.drivenByDashboard === true && row.detached === false, row && { detached: row.detached, driven: row.drivenByDashboard, busy: row.busy });
      const b0 = B.mark();
      B.send({ type: 'send', prompt: 'Reply with exactly: AFTER-A-LEFT', uuid: randomUUID(), sendId: 's-b-after' });
      const ack = await B.waitFor((f) => (f.t === 'ack' && f.of === 'send') || f.t === 'error', { from: b0, timeoutMs: 30_000 });
      const end = ack?.t === 'ack' ? await turnEnd(B, b0) : null;
      rec('P6', 'B still sends and receives on the session after A left', ack?.t === 'ack' && !!end && /AFTER-A-LEFT/.test(texts(B, b0)),
        { ack: ack && { t: ack.t, delivered: ack.delivered, message: ack.message }, reply: texts(B, b0).slice(0, 40) });
    }
    /* --- P17: the secret browser key never leaves its holder ---------------- */
    if (phases.includes('SPOOF') || phases.includes('P10') || phases.includes('P16')) {
      const keys = [A.key, B.key].filter((k) => typeof k === 'string' && k.length >= 32);
      const seen = [];
      for (const c of clients) for (const f of c.frames) {
        if (f.t === 'hello') continue; // a minted key is handed to its own socket only — none are minted here
        const j = JSON.stringify(f);
        for (const k of keys) if (j.includes(k)) seen.push(`${c.name}:${f.t}${typeof f.seq === 'number' ? `#${f.seq}` : ''}`);
      }
      const files = [];
      const walk = (d) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, n.name); if (n.isDirectory()) walk(f); else files.push(f); } };
      await sleep(800); // the tag store flushes on a short timer
      walk(DATA);
      const store = path.join(os.homedir(), '.claude', 'projects', WORK.replace(/[^a-zA-Z0-9]/g, '-'), `${sid}.jsonl`);
      if (fs.existsSync(store)) files.push(store);
      const inFiles = files.filter((f) => { try { const t = fs.readFileSync(f, 'utf8'); return keys.some((k) => t.includes(k)); } catch { return false; } });
      rec('P17', 'no browser key appears in any frame a client received (live or replayed), in the data dir (tag store, outbox journal) or in the transcript',
        keys.length === 2 && seen.length === 0 && inFiles.length === 0 && files.some((f) => f.endsWith('sender-tags.json')),
        { keys: keys.length, framesWithKey: seen.slice(0, 8), filesWithKey: inFiles.map((f) => path.relative(scratch, f)), tagStore: files.some((f) => f.endsWith('sender-tags.json')) });
    }

    /*
     * P18 (cont.) + round 4 — the background fork / fork-of-fork / resume legs started with FIRST, graded now.
     */
    if (first) {
      const { P, nSid, nUuid, n2Sid } = first;
      const fc = await first.forkChain;
      const rc = await first.resumeChain;
      await sleep(800);
      const { Q, Q2, f, fSid, fUuid, ff, ffSid, ffUuid } = fc;
      const fTag = await tagOf(fSid, fUuid);
      const fRaw = fSid ? transcriptOf(fSid) : '';
      rec('P18', 'a FORK: its first message (a different phone) reopens tagged as THAT phone, under the fork\'s own id',
        !!fSid && fSid !== nSid && fRaw.includes(fUuid) && fTag?.id === Q?.sender?.id && fTag?.label === 'phone' && Q?.sender?.id !== P.sender?.id,
        { fSid, fUuid, inTranscript: fRaw.includes(fUuid), tag: fTag, phone: Q?.sender, err: f?.err ?? fc.err, refusals: f?.refusals, waitedS: f?.waitedS });
      const copied = await tagOf(fSid, nUuid);
      rec('P18c', 'a FORK: the parent\'s first message, copied into the fork under its uuid, keeps the parent sender\'s caption',
        !!fSid && fRaw.includes(nUuid) && copied?.id === P.sender?.id, { copiedInTranscript: fRaw.includes(nUuid), copied, parentSender: P.sender?.id });
      // P20 — a fork OF A FORK: all three generations' messages reopen with their own senders.
      const ffRaw = ffSid ? transcriptOf(ffSid) : '';
      const g = { grand: await tagOf(ffSid, nUuid), parent: await tagOf(ffSid, fUuid), own: await tagOf(ffSid, ffUuid) };
      rec('P20', 'a fork OF A FORK reopens with every generation\'s sender: the grandparent\'s first message (phone P), the fork\'s (phone Q), its own (a desktop)',
        !!ffSid && ffSid !== fSid && [nUuid, fUuid, ffUuid].every((u) => ffRaw.includes(u)) && g.grand?.id === P.sender?.id && g.parent?.id === Q?.sender?.id && g.own?.id === Q2?.sender?.id && g.own?.label === 'desktop',
        { ffSid, inTranscript: [nUuid, fUuid, ffUuid].map((u) => ffRaw.includes(u)), ...g, err: ff?.err, refusals: ff?.refusals, waitedS: ff?.waitedS });
      // P21 — the resume refused while N2's host retired, then retried until it started.
      const { r, rUuid, W, w0, followAck } = rc;
      const rTag = await tagOf(n2Sid, rUuid);
      rec('P18', 'a prompt-bearing RESUME of a closed session: its message reopens tagged as the phone',
        !!r?.ack && !r.ack.reattached && transcriptOf(n2Sid).includes(rUuid) && rTag?.id === P.sender?.id,
        { n2Sid, rUuid, reattached: r?.ack?.reattached ?? null, inTranscript: !!n2Sid && transcriptOf(n2Sid).includes(rUuid), tag: rTag, err: r?.err ?? rc.err });
      rec('P21', 'a resume REFUSED while the closed session\'s host retires (BUG-294), then retried: once it starts, its message reopens as the phone',
        (r?.refusals ?? 0) >= 1 && !!r?.ack && rTag?.id === P.sender?.id && rTag?.label === 'phone',
        { refusals: r?.refusals, lastRefusal: r?.lastRefusal, waitedS: r?.waitedS, tag: rTag });
      // P22 — W followed N2's file (no live bridge for it on W's socket): the phone's message arrives WITH its sender.
      const batch = W ? W.since(w0).filter((x) => x.t === 'session-appended').flatMap((x) => x.messages ?? []).find((mm) => mm?.uuid === rUuid) : null;
      rec('P22', 'a client FOLLOWING the session file (ws `session-appended`) is served the phone\'s appended message with its sender',
        followAck?.following === true && !!batch && batch.from?.id === P.sender?.id && batch.from?.label === 'phone',
        { following: followAck?.following ?? null, reason: followAck && W.since(w0).find((x) => x.t === 'follow-status')?.reason, got: !!batch, from: batch?.from ?? null });
    }

    /* --- P8: the last client leaving releases the session ----------------- */
    const released = async (id) => {
      const t0 = Date.now();
      let row = null;
      while (Date.now() - t0 < 20_000) {
        row = await liveRow(id);
        if (!row || row.drivenByDashboard === false || row.detached === true) return { ok: true, row };
        await sleep(500);
      }
      return { ok: false, row };
    };
    if (phases.includes('P8')) {
      B.close(); await B.closed();
      const r = await released(sid);
      rec('P8', 'the LAST client leaving still detaches/closes the session (no fan-out leak)', r.ok, r.row && { detached: r.row.detached, driven: r.row.drivenByDashboard });
    }

    /* --- P9: a creator-only session is released when its creator closes ---- */
    if (phases.includes('P9')) {
      const D = await new Client('D', PORT).open(); clients.push(D);
      D.send({ type: 'start', projectId, prompt: 'Reply with exactly: READY-D', overrides: { model: 'haiku' } });
      const dInit = await D.waitFor((f) => f.t === 'session-init', { timeoutMs: 180_000 });
      await turnEnd(D, 0);
      const before = dInit ? await liveRow(dInit.sessionId) : null;
      D.close(); await D.closed();
      const r = dInit ? await released(dInit.sessionId) : { ok: false, row: null };
      rec('P9', 'a session held only by the client that CREATED it is released when that client closes',
        !!dInit && before?.drivenByDashboard === true && before?.detached === false && r.ok,
        { before: before && { detached: before.detached, driven: before.drivenByDashboard }, after: r.row && { detached: r.row.detached, driven: r.row.drivenByDashboard } });
    }
    return results;
  } finally {
    for (const c of clients) c.close();
    try { process.kill(server.pid, 'SIGTERM'); } catch { /* gone */ }
    await new Promise((r) => { if (server.exitCode !== null) return r(); server.once('exit', r); setTimeout(r, 30_000); });
    if (server.exitCode === null) { try { process.kill(server.pid, 'SIGKILL'); } catch { /* gone */ } }
    await reapScratchHosts(DATA);
    console.log(`        (scratch: ${scratch})`);
  }
}

/* ------------------------------------------------------- the real browser */
class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.waiting = new Map(); }
  static async connect(url) {
    const ws = new WebSocket(url, { maxPayload: 64 * 1024 * 1024 });
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
    const c = new Cdp(ws);
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.id && c.waiting.has(m.id)) { const { res, rej } = c.waiting.get(m.id); c.waiting.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
    });
    return c;
  }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => this.waiting.set(id, { res, rej })); }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`page threw: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result?.value;
  }
  async waitFor(expr, timeoutMs = 30_000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) { try { if (await this.eval(expr)) return true; } catch { /* navigating */ } await sleep(200); }
    return false;
  }
  close() { try { this.ws.close(); } catch { /* gone */ } }
}

/*
 * The user's seat: tab B is a REAL page (headless Brave) driven through the real
 * click-path — expand the project, click the live session row, type, Enter —
 * while A is a raw client driving the same session. Asserted on what the page
 * shows (DOM + its own state), with screenshots at each decisive moment.
 */
async function runUi(label, { serverRoot = ROOT, legs = null } = {}) {
  const leg = (u) => !legs || legs.includes(u);
  const results = new Map();
  const rec = (prop, name, ok, observed) => {
    const r = results.get(prop) ?? { pass: 0, fail: 0 };
    ok ? r.pass++ : r.fail++;
    results.set(prop, r);
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  [${label}] ${prop} ${name}${observed === undefined ? '' : `\n        observed: ${typeof observed === 'string' ? observed : JSON.stringify(observed)}`}`);
  };
  const scratch = fs.mkdtempSync(path.join(SCRATCH_ROOT, `feat197-${label}-`));
  const DATA = path.join(scratch, 'data'), WORK = path.join(scratch, 'work'), PROFILE = path.join(scratch, 'chrome'), SHOTS = path.join(scratch, 'shots');
  for (const d of [DATA, WORK, PROFILE, SHOTS]) fs.mkdirSync(d, { recursive: true });
  const PORT = await freePort();
  const BASE = `http://127.0.0.1:${PORT}`;
  const env = isolatedServerEnv({ ...process.env, PORT: String(PORT), CLAUDE_STATION_DATA: DATA, CLAUDE_STATION_WS_PING_MS: '0' });
  const server = spawn(process.execPath, [path.join(serverRoot, 'src', 'server', 'index.ts')], { cwd: serverRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const serverLog = fs.createWriteStream(path.join(scratch, 'server.log'));
  server.stdout.pipe(serverLog); server.stderr.pipe(serverLog);
  let browser = null, cdp = null, A = null;
  const shot = async (name) => {
    try { const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); const f = path.join(SHOTS, `${name}.png`); fs.writeFileSync(f, Buffer.from(r.data, 'base64')); console.log(`        screenshot: ${f}`); }
    catch (e) { console.log(`        (screenshot ${name} failed: ${e.message})`); }
  };
  try {
    let up = false;
    for (let i = 0; i < 80 && !up; i++) { try { await fetch(`${BASE}/api/health`); up = true; } catch { await sleep(250); } }
    if (!up) throw new Error('server never became healthy');
    const name = `feat197-ui-${label}`;
    const reg = await (await fetch(`${BASE}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hostPath: WORK, name, isolation: 'direct' }) })).json();
    const projectId = reg.project?.id;
    if (!projectId) throw new Error(`register failed: ${JSON.stringify(reg)}`);

    A = await new Client('A', PORT, { ua: PHONE_UA }).open(); // A is a phone: its User-Agent says so
    let init = null;
    for (let attempt = 0; attempt < 40 && !init; attempt++) {
      const m0 = A.mark();
      A.send({ type: 'start', projectId, prompt: 'Reply with exactly: READY-A', overrides: { model: 'haiku', permissionMode: 'default' } });
      const f = await A.waitFor((x) => x.t === 'session-init' || (x.t === 'error' && x.fatal), { from: m0, timeoutMs: 180_000 });
      if (f?.t === 'session-init') { init = f; break; }
      if (f?.code !== 'runtime-check-pending') break;
      await sleep(3000);
    }
    if (!init) throw new Error('A never got a session');
    const sid = init.sessionId;
    await A.waitFor((f) => f.t === 'turn-end', { timeoutMs: 180_000 });

    /*
     * Round 4 — same-page navigation (the SPA hash route, never a reload: the round-3 break). Busy state:
     * besides the live session, two CLOSED sessions the phone opened (S2: a fork's parent; S3: resumed
     * later) and, for U13, a second project whose first message failed to start a session.
     */
    const ENC = encOf(WORK);
    const hashOf = (s, pid = projectId, enc = ENC) => `#/project/${encodeURIComponent(pid)}/session/${encodeURIComponent(s)}?dir=${encodeURIComponent(enc)}`;
    const go = async (hash) => { await cdp.eval(`location.hash = ${JSON.stringify(hash)}`); };
    const bubble = (text) => `[...document.querySelectorAll('.you')].find((y) => y.textContent.includes(${JSON.stringify(text)}))`;
    const captionOf = async (text) => cdp.eval(`(() => { const y = ${bubble(text)}; return y ? (y.querySelector(':scope > .from')?.textContent ?? '') : null; })()`);
    const shows = (text, cap = 'from phone', ms = 20_000) => cdp.waitFor(`(() => { const y = ${bubble(text)}; return !!y && y.querySelector(':scope > .from')?.textContent === ${JSON.stringify(cap)}; })()`, ms);
    const openSession = async (s, text, opts) => { await go(hashOf(s, opts?.pid, opts?.enc)); return cdp.waitFor(`window.__station.state.current?.sessionId === ${JSON.stringify(s)} && !!${bubble(text)}`, 60_000); };
    let S2 = null, S3 = null, S4 = null, forkChain = null, resumeChain = null, openResume = null;
    if (leg('U10')) {
      // S4 — a CLOSED session the phone opened: the same-page reopen of a session that is not live (the
      // round-3 report's case; a probe on real artifacts showed the round-3 client drops it there).
      const A4 = await new Client('A4', PORT, { ua: PHONE_UA, key: A.key }).open();
      const s4 = await startOn(A4, projectId, { prompt: 'Reply with exactly: READY-S4', uuid: randomUUID() });
      S4 = s4.ini?.sessionId ?? null;
      if (S4) await closeOn(BASE, A4, S4);
      A4.close();
    }
    if (leg('U11') || leg('U12')) {
      const A2 = await new Client('A2', PORT, { ua: PHONE_UA, key: A.key }).open(); // the same phone, a second socket
      const s2 = await startOn(A2, projectId, { prompt: 'Reply with exactly: READY-S2', uuid: randomUUID() });
      S2 = s2.ini?.sessionId ?? null;
      if (S2) await closeOn(BASE, A2, S2);
      const s3 = await startOn(A2, projectId, { prompt: 'Reply with exactly: READY-S3', uuid: randomUUID() });
      S3 = s3.ini?.sessionId ?? null;
      if (S3) await closeOn(BASE, A2, S3);
      // Background: a DESKTOP forks S2 once its host has retired (~2-3 min).
      forkChain = (async () => {
        if (!S2) return { err: 'no S2' };
        const D = await new Client('D11', PORT).open();
        const f = await startOn(D, projectId, { prompt: 'Reply with exactly: FORK-OF-S2', uuid: randomUUID(), resumeSessionId: S2, fork: true }, { budgetMs: 420_000 });
        const fSid = f.ini?.sessionId ?? null;
        if (fSid) await closeOn(BASE, D, fSid);
        D.close();
        return { ...f, fSid };
      })();
      // Background, released once the page has VIEWED S3: the phone resumes S3 with a new message.
      let release; const gate = new Promise((r) => { release = r; });
      openResume = release;
      resumeChain = (async () => {
        await gate;
        if (!S3) return { err: 'no S3' };
        const r = await startOn(A2, projectId, { prompt: 'Reply with exactly: S3-AGAIN', uuid: randomUUID(), resumeSessionId: S3 }, { budgetMs: 420_000 });
        if (r.ack) await closeOn(BASE, A2, S3);
        A2.close();
        return r;
      })();
    }
    const WORK2 = path.join(scratch, 'work2');
    let projectId2 = null;
    if (leg('U13')) {
      fs.mkdirSync(WORK2, { recursive: true });
      const r2 = await (await fetch(`${BASE}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hostPath: WORK2, name: `${name}-again`, isolation: 'direct' }) })).json();
      projectId2 = r2.project?.id ?? null;
    }

    const BRAVE = process.env.VERIFY_ROUTING_BROWSER ?? 'brave';
    browser = spawn(BRAVE, ['--headless=new', `--user-data-dir=${PROFILE}`, '--remote-debugging-port=0', '--no-first-run', '--disable-extensions', '--window-size=1280,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let devPort = 0;
    for (let i = 0; i < 120 && !devPort; i++) { try { devPort = Number(fs.readFileSync(path.join(PROFILE, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch { await sleep(250); } }
    if (!devPort) throw new Error('the browser never opened a devtools port');
    const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json();
    cdp = await Cdp.connect(targets.find((x) => x.type === 'page').webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Page.navigate', { url: `${BASE}/` });
    await cdp.waitFor('window.__station !== undefined', 45_000);
    await cdp.eval('localStorage.clear()');

    // The real click-path: expand the project, click the live session row.
    await cdp.waitFor(`[...document.querySelectorAll('#tree .proj')].some(p => p.textContent.includes(${JSON.stringify(name)}))`, 60_000);
    // Expand the project (re-tried: the tree can re-render under the first click while the list loads).
    let rowSeen = false;
    for (let i = 0; i < 12 && !rowSeen; i++) {
      await cdp.eval(`(() => { const p = [...document.querySelectorAll('#tree .proj')].find((x) => x.textContent.includes(${JSON.stringify(name)})); if (p && !document.querySelector('#tree .row')) p.click(); })()`);
      // The row THIS server's bridge drives (data-live="here"). A plain data-live row can be
      // another run's transcript still being written (the tree lists them too) — round 2
      // clicked one of those once and opened the wrong session.
      rowSeen = await cdp.waitFor(`[...document.querySelectorAll('#tree .row')].some(r => r.dataset.live === 'here')`, 10_000);
      // The live row can sit under the "N more" fold of a busy project list — open it, as a user would.
      if (!rowSeen) await cdp.eval(`document.querySelector('#tree button.more')?.click()`);
    }
    // Round 4: the busy setup (closed sessions whose hosts are still retiring) can show MORE than one row as
    // driven here (the tree has no session id on a row) — click them in turn until the page is on A's session.
    let clicked = false;
    for (let i = 0; rowSeen && !clicked && i < 6; i++) {
      await cdp.eval(`(() => { const r = [...document.querySelectorAll('#tree .row')].filter((x) => x.dataset.live === 'here')[${i}]; if (r) r.click(); })()`);
      clicked = await cdp.waitFor(`window.__station.state.current?.sessionId === ${JSON.stringify(sid)}`, 8_000);
    }
    if (clicked) {
      console.log('        (opened by clicking the live session row)');
    } else {
      // A busy project list can fold the live row away for longer than this
      // harness waits; the session's own link is the other real way in (a phone bookmark).
      const enc = WORK.replace(/[^a-zA-Z0-9]/g, '-');
      await cdp.send('Page.navigate', { url: `${BASE}/#/project/${encodeURIComponent(projectId)}/session/${encodeURIComponent(sid)}?dir=${encodeURIComponent(enc)}` });
      await cdp.waitFor('window.__station !== undefined', 45_000);
      console.log('        (live row not shown in time — opened by the session link instead)');
    }
    await cdp.waitFor(`window.__station.state.current.sessionId === ${JSON.stringify(sid)}`, 60_000);
    const joined = await cdp.waitFor(`window.__station.state.current.sessionId === ${JSON.stringify(sid)} && window.__station.state.live === true && !!window.__station.state.ws && !window.__station.state.liveElsewhere`, 30_000);
    rec('U1', 'tab B opening the session A drives JOINS it (driving, no "another tab" banner)', joined,
      await cdp.eval(`({ session: window.__station.state.current.sessionId, want: ${JSON.stringify(sid)}, live: window.__station.state.live, banner: window.__station.state.liveElsewhere || null })`));
    await shot(`${label}-1-joined`);

    // U12 (part 1): the page VIEWS S3 (its first message captioned), then returns to the live session.
    let s3Viewed = null;
    if (leg('U12') && S3) {
      const opened = await openSession(S3, 'READY-S3');
      s3Viewed = opened && await shows('READY-S3');
      await go(hashOf(sid));
      await cdp.waitFor(`window.__station.state.current?.sessionId === ${JSON.stringify(sid)} && window.__station.state.live === true`, 60_000);
    }
    openResume?.();

    // One Enter on B.
    if (leg('U2')) {
    const a0 = A.mark();
    await cdp.eval(`(() => { const p = document.querySelector('#prompt'); p.value = 'Reply with exactly: UI-FROM-B'; p.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
    const ut = await A.waitFor((f) => f.t === 'user-turn' && f.text === 'Reply with exactly: UI-FROM-B', { from: a0, timeoutMs: 30_000 });
    const replied = await cdp.waitFor(`[...document.querySelectorAll('.claude')].some((c) => c.textContent.includes('UI-FROM-B'))`, 120_000);
    rec('U2', 'ONE Enter on B delivers the message: A is shown it (with B\'s device label) and B shows the reply',
      !!ut && ut.from?.label === 'desktop' && replied, { userTurn: ut && { from: ut.from }, replied });
    await A.waitFor((f) => f.t === 'turn-end', { from: a0, timeoutMs: 120_000 });
    }

    // A's message appears on B, captioned with A's device (A's socket says it is a phone).
    if (leg('U3')) {
    const a1 = A.mark();
    A.send({ type: 'send', prompt: 'Reply with exactly: UI-FROM-A', uuid: randomUUID(), sendId: 'ui-a1' });
    const shown = await cdp.waitFor(`[...document.querySelectorAll('.you')].some((y) => y.textContent.includes('UI-FROM-A') && y.querySelector('.from')?.textContent === 'from phone')`, 30_000);
    const bReply = await cdp.waitFor(`[...document.querySelectorAll('.claude')].some((c) => c.textContent.includes('UI-FROM-A'))`, 120_000);
    rec('U3', 'A\'s message appears on B as a bubble captioned "from phone", and its reply streams on B', shown && bReply, { shown, bReply });
    await A.waitFor((f) => f.t === 'turn-end', { from: a1, timeoutMs: 120_000 });
    await shot(`${label}-2-from-phone`);
    }

    // A permission card on both; answered on A, it closes on B.
    if (leg('U4')) {
    const a2 = A.mark();
    const marker = path.join(WORK, 'ui-card.txt');
    A.send({ type: 'send', prompt: `Use the Bash tool to run exactly this command and nothing else: touch ${marker}\nAfter it has run, reply with exactly: UI-TOUCHED`, uuid: randomUUID(), sendId: 'ui-a2' });
    const card = await A.waitFor((f) => f.t === 'approval-request', { from: a2, timeoutMs: 180_000 });
    const onB = card ? await cdp.waitFor(`!!document.querySelector('.ask[data-request-id="${card.requestId}"] .acts button')`, 20_000) : false;
    await shot(`${label}-3-card-open-on-B`);
    if (card) A.send({ type: 'approval-response', requestId: card.requestId, allow: true });
    const closedOnB = card ? await cdp.waitFor(`(() => { const b = document.querySelector('.ask[data-request-id="${card.requestId}"]'); return !!b && b.dataset.resolvedElsewhere === '1' && !b.querySelector('.acts button') && /allowed on another device/.test(b.textContent); })()`, 15_000) : false;
    await shot(`${label}-4-card-closed-on-B`);
    rec('U4', 'the permission card shows on B; answered on A, B\'s copy closes ("allowed on another device", no buttons)', !!card && onB && closedOnB, { card: !!card, onB, closedOnB });
    await A.waitFor((f) => f.t === 'turn-end', { from: a2, timeoutMs: 120_000 });
    }

    /*
     * U8 (round 2) — the browser side of the forged-`by` attack: a peer that
     * answers with the PAGE's own socket id (learned from a broadcast where the
     * page's answer won) must not leave the page's card open and armed.
     */
    if (leg('U8')) {
      const cardOn = async (tag) => {
        const m = A.mark();
        A.send({ type: 'send', prompt: `Use the Bash tool to run exactly this command and nothing else: touch ${path.join(WORK, `ui-${tag}.txt`)}\nAfter it has run (or if it is denied), reply with exactly: UI-${tag}`, uuid: randomUUID(), sendId: `ui-${tag}` });
        const c = await A.waitFor((f) => f.t === 'approval-request', { from: m, timeoutMs: 180_000 });
        const shown = c ? await cdp.waitFor(`!!document.querySelector('.ask[data-request-id="${c.requestId}"] .acts button')`, 20_000) : false;
        return { m, c, shown };
      };
      const k1 = await cardOn('8a');
      if (k1.shown) await cdp.eval(`[...document.querySelectorAll('.ask[data-request-id="${k1.c.requestId}"] .acts button')].find((b) => b.textContent === 'Allow')?.click()`);
      const r1 = k1.c ? await A.waitFor((f) => f.t === 'control-resolved' && f.requestId === k1.c.requestId, { from: k1.m, timeoutMs: 20_000 }) : null;
      const pageConnId = r1?.by ?? null;
      await A.waitFor((f) => f.t === 'turn-end', { from: k1.m, timeoutMs: 120_000 });
      const k2 = await cardOn('8b');
      if (k2.c) A.send({ type: 'approval-response', requestId: k2.c.requestId, allow: true, by: pageConnId });
      const closed = k2.shown ? await cdp.waitFor(`(() => { const b = document.querySelector('.ask[data-request-id="${k2.c.requestId}"]'); if (b) window.__u8text = b.textContent; return !b || (!b.querySelector('.acts button') && !!b.dataset.done); })()`, 15_000) : false;
      const text = await cdp.eval('window.__u8text ?? null');
      await shot(`${label}-8-forged-by`);
      rec('U8', 'a peer answering with the PAGE\'s own socket id (learned from a broadcast) still closes the page\'s card — never left open and armed',
        !!pageConnId && k2.shown && closed, { pageConnId, shown: k2.shown, closed, text });
      if (label === 'ui-fixed') rec('U8', 'and the page says truthfully that it was answered on another device', /allowed on another device/.test(text ?? ''), text);
      await A.waitFor((f) => f.t === 'turn-end', { from: k2.m, timeoutMs: 120_000 });
    }

    // BUG-293/BUG-313: "skip permissions" armed through the ONE user-gated writer
    // (POST /api/sessions/:id/settings — BUG-313 retired the WS `set-permission-mode`
    // op) shows as ON in B's indicator. This test process is the server's LAUNCHER
    // cgroup, so classifyCaller reads it as the localhost USER — an accepted caller.
    if (leg('U5')) {
    const pm = await fetch(`${BASE}/api/sessions/${encodeURIComponent(sid)}/settings`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ permissionMode: 'bypassPermissions' }),
    });
    const pmBody = await pm.json().catch(() => null);
    const skipOnB = await cdp.waitFor(`document.querySelector('#skipBtn')?.getAttribute('aria-pressed') === 'true'`, 15_000);
    await shot(`${label}-5-skip-on-B`);
    rec('U5', 'permission-skip turned on via the user-gated POST shows as ON in B\'s indicator (BUG-293/BUG-313)',
      pm.status === 200 && pmBody?.ok === true && skipOnB,
      { post: pm.status, ok: pmBody?.ok, error: pmBody?.error, pressed: await cdp.eval(`document.querySelector('#skipBtn')?.getAttribute('aria-pressed')`) });

    }

    // U6: B's socket drops MID-TURN; it recovers IN PLACE from its stream position.
    if (leg('U6')) {
    const a3 = A.mark();
    const P6 = 'Write the numbers 1 to 60, one per line, then the word FINISHED-U6 on its own line.';
    A.send({ type: 'send', prompt: P6, uuid: randomUUID(), sendId: 'ui-a3' });
    const sawBubble = await cdp.waitFor(`[...document.querySelectorAll('.you')].some((y) => y.textContent.includes('FINISHED-U6'))`, 30_000);
    // A probe on the elements that exist BEFORE the drop: the transcript fallback
    // re-renders the live tail (new elements); the replay path keeps them.
    await cdp.eval(`(() => { const y = [...document.querySelectorAll('.you')].find((x) => x.textContent.includes('FINISHED-U6')); if (y) y.dataset.probe = 'u6'; })()`);
    await sleep(400);
    await cdp.eval(`window.__station.state.ws?.close()`); // an unrequested close = a drop, as on a flaky link (no socket = this tab never drove it)
    await A.waitFor((f) => f.t === 'turn-end', { from: a3, timeoutMs: 180_000 });
    const recovered = await cdp.waitFor(`window.__station.state.live === true && !window.__station.state.dropped && [...document.querySelectorAll('.claude')].some((c) => c.textContent.includes('FINISHED-U6'))`, 60_000);
    const view = await cdp.eval(`(() => ({
      probeKept: !!document.querySelector('.you[data-probe="u6"]')?.isConnected,
      bubbles: [...document.querySelectorAll('.you')].filter((y) => y.textContent.includes('FINISHED-U6')).length,
      finished: [...document.querySelectorAll('.claude')].filter((c) => c.textContent.includes('FINISHED-U6')).length,
      has37: [...document.querySelectorAll('.claude')].some((c) => /\\b37\\b/.test(c.textContent)),
      live: window.__station.state.live, dropped: window.__station.state.dropped,
    }))()`);
    await shot(`${label}-6-recovered`);
    rec('U6', 'B dropped mid-turn recovers IN PLACE from its stream position: no repaint, the full reply, nothing doubled',
      sawBubble && recovered && view.probeKept && view.bubbles === 1 && view.finished === 1 && view.has37, view);

    }
    // U7: the device caption survives a RELOAD (the transcript does not carry it; the server keeps it by uuid).
    if (leg('U7')) {
    await cdp.send('Page.reload', { ignoreCache: true });
    await cdp.waitFor('window.__station !== undefined', 45_000);
    const kept = await cdp.waitFor(`[...document.querySelectorAll('.you')].some((y) => y.textContent.includes('UI-FROM-A') && y.querySelector('.from')?.textContent === 'from phone')`, 30_000);
    const ownUncaptioned = await cdp.eval(`(() => { const y = [...document.querySelectorAll('.you')].find((x) => x.textContent.includes('UI-FROM-B')); return !!y && !y.querySelector('.from'); })()`);
    await shot(`${label}-7-after-reload`);
    rec('U7', 'after a reload, A\'s message still reads "from phone"; B\'s own message carries no caption', kept && ownUncaptioned, { kept, ownUncaptioned });
    }
    // U9 (round 3): the FIRST message of the session — the one the phone opened it with — reads "from phone" on reopen.
    if (leg('U9')) {
    await cdp.send('Page.reload', { ignoreCache: true });
    await cdp.waitFor('window.__station !== undefined', 45_000);
    await cdp.waitFor(`window.__station.state.current?.sessionId === ${JSON.stringify(sid)} && [...document.querySelectorAll('.you')].some((y) => y.textContent.includes('READY-A'))`, 45_000);
    const first = await cdp.waitFor(`[...document.querySelectorAll('.you')].some((y) => y.textContent.includes('READY-A') && y.querySelector('.from')?.textContent === 'from phone')`, 20_000);
    const view = await cdp.eval(`(() => { const y = [...document.querySelectorAll('.you')].find((x) => x.textContent.includes('READY-A')); return { bubble: !!y, caption: y?.querySelector('.from')?.textContent ?? null, uuid: y?.dataset?.uuid ?? null }; })()`);
    await cdp.eval(`(() => { const y = [...document.querySelectorAll('.you')].find((x) => x.textContent.includes('READY-A')); (y?.querySelector('.from') ?? y)?.scrollIntoView({ block: 'center' }); })()`);
    await sleep(300);
    await shot(`${label}-9-first-message-after-reopen`);
    rec('U9', 'after a reopen, the session\'s FIRST message (the phone opened it with it) reads "from phone"', first, view);
    }

    // U10 (round 4 — the round-3 break): a session shown captioned, left, and reopened IN THE SAME PAGE via the
    // hash route (no reload) — the live session, and a closed one (S4). The caption must be there before AND after.
    if (leg('U10')) {
      const cycle = async (s, text) => {
        const open = await openSession(s, text);
        const before = open && await shows(text);
        await go(`#/project/${encodeURIComponent(projectId)}`);
        const left = await cdp.waitFor('!window.__station.state.current?.sessionId', 20_000);
        const back = await openSession(s, text);
        const after = back && await shows(text);
        return { before, left, after, caption: await captionOf(text) };
      };
      const live = await cycle(sid, 'READY-A');
      const closed = S4 ? await cycle(S4, 'READY-S4') : { err: 'no S4' };
      await shot(`${label}-10-same-page-reopen`);
      rec('U10', 'a captioned session left and reopened IN THE SAME PAGE (hash route, no reload) — the live one and a closed one: the phone\'s first message reads "from phone" before and after',
        [live, closed].every((x) => x.before && x.left && x.after), { live, closed });
      await go(hashOf(sid));
    }
    // U11 (round 4): open the PARENT, then its fork, in the same page: the fork's copied phone message is captioned.
    if (leg('U11')) {
      const parentOk = S2 ? (await openSession(S2, 'READY-S2')) && await shows('READY-S2') : false;
      const fk = forkChain ? await forkChain : { err: 'no fork leg' };
      const forkOpen = fk.fSid ? await openSession(fk.fSid, 'FORK-OF-S2') : false;
      const ok = forkOpen && !!(await cdp.eval(`!!${bubble('READY-S2')}`)) && await shows('READY-S2');
      await shot(`${label}-11-fork-after-parent`);
      rec('U11', 'after viewing a session, opening its FORK in the same page: the parent\'s copied phone message still reads "from phone" there',
        parentOk && ok, { parentOk, fSid: fk.fSid ?? null, refusals: fk.refusals, waitedS: fk.waitedS, err: fk.err ?? null, caption: await captionOf('READY-S2') });
    }
    // U12 (part 2): the phone resumed S3 with a new message while the page was elsewhere; back in the same page, BOTH read "from phone".
    if (leg('U12')) {
      const r = resumeChain ? await resumeChain : { err: 'no resume leg' };
      const open = S3 ? await openSession(S3, 'S3-AGAIN') : false;
      const both = open && await shows('READY-S3') && await shows('S3-AGAIN');
      await shot(`${label}-12-resume-after-tags-changed`);
      rec('U12', 'a session viewed earlier in this page gains a phone message (resumed elsewhere); reopened in the same page, the old AND the new message read "from phone"',
        !!s3Viewed && both, { s3Viewed, resumed: !!r?.ack, refusals: r?.refusals, err: r?.err ?? null, old: await captionOf('READY-S3'), added: await captionOf('S3-AGAIN') });
    }
    // U13 (round 4): a phone's first message failed to start a session (project dir missing); the page presses
    // the dock's "Send again"; the session it starts reopens with that first message "from phone".
    if (leg('U13')) {
      const text = `Reply with exactly: SENT-AGAIN-${Date.now()}`;
      let fatal = null, gone = false, startedAs = null, inDock = false;
      if (projectId2) {
        fs.renameSync(WORK2, `${WORK2}.moved`);
        const Ph = await new Client('PH13', PORT, { ua: PHONE_UA, key: A.key }).open();
        Ph.send({ type: 'start', projectId: projectId2, prompt: text, uuid: randomUUID(), overrides: { model: 'haiku' } });
        fatal = await Ph.waitFor((f) => f.t === 'error' && f.fatal, { timeoutMs: 60_000 });
        Ph.close();
        await go(`#/project/${encodeURIComponent(projectId2)}`);
        inDock = await cdp.waitFor(`[...document.querySelectorAll('#queueBox .qrow')].some((r) => r.querySelector('.qedit')?.value === ${JSON.stringify(text)} && [...r.querySelectorAll('.qracts button')].some((b) => b.textContent === 'Send again'))`, 30_000);
        await shot(`${label}-13a-kept-in-dock`);
        fs.renameSync(`${WORK2}.moved`, WORK2);
        if (inDock) {
          await cdp.eval(`(() => { const row = [...document.querySelectorAll('#queueBox .qrow')].find((r) => r.querySelector('.qedit')?.value === ${JSON.stringify(text)}); [...row.querySelectorAll('.qracts button')].find((b) => b.textContent === 'Send again').click(); })()`);
          gone = await cdp.waitFor(`![...document.querySelectorAll('#queueBox .qrow .qedit')].some((x) => x.value === ${JSON.stringify(text)})`, 90_000);
          const t0 = Date.now();
          while (!startedAs && Date.now() - t0 < 120_000) {
            const v = await (await fetch(`${BASE}/api/outbox/starts?project=${encodeURIComponent(projectId2)}`)).json().catch(() => null);
            startedAs = (v?.recent ?? []).find((x) => x.startedAs)?.startedAs ?? null;
            if (!startedAs) await sleep(1000);
          }
        }
      }
      const opened = startedAs ? await openSession(startedAs, text, { pid: projectId2, enc: encOf(WORK2) }) : false;
      const ok = opened && await shows(text);
      await shot(`${label}-13b-sent-again-reopened`);
      rec('U13', 'a phone\'s first message kept in the dock, sent again from THIS page ("Send again"): the session it started shows it "from phone"',
        !!fatal?.kept && inDock && gone && ok, { kept: !!fatal?.kept, inDock, gone, startedAs, caption: startedAs ? await captionOf(text) : null });
    }
    return results;
  } finally {
    if (cdp) cdp.close();
    if (browser && browser.exitCode === null) { try { process.kill(browser.pid, 'SIGTERM'); } catch { /* gone */ } }
    if (A) A.close();
    try { process.kill(server.pid, 'SIGTERM'); } catch { /* gone */ }
    await new Promise((r) => { if (server.exitCode !== null) return r(); server.once('exit', r); setTimeout(r, 30_000); });
    if (server.exitCode === null) { try { process.kill(server.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (browser && browser.exitCode === null) { try { process.kill(browser.pid, 'SIGKILL'); } catch { /* gone */ } }
    try { const w2 = path.join(scratch, 'work2'); if (fs.existsSync(`${w2}.moved`)) fs.renameSync(`${w2}.moved`, w2); } catch { /* best effort */ }
    await reapScratchHosts(DATA);
    console.log(`        (scratch: ${scratch})`);
  }
}

/* ------------------------------------------------------------------- main */
const ALL = ['P2', 'FIRST', 'CONC', 'P3', 'SPOOF', 'SPOOFQ', 'P4', 'P7', 'P10', 'P16', 'P15', 'P5', 'P6', 'P8', 'P9'];
const PHASES_FOR = { RING: ['RING'], P0: [], P3: ['P3'], P4: ['P4'], P5: ['P5'], P6: ['P6'], P9: ['P9'], P10: ['P10'], P11: ['SPOOF', 'SPOOFQ'], P12: ['SPOOF'], P13: ['SPOOF'], P15: ['P15'], P16: ['P16'], P17: ['SPOOF'], P18: ['FIRST'], P18c: ['FIRST'], P19: ['CONC'], P22: ['FIRST'] };
let failed = false;
const summary = [];

// `--check-mutants`: build every mutant tree (each edit must apply exactly once) and exit — no servers, no turns.
if (process.argv.includes('--check-mutants')) {
  const all = { ...Object.fromEntries(Object.entries(mutants()).map(([k, m]) => [k, { copy: ['src'], edits: m.edits }])),
    'ui-M17': { copy: ['src', 'public'], edits: R3_CLIENT_EDITS() }, 'ui-M19': { copy: ['src', 'public'], edits: UI_M19_EDITS() } };
  for (const [k, m] of Object.entries(all)) { const root = buildMutantTree({ copy: m.copy, edits: m.edits, prefix: `feat197-chk-${k}-` }); fs.rmSync(root, { recursive: true, force: true }); console.log(`  ${k}: ${m.edits.length} edit(s) apply`); }
  process.exit(0);
}
if (wanted('fixed')) {
  console.log('\n=== FIXED tree: every property must hold ===');
  const ph = (process.argv.find((a) => a.startsWith('--phases=')) ?? '').slice(9);
  const r = await run('fixed', { phases: ph ? ph.split(',') : ALL });
  let p = 0, f = 0;
  for (const [, v] of r) { p += v.pass; f += v.fail; }
  const props = ['P0', 'P1', ...ALL.filter((x) => x !== 'SPOOF' && x !== 'SPOOFQ' && x !== 'P16' && x !== 'P15' && x !== 'FIRST' && x !== 'CONC'), 'P11', 'P12', 'P13', 'P14', 'P15', 'P16', 'P17', 'P18', 'P18c', 'P19', 'P20', 'P21', 'P22'];
  const missing = (process.argv.some((a) => a.startsWith('--phases=')) ? [] : props).filter((x) => !r.has(x));
  if (f || missing.length) failed = true;
  summary.push(`fixed: ${p} pass / ${f} fail${missing.length ? ` (never reached: ${missing.join(',')})` : ''}`);
}
if (wanted('ring')) {
  console.log('\n=== FIXED tree, stream ring of 20 frames: an overflowing gap is refused, never replayed partially ===');
  const r = await run('ring', { phases: ['RING'], env: { CLAUDE_STATION_STREAM_RING: '20' } });
  const t = r.get('RING');
  if (!t || t.fail || !t.pass) failed = true;
  summary.push(`ring: ${t ? `${t.pass} pass / ${t.fail} fail` : 'not reached'}`);
}
for (const [name, m] of Object.entries(mutants())) {
  if (!wanted(name)) continue;
  console.log(`\n=== MUTANT ${name}: property ${m.target} must FAIL ===`);
  const root = buildMutantTree({ copy: ['src'], edits: m.edits, prefix: `feat197-${name}-` });
  // --quick: M15 proves the new-session leg only (the fork/resume legs wait ~3 min for a closed session's host).
  const r = await run(name, { serverRoot: root, phases: QUICK && name === 'M15' ? ['FIRSTNEW'] : PHASES_FOR[m.target], env: m.env ?? {} });
  // --quick M15 runs the new-session leg only: its fork/resume `also` targets are the full run's.
  for (const target of [m.target, ...(QUICK && name === 'M15' ? [] : (m.also ?? []))]) {
    const t = r.get(target);
    const ok = !!t && t.fail > 0;
    if (!ok) failed = true;
    summary.push(`${name}: ${target} ${ok ? 'FAILED as required' : 'DID NOT FAIL (the proof is vacuous)'} (${t ? `${t.pass} pass / ${t.fail} fail` : 'not reached'})`);
  }
  fs.rmSync(root, { recursive: true, force: true });
}
if (wanted('ui')) {
  console.log('\n=== REAL BROWSER, fixed tree: every U property must hold ===');
  const uiLegs = QUICK ? ['U9', 'U10', 'U11', 'U12', 'U13'] : null; // --quick: the join (U1, always) + every reopen leg
  const r = await runUi('ui-fixed', { legs: uiLegs });
  let p = 0, f = 0;
  for (const [, v] of r) { p += v.pass; f += v.fail; }
  const missing = (uiLegs ? ['U1', ...uiLegs] : ['U1', 'U2', 'U3', 'U4', 'U8', 'U5', 'U6', 'U7', 'U9', 'U10', 'U11', 'U12', 'U13']).filter((x) => !r.has(x));
  if (f || missing.length) failed = true;
  summary.push(`ui-fixed: ${p} pass / ${f} fail${missing.length ? ` (never reached: ${missing.join(',')})` : ''}`);
}
if (wanted('ui-M0')) {
  // U5 is NOT graded here: BUG-313 made it a POST-driven permission-mode test, and B
  // receives that change through the live permission-mode fanout — not the follower-poll
  // read this M0 mutant removes — so it correctly holds even in the pre-fix client. U5's
  // own must-fail is skip-the-POST (see the U5 leg). U1/U2 still prove M0 non-vacuous.
  console.log('\n=== REAL BROWSER, pre-fix shape (M0 server + a client without the BUG-293 live-mode read): U1 and U2 must FAIL ===');
  const root = buildMutantTree({ copy: ['src', 'public'], prefix: 'feat197-uiM0-', edits: [
    ...mutants().M0.edits,
    // BUG-293 pre-fix client: a tab not attached to the stream never reads the server's live mode.
    { file: 'public/app.js', from: '  noteFollowPerm(list);\n  // Following a run', to: '  // Following a run' },
    { file: 'public/app.js', from: '  noteFollowPerm(list); // BUG-293 — a tab opening a running session reads its real mode at once\n', to: '' },
  ] });
  let r;
  // the legs this pre-fix shape was always graded on (the round-4 reopen legs are ui-M17's / ui-M19's)
  try { r = await runUi('ui-M0', { serverRoot: root, legs: ['U2', 'U3', 'U4', 'U8', 'U6', 'U7'] }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const ok = ['U1', 'U2'].every((u) => (r.get(u)?.fail ?? 0) > 0);
  if (!ok) failed = true;
  summary.push(`ui-M0: U1/U2 ${ok ? 'FAILED as required' : 'DID NOT ALL FAIL (vacuous)'}`);
}
if (wanted('ui-M6')) {
  console.log('\n=== REAL BROWSER, client reconnect fast path disabled (falls back to the transcript re-read): U6 must FAIL ===');
  const root = buildMutantTree({ copy: ['src', 'public'], prefix: 'feat197-uiM6-', edits: [
    { file: 'public/app.js', from: "  const pos = state.streamPos;\n  if (!pos || !pos.epoch", to: "  return { ok: false, why: 'MUTANT' };\n  const pos = state.streamPos;\n  if (!pos || !pos.epoch" },
  ] });
  let r;
  try { r = await runUi('ui-M6', { serverRoot: root }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const ok = (r.get('U6')?.fail ?? 0) > 0;
  if (!ok) failed = true;
  summary.push(`ui-M6: U6 ${ok ? 'FAILED as required' : 'DID NOT FAIL (vacuous)'}`);
}
if (wanted('ui-M15')) {
  console.log('\n=== REAL BROWSER, the first turn is never tagged (M15): U9 must FAIL ===');
  const root = buildMutantTree({ copy: ['src', 'public'], prefix: 'feat197-uiM15-', edits: [...mutants().M15.edits] });
  let r;
  try { r = await runUi('ui-M15', { serverRoot: root, legs: ['U9'] }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const ok = (r.get('U9')?.fail ?? 0) > 0;
  if (!ok) failed = true;
  summary.push(`ui-M15: U9 ${ok ? 'FAILED as required' : 'DID NOT FAIL (vacuous)'}`);
}
/*
 * ui-M17 (round 4) — the ROUND-3 CLIENT restored: the page ignores the `from` the server serves and
 * rebuilds captions itself — a page-lifetime `senderAsked` cache keyed by uuid + a lazy GET
 * /api/sender-tags (route and api re-added for it). U10, U11 and U12 must FAIL.
 */
function R3_CLIENT_EDITS() { return [
  { file: 'public/app.js',
    from: "      // FEAT-197 r4 — the server serves each user message WITH its sender (`from`);\n      // the caption is painted from the message itself, never asked for or cached.\n      if (n && m.role === 'user' && m.from && n.classList?.contains('you')) markSender(n, m.from);\n",
    to: '' },
  { file: 'public/app.js',
    from: '    for (const b of useful) renderBlockEntry(th, m, b, mark);\n  }\n  return shown;\n}\n',
    to: [
      '    for (const b of useful) renderBlockEntry(th, m, b, mark);',
      '  }',
      '  scheduleSenderCaptions(); // MUTANT (round-3 client)',
      '  return shown;',
      '}',
      'let senderCaptionTimer = null;',
      'const senderAsked = new Set();',
      'function scheduleSenderCaptions() {',
      '  if (senderCaptionTimer) return;',
      '  senderCaptionTimer = setTimeout(async () => {',
      '    senderCaptionTimer = null;',
      "    const els = [...document.querySelectorAll('.you[data-uuid]:not([data-from])')].filter((y) => !senderAsked.has(y.dataset.uuid));",
      '    if (!els.length) return;',
      '    const ids = [...new Set(els.map((y) => y.dataset.uuid))].slice(0, 300);',
      '    for (const id of ids) senderAsked.add(id);',
      '    let r = null;',
      '    const sid = state.sdkSessionId ?? state.current?.sessionId;',
      '    if (!sid) return;',
      '    try { r = await api.senderTags(sid, ids); } catch { return; }',
      '    const tags = r?.tags ?? {};',
      '    for (const y of els) { const t = tags[y.dataset.uuid]; if (t) markSender(y, t); }',
      '  }, 250);',
      '}',
      '',
    ].join('\n') },
  { file: 'public/lib/api.js',
    from: 'export const outboxStarts = (project) =>',
    to: "export const senderTags = (session, uuids) => api(`/api/sender-tags?session=${encodeURIComponent(session)}&ids=${encodeURIComponent(uuids.join(','))}`); // MUTANT\nexport const outboxStarts = (project) =>" },
  { file: 'src/server/index.ts',
    from: '  // FEAT-177 — attachment blob store. POST uploads',
    to: [
      "  if (rest[0] === 'sender-tags' && rest.length === 1 && m === 'GET') { // MUTANT: the round-3 side route",
      "    const ids = (url.searchParams.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean);",
      '    const tags: Record<string, unknown> = {};',
      "    for (const x of attachSenderTags(url.searchParams.get('session') ?? '', ids.map((u) => ({ role: 'user', uuid: u })))) if ((x as { from?: unknown }).from) tags[x.uuid] = (x as { from?: unknown }).from;",
      '    sendJson(res, 200, { tags });',
      '    return true;',
      '  }',
      '  // FEAT-177 — attachment blob store. POST uploads',
    ].join('\n') },
]; }
function UI_M19_EDITS() { return [
  { file: 'src/server/index.ts', from: '...(row?.from ? { firstFrom: row.from } : {}), settle: false', to: 'settle: false /* MUTANT: Send again forgets the sender */' },
]; }
if (wanted('ui-M17')) {
  console.log('\n=== REAL BROWSER, the round-3 client cache restored (ui-M17): U10, U11 and U12 must FAIL ===');
  const root = buildMutantTree({ copy: ['src', 'public'], prefix: 'feat197-uiM17-', edits: R3_CLIENT_EDITS() });
  let r;
  try { r = await runUi('ui-M17', { serverRoot: root, legs: ['U10', 'U11', 'U12'] }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const each = ['U10', 'U11', 'U12'].map((u) => `${u} ${r.get(u) ? `${r.get(u).pass}p/${r.get(u).fail}f` : 'not reached'}`);
  const ok = ['U10', 'U11', 'U12'].every((u) => (r.get(u)?.fail ?? 0) > 0);
  if (!ok) failed = true;
  summary.push(`ui-M17: U10/U11/U12 ${ok ? 'FAILED as required' : 'DID NOT ALL FAIL (vacuous)'} (${each.join(', ')})`);
}
if (wanted('ui-M19')) {
  console.log('\n=== REAL BROWSER, Send again drops the start row\'s sender (ui-M19): U13 must FAIL ===');
  const root = buildMutantTree({ copy: ['src', 'public'], prefix: 'feat197-uiM19-', edits: UI_M19_EDITS() });
  let r;
  try { r = await runUi('ui-M19', { serverRoot: root, legs: ['U13'] }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const ok = (r.get('U13')?.fail ?? 0) > 0;
  if (!ok) failed = true;
  summary.push(`ui-M19: U13 ${ok ? 'FAILED as required' : 'DID NOT FAIL (vacuous)'}`);
}
const M8_CLIENT_TRUST = { file: 'public/app.js', from: '  if (ours && pending) return;\n', to: '  if (ours) return; // MUTANT: the page trusts any frame naming its socket\n' };
if (wanted('ui-M8s')) {
  console.log('\n=== REAL BROWSER, server trusts the client `by` (M8) but the FIXED page: U8 must still HOLD (the page rule alone closes the card) ===');
  const root = buildMutantTree({ copy: ['src', 'public'], prefix: 'feat197-uiM8s-', edits: [...mutants().M8.edits] });
  let r;
  try { r = await runUi('ui-M8s', { serverRoot: root, legs: ['U8'] }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const ok = (r.get('U8')?.pass ?? 0) > 0 && (r.get('U8')?.fail ?? 0) === 0;
  if (!ok) failed = true;
  summary.push(`ui-M8s: U8 ${ok ? 'HELD on the page rule alone' : 'FAILED (the page rule does not hold by itself)'}`);
}
if (wanted('ui-M8')) {
  console.log('\n=== REAL BROWSER, server trusts the client `by` (M8) AND the page trusts any frame naming its socket: U8 must FAIL ===');
  const root = buildMutantTree({ copy: ['src', 'public'], prefix: 'feat197-uiM8-', edits: [...mutants().M8.edits, M8_CLIENT_TRUST] });
  let r;
  try { r = await runUi('ui-M8', { serverRoot: root, legs: ['U8'] }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
  const ok = (r.get('U8')?.fail ?? 0) > 0;
  if (!ok) failed = true;
  summary.push(`ui-M8: U8 ${ok ? 'FAILED as required' : 'DID NOT FAIL (vacuous)'}`);
}
console.log('\n=== SUMMARY ===');
for (const s of summary) console.log(`  ${s}`);
console.log(failed ? '\nFEAT-197 verify: FAIL' : '\nFEAT-197 verify: PASS');
process.exit(failed ? 1 : 0);
