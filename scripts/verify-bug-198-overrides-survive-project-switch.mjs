/**
 * BUG-198 — picking another project in the sidebar silently wiped the open
 * session's saved per-session overrides.
 *
 * Root cause: `selectProject()` cleared the in-memory override bag
 * (`state.overrides`) on every sidebar project change, while the session open in
 * the dock (session A) stayed A. The one writer, `persistOverrides()`, then
 * re-derived its storage key from `state.current` (still A) and wrote the now
 * empty bag over A's `cs-overrides` entry — erasing A's permissionMode (and every
 * other armed field) the next time anything persisted from the foreign view.
 *
 * The invariant graded here: a session's persisted overrides change ONLY through
 * an explicit user edit to that session. Navigation, project switches and
 * repaints never write them.
 *
 * USER-OBSERVABLE, REAL page: a REAL server on a free port (isolated data +
 * transcript stores — never the user's), a REAL headless Brave, a REAL on-disk
 * Claude transcript for session A, real clicks on the real sidebar header and the
 * real composer buttons, and a REAL page reload through the hash router.
 *
 * Busy-state (SYNTHETIC — shaped like the user's real store, which BUG-196 round 3
 * measured at 64 entries): `cs-overrides` is seeded with 62 other sessions' entries
 * (mixed fields) plus an entry for a session in project B; every one of them must
 * come out byte-identical.
 *
 *   FIXED (served tree): set plan mode on A by a real click → click project B's
 *     header → a bare persist from that view → a real explicit edit from that view
 *     (effort, via the real model popover) → reload A's URL → plan still pressed in
 *     the UI and `permissionMode:"plan"` still in localStorage, next to A's other
 *     fields and the explicit edit.
 *   CONTROL: an explicit edit on A (plan toggled OFF by a real click) DOES persist.
 *   MUST-FAIL (synthesized, anchored to fixed text, not a moving revision): the
 *     served app.js is rewritten in flight to the pre-fix shape — the clear put
 *     back into selectProject and the persist key re-derived from state.current —
 *     and the SAME scenario must report A's permissionMode lost. If the rewrite
 *     anchors are not found, the suite FAILS loudly (no vacuous pass).
 *
 *   ROUND 2 (owner is a TAGGED value — session | pending-token | none): the owner
 *     transitions (N, S1, S2, D, R, W, F — see ownerTransitions) drive the REAL
 *     composer send over the page's own WebSocket and answer the held `start` on
 *     that socket, so the ordering is forced deterministically. S1 is the round-1
 *     verifier's break verbatim. MUST-FAIL round 1: the same transitions on a
 *     synthesized ROUND-1 client (nullable owner, anchored to the round-2 text)
 *     must go red on S1, S2 and W.
 *
 *   ROUND 5 (migration is a one-shot COMMIT): the legacy `cs-overrides` blob is
 *     migrated at load, idempotently (only ABSENT per-field keys are written), then
 *     moved to an inert `cs-overrides.bak-<iso>` key — the commit point. Until then a
 *     blob-held session is served read-only (edits refused visibly). r5Breaks sweeps
 *     the round-4 verifier's four breaks at every step (quota at each write index,
 *     transient and persistent; a kill after each write; two tabs, one failing at each
 *     write). MUST-FAIL: the synthesized ROUND-4 migration goes red in all four.
 *
 * Flags: `--prefix-only` runs just the synthesized pre-fix scenario (exit 1 = it
 * reproduced the bug, as it must). `--r5-only` runs just the round-5 sweeps on the
 * served app.js (`B198_R5_BODY=<file>` serves a pinned copy instead).
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { isolatedServerEnv } from './lib/station-boot.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ENTRY = path.join(ROOT, 'src', 'server', 'index.ts');
// BUG-198 round 5 — B198_APP_JS=<file>: grade a candidate app.js (served to every page whose own
// route does not override it, and the base every synthesis rewrites) instead of public/app.js.
const APP_JS = process.env.B198_APP_JS ? path.resolve(process.env.B198_APP_JS) : path.join(ROOT, 'public', 'app.js');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-bug198-data-'));
const STORE = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-bug198-store-'));
const PROJ_A = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-bug198-a-'));
const PROJ_B = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-bug198-b-'));
const TAG = Date.now().toString(36);
const NAME_A = `bug198a${TAG}`;
const NAME_B = `bug198b${TAG}`;
const encodeCwd = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
const PREFIX_ONLY = process.argv.includes('--prefix-only');
const R5_ONLY = process.argv.includes('--r5-only'); // BUG-198 round 5 — run only the four round-4 break sweeps on the served app.js

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, observed) {
  const line = typeof observed === 'string' ? observed : JSON.stringify(observed);
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}\n        observed: ${line}`);
  ok ? pass++ : (fail++, failures.push(name));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function freePort() {
  const net = await import('node:net');
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}

/*
 * The synthesized pre-fix client: the SAME served file with the BUG-198 hunks
 * reverted by exact-text rewrites. Every anchor must match exactly once, or the
 * variant is not the pre-fix code and the proof would be vacuous — so it throws.
 */
function synthesizePrefix(src) {
  const rewrites = [
    // 1. selectProject cleared the whole bag on any project change. BUG-198 round 5 — BUG-310 r15
    // routed the in-place `state.current.projectId = id` through setCurrentView; either form is the anchor.
    [['    setCurrentView({ ...state.current, projectId: id });\n', '    state.current.projectId = id;\n'],
      (from) => `${from}    for (const k of Object.keys(state.overrides)) delete state.overrides[k];\n`],
    // 2. persistOverrides keyed its write off the VIEW (state.current), not the bag's owner.
    ['  const k = overridesOwner.kind === \'session\' ? overridesOwner.key : null; // BUG-198 round 2 — only a born session\'s bag is written\n',
      '  const k = state.current.sessionId ? `${state.current.encodedDir ?? \'\'} ${state.current.sessionId}` : null;\n'],
  ];
  let out = src;
  for (let [from, to] of rewrites) {
    if (Array.isArray(from)) from = from.find((f) => out.split(f).length === 2) ?? from[0]; // BUG-198 round 5 — the first form present once
    if (typeof to === 'function') to = to(from);
    const n = out.split(from).length - 1;
    if (n !== 1) throw new Error(`synthesized pre-fix: anchor matched ${n}× (need exactly 1): ${JSON.stringify(from)}`);
    out = out.replace(from, to);
  }
  return out;
}

/*
 * BUG-198 round 2 — the synthesized ROUND-1 client: the same served file with the
 * round-2 owner model collapsed back to round 1's nullable owner. Round 1's
 * `overridesOwner == null` meant "pending OR no session", adopted by ANY
 * session-init; that is exactly `kind !== 'session'` here, with no token/socket
 * binding. The frozen-bar fork did not re-own the bag, and a send did not stamp
 * one. Anchored to the round-2 text (not a moving revision); every anchor must
 * match exactly once or this throws, so the proof cannot pass vacuously.
 */
function synthesizeRound1(src) {
  const rewrites = [
    [`  const st = ovrStart;
  // A frame that did not arrive over the start's own socket (stray, injected, a
  // different socket) neither adopts nor consumes the binding.
  if (!st || !fromWs || st.ws !== fromWs) return;
  ovrStart = null;
  if (overridesOwner.kind === 'pending' && st.token === overridesOwner.token && sessionId) {
    overridesOwner = ovrSession(ovrKeyOf(encodedDir, sessionId));
  }
`, `  if (overridesOwner.kind !== 'session') overridesOwner = ovrSession(ovrKeyOf(encodedDir, sessionId));
`],
    // BUG-198 round 5 — anchor repaired: BUG-312 put a comment block between these
    // three lines and \`state.forkFrom = sid;\`, so the anchor is now the three lines
    // alone (they occur once: armFork's copy reads \`src.id === target.id ? …\`).
    [`  const keepArmed = { ...state.overrides };
  resetOverrides(ovrPending());
  Object.assign(state.overrides, keepArmed);
`, ''],
    [`  stampPendingStart(state.ws, !resumeSessionId || !!fork);
`, ''],
  ];
  let out = src;
  for (const [from, to] of rewrites) {
    const n = out.split(from).length - 1;
    if (n !== 1) throw new Error(`synthesized round-1: anchor matched ${n}× (need exactly 1): ${JSON.stringify(from.slice(0, 80))}`);
    out = out.replace(from, to);
  }
  return out;
}

/*
 * BUG-198 round 3 — non-vacuity for the new-socket cases (X1, X2, X4): a client
 * whose adoption stays bound to the FIRST socket a pending bag was sent over (the
 * binding is never re-stamped by a retry) must refuse those legitimate
 * adoptions. Anchored to the round-2 text; must match exactly once or it throws.
 */
function synthesizeFirstSocketOnly(src) {
  const from = '  ovrStart = { token: overridesOwner.token, ws };\n';
  const n = src.split(from).length - 1;
  if (n !== 1) throw new Error(`synthesized first-socket-only: anchor matched ${n}× (need exactly 1)`);
  return src.replace(from, '  if (!ovrStart) ovrStart = { token: overridesOwner.token, ws };\n');
}

let server = null, browser = null;

/*
 * BUG-198 round 4 — the overrides store is one localStorage key per (session,
 * field): `cs-ovr:<encodedDir> <sessionId>:<field>`. Read back in the page as
 * {"<dir> <id>": {field: value}}, entries and fields SORTED so two equal stores
 * stringify equal whatever order the browser iterates keys in. `useBlob` reads
 * the legacy `cs-overrides` blob instead (the synthesized round-3 / old-code tab).
 */
function ovrReadAllInPage(useBlob) {
  if (useBlob) { try { return JSON.parse(localStorage.getItem('cs-overrides') ?? '{}'); } catch { return 'UNPARSEABLE'; } }
  const all = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith('cs-ovr:')) continue;
    const rest = k.slice('cs-ovr:'.length);
    const j = rest.lastIndexOf(':');
    try { (all[rest.slice(0, j)] ??= {})[rest.slice(j + 1)] = JSON.parse(localStorage.getItem(k)); } catch { return 'UNPARSEABLE'; }
  }
  const out = {};
  for (const key of Object.keys(all).sort()) out[key] = Object.fromEntries(Object.entries(all[key]).sort(([a], [b]) => (a < b ? -1 : 1)));
  return out;
}
const canon = (e) => (e && typeof e === 'object' ? JSON.stringify(Object.fromEntries(Object.entries(e).sort(([a], [b]) => (a < b ? -1 : 1)))) : JSON.stringify(e ?? null)); // BUG-198 round 4

/*
 * BUG-198 round 4 — a REAL pick in the model popover (#modelBtn → a #modelOpts /
 * #effortOpts row). Since BUG-313 a BORN session's permissionMode is a server-owned
 * record (setPermissionMode POSTs it; nothing is written to overrides), so the
 * edits on a born session here are the fields that are still per-session
 * overrides: model and effort. `name` is matched against the row's label.
 */
