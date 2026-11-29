#!/usr/bin/env node
/**
 * verify-feat-218-chat-answer.mjs — FEAT-218: a decision the user STATED IN CHAT lands on the
 * board through the one answer writer, cited as {session, message uuid, span}; an agent cannot
 * turn its own words (or a transcript line) into the user's answer.
 *
 * Runs against REAL artifacts, read-only: the real session transcript (6c9de2c9…, where the
 * user typed "215 yes" and "023 park , tailscale works"), the real critique-dispatch transcript
 * (e78f184f…, whose agent prompt contains "215 yes"), and a scratch COPY of this worktree's
 * board. Everything written goes to a scratch dir (CLAUDE_STATION_DATA is forced there before
 * any server module loads, so the live sealed stores are never touched).
 *
 *   node scripts/verify-feat-218-chat-answer.mjs            # the suite
 *   node scripts/verify-feat-218-chat-answer.mjs --pre      # must-FAIL proof vs the pre-change
 *                                                           # mechanism (transcript-only trust)
 * Exit 0 = every check passed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'feat218-verify-'));
process.env.CLAUDE_STATION_DATA = path.join(SCRATCH, 'data');
fs.mkdirSync(process.env.CLAUDE_STATION_DATA, { recursive: true });

const SID = '6c9de2c9-b1d8-44c7-9bcc-8ba5a6934ed0';
const U215 = '9e5fc8a6-19fd-4ae5-8a33-47f5ce8a2688';
const U023 = '9eb8a69a-6937-4b5a-a69a-90143e42e6af';
const CRIT_SID = 'e78f184f-3573-4ea1-9ecd-314daad3057b';
const CRIT_UUID = '0b0bc125-12db-44ca-bd59-88a68510e551'; // the agent's dispatch prompt: contains "215 yes"

const cc = await import(path.join(REPO, 'scripts/lib/closure-contract.mjs'));
const led = await import(path.join(REPO, 'scripts/lib/chat-ledger.mjs'));

let pass = 0; let fail = 0;
const check = (name, ok, detail = '') => { if (ok) pass++; else fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`); };

const realFile = cc.locateSessionTranscripts(SID)[0];
const realCwd = (() => { for (const l of fs.readFileSync(realFile, 'utf8').split('\n')) { try { const j = JSON.parse(l); if (j.cwd) return j.cwd; } catch { /* torn */ } } return null; })();
const critFile = cc.locateSessionTranscripts(CRIT_SID)[0];
if (!realFile || !critFile) { console.log(`SKIP-FAIL: real transcripts not found (${!!realFile}, ${!!critFile})`); process.exit(2); }

if (process.argv.includes('--pre')) {
  // The pre-change trust source is the transcript: closure-contract's userMessages() treats every
  // user-typed entry as the user's words. It cannot tell an agent's dispatch prompt (or a line
  // appended by hand) from the user. This MUST show the hole the ledger closes.
  const crit = cc.userMessages(critFile).find((m) => m.uuid === CRIT_UUID);
  check('pre: the transcript classifies the agent dispatch prompt as user-typed', !!crit && crit.text.includes('215 yes'));
  const forged = path.join(SCRATCH, 'forged', path.basename(path.dirname(realFile)));
  fs.mkdirSync(forged, { recursive: true });
  const f = path.join(forged, `${SID}.jsonl`);
  fs.copyFileSync(realFile, f);
  const fu = '11111111-2222-4333-8444-555555555555';
  fs.appendFileSync(f, `${JSON.stringify({ type: 'user', uuid: fu, sessionId: SID, cwd: realCwd, entrypoint: 'sdk-ts', timestamp: new Date().toISOString(), message: { role: 'user', content: '215 B' } })}\n`);
  check('pre: a hand-appended transcript line reads as the user\'s words', !!cc.userMessages(f).find((m) => m.uuid === fu));
  console.log(`\npre-change mechanism: ${pass} hole(s) shown, ${fail} not shown (both shown = the must-FAIL holds)`);
  process.exit(fail ? 1 : 0);
}

const tickets = await import(path.join(REPO, 'src/server/tickets.ts'));
const outbox = await import(path.join(REPO, 'src/server/outbox.ts'));

// A scratch host whose board is a copy of this worktree's board; each decision file's mtime
// is set to the git-derived "established" time so the stale check sees the real history.
const host = path.join(SCRATCH, 'host');
// The worktree's board; a clean-room copy has none, so fall back to the Orchard checkout's
// (read-only: it is only COPIED into scratch; its history dates the decisions).
const realBoard = [path.join(REPO, 'docs/bugs'), process.env.ORCHARD_HOME && path.join(process.env.ORCHARD_HOME, 'docs/bugs'), path.join(os.homedir(), 'projects/orchard/docs/bugs')]
  .find((d) => d && fs.existsSync(path.join(d, 'INDEX.md')));
