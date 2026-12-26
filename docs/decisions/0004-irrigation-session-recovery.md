# ADR-0004 — Per-session irrigation recovery after power loss

- **Status:** Accepted
- **Date:** 2026-12-26
- **Decision owners:** Smart Farm project
- **Related:** [ADR-0003](0003-station-local-control.md), [irrigation state machine](../irrigation-state-machine.md)

## Context

Power loss can interrupt a run. Some sessions may safely resume after power is restored, while others should remain paused. A station-wide default cannot express the intent of the person who created each operation. Manual pause is a deliberate user action and must not be treated as power-loss recovery.

## Decision

- Power loss interrupts/pauses the active irrigation operation, preserves remaining duration as accurately as possible and creates a farm alert.
- Automatic restart is an explicit choice made separately for each manually started session or schedule.
- Store the choice with that session/schedule. There is no station-level default or inheritance.
- If enabled, restart only after stable power, healthy controller, fresh telemetry, valid schedule state, available station and satisfied safety interlocks. Restart only the remaining duration.
- If disabled or any validation fails, remain paused and alert as appropriate.
- Manual pause never triggers automatic restart. Resuming after manual pause requires an authorized user's explicit action.
- Communication loss is distinct from power loss. A station may continue only from a valid previously delivered local plan within local safety limits.

## Alternatives considered

- Station-level auto-restart preference: rejected because it can contradict the intent for a specific run.
- Always restart automatically: rejected because not every irrigation operation should resume unattended.
- Never restart automatically: rejected because the user wants an explicit opt-in option for eligible sessions.
- Treat manual pause as eligible: rejected because it would undo deliberate human intervention.

## Consequences

- The start and schedule flows must capture the per-session choice.
- Recovery must know the interruption reason and distinguish manual pause from power loss.
- Remaining duration and local execution history must be persisted reliably.
- The UI must explain that auto-restart applies to power-loss recovery only, not manual pause.

## Open questions

- Power stability interval, telemetry freshness thresholds and minimum remaining duration.
- Recovery if controller power fails before it can persist exact remaining time.
- Offline-plan validity and local clock drift.

## Related documentation

- [Irrigation state machine](../irrigation-state-machine.md)
- [Irrigation workflow audit](../irrigation-workflow-audit.md)
- [Schema design](../../database/schema-design.md)
