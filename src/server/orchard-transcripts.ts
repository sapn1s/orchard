/**
 * Orchard-owned transcript capture (FEAT-037 P2b).
 *
 * WHY: engines whose `capabilities.persistedTranscript` is FALSE (Codex) do not
 * write Claude's `~/.claude/projects/<encodedDir>/<sessionId>.jsonl` store —
 * the store every history feature (transcript routes, tail/forward paging,
 * session lists, live-follow, resume vetting) is built on. Rather than teaching
 * every reader a second format, the BRIDGE writes an Orchard-owned transcript
 * in the SAME entry shape (`{type:'user'|'assistant', message:{content:[…]}}`,
 * the one `jsonl.ts#toMessage` consumes), laid out the SAME way under our own
 * root:
 *
 *     dataDir()/transcripts/<provider>/<encodedDir>/<sessionId>.jsonl
 *
 * Mirroring the store layout is the whole trick: `session-history`'s functions
 * all take a `{ root }` option, so listing/resolving/live-detection reuse the
 * exact code paths the Claude store uses — one coordinate system, zero forked
 * readers. `<sessionId>` is the engine's own resume handle (the Codex thread
 * id from `system:init`), so a file's NAME is exactly what `thread/resume`
 * needs later.
 *
 * Append-only by construction: every write is an `fs.appendFileSync` of one
 * JSONL line; nothing here ever truncates or rewrites. Durable across
 * restarts because it is just a file under dataDir.
 *
 * HONEST LIMITS (documented, not hidden):
 *  - The recorder lives in the server process. If the server dies mid-turn,
 *    output produced after death is not captured — which is precisely why
 *    FEAT-015 survival stays gated OFF for persistedTranscript:false engines
 *    (see agent-bridge's survival comment): a surviving CLI would keep
 *    working with nobody recording, and the history would silently lie.
 *  - Search (`rg` over the Claude store) and rename/tag/delete target the
 *    Claude store only; Orchard transcripts are readable history + resume
 *    handles first. Extending those is additive follow-up work.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

import * as hist from '../lib/session-history.ts';
import { dataDir } from '../lib/paths.ts';
import { asOrchardWrite } from './own-writes.ts';
// FEAT-144 round 2 — REUSE FEAT-129's file-lock liveness authority (do not invent
// a second staleness model) for the mirror's critical-section lock: reclaimReason
// (which itself uses the module's pidAlive ground-truth rung) + the shared TTL
// decide when a held lock is dead/stale and may be reclaimed.
import { reclaimReason, FILE_LOCK_TTL_MS } from '../../scripts/lib/file-lock.mjs';
import { normalizeLineEndings } from './board.ts';
import type { AttachmentRef } from './attachments.ts';
import type { UniformEntry } from './session-handoff.ts'; // FEAT-120 — the uniform entry shape the handoff seed consumes

/** Root of all Orchard-owned transcripts. */
export function orchardTranscriptsRoot(): string {
  return path.join(dataDir(), 'transcripts');
}

/** Provider sub-roots that exist on disk (e.g. [{provider:'openai', root:…}]). */
export function providerRoots(): { provider: string; root: string }[] {
  const root = orchardTranscriptsRoot();
  let names: string[];
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return []; // no captures yet — not an error
  }
  return names
    .filter((n) => /^[a-z0-9-]+$/.test(n))
    .map((provider) => ({ provider, root: path.join(root, provider) }));
}

/** Absolute path an Orchard transcript lives (or would live) at. */
export function orchardTranscriptFile(provider: string, encodedDir: string, sessionId: string): string {
  return path.join(orchardTranscriptsRoot(), provider, encodedDir, `${sessionId}.jsonl`);
}

/**
 * Resolve a session id to an existing Orchard transcript. Same path-safety
 * rules as the Claude store (delegates to `hist.resolveSessionFile`).
 */
export function resolveOrchardSessionFile(
  encodedDir: string,
  sessionId: string,
): { filePath: string; provider: string } | null {
  for (const { provider, root } of providerRoots()) {
    const filePath = hist.resolveSessionFile(encodedDir, sessionId, { root });
    if (filePath) return { filePath, provider };
  }
  return null;
}

/**
 * BUG-196 — THE ENGINE A RESUME WILL ACTUALLY RUN ON, owned in one place
 * (ARCH-010). A session id is meaningful only to the engine that minted it: a
 * Codex thread id continues only via the Codex runtime, a Claude session file
 * only via the Claude CLI. So the transcript — the provider directory it lives
 * under — is the SINGLE owner of "which engine does this session's next turn
 * use", and both the resume path (agent-bridge P2b) and the UI's per-session
 * provider indicator must read that same answer rather than re-deriving one from
 * the project setting or a per-session override, which the resume silently
 * ignores. A session with no Orchard-owned transcript is a Claude-store session,
 * whose only resumable engine is Claude ('anthropic') — the same default P2b
 * applies. `dirCandidates` mirrors the bridge's own resume-dir list (the
 * resume-encoded dir, the project host dir, a container workdir) so this and the
 * bridge cannot disagree.
 */
export function resumeProviderOf(dirCandidates: string[], sessionId: string): string {
  for (const d of new Set(dirCandidates)) {
    const hit = resolveOrchardSessionFile(d, sessionId);
    if (hit) return hit.provider;
  }
  return 'anthropic';
}

/**
 * BUG-278 r14 — collect EVERY uuid already present in the transcript a resume
 * will continue, so the session's send-identity uniqueness guard can be seeded
 * from the transcript ITSELF (ARCH-010 — the transcript owns the fact of which
 * ids are taken) rather than from the empty in-memory set a fresh AgentSession
 * starts with. Looks under both stores the id could live in — the Orchard-owned
 * transcripts (Codex / persistedTranscript=false) resolved via `providerRoots`,
 * and the native Claude CLI store (persistedTranscript Claude sessions) resolved
 * against the default root — because a resumed send colliding with a historical
 * id must be caught on whichever engine actually recorded the session.
 *
 * Reads are best-effort: a missing file, an unreadable file, or a half-written
 * trailing line is tolerated (the seed only needs the ids it CAN read — a missed
 * id falls back to the per-session guard, never worse than r13). Every entry
 * (user AND assistant) carries a `uuid`, and all are collected: the guard must
 * not hand a NEW send an id already minted for an assistant turn either.
 */
export function collectTranscriptUuids(
  dirCandidates: string[],
  sessionId: string,
  extraRoots: string[] = [],
): Set<string> {
  const out = new Set<string>();
  for (const file of transcriptFilesFor(dirCandidates, sessionId, extraRoots)) {
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue; // missing/unreadable — the per-session guard still applies
    }
    for (const line of text.split('\n')) {
      const s = line.trim();
      if (!s) continue;
      try {
        const o = JSON.parse(s) as { uuid?: unknown };
        if (typeof o.uuid === 'string' && o.uuid) out.add(o.uuid);
      } catch {
        // a partial/half-written trailing line — skip it, read the rest
      }
    }
  }
  return out;
}

