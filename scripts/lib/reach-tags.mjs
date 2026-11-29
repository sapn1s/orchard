/**
 * reach-tags.mjs — FEAT-208 (ADVISORY ONLY): the verifier tags every finding REACHABLE or
 * UNREACHABLE, with a one-line justification, against the project's threat model (real users
 * plus a careless, non-malicious agent — not crafted inputs). The tags are STORED and COUNTED,
 * nothing more.
 *
 * THE INVARIANT: a tag never changes a verdict, a ticket's verification state or its closure.
 * Nothing in this module returns a verdict word, and no proof reader (verification-source,
 * ticket-record, board-tool, candidate-store) imports it. The 2026-11-20 rescope removed the
 * design where an UNREACHABLE label turned a BROKEN into a residual: labels must first show they
 * predict anything (the 2026-12-04 read: `node scripts/reach-report.mjs`) before they may move
 * state. `npm run verify:feat-208` proves a tagged verdict leaves the ticket byte-identical to
 * the same verdict untagged.
 *
 * Grammar, one FINDING line (the tag rides in the finding's own speech, so the verdict contract
 * and its parsers see an ordinary FINDING line):
 *
 *   FINDING: <defect> || REACH: REACHABLE || WHY: <who or what produces this input in real use>
 *   FINDING: <defect> || REACH: UNREACHABLE || WHY: <why nothing in real use produces it>
 *
 * A finding with no tag, or a malformed one, is counted as `untagged` — never guessed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const REACH_SCHEMA = 'orchard-reach-tags/1';
export const REACH_VALUES = ['REACHABLE', 'UNREACHABLE', 'untagged'];

/** The prompt block independent-verify appends after the citation contract. */
export const REACH_RULE = `REACHABILITY TAG (advisory — it is recorded and counted, and it does NOT change
your verdict or how it is judged): end EVERY FINDING line with a reach tag:
FINDING: <defect> || REACH: REACHABLE || WHY: <who or what produces this input in real use>
FINDING: <defect> || REACH: UNREACHABLE || WHY: <why nothing in real use produces it>
Threat model: ordinary use by the user, plus a careless or habitual, NON-malicious agent
(retries, copied commands, stale state, interrupted runs, concurrent sessions). REACHABLE means
one of those can produce the input. UNREACHABLE means only hand-crafted input, fault injection,
forged objects or a deliberately malicious actor can. Judge honestly either way: the verdict is
yours alone — a BROKEN stays BROKEN whatever the tag says.`;

/**
 * FEAT-215 — the full label grammar. One FINDING line may carry any of the labels
 *   || HIT: … || REACH: … || SEV: … || EVIDENCE: … || WHY: …
 * (FEAT-208's `|| REACH: … || WHY: …` is the two-label case of it). Only these five label names
 * split a line, so a `||` inside the defect text or a shell repro command stays where it is.
 * Values are kept as given (trimmed); a label given twice is reported in `duplicate`, never
 * resolved by guessing which one was meant.
 * @returns {{ text: string, hit: string|null, reach: string, sev: string|null, evidence: string|null,
 *   why: string|null, duplicate: string[], unknown: string[] }}
 */
