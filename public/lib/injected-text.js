/**
 * FEAT-211 — THE single owner of "which part of a user-role transcript entry is
 * server-injected machinery and which part is text the human actually typed."
 *
 * ARCH-010. Before this module the fact had TWO owners that DISAGREED: the client
 * peeled station briefings and the first-turn board snapshot when rendering
 * (app.js harnessNotice / netBubbleText), but the server's `from:me` search
 * predicate (src/server/search.ts isHumanTypedUserEntry) did NOT — so `from:me`
 * surfaced `[station] While you were away…` notices (140/144 real hits) and the
 * `# Project state (live board snapshot)` head (234/300) as if the human had
 * typed them (independent-verify run 4d3195fc). Both sides now import THIS
 * module, so there is one definition and the two can never drift.
 *
 * Pure strings — no DOM, no node APIs — so the BROWSER (public/app.js) imports it
 * directly and the NODE server (src/server/search.ts) imports it through the
 * sibling `injected-text.d.ts` (the .js is the only copy of the logic; the .d.ts
 * declares signatures only, so it is not a second owner of the fact). A node test
 * exercises it against the REAL ~/.claude/projects store (scripts/verify-feat-211.mjs).
 */

/*
 * BUG-067 — harness-injected user-role lines are NOT the user's words. When a
 * background agent finishes, the "[station] While you were away…" briefing fires
 * (FEAT-057), or a <system-reminder>/<task-notification> is injected, the CLI
 * writes it into the transcript as a role:user entry. These are recognised by
 * their KNOWN sentinels, matched ONLY at position 0 of the left-trimmed text — so
 * a real user message that merely QUOTES a sentinel mid-sentence never matches.
 */
export const HARNESS_SENTINELS = [
  '[SYSTEM NOTIFICATION - NOT USER INPUT]',
  '<task-notification>',
  '<system-reminder>',
  '[station]',
];

/*
 * BUG-168 — the server (#withBriefing, src/server/agent-bridge.ts) PREPENDS a
 * "[station] While you were away…" briefing (and, on the first turn, the board
 * snapshot) to the user's typed prompt; the CLI writes ONE role:user entry with
 * the injected text first and the human's words last. The server terminates the
 * injected prefix with this exact sentinel; readers split on it and keep the
 * REMAINDER as the human's words. Byte-identical on both sides by construction —
 * they import this one constant.
 */
export const BRIEFING_TERMINATOR = '⟦STATION-BRIEFING-END⟧';
/* The known tail line of BOTH briefing kinds, used only to split LEGACY entries
 * written before the terminator existed. */
export const LEGACY_BRIEF_TAIL = '[station] This is a server-recorded fact';
/* The first-turn board snapshot (FEAT-113) head + the `---` rule the server joins
 * it to the user's prompt with — the legacy first-turn boundary. */
export const BOARD_SNAPSHOT_HEAD = '# Project state (live board snapshot)';
export const BOARD_SNAPSHOT_SEP = '\n\n---\n\n';

/*
 * BUG-288 / FEAT-211 — the explicit boundary the server (src/server/agent-bridge.ts
 * #withBriefing) writes between the first-turn board snapshot and the user's typed
 * prompt on a board-ONLY turn (no `[station]` briefing — the snapshot leads with
 * `# Project state`, not a sentinel, so the harness-notice peel never fired and the
 * server search / FEAT-126 net dropped the whole entry, losing the user's FIRST
 * message in 149 sessions). This is the SINGLE owner of the literal: agent-bridge.ts
 * imports it from here (search.ts already imports humanTypedText this way, ARCH-010),
 * so the writer and the readers can never drift. The `[station]`+snapshot turn puts
 * this boundary inside the injected prefix, BEFORE BRIEFING_TERMINATOR, so that path
 * is already peeled by harnessPrefixSplit; this constant only drives the board-only
 * split below. */
export const USER_MESSAGE_BOUNDARY =
  '--- END OF AUTO-INJECTED BACKGROUND CONTEXT (everything above this line was added by the server, not written by the user) ---\n'
  + "The user's own message for this turn follows below. It — and only it — is your request for this turn; everything above is background context.";

/* Slash-command / !bash wrappers + task-notification: a user-role entry starting
 * with one of these is CLI machinery, not typed prose. */
export const MACHINERY_PREFIXES = [
  '<command-name>', '<command-message>', '<command-args>',
  '<local-command-stdout>', '<local-command-stderr>', '<local-command-caveat>',
  '<bash-input>', '<bash-stdout>', '<bash-stderr>',
  '<task-notification>',
];