async function popPick(page, field, name) {
  await page.click('#modelBtn');
  await page.waitForSelector('#modelPop.open', { timeout: 5000 });
  const ok = await page.evaluate(([host, src]) => {
    const re = new RegExp(src, 'i');
    const o = [...document.querySelectorAll(`#${host} .opt`)].find((x) => re.test((x.querySelector('.n')?.textContent || '').trim()));
    if (!o) return [...document.querySelectorAll(`#${host} .opt .n`)].map((n) => n.textContent);
    o.click();
    return true;
  }, [field === 'model' ? 'modelOpts' : 'effortOpts', name]);
  await page.keyboard.press('Escape');
  await sleep(200);
  return ok;
}
/** BUG-198 round 4 — which model row the real popover marks as current (aria-pressed). */
async function popCurrent(page) {
  await page.click('#modelBtn');
  await page.waitForSelector('#modelPop.open', { timeout: 5000 });
  const cur = await page.evaluate(() => [...document.querySelectorAll('#modelOpts .opt')].find((o) => o.getAttribute('aria-pressed') === 'true')?.querySelector('.n')?.textContent?.trim() ?? null);
  await page.keyboard.press('Escape');
  await sleep(150);
  return cur;
}

async function scenario(BASE, ids, { prefix }) {
  const { P_A, P_B, encA, SID_A, SID_B, encB } = ids;
  const KEY_A = `${encA} ${SID_A}`;
  const label = prefix ? 'PRE-FIX (synthesized)' : 'FIXED';
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => process.stderr.write(`  [pageerror] ${e.message}\n`));
  if (prefix) {
    const patched = synthesizePrefix(fs.readFileSync(APP_JS, 'utf8'));
    await page.route(/\/app\.js(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: patched }));
  }

  // Busy-state seed (SYNTHETIC, realistic shape): 62 other sessions' entries with
  // mixed fields, an entry for a session in B, and A's own entry with model+effort.
  const seed = {};
  const modes = ['bypassPermissions', 'plan', 'acceptEdits'];
  for (let i = 0; i < 62; i++) { // BUG-198 round 4 — 62 + B + A = the user's measured 64 entries
    const e = {};
    if (i % 2 === 0) e.permissionMode = modes[i % 3];
    if (i % 3 === 0) e.model = i % 2 ? 'sonnet' : 'opus';
    if (i % 5 === 0) e.effort = 'high';
    if (!Object.keys(e).length) e.permissionMode = 'bypassPermissions';
    seed[`-home-u-work-p${i % 7} ${randomUUID()}`] = e;
  }
  seed[`${encB} ${SID_B}`] = { permissionMode: 'bypassPermissions', model: 'sonnet' };
  seed[KEY_A] = { model: 'sonnet', effort: 'low' };
  const hashA = `#/project/${encodeURIComponent(P_A)}/session/${encodeURIComponent(SID_A)}?dir=${encodeURIComponent(encA)}`;
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  // BUG-198 round 4 — the busy store is seeded as the user's EXISTING `cs-overrides`
  // blob with no migration marker: the reload below runs the real one-time migration.
  await page.evaluate((s) => { localStorage.clear(); localStorage.setItem('cs-overrides', JSON.stringify(s)); }, seed);
  // Open A through the REAL router (a reload of A's own link).
  await page.goto(`${BASE}/${hashA}`, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction((id) => window.__station?.state?.current?.sessionId === id, SID_A, { timeout: 30000 });
  await page.waitForFunction(() => !!document.querySelector('#planBtn') && !document.querySelector('#planBtn').closest('[hidden]'), null, { timeout: 15000 });
  await sleep(500);

  const readA = async () => { const all = await page.evaluate(ovrReadAllInPage, false); return page.evaluate(([key, all]) => { // BUG-198 round 4 — per-field store
    return {
      saved: all && typeof all === 'object' ? (all[key] ?? null) : all,
      all,
      mem: { ...window.__station.state.overrides },
      planPressed: document.querySelector('#planBtn')?.getAttribute('aria-pressed'),
      cur: window.__station.state.current.sessionId,
      view: window.__station.state.current.projectId,
    };
  }, [KEY_A, all]); };

  const restored = await readA();
  check(`[${label}] precondition: A reopened with its seeded overrides restored`,
    restored.cur === SID_A && restored.mem.model === 'sonnet' && restored.mem.effort === 'low', restored.mem);

  // 1. Arm an override on A by a REAL pick (BUG-198 round 4: the model popover's
  // Opus row — since BUG-313 #planBtn on a born session posts a server record and
  // writes no override, which is why the round-3 plan-click rows went red).
  const picked1 = await popPick(page, 'model', '^opus');
  const armed = await readA();
  check(`[${label}] step 1: a real model-popover pick arms and persists model=opus for A (other fields kept)`,
    picked1 === true && armed.saved?.model === 'opus' && armed.saved?.effort === 'low',
    { picked1, saved: armed.saved });

  // 2. Click ANOTHER project's header in the real sidebar (a bare "look at" click).
  const clicked = await page.evaluate((nm) => {
    const head = [...document.querySelectorAll('#tree button.proj')]
      .find((n) => (n.querySelector('.nm')?.textContent || '').trim() === nm);
    if (!head) return false;
    head.click();
    return true;
  }, NAME_B);
  await sleep(300);
  const foreign = await readA();
  check(`[${label}] step 2: the sidebar header click moved the view to B while A stays the dock's session`,
    clicked && foreign.view === P_B && foreign.cur === SID_A, { clicked, view: foreign.view, dockSession: foreign.cur });
  check(`[${label}] step 2: A's in-memory overrides are NOT wiped by the project click`,
    foreign.mem.model === 'opus' && foreign.mem.effort === 'low', foreign.mem);

  // 3a. A persist from that view that is NOT an edit (a repaint / hand-off path
  // calling the one writer) must leave A's entry byte-identical.
  const beforeBare = JSON.stringify(foreign.saved);
  await page.evaluate(() => window.__station.persistOverrides());
  const bare = await readA();
  check(`[${label}] step 3a: a bare persist from the foreign view leaves A's saved entry byte-identical`,
    JSON.stringify(bare.saved) === beforeBare, { before: beforeBare, after: bare.saved });

  // 3b. An EXPLICIT edit from that view (the composer acts on the dock's session,
  // A): a real click on the model popover's effort option. The edit must land
  // under A WITH A's other fields, never as an empty-bag overwrite.
  await page.click('#modelBtn');
  await page.waitForSelector('#modelPop.open', { timeout: 5000 });
  const effortClicked = await page.evaluate(() => {
    const opt = [...document.querySelectorAll('#effortOpts .opt')]
      .find((o) => /^high$/i.test((o.querySelector('.n')?.textContent || '').trim()));
    if (!opt) return [...document.querySelectorAll('#effortOpts .opt .n')].map((n) => n.textContent);
    opt.click();
    return true;
  });
  await page.keyboard.press('Escape');
  await sleep(200);
  const edited = await readA();
  check(`[${label}] step 3b: an explicit effort edit from the foreign view persists under A, the armed model kept`,
    effortClicked === true && edited.saved?.effort === 'high' && edited.saved?.model === 'opus',
    { effortClicked, saved: edited.saved });

  // Nothing else in the busy store moved.
  const others = Object.keys(seed).filter((k) => k !== KEY_A);
  const drift = others.filter((k) => canon(edited.all?.[k]) !== canon(seed[k])); // BUG-198 round 4 — field order is not a value
  check(`[${label}] busy store: all ${others.length} other sessions' entries are byte-identical`,
    drift.length === 0 && Object.keys(edited.all ?? {}).length === Object.keys(seed).length, { drift: drift.length, entries: Object.keys(edited.all ?? {}).length });

  // 4. Reload A's own link (a REAL page reload through the router).
  await page.goto(`${BASE}/${hashA}`, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction((id) => window.__station?.state?.current?.sessionId === id, SID_A, { timeout: 30000 });
  await sleep(500);
  const back = await readA();
  // 5. The armed model intact in the UI AND in storage.
  const backRow = await popCurrent(page);
  check(`[${label}] step 5: after reload A's armed model is still the current row in the UI (#modelOpts aria-pressed)`,
    /^opus/i.test(backRow ?? ''), { currentRow: backRow });
  check(`[${label}] step 5: after reload A's stored entry still carries model:"opus"`,
    back.saved?.model === 'opus' && back.mem.model === 'opus' && back.saved?.effort === 'high', { saved: back.saved, mem: back.mem });

  // CONTROL: an explicit edit ON A still persists — BUG-198 round 4: the real
  // "Project default" row DROPS the model override, so this is also the
  // delete-after-migration case: the field's key must be GONE, and stay gone
  // after a reload although the untouched legacy blob still holds model:"sonnet".
  // BUG-198 round 5 — that blob now survives as the inert backup key (it is moved there at load).
  const pickedDefault = await popPick(page, 'model', '^project default');
  const ctl = await readA();
  const ctlKey = await page.evaluate((k) => localStorage.getItem(`cs-ovr:${k}:model`), KEY_A);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction((id) => window.__station?.state?.current?.sessionId === id, SID_A, { timeout: 30000 });
  await sleep(500);
  const ctl2 = await readA();
  const blobA = await page.evaluate((k) => { // BUG-198 round 5 — the blob, else its backup
    const srcs = [localStorage.getItem('cs-overrides'), ...Object.keys(localStorage).filter((x) => x.startsWith('cs-overrides.bak-')).map((x) => localStorage.getItem(x))].filter((x) => x != null);
    for (const t of srcs) { try { const e = JSON.parse(t)[k]; if (e) return e; } catch { return 'UNPARSEABLE'; } }
    return null;
  }, KEY_A);
  check(`[${label}] control: an explicit edit on A (model → Project default, a real pick) DELETES the field; effort kept; after reload it does not resurface from the legacy blob (kept as the backup)`,
    pickedDefault === true && ctlKey === null && ctl.saved && !('model' in ctl.saved) && ctl.saved.effort === 'high'
      && !('model' in (ctl2.saved ?? {})) && !('model' in ctl2.mem) && blobA?.model === 'sonnet',
    { pickedDefault, ctlKey, saved: ctl.saved, afterReload: ctl2.saved, memAfterReload: ctl2.mem, legacyBlobA: blobA });

  if (!prefix) await ownerTransitions(page, ids);
  await ctx.close();
}

/*
 * The owner mechanism's OTHER transitions. A bag that belongs to a not-yet-born
 * session must never persist under an existing session's key, must land under the
 * new id when ITS OWN session-init names it, and a bag that belongs to no session
 * (a dead link) or to an abandoned pending attempt must never be adopted by a late
 * session-init.
 *
 * BUG-198 round 2 — every session-init that is meant to adopt now arrives the way
 * the real one does: the REAL composer send (#go) emits a real `start` frame over
 * the page's own driving WebSocket, and the test answers it over THAT socket
 * (page.routeWebSocket: every frame passes through to the real server except
 * `start`, which is HELD so no engine spawns and the ordering is the test's to
 * force). A late/stale init is injected through the real dispatcher (onEvent),
 * exactly as the round-1 verifier's attack did.
 *   (N)  "+" → arm plan → real send → nothing written pre-init → init over the same
 *        socket → lands under the new id; A untouched.
 *   (S1) the round-1 BREAK, verbatim ordering: "+" (never sent) → dead link → arm
 *        plan → the abandoned "+" attempt's session-init arrives LATE → NOT
 *        attributed to that stale id (nor anywhere).
 *   (S2) pending→pending: "+" → arm → real send (start held) → "+" AGAIN → arm →
 *        the FIRST attempt's init arrives late → not adopted by the second bag;
 *        then the second attempt's own send+init lands its bag under its own id.
 *   (D)  a dead-link view is not a dead end: arm → real send → init over that
 *        socket → the bag the start carried lands under the new id.
 *   (R)  reattach / resume init naming the OPEN session's own id → A byte-identical;
 *        a stray init naming a foreign id while A is open → no entry for it.
 *   (W)  the frozen-bar fork (#forkBtn, via a real needs-fork refusal of A's
 *        resume): an edit while staged leaves A byte-identical; the fork's init
 *        lands the bag under the fork id; a LATER edit on the running fork writes
 *        under the fork id, never under A.
 *   (F)  fork staging via the REAL row menu (right-click A → Fork → pick project),
 *        same-project and cross-project: an edit while staged must not touch A's
 *        entry; the fork's send+init lands the staged bag under the fork id.
 */
async function ownerTransitions(page, ids, { tag = '' } = {}) {
  const { P_A, SID_A, encA } = ids;
  const KEY_A = `${encA} ${SID_A}`;
  const T = (s) => (tag ? `${s} [${tag}]` : s);
  const hashA = `#/project/${encodeURIComponent(P_A)}/session/${encodeURIComponent(SID_A)}?dir=${encodeURIComponent(encA)}`;
  const baseUrl = () => page.url().split('#')[0];
  const store = () => page.evaluate(ovrReadAllInPage, false); // BUG-198 round 4 — per-field store
  const savedA = async () => canon((await store())[KEY_A] ?? null);
  const entryFor = async (id) => {
    const all = await store();
    const k = Object.keys(all).find((x) => x.endsWith(` ${id}`));
    return k ? all[k] : null;
  };
  const initFrame = (sid) => ({ t: 'session-init', sessionId: sid, model: 'claude-sonnet-4-5', tools: [], permissionMode: 'default', slashCommands: [], lockedProvider: 'anthropic' });
  // A late / stray init through the REAL dispatcher (no socket of its own).
  const injectInit = (id) => page.evaluate((f) => window.__station.onEvent(f), initFrame(id));

  // The page's driving sockets, answered by the test.
  const socks = [];
  let needsForkFor = null; // a resume `start` for this id is refused with needs-fork (the real BUG-090 frame)
  await page.routeWebSocket(/\/ws(\?.*)?$/, (ws) => {
    const server = ws.connectToServer();
    const rec = { ws, starts: [], closed: false };
    socks.push(rec);
    ws.onMessage((m) => {
      let f = null;
      try { f = JSON.parse(String(m)); } catch { /* not ours */ }
      if (f?.type === 'start') {
        rec.starts.push(f);
        if (needsForkFor && f.resumeSessionId === needsForkFor && !f.fork) {
          ws.send(JSON.stringify({ t: 'error', fatal: true, message: 'needs fork', needsFork: { resumeSessionId: needsForkFor, resumeEncodedDir: encA, cause: 'path-changed' } }));
        }
        return; // HELD — the test decides when (and whether) this start is answered
      }
      // A live mode change on a session this test is answering: the server's real
      // ack contract ({t:'ack', of:'set-permission-mode', ok}) — finishPermMode persists on it.
      if (f?.type === 'set-permission-mode' && rec.starts.length) {
        ws.send(JSON.stringify({ t: 'ack', of: 'set-permission-mode', requestId: f.requestId, ok: true }));
        return;
      }
      server.send(m);
    });
    server.onMessage((m) => { if (!rec.closed) ws.send(m); });
    ws.onClose(() => { rec.closed = true; try { server.close(); } catch { /* gone */ } });
  });
  const openA = async () => {
    await page.goto(`${baseUrl()}${hashA}`, { waitUntil: 'domcontentloaded' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction((id) => window.__station?.state?.current?.sessionId === id, SID_A, { timeout: 30000 });
    await page.waitForFunction(() => !!document.querySelector('#planBtn') && !document.querySelector('#planBtn').closest('[hidden]'), null, { timeout: 15000 });
    await sleep(400);
  };
  const startsSeen = () => socks.reduce((n, s) => n + s.starts.length, 0);
  // A REAL composer send; resolves with the socket that carried the held start.
  const realSend = async (text) => {
    const n0 = startsSeen();
    await page.fill('#prompt', text);
    await page.click('#go');
    const t0 = Date.now();
    while (startsSeen() === n0 && Date.now() - t0 < 10000) await sleep(50);
    const rec = socks.find((s) => s.starts.length && s === socks.filter((x) => x.starts.length).at(-1));
    return startsSeen() > n0 ? { rec, frame: rec.starts.at(-1) } : { rec: null, frame: null };
  };
  const answerInit = async (rec, id) => { if (rec && !rec.closed) rec.ws.send(JSON.stringify(initFrame(id))); await sleep(250); };
  const plan = async () => { await page.click('#planBtn'); await sleep(150); };
  const newPlus = async () => { await page.evaluate((pid) => window.__station.startNew(pid), P_A); await sleep(200); };
  const deadLink = async () => {
    const dead = `#/project/${encodeURIComponent(P_A)}/session/${encodeURIComponent(randomUUID())}?dir=${encodeURIComponent(encA)}`;
    await page.evaluate((h) => { location.hash = h; }, dead);
    await page.waitForFunction(() => window.__station?.state?.current?.sessionId === null, null, { timeout: 10000 });
    await sleep(250);
  };

  await openA();
  const savedA0 = await savedA();

  // (N)
  {
    const storeN0 = await store();
    await newPlus();
    await plan();
    const { rec, frame } = await realSend('owner N — a brand new session');
    const NEW_ID = randomUUID();
    const preInit = await entryFor(NEW_ID);
    const addedPre = Object.keys(await store()).filter((k) => !(k in storeN0));
    await answerInit(rec, NEW_ID);
    const postInit = await entryFor(NEW_ID);
    check(T('owner (N): "+" → plan → real send: nothing persisted before init; its own session-init (same socket) lands it under the new id; A untouched'),
      !!frame && frame.overrides?.permissionMode === 'plan' && preInit === null && postInit?.permissionMode === 'plan'
        && addedPre.length === 0 && (await savedA()) === savedA0,
      { sentOverrides: frame?.overrides ?? null, preInit, keysAddedBeforeInit: addedPre, postInit, aUnchanged: (await savedA()) === savedA0 });
  }

  // (S1) — the round-1 break, exact ordering.
  {
    await openA();
    const storeBefore = await store();
    await newPlus(); // abandoned: never sent
    await deadLink();
    await plan();
    const mem = await page.evaluate(() => ({ ...window.__station.state.overrides }));
    const STALE = randomUUID();
    await injectInit(STALE);
    await sleep(250);
    const stale = await entryFor(STALE);
    const after = await store();
    const added = Object.keys(after).filter((k) => !(k in storeBefore));
    check(T('owner (S1): "+" abandoned → dead link → plan armed → the abandoned attempt\'s LATE session-init does NOT adopt the dead-link bag'),
      mem.permissionMode === 'plan' && stale === null && added.length === 0 && (await savedA()) === savedA0,
      { armedAtDeadLink: mem, staleEntry: stale, newKeys: added });
  }

  // (S2) — pending → pending: the first attempt's init must not claim the second bag.
  {
    await openA();
    await newPlus();
    await plan();
    const first = await realSend('owner S2 — first attempt, abandoned');
    await newPlus(); // a SECOND "+": the first attempt is abandoned (its socket closes)
    await plan();
    const mem2 = await page.evaluate(() => ({ ...window.__station.state.overrides }));
    const STALE = randomUUID();
    await answerInit(first.rec, STALE); // over the dead socket: the browser drops it (closed)
    await injectInit(STALE);            // …and the stray frame through the dispatcher anyway
    await sleep(200);
    const staleEntry = await entryFor(STALE);
    const second = await realSend('owner S2 — second attempt');
    const ID2 = randomUUID();
    await answerInit(second.rec, ID2);
    const e2 = await entryFor(ID2);
    check(T('owner (S2): a late init for the ABANDONED first "+" attempt is not adopted by the second pending bag; the second attempt\'s own init lands it under its own id'),
      !!first.frame && first.rec?.closed === true && staleEntry === null && !!second.frame
        && canon(e2) === canon(mem2) && (await savedA()) === savedA0,
      { firstSocketClosed: first.rec?.closed, staleEntry, secondBag: mem2, secondEntry: e2 });
  }

  // (D) — a send from a dead-link view births a session and keeps what it carried.
  {
    await openA();
    await deadLink();
    await plan();
    const { rec, frame } = await realSend('owner D — sent from a dead-link view');
    const ID = randomUUID();
    const pre = await entryFor(ID);
    await answerInit(rec, ID);
    const e = await entryFor(ID);
    check(T('owner (D): plan armed on a dead-link view + a real send → its own init lands the bag under the new id'),
      !!frame && frame.overrides?.permissionMode === 'plan' && pre === null && e?.permissionMode === 'plan' && (await savedA()) === savedA0,
      { sentOverrides: frame?.overrides ?? null, entry: e });
  }

  // (R) — reattach/resume init naming the open session, and a stray foreign one.
  {
    await openA();
    const before = await savedA();
    await injectInit(SID_A);
    const same = await savedA();
    const STRAY = randomUUID();
    await openA();
    await injectInit(STRAY);
    const stray = await entryFor(STRAY);
    check(T('owner (R): an init naming the open session\'s own id (reattach/resume) leaves A byte-identical; a stray foreign init writes no entry for that id'),
      same === before && stray === null && (await savedA()) === before, { before, afterSame: same, strayEntry: stray });
  }

  // (W) — the frozen-bar fork (#forkBtn) after a real needs-fork refusal of A's resume.
  {
    await openA();
    const before = await savedA();
    needsForkFor = SID_A;
    await realSend('owner W — resume that the server refuses with needs-fork');
    needsForkFor = null;
    await page.waitForFunction(() => window.__station.state.pendingFork != null, null, { timeout: 10000 }).catch(() => {});
    await sleep(200);
    const barShown = await page.evaluate(() => { const b = document.querySelector('#forkBtn'); return !!b && !b.closest('[hidden]'); });
    if (barShown) await page.click('#forkBtn');
    await sleep(200);
    // BUG-198 round 4 — an effort pick, not #planBtn: since BUG-313 a plan click with a
    // sid POSTs the mode to the server (no override), so it would test nothing here.
    const wPick1 = await popPick(page, 'effort', '^medium$'); // an explicit edit while the fork is staged — it is the fork's
    const aStaged = await savedA();
    const mem = await page.evaluate(() => ({ ...window.__station.state.overrides }));
    const { rec, frame } = await realSend('owner W — first message of the fork');
    const FORK = randomUUID();
    await answerInit(rec, FORK);
    const forkEntry = await entryFor(FORK);
    const wPick2 = await popPick(page, 'effort', '^max$'); // BUG-198 round 4 — a LATER edit on the now-running fork
    await sleep(250);
    const forkAfter = await entryFor(FORK);
    const aFinal = await savedA();
    check(T('owner (W): #forkBtn fork — a staged edit leaves A byte-identical, the fork\'s init lands the bag under the fork id, and a later edit on the fork writes under the fork id, never A'),
      wPick1 === true && wPick2 === true && mem.effort === 'medium' && forkAfter?.effort === 'max'
        && barShown && !!frame && frame.fork === true && aStaged === before && canon(forkEntry) === canon(mem)
        && canon(forkAfter) !== canon(forkEntry) && aFinal === before,
      { wPick1, wPick2, barShown, fork: frame?.fork, aBefore: before, aStaged, aFinal, staged: mem, forkEntry, forkAfterEdit: forkAfter });
  }

  // (F) — via the real row menu.
  for (const [label, targetName] of [['same-project', ids.NAME_A], ['cross-project', ids.NAME_B]]) {
    await openA();
    const before = await savedA();
    let opened;
    try {
      const row = page.locator('#tree').getByText('tidy the build scripts', { exact: false }).first();
      await row.waitFor({ state: 'visible', timeout: 10000 });
      await row.click({ button: 'right' });
      await sleep(150);
      opened = await page.evaluate(() => document.querySelector('#rowMenu')?.classList.contains('open') ? true : 'menu-not-open');
    } catch (e) {
      const tree = await page.evaluate(() => (document.querySelector('#tree')?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 400));
      opened = `no-row: ${e.message.split('\n')[0]} · tree=${tree}`;
    }
    const forkBtn = await page.evaluate(() => {
      const b = [...document.querySelectorAll('#rowMenu button')].find((x) => /fork/i.test(x.textContent || ''));
      if (!b) return false;
      b.click();
      return true;
    });
    await sleep(150);
    const picked = await page.evaluate((nm) => {
      const b = [...document.querySelectorAll('#rowMenu .prow')].find((x) => (x.querySelector('.nm')?.textContent || '').trim() === nm);
      if (!b) return false;
      b.click();
      return true;
    }, targetName);
    await page.waitForFunction(() => window.__station.state.forkFrom != null, null, { timeout: 10000 }).catch(() => {});
    await sleep(300);
    const staged = await page.evaluate(() => ({ forkFrom: window.__station.state.forkFrom, mem: { ...window.__station.state.overrides } }));
    await plan(); // an explicit edit while staged belongs to the fork-to-be
    const aAfterEdit = await savedA();
    const memAfterEdit = await page.evaluate(() => ({ ...window.__station.state.overrides }));
    const { rec, frame } = await realSend(`owner F ${label} — first message of the fork`);
    const FORK_ID = randomUUID();
    await answerInit(rec, FORK_ID);
    const forkEntry = await entryFor(FORK_ID);
    const expectMem = canon(memAfterEdit); // BUG-198 round 4 — field order is not a value
    check(T(`owner (F ${label}): real row-menu fork staged; an edit while staged leaves A's entry byte-identical; the fork's own send+init lands the staged bag under the fork id`),
      opened === true && forkBtn && picked && staged.forkFrom === SID_A && aAfterEdit === before && !!frame && frame.fork === true
        && canon(forkEntry ?? {}) === (Object.keys(memAfterEdit).length ? expectMem : '{}') && (await savedA()) === before,
      { opened, forkBtn, picked, forkFrom: staged.forkFrom, stagedMem: staged.mem, aBefore: before, aAfterEdit, fork: frame?.fork, forkEntry });
  }

  /*
   * BUG-198 round 3 — the four attacks the round-2 verifier could not build. Each
   * drives the REAL client paths (submit → startTurn, the BUG-029 refusal
   * rollback, the BUG-045 drain-wait self-retry, the real row menu) over real
   * sockets; only the server's answers are the test's.
   */
  const errFrame = (retryable) => (retryable
    ? { t: 'error', message: 'still finishing its previous turn after a server restart', retryable: true, drain: { backgroundTasks: 1, heldForMs: 1000 } }
    : { t: 'error', message: 'refused before ack (test)' });
  const refuse = async (rec, retryable) => { if (rec && !rec.closed) rec.ws.send(JSON.stringify(errFrame(retryable))); await sleep(300); };
  const waitStart = async (n0, ms) => { const t0 = Date.now(); while (startsSeen() === n0 && Date.now() - t0 < ms) await sleep(100); const rec = socks.filter((x) => x.starts.length).at(-1); return startsSeen() > n0 ? { rec, frame: rec.starts.at(-1) } : { rec: null, frame: null }; };

  // (X1) a refused start (BUG-029 rollback, non-retryable) retried by the user on a
  // NEW socket before any init: the stale socket's late init adopts nothing; the
  // retry's own init (new socket) lands the SAME armed bag under the new id.
  {
    await openA();
    await newPlus();
    await plan();
    const first = await realSend('owner X1 — refused, then retried');
    await refuse(first.rec, false);
    const firstClosed = first.rec?.closed === true || await page.evaluate(() => !window.__station.state.live);
    const STALE = randomUUID();
    await answerInit(first.rec, STALE); // over the torn-down socket
    const staleEntry = await entryFor(STALE);
    const mem = await page.evaluate(() => ({ ...window.__station.state.overrides }));
    const retry = await realSend('owner X1 — refused, then retried'); // the user's Enter again
    const ID = randomUUID();
    await answerInit(retry.rec, ID);
    const e = await entryFor(ID);
    check(T('owner (X1): a refused "+" start (BUG-029 rollback) retried on a NEW socket — the stale socket\'s init adopts nothing; the retry\'s own init lands the armed bag under the new id; A untouched'),
      !!first.frame && firstClosed && staleEntry === null && !!retry.frame && retry.rec !== first.rec && !retry.frame.resumeSessionId
        && e?.permissionMode === 'plan' && canon(e) === canon(mem) && (await savedA()) === savedA0,
      { firstClosed, staleEntry, retryResume: retry.frame?.resumeSessionId ?? null, sameSocket: retry.rec === first.rec, bag: mem, entry: e });
  }

  // (X2) a RETRYABLE refusal of a brand-new "+" start. BUG-198 round 4: the round-3
  // form waited for the BUG-045 drain-wait SELF-retry, which the client no longer has
  // (queueRetryableRefusal: a "+" start has no id for the server outbox, so its text
  // goes back to the composer — `queued 0, retried false` measured on BOTH the round-3
  // and round-4 code). The live path is now: text handed back, the user presses Enter
  // again on a NEW socket; that start's init lands the armed bag under the new id, and
  // the first socket's late init adopts nothing.
  {
    await openA();
    await newPlus();
    await plan();
    const first = await realSend('owner X2 — retryable refusal, resent by the user');
    await refuse(first.rec, true);
    const handedBack = await page.evaluate(() => document.querySelector('#prompt')?.value ?? '');
    const STALE = randomUUID();
    await answerInit(first.rec, STALE);
    const staleEntry = await entryFor(STALE);
    const mem = await page.evaluate(() => ({ ...window.__station.state.overrides }));
    const retry = await realSend('owner X2 — retryable refusal, resent by the user'); // the user's Enter again
    const ID = randomUUID();
    await answerInit(retry.rec, ID);
    const e = await entryFor(ID);
    check(T('owner (X2): a RETRYABLE refusal of a "+" start hands the text back; the user\'s resend goes on a new socket and its init lands the armed bag under the new id; the first socket\'s init adopts nothing; A untouched'),
      !!first.frame && /retryable refusal/.test(handedBack) && !!retry.frame && retry.rec !== first.rec && staleEntry === null
        && e?.permissionMode === 'plan' && canon(e) === canon(mem) && (await savedA()) === savedA0,
      { handedBack, retried: !!retry.frame, newSocket: retry.rec !== first.rec, staleEntry, bag: mem, entry: e });
  }

  // (X4) a legitimate reconnect: the "+" start's socket DROPS (server side) before
  // its init; the user's next Enter opens a new socket, and the init that arrives
  // there — for this genuinely pending session — must still adopt.
  {
    await openA();
    await newPlus();
    await plan();
    const first = await realSend('owner X4 — socket dropped before init');
    try { await first.rec?.ws.close(); } catch { /* gone */ }
    await sleep(300);
    const dropped = await page.evaluate(() => !window.__station.state.live);
    const mem = await page.evaluate(() => ({ ...window.__station.state.overrides }));
    const again = await realSend('owner X4 — socket dropped before init');
    const ID = randomUUID();
    await answerInit(again.rec, ID);
    const e = await entryFor(ID);
    check(T('owner (X4): a pending "+" whose socket dropped before init — the init arriving on the NEW socket still adopts the armed bag under the new id; A untouched'),
      !!first.frame && dropped && !!again.frame && again.rec !== first.rec && e?.permissionMode === 'plan'
        && canon(e) === canon(mem) && (await savedA()) === savedA0,
      { dropped, newSocket: again.rec !== first.rec, bag: mem, entry: e });
  }

  // (X3) a fork of a fork: F1 (a real row-menu fork of A, born by its own init,
  // then on disk like any session) is itself forked. An edit while F2 is staged
  // leaves BOTH A and F1 byte-identical; F2's init lands the staged bag under F2.
  {
    await openA();
    const f1 = await forkViaRowMenu('tidy the build scripts', ids.NAME_A);
    const s1 = await realSend('owner X3 — fork one');
    const F1 = randomUUID();
    await answerInit(s1.rec, F1);
    const f1Entry = await entryFor(F1);
    const f1Text = `fork one ${F1.slice(0, 8)} of the build scripts`; // unique per run: each run's F1 is its own row
    ids.writeTranscript(encA, PROJ_A, F1, f1Text);
    await page.evaluate((pid) => window.__station.loadSessions(pid), P_A);
    await sleep(400);
    const f1Before = JSON.stringify(await entryFor(F1));
    const f2 = await forkViaRowMenu(f1Text, ids.NAME_A);
    const staged = await page.evaluate(() => window.__station.state.forkFrom);
    const x3Pick = await popPick(page, 'effort', '^xhigh$'); // BUG-198 round 4 — an override edit (BUG-313: plan is a server fact once born)
    const f1Staged = JSON.stringify(await entryFor(F1));
    const mem = await page.evaluate(() => ({ ...window.__station.state.overrides }));
    const s2 = await realSend('owner X3 — fork of the fork');
    const F2 = randomUUID();
    await answerInit(s2.rec, F2);
    const f2Entry = await entryFor(F2);
    check(T('owner (X3): fork of a fork — F1 (a born fork) forked again via the real row menu; a staged edit leaves A and F1 byte-identical; F2\'s own init lands the staged bag under F2'),
      x3Pick === true && mem.effort === 'xhigh' && f1.ok && !!s1.frame && s1.frame.fork === true && f2.ok && staged === F1 && !!s2.frame && s2.frame.fork === true
        && s2.frame.resumeSessionId === F1 && f1Staged === f1Before && JSON.stringify(await entryFor(F1)) === f1Before
        && canon(f2Entry ?? {}) === canon(mem) && (await savedA()) === savedA0,
      { f1: f1.why, f1Entry, f2: f2.why, stagedFrom: staged === F1 ? 'F1' : staged, f1Before, f1Staged, bag: mem, f2Entry, f2ResumedFrom: s2.frame?.resumeSessionId === F1 ? 'F1' : s2.frame?.resumeSessionId });
  }

  async function forkViaRowMenu(rowText, targetName) {
    try {
      const row = page.locator('#tree').getByText(rowText, { exact: false }).first();
      await row.waitFor({ state: 'visible', timeout: 10000 });
      await row.click({ button: 'right' });
      await sleep(150);
    } catch (e) {
      const tree = await page.evaluate(() => (document.querySelector('#tree')?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 400)); // BUG-198 round 4 — diagnosable
      return { ok: false, why: `no-row "${rowText}": ${e.message.split('\n')[0]} · tree=${tree}` };
    }
    const fb = await page.evaluate(() => {
      const b = [...document.querySelectorAll('#rowMenu button')].find((x) => /fork/i.test(x.textContent || ''));
      if (!b) return false; b.click(); return true;
    });
    await sleep(150);
    const picked = await page.evaluate((nm) => {
      const b = [...document.querySelectorAll('#rowMenu .prow')].find((x) => (x.querySelector('.nm')?.textContent || '').trim() === nm);
      if (!b) return false; b.click(); return true;
    }, targetName);
    await page.waitForFunction(() => window.__station.state.forkFrom != null, null, { timeout: 10000 }).catch(() => {});
    await sleep(300);
    return { ok: fb && picked, why: { fb, picked } };
  }
}

/*
 * BUG-198 round 4 — a synthesized ROUND-3 STORAGE client (anchored to the round-4
 * text, so it cannot drift with a moving revision): overrides live again in the ONE
 * `cs-overrides` blob, read whole and written whole (the round-3 persist verbatim),
 * and the migration never runs. Used two ways: as the MUST-FAIL for the two-tab
 * cases, and as the "old-code tab" of migration case M4. (Provider heal/declare
 * paths keep the per-field code — not exercised by these cases.)
 */
function synthesizeRound3Storage(src) {
  const rewrites = [
    ['function ovrMigrate() {\n  if (ovrCommitted) return true;\n', // BUG-198 round 5 — anchored to the round-5 text
      'function ovrMigrate() {\n  return true; // synthesized round-3 storage: no migration\n'],
    ['function ovrEntry(key) {\n  const out = {};\n',
      'function ovrEntry(key) {\n  try { return { ...((JSON.parse(localStorage.getItem(OVR_KEY) ?? \'{}\') ?? {})[key] ?? {}) }; } catch { return {}; }\n  const out = {};\n'],
    [`  if (!changed.length) return; // BUG-198 round 5 — nothing this tab changed: nothing to write (or to refuse)
  if (ovrLegacyEntry(k)) { // BUG-198 round 5 — retries the commit first
    say('Session settings not saved: browser storage is full (this change applies until you reload)', true);
    return;
  }
  for (const f of changed) ovrWriteField(k, f, keep[f]);
  ovrBase = keep;
`, `  let all = {};
  try { all = JSON.parse(localStorage.getItem(OVR_KEY) ?? '{}') ?? {}; } catch { all = {}; }
  if (Object.keys(keep).length) all[k] = keep;
  else delete all[k];
  try { localStorage.setItem(OVR_KEY, JSON.stringify(all)); } catch { /* volatile is fine */ }
  ovrBase = keep;
`],
  ];
  let out = src;
  for (const [from, to] of rewrites) {
    const n = out.split(from).length - 1;
    if (n !== 1) throw new Error(`synthesized round-3 storage: anchor matched ${n}× (need exactly 1): ${JSON.stringify(from.slice(0, 80))}`);
    out = out.replace(from, to);
  }
  return out;
}

/*
 * BUG-198 round 4 — TWO TABS of the SAME session (and of different sessions) in
 * ONE browser context (one localStorage, one origin — the user's two-tab shape).
 * Edits are REAL model-popover picks: tab 1 on A picks an Opus model (seed sonnet);
 * tab 2 picks effort=high. Graded on what is STORED after both settle: both edits
 * must survive.
 *   DIFF-FORCED  tab 2 on B; tab 2's main thread is held busy while tab 1 picks,
 *                then tab 2's pick runs in that same task (cross-tab propagation
 *                window forced).
 *   SAME-FORCED  the same, both tabs on A.
 *   SAME-STALE   both on A; tab 1 picks; 300 ms later tab 2 picks effort (tab 2's
 *                in-memory bag never saw tab 1's model — the realistic writer).
 *   SAME-INIT    both on A; tab 1 picks; 300 ms later tab 2 receives a
 *                session-init for A (the dispatcher's persist on reattach/resume).
 */
async function twoTabs(BASE, ids, { variant, n }) {
  const { P_A, P_B, encA, encB, SID_A, SID_B } = ids;
  const KA = `${encA} ${SID_A}`, KB = `${encB} ${SID_B}`;
  const ctx = await browser.newContext();
  if (variant === 'round3') {
    const body = synthesizeRound3Storage(fs.readFileSync(APP_JS, 'utf8'));
    await ctx.route(/\/app\.js(\?.*)?$/, (rt) => rt.fulfill({ status: 200, contentType: 'text/javascript', body }));
  }
  const p1 = await ctx.newPage(), p2 = await ctx.newPage();
  for (const p of [p1, p2]) p.on('pageerror', (e) => process.stderr.write(`  [pageerror 2tab] ${e.message}\n`));
  const hash = (P, sid, enc) => `#/project/${encodeURIComponent(P)}/session/${encodeURIComponent(sid)}?dir=${encodeURIComponent(enc)}`;
  const open = async (pg, sid) => {
    await pg.goto(`${BASE}/${sid === SID_A ? hash(P_A, SID_A, encA) : hash(P_B, SID_B, encB)}`, { waitUntil: 'domcontentloaded' });
    await pg.reload({ waitUntil: 'domcontentloaded' });
    await pg.waitForFunction((id) => window.__station?.state?.current?.sessionId === id, sid, { timeout: 30000 });
    await pg.waitForFunction(() => !!document.querySelector('#modelBtn') && !document.querySelector('#modelBtn').closest('[hidden]'), null, { timeout: 15000 });
    await sleep(300);
  };
  const openPop = async (pg) => { await pg.click('#modelBtn'); await pg.waitForSelector('#modelPop.open', { timeout: 5000 }); };
  const pickSrc = (host, re) => `(() => { const o = [...document.querySelectorAll('#${host} .opt')].find((x) => ${re}.test((x.querySelector('.n')?.textContent || '').trim())); if (!o) return false; o.click(); return true; })()`;
  const MODEL = pickSrc('modelOpts', '/^opus/i'), EFFORT = pickSrc('effortOpts', '/^high$/i');
  const held = (pg) => pg.evaluate((src) => { const t = Date.now(); while (Date.now() - t < 250) { /* hold the main thread */ } return eval(src); }, EFFORT);
  const cases = {
    'DIFF-FORCED': { sid2: SID_B, run: async () => { await openPop(p2); await openPop(p1); const h = held(p2); await sleep(60); const a = await p1.evaluate((s) => eval(s), MODEL); return a === true && (await h) === true; } },
    'SAME-FORCED': { sid2: SID_A, run: async () => { await openPop(p2); await openPop(p1); const h = held(p2); await sleep(60); const a = await p1.evaluate((s) => eval(s), MODEL); return a === true && (await h) === true; } },
    'SAME-STALE': { sid2: SID_A, run: async () => { await openPop(p1); const a = await p1.evaluate((s) => eval(s), MODEL); await sleep(300); await openPop(p2); return a === true && (await p2.evaluate((s) => eval(s), EFFORT)) === true; } },
    'SAME-INIT': { sid2: SID_A, effortless: true, run: async () => {
      await openPop(p1); const a = await p1.evaluate((s) => eval(s), MODEL); await sleep(300);
      await p2.evaluate((id) => window.__station.onEvent({ t: 'session-init', sessionId: id, model: 'claude-sonnet-4-5', tools: [], permissionMode: 'default', slashCommands: [], lockedProvider: 'anthropic' }), SID_A);
      return a === true;
    } },
  };
  const out = {};
  for (const [name, c] of Object.entries(cases)) {
    let lost = 0, misses = 0; const samples = [];
    for (let i = 0; i < n; i++) {
      await p1.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await p1.evaluate(([a, b]) => { localStorage.clear(); localStorage.setItem('cs-overrides', JSON.stringify({ [a]: { model: 'sonnet', effort: 'low' }, [b]: { model: 'opus' } })); }, [KA, KB]);
      await open(p1, SID_A); await open(p2, c.sid2);
      const did = await c.run();
      await sleep(400);
      for (const pg of [p1, p2]) { try { await pg.keyboard.press('Escape'); } catch { /* none */ } }
      const all = await p1.evaluate(ovrReadAllInPage, variant === 'round3');
      const a = all?.[KA] ?? null, b = all?.[KB] ?? null;
      if (!did) { misses++; samples.push({ i, harnessMiss: true }); continue; }
      const modelKept = typeof a?.model === 'string' && a.model !== 'sonnet';
      const effortKept = c.effortless || (c.sid2 === SID_A ? a?.effort === 'high' : b?.effort === 'high');
      if (!(modelKept && effortKept)) { lost++; if (samples.length < 2) samples.push({ i, a, b }); }
    }
    out[name] = { lost, misses, n, samples };
  }
  await ctx.close();
  return out;
}

/*
 * BUG-198 round 4 — the one-time migration from the `cs-overrides` blob, on the
 * REAL page load (one context; each case starts from a cleared store).
 */
async function migrationCases(BASE, ids) {
  const { P_A, encA, SID_A } = ids;
  const KA = `${encA} ${SID_A}`;
  const hashA = `#/project/${encodeURIComponent(P_A)}/session/${encodeURIComponent(SID_A)}?dir=${encodeURIComponent(encA)}`;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => process.stderr.write(`  [pageerror mig] ${e.message}\n`));
  const raw = () => page.evaluate(() => ({ marker: localStorage.getItem('cs-overrides-migrated'), blob: localStorage.getItem('cs-overrides'), fieldKeys: Object.keys(localStorage).filter((k) => k.startsWith('cs-ovr:')).length, baks: Object.keys(localStorage).filter((k) => k.startsWith('cs-overrides.bak-')).sort().map((k) => localStorage.getItem(k)) })); // BUG-198 round 5 — + the backup keys
  const fresh = async (setup) => { await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' }); await page.evaluate(setup.fn, setup.arg); };
  const reload = async () => { await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => !!window.__station, null, { timeout: 30000 }); await sleep(300); };
  const openA = async () => {
    await page.goto(`${BASE}/${hashA}`, { waitUntil: 'domcontentloaded' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction((id) => window.__station?.state?.current?.sessionId === id, SID_A, { timeout: 30000 });
    await page.waitForFunction(() => !!document.querySelector('#modelBtn') && !document.querySelector('#modelBtn').closest('[hidden]'), null, { timeout: 15000 });
    await sleep(300);
  };
  // A realistic 64-entry blob: 3 fields per entry (so an interruption can land mid-entry).
  const blob = {};
  const modes = ['bypassPermissions', 'plan', 'acceptEdits'];
  for (let i = 0; i < 63; i++) blob[`-home-u-work-p${i % 7} ${randomUUID()}`] = { permissionMode: modes[i % 3], model: i % 2 ? 'sonnet' : 'opus', effort: ['low', 'high', 'max'][i % 3] };
  blob[KA] = { model: 'sonnet', effort: 'low', permissionMode: 'plan' };
  const blobText = JSON.stringify(blob);
  const seedBlob = { fn: (t) => { localStorage.clear(); localStorage.setItem('cs-overrides', t); }, arg: blobText };
  const same = (store) => Object.keys(blob).every((k) => canon(store?.[k]) === canon(blob[k])) && Object.keys(store ?? {}).length === Object.keys(blob).length;

  // M1 — a fresh store: the marker is written, nothing else is created.
  await fresh({ fn: () => localStorage.clear(), arg: null });
  await reload();
  const m1 = await raw();
  check('migration (M1): a FRESH store — nothing is created (no per-field key, no blob, no backup, no marker)', // BUG-198 round 5
    m1.marker === null && m1.fieldKeys === 0 && m1.blob === null && m1.baks.length === 0, m1);

  // M2 — the user's existing 64-entry blob: every entry migrated field-for-field,
  // the marker written, the blob left byte-identical as the backup.
  await fresh(seedBlob);
  await reload();
  const m2 = await raw();
  const m2store = await page.evaluate(ovrReadAllInPage, false);
  check('migration (M2): an existing 64-entry blob — all 64 entries migrated field-for-field; the blob is MOVED to exactly one backup key, byte-identical (the commit point), and no longer exists', // BUG-198 round 5
    same(m2store) && m2.blob === null && m2.baks.length === 1 && m2.baks[0] === blobText && m2.marker === null,
    { blob: m2.blob, baks: m2.baks.length, bakIdentical: m2.baks[0] === blobText, fieldKeys: m2.fieldKeys, entries: Object.keys(m2store).length });

  // M3 — interrupted part-way (setItem of a `cs-ovr:` key throws QuotaExceeded after
  // 7 writes: mid-entry, 3 fields each) before the marker; one entry already exists
  // under the new layout with a DIFFERENT value. Then a normal reload finishes it.
  const preKey = Object.keys(blob)[40];
  await page.addInitScript(() => {
    if (localStorage.getItem('b198-m3-arm') !== '1') return;
    Storage.prototype.removeItem.call(localStorage, 'b198-m3-arm');
    const orig = Storage.prototype.setItem;
    let left = 7;
    Storage.prototype.setItem = function (k, v) {
      if (String(k).startsWith('cs-ovr:') && left-- <= 0) throw new DOMException('quota (test)', 'QuotaExceededError');
      return orig.call(this, k, v);
    };
  });
  await fresh({ fn: ([t, pk]) => { localStorage.clear(); localStorage.setItem('cs-overrides', t); localStorage.setItem(`cs-ovr:${pk}:effort`, JSON.stringify('xhigh')); localStorage.setItem('b198-m3-arm', '1'); }, arg: [blobText, preKey] });
  await reload();
  const m3a = await raw();
  const m3aStore = await page.evaluate(ovrReadAllInPage, false);
  // BUG-198 round 5 — no undo: the fields written before the quota error stay, each equal to the blob's value.
  const m3aFields = Object.entries(m3aStore).flatMap(([k, e]) => Object.entries(e).map(([f, v]) => [k, f, v]));
  const partialExact = m3aFields.every(([k, f, v]) => (k === preKey && f === 'effort' ? v === 'xhigh' : JSON.stringify(v) === JSON.stringify(blob[k]?.[f])));
  await reload(); // the init script is disarmed now: a normal load
  const m3b = await raw();
  const m3bStore = await page.evaluate(ovrReadAllInPage, false);
  const restOk = Object.keys(blob).filter((k) => k !== preKey).every((k) => canon(m3bStore[k]) === canon(blob[k]));
  check('migration (M3): interrupted part-way — NOT committed (blob in place, no backup), the fields already written equal the blob\'s; the next load fills ABSENT fields only (a present field is never overwritten) and commits; the backup is byte-identical',
    m3a.blob === blobText && m3a.baks.length === 0 && m3aFields.length === 8 && partialExact
      && m3b.blob === null && m3b.baks.length === 1 && m3b.baks[0] === blobText && restOk
      && canon(m3bStore[preKey]) === canon({ ...blob[preKey], effort: 'xhigh' }),
    { firstLoad: { blobKept: m3a.blob === blobText, baks: m3a.baks.length, fields: m3aFields.length, exact: partialExact }, secondLoad: { blob: m3b.blob, baks: m3b.baks.length, restOk, pre: m3bStore[preKey] } });

  // M4 — an OLD-code tab (the synthesized round-3 storage client) in the same
  // context writes the blob AFTER the migration. Documented behaviour: new code
  // never reads the blob again, so that write is invisible to it; the per-field
  // keys and the marker are untouched and the migration does not re-run.
  await fresh(seedBlob);
  await openA(); // migrates
  const m4before = { ...(await raw()), store: await page.evaluate(ovrReadAllInPage, false) };
  const old = await ctx.newPage();
  const oldBody = synthesizeRound3Storage(fs.readFileSync(APP_JS, 'utf8'));
  await old.route(/\/app\.js(\?.*)?$/, (rt) => rt.fulfill({ status: 200, contentType: 'text/javascript', body: oldBody }));
  await old.goto(`${BASE}/${hashA}`, { waitUntil: 'domcontentloaded' });
  await old.waitForFunction((id) => window.__station?.state?.current?.sessionId === id, SID_A, { timeout: 30000 });
  await old.waitForFunction(() => !!document.querySelector('#modelBtn') && !document.querySelector('#modelBtn').closest('[hidden]'), null, { timeout: 15000 });
  await sleep(300);
  const oldPick = await popPick(old, 'effort', '^max$');
  await old.close();
  await openA(); // a new-code reload after the old tab's write
  const m4after = { ...(await raw()), store: await page.evaluate(ovrReadAllInPage, false), mem: await page.evaluate(() => ({ ...window.__station.state.overrides })) };
  // BUG-198 round 5 — the reappeared blob is never migrated (a backup exists = committed): it is moved to a second backup.
  const lateBak = m4after.baks.map((b) => { try { return JSON.parse(b); } catch { return null; } }).find((b) => b && b[KA]?.effort === 'max') ?? null;
  check('migration (M4): an OLD-code tab writing the blob after the commit — never migrated (documented: invisible to new code): the blob is moved to a second backup; per-field keys and A\'s restored bag unchanged',
    oldPick === true && m4before.blob === null && m4after.blob === null && m4after.baks.length === 2 && m4after.baks.includes(blobText) && !!lateBak
      && JSON.stringify(m4after.store) === JSON.stringify(m4before.store) && m4after.mem.effort === 'low',
    { oldPick, blobAfter: m4after.blob, baks: m4after.baks.length, lateBakA: lateBak?.[KA] ?? null, storeSame: JSON.stringify(m4after.store) === JSON.stringify(m4before.store), memA: m4after.mem });

  // M5 — a DELETE after migration really deletes: "Project default" on model and
  // effort removes those keys; a reload does not bring them back from the blob.
  const d1 = await popPick(page, 'model', '^project default');
  const d2 = await popPick(page, 'effort', '^project default');
  await openA();
  const m5 = { ...(await raw()), store: await page.evaluate(ovrReadAllInPage, false), mem: await page.evaluate(() => ({ ...window.__station.state.overrides })) };
  const blobA = JSON.parse(m5.baks.find((b) => b === blobText) ?? '{}')[KA]; // BUG-198 round 5 — the original survives as the backup
  check('migration (M5): deleting fields after migration — model and effort "Project default" remove their keys; after a reload they stay gone (not resurrected from the backup, which still holds them)',
    d1 === true && d2 === true && !('model' in (m5.store[KA] ?? {})) && !('effort' in (m5.store[KA] ?? {})) && !('model' in m5.mem) && !('effort' in m5.mem)
      && typeof blobA?.model === 'string' && typeof blobA?.effort === 'string',
    { d1, d2, storedA: m5.store[KA] ?? null, memA: m5.mem, blobA });
  await ctx.close();
}

/*
 * BUG-198 round 5 — the four round-4 verifier breaks, each swept over EVERY step
 * of the migration (a small realistic blob: 4 sessions × 3 fields, A second, so a
 * step lands before, inside and after A). All four come from one round-4 design
 * choice: the legacy blob stayed READABLE as a migration source after the
 * migration had begun, while edits were allowed, so an absent per-field key was
 * ambiguous (not migrated yet / deleted by the user / the write failed).
 *
 * Injection (an init script, per page load, armed by a `b198-inj` key the harness
 * writes; never counted itself): setItem calls on override keys (`cs-ovr…`,
 * `cs-overrides…`) are counted; `quotaFrom: k` throws QuotaExceeded from the k-th
 * onward; `after` arms the NEXT load ('all' = the store stays full); `snap`
 * records the override keys after every override mutation (setItem/removeItem) —
 * the exact on-disk state a SIGKILL after that mutation leaves; `stallAt: k`
 * stalls the main thread before the k-th write (so another tab can run), then
 * throws (the tab fails part-way).
 *
 *   QUOTA (transient | full) at every index k: load 1 throws from write k; the user
 *     deletes A's model AND effort ("Project default", real picks — A is left with zero keys); load 2 (no quota /
 *     still full). Invariant: load 1 shows A WHOLE (never a partial or empty bag);
 *     the delete either sticks after the reload, or was REFUSED with a visible
 *     error (never a silent delete that comes back).
 *   KILL at every mutation k: the store is set to the snapshot after k mutations of
 *     a clean migration (= SIGKILL there), then a normal load. Invariant: every
 *     session ends with exactly the blob's fields.
 *   TWO TABS, one failing at every step k: tab 1 stalls before write k, tab 2 loads
 *     and migrates meanwhile, tab 1 then fails. Invariant: a fresh load sees every
 *     session with exactly the blob's fields (never zero keys).
 */
function b198InjectInit() {
  let cfg = null;
  try { cfg = JSON.parse(localStorage.getItem('b198-inj') ?? 'null'); } catch { return; }
  if (!cfg || location.pathname !== '/') return;
  const origSet = Storage.prototype.setItem, origRemove = Storage.prototype.removeItem;
  origSet.call(localStorage, 'b198-inj', JSON.stringify(cfg.after === 'all' ? { quotaFrom: 0, after: 'all' } : null));
  const isOvr = (k) => String(k).startsWith('cs-ovr') || String(k).startsWith('cs-overrides');
  const snaps = [];
  window.__b198snaps = snaps;
  const snap = () => {
    const o = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && isOvr(k)) o[k] = localStorage.getItem(k); }
    snaps.push(o);
  };
  if (cfg.snap) snap();
  let n = 0;
  Storage.prototype.setItem = function (k, v) {
    if (this === localStorage && isOvr(k)) {
      const i = n++;
      if (cfg.stallAt != null && i === cfg.stallAt) {
        origSet.call(localStorage, 'b198-stalled', '1');
        const t = Date.now(); while (Date.now() - t < (cfg.stallMs ?? 1500)) { /* stalled: another tab runs */ }
        throw new DOMException('quota (test, after stall)', 'QuotaExceededError');
      }
      if (cfg.quotaFrom != null && i >= cfg.quotaFrom) throw new DOMException('quota (test)', 'QuotaExceededError');
      const r = origSet.call(this, k, v);
      if (cfg.snap) snap();
      return r;
    }
    return origSet.call(this, k, v);
  };
  Storage.prototype.removeItem = function (k) {
    const r = origRemove.call(this, k);
    if (this === localStorage && isOvr(k) && cfg.snap) snap();
    return r;
  };
}

/*
 * BUG-198 round 5 — the synthesized ROUND-4 MIGRATION client: the served file with
 * the round-5 commit-point migration (ovrMigrate / ovrLegacyEntry, anchored to the
 * round-5 text) replaced by round 4's migration VERBATIM (pinned below, copied from
 * the round-4 tree, sha256 8c0966c5… of public/app.js): per-session "present" check,
 * per-session undo in the catch, a marker written last, the blob left readable and
 * edits never blocked. The four round-5 sweeps must go red on it.
 */
const ROUND4_MIGRATION = `(function migrateOverridesBlob() {
  try {
    if (localStorage.getItem(OVR_MIGRATED) != null) return;
    let blob = {};
    try { blob = JSON.parse(localStorage.getItem(OVR_KEY) ?? '{}') ?? {}; } catch { blob = {}; }
    let sessions = 0;
    if (blob && typeof blob === 'object' && !Array.isArray(blob)) {
      for (const [key, entry] of Object.entries(blob)) {
        if (!key || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        if (Object.keys(ovrEntry(key)).length) continue; // present under the new layout: never overwritten
        const wrote = [];
        try {
          for (const [f, v] of Object.entries(entry)) {
            if (v === undefined) continue;
            localStorage.setItem(ovrFieldKey(key, f), JSON.stringify(v)); // throws on quota → no marker
            wrote.push(ovrFieldKey(key, f));
          }
        } catch (e) {
          // A session half-written would count as "present" on the retry and keep only
          // the fields that fit: undo THIS session's fields (removeItem never needs
          // quota) so the next load migrates it whole.
          for (const w of wrote) { try { localStorage.removeItem(w); } catch { /* best effort */ } }
          throw e;
        }
        sessions++;
      }
    }
    localStorage.setItem(OVR_MIGRATED, JSON.stringify({ at: new Date().toISOString(), sessions }));
  } catch { /* storage unavailable or full: no marker, so the next load retries (absent sessions only) */ }
})();
`;
function synthesizeRound4Migration(src) {
  const from = src.indexOf("const OVR_BAK = 'cs-overrides.bak-';");
  const endMark = 'ovrMigrate(); // BUG-198 round 5 — at load, before anything reads or edits overrides\n';
  const to = src.indexOf(endMark);
  if (from < 0 || to < 0 || src.split(endMark).length !== 2 || to < from) throw new Error(`synthesized round-4 migration: anchors not found exactly once (from ${from}, to ${to})`);
  return src.slice(0, from) + ROUND4_MIGRATION + 'const ovrLegacyEntry = () => null; // round 4: the blob is never served, edits never refused\n' + src.slice(to + endMark.length);
}

async function r5Breaks(BASE, ids, { label, body }) {
  const { P_A, encA, SID_A } = ids;
  const KA = `${encA} ${SID_A}`;
  const urlA = `${BASE}/#/project/${encodeURIComponent(P_A)}/session/${encodeURIComponent(SID_A)}?dir=${encodeURIComponent(encA)}`;
  const blob = {
    [`-home-u-work-p1 ${randomUUID()}`]: { permissionMode: 'bypassPermissions', model: 'opus', effort: 'high' },
    [KA]: { model: 'sonnet', effort: 'low' }, // both deletable by a real pick, so a delete can leave A with ZERO keys (the verifier's break 1)
    [`-home-u-work-p2 ${randomUUID()}`]: { permissionMode: 'acceptEdits', model: 'sonnet', effort: 'max' },
    [`-home-u-work-p3 ${randomUUID()}`]: { permissionMode: 'plan', model: 'haiku', effort: 'low' },
  };
  const blobText = JSON.stringify(blob);
  const WRITES = 12; // 11 fields + the one commit write (round 5: the backup; round 4: the marker)
  const ctx = await browser.newContext();
  await ctx.addInitScript(b198InjectInit);
  if (body) await ctx.route(/\/app\.js(\?.*)?$/, (rt) => rt.fulfill({ status: 200, contentType: 'text/javascript', body }));
  const newPage = async () => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => process.stderr.write(`  [pageerror r5 ${label}] ${e.message}\n`));
    return p;
  };
  const neutral = `${BASE}/api/health`;
  const seed = async (p, extra) => p.evaluate(([t, x]) => {
    localStorage.clear();
    localStorage.setItem('cs-overrides', t);
    if (x) localStorage.setItem('b198-inj', JSON.stringify(x));
  }, [blobText, extra ?? null]);
  const ready = async (p) => {
    await p.waitForFunction((id) => window.__station?.state?.current?.sessionId === id, SID_A, { timeout: 30000 });
    await p.waitForFunction(() => !!document.querySelector('#modelBtn') && !document.querySelector('#modelBtn').closest('[hidden]'), null, { timeout: 15000 });
    await sleep(300);
  };
  const mem = (p) => p.evaluate(() => ({ ...window.__station.state.overrides }));
  const stored = (p) => p.evaluate(ovrReadAllInPage, false);
  const wholeA = (m) => canon(m) === canon(blob[KA]);
  const allWhole = (st) => Object.keys(blob).every((k) => canon(st?.[k]) === canon(blob[k]));
  const out = { quotaTransient: [], quotaFull: [], kill: [], twoTab: [] };

  // QUOTA — transient and full, at every write index.
  for (const mode of ['transient', 'full']) {
    for (let k = 0; k <= WRITES; k++) {
      const p = await newPage();
      const warns = [];
      p.on('console', (m) => { if (m.type() === 'warning') warns.push(m.text()); });
      await p.goto(neutral);
      await seed(p, { quotaFrom: k, after: mode === 'full' ? 'all' : 'none' });
      await p.goto(urlA, { waitUntil: 'domcontentloaded' });
      await ready(p);
      const mem1 = await mem(p);
      const w0 = warns.length;
      const picked = (await popPick(p, 'model', '^project default')) === true && (await popPick(p, 'effort', '^project default')) === true;
      const refused = warns.slice(w0).some((t) => /not saved/i.test(t));
      await p.reload({ waitUntil: 'domcontentloaded' });
      await ready(p);
      const mem2 = await mem(p);
      const deleted = Object.keys(mem2).length === 0;
      const ok = picked && wholeA(mem1) && (deleted || (refused && wholeA(mem2)));
      out[mode === 'full' ? 'quotaFull' : 'quotaTransient'].push({ k, ok, mem1, refused, mem2 });
      await p.close();
    }
  }

  // KILL — record every mutation of one clean migration, then resume from each.
  {
    const p = await newPage();
    await p.goto(neutral);
    await seed(p, { snap: true });
    await p.goto(urlA, { waitUntil: 'domcontentloaded' });
    await ready(p);
    const snaps = await p.evaluate(() => window.__b198snaps);
    for (let k = 0; k < snaps.length; k++) {
      await p.goto(neutral);
      await p.evaluate((s) => { localStorage.clear(); for (const [kk, v] of Object.entries(s)) localStorage.setItem(kk, v); }, snaps[k]);
      await p.goto(urlA, { waitUntil: 'domcontentloaded' });
      await ready(p);
      const st = await stored(p);
      const m = await mem(p);
      out.kill.push({ k, ok: allWhole(st) && wholeA(m), A: st?.[KA] ?? null, memA: m });
    }
    out.killSteps = snaps.length;
    await p.close();
  }

  // TWO TABS — tab 1 fails at step k after stalling; tab 2 migrates in that window.
  for (let k = 0; k < WRITES; k++) {
    const p1 = await newPage(), p2 = await newPage();
    await p2.goto(neutral);
    await seed(p2, { stallAt: k, stallMs: 2500 });
    const nav1 = p1.goto(urlA, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => e);
    let stalled = false;
    for (let i = 0; i < 100 && !stalled; i++) { stalled = await p2.evaluate(() => localStorage.getItem('b198-stalled') === '1'); if (!stalled) await sleep(50); }
    await p2.evaluate(() => localStorage.removeItem('b198-stalled'));
    await p2.goto(urlA, { waitUntil: 'domcontentloaded' });
    await ready(p2);
    await nav1;
    await ready(p1);
    await sleep(300);
    await p1.close(); await p2.close();
    const p3 = await newPage();
    await p3.goto(urlA, { waitUntil: 'domcontentloaded' });
    await ready(p3);
    const st = await stored(p3);
    const m = await mem(p3);
    const zero = Object.keys(blob).filter((key) => !st?.[key] || !Object.keys(st[key]).length);
    out.twoTab.push({ k, stalled, ok: stalled && allWhole(st) && wholeA(m), zero: zero.length, A: st?.[KA] ?? null });
    await p3.close();
  }
  await ctx.close();
  return out;
}
const r5Summary = (rows) => `${rows.filter((r) => r.ok).length}/${rows.length} ok${rows.some((r) => !r.ok) ? `; red at k=${rows.filter((r) => !r.ok).map((r) => r.k).join(',')}` : ''}`;

