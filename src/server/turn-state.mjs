/**
 * BUG-159 — THE one rule for "is the foreground turn open?" (ARCH-010).
 *
 * OWNER, not a shared helper (round 8): per session exactly ONE tracker runs, in
 * the first process that reads the CLI's stdout —
 *   • a survival session: the broker (session-host.mjs). It declares every
 *     decision in-band on the stdout stream it forwards
 *     (`{type:'system', subtype:'orchard_turn_state', …}`, see `declaration()`),
 *     and every reader (the bridge, the survivor-delivery relay) READS that line;
 *   • a session with no broker (survival off, container, codex): the bridge's
 *     frame ingress is the only reader, so the bridge hosts the tracker.
 * Nothing else may decide turn open/close from frames.
 *
 * ROUND 10 — busy is a conjunction of facts the CLI DECLARES, not an inference
 * about which end signal ends which turn.
 *
 * Measured on the real claude CLI 2.1.281 (stream-json, session-state events on,
 * every stdin user line carrying a top-level uuid — the broker and the bridge
 * always stamp one): 117 runs, 309 inputs (ticket log, round 10; fixtures under
 * scripts/fixtures/bug-159/). Every input got `command_lifecycle:queued` when the
 * CLI READ it (309/309) and exactly one terminal state (282 completed, 27
 * cancelled); every input-driven result named its inputs (309/309 — normal
 * turns, /cost /context /compact and unknown slash commands, interrupts
 * (error_during_execution), auth and rate-limit api_error turns). Of 254
 * `idle` frames, ZERO came while an input the CLI had READ was unfinished; 33
 * came while an input the server had WRITTEN was still unread in the pipe. The
 * CLI's schema text: "'idle' fires after heldBackResult flushes and the bg-agent
 * do-while exits — authoritative turn-over signal". So `idle` is authoritative
 * for everything the CLI has acknowledged; the earlier rounds' false-free and
 * stuck windows were all about inputs it had NOT yet acknowledged (or about
 * guessing which result ended which turn).
 *
 *   midTurn = (an input this owner wrote is not yet SETTLED) OR (a CLI turn is open)
 *
 *   An input is SETTLED by:   a result that names it (the CLI's answer);
 *                             a terminal lifecycle that is not 'completed'
 *                             (cancelled / discarded / refused: it will never run);
 *                             the CLI's `idle`, IF the CLI had acknowledged it
 *                             before that idle (any lifecycle frame or a result
 *                             naming it). An UNacknowledged input survives
 *                             idle — it is the server-side in-flight window.
 *   A CLI turn OPENS on `system/init` and CLOSES on a non-stale `result` or
 *   `idle`. (Input-driven turns are already covered by their input; this term
 *   is what makes a woken turn — a lane notification, no input — read busy.)
 *
 *   A result is STALE (dropped, closes nothing) when every input it names was
 *   already settled by a result or an idle — positive proof it answers an
 *   earlier turn. Any other result closes the CLI turn and settles what it names.
 *
 * ROUND 11 — NO INFERENCE ON A CORRELATING CLI. Every stdin write of new code
 * carries a top-level uuid (the chokepoints: claude-runtime.ts userMessage() for
 * the SDK, session-host.mjs deliver()/onClientLine() for the broker), so on the
 * real CLI every input is named back. On a CORRELATING producer (it emitted a
 * lifecycle frame or a result naming any id — or the owner was told so at
 * construction, `requireCorrelation`) an input is settled ONLY by the facts
 * above; progress is never an acknowledgement (in the captures 3 of the 33
 * unread-at-idle inputs had old-turn stream frames after their write) and an
 * id-less result answers no input. An ANONYMOUS input — on ANY producer
 * except `serial`; the one case left in the code is the bridge's gated delivery
 * into an OLDER broker that drops the top-level uuid — is never settled by an
 * inference (progress, idle, an id-less or unknown-id result): it holds busy
 * until QUIET (fail-busy, bounded by the fallback; see below).
 *
 * Producers that do not correlate:
 *   • `serial` (codex — the bridge says so at construction): every result,
 *     ids or not, answers the oldest pending input (one result per send,
 *     including a result-only rejection).
 *   • otherwise, until the CLI shows it correlates (an older CLI, a test fake;
 *     a FRESH real CLI acknowledges our first input before any progress can
 *     exist, since it has no earlier turn): an input counts as acknowledged
 *     once the CLI shows foreground progress AFTER it was written (init,
 *     assistant, user, stream_event, tool_progress), and an id-less result
 *     settles the oldest acknowledged input. Boundary: on such a producer a
 *     late id-less result arriving after the next turn's frames cannot be told
 *     from that turn's own and may settle its input. An owner attached to a
 *     CLI that is already running (an adopted older broker) must not use this:
 *     it passes `requireCorrelation` (LEGACY_BROKER_TRACKER_OPTS).
 *
 * LIVENESS FALLBACK (a CLI that never emits `idle` — a container image without
 * the env, an older CLI, codex — or any input/turn the CLI never declares done):
 * QUIET. When the CLI's last foreground word was an end signal (a non-stale
 * result or an idle) and then NOTHING — no foreground progress frame (init,
 * assistant, user, stream_event, tool_progress, lifecycle queued/started for an
 * input of ours), no new input — for QUIET_MS (90 s: the broker's stale-midTurn drain window,
 * DRAIN_MIDTURN_MS), everything still open is closed (`closedBy:'quiet'`).
 * After an end signal the real CLI starts the next turn within milliseconds, so
 * this never fires on the real contract; it only bounds a CLI that broke it.
 * Mid-turn silence (a long tool call, a person deciding a permission card) is
 * NOT a rest point — the last word there was progress, not an end — so the
 * fallback never shortens a genuinely running turn. Owners call `tick()`.
 * An input written while no CLI turn is open and no rest point is known (an
 * owner that has seen nothing yet) arms one at the write, and (r12) a result
 * that settles nothing while any input is pending and no CLI turn is open is
 * a rest point — a result is stale (no rest point) only on positive proof
 * that every id it names was already answered — so an input the CLI never
 * declares done always reaches QUIET unless a turn is visibly in flight. THE BOUNDARY (b) holds up to: QUIET settles what
 * is still open, so a CLI that leaves a written input unread for the whole
 * window after its last end signal reads free from then on (until its init).
 *
 * NEVER a turn signal: a background lane's frame (`parent_tool_use_id`, lane
 * lifecycle subtypes); `running` (it spans background agents — BUG-187 A17);
 * other system/info types.
 *
 * Pure: no I/O; the clock is injectable (`now`).
 */

