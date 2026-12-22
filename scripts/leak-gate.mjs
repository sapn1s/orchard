#!/usr/bin/env node
/**
 * leak-gate.mjs — private-artifact gate for public release (FEAT-049).
 *
 * Scans for private tokens (project names, home paths, usernames, email).
 * Exits 1 with a file:line listing on any hit; exits 0 clean.
 *
 * TWO MODES (BUG-080):
 *   - REPO MODE (no path arg): scan every git-TRACKED-or-new text file in the
 *     repo at the current directory (git ls-files -co). This is what the
 *     FEAT-050 gatekeeper invokes (cwd = target repo, no arg). Images are
 *     SKIPPED here — the PRIVATE working repo legitimately holds raw dashboard
 *     captures under docs/bugs/assets, and gating them would block every commit.
 *   - TREE MODE (a directory path arg): scan the built mirror TREE the publish
 *     pipeline hands us — literally every file destined for public release,
 *     walked off the filesystem (the tree is not yet a git repo). Here images
 *     ARE gated: any image NOT on the public allowlist (public/, docs/assets/)
 *     is a HARD leak, because dashboard PNGs carry private paths / usernames /
 *     session titles in their pixels that the text scan can never see.
 *
 * Pre-BUG-080 the path arg was ignored entirely: `node leak-gate.mjs <tree>`
 * still scanned the source repo (via `git rev-parse --show-toplevel` from cwd),
 * so the publish pipeline's "final gate" never looked at the tree it shipped.
 *
 * WHAT IT LOOKS FOR. General patterns (keys, passwords, personal email) are in
 * lib/leak-tokens.mjs. The maintainer's private names are read from a file outside
 * the repository; see lib/private-names.mjs. Without that file the gate refuses on
 * the maintainer's machine, and checks general patterns only everywhere else.
 *
 * OUTPUT MODES (BUG-102):
 *   - default: on FAIL, print every hit line + the per-file breakdown (this is
 *     what the FEAT-050 gatekeeper captures verbatim; unchanged, do not touch).
 *   - --summary / --quiet: on FAIL, print only a CAPPED hit list + the summary
 *     line. This exists so a human/agent can READ the result without piping it
 *     into `tail` — which was the BUG-102 defect: a pipeline's exit status is
 *     the LAST command's, so `node leak-gate.mjs | tail -1` exits 0 even on
 *     FAIL and any `gate && git commit` guard proceeds on a leak. The readable
 *     invocation must BE the correct-exit invocation. The sanctioned entry
 *     point is `npm run gate` (scripts/gate.mjs), which never pipes.
 */
import { execFileSync as rawExecFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The token list + the sanctioned LICENSE exemption now live in ONE shared
// module so the commit-time gate (this file) and the authoring-time ticket-write
// guard (scripts/board-tool.mjs) match against the SAME definitions — two
// detectors that disagree would be a worse bug than the leak.
import {
  PRIVATE_NAMES_STATUS, PRIVATE_NAMES_PROBLEM, PRIVATE_NAMES_DIGEST, PRIVATE_NAMES_FROM_PROJECTS, TOKENS,
  scanLine, scanIdentity, scanKeyShapes, scanBinary, allowedHitFor,
  ownProjectTokens, parseAllowlist, allowlistEntryFor, ALLOWLIST_FILE, tokenKindOf,
  credentialFingerprint, privateKeyLines, PEM_TOKEN, DRAFT_MARKER, isCodeContextPath,
  NOREPLY_ADDRESS_SOURCE,
} from './lib/leak-tokens.mjs';
// BUG-268 r4 — the commit-scope blob reader + line-split are shared with the
// container client (git-shim.mjs) so the client's draft-waiver fingerprint input is
// byte-identical to the host scan's BY CONSTRUCTION, not by two copies agreeing.
import { readCommitScopeBlob, scanLinesOf } from './lib/leak-source.mjs';
// BUG-272 — the ONE own-project resolver, shared with the commit path
// (src/server/leak-gate-host.ts delegates to it). Used when no caller supplies
// `--own-project=` (e.g. the ARCH-023 pre-push hook, which runs this gate
// straight from git with no host to resolve the name).
import { resolveOwnProject, mainWorktreeRealTop } from './lib/own-project.mjs';
// BUG-272 r7 — the ONE bounded refusal formatter (whole entries, "+N more", ≤ the host cap).
import { formatRefusal, clipMiddle, LINE_MAX, boundLine, escapeControls } from './lib/refusal-format.mjs';

// BUG-272 r8b (IV run 522cc244) — the --summary (host-capped) EXIT chokepoint, covering what the
// console wrapper below cannot: (1) every git child this file runs goes through execFileSync
// here, whose stderr is CAPTURED in --summary mode (inherited, a git error echoing a path went
// straight to fd 2, unbounded) and whose output buffer defaults to 1 GiB (Node's 1 MB default threw
// ENOBUFS on a >1 MB index listing); (2) an uncaught exception in --summary mode prints ONE bounded
// ABORT line and exits 2 (fail-closed) instead of Node's multi-KB stack dump on exit 1.
const SUMMARY_EXIT = process.argv.includes('--summary') || process.argv.includes('--quiet');
function execFileSync(cmd, args, opts = {}) {
  const o = { maxBuffer: 1024 * 1024 * 1024, ...opts };
  if (SUMMARY_EXIT && o.stdio === undefined) o.stdio = ['pipe', 'pipe', 'pipe'];
  else if (SUMMARY_EXIT && Array.isArray(o.stdio) && o.stdio[2] === 'inherit') o.stdio = [o.stdio[0], o.stdio[1], 'pipe'];
  return rawExecFileSync(cmd, args, o);
}
if (SUMMARY_EXIT) {
  const die = (e) => {
    const msg = e && e.message ? e.message : String(e);
    process.stderr.write(`${boundLine(`LEAK GATE: ABORT — internal error, nothing was cleared (fail-closed): ${msg}`, LINE_MAX)}\n`, () => process.exit(2));
  };
  process.on('uncaughtException', die);
  process.on('unhandledRejection', die);
}

/**
 * FEAT-156 — ONE LIST, NAMED. Every run prints the gate script and the token
 * list that actually ran, so nobody debugs a refusal against a different copy
 * (a target repo's onboarded `scripts/leak-gate.mjs` is a stale local copy; the
 * dashboard / agent commit path runs ORCHARD's). Paths under the home dir print
 * `~`-relative: still unambiguous, and the line can be pasted into a ticket or
 * commit message without itself tripping the home-path token.
 */
const GATE_FILE = fileURLToPath(import.meta.url);
const LIST_FILE = fileURLToPath(new URL('./lib/leak-tokens.mjs', import.meta.url));
const HOME = os.homedir();
const shown = (p) => (HOME && (p === HOME || p.startsWith(HOME + path.sep)) ? `~${p.slice(HOME.length)}` : p);
let listSha = '?';
try {
  listSha = createHash('sha256').update(fs.readFileSync(LIST_FILE)).update(PRIVATE_NAMES_DIGEST).digest('hex').slice(0, 12);
} catch { /* reported as ? */ }
const NAMES_CHECKED = PRIVATE_NAMES_STATUS === 'loaded' ? `${TOKENS.length} private names${PRIVATE_NAMES_FROM_PROJECTS ? ', registered projects included' : ''}` : 'no private-name list on this machine: general patterns only';
const RAN_LINE = `LEAK GATE: ran ${shown(GATE_FILE)} with token list ${shown(LIST_FILE)} (sha256 ${listSha}; ${NAMES_CHECKED})`;
if (PRIVATE_NAMES_PROBLEM) {
  console.error(`LEAK GATE: ABORT — ${PRIVATE_NAMES_PROBLEM} (fail-closed).`);
  process.exit(2);
}

/** Image assets. In TREE mode these are allowlist-gated; in repo mode skipped. */
const IMG_RE = /\.(png|jpe?g|gif|ico|webp|bmp|tiff?|svg)$/i;
/** Non-image binaries — no scannable text, no pixel-leak risk; always skipped. */
const BIN_SKIP_RE = /\.(woff2?|ttf|eot|pdf|zip)$/i;
/**
 * Public image allowlist (BUG-080): path prefixes whose images are CURATED for
 * public release — the app-served assets (public/) and the screenshots the
 * README embeds (docs/assets/, hand-picked in FEAT-049). Every other image
 * (notably docs/bugs/assets/*.png — raw dashboard captures) is a leak.
 * Configurable via LEAK_GATE_IMG_ALLOW (comma-separated path prefixes).
 */
const IMG_ALLOW = (process.env.LEAK_GATE_IMG_ALLOW ?? 'public/,docs/assets/')
  .split(',').map((s) => s.trim()).filter(Boolean);
const isAllowedImage = (rel) => IMG_ALLOW.some((p) => rel.startsWith(p));

/** Recursively list every file under `root` (posix rel paths), skipping .git. */
function walkTree(root) {
  const out = [];
  (function rec(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === '.git') continue;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) rec(abs);
      else if (ent.isFile() || ent.isSymbolicLink()) out.push(path.relative(root, abs).split(path.sep).join('/'));
    }
  })(root);
  return out;
}

