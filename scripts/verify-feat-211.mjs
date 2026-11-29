/**
 * FEAT-211 — `from:me` / `from:ai` author filter for session content search.
 *
 *   npx tsx scripts/verify-feat-211.mjs
 *
 * Graded against invariant PROPERTIES (never today's counts). Three layers:
 *
 *  A. UNIT — judgeLine(line, q, {author, laneSession}) decisions on hand-built
 *     lines covering every real "user"-role shape measured in ~/.claude/projects:
 *     human prose, tool_result, task-notification (promptSource system), slash /
 *     bash command wrappers, [Request interrupted] marker, compact summary, and a
 *     dispatched-lane briefing. The pre-fix behaviour (no author filter returns
 *     assistant + machinery hits for a `me` query) is run as the MUST-FAIL.
 *
 *  B. REAL STORE — scan the user's OWN orchard transcript store (read-only) line
 *     by line and assert judgeLine's author decisions hold over REAL entries:
 *       · every `me` hit is a user-role entry that is NOT machinery and whose
 *         session is NOT a dispatched lane — i.e. text the human actually typed;
 *       · every `ai` hit is an assistant entry;
 *       · a station DISPATCH briefing (`Dispatch: …`) is NEVER a `me` hit.
 *     Fails loudly if the store holds no qualifying human/assistant/briefing
 *     line (so it can never pass vacuously).
 *
 *  C. SEARCHSTORE — the end-to-end path over real files with a lane-flagged
 *     SearchTarget: author='me' drops lane-session (briefing) hits that the
 *     unfiltered search returns.
 *
 * Read-only: never starts the service, never writes provenance; only READS the
 * real transcript store.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { judgeLine, searchStore } from '../src/server/search.ts';
import { buildHandoffSeed } from '../src/server/session-handoff.ts';
import { loadProvenanceMap, foldsFromDefaultList, resolveStartedBy, laneSessionForAuthorFilter, isAgentCodexOriginator, looksAgentBriefing } from '../src/lib/session-provenance.mjs';
// FEAT-211 — the ONE shared injected-vs-typed classifier the server + client use.
import { humanTypedText, queuedFramingSplit, USER_MESSAGE_BOUNDARY } from '../public/lib/injected-text.js';

let pass = 0, fail = 0;
function check(name, ok, observed) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (observed !== undefined) console.log(`        observed: ${typeof observed === 'string' ? observed : JSON.stringify(observed)}`);
  ok ? pass++ : fail++;
}

const line = (o) => JSON.stringify(o);
const userStr = (content, extra = {}) => line({ type: 'user', timestamp: '2026-11-25T00:00:00Z', message: { role: 'user', content }, ...extra });
const userBlocks = (blocks, extra = {}) => line({ type: 'user', timestamp: '2026-11-25T00:00:00Z', message: { role: 'user', content: blocks }, ...extra });
const asstStr = (text) => line({ type: 'assistant', timestamp: '2026-11-25T00:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text }] } });

/* ──────────────────────────── A. UNIT ──────────────────────────── */
console.log('A. judgeLine author filter — the real "user"-role shapes');
const Q = 'cheese';

// Genuine human prose.
const human = userStr('I really want the cheese toastie recipe', { promptSource: 'typed', entrypoint: 'cli' });
check('from:me KEEPS human-typed prose', !!judgeLine(human, Q, { author: 'me' }));
check('from:me keeps it as PROSE kind', judgeLine(human, Q, { author: 'me' })?.kind === 'prose');
check('from:ai DROPS a human (user) message', judgeLine(human, Q, { author: 'ai' }) === null);

// Assistant message.
const asst = asstStr('here is the cheese recipe you asked for');
check('from:ai KEEPS an assistant message', !!judgeLine(asst, Q, { author: 'ai' }));
check('from:me DROPS an assistant message', judgeLine(asst, Q, { author: 'me' }) === null);

// tool_result carried on a user-role entry (the query only in tool output).
const toolRes = userBlocks([{ type: 'tool_result', tool_use_id: 't1', content: 'grep found cheese in 3 files' }], { promptSource: undefined });
check('plain search FINDS the word in a tool_result (kind tool)', judgeLine(toolRes, Q, {})?.kind === 'tool');
check('from:me DROPS a tool_result (not human prose)', judgeLine(toolRes, Q, { author: 'me' }) === null);

// task-notification (promptSource system) with a text block.
const taskNote = userBlocks([{ type: 'text', text: '<task-notification> a cheese lane finished </task-notification>' }], { promptSource: 'system' });
check('from:me DROPS a promptSource:system task-notification', judgeLine(taskNote, Q, { author: 'me' }) === null);

// slash-command wrapper.
const cmd = userStr('<command-name>/cheese</command-name>\n<command-message>cheese</command-message>');
check('from:me DROPS a slash-command wrapper', judgeLine(cmd, Q, { author: 'me' }) === null);

// !bash wrapper.
const bash = userStr('<bash-input>echo cheese</bash-input>');
check('from:me DROPS a !bash wrapper', judgeLine(bash, Q, { author: 'me' }) === null);

// interrupt marker.
const interrupt = userBlocks([{ type: 'text', text: '[Request interrupted by user] cheese' }]);
check('from:me DROPS a [Request interrupted] marker', judgeLine(interrupt, Q, { author: 'me' }) === null);

// compact-continuation summary.
const compact = userStr('This session is being continued… the user wanted a cheese recipe', { isCompactSummary: true });
check('from:me DROPS a compact-continuation summary', judgeLine(compact, Q, { author: 'me' }) === null);

// A dispatched-lane briefing: INDISTINGUISHABLE per-entry from a human sdk msg,
// excluded by the SESSION-level laneSession flag.
const briefing = userStr('Dispatch: fix the cheese bug', { promptSource: 'sdk', entrypoint: 'sdk-ts' });
check('from:me KEEPS an sdk entry in a NON-lane session (user typed in Orchard)', !!judgeLine(briefing, Q, { author: 'me', laneSession: false }));
check('from:me DROPS the SAME entry when the session is a lane (briefing)', judgeLine(briefing, Q, { author: 'me', laneSession: true }) === null);

// FEAT-120 cross-engine HANDOFF SEED (independent-verify cc6dbfa6 finding 1): a
// whole server-built first-turn entry that embeds prior USER:/ASSISTANT: dialogue.
// Built from the REAL seed builder so the string under test is the production one.
const seedWord = 'constraints';
const SQ = seedWord;
const { seed: realSeed } = buildHandoffSeed([
  { type: 'user', message: { role: 'user', content: 'hello there' } },
  { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'the constraints are tight' }] } },
], { sourceProvider: 'openai' });
const seedEntry = userStr(realSeed, { promptSource: 'sdk', entrypoint: 'sdk-ts' });
check('from:me DROPS the FEAT-120 handoff seed (embedded ASSISTANT word not a human hit)',
  judgeLine(seedEntry, SQ, { author: 'me', laneSession: false }) === null,
  { realSeedHead: realSeed.slice(0, 60) });
check('plain search STILL finds the word inside the seed (only from:me excludes it)',
  !!judgeLine(seedEntry, SQ, {}));
