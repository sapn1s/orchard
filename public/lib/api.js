/**
 * Thin JSON client for the station server.
 *
 * Two things this file exists to absorb:
 *  - routes a parallel workstream is still landing (container control). A 404
 *    here is a *known* state, not a crash: callers get {missing:true}.
 *  - the settings PATCH shape. The registry currently takes a partial Project
 *    ({isolation, settings:{...}}); the agreed contract is a flat partial. We
 *    send nested, verify the echo, and retry flat if the echo says it didn't
 *    land — so whichever shape the server ends up speaking, the UI works.
 */

/**
 * FEAT-196 — the per-device pairing token for a trusted REMOTE device (phone over
 * Tailscale), so the user can grant agent git-write from it. Captured ONCE from the URL
 * fragment `#pair=<token>` (a fragment is never sent to the server, so the token stays out
 * of request logs/referrers), stored in localStorage, and attached as x-orchard-pairing on
 * every request. On the desktop (localhost) no token is set and nothing changes.
 */
const PAIR_KEY = 'orchard.pairing';
(function capturePairingToken() {
  try {
    // Parse the fragment as `key=value&…` segments. Take the token, then drop EVERY `pair=…`
    // segment and rebuild the fragment — prepending `#` only when something is left, so a
    // residual can never glue onto location.search and become a server-visible query param
    // (independent-verify run 01a17ef9 BROKEN: `#pair=T&pair=T` leaked a token to the server).
    const raw = (location.hash || '').replace(/^#/, '');
    const m = /(?:^|&)pair=([0-9a-f]{64})(?=$|&)/.exec(raw);
    if (!m) return;
    localStorage.setItem(PAIR_KEY, m[1]);
    const rest = raw.split('&').filter((seg) => !/^pair=[0-9a-f]{64}$/.test(seg)).join('&');
    history.replaceState(null, '', location.pathname + location.search + (rest ? `#${rest}` : ''));
  } catch { /* no localStorage / malformed — ignore */ }
})();
function pairingToken() {
  try { return localStorage.getItem(PAIR_KEY); } catch { return null; }
}
export function hasPairingToken() { return !!pairingToken(); }

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.missing = status === 404;
    /** Parsed response body — 409s carry the candidate dirs here. */
    this.body = body ?? null;
  }
}

export async function api(path, init) {
  let res;
  try {
    const pairing = pairingToken();
    res = await fetch(path, {
      ...init,
      headers: { 'content-type': 'application/json', ...(pairing ? { 'x-orchard-pairing': pairing } : {}), ...(init?.headers ?? {}) },
    });
  } catch (err) {
    throw new ApiError(`server unreachable (${err.message})`, 0);
  }
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(`non-JSON response (HTTP ${res.status})`, res.status);
  }
  if (!res.ok) throw new ApiError(body.error || `HTTP ${res.status}`, res.status, body);
  return body;
}

/** Resolves to null instead of throwing when the route does not exist yet. */
export async function optional(path, init) {
  try {
    return await api(path, init);
  } catch (err) {
    if (err instanceof ApiError && err.missing) return null;
    throw err;
  }
}

/*
 * FEAT-202 — explicit conditional GET for the hot rail polls (board,
 * agent-outcomes, lanes-pending, processes-summary). Those bodies are
 * byte-identical across the ~95%+ of polls where nothing changed, so the server
 * tags each with a strong ETag and answers 304 (empty body) when the body is
 * unchanged. We revalidate OURSELVES rather than lean on the browser's HTTP
 * cache: measured on Chromium, fetch() does not auto-revalidate a
 * `Cache-Control: no-cache` response (it stores only `max-age>0` and then serves
 * it stale WITHOUT sending If-None-Match), so an unchanged poll would otherwise
 * re-download the full payload every time. Here we remember the last ETag +
 * parsed body per URL, send `If-None-Match`, and on a 304 return the remembered
 * body — so an unchanged poll transfers ~0 body bytes. `cache:'no-store'` keeps
 * the browser's own cache out of the loop so our validator is the only one.
 *
 * Correctness note: freshness is UNCHANGED. A 304 is returned only when the
 * server's hash of the current body matches what we last saw, so a changed body
 * always comes back as a full 200 on the very next poll.
 */
const etagStore = new Map(); // url -> { etag, body }
export async function conditionalGet(path) {
  const prev = etagStore.get(path);
  let res;
  try {
    const pairing = pairingToken();
    res = await fetch(path, {
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        ...(pairing ? { 'x-orchard-pairing': pairing } : {}),
        ...(prev ? { 'if-none-match': prev.etag } : {}),
      },
    });
  } catch (err) {
    throw new ApiError(`server unreachable (${err.message})`, 0);
  }
  if (res.status === 304 && prev) return structuredClone(prev.body);
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(`non-JSON response (HTTP ${res.status})`, res.status);
  }
  if (!res.ok) throw new ApiError(body.error || `HTTP ${res.status}`, res.status, body);
  const etag = res.headers.get('etag');
  if (etag) etagStore.set(path, { etag, body: structuredClone(body) });
  else etagStore.delete(path);
  return body;
}

/** Conditional GET that resolves to null (instead of throwing) on a 404 — the
 *  `optional` contract, for a route an older server may not have. */
export async function conditionalOptional(path) {
  try {
    return await conditionalGet(path);
  } catch (err) {
    if (err instanceof ApiError && err.missing) return null;
    throw err;
  }
}

/* ------------------------------------------------------------- projects */

export const listProjects = () => api('/api/projects').then((r) => r.projects);
export const getProject = (id) => api(`/api/projects/${encodeURIComponent(id)}`).then((r) => r.project);
export const scanProjects = () => api('/api/projects/scan').then((r) => r.suggestions);
/**
 * Create a project. FEAT-089: `applyMethod` (default true) auto-applies the
 * full method (board, Working Agreement, format hook, gate) to the target repo
 * on add; pass `false` to add it untouched (browse-history only). Returns the
 * full server payload ({ project, method }) so the caller can report exactly
 * what was scaffolded — never leave the side effect for the user to discover.
 */
export const createProject = (hostPath, name, { applyMethod = true } = {}) =>
  api('/api/projects', { method: 'POST', body: JSON.stringify({ hostPath, name, applyMethod }) });
/**
 * FEAT-059 — get-or-create the Orchard-owned scratch project (creates its
 * directory + registry row on first call, on demand). Called by the global
 * "New session" button; per-project "+" buttons never call this.
 */
export const ensureScratchProject = () =>
  api('/api/projects/scratch/ensure', { method: 'POST' }).then((r) => r.project);
/*
 * FEAT-199 — the session list, optionally paginated. With no opts it returns the
 * whole list (unchanged). `{ limit, cursor }` asks for the recency-ordered page
 * of `limit` rows after the opaque keyset `cursor` (the first page when cursor
 * is absent) plus a `page: { total, hasMore, cursor }` field, so a cold load
 * parses only the first page's files instead of sampling every file in the
 * store, and a delete/insert between page fetches can't skip or double a row.
 * `{ session }` resolves one row by id for an off-page deep link.
 */
export const projectSessions = (id, opts = {}) => {
  const qs = new URLSearchParams();
  if (opts.session) qs.set('session', opts.session);
  else if (opts.limit != null) {
    qs.set('limit', String(opts.limit));
    if (opts.cursor) qs.set('cursor', String(opts.cursor));
    // FEAT-199 (r8) — the client's high-water mark (newest row it has seen),
    // so the server also returns rows bumped above it since paging began (an
    // external append that fired no live tick). See loadMoreSessions.
    if (opts.since) qs.set('since', String(opts.since));
  }
  const q = qs.toString();
  return api(`/api/projects/${encodeURIComponent(id)}/sessions${q ? `?${q}` : ''}`);
};
/**
 * BUG-138 — directories this project might have been renamed to. Read-only and
 * decides nothing: each candidate carries its own `confidence`, and `cannotDecide`
 * says in words why Orchard will not pick for you when it will not.
 */