/**
 * BUG-278 r15 — the SINGLE owner of "which on-disk files hold this session's
 * entries" (ARCH-010), shared by the whole-file resume seed
 * (`collectTranscriptUuids`) and the incremental send-time catch-up
 * (`TranscriptUuidTailer`). A session id can live in EITHER store, so both are
 * resolved against every dir candidate:
 *   - the Orchard-owned transcripts (Codex / persistedTranscript=false), via
 *     `resolveOrchardSessionFile` (its own provider roots);
 *   - the native Claude CLI store, via `hist.resolveSessionFile` at the default
 *     root, PLUS any `extraRoots` — a named-account launch overlays
 *     CLAUDE_CONFIG_DIR, whose store is a SEPARATE `<configDir>/projects` tree
 *     the default root never sees, so the account's own transcript is covered.
 * Resolution is by existence (a path only joins the set once its file exists),
 * so a tailer re-resolving each pass picks a store file up the moment it appears.
 */
export function transcriptFilesFor(
  dirCandidates: string[],
  sessionId: string,
  extraRoots: string[] = [],
): Set<string> {
  const files = new Set<string>();
  for (const d of new Set(dirCandidates)) {
    const orchard = resolveOrchardSessionFile(d, sessionId);
    if (orchard) files.add(orchard.filePath);
    const claude = hist.resolveSessionFile(d, sessionId); // default root = native Claude store
    if (claude) files.add(claude);
    for (const root of extraRoots) {
      if (!root) continue;
      const overlay = hist.resolveSessionFile(d, sessionId, { root });
      if (overlay) files.add(overlay);
    }
  }
  return files;
}

interface TailState {
  /** Bytes already consumed (always ends on a line boundary). */
  offset: number;
  /** The file's inode at the last read — a change means rotation/replacement. */
  inode: bigint;
  /** File size observed at the last read. */
  size: number;
  /** Modification time (ns) at the last read — a move means the file was written. */
  mtimeNs: bigint;
  /** Change time (ns) at the last read — moves on content OR metadata change. */
  ctimeNs: bigint;
  /**
   * BUG-278 r16 — a fingerprint of the CONSUMED prefix `[0, offset)`: a hash of
   * its first 4 KiB and its last 4 KiB (the whole prefix when it is <= 8 KiB).
   * Lets a same-inode in-place rewrite — a copytruncate that regrows PAST the
   * old offset, or a same-SIZE rewrite — be caught: if ino/ctime/mtime moved the
   * prefix is re-fingerprinted, and a mismatch forces a full rescan. Bounded to
   * an 8 KiB read, so catch-up stays O(new bytes + 8 KiB).
   */
  fingerprint: string;
}

/** BUG-278 r16 — bytes of the consumed prefix sampled into the fingerprint (each end). */
const FINGERPRINT_SAMPLE = 4096;

/**
 * BUG-278 r16 — fingerprint the consumed prefix `[0, len)` of an open fd: a hash
 * of its first `FINGERPRINT_SAMPLE` bytes and its last `FINGERPRINT_SAMPLE` bytes
 * (the whole prefix when it is <= 2*sample), with `len` mixed in. Reads at most
 * 8 KiB regardless of file size, keeping catch-up O(new bytes + 8 KiB). A short
 * read (the file shrank under us) yields a DIFFERENT hash than the full prefix
 * would, so it is treated as a mismatch → the caller full-rescans (the safe side).
 */
function fingerprintPrefix(fd: number, len: number): string {
  const h = createHash('sha256');
  h.update(`${len}:`);
  if (len <= 0) return h.digest('hex');
  if (len <= 2 * FINGERPRINT_SAMPLE) {
    const buf = Buffer.alloc(len);
    const got = readFullAt(fd, buf, len, 0);
    h.update(buf.subarray(0, got));
    return h.digest('hex');
  }
  const head = Buffer.alloc(FINGERPRINT_SAMPLE);
  const gotH = readFullAt(fd, head, FINGERPRINT_SAMPLE, 0);
  h.update(head.subarray(0, gotH));
  const tail = Buffer.alloc(FINGERPRINT_SAMPLE);
  const gotT = readFullAt(fd, tail, FINGERPRINT_SAMPLE, len - FINGERPRINT_SAMPLE);
  h.update(tail.subarray(0, gotT));
  return h.digest('hex');
}

/**
 * BUG-278 r15 — INCREMENTAL on-disk uuid catch-up for the send-identity guard.
 *
 * THE EDGE (OpenAI IV run 01a1aa23): `AgentSession.#sentUuids` is seeded from the
 * transcript at resume and kept current from the server's OWN appends — the
 * Orchard recorder's `onEntry`, and the streamed Claude frames in `#handle`. An
 * OUT-OF-BAND append fires NEITHER: the native Claude CLI writing its store, a
 * named-account overlay, or any external writer. A send replaying a uuid already
 * on disk but absent from the in-memory set was then adopted verbatim and WRITTEN
 * A SECOND TIME — one identity, two entries, exactly the r14 break reopened one
 * level down.
 *
 * THE FIX (close by construction, ARCH-010): at the moment a send's uuid is
 * checked, the guard first catches up with the transcript ON DISK. This tailer
 * remembers, per watched file, a byte offset and the file's inode, and on each
 * pass reads ONLY the bytes appended since last time — O(new bytes) per send, not
 * O(file). The ids of the newly completed lines are returned so the caller adds
 * them to the guard before it checks.
 *
 * Truncation/rotation safety (BUG-278 r16): alongside the offset the tailer keeps
 * (ino, size, mtimeNs, ctimeNs) AND a fingerprint of the already-consumed prefix
 * (a hash of its first 4 KiB + last 4 KiB). On each pass, if ino/ctime/mtime
 * moved, the prefix is re-fingerprinted from the CURRENT file; if the fingerprint
 * no longer matches — OR the size is below the saved offset — a FULL rescan from 0
 * is done. This catches the cases a bare `size < offset` check missed: a
 * copytruncate rotation that regrows PAST the old offset (same inode, size back
 * above offset), and a same-SIZE in-place rewrite (size unchanged). An ordinary
 * append moves mtime but leaves the prefix intact, so its fingerprint still
 * matches and only the new bytes are read. Full rescan over-reads known ids, which
 * is harmless — re-adding an id is a no-op, missing one is the bug.
 * Concurrency safety: only COMPLETE lines (through the last newline in the new
 * bytes) are consumed; a half-written trailing line is left unconsumed and reread
 * once the writer finishes it, so a line being appended as we read is never
 * mis-parsed and never skipped. Every read is best-effort — a missing/unreadable
 * file just falls back to the per-session guard, never worse than r14.
 */