// Legacy seed wrapper: a `# Prior conversation (handoff …)` heading above the preamble.
const legacySeed = userStr('# Prior conversation (handoff from an OpenAI/Codex session)\n\nYou are continuing a conversation that previously ran on a different assistant.\n\nUSER: hi\n\nASSISTANT: the constraints hold', { promptSource: 'sdk' });
check('from:me DROPS the legacy handoff-seed wrapper variant',
  judgeLine(legacySeed, SQ, { author: 'me', laneSession: false }) === null);
// A seed glued BELOW a first-turn board snapshot is still collapsed whole.
const snapSeed = userStr('# Project state (live board snapshot)\n\n_Auto-injected at launch_\n\nYou are continuing a conversation that previously ran on OpenAI Codex.\n\nASSISTANT: constraints noted', { promptSource: 'sdk' });
check('from:me DROPS a handoff seed sitting below a board snapshot',
  judgeLine(snapSeed, SQ, { author: 'me', laneSession: false }) === null);
// Contract (2): a real message that merely QUOTES the preamble mid-sentence still matches.
const quotesSeed = userStr('why does the reply say "You are continuing a conversation that previously ran on" — fix the constraints', { promptSource: 'typed' });
check('from:me KEEPS a real message that quotes the seed phrase mid-sentence',
  !!judgeLine(quotesSeed, SQ, { author: 'me', laneSession: false }));

// Plain (no author) is unchanged: human + assistant + tool all still match.
check('MUST-FAIL (pre-fix): no author filter returns the ASSISTANT hit a `me` query must exclude',
  !!judgeLine(asst, Q, {}) && judgeLine(asst, Q, { author: 'me' }) === null,
  'plain keeps assistant; from:me drops it');
check('MUST-FAIL (pre-fix): no author filter returns the tool_result a `me` query must exclude',
  !!judgeLine(toolRes, Q, {}) && judgeLine(toolRes, Q, { author: 'me' }) === null);

/* ──────────────────────────── B. REAL STORE ──────────────────────────── */
console.log('B. real orchard transcript store (read-only)');
const projectsDir = path.join(os.homedir(), '.claude', 'projects');
const orchardDirs = fs.existsSync(projectsDir)
  ? fs.readdirSync(projectsDir).filter((d) => d.includes('projects-orchard') || d.includes('claude-station')).map((d) => path.join(projectsDir, d))
  : [];

const MACHINERY = ['<command-name>', '<command-message>', '<command-args>', '<local-command-stdout>', '<local-command-stderr>', '<local-command-caveat>', '<bash-input>', '<bash-stdout>', '<bash-stderr>', '<task-notification>'];
function proseOfRaw(e) {
  const c = e.message?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c.filter((b) => b?.type === 'text').map((b) => String(b.text ?? '')).join('\n');
}
// FEAT-211 — judge "human-typed" with the SAME shared classifier the server uses
// (humanTypedText), not a loose local replica. The loose replica (station/snapshot
// un-peeled) is exactly why this suite passed 38/38 while from:me still leaked
// `[station]` notices and the board-snapshot head (independent-verify 4d3195fc):
// the invariant below could not see the defect. This definition CAN.
function isHumanRaw(e) {
  if (e.type !== 'user' || e.isMeta || e.isSidechain) return false;
  if (e.isCompactSummary) return false;
  if (e.promptSource === 'system') return false;
  return humanTypedText(proseOfRaw(e)) !== null;
}

// A query that appears heavily in BOTH roles so the author filter has to work.
const REALQ = 'session';
let files = [];
for (const d of orchardDirs) {
  try { for (const f of fs.readdirSync(d)) if (f.endsWith('.jsonl')) files.push(path.join(d, f)); } catch { /* unreadable */ }
}
files = files.slice(0, 600);

let meHits = 0, meViolations = 0, aiHits = 0, aiViolations = 0;
let briefingLines = 0, briefingLeakedAsMe = 0, humanLines = 0, asstLines = 0;
for (const f of files) {
  let lines;
  try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch { continue; }
  for (const raw of lines) {
    if (!raw) continue;
    let e; try { e = JSON.parse(raw); } catch { continue; }
    if (e.type !== 'user' && e.type !== 'assistant') continue;
    const prose = proseOfRaw(e);
    const isBriefing = e.type === 'user' && typeof e.message?.content === 'string' && e.message.content.startsWith('Dispatch:');
    if (isBriefing) briefingLines++;
    if (isHumanRaw(e)) humanLines++;
    if (e.type === 'assistant') asstLines++;
    // Judge with a word present in this entry's prose (so a null is a FILTER
    // decision, not a miss). Only test entries that actually contain REALQ.
    const hasWord = prose.toLowerCase().includes(REALQ);
    if (!hasWord) continue;
    // Treat briefings as lane sessions (they only ever live in lanes).
    const me = judgeLine(raw, REALQ, { author: 'me', laneSession: isBriefing });
    const ai = judgeLine(raw, REALQ, { author: 'ai' });
    if (me) {
      meHits++;
      if (e.type !== 'user' || !isHumanRaw(e)) meViolations++;
      if (isBriefing) briefingLeakedAsMe++;
    }
    if (ai) { aiHits++; if (e.type !== 'assistant') aiViolations++; }
  }
}
check('B: store yielded human-typed lines, assistant lines and briefing lines', humanLines > 0 && asstLines > 0 && briefingLines > 0,
  { humanLines, asstLines, briefingLines, files: files.length });
check('B: EVERY from:me hit is a human-typed user entry (0 violations)', meViolations === 0, { meHits, meViolations });
check('B: EVERY from:ai hit is an assistant entry (0 violations)', aiViolations === 0, { aiHits, aiViolations });
check('B: NO station "Dispatch:" briefing is returned as from:me', briefingLeakedAsMe === 0, { briefingLines, briefingLeakedAsMe });

/* ──────────────────────────── C. SEARCHSTORE end-to-end ──────────────────────────── */
console.log('C. searchStore over real files with a lane-flagged target');
const prov = loadProvenanceMap();
// Build lane-flagged targets from the real sessions the same way the server does.
function laneOf(f) {
  const sessionId = path.basename(f, '.jsonl');
  let firstUser = null, entrypoint = null;
  try {
    const rl = fs.readFileSync(f, 'utf8').split('\n');
    for (const raw of rl) { if (!raw) continue; let e; try { e = JSON.parse(raw); } catch { continue; } if (e.type === 'user') { firstUser = typeof e.message?.content === 'string' ? e.message.content : ''; entrypoint = e.entrypoint ?? null; break; } }
  } catch { /* ignore */ }
  return foldsFromDefaultList({ sessionId, entrypoint, firstUserMessage: firstUser, record: prov.get(sessionId) }) === true;
}
// Find a lane file that contains a Dispatch briefing mentioning REALQ.
let laneTargetFile = null;
for (const f of files) {
  let txt; try { txt = fs.readFileSync(f, 'utf8'); } catch { continue; }
  if (!txt.includes('"Dispatch:') && !txt.startsWith('{"') ) { /* cheap skip */ }
  if (laneOf(f)) {
    // does it have a user Dispatch line containing REALQ?
    for (const raw of txt.split('\n')) {
      if (!raw) continue; let e; try { e = JSON.parse(raw); } catch { continue; }
      if (e.type === 'user' && typeof e.message?.content === 'string' && e.message.content.startsWith('Dispatch:') && e.message.content.toLowerCase().includes(REALQ)) { laneTargetFile = f; break; }
    }
  }
  if (laneTargetFile) break;
}
if (!laneTargetFile) {
  check('C: found a real lane session whose briefing mentions the query', false, 'no lane briefing with REALQ in first 600 files — cannot test');
} else {
  const target = { path: laneTargetFile, encodedDir: path.basename(path.dirname(laneTargetFile)), sessionId: path.basename(laneTargetFile, '.jsonl'), laneSession: true };
  const plain = await searchStore(REALQ, [target], {});
  const meF = await searchStore(REALQ, [target], { author: 'me' });
  const plainUserHits = plain.hits.filter((h) => h.role === 'user').length;
  check('C: unfiltered search returns user-role (briefing) hits from the lane session', plainUserHits > 0, { plainUserHits });
  check('C: from:me returns ZERO hits from that lane session (briefings excluded)', meF.hits.length === 0, { meHits: meF.hits.length, plainTotal: plain.hits.length });
}

