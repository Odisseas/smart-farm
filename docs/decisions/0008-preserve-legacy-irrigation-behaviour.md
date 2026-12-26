# ADR-0008 — Preserve legacy irrigation behaviour during reconstruction

- **Status:** Accepted
- **Date:** 2026-12-26
- **Decision owners:** Smart Farm project
- **Related:** [irrigation workflow audit](../irrigation-workflow-audit.md), [irrigation state machine](../irrigation-state-machine.md)

## Context

The existing Smart Farm app has accumulated useful irrigation workflows. Rebuilding the database or backend creates a risk that existing features are accidentally omitted or simplified. The historical implementation also contains unsafe or unreliable behaviour that should not be copied blindly.

## Decision

Audit and document existing irrigation behaviour before changing its schema or execution path. Preserve the user-facing capabilities unless a separate explicit product decision changes them.

The preservation baseline includes manual start/stop, scheduling, schedule conflict choices, pause/resume, remaining duration, timed stop, cooldown protection, history and current operational visibility. Preserve templates/recurrence pending a separate v1 scope decision.

Do not preserve unsafe implementation details merely for compatibility. In particular, replace competing cron/RPC schedule processors with one authoritative atomic path, fail closed on missing/stale power evidence, secure privileged RPCs, and distinguish cloud state from physical actuation.

## Alternatives considered

- Rebuild from the current database schema alone: rejected because it would miss behaviour implemented in app code and cron/RPC logic.
- Copy legacy SQL routines verbatim: rejected because audit found duplicate processors, fail-open telemetry handling and broad privilege concerns.
- Simplify existing workflows without user approval: rejected.

## Consequences

- Maintain a preservation checklist and regression scenarios.
- Map each legacy workflow to a target API/state transition before replacing it.
- Record deliberate removals/deferments explicitly.
- Keep legacy audit evidence separate from target behaviour specifications.

## Open questions

- Final v1 status of templates and recurrence.
- Full regression mapping and acceptance criteria for every legacy UI workflow.

## Related documentation

- [Irrigation workflow audit](../irrigation-workflow-audit.md)
- [Irrigation state machine](../irrigation-state-machine.md)
