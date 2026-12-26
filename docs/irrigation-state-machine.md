# Smart Farm — irrigation state machine

**Status:** Behaviour specification draft based on the legacy workflow audit and the user's confirmed decisions.  
**Branch:** `development`  
**Purpose:** Define the intended irrigation lifecycle before designing replacement database tables, RPCs or hardware integrations.

## 1. Confirmed product decisions

The following decisions are confirmed:

1. **Power loss:** pause the irrigation operation, preserve its remaining duration and alert farm members.
2. **Automatic restart:** chosen per irrigation session when a user starts irrigation or creates a schedule. It is not a station-wide default. Power-loss recovery follows the setting attached to the affected session.
3. **Station communication loss:** the station should continue from locally stored instructions where it can do so safely, then report its activity when communication returns.

These are product requirements. They do not imply that hardware currently exists or that the present app can already perform these actions.

## 2. Important distinction: power loss vs communication loss

These are separate failure modes and must have separate detection and handling:

- **Power loss:** the station/controller has evidence that its power supply or pump power is unavailable. The active irrigation is interrupted and paused.
- **Communication loss:** the cloud/app can no longer communicate with a station, but the station may still have power and a working local controller. The station follows its locally stored, previously authorized plan within its safety limits.
- **Unknown state:** the system has insufficient fresh telemetry to determine whether power or the pump is actually available. Unknown must not be silently treated as healthy.

A cloud timeout alone is not proof of power loss. Likewise, a missing power reading must not be interpreted as confirmation that power is available.

## 3. Core domain objects

Keep these concepts distinct in the data model:

- **Schedule:** the user's intended irrigation plan, including target field, station, planned start, requested duration and the session's explicit automatic-restart choice.
- **Ad-hoc irrigation session:** a manually started run also carries its own explicit automatic-restart choice, even when it is not linked to a future schedule.
- **Station operation:** one continuous, actually confirmed pump run at a station. A pause followed by a resume creates a new station operation linked to the same schedule, preserving an auditable history.
- **Field-irrigation segment:** one field's actual irrigation interval within a station operation. A real-time hot-swap closes one segment and opens another without ending the parent operation if the pump remains running.
- **Station state:** the latest known operational state of the station and its active field.
- **Device command:** a requested action sent to a controller, with delivery and acknowledgement state. A command being queued is not proof that it was executed.
- **Device-local plan:** the bounded set of schedules and stop conditions already delivered to the controller so it can operate safely without cloud connectivity.
- **Alert:** a shared farm-scoped occurrence visible to authorized farm members. Its incident lifecycle (open/resolved) is separate from each member's individual acknowledgement.

Every farm-owned record must be scoped to a farm. Every user-initiated action must record the authenticated member who requested it. Device-originated actions must identify the authenticated device.

## 4. Schedule lifecycle

The schedule lifecycle describes the plan, not the physical relay:

| State | Meaning | Typical next states |
|---|---|---|
| `pending` | Enabled and waiting for its planned start | `starting`, `held`, `cancelled`, `failed` |
| `held` | Due schedule requires explicit operator intervention (for example, routing acknowledgement was not recorded); it cannot start automatically | `starting` via explicit Start now, `pending` via explicit reschedule/new occurrence, `cancelled`, `failed` |
| `starting` | A start has been claimed and dispatched; execution is not yet confirmed | `running`, `paused`, `failed` |
| `running` | A station operation is confirmed active | `paused`, `cancelling`, `completed`, `failed` |
| `paused` | Interrupted or deliberately paused; remaining duration is retained | `starting`, `cancelled`, `failed` |
| `cancelling` | A running operation has a stop request; cancellation is not complete until the controller stop outcome is reconciled | `cancelled`, `failed` |
| `completed` | Requested irrigation duration has been fulfilled or explicitly ended as complete | terminal |
| `cancelled` | User/authorized member cancelled the remaining plan | terminal |
| `failed` | The plan could not safely start or continue and needs review | terminal or explicit retry workflow |

A schedule must not be marked `running` merely because a cloud request was accepted. The controller's acknowledgement/telemetry policy must define when execution is confirmed.

