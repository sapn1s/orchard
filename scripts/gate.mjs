#!/usr/bin/env node
/**
 * gate.mjs — THE sanctioned pre-commit safety gate (BUG-102).
 *
 *   npm run gate
 *
 * Runs the deterministic, fail-closed pre-commit gates a worker must pass
 * before committing — the same mechanical pre-steps the FEAT-050 gatekeeper
 * runs independently: the private-token leak-gate, then `typecheck` (if the
 * repo declares one). It prints its OWN short, human-readable, one-line-per-gate
 * summary and exits with the TRUE aggregate status (0 = all PASS, 1 = any FAIL).
 *
 * Why this exists (BUG-102): a shell pipeline's exit status is the LAST
 * command's, so `node scripts/leak-gate.mjs 2>&1 | tail -1` ALWAYS exits 0 —
 * even on FAIL — and any `gate && git commit` guard proceeds on a leak. That
 * happened live, twice, in one session. The fix is to make the READABLE
 * invocation and the CORRECT-EXIT invocation the SAME invocation: this wrapper
 * is already short (nobody needs to pipe it for readability) and it consumes
 * each gate's exit STATUS via spawnSync().status — never a shell pipe — so
 * status can never be masked here by construction.
 *
 * Read the exit code directly. Do NOT pipe this into tail/head/grep. If you
 * truly must pipe for some reason, use `${PIPESTATUS[0]}` or `set -o pipefail`
 * (both verified to propagate this gate's failure — see BUG-102 worker log),
 * but the whole point is that you never need to.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
// Resolve the sub-gates as SIBLINGS of this file (FEAT-106), not as ROOT/scripts.
// Identical in Orchard's own tree (HERE === <orchard>/scripts) and correct under
// a flat `.orchard/` layout where gate.mjs, leak-gate.mjs and check-nul.mjs are
// all direct children of `.orchard/`. repoRoot() below still shells `git
// rev-parse` with cwd: ROOT, which resolves at any nesting.
const LEAK_GATE = path.join(HERE, 'leak-gate.mjs');
const CHECK_NUL = path.join(HERE, 'check-nul.mjs');
const CHECK_UNICODE_SEPS = path.join(HERE, 'check-unicode-separators.mjs');
// FEAT-172 — optional sibling: a repo that ships it (Orchard) gets the
// operator-privacy regression guard; one that does not (an onboarded target
// without it) simply skips it. Run only when the sibling file is present.
const PROMPT_PRIVACY = path.join(HERE, 'check-prompt-privacy.mjs');

/** Repo root (so the gate scans the right tree even when invoked from a subdir). */
function repoRoot() {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: ROOT, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : ROOT;
}
const REPO = repoRoot();

// BUG-268 (P3) — is this the onboarded, repo-LOCAL copy (`.orchard/gate.mjs`) or
// Orchard's own authoritative gate (`<orchard>/scripts/gate.mjs`)? The onboarded
// copy has NO private token list and does not know which project this repo is, so
// its leak-gate can NEVER agree with the host gate — a bare local PASS is exactly
// the false "all clear" that let a container agent ship a guessed fix (BUG-268).
// When this is a preflight we DEFER to the host's authoritative leak-check if the
// Orchard session shim is reachable, and otherwise say LOUDLY that the local scan
// is not authoritative — never a bare PASS. Orchard's own checkout (basename
// `scripts`) is authoritative and is untouched.
const IS_PREFLIGHT = path.basename(HERE) === '.orchard';

/**
 * BUG-268 (P3) — ask the HOST's authoritative, read-only leak-check
 * (/api/git-shim/leak-check) for this repo's commit verdict. The session shim's
 * host coordinates (URL, project grant key, host secret) are read from the baked
 * `git` shim this session already carries (ORCHARD_GIT_SHIM_DIR); the endpoint
 * resolves the repo from that grant key alone and returns a labels-only verdict,
 * so the private token list never leaves the host. Any failure → not reachable.
 */
