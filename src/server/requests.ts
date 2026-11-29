/**
 * FEAT-126 — "Your requests": the DECLARED user-request binding, owned by the
 * server, holding NO status of its own.
 *
 * WHY THIS EXISTS. The user cannot answer "what happened to each thing I asked
 * for" without scrolling the chat stream — state is narrated turn-by-turn and
 * then lost. The fix is a persistent surface whose unit is the USER REQUEST, and
 * the hard question it answers (ARCH-010, docs/CONVENTIONS.md) is: who OWNS the
 * fact that "message N opens a new request, and it is about X"? Only the
 * orchestrator, when it reads the user's message and decides to act. The server
 * sees frames but not intent; the raw chat is not a reliable declaration (one
 * message can open several requests, several can refine one). So the request is
 * DECLARED by the orchestrator — exactly as the `Dispatch:` line declares a
 * lane's ticket — in a leading `orchard-request` fenced block in its own turn.
 *
 * THE KEYSTONE (what makes the surface trustworthy): this store owns ONLY the
 * binding + title + source link + declared ticket ids. It stores NO status. Every
 * status cell — running work, deaths, completion/verification, next step/owner —
 * is JOINED LIVE at render from that fact's existing owner (the running snapshot,
 * the agent-outcomes ledger, the board). Because the request holds no status it
 * cannot disagree with the board: it IS the board / liveness / outcomes, grouped
 * by the declared request key. That is both the ARCH-010 answer and the
 * anti-staleness guarantee. NEVER add a cached status field to RequestRecord —
 * that single shortcut recreates the "unmaintained summary rail" the origin
 * review rejected.
 *
 * SAME STRUCTURE AS decisions.ts / outcomes.ts: server-owned, single-writer, a
 * small JSON store under the data dir, written with `writeAtomic` (temp + fsync +
 * rename) so a crash mid-write never truncates it, and read tolerantly so a
 * partial/concurrent read yields an empty ledger rather than an error.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

import { dataDir, ensureDir, writeAtomic } from '../lib/paths.ts';
import { quarantine, readCapped } from './store-io.ts';

/**
 * A declared request binding. NO STATUS — see the header. `title` and `source`
 * are the identity the orchestrator wrote; `tickets` is the declared membership
 * (joined live against the board by id). Everything a reader wants to KNOW about
 * the request (is it running? did a lane die? is it verified?) is read elsewhere.
 */
export interface RequestRecord {
  /** The declared id, e.g. `REQ-7`. Unique per session. */
  id: string;
  /** The station session (AgentSession.id) this request belongs to. EPHEMERAL:
   *  a new one is minted every server start, so a resumed session gets a fresh
   *  station id and this value no longer identifies the conversation after a
   *  restart. The file is keyed by it (one writer per station id = the data-loss
   *  guarantee), but lookups resolve through `sdkSessionId` too (see below). */
  stationSessionId: string;
  /** The DURABLE conversation identity (the SDK/CLI session id that survives
   *  resume — `AgentSession.sdkSessionId`), recorded going forward so a request
   *  declared before a restart stays reachable after it. Null only for legacy
   *  records written before FEAT-126 round-9, or if the sdk id was not yet known
   *  at declaration time. This is the same durable key `AgentOutcome` already
   *  carries (outcomes.ts) — NOT a second derivation, the same owner's id. */
  sdkSessionId: string | null;
  /** The project the declaring turn belonged to, for board joins. May be null. */
  projectId: string | null;
  /** The human title the orchestrator declared. */
  title: string;
  /** What KIND of request this is (FEAT-126 Questions half): a `task` (board work,
   *  the default and every legacy record) or a `question` (answered in prose, whose
   *  answer the rail shows). An IDENTITY attribute the owner declares — NOT a status
   *  (the keystone still holds: no derived/cached state on the record). */
  kind: 'question' | 'task';
  /** The source user-message uuid (a transcript anchor), or null. */
  source: string | null;
  /** Declared ticket ids bound to this request. Joined live against the board. */
  tickets: string[];
  createdAt: string;
  updatedAt: string;
  /** FEAT-126 r25 (item 3) — a MONOTONIC per-write insertion sequence, stamped on
   *  every create/update (`nextWriteSeq()`). It breaks a same-millisecond
   *  `updatedAt`/`createdAt` tie by ACTUAL write order instead of station-id lexical
   *  order (the r24 cross-provider verify finding 3: an obsolete title shown when the
   *  older station id sorts later). Optional for back-compat: a legacy record written
   *  before r25 has none (treated as oldest), so existing files still read as
   *  well-shaped (extra/absent fields are tolerated by `isRequestRecord`). Within a
   *  single process the counter is strictly increasing, so two records this process
   *  wrote are always ordered by when they were written; the realistic same-ms tie is
   *  two writes in ONE process (a restart re-declare lands seconds apart, so its
   *  `updatedAt` differs and `seq` is never consulted). */
  seq?: number;
}

/** The identity an `orchard-request` block declares (no status, ever). */
export interface RequestDeclaration {
  id: string;
  title: string;
  kind: 'question' | 'task';
  source: string | null;
  tickets: string[];
}

/**
 * An ANSWER binding (FEAT-126 Questions half), declared by the answering agent on
 * an `orchard-answer` block (`req=REQ-N summary="…"`). It binds an answer to a
 * question and carries the one-line summary the rail shows. Stored SEPARATELY from
 * the request record — NEVER as a cached answer/state ON RequestRecord (the §7
 * falsifier). The question's STATE (waiting / answered-new / seen) is DERIVED: a
 * question with a bound answer is "answered"; "new vs seen" is a client-local
 * (per-device) fact, never stored server-side.
 */