A retry should be an explicit transition with an audit record, not an invisible rewrite of a failed schedule. A held schedule is not a failed schedule and must never be auto-retried or started as a catch-up operation. See [irrigation-scheduling-specification.md](irrigation-scheduling-specification.md) for the held-schedule recovery rules.

## 5. Station-operation and field-segment lifecycle

Each continuous actual pump run is recorded as a station operation. Field-specific intervals are recorded separately as child field-irrigation segments.

| Station-operation state | Meaning |
|---|---|
| `starting` | Start command is being delivered or acknowledged; pump operation is not yet confirmed |
| `running` | Controller evidence confirms the pump operation is active |
| `stop_pending` | A stop was requested but the controller has not confirmed the physical outcome; the station remains occupied |
| `state_uncertain` | Available evidence cannot establish whether the pump is still running; the station remains unavailable until reconciled |
| `interrupted` | The pump run stopped before its intended duration (power loss, manual pause, or a local safety stop) |
| `completed` | The pump run ended at its stop condition |
| `failed` | Start/stop could not be completed or verified under the defined policy |

A station operation should retain:
- farm and station;
- optional schedule reference;
- trigger/source (manual, scheduled, automatic restart, local controller);
- requesting member when user-initiated;
- the immutable per-session auto-restart choice;
- actual pump start/stop timestamps, device identity, command references and controller evidence;
- requested/planned duration, measured elapsed duration where available, and stop/interruption reason.

Each field-irrigation segment should retain:
- farm, station, field and parent operation;
- actual segment start/end;
- actor/source and field-switch reason;
- relevant routing acknowledgement.

Do not put the schedule reference redundantly on each segment. A station operation may contain multiple sequential field segments. A real pump stop followed by resume creates a new station operation linked to the same schedule; a hot-swap does not. Do not overwrite an interrupted operation when resuming; preserve it and create a new operation.

## 6. State transitions and required behaviour

### 6.1 Manual start

1. Verify the member belongs to the farm and has permission to operate the station.
2. Verify the field belongs to the same farm and is eligible for that station.
3. Verify the station is not already irrigating another field and has passed cooldown/interlock checks.
4. Verify the station's local safety state and required power/telemetry conditions.
5. Create an idempotent start command and claim the station atomically.
6. Record the event as starting; change it to running only when the controller confirms the start under the agreed acknowledgement policy.
7. Make the resulting state visible to all authorized farm members in realtime.

If any check fails, do not partially update the event, schedule and station state. Record a clear failure result.

### 6.2 Manual stop

1. Authorize the member and create an idempotent stop command.
2. The controller must stop the pump locally and report the result.
3. Close the current event with the actual stop time and a manual stop reason.
4. If the event belongs to a schedule and meaningful duration remains, pause that schedule and retain the remaining duration. If no meaningful duration remains, complete it.
5. Record who requested the stop and expose the result to farm members.

A stop request must have priority over a queued start/restart for the same station. The controller must not execute a stale start after a newer stop instruction.

### 6.3 Scheduled start

1. The authoritative scheduler claims a due pending schedule atomically. Only one worker/controller may claim it.
2. Validate farm/station/field consistency, station availability, schedule overlap policy, cooldown, current device status and power status.
3. Ensure the controller has the schedule and its hard stop condition locally before allowing operation.
4. Dispatch an idempotent start instruction.
5. Confirm start from the controller; create/advance the station operation and schedule to running.
6. If the station is offline, do not pretend the cloud started it. If the schedule was already delivered and remains valid locally, the station may execute it under section 6.8. Otherwise leave it pending or mark it failed according to an explicit expiry policy.

Only one authoritative scheduling processor should exist. The legacy cron job and app-called RPC must not both independently start schedules.

### 6.4 Normal automatic stop

- The controller must enforce the stop deadline locally, even without cloud connectivity.
- The server-side scheduler may also monitor deadlines, but it must not be the only mechanism capable of stopping irrigation.
- The controller reports the actual stop time and reason.
- The station operation is closed and the linked schedule becomes completed only after the stop outcome is confirmed or reconciled under a documented timeout policy.
- A missing stop acknowledgement moves the operation to `stop_pending` or `state_uncertain`, creates an alert and keeps the station occupied; it must not be silently recorded as a successful physical stop.

