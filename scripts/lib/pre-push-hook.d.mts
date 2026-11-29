/** ARCH-023 — types for scripts/lib/pre-push-hook.mjs (the pre-push leak-gate hook). */
export const PRE_PUSH_MARKER: string;
export const ORCHARD_LEAK_GATE: string;
export const TRACKED_HOOK: string;
export interface PrePushHookCheck { ok: boolean; path: string | null; reason: string | null; gate?: string }
export function prePushHookText(gate?: string | null): string;
export function prePushHookPath(repo: string): string;
export function checkPrePushHook(repo: string | null | undefined): PrePushHookCheck;
export function installPrePushHook(repo: string): { ok: boolean; path: string; changed: boolean; reason: string | null };