export interface AnswerRecord {
  /** The question id this answer binds to (`req=`). */
  reqId: string;
  stationSessionId: string;
  sdkSessionId: string | null;
  /** The one-line answer the rail shows. */
  summary: string;
  /** A transcript anchor to the answer block (a short quote), or null. */
  source: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AnswerDeclaration {
  reqId: string;
  summary: string;
  source: string | null;
}

/* ─────────────────────────────── storage layout ─────────────────────────────
 *
 * ONE FILE PER SESSION, under `dataDir()/requests/<enc(sessionId)>.json`, each
 * holding only that session's RequestRecord[]. This is the DESIGN fix for the
 * cross-session data-loss FEAT-126 round-1 independent verify found (run
 * 25cdb5ae): the old single shared `requests.json` was mutated read-all →
 * write-all, so any session's write rewrote the WHOLE file from the snapshot it
 * had read. Two ways that lost other sessions' bindings:
 *   1. concurrent writers (two server processes) — each rewrote the file from a
 *      stale read, dropping the record the other had just added (lost update);
 *   2. a transient/torn read — `readAll` returned [] for an unreadable file (its
 *      own "tolerant" contract), and the write then put [newRecord] over
 *      everything, WIPING every other session.
 * A per-session file removes the shared write target entirely: a write for
 * session A can only ever touch A's file, so it is STRUCTURALLY impossible for
 * it to disturb session B's bindings (ARCH-010 — no second place able to hold a
 * different answer, and no shared array to clobber). Each session has exactly
 * one writer (its one driving server process), so its own file is never torn by
 * a concurrent write of itself.
 *
 * Belt-and-braces for the torn-read half: a read distinguishes "no file yet"
 * (genuinely empty, safe to create) from "file present but unreadable" (torn /
 * mid-write / corrupt). An upsert REFUSES to write over an unreadable file — a
 * gap, not a wipe. The declaration is latest-wins and re-emitted next turn, so a
 * skipped upsert self-heals, whereas a clobber is permanent.
 *
 * NOTE (arch-watch): decisions.ts and outcomes.ts share the old read-all/
 * write-all-one-shared-file shape and the same latent defect; they are
 * lower-frequency and out of scope for this ticket — flagged, not fixed here.
 */
function storeDir(): string {
  return path.join(dataDir(), 'requests');
}

/** The per-session store file. `encodeURIComponent` is injective and strips the
 *  path separators an opaque session id might contain, so no two ids collide and
 *  none escapes the store dir. */
function sessionFile(sid: string): string {
  return path.join(storeDir(), `${encodeURIComponent(sid)}.json`);
}

interface SessionRead {
  records: RequestRecord[];
  /** false = the file is present but could not be read as a WELL-SHAPED record
   *  array (torn / mid-write / corrupt / valid-JSON-of-the-wrong-shape / too big).
   *  A writer must NOT clobber it (quarantine first); a reader returns empty. */
  ok: boolean;
}

/**
 * A per-session store file bigger than this is treated as corrupt WITHOUT being
 * read into memory (a session realistically holds a handful of ~300-byte records;
 * even thousands stay well under a megabyte). This bounds a hostile/garbage file
 * so a "huge file" can never OOM or stall the read path — it is refused like any
 * other wrong shape.
 */
const MAX_SESSION_FILE_BYTES = 4 * 1024 * 1024;

/**
 * FULL shape validation (round-5 finding): `Array.isArray` alone let valid JSON
 * of the WRONG SHAPE through — an array of malformed rows became "records", so a
 * read threw (e.g. `undefined.localeCompare` when sorting a row with no
 * `createdAt`) and a write clobbered the file. A record must be a plain object
 * with every required field present and correctly typed; unknown EXTRA fields are
 * tolerated (forward-compatible). One bad row makes the WHOLE file corrupt.
 */
function isRequestRecord(o: unknown): o is RequestRecord {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  const r = o as Record<string, unknown>;
  const str = (v: unknown) => typeof v === 'string';
  const strOrNull = (v: unknown) => v === null || typeof v === 'string';
  return (
    str(r.id) && (r.id as string).length > 0 &&
    str(r.stationSessionId) && (r.stationSessionId as string).length > 0 &&
    // sdkSessionId is OPTIONAL for back-compat: a legacy record written before
    // round-9 has no such field, and must still read as well-shaped (absent ⇒ ok;
    // present ⇒ must be a string or null). Making it required would make every
    // legacy file "wrong shape" → unreadable → quarantined on the next write.
    (r.sdkSessionId === undefined || strOrNull(r.sdkSessionId)) &&
    // kind is OPTIONAL for back-compat (a legacy record has none ⇒ reads as task
    // on the join side); present ⇒ must be one of the two known kinds.
    (r.kind === undefined || r.kind === 'question' || r.kind === 'task') &&
    strOrNull(r.projectId) &&
    str(r.title) &&
    strOrNull(r.source) &&
    Array.isArray(r.tickets) && (r.tickets as unknown[]).every(str) &&
    str(r.createdAt) &&
    str(r.updatedAt)
  );
}

function readFile(file: string): SessionRead {
  // Bounded read on the fd (store-io.readCapped) — no stat→read TOCTOU, and a
  // file over the cap is refused without being read into memory.
  const res = readCapped(file, MAX_SESSION_FILE_BYTES);
  if (res.kind === 'absent') return { records: [], ok: true };
  if (res.kind !== 'ok') return { records: [], ok: false }; // toobig | error — present but unreadable
  let parsed: unknown;
  try {
    parsed = JSON.parse(res.data);
  } catch {
    return { records: [], ok: false }; // torn / partial / non-JSON — do not clobber
  }
  // Valid JSON but must be an ARRAY of WELL-SHAPED records — anything else (an
  // object, null, an array with a malformed/mistyped row) is corrupt, never
  // clobbered, never returned as records (so a read can't throw on it).
  if (!Array.isArray(parsed) || !parsed.every(isRequestRecord)) return { records: [], ok: false };
  return { records: parsed as RequestRecord[], ok: true };
}

function readSession(sid: string): SessionRead {
  return readFile(sessionFile(sid));
}

/* FEAT-126 r25 (item 3) — a process-monotonic write sequence. Stamped on every
 * request/answer-store record this process writes, so a same-millisecond
 * `updatedAt` tie between two records this process produced is broken by ACTUAL
 * write order, never by station-id lexical order (the r24 cross-provider finding
 * 3). It is strictly increasing within a process and is SEEDED (`seedSeqFrom`) above
 * any seq already in the file being written, so a restart (counter back to 0) never
 * re-issues a seq ≤ an existing record's and inverts their order. A cross-restart
 * duplicate is anyway written seconds apart (distinct `updatedAt`), so a same-ms tie
 * resolved by seq is in practice always within one process. */
let writeSeqCounter = 0;
let seqSeededGlobally = false;
function nextWriteSeq(): number { return ++writeSeqCounter; }
/** Raise the counter above any seq already persisted in a given record set. Cheap
 *  (one pass). Used by the global seed below over EVERY store file. */
function seedSeqFrom(records: Array<{ seq?: number }>): void {
  for (const r of records) if (typeof r.seq === 'number' && r.seq > writeSeqCounter) writeSeqCounter = r.seq;
}
/**
 * FEAT-126 r26 (item 1) — seed the process-wide write-seq counter ONCE, from the
 * MAX `seq` across EVERY request store file, before this process issues any seq.
 *
 * WHY GLOBAL, not per-file (the r25 → r26 regression fix). `seedSeqFrom(all)` seeded
 * only from the CURRENT station's own file. A restart+resume mints a FRESH station id
 * for the SAME durable conversation, so `upsert` opens a NEW, EMPTY station file and
 * the counter stayed 0 → the resume re-emitted REQ-N as `seq=1`, colliding with the
 * pre-restart duplicate's `seq=1` in another file. A same-ms `updatedAt` tie then fell
 * through to station-id lexical order and `listForIds` showed the OBSOLETE title (the
 * r25 cross-provider finding 1, run 01a21112). Seeding from ALL files makes the counter
 * strictly greater than every seq ANY prior process persisted — in this file or any
 * other station file of the conversation — so every record this process writes is
 * MONOTONICALLY later by construction, and the tie-break NEVER reaches station-lexical
 * order for a cross-restart duplicate. One bounded pass over the store dir (a handful of
 * small files), run lazily at first write; a torn/oversize file in the scan is skipped,
 * never thrown on. The one-live-writer-per-conversation contract means no concurrent
 * process raises a file's seq after this seed, so the max is stable for our writes. */
function seedSeqGlobalOnce(): void {
  if (seqSeededGlobally) return;
  seqSeededGlobally = true;
  let files: string[] = [];
  try { files = fs.readdirSync(storeDir()); } catch { files = []; }
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const read = readFile(path.join(storeDir(), f));
    if (!read.ok) continue; // torn / oversize — skip, never throw
    seedSeqFrom(read.records);
  }
}

function writeSession(sid: string, records: RequestRecord[]): void {
  ensureDir(storeDir());
  writeAtomic(sessionFile(sid), JSON.stringify(records, null, 2));
}

/* ─────────────────────────── the orchard-request block parser ─────────────────
 *
 * A leading (or short-lead-in) fenced code block whose info-string is
 * `orchard-request`, parallel to `orchard-digest`. Body is JSON:
 *
 *   ```orchard-request
 *   { "id": "REQ-7", "title": "…", "source": "<uuid>", "tickets": ["FEAT-126"] }
 *   ```
 *
 * TWO STRICTNESSES, both from the same failure class parseDispatchDeclaration
 * guards (a recogniser over prose returning the wrong answer):
 *  1. A block QUOTED inside another fence is IGNORED. The scan is a state machine:
 *     once inside ANY fence, everything until its matching close is body — a
 *     `orchard-request` example inside a bash/markdown block never opens. This is
 *     what lets a lane document the grammar without declaring it.
 *  2. Malformed / wrong-shape JSON yields NOTHING for that block (a gap, not a
 *     guess) — never a fabricated record.
 * Multiple blocks in one turn are allowed (a turn may open several requests).
 */
// A fence OPENS on any run of ≥3 backticks/tildes followed by an OPTIONAL info
// string — which may be MULTIPLE whitespace-separated tokens (CommonMark:
// ```` ```markdown title=x ````). The old pattern anchored `[ \t]*$` right after a
// single `[^\s]*` token, so a multi-token info string did not match at all and
// the fence never opened — its body (incl. a quoted `orchard-request`) then leaked
// as top-level (FEAT-126 r1 finding). Capturing the WHOLE info string and keying
// on its FIRST token keeps every fence's body inert while still recognising a real
// `orchard-request` open (a single-token info string).
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/;

function closeReFor(run: string): RegExp {
  const ch = run[0] === '`' ? '`' : '~';
  return new RegExp(`^ {0,3}\\${ch}{${run.length},}[ \\t]*$`);
}

/**
 * Every top-level fenced block whose info-string's FIRST token is `name`, in
 * document order, as `{ info, body }` — `info` is the WHOLE info string (so a
 * caller can read a block's attributes, e.g. `orchard-answer req=… summary=…`),
 * `body` is the fenced content. A block quoted inside another fence is inert
 * (the scan is a state machine); an unterminated fence declares nothing.
 */