export const repointCandidates = (id) => api(`/api/projects/${encodeURIComponent(id)}/repoint-candidates`);
/**
 * BUG-138 — point a project at a new directory, following a rename. Distinct
 * from `patchProject` because the reply carries `pathChange` (what the repoint
 * did, and how many sessions came with it) and that report must not be dropped:
 * "your history survived" is the whole reason the user is here.
 */
export const repointProject = (id, hostPath) =>
  api(`/api/projects/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ hostPath }) });
/** Directory listing for the add-project browser. */
export const listDirs = (p) => api(`/api/fs/dirs${p ? `?${new URLSearchParams({ path: p })}` : ''}`);

/**
 * Patch a project. `patch` is expressed in the flat contract shape
 * ({isolation, model, mounts, ...}); we translate to the nested registry shape
 * and fall back to flat if the server does not echo the change back.
 */
const TOP_LEVEL = new Set(['name', 'isolation', 'hostPath']);

export async function patchProject(id, patch) {
  const nested = {};
  const settings = {};
  for (const [k, v] of Object.entries(patch)) {
    if (TOP_LEVEL.has(k)) nested[k] = v;
    else settings[k] = v;
  }
  if (Object.keys(settings).length) nested.settings = settings;

  const url = `/api/projects/${encodeURIComponent(id)}`;
  const first = await api(url, { method: 'PATCH', body: JSON.stringify(nested) });
  const p = first.project;
  if (echoed(p, patch)) return p;

  // The server speaks the flat contract — resend that way and verify again.
  const second = await api(url, { method: 'PATCH', body: JSON.stringify(patch) });
  const q = second.project;
  if (!echoed(q, patch)) {
    throw new ApiError(
      `settings did not persist: ${Object.keys(patch).join(', ')} — server accepted the PATCH but echoed back the old values`,
      200,
    );
  }
  return q;
}

function echoed(project, patch) {
  if (!project) return false;
  const s = project.settings ?? {};
  return Object.entries(patch).every(([k, v]) => {
    const got = TOP_LEVEL.has(k) ? project[k] : (k in s ? s[k] : project[k]);
    return covers(got, v);
  });
}

/**
 * Subset-aware persist check: is every field the client SENT present-and-equal
 * in the server's echo? The server legitimately default-fills settings, so a
 * partial patch (e.g. {playwright:true} on a project with no stored `tools`) is
 * echoed back as a defaults-filled SUPERSET ({serena:true,playwright:true}).
 * That is a SUCCESSFUL save — the sent field persisted — so extra sibling keys
 * the server ADDED (that the client never sent) must be ignored. This recurses
 * into nested settings objects (tools/browser/snapshots/container) with the same
 * rule: only the SENT leaf keys must match; server-added siblings are ignored.
 *
 * `got` is the server's echo, `sent` is what the client PUT.
 *
 * A genuinely-wrong persist — the server echoing a DIFFERENT value for a key the
 * client actually SENT — is NOT a subset match and still returns false, so real
 * "did not persist" failures are still caught. Arrays are compared exactly (a
 * sent array is a whole leaf value, not a bag with optional extras).
 */
function covers(got, sent) {
  if (same(got, sent)) return true;
  if (sent == null) return got == null;
  // A sent array must match exactly — no subset/superset semantics for arrays.
  if (Array.isArray(sent) || Array.isArray(got)) return same(got, sent);
  if (typeof sent === 'object' && typeof got === 'object' && got != null) {
    return Object.keys(sent)
      .filter((k) => sent[k] !== undefined)
      .every((k) => k in got && covers(got[k], sent[k]));
  }
  // Scalars that were not === (via same above), or a shape mismatch (sent object
  // vs echoed scalar/null) — a real disagreement on a sent field.
  return false;
}

/**
 * Structural equality, order-insensitive on object keys.
 * JSON.stringify comparison was wrong here: the server re-serialises objects
 * with its own key order, which made a perfectly applied PATCH look rejected.
 */
function same(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => same(x, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => k in b && same(a[k], b[k]));
  }
  return false;
}

/* ------------------------------------------------- session row operations */
/*
 * Rename / pin / delete for a single session, driven by the sidebar's context
 * menu. Two rules shape everything here:
 *
 *  1. NOTHING is inferred from the title text. Whether a session was renamed is
 *     read only from an explicit server field; guessing "this looks custom"
 *     would put a marker on rows the user never touched.
 *  2. The RESPONSE is never treated as proof. These routes were landing in a
 *     parallel workstream with an unsettled body shape, so the caller re-reads
 *     the session list and checks the change is really there before showing it.
 *     A 200 with an unrecognised body must not become a green checkmark.
 */

const sessPath = (id) => `/api/sessions/${encodeURIComponent(id)}`;
const withDirQ = (path, dir, extra) => {
  const q = new URLSearchParams(extra ?? {});
  if (dir) q.set('dir', dir);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
};

/** Pinned, from an explicit field only. Every plausible spelling, no guessing. */
export function pinnedOf(s) {
  if (!s || typeof s !== 'object') return false;
  return s.pinned === true || s.isPinned === true
    || (typeof s.pinnedAt === 'string' && s.pinnedAt !== '');
}

/** FEAT-168 — CLOSED (done), from an explicit server field only. No guessing. */
export function closedOf(s) {
  if (!s || typeof s !== 'object') return false;
  // Round 4: ONLY the server's `closed` field. It is Orchard's own label, not a
  // transcript tag, so a session whose tag happens to be "closed" is not closed.
  return s.closed === true;
}

/** Title set by the user rather than generated. Explicit fields only. */
export function renamedOf(s) {
  if (!s || typeof s !== 'object') return false;
  return s.titleSource === 'custom' || s.titleSource === 'user'
    || s.titleIsCustom === true || s.renamed === true || s.hasCustomTitle === true
    || (typeof s.customTitle === 'string' && s.customTitle !== '');
}

/** The generated title a rename replaced, when the server keeps one. */
export function autoTitleOf(s) {
  for (const k of ['autoTitle', 'generatedTitle', 'originalTitle', 'defaultTitle']) {
    if (typeof s?.[k] === 'string' && s[k]) return s[k];
  }
  return null;
}

export const renameSession = (sessionId, dir, title, { force = false } = {}) =>
  api(withDirQ(sessPath(sessionId), dir, force ? { force: '1' } : {}), {
    method: 'PATCH',
    body: JSON.stringify(dir ? { title, dir } : { title }),
  });

/**
 * Pin/unpin. The server workstream offered two contracts — a dedicated
 * `/pin` sub-route or a field on the session PATCH — and had not said which
 * would ship. A 404 on the sub-route is therefore not an error: it is the
 * other contract, so we fall through to it rather than reporting failure.
 */
export async function setPinned(sessionId, dir, pinned, { force = false } = {}) {
  const extra = force ? { force: '1' } : {};
  try {
    return await api(withDirQ(`${sessPath(sessionId)}/pin`, dir, extra), {
      method: pinned ? 'POST' : 'DELETE',
      body: JSON.stringify(dir ? { dir, pinned } : { pinned }),
    });
  } catch (err) {
    if (!(err instanceof ApiError) || !err.missing) throw err;
    return api(withDirQ(sessPath(sessionId), dir, extra), {
      method: 'PATCH',
      body: JSON.stringify(dir ? { pinned, dir } : { pinned }),
    });
  }
}

/**
 * FEAT-168 — close/reopen. Same shape as setPinned: a dedicated `/close`
 * sub-route (POST close, DELETE reopen), falling back to PATCH {closed} when an
 * older server has no such route (a 404 is the other contract, not an error).
 * No force option: the label is Orchard's own store, never the transcript tag.
 */
export async function setClosed(sessionId, dir, closed) {
  const extra = {};
  try {
    return await api(withDirQ(`${sessPath(sessionId)}/close`, dir, extra), {
      method: closed ? 'POST' : 'DELETE',
      body: JSON.stringify(dir ? { dir, closed } : { closed }),
    });
  } catch (err) {
    if (!(err instanceof ApiError) || !err.missing) throw err;
    return api(withDirQ(sessPath(sessionId), dir, extra), {
      method: 'PATCH',
      body: JSON.stringify(dir ? { closed, dir } : { closed }),
    });
  }
}

/**
 * Delete. Deliberately NOT a bare DELETE: the session id is echoed back as an
 * explicit confirmation, in the query and the body, so a route that requires
 * either shape is satisfied and a route that requires neither is unharmed.
 * A 409 (the session is being written right now) is handed back intact.
 */
export async function deleteSession(sessionId, dir) {
  const url = withDirQ(sessPath(sessionId), dir, { confirm: sessionId });
  try {
    const r = await api(url, {
      method: 'DELETE',
      body: JSON.stringify({ confirm: sessionId, sessionId, ...(dir ? { dir } : {}) }),
    });
    return { ok: true, result: r ?? {} };
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.missing) return null;
    if (err.status === 409) return { conflict: true, message: err.message, body: err.body ?? {} };
    return { problem: err.message, status: err.status, body: err.body ?? {} };
  }
}

/**
 * Where the server says it put the original before removing it — or null.
 * The shipped route reports `backup` as an OBJECT ({path, bytes, sha256,
 * verified}); an earlier draft of this reader only accepted a string, which
 * would have made a real, verified backup render as "no backup was reported".
 * Both shapes are read, and `verified` is passed through because a byte-checked
 * copy is a stronger promise than a path on its own.
 */
export function backupPathOf(result) {
  const r = result ?? {};
  for (const k of ['backup', 'backupPath', 'backedUpTo', 'movedTo', 'trashPath', 'archivedTo']) {
    const v = r[k] ?? r.session?.[k];
    if (typeof v === 'string' && v) return { path: v, verified: false, bytes: null };
    if (v && typeof v === 'object' && typeof v.path === 'string' && v.path) {
      return { path: v.path, verified: v.verified === true, bytes: typeof v.bytes === 'number' ? v.bytes : null };
    }
  }
  return null;
}

/* ------------------------------------------------------------ transcripts */

/**
 * ONE coordinate system. The server numbers messages the same whether reached
 * by `?tail`, `?offset`, or `?beforeBytes/?before`, and `session-appended`
 * continues that numbering — verified on b60acf68 (`?tail=5` and forward-at-604
 * return byte-identical messages at indices 604..608). So the client just names
 * a window and renders what comes back; no index remapping, no probing.
 *
 * Window selectors (pass one):
 *   { tail }                       — the newest `tail` messages
 *   { offset }                     — a forward page from `offset`
 *   { tail, before[, beforeBytes]} — the `tail` messages ending just before
 *                                    index `before`; `beforeBytes` is the prior
 *                                    page's `cursorBytes`, which keeps a
 *                                    backward walk flat-cost on a huge file.
 */
export const transcript = (encodedDir, sessionId, opts = {}) => {
  const q = new URLSearchParams({ limit: String(opts.limit ?? 400) });
  if (opts.tail != null) q.set('tail', String(opts.tail));
  if (opts.before != null) q.set('before', String(opts.before));
  if (opts.beforeBytes != null) q.set('beforeBytes', String(opts.beforeBytes));
  if (opts.tail == null && opts.before == null) q.set('offset', String(opts.offset ?? 0));
  if (opts.tools) q.set('tools', '1');
  return api(`/api/transcript/${encodeURIComponent(encodedDir)}/${encodeURIComponent(sessionId)}?${q}`);
};

export const transcriptTail = (encodedDir, sessionId, opts = {}) =>
  transcript(encodedDir, sessionId, { tail: opts.limit ?? 200 });

/*
 * BUG-217 round 5 — the SESSION OUTBOX (src/server/outbox.ts). A queued message
 * is a row the server minted and stored; a tab renders `outboxGet` and asks for
 * changes by the server's row id. It never decides whether a row is sent.
 * `outboxCreate` is idempotent by `nonce` (the tab's pending-request id).
 */
export const outboxGet = (sessionId) => api(`/api/outbox?session=${encodeURIComponent(sessionId)}`);
/*
 * FEAT-197 round 2 — `senderKey` is this browser's SECRET key: the server derives
 * the row's sender identity from it (a hash) and from this request's own
 * User-Agent. It rides a header, never the body, and is never echoed back.
 */
const senderHeader = (senderKey) => (senderKey ? { 'x-orchard-sender-key': senderKey } : {});
export const outboxCreate = (req, senderKey) => api('/api/outbox', { method: 'POST', body: JSON.stringify(req), headers: senderHeader(senderKey) });
export const outboxEdit = (session, id, text, senderKey) => api('/api/outbox/edit', { method: 'POST', body: JSON.stringify({ session, id, text }), headers: senderHeader(senderKey) });
export const outboxDiscard = (session, id) => api('/api/outbox/discard', { method: 'POST', body: JSON.stringify({ session, id }) });
export const outboxSend = (session, id, opts = {}) => api('/api/outbox/send', { method: 'POST', body: JSON.stringify({ session, id, ...opts }) });
export const outboxDismissDamage = (session) => api('/api/outbox/dismiss-damage', { method: 'POST', body: JSON.stringify({ session }) });
// BUG-253: a project's first messages that did not start a session (edit/discard/send take the row's `box` as the session).
export const outboxStarts = (project) => api(`/api/outbox/starts?project=${encodeURIComponent(project)}`);

/**
 * FEAT-132 — the session-configuration record (what was injected into this
 * session's context at launch). `null` (via `optional`) means NO record: either
 * the server predates the route, or the session predates the feature. The caller
 * renders a clearly-labelled partial card in that case, never a full one.
 */
export const sessionConfig = (sessionId) =>
  optional(`/api/session-config/${encodeURIComponent(sessionId)}`);

/** Last slash-command list any session's CLI reported. null = route absent. */
export const slashCommands = () => optional('/api/slash-commands').then((r) => r?.commands ?? null);

/* FEAT-196 — device pairings (grant agent git-write from a trusted remote device). */
export const listPairings = () => optional('/api/pairings').then((r) => r?.pairings ?? []);
export const createPairing = (label) => api('/api/pairings', { method: 'POST', body: JSON.stringify({ label }) });
export const revokePairing = (id) => api(`/api/pairings/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** The CLI's own model list (display names with versions). null = absent.
 * FEAT-045: per provider — no arg keeps the pre-045 Claude list. */
export const models = (provider) =>
  optional(provider ? `/api/models?provider=${encodeURIComponent(provider)}` : '/api/models')
    .then((r) => r?.models ?? null);

/** FEAT-045: live provider availability (detectCodex verdicts). null = route absent. */
export const providers = () => optional('/api/providers').then((r) => r?.providers ?? null);

/** FEAT-118: app-wide default layer (model/effort a project inherits when unset). */
export const getSettings = () => optional('/api/settings').then((r) => r?.settings ?? null);
export const patchSettings = (patch) =>
  api('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })
    .then((r) => r.settings);

/** FEAT-145: Claude account registry. The implicit default is first. null = route absent.
 *  BUG-254: `force` bypasses the server's short live-status probe cache. */
export const getClaudeAccounts = (opts = {}) =>
  optional(`/api/claude-accounts${opts.force ? '?force=1' : ''}`).then((r) => r?.accounts ?? null);
export const createClaudeAccount = (label) =>
  api('/api/claude-accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label }) })
    .then((r) => r.account);
export const deleteClaudeAccount = (id) =>
  api(`/api/claude-accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
/**
 * BUG-255 — switch the Claude account of a session that is NOT live on a socket
 * (a re-opened resumable session, which on the client has no ws). The server
 * rebinds a proven-stopped session durably and refuses visibly for anything still
 * running. Returns { ok, account, rebound } or { ok:false, error, retryable }.
 */
/** BUG-255 r2 — the server's declared, versioned account fact for a session. */
// BUG-255 r3 — `hint` ({projectId, dir}) says where this tab opened the session, so the server can
// place it (and declare the account its resume launches under). A hint only places; it never sets.
export const getSessionAccountFact = (sid, hint = {}) => {
  const q = new URLSearchParams();
  if (hint.projectId) q.set('projectId', hint.projectId);
  if (hint.dir) q.set('dir', hint.dir);
  const qs = q.toString();
  return api(`/api/sessions/${encodeURIComponent(sid)}/account${qs ? `?${qs}` : ''}`);
};
export const rebindSessionAccount = (sid, body) =>
  api(`/api/sessions/${encodeURIComponent(sid)}/account`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

// BUG-313 — the server-owned per-session settings record (permissionMode/model/
// effort). GET is liveness-independent: it answers for a detached/idle session too
// (null record = no opinion yet, the client falls back to project default / live
// bridge). `optional` so an older server missing the route is a soft null, not a
// thrown error. POST is the ONE user-gated writer; `expectedRev` is a compare-and-set.
export const getSessionSettings = (sid) =>
  optional(`/api/sessions/${encodeURIComponent(sid)}/settings`);
export const setSessionSettings = (sid, patch, expectedRev) =>
  api(`/api/sessions/${encodeURIComponent(sid)}/settings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(expectedRev !== undefined ? { ...patch, expectedRev } : { ...patch }),
  });
/**
 * FEAT-145 step 3 — the URL of the ONE WebSocket endpoint this app already
 * uses. The "Add account" login relay opens its own connection to it (the same
 * shape as app.js's passive `watch()` socket): same transport, same endpoint,
 * no second channel — a login just isn't a session, so it never shares the
 * session-driving socket.
 */
// wss when the page itself is https (e.g. behind `tailscale serve`): browsers block ws:// from a secure page.
export const wsUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

/** FEAT-116: per-provider rate-limit window usage snapshots. null = route absent. */
export const usage = () => optional('/api/usage').then((r) => r?.providers ?? null);

/* --------------------------------------------------------------- runtime */
/*
 * FEAT-151 — the Claude runtime versions Orchard uses (host SDK-bundled CLI +
 * container baked CLI) and the on-demand host update. `null` (via optional)
 * means the route is absent on this server, so the Runtime pane hides rather
 * than inventing a status.
 */
export const runtimeVersion = () => optional('/api/runtime/version');

/** Update the HOST SDK (installs & pins; requires an Orchard restart to apply). */
export const runtimeUpdate = (target = 'host', version) =>
  api('/api/runtime/update', {
    method: 'POST',
    body: JSON.stringify(version ? { target, version } : { target }),
  });

/**
 * FEAT-157 — answer a project's Orchard base-update notice (Adopt / Defer / Skip /
 * Dismiss). `rev` is the notice revision the card showed; a stale one is refused 409.
 */
export const baseUpdate = (id, body) =>
  api(`/api/projects/${encodeURIComponent(id)}/base-update`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

/** Retired by FEAT-157 (the container CLI follows the host SDK); kept so an old pane gets the 410 reason. */
export const runtimeContainerPin = (version) =>
  api('/api/runtime/container-pin', {
    method: 'POST',
    body: JSON.stringify(version ? { version } : {}),
  });

/** FEAT-040/BUG-027 ground truth (survival scoping, broker state, adopted
 * survivors) — see src/server/index.ts's health route. null = route absent
 * or unreachable; callers must treat null as "unknown", never as "false". */
export const health = () => optional('/api/health');

/* -------------------------------------------------------------------- git */
/* Status + actions driven by the server's git/gh CLIs. null = route absent. */

const gitBase = (id) => `/api/projects/${encodeURIComponent(id)}/git`;

export const gitStatus = (id) => optional(`${gitBase(id)}/status`).then((r) => (r ? r.status : null));
export const gitChanges = (id) => api(`${gitBase(id)}/changes`);
export const gitBranches = (id) => api(`${gitBase(id)}/branches`);
export const gitStashes = (id) => api(`${gitBase(id)}/stashes`);
export const gitStashShow = (id, ref, path) => {
  const q = new URLSearchParams({ ref });
  if (path !== undefined) q.set('path', path);
  return api(`${gitBase(id)}/stash-show?${q}`);
};
export const gitLog = (id, { limit, before, cursor } = {}) => {
  const q = new URLSearchParams();
  if (limit !== undefined) q.set('limit', String(limit));
  if (before) q.set('before', before);
  if (cursor) q.set('cursor', cursor);
  const suffix = q.toString();
  return api(`${gitBase(id)}/log${suffix ? `?${suffix}` : ''}`);
};
export const gitCommitFiles = (id, sha) =>
  api(`${gitBase(id)}/commit-files?${new URLSearchParams({ sha })}`);
export const gitCommitDiff = (id, sha, path) =>
  api(`${gitBase(id)}/commit-diff?${new URLSearchParams({ sha, path })}`);
export const gitAction = (id, action, body) =>
  api(`${gitBase(id)}/${action}`, { method: 'POST', body: JSON.stringify(body ?? {}) });
export const gitFetch = (id) => gitAction(id, 'fetch');
export const gitSwitchBranch = (id, name) => gitAction(id, 'switch-branch', { name });
export const gitCreateBranch = (id, name) => gitAction(id, 'create-branch', { name });
export const gitCheckoutRemote = (id, name) => gitAction(id, 'checkout-remote', { name });
export const openTerminal = (id) =>
  api(`/api/projects/${encodeURIComponent(id)}/terminal`, { method: 'POST', body: '{}' });

/* --- FEAT-108 r3: runtime git-write grant (whether AGENT sessions in this
 * project may run git writes). The user's OWN commits through this panel go via
 * the server git CLI and are never blocked — this only governs agent Bash git.
 * null grant = agent git writes are blocked. */
const gwBase = (id) => `/api/projects/${encodeURIComponent(id)}/git-write-grant`;
export const gitWriteGrant = (id) => optional(gwBase(id));
export const grantGitWrite = (id, body) =>
  api(gwBase(id), { method: 'POST', body: JSON.stringify(body ?? {}) });
export const revokeGitWrite = (id) => api(gwBase(id), { method: 'DELETE' });

/* --- FEAT-164: the AGENT GIT POLICY (Settings → Agent git). The ONE writer of
 * whether agent work may reach a project's real repo (commit), its remote (push),
 * under what scope note (blank = soft releases), with the release cadence.
 *   GET    → { policy, summary, timedGrant, release }   (null = route absent)
 *   PUT    { commit, push, scope, release? } → { ok, policy, summary }  (throws on 400)
 *   DELETE → clears commit/push, keeps the note + cadence → { ok, policy }
 * `cutRelease` cuts a soft release under the grant (body MUST be {}). */
const gwpBase = (id) => `/api/projects/${encodeURIComponent(id)}/git-write-policy`;
export const gitWritePolicy = (id) => optional(gwpBase(id));
export const putGitWritePolicy = (id, body) =>
  api(gwpBase(id), { method: 'PUT', body: JSON.stringify(body ?? {}) });
export const deleteGitWritePolicy = (id) => api(gwpBase(id), { method: 'DELETE' });
export const cutRelease = (id) =>
  api(`/api/projects/${encodeURIComponent(id)}/release`, { method: 'POST', body: '{}' });

/* -------------------------------------------------------------- versions */
/* FEAT-202 (round 3) — the ONE aggregate "did anything change" signal. A tiny
 * ETag'd body { boot, board:{<projectId>:fp}, outcomes:fp, pending:fp } where
 * each fp is a stat-fingerprint string (dir ino + entry mtime/size/ino). The
 * rail poll reads this once per 5s cycle and fires the per-store conditionalGet
 * below only for a fingerprint that moved. null = route absent (older server) →
 * the caller falls back to round-1's poll-each-endpoint cadence. */
export const versions = () => conditionalOptional('/api/versions');

/* -------------------------------------------------------------- processes */
/* What is running FROM this project's directory. null = route absent. */

export const processSummary = () =>
  conditionalOptional('/api/processes/summary').then((r) => r?.byProject ?? null);
export const projectProcesses = (id) =>
  optional(`/api/projects/${encodeURIComponent(id)}/processes`).then((r) => r?.processes ?? null);
export const killProcess = (id, pid, signal) =>
  api(`/api/projects/${encodeURIComponent(id)}/processes/${pid}`, { method: 'POST', body: JSON.stringify(signal ? { signal } : {}) });

/* --------------------------------------------------------------- memories */
/* Agent memories: list/read/delete only — deliberately not an editor. */

const memBase = (id) => `/api/projects/${encodeURIComponent(id)}/memories`;

export const listMemories = (id) => optional(memBase(id));
export const readMemory = (id, dir, name) =>
  api(`${memBase(id)}?${new URLSearchParams({ dir, name })}`);
export const deleteMemory = (id, dir, name) =>
  api(`${memBase(id)}?${new URLSearchParams({ dir, name })}`, { method: 'DELETE' });

/* ----------------------------------------------------------------- search */

/** Content search (ripgrep server-side). Throws with the server's own words.
 *  FEAT-211 — `author` ('me'|'ai') restricts message-content matches to that
 *  speaker (the Discord-style from: filter); omit it for plain search. */
export const searchContent = (q, projectId, author, signal) => {
  const p = new URLSearchParams({ q });
  if (projectId) p.set('project', projectId);
  if (author) p.set('author', author);
  return api(`/api/search?${p}`, { signal });
};

/** Map a hit's file line to its canonical message index (for deep-linking). */
export const searchLocate = (dir, sessionId, line) =>
  api(`/api/search/locate?${new URLSearchParams({ dir, sessionId, line: String(line) })}`);

/* ------------------------------------------------------------------ board */
/*
 * The opt-in per-project docs/bugs/ board, read for the Needs-You rail
 * (FEAT-018). A project without a board returns {hasBoard:false} with empty
 * arrays — never a 404 — so the caller renders the quiet empty state, not an
 * error. `optional` still guards a server that predates the route entirely.
 */
export const board = (id) =>
  conditionalOptional(`/api/projects/${encodeURIComponent(id)}/board`)
    .then((r) => r ?? { hasBoard: false, needsYou: [], inflight: [], doneToday: [] });

/**
 * FEAT-191 (C3) — clear a ref-ledger alarm (USER-ONLY; the server route refuses an
 * agent caller). Clearing ACCEPTS the current ref state as the new journaled baseline,
 * which unblocks land. `grantKey` is the project id the clear-alarm route resolves.
 */
export const clearLedgerAlarm = (grantKey) =>
  api('/api/ticket-branch/clear-alarm', { method: 'POST', body: JSON.stringify({ grantKey }) });

/** Answer a 👤 board item: appended to the ticket + delivered to any attached session. */
/** FEAT-200 — the open session's container access requests (its cards). */
export const sessionAccessRequests = (sessionId) => api(`/api/sessions/${encodeURIComponent(sessionId)}/access-requests`);
/** FEAT-200 — the user's typed decision on a container access request: 'approve' | 'reject'. */
export const decideAccess = (projectId, requestId, verdict) =>
  api(`/api/projects/${encodeURIComponent(projectId)}/access-requests/${encodeURIComponent(requestId)}/decide`, {
    method: 'POST',
    body: JSON.stringify({ verdict }),
  });

/** FEAT-200 r6 — the project's container access requests (the drawer checks for approved-pending ones before a save). */
export const projectAccessRequests = (projectId) => api(`/api/projects/${encodeURIComponent(projectId)}/access-requests`);
/** FEAT-200 r6 — the user withdraws an approved access request that has not been applied yet. */
export const cancelAccess = (projectId, requestId) =>
  api(`/api/projects/${encodeURIComponent(projectId)}/access-requests/${encodeURIComponent(requestId)}/cancel`, { method: 'POST', body: '{}' });

export const answerBoard = (id, ticketId, answer, decisionKey) =>
  api(`/api/projects/${encodeURIComponent(id)}/board/answer`, {
    method: 'POST',
    // FEAT-166 r3 — the decision the user was SHOWN; the server refuses a mismatch.
    body: JSON.stringify({ id: ticketId, answer, ...(decisionKey ? { decisionKey } : {}) }),
  });

/**
 * Dismiss (acknowledge) a WA-consolidation finding row (FEAT-047). The ack is
 * recorded server-side beside the findings JSON; the row stays gone until a
 * LATER consolidation pass re-detects the finding with a newer date.
 */
export const dismissFinding = (id, findingId) =>
  api(`/api/projects/${encodeURIComponent(id)}/board/dismiss`, {
    method: 'POST',
    body: JSON.stringify({ id: findingId }),
  });

/* ------------------------------------------------------- tickets (FEAT-058) */
/*
 * The full board archive behind the rail. Reads never mutate. Every WRITE
 * carries the `rev` (`<mtimeMs>:<size>`) the client last read, and the server
 * answers 409 — with the CURRENT rev in `err.body.rev` — rather than clobbering
 * an agent that wrote to the same ticket in the meantime.
 */
const proj = (id) => `/api/projects/${encodeURIComponent(id)}/tickets`;

/** Every project that HAS a docs/bugs/ board, with counts. */
export const boards = () => optional('/api/boards').then((r) => r?.boards ?? []);

/* ------------------------------------------------------------------ guide */
/*
 * FEAT-075 — the in-app Guide reader. Read-only; `optional` so a server that
 * predates the route (or an onboarded repo with no docs/guide) degrades to an
 * empty reader instead of throwing.
 */
export const guidePages = () => optional('/api/guide').then((r) => r?.pages ?? []);
export const guidePage = (page) => optional(`/api/guide/${encodeURIComponent(page)}`);

/* ------------------------------------------------------------ wiring (FEAT-076) */
/*
 * The per-project "Wiring" health panel. `wiring()` recomputes from true sources
 * on the server (registry refs + files on disk) every call — never cached — so a
 * ✅/❌ can't drift. `null` (via `optional`) means the route is absent on this
 * server (predates FEAT-076): the caller hides the panel rather than inventing a
 * status. `applyWiring()` performs ONE Apply (attach WA, or run onboard) and the
 * server echoes back the freshly-recomputed status so the row flips live.
 */
export const wiring = (id) =>
  optional(`/api/projects/${encodeURIComponent(id)}/wiring`).then((r) => (r ? r.wiring : null));

export const applyWiring = (id, check) =>
  api(`/api/projects/${encodeURIComponent(id)}/wiring/apply`, {
    method: 'POST',
    body: JSON.stringify({ check }),
  });

/** List (no q) or full-text search over ticket bodies (with q). */
export const ticketList = (id, q) =>
  api(`${proj(id)}${q ? `?q=${encodeURIComponent(q)}` : ''}`);

/** One ticket, including the real file markdown. */
export const ticket = (id, ticketId) => api(`${proj(id)}/${encodeURIComponent(ticketId)}`);

/** Append a dated, attributed note. Append-only server-side. */
export const ticketNote = (id, ticketId, text, rev) =>
  api(`${proj(id)}/${encodeURIComponent(ticketId)}/note`, {
    method: 'POST', body: JSON.stringify({ text, rev }),
  });

/** Reopen a Done ticket: status header + a logged reason + board reconciliation. */
export const ticketReopen = (id, ticketId, reason, rev) =>
  api(`${proj(id)}/${encodeURIComponent(ticketId)}/reopen`, {
    method: 'POST', body: JSON.stringify({ reason, rev }),
  });

/** BUG-259 — reopen a decision an agent took itself (user-only route). */
export const ticketReopenDecision = (id, ticketId, decision, rev, note = '') =>
  api(`${proj(id)}/${encodeURIComponent(ticketId)}/reopen-decision`, {
    method: 'POST', body: JSON.stringify({ decision, rev, note }),
  });

/** Flag / unflag 👤 needs-you (the curated INDEX Owner cell). */
export const ticketOwner = (id, ticketId, needsYou) =>
  api(`${proj(id)}/${encodeURIComponent(ticketId)}/owner`, {
    method: 'POST', body: JSON.stringify({ needsYou }),
  });

/** File a new ticket from TEMPLATE.md / TEMPLATE-ARCH.md (server allocates the id). */
export const ticketCreate = (id, input) =>
  api(proj(id), { method: 'POST', body: JSON.stringify(input) });

/**
 * FEAT-090 — record a REPLY to a ticket from the ticket view. Append-only,
 * rev-gated (409 on a concurrent agent write, current rev in `err.body.rev`).
 * `reply` = { kind:'decision'|'question'|'counter', question, chose:{key,label}, note }.
 * A decision records answered-awaiting (owner stays 👤); a question/counter flips
 * ownership to the agent. NOTHING is dispatched — work starts only when you say go.
 */
export const ticketAnswer = (id, ticketId, reply, rev) =>
  api(`${proj(id)}/${encodeURIComponent(ticketId)}/answer`, {
    method: 'POST', body: JSON.stringify({ ...reply, rev }),
  });

/**
 * FEAT-184 — record / revoke a STANDING DELEGATION (user-only routes: an agent
 * caller is refused 403). `body` = { statement, tickets: [ids], days }. A delegation
 * lets an agent adopt only each covered ticket's recommended option.
 */
export const recordDelegation = (id, body) =>
  api(`/api/projects/${encodeURIComponent(id)}/delegations`, { method: 'POST', body: JSON.stringify(body) });
export const revokeDelegation = (id, delegationId) =>
  api(`/api/projects/${encodeURIComponent(id)}/delegations/${encodeURIComponent(delegationId)}/revoke`, { method: 'POST', body: '{}' });

/* -------------------------------------------------------------- templates */

export const listTemplates = () => api('/api/templates').then((r) => r.templates);
export const readTemplate = (id) => api(`/api/templates/${encodeURIComponent(id)}`).then((r) => r.template);
export const saveTemplate = (input) =>
  api('/api/templates', { method: 'POST', body: JSON.stringify(input) }).then((r) => r.template);
export const compose = (projectId) => api(`/api/compose/${encodeURIComponent(projectId)}`);

/**
 * Three outcomes the caller must be able to tell apart:
 *   null            — the route does not exist yet (404)
 *   {problem: msg}  — the route exists and refused (409 "isolation is direct",
 *                     500 "docker not running", …). Show the server's own words.
 *   {state, …}      — a real status.
 */
async function containerCall(path, init) {
  try {
    return await api(path, init);
  } catch (err) {
    if (err instanceof ApiError && err.missing) return null;
    return { problem: err.message };
  }
}

/* -------------------------------------------------------------- subagents */
/*
 * Routes for the navigable-subagent feature. `null` means the route is not on
 * this server yet — the caller shows the honest "recorded agent threads aren't
 * available from this server" line rather than an empty list that reads as
 * "this session had no agents".
 */

/**
 * `dir` is the store dir the session was listed from. Without it the server
 * refuses to guess between dual-boot duplicates and answers 409 with the
 * candidate dirs — so on 409 we retry with the first candidate rather than
 * showing the user a conflict they cannot act on.
 */
async function subagentCall(path, dir, params = {}) {
  const q = new URLSearchParams(params);
  const withDir = (d) => {
    const p = new URLSearchParams(q);
    if (d) p.set('dir', d);
    const s = p.toString();
    return s ? `${path}?${s}` : path;
  };
  try {
    return await api(withDir(dir));
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.missing) return null;
    if (err.status === 409 && !dir) {
      const dirs = err.body?.dirs;
      if (Array.isArray(dirs) && dirs.length) return api(withDir(dirs[0]));
    }
    throw err;
  }
}

export const sessionSubagents = (sessionId, dir) =>
  subagentCall(`/api/sessions/${encodeURIComponent(sessionId)}/subagents`, dir);

const agentPath = (sessionId, agentId) =>
  `/api/sessions/${encodeURIComponent(sessionId)}/subagents/${encodeURIComponent(agentId)}/messages`;

/** Same window selectors as `transcript`; the subagent route speaks them too. */
export const subagentMessages = (sessionId, agentId, dir, opts = {}) => {
  const params = {};
  if (opts.limit != null) params.limit = String(opts.limit);
  if (opts.tail != null) params.tail = String(opts.tail);
  if (opts.before != null) params.before = String(opts.before);
  if (opts.beforeBytes != null) params.beforeBytes = String(opts.beforeBytes);
  if (opts.tail == null && opts.before == null && opts.limit != null) params.offset = String(opts.offset ?? 0);
  return subagentCall(agentPath(sessionId, agentId), dir, params);
};

/** Newest page of a recorded agent — one request. null when the route is absent. */
export const subagentMessagesTail = (sessionId, agentId, dir, opts = {}) =>
  subagentMessages(sessionId, agentId, dir, { tail: opts.limit ?? 200 });

/* ------------------------------------------------------------------- live */
/*
 * Which sessions another process is writing right now. Two shapes are accepted
 * because the server may report it either way: a `live: true` flag on the rows
 * of the session list, and/or this route. Absent route -> null -> no badges at
 * all, which is the honest answer when nothing is telling us.
 */

export async function liveSessions() {
  const r = await optional('/api/sessions/live');
  if (r === null) return null;
  const raw = Array.isArray(r) ? r : (r.sessions ?? r.live ?? r.ids ?? []);
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => (typeof x === 'string'
      ? { sessionId: x, dir: null, drivenByDashboard: false }
      : {
          sessionId: x?.sessionId ?? x?.id ?? null,
          dir: x?.dir ?? x?.encodedDir ?? null,
          drivenByDashboard: x?.drivenByDashboard === true,
          busy: x?.busy === true,
          detached: x?.detached === true,
          // BUG-033 — see liveBridges() below: the real turn start, or null.
          turnStartedAt: Number.isFinite(x?.turnStartedAt) ? x.turnStartedAt : null,
          // FEAT-154 (round 3): carry the liveness authority's OWN running verdict
          // (src/server/liveness.ts, published inline as `liveness`), so the
          // sidebar reads whether a TURN is in flight rather than treating mere
          // presence in this list as "running" (ARCH-010: read the owner, don't
          // re-derive). `null` = the entry is here only on transcript mtime with
          // no bridge liveness block — which itself IS active writing, so the
          // sidebar treats null as running.
          running: typeof x?.liveness?.running === 'boolean' ? x.liveness.running : null,
          // FEAT-154 (round 5): the authority's "working" fact — a main turn in
          // flight OR a live subagent/background lane (src/server/liveness.ts). The
          // sidebar's light-blue marker reads THIS so a session whose main turn
          // ended while its subagents keep working still shows running. `null` on an
          // older server / mtime-only entry ⇒ the reader falls back to `running`.
          working: typeof x?.liveness?.working === 'boolean' ? x.liveness.working : null,
          // BUG-293 — the session's LIVE permission mode, so a tab not attached to
          // its stream reads the server's mode, not its own guess. BUG-313 — now
          // carried for rows WITHOUT a bridge too (merged from the sealed record,
          // source 'session-record'), so a detached/idle session shows true state.
          ...(typeof x?.permissionMode === 'string' ? {
            permissionMode: x.permissionMode,
            permissionModeSource: typeof x.permissionModeSource === 'string' ? x.permissionModeSource : null,
            permissionModePendingNextTurn: typeof x.permissionModePendingNextTurn === 'string' ? x.permissionModePendingNextTurn : null,
          } : {}),
          // BUG-313 — model/effort travel on the same row (they had NO live surface
          // before). `model: null` means "inherit"; undefined means the row carries
          // no opinion (older server / no record), so the field is omitted.
          ...(x?.model !== undefined ? { model: typeof x.model === 'string' ? x.model : null } : {}),
          ...(x?.effort !== undefined ? { effort: typeof x.effort === 'string' ? x.effort : null } : {}),
          // BUG-313 — the sealed record's rev, for the client's compare-and-set on write.
          ...(Number.isInteger(x?.settingsRev) ? { settingsRev: x.settingsRev } : {}),
        }))
    .filter((x) => typeof x.sessionId === 'string' && x.sessionId);
}

/*
 * The live BRIDGES this server owns, keyed by their SDK session id. Unlike
 * `/api/sessions/live` (mtime-based: a bridge idle >LIVE_WINDOW drops out), this
 * lists every open bridge regardless of file recency — so a still-running
 * session that just hasn't written its jsonl in 30s is still reported. Returns
 * [] when the route is present but empty, null when the route is absent.
 */
export async function liveBridges() {
  const r = await optional('/api/sessions');
  if (r === null) return null;
  const raw = Array.isArray(r) ? r : (r.sessions ?? []);
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => ({
      sdkSessionId: x?.sdkSessionId ?? null,
      stationSessionId: x?.stationSessionId ?? x?.id ?? null,
      // BUG-252 — the owner's answer to "which project, which store dir" for a
      // live session, read by the deep-link resolver (null on an older server).
      projectId: typeof x?.projectId === 'string' ? x.projectId : null,
      storeEncodedDir: typeof x?.storeEncodedDir === 'string' && x.storeEncodedDir ? x.storeEncodedDir : null,
      busy: x?.busy === true,
      // BUG-033: the honest start of the in-flight turn (epoch ms), or null on
      // an older server / when no turn is running. Never defaulted to "now".
      turnStartedAt: Number.isFinite(x?.turnStartedAt) ? x.turnStartedAt : null,
      // FEAT-154 (round 4): the server publishes per-bridge `awaitingUser` — true
      // while a can_use_tool / AskUserQuestion / ExitPlanMode request is
      // outstanding (BUG-166's owner, src/server/index.ts). `refreshLive` builds
      // `state.awaitingIds` from THIS field, so it MUST survive the mapping;
      // dropping it (the round-2 miss) left the amber "waiting on you" marker
      // permanently inert in the real app — no row ever showed it (ARCH-010: read
      // the owner's field, never silently discard it).
      awaitingUser: x?.awaitingUser === true,
    }))
    .filter((x) => typeof x.sdkSessionId === 'string' && x.sdkSessionId);
}

