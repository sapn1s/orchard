// Type declarations for scripts/lib/ticket-branch-metrics.mjs (FEAT-191 Phase 5 — pilot metrics).
export type TicketBranchEventType =
  | 'create' | 'commit' | 'sync' | 'verify' | 'land-check' | 'land' | 'abandon' | 'refusal' | 'alarm';

export interface TicketBranchEvent {
  type: TicketBranchEventType;
  ticket: string;
  lane?: string | null;
  laneMinutes?: number | null;
  at?: string;
  [k: string]: unknown;
}

export const EVENT_TYPES: readonly TicketBranchEventType[];
export function eventsPath(root?: string): string;
export function emitEvent(eventsFile: string, event?: Partial<TicketBranchEvent> & { type: TicketBranchEventType; ticket: string }): TicketBranchEvent;
export function readEvents(eventsFile: string): TicketBranchEvent[];
export function emitAlarmOnce(
  eventsFile: string,
  args: { ticket: string; lane?: string | null; fingerprint?: string | null; source?: string | null; triage?: boolean | null; laneMinutes?: number | null },
): { emitted: boolean; deduped: boolean; record: TicketBranchEvent };
export function classifyBranchRefusal(refusal: string | null | undefined): string | null;
export function deriveAlarmTicket(diff: { added?: string[]; changed?: string[]; removed?: string[] } | null | undefined): string | null;
export function recordRefusal(
  eventsFile: string,
  args: { ticket: string; lane?: string | null; reason: string; source?: string | null; detail?: string | null },
): TicketBranchEvent;
export function recordBranchRefusal(
  eventsFile: string,
  args: { refusal: string | null | undefined; ticket: string; lane?: string | null; source?: string | null },
): { emitted: boolean; reason: string | null };
export function recordVerifyOverlap(
  eventsFile: string,
  args: {
    mainRepo: string;
    ticket: string;
    lane?: string | null;
    branchTip?: string | null;
    runGit?: (repo: string, gitArgs: string[]) => { status: number; stdout: string; stderr?: string };
    source?: string;
  },
): { record: TicketBranchEvent; overlap: string[] };
export function recordLedgerAlarm(
  eventsFile: string,
  args: {
    diff?: { added?: string[]; changed?: string[]; removed?: string[] } | null;
    snapshot?: { hash?: string } | null;
    fallbackTicket: string;
    lane?: string | null;
    source?: string | null;
    triage?: boolean | null;
  },
): { emitted: boolean; deduped: boolean; record: TicketBranchEvent };
export function computeOverlap(args?: { branchDiff?: string[]; otherBranchDiffs?: string[]; mainDirty?: string[] }): string[];
export function collectVerifyOverlap(args: {
  mainRepo: string;
  ticket: string;
  runGit?: (repo: string, gitArgs: string[]) => { status: number; stdout: string; stderr?: string };
}): { overlap: string[]; branchDiff: string[]; otherBranchDiffs: string[]; mainDirty: string[] };
export function percentile(values: number[], q: number): number | null;
export function median(values: number[]): number | null;
export function computeReport(args?: Record<string, unknown>): Record<string, unknown>;
export function checkPassBar(report: Record<string, unknown>): Record<string, unknown>;
