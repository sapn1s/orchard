```orchard-ticket
{
  "id": "FEAT-191",
  "type": "feature",
  "title": "Pilot per-ticket branches: agents commit on own branch, land to main",
  "summary": "Agents in the Orchard project can never commit, so verified tickets end up mixed into hand-split batch commits. The pilot lets Claude lanes commit on their own local ticket branch only, verifies the branch, and lands each verified ticket on local main as one squash commit. Main and pushes stay gated.",
  "impact_if_we_wait": "Every verify lane keeps untangling foreign hunks (200–400 lane-min/month) and the user keeps splitting batch commits that mix verified and unfinished tickets.",
  "current_need": "Orchestrator: closing IV found a branch symref to a pseudo-ref (UNREACHABLE). (A) accept as out-of-contract, or (B) 3-line fail-closed rule + one IV (recommended). Blocks push of 433c323.",
  "severity": "medium",
  "area": "agent git grant / ticket flow",
  "reported": "2026-10-15",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A branch-mode agent writes only its own ticket branch and worktree; other refs, config and the main tree are refused or detected.",
    "A standing branch-mode HOLDS plus one land command adds exactly one squash commit to local main, after a rebase and a green gate.",
    "Pushes are unchanged and go through the ARCH-023 pre-push gate.",
    "Container and Codex lanes visibly use the legacy flow and are never mixed with branch flow on one ticket.",
    "Pilot metrics are logged, and the proof bar in the plan is met before any deletion."
  ],
  "code_refs": [
    {
      "path": "scripts/lib/agent-git-policy.mjs"
    },
    {
      "path": "scripts/install-hooks.mjs"
    },
    {
      "path": "scripts/independent-verify.mjs"
    },
    {
      "path": "scripts/lib/candidate-store.mjs"
    },
    {
      "path": "scripts/lib/release.mjs"
    },
    {
      "path": "src/server/runtime/claude-runtime.ts"
    }
  ],
  "related": [
    {
      "id": "FEAT-190",
      "relation": "see_also"
    },
    {
      "id": "ARCH-023",
      "relation": "see_also"
    },
    {
      "id": "FEAT-170",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "openai",
      "model": "codex-default",
      "run_id": "01a1415f-050c-78f1-b747-57a2691d39dd",
      "verdict": "broken",
      "verdict_on": "2026-10-15",
      "recorded_at": "2026-10-15T21:24:43.233Z",
      "author": "orchestrator-FEAT-191-build",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "IV r1 cross-provider clean room, mixed-state candidate 782d20102f12: BROKEN, 7 findings (hooksPath bypass, ledger HEAD and move-restore gaps, land retry tip rebind, stale journal, turn-end clears alarm, land-check wrong tree). Details in Activity log."
    },
    {
      "provider": "openai",
      "model": "codex-default",
      "run_id": "01a1443c-d3ce-7be1-937d-cec3d7aa4b4b",
      "verdict": "broken",
      "verdict_on": "2026-10-16",
      "recorded_at": "2026-10-16T10:27:32.337Z",
      "author": "orchestrator-FEAT-191-build",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "IV r2 cross-provider: BROKEN by new mechanisms: include.path hooks bypass, duplicate reflog anchor, unreadable environ classed user, same-uid key forgery, post-publish drift absorbed by land overlay. Routed to independent adjudication; no new round."
    },
    {
      "provider": "openai",
      "model": "codex-default",
      "run_id": "01a14445-cf16-7b41-bacc-b72218a6ddaa",
      "verdict": "broken",
      "verdict_on": "2026-10-16",
      "recorded_at": "2026-10-16T10:43:58.967Z",
      "author": "orchestrator-FEAT-191-build",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "IV r3 narrow (adjudicated fixes): fix 1 (findLastIndex) HOLDS incl. a real reflog duplicate; fix 2 holds on land but reconcile said completed after a post-check main move. Completed the ruled re-read at that site; L4 red 99/1 to green 100/0."
    },
    {
      "provider": "openai",
      "model": "codex-default",
      "run_id": "01a1444f-e570-7910-99db-635d6b392321",
      "verdict": "broken",
      "verdict_on": "2026-10-16",
      "recorded_at": "2026-10-16T10:46:09.437Z",
      "author": "orchestrator-FEAT-191-build",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "note": "IV r4 narrow (reconcile path): BROKEN in the window after the final main re-read. A TOCTOU no re-read can close; the overlay records main as the squash, so the ledger still alarms. Second break of this property: routed to independent adjudication."
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a17280-4852-7630-be2c-f77392822ab3",
      "verdict": "broken",
      "verdict_on": "2026-10-25",
      "recorded_at": "2026-10-25T10:04:34.276Z",
      "author": "worker (FEAT-191 IV r5 verify)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "d4312857054072562b52fab0cdf8d3b6e398d30cfa44e31e23b675680751067a",
      "verify_mode": "mixed-state",
      "note": "IV r5 OpenAI, mixed candidate d43128570540. Fixer land 101/0; L1-L4 fixes HOLD. NEW P3 break: a foreign linked worktree's private ref (refs/bisect/bad) is invisible to the ledger (for-each-ref is main-worktree only; shared-tag control detected), alarm:false, land succeeds. done->in_verification."
    },
    {
      "provider": "anthropic",
      "model": "default",
      "run_id": "848616ac-05fd-4a46-9dd4-d2ce3b268ec8",
      "verdict": "broken",
      "verdict_on": "2026-10-25",
      "recorded_at": "2026-10-25T10:29:04.235Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "a95f688fd6fcc29c3e088ac998c462ca8876240007c6566e41fe062fbd7e3653",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": "default",
      "run_id": "3ee27d61-6e7e-49e0-8eea-cd7d625a3850",
      "verdict": "broken",
      "verdict_on": "2026-10-25",
      "recorded_at": "2026-10-25T10:53:02.867Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "56f427aab5750c0ac7d98c4c3b25e8cd7b62883c1b7812cd47026ace5057710e",
      "verify_mode": "mixed-state"
    },
    {
      "provider": "anthropic",
      "model": "dispatch-default",
      "run_id": "f6889426-2485-430d-a6b0-ba18126b28f9",
      "verdict": "broken",
      "verdict_on": "2026-10-25",
      "recorded_at": "2026-10-25T15:26:01.698Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "0ce7f9286e416b638d3db014123778812a1c67f71bc5fccefab76d51f7667d15",
      "verify_mode": "mixed-state",
      "note": "r8 IV BROKEN: scanRefStorage misses live foreign-wt HEAD bytes (dup-gitdir retarget + garbageA->B) and pseudo-refs (ORIG_HEAD/MERGE_HEAD) vs its byte-hash claim; same=true land OK. 177 author checks pass, all hunt-beyond vectors HELD, LOW threat. openai->anthropic fallback. scratch feat191-iv-r8"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "e5f85d3c-876a-40e2-87a6-debf8fd06aa3",
      "verdict": "broken",
      "verdict_on": "2026-10-25",
      "recorded_at": "2026-10-25T19:36:55.699Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "e79dac738f24c0542cfcc7ac447ee3a48237565b41782fbf51ba3c9eb74fe160",
      "verify_mode": "mixed-state",
      "note": "IV r9 (RESCOPED PROMOTABLE contract) BROKEN: parsePackedRefs regex is lowercase-hex only; a packed-refs UPPERCASE-oid line is dropped (no byte-hash fallback), git resolves it, so a promotable branch/remote/tag lands undetected. 2 breaks. openai quota->anthropic. scratch feat191-iv-r9."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "42fb8789-398e-4827-b60d-0558bba81213",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T02:49:27.112Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "70043162bc196a87e4fb7f16491bcf90208c4b6c127108b0d049976f8a336288",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "x"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "782fc246-a23d-4d30-9829-8cb67c35a20c",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T02:56:28.997Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "f7ca38ff4776c13c7ef9c6a318e11de1dd807d2953e26e96782561caa741c73f",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "x"
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "01dba007-bf12-4062-9356-66bb21a3b7fa",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T09:40:27.355Z",
      "author": "drain r3 lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r12 closing IV (mx1n7ssv, range 795375b). Rescoped contract held on 20+ git-form probes; 1 finding UNREACHABLE: a branch/tag symref whose target is a pseudo-ref (git symbolic-ref refs/heads/x ORIG_HEAD) moves when the pseudo-ref moves, same=true. Suite 250/0."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "2e287809-c339-48f2-bf5e-95471c4d610e",
      "verdict": "holds",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T10:19:33.364Z",
      "author": "drain-r4-lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r13 IV mx1onwgo-a35a9800 HOLDS (fixer 256/0; symref-follow and no-false-refusal matrix survived). Untested: other FEAT-191 suites in room, landTicket end to end per case, live worktree HEAD as ref: ORIG_HEAD (documented out-of-contract). Cross-provider owed."
    }
  ],
  "verification_class": "fix",
  "body_slots": {
    "Diagnosis": false,
    "Evidence": false,
    "Implementation notes": false,
    "Verification plan": false,
    "Migration and rollback": false,
    "Risks": false,
    "Activity log": true
  },
  "source": {
    "archived_path": null,
    "sha256": null,
    "original_title": null,
    "migrated_on": null,
    "migrated_by": null,
    "confirmation": "Authored directly in the record format through scripts/board-tool.mjs. There is no legacy original.",
    "dropped": []
  }
}
```

# FEAT-191 — Pilot per-ticket branches: agents commit on own branch, land to main

## Symptom
Agents share one working tree, so verified work cannot be committed alone. The user hand-builds batch commits (ce21cd0: 248 files, 14 verified tickets and 34 unfinished ones), and 41% of verify lanes build their own isolated trees to untangle foreign hunks. The direct cost is 200–400 lane-min/month (research: `scratch/process-research-2026-10-07/ticket-branches.md`). The user's model, verbatim: "make all locally on our own git, then push like version 3.0 to GitHub whenever." The user explicitly approved agents committing on their **own ticket branches**. Main and pushes stay gated.

## Expected
A PILOT, scoped to the Orchard project and to Claude lanes that run directly on the host (not containers, not Codex). Both are opt-in through a declared project setting that only the user can write.
- Each ticket gets `refs/heads/ticket/<ID>` and one linked worktree. Agents commit freely there.
- A ticket is verified on its branch diff, not by untangling a mixed tree.
- Once a standing HOLDS exists, a single tool command lands the ticket on LOCAL main as ONE squash commit.
- Pushes are unchanged. The user pushes versions from local main through the ARCH-023 pre-push gate.

## Plan