export class TranscriptUuidTailer {
  #states = new Map<string, TailState>();

  /** Read each file's new bytes; return every uuid in the newly completed lines. */
  catchUp(files: Iterable<string>): Set<string> {
    const out = new Set<string>();
    for (const file of files) {
      try {
        this.#catchUpFile(file, out);
      } catch {
        // best-effort: a missed id falls back to the per-session guard
      }
    }
    return out;
  }

  #catchUpFile(file: string, out: Set<string>): void {
    let st: fs.BigIntStats;
    try {
      st = fs.statSync(file, { bigint: true });
    } catch {
      return; // missing/unreadable — reread when it appears; state is kept as-is
    }
    if (!st.isFile()) return;
    const ino = st.ino;
    const size = Number(st.size);
    const mtimeNs = st.mtimeNs;
    const ctimeNs = st.ctimeNs;
    const prev = this.#states.get(file);

    // One fd for the whole pass: the fingerprint check AND the new-bytes read.
    const fd = fs.openSync(file, 'r');
    try {
      let offset = prev ? prev.offset : 0;
      // Decide whether the already-consumed prefix is still intact.
      // - No prior state → start at 0.
      // - Shrunk below the saved offset → rewritten/truncated → rescan from 0.
      // - ino/ctime/mtime moved → the file was written; re-fingerprint the prefix
      //   `[0, offset)` from the CURRENT bytes. A mismatch means the consumed
      //   prefix itself changed (copytruncate regrow past offset, or a same-size
      //   in-place rewrite) → rescan from 0. A match means an ordinary append
      //   left the prefix intact → keep the offset, read only the new bytes.
      // - Nothing moved → prefix intact by construction; keep the offset.
      if (!prev || ino !== prev.inode || size < offset) {
        offset = 0;
      } else if (mtimeNs !== prev.mtimeNs || ctimeNs !== prev.ctimeNs || size !== prev.size) {
        if (fingerprintPrefix(fd, offset) !== prev.fingerprint) offset = 0;
      }

      if (size <= offset) {
        // Up to date (or fully consumed). Re-fingerprint only when we rescanned
        // to 0 with nothing to read; otherwise the stored prefix is unchanged.
        const fingerprint = offset === 0 ? fingerprintPrefix(fd, 0) : (prev as TailState).fingerprint;
        this.#states.set(file, { offset, inode: ino, size, mtimeNs, ctimeNs, fingerprint });
        return;
      }

      const want = size - offset;
      const buf = Buffer.alloc(want);
      const read = readFullAt(fd, buf, want, offset);
      const text = buf.toString('utf8', 0, read);
      const lastNl = text.lastIndexOf('\n');
      if (lastNl < 0) {
        // No complete line in the new bytes yet — leave them all unconsumed. The
        // consumed prefix is still `[0, offset)`, so re-fingerprint only on a rescan.
        const fingerprint = prev && offset === prev.offset ? prev.fingerprint : fingerprintPrefix(fd, offset);
        this.#states.set(file, { offset, inode: ino, size, mtimeNs, ctimeNs, fingerprint });
        return;
      }
      const complete = text.slice(0, lastNl); // the trailing partial line is excluded
      for (const line of complete.split('\n')) {
        const s = line.trim();
        if (!s) continue;
        try {
          const o = JSON.parse(s) as { uuid?: unknown };
          if (typeof o.uuid === 'string' && o.uuid) out.add(o.uuid);
        } catch {
          // a mid-window unparseable line — skip it like the collector does
        }
      }
      // Advance only through the last newline; the partial line's bytes remain for
      // next time. Computed in BYTES (the newline is ASCII, so the prefix is whole).
      const consumed = Buffer.byteLength(text.slice(0, lastNl + 1), 'utf8');
      const newOffset = offset + consumed;
      // Fingerprint the newly-consumed prefix `[0, newOffset)` (an 8 KiB read) so
      // the next pass can detect an in-place rewrite of these very bytes.
      const fingerprint = fingerprintPrefix(fd, newOffset);
      this.#states.set(file, { offset: newOffset, inode: ino, size, mtimeNs, ctimeNs, fingerprint });
    } finally {
      fs.closeSync(fd);
    }
  }
}

/**
 * FEAT-120 — read a session's conversation as uniform entries for a CROSS-PROVIDER
 * HANDOFF seed (buildHandoffSeed, session-handoff.ts). Read-only on the source:
 * the original session and its transcript are NEVER touched.
 *
 * Reuses the one dual-store resolver pair (ARCH-010): the native Claude store
 * (`hist.resolveSessionFile` default root) OR the Orchard-owned store
 * (`resolveOrchardSessionFile`). Does NOT route through the renderable pager
 * (`transcript.ts#readForward` caps at 2000 messages and strips tool blocks); a
 * handoff must see EVERY main-thread turn with its tool blocks intact so they
 * can be summarised.
 *
 * Memory-bounded so a 286 MB Claude source cannot OOM: above `tailBytes` only
 * the final window is read (and its first, partial line dropped), and at most
 * `maxEntries` of the MOST RECENT main-thread entries are retained — `elided` is
 * set when older turns were dropped, so the seed can say so. Sidechain/meta
 * entries (subagent internals) are excluded; their activity is summarised by the
 * seed builder, not replayed. A half-written trailing line is tolerated and
 * never yielded (truncation safety).
 */
export interface UniformSessionRead {
  found: boolean;
  file: string | null;
  provider: string | null;
  bytes: number;
  entries: UniformEntry[];
  elided: boolean;
  truncatedTail: boolean;
}

