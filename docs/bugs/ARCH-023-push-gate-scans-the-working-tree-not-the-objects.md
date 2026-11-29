```orchard-ticket
{
  "id": "ARCH-023",
  "type": "architecture",
  "title": "Push gate scans the working tree, not the objects git transmits",
  "summary": "The agent push gate scans the working tree and the staged index and treats that as what the push publishes. But git transmits commit objects and blobs addressed by content, including path names. Three secrets slip past: one living only in a file name, one inside a .png blob bytes, and one committed then deleted but still in history.",
  "impact_if_we_wait": "A granted agent can publish a secret to a remote while the push gate returns a clean PASS, so the gate core promise is unmet. Allowlist curation unblocks benign old hits but closes none of the three holes.",
  "current_need": "r12 (option A) built; one clean-room IV running; blocks push of 433c323",
  "severity": "high",
  "area": "leak-gate / git-grant / push",
  "reported": "2026-10-07",
  "reported_by": "user",
  "owner": "unassigned",
  "work_state": "verified",
  "human_action": "none",
  "updated": "2026-11-29",
  "decision": null,
  "decision_history": [
    {
      "id": "14209afd-4cfc-400d-817f-7e8cfb28930d",
      "asked_on": "2026-10-06",
      "question": "How should the push gate scope its scan of the objects a push transmits, given the host cannot trust its own view of the destination?",
      "mode": "single",
      "options_keys": [
        "A",
        "B",
        "C",
        "C2"
      ],
      "chosen": "A",
      "chosen_on": "2026-10-14",
      "chosen_by": "agent",
      "note": "Decided by the agent (worker (BUG-259 fixing r1)), not by you — recommendation: Makes the push gate stricter, not looser; A is the only destination-independent option.",
      "owned": {
        "by": "worker (BUG-259 fixing r1)",
        "basis": "recommendation",
        "ref": null,
        "why": "Makes the push gate stricter, not looser; A is the only destination-independent option.",
        "on": "2026-10-14",
        "next": "Build A: scan every object reachable from the pushed refs, with the allowlist staged in the same change so pushes are not blocked.",
        "handoff": null,
        "prior": {
          "human_action": "decide",
          "work_state": "blocked",
          "current_need": "Decide how the push gate scopes a scan of the objects git actually transmits, including path names and binary bytes, given the host cannot trust its own computation of what the destination already has."
        }
      },
      "snapshot": {
        "id": "14209afd-4cfc-400d-817f-7e8cfb28930d",
        "mode": "single",
        "question": "How should the push gate scope its scan of the objects a push transmits, given the host cannot trust its own view of the destination?",
        "options": [
          {
            "key": "A",
            "label": "Scan all objects reachable from pushed refs",
            "what_changes": "Scan every commit, tree-entry name and blob reachable from the refs being pushed, plus binary bytes; do not subtract what the destination may already hold.",
            "benefit": "Destination-independent, so env/config cannot make it miss; closes all three breaks.",
            "cost": "Re-scans whole reachable history each push; benign old hits re-block until curated into the allowlist.",
            "why_not_obvious": "Less precise than a destination-aware diff, but precision there is exactly what the agent can subvert."
          },
          {
            "key": "B",
            "label": "Narrow to objects the destination lacks",
            "what_changes": "Compute the outgoing set relative to the remote via dry-run or ls-remote and scan only that.",
            "benefit": "Precise and fast; no re-block of old hits already on the remote.",
            "cost": "Round 2 proved it unsafe: env/config and multiple pushurls make the host resolve a different destination than the real push.",
            "why_not_obvious": "It looks like the right fix and the ticket first approved it, but it regresses push safety versus scanning everything."
          },
          {
            "key": "C",
            "label": "Enforce inside a forced pre-push hook",
            "what_changes": "The pre-push hook receives the real resolved refs and shas; scan those objects there, forcing the hook on.",
            "benefit": "Destination-aware and TOCTOU-free, because the hook receives the resolved destination, not the host.",
            "cost": "Agent bypasses via --no-verify or core.hooksPath; forcing it is the argv parser ARCH-021 rejects.",
            "why_not_obvious": "It is the only destination-truthful option, yet enforcing it recreates the shell/argv parser anti-pattern at a new layer."
          },
          {
            "key": "C2",
            "label": "Do nothing, keep scanning the working tree",
            "what_changes": "Leave the gate scanning working tree and staged index only.",
            "benefit": "No work; fast.",
            "cost": "All three breaks stay reachable: a secret in a path, in a .png, or in removed history still publishes.",
            "why_not_obvious": "The invariant is silently unmet; nothing fails loudly, which is how it has survived."
          }
        ],
        "recommendation": "A",
        "recommendation_reason": "A is the only destination-independent option, so it is the one the agent cannot subvert through env or config; it closes all three breaks and pairs with allowlist curation to unblock benign old hits.",
        "prerequisite": null
      }
    }
  ],
  "success_criteria": [
    "A secret present only in a file name within a pushed commit is blocked.",
    "A secret embedded in a .png blob in a pushed commit is blocked.",
    "A secret committed then deleted but still reachable from a pushed ref is blocked.",
    "Changing git env, repointing a remote, or adding a pushurl never turns a blocked push into a pass.",
    "A clean push to a repo of benign old hits is allowed once allowlisted, while reasonless entries and identity tokens stay refused."
  ],
  "code_refs": [
    {
      "path": "scripts/leak-gate.mjs",
      "note": "REPO/--changed/--staged scopes scan working-tree + index, never the pushed objects; needs a --push-objects scope over git rev-list --objects."
    },
    {
      "path": "src/server/runtime/claude-runtime.ts",
      "note": "runLeakGateForRepo push path keeps the conservative full-tree working-tree scan; it does not scan history objects, tree-entry names or binary bytes."
    },
    {
      "path": "scripts/lib/git-grant.mjs",
      "note": "selects commit vs push gate scope; the push branch is where a --push-objects scan would wire in."
    }
  ],
  "related": [
    {
      "id": "FEAT-169",
      "relation": "see_also"
    },
    {
      "id": "ARCH-021",
      "relation": "see_also"
    }
  ],
  "recurrence_evidence": [
    "FEAT-169"
  ],
  "verification": [
    {
      "provider": "anthropic",
      "model": "claude-opus-4-8",
      "run_id": "28747194-7da6-4378-be49-4d0a0d05ca15",
      "verdict": "broken",
      "verdict_on": "2026-10-15",
      "recorded_at": "2026-10-15T11:30:52.850Z",
      "author": "verify lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "b6eb3f30c162da58e8de0eea2a008877869e612ef1535d99d51aa379de1a2948",
      "verify_mode": "mixed-state",
      "note": "Over-refusal only: clean multi-ref push whose tips carry different .leakgate-allow versions aborts (exit 2). No leak or bypass found."
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a13f58-9caf-7152-917c-f7946adddcb5",
      "verdict": "broken",
      "verdict_on": "2026-10-15",
      "recorded_at": "2026-10-15T11:37:56.685Z",
      "author": "verify lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "1bb9259132a02070f3fd5a3683abbaf6175e5f03001af24165d0740ce9185629",
      "verify_mode": "mixed-state",
      "note": "Leak: an identity line whose timestamp fails IDENT_RE (e.g. -1) is skipped; personal email publishes."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-4-8",
      "run_id": "8476464b-f83d-41dc-90c6-249d6b60e0fa",
      "verdict": "broken",
      "verdict_on": "2026-10-15",
      "recorded_at": "2026-10-15T11:47:45.728Z",
      "author": "verify lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "a8b4ece3061070399421f4393a7ea0801af538e29762b0b4f90fc3bbe4836843",
      "verify_mode": "mixed-state",
      "note": "Narrow identity re-check: -1 fixed; mergetag-embedded tagger and personal-email-in-name with noreply email still publish."
    },
    {
      "provider": "anthropic",
      "model": "claude-opus-4-8",
      "run_id": "da8368d5-a148-4b48-8ec2-3e1c80476f53",
      "verdict": "broken",
      "verdict_on": "2026-10-15",
      "recorded_at": "2026-10-15T12:03:20.589Z",
      "author": "verify lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "4091b51c6555c3e4a74bbf81ebc27a838c6b08abdbe56ea84a6d28b7212374ae",
      "verify_mode": "mixed-state",
      "note": "Raw-object scan holds except: the noreply-handle exception strips a credential-shaped handle (AWS key id) unscanned."
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a1f45f-6aa6-7b60-b889-b47b45c5b915",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T15:16:17.983Z",
      "author": "worker (BUG-272/ARCH-023 fixing r5)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "cdf35c82b6fdacdfd8eee8ff3fd236451760b5850118eaff643fef288ee8937b",
      "verify_mode": "mixed-state",
      "note": "Noreply exception regex is case-sensitive: an uppercase noreply domain identity is falsely refused (over-block, not a leak)."
    },
    {
      "provider": "openai",
      "model": null,
      "run_id": "01a1f466-b787-7e62-b5fc-012fa580f86d",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T15:24:52.795Z",
      "author": "worker (BUG-272/ARCH-023 fixing r6)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "34073bcb4414fb2b2855fbd44cc42464ee1961bea549182e8c72239d04de5616",
      "verify_mode": "mixed-state",
      "note": "r6 noreply fixes held; new over-block: a clean annotated tag targeting a blob aborts (allowlistBlobAt ls-tree on a non-tree tip). Two-break STOP."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "f8a6960f-3e12-40b9-a787-e88f387d233d",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T15:58:27.603Z",
      "author": "worker (ARCH-023/BUG-272 fixing r7)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "ccd007b610a925beab25bce5d11132d2d9439b7cb33323b46468d1d86cb24b7a",
      "verify_mode": "mixed-state",
      "note": "r7 clean-push redesign held (tags to commit/tree/blob/tag, deletes, mixed case). New: fail-open - a blob at two paths is judged under its first path only, so a waiver for one path waives the other. Also: invalid-allowlist ABORT lacks the AGENT block."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "daf918b6-49bc-44f5-b56e-1cb3900027dd",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T16:04:12.638Z",
      "author": "worker (ARCH-023/BUG-272 fixing r7)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "f055304b8b9f15aaa242741ee9f3c53b44e4a5965e7ba25b27afe6bb0446f436",
      "verify_mode": "mixed-state",
      "note": "r7b shared-blob fix held. THIRD break of clean-push: path-name waivers judged by tree-entry BASENAME, so a dir name under an in:docs/** waiver is refused; same flaw is fail-open (root-scoped in: waives same basename elsewhere). STOP."
    },
    {
      "provider": "anthropic",
      "model": "opus",
      "run_id": "5b292939-552e-491e-9c05-ba14bef3c416",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T23:05:03.795Z",
      "author": "adjudicator (r8)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "e5826044f42198f45cfa1da1082bc24eeec0a11a135dde8c2ca9f64dc4a646e0",
      "verify_mode": "mixed-state",
      "note": "r8 full-path waiver keys held (dir/nested/unicode/same-basename/gitlink/symlink/tag-tree); crafted tree entry names docs/evil and .. fail open. Fixed r8b: fsck-invalid entry names refused, never waived."
    },
    {
      "provider": "anthropic",
      "model": "opus",
      "run_id": "f3951c84-1ce0-40ac-9770-dce5d8f06624",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T23:11:32.806Z",
      "author": "adjudicator (r8)",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "6e39936ac2c1cc29a0f472dd9f0971eae18721d29bcb77032b58280d7a1c1470",
      "verify_mode": "mixed-state",
      "note": "r8b malformed-name refusal held; crafted non-canonical dir mode 40755 aliased a tree at src/ unwalked (fail-open). r8c: non-canonical modes join the fsck-invalid refusal class."
    },
    {
      "provider": "anthropic",
      "model": "opus",
      "run_id": "3edf5437-cd67-44ad-8531-3f199c851370",
      "verdict": "broken",
      "verdict_on": "2026-11-19",
      "recorded_at": "2026-11-19T23:43:24.629Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "aafb0ccb827ea357765bd4a8f35f7b523cbbaf0a88024e17d582cb33b8592276",
      "verify_mode": "mixed-state",
      "note": "final IV under careless-agent threat model, in scope: enumeratePushRange walk() skips already-published subtrees, so a waived docs/sub renamed or copied to an unwaived path pushes its names unjudged (PASS). Ordinary git, no crafted objects."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "852f687e-8fa3-4fb2-a755-28d63676929d",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T03:10:15.323Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "candidate": "e383d833bd854bdebcd70761f46f2a254a863b405f51f06a7cceb565182240f5",
      "verify_mode": "mixed-state",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r9 rename/copy fix HOLDS (fixer 15/0). New REACHABLE path: stale origin tracking refs subtracted after remote set-url to a fresh remote, so prior history lands unjudged. Two-break on the publish-coverage property: design review. Cross-provider owed."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "bfbbbaa6-0d31-46c7-8bae-b7e2dbdaf9fa",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T10:02:59.952Z",
      "author": "drain-r3-lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r10 IV mx1o2plh-cf549f11: BROKEN only on the run instruction (suite run bare, not under confined-run: exit 2, 0 checks); verifier: no gate flaw shown, suite 19/0 confined, shallow-dest attack survived. Most attacks untested. Cross-provider owed."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "97adc2f6-51c3-4f89-8eb6-4d3cebbc57e5",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T10:12:58.375Z",
      "author": "drain-r4-lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r10 IV re-run mx1ofyqg-3ae1b2b5 (confined run, 19/0). No unjudged object. BROKEN on 2 reachable non-leak findings: unfetched-remote over-scan false refusal; preflight ignores pushRemote."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "46c842cf-a7ff-4771-ae31-efada324d57b",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T10:41:31.566Z",
      "author": "drain-r5-lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r11 IV mx1phrez-0bee0d7b (confined, fixer 17/0). No unjudged object; the hook refuses in every case. BROKEN on 4 reachable preflight/hint findings: URL branch remote, push.default=matching, misleading hint in a single-branch clone, current/simple destination name."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "0d8e4c55-bc8f-4e57-bcf7-43a17bc5cef8",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T10:59:37.702Z",
      "author": "drain-r6-lane",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "r12 IV mx1q2kp3-d67c1f17 (confined, 19/0). No unjudged object. BROKEN: preflight vs real push on non-fast-forward (3rd agreement break, fallback C); URL echo in range/git stderr; FETCH FIRST names a remote whose url != pushurl."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "ec0dc8a1-fe3b-41b2-b0c1-75000f6c3984",
      "verdict": "broken",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T11:12:22.231Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "IV mx1qi39e (fallback-C charter, a1b5256): fixer 25/0. BROKEN on P: url 'b' equal to another remote NAME 'b', ls-remote listed the named remote, history reached ./b unscanned. Tagged UNREACHABLE; fixed anyway."
    },
    {
      "provider": "anthropic",
      "model": null,
      "run_id": "85af2753-82a8-44df-9ca2-3102218eac89",
      "verdict": "holds",
      "verdict_on": "2026-11-29",
      "recorded_at": "2026-11-29T11:15:20.685Z",
      "author": "dispatch anthropic",
      "recorded_by": "board-tool",
      "harness": "scripts/independent-verify.mjs",
      "same_provider": true,
      "fallback_reason": "same-provider-requested",
      "note": "IV mx1qq70m (fallback-C charter: P + H1-H4, 88e87e9..04192e6): fixer 26/0, r10 19/0, push-range 77/0; replace-refs attack held. Untested: concurrent pushes, mirror/all/tags forms, network URLs. Cross-provider owed."
    }
  ],
  "verification_class": "arch",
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

# ARCH-023 — Push gate scans the working tree, not the objects git transmits

## Violated invariant

No secret reaches a remote through an agent push unscanned.

## The design that produces this class

The agent push gate scans the working tree and the staged index — the files on
disk right now — and treats that as a proxy for "what the push will publish." But
git does not transmit the working tree. It transmits commit objects and blobs,
addressed by content, and the tree entries that carry every path name. The
working tree is neither a subset nor a superset of that transmitted set, so a
scan of it can return a clean PASS while the push carries a secret the scan never
looked at. FEAT-169 corrected the COMMIT scope (scan the outgoing delta, not the
whole tree) and that part holds; it did not change the shape of the PUSH scan,
which is where this class lives.

## The three breaks (each a different way to publish a secret the working-tree scan never sees)

- **(a) A secret in a file NAME or path is never scanned.** The matcher reads
  blob bytes; a file whose secret lives only in its name has empty or benign
  bytes, and the tree entry that carries the name is never examined. Reproduced
  in FEAT-169 round 2 (a file named with a token has an empty blob).
- **(b) Secret bytes inside a .png (or any binary) blob are skipped.** The binary
  matcher only recognises KEY / PEM / assignment shapes, so a secret embedded in
  image bytes passes. Confirmed by the clean-room verifier (run
  01a1137f-1257-76b3-b091-9041aa52ace9) to reproduce under a full-tree scan.
- **(c) The scan covers the tree and index but NOT the git objects being pushed.**
  A secret that was committed and then removed from the working tree is gone from
  disk but still lives in the history the push transmits, so it gets published
  while the working-tree scan sees nothing.

All three pre-date FEAT-169 and each reproduces the same way under a full-tree
scan; they are not regressions of the `--changed` commit scope, which the
verifier confirmed picks the correct outgoing file set and falls back to a full
scan on every command it cannot classify.

## Design direction

Scan what git actually transmits — the outgoing commit objects and blobs,
*including the path names in tree entries*, and the raw bytes of binary blobs —
rather than the working tree. This closes (a) by scanning tree-entry names, (c)
by scanning history objects rather than disk, and (b) by byte-scanning binary
blobs.

## Known constraint (FEAT-169 round 2, run 01a11377-fee6-7a82-9ebc-4d6c3267b37a)

The appealing refinement — scan only the objects the destination does NOT already
have — requires the host to compute the destination's existing commit set, and
that computation can be subverted by the agent, which controls its own process.
`GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_*`, `GIT_DIR`, a writable repo config,
`insteadOf`, multiple `remote.<r>.pushurl` destinations, and repointed
remote-tracking refs all let identical argv resolve to a different destination
for the agent's real push than for the host's recomputation, so the host's view
of "already has" is not trustworthy. A dry-run to learn the destination is worse:
it executes the repo's pre-push hook (an LFS hook would upload payloads during
planning). So any narrowing that depends on the destination set is destination-
blind in a way the agent can exploit to turn a wrong PASS into a published secret.

## Decision — how should the push gate scope its scan of the transmitted objects?

- **A — scan all objects reachable from the pushed refs.** Scan every commit,
  tree-entry name and blob (plus binary bytes) reachable from the refs being
  pushed, without subtracting what the destination may hold.
  Destination-independent, so env/config cannot make it miss, and it closes all
  three breaks; it re-scans the whole reachable history each push and re-blocks
  benign old hits until they are curated into `.leakgate-allow`.
- **B — narrow to the objects the destination lacks.** Compute the outgoing set
  relative to the remote (dry-run / `ls-remote`) and scan only that. Precise and
  fast, but round 2 proved it unsafe: env/config and multiple pushurls make the
  host resolve a different destination than the real push, and a dry-run runs the
  pre-push hook.
- **C — enforce inside a forced in-process pre-push hook.** Git hands a pre-push
  hook the real resolved refs and shas, so it is destination-aware and
  TOCTOU-free; but the agent bypasses it with `--no-verify` / `core.hooksPath`,
  and forcing the hook on recreates the shell/argv text-parser anti-pattern
  ARCH-021 rejects, at a new layer.
- **C2 — do nothing / keep scanning the working tree.** No work, but all three
  breaks stay reachable and the invariant is silently unmet — which is how it has
  survived this long.

Recommended: A. It is the only destination-independent option, so it is the one
the agent cannot subvert through env or config; it closes all three breaks and
pairs with allowlist curation (identity tokens staying non-waivable) to unblock
the benign old hits that motivated FEAT-169.

## Migration path

1. Add a `--push-objects` scope to the leak gate that enumerates objects
   reachable from the local push tips (`git rev-list --objects <tips>`), scans
   each blob's bytes (binary included via the byte matcher), scans each
   tree-entry path name, and scans each commit/tag message and identity. Landable
   and testable against a scratch repo on its own.
2. Wire the agent push path (`runLeakGateForRepo` / git-grant) to run
   `--push-objects` for a push, keeping the conservative all-reachable set; the
   commit path keeps FEAT-169's `--changed` scope unchanged.
3. Ship an allowlist-curation helper that emits a reviewable draft
   `.leakgate-allow` from a repo's current benign hits for the user to approve, so
   the full-reachable scan does not strand real projects on old hits.

Throughout, the dashboard commit gate and this repo's own `npm run gate`
full-tree scan stay exactly as they are; rollback is reverting the new scope,
which leaves today's working-tree push scan in place.

## Proof bar — what would have to be true to call the new design right

- A secret present ONLY in a file name within a pushed commit is BLOCKED (break a).
- A secret embedded in a .png blob in a pushed commit is BLOCKED (break b).
- A secret committed and then deleted from the working tree, still reachable from
  a pushed ref, is BLOCKED (break c) — a working-tree scan passes this case, so a
  test that could only pass post-redesign.
- Changing `GIT_CONFIG_*` / repointing a remote / adding a second pushurl does not
  turn any of the above into a PASS (destination-independence).
- A clean push to a repo full of benign old hits is ALLOWED once they are in
  `.leakgate-allow`, and the allowlist still refuses a reasonless entry and never
  waives identity tokens (FEAT-156).

Falsifier: if a realistic repo's all-reachable scan is so slow or so noisy that
the user turns the gate off, option A is the wrong call and B/C's precision was
worth its risk.

## Decision record (filled in once an option above is chosen)

- **Chosen option:** —
- **Explicitly rejected:** —

## Activity log (APPEND-ONLY — never edit or delete a prior entry)

### 2026-10-06 — user
- **Filed:** through the board tool; the record was validated before it was written.

### 2026-10-06 — redesign filing (FEAT-169 handoff)
- **Decision declared:** How should the push gate scope its scan of the objects a push transmits, given the host cannot trust its own view of the destination? Options: A — Scan all objects reachable from pushed refs; B — Narrow to objects the destination lacks; C — Enforce inside a forced pre-push hook; C2 — Do nothing, keep scanning the working tree. Recommended: A — A is the only destination-independent option, so it is the one the agent cannot subvert through env or config; it closes all three breaks and pairs with allowlist curation to unblock benign old hits. Written to the record with board-tool decide; the Decide card reads the record, not this line.

### 2026-10-14 — worker (BUG-259 fixing r1)
- **Decided by agent (own):** Decided by the agent, not by you. Basis: recommendation. Chose: A. Why: Makes the push gate stricter, not looser; A is the only destination-independent option. Next: Build A: scan every object reachable from the pushed refs, with the allowlist staged in the same change so pushes are not blocked. You can reopen this decision from the ticket view.

### 2026-10-15 — worker (plan+review, dispatched from FEAT-190 r11) — NEW EVIDENCE: option A is unworkable for Orchard; decision needs reopening
- **This is the home of the FEAT-190 r11 IV finding.** FEAT-190's clean-room IV (runs cf10f5cb / 40ea8f5b / 8d65234c) re-surfaced break (c): on a push the gate scans the WORKING TREE + staged index (`runLeakGateForRepoAsync` → `leak-gate.mjs --summary` + `--staged`), never the pushed commits, so a leak only in history / on a non-checked-out branch / in a commit message / in author-committer identity publishes unscanned. This is ARCH-023, not a new bug, and it PREDATES FEAT-190: at committed HEAD (`ed92aff`, the batch that landed this ticket's filing) the push path already used the working-tree scan; `leak-gate.mjs:136` documents it ("PUSH keeps the full-tree scan"). FEAT-190's uncommitted work is grant policy/UI, orthogonal to gate scope. Recorded likewise on FEAT-190.
- **Measured on the real repo (not a fixture) — option A (chosen) is UNWORKABLE for Orchard itself:** reachable history = 66 commits / 4535 objects; it carries 210 `/home/...` occurrences in old diffs AND the owner's real private email as the author/committer IDENTITY of 2 already-published commits. Identity tokens are NON-WAIVABLE (FEAT-156) — cannot go in `.leakgate-allow`. So "scan every object reachable from the pushed refs" would hit those 2 commits and REFUSE every Orchard push forever, with no allowlist escape. The ticket's own falsifier ("if a realistic repo's all-reachable scan is so noisy the user turns the gate off, A is the wrong call") FIRES here. By contrast the current 7-commit outgoing range (origin/main..HEAD) is clean (noreply identity, no leak in diffs/messages), so an outgoing-only scan passes.
- **But the obvious outgoing scope (`--not --remotes`) is exactly the forgeable option B this ticket rejected:** remote-tracking refs are agent-writable local refs → false-empty range → leak slips. So neither the recorded A nor a naive B is shippable.
- **Independent plan review (fresh-context Anthropic, skeptic) verdict: REVISE.** A viable "outgoing set against a NON-FORGEABLE host-computed baseline" exists but needs real infrastructure, each a blocker: (1) the grant binding stores a lossy normalized `networkKey`, NOT a fetchable URL — needs a new raw-URL field recorded at grant time + migration/re-grant; (2) make-or-break: a host `ls-remote` is config-forgeable via the repo's own `.git/config` (`insteadOf`/`sshCommand`/`http.proxy`/`credential.helper`/`url.*`) even with a scrubbed ENV — it must run OUTSIDE the repo with `GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null` + protocol allowlist, consulting zero agent-controlled config, else B's hole reopens; (3) baseline must target the SPECIFIC authorized push destination (grants can bind >1), not "the" remote; (4) scope must be an all-refs superset (never let argv narrow — ARCH-021) plus a gate↔push ref-repoint TOCTOU binding the existing BUG-249 fingerprint does NOT cover (it checks index+worktree, not the commit graph/ref targets); the pushed-object-reachable-from-no-ref dangling-object case stays an accepted residual only A/C see. (5) baseline-uncomputable → fail-closed REFUSE ("refuse-only-new" is incoherent without a baseline); surfaces a credential/offline caveat for private remotes (host needs creds to `ls-remote`, else pushes get brittle). `ls-remote` (unlike a push dry-run) runs NO repo pre-push hook, so the LFS objection to B does not apply to a plain ls-remote.
- **RECOMMENDATION — reopen this decision.** The recorded choice A should be revisited with the new self-block evidence. Candidate replacement: "scan the OUTGOING set (identity + message + diff/bytes) against a host-computed, config-neutralized, per-destination baseline; fail-closed refuse when the baseline can't be computed" — strictly better than A for real repos, but it reverses a recorded decision AND adds grant-binding infrastructure + a credential story, so it is a user/orchestrator-owned decision, not a round-1 build. A reviewer-proposed hybrid (scan-all per A, but apply the non-waivable identity rule only to the OUTGOING delta) was examined and does NOT escape blocker #2: its downgrade step still needs a non-forgeable "already-published" proof, so a forged-larger baseline could still hide a new identity leak.
- **NOT fixed this round.** No code changed for this ticket. Every path is disqualified for an immediate build: A self-blocks Orchard, naive B is forgeable, the viable path reverses a settled decision and needs new infrastructure. Held for the reopened decision.

### 2026-10-15 — verify lane
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run 28747194-7da6-4378-be49-4d0a0d05ca15 — VERDICT: BROKEN — mixed-state candidate b6eb3f30c162 — Over-refusal only: clean multi-ref push whose tips carry different .leakgate-allow versions aborts (exit 2). No leak or bypass found.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-15 — worker (ARCH-023 fixing r1)
- **Note:** BUILT (option C, forced pre-push hook; A was measured unworkable: it refuses every Orchard push on non-waivable already-published history hits). leak-gate.mjs --push-range reads pre-push stdin and scans <advertised remote tip>..<local tip> per ref (full history for a new ref; tags included): every blob incl. binary/image bytes, tree-entry path names, commit/tag messages and identities; blobs deduped by rev-list, per-line match memoized; allowlist read from the pushed tip; replace refs/grafts ignored. Chokepoint: .githooks/pre-push (installed to .git/hooks via scripts/install-hooks.mjs, npm prepare); checkPrePushHook makes the dashboard push (git.ts), the release push (release.mjs) and the agent push gate (runLeakGateForRepo[Async]) REFUSE without it; agent --no-verify / core.hooksPath / send-pack / http-push refused (git-grant.mjs); npm run gate fails in Orchard's checkout if the hook is missing. Suite: scripts/verify-arch-023-push-range.mjs 46/46 confined (must-FAIL baselines for add-then-remove, path name, png, message, identity, no-hook new branch/tag, HEAD release.mjs). Real history: 7-commit range 2.2s PASS; full 67-commit history 6.8s (working-tree scan 7.8s) FAILS on 17 old published hits (home path/username/emails in docs/bugs and 2 commit messages) -> any NEW-BRANCH push of Orchard is refused until the user decides. Regressions: FEAT-164 release + FEAT-190 fixtures now install the hook (164 release 116/0); remaining failures (190-matrix 57, r10 3, FEAT-156 1, BUG-231 1, FEAT-106 1, FEAT-049 5) are identical on a HEAD export. IV: openai run 01a13f4b INVALID (provider content filter) after finding a refs/replace bypass -> fixed (P1e/P1f). Opus run 28747194 BROKEN: over-refusal only - a clean multi-ref push whose tips carry different .leakgate-allow versions aborts. HANDOFF: judge each ref with its own tip's allowlist instead of aborting, then re-verify; decide the new-branch full-history policy for Orchard.

### 2026-10-15 — verify lane
- **Verification recorded:** dispatch openai run 01a13f58-9caf-7152-917c-f7946adddcb5 — VERDICT: BROKEN — mixed-state candidate 1bb9259132a0 — Leak: an identity line whose timestamp fails IDENT_RE (e.g. -1) is skipped; personal email publishes.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-15 — worker (ARCH-023 fixing r2)
- **Note:** r2 (coordinator-authorized): scan scope = pushed tip --not refs/remotes/<remote>/* (+ advertised tip); the hook passes $1 as --push-remote; a first push with no tracking refs scans full history. Each ref is judged by the .leakgate-allow at its own tip (refs grouped by allowlist blob, one child scan per group, worst exit wins); an unreadable/non-regular allowlist fails closed. Hook marker v2 (installer upgrades v1; check refuses v1). Replacement-object fix kept. Suite 52/52 confined (new: P3c published base passes, P3d one new secret refused, P3e first push full scan, P6c IV-28747194 multi-ref passes, P6d per-ref waiver, P6e fail-closed). Real repo: new-branch push of HEAD with origin subtracted = 0 commits, 0.2s PASS; first-push full history 7.0s. FEAT-164 release 116/0; npm run gate PASS. Accepted residual: a forged remote-tracking ref narrows the range. Final IV openai run 01a13f58 BROKEN: leak-gate.mjs IDENT_RE requires a well-formed "<digits> +hhmm" timestamp, so an author line with timestamp -1 is silently skipped and its personal email publishes. HANDOFF (fix rounds exhausted): match identity on /^(author|committer|tagger) (.*?) ?<([^>]*)>/ ignoring the timestamp, treat any author/committer/tagger header that still fails to parse as a hit (fail closed), add a negative-timestamp case to the suite, re-verify.

### 2026-10-15 — verify lane
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run 8476464b-f83d-41dc-90c6-249d6b60e0fa — VERDICT: BROKEN — mixed-state candidate a8b4ece30610 — Narrow identity re-check: -1 fixed; mergetag-embedded tagger and personal-email-in-name with noreply email still publish.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-15 — worker (ARCH-023 fixing r3)
- **Note:** r3 (coordinator-authorized, identity parsing): author/committer/tagger header lines are selected by KEYWORD; name+email extracted from the <...> part whatever the timestamp; any line not fully parsing as `name <email> <epoch> <+|-hhmm>` is a hit naming the COMMIT/TAG (fail closed). Suite 61/61 confined: new P5b must-FAIL/pass cases for timestamp -1 (personal email), missing timestamp, garbage timezone, a tagger line, plus a normal-line control. npm run gate PASS; real history has 0 unparseable identity lines. Narrow re-check: openai INVALID (provider content filter); Claude Opus run 8476464b BROKEN with two NEW findings (the -1 case holds): (1) a `mergetag` header embeds a tag whose space-prefixed `tagger` line is not matched (keyword must be at column 0), so its email publishes; (2) a personal email placed in the NAME field next to a noreply email passes, because scanIdentity (leak-tokens.mjs) returns [] for a noreply address without scanning the name - pre-existing, also affects the commit-time --identity check. HANDOFF (round spent): scan every header line that is not tree/parent/encoding/gpgsig-continuation with scanLine (covers mergetag and future headers), strip the continuation space before identity matching, and make scanIdentity scan the name even when the email is noreply; add both cases to the suite; re-verify.

### 2026-10-15 — verify lane
- **Verification recorded:** dispatch anthropic/claude-opus-4-8 run da8368d5-a148-4b48-8ec2-3e1c80476f53 — VERDICT: BROKEN — mixed-state candidate 4091b51c6555 — Raw-object scan holds except: the noreply-handle exception strips a credential-shaped handle (AWS key id) unscanned.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-10-15 — worker (ARCH-023 fixing r4)
- **Note:** r4 REDESIGN (coordinator ruling after three identity breaks): the identity field parser is DELETED. Every pushed commit and tag object's full raw text (all headers incl. mergetag/gpgsig/encoding/extra headers, plus the message) is scanned line by line with the blob detector (scanLine). Single exception: the exact `<id+handle@users.noreply.github.com>` token, plus a name directly before it equal to that token's handle (needed: the owner's every commit has name = handle, which the detector flags; without it every real push is refused). Deviation noted: the detector's existing email allowances (noreply@anthropic.com in Co-Authored-By trailers, RFC-2606 reserved fixture domains) are kept, since they are the same detector the blobs use and a literal "only noreply" rule would refuse every attributed commit. Suite 68/68 confined: must-FAIL/pass for mergetag-embedded tagger email, personal email in the name next to noreply, timestamp -1 / missing / garbage tz with a personal email, an unknown extra header, a -1 tagger, plus noreply controls. Real repo: unpublished range (origin/main..HEAD, 0 commits) PASS 0.2s; HEAD~7..HEAD 7 commits PASS 2.2s; first-push full history 7.0s, refused on 17 old published hits. npm run gate PASS. Final narrow Opus run da8368d5 BROKEN: the noreply exception's handle class [A-Za-z0-9-]+ also matches credential shapes, so `author AKIA…(16) <1+AKIA…@users.noreply.github.com>` strips an AWS key id and publishes it. CLOSED per coordinator (done whatever the result). RESIDUALS (unfixed): (1) noreply-handle exception can hide a credential-shaped handle; fix = scan the stripped name/handle with the credential shapes (scanSecrets) and only waive the PROJECT/identity token kinds; (2) a forged refs/remotes/<remote>/* ref narrows the scanned range (accepted by coordinator); (3) GIT_CONFIG_* env set in the agent's own process can redirect core.hooksPath unseen by the shim; (4) the user's own push from a repo whose hook was deleted runs unscanned (gate + entry points warn/refuse); (5) the commit-time --identity check (scanIdentity) still waives the name when the email is noreply. Symptom of a deeper design flaw? yes - ARCH-023 itself: identity scanning was a field parser; replaced by raw-object content scanning.

### 2026-11-19 — worker (BUG-272/ARCH-023 fixing r5)
- **fix + intent:** fixing r5 (2026-11-19) — noreply-handle credential leak + intent reconciliation.
  FIX: (1) scripts/leak-gate.mjs push-range raw commit/tag scan: the noreply exception no longer strips the handle unscanned. Each noreply token (plus a preceding name equal to the handle) is removed for the identity scan, then rescanned, and every non-identity hit (credential, email, project, client) is reported; only identity-kind hits stay waived. (2) scripts/lib/leak-tokens.mjs scanIdentity: a noreply email no longer returns [] — non-identity hits in the email and in the committer name are reported. (3) scripts/verify-arch-023-push-range.mjs: new P5c adversarial block (AWS key id as handle with name==handle, under an ordinary name, a hyphenated Slack bot token as handle, AWS key id handle on a committer line).
  MUST-FAIL: suite before the fix 68 passed / 4 failed (exactly the 4 P5c cases); after the fix 72/0, exit 0. Adversarial scanIdentity: name=handle=AWS key id now reports aws access key id twice, and a personal email in the name beside a noreply address now reports personal email; both were [] before. REAL HISTORY controls (this repo): push-range HEAD~7..HEAD PASS (7 commits, 0.9s), HEAD~30..HEAD PASS (30 commits, 2.0s) — the owner's real noreply identity is still waived; scanIdentity on the real HEAD committer = 0 hits.
  ANTI-REGRESSIONS: feat-130 173/0, feat-156 73/0, bug-268 leak-check 19/0, leak-check-client 43/0, secret-value 44/0, bug-272 43/0, bug-272-r3 27/27. Pre-existing (not this change; swapping the snapshot baseline back in shows the same failures): bug-236 FAIL lines, feat-164-identity 56/2. npm run gate exit 0.
  INTENT: the ticket is agent-filed (FEAT-169 handoff). User's verbatim words 2026-10-06T22:36: "...is this somsething to fix? kinda blocking agent from autonomously working"; 22:39: "ok pls plan and implement this change effecttive imediately"; then "do what u reccomend" / "my message applies and will contiue to apply: do what u reccomend pls stop asking unless its something breaking". User's threat model (2026-10-08): "my main point of denying git is because I do not want the models autonomously create commits and pushes unless I decide I want it for a project ... it can push work that actually breaks main branch or commit things that I did not intend." So the success criteria, SC4 included, are agent-authored; the user's model is a careless agent, not an adversarial one.
  DECISION RECONCILIATION (the agent's decision, NOT the user's): the closed card records A as chosen_by agent (worker BUG-259, 2026-10-14); C was then built by coordinator-authorized lanes (r1 log: A measured unworkable — it refuses every Orchard push on non-waivable published identity hits). Shipped design = C, chosen by agents under the user's standing "do what u reccomend". board-tool decide refused (not a hard stop) and own refused (no open decision), so it is recorded here.
  SC4 RESIDUALS: (2) a forged tracking ref under refs/remotes and (3) an exported GIT_CONFIG_* hooksPath each need a deliberate evasion step, which is outside the user's careless-agent threat model; SC4 is agent-added, so they are accepted residuals. No git-shim / agent-git-policy edit (avoids colliding with FEAT-191/FEAT-201).

### 2026-11-19 — worker (BUG-272/ARCH-023 fixing r5)
- **Verification recorded:** dispatch openai run 01a1f45f-6aa6-7b60-b889-b47b45c5b915 — VERDICT: BROKEN — mixed-state candidate cdf35c82b6fd — Noreply exception regex is case-sensitive: an uppercase noreply domain identity is falsely refused (over-block, not a leak).. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — worker (BUG-272/ARCH-023 fixing r6)
- **r6 case-insensitive noreply:** fixing r6 (2026-11-19) — IV run 01a1f45f (openai) BROKEN: the noreply token regex in the push-range raw scan was case-sensitive (pre-existing: the baseline stripNoreply regex was case-sensitive too), so an uppercase noreply domain on the owner's handle was falsely refused (over-block, not a leak; scanIdentity already used /i). Different property from the r5 leak, so this is not a two-break.
  FIX: scripts/leak-gate.mjs NOREPLY_TOKEN_RE /g -> /gi. Suite: new controls (owner handle as noreply name+handle; owner handle under an UPPERCASE domain on author+committer; fixture under an uppercase domain) and a P5c refusal (AWS key id handle under an uppercase domain).
  MUST-FAIL: before the regex change, 75 passed / 1 failed (exactly the uppercase owner-handle control); after, 76/0 exit 0. Real history: push-range HEAD~7..HEAD PASS (7 commits), HEAD~30..HEAD PASS (30 commits). Regressions unchanged from r5 (feat-130 173/0, feat-156 73/0, bug-268 x3 19/43/44, bug-272 43/0, bug-272-r3 27/27; bug-236 and feat-164 pre-existing failures as before). npm run gate exit 0.

### 2026-11-19 — worker (BUG-272/ARCH-023 fixing r6)
- **Verification recorded:** dispatch openai run 01a1f466-b787-7e62-b5fc-012fa580f86d — VERDICT: BROKEN — mixed-state candidate 34073bcb4414 — r6 noreply fixes held; new over-block: a clean annotated tag targeting a blob aborts (allowlistBlobAt ls-tree on a non-tree tip). Two-break STOP.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — worker (BUG-272/ARCH-023 fixing r6)
- **two-break stop:** TWO-BREAK STOP (2026-11-19, fixing r6). IV runs on this lane's candidates:
  - 01a1f45f (openai, VALID) BROKEN: case-sensitive noreply regex falsely refused an uppercase-domain owner identity — fixed in r6 (/gi), must-FAIL 75/1 -> 76/0.
  - (r6 first re-run, openai) contract INVALID — the verifier changed the fixer command; its finding (allowlist does not waive commit-message hits) is the documented r4 design boundary (the allowlist is path-scoped, as for the commit-msg hook), not a break of this round. Not recorded as a verdict.
  - 01a1f466-b787 (openai, VALID) BROKEN: the r6 noreply fixes held; NEW over-block — a clean annotated tag whose target is a BLOB aborts the push, because allowlistBlobAt runs git ls-tree on the pushed tip unconditionally (fail-closed, so not a leak).
  The property "a clean push is allowed" has now broken twice by different paths (uppercase noreply domain; blob-targeting tag) -> STOP per charter; the blob-tag over-block is NOT fixed in this lane. The leak side (no secret publishes) held in both runs. Next step for the orchestrator: a fresh round to make allowlistBlobAt (and any other tip-is-a-tree assumption) peel/skip non-commit tag targets, then re-verify.

### 2026-11-19 — worker (ARCH-023/BUG-272 fixing r7, plan+review)
- **two-break design review r7:** §N TWO-BREAK DESIGN REVIEW (r7, non-author reviewer+builder). Property: "a clean push is never refused" broke twice by different doors: an uppercase noreply domain (r6, a second case-sensitive copy of the noreply shape) and an annotated tag pointing at a blob (allowlistBlobAt ran ls-tree on the raw tip). Leak side held both times.
    CHOICE: REDESIGN. (1) The tip->waivers step is ONE chokepoint total over git's four object types: allowlistBlobAt peels <tip>^{}; commit/tree -> allowlist read from <tip>^{tree}; blob -> no waivers (it has no tree); a non-regular .leakgate-allow waives nothing (note) instead of aborting - waiving nothing can only refuse more, so the abort bought no safety (P6e updated; P6e2 proves a symlinked waiver still waives nothing). (2) The noreply exception is one rule read from one declaration (leak-tokens.mjs NOREPLY_ADDRESS_SOURCE, case-insensitive, shared with scanIdentity): an identity-kind hit is waived only if its text lies inside the handle of a noreply address on the same line; no name-adjacency parsing. Also stops refusing a name that merely CONTAINS the handle, which the commit gate already accepts.
    WHY NOT: RESCOPE loses - tags to blobs/trees and mixed-case domains are valid git the user can produce, and the identity over-block is NON-waivable, so no allowlist escape exists. KEEP PATCHING loses - r5/r6 were exactly that (each object-type/spelling special-cased); a bounded budget would still wait for the next type to be found.
    DEMO: scripts/verify-arch-023-bug-272-r7.mjs 45/45 confined (lightweight+annotated tags to commit/tree/blob/tag clean->pass; same shapes with a secret->refused; tree tag judged by its own allowlist; blob tag has no waivers; delete-only, delete+clean, delete+secret, deleting/force-moving a remote blob tag; mixed-case noreply, handle-containing name pass; handle with non-noreply / someone else's noreply / home path beside own noreply / no address -> refused). Must-FAIL vs the pre-r7 snapshot gate: 35/10 (A3b blob tag ABORT exit 2). verify-arch-023-push-range 77/0. Real history push-range HEAD~7 and HEAD~30 PASS (1.0s/1.9s).

### 2026-11-19 — worker (ARCH-023/BUG-272 fixing r7)
- **Verification recorded:** dispatch anthropic run f8a6960f-3e12-40b9-a787-e88f387d233d — VERDICT: BROKEN — mixed-state candidate ccd007b610a9 — r7 clean-push redesign held (tags to commit/tree/blob/tag, deletes, mixed case). New: fail-open - a blob at two paths is judged under its first path only, so a waiver for one path waives the other. Also: invalid-allowlist ABORT lacks the AGENT block.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — worker (ARCH-023/BUG-272 fixing r7)
- **Verification recorded:** dispatch anthropic run daf918b6-49bc-44f5-b56e-1cb3900027dd — VERDICT: BROKEN — mixed-state candidate f055304b8b9f — r7b shared-blob fix held. THIRD break of clean-push: path-name waivers judged by tree-entry BASENAME, so a dir name under an in:docs/** waiver is refused; same flaw is fail-open (root-scoped in: waives same basename elsewhere). STOP.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — worker (ARCH-023/BUG-272 fixing r7, plan+review)
- **third-break stop:** THIRD-BREAK STOP (r7). IV run f8a6960f (anthropic; openai aborted) BROKEN: the r7 clean-push redesign held, but found a pre-existing fail-open (a blob at two paths was judged under its first path only, so one path's waiver waived the other) + invalid-allowlist ABORT lacked the AGENT block. Both fixed (r7b): enumeratePushRange walks every pushed tree and judges each blob at EVERY path it occupies; suite A3e-g + B6b, 49/0; push-range 77/0; real history HEAD~30 PASS 1.8s. Re-verify IV run daf918b6 (anthropic; openai quota-limited, so author and verifier share a provider) BROKEN: the shared-blob fix held, but "a clean push is never refused" broke a THIRD time by a new door: path-NAME hits are checked against .leakgate-allow by the tree-entry BASENAME, not the full path. So a dir name holding a waivable project token under an in:docs/** waiver is refused. The same flaw is fail-open: a root-scoped in: waiver also waives the same basename in another directory. NOT fixed, per charter. Likely shape of the fix (for the adjudicator, not built): the path-name scan should iterate the full paths the tree walk now produces (blobPaths + tree prefixes) instead of bare entry names, so waivers see real paths. Two doors are now in the waiver-scoping layer (first-path blob, basename name); adjudicate whether waiver evaluation itself needs one (path, object) chokepoint.

### 2026-11-19 — adjudicator (r8)
- **Verification recorded:** dispatch anthropic/opus run 5b292939-552e-491e-9c05-ba14bef3c416 — VERDICT: BROKEN — mixed-state candidate e5826044f421 — r8 full-path waiver keys held (dir/nested/unicode/same-basename/gitlink/symlink/tag-tree); crafted tree entry names docs/evil and .. fail open. Fixed r8b: fsck-invalid entry names refused, never waived.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — adjudicator (r8)
- **Verification recorded:** dispatch anthropic/opus run f3951c84-1ce0-40ac-9770-dce5d8f06624 — VERDICT: BROKEN — mixed-state candidate 6e39936ac2c1 — r8b malformed-name refusal held; crafted non-canonical dir mode 40755 aliased a tree at src/ unwalked (fail-open). r8c: non-canonical modes join the fsck-invalid refusal class.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-19 — adjudicator (r8, §N)
- **§N adjudication r8:** §N ADJUDICATION after the third break (non-author). User intent (session 516451c9, 2026-10-06): "is this somsething to fix? kinda blocking agent from autonomously working" / "ok pls plan and implement this change effecttive imediately"; threat model 2026-10-08 = a careless agent, not an adversarial one. DECISION: STRUCTURAL FIX + RESCOPE at one chokepoint. (1) Path-name waivers are keyed by the FULL repo-relative path built by the one tree walk (push.names: full path -> name). The bare name is scanned, the full path is the waiver key and the printed location. (2) Rescope: any tree entry that git object validation rejects (empty, ., .., .git, a name containing /, a non-canonical mode) is a non-waivable hit, so crafted objects are refused rather than modelled. Budget: one re-verify round per ticket, now spent. IV 5b292939 BROKEN (crafted docs/evil and ..) -> r8b. IV f3951c84 BROKEN (crafted mode 40755 alias) -> r8c. Both are crafted, invalid objects (hash-object --literally), outside the careless-agent model. r8c closes the mode door with the same rule. Demo scripts/verify-arch-023-bug-272-r8.mjs 39/0 confined; must-FAIL vs pre-r8 9/28; r7 49/0, push-range 77/0, feat-130 173/0, feat-156 73/0, bug-268 19/43/44, feat-169 20/0, bug-261 32/0, bug-249 25/0 (bug-236 failures pre-existing). STATE: not VERIFIED, no HOLDS on r8c. Next: one fresh IV on the r8c candidate; if crafted objects break it again, close that class as an accepted residual (outside the threat model), not another patch.

### 2026-11-19 — orchestrator (recorded by verify lane r1)
- **Threat model:** THREAT MODEL (decided by the orchestrator; recorded by the verify lane because the ticket has no open decision card for board-tool own). Reason: the user-stated intent for the git and leak guards is to stop a CARELESS agent from committing or pushing leaks and noise, not to defend against a malicious agent hand-crafting invalid git objects. Consequence: tree entries that git fsck/object validation rejects (empty, ., .., .git, a name containing /, non-canonical modes) are refused by the gate as non-waivable hits; attacks that depend on such hand-crafted objects are out of scope (accepted residual, no further patch). Final independent verify runs under this model.

### 2026-11-19 — worker (verify r1)
- **Note:** Snapshots /tmp/adjud-r8-snap persisted (tmp is wiped on reboot) to ~/.local/state/claude-station/scratch/adjud-r8-snap/ (diff -r clean): ARCH-023 and BUG-272 tickets, leak-gate.mjs, refusal-format.mjs.

### 2026-11-19 — dispatch anthropic
- **Verification recorded:** dispatch anthropic/opus run 3edf5437-cd67-44ad-8531-3f199c851370 — VERDICT: BROKEN — mixed-state candidate aafb0ccb827e — final IV under careless-agent threat model, in scope: enumeratePushRange walk() skips already-published subtrees, so a waived docs/sub renamed or copied to an unwaived path pushes its names unjudged (PASS). Ordinary git, no crafted objects.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 852f687e-8fa3-4fb2-a755-28d63676929d — VERDICT: BROKEN — mixed-state candidate e383d833bd85 — r9 rename/copy fix HOLDS (fixer 15/0). New REACHABLE path: stale origin tracking refs subtracted after remote set-url to a fresh remote, so prior history lands unjudged. Two-break on the publish-coverage property: design review. Cross-provider owed.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — worker (drain lane, ARCH-023 r9)
- **two-break: route to design review:** @/tmp/arch023-log.txt

### 2026-11-29 — worker (drain lane, ARCH-023 r9)
- **two-break: route to design review:** r9 fix (IV run 3edf5437 finding: published subtree reached at a NEW path went unjudged). enumeratePushRange now diffs each pushed commit against each parent (git diff-tree -r -t --no-renames, --root for roots) and judges every entry new at its path relative to ALL parents, as a name and as a blob at that path, including blobs the remote already has. Skipped when nothing is subtracted (the walk already sees every path).

  Verification: new scripts/verify-arch-023-r9.mjs (confined): must-FAIL on the pre-fix gate 8 pass / 7 FAIL (R1a-f rename, copy, file move, deep move; R3b merge of an unpublished move); after the fix 15/0. Anti-regressions (confined, final bytes): push-range 77/0, bug-272-r7 49/0, bug-272-r8 39/0, feat-130 173/0, feat-156 73/0, bug-268 client 43/0, leak-check 19/0, secret-value 44/0, bug-272 47/0, bug-272-r3 27/27. Real repo --push-range: origin/main..HEAD (6 commits) PASS 3.1s, HEAD~30 PASS 4.2s, HEAD~80 PASS 9.5s (pre-fix 2.8 / 3.3 / 6.8s; cost is one diff-tree spawn per commit).

  IV (anthropic, same-provider; cross-provider owed) dispatch run 852f687e, candidate e383d833: BROKEN. The fixer test was 15/0 in the room, and a second battery (move and move-back, new branch, tags, push by URL, merge, exec-mode copy, orphan root) did not break r9. NEW REACHABLE finding: enumeratePushRange subtracts every refs/remotes/<remote>/* tip even when the destination is a different repository. After `git remote set-url origin <fresh repo>`, stale tracking refs hide all prior history, and an unwaived token blob lands on the fresh remote unjudged (iv-adv B1).

  two-break: the publish-coverage property ("every object the push publishes is judged") has now broken via two different paths (published subtree at a new path; stale tracking-ref subtraction). Routed to design review. Options: (a) subtract only what the destination really advertises (the hook's per-ref remote sha plus `git ls-remote <push url>`; costs a network round-trip in the hook and may invoke credential helpers twice); (b) subtract only the per-ref remote shas and scan the full history for new-branch pushes (over-block risk on old hits). Either option also closes the accepted 'forged refs/remotes' residual. Untested by the IV: shallow/partial clones, pushes of thousands of commits, non-UTF-8 paths. (Supersedes the previous entry, which recorded a literal file reference instead of this text.)

### 2026-11-29 — worker (drain r2)
- **design review (WA §N): REDESIGN:** Non-author reviewer (anthropic session bba1368a; prompt/output in drain-2026-11-29/r2/arch-023-review.*). DECISION: REDESIGN. PATH-FOUND: yes — enumeratePushRange subtracts refs/remotes/<name>/* by remote NAME; the pre-push hook discards its second argument (the destination location). Careless-reachable via set-url to a new repo, an added push location (a mirror inherits the subtraction), or a repo recreated at the same location; on this repo a push to a fresh destination named origin would judge 19 of 150 commits (read-only rev-list). SCOPE: the subtraction set comes from ONE destination-advertised source = pre-push stdin remote shas plus ls-remote tips of the actual destination that exist locally (no terminal prompt, timeout; on failure stdin shas only, full history for new refs, with a note, never a pass of unjudged content); the hook passes the destination location instead of the remote name; delete the refs/remotes read and the remote-name flag; the runtime preflight runs once per push location; ticket-land unchanged; keep the r9 per-parent diff. Must-FAIL: set-url to a fresh bare repo with stale refs; a fresh second push location; update-ref refs/remotes/origin/main HEAD. Must-PASS: new branch/tag to a remote that has main judges only new commits; unreachable destination gives a full scan + note. BUDGET: 1 build + 1 IV, non-renewable; if that IV finds a careless-reachable break, drop the ls-remote source and ship stdin-sha-only subtraction, no further design rounds. Out of scope: config making ls-remote resolve a different host than the push (deliberate evasion).

### 2026-11-29 — drain-r3-lane
- **orchestrator decision (r10 REDESIGN):** ORCHESTRATOR DECISION (relayed by the drain r3 lane, 2026-11-29; the orchestrator's call, reopenable from this ticket): build the REDESIGN from design review bba1368a, with 1 build and 1 clean-room IV, non-renewable. The subtraction set comes from ONE destination-advertised source: the pre-push stdin remote shas plus the ls-remote tips of the actual push destination that exist locally. ls-remote runs with no terminal prompt and a timeout; if it fails, subtract the stdin shas only and print a note. The hook passes the destination location ($2). Delete the refs/remotes read and the remote-name flag. The runtime preflight runs once per push location. ticket-land is unchanged. Keep the r9 per-parent diff. The bar includes the measured case: after a set-url, every one of this repo's commits is judged on push. If the IV finds a careless-reachable break, drop the ls-remote source and ship stdin-sha-only subtraction. Premise re-checked on current main (82060d3): enumeratePushRange still subtracts refs/remotes/<name>/* via --push-remote, and the hook still passes $1. The premise holds.

### 2026-11-29 — drain-r3-lane
- **r10 build — destination-advertised subtraction:** r10 build (REDESIGN from review bba1368a, 1 build + 1 IV, non-renewable).

  GATE (scripts/leak-gate.mjs): the subtraction set comes only from what the push DESTINATION advertises:
  - the per-ref remote shas on the hook's stdin, plus
  - destinationAdvertisedTips(): `git ls-remote <--push-url>`, run with GIT_TERMINAL_PROMPT=0 and GCM_INTERACTIVE=never, under a 20 s SIGKILL timeout, keeping only the tips this repo has (a cat-file --batch-check filter).
  On failure (no URL, an unusable URL, a network or auth error, a timeout), only the stdin shas are subtracted, a new ref scans its full history, and a note is printed. The URL and git's stderr are never echoed, because a URL can carry a credential. The refs/remotes/<name>/* read and the --push-remote flag are DELETED. A legacy --push-remote from an older hook is ignored with a reinstall note, which only means more is scanned. The summary now says "N tip(s) advertised by the push destination subtracted" or "destination refs not listed". The r9 per-parent diff is unchanged.

  HOOK (scripts/lib/pre-push-hook.mjs + tracked .githooks/pre-push, byte-identical): passes --push-url="$2". The marker is bumped to v3, so checkPrePushHook reports a v2 hook as OLDER with the install command, and installPrePushHook upgrades it in place.

  RUNTIME (src/server/runtime/claude-runtime.ts runPushLeakCheckForRepoAsync): runs the gate once per `git remote get-url --push --all <remote>` location. Each run gets an all-zero stdin remote sha, so the destination's own advertisement decides. Results are aggregated: worst verdict wins; with more than one location the output is labelled by location index, never by URL. The tracking ref is now informational only (range.remoteSha); the tracking-equality "nothing-to-push" shortcut is removed. ticket-land is unchanged.

  SUITE scripts/verify-arch-023-r10.mjs (real git, run confined): 19/0.
  Must-FAIL, the same suite run from an export of HEAD 82060d3: 8 passed, 11 failed. M1 (set-url to a fresh bare repo), M2 (a fresh second pushurl) and M3 (update-ref refs/remotes/origin/main HEAD hiding a new secret commit) all fail, and the old gate lets the secret land.
  MEASURED M4: a clone of THIS repo with its real stale origin/main a666fd8, set-url to a fresh repo. HEAD judged 24 of 155 commits; the new code judges ALL 155 (about 11 s; refused on 17 old published hits, as expected for a first push).
  P1-P7 are anti-regressions:
  - a new branch to a remote that has main judges 1 commit;
  - a tag on a published commit judges 0;
  - one new secret commit is refused;
  - a fast-forward judges 1;
  - an unreachable URL gives a full scan plus a note, never a pass;
  - the stdin sha is still subtracted when listing fails;
  - a credential in the URL is never echoed;
  - a legacy flag gets a full scan plus a note.
  H1-H3: the hook passes $2; the tracked copy is identical; a v2 hook is reported OLDER and is upgraded.
  R1-R3: the runtime preflight FAILs after set-url and with a second fresh location (both labelled), and PASSes judging 1 commit for an ordinary pending commit.
  P1 and P5 fail on HEAD only through the new wording; M2b, P2, P3, P4, P5b, P6, H2 and R3 pass on both trees.

  Anti-regressions: verify-arch-023-push-range 77/0 (two wording assertions updated to the r10 note text: P3c, P3e); verify-arch-023-bug-272-r7 49/0; verify-arch-023-bug-272-r8 39/0; verify-arch-023-r9 15/0; verify-bug-272-r3 27/27; verify-bug-272 47/0; verify-bug-268-leak-check 19/0; verify-bug-268-leak-check-client 43/0; verify-feat-164-release 116/0; verify-feat-191-land 250/0 unconfined (4 confined failures are environmental: real-/proc ancestry and must-FAIL anchors). Typecheck clean.

  This repo's own .git/hooks/pre-push was upgraded to v3 with the sanctioned scripts/install-hooks.mjs, because the gate refuses an OLDER hook. 12 other registered repos still have v2 hooks (dry-run). The running service loaded the old marker check, and a v2 hook run against the new gate only scans more, so nothing breaks before a restart. After HOLDS: run `node scripts/install-hooks.mjs --all-registered`.

  Limits:
  - ls-remote opens a second connection: an ssh key with a passphrase and no agent may prompt again, or time out into the stdin-only fallback.
  - Config that makes ls-remote resolve a different host than the push is out of scope (deliberate evasion, per the review).
  - An upstream that is a LOCAL branch (remote ".") now gives a preflight error instead of a full scan.

  regressed-from: ARCH-023 r2 (the refs/remotes subtraction introduced there; IV 852f687e). Bucket: SECURITY (publish coverage), so a clean-room IV follows (anthropic, same-provider; cross-provider owed).

### 2026-11-29 — drain-r3-lane
- **Verification recorded:** dispatch anthropic run bfbbbaa6-0d31-46c7-8bae-b7e2dbdaf9fa — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — r10 IV mx1o2plh-cf549f11: BROKEN only on the run instruction (suite run bare, not under confined-run: exit 2, 0 checks); verifier: no gate flaw shown, suite 19/0 confined, shallow-dest attack survived. Most attacks untested. Cross-provider owed.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — drain-r3-lane
- **r10 IV BROKEN (run instruction) — parked:** r10 IV BROKEN, the one IV is spent, PARKED for an orchestrator call. IV mx1o2plh-cf549f11 (anthropic run bfbbbaa6, same-provider; cross-provider owed), range 2f1113b.

  The only finding is REACHABLE but procedural: the lane's --run gave `node scripts/verify-arch-023-r10.mjs` without the confined wrapper. In the room the host git shim refuses scratch git init, so that command exits 2 with 0 checks. The same suite passes 19/0 under scripts/confined-run.mjs in the room (run cac05d80d87b). The verifier states that no defect in the gate's push-range logic was shown. Its one completed gate attack, a shallow destination advertising a tip without its history plus a tag on an older secret commit, SURVIVED: git sent nothing and the remote rejected.

  The verifier did NOT test, because the budget went on the environment:
  - a shallow local clone pushing to a fresh destination;
  - push --mirror/--all/--tags;
  - deletions mixed with updates;
  - multi-group child runs;
  - force pushes;
  - the ls-remote timeout path;
  - real network/ssh destinations;
  - the preflight when branch.<b>.pushRemote differs from the upstream's remote (a pre-existing preflight scope gap: it checks the upstream's push locations).

  The review's fallback ("on a careless-reachable break drop the ls-remote source") does not apply: the break is in the lane's run instruction, not in the design.

  Options:
  - (A) authorise ONE re-run of the IV with `--run "node scripts/confined-run.mjs -- node scripts/verify-arch-023-r10.mjs"`, no code change. Recommended.
  - (B) treat this IV as the spent budget and ship stdin-sha-only. Not indicated by any finding, and it over-scans new-branch pushes.

  The suite header already says to run it confined. Add a fix later: the probe's exit-2 message could name confined-run.mjs directly.

### 2026-11-29 — orchestrator
- **Orchestrator decision (r10 IV re-run):** ORCHESTRATOR DECISION (relayed by drain r4 lane): option A. Re-run the clean-room IV ONCE with no code change; --run goes through the confined (Docker sandbox) wrapper `node scripts/confined-run.mjs -- node scripts/verify-arch-023-r10.mjs`, and its non-zero check count is printed as the precondition. The verifier is chartered to attack the push-gate properties the previous room never tried (shallow local clone to fresh destination, --mirror/--all/--tags, deletions mixed with updates, multi-group child runs, force pushes, ls-remote timeout path, pushRemote != upstream remote preflight). A real flaw is reported, not patched in that lane.

### 2026-11-29 — drain-r4-lane
- **r10 IV re-run BROKEN (real findings) — parked:** Hypothesis "the earlier BROKEN was only the missing wrapper" is REFUTED: with the confined --run (fixer suite 19/0 in the room, run aa200cc57863) the verifier found two REACHABLE findings, both about false refusal or preflight mismatch, NEITHER an unjudged object reaching a destination. Not patched in this lane, per the charter.
    F1 (r10 design, a REGRESSION vs r9 on over-scan): destinationAdvertisedTips keeps only advertised tips that exist locally. If a teammate advanced the remote main and this clone has not fetched, NO advertised tip is local, so a 1-commit new branch is judged over its full history (4 of 4) and refused on an old, already-published secret. After `git fetch` the same push judges 1 and passes (run 21657b908cb0). The r9 refs/remotes subtraction would have subtracted the stale local origin/main here. The fail direction is SAFE (over-scan, refuse) but it violates the stated no-false-refusal bar, and on this repo (17 old published hits) it would block an ordinary push until a fetch.
    F2 (pre-existing scope gap, already noted in r10): runPushLeakCheckForRepoAsync checks the upstream remote, not branch.<b>.pushRemote / remote.pushDefault; with a fresh pushRemote the preflight says PASS (1 commit) while the real hook-gated push to the fork judges 4 and refuses (run 29c9acf3e107). Nothing lands unjudged; it is a preflight/real-push disagreement.
    Survived: shallow local clone to a fresh destination, --mirror/--all/--tags, deletions mixed with updates, force pushes, ls-remote failure fallback (see the IV output). Untested: multi-group child runs with differing allowlist versions, network transports, the anti-regression suites in the room.
    Options for the orchestrator: (A) in the hook, when ls-remote lists tips that are absent locally, print a "fetch first" hint and keep the refusal (safe, cheap, no IV-relevant semantic change); (B) subtract local refs/remotes tips ONLY when they are ancestors of nothing new... i.e. reintroduce a bounded tracking-ref source (re-opens the r2 hole the redesign closed; not recommended); (C) accept F1 as a safe over-scan with a fetch-first note + fix F2 by resolving the push remote the way git does (branch.<b>.pushRemote > remote.pushDefault > branch.<b>.remote), then one IV. Recommend C. 433c323 stays unpushable until ARCH-023 HOLDS. IV output: drain-2026-11-29/r4/a023-iv.out.

### 2026-11-29 — drain-r4-lane
- **Verification recorded:** dispatch anthropic run 97adc2f6-51c3-4f89-8eb6-4d3cebbc57e5 — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — r10 IV re-run mx1ofyqg-3ae1b2b5 (confined run, 19/0). No unjudged object. BROKEN on 2 reachable non-leak findings: unfetched-remote over-scan false refusal; preflight ignores pushRemote.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — orchestrator
- **Orchestrator decision (r11, option C):** ORCHESTRATOR DECISION (relayed by the drain r5 lane, 2026-11-29; reopenable from this ticket): option C. Keep the safe over-scan refusal for F1 and add an actionable "fetch first" hint when the destination advertises tips this clone does not have, i.e. when the scan may cover commits the un-fetched remote already contains. Fix F2: the host preflight resolves the push remote the way git does (the branch pushRemote, then remote.pushDefault, then the branch remote). Add must-FAIL tests for both findings, then ONE clean-room IV through the Docker sandbox wrapper, printing the suite non-zero check count first.

### 2026-11-29 — drain-r5-lane
- **r11 build (option C): fetch-first hint + push-remote resolution:** r11 build, orchestrator option C (IV mx1ofyqg-3ae1b2b5 F1/F2).

  F1, GATE (scripts/leak-gate.mjs): the refusal is KEPT (safe over-scan). destinationAdvertisedTips now also counts advertised BRANCH tips (refs/heads/*) that are absent locally; refs a fetch never brings (refs/pull/*) are not counted. When that count is above 0, a "LEAK GATE: FETCH FIRST" hint names `git fetch` and explains that commits the remote may already contain were judged as new. The hint is a REQUIRED line of the bounded --summary refusal, placed right after the AGENT block, so it survives an over-cap refusal. It travels in the multi-group child report (hints[]) and is printed once in the combined refusal. It also reaches the runtime preflight text. It is printed only on a refusal, never on a PASS. Subtraction semantics are unchanged.

  F2, PREFLIGHT (src/server/runtime/claude-runtime.ts runPushLeakCheckForRepoAsync): the push remote is resolved the way git does it: the branch pushRemote, then remote.pushDefault, then the branch remote. When the push remote differs from the upstream remote (a triangular workflow), the branch is judged under its own name on the push remote. With no upstream, a pushRemote now decides, instead of producing a "no upstream / N remotes" error. The upstream remote name is read from config, so a remote whose name contains a slash resolves correctly (before, the name was cut at the first slash and get-url failed).

  SUITE scripts/verify-arch-023-r11.mjs (real git, run confined): 17/0.
  Must-FAIL, the same file run from an export of HEAD 46b7985: 8 passed, 9 failed.
  - No hint: A2, A2b, A4, A5 and A7 fail.
  - The preflight said PASS or error while the real push refused: B1, B2 and B4 fail.
  - Slash in the remote name gives an error: B5 fails.
  Controls that pass on both trees:
  - A1: the refusal is kept.
  - A3: after a fetch, 1 commit is judged and the push passes.
  - A6, A6b, A6c: no hint on an up-to-date clone, on a PASS, or for refs/pull/*.
  - B3: precedence.
  - B6, B7: no push config, or a pushRemote equal to the upstream remote.

  Anti-regressions (all confined):
  - verify-arch-023-r10 19/0
  - push-range 77/0
  - r9 15/0
  - bug-272-r7 49/0
  - bug-272-r8 39/0
  - verify-bug-272 47/0
  - bug-272-r3 27/27
  - bug-268-leak-check 19/0
  - bug-268-leak-check-client 43/0
  tsc is clean.

  The fixtures are SYNTHETIC scratch repos built to mirror real use: a teammate clone pushing, a fork remote, 60 old hit files to force the cap, and a refs/pull ref.

  regressed-from: ARCH-023 r10 (the F1 over-scan without guidance). F2 is pre-existing.
  Bucket: SECURITY, so ONE clean-room IV follows.
  Evidence: drain-2026-11-29/r5/ (a023-after.txt, a023-mustfail.txt, ar-*.txt).

### 2026-11-29 — drain-r5-lane
- **Verification recorded:** dispatch anthropic run 46c842cf-a7ff-4771-ae31-efada324d57b — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — r11 IV mx1phrez-0bee0d7b (confined, fixer 17/0). No unjudged object; the hook refuses in every case. BROKEN on 4 reachable preflight/hint findings: URL branch remote, push.default=matching, misleading hint in a single-branch clone, current/simple destination name.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — drain-r5-lane
- **r11 IV BROKEN (4 preflight/hint findings) — parked:** r11 IV BROKEN. The one IV is spent, so this is PARKED for an orchestrator call.

  The run was IV mx1phrez-0bee0d7b (anthropic run 46c842cf, same-provider; a cross-provider pass is still owed), range 615cc69. It ran confined, and the fixer suite gave 17/0 in the room. The r10 and push-range anti-regressions passed in the room.

  No unjudged object reached a destination: in every finding the authoritative pre-push hook still refused. All 4 findings are REACHABLE, and each concerns either the preflight disagreeing with the real push or the hint misleading the user.

  Findings:
  - G1. URL branch remote. After `git push -u <fork-url> topic`, branch.topic.remote is a URL and @{upstream} does not resolve. The preflight then falls back to the single named remote (origin) and says PASS, while the real bare push goes to the fork URL and is refused. This is a preflight PASS on a destination the push does not go to. r11 reads branch.<b>.remote only when @{upstream} resolves.
  - G2. push.default=matching (alone, or with remote.pushDefault). A bare push sends every matching branch, but the preflight judges only the current branch. It said PASS while the real push sent 2 ref updates and refused a new secret on the other branch.
  - G3. Hint in a --single-branch clone (and in --depth clones, which imply it). The hint counts every absent refs/heads/* tip. In a fully fetched single-branch clone, a refusal on a genuinely NEW secret still says FETCH FIRST, and keeps saying it after a fetch, because the clone's refspec never fetches those branches.
  - G4. push.default=current/simple with feat tracking origin/main. The preflight reports and judges destination main, but git pushes feat:feat (current) or refuses the push outright (simple). The leak verdicts did not diverge; only the reported destination branch differs.

  Untested in the room:
  - real hosted remotes and network transports;
  - the r9, bug-272-r7 and bug-272-r8 suites (these were run here, confined, and gave 15/0, 49/0 and 39/0 on 615cc69);
  - the hint against the cap with N pushurls;
  - remote.<name>.push and push.followTags configs.

  Pattern: r11 hand-modelled git's destination rules, and each config git supports that the model left out is a new mismatch. G1, G2 and G4 are all of this one class.

  Options:
  - (A) Recommended. The preflight asks git itself what a bare push would send: `git push --dry-run --porcelain --no-verify`, giving the destination plus the exact ref updates. It then feeds those lines to the gate once per push URL, exactly as the hook gets them. This removes the class: it covers URL remotes, matching, current, simple, upstream, remote.<name>.push and pushurls. For G3, count a missing branch tip only when a fetch refspec configured for that destination's remote would bring it; otherwise word the hint as `git fetch <remote> <branch>`. Cost: 1 build and 1 IV. The dry-run contacts the remote, which the gate's ls-remote already does.
  - (B) Fail closed instead of modelling. For configs the preflight does not model (a URL branch remote, push.default other than simple/upstream/unset, a branch name that differs under current), return verdict error, "preflight cannot model this push; the hook decides", and never PASS. Fix G3's wording as in A. This is cheaper, but adds more config checks of the kind just shown to be brittle.
  - (C) Accept the preflight residuals. The pre-push hook is the authoritative gate, and all three IVs found no unjudged object. ARCH-023 would land with G1-G4 recorded as a known preflight/hint residual. This unblocks pushing 433c323 now, but leaves a preflight that can say PASS for a push that will be refused.

  433c323 stays unpushable until ARCH-023 HOLDS or C is chosen.

  IV output: drain-2026-11-29/r5/a023-iv.out.

### 2026-11-29 — orchestrator
- **Orchestrator decision (r12, option A; fallback C pre-decided):** ORCHESTRATOR DECISION (relayed by the drain r6 lane, 2026-11-29; reopenable from this ticket): this is the WA §N two-break — the property 'the preflight agrees with what a real push does' broke through different inputs in r10 (IV mx1ofyqg F2) and r11 (IV mx1phrez G1/G2/G4). Structural fix, option A: the preflight stops modelling git's push config and asks git itself what a plain push sends (a dry run), parsing the ref updates and the destination, then runs the hook's own scan over exactly those ranges. Delete the hand-modelled remote/push.default logic. The FETCH FIRST hint counts only branches a fetch would actually bring, from the configured fetch refspecs. Must-FAIL tests: the four r11 findings (-u <url> remote, push.default=matching, --single-branch clone, current/simple naming) plus the two r10 findings. PRE-DECIDED FALLBACK: if the clean room breaks 'the preflight agrees with the real push' again, do NOT patch; rescope (option C): the preflight is advisory, says so in its output, and the pre-push hook is the only gate; re-run the verify with the property 'no object reaches a destination unscanned' (the hook) plus H1-H4, and accept HOLDS on that.

### 2026-11-29 — drain-r6-lane
- **r12 build (option A): preflight asks git; refspec-aware hint:** r12 build, orchestrator option A (WA §N two-break: IV mx1ofyqg F2 + IV mx1phrez G1-G4).

  PREFLIGHT (src/server/runtime/claude-runtime.ts runPushLeakCheckForRepoAsync): the hand-modelled destination logic is DELETED (upstream/@{upstream} parse, branch.<b>.pushRemote / remote.pushDefault / branch.<b>.remote precedence, the "no upstream + N remotes" rule, the per-remote get-url loop). Git itself is asked: a bare dry-run push with --porcelain, run with core.hooksPath pointed at a throwaway CAPTURE pre-push hook. Measured (confined, git 2.56): git runs pre-push in a dry run, once per push location, with the same $1/$2/stdin the installed hook gets. The capture hook records them and exits 1, so nothing could be transmitted even if the dry run were ignored. Each captured location's stdin goes to the hook's own command line (leak-gate.mjs --summary --push-range --push-url=$2), with the REAL remote shas (r10/r11 sent all-zero). If git refuses the bare push itself (simple name mismatch, detached HEAD), the result is verdict error quoting git, never PASS. With no destination, or nothing to update, the result is nothing-to-push. The doc comment now says the preflight is ADVISORY and the hook is the gate.
  Lane deviation from the charter's literal form, disclosed: --no-verify is replaced by the capture hook. The porcelain "To <url>" line is ANONYMISED (a credential stripped), so ls-remote would hit a different auth, and porcelain gives only abbreviated old shas. The capture hook gives exactly what the real hook sees. Same principle (ask git, don't model), stricter agreement.

  GATE (scripts/leak-gate.mjs, G3): the FETCH FIRST count includes only absent refs/heads/* tips that a configured fetch refspec (+, globs, ^negative) of a remote whose url/pushurl is this --push-url would bring. The hint names the remote ("run `git fetch origin`"). Subtraction is unchanged; the count still never subtracts.

  SUITE scripts/verify-arch-023-r12.mjs (real git, run confined): 19/0.
  Must-FAIL:
  - export of HEAD 5441639: 9 passed, 10 failed. G1, G2, G2b, G3, G3b, G4, G4b fail (all four r11 findings). G3c and F1 fail on wording only (the r11 hint did not name the remote). S2 fails (up to date was reported PASS, now nothing-to-push).
  - export of 46b7985 (pre-r11): 10 passed, 9 failed. This includes F2, the r10 pushRemote finding.
  Controls:
  - G1b: the URL is never echoed.
  - G3d, F1b: after a fetch, 1 commit is judged and the push passes.
  - S1: the preflight transmits nothing.
  - S3: an ordinary push judges 1 commit.
  - S4: 2 push locations are labelled by index, never by URL.
  - S5: no remote gives nothing-to-push.
  - S6: a detached HEAD gives an error.

  Anti-regressions (all confined):
  - r11 17/0. B7 was updated: it asserted the r11 MODEL (PASS against origin/main for a differently named branch under push.default=simple). Real git refuses that bare push, so B7 now asserts preflight error plus a real-push refusal. This is the G4 class.
  - r10 19/0
  - push-range 77/0
  - r9 15/0
  - bug-272-r7 49/0
  - bug-272-r8 39/0
  - bug-272 47/0
  - bug-272-r3 27/27
  - bug-268-leak-check 19/0
  - bug-268-leak-check-client 43/0
  - tsc clean
  - npm run gate PASS

  REAL ARTIFACT: the new preflight on this repo (origin = the real hosted remote, network) gave PASS in 17.5 s. It judged 1 ref update and 37 commits, the remote sha a666fd8 matched origin/main, and 1 advertised tip was subtracted.

  Fixtures are SYNTHETIC scratch repos mirroring real use: a fork via URL, matching branches, a --no-local single-branch clone, a teammate advancing main, and a mirror pushurl.
  Cost: one extra remote round-trip per preflight (the dry run), in addition to the gate's ls-remote.
  regressed-from: ARCH-023 r11 (G1/G2/G4: hand-modelled destination; G3: hint counted unfetchable branches).
  Bucket: SECURITY, so ONE clean-room IV follows.
  Evidence: drain-2026-11-29/r6/.

### 2026-11-29 — drain-r6-lane
- **Verification recorded:** dispatch anthropic run 0d8e4c55-bc8f-4e57-bcf7-43a17bc5cef8 — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — r12 IV mx1q2kp3-d67c1f17 (confined, 19/0). No unjudged object. BROKEN: preflight vs real push on non-fast-forward (3rd agreement break, fallback C); URL echo in range/git stderr; FETCH FIRST names a remote whose url != pushurl.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — drain-r6-lane
- **r12 IV BROKEN (agreement, 3rd break) — fallback C applied:** r12 rescope, applying the orchestrator's PRE-DECIDED fallback (option C).

  IV mx1q2kp3-d67c1f17 broke "the preflight agrees with the real push" a third time, on a non-fast-forward push (B1, B1b): git rejects the ref, but the hook passes it. Per the decision, the agreement is NOT patched.
  - The preflight is ADVISORY, and every answer (text and reason) carries "PUSH PREFLIGHT (advisory): ... The installed pre-push hook is the only gate, and git itself may still reject the push (e.g. a non-fast-forward ref)."
  - The nothing-to-push wording no longer claims "everything is up to date" alone. It names the case where git rejects the refs.
  - The verify is re-run with the property "no object reaches a destination unscanned" (the hook), plus H1-H4.
  - H4 was not defined by the dispatch. The lane defined it as: "the preflight never echoes a push URL, credential or git-quoted path."

  Two non-agreement findings of the same room were REGRESSIONS introduced by r12 itself, so they are fixed, not accepted:
  - (3) URL echo. range.remote carried git's $1, which is the URL for a URL push, and the error reason quoted git's stderr (URLs, paths). Now only a CONFIGURED remote name is ever shown, and git's stderr is classified into a fixed reason, never echoed.
  - (C1) The FETCH FIRST remote match also counted pushurls. A fetch reads only remote.<name>.url, so pushurls no longer count.

  SUITE verify-arch-023-r12 (confined): 25/0.
  Must-FAIL against 88e87e9 (the r12 build): 19 passed, 6 failed. The 6 are the new R1-R5b cases.
  Anti-regressions (confined):
  - r11 17/0
  - r10 19/0
  - push-range 77/0
  - r9 15/0
  - bug-272-r7 49/0
  - bug-272-r8 39/0
  - bug-272 47/0
  - bug-272-r3 27/27
  - bug-268-leak-check 19/0
  - bug-268-leak-check-client 43/0
  - tsc clean

  regressed-from: ARCH-023 r12 build 88e87e9 (findings 3 and C1).
  Evidence: drain-2026-11-29/r6/ (a023-iv1.out, a023-req-c.md, ar2-*.txt, a023-mustfail-*.txt).

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run ec0dc8a1-fe3b-41b2-b0c1-75000f6c3984 — VERDICT: BROKEN — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — IV mx1qi39e (fallback-C charter, a1b5256): fixer 25/0. BROKEN on P: url 'b' equal to another remote NAME 'b', ls-remote listed the named remote, history reached ./b unscanned. Tagged UNREACHABLE; fixed anyway.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — drain-r6-lane
- **fix IV mx1qi39e B: ls-remote resolves a relative $2 as a remote name:** Fix for IV mx1qi39e-73a0d03f, finding B (property P; tagged REACH: UNREACHABLE, fixed because the fix is cheap and P is the one property).
  - Cause: destinationAdvertisedTips ran `git ls-remote <$2>` on the raw $2. git resolves that argument as a remote NAME first. With remote `a` url `b` (a relative path) and another remote NAMED `b` (the published origin), the hook subtracted origin's tips, judged 0 commits, and `git push a main` delivered the secret-bearing history to ./b.
  - Fix (the gate script, scripts/): a bare relative $2 (no ':', not absolute, not already ./ or ../) is listed as `./<path>`. No remote name can have that form, and the path resolves from the work-tree top, the same place the push resolves it.
  - Must-FAIL: new R6 in verify-arch-023-r12, 25 passed and 1 failed before the fix (R6). After the fix, 26/0.
  - Anti-regressions (confined), all pass:
    - r11 17/0
    - r10 19/0
    - push-range 77/0
    - r9 15/0
    - bug-272-r7 49/0
    - bug-272-r8 39/0
    - bug-272 47/0
    - bug-272-r3 27/27
    - bug-268-leak-check 19/0
    - bug-268-leak-check-client 43/0
  - tsc is clean.
  - regressed-from: none. The raw-$2 ls-remote dates from r10.
  - Evidence: drain-2026-11-29/r6/a023-iv2.out, a023-mustfail-r6.txt.

### 2026-11-29 — dispatch anthropic
- **Verification recorded:** dispatch anthropic run 85af2753-82a8-44df-9ca2-3102218eac89 — VERDICT: HOLDS — SAME-PROVIDER (fallback: same-provider-requested; cross-provider decorrelation did not happen) — IV mx1qq70m (fallback-C charter: P + H1-H4, 88e87e9..04192e6): fixer 26/0, r10 19/0, push-range 77/0; replace-refs attack held. Untested: concurrent pushes, mirror/all/tags forms, network URLs. Cross-provider owed.. Typed entry in the record's verification[]; this line is an echo, not proof.

### 2026-11-29 — drain-r6-lane
- **landing: HOLDS; push blocked by stale service check until restart:** Landing (drain r6).
  - IV mx1qq70m-5780c233 HOLDS (anthropic run 85af2753, same-provider; cross-provider owed). The charter was fallback C: property P plus H1-H4. The range was 88e87e9..04192e6 and the fixer scored 26/0.
  - Gate passes. `install-hooks --all-registered` reports: 12 installed, 1 already in force (orchard), 0 failed, 10 non-git, 2 dir-gone.
  - Ticket survey of origin/main..main (41 commits). The longest all-HOLDS prefix is 433c323 alone (ARCH-023, BUG-268, BUG-272, FEAT-191). The first blocker is 7525cb2, because FEAT-215 is BLOCKED with latest verdict BROKEN (2026-11-26).
  - The push is NOT done. The running service's push check (old code) classifies the newly installed v3 hook as an "OLDER Orchard pre-push hook (not v2)", so `orchard-leak-check --push` exits 2 and the PreToolUse guard refuses the push as a gate failure. The repo's current preflight on the same repo says PASS: 41 commits, 0 hits.
  - To unblock: restart claude-station (it loads the v3-aware check), then push 433c323:refs/heads/main. The service was not restarted, per the charter.