/* --------------------------------------------- the running set (ARCH-001 P2) */
/*
 * BUG-034 — THE SERVER'S ANSWER to "what is running right now", fetched on
 * demand. The same structure the `running-snapshot` socket event pushes; this
 * is the CORRECTING path for everything a socket cannot guarantee (a dropped
 * frame, a backgrounded tab, a server that restarted under an open tab).
 *
 * `null` means the route is absent (an older server) — the caller must then
 * render nothing rather than fall back to guessing, which is the habit this
 * whole redesign exists to break.
 */
export async function sessionRunning(sessionId) {
  const r = await optional(`/api/sessions/${encodeURIComponent(sessionId)}/running`);
  if (r === null) return null;
  const s = r.snapshot ?? r;
  return s && s.v === 1 ? s : null;
}

/**
 * FEAT-154 (round 7) — stop ONE running task, addressed by (session, task). The
 * server routes it to whichever bridge owns the session, attached to this tab or
 * not. Never throws: resolves `{ ok, reason?, error? }` so the caller can say
 * plainly what happened (`no-bridge` = the session is not driven any more).
 */
export async function stopTask(sessionId, taskId) {
  try {
    const r = await api(`/api/sessions/${encodeURIComponent(sessionId)}/running/${encodeURIComponent(taskId)}/stop`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    });
    return { ok: r?.ok === true, reason: r?.reason ?? null, error: r?.error ?? null };
  } catch (err) {
    return { ok: false, reason: err?.body?.reason ?? (err?.status === 404 ? 'no-bridge' : 'unreachable'), error: err?.body?.error ?? err?.message ?? String(err) };
  }
}