### 6.5 Manual pause and resume

**Pause:**
- Stop the active run safely.
- Close the current station operation as interrupted with reason `manual_pause`.
- Calculate and persist remaining duration from the original requested duration and trusted elapsed time.
- Set the schedule to paused and make the pause visible to farm members.

**Resume:**
- Require the schedule/session still to be valid and not cancelled/expired.
- Recheck station availability, power, cooldown and safety interlocks.
- A deliberate manual pause is not a power-loss interruption. It must not trigger the power-restoration auto-restart policy; resuming after a manual pause requires an authorized user action.
- Create a new station operation linked to the original schedule; do not reopen the previous operation.
- Set the new local stop deadline from the remaining duration.

### 6.6 Power loss: pause and alert

When a reliable station/controller signal confirms power loss during irrigation:

1. The controller must enter its safe power-loss behaviour. The pump/relay must not be assumed to remain controllable if the controller itself has lost power.
2. Record the active station operation as interrupted with reason `power_loss`.
3. Preserve remaining duration using the best trusted timing source available. Record uncertainty if the controller lost power before it could persist the exact value.
4. Set the schedule to paused, unless the remaining duration is exhausted or an explicit cancellation/failure rule applies.
5. Create a farm-scoped alert visible to all authorized members. The alert should identify the station, field, time and interruption reason without exposing data to other farms. Each member acknowledges it independently; one member's acknowledgement must not change another member's acknowledgement state. Resolving the underlying incident is separate.
6. When power returns, do not automatically assume the station is safe or ready. Confirm stable power, controller health, current configuration, station availability and fresh telemetry before any restart.

If power status becomes unknown or stale rather than explicitly false, raise a telemetry/device-status alert and prevent a new cloud-initiated start until the safety policy can establish a safe state. A locally running controller may continue only within its pre-authorized local safety limits.

### 6.7 Optional automatic restart after power restoration

Automatic restart is a per-session choice, not a station preference. When a user manually starts irrigation or creates a schedule, the start/scheduling flow must ask whether that particular session may automatically restart after a power-loss interruption. Store that choice with the resulting irrigation session/schedule so recovery uses the policy that was in force for the affected operation. Do not silently inherit a station-level default.

This policy applies only to eligible power-loss interruptions. A deliberate manual pause is a different action and must never be automatically resumed by this power-restoration policy.

When enabled for the affected session and the interruption is eligible:

1. Confirm power has returned and remained stable for a configured validation period.
2. Confirm the controller is healthy and required telemetry is fresh.
3. Confirm the schedule is still paused, not cancelled, not expired and has remaining duration.
4. Confirm the station is not occupied by another operation and all interlocks/cooldown rules pass.
5. Reconcile any locally recorded activity before issuing another start.
6. Start only the remaining duration, never the original full duration.
7. Create a new event linked to the schedule and record the restart reason as automatic power-restoration recovery.
8. Notify farm members that irrigation resumed.

If any check fails, leave the schedule paused and alert members; do not repeatedly retry in a tight loop.

**Configuration scope — CONFIRMED:** the user chooses auto-restart separately for each manually started irrigation session or scheduled irrigation. There is no station-level default or inheritance. For a scheduled operation, the choice is stored with that schedule; for an ad-hoc manual run, it is stored with that run/session. The legacy database had station/device and schedule auto-restart fields, but the new model must not preserve ambiguous competing sources of truth.

### 6.8 Communication loss: local operation

The confirmed requirement is that a station should continue from locally stored instructions when cloud communication is lost, where the controller has the capability to do so safely.

Before connectivity is lost, the controller should have received:
- only schedules authorized for that station and farm;
- start time, target field and duration;
- hard local stop deadline and maximum runtime;
- schedule version/identifier and idempotency key;
- expiry/validity window and cancellation/version information;
- required local safety limits and configuration.

