#!/usr/bin/env node
/**
 * publish-check.mjs — is this range of commits ready for the public repository?
 *
 *   npm run publish:check                 # origin/main..HEAD
 *   npm run publish:check -- --base=REV   # REV..HEAD
 *
 * It refuses, naming the commit and the reason, when a commit:
 *   1. names a ticket that is still open, whose last independent check found it broken, that has
 *      no passed check on record, or that this machine cannot look up;
 *   2. has a message written for the people doing the work instead of for a reader;
 *   3. carries files of the ticket log;
 *   4. carries a private name or a secret (the leak check, over the whole range; the names
 *      include every project registered on this machine);
 *   5. does not typecheck, on that commit alone.
 *
 * What it does not see, so a person has to read for it (the output says so too):
 *   - whether a change is finished or works;
 *   - a name inside an image, an archive, encoded or UTF-16 text, or a file with NUL bytes;
 *   - a one-word name joined to more letters or digits (nameClient, name2), or a name written
 *     with other separators, split accents or invisible characters;
 *   - a project registry that can be read but is empty;
 *   - a type error that the commit's own tsconfig.json hides, and syntax errors in .mjs files;
 *   - a ticket id in lower case, and a ticket log in another folder.
 *
 * Exit 0: ready. Exit 1: refused. Exit 2: the check could not run, which is never a pass.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TSC = path.resolve(HERE, '..', 'node_modules', 'typescript', 'bin', 'tsc');
const NOT_CHECKED = `not checked: whether each change is finished and works.
  names: inside images, archives, encoded or UTF-16 text; joined to more letters (nameClient, name2); spelled with other separators; from an empty registry
  code: type errors that the commit's own tsconfig.json hides; syntax errors in .mjs files
  tickets: ids in lower case; a ticket log in another folder`;
const ZERO = '0'.repeat(40);
const TICKET = /\b(?:BUG|FEAT|ARCH|DEPLOY)-\d{1,5}\b/g;

/** Wording that means something only inside the working process. */
const INTERNAL = [
  [/\b(?:round|rnd)[ -]?\d+\b|\br\d{1,2}\b/i, 'a round number'],
  [/\b(?:HOLDS|BROKEN|INCONCLUSIVE)\b/, 'a verifier verdict'],
  [/\b(?:re-?)?verif(?:ied|ier|y) (?:lane|run|pass|round)\b|\b(?:fix|worker|build|verify) lanes?\b|\blane [a-z]?\d+\b/i, 'a reference to a worker lane'],
  [/\bper (?:the )?(?:user|orchestrator|coordinator)\b|\bthe (?:orchestrator|coordinator) (?:asked|said|wants)\b/i, 'who asked for it'],
  [/^(?:wip|fixup!|squash!|checkpoint|tmp|temp)\b/im, 'unfinished work'],
  [/\b(?:uncommitted|unverified|not yet verified|verify owed)\b/i, 'a note about internal state'],
];

const isBoardPath = (p) => /^(?:docs|\.orchard)\/bugs\//.test(p);

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
  return { code: r.error ? -1 : r.status, out: r.stdout ?? '', err: r.error ? r.error.message : r.stderr ?? '' };
}

class CannotCheck extends Error {}

/** Why the ticket is not ready, or null. Read from the board next to `boardRoot`. */
function ticketProblem(boardRoot, id) {
  const r = run(process.execPath, [path.join(HERE, 'board-status.mjs'), id, '--json'], { cwd: boardRoot, env: { ...process.env, ORCHARD_BOARD_TOOL_ROOT: boardRoot } });
  try {
    const s = JSON.parse(r.out);
    if (s.ok && s.id === id) {
      if (!s.done) return 'is still open';
      if (s.independently_verified === true) return null;
      return s.verified_by.some((v) => /^BROKEN\b/.test(v)) ? 'was found broken by its last independent check' : 'has no passed independent check on record';
    }
  } catch { /* no usable answer: unknown, below */ }
  return "is not on this machine's board, so its state cannot be checked";
}

