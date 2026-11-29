/**
 * ref-ledger.mjs — FEAT-191 detection backstop. The git hooks PREVENT ordinary (ORCHARD_AGENT-set)
 * branch-mode ref writes; a determined lane that scrubs its env and writes `.git/refs` by hand, or
 * invokes git with the marker unset, is DETECTED here, not prevented (threat model: careless agents;
 * the determined env-scrubber is the same accepted residual as today's guard, refutation finding #1).
 *
 * A snapshot hashes every PROMOTABLE ref (the CONTRACT below) by reading the ref STORAGE on disk
 * directly (FEAT-191 r8, disposition A) — it does NOT ask git to enumerate refs. P3 broke five times, each a blind spot of
 * some git enumeration VIEW (`for-each-ref` needs a live context; `git worktree list` silently omits
 * broken/ghost worktrees; the admin-dir-by-`gitdir` mapping skips a missing/empty/absent `gitdir`).
 * For the `files` backend, refs live in a CLOSED, git-documented set of paths under the common dir,
 * so the ledger walks those file BYTES and parses them into the logical name→value map it diffs:
 *   · `<common>/packed-refs` — SHARED refs only (per-worktree refs are never packed); parsed once,
 *     oids CASE-INSENSITIVE→lowercase, and ANY line that is not a known form (oid+refname, a `^peeled`
 *     line, or the `# pack-refs with:` header) is folded in as a raw byte-keyed entry so nothing is
 *     silently dropped — a whole-FILE hash is NOT used, as `gc --auto` rewrites the file without an
 *     effective-value change (FEAT-191 r10; see parsePackedRefs);
 *   · `<common>/refs/**` — SHARED refs (refs/heads, tags, remotes, notes, replace, stash), keyed by
 *     plain name (a loose ref overrides a packed one), AND the MAIN worktree's per-worktree refs
 *     (refs/bisect/*, refs/worktree/*, refs/rewritten/*), keyed `worktree:<commonDir>:<refname>`;
 *   · each `<common>/worktrees/<name>/refs/**` — that linked worktree's per-worktree refs, keyed
 *     `worktree:<adminDir>:<refname>`. The admin dir lives in the MAIN repo, so it is read even when
 *     the checkout is chmod-000/moved/gone/ghost — nothing git says about which worktrees "exist" is
 *     trusted. A future NEW per-worktree namespace is captured automatically: the walk hashes ALL of
 *     `refs/` regardless of name, so the `bisect|worktree|rewritten` list is NOT load-bearing for
 *     completeness (only for the shared-vs-per-worktree key split);
 *   · a GHOST admin dir (one `git worktree list` omits — no/empty/absent `gitdir`) has its `HEAD`
 *     added as `head@<adminDir>` so a ghost-worktree HEAD retarget/detach still flips the snapshot
 *     (the logical `worktreeHeads` view below covers every LISTED worktree's HEAD);
 *   · an UNPARSEABLE loose ref file, AND any unparseable packed-refs LINE, still flips its entry (its
 *     value is a byte-hash) — the same completeness belt on both storage forms (r10 closed the gap
 *     where packed-refs silently dropped a non-matching line that loose refs never did).
 *
 * CONTRACT (FEAT-191 r9, RESCOPED after IV r8 run f6889426; narrowed r12 after design review 0df51d84,
 * the residual ACCEPTED by the user via the orchestrator 2026-11-29, reopenable from the ticket): the
 * ledger covers PROMOTABLE ref storage — `refs/**` and `packed-refs` in the common dir, and `refs/**` in
 * every admin dir (regardless of `gitdir`; git never reads an admin dir's `packed-refs`, so neither does
 * the walk) — plus GHOST-HEAD detection (a ghost admin dir's HEAD, folded in as `head@` above, because
 * git omits it from the logical worktreeHeads view). A promotable ref is one that can move main,
 * fast-forward a branch, or be pushed — the only writes the pilot must contain.
 * The guarantee: for ref storage IN FORMS GIT ITSELF WRITES — produced by any git command (env-scrubbed
 * or hooks-bypassed included) or by a well-formed hand-write such as `echo <oid> > .git/refs/heads/x` —
 * any change to a promotable ref's effective value between baseline and land either flips the diff or
 * reports `unverifiable`, so the land refuses. It is NOT a claim that the parsed map equals git's own
 * resolution for arbitrary bytes. OUT OF SCOPE: storage holding bytes git never writes, whose only
 * effect is that git and this parser disagree — e.g. a packed refname with a trailing space or CR, or a
 * loose oid followed by garbage (IV r11 C1/C2/C4). The guards stop careless-agent MISTAKES, not
 * deliberate byte-crafting (the same ruling ARCH-023 got for crafted objects); the r10/r11 fail-closed
 * rules (duplicate packed line, non-UTF-8 names, uppercase oid) stay as they are. Pinned as accepted
 * out-of-contract checks in verify-feat-191-land.mjs section M (ooc-c1/c2/c4).
 *
 * OUT OF CONTRACT — deliberately NOT hashed, each PROVEN to change under ordinary git use (demonstrated
 * in a scratch repo with real git, FEAT-191 r9):
 *   · a LIVE worktree's HEAD *bytes*. The logical `worktreeHeads` view (below) STILL catches a real
 *     retarget/detach of any LISTED worktree; only raw HEAD bytes git's porcelain view normalises away
 *     — unparseable churn, or a duplicate-`gitdir` admin dir git lists under one path — are invisible.
 *     An ordinary `git checkout`/`switch` in another worktree rewrites these bytes.
 *   · PSEUDO-REFS — HEAD's siblings ORIG_HEAD, MERGE_HEAD, FETCH_HEAD, REBASE_HEAD, CHERRY_PICK_HEAD,
 *     AUTO_MERGE, in the common dir or any admin dir. A plain `git fetch` writes FETCH_HEAD/ORIG_HEAD and
 *     `git merge` writes MERGE_HEAD; the pilot EXPLICITLY lets a lane write its worktree's pseudo-refs.
 * NONE of these is a promotable ref, so hashing them would make a land REFUSE on normal user/agent
 * activity (a concurrent fetch/merge/checkout) while adding no containment — the r8 verdict rated all
 * three gaps LOW for exactly this reason, and r9 RESCOPES the claim rather than extending the hash.
 * Pinned "accepted out-of-contract" checks (verify-feat-191-land.mjs section M) fail if any of these
 * silently starts mattering, and a regression check pins that a promotable ref hand-written into a LIVE
 * worktree's admin `refs/` IS still caught.
 *
 * Fail CLOSED (report `snapshot.unverifiable`; landTicket refuses) ONLY when the storage cannot be
 * read AS FILES: a SYMLINK anywhere in a ref-storage path (never followed out of the store), EACCES
 * on a ref file/dir/admin dir, or an UNRECOGNISED format (a `reftable/` dir, or `--show-ref-format` /
 * `extensions.refStorage` ≠ files), or a shape git itself never writes whose resolution the walk would
 * have to MODEL (FEAT-191 r11): a ref name — loose file, packed-refs line, worktree admin dir — that is
 * not valid UTF-8 (a decode would collapse distinct names), or a refname listed TWICE in packed-refs, or (r13) a
 * symref whose target is outside refs/ (`ref: ORIG_HEAD` — the pseudo-ref it follows is never hashed). A prunable / missing-checkout / empty-or-absent-`gitdir` / ghost
 * admin dir is NOT unverifiable — its ref files are read directly, so stale worktrees never block land
 * (r8 improvement over r7's prune-or-no-land). The one residual is a reftable-format repo: refused as
 * unverifiable rather than enumerated (a documented backstop gap, never a silent skip).
 *
 * The snapshot also carries, via the LOGICAL view (git worktree list --porcelain -z):
 *   · every LISTED worktree's HEAD (symbolic or detached) and symref TARGET, so a retargeted/detached
 *     HEAD on a live worktree is caught (IV r1 finding 2);
 *   · the reflog tip + whole reflog of `main`, so a ref moved-and-restored between polls still leaves a
 *     reflog trace (IV r1 finding 3). The reflog accounting (mainReflog*, accountMainReflog) is
 *     UNCHANGED by r8 — only the ref-existence enumeration became a storage walk.
 *
 * The host journals a snapshot at every host transaction (create/land/abandon/dashboard git) and
 * re-hashes at each branch-mode lane turn-end and before every land; a diff with no journal entry is
 * an ALARM (Needs-You rail; land refused until cleared). Main moves are accounted by the reflog:
 * every `main` reflog entry since pilot start must match a journal land, or a user/legacy commit
 * recorded actor=user. Documented blind spots: reflog-only updates (git omits REF_LOG_ONLY from the
 * reference-transaction hook), a ref changed and restored between two polls with the reflog pruned,
 * index-only writes in the main checkout, and anything done env-scrubbed between two polls that
 * leaves no ref trace.
 *
 * IV r1 (run 01a1415f) hardening: (2) worktree HEAD differences are part of the diff (a detached or
 * retargeted HEAD alarms; a rebase in progress on the worktree's own branch is the one exception);
 * (3) main is tracked by its WHOLE reflog since the baseline, so a move away-and-back with the reflog
 * intact alarms although the tip is unchanged; (6) detection never journals a drifted snapshot as a
 * baseline — host transactions write OVERLAYS of only what they moved (effectiveBaseline below). The
 * hooks cannot see a git run with `-c core.hooksPath=` (or any config override of the hooks path):
 * the command layer refuses the ordinary forms (agent-git-policy hooksPathOverrideRefusal), and the
 * ledger is what DETECTS the remainder (e.g. an absolute /usr/bin/git spawned from a script) and
 * refuses land — detection, not prevention, the same accepted residual as the env-scrubber.
 */
import { spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { readUserAccounting, mergeLedgerJournal } from './ref-accounting.mjs';

function gitOut(repo, args, { git = 'git' } = {}) {
  // Reads only; a scrubbed env so an inherited GIT_* cannot redirect the lookup.
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_CONFIG_COUNT']) delete env[k];
  for (const k of Object.keys(env)) if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)) delete env[k];
  const r = spawnSync(git, ['-C', repo, ...args], { encoding: 'utf8', env, timeout: 15000 });
  return (r.status ?? 1) === 0 ? String(r.stdout) : null;
}

/** Per-worktree ref namespaces — private to one worktree (stored under its own admin dir). */
const PER_WORKTREE_RE = /^refs\/(bisect|worktree|rewritten)\//;

/** realpath of `p`, or `p` unchanged when it cannot be resolved (a gone checkout). */
function realOr(p) { try { return fs.realpathSync(p); } catch { return p; } }

/** The repo's `.git` common dir, absolute (shared across all worktrees), or null. */
function gitCommonDir(repo, opts) {
  const out = gitOut(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'], opts);
  return out ? out.trim() : null;
}

/**
 * Parse `git worktree list --porcelain -z` into one record per worktree. The `-z` form (FEAT-191 r7)
 * NUL-separates every attribute and NUL-separates records, so a worktree whose PATH contains a newline
 * is parsed correctly — plain `--porcelain` C-quotes such a path and the old line parser skipped it
 * (a hiding place). Returns [{ path, head, branch, detached, locked, prunable }].
 */
function parseWorktreeList(repo, opts) {
  const out = gitOut(repo, ['worktree', 'list', '--porcelain', '-z'], opts);
  const list = [];
  if (!out) return list;
  let cur = null;
  for (const field of out.split('\0')) {
    if (field.startsWith('worktree ')) { cur = { path: field.slice('worktree '.length), head: null, branch: null, detached: false, locked: false, prunable: false }; list.push(cur); }
    else if (!cur) continue;
    else if (field.startsWith('HEAD ')) cur.head = field.slice('HEAD '.length);
    else if (field.startsWith('branch ')) cur.branch = field.slice('branch '.length);
    else if (field === 'detached') cur.detached = true;
    else if (field === 'locked' || field.startsWith('locked ')) cur.locked = true;
    else if (field === 'prunable' || field.startsWith('prunable ')) cur.prunable = true;
    // an empty field is a record separator; `cur` is kept until the next `worktree ` line.
  }
  return list;
}

/* ─────────────── the ref STORAGE walk (FEAT-191 r8 disposition A — read bytes, not a git view) ─────────────── */

/** The type of `p` WITHOUT following a symlink: 'symlink' | 'dir' | 'file' | 'other' | 'eacces' | 'absent'. */
function lstatType(p) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) { return e && e.code === 'EACCES' ? 'eacces' : 'absent'; }
  if (st.isSymbolicLink()) return 'symlink';
  if (st.isDirectory()) return 'dir';
  if (st.isFile()) return 'file';
  return 'other';
}

