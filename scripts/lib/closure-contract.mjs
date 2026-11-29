/**
 * closure-contract.mjs — FEAT-215: a ticket's closure contract and the contract policy's class
 * for each verifier finding.
 *
 * OPTION A (user decision d5661e78, 2026-11-29, "215 yes"): a contract pass COUNTS for closing and
 * pushing. `contractPassCheck` (bottom of this file) is the one place that decides it, and board-tool
 * `verified --contract-pass` is its one caller: it records a HOLDS-valued entry carrying
 * `raw_verdict: "broken"`, `closure: "contract"`, the contract hash and the deferred list, bound to
 * the harness's own reach record for the run. Everything below that note describes the advisory
 * layer it builds on, which is unchanged: the plain `verified` path still records the raw verdict,
 * and no proof reader imports this module.
 *
 * THE INVARIANT (same as FEAT-208, which this extends): nothing here changes a verdict, a
 * ticket's verification entries, its work_state or its closure. No proof reader
 * (verification-source, ticket-record, candidate-store, board-tool `verified`) imports this
 * module, and nothing in it returns a verdict word. The policy's output is a COUNT — "would block
 * under the contract policy: N; deferred: M" — that is stored beside the FEAT-208 reach tags and
 * shown in board:status, so the labels can be audited on real tickets BEFORE anyone lets them
 * move state (orchestrator decision 2026-11-26, FEAT-215 Activity log: enforcement deferred).
 * `npm run verify:feat-215` proves a ticket with a contract and labelled findings ends in exactly
 * the proof and closure state of the same ticket without them.
 *
 * WHERE THE CONTRACT LIVES: `<board>/contracts/<ID>.json`, beside the ticket file, written by ONE
 * writer (`board-tool contract`) and read by ONE reader (`readContract`). It is deliberately NOT
 * a key in the ticket record: the record carries the proof (`verification[]`), and keeping the
 * contract physically out of it is the cheapest proof that it cannot change proof state. (The
 * record's optional-key mechanism is also still uncommitted FEAT-191 work.) The board reads only
 * `<ID>-*.md`, so the sidecar is invisible to every board reader.
 *
 * THE POLICY (advisory; the WA §I rule the orchestrator applies by hand until enforcement lands):
 * a finding WOULD BLOCK when it is REACHABLE and hits a contract item or the hard set, or when its
 * labels are unclear or its evidence is missing. Everything else is DEFERRED (a counted follow-up).
 * Fail-safe additions: a REACHABLE high-severity finding labelled `HIT: NONE` would block
 * (label conflict: the hard set says "when unsure it is H1"), and a raw BROKEN with no finding
 * line would block.
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseFindingTags } from './reach-tags.mjs';
import { humanTypedText } from '../../public/lib/injected-text.js';
import { laneSessionForAuthorFilter } from '../../src/lib/session-provenance.mjs';
import { contractGatingOff, contractHash as VSContractHash, contractSeal as VSContractSeal } from './verification-source.mjs';

export const CONTRACT_SCHEMA = 'orchard-closure-contract/1';
export const THREAT_MODELS = ['careless-agent', 'adversarial'];
export const ORIGINS = ['user', 'agent'];
export const ACCEPTANCE_SOURCES = ['user', 'derived'];
export const SEVERITY_VALUES = ['high', 'medium', 'low'];

/** The fixed hard set: always in scope, never edited per ticket. */
export const HARD_SET = Object.freeze([
  { id: 'H1', name: 'regression in ordinary use', text: 'Something that worked before this change, and that the user or a careless agent reaches in ordinary use, now fails. When unsure whether a break is H1, it is H1. A defect this change did not cause is not H1.' },
  { id: 'H2', name: 'data loss', text: 'User or project data is lost, corrupted or silently dropped, including through interrupted runs, retries, stale state or concurrent sessions.' },
  { id: 'H3', name: 'security under the declared threat model', text: 'A security hole reachable under the threat model below.' },
  { id: 'H4', name: 'false proof', text: 'A record or check claims something was verified, recorded or safe when it was not.' },
]);
export const HARD_IDS = HARD_SET.map((h) => h.id);

export const THREAT_MODEL_TEXT = {
  'careless-agent': 'Ordinary use by the user, plus a careless or habitual, NON-malicious agent (retries, copied commands, stale state, interrupted runs, concurrent sessions). Hand-crafted input, fault injection, forged objects and deliberately malicious actors are out of scope.',
  adversarial: 'Ordinary use, a careless agent, AND a deliberately malicious actor with the access the user named.',
};

