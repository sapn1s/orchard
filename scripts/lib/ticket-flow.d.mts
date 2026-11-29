// Type declarations for ticket-flow.mjs (FEAT-191 phase 4). The server (TS)
// imports these to decide/record a ticket's git flow at dispatch.

export type TicketFlow = 'branch' | 'legacy';

export class FlowConflictError extends Error {
  code: 'flow-conflict';
  current: TicketFlow;
  wanted: TicketFlow;
  constructor(id: string, current: TicketFlow, wanted: TicketFlow);
}

export function resolveTicketFile(boardDir: string, id: string): string | null;

export function readTicketFlow(boardDir: string, id: string): TicketFlow | null;

export function recordTicketFlow(
  boardDir: string,
  id: string,
  flow: TicketFlow,
): { changed: boolean; flow: TicketFlow };

export function expectedLaneFlow(input: {
  policy?: unknown;
  provider?: string;
  isolation?: string;
  ticket?: string | null;
}): TicketFlow;

export type FlowDecision =
  | { engaged: false; flow: 'legacy'; lane: 'legacy'; recorded: null; firstLane: false }
  | { engaged: true; refused: true; recorded: TicketFlow; lane: TicketFlow; reason: string }
  | { engaged: true; flow: TicketFlow; lane: TicketFlow; recorded: TicketFlow | null; firstLane: boolean };

export function flowDecision(input: {
  boardDir: string;
  id: string;
  policy?: unknown;
  provider?: string;
  isolation?: string;
}): FlowDecision;
