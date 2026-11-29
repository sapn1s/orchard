// Type declarations for scripts/lib/ref-ledger.mjs (FEAT-191 detection backstop).
export interface WorktreeHead { head: string | null; branch: string | null; detached: boolean; rebasing?: string | null }
export interface RefLedgerSnapshot {
  refs: Record<string, { oid: string | null; symref: string | null }>;
  heads: Record<string, WorktreeHead>;
  reflogTip: string | null;
  mainReflog?: { count: number; newest: string | null };
  readonly reflogEntries?: Array<{ newOid: string; line: string }>;
  readonly unverifiable?: Array<{ worktree: string; reason: string; fix: string }>;
  hash: string;
  at: number;
}
export interface HeadChange { worktree: string; kind: 'added' | 'removed' | 'retargeted' | 'detached' | 'moved-detached'; before: WorktreeHead | null; after: WorktreeHead | null }
export interface RefLedgerDiff {
  added: string[]; removed: string[]; changed: string[];
  heads: HeadChange[];
  reflogNew: Array<{ newOid: string; line: string }>;
  reflogRewritten: boolean;
  reflogMoved: boolean; same: boolean;
}
export interface DriftItem { kind: string; name: string; worktree?: string; newOid?: string }
export function effectiveBaseline(journal: Array<Record<string, unknown>>): { baseline: RefLedgerSnapshot | null; accountedReflog: Set<string>; index: number };
export function classifyLedgerDrift(diff: RefLedgerDiff | null, opts?: { ticket?: string | null }): { own: DriftItem[]; foreign: DriftItem[]; foreignNames: string[] };
export function appendOverlay(journalPath: string, opts: { type: string; ticket?: string | null; refs?: string[]; heads?: string[]; accountReflog?: string[]; snapshot?: RefLedgerSnapshot | null; extra?: Record<string, unknown> }): JournalRecord;
export function turnEndLedgerCheck(opts: { mainWorktree: string; journalPath: string; ticket: string; opts?: { git?: string } }): {
  alarm: boolean; diff: RefLedgerDiff | null; snapshot: RefLedgerSnapshot; own: DriftItem[]; foreign: DriftItem[];
  journaled: 'initial-baseline' | 'own-progress' | null;
};
export interface JournalRecord { at: string; [k: string]: unknown }
export interface MainReflogRow { newOid: string; message: string }

export function refLedgerSnapshot(repo: string, opts?: { git?: string }): RefLedgerSnapshot;
export function diffRefLedger(before: RefLedgerSnapshot | null, after: RefLedgerSnapshot | null, opts?: { accountedReflog?: Set<string> | string[] | null }): RefLedgerDiff;
export function appendJournal(journalPath: string, event: Record<string, unknown>): JournalRecord;
export function readJournal(journalPath: string): JournalRecord[];
export interface AccountingOpts { accountingDir?: string | null; env?: Record<string, string | undefined>; off?: boolean }
export function detectUnjournalledChange(
  repo: string,
  opts?: { journalPath?: string; before?: RefLedgerSnapshot | null; opts?: { git?: string }; accounting?: AccountingOpts },
): { alarm: boolean; diff: RefLedgerDiff | null; snapshot: RefLedgerSnapshot };
export function readLedgerJournal(journalPath: string, opts?: { repo?: string | null; opts?: { git?: string }; accounting?: AccountingOpts }): JournalRecord[];
export function mainReflogEntries(repo: string, opts?: { git?: string }): Array<{ newOid: string; line: string }>;
export function worktreeHeadsWithRebase(repo: string, opts?: { git?: string }): Record<string, WorktreeHead>;
export function readMainReflog(repo: string, opts?: { limit?: number; opts?: { git?: string } }): MainReflogRow[];
export function accountMainReflog(args?: { reflog?: MainReflogRow[]; journal?: Array<Record<string, unknown>>; pilotStart?: string | null }): { escapes: MainReflogRow[]; accounted: number; clean: boolean };