/*
 * FEAT-120 / FEAT-211 (independent-verify cc6dbfa6 finding 1) — the cross-engine
 * conversation HANDOFF SEED. When a conversation is switched to the other engine,
 * the server writes a NEW session whose first turn is a server-built seed
 * (src/server/session-handoff.ts buildHandoffSeed) that opens with this exact
 * preamble and then embeds the PRIOR dialogue as `USER:`/`ASSISTANT:` lines. The
 * whole entry is server-authored machinery, not text the human typed in THIS
 * session — the embedded `ASSISTANT:` lines were leaking assistant-only words
 * into from:me (real session, promptSource:sdk, non-lane). The human's own words
 * for this session arrive on LATER turns, never inside the seed, so the seed
 * entry carries no from:me prose: recognised by its fixed head (position 0 of the
 * left-trimmed remainder, so a message merely quoting the phrase mid-sentence does
 * not match) and collapsed whole. buildHandoffSeed owns the literal; this is the
 * reader's copy of the same fixed server string (ARCH-010 denylist, contract (3)).
 */
export const HANDOFF_SEED_HEADS = [
  'You are continuing a conversation that previously ran on ', // current buildHandoffSeed preamble
  '# Prior conversation (handoff',                             // legacy seed wrapper heading (older format still in the real store)
];

/** A command-wrapper entry that the transcript renders as a caption, not a bubble. */
export const CMD_WRAPPER = /^\s*<(command-name|command-message|command-args|local-command-stdout|local-command-stderr)>/;
/** The literal interrupt marker the CLI writes for a user stop / shutdown-cut turn. */
export const INTERRUPT_MARKER_RX = /^\s*\[Request interrupted by user( for tool use)?\]\s*$/;

/**
 * LEGACY split: entries written before BRIEFING_TERMINATOR existed carry no
 * boundary marker, so recover the user's words heuristically from the KNOWN
 * briefing shape. Returns { prefix, body } when the boundary is found CONFIDENTLY,
 * or null to fall back to collapsing the whole entry (never guess a boundary and
 * risk rendering briefing text as the user's words). `t` is left-trimmed.
 */
export function legacyBriefingSplit(t) {
  const tailStart = t.lastIndexOf(LEGACY_BRIEF_TAIL);
  if (tailStart < 0) return null; // not a [station] briefing (e.g. a bare notification) → collapse whole
  const nl = t.indexOf('\n', tailStart);
  const afterTail = nl < 0 ? t.length : nl; // through the end of the tail line
  const rest = t.slice(afterTail).replace(/^\s+/, '');
  if (!rest) return { prefix: t.slice(0, afterTail), body: '' }; // pure briefing, no user words
  if (rest.startsWith(BOARD_SNAPSHOT_HEAD)) {
    // First-turn: a board snapshot sits between the briefing and the user's words,
    // joined by the `---` rule. The board snapshot itself contains no `---`, so the
    // FIRST separator after the snapshot head is the true boundary.
    const sepInRest = rest.indexOf(BOARD_SNAPSHOT_SEP);
    if (sepInRest < 0) return null; // board snapshot but no separator → can't split confidently
    const body = rest.slice(sepInRest + BOARD_SNAPSHOT_SEP.length).replace(/^\s+/, '');
    if (!body) return null; // separator but nothing after it → don't guess
    // Prefix = everything before the user's words (briefing tail + board snapshot).
    const boundary = t.length - (rest.length - sepInRest);
    return { prefix: t.slice(0, boundary).replace(/\s+$/, ''), body };
  }
  // Follow-up turn: the user's words follow the briefing tail directly.
  return { prefix: t.slice(0, afterTail), body: rest };
}

/**
 * Split a harness notice into its injected prefix and the human's own words.
 * Returns { injected, body } for a recognised notice (body is '' for a pure
 * briefing with no user prompt), or null when the text is a real message that
 * does not begin with a sentinel.
 */
export function harnessPrefixSplit(text) {
  if (typeof text !== 'string') return null;
  const t = text.replace(/^\s+/, '');
  if (!HARNESS_SENTINELS.some((s) => t.startsWith(s))) return null;
  // New format: the injected prefix is terminated by an explicit sentinel; peel it.
  const term = t.indexOf(BRIEFING_TERMINATOR);
  if (term >= 0) {
    const injected = t.slice(0, term).replace(/\s+$/, '');
    const body = t.slice(term + BRIEFING_TERMINATOR.length).replace(/^\s+/, '');
    return { injected, body };
  }
  // Legacy entry (pre-terminator): recover the user's words heuristically, or
  // collapse the whole entry when the boundary is not confidently found.
  const split = legacyBriefingSplit(t);
  if (split) return { injected: split.prefix, body: split.body };
  return { injected: text, body: '' };
}