/**
 * Parse one ref file's bytes → { oid, symref }. A `ref:` line is a symref; a 40/64-hex line is an oid
 * (matched CASE-INSENSITIVELY, normalised to lowercase so an uppercase oid is never silently dropped).
 * Anything else is UNPARSEABLE but still recorded as a byte-hash under `oid` (prefixed `raw:`) so any
 * change to the bytes flips the entry — the completeness belt (attack list #14). Never throws.
 */
function parseRefContent(buf) {
  const s = buf.toString('utf8').trim();
  if (s.startsWith('ref:')) return { oid: null, symref: s.slice(4).trim() };
  const m = s.match(/^[0-9a-fA-F]{40,64}/);
  if (m) return { oid: m[0].toLowerCase(), symref: null };
  return { oid: 'raw:' + crypto.createHash('sha256').update(buf).digest('hex'), symref: null };
}

/**
 * Parse a `packed-refs` file → logical name→value map, dropping NOTHING by construction. Each line is
 * exactly one of three KNOWN forms, else it is a raw entry:
 *   · the `# pack-refs with: …` header (the only comment git ever writes) → skipped;
 *   · a `^<hex>` peeled line (case-insensitive) → skipped: it is the DERIVED peel of the annotated tag
 *     on the line above, not itself a promotable ref (the tag's own oid line below carries any change);
 *   · `<oid> <refname>` → an entry, the oid matched CASE-INSENSITIVELY and normalised to lowercase, so
 *     an UPPERCASE or mixed-case oid can never be silently dropped (r9 BROKE here: lowercase-only, so a
 *     promotable ref added with an uppercase oid went undetected). CRLF / tab separators are tolerated.
 * ANY other non-empty line (a malformed oid, a stray comment, a CRLF/tab oddity that defeats the forms
 * above, a truncated tail with no newline) becomes a `packed-raw:` entry KEYED BY ITS BYTE CONTENT, so
 * it is part of the snapshot and a change to it flips the diff (added/removed/changed) — the same
 * completeness belt loose refs already have (parseRefContent). Never throws.
 *
 * A whole-file byte hash is deliberately NOT folded in. `git gc --auto` (run during ordinary
 * fetch/commit) rewrites packed-refs — e.g. cleaning a stale packed line that a loose ref shadowed —
 * WITHOUT any change to a ref's EFFECTIVE value, so a whole-file hash would FALSE-ALARM every land
 * (demonstrated against real git, FEAT-191 r10: the stale-line cleanup changes the file bytes while
 * `rev-parse` of every ref is unchanged). The per-line + raw-line rule above already covers every
 * promotable change by effective value, so it is complete WITHOUT the whole-file hash's false alarms.
 */
function parsePackedRefs(buf, problems = [], file = 'packed-refs') {
  const refs = {};
  // FEAT-191 r11 (IV run mx18m2gg, BROKEN): the name→value map could still be WRONG while nothing was
  // dropped — (a) a DUPLICATE line for one refname (git's sorted-file lookup resolves one of them; the
  // map kept the last), (b) two refnames differing only in bytes that are not valid UTF-8 (the utf8
  // decode collapsed both to U+FFFD, one overwrote the other). git itself never WRITES either shape
  // (pack-refs emits each ref once, sorted; non-UTF-8 refnames need a hand-made ref), so both join the
  // small fail-closed set: the land is refused `unverifiable` instead of modelling git's resolution.
  const seenNames = new Set();
  for (const lineBuf of splitLines(buf)) {
    const rawLine = lineBuf.toString('utf8');
    if (!Buffer.from(rawLine, 'utf8').equals(lineBuf)) { problems.push({ path: file, reason: 'non-utf8' }); continue; }
    const line = rawLine.replace(/\r$/, '');                 // tolerate a CRLF line ending
    if (line === '') continue;                                // blank / trailing split artefact — not content
    if (/^# pack-refs with:/.test(line)) continue;            // the one header git writes
    if (/^\^[0-9a-fA-F]{40,64}[ \t]*$/.test(line)) continue;  // a well-formed peeled line (derived, not promotable)
    const m = line.match(/^([0-9a-fA-F]{40,64})[ \t]+(\S.*?)[ \t]*$/);
    if (m) {
      if (seenNames.has(m[2])) { problems.push({ path: file, reason: 'packed-duplicate' }); continue; }
      seenNames.add(m[2]);
      refs[m[2]] = { oid: m[1].toLowerCase(), symref: null };
      continue;
    }
    // UNPARSEABLE — key by byte content so any change to it flips the snapshot (no silent drop).
    refs['packed-raw:' + crypto.createHash('sha256').update(lineBuf).digest('hex')] = { oid: 'raw', symref: null };
  }
  return refs;
}

/** Split a buffer on LF into line buffers (bytes preserved exactly — no decode before the UTF-8 check). */
function splitLines(buf) {
  const out = [];
  let start = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] === 0x0a) { out.push(buf.subarray(start, i)); start = i + 1; }
  if (start < buf.length) out.push(buf.subarray(start));
  return out;
}

/**
 * readdir with the names as RAW bytes (FEAT-191 r11): a name that is not valid UTF-8 would be decoded
 * to U+FFFD, so two distinct names could collide and a path built from the decoded name would not
 * exist (silently skipped). Such a name is reported `non-utf8` (fail closed) and not walked.
 */