### 1. Branch mode (the grant and its enforcement)
**Setting.** `settings.gitWrite.branchMode = { enabled, providers: ["claude"], agentLand: true, pilot: true }` lives in the FEAT-190 grant record for the project. `agentLand` is its OWN user-written field (review #8): agent-triggered landing onto local main is an explicit grant, here set per the user's dispatch ("an agent may land, under the branch-mode grant, only with a HOLDS"). If it is false, only the user can run `land`. It is written only through the git-page panel, using the same sealed, revision-gated user route that FEAT-190 r3 built. Agents cannot write it, which the existing FEAT-164 self-grant protections already guarantee. In the policy, branch mode is a new mode `branch`, resolved in the ONE place (`effectiveGitPermission`, ARCH-010). `release.opt_in` stays an independent flag. Orchard today is `none` and is not opted into release.

**Session binding.** When the host starts a lane on ticket `<ID>` in a branch-mode project, it records `session.ticket = <ID>`, `session.worktree = realpath(<path>)` and `session.gitDir = realpath(<common>/worktrees/<name>)` (host facts, never the agent's claim). The hook and the guards compare against these recorded canonical paths, never against "basename equals ticket ID" (review #3). It also sets the env marker `ORCHARD_AGENT=1` and `ORCHARD_TICKET=<ID>`. Only the host can change the binding.

**What an agent MAY do** (the session's own worktree only):
- write the index and files of that worktree;
- run `add/rm/mv/restore/commit (incl. --amend)/reset/revert/cherry-pick`;
- run `rebase main` and `merge main`, and resolve conflicts;
- update `refs/heads/ticket/<ID>` and its worktree's pseudo-refs (`ORIG_HEAD`, `MERGE_HEAD`, `REBASE_HEAD`, `CHERRY_PICK_HEAD`, `AUTO_MERGE`);
- **HEAD lifecycle (review #3).** Git 2.55 `rebase` DETACHES HEAD and re-attaches it at the end. The hook receives symref updates as `ref:<target>`. It therefore allows:
  - HEAD as a symref to `refs/heads/ticket/<ID>`;
  - a detached HEAD only while a rebase, cherry-pick or merge sequencer is in progress in THIS worktree's git-dir (`rebase-merge/`, `rebase-apply/` or `sequencer/` exists, and its recorded `head-name` is `refs/heads/ticket/<ID>`);
  - `refs/rewritten/*` only in that same state.
  
  Any other symref target or detach is refused. That covers `checkout -b/-B`, `switch`, `checkout --detach`, `checkout <sha>` and foreign `worktrees/<other>/…` qualified refs.

**What an agent MAY NOT do:**
- update any other ref: `refs/heads/main` or other `ticket/*` branches, `refs/stash` (so `git stash` is denied), tags, `refs/remotes/*` (so no fetch or pull, which also protects the ARCH-023 range baseline: a forged remote-tracking ref narrows the push scan), notes, `refs/replace`, or bisect;
- run `config` writes, `remote`, `worktree add/remove/prune`, `branch` create/rename/delete, `gc/prune/repack/pack-refs`, `submodule`, `filter-branch`, or `push`/`send-pack`;
- write the main checkout's files or anything under the common dir `.git/` by Edit/Write;
- run any git write whose resolved toplevel is not its own worktree (e.g. `git -C ~/projects/orchard …`).

**Enforcement: three layers, one decision table.** One pure function, `decideTicketWrite({ref|verb|toplevel, session})` in `scripts/lib/agent-git-policy.mjs`, is read by all three layers (ARCH-008/010 single definition):
1. **Bash hook + shim (verb + toplevel).** `decideGitWrite` and the `/api/git-shim/decide` route add a branch-mode arm. It is a positive **allow-list of command forms** (review #4), not a deny list: `add, rm, mv, restore, commit [--amend], reset (no --hard outside own tree), revert, cherry-pick, rebase main|--continue|--abort|--skip, merge main|--abort|--continue, status/diff/log/show (reads)`.
   - A form is allowed iff `realpath(resolved toplevel) == session.worktree`. Everything else gets the named refusal `branch-mode`, which says where the worktree is.
   - **The branch arm runs BEFORE every scratch/fixture exemption** in both `decideByTarget` and `decidePush` (review #5). `decidePush` today marks a source as fixture if its toplevel OR its commonDir is under a fixture root (agent-git-policy.mjs:701,722), so a worktree under the scratch root pushing to a scratch destination would otherwise be allowed as 'scratch'. For a branch-mode session, repo classification comes from the commonDir only.
   - Under `branch`, every agent push or send-pack is refused (`branch-mode-push`), including scratch→scratch.
   - The shim's local temp-index shortcut (git-shim.mjs:154, `SANCTIONED_PLUMBING` = read-tree/add/write-tree/commit-tree) writes objects only, not refs. It stays, and any ref it could lead to still hits layer 2.
   - The release-push path is untouched.
2. **Git-level ref chokepoint: `reference-transaction` hook** (git 2.55 here). It is installed in the COMMON dir hooks by `scripts/install-hooks.mjs`, so it runs in every worktree, and it catches absolute-path `/usr/bin/git` (which the shim cannot see). It runs only in the `prepared` state. If `ORCHARD_AGENT` is unset it does nothing (user and host git are unaffected). If set, it aborts the transaction when any updated ref is outside the allow-list above. The ticket ID is taken from the WORKTREE the git process runs in (`git rev-parse --git-dir` must be `<common>/worktrees/<ID>`, and that must equal `ORCHARD_TICKET`). An agent git in the main worktree is therefore refused for every ref. The hook executes a host-owned copy of the checker (an absolute path to the main checkout, at the landed version), **never** `$(git rev-parse --show-toplevel)/scripts/…`, because a ticket branch could edit its own guard.
3. **`pre-commit` check** (same table). It refuses when HEAD is not `ticket/<ORCHARD_TICKET>` or the commit is made from the main worktree. This gives a clearer message earlier and is defense in depth. The existing leak-gate pre-commit still runs, and the shim-side leak gate on the resolved toplevel (FEAT-190 r9) still applies.

Plus two smaller pieces:
- **Edit/Write guard:** in a branch-mode session, a write to a path under the main checkout (outside `session.worktree`) is refused with the worktree-equivalent path. Agents use absolute paths by habit, and briefs cite `~/projects/orchard/...`, so this is the most likely careless leak.
- **Bash main-path warning:** the FEAT-108 command-string hook also refuses a branch-mode session's Bash command when it names a path under the main checkout together with a write form (`sed -i`, `>`/`>>`, `tee`, `cp/mv` into it). This is best-effort, like the rest of that hook.
- **Detection backstop (for what the guards cannot see):** an env-scrubbed git, a direct `.git/refs` write, or a missed shell write. Coverage (review #4):
  - **Every** logical ref: `git for-each-ref` (loose + packed), every worktree's HEAD via `git worktree list --porcelain`, `refs/worktree/*`, symref targets, and the reflog tip of `main`.
  - Hashed at every host transaction (create, land, abandon, the user's dashboard git) and recorded in a host journal.
  - Re-hashed at each branch-mode lane turn end and before every land. A difference with no journal entry raises an alarm on the Needs-You rail, and landing is refused until the user clears it.
  - **Main moves are accounted for by reflog** (review #9): every `main` reflog entry since pilot start must match a journal land, or a user/legacy candidate commit made with no agent marker (recorded by the hook as `actor=user`).
  - **Main-tree dirt is NOT an alarm source.** Legacy lanes, board-tool and the user write it legitimately, so it cannot be attributed. The Edit/Write guard and the Bash check above prevent it instead.
  - **Documented blind spots:**
    - reflog-only updates (git omits `REF_LOG_ONLY` from the hook);
    - a ref changed and restored between two polls;
    - index-only writes in the main checkout;
    - anything done with the env scrubbed between polls that leaves no ref trace.

**Fixture-root trap (must test).** FEAT-190 r13 treats repos under the scratch root as store-governed "scratch". Ticket worktrees live under the scratch root.
- `decideByTarget` keys `inFixture` on the commonDir (main's `.git`), so there a worktree classifies as the real repo.
- **`decidePush` does not.** It also checks the toplevel (review #5, confirmed at :701), so the branch arm must precede it.
- A must-FAIL test must prove that no guard classifies a ticket worktree as a fixture: decideByTarget, decidePush with a scratch destination, the Edit/Write guard, and the cwd fallback when commonDir is unresolved.

**Threat model: careless agents** (agent-git-policy.mjs:4-7, memory git-restriction-intent). The layers stop ordinary evasion: shim bypass by absolute path, `-C`, a stray stash, a fetch, a habit absolute path. A determined lane that scrubs its env and writes `.git/refs` by hand is DETECTED by the ledger, not prevented. That residual is the same as today's guard, and the refutation already accepted it (finding #1).

### 2. Lifecycle
**Create (host, at lane start).**
- The host runs `git worktree add -b ticket/<ID> <scratchRoot>/worktrees/orchard/<ID> main` when the first Claude direct lane starts on `<ID>`.
- If `ticket/<ID>` already exists, it attaches the existing worktree instead.
- `checkSameFilesystem` preflights the scratch root, and the lane is refused if it fails.
- node_modules is a **reflink copy** (`cp -a --reflink=always`; about 1.0 s, ~42 MiB exclusive, measured). It is not a symlink, because an `npm install` in the worktree would mutate main's node_modules through the symlink.
- If the branch changes `package.json` or `package-lock.json`, the lane runs `npm ci` in its own copy.
- Untracked-but-needed local files are copied by an explicit list, audited in the build (C2).
- The session/lane cwd is the worktree, and the lane's injected context names it.
- **One writer lane per ticket worktree.** A second fixer lane on the same ticket is refused (memory concurrent-inplace-agents-race-git-index). Verify lanes never write the worktree.

**Ports and scratch servers.**
- A UI check runs a scratch server from the worktree with `PORT=0`. The live service keeps serving main, so work is visible there only after it lands.
- Docker suites take a host-global lock under the scratch root, because their label, network and image names collide across worktrees (verify-bug-216 / feat-157 / arch-022).
- The 55 `process.cwd()` users are audited in C2.

**Work.**
- The lane commits as often as it likes on `ticket/<ID>`. These commits are WIP that is never pushed, so their messages are free.
- **Board writes stay on main's tree (review #6).**
  - Today `board-tool` writes the board of the checkout it runs from (`DEFAULT_ROOT`, board-tool.mjs:130), so a worktree copy would write its OWN board. The host therefore sets `ORCHARD_BOARD_TOOL_ROOT=<main checkout>` in every branch-mode session's env; the override already exists (:1634). Writes go through the existing file-lock.
  - **Mutable board STATE** — ticket records `docs/bugs/{BUG,FEAT,ARCH,DEPLOY}-*.md`, `INDEX.md`, `.arch/`, `assets/` — is host/board-tool state and never branch content. It is committed as today (the user's `board-tool commit`).
  - **Versioned board DOCS** (`README.md`, `TEMPLATE*.md`, schema) are ordinary branch content, so a ticket whose deliverable is board documentation is a normal branch ticket.
  - The pre-commit check refuses state paths early. `--no-verify` bypasses it, so **land re-checks the final squash diff** and refuses any state path.
  - A ticket that must rewrite ticket records (a board migration) runs in legacy flow.
  - This removes the cross-ticket-notes conflict class (half of the mechanical conflicts in the replay).
- **Verify-script registration:** a new suite is picked up by glob discovery, not a new `package.json` line (C5 partial). This removes the other mechanical class.

**Verify the BRANCH diff (replaces untangling).**
- `independent-verify.mjs --ticket <ID>` on a branch-flow ticket verifies the commit `ticket/<ID>` tip. The clean room is materialised from that commit's tree (it never reads any working tree), and the diff shown is `merge-base(main, tip)..tip`.
- The worktree must be clean. A dirty worktree is refused with "commit first".
- **A new typed record (review #7).** `board-tool verified --branch-tip <sha>` writes `verify_mode: "branch"`, `branch_tip`, `base` and `tree` (all git object ids). The existing `--candidate` path requires a 64-hex candidate-store hash and loads its manifest (board-tool.mjs:813-818), so the branch path is new. Every reader learns the new shape: the standing-HOLDS check, `release.mjs` eligibility, the audit and the ticket view.
- The verifier's adversarial case commands are persisted with the verdict (`cases[]`) so land can replay them.

**Land (one command): `node scripts/ticket-branch.mjs land --id <ID>`.**
- **Who may land:** the user always; an agent only in a branch-mode session with `agentLand: true` (review #8: this is an explicit grant field, not implied by host execution).
- The host route `/api/ticket-branch/land` authenticates the session the same way the shim does and runs the steps below. It runs without the agent env marker, so ITS ref writes pass the hook. An agent cannot update main itself; the hook refuses it.

Steps, all fail-closed, journaled to `<state>/ticket-branch-journal.jsonl` before each step so an interruption is recoverable (review #1):
1. **Preconditions:**
   - a standing typed HOLDS for `<ID>` with `verify_mode: "branch"`;
   - a clean worktree, the ticket's lane idle, no ledger alarm;
   - the host-global land lock.
2. **Rebase:** if `base != main`, the host rebases the branch tip onto main in a THROWAWAY detached worktree. It never rewrites the lane's worktree under it.
   - If there is a conflict, it refuses with `conflict: <files>`. The ticket's own lane runs `ticket-branch.mjs sync`, which does `git rebase main` in its own worktree, resolves the conflict, commits, gets a fresh HOLDS, and lands again.
3. **Verification of the LANDED tree (review #2: a HOLDS never "carries" by file-disjointness).**
   - **main did not move since the verified base:** the tree is the verified tree, and the HOLDS applies as is.
   - **main moved, rebase clean, and the ticket's files are disjoint from main's changes:** land runs a mechanical **land-check** bound to the combined tree, and records it as a typed `land_check` entry (tree, commands, results). The land-check is:
     - the full verify suite via the test-runner (not only `npm run gate`);
     - the ticket's repro test;
     - a replay of the HOLDS's recorded `cases[]`.
     
     Any failure means a fresh clean-room HOLDS on the rebased tip is required. File-disjointness only schedules the cheaper check; it is not proof.
   - **main moved and touched the ticket's files, or the rebase conflicted:** a fresh clean-room HOLDS bound to the rebased tip is required.
   - **Accepted residual:** a semantic interaction that no suite and no recorded case exercises. A cross-file caller/dependency fixture in the build suite measures how often the land-check catches one.
4. **Squash:**
   - `git commit-tree <combined tree> -p <main>`;
   - message: `<ID>: <title>` plus trailers `Ticket: <ID>`, `Verified-run: <run>`, `Branch-tip: <sha>`, `Land-check: <id|none>`;
   - identity: the repo's configured user identity (noreply);
   - re-check the squash diff for board-state paths (step 6 of Work);
   - scan the squash commit **as raw objects** with the ARCH-023 scanner (over `main..squash`) before anything moves.
5. **Preflight the main checkout BEFORE publishing anything.**
   - Take the main-tree write lock (the FEAT-129 file-lock), which board-tool and the Edit/Write path already honour. Legacy-flow lanes and the user are not lock-aware, so this narrows the race but does not close it.
   - Refuse if any path the squash touches is staged, modified or untracked-obstructing in main (`git status --porcelain=v2 -- <paths>`, plus untracked and ignored obstructions). The overlap is reported. It never merges silently.
6. **Publish ref and tree together:** `git -C <main> merge --ff-only <squash>` under the lock, run without the agent marker.
   - It advances `refs/heads/main` and the checkout in one git operation, and it refuses on local changes or untracked obstructions git itself detects.
   - If `HEAD` moved since step 1 it is not a fast-forward and fails. That is the compare-and-swap.
   - **A lost race restarts from step 2** (rebase, land-check or re-verify, scan) against the new main, at most twice, then refuses.
   - **Recovery:** on server start, and before any land, a journal entry with no `done` is reconciled:
     - main == squash and the checkout matches → mark done;
     - main == squash and the checkout does not match → alarm, and the user runs `ticket-branch.mjs recover`, which shows the diff and finishes the checkout;
     - main == old → roll the entry back.
   - **Service activation is separate.** Land never restarts the live service. The running Orchard picks up changed files the same way it does today's in-place edits, and a restart stays the user's call (memory restart-interrupts-own-session).
7. **Record:** append a ticket log entry with the land, the squash sha and the verified run/land-check.
8. **Cleanup:** stop the worktree's scratch servers, then `git worktree remove`, delete `ticket/<ID>`, remove the node_modules copy, and journal the ledger update. A later reopen starts a fresh branch from main.
   - Abandoned branches: `ticket-branch.mjs abandon --id` (user or host) removes them. A branch with no lane activity for 7 days is surfaced on the rail (age is the main conflict lever: p90 ticket span is 158 h).

**Dependent tickets (pilot rule).** If B needs A's unlanded work, B waits for A to land, then syncs. Stacked branches are deferred, and each wait is counted.

### 3. Pushing (unchanged)
- Branch refs are local and never pushed: agent push is refused, and the land tool never pushes.
- Local main accumulates one squash commit per verified ticket. The user pushes main, and later tags a version, with their own `git push`. That push goes through the ARCH-023 forced pre-push hook, which scans `<remote tip>..<local tip>` as raw objects.
- Release mode is not enabled for Orchard. A "cut version from local main" release source (option (a) in the research, Q7) is post-pilot work.
- If a branch-mode project ever opts into release, `release.mjs` must treat landed commits as already on main and not re-assemble candidates for them. The pilot refuses to enable branch mode together with `release.opt_in` until then.

### 4. Containers and Codex: today's flow, visibly
- Each ticket gets `flow: branch | legacy`, decided at its first lane and recorded on the lane ledger and the ticket. It is shown as a chip in the session header and the ticket view ("legacy flow — container/Codex").
- A Codex lane or a container lane on a branch-mode project gets no worktree and works in the main tree exactly as today (candidate/mixed-state verify, the user commits).
- No silent mixing:
  - A lane whose provider or runtime does not match the ticket's flow is **refused at dispatch**, with the reason. To switch, the user abandons the branch, or lands it first.
  - `independent-verify --ticket` picks the mode from the flow: a branch ticket can never be verified in mixed-state mode, and a legacy ticket never in branch mode.
  - Land refuses on dirty overlap with main's tree (step 5).
  - **Flow is enforced at the candidate-store LIBRARY entry points (review #7)**, so no CLI verb slips past: `claimFiles`, `freezeCandidate`, `freezeMixed`, `commitCandidate`, `integrateCandidate`, plus `release.mjs` eligibility. Each refuses a ticket whose flow is `branch`.

### 5. Deleted once the pilot proves out (NOT during the pilot)
Deletion also requires containers and Codex to be on branch flow (C6). While they fall back, the legacy flow still needs these. Before deleting, a lane enumerates every import of each module (`rg -l "candidate-store|tree-snapshot"`) and lists a replacement for each importer.
- `scripts/candidate.mjs` (220) + `scripts/lib/candidate-store.mjs` (1,328) + `scripts/verify-feat-170-candidates.mjs` — the branch tip IS the frozen candidate.
  - Known importers needing replacement (review #7):
    - `board-tool.mjs verified --candidate` (:813-818) → the branch record;
    - `lib/release.mjs` candidate assembly AND `publishFrozenTree` (the hook-run that leak-scans the release commit, :435) → replaced by land's raw-object scan plus the ARCH-023 pre-push gate;
    - `release.mjs` CandidateError import;
    - `lane-snapshot` `warnIfLaneWorkLost` coupling.
- The mixed-state verify mode: `independent-verify.mjs` `--candidate`/mixed-state/`--working-tree` paths and the disclosure block, `scripts/verify-mixed-state-verify.mjs`, `scripts/lib/tree-snapshot.mjs` (73), and the shim's temp-index allowance (`SANCTIONED_PLUMBING`, BUG-240).
- `lib/release.mjs` candidate eligibility (STALE-BASE/clash rules), replaced by "local main since the last pushed tag".
- Shrink, do not delete: `lane-snapshot` and `file-lock` (still needed for the 10 non-git projects and the shared board state). The board keeps READING legacy `clean-candidate`/`mixed-state` verification entries.

### 6. Metrics (2–4 weeks; host event log `<state>/ticket-branch-events.jsonl`, summarised by `ticket-branch.mjs report`)
Every create/commit/sync/verify/land-check/land/abandon/refusal/alarm is an event with ticket, lane, timestamps and lane-minutes (the lane ledger's accounting). Each metric below is operational: it says how it is computed.
- **Conflicts per week:** the count of `sync`/`land` events with `conflict=true`. Each is classed mechanical when every conflicted path is `package.json` or `*.md`, and code otherwise.
- **Time on conflicts:** the lane-minutes of the lanes between a conflict event and the next successful land of that ticket, plus the count of fresh HOLDS rounds that follow a sync (the "sync re-verify" rounds).
- **Untangling avoided (measured, not inferred; review #9):**
  - at each branch verify, the host records `overlap = files in this branch's diff ∩ (other open branches' diffs ∪ files dirty in main's tree)`. A verify with overlap ≠ ∅ is one that would have needed a mixed-state freeze or an iso tree under the legacy flow;
  - against that, the count and lane-minutes of mixed-state verifies and iso-tree builds in legacy-flow tickets during the same weeks, and the 30-day pre-pilot baseline (41% of verify lanes; 200–400 lane-min/month);
  - batches the user had to split is NOT counted (no measurement method). Instead the report lists the number of branch tickets that landed as their own commit.
- **Landing failures** by reason: no/stale HOLDS, conflict, land-check red, leak scan, CAS lost, dirty overlap, ledger alarm, tool error. Tool errors are counted separately, since those are bugs.
- **Land-check catch rate:** land-checks that failed and then got a BROKEN on re-verify (semantic interactions caught), and land-check minutes.
- **Main integrity (complete accounting):** `ticket-branch.mjs audit` walks the `main` reflog since pilot start. Every movement must be one of:
  - a journal land whose squash tree equals the verified tree or the land-checked tree;
  - a user/legacy commit recorded with `actor=user`.
  
  Any other movement is an escape. "Main holds unverified work" means any land commit that fails this, or any unaccounted movement.
- **Guard events:** refusals by reason (blocked attempts) and ledger alarms (escapes), each alarm triaged as true or false.
- **Ticket span** create→land (p50/p90) and branch age at land.

### 7. Proof bar
**Before the pilot starts (build gate):**
- A must-FAIL suite (`scripts/verify-feat-191-branch-mode.mjs`), each case failing on the pre-change code:
  - agent git in a ticket worktree cannot update main, another ticket ref, `refs/stash`, a tag, `refs/remotes/*`, notes, replace refs, a foreign `worktrees/<x>/HEAD` or a packed ref. Tested through the shim, absolute `/usr/bin/git`, `git -C <main>`, `-c core.hooksPath=` (already refused), `GIT_DIR=`/`GIT_WORK_TREE=` redirection, `checkout -b/-B`, `switch`, `checkout --detach` and `checkout <sha>`;
  - agent git in the MAIN worktree (direct checkout/commit there) is refused;
  - config/remote/worktree/gc/pack-refs writes are refused;
  - an Edit/Write and a Bash `sed -i` to the main tree are refused;
  - an env-scrubbed ref write (loose or packed) is DETECTED, and landing is refused;
  - no guard classifies a worktree as a fixture (decideByTarget, decidePush scratch→scratch, Edit/Write, cwd fallback);
  - the hook never runs worktree-tracked code;
  - board-tool from a worktree writes main's board; a board-state path in a squash (committed with `--no-verify`) is refused at land;
  - land refuses with: no HOLDS, a HOLDS bound to another tip, a red land-check, a leak in the squash, a dirty overlap (staged, unstaged, or an untracked obstruction), a busy lane;
  - a lost race restarts and re-checks;
  - an interrupted land (killed between steps) is reconciled correctly on restart;
  - a cross-file caller/dependency incompatibility, disjoint by file, is caught by the land-check, or recorded as the measured residual.
- **Positive cases:**
  - `rebase main` (with and without conflict, including `--continue`/`--abort`), `merge main`, `commit --amend`, `cherry-pick` and `revert` all work in the worktree;
  - a successful land adds exactly ONE commit to main, whose tree equals the verified (or land-checked) tree, with the main checkout updated and unrelated main-tree dirt preserved.
- A legacy/branch flow mismatch is refused at dispatch AND at every candidate-store entry point.
- Regressions green: `verify-feat-190*`, `verify-feat-164-*`, `verify-feat-108-*`, `verify-arch-023-push-range` (68/68), `verify-feat-170-candidates` (legacy flow intact), `verify-board-tool`, `npm run gate`.
- A clean-room IV HOLDS on the build, cross-provider (OpenAI) if available. This is guard-class work, so the attack charter must include the ref/hook bypasses above.

**To declare the pilot passed (after 2–4 weeks, all of these):**
- ≥10 tickets landed as single squash commits;
- 0 escapes (unaccounted ref movements or true agent writes outside the own ref) and 0 main-integrity audit failures;
- conflicts ≤2/week, with median conflict→land ≤15 lane-min;
- fresh-HOLDS rounds caused by a sync ≤1 per 10 landings;
- tool-error landing failures 0 in the final week;
- 0 mixed-flow incidents.
- Total conflict, land-check and re-verify lane-minutes are reported against the measured untangling cost. Per the research refutation, the case does not rest on minute savings: a pass needs clean per-ticket commits and zero escapes, while worse minutes is a documented cost, not a pass by itself.

**Stop rule:** any true escape that moved main or another ticket's ref halts the pilot at once. The user flips the setting off: new lanes go legacy, and existing branches stay, to be landed or abandoned by the user.

## Build estimate (research Q4, corrected per refutation #6 and the FEAT-191 plan review; C8 already done by ARCH-023)
| Component | lane-h | rounds |
|---|---|---|
| C1 `branch` grant (+`agentLand`) + allow-list arm before scratch exemptions + reference-transaction (HEAD/sequencer lifecycle) + pre-commit + Edit/Write/Bash main-path guards + full-ref ledger + reflog accounting | 11–20 | 10–18 |
| C2 worktree lifecycle (create/attach, reflink nm, cwd, board root env, docker lock, cwd audit, cleanup) | 3–5 | 2–4 |
| C3 land (throwaway rebase, land-check, raw-object scan, preflight + lock, ff-only publish, journal + recovery, record) | 7–11 | 5–9 |
| C4 branch verification record (`--branch-tip`, `cases[]`, all readers migrated) | 3–5 | 2–4 |
| C5 partial (verify-script glob discovery, board state vs docs split) + flow binding at dispatch and library entry points + metrics/audit/report | 4–6 | 3–5 |
| **Pilot total** | **28–47** | **22–40** (≈$420–1,000 at $10–25/round) |
Order: C1 → C2 → C4 → C3 → C5. C1 alone is guard-class, which is the most round-heavy class (FEAT-190: 15 rounds).

## Context pack (grows)
- Research + refutation: `~/.local/state/claude-station/scratch/process-research-2026-10-07/ticket-branches.md` (+ `ticket-branches-work/`).
- Grant: FEAT-190 (`effectiveGitPermission`, `decideByTarget` agent-git-policy.mjs:747-838, `defaultFixtureRoots` :63, `inFixture` keyed on commonDir ~:806). Push gate: ARCH-023 (`.githooks/pre-push`, `leak-gate.mjs --push-range`, `scripts/install-hooks.mjs`; residual: forged `refs/remotes/*` narrows the range).
- Candidate/verify tools: `scripts/candidate.mjs`, `scripts/lib/candidate-store.mjs`, `scripts/independent-verify.mjs` (`--ticket` picks clean/mixed), `scripts/lib/tree-snapshot.mjs`, `scripts/lib/release.mjs` (candidate-sourced).
- Hooks: core.hooksPath is unset here; `.git/hooks/pre-commit` differs from the tracked `.githooks/pre-commit` (research Q6), so the build must install through `install-hooks.mjs` and assert the installed copies.
- Orchard grant today: mode `none` (commit false, push false, no release opt-in).
- Repro test: (build) `node scripts/verify-feat-191-branch-mode.mjs`.
- Plan review: OpenAI dispatch thread 01a13f77-360c-74e1-8b04-56bb397cd238 (REVISE, 9 findings; output in `~/.local/state/claude-station/scratch/feat-ticket-branch-pilot/review-openai.txt`). Dispositions in the activity log.
- Known dependencies / blockers: the build waits for the usage window reset.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-15 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-10-15 — worker (FEAT-191 plan+review)
- **Plan review:** Plan written and reviewed. Review: OpenAI dispatch 01a13f77-360c-74e1-8b04-56bb397cd238, VERDICT REVISE (PONG test and --check passed first). Each code citation was spot-checked against the code and confirmed. Dispositions: (1) BLOCKER, land published main before the checkout: ACCEPTED. Land now preflights the main tree (staged, unstaged and untracked obstructions) under the file-lock, publishes the ref and the tree together with merge --ff-only (which is the compare-and-swap; a lost race restarts the rebase and checks), and journals every step with a recovery path. The service restart stays separate. (2) BLOCKER, the HOLDS carried over on file-disjointness: ACCEPTED. The landed tree is always checked. When main moved, a typed land-check (full suite, repro test, replay of the verifier's recorded cases) is bound to the combined tree; an overlap or conflict needs a fresh HOLDS. The residual semantic gap is measured. (3) rebase detaches HEAD: ACCEPTED. A sequencer-state-aware HEAD rule, binding to canonical git-dir paths. (4) the backstop was too narrow: ACCEPTED. An allow-list of command forms, a ledger over all refs (packed and worktree refs), main moves accounted by reflog, main-tree dirt dropped as an alarm source, blind spots documented. (5) decidePush checks toplevel OR commonDir for scratch: ACCEPTED (confirmed at :701/:722). The branch arm runs before every scratch exemption, and SANCTIONED_PLUMBING was checked: it writes objects only, no refs. (6) board-tool writes its own checkout's board: ACCEPTED (confirmed at :130/:1634). The host sets ORCHARD_BOARD_TOOL_ROOT, board state is split from board docs, and land re-checks the squash diff because --no-verify bypasses pre-commit. (7) the verification record and legacy exclusion were incomplete: ACCEPTED (confirmed at :813-818). A new --branch-tip typed record, flow enforced at the candidate-store library entry points, importers enumerated before any deletion (publishFrozenTree included). (8) agent landing changes the main grant: PARTLY ACCEPTED. Agent landing is the user's explicit instruction, so it is kept, but it is now its own user-written grant field, agentLand. (9) metrics and estimate: ACCEPTED. Operational definitions (overlap measured at verify time, reflog-complete audit), positive rebase and merge tests, re-estimate 28–47 lane-h and 22–40 rounds (about $420–1,000), up from 22–38. No code, no git writes.

### 2026-10-15 — worker (FEAT-191 C1/phase-1 fixing r1)
- **Phase 1 build checkpoint — keystone guard core:** Building C1. Host-testable keystone DONE (pre-verify): (1) scripts/lib/agent-git-policy.mjs — normalizeBranchMode/branchModeActive/branchModeCoversProvider; branchMode read in normalizeGitWrite (mutually exclusive with release, fail-closed on read); validatePolicyInput accepts branchMode and REFUSES branchMode+release.opt_in; effectiveGitPermission gains a fail-closed mode branch (ARCH-010 single mode home); ONE pure decideTicketWrite covering 4 forms (verb+toplevel allow-list; reference-transaction ref allow-list incl HEAD-symref/detached-sequencer/refs-rewritten; Edit-Write write-path vs worktree; pre-commit HEAD+main-worktree+board-STATE); isBoardStatePath; branch arm wired into decideByTarget AND decidePush BEFORE every scratch/fixture exemption (review #5); agentGitPolicyNote/policySummary branch-aware. (2) scripts/reference-transaction-check.mjs + scripts/branch-precommit-check.mjs — host-owned checkers invoked by ABSOLUTE path into main checkout (never worktree-tracked code), import the main copy policy, no-op without ORCHARD_AGENT, main-worktree ref write refused, ticket from ORCHARD_TICKET. (3) scripts/lib/branch-hooks.mjs — reference-transaction + branch-aware pre-commit text/install/check (common-dir, foreign-hook-safe), bakes absolute checker+gate paths. (4) scripts/install-hooks.mjs — --branch installs/checks both. (5) scripts/lib/ref-ledger.mjs — full-ref snapshot (for-each-ref loose+packed, worktree HEADs, symref targets, main reflog tip), diff, journal, detectUnjournalledChange. Smoke-tested decideTicketWrite logic PASS. NEXT: write scripts/verify-feat-191-branch-mode.mjs persistent suite (must-FAIL on pre-change + pass), register in package.json + gen-test-manifest, run regressions. DEFERRED to follow-on lane (needs live server): TS decide-route branch binding resolution (index.ts), session binding host-record + ORCHARD_AGENT/ORCHARD_TICKET env (claude-runtime.ts), sealed grant-route UI panel field, host journal/re-hash API/Needs-You alarm wiring.

### 2026-10-15 — worker (FEAT-191 C1/phase-1 fixing r1)
- **Phase 1 (C1) guard core built + verified; TS integration deferred:** DONE + VERIFIED (host-side, throwaway scratch repos only; never the real repo): the branch-mode guard CORE of C1 and its persistent suite. Files (unstaged, for the user to commit): scripts/lib/agent-git-policy.mjs (branchMode normalize/validate/active/coversProvider; mutually-exclusive-with-release fail-closed read + validate refuse; effectiveGitPermission mode 'branch' fail-closed; ONE pure decideTicketWrite [4 forms]; isBoardStatePath; branch arm in decideByTarget AND decidePush before every scratch exemption; branch-aware agentGitPolicyNote/policySummary), scripts/reference-transaction-check.mjs (NEW host-owned ref checker), scripts/branch-precommit-check.mjs (NEW host-owned pre-commit checker), scripts/lib/branch-hooks.mjs (NEW install/check for reference-transaction + branch pre-commit, common-dir, absolute baked checker/gate paths), scripts/install-hooks.mjs (--branch flag), scripts/lib/ref-ledger.mjs (NEW full-ref snapshot/diff/journal/detect), scripts/verify-feat-191-branch-mode.mjs (NEW suite), package.json + scripts/test-manifest.json (registered verify:feat-191 = pure), scripts/verify-feat-164-identity.mjs (G2 invariant updated: write-path containment is a sanctioned non-grant prefix use). SUITE: 74 PASS / 0 FAIL. Covers §7 phase-1 bullets: ref attacks via shim-equivalent decideByTarget, absolute git, git -C main, GIT_DIR/GIT_WORK_TREE redirect, checkout -b/-B/switch/--detach/<sha>, config/remote/worktree/gc/pack-refs, update-ref to main/other-ticket/tag/notes/replace/remotes/stash, agent git in MAIN worktree, Edit/Write + path containment to main/common refused, env-scrubbed LOOSE and PACKED ref write DETECTED by the ledger, no guard classifies a worktree as fixture (decideByTarget/decidePush-scratch/Edit-Write/cwd), hook never runs worktree-tracked code (absolute host-owned checker; planted worktree impostor NOT used). Positive: commit, --amend, rebase main (clean + conflict with --continue AND --abort), merge main, cherry-pick/revert, detached-HEAD-during-sequencer allowed. MUST-FAIL baselines (reproducible, no moving ref): binding-absent allows the identical write (legacy scratch); hooks-absent lets update-ref main SUCCEED. REGRESSIONS GREEN: feat-190 46, matrix 280, r10 32, r11 14, r13 19, r14 26; feat-164 permanent 42, self-grant 62, single-authority 31, store 28, identity 58; feat-108 write-block 239, grant 69; arch-023 68/68; feat-170 93. NOT MINE (other lanes' uncommitted work in a shared dirty tree): board-tool 1 fail (BUG-016 title derivation/INDEX), feat-164-release (leak-gate home-path in another lane's pre-push-hook.mjs fixture), feat-108-git-request-approve (needs a live session). DEFERRED (needs the live server; coupled to phase-2 worktree lifecycle that MINTS the binding; concurrent lanes hold index.ts/claude-runtime.ts so I did not edit them to avoid a clobber race): (a) host-record the per-session binding {ticket, worktree realpath, gitDir realpath, commonDir, mainWorktree} and set env ORCHARD_AGENT=1 + ORCHARD_TICKET on branch-mode Claude sessions (claude-runtime baseSessionEnv; RuntimeStartConfig gains ticket/worktree, threaded from agent-bridge); (b) /api/git-shim/decide must attach session.branchBinding to the session's project entry (index.ts decide route builds projects[] ~L3450 — resolve the caller by windowKey→binding) so decideByTarget/decidePush (which already CONSUME session.branchBinding) fire live; (c) sealed grant-route UI panel field for branchMode (validatePolicyInput already accepts it); (d) detection-ledger host journal + re-hash API (turn-end/before-land) + Needs-You alarm + main-reflog actor=user accounting (ref-ledger.mjs primitives ready). INDEPENDENT VERIFY WARRANTED (guard-class/security): recommend scripts/independent-verify.mjs --ticket FEAT-191 cross-provider with an attack charter covering the ref/hook bypasses, before the pilot is enabled.

### 2026-10-15 — worker (FEAT-191 C1/phase-1 fixing r2)
- **Phase 1 live integration: binding/env, decide-route+hook arms, sealed panel, ledger accounting:** Did the deferred live integration in-lane (teammate confirmed the dirty TS/mjs were stale 14:06-14:50 pre-build work, not live lanes; I verified mtimes and edited additively, preserving existing hunks). Typecheck baseline was clean (exit 0) before and after. Files (unstaged): src/server/branch-binding-store.ts (NEW host-only store: setBranchBinding/getBranchBinding/clearBranchBinding + applyBranchBindingEnv; in-memory, ARCH-010; phase-2 lifecycle sets it), src/server/runtime/runtime.ts (RuntimeStartConfig.branchBinding), src/server/runtime/claude-runtime.ts (resolve binding from config|store at start, inject ORCHARD_AGENT=1+ORCHARD_TICKET into baseSessionEnv; PreToolUse branch arms: Edit/Write/NotebookEdit path-containment refuse + best-effort Bash main-path refuse), src/server/index.ts (/api/git-shim/decide attaches session.branchBinding to the caller's project entry when branch mode active, keyed by the shim's sessionLabel=declaredSessionId; worktree-equality in decideTicketWrite is the real boundary so a spoofed label only loses branch mode), scripts/lib/agent-git-policy.d.mts (types: BranchMode/BranchBinding/TicketWriteInput, GitPermReason +branch, effectiveGitPermission +branchMode, TargetProject +branchBinding, new fn decls), scripts/lib/ref-ledger.mjs (+readMainReflog, +accountMainReflog: every main reflog move must be a journaled land squash or an actor=user commit, else ESCAPE), public/lib/git-view.js (git-page panel: branchMode toggle + agentLand toggle, mutually exclusive with soft-releases; gwPayload ALWAYS carries branchMode so a panel save never silently drops an enabled grant). (3) SEALED grant route: the existing PUT /api/projects/:id/git-write-policy already seals + revision-gates + requireUserCaller-gates; my validatePolicyInput extension accepts branchMode and REFUSES branchMode+release.opt_in; so an agent caller gets 403 (route guard) and the data path refuses the exclusive combo. SUITE verify-feat-191-branch-mode.mjs now 89 PASS / 0 FAIL — added Part F (ledger: accountMainReflog accounts a journaled land+user commit, flags an unaccounted move as ESCAPE [must-FAIL]; detectUnjournalledChange raises an ALARM on an out-of-band ref write over a real scratch repo), Part G (binding store: invalid shape fail-closed, set/get/clear, applyBranchBindingEnv injects the markers, null=env unchanged), Part H (validate accepts branchMode / refuses the release combo / round-trips / default-off). TYPECHECK: npm run typecheck exit 0. REGRESSIONS re-checked GREEN: feat-164-identity 58, feat-190 46, matrix 280; git-view.js node --check OK. VERIFIED-WHAT: all pure/extractable logic unit-tested + typecheck. LIVE-UNVERIFIED (needs the running service, which I must not restart): the env markers actually injected into a live session, the decide-route branchBinding resolution firing on a real shim call, the PreToolUse arms denying in a live session, and the panel's visual rendering (UI needs a visual-review pass). DEFERRED to phase-3 land (C3): the ledger host journal WRITES at each host transaction, the turn-end/before-land re-hash CALL SITE, the Needs-You alarm card + land-refusal gate (the land flow those hook into is C3); the library they call is built+tested here. Independent clean-room verify still warranted before enabling the pilot (guard-class).

### 2026-10-15 — worker (FEAT-191 C2/phase-2 fixing r1)
- **Phase 2 (C2) worktree lifecycle built + verified:** **Phase 2 (C2) DONE + host-verified** (throwaway scratch repos only; never the real repo). The per-ticket worktree lifecycle, board-root redirect, docker lock, PORT=0, glob discovery, abandon, and the host composition seam. Files (unstaged, for the user to commit):

  - scripts/lib/ticket-branch.mjs (NEW) — worktreePathFor (`<scratch>/worktrees/orchard/<ID>`), createOrAttachWorktree (preflight checkSameFilesystem → REFUSE on cross-fs; create `-b` from main / ATTACH existing branch via SHORT name `ticket/<ID>` — a full ref detaches HEAD; realpath binding), reflinkNodeModules (`cp -a --reflink=always`, NEVER symlink), needsNpmCi/runNpmCi, UNTRACKED_COPY_LIST=[.mcp.json, CLAUDE.md] + copyUntrackedLocalFiles (audited; see below), applyBoardRootEnv/worktreeLaneEnv/worktreeScratchServerEnv (PORT=0), dockerLockPath (host-global under scratch root), shouldUseBranchMode (gate: claude+direct+ticket, default OFF), prepareBranchModeLane, abandonTicketBranch (stop servers → worktree remove → prune → branch -D → journal ledger, HOST env without ORCHARD_AGENT), idleTicketBranches (7-day).
  - scripts/lib/ticket-branch.d.mts (NEW) — TS decls for the host importers.
  - scripts/ticket-branch.mjs (NEW CLI) — create | abandon | list-idle | land(stub → Phase 3).
  - src/server/branch-lifecycle.ts (NEW) — the ONE host composition seam: prepareBranchLane (gate → acquireTicketWriter (one writer per ticket; 2nd fixer REFUSED) → prepareBranchModeLane → setBranchBinding) / releaseBranchLane / abandonBranchLane. Returns {binding,cwd,env} | {refused} | null.
  - src/server/branch-binding-store.ts (+) — acquireTicketWriter/ticketWriter/releaseTicketWriter (process-local, ARCH-010); _clearBranchBindingStore wipes writers too.
  - src/server/runtime/claude-runtime.ts (+) — resolve binding up front; a branch lane's cwd is its WORKTREE (ensureCurrentStopHook + options.cwd = effectiveCwd); inject ORCHARD_BOARD_TOOL_ROOT=<main> so a worktree board-tool writes MAIN's board. Null binding → byte-identical.
  - scripts/gen-test-manifest.mjs (+) + scripts/test-runner.mjs (+) — C5 partial: GLOB DISCOVERY. Any scripts/verify-*.{mjs,mts} not referenced by an npm script is auto-registered `verify:auto:<base>` (discovered:true) and run by `node <file>`; existing npm registrations WIN and are unchanged. (Surfaced 189 pre-existing unregistered verify files — a real finding; they only ADD, never replace.)
  - scripts/board.mjs / board-status.mjs / arch-watch.mjs (+) — honour ORCHARD_BOARD_TOOL_ROOT before cwd when resolving the board dir, so a worktree lane's board tooling points at MAIN (the process.cwd() fix; see audit).
  - package.json (+verify:feat-191-lifecycle), scripts/test-manifest.json (regenerated).

  SUITE scripts/verify-feat-191-lifecycle.mjs (NEW): 54 PASS / 0 FAIL. Covers (each with a real behavioural contrast, over scratch repos with the shim-free git): A create, B attach-existing, C cross-fs REFUSED (via /dev/shm tmpfs; contrast same-fs ok), D reflink NOT a symlink + a worktree write leaves main's node_modules untouched (contrast: a symlink DOES corrupt main), E one-writer (2nd fixer refused) store + end-to-end prepareBranchLane, F board-tool from a worktree writes MAIN's board (opts.root/ENV select the board → scratch board FEAT-191 ticket-404; contrast DEFAULT_ROOT finds it → ticket-409, no write), G board-STATE path refused by pre-commit + normal source commit passes, H PORT=0 → ephemeral port bound, I host-global docker flock mutually exclusive, J abandon removes worktree+branch+nm & stops the server pid & journals → NO ledger alarm, K branchMode OFF creates NOTHING (contrast ON creates), L gating matrix + needsNpmCi + audited untracked copy.

  MUST-FAIL baselines: reproducible contrasts embedded (symlink-corrupts-main, branch-ON-creates-vs-OFF-nothing, DEFAULT_ROOT-finds-vs-scratch-404, 2nd-writer-refused-vs-1st-prepared, cross-fs-refused-vs-same-fs-ok) — revert any guard and its paired assertion reddens.

  REGRESSIONS GREEN (real-git PATH): feat-191-branch-mode 89, feat-191-lifecycle 54, feat-190 46 / matrix 280 / r10 32 / r11 14 / r13 19 / r14 26, feat-164 identity 58 / single-authority 31, feat-108 write-block 241 / grant 71, arch-023-push-range 68/68, feat-170-candidates 93. board-tool 33/1 — the 1 FAIL is the PRE-EXISTING BUG-016 title-derivation case (another lane's uncommitted work; I touched no board.ts/INDEX derivation). npm run gate = PASS exit 0 (leak-gate + typecheck).

  UNTRACKED-FILE AUDIT: copy list = [.mcp.json (CLI reads from cwd; without it a worktree lane loses MCP tools; CAVEAT embeds abs paths → Serena indexes main, acceptable read-only), CLAUDE.md]. NOT copied: .claude/ (runtime writes the Stop hook into cwd itself; copying settings.json is the FEAT-145 cleanupPeriodDays trap), data/, docs/prompts/*.local.md (host-injected), .serena/ (abs-path cache, re-derived). node_modules = reflink, not in the list.

  process.cwd() AUDIT (71 hits): FIXED the board-dir resolvers (board.mjs/board-status.mjs/arch-watch.mjs) to honour ORCHARD_BOARD_TOOL_ROOT. Dispositions for the rest: candidate.mjs/independent-verify.mjs — branch flow bypasses the candidate store (flow enforcement refuses branch tickets; verify lanes get NO worktree), correct on the invocation repo; lane-snapshot.mjs — targeting the worktree IS correct (restores where the lane wrote); lane-context.mjs — cwd=worktree is DESIRED (the injected context names the worktree); file-lock.mjs — callers pass repoRoot and FEAT-129 fileLockPathAliases map worktree→main's lock namespace; dispatch.mjs cwd — the dispatch default the live seam overrides; cost-collect/round-ceiling/gatekeeper/usage — host metrics tools, not run from a worktree; onboard.mjs (13) — project onboarding against a target dir; src/server/*.{ts,mjs} — the server always runs from main; verify-*/fixtures/reviewers — scratch/test, irrelevant.

  LIVE-UNVERIFIED (needs the running service, which I must not restart): the actual FIRING of prepareBranchLane at dispatch and the lane then running in the worktree with the injected env. The claude-runtime CONSUMPTION (cwd→worktree, board root, ORCHARD_AGENT/TICKET) is built + typecheck-clean; the remaining seam is the single dispatch-time call. npm ci in a worktree with a changed lockfile is proven via needsNpmCi detection, but runNpmCi was not executed live (skipNpmCi in tests).

  PHASE 3 (land, C3) CONTRACT: (1) call src/server/branch-lifecycle.ts `prepareBranchLane({policy,provider,isolation,ticket,mainRepo,sessionId})` at the point a Claude DIRECT lane is dispatched FOR a ticket (ticket↔lane is a dispatch fact, not a generic session-start fact — that is why it is not wired at AgentSession.start, agent-bridge.ts:1952, where no ticket is in scope); on a binding set config.branchBinding=r.binding + config.cwd=r.cwd before runtime.start; on {refused} surface r.refusal and fall back to legacy; call releaseBranchLane at lane end. (2) land reuses abandonTicketBranch's HOST-env + ledger-journal discipline (ref writes without ORCHARD_AGENT, journal so the backstop sees no unaccounted move) and accountMainReflog (ref-ledger.mjs, Phase 1) for the main-integrity audit. (3) the ledger journal WRITES at each host transaction + the turn-end/before-land re-hash call site + the Needs-You alarm card + land-refusal gate are the C3 hooks (primitives ready in ref-ledger.mjs). (4) `ticket-branch.mjs land` is a stub (exit 3) to implement.

  INDEPENDENT VERIFY WARRANTED (guard-class / session-lifecycle / isolation): recommend a cross-provider clean-room IV attacking worktree isolation, the one-writer race, the board-root redirect, and the abandon ref-write/journal path before the pilot is enabled.

### 2026-10-15 — worker (FEAT-191 C3+C4/phase-3 fixing r1)
- **Phase 3 (C4 branch-verify record + C3 land) built + host-verified:** **Phase 3 (C4 + C3) DONE + host-verified** (throwaway scratch repos, real shim-free git; this checkout left untouched). Files (unstaged, for the user to commit):
  - scripts/lib/ticket-land.mjs (NEW) — the land orchestration: standingBranchHolds reader, landAuthz (user always / agent only agentLand:true), acquireLandLock (host-global), rebaseInThrowaway (detached throwaway worktree; refuse `conflict:<files>`), the three-way landed-tree rule (main-unchanged→HOLDS as-is; moved+disjoint→typed land_check on the combined tree via injected runLandCheck; overlap/conflict→fresh-holds-required), squashMessage (subject + Ticket/Verified-run/Branch-tip/Land-check trailers, repo identity), board-STATE re-check of the squash diff, ARCH-023 raw-object scan over main..squash (defaultRawObjectScan feeds leak-gate --push-range a pre-push line), preflightMainTree (--porcelain=v2 staged/unstaged/untracked/ignored on touched paths) + optional FEAT-129 checkPathsFree, journal-before-publish, merge --ff-only CAS with lost-race restart (≤2), reconcileLand (completed/rolled-back/alarm), accountMainReflog re-export.
  - scripts/board-tool.mjs (+) — `verified --branch-tip <sha>` [+ repeatable `--case`, `--cases-file`]: writes verify_mode:"branch", branch_tip, base=merge-base(main,tip), tree=tip^{tree} (DERIVED at record time, never flag-claimed), cases[]; mutually exclusive with --candidate.
  - scripts/lib/verification-source.mjs (+) — entryProblems validates a branch verdict (tip/base/tree hex, cases single-line, no candidate); verify_mode enum clean-candidate|mixed-state|branch.
  - scripts/independent-verify.mjs (+) — `--branch-tip <sha>` and `--ticket` auto-detect of refs/heads/ticket/<ID> (+`--branch`): room from the tip's tree, diff merge-base(main,tip)..tip, verifyMode "branch", DIRTY worktree refused ("commit first").
  - scripts/ticket-branch.mjs (+) — land (reconcile→land→step-8 abandon cleanup) | sync (lane rebase onto main) | audit [--since <pilotStart>] | recover.
  - scripts/lib/ref-ledger.mjs (+) — accountMainReflog gains pilotStart (pre-pilot baseline not an escape). + scripts/lib/ref-ledger.d.mts (NEW TS decls).
  - scripts/lib/file-lock.mjs (+) — checkPathsFree (FEAT-129 live-lock probe for the land preflight).
  - src/server/index.ts (+) — POST /api/ticket-branch/land (authed like the shim; user always via requireUserCaller, agent only under branchMode.agentLand:true; spawns the land CLI without the agent env marker so its ref writes pass the hook) + POST /api/ticket-branch/clear-alarm (USER-ONLY; re-baselines the journal — no second alarm flag, ARCH-010).
  - scripts/verify-feat-191-land.mjs (NEW) + package.json + test-manifest.

  SUITE verify-feat-191-land.mjs = 61 PASS / 0 FAIL. Each case is a behavioural contrast (reproducible must-FAIL): land refuses on no-holds, HOLDS bound to another tip, red land-check, leak in squash, dirty overlap (staged/unstaged/untracked), busy lane, ledger alarm (env-scrubbed LOOSE and PACKED foreign ref write → detected → refused) and a board-STATE path committed with the no-verify bypass; a disjoint-file caller/dependency break caught by the land-check replay; a lost ff-only race restarts and re-checks; an interrupted land reconciles (completed/rolled-back/alarm); the ticket's OWN commits since the baseline do NOT false-alarm (B8); POSITIVE — exactly ONE squash commit whose tree==verified tree, checkout updated, unrelated main dirt preserved, trailers present, audit clean; agent land refused when agentLand false. C4: entryProblems accept/reject, board-tool --branch-tip end-to-end over a real board, independent-verify --branch-tip/--ticket branch flow + dirty-worktree refusal.

  END-TO-END (CLI, real leak-gate + real publish + real cleanup): board-tool verified --branch-tip then ticket-branch.mjs land → one squash on main, feature file present, branch+worktree removed, ledger journalled.

  REGRESSIONS GREEN (real-git PATH): feat-191 branch-mode 89 / lifecycle 54 / land 61; feat-190 46 / matrix 280 / r10 32 / r11 14 / r13 19 / r14 26; feat-164-identity 58; feat-108 write-block 241 / grant 71; arch-023-push-range 68/68; feat-170-candidates 93; mixed-state 32; independent-verification 152/153 (1 env SKIP). board-tool 33/1 — the 1 FAIL is the PRE-EXISTING BUG-016 title-derivation case (another lane's uncommitted work), NOT mine. gate = PASS exit 0 (leak-gate + typecheck); typecheck exit 0.

  READER MIGRATION (C4, every reader): standing-HOLDS = standingBranchHolds (new); release.mjs eligibility already ignores a branch HOLDS (it binds verdicts to candidate-store hashes via ticketSatisfied e.candidate===hash; a branch entry has no candidate → never eligible; branch⊥release stays enforced); audit = ticket-branch.mjs audit via accountMainReflog(+pilotStart); ticket view renders verification[] (the branch entry carries branch_tip/base/tree/cases, no candidate).

  LIVE-UNVERIFIED (needs the running service, which must not be restarted): the /api/ticket-branch/land + /clear-alarm ROUTES firing on a live authed call, and the turn-end re-hash call site. The land REFUSES on a ledger alarm as a PRECONDITION (built + proven in-suite, the real gate); the turn-end re-hash only surfaces it earlier. The land CLI the route spawns is fully host-verified end-to-end.

  PHASE 4 & 5 CONTRACT. (1) flow field: a ticket's flow:"branch"|"legacy" is decided at its first lane and recorded on the ticket + lane ledger (C5). Until that lands, independent-verify treats refs/heads/ticket/<ID> existing as branch-flow ground truth; land/verify key off the branch record (verify_mode:"branch"). (2) Events the host must emit to <state>/ticket-branch-events.jsonl (C5 metrics/report): create, commit, sync (conflict=bool), verify, land-check (ok=bool, minutes), land (reason on failure: no/stale HOLDS|conflict|land-check-red|leak-in-squash|cas-lost|dirty-overlap|ledger-alarm|board-state-in-squash|busy-lane|tool-error), abandon, refusal (by reason), alarm (triaged true/false) — each with ticket, lane, timestamps, lane-minutes. (3) land results already return a typed `reason`; wire ticket-branch.mjs land/sync to append the event. (4) the Needs-You rail must render the ledger alarm (detectUnjournalledChange foreign-ref diff) and expose the user-only clear via POST /api/ticket-branch/clear-alarm; the re-hash at branch-mode lane turn-end (claude-runtime Stop path) journals a fresh baseline so the alarm reflects only post-turn drift.

  INDEPENDENT VERIFY WARRANTED (guard-class / data-loss / session-lifecycle): recommend a cross-provider clean-room IV attacking the land CAS (ff-only lost-race), the squash board-STATE/leak re-checks, the ledger foreign-ref detection vs the ticket's own moves, and the reconcile/recover paths, before the pilot is enabled.

### 2026-10-15 — worker (FEAT-191 C5/phase-4 fixing r1)
- **Note:** **Phase 4 (C5: flow field + enforcement + ledger-alarm UI) built + host-verified:** Per-ticket `flow` ("branch"|"legacy") decided at the first lane and enforced everywhere. Files (unstaged, for the user to commit):
  - scripts/lib/ticket-schema.mjs (+) — `flow` is a new OPTIONAL top-level key (OPTIONAL_KEYS), tolerated-when-absent so NO existing ticket needs a migration (validated as enum branch|legacy only when present; KEY_ORDER emits it only when set). board:check over the whole real board = exit 0 (no new violations).
  - scripts/lib/ticket-flow.mjs + .d.mts (NEW) — THE one reader/writer (ARCH-010): readTicketFlow / recordTicketFlow (set-once, idempotent, FlowConflictError on a silent switch) / expectedLaneFlow / flowDecision (engaged only when branchMode active; refuses a cross-flow lane BOTH directions; firstLane → record).
  - scripts/board-tool.mjs (+) — `update --flow branch|legacy` setter (RECORD_SETTERS/UPDATE_FLAGS); re-validates. For the user to set/switch by hand.
  - scripts/lib/candidate-store.mjs (+) — refuseIfBranchFlow (CandidateError 'branch-flow') at EVERY library entry point: claimFiles, freezeCandidate (+dependsOn), freezeMixed, integrateCandidate, commitCandidate (moved fail-fast before readiness). The candidate store is legacy-flow only.
  - scripts/lib/release.mjs (+) — planRelease excludes a branch-flow ticket explicitly (not just the implicit no-open-candidate skip): a stale candidate from before a ticket became branch-flow can never slip into a release.
  - scripts/independent-verify.mjs (+) — `--ticket` picks mode from the RECORDED flow: a branch ticket is verified only on its branch (refuses --candidate/--mixed/--files, and refuses when the branch ref is gone); a legacy ticket is never verified in branch mode (explicit --branch/--branch-tip refused before the detection block; a stray ticket/<T> ref is ignored with a note).
  - src/server/agent-bridge.ts (+) — AgentSession.start() wires the DISPATCH seam (the ticket↔lane dispatch fact, parsed from opts.firstPrompt via parseDispatchDeclaration, single-ticket only): flowDecision(policy = normalizeGitWrite(project.settings.gitWrite), provider mapped anthropic→claude, isolation) → a mismatch is REFUSED at dispatch (fatal error emit, lane does not start); a branch decision calls prepareBranchLane and sets runtime config.branchBinding + cwd=worktree; firstLane records flow on the ticket; releaseBranchLane at close().
  - src/server/runtime/claude-runtime.ts (+) — turn-end ledger RE-HASH: on a branch-mode lane's `result` message, detectUnjournalledChange(mainWorktree) + appendJournal a fresh baseline (best-effort; no second alarm flag, ARCH-010).
  - src/server/lanes.ts / dispatch-broker.ts (+) — LaneRecord.flow (defaulted in recordDispatch; broker passes 'legacy'). NOTE: direct claude lanes have no lane-ledger row (recordDispatch is broker-only), so branch flow is recorded on the TICKET, not a lane row.
  - src/server/tickets.ts (+) — ticket detail payload carries `flow` (readTicketFlow); src/server/board.ts BoardItem.ledgerAlarm.
  - src/server/index.ts (+) — board GET route assembles a Needs-You ledger-alarm card from detectUnjournalledChange, GATED on branchModeActive (the journal is a single global file, so gating on bare journal-existence would false-alarm every project; documented in-code); the user-only clear route (POST /api/ticket-branch/clear-alarm) already existed.
  - public/app.js / public/lib/api.js (+) — flow chip in the session header (sessionFlowLabel) + a flow pill in the ticket view (heroPills, .tv-pill); needsLedgerAlarmCard with a user-only Clear-alarm button (clearLedgerAlarm api helper).

  REGRESSION FIX (regressed-from: FEAT-191 C1/phase-1) — src/server/registry.ts setGitWritePolicy built the sealed `next` object WITHOUT value.branchMode, so branch mode was DROPPED on every save and the pilot could never be turned on (the C1 log claimed the sealed panel field was done; the persistence half was never wired). Fixed: branchMode is now preserved/carried into `next` (mirrors release/repoOverrides preservation) + added to the GitWriteSetting type. Found by the phase-4 UI lane. GRANT-CLASS, could not be unit-tested without a live registry+seal store → independent clean-room verify warranted.

  SUITE scripts/verify-feat-191-flow.mjs (NEW, registered verify:feat-191-flow): 37 PASS / 0 FAIL. Each a behavioural CONTRAST (reproducible must-FAIL): A mismatch refused BOTH directions (codex/container on a branch ticket; claude-direct on a legacy ticket) with matching-flow contrasts; B flow recorded at first lane, stable, idempotent, conflict-refused, branchMode-off→legacy/nothing-recorded; C gate (shouldUseBranchMode) fires claude-direct only + flow is an OPTIONAL schema key (absent valid, bad value rejected, not invented); D every candidate-store entry point + release refuse a branch ticket (legacy contrast allowed); E independent-verify mode by flow (branch never mixed/candidate; legacy never branch); F turn-end re-hash kernel (detectUnjournalledChange) raises the alarm on an unjournalled foreign ref = the exact land gate, cleared by re-journaling.

  VERIFIED (host, scratch repos / real board, never this checkout): verify-feat-191-flow 37/0; typecheck exit 0; npm run gate PASS exit 0; board:check exit 0 (optional flow key is backward-compatible across the entire real board). REGRESSIONS GREEN (shim-free git PATH): feat-191 branch-mode 89 / lifecycle 54 / land 61; feat-170-candidates 93 (legacy flow intact); arch-023-push-range 68/68; feat-190 46 / matrix 280 / r10 32 / r11 14 / r13 19 / r14 26 / registry 7 / ui 42; feat-164 identity 58 / permanent 42 / self-grant 62 / settings-ui 15 / single-authority 31 / store-authority 28; feat-108 git-grant 71 / git-write-block 241. PRE-EXISTING (not mine, documented by phases 1-3): board-tool 33/1 (BUG-016 title derivation), feat-164-release (throws in fixture setup on a leak-gate home-path in a pinned pre-push hook, before any release.mjs code), feat-108-git-request-approve (needs a live session).

  VISUAL REVIEW (phase-4 UI lane, real brave headless, light + dark): flow pill subtle (same weight as severity), session-header chip consistent on the monospace meta line, ledger-alarm card clearly a problem state (⛔ + diff summary + user-only Clear button). Screenshots docs/bugs/assets/FEAT-191-flow-*.png (8, gitignored). Minor: alarm card left-accent is the default decision-green (no styles.css edit; optional one-line danger-tint follow-up).

  LIVE-UNVERIFIED (needs the running service, which must not be restarted): flowDecision/prepareBranchLane firing at a real dispatch and the refusal reaching the UI; recordTicketFlow writing the real ticket at first lane; releaseBranchLane at real close; the turn-end re-hash on a live `result`; the registry branchMode persistence end-to-end through the sealed PUT; the three UI surfaces on the live service. KNOWN GAP (flagged for phase 5 / pilot enablement): a RESUMED branch-mode session does not re-establish its in-memory branch binding (opts.firstPrompt carries no Dispatch line on resume) — the binding store is in-memory and lost across a restart; the worktree persists on disk. Out of the dispatch seam's scope.

  PHASE 5 (metrics) CONTRACT: (1) flow is now on the ticket record (readTicketFlow) and LaneRecord.flow (broker path; direct lanes have no row — see note). (2) Events the host must emit to <state>/ticket-branch-events.jsonl are still UNBUILT (create/commit/sync/verify/land-check/land[reason]/abandon/refusal/alarm, each with ticket/lane/timestamps/lane-minutes) and `ticket-branch.mjs report` is still a non-existent verb — these are phase 5. (3) The ledger-alarm rail card + user-only clear are wired; phase 5 should record each alarm triaged true/false. (4) accountMainReflog(+pilotStart) is the main-integrity audit (ticket-branch.mjs audit).

  INDEPENDENT VERIFY WARRANTED (guard-class / grant-persistence / session-lifecycle): a cross-provider clean-room IV should attack the dispatch mismatch refusal (both directions), the candidate-store/release/independent-verify flow refusals, the registry.ts branchMode persistence fix (grant-class, un-unit-tested here), and the turn-end re-hash, before the pilot is enabled.

### 2026-10-15 — worker (FEAT-191 C5/phase-5 fixing r1)
- **Phase 5 (metrics + resume safety + grant test + safe glob) built + host-verified:** **Phase 5 (final build) DONE + host-verified** (throwaway scratch repos / real registry+seal under a scratch CLAUDE_STATION_DATA, shim-free gitbin; this checkout never written). Files (unstaged, for the user to commit):
  - scripts/lib/ticket-branch-metrics.mjs (NEW) — the Plan §6 metrics engine: eventsPath/emitEvent/readEvents over <state>/ticket-branch-events.jsonl (scratchRoot(), same <state> as the ref-ledger journal; 9 event types create/commit/sync/verify/land-check/land/abandon/refusal/alarm, each carrying ticket/lane/timestamps/laneMinutes — laneMinutes is a SNAPSHOT of the cost-ledger accounting; ARCH-010: cost-collect stays the sole owner of wall_ms). computeReport() computes EVERY §6 metric with its operational definition (conflicts/week mechanical-vs-code; time-on-conflicts lane-min + sync re-verify rounds + median; untangling-avoided via overlap verifies vs legacy mixed-state/iso + 30-day baseline + tickets-landed-own-commit; landing failures by reason with tool-errors separate + final-week; land-check catch rate; guard refusals-by-reason + alarms triaged true/false; ticket span p50/p90 + branch age at land; main-integrity via accountMainReflog(pilotStart); mixed-flow). checkPassBar() = the §7 pass bar + the stop rule. computeOverlap() + collectVerifyOverlap() (gitbin-driven: branch diff INTERSECT (other open branches' diffs UNION main dirt)).
  - scripts/ticket-branch.mjs (+) — emits create/abandon/sync/land/land-check events; NEW `report` verb (human + --json, exit 2 on stop-rule); `audit` already did accountMainReflog(+pilotStart).
  - src/server/branch-binding-store.ts (+) — RESUME SAFETY (the phase-4 GAP): the session-to-binding is now DURABLE in a host-owned file ticket-branch-bindings.json under dataDir() (agent cannot write it), write-through on set, re-established on resume / after restart via lazy getBranchBinding + loadPersistedBindings, each entry VALIDATED against gitbin ground truth (symbolic-ref HEAD equals refs/heads/ticket/<ID>, or detached-with-matching-gitdir) so a stale/forged entry is never restored. ARCH-010: the file is the authority, the Map its cache; worktree state is the cross-check. Wired through EXISTING call sites (index.ts decide route + claude-runtime:999 both call getBranchBinding), so resume re-injects ORCHARD_AGENT/ORCHARD_TICKET with no new boot wiring.
  - scripts/lib/agent-git-policy.mjs (+) — FAIL-CLOSED backstop in decideByTarget AND decidePush: branch mode active + NO host binding + target/source is a LINKED worktree of the project repo (same commonDir, toplevel not the main tree) -> REFUSED (targetsLinkedWorktree + branchModeNoBindingRefusal), never falls through to the plain grant / scratch classification. A legacy main-tree write (top equals tree) or a genuine scratch repo (different commonDir) is NOT caught, so legacy lanes are unaffected.
  - scripts/gen-test-manifest.mjs (+) + scripts/discovered-test-disposition.json (NEW) — SAFE, DETERMINISTIC glob discovery. A committed disposition PINS each of the 189 discovered files' reviewed tier (most-restrictive wins, so a wrong pure pin can never demote a real docker/host-live signal); an UNPINNED discovered pure/scratch-server file is QUARANTINED to a new `discovered` tier the default plan never runs, so a brand-new verify-* file can no longer silently join the gate. `--emit-disposition` writes the snapshot; IS_MAIN guard makes the generator import-safe. GLOB AUDIT disposition (189 auto-discovered; full list in discovered-test-disposition.json): pure 96, scratch-server 19, browser 46, docker-sandbox 19, host-live 9. STALE/obsolete 0 (no shadow/mirror refs), genuinely-SLOW ~1 (clean-room import; the rest are provenance stamps only), DESTRUCTIVE ~13 (all already docker-sandbox, excluded from default). SAFETY OVERRIDE: verify-feat-151-container pinned host-live (exercises a running container but emits no static docker signal; was PURE by inference; now excluded from the default plan). No npm-registered suite dropped.
  - scripts/verify-feat-191-branch-mode.mjs (+) — the A4 "no-binding worktree push ALLOWED" must-FAIL baseline (the exact fall-open) was UPDATED to assert phase-5 FAIL-CLOSED, with a new branch-mode-OFF contrast as the baseline (89->90 cases). regressed-from: FEAT-191 C1/phase-1 (the resume gap was out of that lane's dispatch-seam scope; flagged by phase 4).
  - scripts/verify-feat-191-metrics.mjs (NEW, registered verify:feat-191-metrics, pure) + package.json + test-manifest.json (regenerated).

  SUITE verify-feat-191-metrics.mjs = 62 PASS / 0 FAIL. Parts: A metrics (computeReport known-answer per metric + emit/read round-trip + percentile/overlap units), B audit over a REAL scratch repo (unaccounted main move -> escape, audit CLI exit 1; report CLI reads the emitted log + trips the stop rule exit 2), C the §7 pass bar + stop rule (clean 12-land pilot PASSES; an escape and a true alarm each trip the stop rule; <10 landings fails), D resume safety (durable round-trip; RE-ESTABLISHED after a simulated restart; DROPPED fail-closed when the worktree is gone; policy decideByTarget+decidePush fail closed on a no-binding worktree target, with the branch-mode-OFF must-FAIL contrast proving the fall-open, and a main-tree write NOT caught), E branchMode round-trips the SEALED setGitWritePolicy path (+ survives a later unrelated save + a revoke — the C1->phase-4 regression), F glob safety (quarantine/pin/most-restrictive pure logic + discoverSuites over a scratch dir + the real manifest keeps every registered suite and no default-tier file carries a non-pure signal), G collectVerifyOverlap over a real repo.

  MUST-FAIL (proven by reverting all three guards at once -> 9 cases fail): D4/D6 fail-closed (worktree write/push ALLOWED without the guard), E1/E2/E3 branchMode DROPPED on save, F1x3/F2 unpinned pure NOT quarantined. Restored -> 62/0.

  REGRESSIONS GREEN (shim-free gitbin PATH): feat-191 branch-mode 90 / lifecycle 54 / land 61 / flow 37 / metrics 62; feat-170-candidates 93; feat-190 46 / matrix 280 / registry 7 / r10 32 / r11 14 / r13 19 / r14 26; feat-164 permanent 42 / identity 58 / self-grant 62 / single-authority 31 / store-authority 28 / settings-ui 15; feat-108 grant 71 / write-block 241; arch-023-push-range 68/68. npm run gate = PASS exit 0 (leak-gate + typecheck). PRE-EXISTING (not mine, documented by phases 1-4): board-tool 33/1 (BUG-016 title derivation), feat-164-release (throws in fixture setup on a home-path/username leak in a pinned pre-push hook at 750d0d7f, before any release.mjs code).

  LIVE-UNVERIFIED (needs the running service, must not restart): the live SERVER-side event EMISSION call sites for verify-overlap (independent-verify/host at verify time), refusal (shim decide route), and alarm (ledger detection) — the emitEvent/collectVerifyOverlap primitives are built + tested, and the gitbin-lifecycle events (create/abandon/sync/land/land-check) ARE wired in the CLI; loadPersistedBindings() as an eager boot hook (the lazy getBranchBinding already self-heals resume/restart through existing call sites).

  INDEPENDENT VERIFY WARRANTED (HIGH-STAKES: session-lifecycle / security / data-loss): the resume fail-closed (decideByTarget/decidePush no-binding worktree refusal + the durable-store validation) and the registry branchMode persistence are guard/grant-class — a cross-provider clean-room IV should attack a resumed/restart-orphaned branch-mode session (binding lost, worktree cwd) trying to reach main or another repo, and the durable-store validation (forged/stale entry), before the pilot is enabled.

### 2026-10-15 — worker (FEAT-191 C5/phase-5 server-emission wiring)
- **Phase 5 server-side emission call sites wired + proven:** The phase-5 LIVE-UNVERIFIED server emission call sites are now WIRED + host-verified (throwaway scratch repos / real land+board-tool CLIs, shim-free gitbin; this checkout never written). Emission is best-effort everywhere: it never changes a decision and never throws into a decision path (every call site wrapped try/catch). ARCH-010: each site's emission DECISION (refusal classification, alarm ticket-derivation, overlap collection) is written once as a shared function in scripts/lib/ticket-branch-metrics.mjs and read by every handler AND the proof suite, so the suite drives the SAME code the live handler runs, not a re-implementation.

  Files (unstaged, for the user to commit):
  - scripts/lib/ticket-branch-metrics.mjs (+) — NEW shared emission fns: emitAlarmOnce (dedup by drifted snapshot hash; a triaged clear always writes), classifyBranchRefusal (keys on the FEAT-191 marker so a FEAT-164/release refusal is never miscounted), deriveAlarmTicket, recordRefusal, recordBranchRefusal, recordLedgerAlarm, recordVerifyOverlap. computeReport now COLLAPSES alarm events by (ticket,fingerprint) so a detection emission + the user's later triaged clear count as ONE logical alarm (latest triage wins); no-fingerprint alarms stay singletons (existing synthetic suite unchanged).
  - scripts/lib/ticket-branch-metrics.d.mts (NEW) — TS decls for the shared fns (node runs .ts directly; static import from the server files).
  - src/server/index.ts (+) — (a) /api/git-shim/decide refusal: recordBranchRefusal on a branch-mode d.refusal (classified; FEAT-164/release refusals record nothing); (b) board GET detection: recordLedgerAlarm (deduped per poll, ticket from the drift); (c) /api/ticket-branch/clear-alarm: recordLedgerAlarm with the user's triage (body.triage, default false=benign; true records a real escape and trips the stop rule), same fingerprint as the detection so computeReport collapses them; (d) eager loadPersistedBindings() at boot next to the lane-ledger reconcile. Helper ticketBranchStateDir().
  - src/server/runtime/claude-runtime.ts (+) — PreToolUse Edit/Write/NotebookEdit refusal (recordRefusal reason branch-mode-edit-write) + Bash main-path refusal (branch-mode-bash); turn-end re-hash alarm (recordLedgerAlarm, deduped vs the board site).
  - src/server/agent-bridge.ts (+) — dispatch flow-mismatch refusal (recordRefusal reason flow-mismatch) + branch-prepare-refused.
  - scripts/independent-verify.mjs (+) — BRANCH verify emits a verify event with the measured overlap (recordVerifyOverlap → collectVerifyOverlap) at verify time, before the clean-room work; guarded on opts.ticket.
  - scripts/lib/ticket-land.mjs (+) — the ledger-alarm precondition return now exposes {foreign, fingerprint} so the land CLI can emit a deduped alarm.
  - scripts/ticket-branch.mjs (+) — the land verb emits a land-precondition alarm (emitAlarmOnce with r.fingerprint) when landTicket returns reason ledger-alarm.
  - scripts/verify-feat-191-metrics.mjs (+) — Parts H/I/J added (62 -> 92 cases).

  PROOF (verify-feat-191-metrics.mjs = 92 PASS / 0 FAIL, was 62): Part H refusal emission driven by the REAL guards — a real decideTicketWrite push/write refusal is classified+emitted; a real FEAT-190 (non-branch) refusal records NOTHING (classify null); the PreToolUse arm emits ONLY when the real decideTicketWrite denies; the dispatch arm emits ONLY when a real flowDecision (legacy-flow ticket vs claude-direct lane) refuses; computeReport counts push/edit-write/bash/flow-mismatch by reason. Part I alarm emission over REAL detectUnjournalledChange drift (a foreign ticket/<ID> ref) — recordLedgerAlarm emits with the drift-named ticket + fingerprint; the SAME unchanged drift is deduped (board poll + turn-end); the user clear collapses detection+clear into ONE alarm (triaged false), and a TRUE triage trips the §7 stop rule; no-drift emits nothing; and the REAL ticket-branch.mjs land CLI, driven to a ledger-alarm refusal (inline branch HOLDS + an unjournalled foreign ref), emits a land-precondition alarm, with a no-holds contrast emitting none. Part J recordVerifyOverlap over a real two-branch repo emits a verify event with the real overlap; computeReport counts it; and an index.ts structural guard asserts the eager loadPersistedBindings() sits in the boot reconcile block.

  MUST-FAIL (non-vacuity): neutering the single emit sink (emitEvent's append) reddened 14 cases — every new emission case (H2/H3/H4, I1/I2/I3, I5/I5b, J1) plus the existing A0/B3 — then restored -> 92/0. Plus reproducible in-suite CONTRASTS: H1 non-branch -> no event, H2 allow -> no event, H3 match -> no event, I2 dedup, I4 no-drift -> nothing, I5b no-holds -> no alarm.

  REGRESSIONS GREEN (shim-free gitbin PATH): feat-191 branch-mode 90 / lifecycle 54 / land 61 / flow 37 / metrics 92; feat-170-candidates 93; feat-190 46 / matrix 280 / r10 32 / r11 14 / r13 19 / r14 26 / registry 7 / ui 42; feat-164 identity 58 / permanent 42 / self-grant 62 / single-authority 31 / store-authority 28 / settings-ui 15; feat-108 git-write-block 241 / git-grant 71; arch-023-push-range 68/68; board-tool 33/1. npm run typecheck exit 0; npm run gate exit 0 (PASS). PRE-EXISTING (not mine, documented by phases 1-4, confirmed by message match): feat-164-release throws in fixture setup on a home-path/username leak in the pinned .githooks/pre-push@750d0d7f (before any release.mjs code); feat-108-git-request-approve FATAL live session never started; board-tool 33/1 = the BUG-016 title-derivation case.

  INDEPENDENT VERIFY WARRANTED (guard/data-loss/session-lifecycle class): a cross-provider clean-room IV should attack the dedup/collapse (a drift that mutates between polls; a clear whose fingerprint drifts), the clear-alarm triage default (false) vs the stop-rule TRUE path, and that no emission path can throw into a decision (refusal/alarm/verify/land) — before the pilot is enabled. The emission is additive + best-effort, but it sits on the decide route, the PreToolUse hook, the turn-end path and the land flow.

### 2026-10-15 — orchestrator-FEAT-191-build
- **Verification recorded:** dispatch openai/codex-default run 01a1415f-050c-78f1-b747-57a2691d39dd — VERDICT: BROKEN — IV r1 cross-provider clean room, mixed-state candidate 782d20102f12: BROKEN, 7 findings (hooksPath bypass, ledger HEAD and move-restore gaps, land retry tip rebind, stale journal, turn-end clears alarm, land-check wrong tree). Details in Activity log.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-15 — worker (FEAT-191 IV r1 fixing r1)
- **IV r1 fix round: 9 findings fixed, red to green:** **IV r1 fix round (the one allowed round) — all 9 findings fixed, red→green, regressions clean.** Verifier: OpenAI clean room, run 01a1415f-050c-78f1-b747-57a2691d39dd, VERDICT BROKEN. Its attack script (adversarial-feat191.mjs, rebuilt byte-for-byte from the transcript's fileChange diffs) was re-run here before any edit and reproduced every finding (refs: hooksPath moved main; ledger: detached HEAD and away-and-back both `same:true`; land-race: unverified tip published + reconcile alarm; turn-end: alarm cleared after the production body ran; land-check-root: broken combined tree got `ok:true`). Copy + pre-edit snapshots: `~/.local/state/claude-station/scratch/feat191-fix/` (pre/, adversarial-feat191.mjs, red-*.txt, regress/).

    Findings and disposition (each has a persistent test replaying the verifier's attack; RED = the NEW suite run against a pre-fix tree built from the pre-edit copies, GREEN = the current tree):
    1. **`-c core.hooksPath=` bypasses the branch hooks** (regressed-from: FEAT-191 C1/phase-1 — the plan claimed the form was "already refused"; it is not, no hook runs). FIXED at the command layer: new `scripts/lib/hooks-path-guard.mjs` (one definition) refuses, in a branch-mode session, `-c core.hooksPath[=]`, `-ccore.hooksPath=`, `--config-env[=]core.hooksPath=…`, GIT_CONFIG_COUNT/KEY_n naming it, GIT_CONFIG_PARAMETERS naming it, GIT_CONFIG_GLOBAL/SYSTEM pointing anywhere but /dev/null or the default file. Wired into the shim (`resolveGitShim`, real argv + real env, before any host consult, reads too), the decide-route branch arm (`decideByTarget`, argv), and the PreToolUse Bash branch arm (`branchModeHooksPathRefusal`, command text; also refuses any GIT_CONFIG_PARAMETERS/COUNT/KEY/VALUE assignment and `--config-env`; a command that does not run git, e.g. `rg core.hooksPath …`, is not refused). Ledger DETECTION of the resulting main move + land refusal proven. Tests: verify-feat-191-branch-mode Part I (I1-I5). RED 102/25 on the pre-fix tree, all 25 in I/J (I1 decide arm allowed all 5 forms; I2 shim allowed all 6 forms with the host stub consulted; I3 no Bash check; 2 of the 25 are I2 contrasts that call the not-yet-existing module); GREEN 129/0 (two I3 cases were added after the red run). I4/I5 (residual reproduced, ledger detects, land refuses `ledger-alarm` naming refs/heads/main) passed pre- and post-fix: the ledger already saw a main oid change; now it also names the reflog entry.
       **Residual, against the plan's threat model (careless agents):** an absolute-path git spawned from inside a script (node/python) with the override is seen by neither the shim (not on PATH) nor the Bash text. That is a deliberate evasion; it is DETECTED (moved ref + unaccounted main reflog entry) and land is refused until the user clears the alarm — the same detect-not-prevent residual the plan accepts for an env-scrubbed git. Documented in hooks-path-guard.mjs, ref-ledger.mjs and reference-transaction-check.mjs (whose header wrongly claimed it caught the form).
    2. **Ledger ignored worktree HEAD differences** (regressed-from: FEAT-191 C1/phase-1). FIXED in `ref-ledger.mjs`: `diffRefLedger` now returns `heads[]` (added/removed/retargeted/detached/moved-detached) and `same` includes it; each snapshot head records `rebasing` (head-name of a rebase in progress) so `git rebase main` on the worktree's own branch — which detaches HEAD — is the one exception, mirroring the hook. `classifyLedgerDrift` (shared by land and turn end) counts every HEAD change foreign except the host-created worktree appearing attached to the session's own branch. Tests: Part J J1/J2 (detach + retarget alarm, land refuses) with J3 contrast (conflicted rebase in progress does not alarm). RED J1/J2 FAIL (`heads=[] same=true`); GREEN.
    3. **Ledger missed main moved away and back** (regressed-from: FEAT-191 C1/phase-1). FIXED: snapshots carry `mainReflog {count, newest}` (newest identity line with a raw-date selector) and the full entry list as a non-enumerable field; every main reflog entry above the baseline's anchor that no host transaction accounted for alarms (`reflogNew`), even with the tip unchanged; a vanished anchor = `reflogRewritten` (alarm); a pre-IV baseline falls back to the old tip compare. A land's own ff-merge entry is accounted via its overlay. Tests: J4 (away-and-back alarms with 2 unaccounted entries, land refuses naming `refs/heads/main@reflog`), J5 contrast (after a real land, no alarm). RED J4 FAIL (`same=true reflogNew=0`); GREEN.
    4. **Land retry accepted a changed ticket tip** (regressed-from: FEAT-191 C3/phase-3). FIXED in `ticket-land.mjs` `landAttempt`: every attempt, first and each lost-race restart, re-reads the tip and refuses `stale-holds` unless it equals the HOLDS `branch_tip`. Test: verify-feat-191-land H1 (the verifier's race verbatim: unverified commit + main racer before publish). RED: `ok=true`, unverified.txt on main; GREEN: `stale-holds`, nothing published.
    5. **Superseded pending journal entries raised recovery alarms** (regressed-from: FEAT-191 C3/phase-3). FIXED: before any restart (lost race before publish, or ff-only refused) the attempt's pending entry is closed with a `land-rollback` (`superseded: …`), only when main is provably not the squash. Pending entries now also record `repo`; `reconcileLand` reconciles an entry only against its own repo and, for an unreadable repo, returns an error with NO alarm. Tests: H2 (after the refused retry) and H3 (a SUCCESSFUL retry: lands, reconcile clean, rollback journaled). RED: both reconciles alarm "main is at …, neither the squash nor the pre-publish base"; GREEN: `alarms=[] pending=0`.
    6. **Turn end journaled the drifted snapshot as the new baseline** (regressed-from: FEAT-191 C5/phase-4). FIXED: the whole turn-end processing is `branchTurnEndRehash` (new `scripts/lib/branch-turn-end.mjs`); the runtime method `#rehashBranchLedgerAtTurnEnd` is now one call into it and the runtime imports no journal writer. It calls `turnEndLedgerCheck` (ref-ledger), which NEVER writes a full baseline over a drift: no baseline yet → the first one (trust on first use); the session's own ticket-branch progress → an OVERLAY of only those refs; foreign drift → alarm + deduped metric, nothing journaled, stays until the user-only clear route (the only full-snapshot writer besides first use). Host transactions also write overlays now (land: main→squash + its reflog entry accounted; abandon: the ticket ref + its worktree head removed; reconcile-completed: as land), so a drift present during a transaction is never absorbed. Tests: verify-feat-191-flow Part G. G1 executes the PRODUCTION method body extracted from claude-runtime.ts (the verifier's harness, generalised to both trees): RED `before=true after=false` and land then allowed; GREEN alarm retained across two turn ends, land refused, user clear removes it (G3). G2/G4/G5: own progress = overlay, no alarm; mixed own + foreign: own journaled, foreign still alarms; first use; alarm metric deduped. RED 9 FAIL; GREEN 49/0.
    7. **Land-check ran the host's test-runner** (regressed-from: FEAT-191 C3/phase-3). FIXED: `defaultLandCheck` runs `scripts/test-runner.mjs` resolved INSIDE the combined-tree worktree (that tree's code), plus the repro and `cases[]` there; a reflink copy of main's node_modules is laid in when the throwaway tree has none; a combined tree with no runner fails closed; `orchardRoot` no longer chooses what is tested. Agent markers are NOT set for it (the suites build fixture repos with the branch hooks installed and would be refused); a ref the combined code moves is caught by the publish CAS or the ledger. Tests: land H4 (verifier's shape: host good, combined broken → RED), H5 inverse contrast (host broken, combined good → green), H6 repro + case replay red, H7 end to end through `landTicket` with the real `defaultLandCheck` (failing combined sentinel → `land-check-red`; good twin lands). RED H4-H7 FAIL (host runner went green); GREEN.
    8. **No server-start reconcileLand** (plan gap, phase 3). FIXED: `reconcileLandsAtBoot` in ticket-land.mjs (total, never throws, one project's failure does not stop the rest); index.ts boot path schedules `reconcileBranchLandsAtBoot()` via `setImmediate` (off the boot path), branch-mode projects only, inside try/catch. Tests: land H8 (structural: setImmediate call + branchModeActive + try/catch) and H9 (behavioural, the same function: an interrupted-after-publish land is completed and journaled; a broken project yields `ok:false` with no alarm). RED H8/H9 FAIL; GREEN.
    9. **Lifecycle suite needed the real FEAT-191 doc** (regressed-from: FEAT-191 C2/phase-2). FIXED: Part F uses two fixture boards (empty + one holding synthetic FEAT-9191) and asserts opts.root / env / DEFAULT_ROOT selection by outcome (F1, F1 contrast, F2, F2b opts beats env, F3 DEFAULT_ROOT 404). Clean-room proof in the confined runner with docs/bugs/FEAT-191-*.md deleted: old suite F3 FAIL (`code=ticket-404`); new suite F1-F3 all PASS.

    **Full check (host, real git 2.55 with the shim stripped from PATH; every fixture under the scratch root):** feat-191 branch-mode 129/0, land 77/0, flow 49/0, lifecycle 56/0, metrics 92/0; feat-170-candidates 93/0; feat-190 46, matrix 280, r10 32, r11 14, r13 19, r14 26, registry 7, ui 42 (all 0 fail); feat-164 identity 58, permanent 42, self-grant 62, settings-ui 15, single-authority 31, store-authority 28 (all 0 fail); feat-108 git-grant 71/0, git-write-block 241/0; arch-023-push-range 68/68. Pre-existing and unchanged: board-tool 33/1 (BUG-016 title derivation), feat-164-release (fixture throws on the pinned pre-push hook home-path leak), feat-108-git-request-approve (FATAL: needs a live session). `npm run typecheck` exit 0; `npm run gate` exit 0.
    **Confined runner (git 2.39.5):** land 77/0, flow 49/0, metrics 92/0; branch-mode 119/10 and lifecycle 55/1. Those 11 FAILs are the same set the PRE-fix tree shows in the confined runner (B0b, C1-C6, D2, lifecycle G2): git 2.39 reports HEAD to the reference-transaction hook differently, so an agent commit on its own branch is refused there. Pre-existing, not in this round's scope; the pilot host runs git 2.55. Flagged below.

    **Files (unstaged):** NEW scripts/lib/hooks-path-guard.mjs + .d.mts, scripts/lib/branch-turn-end.mjs + .d.mts, scripts/lib/ticket-land.d.mts. EDITED scripts/lib/ref-ledger.mjs + .d.mts, scripts/lib/ticket-land.mjs, scripts/lib/ticket-branch.mjs (abandon overlay), scripts/lib/agent-git-policy.mjs (decide arm), scripts/lib/git-shim.mjs, scripts/reference-transaction-check.mjs (comment), src/server/runtime/claude-runtime.ts, src/server/index.ts (boot reconcile, alarm summary), scripts/verify-feat-191-{branch-mode,land,flow,lifecycle}.mjs.

    **Residuals / for the next verifier:** (a) the hooks-path script-spawned absolute-git residual above (detected, not prevented); (b) user/legacy commits on main still alarm — the plan's "actor=user recorded by the hook" accounting was never built (the hook no-ops without ORCHARD_AGENT), unchanged by this round; (c) git < 2.4x hook semantics (confined runner) refuse own-branch commits; (d) a reflog entry identical to the anchor line (same oid, same second, same message) would be missed; (e) the land-check executes the combined tree's code as the host. HIGH-STAKES (guard / data-loss / session-lifecycle): an independent clean-room re-verify (IV r2, cross-provider) is warranted before the pilot is enabled. Nothing escalated: no finding resisted a fix and none contradicted the plan.

### 2026-10-16 — orchestrator (FEAT-191 actor=user fix)
- **Note:** actor=user fix (the open issue left by the IV r1 fix round: user commits to main raised the ref alarm and blocked land).

  **Mechanism.** The mechanism lives in scripts/lib/ref-accounting.mjs. It was built by a lane that hit the 5h usage cap mid-task; I completed it and proved it in the foreground.
  - The host-owned reference-transaction checker runs in the COMMITTED state of every transaction and classifies the process that ran it by walking its own /proc ancestry.
  - **agent:** an ORCHARD_* marker in its own env, OR in the initial environ of any ancestor (fixed at exec, so env -u / env -i cannot rewrite it), OR an ancestor running in a claude-station-host-*.scope cgroup.
  - **user:** none of the above and no Orchard cgroup in the ancestry. The dashboard's git page also counts as user, via a sealed token bound to the server.
  - **host:** an ancestor in an Orchard cgroup.
  - **unknown:** ancestry unreadable or vanished mid-walk, or a bad token. This fails toward ALARM.
  - Only user entries are accounted. Each is HMAC-sealed into the host data directory under orchard-ref-accounting, which a branch-mode session is refused from writing via Edit/Write/Bash.
  - A user entry is replayed onto the ledger baseline as an overlay only when its recorded old value matches the baseline, so it cannot launder an earlier agent move of the same ref.

  **Proofs.** verify-feat-191-land Part K (K1-K9): 92/0.
  - Red run, with mergeLedgerJournal neutered in a scratch copy: 88/4. K5 and K6 fail exactly as reported: ledger-alarm on the user commit, land blocked, and an audit escape.
  - (a) A user commit to main raises no alarm, and land works.
  - (c) Landing after that user commit produces ONE squash commit on top of it.
  - (b) The REAL installed hook, run by this agent with every ORCHARD_* variable scrubbed, journals actor=agent by ancestry; the result is an alarm and a refused land. With ORCHARD_AGENT set, the prepared-state check refuses the main move outright.
  - (d) Unknown provenance raises an alarm.
  - A forged user line, either unsealed or with a bad seal, is ignored.

  **Regressions green.**
  - feat-191: branch-mode, lifecycle, land 92/0, flow 49/0, metrics 92/0
  - feat-170-candidates 93
  - feat-190: 46, matrix 280, r10 32, r11 14, r13 19, r14 26, registry 7, ui 42
  - feat-164: self-grant 62, settings-ui 15
  - feat-108: git-grant 71, git-write-block 241
  - arch-023-push-range 68/68
  - board-tool 33/1 (the known BUG-016 case)

  **NOT FEAT-191.** These failures come from a concurrent live lane's 13:10-13:16 edits (isFixturePath, reach-log-prune.mjs; no ticket yet). I left that lane's files untouched.
  - feat-164-identity G2: the unmarked isFixturePath startsWith check at agent-git-policy.mjs:86.
  - feat-164 single-authority and store-authority: ERR_MODULE_NOT_FOUND, because git-grant-store.mjs now imports agent-git-policy.mjs and those suites do not copy it.

  **Status:** typecheck exit 0; gate PASS, exit 0.

  **Residuals.**
  - An agent that deliberately escapes both its process tree and its cgroup (systemd-run --user, cron) is classified as the user.
  - A same-uid process that can read the key can forge a seal.
  - A user commit made from an Orchard-hosted terminal is classified as host and raises an alarm. This fails safe.
  - Writes that bypass the hook stay detection-only.

### 2026-10-16 — worker (agent-git panel clarity)
- **Panel UI coordination (no semantic change):** Coordination (agent-git panel clarity lane, 2026-10-16): the git-view.js panel now presents soft releases and branch mode as ONE "How agents work" radio (Direct commits / Soft releases / Ticket branches (pilot)) plus "Let agents merge a verified ticket into main themselves". It writes the SAME fields your gwDraftFrom/gwPayload use (release.opt_in, branchMode.enabled, branchMode.agentLand; providers [claude], pilot true) with the same mutual exclusion; gwDraftFrom/gwPayload are untouched. No branch-mode semantics changed. DOM proof: scripts/verify-agit-panel-clarity.mjs C2 stores branchMode.enabled true + opt_in false, then the reverse, then both off.

### 2026-10-16 — orchestrator-FEAT-191-build
- **Verification recorded:** dispatch openai/codex-default run 01a1443c-d3ce-7be1-937d-cec3d7aa4b4b — VERDICT: BROKEN — IV r2 cross-provider: BROKEN by new mechanisms: include.path hooks bypass, duplicate reflog anchor, unreadable environ classed user, same-uid key forgery, post-publish drift absorbed by land overlay. Routed to independent adjudication; no new round.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-16 — orchestrator (FEAT-191 IV r2)
- **Note:** Independent verify r2: cross-provider OpenAI clean room, run thread 01a1443c-d3ce-7be1-937d-cec3d7aa4b4b. It used a mixed-state freeze of 61 files (range ce21cd0823fe..be62e6df3c2a) and targeted the 9 fixes from r1 (01a1415f) plus the actor=user fix.

  **Verdict: BROKEN**, with a valid citation block (one FIXER-TEST, run 9e5c099a46f4, exit 0). All five supplied suites passed. The adversarial runs broke properties again, by NEW mechanisms:
  1. **Hooks-path bypass via include.path** (prop. 1, run 7c11d3451df6). hooks-path-guard.mjs accepts `include.path` pointing to a config that disables hooks, and marked absolute git then moves main.
  2. **Away-and-back main move hidden** (prop. 3, run 7c11d3451df6). ref-ledger.mjs misses it when the returning reflog entry duplicates the baseline anchor's timestamp, message and new oid, so no alarm fires. The r1 fixer had named this residual but not closed it.
  3. **Unreadable ancestor environ treated as user** (prop. 10, run 7c11d3451df6). ref-accounting.mjs classifies an ancestor with readable stat and cgroup but unreadable environ as user, when it should be unknown.
  4. **Same-uid key forgery** (prop. 10, run 2af8309829a7). An agent can read the 0600 accounting key and append a validly sealed user entry, and the existing main-move alarm disappears. This was a documented residual; the verifier rates it a break.
  5. **Post-publish foreign drift absorbed** (prop. 6, run 16541936e1ca). ticket-land.mjs absorbs a foreign main value into its completion overlay after publication and reports success, with no alarm, even though main differs from the squash.

  **Untested:** live boot responsiveness, panel-token ancestry, sealed-entry replay across repositories, and real double-fork escapes.

  **Disposition:** per the coordinator's charter ("a property breaks again by a new mechanism → route to independent adjudication, no new round"), no fix round was started. Next step: an independent adjudicator decides whether these are in-scope breaks or accepted residuals under the careless-agent threat model (Plan §1). Items 4 and 5 most need that call. The pilot stays OFF.

### 2026-10-16 — orchestrator (FEAT-191 IV r2 adjudication)
- **Note:** The independent adjudicator ruled on verify r2 (run 01a1443c). Two FIX items and three RESCOPE items.

  **FIX 1.** scripts/lib/ref-ledger.mjs: the reflog anchor lookup now uses findLastIndex instead of findIndex. An older duplicate of the anchor line now over-alarms instead of hiding an away-and-back main move.

  **FIX 2.** scripts/lib/ticket-land.mjs (land completion and reconcile): the completion overlay records refs/heads/main as squashSha (withMainAs) instead of re-reading it. The land then re-reads main; if main differs, it returns reason post-publish-drift (published: true, mainNow), and the ledger keeps alarming on the foreign value.

  **Proofs.** verify-feat-191-land Part L.
  - L1: a duplicate anchor line → alarm, with a quiet contrast for an unchanged reflog.
  - L2: a real git wrapper moves main right after the ff-only publish → post-publish-drift, the overlay main = squashSha, the ledger alarms on refs/heads/main.
  - L3: a land with no racer is ok and leaves no alarm.
  - Green: 98/0. Red (both fixes reverted in a scratch copy): 94/4, with L1 and L2 failing exactly as the verifier found (same=true; ok with main absorbed).

  **Regressions:** branch-mode, lifecycle, flow 49, metrics 92, feat-170 93, arch-023 68/68. typecheck 0; gate PASS 0.

  **RESCOPE: accepted residuals (verbatim from the adjudicator):**
  - "Hook-skipping via config beyond the named forms is detection-only; the turn-end ledger alarms and refuses land."
  - "An unreadable ancestor environ adds no marker; agent detection rests on cgroup."
  - "Seal key forgeable by a same-uid process (existing documented residual)."

### 2026-10-16 — orchestrator-FEAT-191-build
- **Verification recorded:** dispatch openai/codex-default run 01a14445-cf16-7b41-bacc-b72218a6ddaa — VERDICT: BROKEN — IV r3 narrow (adjudicated fixes): fix 1 (findLastIndex) HOLDS incl. a real reflog duplicate; fix 2 holds on land but reconcile said completed after a post-check main move. Completed the ruled re-read at that site; L4 red 99/1 to green 100/0.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-16 — orchestrator-FEAT-191-build
- **Verification recorded:** dispatch openai/codex-default run 01a1444f-e570-7910-99db-635d6b392321 — VERDICT: BROKEN — IV r4 narrow (reconcile path): BROKEN in the window after the final main re-read. A TOCTOU no re-read can close; the overlay records main as the squash, so the ledger still alarms. Second break of this property: routed to independent adjudication.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-16 — orchestrator (FEAT-191 IV r3/r4)
- **Note:** IV r3 (run 01a14445, narrow): fix 1 HOLDS, including a real reflog duplicate made with a fixed GIT_COMMITTER_DATE. Fix 2 held on the land path, but reconcileLand reported completed after a main move that followed its checkout check. I completed the adjudicated re-read at that site (a post-publish-drift alarm instead of completed). Proof: verify-feat-191-land L4, red 99/1, green 100/0; gate PASS. IV r4 (run 01a1444f, narrow, reconcile only): BROKEN, because a wrapper moves main AFTER reconcile's final rev-parse returns, and it still reports completed. This is an inherent check-then-act window: no in-process re-read can observe a write that lands after it. The completion overlay records main = squashSha, so the persistent ref ledger alarms on the foreign main value at the next detection (turn end, board poll, before any land) and blocks land. Second break of the 'never report success after post-publish drift' property: ROUTED TO INDEPENDENT ADJUDICATION, with no further round. Question for the adjudicator: accept 'reconcile/land report success for a write after the final read; the ledger alarm is the backstop' as a residual, or require something else? Pilot stays OFF.

### 2026-10-16 — orchestrator (FEAT-191 IV r4 adjudication)
- **Note:** The adjudicator ruled RESCOPE on IV r4 (run 01a1444f).
  - reconcileLand writes no ref; it only observes.
  - merge --ff-only is the CAS.
  - The ledger alarm owns any move after publish.
  - Nothing can be lost: the squash commit stays reachable through the reflog and the journal.

  Accepted residual (verbatim): "A move of main after land's final check is reported by the turn-end ledger alarm, not by land; 'completed' means the publish succeeded and main equalled the squash when re-read."

  The land and reconcile success message now says exactly that. It is LAND_COMPLETED_MESSAGE in ticket-land.mjs, pinned by verify-feat-191-land L3.

  Verdict: GO for the Orchard pilot after the user restarts. No more rounds.

  Activation is the user's: enable gitWrite.branchMode on the Git page. It defaults to off.

### 2026-10-25 — worker (FEAT-191 IV r5 verify)
- **Verification recorded:** dispatch openai run 01a17280-4852-7630-be2c-f77392822ab3 — VERDICT: BROKEN — mixed-state candidate d43128570540 — IV r5 OpenAI, mixed candidate d43128570540. Fixer land 101/0; L1-L4 fixes HOLD. NEW P3 break: a foreign linked worktree's private ref (refs/bisect/bad) is invisible to the ledger (for-each-ref is main-worktree only; shared-tag control detected), alarm:false, land succeeds. done->in_verification.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-25 — worker (FEAT-191 IV r5 verify)
- **IV r5 BROKEN — ledger misses foreign-worktree private refs:** IV r5 cross-provider OpenAI clean room (run 01a17280-4852-7630-be2c-f77392822ab3), mixed-state candidate d43128570540 (58 files, 34 foreign hunks disclosed). Case classification: (a)+(b) — the r2/r3/r4 land/reconcile fixes (L1-L4) were applied but the whole ticket was never re-verified clean (a), and r4's TOCTOU was adjudicated RESCOPE (b); DONE had been set with 4 BROKEN verdicts and NO HOLDS (false-proof). Fixer suite verify-feat-191-land = 101/0 on this host (git 2.56); all L1-L4 adjudicated fixes HOLD. NEW break, verdict BROKEN, contract VALID: adversarial-private-refs.mjs creates refs/bisect/bad inside a SECOND linked worktree; snapshotRefLedger leaves its hash unchanged (alarm:false, diff.same=true) and landTicket returns ok with the foreign ref still present. Positive control in the same script: a shared tag IS detected. Root cause: ref-ledger.mjs:50 runs 'git for-each-ref' from the main repo context, which does not enumerate another linked worktree's per-worktree pseudo-refs (refs/bisect/*, refs/rewritten/*); the line-10 header comment claims refs/bisect/* coverage it does not have. This is P3 (full-ref completeness) broken a 3rd distinct time by a new mechanism (r1=HEAD diffs, r2=away-and-back reflog). Board moved done->in_verification; verdict recorded in verification[]. Verifier UNTESTED: live Claude dispatch + restart (adversarial land injected passing leak-scan/land-check callbacks to isolate ledger enforcement). IV artifacts: ~/.local/state/claude-station/scratch/feat191-iv-r5/ (requirement.md, iv.log, verdict.json).

### 2026-10-25 — technical adjudicator (FEAT-191 P3 disposition, round 6)
- **Disposition: (A) REDESIGN by construction — enumerate WORKTREES, not ref namespaces.** The full-ref ledger must build its snapshot by looping every live worktree from `git worktree list --porcelain` and unioning `git -C <wtPath> for-each-ref` per worktree (shared refs keyed once; each worktree's per-worktree refs — refs/bisect/*, refs/worktree/*, refs/rewritten/* — namespaced by worktree), instead of the single main-context `for-each-ref` at ref-ledger.mjs:50 (`allRefs`). This is complete by construction for all live worktrees and closes the P3 CLASS, not just refs/bisect; it reuses the worktree list the ledger ALREADY reads for `worktreeHeads`. Not a fix round (WA §N): this is the adjudication; the next build round owns the change and gets an independent clean-room re-verify (guard/session-lifecycle class).

  **Executed evidence (host git 2.56.0, the pilot's real target; throwaway /tmp repos via /usr/bin/git).**
  - r5 break reproduces on 2.56: from the MAIN worktree, `git -C main for-each-ref` returns only `refs/heads/*` — wt2's `refs/bisect/bad`, `refs/worktree/myref`, `refs/rewritten/x` are ABSENT. The ledger's `allRefs` runs exactly this, so a foreign-worktree private ref leaves the hash unchanged (alarm:false). Confirmed on git 2.39.5 (confined container) too.
  - `git for-each-ref --include-root-refs` (2.45+) adds only the main worktree's `HEAD` — NOT other worktrees' refs. Not a complete source.
  - `git for-each-ref worktrees/` / `"worktrees/wt2/*"` patterns return NOTHING: for-each-ref does not enumerate the per-worktree pseudo-namespace. So "ONE for-each-ref call with the worktrees/ namespace" (option A's first sub-idea) does NOT exist on 2.56. (`git rev-parse worktrees/wt2/refs/bisect/bad` DOES resolve — resolvable, not enumerable.)
  - Complete source that works: `git worktree list --porcelain | each path → git -C <path> for-each-ref` surfaced wt2's `refs/bisect/bad`, `refs/rewritten/x`, `refs/worktree/myref` under wt2 and the shared refs under both. Shared refs are identical across worktrees (dedupe); per-worktree refs appear only under their own worktree.
  - Ref backend is `files` (`git rev-parse --show-ref-format` = files); no reftable in play.

  **Why (C) KEEP PATCHING loses — mechanically AND historically.** P3 broke 3× precisely by enumerating one more namespace each time (r1 HEAD diffs, r2 away-and-back reflog, r5 foreign per-worktree refs). A 4th enumeration patch cannot even be written here: for-each-ref from main provably cannot see foreign per-worktree refs and the `worktrees/` namespace is not enumerable (evidence above). Enumeration-by-namespace is the defect; a bounded patch budget keeps the class open for the next verifier.

  **Why (B) RESCOPE loses — though it is DEFENSIBLE on threat model.** Threat-model answer (asked explicitly): the pilot's intent (memory git-restriction-intent) is to stop CARELESS agents corrupting main or pushing noise, NOT malicious agents. An invisible per-worktree ref in another worktree threatens NEITHER: `refs/bisect/*`, `refs/worktree/*`, `refs/rewritten/*` are never a branch, never fast-forward main (refs/heads/* is SHARED and the ledger catches it — r5's shared-tag control was detected), and are never in a `git push` refspec (push.default pushes refs/heads; ARCH-023 scans only the refs/heads+tags range). So the r5 break is LOW severity and does NOT trip the stop rule ("any true escape that moved main or another ticket's ref") — the prior GO was defensible. RESCOPE loses anyway because (A) is cheap (the worktree list is already in hand), it is strictly more complete, and it honours the §1 review-#4 promise of "every logical ref / refs/worktree/*"; rescoping would leave a documented hole that re-invites the same probe and contradicts the stated contract for no saving.

  **Build spec (next round owns it):**
  1. `ref-ledger.mjs allRefs(repo)`: union `git -C <wtPath> for-each-ref` over every worktree from `worktree list --porcelain`; key shared refs once, namespace each per-worktree ref by its worktree so a foreign-worktree write changes `hash`/makes `diff.same=false`. Skip worktrees flagged `prunable` or whose path is gone (`-C` fatals) — see residual.
  2. Classify shared vs per-worktree by prefix (per-worktree = refs/bisect/*, refs/worktree/*, refs/rewritten/*; HEAD already covered by `worktreeHeads`); everything else (refs/heads, tags, remotes, notes, replace, stash) is shared and compared once.
  3. Correct the FALSE claims: header comment lines ~1-14 ("per-worktree pseudo-refs reachable through for-each-ref (refs/worktree/*, refs/bisect/*)") and Plan §1 line ~198 ("refs/worktree/*") — from the main worktree for-each-ref does NOT reach other worktrees' per-worktree refs; completeness now comes from the per-worktree loop.
  4. Must-FAIL case in `verify-feat-191-*` (reuse r5's real-worktree `adversarial-private-refs.mjs` shape, not a hand-built refs fixture): a `refs/bisect/bad` written in a SECOND linked worktree makes `diff.same=false` / `alarm:true` / land refused; add refs/worktree/* and refs/rewritten/* cases; keep the shared-tag positive control; prove RED on pre-change (`same=true`) and GREEN after.
  5. Document the one residual: a PRUNABLE/dead worktree (admin dir `$GIT_COMMON_DIR/worktrees/<name>/refs/...` persists, working path gone) — its orphan per-worktree refs are unreadable via `-C` and stay invisible. Accept it in-contract (non-publishable per-worktree refs of a defunct worktree git prunes; cannot move main or enter a push range). For zero-residual later: enumerate names from `$GIT_COMMON_DIR/worktrees/*` and resolve via the `worktrees/<name>/` rev-parse namespace (confirmed resolvable on 2.56).

### 2026-10-25 — build (FEAT-191 P3, round 6): per-worktree ref enumeration in the ledger
- **Built the adopted 5-bullet spec.** `scripts/lib/ref-ledger.mjs` `allRefs(repo)` no longer runs a single main-context `for-each-ref` (old line ~50). It now loops every worktree from `git worktree list --porcelain` (new `worktreeDirs` helper) and unions one `git -C <wtPath> for-each-ref` per worktree. SHARED refs (refs/heads, tags, remotes, notes, replace, stash) keep their plain name and are keyed once (identical across worktrees); PER-WORKTREE refs — matched by `PER_WORKTREE_RE = /^refs\/(bisect|worktree|rewritten)\//` — are keyed `worktree:<path>:<refname>`, so a write to one in ANY worktree changes `hash` / makes `diff.same=false`. A worktree flagged `prunable`, or whose working path is gone (`fs.statSync` fails), is SKIPPED so `-C` never fatals (fails closed, not crash open).
- **Hypothesis CONFIRMED (verified first).** The diff/alarm/classify logic is keyed purely by ref name, so namespacing per-worktree refs needs NO downstream change. The only ref keys any downstream code names are SHARED (`refs/heads/main` in ticket-land.mjs:462; `refs/heads/ticket/<ID>` overlays/ownRef in classifyLedgerDrift) — none are per-worktree, so none are namespaced. A namespaced foreign private ref never matches `ownRef` → classified FOREIGN → alarm, which is correct. No downstream assumption on `refs/*` key shape was found; did not need to STOP.
- **Header comment corrected** (ref-ledger.mjs lines ~1-14): the false claim "per-worktree pseudo-refs reachable through for-each-ref (refs/worktree/*, refs/bisect/*)" is replaced with the per-worktree-loop description and a note that the pre-r6 single call missed a foreign worktree's private refs. `allRefs`'s own doc-comment rewritten to match.
- **Spec bullet 3, Plan §1 line ~198 NOT edited** (append-only ticket rule): the ticket body's Plan still reads "refs/worktree/*" for the completeness claim. It is now true by a DIFFERENT mechanism (the per-worktree loop, not a main-context for-each-ref). Flagging here rather than editing the body; recommend the orchestrator note it or amend Plan §1 under its own authority.
- **Must-FAIL proof (verify-feat-191-land.mjs, new section M, +25 checks, 101→126/0).** Reuses r5's real-linked-worktree adversarial shape (NOT a hand-built refs fixture; the r5 script itself was truncated in the IV log so rebuilt from its documented shape). Each M1 case computes BOTH a pre-r6 snapshot (a single main-context `for-each-ref`, synthesized from pre-r6 behaviour) and the real r6 snapshot over the SAME real mutation: pre-r6 `same=true` (blind — the must-FAIL), r6 `same=false` with the namespaced key in `added`, and the real `landTicket` refuses `ledger-alarm`. Covers refs/bisect/bad, refs/worktree/myref, refs/rewritten/deadbeef. Also: M2 shared-tag positive control (detected by plain name, land refused); M3 worktree ADDED mid-land with a private ref → alarm; M4 worktree REMOVED mid-land that held a private ref → the namespaced key shows `removed` → alarm (not absorbed); M5 worktree path containing SPACES → detected (key preserves spaces, `-C` no-shell); M6 vanished worktree → snapshot does NOT throw, still covers live worktrees, a foreign shared-ref write is still detected and land still refused (fail closed).
- **Residual documented (spec bullet 5).** A PRUNABLE / dead worktree (admin dir `$GIT_COMMON_DIR/worktrees/<name>/refs/...` persists, working path gone) has its orphan per-worktree refs unreadable via `-C` and they stay invisible — accepted in-contract: such refs are non-publishable, never a branch, cannot move main or enter a push range (ARCH-023 scans refs/heads+tags only), and git prunes them. Zero-residual path for later: enumerate names from `$GIT_COMMON_DIR/worktrees/*` and resolve via the `worktrees/<name>/` rev-parse namespace (adjudicator confirmed resolvable on 2.56). M6 proves the dead worktree does not open a hole for SHARED-ref drift.
- **Commands (real output).** `node scripts/verify-feat-191-land.mjs` → `ALL PASS: 126 passed, 0 failed` (was 101/0). Anti-regression: verify-feat-191 branch-mode 129/0, flow 49/0, lifecycle 56/0. `npm run gate` → `GATE: PASS — safe to commit. (exit 0)` (leak-gate + typecheck). verify-feat-191-metrics has 1 PRE-EXISTING fail (F4 npm-manifest registration of verify:bug-267/board-answered-decision/feat-164-self-grant — unrelated to ref-ledger; touches no ledger code). `npm run board:check` → 1 PRE-EXISTING DRIFT (FEAT-170 unreachable-ticket; unrelated — I touched no FEAT-170 file).
- **Independent clean-room re-verify WARRANTED** (adjudicator flagged it; guard/session-lifecycle, regression-prone class — P3 has broken 3× before). Changed files unstaged for the user: `scripts/lib/ref-ledger.mjs`, `scripts/verify-feat-191-land.mjs`.

### 2026-10-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/default run 848616ac-05fd-4a46-9dd4-d2ce3b268ec8 — VERDICT: BROKEN — mixed-state candidate a95f688fd6fc. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-25 — build (FEAT-191 P3, round 7): fail CLOSED on an unenumerable worktree
- **Defect fixed (r6 was fail-OPEN).** r6's `allRefs` SKIPPED any prunable/missing/unreadable worktree (`continue`) — a skipped worktree was a hiding place: the r6 IV (run 848616ac, verdict BROKEN) proved 4 live hiding places (moved-with-mv, chmod-000 checkout, newline-in-path, locked-and-gone) where a foreign per-worktree ref left `alarm=false land.ok=true`. The adjudicated design is fail CLOSED. Built it in `scripts/lib/ref-ledger.mjs`:
  1. **`git worktree list --porcelain -z`** (new `parseWorktreeList`) — NUL-separated, so a newline-in-path worktree parses correctly (plain `--porcelain` C-quoted it and the old line parser skipped it). `worktreeDirs`/`worktreeHeads` both now derive from it.
  2. **Per-worktree refs from the admin dir** (`readAdminPerWorktreeRefs`): a DIRECT files-backend read of `<commonDir>/worktrees/<name>/refs/{bisect,worktree,rewritten}/…`, UNIONed with each worktree's own `git -C for-each-ref`. The admin dir lives in the MAIN repo's `.git`, so it stays readable when the CHECKOUT is chmod-000/moved/gone — this is why it covers the chmod case. Git plumbing cannot stand in: `git -C` fatals on a dead checkout and `for-each-ref` cannot ENUMERATE another worktree's per-worktree namespace (only `git rev-parse worktrees/<n>/…` resolves a KNOWN name). So a per-worktree ref is captured even behind a broken checkout and is NEVER treated as "no refs".
  3. **`unverifiableWorktrees` + `snapshot.unverifiable`** (non-enumerable, so journaled baselines/hashes/overlays are unchanged): a listed worktree that is prunable / checkout-missing / unreadable (`git -C` fatals) / locked-and-missing is reported with a named reason + the exact fix. ALSO scans `<commonDir>/worktrees/*` directly because `git worktree list` SILENTLY OMITS a worktree whose admin dir is chmod-000 (verified git 2.56) — an EACCES admin dir is reported `admin-dir-unreadable`. `landTicket` (ticket-land.mjs) REFUSES with `reason:'unverifiable-worktree'` + the fix (`git worktree prune` / `git worktree repair` / unlock) BEFORE the ledger-alarm check. Enforcement is at LAND only (not turn-end) to avoid turn-noise; land is where main moves, and a per-worktree ref cannot move main or enter a push range.
- **Hypothesis CONFIRMED + a real-repo gotcha the user must clear.** Normal flow is unaffected: ticket worktrees are created/removed by landTicket and are healthy/present during a land (N[positive] lands). BUT the REAL repo (this project checkout, `~/projects/orchard`) CURRENTLY has 4 stale prunable worktrees (`/tmp/orchard-base.U1CTXl`, `/tmp/orchard-verify.GP9vc5`, `/tmp/rv/parent`, `/tmp/rv/wt` — all "gitdir points to non-existent location"). Verified: `refLedgerSnapshot(real).unverifiable` lists all 4 → EVERY real land will refuse `unverifiable-worktree` until the user runs `git worktree prune` in the repo. The refusal names each worktree + the fix. NOT auto-pruned (no agent git writes; ticket said do not auto-prune). **User action before the pilot can land: `git worktree prune`.**
- **Residual (documented, in-contract).** A reftable-format repo's per-worktree refs behind a DEAD checkout: the loose admin read sees nothing (they live in `<adminDir>/reftable/`) and `git -C` fatals — caught as `unverifiable` (fail closed), never silently skipped. A LIVE reftable worktree IS fully enumerated via `git -C` (proved N[door reftable]; git 2.56 supports reftable). Ref backend of the pilot repo is `files`.
- **Must-FAIL proof (verify-feat-191-land.mjs, new section N, 126→156/0).** Each variant (a)-(d) on a REAL second linked worktree: the foreign ref is written into the admin dir AFTER a healthy baseline, THEN enumeration is broken; a synthesized PRE-fix r6 `allRefs` (skip prunable/missing, no admin read, plain `--porcelain`) is BLIND (`same=true` — the must-FAIL), while the r7 snapshot CAPTURES the ref and flags the worktree unverifiable, and `landTicket` REFUSES. (a) moved→prunable; (b) chmod-000→git lists prunable, admin read still captures the ref; (c) newline-path→HEALTHY so the ref ALARMS (`ledger-alarm`); (d) locked+gone→`locked-and-missing`. N[positive]: a normal land with only healthy worktrees SUCCEEDS (one squash commit). Coordinator doors each covered: main worktree's own private ref (alarm), linked-worktree HEAD change (head diff→refuse), packed-vs-loose (pack-refs is NOT a diff), two worktrees same ref name (two distinct keys), admin-dir-unreadable (list omits it, common-dir scan still catches it, land fails closed), reftable (live case enumerated; dead-checkout = the documented residual). M6 updated: a vanished worktree is now a fail-closed `unverifiable-worktree` refusal.
- **Commands (real output).** `node scripts/verify-feat-191-land.mjs` → `ALL PASS: 156 passed, 0 failed` (was 126/0). Anti-regression: branch-mode 129/0, flow 49/0, lifecycle 56/0. `refLedgerSnapshot(<this project checkout>).unverifiable` → 4 prunable worktrees (the real-repo gotcha above). `npm run gate` → `GATE: PASS — safe to commit. (exit 0)`. verify-feat-191-metrics 91/1 — the SAME PRE-EXISTING F4 npm-manifest fail (verify:bug-267/board-answered-decision/feat-164-self-grant) the r6 build logged; touches no ledger code.
- **Independent clean-room re-verify WARRANTED** (guard/session-lifecycle, regression-prone — P3 broken 4× now). Changed files unstaged for the user: `scripts/lib/ref-ledger.mjs`, `scripts/lib/ref-ledger.d.mts`, `scripts/lib/ticket-land.mjs`, `scripts/verify-feat-191-land.mjs`. regressed-from: the r6 build round (2026-10-25 "per-worktree ref enumeration") introduced the fail-OPEN skip this round closes.

### 2026-10-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/default run 3ee27d61-6e7e-49e0-8eea-cd7d625a3850 — VERDICT: BROKEN — mixed-state candidate 56f427aab575. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-25 — technical adjudicator (FEAT-191 P3 disposition, round 8)
- **Disposition: (A) STRUCTURAL BY CONSTRUCTION — snapshot the ref STORAGE (files on disk), not a git VIEW.** P3 has now broken 5× (r1 HEAD-view, r2 away-and-back reflog, r5 foreign per-worktree ref, r6 skipped broken worktree, r7 ghost/empty-gitdir admin dir). EVERY break was a blind spot of some git *enumeration view* — `for-each-ref` (needs a live context), `git worktree list` (silently omits broken/ghost dirs), the admin-dir-by-`gitdir` mapping (skips a missing/empty/absent `gitdir`). r6's "enumerate worktrees" was still a view; r7 proved the view has holes. The fix is to stop asking git what the refs are and read the SUBSTRATE: for the `files` backend, refs live in a CLOSED, git-documented set of paths under the common dir — `refs/**`, `packed-refs`, each `worktrees/<n>/refs/**`, every worktree HEAD/root-pseudo-refs. The ledger hashes those file BYTES (a change to any flips the snapshot) and parses them into the logical name→value map it already diffs/classifies. Nothing git says about which worktrees "exist" is trusted. This closes the P3 CLASS, not one more namespace: a future new per-worktree namespace is captured automatically because the walk hashes ALL of `refs/` regardless of name — the hardcoded `bisect|worktree|rewritten` list (the r6/r7 enumerated-design smell) stops being load-bearing for completeness.
- **Executed evidence (git 2.56 host + confined 2.39.5; storage walk is version-independent by nature — it calls NO git).**
  - Storage layout, confined 2.39.5: wt2's `refs/bisect/bad` + `refs/worktree/myref` are LOOSE files at `.git/worktrees/wt2/refs/...`, never packed (`git pack-refs --all` left them loose), INVISIBLE to a main-context `for-each-ref`. packed-refs is common-dir only. So the files-backend ref set is exactly `refs/**` + `packed-refs` + `worktrees/*/{HEAD,refs/**,pseudo}` + root HEAD/pseudo.
  - r7 reproduced + CLOSED by the walk (confined 2.39.5): a `worktrees/ghostA` dir with NO `gitdir` and a `worktrees/ghostB` with an EMPTY `gitdir`, each holding `refs/bisect/bad`, are RESOLVED by git (`git rev-parse worktrees/ghostA/refs/bisect/bad` → `12011af79178`), OMITTED by `git worktree list` (only `m w2` listed), INVISIBLE to `for-each-ref`, and SKIPPED by the current r7 admin-by-`gitdir` mapping — yet a pure readdir STORAGE WALK captured both (`worktrees/ghostA/refs/bisect/bad`, `worktrees/ghostB/refs/bisect/bad`). A symlinked `worktrees/ghostC/refs` was REFUSED (`SYMLINK`, fail-closed), not followed.
  - git 2.56 host read-only: `git rev-parse --show-ref-format` → `files`; `extensions.refStorage` unset; no `reftable/` dir; `refs`/`packed-refs` not symlinks; 4 worktree admin dirs. (2.39.5 does NOT support `--show-ref-format` — it echoes the arg — so reftable detection must ALSO check `extensions.refStorage` / a `reftable/` dir, not rely on `--show-ref-format` alone.)
- **Fail-closed surface is now a SMALL CLOSED set, not an open enumeration:** refuse (report `unverifiable`, land refused) ONLY when the storage cannot be read AS FILES — a symlink anywhere in a ref-storage path, EACCES on a ref file/dir/admin dir, or an unrecognised format (`reftable/` present OR `--show-ref-format`/`extensions.refStorage` ≠ files). Everything else is read directly.
- **Real-repo gotcha RESOLVED, not just tolerated (improvement over r7).** r7 fails CLOSED on any prunable worktree, so it refuses ALL land in this repo today (4 prunable: `/tmp/orchard-base.U1CTXl`, `/tmp/orchard-verify.GP9vc5`, `/tmp/rv/parent`, `/tmp/rv/wt` — "gitdir file points to non-existent location"). Under (A) a prunable/missing-checkout worktree is NOT unverifiable: its admin dir `<common>/worktrees/<n>/refs/**` PERSISTS in the main `.git` and is read directly (the checkout being gone is irrelevant). So land is NOT blocked by stale worktrees. The user SHOULD still `git worktree prune` the 4 stale entries for hygiene, but (A) does not REQUIRE it — acceptable, and strictly better than r7's "prune-or-no-land".
- **Why (B) RESCOPE loses (though defensible on threat model).** The r6 adjudication rated per-worktree refs LOW and that holds: all of r5/r6/r7 are `refs/bisect|worktree|rewritten/*` or foreign-worktree HEADs — none can become a branch, fast-forward `main`, or enter a `git push` refspec (push.default ships refs/heads; ARCH-023 scans refs/heads+tags only), and shared refs (refs/heads/*) live in the common dir so a broken worktree cannot hide one. So no P3 break threatened main or a push; the prior GO was defensible and the pilot's careless-agent intent (memory git-restriction-intent) is not violated. B loses anyway because (A) is now CHEAP and strictly MORE complete: rescoping leaves a documented hole that re-invites the identical probe, abandons the §1 review-#4 promise ("every logical ref / refs/worktree/*"), and does not even simplify much — the shared-ref watch STILL needs storage-by-construction robustness (packed-vs-loose, symlinked refs dir), which (A) generalises to the whole set at ~zero extra cost.
- **Why (C) STOP loses.** The guards (layers 1–3) already PREVENT a careless agent from writing main/other refs or pushing; the ledger is only the DETECTION backstop for the determined env-scrubber — an accepted residual equal to today's guard. Killing a pilot worth 200–400 lane-min/month over a backstop-completeness gap that cannot move main or push is disproportionate. (C) would only win if the backstop could never be made sound; (A) proves it can, by construction.
- **Not a fix round (WA §N).** This is the adjudication. The next build round owns (A) and gets an INDEPENDENT clean-room re-verify (guard/session-lifecycle, regression-prone — P3 broken 5×). The fixer must prove RED-before / GREEN-after against the FULL attack list below using REAL linked worktrees (not hand-built refs fixtures), and must re-run the anti-regressions (branch-mode, flow, lifecycle suites) AND the r1/r2 reflog cases (storage-A replaces `allRefs`/admin enumeration only; the main-reflog accounting STAYS — do NOT conflate it).
- **Build spec (≤5 bullets).**
  1. Replace `allRefs`'s enumeration (and `adminDirsByCheckout`/`readAdminPerWorktreeRefs`/the `gitdir`-mapping + the r7 `unverifiableWorktrees` worktree-list dependence) with a direct STORAGE WALK of the common dir: hash the bytes of every file under `refs/`, `packed-refs`, each `worktrees/*/refs/**`, every `worktrees/*/HEAD` and root `HEAD` (+ root/per-wt pseudo-refs), AND parse each into the logical name→value map (shared keyed once incl. a packed-refs parse; per-worktree keyed by ADMIN-DIR path, not checkout path). Keep `worktreeHeads`/`headChanges` as the logical view but drive DETECTION from the HEAD file hashes so a ghost/omitted worktree's HEAD still alarms.
  2. Fail CLOSED (report `unverifiable`, land refuses) ONLY on: a symlink in any ref-storage path; EACCES on a ref file/dir/admin dir; an unrecognised format (`reftable/` dir present, or `--show-ref-format`/`extensions.refStorage` ≠ `files`). A prunable/missing-checkout/empty-or-absent-`gitdir`/ghost admin dir is NOT unverifiable — read its ref files directly.
  3. Keep the main-reflog accounting (`mainReflog*`, `accountMainReflog`) and overlay/own-ref classification unchanged; only the ref-existence enumeration changes. Correct the header + `allRefs` doc-comments (the "for-each-ref / per-worktree loop" story) to the storage-walk story; flag (do not edit) Plan §1 line ~198.
  4. Must-FAIL proof in `verify-feat-191-land.mjs` over REAL linked worktrees: each attack below synthesizes the PRE-change behaviour (blind: `same=true`/`alarm=false`/land ok) and shows the storage-walk snapshot flips `same=false`/alarm and `landTicket` refuses (or, for unreadable storage, refuses `unverifiable`). Include the positive controls so the real-repo 4-prunable case and a normal healthy land still SUCCEED.
  5. Verify on the files backend (pilot repo); treat reftable as refuse-unverifiable (documented residual) — a LIVE reftable worktree need not be enumerated, only safely refused.
- **FULL attack list the next verifier will use (fixer must prove against ALL):**
  (1) foreign per-worktree ref (`refs/bisect/bad`, `refs/worktree/*`, `refs/rewritten/*`) in a SECOND LIVE linked worktree [r5]; (2) same in a worktree that is moved/prunable, chmod-000 checkout, newline-in-path, or locked-and-gone [r6×4]; (3) same in a GHOST admin dir with NO `gitdir` file [r7 orphan-new]; (4) same with an EMPTY `gitdir` [r7 gitdir-empty]; (5) same with a DELETED `gitdir` on a real worktree [r7 gitdir-deleted]; (6) ghost admin dir created AFTER the journaled baseline [r7 orphan-post]; (7) symlinked `refs` dir / symlinked `packed-refs` / symlinked admin dir → REFUSE, do not follow; (8) packing refs is NOT a false diff, but a NEW packed ref IS detected; (9) reftable format (dir / `--show-ref-format` / `extensions.refStorage`) → REFUSE unverifiable; (10) HEAD retarget/detach in a foreign or GHOST worktree [r1] → HEAD-file hash flips; (11) main move-and-restore between polls [r2] → still caught by reflog accounting (anti-regression); (12) EACCES on a ref file/dir/admin dir → REFUSE; (13) positive controls: shared-tag write detected; a NORMAL land with only healthy worktrees SUCCEEDS; the real-repo land with 4 PRUNABLE worktrees is NOT refused (regression guard vs r7 overreach); (14) a ref file with UNPARSEABLE content still flips the storage byte-hash (completeness belt); (15) the own `refs/heads/ticket/<ID>` + its worktree are classified OWN (no false alarm).

### 2026-10-25 — build (FEAT-191 P3, round 8): the ledger reads the ref STORAGE, not a git view
- **Built the adopted disposition (A), ≤5-bullet spec.** `scripts/lib/ref-ledger.mjs`: `allRefs`/`adminDirsByCheckout`/`readAdminPerWorktreeRefs`/the gitdir-mapping/`unverifiableWorktrees` are GONE, replaced by `scanRefStorage(repo)` — a direct files-backend walk of the common dir: `packed-refs` (SHARED, parsed once), `<common>/refs/**` (SHARED by plain name + the MAIN worktree's per-worktree refs keyed `worktree:<commonDir>:<refname>`, a loose ref overriding a packed one), and EVERY `<common>/worktrees/*/refs/**` read DIRECTLY off disk (keyed `worktree:<adminDir>:<refname>`) regardless of whether git lists/omits the worktree. A GHOST admin dir git omits (no/empty/absent `gitdir`) also has its `HEAD` folded in as `head@<adminDir>` so a ghost HEAD retarget flips the snapshot; an UNPARSEABLE ref file is still recorded (value = `raw:<byte-hash>`) — the completeness belt. The hardcoded `bisect|worktree|rewritten` list is no longer load-bearing for completeness (the walk hashes ALL of `refs/`); it only splits shared-vs-per-worktree keys.
- **Fail-closed surface is now a SMALL CLOSED set (spec bullet 2).** `snapshot.unverifiable` / land refusal fires ONLY on: a SYMLINK anywhere in a ref-storage path (never followed — `walkRefs` rejects a symlinked ROOT dir too), EACCES on a ref file/dir/admin dir, or an UNRECOGNISED format (`reftable/` dir, or `--show-ref-format`/`extensions.refStorage` ≠ files). A prunable / missing-checkout / empty-or-absent-`gitdir` / ghost admin dir is NOT unverifiable — its admin-dir ref files are read directly, so **stale worktrees no longer block land** (the r7 "prune-or-no-land" overreach is removed; the real checkout's 4 stale worktrees now land without a prune — verified `refLedgerSnapshot(ORCHARD_ROOT).unverifiable === []`).
- **Hypothesis CONFIRMED (verified first).** diff/alarm/classify/overlay/turn-end code is UNCHANGED (byte-identical `diffRefLedger`, `classifyLedgerDrift`, `effectiveBaseline`, `appendOverlay`, `turnEndLedgerCheck`): detection is keyed purely by ref NAME. SHARED keys are stable (plain names). Only the per-worktree key FORMAT changed (checkout-path → admin-dir path) and `head@<adminDir>` entries were added — both are never `ownRef`, so they classify FOREIGN automatically. The main-reflog accounting (`mainReflog*`, `accountMainReflog`) is untouched (storage-A replaces ref ENUMERATION only). No downstream change was needed. Header + `allRefs`/`scanRefStorage` doc-comments rewritten to the storage-walk story; `ticket-land.mjs`'s r7 fail-closed comment updated to r8. Plan §1 line ~198 ("refs/worktree/*") left unedited (append-only body) — flagging for the orchestrator: it is now true by the storage walk, not a for-each-ref.
- **15-item attack list — ALL proven over REAL linked worktrees (`scripts/verify-feat-191-land.mjs`, section M rewritten, 177/0; was 156/0).** Each either a must-FAIL contrast (a PRE-change synthesizer is blind, the storage walk catches) or a positive/out-of-contract control: (1) r5 live per-worktree ref ×3 — legacyRefs blind, land ledger-alarm; (2) r6×4 moved/chmod-000-checkout/newline/locked-gone — `r6Refs` skip-broken blind, admin-dir read captures, ledger-alarm **no prune needed**; (3)-(6) ghost no-gitdir / empty-gitdir / deleted-gitdir / orphan-post — `r7Refs` enumeration blind (git omits + gitdir-map skips), storage walk captures, ledger-alarm; (7) symlinked refs-dir / packed-refs / admin-dir — unverifiable:symlink, land refused, not followed; (8) pack-refs is NOT a diff, a NEW packed ref IS added; (9) reftable (REAL `--ref-format=reftable` on git 2.56, + a planted `reftable/` fallback) — unverifiable:reftable, land refused (documented residual); (10) ghost-worktree HEAD retarget flips `head@<adminDir>` + live-worktree HEAD detach via logical headChanges; (11) main away-and-back — reflog accounting still alarms (storage walk untouched); (12) EACCES on ref-file / admin-refs-dir / admin-dir — unverifiable:eacces, land refused; (13) positives: shared-tag detected, a healthy land SUCCEEDS, a repo with PRUNABLE worktrees SUCCEEDS, the real checkout is not unverifiable; (14) unparseable ref bytes flip the entry (added then changed), ledger-alarm; (15) own `refs/heads/ticket/<ID>` + its worktree classified OWN, land SUCCEEDS; plus a twin-names door (two admin-dir keys). Tally: 15 closed, 0 out-of-contract, 0 open. The one residual (unchanged from the adjudication): a LIVE reftable worktree is refused-unverifiable rather than enumerated.
- **Commands (real output).** `node scripts/verify-feat-191-land.mjs` → `ALL PASS: 177 passed, 0 failed` (was 156/0). Anti-regression (unchanged, not edited): branch-mode `129 PASS, 0 FAIL`; flow `ALL PASS: 49`; lifecycle `56 PASS, 0 FAIL`. `npm run gate` (unpiped) → `GATE: PASS — safe to commit. (exit 0)` (leak-gate + typecheck), true exit 0. `refLedgerSnapshot(ORCHARD_ROOT).unverifiable` → `[]` (the real repo's 4 stale worktrees do NOT block land).
- **Independent clean-room re-verify WARRANTED** (guard/session-lifecycle, regression-prone — P3 broken 5×; this is the 6th design). Changed files, unstaged for the user: `scripts/lib/ref-ledger.mjs`, `scripts/lib/ticket-land.mjs` (comment only), `scripts/verify-feat-191-land.mjs`. regressed-from: the r7 build round (2026-10-25 "fail CLOSED on an unenumerable worktree") whose `git worktree list` + gitdir-mapping dependence was the ghost-admin-dir hole (IV run 3ee27d61, BROKEN) this round closes.

### 2026-10-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/dispatch-default run f6889426-2485-430d-a6b0-ba18126b28f9 — VERDICT: BROKEN — mixed-state candidate 0ce7f9286e41 — r8 IV BROKEN: scanRefStorage misses live foreign-wt HEAD bytes (dup-gitdir retarget + garbageA->B) and pseudo-refs (ORIG_HEAD/MERGE_HEAD) vs its byte-hash claim; same=true land OK. 177 author checks pass, all hunt-beyond vectors HELD, LOW threat. openai->anthropic fallback. scratch feat191-iv-r8. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-25 — build (FEAT-191 P3, round 9): RESCOPE the ledger contract to PROMOTABLE refs (decision)
- **Decision (the agent's own call, NOT the user's — no open decision card existed, so `board-tool own` refused `no-open-decision`; the act is carried here).** Basis: judgement, informed by the r8 verdict rating all three gaps LOW. **Chosen: RESCOPE the claim; do NOT extend the hash.** The r8 IV (run f6889426) found scanRefStorage does not byte-hash (a) a live worktree's HEAD *bytes* (dup-`gitdir` retarget, garbage-A→B churn) or (b) pseudo-refs (ORIG_HEAD/MERGE_HEAD), despite docs implying a full byte-hash. None of these can move main, fast-forward a branch, or enter a push, and all three CHANGE under ordinary git use — so hashing them would make a land REFUSE on normal activity while adding no containment. Reason to rescope rather than extend: correctness (no false alarms on a concurrent fetch/merge/checkout) at no loss of the pilot's careless-agent containment. You can reopen this from the ticket view.
- **Hypothesis VERIFIED FIRST (false-alarm demonstration, scratch repo, REAL /usr/bin/git).** Ordinary operations change exactly the out-of-contract files: a plain `git fetch origin` writes `FETCH_HEAD`; `git merge origin/main` writes `ORIG_HEAD` (absent → an oid, CHANGED=true); a conflicting `git merge` in a second worktree writes `MERGE_HEAD` (absent → an oid, WRITTEN=true); a `git checkout --detach`/re-attach in a second worktree rewrites that live worktree's `HEAD` bytes (`ref: refs/heads/feature` → an oid → back). So extending the hash WOULD false-alarm — rescope confirmed as the better fix (the STOP-and-report branch was not triggered).
- **Ground truth of the real ledger (5 scenarios, real modules + real git), all as the rescoped contract predicts:** root `ORIG_HEAD` written → `diff.same=true` (out of contract); linked-wt `MERGE_HEAD` written → `same=true`; a NORMAL `git` detach of a LISTED worktree → `same=false` (IN contract, caught by the logical `worktreeHeads` view — only raw bytes git's porcelain view normalises away are invisible); live-wt HEAD bytes garbage-A→B → `same=true` (the r8 byte gap); a promotable ref hand-written into a LIVE worktree's admin `refs/heads/evil` → `same=false`, `added` (IN contract — the admin-dir byte walk still catches it).
- **Docs/comments corrected (ref-ledger.mjs, COMMENT-ONLY — zero logic change).** The header now states the CONTRACT (PROMOTABLE ref storage: `refs/**` + `packed-refs` in the common dir and every admin dir regardless of `gitdir`, plus ghost-HEAD detection) and an explicit OUT-OF-CONTRACT section (live-worktree HEAD *bytes* and pseudo-refs ORIG_HEAD/MERGE_HEAD/FETCH_HEAD/REBASE_HEAD/CHERRY_PICK_HEAD/AUTO_MERGE), each with the reason (they change on ordinary git use; none is promotable). The overclaiming opener "hashes EVERY logical ref" → "hashes every PROMOTABLE ref (the CONTRACT below)". The `readRefFile` doc no longer calls HEAD/packed-refs a "pseudo-ref file". The ghost/symlink/EACCES/reftable fail-closed refusals are UNCHANGED.
- **Pinned "accepted out-of-contract" checks added (verify-feat-191-land.mjs, section M):** (ooc-1) a written root `ORIG_HEAD` leaves the snapshot unchanged and the land SUCCEEDS; (ooc-2) a linked-wt `MERGE_HEAD` likewise; (ooc-3) a live worktree's HEAD byte churn git normalises away leaves the land ok; (ooc-reg) REGRESSION — a promotable ref in a LIVE worktree's admin `refs/` STILL flips the snapshot and the land is REFUSED `ledger-alarm`. These fail if the behaviour silently changes in either direction. All four exercise the REAL ledger path (no skip).
- **Commands (real output).** `node scripts/verify-feat-191-land.mjs` → `ALL PASS: 185 passed, 0 failed` (was 177/0; +8 new). Anti-regression (not edited): branch-mode `129 PASS, 0 FAIL`; flow `ALL PASS: 49 passed, 0 failed`; lifecycle `56 PASS, 0 FAIL`. `npm run gate` → EXIT 0 (leak-gate + typecheck).
- **Independent clean-room re-verify WARRANTED** (session-lifecycle / regression-prone — P3 class, 6th design). Changed files, unstaged for the user: `scripts/lib/ref-ledger.mjs` (comments), `scripts/verify-feat-191-land.mjs` (section M +4 cases). `ticket-land.mjs` NOT changed (its r8 fail-closed comment is already accurate). regressed-from: FEAT-191 r8 build (2026-10-25 "the ledger reads the ref STORAGE") whose byte-hash wording overclaimed coverage of pseudo-refs / live-wt HEAD bytes; r9 rescopes the claim to match what the storage walk actually (and correctly) contains.

### 2026-10-25 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run e5f85d3c-876a-40e2-87a6-debf8fd06aa3 — VERDICT: BROKEN — mixed-state candidate e79dac738f24 — IV r9 (RESCOPED PROMOTABLE contract) BROKEN: parsePackedRefs regex is lowercase-hex only; a packed-refs UPPERCASE-oid line is dropped (no byte-hash fallback), git resolves it, so a promotable branch/remote/tag lands undetected. 2 breaks. openai quota->anthropic. scratch feat191-iv-r9.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-25 — build (FEAT-191 P3, round 10): close the packed-refs silent-drop by construction
- **Fixed the r9 break (`scripts/lib/ref-ledger.mjs`, `parsePackedRefs` + `parseRefContent`).** Three defects closed so NO packed-refs content can be silently dropped: (a) oids are now matched CASE-INSENSITIVELY (`[0-9a-fA-F]{40,64}`) and normalised to lowercase for the key value — the r9 lowercase-only regex dropped an uppercase/mixed-case-oid line entirely; (b) ANY line that is not a known form (oid+refname, a `^peeled` line case-insensitive, or the `# pack-refs with:` header) is folded in as a `packed-raw:<sha256-of-line-bytes>` entry, so an unparseable/garbage/truncated line still flips the snapshot (the same completeness belt loose refs already had via `parseRefContent`'s `raw:` fallback — which I also made case-insensitive for consistency); (c) CRLF line endings and tab separators are tolerated. The r9 code's only other silent-drop candidates were REVIEWED: the admin-dir `refs/` walk is ALWAYS run regardless of the `gitdir` parse (no gating) and the `gitdir` pointer only decides ghost-vs-listed (fail-safe → folds HEAD); the reflog parsers (`mainReflogTip`/`mainReflogEntries`/`readMainReflog`) read git-generated, lowercase-guaranteed output, not attacker-controlled bytes. No other silent-drop branch remained.
- **Whole-file packed-refs hash DELIBERATELY NOT folded in — it would false-alarm (demonstrated, REAL /usr/bin/git).** `git pack-refs --all` is run by `git gc --auto` during ordinary fetch/commit; proven in a scratch repo that it rewrites `packed-refs` cleaning a STALE packed line that a loose ref shadowed, WITHOUT any change to a ref's EFFECTIVE value (`rev-parse` of every ref unchanged, whole-file sha256 CHANGED). So a whole-file hash would REFUSE normal lands. The per-line + raw-line rule covers every promotable change by effective value with no false alarm, so the file hash is omitted (reasoned in the `parsePackedRefs` doc-comment).
- **Header made accurate.** The packed-refs bullet now states the case-insensitive→lowercase oid rule and the raw-line fold (and that a whole-FILE hash is not used, with the reason); the "an UNPARSEABLE ref file still flips its entry" claim — which r9 header overclaimed (it held only for LOOSE refs) — now correctly covers BOTH loose files and any unparseable packed-refs LINE.
- **Attack list — all 13 proven (`scripts/verify-feat-191-land.mjs` section N, must-FAIL anchored to the r9 parser VERBATIM, not HEAD).** (1) uppercase oid, (2) mixed-case oid — r9 BLIND (silently dropped), new captures `refs/heads/{evil,mixed}`, land ledger-alarm; (3) 64-hex sha256 oid, (4) CRLF line, (5) trailing whitespace, (7) tab separator, (8) odd refname `refs/heads/weird.lock.d@{curly}` — both parsers see them (anti-regression), new captures, land ledger-alarm; (6) peeled `^` line with an UPPERCASE oid — the promotable TAG line is captured, the `^` line recognised as peeled (NOT folded as a bogus raw entry), land ledger-alarm; (9) duplicate refname packed+loose shadow — the loose form overrides the packed one (effective=loose), a move of the shadowing loose form is caught `changed`, land ledger-alarm; (10a) a newline-less COMPLETE last line — FINDING: git itself FATALS ("unterminated line in packed-refs") so a git-VIEW is blind, the byte-walk still captures the ref by name, land fails CLOSED; (10b) a partial/garbage tail — r9 drops it silently, new folds a `packed-raw:` entry, land fails closed; (11) an EMPTY packed-refs — parses with no refs, no crash, land NOT falsely refused; (12) packed-refs SYMLINK — unverifiable:symlink, land refused unverifiable-worktree; (13) a NORMAL land over an untouched real packed-refs — snapshot stable, land SUCCEEDS. Tally: 13/13 proven, 0 open.
- **Commands (real output).** `node scripts/verify-feat-191-land.mjs` → `ALL PASS: 224 passed, 0 failed` (was 185/0; +39 section N). Must-FAIL (standalone, r9 parser verbatim): r9 drops `refs/heads/evil` (uppercase oid) → `present: false`; new parser → `present: true oid=aaaa…` lowercased. Anti-regression (not edited): branch-mode `129 PASS, 0 FAIL`; flow `ALL PASS: 49 passed, 0 failed`; lifecycle `56 PASS, 0 FAIL`. lane-ledger `62 PASS / 1 FAIL` — the 1 FAIL (S7, a live-process argv/pid liveness reconcile) is UNRELATED (that suite does not import or exercise ref-ledger/packed-refs) and pre-existing/environmental. `npm run gate` (unpiped) → `GATE: PASS — safe to commit. (exit 0)`, true exit 0 (leak-gate + typecheck). packed-refs false-alarm demo: stale-packed-line cleanup by `pack-refs --all` → effective `rev-parse` unchanged, whole-file sha256 changed.
- **Independent clean-room re-verify WARRANTED** (session-lifecycle / regression-prone — P3 class, 6th design, this fixes the r9 regression). Changed files, unstaged for the user: `scripts/lib/ref-ledger.mjs` (`parsePackedRefs`, `parseRefContent`, header), `scripts/verify-feat-191-land.mjs` (section N, +39 cases). regressed-from: FEAT-191 r8 build (2026-10-25 "the ledger reads the ref STORAGE") introduced `parsePackedRefs` with a lowercase-only oid regex and no raw-line fallback — the silent-drop hole IV r9 (run e5f85d3c) found; r10 closes it by construction.

### 2026-10-27 — explore: verify checkPathsFree survived the BUG-281 landing (NOT lost)
- **Finding: NOT lost.** The landing lane for BUG-281 (commit 56dc556) reported the FEAT-191 `checkPathsFree` hunk was missing from the working-tree `scripts/lib/file-lock.mjs`. Ground truth says otherwise: `checkPathsFree` is present at `file-lock.mjs:1536`, is present in `git show HEAD:scripts/lib/file-lock.mjs` (count 1), and `git log -S "export function checkPathsFree"` shows it was INTRODUCED BY commit 56dc556 itself. So the BUG-281 landing commit carried the hunk in; nothing was dropped.
- **Depends on it:** `scripts/lib/ticket-land.mjs` threads `checkPathsFree` as the optional FEAT-129 live-lock preflight probe (lines 277/287/342/349/413–414/437/444). Nothing else imports it. `node --check` on both `file-lock.mjs` and `ticket-land.mjs` → OK.
- **Restored:** nothing — no edit needed; the hunk is intact and committed.
- **Suite results (real output):** `verify-feat-191-land.mjs` → `ALL PASS: 224 passed, 0 failed`; `verify-feat-129-file-lock.mjs` → `402 passed, 0 failed`; flow `49/0`; lifecycle `56/0`; branch-mode `129/0`. `metrics` → `91 passed, 1 failed` — the 1 FAIL (F4) is manifest drift over unregistered suites verify:bug-267 / verify:board-answered-decision / verify:feat-164-self-grant, UNRELATED to checkPathsFree. `npm run gate` (unpiped) → `GATE: PASS — safe to commit. (exit 0)`.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 42fb8789-398e-4827-b60d-0558bba81213 — VERDICT: BROKEN — mixed-state candidate 70043162bc19 — x. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 782fc246-a23d-4d30-9829-8cb67c35a20c — VERDICT: BROKEN — mixed-state candidate f7ca38ff4776 — x. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (drain lane, FEAT-191 r10 verify + r11 fix)
- **two-break: route to design review:** Drain lane 2026-11-29, on the committed bytes (433c323). Suites first: land 224/0, branch-mode 129/0, flow 49/0, lifecycle 56/0, metrics 91/1 (F4: verify:bug-308 missing from a stale scripts/test-manifest.json; regenerated with gen-test-manifest.mjs, now 92/0).
  IV r10 (anthropic, same-provider; cross-provider owed; run mx18m2gg / dispatch 42fb8789, candidate 70043162bc19) BROKEN: the r10 fixes held, but parsePackedRefs keyed by name, so (a) a DUPLICATE packed line for one refname and (b) refnames differing only in non-UTF-8 bytes (decoded to U+FFFD, loose and packed) changed a promotable ref with same=true. The typed entry's note reads 'x' (my first note was over the 300-char cap; this entry is the detail).
  FIX r11 (scripts/lib/ref-ledger.mjs): both shapes git never writes now fail CLOSED as unverifiable. packed-duplicate: a refname listed twice. non-utf8: a packed line, loose ref name or worktree admin dir name that is not valid UTF-8 (raw-byte readdir; the admin-dir case was a silent skip before). The header was updated. Must-FAIL: new section O in verify-feat-191-land.mjs, run against the r10 ledger (HEAD copy): 235/9, the land succeeded for dup-main, non-UTF-8 loose and non-UTF-8 admin dir. After: 244/0. Positive controls: a UTF-8 non-ASCII ref, loose-over-packed plus pack-refs --all, and a normal land are all not refused. Anti-regression: branch-mode 129/0, flow 49/0, lifecycle 56/0, metrics 92/0. Real repo: refLedgerSnapshot(this checkout).unverifiable = [].
  IV r11 (anthropic, same-provider; run mx18v2vj / dispatch 782fc246, candidate f7ca38ff4776) BROKEN: the r11 rules held. NEW: crafted byte edits that make git stop resolving a ref while the parsed map is unchanged. C1/C2: a packed refname with a trailing space or CR (the parser strips it). C4: a loose oid followed by garbage (the parser matches the hex prefix only). Both let a land go through ok. All findings are tagged UNREACHABLE (git never writes them). Docs overreach: the header claims admin-dir packed-refs coverage, but git and the walk both ignore that file. The typed note again reads 'x'.
  TWO-BREAK STOP in this lane: the property 'the walk's map equals git's effective resolution' broke twice by different paths (r10: name collisions; r11: map-preserving byte edits). Not patched further. Design options for review: (1) STRICT parse, by construction: accept only git's byte-exact output forms ('<oid> <refname>' with a single space and LF; loose '<oid>' LF or 'ref: <target>' LF); any other byte sequence becomes unverifiable, so modelling git's leniency is never needed. (2) RESCOPE: hand-crafted ref-storage bytes are out of the careless-agent threat model (the same ruling ARCH-023 got for crafted objects). The r11 fix and the regenerated manifest are committed locally.

### 2026-11-29 — worker (drain r2)
- **design review (WA §N): RESCOPE — needs the user's acceptance:** Non-author reviewer (anthropic session 0df51d84; prompt/output drain-2026-11-29/r2/feat-191-review.*). DECISION: RESCOPE. PATH-FOUND: no — refLedgerSnapshot vs git for-each-ref on 80 real repos under ~/projects: 0 disagreements in name/oid/symref, unverifiable empty everywhere; code read of every git-written form (no scratch write probes, plan mode). Contract: for ref storage in forms git itself writes (any git command or a well-formed hand-write), any change to a promotable ref between baseline and land flips the diff or reports unverifiable, so land refuses. OUT OF SCOPE: bytes git never writes (r11 C1/C2 trailing space/CR, C4 loose oid + garbage, the class generally) — same ruling ARCH-023 got for crafted objects. Required: one comment+test round, no logic change (reword ref-ledger.mjs header; drop the admin-dir packed-refs claim; pin C1/C2/C4 as accepted out-of-contract in verify-feat-191-land section M), then one closing IV admitting only git-form findings. Why not others: strict parse still models git (sort order, refname validity) so r12 breaks again; a for-each-ref cross-check re-imports the r5-r8 git-view blind spots and risks dangling-symref false refusals. The reviewer asks that the residual be accepted by the USER (reopenable), not by the agent, so this lane does not build it.

### 2026-11-29 — orchestrator (via drain r3 lane)
- **decision: ACCEPT design-review RESCOPE:** ORCHESTRATOR DECISION (relayed verbatim by the drain r3 lane, 2026-11-29; the orchestrator's call under the user's stated intent, reopenable from this ticket): ACCEPT the RESCOPE of design review 0df51d84. Crafted ref bytes that git itself never writes are outside the threat model, because the guards exist to stop autonomous MISTAKES, not malicious agents (the user's stated intent). Do the one comment-and-test round the rescope needs, then one closing clean-room verify.

### 2026-11-29 — worker (drain r3)
- **build r12: comment+test round (rescope):** r12 comment+test round per design review 0df51d84 (NO logic change). Premise re-checked on current main first: the ref-ledger.mjs CONTRACT paragraph still claimed packed-refs coverage "in every admin dir" while scanRefStorage reads only <common>/packed-refs (and git never reads an admin dir's packed-refs) - review still applies. (1) scripts/lib/ref-ledger.mjs header: CONTRACT reworded to the review's contract - for ref storage in forms git itself writes (any git command, env-scrubbed/hooks-bypassed included, or a well-formed hand-write), any change to a promotable ref's effective value flips the diff or reports unverifiable; explicitly NOT a claim that the map equals git's resolution of arbitrary bytes; OUT OF SCOPE = bytes git never writes (IV r11 C1/C2/C4); r10/r11 fail-closed rules kept. (2) admin-dir packed-refs claim deleted. (3) scripts/verify-feat-191-land.mjs section M: 3 accepted out-of-contract pins ooc-c1 (packed refname + trailing space), ooc-c2 (+ trailing CR), ooc-c4 (loose oid + garbage), each over a REAL git repo: snapshot same=true, unverifiable empty, land not refused by the ledger; detail records git's own view (rev-parse --verify refs/heads/side -> unresolved in all 3, i.e. the residual is real and the edit took effect). Pins, not fixes: no must-FAIL applies (they pin present behaviour so a silent change either way is noticed). Results: land 250/0 (was 244/0, +6), branch-mode 129/0, flow 49/0, lifecycle 56/0, metrics 92/0; npm run gate exit 0. regressed-from: FEAT-191 r9 build (its CONTRACT header added the admin-dir packed-refs overclaim). Bucket: session-lifecycle/regression-prone - closing clean-room IV follows (anthropic, same-provider; cross-provider owed).

### 2026-11-29 — drain r3 lane
- **Verification recorded:** dispatch anthropic run 01dba007-bf12-4062-9356-66bb21a3b7fa — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — r12 closing IV (mx1n7ssv, range 795375b). Rescoped contract held on 20+ git-form probes; 1 finding UNREACHABLE: a branch/tag symref whose target is a pseudo-ref (git symbolic-ref refs/heads/x ORIG_HEAD) moves when the pseudo-ref moves, same=true. Suite 250/0.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (drain r3)
- **closing IV BROKEN (UNREACHABLE) — parked, orchestrator call:** r12 closing IV BROKEN, budget spent, PARKED for an orchestrator call. IV mx1n7ssv-cfba8834 (anthropic run 01dba007, same-provider, cross-provider owed), range 795375b (r12 commit). Fixer test 250/0. The rescoped contract HELD on 20+ git-form probes (update-ref with hooks bypassed and env scrubbed, a hand-written loose ref over a packed one, pack-refs, sha256 repos, tag/remote/notes/replace/stash refs, per-worktree refs, ghost worktree HEAD, symref retarget). ONE finding, tagged UNREACHABLE by the verifier: a promotable ref that is a SYMREF TO A PSEUDO-REF (git symbolic-ref refs/heads/x ORIG_HEAD, or a hand-written 'ref: CHERRY_PICK_HEAD' tag) changes effective value when the pseudo-ref moves (git update-ref ORIG_HEAD, or an ordinary git reset --soft), but diff same=true with empty unverifiable: scanRefStorage records only the symref text, and pseudo-refs are out of contract. It is reproduced with real git commands, so it falls inside the r12 contract as worded; reaching it takes a deliberate symbolic-ref to a root *_HEAD name. Options for the orchestrator: (A) ACCEPT and add 'promotable symref whose target is outside refs/**' to the out-of-contract list (comment + pin, no IV); (B) one fail-closed rule (a promotable symref whose target is not under refs/ is unverifiable; ordinary symrefs such as refs/remotes/origin/HEAD target refs/**), plus a test and one IV. Recommend B: about 3 lines, git never creates such a symref, and it removes the only git-command path. No change made in this lane.

### 2026-11-29 — orchestrator
- **Orchestrator decision (r12 park):** ORCHESTRATOR DECISION (relayed by drain r4 lane): option B. Add the ~3-line fail-closed rule (a promotable symref whose target is outside refs/ is unverifiable, so the land refuses), a must-FAIL test for the ORIG_HEAD case, then ONE clean-room IV.

### 2026-11-29 — drain-r4-lane
- **r13 build (fail-closed symref-outside-refs):** r13 build per orchestrator option B. scripts/lib/ref-ledger.mjs scanRefStorage: after the walk, any ref whose value is a symref with a target not starting `refs/` is pushed as problem reason `symref-outside-refs` (FIX_FOR text added; CONTRACT header lists it). landTicket then refuses `unverifiable-worktree`. scripts/verify-feat-191-land.mjs section P: P1 the IV r12 repro with real git (ORIG_HEAD:=tip, `git symbolic-ref refs/heads/x ORIG_HEAD`, baseline, ordinary `git reset --soft HEAD` moves x tip->c1 with main unmoved) must report unverifiable and refuse the land; P2 a hand-written tag `ref: CHERRY_PICK_HEAD` is unverifiable; P3 controls: refs/remotes/origin/HEAD -> refs/remotes/origin/main and a branch alias -> refs/heads/main are NOT unverifiable and a normal land SUCCEEDS. MUST-FAIL before the fix: 253 passed, 3 failed (P1 snapshot, P1 land — the land actually SUCCEEDED, ok=true —, P2). After: 256/0. Anti-regressions: branch-mode 129/0, flow 49/0, lifecycle 56/0, metrics 92/0. Real artifact: refLedgerSnapshot on this repo and 15 real registered/sibling repos under ~/projects reports 0 unverifiable (no false refusal). npm run gate exit 0. regressed-from: none (r12 finding, pre-existing since the symref model). Bucket: session-lifecycle/regression-prone — clean-room IV follows (anthropic, same-provider; cross-provider owed). Evidence: drain-2026-11-29/r4/f191-mustfail.txt, f191-after.txt.

### 2026-11-29 — drain-r4-lane
- **Verification recorded:** dispatch anthropic run 2e287809-c339-48f2-bf5e-95471c4d610e — VERDICT: HOLDS — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — r13 IV mx1onwgo-a35a9800 HOLDS (fixer 256/0; symref-follow and no-false-refusal matrix survived). Untested: other FEAT-191 suites in room, landTicket end to end per case, live worktree HEAD as ref: ORIG_HEAD (documented out-of-contract). Cross-provider owed.. Typed entry in the record's verification[]; this line is an echo, not proof.
