import type { BranchBinding, AgentGitPolicy } from './agent-git-policy.d.mts';

export interface GitRunResult { status: number; stdout: string; stderr: string }
export interface GitOpts { git?: string; env?: Record<string, string>; timeout?: number }

export declare function runGit(repo: string, args: string[], opts?: GitOpts): GitRunResult;
export declare function worktreePathFor(ticket: string, scratchRoot?: string): string;
export declare function dockerLockPath(scratchRoot?: string): string;

export declare const UNTRACKED_COPY_LIST: readonly string[];
export declare function copyUntrackedLocalFiles(mainRepo: string, worktree: string, list?: readonly string[]): string[];

export interface ReflinkResult { copied: boolean; reason?: string }
export declare function reflinkNodeModules(mainRepo: string, worktree: string): ReflinkResult;
export declare function needsNpmCi(mainRepo: string, worktree: string): boolean;
export declare function runNpmCi(worktree: string, opts?: { timeout?: number }): { status: number; stderr: string };

export interface CreateWorktreeResult {
  ok: boolean;
  binding?: BranchBinding;
  created?: boolean;
  attached?: boolean;
  refusal?: string;
  fsCheck?: string;
}
export declare function createOrAttachWorktree(input: { mainRepo: string; ticket: string; scratchRoot?: string; git?: string }): CreateWorktreeResult;

export declare function applyBoardRootEnv<T extends Record<string, string>>(env: T, mainWorktree: string | null | undefined): T;
export declare function worktreeLaneEnv(binding: BranchBinding | null, base?: Record<string, string>): Record<string, string>;
export declare function worktreeScratchServerEnv(binding: BranchBinding | null, base?: Record<string, string>): Record<string, string>;

export declare function shouldUseBranchMode(input: { policy?: unknown; provider?: string; isolation?: string; ticket?: string }): boolean;

export interface PreparedLane {
  binding: BranchBinding;
  cwd: string;
  env: Record<string, string>;
  created: boolean;
  attached: boolean;
  reflink: ReflinkResult;
  copied: string[];
  npmCi: { status: number; stderr: string } | null;
}
export declare function prepareBranchModeLane(input: {
  policy?: AgentGitPolicy | unknown;
  provider?: string;
  isolation?: string;
  ticket?: string;
  mainRepo: string;
  scratchRoot?: string;
  git?: string;
  skipNpmCi?: boolean;
}): PreparedLane | { refused: true; refusal: string } | null;

export interface AbandonResult {
  ok: boolean;
  removedWorktree: boolean;
  deletedBranch: boolean;
  stoppedPids: number[];
  journalled: boolean;
  refusal?: string;
}
export declare function abandonTicketBranch(input: { mainRepo: string; ticket: string; scratchRoot?: string; git?: string; journalPath?: string | null }): AbandonResult;

export interface IdleBranch { ref: string; ticket: string; ageHours: number; lastCommit: number }
export declare function idleTicketBranches(input: { mainRepo: string; git?: string; maxIdleDays?: number; now?: number }): IdleBranch[];
