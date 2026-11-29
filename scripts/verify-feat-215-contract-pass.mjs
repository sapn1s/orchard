#!/usr/bin/env node
/**
 * verify-feat-215-contract-pass.mjs — FEAT-215 OPTION A (user decision d5661e78, "215 yes").
 *
 * THE PROPERTY: a raw-BROKEN run whose every finding is deferred under the ticket's closure
 * contract (no REACHABLE, evidenced finding hits the user's contract or H1-H4; unclear labels
 * block) can be recorded as a HOLDS — `board-tool verified --verdict=HOLDS --contract-pass` — and
 * then the ONE proof rule counts it (work_state verified, push survey sees HOLDS). It is refused
 * in every other case, and nothing is written on a refusal. The contract's words must be the
 * user's own (checked, from a user-started session — the r3 BROKEN finding of run 74b7090e).
 *
 * Real artifacts: a copy of the REAL board (busy state, every live ticket and the real FEAT-215
 * contract), the REAL composed verdicts FEAT-208 verifiers returned (fixtures/feat-208), and —
 * when FEAT215_REAL_REACH points at a copy of the machine's reach log — every real record in it.
 * Synthetic, said so: the labels added to the real findings, the reach records (the harness's own
 * builder, buildReachRecord, with the closure facts a run would carry), and the session
 * transcripts / provenance records the contract writer checks.
 *
 * MUST-FAIL: run against the pre-option-A tree (FEAT215_TREE=<exported HEAD>) — G1 fails there.
 *
 * Needs git (scratch repos): run confined —
 *   node scripts/confined-run.mjs -- node scripts/verify-feat-215-contract-pass.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { spawnSync } from 'node:child_process';
import { mkdtempScratch } from './lib/scratch.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const TREE = process.env.FEAT215_TREE ? path.resolve(process.env.FEAT215_TREE) : path.resolve(HERE, '..');
const REPO = path.resolve(HERE, '..');
const FIX = path.join(REPO, 'scripts', 'fixtures', 'feat-208');
const imp = (p) => import(url.pathToFileURL(path.join(TREE, 'scripts', p)).href);

let pass = 0; let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}`); } else { fail += 1; console.log(`FAIL  ${name}${detail ? `\n        observed: ${detail}` : ''}`); }
};
const scratch = mkdtempScratch('feat215-cp-');
process.env.ORCHARD_REACH_LOG = path.join(scratch, 'reach-tags.jsonl');
process.env.ORCHARD_CONTRACT_AUDIT = path.join(scratch, 'audit.jsonl');
process.env.CLAUDE_STATION_DATA = path.join(scratch, 'station-data');
delete process.env.ORCHARD_CONTRACT_GATING;

const RT = await imp('lib/reach-tags.mjs');
const CC = await imp('lib/closure-contract.mjs');
const VC = await imp('lib/verdict-contract.mjs');
const VS = await imp('lib/verification-source.mjs');
const CS = await imp('lib/candidate-store.mjs');
const { boardTool } = await imp('board-tool.mjs');
const SP = await import(url.pathToFileURL(path.join(TREE, 'src', 'lib', 'session-provenance.mjs')).href);

// Sessions (synthetic transcripts): the user's own; a dispatched lane (Dispatch: first message);
// a lane with a normal-looking opener whose provenance record says an agent started it; and a
// user session that is later found (provenance) to be agent-started.
const USER = '0f215a00-0000-4000-8000-000000000001';
const LANE_DISPATCH = '0f215a00-0000-4000-8000-000000000002';
const LANE_RECORD = '0f215a00-0000-4000-8000-000000000003';
const LATER_LANE = '0f215a00-0000-4000-8000-000000000004';
const SAYS = 'the export button does nothing when i click it, pls fix';
const SAYS2 = 'and the csv must keep its header row';
const TROOT = path.join(scratch, 'troot');
fs.mkdirSync(path.join(TROOT, 'projects', 'p'), { recursive: true });
const tx = (sid, first, ...more) => fs.writeFileSync(path.join(TROOT, 'projects', 'p', `${sid}.jsonl`), [
  { type: 'user', uuid: `${sid}-1`, message: { content: first } },
  { type: 'assistant', uuid: `${sid}-a`, message: { content: [{ type: 'text', text: 'on it' }] } },
  ...more.map((m, i) => ({ type: 'user', uuid: `${sid}-${i + 2}`, message: { content: m } })),
].map((d) => JSON.stringify(d)).join('\n') + '\n');
tx(USER, SAYS, SAYS2);
tx(LANE_DISPATCH, `Dispatch: ticket=FEAT-999 phase=fixing round=1 class=fix\n\n${SAYS}`, SAYS2);
tx(LANE_RECORD, SAYS, SAYS2);
tx(LATER_LANE, SAYS, SAYS2);
process.env.ORCHARD_TRANSCRIPT_ROOTS = TROOT;
SP.recordSessionProvenance(USER, 'user', { source: 'probe' });
SP.recordSessionProvenance(LANE_RECORD, 'agent', { source: 'probe' });

const real = [1, 2, 3].map((i) => fs.readFileSync(path.join(FIX, `real-verdict-r${i}.txt`), 'utf8'));
const LBL = {
  D: '|| HIT: NONE || REACH: UNREACHABLE || SEV: low || EVIDENCE: scripts/fixtures/feat-208/real-verdict-r1.txt || WHY: only a hand-forged record produces this input',
  B: '|| HIT: H1 || REACH: REACHABLE || SEV: high || EVIDENCE: node scripts/board-tool.mjs verified --id X || WHY: a careless agent retrying a copied command hits this',
  X: '|| HIT: C9 || REACH: REACHABLE || SEV: low || EVIDENCE: n/a || WHY: unclear',
};
const labelled = (text, mode) => { let k = 0; return VC.validateVerdict(text.split('\n').map((l) => { if (!/^FINDING:/.test(l)) return l; const m = mode === 'M' ? (k % 2 === 0 ? 'D' : 'B') : mode; k += 1; return `${l} ${LBL[m]}`; }).join('\n')).findings; };

try {
  /* ── setup: a busy-state scratch board (copy of the real one) in a git repo ── */
  const R = path.join(scratch, 'repo');
  // The real board when it is here; in a verifier's clean room docs/bugs is stripped by design, so
  // a SYNTHETIC busy board is built instead through the real writer (said so in the output):
  // 110 record tickets in mixed states (fresh, verified by a HOLDS, BROKEN history) + 3 legacy prose ones.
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
        const v = await boardTool(['verified', `--id=${r.id}`, '--provider=openai', `--run=01f215b0-0000-7000-8000-${String(i).padStart(12, '0')}`, `--verdict=${i % 5 === 1 ? 'HOLDS' : 'BROKEN'}`, '--author=synthetic history'], { root: R });
        if (v.ok === false) throw new Error(`synthetic board: verified refused: ${JSON.stringify(v.refusal).slice(0, 300)}`);
      }
    }
    for (let i = 0; i < 3; i += 1) fs.writeFileSync(path.join(R, 'docs', 'bugs', `BUG-${970 + i}-legacy-prose-ticket-${i}.md`), `# BUG-${970 + i} — legacy prose ticket ${i}\n\n**Status:** OPEN\n**Severity:** low\n\n## Activity log (APPEND-ONLY)\n\n### 2026-01-0${i + 1} — someone\n- filed in prose\n`);
  }
  fs.mkdirSync(path.join(R, 'src'), { recursive: true });
  const git = (args, cwd = R) => spawnSync('git', args, { cwd, encoding: 'utf8' });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-q', '-m', 'scratch board']);
  const BD = path.join(R, 'docs', 'bugs');
  const fileOf = (id) => fs.readdirSync(BD).find((f) => f.startsWith(`${id}-`) && f.endsWith('.md'));
  const readT = (id) => fs.readFileSync(path.join(BD, fileOf(id)), 'utf8');
  const recOf = (id) => { const m = /^```orchard-ticket\n([\s\S]*?)\n```/.exec(readT(id)); return m ? JSON.parse(m[1]) : null; };
  const ids = fs.readdirSync(BD).map((f) => /^([A-Z]+-\d+)-.*\.md$/.exec(f)?.[1]).filter(Boolean);
  const pool = ids.filter((id) => { const r = recOf(id); return r && !fs.existsSync(CC.contractFile(BD, id)) && r.work_state === 'open' && !(r.verification ?? []).length; });
  const legacy = ids.find((id) => !recOf(id) && !fs.existsSync(CC.contractFile(BD, id)));
  ok(`G0 the ${REAL_BOARD ? 'real' : 'SYNTHETIC'} board copy has ${ids.length} tickets, ${pool.length} fresh record tickets and a legacy prose ticket`, ids.length > 100 && pool.length >= 12 && !!legacy, JSON.stringify({ n: ids.length, pool: pool.length, legacy }));
  let pi = 0; const nextTicket = () => pool[pi++];

  const declare = async (id, extra = []) => boardTool(['contract', `--id=${id}`, `--user-words=${SAYS}`, '--derived-acceptance=clicking export downloads the file', `--session=${USER}`, '--author=feat-215 A probe', ...extra], { root: R });
  let fileN = 0;
  const freeze = (id) => {
    const rel = `src/f${++fileN}.mjs`;
    fs.writeFileSync(path.join(R, rel), `export const v = ${fileN};\n`);
    return CS.freezeCandidate({ repo: R, id, files: [rel], acceptForeign: [rel] }).hash;
  };
  // (Computed here when the tree under test has no CC.gitCommonDirOf — the pre-option-A HEAD.)
  const commonDir = (d) => (typeof CC.gitCommonDirOf === 'function' ? CC.gitCommonDirOf(d) : path.resolve(d, git(['rev-parse', '--git-common-dir'], d).stdout.trim()));
  let runN = 0;
  const runId = () => `01f215a0-0000-7000-8000-${String(++runN).padStart(12, '0')}`;
  /** The harness's own record for one composed verdict (what independent-verify writes in contract mode). */
  const record = (o) => {
    const rc = CC.readContract(BD, o.policyTicket ?? o.ticket);
    const lines = o.lines;
    const policy = o.policy === null ? null : (o.policy ?? CC.contractPolicy(o.verdict ?? 'BROKEN', o.policyLines ?? lines, rc.contract));
    const rec = RT.buildReachRecord({
      runId: o.run, ticket: o.ticket, repo: o.repo ?? R, provider: 'anthropic', model: 'claude-opus-5-5', candidate: o.candidate,
      verdict: o.verdict ?? 'BROKEN', findingLines: lines, policy, sameProvider: true, fallbackReason: 'openai-quota-exhausted',
      closureFacts: o.facts === null ? null : { fixerExit: 0, draft: false, draftLaterRuns: 0, gitCommonDir: commonDir(R), candidateTicket: o.ticket, ...(o.facts ?? {}) },
    });
    if (o.mutate) o.mutate(rec);
    if (o.raw) fs.appendFileSync(RT.reachLogPath(), `${JSON.stringify(rec)}\n`); else RT.appendReachRecord(rec);
    return rec;
  };
  const verified = (id, run, candidate, { verdict = 'HOLDS', pass: cp = true, extra = [] } = {}) => boardTool(['verified', `--id=${id}`, '--provider=anthropic', '--model=claude-opus-5-5', `--run=${run}`, `--verdict=${verdict}`,
    ...(cp ? ['--contract-pass'] : []), ...(candidate ? [`--candidate=${candidate}`] : []), '--same-provider', '--fallback-reason=openai-quota-exhausted', '--author=feat-215 A probe', ...extra], { root: R });
  const codeOf = (r) => (r?.ok === false ? r.refusal?.code ?? 'refused' : 'accepted');
  /** A refusal case: refused with `want`, and the ticket file is byte-identical. */
  const refused = async (name, id, fn, want) => {
    const before = readT(id);
    let r; try { r = await fn(); } catch (e) { r = { ok: false, refusal: { code: e.code ?? e.name, message: e.message } }; }
    ok(`${name} → refused ${want}, nothing written`, codeOf(r) === want && readT(id) === before, `${codeOf(r)}: ${String(r?.refusal?.message ?? '').slice(0, 260)}${readT(id) === before ? '' : ' [FILE CHANGED]'}`);
  };
  const D1 = labelled(real[0], 'D'); const D2 = labelled(real[1], 'D');

  /* ── G. the contract pass ─────────────────────────────────────────── */
  console.log('── G. board-tool verified --contract-pass');
  const t1 = nextTicket();
  const d1 = await declare(t1);
  ok(`G0 ${t1}: contract declared from the user's own session (words checked)`, d1.ok !== false && d1.contract?.source?.words === 'checked', JSON.stringify(d1).slice(0, 300));
  const c1 = freeze(t1); const r1 = runId();
  record({ run: r1, ticket: t1, candidate: c1, lines: D1 });
  const g1 = await verified(t1, r1, c1);
  const e1 = recOf(t1)?.verification?.at(-1);
  ok(`G1 an all-deferred raw BROKEN (${D1.length} real findings) is recorded as a contract-pass HOLDS`, codeOf(g1) === 'accepted' && e1?.verdict === 'holds' && e1.raw_verdict === 'broken' && e1.closure === 'contract' && e1.blocking === 0 && e1.deferred?.length === D1.length && e1.contract_hash === CC.readContract(BD, t1).contract.hash && e1.candidate === c1, `${codeOf(g1)} ${g1?.refusal?.message ?? ''} ${JSON.stringify(e1)}`);
  const pv = VS.ticketVerifications(BD, { id: t1, markdown: readT(t1) });
  ok('G1b the one proof rule counts it: verified, work_state verified', pv.verified === true && VS.isIndependentlyVerified(pv.entries) && recOf(t1)?.work_state === 'verified', JSON.stringify({ v: pv.verified, ws: recOf(t1)?.work_state }));
  ok('G1c the entry passes the one validator', VS.entryProblems(e1 ?? {}).length === 0, JSON.stringify(VS.entryProblems(e1 ?? {})));
  ok('G1d the prose echo never hides the raw verdict', /VERDICT: HOLDS \(CONTRACT PASS: raw BROKEN; 0 blocking, \d+ deferred/.test(readT(t1)) && /SAME-PROVIDER/.test(readT(t1).split('\n').find((l) => /CONTRACT PASS/.test(l)) ?? ''));
  const st = spawnSync(process.execPath, [path.join(TREE, 'scripts', 'board-status.mjs'), t1], { cwd: R, encoding: 'utf8', env: { ...process.env, ORCHARD_BOARD_TOOL_ROOT: R } });
  ok('G1e board-status shows HOLDS (CONTRACT PASS: raw BROKEN, N deferred)', /HOLDS \(CONTRACT PASS: raw BROKEN, \d+ deferred\)/.test(st.stdout), st.stdout.split('\n').filter((l) => /HOLDS|Verified|contract/i.test(l)).join(' | ').slice(0, 400) || st.stderr.slice(0, 300));
  await refused('G2 the same run again (duplicate)', t1, () => verified(t1, r1, c1), 'duplicate');
  await refused('G2b the same run re-recorded as its raw BROKEN', t1, () => verified(t1, r1, c1, { verdict: 'BROKEN', pass: false }), 'duplicate');
  // G3: a later REAL BROKEN (blocking) demotes — the fold is unchanged.
  const r3 = runId(); record({ run: r3, ticket: t1, candidate: c1, lines: labelled(real[2], 'B') });
  const g3 = await verified(t1, r3, c1, { verdict: 'BROKEN', pass: false });
  ok('G3 a later blocking BROKEN, recorded as BROKEN, demotes the contract pass (in_verification)', codeOf(g3) === 'accepted' && recOf(t1)?.work_state === 'in_verification' && !VS.ticketVerifications(BD, { id: t1, markdown: readT(t1) }).verified, `${codeOf(g3)} ${g3?.refusal?.message ?? ''} ws=${recOf(t1)?.work_state}`);

  const t2 = nextTicket(); await declare(t2); const c2 = freeze(t2);
  const rb = runId(); record({ run: rb, ticket: t2, candidate: c2, lines: labelled(real[0], 'M') });
  await refused('G4 one REACHABLE H1 finding among deferred ones', t2, () => verified(t2, rb, c2), 'contract-blocks');
  const rx = runId(); const cx = freeze(t2); record({ run: rx, ticket: t2, candidate: cx, lines: labelled(real[1], 'X') });
  await refused('G5 unclear labels (HIT C9, EVIDENCE n/a)', t2, () => verified(t2, rx, cx), 'contract-blocks');
  const rz = runId(); const cz = freeze(t2); record({ run: rz, ticket: t2, candidate: cz, lines: [] });
  await refused('G6 a raw BROKEN with no finding line', t2, () => verified(t2, rz, cz), 'contract-blocks');
  // G7 retry-shopping: a blocking run, then a friendlier re-run on the SAME candidate.
  const ry = runId(); record({ run: ry, ticket: t2, candidate: c2, lines: D2 });
  await refused('G7 a friendlier re-run on the same candidate after a blocking run (record side)', t2, () => verified(t2, ry, c2), 'earlier-block');
  const t3 = nextTicket(); await declare(t3); const c3 = freeze(t3);
  const rp = runId(); await verified(t3, rp, c3, { verdict: 'BROKEN', pass: false }); // a recorded BROKEN with no local record
  const rq = runId(); record({ run: rq, ticket: t3, candidate: c3, lines: D1 });
  await refused('G7b a recorded BROKEN (no record of its own) on the same candidate is not overridden (entry side)', t3, () => verified(t3, rq, c3), 'earlier-block');
  const c3b = freeze(t3); const rr = runId(); record({ run: rr, ticket: t3, candidate: c3b, lines: D1 });
  const g7c = await verified(t3, rr, c3b);
  ok('G7c a NEW candidate (the fix) is a new question: its all-deferred BROKEN passes', codeOf(g7c) === 'accepted' && recOf(t3)?.work_state === 'verified', `${codeOf(g7c)} ${g7c?.refusal?.message ?? ''}`);

  const t4 = nextTicket(); await declare(t4); const c4 = freeze(t4);
  const wrongT = runId(); record({ run: wrongT, ticket: t1, policyTicket: t1, candidate: c4, lines: D1 });
  await refused('G8 a run that verified ANOTHER ticket', t4, () => verified(t4, wrongT, c4), 'contract-mismatch');
  await refused('G9 a run with no reach record', t4, () => verified(t4, runId(), c4), 'no-run-record');
  const rc4 = runId(); record({ run: rc4, ticket: t4, candidate: c4, lines: D1 });
  const otherCand = freeze(t4);
  await refused('G10 --candidate other than the run verified', t4, () => verified(t4, rc4, otherCand), 'candidate-mismatch');
  await refused('G10b no --candidate', t4, () => verified(t4, rc4, null), 'candidate-mismatch');
  await refused('G11 --contract-pass with --verdict=BROKEN', t4, () => verified(t4, rc4, c4, { verdict: 'BROKEN' }), 'bad-verdict');
  const rh = runId(); const ch = freeze(t4); record({ run: rh, ticket: t4, candidate: ch, verdict: 'HOLDS', lines: [] });
  await refused('G12 a raw HOLDS with --contract-pass', t4, () => verified(t4, rh, ch), 'not-broken');
  const rf = runId(); const cf = freeze(t4); record({ run: rf, ticket: t4, candidate: cf, lines: D1, facts: { fixerExit: 1 } });
  await refused('G13 the fixer\'s own test exited 1 in the run', t4, () => verified(t4, rf, cf), 'fixer-test-failed');
  const rf2 = runId(); const cf2 = freeze(t4); record({ run: rf2, ticket: t4, candidate: cf2, lines: D1, facts: { fixerExit: null } });
  await refused('G13b the fixer test exit is unknown', t4, () => verified(t4, rf2, cf2), 'fixer-test-failed');
  const rd = runId(); const cd = freeze(t4); record({ run: rd, ticket: t4, candidate: cd, lines: D1, facts: { draft: true, draftLaterRuns: 2 } });
  await refused('G14 a filed-draft verdict with uncited later runs', t4, () => verified(t4, rd, cd), 'draft-verdict');
  const rn = runId(); const cn = freeze(t4); record({ run: rn, ticket: t4, candidate: cn, lines: D1, facts: null });
  await refused('G15 a record without closure facts (pre-option-A run)', t4, () => verified(t4, rn, cn), 'no-closure-facts');
  const rl = runId(); const cl = freeze(t4); record({ run: rl, ticket: t4, candidate: cl, lines: D1, raw: true, mutate: (r) => { for (const f of r.findings) delete f.line; } });
  await refused('G16 a record without raw finding lines (pre-option-A run)', t4, () => verified(t4, rl, cl), 'no-finding-lines');
  const ri = runId(); const ci = freeze(t4); record({ run: ri, ticket: t4, candidate: ci, lines: labelled(real[0], 'B'), policyLines: D1 });
  await refused('G17 a stored policy that disagrees with its own finding lines (tampered)', t4, () => verified(t4, ri, ci), 'record-inconsistent');
  const rk = runId(); const ck = freeze(t4); record({ run: rk, ticket: t4, candidate: ck, lines: D1, policy: null });
  await refused('G18 a BROKEN composed without the contract (no policy)', t4, () => verified(t4, rk, ck), 'no-policy');
  const rcf = runId(); const ccf = freeze(t4); record({ run: rcf, ticket: t4, candidate: ccf, lines: D1 }); record({ run: rcf, ticket: t4, candidate: c4, lines: D1 });
  await refused('G19 a run whose records disagree (candidate)', t4, () => verified(t4, rcf, ccf), 'run-record-conflict');
  const ro = runId(); const co = freeze(t4); record({ run: ro, ticket: t4, candidate: co, lines: D1, repo: path.join(scratch, 'some-other-project'), facts: { gitCommonDir: path.join(scratch, 'some-other-project', '.git') } });
  await refused('G20 a run from another project\'s repo', t4, () => verified(t4, ro, co), 'contract-mismatch');
  const rw = runId(); const cw = freeze(t4); record({ run: rw, ticket: t4, candidate: cw, lines: D1, facts: { candidateTicket: t1 } });
  await refused('G21 a candidate frozen for another ticket', t4, () => verified(t4, rw, cw), 'candidate-mismatch');
  process.env.ORCHARD_CONTRACT_GATING = 'off';
  const rg = runId(); const cg = freeze(t4); record({ run: rg, ticket: t4, candidate: cg, lines: D1 });
  await refused('G22 kill switch ORCHARD_CONTRACT_GATING=off', t4, () => verified(t4, rg, cg), 'contract-gating-off');
  delete process.env.ORCHARD_CONTRACT_GATING;
  // G23 the contract amended after the run → stale.
  const rs = runId(); const cs = freeze(t4); record({ run: rs, ticket: t4, candidate: cs, lines: D1 });
  const am = await boardTool(['contract', `--id=${t4}`, `--user-words=${SAYS}`, `--user-words=${SAYS2}`, '--derived-acceptance=clicking export downloads the file', `--session=${USER}`, '--author=feat-215 A probe', '--amend', '--why=the user added the header row'], { root: R });
  ok('G23a amend from the user session (new quote) accepted, old quote carried', codeOf(am) === 'accepted' && CC.readContract(BD, t4).contract.user_words.length === 2, `${codeOf(am)} ${am?.refusal?.message ?? ''}`);
  await refused('G23 a run judged under the contract before it was amended', t4, () => verified(t4, rs, cs), 'stale-contract');
  const rs2 = runId(); const cs2 = freeze(t4); record({ run: rs2, ticket: t4, candidate: cs2, lines: D1 });
  const g23c = await verified(t4, rs2, cs2);
  ok('G23c a run under the amended contract passes', codeOf(g23c) === 'accepted', `${codeOf(g23c)} ${g23c?.refusal?.message ?? ''}`);

  /* ── M. r8: IV mx1tqfeu-046918b4 findings A1/A1b/A2/A3 ───────────── */
  console.log('\n── M. retry after a failed fixer / draft, and the kill switch (r8)');
  const tM = nextTicket(); await declare(tM);
  const c8M = freeze(tM); const rfaM = runId(); record({ run: rfaM, ticket: tM, candidate: c8M, lines: D1, facts: { fixerExit: 1 } });
  await refused('M1a the fixer test exited 1 on candidate X', tM, () => verified(tM, rfaM, c8M), 'fixer-test-failed');
  const rfbM = runId(); record({ run: rfbM, ticket: tM, candidate: c8M, lines: D1 });
  await refused('M1 a re-run on the SAME candidate whose fixer test now passes (A1)', tM, () => verified(tM, rfbM, c8M), 'earlier-block');
  const c8dM = freeze(tM); const rdaM = runId(); record({ run: rdaM, ticket: tM, candidate: c8dM, lines: D1, facts: { draft: true, draftLaterRuns: 1 } });
  await refused('M2a a filed-draft verdict on candidate Y', tM, () => verified(tM, rdaM, c8dM), 'draft-verdict');
  const rdbM = runId(); record({ run: rdbM, ticket: tM, candidate: c8dM, lines: D1 });
  await refused('M2 a re-run on the SAME candidate after the draft refusal (A1b)', tM, () => verified(tM, rdbM, c8dM), 'earlier-block');
  const c8uM = freeze(tM); const ruaM = runId(); record({ run: ruaM, ticket: tM, candidate: c8uM, lines: D1, facts: { fixerExit: null } });
  const rubM = runId(); record({ run: rubM, ticket: tM, candidate: c8uM, lines: D1 });
  const m3M = await verified(tM, rubM, c8uM);
  ok('M3 an earlier run with an UNKNOWN fixer exit (no --run) does not poison a later run that ran the test', codeOf(m3M) === 'accepted', `${codeOf(m3M)} ${m3M?.refusal?.message ?? ''}`);
  // A2: the switch's spelling.
  const offs = ['off', 'OFF', ' off ', '0', 'false', 'no', 'disabled', 'of'];
  const ons = [undefined, '', 'on', '1', 'true', 'yes', 'enabled'];
  const offBad = offs.filter((v) => CC.contractGatingOn({ ORCHARD_CONTRACT_GATING: v }));
  const onBad = ons.filter((v) => !CC.contractGatingOn(v === undefined ? {} : { ORCHARD_CONTRACT_GATING: v }));
  ok('M4 every disabling spelling (off/0/false/no/disabled, and a typo) switches gating off; unset/on/1/true/yes keep it on (A2)', !offBad.length && !onBad.length, JSON.stringify({ offBad, onBad }));
  process.env.ORCHARD_CONTRACT_GATING = '0';
  const c8zM = freeze(tM); const rz0M = runId(); record({ run: rz0M, ticket: tM, candidate: c8zM, lines: D1 });
  await refused('M5 ORCHARD_CONTRACT_GATING=0 refuses a new pass', tM, () => verified(tM, rz0M, c8zM), 'contract-gating-off');
  // A3: a STANDING contract pass (t3 closed on one in G7c) is suspended while the switch is off.
  delete process.env.ORCHARD_CONTRACT_GATING;
  const t3Before = readT(t3);
  const onV = VS.ticketVerifications(BD, { id: t3, markdown: t3Before });
  process.env.ORCHARD_CONTRACT_GATING = 'off';
  const offV = VS.ticketVerifications(BD, { id: t3, markdown: t3Before });
  ok('M6 switch off: the standing contract pass no longer counts (verified false, suspended 1) (A3)', onV.verified === true && offV.verified === false && offV.suspended >= 1 && offV.entries.length === onV.entries.length, JSON.stringify({ on: onV.verified, off: offV.verified, s: offV.suspended }));
  ok('M6b switch off: the exported proof rule agrees', VS.isIndependentlyVerified(offV.entries) === false);
  const BMod = await imp('board.mjs');
  const offT = BMod.readTickets(BD).tickets.get(t3) ?? null;
  ok('M7 switch off: the board reads it as not verified (verifiedBy null, workState in_verification)', !!offT && !offT.verifiedBy && offT.workState === 'in_verification', JSON.stringify({ found: !!offT, vb: !!offT?.verifiedBy, ws: offT?.workState }));
  const offSt = spawnSync(process.execPath, [path.join(TREE, 'scripts', 'board-status.mjs'), t3], { cwd: R, encoding: 'utf8', env: { ...process.env, ORCHARD_BOARD_TOOL_ROOT: R } });
  ok('M8 switch off: board-status marks the pass SUSPENDED', /CONTRACT PASS: raw BROKEN, \d+ deferred; SUSPENDED/.test(offSt.stdout), offSt.stdout.split('\n').filter((l) => /CONTRACT|Verified/i.test(l)).join(' | ').slice(0, 300));
  const sat = await CS.ticketSatisfied(R, { hash: c3b }, t3);
  ok('M9 switch off: the candidate commit rule no longer counts the pass', sat?.ok === false, JSON.stringify(sat).slice(0, 300));
  ok('M10 switch off: the ticket file is untouched (the pass stays recorded)', readT(t3) === t3Before);
  delete process.env.ORCHARD_CONTRACT_GATING;
  const backV = VS.ticketVerifications(BD, { id: t3, markdown: readT(t3) });
  const sat2 = await CS.ticketSatisfied(R, { hash: c3b }, t3);
  ok('M11 switch back on: the same pass counts again (proof rule and candidate rule)', backV.verified === true && backV.suspended === 0 && sat2?.ok === true, JSON.stringify({ v: backV.verified, sat2 }).slice(0, 300));

  /* ── N. r9: IV mx1u2s7u-03fc5c49 findings #1–#4 ─────────────────── */
  console.log('\n── N. suspended passes demote; amended contracts; re-frozen candidates (r9)');
  const closeOnPass = async () => {
    const t = nextTicket(); await declare(t); const c = freeze(t); const r = runId(); record({ run: r, ticket: t, candidate: c, lines: D1 });
    const g = await verified(t, r, c); if (codeOf(g) !== 'accepted' || recOf(t)?.work_state !== 'verified') throw new Error(`closeOnPass ${t}: ${codeOf(g)} ${g?.refusal?.message ?? ''}`);
    return { t, c, r };
  };
  const vNow = (t) => VS.ticketVerifications(BD, { id: t, markdown: readT(t) });
  const boardOf = (t) => (BMod.readTickets(BD).tickets.get(t) ?? null);
  // #1 a blocking BROKEN recorded while the switch is off demotes the stored state.
  const n1 = await closeOnPass();
  process.env.ORCHARD_CONTRACT_GATING = 'off';
  const rn1 = runId(); record({ run: rn1, ticket: n1.t, candidate: n1.c, lines: labelled(real[2], 'B') });
  const gn1 = await verified(n1.t, rn1, n1.c, { verdict: 'BROKEN', pass: false });
  delete process.env.ORCHARD_CONTRACT_GATING;
  ok('N1 switch off: a blocking BROKEN on a contract-closed ticket demotes the STORED state (in_verification) (#1)', codeOf(gn1) === 'accepted' && recOf(n1.t)?.work_state === 'in_verification', `${codeOf(gn1)} ${gn1?.refusal?.message ?? ''} ws=${recOf(n1.t)?.work_state}`);
  ok('N1b switch back on: still not verified, and the board agrees (no VERIFIED / done)', vNow(n1.t).verified === false && boardOf(n1.t)?.workState !== 'verified' && !boardOf(n1.t)?.verifiedBy, JSON.stringify({ v: vNow(n1.t).verified, ws: boardOf(n1.t)?.workState }));
  // #4 the advised revert: record the raw BROKEN of the very run that closed on the contract.
  const n4 = await closeOnPass();
  process.env.ORCHARD_CONTRACT_GATING = 'off';
  const gn4 = await verified(n4.t, n4.r, n4.c, { verdict: 'BROKEN', pass: false });
  delete process.env.ORCHARD_CONTRACT_GATING;
  ok('N2 switch off: the raw BROKEN of the run that closed on the contract can be recorded (the advised revert) and demotes (#4)', codeOf(gn4) === 'accepted' && recOf(n4.t)?.work_state === 'in_verification', `${codeOf(gn4)} ${gn4?.refusal?.message ?? ''} ws=${recOf(n4.t)?.work_state}`);
  ok('N2b switch back on: the reverted ticket stays not verified', vNow(n4.t).verified === false);
  const n5 = await closeOnPass();
  await refused('N2c switch ON: the raw BROKEN of a STANDING contract pass is still a duplicate', n5.t, () => verified(n5.t, n5.r, n5.c, { verdict: 'BROKEN', pass: false }), 'duplicate');
  // #2 an amended contract un-stands the pass judged under the old one.
  const n2 = await closeOnPass();
  const am2 = await boardTool(['contract', `--id=${n2.t}`, `--user-words=${SAYS}`, `--user-words=${SAYS2}`, '--derived-acceptance=clicking export downloads the file', '--derived-acceptance=the export carries a header row', `--session=${USER}`, '--author=feat-215 A probe', '--amend', '--why=the user added the header row'], { root: R });
  const v2 = vNow(n2.t);
  ok('N3 after the contract is amended, the pass judged under the old contract no longer counts (#2)', codeOf(am2) === 'accepted' && v2.verified === false && v2.suspended === 1, JSON.stringify({ am: codeOf(am2), v: v2.verified, s: v2.suspended }));
  const sat3 = await CS.ticketSatisfied(R, { hash: n2.c }, n2.t);
  ok('N3b ... nor satisfies its candidate for commit', sat3?.ok === false, JSON.stringify(sat3).slice(0, 200));
  const st3 = spawnSync(process.execPath, [path.join(TREE, 'scripts', 'board-status.mjs'), n2.t], { cwd: R, encoding: 'utf8', env: { ...process.env, ORCHARD_BOARD_TOOL_ROOT: R } });
  ok('N3c ... and board-status marks it SUSPENDED; the board reads it in_verification', /CONTRACT PASS: raw BROKEN, \d+ deferred; SUSPENDED/.test(st3.stdout) && boardOf(n2.t)?.workState === 'in_verification', st3.stdout.split('\n').filter((l) => /CONTRACT/i.test(l)).join(' | ').slice(0, 300));
  const rn2 = runId(); record({ run: rn2, ticket: n2.t, candidate: n2.c, lines: D1 });
  const gn2 = await verified(n2.t, rn2, n2.c);
  ok('N3d a fresh run under the amended contract closes it again', codeOf(gn2) === 'accepted' && vNow(n2.t).verified === true, `${codeOf(gn2)} ${gn2?.refusal?.message ?? ''}`);
  // #3 byte-identical files re-frozen after an unrelated commit moved the base.
  const tn3 = nextTicket(); await declare(tn3);
  const reln3 = `src/n3-${++fileN}.mjs`; fs.writeFileSync(path.join(R, reln3), 'export const n3 = 1;\n');
  const cn3a = CS.freezeCandidate({ repo: R, id: tn3, files: [reln3], acceptForeign: [reln3] }).hash;
  const rn3a = runId(); record({ run: rn3a, ticket: tn3, candidate: cn3a, lines: labelled(real[0], 'M'), facts: { contentKey: CC.candidateContentKey(CS.loadCandidate(CS.repoInfo(R).store, cn3a)) } });
  fs.writeFileSync(path.join(R, 'src', 'unrelated-n3.mjs'), 'export const u = 1;\n'); git(['add', 'src/unrelated-n3.mjs']); git(['commit', '-q', '-m', 'unrelated commit moves the base']);
  const cn3b = CS.freezeCandidate({ repo: R, id: tn3, files: [reln3], acceptForeign: [reln3] }).hash;
  const keyB = CC.candidateContentKey(CS.loadCandidate(CS.repoInfo(R).store, cn3b));
  ok('N4a the re-freeze on the moved base is a NEW candidate hash with the SAME content key', cn3a !== cn3b && keyB === CC.candidateContentKey(CS.loadCandidate(CS.repoInfo(R).store, cn3a)), JSON.stringify({ a: cn3a.slice(0, 12), b: cn3b.slice(0, 12) }));
  const rn3b = runId(); record({ run: rn3b, ticket: tn3, candidate: cn3b, lines: D2, facts: { contentKey: keyB } });
  await refused('N4 a friendlier run on byte-identical files re-frozen after the base moved (record side) (#3)', tn3, () => verified(tn3, rn3b, cn3b), 'earlier-block');
  const tn3e = nextTicket(); await declare(tn3e);
  const reln3e = `src/n3e-${++fileN}.mjs`; fs.writeFileSync(path.join(R, reln3e), 'export const n3e = 1;\n');
  const cn3e = CS.freezeCandidate({ repo: R, id: tn3e, files: [reln3e], acceptForeign: [reln3e] }).hash;
  await verified(tn3e, runId(), cn3e, { verdict: 'BROKEN', pass: false });
  fs.writeFileSync(path.join(R, 'src', 'unrelated-n3e.mjs'), 'export const u = 2;\n'); git(['add', 'src/unrelated-n3e.mjs']); git(['commit', '-q', '-m', 'another unrelated commit']);
  const cn3f = CS.freezeCandidate({ repo: R, id: tn3e, files: [reln3e], acceptForeign: [reln3e] }).hash;
  const rn3f = runId(); record({ run: rn3f, ticket: tn3e, candidate: cn3f, lines: D1, facts: { contentKey: CC.candidateContentKey(CS.loadCandidate(CS.repoInfo(R).store, cn3f)) } });
  await refused('N4b ... and a recorded BROKEN (no record of its own) on the old hash holds the re-freeze too (entry side)', tn3e, () => verified(tn3e, rn3f, cn3f), 'earlier-block');
  fs.writeFileSync(path.join(R, reln3e), 'export const n3e = 2; // the fix\n');
  const cn3g = CS.freezeCandidate({ repo: R, id: tn3e, files: [reln3e], acceptForeign: [reln3e] }).hash;
  const rn3g = runId(); record({ run: rn3g, ticket: tn3e, candidate: cn3g, lines: D1, facts: { contentKey: CC.candidateContentKey(CS.loadCandidate(CS.repoInfo(R).store, cn3g)) } });
  const gn3g = await verified(tn3e, rn3g, cn3g);
  ok('N4c CHANGED files (the fix) are a new question: the all-deferred run passes', codeOf(gn3g) === 'accepted', `${codeOf(gn3g)} ${gn3g?.refusal?.message ?? ''}`);

  /* ── O. r10: IV mx1une9q-740e9ea2 — a suspended pass counts as its raw BROKEN ── */
  console.log('\n── O. a suspended pass never lets an older HOLDS for superseded code stand (r10)');
  const olderHoldsThenPass = async () => {
    const t = nextTicket(); await declare(t);
    const cA = freeze(t); const rA = runId(); record({ run: rA, ticket: t, candidate: cA, verdict: 'HOLDS', lines: [] });
    const gA = await verified(t, rA, cA, { pass: false });
    const cB = freeze(t); const rB = runId(); record({ run: rB, ticket: t, candidate: cB, lines: D1 });
    const gB = await verified(t, rB, cB);
    if (codeOf(gA) !== 'accepted' || codeOf(gB) !== 'accepted') throw new Error(`olderHoldsThenPass ${t}: ${codeOf(gA)}/${codeOf(gB)} ${gB?.refusal?.message ?? gA?.refusal?.message ?? ''}`);
    return { t, cA, cB };
  };
  const o1 = await olderHoldsThenPass();
  ok('O0 setup: plain HOLDS on candidate A, then a contract pass on B — verified', vNow(o1.t).verified === true);
  process.env.ORCHARD_CONTRACT_GATING = 'off';
  const o1v = vNow(o1.t); const o1b = boardOf(o1.t);
  const o1st = spawnSync(process.execPath, [path.join(TREE, 'scripts', 'board-status.mjs'), o1.t], { cwd: R, encoding: 'utf8', env: { ...process.env, ORCHARD_BOARD_TOOL_ROOT: R } });
  const o1satA = await CS.ticketSatisfied(R, { hash: o1.cA }, o1.t); const o1satB = await CS.ticketSatisfied(R, { hash: o1.cB }, o1.t);
  delete process.env.ORCHARD_CONTRACT_GATING;
  ok('O1 switch off: the older plain HOLDS for superseded candidate A does NOT become the standing proof (not verified, board not verified)', o1v.verified === false && !o1b?.verifiedBy && o1b?.workState !== 'verified', JSON.stringify({ v: o1v.verified, ws: o1b?.workState }));
  ok('O1b switch off: board-status shows no standing HOLDS (Verified-by not YES)', !/Verified-by:?\s*YES/i.test(o1st.stdout) && /SUSPENDED/.test(o1st.stdout), o1st.stdout.split('\n').filter((l) => /Verified|SUSPENDED/i.test(l)).join(' | ').slice(0, 300));
  ok('O1c switch off: neither candidate is commit-satisfied', o1satA?.ok === false && o1satB?.ok === false, JSON.stringify({ a: o1satA?.ok, b: o1satB?.ok }));
  ok('O1d switch back on: verified again on the pass', vNow(o1.t).verified === true);
  const o2 = await olderHoldsThenPass();
  const am3 = await boardTool(['contract', `--id=${o2.t}`, `--user-words=${SAYS}`, `--user-words=${SAYS2}`, '--derived-acceptance=clicking export downloads the file', '--derived-acceptance=the export carries a header row', `--session=${USER}`, '--author=feat-215 A probe', '--amend', '--why=the user added the header row'], { root: R });
  ok('O2 after an amendment: the older plain HOLDS on A does not stand in for the un-stood pass on B (not verified)', codeOf(am3) === 'accepted' && vNow(o2.t).verified === false && boardOf(o2.t)?.workState !== 'verified', JSON.stringify({ am: codeOf(am3), v: vNow(o2.t).verified, ws: boardOf(o2.t)?.workState }));

  /* ── P. r13 (orchestrator decision b; IV mx1vemr8-5fd0fce2 #2): the kill switch is READ-TIME ── */
  console.log('\n── P. the kill switch and amendments are evaluated at READ time, everywhere; no second command (r13)');
  const TR = await import(url.pathToFileURL(path.join(TREE, 'public', 'lib', 'ticket-record.js')).href);
  let TK = null; try { TK = await import(url.pathToFileURL(path.join(TREE, 'src', 'server', 'tickets.ts')).href); } catch (e) { console.log(`NOTE  tickets.ts not importable here: ${e.message.slice(0, 160)}`); }
  /** What the ticket PAGE shows: the server's detail through the client's own view + proof pill rule. */
  const pageOf = (t) => {
    const d = TK.readTicket(R, t); const v = TR.ticketView(d);
    return { ws: v.workState, section: d.section, listWs: TK.listTickets(R).tickets.find((x) => x.id === t)?.workState ?? null, broken: TR.outstandingBroken(v.verification), verified: TR.isIndependentlyVerified(v.verification) };
  };
  const statusOf = (t) => spawnSync(process.execPath, [path.join(TREE, 'scripts', 'board-status.mjs'), t], { cwd: R, encoding: 'utf8', env: { ...process.env, ORCHARD_BOARD_TOOL_ROOT: R } }).stdout;
  const p1 = await closeOnPass();
  const p1Before = readT(p1.t);
  const p1On = pageOf(p1.t);
  ok('P0 setup: a standing pass reads verified on the page (server detail → ticketView), the list and the board', p1On.ws === 'verified' && p1On.listWs === 'verified' && p1On.verified && !p1On.broken && boardOf(p1.t)?.workState === 'verified', JSON.stringify(p1On));
  process.env.ORCHARD_CONTRACT_GATING = 'off';
  const p1Off = pageOf(p1.t); const p1b = boardOf(p1.t); const p1st = statusOf(p1.t);
  const p1sat = await CS.ticketSatisfied(R, { hash: p1.c }, p1.t);
  delete process.env.ORCHARD_CONTRACT_GATING;
  ok('must-FAIL P1 switch off ALONE: the ticket page reads in_verification (detail and list), not verified, the raw BROKEN shows (#2)', p1Off.ws === 'in_verification' && p1Off.listWs === 'in_verification' && p1Off.section === 'open' && !p1Off.verified && p1Off.broken, JSON.stringify(p1Off));
  ok('must-FAIL P1b switch off ALONE: the board places it open (in_verification, not done, no verifiedBy)', p1b?.workState === 'in_verification' && p1b?.done === false && !p1b?.verifiedBy, JSON.stringify({ ws: p1b?.workState, done: p1b?.done }));
  ok('must-FAIL P1c switch off ALONE: board-status work_state reads in_verification and says why', /work_state:\s+in_verification\b/.test(p1st) && /contract pass does not count now/.test(p1st), p1st.split('\n').filter((l) => /work_state/.test(l)).join(' | ').slice(0, 300));
  ok('P1d switch off ALONE: the push gate (candidate commit rule) does not count it', p1sat?.ok === false, JSON.stringify(p1sat).slice(0, 200));
  ok('P1e switch off: NOTHING was written (the record still says verified; no second command exists)', readT(p1.t) === p1Before && recOf(p1.t)?.work_state === 'verified');
  const p1Back = pageOf(p1.t);
  ok('P2 switch back on: the same ticket reads verified again everywhere, with no command run', p1Back.ws === 'verified' && p1Back.verified && boardOf(p1.t)?.workState === 'verified' && (await CS.ticketSatisfied(R, { hash: p1.c }, p1.t))?.ok === true, JSON.stringify(p1Back));
  const reGone = await boardTool(['contract-reinstate', '--all'], { root: R });
  ok('P3 the contract-reinstate verb is gone (dead under read-time evaluation)', reGone?.ok === false, JSON.stringify(reGone?.refusal ?? reGone).slice(0, 160));
  // must-FAIL: a non-proving verdict recorded WHILE the switch is off must not bake the switch into
  // the stored state (r9 demoted it; then switching back on left the ticket in_verification).
  const p4 = await closeOnPass();
  process.env.ORCHARD_CONTRACT_GATING = 'off';
  const rp4 = runId(); // an INVALID run has no reach record (the harness records HOLDS|BROKEN only)
  const gp4 = await verified(p4.t, rp4, p4.c, { verdict: 'INVALID', pass: false });
  const p4Off = pageOf(p4.t);
  delete process.env.ORCHARD_CONTRACT_GATING;
  ok('must-FAIL P4 switch off + an INVALID recorded: the stored work_state is not rewritten (it stays verified) but every reader shows in_verification', codeOf(gp4) === 'accepted' && recOf(p4.t)?.work_state === 'verified' && p4Off.ws === 'in_verification', `${codeOf(gp4)} ${gp4?.refusal?.message ?? ''} stored=${recOf(p4.t)?.work_state} page=${p4Off.ws}`);
  ok('must-FAIL P4b ... and switching back on restores verified with no command', pageOf(p4.t).ws === 'verified' && vNow(p4.t).verified === true && boardOf(p4.t)?.workState === 'verified');
  // An amendment: read-time too, the record untouched.
  const p5 = await closeOnPass(); const p5Before = readT(p5.t);
  const amP = await boardTool(['contract', `--id=${p5.t}`, `--user-words=${SAYS}`, `--user-words=${SAYS2}`, '--derived-acceptance=clicking export downloads the file', '--derived-acceptance=the export carries a header row', `--session=${USER}`, '--author=feat-215 A probe', '--amend', '--why=the user added the header row'], { root: R });
  const p5page = pageOf(p5.t);
  const verifRows = (md) => JSON.stringify(/^```orchard-ticket\n([\s\S]*?)\n```/.exec(md) ? JSON.parse(/^```orchard-ticket\n([\s\S]*?)\n```/.exec(md)[1]).verification : null);
  ok('P5 an amendment: the old-contract pass stops counting on the page, the board and board-status; the record\'s verification[] and work_state are not rewritten', codeOf(amP) === 'accepted' && p5page.ws === 'in_verification' && !p5page.verified && boardOf(p5.t)?.workState === 'in_verification' && verifRows(readT(p5.t)) === verifRows(p5Before) && recOf(p5.t)?.work_state === 'verified', JSON.stringify({ am: codeOf(amP), page: p5page, msg: amP?.refusal?.message }).slice(0, 300));

  /* ── Q. r12 carried: a later plain verdict stands; one kill-switch constant ── */
  console.log('\n── Q. a later plain HOLDS stands with the switch off; one kill-switch constant');
  const q1 = await closeOnPass();
  const cq = freeze(q1.t); const rq1 = runId(); record({ run: rq1, ticket: q1.t, candidate: cq, verdict: 'HOLDS', lines: [] });
  const gq = await verified(q1.t, rq1, cq, { pass: false });
  process.env.ORCHARD_CONTRACT_GATING = 'off';
  const offQ = vNow(q1.t).verified; const pageQ = pageOf(q1.t);
  delete process.env.ORCHARD_CONTRACT_GATING;
  ok('Q1 switch off: a pass superseded by a LATER plain HOLDS — the ticket stays verified (proof rule, page, state)', codeOf(gq) === 'accepted' && offQ === true && pageQ.ws === 'verified' && pageQ.verified && recOf(q1.t)?.work_state === 'verified', JSON.stringify({ gq: codeOf(gq), offQ, pageQ }).slice(0, 300));
  // #2 the in-code constant: a copy of the tree under test with CONTRACT_GATING = false.
  const flip = path.join(scratch, 'flip');
  for (const d of ['scripts', path.join('public', 'lib'), path.join('src', 'lib')]) fs.cpSync(path.join(TREE, d), path.join(flip, d), { recursive: true, filter: (src) => !/node_modules|fixtures/.test(src) });
  const vsFile = path.join(flip, 'scripts', 'lib', 'verification-source.mjs');
  const vsSrc = fs.readFileSync(vsFile, 'utf8');
  const ccFile = path.join(flip, 'scripts', 'lib', 'closure-contract.mjs');
  const ccSrc = fs.readFileSync(ccFile, 'utf8');
  // r14: the constant lives in the chokepoint module (contract-gating.mjs); older trees: VS / CC.
  const cgFile = path.join(flip, 'scripts', 'lib', 'contract-gating.mjs');
  const cgSrc = fs.existsSync(cgFile) ? fs.readFileSync(cgFile, 'utf8') : '';
  const constIn = /export const CONTRACT_GATING = true;/.test(cgSrc) ? cgFile : /export const CONTRACT_GATING = true;/.test(vsSrc) ? vsFile : ccFile;
  fs.writeFileSync(constIn, fs.readFileSync(constIn, 'utf8').replace('export const CONTRACT_GATING = true;', 'export const CONTRACT_GATING = false;'));
  const fVS = await import(url.pathToFileURL(vsFile).href); const fCC = await import(url.pathToFileURL(ccFile).href);
  const tStanding = (await closeOnPass()).t; // a fresh standing pass
  const fv = fVS.ticketVerifications(BD, { id: tStanding, markdown: readT(tStanding) });
  ok('Q2 CONTRACT_GATING = false in code: new passes refused AND standing passes stop counting', fCC.contractGatingOn({}) === false && fv.verified === false && fv.suspended >= 1 && fv.withdrawn === true && fVS.effectiveWorkState('verified', fv) === 'in_verification' && vNow(tStanding).verified === true, JSON.stringify({ on: fCC.contractGatingOn({}), v: fv.verified, s: fv.suspended, w: fv.withdrawn, constIn: path.basename(constIn) }));
  const defs = [ccSrc, vsSrc, cgSrc].filter((x) => /export const CONTRACT_GATING\s*=/.test(x)).length;
  ok('Q2b the constant is defined once (the others re-export it)', defs === 1 && /export const CONTRACT_GATING = true;/.test(cgSrc || vsSrc), `definitions: ${defs}`);
  if (cgSrc) {
    const fTS = await import(url.pathToFileURL(path.join(flip, 'scripts', 'lib', 'ticket-schema.mjs')).href);
    const sum = fTS.parseTicket(readT(tStanding), { file: fileOf(tStanding), mode: 'auto', boardDir: BD }).summary;
    ok('Q2c CONTRACT_GATING = false in code: the chokepoint (parseTicket().summary) reads the standing pass in_verification', sum.work_state === 'in_verification' && sum.done === false && sum.storedWorkState === 'verified', JSON.stringify({ ws: sum.work_state, done: sum.done }));
  }

  /* ── R. r13 (orchestrator decision a; IV mx1vemr8-5fd0fce2 #1): branch-flow closes on plain verdicts only ── */
  console.log('\n── R. branch-flow tickets close only on plain verdicts; the harness never offers a contract pass for them (r13)');
  const tR = nextTicket(); await declare(tR);
  // a candidate frozen while the ticket was still legacy flow (freeze refuses branch-flow tickets)
  const rRc = runId(); const cR = freeze(tR); record({ run: rRc, ticket: tR, candidate: cR, lines: D1 });
  const setFlow = await boardTool(['update', `--id=${tR}`, '--flow=branch'], { root: R });
  ok('R0 setup: a contract ticket in branch flow', codeOf(setFlow) === 'accepted' && recOf(tR)?.flow === 'branch', `${codeOf(setFlow)} ${setFlow?.refusal?.message ?? ''}`);
  const rR = runId(); record({ run: rR, ticket: tR, candidate: null, lines: D1 });
  await refused('must-FAIL R1 --contract-pass on a branch-flow ticket (no candidate, as the harness prints in branch mode)', tR, () => verified(tR, rR, null), 'branch-flow');
  await refused('R1b --contract-pass on a branch-flow ticket even with a candidate', tR, () => verified(tR, rRc, cR), 'branch-flow');
  const mm = await verified(tR, rR, null, { verdict: 'HOLDS', pass: false });
  ok('must-FAIL R2 a plain HOLDS on a branch-flow ticket whose run said BROKEN is refused verdict-mismatch, and its hint does NOT suggest --contract-pass', codeOf(mm) === 'verdict-mismatch' && !/contract-pass/.test(mm?.refusal?.message ?? ''), `${codeOf(mm)}: ${String(mm?.refusal?.message ?? '').slice(0, 240)}`);
  const contract = CC.readContract(BD, tR).contract;
  const offerBranch = CC.contractPassOffer?.({ contract, verdict: 'BROKEN', findings: D1, candidate: null, branchTip: 'a'.repeat(40) });
  const offerNoCand = CC.contractPassOffer?.({ contract, verdict: 'BROKEN', findings: D1, candidate: null, branchTip: null });
  const offerFrozen = CC.contractPassOffer?.({ contract, verdict: 'BROKEN', findings: D1, candidate: cR, branchTip: null });
  ok('must-FAIL R3 the harness predicate: no contract pass offered for a branch-flow run or a run with no frozen candidate; offered for a frozen candidate', !!offerBranch && offerBranch.offer === false && /branch-flow/.test(offerBranch.reason) && offerNoCand.offer === false && offerFrozen.offer === true, JSON.stringify({ offerBranch, offerNoCand, offerFrozen }));
  const ivSrc = fs.readFileSync(path.join(TREE, 'scripts', 'independent-verify.mjs'), 'utf8');
  ok('R3b independent-verify prints --contract-pass and "CONTRACT POLICY: PASS" only through that predicate', (ivSrc.match(/CC\.contractPassOffer\(/g) ?? []).length === 2 && !/would_block === 0 && CC\.contractGatingOn\(\)/.test(ivSrc));
  const stR = statusOf(tR);
  ok('R4 board-status says a branch-flow contract ticket closes only on a plain verdict', !/contract policy:.*--contract-pass/.test(stR) || /branch-flow ticket: it closes only on a plain verdict/.test(stR), stR.split('\n').filter((l) => /contract policy/.test(l)).join(' | ').slice(0, 240));
  const plainR = await verified(tR, rR, null, { verdict: 'BROKEN', pass: false });
  ok('R5 the plain BROKEN of that run records fine (the branch-flow ticket proceeds on plain verdicts)', codeOf(plainR) === 'accepted', `${codeOf(plainR)} ${plainR?.refusal?.message ?? ''}`);

  /* ── H. plain verdicts on a contract ticket (bound to the run's own record) ── */
  console.log('\n── H. plain verdicts on a contract ticket');
  const t5 = nextTicket(); await declare(t5); const c5 = freeze(t5);
  const rv = runId(); record({ run: rv, ticket: t5, candidate: c5, lines: labelled(real[0], 'M') });
  await refused('H1 a typed HOLDS for a run whose record says BROKEN', t5, () => verified(t5, rv, c5, { pass: false }), 'verdict-mismatch');
  await refused('H2 a typed HOLDS with no run record (contract ticket)', t5, () => verified(t5, runId(), c5, { pass: false }), 'no-run-record');
  const h3 = await verified(t5, rv, c5, { verdict: 'BROKEN', pass: false });
  ok('H3 the raw BROKEN is still recorded as BROKEN (unchanged path)', codeOf(h3) === 'accepted' && recOf(t5)?.verification?.at(-1)?.verdict === 'broken' && !('closure' in (recOf(t5)?.verification?.at(-1) ?? {})), `${codeOf(h3)} ${h3?.refusal?.message ?? ''}`);
  const c5b = freeze(t5); const rvh = runId(); record({ run: rvh, ticket: t5, candidate: c5b, verdict: 'HOLDS', lines: [] });
  const h4 = await verified(t5, rvh, c5b, { pass: false });
  ok('H4 a real raw HOLDS records as a plain HOLDS (no contract fields)', codeOf(h4) === 'accepted' && recOf(t5)?.work_state === 'verified' && !('closure' in (recOf(t5)?.verification?.at(-1) ?? {})), `${codeOf(h4)} ${h4?.refusal?.message ?? ''}`);

  /* ── I. tickets without a contract: unchanged ─────────────────────── */
  console.log('\n── I. tickets without a contract');
  const t6 = nextTicket(); const c6 = freeze(t6); const r6 = runId();
  RT.appendReachRecord(RT.buildReachRecord({ runId: r6, ticket: t6, repo: R, provider: 'anthropic', model: 'claude-opus-5-5', candidate: c6, verdict: 'BROKEN', findingLines: D1, sameProvider: true, fallbackReason: 'openai-quota-exhausted' }));
  await refused('I1 --contract-pass on a record ticket with no contract', t6, () => verified(t6, r6, c6), 'no-contract');
  const i2 = await verified(t6, runId(), c6, { pass: false });
  ok('I2 a typed HOLDS on a no-contract ticket with no run record is accepted as before', codeOf(i2) === 'accepted' && recOf(t6)?.work_state === 'verified', `${codeOf(i2)} ${i2?.refusal?.message ?? ''}`);
  const i3 = await verified(t6, r6, c6, { verdict: 'HOLDS', pass: false });
  ok('I3 no-contract ticket: a typed verdict is not checked against the run record (legacy behaviour)', codeOf(i3) === 'accepted', `${codeOf(i3)} ${i3?.refusal?.message ?? ''}`);
  const legacyRun = runId();
  await refused(`I4 --contract-pass on a legacy prose ticket (${legacy})`, legacy, () => verified(legacy, legacyRun, null), 'not-a-record');

  /* ── J. whose words: lanes, origin, unchecked (the r3 H4 finding) ─── */
  console.log('\n── J. the contract must carry the user\'s own checked words');
  const t7 = nextTicket();
  await refused('J1 a contract declared from a dispatched lane (Dispatch: first message)', t7, () => boardTool(['contract', `--id=${t7}`, `--user-words=${SAYS}`, '--derived-acceptance=x happens', `--session=${LANE_DISPATCH}`, '--author=p'], { root: R }), 'lane-session');
  ok('J1b nothing was written for it', !fs.existsSync(CC.contractFile(BD, t7)));
  await refused('J2 a contract declared from a lane whose provenance record says agent', t7, () => boardTool(['contract', `--id=${t7}`, `--user-words=${SAYS}`, '--derived-acceptance=x happens', `--session=${LANE_RECORD}`, '--author=p'], { root: R }), 'lane-session');
  const t8 = nextTicket();
  const j3 = await boardTool(['contract', `--id=${t8}`, `--user-words=${SAYS}`, '--derived-acceptance=x happens', `--session=${LATER_LANE}`, '--author=p'], { root: R });
  ok('J3a a contract from a session with no record and a normal opener is accepted (checked)', codeOf(j3) === 'accepted' && j3.contract.source.words === 'checked', `${codeOf(j3)} ${j3?.refusal?.message ?? ''}`);
  SP.recordSessionProvenance(LATER_LANE, 'agent', { source: 'probe' });
  const c8 = freeze(t8); const r8 = runId(); record({ run: r8, ticket: t8, candidate: c8, lines: D1 });
  await refused('J3 a pass whose contract session is (now) known agent-started', t8, () => verified(t8, r8, c8), 'lane-session');
  const am8 = await boardTool(['contract', `--id=${t8}`, `--user-words=${SAYS}`, `--user-words=${SAYS2}`, '--derived-acceptance=x happens', `--session=${USER}`, '--author=p', '--amend', '--why=re-declared from the user session'], { root: R });
  ok('J4 amending from the user session after a lane source re-checks EVERY quote (none carried) and is accepted', codeOf(am8) === 'accepted' && CC.readContract(BD, t8).contract.source.session === USER, `${codeOf(am8)} ${am8?.refusal?.message ?? ''}`);
  const t9 = nextTicket(); await declare(t9);
  await refused('J5 an amendment whose NEW words come from a lane session', t9, () => boardTool(['contract', `--id=${t9}`, `--user-words=${SAYS}`, `--user-words=${SAYS2}`, '--derived-acceptance=clicking export downloads the file', `--session=${LANE_DISPATCH}`, '--author=p', '--amend', '--why=the lane says the user added this'], { root: R }), 'lane-session');
  const t10 = nextTicket();
  await boardTool(['contract', `--id=${t10}`, '--origin=agent', '--derived-acceptance=the export downloads the file', '--author=p'], { root: R });
  const c10 = freeze(t10); const r10 = runId(); record({ run: r10, ticket: t10, candidate: c10, lines: D1 });
  await refused('J6 an agent-origin contract (no user words) cannot close on the policy', t10, () => verified(t10, r10, c10), 'agent-origin');
  const t11 = nextTicket();
  await boardTool(['contract', `--id=${t11}`, '--session=0f215a00-0000-4000-8000-0000000000ff', `--user-words=${SAYS}`, '--derived-acceptance=x happens', '--author=p'], { root: R });
  const c11 = freeze(t11); const r11 = runId(); record({ run: r11, ticket: t11, candidate: c11, lines: D1 });
  await refused('J7 an unchecked contract (transcript not found) cannot close on the policy', t11, () => verified(t11, r11, c11), 'words-unchecked');
  ok('J8 the checker itself says lane-session for both lane shapes, checked for the user', CC.checkUserWords(LANE_DISPATCH, [SAYS]).words === 'lane-session' && CC.checkUserWords(LANE_RECORD, [SAYS]).words === 'lane-session' && CC.checkUserWords(USER, [SAYS]).words === 'checked');

  /* ── K. partial and truncated reads of the reach log (the harness appends concurrently) ── */
  console.log('\n── K. truncated reach log');
  const t12 = nextTicket(); await declare(t12); const c12 = freeze(t12); const r12 = runId();
  const logFile = RT.reachLogPath(); const beforeLen = fs.readFileSync(logFile, 'utf8').length;
  record({ run: r12, ticket: t12, candidate: c12, lines: D2 });
  const full = fs.readFileSync(logFile, 'utf8');
  const rec12 = full.slice(beforeLen);
  const contract12 = CC.readContract(BD, t12).contract;
  const cuts = [0, 1, Math.floor(rec12.length / 4), Math.floor(rec12.length / 2), rec12.length - 2, rec12.length - 1];
  for (const c of cuts) {
    const f = path.join(scratch, `k-${c}.jsonl`); fs.writeFileSync(f, full.slice(0, beforeLen + c));
    const lg = RT.readReachLog(f);
    const mine = lg.records.filter((r) => r.run_id === r12);
    const res = CC.contractPassCheck({ contract: contract12, runRecords: mine, allRecords: lg.records, ticket: t12, boardDir: BD, candidate: c12 });
    // A cut that leaves the whole JSON (only the newline missing) is a complete record; any shorter cut is no record.
    const whole = c >= rec12.length - 1;
    ok(`K1 log cut ${c}/${rec12.length} bytes into this run's record: ${whole ? 'complete JSON → passes' : 'partial → no-run-record, never a pass'} (${res.code ?? 'pass'})`, whole ? res.code === null && mine.length === 1 : res.code === 'no-run-record' && mine.length === 0, `${res.code} ${res.problems.join('; ').slice(0, 200)}`);
  }
  const fl = RT.readReachLog(logFile);
  const resFull = CC.contractPassCheck({ contract: contract12, runRecords: fl.records.filter((r) => r.run_id === r12), allRecords: fl.records, ticket: t12, boardDir: BD, candidate: c12 });
  ok('K2 the complete record passes', resFull.code === null, `${resFull.code} ${resFull.problems.join('; ')}`);
  fs.appendFileSync(logFile, '{"schema":"orchard-reach-tag/1","run_id":"01f215a0-0000-7000-8000-');
  const g12 = await verified(t12, r12, c12);
  ok('K3 a torn TRAILING line (an append in progress) does not block a complete record', codeOf(g12) === 'accepted', `${codeOf(g12)} ${g12?.refusal?.message ?? ''}`);
  fs.writeFileSync(logFile, full);

  /* ── L. real artifacts ────────────────────────────────────────────── */
  console.log('\n── L. real artifacts');
  if (REAL_BOARD) {
    const realRc = CC.readContract(path.join(REPO, 'docs', 'bugs'), 'FEAT-215');
    ok('L1 the real FEAT-215 contract reads valid (sealed)', realRc.contract && realRc.problems.length === 0, JSON.stringify(realRc.problems));
  } else console.log('SKIP  L1 no real board here (clean room)');
  const realReach = process.env.FEAT215_REAL_REACH ? process.env.FEAT215_REAL_REACH.replace(/^~(?=\/)/, os.homedir()) : null;
  if (realReach && fs.existsSync(realReach)) {
    const lg = RT.readReachLog(realReach);
    const withPolicy = lg.records.filter((r) => r.policy);
    const passes = [];
    for (const r of withPolicy) {
      const rc = CC.readContract(path.join(REPO, 'docs', 'bugs'), r.ticket);
      const res = CC.contractPassCheck({ contract: rc.contract, runRecords: lg.records.filter((x) => x.run_id === r.run_id), allRecords: lg.records, ticket: r.ticket, boardDir: path.join(REPO, 'docs', 'bugs'), candidate: r.candidate });
      if (!res.code) passes.push(r.run_id);
    }
    ok(`L2 the real reach log (${lg.records.length} records, ${withPolicy.length} under a contract): no pre-option-A record can close a ticket`, passes.length === 0, passes.join(', '));
  } else {
    console.log('SKIP  L2 FEAT215_REAL_REACH not given (no copy of the machine reach log in this run)');
  }
} catch (e) {
  fail += 1; console.log(`FAIL  suite threw: ${e.stack}`);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
console.log(`\nFEAT-215 option A contract pass: ${pass} passed, ${fail} failed${process.env.FEAT215_TREE ? ` (tree ${process.env.FEAT215_TREE})` : ''}`);
process.exit(fail ? 1 : 0);
