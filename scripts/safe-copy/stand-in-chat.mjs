#!/usr/bin/env node
/** FEAT-274: takes the place of the `claude` program inside a safe copy. Answers every message with one fixed sentence and saves the chat like the real one.
 * What a chat does while a person waits can be asked for with a word in the message: "slowly" (works about a minute), "question" (asks one), "permission" (wants to run a command). */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { randomUUID } from 'node:crypto';

if (process.argv.includes('--version') || process.argv.includes('-v')) { process.stdout.write('9.9.9 (Claude Code)\n'); process.exit(0); }
const arg = (n) => { const i = process.argv.findIndex((a) => a === n || a.startsWith(`${n}=`)); return i < 0 ? '' : process.argv[i].includes('=') ? process.argv[i].split('=')[1] : process.argv[i + 1] ?? ''; };
const id = arg('--session-id') || arg('--resume') || randomUUID(); const model = arg('--model') || 'stand-in';
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const file = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`);
let last = null;
const keep = (row) => {
  const full = { parentUuid: last, isSidechain: false, userType: 'external', cwd: process.cwd(), sessionId: id, version: '9.9.9', timestamp: new Date().toISOString(), ...row }; last = full.uuid;
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, `${JSON.stringify(full)}\n`); } catch { /* shown on the page all the same */ }
};
const TEXT = 'This is a safe copy, so no model answers here. Your message arrived.';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const asked = new Map(); let stopped = false;
/** Asks the user something the way the real program does, and waits for the answer. */
const ask = (tool_name, input, tool_use_id, more = {}) => new Promise((resolve) => { const request_id = randomUUID(); asked.set(request_id, resolve); say({ type: 'control_request', request_id, request: { subtype: 'can_use_tool', tool_name, input, tool_use_id, ...more } }); });
const speak = (content) => { const uuid = randomUUID(); const message = { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model, content: [content], stop_reason: content.type === 'tool_use' ? 'tool_use' : 'end_turn', usage: { input_tokens: 0, output_tokens: 0 } }; keep({ type: 'assistant', uuid, message }); say({ type: 'assistant', uuid, message, parent_tool_use_id: null, session_id: id }); };
const result = (tool_use_id, content, is_error = false) => { const row = { type: 'user', uuid: randomUUID(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id, content, is_error }] } }; keep(row); say({ ...row, parent_tool_use_id: null, session_id: id }); };
const textOf = (m) => (typeof m.message?.content === 'string' ? m.message.content : (m.message?.content ?? []).map((c) => c.text ?? '').join('\n'));

async function turn(m) {
  stopped = false; const began = Date.now(); const wish = textOf(m).slice(-600).toLowerCase(); let end = TEXT;
  say({ type: 'system', subtype: 'init', uuid: randomUUID(), session_id: id, cwd: process.cwd(), model, tools: ['Bash', 'AskUserQuestion'], slash_commands: [], mcp_servers: [], permissionMode: 'default', apiKeySource: 'none' });
  keep({ type: 'user', uuid: m.uuid ?? randomUUID(), message: m.message });
  if (/\bslowly\b/.test(wish)) for (let i = 1; i <= 6 && !stopped; i++) { speak({ type: 'text', text: `Step ${i} of 6: still working on it.` }); for (let k = 0; k < 20 && !stopped; k++) await sleep(500); }
  if (/\bpermission\b/.test(wish) && !stopped) {
    const t = `toolu_${randomUUID().slice(0, 12)}`; const input = { command: 'ls -la', description: 'List the files here' }; speak({ type: 'tool_use', id: t, name: 'Bash', input });
    const a = await ask('Bash', input, t); const yes = a?.behavior === 'allow'; result(t, yes ? 'README.md' : a?.message ?? 'The user said no.', !yes); end = yes ? 'You allowed it, and the command ran.' : 'You did not allow it, so the command did not run.';
  }
  if (/\bquestion\b/.test(wish) && !stopped) {
    const t = `toolu_${randomUUID().slice(0, 12)}`; const input = { questions: [{ question: 'Which colour should the button have?', header: 'Colour', multiSelect: false, options: [{ label: 'Green', description: 'Like the rest of the page' }, { label: 'Grey', description: 'Quieter' }] }] }; speak({ type: 'tool_use', id: t, name: 'AskUserQuestion', input });
    const a = await ask('AskUserQuestion', input, t); const given = a?.behavior === 'allow' ? JSON.stringify(a.updatedInput?.answers ?? {}) : null; result(t, given ? `The user answered: ${given}` : a?.message ?? 'No answer.', !given); end = given ? `Thank you, your answer arrived: ${Object.values(a.updatedInput?.answers ?? {}).join(', ')}.` : 'You did not answer the question.';
  }
  if (!stopped) speak({ type: 'text', text: end });
  say({ type: 'result', subtype: stopped ? 'error_during_execution' : 'success', is_error: stopped, uuid: randomUUID(), result: stopped ? '' : end, duration_ms: Date.now() - began, duration_api_ms: 0, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 }, session_id: id });
}
let turns = Promise.resolve();
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.type === 'control_response') { const r = m.response ?? {}; asked.get(r.request_id)?.(r.subtype === 'success' ? r.response : null); asked.delete(r.request_id); return; }
  if (m.type === 'control_request') {
    if (m.request?.subtype === 'interrupt') { stopped = true; for (const f of asked.values()) f(null); asked.clear(); }
    say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request?.subtype === 'initialize' ? { commands: [], models: [], account: {} } : {} } }); return;
  }
  if (m.type === 'user') turns = turns.then(() => turn(m));
}).on('close', () => process.exit(0));
