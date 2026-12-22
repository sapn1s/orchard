/**
 * Made-up data for suites that need a used machine: recorded Claude Code sessions, or a ticket
 * board with some history. On a working machine they use what is there. On a clean one (a CI
 * runner, a contributor's first checkout) the test runner runs them on one of these instead:
 *
 *   makeSampleHome()      a home folder with two small projects and their sessions
 *   makeSampleCheckout()  a copy of this repository with scripts/fixtures/sample-board as its board
 *
 * Which suites, and why: suite-conditions.mjs.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeStoreDir } from './neighbor-project.mjs';
import { mkdtempScratch } from './scratch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOUR = 3_600_000;

/** One session: `turns` prompts, each with a tool call and a reply, the last `hoursAgo` hours ago. */
function writeSession(file, { cwd, topic, turns, hoursAgo }) {
  const sessionId = path.basename(file, '.jsonl');
  const start = Date.now() - hoursAgo * HOUR - turns * 60_000;
  const rows = [];
  let parentUuid = null;
  const add = (type, secs, message, extra = {}) => {
    const uuid = randomUUID();
    rows.push({
      parentUuid, isSidechain: false, userType: 'external', cwd, sessionId, version: '2.1.0', gitBranch: 'main',
      type, message, uuid, timestamp: new Date(start + secs * 1000).toISOString(), ...extra,
    });
    parentUuid = uuid;
  };
  const reply = (secs, block, stop) => add('assistant', secs, {
    id: `msg_${randomUUID().slice(0, 12)}`, type: 'message', role: 'assistant', model: 'claude-sonnet-5', content: [block],
    stop_reason: stop, stop_sequence: null,
    usage: { input_tokens: 12, output_tokens: 80, cache_creation_input_tokens: 900, cache_read_input_tokens: 15_000 },
  }, { requestId: `req_${randomUUID().slice(0, 12)}` });
  for (let i = 0; i < turns; i++) {
    const at = i * 60;
    const id = `toolu_${randomUUID().slice(0, 12)}`;
    add('user', at, { role: 'user', content: i ? `Now step ${i + 1} of ${topic}.` : `Please ${topic}.` });
    reply(at + 5, { type: 'tool_use', id, name: 'Read', input: { file_path: path.join(cwd, 'README.md') } }, 'tool_use');
    add('user', at + 6, { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: `# ${path.basename(cwd)}` }] });
    reply(at + 12, { type: 'text', text: `Step ${i + 1} of ${topic} is done.` }, 'end_turn');
  }
  fs.writeFileSync(file, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  const last = new Date(rows.at(-1).timestamp);
  fs.utimesSync(file, last, last);
}

const PROJECTS = {
  'notes-app': [
    { topic: 'add a search box to the notes list', turns: 6, hoursAgo: 1 },
    { topic: 'fix the date shown on each note', turns: 3, hoursAgo: 20 },
    { topic: 'write the first page of the guide', turns: 12, hoursAgo: 24 * 9 },
  ],
  'weather-site': [
    { topic: 'show tomorrow as well as today', turns: 4, hoursAgo: 5 },
    { topic: 'make the page work on a phone', turns: 2, hoursAgo: 24 * 40 },
  ],
};

/**
 * projects/<name>/ and .claude/projects/<encoded path>/*.jsonl, in Claude Code's own format.
 * Returns the folder; the caller removes it.
 */
export function makeSampleHome() {
  const home = mkdtempScratch('sample-home-');
  for (const [name, sessions] of Object.entries(PROJECTS)) {
    const cwd = path.join(home, 'projects', name);
    const store = path.join(home, '.claude', 'projects', encodeStoreDir(cwd));
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(store, { recursive: true });
    fs.writeFileSync(path.join(cwd, 'README.md'), `# ${name}\n`);
    for (const s of sessions) writeSession(path.join(store, `${randomUUID()}.jsonl`), { cwd, ...s });
  }
  return home;
}

/** Every file of this checkout as it is now, committed, plus the board. The caller removes it. */
export function makeSampleCheckout() {
  const dir = mkdtempScratch('sample-checkout-');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  for (const f of git(ROOT, 'ls-files', '-co', '--exclude-standard', '-z').split('\0')) {
    const from = path.join(ROOT, f);
    if (!f || !fs.existsSync(from)) continue; // deleted, not yet committed
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.cpSync(from, path.join(dir, f), { verbatimSymlinks: true });
  }
  fs.cpSync(path.join(ROOT, 'scripts', 'fixtures', 'sample-board'), path.join(dir, 'docs', 'bugs'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'add', '-f', '--', 'docs/bugs');
  git(dir, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', 'commit', '-q', '--no-verify', '-m', 'sample checkout');
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  return dir;
}
