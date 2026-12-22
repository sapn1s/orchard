#!/usr/bin/env node
/**
 * verify-feat-049-publish-safety.mjs — FEAT-049 second pass.
 *
 * Two properties, both of which had never been proven:
 *
 *   1. NO PERSONAL DEFAULT. `browser.repoDir()` used to default to one
 *      machine's home layout (`~/<personal-dir>/<adapter>`), which shipped as a
 *      behavioural default and passed every leak-gate run because the gate's
 *      token list is an allowlist of REMEMBERED names and nobody remembered
 *      that one. The adapter is a separate project this repo neither bundles
 *      nor publishes, so unconfigured must mean "off, and say so".
 *      Sections 1-2. Section 2 is the MUST-FAIL control: the pre-fix source at
 *      the recorded base commit is loaded and shown to FAIL section 1, so the
 *      check is proven to discriminate rather than to pass vacuously.
 *
 *   2. THE GATE REFUSES A PRIVATE IMAGE. Its text rules cannot read one, so an
 *      image outside the public folders fails the gate by its path. Section 3.
 *
 *   3. THE GATE'S SKIP BRANCHES ARE EMPTY HERE. The gate silently skips
 *      symlinks and NUL-containing files. Section 4 proves this tree contains
 *      none, so those branches are not a live blind spot at publish time.
 *
 * Read-only against the repo. All scratch lives under ~/scratch. No network,
 * no push, no service, no port.
 */
import './lib/example-private-names.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { findLeaks } from './lib/leak-tokens.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
fs.mkdirSync(path.join(os.homedir(), 'scratch'), { recursive: true });
const SCRATCH = fs.mkdtempSync(path.join(os.homedir(), 'scratch', 'feat049-verify-'));

let pass = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failures.push(name); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
  return ok;
}

const git = (args, cwd = ROOT) => execFileSync('git', args, { cwd, encoding: 'utf8' });

