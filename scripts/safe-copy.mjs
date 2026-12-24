#!/usr/bin/env node
/**
 * safe-copy.mjs (FEAT-274): a throwaway copy of a project, running, with a PC and a phone browser.
 * An agent walks a step here before it sends the step to the user.
 *
 * The rules, and what enforces each:
 *   nothing reaches the original   the copy sees only copies; chats are mounted as a read-only layer under throwaway writes
 *   nothing goes outside           the copy has its own empty network: no internet, no local network, no program on this computer
 *   no logins are used             the home folder is empty, login files are left out, keys are replaced (safe-copy/prepare.mjs)
 *   nothing keeps running          the copy is one process tree that ends with `end`, when unused, at its time limit, or with its keeper
 */
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { HOME, allowedSource, cleanCopy, cp, isOrchard, prepareOrchard, settleDatabases } from './safe-copy/prepare.mjs';

const SELF = fs.realpathSync(import.meta.filename); const HERE = path.dirname(SELF);
const ME = `node ${SELF}`;
const HELP = `A safe copy: your project running in the user's saved state, with a PC and a phone browser. Nothing done in it reaches the real one.

  ${ME} start [--project <folder>]      start a copy (default: this folder); prints its name
        --command "npm run dev"   how the project starts (default: its package.json)
        --port 5173               which page to open, if it has several
        --with <folder>           also copy this folder or file, e.g. where the program keeps its data (repeatable)
        --env NAME=value          a setting the program needs (repeatable)
        --minutes 60              ends by itself after this time (at most 240), or after 15 minutes without use
  ${ME} <name> pc look            what is on the PC screen, as text ("phone" for the phone)
  ${ME} <name> pc look "Save"      only the places with these words
  ${ME} <name> pc open /settings
  ${ME} <name> phone click "Save"        words as the user sees them; --ok agrees to a question the page asks, --right for a right click
  ${ME} <name> pc type "Email" "a@example.org"
  ${ME} <name> pc press Enter   |  back  |  reload  |  scroll up  |  scroll down
  ${ME} <name> phone lock    then: phone unlock       the phone in the pocket: page hidden, no connection
  ${ME} <name> phone offline    then: phone online     no connection for a moment ("pc" too)
  ${ME} <name> phone click "Send" --twice     pressed twice in a row
  ${ME} <name> phone picture      saves a picture and prints where
  ${ME} <name> run "ls -la"       a terminal command inside the copy
  ${ME} <name> log                what the program printed
  ${ME} list
  ${ME} <name> end                always do this when you are done`;

const die = (msg, code = 1) => { process.stderr.write(`${msg}\n`); process.exit(code); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = () => path.join(process.env.CLAUDE_STATION_TMPDIR?.trim() || path.join(process.env.XDG_STATE_HOME?.trim() || path.join(HOME, '.local/state'), 'claude-station/scratch'), 'safe-copies');
const NAME = /^copy-[0-9a-f]{6}$/;

/** The lock is held by the keeper and everything it started, so a free lock means: nothing of this copy runs any more. */
const alive = (dir) => spawnSync('flock', ['-n', path.join(dir, 'lock'), 'true']).status !== 0;
function remove(dir) {
  if (path.dirname(dir) !== root() || !NAME.test(path.basename(dir))) throw new Error(`not a copy: ${dir}`);
  spawnSync('chmod', ['-R', 'u+rwX', '--', dir], { stdio: 'ignore' }); // neither chmod -R nor rm follows a symlink inside
  const r = spawnSync('rm', ['-rf', '--', dir], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr);
}
function copies() {
  let names = []; try { names = fs.readdirSync(root()).filter((n) => NAME.test(n)); } catch { return []; }
  const rows = [];
  for (const name of names) {
    const dir = path.join(root(), name); let age; try { age = Date.now() - fs.statSync(dir).ctimeMs; } catch { continue; }
    if (alive(dir)) { let s = {}; try { s = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); } catch { /* still starting */ } rows.push({ name, dir, ...s }); }
    else if (age > (Number(process.env.SAFE_COPY_SWEEP_MS) || 60_000)) try { remove(dir); } catch { /* next time */ } // its keeper was killed; younger ones may still be starting
  }
  return rows;
}