function extractBlocks(text: string, name: string): Array<{ info: string; body: string }> {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out: Array<{ info: string; body: string }> = [];
  let i = 0;
  while (i < lines.length) {
    const m = FENCE_OPEN_RE.exec(lines[i]);
    if (!m) { i++; continue; }
    const run = m[1];
    const info = (m[2] || '').trim();
    const first = info.split(/[ \t]+/)[0].toLowerCase();
    const closeRe = closeReFor(run);
    let j = i + 1;
    const body: string[] = [];
    while (j < lines.length && !closeRe.test(lines[j])) { body.push(lines[j]); j++; }
    if (j < lines.length && first === name) out.push({ info, body: body.join('\n') });
    i = j + 1; // skip past the close; body lines were consumed, so nested fences never re-open
  }
  return out;
}

/** Every top-level `orchard-request` block body in `text`, in document order. */
export function extractRequestBlocks(text: string): string[] {
  return extractBlocks(text, 'orchard-request').map((b) => b.body);
}

/** Parse one block body into a declaration, or null (malformed / wrong shape). */
export function parseRequestDeclaration(jsonText: string): RequestDeclaration | null {
  let parsed: unknown;
  try { parsed = JSON.parse(jsonText); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const o = parsed as Record<string, unknown>;
  const id = typeof o.id === 'string' ? o.id.trim() : '';
  if (!/^REQ-\d+$/.test(id)) return null; // an id is the one required fact; no id → no request
  const title = typeof o.title === 'string' ? o.title.trim() : '';
  if (!title) return null; // a request with no title carries nothing a reader can act on
  // kind defaults to 'task' (spec §2: every existing declaration keeps its
  // current meaning); only the exact string 'question' selects a question.
  const kind: 'question' | 'task' = o.kind === 'question' ? 'question' : 'task';
  const source = typeof o.source === 'string' && o.source.trim() ? o.source.trim() : null;
  const tickets = Array.isArray(o.tickets)
    ? [...new Set(o.tickets.map((t) => (typeof t === 'string' ? t.trim() : '')).filter(Boolean))]
    : [];
  return { id, title, kind, source, tickets };
}

/** True iff two declarations for the same id carry the same facts (tickets as a
 *  set — order/dup-insensitive, already trimmed by parseRequestDeclaration). */
function sameDeclaration(a: RequestDeclaration, b: RequestDeclaration): boolean {
  if (a.title !== b.title || a.source !== b.source || a.kind !== b.kind) return false;
  if (a.tickets.length !== b.tickets.length) return false;
  const sa = [...a.tickets].sort();
  const sb = [...b.tickets].sort();
  return sa.every((t, i) => t === sb[i]);
}

/**
 * Every valid request declaration in an assistant turn's text, resolved per id.
 *
 * WITHIN ONE TURN two declarations that DISAGREE about the same id yield NOTHING
 * for that id — a gap, not a guess (the same strictness parseDispatchDeclaration
 * applies to a repeated-but-conflicting key: "a guess is not a fact"). Identical
 * repeats collapse to one. This is per-turn: cross-turn refinement stays
 * latest-wins, because that happens across separate `observeAssistantText` calls,
 * each parsing one turn.
 */
export function parseRequestsFromText(text: string): RequestDeclaration[] {
  const raw: RequestDeclaration[] = [];
  for (const body of extractRequestBlocks(text)) {
    const d = parseRequestDeclaration(body);
    if (d) raw.push(d);
  }
  const byId = new Map<string, { decl: RequestDeclaration; conflict: boolean }>();
  const order: string[] = [];
  for (const d of raw) {
    const cur = byId.get(d.id);
    if (!cur) { byId.set(d.id, { decl: d, conflict: false }); order.push(d.id); }
    else if (!cur.conflict && !sameDeclaration(cur.decl, d)) cur.conflict = true;
  }
  const out: RequestDeclaration[] = [];
  for (const id of order) {
    const e = byId.get(id)!;
    if (!e.conflict) out.push(e.decl); // a conflicting id is dropped: a gap, never a last-wins guess
  }
  return out;
}

/* ───────────────────── the orchard-answer binding parser ──────────────────────
 *
 * An `orchard-answer` block binds an answer to a question when its info string
 * carries a JSON binding header `{ "req":"REQ-N", "summary":"…" }`, parsed by
 * `JSON.parse` — the SAME machinery `parseRequestDeclaration` uses. The body stays
 * the always-shown deliverable prose (rendered unchanged); we read the header for
 * the binding, with a first-sentence body fallback for the summary. A block with no
 * header (or no `req`) is an ordinary deliverable and binds nothing.
 *
 * WHY JSON, NOT free-text attributes (FEAT-126 round-11 (b) REDESIGN). The binding
 * used to be `req=REQ-N summary="…"` scanned off the info string. The summary is
 * PROSE — it can carry the delimiter (a bare apostrophe "don't"/"can't"/"it's", a
 * quote, or the literal "req="), so no quote-escaping regex converged: round 9
 * patched escaped quotes, round 10's clean-room verify immediately found the bare
 * apostrophe truncating the summary span early and re-exposing an inner `req=` that
 * STOLE the binding. In a JSON value a quote/apostrophe/literal "req=" is OPAQUE
 * data — it cannot truncate the value or steal the binding, BY CONSTRUCTION. This
 * is ARCH-010's "delete the heuristic, don't patch it" and ends the per-round churn.
 *
 * Fence-inert (a quoted example never binds — extractBlocks is a state machine) and,
 * like the request parser, an UNPARSEABLE binding declares NOTHING (a gap, not a
 * guess), never a mis-binding. Within a turn the answer rule is LATEST-WINS (round-9
 * b2: an answer is a correction, deliberately unlike the request parser's conflict→gap).
 */

/** First sentence of the answer body (fallback summary), clamped. */
function firstSentence(body: string): string {
  const flat = String(body ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  const m = /^(.*?[.!?])(\s|$)/.exec(flat);
  const s = (m ? m[1] : flat).trim();
  return s.length > 240 ? `${s.slice(0, 237)}…` : s;
}

/**
 * Parse one `orchard-answer` block's JSON binding header into a declaration, or
 * null. `info` is the WHOLE info string (`orchard-answer {…json…}`); the binding is
 * the JSON object AFTER the first token. Null when: there is no header, the header
 * is not a JSON object, it fails `JSON.parse`, or it carries no valid `req` id —
 * each an ordinary deliverable that binds nothing (a gap, never a guess). A quote,
 * apostrophe, or literal "req=" inside a value is opaque — JSON.parse keeps it as
 * data, so it can neither truncate the summary nor steal the binding.
 */
function parseAnswerBinding(info: string, body: string): AnswerDeclaration | null {
  const after = String(info ?? '').replace(/^\S+\s*/, '').trim(); // drop the `orchard-answer` token
  if (!after || after[0] !== '{') return null; // no structured binding ⇒ ordinary deliverable
  let parsed: unknown;
  try { parsed = JSON.parse(after); } catch { return null; } // unparseable ⇒ binds nothing
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  const reqId = typeof o.req === 'string' ? o.req.trim() : '';
  if (!/^REQ-\d+$/.test(reqId)) return null; // no valid question id ⇒ no binding
  const summaryAttr = typeof o.summary === 'string' ? o.summary.trim() : '';
  const summary = summaryAttr || firstSentence(body);
  if (!summary) return null; // nothing a reader can act on
  return { reqId, summary, source: firstSentence(body) || null };
}

/** Parse every answer binding an assistant turn declares, resolved per question
 *  id (identical repeats collapse; within a turn LATEST-WINS — an answer is a
 *  correction, not a competing identity, so unlike the request parser's conflict→gap). */
export function parseAnswersFromText(text: string): AnswerDeclaration[] {
  const raw: AnswerDeclaration[] = [];
  for (const { info, body } of extractBlocks(text, 'orchard-answer')) {
    const d = parseAnswerBinding(info, body);
    if (d) raw.push(d);
  }
  // round-9 finding b2: an answer is a CORRECTION, not a competing identity claim,
  // so the answer rule is LATEST-WINS within a turn (spec §3) — DELIBERATELY unlike
  // parseRequestsFromText's conflict→gap (two disagreeing request IDENTITIES are a
  // gap because a guess is not a fact; two answers to one question are the agent
  // refining its own answer, so the later one is the answer). Identical repeats
  // collapse naturally (last wins the same value).
  const byId = new Map<string, AnswerDeclaration>();
  const order: string[] = [];
  for (const d of raw) {
    if (!byId.has(d.reqId)) order.push(d.reqId);
    byId.set(d.reqId, d);
  }
  return order.map((id) => byId.get(id)!);
}

/* ───────────────────────────── the answer store ──────────────────────────────
 * A parallel per-session store (`dataDir()/request-answers/<enc(sid)>.json`),
 * using the SAME data-loss discipline as the request store (one writer per file,
 * no-clobber on a torn read). Kept SEPARATE from the request record so the
 * keystone holds: RequestRecord caches no answer/state (spec §7 falsifier). */
function answerDir(): string { return path.join(dataDir(), 'request-answers'); }
function answerFile(sid: string): string { return path.join(answerDir(), `${encodeURIComponent(sid)}.json`); }

function isAnswerRecord(o: unknown): o is AnswerRecord {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  const r = o as Record<string, unknown>;
  const str = (v: unknown) => typeof v === 'string';
  const strOrNull = (v: unknown) => v === null || typeof v === 'string';
  return (
    str(r.reqId) && (r.reqId as string).length > 0 &&
    str(r.stationSessionId) && (r.stationSessionId as string).length > 0 &&
    (r.sdkSessionId === undefined || strOrNull(r.sdkSessionId)) &&
    str(r.summary) && strOrNull(r.source) &&
    str(r.createdAt) && str(r.updatedAt)
  );
}

function readAnswerFile(file: string): { records: AnswerRecord[]; ok: boolean } {
  const res = readCapped(file, MAX_SESSION_FILE_BYTES);
  if (res.kind === 'absent') return { records: [], ok: true };
  if (res.kind !== 'ok') return { records: [], ok: false };
  let parsed: unknown;
  try { parsed = JSON.parse(res.data); } catch { return { records: [], ok: false }; }
  if (!Array.isArray(parsed) || !parsed.every(isAnswerRecord)) return { records: [], ok: false };
  return { records: parsed as AnswerRecord[], ok: true };
}

/** Upsert an answer binding (latest-wins per (session, question id)). */
export function upsertAnswer(
  stationSessionId: string, sdkSessionId: string | null, decl: AnswerDeclaration,
): AnswerRecord {
  const sid = String(stationSessionId ?? '').trim();
  if (!sid) throw new Error('stationSessionId is required');
  const sdk = typeof sdkSessionId === 'string' && sdkSessionId.trim() ? sdkSessionId.trim() : null;
  const now = new Date().toISOString();
  const read = readAnswerFile(answerFile(sid));
  if (!read.ok) quarantine(answerFile(sid), `request-answers(session ${sid})`);
  const all = read.ok ? read.records : [];
  const existing = all.find((r) => r.reqId === decl.reqId);
  if (existing) {
    existing.summary = decl.summary;
    existing.source = decl.source;
    existing.sdkSessionId = sdk ?? existing.sdkSessionId ?? null;
    existing.updatedAt = now;
    ensureDir(answerDir());
    writeAtomic(answerFile(sid), JSON.stringify(all, null, 2));
    return existing;
  }
  const rec: AnswerRecord = {
    reqId: decl.reqId, stationSessionId: sid, sdkSessionId: sdk,
    summary: decl.summary, source: decl.source, createdAt: now, updatedAt: now,
  };
  all.push(rec);
  ensureDir(answerDir());
  writeAtomic(answerFile(sid), JSON.stringify(all, null, 2));
  return rec;
}

/** Answer bindings reachable from any of a session's identities (durable-id
 *  resolution, same as listForIds). De-duped by question id, newest wins. */
export function answersForIds(ids: Array<string | null | undefined>): AnswerRecord[] {
  const want = new Set(ids.map((x) => String(x ?? '').trim()).filter(Boolean));
  if (!want.size) return [];
  const byReq = new Map<string, AnswerRecord>();
  const take = (r: AnswerRecord) => {
    const prev = byReq.get(r.reqId);
    if (!prev || r.updatedAt.localeCompare(prev.updatedAt) > 0) byReq.set(r.reqId, r);
  };
  let files: string[] = [];
  try { files = fs.readdirSync(answerDir()); } catch { files = []; }
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const read = readAnswerFile(path.join(answerDir(), f));
    if (!read.ok) continue;
    for (const r of read.records) {
      if (want.has(r.stationSessionId) || (r.sdkSessionId && want.has(r.sdkSessionId))) take(r);
    }
  }
  return [...byReq.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/* ─────────────────────────────────── the store ──────────────────────────────── */

export interface UpsertInput {
  stationSessionId: string;
  /** The durable conversation id (sdkSessionId). Recorded so the binding stays
   *  reachable after a restart mints a new station id. Optional (may be unknown). */
  sdkSessionId?: string | null;
  projectId?: string | null;
  decl: RequestDeclaration;
}

/**
 * Upsert a declared binding into its OWN session's file. LATEST-WINS per
 * (station session, request id): a re-emitted `orchard-request` for the same id
 * updates its title / kind / tickets in place, exactly like a ticket status line.
 * Never stores a status.
 *
 * DATA-LOSS SAFETY (FEAT-126 round-13 (a) REDESIGN — delete the cross-file write).
 * `upsert` reads and writes ONLY this station's own file — the single-writer-per-
 * file invariant the per-session-file design was created for (round-1 data-loss
 * fix). Earlier rounds added a cross-file write-back (`findDurableRecord` +
 * `writeSession(ownerSid, …)`) to UPDATE a restart-survivor record filed under a
 * defunct station id, so a resume would not create a second physical record. That
 * was the only thing that wrote another file, so it was also the only thing that
 * could lose another file's update — and it still did not make a leftover duplicate
 * deterministic. It is DELETED. A resume now simply CREATES a new record in its own
 * new-station file; the duplicate is tolerated and RECONCILED READ-SIDE by
 * `listForIds` (source from the earliest-createdAt record — the write-once
 * identity; title/kind/tickets latest-wins). Lost update is impossible by
 * construction, with or without the one-live-writer contract.
 *
 * `source` is still write-once PER FILE: a re-emit for an id already in this file
 * leaves its stamped `source` untouched (no override path — round-13 (a) deleted
 * `overrideSource`; the positional trigger uuid is the sole writer of `source`).
 *
 * If this session's file is present but unreadable (torn / mid-write / corrupt /
 * valid-JSON-of-the-wrong-shape / too big) it is NEVER clobbered — the corrupt
 * bytes are QUARANTINED aside (renamed) first, then a fresh file is written.
 * Because requests re-emit latest-wins, the session self-heals. Returns the stored
 * record (always — the write is never silently skipped).
 */
export function upsert(input: UpsertInput): RequestRecord {
  const sid = String(input.stationSessionId ?? '').trim();
  if (!sid) throw new Error('stationSessionId is required');
  const { decl } = input;
  const now = new Date().toISOString();
  const read = readSession(sid);
  // A present-but-unreadable file is preserved (quarantine), never overwritten as
  // if empty; we then start fresh from an empty set for this session. requests
  // re-emit latest-wins, so the session self-heals after a quarantine.
  if (!read.ok) quarantine(sessionFile(sid), `requests(session ${sid})`);
  const all = read.ok ? read.records : [];
  const sdk = typeof input.sdkSessionId === 'string' && input.sdkSessionId.trim()
    ? input.sdkSessionId.trim() : null;
  // Resolve the existing record in THIS station's own file ONLY (round-13 (a)): a
  // resume-created duplicate under a defunct station id is left alone here and
  // reconciled on READ by listForIds. One write touches one file.
  seedSeqGlobalOnce(); // keep seq monotonic across restarts for EVERY store file (r26 item 1)
  const existing = all.find((r) => r.id === decl.id) ?? null;
  if (existing) {
    existing.title = decl.title;
    existing.kind = decl.kind;
    // `source` is WRITE-ONCE (round-11 #1 / round-13 (a)): a re-emit of REQ-N (e.g.
    // to add a ticket) must NOT move the originating-turn anchor to the current
    // turn's trigger. There is no override path — the positional trigger uuid
    // stamped at creation is the sole writer of this fact (ARCH-010).
    existing.tickets = decl.tickets;
    existing.projectId = input.projectId ?? existing.projectId ?? null;
    // Fill the durable id if newly known (additive back-fill: a record first
    // written before the sdk id was available gets it stamped on the next
    // re-emit, so it becomes restart-reachable without rewriting anything else).
    existing.sdkSessionId = sdk ?? existing.sdkSessionId ?? null;
    existing.updatedAt = now;
    existing.seq = nextWriteSeq(); // r25 (item 3): re-touch moves it later in write order
    writeSession(sid, all);
    return existing;
  }
  const rec: RequestRecord = {
    id: decl.id,
    stationSessionId: sid,
    sdkSessionId: sdk,
    projectId: input.projectId ?? null,
    title: decl.title,
    kind: decl.kind,
    source: decl.source,
    tickets: decl.tickets,
    createdAt: now,
    updatedAt: now,
    seq: nextWriteSeq(),
  };
  all.push(rec);
  writeSession(sid, all);
  return rec;
}

/** A transcript-anchor uuid (the server-minted send identity). */
const SOURCE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(s: unknown): s is string {
  return typeof s === 'string' && SOURCE_UUID_RE.test(s.trim());
}

/**
 * Observe an assistant turn's full text and upsert every request it DECLARES.
 * Written by the server from frames it already receives (the outcomes.ts
 * precedent) — no model tokens, no second writer. Returns the records stored.
 *
 * POSITIONAL SOURCE (FEAT-126 round-10 redesign; round-13 (a): the SOLE writer).
 * The client "not sorted yet" net is an ID-SET difference over request `source`
 * uuids, so the server writes `source` as a real transcript uuid — the
 * server-minted send uuid of the typed user turn THIS assistant turn is replying to
 * (`triggerUuid`, the positional fact agent-bridge already holds). It resolves from
 * that in-memory id, NOT by re-reading a possibly-truncated transcript. The
 * positional trigger uuid is the ONLY writer of `source` (round-13 (a) deleted the
 * agent-declared-uuid override: a uuid-shaped agent string competing with the
 * server anchor is a second writer of one owned fact, which ARCH-010 forbids). The
 * keystone still holds — a correct anchor is identity, not status.
 */
export function observeAssistantText(
  stationSessionId: string,
  projectId: string | null,
  text: string,
  sdkSessionId: string | null = null,
  triggerUuid: string | null = null,
): RequestRecord[] {
  const sid = String(stationSessionId ?? '').trim();
  if (!sid) return [];
  // Also observe any answer bindings the SAME turn declared (orchard-answer
  // req=/summary=). Stored in the separate answer store; never on RequestRecord.
  try {
    for (const a of parseAnswersFromText(text)) upsertAnswer(sid, sdkSessionId, a);
  } catch { /* an answer-store write must never take a turn down */ }
  const trig = isUuid(triggerUuid) ? triggerUuid.trim() : null;
  return parseRequestsFromText(text).map((decl) => {
    // The positional trigger uuid is the creation source; it NEVER overwrites an
    // existing (write-once) source on a re-emit. A non-uuid agent `decl.source`
    // survives only as a last-resort legacy fallback (it will not match the net and
    // renders no jump — (c)), never as an override of the server anchor.
    const source = trig ?? decl.source;
    return upsert({
      stationSessionId: sid, sdkSessionId, projectId,
      decl: { ...decl, source },
    });
  });
}

/** Legacy records predate `kind`/`sdkSessionId`; present a complete record to
 *  readers so the client never has to special-case an absent field (kind ⇒ task). */
function normalize(r: RequestRecord): RequestRecord {
  return {
    ...r,
    kind: r.kind === 'question' ? 'question' : 'task',
    sdkSessionId: r.sdkSessionId ?? null,
  };
}

/** The declared bindings for one session, oldest first (declaration order). */
export function listForSession(stationSessionId: string): RequestRecord[] {
  const sid = String(stationSessionId ?? '').trim();
  if (!sid) return [];
  return readSession(sid).records
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(normalize);
}

/**
 * The declared bindings reachable from ANY of a session's identities, oldest
 * first and de-duplicated by request id.
 *
 * WHY THIS EXISTS (round-9, the restart data-loss fix). The per-session FILE is
 * keyed by the EPHEMERAL station id, which a restart replaces. So after a resume
 * the endpoint no longer has the station id the binding was filed under — it has
 * only the NEW station id and the DURABLE `sdkSessionId`. Matching on the durable
 * id recorded INSIDE each record (not just the filename) reaches a binding filed
 * under a now-defunct station id, exactly as `outcomes.list` matches
 * `stationSessionId || sdkSessionId` across its ledger. Reads only — never writes,
 * so the one-writer-per-file data-loss guarantee is untouched.
 *
 * Fast path first (direct read of each candidate's own file). Then a bounded scan
 * of the store dir picks up records whose FILE name is a defunct id but whose
 * recorded `sdkSessionId` matches — the restart-survivor case. The store holds a
 * handful of small files per project lifetime (7 after months of real use), so the
 * scan is cheap; a torn/unreadable file in the scan is skipped, never thrown on.
 */
export function listForIds(ids: Array<string | null | undefined>): RequestRecord[] {
  const want = new Set(ids.map((x) => String(x ?? '').trim()).filter(Boolean));
  if (!want.size) return [];
  // RECONCILE DUPLICATES READ-SIDE (FEAT-126 round-13 (a)). A logical request id can
  // now have MORE THAN ONE physical record across a durable conversation: `upsert`
  // writes only its own station file, so a resume (new station id, same sdk id) that
  // re-emits REQ-N creates a SECOND record instead of updating the first. All such
  // records belong to the SAME conversation (the candidate ids are one live
  // session's identities), so they are MERGED into one served record, DETERMINISTICALLY:
  //   · source     — from the EARLIEST-created physical record (write-once identity;
  //                  the original first-stamped trigger uuid), so a leftover A/C pair
  //                  ALWAYS serves source A regardless of which station re-emits or
  //                  which boot reads it (fixes round-12 #3 and its restart flip).
  //   · createdAt  — the earliest (the request's identity/age).
  //   · title/kind/tickets/projectId/updatedAt — from the LATEST-updated record
  //                  (a re-emit after resume reflects the new tickets while keeping A's source).
  // Ties broken on stationSessionId so the merge is independent of scan order.
  interface Agg { oldest: RequestRecord; newest: RequestRecord }
  const byReqKey = new Map<string, Agg>();
  // FEAT-126 r25 (item 3) — tie-break a same-ms timestamp by MONOTONIC INSERTION
  // ORDER (the persisted `seq`), never station-id lexical order (the r24
  // cross-provider verify finding 3: an obsolete title shown because the older
  // station id sorted later). A legacy record has no `seq` → treated as oldest
  // (-1); when BOTH collide on timestamp AND seq (two seqless legacy records), the
  // later-CREATED record is the more recent declaration (a restart re-declare is
  // created later), and station-id lexical is only the final, deterministic
  // last resort so the merge stays independent of scan order.
  const seqOf = (r: RequestRecord) => (typeof r.seq === 'number' ? r.seq : -1);
  const earlier = (a: RequestRecord, b: RequestRecord) => {
    const c = a.createdAt.localeCompare(b.createdAt);
    if (c !== 0) return c < 0;
    const s = seqOf(a) - seqOf(b);
    if (s !== 0) return s < 0;
    return a.stationSessionId.localeCompare(b.stationSessionId) < 0;
  };
  const later = (a: RequestRecord, b: RequestRecord) => {
    const c = a.updatedAt.localeCompare(b.updatedAt);
    if (c !== 0) return c > 0;
    const s = seqOf(a) - seqOf(b);
    if (s !== 0) return s > 0;
    const cc = a.createdAt.localeCompare(b.createdAt); // later-created ⇒ more recent declaration
    if (cc !== 0) return cc > 0;
    return a.stationSessionId.localeCompare(b.stationSessionId) > 0;
  };
  const take = (r: RequestRecord) => {
    const cur = byReqKey.get(r.id);
    if (!cur) { byReqKey.set(r.id, { oldest: r, newest: r }); return; }
    if (earlier(r, cur.oldest)) cur.oldest = r;
    if (later(r, cur.newest)) cur.newest = r;
  };
  // Fast path: each candidate id's own file.
  for (const id of want) {
    for (const r of readSession(id).records) {
      if (want.has(r.stationSessionId) || (r.sdkSessionId && want.has(r.sdkSessionId))) take(r);
    }
  }
  // Durable scan: a record filed under a defunct station id but carrying a
  // matching sdkSessionId (the restart-survivor).
  let files: string[] = [];
  try { files = fs.readdirSync(storeDir()); } catch { files = []; }
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const read = readFile(path.join(storeDir(), f));
    if (!read.ok) continue; // torn / corrupt — skip, never throw
    for (const r of read.records) {
      if (want.has(r.stationSessionId) || (r.sdkSessionId && want.has(r.sdkSessionId))) take(r);
    }
  }
  const merged = [...byReqKey.values()].map(({ oldest, newest }): RequestRecord => ({
    ...newest,                    // title/kind/tickets/projectId/updatedAt latest-wins
    id: oldest.id,
    source: oldest.source,        // write-once identity from the earliest record
    createdAt: oldest.createdAt,  // the request's age/identity
  }));
  return merged.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(normalize);
}

/* ───────────────────── the typed-user-send store (FEAT-126 r24) ───────────────
 *
 * Item 1 of the round-24 design review. BEFORE r24 the "not sorted yet" net read
 * the session's user-role messages via `netUserMessages` → `readUniformSession`
 * (orchard-transcripts.ts), which is bounded to the most-recent 1,200 entries and
 * the FINAL 8 MB of the transcript. On a real orchestrator session (~29k entries /
 * 56 MB, measured r24) a typed message older than that horizon drops out and the
 * net goes EMPTY again — the very long-session symptom r23 set out to fix, one
 * horizon up (r23 cross-provider verify finding 1, REACHABLE on real data).
 *
 * THE OWNER WRITES THE FACT (ARCH-010). The server mints every typed user-turn's
 * uuid at the send chokepoint (agent-bridge `recordUserPrompt(text, …, sendUuid)`)
 * and is the party that injects task-notifications / board snapshots, so it — not a
 * reader rescanning a windowed transcript — OWNS "this user-role entry is a real
 * typed send, its uuid is U and its text is X". It records that here as each send
 * is observed: O(1) per send, and TRUNCATION-IMMUNE because the hot path never
 * reads the half-written transcript. A ONE-TIME, bounded, size+mtime-cached
 * backfill (`sendBackfillNeeded`/`applySendBackfill`, fed by the streamed full-file
 * reader `orchard-transcripts.streamNetUserMessages`) captures history predating
 * this change. The net then reads THIS STORE — no 1,200-entry / 8 MB horizon.
 *
 * The injected-vs-typed PEELING (harness briefings, task notifications, board
 * snapshots) stays CLIENT-side in `public/app.js#netBubbleText`, exactly as r23 —
 * this store ships the user-role text PREVIEW + uuid, de-duped, in chronological
 * order. The injected sentinels/heads the peel keys on are LEADING markers (within
 * the preview), so a preview is enough to classify and to title the row.
 *
 * FEAT-126 r25 (item 2) — the record holds a short PREVIEW (≤280 chars), NOT the
 * full 4,000-char text. The r24 full-text store hit a 4 MiB read cap at ~1,000
 * near-max sends and then `readCapped` REFUSED the whole file (`ok:false`) → the net
 * went TOTALLY empty (the cross-provider verify finding 2, reachable on a busy
 * session — the largest real session carries ~1,400 user entries). Previews keep a
 * 1,400-send session ~0.5 MB and push the cliff to ~15,000 sends; the store is also
 * bounded at WRITE time (`MAX_SENDS_PER_FILE`, prune oldest, persist the omitted
 * count) so a read never meets a refused file, and the read cap is generous enough
 * (`MAX_SEND_FILE_BYTES`) that a legacy full-text file still LOADS (and is pruned on
 * next write) instead of emptying. Exceeding any bound degrades to newest-kept + an
 * omitted count — NEVER an empty list, never a throw.
 *
 * SAME data-loss discipline as the request/answer stores: one file per session
 * (`dataDir()/request-sends/<enc(sid)>.json`), single-writer, writeAtomic, a torn
 * read is never clobbered (quarantined), and durable-id resolution so a send
 * recorded under a pre-restart station id stays reachable by its sdk id. A legacy
 * r24 full-text file is BACKED UP once (`.backup/`) before its first prune-rewrite. */

/** One typed user-turn: its server-minted uuid + a short text PREVIEW the net row
 *  needs. NO status, like every record in this file. `createdAt` is the send time
 *  (the transcript `timestamp` for a backfilled record, `now` for a live one), so
 *  the net orders chronologically regardless of which path recorded a given send.
 *  `text` is capped at `SEND_PREVIEW_CAP`; a legacy r24 record's longer `text` still
 *  validates and is truncated on read (and persisted short on the next write). */
export interface SendRecord {
  uuid: string;
  /** The user-role text PREVIEW (≤`SEND_PREVIEW_CAP`). Named `text` on the wire for
   *  back-compat with the r24 record + the client's `userMessages[].text`. */
  text: string;
  stationSessionId: string;
  sdkSessionId: string | null;
  createdAt: string;
}

function sendDir(): string { return path.join(dataDir(), 'request-sends'); }
function sendFile(sid: string): string { return path.join(sendDir(), `${encodeURIComponent(sid)}.json`); }
function sendPrunedDir(): string { return path.join(sendDir(), '.pruned'); }
function sendPrunedFile(sid: string): string { return path.join(sendPrunedDir(), `${encodeURIComponent(sid)}.json`); }
function sendBackupDir(): string { return path.join(sendDir(), '.backup'); }

/** The row only needs the LEADING text for `netBubbleText`'s classification and a
 *  short display snippet (the net row itself shows ≤140 chars); 280 is "enough to
 *  title the row" with margin while keeping each record ~0.4 KB. */
const SEND_PREVIEW_CAP = 280;

/** A per-session send file bigger than this is refused by the read (corrupt/hostile).
 *  It is GENEROUS — far above any file write-pruning can produce (≤`MAX_SENDS_PER_FILE`
 *  previews ≈ a few MB) — so a legacy r24 full-text file (≤~6 MB on the largest real
 *  session) still LOADS and is pruned to previews on the next write, instead of being
 *  refused and emptying the net (the r24 finding-2 cliff). */
const MAX_SEND_FILE_BYTES = 64 * 1024 * 1024;

/** Bound the stored send COUNT at write time. Oldest beyond this are pruned (their
 *  count persisted as the file's omitted total), so the file never approaches the
 *  read cap. Generous: the largest real session carries ~1,400 user entries, so
 *  pruning is a theoretical safety, not an everyday path. */
const MAX_SENDS_PER_FILE = 20000;

/** The row text when a stored send's preview is empty after trimming (an
 *  all-whitespace message), so a record is NEVER listed as a blank row. */
const SEND_PREVIEW_PLACEHOLDER = '(no message text)';

/** ≤`SEND_PREVIEW_CAP` chars, never dropping a record — just its tail. FEAT-126 r26
 *  (item 3): TRIM leading/trailing whitespace BEFORE the 280-char cut, so a message
 *  with ≥280 leading spaces can't slice to an all-blank preview (a blank net row);
 *  an all-whitespace message yields a visible placeholder, never an empty string. The
 *  client peel (`netBubbleText`) keys on LEADING text markers, which already tolerate
 *  (and are clearer without) leading whitespace, so trimming does not change
 *  classification. */
function previewOf(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return SEND_PREVIEW_PLACEHOLDER;
  return trimmed.length > SEND_PREVIEW_CAP ? trimmed.slice(0, SEND_PREVIEW_CAP) : trimmed;
}

function isSendRecord(o: unknown): o is SendRecord {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  const r = o as Record<string, unknown>;
  const str = (v: unknown) => typeof v === 'string';
  const strOrNull = (v: unknown) => v === null || typeof v === 'string';
  return (
    str(r.uuid) && (r.uuid as string).length > 0 &&
    str(r.text) &&
    str(r.stationSessionId) && (r.stationSessionId as string).length > 0 &&
    (r.sdkSessionId === undefined || strOrNull(r.sdkSessionId)) &&
    str(r.createdAt)
  );
}

/**
 * FEAT-126 r26 (item 2) — DEGRADE LOUDLY when a send file is over the generous
 * MAX_SEND_FILE_BYTES read cap, rather than returning an empty net (the r25
 * cross-provider finding 2: an over-cap file → `records:[], omitted:0`, a SILENT
 * empty). The never-empty invariant instead SALVAGES the newest records by a single
 * bounded-memory streaming pass: the file is written oldest→newest, so a ring of the
 * newest MAX_SENDS_PER_FILE records is kept and everything before it is reported as an
 * honest `omitted` count. String-aware brace scan (a preview may contain `{ } " \`),
 * so a record boundary is never miscut. Logs ONCE, loudly. The hot-path recordSend
 * then backs the file up and rewrites it bounded on the next send, so the oversize
 * state self-heals and is never shown empty in the meantime.
 *
 * LOGS ONCE PER FILE-STATE (r26 verify finding 4). One `/requests` poll reads a given
 * file TWICE (the fast path by want-id, then the directory scan), and polling repeats
 * every few seconds, so an unguarded warn emitted 4+ lines per poll for one oversize
 * store. The warn is keyed on `file:size:mtimeMs`: logged once per distinct on-disk
 * state per process, so repeated reads of the SAME oversize file stay silent while a
 * file that CHANGES (grows over-cap again after a self-heal) logs afresh.
 */
const salvageLoggedKeys = new Set<string>();
function salvageOversizeSendFile(file: string): { records: SendRecord[]; omitted: number } {
  let fd: number;
  try { fd = fs.openSync(file, 'r'); } catch { return { records: [], omitted: 0 }; }
  let logKey = file;
  try { const st = fs.fstatSync(fd); logKey = `${file}:${st.size}:${st.mtimeMs}`; } catch { /* keep the plain path as the key */ }
  const ring: SendRecord[] = [];
  let total = 0;
  try {
    const decoder = new StringDecoder('utf8');
    const CHUNK = 1 << 20;
    const buf = Buffer.allocUnsafe(CHUNK);
    let objChars: string[] = [];
    let depth = 0, inString = false, escaped = false, collecting = false;
    const consume = (s: string) => {
      for (let k = 0; k < s.length; k++) {
        const ch = s[k];
        if (collecting) objChars.push(ch);
        if (inString) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') inString = false;
          continue;
        }
        if (ch === '"') { inString = true; continue; }
        if (ch === '{') {
          if (depth === 0) { collecting = true; objChars = ['{']; }
          depth++;
        } else if (ch === '}') {
          if (depth > 0) depth--;
          if (depth === 0 && collecting) {
            const text = objChars.join('');
            collecting = false; objChars = [];
            try {
              const o = JSON.parse(text);
              if (isSendRecord(o)) {
                // Route EVERY salvaged record through previewOf (trim + blank→placeholder,
                // r26 item 3 / r27), exactly as readSendFile's bounded path does — so an
                // all-whitespace record in an OVER-CAP store also renders the placeholder,
                // not a blank row. (r26 verify finding 3: salvage + preview-trim did not
                // compose; the salvage path only trimmed over-cap text.)
                const p = previewOf(o.text);
                const rec = p === o.text ? o : { ...o, text: p };
                total++;
                ring.push(rec);
                if (ring.length > MAX_SENDS_PER_FILE) ring.shift();
              }
            } catch { /* a torn object in the tail — skip, never throw */ }
          }
        }
      }
    };
    for (;;) {
      const n = fs.readSync(fd, buf, 0, CHUNK, null);
      if (n === 0) break;
      consume(decoder.write(buf.subarray(0, n)));
    }
    consume(decoder.end());
  } catch { /* I/O error mid-salvage — return what we recovered */ }
  finally { try { fs.closeSync(fd); } catch { /* best-effort */ } }
  const omitted = Math.max(0, total - ring.length);
  if (!salvageLoggedKeys.has(logKey)) {
    salvageLoggedKeys.add(logKey);
    console.warn(
      `[orchard] request-sends store at ${file} exceeds the ${MAX_SEND_FILE_BYTES}-byte read cap; ` +
      `salvaged the newest ${ring.length} send(s), ${omitted} older not shown ` +
      `(degraded, self-heals on next write; FEAT-126 r26 item 2).`,
    );
  }
  return { records: ring, omitted };
}

/** `ok:false` = present-but-unreadable (torn / corrupt / wrong-shape). `legacy` = at
 *  least one raw record carried a longer-than-preview `text` (an r24 full-text file),
 *  so recordSend backs it up before rewriting short. `degraded` = the file was over the
 *  GENEROUS read cap and its NEWEST records were salvaged (never a silent empty net),
 *  with `omitted` the count dropped beyond the kept window (r26 item 2). */
function readSendFile(file: string): { records: SendRecord[]; ok: boolean; legacy: boolean; degraded?: boolean; omitted?: number } {
  const res = readCapped(file, MAX_SEND_FILE_BYTES);
  if (res.kind === 'absent') return { records: [], ok: true, legacy: false };
  if (res.kind === 'toobig') {
    // Never silently empty: salvage the newest records and report the rest omitted.
    // ok:true + legacy:true so recordSend backs up and rewrites bounded (self-heal).
    const sal = salvageOversizeSendFile(file);
    return { records: sal.records, ok: true, legacy: true, degraded: true, omitted: sal.omitted };
  }
  if (res.kind !== 'ok') return { records: [], ok: false, legacy: false };
  let parsed: unknown;
  try { parsed = JSON.parse(res.data); } catch { return { records: [], ok: false, legacy: false }; }
  if (!Array.isArray(parsed) || !parsed.every(isSendRecord)) return { records: [], ok: false, legacy: false };
  const raw = parsed as SendRecord[];
  // MIGRATE ON READ: truncate any legacy over-cap `text` to a preview so the payload
  // and memory are bounded even before the file is rewritten short. Non-destructive
  // (the file is untouched here; recordSend persists the short form on the next write).
  let legacy = false;
  const records = raw.map((r) => {
    // Over-cap text marks the file legacy (recordSend backs up + rewrites short).
    if (r.text.length > SEND_PREVIEW_CAP) legacy = true;
    // Normalize EVERY record's preview through previewOf (trim + blank→placeholder,
    // r26 item 3) so an all-whitespace stored record never renders a blank net row,
    // regardless of its length. Non-destructive (the file is untouched here).
    const p = previewOf(r.text);
    return p === r.text ? r : { ...r, text: p };
  });
  return { records, ok: true, legacy };
}

/** The persisted count of sends PRUNED from a session file (the omitted total shown
 *  as "N older not shown"). 0 when no sidecar / unreadable. */
function readSendPruned(sid: string): number {
  const res = readCapped(sendPrunedFile(sid), 64 * 1024);
  if (res.kind !== 'ok') return 0;
  try { const m = JSON.parse(res.data) as { count?: number }; return typeof m?.count === 'number' && m.count > 0 ? m.count : 0; }
  catch { return 0; }
}
function writeSendPruned(sid: string, count: number): void {
  try { ensureDir(sendPrunedDir()); writeAtomic(sendPrunedFile(sid), JSON.stringify({ count })); }
  catch { /* the omitted count is an honest-banner optimization; its absence only under-reports */ }
}

/** Back up a session's send file ONCE per process before its first destructive
 *  rewrite (the r24 full-text → preview migration). Best-effort; never throws. */
const sendBackedUp = new Set<string>();
function backupSendFileOnce(sid: string): void {
  if (sendBackedUp.has(sid)) return;
  sendBackedUp.add(sid);
  try {
    if (!fs.existsSync(sendFile(sid))) return;
    ensureDir(sendBackupDir());
    const dest = path.join(sendBackupDir(), `${encodeURIComponent(sid)}.${Date.now()}.json`);
    fs.copyFileSync(sendFile(sid), dest);
  } catch { /* a backup failure must never block the write */ }
}

/**
 * Record one typed user send (the hot path: agent-bridge calls this at the send
 * chokepoint, with the SAME uuid + text it hands the transcript recorder). IDEMPOTENT
 * by uuid — a re-observed send (the hot path then the backfill, or a re-render) never
 * duplicates or rewrites the text. `createdAt` defaults to now; the backfill passes
 * the transcript entry's `timestamp` so a historical send sorts before live ones.
 * Writes ONLY this station's own file (the single-writer data-loss guarantee); a
 * torn file is quarantined, never clobbered. An empty/whitespace send is ignored (an
 * attachment-only turn carries nothing the net can show). Returns the stored record,
 * or null if there was nothing to record.
 */
export function recordSend(
  stationSessionId: string,
  sdkSessionId: string | null,
  uuid: string,
  text: string,
  createdAt?: string,
): SendRecord | null {
  const sid = String(stationSessionId ?? '').trim();
  const u = String(uuid ?? '').trim();
  if (!sid || !u) return null;
  const body = typeof text === 'string' ? text : '';
  if (!body.trim()) return null;
  const sdk = typeof sdkSessionId === 'string' && sdkSessionId.trim() ? sdkSessionId.trim() : null;
  const read = readSendFile(sendFile(sid));
  if (!read.ok) quarantine(sendFile(sid), `request-sends(session ${sid})`);
  const all = read.ok ? read.records : [];
  // A legacy r24 full-text file (or ANY file carrying over-cap text) is rewritten to
  // previews on the first write this process touches it — back it up ONCE first so the
  // migration is reversible (item 2: "back up first").
  const needsMigration = read.legacy;
  if (needsMigration) backupSendFileOnce(sid);
  // r26 item 2: an over-cap file was salvaged to its newest records on read; persist
  // the count it dropped so the self-heal rewrite keeps an honest "N older not shown"
  // total instead of losing those sends silently. Runs once (the next read is bounded).
  if (read.degraded && read.omitted && read.omitted > 0) {
    writeSendPruned(sid, readSendPruned(sid) + read.omitted);
  }
  const existing = all.find((r) => r.uuid === u);
  if (existing) {
    // Fill the durable id if newly known (a send recorded before system:init had
    // sdk null; the next re-observe stamps it, so it becomes restart-reachable).
    // `read.records` already normalized any over-cap text to a preview, so even a
    // no-id-change re-observe of a legacy file rewrites it short.
    if ((!existing.sdkSessionId && sdk) || needsMigration) {
      if (!existing.sdkSessionId && sdk) existing.sdkSessionId = sdk;
      persistSends(sid, all);
    }
    return existing;
  }
  const when = typeof createdAt === 'string' && createdAt.trim() ? createdAt.trim() : new Date().toISOString();
  const rec: SendRecord = {
    uuid: u,
    text: previewOf(body),
    stationSessionId: sid,
    sdkSessionId: sdk,
    createdAt: when,
  };
  all.push(rec);
  persistSends(sid, all);
  return rec;
}

/** Persist a session's send list, PRUNING to the newest `MAX_SENDS_PER_FILE` so the
 *  file can never grow toward the read cap. Pruned records are DROPPED but COUNTED —
 *  the omitted total (prior + this prune) is persisted so the net shows "N older not
 *  shown" instead of ever silently losing them or, worse, refusing the whole file and
 *  emptying the list (the r24 finding-2 failure). Newest-kept is by createdAt. */
function persistSends(sid: string, all: SendRecord[]): void {
  ensureDir(sendDir());
  let toWrite = all;
  if (all.length > MAX_SENDS_PER_FILE) {
    const sorted = [...all].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.uuid.localeCompare(b.uuid));
    const dropped = sorted.length - MAX_SENDS_PER_FILE;
    toWrite = sorted.slice(dropped); // keep the newest MAX_SENDS_PER_FILE
    writeSendPruned(sid, readSendPruned(sid) + dropped);
  }
  writeAtomic(sendFile(sid), JSON.stringify(toWrite, null, 2));
}

