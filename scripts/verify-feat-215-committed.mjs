#!/usr/bin/env node
/**
 * verify-feat-215-committed.mjs — FEAT-215 r15: contract-verify (and plain-verify) COMMITTED code.
 *
 * THE PROPERTY. `independent-verify --ticket T --range A..HEAD` binds a verdict to T's code as it
 * is committed at HEAD: the frozen set is the WHOLE of every commit in the range whose message
 * names T (no `--files` subsetting), the base must reach back to the upstream, the record is
 * refused when HEAD moved since the run, and the verdict counts only while HEAD still holds the
 * frozen blobs and only for T. The contract and H1-H4 stay in the prompt.
 *
 * Cases (each must FAIL on the pre-r15 tree: FEAT215_TREE=<export of 2779c6f/eba4d7a>):
 *   K1  critique #1 — a retry that adds/drops files around an earlier BROKEN is refused earlier-block
 *       (contractPassCheck side via record rows, and board-tool's recorded side via the store);
 *       a partial fix (one shared file changed) is a new question.
 *   K2  critique #2 — the frozen set is every non-board file of every T-naming commit; --files that
 *       omits one is refused omits-ticket-file.
 *   K3  critique #3 — a base later than merge-base(HEAD, @{upstream}) is refused base-too-late.
 *   K4  critique #4 — recording after HEAD moved is refused head-moved; the entry binds the frozen
 *       blobs (bound_files from the manifest).
 *   K5  a range verdict for T stops counting once a later commit changes one of T's files.
 *   K6  a verdict over files that are not T's never counts for T (not-ticket-file at freeze;
 *       candidate-mismatch at record; a forged entry bound to U is not counted for T at read time).
 *   K7  the composed prompt for --ticket T --range carries the contract block and H1-H4 (on the
 *       REAL repo when FEAT215_REAL_PROMPT=1, else a scratch repo).
 *
 * Real artifacts: a copy of the REAL board (busy state). Synthetic, said so: the scratch git
 * history (a drain commit interleaving three tickets, later commits), the reach records (built by
 * the harness's own buildReachRecord), and the session transcripts the contract writer checks.
 *
 *   node scripts/verify-feat-215-committed.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { spawnSync } from 'node:child_process';
import { mkdtempScratch } from './lib/scratch.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const TREE = process.env.FEAT215_TREE ? path.resolve(process.env.FEAT215_TREE) : path.resolve(HERE, '..');
const REPO = path.resolve(HERE, '..');
const imp = (p) => import(url.pathToFileURL(path.join(TREE, 'scripts', p)).href);

let pass = 0; let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}`); } else { fail += 1; console.log(`FAIL  ${name}${detail ? `\n        observed: ${String(detail).slice(0, 400)}` : ''}`); }
};
const scratch = mkdtempScratch('feat215-cm-');
process.env.ORCHARD_REACH_LOG = path.join(scratch, 'reach-tags.jsonl');
process.env.ORCHARD_CONTRACT_AUDIT = path.join(scratch, 'audit.jsonl');
process.env.CLAUDE_STATION_DATA = path.join(scratch, 'station-data');
delete process.env.ORCHARD_CONTRACT_GATING;

const RT = await imp('lib/reach-tags.mjs');
const CC = await imp('lib/closure-contract.mjs');
const VS = await imp('lib/verification-source.mjs');
const CS = await imp('lib/candidate-store.mjs');
const { boardTool } = await imp('board-tool.mjs');
const SP = await import(url.pathToFileURL(path.join(TREE, 'src', 'lib', 'session-provenance.mjs')).href);

const USER = '0f215c00-0000-4000-8000-000000000001';
const SAYS = 'the export button does nothing when i click it, pls fix';
const TROOT = path.join(scratch, 'troot');
fs.mkdirSync(path.join(TROOT, 'projects', 'p'), { recursive: true });
fs.writeFileSync(path.join(TROOT, 'projects', 'p', `${USER}.jsonl`), [
  { type: 'user', uuid: `${USER}-1`, message: { content: SAYS } },
  { type: 'assistant', uuid: `${USER}-a`, message: { content: [{ type: 'text', text: 'on it' }] } },
].map((d) => JSON.stringify(d)).join('\n') + '\n');
process.env.ORCHARD_TRANSCRIPT_ROOTS = TROOT;
SP.recordSessionProvenance(USER, 'user', { source: 'probe' });
const DEFER = 'FINDING: export retries twice on a 500 || HIT: NONE || REACH: UNREACHABLE || SEV: low || EVIDENCE: scripts/x.mjs || WHY: only a forged record';

const call = (fn) => { try { return { v: fn() }; } catch (e) { return { err: e }; } };
const codeOf = (r) => (r?.ok === false ? r.refusal?.code ?? 'refused' : r?.err ? (r.err.code ?? r.err.name) : 'accepted');

try {
  /* ── setup: real board copy + scratch history with an upstream ── */
  const R = path.join(scratch, 'repo'); const UP = path.join(scratch, 'up.git');
  // The real board when present; a verifier's clean room strips docs/bugs by design, so a SYNTHETIC
  // busy board (110 record tickets, mixed verification history) is built through the real writer instead.
  const REAL_BOARD = fs.existsSync(path.join(REPO, 'docs', 'bugs', 'INDEX.md'));
  fs.mkdirSync(path.join(R, 'docs', 'bugs'), { recursive: true });
  fs.writeFileSync(path.join(R, 'package.json'), `${JSON.stringify({ name: 'scratch', private: true, type: 'module' })}\n`);
  if (REAL_BOARD) fs.cpSync(path.join(REPO, 'docs', 'bugs'), path.join(R, 'docs', 'bugs'), { recursive: true });
  else {
    console.log('NOTE  docs/bugs is absent (clean room): building a SYNTHETIC busy board through board-tool file/verified');
    fs.writeFileSync(path.join(R, 'docs', 'bugs', 'INDEX.md'), '# Board\n\n## Open\n\n| ID | Title | Owner | Status | Sev |\n|----|-------|-------|--------|-----|\n\n## Done\n\n| ID | Title | Owner | Status | Sev |\n|----|-------|-------|--------|-----|\n\n## Shipped earlier (pre-tracker)\n\n');
    for (let i = 0; i < 110; i += 1) {
      const r = await boardTool(['file', `--json=${JSON.stringify({ type: ['bug', 'feature'][i % 2], title: `synthetic ticket ${i} about the export flow`, severity: ['low', 'medium', 'high'][i % 3], summary: `export case ${i} misbehaves`, impact_if_we_wait: 'users keep hitting it', current_need: 'fix and verify it', area: 'board', success_criteria: ['export downloads the file'], verification_class: 'fix' })}`], { root: R });
      if (r.ok === false) throw new Error(`synthetic board: file refused: ${JSON.stringify(r.refusal).slice(0, 300)}`);
      if (i % 5 === 1 || i % 5 === 2) {
        const v = await boardTool(['verified', `--id=${r.id}`, '--provider=openai', `--run=01f215c0-0000-7000-8000-${String(i).padStart(12, '0')}`, `--verdict=${i % 5 === 1 ? 'HOLDS' : 'BROKEN'}`, '--author=synthetic history'], { root: R });
        if (v.ok === false) throw new Error(`synthetic board: verified refused: ${JSON.stringify(v.refusal).slice(0, 300)}`);
      }
    }
  }
  fs.mkdirSync(path.join(R, 'src'), { recursive: true });
  const git = (args, cwd = R) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
  git(['init', '-q', '--bare', UP], scratch);
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t']); git(['config', 'user.name', 't']);
  fs.writeFileSync(path.join(R, 'src', 'a.mjs'), 'export const a = 0;\n');
  git(['add', '-A']); git(['commit', '-q', '-m', 'scratch board']);
  git(['remote', 'add', 'origin', UP]); git(['push', '-q', '-u', 'origin', 'main']);
  const BASE = git(['rev-parse', 'HEAD']);
  const BD = path.join(R, 'docs', 'bugs');
  const fileOf = (id) => fs.readdirSync(BD).find((f) => f.startsWith(`${id}-`) && f.endsWith('.md'));
  const readT = (id) => fs.readFileSync(path.join(BD, fileOf(id)), 'utf8');
  const recOf = (id) => { const m = /^```orchard-ticket\n([\s\S]*?)\n```/.exec(readT(id)); return m ? JSON.parse(m[1]) : null; };
  const ids = fs.readdirSync(BD).map((f) => /^([A-Z]+-\d+)-.*\.md$/.exec(f)?.[1]).filter(Boolean);
  const pool = ids.filter((id) => { const r = recOf(id); return r && !fs.existsSync(CC.contractFile(BD, id)) && r.work_state === 'open' && !(r.verification ?? []).length && r.flow !== 'branch'; });
  ok(`K0 ${REAL_BOARD ? 'real' : 'SYNTHETIC'} board copy: ${ids.length} tickets, ${pool.length} fresh record tickets`, ids.length > 100 && pool.length >= 5);
  const [T, U, W] = pool;
  const w = (rel, s) => fs.writeFileSync(path.join(R, rel), s);
  // c1: a drain commit interleaving T, U and W (one file shared, board edits too).
  w('src/a.mjs', 'export const a = 1; // T\nexport const u = 1; // U\n'); w('src/b.mjs', 'export const b = 1; // T\n');
  w('src/u.mjs', 'export const onlyU = 1;\n');
  fs.appendFileSync(path.join(BD, fileOf(T)), '\n');
  git(['add', '-A']); git(['commit', '-q', '-m', `drain: server core — ${T}, ${U}, ${W}`]);
  // c2: U alone, c3: T follow-up
  w('src/c.mjs', 'export const c = 1; // U\n'); git(['add', '-A']); git(['commit', '-q', '-m', `${U}: more`]);
  w('src/d.mjs', 'export const d = 1; // T\n'); git(['add', '-A']); git(['commit', '-q', '-m', `${T}: follow-up`]);
  const RANGE = `${BASE}..HEAD`;
  const declare = (id) => boardTool(['contract', `--id=${id}`, `--user-words=${SAYS}`, '--derived-acceptance=clicking export downloads the file', `--session=${USER}`, '--author=feat-215 r15 probe'], { root: R });
  const d = await declare(T);
  ok('K0b contract declared for T from the user\'s own words (checked)', d.ok !== false && d.contract?.source?.words === 'checked', JSON.stringify(d).slice(0, 300));
  const freeze = (id, extra = {}) => call(() => CS.freezeCommitted({ repo: R, id, range: RANGE, ...extra }));
  let runN = 0; const runId = () => `01f215c0-0000-7000-8000-${String(++runN).padStart(12, '0')}`;
  const record = (o) => RT.appendReachRecord(RT.buildReachRecord({
    runId: o.run, ticket: o.ticket, repo: R, provider: 'anthropic', model: 'claude-opus-5-5', candidate: o.m.hash,
    verdict: o.verdict ?? 'BROKEN', findingLines: o.lines ?? [DEFER], policy: CC.contractPolicy(o.verdict ?? 'BROKEN', o.lines ?? [DEFER], CC.readContract(BD, o.ticket).contract),
    sameProvider: true, fallbackReason: 'openai-quota-exhausted',
    closureFacts: { fixerExit: 0, draft: false, draftLaterRuns: 0, gitCommonDir: CC.gitCommonDirOf(R), candidateTicket: o.m.ticket, contentKey: CC.candidateContentKey(o.m), contentFiles: typeof CC.candidateContentRows === 'function' ? CC.candidateContentRows(o.m) : undefined },
  }));
  const verified = (id, run, cand, { verdict = 'HOLDS', cp = true } = {}) => boardTool(['verified', `--id=${id}`, '--provider=anthropic', '--model=claude-opus-5-5', `--run=${run}`, `--verdict=${verdict}`,
    ...(cp ? ['--contract-pass'] : []), `--candidate=${cand}`, '--same-provider', '--fallback-reason=openai-quota-exhausted', '--author=feat-215 r15 probe'], { root: R });
  const safe = async (fn) => { try { return await fn(); } catch (e) { return { ok: false, refusal: { code: e.code ?? e.name, message: e.message } }; } };

  /* ── K2: whole-commit coverage ── */
  console.log('── K2 coverage is the whole of every commit naming T');
  const f0 = freeze(T);
  const paths = f0.v ? f0.v.files.map((f) => f.path).join(',') : String(f0.err?.message);
  ok('K2a T\'s frozen set = every non-board file of the T-naming commits (a,b,u from the drain commit; d from the follow-up; not U-only c)', paths === 'src/a.mjs,src/b.mjs,src/d.mjs,src/u.mjs', paths);
  ok('K2b the frozen set never includes the board surface', f0.v ? !f0.v.files.some((f) => f.path.startsWith('docs/')) : false);
  const f2 = freeze(T, { files: ['src/b.mjs'] });
  ok('K2c --files that omits T\'s hardest files is refused omits-ticket-file', codeOf(f2) === 'omits-ticket-file', `${codeOf(f2)} ${f2.err?.message ?? ''}`);
  ok('K2d the identity is mode committed, pins HEAD and per-file blobs', f0.v?.mode === 'committed' && f0.v.head === git(['rev-parse', 'HEAD']) && f0.v.files.every((f) => /^[0-9a-f]{40}$/.test(f.blob)));
  ok('K2e the disclosure names other tickets by commit (U, W from the drain commit)', f0.v ? [U, W].every((t) => f0.v.disclosure.otherTickets.includes(t)) : false, JSON.stringify(f0.v?.disclosure?.otherTickets));

  /* ── K3: late base ── */
  console.log('── K3 the base must reach back to the upstream');
  const late = call(() => CS.freezeCommitted({ repo: R, id: T, range: `${git(['rev-parse', 'HEAD~1'])}..HEAD` }));
  ok('K3 a base after merge-base(HEAD,@{upstream}) (hides the drain commit) is refused base-too-late', codeOf(late) === 'base-too-late', `${codeOf(late)} ${late.err?.message ?? (late.v ? `froze ${late.v.files.map((f) => f.path)}` : '')}`);
  const notHead = call(() => CS.freezeCommitted({ repo: R, id: T, range: `${BASE}..HEAD~1` }));
  ok('K3b a range not ending at HEAD is refused head-moved', codeOf(notHead) === 'head-moved', codeOf(notHead));
  const junk = call(() => CS.freezeCommitted({ repo: R, id: T, range: `${BASE}..HEAD..junk` }));
  ok('K3c a range with an extra segment (A..HEAD..junk) is refused bad-range, not silently truncated', codeOf(junk) === 'bad-range', codeOf(junk));

  /* ── K6: other tickets' files ── */
  console.log('── K6 a verdict over files that are not T\'s never counts for T');
  const f6 = freeze(T, { files: ['src/a.mjs', 'src/b.mjs', 'src/d.mjs', 'src/u.mjs', 'src/c.mjs'] });
  ok('K6a naming a file no T-naming commit touched (src/c.mjs, U only) is refused not-ticket-file', codeOf(f6) === 'not-ticket-file', `${codeOf(f6)} ${f6.err?.message ?? ''}`);
  const fu = freeze(U);
  const ru = runId();
  if (fu.v) record({ run: ru, ticket: T, m: fu.v, verdict: 'HOLDS', lines: [] });
  const k6b = fu.v ? await safe(() => verified(T, ru, fu.v.hash, { cp: false })) : { ok: false, refusal: { code: 'no-freeze' } };
  ok('K6b a committed candidate frozen for U, recorded for T (plain HOLDS), is refused candidate-mismatch', codeOf(k6b) === 'candidate-mismatch', `${codeOf(k6b)} ${k6b?.refusal?.message ?? ''}`);
  const forged = { provider: 'anthropic', model: 'claude-opus-5-5', run_id: runId(), verdict: 'holds', verdict_on: '2026-11-30', recorded_at: new Date().toISOString(), author: 'forged', recorded_by: 'board-tool', harness: 'scripts/independent-verify.mjs', candidate: 'f'.repeat(64), verify_mode: 'committed', bound_head: git(['rev-parse', 'HEAD']), bound_ticket: U, bound_files: [{ path: 'src/c.mjs', blob: git(['rev-parse', 'HEAD:src/c.mjs']), mode: '100644' }], same_provider: true };
  const cnt = VS.countableEntries([forged], { boardDir: BD, id: T });
  ok('K6c a committed HOLDS bound to U, forged onto T\'s record, does not count for T', !VS.isIndependentlyVerified([forged], { boardDir: BD, id: T }) && cnt[0]?.verdict === 'broken', JSON.stringify(cnt[0]?.verdict));

  /* ── K1: retry-shopping by adding / dropping files ── */
  console.log('── K1 a retry that adds or drops files does not dodge an earlier BROKEN');
  const m = f0.v;
  // A mixed-shaped earlier run over a SUBSET (only a.mjs, same bytes) blocked under the contract.
  const subset = m ? { ...m, files: m.files.filter((f) => f.path === 'src/a.mjs') } : null;
  const rBlock = runId();
  if (subset) RT.appendReachRecord(RT.buildReachRecord({ runId: rBlock, ticket: T, repo: R, provider: 'anthropic', model: 'claude-opus-5-5', candidate: 'e'.repeat(64), verdict: 'BROKEN',
    findingLines: ['FINDING: export drops the header || HIT: C1 || REACH: REACHABLE || SEV: high || EVIDENCE: node x.mjs || WHY: a user clicking export hits it'],
    policy: CC.contractPolicy('BROKEN', ['FINDING: export drops the header || HIT: C1 || REACH: REACHABLE || SEV: high || EVIDENCE: node x.mjs || WHY: a user clicking export hits it'], CC.readContract(BD, T).contract),
    sameProvider: true, fallbackReason: 'openai-quota-exhausted',
    closureFacts: { fixerExit: 0, draft: false, draftLaterRuns: 0, gitCommonDir: CC.gitCommonDirOf(R), candidateTicket: T, contentKey: CC.candidateContentKey(subset), contentFiles: typeof CC.candidateContentRows === 'function' ? CC.candidateContentRows(subset) : undefined } }));
  const rRetry = runId();
  if (m) record({ run: rRetry, ticket: T, m });
  const k1a = m ? await safe(() => verified(T, rRetry, m.hash)) : { ok: false, refusal: { code: 'no-freeze' } };
  ok('K1a superset retry (more files, the blocked file byte-identical) after a blocking run → refused earlier-block (contractPassCheck)', codeOf(k1a) === 'earlier-block', `${codeOf(k1a)} ${k1a?.refusal?.message ?? ''}`);
  // Recorded side (board-tool): a plain BROKEN already on the ticket (no reach record of its own), on a
  // MIXED candidate over one file; the file is then committed with one more, and the committed freeze
  // (a superset, the blocked file byte-identical) tries a contract pass — same code, refused.
  const T3 = pool[4]; await declare(T3);
  w('src/k1x.mjs', 'export const x = 1;\n');
  const mx = call(() => CS.freezeMixed({ repo: R, id: T3, files: ['src/k1x.mjs'] }));
  const rB = runId();
  const k1pre = mx.v ? await safe(() => boardTool(['verified', `--id=${T3}`, '--provider=anthropic', '--model=claude-opus-5-5', `--run=${rB}`, '--verdict=BROKEN', `--candidate=${mx.v.hash}`, '--same-provider', '--fallback-reason=openai-quota-exhausted', '--author=probe'], { root: R })) : null;
  w('src/k1y.mjs', 'export const y = 1;\n'); git(['add', '-A']); git(['commit', '-q', '-m', `${T3}: export`]);
  const big = call(() => CS.freezeCommitted({ repo: R, id: T3, range: RANGE }));
  const rS = runId(); if (big.v) record({ run: rS, ticket: T3, m: big.v });
  const k1b = big.v ? await safe(() => verified(T3, rS, big.v.hash)) : { ok: false, refusal: { code: 'no-freeze', message: big.err?.message } };
  ok('K1b recorded side: a BROKEN on a candidate whose files are a byte-identical SUBSET → refused earlier-block', codeOf(k1pre) === 'accepted' && codeOf(k1b) === 'earlier-block', `pre=${codeOf(k1pre)} ${k1pre?.refusal?.message ?? ''} / ${codeOf(k1b)} ${k1b?.refusal?.message ?? ''}`);
  const rows = big.v && typeof CC.candidateContentRows === 'function' ? CC.candidateContentRows(big.v) : null;
  const changedRows = rows ? rows.map((r, i) => (i === 0 ? [r[0], 'a'.repeat(64)] : r)) : null;
  ok('K1c a partial fix (one shared file\'s bytes changed) is NOT the same code — a new question', typeof CC.sameCodeRows === 'function' && !!rows && !CC.sameCodeRows(changedRows, rows));

  /* ── K4 + K5: record binding and read-time currency ── */
  console.log('── K4/K5 record binding and read-time currency');
  const T2 = pool[3]; await declare(T2);
  w('src/t2.mjs', 'export const t2 = 1;\n'); git(['add', '-A']); git(['commit', '-q', '-m', `${T2}: export`]);
  const f4 = freeze(T2);
  const r4 = runId(); if (f4.v) record({ run: r4, ticket: T2, m: f4.v });
  // HEAD moves (an unrelated commit) before recording.
  w('src/zz.mjs', 'export const zz = 1;\n'); git(['add', '-A']); git(['commit', '-q', '-m', 'unrelated']);
  const before = readT(T2);
  const k4a = f4.v ? await safe(() => verified(T2, r4, f4.v.hash)) : { ok: false, refusal: { code: 'no-freeze' } };
  ok('K4a recording after HEAD moved since the run is refused head-moved, nothing written', codeOf(k4a) === 'head-moved' && readT(T2) === before, `${codeOf(k4a)} ${k4a?.refusal?.message ?? ''}`);
  const f4b = freeze(T2);
  const r4b = runId(); if (f4b.v) record({ run: r4b, ticket: T2, m: f4b.v });
  const k4b = f4b.v ? await safe(() => verified(T2, r4b, f4b.v.hash)) : { ok: false, refusal: { code: 'no-freeze' } };
  const e4 = recOf(T2)?.verification?.at(-1);
  ok('K4b at the run\'s own HEAD it records a contract pass bound to the frozen blobs (bound_head, bound_ticket, bound_files)', codeOf(k4b) === 'accepted' && e4?.verify_mode === 'committed' && e4.bound_head === f4b.v.head && e4.bound_ticket === T2 && JSON.stringify(e4.bound_files) === JSON.stringify([{ path: 'src/t2.mjs', blob: f4b.v.files[0].blob, mode: f4b.v.files[0].mode }]) && VS.entryProblems(e4).length === 0, `${codeOf(k4b)} ${k4b?.refusal?.message ?? ''} ${JSON.stringify(e4)?.slice(0, 300)}`);
  const v1 = VS.ticketVerifications(BD, { id: T2, markdown: readT(T2) });
  const TS = await imp('lib/ticket-schema.mjs');
  const sumOf = () => TS.parseTicket(readT(T2), { file: fileOf(T2), mode: 'auto', boardDir: BD })?.summary;
  ok('K5a it counts: verified (and the summary chokepoint reads it verified)', v1.verified === true && recOf(T2)?.work_state === 'verified' && sumOf()?.work_state === 'verified', JSON.stringify({ v: v1.verified, ws: sumOf()?.work_state }));
  // Board-only commit (the record itself) does not un-count it.
  git(['add', '-A']); git(['commit', '-q', '-m', `${T2}: record verdict`]);
  ok('K5b a later commit that touches only the board keeps it counting', VS.ticketVerifications(BD, { id: T2, markdown: readT(T2) }).verified === true);
  w('src/t2.mjs', 'export const t2 = 2; // changed after the verdict\n'); git(['add', '-A']); git(['commit', '-q', '-m', `${T2}: tweak`]);
  const v2 = VS.ticketVerifications(BD, { id: T2, markdown: readT(T2) });
  const sum = sumOf();
  ok('K5c a later commit changing T\'s file: the range verdict stops counting (ticketVerifications not verified)', v2.verified === false && v2.counted.at(-1)?.verdict === 'broken', JSON.stringify({ v: v2.verified, c: v2.counted?.at(-1)?.verdict }));
  ok('K5d …and the summary chokepoint no longer reads it verified', sum?.work_state === 'in_verification', JSON.stringify({ ws: sum?.work_state }));
  ok('K5e no board dir → fail-safe: a committed HOLDS does not count', !VS.isIndependentlyVerified([e4], { boardDir: null, id: T2 }));
  // r16 (clean-room finding): the binding is blob AND mode — a chmod or a file→symlink swap is a change.
  const at = (rel) => { const [mode, , blob] = git(['ls-tree', 'HEAD', '--', rel]).split(/\s+/); return { path: rel, blob, mode }; };
  const entryAt = (rel) => ({ ...e4, run_id: runId(), bound_head: git(['rev-parse', 'HEAD']), bound_files: [at(rel)] });
  const e5 = entryAt('src/t2.mjs');
  const counts = (e) => VS.isIndependentlyVerified([e], { boardDir: BD, id: T2 });
  ok('K5f (control) an entry bound to HEAD\'s current blob+mode counts', counts(e5) && VS.entryProblems(e5).length === 0, JSON.stringify(e5.bound_files));
  fs.chmodSync(path.join(R, 'src', 't2.mjs'), 0o755); git(['add', '-A']); git(['commit', '-q', '-m', `${T2}: chmod`]);
  ok('K5g a later commit changing only a bound file\'s MODE (644→755) stops it counting', !counts(e5), JSON.stringify(at('src/t2.mjs')));
  fs.writeFileSync(path.join(R, 'src', 'lnk.mjs'), 't2.mjs'); git(['add', '-A']); git(['commit', '-q', '-m', `${T2}: lnk`]);
  const e6 = entryAt('src/lnk.mjs');
  const c6 = counts(e6);
  fs.rmSync(path.join(R, 'src', 'lnk.mjs')); fs.symlinkSync('t2.mjs', path.join(R, 'src', 'lnk.mjs')); git(['add', '-A']); git(['commit', '-q', '-m', `${T2}: lnk as symlink`]);
  ok('K5h a regular file swapped for a symlink with the SAME blob bytes stops it counting', c6 && at('src/lnk.mjs').blob === e6.bound_files[0].blob && !counts(e6), JSON.stringify({ c6, now: at('src/lnk.mjs') }));
  ok('K5i an entry whose bound_files omit mode is malformed (entryProblems) and does not count', VS.entryProblems({ ...e5, bound_files: [{ path: 'src/t2.mjs', blob: e5.bound_files[0].blob }] }).length > 0 && !counts({ ...e5, bound_files: [{ path: 'src/t2.mjs', blob: e5.bound_files[0].blob }] }));

  /* ── K7: the prompt ── */
  console.log('── K7 the prompt carries the contract and H1-H4');
  const ivRepo = process.env.FEAT215_REAL_PROMPT === '1' ? REPO : R;
  const ivTicket = process.env.FEAT215_REAL_PROMPT === '1' ? (process.env.FEAT215_REAL_TICKET || 'BUG-315') : T2;
  const ivRange = process.env.FEAT215_REAL_PROMPT === '1' ? 'origin/main..HEAD' : `${BASE}..HEAD`;
  const iv = spawnSync(process.execPath, [path.join(TREE, 'scripts', 'independent-verify.mjs'), '--repo', ivRepo, '--ticket', ivTicket, '--range', ivRange, '--print-prompt', '--max-diff-bytes', '8000000'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env } });
  const pr = iv.stdout || '';
  ok(`K7 --ticket ${ivTicket} --range composes (${ivRepo === REPO ? 'REAL repo' : 'scratch'}): contract block + H1..H4 + committed disclosure`, iv.status === 0 && /H1/.test(pr) && /H2/.test(pr) && /H3/.test(pr) && /H4/.test(pr) && /COMMITTED CODE/.test(pr) && pr.includes(ivRepo === REPO ? 'User' : SAYS), `exit ${iv.status}: ${(iv.stderr || '').split('\n').filter((l) => /mode|refus|error|die|--/i.test(l)).slice(-4).join(' | ')}`);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
