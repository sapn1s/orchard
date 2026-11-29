#!/usr/bin/env node
/**
 * chat-ledger-seed.mjs — FEAT-218's ONE-TIME seed of the chat ledger.
 *
 * The ledger records messages from the moment the server that writes it starts. Two chat
 * answers the user typed BEFORE that ("215 yes", "023 park , tailscale works", session
 * 6c9de2c9) are seeded by name, on the user's request, and nothing else: the list is
 * SEEDS in scripts/lib/chat-ledger.mjs, and any other (session, uuid) is refused there.
 * There is no general backfill — a transcript-wide one would re-admit agent prompts.
 *
 *   node scripts/chat-ledger-seed.mjs [--data-dir=<dir>] [--session=<id> --message=<uuid>]
 *
 * With no --message, seeds every listed entry. Idempotent. Exit 1 when any is refused.
 */
import { SEEDS, seedChatLedger } from './lib/chat-ledger.mjs';
import { defaultDataDir } from './lib/delegation-source.mjs';

const args = new Map(process.argv.slice(2).map((a) => { const m = /^--([^=]+)=?(.*)$/.exec(a); return m ? [m[1], m[2]] : [a, '']; }));
const dataDir = args.get('data-dir') || defaultDataDir();
const want = args.has('message') ? [{ session: args.get('session') ?? '', uuid: args.get('message') }] : SEEDS;
let bad = 0;
for (const s of want) {
  const r = seedChatLedger(dataDir, s.session, s.uuid);
  if (!r.ok) bad++;
  console.log(JSON.stringify({ session: s.session, uuid: s.uuid, ...r }));
}
process.exit(bad ? 1 : 0);