/**
 * FEAT-126 — the DECLARED user-request bindings for a session (binding + title +
 * source + tickets + kind, NO status) and the DECLARED answer bindings (reqId +
 * summary + source, for the Questions half). `null` = the route is absent (older
 * server) so the rail renders exactly as it did before; otherwise
 * `{ requests, answers }` — a session that declared none yields two empty arrays,
 * which renders the same empty state. Every status (a question's waiting/answered
 * state included) is joined live client-side — this fetch carries no status.
 */
export async function sessionRequests(sessionId) {
  // FEAT-126 r24 — the server derives the session's transcript store from the
  // SESSION it owns (storeEncodedDir + resumeDirCandidates) and the net reads a
  // server-owned typed-send store, so the client no longer supplies `?dir=` (Item 2:
  // the session owns which store holds its transcript; no client value redirects it).
  const r = await optional(`/api/sessions/${encodeURIComponent(sessionId)}/requests`);
  if (r === null) return null;
  return {
    requests: Array.isArray(r.requests) ? r.requests : [],
    answers: Array.isArray(r.answers) ? r.answers : [],
    userMessages: Array.isArray(r.userMessages) ? r.userMessages : [],
  };
}

/* ------------------------------------------------- agent outcomes (FEAT-057) */
/*
 * What ended and why, recorded by the server with no model in the loop, so it
 * is readable on a fresh page load even though the orchestrator never woke up.
 */
