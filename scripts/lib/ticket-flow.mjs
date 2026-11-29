/**
 * ticket-flow.mjs — the ONE reader/writer of a ticket's per-ticket git `flow`
 * ("branch" | "legacy"), FEAT-191 phase 4 (ARCH-010: a fact a reader acts on is
 * written once by its owner and read everywhere else, never reconstructed).
 *
 * The flow is DECIDED at a ticket's first lane in a BRANCH-MODE project — a
 * claude + direct lane makes it "branch", a Codex or container lane makes it
 * "legacy" — and then enforced at dispatch (a mismatching lane is refused),
 * at the candidate-store entry points and release eligibility (a branch ticket
 * is refused there), and at independent-verify (a branch ticket is verified only
 * in branch mode, a legacy ticket never in branch mode).
 *
 * In a project where branch mode is OFF the machinery does not engage at all:
 * every lane is legacy, nothing is recorded, and no worktree is created.
 *
 * `flow` is an OPTIONAL top-level ticket key (ticket-schema.mjs OPTIONAL_KEYS):
 * ABSENT means undecided, so no existing ticket is rewritten until its first
 * branch-mode lane actually decides it.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseTicket, formatTicket, extractTicketBlock } from './ticket-schema.mjs';
import { withTicketLock } from './delegation-source.mjs';
import { shouldUseBranchMode } from './ticket-branch.mjs';
import { branchModeActive } from './agent-git-policy.mjs';

const TICKET_ID_RE = /^(BUG|FEAT|ARCH|TASK|DEPLOY)-\d+$/i;

/** A refusal to change a flow that is already decided. The switch is a user act. */
export class FlowConflictError extends Error {
  constructor(id, current, wanted) {
    super(`ticket ${id} is already ${current} flow — refusing to change it to ${wanted}; abandon or land the branch first`);
    this.code = 'flow-conflict';
    this.current = current;
    this.wanted = wanted;
  }
}

/** Resolve the on-disk ticket file for `<ID>` under a board dir (`<repo>/docs/bugs`). */
export function resolveTicketFile(boardDir, id) {
  if (!boardDir || !TICKET_ID_RE.test(String(id || ''))) return null;
  let names;
  try { names = fs.readdirSync(boardDir); } catch { return null; }
  const want = String(id).toUpperCase();
  const hit = names.find((f) => f.endsWith('.md') && f.toUpperCase().startsWith(`${want}-`));
  return hit ? path.join(boardDir, hit) : null;
}

/** THE reader: a ticket's flow, or null when undecided / not a record-format ticket. */
export function readTicketFlow(boardDir, id) {
  const file = resolveTicketFile(boardDir, id);
  if (!file) return null;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  let parsed;
  try { parsed = parseTicket(text, { file: path.basename(file), mode: 'auto' }); } catch { return null; }
  if (!parsed || parsed.format !== 'block' || !parsed.record) return null;
  const flow = parsed.record.flow;
  return flow === 'branch' || flow === 'legacy' ? flow : null;
}

/**
 * THE writer: record a ticket's flow once, at its first lane. Idempotent when
 * the flow is already the same value; refuses (FlowConflictError) a silent
 * switch to a different flow. Returns { changed, flow }.
 */
export function recordTicketFlow(boardDir, id, flow) {
  if (flow !== 'branch' && flow !== 'legacy') {
    throw new Error(`recordTicketFlow: flow must be "branch" | "legacy", got ${JSON.stringify(flow)}`);
  }
  const file = resolveTicketFile(boardDir, id);
  if (!file) throw new Error(`recordTicketFlow: no ticket file for ${id} under ${boardDir}`);
  let result = { changed: false, flow };
  withTicketLock(file, () => {
    const text = fs.readFileSync(file, 'utf8');
    const { body } = extractTicketBlock(text);
    const parsed = parseTicket(text, { file: path.basename(file), mode: 'auto' });
    if (!parsed || parsed.format !== 'block' || !parsed.record) {
      throw new Error(`recordTicketFlow: ${id} is not a record-format ticket; flow is not applicable`);
    }
    const cur = parsed.record.flow;
    if (cur === 'branch' || cur === 'legacy') {
      if (cur !== flow) throw new FlowConflictError(id, cur, flow);
      result = { changed: false, flow: cur };
      return;
    }
    const record = { ...parsed.record, flow };
    fs.writeFileSync(file, formatTicket(record, body));
    result = { changed: true, flow };
  });
  return result;
}

/** The flow THIS lane would run under (independent of what the ticket already records). */
export function expectedLaneFlow({ policy, provider, isolation, ticket } = {}) {
  return shouldUseBranchMode({ policy, provider, isolation, ticket }) ? 'branch' : 'legacy';
}

/**
 * The dispatch-time decision for a lane on ticket `id`. Pure read (no write).
 * The whole mechanism engages only when branch mode is active for the project.
 *
 * Returns one of:
 *   { engaged:false, flow:'legacy', ... }                 — branch mode off; legacy, nothing recorded
 *   { engaged:true, refused:true, recorded, lane, reason } — this lane's flow ≠ the ticket's recorded flow
 *   { engaged:true, flow, lane, recorded, firstLane }      — proceed; record flow when firstLane
 */
export function flowDecision({ boardDir, id, policy, provider, isolation } = {}) {
  if (!branchModeActive(policy)) {
    return { engaged: false, flow: 'legacy', lane: 'legacy', recorded: null, firstLane: false };
  }
  const lane = expectedLaneFlow({ policy, provider, isolation, ticket: id });
  let recorded = null;
  try { recorded = readTicketFlow(boardDir, id); } catch { recorded = null; }
  if (recorded && recorded !== lane) {
    return {
      engaged: true,
      refused: true,
      recorded,
      lane,
      reason: `ticket ${id} is ${recorded} flow but this ${provider}/${isolation} lane would run ${lane} flow — no silent mixing. To switch, the user abandons or lands the ticket branch first (ticket-branch.mjs abandon --id ${id}, or board-tool update --id ${id} --flow …).`,
    };
  }
  return { engaged: true, flow: lane, lane, recorded, firstLane: !recorded };
}