export function readUniformSession(
  encodedDir: string,
  sessionId: string,
  opts: { maxEntries?: number; tailBytes?: number } = {},
): UniformSessionRead {
  const maxEntries = opts.maxEntries ?? 1200;
  const tailBytes = opts.tailBytes ?? 8_000_000;

  // The authoritative file, same precedence the transcript route uses: native
  // Claude store first, then the Orchard-owned store.
  const claude = hist.resolveSessionFile(encodedDir, sessionId);
  const orchard = claude ? null : resolveOrchardSessionFile(encodedDir, sessionId);
  const file = claude ?? orchard?.filePath ?? null;
  const provider = claude ? CLAUDE_MIRROR_PROVIDER : (orchard?.provider ?? null);
  if (!file) return { found: false, file: null, provider: null, bytes: 0, entries: [], elided: false, truncatedTail: false };

  let bytes = 0;
  try { bytes = fs.statSync(file).size; } catch { /* unreadable stat — treated as empty below */ }

  let text = '';
  let droppedPartialHead = false;
  if (bytes > tailBytes) {
    // Read only the final window; its first line is almost certainly a fragment.
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(tailBytes);
      const read = fs.readSync(fd, buf, 0, tailBytes, bytes - tailBytes);
      text = buf.toString('utf8', 0, read);
    } finally {
      fs.closeSync(fd);
    }
    droppedPartialHead = true;
  } else {
    try { text = fs.readFileSync(file, 'utf8'); } catch { text = ''; }
  }

  const lines = text.split('\n');
  const startIdx = droppedPartialHead ? 1 : 0; // the tail window's first line is partial
  const ring: UniformEntry[] = [];
  let elided = droppedPartialHead; // tail-read means earlier history was not seen
  let truncatedTail = false;
  // Index of the last non-empty line, so a trailing fragment can be recognised.
  let lastNonEmpty = -1;
  for (let i = lines.length - 1; i >= startIdx; i--) { if (lines[i].trim()) { lastNonEmpty = i; break; } }

  for (let i = startIdx; i < lines.length; i++) {
    const s = lines[i].trim();
    if (!s) continue;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(s) as Record<string, unknown>;
    } catch {
      // A half-written trailing line (a concurrent writer) is tolerated and
      // never yielded; an unparseable line mid-file is skipped like the UUID
      // collector does. Only the genuine trailing fragment flags truncatedTail.
      if (i === lastNonEmpty) truncatedTail = true;
      continue;
    }
    if ((o.type === 'user' || o.type === 'assistant') && o.isSidechain !== true && o.isMeta !== true) {
      ring.push(o);
      if (ring.length > maxEntries) { ring.shift(); elided = true; }
    }
  }

  return { found: true, file, provider, bytes, entries: ring, elided, truncatedTail };
}

/** FEAT-126 r23 — one candidate typed-user message for the "not sorted" net. */
export interface NetUserMessage { uuid: string; text: string; }

/**
 * FEAT-126 r23 — the candidate typed user messages for the "not sorted yet" net
 * (spec §4), read from the SESSION RECORDS (the transcript owns the uuids) rather
 * than the windowed DOM. Before r23 the net read `.you` bubbles out of the
 * rendered transcript, which only ever holds the ~40-message tail window, so a
 * typed message older than the window was invisible and the net rendered empty on
 * exactly the long orchestrator sessions it exists to serve (the live symptom:
 * the one typed message sat at transcript entry 59 of 286, far outside the tail).
 *
 * This returns every non-sidechain, non-meta, non-tool_result `type:"user"` entry
 * that carries text, with its uuid, RAW — the injected-vs-typed PEELING (harness
 * briefings, task-notifications, board snapshots, queued/command captions) stays
 * CLIENT-SIDE, where `public/app.js` already owns those render peel functions, so
 * the net mirrors what the transcript renders as the user's own bubbles without a
 * second owner of that classification (ARCH-010). Capped to the most-recent
 * `limit` to bound the payload; bounded further by readUniformSession's entry
 * ring, so a typed message older than that ring is not reported (a far wider
 * window than the DOM's 40, and an honest gap, not a guess).
 */
export function netUserMessages(
  encodedDir: string,
  sessionId: string,
  opts: { limit?: number } = {},
): NetUserMessage[] {
  const limit = opts.limit ?? 300;
  const read = readUniformSession(encodedDir, sessionId);
  if (!read.found) return [];
  const out: NetUserMessage[] = [];
  for (const e of read.entries) {
    if (e.type !== 'user') continue;
    const uuid = typeof (e as Record<string, unknown>).uuid === 'string' ? (e as Record<string, unknown>).uuid as string : '';
    if (!uuid) continue;
    const c = e.message?.content;
    let text = '';
    let isToolResult = false;
    if (typeof c === 'string') {
      text = c;
    } else if (Array.isArray(c)) {
      for (const b of c) {
        if (b && typeof b === 'object') {
          const bt = (b as Record<string, unknown>).type;
          if (bt === 'tool_result') isToolResult = true;
          else if (bt === 'text' && typeof (b as Record<string, unknown>).text === 'string') text += (b as Record<string, unknown>).text as string;
        }
      }
    }
    if (isToolResult) continue;
    if (!text.trim()) continue;
    out.push({ uuid, text: text.length > 20_000 ? text.slice(0, 20_000) : text });
  }
  return out.length > limit ? out.slice(out.length - limit) : out;
}

/** FEAT-126 r24 — one streamed typed-user candidate: uuid + text + the transcript
 *  entry's own timestamp (so the send-store can order a backfilled send against a
 *  live one). */
export interface StreamNetMessage { uuid: string; text: string; timestamp: string | null }

/** FEAT-126 r24 — a cheap stat of a session's transcript file, resolving the file
 *  the same dual-store way `readUniformSession` does. The backfill cache keys on
 *  this `{size, mtimeMs}` so an unchanged session is not re-scanned. Null when the
 *  session has no transcript file (nothing to back-fill). */
export function sessionFileSig(
  encodedDir: string,
  sessionId: string,
): { file: string; size: number; mtimeMs: number } | null {
  const claude = hist.resolveSessionFile(encodedDir, sessionId);
  const file = claude ?? resolveOrchardSessionFile(encodedDir, sessionId)?.filePath ?? null;
  if (!file) return null;
  try {
    const st = fs.statSync(file);
    return { file, size: st.size, mtimeMs: st.mtimeMs };
  } catch { return null; }
}

function pushStreamLine(line: string, out: StreamNetMessage[]): void {
  const s = line.trim();
  if (!s) return;
  let o: Record<string, unknown>;
  try { o = JSON.parse(s) as Record<string, unknown>; } catch { return; } // half-written / unparseable → skip
  if (o.type !== 'user' || o.isSidechain === true || o.isMeta === true) return;
  const uuid = typeof o.uuid === 'string' ? o.uuid : '';
  if (!uuid) return;
  const msg = o.message as Record<string, unknown> | undefined;
  const c = msg?.content;
  let text = '';
  let isToolResult = false;
  if (typeof c === 'string') {
    text = c;
  } else if (Array.isArray(c)) {
    for (const b of c) {
      if (b && typeof b === 'object') {
        const bt = (b as Record<string, unknown>).type;
        if (bt === 'tool_result') isToolResult = true;
        else if (bt === 'text' && typeof (b as Record<string, unknown>).text === 'string') text += (b as Record<string, unknown>).text as string;
      }
    }
  }
  if (isToolResult) return;
  if (!text.trim()) return;
  const timestamp = typeof o.timestamp === 'string' ? o.timestamp : null;
  out.push({ uuid, text, timestamp });
}

