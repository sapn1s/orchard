// Type declarations for scripts/lib/ref-accounting.mjs (FEAT-191 actor=user ref accounting).
export const AGENT_ENV_MARKERS: readonly string[];
export const ACCOUNTING_DIRNAME: string;
export const PANEL_TOKEN_ENV: string;
export function hostDataDir(env?: Record<string, string | undefined>): string;
export function refAccountingDir(env?: Record<string, string | undefined>): string;
export function userJournalPath(dir: string): string;
export function accountingKeyPath(dir: string): string;
export function readAccountingKey(dir: string): Buffer | null;
export function ensureAccountingKey(dir: string): Buffer;
export function sealEntry<T extends Record<string, unknown>>(key: Buffer, entry: T): T & { seal: string };
export function entrySealValid(key: Buffer | null, entry: Record<string, unknown> | null): boolean;
export interface ProcInfo { pid: number; ppid: number; start: string | null; cgroup: string; environ: string[] | null; exe: string | null }
export function procInfo(pid: number, procRoot?: string): ProcInfo | null;
export function mintPanelToken(opts: { accountingDir: string; pid?: number; procRoot?: string }): string | null;
export type RefActor = 'user' | 'agent' | 'host' | 'unknown';
export function classifyRefActor(opts?: { pid?: number; env?: Record<string, string | undefined>; procRoot?: string; accountingDir?: string | null; maxHops?: number }): { actor: RefActor; why: string; chain: Array<{ pid: number; exe: string | null; cgroup: string }> };
export function parseRefUpdates(stdin: string): Array<{ ref: string; oldValue: string; newValue: string }>;
export function buildUserOverlay(opts: { updates: Array<{ ref: string; oldValue: string; newValue: string }>; worktree: string; git?: string }): { refs: Record<string, unknown>; expect: Record<string, unknown>; heads: Record<string, unknown>; accountReflog: string[] };
export function recordRefTransaction(opts: { stdin: string; env?: Record<string, string | undefined>; cwd?: string; commonDir: string; accountingDir: string; procRoot?: string; git?: string; pid?: number }): Record<string, unknown> | null;
export function readUserAccounting(opts?: { repo?: string | null; env?: Record<string, string | undefined>; accountingDir?: string | null; git?: string }): Array<Record<string, unknown>>;
export function mergeLedgerJournal(hostJournal: Array<Record<string, unknown>>, userEntries: Array<Record<string, unknown>>): Array<Record<string, unknown>>;
export function accountingDirBashWriteRefusal(cmd: string, opts?: { ticket?: string | null }): string | null;
