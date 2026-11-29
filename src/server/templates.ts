/**
 * Instruction template library.
 *
 * One markdown file per template under <data>/templates/, self-describing via a
 * minimal YAML-ish frontmatter block. No YAML dependency: the frontmatter is
 * deliberately restricted to `key: value` scalars.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { templatesDir, slugify, writeAtomic, ensureDir, projectRoot, backupOnce, isInside } from '../lib/paths.ts';
import type { InstructionRef } from './registry.ts';
// FEAT-106 — resolve the local-conventions doc wherever the project keeps it
// (legacy `docs/CONVENTIONS.md` or consolidated `.orchard/CONVENTIONS.md`).
import { resolveConventionsFile } from '../../scripts/lib/board-path.mjs';
// BUG-146 — the onboard scaffold text, owned in one place, so "is this doc still
// an unedited stub?" is an exact-match against what onboard writes, not a guess.
import { isUneditedConventionsStub } from '../../scripts/lib/conventions-stub.mjs';
// BUG-146 (round 3) — ARCH-006's single line-ending normaliser (CRLF/CR → LF),
// owned by board.ts; reused (no cycle: board.ts does not import this module) so
// the loud-stop boundary search finds paragraph breaks in a CRLF doc too.
import { normalizeLineEndings } from './board.ts';
// BUG-182 — the doc paths seedTemplates() needs at boot are declared ONCE, in
// seed-sources.mjs, and read from there by both this file and the clean room
// (scripts/independent-verify.mjs). Never write such a path literal here.
import { READ_THROUGH_SEED_IDS, seedSourceRelPath } from './seed-sources.mjs';
// FEAT-157 — the container guide is GENERATED from the tables the enforcing code reads.
import { RESERVED_ENV_RULES, LOCKDOWN_RULES, BUILD_RULES, IMAGE_ENV_ALLOWED, ACCESS_DIR_ENV, ACCESS_FILE_PREFIX, PUBLISH_HOST_IP } from './container-manager.ts';

export type TemplateMode = 'append' | 'replace';

export interface Template {
  id: string;
  name: string;
  defaultMode: TemplateMode;
  /** Marks a doc the user actively evolves — the UI can flag it. */
  living: boolean;
  description: string;
  body: string;
  filePath: string;
  bytes: number;
  updatedAt: string;
  /**
   * FEAT-027 read-through: when set (relative to projectRoot(), or absolute),
   * `body` is resolved from THIS repo file at read time instead of the stored
   * copy below it in the .md file — eliminates the second source of truth for
   * `living` docs like the Working Agreement. Editing the repo file is enough;
   * no re-POST needed.
   */
  source?: string;
  /**
   * True when `source` is set but could not be read (deleted/moved/escapes
   * projectRoot()) — `body` degraded to the last stored copy rather than
   * throwing. The caller can surface this as a staleness warning.
   */
  sourceMissing?: boolean;
}

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const m = FM_RE.exec(raw);
  if (!m) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (k) meta[k] = v;
  }
  return { meta, body: raw.slice(m[0].length) };
}

function serialize(t: Pick<Template, 'name' | 'defaultMode' | 'living' | 'description' | 'body' | 'source'>): string {
  const esc = (s: string) => s.replace(/[\r\n]+/g, ' ');
  const lines = [
    '---',
    `name: ${esc(t.name)}`,
    `defaultMode: ${t.defaultMode}`,
    `living: ${t.living ? 'true' : 'false'}`,
    `description: ${esc(t.description)}`,
  ];
  if (t.source) lines.push(`source: ${esc(t.source)}`);
  lines.push('---', '', t.body.replace(/\s+$/, ''), '');
  return lines.join('\n');
}

/**
 * Known seed ids and the source path they were originally seeded from,
 * relative to projectRoot(). Used as a NON-DESTRUCTIVE migration in
 * readTemplate(): an already-seeded install (from before FEAT-027) has no
 * `source:` line in its stored .md — rather than requiring a re-seed, a known
 * seed id that lacks `source` adopts this default at READ time. The stored
 * file on disk is never rewritten by this fallback.
 */
const DEFAULT_SEED_SOURCES: Record<string, string> = Object.fromEntries(
  READ_THROUGH_SEED_IDS.map((id) => [id, seedSourceRel(id)]),
);

/** A declared seed path in this platform's separators (the stored `source:` form). */
function seedSourceRel(id: string): string {
  return path.join(...seedSourceRelPath(id).split('/'));
}

/** The absolute file a seed id is read from — declared in seed-sources.mjs (BUG-182). */
function seedSourceAbs(id: string): string {
  return path.join(projectRoot(), seedSourceRel(id));
}

/**
 * Resolve a stored `source` value to an absolute path, refusing to escape
 * projectRoot() (a hand-edited frontmatter `source: ../../../etc/passwd`
 * must not be read). Absolute inputs are honored as-is only if they land
 * inside projectRoot() too — same guard, so there's exactly one rule.
 */
function resolveSourcePath(source: string): string | null {
  const resolved = path.resolve(projectRoot(), source);
  return isInside(projectRoot(), resolved) ? resolved : null;
}

function safeId(id: string): string {
  const s = slugify(id);
  if (!s || s.includes('..') || s.includes('/')) throw new Error(`templates: bad id ${JSON.stringify(id)}`);
  return s;
}

function fileFor(id: string): string {
  return path.join(templatesDir(), `${safeId(id)}.md`);
}

