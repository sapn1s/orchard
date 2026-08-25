# The required workflow — a requirement, not a proposal

Recorded so the design work is measured against it. Written 2026-08-20.

## The requirement

Record the cost of each ticket automatically: the models that worked on it, the task each one
had, the time and an estimated price, split by phase (finding, fixing, verifying).

The record should show whether the process is efficient. If a small interface fix takes two
hours, the architecture may be the reason, and the data should help to find out.

And the pipeline it describes:

> 1. an orchestrator turns the request into a ticket and decides who gets it.
> 2. A ticket that touches many components is planned first; any other goes directly to a
>    worker.
> 3. The worker changes the code, records what matters in the ticket and passes it on for
>    verification.
> 4. The verifier checks it like a QA tester. If it fails, the ticket is reopened and goes
>    back to a worker; the same one has the context, but it may be stale.
> 5. When the ticket is solved or needs a decision, the orchestrator is notified and sends
>    the user one message.

The outline is approximate and may miss steps.

## What this pins down

- **The unit of accounting is the ticket**, not the session or the lane. Time,
  cost and model must be attributable to a bug/feature/architecture item.
- **Phases are lifecycle phases**, not tool categories: finding, fixing,
  verifying. The existing collector derives phases from what agents *did*
  (investigating / building / testing). That is a different axis and does not
  answer "how long did verifying this ticket take".
- **The purpose is diagnostic, not accounting.** A UI fix taking two hours is
  evidence about the architecture. The data exists to decide what to change.
- **One user-visible message per ticket**, at completion or at a decision. Not
  turn-by-turn narration.
- **A ticket is the request's durable form** — the request becomes a ticket
  early, and state lives there rather than in an orchestrator's context.

## The question the user raised and did not answer

On reopening after a failed verification: hand it back to the same worker,
which already holds the context, or to a fresh one, because that context is
stale? They named the trade themselves. It is a real design question and the
answer is not obvious — the same worker is cheap and carries its own blind spot;
a fresh worker is decorrelated and pays a cold start. Measured here: a lane's
cold start is ~11.8k tokens (~$0.046), and generation grading its own work is
the single most common source of false greens on this board.

## What already exists

`npm run cost:collect` (`scripts/cost-collect.mjs`, `scripts/lib/cost-model.mjs`)
already produces, from transcripts and without anyone remembering to log:
per-lane and per-ticket rows with lanes, turns, agent-hours, API-equivalent cost
and the verdict chain; a phase breakdown; and a model/tier/provider table. It is
retroactive over lanes that ran before it existed and costs nothing at runtime.

## What is missing, and why it is a design question rather than a build

The gaps are recorded in `docs/analysis/pipeline-cost-2026-08-20.md` as G1–G8.
The important ones here:

- **Phase is inferred from tool use, not declared.** Nothing records that a lane
  was *verifying BUG-113* as opposed to *fixing* it.
- **Round number and dispatch class are not recorded**, so the yield curve has to
  be reconstructed from prose.
- **Verdicts live in prose.** In an entire measured window, one turn wrote a
  structured verdict anywhere.
- **Blocked time is not distinguished from working time**, so "half the window
  was idle" cannot be broken into waiting-on-a-decision versus waiting-on-a-lane.

Each of those is a fact that should be *declared by whoever owns it* at the
moment it happens. That is the same class already identified as the source of
49% of defects — which is why closing these gaps belongs inside the orchestrator
redesign rather than beside it. Where the phase gets recorded depends on what
the pipeline looks like.
