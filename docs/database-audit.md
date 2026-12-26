# Smart Farm — database audit

## Scope and source

This audit is based on the uploaded PostgreSQL cluster dump and the repository's `docs/database.md` and `app/lib/api.js`. The dump is a historical snapshot (the pg_cron run history ends on 2026-10-03), not proof of the current live database state.

The dump contains Supabase-managed schemas and sensitive authentication/secret material. Those contents were deliberately excluded from this report and from the extracted SQL snapshot. **Never commit the original backup to Git.**

## Findings

### 1. The 420 MB backup is dominated by pg_cron execution history

| Table | Rows | Approx. text payload in dump |
|---|---:|---:|
| `cron.job_run_details` | 300,660 | 416.6 MiB |
| `public.sensor_readings` | 5,897 | 1.02 MiB |
| `public.irrigation_events` | 280 | 0.06 MiB |
| `public.irrigation_schedules` | 127 | 0.02 MiB |

300,434 cron runs succeeded and 226 failed. Almost all run history belongs to two jobs, each scheduled every minute. Their long inline SQL/DO blocks are stored in every run-history row. This is the clear source of the dump's exceptional size; it does not prove that these rows account for every byte of the live database's reported size.

The sensor simulator is not the cause of the 420 MB backup. Sensor readings span 2026-05-14 through 2026-06-02 in this dump.

### 2. Legacy scheduled irrigation logic is duplicated

The dump contains two active every-minute cron jobs:

- `check_irrigation_schedules`: checks due pending schedules, checks the latest station power reading, then creates an irrigation event and updates database relay state.
- `stop_scheduled_irrigation`: finds open events whose `stop_at` has passed, closes them, and marks linked schedules completed.

There is also `public.process_due_schedules()`, a `SECURITY DEFINER` function called by the app through `supabase.rpc()`. It overlaps with the cron start-schedule job but is not identical:
- the cron job checks the latest `sensor_readings.power_status`; the RPC function does not;
- the RPC function limits eligible schedules to a five-minute window; the cron job has no equivalent lower time bound;
- both can process pending schedules and update relay state/events, without an explicit row lock or a database uniqueness guard against duplicate open events.

The RPC function was granted EXECUTE to `anon`, `authenticated`, and `service_role` in the dump. Because it is SECURITY DEFINER, that is an access-control issue to resolve before any live deployment.

**Important:** these routines only mutate database rows. There is no physical command transport or firmware in this project snapshot. A database `relay_state = true` is not proof that a real pump or relay was switched.

### 3. RLS is enabled, but the historical policies are not tenant-isolated

The legacy policies for operational tables such as `fields`, `pump_stations`, `device_status`, `sensor_readings`, `irrigation_schedules`, and `irrigation_events` generally use `USING (true)` / `WITH CHECK (true)` for the `authenticated` role. That means any authenticated user can read or mutate the shared rows covered by those policies.

By contrast, `profiles` and `user_preferences` have policies checking `auth.uid() = user_id`. The dump shows no policies for `snapshots`, despite RLS being enabled there. The `process_due_schedules()` RPC is executable by `anon` in the dump.

The extracted SQL snapshot therefore enables RLS but intentionally does not recreate these historical policies or broad grants. It is a schema record, not a ready-to-run app migration.

### 4. The repository documentation is not an accurate schema reference

The following differences are confirmed against the dump:

- `fields.name` is nullable in the database, despite being marked required in the docs.
- `fields.agrotiko_code` is documented but absent from the database.
- `snapshots.field_id` is documented but absent from the database.
- `fertilization_log.id` is a bigint identity, not a UUID.
- `irrigation_events.started_at` is nullable in the database.
- `irrigation_events.stop_at` and `pause_reason` exist but are undocumented.
- `irrigation_schedules` contains `status`, `remaining_minutes`, `original_duration_minutes`, `is_template`, `template_name`, `auto_restart`, and `paused_at`, all missing from the docs.
- `device_status.auto_restart` exists but is undocumented.
- `user_preferences` exists but is missing from the docs.
- `pump_stations.active_field_id` has no foreign-key constraint in the dump, despite the docs describing it as a relationship.
- The actual foreign keys use `ON UPDATE CASCADE ON DELETE SET NULL` for station/field relationships; the docs only describe part of that behaviour.

### 5. Several legacy UUID defaults are suspicious

The dump assigns `DEFAULT gen_random_uuid()` to nullable relationship columns including:
- `device_status.station_id`
- `sensor_readings.station_id`
- `irrigation_schedules.field_id`
- `irrigation_events.field_id`
- `fertilization_log.field_id`

For columns with foreign keys, omitting the value can generate a random UUID that does not reference a real parent row, causing an insert to fail. These defaults should almost certainly be removed in a redesigned schema. `pump_stations.active_field_id` also has a random UUID default but no FK constraint.

### 6. Other schema gaps

- No secondary indexes were found on the application tables in the dump; only primary-key and unique constraints are present. This should be revisited for timestamp and foreign-key query patterns.
- `sensor_readings.id` is NOT NULL but has no database default; inserts must supply an ID.
- `snapshots.trigger` has a suspicious default expression that appears to include quote characters around the word scheduled.
- The avatar bucket is named `avatars`, marked public, and has policies allowing public reads plus authenticated uploads/updates into the caller's own UID folder. This is historical storage configuration, not included in the public-schema SQL snapshot.

## Current application table inventory

| Table | Rows in dump | Notes |
|---|---:|---|
| `pump_stations` | 4 | Station metadata |
| `fields` | 12 | Field metadata |
| `device_status` | 4 | Current simulated station state |
| `sensor_readings` | 5,897 | Synthetic readings |
| `irrigation_schedules` | 127 | Includes templates and paused/in-progress states |
| `irrigation_events` | 280 | Historical irrigation events |
| `fertilization_log` | 0 | Empty |
| `snapshots` | 0 | Empty |
| `profiles` | 2 | User profile rows |
| `user_preferences` | 1 | User settings |

## Recommended reconstruction sequence

1. Treat `database/legacy_schema_snapshot.sql` as a reference snapshot only; do not apply it to the live Supabase project.
2. **Resolved since this audit:** the target is a shared multi-tenant platform with multiple users per farm and users belonging to multiple farms. See [ADR-0001](decisions/0001-multi-tenant-platform.md) and [ADR-0002](decisions/0002-multi-farm-membership-and-roles.md). Design and test the RLS model around farm membership and additive roles.
3. Redesign the schema around the actual Smart Farm data model rather than blindly preserving the legacy columns.
4. Consolidate scheduled irrigation into one authoritative execution path. Add concurrency protection, explicit permissions, and retention for cron run history.
5. Add migrations in order and test them against a clean disposable Supabase project before touching any existing project.
6. Reconcile app queries and simulator payloads with the approved schema, then replace `docs/database.md` with documentation generated from the migrations.

No live database changes have been made.


## Decision log

The reconstruction decisions and their rationale are tracked in the [architecture decision records](decisions/README.md). The audit findings above describe the legacy snapshot; accepted target decisions do not imply that the replacement implementation is complete.