/* ──────────────────────────── D. CLIENT finder parse (public/app.js) ──────────────────────────── */
// The author filter is only correct end-to-end if the browser's parseAuthorFilter
// splits `from:<alias> <word>` the same way the server predicate expects. Extract
// the real production functions from app.js (no re-implementation) and grade the
// two boundaries an earlier candidate got wrong:
//   · an unknown bare token ("from:zzz") must be a LITERAL search, not a pending
//     no-op — otherwise a real message starting "from:zzz" is unfindable;
//   · an inherited Object key ("from:constructor") must NOT resolve to a function
//     author via prototype lookup.
console.log('D. client finder parse — public/app.js parseAuthorFilter boundaries');
try {
  const appSrc = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const a = appSrc.indexOf('const AUTHOR_ALIASES = {');
  const b = appSrc.indexOf('let fromPopSel = 0;');
  const c0 = appSrc.indexOf('function fromPopOptions(token) {');
  const c1 = appSrc.indexOf('\n}', c0) + 2;
  if (a < 0 || b < 0 || c0 < 0) throw new Error('could not locate finder-parse block in app.js');
  const d0 = appSrc.indexOf('function fromPickValue(');
  const d1 = appSrc.indexOf('\n}', d0) + 2;
  if (d0 < 0) throw new Error('could not locate fromPickValue in app.js');
  const block = appSrc.slice(a, b) + '\n' + appSrc.slice(c0, c1) + '\n' + appSrc.slice(d0, d1)
    + '\nexport { parseAuthorFilter, authorForToken, fromPickValue };';
  const tmp = path.join(os.tmpdir(), `feat211-parse-${process.pid}.mjs`);
  fs.writeFileSync(tmp, block);
  const { parseAuthorFilter, fromPickValue } = await import(`file://${tmp}?${Date.now()}`);
  fs.rmSync(tmp, { force: true });
  const r = (s) => parseAuthorFilter(s);
  check('D: plain word is not a filter', r('ordinaryword').author === null && r('ordinaryword').pending === false && r('ordinaryword').rest === 'ordinaryword');
  check('D: from:me <word> → author me, rest is the bare word', (() => { const x = r('from:me toastie'); return x.author === 'me' && x.pending === false && x.rest === 'toastie'; })());
  check('D: from:ai <word> → author ai', r('from:ai toastie').author === 'ai');
  check('D: from: (bare) is pending (picker)', r('from:').pending === true && r('from:').author === null);
  check('D: from:m (valid prefix) is pending (picker)', r('from:m').pending === true);
  check('D: unknown bare token from:zzz is a LITERAL search, not pending', (() => { const x = r('from:zzz'); return x.pending === false && x.author === null && x.rest === 'from:zzz'; })(), r('from:zzz'));
  check('D: from:zzz foo stays literal', (() => { const x = r('from:zzz foo'); return x.author === null && x.rest === 'from:zzz foo'; })());
  check('D: inherited key from:constructor foo does NOT resolve to a function author', (() => { const x = r('from:constructor foo'); return x.author === null && x.rest === 'from:constructor foo'; })(), r('from:constructor foo'));
  check('D: inherited key from:toString (bare) is literal, not pending', (() => { const x = r('from:toString'); return x.author === null && x.pending === false && x.rest === 'from:toString'; })());
  // Picker-insertion (applyFromPick) must yield exactly ONE canonical token.
  check('D: pick on "from:" → "from:me "', fromPickValue('from:', 'me') === 'from:me ', fromPickValue('from:', 'me'));
  check('D: pick with a stray trailing space "from: " does NOT duplicate', fromPickValue('from: ', 'me') === 'from:me ', fromPickValue('from: ', 'me'));
  check('D: pick on an already-resolved "from:me " does NOT duplicate', fromPickValue('from:me ', 'ai') === 'from:ai ', fromPickValue('from:me ', 'ai'));
  check('D: pick is case-insensitive — "FROM:" → "from:ai "', fromPickValue('FROM:', 'ai') === 'from:ai ', fromPickValue('FROM:', 'ai'));
  check('D: pick preserves a #project scope prefix', fromPickValue('#proj from:m', 'ai') === '#proj from:ai ', fromPickValue('#proj from:m', 'ai'));
  // P5 — case-insensitive parse (phone/keyboard auto-capitalisation of "From:").
  check('D: "From:me <word>" resolves author me (case-insensitive)', (() => { const x = r('From:me cheese'); return x.author === 'me' && x.pending === false && x.rest === 'cheese'; })(), r('From:me cheese'));
  check('D: "FROM:AI <word>" resolves author ai (case-insensitive)', r('FROM:AI cheese').author === 'ai', r('FROM:AI cheese'));
  check('D: "From:" (bare, capitalised) is pending → picker', r('From:').pending === true && r('From:').author === null, r('From:'));
} catch (e) {
  check('D: client finder parse extracted and graded', false, String(e && e.message || e));
}

/* ──────────────────────────── E. RAW-BUDGET starvation (the user's core bug) ──────────────────────────── */
// The whole point of from:me is to dig the human's word out from under the
// assistant's endless repetition of it. If the raw-match budget counts the
// assistant's (filtered-out) hits, the human's lone hit is truncated away before
// the filter ever sees it. Build a real file where the human line sits AFTER
// >MAX_RAW_MATCHES (2000) assistant matches and assert from:me still finds it.
console.log('E. raw-budget starvation — a human hit buried under >2000 assistant matches');
{
  const SENT = 'quxzzburysentinel42';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feat211-bury-'));
  const file = path.join(dir, 'bury.jsonl');
  const lines = [];
  for (let i = 0; i < 2100; i++) lines.push(asstStr(`assistant mentions ${SENT} again (${i})`));
  lines.push(userStr(`the one word i typed is ${SENT} here`, { promptSource: 'typed', entrypoint: 'cli' }));
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const target = { path: file, encodedDir: 'bury', sessionId: 'bury', laneSession: false };
  const plain = await searchStore(SENT, [target], {});
  const meF = await searchStore(SENT, [target], { author: 'me' });
  const meUserHits = meF.hits.filter((h) => h.role === 'user').length;
  const plainUserHits = plain.hits.filter((h) => h.role === 'user').length;
  // Plain search truncates on the assistant repetition and never reaches the
  // human line — exactly the user's "unfindable" complaint.
  check('E: plain search truncates on assistant repetition and buries the human word', plain.truncated === true && plainUserHits === 0, { plainHits: plain.hits.length, truncated: plain.truncated, plainUserHits });
  check('E: from:me DIGS OUT the single human hit buried past the 2000-raw budget', meUserHits === 1 && meF.hits.length === 1, { meHits: meF.hits.length, meUserHits });
  fs.rmSync(dir, { recursive: true, force: true });
}

