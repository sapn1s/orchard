/**
 * ticket-land.mjs — FEAT-191 Phase 3 (C3): land a verified ticket branch onto LOCAL main as ONE
 * squash commit. The HOST side (never the agent): every git here runs WITHOUT ORCHARD_AGENT (so the
 * reference-transaction hook no-ops for it) and every main move is JOURNALLED so the detection
 * backstop (ref-ledger accountMainReflog) sees an accounted move, not an escape.
 *
 * The steps are Plan §2 "Land", all fail-closed, journaled to <state>/ticket-branch-journal.jsonl
 * BEFORE the publish so an interruption is recoverable (review #1):
 *   1. Preconditions: a standing typed branch HOLDS whose branch_tip == the live tip, a clean
 *      worktree, an idle lane, no ledger alarm, and the host-global land lock.
 *   2. Rebase the tip onto main in a THROWAWAY detached worktree; refuse on conflict (`conflict:`).
 *   3. The three-way landed-tree rule (review #2 — a HOLDS never "carries" by file-disjointness):
 *        · main unchanged since the verified base → the HOLDS applies as is;
 *        · main moved, files disjoint        → a typed land_check bound to the combined tree;
 *        · files overlap or the rebase conflicted → a fresh clean-room HOLDS is required.
 *   4. Squash: commit-tree <combined tree> -p main, the message/trailers/identity as specified;
 *      re-check the squash diff for board-STATE paths; ARCH-023 raw-object scan over main..squash.
 *   5. Preflight main under the FEAT-129 file-lock: refuse on staged/unstaged/untracked obstructions
 *      on the touched paths.
 *   6. Publish: `git -C <main> merge --ff-only <squash>` — the compare-and-swap. A lost race restarts
 *      from step 2, at most twice.
 *   7. Record a ticket log entry (caller / CLI).  8. Cleanup via the phase-2 abandon path.
 *
 * Pure orchestration with injectable primitives (git runner, land-check, raw-object scan, the
 * standing-HOLDS reader, lock, clock) so the verify suite drives the whole flow over throwaway
 * scratch repos with the real (shim-free) git binary and stubbed heavy checks.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

// FEAT-217 r4 — the land-check runs the FULL verify suite (test-runner, repro,
// replayed cases) for up to 30 minutes as a plain child of the server, OUTSIDE
// agents.slice. Route each heavy run through the chokepoint so it is memory- and
// swap-capped like every other piece of agent work. systemd-run --scope execs
// the command in place, so cwd/stdio/exit-code are unchanged.
import { agentSpawnArgs } from '../../src/server/agent-slice.ts';
import { runGit } from './ticket-branch.mjs';
import { isBoardStatePath, ticketBranchRef } from './agent-git-policy.mjs';
import { refLedgerSnapshot, appendJournal, appendOverlay, readJournal, detectUnjournalledChange, classifyLedgerDrift } from './ref-ledger.mjs';
import { pidAlive } from './file-lock.mjs';

/* ─────────────────────────── the host-global land lock ─────────────────────────── */

export function landLockPath(scratchRoot) {
  return path.join(scratchRoot, '.orchard-land.lock');
}

/**
 * Acquire the host-global land lock (one land at a time across every ticket). A simple O_EXCL
 * lockfile carrying the holder's pid; a lock whose pid is dead is reclaimed. Returns { ok, release }
 * or { ok:false, holder }. Land serialises against land; git's own ff-only is the CAS against
 * everyone else.
 */
export function acquireLandLock(scratchRoot, { now = Date.now() } = {}) {
  const file = landLockPath(scratchRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const meta = JSON.stringify({ pid: process.pid, at: now });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY, 0o600);
      fs.writeSync(fd, meta); fs.closeSync(fd);
      return { ok: true, release: () => { try { const cur = JSON.parse(fs.readFileSync(file, 'utf8')); if (cur.pid === process.pid) fs.unlinkSync(file); } catch { /* gone */ } } };
    } catch (e) {
      if (e && e.code !== 'EEXIST') return { ok: false, holder: null, error: String(e.message || e) };
      let holder = null;
      try { holder = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* unreadable */ }
      // Reclaim a dead holder once, then retry.
      if (holder && Number.isInteger(holder.pid) && !pidAlive(holder.pid)) { try { fs.unlinkSync(file); } catch { /* raced */ } continue; }
      return { ok: false, holder };
    }
  }
  return { ok: false, holder: null };
}

/* ─────────────────────────── git helpers (host context) ─────────────────────────── */

function out(repo, args, git) { const r = runGit(repo, args, { git }); return r.status === 0 ? r.stdout.trim() : null; }
function revParse(repo, rev, git) { return out(repo, ['rev-parse', '--verify', '--quiet', rev], git); }
function treeOf(repo, rev, git) { return out(repo, ['rev-parse', '--verify', '--quiet', `${rev}^{tree}`], git); }
function mergeBase(repo, a, b, git) { return out(repo, ['merge-base', a, b], git); }
/** Changed path names across a..b (NUL-safe), [] on error. */
function diffNames(repo, a, b, git) {
  const r = runGit(repo, ['diff', '--name-only', '-z', '--no-renames', a, b], { git });
  if (r.status !== 0) return null;
  return r.stdout.split('\0').filter(Boolean);
}