/** Lane lifecycle subtypes — background bookkeeping, never foreground activity. */
export const BACKGROUND_LIFECYCLE_SUBTYPES = new Set([
  'background_tasks_changed', 'task_started', 'task_progress', 'task_updated', 'task_notification',
]);
/** Foreground progress frames: they acknowledge earlier inputs (uncorrelated) and end a rest point. */
const PROGRESS_TYPES = new Set(['assistant', 'user', 'stream_event', 'tool_progress']);
/** command_lifecycle states that are NOT terminal. */
const LIFECYCLE_LIVE = new Set(['queued', 'started']);
/** How many settled input ids are remembered to recognise a stale result. */
const SETTLED_CAP = 4096;
/** The liveness fallback window — the same 90 s the broker allows a stale midTurn before a drain commits. */
export const DEFAULT_QUIET_MS = 90_000;
/**
 * BUG-159 r11 — the owner the bridge hosts for an ADOPTED broker that does not
 * declare turn state: the CLI behind it is a real Claude CLI that is already
 * running (so progress from a turn the owner did not see can follow a write),
 * and it correlates every uuid input (333/333 measured) — declare it so.
 */
export const LEGACY_BROKER_TRACKER_OPTS = Object.freeze({ requireCorrelation: true });
/** The env the owner needs every Claude CLI to run with (it is how the CLI declares `idle`). */
export const CLI_TURN_ENV = Object.freeze({ CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' });
/** The in-band declaration's subtype. */
export const TURN_DECLARATION_SUBTYPE = 'orchard_turn_state';

export function isTurnDeclaration(m) {
  return !!m && m.type === 'system' && m.subtype === TURN_DECLARATION_SUBTYPE;
}
export function isBackgroundLaneFrame(m) {
  const isSubagentFrame = typeof m.parent_tool_use_id === 'string' && m.parent_tool_use_id.length > 0;
  return isSubagentFrame || (m.type === 'system' && BACKGROUND_LIFECYCLE_SUBTYPES.has(m.subtype));
}
/** The input ids a `result` says it answered (real CLI: `user_message_uuids` ∪ `user_message_uuid`). */
export function resultInputIds(m) {
  const ids = new Set();
  if (Array.isArray(m?.user_message_uuids)) for (const u of m.user_message_uuids) if (typeof u === 'string' && u) ids.add(u);
  if (typeof m?.user_message_uuid === 'string' && m.user_message_uuid) ids.add(m.user_message_uuid);
  return ids;
}

/**
 * @param {{ midTurn?: boolean, since?: string|null }} [seed] — a known starting
 *   state (the local fallback adopting an older broker seeds from its record). A
 *   seeded turn is NOT at rest: a busy record is no evidence of completion (the
 *   CLI may be in a silent tool call), so it closes on the CLI's next end signal.
 * @param {{ now?: () => number, quietMs?: number, serial?: boolean, requireCorrelation?: boolean }} [opts] — `serial`:
 *   the producer answers inputs strictly in order, one result each (codex).
 *   `requireCorrelation`: the producer is known to correlate from the start
 *   (no progress inference ever — LEGACY_BROKER_TRACKER_OPTS).
 */
export function createTurnTracker(seed = {}, opts = {}) {
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  /** A strictly serial producer (codex): every result answers the oldest input, ids or not. */
  const serial = opts.serial === true;
  const quietMs = Number.isFinite(opts.quietMs) && opts.quietMs > 0 ? opts.quietMs : DEFAULT_QUIET_MS;
  const seeded = seed.midTurn === true;
  const st = {
    midTurn: seeded,
    since: seeded ? (seed.since ?? new Date(now()).toISOString()) : null,
    openedBy: seeded ? 'seed' : null,
    closedBy: null,
    /** The CLI's declared session state (idle | running | requires_action), null until it says. */
    cliState: null,
    /** A CLI turn (system/init) is open — what makes an input-less woken turn busy. */
    cliTurn: seeded,
    /** Inputs this tracker has seen on the current connection (the bridge's ack counter). */
    inputSeq: 0,
    /** Inputs written and not yet settled: id → { anon, acked, progressed }. Insertion order = write order. */
    pending: new Map(),
    /** Settled input ids → how ('result' | 'idle' | 'lifecycle' | 'quiet'), bounded. */
    settled: new Map(),
    /** This CLI correlates (a lifecycle frame, a result naming any id, or declared at construction). */
    correlated: opts.requireCorrelation === true,
    /** When the CLI's last foreground word was an end signal, its time (ms); null after progress. */
    restSince: null,
    /** What that end signal was ('result' | 'idle' | 'input' — an input written at rest), null after progress. */
    lastEnd: null,
    /** Time (ms) of the last input written. */
    lastInputAt: null,
  };
  let anonSeq = 0;
  const settle = (id, how) => {
    st.pending.delete(id);
    if (st.settled.size >= SETTLED_CAP) st.settled.delete(st.settled.keys().next().value);
    st.settled.set(id, how);
  };
  /**
   * Does the CLI's idle cover this input? Only if the CLI acknowledged it before
   * that idle. On a correlating CLI only its own word counts (a lifecycle frame
   * naming it); progress stands in only on a producer that does not correlate.
   * An ANONYMOUS input is never covered on ANY producer (r11): nothing the CLI
   * says can be tied to it, so it holds until QUIET — fail-busy, bounded.
   */
  const ackedForIdle = (e) => (e.anon ? false : st.correlated ? e.acked : (e.acked || e.progressed));
  const compute = () => st.pending.size > 0 || st.cliTurn;
  /** Re-derive midTurn; returns the transition. */
  const settleState = (by) => {
    const was = st.midTurn;
    const is = compute();
    if (is && !was) { st.midTurn = true; st.since = new Date(now()).toISOString(); st.openedBy = by; st.closedBy = null; }
    else if (!is && was) { st.midTurn = false; st.since = null; st.openedBy = null; st.closedBy = by; }
    return { was, is };
  };
  const rest = (how) => { st.restSince = now(); st.lastEnd = how; };
  const progress = () => {
    st.restSince = null;
    st.lastEnd = null;
    for (const e of st.pending.values()) e.progressed = true;
  };

  function onResult(m) {
    const ids = resultInputIds(m);
    let settledAny = false;
    if (ids.size > 0) {
      const known = [...ids].filter((id) => st.pending.has(id));
      // A result that names ids is the CLI correlating, whoever wrote them.
      st.correlated = true;
      // STALE: every id it names was already answered by a result or covered by
      // an idle — it belongs to an earlier turn (a late or duplicate result).
      const answeredBefore = (id) => { const how = st.settled.get(id); return how === 'result' || how === 'idle' || how === 'quiet'; };
      if (known.length === 0 && [...ids].every(answeredBefore)) return { changed: false, closed: false, cause: 'result-stale' };
      for (const id of known) { settle(id, 'result'); settledAny = true; }
      // An id we never wrote (an input before this owner attached, or a CLI-
      // internal command) is remembered as answered, so a duplicate of this
      // result is recognised. It does NOT answer an anonymous input of ours (r11:
      // that was an inference — nothing ties the two).
      const unknown = [...ids].filter((id) => !known.includes(id) && !st.settled.has(id));
      for (const id of unknown) { if (st.settled.size >= SETTLED_CAP) st.settled.delete(st.settled.keys().next().value); st.settled.set(id, 'result'); }
    } else if (serial) {
      // A strictly serial producer (codex: one result per input, including a
      // result-only rejection): an id-less result answers the oldest input.
      const first = st.pending.keys().next();
      if (!first.done) { settle(first.value, 'result'); settledAny = true; }
    } else if (!st.correlated) {
      // Id-less result from a producer that has never correlated: it answers the
      // oldest input the CLI has visibly taken up. On a correlating CLI an id-less
      // result is a woken turn's and answers no input of ours (anonymous included — r11).
      for (const [id, e] of st.pending) {
        if (e.anon || !(e.acked || e.progressed)) continue;
        settle(id, 'result'); settledAny = true; break;
      }
    }
    const turnWasOpen = st.cliTurn;
    if (!settledAny && !turnWasOpen) {
      // r12: STALE ONLY ON POSITIVE PROOF (the every-id-already-answered return
      // above). A result that settles nothing, with no CLI turn open, while ANY
      // input is pending (named or anonymous) cannot be proven stale — it may be
      // that input's own answer (an id-less /cost-style result on a CLI that
      // acknowledged the input but did not name it back: round-11 verify K1).
      // It settles nothing, but it is the CLI's end word: a rest point, so QUIET
      // bounds the input if the CLI then goes silent. Round 11 keyed this on
      // "is the pending input anonymous?" and so pinned a NAMED one busy forever.
      // (b) is kept: no CLI turn is open, so no known turn is in flight, and any
      // later progress or input ends the rest point. Real CLI 2.1.281 never
      // reaches this branch (0 of 340 captured results lack an init before them).
      if (st.pending.size > 0) { rest('result'); return { changed: false, closed: false, cause: 'result-partial' }; }
      // Nothing pending and no turn open: nothing it could answer (a duplicate,
      // or a late result for a turn an idle already closed); midTurn is already false.
      return { changed: false, closed: false, cause: 'result-stale' };
    }
    st.cliTurn = false;
    rest('result');
    const { was, is } = settleState('result');
    if (is) return { changed: false, closed: false, cause: 'result-partial' };
    return { changed: was, closed: true, cause: 'result' };
  }

  function onIdle() {
    st.cliState = 'idle';
    rest('idle');
    // The CLI declares nothing it acknowledged is still running.
    for (const [id, e] of [...st.pending]) if (ackedForIdle(e)) settle(id, 'idle');
    st.cliTurn = false;
    const { was, is } = settleState('idle');
    return was && !is ? { changed: true, closed: true, cause: 'idle' } : null;
  }

  return {
    get state() { return st; },
    /**
     * Feed one CLI stdout frame. Returns null when nothing a reader needs changed,
     * else `{ changed, closed, cause }`. `closed` is set on every result that ends
     * the turn (even with no transition) so its reader can finish that turn
     * exactly once; `cause` 'result-partial' / 'result-stale' tell the reader the
     * result it just saw does NOT end the turn (partial: account it; stale: drop it).
     */
    observe(m) {
      if (!m || typeof m !== 'object' || isTurnDeclaration(m)) return null;
      if (isBackgroundLaneFrame(m)) return null;
      if (m.type === 'command_lifecycle' && typeof m.command_uuid === 'string') {
        // A CLI that emits lifecycle frames at all correlates (the CLI's own
        // internally-enqueued commands emit them too, so this is known before
        // any turn of ours can be confused with another).
        st.correlated = true;
        const e = st.pending.get(m.command_uuid);
        if (!e) return null;
        e.acked = true;
        if (LIFECYCLE_LIVE.has(m.state)) { progress(); return null; }
        if (m.state === 'completed') return null; // its turn ended; the result naming it (or the idle) settles it
        // cancelled / discarded / refused: this input will never run or be answered.
        settle(m.command_uuid, 'lifecycle');
        const { was, is } = settleState('lifecycle');
        return was && !is ? { changed: true, closed: true, cause: 'lifecycle' } : null;
      }
      if (m.type === 'system' && m.subtype === 'session_state_changed' && typeof m.state === 'string') {
        if (m.state === 'idle') return onIdle();
        // running / requires_action: recorded, but neither a turn signal nor
        // progress — `running` spans background agents (A17), and a rest point is
        // ended only by FOREGROUND progress (so a hung `running` cannot pin busy).
        st.cliState = m.state;
        return null;
      }
      if (m.type === 'result') return onResult(m);
      if (m.type === 'system' && m.subtype === 'init') {
        progress();
        st.cliTurn = true;
        const { was, is } = settleState('system/init');
        return !was && is ? { changed: true, closed: false, cause: 'system/init' } : null;
      }
      if (PROGRESS_TYPES.has(m.type)) { progress(); return null; }
      return null;
    },
    /**
     * The owner saw an input reach the CLI's stdin (or a refusal of one). `uuid`
     * is the top-level uuid written on that line (null = anonymous). A uuid
     * already pending or settled is a re-send the CLI de-duplicates by uuid (it
     * emits no lifecycle for it): it adds nothing to wait for.
     */
    noteInput({ accepted = true, uuid = null } = {}) {
      st.inputSeq += 1;
      if (!accepted) return { changed: false, closed: false, cause: 'input-refused' };
      const hasId = typeof uuid === 'string' && uuid.length > 0;
      if (hasId && (st.pending.has(uuid) || st.settled.has(uuid))) return { changed: false, closed: false, cause: 'input-duplicate' };
      const id = hasId ? uuid : `anon-${++anonSeq}`;
      st.pending.set(id, { anon: !hasId, acked: false, progressed: false });
      st.lastInputAt = now();
      // r11: an input written while no CLI turn is open and no rest point is known
      // (an owner that has seen nothing yet — an adopted idle broker) arms one at
      // the write: if the CLI never answers it, QUIET still closes it.
      if (!st.cliTurn && st.restSince == null) rest('input');
      const { was, is } = settleState('input');
      return { changed: !was && is, closed: false, cause: 'input' };
    },
    /**
     * The liveness fallback (see QUIET above). Owners call it on a timer; returns
     * a close like `observe` when it fires, else null.
     */
    tick() {
      if (!st.midTurn || st.restSince == null) return null;
      const t = now();
      const from = Math.max(st.restSince, st.lastInputAt ?? 0);
      if (t - from < quietMs) return null;
      for (const id of [...st.pending.keys()]) settle(id, 'quiet');
      st.cliTurn = false;
      const { was, is } = settleState('quiet');
      return was && !is ? { changed: true, closed: true, cause: 'quiet' } : null;
    },
    /** A fresh connection: its own input counter. */
    resetInputSeq() { st.inputSeq = 0; },
    /** The in-band line a reader consumes. */
    declaration(cause) {
      return {
        type: 'system',
        subtype: TURN_DECLARATION_SUBTYPE,
        midTurn: st.midTurn,
        since: st.since,
        openedBy: st.openedBy,
        closedBy: st.midTurn ? null : st.closedBy,
        cause: cause ?? null,
        inputSeq: st.inputSeq,
        pendingInputs: st.pending.size,
        /** r11: the CLI's last end word before this declaration ('result' | 'idle' | 'input'), null after progress. */
        lastEnd: st.lastEnd,
      };
    },
  };
}

/** A tracker change a reader must be told about (a transition, a close, or a result that does not end the turn). */
export function isDeclarable(c) {
  return !!c && (c.changed || c.closed || c.cause === 'result-partial' || c.cause === 'result-stale');
}