/** Measurement baseline (FEAT-215 plan §9; research why-orchard-slow DATA.md, window 2026-10-12..11-26). */
export const BASELINE = Object.freeze({
  measured_on: '2026-11-26',
  cost_per_closed_ticket_median_usd: 45.5,
  broken_per_closure: 4.77,
  request_wall_median_min: 105,
  source: 'research/why-orchard-slow DATA.md (tickets.mjs, requests.mjs; FEAT-208/209 30-day BROKEN-per-closure)',
});
export const TARGETS = Object.freeze({ sample: 30, cost_drop: 0.30 });
/** Kill criteria: either one stops the policy, whatever the cost numbers say. */
export const KILL = Object.freeze({ max_symptom_reopens: 1, max_deferred_real_share: 0.10 });

const ONE_LINE = (v) => typeof v === 'string' && v.trim() !== '' && !/[\r\n\u2028\u2029]/.test(v);
const TICKET_RE = /^[A-Z]+-\d+$/;

/* ─────────────────────────────────────────────────────────── the contract file */

export function contractDir(boardDir) { return path.join(boardDir, 'contracts'); }
export function contractFile(boardDir, id) {
  if (!TICKET_RE.test(String(id))) throw new Error(`not a ticket id: ${JSON.stringify(id)}`);
  return path.join(contractDir(boardDir), `${id}.json`);
}

/** The hashed part: what the user asked and what counts as done. */
// (r9: the hash and seal live in verification-source.mjs, so the proof fold can tell a standing
// contract pass's contract is still the current one without importing this module.)
export const contractHash = VSContractHash;

/** Shape problems of one contract (the stored file's `current`). [] = valid. */
export function contractProblems(c) {
  const p = [];
  if (!c || typeof c !== 'object' || Array.isArray(c)) return ['contract is not an object'];
  if (c.schema !== CONTRACT_SCHEMA) p.push(`schema must be ${CONTRACT_SCHEMA}`);
  if (!TICKET_RE.test(String(c.ticket ?? ''))) p.push('ticket must be a ticket id');
  if (!ORIGINS.includes(c.origin)) p.push(`origin must be ${ORIGINS.join('|')}`);
  if (!Array.isArray(c.user_words)) p.push('user_words must be an array');
  else {
    if (c.origin === 'user' && !c.user_words.length) p.push('origin user needs at least one user_words quote');
    if (c.origin === 'agent' && c.user_words.length) p.push('origin agent has no user words (it is an agent-found defect)');
    for (const w of c.user_words) if (!ONE_LINE(w)) p.push('each user_words entry must be a non-empty single line');
  }
  if (!Array.isArray(c.acceptance) || !c.acceptance.length) p.push('acceptance needs at least one item');
  else c.acceptance.forEach((a, i) => {
    if (!a || a.id !== `C${i + 1}`) p.push(`acceptance[${i}].id must be C${i + 1}`);
    if (!ONE_LINE(a?.text)) p.push(`acceptance[${i}].text must be a non-empty single line`);
    if (!ACCEPTANCE_SOURCES.includes(a?.source)) p.push(`acceptance[${i}].source must be ${ACCEPTANCE_SOURCES.join('|')}`);
  });
  if (!THREAT_MODELS.includes(c.threat_model)) p.push(`threat_model must be ${THREAT_MODELS.join('|')}`);
  if (!c.source || typeof c.source !== 'object') p.push('source must be an object');
  else {
    if (c.source.session !== null && !ONE_LINE(c.source.session)) p.push('source.session must be a single line or null');
    if (!['checked', 'unchecked', 'not-applicable'].includes(c.source.words)) p.push('source.words must be checked|unchecked|not-applicable');
  }
  if (!ONE_LINE(c.declared_by)) p.push('declared_by must be a single line');
  if (!ONE_LINE(c.declared_at) || Number.isNaN(Date.parse(c.declared_at))) p.push('declared_at must be an ISO time');
  if (c.hash !== contractHash(c)) p.push('hash does not match the contract content');
  return p;
}

/**
 * Does a reach-log record (one machine-wide file, shared by every onboarded project) belong to the
 * board at `boardDir`? Ticket ids collide across projects, so the id alone is not enough: the
 * record's repo must be this board's repo, or a git worktree of it (lanes verify in worktrees).
 * A record whose repo no longer exists or is unknown does not count.
 */
