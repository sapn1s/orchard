// Type declarations for scripts/lib/hooks-path-guard.mjs (FEAT-191 IV r1 finding 1).
export function hooksPathOverrideOffender(opts?: { argv?: string[]; env?: Record<string, string | undefined> }): string | null;
export function hooksPathRefusalText(offender: string, ticket?: string | null): string;
export function branchModeHooksPathRefusal(cmd: string, opts?: { ticket?: string | null; env?: Record<string, string | undefined> }): string | null;