export function listTemplates(): Template[] {
  ensureDir(templatesDir());
  const out: Template[] = [];
  for (const name of fs.readdirSync(templatesDir())) {
    if (!name.endsWith('.md')) continue;
    const t = readTemplate(name.slice(0, -3));
    if (t) out.push(t);
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

export function readTemplate(id: string): Template | null {
  const file = fileFor(id);
  let raw: string;
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const rid = safeId(id);
  const { meta, body: storedBody } = parseFrontmatter(raw);
  const mode: TemplateMode = meta.defaultMode === 'replace' ? 'replace' : 'append';
  // Non-destructive migration for pre-FEAT-027 seeded installs (see
  // DEFAULT_SEED_SOURCES doc comment): adopt the default source at read time
  // only — never rewrites the file.
  const source = meta.source && meta.source.trim() ? meta.source.trim() : DEFAULT_SEED_SOURCES[rid];

  let body = storedBody;
  let bytes = st.size;
  let updatedAt = st.mtime.toISOString();
  let sourceMissing = false;

  if (source) {
    const resolved = resolveSourcePath(source);
    if (resolved) {
      try {
        const sst = fs.statSync(resolved);
        body = fs.readFileSync(resolved, 'utf8');
        bytes = sst.size;
        updatedAt = sst.mtime.toISOString();
      } catch {
        // Source declared but unreadable (deleted/moved) — degrade to the
        // last stored copy rather than throwing.
        sourceMissing = true;
      }
    } else {
      // Path escapes projectRoot() — refuse to read it, degrade instead.
      sourceMissing = true;
    }
  }

  return {
    id: rid,
    name: meta.name || id,
    defaultMode: mode,
    living: meta.living === 'true',
    description: meta.description ?? '',
    body,
    filePath: file,
    bytes,
    updatedAt,
    source,
    sourceMissing,
  };
}

export interface SaveTemplateInput {
  id?: string;
  name: string;
  defaultMode?: TemplateMode;
  living?: boolean;
  description?: string;
  body: string;
  /**
   * FEAT-027: set to make this a read-through / living-doc template. Omit to
   * leave an existing template's `source` untouched (a UI edit that doesn't
   * know about `source` must not silently detach it) — pass `source: ''` to
   * deliberately clear it.
   */
  source?: string;
  /**
   * Required to write over an existing template. Without it a save that collides
   * with an existing id throws TemplateConflictError.
   */
  overwrite?: boolean;
}

export class TemplateConflictError extends Error {
  readonly id: string;
  readonly existingName: string;
  constructor(id: string, existingName: string) {
    super(
      `templates: "${id}" already exists (${JSON.stringify(existingName)}). ` +
        `Creating a template whose name slugifies onto an existing id would destroy it. ` +
        `Send {"id":"${id}","overwrite":true} to update it deliberately, or pick a different name.`,
    );
    this.name = 'TemplateConflictError';
    this.id = id;
    this.existingName = existingName;
  }
}

/**
 * Save a template.
 *
 * The id is derived from `input.id ?? input.name`. That derivation is why this
 * used to be a data-loss route: `POST /api/templates {"name":"Working Agreement",
 * "body":"PWNED"}` slugified onto the seeded `working-agreement` id and
 * overwrote it with HTTP 200 — and `seedTemplates()` skips files that exist, so
 * it never came back. The most likely casualty was the user's actively-evolving
 * "Working Agreement v2".
 *
 * Now: an existing id is a hard conflict unless the caller passes `overwrite`
 * (which only makes sense together with an explicit `id`), and a timestamped
 * `.bak-…` copy is taken before any overwrite so the previous body is always
 * recoverable.
 */
export function saveTemplate(input: SaveTemplateInput): Template {
  const explicitId = typeof input.id === 'string' && input.id.trim().length > 0;
  const id = safeId(input.id ?? input.name);
  ensureDir(templatesDir());
  const file = fileFor(id);
  const existing = readTemplate(id);
  if (existing) {
    if (!input.overwrite || !explicitId) throw new TemplateConflictError(id, existing.name);
    const bak = backupOnce(file);
    if (!bak) throw new Error(`templates: refusing to overwrite ${file} — backup failed`);
  }
  // `source` defaults to whatever the existing template already had (see
  // SaveTemplateInput doc comment) — an unaware UI-edit POST must not
  // silently detach a living doc from its repo file. `source: ''` clears it.
  const resolvedSource = input.source !== undefined ? (input.source.trim() || undefined) : existing?.source;
  writeAtomic(
    file,
    serialize({
      name: input.name,
      defaultMode: input.defaultMode ?? 'append',
      living: input.living ?? false,
      description: input.description ?? '',
      body: input.body,
      source: resolvedSource,
    }),
  );
  const t = readTemplate(id);
  if (!t) throw new Error(`templates: save of ${id} produced no readable file`);
  return t;
}

export function deleteTemplate(id: string): boolean {
  try {
    fs.unlinkSync(fileFor(id));
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------- local conventions */

/**
 * FEAT-039 — per-project local-conventions doc.
 *
 * Path, relative to a project's `hostPath`, that — if present — is injected
 * ALONGSIDE the shared Working Agreement for that project's sessions. This is
 * the routing valve the WA's §L talks about: UNIVERSAL rules belong in the
 * one shared WA (`docs/prompts/WORKING_AGREEMENT.v4.md`, injected for every
 * project); PROJECT-SPECIFIC rules belong here instead, so they don't leak
 * into the shared doc and pollute every other project's sessions.
 */
export const LOCAL_CONVENTIONS_RELPATH = path.join('docs', 'CONVENTIONS.md');

/**
 * Read a project's local-conventions doc and format it as an injectable
 * section, mirroring `boardStateSection()` (src/server/board.ts) in shape:
 * `null` when absent (opt-in — a project with no `docs/CONVENTIONS.md`
 * injects nothing extra), a hard length cap since this competes for the same
 * attention budget as the WA and the live board snapshot.
 *
 * FEAT-039 wiring: `composeInstructions(refs, { hostPath })` folds this
 * section on internally (see below) — a caller that has a project's
 * `hostPath` gets local conventions for free without a second manual fold.
 * The board snapshot (`boardStateSection()`, FEAT-021) is layered separately
 * by the launch call site since it needs a live board read, not a static
 * file:
 *   appendToSystemPrompt(
 *     composeInstructions(refs, { hostPath }).systemPrompt,
 *     boardStateSection(hostPath),
 *   )
 * i.e. shared WA + project-local conventions first (composed together,
 * universal then local), live board state layered last by the caller.
 *
 * BUG-146 — two silent failures fixed here:
 *   (half 2) an UNEDITED onboard scaffold is treated as ABSENT (returns null),
 *     detected by exact match against the shared stub owner, so an empty opt-in
 *     costs zero tokens instead of ~244/turn to say the file exists.
 *   (half 1) MARKED-REGION injection: when the doc delimits an agent-facing
 *     core with `<!-- conventions-inject:start/end -->` (the same shape
 *     routingSection()/responseFormatSection() use), only that region is
 *     injected — the author declares what reaches a session, and the doc's
 *     background/history/evidence stays in the file, uninjected. A doc WITHOUT
 *     markers degrades to the capped full body, never to silence. The marked
 *     region gets a wide cap (delivered whole, like the sibling cores); the
 *     unmarked legacy path keeps the 6000 default.
 *
 * TRUNCATION (only when even the chosen body outgrows the cap): it lands on a
 * MARKDOWN BOUNDARY (last blank line before the limit) so a rule is delivered
 * whole or not at all — never half — and it is LOUD: an explicit notice states
 * how many characters were dropped and names the file to read. Earlier this cap
 * cut mid-word and ended with a bare `…`, silently, which on a live-money
 * project meant a half-delivered safety rule read as a whole one.
 * Unchanged for every doc that fits (the common case): byte-identical output.
 */
// BUG-146 — the author-curated agent-facing region, delimited exactly like
// ROUTING.md's `routing-inject` and RESPONSE_FORMAT.md's `response-format-inject`.
const CONVENTIONS_INJECT_RE =
  /<!--\s*conventions-inject:start\s*-->([\s\S]*?)<!--\s*conventions-inject:end\s*-->/;

export function localConventionsSection(hostPath: string, opts?: { maxChars?: number }): string | null {
  // FEAT-106 — resolved, not the bare legacy relpath: a migrated project's doc
  // lives under `.orchard/`. `convRel` names it host-relative for the footer.
  const file = resolveConventionsFile(hostPath);
  const convRel = path.relative(hostPath, file).split(path.sep).join('/') || LOCAL_CONVENTIONS_RELPATH;
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  if (!raw.trim()) return null;
  // BUG-146 (half 2): an UNEDITED onboard scaffold carries no rules — injecting
  // it spends ~244 tokens every turn to say the file exists. Detect it by exact
  // match against the text onboard writes (both read one shared owner,
  // scripts/lib/conventions-stub.mjs), never a length heuristic. A project that
  // has added even one real rule differs and is NOT treated as a stub.
  if (isUneditedConventionsStub(raw)) return null;

  // BUG-146 (half 1): prefer the author-curated agent-facing region between the
  // `conventions-inject` markers — the same mechanism routingSection()/
  // responseFormatSection() use, so the AUTHOR declares which part reaches a
  // session while background/history/evidence stays in the file, uninjected. A
  // doc WITHOUT markers degrades to the capped full body (today's behaviour),
  // never to silence.
  const marked = CONVENTIONS_INJECT_RE.exec(raw);
  const usingRegion = !!marked;
  // LF-normalise before anything measures or cuts it (BUG-146 round 3, ARCH-006):
  // a CRLF doc otherwise has no `\n\n` paragraph break for the loud-stop boundary
  // search to find, so an over-cap CRLF region hard-sliced mid-rule. For an
  // LF/ASCII doc (the common case) this is a no-op, so output stays byte-identical.
  const body = normalizeLineEndings(usingRegion ? marked![1]! : raw).trim();
  if (!body) return null;

  // The curated region is delivered WHOLE (user decision, 2026-09-29, recorded
  // on BUG-146): the author already excluded the background by placing the
  // `conventions-inject` markers, so every agent-facing rule they kept inside
  // the region reaches the session. The cap on this path is therefore NOT a
  // budget knob — it is a generous (64 KiB) safety stop against a runaway doc
  // only, chosen so it cannot bite any realistic conventions file (this repo's
  // region is ~26k). Should it ever fire, it truncates LOUDLY on a markdown
  // boundary with a visible notice (below), never silently mid-rule. The
  // earlier 26000 value SILENTLY cut this repo's region at the last section
  // (the "separate process, not a subagent" rule), contradicting that decision.
  // The unmarked legacy path keeps the tighter 6000 default it always had.
  //
  // UNIT (BUG-146 round 3): the cap is measured in CHARACTERS (UTF-16 string
  // length) — the SAME unit as every other size this function compares
  // (`full.length`, `body.length`, the notice). It is deliberately NOT bytes: a
  // mixed char/byte comparison was the round-2 inconsistency. 65,536 chars is a
  // generous ceiling; a multibyte region whose BYTES exceed it but whose CHARS
  // do not is still delivered whole, which is the safe direction.
  const maxChars = Math.max(200, opts?.maxChars ?? (usingRegion ? 65536 : 6000));
  const header = [
    '# Project Conventions (local)',
    '',
    `_Auto-injected at launch from ${convRel} (read-only)` +
      (usingRegion
        ? ` — the agent-facing rules region only; background, history and evidence stay in the file (read \`${convRel}\` in full for those). `
        : '. Project-specific rules ') +
      'only — anything universal belongs in the shared Working Agreement instead (see WA §L / ' +
      '`scripts/check-scope.mjs`).',
    '',
  ].join('\n');

  const full = header + body;
  if (full.length <= maxChars) return full;

  // Over the cap. Reserve room for the notice, then cut the BODY at the last
  // safe boundary that fits: a paragraph break first, then a line break, then a
  // word break — only an unbroken single token is ever hard-sliced (BUG-146
  // round 3: a doc with no blank line used to hard-slice mid-word before this
  // cascade). `body` is already LF-normalised above, so `\n\n`/`\n` are found in
  // CRLF docs too.
  const notice = (dropped: number) =>
    `\n\n---\n\n⚠ **TRUNCATED — ${dropped} of ${body.length} characters of ${convRel} are NOT in this ` +
    `prompt.** Only the top of the file is injected. The omitted tail may contain rules that apply to ` +
    `you: READ \`${convRel}\` in full before acting on anything it governs, and do not assume the ` +
    `rules you can see here are all of them._`;
  // Two passes: the notice length depends on `dropped`, which depends on the
  // cut — one re-fit converges because the length only varies by a digit or two.
  let budget = maxChars - header.length - notice(body.length).length;
  const cut = (b: number) => {
    if (b <= 0) return '';
    const slice = body.slice(0, b);
    // Cascade: paragraph break → line break → word break. Each is only used if
    // it keeps more than half the budget, so we never throw away most of the
    // content chasing a boundary; past that, fall through to a finer boundary
    // and finally to a hard slice (a single unbroken token).
    const para = slice.lastIndexOf('\n\n');
    if (para > b * 0.5) return slice.slice(0, para).trimEnd();
    const line = slice.lastIndexOf('\n');
    if (line > b * 0.5) return slice.slice(0, line).trimEnd();
    const word = slice.lastIndexOf(' ');
    if (word > b * 0.5) return slice.slice(0, word).trimEnd();
    return slice.trimEnd();
  };
  let kept = cut(budget);
  budget = maxChars - header.length - notice(body.length - kept.length).length;
  kept = cut(budget);
  return header + kept + notice(body.length - kept.length);
}

/* ------------------------------------------------------- provider routing */

/**
 * FEAT-043 — mixed-provider routing guidance, injected condensed.
 *
 * Canonical doc: ~/projects/methodology/ROUTING.md; this reads the COMMITTED
 * MIRROR (docs/prompts/ROUTING.md, kept current by scripts/sync-methodology.mjs)
 * so a checkout without the methodology repo still works. Same opt-in contract
 * as localConventionsSection(): absent/empty file → null, no section, no error.
 *
 * SIZE DECISION: the full doc is a research dump (~7KB) that would compete
 * with the WA + board snapshot for attention; ROUTING.md delimits its
 * condensed core with `routing-inject` markers (~2.4KB: the top routing rules,
 * availability/budget factors, and the one-line dispatch command), and only
 * that region is injected, under a header pointing at the full doc. Files
 * without markers degrade to the capped full body rather than silently
 * injecting nothing.
 */
export const ROUTING_MIRROR_RELPATH = path.join('docs', 'prompts', 'ROUTING.md');

const ROUTING_INJECT_RE = /<!--\s*routing-inject:start\s*-->([\s\S]*?)<!--\s*routing-inject:end\s*-->/;

/**
 * FEAT-157 — the guide a container project's agent gets about its image: what it
 * owns (its Dockerfile), what Orchard owns (the base release and the Claude CLI
 * layer), and the rules, GENERATED from the tables the enforcing code itself
 * reads (`BUILD_RULES` → the build argv, `LOCKDOWN_RULES` → `docker create`,
 * `RESERVED_ENV_RULES` → the env checks). Nothing here restates a rule: adding a
 * row to a table changes the enforcement and this text together.
 *
 * STATIC on purpose: it rides in the system prompt, which must stay byte-stable
 * across a session's resumes (FEAT-113). What is volatile — which base the
 * container runs and any pending release — is told on the first turn and when it
 * changes (`container-manager.ts` `baseBriefingFor`).
 */
export function containerBuildSection(opts: { imageSource: 'station' | 'dockerfile' | 'custom'; answerCmd?: string | null }): string {
  const envRules = RESERVED_ENV_RULES.map((r) => {
    const names = [...(r.exact ?? []).map((k) => `\`${k}\``), ...(r.prefixes ?? []).map((p) => `\`${p}*\``)];
    return `  - ${names.join(', ')} — ${r.guide}`;
  });
  const lock = LOCKDOWN_RULES.map((r) => `  - \`${r.overrides}\` — ${r.effect}`);
  const build = BUILD_RULES.map((r) => `  - ${r.guide}`);
  const src = opts.imageSource === 'dockerfile'
    ? 'This project builds its image from its own Dockerfile (`settings.container.dockerfile`), on top of its pinned Orchard base.'
    : opts.imageSource === 'custom'
      ? 'This project runs a prebuilt image (`settings.container.image`) that Orchard does not build: base releases are not applied to it and it gets no CLI layer.'
      : 'This project runs Orchard\'s base image directly (no project Dockerfile).';
  return [
    '## Your container image (Orchard)',
    '',
    `${src} Orchard owns the base (numbered releases; this project is pinned to one and is told about newer ones) and the Claude CLI: the CLI is a thin layer Orchard adds on top of whatever the project runs, matching this host's SDK.`,
    '',
    '**Never install or pin the Claude CLI in an image.** Orchard layers the version this host needs on top of your image; one you install is shadowed by it.',
    '',
    '**Building a project Dockerfile:**',
    ...build,
    '',
    '**Ignored at run time** (Orchard sets these when it creates the container; the image does not decide them):',
    ...lock,
    '',
    `**Reserved environment names** — never set these in \`container.env\`, nor with \`ENV\` in an image (an image may set ${IMAGE_ENV_ALLOWED.map((k) => `\`${k}\``).join(' and ')}):`,
    ...envRules,
    '',
    '**Not in the Dockerfile:** GPU, memory, environment, mounts and service sidecars are project settings (`container.gpu`, `container.memoryMb`, `container.env`, `mounts`, `services`).',
    '',
    `**Base updates:** a new release, and which base this container runs, are told to you as a \`[station]\` note on your first turn and when they change. The user answers on the Needs-You rail (Adopt / Defer / Skip; a security release cannot be skipped and is applied at the next launch with no live session).${opts.answerCmd ? ` If the user tells you to act on one: \`${opts.answerCmd} base status\`, then \`${opts.answerCmd} base adopt|defer|skip --rev <rev>\` (this project's own notice only).` : ''}`,
  ].join('\n');
}

/**
 * FEAT-200 — WHEN and HOW a container session asks the user for access its container lacks (an env var such as
 * a host database URL; a port published on this machine's loopback). Injected for CONTAINER sessions only
 * (agent-bridge), and STATIC so the cached system prefix stays byte-stable across resumes (FEAT-113). The
 * names it prints (the inbox env var, the file prefix, the loopback address) are the constants the enforcing
 * code reads, so the instructions cannot drift from the channel.
 */
export function containerAccessSection(): string {
  const dir = `$${ACCESS_DIR_ENV}`;
  return [
    '## Container access (Orchard)',
    '',
    'You run inside this project\'s container. When the work needs something the container cannot reach, and you cannot fix it from inside the container, ask the user with an **access request**. Two kinds exist:',
    `- **env** — a container environment variable, e.g. a URL for a service running on this machine: \`MONGODB_URI=mongodb://host.docker.internal:27017/app\` (\`host.docker.internal\` is this machine as seen from the container). Reserved names (see "Reserved environment names") are refused.`,
    `- **ports** — publish a container port on this machine's loopback so the user can open it, e.g. a dev server on container port 3000 → \`http://${PUBLISH_HOST_IP}:3000\`. Always ${PUBLISH_HOST_IP}, never the network. Host ports below 1024, and a host port another project, container or program already uses, are refused.`,
    '',
    '**When:** only for a real, blocking need: a service on this machine the code must talk to, or a server the user must open. Not for anything you can install or configure inside the container, not speculatively, and not for a secret you could read from a file. One request per need, carrying every change that need takes.',
    '',
    '**How** — write the request under a temporary name, then move it into place:',
    '',
    `    f="${dir}/${ACCESS_FILE_PREFIX}$ORCHARD_SESSION.$(date +%s%N).json"`,
    '    cat > "$f.tmp" <<\'JSON\'',
    '    {"reason": "why, in one or two sentences", "env": {"MONGODB_URI": "mongodb://host.docker.internal:27017/app"}, "ports": [{"containerPort": 3000, "hostPort": 3000}]}',
    '    JSON',
    '    mv "$f.tmp" "$f"; r="${f%.json}.reply"; for i in $(seq 15); do [ -f "$r" ] && break; sleep 1; done; cat "$r"',
    '',
    '`env` and `ports` are each optional; `hostPort` defaults to `containerPort`. The reply says whether it was raised (`"ok": true` and its id) or why it was refused; fix a refusal and write a new file.',
    '',
    '**Then end your turn at once:** say what you asked for and that you are waiting for the user\'s approval. Nothing changes until the user approves it on a card. On approval Orchard rebuilds the container with it once no session in this project is working (it is saved to the project settings once the container has it), then resumes you with `[station] access granted: …, continue`. On rejection you are resumed with `[station] denied: …`. If the approved change cannot be applied (for example the host port was taken in the meantime) you are resumed with `… approved, but could not be applied: <reason>` and nothing changed. If the user edits that setting or cancels the request before it is applied, you are resumed with `… was cancelled: <reason>` and nothing changed. A published port is reached at `127.0.0.1:<host port>` on the host, not `localhost`. You cannot apply or approve an access change yourself: the request is the only path, and changing project settings from a session is refused.',
  ].join('\n');
}

