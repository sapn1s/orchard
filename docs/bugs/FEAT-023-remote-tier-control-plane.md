```orchard-ticket
{
  "id": "FEAT-023",
  "type": "feature",
  "title": "Running agent sessions on a different computer, driven from this Orchard",
  "summary": "Driving a container session on the computer Orchard runs on already works, and viewing this Orchard from another device already works over a Tailscale pairing. What is missing is running agent sessions on a different computer — remote compute controlled from here. That needs encryption and a login before anything binds beyond loopback. Not a defect; nothing shipped is affected.",
  "impact_if_we_wait": "Running agent sessions on another computer stays unavailable, and the parked design keeps ageing against the code it was scouted from. Bounded: nothing breaks, no shipped behaviour changes, and no user data is at risk — viewing this Orchard remotely already works and is unaffected.",
  "current_need": "Decide whether to build remote agent compute now or leave it parked. The earlier container work it was sequenced behind has landed, so parking is no longer sequencing — it is a standing choice about whether to build the feature.",
  "severity": "low",
  "area": "Remote session control plane",
  "reported": "2026-08-04",
  "reported_by": "user",
  "owner": "you",
  "work_state": "blocked",
  "human_action": "decide",
  "updated": "2026-10-29",
  "decision": {
    "id": "2a9080f1-0549-402f-adad-24d7c5b1cb2d",
    "mode": "single",
    "question": "Should we build remote agent compute — running sessions on a different computer, controlled from this Orchard — now, or leave it parked?",
    "options": [
      {
        "key": "A",
        "label": "Keep it parked",
        "what_changes": "nothing is built; the design and its security gates stay on record",
        "benefit": "no effort spent on a large, security-gated feature while nothing is broken",
        "cost": "running agent sessions on another computer stays unavailable",
        "why_not_obvious": "the container work it was sequenced behind has already landed, so parking is now a standing choice rather than waiting"
      },
      {
        "key": "B",
        "label": "Build it now",
        "what_changes": "work begins on reaching and driving agent sessions on another computer over the network",
        "benefit": "cross-machine agent compute arrives",
        "cost": "a large effort whose blocking security gates (TLS and a login before any non-loopback bind) must be done carefully",
        "why_not_obvious": "its size and security gates make it a real commitment, not a quick win"
      }
    ],
    "recommendation": "A",
    "recommendation_reason": "Its size and blocking security gates make committing now expensive, and nothing is broken while it waits; viewing Orchard remotely already works via Tailscale.",
    "prerequisite": null,
    "answers": [
      {
        "answer_id": "d38f2369-859a-4480-924b-d61bd06cc337",
        "kind": "decision",
        "followup": false,
        "chose": {
          "key": "A",
          "label": "Keep it parked"
        },
        "note": "023 park , tailscale works",
        "question": "Should we build remote agent compute — running sessions on a different computer, controlled from this Orchard — now, or leave it parked?",
        "by": "user",
        "via": "chat",
        "on": "2026-11-29",
        "recorded_at": "2026-11-29T11:44:53.795Z",
        "recorded_by": "server",
        "decision_key": "rec:20da8b66fd25fc9c5b1cce54f1028bfbe0409df01596494947a40f1c4ac7edbe",
        "log_k": 6,
        "heading_sha": "969d864a9de2826976af93c91f66f3d32f00f3d076f47dda0f00cdfc0d83c738",
        "chat_ref": {
          "session": "6c9de2c9-b1d8-44c7-9bcc-8ba5a6934ed0",
          "uuid": "9eb8a69a-6937-4b5a-a69a-90143e42e6af",
          "span": "023 park , tailscale works",
          "clause": "023 park , tailscale works",
          "graded": "FEAT-023 A",
          "line": 215,
          "ledger_via": "seed",
          "ledger_at": "2026-11-29T05:26:19.842Z"
        }
      }
    ],
    "stop": "direction",
    "stop_consequence": "building remote agent compute is a large security-gated effort, or cross-machine agents stay unavailable if left parked"
  },
  "decision_history": [
    {
      "id": null,
      "asked_on": "2026-08-04",
      "question": "Should this stay parked behind the earlier container work, or be re-prioritised now?",
      "mode": "single",
      "options_keys": [
        "A",
        "B"
      ],
      "chosen": null,
      "chosen_on": "2026-08-20",
      "chosen_by": "you",
      "note": "Answered by the user; superseded on 2026-10-29 by a new decision declared with board-tool decide."
    }
  ],
  "success_criteria": [
    "A per-project container is created and its in-container agent answers a health check",
    "A terminal session is driven over a websocket to a container and torn down cleanly",
    "No container can read another project's credentials",
    "Nothing binds beyond loopback until encryption and a login are in place"
  ],
  "code_refs": [
    {
      "path": "container-manager.ts",
      "symbol": null,
      "note": "reuse the existing container manager rather than the scouted wrapper's own; FEAT-023 is a control-plane and transport layer over it"
    }
  ],
  "related": [
    {
      "id": "FEAT-020",
      "relation": "depends_on"
    },
    {
      "id": "FEAT-021",
      "relation": "depends_on"
    }
  ],
  "recurrence_evidence": [],
  "verification": [],
  "verification_class": "plan+review",
  "body_slots": {
    "Diagnosis": false,
    "Evidence": true,
    "Implementation notes": true,
    "Verification plan": true,
    "Migration and rollback": false,
    "Risks": true,
    "Activity log": true
  },
  "source": {
    "archived_path": "docs/bugs/archive/FEAT-023-remote-tier-control-plane.md",
    "sha256": "93c1174120ab123212c47329d7696ffcce0bbae72c9ca32633e9b66d5e5fef86",
    "bytes": 2470,
    "original_title": "Remote tier / control plane (drive sessions in containers on another machine)",
    "migrated_on": "2026-08-20",
    "migrated_by": "migrate-tickets.mjs",
    "confirmation": "The parked recommendation, the triage ask, the three blocking security gates, the reuse instruction and the loopback-first verification order are all present above.",
    "dropped": [
      "the reference-material framing note that introduced the detailed sections"
    ]
  }
}
```

