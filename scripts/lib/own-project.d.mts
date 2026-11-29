// BUG-272 — type declarations for own-project.mjs (the shared own-project resolver).
export function stationDataDir(env?: NodeJS.ProcessEnv): string;
export function registryFile(env?: NodeJS.ProcessEnv): string;
export function ownProjectNamesForRealTop(realTop: string | null | undefined, env?: NodeJS.ProcessEnv): string[];
export function ownProjectNamesForRepo(repoPath: string | null | undefined, env?: NodeJS.ProcessEnv): string[];