export function routingSection(opts?: { filePath?: string; maxChars?: number }): string | null {
  const file = opts?.filePath ?? path.join(projectRoot(), ROUTING_MIRROR_RELPATH);
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  if (!raw.trim()) return null;
  const marked = ROUTING_INJECT_RE.exec(raw);
  const core = (marked ? marked[1]! : raw).trim();
  if (!core) return null;
  const researched = /researched\s+(\d{4}-\d{2}-\d{2})/.exec(raw)?.[1];
  const maxChars = Math.max(200, opts?.maxChars ?? 4000);
  const parts = [
    '# Provider Routing (mixed Claude + GPT fleet)',
    '',
    `_Auto-injected at launch — the condensed core of ROUTING.md${
      researched ? ` (researched ${researched}; STALE after ~3 months or any major model release — re-verify before trusting)` : ''
    }. Full evidence + dispatch examples: \`${ROUTING_MIRROR_RELPATH}\`. If your harness provides a ` +
      'dispatch runner (Orchard\'s is `npm run dispatch -- --provider openai|anthropic … "task"`), ' +
      'use it to route a whole task to the other provider._',
    '',
    core,
  ];
  let text = parts.join('\n');
  if (text.length > maxChars) text = `${text.slice(0, maxChars - 1).trimEnd()}…`;
  return text;
}

