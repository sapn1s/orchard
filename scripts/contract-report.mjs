#!/usr/bin/env node
/**
 * contract-report.mjs — FEAT-215 (advisory): measure the closure-contract policy on the tickets
 * enrolled with `board-tool contract`. Reads the board, the contract files, the FEAT-208/215 reach
 * log and (optionally) the research pipeline's cost/request tables; it writes only the audit log,
 * and only through the `audit-record` / `reopen` verbs.
 *
 *   node scripts/contract-report.mjs [--costs <tickets.json>] [--requests <orchard.json>] [--json]
 *       Enrolment, per-ticket policy counts, and the read against the baseline and kill criteria.
 *   node scripts/contract-report.mjs audit-sample [--n 20] [--seed S] [--json]
 *       The WEEKLY BLIND AUDIT: a random sample of deferred findings, every label stripped (defect
 *       text + evidence only), for an independent judge to answer "is this a real problem a user
 *       would hit?". Sample across ALL severities (a severity label must not hide a finding).
 *   node scripts/contract-report.mjs audit-record --ticket T --run R --finding N --outcome real|not-real --by WHO [--ref X]
 *   node scripts/contract-report.mjs reopen --ticket T --ref "<the user's report>" --by WHO
 *       A user-reported symptom on an enrolled ticket (the first kill criterion counts these).
 *
 * RE-MEASURE (the cost and wall numbers come from the same research pipeline that set the
 * baseline, so the comparison is like for like):
 *   (cd ~/.local/state/claude-station/research/why-orchard-slow/work && node verdicts.mjs \
 *     && node requests.mjs orchard 2026-11-26 <this project's transcript dir, ~/.claude/projects/<encoded repo path>> > orchard.json \
 *     && node tickets.mjs) && node scripts/contract-report.mjs \
 *     --costs ~/.local/state/claude-station/research/why-orchard-slow/work/tickets.json \
 *     --requests ~/.local/state/claude-station/research/why-orchard-slow/work/orchard.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import crypto from 'node:crypto';
import { readTickets } from './board.mjs';
import { resolveBoardDir } from './lib/board-path.mjs';
import { readContract, contractDir, recordBelongsTo, BASELINE, TARGETS, KILL } from './lib/closure-contract.mjs';
import { readReachLog } from './lib/reach-tags.mjs';

export function auditLogPath() {
  if (process.env.ORCHARD_CONTRACT_AUDIT) return path.resolve(process.env.ORCHARD_CONTRACT_AUDIT);
  const state = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  return path.join(state, 'claude-station', 'closure-contract-audit.jsonl');
}

export function readAudit(file = auditLogPath()) {
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const rows = []; let skipped = 0;
  for (const l of raw.split('\n')) { if (!l.trim()) continue; try { rows.push(JSON.parse(l)); } catch { skipped += 1; } }
  return { rows, skipped, file };
}

const median = (a) => { const s = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r2 = (x) => (x === null ? null : Math.round(x * 100) / 100);

/** Every deferred finding of every classified run on an enrolled ticket: { ticket, run_id, k, ... }. */
function deferredFindings(enrolled, log, boardDir) {
  const out = [];
  for (const e of enrolled) {
    for (const r of log.records) {
      if (r.ticket !== e.id || !r.policy || r.policy.contract_hash !== e.hash || !recordBelongsTo(r, boardDir)) continue;
      r.findings.forEach((f, i) => { if (f.class === 'deferred') out.push({ ticket: e.id, run_id: r.run_id, k: i + 1, text: f.text, evidence: f.evidence ?? null, hit: f.hit, reach: f.reach, sev: f.sev, recorded_at: r.recorded_at }); });
    }
  }
  return out;
}