const commonDirCache = new Map();
function gitCommonDir(dir) {
  if (!commonDirCache.has(dir)) {
    let v = null;
    try {
      const r = spawnSync('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', timeout: 5000 });
      if (r.status === 0) v = fs.realpathSync(r.stdout.trim());
    } catch { v = null; }
    commonDirCache.set(dir, v);
  }
  return commonDirCache.get(dir);
}
export function boardRepoRoot(boardDir) { return path.resolve(boardDir, '..', '..'); }
/** The repo's shared git dir (the same for every worktree of it), or null. */
export function gitCommonDirOf(dir) { return dir ? gitCommonDir(path.resolve(dir)) : null; }
export function recordBelongsTo(r, boardDir) {
  if (!r?.repo) return false;
  const root = boardRepoRoot(boardDir);
  const a = path.resolve(r.repo);
  if (a === root) return true;
  if (!fs.existsSync(a)) return false;
  const mine = gitCommonDir(root);
  return !!mine && gitCommonDir(a) === mine;
}

/** sha256 over the whole contract file except the seal itself. */
export const contractSeal = VSContractSeal;

/**
 * THE one reader. `{ contract: null }` when the ticket has none (legacy mode — the normal case).
 * A present-but-invalid file is reported, never silently treated as absent.
 */
export function readContract(boardDir, id) {
  let file;
  try { file = contractFile(boardDir, id); } catch (e) { return { contract: null, file: null, problems: [e.message], enrolled_at: null, history: [] }; }
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { contract: null, file, problems: [], enrolled_at: null, history: [] };
    return { contract: null, file, problems: [`unreadable: ${e.message}`], enrolled_at: null, history: [] };
  }
  let doc;
  try { doc = JSON.parse(raw); } catch (e) { return { contract: null, file, problems: [`not JSON: ${e.message}`], enrolled_at: null, history: [] }; }
  const problems = contractProblems(doc?.current);
  if (doc?.current?.ticket && doc.current.ticket !== id) problems.push(`file names ticket ${doc.current.ticket}, not ${id}`);
  // The hash names the request; the seal covers everything else the file says (where the words
  // were checked, who declared, when the ticket was enrolled, the amendment history), so a hand
  // edit of any of it reads as invalid rather than as a contract.
  if (!problems.length) {
    const first = Array.isArray(doc.history) && doc.history.length ? doc.history[0].declared_at : doc.current.declared_at;
    if (doc.enrolled_at !== first) problems.push(`enrolled_at ${doc.enrolled_at} is not the first declaration (${first})`);
    if (doc.seal !== contractSeal(doc)) problems.push('seal mismatch: the file was edited by hand (declare or --amend through board-tool contract)');
  }
  return {
    contract: problems.length ? null : doc.current,
    file, problems,
    enrolled_at: typeof doc?.enrolled_at === 'string' ? doc.enrolled_at : null,
    history: Array.isArray(doc?.history) ? doc.history : [],
  };
}

/** Compose a contract from writer input; the caller validates with contractProblems. */
export function buildContract({ ticket, origin = 'user', userWords = [], acceptance = [], threatModel = 'careless-agent', session = null, message = null, words = 'unchecked', declaredBy, now = new Date() }) {
  const c = {
    schema: CONTRACT_SCHEMA,
    ticket,
    origin,
    user_words: userWords.map((w) => String(w).trim()),
    acceptance: acceptance.map((a, i) => ({ id: `C${i + 1}`, text: String(a.text).trim(), source: a.source })),
    threat_model: threatModel,
    source: { session: session ?? null, message: message ?? null, words },
    declared_by: declaredBy,
    declared_at: now.toISOString(),
  };
  c.hash = contractHash(c);
  return c;
}

/* ─────────────────────────────────────────────── verbatim check against the transcript */

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Candidate Claude config dirs holding `projects/<proj>/<session>.jsonl`. Tests override. */
export function transcriptRoots() {
  if (process.env.ORCHARD_TRANSCRIPT_ROOTS) return process.env.ORCHARD_TRANSCRIPT_ROOTS.split(path.delimiter).filter(Boolean);
  const home = os.homedir();
  const roots = [path.join(home, '.claude')];
  const accounts = path.join(home, '.local', 'share', 'claude-station', 'claude-accounts');
  try { for (const d of fs.readdirSync(accounts)) roots.push(path.join(accounts, d)); } catch { /* none */ }
  return roots;
}

/** Every main-session transcript file for `session` (one per account overlay). */
export function locateSessionTranscripts(session, roots = transcriptRoots()) {
  if (!/^[0-9a-f-]{8,}$/i.test(String(session ?? ''))) return [];
  const hits = [];
  for (const r of roots) {
    let projs = [];
    try { projs = fs.readdirSync(path.join(r, 'projects'), { withFileTypes: true }); } catch { continue; }
    for (const p of projs) {
      if (!p.isDirectory()) continue;
      const f = path.join(r, 'projects', p.name, `${session}.jsonl`);
      if (fs.existsSync(f)) hits.push(f);
    }
  }
  return hits;
}