export const FINDING_LABELS = ['HIT', 'REACH', 'SEV', 'EVIDENCE', 'WHY'];
const LABEL_SPLIT_RE = /\s*\|\|\s*(HIT|REACH|SEV|EVIDENCE|WHY)\s*:\s*/gi;
export function parseFindingTags(line) {
  const body = String(line ?? '').replace(/^\s*(?:>\s*)?FINDING:\s*/i, '').trim();
  // WHY is the free-text tail: everything after the first WHY label is its value, so a shell
  // snippet or quoted label inside the reason never splits it (FEAT-208's grammar read WHY to EOL).
  const all = [...body.matchAll(LABEL_SPLIT_RE)];
  const w = all.findIndex((m) => m[1].toUpperCase() === 'WHY');
  const marks = w >= 0 ? all.slice(0, w + 1) : all;
  // A label mark AFTER the first WHY is ambiguous: either the reason quotes a labelled example,
  // or the defect text quoted one and the finding's own labels were swallowed into WHY (verify r2
  // #1). The parse cannot tell which, so it is flagged and the policy treats it as unclear.
  const out = { text: body, hit: null, reach: 'untagged', sev: null, evidence: null, why: null, duplicate: [], unknown: [], ambiguous: w >= 0 && all.length > w + 1 };
  if (!marks.length) return out;
  out.text = body.slice(0, marks[0].index).trim();
  const seen = new Map();
  marks.forEach((m, i) => {
    const key = m[1].toUpperCase();
    const val = body.slice(m.index + m[0].length, i + 1 < marks.length ? marks[i + 1].index : body.length).trim();
    if (seen.has(key)) { if (!out.duplicate.includes(key)) out.duplicate.push(key); return; }
    seen.set(key, val);
  });
  const up = (v) => (v ? v.split(/\s+/)[0].toUpperCase() : null);
  if (seen.has('HIT')) out.hit = up(seen.get('HIT')) || null;
  if (seen.has('REACH')) { const w = up(seen.get('REACH')); out.reach = w === 'REACHABLE' || w === 'UNREACHABLE' ? w : 'untagged'; }
  if (seen.has('SEV')) out.sev = (seen.get('SEV').split(/\s+/)[0] || '').toLowerCase() || null;
  if (seen.has('EVIDENCE')) out.evidence = seen.get('EVIDENCE') || null;
  if (seen.has('WHY')) out.why = seen.get('WHY') || null;
  if (out.duplicate.includes('REACH')) out.reach = 'untagged';
  return out;
}

/**
 * Parse one FINDING line (with or without its `FINDING:` label) — FEAT-208's reach view of
 * `parseFindingTags`. A line with no REACH label is untagged and keeps its whole text.
 * @returns {{ text: string, reach: 'REACHABLE'|'UNREACHABLE'|'untagged', why: string|null }}
 */
const TAG_RE = /\s*\|\|\s*REACH:\s*(\S+)\s*(?:\|\|\s*WHY:\s*(.*?))?\s*$/i;
export function parseReachTag(line) {
  const body = String(line ?? '').replace(/^\s*(?:>\s*)?FINDING:\s*/i, '').trim();
  // FEAT-208's own grammar first, byte-for-byte as before: every line it parsed parses the same.
  const m = TAG_RE.exec(body);
  if (m) {
    const word = m[1].toUpperCase();
    const reach = word === 'REACHABLE' || word === 'UNREACHABLE' ? word : 'untagged';
    const why = (m[2] ?? '').trim() || null;
    return { text: body.slice(0, m.index).trim(), reach, why };
  }
  // Only a line the old grammar could not read (FEAT-215's multi-label form) uses the new parser.
  if (!/\|\|\s*REACH\s*:/i.test(body)) return { text: body, reach: 'untagged', why: null };
  const t = parseFindingTags(body);
  return { text: t.text, reach: t.reach, why: t.why };
}

/** Count tags over parsed findings. */
export function countReach(findings) {
  const c = { findings: 0, reachable: 0, unreachable: 0, untagged: 0 };
  for (const f of findings ?? []) {
    c.findings += 1;
    if (f?.reach === 'REACHABLE') c.reachable += 1;
    else if (f?.reach === 'UNREACHABLE') c.unreachable += 1;
    else c.untagged += 1;
  }
  return c;
}

/** The durable log: one JSON line per composed verdict. `ORCHARD_REACH_LOG` overrides (tests). */
export function reachLogPath() {
  if (process.env.ORCHARD_REACH_LOG) return path.resolve(process.env.ORCHARD_REACH_LOG);
  const state = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state');
  return path.join(state, 'claude-station', 'reach-tags.jsonl');
}

const ONE_LINE = (v) => typeof v === 'string' && !/[\r\n\u2028\u2029]/.test(v);

/**
 * Shape problems of one stored verdict record. `findings[].reach` is optional (a verdict
 * composed before FEAT-208, or a HOLDS with no findings, carries none).
 */
