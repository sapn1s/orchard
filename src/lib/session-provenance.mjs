/**
 * Session provenance — who STARTED a session: a person, or an agent.
 *
 * WHY THIS EXISTS. The sidebar lists every session in a project's transcript
 * store. An orchestrator that DISPATCHES worker lanes (scripts/dispatch.mjs — a
 * real top-level `claude -p` / codex run in the project's own cwd) fills that
 * store with rows the user never opened: a busy project ends up with more
 * agent-dispatched rows than human conversations, and the human's own thread is
 * buried (reported by a user for one of their projects, and measured earlier in
 * Orchard's own store). These rows carry ticket ids as titles, which is why a
 * TITLE-shaped heuristic is the wrong tool: a human who types a ticket id would
 * be mislabelled by it. So provenance is DECLARED at creation, never inferred
 * from how the row looks (CONVENTIONS: whoever owns a fact writes it once).
 *
 * WHAT IS RECORDED, AND WHERE. One tiny JSON per session, keyed by the engine's
 * own session id, under <dataDir>/session-provenance/<sessionId>.json:
 *   { startedBy: 'user' | 'agent', source, at }
 * Session ids are globally-unique UUIDs, so a flat dir keyed by id needs no
 * per-project nesting and never collides across projects. Write-once: the first
 * declaration wins, so a re-record cannot silently flip a row's provenance.
 *
 * SELF-CONTAINED ON PURPOSE. This module is imported by BOTH the server (.ts,
 * type-stripped) AND scripts/dispatch.mjs, which runs in a spawned subprocess
 * under whatever `node` the host has. So it must NOT import any `.ts` (a node
 * without type-stripping would crash the dispatch over a peripheral record).
 * The data-dir resolution below therefore MIRRORS src/lib/paths.ts#dataDir —
 * kept in lockstep by verify-session-provenance.mjs, which asserts the two
 * agree. Its only non-builtin import is the PURE shared dispatch grammar.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { parseDispatchDeclaration } from '../../scripts/lib/cost-model.mjs';

export const STARTED_BY_VALUES = new Set(['user', 'agent']);

/**
 * The CLI's `entrypoint` for an INTERACTIVE session (a person at a terminal).
 * Everything else the CLI declares — `sdk-cli`, `sdk-ts` — is a programmatic run
 * (the Agent SDK's `query()`, an external `claude -p`, a test harness).
 */
export const INTERACTIVE_ENTRYPOINT = 'cli';

/**
 * True when the CLI declared a PROGRAMMATIC launch channel (not the interactive
 * `cli`). A missing/blank entrypoint is NOT programmatic: legacy transcripts
 * predate the field and must never be hidden on its absence.
 */
export function isProgrammaticEntrypoint(entrypoint) {
  return typeof entrypoint === 'string' && entrypoint.trim() !== '' && entrypoint !== INTERACTIVE_ENTRYPOINT;
}

/**
 * MIRROR of src/lib/paths.ts#dataDir(). Any change there must change here too;
 * verify-session-provenance.mjs fails if they diverge. Self-contained so the
 * dispatch subprocess never needs the TypeScript module loaded.
 */
export function stationDataDir() {
  const env = process.env.CLAUDE_STATION_DATA;
  if (env && env.trim()) return path.resolve(env);
  const xdg = process.env.XDG_DATA_HOME;
  const base = xdg && xdg.trim() ? path.resolve(xdg) : path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'claude-station');
}

export function provenanceDir() {
  return path.join(stationDataDir(), 'session-provenance');
}

/** A session id safe to use as a file name — no traversal, no separators. */
export function isSafeSessionId(sessionId) {
  return typeof sessionId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(sessionId);
}

function provenanceFile(sessionId) {
  return path.join(provenanceDir(), `${sessionId}.json`);
}

/**
 * FEAT-120 — a valid cross-provider continuation link: the SOURCE session's id
 * (a safe id) and the engine it ran on. Rejected shapes write no link (the
 * handoff still works; only the provenance badge is absent).
 */
export function isContinuedFromLink(link) {
  return !!link && typeof link === 'object'
    && isSafeSessionId(link.sessionId)
    && (link.provider === 'openai' || link.provider === 'anthropic');
}

/**
 * Record who started a session. WRITE-ONCE — a later call for the same id is a
 * no-op (returns false), so provenance can never be flipped after the fact, and
 * two racing writers cannot disagree. Best-effort and NEVER throws: a failed
 * record must not break a session start or a dispatch. Returns true only when it
 * wrote a fresh record.
 */