/** True when the entry's (left-trimmed) text is the auto-injected board snapshot. */
export function isBoardSnapshot(text) {
  return typeof text === 'string' && text.replace(/^\s+/, '').startsWith(BOARD_SNAPSHOT_HEAD);
}

/**
 * BUG-288 / FEAT-211 — split a first-turn BOARD-SNAPSHOT-ONLY entry (no `[station]`
 * briefing) into its injected head and the user's typed prompt. The server glues the
 * snapshot above the prompt with either the explicit USER_MESSAGE_BOUNDARY (current)
 * or, for legacy entries written before that boundary existed, the bare
 * BOARD_SNAPSHOT_SEP (`\n\n---\n\n`). The snapshot body itself contains NEITHER marker
 * (measured across the real store: every board-only entry with a prompt has exactly
 * one leading marker), so the FIRST occurrence is the true boundary. Returns
 * { head, body } with body = the human's words ('' when the snapshot stands alone
 * with no prompt), or null when `text` is not a board snapshot.
 */
export function boardSnapshotSplit(text) {
  if (!isBoardSnapshot(text)) return null;
  const t = text.replace(/^\s+/, '');
  for (const marker of [USER_MESSAGE_BOUNDARY, BOARD_SNAPSHOT_SEP]) {
    const i = t.indexOf(marker);
    if (i >= 0) {
      const head = t.slice(0, i).replace(/\s+$/, '');
      const body = t.slice(i + marker.length).replace(/^\s+/, '').replace(/\s+$/, '');
      return { head, body };
    }
  }
  return { head: t, body: '' }; // pure snapshot, no boundary → no user words
}

/*
 * FEAT-072 / FEAT-211 — the outbox (src/server/outbox.ts composeOutboxPrompt)
 * PREPENDS a bracketed framing line to a message the user queued while a turn was
 * running: `[Queued 2m03s ago, composed while the previous response was still being
 * written … ref <id>]` (and the `[msg 1/2 · queued … · ref <id>]` multi-send
 * form). The framing is server text, NOT the user's words — the renderer shows it
 * as a dim caption. The matcher below (QUEUED_META_RX) is byte-identical to what
 * the client used, so `from:me` peels exactly what the renderer peels.
 */
export const QUEUED_META_RX = /composed while the previous response|queued\b[^\]]*\bago\b/i;

/*
 * FEAT-211 (independent-verify 08bf74ea / BROKEN run) — composeOutboxPrompt emits
 * MORE caption verbs than the queued one: `[Held <n>s until the session could take
 * it. ref q…]` (origin 'direct'), `[Force-sent <n>s after being queued — in-flight
 * work was interrupted… ref q…]` (forced), and the `[msg k/n · … · ref q…]`
 * multi-message form. A verb regex misses the ones without "composed"/"queued…ago"
 * and re-breaks on the next wording. But the single owner (src/server/outbox.ts)
 * ends EVERY caption with the row id `ref q<hex>` — minted as `q` + randomBytes(8)
 * (outbox.ts ~:786/:993). That ONE structural trailer identifies the whole family,
 * now and for any future verb, so from:me never re-breaks on a new phrase.
 */
export const OUTBOX_REF = /\bref q[0-9a-f]{8,}\s*$/i;

/*
 * LEGACY captions (independent-verify 72cf49f3 / BROKEN run) pre-date the `ref q<hex>`
 * trailer — e.g. `[Force-sent 17s after being queued — in-flight work was interrupted
 * to deliver this immediately.]` (dates in 2026-08/09, real non-lane sessions). It has
 * neither a ref trailer NOR "composed/queued…ago", so the structural+queued matchers
 * both miss it. composeOutboxPrompt emits exactly THREE fixed verb phrases, byte-stable
 * server strings; enumerating all three closes the whole family (legacy no-ref, modern
 * ref, and any future verb — which will carry the ref trailer). */
export const OUTBOX_VERB_RX = /composed while the previous response|until the session could take it|in-flight work was interrupted to deliver this immediately/i;

/** True when a bracket's INNER text is an outbox caption: the structural `ref q<hex>`
 *  trailer (every current caption), OR one of the three fixed server verb phrases
 *  (covers legacy pre-ref captions the client still renders, FEAT-072), OR the broader
 *  queued-metadata verb. Each is a superset guard, so no previously-matched caption
 *  stops matching. */
