/**
 * FEAT-164 option A, grant binding (coordinator ruling after verify f8f4bf80) — the REPO
 * IDENTITY a git-write grant is given for.
 *
 * A grant used to attach to things an agent can change: the project id (timed grants) and
 * the row's hostPath (the standing grant's seal). Repointing the path, by an ungated PATCH,
 * a registry edit or a symlink swap, carried a live grant onto another repo. Now every grant
 * records, at grant time, the identity of the repo it was given for:
 *   { toplevel: realpath of the work-tree toplevel (or of the dir, if it is not a repo),
 *     commonDir: realpath of git's common dir (null for a non-repo dir) }
 * and the guard honours it only while the project's CURRENT path resolves to that same
 * identity. Any change, whether path, symlink target, re-init or moved .git, voids it by
 * construction. Unresolvable = null, and null never matches anything (fail closed).
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseRemote } from './remote-url.mjs';

function cleanGitEnv() {
  const env = { ...process.env };
  // An EMPTY value still counts as set for git; drop every repo-redirecting variable.
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_CEILING_DIRECTORIES']) delete env[k];
  return env;
}

function revParse(dir, flag, git) {
  try {
    const r = spawnSync(git, ['-C', dir, 'rev-parse', '--path-format=absolute', flag], { encoding: 'utf8', timeout: 5000, env: cleanGitEnv() });
    const line = (r.status ?? 1) === 0 ? String(r.stdout).trim().split('\n')[0] : '';
    return line && path.isAbsolute(line) ? fs.realpathSync(line) : null;
  } catch { return null; }
}

/* ──────────────── BUG-297 round 7 (adjudication) — STRICT POSITIVE FILESYSTEM REPO VALIDATOR ────────────────
 * The r6 fs reader failed OPEN (unknown states defaulted to "valid repo"), which broke P2 five ways (EACCES /
 * dir config read as missing; `repositoryformatversion=abc`; `bare=fal`; a gitfile target without HEAD). The
 * adjudication (r7, final round) makes `fsRepoIdentityOf` a POSITIVE ALLOWLIST VALIDATOR (V1-V7): it returns a
 * non-null identity ONLY for a state inside the allowlist; EVERY other state — and every error path — returns
 * null, which means no grant match, which means `:ro`. The allowlist is a strict SUBSET of git's acceptance, so
 * "fs non-null ⇒ git accepts with the same toplevel/commonDir" (proven one-directionally by P-AGREE on git
 * 2.39 + 2.56). Still NO git spawn, NO cache, NO signature — so still cannot flap. `repoIdentityOf` (git spawn)
 * stays for NON-grant callers only (release, policy-cwd display). */

function euid() { try { return process.geteuid(); } catch { return -1; } }
function ownedByEuid(p) { try { return fs.lstatSync(p).uid === euid(); } catch { return false; } }      // V6
function isDirPath(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }

/* V3 — strip a trailing `#`/`;` comment OUTSIDE quotes; null on an unterminated quote / dangling escape. */
function codeBeforeComment(line) {
  let out = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '\\') { if (i + 1 >= line.length) return null; out += ch + line[i + 1]; i++; continue; }
      if (ch === '"') { inQ = false; out += ch; continue; }
      out += ch; continue;
    }
    if (ch === '"') { inQ = true; out += ch; continue; }
    if (ch === '#' || ch === ';') break;
    out += ch;
  }
  return inQ ? null : out;
}
/* V3 — a config VALUE (comment already stripped). `{ v }` or null. Unquoted: no `"`/`\`. Quoted: fully quoted,
 * only `\" \\ \n \t \b` escapes, nothing after the close. (Git-written values all fit; probed values do not.) */
function parseConfigValue(raw) {
  const s = raw.trim();
  if (s === '') return { v: '' };
  if (s[0] === '"') {
    let out = '', i = 1, closed = false;
    for (; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\\') { const n = s[i + 1]; if (n === '"') out += '"'; else if (n === '\\') out += '\\'; else if (n === 'n') out += '\n'; else if (n === 't') out += '\t'; else if (n === 'b') out += '\b'; else return null; i++; continue; }
      if (ch === '"') { closed = true; i++; break; }
      out += ch;
    }
    if (!closed || s.slice(i).trim() !== '') return null;
    return { v: out };
  }
  if (s.includes('"') || s.includes('\\')) return null;
  return { v: s };
}
/* V3 — strict whole-file parse of EVERY line → [{ section, key, value }] (section/key lowercased), or null.
 * Rejects `\` continuations, key-on-header lines, `[include]`/`[includeIf]`, legacy `[a.b]` headers, unbalanced
 * quotes, bad escapes — everything git interprets non-obviously. */
