# ADR-0011 — Station-owned junctions and field preparation

- **Status:** Accepted
- **Date:** 2026-12-27
- **Decision owners:** Smart Farm project
- **Supersedes:** ADR-0009 and the junction/routing-state portions of ADR-0010
- **Related:** [Product behaviour](../product-behaviour.md), [Irrigation scheduling specification](../irrigation-scheduling-specification.md)

## Context

The earlier model conflated a physical valve with a station-to-field assignment and a mutually exclusive routing indicator. The user clarified that a junction is a physical valve that is opened or closed manually. One station can have multiple valves, and multiple valves may be open at the same time. A valve may serve more than one field, and a field may require more than one valve.

Smart Farm does not operate or independently verify these manual valves. The useful software responsibility is to maintain the physical inventory and remind the operator which valves are associated with the selected field.

## Decision

1. **A junction is a physical valve entity owned by one pump station.** It has its own identity and human-readable name. It is not itself a station/field relationship.
2. **Fields have one static physical station connection.** A field may be unconnected, or connected to one station. Routine temporary/usual station reassignment is not a product workflow.
3. **Junction-to-field attachment is many-to-many.** A field may have multiple junctions attached; one junction may be attached to multiple fields. All junctions attached to a field must belong to that field's one physical station.
4. **Do not maintain mutually exclusive ON/OFF indicators in the app.** Junctions are manually operated. The app must not imply it can set or verify their physical position. Multiple valves may be open simultaneously.
5. **Before irrigation starts for a field, show its attached junctions and require explicit operator acknowledgement** that the relevant valves have been physically tended/prepared. Record the actor, timestamp, target field, operation or schedule occurrence, and the exact attachment set shown to the user.
6. **Acknowledgement is an operator attestation, not physical evidence.** It does not assert that every listed valve is open, that other valves are closed, or that water is flowing. It must never be treated as sensor feedback or proof of a physical valve position.
7. **Scheduled starts require occurrence-specific preparation acknowledgement.** The scheduler must revalidate that the field's junction attachment set still matches the acknowledged snapshot. If it changed, hold the schedule for an authorized person; do not start automatically.
8. **Station operation and station scheduling remain station-scoped.** One pump station has one active pump operation and overlapping schedules for that station conflict, regardless of how many fields or valves are involved.
9. **Do not infer the exact destination or volume of water from the attachment graph.** A shared valve can serve multiple fields, and manual valve positions are not observable. Field attribution is an operator-recorded intent unless independent field-level flow evidence is added later.

## Consequences

- The schema uses station-owned junction inventory plus historical many-to-many junction/field links.
- A field's static station connection is distinct from an irrigation operation or schedule.
- Irrigation acknowledgement records need a child snapshot of all junctions attached to the target field, rather than one selected junction and its reported ON/OFF timestamp.
- The UI should use a checklist/confirmation step, not controls that pretend to open, close or verify valves.
- The previous one-active-ON-per-station constraint and one-active-field-segment-per-station assumption are incompatible with this physical model and must be removed or redesigned.
- Existing assignment records remain historical data; they are not the current source of station routing.

## Alternatives rejected

- A single station/field row representing a valve: rejected because a physical valve can serve multiple fields and a field can require multiple valves.
- One active junction per field: rejected because fields may require multiple valves.
- One active ON valve per station: rejected because several valves may be open simultaneously.
- A temporary station assignment workflow: rejected because station/field plumbing is largely static.
- Treating a user acknowledgement as valve-position feedback: rejected because the app has no independent physical measurement.

## Implementation boundary

This ADR defines the target domain model. It does not authorize hardware control, valve actuation, hydraulic sequencing, or assumptions about safe valve order. Physical installation safety remains installation-specific.