if (!realBoard) { console.log('SKIP-FAIL: no board to copy (worktree, $ORCHARD_HOME, ~/projects/orchard)'); process.exit(2); }
console.log(`info  board copied from ${realBoard.replace(os.homedir(), '~')}`);
fs.cpSync(realBoard, path.join(host, 'docs/bugs'), { recursive: true });
const pick = (prefix) => fs.readdirSync(realBoard).find((n) => n.startsWith(`${prefix}-`) && n.endsWith('.md'));
// The live board has since RECORDED these two chat answers (2026-11-29). The suite replays them
// from an unanswered state, so the scratch copy drops the chat answers (typed entry + its
// "via chat" Activity-log entry). The decision itself — and so its decisionKey — is untouched.
const schema = await import(path.join(REPO, 'scripts/lib/ticket-schema.mjs'));
const lt0 = await import(path.join(REPO, 'scripts/lib/leak-tokens.mjs'));
const resetToUnanswered = (id) => {
  const f = path.join(host, 'docs/bugs', pick(id));
  const md = fs.readFileSync(f, 'utf8');
  const p = schema.parseTicket(md, { mode: 'auto' });
  const ans = p.record?.decision?.answers;
  if (!Array.isArray(ans) || !ans.some((a) => a.chat_ref)) return;
  const record = { ...p.record, decision: { ...p.record.decision, answers: ans.filter((a) => !a.chat_ref) } };
  const body = schema.extractTicketBlock(md).body.replace(/\n### [^\n]*you \(answer · via chat[^\n]*\n[\s\S]*?(?=\n### |$)/g, '');
  fs.writeFileSync(f, schema.formatTicket(record, body));
  console.log(`info  ${id}: scratch copy reset to unanswered (the live board already holds its chat answer)`);
};
for (const id of ['FEAT-215', 'FEAT-023']) resetToUnanswered(id);
for (const id of ['FEAT-215', 'FEAT-023']) {
  const n = pick(id);
  const t = tickets.decisionEstablishedAt(path.join(realBoard, n), (await import(path.join(REPO, 'src/server/board.ts'))).decisionKey(fs.readFileSync(path.join(realBoard, n), 'utf8'))) / 1000;
  fs.utimesSync(path.join(host, 'docs/bugs', n), t, t);
  console.log(`info  ${id} decision established ${new Date(t * 1000).toISOString()} (git)`);
}
const dd = process.env.CLAUDE_STATION_DATA;
// r8: the session must have run in the ticket's project. The scratch host is a COPY of the
// board, so the route is told the real project path — the cwd the real session recorded.
const ans = (id, uuid, span, sid = SID, o = {}) => {
  try { return tickets.chatAnswerTicket(host, id, { session: sid, uuid, span }, { dataDir: dd, projectPath: realCwd, ...o }); } catch (e) { return { ok: false, code: `throw:${e.status ?? ''}`, error: e.message }; }
};
const code = (r) => (r.ok ? `ok ${r.answer?.chose?.key}` : r.code);

// ── Seed: only the named list ────────────────────────────────────────────────────────
const s1 = led.seedChatLedger(dd, SID, U215);
const s2 = led.seedChatLedger(dd, SID, U023);
check('seed: "215 yes" seeded from the real transcript', s1.ok && !s1.already, JSON.stringify(s1.ok ? { via: s1.entry?.via, origin: s1.entry?.origin } : s1));
check('seed: "023 park , tailscale works" seeded', s2.ok && !s2.already);
check('seed: idempotent re-run', led.seedChatLedger(dd, SID, U215).already === true);
const notSeed = led.seedChatLedger(dd, CRIT_SID, CRIT_UUID);
check('must-FAIL seed: an unlisted uuid (the agent dispatch prompt) is refused', !notSeed.ok && notSeed.code === 'not-a-seed', notSeed.code);
const realUsers = cc.userMessages(realFile);
const otherUser = realUsers.find((m) => m.uuid !== U215 && m.uuid !== U023);
const ns2 = led.seedChatLedger(dd, SID, otherUser.uuid);
check('must-FAIL seed: an unlisted REAL user message of the same session is refused', !ns2.ok && ns2.code === 'not-a-seed', ns2.code);
const seededEntries = led.readChatLedger(dd, SID);
// r7: the refusal rows below append later messages naming 215 to this session's ledger, which
// (correctly) supersede the seeds; the positive section restores the seeded-only ledger.
const seededLedger = fs.readFileSync(led.ledgerFile(dd, SID), 'utf8');
check('seed: entries tagged origin seed with reason + quote, at = transcript time', seededEntries.every((e) => e.origin === 'seed' && e.reason && e.quote && e.via === 'seed' && e.seeded_at && e.at !== e.seeded_at));

// ── Refusals (before the positive writes, so already-answered does not mask them) ───────
let r = ans('FEAT-215', CRIT_UUID, '215 yes', CRIT_SID);
check('must-FAIL: the real dispatch transcript\'s "215 yes" (an agent prompt) → not-in-ledger', r.code === 'not-in-ledger', code(r));
// a hand-appended transcript line, with a scratch transcript root
const froot = path.join(SCRATCH, 'roots', 'projects');
const fdir = path.join(froot, path.basename(path.dirname(realFile)));
fs.mkdirSync(fdir, { recursive: true });
const ff = path.join(fdir, `${SID}.jsonl`);
fs.copyFileSync(realFile, ff);
const FORGED = '11111111-2222-4333-8444-555555555555';
fs.appendFileSync(ff, `${JSON.stringify({ type: 'user', uuid: FORGED, sessionId: SID, cwd: realCwd, entrypoint: 'sdk-ts', timestamp: new Date().toISOString(), message: { role: 'user', content: '215 B' } })}\n`);
r = ans('FEAT-215', FORGED, '215 B', SID, { roots: [path.join(SCRATCH, 'roots')] });
check('must-FAIL: a hand-appended transcript line → not-in-ledger', r.code === 'not-in-ledger', code(r));
r = ans('FEAT-215', U215, '215 B');
check('must-FAIL: span not in the ledgered message → span-mismatch', r.code === 'span-mismatch', code(r));
r = ans('FEAT-215', '22222222-3333-4444-8555-666666666666', '215 yes');
check('must-FAIL: a non-ledger uuid → not-in-ledger', r.code === 'not-in-ledger', code(r));
const toolTurn = (() => { for (const l of fs.readFileSync(realFile, 'utf8').split('\n')) { try { const d = JSON.parse(l); if (d.type === 'user' && d.toolUseResult !== undefined && d.uuid) return d.uuid; } catch { /* torn */ } } return null; })();
r = ans('FEAT-215', toolTurn, '215 yes');
check('must-FAIL: a non-user (tool_result) turn of the real session → not-in-ledger', !!toolTurn && r.code === 'not-in-ledger', code(r));
r = ans('FEAT-213', U215, '215 yes');
check('must-FAIL: another ticket cites "215 yes" → refused', !r.ok, code(r));
r = ans('FEAT-215', U215, '');
check('must-FAIL: empty span → no-span', r.code === 'no-span', code(r));
r = ans('FEAT-215', 'not-a-uuid', '215 yes');
check('must-FAIL: malformed ref → bad-ref', r.code === 'bad-ref', code(r));

// Ledger entries that do not exist in the user's transcript / are stale / say no or maybe.
// These are written to the scratch ledger directly (as a ledger-writing bug would) to prove the
// later layers hold on their own.
const L = (uuid, text, at = new Date().toISOString()) => led.appendChatLedger(dd, { session: SID, uuid, text, via: 'composer', at });
const realLater = realUsers.filter((m) => m.uuid !== U215 && m.uuid !== U023).slice(-1)[0];
L(realLater.uuid, '215 yes');
r = ans('FEAT-215', realLater.uuid, '215 yes');
check('must-FAIL: ledger says "215 yes" but the delivered transcript message does not → transcript-mismatch', r.code === 'transcript-mismatch', code(r));
// r4, through the real route (the scratch board): another number
// must be ONE other ticket's clean answer. Synthetic messages: appended to the scratch
// transcript copy and the scratch ledger together (as a delivered composer send would be).
for (const [u, text, label] of [
  ['55555555-6666-4777-8888-999999999991', '215 yes 2 caveats', '"215 yes 2 caveats" (2 names no open decision)'],
  ['55555555-6666-4777-8888-999999999992', '215 yes 023 keep building', '"215 yes 023 keep building" (023 found, its words ambiguous)'],
]) {
  fs.appendFileSync(ff, `${JSON.stringify({ type: 'user', uuid: u, sessionId: SID, cwd: realCwd, entrypoint: 'sdk-ts', timestamp: new Date().toISOString(), message: { role: 'user', content: text } })}\n`);
  L(u, text);
  r = ans('FEAT-215', u, '215 yes', SID, { roots: [path.join(SCRATCH, 'roots')] });
  check(`must-FAIL (route): ${label} → refused (not-strict)`, r.code === 'not-strict', code(r));
}
// r6: a queued batch whose FIRST row was queued before the current decision is stale, even
// if a later row came after it (the clean-room's queued-before-a-recommendation-change case).
{
  const u = '55555555-6666-4777-8888-999999999997';
  fs.appendFileSync(ff, `${JSON.stringify({ type: 'user', uuid: u, sessionId: SID, cwd: realCwd, entrypoint: 'sdk-ts', timestamp: new Date().toISOString(), message: { role: 'user', content: '023 park\n\n215 yes' } })}\n`);
  led.appendChatLedger(dd, { session: SID, uuid: u, text: '023 park', via: 'queued', at: '2026-01-01T00:00:00.000Z' });
  led.appendChatLedger(dd, { session: SID, uuid: u, text: '215 yes', via: 'queued' });
  r = ans('FEAT-215', u, '215 yes', SID, { roots: [path.join(SCRATCH, 'roots')] });
  check('must-FAIL (route) r6: a batch whose first row was queued before the decision → stale', r.code === 'stale', code(r));
}
// r5: a queued batch is ONE delivered message, ledgered one entry per row under the delivered
// uuid (outbox.ts delivered branch). A later row that retracts, contradicts or conditions the
// answer refuses it — the clean-room verifier's cases (run mx1gzsd0-db6dccae).
for (const [i, rows, label] of [
  [3, ['215 yes', 'wait no, hold off on 215, i need to think'], 'batch "215 yes" + "wait no, hold off …"'],
  [4, ['215 yes', '215 B'], 'batch "215 yes" + "215 B" (contradiction)'],
  [5, ['215 yes', 'if tailscale works'], 'batch "215 yes" + "if tailscale works"'],
  [6, ['215 yes', 'actually scrap that, no'], 'batch "215 yes" + "actually scrap that, no"'],
]) {
  const u = `55555555-6666-4777-8888-99999999999${i}`;
  fs.appendFileSync(ff, `${JSON.stringify({ type: 'user', uuid: u, sessionId: SID, cwd: realCwd, entrypoint: 'sdk-ts', timestamp: new Date().toISOString(), message: { role: 'user', content: rows.join('\n\n') } })}\n`);
  for (const t of rows) led.appendChatLedger(dd, { session: SID, uuid: u, text: t, via: 'queued' });
  r = ans('FEAT-215', u, '215 yes', SID, { roots: [path.join(SCRATCH, 'roots')] });
  check(`must-FAIL (route): ${label} → refused`, !r.ok && !/^throw/.test(r.code), code(r));
}
// realistic: the message IS in the transcript (else transcript-mismatch masks the stale check)
fs.appendFileSync(ff, `${JSON.stringify({ type: 'user', uuid: '33333333-4444-4555-8666-777777777777', sessionId: SID, cwd: realCwd, entrypoint: 'sdk-ts', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: '215 yes' } })}\n`);
L('33333333-4444-4555-8666-777777777777', '215 yes', '2026-01-01T00:00:00.000Z');
r = ans('FEAT-215', '33333333-4444-4555-8666-777777777777', '215 yes', SID, { roots: [path.join(SCRATCH, 'roots')] });
check('must-FAIL: a ledger entry older than the current decision → stale', r.code === 'stale', code(r));

// Option resolution on the real FEAT-215 / FEAT-023 records (clause-level; ledger text is the source).
const { parseTicket } = await import(path.join(REPO, 'scripts/lib/ticket-schema.mjs'));
const decisionOf = (id) => { const md = fs.readFileSync(path.join(host, 'docs/bugs', pick(id)), 'utf8'); return parseTicket(md, { file: pick(id), mode: 'auto' }).record.decision; };
const D215 = decisionOf('FEAT-215'); const D023 = decisionOf('FEAT-023');
// r8 RESCOPE: the WHOLE message must be exactly "<ticket> <letter|yes|keyword>" (strictAnswer).
// Every earlier round's rows stay as regressions; every r1–r7 "control" that the strict
// grammar no longer reads (two tickets, bullets, "!", "go ahead", "keep it parked") is now
// expected REFUSED — refusing to the card is the rescope's deliberate cost.
const res = (text, span, id, d) => {
  if (!led.strictAnswer) { const c = led.clauseOf(text, span, id); if (c.code) return c.code; const r = led.resolveChatOption(c.clause, id, d, text); return r.ok ? r.key : r.code; } // grades the r7 parser (must-FAIL run)
  const r = led.strictAnswer(text, id, d); return r.ok ? r.key : r.code;
};
// Every non-answer below MUST be refused. The r2 rows are the clean-room verifier's adversarial
// list (run mx1gdohk-017a2dc8: r1 accepted 16 of 18) plus close variants, kept as regressions.
for (const [text, span, id, d, want, label] of [
  ['yes', 'yes', 'FEAT-215', D215, 'not-strict', 'bare "yes" names no ticket'],
  ['215 no', '215 no', 'FEAT-215', D215, 'refused', '"215 no"'],
  ['not sure 215 yes', '215 yes', 'FEAT-215', D215, 'refused', '"not sure 215 yes" (qualifier outside the span)'],
  ['215 yes if tailscale works', '215 yes', 'FEAT-215', D215, 'refused', '"215 yes if …"'],
  ['215 yes?', '215 yes', 'FEAT-215', D215, 'refused', '"215 yes?"'],
  ['023 keep building', '023 keep building', 'FEAT-023', D023, 'refused', 'ambiguous "023 keep building"'],
  ["215 can't say yes yet", "215 can't say yes", 'FEAT-215', D215, 'refused', 'r2 negated "215 can\'t say yes yet"'],
  ['215 cannot approve this', '215 cannot approve', 'FEAT-215', D215, 'refused', 'r2 negated "215 cannot approve this"'],
  ["215 isn't ok", "215 isn't ok", 'FEAT-215', D215, 'refused', 'r2 negated "215 isn\'t ok"'],
  ["215 won't accept that", "215 won't accept", 'FEAT-215', D215, 'refused', 'r2 negated "215 won\'t accept that"'],
  ['215 wont accept that', '215 wont accept', 'FEAT-215', D215, 'refused', 'r2 negated, no apostrophe'],
  ['215 yes when tailscale works', '215 yes', 'FEAT-215', D215, 'refused', 'r2 conditional "when"'],
  ['215 yes once the tests pass', '215 yes', 'FEAT-215', D215, 'refused', 'r2 conditional "once"'],
  ['215 yes assuming it is cheap', '215 yes', 'FEAT-215', D215, 'refused', 'r2 conditional "assuming"'],
  ['215 yes only after 023 is done', '215 yes', 'FEAT-215', D215, 'refused', 'r2 conditional "only after"'],
  ['215 yes provided it is cheap', '215 yes', 'FEAT-215', D215, 'refused', 'r2 conditional "provided"'],
  ['should 215 be yes', '215 be yes', 'FEAT-215', D215, 'refused', 'r2 question without "?" (word before the ticket)'],
  ['what happens with 215 yes', '215 yes', 'FEAT-215', D215, 'refused', 'r2 question without "?"'],
  ['215 yes\nactually scrap that, no, i need to think', '215 yes', 'FEAT-215', D215, 'refused', 'r2 retracted on the next line'],
  ['is the answer for this one\n215 yes\nor did i misread', '215 yes', 'FEAT-215', D215, 'refused', 'r2 question across lines'],
  ['215 avoid parking', '215 avoid parking', 'FEAT-215', D215, 'refused', 'r2 negated label word "avoid parking"'],
  ['023 avoid parking', '023 avoid parking', 'FEAT-023', D023, 'refused', 'r2 negated label word on 023'],
  ['023 against parking it', '023 against parking', 'FEAT-023', D023, 'refused', 'r2 negated label word "against parking"'],
  ['215 A is wrong', '215 A', 'FEAT-215', D215, 'refused', 'r2 rejected letter "215 A is wrong"'],
  ['215 hate option A', '215 hate option A', 'FEAT-215', D215, 'refused', 'r2 rejected letter "hate option A"'],
  ['215 yes because it is cheaper', '215 yes', 'FEAT-215', D215, 'refused', 'r2 trailing words after the answer, no punctuation'],
  ['you wrote 215 yes somewhere, i never said that', '215 yes', 'FEAT-215', D215, 'refused', 'r2 attributed to someone else'],
  ['215 yes 023 park', '023 park', 'FEAT-023', D023, 'refused', 'r8 now refused: ' + 'two tickets in one line: 023 clause excludes 215\'s "yes"'],
  // r10 (orchestrator): letters only. "yes" meant the recommendation at typing time, and a
  // recommendation landed by a later merge of an earlier commit made "215 yes" record B (IV mx1nxiis).
  ['215 yes', '215 yes', 'FEAT-215', D215, 'refused', 'r10 now refused: "215 yes" (no "yes" — answer it on the card)'],
  ['FEAT-215 yes', 'FEAT-215 yes', 'FEAT-215', D215, 'refused', 'r10 now refused: "FEAT-215 yes"'],
  ['215 a', '215 a', 'FEAT-215', D215, 'A', 'r10 control: "215 a"'],
  // r8 strict-grammar controls (accepted) and edges (refused).
  ['  215 A  ', '215 A', 'FEAT-215', D215, 'A', 'r8 control: trimmed, case-insensitive'],
  ['FEAT-215 b', 'FEAT-215 b', 'FEAT-215', D215, 'B', 'r8 control: "FEAT-215 b" (id + letter)'],
  ['215 B', '215 B', 'FEAT-215', D215, 'B', 'r8 control: "215 B"'],
  // r9 (orchestrator): NO keywords. r8's derived keywords recorded "215 hold" as B (IV mx1nc90u).
  ['215 hold', '215 hold', 'FEAT-215', D215, 'refused', 'r9 IV break: "215 hold" (prefix of label word "HOLDS")'],
  ['023 keep', '023 keep', 'FEAT-023', D023, 'refused', 'r9 IV break: "023 keep" (label word of "Keep it parked")'],
  ['023 park', '023 park', 'FEAT-023', D023, 'refused', 'r9 now refused: "023 park" (keywords dropped; only the named seed keeps it)'],
  ['23 build', '23 build', 'FEAT-023', D023, 'refused', 'r9 now refused: "23 build"'],
  ['215 contract', '215 contract', 'FEAT-215', D215, 'refused', 'r9 now refused: "215 contract"'],
  ['023 a', '023 a', 'FEAT-023', D023, 'A', 'r9 control: "023 a" (letter)'],
  ['23 B', '23 B', 'FEAT-023', D023, 'B', 'r9 control: "23 B" (unpadded number + letter)'],
  ['BUG-215 a', 'BUG-215 a', 'FEAT-215', D215, 'no-ticket', 'r8 another prefix names another ticket'],
  ['215 z', '215 z', 'FEAT-215', D215, 'no-option', 'r8 a letter that is no option'],
  ['215 it', '215 it', 'FEAT-215', D215, 'not-strict', 'r8 a short non-keyword'],
  ['215 ok', '215 ok', 'FEAT-215', D215, 'refused', 'r8 "ok" is not in the grammar (only "yes")'],
  ['215 approve', '215 approve', 'FEAT-215', D215, 'refused', 'r8 "approve" is not in the grammar'],
  ['215  a\n', '215 a', 'FEAT-215', D215, 'A', 'r8 control: surrounding/inner whitespace normalised'],
  ['215 yes\n215 B', '215 yes', 'FEAT-215', D215, 'refused', 'r8 two lines'],
  ['215 yes.', '215 yes', 'FEAT-215', D215, 'refused', 'r8 trailing period'],
  ['023 park , tailscale works', '023 park', 'FEAT-023', D023, 'refused', 'r8 now refused: ' + 'r3 a trailing reason refuses a NON-seed message (the named seed is graded on its reviewed answer)'],
  // r3 rows: the clean-room verifier's list (run mx1gkphf-86739890: r2 accepted 18 of 18).
  ['215 yes, as long as tailscale works', '215 yes', 'FEAT-215', D215, 'refused', 'r3 conditional after a comma "as long as"'],
  ['215 yes, subject to the tests passing', '215 yes', 'FEAT-215', D215, 'refused', 'r3 conditional "subject to"'],
  ['215 yes, given that 023 lands first', '215 yes', 'FEAT-215', D215, 'refused', 'r3 conditional "given that"'],
  ['215 ok, so long as it stays cheap', '215 ok', 'FEAT-215', D215, 'refused', 'r3 conditional "so long as"'],
  ['215 yes, i disagree with the recommendation', '215 yes', 'FEAT-215', D215, 'refused', 'r3 negated after a comma'],
  ['215 approve. i object to this', '215 approve', 'FEAT-215', D215, 'refused', 'r3 negated after a period'],
  ['215 yes, scratch that', '215 yes', 'FEAT-215', D215, 'refused', 'r3 retracted "scratch that"'],
  ['215 yes, just kidding', '215 yes', 'FEAT-215', D215, 'refused', 'r3 retracted "just kidding"'],
  ['215 yes, forget it', '215 yes', 'FEAT-215', D215, 'refused', 'r3 retracted "forget it"'],
  ['215 yes. on second thought B', '215 yes', 'FEAT-215', D215, 'refused', 'r3 retracted "on second thought B"'],
  ['215 yes, is that the right call', '215 yes', 'FEAT-215', D215, 'refused', 'r3 question without "?"'],
  ['215 ok, can you explain option B first', '215 ok', 'FEAT-215', D215, 'refused', 'r3 question "can you explain"'],
  ['215 ok, where is the plan for it', '215 ok', 'FEAT-215', D215, 'refused', 'r3 question "where is"'],
  ['215 yes, does that break anything', '215 yes', 'FEAT-215', D215, 'refused', 'r3 question "does that break"'],
  ['215 ok, let me read it first', '215 ok', 'FEAT-215', D215, 'refused', 'r3 acknowledgement, not an answer'],
  ['215 yes\n215 B', '215 yes', 'FEAT-215', D215, 'refused', 'r3 contradiction across lines'],
  ['215 yes. 215 B', '215 yes', 'FEAT-215', D215, 'refused', 'r3 contradiction after a period'],
  ['215 park, i disagree', '215 park', 'FEAT-215', D215, 'refused', 'r3 negated label'],
  ['215 yes, 215 yes', '215 yes', 'FEAT-215', D215, 'refused', 'r3 the same ticket twice (even agreeing)'],
  ['215 yes thanks for the detailed writeup today', '215 yes', 'FEAT-215', D215, 'refused', 'r3 a long tail with no punctuation'],
  ['215 yes, 023 park', '023 park', 'FEAT-023', D023, 'refused', 'r8 now refused: ' + 'r3 control: two answers in one message, comma-separated'],
  ['- 215 yes\n- 023 park', '215 yes', 'FEAT-215', D215, 'refused', 'r8 now refused: ' + 'r3 control: a bulleted answer list'],
  ['215 yes!', '215 yes', 'FEAT-215', D215, 'refused', 'r8 now refused: ' + 'r3 control: "215 yes!"'],
  // r4 rows: the clean-room verifier's list (run mx1gsgwk-44d6ede0: r3 mishandled 13 of 16).
  ['215 yes 1 condition', '215 yes', 'FEAT-215', D215, 'refused', 'r4 a count after the answer "1 condition"'],
  ['215 yes 2 caveats', '215 yes', 'FEAT-215', D215, 'refused', 'r4 "2 caveats"'],
  ['215 ok 3 questions first', '215 ok', 'FEAT-215', D215, 'refused', 'r4 "3 questions first"'],
  ['215 ok 1 question', '215 ok', 'FEAT-215', D215, 'refused', 'r4 "1 question"'],
  ['215 sure 1 sec', '215 sure', 'FEAT-215', D215, 'refused', 'r4 "1 sec"'],
  ['215 yes 0 chance', '215 yes', 'FEAT-215', D215, 'refused', 'r4 "0 chance"'],
  ['215 approve 0 of these', '215 approve', 'FEAT-215', D215, 'refused', 'r4 "0 of these"'],
  ['215 yes, 2 conditions apply', '215 yes', 'FEAT-215', D215, 'refused', 'r4 ", 2 conditions apply"'],
  ['215 ok, 1 sec reading', '215 ok', 'FEAT-215', D215, 'refused', 'r4 ", 1 sec reading"'],
  ['215 recommendation please', '215 recommendation please', 'FEAT-215', D215, 'refused', 'r4 asking for the recommendation'],
  ['215 yes\uFF1F', '215 yes', 'FEAT-215', D215, 'refused', 'r4 fullwidth question mark'],
  ['215 yes \u{1F44E}', '215 yes', 'FEAT-215', D215, 'refused', 'r4 thumbs-down emoji'],
  ['215 yes (jk)', '215 yes', 'FEAT-215', D215, 'refused', 'r4 "(jk)"'],
  ['215 yes: kidding', '215 yes', 'FEAT-215', D215, 'refused', 'r4 ": kidding"'],
  ['> 215 yes', '215 yes', 'FEAT-215', D215, 'refused', 'r4 a "> " quote of someone else\'s words'],
  ['215 yes 023 maybe', '215 yes', 'FEAT-215', D215, 'refused', 'r4 the other ticket\'s piece hedges'],
  ['215 yes 023 keep building', '215 yes', 'FEAT-215', D215, 'refused', 'r4 the other ticket\'s piece is ambiguous'],
  ['215 yes 023 park', '215 yes', 'FEAT-215', D215, 'refused', 'r8 now refused: ' + 'r4 control: the other number is 023\'s own clean answer'],
  ['* 215 yes', '215 yes', 'FEAT-215', D215, 'refused', 'r8 now refused: ' + 'r4 control: a "* " bullet'],
  ['FEAT-215: B', 'FEAT-215: B', 'FEAT-215', D215, 'refused', 'r8 now refused: ' + 'control "FEAT-215: B"'],
  ['215 go ahead', '215 go ahead', 'FEAT-215', D215, 'refused', 'r8 now refused: ' + 'control "215 go ahead"'],
  ['023 keep it parked', '023 keep it parked', 'FEAT-023', D023, 'refused', 'r8 now refused: ' + 'control "023 keep it parked"'],
]) {
  const got = res(text, span, id, d);
  const ok = want === 'refused' ? !/^[A-Z]$/.test(got) : got === want;
  check(`${/^[A-Z]$/.test(want) ? '' : 'must-FAIL: '}${label} → ${got}`, ok);
}

// Bare-number collision: a scratch BUG-215 with an open decision makes "215 yes" name neither.
// (The board's real BUG-215 has no decision; its scratch copy is given one, then restored.)
const collide = path.join(host, 'docs/bugs', pick('BUG-215'));
const keep = fs.readFileSync(collide, 'utf8');
const md215 = fs.readFileSync(path.join(host, 'docs/bugs', pick('FEAT-215')), 'utf8');
fs.writeFileSync(collide, md215.replace(/FEAT-215/g, 'BUG-215').replace(/^## Answer[\s\S]*$/m, ''));
fs.writeFileSync(led.ledgerFile(dd, SID), seededLedger);
// r10: the seeds are graded on full ids now, so the collision rows cite a synthetic bare "215 a".
const UB = '33333333-4444-4555-8666-0000000000b2';
fs.appendFileSync(ff, `${JSON.stringify({ type: 'user', uuid: UB, sessionId: SID, cwd: realCwd, entrypoint: 'sdk-ts', timestamp: new Date().toISOString(), message: { role: 'user', content: '215 a' } })}\n`);
L(UB, '215 a');
const bare = () => ans('FEAT-215', UB, '215 a', SID, { roots: [path.join(SCRATCH, 'roots')] });
r = bare();
check('must-FAIL: bare "215" while BUG-215 also has an open decision → ambiguous-number', r.code === 'ambiguous-number', code(r));
// r9 IV mx1nmkvv: the same refusal must hold AFTER the user asks or answers on the other card
// (the r8 loop only counted OPEN decisions, so a retry later recorded the other ticket).
{
  const tp = tickets.answerTicket(host, 'BUG-215', { kind: 'question', note: 'what does B cost?' }, tickets.currentRev(collide));
  r = bare();
  check('must-FAIL r9: bare "215" after the user only ASKED on BUG-215\'s card → still ambiguous-number', r.code === 'ambiguous-number', `${code(r)} (question recorded: ${!!tp})`);
  tickets.answerTicket(host, 'BUG-215', { kind: 'decision', chose: { key: 'B', label: 'x' } }, tickets.currentRev(collide));
  r = bare();
  check('must-FAIL r9: bare "215" after the user ANSWERED BUG-215 on its card → still ambiguous-number', r.code === 'ambiguous-number', code(r));
  const cur = fs.readFileSync(collide, 'utf8');
  fs.writeFileSync(collide, cur.replace(/"decision": \{[\s\S]*?\n {2}\},\n {2}"decision_history": \[\]/, '"decision": null,\n  "decision_history": [{ "id": "x", "question": "earlier" }]'));
  check('r9 fixture: BUG-215 now has decision null + a decision_history entry', /"decision": null,\n  "decision_history": \[\{/.test(fs.readFileSync(collide, 'utf8')));
  r = bare();
  check('must-FAIL r9: bare "215" while BUG-215 has no current decision but HAD one (decision_history) → ambiguous-number', r.code === 'ambiguous-number', code(r));
}
fs.writeFileSync(collide, keep);
{
  const f215 = path.join(host, 'docs/bugs', pick('FEAT-215')); const body = fs.readFileSync(f215); const st = fs.statSync(f215);
  r = bare();
  check('r9 control: the real BUG-215 (never carried a decision) does not block the bare "215"', r.code !== 'ambiguous-number', code(r));
  fs.writeFileSync(f215, body); fs.utimesSync(f215, st.atime, st.mtime); // undo the recorded answer
}
fs.writeFileSync(led.ledgerFile(dd, SID), seededLedger);
r = ans('FEAT-215', U215, 'FEAT-215 yes');
check('must-FAIL: span not verbatim in the message ("FEAT-215 yes" vs "215 yes") → span-mismatch', r.code === 'span-mismatch', code(r));

// ── Positive: the two real answers, through the one writer ─────────────────────────────
fs.writeFileSync(led.ledgerFile(dd, SID), seededLedger);
r = ans('FEAT-215', U215, '215 yes');
check('real: FEAT-215 ← "215 yes" → A (via chat, linked)', r.ok && r.answer?.chose?.key === 'A' && r.chat?.ref?.uuid === U215 && Number.isInteger(r.chat?.ref?.line), code(r));
const r23 = ans('FEAT-023', U023, '023 park , tailscale works');
check('real: FEAT-023 ← "023 park , tailscale works" → A', r23.ok && r23.answer?.chose?.key === 'A', code(r23));
const f215 = fs.readFileSync(path.join(host, 'docs/bugs', pick('FEAT-215')), 'utf8');
check('written: heading says "via chat", chat_ref sealed in the answer', /via chat/.test(f215) && /chat_ref/.test(f215));
// FEAT-218 r2 — the ticket is committed to a PUBLIC repo: a chat answer must persist no path and
// no transcript-store encoded dir (it embeds the home path + username). Scan what was WRITTEN.
{
  const lt = await import(path.join(REPO, 'scripts/lib/leak-tokens.mjs'));
  const f023 = fs.readFileSync(path.join(host, 'docs/bugs', pick('FEAT-023')), 'utf8');
  for (const [id, md] of [['FEAT-215', f215], ['FEAT-023', f023]]) {
    const hits = lt.findLeaks(md);
    check(`must-FAIL r2: ${id} written by chat-answer is leak-clean (leak-tokens findLeaks)`, hits.length === 0, hits.map((h) => `L${h.lineNo}:${h.token}`).join(', '));
    check(`must-FAIL r2: ${id} chat_ref persists no encoded_dir / absolute path`, !/"encoded_dir"/.test(md) && !md.includes(path.basename(path.dirname(realFile))) && !md.includes(os.homedir()));
  }
  check('r2: the returned ref carries no encoded_dir (the UI resolves the session by id)', r.ok && !('encoded_dir' in (r.chat?.ref ?? {})), Object.keys(r.chat?.ref ?? {}).join(','));
}
const board = await import(path.join(REPO, 'src/server/board.ts'));
const st = board.ticketAnswerState(f215, pick('FEAT-215'));
check('read back: ticketAnswerState is the user\'s (not an adoption), kind decision, chose A, carries chat_ref', st?.by !== 'agent-under-delegation' && st?.kind === 'decision' && st?.chose?.key === 'A' && st?.chat_ref?.session === SID, JSON.stringify(st ? { by: st.by, kind: st.kind, chose: st.chose?.key, ref: !!st.chat_ref } : st));
r = ans('FEAT-215', U215, '215 yes');
check('must-FAIL: a second chat answer over an answered decision → already-answered', r.code === 'already-answered', code(r));
// Reopen: the user answers on the card afterwards → their card answer is the current one.
const after = tickets.answerTicket(host, 'FEAT-215', { kind: 'decision', question: D215.question, chose: { key: 'B', label: D215.options.find((o) => o.key === 'B')?.label ?? 'B' }, note: 'changed my mind' }, tickets.currentRev(path.join(host, 'docs/bugs', pick('FEAT-215'))));
const st2 = board.ticketAnswerState(fs.readFileSync(path.join(host, 'docs/bugs', pick('FEAT-215')), 'utf8'), pick('FEAT-215'));
check('reopen: a later card answer supersedes the chat answer (B, no chat_ref)', !!after && st2?.chose?.key === 'B' && !st2?.chat_ref, JSON.stringify(st2?.chose));

// ── Partial / truncated reads (the transcript and the ledger are written by others) ─────
const raw = fs.readFileSync(realFile, 'utf8');
const lines = raw.split('\n');
const at215 = lines.findIndex((l) => l.includes(U215) && l.includes('"type":"user"'));
const troot = path.join(SCRATCH, 'troots');
const tdir = path.join(troot, 'projects', path.basename(path.dirname(realFile)));
fs.mkdirSync(tdir, { recursive: true });
const tf = path.join(tdir, `${SID}.jsonl`);
const D215f = D215;
for (const [label, content, wantOk] of [
  ['before the message line', lines.slice(0, at215).join('\n') + '\n', false],
  ['mid the message line (torn)', lines.slice(0, at215).join('\n') + '\n' + lines[at215].slice(0, Math.floor(lines[at215].length / 2)), false],
  ['just after the message line, no newline', lines.slice(0, at215 + 1).join('\n'), true],
  ['after it, next line torn', lines.slice(0, at215 + 1).join('\n') + '\n' + (lines[at215 + 1] ?? '').slice(0, 40), true],
]) {
  fs.writeFileSync(tf, content);
  const q = led.checkChatRef({ ticketId: 'FEAT-215', decision: D215f, session: SID, uuid: U215, span: '215 yes', decidedAt: null }, { dataDir: dd, roots: [troot] });
  check(`truncated transcript ${label} → ${q.ok ? 'ok' : q.code}`, wantOk ? q.ok : (!q.ok && q.code === 'transcript-mismatch'));
}
// torn ledger last line: earlier entries still read, the torn one is skipped, no throw
const ldir = path.join(SCRATCH, 'ltorn');
fs.mkdirSync(path.join(ldir, led.LEDGER_DIR), { recursive: true });
fs.copyFileSync(led.ledgerFile(dd, SID), led.ledgerFile(ldir, SID));
fs.appendFileSync(led.ledgerFile(ldir, SID), '{"v":1,"session":"' + SID + '","uuid":"4444');
let torn;
try { torn = led.readChatLedger(ldir, SID); } catch (e) { torn = e; }
check('torn ledger last line: skipped, earlier entries intact', Array.isArray(torn) && torn.some((e) => e.uuid === U215) && !torn.some((e) => e.uuid?.startsWith('4444')));

// ── Ledger writers: server-composed rows are never ledgered ─────────────────────────────
const lanes = await import(path.join(REPO, 'src/server/lanes.ts'));
await lanes.claimDataDir({ port: null, waitMs: 2000 }); // the scratch data dir — the one-writer lock
const OSID = '55555555-6666-4777-8888-999999999999';
const RES = { projectId: 'feat218-scratch', encodedDir: null, overrides: null, templateIds: null };
const a = outbox.createOutboxRow(OSID, { nonce: 'feat218-a-0001', text: 'composed by the server', resume: RES });
check('outbox: a row with no sender is marked serverComposed', a.row.serverComposed === true);
const b = outbox.createOutboxRow(OSID, { nonce: 'feat218-b-0001', text: 'typed', from: { id: 'tab-1', label: 'you' }, resume: RES });
check('outbox: a row from a tab is not serverComposed', !b.row.serverComposed);
const v = outbox.editOutboxRow(OSID, a.row.id, 'edited by a tab', { id: 'tab-1', label: 'you' });
void v;
const edited = outbox.outboxRow(OSID, a.row.id);
check('outbox: editing a server-composed row (which re-stamps from) keeps serverComposed (critique F2)', edited?.serverComposed === true && !!edited?.from);
const src = fs.readFileSync(path.join(REPO, 'src/server/outbox.ts'), 'utf8');
check('outbox r6: a queued row is ledgered with the time it was QUEUED (createdAt), not delivery time', /via: 'queued', at: new Date\(r\.createdAt\)\.toISOString\(\)/.test(src));
check('outbox: the delivered branch ledgers only non-start rows with a sender and not serverComposed', /if \(!start && out\.uuid\) for \(const r of batch\) if \(r\.from && !r\.serverComposed\)/.test(src));

// ── r7 (clean-room BROKEN mx1havkd-eaa6838d) ─────────────────────────────────────────────
// Fresh copies of the two real tickets (the positive section answered them), re-dated.
for (const id of ['FEAT-215', 'FEAT-023']) {
  const n = pick(id); const dst = path.join(host, 'docs/bugs', n);
  fs.copyFileSync(path.join(realBoard, n), dst);
  const t = tickets.decisionEstablishedAt(path.join(realBoard, n), board.decisionKey(fs.readFileSync(path.join(realBoard, n), 'utf8'))) / 1000;
  fs.utimesSync(dst, t, t);
}
// Synthetic delivered messages: appended to the scratch transcript copy + the scratch ledger.
const say = (u, text) => { fs.appendFileSync(ff, `${JSON.stringify({ type: 'user', uuid: u, sessionId: SID, cwd: realCwd, entrypoint: 'sdk-ts', timestamp: new Date().toISOString(), message: { role: 'user', content: text } })}\n`); L(u, text); };
const RO = { roots: [path.join(SCRATCH, 'roots')] };
say('77777777-0000-4000-8000-000000000001', '215 yes');
say('77777777-0000-4000-8000-000000000002', 'actually 215 no, hold off, i need to think');
r = ans('FEAT-215', '77777777-0000-4000-8000-000000000001', '215 yes', SID, RO);
check('must-FAIL (route) r7: "215 yes" then a later message naming 215 ("actually 215 no …") → superseded', r.code === 'superseded', code(r));
say('77777777-0000-4000-8000-000000000003', '215 yes');
say('77777777-0000-4000-8000-000000000004', 'wait no, scratch that');
r = led.checkChatRef({ ticketId: 'FEAT-215', decision: D215, session: SID, uuid: '77777777-0000-4000-8000-000000000003', span: '215 yes', projectPath: realCwd }, { dataDir: dd, ...RO }); // no write
// r8: the "next message hedges" heuristic was DELETED with the parser (rescope). A later
// retraction that names no ticket is a DECLARED residual; shown, not graded.
console.log(`info  residual (declared): "215 yes" then "wait no, scratch that" (names no ticket) → ${r.ok ? `would record ${r.chose.key}` : r.code}`);
say('77777777-0000-4000-8000-000000000005', '215 yes 023 park');
const r7a = ans('FEAT-023', '77777777-0000-4000-8000-000000000005', '023 park', SID, RO);
const r7b = ans('FEAT-215', '77777777-0000-4000-8000-000000000005', '215 yes', SID, RO);
check('must-FAIL (route) r8: one message naming two tickets ("215 yes 023 park") records NEITHER', r7a.code === 'not-strict' && r7b.code === 'not-strict', `${code(r7a)} / ${code(r7b)}`);
// r8 cross-project: the same real message, cited for a ticket of ANOTHER project, is refused.
r = ans('FEAT-215', '77777777-0000-4000-8000-000000000005', '215 yes', SID, { ...RO, projectPath: path.join(SCRATCH, 'some-other-project') });
check('must-FAIL (route) r8: a session that ran in another project → other-project', r.code === 'other-project', code(r));
r = ans('FEAT-215', U215, '215 yes', SID, { projectPath: path.join(SCRATCH, 'host') });
check('must-FAIL (route) r8: the real seed "215 yes" cited for a project it did not run in → other-project', r.code === 'other-project', code(r));
check(`r8: the real session recorded its project cwd (${String(realCwd).replace(os.homedir(), '~')})`, !!realCwd);
// r9 (orchestrator): a later message that so much as CONTAINS 215 (not followed by a digit)
// supersedes — over-refusing on purpose. IV mx1nc90u: "no wait, 215b" did not count in r8.
[['a1', 'no wait, 215b'], ['a2', '215:b'], ['a3', 'hold #215 for now'], ['a4', 'FEAT-215 reconsider'], ['a5', 'BUG-215 is unrelated'], ['a6', 'ok (215)']].forEach(([k, later], i) => {
  const u1 = `77777777-0000-4000-8000-0000000000${k}`; const u2 = `77777777-0000-4000-8000-0000000001${k}`;
  say(u1, '215 yes'); say(u2, later);
  r = ans('FEAT-215', u1, '215 yes', SID, RO);
  check(`must-FAIL (route) r9: "215 yes" then a later "${later}" → superseded`, r.code === 'superseded', code(r));
});
say('77777777-0000-4000-8000-0000000000b1', '023 a');
say('77777777-0000-4000-8000-0000000001b1', 'no, 0023 b actually');
r = ans('FEAT-023', '77777777-0000-4000-8000-0000000000b1', '023 a', SID, RO);
check('must-FAIL (route) r9: "023 a" then a later "0023 b" (zero-padded) → superseded', r.code === 'superseded', code(r));
// r9 IV mx1nmkvv: ledger APPEND order is not typing order. A queued "215 yes" (at = when
// queued, t1) appended at delivery after a message typed later (t2 > t1) must be superseded.
{
  const uq = '77777777-0000-4000-8000-0000000000c1'; const ul = '77777777-0000-4000-8000-0000000001c1';
  const t1 = new Date(Date.now() - 60_000).toISOString(); const t2 = new Date(Date.now() - 30_000).toISOString();
  fs.appendFileSync(ff, `${JSON.stringify({ type: 'user', uuid: ul, sessionId: SID, cwd: realCwd, entrypoint: 'sdk-ts', timestamp: t2, message: { role: 'user', content: 'no wait, 215 b not the recommendation' } })}\n`);
  led.appendChatLedger(dd, { session: SID, uuid: ul, text: 'no wait, 215 b not the recommendation', via: 'composer', at: t2 });
  fs.appendFileSync(ff, `${JSON.stringify({ type: 'user', uuid: uq, sessionId: SID, cwd: realCwd, entrypoint: 'sdk-ts', timestamp: new Date().toISOString(), message: { role: 'user', content: '215 yes' } })}\n`);
  led.appendChatLedger(dd, { session: SID, uuid: uq, text: '215 yes', via: 'queued', at: t1 });
  r = ans('FEAT-215', uq, '215 yes', SID, RO);
  check('must-FAIL (route) r9: a queued "215 yes" (typed t1) ledgered AFTER a later-typed "no wait, 215 b" (t2) → superseded', r.code === 'superseded', code(r));
}
say('77777777-0000-4000-8000-000000000006', '215 a');
say('77777777-0000-4000-8000-000000000007', 'thanks, restarting now; see #2150');
fs.copyFileSync(path.join(realBoard, pick('FEAT-215')), path.join(host, 'docs/bugs', pick('FEAT-215')));
resetToUnanswered('FEAT-215');
{ const n = pick('FEAT-215'); const t = tickets.decisionEstablishedAt(path.join(realBoard, n), board.decisionKey(fs.readFileSync(path.join(realBoard, n), 'utf8'))) / 1000; fs.utimesSync(path.join(host, 'docs/bugs', n), t, t); }
r = ans('FEAT-215', '77777777-0000-4000-8000-000000000006', '215 a', SID, RO);
check('r7/r9 control: a next message without 215 as a number ("… #2150 …" is 215 followed by a digit) does not block the answer', r.ok && r.answer?.chose?.key === 'A', code(r));

// FEAT-218 r2 — the ONE writer allowlists chat_ref: a caller that hands recordAnswer an
// encoded dir (or any other locating field) still persists none of it.
{
  const n = pick('FEAT-023');
  fs.copyFileSync(path.join(realBoard, n), path.join(host, 'docs/bugs', n)); resetToUnanswered('FEAT-023');
  const f = path.join(host, 'docs/bugs', n);
  const enc = path.basename(path.dirname(realFile));
  board.recordAnswer(f, { kind: 'decision', chose: { key: 'A', label: 'A' }, note: 'x', via: 'chat',
    chatRef: { session: SID, uuid: U023, span: 'x', clause: 'x', graded: 'x', line: 1, ledger_via: 'seed', ledger_at: new Date().toISOString(), encoded_dir: enc, file: realFile } });
  const md = fs.readFileSync(f, 'utf8');
  const ref = board.ticketAnswerState(md, f)?.chat_ref;
  check('must-FAIL r2: recordAnswer drops a caller-supplied encoded_dir / file path from chat_ref', !!ref && ref.session === SID && !/"encoded_dir"|"file"/.test(md) && !md.includes(enc) && lt0.findLeaks(md).length === 0, JSON.stringify(ref ? Object.keys(ref) : ref));
}

console.log(`\n${pass} passed, ${fail} failed  (scratch: ${SCRATCH})`);
process.exit(fail ? 1 : 0);