function readdirNames(dir, problems) {
  const raw = fs.readdirSync(dir, { encoding: 'buffer' });
  const names = [];
  for (const b of raw) {
    const s = b.toString('utf8');
    if (Buffer.from(s, 'utf8').equals(b)) names.push(s);
    else problems.push({ path: path.join(dir, b.toString('latin1')), reason: 'non-utf8' });
  }
  return names;
}

/**
 * Walk a `refs/` tree reading loose ref files into `out[<refname>]`. A SYMLINK (never followed) or an
 * EACCES on any file/dir is pushed to `problems` (fail-closed surface) and that path is NOT read.
 */
function walkRefs(dir, prefix, out, problems) {
  if (!prefix.includes('/')) {   // the ROOT of the tree (refs) — a symlinked ref store is never followed
    const rt = lstatType(dir);
    if (rt === 'symlink') { problems.push({ path: dir, reason: 'symlink' }); return; }
    if (rt === 'eacces') { problems.push({ path: dir, reason: 'eacces' }); return; }
    if (rt !== 'dir') return;
  }
  let names;
  try { names = readdirNames(dir, problems); }
  catch (e) { if (e && e.code === 'EACCES') problems.push({ path: dir, reason: 'eacces' }); return; }
  for (const name of names) {
    const full = path.join(dir, name);
    const refname = prefix ? `${prefix}/${name}` : name;
    const t = lstatType(full);
    if (t === 'symlink') { problems.push({ path: full, reason: 'symlink' }); continue; }
    if (t === 'eacces') { problems.push({ path: full, reason: 'eacces' }); continue; }
    if (t === 'dir') { walkRefs(full, refname, out, problems); continue; }
    if (t !== 'file') continue;
    let buf; try { buf = fs.readFileSync(full); }
    catch (e2) { if (e2 && e2.code === 'EACCES') problems.push({ path: full, reason: 'eacces' }); continue; }
    out[refname] = parseRefContent(buf);
  }
}

/** Read a single ref-storage file (packed-refs / a ghost admin dir's HEAD / a gitdir pointer), with the same symlink/EACCES fail-closed rules. */
function readRefFile(p, problems) {
  const t = lstatType(p);
  if (t === 'symlink') { problems.push({ path: p, reason: 'symlink' }); return null; }
  if (t === 'eacces') { problems.push({ path: p, reason: 'eacces' }); return null; }
  if (t !== 'file') return null;
  try { return fs.readFileSync(p); }
  catch (e) { if (e && e.code === 'EACCES') problems.push({ path: p, reason: 'eacces' }); return null; }
}

/** The repo's ref backend is reftable (unrecognised by the files-storage walk) → refuse. */
function isReftable(repo, commonDir, opts) {
  if (commonDir && lstatType(path.join(commonDir, 'reftable')) !== 'absent') return true;
  const fmt = gitOut(repo, ['rev-parse', '--show-ref-format'], opts); // 2.45+; older git echoes the arg
  if (fmt && fmt.trim() === 'reftable') return true;
  const ext = gitOut(repo, ['config', 'extensions.refStorage'], opts);
  if (ext && ext.trim() && ext.trim().toLowerCase() !== 'files') return true;
  return false;
}

const FIX_FOR = {
  symlink: 'a ref-storage path is a symlink — remove it; the ledger refuses to follow symlinks out of the ref store',
  eacces: 'restore read/execute permission on the ref-storage path (.git/refs, packed-refs, or .git/worktrees/<name>), or `git worktree prune` a defunct worktree',
  'non-utf8': 'a ref name (loose file, packed-refs line or worktree admin dir) is not valid UTF-8 — git never writes one itself; delete or rename that ref, then retry',
  'packed-duplicate': 'packed-refs lists the same ref twice — git never writes that; run `git pack-refs --all` to rewrite it, then retry',
  reftable: 'the repo uses the reftable ref backend, which the ledger does not read as storage — land is refused (documented residual); the pilot requires a files-backend checkout',
  'symref-outside-refs': 'a branch/tag is a symbolic ref to a name outside refs/ (e.g. ORIG_HEAD) — git never creates one itself; delete it (`git symbolic-ref -d <ref>`) or point it into refs/, then retry',
  'no-common-dir': 'the git common dir could not be located — ensure the path is inside a git repository',
  _default: 'inspect the reported ref-storage path',
};

/**
 * THE storage walk. Returns { refs, unverifiable } where `refs` is the logical name→value map the diff
 * compares and `unverifiable` is the fail-closed surface (symlink / EACCES / unrecognised format).
 */