/**
 * FEAT-126 r24 — EVERY typed-ish user-role message in a session's transcript, read
 * by STREAMING the whole file line-by-line with NO 1,200-entry / 8 MB horizon (the
 * bound `readUniformSession` imposes, and the exact long-session regression r23's
 * cross-provider verify found on a real 56 MB session). Same extraction as
 * `netUserMessages` — non-sidechain, non-meta, non-tool_result `type:"user"` entries
 * that carry text — but over the FULL file. Feeds the one-time typed-send-store
 * backfill (`requests.applySendBackfill`); the hot path keeps the store current after.
 *
 * Memory-bounded: a 1 MiB read window and a StringDecoder (so a multibyte char split
 * across a chunk is never corrupted); only the small extracted records are retained.
 * A half-written trailing line (a concurrent writer) is tolerated and never yielded —
 * `pushStreamLine`'s JSON.parse simply drops it (truncation safety, the WA rule).
 */
export function streamNetUserMessages(encodedDir: string, sessionId: string): StreamNetMessage[] {
  const sig = sessionFileSig(encodedDir, sessionId);
  if (!sig) return [];
  const out: StreamNetMessage[] = [];
  let fd: number;
  try { fd = fs.openSync(sig.file, 'r'); } catch { return []; }
  try {
    const CHUNK = 1 << 20; // 1 MiB
    const buf = Buffer.alloc(CHUNK);
    const decoder = new StringDecoder('utf8');
    let carry = '';
    let pos = 0;
    // Bound the read to the size we stat'd, so a file being appended to while we
    // read it does not turn into an unbounded loop.
    while (pos < sig.size) {
      let read = 0;
      try { read = fs.readSync(fd, buf, 0, Math.min(CHUNK, sig.size - pos), pos); } catch { break; }
      if (read <= 0) break;
      pos += read;
      carry += decoder.write(buf.subarray(0, read));
      let nl = carry.indexOf('\n');
      while (nl >= 0) {
        pushStreamLine(carry.slice(0, nl), out);
        carry = carry.slice(nl + 1);
        nl = carry.indexOf('\n');
      }
    }
    carry += decoder.end();
    if (carry.trim()) pushStreamLine(carry, out); // a complete final line with no trailing \n
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
  return out;
}

/**
 * FEAT-144 — provider directory the Claude MIRROR lives under. `'anthropic'` is
 * the canonical Claude provider key the rest of the server already speaks (the
 * resume-provider resolver and the sidebar engine badge both test for it), so a
 * mirror row surfacing AFTER a prune resumes-routes and badges as the Claude
 * session it is — not as a foreign engine.
 */
export const CLAUDE_MIRROR_PROVIDER = 'anthropic';

export type MirrorStatus =
  | 'appended'        // complete new lines copied from the CLI store
  | 'up-to-date'      // mirror already equals the source — no-op
  | 'recopied'        // source rewrote its prefix (compaction) → full snapshot
  | 'source-missing'  // CLI store pruned/absent — mirror left untouched
  | 'source-shorter'  // CLI store shorter than the mirror — mirror is more complete, kept
  | 'partial-only'    // only a half-written trailing line available yet — deferred
  | 'unsafe-id'       // session id is not filename-safe — refused
  | 'busy'            // another pass holds the mirror lock right now — benign skip
  | 'error';          // an I/O failure (reported once, never thrown)

export interface MirrorResult {
  status: MirrorStatus;
  file: string | null;
  bytesAdded: number;
  detail?: string;
}

/** Read `length` bytes of `file` starting at `start` (best effort — short read tolerated). */
function readRange(file: string, start: number, length: number): Buffer {
  if (length <= 0) return Buffer.alloc(0);
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(length);
    let got = 0;
    while (got < length) {
      const n = fs.readSync(fd, buf, got, length - got, start + got);
      if (n <= 0) break;
      got += n;
    }
    return got === length ? buf : buf.subarray(0, got);
  } finally {
    fs.closeSync(fd);
  }
}

/** Byte offset just past the LAST '\n' in `file` (the length of its complete-line prefix), or 0. */
function lastCompleteLineEnd(file: string, size: number): number {
  const CHUNK = 65536;
  let pos = size;
  const fd = fs.openSync(file, 'r');
  try {
    while (pos > 0) {
      const start = Math.max(0, pos - CHUNK);
      const len = pos - start;
      const buf = Buffer.alloc(len);
      let got = 0;
      while (got < len) {
        const n = fs.readSync(fd, buf, got, len - got, start + got);
        if (n <= 0) break;
        got += n;
      }
      const idx = buf.lastIndexOf(0x0a, got - 1);
      if (idx >= 0) return start + idx + 1;
      pos = start;
    }
    return 0;
  } finally {
    fs.closeSync(fd);
  }
}

/** Read exactly `length` bytes of an open fd at absolute `pos` into `buf`; returns bytes actually read. */
function readFullAt(fd: number, buf: Buffer, length: number, pos: number): number {
  let got = 0;
  while (got < length) {
    const n = fs.readSync(fd, buf, got, length - got, pos + got);
    if (n <= 0) break;
    got += n;
  }
  return got;
}

/**
 * FEAT-144 round 2 (defect 1) — SOUND divergence check. Is the whole of `a`'s
 * first `len` bytes byte-identical to `b`'s first `len` bytes? Streams both files
 * in chunks and compares every byte, so an in-place rewrite of ANY entry (early,
 * late, or equal-size) is detected — unlike the old fixed 8 KiB tail window, which
 * an early-entry equal-size compaction slipped straight past. A short read on
 * either side (file changed under us) counts as NOT equal → the caller re-snapshots.
 */
function prefixesEqual(a: string, b: string, len: number): boolean {
  if (len <= 0) return true;
  const fa = fs.openSync(a, 'r');
  const fb = fs.openSync(b, 'r');
  try {
    const CHUNK = 1 << 16;
    const ba = Buffer.alloc(CHUNK);
    const bb = Buffer.alloc(CHUNK);
    let pos = 0;
    while (pos < len) {
      const want = Math.min(CHUNK, len - pos);
      if (readFullAt(fa, ba, want, pos) !== want) return false;
      if (readFullAt(fb, bb, want, pos) !== want) return false;
      if (!ba.subarray(0, want).equals(bb.subarray(0, want))) return false;
      pos += want;
    }
    return true;
  } finally {
    fs.closeSync(fa);
    fs.closeSync(fb);
  }
}