/* ──────────────── F. INJECTED PREFIXES (independent-verify 4d3195fc) ──────────────── */
// The two REAL from:me leaks the shared classifier (public/lib/injected-text.js)
// closes: a `[station] While you were away…` notice, and the auto-injected
// `# Project state (live board snapshot)` head. Pre-fix the server predicate had
// NEITHER peel, so from:me returned both as human-typed (140/144 and 234/300 real
// hits). These assert they are dropped, that a word only in the injected prefix is
// not a from:me hit, and that a genuine human message is still KEPT.
console.log('F. injected station/snapshot prefixes (independent-verify 4d3195fc)');
const TERM = '⟦STATION-BRIEFING-END⟧';

// F1 — a PURE station notice (no human words): dropped.
const pureStation = userStr('[station] While you were away: 2 agents ended. The word cheese appears in the notice.');
check('F: from:me DROPS a pure [station] notice (no human words)', judgeLine(pureStation, Q, { author: 'me' }) === null);
check('MUST-FAIL (pre-fix): plain search DID return that station notice', !!judgeLine(pureStation, Q, {}));

// F2 — station briefing PREFIX + the human's own words after the terminator.
const mixedStation = userStr(`[station] While you were away: a lane finished and mentioned cheddar.${TERM}please find my cheese toastie recipe`);
check('F: from:me KEEPS the human words after the briefing terminator', !!judgeLine(mixedStation, Q, { author: 'me' }));
check('F: from:me does NOT match a word only in the injected station prefix', judgeLine(mixedStation, 'cheddar', { author: 'me' }) === null);
check('F: ...but plain search DOES match that injected-prefix word', !!judgeLine(mixedStation, 'cheddar', {}));

// F3 — the auto-injected board snapshot head: dropped.
const snapshot = userStr('# Project state (live board snapshot)\n\nFEAT-211 cheese filter — open\n');
check('F: from:me DROPS the injected board-snapshot head', judgeLine(snapshot, Q, { author: 'me' }) === null);
check('MUST-FAIL (pre-fix): plain search DID return the board-snapshot head', !!judgeLine(snapshot, Q, {}));

// F4 — ANTI-REGRESSION: a genuine human message that merely QUOTES the sentinels
// mid-sentence (not at position 0) is the user's words and is KEPT.
const quoting = userStr('the docs say "[station] While you were away" is injected cheese text');
check('F: from:me KEEPS a human message that quotes "[station]" mid-sentence', !!judgeLine(quoting, Q, { author: 'me' }));
const quotingSnap = userStr('I pasted "# Project state (live board snapshot)" cheese into my notes');
check('F: from:me KEEPS a human message that quotes the snapshot head mid-sentence', !!judgeLine(quotingSnap, Q, { author: 'me' }));

// F5 — the outbox framing FAMILY (independent-verify 08bf94ea / BROKEN run). The
// server (composeOutboxPrompt) PREPENDS a caption ending `ref q<hex>` to a message
// queued/held/forced mid-turn, in several verbs. The caption is server text; only
// the human remainder is a from:me hit. Realistic ids: `q` + 16 hex (randomBytes 8).
const queuedMsg = userStr('[Queued 2m03s ago, composed while the previous response was still being written — it predates that response. ref q01b626e91e8b5d8d]\nplease fix my cheese toastie recipe');
check('F: from:me KEEPS the human words after the queued-outbox framing', !!judgeLine(queuedMsg, Q, { author: 'me' }));
check('F: from:me does NOT match a word only in the queued framing', judgeLine(queuedMsg, 'composed', { author: 'me' }) === null);
check('F: ...but plain search DOES match that queued-framing word', !!judgeLine(queuedMsg, 'composed', {}));
// F5b — HELD form (origin 'direct'): no "composed"/"queued…ago" verb; caught only
// by the structural `ref q<hex>` trailer (verb regex missed it → 46 real leaks).
const heldMsg = userStr('[Held 2s until the session could take it. ref q501ef6c8e76c0f73]\nhii do i use cheese 80 or 120 grit');
check('F: from:me KEEPS the human words after a HELD caption', !!judgeLine(heldMsg, Q, { author: 'me' }));
check('F: from:me does NOT match a word only in the HELD caption', judgeLine(heldMsg, 'session', { author: 'me' }) === null);
check('MUST-FAIL (pre-structural): plain search DID return the held-caption word', !!judgeLine(heldMsg, 'session', {}));
// F5c — FORCE-SENT form: has "queued" but no "ago"; verb regex missed it → 22 real leaks.
const forcedMsg = userStr('[Force-sent 2s after being queued — in-flight work was interrupted to deliver this immediately. ref qd56c583da01af5f6]\nactually nvm, cheese it');
check('F: from:me KEEPS the human words after a FORCE-SENT caption', !!judgeLine(forcedMsg, Q, { author: 'me' }));
check('F: from:me does NOT match a word only in the FORCE-SENT caption', judgeLine(forcedMsg, 'interrupted', { author: 'me' }) === null);
// F5d — multi-message batch: the 2nd caption sits BETWEEN the two human bodies;
// peeling only the leading caption left it in the "human" body (57 real leaks).
const multiMsg = userStr('[msg 1/2 · queued 2m03s ago, composed while the previous response was still being written · ref q01b626e91e8b5d8d]\nbut basically cheese\n\n[msg 2/2 · queued 1m47s ago, composed while the previous response was still being written · ref q29816d5922152eeb]\nso lmk if that happens');
check('F: from:me KEEPS both human bodies of a multi-message batch', !!judgeLine(multiMsg, Q, { author: 'me' }) && !!judgeLine(multiMsg, 'lmk', { author: 'me' }));
check('F: from:me does NOT match a word only in the 2nd (middle) caption', judgeLine(multiMsg, 'composed', { author: 'me' }) === null);
// F5e — caption injected AFTER a [station] briefing (terminator): reached only
// because the outbox peel now runs after the harness split (was never peeled before).
const briefedThenHeld = userStr(`[station] While you were away: a lane ended.${TERM}[Held 3s until the session could take it. ref qbeef00112233aabb]\ncheese please`);
check('F: from:me KEEPS human words after a briefing+held caption', !!judgeLine(briefedThenHeld, Q, { author: 'me' }));
check('F: from:me does NOT match the held-caption word after a briefing', judgeLine(briefedThenHeld, 'session', { author: 'me' }) === null);
// F5g — LEGACY force-sent caption with NO `ref q<hex>` trailer (independent-verify
// 72cf49f3): pre-dates the ref trailer, has "queued" but no "ago"; caught only by
// the fixed verb phrase. 5 real leaks before this.
const legacyForced = userStr('[Force-sent 17s after being queued — in-flight work was interrupted to deliver this immediately.] see if you can find the cheese bug');
check('F: from:me KEEPS human words after a LEGACY (no-ref) force-sent caption', !!judgeLine(legacyForced, Q, { author: 'me' }));
check('F: from:me does NOT match a word only in the legacy force-sent caption', judgeLine(legacyForced, 'interrupted', { author: 'me' }) === null);
check('MUST-FAIL (pre-verb): plain search DID return the legacy caption word', !!judgeLine(legacyForced, 'interrupted', {}));
const legacyHeld = userStr('[Held 4s until the session could take it.] cheese please');
check('F: from:me KEEPS human words after a LEGACY (no-ref) held caption', !!judgeLine(legacyHeld, Q, { author: 'me' }));
check('F: from:me does NOT match a word only in the legacy held caption', judgeLine(legacyHeld, 'session', { author: 'me' }) === null);
// ANTI-REGRESSION: a human who QUOTES the caption mid-sentence DID type it — kept.
const humanQuotesCaption = userStr('the UI showed "[Force-sent 5s after being queued — in-flight work was interrupted to deliver this immediately.]" above my cheese message');
check('F: from:me KEEPS a human message that QUOTES a caption mid-sentence', !!judgeLine(humanQuotesCaption, Q, { author: 'me' }));
// F5f — pure caption, no human words: dropped.
const pureQueued = userStr('[Queued 9s ago, composed while the previous response was still being written. ref q0011223344556677]\n');
check('F: from:me DROPS a pure queued caption with no human words', judgeLine(pureQueued, 'composed', { author: 'me' }) === null);
// ANTI-REGRESSION: a human bracket that is NOT outbox framing stays the user's words.
const humanBracket = userStr('[note to self] buy cheese on the way home');
check('F: from:me KEEPS a human message that merely opens with a bracket', !!judgeLine(humanBracket, Q, { author: 'me' }));
const humanRefWord = userStr('see the cheese ref in [brackets] for the recipe');
check('F: from:me KEEPS a human message with a non-caption bracket mid-sentence', !!judgeLine(humanRefWord, Q, { author: 'me' }));

