# ADR-0011 — Simple shared manual-junction model

- **Status:** Accepted
- **Date:** 2026-12-27
- **Decision owners:** Smart Farm project
- **Supersedes:** The manual-junction indicator and routing assumptions in ADR-0010 and the corresponding sections of the irrigation scheduling specification.

## Context

The earlier model treated a junction as a station-to-field connection with a reported ON/OFF state. It assumed that only one junction per station could be ON, and that a field change was a mutually exclusive routing switch.

That does not describe the physical installation. A junction is a physical valve. A valve may control a branch containing further valves, and multiple valves may need to be prepared for one field. A valve may also be relevant to more than one field.

The app does not operate these valves and has no independent way to verify their physical positions.

## Decision

1. **A junction is a physical valve.** Each junction belongs to one pump station and has its own identity and human-readable name.
2. **Fields and junctions are many-to-many.** A field may have several attached junctions. A junction may be attached to several fields. The association is a simple list; do not model pipe topology, parent/child junctions, branch graphs or hydraulic calculations.
3. **Do not store an app-reported ON/OFF valve state.** Smart Farm does not control or verify these manual valves. Do not treat an operator acknowledgement as a persistent valve state or physical evidence.
4. **Acknowledge preparation before irrigation.** Before a user requests irrigation for a field, show the complete list of junctions attached to that field and require the user to confirm that they have physically prepared the necessary valves.
5. **Record the acknowledgement with the request.** Store the authenticated user, server timestamp, target field, station, and the exact set of attached junctions shown at acknowledgement time. This is an operator attestation, not proof of actual valve position or water flow.
6. **Schedules require their own acknowledgement.** Creating or materially editing a schedule requires acknowledgement for that schedule version. A scheduled occurrence without a valid acknowledgement is held and must not start automatically.
7. **No inferred exclusivity.** The many-to-many associations do not imply that one valve can serve only one field, that only one valve can be prepared at a station, or that one field is the only possible recipient of water. Do not use association data to invent mutually exclusive valve states or routing transitions.
8. **Keep pump safety separate.** Station operation limits, controller health, power checks, independent pump feedback, stop deadlines and command/evidence reconciliation remain in force. A junction acknowledgement does not bypass any pump safety requirement.

## Consequences

- Replace the station/field junction row with a physical junction catalogue plus a many-to-many junction/field association.
- Replace single-junction status snapshots with an immutable acknowledgement snapshot containing all junctions attached to the target field at the time of acknowledgement.
- Retire the one-ON-per-station constraint and all UI that presents app-maintained valve ON/OFF state as a routing indicator.
- Update start, schedule, scheduler and recovery paths to validate the acknowledgement snapshot against the current field/junction associations.
- Preserve historical acknowledgement records and actor attribution.
- Keep the existing station operation and field-segment model separate from this physical catalogue. Any change to simultaneous field-irrigation semantics must be made explicitly; it must not be inferred from the junction links.

## Alternatives rejected

- **Hierarchical valve topology:** rejected for v1. A flat list of valves attached to fields is sufficient; the app does not need to understand pipe branches.
- **One valve row per station/field pair:** rejected because it duplicates one physical valve when it serves multiple fields.
- **Persistent reported ON/OFF state:** rejected because it can be mistaken for physical verification and imposes false mutual exclusion.
- **Automatic valve operation:** rejected. The valves remain manually operated and outside app control.

## Implementation notes

The old station/field junction table and its ON/OFF history are legacy structures. Do not silently reinterpret existing rows as physical valves. Preserve existing records until dependencies and any real farm data have been migrated deliberately. The development simulator fixture's station assignment is synthetic and must remain intact unless its own tests are updated explicitly.
