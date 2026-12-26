# Smart Farm — irrigation database implementation design

**Status:** Migrations 011–015 are merged into `development` through PR #8 (merge commit `be1772c7826b0c5e28c425a7d1aac7ff52864683`); merge-triggered clean-database CI passed 575/575 assertions across fifteen suites on that exact commit (run `52023842377`). Migration 016 is proposed in draft PR #11 and is not merged or applied to any hosted database.  
**Branch:** `feature/schedule-lifecycle-rpcs`  
**Base:** latest `development` commit `e5e697102fa70964dfcfdb46f67930b9a9747518`  
**Governing behaviour:** [Irrigation state machine](irrigation-state-machine.md), [scheduling and field-routing specification](irrigation-scheduling-specification.md), [ADR-0010](decisions/0010-station-scheduling-and-manual-field-routing.md).

This document resolves the database structure and migration order. It does not choose a device protocol, hardware safety circuit, scheduler hosting mechanism, or physical actuation policy beyond the accepted specifications.

## 1. Non-negotiable distinctions

1. A schedule is intended work, not evidence that a pump ran.
2. A station operation is one continuous pump run. A pause followed by resume creates a new operation.
3. A field-irrigation segment is one field's actual interval inside an operation. A real-time field switch closes one segment and opens another without ending the operation when the pump never stopped.
4. A routing acknowledgement is a human acknowledgement tied to the exact schedule version or real-time operation context and exact physical junction generation. The destination indicator snapshot must be ON; a field-switch acknowledgement also snapshots the previous junction OFF. These user-maintained indicators and acknowledgements are not physical proof.
5. A command is a request. Delivery, acknowledgement, controller-reported state and independent physical feedback remain distinct.
6. Farm membership and permissions authorize human actions. A device is a separate identity and can act only for its registered station.
7. Cloud coordination and station-local execution are separate. A valid cached plan may continue offline only within its explicit expiry, stop deadline and safety limits.

## 2. Migration boundaries

Keep each layer independently reviewable and testable.

### Migration 011 — schedules, immutable plan versions and scheduled routing acknowledgement

Create:

- `irrigation_schedules`: one row per one-time scheduled occurrence and its lifecycle. Recurrence/templates remain deferred.
- `irrigation_schedule_versions`: immutable snapshots of the station, field, planned start, requested duration and per-schedule power-restoration auto-restart choice. Every material edit or explicit reschedule creates a new version.
- `irrigation_schedule_history`: append-only state/action history with actor/source, reason and timestamp.
- `routing_acknowledgements`: initially the scheduled-occurrence acknowledgement, tied by FK to an exact immutable schedule version.

The schedule root carries current state and the current plan projection needed for authoritative queries. The immutable version is the audit/reference point. Acknowledgements reference the immutable version, so changing station, field, time or duration cannot accidentally reuse an earlier acknowledgement.

A one-time schedule row represents one occurrence; do not introduce a separate recurrence engine or recurring-template fields in v1.

### Migration 012 — station operations, field segments and real-time routing acknowledgement

Create:

- `station_operations`: one continuous station pump-run lifecycle, with manual/scheduled/recovery source, user attribution, optional schedule/version association, per-session auto-restart choice, requested/remaining duration and controller evidence references.
- `field_irrigation_segments`: actual field intervals within an operation, including actor/source, start/end reasons and the routing acknowledgement used.
- `station_operation_history`: append-only operation transitions and reconciliation evidence.

Extend `routing_acknowledgements` to support real-time `manual_start` and `field_switch` contexts. A manual start records that the destination path was checked/opened. A field switch records both operator confirmations: destination path open and previous path closed. These are operator reports, not sensor verification.

Database constraints must enforce at most one active operation per station and at most one open field segment per station. `starting`, `running`, `stop_pending` and `state_uncertain` all occupy the station. A stop request or uncertain state does not free the station.

### Migration 013 — safety profiles, commands and versioned station-local plans

Create:

- `station_safety_settings`: explicit per-station maximum runtime, cooldown, power-stability and telemetry-freshness limits. No defaults are invented; an incomplete profile blocks executable plans.
- `device_commands`: ordered, idempotent, expiring requests addressed to the registered primary station controller and pump relay actuator. A newer stop may supersede an older queued start for the same operation.
- `device_plans` and `device_plan_items`: immutable, versioned snapshots of only the schedules/configuration authorized for a station, with explicit validity and copied safety limits. A plan is built with its items and published atomically; published plans cannot be extended or rewritten.