/*
 * What is NOT the user's typing, though the CLI stores it as a `type:"user"` entry. STRUCTURAL
 * flags are checked here (meta, sidechain/subagent prompts, compaction summaries, transcript-only
 * entries, tool results, a non-user `origin` such as a peer session or task notification, and a
 * `promptSource:"system"` server injection). The TEXT of what remains goes through the ONE owner
 * of "what the human typed" — humanTypedText (public/lib/injected-text.js, ARCH-010) — per text
 * block, so the station briefing, the board snapshot, the handoff seed, slash/bash wrappers,
 * interrupt markers and outbox captions are recognised exactly as search's from:me does, and a
 * gap is fixed once in the owner, never patched here (FEAT-215 verify r2: two breaks of this
 * property through a local denylist → redesigned onto the owner).
 */
export function isTypedByUser(d) {
  if (d.isMeta || d.isSidechain || d.isCompactSummary || d.isVisibleInTranscriptOnly) return false;
  if (d.toolUseResult !== undefined || d.sourceToolUseID !== undefined) return false;
  if (d.origin !== undefined && d.origin !== null && d.origin?.kind !== 'user') return false;
  if (d.promptSource === 'system') return false;
  return true;
}

/**
 * The user's OWN typed messages in a transcript (see isTypedByUser + humanTypedText), so a quote
 * of injected background, a pasted tool output or an agent's words is not "the user's".
 * Returns [{ uuid, text, line }].
 */
export function userMessages(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    let d; try { d = JSON.parse(line); } catch { continue; }
    if (d?.type !== 'user' || !isTypedByUser(d)) continue;
    const c = d.message?.content;
    let blocks = [];
    if (typeof c === 'string') blocks = [c];
    else if (Array.isArray(c)) {
      if (c.some((b) => b?.type === 'tool_result')) continue;
      blocks = c.filter((b) => b?.type === 'text').map((b) => b.text);
    }
    const t = blocks.map((b) => humanTypedText(b)).filter((b) => b && b.trim()).join('\n');
    if (t.trim()) out.push({ uuid: d.uuid ?? null, text: t, line: i + 1 }); // FEAT-218: 1-based, '\n'-split (search locate's numbering)
  }
  return out;
}

/**
 * Check each quote is a verbatim (whitespace-normalised) substring of ONE user message of the
 * session. `{ words: 'checked'|'unchecked', message, missing: [...], files }`. A transcript that
 * cannot be found yields `unchecked` — recorded and shown, never a silent pass.
 */
export function checkUserWords(session, quotes, roots = transcriptRoots()) {
  const files = locateSessionTranscripts(session, roots);
  if (!files.length) return { words: 'unchecked', message: null, missing: quotes.slice(), files: [] };
  // FEAT-215 r4 (IV 74b7090e, H4): a dispatched LANE's session holds no human typing — its "user"
  // turns are the orchestrator's briefing. The ONE owner of "is this an agent-started session"
  // (laneSessionForAuthorFilter, the same decision search's from:me uses) decides; a lane session
  // is refused outright, never read as the user's checked words.
  if (isLaneSession(session, files)) return { words: 'lane-session', message: null, missing: quotes.slice(), files };
  const msgs = files.flatMap((f) => userMessages(f));
  const missing = []; let message = null;
  for (const q of quotes) {
    const hit = msgs.find((m) => norm(m.text).includes(norm(q)));
    if (!hit) missing.push(q); else message ??= hit.uuid;
  }
  return { words: missing.length ? 'unchecked' : 'checked', message, missing, files };
}

/** The first `type:"user"` entry's raw text (what the session list's firstUserMessage reads). */
function firstUserText(file) {
  let raw; try { raw = fs.readFileSync(file, 'utf8'); } catch { return null; }
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let d; try { d = JSON.parse(line); } catch { continue; }
    if (d?.type !== 'user' || d.isMeta || d.isSidechain) continue;
    const c = d.message?.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) {
      if (c.some((b) => b?.type === 'tool_result')) continue;
      return c.filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
    }
  }
  return null;
}

/** Was `session` started by an agent (a dispatch/verify lane)? Declared provenance first. */
export function isLaneSession(session, files = locateSessionTranscripts(session)) {
  if (laneSessionForAuthorFilter({ sessionId: session, firstUserMessage: null })) return true;
  return files.some((f) => laneSessionForAuthorFilter({ sessionId: session, firstUserMessage: firstUserText(f) }));
}

/* ─────────────────────────────────────────────────────────── the verifier prompt */