export async function agentOutcomes({ projectId, sessionIds = [], limit, all } = {}) {
  const p = new URLSearchParams();
  if (projectId) p.set('projectId', projectId);
  for (const s of sessionIds) if (s) p.append('sessionId', s);
  if (limit) p.set('limit', String(limit));
  // BUG-070 — the client windows recent-vs-all itself; `all=1` fetches the full
  // bounded set (incl. dismissed) so "show all" is instant and always reachable.
  if (all) p.set('all', '1');
  const q = p.toString();
  const r = await conditionalOptional(`/api/agent-outcomes${q ? `?${q}` : ''}`);
  if (r === null) return null;
  return Array.isArray(r.outcomes) ? r.outcomes : [];
}

export const dismissOutcomes = (ids) =>
  optional('/api/agent-outcomes/dismiss', {
    method: 'POST',
    body: JSON.stringify(ids === '*' ? { all: true } : { ids }),
  });

/* ------------------------------------------- pending lane results (ARCH-017) */
/*
 * The group-settle drain's client half. Same graceful-degradation contract as
 * `agentOutcomes` above and for the same reason: an older server has no
 * `/api/lanes/*`, and the honest answer is `null` ("this server cannot tell
 * you") so the rail section stays HIDDEN — never an empty list, which on a
 * surface whose whole job is "Orchard is holding results for you" reads as the
 * false and expensive claim that nothing is waiting.
 *
 * `{problem}` is the third outcome and is distinct from both: the route EXISTS
 * and refused (503 — the ledger is corrupt and is refused whole). That must be
 * shown in the store's own words, because the recovery path is in them.
 */
