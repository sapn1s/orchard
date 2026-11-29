// Types for turn-state.mjs (plain JS so the session-host broker can import it).
export interface TurnDeclaration {
  type: 'system';
  subtype: 'orchard_turn_state';
  midTurn: boolean;
  since: string | null;
  openedBy: string | null;
  closedBy: string | null;
  cause: string | null;
  inputSeq: number;
  /** BUG-159 r9: inputs written and not yet answered (diagnostic). */
  pendingInputs?: number;
  /** BUG-159 r11: the CLI's last end word ('result' | 'idle' | 'input'), null after progress. */
  lastEnd?: string | null;
}
export interface TurnChange { changed: boolean; closed: boolean; cause: string }
export interface TurnTrackerState {
  midTurn: boolean;
  since: string | null;
  openedBy: string | null;
  closedBy: string | null;
  cliState: string | null;
  /** BUG-159 r10: a CLI turn (system/init) is open. */
  cliTurn: boolean;
  inputSeq: number;
  /** BUG-159 r10: the CLI correlates (it emitted a lifecycle frame / named an input of ours). */
  correlated: boolean;
  /** BUG-159 r10: the time (ms) of the CLI's last end signal, null after foreground progress. */
  restSince: number | null;
  /** BUG-159 r11: what that end signal was. */
  lastEnd: string | null;
  pending: Map<string, { anon: boolean; acked: boolean; progressed: boolean }>;
}
export interface TurnTracker {
  readonly state: TurnTrackerState;
  observe(m: unknown): TurnChange | null;
  noteInput(opts?: { accepted?: boolean; uuid?: string | null }): TurnChange;
  /** BUG-159 r10: the QUIET liveness fallback; call on a timer. */
  tick(): TurnChange | null;
  resetInputSeq(): void;
  declaration(cause?: string | null): TurnDeclaration;
}
export const BACKGROUND_LIFECYCLE_SUBTYPES: Set<string>;
export const TURN_DECLARATION_SUBTYPE: 'orchard_turn_state';
/** BUG-159 r10: the QUIET window (ms). */
export const DEFAULT_QUIET_MS: number;
/** BUG-159 r10: the env every Claude CLI must run with so it declares `idle`. */
/** BUG-159 r11: the owner's shape for an ADOPTED broker that does not declare turn state. */
export const LEGACY_BROKER_TRACKER_OPTS: Readonly<{ requireCorrelation: true }>;
export const CLI_TURN_ENV: Readonly<{ CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' }>;
export function isTurnDeclaration(m: unknown): boolean;
export function isBackgroundLaneFrame(m: Record<string, unknown>): boolean;
export function resultInputIds(m: unknown): Set<string>;
export function isDeclarable(c: TurnChange | null | undefined): boolean;
export function createTurnTracker(
  seed?: { midTurn?: boolean; since?: string | null },
  opts?: { now?: () => number; quietMs?: number; serial?: boolean; requireCorrelation?: boolean },
): TurnTracker;
