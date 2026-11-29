/**
 * ref-accounting.mjs — FEAT-191: WHO moved a ref. The ref ledger (ref-ledger.mjs) must alarm only on
 * a ref change that came from an AGENT process; a ref change the USER made (a commit to main from
 * their terminal, a fetch, a branch switch, a git-panel commit) is routine and must be ACCOUNTED.
 *
 * The plan's "actor=user recorded by the hook" (review #9). It is decided STRUCTURALLY, from where
 * the git process sits in the OS process tree — never from an env var the agent controls alone:
 *
 *   The host-owned reference-transaction checker runs, in the COMMITTED state of every transaction
 *   (scripts/reference-transaction-check.mjs, exec'd by the installed hook), and classifies the
 *   process that ran the transaction by walking ITS OWN ancestry through /proc:
 *     · agent   — ORCHARD_AGENT/… set in the checker's env, OR ANY ancestor's INITIAL environment
 *                 (/proc/<pid>/environ — fixed at exec, so `env -u ORCHARD_AGENT git …`, `env -i`
 *                 or `unset` in a child shell cannot rewrite it) carries an Orchard session marker,
 *                 OR any ancestor runs in a `claude-station-host-*.scope` (a survival-on session
 *                 scope; the cgroup survives reparenting, so a setsid/double-fork escape is caught);
 *     · user    — none of the above, and no ancestor in an Orchard cgroup (the user's terminal);
 *                 or the server's user-gated git panel, proven by a host-sealed panel token bound
 *                 to the server's (pid, start time) AND that pid being the git process's direct
 *                 non-git parent (an agent cannot become a child of the server);
 *     · host    — an Orchard-cgroup ancestor (the claude-station service) with no valid panel token:
 *                 host transactions (land, abandon, reconcile) journal their own exact overlays;
 *     · unknown — /proc unreadable, an ancestor vanished mid-walk, the walk did not terminate, or a
 *                 panel token that does not verify. FAILS TOWARD ALARM: never accounted.
 *   Only `user` is ever accounted. Every classification is journaled (diagnostics), sealed.
 *
 * The journal is HOST-OWNED: `<dataDir>/orchard-ref-accounting/user-ref-journal.jsonl`, outside the
 * scratch root and every worktree, refused to a branch-mode session's Edit/Write/NotebookEdit and to
 * its Bash write forms (agent-git-policy decideTicketWrite + claude-runtime), and every entry is
 * HMAC-sealed with a key in the same dir (0600) — a hand-appended line verifies as nothing. The
 * location is baked into the hook at install time; readers resolve it from their own dataDir (the
 * service and the user share the default one). A mismatch means no user entries → alarms (fail-safe).
 *
 * An accounted user transition is replayed onto the ledger baseline as an OVERLAY that applies only
 * when its recorded OLD value equals the journaled baseline value (`expect`): a user commit on top of
 * an earlier unaccounted (agent) move of the same ref does NOT launder that move. A user commit to
 * main also accounts its own reflog IDENTITY LINE (the IV r1 finding 3 anchor), not merely its oid.
 *
 * RESIDUALS (same class as caller-provenance.ts / FEAT-164 seals, named on purpose):
 *   · an agent that DELIBERATELY leaves its process tree AND its cgroup — `systemd-run --user` (a new
 *     unit under the user manager), at/cron, or a relay through a process outside Orchard —
 *     classifies as the user. So does a double-fork escape in SURVIVAL-OFF dev mode (no host scope,
 *     server not in an Orchard cgroup). Careless agents do not do this; it is detection-free.
 *   · a same-uid process that reads the seal key can forge a sealed entry.
 *   · git operations that bypass the hook (`-c core.hooksPath=`, direct `.git/refs` writes,
 *     reflog-only updates) produce NO entry, so they stay detection-only and ALARM.
 *   · server git spawned through an intermediary (`gh repo create --push`) is not a direct child of
 *     the server: unknown → alarm. The git panel's "open terminal" is a server descendant → host.
 */
import { spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { mainReflogEntries, worktreeHeadsWithRebase } from './ref-ledger.mjs';

/** Env vars that mark an Orchard agent session process (claude: ORCHARD_SESSION; both runtimes: the shim dir). */
export const AGENT_ENV_MARKERS = Object.freeze(['ORCHARD_AGENT', 'ORCHARD_TICKET', 'ORCHARD_SESSION', 'ORCHARD_GIT_SHIM_DIR']);
export const ACCOUNTING_DIRNAME = 'orchard-ref-accounting';
export const PANEL_TOKEN_ENV = 'ORCHARD_GIT_PANEL';
const SEAL_DOMAIN = 'orchard-feat191-ref-accounting-v1';
const PANEL_DOMAIN = 'orchard-feat191-git-panel-v1';
const ZERO = /^0+$/;

/** The host data dir, resolved exactly as src/lib/paths.ts dataDir() does. */
export function hostDataDir(env = process.env) {
  if (env.CLAUDE_STATION_DATA && env.CLAUDE_STATION_DATA.trim()) return path.resolve(env.CLAUDE_STATION_DATA);
  const base = env.XDG_DATA_HOME && env.XDG_DATA_HOME.trim() ? path.resolve(env.XDG_DATA_HOME) : path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'claude-station');
}
/** The host-owned accounting dir (journal + seal key). */
export function refAccountingDir(env = process.env) { return path.join(hostDataDir(env), ACCOUNTING_DIRNAME); }
export function userJournalPath(dir) { return path.join(dir, 'user-ref-journal.jsonl'); }
export function accountingKeyPath(dir) { return path.join(dir, 'ref-accounting.key'); }

