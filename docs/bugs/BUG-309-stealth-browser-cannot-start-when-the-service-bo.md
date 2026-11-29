```orchard-ticket
{
  "id": "BUG-309",
  "type": "bug",
  "title": "Stealth browser cannot start when the service boots before the graphical session",
  "summary": "The stealth browser never opens for a project and every navigate fails. It happens after any boot where the claude-station service starts before the graphical session: Chrome exits with \"Missing X server or $DISPLAY\" and the tools report ECONNREFUSED on the CDP port, because the server and every browser daemon it spawns inherited an environment with no DISPLAY or WAYLAND_DISPLAY.",
  "impact_if_we_wait": "Every browser-dependent task is blocked for the whole login until someone restarts the service, and the ECONNREFUSED surface hides the real cause, so each session re-diagnoses it from scratch. Hit live on 2026-11-22 for one project.",
  "current_need": "Give a daemon a valid display whenever the graphical session exists, regardless of start order. Preferred: at spawn, read DISPLAY/WAYLAND_DISPLAY/XAUTHORITY from systemctl show-environment, not the server env; and name a missing display instead of ECONNREFUSED.",
  "severity": "high",
  "area": "server / browser daemon",
  "reported": "2026-11-22",
  "reported_by": "worker (stealth-browser display finding, r1)",
  "owner": "unassigned",
  "work_state": "open",
  "human_action": "none",
  "updated": "2026-11-22",
  "decision": null,
  "decision_history": [],
  "success_criteria": [
    "With the server environment stripped of DISPLAY, a lazy browser launch still opens Chrome because the daemon read the live display from show-environment.",
    "With no display available at all, the tool error and browser_status name the missing display instead of reporting ECONNREFUSED on the CDP port.",
    "After a boot where the service started before the graphical session, a browser reaches DevTools listening rather than Missing X server, with no manual restart.",
    "A must-FAIL proof reproduces Missing X server / ECONNREFUSED against the pre-fix code when the server env lacks DISPLAY."
  ],
  "code_refs": [],
  "related": [],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "fix",
  "body_slots": {
    "Diagnosis": true,
    "Evidence": true,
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

# BUG-309 — Stealth browser cannot start when the service boots before the graphical session

## Diagnosis

The `claude-station` systemd `--user` service, and every browser daemon the
server spawns, inherit the environment the service unit had at start. When the
service starts **before** the graphical session, that environment has no
`DISPLAY`/`WAYLAND_DISPLAY`, so headful Chrome cannot find an X server and exits
immediately. Nothing recovers this for the life of the login: the frozen
environment is captured once at service start.

A browser daemon is a long-lived process. A daemon spawned under a bad-env
server stays bad even after the user logs in, and a daemon spawned under a
good-env server is fine — so the symptom depends entirely on service-vs-session
start order at boot, and on whether the daemon predates or postdates a service
restart.

## Evidence

- Chrome exit log (`~/.stealth-browser-mcp/projects/<project>/chrome-data/chrome-err.log`):
  `Missing X server or $DISPLAY` immediately followed by
  `The platform failed to initialize.  Exiting.`
- Boot of 2026-11-21: system boot 16:35; the service's `ActiveEnterTimestamp`
  was 16:35:27, about 65 s before the Hyprland/Xwayland session came up
  (~16:36:32). The server therefore froze an environment with no display.
- 2026-11-22: a project's browser failed this way; its daemon (spawned
  21:05:57, before the user's restart) logged `Missing X server` on three Chrome
  launch attempts at 21:05-21:06. The daemon socket itself was healthy — only
  Chrome could not start — so callers see `ECONNREFUSED` on the CDP port, which
  misdirects toward a port/connection problem rather than the real display cause.

## Invariant

A browser daemon launched by the server gets a valid display whenever the user's
graphical session exists, regardless of the order in which the service and the
session started.

## Fix options

- **(a) Unit ordering.** Add `After=graphical-session.target` / `PartOf=` so the
  service cannot start before the session. Simple, but does not survive a session
  restart that happens after the service is already up.
- **(b) Read the live display at daemon spawn (preferred).** In `src/server/browser.ts`,
  when spawning a browser daemon, read the current `DISPLAY`/`WAYLAND_DISPLAY`/
  `XAUTHORITY` from `systemctl --user show-environment` instead of the server's
  frozen `process.env`. This survives a later session restart because every lazy
  launch re-reads the current display.
- **Also:** a missing display must fail loudly with that reason surfaced in
  `browser_status` and the tool error, not as an opaque `ECONNREFUSED`.

## Proof bar

- With the server's env stripped of `DISPLAY`, a lazy browser launch still opens
  Chrome (because it read the live display from `show-environment`).
- With no display available at all, the tool error / `browser_status` names the
  missing display, instead of reporting `ECONNREFUSED`.

## Workaround

`systemctl --user restart claude-station` after login (re-freezes the now-good
environment). Confirmed working on 2026-11-22 — see Activity log.

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-11-22 — worker (stealth-browser display finding, r1)
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-11-22 — worker (stealth-browser display finding, r1)
- **Task 1 live verification:** **Task 1 — did the 2026-11-22 service restart fix it? YES.** The user restarted claude-station; its ActiveEnterTimestamp/ExecMainStartTimestamp is now 2026-11-22 21:14:23, after the graphical session, and the running server (PID 3665179, src/server/index.ts) has DISPLAY=:0 and WAYLAND_DISPLAY=wayland-1 in /proc/<pid>/environ — the frozen-bad-env condition is gone. Live test on the claude-station project browser (this lane's SBMCP_PROJECT): the first navigate timed out once on a cold daemon spawn, then a fresh daemon (PID 3791229) + Chrome (PID 3791409) started at 21:20:46 under the restarted server, navigated to https://example.com, and browser_status returned chrome_running:true; then browser_close succeeded. The freshly-written chrome-err.log's newest line is `DevTools listening on ws://127.0.0.1:42595/...`, not Missing X server. Decisive evidence that the ROOT CAUSE remains (restart only masks it): a project's daemon spawned at 21:05:57 — before the restart — still logged `Missing X server or $DISPLAY` on three Chrome launches at 21:05-21:06, because that daemon inherited the pre-restart server's display-less env. So order-at-boot still breaks it on the next boot; this ticket's fix (read the live display at daemon spawn) is the durable one. No code changed in this lane — finding + ticket only.

