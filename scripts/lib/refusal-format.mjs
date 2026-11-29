/**
 * BUG-272 r7 (two-break REDESIGN) — the ONE formatter every bounded leak-gate refusal goes
 * through. Before this, each refusal site budgeted its own lines and the bound broke twice by
 * different doors (r3: "every hit fits" was unreachable for a fixed cap; r4: a multi-KB FIRST
 * hit was always printed, so the host cap cut it mid-path with no "+N more"). Here the bound is
 * a property of one pure function, not of each caller's arithmetic:
 *
 *   1. the output (stdout lines, then stderr lines, joined the way the host joins them) is
 *      ≤ `cap` UTF-16 units — the unit `capGateOutput` (src/server/leak-gate-host.ts) measures —
 *      so the host never has to cut it;
 *   2. an ENTRY (a hit line) is printed whole or not at all, in order; an entry longer than
 *      `entryMax` is shortened HERE, in its middle, with an explicit `…(N chars elided)…`
 *      marker, so its location prefix and its `[label]` suffix both survive;
 *   3. whenever fewer entries are printed than were given, a "+N more" line is printed (its
 *      length is reserved up front, at its widest);
 *   4. no cut ever splits a UTF-16 surrogate pair (a multi-byte character is kept or dropped
 *      whole).
 *
 * Items are `{ text, stream: 'out'|'err', kind: 'required'|'entry'|'optional' }`, in output
 * order per stream. `required` lines always print (shortened if the cap needs it — callers pass
 * a BOUNDED number of them); `entry` lines fill the budget; `optional` lines print only if they
 * still fit, and a count line names any that did not.
 */

export const REFUSAL_CAP = 4000; // MUST equal capGateOutput's default (src/server/leak-gate-host.ts)
export const ENTRY_MAX = 360;
export const LINE_MAX = 600;
const MIN_LINE = 48;

const isHigh = (c) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;

/**
 * `s` shortened to at most `max` UTF-16 units (max ≥ MIN_LINE) by eliding its MIDDLE behind an
 * explicit marker, cutting only at code-point boundaries. Returns `s` unchanged when it fits.
 */
export function clipMiddle(s, max) {
  const str = String(s ?? '');
  const lim = Math.max(MIN_LINE, Math.floor(max));
  if (str.length <= lim) return str;
  const marker = (n) => `…(${n} chars elided)…`;
  const keep = lim - marker(str.length).length; // widest marker: the count can only be smaller
  let head = Math.ceil(keep * 0.6);
  let tailStart = str.length - (keep - head);
  if (head > 0 && isHigh(str.charCodeAt(head - 1))) head--;
  if (tailStart < str.length && isLow(str.charCodeAt(tailStart))) tailStart++;
  return `${str.slice(0, head)}${marker(tailStart - head)}${str.slice(tailStart)}`;
}

/**
 * BUG-272 r8 (adjudication, IV run 87f3a8aa) — one output line is ONE line. Every C0/C1 control
 * character (newline, CR, NUL, ESC, …), DEL, the Unicode line/paragraph separators, the bidi
 * controls and a BOM are rendered as a visible escape (`\n`, `\r`, `\0`, `\t`, `\xHH`, `\u{HHHH}`),
 * BEFORE anything is measured. A path or git error carrying 40 newlines therefore stays a single
 * line that the per-line bound applies to, instead of becoming 106 lines no line bound sees.
 * Idempotent (its output holds no character it escapes); printable Unicode (CJK, emoji) is kept.
 */
const CONTROL_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu; // r8c: by Unicode CATEGORY (every control, format/bidi, line/paragraph separator), never a hand list (IV run 1b6d406f: U+061C was missing)
const NAMED = { '\n': '\\n', '\r': '\\r', '\t': '\\t', '\0': '\\0' };
export function escapeControls(s) {
  return String(s ?? '').replace(CONTROL_RE, (c) => NAMED[c] ?? (c.charCodeAt(0) < 0x100
    ? `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`
    : `\\u{${c.codePointAt(0).toString(16)}}`));
}
/** The one bounded line: control characters escaped, THEN shortened in its middle to `max`. */
export function boundLine(s, max = LINE_MAX) {
  return clipMiddle(escapeControls(s), max);
}

