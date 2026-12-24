/**
 * FEAT-274: runs INSIDE a safe copy (no network, own processes, empty home). Starts the project, opens a PC and a phone
 * browser on it and carries out one request at a time from the socket the caller reaches. When this ends, everything in the copy ends.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as net from 'node:net';
import * as path from 'node:path';
import { chromium } from 'playwright-core';

const cfg = JSON.parse(process.env.SAFE_COPY); delete process.env.SAFE_COPY;
const RUN = '/safe-copy/run'; const LOG = path.join(RUN, 'program.log');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tell = (o) => process.stdout.write(`@@${JSON.stringify(o)}\n`);
const tail = (n) => { try { return fs.readFileSync(LOG, 'utf8').replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').trimEnd().split('\n').slice(-n).join('\n'); } catch { return ''; } };
const quit = (o) => { process.stdout.write(`@@${JSON.stringify(o)}\n`, () => process.exit(0)); };

const out = fs.openSync(LOG, 'a');
const app = spawn('/bin/sh', ['-c', cfg.command], { cwd: cfg.project, stdio: ['ignore', out, out] });
let appEnded = null; app.on('exit', (code, sig) => { appEnded = sig ?? code; });

/** Every port something listens on. Only this copy's programs are in this network, so any port is the project's. */
function ports() {
  const found = new Set();
  for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) try {
    for (const l of fs.readFileSync(f, 'utf8').split('\n').slice(1)) { const c = l.trim().split(/\s+/); if (c[3] === '0A') found.add(parseInt(c[1].split(':').at(-1), 16)); }
  } catch { /* no IPv6 */ }
  return [...found].sort((a, b) => a - b);
}
const answers = (port) => new Promise((resolve) => {
  const q = http.get({ host: 'localhost', port, path: '/', headers: { accept: 'text/html' }, timeout: 20_000 }, (r) => { r.resume(); resolve({ port, status: r.statusCode, page: /text\/html/.test(r.headers['content-type'] ?? '') || (r.statusCode >= 300 && r.statusCode < 400) }); });
  q.on('timeout', () => q.destroy()); q.on('error', () => resolve(null));
});
async function findProgram() {
  const until = Date.now() + cfg.waitMs; let second = 0;
  while (Date.now() < until) {
    const open = cfg.port ? ports().filter((p) => p === cfg.port) : ports();
    const good = (await Promise.all(open.map(answers))).filter(Boolean);
    const page = good.find((g) => g.page && g.status < 400) ?? (cfg.port ? good[0] : null);
    if (page) return page.port;
    if (good.length && ++second > 20) return good[0].port; // answers, but with no page at "/"
    if (appEnded !== null && !open.length) quit({ failed: `The project's start command ended (${appEnded}) before a page could be opened.`, log: tail(30) });
    await sleep(250);
  }
  quit({ failed: `No page answered within ${Math.round(cfg.waitMs / 1000)} seconds${cfg.port ? ` on port ${cfg.port}` : ''}.`, log: tail(30) }); await sleep(5000);
}