# FEAT-023 — Running agent sessions on a different computer, driven from this Orchard

## Evidence

Design lifted from a scout of the external-project-P project on 2026-08-04: per-project containers managed programmatically, an in-container agent exposing a health endpoint and a terminal-over-websocket channel, and cookie-based token auth.

## Implementation notes

### Shape

Per-project containers with create/stale-check/recreate handling, an in-container agent exposing `/health` and `/ws/terminal`, and JWT-cookie auth.

### Reuse

Build on the existing `container-manager.ts` rather than porting the wrapper's own manager. This ticket is a control plane and transport layer over container support that already exists.

### Security gates (blocking)

- TLS and authentication are required before binding beyond `127.0.0.1`.
- Do not copy the wrapper's shared read-write `claude-auth-data` volume — one compromised container could rewrite every project's credentials. Use the narrow per-project credential bind from the Linux docker template posture instead.
- The docker socket stays off by default.

## Verification plan

Loopback only first: create a project container, health-check its agent, drive a terminal over a websocket, then tear it down. Assert that no container can reach another project's credentials. The auth and TLS gate is verified after that, before anything binds beyond loopback.

## Risks

Done carelessly, this exposes sessions or credentials over a network. The shared credential volume in the source design is the specific trap: it makes one compromised container able to rewrite all projects' credentials.

## Activity log (APPEND-ONLY)
### 2026-08-04 — orchestrator
- Filed. User deferred to recommendation: sequence after boot-aware + autonomous.

### 2026-08-20 — you (answer · via ticket view)
- **Question:** Should this stay parked behind the earlier container work, or be re-prioritised now?
- **Answer:** uhm what, what does this mean, not being able to control a sessionw ithin a container? im pretty sure it already works? or what do u mean
- **State:** answered — awaiting agent action (not dispatched)

### 2026-10-29 — finding lane (explore, round 1)
- **Charter:** resolve the user's confused answer ("im pretty sure it already works?"). Hypothesis to test first: this ticket is about running sessions on a DIFFERENT MACHINE, not about containers on this machine.
- **Finding — hypothesis CONFIRMED.** The ticket is NOT about whether you can drive a session inside a container locally. That already works today:
  - `src/server/container-manager.ts` (5436 lines) is a complete per-project Docker control plane — create/start/inspect/exec, per-project credential binds, GPU passthrough, builder image, session history binds. "host" throughout that file means *the single local machine Orchard runs on*.
  - FEAT-200 (verified, 2026-10-27) adds a container session asking the user for host access; FEAT-020 (done) and FEAT-021 (verified) — this ticket's two `depends_on` — have both landed.
  - So controlling a session within a container locally is shipped. The user's instinct is correct.
