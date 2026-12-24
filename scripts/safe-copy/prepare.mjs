/**
 * FEAT-274: what goes into a safe copy, and what stays out.
 *
 * Runs outside the copy and only ever READS the original. Two independent layers keep logins from being used:
 * the copy has no network at all (see scripts/safe-copy.mjs), and login files and keys are left out or replaced here.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

export const PLACEHOLDER = 'safe-copy-not-a-real-key-000000000000';
export const HOME = fs.realpathSync(os.homedir());

const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`);

/** Folders that hold logins. Never copied, and neither is a folder that contains one of them. */
const LOGIN_PLACES = ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.claude', '.codex', '.mozilla', '.password-store', '.netrc', '.git-credentials',
  '.config/gcloud', '.config/gh', '.config/BraveSoftware', '.config/google-chrome', '.config/chromium', '.config/op', '.local/share/keyrings', '.local/share/claude-station'];
const SYSTEM_PLACES = ['/usr', '/etc', '/proc', '/sys', '/dev', '/run', '/boot', '/var/lib', '/bin', '/lib', '/safe-copy'];

/** The real path of a folder or file the caller wants in the copy, or a plain refusal. */
export function allowedSource(given) {
  let real;
  try { real = fs.realpathSync(path.resolve(given)); } catch { throw new Error(`There is no ${given}.`); }
  for (const p of LOGIN_PLACES.map((x) => path.join(HOME, x))) {
    if (inside(real, p) || inside(p, real)) throw new Error(`${given} holds logins or contains a folder that does (${p}), so it can't go into a copy. Name a smaller folder.`);
  }
  if (real === '/' || SYSTEM_PLACES.some((p) => inside(real, p) || inside(p, real))) throw new Error(`${given} is a system folder. It can't be copied.`);
  return real;
}

/* ------------------------------------------------------------------ keys */