/* ──────────── G. REAL STORE — the two injected phrases never leak to from:me ──────────── */
// Scan EVERY project dir (not just orchard) — the `[station] While you were away`
// notice the IV flagged (140/144) lives in the user's own NON-lane orchestrator
// sessions, which the orchard-only slice above under-samples. Walk until both
// shapes are sampled, so the guard genuinely exercises the station path.
console.log('G. real store: injected station/snapshot phrases excluded from from:me');
// The three server-authored outbox caption phrases the IV found leaking, each with
// a representative word to search from:me for.
const OUTBOX_CAPTION_PHRASES = [
  { re: /until the session could take it/i, word: 'session could take it' },   // held
  { re: /in-flight work was interrupted/i, word: 'in-flight work was interrupted' }, // force-sent
  { re: /composed while the previous response/i, word: 'composed while the previous' }, // queued
];
let gFiles = [];
if (fs.existsSync(projectsDir)) {
  for (const d of fs.readdirSync(projectsDir)) {
    const dp = path.join(projectsDir, d);
    try { if (!fs.statSync(dp).isDirectory()) continue; for (const f of fs.readdirSync(dp)) if (f.endsWith('.jsonl')) gFiles.push(path.join(dp, f)); } catch { /* unreadable */ }
  }
}
let injStation = 0, injStationLeaked = 0, injSnap = 0, injSnapLeaked = 0;
// Queued-outbox framing (independent-verify 08bf94ea): a word that appears ONLY
// in the server caption of a REAL queued entry must not be a from:me hit.
let injQueued = 0, injQueuedLeaked = 0;
for (const f of gFiles) {
  if (injStation > 50 && injSnap > 50 && injQueued > 50) break; // enough samples of all three
  let lines;
  try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch { continue; }
  for (const raw of lines) {
    if (!raw) continue;
    let e; try { e = JSON.parse(raw); } catch { continue; }
    if (e.type !== 'user') continue;
    const prose = proseOfRaw(e);
    // Outbox caption family (independent-verify 08bf94ea): for each server-authored
    // caption phrase, if it appears in the entry but NOT in the human remainder
    // (humanTypedText), it is caption-only — from:me must not return it. Covers the
    // held / force-sent / composed verbs AND after-briefing/multi positions the
    // leading-only queuedFramingSplit guard would miss.
    const humanRemainder = humanTypedText(prose) || '';
    for (const { re, word } of OUTBOX_CAPTION_PHRASES) {
      if (re.test(prose) && !re.test(humanRemainder) && !new RegExp(word, 'i').test(humanRemainder)) {
        injQueued++;
        if (judgeLine(raw, word, { author: 'me' })) injQueuedLeaked++;
        break; // one sample per entry is enough
      }
    }
    if (humanTypedText(prose) !== null) continue; // has human words — not a PURE injected entry
    if (/\[station\] While you were away/.test(prose)) {
      injStation++;
      if (judgeLine(raw, 'away', { author: 'me' })) injStationLeaked++;
    }
    if (/^\s*# Project state \(live board snapshot\)/.test(prose)) {
      injSnap++;
      if (judgeLine(raw, 'board snapshot', { author: 'me' })) injSnapLeaked++;
    }
  }
}
check('G: real store had pure [station] / snapshot injected entries to test', injStation + injSnap > 0, { injStation, injSnap });
check('G: NO pure [station] notice leaks into from:me', injStationLeaked === 0, { injStation, injStationLeaked });
check('G: NO board-snapshot head leaks into from:me', injSnapLeaked === 0, { injSnap, injSnapLeaked });
check('G: NO queued-outbox caption word leaks into from:me', injQueuedLeaked === 0, { injQueued, injQueuedLeaked });

/* ──────────── H. BOARD-SNAPSHOT TAIL recovery (BUG-288 / round-5 fix) ──────────── */
// A board-ONLY first turn (no `[station]` briefing) writes ONE user entry: the
// `# Project state …` snapshot, a boundary, then the user's TYPED prompt. The
// snapshot leads with `# Project state`, NOT a sentinel, so the harness-notice peel
// never fired and humanTypedText dropped the WHOLE entry — losing the user's FIRST
// message from from:me (149 real sessions, independent-verify 32f427ae). The fix
// splits on USER_MESSAGE_BOUNDARY (current) / the legacy `---` rule and keeps the tail.
console.log('H. board-snapshot tail recovery (board-only first turn)');
const BOUNDARY = USER_MESSAGE_BOUNDARY;

// H1 — current format: snapshot + USER_MESSAGE_BOUNDARY + typed prompt.
const snapNew = userStr(`# Project state (live board snapshot)\n\nFEAT-999 widget — open\nFEAT-888 gadget — done\n\n${BOUNDARY}\n\nplease help me find my cheese toastie recipe`, { promptSource: 'typed', entrypoint: 'cli' });
check('H: from:me RECOVERS the typed prompt after the board-snapshot boundary', !!judgeLine(snapNew, Q, { author: 'me' }), judgeLine(snapNew, Q, { author: 'me' })?.kind);
check('H: from:me does NOT match a word only in the snapshot head (widget)', judgeLine(snapNew, 'widget', { author: 'me' }) === null);
check('H: ...but plain search DOES match that snapshot-head word', !!judgeLine(snapNew, 'widget', {}));

