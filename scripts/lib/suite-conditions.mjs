/**
 * Which suites cannot pass everywhere, and why.
 *
 *   NEEDS           a suite that reads something only a working Orchard machine has. The
 *                   runner probes for it and reports the suite as SKIPPED, with the reason,
 *                   when it is missing. Where it is present the suite runs as usual.
 *   KNOWN_FAILURES  a suite that runs anywhere and fails today, with what is wrong. The
 *                   runner still runs it and reports it on its own line, so it is neither
 *                   hidden nor counted as a pass, and says so when it starts to pass.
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
    why: "reads Orchard's own tickets, which are not part of this repository",
    present: () => has(path.join(ROOT, 'docs', 'bugs', 'INDEX.md')),
    suites: [
      'verify:arch-watch', 'verify:auto:arch-006-boundary-normalise', 'verify:auto:bug-257-answer-note-travels',
      'verify:auto:bug-259-decide-gate-own', 'verify:auto:bug-263-withdraw', 'verify:auto:feat-106-board-path',
      'verify:auto:feat-106-readers', 'verify:auto:feat-110-authoring-guard', 'verify:auto:feat-166-board-tool-decide',
      'verify:auto:feat-166-typed-answer', 'verify:auto:leak-write-guard', 'verify:board-answered-decision',
      'verify:board-rank', 'verify:board-tool', 'verify:bug-040-boot-isolation', 'verify:bug-119', 'verify:bug-123',
      'verify:bug-125', 'verify:bug-128', 'verify:bug-225', 'verify:cost-collect', 'verify:decision-shape',
      'verify:diff-size', 'verify:feat-088', 'verify:feat-090', 'verify:feat-094', 'verify:feat-097', 'verify:feat-149',
      'verify:feat-150', 'verify:feat-181', 'verify:feat-208', 'verify:feat-215', 'verify:independent-verification',
      'verify:migrate-tickets', 'verify:mixed-state-verify', 'verify:provenance', 'verify:reachability',
      'verify:ticket-schema', 'verify:ticket-writing', 'verify:triage', 'verify:unmappable-status',
    ],
  },
  'ticket-history': {
    why: 'compares tickets with their text at an old commit that is not in this repository',
    present: () => ok('git', 'cat-file', '-e', 'f109aa8^{commit}'),
    suites: ['verify:bug-127'],
  },
  'session-store': {
    why: 'reads real Claude Code sessions recorded on this machine (~/.claude/projects)',
    present: () => hasEntries(path.join(HOME, '.claude', 'projects')),
    suites: [
      'verify:auto:bug-106-crossproject-strip', 'verify:auto:bug-175', 'verify:auto:bug-193-list-fold',
      'verify:auto:bug-194-palette-project-select', 'verify:auto:feat-070-seat-ranking',
      'verify:auto:feat-070-user-brief-window', 'verify:auto:feat-189', 'verify:auto:session-recency',
      'verify:auto:session-reorder-usermsg', 'verify:bug-079-session-switch-state', 'verify:bug-083-project-switch-state',
      'verify:bug-085-sidebar-cap', 'verify:bug-086-pin-style', 'verify:bug-087-stale-transcript', 'verify:bug-138',
      'verify:bug-138-ui', 'verify:cost-collect', 'verify:feat-070-sidebar', 'verify:feat-071-project-dir',
      'verify:feat-073-new-session-row', 'verify:feat-074-add-project-surface', 'verify:feat-176-accounting',
      'verify:resume-refusal', 'verify:round-ceiling', 'verify:session-provenance-fold',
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
    suites: ['verify:feat-062-loop'],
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

export const KNOWN_FAILURES = {
  'verify:auto:bug-099-attach-wa-coherent': 'expects two working-agreement templates; a new project now gets one (v4)',
  'verify:bug-144': 'expects two working-agreement templates; a new project now gets one (v4)',
  'verify:auto:bug-146-conventions-inject': 'docs/CONVENTIONS.md is about 1,000 characters over the limit for what a session is given, so its end is cut off',
  'verify:auto:bug-186-diff-strip': 'expects a repository that commits a reserved run-recorder path to be refused; it is accepted',
  'verify:auto:bug-227-self-target-refusal': 'its reconstruction of the old onboard no longer changes the settings file it checks',
  'verify:auto:bug-236-code-value-precision': 'expects a credential-shaped word on a code line to be reported; the check now recognises code',
  'verify:auto:bug-242-restart-secret-rebake': 'expects a refusal after a restart to name the stale secret; it gives another reason',
  'verify:auto:feat-096-codex-bypass': 'expects the last commit not to have the warning it tests, which it has had for a while',
  'verify:auto:feat-106-cleanup-safety': 'one file read in onboard.mjs does not go through the guarded reader',
  'verify:auto:feat-166-answer-binding': 'compares with a saved copy of an old source file that was never committed',
  'verify:auto:gitview-async-token': 'two awaits in git-view.js are not covered by the stale-response rule it checks',
  'verify:bug-080-mirror-images': 'the copy that publish-public-mirror.sh builds fails the leak check on two licence contacts, because that mode does not read .leakgate-allow',
  'verify:bug-092-sandbox-recorder': 'expects the run recorder to keep its files inside the workspace; they moved to the temporary folder',
  'verify:bug-118': 'expects a session to get PATH unchanged; the git guard is now put in front of it',
  'verify:feat-083-adversarial': 'expects a digest block to count only as the first thing in a reply; a short lead-in is now allowed',
  'verify:feat-085-adversarial': 'expects a digest block to count only as the first thing in a reply; a short lead-in is now allowed',
  'verify:feat-085-independent': 'its made-up transcripts are no longer graded by the reply-format check, so nothing is refused',
  'verify:feat-152': 'expects a file write to be refused when the lock check throws; it is allowed',
  'verify:orchestrator-profile-registry': 'expects the orchestrator profile to be off for a new project; it is now on',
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

/** Names listed here that the manifest does not know. */
export function unknownNames(manifestNames) {
  const known = new Set(manifestNames);
  return [...new Set([...Object.values(NEEDS).flatMap((n) => n.suites), ...Object.keys(KNOWN_FAILURES), ...ALONE])].filter((n) => !known.has(n));
}
