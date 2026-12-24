/**
 * Which suites cannot pass everywhere, and why.
 *
 *   NEEDS           a suite that reads something only a working Orchard machine has. The
 *                   runner probes for it and reports the suite as SKIPPED, with the reason,
 *                   when it is missing. Where it is present the suite runs as usual.
 *   SAMPLES         a suite that needs a used machine but not a particular one. Where there is no
 *                   real data it runs on made-up data (sample-data.mjs), and the summary says so.
 *   ALONE           a suite that measures how long something takes. It runs after the others,
 *                   with nothing beside it.
 *
 * Every name must exist in test-manifest.json; `npm run test:manifest:check` fails on one
 * that does not.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findNeighborProject } from './neighbor-project.mjs';
import { whatIsMissing } from '../safe-copy/prepare.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOME = os.homedir();
const STATE = process.env.XDG_STATE_HOME || path.join(HOME, '.local', 'state');
const DATA = process.env.CLAUDE_STATION_DATA || path.join(HOME, '.local', 'share', 'claude-station');
const ok = (cmd, ...args) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'ignore', timeout: 10_000 }).status === 0;
const has = (p) => fs.existsSync(p);
const hasEntries = (p) => { try { return fs.readdirSync(p).length > 0; } catch { return false; } };

function twoFileSystems() {
  const dir = fs.mkdtempSync(path.join(HOME, '.reflink-probe-'));
  try {
    fs.writeFileSync(path.join(dir, 'a'), 'x');
    return ok('cp', '--reflink=always', path.join(dir, 'a'), path.join(dir, 'b')) && fs.statSync(dir).dev !== fs.statSync(os.tmpdir()).dev;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

export const NEEDS = {
  'ticket-log': {
    why: "checks Orchard's own tickets, or a particular one of them; they are not part of this repository",
    present: () => has(path.join(ROOT, 'docs', 'bugs', 'INDEX.md')),
    suites: [
      'verify:arch-watch', 'verify:auto:bug-257-answer-note-travels', 'verify:auto:bug-259-decide-gate-own',
      'verify:auto:bug-263-withdraw', 'verify:auto:feat-166-board-tool-decide',
      'verify:board-answered-decision', 'verify:board-tool', 'verify:bug-040-boot-isolation', 'verify:bug-119',
      'verify:bug-123', 'verify:bug-125', 'verify:bug-128', 'verify:bug-225', 'verify:cost-collect',
      'verify:feat-088', 'verify:feat-090', 'verify:feat-094', 'verify:feat-097', 'verify:feat-181',
      'verify:independent-verification', 'verify:migrate-tickets', 'verify:provenance', 'verify:reachability',
      'verify:ticket-schema', 'verify:ticket-writing', 'verify:unmappable-status',
    ],
  },
  'ticket-history': {
    why: 'compares tickets with their text at an old commit that is not in this repository',
    present: () => ok('git', 'cat-file', '-e', 'f109aa8^{commit}'),
    suites: ['verify:bug-127'],
  },
  'old-sources': {
    why: 'compares with two old versions of src/server/board.ts that are not in this repository',
    present: () => Boolean(process.env.FEAT166_PINS) || has(path.join(STATE, 'claude-station', 'scratch', 'feat166-r3', 'pins')),
    suites: ['verify:auto:feat-166-typed-answer'],
  },
  'session-store': {
    why: 'measures real Claude Code sessions recorded on this machine (~/.claude/projects)',
    present: () => hasEntries(path.join(HOME, '.claude', 'projects')),
    suites: [
      'verify:auto:bug-175', 'verify:auto:feat-189', 'verify:bug-138', 'verify:bug-138-ui', 'verify:cost-collect',
      'verify:feat-176-accounting', 'verify:round-ceiling',
    ],
  },
  'station-data': {
    why: 'reads the data folder of an installed Orchard',
    present: () => has(path.join(DATA, 'registry.json')),
    suites: ['verify:feat-077', 'verify:feat-145-usage'],
  },
  'provider-sign-in': {
    why: 'reads live usage from a signed-in Claude or Codex account',
    present: () => has(path.join(HOME, '.claude', '.credentials.json')) || has(path.join(HOME, '.codex', 'auth.json')),
    suites: ['verify:feat-119'],
  },
  'docker-sandbox': {
    why: "starts a session or a container, which needs Orchard's Docker sandbox (npm run sandbox:docker -- up)",
    present: () => has(path.join(STATE, 'claude-station', 'docker-sandbox', 'run', 'docker.sock')),
    suites: [
      'verify:auto:arch-003-open-tool-calls', 'verify:auto:arch-003-owner-lifetime', 'verify:auto:arch-003-per-row-owner-sweep',
      'verify:auto:arch-017-drain', 'verify:auto:arch-021-confined-userns', 'verify:auto:bug-090-needs-fork',
      'verify:auto:bug-096-bg-child-lane-no-fabricated-death', 'verify:auto:bug-215-r2-container-fork-codex-misclassify',
      'verify:auto:feat-102-dispatch-broker', 'verify:bug-074-ghost-drain', 'verify:bug-077-interrupt-latch',
      'verify:bug-240-confined', 'verify:bug-255', 'verify:close-busy-detach', 'verify:detach', 'verify:feat-154-await',
      'verify:feat-154-bg-shells', 'verify:feat-154-real-stop', 'verify:lane-ledger', 'verify:liveness-conformance',
      'verify:reattach-approval',
      'verify:auto:bug-157-woken-turn-and-revival', 'verify:bug-044-restart-background', 'verify:feat-160-survivor-drain',
      'verify:hosts-cleanup',
    ],
  },
  'systemd-user': {
    why: 'needs `systemd-run --user`, which starts processes that outlive the server',
    present: () => ok('systemd-run', '--user', '--scope', '--quiet', 'true'),
    suites: ['verify:auto:bug-157-woken-turn-and-revival', 'verify:bug-044-restart-background', 'verify:feat-160-survivor-drain', 'verify:hosts-cleanup'],
  },
  'agent-session': {
    why: 'checks that a command run by an Orchard agent is recognised as one, so it must be run by one',
    present: () => Boolean(process.env.ORCHARD_SESSION),
    suites: ['verify:feat-191-land'],
  },
  'claude-cli': {
    why: 'runs the real `claude` command, signed in',
    present: () => ok('claude', '--version'),
    suites: ['verify:feat-062-loop', 'verify:triage'],
  },
  'codex-cli': {
    why: 'runs the real `codex` command, signed in',
    present: () => ok('codex', '--version'),
    suites: ['verify:auto:feat-135-codex-active-e2e'],
  },
  browser: {
    why: 'drives the Brave browser',
    present: () => ok('sh', '-c', 'command -v brave'),
    suites: ['verify:feat-075-screenshots'],
  },
  'safe-copy': {
    why: 'starts safe copies: needs bubblewrap 0.11 or newer that ordinary users may run, and Brave, Chromium or Chrome',
    present: () => !whatIsMissing({ orchard: true }),
    suites: ['verify:feat-274'],
  },
  'browser-adapter': {
    why: 'drives the optional browser adapter (CLAUDE_STATION_SBMCP_REPO)',
    present: () => has(process.env.CLAUDE_STATION_SBMCP_REPO || ''),
    suites: ['verify:browser-close', 'verify:tool-toggle'],
  },
  'second-file-system': {
    why: 'compares copies within and across file systems: needs one with cheap copies (btrfs, xfs) at home, and another at /tmp',
    present: twoFileSystems,
    suites: ['verify:scratch-root', 'verify:snapshots'],
  },
  'methodology-repo': {
    why: 'reads the separate repository the shared prompts are written in',
    present: () => has(process.env.METHODOLOGY_DIR || path.join(HOME, 'projects', 'methodology')),
    suites: ['verify:feat-205-wait-cap', 'verify:wa-selfmaintain'],
  },
};

function neighborProject() {
  try { return Boolean(findNeighborProject({ excludePath: ROOT })); } catch { return false; }
}

/** `as` is what the suite is given instead: a home folder, or a checkout to run in. */
export const SAMPLES = {
  sessions: {
    as: 'home',
    what: 'made-up Claude Code sessions, as this machine has none',
    present: neighborProject,
    suites: [
      'verify:auto:bug-106-crossproject-strip', 'verify:auto:bug-193-list-fold',
      'verify:auto:bug-194-palette-project-select', 'verify:auto:feat-070-seat-ranking',
      'verify:auto:feat-070-user-brief-window', 'verify:auto:session-recency', 'verify:auto:session-reorder-usermsg',
      'verify:bug-079-session-switch-state', 'verify:bug-083-project-switch-state', 'verify:bug-085-sidebar-cap',
      'verify:bug-086-pin-style', 'verify:bug-087-stale-transcript', 'verify:feat-070-sidebar',
      'verify:feat-071-project-dir', 'verify:feat-073-new-session-row', 'verify:feat-074-add-project-surface',
      'verify:resume-refusal', 'verify:session-provenance-fold',
    ],
  },
  board: {
    as: 'checkout',
    what: 'a made-up ticket board (scripts/fixtures/sample-board), as this checkout has none',
    present: () => has(path.join(ROOT, 'docs', 'bugs', 'INDEX.md')),
    suites: [
      'verify:auto:arch-006-boundary-normalise', 'verify:auto:feat-106-board-path', 'verify:auto:feat-106-readers',
      'verify:auto:feat-110-authoring-guard', 'verify:auto:leak-write-guard', 'verify:board-rank',
      'verify:decision-shape', 'verify:feat-149', 'verify:feat-150', 'verify:feat-208', 'verify:feat-215',
      'verify:mixed-state-verify',
    ],
  },
};

export const ALONE = new Set(['verify:bug-297', 'verify:bug-297-liveness']);

/** Suite name → the reasons it cannot run here. Each probe runs once. */
export function missingNeeds() {
  const out = new Map();
  for (const need of Object.values(NEEDS)) {
    if (!need.suites.length || need.present()) continue;
    for (const s of need.suites) out.set(s, [...(out.get(s) ?? []), need.why]);
  }
  return out;
}

/** Suite name → its entry in SAMPLES, for those that have to run on made-up data here. */
export function sampleNeeds() {
  return new Map(Object.values(SAMPLES).filter((x) => !x.present()).flatMap((x) => x.suites.map((s) => [s, x])));
}

/** Names listed here that the manifest does not know. */
export function unknownNames(manifestNames) {
  const known = new Set(manifestNames);
  return [...new Set([...[...Object.values(NEEDS), ...Object.values(SAMPLES)].flatMap((n) => n.suites), ...ALONE])].filter((n) => !known.has(n));
}
