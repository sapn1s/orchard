/**
 * ticket-branch.mjs — FEAT-191 Phase 2 (C2) worktree lifecycle library.
 *
 * The HOST side of per-ticket branch mode: create/attach `refs/heads/ticket/<ID>` + a linked
 * worktree under the scratch root, make node_modules a reflink copy (never a symlink), run `npm ci`
 * only when the branch changed the lockfile, copy an AUDITED list of untracked-but-needed local
 * files, and the cleanup/abandon path. Pure where it can be (gating, path construction, env
 * builders); git/fs I/O is funnelled through one injectable `git` runner so the verify suite drives
 * it over throwaway scratch repos with the real (shim-free) git binary.
 *
 * ARCH-010 notes on where facts live:
 *   · the branch binding (ticket→worktree/gitDir realpaths) is recorded by the HOST through
 *     src/server/branch-binding-store.ts; this module COMPUTES it and hands it back, it does not own
 *     the live store (a .mjs tool and the server are different processes).
 *   · board-tool's root for a worktree lane is carried as ORCHARD_BOARD_TOOL_ROOT (board-tool.mjs
 *     resolves opts.root || ORCHARD_BOARD_TOOL_ROOT || DEFAULT_ROOT at :1634), so a worktree copy of
 *     board-tool still writes MAIN's board. `worktreeLaneEnv`/`applyBoardRootEnv` is the one builder.
 *
 * HOST ref writes done HERE (worktree add/remove, branch create/delete) run WITHOUT ORCHARD_AGENT —
 * they are the host, not the agent — so the reference-transaction hook no-ops for them; they are
 * instead JOURNALLED into the ref ledger so the detection backstop does not see an unaccounted move.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ticketBranchRef, branchModeActive, branchModeCoversProvider } from './agent-git-policy.mjs';
import { checkSameFilesystem, scratchRoot as defaultScratchRoot } from './scratch.mjs';
import { refLedgerSnapshot, appendJournal, appendOverlay } from './ref-ledger.mjs';

/* ─────────────────────────── git runner (host context — NO ORCHARD_AGENT) ─────────────────────────── */

/** A git env scrubbed of inherited redirections AND of the agent marker: these are HOST ref writes. */
function hostGitEnv(extra = {}) {
  const e = { ...process.env, ...extra };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_CONFIG_COUNT', 'ORCHARD_AGENT', 'ORCHARD_TICKET']) delete e[k];
  for (const k of Object.keys(e)) if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) delete e[k];
  return e;
}

