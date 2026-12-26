# Smart Farm — irrigation workflow preservation audit

**Status:** First-pass audit of the checked-in application code and the historical PostgreSQL backup  
**Branch:** `development`  
**Purpose:** Record existing irrigation behaviour before schema reconstruction. This is a preservation document, not a proposal to remove, simplify or rewrite features.

## 1. Scope and evidence

This pass inspected:

- `app/lib/api.js`
- `app/components/SlideUpPanel.jsx`
- `app/components/field/ScheduleSection.jsx`
- `app/app/field/[id].jsx`
- `app/app/station/[id].jsx`
- `app/app/(tabs)/index.jsx`
- `docs/database-audit.md`
- The uploaded PostgreSQL cluster backup, as summarized in the database audit.

The backup is a historical snapshot ending on 2026-10-03 for pg_cron history. Repository code and the backup do not prove the current live database has exactly the same state. The original backup contains Supabase-managed and sensitive material and must remain private; do not commit it.

## 2. Existing user-visible irrigation capabilities

The current app exposes or implements the following behaviours. These are the preservation baseline unless the user explicitly approves a change.

### 2.1 Manual start and stop

- A user starts irrigation from a station or field screen.
- The start panel requires choosing a field served by the station.
- Manual start writes `device_status.relay_state = true`, `device_status.field_id`, and `pump_stations.active_field_id`, then inserts an `irrigation_events` row with `trigger = 'manual'`.
- Stop writes relay state false and clears the active field. It closes the latest open irrigation event.
- A station may serve several fields, but the currently active field is a single selected target.

**Important limitation:** this is currently database-state simulation. The repository contains no physical relay command transport or controller acknowledgement. A successful database update is not evidence that a real pump switched.

### 2.2 One-time scheduled irrigation

- A user chooses a station, field, start date/time and duration.
- Duration is selected in hours and minutes.
- The current panel writes `scheduled_at`, `duration_minutes`, `original_duration_minutes`, `repeat = 'none'`, `status = 'pending'` and `active = true`.
- Upcoming schedules are displayed on the dashboard and station/field screens.
- Schedules can be edited. The current edit flow deactivates the old row and inserts a replacement row rather than updating the existing schedule in place.
- Schedules can be cancelled by setting `active = false`.

The current UI therefore clearly implements one-time scheduling. Although the database has a `repeat` field, the inspected scheduling UI explicitly writes `none`. Recurrence must not be assumed to be a working feature without further evidence from the database routines and historical data.

### 2.3 Schedule conflict handling

The schedule panel checks overlapping active schedules for the same station. It distinguishes a true overlap from back-to-back schedules and offers:

- Merge: extend the existing schedule to the later end time.
- Postpone: place the new schedule immediately after the conflicting schedule.
- Replace: save the new schedule despite the overlap.
- Cancel: abandon the operation.
- For back-to-back schedules, it warns and asks for confirmation.

The overlap check is performed in application code after fetching candidate rows. It is not a database exclusion constraint or concurrency-safe reservation. Two users could race and create conflicting schedules unless this is enforced server-side in the reconstructed design.

### 2.4 Pause and resume

The current manual stop path has special behaviour for an event linked to a schedule:

- It closes the active event and records `pause_reason = 'manual'`.
- It calculates elapsed minutes.
- It uses `remaining_minutes`, then `original_duration_minutes`, then `duration_minutes` as the available duration budget.
- If more than one minute remains, the schedule becomes `paused`, remains `active = true`, and stores `remaining_minutes` and `paused_at`.
- Otherwise the schedule becomes `completed` and inactive.

Resume:
- Loads the paused schedule.
- Sets station relay state true and assigns the schedule's field.
- Updates the station's active field.
- Inserts a new irrigation event linked to the schedule, with `stop_at` calculated from the remaining minutes.
- Changes the schedule to `in_progress` and clears `paused_at`.

The UI displays paused schedules, remaining time and pause time, and offers resume or delete/cancel. The dashboard also surfaces paused schedules.

### 2.5 Automatic scheduled start and stop

The historical backup contains two active every-minute pg_cron jobs:

- `check_irrigation_schedules`
- `stop_scheduled_irrigation`

The first checks due schedules, checks the latest station power reading, and creates an irrigation event / updates simulated relay state. The second closes open irrigation events when their `stop_at` has passed and marks linked schedules completed.

There is also `public.process_due_schedules()`, called by the app via `supabase.rpc('process_due_schedules')`. It overlaps with the scheduled-start cron job but is not identical:

- The cron job checks `sensor_readings.power_status`; the RPC does not.
- The RPC only considers a five-minute due window; the cron job has no equivalent lower time bound.
- Both can process due schedules and create/update irrigation state.
- The historical implementation has no explicit row-claiming lock or database uniqueness guard against duplicate active events.

This is a critical architectural finding: there are multiple execution paths for scheduled starts. The reconstruction must preserve the intended outcomes while replacing duplicate/racy execution with one authoritative, atomic processor. Do not simply delete either path until their behaviour has been reconciled and tested.

### 2.6 Auto-restart after power interruption

The immediate-start panel exposes an `autoRestart` switch with explanatory text about continuing after a power interruption.

The current implementation passes this value to `setRelayState()`, which writes `device_status.auto_restart`. The setting is not passed when saving a scheduled irrigation operation. The inspected `resumeSchedule()` path also does not set it.