function parseConfigStrict(text) {
  if (text.includes('\0')) return null;
  const out = []; let section = null;
  for (const raw of text.split('\n')) {
    const code = codeBeforeComment(raw);
    if (code === null) return null;
    const t = code.trim();
    if (t === '') continue;
    const h = /^\[([a-z0-9-]+)(?:[ \t]+"(?:[^"\\\n]|\\["\\ntb])*")?\][ \t]*$/i.exec(t); // no dots (reject [a.b]); nothing after ]
    if (h) { section = h[1].toLowerCase(); continue; }
    const vm = /^([a-z][a-z0-9-]*)[ \t]*(?:=([\s\S]*))?$/i.exec(t);
    if (vm) {
      if (section === null) return null;
      if (vm[2] === undefined) { out.push({ section, key: vm[1].toLowerCase(), value: true }); continue; }
      const pv = parseConfigValue(vm[2]);
      if (pv === null) return null;
      out.push({ section, key: vm[1].toLowerCase(), value: pv.v });
      continue;
    }
    return null;
  }
  return out;
}
/* V2 — `config` must `lstat` as a regular file (or ENOENT = git-accepted missing); a dir/symlink/fifo, a read
 * error (EACCES), or non-UTF-8 → null. Returns the parsed entries, the string 'missing', or null. */
function readConfigFileStrict(file) {
  let st; try { st = fs.lstatSync(file); } catch (e) { return (e && e.code === 'ENOENT') ? 'missing' : null; }
  if (!st.isFile()) return null;
  let buf; try { buf = fs.readFileSync(file); } catch { return null; }
  let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return null; }
  return parseConfigStrict(text);
}
/* V4 — a git bool, exact spellings only (true|false|yes|no|on|off|1|0; flag=true; empty=false); else null. */
function boolVal(v) {
  if (v === true) return true;
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (s === '') return false;
  if (s === 'true' || s === 'yes' || s === 'on' || s === '1') return true;
  if (s === 'false' || s === 'no' || s === 'off' || s === '0') return false;
  return null;
}
/* V4 — repositoryformatversion: absent → 0; trimmed '0'|'1'; else null (01/0x0/-1/' 1'(=1)/abc). */
function versionVal(v) {
  if (v === undefined) return 0;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s === '0' ? 0 : s === '1' ? 1 : null;
}
/* V4/V5 — the identity-relevant config at `commonDir` (+ per-worktree `config.worktree` under worktreeConfig):
 * `{ bare, worktree }` or null. Duplicated identity keys → null; unknown/leniently-accepted values → null. */
