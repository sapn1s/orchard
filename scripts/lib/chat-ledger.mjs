/**
 * chat-ledger.mjs — FEAT-218: record a Decide-card answer the user stated IN CHAT.
 *
 * WHY. Only the user-gated answer routes wrote a user answer (FEAT-184), so "215 yes"
 * typed in chat still needed a click on the card. The transcript cannot vouch for
 * "the user typed this": an agent-spawned `claude -p` (dispatch.mjs, independent-verify)
 * stores the AGENT's prompt as a user-typed turn (FEAT-218 Activity log, reproduced on
 * real transcripts). So the authority is this LEDGER: the server appends each message the
 * user submits through the UI composer (ws send / prompt-bearing reattach) and each row
 * the tab queued (outbox delivery), at the moment it handles it. `claude -p` prompts,
 * dispatch charters, briefings, handoff seeds and server-composed rows never pass those
 * points, so they can never reach it (no ACCIDENTAL path).
 *
 * WHERE. `<dataDir>/chat-ledger/<sdkSessionId>.jsonl`, append-only, one JSON line per
 * message: { v, session, uuid, at, text, via } (+ origin/reason/quote for a seed).
 *
 * THE CHECK (checkChatRef). A reference {session, uuid, span} passes only if the span is
 * verbatim (whitespace-normalised) in a LEDGER entry of that session with that uuid AND in
 * the transcript's user-typed message with that uuid, the WHOLE message is exactly
 * "<ticket> <letter|yes|keyword>" (strictAnswer), no later message names the ticket, the
 * session ran in the ticket's project, and the entry is newer than the decision (`decidedAt`). OWNERSHIP: the ledger owns "the user typed this via
 * Orchard"; the transcript is only the locator for the deep link's line. (closure-contract's
 * checkUserWords keeps its own transcript reading for contract quotes — a different claim.)
 *
 * RESIDUALS (declared, BUG-258): a same-uid process that deliberately writes this file,
 * sends raw /ws frames or POSTs the outbox route can forge an entry. The guard stops
 * mistakes, not a malicious agent. A replaced decision is caught only as well as
 * `decidedAt` (the ticket's git history, else its mtime) bounds its age. Not ledgered
 * (availability only, never a false answer): a brand-new session's first prompt (it may be
 * a handoff seed), a survivor delivery, an uncertain row later confirmed from the transcript.
 *
 * PORTABLE: plain JS, no server imports (board-tool and verify scripts use it too).
 */
import fs from 'node:fs';
import path from 'node:path';
import { defaultDataDir } from './delegation-source.mjs';
import { locateSessionTranscripts, userMessages, transcriptRoots } from './closure-contract.mjs';

export const LEDGER_DIR = 'chat-ledger';
const SID = /^[0-9a-f][0-9a-f-]{7,63}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEXT = 20000;

export const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function ledgerFile(dataDir, session) {
  if (!SID.test(String(session ?? ''))) throw new Error(`chat-ledger: not a session id: ${JSON.stringify(session)}`);
  return path.join(dataDir, LEDGER_DIR, `${String(session).toLowerCase()}.jsonl`);
}

/**
 * SERVER ONLY (and the one-time seed below). Append one message the user submitted.
 * Returns the entry, or null when there is nothing to record (no uuid / no text).
 */
