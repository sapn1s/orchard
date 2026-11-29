/**
 * branch-binding-store.ts — FEAT-191. The HOST's record of each branch-mode session's binding
 * (which ticket, which worktree). This is the authority the three guard layers read from; it is
 * NEVER the agent's claim. Only the host sets it, keyed by the session id the runtime declares.
 *
 * Phase 2 (the worktree lifecycle) creates `refs/heads/ticket/<ID>` + the linked worktree and then
 * calls `setBranchBinding(sessionId, …)` BEFORE the session starts, so the runtime injects the env
 * markers and the decide route / hooks resolve the binding. In Phase 1 the store + API + the
 * runtime/route/hook consumers exist and are unit-tested; nothing SETS a binding until Phase 2,
 * so branch mode is inert (default off) until then.
 *
 * DURABLE, host-owned (FEAT-191 Phase 5 — resume safety). The binding was in-memory only until
 * phase 4; that lost a RESUMED branch-mode session its binding (opts.firstPrompt carries no Dispatch
 * line on resume) and ANY restart orphaned every worktree lane — so ORCHARD_AGENT/ORCHARD_TICKET and
 * the shim binding vanished while cwd was still the worktree, and the guards fell through to the
 * plain grant (a safety hole). The fix: persist the session→binding fact to a host-owned state file
 * under dataDir() (`ticket-branch-bindings.json`) — a dir the AGENT cannot write (outside the
 * worktree/project) — keyed by the session id the host declares. It is re-established on resume and
 * after a server restart (loadPersistedBindings / lazy per-session resolve).
 *
 * ARCH-010 — one owner, one authority. The DURABLE FILE is the authority for session→binding; the
 * in-memory Map is its write-through cache, repopulated from the file after a restart. git worktree
 * state is the cross-check: a restored entry is honoured ONLY while `git` confirms the recorded
 * worktree is still checked out on `ticket/<ID>` (else it is dropped — fail closed), so a stale or
 * forged file entry can never restore a bogus binding. The session→ticket fact genuinely cannot be
 * re-derived from git alone (git knows ticket→worktree, not which SESSION owns it), which is why it
 * is persisted rather than recomputed; the worktree realpaths inside it ARE re-validated.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { dataDir } from '../lib/paths.ts';
import type { BranchBinding } from '../../scripts/lib/agent-git-policy.mjs';

export type { BranchBinding };

const store = new Map<string, BranchBinding>();
/** session ids whose durable entry we already tried to resolve (so a miss does not re-read forever). */
const resolved = new Set<string>();

/** The host-owned durable store file (under dataDir() — the agent cannot write it). */
export function branchBindingsFile(): string {
  return path.join(dataDir(), 'ticket-branch-bindings.json');
}

/** Read the durable file as a session-id→binding map (missing / malformed → {}). */
function readPersisted(): Record<string, BranchBinding> {
  try {
    const obj = JSON.parse(fs.readFileSync(branchBindingsFile(), 'utf8')) as unknown;
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, BranchBinding>) : {};
  } catch { return {}; }
}

/** Write the durable file atomically-ish (tmp + rename). Host-only; never on the agent path. */
function writePersisted(map: Record<string, BranchBinding>): void {
  const f = branchBindingsFile();
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(map, null, 2));
    fs.renameSync(tmp, f);
  } catch { /* best-effort: a durable-store write failure must not crash the live path */ }
}

/**
 * Validate a persisted binding against git GROUND TRUTH before it is restored: the recorded worktree
 * must still exist and be the worktree checked out on `ticket/<ID>` (a symref to refs/heads/ticket/<ID>),
 * OR be detached with its recorded git-dir still resolving (mid rebase/cherry-pick sequencer). Fail
 * closed (false) on anything unresolved, so a stale/forged entry is never honoured. `git` is the binary.
 */
export function bindingStillValid(binding: BranchBinding | null, git = 'git'): boolean {
  if (!valid(binding)) return false;
  const wt = binding.worktree;
  try { if (!fs.statSync(wt).isDirectory()) return false; } catch { return false; }
  const run = (args: string[]) => spawnSync(git, ['-C', wt, ...args], { encoding: 'utf8', timeout: 10000 });
  const sym = run(['symbolic-ref', '-q', 'HEAD']);
  if ((sym.status ?? 1) === 0) {
    return String(sym.stdout || '').trim() === `refs/heads/ticket/${binding.ticket}`;
  }
  // Detached HEAD (a sequencer in progress): accept only if the recorded git-dir still resolves to
  // the same linked worktree admin dir.
  if (!binding.gitDir) return false;
  const gd = run(['rev-parse', '--absolute-git-dir']);
  if ((gd.status ?? 1) !== 0) return false;
  let a = String(gd.stdout || '').trim(); let b = binding.gitDir;
  try { a = fs.realpathSync(a); } catch { /* keep */ }
  try { b = fs.realpathSync(b); } catch { /* keep */ }
  return !!a && a === b;
}

/** Validate the shape the host must provide (ticket + worktree are load-bearing; the rest optional). */
function valid(b: unknown): b is BranchBinding {
  if (!b || typeof b !== 'object') return false;
  const o = b as Record<string, unknown>;
  return typeof o.ticket === 'string' && !!o.ticket && typeof o.worktree === 'string' && !!o.worktree;
}

/**
 * HOST-ONLY: record a session's branch binding. Returns true when stored, false when the shape is
 * invalid (fail closed — a malformed binding leaves the session with no branch mode, i.e. refused).
 */
