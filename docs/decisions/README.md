# Architecture decision records

This directory records decisions that shape Smart Farm's product behaviour, architecture, data model and operations.

An ADR explains **what was decided, why, and what follows from it**. It is not a substitute for the detailed implementation specification.

## Status meanings

- **Proposed:** under discussion; do not implement as settled.
- **Accepted:** agreed direction; implementation may still be pending.
- **Superseded:** replaced by a later ADR. Keep the historical record and link to its replacement.
- **Rejected:** considered but not adopted.

Accepted does not mean implemented. Check the relevant code and implementation-status documentation.

## Decision index

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-multi-tenant-platform.md) | Shared multi-tenant platform | Accepted |
| [0002](0002-multi-farm-membership-and-roles.md) | Multi-farm membership and additive roles | Accepted |
| [0003](0003-station-local-control.md) | Station-local control and cloud coordination | Accepted direction |
| [0004](0004-irrigation-session-recovery.md) | Per-session power-loss recovery policy | Accepted |
| [0005](0005-alerts-and-notifications.md) | Separate alerts, acknowledgements and personal notifications | Accepted |
| [0006](0006-sensor-data-and-retention.md) | Normalized readings and tiered retention | Accepted direction |
| [0007](0007-platform-administration.md) | Separate platform administration boundary | Accepted direction |
| [0008](0008-preserve-legacy-irrigation-behaviour.md) | Preserve legacy irrigation behaviour during reconstruction | Accepted |
| [0009](0009-field-station-assignment-history.md) | Preserve field/station assignment history | Accepted |\n| [0010](0010-station-scheduling-and-manual-field-routing.md) | Station scheduling, manual field routing and irrigation segments | Accepted |

## How to add or change a decision

1. Search this directory to avoid duplicating an existing decision.
2. Create the next numbered file using the template below.
3. State the decision and its status explicitly. Do not mark an unresolved implementation detail as accepted.
4. Explain the context, alternatives considered, consequences and related documents.
5. Update the index and affected specifications in the same change.
6. If a decision changes, mark the old ADR superseded and link to the new ADR. Do not silently rewrite history.

## ADR template

```markdown
# ADR-NNNN — Short decision title

- **Status:** Proposed | Accepted | Superseded | Rejected
- **Date:** YYYY-MM-DD
- **Decision owners:** Smart Farm project
- **Related:** links to specifications and other ADRs

## Context
What problem or uncertainty required a decision?

## Decision
What exactly was agreed? Separate confirmed behaviour from implementation detail.

## Alternatives considered
What realistic alternatives were considered, and why were they not selected?

## Consequences
What does this make easier or harder? What constraints follow?

## Open questions
What remains undecided? Omit if none.

## Related documentation
Links to the authoritative detailed specifications.
```

**Date note:** ADR dates should reflect when the decision was actually made, not when the file was later committed. Where the exact date is uncertain, use "Date not recorded" rather than inventing one.
