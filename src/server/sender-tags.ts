/**
 * FEAT-197 — WHO a client is, and which device sent a message.
 *
 * One live session can have several clients (a desktop tab, a phone). Who a
 * frame came from is a property of the CONNECTION it arrived on, decided here
 * and nowhere else: no client-supplied field is ever read as identity (round 2
 * of FEAT-197 — an independent verify forged both a card answer's `by` and a
 * message's `from` by replaying ids every client had been broadcast).
 *
 *  - connId   — minted per websocket by the server (`newConnId`). Names the
 *               socket whose answer settled a card (`control-resolved.by`).
 *  - sender   — `{id, label}` from `senderOf(key, userAgent)`. The label is the
 *               device class read from the connection's OWN User-Agent; the id is
 *               a HASH of a secret browser key the browser presents in its
 *               `hello` (minted here when it has none). The key never leaves
 *               that browser and this server; peers only ever see the hash, and
 *               presenting a hash you were shown yields a different identity.
 *
 * The store below maps a delivered message to its sender so a caption survives
 * a reload — keyed by (session, message uuid), first write wins, because the
 * uuid is client-chosen and only unique within its own session.
 *
 * Bounded (the newest MAX entries), written atomically, read once. Losing it
 * loses captions, never messages: every reader treats a missing tag as "no
 * caption".
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { dataDir, writeAtomic } from '../lib/paths.ts';
import type { SenderTag } from './events.ts';

const MAX = 5000;
const UUID_RE = /^[0-9a-fA-F-]{8,64}$/;
const SID_RE = /^[A-Za-z0-9_-]{4,128}$/;
/** A browser key: 32+ hex chars (128 bits minted here). Anything else is ignored and a fresh key is minted. */
const KEY_RE = /^[0-9a-f]{32,128}$/;

/** A fresh server-minted socket id. Never accepted back from a client. */
export function newConnId(): string { return randomBytes(9).toString('base64url'); }

/** A fresh secret browser key (handed only to the browser that will hold it). */
export function newBrowserKey(): string { return randomBytes(16).toString('hex'); }

/** Is `key` shaped like a browser key? (Only its holder can present the real one.) */
export function isBrowserKey(key: unknown): key is string { return typeof key === 'string' && KEY_RE.test(key); }

/** The device class of a User-Agent — the connection describing ITSELF. */
export function deviceLabelOf(userAgent: unknown): string {
  const ua = typeof userAgent === 'string' ? userAgent : '';
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|Android/i.test(ua)) return 'phone';
  return 'desktop';
}

/**
 * THE one producer of a SenderTag. `key` is the connection's browser key (or
 * null: then the id is per-connection, `fallbackId`). The id is a one-way hash,
 * so a broadcast id replayed as a key is a different identity.
 */
export function senderOf(key: string | null | undefined, userAgent: unknown, fallbackId: string): SenderTag {
  const id = isBrowserKey(key)
    ? `b${createHash('sha256').update('orchard-sender\0').update(key).digest('hex').slice(0, 16)}`
    : `c${fallbackId}`;
  return { id, label: deviceLabelOf(userAgent) };
}

let tags: Map<string, SenderTag & { at: number }> | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

function file(): string { return path.join(dataDir(), 'sender-tags.json'); }

function load(): Map<string, SenderTag & { at: number }> {
  if (tags) return tags;
  tags = new Map();
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8')) as Record<string, SenderTag & { at: number }>;
    for (const [k, v] of Object.entries(raw ?? {})) {
      if (/^[A-Za-z0-9_-]{4,128}\/[0-9a-fA-F-]{8,64}$/.test(k) && v && typeof v.label === 'string' && typeof v.id === 'string') tags.set(k, { id: v.id, label: v.label, at: Number(v.at) || 0 });
    }
  } catch { /* none yet, or unreadable: start empty (captions only) */ }
  return tags;
}

function flushSoon(): void {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    try { writeAtomic(file(), JSON.stringify(Object.fromEntries(load()))); }
    catch (err) { console.warn(`[orchard] FEAT-197: sender tags could not be saved (${(err as Error).message}) — captions may be missing after a restart`); }
  }, 500);
  writeTimer.unref?.();
}

const keyOf = (sessionId: string, uuid: string) => `${sessionId}/${uuid}`;

/**
 * Record that message `uuid` of session `sessionId` came from `tag`. First
 * write wins: a later client presenting the same uuid (it is client-chosen, and
 * unique only within its own session) can never re-attribute a message.
 * No-op on anything malformed.
 */
export function recordSenderTag(sessionId: string | null | undefined, uuid: string | null | undefined, tag: SenderTag | null | undefined): void {
  if (!sessionId || !SID_RE.test(sessionId) || !uuid || !UUID_RE.test(uuid) || !tag) return;
  const m = load();
  const k = keyOf(sessionId, uuid);
  if (m.has(k)) return;
  m.set(k, { id: tag.id, label: tag.label, at: Date.now() });
  while (m.size > MAX) m.delete(m.keys().next().value!);
  flushSoon();
}

/**
 * FEAT-197 round 4 — THE one place a served message gets its caption. Every
 * route that hands a main-session transcript to a client (GET /api/transcript
 * tail + page, the ws `follow` batch) passes its messages through here, so the
 * client paints `from` from the message it already holds and never asks or
 * caches anything itself (round 3: a page-lifetime client cache keyed by uuid
 * dropped captions on a same-page reopen and on a fork's copied history).
 * Sets `from: {id,label}` on user-role messages whose (session, uuid) is
 * tagged. Returns a new array; a tagged message is a shallow copy (the reader's
 * own message objects may be cached, and are never written to).
 */
export function attachSenderTags<M extends { role?: unknown; uuid?: unknown }>(sessionId: string, messages: M[]): M[] {
  if (!Array.isArray(messages) || !messages.length || !SID_RE.test(sessionId)) return messages;
  const m = load();
  if (!m.size) return messages;
  return messages.map((msg) => {
    if (!msg || msg.role !== 'user' || typeof msg.uuid !== 'string') return msg;
    const t = m.get(keyOf(sessionId, msg.uuid));
    return t ? { ...msg, from: { id: t.id, label: t.label } } : msg;
  });
}

/**
 * FEAT-197 round 3 — a FORK carries its parent's history under a new session id
 * with the same message uuids; carry the captions along. First write wins per
 * key, so a tag the fork already holds (its own first turn) is never replaced.
 * Server-internal: both ids come from the session itself, never from a client.
 */
export function copySenderTags(fromSessionId: string, toSessionId: string): number {
  if (!SID_RE.test(fromSessionId) || !SID_RE.test(toSessionId) || fromSessionId === toSessionId) return 0;
  const m = load();
  const prefix = `${fromSessionId}/`;
  const add: [string, SenderTag & { at: number }][] = [];
  for (const [k, v] of m) {
    if (!k.startsWith(prefix)) continue;
    const nk = keyOf(toSessionId, k.slice(prefix.length));
    if (!m.has(nk)) add.push([nk, { ...v }]);
  }
  for (const [k, v] of add) m.set(k, v);
  while (m.size > MAX) m.delete(m.keys().next().value!);
  if (add.length) flushSoon();
  return add.length;
}