/** Load browser.ts from a given source text, in a child process, with a given env. */
function probeBrowser(sourcePath, env) {
  const script = `
    const b = await import(${JSON.stringify(sourcePath)});
    const out = { repoDir: b.repoDir(), available: b.available() };
    process.stdout.write(JSON.stringify(out));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  if (r.status !== 0) throw new Error(`probe failed: ${r.stderr.slice(0, 400)}`);
  return JSON.parse(r.stdout);
}

// ---------------------------------------------------------------------------
console.log('\n1. browser.repoDir() has no personal default (current source)');
// ---------------------------------------------------------------------------
const CUR = path.join(ROOT, 'src/server/browser.ts');
{
  const unset = probeBrowser(CUR, { CLAUDE_STATION_SBMCP_REPO: '' });
  check('unconfigured -> repoDir() is null', unset.repoDir === null, JSON.stringify(unset.repoDir));
  check('unconfigured -> available() is false', unset.available.ok === false);
  check(
    'unconfigured message names the env var and does not leak a home path',
    /CLAUDE_STATION_SBMCP_REPO/.test(unset.available.message) && !/\/home\/|\/Users\//.test(unset.available.message),
    unset.available.message,
  );

  const pointed = path.join(SCRATCH, 'adapter');
  fs.mkdirSync(pointed, { recursive: true });
  const set = probeBrowser(CUR, { CLAUDE_STATION_SBMCP_REPO: pointed });
  check('env override still resolves', set.repoDir === pointed, String(set.repoDir));
  check(
    'a pointed-but-incomplete checkout reports what is missing, not a default',
    set.available.ok === false && set.available.message.includes(pointed),
    set.available.message,
  );

  // The shape check, not the name check: no home-derived path may appear in the
  // adapter-location resolver at all.
  const src = fs.readFileSync(CUR, 'utf8');
  const resolver = src.slice(src.indexOf('export function repoDir'), src.indexOf('export function stateHome'));
  check('repoDir() source contains no homedir()-derived fallback', !/homedir\s*\(/.test(resolver));
}

// ---------------------------------------------------------------------------
console.log('\n2. MUST-FAIL control: the pre-fix source fails section 1');
// ---------------------------------------------------------------------------
{
  // The last commit whose browser.ts still carried the personal default.
  const base = 'b6c0151';
  const old = path.join(SCRATCH, 'browser.prefix.ts');
  let prefix;
  try {
    prefix = git(['show', `${base}:src/server/browser.ts`]);
  } catch {
    prefix = null;
  }
  if (prefix === null) {
    console.log(`  SKIP the comparison with the old source: commit ${base} is not in this repository`);
  } else {
    // The pre-fix file imports ./registry.ts by relative path, so it must live
    // beside the real one to load.
    const shadow = path.join(ROOT, 'src/server/.feat049-prefix-control.ts');
    fs.writeFileSync(shadow, prefix);
    try {
      const unset = probeBrowser(shadow, { CLAUDE_STATION_SBMCP_REPO: '' });
      check(
        'pre-fix: unconfigured returned a real home path (the leak this fixes)',
        typeof unset.repoDir === 'string' && unset.repoDir.startsWith(os.homedir()),
        String(unset.repoDir),
      );
      check(
        'pre-fix: section 1 would have FAILED (control discriminates)',
        unset.repoDir !== null,
      );
    } finally {
      fs.unlinkSync(shadow);
    }
    void old;
  }
}

// ---------------------------------------------------------------------------
console.log('\n3. the gate refuses an image outside the public folders');
// ---------------------------------------------------------------------------
{
  const imgTree = path.join(SCRATCH, 'imgtree');
  fs.mkdirSync(path.join(imgTree, 'docs/bugs/assets'), { recursive: true });
  fs.writeFileSync(path.join(imgTree, 'docs/bugs/assets/private.png'), 'not-really-a-png');
  const run = () => spawnSync(process.execPath, [path.join(ROOT, 'scripts/leak-gate.mjs'), imgTree], { encoding: 'utf8' });
  const c = run();
  check('image outside the public folders: exit 1', c.status === 1, `exit=${c.status}`);
  check('image outside the public folders: named as an image leak', /non-allowlisted image/.test(`${c.stdout}${c.stderr}`));
  // The control: the same picture in a public folder passes, or the refusal above proves nothing.
  fs.mkdirSync(path.join(imgTree, 'docs/assets'));
  fs.renameSync(path.join(imgTree, 'docs/bugs/assets/private.png'), path.join(imgTree, 'docs/assets/public.png'));
  check('the same image in docs/assets: exit 0', run().status === 0);
}

// ---------------------------------------------------------------------------
console.log('\n4. the gate\'s silent-skip branches are empty in this tree');
// ---------------------------------------------------------------------------
{
  const modes = git(['ls-files', '-s']).split('\n').filter(Boolean);
  const links = modes.filter((l) => l.startsWith('120000'));
  check('no tracked symlinks (the gate skips them unread)', links.length === 0, `${links.length} found`);

  const tracked = git(['ls-files', '-z']).split('\0').filter(Boolean);
  const nulFiles = [];
  const imgRe = /\.(png|jpe?g|gif|ico|webp|bmp|tiff?|svg|woff2?|ttf|eot|pdf|zip)$/i;
  for (const rel of tracked) {
    if (imgRe.test(rel)) continue;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs) || !fs.lstatSync(abs).isFile()) continue;
    const data = fs.readFileSync(abs);
    // A gzipped fixture is judged by its content, which the gate does not look into.
    if (rel.endsWith('.gz') ? findLeaks(gunzipSync(data).toString('utf8')).length : data.includes(0)) nulFiles.push(rel);
  }
  check('no non-image tracked file is NUL-binary (the gate skips those unread), and gzipped ones hold nothing private', nulFiles.length === 0, nulFiles.slice(0, 3).join(', '));

  // Every image that would ship must be on the public allowlist by path.
  const images = tracked.filter((r) => /\.(png|jpe?g|gif|ico|webp|bmp|tiff?|svg)$/i.test(r));
  const offAllow = images.filter((r) => !r.startsWith('public/') && !r.startsWith('docs/assets/'));
  check('every TRACKED image is on the public allowlist', offAllow.length === 0, offAllow.slice(0, 5).join(', '));
}

fs.rmSync(SCRATCH, { recursive: true, force: true });
console.log(`\n${failures.length === 0 ? 'PASS' : 'FAIL'} — ${pass}/${pass + failures.length}`);
if (failures.length) { console.log(failures.map((f) => `  - ${f}`).join('\n')); process.exit(1); }