function options(argv) {
  const o = { with: [], env: {}, minutes: 60, wait: 120 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; const value = () => argv[++i] ?? die(`${a} needs a value.`);
    if (a === '--project') o.project = value(); else if (a === '--command') o.command = value(); else if (a === '--with') o.with.push(value());
    else if (a === '--port') o.port = Number(value()); else if (a === '--minutes') o.minutes = Number(value()); else if (a === '--wait') o.wait = Number(value());
    else if (a === '--env') { const v = value(); const at = v.indexOf('='); if (at < 1) die('--env needs NAME=value.'); o.env[v.slice(0, at)] = v.slice(at + 1); }
    else die(`Unknown option ${a}.\n\n${HELP}`);
  }
  if (!(o.minutes > 0 && o.minutes <= 240)) die('--minutes must be between 1 and 240.');
  if (!(o.wait > 0 && o.wait <= 600)) die('--wait must be between 1 and 600 seconds.');
  if (o.port !== undefined && !(Number.isInteger(o.port) && o.port > 0 && o.port < 65536)) die('--port must be a port number.');
  return o;
}
function startCommand(project) {
  try { const s = JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8')).scripts ?? {}; for (const n of ['dev', 'start', 'preview', 'serve']) if (s[n]) return `npm run ${n}`; } catch { /* not a Node project */ }
  if (fs.existsSync(path.join(project, 'manage.py'))) return 'python3 manage.py runserver 8000';
  return null;
}
const BROWSERS = ['/usr/bin/brave', '/usr/bin/brave-browser', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'];

async function start(argv) {
  const o = options(argv);
  try { o.project = allowedSource(o.project ?? process.cwd()); o.with = o.with.map(allowedSource); } catch (e) { die(e.message); }
  if (!fs.statSync(o.project).isDirectory()) die(`${o.project} is not a folder.`);
  if (!o.command && !isOrchard(o.project) && !(o.command = startCommand(o.project))) die(`I don't know how ${path.basename(o.project)} starts. Add --command "<its start command>".`);
  if (!(o.browser = BROWSERS.find((b) => fs.existsSync(b)))) die('No Brave, Chromium or Chrome is installed, so a copy would have no browser.');
  for (const t of ['bwrap', 'flock']) if (spawnSync('sh', ['-c', `command -v ${t}`]).status !== 0) die(`The program "${t}" is missing (package ${t === 'bwrap' ? 'bubblewrap' : 'util-linux'}), so a safe copy can't be made here.`);
  const walls = spawnSync('bwrap', ['--unshare-all', '--ro-bind', '/', '/', '--proc', '/proc', 'true'], { encoding: 'utf8' });
  if (walls.status !== 0) die(`This chat may not start a safe copy: its own protection blocks it (${walls.stderr.trim()}). In an OpenAI chat it works with full access. Tell the user the steps are untried.`);
  const running = copies();
  if (running.length >= 4) die(`Four copies are running already (${running.map((c) => c.name).join(', ')}). End one of yours, or wait a few minutes.`);
  const free = Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))?.[1] ?? 1e9) / 1024;
  if (free < 2000) die('This computer has less than 2 GB of memory free, too little for a copy. Try again later.');
  const name = `copy-${randomBytes(3).toString('hex')}`; const dir = path.join(root(), name);
  try { fs.mkdirSync(root(), { recursive: true, mode: 0o700 }); fs.mkdirSync(dir, { mode: 0o700 }); } catch (e) { die(`This chat may not write to ${root()} (${e.code}), so it can't start a copy. Tell the user the steps are untried.`); }
  fs.writeFileSync(path.join(dir, 'options.json'), JSON.stringify(o));
  const keeper = spawn('flock', ['-n', path.join(dir, 'lock'), process.execPath, SELF, '--keep', dir], { cwd: '/', detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let text = ''; keeper.stdout.on('data', (b) => { text += b; });
  const stop = () => { try { process.kill(-keeper.pid, 'SIGTERM'); } catch { /* gone */ } process.exit(130); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('SIGHUP', stop);
  await new Promise((r) => { keeper.stdout.on('end', r); keeper.stdout.on('data', () => { if (text.endsWith('\n')) r(); }); });
  let r; try { r = JSON.parse(text); } catch { r = { failed: 'The copy could not be started.' }; }
  if (r.failed) die(`${r.failed}${r.log ? `\n\nIt printed last:\n${r.log}` : ''}${r.replaced?.length ? `\n\nReplaced by placeholders: ${r.replaced.join('; ')}. If the program needs one of them, give it a made-up value with --env.` : ''}`);
  process.stdout.write([`${name} runs: ${r.command}, page http://localhost:${r.port} (inside the copy only).`,
    `Look:  ${ME} ${name} pc look      (also: phone, open, click "words", type "field" "text", picture, run "command")`,
    `End:   ${ME} ${name} end          (ends by itself after ${r.minutes} minutes, or 15 without use)`,
    'What differs from the real one: no internet, no mail, no payments, no logins, and nobody is signed in in the browsers.',
    ...(r.leftOut.length ? [`Left out (logins): ${r.leftOut.slice(0, 15).join(', ')}${r.leftOut.length > 15 ? ` and ${r.leftOut.length - 15} more` : ''}`] : []),
    ...(r.replaced.length ? [`Replaced by placeholders: ${r.replaced.slice(0, 15).join('; ')}${r.replaced.length > 15 ? ` and ${r.replaced.length - 15} more` : ''}`] : []),
    ...r.notes, ''].join('\n'));
  process.exit(0);
}

/* ------------------------------------------ the keeper: copies, starts, waits, removes */

async function keep(dir) {
  process.stdout.on('error', () => {});
  const o = JSON.parse(fs.readFileSync(path.join(dir, 'options.json'), 'utf8')); let box = null; let ending = false; let told = false;
  const say = (r) => { if (!told) { told = true; process.stdout.write(`${JSON.stringify(r)}\n`); } };
  const finish = () => { try { remove(dir); } catch { /* the next start clears it */ } process.exit(0); };
  const end = () => { ending = true; if (box && box.exitCode === null && box.signalCode === null) box.kill('SIGKILL'); else if (!box) finish(); };
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, end);
  const report = { leftOut: [], replaced: [], notes: [] };
  const state = (more) => fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ project: o.project, keeper: process.pid, ...more })); state({});
  try {
    const files = path.join(dir, 'files'); const run = path.join(dir, 'run'); fs.mkdirSync(files); fs.mkdirSync(run);
    const args = ['--unshare-all', '--die-with-parent', '--new-session', '--clearenv', '--hostname', 'safe-copy', '--ro-bind', '/usr', '/usr', '--ro-bind', '/etc', '/etc', '--ro-bind-try', '/opt', '/opt',
      ...['bin', 'sbin', 'lib', 'lib64'].flatMap((d) => { try { return ['--symlink', fs.readlinkSync(`/${d}`), `/${d}`]; } catch { return ['--ro-bind-try', `/${d}`, `/${d}`]; } }),
      '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--tmpfs', '/run', '--tmpfs', '/var', '--tmpfs', HOME];
    const sources = [o.project, ...o.with].filter((s, i, all) => !all.some((b, j) => j !== i && (s.startsWith(`${b}/`) || (s === b && j < i))));
    const mounts = []; let n = 0;
    for (const from of sources) {
      const to = path.join(files, String(n++)); cp(from, to); settleDatabases(from, to); cleanCopy(to, report); mounts.push({ from: to, at: from });
      if (fs.statSync(to).isDirectory()) { // packages kept elsewhere and linked in: readable, not writable
        const m = path.join(to, 'node_modules'); try { const real = fs.lstatSync(m).isSymbolicLink() && fs.realpathSync(path.resolve(from, fs.readlinkSync(m))); if (real && path.basename(real) === 'node_modules' && !sources.some((s) => real.startsWith(`${s}/`))) args.push('--ro-bind', allowedSource(real), real); } catch { /* none */ }
      }
    }
    const orchard = isOrchard(o.project) && !o.command ? prepareOrchard(files, o.project, o.with, report) : null;
    if (orchard) mounts.push(...orchard.mounts);
    for (const d of orchard?.dirs ?? []) args.push('--dir', d);
    for (const m of mounts.sort((a, b) => a.at.length - b.at.length)) args.push('--bind', m.from, m.at);
    (orchard?.layers ?? []).forEach((l, i) => { const up = path.join(dir, `writes-${i}`); const work = path.join(dir, `work-${i}`); fs.mkdirSync(up); fs.mkdirSync(work); args.push('--overlay-src', l.from, '--overlay', up, work, l.at); });
    const node = path.dirname(path.dirname(fs.realpathSync(process.execPath))); if (!node.startsWith('/usr')) args.push('--ro-bind', node, node);
    const pw = path.dirname(createRequire(SELF).resolve('playwright-core/package.json'));
    args.push('--ro-bind', path.join(HERE, 'safe-copy/inside.mjs'), '/safe-copy/inside.mjs', '--ro-bind', path.join(HERE, 'safe-copy/stand-in-chat.mjs'), '/safe-copy/stand-in-chat.mjs', '--ro-bind', pw, '/safe-copy/node_modules/playwright-core', '--bind', run, '/safe-copy/run');
    const command = o.command ?? orchard.command; const user = os.userInfo().username; const lang = process.env.LANG || 'C.UTF-8';
    const cfg = { command, project: o.project, port: o.port ?? orchard?.port, orchard: !!orchard, waitMs: o.wait * 1000, idleMs: Number(process.env.SAFE_COPY_IDLE_MS) || 15 * 60_000, browser: o.browser, locale: /^[a-z]{2}_[A-Z]{2}/.exec(lang)?.[0].replace('_', '-') ?? 'en-US' };
    const env = { HOME, USER: user, LOGNAME: user, LANG: lang, TERM: 'dumb', SHELL: '/bin/sh', PATH: `${path.dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`, NO_COLOR: '1', BROWSER: 'true', NO_UPDATE_NOTIFIER: '1', npm_config_update_notifier: 'false', npm_config_offline: 'true', SAFE_COPY_RUNNING: '1', ...orchard?.env, ...o.env, SAFE_COPY: JSON.stringify(cfg) };
    for (const [k, v] of Object.entries(env)) args.push('--setenv', k, v);
    args.push('--chdir', o.project, process.execPath, '/safe-copy/inside.mjs');
    if (ending) return finish();
    const errors = fs.openSync(path.join(dir, 'errors.log'), 'a');
    box = spawn('bwrap', args, { stdio: ['ignore', 'pipe', errors], env: { PATH: process.env.PATH } });
    let text = ''; let ready = false;
    let timer = setTimeout(end, o.wait * 1000 + 5 * 60_000); // a start that never finishes; the promised time counts from when the copy can be used
    box.stdout.on('data', (b) => {
      text += b; let at;
      while ((at = text.indexOf('\n')) >= 0) {
        const l = text.slice(0, at); text = text.slice(at + 1); if (!l.startsWith('@@')) continue;
        const m = JSON.parse(l.slice(2));
        if (m.note) report.notes.push(m.note);
        if (m.failed) say({ ...m, ...report });
        if (m.ready && !ready) { ready = true; clearTimeout(timer); timer = setTimeout(end, o.minutes * 60_000); const until = Date.now() + o.minutes * 60_000; state({ port: m.ready.port, until }); say({ command, port: m.ready.port, minutes: o.minutes, ...report }); }
      }
    });
    box.on('error', (e) => { say({ failed: `The copy could not be started: ${e.message}` }); finish(); });
    box.on('close', () => { say({ failed: ending ? 'The copy was ended while it started.' : 'The copy stopped while it started.', log: fs.readFileSync(path.join(dir, 'errors.log'), 'utf8').slice(-2000) }); finish(); });
  } catch (e) { say({ failed: `The copy could not be made: ${String(e.stderr || e.message).slice(0, 1500)}` }); finish(); }
}