export function setBranchBinding(sessionId: string | null | undefined, binding: BranchBinding): boolean {
  if (typeof sessionId !== 'string' || !sessionId || !valid(binding)) return false;
  const b: BranchBinding = {
    ticket: binding.ticket,
    worktree: binding.worktree,
    gitDir: binding.gitDir ?? null,
    commonDir: binding.commonDir ?? null,
    mainWorktree: binding.mainWorktree ?? null,
  };
  store.set(sessionId, b);
  resolved.add(sessionId);
  // Write through to the durable host-owned store so a resume / restart re-establishes it.
  const map = readPersisted(); map[sessionId] = b; writePersisted(map);
  return true;
}

/**
 * The binding for a session, or null. On a cache miss (a resumed / post-restart session the in-memory
 * Map never saw) it resolves ONCE from the durable file, validating against git ground truth — a
 * worktree no longer on `ticket/<ID>` is NOT restored (fail closed). `git` lets the suite pass a
 * shim-free binary; the live path uses PATH git.
 */
export function getBranchBinding(sessionId: string | null | undefined, { git = 'git' }: { git?: string } = {}): BranchBinding | null {
  if (typeof sessionId !== 'string' || !sessionId) return null;
  const hit = store.get(sessionId);
  if (hit) return hit;
  if (resolved.has(sessionId)) return null;
  resolved.add(sessionId);
  const persisted = readPersisted()[sessionId] ?? null;
  if (persisted && bindingStillValid(persisted, git)) { store.set(sessionId, persisted); return persisted; }
  return null;
}

/**
 * Re-establish every durable binding into the in-memory cache (server start / explicit resume),
 * validating each against git and dropping (removing from the durable file) any whose worktree no
 * longer exists or is no longer on its ticket branch. Returns { restored, dropped } session-id lists.
 */
export function loadPersistedBindings({ git = 'git' }: { git?: string } = {}): { restored: string[]; dropped: string[] } {
  const map = readPersisted();
  const restored: string[] = []; const dropped: string[] = [];
  let changed = false;
  for (const [sid, b] of Object.entries(map)) {
    resolved.add(sid);
    if (bindingStillValid(b, git)) { store.set(sid, b); restored.push(sid); }
    else { delete map[sid]; dropped.push(sid); changed = true; }
  }
  if (changed) writePersisted(map);
  return { restored, dropped };
}

/** Drop a session's binding (lane end / worktree landed or abandoned) from the cache AND the file. */
export function clearBranchBinding(sessionId: string | null | undefined): void {
  if (typeof sessionId !== 'string' || !sessionId) return;
  store.delete(sessionId);
  resolved.delete(sessionId);
  const map = readPersisted();
  if (sessionId in map) { delete map[sessionId]; writePersisted(map); }
}

/* ─────────────────────────── one writer lane per ticket worktree (FEAT-191 C2) ───────────────────────────
 *
 * A ticket worktree has exactly ONE writer lane: a second fixer lane on the same ticket is refused
 * (memory concurrent-inplace-agents-race-git-index — two in-place agents race the git index). Verify
 * lanes never write the worktree (they verify the branch TIP in a clean room), so they never claim it.
 * The claim is process-local, which is correct: the host IS one process, and ARCH-010 keeps the fact
 * "which session writes which ticket's worktree" in exactly this one place.
 */
const writers = new Map<string, string>(); // ticket -> owning sessionId

/** Claim ticket's single writer slot for `sessionId`. Returns false if ANOTHER session already holds it. */
export function acquireTicketWriter(ticket: string | null | undefined, sessionId: string | null | undefined): boolean {
  if (typeof ticket !== 'string' || !ticket || typeof sessionId !== 'string' || !sessionId) return false;
  const held = writers.get(ticket);
  if (held && held !== sessionId) return false;
  writers.set(ticket, sessionId);
  return true;
}

/** The session currently holding ticket's writer slot, or null. */
export function ticketWriter(ticket: string | null | undefined): string | null {
  if (typeof ticket !== 'string' || !ticket) return null;
  return writers.get(ticket) ?? null;
}

/** Release ticket's writer slot IFF `sessionId` is the holder (lane end / land / abandon). */
export function releaseTicketWriter(ticket: string | null | undefined, sessionId: string | null | undefined): void {
  if (typeof ticket === 'string' && ticket && writers.get(ticket) === sessionId) writers.delete(ticket);
}

/**
 * Test seam: clear the IN-MEMORY cache only (Map + writers + resolved-set) — this SIMULATES A
 * RESTART, leaving the durable file so getBranchBinding/loadPersistedBindings re-establish from it.
 */
export function _clearBranchBindingStore(): void { store.clear(); writers.clear(); resolved.clear(); }

/** Test seam: also remove the durable file (a full reset between test cases). */
export function _wipePersistedBindings(): void { try { fs.unlinkSync(branchBindingsFile()); } catch { /* absent */ } }

/**
 * Inject the branch-mode env markers for a session's subprocess env. Pure: returns a new env object;
 * a null binding returns the env unchanged, so a non-branch session is byte-identical to before.
 * The hooks (reference-transaction-check, branch-precommit-check) read ORCHARD_AGENT/ORCHARD_TICKET.
 */
export function applyBranchBindingEnv<T extends Record<string, string | undefined>>(env: T, binding: BranchBinding | null): T {
  if (!binding) return env;
  return { ...env, ORCHARD_AGENT: '1', ORCHARD_TICKET: binding.ticket };
}