async function hostLeakCheck() {
  const shimDir = process.env.ORCHARD_GIT_SHIM_DIR;
  if (!shimDir) return { reachable: false, reason: 'no Orchard session shim on PATH (ORCHARD_GIT_SHIM_DIR unset) — not running under a launched session' };
  let coords = null;
  try {
    const src = fs.readFileSync(path.join(shimDir, 'git'), 'utf8');
    const m = src.match(/runGitShim\(process\.argv\.slice\(2\),\s*(\{[\s\S]*?\})\)\)/);
    coords = m ? JSON.parse(m[1]) : null;
  } catch { coords = null; }
  if (!coords || !coords.hostUrl || !coords.grantKey || !coords.shimAuth) return { reachable: false, reason: 'could not read the session shim host coordinates' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`${String(coords.hostUrl).replace(/\/+$/, '')}/api/git-shim/leak-check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grantKey: coords.grantKey, shimAuth: coords.shimAuth, ...(coords.shimBootId ? { shimBootId: coords.shimBootId } : {}) }),
      signal: controller.signal,
    });
    if (!res || res.status !== 200) return { reachable: false, reason: `host returned HTTP ${res && res.status}` };
    return { reachable: true, body: await res.json() };
  } catch (e) {
    return { reachable: false, reason: `host unreachable (${e && e.message})` };
  } finally {
    clearTimeout(timer);
  }
}

const results = [];

/* 1. leak-gate — REPO mode (no path arg), --summary so a FAIL is readable here
 *    without anyone piping it. Its exit STATUS is the source of truth. */
{
  const r = spawnSync(process.execPath, [LEAK_GATE, '--summary'], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  const localOk = r.status === 0;
  const localOut = ((localOk ? r.stdout : (r.stderr + r.stdout)) || '').trim();
  if (!IS_PREFLIGHT) {
    // Orchard's own authoritative gate — unchanged (BUG-102).
    results.push({ name: 'leak-gate', ok: localOk, detail: localOut });
  } else {
    // BUG-268 (P3) — a repo-local preflight. Defer to the host when reachable;
    // otherwise declare NOT AUTHORITATIVE. Never a bare local PASS.
    const host = await hostLeakCheck();
    if (host.reachable && host.body && (host.body.verdict === 'pass' || host.body.verdict === 'fail')) {
      const ok = host.body.verdict === 'pass';
      const n = host.body.counts?.hits ?? (host.body.hits?.length ?? 0);
      const lines = [`host leak-check (AUTHORITATIVE — the real gate a commit runs) verdict: ${host.body.verdict.toUpperCase()} — ${n} hit(s).`];
      for (const h of (host.body.hits ?? [])) lines.push(`  ${h.at} [${h.token}]`);
      if (!ok) lines.push('Fix each hit above; re-run this gate (or POST /api/git-shim/leak-check) to confirm. The commit stays refused until the host gate passes.');
      results.push({ name: 'leak-gate (host, authoritative)', ok, detail: lines.join('\n'), preflight: true });
    } else {
      // Host not reached — the LOCAL scan is a hint, never an authoritative PASS.
      const detail = [
        'NOT AUTHORITATIVE — this is a repo-LOCAL preflight copy with no private token list and no',
        'knowledge of which project this repo is. The real leak gate (and the private token list) run',
        'HOST-SIDE on commit; a container agent can get the authoritative verdict on demand via',
        'POST /api/git-shim/leak-check. A local "no hits" here does NOT mean a commit will pass.',
        `host leak-check not reached: ${host.reason}`,
        localOk ? 'local preflight: no LOCAL hits (not a pass — see above).' : 'local preflight: FAIL (a real local hit — definitely fix it).',
        localOut,
      ].filter(Boolean).join('\n');
      // ok mirrors the local scan so a genuine local hit still fails the gate, but
      // the detail (always printed for a preflight) makes the non-authority loud.
      results.push({ name: 'leak-gate (LOCAL PREFLIGHT — NOT authoritative)', ok: localOk, detail, preflight: true });
    }
  }
}

/* 2. check-nul — a raw NUL byte in a tracked TEXT file makes the Bash `grep` shim
 *    (ugrep -I) skip it SILENTLY (empty result == "no matches"), a confident false
 *    negative that cost a real investigation (BUG-103). Its exit STATUS is truth. */
{
  const r = spawnSync(process.execPath, [CHECK_NUL], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  const ok = r.status === 0;
  const out = ((r.stdout || '') + (ok ? '' : (r.stderr || ''))).trim();
  results.push({ name: 'check-nul', ok, detail: out });
}

/* 2a. check-unicode-separators (BUG-260) — a raw U+2028/U+2029 pasted into a
 *    regex literal is a syntax error that crashes every static importer
 *    unconditionally, invisibly, before any try/catch can run. Its exit
 *    STATUS is truth. */
{
  const r = spawnSync(process.execPath, [CHECK_UNICODE_SEPS], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  const ok = r.status === 0;
  const out = ((r.stdout || '') + (ok ? '' : (r.stderr || ''))).trim();
  results.push({ name: 'check-unicode-separators', ok, detail: out });
}

/* 2b. prompt-privacy (FEAT-172) — OPTIONAL. Guards against an operator-specific
 *     fact (capacity/subscription, OS setup) leaking back into the published,
 *     injected docs, or the gitignored operator overlay being committed. Only
 *     runs where the sibling script ships; absent → skipped, not failed. */
if (fs.existsSync(PROMPT_PRIVACY)) {
  const r = spawnSync(process.execPath, [PROMPT_PRIVACY], {
    cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  const ok = r.status === 0;
  const out = ((r.stdout || '') + (ok ? '' : (r.stderr || ''))).trim();
  results.push({ name: 'prompt-privacy', ok, detail: out });
}

/* ARCH-023 — the pre-push leak-gate hook must be in force wherever this repo can push. It is
 * the only scan of exactly what a push publishes, and a deleted hook would otherwise be silent
 * (the user's own `git push` would just run unscanned). Checked only in a layout that ships the
 * installer (Orchard's own checkout), and only when the repo has a remote to push to. */
{
  const INSTALLER = path.join(HERE, 'install-hooks.mjs');
  const remotes = spawnSync('git', ['remote'], { cwd: REPO, encoding: 'utf8' });
  if (fs.existsSync(INSTALLER) && remotes.status === 0 && remotes.stdout.trim()) {
    const r = spawnSync(process.execPath, [INSTALLER, REPO, '--check'], { cwd: REPO, encoding: 'utf8' });
    results.push({ name: 'pre-push-hook', ok: r.status === 0, detail: ((r.stdout || '') + (r.stderr || '')).trim() });
  }
}

/* 3. typecheck, if the repo declares one (mirrors gatekeeper's mechanical set). */
{
  let hasTypecheck = false;
  try {
    hasTypecheck = Boolean(JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'))?.scripts?.typecheck);
  } catch { /* no/bad package.json */ }
  if (hasTypecheck) {
    const r = spawnSync('npm', ['run', '--silent', 'typecheck'], {
      cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    });
    const ok = r.status === 0;
    results.push({ name: 'typecheck', ok, detail: ok ? 'clean' : `exit ${r.status}\n${(r.stdout + r.stderr).trim()}` });
  } else {
    results.push({ name: 'typecheck', ok: true, detail: 'SKIPPED — repo declares no `typecheck` script' });
  }
}

/* ---- summary + true aggregate exit status ---- */
const failed = results.filter((x) => !x.ok);
console.log('=== npm run gate — pre-commit safety gate (BUG-102) ===');
for (const x of results) {
  console.log(`  ${x.ok ? 'PASS' : 'FAIL'}  ${x.name}`);
  if (!x.ok || x.detail.startsWith('SKIPPED') || x.preflight) {
    // BUG-268 — a preflight line ALWAYS prints its detail (even on a local "pass"),
    // so its NOT-AUTHORITATIVE banner / host verdict is never hidden.
    for (const line of x.detail.split('\n')) console.log(`        ${line}`);
  } else {
    // A PASS is normally silent. The ONE exception is a gate that deliberately
    // WAIVED a hit (FEAT-049's licence copyright line): a waiver that only
    // shows up when you run the underlying gate by hand is a waiver nobody
    // reviews, and this gate's whole job is that publishing is irreversible.
    // FEAT-156 — also name WHICH gate + token list ran, and the waiver tally, so
    // a repo-local copy (a preflight) is never mistaken for Orchard's host gate.
    for (const line of x.detail.split('\n')) {
      if (/\bwaived\b|^LEAK GATE: (ran|waivers|own-project|note)\b/.test(line)) console.log(`        ${line.trim()}`);
    }
  }
}
if (failed.length) {
  console.log(`\nGATE: FAIL — ${failed.map((x) => x.name).join(', ')}. Do NOT commit. (exit 1)`);
  process.exit(1);
}
console.log('\nGATE: PASS — safe to commit. (exit 0)');
process.exit(0);