const port = await findProgram(); const base = `http://localhost:${port}`;
// Orchard shows its page before it takes messages; it says itself when it does. Browsers start meanwhile.
const takesMessages = !cfg.orchard ? Promise.resolve() : (async () => {
  for (const until = Date.now() + 60_000; Date.now() < until; await sleep(200)) try { if ((await (await fetch(`${base}/api/runtime/version`)).json())?.host?.restartPending === false) return; } catch { /* not yet */ }
  tell({ note: 'Orchard did not finish its start-up check within a minute, so a message may be refused at first.' });
})();
const browser = await chromium.launch({ headless: true, executablePath: cfg.browser, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  .catch((e) => quit({ failed: 'The browser did not start.', log: String(e.message).slice(0, 2000) }));
const KIND = {
  pc: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36' },
};
const seats = {};
/** Each browser reaches the copy through its own small relay, so its connection can really be cut: a browser's "offline" setting leaves open sockets alone. */
function relay(seat) {
  seat.cut = false; seat.pipes = new Set();
  const server = http.createServer((q, r) => {
    if (seat.cut) return q.destroy();
    let u; try { u = new URL(q.url); } catch { return q.destroy(); }
    if (!LOCAL.includes(u.hostname)) return q.destroy(); // before any request: one without a listener for its error would end the whole copy
    const up = http.request({ host: 'localhost', port: u.port || 80, path: u.pathname + u.search, method: q.method, headers: q.headers }, (a) => { r.writeHead(a.statusCode, a.headers); a.on('error', () => r.destroy()); a.pipe(r); });
    up.on('error', () => r.destroy()); r.on('close', () => up.destroy()); q.pipe(up);
  });
  server.on('connection', (s) => { seat.pipes.add(s); s.on('close', () => seat.pipes.delete(s)); s.on('error', () => {}); if (seat.cut) s.destroy(); });
  server.on('connect', (q, s, head) => {
    const [host, p] = q.url.split(':'); if (seat.cut || !LOCAL.includes(host)) return s.destroy();
    const up = net.connect(Number(p), 'localhost', () => { s.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) up.write(head); up.pipe(s); s.pipe(up); });
    up.on('error', () => s.destroy()); s.on('error', () => up.destroy()); s.on('close', () => up.destroy()); up.on('close', () => s.destroy());
  });
  return new Promise((r) => { server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)); });
}
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
async function connection(seat, on) { seat.cut = !on; if (!on) for (const s of seat.pipes) s.destroy(); await seat.ctx.setOffline(!on); }
/** A locked phone: the page is hidden and stands still, and its connection is gone. */
async function lock(seat, on) {
  const page = now(seat); const show = (v) => page.evaluate((h) => {
    for (const [k, x] of [['visibilityState', h ? 'hidden' : 'visible'], ['hidden', h]]) Object.defineProperty(document, k, { configurable: true, get: () => x });
    if (!h) { delete document.hidden; delete document.visibilityState; }
    document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event(h ? 'blur' : 'focus'));
  }, v);
  seat.cdp = await seat.ctx.newCDPSession(page);
  if (on) { await show(true); await seat.cdp.send('Page.setWebLifecycleState', { state: 'frozen' }); await connection(seat, false); seat.locked = true; } else { await connection(seat, true); await seat.cdp.send('Page.setWebLifecycleState', { state: 'active' }); seat.locked = false; await show(false); }
}
for (const [name, options] of Object.entries(KIND)) {
  const seat = { name, notes: [], outside: new Set(), yes: false, tabs: [] }; seats[name] = seat;
  const ctx = await browser.newContext({ ...options, locale: cfg.locale, acceptDownloads: true, proxy: { server: await relay(seat), bypass: '<-loopback>' } }); seat.ctx = ctx;
  ctx.on('page', (page) => {
    if (seat.tabs.length) seat.notes.push('A new tab opened. You are now in it; "back" at its first page closes it.');
    seat.tabs.push(page);
    page.on('close', () => { seat.tabs = seat.tabs.filter((p) => p !== page); });
    page.on('dialog', async (d) => { seat.notes.push(`The page asked: "${d.message()}". Answered: ${seat.yes || d.type() === 'alert' ? 'OK' : 'Cancel (add --ok to agree)'}.`); try { if (seat.yes || d.type() === 'alert') await d.accept(); else await d.dismiss(); } catch { /* page gone */ } });
    page.on('pageerror', (e) => seat.notes.push(`Error on the page: ${String(e.message).slice(0, 300)}`));
    page.on('download', (d) => seat.notes.push(`A download started: ${d.suggestedFilename()}`));
    page.on('requestfailed', (r) => { try { const h = new URL(r.url()); if (/^(https?|wss?):$/.test(h.protocol) && !['localhost', '127.0.0.1', '[::1]'].includes(h.hostname)) seat.outside.add(h.hostname); } catch { /* data: */ } });
  });
  await ctx.newPage();
}
const now = (seat) => seat.tabs.at(-1);
await Promise.all(Object.values(seats).map((s) => now(s).goto(base, { waitUntil: 'load', timeout: 60_000 }).catch((e) => s.notes.push(`Opening the first page: ${String(e.message).split('\n')[0]}`))));

await takesMessages;