/** The block independent-verify puts in the prompt when the ticket has a contract. */
export function contractPromptBlock(c) {
  const L = [];
  if (c.origin === 'agent') L.push(`=== AGENT-FOUND DEFECT (${c.ticket}) — no user words exist ===`);
  else if (c.source?.words === 'checked') L.push(`=== THE USER'S REQUEST (verbatim, ${c.ticket}; quotes checked against the user's own messages) ===`);
  else L.push(`=== THE REQUEST AS RECORDED (${c.ticket}) — NOT checked against the user's messages (no transcript found): treat it as the declarer's account of what the user asked, not the user's verbatim words ===`);
  if (c.user_words.length) for (const w of c.user_words) L.push(`  "${w}"`);
  else L.push('  (none — an agent found this defect; no user words exist. Judge it by the acceptance and the hard set.)');
  L.push('', '=== ACCEPTANCE (C1..Cn) ===');
  for (const a of c.acceptance) L.push(`  ${a.id}${a.source === 'derived' ? ' (derived from the words above, not said by the user)' : ''}: ${a.text}`);
  L.push('', '=== ALWAYS IN SCOPE (H1..H4) ===');
  for (const h of HARD_SET) L.push(`  ${h.id} ${h.name}: ${h.text}`);
  L.push('', '=== THREAT MODEL ===', `  ${c.threat_model}: ${THREAT_MODEL_TEXT[c.threat_model]}`);
  return L.join('\n');
}

/** The finding grammar, appended after REACH_RULE (it extends FEAT-208's tag). */
export const CONTRACT_FINDING_RULE = `CONTRACT LABELS (they do NOT change your verdict; the harness uses them afterwards to decide
whether the ticket may close — a finding that is REACHABLE and hits a contract item or H1-H4, or is
unclear or unevidenced, keeps it open): when a closure contract is shown above, end EVERY FINDING
line with all five labels, in this order:
FINDING: <defect> || HIT: <C1..Cn | H1 | H2 | H3 | H4 | NONE> || REACH: <REACHABLE | UNREACHABLE> || SEV: <high | medium | low> || EVIDENCE: <run id you cited, or the repro command, or the file:line> || WHY: <one line>
HIT names the acceptance item or hard property the defect violates, or NONE. EVIDENCE is concrete:
something another person can run or open. WHY comes last (everything after it is read as WHY) and must contain no "|| LABEL:" marks; never quote a labelled example inside a finding — a finding that does is read as unclear and blocks. You report; you do not decide what blocks. Label
honestly; when unsure, use H1 and REACHABLE.`;

/* ─────────────────────────────────────────────────────────── the advisory policy */

const PLACEHOLDER_EVIDENCE = /^(?:n\/?a|none|nothing|see above|above|tbd|-|—|\.+)$/i;

/**
 * Classify one parsed finding under the contract policy. Never throws.
 * @returns {{ class: 'would_block'|'deferred', reason: string }}
 */
export function classifyFinding(f, contract) {
  const items = new Set((contract?.acceptance ?? []).map((a) => a.id));
  const unclear = [];
  if (f.duplicate.length) unclear.push(`repeated label ${f.duplicate.join(',')}`);
  if (f.unknown.length) unclear.push(`unknown label ${f.unknown.join(',')}`);
  if (f.ambiguous) unclear.push('label marks after WHY (a quoted labelled example?) — put WHY last and do not quote labels');
  const hit = f.hit;
  if (hit === null) unclear.push('no HIT');
  else if (!(hit === 'NONE' || HARD_IDS.includes(hit) || items.has(hit))) unclear.push(`HIT ${hit} is not a contract item or hard property${contract ? '' : ' (the ticket has no contract)'}`);
  if (f.reach !== 'REACHABLE' && f.reach !== 'UNREACHABLE') unclear.push('no valid REACH');
  if (!SEVERITY_VALUES.includes(f.sev)) unclear.push('no valid SEV');
  if (!f.evidence || f.evidence.length < 6 || PLACEHOLDER_EVIDENCE.test(f.evidence)) unclear.push('no concrete EVIDENCE');
  if (!f.why) unclear.push('no WHY');
  if (unclear.length) return { class: 'would_block', reason: `unclear: ${unclear.join('; ')}` };
  if (f.reach === 'REACHABLE' && hit !== 'NONE') return { class: 'would_block', reason: `reachable, hits ${hit}` };
  if (f.reach === 'REACHABLE' && hit === 'NONE' && f.sev === 'high') return { class: 'would_block', reason: 'label conflict: reachable high-severity finding labelled out of scope (when unsure it is H1)' };
  return { class: 'deferred', reason: hit === 'NONE' ? 'outside the contract and the hard set' : `unreachable under ${contract?.threat_model ?? 'careless-agent'}` };
}

/**
 * The contract policy over one composed verdict. Advisory: it returns counts and per-finding
 * classes, never a verdict. Every FINDING line is classified — none is dropped.
 */
