// FEAT-211 — signatures only for public/lib/injected-text.js, so the node server
// (src/server/search.ts) can import the one shared classifier under strict tsc.
// The LOGIC lives solely in the .js; this file declares no behaviour (ARCH-010:
// not a second owner of the fact).

export const HARNESS_SENTINELS: string[];
export const BRIEFING_TERMINATOR: string;
export const LEGACY_BRIEF_TAIL: string;
export const BOARD_SNAPSHOT_HEAD: string;
export const BOARD_SNAPSHOT_SEP: string;
export const USER_MESSAGE_BOUNDARY: string;
export const HANDOFF_SEED_HEADS: string[];
export const MACHINERY_PREFIXES: string[];
export const CMD_WRAPPER: RegExp;
export const INTERRUPT_MARKER_RX: RegExp;
export const QUEUED_META_RX: RegExp;
export const OUTBOX_REF: RegExp;
export const OUTBOX_VERB_RX: RegExp;

export function legacyBriefingSplit(t: string): { prefix: string; body: string } | null;
export function harnessPrefixSplit(text: string): { injected: string; body: string } | null;
export function isBoardSnapshot(text: string): boolean;
export function boardSnapshotSplit(text: string): { head: string; body: string } | null;
export function queuedFramingSplit(text: string): { caption: string; body: string } | null;
export function stripOutboxCaptionLines(text: string): string;
export function humanTypedText(raw: string): string | null;