export async function pendingLanes({ projectId } = {}) {
  const q = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  let r;
  try { r = await conditionalOptional(`/api/lanes/pending${q}`); }
  catch (err) { return { problem: err.message }; }
  if (r === null) return null;
  if (r && r.pending === null) return { problem: r.error || 'the lane ledger is unreadable' };
  return { items: Array.isArray(r.pending) ? r.pending : [], capacity: r.capacity ?? null };
}

/** Collect: stamps Orchard's handoff and returns the bundle + the receipt. */
export const processLanes = (ids, projectId) =>
  optional('/api/lanes/process', {
    method: 'POST',
    body: JSON.stringify(ids === '*' ? { all: true, projectId } : { ids, projectId }),
  });

/**
 * The consumer's half — without this the lanes stay held and come back.
 *
 * `receipt` must carry `{bytes, digest, nonce, channel}`: the digest is
 * `sha256(nonce ‖ channel ‖ bytes)` (the store's own rule), the nonce proves
 * the receipt is for THIS send rather than a replay of an earlier identical
 * one, and the channel states where the bytes were actually put.
 */
export const ackLanes = (laneIds, receipt) =>
  optional('/api/lanes/ack', { method: 'POST', body: JSON.stringify({ laneIds, receipt }) });

export const dismissPendingLanes = (ids, projectId) =>
  optional('/api/lanes/dismiss', {
    method: 'POST',
    body: JSON.stringify(ids === '*' ? { all: true, projectId } : { ids, projectId }),
  });