/**
 * Copy `[0, cut)` of `src` to `dst` atomically (temp + rename), streamed so a huge
 * file never loads whole. FEAT-144 round 2 (defect 4): the temp is unlinked on ANY
 * failure (copy or rename) so a repeated snapshot failure cannot litter temp files.
 */
function atomicCopyPrefix(src: string, dst: string, cut: number): void {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const tmp = `${dst}.tmp-${randomUUID()}`;
  try {
    const rfd = fs.openSync(src, 'r');
    const wfd = fs.openSync(tmp, 'w');
    try {
      const CHUNK = 1 << 20;
      const buf = Buffer.alloc(CHUNK);
      let pos = 0;
      while (pos < cut) {
        const want = Math.min(CHUNK, cut - pos);
        const n = fs.readSync(rfd, buf, 0, want, pos);
        if (n <= 0) break;
        fs.writeSync(wfd, buf, 0, n);
        pos += n;
      }
      fs.fsyncSync(wfd);
    } finally {
      fs.closeSync(rfd);
      fs.closeSync(wfd);
    }
    fs.renameSync(tmp, dst);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* never created, or already gone */ }
    throw err;
  }
}

/**
 * FEAT-144 round 2 (defect 3) — append `delta` at the mirror's complete-line
 * boundary `atOffset`, TORN-LINE-PROOF. Writes at an explicit offset in a loop; on
 * a short write (ENOSPC/EFBIG writes only part) OR any thrown error, truncates the
 * file back to `atOffset` — always a newline boundary — before rethrowing, so a
 * half-written line can never remain in the mirror. Recoverable on the next sync.
 */
function appendCompleteLines(dst: string, atOffset: number, delta: Buffer): void {
  const fd = fs.openSync(dst, 'r+');
  try {
    let off = 0;
    while (off < delta.length) {
      const n = fs.writeSync(fd, delta, off, delta.length - off, atOffset + off);
      if (n <= 0) break;
      off += n;
    }
    if (off < delta.length) {
      fs.ftruncateSync(fd, atOffset);
      throw new Error(`short write (${off}/${delta.length} bytes) — rolled back to line boundary`);
    }
    fs.fsyncSync(fd);
  } catch (err) {
    try { fs.ftruncateSync(fd, atOffset); } catch { /* best effort rollback */ }
    throw err;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * FEAT-144 round 2 (defect 2) — serialize the mirror's read-check→append/recopy
 * critical section against ANY other writer of the SAME mirror file (the turn-end
 * hook and the mirror-on-read hook racing, or a second thread/process). Without
 * this, two passes both read the same mirror end, both compute the same delta, and
 * both append → the whole conversation duplicated (measured 12× in the clean room).
 *
 * REUSES FEAT-129's file-lock, not a new lock policy: acquire is the module's
 * atomic link-create pattern (temp + `linkSync`, so the lockfile is never observed
 * empty), and staleness is FEAT-129's `reclaimReason` (dead owner via pidAlive, or
 * past the shared TTL). The one difference is LIFETIME — this is a bounded critical
 * section (acquire, run the synchronous body, release in `finally`), which
 * `evaluateFileLock`'s claim-until-heartbeat model cannot express. Fail toward
 * SKIP, never duplicate: a live foreign holder means another pass is doing this
 * exact append, so we do nothing and let it — idempotency loses nothing.
 *
 * The lockfile is `<dst>.mirror-lock`; readers filter `*.jsonl` so it is invisible
 * to every session/transcript listing.
 */
function withMirrorLock<T>(dst: string, fn: () => T): { ran: true; result: T } | { ran: false } {
  const lockPath = `${dst}.mirror-lock`;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  for (let attempt = 0; attempt < 8; attempt++) {
    // Atomic create-with-content (link never observes an empty lock).
    const tmp = `${lockPath}.mk-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let created = false;
    try {
      const meta = { host: os.hostname(), ownerPid: process.pid, refreshedAt: Date.now() };
      const fd = fs.openSync(tmp, 'w', 0o600);
      try { fs.writeSync(fd, JSON.stringify(meta)); } finally { fs.closeSync(fd); }
      try { fs.linkSync(tmp, lockPath); created = true; }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    } finally {
      try { fs.unlinkSync(tmp); } catch { /* linked or never made */ }
    }

    if (created) {
      try { return { ran: true, result: fn() }; }
      finally { try { fs.unlinkSync(lockPath); } catch { /* already reclaimed */ } }
    }

    // Held by someone. Reclaim ONLY if provably dead / stale (FEAT-129 authority).
    let held: unknown = null;
    try { held = JSON.parse(fs.readFileSync(lockPath, 'utf8')); } catch { held = null; }
    const why = reclaimReason(held ?? {}, Date.now(), FILE_LOCK_TTL_MS);
    if (why) {
      // Race-safe: rename aside; exactly one contender wins, the rest retry.
      const moved = `${lockPath}.reclaim-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      try { fs.renameSync(lockPath, moved); fs.unlinkSync(moved); } catch { /* lost the reclaim race */ }
      continue;
    }
    return { ran: false }; // live foreign holder → benign skip
  }
  return { ran: false }; // retry storm → skip (fail-safe; a truly stuck lock frees on the TTL)
}

/**
 * FEAT-144 — mirror the Claude CLI's OWN jsonl store into Orchard's durable
 * transcript store, so a Claude conversation survives the CLI pruning its store
 * by age (`cleanupPeriodDays`, ~30d). Claude stays the AUTHORITATIVE store
 * (`persistedTranscript:true`); this is a byte-for-byte APPEND of the CLI file,
 * never a second writer of a divergent shape — the existing reader serves the
 * mirror unchanged, and the read/list precedence already prefers the live CLI
 * file and falls back to the mirror only once the CLI file is gone.
 *
 * Idempotent by construction — the mirror is always a strict PREFIX of the
 * source, so a sync copies only the bytes past the mirror's current end (up to
 * the last COMPLETE line — a half-written trailing line is deferred to the next
 * sync so no partial line ever lands). Re-opening, resuming and restarting
 * therefore cannot double-append: a repeat sync with nothing new is a no-op.
 *
 * WHERE THIS SESSION'S CONVERSATION IS DURABLY STORED IS OWNED HERE (ARCH-010):
 * the CLI store while it exists, this mirror once it does not. No reader
 * re-derives it — `resolveOrchardSessionFile`/`listOrchardSessions` already pick
 * the mirror up generically, de-duplicated by session id.
 *
 * HONEST LIMITS: only bytes the CLI has already written are captured — a turn
 * lost to a server crash before the CLI flushed it is not recoverable here, and
 * a mirror is readable history, not CLI-resumability (resume needs the CLI's own
 * store, which is exactly what a prune removed).
 */