/** The linked worktree path checked out on `ticket/<ID>` (via `git worktree list --porcelain`), or null. */
export function worktreeOnBranch(repo, ticket, git = 'git') {
  const r = runGit(repo, ['worktree', 'list', '--porcelain'], { git });
  if (r.status !== 0) return null;
  const want = `refs/heads/ticket/${ticket}`;
  let cur = null;
  for (const line of r.stdout.split('\n')) {
    if (line.startsWith('worktree ')) cur = line.slice('worktree '.length);
    else if (line.startsWith('branch ') && line.slice('branch '.length) === want) return cur;
  }
  return null;
}

/** True when a worktree has NO uncommitted changes (tracked or untracked). */
export function worktreeClean(worktree, git = 'git') {
  const r = runGit(worktree, ['status', '--porcelain'], { git });
  return r.status === 0 && r.stdout.trim() === '';
}

/* ─────────────────────────── the standing branch HOLDS reader (C4) ─────────────────────────── */

/**
 * The standing branch HOLDS for a ticket: the newest verify_mode:"branch" entry, iff it is a HOLDS
 * with no later BROKEN. `verifications` is the entry list from scripts/lib/verification-source.mjs
 * (ticketVerifications().entries). Returns { ok, entry?, reason? }. ARCH-010: the land tool never
 * re-parses the board — the caller passes the one reader's output.
 */
export function standingBranchHolds(verifications) {
  const entries = Array.isArray(verifications) ? verifications : [];
  const branch = entries.filter((e) => e && e.verify_mode === 'branch');
  if (!branch.length) return { ok: false, reason: 'no branch-mode verification entry (board-tool verified --branch-tip …) exists for this ticket' };
  // Order by recorded_at (stable); the newest branch verdict decides.
  const sorted = [...branch].sort((a, b) => String(a.recorded_at || '').localeCompare(String(b.recorded_at || '')));
  const last = sorted[sorted.length - 1];
  if (last.verdict !== 'holds') return { ok: false, reason: `the newest branch verdict is ${String(last.verdict).toUpperCase()}, not HOLDS` };
  return { ok: true, entry: last };
}

/* ─────────────────────────── default heavy checks (live; stubbed in the suite) ─────────────────────────── */

/**
 * The land-check bound to the COMBINED (rebased) tree: the full verify suite via the test-runner,
 * the ticket's repro test, and a replay of the HOLDS's recorded cases[]. Returns
 * { ok, results:[{name, ok, code, err, out}] }. Heavy; the land suite injects a stub elsewhere.
 *
 * IV r1 finding 7 — EVERYTHING runs INSIDE the materialised combined-tree (throwaway) worktree with
 * THAT tree's code: `node scripts/test-runner.mjs` resolved in the worktree (the runner tests the
 * checkout it lives in, so the host's runner would test the host's own checkout). `orchardRoot` is no
 * longer an input to what is tested. The worktree gets a reflink copy of main's node_modules when it
 * has none (a throwaway tree has no install). The combined tree's code runs as the host (it is the
 * verified ticket diff on top of main); the branch-mode agent markers are deliberately NOT set, because
 * the suites build fixture repos with the branch hooks installed and would be refused by them. A ref
 * the combined code moved in the main repo is caught by the publish CAS (main) or the ref ledger.
 */
export function defaultLandCheck({ worktree, orchardRoot = null, reproTest = null, cases = [], mainRepo = null } = {}) {
  void orchardRoot;
  const results = [];
  const env = { ...process.env };
  for (const k of ['ORCHARD_AGENT', 'ORCHARD_TICKET']) delete env[k];
  let runSeq = 0;
  const run = (name, cmd, args, cwd) => {
    const unitName = `orchard-land-${String(name).replace(/[^a-zA-Z0-9:_.-]/g, '-').slice(0, 40)}-${Date.now().toString(36)}${runSeq++}`;
    const plan = agentSpawnArgs(cmd, args, { collect: true, unitName });
    const r = spawnSync(plan.command, plan.args, { cwd, encoding: 'utf8', timeout: 1800000, env });
    const ok = (r.status ?? 1) === 0;
    results.push({ name, ok, code: r.status ?? 1, err: ok ? '' : String(r.stderr || r.stdout || '').slice(0, 500), out: String(r.stdout || '').slice(-2000) });
    return ok;
  };
  if (!worktree || !fs.existsSync(worktree)) return { ok: false, results: [{ name: 'combined-tree worktree', ok: false, code: 1, err: `no combined-tree worktree at ${worktree}`, out: '' }] };
  if (mainRepo && !fs.existsSync(path.join(worktree, 'node_modules')) && fs.existsSync(path.join(mainRepo, 'node_modules'))) {
    spawnSync('cp', ['-a', '--reflink=auto', path.join(mainRepo, 'node_modules'), path.join(worktree, 'node_modules')], { encoding: 'utf8' });
  }
  const runner = path.join(worktree, 'scripts', 'test-runner.mjs');
  if (!fs.existsSync(runner)) results.push({ name: 'full verify suite (test-runner)', ok: false, code: 1, err: `the combined tree has no scripts/test-runner.mjs (${runner}) — fail closed`, out: '' });
  else run('full verify suite (test-runner)', 'node', [runner], worktree);
  if (reproTest) run(`repro test ${reproTest}`, 'node', [path.join(worktree, reproTest)], worktree);
  for (const c of cases) run(`case: ${c}`, 'bash', ['-lc', c], worktree);
  return { ok: results.every((r) => r.ok), results };
}

