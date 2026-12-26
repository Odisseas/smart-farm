# ADR-0003 — Station-local control with cloud coordination

- **Status:** Accepted direction; hardware and protocol details remain open
- **Date:** 2026-12-26
- **Decision owners:** Smart Farm project
- **Related:** [ADR-0004](0004-irrigation-session-recovery.md), [architecture](../architecture.md), [irrigation state machine](../irrigation-state-machine.md)

## Context

Irrigation must not depend on a mobile app remaining open or on continuous cloud connectivity. A cloud timeout does not establish that the station has lost power or that irrigation has stopped.

## Decision

The working architecture assigns one primary Raspberry Pi controller/gateway to each pump station. The cloud coordinates farms, members, permissions, schedules, alerts, history and shared visibility. The station controller is the local operational authority for its station.

The controller is expected to store authorized plans, enforce local stop deadlines and safety limits, record actual activity, buffer readings/events while disconnected and reconcile with the cloud on reconnect. ESP32 or other modules may act as subordinate sensor/communication nodes reporting through the Pi.

This is an architectural direction, not a claim that hardware has been purchased, installed or implemented. Do not prematurely select a board model, radio, protocol, sensor interface or electrical circuit.

## Alternatives considered

- Cloud-only relay control: rejected as the sole operating model because cloud connectivity must not be required for local stop enforcement.
- Direct-to-cloud sensor/actuator modules as the default: not selected; a local station authority gives a clearer place for bounded offline execution and reconciliation.
- Multiple coordinating primary controllers per station in v1: deferred; one primary controller per station is the working model.

## Consequences

- Cloud command acceptance is not physical actuation confirmation.
- Local plans require versioning, expiry, cancellation handling, durable state and idempotent synchronization.
- The Pi must enforce maximum runtime and stop deadlines independently of cloud availability.
- Mains presence, relay state, controller health/connectivity and UPS state are separate signals.
- Electrical fail-safe design and interlocks require engineering validation before hardware activation.

## Open questions

- Exact Pi model, operating system, secure device identity and update mechanism.
- Sensor/module interfaces and wired/wireless transport.
- Local storage durability, clock synchronization and offline-plan expiry.
- Relay circuit, UPS sizing, electrical protection and fail-safe behaviour.
- Controller acknowledgement and telemetry freshness thresholds.

## Related documentation

- [Architecture](../architecture.md)
- [Irrigation state machine](../irrigation-state-machine.md)
- [Irrigation workflow audit](../irrigation-workflow-audit.md)