/* ------------------------------------------------- operator-local overlay */

/**
 * FEAT-172 — the per-OPERATOR, never-published overlay.
 *
 * ROUTING.md and the Working Agreement are COMMITTED, public, product-agnostic
 * mirrors (synced from ~/projects/methodology). Facts that are specific to the
 * person running this machine — which provider subscription is abundant vs
 * scarce, that the machine dual-boots two OSes — are load-bearing for a launched
 * session (the orchestrator routes providers by the capacity fact) but MUST NOT
 * live in a published file. They live here instead: a gitignored overlay
 * (`docs/prompts/OPERATOR.local.md`, ignored via `/docs/prompts/*.local.md`) that
 * this function injects as its own section WHEN PRESENT, and that degrades to
 * NOTHING when absent — so an outsider's clean checkout injects a generic,
 * de-personalised routing/WA and no private fact, while this machine's sessions
 * still get the capacity + environment facts they rely on.
 *
 * `OPERATOR.local.md.example` (committed) documents the shape for any operator —
 * including the owner on a fresh clone, where the gitignored real overlay is
 * absent until re-created. Same opt-in contract as routingSection()/
 * localConventionsSection(): absent/empty file → null, no section, no error.
 *
 * The body is delivered WHOLE (the operator authored it; it is small and not a
 * runaway-doc risk) under a generous safety cap, so the capacity fact is never
 * the part silently truncated — the review hazard that a shared budget-knob cap
 * on this path would re-introduce.
 */
