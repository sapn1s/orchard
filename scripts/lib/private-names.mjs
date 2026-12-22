/**
 * private-names.mjs — loads the names that must never be published.
 *
 * The leak gate looks for two kinds of thing: general patterns (API keys, private
 * keys, personal email addresses), which are public and live in leak-tokens.mjs,
 * and the maintainer's own private names, which are not. Those names are read from
 * a file on the maintainer's machine and never appear in this repository:
 *
 *   ~/.config/orchard/private-names.json
 *   { "version": 1,
 *     "names": [ { "kind": "project", "label": "project A", "pattern": "acme-billing", "flags": "i" } ],
 *     "sources": { "projects": "~/.local/share/claude-station/registry.json",
 *                  "accounts": "~/.local/share/claude-station/claude-accounts.json" },
 *     "exceptions": [ { "name": "notes", "because": "an ordinary word" } ] }
 *
 * `kind` is project, client or identity. `pattern` is a JavaScript regular
 * expression. `label` is what a report prints, so it must not contain the name.
 * scripts/fixtures/private-names.example.json is a complete, fictional example.
 *
 * `sources` names the files that already know the projects and accounts on this
 * machine, so a new project is checked without anybody adding it to a list. The
 * name and the folder name of each project, and the label of each account, are
 * looked for with a hyphen, underscore, dot, space or nothing between the words.
 * `exceptions` holds the reviewed names that are too ordinary to look for.
 *
 * THREE OUTCOMES
 *   loaded   the file and its sources were read; every name in them is checked.
 *   none     no file, and nothing says there should be one (CI, or somebody else's
 *            clone). General patterns still run and the gate says names were not
 *            checked.
 *   refused  the file is required here but missing, or it or one of its sources is
 *            unreadable or invalid. Every scan throws, so nothing can pass unchecked.
 *
 * The file is REQUIRED when either sign of the maintainer's machine is present:
 * the marker `private-names.required` in the station's state folder, or a git
 * identity that belongs to the copyright holder named in LICENSE. Two independent
 * signs, so deleting one file cannot quietly switch the check off.
 *
 * The home folder comes from the system account, not from $HOME, so running with a
 * different HOME cannot hide the list. $ORCHARD_EXTRA_PRIVATE_NAMES may name one more
 * file (the tests use it); it can only add names, never replace the machine's own.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KINDS = new Set(['project', 'client', 'identity']);

function accountHome() {
  try { return os.userInfo().homedir || os.homedir(); } catch { return os.homedir(); }
}

/** Where the list and its marker live for the account with this home folder. */
export function privateNamesPaths(home = accountHome()) {
  return {
    list: path.join(home, '.config', 'orchard', 'private-names.json'),
    marker: path.join(home, '.local', 'state', 'claude-station', 'private-names.required'),
  };
}

/** Parse the file's `names`. Throws a message that never quotes a pattern. */
export function parsePrivateNames(text, where = 'private-names.json') {
  return readNames(parseDocument(text, where), where);
}

function parseDocument(text, where) {
  let doc;
  // JSON.parse quotes the text around a syntax error, which here is a private name.
  try { doc = JSON.parse(text); } catch { throw new Error(`${where} is not valid JSON`); }
  if (!doc || doc.version !== 1 || !Array.isArray(doc.names)) throw new Error(`${where} needs "version": 1 and a "names" list`);
  return doc;
}

function readNames(doc, where) {
  if (!doc.names.length) throw new Error(`${where} lists no names`);
  return doc.names.map((n, i) => {
    const at = `${where}, entry ${i + 1}`;
    if (!n || !KINDS.has(n.kind)) throw new Error(`${at}: "kind" must be project, client or identity`);
    if (typeof n.label !== 'string' || !n.label.trim()) throw new Error(`${at}: "label" is missing`);
    if (typeof n.pattern !== 'string' || !n.pattern) throw new Error(`${at}: "pattern" is missing`);
    const flags = n.flags ?? '';
    if (typeof flags !== 'string' || !/^[iu]*$/.test(flags)) throw new Error(`${at}: "flags" may only contain i and u`);
    let re;
    try { re = new RegExp(n.pattern, flags); } catch { throw new Error(`${at}: "pattern" is not a valid regular expression`); }
    if (re.test('')) throw new Error(`${at}: "pattern" matches empty text`);
    if (re.test(n.label)) throw new Error(`${at}: "label" contains the name it stands for`);
    return { kind: n.kind, name: n.label, re };
  });
}

const words = (name) => String(name).normalize('NFC').split(/[-_\s.]+/u).filter((w) => /[\p{L}\p{N}]/u.test(w));
const joined = (name) => words(name).join('').toLowerCase();