/** Typecheck one commit in a folder of its own. Returns null, or what went wrong. */
function buildProblem(repo, sha) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-check-'));
  try {
    const tar = path.join(dir, 'tree.tar');
    const tree = path.join(dir, 'tree');
    fs.mkdirSync(tree);
    const a = run('git', ['-C', repo, 'archive', '--format=tar', '-o', tar, sha]);
    const x = a.code === 0 ? run('tar', ['-xf', tar, '-C', tree]) : a;
    if (x.code !== 0) throw new CannotCheck(`could not unpack ${sha.slice(0, 7)}: ${x.err.trim()}`);
    if (!fs.existsSync(path.join(tree, 'package.json'))) return 'it has no package.json';
    const modules = path.join(repo, 'node_modules');
    if (fs.existsSync(modules)) fs.symlinkSync(modules, path.join(tree, 'node_modules'));
    // The compiler itself, not the commit's own "typecheck" script, which the commit could change.
    const b = run(process.execPath, [TSC, '--noEmit', '-p', tree], { cwd: tree });
    if (b.code === 0) return null;
    return `typecheck failed: ${(b.out + b.err).trim().split('\n').slice(0, 3).join(' | ').slice(0, 300)}`;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** @returns {{commits: string[], problems: string[]}} */
export function publishCheck({ repo, base = 'origin/main', head = 'HEAD', boardRoot = repo, env = process.env, build = true }) {
  const git = (...a) => {
    const r = run('git', ['-C', repo, ...a]);
    if (r.code !== 0) throw new CannotCheck(`git ${a[0]} failed: ${r.err.trim()}`);
    return r.out;
  };
  const from = git('rev-parse', '--verify', `${base}^{commit}`).trim();
  const to = git('rev-parse', '--verify', `${head}^{commit}`).trim();
  const commits = git('rev-list', '--reverse', `${from}..${to}`).split('\n').filter(Boolean);
  const problems = [];
  const tickets = new Map();
  if (build && !fs.existsSync(TSC)) throw new CannotCheck('the TypeScript compiler is not installed here; run npm ci');
  for (const sha of commits) {
    const message = git('show', '-s', '--format=%B', sha);
    const at = `${sha.slice(0, 7)} "${message.split('\n')[0].slice(0, 60)}"`;
    for (const id of new Set(message.match(TICKET) ?? [])) {
      if (!tickets.has(id)) tickets.set(id, ticketProblem(boardRoot, id));
      if (tickets.get(id)) problems.push(`${at}: ${id} ${tickets.get(id)}`);
    }
    for (const [re, what] of INTERNAL) {
      const m = re.exec(message);
      if (m) problems.push(`${at}: the message mentions ${what} ("${m[0]}")`);
    }
    // Deleting board files is how they leave, so only files a commit adds or changes count.
    const files = git('diff-tree', '-r', '-m', '--root', '--no-commit-id', '--name-only', '--diff-filter=d', '-z', sha).split('\0').filter(Boolean);
    const board = files.filter(isBoardPath);
    if (board.length) problems.push(`${at}: carries ${board.length} ticket-log file(s), first ${board[0]}`);
    if (build) {
      const b = buildProblem(repo, sha);
      if (b) problems.push(`${at}: ${b}`);
    }
  }
  if (commits.length) {
    const ref = 'refs/heads/main';
    const leak = run(process.execPath, [path.join(HERE, 'leak-gate.mjs'), '--summary', '--push-range'], { cwd: repo, env, input: `${ref} ${to} ${ref} ${from || ZERO}\n` });
    const said = (leak.out + leak.err).trim();
    if (leak.code === 1) problems.push(`the leak check found something in this range:\n${said}`);
    else if (leak.code !== 0) throw new CannotCheck(`the leak check could not run:\n${said}`);
    else if (!/registered projects included/.test(said)) throw new CannotCheck('no private-name list here, or one that does not name the project registry, so names cannot be checked (see scripts/lib/private-names.mjs)');
  }
  return { commits, problems };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opt = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
  try {
    const repo = path.resolve(opt('repo') ?? process.cwd());
    const { commits, problems } = publishCheck({ repo, base: opt('base'), head: opt('head'), boardRoot: path.resolve(opt('board') ?? repo) });
    for (const p of problems) console.error(`REFUSED  ${p}`);
    console.log(problems.length ? `${problems.length} problem(s) in ${commits.length} commit(s)` : `ready: ${commits.length} commit(s) checked`);
    console.log(NOT_CHECKED);
    process.exit(problems.length ? 1 : 0);
  } catch (e) {
    console.error(`CANNOT CHECK  ${e.message}`);
    process.exit(2);
  }
}