// Mode selection: a directory path arg → TREE mode (scan the built mirror);
// otherwise REPO mode (scan the git repo at cwd, as the gatekeeper invokes it).
// Flags (--summary/--quiet) are filtered out so they are never mistaken for the
// tree path arg (BUG-102).
const rawArgs = process.argv.slice(2);
const SUMMARY = rawArgs.includes('--summary') || rawArgs.includes('--quiet');
// BUG-272 r7 — in --summary mode (the host-capped / pasted-refusal mode) NO stderr line is longer
// than the formatter's LINE_MAX: an ABORT diagnostic that embeds a multi-KB path or a git error
// (e.g. `git show :<5 KB path>`) is shortened in its middle here, at one chokepoint, instead of
// at each of the gate's ABORT sites. The verbose default mode is untouched (byte-identical).
// BUG-272 r8 (adjudication, IV run 87f3a8aa: a staged path with ~40 newlines made the
// cannot-read-blob ABORT 106 lines / 16 KB — the per-line clip bounded width, not line count):
// in --summary mode ONE console call is ONE output line. Control characters in the interpolated
// path / git error are escaped (boundLine → escapeControls) before the line is measured, so no
// value can add lines; stderr lines are then clipped to LINE_MAX. Callers that print several
// lines make one call per line. stdout is escaped only (its lines are formatter-bounded already).
if (SUMMARY) {
  const rawError = console.error.bind(console);
  const rawLog = console.log.bind(console);
  console.error = (...args) => rawError(boundLine(args.map(String).join(' '), LINE_MAX));
  console.log = (...args) => rawLog(escapeControls(args.map(String).join(' ')));
}
// BUG-268 — `--json`: emit a STRUCTURED, labels-only verdict (file:line + the hit
// LABEL + its kind, never the matched value/excerpt) on stdout, and nothing else.
// This is what the read-only /api/git-shim/leak-check endpoint returns to an agent
// (including one in a container) so it can see every hit a commit would be refused
// for, without the private token list — or any secret excerpt — ever leaving the
// host. It is a COMMIT-scope verdict only (see the ABORT below): never TREE/PUSH.
const JSON_MODE = rawArgs.includes('--json');
// FEAT-130 — also scan the commit itself, not just working-tree files:
//   --identity            scan `git config user.name`/`user.email` in the repo
//   --commit-msg=<path>   scan the pending commit message file
const SCAN_IDENTITY = rawArgs.includes('--identity');
// FEAT-130 round 2 — the ENFORCEMENT flag. `git commit` records the STAGED
// INDEX, not the working tree, so the round-1 working-tree scan could be
// bypassed by staging a secret and then cleaning/deleting the worktree copy: the
// gate read the clean/absent worktree, passed, and the commit captured the
// staged secret. With --staged, REPO mode scans the exact bytes that will be
// committed — each staged blob read from the index (`git show :<path>`) — for the
// files `git diff --cached` reports. The COMMIT-BLOCKING paths (git.ts commit(),
// the pre-commit hook, the agent git-write gate) pass this; `npm run gate` does
// NOT — it stays a working-tree "am I about to be safe" preflight.
const STAGED = rawArgs.includes('--staged');
// FEAT-169 — the OUTGOING-DELTA scope for the agent COMMIT guard. REPO mode's
// default `git ls-files -co` scans EVERY tracked file, so a pre-existing hit
// anywhere in the tree (a false positive already living in a real project repo)
// blocked every agent commit even when the commit touched none of it. --changed
// scans ONLY what a commit would add: files the working tree changes relative to
// HEAD (staged OR unstaged, `git diff HEAD`) plus untracked-not-ignored files —
// read from the working tree, so `git add secret && git commit` is still caught
// at the pre-exec guard (nothing is staged yet; the file is a working-tree
// change). Deletions carry no outgoing content and are excluded (removing a leak
// must never be blocked). On an unborn HEAD the whole tree IS the first commit's
// outgoing content, so --changed falls back to the full `ls-files -co` set — no
// weaker there. The per-repo allowlist (below) applies here exactly as in every
// other REPO mode. PUSH keeps the full-tree scan (runLeakGateForRepo): a push
// publishes the whole history/tree, so scanning all of it is the conservative,
// destination-independent choice, with false positives waived via .leakgate-allow.
const CHANGED = rawArgs.includes('--changed') && !STAGED;
// ARCH-023 — the PUSH scope: scan exactly what a push transmits. Reads the pre-push hook's
// stdin (`<local ref> <local sha> <remote ref> <remote sha>` per line; `--push-refs=<file>`
// reads the same lines from a file) and scans every object in `<local> --not <remote>` for
// each updated ref (tags included). The remote sha is the value the DESTINATION advertised to
// this push (git hands it to the hook from the live connection), so the range is not the
// host's forgeable guess about the remote. A new ref (remote sha all-zero), or a remote tip
// this repo does not have, scans the ref's FULL history. Every blob (text, binary and image
// bytes), every tree-entry path name, and every commit/tag message and identity is scanned;
// a blob shared by many commits is read and scanned ONCE. Fail-closed: anything that cannot
// be enumerated or read aborts (exit 2), which the hook turns into a refused push.
const PUSH_RANGE = rawArgs.includes('--push-range');
const PUSH_REFS_FILE = (rawArgs.find((a) => a.startsWith('--push-refs=')) ?? '').slice('--push-refs='.length) || null;
// ARCH-023 r10 (REDESIGN, design review bba1368a) — the push DESTINATION's location, i.e. the
// URL git hands the pre-push hook as $2. This is the URL git really pushes to: a pushurl, or one
// hook run per pushurl when a remote has several. What is already published is learned ONLY
// from what that destination advertises:
//   (a) the per-ref remote shas on the hook's stdin, and
//   (b) every tip `git ls-remote <url>` lists that exists in this repository
//       (no terminal prompt, bounded by a timeout).
// The destination holds those commits and all their history, so refusing the push cannot
// un-publish them. They are subtracted from every ref's range, new branches and tags included.
// If (b) cannot be listed, only (a) is subtracted, a new ref scans its full history, and a note
// says so; unjudged content never passes.
// The old source, refs/remotes/<remote NAME>/*, is DELETED. It is the host's own and often
// stale view: after `git remote set-url` to a fresh repository, or a second push location, it
// hid history that the push really sent (IV run 852f687e). A legacy `--push-remote=` from an
// older hook is IGNORED, with a note; it only means (b) is skipped, so the gate scans more and
// never less.
const PUSH_URL = (() => { const a = rawArgs.find((x) => x.startsWith('--push-url=')); return a === undefined ? null : a.slice('--push-url='.length); })();
const LEGACY_PUSH_REMOTE = rawArgs.some((a) => a.startsWith('--push-remote='));
const LS_REMOTE_TIMEOUT_MS = 20_000;
// BUG-272 r7 — internal: a multi-group push parent runs each allowlist group as a child with this
// flag; a FAILING child writes its structured verdict (hits, notes, waiver counts) here instead of
// printing a refusal, so the parent prints ONE bounded refusal for the whole push (BUG-300).
const PUSH_GROUP_REPORT = (rawArgs.find((a) => a.startsWith('--push-group-report=')) ?? '').slice('--push-group-report='.length) || null;
// ARCH-023 r1 (IV finding: replacement-object attack) — the scan must read the objects git
// TRANSMITS, not a local view of them. `refs/replace/*` and grafts are honoured by rev-list and
// cat-file but never sent by push, so a local replacement made the gate read a clean substitute
// while the original secret blob was pushed. Every git this process runs ignores both.
if (PUSH_RANGE) {
  process.env.GIT_NO_REPLACE_OBJECTS = '1';
  process.env.GIT_GRAFT_FILE = '/dev/null';
}
// BUG-272 r3 (independent-verify fail-open #1) — the own-project RESOLVER (own-project.mjs)
// scrubs the repo-redirecting GIT_* vars before it decides which registered project owns this
// repo, but the gate's OWN git children below inherit the ambient env. A GIT_DIR / GIT_WORK_TREE /
// GIT_COMMON_DIR / GIT_OBJECT_DIRECTORY redirect would make the SCAN read one repo's objects while
// the resolver waived a DIFFERENT repo's own-name — a fail-OPEN (scan repo A, exempt repo B's
// name). Scrub those four repo/object-redirecting vars from THIS process's env so every git child
// — scanRoot resolution (below) included — and the resolver key off the SAME repo (cwd / the tree
// path). GIT_INDEX_FILE is deliberately LEFT INTACT: git points it at a temp index for a partial
// `git commit -- <paths>` so the pre-commit `--staged` scan sees exactly what is being committed;
// it selects an index WITHIN this one repo, never another repo, so it cannot cause the divergence.
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) delete process.env[k];
const COMMIT_MSG_PATH = (rawArgs.find((a) => a.startsWith('--commit-msg=')) ?? '').split('=').slice(1).join('=') || null;
// BUG-236 — `--draft-waivers [<repo>]`: run the REPO-mode scan of <repo> (default: the
// repo at cwd) and PRINT a draft `.leakgate-allow` line-waiver for every credential hit
// that still fails. Each draft line starts with the DRAFT marker (empty reason), which parseAllowlist REFUSES by structure, so
// nothing drafted takes effect until a human/agent writes the real reason (and stages it).
// It never edits a file. The path arg here names the repo; it does NOT select TREE mode.
const DRAFT = rawArgs.includes('--draft-waivers');
const argPath = rawArgs.find((a) => !a.startsWith('--'));
const TREE_MODE = Boolean(argPath) && !DRAFT;
// FEAT-156 — the registered name(s) of the project the HOST resolved this repo
// to via the registry (src/server/leak-gate-host.ts). The gate only decides
// which PROJECT-kind tokens those names own (see ownProjectTokens). When a caller
// supplies them (the commit path), those are authoritative. BUG-272: when NO
// caller supplies them (the ARCH-023 pre-push hook runs this gate straight from
// git), the gate resolves them itself from Orchard's registry by matching this
// repo's real path — the SAME derivation the commit path uses (own-project.mjs),
// applied once scanRoot is known (below). Absent + unresolvable = no exemption.
const SUPPLIED_OWN_NAMES = rawArgs.filter((a) => a.startsWith('--own-project=')).map((a) => a.slice('--own-project='.length)).filter(Boolean);
let OWN_PROJECT_NAMES = SUPPLIED_OWN_NAMES;
let OWN_NAMES_RESOLVED = false; // true = resolved from the registry, not caller-supplied
let OWN_PROJECT_ROOT = null; // the root those names were resolved from
if (PUSH_RANGE && (STAGED || rawArgs.includes('--changed') || DRAFT || TREE_MODE || SCAN_IDENTITY || COMMIT_MSG_PATH)) {
  console.error('LEAK GATE: ABORT — --push-range scans the pushed objects only; it cannot be combined with --staged/--changed/--identity/--commit-msg/--draft-waivers or a tree path.');
  process.exit(2);
}
if (TREE_MODE && SUPPLIED_OWN_NAMES.length) {
  console.error('LEAK GATE: ABORT — --own-project is refused in TREE mode (the publish gate never waives a project name).');
  process.exit(2);
}
// BUG-268 — --json is a commit-scope verdict for the leak-check endpoint only; it
// is refused with the history/publish scopes so it can never be mistaken for a
// push/tree audit (whose output shape and waiver rules differ).
if (JSON_MODE && (PUSH_RANGE || TREE_MODE || DRAFT)) {
  console.error('LEAK GATE: ABORT — --json is a commit-scope verdict and cannot be combined with --push-range, a tree path, or --draft-waivers.');
  process.exit(2);
}

let scanRoot;
let files;

// ── ARCH-023: the --push-range enumeration ─────────────────────────────────
/** What one push transmits: tips, the subtracted remote tips, and every object in the range. */
const push = { updates: [], tips: [], nots: [], fullHistory: [], commits: [], tags: [], names: new Map(), malformed: [], blobs: [], chunkOf: [], cache: new Map(), loaded: -1 };
const GIT_MAX = 1024 * 1024 * 1024;
const PUSH_CHUNK_BYTES = 64 * 1024 * 1024;
const gitIn = (args, input) => execFileSync('git', args, { cwd: scanRoot, input, maxBuffer: GIT_MAX, stdio: ['pipe', 'pipe', 'pipe'] });
const objectExists = (sha) => {
  try { execFileSync('git', ['cat-file', '-e', sha], { cwd: scanRoot, stdio: 'ignore' }); return true; } catch { return false; }
};
/** `git cat-file --batch` for `shas` → Map sha → Buffer. Any missing object throws (fail closed). */
function catBatch(shas) {
  const out = new Map();
  if (!shas.length) return out;
  const buf = gitIn(['cat-file', '--batch'], `${shas.join('\n')}\n`);
  let p = 0;
  while (p < buf.length) {
    const nl = buf.indexOf(0x0a, p);
    if (nl < 0) throw new Error('truncated cat-file --batch output');
    const header = buf.subarray(p, nl).toString('utf8');
    const m = header.match(/^([0-9a-f]+) (\w+) (\d+)$/);
    if (!m) throw new Error(`object unreadable: ${header}`);
    const size = Number(m[3]);
    out.set(m[1], buf.subarray(nl + 1, nl + 1 + size));
    p = nl + 1 + size + 1;
  }
  if (out.size !== new Set(shas).size) throw new Error(`cat-file returned ${out.size} of ${shas.length} objects`);
  return out;
}
/** Split [{sha,size}] into batches of ≤ PUSH_CHUNK_BYTES so memory stays bounded on big ranges. */
function chunked(objs) {
  const chunks = [];
  let cur = []; let bytes = 0;
  for (const o of objs) {
    if (cur.length && bytes + o.size > PUSH_CHUNK_BYTES) { chunks.push(cur); cur = []; bytes = 0; }
    cur.push(o); bytes += o.size;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}
/** Every entry name in a raw tree object (binary: `<mode> <name>\0<hash>`). */
function treeEntryNames(buf, hashLen) {
  return treeEntries(buf, hashLen).map((e) => e.name);
}
/** Every entry of a raw tree object: `{ mode, name, sha }`. */
function treeEntries(buf, hashLen) {
  const out = [];
  let p = 0;
  while (p < buf.length) {
    const sp = buf.indexOf(0x20, p);
    const nul = buf.indexOf(0x00, sp + 1);
    if (sp < 0 || nul < 0) throw new Error('malformed tree object');
    out.push({ mode: buf.subarray(p, sp).toString('utf8'), name: buf.subarray(sp + 1, nul).toString('utf8'), sha: buf.subarray(nul + 1, nul + 1 + hashLen).toString('hex') });
    p = nul + 1 + hashLen;
  }
  return out;
}
const ZERO_SHA = /^0+$/;
/** The pre-push stdin (or --push-refs file) → [{ localRef, local, remoteRef, remote, line }]. */
function readPushUpdates() {
  let text;
  try { text = fs.readFileSync(PUSH_REFS_FILE ?? 0, 'utf8'); }
  catch (e) { throw new Error(`cannot read the pushed refs (${PUSH_REFS_FILE ?? 'stdin'}): ${e.message}`); }
  const HEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
  const out = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const f = line.split(' ');
    if (f.length !== 4 || !HEX.test(f[1]) || !HEX.test(f[3])) throw new Error(`malformed pushed-ref line: ${JSON.stringify(line.slice(0, 200))}`);
    out.push({ localRef: f[0], local: f[1], remoteRef: f[2], remote: f[3], line });
  }
  return out;
}
/**
 * ARCH-023 r7 (two-break REDESIGN) — the ONE place a pushed tip is turned into the waivers that
 * judge it. Returns the `.leakgate-allow` blob sha at the tip, or '' for "no waivers".
 *
 * Total over git's closed set of object types, so no valid ref a push can carry aborts here:
 *  - the tip is PEELED first (`<tip>^{}` follows any chain of annotated tags), then
 *  - a commit or tree yields its root tree and the allowlist entry in it;
 *  - a blob carries no tree, so it has no allowlist: '' (no waivers).
 * The old version ran `ls-tree` on the raw tip and aborted the push on a tag pointing at a blob
 * (IV run 01a1f466-b787, a clean push falsely refused).
 *
 * An allowlist entry that is not a regular file (symlink, directory, gitlink) is IGNORED with a
 * note — it waives nothing — rather than aborting: waiving nothing can only refuse MORE, never
 * publish a hit, so the abort bought no safety and refused clean pushes. (The index-scope reader
 * below already treats a non-regular index copy the same way.)
 * Only a genuinely unreadable object throws (fail-closed); every pushed tip was checked to exist.
 */