### 2026-11-22 — worker
- **stale-daemon retire + correction, r1:** CORRECTION to the prior entry claiming the service restart fixed it: a per-project browser daemon OUTLIVES a claude-station restart and keeps its frozen (display-less) environment, so "restart claude-station" is NOT a sufficient workaround. The prior lane only tested the orchard/claude-station project, whose daemon was spawned fresh (21:20:46) AFTER the 21:14:23 restart and so had DISPLAY — it never tested the actually-broken project. Ground truth today: a project daemon (call it project J) pid 3537663 was spawned 2026-11-22 21:05:57 (BEFORE the restart), still serving a healthy socket but with DISPLAY absent, so every Chrome launch exited "Missing X server" and tools saw ECONNREFUSED. The restart did nothing for it.

  SUPPORTED RETIRE PATH (the real per-daemon workaround, no signal/kill): the adapter CLI sends a graceful "shutdown" op over the daemon own unix socket — run `node <SBMCP_REPO>/src/cli.mjs stop <project>` where SBMCP_REPO is the CLAUDE_STATION_SBMCP_REPO checkout. It RPCs shutdown (daemon.mjs calls process.exit(0) after closing Chrome), verifies the daemon pid and all chrome procs scoped to that project profile are gone, and only SIGKILLs as a backstop if graceful fails. For a healthy-socket daemon it exits gracefully — output "stopped: <project> (daemon gone, 0 chrome processes)", NOT "(forced)". `sbmcp reap` is the bulk equivalent (retires every daemon whose socket is dead). After stop, the next tool call for that project lazily spawns a fresh daemon from the restarted server.

  VERIFIED (ground truth):
  - Before: status showed daemon_running:true, daemon_pid 3537663, daemon_alive:true, chrome_pid null.
  - Retire: `cli.mjs stop <project>` -> "stopped: ... (daemon gone...)" exit 0; `ps -p 3537663` exit 1 (gone); daemon.json + browser.sock removed. Graceful, no SIGKILL.
  - Fresh launch (same DISPLAY env the restarted server has — both /proc environ show DISPLAY=:0): `cli.mjs start <project>` -> new daemon pid 3881098 with DISPLAY=:0; a navigate RPC to https://example.com returned ok:true with the real "Example Domain" page text and recorded chromePid 3882989. Chrome launched and rendered under a working X server — the "Missing X server" failure is gone for this project. (chrome-err.log was not written on a clean launch; the functional navigate is the stronger proof.)
  - Closed with the supported stop again: "stopped: ... (daemon gone, 0 chrome processes)" exit 0; both daemon pid 3881098 and chrome pid gone (ps exit 1). The project now has no daemon, so its next call spawns fresh under the restarted (DISPLAY=:0) server — desired end state.

  IMPLICATION FOR THE FIX (unchanged target, now broadened): the code fix must ALSO cover already-running daemons, not just newly spawned ones. On adoption/attach or at each launch, compare the daemon environment (or its startedAt vs the service ActiveEnterTimestamp / the live show-environment display) against the current display and RECYCLE a stale daemon (graceful shutdown then respawn) before launching Chrome. Reading the live display only at spawn fixes new daemons but leaves a pre-existing stale daemon broken until something retires it. No code changed in this lane — retire + correction only; work_state stays open.

