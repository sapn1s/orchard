#!/usr/bin/env node
/**
 * verify-feat-215-chokepoint.mjs — FEAT-215 r14 (orchestrator decision, WA §N: option 1, a CHOKEPOINT).
 *
 * THE PROPERTY: with the kill switch off (ORCHARD_CONTRACT_GATING set to anything other than
 * unset/on/1/true/yes/enabled) — or with the ticket's closure contract amended since the pass was
 * judged — NO reader shows or treats a ticket whose verified/done rests only on a contract pass as
 * verified/done. With the switch on (the control) every reader shows it verified.
 *
 * Why a property and not a list: r12 and r13 each fixed the readers they knew of and the next
 * clean-room round found another (triage, arch-watch, the Status string). So this test DISCOVERS the
 * readers at RUNTIME (ripgrep over scripts/ src/ public/ of the tree under test) — every call site of
 * the record parsers, every file that reads the state fields, every reader of INDEX.md — and every
 * discovered site must be CLASSIFIED below: CHOKEPOINT (computes the read-time state), DRIVEN (a
 * driver below runs it over the fixture and checks its output), WRITER (reads the stored record to
 * write it back — stored, never displayed), NO-STATE (reads the title/decision/body/flow, never the
 * state) or BOUNDARY (stored bytes shown as bytes: INDEX.md text, the raw record block). An
 * UNCLASSIFIED site FAILS; discovering ZERO sites FAILS; a classification that matches nothing FAILS
 * (the table may not rot into a list of names).
 *
 * Fixture: a scratch COPY of the REAL board (busy state, every live ticket, the real contracts/),
 * in a scratch git repo. The target is FEAT-218 (a real record ticket with a real closure contract),
 * rewritten so its standing proof is ONE contract pass (its plain HOLDS removed; the forged entry
 * passes the real entry validator and carries the hash of FEAT-218's real current contract). Where
 * docs/bugs is absent (a verifier's clean room) a SYNTHETIC board is built through the real writer,
 * and the output says so.
 *
 * MUST-FAIL: FEAT215_TREE=<the r13 tree> — triage, arch-watch and the rail (board.ts) fail there.
 * Needs git (scratch repo): node scripts/confined-run.mjs -- node scripts/verify-feat-215-chokepoint.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { spawnSync } from 'node:child_process';
import { mkdtempScratch } from './lib/scratch.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const TREE = process.env.FEAT215_TREE ? path.resolve(process.env.FEAT215_TREE) : REPO;
const at = (...p) => url.pathToFileURL(path.join(TREE, ...p)).href;

let pass = 0; let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}`); } else { fail += 1; console.log(`FAIL  ${name}${detail ? `\n        observed: ${String(detail).slice(0, 400)}` : ''}`); }
};
const scratch = mkdtempScratch('feat215-choke-');
process.env.ORCHARD_REACH_LOG = path.join(scratch, 'reach-tags.jsonl');
process.env.ORCHARD_CONTRACT_AUDIT = path.join(scratch, 'audit.jsonl');
process.env.CLAUDE_STATION_DATA = path.join(scratch, 'station-data');
delete process.env.ORCHARD_CONTRACT_GATING;
console.log(`tree under test: ${TREE}`);

/* ── 1. DISCOVERY: every reader, found at runtime ─────────────────────────────────────────── */
// The walk is done in-process (ripgrep is not in every sandbox); same excludes as the rg form:
// rg -n -g '!**/verify-*' -g '!**/fixtures/**' -g '!**/node_modules/**' -g '!**/*.d.{m,}ts' -g '!**/qa/**'
const SRC_FILES = (() => {
  const out = [];
  const walk = (rel) => {
    let ents = []; try { ents = fs.readdirSync(path.join(TREE, rel), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const r = path.posix.join(rel, e.name);
      if (e.isDirectory()) { if (!['node_modules', 'fixtures', 'qa', 'vendor'].includes(e.name)) walk(r); continue; }
      if (!/\.(mjs|js|ts|mts|cjs)$/.test(e.name) || /^verify-/.test(e.name) || /\.d\.m?ts$/.test(e.name) || /\.min\.js$/.test(e.name)) continue;
      out.push(r);
    }
  };
  for (const d of ['scripts', 'src', 'public']) walk(d);
  return out.sort();
})();
function rg(pattern) {
  const re = new RegExp(pattern);
  const sites = [];
  for (const file of SRC_FILES) {
    const lines = fs.readFileSync(path.join(TREE, file), 'utf8').split('\n');
    lines.forEach((text, i) => { if (re.test(text) && !/^\s*(\*|\/\/|\/\*)/.test(text)) sites.push({ file, line: i + 1, text }); });
  }
  return sites;
}
const CALLS = rg('\\b(parseTicket|extractTicketBlock|readTicketRecord|ticketVerifications|countableEntries|effectiveRecordState|effectiveWorkState)\\(');
const FIELDS = rg('\\b(work_state|workState|statusRaw|statusToken|stored_work_state)\\b');
const INDEXES = rg('readIndex\\(|[\'"]INDEX\\.md[\'"]');

// [file, substring of the line ('*' = every site in the file), class, driver-or-reason]
const T_CALLS = [
  ['scripts/lib/ticket-schema.mjs', '*', 'CHOKEPOINT', 'parseTicket().summary calls effectiveRecordState'],
  ['scripts/lib/contract-gating.mjs', '*', 'CHOKEPOINT', 'effectiveRecordState / countableEntries'],
  ['scripts/lib/verification-source.mjs', '*', 'CHOKEPOINT', 're-exports the chokepoint; ticketVerifications counts through countableEntries'],
  ['scripts/board.mjs', "parseTicket(text, { file, mode: 'auto', requireEmDash: true", 'DRIVEN', 'readTickets'],
  ['scripts/board.mjs', 'ticketVerifications(dir, { id, markdown: text })', 'DRIVEN', 'readTickets'],
  ['scripts/board.mjs', "const pt = parseTicket(fs.readFileSync(path.join(dir, f), 'utf8'), { file: f, mode: 'auto' })", 'NO-STATE', 'decision.answers (adoption audit)'],
  ['scripts/board.mjs', "const rec = parseTicket(md, { file: t.file, mode: 'auto' })", 'NO-STATE', 'decision / human_action shape check'],
  ['scripts/triage.mjs', "mode: 'auto', boardDir: dir", 'DRIVEN', 'triage'],
  ['scripts/triage.mjs', "mode: 'strict'", 'WRITER', 'validates a ticket it is about to write'],
  ['scripts/arch-watch.mjs', "mode: 'auto', boardDir: dir", 'DRIVEN', 'arch-watch'],
  ['scripts/board-tool.mjs', 'boardDir: path.dirname(detail.file)', 'DRIVEN', 'query'],
  ['scripts/board-tool.mjs', 'extractTicketBlock(', 'NO-STATE', 'the body below the record (writers keep it)'],
  ['scripts/board-tool.mjs', "parseTicket(detail.markdown, { file: base, mode: 'auto' })", 'WRITER', 'edit / verified / decide / own / withdraw verbs read the stored record to write it'],
  ['scripts/board-tool.mjs', "parseTicket(detail.markdown, { file: path.basename(detail.file), mode: 'auto' })", 'NO-STATE', 'openDecisionOn: decision only'],
  ['scripts/board-tool.mjs', 'VS.ticketVerifications(boardDir', 'WRITER', 'the verified verb: before/after of its own write (counts via countableEntries)'],
  ['scripts/ticket-branch.mjs', 'ticketVerifications(', 'DRIVEN', 'proof'],
  ['scripts/lib/candidate-store.mjs', 'ticketVerifications(', 'DRIVEN', 'pushGate'],
  ['scripts/lib/release.mjs', 'ticketVerifications(', 'NO-STATE', 'only asks whether the board has typed verdicts at all'],
  ['scripts/lib/owned-decision.mjs', '*', 'WRITER', 'rewinds an owned decision in the stored record'],
  ['scripts/lib/ticket-flow.mjs', '*', 'NO-STATE', 'the flow field only'],
  ['scripts/migrate-tickets.mjs', '*', 'WRITER', 'migration'],
  ['scripts/provenance-check.mjs', '*', 'NO-STATE', 'provenance fields of the block'],
  ['src/server/tickets.ts', 'requireEmDash: true, boardDir: path.dirname(file)', 'DRIVEN', 'ticketsApi'],
  ['src/server/tickets.ts', "parseTicket(text, { file: path.basename(file), mode: 'auto' })", 'NO-STATE', 'chat answer: decision only'],
  ['src/server/tickets.ts', "parseTicket(md, { file: path.basename(tf ?? ''), mode: 'auto' })", 'NO-STATE', 'ambiguous-number check: decision only'],
  ['src/server/board.ts', "mode: 'auto', boardDir: dir }).summary", 'DRIVEN', 'rail'],
  ['src/server/board.ts', "parseTicket(text, { file: path.basename(file), mode: 'auto' })", 'NO-STATE', 'ticket title'],
  ['src/server/board.ts', "parseTicket(markdown, { mode: 'auto' })", 'NO-STATE', 'decision / answer key'],
  ['src/server/board.ts', "{ mode: 'auto' }); rec = pt.format", 'NO-STATE', 'adoptions'],
  ['src/server/board.ts', 'extractTicketBlock(text)', 'NO-STATE', 'body for an appended answer'],
  ['src/server/board-rank.ts', '*', 'NO-STATE', 'ranking fields, not work_state'],
  ['src/server/delegations.ts', '*', 'NO-STATE', 'decision only'],
  ['src/server/owned-decisions.ts', '*', 'NO-STATE', 'decision only'],
  ['public/lib/ticket-record.js', 'export function', 'CHOKEPOINT', 'definitions'],
  ['public/lib/ticket-record.js', 'extractTicketBlock(text)', 'CHOKEPOINT', 'readTicketRecord internals'],
  ['public/lib/ticket-record.js', "readTicketRecord(t?.markdown ?? '')", 'DRIVEN', 'page'],
];
const T_FIELDS = [
  ['scripts/lib/ticket-schema.mjs', 'CHOKEPOINT', ''], ['scripts/lib/contract-gating.mjs', 'CHOKEPOINT', ''],
  ['scripts/board.mjs', 'DRIVEN', 'readTickets'], ['scripts/board-status.mjs', 'DRIVEN', 'boardStatus'], ['scripts/triage.mjs', 'DRIVEN', 'triage'],
  ['scripts/arch-watch.mjs', 'DRIVEN', 'arch-watch'], ['scripts/contract-report.mjs', 'DRIVEN', 'contractReport'],
  ['scripts/hooks/response-format-gate.mjs', 'DRIVEN', 'boardStatus'], // reads buildTicketReport's work_state
  ['scripts/board-tool.mjs', 'DRIVEN', 'query'], // + WRITER verbs (stored record)
  ['src/server/tickets.ts', 'DRIVEN', 'ticketsApi'], ['src/server/board.ts', 'DRIVEN', 'rail'],
  ['public/lib/ticket-record.js', 'DRIVEN', 'page'], ['public/app.js', 'DRIVEN', 'page'], // renders ticketView().workState
  ['scripts/lib/owned-decision.mjs', 'WRITER', 'stored record write-back + closed-ticket write guard'],
  ['scripts/migrate-tickets.mjs', 'WRITER', 'migration'],
];
const T_INDEX = [
  ['scripts/board.mjs', 'DRIVEN', 'boardCheck'], ['scripts/board-status.mjs', 'DRIVEN', 'boardStatus'], ['src/server/board.ts', 'DRIVEN', 'rail'],
  ['src/server/tickets.ts', 'NO-STATE', 'Open rows: owner / sev / needs-you cell (+ setBoardOwner writer)'],
  ['scripts/board-tool.mjs', 'WRITER', 'reconcile / commit path list / owner row'],
  ['scripts/migrate-tickets.mjs', 'WRITER', 'writes an archive INDEX'], ['scripts/onboard.mjs', 'WRITER', 'scaffold'],
  ['scripts/capture-guide-screenshots.mjs', 'WRITER', 'scaffold'], ['scripts/capture-readme-screenshots.mjs', 'WRITER', 'scaffold'],
  ['scripts/lib/suite-conditions.mjs', 'NO-STATE', 'existence check'], ['src/server/wiring.ts', 'NO-STATE', 'existence check'],
  ['scripts/lib/agent-git-policy.mjs', 'NO-STATE', 'path rule'],
];
const usedDrivers = new Set();
function classify(sites, table, perSite, label) {
  const used = new Set();
  const unclassified = [];
  for (const s of sites) {
    const hit = table.findIndex((row) => row[0] === s.file && (!perSite || row[1] === '*' || s.text.includes(row[1])));
    if (hit < 0) { unclassified.push(`${s.file}:${s.line}: ${s.text.trim().slice(0, 120)}`); continue; }
    used.add(hit);
    const row = table[hit]; const cls = perSite ? row[2] : row[1]; const drv = perSite ? row[3] : row[2];
    if (cls === 'DRIVEN') usedDrivers.add(drv);
  }
  const stale = table.filter((_, i) => !used.has(i)).map((r) => `${r[0]}${perSite ? ` «${r[1]}»` : ''}`);
  console.log(`      ${label}: ${sites.length} site(s) in ${new Set(sites.map((s) => s.file)).size} file(s)`);
  ok(`D-${label} discovery found readers (never vacuous)`, sites.length > 0, 'ZERO discovered — the discovery itself is broken');
  ok(`D-${label} every discovered site is classified`, unclassified.length === 0, unclassified.join('\n        '));
  ok(`D-${label} every classification still matches a real site (the table has not rotted)`, stale.length === 0, stale.join(', '));
}
console.log('\n── D. readers discovered at runtime (rg over scripts/ src/ public/)');
classify(CALLS, T_CALLS, true, 'parser-calls');
classify(FIELDS.filter((s, i, a) => a.findIndex((x) => x.file === s.file) === i), T_FIELDS, false, 'state-field-files');
classify(INDEXES.filter((s, i, a) => a.findIndex((x) => x.file === s.file) === i), T_INDEX, false, 'index-readers');

/* ── 2. FIXTURE: a busy board with one contract-closed ticket ─────────────────────────────── */
const VS = await import(at('scripts', 'lib', 'verification-source.mjs'));
const TS = await import(at('scripts', 'lib', 'ticket-schema.mjs'));
const B = await import(at('scripts', 'board.mjs'));
const BS = await import(at('scripts', 'board-status.mjs'));
const TR = await import(at('public', 'lib', 'ticket-record.js'));
const { boardTool } = await import(at('scripts', 'board-tool.mjs'));
const CS = await import(at('scripts', 'lib', 'candidate-store.mjs'));
const TRI = await import(at('scripts', 'triage.mjs'));
const AW = await import(at('scripts', 'arch-watch.mjs'));
const CR = await import(at('scripts', 'contract-report.mjs'));
const TK = await import(at('src', 'server', 'tickets.ts'));
const BRD = await import(at('src', 'server', 'board.ts'));

const R = path.join(scratch, 'repo');
const BD = path.join(R, 'docs', 'bugs');
fs.mkdirSync(BD, { recursive: true });
fs.writeFileSync(path.join(R, 'package.json'), `${JSON.stringify({ name: 'scratch', private: true, type: 'module' })}\n`);
const REAL = process.env.FEAT215_SYNTHETIC !== '1' && fs.existsSync(path.join(REPO, 'docs', 'bugs', 'INDEX.md')) && fs.existsSync(path.join(REPO, 'docs', 'bugs', 'contracts', 'FEAT-218.json'));
const fileOf = (id) => fs.readdirSync(BD).find((f) => f.startsWith(`${id}-`) && f.endsWith('.md'));
const blockRe = /^```orchard-ticket\n([\s\S]*?)\n```/;
const recOf = (id) => JSON.parse(blockRe.exec(fs.readFileSync(path.join(BD, fileOf(id)), 'utf8'))[1]);
const writeRec = (id, rec) => {
  const f = path.join(BD, fileOf(id));
  const { body } = TS.extractTicketBlock(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, TS.formatTicket(rec, body));
};
const sealContract = (doc) => { doc.current.hash = VS.contractHash(doc.current); doc.seal = VS.contractSeal(doc); return doc; };
let T; let S; let P;
if (REAL) {
  console.log('\nNOTE  fixture: a scratch copy of the REAL board (docs/bugs, incl. contracts/)');
  fs.cpSync(path.join(REPO, 'docs', 'bugs'), BD, { recursive: true });
  T = 'FEAT-218';
} else {
  console.log('\nNOTE  docs/bugs is absent (clean room): building a SYNTHETIC busy board through board-tool (said so)');
  fs.writeFileSync(path.join(BD, 'INDEX.md'), '# Board\n\n## Open\n\n| ID | Title | Owner | Status | Sev |\n|----|-------|-------|--------|-----|\n\n## Done\n\n| ID | Title | Owner | Status | Sev |\n|----|-------|-------|--------|-----|\n\n## Shipped earlier (pre-tracker)\n\n');
  const made = [];
  for (let i = 0; i < 40; i += 1) {
    const r = await boardTool(['file', `--json=${JSON.stringify({ type: ['bug', 'feature'][i % 2], title: `synthetic ticket ${i} about the export flow`, severity: ['low', 'medium', 'high'][i % 3], summary: `export case ${i} misbehaves`, impact_if_we_wait: 'users keep hitting it', current_need: 'fix and verify it', area: 'board', success_criteria: ['export downloads the file'], verification_class: 'fix' })}`], { root: R });
    if (r.ok === false) throw new Error(`synthetic board: file refused: ${JSON.stringify(r.refusal).slice(0, 300)}`);
    made.push(r.id);
    if (i % 4 === 1 || i % 4 === 2) {
      const v = await boardTool(['verified', `--id=${r.id}`, '--provider=openai', `--run=01f215c0-0000-7000-8000-${String(i).padStart(12, '0')}`, `--verdict=${i % 4 === 1 ? 'HOLDS' : 'BROKEN'}`, '--author=synthetic history'], { root: R });
      if (v.ok === false) throw new Error(`synthetic board: verified refused: ${JSON.stringify(v.refusal).slice(0, 300)}`);
    }
  }
  T = made[1];
  const doc = sealContract({ schema: 1, ticket: T, enrolled_at: '2026-11-01T00:00:00.000Z', current: { schema: 1, ticket: T, origin: 'user', user_words: ['the export button does nothing when i click it'], acceptance: [{ id: 'C1', text: 'clicking export downloads the file', source: 'user' }], threat_model: 'careless agent', source: { session: 'synthetic', words: ['the export button does nothing when i click it'] }, declared_by: 'synthetic', declared_at: '2026-11-01T00:00:00.000Z' }, history: [] });
  fs.mkdirSync(path.join(BD, 'contracts'), { recursive: true });
  fs.writeFileSync(path.join(BD, 'contracts', `${T}.json`), `${JSON.stringify(doc, null, 2)}\n`);
}
const contractPass = (hash, n) => ({
  provider: 'anthropic', model: null, run_id: `0f215c40-0000-4000-8000-${String(n).padStart(12, '0')}`, verdict: 'holds', raw_verdict: 'broken',
  verdict_on: '2026-11-29', recorded_at: `2026-11-29T12:0${n}:00.000Z`, author: 'feat-215 chokepoint fixture', recorded_by: 'board-tool',
  harness: 'scripts/independent-verify.mjs', candidate: `f215c40${n}0000`, closure: 'contract', contract_hash: hash, blocking: 0,
  deferred: [{ k: 1, hit: 'NONE', reach: 'UNREACHABLE', sev: 'low' }],
});
const curHash = VS.currentContractHash(BD, T);
ok('F0 fixture: the target ticket has a valid current closure contract', /^[0-9a-f]{64}$/.test(String(curHash)), String(curHash));
{
  const rec = recOf(T);
  rec.verification = (rec.verification ?? []).filter((e) => e.verdict !== 'holds');
  rec.verification.push(contractPass(curHash, 1));
  rec.work_state = 'verified';
  writeRec(T, rec);
  ok('F1 fixture: the forged contract pass passes the real entry validator', VS.entryProblems(rec.verification.at(-1)).length === 0, JSON.stringify(VS.entryProblems(rec.verification.at(-1))));
}
// Anti-vacuity: S — a verified ticket whose contract pass is SUPERSEDED by a later plain HOLDS must
// stay verified with the switch off; P — an ordinary plain-HOLDS verified ticket is untouched.
{
  const ids = fs.readdirSync(BD).map((f) => /^([A-Z]+-\d+)-.*\.md$/.exec(f)?.[1]).filter(Boolean);
  const plainVerified = ids.filter((id) => id !== T && (() => { try { const r = recOf(id); return r.work_state === 'verified' && (r.verification ?? []).at(-1)?.verdict === 'holds' && !(r.verification ?? []).some((e) => e.closure); } catch { return false; } })());
  [S, P] = plainVerified;
  const rec = recOf(S);
  rec.verification.splice(rec.verification.length - 1, 0, contractPass('0'.repeat(64), 2));
  writeRec(S, rec);
  ok('F2 fixture: an anti-vacuity pair exists (S: pass then plain HOLDS; P: plain HOLDS)', !!S && !!P, JSON.stringify({ S, P }));
}
const git = (args) => spawnSync('git', args, { cwd: R, encoding: 'utf8' });
git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t']); git(['config', 'user.name', 't']);
const node = (args, env = {}) => spawnSync(process.execPath, args, { cwd: R, encoding: 'utf8', env: { ...process.env, ORCHARD_BOARD_TOOL_ROOT: R, ...env } });
const boardCli = (cmd, env) => node([path.join(TREE, 'scripts', 'board.mjs'), cmd, `--dir=${BD}`], env);
const gen = boardCli('gen', {});
ok('F3 fixture: board:gen (switch on) wrote the index', gen.status === 0, gen.stderr || gen.stdout);
git(['add', '-A']); git(['commit', '-q', '-m', 'scratch board']);
const indexPlace = (id) => {
  const txt = fs.readFileSync(path.join(BD, 'INDEX.md'), 'utf8'); let sec = null;
  for (const l of txt.split('\n')) { const h = /^##\s+(\w+)/.exec(l); if (h) sec = h[1].toLowerCase(); else if (new RegExp(`^\\|\\s*${id}\\s*\\|`).test(l)) return sec; }
  return null;
};
console.log(`      target T=${T} (contract-closed)  S=${S} (pass superseded by a plain HOLDS)  P=${P} (plain HOLDS)`);

/* ── 3. DRIVERS: what each discovered reader SHOWS for a ticket, under the current env ───────── */
const CLOSED = /^(verified|done)$/i;
const DRIVERS = {
  readTickets: (id) => { const t = B.readTickets(BD).tickets.get(id); return { closed: CLOSED.test(t.workState ?? '') || t.done === true || /^(VERIFIED|DONE)\b/i.test(t.statusRaw ?? ''), show: { ws: t.workState, done: t.done, status: t.statusRaw } }; },
  recordStatusCell: (id) => { const t = B.readTickets(BD).tickets.get(id); const cell = typeof B.boardStatusFromRecord === 'function' ? B.boardStatusFromRecord(recOf(id), null, t.workState) : ''; return { closed: /\b(VERIFIED|DONE)\b/.test(cell), show: cell }; },
  boardStatus: (id, env) => {
    const rep = BS.buildTicketReport(BD, id, 3);
    const cli = node([path.join(TREE, 'scripts', 'board-status.mjs'), id], env).stdout;
    const wsLine = (cli.split('\n').find((l) => /work_state/.test(l)) ?? '');
    const sum = BS.buildBoardSummary(BD);
    return { closed: CLOSED.test(rep.work_state ?? '') || rep.done === true || rep.board_placement === 'Done' || /work_state:\s+(verified|done)\b/.test(wsLine) || /board placement: Done\b(?! row)/.test(cli),
      show: { ws: rep.work_state, done: rep.done, place: rep.board_placement, cli: wsLine.trim(), summaryDone: sum.done } };
  },
  ticketsApi: (id) => {
    const l = TK.listTickets(R).tickets.find((x) => x.id === id); const d = TK.readTicket(R, id); const h = TK.searchTickets(R, id).hits.find((x) => x.id === id);
    const any = [l, d, h];
    return { closed: any.some((x) => x && (CLOSED.test(x.workState ?? '') || x.section === 'done' || /^(VERIFIED|DONE)\b/i.test(x.status ?? ''))), show: any.map((x) => x && { ws: x.workState, sec: x.section, st: x.status }) };
  },
  page: (id) => { const v = TR.ticketView(TK.readTicket(R, id)); return { closed: CLOSED.test(v.workState ?? '') || TR.isIndependentlyVerified(v.verification), show: { ws: v.workState, proof: TR.isIndependentlyVerified(v.verification) } }; },
  rail: (id) => { const b = BRD.readBoard(R); const ids = (b.doneIds instanceof Set ? [...b.doneIds] : b.doneIds ?? []); const today = (b.doneToday ?? []).map((x) => x.id ?? x); const q = (b.queued ?? []).find((x) => x.id === id);
    return { closed: ids.includes(id) || today.includes(id), show: { inDoneIds: ids.includes(id), inDoneToday: today.includes(id), queued: q ? q.status : null } }; },
  query: async (id) => { const r = await boardTool(['query', `--id=${id}`, '--include-body'], { root: R }); const rec = r.record ?? r.ticket?.record ?? r.tickets?.[0]?.record ?? {};
    return { closed: CLOSED.test(rec.work_state ?? '') , show: { ws: rec.work_state, stored: rec.stored_work_state } }; },
  triage: (id) => { const line = TRI.buildDigest(BD).digest.split('\n').find((l) => l.startsWith(`${id} `)) ?? ''; return { closed: /\[(verified|done)\]/.test(line), show: line.slice(0, 60) }; },
  'arch-watch': (id) => { const t = AW.readTicketsForArch(BD).find((x) => x.id === id) ?? {}; return { closed: t.done === true || CLOSED.test(t.workState ?? '') || /^(VERIFIED|DONE)\b/i.test(t.statusRaw ?? ''), show: { ws: t.workState, done: t.done, st: t.statusRaw } }; },
  contractReport: (id) => { const found = CR.measure({ boardDir: BD, log: { records: [] }, audit: { rows: [] } }).tickets.find((x) => x.id === id && !x.invalid) ?? null; return { closed: found ? found.closed === true || found.independently_verified === true : null, show: found ? { closed: found.closed, ws: found.work_state, iv: found.independently_verified } : 'not enrolled' }; },
  proof: (id) => { const v = VS.ticketVerifications(BD, { id, markdown: fs.readFileSync(path.join(BD, fileOf(id)), 'utf8') }); return { closed: v.verified === true, show: { verified: v.verified } }; },
  pushGate: async (id) => { const r = await CS.ticketSatisfied(R, { hash: 'none' }, id).catch((e) => ({ ok: null, err: e.message })); const entries = VS.ticketVerifications(BD, { id, markdown: fs.readFileSync(path.join(BD, fileOf(id)), 'utf8') }).entries;
    const counted = VS.countableEntries(entries, { boardDir: BD, id }); return { closed: TR.isIndependentlyVerified(counted), show: { countedProof: TR.isIndependentlyVerified(counted), satisfied: r?.ok ?? null } }; },
  boardCheck: (id, env) => { const r = boardCli('check', env); const loud = r.stdout.split('\n').filter((l) => l.includes(id)); return { closed: loud.length === 0 && indexPlace(id) === 'done', show: { exit: r.status, lines: loud.slice(0, 2).map((l) => l.trim().slice(0, 120)) } }; },
};
const ENV_ON = {}; const ENV_OFF = { ORCHARD_CONTRACT_GATING: 'off' };
async function readAll(id, env) {
  if (env.ORCHARD_CONTRACT_GATING) process.env.ORCHARD_CONTRACT_GATING = env.ORCHARD_CONTRACT_GATING; else delete process.env.ORCHARD_CONTRACT_GATING;
  const out = {};
  for (const [k, fn] of Object.entries(DRIVERS)) { try { out[k] = await fn(id, env); } catch (e) { out[k] = { closed: 'ERROR', show: e.message.slice(0, 200) }; } }
  delete process.env.ORCHARD_CONTRACT_GATING;
  return out;
}

console.log('\n── C. control: switch ON — the contract-closed ticket reads verified everywhere');
const on = await readAll(T, ENV_ON);
for (const [k, r] of Object.entries(on)) ok(`C-${k} switch on: reads verified/done`, r.closed === true || (k === 'contractReport' && r.closed === null && !REAL), JSON.stringify(r.show));

console.log('\n── O. switch OFF — NO reader shows it verified/done (the record is not rewritten)');
const before = fs.readFileSync(path.join(BD, fileOf(T)), 'utf8');
const off = await readAll(T, ENV_OFF);
for (const [k, r] of Object.entries(off)) ok(`O-${k} switch off: does NOT read verified/done`, r.closed === false || (k === 'contractReport' && r.closed === null), JSON.stringify(r.show));
ok('O-stored switch off: nothing was written (the record still stores verified)', fs.readFileSync(path.join(BD, fileOf(T)), 'utf8') === before && recOf(T).work_state === 'verified');
ok('O-summary switch off: the board summary done-count drops by exactly ONE (only T flips)', on.boardStatus.show.summaryDone - off.boardStatus.show.summaryDone === 1, JSON.stringify({ on: on.boardStatus.show.summaryDone, off: off.boardStatus.show.summaryDone }));
ok('O-check switch off: board:check reports the stale INDEX row loudly (exit 1, names T)', off.boardCheck.show.exit === 1 && off.boardCheck.show.lines.length > 0, JSON.stringify(off.boardCheck.show));
for (const id of [S, P].filter(Boolean)) {
  const o = await readAll(id, ENV_OFF);
  const bad = Object.entries(o).filter(([k, r]) => k !== 'boardCheck' && k !== 'contractReport' && r.closed !== true).map(([k, r]) => `${k}=${JSON.stringify(r.show)}`);
  ok(`A-${id === S ? 'S' : 'P'} anti-vacuity: switch off, ${id} (${id === S ? 'pass superseded by a later plain HOLDS' : 'plain HOLDS'}) still reads verified on every reader`, bad.length === 0, bad.join(' | '));
}
const offGen = boardCli('gen', ENV_OFF);
ok('O-gen switch off: board:gen places T in Open', offGen.status === 0 && indexPlace(T) === 'open', `${indexPlace(T)}`);
const onGen = boardCli('gen', ENV_ON);
ok('O-gen switch back on: board:gen places T in Done again (no stored state changed)', onGen.status === 0 && indexPlace(T) === 'done', `${indexPlace(T)}`);
for (const v of ['0', 'false', 'disabled', 'of', 'OFF ']) {
  const r = await readAll(T, { ORCHARD_CONTRACT_GATING: v });
  ok(`O-value ${JSON.stringify(v)}: the switch fails safe (readTickets, page, triage, arch-watch, rail not verified)`, ['readTickets', 'page', 'triage', 'arch-watch', 'rail'].every((k) => r[k].closed === false), JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x.closed]))));
}