function identityConfigStrict(commonDir, gitdir) {
  const read = (file) => {
    const parsed = readConfigFileStrict(file);
    if (parsed === null) return null;
    const entries = parsed === 'missing' ? [] : parsed;
    const core = {}, ext = {}, seen = new Set();
    for (const e of entries) {
      if (e.section === 'core' && (e.key === 'repositoryformatversion' || e.key === 'bare' || e.key === 'worktree')) { if (seen.has('c.' + e.key)) return null; seen.add('c.' + e.key); core[e.key] = e.value; }
      else if (e.section === 'core') { core[e.key] = e.value; }
      else if (e.section === 'extensions') { if (seen.has('e.' + e.key)) return null; seen.add('e.' + e.key); ext[e.key] = e.value; }
    }
    return { core, ext };
  };
  const c = read(path.join(commonDir, 'config'));
  if (c === null) return null;
  const fmt = versionVal(c.core.repositoryformatversion);
  if (fmt === null) return null;
  for (const [k, v] of Object.entries(c.ext)) {                                   // V5 extensions
    if (fmt === 0) { if (k !== 'worktreeconfig' || boolVal(v) === null) return null; }
    else if (k === 'objectformat') { const s = String(v).trim().toLowerCase(); if (s !== 'sha1' && s !== 'sha256') return null; }
    else if (k === 'refstorage') { const s = String(v).trim().toLowerCase(); if (s !== 'files' && s !== 'reftable') return null; }
    else if (k === 'worktreeconfig' || k === 'preciousobjects' || k === 'relativeworktrees') { if (boolVal(v) === null) return null; }
    else if (k === 'partialclone') { if (typeof v !== 'string' || v.trim() === '') return null; }
    else return null;
  }
  let bare = false, worktree = null;
  if ('bare' in c.core) { const b = boolVal(c.core.bare); if (b === null) return null; bare = b; }
  if ('worktree' in c.core) { if (typeof c.core.worktree !== 'string') return null; worktree = c.core.worktree; }
  if (boolVal(c.ext.worktreeconfig) === true) {                                   // per-worktree config.worktree
    const w = read(path.join(gitdir, 'config.worktree'));
    if (w === null) return null;
    if ('bare' in w.core) { const b = boolVal(w.core.bare); if (b === null) return null; bare = b; }
    if ('worktree' in w.core) { if (typeof w.core.worktree !== 'string') return null; worktree = w.core.worktree; }
  }
  return { bare, worktree };
}
/* V1 — HEAD is a regular file whose content is `ref: refs/<non-empty>` or a 40/64-hex oid. */
function headValid(gitdir) {
  const h = path.join(gitdir, 'HEAD');
  let st; try { st = fs.lstatSync(h); } catch { return false; }
  if (!st.isFile()) return false;
  let c; try { c = fs.readFileSync(h, 'utf8'); } catch { return false; }
  const t = c.trim();
  return /^ref:[ \t]+refs\/\S/.test(t) || /^[0-9a-f]{40}$/.test(t) || /^[0-9a-f]{64}$/.test(t);
}
/* Does a `.git` DIR look enough like a gitdir that git COMMITS to it (vs walking up)? HEAD + objects + refs. */
function looksLikeGitdir(gitdir) {
  try { return fs.existsSync(path.join(gitdir, 'HEAD')) && isDirPath(path.join(gitdir, 'objects')) && isDirPath(path.join(gitdir, 'refs')); } catch { return false; }
}
/* V1 + V6 — validate a COMMITTED gitdir chain → `{ commonDir, cfg }` or null. Every hop is checked. */
function validateGitdir(gitdir) {
  let st; try { st = fs.statSync(gitdir); } catch { return null; }
  if (!st.isDirectory() || st.uid !== euid()) return null;                        // V6 gitdir
  if (!headValid(gitdir)) return null;                                            // V1 HEAD
  let commonDir = gitdir;
  let cst; try { cst = fs.lstatSync(path.join(gitdir, 'commondir')); } catch { cst = null; }
  if (cst) {
    if (!cst.isFile()) return null;
    let cc; try { cc = fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8'); } catch { return null; }
    const body = cc.replace(/\n+$/, '');
    if (body === '' || body.includes('\n')) return null;                          // exactly one non-empty line
    let cds; try { cds = fs.realpathSync(path.resolve(gitdir, body.trim())); } catch { return null; }
    if (!isDirPath(cds) || !ownedByEuid(cds)) return null;                         // V6 common dir
    commonDir = cds;
  }
  if (!isDirPath(path.join(commonDir, 'objects')) || !isDirPath(path.join(commonDir, 'refs'))) return null; // V1
  const cfg = identityConfigStrict(commonDir, gitdir);
  if (cfg === null) return null;
  return { commonDir, cfg };
}
/* V1 — a `.git` GITFILE: a regular file whose content is EXACTLY one `gitdir: <path>` line → the target dir. */
function resolveGitfile(dotgit, d) {
  let content; try { content = fs.readFileSync(dotgit, 'utf8'); } catch { return null; }
  if (content.includes('\0')) return null;
  const body = content.replace(/\n+$/, '');
  if (body.includes('\n')) return null;
  const m = /^gitdir:[ \t]*(\S.*)$/.exec(body);
  if (!m) return null;
  let target; try { target = fs.realpathSync(path.resolve(d, m[1].trim())); } catch { return null; }
  return isDirPath(target) ? target : null;
}

/**
 * THE GRANT IDENTITY (BUG-297 round 7): the repo identity at `dir`, validated purely from the FILESYSTEM —
 *   { toplevel, commonDir } for a valid repo (commonDir never null), or `null` for ANY other state.
 * No git spawn, no cache, no catch→default-valid (V7). A `.git` dir that is not a recognizable gitdir (empty /
 * fake) → git walks up, so we keep walking; a gitfile, or a `.git` dir git would COMMIT to, that then fails
 * validation → null (git fatals), matching git one-directionally.
 */
export function fsRepoIdentityOf(dir) {
  if (typeof dir !== 'string' || !dir) return null;
  let real, rootDev;
  try { real = fs.realpathSync(dir); const s = fs.statSync(real); if (!s.isDirectory()) return null; rootDev = s.dev; } catch { return null; }
  if (!ownedByEuid(real)) return null;                                            // V6 hostPath
  const topLevel = (d, cfg) => {
    if (cfg.bare) return real;
    if (cfg.worktree !== null) { const w = path.resolve(d, cfg.worktree); try { return fs.realpathSync(w); } catch { return w; } }
    return d;
  };
  // (2) hostPath IS a gitdir (a bare repo): git --show-toplevel fails → toplevel = real.
  if (looksLikeGitdir(real)) {
    const vg = validateGitdir(real);
    if (vg === null) return null;
    const tl = topLevel(real, vg.cfg);
    return ownedByEuid(tl) ? { toplevel: tl, commonDir: vg.commonDir } : null;
  }
  // (3) walk up. A gitfile or a committed `.git` dir decides the repo (valid → identity; invalid → null).
  for (let d = real; ; ) {
    const dotgit = path.join(d, '.git');
    let st; try { st = fs.lstatSync(dotgit); } catch { st = null; }
    if (st) {
      let gd = null;
      if (st.isFile()) { gd = resolveGitfile(dotgit, d); if (gd === null) return null; } // bad gitfile → git fatal → null
      else { let g = null; try { g = fs.realpathSync(dotgit); } catch { g = null; } if (g && looksLikeGitdir(g)) gd = g; } // else: fake .git dir → keep walking
      if (gd) {
        const vg = validateGitdir(gd);
        if (vg === null) return null;                                             // committed then invalid → git fatal → null
        if (!ownedByEuid(d) || !ownedByEuid(dotgit)) return null;                 // V6 toplevel + .git
        const tl = topLevel(d, vg.cfg);
        return ownedByEuid(tl) ? { toplevel: tl, commonDir: vg.commonDir } : null;
      }
    }
    const up = path.dirname(d);
    if (up === d) break;
    try { if (fs.statSync(up).dev !== rootDev) break; } catch { break; }          // git's no-cross-filesystem default
    d = up;
  }
  return null;                                                                    // not a repo
}

/** The identity of the repo at `dir` NOW, via a git spawn — NON-grant callers only (release, policy display). */
export function repoIdentityOf(dir, { git = 'git' } = {}) {
  if (typeof dir !== 'string' || !dir) return null;
  let real; try { real = fs.realpathSync(dir); } catch { return null; }
  try { if (!fs.statSync(real).isDirectory()) return null; } catch { return null; }
  const commonDir = revParse(real, '--git-common-dir', git);
  const toplevel = commonDir ? (revParse(real, '--show-toplevel', git) ?? real) : real;
  return { toplevel, commonDir };
}

/** TEST-ONLY / legacy no-op: there is no identity cache any more (BUG-297 round 6). */
export function _clearRepoIdentityCache() { /* no cache to clear */ }

/** Do two identities name the same repo? null/malformed on either side → false. */
export function sameRepoIdentity(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (typeof a.toplevel !== 'string' || typeof b.toplevel !== 'string') return false;
  return a.toplevel === b.toplevel && (a.commonDir ?? null) === (b.commonDir ?? null);
}

/** Does a grant bound to `bound` still hold for a project whose path is `hostPath`? (filesystem identity, round 6) */
export function bindingHolds(bound, hostPath) {
  return sameRepoIdentity(bound, fsRepoIdentityOf(hostPath));
}

/**
 * Are two identities the same REPOSITORY? Repos compare by git common dir only (a linked
 * worktree IS its main repo's repository); a non-repo dir compares by its realpath. Never
 * by path prefix: a repo nested inside another (a submodule, a vendored checkout, a repo in
 * a subfolder) has its own common dir and is a different repository.
 */
export function sameRepository(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ac = a.commonDir ?? null, bc = b.commonDir ?? null;
  if (ac !== null || bc !== null) return typeof ac === 'string' && ac === bc;
  return typeof a.toplevel === 'string' && a.toplevel === b.toplevel;
}

/**
 * THE GRANT DECISION (FEAT-164 single authority): does a grant bound to `bound` cover `target`? `target` is a
 * directory (resolved to its repo identity HERE) or an already-resolved identity. The container mount plan
 * passes an `fsRepoIdentityOf` identity (no spawn); the shim/release CLI may pass a dir string (off-tick,
 * `repoIdentityOf`). null/unresolvable = false.
 */
export function grantCoversTarget(bound, target, opts) {
  const t = typeof target === 'string' ? repoIdentityOf(target, opts) : target;
  return sameRepository(bound, t);
}

/* ───────────── FEAT-164 push binding (adjudicated after verify 95027178) ───────────── */

/**
 * A repo's remotes AS GIT RESOLVES THEM, then parsed (FEAT-164 ruling after verify 45e78a71: git resolves
 * first, then parseRemote; never compare unexpanded config strings). For every configured remote name,
 * `git remote get-url --all` (url.<base>.insteadOf applied) AND `git remote get-url --push --all`
 * (pushInsteadOf / pushurl applied), the same resolution git-target.mjs uses for the destination of a push.
 *   { network: [parseRemote keys], local: [{ path (realpath), toplevel, commonDir }] }
 * Unparseable entries are dropped (they can match nothing). Never throws.
 */
export function resolvedRemotesOf(dir, { git = 'git' } = {}) {
  const out = { network: [], local: [] };
  let real; try { real = fs.realpathSync(dir); } catch { return out; }
  const run = (args) => {
    try {
      const r = spawnSync(git, ['-C', real, ...args], { encoding: 'utf8', timeout: 5000, env: cleanGitEnv() });
      return (r.status ?? 1) === 0 ? String(r.stdout || '').split('\n').map((l) => l.trim()).filter(Boolean) : [];
    } catch { return []; }
  };
  for (const name of run(['remote'])) {
    for (const u of [...run(['remote', 'get-url', '--all', name]), ...run(['remote', 'get-url', '--push', '--all', name])]) {
      const rr = parseRemote(u, { base: real });                      // THE remote parser, after git's resolution
      if (!rr) continue;
      if (rr.kind === 'network') { if (!out.network.includes(rr.key)) out.network.push(rr.key); continue; }
      let lp; try { lp = fs.realpathSync(rr.path); } catch { continue; }
      const id = fsRepoIdentityOf(lp);
      if (id?.commonDir && !out.local.some((o) => sameRepository(o, id))) out.local.push({ path: lp, toplevel: id.toplevel, commonDir: id.commonDir });
    }
  }
  return out;
}

/**
 * The binding a grant records WHEN THE USER GRANTS: the repo's identity (filesystem, round 6) plus its allowed
 * push destinations at that moment, resolved by git then parsed: `remotes` (local repository identities) and
 * `networkKeys` (parseRemote keys). Destinations are read once, here, never again at decision time: live git
 * config is agent-editable, so a remote added or repointed after the grant is not covered until the user
 * re-grants. null when `dir` does not resolve.
 */
export function grantBindingOf(dir, opts) {
  const id = fsRepoIdentityOf(dir);
  if (!id) return null;
  const rr = id.commonDir ? resolvedRemotesOf(dir, opts) : { network: [], local: [] };
  return { toplevel: id.toplevel, commonDir: id.commonDir, remotes: rr.local.map((l) => ({ toplevel: l.toplevel, commonDir: l.commonDir })), networkKeys: rr.network };
}

/** May a grant bound to `bound` push to the NETWORK destination with this parseRemote key? Only a key recorded at grant time. */
export function grantCoversNetworkPush(bound, key) {
  return typeof key === 'string' && !!key && Array.isArray(bound?.networkKeys) && bound.networkKeys.includes(key);
}

export function grantCoversPush(bound, target, opts) {
  const t = typeof target === 'string' ? repoIdentityOf(target, opts) : target;
  if (!t || !t.commonDir) return false;
  if (sameRepository(bound, t)) return true;
  return Array.isArray(bound?.remotes) && bound.remotes.some((r) => sameRepository(r, t));
}