/** Every typed send reachable from ANY of a session's identities (station, sdk,
 *  durable), de-duped by uuid (first-seen wins), chronological. Durable-id resolved
 *  exactly like `listForIds`, so a send filed under a now-defunct pre-restart station
 *  id is still reached by its recorded `sdkSessionId`. A torn file in the scan is
 *  skipped, never thrown on. This is what the `/requests` net reads — no horizon. */
export function sendsForIdsWithMeta(ids: Array<string | null | undefined>): { records: SendRecord[]; omitted: number } {
  const want = new Set(ids.map((x) => String(x ?? '').trim()).filter(Boolean));
  if (!want.size) return { records: [], omitted: 0 };
  const byUuid = new Map<string, SendRecord>();
  const take = (r: SendRecord) => {
    const prev = byUuid.get(r.uuid);
    // First-seen wins, but prefer the record with the EARLIER createdAt so a
    // backfilled record (transcript timestamp) beats a later live re-record of the
    // same uuid — chronology is stable regardless of scan order.
    if (!prev || r.createdAt.localeCompare(prev.createdAt) < 0) byUuid.set(r.uuid, r);
  };
  const match = (r: SendRecord) => want.has(r.stationSessionId) || (r.sdkSessionId != null && want.has(r.sdkSessionId));
  // Sum the persisted "older not shown" counts of EACH session file that contributes a
  // matched record, so the net's omitted total covers write-time pruning across every
  // identity this session resolves to. Keyed by the file's own sid to avoid double-count.
  const prunedSids = new Set<string>();
  const notePruned = (sid: string) => { if (sid) prunedSids.add(sid); };
  // r26 item 2: an over-cap file degrades to its salvaged newest records; its dropped
  // count is added to the net's "older not shown". Keyed by sid so the fast path and
  // the scan reading the SAME file do not double-count (set, not add).
  const degradedBySid = new Map<string, number>();
  for (const id of want) {
    const read = readSendFile(sendFile(id));
    let any = false;
    for (const r of read.records) if (match(r)) { take(r); any = true; }
    if (read.degraded) degradedBySid.set(id, read.omitted ?? 0);
    if (any) notePruned(id);
  }
  let files: string[] = [];
  try { files = fs.readdirSync(sendDir()); } catch { files = []; }
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    const read = readSendFile(path.join(sendDir(), f));
    if (!read.ok) continue;
    let sid = ''; try { sid = decodeURIComponent(f.slice(0, -'.json'.length)); } catch { sid = ''; }
    if (read.degraded && sid) degradedBySid.set(sid, read.omitted ?? 0);
    let any = false;
    for (const r of read.records) if (match(r)) { take(r); any = true; }
    if (any) notePruned(sid);
  }
  let omitted = 0;
  for (const sid of prunedSids) omitted += readSendPruned(sid);
  for (const n of degradedBySid.values()) omitted += n;
  const records = [...byUuid.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.uuid.localeCompare(b.uuid));
  return { records, omitted };
}