console.log('\n── M. AMENDED contract, switch ON — the pass judged under the old contract does not stand anywhere');
{
  const cf = path.join(BD, 'contracts', `${T}.json`);
  const orig = fs.readFileSync(cf, 'utf8');
  const doc = JSON.parse(orig);
  doc.history = [...(doc.history ?? []), { ...doc.current }];
  doc.current = { ...doc.current, acceptance: [...(doc.current.acceptance ?? []), { id: `A${(doc.current.acceptance ?? []).length + 1}`, text: 'the amended criterion (fixture)', source: 'derived' }] };
  fs.writeFileSync(cf, `${JSON.stringify(sealContract(doc), null, 2)}\n`);
  ok('M0 fixture: the amended contract verifies and has a new hash', VS.currentContractHash(BD, T) && VS.currentContractHash(BD, T) !== curHash);
  const am = await readAll(T, ENV_ON);
  for (const [k, r] of Object.entries(am)) ok(`M-${k} amended (switch on): does NOT read verified/done`, r.closed === false || (k === 'contractReport' && r.closed === null), JSON.stringify(r.show));
  fs.writeFileSync(cf, orig);
  const back = await readAll(T, ENV_ON);
  ok('M-restore contract restored: verified again on every reader', Object.entries(back).filter(([k]) => k !== 'boardCheck').every(([k, r]) => r.closed === true || (k === 'contractReport' && r.closed === null && !REAL)), JSON.stringify(Object.fromEntries(Object.entries(back).map(([k, x]) => [k, x.closed]))));
}

console.log('\n── X. every DRIVEN classification has a driver that ran');
const missing = [...usedDrivers].filter((d) => !DRIVERS[d]);
ok('X1 every DRIVEN class names a driver that exists and ran in C/O/M', missing.length === 0, missing.join(', '));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