/** A name in every usual spelling. A short one must stand alone, or it would match inside other words. */
function spellings(name) {
  const w = words(name);
  const body = w.map((x) => x.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('[-_\\s.]*');
  return w.length > 1 && w.join('').length >= 8 ? body : `(?<![\\p{L}\\p{N}\\p{M}])${body}(?![\\p{L}\\p{N}\\p{M}])`;
}

/** The names held by the files under `sources`, minus the reviewed exceptions and those `known` already covers. */
function namesFromSources(doc, home, known, where) {
  const { sources = {}, exceptions = [] } = doc;
  const fields = {
    projects: (d) => d.projects.flatMap((p) => {
      const owner = { name: p.name, folder: path.basename(p.hostPath) };
      return [owner.name, owner.folder].map((name) => ({ name, owner }));
    }),
    accounts: (d) => d.accounts.map((a) => ({ name: a.label })),
  };
  if (!sources || typeof sources !== 'object' || Object.keys(sources).some((k) => !fields[k])) throw new Error(`${where}: "sources" may only name "projects" and "accounts"`);
  if (!Array.isArray(exceptions) || exceptions.some((e) => typeof e?.name !== 'string' || typeof e?.because !== 'string' || !e.because.trim())) {
    throw new Error(`${where}: every entry in "exceptions" needs a "name" and a "because"`);
  }
  const skip = new Set(exceptions.map((e) => joined(e.name)));
  const out = new Map();
  for (const [kind, file] of Object.entries(sources)) {
    const at = path.resolve(home, String(file).replace(/^~\//, ''));
    let found;
    try {
      found = fields[kind](JSON.parse(fs.readFileSync(at, 'utf8')));
      if (found.some((n) => typeof n.name !== 'string')) throw new Error();
    } catch { throw new Error(`${where}: the file with the ${kind} on this machine cannot be read`); }
    for (const { name, owner } of found) {
      const key = joined(name);
      if (!key || skip.has(key)) continue;
      if (out.has(key)) {
        const { owners } = out.get(key);
        if (owner && !owners.some((o) => o.name === owner.name && o.folder === owner.folder)) owners.push(owner);
        continue;
      }
      const forms = ['-', '_', ' ', ''].map((s) => words(name).join(s));
      if (known.some((k) => forms.every((f) => k.re.test(f)))) continue;
      out.set(key, {
        kind: kind === 'projects' ? 'project' : 'identity',
        // A stable label that does not give the name away in a report.
        name: `registered ${kind.slice(0, -1)} #${createHash('sha256').update(key).digest('hex').slice(0, 6)}`,
        re: new RegExp(spellings(name), 'iu'),
        // The project(s) this name belongs to, for the own-project exemption.
        owners: owner ? [owner] : [],
      });
    }
  }
  return [...out.values()];
}

/** True when the configured git author is the copyright holder named in LICENSE. */
function committerOwnsThisRepository() {
  try {
    const licence = fs.readFileSync(path.resolve(HERE, '..', '..', 'LICENSE'), 'utf8');
    const holder = licence.match(/^Required Notice: Copyright \d{4} ([A-Za-z0-9-]+)/m)?.[1];
    if (!holder) return false;
    const email = spawnSync('git', ['config', '--get', 'user.email'], { encoding: 'utf8', cwd: HERE }).stdout ?? '';
    const handle = email.trim().match(/^(?:\d+\+)?([A-Za-z0-9-]+)@users\.noreply\.github\.com$/i)?.[1];
    return Boolean(handle) && handle.toLowerCase() === holder.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Load the list. Never throws; returns { status, names, problem, digest, fromProjects }.
 * `digest` changes whenever the names to look for change. `fromProjects` says whether
 * the machine's own project list was read. The options exist so the tests can point
 * it at a scratch home.
 */
export function loadPrivateNames({ home = accountHome(), env = process.env, ownerCheck = committerOwnsThisRepository } = {}) {
  const { list, marker } = privateNamesPaths(home);
  const result = (status, names, problem, fromProjects = false) => ({
    status, names, problem, fromProjects,
    digest: createHash('sha256').update(JSON.stringify([status, names.map((n) => [n.kind, n.name, n.re.source, n.re.flags])])).digest('hex'),
  });
  const refused = (problem) => result('refused', [], problem);
  const names = [];
  let fromProjects = false;

  let text = null;
  try {
    text = fs.readFileSync(list, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') return refused(`the private-name list ~/.config/orchard/private-names.json cannot be read (${e.code})`);
  }
  if (text === null) {
    if (fs.existsSync(marker) || ownerCheck()) {
      return refused('the private-name list ~/.config/orchard/private-names.json is missing on a machine that needs it. Restore the file from a backup; until then nothing can be checked, so nothing passes');
    }
  } else {
    try {
      const where = 'private-names.json';
      const doc = parseDocument(text, where);
      names.push(...readNames(doc, where));
      names.push(...namesFromSources(doc, home, names, where));
      fromProjects = Boolean(doc.sources?.projects);
    } catch (e) { return refused(`the private-name list is unusable: ${e.message}`); }
  }

  const extra = env.ORCHARD_EXTRA_PRIVATE_NAMES;
  if (extra) {
    try {
      const where = 'the extra private-name list';
      const doc = parseDocument(fs.readFileSync(extra, 'utf8'), where);
      names.push(...readNames(doc, where));
      names.push(...namesFromSources(doc, home, names, where));
      fromProjects ||= Boolean(doc.sources?.projects);
    } catch (e) {
      return refused(e.code ? `the extra private-name list cannot be read (${e.code})` : e.message);
    }
  }
  return result(names.length ? 'loaded' : 'none', names, null, fromProjects);
}

/** The digest alone, for a caller that caches a verdict. Costs no process start. */
export const privateNamesDigest = () => loadPrivateNames({ ownerCheck: () => false }).digest;
