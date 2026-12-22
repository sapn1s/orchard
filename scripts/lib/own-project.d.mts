// BUG-272 — type declarations for own-project.mjs (the shared own-project resolver).
export function stationDataDir(env?: NodeJS.ProcessEnv): string;
export function registryFile(env?: NodeJS.ProcessEnv): string;
export function ownProjectNamesForRealTop(realTop: string | null | undefined, env?: NodeJS.ProcessEnv): string[];
export function mainWorktreePathFromPorcelain(out: string | null | undefined): string | null;
export function resolveMainTop(args: { topLevel?: string | null; gitDir?: string | null; commonDir?: string | null; porcelain?: string | null }): string | null;
export function mainWorktreeRealTop(repoPath: string | null | undefined, env?: NodeJS.ProcessEnv): string | null;
export function ownProjectWithRoot(args: { selfTop?: string | null; mainTop?: string | null }, env?: NodeJS.ProcessEnv): { names: string[]; root: string | null };
export function resolveOwnProject(repoPath: string | null | undefined, env?: NodeJS.ProcessEnv): { names: string[]; root: string | null };
export function ownProjectNamesForRepo(repoPath: string | null | undefined, env?: NodeJS.ProcessEnv): string[];