export function recordSessionProvenance(sessionId, startedBy, extra = {}) {
  try {
    if (!isSafeSessionId(sessionId) || !STARTED_BY_VALUES.has(startedBy)) return false;
    const file = provenanceFile(sessionId);
    if (fs.existsSync(file)) return false; // write-once
    fs.mkdirSync(provenanceDir(), { recursive: true });
    const record = {
      sessionId,
      startedBy,
      source: typeof extra.source === 'string' ? extra.source : null,
      at: new Date().toISOString(),
      // FEAT-120 — a write-once link to the session this one was CONTINUED FROM
      // on the other engine (a cross-provider conversation handoff). Present only
      // when the caller passes a well-formed link; because the record is the
      // CHILD's own id file and write-once, the link can never be flipped.
      ...(isContinuedFromLink(extra.continuedFrom)
        ? { continuedFrom: { sessionId: extra.continuedFrom.sessionId, provider: extra.continuedFrom.provider } }
        : {}),
      ...(extra.handoffMode === 'replay-text' || extra.handoffMode === 'summary'
        ? { handoffMode: extra.handoffMode }
        : {}),
    };
    // Atomic: write to a unique temp then rename, so a crash mid-write cannot
    // leave a half-written record that reads as malformed.
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
    // rename() is atomic within a dir; if the target appeared meanwhile
    // (another writer won the race) keep the first, discard ours.
    try {
      if (fs.existsSync(file)) { fs.unlinkSync(tmp); return false; }
      fs.renameSync(tmp, file);
    } catch {
      try { fs.unlinkSync(tmp); } catch { /* temp already gone */ }
      return false;
    }
    return true;
  } catch {
    return false; // provenance is advisory; never fatal
  }
}

/** The recorded provenance for a session, or null when none was declared. */
export function readSessionProvenance(sessionId) {
  try {
    if (!isSafeSessionId(sessionId)) return null;
    const raw = fs.readFileSync(provenanceFile(sessionId), 'utf8');
    const obj = JSON.parse(raw);
    if (obj && STARTED_BY_VALUES.has(obj.startedBy)) return obj;
    return null;
  } catch {
    return null; // ENOENT (the common case) or malformed — treated as "unrecorded"
  }
}

/**
 * Load EVERY recorded provenance in one pass, as a Map<sessionId, record>. The
 * session-list endpoint calls this ONCE per request and resolves each row from
 * the map, instead of a stat/read per row (BUG-158 keeps listing cheap). An
 * absent/unreadable dir is simply an empty map.
 */
export function loadProvenanceMap() {
  const out = new Map();
  let entries;
  try {
    entries = fs.readdirSync(provenanceDir());
  } catch {
    return out; // dir absent — nothing recorded yet
  }
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const sessionId = name.slice(0, -5);
    const rec = readSessionProvenance(sessionId);
    if (rec) out.set(sessionId, rec);
  }
  return out;
}

/**
 * The CONSERVATIVE fallback for PRE-EXISTING sessions only (no recorded
 * provenance because they predate this field). A dispatched lane's first user
 * message BEGINS with the machine declaration line scripts/dispatch.mjs emits —
 *     Dispatch: ticket=BUG-099 phase=fixing round=2 class=fix
 * — parsed here through the SAME grammar the dispatcher formats with. This is a
 * far stronger signal than "the title looks like a ticket": a human would have
 * to type that exact key=value line, verbatim, as their opening message. We
 * require at least one genuinely-declared field (a bare "dispatch:" is not
 * enough), so the fallback errs toward SHOWING — a false hide of a real human
 * session is the outcome to avoid, and hundreds of pre-existing sessions must
 * never default to hidden.
 */
export function looksAgentDispatched(firstUserMessage) {
  if (typeof firstUserMessage !== 'string' || !firstUserMessage.trim()) return false;
  // Cheap gate before the parser: the declaration is always at the very start.
  if (!/^\s*dispatch\s*:/i.test(firstUserMessage)) return false;
  const d = parseDispatchDeclaration(firstUserMessage);
  if (!d || !d.present) return false;
  const hasField = (Array.isArray(d.tickets) && d.tickets.length > 0)
    || d.phase != null || d.class != null || d.round != null;
  return Boolean(hasField);
}

/**
 * Resolve a session's effective provenance for the picker. Order:
 *   1. an explicit RECORD (declared at creation) — always wins;
 *   2. else the conservative pre-existing fallback (declaration line);
 *   3. else 'user' — the safe default that keeps a row VISIBLE.
 * `record` may be passed in (from loadProvenanceMap) to avoid a re-read.
 */
