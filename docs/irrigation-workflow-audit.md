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


## 7. Database-level findings from the uploaded historical backup

This section records the actual SQL and synthetic rows in the supplied cluster dump. It is deliberately separate from the client-code audit above. The dump is a historical snapshot, not proof of the current live database state.

### 7.1 Current pg_cron configuration in the dump

The dump contains three current cron job records:

| Job | Schedule | Active | Behaviour |
|---|---|---:|---|
| `check_irrigation_schedules` (ID 1) | Every minute | Yes | Starts due pending schedules after checking the latest station power reading and whether the station is busy. |
| `stop_scheduled_irrigation` (ID 4) | Every minute | Yes | Closes open events whose `stop_at` has passed; clears relay/active-field state and marks a linked schedule completed. |
| `check_power_status` (ID 10) | Every minute | No | Detects power loss for stations whose relay is on, closes the open event with `pause_reason = 'power_loss'`, records remaining schedule time and clears relay/active-field state. |

All three commands run in the `postgres` database as `postgres`. Job 10 is present but inactive in the snapshot. Job ID 2 appears in historical run details but is no longer in the current `cron.job` table.

### 7.2 Scheduled-start job: exact current behaviour

The current job 1 command selects schedules where:

- `status = 'pending'`
- `is_template = false`
- `active = true`
- `scheduled_at` is due

For each candidate it:

1. Reads the latest `sensor_readings.power_status` for the station.
2. Skips the schedule only when `COALESCE(has_power, true)` is false. **A missing power reading therefore defaults to allowing irrigation.**
3. Reads `device_status.relay_state` and skips when the station is already busy.
4. Copies `duration_minutes` into `original_duration_minutes` if that field is null.
5. Inserts a scheduled `irrigation_events` row, setting `stop_at` from the duration when duration is greater than zero.
6. Sets `device_status.relay_state = true` and the active field on both `device_status` and `pump_stations`.
7. Changes the schedule status to `in_progress`.

It does not set `active = false` when starting. The state transition is represented by `status`, while `active` remains true.

### 7.3 Scheduled-stop job: exact current behaviour

The current job 4 command selects every open event with a non-null `stop_at` that is due. It then:

- Sets the station relay false and clears its field.
- Clears `pump_stations.active_field_id`.
- Sets `ended_at` and calculates actual elapsed `duration_minutes`.
- Marks the linked schedule `completed`, if `schedule_id` is present.

The stop job operates on events, not directly on schedule duration. An event without `stop_at` is not automatically closed by this job.

### 7.4 Power-loss and automatic-restart history

The historical run log shows that power interruption handling and automatic restart were implemented in a job 1 command variant that ran for **53 minutes**, from 2026-05-22 22:44 to 23:36 UTC. That variant first attempted to resume schedules with `status = 'paused'` and `auto_restart = true` when the latest power reading was true, then processed due pending schedules.

A separate `check_power_status` job (ID 10) ran 52 times from 22:45 to 23:36 UTC on the same date, and was inactive in the snapshot. Its command:

- Looked for stations with relay state on.
- Read the latest power status.
- On a false reading, closed the latest open event with `pause_reason = 'power_loss'`.
- Set a linked schedule to `paused`, recorded `paused_at` and calculated `remaining_minutes`.
- Turned off the relay and cleared the active field.

There are two important SQL edge cases:

- In the power-loss job, `IF NOT has_power` does not enter the branch when `has_power` is NULL (for example, when no reading exists). A missing reading is not treated as a confirmed power loss.
- In the auto-restart variant, `IF has_power` likewise does not resume when the latest reading is NULL.

The currently configured job 1 command does **not** contain the auto-resume loop. The short-lived variant is evidence that automatic restart was attempted in the database, not evidence that it remained enabled or was a stable feature. Preserve it as a behaviour to clarify with the user, rather than silently assuming either that it is currently active or that it should be discarded.

### 7.5 Historical cron execution volume and failures

The dump contains **300,660** `cron.job_run_details` rows. The commands themselves are stored in each run record, which explains why this system-generated history table is so large relative to the application data.