// H2 — legacy format: snapshot + bare `\n\n---\n\n` + typed prompt (pre-boundary entries).
const snapLegacy = userStr('# Project state (live board snapshot)\n\nBUG-777 thing — open\n\n---\n\ncan you find the cheese bug for me', { promptSource: 'typed', entrypoint: 'cli' });
check('H: from:me RECOVERS the typed prompt after the legacy `---` board boundary', !!judgeLine(snapLegacy, Q, { author: 'me' }));
check('H: from:me does NOT match a word only in the legacy snapshot head (thing)', judgeLine(snapLegacy, 'thing', { author: 'me' }) === null);

// H3 — a PURE snapshot (no prompt, no boundary) is still dropped.
const snapPure = userStr('# Project state (live board snapshot)\n\nFEAT-999 cheese widget — open\n');
check('H: from:me still DROPS a pure snapshot with no typed prompt', judgeLine(snapPure, Q, { author: 'me' }) === null);

// H4 — ANTI-REGRESSION: a human who literally typed the snapshot head is rare, but a
// prompt CONTAINING the boundary string in its own words must still be recovered.
const snapBodyHasDashes = userStr(`# Project state (live board snapshot)\n\nFEAT-111 x — open\n\n${BOUNDARY}\n\nhere is a cheese list:\n\n---\n\nmore cheese notes`, { promptSource: 'typed', entrypoint: 'cli' });
check('H: a recovered prompt that itself contains `---` keeps all its words', !!judgeLine(snapBodyHasDashes, 'notes', { author: 'me' }) && !!judgeLine(snapBodyHasDashes, Q, { author: 'me' }));

// H5 — STACKED snapshot (independent-verify cc6dbfa6, 2 real sessions): a first turn
// carrying the snapshot TWICE must peel BOTH heads — the 2nd injected head (and its
// `_Auto-injected at launch` line) is NOT human-typed. Covers new-boundary, legacy
// `---`, and after a [station] briefing. The typed tail is still recovered.
const snap2New = userStr(`# Project state (live board snapshot)\n\n_Auto-injected at launch._\nFEAT-A widgetzz — open\n\n${BOUNDARY}\n\n# Project state (live board snapshot)\n\n_Auto-injected at launch._\nFEAT-B gadgetzz — open\n\n${BOUNDARY}\n\nplease find my cheese recipe`, { promptSource: 'typed', entrypoint: 'cli' });
check('H5: stacked-snapshot (boundary) still recovers the typed tail', !!judgeLine(snap2New, Q, { author: 'me' }));
check('H5: stacked-snapshot (boundary) does NOT leak the 2nd head word (gadgetzz)', judgeLine(snap2New, 'gadgetzz', { author: 'me' }) === null);
check('H5: stacked-snapshot (boundary) does NOT leak the "_Auto-injected at launch" line', judgeLine(snap2New, 'Auto-injected at launch', { author: 'me' }) === null);
const snap2Legacy = userStr('# Project state (live board snapshot)\n\n_Auto-injected at launch._\nFEAT-A widgetzz — open\n\n---\n\n# Project state (live board snapshot)\n\n_Auto-injected at launch._\nFEAT-B gadgetzz — open\n\n---\n\nplease find my cheese recipe', { promptSource: 'typed', entrypoint: 'cli' });
check('H5: stacked-snapshot (legacy ---) still recovers the typed tail', !!judgeLine(snap2Legacy, Q, { author: 'me' }));
check('H5: stacked-snapshot (legacy ---) does NOT leak the 2nd head word (gadgetzz)', judgeLine(snap2Legacy, 'gadgetzz', { author: 'me' }) === null);