- **What is actually NOT possible (the real gap):** reaching Orchard — and therefore driving those container sessions — from *another machine over a network*. Evidence: `src/server/index.ts:3` and `:310` — `const HOST = '127.0.0.1'`; the header states "Binds 127.0.0.1 only. Single user, no auth tier — deliberately out of scope." No TLS, no login, no network bind exists. The ticket's own title says it: "Running sessions on another machine is not possible yet." Its security gates (TLS + auth before binding beyond loopback; narrow per-project credential bind; docker socket off) are exactly the work of taking the existing local control plane and making it safely reachable off-box.
- **Already exists? PARTLY.** The container/transport *foundation* (local) exists. The *remote tier* (off-machine, networked, authenticated) does not. Nothing here is a defect; no shipped behaviour is affected.
- **Why the card confused the user:** (1) the question never says "another machine", so "control a session within a container" reads as the thing that already works; (2) the recommendation parks it "behind the earlier container work" — but that earlier work (FEAT-020/021 + the container manager) has ALREADY LANDED, so the sequencing rationale is stale. Per the card's own `prerequisite`, parking stops being "sequencing" once the foundation lands.
- **Correct one-sentence framing:** "Driving a container session on *this* machine already works; FEAT-023 is the separate, unbuilt ability to reach and drive sessions on a *different* machine over the network, which needs TLS + login first — do we want to start that now or leave it parked?"
- **Recommendation to orchestrator (NOT answering the card for the user):** REFRAME the decision card — fix the title/question to name "another machine / over the network" and drop the stale "behind earlier container work" sequencing (its prereq is satisfied: the foundation landed). It is a real, still-open need, not done and not spurious. Low urgency; security-gated.
- No code changed. No git writes. Append-only log entry only.

### 2026-10-29 — finding lane (round 2)
- **Correction to round 1.** The user reports (2026-10-29) they already reach Orchard remotely from their phone by serving the loopback server over Tailscale (`tailscale serve` fronting 127.0.0.1). So remote ACCESS to the UI works today; round 1's implication that nothing off-box can connect is corrected — the server stays bound to loopback, but a Tailscale proxy makes it reachable, and the code already supports this path.
- **Narrowed scope.** FEAT-023's remaining gap is running/hosting agent sessions on a DIFFERENT machine (remote compute controlled from this Orchard), NOT viewing this Orchard remotely (already solved via Tailscale).
- **HOST/Tailscale finding (rg):** `HOST` is hardcoded to `127.0.0.1` (`src/server/index.ts:311`, listened on at `:8257`) with no configurable override; but the server is explicitly Tailscale-aware — `src/server/device-pairing.ts` and FEAT-196 in `index.ts` implement token-based pairing for a trusted remote phone over `tailscale serve`, so remote viewing is a supported, designed path rather than an accident.

### 2026-10-29 — worker (FEAT-023 fixing r1)
- **Decision declared:** Should we build remote agent compute — running sessions on a different computer, controlled from this Orchard — now, or leave it parked? Options: A — Keep it parked; B — Build it now. Recommended: A — Its size and blocking security gates make committing now expensive, and nothing is broken while it waits; viewing Orchard remotely already works via Tailscale. Why it is the user's: direction — building remote agent compute is a large security-gated effort, or cross-machine agents stay unavailable if left parked. Supersedes the earlier answered decision (kept in decision_history). Written to the record with board-tool decide; the Decide card reads the record, not this line.

### 2026-10-29 — worker (FEAT-023 fixing r1)
- **Card reframed:** Fixed the confusing card (user request). Rewrote title/summary/impact/current_need to state the real gap plainly: FEAT-023 is running agent sessions on a DIFFERENT computer, controlled from this Orchard — not driving a container session locally (already works: FEAT-020/021 + container-manager landed) and not viewing this Orchard remotely (already works via Tailscale device pairing, device-pairing.ts / FEAT-196). Removed the stale 'waits on earlier container work' sequencing: that foundation has landed, so parking is now a standing choice, not waiting. Re-declared the Decide card with board-tool decide (corrected question + two options, recommend A=keep parked); the legacy 2026-08-20 'answer' (a confused question, chose:null) was moved to decision_history by decide as history — no user answer was written or altered. It stays the user's card: whether to build remote compute at all is a direction call (decider=direction), not an engineering or sequencing one. No code changed.

### 2026-11-29 — you (answer · via chat · decision 2a9080f1-0549-402f-adad-24d7c5b1cb2d)
- **Question:** Should we build remote agent compute — running sessions on a different computer, controlled from this Orchard — now, or leave it parked?
- **Chose:** A — Keep it parked
- **Note:** 023 park , tailscale works
- **State:** answered — awaiting agent action (not dispatched)
