```orchard-ticket
{
  "id": "FEAT-217",
  "type": "feature",
  "title": "Cap agent work in a memory-bounded systemd slice",
  "summary": "A single runaway agent session can fill all RAM and swap and freeze the Arch desktop and Brave. Put all agent work (Orchard session hosts, the interactive claude wrapper, containers) inside a capped systemd user slice so the kernel OOM-kills a runaway agent instead of the desktop.",
  "impact_if_we_wait": "Any runaway session keeps risking a full desktop freeze needing a hard reset, with possible loss of unsaved work across every app on the machine.",
  "current_need": "Clean-room verify the survival/launch + container changes, then the user restarts the Orchard server to make it live for new sessions.",
  "severity": "high",
  "area": "server",
  "reported": "2026-11-28",
  "reported_by": "agent",
  "owner": "unassigned",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "A runaway agent is OOM-killed inside agents.slice, not the desktop",
    "New session-host scopes land in agents.slice with MemoryMax=10G",
    "Existing containers under live sessions are not recreated",
    "The Orchard server itself stays outside agents.slice"
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "428c678b-eadf-4120-bd78-5e2fac5a84ae",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T06:11:16.490Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "openai-quota-window",
      "note": "IV mx1fjj4o on committed bytes. REACHABLE: with CLAUDE_STATION_SURVIVE=0 a direct Claude session escapes agents.slice (spawnProcess set only under survivalEnabled(); agent-bridge/claude-runtime never call agentSpawnArgs). Cross-provider owed."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "63f8b6c7-0dd8-42ea-86b9-cfe61e1a07fe",
      "verdict": "holds",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T20:13:29.622Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "7a47c4e019fafed59f0b26961de86a9dc47585d058f58c6f8af86b2285247504",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested"
    }
  ],
  "verification_class": "plan+review",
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

# FEAT-217 — Cap agent work in a memory-bounded systemd slice

## Symptom
A single runaway agent session (Orchard session host, or a terminal `claude`) can allocate until it fills all 30G RAM and 31G swap, and the whole Arch desktop — including Brave — freezes. The kernel has no per-agent memory boundary, so there is nothing for it to kill but the machine.

## Repro
Launch an agent session that leaks/allocates without bound. RAM then swap fill; the desktop and Brave lock up; recovery needs a hard reset.

## Expected
Agent work runs inside a capped systemd user slice. A runaway agent is throttled (MemoryHigh) then OOM-killed by the kernel INSIDE the slice (MemoryMax, bounded swap), so the desktop and Brave are never starved.

## Approach (user-approved; OpenAI plan review folded in)
1. `~/.config/systemd/user/agents.slice` — MemoryHigh=18G, MemoryMax=20G, MemorySwapMax=4G (top-level user slice, so the Orchard server under app.slice stays OUTSIDE it).
2. Interactive `claude` wrapper in ~/.bashrc: runs claude via `systemd-run --user --scope --slice=agents.slice -p MemoryMax=10G -p OOMPolicy=kill`, falling back to plain claude when systemd-run/user-manager is unavailable.
3. Orchard session-host scopes (src/server/survival.ts) join agents.slice with per-session MemoryMax=10G + OOMPolicy=kill (env-overridable via CLAUDE_STATION_AGENT_SLICE / CLAUDE_STATION_AGENT_MEMMAX; empty slice opts out). Containers (src/server/container-manager.ts createArgs) gain `--memory-swap == --memory` so a container cannot reach for extra swap.

## Context pack
- Files/functions in play: src/server/survival.ts (spawnSurvivable runArgs ~L549); src/server/container-manager.ts (createArgs ~L4695, driftReasons ~L2356); ~/.config/systemd/user/agents.slice; ~/.bashrc (__claude_capped).
- Discovery sites unaffected (key on unit name `claude-station-host-*.scope`, pids, cgroup-leaf — never the parent slice): survival.ts scanSurvivingHosts, index.ts isCgroupScoped, caller-provenance.ts inOwnSessionScope, liveness.ts.
- Related tickets: FEAT-199 (lane CPUWeight on the same scope).
- Repro test: scripts/verify-feat-199-r12-priority.mjs (exercises the real scope args); createArgs via scripts/verify-feat-157-policy.mjs.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-28 — worker (plan+review, fixing round 1)
- **Understood:** no per-agent memory boundary; a runaway session fills RAM+swap and freezes desktop/Brave. User-approved plan to cap all agent work in agents.slice.
- **Hypothesis verified FIRST:** host discovery keys on the leaf unit name `claude-station-host-<key>.scope`, pids, status files, and cgroup-LEAF identity — never the parent slice (survival.ts:1084, index.ts:372, caller-provenance.ts:140/151, liveness.ts:204/361). The regex matches anywhere in the cgroup path, so a new parent (agents.slice) changes nothing. isCgroupScoped still sees host!=server cgroup. CONFIRMED — the slice change breaks no discovery.
- **Changed:**
  - NEW ~/.config/systemd/user/agents.slice (MemoryHigh=18G/MemoryMax=20G/MemorySwapMax=4G); daemon-reload; confirmed via systemctl show.
  - ~/.bashrc: added __claude_capped helper; routed the three claude() branches through it. (backup ~/.bashrc.bak.<ts>)
  - src/server/survival.ts: session-host scope runArgs gain --slice=agents.slice, --property=MemoryMax=10G, --property=OOMPolicy=kill (env-overridable; empty slice opts out). Server stays outside the slice.
  - src/server/container-manager.ts createArgs: added `--memory-swap ${cs.memoryMb}m`. Applied at CREATE only — driftReasons compares --memory but NOT swap, so NO new drift reason and existing containers under live sessions are never recreated. Matches the existing project-builder/confined-run convention.
- **Verified (fixer's own runs):**
  - typecheck: EXIT 0.
  - scripts/verify-feat-157-policy.mjs (createArgs/drift unit): 36 passed, 0 failed.
  - scripts/verify-feat-199-r12-priority.mjs (REAL spawnSurvivable scope formation with new args): 4 passed, 0 failed.
  - scripts/verify-liveness-conformance.mjs: 86/88 — the 2 failures are PRE-EXISTING/environmental (L4 regrowth guard names access-channel.ts/harness-watchdog.ts/lanes.ts/claude-runtime.ts, none touched here; L2b needs a live runtime). Not caused by this change.
  - Wrapper proof: in a fresh interactive bash, real `claude --version` through the wrapper => 2.1.332, exit 0; a stand-in claude first on PATH landed in agents.slice/run-*.scope.
  - PROOF 5a (tiny-cap OOM kill, isolated): transient service in agents.slice, MemoryMax=200M, MemorySwapMax=0, allocator ~400M => journal "The kernel OOM killer killed some processes in this unit" + Result=oom-kill, ExecMainStatus=9 (SIGKILL), memory peak pinned at 200M. Swap used identical before/after (12272 MB) — swap never touched; nothing outside the scope affected.
  - PROOF 5b (scratch isolated Orchard launch path): scratch CLAUDE_STATION_DATA + free port, real spawnSurvivable => host scope Slice=agents.slice, MemoryMax=10.00 GiB, OOMPolicy=kill; host PID /proc/<pid>/cgroup under agents.slice. Stopped by pid + unit.
- **Spawn-path audit (charter step 3):**
  - Session-host scopes (survival.ts): PUT IN SLICE (done).
  - Interactive claude (bashrc): PUT IN SLICE (done).
  - Dispatch broker openai/codex lanes (src/server/dispatch-broker.ts:583): runs as a plain child of the Orchard SERVER, inheriting the server cgroup — OUTSIDE agents.slice. NOT changed: wrapping this spawn in systemd-run is NOT contained — ARCH-017 ledger ground-truth binds child.pid to the real process (attachProcess), and SIGTERM-on-timeout (killTimer) targets child.pid; a systemd-run --scope parent would break the pid join and signal path. Flagged for a separate, careful change.
  - npm run dispatch / clean-room verifier (independent-verify.mjs): spawn `claude` as children of whatever launched them — normally an agent lane already inside a host scope, so they inherit agents.slice via the parent. Contained by the parent; no change needed.
- **Risk bucket:** session-lifecycle + regression-prone (survival launch path). Independent clean-room verify pass WARRANTED before VERIFIED.
- **Open / handoff:** (a) run `node scripts/independent-verify.mjs --ticket <this> --run "node scripts/verify-feat-199-r12-priority.mjs"` for the HOLDS record. (b) Decide whether to contain the dispatch-broker lane spawn (separate ticket). (c) Orchard server must be RESTARTED by the user for the survival.ts change to take effect on new sessions; the slice + bashrc wrapper are already live for new terminal sessions.
- **Symptom of a deeper design flaw?** no — a missing resource boundary, now added.

### 2026-11-28 — worker (plan+review, fixing round 2)
- **Why round 2:** an independent review found the property "all agent work is in the slice" broken through TWO spawn paths round 1 left out, making it an enumerated property. Fixed with ONE chokepoint, no per-call-site guards.
- **HYPOTHESIS (round-1 rationale for skipping the broker) REFUTED, empirically.** Round 1 claimed wrapping the broker spawn in systemd-run would break ARCH-017's `child.pid` join and the timeout kill. FALSE: `systemd-run --user --scope CMD` execve()s CMD in its OWN process, so `child.pid` IS the real target. Measured: `spawn('systemd-run',['--user','--scope',...,'/usr/bin/sleep','600'])` → `/proc/<child.pid>/comm`=`sleep`, `/proc/<child.pid>/cgroup` under `agents.slice`, `kill(child.pid,'SIGTERM')` terminated it; env and stdin/stdout also pass through (`--quiet` keeps stdout clean). So attachProcess's ground truth and the killTimer SIGTERM both still target the real process.
- **DESIGN — one chokepoint:** NEW `src/server/agent-slice.ts` `agentSpawnArgs(command, args, {unitName, collect, alwaysScope, extraProps})` → returns `{command, args, scoped, slice, memMax}`: the `systemd-run --user --scope …` wrapping when a scope is wanted AND systemd-run is available AND the target binary is runnable, else the plain command. Routed survival.ts (alwaysScope — its scope is also restart-protection), the Codex path and the broker path through it. `rg` for other agent spawns (spawn/execFile of claude/codex/node dispatch): only dispatch-client.mjs (terminal CLI, inherits its launcher's cgroup) and test harnesses — no other server-spawned site.
- **Changed:**
  - NEW src/server/agent-slice.ts — the chokepoint + MemoryMax validation + systemd-run availability + runnable-target check.
  - src/server/survival.ts — build the scope via `agentSpawnArgs` (kept the exact FEAT-199 CPUWeight-spread text so the r12 proof's reconstruction still works); spawn `plan.command`.
  - src/server/runtime/codex-runtime.ts — the direct-spawn `else` branch (persistedTranscript:false → no survival seam) now routes through `agentSpawnArgs`.
  - src/server/dispatch-broker.ts — the lane spawn (`node dispatch.mjs`) now routes through `agentSpawnArgs` with a `orchard-lane-<id>` unit name; node + the claude it detaches share the scope cgroup, so the whole lane subtree is capped.
- **ALSO FIXED (validation, in the chokepoint, validated once):** `CLAUDE_STATION_AGENT_MEMMAX` is validated against the systemd memory grammar (bytes / K|M|G|T / N% / infinity). GARBAGE (pre-fix: systemd-run REJECTS it → EVERY launch fails) and EMPTY (pre-fix: `MemoryMax=` SILENTLY removes the cap) both now log a loud warning and fall back to 10G — never fail the launch, never uncapped-silently. Empty `CLAUDE_STATION_AGENT_SLICE` stays the documented opt-out.
- **ENOENT regression caught + fixed (must-FAIL discipline):** first cut broke `verify-codex-runtime.mjs` [8] — systemd-run resolves the executable itself and masks the runtime's honest "codex CLI not found". Fix: the chokepoint declines to wrap when the target binary is not runnable (nothing runs → nothing to contain → native ENOENT surfaces). Suite back to 54/54.
- **SURVIVE=0 review:** `CLAUDE_STATION_SURVIVE=0` disables survival, so the CLAUDE direct path falls to the SDK's INTERNAL spawner (no `spawnClaudeCodeProcess` override) and runs as a plain server child — OUTSIDE the slice. Codex is unaffected (its own spawn now always routes through the chokepoint regardless of SURVIVE). So the only residual uncapped path is a SURVIVE=0 *Claude* session. Principled answer: memory containment is orthogonal to restart-survival, so it SHOULD land in the slice — but closing it means handing the SDK a scope-only `spawnClaudeCodeProcess` wrapper, an SDK-seam change (session-lifecycle risk) warranting its own careful round + clean-room verify. In production SURVIVE is never 0 (operator kill-switch / test failure-control), so every production Claude session is already contained via survival's scope. RECOMMEND: a small follow-up ticket for the SURVIVE=0 Claude case; not bundled here.
- **Verified (fixer's own runs, real systemd-run under tiny caps <400M total):**
  - typecheck EXIT 0.
  - NEW scripts/verify-feat-217-slice.mjs — 17/17. PART A helper output for unset/empty/garbage/valid env + the REAL pre-fix failures each closes (garbage `MemoryMax=not-a-size!!` → systemd-run "Failed to parse MemoryMax= … Invalid argument"; empty `MemoryMax=` accepted but silently uncapped). PART B real scope via the helper: child.pid comm=sleep, cgroup under agents.slice, kill(child.pid) terminated it; pre-fix control — a PLAIN spawn landed in app.slice (this lane's host scope), NOT agents.slice. PART C a 150M-cap allocator was SIGKILLed at the cap (OOMPolicy=kill) while a sibling 150M scope SURVIVED.
  - NEW scripts/verify-feat-217-pathways.mjs — 3/3 (proof b): REAL CodexRuntime.start() `else` branch → codex child `/proc/<pid>/cgroup` under agents.slice; REAL dispatch-broker `start`+`dispatch` → lane child cgroup under agents.slice (`orchard-lane-…scope`). Self-cleaning, no stray scopes.
  - Regression suites: verify-feat-199-r12-priority 4/4 (real spawnSurvivable scope formation through the helper), verify-codex-runtime 54/54, verify-feat-102-dispatch-broker 25/25, verify-dispatch 24/24.
  - PRE-EXISTING failures proven NOT mine by reverting each file to its snapshot and re-running: verify-bug-091-host-spawn [codex PATH-FRONT] fails identically without my codex-runtime edit; verify-survival-deployed [NO LOST WORK marker] fails identically without my survival edit. Both environmental.
- **Gate / board:** typecheck green. `npm run gate` leak-gate FAILs only on `docs/analysis/right-rail-calm-survey.md` — another session's UNTRACKED file, not mine; my 6 files scan clean. `board:check` DRIFT = 2 PRE-EXISTING unreachable tickets (BUG-240, FEAT-170), not mine.
- **Concurrency:** snapshotted each file before editing (scratch/feat217-snapshots/); container-manager.ts NOT touched; edits additive.
- **Risk bucket:** session-lifecycle + regression-prone. Independent clean-room verify pass WARRANTED (scripts/verify-feat-217-slice.mjs + verify-feat-217-pathways.mjs + verify-feat-199-r12-priority.mjs).
- **Open / handoff:** (a) the Orchard server must be RESTARTED by the user for the survival/codex/broker changes to take effect on new sessions. (b) decide the SURVIVE=0-Claude follow-up (above). (c) independent clean-room verify owed before VERIFIED.

### 2026-11-28 — worker (fix, fixing round 3)
- **Why round 3:** the independent review broke the round-2 MemoryMax validation from BOTH sides, and found a third hole in the slice-name handling. Round 2 validated against a surface regex (`/^(infinity|\d+[KMGT]?|\d+(\.\d+)?%)$/`); the review showed (a) values that PASS that regex are still rejected by systemd-run so every launch fails — `0`, `0%`, `150%`, `100.5%`, `99999999999999T`; (b) `18446744073709551615` (2^64-1) is ACCEPTED silently and normalises to `MemoryMax=infinity` — no cap at all; (c) a whitespace-only `CLAUDE_STATION_AGENT_SLICE` (`'  '`) was used UNTRIMMED, producing a scope in a STRAY slice `\x20\x20.slice` OUTSIDE agents.slice, so the cap was lost. Fix is STRUCTURAL (parse to an absolute byte count, one authority), not a stricter regex.
- **STRUCTURAL FIX (src/server/agent-slice.ts):**
  - `parseMemMaxBytes(raw)`: accept ONLY a positive integer with an optional K/M/G/T suffix (base 1024, case-insensitive), computed in **BigInt** so a 20-digit value cannot overflow. Require `64M <= bytes <= os.totalmem()` (physical RAM ceiling). Percent and `infinity` support DROPPED entirely. Out-of-range / overflow / wrong-shape → null.
  - `agentMemMax()`: null → warn loudly + fall back to 10G (itself clamped to physical RAM). ALWAYS emits `MemoryMax=<bytes>` (an absolute integer), so systemd-run can neither reject the value nor silently treat it as uncapped.
  - `agentSliceName()`: TRIM first. Empty after trim (incl. whitespace-only) = documented opt-out. Otherwise must match `^[A-Za-z0-9_.-]+\.slice$` AND contain no `..`; anything else warns + falls back to `agents.slice` — never a stray slice.
- **Verified (fixer's own runs, REAL systemd-run under tiny caps):**
  - scripts/verify-feat-217-slice.mjs — **31/31** (was 17; PART A assertions now byte-valued, NEW PART D added). PART D runs EACH review attack value through REAL systemd-run against the reconstructed pre-round-3 helper and shows the failure, then the new helper's correct handling:
    - `0`→"out of range"; `0%`→"MemoryMaxScale out of range"; `150%`/`100.5%`→"Failed to parse … Invalid argument"; `99999999999999T`→"Numerical result out of range" — all status≠0 (every launch fails). New helper → `MemoryMax=10737418240` (10G bytes), systemd-run ACCEPTS it (status 0).
    - `18446744073709551615` → pre-R3 accepted but live-scope `systemctl show -p MemoryMax` = `infinity` (NO cap). New helper → `10737418240`, live effective = `10737418240` (finite, not infinity).
    - SLICE `'  '` → pre-R3 scope cgroup under `…/\x20\x20.slice/…` (NOT agents.slice). New helper → trims to opt-out → plain command, `slice:null`, no stray slice. (Stray `\x20\x20.slice` created by the pre-R3 reproduction was stopped at teardown.)
  - Regression: verify-feat-217-pathways 3/3, verify-feat-199-r12-priority 4/4, verify-codex-runtime 54/54. typecheck EXIT 0.
- **Gate / board:** `npm run gate` → typecheck green; leak-gate FAILs ONLY on `docs/analysis/right-rail-calm-survey.md` (another session's file, home-path/username tokens) — not one of my files; my FEAT-217 files scan clean. board:gen re-run.
- **Concurrency/safety:** real systemd-run only under unique `feat217-*` / `orchard-lane-*` unit names, each stopped by name/pid; :4317, claude-station-host-* scopes and host Docker untouched; no sudo, no pkill, container-manager.ts untouched.
- **Risk bucket:** session-lifecycle + regression-prone — independent clean-room verify still WARRANTED before VERIFIED (verify-feat-217-slice.mjs + verify-feat-217-pathways.mjs + verify-feat-199-r12-priority.mjs).

### 2026-11-28 — worker (fix, fixing round 4)
- **Why round 4:** four parallel attacks on the LIVE round-1-3 code (user restarted claude-station; sessions now run inside agents.slice) found five real defects. All five fixed this round; each has an EXECUTED must-FAIL-before case.
- **(1) SWAP — scope capped RAM but not swap (src/server/agent-slice.ts):** a scope set `MemoryMax` but left `MemorySwapMax=infinity`, so a 250M grandchild under a 150M cap swapped instead of OOMing and was never killed. FIX: added `agentSwapMax()` (default 1G, read from `CLAUDE_STATION_AGENT_SWAPMAX`, parsed through the SAME `parseMemMaxBytes` BigInt byte authority, bad→warn+1G) and `AgentSpawnPlan.swapMax`; the scope props now carry `--property=MemorySwapMax=<bytes>`. PROOF (verify-feat-217-slice.mjs PART E, real systemd-run): pre-r4 no-swap 150M cap + 250M grandchild SURVIVES (swap=infinity); FIX 150M cap + 64M swap OOM-kills the whole tree while a sibling scope survives.
- **(2) BROKER/SURVIVAL single-pid stop (src/server/dispatch-broker.ts, src/server/survival.ts):** the broker timeout sent ONE SIGTERM to `child.pid`; a backgrounded grandchild (`sh -c 'sleep & exec sleep'`) survived, the scope stayed active, `close` never fired. FIX (broker): `hardStopLane()` stops the WHOLE unit — `systemctl --user kill --kill-whom=all --signal=TERM <unit>` then SIGKILL + `stop` after `ORCHARD_DISPATCH_SCOPE_KILL_GRACE_MS` (default 5s), with the plain `child.kill` pid-fallback kept for the unwrapped case. survival.ts had the SAME single-pid stop for session-host scopes: added `scheduleScopeReapBackstop()` — once the host pid is gone (or a hard cap elapses) it stops the `claude-station-host-<key>.scope`; grace/cap read at CALL time (`ORCHARD_HOST_REAP_GRACE_MS`/`ORCHARD_HOST_REAP_MAX_MS`) so the backstop is conservative and preserves the graceful drain. PROOF (verify-feat-217-pathways.mjs, real broker + real reapHost): pre-r4 orphan ALIVE + scope ACTIVE for both; FIX orphan DEAD + scope GONE for both. 13/13.
- **(3) SPAWN SITES OUTSIDE THE SLICE (src/server/browser.ts, scripts/lib/ticket-land.mjs):** `browser.ts` `runCli` launched the stealth-browser daemon (→ host Chrome) in the server cgroup, and `ticket-land.mjs` `defaultLandCheck` ran the full verify suite (≤30 min) unscoped. FIX: both now route through `agentSpawnArgs` with their own named scopes (`orchard-browser-…`, `orchard-land-…`); only the daemon-START path is scoped (status/stop/reap pass no scope). Detach+unref verified still working inside a scope (PART G: a detached daemon lands in agents.slice and survives CLI exit). rg sweep of server-spawned heavy children — ROUTED: browser daemon-start, ticket-land suite, plus the already-routed survival/codex/broker. LEFT OUT (deliberate, light/short): claude-login.ts:348 (interactive auth), claude-accounts.ts:699 (`auth status`), provider-usage.ts (bounded codex usage poll).
- **(4) SLICE NAME dash-hierarchy escape (src/server/agent-slice.ts):** systemd dashes encode hierarchy, so `-.slice`/`a-b-c.slice` ESCAPE agents.slice and `a-.slice`/`-a.slice`/`a--b.slice`/300-char names pass the old regex then fail launch. FIX: `SLICE_RE = /^[a-z][a-z0-9_]{0,62}\.slice$/` after trimming; anything else warns + falls back to agents.slice. PROOF (PART F): all the bad names REJECTED at launch; `a-b-c.slice`/`-.slice` shown escaping under the pre-r4 regex; new helper → agents.slice; agents.slice itself still valid.
- **(5) BASHRC WRAPPER (~/.bashrc `__claude_capped`, snapshot scratch/feat217-snapshots/r4/):** when systemd-run was present but the user bus unreachable (wrong XDG_RUNTIME_DIR / no user manager), the function ran systemd-run (exit 1) and claude NEVER ran. FIX: gate the systemd-run branch on `[[ -S "$XDG_RUNTIME_DIR/bus" ]]`, else fall to plain `command claude`; NO retry of claude on a non-zero scoped exit (a real claude failure must surface); also added `-p MemorySwapMax=1G`. PROOF (NEW scripts/verify-feat-217-bashrc.mjs, 11/11 — stand-in claude FIRST on PATH, stub systemd-run; real claude never started except --version): pre-r4 unreachable-bus ran systemd-run + claude never ran; FIX unreachable/empty-XDG → plain claude exactly once, rc 0; bus-present → systemd-run used, claude NOT retried, scoped rc 1 surfaces.
- **Decided, NO action (per directive):** the `CLAUDE_STATION_SURVIVE=0` Claude path is test-only (operator kill-switch / test failure-control; production is never 0, so every production Claude session is contained via survival's scope). Noted; no follow-up ticket.
- **Verified (fixer's own runs, real systemd-run under tiny caps <400M):** verify-feat-217-slice.mjs 55/55; verify-feat-217-pathways.mjs 13/13; verify-feat-217-bashrc.mjs 11/11; regressions verify-feat-199-r12-priority 4/4, verify-codex-runtime 54/54. typecheck EXIT 0.
- **Gate / board:** `npm run gate` → typecheck green; leak-gate FAILs ONLY on `docs/analysis/right-rail-calm-survey.md` (another session's file, home-path/username tokens) — NOT one of my files; my FEAT-217 files scan clean. board:gen re-run.
- **Concurrency/safety:** snapshotted each file before editing (scratch/feat217-snapshots/r4/); real systemd-run only under unique `feat217-*`/`orchard-lane-*`/`orchard-land-*`/`orchard-browser-*` unit names, each stopped by name/pid at teardown; :4317, claude-station service and claude-station-host-* scopes untouched; no sudo, no pkill, container-manager.ts untouched; no git writes.
- **regressed-from:** the single-pid stop (defect 2) and the missing swap cap (defect 1) are gaps in the round-1/2 scope formation; the dash-hierarchy escape (defect 4) is a hole in the round-3 slice-name regex.
- **Risk bucket:** session-lifecycle + regression-prone — independent clean-room verify WARRANTED before VERIFIED (verify-feat-217-slice.mjs + verify-feat-217-pathways.mjs + verify-feat-217-bashrc.mjs + verify-feat-199-r12-priority.mjs).
- **Open / handoff:** the Orchard server must be RESTARTED by the user for the survival/broker/browser/ticket-land changes to take effect on new sessions; the ~/.bashrc change applies to new login shells.

### 2026-11-28 — worker (fix, fixing round 5)
- **Why round 5:** the round-4 re-attack HELD for swap, whole-tree OOM kill and the broker timeout, but found four residual defects. All four fixed this round; each has an EXECUTED must-fail-before case.
- **(1) REAP BACKSTOP / stop stalled the server (src/server/survival.ts, src/server/dispatch-broker.ts, src/server/agent-slice.ts):** both the broker timeout and survival's reap backstop stopped a scope with a BLOCKING `spawnSync systemctl stop` (10s timeout, no SIGKILL escalation). Measured against an orphan that ignores SIGTERM: event-loop stall ~9966ms and the unit lingered `deactivating` ~90s until systemd's own TimeoutStopSec (confirmed live: TimeoutStopUSec=1min30s, SendSIGKILL=yes). FIX (structural, one authority): new exported `stopScopeUnit(unit, graceMs)` in agent-slice.ts — fully ASYNC (`spawn`, no spawnSync), SIGTERM via `systemctl --user kill --kill-whom=all` now, SIGKILL after `graceMs`, then `stop`+`reset-failed`. Both `hardStopLane` (broker) and `scheduleScopeReapBackstop` (survival) now call it; survival also reads its grace/cap/kill-grace env at CALL time. PROOF (verify-feat-217-pathways.mjs STOP STALL, real TERM-ignoring scope): pre-r5 blocking stop → maxEventLoopStall >1000ms (capped at 2.5s in-suite; ~9966ms live); FIX async stop → maxEventLoopStall <50ms (observed 1ms) and the unit GONE in <10s (observed ~814ms).
- **(2) RELEASE RUNNER + LAND CLI outside the slice (src/server/index.ts):** `runReleaseCli` spawned `scripts/release.mjs` (which runs `npm run gate` + the full suite up to 30 min via spawnSync sh -c) in the SERVER cgroup; the `ticket-branch.mjs land` CLI spawn likewise ran its node_modules copy + leak-gate scan unscoped (only the inner verify suite was scoped). FIX: both now route through `agentSpawnArgs` with their own `orchard-release-…` / `orchard-land-…` scopes. PROOF (verify-feat-217-pathways.mjs RELEASE/LAND, a release-runner stand-in): pre-r5 plain spawn shared the server cgroup (no own scope); FIX `/proc/<pid>/cgroup` under agents.slice in its own `orchard-release-*` scope.
- **(3) SLICE OVERRIDE could name a foreign slice (src/server/agent-slice.ts):** `user.slice`/`system.slice` passed the round-4 name regex and ESCAPE agents.slice (proven live: a scope in user.slice sits under `/user.slice/…`, outside the cap). An arbitrary slice is surface nobody needs. FIX (simplify): removed the name regex; `CLAUDE_STATION_AGENT_SLICE` is now an allow-list — opt-out token (empty / whitespace / `0` / `off` / `none`, case-insensitive) → opt out, exactly `agents.slice` → agents.slice, ANYTHING ELSE warns + agents.slice. PROOF (verify-feat-217-slice.mjs PART H): pre-r5 regex ACCEPTS user.slice/system.slice + a live user.slice scope escapes; FIX user.slice/system.slice/foo.slice/agents-x.slice/`../escape.slice` → agents.slice, opt-out tokens → '', agents.slice/unset → agents.slice.
- **(4) BASHRC stale-socket (~/.bashrc `__claude_capped`, snapshot scratch/feat217-snapshots/r5/):** the r4 guard `[[ -S "$XDG_RUNTIME_DIR/bus" ]]` only checks the socket FILE exists; with a stale socket (nothing listening) it passes, systemd-run fails and claude never runs. FIX: replace it with a real, fast bus probe `systemctl --user show-environment >/dev/null 2>&1` (measured 6.5ms); fall back to plain claude when it fails; still no retry on a non-zero claude exit. PROOF (NEW-shape verify-feat-217-bashrc.mjs, 17/17 — stand-in claude FIRST on PATH, DBUS address stripped, real claude only --version): pre-r5 stale socket passed `-S` → systemd-run ran + claude never ran; FIX stale socket → plain claude once (rc 0); args + piped stdin + exit code 42 all pass through with claude run exactly once (no retry); real bus → systemd-run used, not retried, rc 1 surfaces; probe latency 6.5ms.
- **Verified (fixer's own runs, real systemd-run under tiny caps <400M):** verify-feat-217-slice.mjs 74/74; verify-feat-217-pathways.mjs 21/21; verify-feat-217-bashrc.mjs 17/17; regressions verify-feat-199-r12-priority 4/4, verify-codex-runtime 54/54. typecheck EXIT 0.
- **Gate / board:** `npm run gate` → typecheck green; leak-gate FAILs ONLY on `docs/analysis/right-rail-calm-survey.md` (another session's file, home-path/username tokens) — NOT one of my files; my FEAT-217 files scan clean. board:gen re-run.
- **Concurrency/safety:** snapshotted each file before editing (scratch/feat217-snapshots/r5/); real systemd-run only under unique `orchard-r5stall-*`/`orchard-release-*`/`feat217-*` unit names, each SIGKILLed + stopped by name at teardown; :4317, claude-station service and claude-station-host-* scopes untouched; no sudo, no pkill, container-manager.ts untouched; no git writes.
- **regressed-from:** the blocking stop (defect 1) is a gap in the r4 single-pid-stop fixes (dispatch-broker.ts hardStopLane, survival.ts scheduleScopeReapBackstop); the foreign-slice escape (defect 3) is a hole in the r3/r4 slice-name grammar.
- **Risk bucket:** session-lifecycle + regression-prone — independent clean-room verify WARRANTED before VERIFIED (verify-feat-217-slice.mjs + verify-feat-217-pathways.mjs + verify-feat-217-bashrc.mjs + verify-feat-199-r12-priority.mjs).
- **Open / handoff:** the Orchard server must be RESTARTED by the user for the survival/broker/release/land/browser changes to take effect on new sessions; the ~/.bashrc change applies to new login shells.

### 2026-11-28 — worker (fix, fixing round 6)
- **Why round 6:** the highest-priority finding is that systemd-run EXPANDS `$` in the wrapped command's ARGV by default, silently corrupting every wrapped spawn. Three smaller defects fixed alongside. Each fix has an EXECUTED must-fail-before case.
- **(1) ARGUMENT CORRUPTION — silent-loss (src/server/agent-slice.ts, ~/.bashrc):** systemd-run expands `$` in argv by default: `$HOME`→its value, `${X}`→value, `a$$b`→`a$b`, and **`$(id)` is DROPPED ENTIRELY** with an "Invalid environment variable name evaluates to an empty string" warning on stderr; `` `backticks` `` and `%n %u` systemd specifiers are NOT expanded on the command line. Confirmed live on host systemd 262 with a `--scope` reproduction. FIX: add `--expand-environment=no` (systemd ≥254) to the argv in `agentSpawnArgs` — the single chokepoint every wrapped spawn goes through (session hosts, codex, broker lanes, browser, release, land) — and to the ~/.bashrc `__claude_capped` systemd-run line. PROOF: verify-feat-217-slice.mjs PART I (real systemd-run, NUL-delimited argv recorder) — pre-r6 WITHOUT the flag corrupts `$HOME`→(the home dir value), `${X}`→`` (empty), `a$$b`→`a$b` and DROPS `$(id)` (5/6 args, stderr warning); FIX delivers all 6 byte-for-byte, no stderr warning, `%n %u` intact. verify-feat-217-bashrc.mjs mirrors it THROUGH the real wrapper with a REAL systemd-run (stand-in claude the only thing besides it on PATH): pre-r6 body (flag stripped from the command line) corrupts/drops; shipped body byte-exact, no warning.
- **(1b) LIVE EXPOSURE of the round-1-3 code (already live):** audited every wrapped spawn's argv. **Broker lanes:** task prompt travels via STDIN (`--prompt-stdin`, dispatch-broker.ts), argv carries only structured flags + `--cwd <hostPath>` + `--meta-out <scratchPath>` — no free-form/user text. **Session hosts:** argv is `[node, HOST_SCRIPT, controlPath]`; the command/args/prompt travel in a JSON control FILE read off disk by session-host.mjs — not argv. **Codex:** argv is `['app-server']`, prompt over JSON-RPC stdio — not argv. **Release/land/browser:** paths + structured flags only. So the server-spawned surface was corrupted live ONLY if a project hostPath or a scratch dir contained `$`/`${…}`/`$(…)` (and `$(…)` would be DROPPED, breaking that spawn); normal paths are `$`-free → low live exposure. The genuinely exposed live surface was **terminal `claude` via the ~/.bashrc wrapper** — `claude "$@"` forwards ALL user argv through systemd-run, so e.g. `claude -p 'echo $PATH'` was being rewritten. All now fixed centrally.
- **(2) stopScopeUnit glob injection (src/server/agent-slice.ts):** systemctl treats a unit name as a GLOB, so `f217…-?-x` could match and stop a DIFFERENT unit. FIX: reject (log + skip) any unit whose name is not a string, does not end in `.scope`, or contains `* ? [ ] \`. PROOF: verify-feat-217-pathways.mjs GLOB GUARD — pre-r6 a raw `systemctl stop '…-?-…'` STOPS an unrelated victim scope; FIX stopScopeUnit with the glob (and `*`, non-`.scope`, `foo[a].scope`, `back\slash.scope`) stops NOTHING (keep scope stays active), while the LITERAL `.scope` name is still accepted and tears its scope down.
- **(3) Land scope name collision (src/server/index.ts):** the land scope unit used millisecond precision only. FIX: append a random suffix (as the release runner already does): `orchard-land-<ticket>-<ts36><rand>`.
- **(4) Bashrc bus probe could hang the shell (~/.bashrc `__claude_capped`, snapshot scratch/feat217-snapshots/r6/):** the r5 probe `systemctl --user show-environment` had no timeout, so a WEDGED user manager would hang the interactive shell. FIX: wrap the probe in `timeout 2` when available (fall back to the bare probe when `timeout` is absent); a timeout is just another probe failure → plain claude. PROOF: verify-feat-217-bashrc.mjs asserts the shipped fn carries both `--expand-environment=no` and `timeout 2 systemctl --user show-environment`; the full r5 stale-socket/args/stdin/exit-42/real-bus suite still holds (reconstruction regex updated for the new probe group).
- **Verified (fixer's own runs, real systemd-run under tiny caps):** verify-feat-217-slice.mjs 80/80; verify-feat-217-pathways.mjs 26/26; verify-feat-217-bashrc.mjs 23/23; regressions verify-feat-199-r12-priority 4/4, verify-codex-runtime 54/54. typecheck EXIT 0.
- **Gate / board:** `npm run gate` (unpiped, read exit status) → typecheck green; leak-gate FAILs ONLY on `docs/analysis/right-rail-calm-survey.md` (another session's file, home-path/username tokens) — NOT one of my files; my FEAT-217 files scan clean (an r6 comment that illustrated expansion with a literal home path was rewritten to `$HOME`→its value). board:gen re-run.
- **Concurrency/safety:** snapshotted ~/.bashrc before editing (scratch/feat217-snapshots/r6/); real systemd-run only under unique `feat217-argv-*`/`f217r6-glob-*`/`orchard-release-*` unit names (+ auto-named `run-*.scope` for the bashrc real-systemd-run test, all `--collect`), each SIGKILLed/stopped by name at teardown; :4317, claude-station service and claude-station-host-* scopes untouched; no sudo, no pkill, container-manager.ts untouched; no git writes.
- **regressed-from:** the argv-expansion corruption (defect 1) is a latent hole in the round-1 scope formation (`agentSpawnArgs`) and the round-4 bashrc wrapper; the glob injection (defect 2) is a gap in the round-5 `stopScopeUnit`; the probe-hang (defect 4) is a gap in the round-5 bashrc bus probe.
- **Risk bucket:** session-lifecycle + regression-prone — independent clean-room verify WARRANTED before VERIFIED (verify-feat-217-slice.mjs + verify-feat-217-pathways.mjs + verify-feat-217-bashrc.mjs + verify-feat-199-r12-priority.mjs).
- **Open / handoff:** the Orchard server must be RESTARTED by the user for the agentSpawnArgs / release / land changes to take effect on new spawns; the ~/.bashrc change applies to new login shells.

### 2026-11-29 — worker
- **parked: never independently verified:** Drain 2026-11-29 finish lane: parked, no independent verdict recorded on any bytes. The code is committed in the drain commits (afdb2e3/d2dd8b9), unverified, so it blocks pushing origin/main..main. Next step: independent-verify --range over the committing commit (the --ticket mode cannot see committed bytes). Not run this round to keep quota (grey 5h near the stop).

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 428c678b-eadf-4120-bd78-5e2fac5a84ae — VERDICT: BROKEN — SAME-PROVIDER (fallback: openai-quota-window; cross-provider decorrelation did not happen) — IV mx1fjj4o on committed bytes. REACHABLE: with CLAUDE_STATION_SURVIVE=0 a direct Claude session escapes agents.slice (spawnProcess set only under survivalEnabled(); agent-bridge/claude-runtime never call agentSpawnArgs). Cross-provider owed.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 63f8b6c7-0dd8-42ea-86b9-cfe61e1a07fe — VERDICT: HOLDS — mixed-state candidate 7a47c4e019fa — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen). Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (drain finish-10, r8)
- **Fix (r8):** closes IV run 428c678b (REACHABLE): with `CLAUDE_STATION_SURVIVE=0` a direct Claude CLI was the SDK's plain child of the server and escaped agents.slice. `src/server/agent-bridge.ts` (iso==='direct', survival off, provider≠openai, slice configured + systemd-run available) now hands the SDK a scope-only `spawnClaudeCodeProcess` built by the shared `agentSpawnArgs` chokepoint (stderr drained, abort signal passed). Opt-out `CLAUDE_STATION_AGENT_SLICE=''` keeps the plain spawn.
- **regressed-from:** this lane's earlier "Decided, NO action (per directive)" entry on the SURVIVE=0 path. The IV showed it reachable, so it is fixed now.
- **Test:** NEW `scripts/verify-feat-217-survive0.mjs`. Real server, real SDK, fake CLI recording `/proc/self/cgroup`. Legs S0 / OPT / ON. The discriminator is CLI-own-scope vs server-cgroup, because the lane itself runs in an agents.slice scope. **PASS 8/8** on the fixed tree.
- **Must-FAIL:** HEAD agent-bridge.ts gives **FAIL 2/3** on S0: the CLI shares the server's cgroup.
- **Anti-regressions** (fixed tree):
  - verify-bug-196-matrix 0, verify-feat-217-pathways 0, verify-bug-278-resume-uuid 0.
  - verify-bug-091-host-spawn 1: the codex PATH-order check. It is **pre-existing**: it fails identically on a HEAD export.
  - verify-feat-065-delivery 1: its harness treats the advisory memory-unify ENOENT frame as fatal. It is **pre-existing**: it fails identically on a HEAD export.
- **IV:** mx29wfcb-428b67ea, run 63f8b6c7, **HOLDS** (same-provider: OpenAI weekly quota exhausted). Adversarial: hung-CLI scoped/plain parity 4/4. The IV did not test a real OOM at 10G, the real claude binary, or user-stop abort of a mid-turn scoped CLI.
- **Risk bucket:** session-lifecycle. A cross-provider verify is still owed. The fix takes effect only after the user restarts the service.
