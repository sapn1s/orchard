#!/usr/bin/env node
/**
 * BUG-307 — "a verdict never claims a cross-provider review that did not happen".
 *
 *   node scripts/verify-bug-307.mjs                 (current tree)
 *   BUG307_SCRIPTS=<dir>/scripts node scripts/verify-bug-307.mjs   (must-FAIL: an older tree)
 *
 * When OpenAI quota is spent, independent-verify falls back to the authoring provider
 * (anthropic). Before the fix that fallback was printed to stderr only; the typed
 * verification[] entry said just `provider: anthropic`, indistinguishable from a genuine
 * cross-provider check. The fix persists the provenance:
 *   A. board-tool `verified --same-provider --fallback-reason=<r>` writes
 *      { same_provider: true, fallback_reason } into the typed entry; a cross-provider entry
 *      carries neither; a reason without --same-provider, a multi-line or a >120-char reason
 *      is refused.
 *   B. verification-source entryProblems validates the two fields (boolean / single line).
 *   C. independent-verify heads its verdict printout and verdict-out file with
 *      `SAME-PROVIDER (fallback: <reason>)` and its recommended record command carries the flags
 *      (checked on a fixture trimmed from a REAL run's output, scripts/fixtures/bug-307/same-provider-run.out.txt; a live run via
 *      BUG307_IV_RUN=<run dir>). r6: the suite never reads this machine's reach log or iv-runs store.
 *
 * Board writes go to a scratch board THIS SUITE BUILDS (BUG-307 r5, IV mx1gws09): it never copies
 * the live docs/bugs, so it passes from a clean checkout and in a clean room that strips the board.
 * The board is SYNTHETIC but realistic-state: the ticket carries every verification[] shape that
 * exists on the real board (pre-r2 entries with no same_provider field, an openai entry, r2/r3
 * same_provider:true + fallback_reason, r4 false/null), an Activity log with legacy prose echoes,
 * and a second unrelated ticket, plus an INDEX.md in the board's real layout.
 *   F. r5: a torn line MID-log is refused (reach-log-unreadable); a torn TRAILING line — a write in
 *      progress — is skipped, not refused, and a complete record before it still binds.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempScratch } from './lib/scratch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const SCRIPTS = process.env.BUG307_SCRIPTS ? path.resolve(process.env.BUG307_SCRIPTS) : HERE;
const imp = (rel) => import(pathToFileURL(path.join(SCRIPTS, rel)).href);

let pass = 0; let failN = 0;
function check(name, ok, observed = '') {
  if (ok) pass++; else failN++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && observed !== '' ? `\n        observed: ${String(observed).slice(0, 400)}` : ''}`);
}

/*
 * The SYNTHETIC realistic-state board (no live-board bytes). Entry shapes mirror the real board's
 * verification[] history; the prose is placeholder. SYNTH_ENTRIES is asserted by P0.
 */