export function reachRecordProblems(r) {
  const p = [];
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['record is not an object'];
  if (r.schema !== REACH_SCHEMA) p.push(`schema must be ${REACH_SCHEMA}`);
  if (!ONE_LINE(r.run_id) || !r.run_id) p.push('run_id must be a single-line string');
  if (!['HOLDS', 'BROKEN'].includes(r.verdict)) p.push('verdict must be HOLDS|BROKEN');
  if (r.ticket !== null && !(ONE_LINE(r.ticket) && /^[A-Z]+-\d+$/.test(r.ticket))) p.push('ticket must be a ticket id or null');
  if (r.same_provider !== undefined && typeof r.same_provider !== 'boolean') p.push('same_provider must be a boolean');
  if (r.fallback_reason !== undefined && !ONE_LINE(r.fallback_reason)) p.push('fallback_reason must be a single line');
  if (!Array.isArray(r.findings)) p.push('findings must be an array');
  else for (const f of r.findings) {
    if (!f || typeof f !== 'object') { p.push('each finding must be an object'); continue; }
    if (!ONE_LINE(f.text)) p.push('finding text must be a single line');
    if (f.reach !== undefined && !REACH_VALUES.includes(f.reach)) p.push(`finding reach must be one of ${REACH_VALUES.join('|')}`);
    if (f.why !== undefined && f.why !== null && !ONE_LINE(f.why)) p.push('finding why must be a single line');
    // FEAT-215 (optional, advisory): the contract labels and the policy's class for the finding.
    for (const k of ['hit', 'sev', 'evidence', 'reason', 'line']) if (f[k] !== undefined && f[k] !== null && !ONE_LINE(f[k])) p.push(`finding ${k} must be a single line`);
    if (f.class !== undefined && !['would_block', 'deferred'].includes(f.class)) p.push('finding class must be would_block|deferred');
  }
  if (r.closure_facts !== undefined) {
    const f = r.closure_facts;
    if (!f || typeof f !== 'object' || Array.isArray(f)) p.push('closure_facts must be an object');
    else {
      if (f.fixer_exit !== null && !Number.isInteger(f.fixer_exit)) p.push('closure_facts.fixer_exit must be an integer or null');
      if (typeof f.draft !== 'boolean') p.push('closure_facts.draft must be a boolean');
      if (!Number.isInteger(f.draft_later_runs) || f.draft_later_runs < 0) p.push('closure_facts.draft_later_runs must be a non-negative integer');
      for (const k of ['git_common_dir', 'candidate_ticket']) if (f[k] !== null && !ONE_LINE(f[k])) p.push(`closure_facts.${k} must be a single line or null`);
      // FEAT-215 r15 (critique #1): the run's frozen (path, sha256|null) rows, so "same code" can be
      // judged as a byte-identical SUBSET in either direction, not only an equal whole-set key.
      if (f.content_files !== undefined && f.content_files !== null && !(Array.isArray(f.content_files) && f.content_files.every((r) => Array.isArray(r) && r.length === 2 && typeof r[0] === 'string' && ONE_LINE(r[0]) && (r[1] === null || (typeof r[1] === 'string' && /^[0-9a-f]{64}$/.test(r[1])))))) p.push('closure_facts.content_files must be [path, sha256|null] rows');
      if (f.content_key !== undefined && f.content_key !== null && !(typeof f.content_key === 'string' && /^[0-9a-f]{64}$/.test(f.content_key))) p.push('closure_facts.content_key must be a sha256 hex or null');
    }
  }
  if (r.policy !== undefined && r.policy !== null) {
    const q = r.policy;
    if (typeof q !== 'object' || Array.isArray(q)) p.push('policy must be an object');
    else {
      for (const k of ['would_block', 'deferred', 'unclear']) if (!Number.isInteger(q[k]) || q[k] < 0) p.push(`policy.${k} must be a non-negative integer`);
      if (q.contract_hash !== null && !(typeof q.contract_hash === 'string' && /^[0-9a-f]{64}$/.test(q.contract_hash))) p.push('policy.contract_hash must be a sha256 hex or null');
    }
  }
  return p;
}

/**
 * Build the record for one composed verdict. `verdict` is copied from the harness's own
 * validation, never derived from the tags.
 */