export function resolveStartedBy({ sessionId, firstUserMessage, record } = {}) {
  const rec = record ?? (sessionId ? readSessionProvenance(sessionId) : null);
  if (rec && STARTED_BY_VALUES.has(rec.startedBy)) return rec.startedBy;
  if (looksAgentDispatched(firstUserMessage)) return 'agent';
  return 'user';
}

/**
 * Should this session FOLD out of the default navigation list?
 *
 * THE ONE FACT THE NAV LIST ACTS ON, declared here so no reader re-derives it
 * (CONVENTIONS / ARCH-010). "Orchard launched this" is not a heuristic: EVERY
 * session Orchard starts — a dashboard session AND a dispatched lane — writes a
 * provenance record at `system:init` / dispatch (`recordSessionProvenance`). So:
 *
 *   1. HAS an Orchard record → the record's `startedBy` decides:
 *        'agent' (dispatch/verify lane) → FOLD; 'user' (a session the user
 *        launched/uses through the dashboard — sdk-ts, but Orchard's) → SHOW.
 *   2. NO record, but the first message is a `Dispatch:` declaration → a lane
 *        that predates provenance → FOLD (the same conservative fallback the
 *        picker's provenance test uses).
 *   3. NO record and NO declaration → Orchard did not launch it. FOLD only when
 *        the CLI declares a PROGRAMMATIC entrypoint (an external `claude -p`, an
 *        SDK script, a test harness — e.g. the ~1038 `sdk-cli` transcripts in
 *        one dir the user reported). Interactive `cli` sessions and legacy
 *        transcripts with no entrypoint field stay VISIBLE.
 *
 * FOLD is presentation-only: the row's transcript and its URL are untouched, so
 * a hidden session still opens on a direct deep link.
 */
export function foldsFromDefaultList({ sessionId, entrypoint, firstUserMessage, record } = {}) {
  const rec = record ?? (sessionId ? readSessionProvenance(sessionId) : null);
  if (rec && STARTED_BY_VALUES.has(rec.startedBy)) return rec.startedBy === 'agent';
  if (looksAgentDispatched(firstUserMessage)) return true;
  return isProgrammaticEntrypoint(entrypoint);
}

/**
 * The codex CLI's interactive terminal UI. `session_meta.payload.originator`
 * equal to this is a HUMAN at a codex prompt; every other non-empty value
 * (`orchard`, `claude-station`, `codex_exec`, `probe`, …) is a non-interactive
 * / agent launch. A missing/blank originator is unknown and NOT treated as an
 * agent (errs toward showing — never hide a row on an absent field).
 */
export const INTERACTIVE_CODEX_ORIGINATOR = 'codex-tui';

/**
 * True when a codex rollout declares a launcher OTHER than the interactive TUI.
 *
 * NOT a `from:me` agent signal (FEAT-211 r11, IV 64b6dcc3). Orchard launches the
 * user's OWN dashboard codex-engine sessions with originator `orchard` /
 * `claude-station` — the SAME values an agent-dispatched codex lane carries — so
 * a non-`codex-tui` originator does NOT imply "agent". Real human session
 * 01a06236 (a registered project, 31 typed turns, originator `orchard`, no record) was
 * dropped from `from:me` when this was used to fold — a contract-(2) break.
 * `laneSessionForAuthorFilter` no longer consults it; agent codex lanes are
 * separated from human dashboard codex sessions by the briefing-opener text (the
 * lane's first turn is a dispatch briefing; the human's is prose). `codex-tui`
 * remains the one unambiguous POSITIVE human marker, used by callers that want it.
 */
export function isAgentCodexOriginator(originator) {
  return (
    typeof originator === 'string' &&
    originator.trim() !== '' &&
    originator !== INTERACTIVE_CODEX_ORIGINATOR
  );
}

/**
 * FEAT-211 (round 10) — the BOUNDED text fallback the charter sanctions for
 * record-less sessions whose declared provenance (record / Dispatch line / codex
 * originator) is silent, yet whose first user message is unmistakably an AGENT
 * briefing: a prompt template no human types verbatim as their opening turn.
 *
 * These are sessions launched by OTHER agents whose transcripts Orchard's finder
 * indexes but which carry no Orchard provenance record — e.g. a sibling project's
 * resume-intel agents (`CANDIDATE FACTS …`), board-tool's JSON re-prompt (`YOUR
 * PREVIOUS ANSWER WAS REJECTED …`) and ticket agents (`CONSEQUENCES OF THE GIVENS
 * …`), independent-verify and failure-prediction runs. Under `from:me` their
 * user-role turns are the agent's own words, never the human's.
 *
 * SAFETY: each pattern is anchored at the start AND distinctive enough that a
 * genuine human first message cannot match it (verified against the real store —
 * the round-6 protected class of record-less human dashboard sessions opens with
 * the Orchard board snapshot or ordinary prose like "green leather bag 5 slots",
 * none of which match here). This list is the acknowledged whack-a-mole the
 * charter accepts as a fallback ONLY; the count of sessions relying on it is
 * reported, and the durable signals (record + codex originator) carry the rest.
 */