/** Waits until the page has stopped changing for a moment, at most 4 s: a page may be busy for ever. */
async function settle(page) {
  await page.waitForLoadState('load', { timeout: 10_000 }).catch(() => {});
  let before = ''; let same = 0;
  for (let i = 0; i < 16 && same < 2; i++) { await sleep(250); const t = await page.evaluate(() => `${location.href}${document.body?.innerHTML.length}`).catch(() => String(Math.random())); same = t === before ? same + 1 : 0; before = t; }
}
/** The screen as text, without the empty boxes around things. */
async function lines(page) {
  const text = await page.ariaSnapshot({ mode: 'ai', timeout: 20_000 });
  return text.split('\n').map((l) => l.replace(' [cursor=pointer]', '')).filter((l) => !/^\s*- (generic|list|listitem)( \[ref=\w+\])*:?$/.test(l));
}
const plain = (l) => l.trim().replace(/ \[(ref=\w+|active)\]/g, '');
/** After a step: only what appeared and what went away. `words`: only the places that contain them. */
async function look(seat, { changes = false, words = '' } = {}) {
  const page = now(seat); await settle(page);
  const all = await lines(page); const before = seat.seen; seat.seen = all;
  const head = [`${seat.name}: ${page.url()}  "${await page.title()}"`, ...seat.notes.splice(0)];
  if (seat.outside.size) { head.push(`Not loaded, because the copy has no internet: ${[...seat.outside].join(', ')}`); seat.outside.clear(); }
  if (appEnded !== null) head.push(`The start command has ended (${appEnded}).`);
  const cut = (list, max, how) => [...list.slice(0, max), ...(list.length > max ? [`… ${list.length - max} more lines${how}`] : [])];
  if (words) {
    const w = words.toLowerCase(); const keep = new Set(); all.forEach((l, i) => { if (l.toLowerCase().includes(w)) for (let k = i - 2; k <= i + 3; k++) keep.add(k); });
    return [...head, ...(keep.size ? cut(all.filter((_l, i) => keep.has(i)), 150, '') : [`"${words}" is not on the page.`])].join('\n');
  }
  const minus = (x, y) => { const left = new Map(); for (const l of y) left.set(plain(l), (left.get(plain(l)) ?? 0) + 1); return x.filter((l) => { const n = left.get(plain(l)) ?? 0; if (n) left.set(plain(l), n - 1); return !n; }); };
  if (changes && before) {
    const come = minus(all, before); const gone = minus(before, all);
    if (come.length < all.length * 0.7) return [...head, ...(come.length ? ['New on the page:', ...cut(come, 80, '')] : []), ...(gone.length ? ['Gone:', ...cut(gone.map(plain), 25, '')] : []), ...(come.length || gone.length ? [] : ['Nothing changed on the page.'])].join('\n');
  }
  return [...head, ...cut(all, changes ? 120 : 400, '. Use: look "some words", or picture')].join('\n');
}
/** On the screen for a person: not see-through, and not cut away by a closed section or a slider, which only a program can scroll. */
const visible = async (loc) => {
  const all = (await loc.all()).slice(0, 80);
  const on = await Promise.all(all.map(async (l) => await l.isVisible().catch(() => false) && await l.evaluate((e) => {
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    let { left, top, right, bottom } = e.getBoundingClientRect(); let from = getComputedStyle(e).position;
    for (let n = e.parentElement; n && n !== document.body && from !== 'fixed'; n = n.parentElement) {
      const cs = getComputedStyle(n); if (from === 'absolute' && cs.position === 'static') continue; // not held by this one
      const b = n.getBoundingClientRect();
      if (/hidden|clip/.test(cs.overflowX)) { left = Math.max(left, b.left); right = Math.min(right, b.right); }
      if (/hidden|clip/.test(cs.overflowY)) { top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); }
      if (/auto|scroll/.test(cs.overflowX)) { left = b.left; right = b.right; } if (/auto|scroll/.test(cs.overflowY)) { top = b.top; bottom = b.bottom; } // can be scrolled there
      if (right - left < 2 || bottom - top < 2) return false;
      from = cs.position;
    }
    return true;
  }).catch(() => false)));
  return all.filter((_l, i) => on[i]);
};
/** Can these words be READ there? A name meant only for screen readers doesn't help somebody who follows a step. 'part': only inside another word, as "Log" in "Catalog". */
const readable = (loc, words) => loc.evaluate((e, w) => {
  const n = (t) => (t ?? '').replace(/\s+/g, '').toLowerCase();
  const read = (x, gap = '') => { let t = ''; const walk = document.createTreeWalker(x, NodeFilter.SHOW_TEXT); for (let k = walk.nextNode(); k; k = walk.nextNode()) { const p = k.parentElement; const b = p.getBoundingClientRect(); if (b.width > 2 && b.height > 2 && p.checkVisibility({ opacityProperty: true, visibilityProperty: true })) t += getComputedStyle(p).textTransform === 'none' ? k.data : p.innerText.length === k.data.length ? p.innerText : k.data; t += gap; } return t; };
  const by = (e.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((i) => i && document.getElementById(i)).filter(Boolean);
  const named = [...(e.labels ?? []), ...by];
  const texts = [read(e), read(e, ' '), e.placeholder, /^(submit|button|reset)$/.test(e.type) ? e.value || { submit: 'Submit', reset: 'Reset' }[e.type] : '', ...named.map((x) => read(x)), ...named.map((x) => read(x, ' ')), ...(e.tagName === 'SELECT' ? [...e.options].map((o) => o.label) : [])];
  if (!texts.some((t) => n(t).includes(n(w)))) return false;
  const one = (t) => (t ?? '').replace(/\s+/g, ' ').trim().toLowerCase(); const sought = one(w); const letter = /[\p{L}\p{N}]/u;
  const whole = (t) => { for (let i = t.indexOf(sought); i >= 0; i = t.indexOf(sought, i + 1)) if (!(letter.test(sought[0]) && letter.test(t[i - 1] ?? '')) && !(letter.test(sought.at(-1)) && letter.test(t[i + sought.length] ?? ''))) return true; return false; };
  return texts.some((t) => whole(one(t))) || (texts.some((t) => one(t).includes(sought)) ? 'part' : true);
}, words).catch(() => false);
/** Finds what a person would mean by these words. Several places with the same words are an answer too: the step is then not clear. */
async function find(page, words, ways) {
  const ref = /^(?:ref=)?(e\d+|f\d+e\d+)$/.exec(words); if (ref) return page.locator(`aria-ref=${ref[1]}`);
  let unread = false;
  for (const until = Date.now() + 2500; ;) { // something may still be on its way in
    const frames = []; for (const f of page.frames()) if (f === page.mainFrame() || await f.frameElement().then((e) => e.isVisible()).catch(() => false)) frames.push(f);
    for (let k = 0; k < ways(page, words).length; k++) {
      const there = (await Promise.all(frames.map((f) => visible(ways(f, words)[k])))).flat(); const can = await Promise.all(there.map((h) => readable(h, words)));
      let hits = there.filter((_h, i) => can[i] === true); unread ||= can.includes(false);
      if (hits.length > 1) { const front = []; for (const h of hits) if (await h.evaluate((e) => !!e.closest('dialog:modal, [aria-modal="true"]')).catch(() => false)) front.push(h); if (front.length) hits = front; } // an open dialog covers the rest
      if (hits.length === 1) return hits[0];
      if (hits.length > 1) {
        const said = await Promise.all(hits.slice(0, 8).map((h) => h.evaluate((e) => { const near = e.closest('li,tr,section,article,form,nav,header,dialog,[role=dialog],aside'); const own = (e.getAttribute('aria-label') || e.innerText || e.title || '').replace(/\s+/g, ' ').trim().slice(0, 50); return `${e.tagName.toLowerCase()} "${own}" in "${(near?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 80)}"`; }).catch(() => '?')));
        throw new Error(`"${words}" is there ${hits.length} times, so a reader can't tell which one is meant:\n${said.map((s) => `  ${s}`).join('\n')}\nTake its [ref=…] from: look "${words}"`);
      }
    }
    if (Date.now() > until) break; await sleep(300);
  }
  if (unread) throw new Error(`The words "${words}" can't be read on the screen. Something has that name, but shows only a symbol or other words. In your message say how it looks and where it is. To press it here, take its [ref=…] from: look "${words}"`);
  throw new Error(`Nothing on the screen is called "${words}".`);
}
/** A field whose caption only stands next to it, as in the cell before: the one field in the smallest part of the page that holds both. */
async function fieldBeside(page, words) {
  const h = await page.evaluateHandle((w) => {
    const n = (t) => t.replace(/\s+/g, ' ').replace(/[\s:*]+$/, '').trim().toLowerCase(); const found = new Set();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let k = walk.nextNode(); k; k = walk.nextNode()) {
      if (n(k.data) !== n(w) || !k.parentElement.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      for (let p = k.parentElement, i = 0; p && p !== document.body && i < 4; p = p.parentElement, i++) { const f = [...p.querySelectorAll('input:not([type=hidden]), textarea, select')].filter((x) => x.checkVisibility()); if (f.length) { if (f.length === 1) found.add(f[0]); break; } }
    }
    return found.size === 1 ? [...found][0] : null;
  }, words).catch(() => null);
  return h?.asElement() ?? null;
}
/** Where a person would press: on the words, not in the middle of a wide row, where another button may appear. */
const onWords = (target, words) => target.evaluate((e, w) => {
  const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let first = null; let match = null;
  for (let n = walk.nextNode(); n && !match; n = walk.nextNode()) {
    if (!n.data.trim()) continue;
    const r = document.createRange(); r.selectNodeContents(n); const b = r.getClientRects()[0]; if (!b || b.width < 2 || b.height < 2) continue;
    first ??= b; if (n.data.toLowerCase().includes(w.toLowerCase())) match = b;
  }
  const b = match ?? first; const box = e.getBoundingClientRect(); if (!b || !box.width) return undefined;
  const x = b.left + b.width / 2 - box.left - e.clientLeft; const y = b.top + b.height / 2 - box.top - e.clientTop;
  return x > 0 && y > 0 && x < box.width && y < box.height ? { x, y } : undefined; // cut off or scrolled away: the middle, as before
}, words).catch(() => undefined);
const ROLES = ['button', 'link', 'tab', 'menuitem', 'checkbox', 'radio', 'switch', 'option', 'menuitemradio', 'menuitemcheckbox', 'combobox', 'textbox', 'treeitem'];
const anyRole = (p, name, exact) => ROLES.map((r) => p.getByRole(r, { name, exact })).reduce((a, b) => a.or(b));
const toClick = (p, w) => [anyRole(p, w, true), p.getByText(w, { exact: true }), anyRole(p, w, false), p.getByText(w), p.getByTitle(w), p.getByLabel(w), p.getByPlaceholder(w)];
const toFill = (p, w) => [p.getByLabel(w, { exact: true }), p.getByPlaceholder(w, { exact: true }), p.getByRole('textbox', { name: w }), p.getByLabel(w), p.getByPlaceholder(w)];
const short = (e) => String(e.message).replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => !/^\s*-\s+(waiting|locator|scrolling|done|attempting|retrying)/.test(l)).slice(0, 12).join('\n');