/* ---------------------------------------------------------------- browser */
/* Per-project stealth browser. Mirrors the container routes, including the
   "route not landed yet" contract: null means absent, {problem} means refused. */

export const browserStatus = (id) => containerCall(`/api/projects/${encodeURIComponent(id)}/browser/status`);
export const browserAction = (id, action) =>
  containerCall(`/api/projects/${encodeURIComponent(id)}/browser/${action}`, { method: 'POST', body: '{}' });

/* -------------------------------------------------------------- container */
/* Routes owned by a parallel workstream. `null` means "not landed yet". */


export const containerStatus = (id) => containerCall(`/api/projects/${encodeURIComponent(id)}/container/status`);
// FEAT-155 round 5 — the project Dockerfile build: state + sanitised log tail.
// The route's own payload carries a `problem` field (why the wanted image is not
// in use), so it is unwrapped here rather than through containerCall, whose
// top-level `{problem}` means "the route refused".
export const containerBuild = async (id) => {
  try {
    const r = await api(`/api/projects/${encodeURIComponent(id)}/container/build`);
    return { log: typeof r?.log === 'string' ? r.log : '', build: r?.build ?? null, dockerfile: r };
  } catch (err) {
    if (err instanceof ApiError && err.missing) return null;
    return { problem: err.message };
  }
};
// FEAT-175 — retry a pending/failed git-grant container rebuild now, or force it over the work that blocks it.
export const grantRebuild = (id, force = false) =>
  api(`/api/projects/${encodeURIComponent(id)}/container/grant-rebuild${force ? '?force=1' : ''}`, { method: 'POST', body: '{}' });