export function mirrorClaudeStore(
  encodedDir: string,
  sessionId: string,
  opts: { onError?: (message: string) => void } = {},
): MirrorResult {
  const onError = opts.onError ?? ((m) => console.warn(`[orchard-transcript] ${m}`));
  const dst = orchardTranscriptFile(CLAUDE_MIRROR_PROVIDER, encodedDir, sessionId);
  // `resolveSessionFile` enforces the same filename-safety on both args and
  // returns null for an absent/pruned OR unsafe target. Either way we never
  // overwrite the mirror with nothing — protecting the record is the whole point.
  const src = hist.resolveSessionFile(encodedDir, sessionId);
  if (!src) {
    if (!/^[A-Za-z0-9._-]+$/.test(sessionId)) return { status: 'unsafe-id', file: null, bytesAdded: 0 };
    let has = false;
    try { has = fs.statSync(dst).isFile(); } catch { has = false; }
    return { status: 'source-missing', file: has ? dst : null, bytesAdded: 0 };
  }
  try {
    // The ENTIRE check-then-act runs under the mirror lock, so two concurrent
    // passes can never both read the same mirror end and both append (defect 2).
    // FEAT-154 r9: the mirror is ORCHARD's write, not the engine's — declared, so it is never read as a running turn.
    const locked = asOrchardWrite(dst, () => withMirrorLock(dst, (): MirrorResult => {
      const srcSize = fs.statSync(src).size;
      let dstSize = 0;
      try { dstSize = fs.statSync(dst).size; } catch { dstSize = 0; }

      if (dstSize > srcSize) {
        // The CLI store is SHORTER than the mirror — truncated, compacted in
        // place, or replaced. The mirror is the more complete record; keep it.
        return { status: 'source-shorter', file: dst, bytesAdded: 0 };
      }

      // Defect 1: SOUND divergence check — the mirror must be a byte-identical
      // PREFIX of the source over its WHOLE length, not just a tail window. An
      // in-place rewrite of ANY entry (early/late/equal-size) diverges here and
      // triggers a full re-snapshot rather than interleaving or falsely reporting
      // current. (The old fixed 8 KiB window missed an early-entry rewrite.)
      if (dstSize > 0 && !prefixesEqual(src, dst, dstSize)) {
        const cut = lastCompleteLineEnd(src, srcSize);
        if (cut === 0) return { status: 'partial-only', file: dst, bytesAdded: 0 };
        atomicCopyPrefix(src, dst, cut);
        return { status: 'recopied', file: dst, bytesAdded: cut };
      }

      if (dstSize === srcSize) {
        // Consistent prefix AND identical size → the mirror is genuinely current.
        return { status: 'up-to-date', file: dst, bytesAdded: 0 };
      }

      // Append only COMPLETE lines from [dstSize, cut). A trailing partial line
      // (the CLI mid-write) is deferred — the truncated-read invariant.
      const cut = lastCompleteLineEnd(src, srcSize);
      if (cut <= dstSize) return { status: 'partial-only', file: dst, bytesAdded: 0 };
      const delta = readRange(src, dstSize, cut - dstSize);
      if (dstSize === 0) {
        // No mirror yet — create it atomically as the complete-line prefix copy
        // (torn-proof; `r+` append below requires an existing file).
        atomicCopyPrefix(src, dst, cut);
        return { status: 'appended', file: dst, bytesAdded: cut };
      }
      // Defect 3: torn-line-proof append — rolls back to the line boundary on a
      // short write / ENOSPC rather than leaving a half-written line.
      appendCompleteLines(dst, dstSize, delta);
      return { status: 'appended', file: dst, bytesAdded: delta.length };
    }));
    if (!locked.ran) return { status: 'busy', file: dst, bytesAdded: 0 };
    return locked.result;
  } catch (err) {
    const detail = `Claude transcript mirror failed for ${sessionId}: ${(err as Error).message}`;
    onError(detail);
    return { status: 'error', file: dst, bytesAdded: 0, detail };
  }
}

export type OrchardSessionMeta = hist.SessionMeta & { provider: string };

/**
 * All Orchard-owned sessions recorded under one encoded dir, newest first —
 * `hist.listSessions` pointed at each provider root, so the metadata (title,
 * counts, timestamps, models) comes from the very same reader the Claude
 * store uses.
 */
export function listOrchardSessions(encodedDir: string): OrchardSessionMeta[] {
  const out: OrchardSessionMeta[] = [];
  for (const { provider, root } of providerRoots()) {
    let metas: hist.SessionMeta[];
    try {
      metas = hist.listSessions(encodedDir, { root });
    } catch {
      continue; // dir absent under this provider — nothing recorded there
    }
    for (const m of metas) out.push({ ...m, provider });
  }
  out.sort((a, b) => (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? ''));
  return out;
}

/* ----------------------------------------------------------- the recorder */

export interface RecorderOptions {
  /** Provider key — becomes the directory name (e.g. 'openai'). */
  provider: string;
  /** The session's cwd; encoded exactly like Claude's store keys its dirs. */
  cwd: string;
  /** FEAT-155 — the store dir, when its owner declares one (container sessions). Defaults to encodeCwd(cwd). */
  encodedDir?: string;
  /** Non-fatal problem channel (append failure etc.) — reported ONCE. */
  onError?: (message: string) => void;
  /**
   * BUG-278 r14 — called with the uuid of EVERY entry appended (user AND
   * assistant), so the session's send-identity uniqueness guard stays current as
   * the transcript grows (not just seeded at load/resume): a later send can never
   * be handed a uuid an assistant turn already took.
   */
  onEntry?: (uuid: string) => void;
}

interface PendingEntry {
  type: 'user' | 'assistant';
  uuid: string;
  parentUuid: string | null;
  timestamp: string;
  message: Record<string, unknown>;
}

/**
 * ARCH-006 (option A) — canonicalize the line endings of the renderable prose a
 * content block carries. Only string `text`/`thinking` fields hold rendered
 * prose; every other field (tool inputs/results, ids) is left byte-identical.
 * Returns a new array only, never mutating the caller's content.
 */
function canonicalizeContent(content: unknown[]): unknown[] {
  return content.map((block) => {
    if (!block || typeof block !== 'object') return block;
    const b = block as Record<string, unknown>;
    if (typeof b.text !== 'string' && typeof b.thinking !== 'string') return block;
    const out: Record<string, unknown> = { ...b };
    if (typeof out.text === 'string') out.text = normalizeLineEndings(out.text);
    if (typeof out.thinking === 'string') out.thinking = normalizeLineEndings(out.thinking);
    return out;
  });
}