export function readAccountingKey(dir) {
  try {
    const hex = fs.readFileSync(accountingKeyPath(dir), 'utf8').trim();
    return /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null;
  } catch { return null; }
}
/** Create the key if absent (exclusive create, 0600; a concurrent creator reads the winner's). */
export function ensureAccountingKey(dir) {
  const k = readAccountingKey(dir);
  if (k) return k;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.writeFileSync(accountingKeyPath(dir), crypto.randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' }); }
  catch (e) { if (!e || e.code !== 'EEXIST') throw e; }
  const k2 = readAccountingKey(dir);
  if (!k2) throw new Error(`ref-accounting key at ${accountingKeyPath(dir)} is unreadable or malformed`);
  return k2;
}

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
function macOf(key, entry) {
  const { seal: _drop, ...body } = entry;
  return crypto.createHmac('sha256', key).update(`${SEAL_DOMAIN}\0${canonical(body)}`).digest('hex');
}
export function sealEntry(key, entry) { return { ...entry, seal: macOf(key, entry) }; }
export function entrySealValid(key, entry) {
  if (!key || !entry || typeof entry.seal !== 'string' || !/^[0-9a-f]{64}$/.test(entry.seal)) return false;
  const want = Buffer.from(macOf(key, entry), 'hex');
  const got = Buffer.from(entry.seal, 'hex');
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/* ───────────────────────── process ancestry (the structural provenance) ───────────────────────── */

/** One process's facts from /proc, or null when its stat/cgroup cannot be read (vanished / no /proc). */
export function procInfo(pid, procRoot = '/proc') {
  let stat; let cgroup;
  try { stat = fs.readFileSync(`${procRoot}/${pid}/stat`, 'utf8'); } catch { return null; }
  try { cgroup = fs.readFileSync(`${procRoot}/${pid}/cgroup`, 'utf8'); } catch { return null; }
  const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  const ppid = Number(rest[1]);
  const start = rest[19] || null;
  if (!Number.isFinite(ppid)) return null;
  let environ = null;   // null = unreadable (e.g. systemd --user is non-dumpable) — not itself a verdict
  try { environ = fs.readFileSync(`${procRoot}/${pid}/environ`, 'latin1').split('\0').filter(Boolean).map((kv) => kv.split('=')[0]); } catch { environ = null; }
  let exe = null;
  try { exe = fs.readlinkSync(`${procRoot}/${pid}/exe`); } catch { exe = null; }
  return { pid, ppid, start, cgroup, environ, exe };
}

const HOST_SCOPE = /claude-station-host-[A-Za-z0-9_-]+\.scope/;
const ORCHARD_CGROUP = /claude-station/;
function isGitProcess(info) {
  const e = info && info.exe ? info.exe.replace(/ \(deleted\)$/, '') : '';
  return path.basename(e) === 'git' || e.includes('/git-core/');
}

/** Mint the server's git-panel token (index.ts git routes run git with it, AFTER requireUserCaller). */
export function mintPanelToken({ accountingDir, pid = process.pid, procRoot = '/proc' } = {}) {
  const key = ensureAccountingKey(accountingDir);
  const me = procInfo(pid, procRoot);
  if (!me || !me.start) return null;
  const mac = crypto.createHmac('sha256', key).update(`${PANEL_DOMAIN}\0${pid}\0${me.start}`).digest('hex');
  return `v1.${pid}.${me.start}.${mac}`;
}
function verifyPanelToken(token, chain, accountingDir) {
  const m = /^v1\.(\d+)\.(\d+)\.([0-9a-f]{64})$/.exec(String(token || ''));
  if (!m) return { ok: false, why: 'malformed panel token' };
  const key = readAccountingKey(accountingDir);
  if (!key) return { ok: false, why: 'no accounting key to verify the panel token' };
  const want = Buffer.from(crypto.createHmac('sha256', key).update(`${PANEL_DOMAIN}\0${m[1]}\0${m[2]}`).digest('hex'), 'hex');
  const got = Buffer.from(m[3], 'hex');
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return { ok: false, why: 'panel token seal does not verify' };
  // chain[0] is this checker (exec'd by the hook); skip the git process(es) that ran the transaction.
  let i = 1;
  while (i < chain.length && isGitProcess(chain[i])) i++;
  const inv = chain[i];
  if (i === 1 || !inv) return { ok: false, why: 'no git process between the checker and its invoker' };
  if (inv.pid !== Number(m[1]) || inv.start !== m[2]) return { ok: false, why: `the git process's invoker is pid ${inv.pid}, not the panel token's server pid ${m[1]}` };
  return { ok: true, why: `the user's git panel (server pid ${inv.pid}, a requireUserCaller-gated route)` };
}

/**
 * Classify the process running the current ref transaction. Pure over (env, /proc): `procRoot` is
 * injectable for the unit suite only; the installed hook always uses the real /proc.
 *   → { actor: 'user'|'agent'|'host'|'unknown', why, chain: [{pid, cgroup, exe}] }
 */
export function classifyRefActor({ pid = process.pid, env = process.env, procRoot = '/proc', accountingDir = null, maxHops = 256 } = {}) {
  const brief = (chain) => chain.map((c) => ({ pid: c.pid, exe: c.exe, cgroup: String(c.cgroup).split('\n').find((l) => l.startsWith('0::')) || String(c.cgroup).split('\n')[0] }));
  const own = AGENT_ENV_MARKERS.find((k) => env[k]);
  if (own) return { actor: 'agent', why: `${own} is set in the transaction's environment`, chain: [] };
  const chain = [];
  let p = pid;
  for (let hops = 0; ; hops++) {
    if (hops > maxHops) return { actor: 'unknown', why: `process ancestry deeper than ${maxHops} hops`, chain: brief(chain) };
    const info = procInfo(p, procRoot);
    if (!info) return { actor: 'unknown', why: `pid ${p} could not be read from ${procRoot} (vanished, or /proc unavailable)`, chain: brief(chain) };
    chain.push(info);
    if (HOST_SCOPE.test(info.cgroup)) return { actor: 'agent', why: `ancestor pid ${info.pid} runs in an Orchard session scope (${(HOST_SCOPE.exec(info.cgroup) || [''])[0]})`, chain: brief(chain) };
    const mk = info.environ ? AGENT_ENV_MARKERS.find((k) => info.environ.includes(k)) : null;
    if (mk) return { actor: 'agent', why: `ancestor pid ${info.pid} was started with ${mk} (an Orchard agent session)`, chain: brief(chain) };
    if (info.ppid === 0 || info.pid === 1) break;
    p = info.ppid;
  }
  if (env[PANEL_TOKEN_ENV]) {
    const v = verifyPanelToken(env[PANEL_TOKEN_ENV], chain, accountingDir);
    return v.ok ? { actor: 'user', why: v.why, chain: brief(chain) } : { actor: 'unknown', why: `${PANEL_TOKEN_ENV} present but invalid: ${v.why}`, chain: brief(chain) };
  }
  const orch = chain.find((c) => ORCHARD_CGROUP.test(c.cgroup));
  if (orch) return { actor: 'host', why: `ancestor pid ${orch.pid} runs in an Orchard cgroup (the server / a server-launched process); host transactions journal their own overlays`, chain: brief(chain) };
  return { actor: 'user', why: 'no Orchard agent session, session scope or Orchard cgroup in the process ancestry', chain: brief(chain) };
}

/* ───────────────────────── the committed-transaction record (writer) ───────────────────────── */

/** "<old> <new> <ref>" lines → [{ ref, oldValue, newValue }]. */
export function parseRefUpdates(stdin) {
  const out = [];
  for (const line of String(stdin || '').split('\n')) {
    if (!line.trim()) continue;
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    out.push({ ref: parts[parts.length - 1], newValue: parts[parts.length - 2], oldValue: parts.slice(0, parts.length - 2).join(' ') });
  }
  return out;
}
/** A raw hook value → the ledger's {oid, symref} form (null = absent). */
function valueToRef(v) {
  if (!v || ZERO.test(v)) return null;
  if (v.startsWith('ref:')) return { oid: null, symref: v.slice(4) };
  return { oid: v, symref: null };
}

function realOr(p) { try { return fs.realpathSync(p); } catch { return p; } }

/**
 * Build the overlay a USER transaction contributes: refs → new values (with `expect` = old values),
 * the worktree HEAD (only when the current HEAD is exactly what the transaction set), and, for a
 * main update, the identity line of main's reflog entry the transaction wrote.
 */
export function buildUserOverlay({ updates, worktree, git = 'git' }) {
  const refs = {}; const expect = {}; const heads = {}; const accountReflog = [];
  let headTouched = null;
  for (const u of updates) {
    if (u.ref === 'HEAD') { headTouched = u; continue; }
    if (!u.ref.startsWith('refs/')) continue;                       // pseudo-refs (AUTO_MERGE, ORIG_HEAD…) are not ledger refs
    const nv = valueToRef(u.newValue); const ov = valueToRef(u.oldValue);
    if (!nv && !ov) continue;                                      // a no-op delete of an absent ref
    if (nv && nv.symref) {
      // A symref update: record the ledger's {oid, symref} as for-each-ref reports it now, only if it
      // still names the target this transaction set.
      const r = spawnSync(git, ['-C', worktree, 'for-each-ref', '--format=%(objectname)%00%(symref)', u.ref], { encoding: 'utf8', timeout: 15000 });
      const [oid, sym] = String(r.stdout || '').split('\n')[0].split('\0');
      if (sym !== nv.symref) continue;
      refs[u.ref] = { oid: oid || null, symref: sym };
    } else refs[u.ref] = nv;
    expect[u.ref] = ov;
    if (u.ref === 'refs/heads/main' && nv && nv.oid) {
      const e = mainReflogEntries(worktree, { git }).find((x) => x.newOid === nv.oid);
      if (e) accountReflog.push(e.line);
    }
  }
  if (headTouched) {
    const heads0 = worktreeHeadsWithRebase(worktree, { git });
    const key = Object.keys(heads0).find((k) => realOr(k) === realOr(worktree));
    const cur = key ? heads0[key] : null;
    const nv = headTouched.newValue;
    const consistent = cur && (nv.startsWith('ref:') ? (!cur.detached && cur.branch === nv.slice(4)) : (cur.detached ? cur.head === nv : true));
    if (consistent) heads[key] = cur;
  }
  return { refs, expect, heads, accountReflog };
}

/**
 * THE committed-state record. Classifies the process, and journals ONE sealed entry into the
 * host-owned accounting journal: `{ actor, why, repo, worktree, updates, overlay? }` — an `overlay`
 * (and, for main, `sha`) ONLY when actor is 'user'. Returns the entry (or null when nothing to do).
 */
export function recordRefTransaction({ stdin, env = process.env, cwd = process.cwd(), commonDir, accountingDir, procRoot = '/proc', git = 'git', pid = process.pid } = {}) {
  if (!accountingDir || !commonDir) return null;
  const updates = parseRefUpdates(stdin).filter((u) => u.ref === 'HEAD' || u.ref.startsWith('refs/'));
  if (!updates.length) return null;
  const c = classifyRefActor({ pid, env, procRoot, accountingDir });
  const entry = {
    at: new Date().toISOString(), type: 'ref-transaction', actor: c.actor, why: c.why,
    repo: realOr(commonDir), worktree: realOr(cwd),
    updates: updates.map((u) => ({ ref: u.ref, old: u.oldValue, new: u.newValue })),
  };
  if (c.actor === 'user') {
    entry.overlay = buildUserOverlay({ updates, worktree: cwd, git });
    const main = updates.find((u) => u.ref === 'refs/heads/main' && !ZERO.test(u.newValue) && !u.newValue.startsWith('ref:'));
    if (main) entry.sha = main.newValue;
  } else {
    entry.chain = c.chain;
  }
  const key = ensureAccountingKey(accountingDir);
  const sealed = sealEntry(key, entry);
  fs.mkdirSync(accountingDir, { recursive: true, mode: 0o700 });
  fs.appendFileSync(userJournalPath(accountingDir), JSON.stringify(sealed) + '\n', { mode: 0o600 });
  return sealed;
}

/* ───────────────────────── readers ───────────────────────── */

function commonDirOf(repo, git = 'git') {
  const r = spawnSync(git, ['-C', repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', timeout: 15000 });
  return (r.status ?? 1) === 0 && r.stdout.trim() ? realOr(r.stdout.trim()) : null;
}

/**
 * The VERIFIED user entries for `repo` (sealed by the host key, actor 'user', this repo's common
 * dir). A torn/partial line, a wrong seal, another repo's entry, a non-user entry → ignored.
 */
export function readUserAccounting({ repo, env = process.env, accountingDir = null, git = 'git' } = {}) {
  const dir = accountingDir || refAccountingDir(env);
  const key = readAccountingKey(dir);
  if (!key) return [];
  const common = repo ? commonDirOf(repo, git) : null;
  if (!common) return [];
  let text; try { text = fs.readFileSync(userJournalPath(dir), 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (!e || e.actor !== 'user' || e.repo !== common || !e.overlay) continue;
    if (!entrySealValid(key, e)) continue;
    out.push(e);
  }
  return out;
}

/**
 * The ledger journal a detector reads: the host (scratch) journal with any UNSEALED user claim
 * dropped (`{actor:'user', sha}` is honoured only from the sealed host-owned accounting journal),
 * merged by time with the verified user entries for `repo`.
 */
export function mergeLedgerJournal(hostJournal, userEntries) {
  const host = (Array.isArray(hostJournal) ? hostJournal : []).filter((e) => !(e && e.actor === 'user' && 'sha' in e));
  const users = Array.isArray(userEntries) ? userEntries : [];
  if (!users.length) return host;
  const t = (e) => { const v = Date.parse(e && e.at); return Number.isFinite(v) ? v : -Infinity; };
  const out = []; let i = 0; let j = 0;
  while (i < host.length || j < users.length) {
    if (j >= users.length || (i < host.length && t(host[i]) <= t(users[j]))) out.push(host[i++]);
    else out.push(users[j++]);
  }
  return out;
}

/**
 * Branch-mode Bash guard (best-effort, like the FEAT-108 command-string hook): a command that names
 * the host-owned accounting dir together with a write form (a redirect, tee, sed -i, cp/mv/rm/
 * truncate/dd, or a node/python/perl/ruby interpreter that could write it) is refused. The seal is
 * the authoritative protection; this catches the careless/obvious form. → refusal text | null.
 */
export function accountingDirBashWriteRefusal(cmd, { ticket = null } = {}) {
  if (!cmd || !String(cmd).includes(ACCOUNTING_DIRNAME)) return null;
  const WRITE = /(?:>>?[^|&=]|\btee\b|\bsed\s+-i|\bcp\b|\bmv\b|\brm\b|\btruncate\b|\bdd\b|\bln\b|\bnode\b|\bpython3?\b|\bperl\b|\bruby\b)/;
  if (!WRITE.test(String(cmd))) return null;
  return `orchard: this Bash command is refused — it would write the HOST-OWNED ref-accounting journal (${ACCOUNTING_DIRNAME}) from a branch-mode session${ticket ? ` for ${ticket}` : ''} (FEAT-191). Only the host's git hook records which ref changes the user made.`;
}
