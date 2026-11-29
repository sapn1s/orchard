#!/usr/bin/env node
/**
 * reference-transaction-check.mjs — FEAT-191, the GIT-LEVEL ref chokepoint for branch mode.
 *
 * Invoked BY the `reference-transaction` git hook installed in a repo's COMMON dir (so it runs
 * for EVERY worktree and catches absolute-path `/usr/bin/git` and GIT_DIR/GIT_WORK_TREE redirection
 * that the Bash/shim layer cannot see). NOT `-c core.hooksPath=`: a hooks-path override means git
 * never runs this hook at all (IV r1 finding 1) — that form is refused at the command layer
 * (scripts/lib/hooks-path-guard.mjs) and detected by the ref ledger. The hook execs THIS
 * file by an ABSOLUTE PATH baked into the installed hook at install time, pointing at the MAIN
 * checkout — never `$(git rev-parse --show-toplevel)/scripts/…`, because a ticket branch could
 * otherwise edit its own guard. This file imports its sibling agent-git-policy.mjs, so the whole
 * decision runs host-owned code.
 *
 * Contract (git reference-transaction hook):
 *   argv[2] = the transaction state: 'prepared' | 'committed' | 'aborted'. We act ONLY in
 *             'prepared' (before the refs move) so a refusal (exit non-zero) ABORTS the update.
 *   stdin   = one line per ref: "<old-value> <new-value> <refname>" (values may be a 40/64-hex
 *             oid, the zero-oid for create/delete, or "ref:<target>" for a symref update).
 *
 * PREVENTION ('prepared'): a no-op unless ORCHARD_AGENT is set, so user and host git are never
 * blocked. When set, the ticket is ORCHARD_TICKET and every updated ref must pass decideTicketWrite's
 * ref allow-list. Fail closed: an inability to resolve the git dirs, or a missing ORCHARD_TICKET, refuses.
 *
 * ACCOUNTING ('committed', FEAT-191 actor=user — the plan's "recorded by the hook as actor=user"):
 * for EVERY transaction (marker or not) the checker classifies the process that ran it from its OS
 * process ancestry (scripts/lib/ref-accounting.mjs classifyRefActor — an agent ancestor is caught
 * even with ORCHARD_AGENT scrubbed from the env) and journals one sealed entry into the HOST-OWNED
 * accounting journal (ORCHARD_REF_ACCOUNTING_DIR, baked into the hook at install). Only a 'user'
 * entry is ever accounted by the ref ledger; agent/host/unknown entries are diagnostics. The
 * committed state's exit status is ignored by git, so accounting can never break the user's git.
 *
 * Determines the git dirs by READING the gitdir layout (no `git` subprocess — the gate must not
 * depend on the shimmed PATH and must not recurse): a linked worktree's gitdir has a `commondir`
 * file; the MAIN worktree's gitdir does not (it IS the common dir), and an agent ref write there
 * is refused for every ref.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordRefTransaction } from './lib/ref-accounting.mjs';

function realpathOr(p) { try { return fs.realpathSync(p); } catch { return p; } }
function firstLine(p) { try { return fs.readFileSync(p, 'utf8').split('\n')[0].trim() || null; } catch { return null; } }

/** The active rebase sequencer's head-name (the branch being rebased), or null. */
function sequencerHeadName(gitDir) {
  return firstLine(path.join(gitDir, 'rebase-merge', 'head-name'))
    ?? firstLine(path.join(gitDir, 'rebase-apply', 'head-name'))
    ?? null;
}

function parseUpdates(stdin) {
  const out = [];
  for (const line of String(stdin).split('\n')) {
    if (!line.trim()) continue;
    // old and new may be "ref:<target>" (symref) or an oid; the refname is the LAST whitespace field.
    const parts = line.split(/\s+/);
    if (parts.length < 3) continue;
    const ref = parts[parts.length - 1];
    const newValue = parts[parts.length - 2];
    const oldValue = parts.slice(0, parts.length - 2).join(' ');
    out.push({ ref, oldValue, newValue });
  }
  return out;
}

