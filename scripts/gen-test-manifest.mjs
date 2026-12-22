#!/usr/bin/env node
/**
 * gen-test-manifest.mjs — regenerate scripts/test-manifest.json (FEAT-033).
 *
 * ONE owner for the fact "which tier does each verify suite need" (ARCH-010).
 * This generator derives a tier for every `verify*` npm script by INSPECTING the
 * target file for the signals below, merges a small hand-maintained OVERRIDES map
 * (for the handful inspection cannot get right), and writes the result to
 * scripts/test-manifest.json. The RUNNER (test-runner.mjs / `npm test`) only READS
 * that JSON — it never re-derives a tier. Re-run this generator when a suite is
 * added, removed, or reclassified, then commit the JSON.
 *
 * Tiers (most-restrictive wins):
 *   host-live      needs the user's live service, real `claude` CLI, network, a
 *                  provider key, systemctl, or a connection to :4317. NEVER run by default.
 *   docker-sandbox creates/sweeps Docker objects; must run in the standing sandbox,
 *                  serialized (the sandbox holds an exclusive lock). Opt-in.
 *   browser        a Playwright `.spec.ts`; needs a browser (reuses system Brave). Opt-in.
 *   scratch-server boots an isolated scratch server (free port + scratch dataDir). Local-safe.
 *   pure           no server, no browser, no docker, no network. CI-portable.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { unknownNames } from './lib/suite-conditions.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUT = path.join(HERE, 'test-manifest.json');
// Run the generation/write only when executed directly; when IMPORTED (the metrics suite imports
// classify/discoverSuites/discoveredTierFor) the exported functions load with NO side effects.
const IS_MAIN = import.meta.url === pathToFileURL(process.argv[1] || '').href;

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

/** Hand overrides where static inspection is wrong. tier or 'broken'. */
const OVERRIDES = {
  // aggregate runner of all browser specs — would double-run; not a single suite.
  'qa:sweep': { skip: true, why: 'aggregate playwright runner, not one suite' },
  'verify-fix-loop': { skip: true, why: 'a command that runs verifications, not a suite' },
  // the clean-room independent-verify harness: expensive, exports the tree + boots. host-only.
  'verify:clean-room': { tier: 'host-live', why: 'independent-verify clean room; expensive, host' },
  // These read a REAL artifact that only exists in the user's live store / on the live
  // server — a static signal cannot see it, so they were mis-tiered as runnable locally and
  // FAIL their own precondition anywhere else (FEAT-033 health run, 2026-10-10). They are
  // genuinely host-live, not default-runnable:
  //   verify:live        — needs a specific multi-hundred-MB session jsonl in ~/.claude.
  //   verify:feat-154-open — needs the exact real session it was built from.
  //   verify:mcp-ready   — drives ClaudeRuntime in-process; the store-isolation guard
  //                        refuses any non-production station server, so it only runs live.
  'verify:live': { tier: 'host-live', why: 'needs a real multi-hundred-MB session in ~/.claude' },
  'verify:feat-154-open': { tier: 'host-live', why: 'needs the real session it was built from' },
  'verify:mcp-ready': { tier: 'host-live', why: 'in-process runtime; store-isolation guard refuses any non-production server' },
  // 2026-10-13 defaults lane: the full runs drive a real CLI; their :unit / :wire variants are pure.
  'verify:codex-instructions': { tier: 'host-live', why: 'drives the real codex app-server with the user\'s sign-in' },
  'verify:late-answers': { tier: 'host-live', why: 'drives the real claude CLI (haiku) through a scratch server' },
  'verify:codex-instructions:wire': { tier: 'pure', why: 'in-process app-server stand-in; no server/network' },
  'verify:late-answers:unit': { tier: 'pure', why: 'ledger arithmetic only' },
};

/**
 * Per-suite timeout (seconds) where a suite is legitimately longer than the global
 * default and was TIMING OUT only for that reason (FEAT-033 health run, 2026-10-10).
 * The runner treats the global --timeout as a floor; this only RAISES the budget.
 * Reserved for suites with EVIDENCE they complete when given the time (continuous
 * progress output right up to the kill), never to paper over a hang.
 */