/* ------------------------------------------------------------------ steps */

function find(name) {
  if (!NAME.test(name)) die(`Unknown command "${name}".\n\n${HELP}`);
  const dir = path.join(root(), name);
  if (!fs.existsSync(dir) || !alive(dir)) die(`${name} is not running any more. Copies end after their time or 15 minutes without use. Start a new one: ${ME} start`);
  return dir;
}
async function ask(dir, q) {
  return await new Promise((resolve) => {
    // A socket path may be at most 107 characters: reached through this folder's own handle, however long the path is.
    const fd = fs.openSync(path.join(dir, 'run'), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
    const s = net.connect(`/proc/self/fd/${fd}/ask`); let text = '';
    s.on('connect', () => s.write(`${JSON.stringify(q)}\n`)); s.on('data', (b) => { text += b; });
    s.on('error', () => resolve({ ok: false, said: 'The copy does not answer. It may just have ended.' }));
    s.on('close', () => { try { resolve(JSON.parse(text)); } catch { resolve({ ok: false, said: 'The copy ended during this step.' }); } });
  });
}
async function step(name, argv) {
  const dir = find(name); const flags = argv.filter((a) => ['--ok', '--right', '--twice'].includes(a)); const [a, b, ...rest] = argv.filter((x) => !flags.includes(x));
  if (a === 'end') {
    let s; for (let i = 0; i < 50 && !s; i++) { try { s = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); } catch { await sleep(100); if (!fs.existsSync(dir)) break; } } // its first moments
    if (s && alive(dir)) try { process.kill(s.keeper, 'SIGTERM'); } catch { /* ended just now */ }
    for (let i = 0; i < 600 && fs.existsSync(dir); i++) await sleep(100);
    if (fs.existsSync(dir)) die(`${name} did not end within a minute. Its folder: ${dir}`);
    console.log(`${name} has ended and is removed.`); return;
  }
  let q;
  if (a === 'log') q = { do: 'log' }; else if (a === 'run') q = { do: 'run', words: [[b, ...rest].join(' ')] };
  else if (a === 'pc' || a === 'phone') q = { do: b ?? 'look', seat: a, words: rest, ok: flags.includes('--ok'), right: flags.includes('--right'), twice: flags.includes('--twice') };
  else die(`Say "pc" or "phone" first, for example: ${ME} ${name} pc look\n\n${HELP}`);
  const need = { click: 1, type: 2, press: 1 }[q.do] ?? 0; if (q.words && q.words.length < need) die(`"${q.do}" needs ${need === 2 ? 'a field and a text' : 'a word'}.`);
  let ready; try { ready = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).port; } catch { /* its first moments */ }
  if (!ready) die(`${name} is still starting. Try again in a few seconds.`);
  const r = await ask(dir, q);
  if (!r.ok) die(r.said);
  console.log(r.said?.picture ? path.join(dir, 'run', r.said.picture) : r.said);
}

const [first, ...rest] = process.argv.slice(2);
if (first === '--keep') await keep(rest[0]);
else if (first === 'start') await start(rest);
else if (first === 'list') { const all = copies(); console.log(all.length ? all.map((c) => `${c.name}  ${c.project ?? ''}${c.port ? '' : '  starting'}${c.until ? `  until ${new Date(c.until).toLocaleTimeString('en-GB')}` : ''}`).join('\n') : 'No copy is running.'); }
else if (!first || first === '--help' || first === 'help') console.log(HELP);
else await step(first, rest);