export function appendChatLedger(dataDir, { session, uuid, text, via, ...extra }) {
  if (!session || !UUID.test(String(uuid ?? '')) || !String(text ?? '').trim()) return null;
  const file = ledgerFile(dataDir, session);
  const e = { v: 1, session: String(session).toLowerCase(), uuid: String(uuid).toLowerCase(), at: new Date().toISOString(), text: String(text).slice(0, MAX_TEXT), via: String(via ?? 'composer'), ...extra };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(e)}\n`);
  return e;
}

/** Every well-formed entry of a session's ledger (a torn last line is skipped). */
export function readChatLedger(dataDir, session) {
  let raw = '';
  try { raw = fs.readFileSync(ledgerFile(dataDir, session), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e?.v === 1 && typeof e.uuid === 'string' && typeof e.text === 'string') out.push(e);
    } catch { /* torn line */ }
  }
  return out;
}

/* ───────────────────────────────────────────── the ONE-TIME seed (no general backfill) */

const SEED_QUOTE = 'u say still needs, but the new feat is effective imediately once done so i assume u will reoslve it all , only thing i can do wfor u is restart orchard  if necessary';
/**
 * The ONLY messages ever seeded (orchestrator decision 2026-11-29, on the user's words
 * above): typed before the ledger existed. Anything else is refused — a general backfill
 * from transcripts would re-open the agent-prompt hole the ledger exists to close.
 */
export const SEEDS = Object.freeze([
  // r10 (letters only): "yes" is no longer in the grammar. This NAMED seed is graded on an
  // explicit letter: when it was typed (2026-11-29T05:24:45Z) FEAT-215 recommended A, its only
  // recommendation ever (decision_history empty; git: introduced 02:40Z with A, unchanged).
  { session: '6c9de2c9-b1d8-44c7-9bcc-8ba5a6934ed0', uuid: '9e5fc8a6-19fd-4ae5-8a33-47f5ce8a2688', text: '215 yes', answer: 'FEAT-215 A' },
  // r3/r9: the grammar refuses both the trailing reason ", tailscale works" and the word
  // "park" (r9 has no keywords). This ONE named seed is graded on its reviewed `answer`: the
  // user's "park" = FEAT-023 option A "Keep it parked" (no other message gets one). Named by
  // full id: ARCH-023 has carried a decision too, so a bare "023" would name neither.
  { session: '6c9de2c9-b1d8-44c7-9bcc-8ba5a6934ed0', uuid: '9eb8a69a-6937-4b5a-a69a-90143e42e6af', text: '023 park , tailscale works', answer: 'FEAT-023 A' },
]);
/** What a ledger entry is GRADED on: its text, or a named seed's reviewed answer. */
export function gradedText(entry) {
  const s = entry?.via === 'seed' && SEEDS.find((x) => x.uuid === entry.uuid && x.session === entry.session);
  return s?.answer ?? entry?.text ?? '';
}

/**
 * Seed ONE listed message. Refuses a (session, uuid) not in SEEDS, and confirms from the
 * transcript first: the message is a user-typed turn holding the seed text, not the
 * session's first input, written by the Orchard bridge (entrypoint sdk-ts — an agent-run
 * `claude -p` is sdk-cli). Idempotent.
 */
export function seedChatLedger(dataDir, session, uuid, roots = transcriptRoots()) {
  const s = SEEDS.find((x) => x.session === String(session).toLowerCase() && x.uuid === String(uuid).toLowerCase());
  if (!s) return { ok: false, code: 'not-a-seed', message: `chat-ledger seed: ${session}/${uuid} is not in the explicit SEEDS list — there is no general backfill` };
  if (readChatLedger(dataDir, s.session).some((e) => e.uuid === s.uuid)) return { ok: true, already: true };
  const files = locateSessionTranscripts(s.session, roots);
  if (!files.length) return { ok: false, code: 'no-transcript', message: `chat-ledger seed: no transcript for session ${s.session}` };
  const raw = fs.readFileSync(files[0], 'utf8').split('\n');
  const entries = raw.map((l) => { try { return JSON.parse(l); } catch { return null; } });
  const msg = userMessages(files[0]).find((m) => m.uuid === s.uuid);
  const d = entries.find((x) => x?.uuid === s.uuid);
  if (!msg || !d) return { ok: false, code: 'not-user-typed', message: `chat-ledger seed: ${s.uuid} is not a user-typed message of ${s.session}` };
  if (!norm(msg.text).includes(norm(s.text))) return { ok: false, code: 'text-mismatch', message: `chat-ledger seed: ${s.uuid} does not hold ${JSON.stringify(s.text)}` };
  if (d.entrypoint !== 'sdk-ts') return { ok: false, code: 'not-orchard-bridge', message: `chat-ledger seed: ${s.uuid} was not written by the Orchard bridge (entrypoint ${d.entrypoint ?? 'none'})` };
  const firstUser = entries.find((x) => x?.type === 'user');
  if (!firstUser || firstUser.uuid === s.uuid) return { ok: false, code: 'first-turn', message: `chat-ledger seed: ${s.uuid} is the session's first input (a launched session's prompt), not a chat message` };
  const e = appendChatLedger(dataDir, { session: s.session, uuid: s.uuid, text: s.text, via: 'seed', at: d.timestamp, seeded_at: new Date().toISOString(), origin: 'seed', reason: 'typed before the FEAT-218 ledger existed; the user asked for these two chat answers to be resolved without clicks', quote: SEED_QUOTE });
  return { ok: true, entry: e };
}

/* ───────────────────────────────────────────── the strict answer grammar */

// FEAT-218 r8 RESCOPE (orchestrator, WA §N two-break rule): r2–r7 patched a free-text parser
// and five clean-room runs each found a new way to make "the recorded answer is what the user
// meant" false (text after punctuation, stray numbers, queued batches, a recommendation that
// changed, retractions). The parser is DELETED. The whole message must now BE an answer:
//     <ticket number or id> <option letter>   e.g. "215 a", "FEAT-215 b"
// r9 (orchestrator): NO keywords — r8 derived them from label words and "215 hold" recorded
// "No, keep classic HOLDS". r10 (orchestrator): NO "yes" — "yes" meant the recommendation in
// place when typed, and a recommendation that landed by a later merge of an earlier commit
// made "215 yes" record B (IV mx1nxiis). A letter never depends on recommendation timing.
// Nothing else is read: anything more, less, or different goes to the card. Refusing never
// records a guess.
const STRICT = /^(?:([a-z]+)-)?(\d+) ([a-z])$/i;

/**
 * The option the WHOLE message `text` answers for `ticketId`, or a refusal.
 * { ok:true, key, label, rule, bare } | { ok:false, code, message }. `bare` = named by number only.
 */
export function strictAnswer(text, ticketId, decision) {
  if (!decision || typeof decision !== 'object' || !Array.isArray(decision.options) || !decision.options.length) return { ok: false, code: 'no-decision', message: `${ticketId} has no open decision with options` };
  if (decision.mode && decision.mode !== 'single') return { ok: false, code: 'not-single', message: `${ticketId}'s decision is not single-choice — answer it on the card` };
  const [pfx, num] = String(ticketId).split('-');
  const m = norm(text).match(STRICT);
  if (!m) return { ok: false, code: 'not-strict', message: `only a message that is exactly "${Number(num)} <option letter>" is read as an answer — answer ${ticketId} on the card` };
  if (Number(m[2]) !== Number(num) || (m[1] && m[1].toUpperCase() !== pfx)) return { ok: false, code: 'no-ticket', message: `the message answers ${m[1] ? `${m[1]}-` : ''}${m[2]}, not ${ticketId}` };
  const w = m[3].toLowerCase();
  const opt = (k) => decision.options.find((o) => String(o.key).toLowerCase() === String(k).toLowerCase());
  let o = null; let rule = '';
  o = opt(w); rule = 'option letter';
  if (!o) return { ok: false, code: 'no-option', message: `"${w}" names no option of ${ticketId} — answer it on the card` };
  return { ok: true, key: o.key, label: o.label ?? '', rule, bare: !m[1] };
}

