# ADR-0010 — Station scheduling, manual field routing and irrigation segments

- **Status:** Superseded by [ADR-0011](0011-station-owned-junctions-and-field-preparation.md)
- **Date:** 2026-12-26
- **Decision owners:** Smart Farm project
- **Related:** [Irrigation scheduling and field-routing specification](../irrigation-scheduling-specification.md), [Irrigation state machine](../irrigation-state-machine.md)

## Supersession note

ADR-0011 replaces this document's mutually exclusive junction ON/OFF indicators, single-active-field assumption, and single-junction routing acknowledgements. Junctions are station-owned physical valves, can be attached to multiple fields, and are acknowledged as a field-level preparation checklist. Other station-level operation, scheduling conflict, audit and safety requirements remain applicable only where they do not conflict with ADR-0011.

## Historical context

A pump station can serve multiple fields through manually operated junctions. The pump may remain running while an operator redirects water from one field to another. Treating an entire pump run as one field-specific irrigation event loses the actual field history. Treating manual junction state as verified hardware state is also unsafe because junctions may be remote from the station and have no electronics or connectivity.

Scheduling introduces a separate risk: a future schedule cannot safely assume that a person will be present to perform a field hot-swap. Schedule conflicts must also be resolved before persistence, not after overlapping executable plans have entered the database.

## Decision

1. **Separate station operation from field irrigation.** One continuous pump operation may contain multiple sequential field-irrigation segments. A hot-swap closes the previous field segment and starts the next at the transition time without falsely stopping/restarting the parent station operation.
2. **Preserve field-level attribution.** Each segment records its farm/station/field, parent operation, actual interval, actor/source and routing acknowledgement where applicable. The parent station operation carries the optional schedule association; do not duplicate it on every segment.
3. **Manual junctions remain outside app control.** The app stores a mutually exclusive, user-reported ON/OFF indicator per station/field connection. Turning one field ON warns that all other indicators for that station will be marked OFF and requires confirmation. The indicator is never sensor evidence or proof of physical routing.
4. **Always remind and require acknowledgement.** Starting now, scheduling, executing a scheduled start and hot-swapping all show a manual-routing reminder even if the target indicator is already ON. Record the actor and time. Advance preparation is allowed; do not impose an arbitrary short expiry on the indicator or acknowledgement. Material changes to the schedule occurrence, station or target field require a new acknowledgement.
5. **Hot-swapping is real-time only.** An operator may perform a field change while irrigation is active where the installation's hydraulic design makes it safe. The operator manually opens/confirms the destination path before closing/confirming the previous path. The app neither controls nor verifies the junctions. If safe hot-swapping is not possible, stop the pump and start a separate operation.
6. **No future hot-swap.** A future schedule must never depend on an automatic continuous-pump field transition. It is a separate scheduled pump operation; the preceding operation must stop, and the new operation must independently pass routing acknowledgement and safety checks.
7. **Station-level scheduling conflicts.** Overlap is checked by station across all its fields. Exact back-to-back intervals are allowed. Conflicts are resolved before saving, with authoritative transactional revalidation. Overlapping active executable schedules must not be stored.
8. **Pre-save choices are private to the initiating user.** Conflict/routing dialogs are not farm-wide notifications. A running irrigation is never silently stopped. Any immediate stop requires explicit confirmation; notify relevant members only after the stop is confirmed.
9. **Unacknowledged scheduled routing holds the schedule.** At due time, absence of acknowledgement means no pump start and an explicit `held` state. Eligible Operators and Managers are notified. An authorized user must choose Start now, Reschedule or Cancel. There is no automatic catch-up. Changing the junction indicator alone does not release the hold.
10. **Manual extension cannot silently displace another schedule.** If an extension conflicts with an upcoming schedule, the user chooses to keep the upcoming schedule (no extension) or prioritize the current irrigation and explicitly choose a new time for the displaced schedule. No automatic time shift.
11. **Notifications and audit are outcome-based.** Preserve actor, reason, station, field, schedule, command and event references. Notify about an actual stop only after its outcome is confirmed/reconciled.

## Alternatives considered

- **Electronically controlled junctions:** rejected as the default because junctions may be miles from the station in remote agricultural locations; adding powered/networked hardware there is often impractical.
- **Treat reported junction indicator as proof:** rejected because no sensor or physical feedback exists.
- **Future automatic hot-swap:** rejected because no operator may be present to change the manual junction, risking irrigation of the wrong field.
- **One event per continuous pump run with one field ID:** rejected because it cannot accurately represent a real-time field change.
- **Client-only conflict checks:** rejected because concurrent users can race and persist overlapping schedules.
- **Automatic catch-up after a held schedule:** rejected because an operator must decide whether the field still needs irrigation.

## Consequences

- The logical schema needs station-operation and field-segment concepts, plus manual junction status and routing acknowledgement history.
- The scheduler must serialize station timelines and reject overlapping active schedules.
- The app needs distinct UI for routing reminders, schedule conflicts, held-schedule recovery, real-time hot-swap and extension conflicts.
- The station controller must enforce local stop deadlines and safe scheduled starts, but it cannot verify remote manual junctions.
- Hardware/hydraulic safety must be validated per installation. The app's confirmation is an operator report, not a physical interlock.
- Regression tests must verify both continuous pump runtime and field-specific irrigation intervals.
- These decisions do not authorize SQL migrations or imply implementation is complete.

## Open questions

- Exact transaction/locking strategy and schedule/operation state names.
- Exact UX location for advance routing acknowledgement.
- Exact association semantics when a field hot-swap occurs during an ad-hoc or scheduled parent operation.
- Safe valve sequence and hydraulic constraints for each actual farm installation.
- Duration calculation when a held schedule is partially executed or recovered.

## Related documentation

- [Irrigation scheduling and field-routing specification](../irrigation-scheduling-specification.md)
- [Irrigation state machine](../irrigation-state-machine.md)
- [Irrigation regression test plan](../irrigation-regression-test-plan.md)
- [Product behaviour](../product-behaviour.md)
- [Legacy irrigation workflow audit](../irrigation-workflow-audit.md)
