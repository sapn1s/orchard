#!/usr/bin/env node
/**
 * reach-log-prune.mjs — drop throwaway (fixture-root) repos from the durable cross-repo reach log
 * (`<data>/git-cross-repo-reach.jsonl`, FEAT-190), the source of the git panel's "Other repos agents
 * committed to" list.
 *
 * Why: before 2026-10-16 the reach log recorded every repo an allowed agent write touched, including
 * the Claude CLI's own per-edit diff repos under `/tmp/claude-<uid>/bash-edit-diff/<hash>` — the
 * hash-named entries the user saw. The store now refuses to record, replay or list any repo under a
 * fixture root (scratch / system tmp / confined work; agent-git-policy.mjs isFixturePath), so this is
 * a one-time cleanup of the entries already on disk.
 *
 * SAFE BY CONSTRUCTION: dry run unless --apply. With --apply it first copies the file to
 * `<file>.bak-<timestamp>` (never overwritten), then writes the kept lines to a temp file in the same
 * dir and renames it over the original (atomic). Torn/unparseable lines are KEPT verbatim (this tool
 * only removes what it can positively classify as a fixture repo). The live server appends with
 * appendFileSync per entry (opens by path), so a rename between appends loses nothing; the server's
 * in-memory copy is unaffected (and already hides fixture entries via crossRepoReachFor).
 *
 *   node scripts/reach-log-prune.mjs [--file <path>] [--apply] [--json]
 *   default --file: $CLAUDE_STATION_DATA or ~/.local/share/claude-station, + git-cross-repo-reach.jsonl
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { isFixturePath, defaultFixtureRoots } from './lib/agent-git-policy.mjs';

export function defaultReachFile() {
  const data = process.env.CLAUDE_STATION_DATA || path.join(os.homedir(), '.local', 'share', 'claude-station');
  return path.join(data, 'git-cross-repo-reach.jsonl');
}

/** Pure: split the log text into kept / dropped lines. */
export function classifyReachLog(text, roots = defaultFixtureRoots()) {
  const kept = [], dropped = [];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let rec = null; try { rec = JSON.parse(line); } catch { /* torn: keep verbatim */ }
    const fixture = !!rec && (isFixturePath(rec.targetCommonDir, roots) || isFixturePath(rec.targetToplevel, roots));
    (fixture ? dropped : kept).push(line);
  }
  return { kept, dropped };
}

/** Prune `file`. Returns { file, total, kept, dropped, backup, applied }. */
export function pruneReachLog(file, { apply = false, roots = defaultFixtureRoots(), now = new Date() } = {}) {
  if (!fs.existsSync(file)) return { file, total: 0, kept: 0, dropped: 0, droppedEntries: [], backup: null, applied: false };
  const text = fs.readFileSync(file, 'utf8');
  const { kept, dropped } = classifyReachLog(text, roots);
  const res = { file, total: kept.length + dropped.length, kept: kept.length, dropped: dropped.length, droppedEntries: dropped.map((l) => { try { return JSON.parse(l).targetToplevel ?? JSON.parse(l).targetCommonDir; } catch { return null; } }), backup: null, applied: false };
  if (!apply || dropped.length === 0) return res;
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const backup = `${file}.bak-${stamp}`;
  fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.prune-${process.pid}`);
  fs.writeFileSync(tmp, kept.length ? kept.join('\n') + '\n' : '', { mode: fs.statSync(file).mode & 0o777 });
  fs.renameSync(tmp, file);
  return { ...res, backup, applied: true };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const fi = args.indexOf('--file');
  const file = fi >= 0 ? args[fi + 1] : defaultReachFile();
  const r = pruneReachLog(file, { apply: args.includes('--apply') });
  if (args.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`${r.file}: ${r.total} entries, ${r.dropped} throwaway (fixture-root) ${r.applied ? 'REMOVED' : 'would be removed (dry run; pass --apply)'}, ${r.kept} kept.`);
    if (r.backup) console.log(`backup: ${r.backup}`);
  }
}