/**
 * The ARCH-023 raw-object scan over main..squash: feed the leak gate a pre-push line so it scans the
 * objects a push of <squash> (with <main> already published) would transmit. Returns { ok, out }.
 */
export function defaultRawObjectScan({ mainRepo, mainSha, squashSha, orchardRoot }) {
  const gate = path.join(orchardRoot, 'scripts', 'leak-gate.mjs');
  const stdin = `refs/heads/main ${squashSha} refs/heads/main ${mainSha}\n`;
  const r = spawnSync('node', [gate, '--summary', '--push-range'], { cwd: mainRepo, input: stdin, encoding: 'utf8', timeout: 300000 });
  return { ok: (r.status ?? 1) === 0, out: String(r.stdout || '') + String(r.stderr || '') };
}

/* ─────────────────────────── main-tree preflight (step 5) ─────────────────────────── */

/**
 * Refuse if any of the squash's touched paths is staged, modified, or an untracked/ignored
 * obstruction in the main checkout. `git status --porcelain=v2` over exactly those paths, plus
 * untracked+ignored. Returns { ok, obstructions:[{path, state}] }.
 */
export function preflightMainTree({ mainRepo, paths, git = 'git' }) {
  if (!paths || !paths.length) return { ok: true, obstructions: [] };
  const r = runGit(mainRepo, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--ignored=matching', '--', ...paths], { git });
  if (r.status !== 0) return { ok: false, obstructions: [{ path: '*', state: `git status failed: ${(r.stderr || '').trim()}` }] };
  const obstructions = [];
  const want = new Set(paths);
  for (const rec of r.stdout.split('\0')) {
    if (!rec) continue;
    const t = rec[0];
    if (t === '1' || t === '2') {
      // ordinary/renamed: fields "1 XY ... <path>" — path is the last space-field (rename adds a second path record following)
      const f = rec.split(' ');
      const p = f.slice(8).join(' ');
      if (want.has(p)) obstructions.push({ path: p, state: `changed (${f[1]})` });
    } else if (t === '?') {
      const p = rec.slice(2);
      if (want.has(p)) obstructions.push({ path: p, state: 'untracked' });
    } else if (t === '!') {
      const p = rec.slice(2);
      if (want.has(p)) obstructions.push({ path: p, state: 'ignored-obstruction' });
    } else if (t === 'u') {
      const f = rec.split(' ');
      const p = f.slice(10).join(' ');
      if (want.has(p)) obstructions.push({ path: p, state: 'unmerged' });
    }
  }
  return { ok: obstructions.length === 0, obstructions };
}

/* ─────────────────────────── the throwaway rebase worktree (step 2) ─────────────────────────── */

function mkThrowaway(scratchRoot, ticket) {
  const dir = fs.mkdtempSync(path.join(scratchRoot, `land-rebase-${ticket}-`));
  return path.join(dir, 'wt');
}

/**
 * Rebase `tip` onto `main` in a throwaway detached worktree. Returns
 * { ok, tree, head, worktree, cleanup } on success, or { ok:false, conflict:[files] } /
 * { ok:false, error } on failure. Never touches the lane's own worktree.
 */
export function rebaseInThrowaway({ mainRepo, ticket, tip, scratchRoot, git = 'git' }) {
  const wt = mkThrowaway(scratchRoot, ticket);
  fs.mkdirSync(path.dirname(wt), { recursive: true });
  const cleanup = () => { try { runGit(mainRepo, ['worktree', 'remove', '--force', wt], { git }); } catch { /* */ } try { fs.rmSync(path.dirname(wt), { recursive: true, force: true }); } catch { /* */ } runGit(mainRepo, ['worktree', 'prune'], { git }); };
  const add = runGit(mainRepo, ['worktree', 'add', '-q', '--detach', wt, tip], { git });
  if (add.status !== 0) { cleanup(); return { ok: false, error: `worktree add failed: ${(add.stderr || add.stdout).trim()}` }; }
  const reb = runGit(wt, ['rebase', 'main'], { git });
  if (reb.status !== 0) {
    const conf = runGit(wt, ['diff', '--name-only', '--diff-filter=U'], { git });
    const files = conf.status === 0 ? conf.stdout.split('\n').filter(Boolean) : [];
    runGit(wt, ['rebase', '--abort'], { git });
    cleanup();
    return { ok: false, conflict: files.length ? files : ['(unknown — see rebase output)'], rebaseErr: (reb.stderr || reb.stdout).trim().slice(0, 400) };
  }
  const head = out(wt, ['rev-parse', 'HEAD'], git);
  const tree = out(wt, ['rev-parse', 'HEAD^{tree}'], git);
  return { ok: true, tree, head, worktree: wt, cleanup };
}

/* ─────────────────────────── the squash message/trailers (step 4) ─────────────────────────── */

export function squashMessage({ ticket, title, runId, branchTip, landCheckId = 'none' }) {
  const subject = `${ticket}: ${title || ticket}`;
  const trailers = [
    `Ticket: ${ticket}`,
    `Verified-run: ${runId || 'unknown'}`,
    `Branch-tip: ${branchTip}`,
    `Land-check: ${landCheckId || 'none'}`,
  ];
  return `${subject}\n\n${trailers.join('\n')}\n`;
}

/* ─────────────────────────── who may land (review #8 — agentLand is its own grant) ─────────────────────────── */

/**
 * Authorisation for `land`: the USER may ALWAYS land; an AGENT may land only in a branch-mode session
 * whose grant sets `agentLand: true`. `policy` is the normalized git-write policy
 * (policy.branchMode.agentLand). The host route runs the steps WITHOUT the agent env marker, but it
 * still gates WHO is allowed to trigger it here. Returns { ok, reason? }.
 */
export function landAuthz({ isUser = false, policy = null } = {}) {
  if (isUser) return { ok: true };
  const agentLand = !!(policy && policy.branchMode && policy.branchMode.agentLand === true);
  if (agentLand) return { ok: true };
  return { ok: false, reason: 'agent-land-denied', message: 'an agent may land only under a branch-mode grant with agentLand:true; this grant does not allow agent landing, so only the user can land' };
}

/* ─────────────────────────── the land orchestration ─────────────────────────── */

/**
 * Land a verified ticket branch. Injectables (all defaulted to the live implementations):
 *   git            — git binary path (the suite passes a shim-free git)
 *   verifications  — the ticket's verification entries (from ticketVerifications().entries)
 *   title, runId   — the ticket title and the HOLDS run id (for the squash message)
 *   reproTest, orchardRoot — for the default land-check
 *   laneIdle       — boolean; a busy lane refuses (host passes the writer-claim/liveness truth)
 *   ledgerOpts     — { skip?:boolean } to bypass the ledger-alarm precondition in unit tests
 *   runLandCheck   — ({worktree,orchardRoot,reproTest,cases}) => { ok, results }
 *   rawObjectScan  — ({mainRepo,mainSha,squashSha,orchardRoot}) => { ok, out }
 *   checkPathsFree — optional FEAT-129 live-lock probe; ({paths}) => { ok, holder? }
 * Returns a structured result; `ok:true` means main advanced by exactly one squash commit.
 */
export function landTicket(opts) {
  const {
    mainRepo, ticket, scratchRoot, journalPath,
    git = 'git', orchardRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..'),
    verifications = [], title = null, reproTest = null,
    laneIdle = true, ledgerOpts = {},
    runLandCheck = defaultLandCheck, rawObjectScan = defaultRawObjectScan,
    checkPathsFree = null, maxRestarts = 2, now = Date.now,
    _beforePublish = null, // TEST SEAM ONLY (lost-race proof): called once per attempt just before the ff-only publish.
  } = opts || {};

  if (!mainRepo || !ticket || !scratchRoot) return { ok: false, reason: 'tool-error', message: 'landTicket needs mainRepo, ticket and scratchRoot' };
  const tipRef = ticketBranchRef(ticket);

  // ── Step 1: preconditions ──
  const holds = standingBranchHolds(verifications);
  if (!holds.ok) return { ok: false, reason: 'no-holds', message: holds.reason };
  const liveTip = revParse(mainRepo, tipRef, git);
  if (!liveTip) return { ok: false, reason: 'no-branch', message: `${tipRef} does not exist` };
  if (holds.entry.branch_tip !== liveTip) {
    return { ok: false, reason: 'stale-holds', message: `the standing HOLDS is bound to tip ${String(holds.entry.branch_tip).slice(0, 12)}, but ${tipRef} is now ${liveTip.slice(0, 12)} — commit changed the tip; re-verify the current tip first` };
  }
  const wt = worktreeOnBranch(mainRepo, ticket, git);
  if (wt && !worktreeClean(wt, git)) return { ok: false, reason: 'dirty-worktree', message: `the ticket worktree ${wt} has uncommitted changes — commit first` };
  if (!laneIdle) return { ok: false, reason: 'busy-lane', message: `the ${ticket} lane is still active — land refuses until the lane is idle` };
  if (!ledgerOpts.skip) {
    // Re-hash before land (Plan §1). An unjournalled change to a FOREIGN ref (main, another ticket's
    // branch, a hand-written refs/*) is an alarm that blocks land. The SESSION's OWN ticket ref moving
    // is EXPECTED — the agent commits freely on ticket/<ID> — so it is not an alarm by itself (the
    // threat model is a careless write to refs the agent may NOT touch; its own branch is allowed and
    // the squash lands exactly its tip, which the stale-HOLDS check above already pins). main reflog
    // moves are accounted separately by the audit (accountMainReflog), not here.
    // FEAT-191 actor=user: the detector also replays the SEALED user ref transactions (ref-accounting),
    // so a routine user commit to main is accounted; `ledgerOpts.accounting` locates that journal.
    const det = detectUnjournalledChange(mainRepo, { journalPath, opts: { git }, accounting: ledgerOpts.accounting || {} });
    // FEAT-191 r8 (disposition A) — fail CLOSED only when the ref STORAGE cannot be read AS FILES: a
    // SYMLINK in a ref-storage path (never followed), EACCES on a ref file/dir/admin dir, or an
    // UNRECOGNISED format (reftable). Such storage is a genuine blind spot, so the land is REFUSED with
    // the path named and the exact fix. A prunable / broken / ghost worktree is NOT unverifiable — the
    // storage walk reads its admin-dir ref files directly, so its refs are IN the snapshot and a foreign
    // one alarms below (never silently skipped, and no prune is required to land — r8 improvement on r7).
    const unver = (det.snapshot && det.snapshot.unverifiable) || [];
    if (unver.length) {
      const names = unver.map((u) => `${u.worktree} (${u.reason})`).join('; ');
      const fixes = [...new Set(unver.map((u) => u.fix))].join(' | ');
      return { ok: false, reason: 'unverifiable-worktree', unverifiable: unver, message: `the ref ledger cannot fully enumerate ${unver.length} worktree(s), so land fails CLOSED (an unreadable or stale worktree can hide a foreign ref): ${names} — fix: ${fixes}` };
    }
    if (det.alarm && det.diff) {
      // IV r1 findings 2/3 — the foreign set now also carries worktree HEAD detaches/retargets and every
      // unaccounted main reflog entry (a move away-and-back), not just ref-name diffs; classification is
      // the ONE shared rule (ref-ledger classifyLedgerDrift) the turn-end check uses too.
      const foreign = classifyLedgerDrift(det.diff, { ticket }).foreignNames;
      // FEAT-191 metrics — expose the drift fingerprint + the foreign refs so the CLI can emit a
      // DEDUPED `alarm` metric event (the detection site). Best-effort data only; never changes the
      // decision (the refusal above IS the decision).
      if (foreign.length) return { ok: false, reason: 'ledger-alarm', foreign, fingerprint: det.snapshot && det.snapshot.hash ? det.snapshot.hash : null, message: `the ref ledger has an unjournalled change to ${foreign.join(', ')} — a Needs-You alarm blocks land until the user clears it (POST /api/ticket-branch/clear-alarm)` };
    }
  }
  const lock = acquireLandLock(scratchRoot, { now: now() });
  if (!lock.ok) return { ok: false, reason: 'land-locked', message: `another land holds the host-global land lock${lock.holder ? ` (pid ${lock.holder.pid})` : ''}` };

  try {
    return landAttempt({ mainRepo, ticket, scratchRoot, journalPath, git, orchardRoot, holds: holds.entry, title, reproTest, runLandCheck, rawObjectScan, checkPathsFree, tipRef, attemptsLeft: maxRestarts, _beforePublish });
  } finally {
    lock.release();
  }
}

/** One land attempt (steps 2-6); a lost ff-only race restarts from step 2, at most `attemptsLeft` more. */
function landAttempt({ mainRepo, ticket, scratchRoot, journalPath, git, orchardRoot, holds, title, reproTest, runLandCheck, rawObjectScan, checkPathsFree, tipRef, attemptsLeft, _beforePublish }) {
  const tip = revParse(mainRepo, tipRef, git);
  const mainSha = revParse(mainRepo, 'refs/heads/main', git);
  // IV r1 finding 4 — EVERY attempt (the first and each lost-race restart) re-reads the tip and re-checks
  // its binding to the HOLDS. A tip that changed since the HOLDS (a commit landed on the branch during a
  // retry) is refused; never rebased and published as if it were the verified tip.
  if (!tip || tip !== holds.branch_tip) {
    return { ok: false, reason: 'stale-holds', message: `the standing HOLDS is bound to tip ${String(holds.branch_tip).slice(0, 12)}, but ${tipRef} is now ${String(tip).slice(0, 12)} — the tip changed during land; re-verify the current tip first` };
  }
  const verifiedBase = holds.base;
  const verifiedTree = holds.tree;

  // ── Step 2 + 3: rebase (if main moved) and decide the landed tree ──
  let combinedTree; let landCheckEntry = null; let throwaway = null;
  const mainMoved = mainSha !== verifiedBase;
  if (!mainMoved) {
    combinedTree = treeOf(mainRepo, tip, git);
    if (verifiedTree && combinedTree !== verifiedTree) {
      return { ok: false, reason: 'tip-tree-mismatch', message: `the live tip's tree ${String(combinedTree).slice(0, 12)} ≠ the verified tree ${String(verifiedTree).slice(0, 12)}` };
    }
  } else {
    const reb = rebaseInThrowaway({ mainRepo, ticket, tip, scratchRoot, git });
    if (!reb.ok) {
      if (reb.conflict) return { ok: false, reason: 'conflict', conflict: reb.conflict, message: `rebase onto main conflicted in: ${reb.conflict.join(', ')} — run \`ticket-branch.mjs sync\` in the lane, resolve, re-verify, then land` };
      return { ok: false, reason: 'tool-error', message: reb.error };
    }
    throwaway = reb;
    combinedTree = reb.tree;
    // Three-way: disjoint → land-check; overlap → fresh HOLDS required.
    const ticketFiles = new Set(diffNames(mainRepo, verifiedBase, tip, git) || []);
    const mainFiles = new Set(diffNames(mainRepo, verifiedBase, mainSha, git) || []);
    const overlap = [...ticketFiles].filter((f) => mainFiles.has(f));
    if (overlap.length) {
      reb.cleanup();
      return { ok: false, reason: 'fresh-holds-required', overlap, message: `main moved and touched this ticket's files (${overlap.join(', ')}) — a fresh clean-room HOLDS bound to the rebased tip is required (file-disjointness is not proof)` };
    }
    // disjoint → land-check bound to the combined tree
    const lc = runLandCheck({ worktree: reb.worktree, mainRepo, orchardRoot, reproTest, cases: Array.isArray(holds.cases) ? holds.cases : [] });
    landCheckEntry = { tree: combinedTree, base: mainSha, at: new Date().toISOString(), results: lc.results || [], ok: !!lc.ok };
    if (!lc.ok) {
      reb.cleanup();
      return { ok: false, reason: 'land-check-red', landCheck: landCheckEntry, message: `the land-check on the combined tree failed — a fresh clean-room HOLDS on the rebased tip is required` };
    }
  }

  // ── Step 4: squash ──
  const landCheckId = landCheckEntry ? `${mainSha.slice(0, 12)}→${combinedTree.slice(0, 12)}` : 'none';
  const msg = squashMessage({ ticket, title, runId: holds.run_id, branchTip: tip, landCheckId });
  const ct = runGit(mainRepo, ['commit-tree', combinedTree, '-p', mainSha, '-m', msg], { git });
  if (ct.status !== 0) { if (throwaway) throwaway.cleanup(); return { ok: false, reason: 'tool-error', message: `commit-tree failed: ${(ct.stderr || '').trim()}` }; }
  const squashSha = ct.stdout.trim();

  // Re-check the squash diff for board-STATE paths (--no-verify bypasses pre-commit; land re-checks).
  const squashPaths = diffNames(mainRepo, mainSha, squashSha, git) || [];
  const stateBad = squashPaths.filter(isBoardStatePath);
  if (stateBad.length) { if (throwaway) throwaway.cleanup(); return { ok: false, reason: 'board-state-in-squash', paths: stateBad, message: `the squash changes board-STATE paths that are never branch content: ${stateBad.join(', ')}` }; }

  // ARCH-023 raw-object scan over main..squash.
  const scan = rawObjectScan({ mainRepo, mainSha, squashSha, orchardRoot });
  if (!scan.ok) { if (throwaway) throwaway.cleanup(); return { ok: false, reason: 'leak-in-squash', message: `the ARCH-023 raw-object scan over main..squash found a leak — refusing to land`, scanOut: String(scan.out || '').slice(0, 800) }; }

  // ── Step 5: preflight main under the file-lock ──
  const pf = preflightMainTree({ mainRepo, paths: squashPaths, git });
  if (!pf.ok) { if (throwaway) throwaway.cleanup(); return { ok: false, reason: 'dirty-overlap', obstructions: pf.obstructions, message: `the main checkout has obstructions on the paths this land touches: ${pf.obstructions.map((o) => `${o.path} (${o.state})`).join(', ')}` }; }
  if (typeof checkPathsFree === 'function') {
    const free = checkPathsFree({ paths: squashPaths });
    if (free && free.ok === false) { if (throwaway) throwaway.cleanup(); return { ok: false, reason: 'dirty-overlap', message: `a live lane holds a FEAT-129 lock on a path this land touches${free.holder ? ` (${JSON.stringify(free.holder)})` : ''}` }; }
  }

  // ── Journal BEFORE publishing (recovery anchor) ──
  const pending = { type: 'land', ticket, repo: mainRepo, squashSha, base: mainSha, combinedTree, done: false };
  if (journalPath) appendJournal(journalPath, pending);

  // ── Step 6: publish — merge --ff-only is the CAS ──
  if (typeof _beforePublish === 'function') { try { _beforePublish({ attemptsLeft, mainSha, squashSha }); } catch { /* test seam */ } }
  // IV r1 finding 5 — a pending entry this attempt superseded (it never published) is CLOSED with a
  // rollback before any restart, so reconcile never sees it as an interrupted land. Only written when
  // main is provably NOT the squash (a published squash stays pending for reconcile to complete).
  const supersede = (why) => {
    if (!journalPath) return;
    if (revParse(mainRepo, 'refs/heads/main', git) === squashSha) return;
    appendJournal(journalPath, { type: 'land-rollback', ticket, forSquash: squashSha, reason: `superseded: ${why}; the squash was never published` });
  };
  const mainNow = revParse(mainRepo, 'refs/heads/main', git);
  if (mainNow !== mainSha) {
    // lost race before publish — restart from step 2
    if (throwaway) throwaway.cleanup();
    supersede('main moved before publish (lost race)');
    if (attemptsLeft > 0) return landAttempt({ mainRepo, ticket, scratchRoot, journalPath, git, orchardRoot, holds, title, reproTest, runLandCheck, rawObjectScan, checkPathsFree, tipRef, attemptsLeft: attemptsLeft - 1 , _beforePublish });
    return { ok: false, reason: 'cas-lost', message: `main moved during land and the restart budget is exhausted` };
  }
  const pub = runGit(mainRepo, ['merge', '--ff-only', squashSha], { git });
  if (pub.status !== 0) {
    if (throwaway) throwaway.cleanup();
    supersede('merge --ff-only refused');
    if (attemptsLeft > 0) return landAttempt({ mainRepo, ticket, scratchRoot, journalPath, git, orchardRoot, holds, title, reproTest, runLandCheck, rawObjectScan, checkPathsFree, tipRef, attemptsLeft: attemptsLeft - 1 , _beforePublish });
    return { ok: false, reason: 'cas-lost', message: `git merge --ff-only lost the race and the restart budget is exhausted: ${(pub.stderr || '').trim()}` };
  }

  // ── done: journal the accounted move ──
  // IV r1 finding 6 — an OVERLAY of exactly this land's effect (main → squash, and the reflog entry the
  // ff-merge wrote), taken AFTER the throwaway worktree is gone. Never a full baseline: any foreign drift
  // that appeared during the land (a racer on main, a hand-written ref) stays visible to the next check.
  if (throwaway) throwaway.cleanup();
  if (journalPath) {
    // IV r2 adjudication — record main AS THE SQUASH this land published (never a re-read value, which
    // would absorb a foreign write racing in after publication), then re-read main: a difference is
    // post-publish drift — the overlay leaves it visible to the ledger and the land reports the alarm.
    const snapshot = withMainAs(refLedgerSnapshot(mainRepo, { git }), squashSha);
    appendOverlay(journalPath, { type: 'land', ticket, snapshot, refs: ['refs/heads/main'], accountReflog: [squashSha], extra: { squashSha, base: mainSha, done: true } });
  }
  const mainAfter = revParse(mainRepo, 'refs/heads/main', git);
  if (mainAfter !== squashSha) return { ok: false, reason: 'post-publish-drift', published: true, ticket, squashSha, mainNow: mainAfter, message: `the land published ${squashSha.slice(0, 12)}, but refs/heads/main is now ${String(mainAfter).slice(0, 12)}: a foreign write moved main after publication; the ref ledger alarms and blocks further lands until the user clears it` };
  return { ok: true, ticket, squashSha, base: mainSha, landedTree: combinedTree, mainMoved, landCheck: landCheckEntry, branchTip: tip, runId: holds.run_id, message: LAND_COMPLETED_MESSAGE };
}

/**
 * What a land's (or reconcile's) "completed" claims, and no more (IV r4 adjudication, RESCOPE): the
 * ff-only publish succeeded and main equalled the squash when re-read. A move of main after that final
 * check is the turn-end ref ledger's to report (its alarm blocks further lands), not land's.
 */
export const LAND_COMPLETED_MESSAGE = 'completed: the publish succeeded and main equalled the squash when re-read. A move of main after this check is reported by the turn-end ledger alarm, not by land.';

/** A snapshot whose refs/heads/main is forced to `sha` (IV r2: an overlay records what the HOST published, not a re-read). */
function withMainAs(snapshot, sha) {
  return { ...snapshot, refs: { ...(snapshot && snapshot.refs ? snapshot.refs : {}), 'refs/heads/main': { oid: sha, symref: null } } };
}

/* ─────────────────────────── reconcile / recover (step 6 recovery) ─────────────────────────── */

/**
 * Reconcile every pending (done:false) land entry in the journal against the CURRENT main, on server
 * start and before any land. For each:
 *   · main == squash and the checkout matches  → mark done;
 *   · main == squash and the checkout does NOT  → alarm (user runs `ticket-branch.mjs recover`);
 *   · main == old base                          → roll the entry back (it never published).
 * Returns { reconciled:[{ticket, squashSha, outcome}], alarms:[…] }. Pure apart from a done-marker /
 * rollback journal append (never a ref write).
 */
export function reconcileLand({ mainRepo, journalPath, git = 'git', journal = null } = {}) {
  const entries = journal || readJournal(journalPath);
  // A land is settled iff a later done:true (or a rollback) names its squash.
  const settled = new Set();
  for (const e of entries) {
    if (e && e.type === 'land' && e.done === true && typeof e.squashSha === 'string') settled.add(e.squashSha);
    if (e && e.type === 'land-rollback' && typeof e.forSquash === 'string') settled.add(e.forSquash);
  }
  // The journal is one host-global file: an entry that names its repo (`repo`, written since IV r1) is
  // reconciled only against THAT repo, never against another project's main.
  const rp = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  const me = mainRepo ? rp(mainRepo) : null;
  const pending = entries.filter((e) => e && e.type === 'land' && e.done === false && typeof e.squashSha === 'string' && !settled.has(e.squashSha) && (!e.repo || rp(e.repo) === me));
  const reconciled = []; const alarms = [];
  const mainSha = revParse(mainRepo, 'refs/heads/main', git);
  // An unreadable repo is not evidence about any land: report it, alarm nothing, touch nothing.
  if (!mainSha) return { reconciled, alarms, pending: pending.length, error: `cannot read refs/heads/main in ${mainRepo}` };
  for (const p of pending) {
    if (mainSha === p.squashSha) {
      // published; did the checkout settle? (worktree matches HEAD tree)
      const clean = runGit(mainRepo, ['diff', '--quiet'], { git }).status === 0 && runGit(mainRepo, ['diff', '--cached', '--quiet'], { git }).status === 0;
      if (clean) {
        // The same OVERLAY a finished land writes (main → squash, its reflog entry accounted).
        if (journalPath) { const snapshot = withMainAs(refLedgerSnapshot(mainRepo, { git }), p.squashSha); appendOverlay(journalPath, { type: 'land', ticket: p.ticket, snapshot, refs: ['refs/heads/main'], accountReflog: [p.squashSha], extra: { squashSha: p.squashSha, base: p.base, done: true, reconciled: true } }); }
        // IV r2 adjudication (same rule as the land path) — re-read main after recording it as the squash:
        // a foreign write between the checkout check and the overlay is post-publish drift, never "completed".
        const mainAfter = revParse(mainRepo, 'refs/heads/main', git);
        if (mainAfter !== p.squashSha) alarms.push({ ticket: p.ticket, squashSha: p.squashSha, reason: `post-publish-drift: the land's squash was published, but refs/heads/main is now ${String(mainAfter).slice(0, 12)} (a foreign write after the checkout check); the ref ledger alarms until the user clears it` });
        else reconciled.push({ ticket: p.ticket, squashSha: p.squashSha, outcome: 'completed', message: LAND_COMPLETED_MESSAGE });
      }
      else { alarms.push({ ticket: p.ticket, squashSha: p.squashSha, reason: 'main == squash but the checkout does not match — run `ticket-branch.mjs recover`' }); }
    } else if (mainSha === p.base) {
      if (journalPath) appendJournal(journalPath, { type: 'land-rollback', ticket: p.ticket, forSquash: p.squashSha, reason: 'main never advanced past the pre-publish base; the squash was never published' });
      reconciled.push({ ticket: p.ticket, squashSha: p.squashSha, outcome: 'rolled-back' });
    } else {
      alarms.push({ ticket: p.ticket, squashSha: p.squashSha, reason: `main is at ${String(mainSha).slice(0, 12)}, neither the squash nor the pre-publish base — manual review` });
    }
  }
  return { reconciled, alarms, pending: pending.length };
}

/**
 * IV r1 finding 8 — Plan §2 step 6: "on server start, and before any land, a journal entry with no
 * `done` is reconciled". The BOOT half: index.ts calls exactly this, deferred off the boot path
 * (setImmediate) so it never blocks startup. Best-effort and total: one project's failure is recorded
 * and the rest still run; it never throws. `projects` = [{ id, hostPath }] of branch-mode projects.
 * Returns { results:[{ id, ok, reconciled?, alarms?, error? }] }.
 */
export function reconcileLandsAtBoot({ projects = [], journalPath, git = 'git', log = () => {} } = {}) {
  const results = [];
  for (const p of Array.isArray(projects) ? projects : []) {
    try {
      if (!p || !p.hostPath || !journalPath) { results.push({ id: p && p.id, ok: false, error: 'no hostPath/journal' }); continue; }
      const r = reconcileLand({ mainRepo: p.hostPath, journalPath, git });
      results.push({ id: p.id, ok: !r.error, reconciled: r.reconciled, alarms: r.alarms, ...(r.error ? { error: r.error } : {}) });
      if (r.reconciled.length || r.alarms.length) log(`[orchard] FEAT-191: boot reconcile ${p.id}: ${r.reconciled.length} reconciled, ${r.alarms.length} alarm(s)${r.alarms.length ? ` — ${r.alarms.map((a) => a.reason).join('; ')}` : ''}`);
    } catch (e) {
      results.push({ id: p && p.id, ok: false, error: String((e && e.message) || e) });
    }
  }
  return { results };
}

/* ─────────────────────────── the main-integrity audit (review #9, reader-migrated) ─────────────────────────── */

export { accountMainReflog, readMainReflog } from './ref-ledger.mjs';