export const OPERATOR_LOCAL_RELPATH = path.join('docs', 'prompts', 'OPERATOR.local.md');

export function operatorLocalSection(opts?: { filePath?: string; maxChars?: number }): string | null {
  const file = opts?.filePath ?? path.join(projectRoot(), OPERATOR_LOCAL_RELPATH);
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const body = normalizeLineEndings(raw).trim();
  if (!body) return null;
  const maxChars = Math.max(200, opts?.maxChars ?? 16384);
  const parts = [
    '# Operator-local context (this machine only — never published)',
    '',
    '_Auto-injected at launch from a gitignored operator overlay. It supplies the per-operator ' +
      'facts the public ROUTING.md / Working Agreement deliberately do NOT carry (e.g. which ' +
      'provider is abundant vs scarce, cross-OS specifics). Treat it as authoritative over any ' +
      'generic placeholder in those docs._',
    '',
    body,
  ];
  let text = parts.join('\n');
  if (text.length > maxChars) text = `${text.slice(0, maxChars - 1).trimEnd()}…`;
  return text;
}

/* ----------------------------------------------------- response format */

/**
 * FEAT-084/091 — the response-format instruction, injected condensed.
 *
 * FEAT-091 note: the doc now specifies TWO layers — the `orchard-digest` JSON
 * envelope and the prose blocks (`orchard-answer` / `orchard-notes`). Both live
 * inside the SAME `response-format-inject` marked region, so this function is
 * unchanged in mechanism: one region in, one section out, one flag gating both.
 * A second marker pair was deliberately not added — two independently injectable
 * regions would let a project end up instructed in one layer and not the other,
 * and the whole point of the single flag is that the sides cannot disagree.
 *
 * FEAT-083 shipped the parser/renderer, the per-project `responseDigest.enabled`
 * opt-out, and this convention doc — but nothing TOLD a session to emit the
 * format. `composeInstructions` folded WA → local conventions → routing and
 * stopped there, so the digest only worked when the agent happened to remember
 * it and no other project got it at all. This closes that gap.
 *
 * Same opt-in contract + shape as `routingSection()`/`localConventionsSection()`:
 * absent/empty file → null (no section, no error). `RESPONSE_FORMAT.md` delimits
 * a condensed agent-facing core with `response-format-inject` markers (~1 KB: the
 * envelope rules only, not the human documentation around it); only that region
 * is injected, under a header pointing at the full doc. A file without markers
 * degrades to the capped full body rather than injecting nothing.
 *
 * Unlike routing/conventions this is NOT a mirror of a canonical methodology
 * file — `RESPONSE_FORMAT.md` is a project-local doc (the sync-methodology FILES
 * list carries only the WA + ROUTING), so it is edited here directly.
 *
 * `guidance`, when non-empty, is appended under a `## Project override` subhead
 * inside the section — a short per-project nudge (verbosity/detail/style/when to
 * emit). It is validated (length-capped, control-char-rejected in validate.ts)
 * and can only steer tone; it cannot change the fixed JSON schema, fence name,
 * or the fail-closed fallback.
 */
export const RESPONSE_FORMAT_RELPATH = path.join('docs', 'prompts', 'RESPONSE_FORMAT.md');

const RESPONSE_FORMAT_INJECT_RE =
  /<!--\s*response-format-inject:start\s*-->([\s\S]*?)<!--\s*response-format-inject:end\s*-->/;

export function responseFormatSection(opts?: {
  filePath?: string;
  guidance?: string | null;
  maxChars?: number;
}): string | null {
  const file = opts?.filePath ?? path.join(projectRoot(), RESPONSE_FORMAT_RELPATH);
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  if (!raw.trim()) return null;
  const marked = RESPONSE_FORMAT_INJECT_RE.exec(raw);
  const core = (marked ? marked[1]! : raw).trim();
  if (!core) return null;

  const guidance = typeof opts?.guidance === 'string' ? opts.guidance.trim() : '';
  // FEAT-091 added layer 2 (the prose blocks) to the marked core, roughly doubling
  // it. The cap is raised so the core is delivered WHOLE — a mid-sentence ellipsis
  // in a rules document is worse than the tokens it saves, and a truncated
  // "close the fence" rule would teach exactly the failure it warns about. The
  // doc's own comment holds the core under ~4.6 KB (round 14 added the in-block
  // prose shape); verify:feat-084 pins the composed section at <= 6500, so this
  // leaves real headroom and the core is never truncated mid-rule. Raised from
  // 6000 by FEAT-149 (the re-state-the-handoff-after-cleanup clause, +~197 bytes)
  // so the whole core is still delivered rather than truncated mid-rule. Raised
  // again to 6600 by FEAT-126 (the Questions half): two sentences teaching the
  // `kind:"question"` request + `req=/summary=` answer binding (~160 bytes). The
  // binding is a user-requested new capability that agents will not emit unless
  // it is defaulted into the injected core (the adoption risk the parent names),
  // so paying ~160 bytes here is the trade the ticket decided — still under cap,
  // core delivered whole. Growing past this is a decision, not an accident.
  const maxChars = Math.max(200, opts?.maxChars ?? 6600);
  const parts = [
    // The literal `Response Format (orchard-digest)` is load-bearing: the FEAT-084
    // suite asserts on it to prove the fold landed and landed LAST. Layer 2 is
    // named by extending the heading, not by rewriting it.
    '# Response Format (orchard-digest) + response blocks',
    '',
    `_Auto-injected at launch — the condensed core of ${RESPONSE_FORMAT_RELPATH}. This project has ` +
      'the response format ENABLED. Two layers: lead substantive replies with the `orchard-digest` ' +
      'envelope (the transcript renderer lifts it into a scannable summary), and give every part ' +
      'of the prose a CATEGORY — `orchard-finding` / `orchard-outcome` / `orchard-ask` / ' +
      '`orchard-judgment` / `orchard-status` / `orchard-narration`, with `orchard-uncategorized ' +
      '<label>` when none fits. Anything outside a ' +
      'block still renders as ordinary prose — nothing is ever lost. Full documentation + ' +
      `degradation contract: \`${RESPONSE_FORMAT_RELPATH}\`._`,
    '',
    core,
  ];
  if (guidance) {
    parts.push('', '## Project override', '', guidance);
  }
  let text = parts.join('\n');
  if (text.length > maxChars) text = `${text.slice(0, maxChars - 1).trimEnd()}…`;
  return text;
}