/** Thin wrapper: the records alone (no omitted meta), for callers that don't page. */
export function sendsForIds(ids: Array<string | null | undefined>): SendRecord[] {
  return sendsForIdsWithMeta(ids).records;
}

/* ── the one-time, size+mtime-cached backfill of pre-r24 history ──────────────────
 *
 * Runs ONCE per durable session per server process (the in-memory set), and skips
 * even that once across restarts when the transcript file is unchanged (the
 * persisted size+mtime marker). After the first backfill the HOT PATH keeps the
 * store current, so a growing active transcript is never re-scanned on the 5 s poll —
 * the decisive cost win of the review's chosen option (a). */
const sendBackfilledThisProcess = new Set<string>();
function backfillMarkerFile(key: string): string {
  return path.join(sendDir(), '.backfill', `${encodeURIComponent(key)}.json`);
}

export interface SendFileSig { size: number; mtimeMs: number; }

/** True iff the typed-send store should be backfilled from the transcript for this
 *  durable session. False once backfilled in this process (O(1)), or when a
 *  persisted marker shows the file is unchanged since the last backfill (so an
 *  unchanged session is never re-scanned — the review's must-FAIL #5). A missing
 *  file (sig null) needs no backfill. */
export function sendBackfillNeeded(key: string, sig: SendFileSig | null): boolean {
  const k = String(key ?? '').trim();
  if (!k || !sig) return false;
  if (sendBackfilledThisProcess.has(k)) return false;
  const res = readCapped(backfillMarkerFile(k), 64 * 1024);
  if (res.kind === 'ok') {
    try {
      const m = JSON.parse(res.data) as { size?: number; mtimeMs?: number };
      if (m && m.size === sig.size && m.mtimeMs === sig.mtimeMs) {
        sendBackfilledThisProcess.add(k); // unchanged file — already backfilled
        return false;
      }
    } catch { /* corrupt marker → re-backfill */ }
  }
  return true;
}