Commands and plans are not general human-readable tables. Human clients receive only safe status through scoped RPCs. Device exchange occurs only through a future trusted ingress/command boundary that authenticates the device and binds it to its registered farm/station. No credential format or transport is selected here.

### Migration 014 — junction generations and routing evidence

- Allow a retired physical station/field junction to be replaced by a new active catalogue generation while preserving the retired row and all history. Enforce at most one active catalogue row per station/field pair.
- Bind every routing acknowledgement to the exact destination junction generation and capture its reported status/update timestamp at acknowledgement time.
- For a field switch, also bind the exact previous junction generation and capture its reported OFF status/update timestamp. The acknowledgement remains a user attestation, never physical proof.
- Validate junction state and retirement under the station lock so a concurrent status change or retirement cannot make an acknowledgement stale while it is being recorded.

### Migration 015 — station power state and safety-profile administration

- Add one `station_power_state` projection per station, initialized to `unknown`. A trusted ingestion path may update it only from a valid, station-level sensor with `measurement_type = 'mains_power_present'`; encode available/unavailable as 1/0 and retain the exact source reading plus device-reported and server-received timestamps.
- Treat a stale mains reading as unknown for safety decisions using the station's configured `telemetry_max_age_seconds`; retaining a last-known value is not fresh confirmation.
- Keep the three facts separate: `device_state` reports controller connectivity/health, `station_power_state` reports incoming mains availability, and `actuator_state` reports desired/controller-reported pump-relay state. Never infer one from another or infer relay actuation from a command.
- Add append-only `station_safety_settings_history` with previous/current complete profile snapshots, actor, reason and server timestamp. An Owner/Manager `farm.safety.manage` RPC creates/updates the complete profile atomically with its history row. Do not invent runtime, cooldown, power-stability or telemetry-freshness defaults.

### Migration 016 — schedule lifecycle RPCs and scheduler claims

Add narrow authenticated RPCs and trusted scheduler operations for:

- create/edit/cancel schedules and resolve held occurrences;
- acknowledge a scheduled occurrence against its exact current schedule version and junction snapshot;
- claim due schedules, hold those missing routing acknowledgement or failing current assignment/power/safety checks, and release expired claims safely;
- explicit Start-now, Reschedule and Cancel resolution for held schedules.

Schedule mutations lock farm, station and schedule in a consistent order, revalidate field assignment at the scheduled instant, enforce station timeline conflicts and write schedule version/history/idempotency outcome atomically. A stored acknowledgement is rechecked against the current junction generation/status before execution. Trusted scheduler claims revalidate current assignment, fresh mains-power evidence, the configured safety profile, junction evidence and station occupancy; a failed check holds the occurrence instead of attempting a start.

Active-operation conflict choices are implemented with migration 017's operation lifecycle, because choosing immediate stop or stop-at-schedule-start must atomically record the human decision, change the operation's stop lifecycle and enqueue the corresponding stop request. Do not silently stop or automatically shift a schedule.

### Migration 017 — station operation lifecycle RPCs

Add authenticated RPCs for manual start, stop, pause, resume, real-time field switch, extension and displaced-schedule resolution, plus trusted power-loss interruption/recovery. Also implement the explicit active-operation/schedule conflict choices: stop the current operation immediately, or preserve it until the new schedule's start and request a stop then; retain Cancel. If the scheduled occurrence cannot pass routing and safety checks after the stop, keep it held and notify members rather than starting it.

- A manual start creates the starting operation, routing acknowledgement and start command atomically; the actual field segment is created only after controller start evidence.
- A field switch creates the exact junction acknowledgement and closes/opens field segments atomically without ending the station operation when the pump remains running.
- A manual pause never qualifies for automatic restart. Power-loss recovery follows the affected operation's per-session setting and creates a new continuation operation.
- Stop commands are requests; operation completion requires controller evidence. Unknown/stale power or telemetry state fails closed.

The RPCs derive human identity from `auth.uid()`; they never accept a caller-supplied actor ID. Every action validates again after taking locks and commits state, history, acknowledgement, command and idempotency outcome atomically.

### Migration 018 — trusted device and plan boundary

Add narrowly scoped server-only functions for publishing/fetching station plans, claiming commands, recording device delivery/acknowledgement/results, updating station mains state and reconciling controller evidence. Do not expose service-role credentials or direct table writes to devices. Device authentication and transport remain an explicit later implementation decision.

Do not expose a generic service-role write endpoint.

## 3. Schedule data and invariants

### `irrigation_schedules`

The mutable lifecycle row should include:

- `id`, `farm_id`, `created_by`, `updated_by`, `created_at`, `updated_at`;
- current `station_id`, `field_id`, `scheduled_at`, positive `planned_duration_seconds`, and `version`;
- `remaining_duration_seconds` for interruption/recovery, bounded from zero to the current plan's requested duration;
- `auto_restart_after_power_loss`, immutable per current schedule version and copied into each resulting operation;
- lifecycle status: `pending`, `held`, `starting`, `running`, `paused`, `cancelling`, `completed`, `cancelled`, `failed`;
- hold/cancel/claim metadata and explicit reason/actor attribution where applicable.

The exact status graph is governed by the state-machine specification. Do not equate `starting` with a confirmed pump run. A held schedule is intervention-required, not failed. It never auto-catches-up.

### `irrigation_schedule_versions`

Each version snapshots `station_id`, `field_id`, `scheduled_at`, `planned_duration_seconds`, `auto_restart_after_power_loss`, actor, timestamp and reason. Versions are append-only. A new version is required for every material plan change, including an explicit reschedule or Start-now recovery that changes the planned execution window.

The version table has tenant-aware FKs to the schedule, station and field. Routing acknowledgements reference a version row, not just the mutable schedule ID.

### Station timeline conflicts

Use half-open intervals `[start, end)`. Exact back-to-back boundaries are allowed. Different fields on the same station still conflict; different stations may overlap.

Use a PostgreSQL exclusion constraint over farm, station and the current schedule interval for executable reservations. It must cover the schedule states that still reserve an executable window (at minimum `pending`, `starting` and `running`). A schedule in `held` or `paused` is not an executable reservation; an explicit recovery/resume must revalidate and claim a new feasible window before it can run.

The authoritative mutation path must also consider a currently active station operation, including a manual operation not linked to a schedule. Lock the station row before checking or changing its timeline. A read-then-insert check is not sufficient.

Do not silently mutate conflicting schedules. Apply the accepted pre-save choices and record exact superseded/rescheduled schedule IDs, actor and reason. Cancel leaves all existing rows untouched.

### Field/station eligibility

At schedule creation and again immediately before execution, validate that the selected field is eligible for the selected station under the effective `field_station_assignments` rules. The effective temporary assignment overrides the usual assignment. Do not infer eligibility from a junction catalogue row.

The station/field junction catalogue remains independent. A missing junction record does not become an assignment, and a reported ON indicator does not authorize execution.

## 4. Routing acknowledgement data

### Scheduled occurrence

A scheduled acknowledgement must reference the exact immutable schedule version and be unique for that version. It records the acknowledging authenticated user and server timestamp. It may be created in advance. It is not invalidated by the passage of time; it is invalidated by creating a new schedule version.

At due time, absence of the acknowledgement for the current version moves the schedule to `held`, creates the required intervention/notification event and prevents a pump start. Changing the junction indicator, acknowledging a notification or editing an unrelated field does not release the hold.

Recovery is an explicit user action: Start now, Reschedule or Cancel. Start now uses the original remaining duration and requires a fresh acknowledgement bound to the new execution version. No catch-up start is automatic.

### Real-time start and field switch

For a manual start, record the acknowledgement in the same transaction that creates the starting operation and start command. Create the initial field segment only when the controller provides start evidence; a queued command must not be represented as an actual irrigation interval.

For a hot-swap, record the acknowledgement in the same transaction that closes the prior segment and opens the destination segment. Require both operator confirmations. If the installation cannot safely hot-swap, the operator must stop and create a separate operation.

Never create a future scheduled field-switch segment. Every future scheduled field is a separate pump operation with its own schedule-version acknowledgement and safety checks.

## 5. Station operation and segment integrity

### `station_operations`

The operation records the continuous pump lifecycle, not an individual field. Include farm/station, optional schedule and exact schedule version, optional `resumed_from_operation_id`, source, requesting user, per-session auto-restart choice, requested/remaining duration, start/stop timestamps, stop deadline, terminal/interruption reason, controller identity/evidence and idempotency key. Resume/recovery operations form a one-child continuation chain, preserve the previous operation's remaining duration and inherit its per-session restart choice; automatic recovery is rejected after a manual pause.

The operation status set is:

- station-occupying: `starting`, `running`, `stop_pending`, `state_uncertain`;
- no longer occupying after reconciled outcome: `interrupted`, `completed`, `failed`.

A partial unique index enforces one station-occupying operation per station. Do not free a station on a cloud stop request alone.

A pause or confirmed power interruption closes the current operation as `interrupted`; a later explicit/eligible restart creates a new operation linked to the same schedule. Preserve the old operation and its evidence.

### `field_irrigation_segments`

