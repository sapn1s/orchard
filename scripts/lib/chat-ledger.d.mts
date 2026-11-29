// FEAT-218 — types for chat-ledger.mjs (the server's record of messages the user submitted).
export const LEDGER_DIR: string;
export function norm(s: unknown): string;
export function ledgerFile(dataDir: string, session: string): string;

export interface LedgerEntry {
  v: 1;
  session: string;
  uuid: string;
  at: string;
  text: string;
  via: 'composer' | 'queued' | 'resume' | 'seed' | string;
  origin?: 'seed';
  reason?: string;
  quote?: string;
  seeded_at?: string;
}
export function appendChatLedger(dataDir: string, e: { session: string | null | undefined; uuid: string | null | undefined; text: string; via: string; [k: string]: unknown }): LedgerEntry | null;
export function readChatLedger(dataDir: string, session: string): LedgerEntry[];

export const SEEDS: ReadonlyArray<{ session: string; uuid: string; text: string; answer?: string }>;
export function gradedText(entry: unknown): string;
export function seedChatLedger(dataDir: string, session: string, uuid: string, roots?: string[]):
  { ok: true; already?: true; entry?: LedgerEntry } | { ok: false; code: string; message: string };

/** r10: the WHOLE message must be exactly "<ticket> <option letter>" (no "yes", no keywords). */
export function strictAnswer(text: string, ticketId: string, decision: unknown):
  { ok: true; key: string; label: string; rule: string; bare: boolean } | { ok: false; code: string; message: string };

export interface ChatRef {
  session: string;
  uuid: string;
  span: string;
  clause: string;
  /** what the grammar graded (a named seed: its reviewed answer; else = clause) */
  graded: string;
  line: number;
  encoded_dir: string;
  ledger_via: string;
  ledger_at: string;
}
export function checkChatRef(
  q: { ticketId: string; decision: unknown; session: string; uuid: string; span: string; decidedAt?: number | null; projectPath?: string | null },
  o?: { dataDir?: string; roots?: string[] },
): { ok: true; chose: { key: string; label: string }; rule: string; bare: boolean; ref: ChatRef } | { ok: false; code: string; message: string };