/** Two presses in a row, as with an impatient finger: at the same place, whatever is there by then. */
async function twice(page, t, position, limit) {
  await t.scrollIntoViewIfNeeded(limit); const b = await t.boundingBox(); if (!b) throw new Error('It is not on the screen.');
  const x = b.x + (position?.x ?? b.width / 2); const y = b.y + (position?.y ?? b.height / 2);
  const one = () => (page.context() === seats.phone.ctx ? page.touchscreen.tap(x, y) : page.mouse.click(x, y)); await one(); await sleep(120); await one();
}
/** With the wheel or the finger, over the middle of the page or over the words given. */
async function scroll(seat, page, [way = 'down', words]) {
  if (!['up', 'down'].includes(way)) throw new Error('Say: scroll up, or scroll down.');
  const { width, height } = page.viewportSize(); let x = width * (seat.name === 'pc' ? 0.6 : 0.5); let y = height * 0.45;
  if (words) { const b = await (await find(page, words, toClick)).boundingBox(); if (b) { x = b.x + Math.min(b.width / 2, 100); y = b.y + b.height / 2; } }
  if (seat.name === 'pc') { await page.mouse.move(x, y); for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, way === 'up' ? -120 : 120); await sleep(40); } return; }
  const cdp = await seat.ctx.newCDPSession(page); const far = Math.round(height * 0.5);
  await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(x), y: Math.round(y), yDistance: way === 'up' ? far : -far, gestureSourceType: 'touch', speed: 1600 }); await cdp.detach();
}