const SYNTH_ENTRIES = 6;
function buildSyntheticBoard(BD) {
  fs.mkdirSync(BD, { recursive: true });
  const v = (o) => ({ provider: 'anthropic', model: null, verdict: 'broken', verdict_on: '2026-11-24', recorded_at: '2026-11-24T10:00:00.000Z', author: 'dispatch anthropic', recorded_by: 'board-tool', harness: 'scripts/independent-verify.mjs', ...o });
  const verification = [
    v({ run_id: 'legacy-run-0001', note: 'pre-r2 entry: no same_provider field at all' }),
    v({ run_id: 'legacy-run-0002', provider: 'openai', model: 'gpt-5.5', verdict: 'holds', note: 'pre-r2 openai entry, no field' }),
    v({ run_id: 'legacy-run-0003', verdict_on: '2026-11-25', note: 'pre-r2 anthropic entry, no field' }),
    v({ run_id: 'mx1a8fhw-de02343d', verdict_on: '2026-11-29', same_provider: true, fallback_reason: 'same-provider-requested', note: 'r2-era marked entry' }),
    v({ run_id: 'synth-r4-cross', verdict_on: '2026-11-29', same_provider: false, note: 'r4 record-backed cross-provider' }),
    v({ run_id: 'synth-r4-unknown', verdict_on: '2026-11-29', same_provider: null, note: 'r4 no record, no flag' }),
  ];
  const ticket = (id, title, extra = {}) => ({
    id, type: 'bug', title, summary: 'Synthetic fixture ticket (verify-bug-307).', impact_if_we_wait: 'n/a (fixture)',
    current_need: 'n/a (fixture)', severity: 'medium', area: 'verification', reported: '2026-11-22', reported_by: 'user',
    owner: 'unassigned', work_state: 'in_verification', human_action: 'none', updated: '2026-11-29', decision: null,
    decision_history: [], success_criteria: ['fixture'], code_refs: [{ path: 'scripts/board-tool.mjs' }], related: [],
    recurrence_evidence: [], verification: [], verification_class: 'fix',
    body_slots: { Diagnosis: false, Evidence: false, 'Implementation notes': false, 'Verification plan': false, 'Migration and rollback': false, Risks: false, 'Activity log': true },
    source: { archived_path: null, sha256: null, original_title: null, migrated_on: null, migrated_by: null, confirmation: 'Authored directly in the record format through scripts/board-tool.mjs. There is no legacy original.', dropped: [] },
    ...extra,
  });
  const write = (rec, slug, log) => fs.writeFileSync(path.join(BD, `${rec.id}-${slug}.md`),
    `\`\`\`orchard-ticket\n${JSON.stringify(rec, null, 2)}\n\`\`\`\n\n# ${rec.id} — ${rec.title}\n\n## Activity log (APPEND-ONLY — never edit or delete a prior entry)\n\n${log}`);
  write(ticket('BUG-307', 'Synthetic: a verdict claims cross-provider review', { related: [{ id: 'FEAT-916', relation: 'see_also' }], verification }), 'synthetic-verdict-provenance', [
    '### 2026-11-22 — user (another project)', '- **Filed:** through the board tool.', '',
    '### 2026-11-24 — dispatch anthropic', '- **Verification recorded:** dispatch anthropic run legacy-run-0001 — VERDICT: BROKEN — x. Typed entry in the record\'s verification[]; this line is an echo, not proof.', '',
    '### 2026-11-29 — dispatch anthropic', '- **Verification recorded:** dispatch anthropic run mx1a8fhw-de02343d — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — x. Typed entry in the record\'s verification[]; this line is an echo, not proof.', '',
  ].join('\n'));
  write(ticket('FEAT-916', 'Synthetic neighbour ticket', { type: 'feature', work_state: 'open' }), 'synthetic-neighbour', '### 2026-11-20 — user\n- **Filed:** fixture.\n');
  fs.writeFileSync(path.join(BD, 'INDEX.md'), [
    '# Board', '', '## Open', '',
    '| ID | Title | Owner | Status | Sev |', '|----|-------|-------|--------|-----|', '',
    '## Done', '', '| ID | Title | Commit |', '|----|-------|--------|', '',
    '## Shipped earlier (pre-tracker)', '',
  ].join('\n'));
}