| Job ID | Successful runs | Failed runs | Notes |
|---|---:|---:|---|
| 1 | 150,097 | 201 | Seven distinct command versions appear in its history. |
| 4 | 150,213 | 0 | Two command versions appear in its history. |
| 2 | 72 | 25 | Obsolete scheduled-stop implementation; current job record is absent. |
| 10 | 52 | 0 | Power-loss handler; current job is inactive. |

The 201 failures for job 1 are explained by historical command versions that referenced a non-existent `stopped_at` column (176 failures) and a non-existent `station_id` column on `irrigation_events` (25 failures). The 25 failures for job 2 have the same `irrigation_events.station_id` schema mismatch. These are historical SQL errors, not evidence of failures in the current job 1/job 4 command versions.

The history shows multiple revisions to job 1 between May 16 and May 22, including versions that did not check power, versions that marked schedules inactive, and the short-lived auto-restart version. The current power-aware command then ran from 2026-05-22 23:48 UTC through the end of the recorded history on 2026-10-03. Job 4's current version, which also marks linked schedules completed, began on 2026-05-22 22:45 UTC.

### 7.6 Historical synthetic application rows

The application rows in this backup are synthetic test data. Their counts describe what was represented in the database, not real farm activity.

- `irrigation_schedules`: 127 rows — 117 completed, 7 paused, 2 pending and 1 in progress.
- All 127 schedule rows have `repeat = 'none'`; none has `is_template = true`; all have `auto_restart = false` at the snapshot.
- The `active` boolean does not simply mirror the status: 27 rows are active and 100 inactive.
- `irrigation_events`: 280 rows — 194 scheduled and 86 manual. All 280 are closed in this snapshot.
- Event pause reasons: 70 manual, 10 power-loss and 200 null.
- `device_status`: 4 rows; all relay states are false at the snapshot.

This confirms that templates, recurrence and an enabled schedule-level auto-restart preference were not represented in the saved schedule rows. It does **not** prove those concepts were never implemented: the SQL history demonstrates at least one short-lived auto-restart implementation.

### 7.7 Schema and integrity observations relevant to reconstruction

- The legacy tables have primary keys and several foreign keys: schedules/events point to fields and pump stations; events also point to schedules; readings point to fields and stations; fields point to their assigned station.
- `pump_stations.active_field_id` has no foreign-key constraint to `fields` in this dump.
- `device_status.station_id` is not unique, so the intended one-current-status-row-per-station relationship is not enforced by the schema.
- The inspected irrigation tables have no secondary indexes beyond their primary-key indexes, despite frequent lookups by station, status, due time, event end time and stop time.
- No application-table triggers for irrigation state transitions appear in the dump; the important transitions are implemented in cron command bodies, the RPC and client requests.
- `public.process_due_schedules()` is `SECURITY DEFINER` and has explicit execute grants to `anon`, `authenticated` and `service_role`. It has no fixed `search_path` clause in its definition. This must be corrected and access narrowed when the replacement RPC is designed.

### 7.8 What this means for the replacement

The target design must preserve the complete intended workflow, not copy the historical implementation literally:

1. Keep scheduled start, timed stop, manual interruption, power-loss pause, optional auto-resume, remaining-time calculation and event history as explicit behaviours.
2. Decide and document the intended policy for missing/stale power readings. The legacy start job fails open (`NULL` allows start), while the power-loss and auto-resume checks effectively do nothing on NULL.
3. Replace the competing cron/RPC start paths with one authoritative, atomic processor. It must claim a schedule safely, prevent duplicate active events and coordinate station state in one transaction.
4. Make power-loss handling and optional restart part of the same documented state machine, with explicit handling for missing/stale telemetry.
5. Make stop-time enforcement independent of whether the mobile app is open.
6. Enforce station ownership, farm membership, cooldown and schedule conflict rules server-side; client checks remain useful for feedback but cannot be the authority.
7. Add indexes and constraints for the actual query/state model, including one current status record per station if that remains the chosen representation.
8. Restrict SECURITY DEFINER RPC execution to the intended authenticated/service role, validate farm membership inside the function and set a safe fixed search path.

**No live database or application code was changed. This section documents the historical dump only.**