The database has `auto_restart` columns on both `device_status` and `irrigation_schedules`, according to the historical backup. The complete operational semantics of this feature are not established by the inspected UI code alone. Preserve the setting and investigate its actual database-side behaviour before redesigning it.

### 2.7 Cooldown protection

The station detail screen has a local 30-second cooldown after a relay change. It warns that rapid start/stop cycles may damage equipment and blocks the local control while its countdown is active.

The app preferences model also contains `cooldown_seconds`, but the inspected station screen hardcodes 30 seconds. No database-level or shared farm-wide enforcement is visible in the inspected client code. A client-only timer is not a safety interlock: another member, device, app instance or direct API call can bypass it.

Preserve the user-facing cooldown behaviour, but design authoritative server/device-side enforcement before real hardware control.

### 2.8 Stop-at / timed termination

The event model includes `stop_at`. Resume writes it using the remaining schedule duration, and the historical cron stop job closes events after this time. The API also exposes `setIrrigationStopTime(eventId, stopDateTime)`.

The currently inspected panel's `openStopPicker()` refers to `onSetStop`, which is not present in the component's props in this file. This path appears incomplete or leftover and needs a targeted follow-up before declaring the UI workflow functional.

### 2.9 Irrigation history and dashboard visibility

- Events are stored separately from schedules.
- The dashboard shows currently irrigating stations, upcoming schedules, paused schedules and recent completed irrigation events.
- Field/station screens show irrigation history.
- Recent-event queries filter out events linked to schedules currently marked paused/cancelled/completed in specific ways.
- Realtime subscriptions reload dashboard and detail-screen data after relevant table changes.

This event history and the distinction between a planned schedule and an actual irrigation run must remain in the new model.

## 3. Current data concepts that the new schema must account for

The historical schema contains these irrigation-related fields (not all are documented in the old `docs/database.md`):

### `irrigation_schedules`
- `scheduled_at`
- `duration_minutes`
- `original_duration_minutes`
- `remaining_minutes`
- `status` (observed values include pending, in_progress, paused, completed)
- `active`
- `repeat`
- `is_template`
- `template_name`
- `auto_restart`
- `paused_at`
- `field_id`
- `station_id`

### `irrigation_events`
- `started_at`
- `ended_at`
- `stop_at`
- `duration_minutes`
- `trigger`
- `schedule_id`
- `pause_reason`
- `field_id`
- `station_id`

### `device_status`
- `relay_state`
- `field_id`
- `auto_restart`
- `station_id`

These names are legacy implementation details, not a requirement to retain the exact table layout. The behaviours and their audit trail are what must be preserved.

## 4. Correctness and safety issues to address during reconstruction

These are observations, not permission to remove functionality.

1. **Non-atomic client workflows:** start/stop/resume perform several independent Supabase requests. Partial failure can leave relay state, active field, event and schedule rows inconsistent.
2. **Duplicate schedule processors:** cron and RPC both process due schedules with different eligibility checks.
3. **Concurrency:** no explicit schedule row claim/lock or unique active-event guard was found in the historical design.
4. **Conflict races:** schedule overlap checks happen client-side and can be bypassed by concurrent users.
5. **Authorization:** the historical `process_due_schedules()` is SECURITY DEFINER and was granted to `anon`, `authenticated` and `service_role`. Review grants and function search path before any migration.
6. **Cooldown scope:** current 30-second protection is client-local, not authoritative or shared among farm members.
7. **Auto-restart semantics:** UI setting, station state and schedule column are not consistently connected in the inspected client paths.
8. **Stop-time UI:** the picker helper appears disconnected from a declared callback.
9. **Physical actuation:** current relay state is simulated database state; real control requires authenticated commands, acknowledgements, device-side interlocks and fail-safe behaviour.

## 5. Preservation checklist for the target design

The target schema and application must retain or explicitly account for:

- [ ] Manual start and stop.
- [ ] Selection of the field currently served by a multi-field station.
- [ ] One-time scheduled start and duration.
- [ ] Schedule edit and cancellation.
- [ ] Overlap detection and merge / postpone / replace choices.
- [ ] Back-to-back schedule warning.
- [ ] Pause with remaining duration.
- [ ] Resume as a new event linked to the same schedule.
- [ ] Automatic scheduled start with power-status check.
- [ ] Automatic stop at the scheduled/event stop time.
- [ ] Auto-restart preference and its actual semantics.
- [ ] Cooldown protection, made authoritative for all farm members.
- [ ] Schedule templates and recurrence, if confirmed as genuinely used/required after auditing legacy rows and SQL.
- [ ] Irrigation event history and dashboard/realtime visibility.
- [ ] Correct attribution of user-initiated actions to the authenticated farm member.

## 6. Next audit steps before writing migrations

1. Inspect the complete SQL definitions of `process_due_schedules()` and both cron jobs, including exact state predicates and power checks.
2. Inspect historical schedule rows for template and recurrence usage without exposing personal or secret data.
3. Determine whether the template UI still exists or was superseded.
4. Trace all references to `auto_restart`, `stop_at`, `repeat`, `is_template`, `remaining_minutes` and `cooldown_seconds` across the full repository.
5. Define an explicit schedule/event state-transition table, including manual interruption, power loss, resume, timeout, cancellation and failure.
6. Only then design the new transactional RPC/worker path and migrations. Test it against the legacy behaviour using synthetic fixtures.

**No application code or live database has been changed in this audit.**
