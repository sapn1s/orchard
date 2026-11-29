#!/usr/bin/env node
/**
 * BUG-159 — the round-7 verifier's adversarial repro (run 62aa3ef6), RECREATED.
 * The original lived in the verifier's clean room and is not on disk; this
 * rebuilds it from the verify entry's description on the ticket:
 *
 *   a REAL server + real AgentSession + real SDK with only a fake CLI replays the
 *   real expired-OAuth frames (scripts/fixtures/bug-159/) with NO result, then the
 *   CLI's idle, and reads /api/health sessions[].busy — the flag the UI and the
 *   send gate act on. Control: the same frames WITH their result.
 *
 * Incident pre-fix: broker midTurn=false but session busy=true, no turn-end,
 * forever. It runs the incident + control scenarios of
 * scripts/verify-bug159-bridge-turn-end.mjs (survival/brokered mode by default,
 * the verifier's setup; B159_MODES=survival,direct for both).
 *
 *   node scripts/adv-b159-bridge-idle.mjs
 */
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

const here = import.meta.dirname;
const r = spawnSync(process.execPath, [path.join(here, 'verify-bug159-bridge-turn-end.mjs')], {
  stdio: 'inherit',
  env: { ...process.env, B159_ONLY: 'incident,control', B159_MODES: process.env.B159_MODES || 'survival' },
});
process.exit(r.status ?? 1);