export function measure({ boardDir, log = readReachLog(), audit = readAudit(), costs = null, requests = null }) {
  const { tickets } = readTickets(boardDir);
  let files = [];
  try { files = fs.readdirSync(contractDir(boardDir)).filter((f) => /^[A-Z]+-\d+\.json$/.test(f)); } catch { /* none yet */ }
  const enrolled = [];
  for (const f of files) {
    const id = f.slice(0, -5);
    const rc = readContract(boardDir, id);
    const t = tickets.get(id);
    if (!rc.contract || !t) { enrolled.push({ id, invalid: rc.problems.length ? rc.problems : ['no such ticket'] }); continue; }
    const at = rc.enrolled_at;
    const entries = t.verification?.entries ?? [];
    const when = (e) => e.recorded_at ?? e.verdict_on ?? '';
    const before = entries.filter((e) => when(e) && when(e) < at);
    const after = entries.filter((e) => !when(e) || when(e) >= at);
    const runs = log.records.filter((r) => r.ticket === id && recordBelongsTo(r, boardDir));
    const late = before.length > 0 || runs.some((r) => r.recorded_at < at);
    const classified = runs.filter((r) => r.policy && r.policy.contract_hash === rc.contract.hash);
    const last = classified[classified.length - 1] ?? null;
    const closed = t.done || t.workState === 'verified';
    const cost = costs?.get(id) ?? null;
    const walls = requests ? requests.filter((q) => (q.tickets ?? []).includes(id)).map((q) => q.wallMin) : [];
    enrolled.push({
      id, hash: rc.contract.hash, enrolled_at: at, late, words: rc.contract.source.words, origin: rc.contract.origin,
      closed, work_state: t.workState ?? null, independently_verified: !!t.verification?.verified,
      broken_after_enrol: after.filter((e) => String(e.verdict).toLowerCase() === 'broken').length,
      verdicts_after_enrol: after.length,
      classified_runs: classified.length,
      latest_policy: last ? { run_id: last.run_id, verdict: last.verdict, ...last.policy } : null,
      cost_usd: cost === null ? null : r2(cost),
      request_wall_median_min: r2(median(walls)),
      reopens: audit.rows.filter((a) => a.kind === 'reopen' && a.ticket === id).length,
    });
  }
  const valid = enrolled.filter((e) => !e.invalid);
  const primary = valid.filter((e) => !e.late);
  const closedPrimary = primary.filter((e) => e.closed);
  const deferred = deferredFindings(valid, log, boardDir);
  const verdicts = new Map();
  for (const a of audit.rows) if (a.kind === 'audit') verdicts.set(`${a.run_id}#${a.k}`, a.outcome);
  const audited = deferred.filter((d) => verdicts.has(`${d.run_id}#${d.k}`));
  const real = audited.filter((d) => verdicts.get(`${d.run_id}#${d.k}`) === 'real').length;
  const reopenedTickets = new Set(audit.rows.filter((a) => a.kind === 'reopen' && primary.some((e) => e.id === a.ticket)).map((a) => a.ticket)).size;
  const costMed = median(closedPrimary.map((e) => e.cost_usd).filter((x) => x !== null));
  const brokenPerClosure = closedPrimary.length ? closedPrimary.reduce((n, e) => n + e.broken_after_enrol, 0) / closedPrimary.length : null;
  const wallMed = median(primary.map((e) => e.request_wall_median_min).filter((x) => x !== null));
  const realShare = audited.length ? real / audited.length : null;
  const kill = [];
  if (reopenedTickets > KILL.max_symptom_reopens) kill.push(`the user's symptom reopened ${reopenedTickets} enrolled tickets (limit ${KILL.max_symptom_reopens} of ${TARGETS.sample})`);
  if (realShare !== null && realShare > KILL.max_deferred_real_share) kill.push(`${real}/${audited.length} audited deferred findings were real (${Math.round(realShare * 100)}% > ${KILL.max_deferred_real_share * 100}%)`);
  let read;
  if (kill.length) read = `KILL: ${kill.join('; ')}`;
  else if (closedPrimary.length < TARGETS.sample) read = `NOT YET: ${closedPrimary.length}/${TARGETS.sample} enrolled-at-start tickets closed`;
  else if (costMed === null) read = `NO COST DATA: ${TARGETS.sample} closed — re-run with --costs (see the RE-MEASURE command in this script's header)`;
  else if (costMed <= BASELINE.cost_per_closed_ticket_median_usd * (1 - TARGETS.cost_drop)) read = `KEEP: median $${r2(costMed)} per closed ticket vs $${BASELINE.cost_per_closed_ticket_median_usd} baseline (>= ${TARGETS.cost_drop * 100}% lower), no kill criterion hit`;
  else read = `NO GAIN: median $${r2(costMed)} per closed ticket vs $${BASELINE.cost_per_closed_ticket_median_usd} baseline (needs <= $${r2(BASELINE.cost_per_closed_ticket_median_usd * (1 - TARGETS.cost_drop))})`;
  return {
    baseline: BASELINE, targets: TARGETS, kill_criteria: KILL,
    enrolled: enrolled.length, enrolled_at_start: primary.length, late_enrolments: valid.length - primary.length, invalid: enrolled.filter((e) => e.invalid).length,
    closed_at_start: closedPrimary.length,
    now: {
      cost_per_closed_ticket_median_usd: r2(costMed), broken_per_closure: r2(brokenPerClosure), request_wall_median_min: r2(wallMed),
      symptom_reopened_tickets: reopenedTickets, deferred_findings: deferred.length, deferred_audited: audited.length, deferred_real: real,
      deferred_real_share: realShare === null ? null : r2(realShare),
    },
    read, tickets: enrolled,
  };
}