const SECRET_NAME = /(secret|passw(or)?d|passphrase|(^|[_-])(pwd|pin)$|(^|[_-])pass$|tokens?($|[_-])|api[_-]?key|(private|access|auth|encryption|signing|master)[_-]?key|[_-]key$|credential|webhook|authorization|extraheader|connection[_-]?string|(^|[_-])dsn$)/i;
/** A group with this name holds nothing but logins, whatever the names in it are. */
const SECRET_GROUP = /^(secrets?|passwords?|credentials?|tokens|api[_-]?keys)$/i;
const SECRET_VALUE = /\b(sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|xox[abprs]-[\w-]{10,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|(sk|rk|pk)_(live|test)_\w{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+|glpat-[\w-]{16,})/g;
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"']*:)([^\s@"']+)(@)/gi;
const IN_VALUE = /(\b(?:password|pwd|accountkey|sharedaccesskey)\s*=\s*|\bauthorization:\s*\w+\s+|_authToken\s*=\s*|_password\s*=\s*|\b_auth\s*=\s*)(?!safe-copy-)([^\s;"'&]+)/gi;
const isSecret = (name) => SECRET_NAME.test(name.replace(/([a-z])([A-Z])/g, '$1_$2'));
/** On/off, a reference to another setting, or a number that is a limit and not a password (TOKEN_TTL=86400, MAX_TOKENS=4096). */
const harmless = (name, v) => /^(true|false|null|~|\$\{?\w+\}?)$/i.test(v) || (/^\d+$/.test(v) && !/(passw(or)?d|pwd|pin|secret|token|key|pass)$/i.test(name));

/** Replaces the values of keys and passwords, line by line. Names stay, so the program still finds its settings. `all`: the whole file holds logins. */
export function maskText(text, hit = () => {}, all = false) {
  let block = false; let list = -1; let group = -1; let table = false; let drop = -1; // open key block; indent of an open YAML group; inside a [passwords] table; indent of a dropped text block
  return text.split('\n').map((line) => {
    if (block) { if (/-----END [A-Z ]*PRIVATE KEY-----/.test(line)) block = false; return null; }
    const indent = /^\s*/.exec(line)[0].length; const empty = !line.trim();
    if (drop >= 0) { if (empty || indent > drop) return null; drop = -1; }
    if (group >= 0 && !empty && indent <= group && !/^\s*[-}\]]/.test(line)) group = -1;
    const head = /^\s*\[+\s*([^\]]+?)\s*\]+\s*$/.exec(line); if (head) { table = head[1].split('.').some((x) => SECRET_GROUP.test(x.replace(/["']/g, ''))); return line; }
    const m = /^(\s*(?:-\s+)?(?:export\s+)?["']?)([\w.:/@-]+?)(["']?\s*[=:]\s*)(.*)$/.exec(line); const name = m?.[2] ?? ''; const last = name.split('.').at(-1);
    let out = line;
    // A list of keys: `api_keys:` and below it one `- …` each.
    const item = /^(\s*-\s+)(["']?)([^\s"'#][^"']*?)\2(\s*)$/.exec(line);
    if (list >= 0 && !empty && (indent < list || !/^\s*-/.test(line))) list = -1;
    if ((list >= 0 || group >= 0) && item && !/^[\w.-]+:(\s|$)/.test(item[3]) && !harmless('key', item[3])) { hit('list of keys'); return `${item[1]}${item[2]}${PLACEHOLDER}${item[2]}${item[4]}`; }
    if (m && !m[4].trim() && isSecret(last)) list = indent;
    if (m && !/^\s*#/.test(line)) {
      if (/^[[{]?\s*$/.test(m[4])) { if (group < 0 && SECRET_GROUP.test(last)) group = indent; } else if (isSecret(last) || all || table || group >= 0) {
        if (/^[|>][-+\d]*\s*$/.test(m[4])) { drop = indent; hit(name); return `${m[1]}${name}${m[3]}${PLACEHOLDER}`; }
        const v = /^(["'`]?)(.*?)\1(\s*,?\s*)$/.exec(m[4]);
        if (v?.[2] && !harmless(last, v[2]) && !/-----BEGIN/.test(line)) { out = `${m[1]}${name}${m[3]}${v[1]}${PLACEHOLDER}${v[1]}${v[3]}`; hit(name); }
      }
    }
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) {
      hit(name || 'private key');
      if (!/-----END [A-Z ]*PRIVATE KEY-----/.test(line)) block = !m || !/["']\s*,?\s*$/.test(line);
      return m ? `${m[1]}${name}${m[3]}"${PLACEHOLDER}"${/,\s*$/.test(line) ? ',' : ''}` : PLACEHOLDER;
    }
    // `db: { user: a, password: b }`, `<add key="ApiKey" value="…"/>` and `<password>…</password>`
    out = out.replace(/([{,]\s*["']?)([\w.-]+)(["']?\s*:\s*)("[^"]*"|'[^']*'|[^\s,{}[\]"']+)/g, (a, open, key, colon, v) => { const quote = /^["']/.test(v) ? v[0] : ''; const bare = quote ? v.slice(1, -1) : v; if (!isSecret(key) || !bare || bare === PLACEHOLDER || harmless(key, bare)) return a; hit(key); return `${open}${key}${colon}${quote}${PLACEHOLDER}${quote}`; });
    out = out.replace(/(\b(?:key|name)\s*=\s*"([^"]+)"[^>]*?\bvalue\s*=\s*")([^"]*)(")/gi, (a, open, key, v, close) => { if (!isSecret(key) || !v || harmless(key, v)) return a; hit(key); return `${open}${PLACEHOLDER}${close}`; });
    out = out.replace(/(<([\w.-]+)>)([^<]+)(<\/\2>)/g, (a, open, key, v, close) => { if (!isSecret(key) || !v.trim() || harmless(key, v.trim())) return a; hit(key); return `${open}${PLACEHOLDER}${close}`; });
    out = out.replace(URL_PASSWORD, (_a, a, _p, c) => { hit(name || 'address with a password'); return `${a}${PLACEHOLDER}${c}`; });
    out = out.replace(IN_VALUE, (_a, a) => { hit(name || 'password'); return `${a}${PLACEHOLDER}`; });
    return out.replace(SECRET_VALUE, () => { hit(name || 'key'); return PLACEHOLDER; });
  }).filter((l) => l !== null).join('\n');
}

/** The same for JSON on one line or many: walks the values instead of the lines. */
function maskJson(value, hit, name = '', all = false) {
  const secret = all || isSecret(name);
  if (typeof value === 'string') {
    if (value && secret && !harmless(name, value)) { hit(name); return PLACEHOLDER; }
    return maskText(value, () => hit(name || 'key'));
  }
  if (typeof value === 'number' && isSecret(name) && !harmless(name, String(value))) { hit(name); return 0; }
  if (Array.isArray(value)) return value.map((v) => maskJson(v, hit, name, all));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskJson(v, hit, k, all || SECRET_GROUP.test(name))]));
  return value;
}

const LEAVE_OUT = /^(token\.json|\.pgpass|\.my\.cnf|\.s3cfg|\.boto|\.htpasswd|storage[-_]?state\.json|id_(rsa|dsa|ecdsa|ed25519)(_sk)?|\.netrc|\.git-credentials|\.pypirc|\.?credentials(\.json|\.toml)?|auth\.json|client_secret.*\.json|.*service[-_]?account.*\.json|.*(firebase-adminsdk|application_default_credentials).*\.json|cookies(\.sqlite|\.txt)?|.*\.(p12|pfx|kdbx|keystore|jks|ppk))$/i;
const HAS_SETTINGS = /^(\.?mcp([_-]config)?\.json|\.[\w-]+\.json|\.[\w-]+rc(\.(json|ya?ml))?|.*\.config|\.env(\..+)?|.*\.env|.*\.env\..+|\.envrc|\.dev\.vars|\.npmrc|\.yarnrc(\.yml)?|.*\.tfvars(\.json)?|web\.config|wrangler\.toml|database\.ya?ml|(docker-)?compose.*\.ya?ml|(application|appsettings|bootstrap)([-._].*)?\.(json|ya?ml|properties)|.*(secret|credential).*\.(json|ya?ml|toml|ini|conf|txt|properties)|(.*[._-])?(config|settings|local)([._-].*)?\.(json|ya?ml|toml|ini|conf|properties|xml))$/i;
const SETTINGS_FOLDER = /^(config|conf|settings|secrets|\.streamlit|\.config|\.vscode|\.idea|\.cursor|environments?)$/i; // everything with settings in a folder like this
const SETTINGS_KIND = /\.(json|xml|ya?ml|toml|ini|conf|properties|env)$/i;
/** Installed packages. A build folder such as `.next` is not one: it may hold a copy of the project's `.env`. */
const PACKAGES = new Set(['node_modules', '.venv', 'venv', '__pycache__']);
const SKIP_DIRS = new Set(['node_modules', '.venv', 'venv', '__pycache__', '.next', '.nuxt', 'target']);

/**
 * Cleans a finished copy in place. Never follows a symlink: one may lead back into the original.
 * Every change writes a NEW file, so nothing shared with the original can be touched.
 */
export function cleanCopy(root, report) {
  const rewrite = (file, st, text) => { fs.rmSync(file); fs.writeFileSync(file, text, { mode: (st.mode & 0o777) | 0o600 }); };
  const mask = (file, st, label) => {
    if (st.size > 5_000_000) { fs.rmSync(file); report.leftOut.push(label); return; }
    const text = fs.readFileSync(file, 'utf8');
    const names = new Set(); const hit = (n) => names.add(n); const all = /^(.*[._-])?(secrets?|credentials?)([._-].*)?\.\w+$/i.test(path.basename(file));
    let out;
    if (/\.json$/i.test(file)) { try { const j = maskJson(JSON.parse(text), hit, '', all); out = JSON.stringify(j, null, 2) + '\n'; } catch { names.clear(); } }
    out ??= maskText(text, hit, all);
    if (names.size) { rewrite(file, st, out); report.replaced.push(`${label}: ${[...names].join(', ')}`); }
  };
  const gitConfigs = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isFile() && /^config(\.worktree)?$/.test(e.name)) one(f, 'config', true); else if (e.isDirectory() && !['objects', 'refs', 'logs', 'hooks', 'lfs'].includes(e.name)) gitConfigs(f); } };
  const one = (file, name, settings = false) => {
    let st; try { st = fs.lstatSync(file); } catch { return; }
    const label = path.relative(root, file) || path.basename(file);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      if (PACKAGES.has(name)) return;
      if (name === '.auth') { report.leftOut.push(label); fs.rmSync(file, { recursive: true }); fs.mkdirSync(file); return; } // saved sign-ins of browser tests
      if (name === '.git') { gitConfigs(file); return; }
      fs.chmodSync(file, (st.mode & 0o777) | 0o700);
      for (const n of fs.readdirSync(file)) one(path.join(file, n), n, SETTINGS_FOLDER.test(name) && SETTINGS_KIND.test(n));
      return;
    }
    if (!st.isFile()) { fs.rmSync(file, { force: true }); return; } // a socket or a pipe belongs to the running original
    if (LEAVE_OUT.test(name) || (/\.key$/i.test(name) && st.size < 10_000) || (/\.(pem|key)$/i.test(name) && st.size < 1_000_000 && fs.readFileSync(file, 'latin1').includes('PRIVATE KEY'))) {
      fs.rmSync(file); report.leftOut.push(label); return;
    }
    if (settings || (HAS_SETTINGS.test(name) && !/\.(example|sample|template|dist)$/i.test(name))) mask(file, st, label);
  };
  one(root, path.basename(root));
}

/* --------------------------------------------------------------- what this computer needs */

const BROWSERS = ['/usr/bin/brave', '/usr/bin/brave-browser', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'];
export const findBrowser = () => BROWSERS.find((b) => fs.existsSync(b));

/** Why no safe copy can be made here, in words for the user; null when it can. A copy of Orchard also needs a layer over the chats. */
export function whatIsMissing({ orchard }) {
  if (!findBrowser()) return 'No Brave, Chromium or Chrome is installed, so a copy would have no browser.';
  for (const [t, pack] of [['bwrap', 'bubblewrap'], ['flock', 'util-linux']]) if (spawnSync('sh', ['-c', `command -v ${t}`]).status !== 0) return `The program "${t}" is missing (package ${pack}), so a safe copy can't be made here.`;
  const walls = spawnSync('bwrap', ['--unshare-all', '--ro-bind', '/', '/', '--proc', '/proc', 'true'], { encoding: 'utf8' });
  if (walls.status !== 0) return `A safe copy can't be made here: bubblewrap was refused (${(walls.stderr ?? '').trim()}). In a chat, the chat's own protection does this; an OpenAI chat needs full access. Elsewhere this computer does not let ordinary users make closed rooms (user namespaces). Tell the user the steps are untried.`;
  if (orchard && !spawnSync('bwrap', ['--help'], { encoding: 'utf8' }).stdout.includes('--overlay-src')) return `A copy of Orchard needs bubblewrap 0.11 or newer; here is ${spawnSync('bwrap', ['--version'], { encoding: 'utf8' }).stdout.trim()}. Copies of other projects work.`;
  return null;
}

/* --------------------------------------------------------------- copying */

export function cp(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  // -a keeps symlinks as symlinks and never hard-links to the original; reflink costs no disk space where it exists.
  execFileSync('/usr/bin/cp', ['-a', '--no-target-directory', '--reflink=auto', '--', from, to], { stdio: ['ignore', 'ignore', 'pipe'], maxBuffer: 1e8 });
}

/** A database that was being written while it was copied may be torn between its files. Copied again until it held still. */
export function settleDatabases(from, to) {
  const stamp = (f) => ['', '-wal', '-journal'].map((x) => { try { const s = fs.statSync(f + x); return `${s.size}:${s.mtimeMs}`; } catch { return '-'; } }).join('|');
  const isDb = (f) => { let fd; try { fd = fs.openSync(f, 'r'); const b = Buffer.alloc(15); fs.readSync(fd, b); return b.toString('latin1') === 'SQLite format 3'; } catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); } };
  const walk = (src, dst) => {
    let st; try { st = fs.lstatSync(dst); } catch { return; }
    if (st.isDirectory()) { if (!SKIP_DIRS.has(path.basename(dst)) && path.basename(dst) !== '.git') for (const n of fs.readdirSync(dst)) walk(path.join(src, n), path.join(dst, n)); return; }
    if (!st.isFile() || !/\.(db|sqlite3?|db3)$|^[^.]+$/i.test(path.basename(dst)) || !isDb(dst)) return;
    for (let i = 0; i < 8; i++) {
      const before = stamp(src);
      for (const x of ['', '-wal', '-journal']) { fs.rmSync(dst + x, { force: true }); if (fs.existsSync(src + x)) cp(src + x, dst + x); }
      if (stamp(src) === before) break;
    }
    fs.rmSync(`${dst}-shm`, { force: true }); // rebuilt by the first program that opens the copy
  };
  walk(from, to);
}

/* --------------------------------------------------------------- Orchard */

/** Orchard's saved state, by name. A list of what goes IN: a file added later stays out until somebody looks at it. */
const ORCHARD_STATE = ['registry.json', 'settings.json', 'decisions.json', 'project-recency.json', 'claude-accounts.json', 'requests', 'request-answers', 'request-sends', 'wishes',
  'corrections', 'chat-ledger', 'server-composed', 'queue-ledger', 'sender-tags.json', 'session-accounts.json', 'session-closed.json', 'session-config', 'session-facts.sqlite', 'session-provenance', 'session-settings.json',
  'deleted-sessions', 'slash-commands.json', 'models.json', 'models-declared.json', 'models-openai.json', 'model-watch.json', 'templates', 'transcript-index', 'uploads', 'lanes', 'lanes.json', 'lane-incidents', 'delegations',
  'usage-stats.sqlite', 'usage-ledger.jsonl', 'usage-burn-history.jsonl', 'usage-promotions.json', 'ticket-branch-bindings.json', 'cost-ledger.jsonl', 'agent-outcomes.json', 'orchard-changes.jsonl'];

export function isOrchard(project) {
  try { return JSON.parse(fs.readFileSync(path.join(project, 'package.json'), 'utf8')).name === 'orchard' && fs.existsSync(path.join(project, 'src/server/index.ts')); } catch { return false; }
}

/** Puts Orchard's state into `files` and says how the copy mounts it. */
export function prepareOrchard(files, project, extra, report) {
  const from = process.env.CLAUDE_STATION_DATA?.trim() ? path.resolve(process.env.CLAUDE_STATION_DATA) : path.join(process.env.XDG_DATA_HOME?.trim() || path.join(HOME, '.local/share'), 'claude-station');
  const at = path.join(HOME, '.local/share/claude-station');
  const to = path.join(files, 'orchard-state'); fs.mkdirSync(to, { recursive: true });
  const mounts = [{ from: to, at }]; const dirs = [];
  // Chats refuse to start without this file. A plain one: the user's may hold keys and start programs.
  const settings = path.join(files, 'claude-settings.json'); fs.writeFileSync(settings, '{ "cleanupPeriodDays": 99999 }\n'); mounts.push({ from: settings, at: path.join(HOME, '.claude/settings.json') });
  // Made-up sign-ins, so accounts look signed in as they do for the user. They are worth nothing, and nothing outside can be reached.
  const signIn = (file) => fs.writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: PLACEHOLDER, refreshToken: PLACEHOLDER, expiresAt: 4102444800000, scopes: ['user:inference', 'user:profile'], subscriptionType: 'max' } }), { mode: 0o600 });
  const own = path.join(files, 'claude-sign-in.json'); signIn(own); mounts.push({ from: own, at: path.join(HOME, '.claude/.credentials.json') });
  for (const name of ORCHARD_STATE) {
    if (!fs.existsSync(path.join(from, name))) continue;
    if (fs.lstatSync(path.join(from, name)).isSymbolicLink()) continue;
    cp(path.join(from, name), path.join(to, name)); settleDatabases(path.join(from, name), path.join(to, name));
  }
  cleanCopy(to, report);
  // registry.json is not named like a settings file, but projects keep their own variables in it.
  const reg = path.join(to, 'registry.json'); let projects = [];
  try {
    const names = new Set(); const j = maskJson(JSON.parse(fs.readFileSync(reg, 'utf8')), (n) => names.add(n));
    projects = j.projects ?? [];
    // The copy has no Docker at all, so a project that asks for its own Docker would refuse every message.
    for (const p of projects) if (p.settings?.laneDocker) p.settings.laneDocker = 'host';
    fs.writeFileSync(reg, JSON.stringify(j, null, 2));
    if (names.size) report.replaced.push(`registry.json: ${[...names].join(', ')}`);
  } catch { /* no projects yet */ }
  try { for (const a of JSON.parse(fs.readFileSync(path.join(to, 'claude-accounts.json'), 'utf8')).accounts ?? []) {
    const d = path.join(to, 'claude-accounts', path.basename(String(a.dir ?? a.id))); fs.mkdirSync(d, { recursive: true }); fs.symlinkSync(path.join(HOME, '.claude/projects'), path.join(d, 'projects')); fs.symlinkSync(path.join(HOME, '.claude/settings.json'), path.join(d, 'settings.json')); signIn(path.join(d, '.credentials.json'));
  } } catch { /* no accounts */ }
  const have = [project, ...extra]; const missing = [];
  for (const p of projects) {
    if (typeof p.hostPath !== 'string' || !path.isAbsolute(p.hostPath) || have.some((h) => inside(p.hostPath, h))) continue;
    missing.push(p.name ?? p.id);
    if (inside(p.hostPath, at)) fs.mkdirSync(path.join(to, path.relative(at, p.hostPath)), { recursive: true });
    else if (inside(p.hostPath, HOME)) dirs.push(p.hostPath);
  }
  if (missing.length) report.notes.push(`${missing.length} other projects are listed, but their folders are empty here. To look at one, start with --with <its folder>.`);
  // Chats can be many gigabytes. They are read in place; whatever the copy writes lands in the copy.
  const chats = process.env.CLAUDE_PROJECTS_DIR?.trim() || path.join(HOME, '.claude/projects');
  const layers = [{ from: chats, at: path.join(HOME, '.claude/projects') }, { from: path.join(HOME, '.codex/sessions'), at: path.join(HOME, '.codex/sessions') }].filter((l) => fs.existsSync(l.from));
  report.notes.push('A Claude chat gets a fixed answer from a stand-in, because the copy has no model. OpenAI chats and container projects can be read, not continued.');
  try {
    const started = Date.parse(JSON.parse(fs.readFileSync(path.join(from, '.orchard-server.holder'), 'utf8')).startedAt); let newer = 0;
    const count = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) count(f); else if (e.isFile() && fs.statSync(f).mtimeMs > started) newer++; } };
    count(path.join(project, 'src'));
    if (newer) report.notes.push(`The user's Orchard was started ${new Date(started).toLocaleString('en-GB')}. ${newer} server files changed after that: the copy already runs them, the user's Orchard not before its next restart.`);
  } catch { /* not running */ }
  return { mounts, layers, dirs, command: 'node src/server/index.ts', port: 4317,
    env: { PORT: '4317', CLAUDE_STATION_CLAUDE_BIN: '/safe-copy/stand-in-chat.mjs', CLAUDE_STATION_SURVIVE: '0' } };
}