const TIMEOUTS = {
  // boot-probe sweep: spawns ~30+ fresh child processes, each a 5 s --version probe, serially.
  'verify:bug-247': 600,
  // deadline-guard suite: a large ledger + many independent-verify break cases, serial.
  'verify:bug-239-bound-hangs': 600,
  // grades the whole real ticket corpus for the duplicate-state guard.
  'verify:bug-123': 600,
  // 400,000 reads against a writer that waits for the disk after every write.
  'verify:auto:bug-254-r7': 900,
};

/**
 * FEAT-191 Phase 5 — SAFETY overrides for DISCOVERED files whose regex inference under-classifies
 * (the audit flagged these as not provably pure). They are written into the committed disposition
 * snapshot at a SAFE non-default tier, so they are excluded from the default plan. Most-restrictive
 * still wins if a real signal is stronger.
 */
const SAFETY_OVERRIDES = {
  // header says it exercises a RUNNING container, but no docker-sandbox signal fires — exclude from
  // the default plan rather than let it run destructively as 'pure' (audit flagged "confirm").
  'verify:auto:feat-151-container': { tier: 'host-live', why: 'exercises a running container; no static docker signal — excluded from default plan for safety' },
};

/** Extract the script file referenced by an npm command, and whether it is a playwright spec. */
function parse(cmd) {
  const playwright = /\bplaywright test\b/.test(cmd);
  // find a scripts/… path token
  const m = cmd.match(/\b(scripts\/[\w./-]+\.(?:mjs|mts|ts|js))\b/);
  return { playwright, file: m ? m[1] : null };
}