/* ───────────────────────────────────────────── the reference check */

/**
 * Check a chat reference. `{ ok:true, chose:{key,label}, rule, bare, ref:{session, uuid, span,
 * clause, graded, line, ledger_via, ledger_at} }` or `{ ok:false, code, message }`. The ref never
 * carries a path or the transcript store's encoded dir (FEAT-218 r2: it embeds the home path and
 * username, and the ref is persisted into a ticket in a public repo) — the UI finds the session
 * by its id at render time.
 * `decidedAt` (ms): when the current decision (options AND recommendation) was in place; a
 * message typed before it answered another question → stale. `projectPath`: the project the
 * ticket belongs to; the session's recorded cwd must be it (or inside it).
 */
export function checkChatRef({ ticketId, decision, session, uuid, span, decidedAt = null, projectPath = null }, { dataDir = defaultDataDir(), roots = transcriptRoots() } = {}) {
  const q = norm(span);
  if (!q) return { ok: false, code: 'no-span', message: 'give the quoted span of your message' };
  if (!SID.test(String(session ?? '')) || !UUID.test(String(uuid ?? ''))) return { ok: false, code: 'bad-ref', message: 'a chat reference is {session id, message uuid, quoted span}' };
  const sid = String(session).toLowerCase(); const mid = String(uuid).toLowerCase();
  const all = readChatLedger(dataDir, sid);
  const led = all.filter((e) => e.uuid === mid);
  if (!led.length) return { ok: false, code: 'not-in-ledger', message: `message ${mid} of session ${sid} is not one the user submitted through Orchard's composer (not in the chat ledger)` };
  const hit = led.find((e) => norm(e.text).includes(q));
  if (!hit) return { ok: false, code: 'span-mismatch', message: `the quoted span is not in what the user typed in message ${mid}` };
  const files = locateSessionTranscripts(sid, roots);
  const msg = files.length ? userMessages(files[0]).find((m) => m.uuid === mid) : null;
  if (!msg) return { ok: false, code: 'transcript-mismatch', message: `message ${mid} is not a user-typed message in session ${sid}'s transcript` };
  if (!norm(msg.text).includes(q)) return { ok: false, code: 'transcript-mismatch', message: `the quoted span is not in the delivered message ${mid}` };
  if (projectPath) {
    let cwd = null;
    try { cwd = JSON.parse(fs.readFileSync(files[0], 'utf8').split('\n')[msg.line - 1]).cwd ?? null; } catch { cwd = null; }
    const root = path.resolve(String(projectPath));
    if (!cwd || !(path.resolve(cwd) === root || path.resolve(cwd).startsWith(root + path.sep))) return { ok: false, code: 'other-project', message: `session ${sid} ran in ${cwd ?? 'an unknown directory'}, not in this ticket's project — answer it on the card` };
  }
  // The EARLIEST row of the delivered message dates it (a queued row's `at` is when it was queued).
  const typedAt = led.map((e) => Date.parse(e.at)).reduce((a, b) => (Number.isFinite(b) && !(b >= a) ? b : a), Date.parse(hit.at));
  if (decidedAt != null && !(typedAt >= decidedAt)) return { ok: false, code: 'stale', message: `message ${mid} was typed (${new Date(typedAt).toISOString()}) before ${ticketId}'s current decision was in place (${new Date(decidedAt).toISOString()}) — answer this one on the card` };
  // A LATER message of the user's that so much as CONTAINS this ticket's number (not followed
  // by a digit) supersedes this one. r9 (orchestrator): over-refuse on purpose — "215b",
  // "215:b", "#215", "FEAT-215", "BUG-215", even "1215" all count; a false refusal only sends
  // the answer to the card, a missed one records a retracted answer.
  const tnum = String(Number(String(ticketId).split('-')[1]));
  const names = (t) => new RegExp(`${tnum}(?!\\d)`).test(String(t ?? ''));
  // r9 IV mx1nmkvv: "later" by file order alone missed a queued row (at = when QUEUED) that is
  // appended at delivery AFTER a message typed later. Over-refuse: an entry is later if it is
  // after this message in the file OR its `at` is not before this message's typing time
  // (an unreadable `at` counts as later).
  const lastIdx = all.reduce((a, e, i) => (e.uuid === mid ? i : a), -1);
  const later = (e, i) => i > lastIdx || !(Date.parse(e.at) < typedAt);
  const named = all.find((e, i) => e.uuid !== mid && later(e, i) && names(e.text));
  if (named) return { ok: false, code: 'superseded', message: `a later message of yours (${named.uuid}) also names ${ticketId} — answer it on the card` };
  // The WHOLE delivered message (every row of a queued batch) must be the answer; a named
  // seed is graded on its reviewed answer. The span the user sees marked stays `q`.
  const said = led.map(gradedText).join('\n');
  const a = strictAnswer(said, ticketId, decision);
  if (!a.ok) return a;
  return {
    ok: true,
    chose: { key: a.key, label: a.label },
    rule: a.rule,
    bare: a.bare,
    ref: { session: sid, uuid: mid, span: q, clause: norm(led.map((e) => e.text).join('\n')), graded: norm(said), line: msg.line, ledger_via: hit.via, ledger_at: hit.at },
  };
}