function scanRefStorage(repo, opts) {
  const refs = {};
  const problems = [];
  const commonDir = gitCommonDir(repo, opts);
  if (!commonDir) return { refs, unverifiable: [{ worktree: repo, reason: 'no-common-dir', fix: FIX_FOR['no-common-dir'] }] };
  if (isReftable(repo, commonDir, opts)) return { refs, unverifiable: [{ worktree: commonDir, reason: 'reftable', fix: FIX_FOR['reftable'] }] };

  // (1) packed-refs — SHARED refs only; a loose ref of the same name overrides it below.
  const packedBuf = readRefFile(path.join(commonDir, 'packed-refs'), problems);
  if (packedBuf) Object.assign(refs, parsePackedRefs(packedBuf, problems, path.join(commonDir, 'packed-refs')));

  // (2) the common dir's refs/ — SHARED refs by plain name + the MAIN worktree's per-worktree refs.
  const commonRefs = {};
  walkRefs(path.join(commonDir, 'refs'), 'refs', commonRefs, problems);
  for (const [name, v] of Object.entries(commonRefs)) refs[PER_WORKTREE_RE.test(name) ? `worktree:${commonDir}:${name}` : name] = v;

  // (3) every linked worktree admin dir under <common>/worktrees/* — read its ref files DIRECTLY,
  //     regardless of whether git lists the worktree (ghost/broken ones are read all the same).
  const listed = new Set();
  for (const w of parseWorktreeList(repo, opts)) { listed.add(w.path); listed.add(realOr(w.path)); }
  const wtRoot = path.join(commonDir, 'worktrees');
  let adminNames = [];
  try { adminNames = readdirNames(wtRoot, problems); } catch (e) { if (e && e.code === 'EACCES') problems.push({ path: wtRoot, reason: 'eacces' }); }
  for (const name of adminNames) {
    const adminDir = path.join(wtRoot, name);
    const at = lstatType(adminDir);
    if (at === 'symlink') { problems.push({ path: adminDir, reason: 'symlink' }); continue; }
    if (at === 'eacces') { problems.push({ path: adminDir, reason: 'eacces' }); continue; }
    if (at !== 'dir') continue;
    const wtRefs = {};
    walkRefs(path.join(adminDir, 'refs'), 'refs', wtRefs, problems);
    for (const [refname, v] of Object.entries(wtRefs)) refs[`worktree:${adminDir}:${refname}`] = v;
    // Resolve the admin dir's gitdir → its checkout, only to decide whether git LISTS this worktree.
    let checkout = null;
    const gdPath = path.join(adminDir, 'gitdir');
    const gt = lstatType(gdPath);
    if (gt === 'symlink') problems.push({ path: gdPath, reason: 'symlink' });
    else if (gt === 'eacces') problems.push({ path: gdPath, reason: 'eacces' });
    else if (gt === 'file') { const b = readRefFile(gdPath, problems); if (b) { const gd = b.toString('utf8').trim(); if (gd) checkout = path.dirname(gd); } }
    const isGhost = !checkout || !(listed.has(checkout) || listed.has(realOr(checkout)));
    // A ghost worktree's HEAD is NOT covered by the logical worktreeHeads view (git omits it), so fold
    // its HEAD into refs as a belt — a ghost HEAD retarget/detach then flips the snapshot (attack #10).
    if (isGhost) { const hb = readRefFile(path.join(adminDir, 'HEAD'), problems); if (hb) refs[`head@${adminDir}`] = parseRefContent(hb); }
  }

  // FEAT-191 r13 (IV r12): a promotable symref whose TARGET is outside refs/ (e.g. `ref: ORIG_HEAD`) moves when
  // that pseudo-ref moves, which the walk never hashes — fail CLOSED. git's own symrefs target refs/**.
  for (const [name, v] of Object.entries(refs)) if (v && v.symref && !v.symref.startsWith('refs/')) problems.push({ path: name, reason: 'symref-outside-refs' });

  const unverifiable = [];
  const seen = new Set();
  for (const p of problems) {
    const key = `${p.reason}:${p.path}`;
    if (seen.has(key)) continue; seen.add(key);
    unverifiable.push({ worktree: p.path, reason: p.reason, fix: FIX_FOR[p.reason] || FIX_FOR._default });
  }
  return { refs, unverifiable };
}

/** Each worktree's HEAD, keyed by worktree path: { '<path>': { head, branch, detached } }. */
function worktreeHeads(repo, opts) {
  const map = {};
  for (const w of parseWorktreeList(repo, opts)) map[w.path] = { head: w.head, branch: w.branch, detached: w.detached };
  return map;
}

/** The reflog tip of main (last entry's new-oid), read from logs — null when absent. */
function mainReflogTip(repo, opts) {
  const out = gitOut(repo, ['reflog', 'show', '--no-abbrev', '-n', '1', 'refs/heads/main'], opts);
  if (!out) return null;
  const m = out.trim().split('\n')[0].match(/^([0-9a-f]{40,64})/);
  return m ? m[1] : (out.trim().split(/\s+/)[0] || null);
}

/**
 * FEAT-191 IV r1 finding 3 — EVERY `main` reflog entry, newest-first, each with a stable identity
 * line `<newOid>\t<selector with raw date>\t<message>` (the raw-date selector makes two entries with
 * the same oid distinguishable, so a move AWAY and BACK leaves two new lines even though the tip is
 * unchanged). [] when main has no reflog.
 */
export function mainReflogEntries(repo, opts) {
  const out = gitOut(repo, ['reflog', 'show', '--no-abbrev', '--date=raw', '--format=%H%x09%gd%x09%gs', 'refs/heads/main'], opts);
  if (!out) return [];
  const rows = [];
  for (const line of out.split('\n')) {
    if (!line) continue;
    const m = line.match(/^([0-9a-f]{40,64})\t/);
    if (m) rows.push({ newOid: m[1], line });
  }
  return rows;
}

/** A worktree's own git dir (main: `<wt>/.git`; linked: the `gitdir:` its `.git` file names), or null. */
function worktreeGitDir(worktree) {
  const dotGit = path.join(worktree, '.git');
  try {
    if (fs.statSync(dotGit).isDirectory()) return dotGit;
    const m = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+?)\s*$/m);
    return m ? path.resolve(worktree, m[1]) : null;
  } catch { return null; }
}
function firstLineOf(p) { try { return fs.readFileSync(p, 'utf8').split('\n')[0].trim() || null; } catch { return null; } }
/** The head-name of a rebase in progress in that worktree (`git rebase` DETACHES HEAD), or null. */
function rebasingHeadName(worktree) {
  const gd = worktreeGitDir(worktree);
  if (!gd) return null;
  return firstLineOf(path.join(gd, 'rebase-merge', 'head-name')) ?? firstLineOf(path.join(gd, 'rebase-apply', 'head-name'));
}

/**
 * A full-ref ledger snapshot of `repo`. Deterministic `hash` over the canonicalised contents, so
 * two snapshots compare by one string and a diff localises WHICH ref moved.
 *
 * `mainReflog` = { count, newest }: the newest reflog identity line is the ANCHOR a later diff looks
 * for in the then-current reflog; every line above it is a NEW main movement (IV r1 finding 3). The
 * full entry list rides along as a NON-enumerable `reflogEntries` (diff input only, never journaled).
 * Each worktree head carries `rebasing` (the head-name of a rebase in progress there, else null).
 */
/** Every worktree's HEAD with its `rebasing` head-name — the snapshot's `heads` shape (ref-accounting reads it too). */
export function worktreeHeadsWithRebase(repo, opts = {}) {
  const heads = worktreeHeads(repo, opts);
  for (const wt of Object.keys(heads)) heads[wt].rebasing = heads[wt].detached ? rebasingHeadName(wt) : null;
  return heads;
}