const scratch = mkdtempScratch('bug307-');
try {
  const root = path.join(scratch, 'board');
  const BD = path.join(root, 'docs', 'bugs');
  buildSyntheticBoard(BD);
  fs.writeFileSync(path.join(root, 'package.json'), `${JSON.stringify({ name: 'scratch', private: true, type: 'module' })}\n`);
  const fileOf = (id) => fs.readdirSync(BD).find((f) => f.startsWith(`${id}-`) && f.endsWith('.md'));
  const recOf = (id) => { const m = /^```orchard-ticket\n([\s\S]*?)\n```/.exec(fs.readFileSync(path.join(BD, fileOf(id)), 'utf8')); return m ? JSON.parse(m[1]) : null; };
  const lastV = (id) => (recOf(id)?.verification ?? []).slice(-1)[0] ?? null;

  // Hermetic: section A must not read THIS machine's real reach log (r4 looks records up by run id).
  process.env.ORCHARD_REACH_LOG = path.join(scratch, 'reach-empty.jsonl');
  const { boardTool } = await imp('board-tool.mjs');
  const T = 'BUG-307';
  check('P0 the scratch board (built here, not copied) carries the ticket in record format', !!recOf(T) && (recOf(T).verification ?? []).length === SYNTH_ENTRIES);
  const call = (extra) => boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--verdict=BROKEN', '--author=bug-307 probe', ...extra], { root });

  console.log('\n── A. board-tool verified persists same-provider provenance');
  {
    const r = await call(['--run=probe-run-0001', '--same-provider', '--fallback-reason=openai-quota-window']);
    const v = lastV(T);
    check('A1 --same-provider --fallback-reason=openai-quota-window is accepted', r.ok !== false, JSON.stringify(r).slice(0, 300));
    check('A2 …the typed entry records same_provider:true', v?.run_id === 'probe-run-0001' && v?.same_provider === true, JSON.stringify(v));
    check('A3 …and fallback_reason verbatim', v?.fallback_reason === 'openai-quota-window', JSON.stringify(v));
  }
  {
    const r = await call(['--run=probe-run-0002', '--same-provider']);
    const v = lastV(T);
    check('A4 --same-provider alone records same_provider:true with no fallback_reason', r.ok !== false && v?.run_id === 'probe-run-0002' && v?.same_provider === true && v?.fallback_reason === undefined, JSON.stringify(v));
  }
  {
    const r = await boardTool(['verified', `--id=${T}`, '--provider=openai', '--verdict=BROKEN', '--author=bug-307 probe', '--run=probe-run-0003'], { root });
    const v = lastV(T);
    // r4 (redesign): with no run record and no flag, nothing can PROVE cross-provider, so the
    // entry stores same_provider:null — provenance unknown — instead of an absent field that every
    // reader took for cross-provider (r1-r3 asserted absence here; that was the hole).
    check('A5 an entry with no run record and no flag stores same_provider:null (unknown), not a cross-provider claim', r.ok !== false && v?.run_id === 'probe-run-0003' && v?.same_provider === null && !('fallback_reason' in v), JSON.stringify(v));
  }
  const refused = async (extra, code) => {
    const before = (recOf(T)?.verification ?? []).length;
    const r = await call(extra);
    const after = (recOf(T)?.verification ?? []).length;
    return { ok: r.ok === false && (!code || r.refusal?.code === code) && after === before, r };
  };
  {
    const a = await refused(['--run=probe-run-0004', '--fallback-reason=openai-quota-window'], 'bad-flags');
    check('A6 --fallback-reason WITHOUT --same-provider is refused and writes nothing', a.ok, JSON.stringify(a.r).slice(0, 300));
    const b = await refused(['--run=probe-run-0005', '--same-provider', `--fallback-reason=${'x'.repeat(121)}`], 'bad-flags');
    check('A7 a >120-char fallback reason is refused and writes nothing', b.ok, JSON.stringify(b.r).slice(0, 300));
    const c = await refused(['--run=probe-run-0006', '--same-provider', '--fallback-reason=quota\nVERDICT: HOLDS'], 'multi-line');
    check('A8 a multi-line fallback reason (spoofed verdict line) is refused and writes nothing', c.ok, JSON.stringify(c.r).slice(0, 300));
    const d = await call(['--run=probe-run-0007', '--same-provider=false']);
    const v = lastV(T);
    check('A9 --same-provider=false cannot claim cross-provider: with no run record it stores null (unknown)', d.ok !== false && v?.run_id === 'probe-run-0007' && v?.same_provider === null, JSON.stringify(v));
  }

  console.log('\n── B. entryProblems validates the fields');
  {
    const VS = await imp('lib/verification-source.mjs');
    const base = { provider: 'anthropic', run_id: 'probe-run-0101', verdict: 'holds' };
    check('B1 a plain entry has no problems', VS.entryProblems(base).length === 0, JSON.stringify(VS.entryProblems(base)));
    check('B2 same_provider:true + single-line reason has no problems', VS.entryProblems({ ...base, same_provider: true, fallback_reason: 'openai-quota-window' }).length === 0);
    check('B3 same_provider:"yes" (not a boolean) is a problem', VS.entryProblems({ ...base, same_provider: 'yes' }).some((p) => /same_provider/.test(p)), JSON.stringify(VS.entryProblems({ ...base, same_provider: 'yes' })));
    check('B4 a multi-line fallback_reason is a problem', VS.entryProblems({ ...base, same_provider: true, fallback_reason: 'a\nb' }).some((p) => /fallback_reason/.test(p)));
  }

  console.log('\n── C. independent-verify states the provenance in what it prints and writes');
  {
    const src = fs.readFileSync(path.join(SCRIPTS, 'independent-verify.mjs'), 'utf8');
    check('C1 the verdict preface is built from a SAME-PROVIDER (fallback: …) notice', /SAME-PROVIDER \(fallback: \$\{/.test(src) && /preface = \[sameProviderNotice/.test(src));
    check('C2 the recommended record command carries --same-provider --fallback-reason', /--same-provider\$\{fallbackReason \? ` --fallback-reason=/.test(src));
    // BUG-307 r6 (IV r5 finding 2): HERMETIC — never read this machine's iv-runs store. The default
    // input is a checked-in fixture trimmed from a REAL same-provider run's out.log (run mx1ofyqg,
    // 2026-11-29; head + record block verbatim). BUG307_IV_RUN=<run dir> opts into a live run.
    const outFile = process.env.BUG307_IV_RUN ? path.join(process.env.BUG307_IV_RUN, 'out.log') : path.join(SCRIPTS, 'fixtures', 'bug-307', 'same-provider-run.out.txt');
    const runDir = process.env.BUG307_IV_RUN || 'fixture';
    {
      const out = fs.readFileSync(outFile, 'utf8');
      check(`C3 real run ${path.basename(runDir)}: the verdict output BEGINS with SAME-PROVIDER (fallback: …)`, /^SAME-PROVIDER \(fallback: [^)\n]+\)\nVERDICT: /.test(out), out.slice(0, 120));
      check(`C4 real run ${path.basename(runDir)}: the recommended verified command carries --same-provider --fallback-reason`, /board-tool\.mjs verified [^\n]*--same-provider --fallback-reason=\S+/.test(out), (out.match(/board-tool\.mjs verified[^\n]*/) || [''])[0]);
    }
  }

  console.log('\n── D. r2 (IV dca7d804): the prose echo and the habitual short form');
  {
    const body = fs.readFileSync(path.join(BD, fileOf(T)), 'utf8');
    const echo = body.split('\n').find((l) => l.includes('run probe-run-0001 '));
    check('D1 the ticket-body echo of a same-provider record says SAME-PROVIDER (fallback: <reason>)', !!echo && /SAME-PROVIDER \(fallback: openai-quota-window/.test(echo), echo);
    const echo3 = body.split('\n').find((l) => l.includes('run probe-run-0003 '));
    check('D1b the echo of a cross-provider record does not', !!echo3 && !/SAME-PROVIDER/.test(echo3), echo3);

    const RT = await imp('lib/reach-tags.mjs');
    const log = path.join(scratch, 'reach.jsonl');
    process.env.ORCHARD_REACH_LOG = log;
    const rec = (runId, extra) => (RT.buildReachRecord({ runId, ticket: T, provider: 'anthropic', verdict: 'HOLDS', findingLines: [], ...extra }));
    const r201 = rec('probe-run-0201', { sameProvider: true, fallbackReason: 'openai-quota-window' });
    check('D2 a reach record built with sameProvider carries same_provider + fallback_reason and is valid', r201.same_provider === true && r201.fallback_reason === 'openai-quota-window' && RT.reachRecordProblems(r201).length === 0, JSON.stringify(r201));
    check('D2b a non-boolean same_provider in a reach record is a shape problem', RT.reachRecordProblems({ ...r201, same_provider: 'yes' }).some((p) => /same_provider/.test(p)));
    check('D2c a record built WITHOUT the fact carries no same_provider (old shape unchanged)', !('same_provider' in rec('probe-run-0299', {})));
    RT.appendReachRecord(r201, log);
    RT.appendReachRecord(rec('probe-run-0202', { sameProvider: false }), log);

    const n = () => (recOf(T)?.verification ?? []).length;
    const before = n();
    const short = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0201', '--verdict=HOLDS'], { root });
    check('D3 the SHORT form (no --same-provider) for a run whose own record says same-provider is REFUSED, nothing written', short.ok === false && short.refusal?.code === 'same-provider-missing' && n() === before && /--same-provider --fallback-reason=openai-quota-window/.test(short.refusal?.message ?? ''), JSON.stringify(short).slice(0, 300));
    const full = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0201', '--verdict=HOLDS', '--same-provider', '--fallback-reason=openai-quota-window'], { root });
    check('D4 …the recommended form is accepted and records same_provider:true', full.ok !== false && lastV(T)?.run_id === 'probe-run-0201' && lastV(T)?.same_provider === true, JSON.stringify(full).slice(0, 300));
    const cross = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0202', '--verdict=HOLDS'], { root });
    check('D5 a run whose record says cross-provider needs no flag (no over-block) and stores same_provider:false', cross.ok !== false && lastV(T)?.run_id === 'probe-run-0202' && lastV(T)?.same_provider === false, JSON.stringify(cross).slice(0, 300));
    const mism = await boardTool(['verified', `--id=${T}`, '--provider=openai', '--run=probe-run-0201', '--verdict=BROKEN'], { root });
    check('D6 --provider that differs from the provider the run record names is refused (provider-mismatch)', mism.ok === false && mism.refusal?.code === 'provider-mismatch', JSON.stringify(mism).slice(0, 300));

    // r3: the r2 correcting re-record allowance is gone — any repeat of a run+verdict is a
    // duplicate, whatever flags or provider it carries (IV mx1a8fhw findings 2-4).
    const a = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0301', '--verdict=HOLDS'], { root });
    const b = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0301', '--verdict=HOLDS', '--same-provider', '--fallback-reason=openai-quota-window'], { root });
    const b2 = await boardTool(['verified', `--id=${T}`, '--provider=openai', '--run=probe-run-0301', '--verdict=HOLDS', '--same-provider', '--fallback-reason=openai-quota-window'], { root });
    check('D7 a run with no local record is accepted once; a re-record WITH --same-provider (or a swapped provider) is a duplicate', a.ok !== false && b.refusal?.code === 'duplicate' && b2.refusal?.code === 'duplicate', `${JSON.stringify(a).slice(0, 150)} || ${b.refusal?.code} / ${b2.refusal?.code}`);
    // r3: a lower-case --id must not bypass the run-record lookup (IV mx1a8fhw finding 1).
    const lc = await boardTool(['verified', `--id=${T.toLowerCase()}`, '--provider=anthropic', '--run=probe-run-0201', '--verdict=BROKEN'], { root });
    check('D8 a lower-case --id for a same-provider run is still refused same-provider-missing', lc.ok === false && lc.refusal?.code === 'same-provider-missing', JSON.stringify(lc).slice(0, 300));
    // r3: --same-provider against a run whose own record says cross-provider is refused (finding 3).
    const contra = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0202', '--verdict=BROKEN', '--same-provider', '--fallback-reason=x'], { root });
    check('D8b --same-provider for a run whose record says cross-provider is refused', contra.ok === false && contra.refusal?.code === 'same-provider-contradicts-run', JSON.stringify(contra).slice(0, 300));

    console.log('\n── E. r4 redesign: one classifier, no fail-open lookup, every renderer labels');
    // E1: a record filed under ANOTHER ticket id (one run judging several tickets) still binds.
    RT.appendReachRecord({ ...rec('probe-run-0401', { sameProvider: true, fallbackReason: 'same-provider-requested' }), ticket: 'FEAT-999' }, log);
    const nE1 = n();
    const e1 = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0401', '--verdict=BROKEN'], { root });
    check('E1 a same-provider run whose record names a DIFFERENT ticket is still refused without --same-provider', e1.ok === false && e1.refusal?.code === 'same-provider-missing' && n() === nE1, JSON.stringify(e1).slice(0, 300));
    // E2: conflicting records for one run cannot be stated.
    RT.appendReachRecord(rec('probe-run-0402', { sameProvider: true, fallbackReason: 'x' }), log);
    RT.appendReachRecord(rec('probe-run-0402', { sameProvider: false }), log);
    const e2 = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0402', '--verdict=BROKEN', '--same-provider'], { root });
    check('E2 a run with conflicting same_provider records is refused (run-record-conflict), nothing written', e2.ok === false && e2.refusal?.code === 'run-record-conflict' && n() === nE1, JSON.stringify(e2).slice(0, 300));
    // E3: a reach log that exists but cannot be read is a refusal, not a silent skip.
    const dirLog = path.join(scratch, 'reach-is-a-dir');
    fs.mkdirSync(dirLog);
    process.env.ORCHARD_REACH_LOG = dirLog;
    const e3 = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0403', '--verdict=BROKEN'], { root });
    check('E3 an unreadable reach log refuses (reach-log-unreadable) instead of skipping the check', e3.ok === false && e3.refusal?.code === 'reach-log-unreadable' && n() === nE1, JSON.stringify(e3).slice(0, 300));
    process.env.ORCHARD_REACH_LOG = log;
    // E4: the one classifier.
    const TR = await import(pathToFileURL(path.join(SCRIPTS, '..', 'public', 'lib', 'ticket-record.js')).href);
    const VS4 = await imp('lib/verification-source.mjs');
    const cls = [{ same_provider: false }, { same_provider: true }, { same_provider: null }, {}].map((e) => TR.decorrelation?.(e));
    check('E4 decorrelation(): cross ONLY for stored false; true=same; null/absent=unknown', JSON.stringify(cls) === JSON.stringify(['cross-provider', 'same-provider', 'unknown', 'unknown']), JSON.stringify(cls));
    check('E4b verification-source re-exports the SAME classifier (not a second rule)', VS4.decorrelationLabel === TR.decorrelationLabel && typeof TR.decorrelationLabel === 'function');
    // E5: board-status (the orchestrator's reader) prints the label on every verdict line.
    const { spawnSync } = await import('node:child_process');
    const bs = spawnSync(process.execPath, [path.join(SCRIPTS, 'board-status.mjs'), T, '--entries=1'], { cwd: root, encoding: 'utf8' });
    const vlines = String(bs.stdout).split('\n').filter((l) => /^\s+(HOLDS|BROKEN|INVALID) — dispatch /.test(l));
    const lineFor = (run) => vlines.find((l) => l.includes(`run ${run} `)) ?? '';
    check('E5 board-status labels a same-provider verdict SAME-PROVIDER', /· SAME-PROVIDER\b/.test(lineFor('probe-run-0001')), lineFor('probe-run-0001') || bs.stdout.slice(0, 300));
    check('E5b board-status labels a record-backed cross-provider verdict cross-provider', /· cross-provider\b/.test(lineFor('probe-run-0202')), lineFor('probe-run-0202'));
    check('E5c board-status labels a no-record verdict "provenance unknown", never cross-provider', /· provenance unknown\b/.test(lineFor('probe-run-0003')) && !/cross-provider/.test(lineFor('probe-run-0003')), lineFor('probe-run-0003'));
    check('E5d EVERY verdict line board-status prints carries a label (incl. the legacy pre-r4 entry shapes)', vlines.length > 0 && vlines.every((l) => /· (SAME-PROVIDER|cross-provider|provenance unknown)\b/.test(l)), vlines.filter((l) => !/· (SAME-PROVIDER|cross-provider|provenance unknown)/.test(l)).join(' | ') || `${vlines.length} lines`);
    // E6: the ticket-body echo states it for every class.
    const body2 = fs.readFileSync(path.join(BD, fileOf(T)), 'utf8');
    const echoOf = (run) => body2.split('\n').find((l) => l.includes(`run ${run} `)) ?? '';
    check('E6 the echo of a no-record verdict says provenance unknown and NOT claimed cross-provider', /provenance unknown \(no local record of this run; NOT claimed cross-provider\)/.test(echoOf('probe-run-0003')), echoOf('probe-run-0003'));
    check('E6b the echo of a record-backed cross-provider verdict says so, citing the run record', /cross-provider \(per the run's own record\)/.test(echoOf('probe-run-0202')), echoOf('probe-run-0202'));
    // E7: the UI Proof slot renders the label from the classifier (source-level; the rendered
    // check is the headless-browser pass in the ticket log).
    const appSrc = fs.readFileSync(path.join(SCRIPTS, '..', 'public', 'app.js'), 'utf8');
    const proof = appSrc.slice(appSrc.indexOf("slot('Proof'"), appSrc.indexOf("slot('Proof'") + 1400);
    check('E7 the UI Proof slot renders decorrelationLabel(e) on each verdict row', /decorrelationLabel\(e\)/.test(proof) && !/same_provider/.test(proof), proof.slice(0, 200));

    console.log('\n── F. r5: torn reach-log lines — mid-file is refused, a trailing write-in-progress is not');
    {
      const good = (runId, extra) => `${JSON.stringify(rec(runId, extra))}\n`;
      // F1: a torn line in the MIDDLE (newline-terminated — its write finished) is corruption.
      const midLog = path.join(scratch, 'reach-torn-mid.jsonl');
      const tornHalf = JSON.stringify(rec('probe-run-0501', { sameProvider: true, fallbackReason: 'openai-quota-window' })).slice(0, 60);
      fs.writeFileSync(midLog, good('probe-run-0500', { sameProvider: false }) + `${tornHalf}\n` + good('probe-run-0502', { sameProvider: false }));
      process.env.ORCHARD_REACH_LOG = midLog;
      const nF = n();
      const f1 = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0501', '--verdict=BROKEN'], { root });
      check('F1 a torn line MID-log (maybe this run\'s own same-provider record) is REFUSED reach-log-unreadable, nothing written', f1.ok === false && f1.refusal?.code === 'reach-log-unreadable' && /line 2\b/.test(f1.refusal?.message ?? '') && n() === nF, JSON.stringify(f1).slice(0, 300));
      const r1 = RT.readReachLog(midLog);
      check('F1b readReachLog reports the mid-file tear by line number (torn=[2]) and keeps the good records', JSON.stringify(r1.torn) === '[2]' && r1.records.length === 2 && r1.partial === false && r1.skipped === 1, JSON.stringify({ torn: r1.torn, n: r1.records.length, partial: r1.partial, skipped: r1.skipped }));
      // F2: the same torn bytes as the TRAILING line (no newline yet) are a write in progress.
      const tailLog = path.join(scratch, 'reach-torn-tail.jsonl');
      fs.writeFileSync(tailLog, good('probe-run-0510', { sameProvider: true, fallbackReason: 'openai-quota-window' }) + tornHalf);
      process.env.ORCHARD_REACH_LOG = tailLog;
      const r2 = RT.readReachLog(tailLog);
      check('F2 readReachLog skips a torn TRAILING line as a write in progress (partial, not torn)', r2.partial === true && r2.torn.length === 0 && r2.records.length === 1, JSON.stringify({ torn: r2.torn, partial: r2.partial, n: r2.records.length }));
      const f2 = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0511', '--verdict=BROKEN'], { root });
      check('F2b a torn trailing line does NOT refuse a verified for another run (stored provenance unknown)', f2.ok !== false && lastV(T)?.run_id === 'probe-run-0511' && lastV(T)?.same_provider === null, JSON.stringify(f2).slice(0, 300));
      const f2c = await boardTool(['verified', `--id=${T}`, '--provider=anthropic', '--run=probe-run-0510', '--verdict=BROKEN'], { root });
      check('F2c …and the complete same-provider record BEFORE the tail still binds (short form refused same-provider-missing)', f2c.ok === false && f2c.refusal?.code === 'same-provider-missing', JSON.stringify(f2c).slice(0, 300));
      // F3: a newline-less tail that is already a complete valid record is kept, not dropped.
      const wholeTail = path.join(scratch, 'reach-whole-tail.jsonl');
      fs.writeFileSync(wholeTail, good('probe-run-0520', { sameProvider: false }) + JSON.stringify(rec('probe-run-0521', { sameProvider: true, fallbackReason: 'x' })));
      const r3 = RT.readReachLog(wholeTail);
      check('F3 a newline-less tail that parses as a valid record is kept (no partial, no torn)', r3.records.length === 2 && r3.partial === false && r3.torn.length === 0, JSON.stringify({ n: r3.records.length, partial: r3.partial, torn: r3.torn }));
      // F4 (r6, IV r5 finding 1): HERMETIC — never read this machine's reach log. A SYNTHETIC log in the
      // real record shape and realistic state (40 records: mixed verdicts, providers, same-provider with
      // fallback reasons, finding lines with reach tags), truncated as a concurrent writer would leave it.
      // BUG307_REACH_LOG=<file> opts into a live log instead.
      const realLog = process.env.BUG307_REACH_LOG || path.join(scratch, 'reach-synthetic-40.jsonl');
      if (!process.env.BUG307_REACH_LOG) {
        const verdicts = ['HOLDS', 'BROKEN', 'BROKEN', 'HOLDS', 'BROKEN'];
        const lines = [];
        for (let i = 0; i < 40; i++) {
          const sp = i % 3 === 0;
          lines.push(JSON.stringify(RT.buildReachRecord({ runId: `synth-run-${String(i).padStart(4, '0')}-${(i * 2654435761 >>> 0).toString(16)}`, ticket: ['BUG-307', 'ARCH-023', 'FEAT-191'][i % 3],
            provider: i % 4 === 0 ? 'openai' : 'anthropic', model: null, candidate: null, verdict: verdicts[i % 5],
            findingLines: i % 2 ? [`FINDING: synthetic finding ${i} in scripts/lib/x.mjs || REACH: ${i % 4 ? 'REACHABLE' : 'UNREACHABLE'} || WHY: realistic-shape fixture`] : [],
            ...(sp ? { sameProvider: true, fallbackReason: i % 2 ? 'openai-quota-window' : 'same-provider-requested' } : { sameProvider: false }) })));
        }
        fs.writeFileSync(realLog, `${lines.join('\n')}\n`);
      }
      {
        const realRaw = fs.readFileSync(realLog, 'utf8');
        const nl = [...realRaw.matchAll(/\n/g)].map((m) => m.index);
        const full = RT.readReachLog(realLog);
        check(`F4 precondition: the reach log under test has >= 3 records, every line a valid record (${full.records.length} of ${nl.length})`, nl.length >= 3 && full.records.length === nl.length && full.skipped === 0, `${nl.length} lines, skipped ${full.skipped}`);
        const cutTail = realRaw.slice(0, nl[nl.length - 2] + 1 + Math.floor((nl[nl.length - 1] - nl[nl.length - 2]) / 2));
        const tailCopy = path.join(scratch, 'real-cut-tail.jsonl'); fs.writeFileSync(tailCopy, cutTail);
        const rt = RT.readReachLog(tailCopy);
        check(`F4 the reach log (${full.records.length} records) cut mid-LAST-record: partial, not torn, one record fewer`, rt.partial === true && rt.torn.length === full.torn.length && rt.records.length === full.records.length - 1, JSON.stringify({ partial: rt.partial, torn: rt.torn.length, n: rt.records.length, full: full.records.length }));
        const mid = Math.floor(nl.length / 2);
        const midCut = realRaw.slice(0, nl[mid - 1] + 1 + 20) + realRaw.slice(nl[mid]);
        const midCopy = path.join(scratch, 'real-cut-mid.jsonl'); fs.writeFileSync(midCopy, midCut);
        const rm = RT.readReachLog(midCopy);
        check('F4b the reach log with one record torn MID-file: that line is reported torn', rm.torn.length === full.torn.length + 1 && rm.partial === false, JSON.stringify({ torn: rm.torn, partial: rm.partial }));
      }
    }
    delete process.env.ORCHARD_REACH_LOG;

    const src = fs.readFileSync(path.join(SCRIPTS, 'independent-verify.mjs'), 'utf8');
    check('D9 independent-verify passes its sameProvider/fallbackReason into the run record', /buildReachRecord\(\{[\s\S]{0,400}sameProvider, fallbackReason \}\)/.test(src));
  }
} catch (e) {
  check('suite ran without a fixture error', false, e.stack || String(e));
} finally {
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* */ }
}
console.log(`\nverify-bug-307: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
