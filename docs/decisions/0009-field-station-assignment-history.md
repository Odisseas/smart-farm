# ADR-0009 — Preserve field-to-station assignment history

- **Status:** Superseded by [ADR-0011](0011-station-owned-junctions-and-field-preparation.md)
- **Date:** 2026-12-26
- **Decision owners:** Smart Farm project
- **Related:** [schema design](../../database/schema-design.md), [ER diagram](../../database/er-diagram.md), [product behaviour](../product-behaviour.md)

## Supersession note

This historical decision described usual/temporary station assignments. The current product model uses one static physical station connection per field and station-owned junction valves attached to fields through a many-to-many relationship. Keep existing assignment rows as historical records; do not use them to choose a current station for new irrigation actions. See ADR-0011.

## Historical context

A station may serve multiple fields, and a field may use a usual station while another station temporarily irrigates it. The current assignment and the station that actually performed a historical irrigation are different facts.

## Decision

- A field has zero or one usual/assigned station at a time.
- A station may be assigned to multiple fields.
- Track field/station assignment history with effective start/end timestamps and whether the assignment is usual or temporary.
- Keep assignment history separate from irrigation events.
- Every irrigation event records the station that actually irrigated the field, even when it differs from the field's usual station.

## Alternatives considered

- Store only a mutable station_id on the field: rejected because it loses prior assignments.
- Infer historical station assignment from the current field record: rejected because current state cannot reliably reconstruct past configuration.
- Use irrigation events as assignment history: rejected because an assignment can exist without an irrigation event, and a run is not an assignment.

## Consequences

- Assignment changes become auditable temporal records.
- Historical reports can distinguish configured assignment from actual irrigation.
- The schema needs tenant-safe references and constraints across farm, field and station.

## Open questions

- Whether temporary assignments are represented as a distinct assignment type or a separate workflow flag.
- Whether overlapping effective assignment periods are allowed for any exceptional use case.

## Related documentation

- [Product behaviour](../product-behaviour.md)
- [Schema design](../../database/schema-design.md)
- [ER diagram](../../database/er-diagram.md)