const SIG = {
  hostLive: [
    /spawn(?:Sync)?\(\s*['"]claude['"]/,
    /execFileSync\(\s*['"]claude['"]/,
    /ANTHROPIC_API_KEY|OPENAI_API_KEY/,
    /api\.(?:anthropic|openai)\.com/,
    /\bsystemctl\b/,
    /(?:localhost|127\.0\.0\.1):4317|ws:\/\/[^'"`]*:4317/,
  ],
  docker: [/docker-sandbox\.mjs|assertIsolatedDocker|owned-docker\.mjs|useHostDocker\b/],
  // A real browser launch: a debugging-port / DevTools handshake, system-Brave reuse
  // via executablePath, or the bundled chromium under ms-playwright.
  browser: [/--remote-debugging-port|remoteDebuggingPort|DevToolsActivePort|ms-playwright|executablePath/],
  // Boots an isolated scratch server: spawns the server entrypoint or uses station-boot.
  scratchServer: [
    /station-boot/,
    /isolatedServerEnv|bootStationServer|startScratchServer/,
    /src\/server\/index\.(?:ts|mjs)/,
  ],
  // Spawns a git WRITE (init/add/commit/checkout …). Legal in a scratch/fixture repo,
  // but a git-write-restricted dispatched lane (FEAT-135 backstop) blocks it, so these
  // cannot pass there — surfaced as needsGit so the runner can note it rather than
  // mis-report a lane artifact as a product regression.
  gitWrite: [/spawn(?:Sync)?\(\s*['"]git['"]/, /execFileSync\(\s*['"]git['"]/, /\bgit (?:init|add|commit|checkout|reset|branch|tag)\b/],
};
const any = (re, s) => re.some((r) => r.test(s));

export function classify(name, cmd, root = ROOT) {
  const ov = OVERRIDES[name];
  if (ov?.skip) return null;
  const { playwright, file } = parse(cmd);
  const abs = file ? path.join(root, file) : null;
  const src = abs && fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
  const needsGit = src ? any(SIG.gitWrite, src) : false;
  const tag = (tier, why) => ({ tier, file, why, ...(needsGit ? { needsGit: true } : {}) });
  if (ov?.tier) return tag(ov.tier, ov.why);
  if (playwright) return tag('browser', 'playwright spec');
  if (!file) return { tier: 'pure', file: null, why: 'no script file in command' };
  if (!fs.existsSync(abs)) return { tier: 'broken', file, why: 'target file missing' };
  if (any(SIG.hostLive, src)) return tag('host-live', 'live service / CLI / network / systemctl / :4317');
  if (any(SIG.docker, src)) return tag('docker-sandbox', 'creates/sweeps Docker objects');
  if (any(SIG.browser, src)) return tag('browser', 'launches a real browser (CDP/Brave/chromium)');
  if (any(SIG.scratchServer, src)) return tag('scratch-server', 'boots an isolated scratch server');
  return tag('pure', 'no server/browser/docker/network signal');
}

/* ─────────────────────────── FEAT-191 Phase 5 — SAFE, DETERMINISTIC glob discovery ───────────────────────────
 *
 * Phase 2's glob discovery pulled 189 previously-unregistered verify-* files into the plan, each
 * tiered by REGEX INFERENCE — a mis-inferred destructive/live suite could silently run in the default
 * (pure/scratch-server) plan. Phase 5 makes discovery deterministic without dropping any registered
 * suite:
 *   · a committed DISPOSITION file (scripts/discovered-test-disposition.json) PINS each known
 *     discovered file's reviewed tier. The pin is combined with inference by MOST-RESTRICTIVE, so a
 *     pin can only EXCLUDE further — a file with a real docker/host-live signal can never be demoted
 *     to pure by a wrong pin;
 *   · an UNPINNED discovered file that would infer to a default-eligible tier (pure/scratch-server)
 *     is QUARANTINED to the `discovered` tier, which the default plan does NOT run — so a brand-new
 *     verify-* file can never silently join the gate until a human pins it.
 * Non-default inferred tiers (browser/docker-sandbox/host-live) are already excluded from the default
 * plan, so they are kept as inferred whether pinned or not.
 */
const TIER_RANK = { pure: 0, 'scratch-server': 1, discovered: 2, browser: 3, 'docker-sandbox': 4, 'host-live': 5, broken: 6 };
export function mostRestrictive(a, b) {
  const ra = TIER_RANK[a] ?? 0; const rb = TIER_RANK[b] ?? 0;
  return ra >= rb ? a : b;
}
/** The reviewed tier for a discovered suite given its inferred tier and an optional pin. */
export function discoveredTierFor({ inferredTier, pinnedTier }) {
  if (pinnedTier) return mostRestrictive(inferredTier, pinnedTier);
  if (inferredTier === 'pure' || inferredTier === 'scratch-server') return 'discovered';
  return inferredTier; // browser / docker-sandbox / host-live / broken — already non-default, keep
}
export function loadDisposition(file = path.join(HERE, 'discovered-test-disposition.json')) {
  try { const o = JSON.parse(fs.readFileSync(file, 'utf8')); return (o && typeof o.suites === 'object' && o.suites) || {}; } catch { return {}; }
}
export function syntheticKeyFor(ent) { return `verify:auto:${ent.replace(/^verify-/, '').replace(/\.(mjs|mts)$/, '')}`; }

/**
 * Discover unregistered verify-* files under `scriptsDir`, classify + pin + quarantine each. Pure of
 * the module globals except `classify` (which reads file bodies under `root`). Returns the suites map.
 */
export function discoverSuites({ scriptsDir, root = ROOT, referenced = new Set(), existingNames = new Set(), disposition = loadDisposition() }) {
  const out = {};
  for (const ent of fs.readdirSync(scriptsDir).sort()) {
    if (!/^verify-.*\.(mjs|mts)$/.test(ent)) continue;
    const rel = `scripts/${ent}`;
    if (referenced.has(rel)) continue; // already covered by an npm script — leave it as-is
    const synthetic = syntheticKeyFor(ent);
    if (existingNames.has(synthetic)) continue;
    const c = classify(synthetic, `node ${rel}`, root);
    if (!c) continue;
    c.discovered = true;
    const inferred = c.tier;
    const pin = disposition[synthetic] || disposition[ent] || null;
    const tier = discoveredTierFor({ inferredTier: inferred, pinnedTier: pin && pin.tier });
    if (tier !== inferred) {
      c.tier = tier;
      c.why = tier === 'discovered'
        ? `unpinned discovered (${inferred} by inference) — quarantined from the default plan; add to scripts/discovered-test-disposition.json to promote`
        : `${c.why}; pinned ${pin.tier}${pin && pin.why ? ` (${pin.why})` : ''}`;
    } else if (pin) {
      c.why = `${c.why}; reviewed/pinned ${pin.tier}`;
    }
    out[synthetic] = c;
  }
  return out;
}

if (IS_MAIN) {
const suites = {};
for (const [name, cmd] of Object.entries(pkg.scripts)) {
  if (!/^verify([:-]|$)/.test(name)) continue;
  const c = classify(name, cmd);
  if (!c) continue;
  suites[name] = c;
}

const referenced = new Set(Object.values(suites).map((s) => s.file).filter(Boolean));
const scriptsDir = path.join(ROOT, 'scripts');

// `--emit-disposition` — write the current inference of the 189 discovered files as the committed
// disposition snapshot (the reviewed baseline). Run once when the discovered set changes; commit it.
if (process.argv.includes('--emit-disposition')) {
  const snap = {};
  const existing = new Set(Object.keys(suites));
  for (const ent of fs.readdirSync(scriptsDir).sort()) {
    if (!/^verify-.*\.(mjs|mts)$/.test(ent)) continue;
    const rel = `scripts/${ent}`;
    if (referenced.has(rel)) continue;
    const synthetic = syntheticKeyFor(ent);
    if (existing.has(synthetic)) continue;
    const c = classify(synthetic, `node ${rel}`);
    if (!c) continue;
    snap[synthetic] = { tier: SAFETY_OVERRIDES[synthetic]?.tier || c.tier, why: SAFETY_OVERRIDES[synthetic]?.why || c.why };
  }
  const outFile = path.join(HERE, 'discovered-test-disposition.json');
  fs.writeFileSync(outFile, JSON.stringify({
    _comment: 'FEAT-191 Phase 5 — committed, reviewed tier for each glob-discovered verify-* file. The generator PINS these (most-restrictive wins); an unpinned discovered file is quarantined to the `discovered` tier (never in the default plan). Regenerate with `node scripts/gen-test-manifest.mjs --emit-disposition` when the discovered set changes, review, and commit.',
    generatedAt: new Date().toISOString().slice(0, 10),
    suites: Object.fromEntries(Object.keys(snap).sort().map((k) => [k, snap[k]])),
  }, null, 2) + '\n');
  console.log(`wrote ${Object.keys(snap).length} discovered-file dispositions → ${outFile}`);
  process.exit(0);
}

Object.assign(suites, discoverSuites({ scriptsDir, root: ROOT, referenced, existingNames: new Set(Object.keys(suites)) }));
for (const [name, sec] of Object.entries(TIMEOUTS)) if (suites[name]) suites[name].timeoutSec = sec;

const unknown = unknownNames(Object.keys(suites));
if (unknown.length) {
  console.error(`scripts/lib/suite-conditions.mjs names suites that do not exist: ${unknown.join(', ')}`);
  process.exit(1);
}

const manifest = {
  _comment: 'GENERATED by scripts/gen-test-manifest.mjs — do not hand-edit tiers; edit OVERRIDES there and regenerate. The runner (npm test) reads this; it never re-derives.',
  generatedAt: new Date().toISOString().slice(0, 10),
  tiers: {
    pure: 'no server/browser/docker/network — CI portable',
    'scratch-server': 'boots an isolated scratch server (free port + scratch dataDir)',
    browser: 'Playwright spec; needs a browser (system Brave)',
    'docker-sandbox': 'creates/sweeps Docker objects; serialized in the standing sandbox',
    'host-live': 'needs live service / real CLI / network / provider key — never run by default',
    discovered: 'FEAT-191 — an unpinned glob-discovered verify-* file (pure/scratch-server by inference but not yet reviewed in discovered-test-disposition.json); quarantined from the default plan, opt-in via --tier discovered',
    broken: 'target file missing',
  },
  suites,
};

const counts = {};
for (const s of Object.values(suites)) counts[s.tier] = (counts[s.tier] || 0) + 1;

if (process.argv.includes('--check')) {
  const existing = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  const next = JSON.stringify(manifest, null, 2) + '\n';
  // compare ignoring generatedAt
  const strip = (s) => s.replace(/"generatedAt":\s*"[^"]*"/, '');
  if (strip(existing) !== strip(next)) {
    console.error('test-manifest.json is STALE — run `node scripts/gen-test-manifest.mjs`');
    process.exit(1);
  }
  console.log('test-manifest.json is up to date');
  process.exit(0);
}

fs.writeFileSync(OUT, JSON.stringify(manifest, null, 2) + '\n');
console.log(`Wrote ${OUT}: ${Object.keys(suites).length} suites`);
for (const [t, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  ${t.padEnd(16)} ${n}`);
} // end IS_MAIN