async function act(q) {
  if (q.do === 'log') return tail(q.lines ?? 60);
  if (q.do === 'run') return await new Promise((resolve) => {
    const c = spawn('/bin/sh', ['-c', q.words[0]], { cwd: cfg.project, stdio: ['ignore', 'pipe', 'pipe'], detached: true }); let text = '';
    const add = (b) => { if (text.length < 100_000) text += b; }; c.stdout.on('data', add); c.stderr.on('data', add);
    const t = setTimeout(() => { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } }, 120_000);
    c.on('exit', (code, sig) => { clearTimeout(t); setTimeout(() => resolve(`${text.trimEnd()}\n[ended: ${sig ? `${sig}, stopped after 120 seconds` : code}]`), 100); });
  });
  const seat = seats[q.seat]; const page = now(seat); seat.yes = !!q.ok; const limit = { timeout: 8000 };
  if (!page) { throw new Error(`The ${q.seat} browser has no open tab.`); }
  if (seat.locked && !['unlock', 'lock'].includes(q.do)) throw new Error(`The ${q.seat} is locked. First: ${q.seat} unlock`);
  if (['click', 'type', 'press'].includes(q.do) && !seat.seen) seat.seen = await lines(page).catch(() => null);
  switch (q.do) {
    case 'look': return look(seat, { words: (q.words ?? []).join(' ') });
    case 'open': {
      const url = new URL(q.words[0] ?? '/', page.url().startsWith('http') ? page.url() : base);
      if (['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) === false) throw new Error(`${url.hostname} is outside. Only the project's own pages open in the copy, for example "open /".`);
      await page.goto(url.href, { waitUntil: 'load', timeout: 60_000 }); break;
    }
    case 'click': { const t = await find(page, q.words[0], toClick); const position = await onWords(t, q.words[0]); if (q.twice) { await twice(page, t, position, limit); break; } if (q.seat === 'phone') await t.tap({ ...limit, position }); else await t.click({ ...limit, position, button: q.right ? 'right' : 'left' }); break; }
    case 'type': {
      const t = await find(page, q.words[0], toFill).catch(async (e) => { const beside = /^Nothing on/.test(e.message) && await fieldBeside(page, q.words[0]); if (beside) return beside; throw e; });
      const how = await t.evaluate((e) => (e.tagName === 'SELECT' ? 'choose' : e.isContentEditable || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && /^(text|search|email|url|tel|password|number)$/.test(e.type)) ? 'keys' : 'set'));
      if (how === 'choose') await t.selectOption({ label: q.words[1] }, limit); else if (how === 'set') await t.fill(q.words[1], limit);
      else { await t.fill('', limit); const time = { timeout: 8000 + 50 * q.words[1].length }; await (t.pressSequentially ? t.pressSequentially(q.words[1], time) : t.type(q.words[1], time)); } // key by key, as many fields react to keys
      break;
    }
    case 'press': await page.keyboard.press(q.words[0]); break;
    case 'back': if (seat.tabs.length > 1 && !(await page.evaluate(() => window.navigation.canGoBack).catch(() => true))) await page.close(); else await page.goBack({ timeout: 20_000 }); break;
    case 'lock': case 'unlock': await lock(seat, q.do === 'lock'); if (q.do === 'lock') return `The ${q.seat} is locked. Go on with: ${q.seat} unlock`; break;
    case 'offline': case 'online': await connection(seat, q.do === 'online'); break;
    case 'scroll': await scroll(seat, page, q.words ?? []); break;
    case 'reload': await page.reload({ timeout: 60_000 }); break;
    case 'picture': { await settle(page); const f = `${seat.name}-${String(++pictures).padStart(3, '0')}.png`; await page.screenshot({ path: path.join(RUN, f), animations: 'disabled', timeout: 30_000 }); return { picture: f }; }
    default: throw new Error(`Unknown step "${q.do}".`);
  }
  return look(seat, { changes: true });
}
let pictures = 0; let used = Date.now(); let busy = 0; let line = Promise.resolve();
net.createServer((s) => {
  let text = ''; s.on('error', () => {});
  s.on('data', (b) => {
    text += b; if (!text.endsWith('\n')) return;
    line = line.then(async () => {
      busy++; let r;
      try { r = { ok: true, said: await act(JSON.parse(text)) }; } catch (e) { r = { ok: false, said: short(e) }; }
      busy--; used = Date.now(); s.end(`${JSON.stringify(r)}\n`);
    });
  });
}).listen(path.join(RUN, 'ask'), () => tell({ ready: { port } }));
setInterval(() => { if (!busy && Date.now() - used > cfg.idleMs) quit({ ended: 'not used' }); }, 1000);
browser.on('disconnected', () => quit({ ended: 'the browser stopped' }));
