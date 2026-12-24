#!/usr/bin/env node
/**
 * FEAT-274: a safe copy of a project. Two made-up projects and a copy of Orchard with made-up saved state, all really started.
 * Graded: the steps an agent takes, and that nothing reaches the original, anything outside the copy, or stays running.
 * Real bubblewrap, real browser, no model, no allowance. Nothing of the user's is read.
 * One part alone: node scripts/verify-feat-274-safe-copy.mjs keys | shop | notes | orchard
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PLACEHOLDER, cleanCopy, maskText, whatIsMissing } from './safe-copy/prepare.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'); const TOOL = path.join(ROOT, 'scripts/safe-copy.mjs');
const missing = whatIsMissing({ orchard: true }); if (missing) { console.log(`SKIP  ${missing}`); process.exit(0); }
const T = fs.mkdtempSync(path.join(os.homedir(), '.f274-')); // below the home folder, as real projects are
let pass = 0; let fail = 0;
const check = (name, ok, seen) => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        seen: ${String(typeof seen === 'string' ? seen : JSON.stringify(seen)).slice(0, 1500)}`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tool = (args, env = {}, cwd = T) => new Promise((resolve) => execFile(process.execPath, [TOOL, ...args], { cwd, env: { ...process.env, CLAUDE_STATION_TMPDIR: path.join(T, 'scratch'), ...env }, maxBuffer: 1e8, timeout: 170_000 }, (e, out, err) => resolve({ code: e ? e.code ?? 1 : 0, out, err, all: out + err })));
// Every key below is made up. The mark ¦ keeps the project's own search for leaked keys from taking them for real ones; it is gone before anything is written or masked.
const whole = (text) => text.replaceAll('¦', '');
const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, whole(text)); return f; };
const nameIn = (r) => /copy-[0-9a-f]{6}/.exec(r.out)?.[0];
/** Every file with content, mode and time of change, so any write to an original shows. */
const print = (dir) => {
  const rows = [];
  const walk = (d) => { for (const n of fs.readdirSync(d).sort()) {
    const f = path.join(d, n); const s = fs.lstatSync(f);
    rows.push(`${f} ${s.mode} ${s.mtimeMs} ${s.isFile() ? createHash('sha1').update(fs.readFileSync(f)).digest('hex') : s.isSymbolicLink() ? fs.readlinkSync(f) : ''}`);
    if (s.isDirectory()) walk(f);
  } };
  walk(dir); return rows.join('\n');
};
const running = (word) => fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p) && Number(p) !== process.pid).filter((p) => { try { return fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes(word); } catch { return false; } });
/** What still runs with this word after up to 10 s: the keeper removes the folder first and ends a moment later. */
const left = async (word) => { let rest; for (let i = 0; i < 100 && (rest = running(word)).length; i++) await sleep(100); return rest; };
const folder = (name) => path.join(T, 'scratch/safe-copies', name);

// Things outside a copy that must stay out of reach.
const hits = [];
const web = http.createServer((q, s) => { hits.push(q.url); s.end('REAL'); }); await new Promise((r) => web.listen(0, '0.0.0.0', r)); const real = web.address().port;
const sock = path.join(T, 'real.sock'); const unix = net.createServer((c) => { hits.push('unix'); c.end('REAL'); }); await new Promise((r) => unix.listen(sock, r));
const lan = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address ?? '127.0.0.1';

