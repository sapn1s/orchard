// Type declarations for scripts/lib/ticket-land.mjs (FEAT-191) — only what the TS server imports.
export interface ReconcileLandResult {
  reconciled: Array<{ ticket: string; squashSha: string; outcome: string }>;
  alarms: Array<{ ticket: string; squashSha: string; reason: string }>;
  pending: number;
}
export function reconcileLand(opts?: { mainRepo?: string; journalPath?: string; git?: string; journal?: Array<Record<string, unknown>> | null }): ReconcileLandResult;
export function reconcileLandsAtBoot(opts?: {
  projects?: Array<{ id: string; hostPath: string }>;
  journalPath?: string;
  git?: string;
  log?: (msg: string) => void;
}): { results: Array<{ id: string; ok: boolean; reconciled?: ReconcileLandResult['reconciled']; alarms?: ReconcileLandResult['alarms']; error?: string }> };
