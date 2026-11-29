#!/usr/bin/env node
/**
 * branch-precommit-check.mjs — FEAT-191, the pre-commit arm of branch mode (defence in depth;
 * the reference-transaction hook is the authoritative ref guard, this gives a clearer message
 * earlier and refuses board-STATE paths the ref hook cannot see).
 *
 * Invoked BY the installed pre-commit hook, BEFORE the leak gate, by an ABSOLUTE PATH into the
 * MAIN checkout (never worktree-tracked code). No-op unless ORCHARD_AGENT is set. When set, the
 * commit is refused unless HEAD is the ticket branch (or a rebase/cherry-pick on it is in
 * progress), it is NOT the main worktree, and it changes no board-STATE path.
 *
 * Exit 0 = allow (the hook proceeds to the leak gate); non-zero = refuse the commit.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { decideTicketWrite } from './lib/agent-git-policy.mjs';

function realpathOr(p) { try { return fs.realpathSync(p); } catch { return p; } }
function firstLine(p) { try { return fs.readFileSync(p, 'utf8').split('\n')[0].trim() || null; } catch { return null; } }
function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8', timeout: 10000 });
  return (r.status ?? 1) === 0 ? String(r.stdout) : null;
}

function main() {
  if (!process.env.ORCHARD_AGENT) process.exit(0);  // user/host commit: untouched
  const ticket = process.env.ORCHARD_TICKET;
  if (!ticket) {
    process.stderr.write('orchard: ORCHARD_AGENT is set but ORCHARD_TICKET is not — a branch-mode commit with no ticket binding is refused (FEAT-191, fail closed).\n');
    process.exit(1);
  }
  const gitDirOut = git(['rev-parse', '--absolute-git-dir']);
  const gitDir = gitDirOut ? realpathOr(gitDirOut.trim()) : null;
  if (!gitDir) {
    process.stderr.write('orchard: branch-mode pre-commit guard could not resolve the git dir; refusing (FEAT-191, fail closed).\n');
    process.exit(1);
  }
  const commonFile = path.join(gitDir, 'commondir');
  const isLinked = fs.existsSync(commonFile);
  const commonDir = isLinked ? realpathOr(path.resolve(gitDir, firstLine(commonFile) || '.')) : gitDir;
  const topOut = git(['rev-parse', '--show-toplevel']);
  const toplevel = topOut ? realpathOr(topOut.trim()) : gitDir;
  // HEAD symref target (null when detached — e.g. mid-rebase).
  const symOut = git(['symbolic-ref', '--quiet', 'HEAD']);
  const headRef = symOut ? symOut.trim() || null : null;
  const seq = firstLine(path.join(gitDir, 'rebase-merge', 'head-name')) ?? firstLine(path.join(gitDir, 'rebase-apply', 'head-name')) ?? null;
  const diff = git(['diff', '--cached', '--name-only']);
  const changedPaths = diff ? diff.split('\n').map((s) => s.trim()).filter(Boolean) : [];

  const binding = { ticket, worktree: toplevel, gitDir, commonDir, mainWorktree: null };
  const decision = decideTicketWrite({
    session: binding,
    preCommit: true,
    headRef,
    sequencerHeadName: seq,
    isMainWorktree: !isLinked,
    changedPaths,
  });
  if (!decision.allow) {
    process.stderr.write(decision.refusal + '\n');
    process.exit(1);
  }
  process.exit(0);
}

try { main(); } catch (e) {
  process.stderr.write(`orchard: branch-mode pre-commit guard error — refusing (FEAT-191, fail closed): ${e && e.message}\n`);
  process.exit(1);
}