While offline, the controller:
1. Executes only valid, previously delivered instructions.
2. Enforces stop times, maximum runtime, cooldown and local hardware interlocks itself.
3. Rejects unknown, expired, superseded or malformed instructions.
4. Records start/stop/interruption events in durable local storage where possible.
5. Does not invent new schedules or accept commands from an unauthenticated source.
6. Raises a local fault/indicator if it cannot safely operate or persist the required state.

When connectivity returns:
1. Authenticate the device.
2. Upload queued events and telemetry with original device timestamps and server receipt timestamps.
3. Use event/command IDs to make synchronization idempotent; retries must not create duplicate events.
4. Reconcile the controller's actual state with cloud state before dispatching new commands.
5. Resolve schedule cancellations or edits that occurred while offline. A newer cloud cancellation/version must prevent an obsolete local schedule from starting again.
6. Notify farm members about offline activity and any unresolved discrepancy.

**Critical limitation:** this requirement depends on controller hardware/software that can store plans, enforce stop conditions and record activity without cloud access. The current repository only simulates database relay state; this capability must be designed and tested when the hardware/controller is selected. If the controller cannot guarantee local safe operation, it must fail safe rather than continue blindly.

### 6.9 Station busy, overlapping schedules and concurrent members

- One station can serve multiple fields, but only one field may be actively irrigated by that station at a time under the current operating model.
- Preserve the accepted conflict choices: stop the current irrigation immediately and create the new schedule; continue the current irrigation until the explicitly agreed stop deadline and then start the separate new schedule; or cancel. Never silently stop or automatically hot-swap. Exact back-to-back schedule boundaries are allowed.
- The UI can explain conflicts, but the database/authoritative scheduler must enforce them transactionally.
- Concurrent requests from different farm members must serialize safely. A second start cannot claim an already active station.
- All actions must be attributed to the requesting member and broadcast to authorized members.
- Alert acknowledgement is per member. The shared alert remains visible as unacknowledged to other members until each acknowledges it; incident resolution is tracked separately.
- Role permissions must distinguish viewing live status from starting, stopping, editing schedules, changing safety settings and managing membership.

### 6.10 Cancellation

- A pending schedule can be cancelled immediately.
- A paused schedule can be cancelled and must never auto-resume.
- Cancelling a running schedule must issue a stop command and only complete cancellation after the controller's stop outcome is reconciled.
- A cancellation must increment/version the schedule so a stale offline copy cannot later execute.
- Record who cancelled it, when and why.

### 6.11 Device/controller offline or unresponsive

Communication loss is not itself proof that irrigation stopped.

- Show station state as `offline/unknown`, not confidently on or off, when no fresh report is available.
- If a locally cached schedule exists, it may continue only under the local policy in section 6.8.
- If a stop command is pending while offline, flag that the cloud cannot confirm the stop. The controller must still enforce its local maximum runtime/deadline.
- On reconnection, reconcile actual state before allowing another start.
- Raise a farm alert for loss of communication and for unresolved command acknowledgements.
- Never send a delayed start blindly after reconnect; revalidate schedule version, cancellation, expiry, station state and authorization.

## 7. State transition summary

| Trigger | Schedule result | Event result | Alert |
|---|---|---|---|
| Manual start accepted and confirmed | unchanged for ad-hoc run; running for scheduled run | new station operation running | optional operational notification |
| Normal timed stop | completed when duration fulfilled | completed | normally none |
| Manual pause with time remaining | paused; requires deliberate user resume | current event interrupted: manual_pause | notify farm members |
| Power loss | paused with remaining duration | interrupted: power_loss | required farm alert |
| Power restored, session auto-restart off | remains paused | no new event | recovery/status notification |
| Power restored, session auto-restart on and checks pass | starting then running | new event running | required restart notification |
| Manual pause | remains paused until an authorized user resumes | no automatic new event | pause notification |
| Power restored, checks fail | remains paused | no new event | required fault alert |
| Communication lost, valid local plan | schedule may continue locally | controller records actual station operation and field segments | required offline alert |
| Communication lost, no safe local plan | pending/paused/failed per expiry policy; never falsely running | no confirmed new station operation | required offline/safety alert |
| User cancels pending/paused plan | cancelled | no active event | audit record |
| User cancels running plan | cancelling until stop reconciled, then cancelled | interrupted/completed per actual outcome | alert if stop unconfirmed |

