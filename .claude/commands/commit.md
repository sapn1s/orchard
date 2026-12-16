---
description: Hand the finished work to the specialised commit agent (split by ticket, gate, leak-scan, per-ticket commands) instead of improvising git.
---

You have reached "ready to commit". Do NOT improvise the commit yourself and do NOT hand-roll any
git sequence. Dispatch the specialised **commit** agent (`.claude/agents/commit.md`) and let it run
the one vetted safe sequence over the existing tools.

Dispatch it with the Agent tool, `subagent_type: "commit"`, running in this repo's cwd, with a
prompt that states:

- the repo being committed (this cwd),
- which tickets' work is expected in the dirty tree (if you know — it will still verify against the
  real tree), and
- whether this project is FEAT-191 opted-in (if you are unsure, say "treat as NOT opted in").

$ARGUMENTS

The agent will: snapshot (no work lost) → split the dirty tree by ticket using existing
candidate/lane-snapshot/filename signals → `npm run gate` unpiped → leak-scan → draft a per-ticket
message → hand back exact per-ticket commit commands (or land under a FEAT-191 grant), plus a
NEEDS-ATTENTION list of anything it could not place. It never runs `git add -A`, never puts identity
on a git command line, never pushes, and never self-grants.

Relay its output to the user. The actual `git commit`/`git push` stays with the user unless the
project is FEAT-191 opted-in.