const AGENT_BRIEFING_OPENERS = [
  /^YOUR PREVIOUS ANSWER WAS REJECTED\b/,
  /^CONSEQUENCES OF THE GIVENS\b/,
  /^THE CANDIDATE\b/,
  /^CANDIDATE FACTS\b/,
  /^CANDIDATE \(facts only\b/i,
  /^You are an INDEPENDENT VERIFIER\b/i,
  /^You are a dispatched worker\b/i,
  /^FAILURE PREDICTION\b/,
  /^You are reviewing the (production )?plan\b/i,
  /^You are converting ONE ticket\b/i,
  /^You are an? independent\b/i,
  /^You are a PRE-FILTER\b/i,
  /^You are reviewing\b/i,
  /^Rewrite this (explanation so a non-expert|so a busy reader)\b/i,
  // FEAT-211 r11 — agent codex review lanes that reached from:me via their Orchard
  // twin's first turn once the (unsound) originator fold was removed (IV 64b6dcc3,
  // the user's own `from:me finish` leaks). Distinctive dispatch briefings.
  /^You are a fidelity checker\b/i,
  /^You are a maintainer of this product\b/i,
  // r11 IV (20b54c50) flagged a bare /^You are evaluating\b/ as able to match
  // ordinary human prose ("You are evaluating this too slowly…"). A real-store
  // walk (26,588 sessions) showed the only real matches are the LLM-judge template
  // "You are evaluating {two,three} versions of …" — so anchor to that measured
  // distinctive form, dropping the human-prose collision with zero loss of real
  // agent coverage.
  /^You are evaluating (two|three) versions\b/i,
];

export function looksAgentBriefing(firstUserMessage) {
  if (typeof firstUserMessage !== 'string') return false;
  const s = firstUserMessage.trimStart();
  if (!s) return false;
  return AGENT_BRIEFING_OPENERS.some((re) => re.test(s));
}

/**
 * FEAT-211 — should this session contribute NO "me" text under the `from:me`
 * author filter? TRUE for any session an AGENT started, decided from DECLARED
 * provenance first, then the bounded text fallback:
 *
 *   1. an explicit 'agent' RECORD (dispatch/verify lane) — always wins;
 *   2. the legacy `Dispatch:` first-message declaration;
 *   3. a record-less session whose first user message is a known agent-briefing
 *      opener (the bounded fallback; see `looksAgentBriefing`).
 *
 * The codex `originator` is DELIBERATELY NOT a signal here (FEAT-211 r11, IV
 * 64b6dcc3): Orchard launches the user's OWN dashboard codex sessions with
 * originator `orchard` / `claude-station`, the same values an agent codex lane
 * carries, so folding on it dropped a real 31-turn human session (01a06236) from
 * from:me — a contract-(2) break. An agent codex lane is separated from a human
 * dashboard codex session by its briefing opener (the lane's first turn is a
 * dispatch briefing, recorded on its Orchard twin; the human's is prose), caught
 * by the same bounded `looksAgentBriefing` fallback (3).
 *
 * DELIBERATELY NARROWER than `foldsFromDefaultList`: it does NOT fold on a bare
 * programmatic `entrypoint`, because a record-less `sdk-ts` session is just as
 * often a genuine human Orchard dashboard/container session (which DOES type
 * "me" text) as an agent lane — folding those silently drops the human's words
 * (the round-6 regression, independent-verify 9c5f1e06). Declared provenance and
 * the agent-briefing fallback separate the two without that collateral.
 */
export function laneSessionForAuthorFilter({ sessionId, firstUserMessage, record } = {}) {
  const rec = record ?? (sessionId ? readSessionProvenance(sessionId) : null);
  if (rec && STARTED_BY_VALUES.has(rec.startedBy)) return rec.startedBy === 'agent';
  if (looksAgentDispatched(firstUserMessage)) return true;
  if (looksAgentBriefing(firstUserMessage)) return true;
  return false;
}
