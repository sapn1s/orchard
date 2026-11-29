/**
 * branch-turn-end.mjs — FEAT-191 IV r1 finding 6: THE turn-end ledger processing of a branch-mode lane,
 * extracted from claude-runtime.ts `#rehashBranchLedgerAtTurnEnd` so the production code path is the
 * one the suites drive. The runtime method is a one-line call into `branchTurnEndRehash` with its
 * host-recorded binding; nothing else runs at turn end.
 *
 * Contract: detection NEVER re-baselines over a drift. `turnEndLedgerCheck` (ref-ledger.mjs) journals
 * only the first baseline when none exists (trust on first use) or an OVERLAY of the session's own
 * ticket-branch progress; foreign drift is reported, recorded as a deduped `alarm` metric event, and
 * left in place for the USER-ONLY clear route (index.ts /api/ticket-branch/clear-alarm). Best-effort:
 * a ledger error is logged and swallowed, never thrown into the turn.
 */
import * as path from 'node:path';
import { turnEndLedgerCheck } from './ref-ledger.mjs';
import { eventsPath, recordLedgerAlarm } from './ticket-branch-metrics.mjs';

/** The host <state> dir holding the ticket-branch journal (the SAME resolution index.ts uses). */
export function ticketBranchStateDirFrom(env = process.env) {
  return env.CLAUDE_STATION_TMPDIR
    || path.join(env.XDG_STATE_HOME || path.join(env.HOME || '', '.local', 'state'), 'claude-station', 'scratch');
}

/**
 * Run the turn-end check for `binding` ({ ticket, mainWorktree, … } — the host-recorded branch
 * binding). Returns the turnEndLedgerCheck result plus { journalPath }, or null when there is no
 * binding / main worktree, or { error } when the ledger failed (logged, never thrown).
 */
export function branchTurnEndRehash(binding, { env = process.env, log = (m) => console.warn(m) } = {}) {
  const mainWorktree = binding && binding.mainWorktree;
  if (!binding || !mainWorktree) return null;
  try {
    const state = ticketBranchStateDirFrom(env);
    const journalPath = path.join(state, 'ticket-branch-journal.jsonl');
    const r = turnEndLedgerCheck({ mainWorktree, journalPath, ticket: binding.ticket });
    if (r.alarm) {
      log(`[orchard] FEAT-191: unjournalled ref drift at turn end for ${binding.ticket} (${r.foreign.length} foreign: ${r.foreign.slice(0, 4).map((f) => f.name).join(', ')}${r.foreign.length > 4 ? '…' : ''}); land is blocked until the user clears it`);
      // The turn-end DETECTION site of the `alarm` metric: deduped by the drifted snapshot hash so the
      // board-detection site does not double-emit; the user triages by clearing. Best-effort.
      try { recordLedgerAlarm(eventsPath(state), { diff: r.diff, snapshot: r.snapshot, fallbackTicket: binding.ticket, lane: null, source: 'turn-end-rehash' }); } catch { /* metrics best-effort */ }
    }
    return { ...r, journalPath };
  } catch (err) {
    log(`[orchard] FEAT-191: turn-end ledger re-hash skipped (${err instanceof Error ? err.message : String(err)})`);
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