/**
 * Per-session append-only writer. Entries recorded before the engine reports
 * its session/thread id (`system:init`) are buffered and flushed the moment
 * `adoptSessionId` names the file; a session that never inits leaves no file,
 * which matches "no session happened".
 */
export class TranscriptRecorder {
  readonly provider: string;
  readonly cwd: string;
  readonly encodedDir: string;
  #sessionId: string | null = null;
  #file: string | null = null;
  #buffer: PendingEntry[] = [];
  #lastUuid: string | null = null;
  #model: string | null = null;
  #failed = false;
  #onError: (message: string) => void;
  #onEntry: (uuid: string) => void;

  constructor(opts: RecorderOptions) {
    this.provider = opts.provider;
    this.cwd = opts.cwd;
    // FEAT-155 — a container session's store is DECLARED by its owner and handed
    // in; re-encoding a bare `/workspace` cwd would merge every such project's
    // transcripts into one host dir.
    this.encodedDir = opts.encodedDir ?? hist.encodeCwd(opts.cwd);
    this.#onError = opts.onError ?? ((m) => console.warn(`[orchard-transcript] ${m}`));
    this.#onEntry = opts.onEntry ?? (() => {});
  }

  get filePath(): string | null {
    return this.#file;
  }

  /** Model string for assistant entries (from `system:init` / model-observed). */
  setModel(model: string | null): void {
    if (model && !model.startsWith('<')) this.#model = model;
  }

  /**
   * Name the file. Known up-front on resume (same thread id → the SAME file
   * simply continues — append-only across sessions), or on `system:init` for
   * a fresh thread. Idempotent for the same id.
   */
  adoptSessionId(sessionId: string): void {
    if (this.#failed || !sessionId || sessionId === this.#sessionId) return;
    if (!/^[A-Za-z0-9._-]+$/.test(sessionId)) {
      this.#fail(`refusing to record: engine session id ${JSON.stringify(sessionId)} is not filename-safe`);
      return;
    }
    this.#sessionId = sessionId;
    this.#file = orchardTranscriptFile(this.provider, this.encodedDir, sessionId);
    try {
      fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    } catch (err) {
      this.#fail(`cannot create transcript dir: ${(err as Error).message}`);
      return;
    }
    const pending = this.#buffer.splice(0);
    for (const e of pending) this.#write(e);
  }

  /**
   * A prompt the user (or the autonomous nudge) sent INTO the engine. FEAT-177:
   * attachments are persisted as lean REFERENCE blocks (`type:'attachment'`) —
   * uploadId + metadata only, NEVER base64 — so the durable transcript never
   * balloons and the public board surface is unaffected; the client renders the
   * thumbnail from the blob store via `GET /api/uploads/:projectId/:uploadId`.
   */
  recordUserPrompt(text: string, attachments?: AttachmentRef[], uuid?: string): void {
    // ARCH-006 (option A) — canonicalize at the transcript ingest boundary.
    const content: Array<Record<string, unknown>> = [];
    if (!attachments || attachments.length === 0 || (text && text.trim())) {
      content.push({ type: 'text', text: normalizeLineEndings(text) });
    }
    for (const a of attachments ?? []) {
      content.push({ type: 'attachment', kind: a.kind, uploadId: a.uploadId, projectId: a.projectId, mediaType: a.mediaType, name: a.name, bytes: a.bytes });
    }
    // BUG-278 — a provider whose transcript Orchard OWNS (persistedTranscript
    // false, e.g. codex) carries the send's server-owned identity by writing it
    // straight into the entry's `uuid`, so the client reconciles the optimistic
    // bubble by the SAME uuid identity it does for a CLI-persisted turn. Omitted
    // = mint one, exactly as before.
    this.#push('user', { role: 'user', content }, uuid);
  }

  /**
   * An inbound RuntimeMessage (the Claude-SDK-shaped dialect `#handle`
   * consumes). Only main-thread `assistant`/`user` frames carry renderable
   * content; deltas/results are transient and deliberately not recorded, so
   * the file's population is exactly the "renderable" canonical space the
   * transcript routes count.
   */
  recordRuntimeMessage(m: Record<string, any>): void {
    if (m.type !== 'assistant' && m.type !== 'user') return;
    if (m.parent_tool_use_id != null) return; // sidechain — none expected (subagents:false)
    const content = m.message?.content;
    if (!Array.isArray(content) || content.length === 0) return;
    // ARCH-006 (option A) — canonicalize line endings in the renderable prose a
    // content block carries, the moment the message is INGESTED, so a lone/bare
    // CR never reaches a line-shaped renderer downstream.
    const canon = canonicalizeContent(content);
    const message: Record<string, unknown> =
      m.type === 'assistant'
        ? { role: 'assistant', ...(this.#model ? { model: this.#model } : {}), content: canon }
        : { role: 'user', content: canon };
    this.#push(m.type, message);
  }

  #push(type: 'user' | 'assistant', message: Record<string, unknown>, uuid?: string): void {
    if (this.#failed) return;
    const entry: PendingEntry = {
      type,
      // BUG-278 — honour a caller-supplied identity uuid (a user prompt whose
      // identity the client minted); otherwise mint one, as every assistant
      // entry and every pre-BUG-278 prompt does.
      uuid: uuid ?? randomUUID(),
      parentUuid: this.#lastUuid,
      timestamp: new Date().toISOString(),
      message,
    };
    this.#lastUuid = entry.uuid;
    // BUG-278 r14 — report the identity of every appended entry so the session's
    // uniqueness guard stays current (an assistant uuid minted here must not be
    // handed to a later send). Fired whether the entry is buffered or written —
    // the id is taken either way.
    this.#onEntry(entry.uuid);
    if (!this.#file) {
      this.#buffer.push(entry);
      return;
    }
    this.#write(entry);
  }

  #write(e: PendingEntry): void {
    if (this.#failed || !this.#file || !this.#sessionId) return;
    // Claude-store entry shape + a self-describing `provider` field (ignored
    // by every existing reader; lets a file name its engine without relying
    // on its directory).
    const line = JSON.stringify({
      type: e.type,
      uuid: e.uuid,
      parentUuid: e.parentUuid,
      timestamp: e.timestamp,
      sessionId: this.#sessionId,
      cwd: this.cwd,
      provider: this.provider,
      message: e.message,
    });
    try {
      fs.appendFileSync(this.#file, line + '\n');
    } catch (err) {
      this.#fail(`transcript append failed at ${this.#file}: ${(err as Error).message}`);
    }
  }

  #fail(message: string): void {
    if (this.#failed) return;
    this.#failed = true;
    this.#buffer = [];
    this.#onError(
      `Orchard-owned transcript capture stopped for this session — ${message}. ` +
        'The session keeps running; its history will be missing from the sidebar.',
    );
  }
}