async function main() {
  console.log('\n========== BUG-198 — a sidebar project click never rewrites the open session\'s saved overrides ==========');
  const PORT = await freePort();
  const BASE = `http://127.0.0.1:${PORT}`;
  const encA = encodeCwd(PROJ_A);
  const encB = encodeCwd(PROJ_B);
  const SID_A = randomUUID();
  const SID_B = randomUUID();
  // REAL Claude transcript shape on disk for A and one for B.
  const writeTranscript = (enc, cwd, id, text) => {
    const dir = path.join(STORE, enc);
    fs.mkdirSync(dir, { recursive: true });
    const now = new Date().toISOString();
    const lines = [
      { type: 'user', message: { role: 'user', content: text }, sessionId: id, cwd, timestamp: now, version: '2.1.0', entrypoint: 'cli', uuid: randomUUID() },
      { type: 'assistant', message: { role: 'assistant', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: 'On it.' }] }, sessionId: id, cwd, timestamp: now, uuid: randomUUID() },
    ];
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  };
  writeTranscript(encA, PROJ_A, SID_A, 'tidy the build scripts');
  writeTranscript(encB, PROJ_B, SID_B, 'look at the failing test');

  server = spawn(process.execPath, [ENTRY], {
    cwd: ROOT,
    env: isolatedServerEnv({
      PORT: String(PORT), HOST: '127.0.0.1', CLAUDE_STATION_DATA: DATA, CLAUDE_PROJECTS_DIR: STORE,
      CLAUDE_STATION_SURVIVE: '0', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_API_KEY: '',
    }, { requireStore: true }),
    stdio: ['ignore', 'ignore', 'pipe'], detached: true,
  });
  server.stderr?.on('data', (d) => process.stderr.write(`  [server!] ${d}`));
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { await fetch(`${BASE}/api/health`); up = true; } catch { await sleep(200); } }
  if (!up) throw new Error('server never became healthy');
  const register = async (hostPath, name) => {
    const r = await fetch(`${BASE}/api/projects`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ hostPath, name, applyMethod: false }),
    });
    if (!r.ok) throw new Error(`could not register ${name}: ${await r.text()}`);
    return (await r.json()).project.id;
  };
  const P_A = await register(PROJ_A, NAME_A);
  const P_B = await register(PROJ_B, NAME_B);
  const ids = { P_A, P_B, encA, encB, SID_A, SID_B, NAME_A, NAME_B, writeTranscript }; // BUG-198 round 3 — X3 writes a born fork to disk

  browser = await chromium.launch({ headless: true, executablePath: process.env.QA_BRAVE_PATH ?? '/usr/bin/brave' });
  if (process.env.B198_APP_JS) { // BUG-198 round 5 — a context route (a page's own route still wins)
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...args) => {
      const ctx = await newContext(...args);
      await ctx.route(/\/app\.js(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(APP_JS, 'utf8') }));
      return ctx;
    };
  }

  if (R5_ONLY) { // BUG-198 round 5
    const r = await r5Breaks(BASE, ids, { label: 'served', body: process.env.B198_R5_BODY ? fs.readFileSync(process.env.B198_R5_BODY, 'utf8') : null }); // B198_R5_BODY: serve a pinned app.js copy instead
    for (const [name, rows] of Object.entries(r)) if (Array.isArray(rows)) check(`round-5 sweep on the SERVED app.js — ${name}: every step holds`, rows.every((x) => x.ok), `${r5Summary(rows)} ${JSON.stringify(rows.filter((x) => !x.ok).slice(0, 2))}`);
    return;
  }
  if (!PREFIX_ONLY) await scenario(BASE, ids, { prefix: false });

  // MUST-FAIL: the same scenario on the synthesized pre-fix client must LOSE A's
  // permissionMode. Its checks are run in a sub-tally and graded as one check.
  const saved = { pass, fail, failures: failures.length };
  let synthErr = null;
  try { await scenario(BASE, ids, { prefix: true }); } catch (e) { synthErr = e; }
  const prefixFails = failures.slice(saved.failures);
  pass = saved.pass; fail = saved.fail; failures.length = saved.failures;
  // BUG-198 round 2 MUST-FAIL: the owner transitions on the synthesized ROUND-1
  // client must reproduce the round-1 verifier's break (S1) and the two sibling
  // paths the nullable owner admitted (S2 pending→pending, W frozen-bar fork).
  if (!PREFIX_ONLY) {
    const saved1 = { pass, fail, failures: failures.length };
    let r1Err = null;
    try {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      page.on('pageerror', (e) => process.stderr.write(`  [pageerror r1] ${e.message}\n`));
      const patched = synthesizeRound1(fs.readFileSync(APP_JS, 'utf8'));
      await page.route(/\/app\.js(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: patched }));
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await ownerTransitions(page, ids, { tag: 'ROUND-1 (synthesized)' });
      await ctx.close();
    } catch (e) { r1Err = e; }
    const r1Fails = failures.slice(saved1.failures);
    pass = saved1.pass; fail = saved1.fail; failures.length = saved1.failures;
    const red = (tag) => r1Fails.some((n) => n.startsWith(`owner (${tag})`));
    check('MUST-FAIL round 1: the synthesized round-1 owner model adopts the dead-link bag under the stale "+" id (S1), lets an abandoned attempt claim the next pending bag (S2), and writes frozen-bar fork edits under the source (W)',
      !r1Err && red('S1') && red('S2') && red('W'), r1Err ? `error: ${r1Err.message}` : { round1Failed: r1Fails });
  }
  // BUG-198 round 3 MUST-FAIL: the new-socket cases must detect a binding that
  // refuses a legitimate adoption (the round-2 verifier's open question).
  if (!PREFIX_ONLY) {
    const saved3 = { pass, fail, failures: failures.length };
    let r3Err = null;
    try {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      page.on('pageerror', (e) => process.stderr.write(`  [pageerror fso] ${e.message}\n`));
      const patched = synthesizeFirstSocketOnly(fs.readFileSync(APP_JS, 'utf8'));
      await page.route(/\/app\.js(\?.*)?$/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: patched }));
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await ownerTransitions(page, ids, { tag: 'FIRST-SOCKET-ONLY (synthesized)' });
      await ctx.close();
    } catch (e) { r3Err = e; }
    const r3Fails = failures.slice(saved3.failures);
    pass = saved3.pass; fail = saved3.fail; failures.length = saved3.failures;
    const red = (tag) => r3Fails.some((n) => n.startsWith(`owner (${tag})`));
    check('MUST-FAIL round 3: a client that binds adoption to the FIRST socket only refuses the legitimate new-socket adoptions — refused-start retry (X1), retryable-refusal resend (X2) and dropped-socket reconnect (X4) go red',
      !r3Err && red('X1') && red('X2') && red('X4'), r3Err ? `error: ${r3Err.message}` : { failed: r3Fails });
  }
  // BUG-198 round 4 — two tabs in ONE context (same session + different sessions),
  // then the MUST-FAIL: the same cases on the synthesized round-3 storage client.
  if (!PREFIX_ONLY) {
    const N4 = Number(process.env.B198_TWO_TAB_N ?? 3);
    let r4 = null, r4Err = null;
    try { r4 = await twoTabs(BASE, ids, { variant: 'fixed', n: N4 }); } catch (e) { r4Err = e; }
    for (const name of ['DIFF-FORCED', 'SAME-FORCED', 'SAME-STALE', 'SAME-INIT']) {
      const c = r4?.[name];
      check(`two tabs, ONE context (${name}): both tabs' edits survive in storage, ${N4}/${N4} runs`,
        !r4Err && c && c.lost === 0 && c.misses === 0, r4Err ? `error: ${r4Err.message}` : c);
    }
    let r3s = null, r3sErr = null;
    try { r3s = await twoTabs(BASE, ids, { variant: 'round3', n: N4 }); } catch (e) { r3sErr = e; }
    const red = (name) => (r3s?.[name]?.lost ?? 0) > 0;
    check('MUST-FAIL round 4: the synthesized round-3 STORAGE client (one blob, read-modify-written whole) loses an update in every two-tab case — DIFF-FORCED, SAME-FORCED, SAME-STALE, SAME-INIT',
      !r3sErr && red('DIFF-FORCED') && red('SAME-FORCED') && red('SAME-STALE') && red('SAME-INIT'),
      r3sErr ? `error: ${r3sErr.message}` : Object.fromEntries(Object.entries(r3s).map(([k, v]) => [k, `${v.lost}/${v.n} lost, ${v.misses} misses`])));
    try { await migrationCases(BASE, ids); } catch (e) { check('migration cases ran', false, `error: ${e.message}`); }
  }
  // BUG-198 round 5 — the round-4 verifier's four breaks, swept at EVERY step: delete+reload
  // under a quota error at each write index (transient, then persistent), a kill after each
  // migration write, and two tabs with one failing at each write. FIXED must hold at every
  // step; the synthesized ROUND-4 migration (anchored to the round-5 text) must go red in all four.
  if (!PREFIX_ONLY) {
    let f5 = null, f5Err = null;
    try { f5 = await r5Breaks(BASE, ids, { label: 'fixed', body: null }); } catch (e) { f5Err = e; }
    for (const name of ['quotaTransient', 'quotaFull', 'kill', 'twoTab']) {
      const rows = f5?.[name];
      check(`round-5 sweep (${name}): every step holds — no deleted field resurrects, no field is lost, no session ends with zero keys`,
        !f5Err && Array.isArray(rows) && rows.length > 0 && rows.every((x) => x.ok),
        f5Err ? `error: ${f5Err.message}` : `${r5Summary(rows)} ${JSON.stringify(rows.filter((x) => !x.ok).slice(0, 2))}`);
    }
    let r4m = null, r4mErr = null;
    try { r4m = await r5Breaks(BASE, ids, { label: 'round4', body: synthesizeRound4Migration(fs.readFileSync(APP_JS, 'utf8')) }); } catch (e) { r4mErr = e; }
    const red = (name) => Array.isArray(r4m?.[name]) && r4m[name].some((x) => !x.ok);
    check('MUST-FAIL round 5: the synthesized ROUND-4 migration (blob kept readable, catch-only undo) goes red in all four sweeps — quotaTransient, quotaFull, kill, twoTab',
      !r4mErr && red('quotaTransient') && red('quotaFull') && red('kill') && red('twoTab'),
      r4mErr ? `error: ${r4mErr.message}` : Object.fromEntries(['quotaTransient', 'quotaFull', 'kill', 'twoTab'].map((n) => [n, r4m?.[n] ? r5Summary(r4m[n]) : 'missing'])));
  }
  if (PREFIX_ONLY) {
    // Report the raw pre-fix outcome: exit 1 iff the bug reproduced.
    check('synthesized pre-fix: every check passes (EXPECTED TO FAIL — the bug reproduces)', prefixFails.length === 0 && !synthErr,
      synthErr ? `error: ${synthErr.message}` : { failed: prefixFails });
  } else {
    const lostPerm = prefixFails.some((n) => /step 5/.test(n)) && prefixFails.some((n) => /step 2: A's in-memory/.test(n));
    check('MUST-FAIL: the synthesized pre-fix client LOSES A\'s permissionMode after a project click + persist (step 2 + step 5 red)',
      !synthErr && lostPerm, synthErr ? `error: ${synthErr.message}` : { preFixFailed: prefixFails });
  }
}

main().catch((err) => {
  console.error(`\nFATAL: ${err.stack ?? err.message}`);
  process.exitCode = 1;
}).finally(async () => {
  console.log(`\n${pass}/${pass + fail} checks passed`);
  if (fail) console.log(`failed: ${failures.join(' | ')}`);
  process.exitCode = fail ? 1 : (process.exitCode ?? 0);
  try { await browser?.close(); } catch { /* closed */ }
  try { if (server?.pid) process.kill(-server.pid, 'SIGKILL'); } catch { /* gone */ }
  await sleep(300);
  for (const d of [DATA, STORE, PROJ_A, PROJ_B]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } }
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref();
});