export const containerAction = (id, action) =>
  containerCall(`/api/projects/${encodeURIComponent(id)}/container/${action}`, { method: 'POST', body: '{}' });

/* -------------------------------------------------------------- snapshots */
/*
 * Per-session btrfs reflink copies of the project directory. Routes are owned
 * by a parallel workstream, so every call here separates the three outcomes the
 * UI must render differently:
 *
 *   null            — route absent (404). The caller HIDES the surface. It must
 *                     never fall back to an empty list: "no snapshots" and "this
 *                     server can't tell you" look identical on screen and only
 *                     one of them means you are unprotected.
 *   {problem: msg}  — the route exists and refused. Show the server's own words.
 *   data            — a real answer.
 */

const snapBase = (id) => `/api/projects/${encodeURIComponent(id)}/snapshots`;

/**
 * A failed snapshot is the load-bearing case: the session ran anyway, so the
 * only signal the user gets is this flag. The server's exact shape isn't
 * settled, so accept every plausible spelling rather than silently reading a
 * failure as a success.
 */
function normaliseSnapshot(s) {
  if (!s || typeof s !== 'object') return null;
  const status = String(s.status ?? s.state ?? '').toLowerCase();
  const error = typeof s.error === 'string' && s.error ? s.error
    : typeof s.failure === 'string' && s.failure ? s.failure
    : null;
  const failed = s.failed === true || s.ok === false
    || status === 'failed' || status === 'error'
    || (error !== null && status !== 'ok');
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    id: s.id ?? s.snapshotId ?? null,
    sessionId: s.sessionId ?? s.session_id ?? null,
    createdAt: s.createdAt ?? s.created_at ?? s.at ?? null,
    reason: s.reason ?? 'manual',
    label: s.label ?? null,
    fileCount: num(s.fileCount ?? s.files),
    sizeBytes: num(s.sizeBytes ?? s.bytes ?? s.size),
    durationMs: num(s.durationMs ?? s.ms),
    /*
     * The exclusion list AS RECORDED WHEN THIS SNAPSHOT WAS TAKEN. It can
     * differ from the project's current setting, and it — not the current
     * setting — is what a restore of this snapshot will honour. Stating the
     * current list in the restore confirm would be actively misleading.
     */
    exclusions: Array.isArray(s.exclusions) ? s.exclusions : null,
    /** Of those, the ones actually present in the project at capture time. */
    excludedFound: Array.isArray(s.excludedFound) ? s.excludedFound : null,
    /** Entries that could not be read and are therefore NOT in this snapshot. */
    unreadableSkipped: Array.isArray(s.unreadableSkipped) ? s.unreadableSkipped : null,
    failed,
    error: failed ? (error ?? 'the server did not say why') : null,
  };
}

/**
 * Resolves to `{snapshots, failures}` — failures are the entries that never
 * became a snapshot, kept apart so the UI can say "unprotected" rather than
 * showing them as something restorable.
 */
export async function listSnapshots(id) {
  let r;
  try {
    r = await api(snapBase(id));
  } catch (err) {
    if (err instanceof ApiError && err.missing) return null;
    return { problem: err.message };
  }
  const raw = Array.isArray(r) ? r : (r.snapshots ?? r.items ?? r.list ?? []);
  const rows = (Array.isArray(raw) ? raw : []).map(normaliseSnapshot).filter(Boolean);
  /*
   * The server RESOLVES `enabled: null` (the "auto" rule: on for container
   * projects, off otherwise) and returns the settled settings. Prefer them over
   * the raw registry object, so the toggle cannot disagree with the server about
   * whether this project is actually being snapshotted.
   */
  const settings = r && typeof r === 'object' && r.settings && typeof r.settings === 'object' ? r.settings : null;
  // A failure may also arrive alongside the list rather than inside it.
  const extra = Array.isArray(r?.failures) ? r.failures : (r?.lastFailure ? [r.lastFailure] : []);
  for (const f of extra) {
    const n = normaliseSnapshot(f);
    if (n && !rows.some((x) => x.id && x.id === n.id)) rows.push({ ...n, failed: true, error: n.error ?? 'the server did not say why' });
  }
  rows.sort((a, b) => (Date.parse(b.createdAt ?? 0) || 0) - (Date.parse(a.createdAt ?? 0) || 0));
  return {
    snapshots: rows.filter((s) => !s.failed),
    failures: rows.filter((s) => s.failed),
    settings,
    store: r?.store ?? null,
    fsType: r?.fsType ?? null,
  };
}

/**
 * `deduped: true` means the project was byte-identical to an existing snapshot,
 * so NO new one was made. It is passed through rather than smoothed away: the
 * UI must not report "snapshot taken" for a row that does not exist.
 */
export async function takeSnapshot(id, label) {
  try {
    const r = await api(snapBase(id), { method: 'POST', body: JSON.stringify(label ? { label } : {}) });
    return {
      snapshot: normaliseSnapshot(r?.snapshot ?? r),
      deduped: r?.deduped === true,
      pruned: Array.isArray(r?.pruned) ? r.pruned.length : (typeof r?.pruned === 'number' ? r.pruned : 0),
    };
  } catch (err) {
    if (err instanceof ApiError && err.missing) return null;
    return { problem: err.message };
  }
}

export async function deleteSnapshot(id, snapId) {
  try {
    await api(`${snapBase(id)}/${encodeURIComponent(snapId)}`, { method: 'DELETE' });
    return { ok: true };
  } catch (err) {
    if (err instanceof ApiError && err.missing) return null;
    return { problem: err.message };
  }
}

/**
 * Restore. The 409 is not an error to swallow — it is the server refusing
 * because sessions are live, and it carries WHAT would be disrupted. That is
 * handed back intact so the confirm can list it before offering `?force=1`.
 */
export async function restoreSnapshot(id, snapId, opts = {}) {
  const url = `${snapBase(id)}/${encodeURIComponent(snapId)}/restore${opts.force ? '?force=1' : ''}`;
  try {
    const r = await api(url, { method: 'POST', body: '{}' });
    return { ok: true, result: r ?? {} };
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.missing) return null;
    if (err.status === 409) {
      const b = err.body ?? {};
      const raw = b.liveSessions ?? b.sessions ?? b.live ?? b.blocking ?? [];
      return {
        conflict: b.code ?? b.reason ?? 'live-sessions',
        message: err.message,
        containerName: b.containerName ?? null,
        sessions: (Array.isArray(raw) ? raw : []).map((s) => {
          if (typeof s === 'string') return { sessionId: s, busy: false, disruption: null };
          return {
            // The server names these `stationSessionId`/`sdkSessionId`; showing
            // the SDK id matches what the rest of the app displays.
            sessionId: s?.sdkSessionId ?? s?.stationSessionId ?? s?.sessionId ?? s?.id ?? null,
            busy: s?.busy === true,
            /* The server's own words for what this session loses. Far better
               than anything invented here — it distinguishes an idle session
               from one mid-turn. */
            disruption: typeof s?.disruption === 'string' ? s.disruption : (s?.title ?? null),
          };
        }),
      };
    }
    return { problem: err.message };
  }
}