export function auditSample(deferred, n, seed) {
  const key = (d) => crypto.createHash('sha256').update(`${seed}:${d.run_id}#${d.k}`).digest('hex');
  return [...deferred].sort((a, b) => key(a).localeCompare(key(b))).slice(0, n)
    .map((d) => ({ ref: `${d.run_id}#${d.k}`, ticket: d.ticket, defect: d.text, evidence: d.evidence }));
}

function appendAudit(row) {
  const file = auditLogPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ ...row, at: new Date().toISOString() })}\n`, { mode: 0o600 });
  return file;
}

function main(argv) {
  const verb = argv[0] && !argv[0].startsWith('--') ? argv.shift() : 'report';
  const o = { json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') { o.json = true; continue; }
    const m = /^--([a-z-]+)$/.exec(a);
    if (!m || argv[i + 1] === undefined) { console.error(`bad argument ${a}`); return 2; }
    o[m[1]] = argv[++i];
  }
  const boardDir = o.dir ? path.resolve(o.dir) : resolveBoardDir(process.env.ORCHARD_BOARD_TOOL_ROOT || process.cwd());
  const log = readReachLog(o.log ? path.resolve(o.log) : undefined);
  if (verb === 'audit-record' || verb === 'reopen') {
    if (!/^[A-Z]+-\d+$/.test(o.ticket ?? '') || !o.by) { console.error(`${verb}: --ticket ID and --by WHO are required`); return 2; }
    if (!fs.existsSync(path.join(contractDir(boardDir), `${o.ticket}.json`))) { console.error(`${verb}: ${o.ticket} is not enrolled (no contract)`); return 1; }
    if (verb === 'reopen') {
      if (!o.ref) { console.error('reopen: --ref "<the user\'s report>" is required'); return 2; }
      console.log(`recorded → ${appendAudit({ kind: 'reopen', ticket: o.ticket, ref: o.ref, by: o.by })}`); return 0;
    }
    if (!o.run || !/^\d+$/.test(o.finding ?? '') || !['real', 'not-real'].includes(o.outcome)) { console.error('audit-record: --run R --finding N --outcome real|not-real'); return 2; }
    const rec = log.records.find((r) => r.run_id === o.run && r.ticket === o.ticket);
    const f = rec?.findings?.[Number(o.finding) - 1];
    if (!f || f.class !== 'deferred') { console.error(`audit-record: ${o.run}#${o.finding} is not a deferred finding on ${o.ticket}`); return 1; }
    console.log(`recorded → ${appendAudit({ kind: 'audit', ticket: o.ticket, run_id: o.run, k: Number(o.finding), outcome: o.outcome, by: o.by, ref: o.ref ?? null })}`); return 0;
  }
  const loadJson = (f) => JSON.parse(fs.readFileSync(path.resolve(f), 'utf8'));
  const costs = o.costs ? new Map(loadJson(o.costs).map((r) => [r.id, r.total])) : null;
  const requests = o.requests ? loadJson(o.requests).requests : null;
  const m = measure({ boardDir, log, costs, requests });
  if (verb === 'audit-sample') {
    const enrolled = m.tickets.filter((t) => !t.invalid);
    const sample = auditSample(deferredFindings(enrolled, log, boardDir), Number(o.n ?? 20), o.seed ?? new Date().toISOString().slice(0, 10));
    if (o.json) { console.log(JSON.stringify(sample, null, 2)); return 0; }
    console.log(`BLIND AUDIT — ${sample.length} deferred finding(s), labels stripped. For each: would a user hit this in ordinary use? Record: contract-report.mjs audit-record --ticket T --run R --finding N --outcome real|not-real --by WHO`);
    for (const s of sample) console.log(`- ${s.ref} (${s.ticket}): ${s.defect}${s.evidence ? `\n    evidence: ${s.evidence}` : ''}`);
    return 0;
  }
  if (verb !== 'report') { console.error(`unknown verb ${verb}`); return 2; }
  if (o.json) { console.log(JSON.stringify(m, null, 2)); return 0; }
  const b = m.baseline; const n = m.now;
  console.log(`FEAT-215 closure-contract measurement (advisory) — ${m.enrolled} enrolled, ${m.enrolled_at_start} at work start, ${m.late_enrolments} late (excluded), ${m.closed_at_start}/${m.targets.sample} closed`);
  console.log(`  cost per closed ticket (median): ${n.cost_per_closed_ticket_median_usd ?? '— (pass --costs)'}  baseline $${b.cost_per_closed_ticket_median_usd}`);
  console.log(`  BROKEN per closure:              ${n.broken_per_closure ?? '—'}  baseline ${b.broken_per_closure}`);
  console.log(`  request wall time (median):      ${n.request_wall_median_min ?? '— (pass --requests)'}  baseline ${b.request_wall_median_min} min`);
  console.log(`  symptom reopens:                 ${n.symptom_reopened_tickets} ticket(s)  kill if > ${m.kill_criteria.max_symptom_reopens} of ${m.targets.sample}`);
  console.log(`  deferred findings:               ${n.deferred_findings}; audited ${n.deferred_audited}, real ${n.deferred_real}  kill if > ${m.kill_criteria.max_deferred_real_share * 100}% real`);
  console.log(`  READ: ${m.read}`);
  for (const t of m.tickets) {
    if (t.invalid) { console.log(`  ${t.id}: INVALID contract (${t.invalid.join('; ')})`); continue; }
    const p = t.latest_policy;
    console.log(`  ${t.id}${t.late ? ' [late]' : ''}: ${t.closed ? 'closed' : t.work_state}; ${p ? `would block ${p.would_block}, deferred ${p.deferred} (run ${p.run_id}, raw ${p.verdict})` : 'no classified run yet'}; BROKEN since enrolment ${t.broken_after_enrol}${t.cost_usd !== null ? `; $${t.cost_usd}` : ''}${t.reopens ? `; REOPENED ${t.reopens}x` : ''}`);
  }
  return 0;
}

const isMain = process.argv[1] && url.pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) process.exit(main(process.argv.slice(2)));