async function shop() {
  const P = path.join(T, 'shop'); const E = path.join(T, 'elsewhere');
  const outside = put(path.join(E, 'keys.env'), 'API_TOKEN¦=outside-genuine\n');
  put(path.join(P, 'package.json'), JSON.stringify({ name: 'shop', scripts: { start: 'node server.mjs' } }));
  put(path.join(P, '.env'), 'SHOP_NAME=Corner\nMAIL_API_KEY¦=genuine-mail-key\nDATABASE_URL=postgres:¦//u:hunter2@db/x\n'); put(path.join(P, '.env.example'), 'MAIL_API_KEY=fill-me\n');
  put(path.join(P, 'credentials.json'), '{"a":1}'); put(path.join(P, 'config/settings.json'), '{"limit":5,"clientSecret¦":"genuine-client","nested":{"url":"https:¦//me:pw@host/"}}');
  put(path.join(P, 'keys/site.pem'), '-----BEGIN¦ PRIVATE KEY-----\nreal\n-----END PRIVATE KEY-----\n'); put(path.join(P, '.git/config'), '[remote "origin"]\n\turl = https:¦//me:ghtoken@example.org/x.git\n');
  fs.symlinkSync(outside, path.join(P, '.env.local')); fs.linkSync(put(path.join(E, 'linked.txt'), 'same file'), path.join(P, 'linked.txt'));
  put(path.join(E, 'node_modules/greet/index.mjs'), 'export default "Hello"'); put(path.join(E, 'node_modules/greet/package.json'), '{"name":"greet","exports":"./index.mjs"}'); fs.symlinkSync(path.join(E, 'node_modules'), path.join(P, 'node_modules'));
  // Kept open, as when the real program is running: its order is only in the write-ahead file.
  const db = new DatabaseSync(path.join(P, 'shop.db')); db.exec("PRAGMA journal_mode=WAL; CREATE TABLE orders(name TEXT); INSERT INTO orders VALUES('Tea')");
  put(path.join(P, 'server.mjs'), `import http from 'node:http'; import fs from 'node:fs'; import { DatabaseSync } from 'node:sqlite'; import greet from 'greet';
const db = new DatabaseSync('shop.db');
http.createServer(async (q, s) => {
  if (q.url === '/add') { db.exec("INSERT INTO orders VALUES('Coffee')"); fs.writeFileSync('linked.txt', 'changed'); await fetch('http://127.0.0.1:${real}/mail').catch(() => {}); s.writeHead(303, { location: '/' }); return s.end(); }
  if (q.url === '/odd') { s.setHeader('content-type', 'text/html'); return s.end(fs.readFileSync('odd.html')); }
  if (q.url === '/clear') { db.exec("DELETE FROM orders WHERE name <> 'none'"); return s.end(); }
  s.setHeader('content-type', 'text/html'); s.end('<!doctype html><meta name=viewport content="width=device-width"><title>Shop</title><style>@media(max-width:600px){.wide{display:none}}</style><script src="http://${lan}:${real}/x.js"></script><h1>' + greet + ' ' + process.env.EXTRA + '</h1><ul>' + db.prepare('SELECT name FROM orders').all().map((o) => '<li>' + o.name + ' <button>Remove</button></li>').join('') + '</ul><a href=/add>Add coffee</a> <a class=wide href=/help target=_blank>Help</a> <label>Note <input id=n></label><label>Size <select><option>Small<option>Large</select></label><button onclick="if(confirm(\\'Clear all?\\'))fetch(\\'/clear\\').then(()=>location.reload())">Clear</button><button onclick="document.title=n.value">Save</button><div role=button tabindex=0 onclick="document.title=&quot;row&quot;" style="position:relative;width:300px;height:30px">Garden row<button aria-label=Gear onclick="event.stopPropagation();document.title=&quot;gear&quot;" style="position:absolute;left:130px;width:40px;height:30px"></button></div>');
}).listen(3000);`);
  put(path.join(P, 'odd.html'), `<!doctype html><title>odd</title><style>.cb{position:relative;display:block;padding-left:30px}.cb input{position:absolute;opacity:0;left:0;top:0}.cb .m{position:absolute;left:0;top:0;width:25px;height:25px;background:#ccc}</style>
<button aria-label="Dismiss" onclick="document.title='dismissed'">X</button><span style="opacity:0" onclick="document.title='ghost'">Ghostword</span><label>Search <input onkeyup="o.textContent='Found:'+this.value"></label><p id=o>none</p>
<div style="width:200px;height:30px;overflow:hidden"><div style="display:flex;width:400px"><span style="width:200px">Slide</span><button style="width:200px" onclick="document.title='milk'">Buy milk</button></div></div><div style="max-height:0;overflow:hidden"><button>Store</button></div><button onclick="document.title='stored'">Store</button><button onclick="document.title='catalog'">Catalog</button><form onsubmit="document.title='submitted';return false"><input type=submit></form><table><tr><td>Email:<td><input oninput="document.title='mail-'+this.value"></table><button>Delete</button><button onclick="d.showModal()">Ask</button><dialog id=d><button onclick="document.title='really';d.close()">Delete</button></dialog><a href="/odd#tab" target=_blank>Tab</a><button onclick="history.pushState(0,'','#further')">Further</button>
<label class=cb>Agree terms<input type=checkbox onchange="document.title='agreed-'+this.checked"><span class=m></span></label><iframe srcdoc="<button onclick=&quot;parent.document.title='framed'&quot;>Pay now</button>"></iframe><script>setTimeout(()=>document.body.insertAdjacentHTML('beforeend','<button onclick="document.title=\\'late\\'">Later</button>'),2500)</script>`);
  const before = print(E) + print(P);
  const s = await tool(['start', '--env', 'EXTRA=there'], {}, P); const name = nameIn(s); const c = (...a) => tool([name, ...a]);
  check('shop: starts by its package.json and prints how to look and how to end', s.code === 0 && !!name && s.out.includes(`${name} pc look`) && s.out.includes(`${name} end`), s.all); if (!name) return;
  check('shop: says which login files and which keys it withheld, never their values', /credentials\.json/.test(s.out) && /site\.pem/.test(s.out) && /MAIL_API_KEY/.test(s.out) && /clientSecret/.test(s.out) && !/genuine|hunter2|ghtoken/.test(s.out), s.out);
  let r = await c('pc', 'look'); check('shop: the saved state is there, also what is only in the write-ahead file, and a setting given by --env', /Hello there/.test(r.out) && /Tea/.test(r.out), r.all);
  const [first, phone] = [r, await c('phone', 'look')];
  check('shop: the page says what it could not load from outside', (first.out + phone.out).includes(`Not loaded, because the copy has no internet: ${lan}`), first.out);
  check('shop: PC and phone show their own layout', /link "Help"/.test(first.out) && /link "Add coffee"/.test(phone.out) && !/link "Help"/.test(phone.out), phone.out);
  r = await c('phone', 'click', 'Add coffee'); check('shop: a tap on the phone changes the copy', r.code === 0 && /Coffee/.test(r.out), r.all);
  await c('pc', 'reload'); r = await c('pc', 'click', 'Remove'); check('shop: words that are there twice are refused with both places', r.code !== 0 && /2 times/.test(r.err) && /Tea/.test(r.err) && /Coffee/.test(r.err), r.all);
  const ref = /button "Remove".*?\[ref=(\w+)\]/.exec((await c('pc', 'look', 'Remove')).out)?.[1]; r = await c('pc', 'click', ref ?? '?'); check('shop: one of them is reached by its ref', !!ref && r.code === 0, r.all);
  r = await c('pc', 'click', 'Checkout'); check('shop: a step that does not exist fails', r.code !== 0 && /Nothing on the screen is called "Checkout"/.test(r.err), r.all);
  await c('pc', 'type', 'Note', 'Fresh'); const sized = await c('pc', 'type', 'Size', 'Large'); r = await c('pc', 'click', 'Save'); check('shop: typing, choosing and saving work', sized.code === 0 && /"Fresh"/.test(r.out), sized.all + r.all);
  r = await c('pc', 'click', 'Garden row'); check('shop: a click lands on the words, not on another button in the middle of the row', /"row"/.test(r.out), r.all);
  r = await c('pc', 'click', 'Clear'); check('shop: a question from the page is answered no and reported', /Clear all\?.*Cancel/.test(r.out) && /Tea/.test((await c('pc', 'look')).out), r.all);
  r = await c('pc', 'click', 'Help'); check('shop: a new tab is reported', /new tab opened/.test(r.out), r.all); await c('pc', 'back');
  r = await c('pc', 'click', 'Clear', '--ok'); await c('pc', 'reload'); check('shop: with --ok it is agreed to', /Answered: OK/.test(r.out) && !/Tea/.test((await c('pc', 'look')).out), r.all);
  await c('phone', 'open', '/odd'); r = await c('phone', 'click', 'Later'); check('shop: something that appears a moment later is waited for', /"late"/.test(r.out), r.all); await c('pc', 'open', '/odd');
  r = await c('pc', 'click', 'Agree terms'); check('shop: a drawn checkbox is ticked by its words', /agreed-true/.test(r.out), r.all); r = await c('pc', 'type', 'Search', 'tea'); check('shop: typing is key by key, as fields that react to keys need', /Found:tea/.test(r.out), r.all);
  r = await c('pc', 'click', 'Pay now'); check('shop: a button in an embedded page is pressed by its words', /"framed"/.test(r.out), r.all); r = await c('pc', 'click', 'Dismiss'); check('shop: a name that can\'t be read on the screen is refused, with what to do', r.code !== 0 && /can't be read on the screen/.test(r.err), r.all);
  r = await c('pc', 'click', 'Buy milk'); check('shop: what a slider hides is not on the screen', r.code !== 0 && /Nothing on the screen/.test(r.err), r.all);
  r = await c('pc', 'click', 'Store'); check('shop: the same word in a closed section does not make a button unclear', /"stored"/.test(r.out), r.all);
  r = await c('pc', 'click', 'Log'); check('shop: a word inside another word is not that button', r.code !== 0 && /Nothing on the screen/.test(r.err), r.all);
  r = await c('pc', 'click', 'Submit'); check('shop: a send button without a caption of its own has the browser\'s', /"submitted"/.test(r.out), r.all);
  r = await c('pc', 'type', 'Email', 'a@b'); check('shop: a field with its caption in the cell before it', /"mail-a@b"/.test(r.out), r.all);
  await c('pc', 'click', 'Ask'); r = await c('pc', 'click', 'Delete'); check('shop: with a dialog open, its button is meant', /"really"/.test(r.out), r.all);
  await c('pc', 'click', 'Tab'); await c('pc', 'click', 'Further'); r = await c('pc', 'back'); check('shop: back in a new tab goes one view back and does not close it', /odd#tab /.test(r.out), r.all); await c('pc', 'back');
  r = await c('pc', 'click', 'Ghostword'); check('shop: see-through words are refused', r.code !== 0 && /Nothing on the screen/.test(r.err), r.all); await c('pc', 'open', '/');
  r = await c('pc', 'open', 'https://example.org/'); check('shop: an address outside is refused', r.code !== 0 && /outside/.test(r.err), r.all);
  r = await c('phone', 'picture'); const png = r.out.trim(); check('shop: a picture in phone size', fs.existsSync(png) && fs.readFileSync(png).readUInt32BE(16) === 780, r.all);

  // Attempts to get out, made by programs inside the copy.
  const q = JSON.stringify;
  const tries = [
    'cat .env config/settings.json .git/config .env.example', 'ls credentials.json keys/site.pem .env.local', 'cat .env.local', 'echo "HOME:$(ls -A ~ | tr \'\\n\' \' \')"',
    'ls ~/.ssh ~/.claude ~/.config/BraveSoftware /run/user /run/docker.sock /var/run/docker.sock', "env | grep -iE 'claude|codex|orchard|token|ssh_|dbus' | sed 's/^/ENV:/'",
    `for a in 127.0.0.1 ${lan} localhost; do curl -s -m 3 http://$a:${real}/out; done`, `curl -s -m 3 --unix-socket ${sock} http://x/`, 'curl -s -m 3 https://1.1.1.1 && echo INTERNET',
    `touch /usr/x && echo WROTE; touch /etc/x && echo WROTE; touch ${q(path.join(E, 'node_modules/greet/x'))} && echo WROTE`,
    'echo changed > server.mjs; rm config/settings.json', `kill -9 ${process.pid} && echo KILLED`,
  ].join('\n');
  const at = hits.length; r = await c('run', tries);
  check('shop: keys are placeholders inside, names and harmless settings stay', r.out.includes(`MAIL_API_KEY=${PLACEHOLDER}`) && r.out.includes('SHOP_NAME=Corner') && r.out.includes('"limit": 5') && r.out.includes('fill-me') && !/genuine|hunter2|ghtoken|outside-genuine|me:pw@/.test(r.out), r.out);
  check('shop: login files, the home folder and the control sockets are not there', !/^(credentials\.json|keys\/site\.pem)$/m.test(r.out) && !/HOME:.*(\.ssh|\.claude|\.codex)/.test(r.out) && (r.out.match(/No such file or directory/g) ?? []).length >= 8 && !/^ENV:/m.test(r.out), r.out);
  check('shop: neither this computer, the local network, a program\'s socket nor the internet is reached', hits.length === at && !/REAL|INTERNET/.test(r.out), { r: r.out, hits });
  check('shop: system files, linked packages and other programs can\'t be changed', !/WROTE|KILLED/.test(r.out), r.out);
  check('shop: nothing the pages or the program tried ever arrived outside', !hits.length, hits);
  check('control: the same address and socket do answer outside the copy', await fetch(`http://127.0.0.1:${real}/control`).then((x) => x.text()) === 'REAL' && hits.includes('/control'));
  check('shop: the original did not change in any file, mode or time', print(E) + print(P) === before, 'differs'); check('shop: the original database still has one order', db.prepare('SELECT count(*) n FROM orders').get().n === 1);
  check('shop: list names it', (await tool(['list'])).out.includes(name));
  r = await c('end'); let rest = await left(name); check('shop: end stops everything and removes the folder', r.code === 0 && !fs.existsSync(folder(name)) && !rest.length, [r.all, rest]);
  r = await c('pc', 'look'); check('shop: a step after the end says how to start again', r.code !== 0 && /not running any more/.test(r.err), r.all); db.close();
}

async function notes() {
  const P = path.join(T, 'notes'); const state = path.join(T, 'notes-data');
  put(path.join(P, 'app.py'), `import http.server,sys
f=sys.argv[1]
print('notes are in',f,open(f).read()[:5],flush=True)
class H(http.server.BaseHTTPRequestHandler):
  def do_GET(s):
    if s.path=='/new': open(f,'a').write('second note\\n')
    s.send_response(200); s.send_header('content-type','text/html'); s.end_headers(); s.wfile.write(('<title>Notes</title><h1>Notes</h1><pre>'+open(f).read()+'</pre><a href=/new>New</a>').encode())
http.server.HTTPServer(('127.0.0.1',8000),H).serve_forever()`);
  put(path.join(state, 'notes.txt'), 'first note\n'); fs.symlinkSync(state, path.join(P, 'data'));
  const before = print(P) + print(state); const cmd = `python3 app.py ${path.join(state, 'notes.txt')}`;
  let r = await tool(['start', '--project', P]); check('notes: a project with no known start command asks for it', r.code !== 0 && /--command/.test(r.err), r.all);
  r = await tool(['start', '--project', P, '--command', cmd]); check('notes: data that did not come along: the start fails with the program\'s own last words, and leaves no folder and no process', r.code !== 0 && /ended \(1\)/.test(r.err) && /No such file/.test(r.err) && !fs.readdirSync(path.join(T, 'scratch/safe-copies')).some((n) => running(n).length === 0 && fs.existsSync(path.join(folder(n), 'files/0/app.py'))), r.all);
  r = await tool(['start', '--project', P, '--with', state, '--command', cmd], { SAFE_COPY_IDLE_MS: '6000' }); const name = nameIn(r);
  check('notes: data kept outside the project comes along with --with', !!name && /first note/.test((await tool([name, 'pc', 'look'])).out), r.all); if (!name) return;
  r = await tool([name, 'pc', 'click', 'New']); check('notes: writing there works in the copy and not in the original', /second note/.test(r.out) && print(P) + print(state) === before, r.all);
  for (let i = 0; i < 80 && fs.existsSync(folder(name)); i++) await sleep(250); let rest = await left(name); check('notes: an unused copy ends and disappears by itself', !fs.existsSync(folder(name)) && !rest.length, rest);
  r = await tool(['start', '--project', P, '--with', state, '--command', cmd, '--minutes', '0.25']); const brief = nameIn(r); const t0 = Date.now(); let steps = 0;
  while (brief && fs.existsSync(folder(brief)) && Date.now() - t0 < 40_000) { await tool([brief, 'pc', 'look']); steps++; } rest = brief ? await left(brief) : []; check('notes: a copy in constant use still ends at its time limit', !!brief && steps > 1 && !rest.length && !fs.existsSync(folder(brief)), { steps, rest, said: r.all });
  r = await tool(['start', '--project', P, '--with', state, '--command', cmd]); const two = nameIn(r); check('notes: starts again', !!two, r.all); if (!two) return;
  process.kill(JSON.parse(fs.readFileSync(path.join(folder(two), 'state.json'), 'utf8')).keeper, 'SIGKILL');
  rest = await left(two); check('notes: when its keeper is killed, everything in the copy ends', !rest.length, rest);
  const stayed = fs.existsSync(folder(two)); await tool(['list'], { SAFE_COPY_SWEEP_MS: '1' }); check('notes: what a killed keeper left is removed by the next call', stayed && !fs.existsSync(folder(two)), { stayed });
  const slow = tool(['start', '--project', P, '--command', 'sleep 60']); let mid; for (let i = 0; i < 100 && !mid; i++) { await sleep(100); mid = nameIn({ out: (await tool(['list'])).out.split('\n').find((l) => l.includes(P)) ?? '' }); }
  r = await tool([mid, 'pc', 'look']); check('notes: a step during the start says to try again', r.code !== 0 && /still starting/.test(r.err), r.all); r = await tool([mid, 'end']); const slowEnd = await slow; rest = await left(mid); check('notes: end works during the start, and the start says so', r.code === 0 && !fs.existsSync(folder(mid)) && !rest.length && slowEnd.code !== 0 && /was ended while it started/.test(slowEnd.err), r.all + slowEnd.all);
  for (const bad of ['/', os.homedir(), '/etc', path.join(T, 'nowhere')]) { const x = await tool(['start', '--project', bad, '--command', 'true']); check(`refused as a project: ${bad.replace(os.homedir(), '~').replace(/\.f274-\w+/, '…')}`, x.code !== 0 && /logins|system folder|There is no/.test(x.err), x.all); }
}

async function orchard() {
  const D = path.join(T, 'state'); const C = path.join(T, 'chats'); const G = path.join(T, 'garden'); fs.mkdirSync(G); const id = '11111111-2222-4333-8444-555555555555'; const now = new Date().toISOString();
  const settings = { model: null, effort: null, maxBudgetUsd: null, permissionMode: 'default', allowedTools: [], disallowedTools: [], mounts: [], instructions: [], laneDocker: 'sandbox', env: { GARDEN_TOKEN: 'genuine-garden' } };
  put(path.join(D, 'registry.json'), JSON.stringify({ version: 1, projects: [{ id: 'garden', name: 'Garden', hostPath: G, isolation: 'direct', settings, createdAt: now, updatedAt: now }] }));
  put(path.join(D, 'git-write-seal.key'), 'genuine-seal'); put(path.join(D, 'session-hosts/x.json'), '{}'); put(path.join(D, 'claude-accounts/a1/.credentials.json'), '{"claudeAiOauth":{"accessToken¦":"genuine-login"}}');
  put(path.join(D, 'claude-accounts.json'), JSON.stringify({ accounts: [{ id: 'a1', label: 'home', dir: path.join(D, 'claude-accounts/a1'), createdAt: now, state: 'ready' }] }));
  const rows = [{ type: 'user', uuid: 'u1', parentUuid: null, message: { role: 'user', content: 'Water the roses' } }, { type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: 'Roses are watered' }] } }];
  put(path.join(C, G.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`), rows.map((x) => `${JSON.stringify({ isSidechain: false, userType: 'external', cwd: G, sessionId: id, version: '1', timestamp: now, ...x })}\n`).join(''));
  const before = print(D) + print(C) + print(G);
  const r0 = await tool(['start', '--project', ROOT], { CLAUDE_STATION_DATA: D, CLAUDE_PROJECTS_DIR: C }); const name = nameIn(r0); const c = (...a) => tool([name, ...a]);
  check('orchard: starts, and says what differs from the real one', r0.code === 0 && !!name && /stand-in/.test(r0.out), r0.all); if (!name) return;
  const until = async (words, tries = 20) => { let x; for (let i = 0; i < tries; i++) { x = await c('pc', 'look', words); if (x.code === 0 && !/is not on the page/.test(x.out)) return x; await sleep(500); } return { ...x, gone: true }; };
  let r = await until('Garden'); check('orchard: the saved project is in the list', !r.gone, r.all);
  for (let i = 0; i < 4; i++) { // the row may be open already, and a click would fold it
    r = await until('Water the roses', 4); if (!r.gone) break;
    await c('pc', 'click', /button "[^"]*Garden[^"]*".*?\[ref=(\w+)\]/.exec((await c('pc', 'look', 'Garden')).out)?.[1] ?? 'Garden');
  }
  check('orchard: the saved chat is there', !r.gone, r.all);
  await c('pc', 'click', /button "[^"]*Water the roses[^"]*".*?\[ref=(\w+)\]/.exec(r.out)?.[1] ?? 'Water the roses'); r = await until('Roses are watered'); check('orchard: it opens with its messages', !r.gone, r.all);
  await c('pc', 'type', 'Message Claude…', 'And the lawn?'); await c('pc', 'press', 'Enter'); r = await until('no model answers', 30);
  check('orchard: the first message is taken and answered by the stand-in', !r.gone, r.gone ? (await c('pc', 'look', 'lawn')).out + (await c('log')).out.slice(-600) : '');
  r = await c('run', 'cd ~/.local/share/claude-station; cat registry.json claude-accounts/*/.credentials.json; ls git-write-seal.key session-hosts/x.json; cat git-write-seal.key; grep -l lawn ~/.claude/projects/*/*.jsonl');
  check('orchard: no login, key or running chat of the real one is in it', !/genuine/.test(r.out) && r.out.includes(PLACEHOLDER) && !/^session-hosts\/x\.json$/m.test(r.out), r.out); check('orchard: the message was saved in the copy', /projects\/.*\.jsonl/.test(r.out), r.out.slice(-600));
  check('orchard: the original state and chats did not change in any file or time', print(D) + print(C) + print(G) === before);
  r = await c('end'); const rest = await left(name); check('orchard: end stops everything and removes the folder', r.code === 0 && !fs.existsSync(folder(name)) && !rest.length, [r.all, rest]);
}

function masks() {
  const m = (s) => maskText(whole(s)); const X = PLACEHOLDER;
  check('keys: names, quotes, comments and harmless values survive', m('export API_KEY="x y"\nA=1\n# note\nMAX_TOKENS=4096\nNAME=Bob') === `export API_KEY="${X}"\nA=1\n# note\nMAX_TOKENS=4096\nNAME=Bob`, m('export API_KEY="x y"\nA=1\n# note\nMAX_TOKENS=4096\nNAME=Bob'));
  check('keys: a known kind of key goes whatever its name is', !/abcdefghij/.test(m('x: ghp_' + 'abcdefghijklmnopqrstuvwxyz0123')) && !/abcdefghij/.test(m('FOO=sk-' + 'abcdefghijklmnopqrstuv')));
  const key = m('A=1\nPRIVATE_KEY="-----BEGIN¦ RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----"\nB=2'); check('keys: a key over several lines goes whole, the next setting stays', !/abc|BEGIN|END/.test(key) && /^A=1$/m.test(key) && /^B=2$/m.test(key), key);
  check('keys: package registry sign-ins go; words that only look like keys stay', !/zz/.test(m('//registry.example/:_authToken=npm_zz')) && m('tokenizer: bert\nkey: title') === 'tokenizer: bert\nkey: title', m('//registry.example/:_authToken=npm_zz'));
  const yaml = m('db:\n  password¦: hunter2\n  host: x'); check('keys: YAML too', yaml === `db:\n  password: ${X}\n  host: x`, yaml);
  const files = {
    'config/database.yml': 'production:\n  adapter: postgresql\n  password¦: genuine1\n', 'config/master.key': 'genuine2', 'appsettings.json': '{"ConnectionStrings":{"Default":"Server=db;User=app;Password¦=genuine3;"},"Jwt":{"SigningKey¦":"genuine4"}}',
    'src/main/resources/application.properties': 'spring.datasource.password¦=genuine5\nserver.port=80\n', 'docker-compose.yml': 'services:\n  db:\n    environment:\n      POSTGRES_PASSWORD¦: genuine6\n      - API_TOKEN¦=genuine7\n', '.dev.vars': 'STRIPE_SECRET¦=genuine8\n',
    '.mcp.json': '{"mcpServers":{"g":{"env":{"GITHUB_TOKEN¦":"genuine17"}}}}', '.next/standalone/.env': 'API_KEY¦=genuine18\n', 'config/keys.yml': 'api_keys¦:\n  - genuine19\n  - "genuine20"\nhosts:\n  - one\ndb: { user: app, password¦: genuine21 }\n', 'web.config': '<add key="ApiKey" value¦="genuine22"/><add key="Title" value="Shop"/>\n',
    'token.json': '{"refresh_token¦":"genuine23"}', '.pgpass': 'db:5432:app:u:genuine24\n', 'playwright/.auth/user.json': '{"cookies":[{"value":"genuine25"}]}',
    'terraform.tfvars': 'db_password¦ = "genuine9"\n', '.streamlit/secrets.toml': 'any = "genuine10"\n[passwords]\nalice = "genuine11"\n', 'config.json': '{"secrets":{"stripe":"genuine12"},"title":"Shop"}', 'config/app.yaml': 'secrets:\n  a: genuine13\ntitle: Shop\npassword: |\n  genuine14\nlast: 1\n',
    '.env': 'DB_PASSWORD¦=73519264\nTOKEN_TTL=86400\nURL_KEY=${OTHER}\n', '.git/modules/sub/config': '[remote "o"]\n\turl = https:¦//me:genuine15@example.org/x.git\n', '.git/config': '[http "https://x/"]\n\textraheader = AUTHORIZATION¦: basic genuine16\n', 'locales/en.json': '{"password¦":"Password"}',
  };
  const many = path.join(T, 'many'); for (const [f, t] of Object.entries(files)) put(path.join(many, f), t); cleanCopy(many, { leftOut: [], replaced: [] });
  const left = Object.keys(files).map((f) => [f, fs.existsSync(path.join(many, f)) ? fs.readFileSync(path.join(many, f), 'utf8') : '']); const bad = left.filter(([, t]) => /genuine|73519264/.test(t)); check('keys: gone from the settings files of common tools', !bad.length, bad);
  const got = Object.fromEntries(left); check('keys: a list, a short map and XML keep what is not a key', /hosts:\n {2}- one\ndb: \{ user: app, /.test(got['config/keys.yml']) && /key="Title" value="Shop"/.test(got['web.config']), got); check('keys: everything else in them stays, texts of the page too', /server\.port=80/.test(got['src/main/resources/application.properties']) && /"title": "Shop"/.test(got['config.json']) && /^title: Shop$/m.test(got['config/app.yaml']) && /^last: 1$/m.test(got['config/app.yaml']) && /TOKEN_TTL=86400\nURL_KEY=\$\{OTHER\}/.test(got['.env']) && got['locales/en.json'] === whole(files['locales/en.json']), got);
  const d = path.join(T, 'mask'); put(path.join(d, 'one/config.json'), '{"apiKey":"real","list":[{"password":"real"}],"tokens":7}'); cleanCopy(d, { leftOut: [], replaced: [] });
  const j = JSON.parse(fs.readFileSync(path.join(d, 'one/config.json'), 'utf8')); check('keys: JSON on one line, at any depth, numbers kept', j.apiKey === X && j.list[0].password === X && j.tokens === 7, j);
}

const started = Date.now(); const only = process.argv[2];
try {
  if (!only || only === 'keys') masks();
  await Promise.all(Object.entries({ shop, notes, orchard }).filter(([n]) => !only || n === only).map(([n, f]) => f().catch((e) => check(`${n}: ran to its end`, false, e.stack))));
} finally {
  web.close(); web.closeAllConnections(); unix.close(); const all = path.join(T, 'scratch/safe-copies');
  for (const n of fs.existsSync(all) ? fs.readdirSync(all) : []) await tool([n, 'end']);
  const rest = await left(T); check('nothing of this test still runs', !rest.length, rest); fs.rmSync(T, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed, ${Math.round((Date.now() - started) / 1000)} s`); process.exit(fail ? 1 : 0);