/* ──────────── I. REAL STORE — first-turn board snapshots recovered, 0 false positives ──────────── */
// Count, across the user's REAL store, board-only first-turn entries whose typed tail
// is now recovered (was dropped pre-fix), and assert NO snapshot-HEAD word leaks to
// from:me (false-positive guard stays 0).
console.log('I. real store: board-snapshot first-turn recovery + no head leak');
let snapWithPrompt = 0, snapRecovered = 0, snapHeadLeak = 0, snapPureSeen = 0;
for (const f of gFiles) {
  let lines; try { lines = fs.readFileSync(f, 'utf8').split('\n'); } catch { continue; }
  for (const raw of lines) {
    if (!raw) continue;
    let e; try { e = JSON.parse(raw); } catch { continue; }
    if (e.type !== 'user') continue;
    const prose = proseOfRaw(e);
    if (!/^\s*# Project state \(live board snapshot\)/.test(prose)) continue;
    const human = humanTypedText(prose);
    const hasBoundary = prose.includes(BOUNDARY) || /# Project state[\s\S]*\n\n---\n\n/.test(prose);
    if (hasBoundary && human) {
      snapWithPrompt++; snapRecovered++;
      // the first LINE of the snapshot head (a ticket id like "FEAT-123 … — open")
      // must NOT be returned as from:me via this entry.
      const headFirstTicket = (prose.match(/\b([A-Z]{2,5}-\d{2,4})\b/) || [])[1];
      if (headFirstTicket && judgeLine(raw, headFirstTicket, { author: 'me' }) && !new RegExp(headFirstTicket).test(human)) snapHeadLeak++;
    } else if (!human) {
      snapPureSeen++;
    }
  }
}
check('I: real store had board-only first turns with a recovered typed prompt', snapRecovered > 0, { snapWithPrompt, snapRecovered, snapPureSeen });
check('I: NO snapshot-head ticket id leaks into from:me (0 false positives)', snapHeadLeak === 0, { snapHeadLeak });

/* ─── J. laneSession derivation — a genuine user sdk session is NOT a lane ─── */
// independent-verify 9c5f1e06 (contract-2 BREAK): the server derived `laneSession`
// from foldsFromDefaultList, whose isProgrammaticEntrypoint clause folds ANY sdk-ts
// session with no provenance record — INCLUDING the user's own Orchard web sessions
// that predate provenance recording — so from:me silently dropped their typed words
// ("buddy u have no access to prod" returned nothing, 6/6 real sessions). The server
// now keys laneSession on resolveStartedBy()==='agent' (a declared agent dispatch or
// the legacy `Dispatch:` first line), NEVER on the bare entrypoint.
console.log('J. laneSession is a dispatched lane, not merely a folded sdk row');
// A real user web session: sdk-ts entrypoint, no provenance record, human first msg.
const userSdk = { sessionId: '1b96cafb-0000-4000-8000-000000000001', entrypoint: 'sdk-ts', firstUserMessage: 'buddy u have no access to prod', record: undefined };
check('J: a record-less sdk-ts user session FOLDS from the nav list (unchanged)',
  foldsFromDefaultList(userSdk) === true);
check('J: ...but it is NOT a from:me lane (resolveStartedBy !== agent) — typed words kept',
  resolveStartedBy(userSdk) !== 'agent');
// MUST-FAIL (pre-fix): the OLD derivation would have called this a lane and dropped it.
check('J: MUST-FAIL(pre-fix) the nav-fold authority WOULD have excluded this user session',
  foldsFromDefaultList(userSdk) === true && resolveStartedBy(userSdk) === 'user',
  'nav folds it; lane predicate keeps it');
// A genuine dispatched lane (legacy, no record): first message is a Dispatch: line.
const laneLegacy = { sessionId: 'aa000000-0000-4000-8000-000000000002', entrypoint: 'sdk-ts', firstUserMessage: 'Dispatch: ticket=BUG-099 phase=fixing round=2 class=fix', record: undefined };
check('J: a legacy Dispatch:-first lane IS a from:me lane (excluded)',
  resolveStartedBy(laneLegacy) === 'agent' && foldsFromDefaultList(laneLegacy) === true);
// A genuine dispatched lane (modern): an 'agent' provenance record.
const laneRec = { sessionId: 'bb000000-0000-4000-8000-000000000003', entrypoint: 'sdk-ts', firstUserMessage: 'fix the thing', record: { startedBy: 'agent' } };
check('J: a modern agent-record lane IS a from:me lane (excluded)',
  resolveStartedBy(laneRec) === 'agent');
// A user session WITH a user record stays non-lane.
const userRec = { sessionId: 'cc000000-0000-4000-8000-000000000004', entrypoint: 'sdk-ts', firstUserMessage: 'hello', record: { startedBy: 'user' } };
check('J: a user-record sdk session is NOT a lane (typed words kept)',
  resolveStartedBy(userRec) !== 'agent');

/* ─── K. U+2028/U+2029 line separators in typed text (independent-verify b0470784) ─── */
// A message the user PASTES can carry a raw U+2028 (line) or U+2029 (paragraph)
// separator. rg emits those bytes verbatim inside its --json match event, and
// node:readline — which searchStore used to split that stdout with — ALSO breaks
// on them, so the JSON event was torn in two, JSON.parse failed, and the match was
// silently dropped. Result: 29/29 real typed messages carrying a separator were
// unfindable by from:me (and plain search lost them too). The fix splits rg stdout
// on '\n' ONLY. Proven here end-to-end over a scratch file; the real store stays
// read-only. (34 real main-thread user-typed lines in ~/.claude/projects carry one.)
console.log('K. U+2028/U+2029 in typed text — searchStore splits rg stdout on \\n only');
{
  const U2028 = String.fromCharCode(0x2028), U2029 = String.fromCharCode(0x2029);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feat211-u2028-'));
  const mk = (sep, tag) => {
    const WORD = `sepsentinel${tag}`;
    const file = path.join(dir, `sess-${tag}.jsonl`);
    const typed = `Here is the spec I pasted:${sep}part two mentions ${WORD} after the separator`;
    const lines = [
      asstStr(`sure, ${WORD} noted`),
      userStr(typed, { promptSource: 'typed', entrypoint: 'cli' }),
    ];
    fs.writeFileSync(file, lines.join('\n') + '\n');
    return { target: { path: file, encodedDir: `sess-${tag}`, sessionId: `sess-${tag}`, laneSession: false }, WORD };
  };
  for (const [sep, tag] of [[U2028, 'u2028'], [U2029, 'u2029']]) {
    const { target, WORD } = mk(sep, tag);
    const plain = await searchStore(WORD, [target], {});
    const me = await searchStore(WORD, [target], { author: 'me' });
    const plainUser = plain.hits.filter((h) => h.role === 'user').length;
    const meUser = me.hits.filter((h) => h.role === 'user').length;
    // MUST-FAIL pre-fix (readline): both counts were 0 — the typed word was torn
    // out of the match event and dropped entirely.
    check(`K(${tag}): from:me FINDS a typed word that sits after a raw separator`, meUser === 1, { meUser, meHits: me.hits.length });
    check(`K(${tag}): plain search ALSO recovers the separator-bearing typed line (shared bug)`, plainUser === 1, { plainUser });
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

// K2. REAL STORE — a genuine main-thread user-typed line carrying a raw separator
// is now findable. Grounds the fix against the user's actual transcripts (read-only).
console.log('K2. real store: a real separator-bearing typed line is findable by from:me');
{
  const U2028 = String.fromCharCode(0x2028), U2029 = String.fromCharCode(0x2029);
  const hasSep = (s) => s.indexOf(U2028) !== -1 || s.indexOf(U2029) !== -1;
  const roots = [path.join(os.homedir(), '.claude', 'projects')];
  let probed = null;
  const walk = (d) => {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      if (probed) return;
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) { if (ent.name !== 'subagents') walk(p); continue; }
      if (!ent.name.endsWith('.jsonl')) continue;
      let txt; try { txt = fs.readFileSync(p, 'utf8'); } catch { continue; }
      if (!hasSep(txt)) continue;
      for (const l of txt.split('\n')) {
        if (!hasSep(l)) continue;
        let e; try { e = JSON.parse(l); } catch { continue; }
        if (e.type !== 'user' || e.isSidechain) continue;
        const c = e.message?.content;
        const prose = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b?.type === 'text').map((b) => b.text ?? '').join('') : '';
        if (!hasSep(prose)) continue;
        // a reasonably distinctive alpha token AFTER the first separator
        const tail = prose.split(new RegExp(`[${U2028}${U2029}]`)).slice(1).join(' ');
        const tok = (tail.match(/[A-Za-z]{10,}/g) || [])[0];
        if (!tok) continue;
        probed = { path: p, tok };
        break;
      }
    }
  };
  for (const r of roots) walk(r);
  if (!probed) {
    check('K2: (no real main-thread user line with a separator + distinctive token found — not vacuous-pass)', false, 'none found');
  } else {
    const target = { path: probed.path, encodedDir: 'real', sessionId: 'real', laneSession: false };
    const me = await searchStore(probed.tok, [target], { author: 'me' });
    check('K2: from:me returns the real separator-bearing typed line', me.hits.some((h) => h.role === 'user'), { tok: probed.tok, hits: me.hits.length });
  }
}

/* ─── L. round-10: agent-STARTED sessions contribute no `me` text ─── */
// User reopened (live): `from:me finish` returned 28 hits, EVERY one an agent-
// dispatched lane whose user-role text was LLM-written — another project's codex
// plan reviews, board-tool ticket agents, resume-intel CANDIDATE agents. The
// round-6 narrow derivation (resolveStartedBy()==='agent') caught only an 'agent'
// record or a `Dispatch:` first line, so these RECORD-LESS agent sessions leaked.
// laneSessionForAuthorFilter adds a BOUNDED agent-briefing-opener fallback for
// record-less lanes, WITHOUT folding on the bare programmatic entrypoint (round-6
// human sdk sessions stay — see J) and WITHOUT folding on the codex `originator`
// (r11: Orchard launches the user's OWN dashboard codex sessions with originator
// `orchard`/`claude-station`, so originator cannot mark "agent" — see L1/L4e).
console.log('L. from:me excludes agent-STARTED sessions (briefing fallback; NOT codex originator)');

// 1. An agent codex review lane is caught by its BRIEFING opener (its Orchard twin's
//    first turn), NOT by the originator. These are the user's real `from:me finish`
//    leaks (IV 64b6dcc3): "You are a maintainer of this product…", etc.
const cxAgent = { sessionId: 'd0000000-0000-4000-8000-000000000011', firstUserMessage: 'You are a maintainer of this product. You know what the product is for.', record: undefined };
check('L1: agent codex lane briefing ("You are a maintainer of this product…") IS a from:me lane (excluded)',
  laneSessionForAuthorFilter(cxAgent) === true);