export function refLedgerSnapshot(repo, opts = {}) {
  const { refs, unverifiable } = scanRefStorage(repo, opts);
  const heads = worktreeHeadsWithRebase(repo, opts);
  const reflogTip = mainReflogTip(repo, opts);
  const entries = mainReflogEntries(repo, opts);
  const mainReflog = { count: entries.length, newest: entries.length ? entries[0].line : null };
  const canonical = JSON.stringify({
    refs: Object.fromEntries(Object.keys(refs).sort().map((k) => [k, refs[k]])),
    heads: Object.fromEntries(Object.keys(heads).sort().map((k) => [k, heads[k]])),
    reflogTip,
    mainReflog,
  });
  const hash = crypto.createHash('sha256').update(canonical).digest('hex');
  const snap = { refs, heads, reflogTip, mainReflog, hash, at: Date.now() };
  Object.defineProperty(snap, 'reflogEntries', { value: entries, enumerable: false });
  // Non-enumerable so a journaled baseline's shape and canonical `hash` are unchanged (overlays /
  // diffs never see it); landTicket reads it off the LIVE snapshot to fail closed (FEAT-191 r7/r8).
  Object.defineProperty(snap, 'unverifiable', { value: unverifiable, enumerable: false });
  return snap;
}

/**
 * IV r1 finding 2 — worktree HEAD differences. An ATTACHED worktree whose branch is unchanged is not
 * a HEAD change (its oid follows the branch ref, which the ref diff covers). Everything else is:
 * `added` / `removed` worktree; `retargeted` (the symref names another branch); `detached` (HEAD left
 * its branch); `moved-detached` (a detached HEAD now points elsewhere). The ONE sanctioned exception
 * mirrors the reference-transaction hook: `git rebase` detaches HEAD while a rebase whose head-name IS
 * the worktree's baseline branch is in progress there, and re-attaches it to that branch at the end.
 */
function headChanges(beforeHeads, afterHeads) {
  const a = beforeHeads || {}; const b = afterHeads || {};
  const out = [];
  for (const wt of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    const x = a[wt] || null; const y = b[wt] || null;
    if (!x && y) { out.push({ worktree: wt, kind: 'added', before: null, after: y }); continue; }
    if (x && !y) { out.push({ worktree: wt, kind: 'removed', before: x, after: null }); continue; }
    const xb = x.branch || null; const yb = y.branch || null; const xd = !!x.detached; const yd = !!y.detached;
    if (xb === yb && xd === yd) {
      if (yd && x.head !== y.head && !(y.rebasing && y.rebasing === x.rebasing)) out.push({ worktree: wt, kind: 'moved-detached', before: x, after: y });
      continue;
    }
    if (!xd && yd && y.rebasing && y.rebasing === xb) continue;   // rebase in progress on the baseline branch
    if (xd && !yd && x.rebasing && yb === x.rebasing) continue;   // that rebase finished and re-attached
    out.push({ worktree: wt, kind: yd ? 'detached' : 'retargeted', before: x, after: y });
  }
  return out;
}

/**
 * Diff two snapshots → { added, removed, changed, heads, reflogNew, reflogRewritten, reflogMoved, same }.
 * `accountedReflog` (oids) are main reflog movements a host transaction journaled (a land's squash);
 * every OTHER reflog entry newer than the baseline's anchor is unaccounted and alarms, even when main's
 * tip is back where it was (IV r1 finding 3). A missing anchor means the reflog was rewritten (alarm).
 * A baseline journaled before `mainReflog` existed falls back to the old tip-only comparison.
 */
export function diffRefLedger(before, after, { accountedReflog = null } = {}) {
  const a = (before && before.refs) || {};
  const b = (after && after.refs) || {};
  const added = []; const removed = []; const changed = [];
  for (const k of Object.keys(b)) {
    if (!(k in a)) added.push(k);
    else if (a[k].oid !== b[k].oid || a[k].symref !== b[k].symref) changed.push(k);
  }
  for (const k of Object.keys(a)) if (!(k in b)) removed.push(k);
  const heads = headChanges(before && before.heads, after && after.heads);
  const accounted = accountedReflog instanceof Set ? accountedReflog : new Set(accountedReflog || []);
  let reflogNew = []; let reflogRewritten = false; let reflogMoved;
  const bR = before && before.mainReflog && typeof before.mainReflog === 'object' ? before.mainReflog : null;
  const entries = after && Array.isArray(after.reflogEntries) ? after.reflogEntries : null;
  if (bR && entries) {
    let idx = entries.length;
    if (bR.newest) { idx = entries.findLastIndex((e) => e.line === bR.newest); /* IV r2 adjudication: the OLDEST duplicate of the anchor line — a duplicate over-alarms, never hides a move */ if (idx < 0) { reflogRewritten = true; idx = entries.length; } }
    // An entry is accounted by its oid (a host land's squash) or by its exact identity LINE (a
    // sealed user transaction accounts the reflog entry it wrote — FEAT-191 actor=user).
    reflogNew = entries.slice(0, idx).filter((e) => !accounted.has(e.newOid) && !accounted.has(e.line)).map((e) => ({ newOid: e.newOid, line: e.line }));
    reflogMoved = reflogRewritten || reflogNew.length > 0;
  } else {
    const at = after ? after.reflogTip : null;
    reflogMoved = (before && before.reflogTip) !== at && !(at && accounted.has(at));
  }
  return {
    added: added.sort(), removed: removed.sort(), changed: changed.sort(),
    heads, reflogNew, reflogRewritten, reflogMoved,
    same: added.length === 0 && removed.length === 0 && changed.length === 0 && heads.length === 0 && !reflogMoved,
  };
}

/* ─────────────── host journal (append-only JSONL): the authority a diff is checked against ─────────────── */

/** Append one journaled event (a host transaction, with the post-event snapshot hash). */
export function appendJournal(journalPath, event) {
  const rec = { at: new Date().toISOString(), ...event };
  fs.mkdirSync(path.dirname(journalPath), { recursive: true });
  fs.appendFileSync(journalPath, JSON.stringify(rec) + '\n');
  return rec;
}