/** Apply a backfill: record each streamed message (idempotent) under this station's
 *  file, carrying the durable sdk id and the transcript timestamp, then mark the
 *  session backfilled (in memory + the persisted size+mtime marker). A single bad
 *  record never aborts the pass; the marker is best-effort (its absence just
 *  re-scans next time, harmlessly). */
export function applySendBackfill(
  stationSessionId: string,
  sdkSessionId: string | null,
  key: string,
  sig: SendFileSig | null,
  messages: Array<{ uuid: string; text: string; timestamp?: string | null }>,
): void {
  for (const msg of messages ?? []) {
    try { recordSend(stationSessionId, sdkSessionId, msg?.uuid, msg?.text, msg?.timestamp ?? undefined); }
    catch { /* a single bad record must not abort the backfill */ }
  }
  const k = String(key ?? '').trim();
  if (!k) return;
  sendBackfilledThisProcess.add(k);
  if (sig) {
    try {
      ensureDir(path.dirname(backfillMarkerFile(k)));
      writeAtomic(backfillMarkerFile(k), JSON.stringify({ size: sig.size, mtimeMs: sig.mtimeMs, at: new Date().toISOString() }));
    } catch { /* marker is an optimization; its absence only re-scans next time */ }
  }
}

/** TEST SEAM (FEAT-126 r24 verify): reset the in-process backfill memo so a test can
 *  drive the "unchanged file is not re-scanned" / "re-scan after restart" paths
 *  deterministically within one process. Never called in production. */
export function __resetSendBackfillMemoForTest(): void {
  sendBackfilledThisProcess.clear();
}