## 8. Required invariants

These rules must always hold, regardless of app state or number of farm members:

1. A station cannot have two simultaneous active station operations.
2. A station operation belongs to one farm and one station; each child field segment belongs to the same farm/station and one field.
3. A station can irrigate only one field at a time under the current model.
4. A schedule cannot start if cancelled, expired, already claimed or superseded.
5. A retry/replayed message cannot create a duplicate start, stop or event.
6. A schedule's remaining duration cannot increase during pause/resume recovery.
7. A stop deadline is enforced locally by the controller when operating offline.
8. Unknown/stale power or device state is never silently treated as confirmed healthy.
9. Only authorized farm members can request operations; device commands are authenticated independently.
10. Every state-changing action has an audit record with actor, source, timestamp and outcome.
11. All authorized farm members see the same reconciled operational state; one member's client is never the source of truth.
12. A cloud database update is not physical actuation confirmation. Physical state requires a controller acknowledgement/telemetry signal.

## 9. Architecture implications (working direction; not yet hardware selection or implementation)

The working architecture is **cloud coordinates farms; each station's Raspberry Pi operates that station**. Each station is expected to have one primary Pi acting as local controller/gateway. It communicates with the cloud when connected, but it must be able to execute valid cached irrigation instructions, enforce local stop limits, record events and buffer telemetry while offline. ESP32 or other modules may act as subordinate sensor/communications nodes and normally report through the Pi. Direct-to-cloud modules remain an optional future exception.

The station hardware model must distinguish:
- Incoming mains availability, measured independently by a mains-presence sensor.
- Relay commanded state and relay-reported physical state.
- Pi/device connectivity and health.
- UPS/battery state and remaining backup capacity.

A battery-backed Pi can detect and report an outage only while its own backup power and monitoring path remain operational. The mains monitor must observe the incoming supply independently of the UPS output. If backup capacity becomes critical, the Pi should persist state and perform a controlled shutdown. Battery backup does not replace electrical protection or a fail-safe relay/control design. The exact circuit and ability to switch the relay during each failure mode must be validated during hardware design.

The eventual implementation will need:

- One authoritative schedule-claiming/processing mechanism, replacing the competing legacy cron/RPC paths.
- Transactional server operations for start, stop, pause, resume, cancellation and schedule conflict enforcement.
- Idempotent device commands and acknowledgements, addressed to an actuator and delivered through the station Pi.
- A durable Pi-local schedule/command queue with versioning and expiry.
- A local sensor/module ingestion path (for example wired or wireless ESP32 links) and buffered cloud synchronization.
- Independent mains-presence and UPS/battery monitoring, separate from relay state.
- Local maximum-runtime, stop-deadline and hardware interlocks.
- Explicit telemetry freshness/quality and unknown states.
- Farm-scoped alerts and realtime updates for authorized members; per-member acknowledgement state is independent.
- Role/permission checks at the server boundary, not just in the mobile UI.
- Audit history for both cloud-initiated and controller-initiated transitions.

This is a working architecture, not a hardware purchase or final engineering specification. It does not select a specific Pi model, ESP board, Blues Notecard, LoRa/Wi-Fi/wired protocol, battery chemistry/capacity, electrical safety circuit, timeout value or Supabase implementation.

## 10. Open decisions before implementation

These are deliberately left open rather than guessed:

1. ~~Auto-restart setting scope and precedence~~ **RESOLVED:** chosen per manual irrigation session or schedule; no station-level default.
2. Power-restoration stability duration and telemetry freshness thresholds.
3. What counts as a meaningful remaining duration (legacy code used a one-minute threshold).
4. How to calculate remaining time if the controller loses power before persisting its last state.
5. Maximum offline plan validity and how schedule edits/cancellations invalidate cached instructions.
6. What the controller must do if its local clock is inaccurate or loses time synchronization.
7. How long to wait for command acknowledgement before declaring the cloud view uncertain.
8. **Manual pause auto-restart eligibility — RESOLVED:** manual pause never triggers automatic restart; an authorized user must resume it.
9. **Farm role baseline — RESOLVED:** Owner, Manager, Operator and Viewer responsibilities are defined in [ADR-0002](decisions/0002-multi-farm-membership-and-roles.md) and [product-behaviour.md](product-behaviour.md). The detailed permission matrix for individual administrative actions and safety settings remains to be completed.
10. ~~Whether an offline schedule can start without prior delivery~~ **RESOLVED:** it cannot. An offline schedule may execute only when a valid, authorized, unexpired plan was delivered and persisted locally before connectivity was lost.

