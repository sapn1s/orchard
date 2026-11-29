/* ────────────────────────────────────────────────────────────────────────────
 * leak-source.mjs — BUG-268 r4. THE SINGLE source of the commit-scope fingerprint
 * INPUT, shared by the host gate (scripts/leak-gate.mjs's scan) and the container
 * client (scripts/lib/git-shim.mjs's `orchard-leak-check`).
 *
 * The property that broke twice in r3 ("the client-drafted waiver is byte-identical
 * to what the host gate accepts") rested on TWO implementations of "read the scanned
 * blob and split it into lines" kept in sync — one in leak-gate.mjs, one in
 * git-shim.mjs. Two copies drift: the next divergence (CRLF, non-UTF-8 bytes, a
 * git-quoted / space / unicode path, a linked worktree, the helper run from a
 * subdirectory) is predictable. This module makes the agreement STRUCTURAL instead
 * of coincidental: both sides turn the SAME declared identity {path, source, lineNo}
 * into the exact line through `commitScopeLine`, then hash it with the shared
 * `credentialFingerprint`. There is now ONE reader and ONE line-split.
 *
 * Why the client re-derives at all (ARCH-010 nuance): the host MUST NOT return the
 * fingerprint or the line bytes (BUG-268 r3 option b — a cross-project caller holding
 * the shared shim secret would get an offline guess-verification oracle for a
 * low-entropy secret on a flagged line). So the owner (host) declares only the
 * IDENTITY — {path, source, lineNo} — and the client reads the line from its OWN
 * repo bytes through this SAME code. A caller lacking the bytes cannot forge the
 * fingerprint, so the oracle stays closed; a caller that holds them reproduces the
 * host's input byte-for-byte because the reader is literally the same function.
 * ──────────────────────────────────────────────────────────────────────────── */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { credentialFingerprint } from './leak-tokens.mjs';

const MAX_BUFFER = 64 * 1024 * 1024;

/**
 * The exact bytes a COMMIT-SCOPE pass scanned for `relPath` (repo-root relative):
 *   source === 'staged'   → the INDEX blob (`git show :<relPath>`), never the
 *                           worktree copy — immune to any index≠worktree divergence.
 *   source === 'worktree' → the working-tree file.
 * Repo-root anchoring (cwd=repoRoot for the `:path` pathspec; join() for the file)
 * is what makes a caller in a SUBDIRECTORY or a LINKED WORKTREE read the same path
 * the host enumerated from the repo root. `gitBin` is the git binary to invoke —
 * bare 'git' on the host; the resolved REAL git on the client, so its own shim never
 * recurses. Throws on an unreadable blob/file so every caller can fail closed.
 */
export function readCommitScopeBlob(repoRoot, relPath, source, { gitBin = 'git' } = {}) {
  if (source === 'worktree') return fs.readFileSync(path.join(repoRoot, relPath));
  // 'staged' (and the default): read straight from the index.
  // BUG-272 r7 — git's own stderr is CAPTURED (it lands in the thrown error, which every caller
  // reports through its bounded ABORT line), never inherited: an inherited `fatal: … <multi-KB
  // path>` bypassed the gate's bounded refusal and reached the host cap unclipped.
  return execFileSync(gitBin, ['show', `:${relPath}`], { cwd: repoRoot, encoding: 'buffer', maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * The SINGLE line-split the scan and the client both use: decode UTF-8, split on LF.
 * A trailing CR (CRLF file) or trailing whitespace is left on the line here and
 * normalised identically on BOTH sides later by credentialFingerprint, so it can
 * never be a source of drift. Non-UTF-8 bytes decode to the same replacement run on
 * both sides because it is the same decode. A hit line number (`lineNo`) indexes
 * straight into this array.
 */
export function scanLinesOf(buf) {
  return buf.toString('utf8').split('\n');
}

/**
 * The commit-scope line at `lineNo` (1-based) for the declared identity, or null if
 * it cannot be read or the line no longer exists. When `source` is omitted (a
 * defensive fallback for an older host that did not tag it) the staged blob is tried
 * first, then the worktree. THE one function the client calls to reproduce the host's
 * fingerprint input.
 */
export function commitScopeLine(repoRoot, { path: relPath, source, lineNo }, { gitBin = 'git' } = {}) {
  if (!relPath || !Number.isInteger(lineNo) || lineNo < 1) return null;
  const order = source === 'worktree' ? ['worktree'] : source === 'staged' ? ['staged'] : ['staged', 'worktree'];
  for (const src of order) {
    let buf;
    try { buf = readCommitScopeBlob(repoRoot, relPath, src, { gitBin }); } catch { continue; }
    const line = scanLinesOf(buf)[lineNo - 1];
    if (line !== undefined) return line;
  }
  return null;
}

/**
 * The `sha256:<hex>` fingerprint of the commit-scope line, computed with the SAME
 * `credentialFingerprint` the host gate and `--draft-waivers` use — so a client draft
 * built from this is byte-identical to what the host would print and what the commit
 * hook accepts. null when the line cannot be read or hashed locally (the client then
 * emits an honest per-hit note, NEVER a wrong draft).
 */
export function commitScopeFingerprint(repoRoot, identity, opts = {}) {
  const line = commitScopeLine(repoRoot, identity, opts);
  return line === null ? null : credentialFingerprint(identity.path, line);
}