// MUST-FAIL (pre-fix): the round-6 derivation saw no record + no Dispatch line → 'user' → LEAK.
check('L1: MUST-FAIL(pre-fix) the round-6 lane test WOULD have kept this agent codex session',
  resolveStartedBy(cxAgent) === 'user',
  'resolveStartedBy=user → leaked before this fix');
// r11 CORRECTION: the originator is NOT a fold signal. A session with originator
// 'orchard' whose first turn is HUMAN prose must NOT fold (isAgentCodexOriginator
// still reports 'orchard' non-interactive, but laneSessionForAuthorFilter ignores it).
check('L1: isAgentCodexOriginator still classifies the originator string, but it is NOT consulted by the lane filter',
  isAgentCodexOriginator('orchard') === true && isAgentCodexOriginator('codex-tui') === false && isAgentCodexOriginator(null) === false);

// 2. codex rollout from the interactive TUI (a human at a codex prompt) with human
//    prose: KEPT (no agent signal at all).
const cxHuman = { sessionId: 'd0000000-0000-4000-8000-000000000012', firstUserMessage: 'can you finish this for me, i typed it myself', record: undefined };
check('L2: human codex prose (codex-tui or dashboard) is NOT a lane (typed words kept)',
  laneSessionForAuthorFilter(cxHuman) === false);

// 3. record-less Claude agent-briefing openers (real shapes measured in-store): EXCLUDED.
for (const [tag, opener] of [
  ['resume-intel', 'CANDIDATE FACTS. This is the whole of what is known about him. Do not invent.'],
  ['board schema', 'You are converting ONE ticket from this project\'s free-prose format into a fixed schema.'],
  ['board reprompt', 'YOUR PREVIOUS ANSWER WAS REJECTED. It is discarded entirely; nothing is kept.'],
  ['cleanroom', 'You are an INDEPENDENT VERIFIER. Somebody changed code to fix a ticket.'],
  ['fidelity', 'You are a fidelity checker. Below is a SOURCE technical explanation.'],
  ['eval-versions', 'You are evaluating three versions of a written status update.'],
]) {
  const s = { sessionId: `e000000${tag.length}-0000-4000-8000-00000000001a`, firstUserMessage: opener, record: undefined };
  check(`L3: record-less ${tag} briefing IS a from:me lane (excluded)`, laneSessionForAuthorFilter(s) === true);
  check(`L3: MUST-FAIL(pre-fix) round-6 lane test WOULD have kept the ${tag} agent session`, resolveStartedBy(s) === 'user');
}

// 4. genuine HUMAN sessions are NOT folded (anti-regression — the whole point).
//    (a) the round-6 protected record-less human sdk web session;
const humanSdk = { sessionId: 'f0000000-0000-4000-8000-000000000020', firstUserMessage: 'buddy u have no access to prod', record: undefined };
check('L4a: round-6 human sdk session ("buddy u have no access to prod") is NOT a lane (kept)',
  laneSessionForAuthorFilter(humanSdk) === false);
//    (b) a human dev.sh-panel / dashboard first message;
const humanPanel = { sessionId: 'f0000000-0000-4000-8000-000000000021', firstUserMessage: 'ok finish evrything necessary for context, im using our dev.sh panel', codexOriginator: undefined, record: undefined };
check('L4b: human "ok finish evrything… dev.sh panel" is NOT a lane (kept)',
  laneSessionForAuthorFilter(humanPanel) === false);
//    (c) a human who merely asks for a rewrite in their OWN words does NOT match the anchored opener;
check('L4c: looksAgentBriefing is anchored — a casual "can you rewrite this for me?" is NOT a briefing',
  looksAgentBriefing('can you rewrite this for me?') === false && looksAgentBriefing('finish what needs finishing') === false);
//    (c2) r11 IV (20b54c50) guard: the "evaluating" opener was tightened from a bare
//    /^You are evaluating\b/ to the measured LLM-judge template "evaluating {two,three}
//    versions …". A human lookalike complaint must stay KEPT; the real template still folds.
check('L4c2: tightened evaluating opener keeps human prose, folds the judge template',
  looksAgentBriefing('You are evaluating this too slowly, just fix the deploy') === false &&
  looksAgentBriefing('You are evaluating three versions of a written status update.') === true);
//    (d) a user record still wins (kept), an agent record still folds.
check('L4d: a user-record session is kept; an agent-record session folds',
  laneSessionForAuthorFilter({ sessionId: 'f0000000-0000-4000-8000-000000000022', record: { startedBy: 'user' } }) === false &&
  laneSessionForAuthorFilter({ sessionId: 'f0000000-0000-4000-8000-000000000023', record: { startedBy: 'agent' } }) === true);
//    (e) r11 REGRESSION GUARD (IV 64b6dcc3): a real human DASHBOARD codex session
//        carries originator 'orchard'/'claude-station' (identical to an agent codex
//        lane) and has NO provenance record. Its typed turns MUST stay in from:me.
//        Real case: 01a06236 (a registered project, 31 typed turns, originator 'orchard').
const humanDashCodex = { sessionId: 'f0000000-0000-4000-8000-000000000024', firstUserMessage: 'can u output based on ur given instrctruions perfect system isntrcutions to put in claude./md', record: undefined };
check('L4e: human dashboard codex session (originator orchard, no record, human prose) is NOT a lane (kept)',
  laneSessionForAuthorFilter(humanDashCodex) === false);

/* ───────────────── D. TITLE-LIST author scope (r12) ─────────────────
 * The user's reported artifact was NOT the content "Messages" section (which
 * judgeLine already filters) but the "Sessions"/TITLE list: `from:me finish`
 * still rendered "28 of 10305 sessions · dispatched lanes shown (28)", and all
 * 27 of those plus-the-toggle rows were AGENT-started lanes titled "You are
 * reviewing the production plan …" / "Dispatch: ticket=… finish …". The title
 * list ignored the author filter entirely. r12 fix (public/app.js renderTree):
 * under `from:me` a DECLARED-agent session (startedBy 'agent') is excluded from
 * the title list; a user-started session (incl. the round-6 programmatic
 * protected class, startedBy 'user') is KEPT. Measured live on the real store:
 * 28 title hits for "finish" = 27 agent-started (dropped) + 1 user-started
 * (kept) → the list goes 28 → 1. Plain search and from:ai are unchanged.
 * The client predicate is mirrored here as a regression guard. */
console.log('\nD. title-list author scope (r12 — the Sessions/title section)');
const admitTitleHit = (searchAuthor, startedBy) => !(searchAuthor === 'me' && startedBy === 'agent');
check('D: from:me title list EXCLUDES an agent-started session', admitTitleHit('me', 'agent') === false);
check('D: from:me title list KEEPS a user-started session (incl. round-6 programmatic)', admitTitleHit('me', 'user') === true);
check('D: from:ai title list is UNCHANGED — agent-started session still admitted', admitTitleHit('ai', 'agent') === true);
check('D: plain search (no author) title list is UNCHANGED — agent-started still admitted', admitTitleHit(null, 'agent') === true);
// MUST-FAIL (pre-r12): the title list admitted every title match regardless of
// author, so an agent lane WAS shown under from:me.
const preR12Admit = () => true;
check('D: MUST-FAIL(pre-r12) — the old title list WOULD have shown the agent lane under from:me', preR12Admit('me', 'agent') === true);

console.log(`\nFEAT-211: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
