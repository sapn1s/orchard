// FEAT-215 r13 — types for the parts of verification-source.mjs a TypeScript reader uses
// (src/server/tickets.ts: the page reads a contract pass the way board:status does).
export interface VerificationEntry {
  provider?: string;
  model?: string;
  run_id?: string;
  verdict?: 'holds' | 'broken' | 'invalid' | string;
  raw_verdict?: string;
  closure?: string;
  contract_hash?: string;
  suspended?: boolean;
  [k: string]: unknown;
}
export interface TicketVerifications {
  source: string;
  entries: VerificationEntry[];
  /** entries with contract passes that do not count now (switch off / stale contract) read as broken */
  counted: VerificationEntry[];
  verified: boolean;
  suspended: number;
  /** the record reads verified, the counted proof does not, because of a suspended contract pass */
  withdrawn: boolean;
}
export const CONTRACT_GATING: boolean;
export function contractGatingOff(env?: Record<string, string | undefined>): boolean;
export function ticketVerifications(boardDir: string, t: { id: string; markdown: string }): TicketVerifications;
export function effectiveWorkState<S extends string | null | undefined>(stored: S, v: { withdrawn?: boolean } | null | undefined): S | 'in_verification';
export function recordReadsVerified(entries: VerificationEntry[]): boolean;
export function isIndependentlyVerified(entries: VerificationEntry[], ctx?: { boardDir?: string | null; id?: string | null; env?: Record<string, string | undefined> }): boolean;
export function countableEntries(entries: VerificationEntry[], ctx?: { boardDir?: string | null; id?: string | null; env?: Record<string, string | undefined> }): VerificationEntry[];