/* --------------------------------------------------------------- composing */

export interface ComposedPrompt {
  /**
   * Ready to hand to Options.systemPrompt.
   * - No `replace` entry  -> `{type:'preset', preset:'claude_code', append}` (the
   *   `--append-system-prompt` semantic), or undefined when nothing applies.
   * - A `replace` entry   -> a plain string (the `--system-prompt` semantic),
   *   which drops the Claude Code preset entirely.
   */
  systemPrompt: string | { type: 'preset'; preset: 'claude_code'; append: string } | undefined;
  /** Ids actually used, in the order they landed in the prompt. */
  appliedIds: string[];
  /** Ids dropped because a later `replace` superseded them. */
  supersededIds: string[];
  missingIds: string[];
  mode: 'none' | 'append' | 'replace';
  /**
   * FEAT-132 — a per-source breakdown of what actually landed, in injection
   * order, WITH each section's body and a truncation flag. The composer is the
   * owner of this fact (ARCH-010): it assembles the prompt, so it — not a later
   * reader parsing the concatenated string — records which sources applied, which
   * were missing, and which were cut to fit their cap (BUG-146 truncation, which
   * is otherwise silent to everything but a human reading the injected text). The
   * `systemPrompt` string is unchanged by this field's presence — it is purely
   * additive metadata a session-configuration record persists.
   */
  sources: ComposedSource[];
}

/** FEAT-132 — one injected section, with its body and status. */
export interface ComposedSource {
  id: string;
  label: string;
  status: 'applied' | 'truncated' | 'missing' | 'superseded';
  chars: number;
  droppedChars?: number;
  body: string;
}

/**
 * Compose an ordered instruction stack.
 * A `replace` entry supersedes everything above it; entries below it append.
 *
 * FEAT-039: when `opts.hostPath` is given, this also folds in that project's
 * local-conventions doc (`localConventionsSection()`, above) after the
 * refs-derived stack — so a session for a project with `docs/CONVENTIONS.md`
 * gets its project-specific rules layered on top of whatever universal
 * Working Agreement `refs` selected, with no separate manual fold required at
 * the call site. A project with no such doc gets exactly the same output as
 * before this option existed (no empty section, no mode change).
 */
