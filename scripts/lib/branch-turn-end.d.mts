// Type declarations for scripts/lib/branch-turn-end.mjs (FEAT-191 IV r1 finding 6).
import type { DriftItem, RefLedgerDiff, RefLedgerSnapshot } from './ref-ledger.d.mts';
export function ticketBranchStateDirFrom(env?: Record<string, string | undefined>): string;
export function branchTurnEndRehash(
  binding: { ticket: string; mainWorktree?: string | null } | null | undefined,
  opts?: { env?: Record<string, string | undefined>; log?: (msg: string) => void },
): null | { error: string } | {
  alarm: boolean; diff: RefLedgerDiff | null; snapshot: RefLedgerSnapshot; own: DriftItem[]; foreign: DriftItem[];
  journaled: 'initial-baseline' | 'own-progress' | null; journalPath: string;
};