/** The length the host sees for these lines: each line + its newline, plus the out/err joiner. */
const cost = (lines) => lines.reduce((n, l) => n + l.length + 1, 0);

/**
 * Lay `items` out under `cap`. `more(n)` builds the "+N more" line for n elided entries;
 * `omitted(n)` builds the line naming n optional lines that did not fit. Returns
 * `{ out: string[], err: string[], shown, total }`.
 */
export function formatRefusal(items, { cap = REFUSAL_CAP, entryMax = ENTRY_MAX, lineMax = LINE_MAX, more, omitted, moreStream = 'out' } = {}) {
  const list = items.map((it) => ({
    ...it,
    text: boundLine(it.text, it.kind === 'entry' ? entryMax : lineMax),
  }));
  const more0 = more; const omitted0 = omitted;
  more = (n) => boundLine(more0(n), lineMax);
  omitted = (n) => boundLine(omitted0(n), lineMax);
  const entries = list.filter((it) => it.kind === 'entry');
  const optional = list.filter((it) => it.kind === 'optional');
  const required = list.filter((it) => it.kind === 'required');
  const moreMax = entries.length ? more(entries.length) : '';
  const omittedMax = optional.length ? omitted(optional.length) : '';
  const reserve = (moreMax ? moreMax.length + 1 : 0) + (omittedMax ? omittedMax.length + 1 : 0) + 1;
  // Required lines must leave room for the reserves: shorten the longest until they do. Each
  // pass shortens one line by at least one unit or stops at MIN_LINE, so this terminates; with
  // a bounded number of required lines it always ends under the cap.
  for (;;) {
    const over = cost(required.map((r) => r.text)) + reserve - cap;
    if (over <= 0) break;
    const longest = required.reduce((a, b) => (b.text.length > a.text.length ? b : a), required[0]);
    if (!longest || longest.text.length <= MIN_LINE) break;
    longest.text = clipMiddle(longest.text, Math.max(MIN_LINE, longest.text.length - Math.max(over, 1)));
  }
  let used = cost(required.map((r) => r.text)) + reserve;
  // Entries: whole, in order. If ALL fit without the "+N more" reserve, print them all.
  const allEntries = cost(entries.map((e) => e.text));
  const show = new Set();
  if (used - (moreMax ? moreMax.length + 1 : 0) + allEntries <= cap) {
    for (const e of entries) show.add(e);
    used += allEntries - (moreMax ? moreMax.length + 1 : 0);
  } else {
    for (const e of entries) {
      if (used + e.text.length + 1 > cap) break;
      show.add(e); used += e.text.length + 1;
    }
  }
  // Optional lines: same rule — print all if they fit without the omitted-count reserve.
  const allOptional = cost(optional.map((o) => o.text));
  if (used - (omittedMax ? omittedMax.length + 1 : 0) + allOptional <= cap) {
    for (const o of optional) show.add(o);
  } else {
    for (const o of optional) {
      if (used + o.text.length + 1 > cap) break;
      show.add(o); used += o.text.length + 1;
    }
  }
  const shownEntries = entries.filter((e) => show.has(e)).length;
  const shownOptional = optional.filter((o) => show.has(o)).length;
  const out = []; const err = [];
  const put = (stream, text) => (stream === 'err' ? err : out).push(text);
  let lastEntry = -1;
  list.forEach((it, i) => { if (it.kind === 'entry') lastEntry = i; });
  list.forEach((it, i) => {
    if (it.kind === 'required' || show.has(it)) put(it.stream, it.text);
    if (i === lastEntry && shownEntries < entries.length) put(moreStream, more(entries.length - shownEntries));
  });
  if (shownOptional < optional.length) put('out', omitted(optional.length - shownOptional));
  return { out, err, shown: shownEntries, total: entries.length };
}

/** The exact text the host builds from a run: stdout, a newline, stderr (then trimmed). */
export function hostView({ out, err }) {
  const o = out.length ? `${out.join('\n')}\n` : '';
  const e = err.length ? `${err.join('\n')}\n` : '';
  return `${o}${o && e ? '\n' : ''}${e}`.trim();
}