/** Run git in `repo` (`-C`). Returns { status, stdout, stderr }. `git` defaults to 'git'. */
export function runGit(repo, args, { git = 'git', env = {}, timeout = 30000 } = {}) {
  const r = spawnSync(git, ['-C', repo, ...args], { encoding: 'utf8', env: hostGitEnv(env), timeout });
  return { status: r.status ?? 1, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') };
}

function gitOut(repo, args, opts) {
  const r = runGit(repo, args, opts);
  return r.status === 0 ? r.stdout.trim() : null;
}

/* ─────────────────────────── path construction ─────────────────────────── */

/** The worktree path for a ticket: `<scratchRoot>/worktrees/orchard/<ID>` (Plan §2 Create). */
export function worktreePathFor(ticket, scratchRoot = defaultScratchRoot()) {
  return path.join(scratchRoot, 'worktrees', 'orchard', ticket);
}

/** The host-global docker lock for worktree lanes (their label/network/image names collide). */
export function dockerLockPath(scratchRoot = defaultScratchRoot()) {
  return path.join(scratchRoot, '.orchard-worktree-docker.lock');
}

/* ─────────────────────────── untracked-but-needed local files (AUDITED LIST) ───────────────────────────
 *
 * A worktree is checked out from the `main` COMMIT tree, so every TRACKED file is present. A few
 * local, git-ignored files the running `claude` CLI reads FROM ITS CWD are not — without them a
 * worktree lane silently loses capability. The list is explicit and short on purpose (auditable):
 *
 *   · `.mcp.json`   — the project MCP server config. The CLI loads it from cwd; without it a worktree
 *                     lane has NO Serena / Playwright MCP tools. Copied. CAVEAT: it embeds absolute
 *                     host paths that point at the MAIN checkout (Serena indexes a repo by abs path);
 *                     a worktree lane's symbol server therefore indexes main, which is read-only and
 *                     acceptable for the pilot (documented, not silently "fixed").
 *   · `CLAUDE.md`   — the bare-session project pointer the CLI reads from cwd. A launched Orchard lane
 *                     also gets the WA/CONVENTIONS injected into its system prompt (templates.ts), so
 *                     this is belt-and-suspenders, but a direct `claude` in the worktree needs it.
 *
 * DELIBERATELY NOT copied: `.claude/` (the runtime writes the Stop hook into the lane's cwd itself,
 * ensureCurrentStopHook(config.cwd); copying settings.json risks the cleanupPeriodDays data-loss trap
 * of FEAT-145), `data/` (session state, not build input), `docs/prompts/*.local.md` (host-injected,
 * not read from cwd), `.serena/` (abs-path cache; Serena re-derives it, and copying mispoints it).
 * `node_modules` is handled separately (reflink), never listed here.
 */
export const UNTRACKED_COPY_LIST = Object.freeze(['.mcp.json', 'CLAUDE.md']);

/** Copy each audited untracked file that exists in `mainRepo` into `worktree`. Returns the names copied. */
export function copyUntrackedLocalFiles(mainRepo, worktree, list = UNTRACKED_COPY_LIST) {
  const copied = [];
  for (const rel of list) {
    const src = path.join(mainRepo, rel);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(worktree, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    copied.push(rel);
  }
  return copied;
}

/* ─────────────────────────── node_modules: reflink, NEVER a symlink ─────────────────────────── */

/**
 * Reflink-copy `mainRepo/node_modules` into `worktree/node_modules` with `cp -a --reflink=always`.
 * `=always` (not `=auto`) deliberately: it ERRORS on a non-CoW filesystem instead of silently doing a
 * full byte copy (the scratch.mjs trap), which belt-and-suspenders the checkSameFilesystem preflight.
 * A reflink copy is CoW-independent: a later `npm ci`/write in the worktree does not touch main's copy.
 * NEVER a symlink — a symlink would make an `npm install` in the worktree mutate main's node_modules.
 * Returns { copied:boolean, reason? }. A missing main node_modules is a skip, not an error.
 */
export function reflinkNodeModules(mainRepo, worktree) {
  const src = path.join(mainRepo, 'node_modules');
  if (!fs.existsSync(src)) return { copied: false, reason: 'main has no node_modules' };
  const dst = path.join(worktree, 'node_modules');
  if (fs.existsSync(dst)) return { copied: false, reason: 'worktree already has node_modules' };
  const r = spawnSync('cp', ['-a', '--reflink=always', src, dst], { encoding: 'utf8' });
  if ((r.status ?? 1) !== 0) return { copied: false, reason: `reflink copy failed: ${(r.stderr || '').trim()}` };
  return { copied: true };
}

/** True when the branch changed package.json or package-lock.json vs main (then the lane runs `npm ci`). */
export function needsNpmCi(mainRepo, worktree) {
  for (const f of ['package.json', 'package-lock.json']) {
    const a = path.join(mainRepo, f); const b = path.join(worktree, f);
    const ea = fs.existsSync(a); const eb = fs.existsSync(b);
    if (ea !== eb) return true;
    if (ea && eb && !fs.readFileSync(a).equals(fs.readFileSync(b))) return true;
  }
  return false;
}

/** Run `npm ci` in the worktree (only call when needsNpmCi is true). Returns { status, stderr }. */
export function runNpmCi(worktree, { timeout = 600000 } = {}) {
  const r = spawnSync('npm', ['ci'], { cwd: worktree, encoding: 'utf8', timeout });
  return { status: r.status ?? 1, stderr: String(r.stderr || '') };
}

/* ─────────────────────────── create / attach the worktree ─────────────────────────── */

function realOrNull(p) { try { return fs.realpathSync(p); } catch { return null; } }

/**
 * Create `ticket/<ID>` + a linked worktree, or ATTACH the worktree if the branch already exists.
 *   · Preflight checkSameFilesystem(mainRepo, worktreeParent) and REFUSE on failure — a worktree with
 *     a non-reflink node_modules copy permanently consumes the project's full size (unlike a throwaway
 *     clean room, which scratch.mjs only reports on), so here the boundary is a hard refusal.
 *   · `git worktree add -b ticket/<ID> <path> main` to create; `git worktree add <path> ticket/<ID>`
 *     to attach an existing branch.
 * Returns { ok, binding?, created?, refusal? }. The binding uses REALPATHS (host facts, ARCH-010).
 */
export function createOrAttachWorktree({ mainRepo, ticket, scratchRoot = defaultScratchRoot(), git = 'git' } = {}) {
  if (!mainRepo || !ticket) return { ok: false, refusal: 'createOrAttachWorktree needs mainRepo and ticket' };
  const wt = worktreePathFor(ticket, scratchRoot);
  const fsCheck = checkSameFilesystem(mainRepo, path.dirname(wt));
  if (!fsCheck.ok) return { ok: false, refusal: `cross-filesystem scratch root — refused.\n${fsCheck.message}` };

  const branch = ticketBranchRef(ticket); // refs/heads/ticket/<ID> (for ref existence checks)
  const shortBranch = `ticket/${ticket}`;   // the NAME git worktree add expects (a full ref detaches HEAD)
  const branchExists = gitOut(mainRepo, ['rev-parse', '--verify', '--quiet', branch], { git }) !== null;
  let created = false;

  if (fs.existsSync(wt)) {
    // Already laid down (a restart, or the attach path). Confirm git still knows it as a worktree.
    const known = gitOut(mainRepo, ['worktree', 'list', '--porcelain'], { git }) || '';
    if (!known.split('\n').some((l) => l.startsWith('worktree ') && realOrNull(l.slice('worktree '.length)) === realOrNull(wt))) {
      return { ok: false, refusal: `a directory already exists at ${wt} but is not a registered worktree — refusing to clobber it` };
    }
  } else {
    fs.mkdirSync(path.dirname(wt), { recursive: true });
    const addArgs = branchExists
      ? ['worktree', 'add', '-q', wt, shortBranch]
      : ['worktree', 'add', '-q', '-b', shortBranch, wt, 'main'];
    const r = runGit(mainRepo, addArgs, { git });
    if (r.status !== 0) return { ok: false, refusal: `git worktree add failed: ${(r.stderr || r.stdout).trim()}` };
    created = !branchExists;
  }

  const commonDir = realOrNull(gitOut(mainRepo, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { git }));
  const name = path.basename(wt); // git stores the worktree admin dir under the LEAF name
  const gitDir = realOrNull(path.join(commonDir || '', 'worktrees', name)) || (commonDir && path.join(commonDir, 'worktrees', name)) || null;
  const binding = {
    ticket,
    worktree: realOrNull(wt) || wt,
    gitDir,
    commonDir,
    mainWorktree: realOrNull(mainRepo) || mainRepo,
  };
  return { ok: true, binding, created, attached: !created && branchExists, fsCheck: fsCheck.message };
}

/* ─────────────────────────── env builders (ARCH-010: one home for board-root) ─────────────────────────── */

/** Add ORCHARD_BOARD_TOOL_ROOT=<main checkout> so a worktree's board-tool writes MAIN's board. */
export function applyBoardRootEnv(env, mainWorktree) {
  if (!mainWorktree) return env;
  return { ...env, ORCHARD_BOARD_TOOL_ROOT: mainWorktree };
}

/** The env additions a branch-mode worktree lane carries (board root points at main). */
export function worktreeLaneEnv(binding, base = {}) {
  return applyBoardRootEnv({ ...base }, binding && binding.mainWorktree);
}

/** The env a SCRATCH SERVER launched from the worktree uses: PORT=0 (ephemeral) + board root at main. */
export function worktreeScratchServerEnv(binding, base = {}) {
  return { ...worktreeLaneEnv(binding, base), PORT: '0' };
}

/* ─────────────────────────── gating (branchMode-off creates nothing) ─────────────────────────── */

/**
 * PURE gate: branch mode fires ONLY for a declared-ON branchMode project, a covered provider (claude),
 * and a DIRECT (non-container) lane with a ticket. Default OFF → false → legacy flow, nothing created.
 */
export function shouldUseBranchMode({ policy, provider, isolation, ticket } = {}) {
  return !!(
    branchModeActive(policy) &&
    branchModeCoversProvider(policy, provider) &&
    isolation === 'direct' &&
    ticket
  );
}

/**
 * Compose the whole lane-start lifecycle: gate → create/attach → reflink nm → npm ci if needed →
 * copy audited untracked files. Returns null when the gate is off (legacy — creates NOTHING), else
 * { binding, cwd, env, created, npmCi, copied, reflink }. The HOST records the binding (setBranchBinding)
 * and the writer claim; this function performs no live-store write (different process boundary).
 */
export function prepareBranchModeLane({ policy, provider, isolation, ticket, mainRepo, scratchRoot = defaultScratchRoot(), git = 'git', skipNpmCi = false } = {}) {
  if (!shouldUseBranchMode({ policy, provider, isolation, ticket })) return null;
  const wk = createOrAttachWorktree({ mainRepo, ticket, scratchRoot, git });
  if (!wk.ok) return { refused: true, refusal: wk.refusal };
  const reflink = reflinkNodeModules(mainRepo, wk.binding.worktree);
  const copied = copyUntrackedLocalFiles(mainRepo, wk.binding.worktree);
  let npmCi = null;
  if (!skipNpmCi && needsNpmCi(mainRepo, wk.binding.worktree)) npmCi = runNpmCi(wk.binding.worktree);
  return {
    binding: wk.binding,
    cwd: wk.binding.worktree,
    env: worktreeLaneEnv(wk.binding),
    created: wk.created,
    attached: wk.attached,
    reflink, copied, npmCi,
  };
}

/* ─────────────────────────── cleanup / abandon ─────────────────────────── */

/** Read scratch-server pids this worktree registered (best-effort; only pids WE started). */
function worktreeServerPids(worktree) {
  const f = path.join(worktree, '.orchard-worktree-servers.json');
  try { const a = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(a) ? a.filter((n) => Number.isInteger(n)) : []; } catch { return []; }
}

/**
 * Abandon a ticket branch+worktree: stop the worktree's scratch servers, `git worktree remove`
 * (which also removes the reflink node_modules copy, inside the worktree), delete `ticket/<ID>`, and
 * JOURNAL the post-removal ref-ledger snapshot so the detection backstop sees no unaccounted move.
 * All git here is HOST context (no ORCHARD_AGENT), so the reference-transaction hook no-ops for it.
 * The live binding + writer claim are cleared by the HOST (caller), which owns the in-memory store.
 * Returns { ok, removedWorktree, deletedBranch, stoppedPids, journalled, refusal? }.
 */
export function abandonTicketBranch({ mainRepo, ticket, scratchRoot = defaultScratchRoot(), git = 'git', journalPath = null } = {}) {
  if (!mainRepo || !ticket) return { ok: false, refusal: 'abandonTicketBranch needs mainRepo and ticket' };
  const wt = worktreePathFor(ticket, scratchRoot);
  const branch = ticketBranchRef(ticket);

  // IV r1 finding 6 — the worktree head(s) this transaction removes, named BEFORE the removal so the
  // journal overlay records exactly them (git lists the path it recorded, which may differ from `wt`).
  let ownHeads = [];
  if (journalPath) {
    try { const pre = refLedgerSnapshot(mainRepo, { git }); ownHeads = Object.keys(pre.heads).filter((k) => pre.heads[k].branch === branch || k === wt); } catch { ownHeads = [wt]; }
  }

  const stoppedPids = [];
  if (fs.existsSync(wt)) {
    for (const pid of worktreeServerPids(wt)) {
      try { process.kill(pid, 'SIGTERM'); stoppedPids.push(pid); } catch { /* already gone */ }
    }
  }

  let removedWorktree = false;
  if (fs.existsSync(wt)) {
    const r = runGit(mainRepo, ['worktree', 'remove', '--force', wt], { git });
    removedWorktree = r.status === 0;
    if (!removedWorktree) {
      // git refused (e.g. admin dir drift) — prune the stale admin entry and remove the dir ourselves.
      runGit(mainRepo, ['worktree', 'prune'], { git });
      try { fs.rmSync(wt, { recursive: true, force: true }); removedWorktree = !fs.existsSync(wt); } catch { /* reported below */ }
    }
  } else {
    runGit(mainRepo, ['worktree', 'prune'], { git });
    removedWorktree = true; // nothing to remove
  }

  // Prune the (now-removed) worktree's admin entry first, else `branch -D` refuses "checked out at…".
  runGit(mainRepo, ['worktree', 'prune'], { git });
  let deletedBranch = false; let branchErr = '';
  if (gitOut(mainRepo, ['rev-parse', '--verify', '--quiet', branch], { git }) !== null) {
    const r = runGit(mainRepo, ['branch', '-D', `ticket/${ticket}`], { git });
    deletedBranch = r.status === 0;
    branchErr = r.status === 0 ? '' : (r.stderr || r.stdout).trim();
  } else {
    deletedBranch = true; // already gone
  }

  let journalled = false;
  if (journalPath) {
    // An OVERLAY of exactly what abandon removed (the ticket branch + its worktree head) — never a full
    // baseline, so a foreign drift present at abandon time stays visible (IV r1 finding 6).
    const snapshot = refLedgerSnapshot(mainRepo, { git });
    appendOverlay(journalPath, { type: 'abandon', ticket, snapshot, refs: [branch], heads: ownHeads, extra: { squashSha: null } });
    journalled = true;
  }
  return { ok: removedWorktree && deletedBranch, removedWorktree, deletedBranch, stoppedPids, journalled, ...(branchErr ? { branchErr } : {}) };
}

/* ─────────────────────────── 7-day-idle branches (surfaced as data) ─────────────────────────── */

/**
 * List `ticket/*` branches whose tip commit is older than `maxIdleDays` (default 7). Surfaced on the
 * rail so a human can land or abandon them; age is the main conflict lever (p90 ticket span 158 h).
 * Returns [{ ref, ticket, ageHours, lastCommit }], newest-idle first.
 */
export function idleTicketBranches({ mainRepo, git = 'git', maxIdleDays = 7, now = Date.now() } = {}) {
  const out = gitOut(mainRepo, ['for-each-ref', '--format=%(refname)%00%(committerdate:unix)', 'refs/heads/ticket/'], { git });
  const rows = [];
  if (out) for (const line of out.split('\n')) {
    if (!line) continue;
    const [ref, ts] = line.split('\0');
    const last = Number(ts) * 1000;
    const ageHours = (now - last) / 3600000;
    if (ageHours >= maxIdleDays * 24) rows.push({ ref, ticket: ref.replace('refs/heads/ticket/', ''), ageHours: Math.round(ageHours), lastCommit: last });
  }
  return rows.sort((a, b) => b.ageHours - a.ageHours);
}