const tipNotes = new Set();
/**
 * ARCH-023 r11 (IV mx1ofyqg F1, option C) — actionable hints that MUST survive the bounded
 * refusal (printed as `required` lines, never folded into the elidable notes). Today: the
 * "fetch first" hint, set when the destination advertises tips this clone does not have, i.e.
 * the remote moved since the last fetch and commits it already contains may be judged as new.
 * The refusal itself is kept (a safe over-scan); the hint names the one-step way out.
 */
const pushHints = [];
function allowlistBlobAt(tip) {
  const opts = { cwd: scanRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  const type = execFileSync('git', ['cat-file', '-t', `${tip}^{}`], opts).trim();
  if (type === 'blob') return '';
  if (type !== 'commit' && type !== 'tree') throw new Error(`pushed tip ${tip.slice(0, 12)} peels to an unexpected object type '${type}'`);
  const out = execFileSync('git', ['ls-tree', '-z', `${tip}^{tree}`, '--', ALLOWLIST_FILE], opts);
  const recs = out.split('\0').filter(Boolean);
  if (!recs.length) return '';
  const m = recs[0].match(/^(\d{6}) (\w+) ([0-9a-f]+)\t/);
  if (!m || m[2] !== 'blob' || (m[1] !== '100644' && m[1] !== '100755')) {
    tipNotes.add(`LEAK GATE: ${ALLOWLIST_FILE} at the pushed tip ${tip.slice(0, 12)} is not a regular file (mode ${m ? m[1] : '?'}) — IGNORED; it waives nothing.`);
    return '';
  }
  return m[3];
}
/**
 * ARCH-023 r10 — the tips the push DESTINATION advertises that this repository has.
 * Returns { shas, listed, note }.
 * - `git ls-remote <PUSH_URL>` runs with GIT_TERMINAL_PROMPT=0 (no credential prompt) and a
 *   timeout.
 * - Only shas present locally are returned: a tip we do not have cannot be subtracted, and
 *   rev-list would abort on it.
 * - On any failure (no URL, an unusable URL, a network or auth error, a timeout) it returns no
 *   shas and listed:false, plus a note.
 * - Never echoes the URL or git's stderr, since a URL can carry an embedded credential.
 */
function destinationAdvertisedTips() {
  const fallback = (why) => ({ shas: [], listed: false, note: `LEAK GATE: push destination — ${why}; only the per-ref remote tips git handed this hook are subtracted (a new ref scans its full history).` });
  if (PUSH_URL === null) return fallback(LEGACY_PUSH_REMOTE ? 'an older pre-push hook passed --push-remote (a remote NAME, ignored since ARCH-023 r10); reinstall it with scripts/install-hooks.mjs' : 'no --push-url given');
  if (!PUSH_URL || PUSH_URL.startsWith('-') || /[\0\n\r]/.test(PUSH_URL)) return fallback('the --push-url value is not a usable location');
  // ARCH-023 r12 (IV mx1qi39e B): `git ls-remote X` resolves X as a remote NAME first, but `$2` is
  // the push LOCATION. A bare relative path (no ':', not absolute, not already ./ or ../) such as
  // `b` would list a remote that happens to be NAMED `b`, so it is spelled `./b`, which no remote
  // name can be. The hook runs at the work-tree top, as git push resolves it.
  const lsTarget = !PUSH_URL.includes(':') && !path.isAbsolute(PUSH_URL) && !/^\.\.?\//.test(PUSH_URL) ? `./${PUSH_URL}` : PUSH_URL;
  let out;
  try {
    out = execFileSync('git', ['ls-remote', lsTarget], {
      cwd: scanRoot, encoding: 'utf8', maxBuffer: GIT_MAX, timeout: LS_REMOTE_TIMEOUT_MS, killSignal: 'SIGKILL',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
    });
  } catch (e) {
    const why = e && (e.code === 'ETIMEDOUT' || e.signal) ? `listing its refs timed out after ${LS_REMOTE_TIMEOUT_MS / 1000}s` : `listing its refs failed (git ls-remote exit ${e && e.status != null ? e.status : '?'})`;
    return fallback(why);
  }
  const HEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
  const cand = [...new Set(out.split('\n').map((l) => l.split('\t')[0]).filter((s) => HEX.test(s)))];
  if (!cand.length) return { shas: [], listed: true, note: null, missing: 0 };
  const have = gitIn(['cat-file', '--batch-check=%(objectname) %(objecttype)'], `${cand.join('\n')}\n`).toString('utf8').split('\n')
    .map((l) => l.split(' ')).filter((f) => f.length === 2 && HEX.test(f[0]) && f[1] !== 'missing').map((f) => f[0]);
  // r11: "missing" counts advertised BRANCH tips absent here — a remote branch that moved since the
  // last fetch. r12 (IV mx1phrez G3): only tips a `git fetch` would really bring count, i.e. refs a
  // configured fetch refspec of a remote at THIS location maps. A --single-branch/--depth clone
  // never fetches the other branches, so counting them printed FETCH FIRST forever, even on a
  // genuinely new secret. refs/pull/* and the like are never matched by an ordinary refspec.
  const haveSet = new Set(have);
  const fetchers = fetchRemotesFor(PUSH_URL);
  const absent = out.split('\n').map((l) => l.split('\t')).filter((f) => f.length === 2 && HEX.test(f[0]) && f[1].startsWith('refs/heads/') && !haveSet.has(f[0]));
  const remotes = new Set();
  const missingShas = new Set();
  for (const [sha, ref] of absent) {
    const by = fetchers.filter((r) => refspecsFetch(r.refspecs, ref));
    if (!by.length) continue;
    missingShas.add(sha);
    for (const r of by) remotes.add(r.name);
  }
  return { shas: have, listed: true, note: null, missing: missingShas.size, fetchRemotes: [...remotes] };
}
/** r12 — the configured remotes whose FETCH location is `url`, with their fetch refspecs. A fetch
 *  reads only remote.<name>.url, never a pushurl: a remote that fetches from A and pushes to B
 *  cannot bring B's tips, so it must not be named (IV mx1q2kp3 C1). */
function fetchRemotesFor(url) {
  let names = [];
  try { names = gitIn(['remote']).toString('utf8').split('\n').map((s) => s.trim()).filter(Boolean); } catch { return []; }
  const res = [];
  for (const name of names) {
    const urls = new Set();
    for (const a of [['remote', 'get-url', '--all', name], ['config', '--get-all', `remote.${name}.url`]]) {
      try { for (const u of gitIn(a).toString('utf8').split('\n')) if (u.trim()) urls.add(u.trim()); } catch { /* none */ }
    }
    if (!urls.has(url)) continue;
    let refspecs = [];
    try { refspecs = gitIn(['config', '--get-all', `remote.${name}.fetch`]).toString('utf8').split('\n').map((s) => s.trim()).filter(Boolean); } catch { refspecs = []; }
    res.push({ name, refspecs });
  }
  return res;
}
/** r12 — does a plain `git fetch` with these refspecs bring `ref`? (globs: one '*'; '^' negates). */
function refspecsFetch(refspecs, ref) {
  const srcMatch = (src) => {
    const full = src.startsWith('refs/') ? src : `refs/heads/${src}`;
    const star = full.indexOf('*');
    if (star < 0) return full === ref;
    const pre = full.slice(0, star); const post = full.slice(star + 1);
    return ref.length >= pre.length + post.length && ref.startsWith(pre) && ref.endsWith(post);
  };
  let hit = false;
  for (const raw of refspecs) {
    if (raw.startsWith('^')) { if (srcMatch(raw.slice(1).split(':')[0])) return false; continue; }
    const src = raw.replace(/^\+/, '').split(':')[0];
    if (src && srcMatch(src)) hit = true;
  }
  return hit;
}
function enumeratePushRange(updates) {
  const ZERO = ZERO_SHA;
  push.updates = updates;
  // Already published: ONLY what the push destination itself advertises (ARCH-023 r10).
  const adv = destinationAdvertisedTips();
  const published = adv.shas;
  push.published = published.length;
  push.advertisedListed = adv.listed;
  if (adv.note) tipNotes.add(adv.note);
  if (adv.listed && adv.missing > 0) {
    const fetchCmd = adv.fetchRemotes.length === 1 ? `\`git fetch ${adv.fetchRemotes[0]}\`` : `\`git fetch\` for ${adv.fetchRemotes.join(' / ')}`;
    pushHints.push(`LEAK GATE: FETCH FIRST — the push destination advertises ${adv.missing} branch tip(s) this clone does not have but its fetch config would bring (it moved since your last fetch), so commits it may already contain could not be subtracted and are judged here as new. If this refuses on old, already-published commits, run ${fetchCmd} and push again: the gate then judges only what is really new.`);
  }
  for (const s of published) push.nots.push(s);
  for (const u of push.updates) {
    if (ZERO.test(u.local)) continue; // a ref deletion transmits no objects
    if (!objectExists(u.local)) throw new Error(`pushed object ${u.local} (${u.localRef}) is not in this repository`);
    push.tips.push(u.local);
    if (ZERO.test(u.remote)) {
      if (!published.length) push.fullHistory.push(`${u.remoteRef} (new on the remote; ${adv.listed ? 'the destination advertises nothing this repository has' : "the destination's refs could not be listed"})`);
    }
    else if (objectExists(u.remote)) push.nots.push(u.remote);
    else push.fullHistory.push(`${u.remoteRef} (the remote's tip ${u.remote.slice(0, 12)} is not in this repository)`);
  }
  if (!push.tips.length) return;
  const hashLen = push.tips[0].length / 2;
  // Every object reachable from the pushed tips and NOT from what the destination advertised.
  const revs = `${[...push.tips, ...push.nots.map((s) => `^${s}`)].join('\n')}\n`;
  const listed = gitIn(['rev-list', '--objects', '--stdin'], revs).toString('utf8').split('\n').filter(Boolean);
  const pathOf = new Map();
  for (const l of listed) {
    const sp = l.indexOf(' ');
    const sha = sp < 0 ? l : l.slice(0, sp);
    if (!pathOf.has(sha)) pathOf.set(sha, sp < 0 ? '' : l.slice(sp + 1));
  }
  const shas = [...pathOf.keys()];
  const typed = shas.length ? gitIn(['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], `${shas.join('\n')}\n`)
    .toString('utf8').split('\n').filter(Boolean) : [];
  const byType = { commit: [], tag: [], tree: [], blob: [] };
  for (const t of typed) {
    const m = t.match(/^([0-9a-f]+) (\w+) (\d+)$/);
    if (!m) throw new Error(`object unreadable: ${t}`);
    if (byType[m[2]]) byType[m[2]].push({ sha: m[1], size: Number(m[3]), type: m[2] });
  }
  if (typed.length !== shas.length) throw new Error(`typed ${typed.length} of ${shas.length} objects`);
  const treeMap = new Map(); // tree sha (in range) → its entries
  for (const chunk of chunked([...byType.commit, ...byType.tag, ...byType.tree])) {
    const got = catBatch(chunk.map((o) => o.sha));
    for (const o of chunk) {
      const buf = got.get(o.sha);
      if (o.type === 'tree') treeMap.set(o.sha, treeEntries(buf, hashLen));
      else (o.type === 'commit' ? push.commits : push.tags).push({ sha: o.sha, text: buf.toString('utf8') });
    }
  }
  // ARCH-023 r7 (IV run f8a6960f, fail-open): a blob is transmitted ONCE but can sit at SEVERAL
  // paths, and waivers are per path. rev-list names each blob by the first path it met, so a
  // waiver for that path silently waived the same secret at an unwaived path. Every path each
  // pushed blob occupies in every pushed tree is collected here (walk from each pushed commit's
  // root tree, each tag/tip that IS a tree), and the blob is judged once PER PATH below.
  // ARCH-023 r8 (adjudication, IV run daf918b6): PATH NAMES are keyed the same way, by the FULL
  // repo-relative path of each tree entry, built by this one walk. The old scan judged a bare
  // entry NAME against `in:` globs, so a dir under an `in:docs/**` waiver was refused, and a
  // waiver for one path waived the same basename in every other directory. `push.names` maps
  // full path → { name, rel }: the entry NAME is what is scanned (every component of every
  // transmitted path is the name of exactly one walked entry); the FULL path is the waiver key.
  const CANONICAL_MODES = new Set(['40000', '040000', '100644', '100755', '120000', '160000']);
  const blobPaths = new Map();
  const seenAt = new Set();
  const walkedTrees = new Set();
  const walk = (treeSha, prefix) => {
    const stack = [[treeSha, prefix]];
    while (stack.length) {
      const [t, pre] = stack.pop();
      const key = `${t}\0${pre}`;
      if (seenAt.has(key)) continue;
      seenAt.add(key);
      const ents = treeMap.get(t);
      if (!ents) continue; // already published: nothing under it is transmitted
      walkedTrees.add(t);
      for (const e of ents) {
        const p = pre ? `${pre}/${e.name}` : e.name;
        // ARCH-023 r8b (IV run 5b292939): a full path is a trustworthy waiver key only if every
        // component is a canonical name. An entry git's own fsck rejects (empty, `.`, `..`, `.git`,
        // or containing '/') can spell a path it does not sit at (`docs/..` → outside docs), so it
        // is REFUSED outright as a non-waivable hit (fail-closed); no real tool produces one.
        // r8c (IV run f3951c84): the same rule covers MODES — a non-canonical mode (e.g. 40755, which
        // git still reads as a directory) let a tree hide at an alias path the walk never descended.
        if (!e.name || e.name === '.' || e.name === '..' || e.name.includes('/') || e.name.toLowerCase() === '.git'
          || !CANONICAL_MODES.has(e.mode)) push.malformed.push(p);
        push.names.set(p, { name: e.name, rel: p });
        if (e.mode === '40000' || e.mode === '040000') stack.push([e.sha, p]);
        else if (e.mode !== '160000') { if (!blobPaths.has(e.sha)) blobPaths.set(e.sha, new Set()); blobPaths.get(e.sha).add(p); }
      }
    }
  };
  for (const c of push.commits) { const m = /^tree ([0-9a-f]+)$/m.exec(c.text); if (m) walk(m[1], ''); }
  for (const t of push.tags) { const m = /^object ([0-9a-f]+)\ntype tree$/m.exec(t.text); if (m) walk(m[1], ''); }
  for (const tip of push.tips) if (treeMap.has(tip)) walk(tip, '');
  // Fail-closed: a transmitted tree the walk never reached has no known path, so its entry
  // names are judged with rel '': a path-scoped (in:/line:) waiver cannot match an unknown path.
  for (const [t, ents] of treeMap) {
    if (walkedTrees.has(t)) continue;
    for (const e of ents) push.names.set(`(tree ${t.slice(0, 12)} at no known path)/${e.name}`, { name: e.name, rel: '' });
  }
  // ARCH-023 r9 (IV run 3edf5437, fail-open): the walk stops at a tree the remote already has, but
  // waivers are per PATH, so "already published" holds only per (object, path). A subtree
  // published under a waived path (docs/**) and renamed or copied to an unwaived one (src/) sends
  // no new object below the new parent, and its names and blobs went unjudged. Every pushed commit
  // is therefore diffed (no rename detection) against EACH parent; an entry new at its path
  // relative to ALL parents is judged at that path, whether or not its object is new to the remote.
  // Content taken unchanged from a parent at the same path is not re-judged (it was judged when that
  // parent was pushed, or that parent is itself in this push).
  const pushedBlob = new Set(byType.blob.map((o) => o.sha));
  const extraBlobs = new Map(); // published blob sha → Set(new paths)
  const diffNew = (parent, commit) => {
    const args = ['diff-tree', '-r', '-t', '--no-renames', '--no-commit-id', '-z'];
    const recs = gitIn(parent ? [...args, parent, commit] : [...args, '--root', commit]).toString('utf8').split('\0');
    const got = new Map();
    for (let i = 0; i + 1 < recs.length; i += 2) {
      const m = /^:\d+ (\d+) [0-9a-f]+ ([0-9a-f]+) ([A-Z])\d*$/.exec(recs[i]);
      if (!m) throw new Error(`unparseable diff-tree record for ${commit.slice(0, 12)}: ${JSON.stringify(recs[i].slice(0, 80))}`);
      if (m[3] !== 'D') got.set(recs[i + 1], { mode: m[1].replace(/^0+(?=\d{5})/, ''), sha: m[2] });
    }
    return got;
  };
  // With nothing subtracted every reachable object is transmitted and the walk already saw every path.
  for (const c of push.nots.length ? push.commits : []) {
    const header = c.text.split('\n\n')[0];
    const parents = [...header.matchAll(/^parent ([0-9a-f]+)$/gm)].map((m) => m[1]);
    const diffs = parents.length ? parents.map((p) => diffNew(p, c.sha)) : [diffNew(null, c.sha)];
    const [first, ...rest] = diffs;
    for (const [p, e] of first) {
      if (!rest.every((d) => d.get(p)?.sha === e.sha)) continue; // unchanged vs some parent
      const name = p.slice(p.lastIndexOf('/') + 1);
      if (!push.names.has(p)) {
        if (!name || name === '.' || name === '..' || name.toLowerCase() === '.git' || !CANONICAL_MODES.has(e.mode)) push.malformed.push(p);
        push.names.set(p, { name, rel: p });
      }
      if (e.mode === '40000' || e.mode === '160000') continue;
      if (pushedBlob.has(e.sha)) { if (!blobPaths.has(e.sha)) blobPaths.set(e.sha, new Set()); blobPaths.get(e.sha).add(p); }
      else { if (!extraBlobs.has(e.sha)) extraBlobs.set(e.sha, new Set()); extraBlobs.get(e.sha).add(p); }
    }
  }
  const extraTyped = extraBlobs.size ? gitIn(['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], `${[...extraBlobs.keys()].join('\n')}\n`)
    .toString('utf8').split('\n').filter(Boolean) : [];
  const extra = [];
  for (const t of extraTyped) {
    const m = t.match(/^([0-9a-f]+) (\w+) (\d+)$/);
    if (!m) throw new Error(`object unreadable: ${t}`);
    if (m[2] !== 'blob') continue;
    for (const p of extraBlobs.get(m[1])) extra.push({ sha: m[1], size: Number(m[3]), path: p });
  }
  if (extraTyped.length !== extraBlobs.size) throw new Error(`typed ${extraTyped.length} of ${extraBlobs.size} re-pathed objects`);
  push.blobs = byType.blob.flatMap((o) => {
    const paths = new Set(blobPaths.get(o.sha) ?? []);
    const first = pathOf.get(o.sha) || '';
    if (first) paths.add(first);
    if (!paths.size) paths.add('');
    return [...paths].map((p) => ({ sha: o.sha, size: o.size, path: p }));
  }).concat(extra);
  push.chunks = chunked(push.blobs);
  push.chunks.forEach((c, ci) => { for (let k = 0; k < c.length; k++) push.chunkOf.push(ci); });
}
/** The bytes of pushed blob #fi, loaded one bounded chunk at a time (the scan loop walks in order). */
function pushBlob(fi) {
  const ci = push.chunkOf[fi];
  if (push.loaded !== ci) { push.cache = catBatch(push.chunks[ci].map((o) => o.sha)); push.loaded = ci; }
  const b = push.cache.get(push.blobs[fi].sha);
  if (!b) throw new Error(`blob ${push.blobs[fi].sha} unreadable`);
  return b;
}
/** FEAT-156 — index path → mode (only filled in --staged mode). */
const modeOf = new Map();
// In --staged mode the file bytes come from the index, not the worktree; readBuf
// is set to a git-show-of-the-blob reader so the scan loop is source-agnostic.
// BUG-268 r4 — the worktree/TREE default and the --staged reader below both go
// through the SHARED readCommitScopeBlob (= the client's reader), so the host scan
// and the container client read the exact same bytes for a hit's fingerprint.
let readBuf = (_abs, rel) => readCommitScopeBlob(scanRoot, rel, 'worktree');
if (TREE_MODE) {
  scanRoot = path.resolve(argPath);
  if (!fs.existsSync(scanRoot) || !fs.statSync(scanRoot).isDirectory()) {
    console.error(`LEAK GATE: ABORT — '${argPath}' is not a directory to scan.`);
    process.exit(2);
  }
  files = walkTree(scanRoot);
} else {
  scanRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', cwd: DRAFT && argPath ? path.resolve(argPath) : process.cwd() }).trim();
  if (PUSH_RANGE) {
    let updates;
    const groups = new Map();
    try {
      updates = readPushUpdates();
      for (const u of updates) {
        if (ZERO_SHA.test(u.local)) continue;
        if (!objectExists(u.local)) throw new Error(`pushed object ${u.local} (${u.localRef}) is not in this repository`);
        const b = allowlistBlobAt(u.local);
        if (!groups.has(b)) groups.set(b, []);
        groups.get(b).push(u);
      }
    } catch (e) {
      console.error(`LEAK GATE: ABORT — cannot enumerate the pushed refs and their ${ALLOWLIST_FILE}: ${e && e.message ? e.message.split('\n')[0] : e}`);
      process.exit(2);
    }
    // ARCH-023 r2 — each ref is judged by the waivers at ITS OWN tip. Refs that share one
    // allowlist version are scanned together (blobs deduped); a push whose refs carry different
    // versions runs one scan per version and fails if ANY fails (worst exit wins).
    if (groups.size > 1) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'leak-gate-push-'));
      let worst = 0;
      // BUG-272 r7 / BUG-300 — in --summary mode the children's output is CAPTURED, not inherited:
      // a failing child hands back its structured verdict (--push-group-report) and the parent
      // prints ONE refusal through the same bounded formatter as a single-group push (AGENT block
      // first, every failing group's hits before any passing group's lines, one combined cap).
      // The default verbose mode keeps the inherited per-group stream (nothing caps it).
      const runs = [];
      try {
        let k = 0;
        for (const [blob, list] of groups) {
          const f = path.join(tmp, `refs-${k}`);
          const rf = path.join(tmp, `report-${k}.json`);
          k++;
          fs.writeFileSync(f, `${list.map((u) => u.line).join('\n')}\n`);
          const header = `LEAK GATE: push group ${k}/${groups.size} — ${list.map((u) => u.remoteRef).join(', ')} judged by ${blob ? `the ${ALLOWLIST_FILE} at its tip (blob ${blob.slice(0, 12)})` : `no ${ALLOWLIST_FILE} (none at its tip)`}`;
          const args = [GATE_FILE, ...rawArgs.filter((a) => !a.startsWith('--push-refs=') && !a.startsWith('--push-group-report=')), `--push-refs=${f}`, ...(SUMMARY ? [`--push-group-report=${rf}`] : [])];
          if (!SUMMARY) console.log(header);
          const r = spawnSync(process.execPath, args, { cwd: scanRoot, stdio: ['ignore', SUMMARY ? 'pipe' : 'inherit', SUMMARY ? 'pipe' : 'inherit'], encoding: 'utf8', maxBuffer: GIT_MAX });
          const code = r.status === null ? 2 : r.status;
          let report = null;
          if (SUMMARY && code === 1) { try { report = JSON.parse(fs.readFileSync(rf, 'utf8')); } catch { report = null; } }
          // A child that FAILED without a readable report, or exited with anything but 0/1, is an
          // abort of the whole push (fail-closed).
          const eff = code === 0 || (code === 1 && (report || !SUMMARY)) ? code : 2;
          runs.push({ header, code: eff, report, stdout: r.stdout ?? '', stderr: r.stderr ?? '' });
          if (eff === 2 || (eff !== 0 && worst !== 2)) worst = eff === 0 ? worst : Math.max(worst, eff);
        }
      } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
      if (SUMMARY) {
        const aborted = runs.find((x) => x.code === 2);
        if (aborted) {
          // Relay the aborting group's own (short, already-bounded) diagnostics, ABORT line on stderr.
          const items = [
            { text: aborted.header, stream: 'out', kind: 'required' },
            ...aborted.stdout.split('\n').filter(Boolean).map((text) => ({ text, stream: 'out', kind: 'entry' })),
            ...aborted.stderr.split('\n').filter(Boolean).map((text) => ({ text, stream: 'err', kind: 'required' })).slice(-4),
            { text: 'LEAK GATE: ABORT — a push group could not be scanned; the whole push is refused (fail-closed).', stream: 'err', kind: 'required' },
          ];
          const { out, err } = formatRefusal(items, { more: (n) => `… (+${n} more line(s) from that group)`, omitted: (n) => `(+${n} line(s) omitted)` });
          for (const l of out) console.log(l);
          for (const l of err) console.error(l);
          process.exit(2);
        }
        const failing = runs.filter((x) => x.code === 1);
        if (failing.length) {
          const seen = new Set();
          const hitList = [];
          for (const x of failing) {
            for (const h of x.report.hits) {
              const key = `${h.at}\0${h.token}`;
              if (!seen.has(key)) { seen.add(key); hitList.push(h); }
            }
          }
          const noteLines = [
            ...runs.map((x) => `${x.header} — ${x.code === 0 ? 'PASS' : `FAIL (${x.report.hitCount} hit(s))`}`),
            ...[...new Set(failing.flatMap((x) => x.report.notes))],
          ];
          const sum = (f) => failing.reduce((n, x) => n + f(x.report), 0);
          const filesHit = new Set(failing.flatMap((x) => x.report.files)).size;
          const imgN = sum((r) => r.imgHits);
          const failLine = `LEAK GATE: FAIL — ${hitList.length} hit(s)${imgN ? ` (incl. ${imgN} non-allowlisted image(s))` : ''} in ${filesHit} file(s) across ${groups.size} push group(s) [PUSH ${updates.length} ref update(s); ${failing.length} of ${groups.size} allowlist group(s) failed].`;
          emitSummaryFail({
            hitList, noteLines, failLine, hintLines: [...new Set(failing.flatMap((x) => x.report.hints || []))],
            waived: { own: sum((r) => r.waived.own), list: sum((r) => r.waived.list), sanctioned: sum((r) => r.waived.sanctioned) },
          });
        }
        // One call per line (the --summary console is one-call-one-line, see the top of file).
        for (const x of runs) {
          console.log(x.header);
          for (const l of x.stdout.split('\n')) if (l) console.log(l);
          for (const l of x.stderr.split('\n')) if (l) console.error(l);
        }
      }
      process.exit(worst);
    }
    try {
      enumeratePushRange(updates);
    } catch (e) {
      console.error(`LEAK GATE: ABORT — cannot enumerate the pushed objects: ${e && e.message ? e.message.split('\n')[0] : e}`);
      process.exit(2);
    }
    files = push.blobs.map((b) => b.path || `(unnamed blob ${b.sha})`);
    readBuf = (_abs, _rel, fi) => pushBlob(fi);
  } else if (STAGED) {
    // ENFORCEMENT: the bytes to be committed are the STAGED INDEX. Enumerate the
    // paths git will record (Added/Copied/Modified/Renamed — a Deletion carries
    // no content to leak) and read each blob straight from the index. This is
    // immune to any index≠worktree divergence: it never touches the worktree.
    // Only REGULAR-FILE blobs (mode 100644/100755) are scanned — symlinks
    // (120000) and gitlinks/submodules (160000) are skipped, matching worktree
    // mode's `isFile()` skip; `git show :<symlink>` would otherwise scan the raw
    // link TARGET path (a scratch symlink to this repo would false-positive on
    // the home path in its target), not committed file content.
    const staged = execFileSync('git', ['ls-files', '-s', '-z'],
      { cwd: scanRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
    for (const rec of staged) {
      const m = rec.match(/^(\d{6}) [0-9a-f]+ \d\t(.*)$/s);
      if (m) modeOf.set(m[2], m[1]);
    }
    // --diff-filter=ACMRT: Added/Copied/Modified/Renamed AND Type-changed. The
    // round-2 enumeration dropped T, so changing a tracked symlink/gitlink INTO a
    // regular file whose blob carried a secret was never read — the blob is in the
    // index, `git diff --cached` (T) reports it, but the ACMR filter excluded it
    // (round-2 verifier CRITICAL). A Deletion (D) still carries no content to leak.
    files = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z'],
      { cwd: scanRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      .split('\0').filter(Boolean)
      .filter((rel) => { const m = modeOf.get(rel); return m === '100644' || m === '100755'; });
    readBuf = (_abs, rel) => readCommitScopeBlob(scanRoot, rel, 'staged', { gitBin: 'git' });
  } else if (CHANGED) {
    // FEAT-169 — OUTGOING DELTA only (the agent commit guard). Fail CLOSED on any
    // git error here: a scope we cannot enumerate is not one we can clear. We must
    // also distinguish an UNBORN HEAD (first commit — scan everything, it is all
    // outgoing) from a genuine rev-parse failure (corruption / not a repo — abort),
    // because "treat a failure as unborn" would silently narrow to the whole tree
    // on an error (leak-gate review finding 10).
    let hasHead = false;
    try {
      execFileSync('git', ['rev-parse', '-q', '--verify', 'HEAD'], { cwd: scanRoot, stdio: ['ignore', 'ignore', 'pipe'] });
      hasHead = true;
    } catch (e) {
      // `rev-parse -q --verify HEAD` exits 1 with NO stderr when HEAD is unborn;
      // any stderr (or another exit code) is a real failure → abort, do not narrow.
      const stderr = (e && e.stderr ? e.stderr.toString() : '').trim();
      if (stderr) {
        console.error(`LEAK GATE: ABORT — cannot resolve HEAD for --changed scope: ${stderr}`);
        process.exit(2);
      }
      hasHead = false;
    }
    try {
      if (!hasHead) {
        // Unborn branch: the entire tree is the first commit's outgoing content.
        files = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], { cwd: scanRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
          .split('\0').filter(Boolean);
      } else {
        // Tracked files that differ from HEAD (staged OR unstaged), minus deletions
        // (--diff-filter=ACMRT), UNION untracked-but-not-ignored. A rename surfaces
        // the destination path (R); its source is a deletion and is excluded. NUL
        // delimited so a newline in a path can never split one entry into two.
        const tracked = execFileSync('git', ['diff', '--name-only', '--diff-filter=ACMRT', '-z', 'HEAD'], { cwd: scanRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
          .split('\0').filter(Boolean);
        const untracked = execFileSync('git', ['ls-files', '-z', '-o', '--exclude-standard'], { cwd: scanRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
          .split('\0').filter(Boolean);
        files = [...new Set([...tracked, ...untracked])];
      }
    } catch (e) {
      console.error(`LEAK GATE: ABORT — cannot enumerate the --changed outgoing set: ${e.message}`);
      process.exit(2);
    }
  } else {
    // -co --exclude-standard: tracked PLUS untracked-but-not-ignored files, so a
    // new file headed for the public tree is gated before it is ever `git add`ed.
    files = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], { cwd: scanRoot, encoding: 'utf8' })
      .split('\0').filter(Boolean);
  }
}

// ── BUG-272: resolve own-project from the registry when no caller supplied it ──
// The commit path passes --own-project=; the ARCH-023 pre-push hook does not (it
// runs this gate straight from git). TREE mode is the final publish gate and
// never waives a project name, so it is never resolved there. Any doubt (no git
// repo, no registered project at this exact path, or more than one) yields no
// names — never a wider exemption. This is the SAME match the commit path uses.
// BUG-341 — the root is needed even when the caller supplies the names: the checks below
// compare against the project's main checkout, not the linked worktree being scanned.
if (!TREE_MODE) {
  const own = resolveOwnProject(scanRoot);
  OWN_PROJECT_ROOT = own.root;
  if (!SUPPLIED_OWN_NAMES.length) {
    OWN_PROJECT_NAMES = own.names;
    OWN_NAMES_RESOLVED = OWN_PROJECT_NAMES.length > 0;
  }
}

// ── FEAT-156: own-project exemption ────────────────────────────────────────
const notes = [];
let ownTokens = new Set();
if (OWN_PROJECT_NAMES.length) {
  let real = scanRoot;
  try { real = fs.realpathSync(scanRoot); } catch { /* keep as-is */ }
  // BUG-341 — both checks below use the root the names came from. A linked worktree of the
  // gate's own checkout must be refused exactly like that checkout.
  const mainTop = OWN_PROJECT_ROOT || mainWorktreeRealTop(scanRoot) || real;
  let orchardRoot = path.resolve(path.dirname(GATE_FILE), '..');
  try { orchardRoot = fs.realpathSync(orchardRoot); } catch { /* keep as-is */ }
  if (mainTop === orchardRoot || real === orchardRoot) {
    notes.push(`LEAK GATE: own-project — refused: this is the gate's own checkout, which carries no project's exemption (${OWN_PROJECT_NAMES.length} name(s) supplied, 0 waivable).`);
  } else {
    ownTokens = ownProjectTokens(OWN_PROJECT_NAMES, path.basename(mainTop));
    const origin = OWN_NAMES_RESOLVED ? 'resolved from Orchard\'s registry for the project at this path' : 'supplied by the caller';
    notes.push(`LEAK GATE: own-project — ${OWN_PROJECT_NAMES.length} registered name(s) ${origin}; waivable in this repo: ${ownTokens.size ? [...ownTokens].map((t) => `[${t}]`).join(' ') : 'none (a project token is waived only when it matches BOTH the registered name and this repo directory)'}`);
  }
}

// ── FEAT-156: per-repo allowlist ───────────────────────────────────────────
// The allowlist is ONLY ever the copy in the git INDEX (= HEAD's copy, or the
// staged one if the commit changes it), read with `git show :<file>`, in EVERY
// repo mode. Never the working-tree file: an untracked, ignored
// (.git/info/exclude) or locally-edited `.leakgate-allow` is exactly what nobody
// reviewed, and the agent pre-exec guard runs the working-tree scan BEFORE
// anything is staged — reading the disk copy there let an uncommitted, hidden
// allowlist waive a foreign project's name for `git add f && git commit`
// (FEAT-156 round-1 clean-room verify: BROKEN). The index copy is what the next
// commit carries, and a commit that changes it prints its entries (below).
// TREE mode is the final publish gate and never honours a file inside the tree.
let allowEntries = [];
{
  const abs = path.join(scanRoot, ALLOWLIST_FILE);
  let text = null;
  if (TREE_MODE) {
    if (fs.existsSync(abs)) notes.push(`LEAK GATE: ${ALLOWLIST_FILE} inside the scanned tree is IGNORED in TREE mode (a tree cannot waive its own publication).`);
  } else if (PUSH_RANGE) {
    // ARCH-023 — a push publishes COMMITTED history, so the waivers that count are the ones the
    // pushed tip itself carries (reviewed and published with it), never the local index or disk.
    // Refs carrying different allowlists in one push are refused: push them separately.
    // r2: refs with different versions were split into separate runs above, so every tip here
    // carries the same one; re-checked fail-closed.
    const versions = new Map();
    for (const t of push.tips) {
      let blob;
      try { blob = allowlistBlobAt(t); }
      catch (e) { console.log(RAN_LINE); console.error(`LEAK GATE: ABORT — cannot read ${ALLOWLIST_FILE} at ${t.slice(0, 12)}: ${String(e.message).split('\n')[0]} (fail-closed).`); process.exit(2); }
      versions.set(blob, t);
    }
    if (versions.size > 1) {
      console.log(RAN_LINE);
      console.error(`LEAK GATE: ABORT — internal: one push group carries ${versions.size} ${ALLOWLIST_FILE} versions (fail-closed).`);
      process.exit(2);
    }
    for (const n of tipNotes) notes.push(n);
    const blob = [...versions.keys()][0] || '';
    if (blob) {
      text = execFileSync('git', ['cat-file', 'blob', blob], { cwd: scanRoot, encoding: 'utf8' });
      notes.push(`LEAK GATE: ${ALLOWLIST_FILE} — read from the pushed tip ${[...versions.values()][0].slice(0, 12)} (the committed copy, not the index).`);
    }
  } else {
    // stage-0 index entry only (a conflicted allowlist is not a reviewed one).
    const rec = execFileSync('git', ['ls-files', '-s', '-z', '--', ALLOWLIST_FILE], { cwd: scanRoot, encoding: 'utf8' })
      .split('\0').filter(Boolean).map((r) => r.match(/^(\d{6}) ([0-9a-f]+) (\d)\t/s)).filter(Boolean);
    const entry = rec.length === 1 && rec[0][3] === '0' ? rec[0] : null;
    if (rec.length && !entry) {
      notes.push(`LEAK GATE: ${ALLOWLIST_FILE} is in a conflicted/unmerged state in the index — IGNORED.`);
    } else if (entry && entry[1] !== '100644' && entry[1] !== '100755') {
      notes.push(`LEAK GATE: ${ALLOWLIST_FILE} is in the index as a non-regular file (mode ${entry[1]}) — IGNORED.`);
    } else if (entry) {
      text = execFileSync('git', ['show', `:${ALLOWLIST_FILE}`], { cwd: scanRoot, encoding: 'utf8' });
      let disk = null;
      try { if (fs.lstatSync(abs).isFile()) disk = fs.readFileSync(abs, 'utf8'); } catch { /* absent on disk */ }
      if (disk !== text) notes.push(`LEAK GATE: ${ALLOWLIST_FILE} in the working tree differs from the index — the INDEX copy governs; stage the edit to use it.`);
    } else if (fs.existsSync(abs)) {
      notes.push(`LEAK GATE: ${ALLOWLIST_FILE} exists in the working tree but is NOT in the index (untracked or ignored) — IGNORED; stage and commit it to use it.`);
    }
  }
  if (text !== null) {
    const { entries, errors } = parseAllowlist(text);
    if (errors.length && DRAFT) {
      // Drafting is advisory (it never passes anything): an invalid index allowlist is
      // reported and IGNORED, so every credential hit gets a draft.
      for (const e of errors) notes.push(`LEAK GATE: ${e}`);
      notes.push(`LEAK GATE: draft mode — the index ${ALLOWLIST_FILE} is invalid and was ignored; drafting for every hit.`);
    } else if (errors.length) {
      const abortLine = `LEAK GATE: ABORT — ${errors.length} invalid ${ALLOWLIST_FILE} entr${errors.length === 1 ? 'y' : 'ies'}; nothing was waived and nothing passes until it is fixed (fail-closed).`;
      if (SUMMARY) {
        // BUG-272 r7 — the same bounded formatter as a FAIL: an allowlist with hundreds of bad
        // lines lists whole entries + "+N more" under the host cap; the ABORT line always prints.
        const { out, err } = formatRefusal([
          // The same AGENT block leads, so a pasted ABORT names the valid waiver forms to fix to.
          ...agentFixBlock().map((text) => ({ text, stream: 'out', kind: 'required' })),
          { text: RAN_LINE, stream: 'out', kind: 'required' },
          ...errors.map((e) => ({ text: `LEAK GATE: ${e}`, stream: 'err', kind: 'entry' })),
          { text: abortLine, stream: 'err', kind: 'required' },
        ], { moreStream: 'err', more: (n) => `LEAK GATE: … (+${n} more invalid entr(ies) — an unpiped run lists them all)`, omitted: (n) => `(+${n} omitted)` });
        for (const l of out) console.log(l);
        for (const l of err) console.error(l);
        process.exit(2);
      }
      console.log(RAN_LINE);
      for (const e of errors) console.error(`LEAK GATE: ${e}`);
      console.error(abortLine);
      process.exit(2);
    }
    if (!errors.length) allowEntries = entries;
    if (!errors.length) notes.push(`LEAK GATE: ${ALLOWLIST_FILE} — ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} loaded from ${PUSH_RANGE ? 'the pushed tip' : 'the git index'}.`);
    if (!errors.length && STAGED && files.includes(ALLOWLIST_FILE)) {
      notes.push(`LEAK GATE: NOTE — this commit ADDS/CHANGES ${ALLOWLIST_FILE}; its entries are part of what you are approving:`);
      for (const e of entries) {
        notes.push(`LEAK GATE:   line ${e.lineNo}: ${e.token ? `[${e.token}]` : ''}${e.match ? ` match:<${e.match.length} chars>` : ''}${e.line ? ` line:${e.line}` : ''}${e.in ? ` in:${e.in}` : ' (every file)'} — ${e.reason}`);
      }
    }
  }
}
const allowUsed = new Map();

/** BUG-236 — `--draft-waivers` output: one draft entry (or a NOT-waivable note) per hit. */
const drafts = [];

let hits = 0;
let imgHits = 0;
const perFile = new Map();
// Collect every hit line. In default mode we print each immediately (preserving
// the exact verbatim output the gatekeeper/verify-gatekeeper depend on). In
// --summary mode we defer and print a capped list at the end (BUG-102).
const hitLines = [];
/** Hits waived by ALLOWED_HITS. Always reported, so the waiver is never silent. */
const allowedHits = [];
/** FEAT-156 — hits waived by the own-project exemption / the per-repo allowlist. */
const ownWaived = [];
const listWaived = [];
// ARCH-023 — a push range holds many versions of the same files, which share almost every
// line; the matcher is a pure function of the line, so each distinct line is matched ONCE.
const lineMemo = new Map();
// BUG-268 — `codeContext` (from the file extension) tells the assignment detector
// whether an unquoted bare value is a code reference or a literal; it is a per-FILE
// constant, so the push-range memo keys on it alongside the line.
const lineHits = (line, codeContext) => {
  if (!PUSH_RANGE) return scanLine(line, { codeContext });
  const key = `${codeContext ? 'C' : 't'}\u0000${line}`;
  let r = lineMemo.get(key);
  if (r === undefined) { r = scanLine(line, { codeContext }); if (lineMemo.size < 4_000_000) lineMemo.set(key, r); }
  return r;
};
const emitHit = (s) => { hitLines.push(s); if (!SUMMARY && !JSON_MODE) console.error(s); };
// BUG-268 — a labels-only structured record per hit (file:line + label + kind,
// NEVER the matched value). Populated at every hit site so both the --json
// listing and the compact, hits-first --summary FAIL block read from ONE source.
const jsonHits = [];
// BUG-268 r2 — a credential hit also carries a paste-ready DRAFT waiver line
// (`waiverDraft`) and a `waivable` flag, so a container agent that cannot run the
// host `--draft-waivers` can get the line:sha256 fingerprint from the read-only
// leak-check endpoint. The fingerprint is sha256(path\0 full-line) — NEVER the
// secret value — exactly what the host gate already prints to an agent on the host;
// the authenticated caller resolves its OWN repo and can already read those bytes,
// so it adds no disclosure. Non-waivable credential material (PEM / the allowlist
// file) carries waivable:false and no draft, mirroring the gate's own rule.
const recordHit = (at, token, extra = {}) => { jsonHits.push({ at, token, kind: tokenKindOf(token), ...extra }); };
for (const [fi, rel] of files.entries()) {
  const abs = path.join(scanRoot, rel);
  // ARCH-023 — in push mode a hit names the blob too: one path can carry many versions.
  const at = PUSH_RANGE ? `${rel}@${push.blobs[fi].sha.slice(0, 10)}` : rel;
  // BUG-268 — source-code file? (an unquoted bare secret value is a reference there,
  // a literal in config/text). Computed once per file; threaded into every scan.
  const codeContext = isCodeContextPath(rel);
  // In --staged mode the content is read from the INDEX (`git show :path`), so
  // the worktree copy being clean, modified, or absent is irrelevant — that
  // divergence was the exact round-1 bypass. In worktree/tree mode, skip
  // deleted/renamed-away paths and non-files (a nested worktree's `path/` dir).
  if (!STAGED && !PUSH_RANGE) {
    if (!fs.existsSync(abs)) continue; // deleted/renamed in working tree but still in index
    // `ls-files -co` can emit DIRECTORY entries (a nested agent worktree with its
    // own .git shows up as `path/`); reading one is EISDIR and killed the gate.
    if (!fs.lstatSync(abs).isFile()) continue;
  }

  if (IMG_RE.test(rel)) {
    // TREE mode: a non-allowlisted image IS a leak (pixels can carry private
    // data the text scan cannot). REPO mode: raster images are fine in the
    // private working repo — skip them (no regression for the gatekeeper).
    if (TREE_MODE && !isAllowedImage(rel)) {
      hits++; imgHits++;
      perFile.set(rel, (perFile.get(rel) ?? 0) + 1);
      recordHit(`${rel}:0`, 'private image — not on public allowlist');
      emitHit(`${rel}:0: [private image — not on public allowlist] binary image would ship in the public tree`);
    }
    // FEAT-130 r3: an SVG is XML TEXT and can embed a credential in bytes the
    // pixel/allowlist rule never sees (round-2 verifier HIGH: a github_pat_ inside
    // a text .svg — and SVGs live under the very public/ + docs/assets/ dirs the
    // TREE allowlist waives without content-scanning — shipped end to end).
    // Content-scan SVGs for the high-signal KEY/assignment shapes in EVERY mode.
    // Raster images are NOT text-scanned (huge false-positive risk over random
    // pixel bytes; their pixel-leak risk is the TREE allowlist's job).
    // ARCH-023 — a PUSH also byte-scans raster images: the pushed blob's bytes are published
    // verbatim, and a credential embedded in a .png is exactly break (b).
    if (/\.svg$/i.test(rel) || PUSH_RANGE) {
      let sbuf;
      try { sbuf = readBuf(abs, rel, fi); }
      catch (e) {
        console.error(`LEAK GATE: ABORT — cannot read ${STAGED ? 'staged blob' : PUSH_RANGE ? 'pushed blob' : 'file'} '${rel}': ${e.message}`);
        process.exit(2);
      }
      for (const { token, match } of scanBinary(sbuf.toString('latin1'), { codeContext })) {
        hits++;
        perFile.set(rel, (perFile.get(rel) ?? 0) + 1);
        recordHit(`${at}:0`, token);
        emitHit(`${at}:0: [${token}] embedded in ${/\.svg$/i.test(rel) ? 'svg' : 'image'}: ${String(match).slice(0, 80)}`);
      }
    }
    continue;
  }
  let buf;
  try { buf = readBuf(abs, rel, fi); }
  catch (e) {
    // Fail-closed: a staged blob we cannot read is not a blob we can clear.
    console.error(`LEAK GATE: ABORT — cannot read ${STAGED ? 'staged blob' : PUSH_RANGE ? 'pushed blob' : 'file'} '${rel}': ${e.message}`);
    process.exit(2);
  }
  // FEAT-130 — binary / skipped files were a blind spot: a secret embedded in a
  // font/pdf/zip or any NUL-containing blob was never scanned. We do not run the
  // full text scan (email/assignment classes flood on binary noise), but we DO
  // look for the high-signal KEY/PEM shapes, which have negligible false-positive
  // risk. Images are excluded — their pixels are handled by TREE-mode allowlist.
  if (BIN_SKIP_RE.test(rel) || buf.includes(0)) {
    // FEAT-130 r3: scanBinary (not scanKeyShapes) so the assignment /
    // connection-string classes are scanned too — round-2 verifier HIGH: a
    // staged `apikey=<body>` + one trailing NUL downgraded the WHOLE blob to
    // KEY/PEM-only and slipped. Email is still excluded (floods on binary noise).
    for (const { token, match } of scanBinary(buf.toString('latin1'), { codeContext })) {
      hits++;
      perFile.set(rel, (perFile.get(rel) ?? 0) + 1);
      recordHit(`${at}:0`, token);
      emitHit(`${at}:0: [${token}] embedded in binary/skipped file: ${String(match).slice(0, 80)}`);
    }
    continue;
  }
  const lines = scanLinesOf(buf);
  // BUG-236 — private-key material (a BEGIN…PRIVATE KEY block, header to END line,
  // unterminated = to EOF) is never waivable; computed per file, no cap.
  const pemLines = privateKeyLines(lines);
  lines.forEach((line, i) => {
    for (const hit of lineHits(line, codeContext)) {
      const { token } = hit;
      const allowed = allowedHitFor(rel, token, line);
      if (allowed) {
        allowedHits.push(`${rel}:${i + 1}: [${token}] ALLOWED — ${allowed.why}`);
        continue;
      }
      // FEAT-156 — judged PER HIT: a waiver covers this one hit; every other hit on
      // the same line is judged on its own. Waiver lines name the label + file:line
      // only, never the matched value. A credential waiver is keyed to this exact
      // path + this full line (BUG-236), so the lookup gets the line and whether it
      // is private-key material.
      if (ownTokens.has(token)) {
        ownWaived.push(`${rel}:${i + 1}: [${token}] own-project — this repo is the registered home of that project`);
        continue;
      }
      const pem = pemLines.has(i);
      const entry = allowlistEntryFor(allowEntries, rel, hit, { line, pem });
      if (entry) {
        allowUsed.set(entry, (allowUsed.get(entry) ?? 0) + 1);
        listWaived.push(`${rel}:${i + 1}: [${token}] ${ALLOWLIST_FILE}:${entry.lineNo} — ${entry.reason}`);
        continue;
      }
      hits++;
      perFile.set(rel, (perFile.get(rel) ?? 0) + 1);
      const isCred = tokenKindOf(token) === 'credential';
      const neverWaivable = isCred && (pem || token === PEM_TOKEN || rel.split('/').pop() === ALLOWLIST_FILE);
      const fp = isCred && !neverWaivable ? credentialFingerprint(rel, line) : null;
      // BUG-268 r3 (option b) — the structured/leak-check listing carries LABELS +
      // `waivable` ONLY, never the line:sha256 fingerprint. The fingerprint is a hash
      // of the exact path + full line; returning it from the read-only host endpoint
      // turned a cross-project caller (another project's grantKey + the shared shim
      // secret) into an offline guess-verification oracle for a low-entropy secret on a
      // flagged line. The paste-ready DRAFT waiver is now rebuilt CLIENT-SIDE by
      // `orchard-leak-check` from the caller's OWN working copy / staged blob — bytes
      // only the legitimate owner holds — so the oracle is closed structurally,
      // whatever the container uid model. `waivable` (fp computable here) is a label,
      // not the fingerprint, and still tells the client which hits can be drafted.
      // `fp` is a HOST-INTERNAL dedup discriminator for the leak-check merge only
      // (runLeakCheckForRepoAsync keys on at+token+fp so two passes that find
      // DIFFERENT credentials at the SAME file:line are NOT collapsed into one), and
      // it is STRIPPED before the endpoint response is built — it never crosses to a
      // client (BUG-268 r3). Present only in this commit-scope `--json`, which only
      // the host can run; the container's frozen copy carries no detector.
      // BUG-268 r4 — emit the hit identity as STRUCTURED fields (`path` + `line`),
      // not only the `at` string, so the client never re-parses `at` with a regex
      // (which broke on a path that itself ends in `:<digits>`). `at` = `rel` here
      // (commit scope), so `path`/`line` carry NO disclosure beyond `at` — the oracle
      // stays closed. The client turns {path, source, line} into the exact bytes
      // through the shared reader and hashes locally.
      recordHit(`${at}:${i + 1}`, token, { path: at, line: i + 1, ...(isCred ? { waivable: Boolean(fp), ...(fp ? { fp } : {}) } : {}) });
      // For a credential hit, print the copyable LINE waiver (sha256 of this exact path +
      // this full line — never the secret; any edit to the line voids it), or say why it
      // can never be waived.
      const waiveHint = !isCred ? ''
        : fp ? `  [to waive if a fixture (covers exactly this line in this file; any edit voids it): token:${token} line:${fp} in:${rel}]`
          : '  [NOT waivable: private-key material or the allowlist file itself — remove it]';
      // The fingerprint covers the WHOLE line, but only an excerpt is printed — so say so
      // whenever the excerpt is not the whole line (long line / control characters such as
      // a mid-line `\r` that a terminal would overwrite), so a reviewer never approves bytes
      // they were not shown (plan review 6a1f32d0, concern 1).
      const trimmed = line.trim();
      const partial = isCred && (trimmed.length > 160 || /[\x00-\x08\x0b-\x1f\x7f]/.test(trimmed));
      const reviewNote = partial ? `  [REVIEW THE FULL LINE: ${trimmed.length} chars, the excerpt above is partial/escaped — the waiver covers every byte]` : '';
      if (DRAFT) {
        drafts.push(fp
          ? `# ${rel}:${i + 1} [${token}]${partial ? ` — LINE IS ${trimmed.length} CHARS / HAS CONTROL CHARS: read it in full before approving` : ''}\n${DRAFT_MARKER} token:${token} line:${fp} in:${rel} because:`
          : isCred ? `# ${rel}:${i + 1} [${token}] NOT waivable (private-key material / the allowlist file) — remove it`
            : tokenKindOf(token) === 'identity' ? `# ${rel}:${i + 1} [${token}] personal identity — NEVER waivable; remove it`
              : `# ${rel}:${i + 1} [${token}] not a credential — if a false positive, waive with the token:/match: forms`);
      }
      const excerpt = isCred
        ? trimmed.slice(0, 160).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`)
        : trimmed.slice(0, 160);
      emitHit(`${at}:${i + 1}: [${token}] ${excerpt}${waiveHint}${reviewNote}`);
    }
  });
}

// FEAT-130 — scan the commit itself: the message and the committer identity.
// These carry the SAME token set as file content (a personal email in a commit
// message, or a personal address as `git config user.email`, is just as public
// once pushed). Fail-closed: if the identity cannot be read, that is a refusal.
// ARCH-023 — the rest of what a push transmits: every tree-entry PATH NAME (break a: a secret
// that lives only in a file name has empty/benign bytes), and every commit and annotated tag in
// the range — scanned as its full raw object text (r4 below), headers and message alike.
if (PUSH_RANGE) {
  // BUG-272 — ALSO recordHit (→ jsonHits), not only emitHit: a --summary FAIL now re-orders by
  // jsonHits (AGENT block first, hits, collapsed waivers — summaryFail), so a push object hit that
  // was only in hitLines would have been dropped from the refusal. `at` is the compact location
  // (`PATH <name>` / `COMMIT <sha> line N` / `TAG <sha> line N`); `detail` is the excerpt kept for
  // the default (non-summary) verbose stream only (summaryFail prints the labels-only compact line).
  const meta = (key, at, token, detail = '') => {
    hits++; perFile.set(key, (perFile.get(key) ?? 0) + 1);
    recordHit(at, token);
    emitHit(`${at}: [${token}]${detail ? ` ${detail}` : ''}`);
  };
  // ARCH-023 r8 — each entry NAME is scanned once per full path it sits at and judged against
  // the waivers by that FULL path (the key a content hit in that file uses), never by the bare
  // name. The printed location IS that full path, so the `in:` copied from a refusal matches.
  for (const p of push.malformed) meta('PATH NAMES', `PATH ${clipMiddle(p, 200)}`, 'malformed tree entry name', 'a tree entry git fsck rejects (empty, ., .., .git or containing /) — never waivable');
  for (const [full, { name, rel }] of push.names) {
    for (const hit of scanLine(name)) {
      if (ownTokens.has(hit.token)) { ownWaived.push(`PATH ${full}: [${hit.token}] own-project`); continue; }
      const entry = allowlistEntryFor(allowEntries, rel, hit, { line: name, pem: false });
      if (entry) { allowUsed.set(entry, (allowUsed.get(entry) ?? 0) + 1); listWaived.push(`PATH ${full}: [${hit.token}] ${ALLOWLIST_FILE}:${entry.lineNo} — ${entry.reason}`); continue; }
      // BUG-272 r7 — clipped in its middle at a code-point boundary (a bare slice could split a
      // surrogate pair); the refusal formatter bounds the whole line again.
      meta('PATH NAMES', `PATH ${clipMiddle(full, 200)}`, hit.token, 'secret/private token in a path name');
    }
  }
  // ARCH-023 r4 (REDESIGN after three identity breaks: a `-1` timestamp, a `mergetag`-embedded
  // tagger, a personal email in the NAME next to a noreply email). Identity fields are no
  // longer parsed at all. Every pushed commit and tag object's FULL RAW TEXT (`git cat-file -p`:
  // author/committer/tagger, mergetag, gpgsig, encoding, any extra header, and the message) is
  // scanned line by line with the SAME detector the blobs use. Its email rule judges each address
  // occurrence on its own, so a GitHub noreply address passes only itself and never waives a
  // personal address beside it. Object read failures already aborted the enumeration (fail-closed).
  // The ONE exception: the exact GitHub noreply token `<id+handle@users.noreply.github.com>`
  // (and a name immediately before it that IS that token's handle — the noreply identity form) is
  // removed before scanning. Everything else on the line, the handle anywhere else included, is
  // scanned as content.
  // ARCH-023 r5 (IV run da8368d5): the handle class [A-Za-z0-9-]+ also matches credential shapes
  // (an AWS key id, a hyphenated Slack token), so the removed text is NOT dropped unscanned: it is
  // scanned on its own and every hit is kept EXCEPT an identity-kind token (the owner's handle is
  // one — that is the only thing this exception exists to waive). Credential, email, project and
  // client hits in a handle or in the name-equal-to-handle are reported like any other content.
  // ARCH-023 r7 (two-break REDESIGN, identity half) — the exception is now a single rule with no
  // name/adjacency parsing: the WHOLE line is scanned, and an IDENTITY-kind hit is waived only
  // when the matched text is already inside the handle of a GitHub noreply address on that same
  // line. That address publishes its handle by itself, so waiving the same text elsewhere on the
  // line publishes nothing new; every other hit (credential, email, project, client, and any
  // identity text NOT in such a handle — a home path, a private address) is reported. The address
  // shape is read from its one declaration (leak-tokens.mjs NOREPLY_ADDRESS_SOURCE, matched
  // case-insensitively), so the commit-time and push-time checks cannot drift apart again (the
  // r6 over-block was a second, case-sensitive copy here). r5/r6 kept the credential-in-handle and
  // uppercase-domain cases; this also stops refusing a name that CONTAINS the handle ("handle
  // (laptop)"), which the commit gate's scanIdentity already accepts.
  const NOREPLY_ADDRESS_RE = new RegExp(NOREPLY_ADDRESS_SOURCE, 'gi');
  const noreplyHits = (line) => {
    const hits = lineHits(line);
    const handles = [...line.matchAll(NOREPLY_ADDRESS_RE)].map((m) => m[1].toLowerCase());
    if (!handles.length) return hits;
    return hits.filter((hit) => !(tokenKindOf(hit.token) === 'identity'
      && handles.some((h) => h.includes(String(hit.match ?? '').toLowerCase()) && String(hit.match ?? '') !== '')));
  };
  for (const [kind, list] of [['COMMIT', push.commits], ['TAG', push.tags]]) {
    for (const o of list) {
      const id = `${kind} ${o.sha.slice(0, 12)}`;
      o.text.split('\n').forEach((line, i) => {
        for (const { token } of noreplyHits(line)) {
          if (ownTokens.has(token)) { ownWaived.push(`${id} line ${i + 1}: [${token}] own-project`); continue; }
          meta(id, `${id} line ${i + 1}`, token, line.trim().slice(0, 160));
        }
      });
    }
  }
}
if (COMMIT_MSG_PATH) {
  let msg = '';
  try { msg = fs.readFileSync(path.resolve(COMMIT_MSG_PATH), 'utf8'); }
  catch (e) {
    console.error(`LEAK GATE: ABORT — cannot read commit-msg file '${COMMIT_MSG_PATH}': ${e.message}`);
    process.exit(2);
  }
  msg.split('\n').forEach((line, i) => {
    for (const { token } of scanLine(line)) {
      // FEAT-156 — the project's own name may appear in its own commit messages.
      // The per-repo allowlist does NOT apply here (it is path-scoped).
      if (ownTokens.has(token)) {
        ownWaived.push(`COMMIT_MSG:${i + 1}: [${token}] own-project — this repo is the registered home of that project`);
        continue;
      }
      hits++;
      perFile.set('COMMIT_MSG', (perFile.get('COMMIT_MSG') ?? 0) + 1);
      recordHit(`COMMIT_MSG:${i + 1}`, token);
      emitHit(`COMMIT_MSG:${i + 1}: [${token}] ${line.trim().slice(0, 160)}`);
    }
  });
}
if (SCAN_IDENTITY) {
  let name = '';
  let email = '';
  try {
    name = execFileSync('git', ['config', 'user.name'], { cwd: scanRoot, encoding: 'utf8' }).trim();
  } catch { /* unset name is allowed; email is what matters */ }
  try {
    email = execFileSync('git', ['config', 'user.email'], { cwd: scanRoot, encoding: 'utf8' }).trim();
  } catch {
    console.error('LEAK GATE: ABORT — committer email is unset; refusing to commit without a verifiable identity.');
    process.exit(2);
  }
  for (const { token, match } of scanIdentity(name, email)) {
    hits++;
    perFile.set('IDENTITY', (perFile.get('IDENTITY') ?? 0) + 1);
    recordHit('IDENTITY', token);
    emitHit(`IDENTITY: [${token}] ${String(match).slice(0, 160)}`);
  }
}

if (DRAFT) {
  // Draft mode prints ONLY the drafts (stdout, paste-ready) + a header; it is not a gate
  // verdict, but it still exits 1 while any hit remains so it can never stand in for one.
  console.log(`# ${ALLOWLIST_FILE} DRAFT — ${drafts.length} unwaived hit(s) in ${shown(scanRoot)}. Each credential entry covers exactly ONE line in ONE file.`);
  console.log(`# Every entry starts with ${DRAFT_MARKER} and has an EMPTY reason: the gate REFUSES it as printed. To approve one, read the line,`);
  console.log(`# write why it is not a live secret after \`because:\`, and delete the leading ${DRAFT_MARKER}. Then stage the file.`);
  console.log('# A REAL secret must be removed (and rotated), never waived.');
  for (const d of drafts) console.log(d);
  process.exit(hits > 0 ? 1 : 0);
}
const mode = TREE_MODE ? `TREE ${scanRoot}` : PUSH_RANGE ? `PUSH ${push.updates.length} ref update(s), ${push.commits.length} commit(s), ${push.tags.length} tag(s), ${push.names.size} path name(s)${push.advertisedListed ? `; ${push.published} tip(s) advertised by the push destination subtracted` : '; destination refs not listed (per-ref remote tips only)'}${push.fullHistory.length ? `; full history for ${push.fullHistory.join(', ')}` : ''}` : STAGED ? 'REPO (staged index)' : CHANGED ? 'REPO (changed vs HEAD)' : 'REPO (git-tracked)';

// BUG-268 — --json: a STRUCTURED, labels-only verdict and nothing else on stdout.
// Each hit carries file:line, the LABEL, and the kind — NEVER the matched value or
// any excerpt — so the read-only /api/git-shim/leak-check endpoint can hand an
// agent (container included) the full listing without the private token list, or
// any secret bytes, ever leaving the host.
if (JSON_MODE) {
  const payload = `${JSON.stringify({
    verdict: hits > 0 ? 'fail' : 'pass',
    mode,
    hits: jsonHits,
    waivers: { ownProject: ownWaived.length, allowlist: listWaived.length, sanctioned: allowedHits.length },
    counts: { hits, files: perFile.size, scanned: files.length },
  })}\n`;
  // BUG-272 r7 — WAIT for the write to drain before exiting: a bare write + process.exit() cut a
  // large listing mid-JSON (measured: 146,176 of ~400 KB delivered over a pipe), so the "full
  // listing" every bounded refusal points to was unparseable exactly when it was needed.
  await new Promise((resolve) => process.stdout.write(payload, resolve));
  process.exit(hits > 0 ? 1 : 0);
}

// BUG-268 / BUG-272 — a --summary FAIL (the agent / container git-write refusal, the
// pre-push hook refusal, and a TREE publish refusal) is re-ordered below: the AGENT fix
// block LEADS, then hits, then waivers collapsed to ONE count line and a short footer, the
// whole block kept under the host cap so neither the block nor any hit is elided. The live
// bug: ~287 (commit) / 403 (push) own-project "waived" lines filled capGateOutput's head and
// pushed every hit into the truncated middle. BUG-272: the PUSH path was previously EXCLUDED
// here (`!PUSH_RANGE`) and still flooded — a real `git push` of a project's own repo buries
// its 7 email hits under 403 own-name waived lines, exactly what the user hit. Now PUSH gets
// the same discipline. Only the default (non-summary) mode keeps the verbatim per-line output
// (the FEAT-050 gatekeeper reads it). See capGateOutput (leak-gate-host.ts).
const summaryFail = SUMMARY && hits > 0;

// Report the sanctioned waivers on EVERY run, pass or fail. A gate that quietly
// stops looking at something is how the next leak ships.
// stdout, not stderr: on a PASS this is the only trace of the exemption, and it
// must survive anyone reading the sanctioned output or dropping stderr. The
// FAIL listing on stderr is untouched (verify-gatekeeper depends on it verbatim).
// A COMMIT-scope --summary FAIL (summaryFail) collapses these into one count line
// printed with the re-ordered block below instead, so the hits lead.
if (!summaryFail) {
  console.log(RAN_LINE);
  for (const n of notes) console.log(n);
  if (hits > 0) for (const h of pushHints) console.log(h); // a hint for a refusal; noise on a PASS
  for (const l of allowedHits) console.log(`LEAK GATE: waived ${l}`);
  for (const l of ownWaived) console.log(`LEAK GATE: waived ${l}`);
  for (const l of listWaived) console.log(`LEAK GATE: waived ${l}`);
  for (const e of allowEntries) {
    if (!allowUsed.has(e)) console.log(`LEAK GATE: note — ${ALLOWLIST_FILE}:${e.lineNo} matched no hit (stale entry?)`);
  }
  if (allowedHits.length + ownWaived.length + listWaived.length > 0) {
    console.log(`LEAK GATE: waivers — ${ownWaived.length} own-project, ${listWaived.length} ${ALLOWLIST_FILE}, ${allowedHits.length} sanctioned (LICENSE).`);
  }
}
/** FEAT-156 — the FAIL footer: what to do, and which gate is authoritative. */
const failFooter = () => {
  const allowPath = TREE_MODE ? '(not honoured in TREE mode)' : shown(path.join(scanRoot, ALLOWLIST_FILE));
  console.error([
    'LEAK GATE: how to resolve —',
    '  - a real leak: remove it; the commit stays refused until it is gone.',
    `  - a false positive in THIS repo: add one line to ${allowPath} and STAGE it (only the git-index copy counts), e.g.`,
    '      token:<the label shown in [ ] above> in:<path glob> because: <why this is not a leak>',
    '    project and client names (and one exact personal-email address via match:) can be waived;',
    '    a credential shape can be waived ONLY narrowly — copy the `line:sha256:… in:…` form printed',
    '    next to the hit above (a FINGERPRINT of this exact path + full line, never the secret; any',
    '    edit to that line voids it) AND add a reason (for a documented example / fixture secret);',
    `    \`node ${shown(GATE_FILE)} --draft-waivers <repo>\` prints those entries DRAFT-marked; the gate refuses them until the marker is removed and a reason written;`,
    '    from a CONTAINER session (where only the host can run this gate), run `orchard-leak-check`',
    '    (on your PATH; or `node "$ORCHARD_GIT_SHIM_DIR/orchard-leak-check"`) for the authoritative',
    '    verdict plus the same paste-ready DRAFT waiver line per credential hit;',
    '    private-key (PEM) material, home paths, username and handle can NEVER be waived.',
    '  - this repo\'s OWN project name is exempt automatically when Orchard runs this gate for the',
    '    project registered at this path (dashboard commit / agent git write). A repo-local',
    '    `npm run gate` copy is only a preflight and does not know its project.',
  ].join('\n'));
};
/**
 * BUG-272 — the imperative "AGENT: how to fix" block that OPENS every refusal, so a
 * project orchestrator handed ONLY the pasted refusal text can resolve it with no
 * extra hint from the user: it names the exact waiver forms, which file, that only
 * the COMMITTED copy counts (so the USER commits — agents never commit/push), and
 * the two verify commands (`orchard-leak-check` for the commit scope, and
 * `orchard-leak-check --push` for exactly what the pre-push gate will see). Kept
 * short so it leads the host-capped blob without crowding out the hit lines; the
 * fuller nuance stays in failFooter below. Not printed in --json mode (structured).
 */
// BUG-272 r7 — a hoisted function declaration (was a const arrow) so the multi-group push parent,
// which runs before this point, can lay out its combined refusal with the same block.
function agentFixBlock() {
  return [
    'AGENT: you can fix this from this text alone (the user need tell you nothing more) —',
    `  false positive (your own project/client name, a public address, a documented example)? add ONE line to ${ALLOWLIST_FILE} (repo root) per hit:`,
    '    token:<the LABEL in [brackets] below> in:<path-or-glob> because:<why>   |   match:<exact literal, e.g. a public email> because:<why>',
    '    one credential false positive: token:<LABEL> line:<the line:sha256 from `orchard-leak-check`> because:<why>',
    `  real secret? remove it. Only the COMMITTED ${ALLOWLIST_FILE} counts — WRITE the line(s); leave staging+committing to the USER (agents never commit/push).`,
    '  then VERIFY with `orchard-leak-check` (commit) AND `orchard-leak-check --push` (what the pre-push gate sees); both must pass.',
  ];
}
/**
 * BUG-268 / BUG-272 — the --summary FAIL refusal (agent / container git-write refusal, the
 * pre-push hook refusal, a TREE publish refusal, and the multi-group push parent). The AGENT
 * fix block LEADS, then the hits (compact `location: [label]`, labels only), then the ran-line,
 * the notes and ONE collapsed waiver-count line on stdout; a short footer + the FAIL line on
 * stderr. The per-line waived flood (the live bug: 287 / 403 own-project lines burying the hits)
 * is never printed in this mode.
 * BUG-272 r7 (two-break REDESIGN) — laid out by the ONE bounded formatter
 * (scripts/lib/refusal-format.mjs): the whole block is ≤ the host cap, every hit is printed
 * whole or counted in "+N more", an over-long hit is shortened in its MIDDLE here (location and
 * label kept) rather than cut by the host, and no cut splits a multi-byte character.
 */
function emitSummaryFail({ hitList, noteLines, waived, failLine, hintLines = [] }) {
  const waiverTotal = waived.own + waived.list + waived.sanctioned;
  // The collapsed count MUST contain the word "waived" so the host's PASS-with-waivers
  // detector (/\bwaived\b/ in claude-runtime.ts + git.ts) still fires (BUG-268 P8).
  const waiverLine = waiverTotal > 0
    ? `LEAK GATE: ${waiverTotal} line(s) waived (${waived.own} own-project, ${waived.list} ${ALLOWLIST_FILE}, ${waived.sanctioned} sanctioned); full detail on an unpiped run or via leak-check.`
    : null;
  const footer = [
    `LEAK GATE: how to resolve — see the AGENT block above; a false-positive waiver is one STAGED line in ${shown(path.join(scanRoot, ALLOWLIST_FILE))}. This repo's OWN project name is exempt automatically when Orchard runs the host gate for the project registered at this path (a repo-local \`npm run gate\` preflight does not know its project).`,
    PUSH_RANGE
      ? 'LEAK GATE: full untruncated listing — run `orchard-leak-check --push` (authoritative push verdict), or re-run the pre-push hook. Per-credential fingerprints come from `orchard-leak-check` (commit scope).'
      : `LEAK GATE: full untruncated listing + per-credential fingerprints — run unpiped \`node ${shown(GATE_FILE)}${STAGED ? ' --staged' : CHANGED ? ' --changed' : ''}\` from ${shown(scanRoot)}, or \`orchard-leak-check\` from a CONTAINER session.`,
    failLine,
  ];
  const items = [
    ...agentFixBlock().map((text) => ({ text, stream: 'out', kind: 'required' })),
    ...hintLines.map((text) => ({ text, stream: 'out', kind: 'required' })),
    ...hitList.map((h) => ({ text: `${h.at}: [${h.token}]`, stream: 'out', kind: 'entry' })),
    { text: RAN_LINE, stream: 'out', kind: 'required' },
    ...noteLines.map((text) => ({ text, stream: 'out', kind: 'optional' })),
    ...(waiverLine ? [{ text: waiverLine, stream: 'out', kind: 'required' }] : []),
    ...footer.map((text) => ({ text, stream: 'err', kind: 'required' })),
  ];
  const { out, err } = formatRefusal(items, {
    more: (n) => `… (+${n} more hit(s) not shown here — get the FULL listing via leak-check or the unpiped run named below)`,
    omitted: (n) => `LEAK GATE: (+${n} note line(s) omitted to fit the refusal; an unpiped run prints them)`,
  });
  for (const l of out) console.log(l);
  for (const l of err) console.error(l);
  process.exit(1);
}
if (hits > 0) {
  const imgNote = imgHits > 0 ? ` (incl. ${imgHits} non-allowlisted image(s))` : '';
  const failLine = `LEAK GATE: FAIL — ${hits} hit(s)${imgNote} in ${perFile.size} file(s) across ${files.length} files [${mode}].`;
  if (summaryFail && PUSH_GROUP_REPORT) {
    // BUG-272 r7 — a child of a multi-group push: hand the parent the STRUCTURED verdict so ONE
    // bounded refusal is printed for the whole push (BUG-300), instead of printing its own.
    fs.writeFileSync(PUSH_GROUP_REPORT, JSON.stringify({
      hits: jsonHits, notes, hints: pushHints, hitCount: hits, imgHits, scanned: files.length, files: [...perFile.keys()], mode,
      waived: { own: ownWaived.length, list: listWaived.length, sanctioned: allowedHits.length },
    }));
    process.exit(1);
  }
  if (summaryFail) {
    emitSummaryFail({
      hitList: jsonHits, noteLines: notes, failLine, hintLines: pushHints,
      waived: { own: ownWaived.length, list: listWaived.length, sanctioned: allowedHits.length },
    });
  }
  // Only the DEFAULT (non-summary) verbose mode reaches here — it stays BYTE-IDENTICAL (the
  // FEAT-050 gatekeeper reads it verbatim), so NO AGENT block is added to it.
  console.error('\n--- hits per file ---');
  for (const [f, n] of [...perFile.entries()].sort((a, b) => b[1] - a[1])) console.error(`${String(n).padStart(4)}  ${f}`);
  failFooter();
  console.error(`\n${failLine}`);
  process.exit(1);
}
console.log(`LEAK GATE: PASS — 0 hits across ${files.length} files [${mode}].`);