export function buildReachRecord({ runId, ticket = null, repo = null, provider = null, model = null, candidate = null, verdict, findingLines, policy = null, sameProvider = null, fallbackReason = null, closureFacts = null, now = new Date() }) {
  const findings = (findingLines ?? []).map((l, i) => {
    // FEAT-215 (advisory): with a contract policy, each finding carries its labels and the class
    // the policy gave it — text/reach/why from the SAME parse the class came from, so the stored
    // reach never disagrees with the stored class. Stored and counted; nothing decides on it.
    const c = policy?.findings?.[i];
    if (!c) return parseReachTag(l);
    // FEAT-215 option A: the raw line too, so board-tool `verified --contract-pass` re-derives the
    // policy from what the verifier said instead of trusting a stored count.
    return { text: c.text, reach: c.reach, why: c.why ?? null, hit: c.hit, sev: c.sev, evidence: c.evidence, class: c.class, reason: c.reason, line: String(l) };
  });
  const extra = policy ? { policy: { contract_hash: policy.contract_hash ?? null, would_block: policy.would_block, deferred: policy.deferred, unclear: policy.unclear } } : {};
  // BUG-307 r2: the run's own decorrelation fact, so board-tool `verified` can refuse a record
  // of this run that omits --same-provider (the habitual short form) instead of storing it as
  // cross-provider for good. Absent on records written before r2 (no check then).
  const prov = typeof sameProvider === 'boolean'
    ? { same_provider: sameProvider, ...(sameProvider && fallbackReason ? { fallback_reason: String(fallbackReason) } : {}) } : {};
  // FEAT-215 option A: the facts board-tool `verified --contract-pass` must see about the run
  // itself (contract mode only): the fixer test's exit, whether the verdict was a filed draft with
  // runs after it, the repo's shared git dir (a worktree that is later removed still binds), and
  // the ticket the frozen candidate was made for.
  const facts = policy && closureFacts ? {
    closure_facts: {
      fixer_exit: Number.isInteger(closureFacts.fixerExit) ? closureFacts.fixerExit : null,
      draft: closureFacts.draft === true,
      draft_later_runs: Number.isInteger(closureFacts.draftLaterRuns) ? closureFacts.draftLaterRuns : 0,
      git_common_dir: typeof closureFacts.gitCommonDir === 'string' && closureFacts.gitCommonDir ? closureFacts.gitCommonDir : null,
      candidate_ticket: typeof closureFacts.candidateTicket === 'string' && closureFacts.candidateTicket ? closureFacts.candidateTicket : null,
      content_key: typeof closureFacts.contentKey === 'string' && /^[0-9a-f]{64}$/.test(closureFacts.contentKey) ? closureFacts.contentKey : null,
      ...(Array.isArray(closureFacts.contentFiles) ? { content_files: closureFacts.contentFiles } : {}),
    },
  } : {};
  return {
    ...extra,
    ...prov,
    ...facts,
    schema: REACH_SCHEMA,
    run_id: String(runId ?? ''),
    ticket: ticket ?? null,
    repo: repo ?? null,
    provider: provider ?? null,
    model: model ?? null,
    candidate: candidate ?? null,
    verdict,
    recorded_at: now.toISOString(),
    counts: countReach(findings),
    findings,
  };
}

/** Append one record (one write call per line, O_APPEND). Throws on a bad shape. */
export function appendReachRecord(record, file = reachLogPath()) {
  const probs = reachRecordProblems(record);
  if (probs.length) throw new Error(`reach record invalid: ${probs.join('; ')}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  return file;
}

/**
 * Read the log. The harness appends while this reads (one `JSON + "\n"` write per record), so
 * the only tear an in-progress append can leave is a TRAILING line with no newline yet: that
 * partial tail is skipped (`partial: true`) — or kept, if it already parses as a valid record —
 * and is never fatal. A line that fails to parse ANYWHERE ELSE (newline-terminated, so its write
 * finished) is real corruption, not a write in progress: it is counted in `skipped` AND its
 * 1-based line number is listed in `torn`, so a caller that must not guess (board-tool
 * `verified`, BUG-307) can refuse instead of reading a damaged record as "no record". A parsed
 * line with a bad shape is counted in `skipped` only.
 * @returns {{ records: object[], skipped: number, torn: number[], partial: boolean, file: string, missing: boolean }}
 */
export function readReachLog(file = reachLogPath()) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { records: [], skipped: 0, torn: [], partial: false, file, missing: true };
    throw e;
  }
  const records = []; let skipped = 0; const torn = []; let partial = false;
  const lines = raw.split('\n');
  const lastIdx = lines.length - 1;   // '' when the file ends in a newline; otherwise the unterminated tail
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    let r;
    try { r = JSON.parse(line); } catch {
      if (i === lastIdx) partial = true;   // write in progress — not corruption
      else { skipped += 1; torn.push(i + 1); }
      continue;
    }
    if (reachRecordProblems(r).length) { skipped += 1; continue; }
    records.push(r);
  }
  return { records, skipped, torn, partial, file, missing: false };
}