/**
 * FEAT-191 actor=user — THE journal a ledger reader acts on: the host journal merged (by time) with the
 * SEALED user ref transactions for `repo` from the host-owned accounting journal (ref-accounting.mjs).
 * An unsealed `{actor:'user', sha}` line in the host journal is dropped — only the accounting journal
 * speaks for the user. `accounting.accountingDir` / `accounting.env` locate it (default: this process's
 * dataDir); `accounting.off` reads the host journal alone.
 */
export function readLedgerJournal(journalPath, { repo = null, opts = {}, accounting = {} } = {}) {
  const host = readJournal(journalPath);
  if (accounting && accounting.off) return host;
  let users = [];
  try { users = repo ? readUserAccounting({ repo, env: accounting.env || process.env, accountingDir: accounting.accountingDir || null, git: opts.git || 'git' }) : []; } catch { users = []; }
  return mergeLedgerJournal(host, users);
}

/** Read the journal (missing → []). */
export function readJournal(journalPath) {
  let text; try { text = fs.readFileSync(journalPath, 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/**
 * Re-hash `repo` and compare to the LAST journaled snapshot hash. An alarm is raised when the refs
 * changed with no journal entry recording that change (`expectedHash` is the last host-journaled
 * hash). Returns { alarm, diff, snapshot } — the host raises a Needs-You card and refuses land on alarm.
 */
export function detectUnjournalledChange(repo, { journalPath, before, opts = {}, accounting = {} } = {}) {
  const snapshot = refLedgerSnapshot(repo, opts);
  let baseline = before || null; let accountedReflog = null;
  if (!baseline && journalPath) ({ baseline, accountedReflog } = effectiveBaseline(readLedgerJournal(journalPath, { repo, opts, accounting })));
  if (!baseline) return { alarm: false, diff: null, snapshot };
  const diff = diffRefLedger(baseline, snapshot, { accountedReflog });
  return { alarm: !diff.same, diff, snapshot };
}

/*
 * ─────────────── baselines vs overlays (IV r1 finding 6: detection never re-baselines over drift) ───────────────
 *
 * A FULL baseline (an entry carrying `snapshot`) accepts EVERY ref as it then is. Only two writers may
 * journal one: the USER-ONLY clear route (index.ts /api/ticket-branch/clear-alarm — the user accepting
 * the drift), and the very first host check when no baseline exists yet (trust on first use; nothing
 * can be compared before it). Detection sites (turn end, board poll, before land) NEVER write one.
 *
 * A host TRANSACTION (land, abandon) and the turn-end "own progress" record write an OVERLAY instead:
 * `overlay: { refs: { <name>: {oid,symref}|null }, heads: { <worktree>: head|null }, accountReflog: [oid] }`
 * — exactly the refs/heads that transaction (or the session's own sanctioned ticket branch) moved,
 * and the main reflog movements it made. Every OTHER drift stays visible against the baseline, so a
 * foreign write that happens before or during a transaction can never be absorbed by it.
 */

/** Does a baseline ref value equal an overlay `expect` value (null = absent; {symref} compares the target)? */
function sameRefValue(cur, exp) {
  if (exp == null) return !cur;
  if (!cur) return false;
  if (exp.symref) return cur.symref === exp.symref;
  return cur.oid === exp.oid && !cur.symref;
}

/** The effective baseline: the last full snapshot with every LATER overlay applied (+ accounted reflog oids). */
export function effectiveBaseline(journal) {
  const j = Array.isArray(journal) ? journal : [];
  let i = j.length - 1;
  while (i >= 0 && !(j[i] && j[i].snapshot)) i--;
  if (i < 0) return { baseline: null, accountedReflog: new Set(), index: -1 };
  const src = j[i].snapshot;
  const baseline = {
    ...src,
    refs: { ...(src.refs || {}) },
    heads: { ...(src.heads || {}) },
  };
  const accountedReflog = new Set();
  for (let k = i + 1; k < j.length; k++) {
    const ov = j[k] && j[k].overlay;
    if (!ov || typeof ov !== 'object') continue;
    // FEAT-191 actor=user: a user transition carries `expect` (its OLD values). It applies to a ref
    // only when the baseline still holds exactly that old value, so a user commit made on top of an
    // earlier UNACCOUNTED move of the same ref never absorbs it (the ref keeps alarming).
    const expect = ov.expect && typeof ov.expect === 'object' ? ov.expect : null;
    for (const [name, v] of Object.entries(ov.refs || {})) {
      if (expect && Object.prototype.hasOwnProperty.call(expect, name) && !sameRefValue(baseline.refs[name], expect[name])) continue;
      if (v == null) delete baseline.refs[name];
      else if (v.oid == null && v.symref) baseline.refs[name] = { oid: (baseline.refs[name] && baseline.refs[name].oid) || null, symref: v.symref };
      else baseline.refs[name] = v;
    }
    for (const [wt, v] of Object.entries(ov.heads || {})) { if (v == null) delete baseline.heads[wt]; else baseline.heads[wt] = v; }
    for (const oid of Array.isArray(ov.accountReflog) ? ov.accountReflog : []) if (typeof oid === 'string') accountedReflog.add(oid);
  }
  return { baseline, accountedReflog, index: i };
}

/**
 * Split a ledger diff into the session's OWN sanctioned movement and FOREIGN drift. Own = the ticket's
 * branch ref `refs/heads/ticket/<ID>`, and a worktree that appeared ATTACHED to that branch (the
 * host-created ticket worktree). Everything else — any other ref, any HEAD detach/retarget, a removed
 * worktree, any unaccounted main reflog entry — is foreign. With no ticket every item is foreign.
 * Returns { own:[{kind,name,…}], foreign:[{kind,name,…}], foreignNames:[string] }.
 */
export function classifyLedgerDrift(diff, { ticket = null } = {}) {
  const own = []; const foreign = [];
  if (!diff) return { own, foreign, foreignNames: [] };
  const ownRef = ticket ? `refs/heads/ticket/${ticket}` : null;
  for (const [kind, list] of [['added', diff.added], ['changed', diff.changed], ['removed', diff.removed]]) {
    for (const name of list || []) (name === ownRef ? own : foreign).push({ kind: `ref-${kind}`, name });
  }
  for (const h of diff.heads || []) {
    const item = { kind: `head-${h.kind}`, name: `HEAD@${h.worktree}`, worktree: h.worktree, after: h.after };
    const isOwn = ownRef && h.kind === 'added' && h.after && !h.after.detached && h.after.branch === ownRef;
    (isOwn ? own : foreign).push(item);
  }
  if (diff.reflogRewritten) foreign.push({ kind: 'reflog-rewritten', name: 'refs/heads/main@reflog (rewritten)' });
  for (const e of diff.reflogNew || []) foreign.push({ kind: 'reflog-unaccounted', name: `refs/heads/main@reflog ${String(e.newOid).slice(0, 12)}`, newOid: e.newOid });
  if (diff.reflogMoved && !diff.reflogRewritten && !(diff.reflogNew || []).length) foreign.push({ kind: 'reflog-moved', name: 'refs/heads/main@reflog (tip)' });
  return { own, foreign, foreignNames: foreign.map((f) => f.name) };
}

/**
 * Journal a host transaction (or the turn-end own-progress record) as an OVERLAY of exactly the refs
 * and worktree heads it names, read from the CURRENT snapshot (a name absent now is recorded as
 * deleted), plus the main reflog oids it accounts for. Never a full baseline.
 */
export function appendOverlay(journalPath, { type, ticket = null, refs = [], heads = [], accountReflog = [], snapshot = null, extra = {} } = {}) {
  const snap = snapshot;
  const ov = { refs: {}, heads: {}, accountReflog: accountReflog.filter((x) => typeof x === 'string') };
  for (const name of refs) ov.refs[name] = snap && snap.refs[name] ? snap.refs[name] : null;
  for (const wt of heads) ov.heads[wt] = snap && snap.heads[wt] ? snap.heads[wt] : null;
  return appendJournal(journalPath, { type, ...(ticket ? { ticket } : {}), overlay: ov, ...extra });
}

/**
 * THE turn-end ledger check of a branch-mode lane (claude-runtime #rehashBranchLedgerAtTurnEnd calls
 * exactly this; the suites drive this same function). IV r1 finding 6: it NEVER journals the drifted
 * snapshot as a new baseline.
 *   · no baseline at all yet → journal the first full baseline (trust on first use) and report no alarm;
 *   · the session's own ticket branch / its own new worktree moved → an own-progress OVERLAY of only those;
 *   · any FOREIGN drift → alarm; nothing about it is journaled, so it stays until the user clears it.
 * Returns { alarm, diff, snapshot, own, foreign, journaled: 'initial-baseline'|'own-progress'|null }.
 */
export function turnEndLedgerCheck({ mainWorktree, journalPath, ticket, opts = {}, accounting = {} } = {}) {
  const det = detectUnjournalledChange(mainWorktree, { journalPath, opts, accounting });
  if (!det.diff) {
    appendJournal(journalPath, { type: 'initial-baseline', ticket, snapshot: det.snapshot });
    return { alarm: false, diff: null, snapshot: det.snapshot, own: [], foreign: [], journaled: 'initial-baseline' };
  }
  const { own, foreign } = classifyLedgerDrift(det.diff, { ticket });
  let journaled = null;
  if (own.length) {
    appendOverlay(journalPath, {
      type: 'turn-end-own-progress', ticket, snapshot: det.snapshot,
      refs: own.filter((o) => o.kind.startsWith('ref-')).map((o) => o.name),
      heads: own.filter((o) => o.kind.startsWith('head-')).map((o) => o.worktree),
    });
    journaled = 'own-progress';
  }
  return { alarm: foreign.length > 0, diff: det.diff, snapshot: det.snapshot, own, foreign, journaled };
}

/* ─────────────── main-reflog accounting: every main move is a land or a user/legacy commit ─────────────── */

/** The `main` reflog since pilot start, newest-first: [{ newOid, oldOid, message }]. */
export function readMainReflog(repo, { limit = 1000, opts = {} } = {}) {
  const out = gitOut(repo, ['reflog', 'show', '--no-abbrev', `-n`, String(limit), 'refs/heads/main'], opts);
  if (!out) return [];
  const rows = [];
  for (const line of out.split('\n')) {
    // `<newoid> refs/heads/main@{N}: <message>`
    const m = line.match(/^([0-9a-f]{40,64})\s+\S+@\{\d+\}:\s*(.*)$/);
    if (m) rows.push({ newOid: m[1], message: m[2] });
  }
  return rows;
}

/**
 * Complete accounting of `main` movements (review #9): EVERY reflog entry's new tip must be either
 * a journaled land (its squash sha) or a user/legacy commit recorded with actor=user. Anything else
 * is an ESCAPE (main holds unverified or unaccounted work). Pure; the host passes the reflog it read
 * and the journal it keeps.
 *   journal entries: { type:'land', squashSha } for a land; { actor:'user', sha } for a user/legacy commit.
 */
export function accountMainReflog({ reflog = [], journal = [], pilotStart = null } = {}) {
  const landShas = new Set(journal.filter((e) => e && e.type === 'land' && typeof e.squashSha === 'string').map((e) => e.squashSha));
  const userShas = new Set(journal.filter((e) => e && e.actor === 'user' && typeof e.sha === 'string').map((e) => e.sha));
  const escapes = [];
  let accountedBoundary = reflog.length;
  for (let i = 0; i < reflog.length; i++) {
    const mv = reflog[i];
    const to = mv && typeof mv.newOid === 'string' ? mv.newOid : null;
    // Pilot boundary: the reflog is newest-first, so `pilotStart` and every entry at/under it is
    // PRE-pilot baseline — not audited, never an escape (review #9: "since pilot start").
    if (pilotStart && to === pilotStart) { accountedBoundary = i; break; }
    if (to && (landShas.has(to) || userShas.has(to))) continue;
    escapes.push(mv);
  }
  return { escapes, accounted: accountedBoundary - escapes.length, clean: escapes.length === 0 };
}