## 11. Test scenarios required before hardware activation

At minimum, test:

- Manual start/stop and two simultaneous start requests from different members.
- Two overlapping schedules submitted concurrently.
- Scheduled start when power is confirmed false, true, missing or stale.
- Power loss during a manual run and during a scheduled run.
- Power restoration with auto-restart enabled and disabled.
- Power restoration while another schedule is queued or the station is occupied.
- Controller offline before a schedule is delivered; offline after a schedule is cached; offline during a run.
- Local stop deadline reached with no cloud connection.
- Cancellation/edit while the station is offline, followed by reconnect.
- Duplicate/replayed start, stop, acknowledgement and telemetry messages.
- Controller reboot during a run and recovery of locally persisted state.
- Failed/missing stop acknowledgement.
- Cross-farm access attempts and members with view-only permissions.
- Realtime visibility of every state transition to all authorized members.

## 12. Relationship to the legacy audit

The legacy workflow and SQL findings are recorded in [irrigation-workflow-audit.md](irrigation-workflow-audit.md). This specification preserves the identified user-facing behaviours while replacing unsafe implementation details. In particular:

- Preserve manual and scheduled irrigation, event history, pause/resume, remaining time, timed stop, schedule conflict choices and power-loss interruption.
- Preserve optional automatic restart as a deliberate feature, but do not assume the old short-lived SQL implementation was reliable or continuously active.
- Replace the competing cron/RPC start processors with one atomic authority.
- Do not carry forward the legacy fail-open handling of missing power telemetry.
- Do not treat cloud database state as proof that a physical pump has switched.
- V1 uses one-time schedules only. Recurring schedules and templates are explicitly deferred; do not carry legacy recurrence fields into the v1 schema.

**No application code, SQL migration or live database has been changed. This document specifies intended behaviour only.**


## 13. Scheduling, routing and field-segment specification

The detailed accepted rules for station-level schedule conflicts, manual junction indicators, routing acknowledgements, real-time hot-swapping, no future hot-swapping, held schedules, recovery, extensions and field-segment history are maintained in [irrigation-scheduling-specification.md](irrigation-scheduling-specification.md) and [ADR-0010](decisions/0010-station-scheduling-and-manual-field-routing.md).

The following invariants supplement the state machine above:

1. One continuous pump operation may contain multiple sequential field-irrigation segments.
2. A field hot-swap closes the previous segment and opens the destination segment; it does not stop/restart the parent station operation unless the pump actually stops.
3. Manual field junctions are not controlled or verified by Smart Farm. A reported ON indicator is not proof of physical routing.
4. The routing reminder is always shown for starts, schedules and hot-swaps, regardless of the indicator. Record explicit acknowledgement separately from the indicator.
5. Hot-swapping is real-time only. Future schedules are separate pump operations and never automatically redirect a continuously running pump to another field.
6. Station schedule conflicts are checked across all fields served by that station and rejected transactionally before overlapping active schedules can be committed.
7. A scheduled occurrence without routing acknowledgement is held and cannot start or catch up automatically. Recovery requires an authorized Start now, Reschedule or Cancel decision.
8. Pre-save conflict dialogs are private to the initiating user. Notifications about actual stops/starts/holds follow the existing recipient and personal-preference rules.
9. An extension that conflicts with an upcoming schedule requires an explicit choice; prioritizing the current run requires the operator to choose a new time for the displaced schedule.
10. A command or database update is not proof of physical pump actuation. Controller outcomes must be reconciled before the app reports confirmed physical state.

No database migration or controller implementation is implied by these requirements.