export function contractPolicy(rawVerdict, findingLines, contract) {
  const findings = (findingLines ?? []).map((l) => {
    const t = parseFindingTags(l);
    return { ...t, ...classifyFinding(t, contract) };
  });
  const wouldBlock = findings.filter((f) => f.class === 'would_block').length;
  const deferred = findings.filter((f) => f.class === 'deferred').length;
  const synthetic = String(rawVerdict).toUpperCase() === 'BROKEN' && findings.length === 0 ? 1 : 0;
  return {
    raw_verdict: String(rawVerdict ?? '').toUpperCase(),
    contract_hash: contract?.hash ?? null,
    would_block: wouldBlock + synthetic,
    deferred,
    unclear: findings.filter((f) => f.reason.startsWith('unclear')).length,
    findings,
  };
}

/** One-line summary for board:status and the harness printout. */
export function policyLine(p) {
  return `would block under the contract policy: ${p.would_block} finding(s); deferred: ${p.deferred}${p.unclear ? ` (${p.unclear} blocking only for unclear labels or missing evidence)` : ''}`;
}

/* ──────────────────────────────────────── option A: a contract pass counts (decision d5661e78) */

/**
 * The kill switch (plan §4 "Revert", kill criteria K1–K4). `CONTRACT_GATING = false` (defined ONCE,
 * in verification-source.mjs, so the proof fold sees it too), or
 * `ORCHARD_CONTRACT_GATING` set to anything but on/1/true/yes/enabled (off, 0, false, no, …), turns
 * every contract pass into a refusal AND stops recorded passes counting as proof (the one parse
 * lives in verification-source.mjs `contractGatingOff`); it can only DISABLE, never force one.
 * Recorded passes stay recorded and count again once the switch is back on.
 */
export { CONTRACT_GATING } from './verification-source.mjs';

/**
 * r9 (IV mx1u2s7u #3): what a candidate CONTAINS, independent of its base — sha256 over the
 * sorted (path, deleted, mode, sha256) of its files. A re-freeze of byte-identical files after an
 * unrelated commit moved the base is a new candidate hash but the SAME content key, so a block on
 * the old hash still holds it. null when the manifest has no files list.
 */
export function candidateContentKey(manifest) {
  const files = Array.isArray(manifest?.files) ? manifest.files : null;
  if (!files || !files.length) return null;
  const rows = files.map((f) => [String(f.path), f.deleted === true, f.deleted === true ? null : String(f.mode ?? ''), f.deleted === true ? null : String(f.sha256 ?? '')])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}
/**
 * FEAT-215 r15 (critique #1): a candidate's content as sorted [path, sha256|null] rows (null =
 * deleted). null when there are no files.
 */
export function candidateContentRows(manifest) {
  const files = Array.isArray(manifest?.files) ? manifest.files : null;
  if (!files || !files.length) return null;
  return files.map((f) => [String(f.path), f.deleted === true ? null : String(f.sha256 ?? '')])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}
/**
 * "The same code" for retry-shopping (critique #1): one run's frozen rows are a byte-identical
 * SUBSET of the other's, in either direction. So adding or dropping files around a BROKEN set
 * (via --files, or a different mode) is still the same question; changing any shared file's
 * bytes is new code. Empty or missing rows never match.
 */
export function sameCodeRows(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || !b.length) return false;
  const key = (r) => JSON.stringify([r[0], r[1] ?? null]);
  const A = new Set(a.map(key)); const B = new Set(b.map(key));
  const sub = (x, y) => [...x].every((k) => y.has(k));
  return sub(A, B) || sub(B, A);
}
export function contractGatingOn(env = process.env) {
  return !contractGatingOff(env);
}

/**
 * FEAT-215 r13 (orchestrator decision a): may independent-verify OFFER a contract pass for this
 * run? Only a raw BROKEN, composed under `contract`, with nothing blocking, while gating is on,
 * AND bound to a frozen `candidate`. A branch-flow run (`branchTip`), or any run with no frozen
 * candidate, closes only on a plain verdict — board-tool refuses --contract-pass for it, so the
 * harness never prints it. The ONE predicate behind both the CONTRACT POLICY line and the
 * printed record command.
 */
export function contractPassOffer({ contract, verdict, findings, candidate = null, branchTip = null, env = process.env }) {
  if (!contract || String(verdict ?? '').toUpperCase() !== 'BROKEN' || !contractGatingOn(env)) return { offer: false, nothingBlocks: false, reason: null };
  const nothingBlocks = contractPolicy(verdict, findings, contract).would_block === 0;
  if (!nothingBlocks) return { offer: false, nothingBlocks, reason: null };
  if (branchTip) return { offer: false, nothingBlocks, reason: 'a branch-flow run (FEAT-191)' };
  if (!candidate) return { offer: false, nothingBlocks, reason: 'not bound to a frozen candidate' };
  return { offer: true, nothingBlocks, reason: null };
}