Each segment references one operation, station and same-farm field. It records the actual interval, start/end reason, actor/source and routing acknowledgement. A hot-swap acknowledgement must identify the exact previous field segment, and the next segment begins at that segment's end boundary. A partial unique index allows at most one open segment per station. Closing one segment and opening the next is one transaction.

The operation carries the optional schedule association; do not duplicate it on each segment. Segment timestamps describe actual reported intervals, not planned schedule intervals.

## 6. Command and offline-plan integrity

- Commands target only the active primary station controller and its registered pump actuator. The relay is an actuator, not a sensor.
- Commands are idempotent, station-ordered, expiring and supersedable. A newer stop must prevent an older queued start/restart from executing.
- Store command intent separately from delivery, device acknowledgement, controller-reported state and independent physical feedback.
- Device-reported event time and trusted server receipt time remain separate.
- Plans are immutable and versioned. A station may execute offline only a valid plan delivered and persisted before disconnection. Each item has a target field, version, validity window and hard local stop/max-runtime limit.
- A cancellation/edit increments the relevant plan version or publishes a superseding plan so stale local instructions cannot execute after reconnect.
- Offline execution and reconciliation are architectural requirements, not proof that the current repository or unpurchased hardware implements them.

Do not choose a transport, device credential scheme, exact expiry duration, power-stability threshold, telemetry freshness threshold or local clock tolerance in this schema design. These remain explicit engineering/hardware decisions.

## 7. Locking, idempotency and audit

Use a consistent lock order for operations touching more than one resource:

1. farm row (shared lock for active-farm validation);
2. station rows in ascending UUID order;
3. schedule row(s) in ascending UUID order;
4. operation row(s) in ascending UUID order;
5. segment row(s) in ascending UUID order.

All schedule, operation, segment and command mutations must revalidate after locks. Use stable client idempotency keys for retried human requests and source event IDs for device retries. Do not use a time-window duplicate heuristic.

Each human action derives actor from `auth.uid()`; each device event derives device identity from verified credentials. History records actor/source, timestamp, reason, request/event ID and before/after state. Notification delivery must occur after commit through an outbox; it must not roll back an irrigation state transition.

## 8. Authorization and data exposure

- Active farm members may read safe schedules, operation/segment history and routing acknowledgements under `farm.read` / `farm.audit.read`.
- Schedule and operation mutations require `farm.irrigation.schedules.manage` or `farm.irrigation.operate`, as appropriate. Owner alone remains denied unless also Manager/Operator.
- No authenticated direct table writes. Use narrow authenticated RPCs for human intent and a separate trusted device ingress for controller evidence.
- Raw command/plan payloads and internal delivery metadata are not generally exposed to humans. Provide scoped safe-status RPCs/views only.
- Service role is not a substitute for validating the initiating human or authenticated device.
- Every farm-owned FK is tenant-aware. Cross-farm station, field, schedule, operation, device and actuator references must fail at the database layer.

## 9. Required database integration tests

At minimum, test:

- schedule interval overlap by station across different fields; exact back-to-back allowed; different stations may overlap;
- concurrent schedule inserts and conflict resolution, including an active manual operation;
- schedule version increments and stale acknowledgement rejection;
- advance acknowledgement accepted for the current version; material edit invalidates it;
- missing acknowledgement at due time produces held state and no command;
- held recovery Start now / Reschedule / Cancel, with no automatic catch-up;
- effective temporary assignment overrides usual assignment and reassignment is revalidated at execution;
- concurrent starts and one active operation per station;
- stop_pending/state_uncertain continue to occupy the station;
- field hot-swap atomically closes/opens segments and requires both confirmations;
- no future hot-swap;
- pause/resume creates a new operation and remaining duration never increases;
- per-session auto-restart is copied correctly; manual pause never auto-restarts;
- idempotent duplicate requests/events and stop superseding stale start;
- tenant isolation, role matrix, RLS, column grants, function privileges and immutable history;
- device A cannot fetch/ack commands or plans for device B.

## 10. Explicitly deferred

The following are not prerequisites for the first schema pass and must not be guessed:

- recurring schedules/templates;
- exact scheduler hosting and cron replacement deployment;
- command acknowledgement timeout and stop reconciliation timeout;
- cooldown duration and hydraulic limits;
- power stability and telemetry freshness thresholds;
- local clock tolerance and offline plan expiry;
- final device credential format, transport and hardware implementation;
- push/email provider and notification templates;
- physical relay/independent feedback circuit design.

These are implementation-time decisions. Until the relevant hardware/service exists and is validated, the database must represent unknown and unconfirmed states honestly.