/** The git dir of the running transaction (GIT_DIR, else a `git rev-parse` READ), realpath'd, or null. */
function resolveGitDir() {
  const gitDirEnv = process.env.GIT_DIR;
  let gitDir = gitDirEnv ? realpathOr(path.resolve(gitDirEnv)) : null;
  if (!gitDir) {
    const r = spawnSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8', timeout: 10000 });
    if ((r.status ?? 1) === 0 && r.stdout.trim()) gitDir = realpathOr(r.stdout.trim());
  }
  return gitDir;
}
function commonDirOf(gitDir) {
  const commonFile = path.join(gitDir, 'commondir');
  return fs.existsSync(commonFile) ? realpathOr(path.resolve(gitDir, firstLine(commonFile) || '.')) : gitDir;
}

/** 'committed': classify + journal (never blocks; every error is swallowed — the exit status is ignored). */
function account() {
  try {
    const accountingDir = process.env.ORCHARD_REF_ACCOUNTING_DIR;
    if (!accountingDir) return;
    const stdin = fs.readFileSync(0, 'utf8');
    const gitDir = resolveGitDir();
    if (!gitDir) return;
    recordRefTransaction({ stdin, commonDir: commonDirOf(gitDir), accountingDir: path.resolve(accountingDir), cwd: process.cwd() });
  } catch { /* accounting is best-effort: no entry means the ledger ALARMS (fail toward alarm) */ }
}

async function main() {
  const state = process.argv[2];
  if (state === 'committed') { account(); process.exit(0); }
  if (state !== 'prepared') process.exit(0);          // act only before the refs move
  if (!process.env.ORCHARD_AGENT) process.exit(0);    // user/host git: never blocked
  const { decideTicketWrite, ticketBranchRef } = await import('./lib/agent-git-policy.mjs');

  // git does not always export GIT_DIR to a hook in the MAIN worktree (it is discoverable from
  // cwd). resolveGitDir falls back to a `git rev-parse` READ (reads pass the shim; no host consult) so
  // the main worktree is detected and refused with the clear message below, not the generic one.
  const gitDir = resolveGitDir();
  if (!gitDir) {
    process.stderr.write('orchard: reference-transaction guard could not resolve the git dir; refusing (FEAT-191, fail closed).\n');
    process.exit(1);
  }
  const commonFile = path.join(gitDir, 'commondir');
  const isLinked = fs.existsSync(commonFile);
  const commonDir = isLinked ? realpathOr(path.resolve(gitDir, firstLine(commonFile) || '.')) : gitDir;

  const ticket = process.env.ORCHARD_TICKET;
  if (!ticket) {
    process.stderr.write('orchard: ORCHARD_AGENT is set but ORCHARD_TICKET is not — a branch-mode ref write with no ticket binding is refused (FEAT-191, fail closed).\n');
    process.exit(1);
  }

  // An agent git in the MAIN worktree (gitdir == common dir) is refused for EVERY ref.
  if (!isLinked) {
    process.stderr.write([
      `orchard: ref update refused — a branch-mode session (${ticket}) ran git in the MAIN worktree (FEAT-191).`,
      `Agents work only in their own ticket worktree and branch (${ticketBranchRef(ticket)}). Main is the host's.`,
    ].join('\n') + '\n');
    process.exit(1);
  }

  const updates = parseUpdates(fs.readFileSync(0, 'utf8'));
  if (!updates.length) process.exit(0);

  const binding = { ticket, worktree: gitDir, gitDir, commonDir };
  const decision = decideTicketWrite({ session: binding, refUpdates: updates, sequencerHeadName: sequencerHeadName(gitDir) });
  if (!decision.allow) {
    process.stderr.write(decision.refusal + '\n');
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => {
  process.stderr.write(`orchard: reference-transaction guard error — refusing (FEAT-191, fail closed): ${e && e.message}\n`);
  process.exit(1);
});

// Keep the import referenced for tooling; fileURLToPath confirms this is the host-owned copy.
void fileURLToPath;