export function composeInstructions(
  refs: InstructionRef[],
  opts?: {
    hostPath?: string;
    /**
     * FEAT-043 opt-in: fold the condensed provider-routing section
     * (`routingSection()`) after everything else. `true` reads the repo's
     * committed mirror (docs/prompts/ROUTING.md); a string is an explicit
     * file path (the verification seam). Absent/empty file → byte-identical
     * output, exactly like the local-conventions fold. The session launch
     * path (agent-bridge) passes `routing: true`.
     */
    routing?: boolean | string;
    /**
     * FEAT-172 opt-in: fold the operator-local overlay section
     * (`operatorLocalSection()`) after routing. `true` reads the gitignored
     * repo overlay (docs/prompts/OPERATOR.local.md); a string is an explicit
     * file path (the verification seam). Absent/empty file → byte-identical
     * output. The session launch path (agent-bridge) passes `operatorLocal: true`.
     */
    operatorLocal?: boolean | string;
    /**
     * FEAT-084 opt-in: fold the condensed response-format section
     * (`responseFormatSection()`) LAST, after routing. Shapes:
     *   - `false`/absent → nothing injected, byte-identical output (a project
     *     with the digest OFF must neither be instructed nor waste tokens).
     *   - `true` → read the repo's committed doc (docs/prompts/RESPONSE_FORMAT.md).
     *   - `{ guidance, filePath }` → the launch path passes the project's
     *     `responseDigest.guidance`; `filePath` is the verification seam.
     * Gated at the launch site (agent-bridge) on the SAME `responseDigest.enabled`
     * flag the transcript renderer reads, so the two sides can't disagree.
     */
    responseFormat?: boolean | string | { guidance?: string | null; filePath?: string };
  },
): ComposedPrompt {
  const missingIds: string[] = [];
  const resolved: { id: string; mode: TemplateMode; body: string; name: string }[] = [];
  for (const ref of refs) {
    if (ref.enabled === false) continue;
    const t = readTemplate(ref.templateId);
    if (!t) {
      missingIds.push(ref.templateId);
      continue;
    }
    resolved.push({ id: t.id, mode: ref.mode ?? t.defaultMode, body: t.body.trim(), name: t.name });
  }

  let lastReplace = -1;
  for (let i = 0; i < resolved.length; i++) if (resolved[i]!.mode === 'replace') lastReplace = i;

  const supersededIds = lastReplace >= 0 ? resolved.slice(0, lastReplace).map((r) => r.id) : [];
  const kept = lastReplace >= 0 ? resolved.slice(lastReplace) : resolved;

  const section = (r: { name: string; body: string }) => `# ${r.name}\n\n${r.body}`;
  const appliedIds = kept.map((r) => r.id);

  // FEAT-132 — the per-source breakdown, built in injection order alongside the
  // prompt itself so the record reflects EXACTLY what was composed. `sources` is
  // one array reference shared into `result`; the folds below push onto it.
  const sources: ComposedSource[] = [];
  for (const r of kept) {
    const body = section(r);
    sources.push({ id: r.id, label: r.name, status: 'applied', chars: body.length, body });
  }
  if (lastReplace >= 0) {
    for (const r of resolved.slice(0, lastReplace)) {
      const body = section(r);
      sources.push({ id: r.id, label: r.name, status: 'superseded', chars: body.length, body });
    }
  }
  for (const id of missingIds) {
    sources.push({ id, label: id, status: 'missing', chars: 0, body: '' });
  }

  let result: ComposedPrompt;
  if (kept.length === 0) {
    result = { systemPrompt: undefined, appliedIds: [], supersededIds, missingIds, mode: 'none', sources };
  } else if (lastReplace >= 0) {
    result = {
      systemPrompt: kept.map(section).join('\n\n---\n\n'),
      appliedIds,
      supersededIds,
      missingIds,
      mode: 'replace',
      sources,
    };
  } else {
    result = {
      systemPrompt: { type: 'preset', preset: 'claude_code', append: kept.map(section).join('\n\n---\n\n') },
      appliedIds,
      supersededIds,
      missingIds,
      mode: 'append',
      sources,
    };
  }

  // FEAT-132 — record one folded section as a source. Truncation is detected
  // from the injected TEXT the section builder returned, at the one place that
  // assembles the prompt: the local-conventions builder emits a loud
  // `⚠ **TRUNCATED — N of M …` notice (BUG-146), and routing/response-format cap
  // with a trailing ellipsis. This is the composer reading its own output, not a
  // second reader re-deriving it downstream.
  const pushSource = (id: string, label: string, text: string) => {
    const m = /TRUNCATED — (\d+) of/.exec(text);
    const truncated = !!m || text.endsWith('…');
    sources.push({
      id,
      label,
      status: truncated ? 'truncated' : 'applied',
      chars: text.length,
      ...(m ? { droppedChars: Number(m[1]) } : {}),
      body: text,
    });
  };

  const hostPath = opts?.hostPath;
  const localSection = hostPath ? localConventionsSection(hostPath) : null;
  if (localSection) {
    pushSource('local-conventions', 'Conventions', localSection);
    result = {
      ...result,
      systemPrompt: appendToSystemPrompt(result.systemPrompt, localSection),
      appliedIds: [...result.appliedIds, 'local-conventions'],
      // A `none` result (no refs applied) that now carries local conventions is
      // effectively an append — keep `mode` consistent with what `systemPrompt`
      // actually is (a preset+append object), same shape callers already handle.
      mode: result.mode === 'none' ? 'append' : result.mode,
    };
  }

  // FEAT-043: provider-routing fold, last (universal WA → project-local →
  // routing guidance). Opt-in per the `routing` option doc above; a missing
  // mirror file injects nothing and the output stays byte-identical.
  const routingOpt = opts?.routing;
  const routingSec = routingOpt
    ? routingSection(typeof routingOpt === 'string' ? { filePath: routingOpt } : undefined)
    : null;
  if (routingSec) {
    pushSource('provider-routing', 'Routing', routingSec);
    result = {
      ...result,
      systemPrompt: appendToSystemPrompt(result.systemPrompt, routingSec),
      appliedIds: [...result.appliedIds, 'provider-routing'],
      mode: result.mode === 'none' ? 'append' : result.mode,
    };
  }

  // FEAT-172: operator-local overlay fold, after routing (WA → project-local →
  // routing → operator-local → response format). Opt-in per the `operatorLocal`
  // option doc above; a missing/empty overlay injects nothing and the output
  // stays byte-identical — the clean-checkout / outsider path.
  const operatorLocalOpt = opts?.operatorLocal;
  const operatorLocalSec = operatorLocalOpt
    ? operatorLocalSection(typeof operatorLocalOpt === 'string' ? { filePath: operatorLocalOpt } : undefined)
    : null;
  if (operatorLocalSec) {
    pushSource('operator-local', 'Operator-local', operatorLocalSec);
    result = {
      ...result,
      systemPrompt: appendToSystemPrompt(result.systemPrompt, operatorLocalSec),
      appliedIds: [...result.appliedIds, 'operator-local'],
      mode: result.mode === 'none' ? 'append' : result.mode,
    };
  }

  // FEAT-084: response-format fold, LAST of all (WA → project-local → routing →
  // operator-local → response format). Opt-in per the `responseFormat` option doc above; `false`
  // or a missing/empty doc injects nothing and the output stays byte-identical.
  const rfOpt = opts?.responseFormat;
  const rfSec = rfOpt
    ? responseFormatSection(
        typeof rfOpt === 'string'
          ? { filePath: rfOpt }
          : typeof rfOpt === 'object'
            ? { filePath: rfOpt.filePath, guidance: rfOpt.guidance }
            : undefined,
      )
    : null;
  if (rfSec) {
    pushSource('response-format', 'Response format', rfSec);
    result = {
      ...result,
      systemPrompt: appendToSystemPrompt(result.systemPrompt, rfSec),
      appliedIds: [...result.appliedIds, 'response-format'],
      mode: result.mode === 'none' ? 'append' : result.mode,
    };
  }
  return result;
}

/**
 * Fold an extra section onto an already-composed system prompt WITHOUT
 * clobbering it (FEAT-021). Mirrors the three shapes `ComposedPrompt.systemPrompt`
 * can take:
 *   - a plain string (`replace` semantic) → append below a rule.
 *   - a `{preset, append}` object (`append` semantic) → extend its `append`.
 *   - `undefined` (nothing composed) → become a preset that only appends `extra`.
 * An empty/whitespace `extra` is a no-op (returns the prompt unchanged), so a
 * board-less project injects nothing. Used by both the session launcher
 * (agent-bridge) and the FEAT-021 verify, so the verified path is the real one.
 */
export function appendToSystemPrompt(
  sp: ComposedPrompt['systemPrompt'],
  extra: string | null | undefined,
): ComposedPrompt['systemPrompt'] {
  if (!extra || !extra.trim()) return sp;
  if (typeof sp === 'string') return `${sp}\n\n---\n\n${extra}`;
  if (sp) return { ...sp, append: `${sp.append}\n\n---\n\n${extra}` };
  return { type: 'preset', preset: 'claude_code', append: extra };
}

/* ------------------------------------------------------------------ seeding */

/**
 * Idempotent: seeds the two working-agreement docs if their files are absent,
 * and — FEAT-096 — REFRESHES the stored body of an already-seeded, still-
 * source-backed seed when the source file has moved on (returned in
 * `refreshed`). A template a user has detached or re-pointed is never rewritten;
 * an unchanged body is a no-op (no write, no mtime churn); an unreadable source
 * degrades to the stored copy for an existing template rather than throwing.
 *
 * FEAT-027: each seed now records `source` (relative to projectRoot()) in the
 * saved template's frontmatter, so readTemplate() resolves its body from the
 * repo file at read time instead of the one-shot copy taken here — editing
 * `docs/prompts/WORKING_AGREEMENT*.md` propagates with no re-seed/re-POST.
 * An already-seeded install from before FEAT-027 doesn't need re-seeding
 * either: readTemplate()'s DEFAULT_SEED_SOURCES fallback adopts the same
 * default path for these two known ids even when the stored file predates
 * the `source:` line.
 *
 * FEAT-024: also seeds four opt-in "workflow pattern" templates — reusable
 * dispatch SHAPES harvested from real projects (recursive manager→sub-agent
 * trees, an index-table router, a raw+curated memory split, a go/no-go
 * pre-flight gate). Unlike the two Working Agreement docs above, nothing
 * auto-references these — a project only gets one in its system prompt if it
 * explicitly adds it to its InstructionRef list, exactly like any other
 * template a user creates. They exist here purely so a new project can pick
 * a proven shape off the shelf instead of reinventing it.
 */
