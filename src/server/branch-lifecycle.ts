/**
 * branch-lifecycle.ts — FEAT-191 Phase 2 (C2). The HOST composition seam that turns a dispatched
 * Claude DIRECT lane on ticket <ID> into a per-ticket worktree lane: it gates on the declared
 * branchMode project setting (default off) + provider claude + direct isolation, lays the worktree
 * down (scripts/lib/ticket-branch.mjs), claims the ticket's single writer slot, records the branch
 * binding in the in-memory store, and returns the cwd/env the runtime must start under.
 *
 * ARCH-010 — this is the ONE place a lane is turned branch-mode. The pure gate + git/fs work live in
 * the .mjs library (host-testable over scratch repos); the LIVE-store writes (setBranchBinding,
 * acquireTicketWriter) live here because only the server process holds that state. claude-runtime
 * already CONSUMES the binding (cwd→worktree, ORCHARD_BOARD_TOOL_ROOT→main, ORCHARD_AGENT/TICKET env),
 * so a caller that invokes prepareBranchLane BEFORE runtime.start and passes the returned binding as
 * RuntimeStartConfig.branchBinding (+ cwd) gets the whole path.
 *
 * WIRING (the remaining live seam, handed to the dispatch path): a Claude direct lane dispatched FOR
 * a ticket calls `prepareBranchLane` before building its RuntimeStartConfig and, when it returns a
 * binding, sets `config.branchBinding = r.binding` and `config.cwd = r.cwd`. The ticket↔lane identity
 * is a dispatch fact (not a generic session-start fact), which is why the call belongs at dispatch
 * and is verified against the running server.
 */
import {
  prepareBranchModeLane, shouldUseBranchMode, abandonTicketBranch,
} from '../../scripts/lib/ticket-branch.mjs';
import type { BranchBinding } from './branch-binding-store.ts';
import {
  setBranchBinding, acquireTicketWriter, releaseTicketWriter, clearBranchBinding,
} from './branch-binding-store.ts';

export interface PrepareBranchLaneInput {
  /** The project's normalized gitWrite policy (settings.gitWrite → normalizeGitWrite). */
  policy: unknown;
  provider: string;
  /** Project isolation: only 'direct' (non-container) lanes get a worktree. */
  isolation: string;
  ticket: string;
  /** The MAIN checkout (project.hostPath). */
  mainRepo: string;
  /** The station session id this lane will run under (so the binding + writer slot key to it). */
  sessionId: string;
  scratchRoot?: string;
  git?: string;
  /** Skip `npm ci` even when the lockfile differs (tests / fast paths). */
  skipNpmCi?: boolean;
}

export type PrepareBranchLaneResult =
  | null // gate off → legacy flow, nothing created
  | { refused: true; refusal: string }
  | { binding: BranchBinding; cwd: string; env: Record<string, string>; created: boolean; attached: boolean };

/**
 * Prepare (or attach) the ticket worktree for a branch-mode Claude direct lane. Returns null when the
 * gate is off (legacy — NOTHING is created), a refusal when a second writer lane is attempted or the
 * worktree cannot be laid down (cross-fs, git error), else the binding + cwd + env the runtime starts
 * under. The ticket's writer slot is claimed BEFORE any git work so a race cannot double-create.
 */
export function prepareBranchLane(input: PrepareBranchLaneInput): PrepareBranchLaneResult {
  const { policy, provider, isolation, ticket, mainRepo, sessionId, scratchRoot, git, skipNpmCi } = input;
  if (!shouldUseBranchMode({ policy, provider, isolation, ticket })) return null;

  // One writer lane per ticket worktree: a second fixer lane on the same ticket is refused.
  if (!acquireTicketWriter(ticket, sessionId)) {
    return { refused: true, refusal: `ticket ${ticket} already has an active writer lane — a second fixer lane is refused (one writer per worktree). Land or abandon the open branch first.` };
  }

  let prep: ReturnType<typeof prepareBranchModeLane>;
  try {
    prep = prepareBranchModeLane({ policy, provider, isolation, ticket, mainRepo, scratchRoot, git, skipNpmCi });
  } catch (err) {
    releaseTicketWriter(ticket, sessionId);
    return { refused: true, refusal: `worktree setup failed for ${ticket}: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!prep) {
    releaseTicketWriter(ticket, sessionId);
    return { refused: true, refusal: `branch-mode gate passed but no worktree was produced for ${ticket}` };
  }
  if ('refused' in prep) {
    releaseTicketWriter(ticket, sessionId);
    return prep;
  }

  // prep is a PreparedLane here. Record the host-owned binding keyed to the session the lane runs under.
  if (!setBranchBinding(sessionId, prep.binding)) {
    releaseTicketWriter(ticket, sessionId);
    return { refused: true, refusal: `could not record the branch binding for ${ticket} (invalid shape)` };
  }
  return { binding: prep.binding, cwd: prep.cwd, env: prep.env, created: prep.created, attached: !!prep.attached };
}

/**
 * Release a branch-mode lane's claim (lane end). Clears the binding and the writer slot so the ticket
 * can be re-opened or abandoned. Does NOT remove the worktree — a lane ending is not a land/abandon.
 */
export function releaseBranchLane(sessionId: string, ticket: string | null | undefined): void {
  clearBranchBinding(sessionId);
  if (ticket) releaseTicketWriter(ticket, sessionId);
}

/**
 * Abandon a ticket branch+worktree from the host: fs/git cleanup + ledger journal (the library), then
 * clear the live binding + writer slot. `sessionId` is the holder, when known.
 */
export function abandonBranchLane(input: { mainRepo: string; ticket: string; scratchRoot?: string; git?: string; journalPath?: string | null; sessionId?: string | null }): ReturnType<typeof abandonTicketBranch> {
  const r = abandonTicketBranch({ mainRepo: input.mainRepo, ticket: input.ticket, scratchRoot: input.scratchRoot, git: input.git, journalPath: input.journalPath ?? null });
  if (input.sessionId) clearBranchBinding(input.sessionId);
  releaseTicketWriter(input.ticket, input.sessionId ?? null);
  return r;
}