/**
 * May run `runRecords` (every reach-log record carrying this run id) close ticket `ticket` under
 * its CURRENT contract? The user's decision (FEAT-215 A, 2026-11-29): a ticket closes and pushes
 * when an independent pass shows no REACHABLE, evidenced finding that hits the contract or the hard
 * set; unclear labels block. This is the ONE place that decides it; board-tool `verified
 * --contract-pass` is its one caller.
 *
 * The pass is bound to a REAL harness run: the records are the ones independent-verify wrote after
 * validating its own composed verdict, for this ticket, from this board's repo (or a worktree of
 * it), on the named candidate, under this exact contract hash. The policy is RE-DERIVED here from
 * the verifier's raw finding lines against the current contract — the stored count is only
 * cross-checked, never trusted. Every unmet condition is a problem; [] means it passes.
 *
 * @returns {{ code: string|null, problems: string[], policy: object|null, deferred: Array<{k:number,hit:string,reach:string,sev:string}> }}
 */
export function contractPassCheck({ contract, words = contract?.source?.words, runRecords, allRecords = [], ticket, boardDir, candidate, rowsOf = null }) {
  const fail = (code, ...problems) => ({ code, problems, policy: null, deferred: [] });
  if (!contractGatingOn()) return fail('contract-gating-off', 'contract gating is switched off (CONTRACT_GATING / ORCHARD_CONTRACT_GATING=off): record the raw verdict');
  if (!contract) return fail('no-contract', `${ticket} has no valid closure contract — declare it with board-tool contract first`);
  // The user chose "a pass against YOUR words": an agent-declared contract (origin agent, no user
  // words) and words never found in the user's own messages do not qualify.
  if (contract.origin !== 'user') return fail('agent-origin', `${ticket}'s contract is agent-declared (no user words): only a contract carrying the user's own checked words can close on the policy — record the raw verdict`);
  if (words !== 'checked') return fail('words-unchecked', `${ticket}'s contract words are ${words ?? 'unchecked'}: a contract whose words were never found in the user's own messages cannot close on the policy`);
  if (contract.source?.session && isLaneSession(contract.source.session)) return fail('lane-session', `${ticket}'s contract words were checked against session ${contract.source.session}, which an agent started (a lane): its "user" turns are a briefing — re-declare from the user's own session (--amend)`);
  const recs = Array.isArray(runRecords) ? runRecords : [];
  if (!recs.length) return fail('no-run-record', 'this run has no record in the reach log: only a run independent-verify --ticket composed and recorded on this machine can close on the contract');
  const distinct = (k) => [...new Set(recs.map((r) => JSON.stringify(r?.[k] ?? null)))];
  for (const k of ['ticket', 'candidate', 'verdict', 'repo']) {
    if (distinct(k).length > 1) return fail('run-record-conflict', `the run's reach records disagree on ${k} (${distinct(k).join(' / ')})`);
  }
  const hashes = [...new Set(recs.map((r) => r?.policy?.contract_hash ?? null))];
  if (hashes.length > 1) return fail('run-record-conflict', `the run's reach records disagree on the contract hash (${hashes.join(' / ')})`);
  const rec = recs[recs.length - 1];
  if (rec.ticket !== ticket) return fail('contract-mismatch', `the run verified ${rec.ticket ?? 'no ticket (no --ticket)'}, not ${ticket}`);
  const facts = rec.closure_facts ?? null;
  const mine = boardDir ? gitCommonDirOf(boardRepoRoot(boardDir)) : null;
  if (boardDir && !(recordBelongsTo(rec, boardDir) || (facts?.git_common_dir && mine && facts.git_common_dir === mine))) {
    return fail('contract-mismatch', `the run verified repo ${rec.repo ?? '(unknown)'}, which is not this board's repo or a worktree of it`);
  }
  if (!candidate || rec.candidate !== candidate) return fail('candidate-mismatch', `the run verified candidate ${String(rec.candidate ?? 'none').slice(0, 12)}, not ${String(candidate ?? 'none').slice(0, 12)} — pass the run's own --candidate`);
  if (rec.verdict !== 'BROKEN') return fail('not-broken', `the run's raw verdict is ${rec.verdict}: a HOLDS needs no contract pass — record it as --verdict=HOLDS without --contract-pass`);
  if (!rec.policy) return fail('no-policy', 'the run was not composed under a contract (no policy in its record) — re-verify with independent-verify --ticket');
  if (rec.policy.contract_hash !== contract.hash) return fail('stale-contract', `the run was judged under contract ${String(rec.policy.contract_hash).slice(0, 12)}, but the current contract is ${contract.hash.slice(0, 12)} (amended since) — verify again`);
  if (!facts) return fail('no-closure-facts', 'the run\'s record lacks the closure facts (fixer exit, draft) — it was recorded before option A; verify again');
  if (facts.fixer_exit !== 0) return fail('fixer-test-failed', `the fixer's own test exited ${facts.fixer_exit ?? '(unknown)'} in this run — a change whose own test fails does not close on the contract`);
  if (facts.draft && facts.draft_later_runs > 0) return fail('draft-verdict', `the verdict is the verifier's filed draft, and ${facts.draft_later_runs} run(s) after it are not cited — verify again`);
  if (facts.candidate_ticket && !String(facts.candidate_ticket).split(/[\s,+]+/).includes(ticket)) return fail('candidate-mismatch', `the run's candidate was frozen for ${facts.candidate_ticket}, not ${ticket}`);
  // Retry-shopping (plan critique #1): another run on the SAME ticket and candidate that blocked
  // under the contract (or was BROKEN with no contract policy) keeps the ticket open — a re-run
  // with friendlier labels does not override it. New code (a new candidate) is a new question.
  const key = facts.content_key ?? null;
  // r15 (critique #1): the same code also when one run's frozen files are a byte-identical subset of
  // the other's — rows from the record, else from the candidate store via `rowsOf` (board-tool).
  const rowsFor = (r, h) => (Array.isArray(r?.closure_facts?.content_files) ? r.closure_facts.content_files : null) ?? (rowsOf && h ? rowsOf(h) : null);
  const myRows = rowsFor(rec, candidate);
  const others = (allRecords ?? []).filter((r) => r && r.run_id !== rec.run_id && r.ticket === ticket
    && (r.candidate === candidate || (key && r.closure_facts?.content_key === key) || sameCodeRows(myRows, rowsFor(r, r.candidate))));
  // r8 (IV mx1tqfeu A1/A1b): an earlier run on the same candidate in which the fixer's own test
  // FAILED (a non-zero exit), or whose verdict was a filed draft with uncited later runs, also
  // holds the candidate — re-running until the test passes or the draft goes away is the same
  // retry-shopping. An unknown exit (no --run) does not poison later runs; it refuses only itself.
  const failedFacts = (r) => {
    const f = r.closure_facts;
    if (!f || typeof f !== 'object') return null;
    if (Number.isInteger(f.fixer_exit) && f.fixer_exit !== 0) return `fixer test exited ${f.fixer_exit}`;
    if (f.draft === true && f.draft_later_runs > 0) return 'filed-draft verdict';
    return null;
  };
  const blockedBefore = others.filter((r) => (r.verdict === 'BROKEN' && (!r.policy || r.policy.would_block > 0)) || failedFacts(r));
  if (blockedBefore.length) return fail('earlier-block', `run(s) ${blockedBefore.map((r) => `${r.run_id}${failedFacts(r) ? ` (${failedFacts(r)})` : ''}`).join(', ')} on the same candidate (or byte-identical files re-frozen on a new base) blocked under the contract (or had no contract policy, a failing fixer test, or a filed-draft verdict) — a retry does not override a block; fix the finding (new candidate) and verify again`);
  const findings = Array.isArray(rec.findings) ? rec.findings : [];
  if (!findings.length) return fail('contract-blocks', 'a raw BROKEN with no finding line blocks (fail-safe)');
  if (findings.some((f) => typeof f?.line !== 'string' || !f.line.trim())) return fail('no-finding-lines', 'the run\'s record has no raw finding lines (recorded before option A) — verify again');
  const policy = contractPolicy('BROKEN', findings.map((f) => f.line), contract);
  if (policy.would_block !== (rec.policy.would_block ?? -1) || policy.deferred !== (rec.policy.deferred ?? -1)) {
    return fail('record-inconsistent', `the run's stored policy (${rec.policy.would_block} blocking / ${rec.policy.deferred} deferred) disagrees with its own finding lines (${policy.would_block} / ${policy.deferred}) — the record is damaged; verify again`);
  }
  if (policy.would_block !== 0) {
    const why = policy.findings.map((f, i) => ({ f, i })).filter(({ f }) => f.class === 'would_block').map(({ f, i }) => `#${i + 1} ${f.reason}`);
    return { code: 'contract-blocks', problems: [`${policy.would_block} finding(s) block under the contract: ${why.join('; ')}`], policy, deferred: [] };
  }
  const deferred = policy.findings.map((f, i) => ({ k: i + 1, hit: f.hit, reach: f.reach, sev: f.sev }));
  return { code: null, problems: [], policy, deferred };
}