export function seedTemplates(): { seeded: string[]; skipped: string[]; refreshed: string[] } {
  const seeded: string[] = [];
  const skipped: string[] = [];
  const refreshed: string[] = [];
  // BUG-182: no seed carries its own path. The doc each id is read from is
  // declared once in seed-sources.mjs and resolved below via seedSourceAbs(),
  // which throws BY NAME for an id nobody declared — so a new seed cannot
  // quietly introduce a boot-required file the clean room has never heard of.
  const seeds: (SaveTemplateInput & { id: string })[] = [
    {
      id: 'working-agreement',
      name: 'Working Agreement',
      defaultMode: 'append',
      living: false,
      description: 'Stable base: build to production confidence; verification is the deliverable.',
      body: '',
    },
    {
      id: 'working-agreement-v2',
      name: 'Working Agreement v2',
      defaultMode: 'append',
      living: true,
      description: 'Living copy — appended to whenever a preference or failure mode shows up in practice.',
      body: '',
    },
    {
      id: 'working-agreement-v3',
      name: 'Working Agreement v3 (condensed)',
      defaultMode: 'append',
      living: true,
      description: 'Standalone condensed default; preserves the universal working contract at lower context cost.',
      body: '',
    },
    {
      id: 'working-agreement-v4',
      name: 'Working Agreement v4',
      defaultMode: 'append',
      living: true,
      description: 'Standalone default; supersedes v1/v2/v3 — the full universal working contract, deduplicated, with stable section anchors.',
      body: '',
    },
    {
      id: 'pattern-manager-subagent-tree',
      name: 'Pattern: Manager→Sub-agent Tree',
      defaultMode: 'append',
      living: false,
      description:
        'For big jobs that split into a few distinct areas (security, performance, docs…): put one ' +
        'manager agent over each area, let it run its own helpers, and the top orchestrator reads only ' +
        "each manager's summary. Use when the work has several domains too complex to fan out flat.",
      body: '',
    },
    {
      id: 'pattern-index-table-router',
      name: 'Pattern: Index-table Router',
      defaultMode: 'append',
      living: false,
      description:
        'Keep a growing pile of docs manageable: the root file is just a table of links to per-topic ' +
        'files, so it never bloats and readers load only the topic they need. Use when notes/playbooks ' +
        'keep piling up and one flat doc would get too big to read.',
      body: '',
    },
    {
      id: 'pattern-raw-curated-memory-split',
      name: 'Pattern: Raw + Curated Memory Split',
      defaultMode: 'append',
      living: false,
      description:
        'Keep two notes per topic: an append-only raw log of everything as it happens, plus a short ' +
        'summary you rewrite as understanding changes. Readers use the summary; the raw log is insurance ' +
        'if the summary is ever wrong. Use when observations pile up faster than you can digest them.',
      body: '',
    },
    {
      id: 'pattern-go-no-go-preflight',
      name: 'Pattern: Go/No-go Pre-flight Gate',
      defaultMode: 'append',
      living: false,
      description:
        'A short yes/no checklist an agent must fully pass before it starts — any failed item stops it ' +
        'cold. Use when starting in the wrong state (wrong branch, a job already done, a resource still ' +
        'in use) is costly to unwind and the things to check are a clear finite list.',
      body: '',
    },
  ];
  for (const s of seeds) {
    const id = safeId(s.id!);
    // Resolved OUTSIDE the refresh branch's catch-all below: an undeclared seed
    // path is a programming error that must surface by name, never be swallowed
    // by the fail-open refresh path.
    const sourceAbs = seedSourceAbs(s.id);
    const file = fileFor(id);
    if (fs.existsSync(file)) {
      // FEAT-096: an already-seeded, source-backed template is no longer frozen
      // forever. Refresh its STORED body from the source file it is (still)
      // pointed at — but only when it is unambiguously THIS seed's own file, so
      // a user who detached (`source` cleared) or re-pointed the template is
      // never overwritten.
      //
      // The match is decided on the RESOLVED source (readTemplate().source),
      // which folds in the DEFAULT_SEED_SOURCES read-through migration: the two
      // pre-FEAT-027 Working Agreement seeds carry NO `source:` line on disk yet
      // still resolve to their canonical repo path, and those must refresh too.
      // A consequence of that same migration: for the two WA ids specifically,
      // a deliberately-cleared `source:` re-adopts the default and so still
      // matches here — but the read-through already serves the source body for
      // those ids regardless, so aligning the stored body changes nothing a
      // session ever sees. For every non-WA id (the four patterns) a cleared or
      // re-pointed source is honored exactly.
      try {
        const existing = readTemplate(id);
        if (!existing || !existing.source) {
          skipped.push(id); // detached / not source-backed — leave it alone
          continue;
        }
        const resolved = resolveSourcePath(existing.source);
        if (!resolved || resolved !== sourceAbs) {
          skipped.push(id); // re-pointed at a different source — leave it alone
          continue;
        }
        if (existing.sourceMissing) {
          skipped.push(id); // source unreadable — fail open, keep the stored copy
          continue;
        }
        // `existing.body` is the fresh read-through source body. Rebuild the file
        // preserving the curated frontmatter verbatim (including the literal
        // `source:` line, or its absence for the pre-FEAT-027 WA seeds) and swap
        // in the new body. Comparing the fully-serialized candidate against the
        // current file is the churn-free no-op test: identical bytes → no write,
        // no mtime bump; and it is self-consistent (a refreshed file re-serializes
        // to itself, so it never churns on the next call).
        const raw = fs.readFileSync(file, 'utf8');
        const { meta } = parseFrontmatter(raw);
        const candidate = serialize({
          name: meta.name || id,
          defaultMode: meta.defaultMode === 'replace' ? 'replace' : 'append',
          living: meta.living === 'true',
          description: meta.description ?? '',
          body: existing.body,
          source: meta.source && meta.source.trim() ? meta.source.trim() : undefined,
        });
        if (candidate === raw) {
          skipped.push(id); // stored body already current — nothing to do
          continue;
        }
        writeAtomic(file, candidate);
        refreshed.push(id);
      } catch {
        // Any unexpected error refreshing an EXISTING template degrades to the
        // stored copy rather than taking down a server boot — fail open.
        skipped.push(id);
      }
      continue;
    }
    let body: string;
    try {
      body = fs.readFileSync(sourceAbs, 'utf8');
    } catch (err) {
      throw new Error(`seedTemplates: cannot read seed source ${sourceAbs}: ${(err as Error).message}`);
    }
    saveTemplate({ ...s, body, source: path.relative(projectRoot(), sourceAbs) });
    seeded.push(id);
  }
  return { seeded, skipped, refreshed };
}