function isOutboxCaption(inner) {
  return typeof inner === 'string' &&
    (OUTBOX_REF.test(inner) || OUTBOX_VERB_RX.test(inner) || QUEUED_META_RX.test(inner));
}

/**
 * Split a LEADING queued-outbox framing off a user entry. Returns { caption, body }
 * when the entry opens with a recognised outbox-caption bracket, else null. `body`
 * is the remainder after the bracket (empty if the entry is pure framing). Used by
 * the client to lift the first caption into a dim caption above the bubble.
 */
export function queuedFramingSplit(text) {
  if (typeof text !== 'string') return null;
  const m = /^\s*\[([^\]]{1,400})\]/.exec(text);
  if (!m) return null;
  if (!isOutboxCaption(m[1])) return null;
  const body = text.slice(m[0].length).replace(/^\s+/, '');
  return { caption: m[1].trim(), body };
}

/**
 * Remove EVERY standalone outbox-caption line from an entry's text and return the
 * human's remaining words. composeOutboxPrompt always writes each caption on its
 * own line (head + '\n' + text; rows joined by '\n\n'), so a caption at ANY
 * position — leading, after a `[station]…⟦STATION-BRIEFING-END⟧` briefing, or
 * BETWEEN the bodies of a multi-message batch — is a full line of shape
 * `[ … ref q<hex>]`. Returns '' when nothing but captions (and whitespace) remain.
 */
export function stripOutboxCaptionLines(text) {
  if (typeof text !== 'string') return text;
  const kept = text.split('\n').filter((ln) => {
    const m = /^[ \t]*\[([^\]\n]*)\][ \t]*$/.exec(ln);
    return !(m && isOutboxCaption(m[1]));
  });
  return kept.join('\n').replace(/^\s+/, '').replace(/\s+$/, '');
}

/**
 * THE `from:me` predicate. Given a user-role entry's raw prose, return the text
 * the HUMAN actually typed, or null when the entry carries no human prose —
 * because it is a command/bash wrapper, an interrupt marker, a station/system
 * briefing or notification (whole, or the injected prefix of a mixed entry), or
 * the auto-injected board snapshot. Operates on TEXT only; structural flags
 * (isCompactSummary, promptSource) are the caller's to check first.
 */
export function humanTypedText(raw) {
  if (typeof raw !== 'string') return null;
  const t = raw.replace(/^\s+/, '');
  if (!t) return null;                                         // empty / whitespace
  if (CMD_WRAPPER.test(raw)) return null;                      // slash-command caption
  if (INTERRUPT_MARKER_RX.test(raw)) return null;              // interrupt marker
  if (MACHINERY_PREFIXES.some((pre) => t.startsWith(pre))) return null; // command / bash / task-notification
  if (/^\[Request interrupted\b/.test(t)) return null;         // interrupt marker (loose variants)
  let body = raw;
  const split = harnessPrefixSplit(raw);
  if (split) {
    if (!split.body) return null;                              // pure briefing/notification — no user words
    body = split.body;
  }
  // Peel a LEADING outbox caption (queued / held / force-sent) — whether the
  // human's words follow on the same line or the next — then strip any further
  // caption lines (the 2nd/3rd message of a multi-send batch sit BETWEEN bodies).
  // Runs after the harness peel so a caption injected AFTER a [station] briefing
  // (⟦STATION-BRIEFING-END⟧ then the outbox head) is reached too.
  const queued = queuedFramingSplit(body);
  if (queued) body = queued.body;
  body = stripOutboxCaptionLines(body);
  if (!body) return null;                                      // pure framing / captions — no user words
  // Peel the auto-injected first-turn board snapshot and keep the user's typed tail.
  // A first turn can carry the snapshot MORE THAN ONCE (a resumed/stacked launch, or a
  // snapshot after a briefing — independent-verify cc6dbfa6: 2 real sessions), so loop
  // until the remainder is no longer a snapshot; a pure snapshot (no prompt) → no words.
  while (isBoardSnapshot(body)) {
    const snap = boardSnapshotSplit(body);
    if (!snap || !snap.body) return null;
    body = snap.body;
  }
  // FEAT-120 cross-engine handoff seed — a whole server-built first-turn entry
  // (prior dialogue embedded as USER:/ASSISTANT: lines); collapse it so the
  // embedded assistant text never surfaces as from:me. Checked after the peels
  // above so a seed glued below a first-turn board snapshot is reached too.
  const bodyTrimmed = body.replace(/^\s+/, '');
  if (HANDOFF_SEED_HEADS.some((h) => bodyTrimmed.startsWith(h))) return null;
  return body;
}