### 2026-11-22 — worker
- **root cause: daemon inherits the CALLING SESSION's env, not the server's (r2):** CORRECTION to the r1 retire-lane's assumption that "the next tool call spawns a fresh daemon from the restarted server" (with DISPLAY). It does NOT. Ground-truth-verified mechanism and a no-restart remedy applied.

  SPAWN PATH (from source, the CLAUDE_STATION_SBMCP_REPO checkout under ~/random_projects/stealth-browser-mcp):
  - The daemon is spawned by the per-SESSION MCP helper, src/mcp-stdio.mjs ensureDaemon() (~line 86): spawn(node, [daemon.mjs ...], { detached:true, env: { ...process.env, SBMCP_STATE_DIR } }). It inherits the CALLING SESSION's process.env, NOT the claude-station server's env.
  - daemon.mjs launch() uses disableXvfb:true and inherits the daemon's process.env; Chrome relies on the host DISPLAY from that env. No DISPLAY -> "Missing X server or $DISPLAY", daemon drops to lazy, tools see ECONNREFUSED.
  - So the live display at spawn time comes from whichever client spawned the daemon. An ADOPTED pre-graphical session (started before the graphical login, survived the 21:14 restart because session hosts are adopted) has no DISPLAY in its frozen env -> every daemon it respawns is display-less. Restarting claude-station fixes the SERVER env but not these adopted sessions.

  GROUND TRUTH (project job-intel, its session):
  - Broken chain, all DISPLAY-absent (readable /proc/<pid>/environ, 47 vars, DISPLAY/WAYLAND genuinely absent): session claude 2874868 -> mcp-stdio 2875183 -> daemon 3921704 (spawned 21:30:57, AFTER the restart). chrome-err.log at 21:30:58 = "Missing X server or $DISPLAY". This is why the r1 retire recurred: after that lane stopped the daemon, job-intel's own helper respawned a display-less one from its adopted env.
  - Peer confirmation: daemons for two OTHER projects (pids 46831 and 59788), both spawned by adopted pre-graphical sessions, are ALSO DISPLAY-absent; only the claude-station project daemon 3791229, spawned by a post-restart session, has DISPLAY=:0.

  NO-RESTART REMEDY APPLIED (supported path, no signal/kill):
  - Verified no Chrome mid-task (status: running:false, chrome_procs_live:0, chrome_pid null).
  - `node src/cli.mjs stop job-intel` -> "stopped: job-intel (daemon gone, 0 chrome processes)" exit 0 (graceful, no SIGKILL).
  - `DISPLAY=:0 WAYLAND_DISPLAY=wayland-1 node src/cli.mjs start job-intel` -> "started"; new daemon pid 3963454, /proc environ shows DISPLAY=:0 WAYLAND_DISPLAY=wayland-1.
  - Forced a real lazy launch via a navigate RPC over the socket to example.com -> ok:true, real "Example Domain" page text returned; daemon.log "chrome up (pid 3967752)"; chrome-err.log newest "DevTools listening on ws://127.0.0.1:37107/..." (NOT Missing X server). Then browser/stop over the socket -> {stopped:true}; status now daemon_alive:true, chrome_procs_live:0 — daemon serving, no window open.

  SURVIVAL / RESTART NEEDED?:
  - The daemon is PERSISTENT: IDLE_MS (default 15 min) closes only CHROME and keeps the daemon serving the socket. So daemon 3963454 (DISPLAY=:0) survives indefinitely until something stops it or claude-station restarts.
  - job-intel's session does NOT need a restart: its mcp-stdio cached socket to the old daemon died on shutdown (s.on('close') -> sock=null); its next call connectSocket() reconnects to the same socket path, now served by my DISPLAY-having daemon, and reuses it. Caveat: if daemon 3963454 ever crashes, the adopted session would respawn a display-less one again — the code fix is still required.

  FIX LOCATION (sharpened): the frozen-caller-env problem is at DAEMON SPAWN. The spawner must read the LIVE display (systemctl --user show-environment: DISPLAY/WAYLAND_DISPLAY/XAUTHORITY) and inject it into the daemon's env, instead of forwarding the caller's process.env. In this SBMCP source that is mcp-stdio.mjs ensureDaemon() (and cli.mjs start for parity); the ticket's src/server/browser.ts target is the Orchard-side equivalent when Orchard spawns the daemon. As the r1 lane noted, the fix must also RECYCLE an already-running stale daemon (compare its display against the live display) before launching Chrome, since a persistent daemon stays broken until retired. No source code changed in this lane — ground-truth diagnosis + supported no-restart remedy only; work_state stays open pending the code fix.
