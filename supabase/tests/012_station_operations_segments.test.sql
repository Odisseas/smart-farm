begin;

select no_plan();

-- Structural, privilege and RLS contract.
select has_table('public', 'station_operations',
  'continuous station operation table exists');
select has_table('public', 'field_irrigation_segments',
  'field irrigation segment table exists');
select has_table('public', 'station_operation_history',
  'station operation history table exists');

select has_index('public', 'station_operations',
  'station_operations_one_active_per_station_uidx',
  'all station-occupying states are mutually exclusive per station');
select has_index('public', 'station_operations',
  'station_operations_one_continuation_per_operation_uidx',
  'an operation cannot be resumed twice concurrently as separate continuations');
select has_index('public', 'field_irrigation_segments',
  'field_irrigation_segments_one_open_per_station_uidx',
  'a station has at most one open field segment');
select has_index('public', 'station_operation_history',
  'station_operation_history_operation_time_idx',
  'operation history is indexed by operation and event time');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.station_operations'::pg_catalog.regclass),
  'station operations has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.field_irrigation_segments'::pg_catalog.regclass),
  'field segments has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.station_operation_history'::pg_catalog.regclass),
  'operation history has RLS enabled');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'station_operations'
    and policyname = 'station_operations_select_farm_members'
), 'operation reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'field_irrigation_segments'
    and policyname = 'field_irrigation_segments_select_farm_members'
), 'segment reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.audit.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'station_operation_history'
    and policyname = 'station_operation_history_select_farm_members'
), 'operation history reads use farm.audit.read permission');

select ok(not has_table_privilege('authenticated',
  'public.station_operations', 'INSERT'),
  'authenticated users cannot directly create operations');
select ok(not has_table_privilege('authenticated',
  'public.station_operations', 'UPDATE'),
  'authenticated users cannot directly change operation state');
select ok(not has_table_privilege('authenticated',
  'public.field_irrigation_segments', 'INSERT'),
  'authenticated users cannot directly create field segments');
select ok(not has_table_privilege('authenticated',
  'public.field_irrigation_segments', 'UPDATE'),
  'authenticated users cannot directly alter field segments');
select ok(not has_table_privilege('authenticated',
  'public.station_operation_history', 'INSERT'),
  'authenticated users cannot directly append operation history');
select ok(not has_table_privilege('authenticated',
  'public.station_operation_history', 'DELETE'),
  'authenticated users cannot delete operation history');

select ok(not has_table_privilege('service_role',
  'public.station_operations', 'INSERT'),
  'service role has no direct operation write');
select ok(not has_table_privilege('service_role',
  'public.field_irrigation_segments', 'INSERT'),
  'service role has no direct segment write');
select ok(not has_table_privilege('service_role',
  'public.station_operation_history', 'INSERT'),
  'service role has no direct operation history write');

select ok(has_column_privilege('authenticated',
  'public.routing_acknowledgements', 'operation_id', 'SELECT'),
  'farm members can read real-time routing acknowledgement context');
select ok(has_column_privilege('authenticated',
  'public.routing_acknowledgements', 'previous_path_confirmed_closed', 'SELECT'),
  'farm members can read both hot-swap confirmations');

-- Synthetic tenant fixtures.
insert into auth.users (id, email, email_confirmed_at) values
  ('15000000-0000-0000-0000-000000000001', 'operation-owner@example.test', pg_catalog.now()),
  ('15000000-0000-0000-0000-000000000002', 'operation-operator@example.test', pg_catalog.now()),
  ('25000000-0000-0000-0000-000000000001', 'operation-other-owner@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('35000000-0000-0000-0000-000000000001', 'Operation Farm Alpha', 'Europe/Athens', 'GR',
   '15000000-0000-0000-0000-000000000001'),
  ('35000000-0000-0000-0000-000000000002', 'Operation Farm Beta', 'Europe/Athens', 'GR',
   '25000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('45000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001',
   '15000000-0000-0000-0000-000000000001', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000001',
   '15000000-0000-0000-0000-000000000002', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000003', '35000000-0000-0000-0000-000000000002',
   '25000000-0000-0000-0000-000000000001', '25000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('45000000-0000-0000-0000-000000000001', 'owner', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000002', 'operator', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000003', 'owner', '25000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name) values
  ('65000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001', 'North Field'),
  ('65000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000001', 'South Field'),
  ('65000000-0000-0000-0000-000000000003', '35000000-0000-0000-0000-000000000002', 'Other Field');

insert into public.pump_stations (id, farm_id, name) values
  ('75000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001', 'Station One'),
  ('75000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000001', 'Station Two'),
  ('75000000-0000-0000-0000-000000000004', '35000000-0000-0000-0000-000000000001', 'Station Three'),
  ('75000000-0000-0000-0000-000000000003', '35000000-0000-0000-0000-000000000002', 'Other Station');

-- One scheduled session on Station Two, with its exact immutable routing acknowledgement.
insert into public.irrigation_schedules (
  id, farm_id, station_id, field_id, scheduled_at,
  planned_duration_seconds, remaining_duration_seconds,
  auto_restart_after_power_loss, status, created_by, updated_by
) values (
  '85000000-0000-0000-0000-000000000001',
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000002',
  '65000000-0000-0000-0000-000000000002',
  '2030-02-01 09:00:00+00', 1800, 1800, true, 'running',
  '15000000-0000-0000-0000-000000000001',
  '15000000-0000-0000-0000-000000000001'
);

insert into public.irrigation_schedule_versions (
  id, farm_id, schedule_id, version, station_id, field_id,
  scheduled_at, planned_duration_seconds, auto_restart_after_power_loss,
  changed_by, change_reason
) values (
  '95000000-0000-0000-0000-000000000001',
  '35000000-0000-0000-0000-000000000001',
  '85000000-0000-0000-0000-000000000001', 1,
  '75000000-0000-0000-0000-000000000002',
  '65000000-0000-0000-0000-000000000002',
  '2030-02-01 09:00:00+00', 1800, true,
  '15000000-0000-0000-0000-000000000001', 'initial plan'
);

insert into public.station_field_junctions (
  id, farm_id, station_id, field_id, reported_status, created_by, updated_by
) values
  ('c4000000-0000-0000-0000-000000000001',
   '35000000-0000-0000-0000-000000000001',
   '75000000-0000-0000-0000-000000000001',
   '65000000-0000-0000-0000-000000000001',
   'on', '15000000-0000-0000-0000-000000000001',
   '15000000-0000-0000-0000-000000000001'),
  ('c4000000-0000-0000-0000-000000000002',
   '35000000-0000-0000-0000-000000000001',
   '75000000-0000-0000-0000-000000000001',
   '65000000-0000-0000-0000-000000000002',
   'off', '15000000-0000-0000-0000-000000000001',
   '15000000-0000-0000-0000-000000000001'),
  ('c4000000-0000-0000-0000-000000000003',
   '35000000-0000-0000-0000-000000000001',
   '75000000-0000-0000-0000-000000000002',
   '65000000-0000-0000-0000-000000000002',
   'on', '15000000-0000-0000-0000-000000000001',
   '15000000-0000-0000-0000-000000000001');

insert into public.routing_acknowledgements (
  id, farm_id, schedule_id, schedule_version_id,
  station_id, target_field_id, junction_id,
  junction_reported_status_at_ack, junction_updated_at_at_ack,
  idempotency_key, acknowledgement_type,
  destination_path_confirmed_open, previous_path_confirmed_closed,
  acknowledged_by, note
) values (
  'a5000000-0000-0000-0000-000000000001',
  '35000000-0000-0000-0000-000000000001',
  '85000000-0000-0000-0000-000000000001',
  '95000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000002',
  '65000000-0000-0000-0000-000000000002',
  'c4000000-0000-0000-0000-000000000003', 'on',
  (select updated_at from public.station_field_junctions where id = 'c4000000-0000-0000-0000-000000000003'),
  null, 'scheduled_start', true, false,
  '15000000-0000-0000-0000-000000000002',
  'scheduled routing acknowledged in advance'
);

-- Ad-hoc manual operation on Station One.
insert into public.station_operations (
  id, farm_id, station_id, source, status, requested_by_user_id,
  auto_restart_after_power_loss, requested_duration_seconds,
  remaining_duration_seconds, stop_deadline_at, started_at,
  start_received_at, idempotency_key
) values (
  'b5000000-0000-0000-0000-000000000001',
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  'manual', 'running', '15000000-0000-0000-0000-000000000002',
  false, 3600, 3000, '2030-02-01 09:00:00+00',
  '2030-02-01 08:00:00+00', '2030-02-01 08:00:01+00',
  'b6000000-0000-0000-0000-000000000001'
);

insert into public.routing_acknowledgements (
  id, farm_id, operation_id, station_id, target_field_id, junction_id,
  junction_reported_status_at_ack, junction_updated_at_at_ack,
  idempotency_key, acknowledgement_type, destination_path_confirmed_open,
  previous_path_confirmed_closed, acknowledged_by, note
) values (
  'a5000000-0000-0000-0000-000000000002',
  '35000000-0000-0000-0000-000000000001',
  'b5000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  '65000000-0000-0000-0000-000000000001',
  'c4000000-0000-0000-0000-000000000001', 'on',
  (select updated_at from public.station_field_junctions where id = 'c4000000-0000-0000-0000-000000000001'),
  'd6000000-0000-0000-0000-000000000001', 'manual_start', true, false,
  '15000000-0000-0000-0000-000000000002',
  'manual routing acknowledged'
);

insert into public.field_irrigation_segments (
  id, farm_id, station_id, operation_id, field_id,
  routing_acknowledgement_id, start_source, started_at,
  start_received_at, started_by_user_id
) values (
  'c5000000-0000-0000-0000-000000000001',
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  'b5000000-0000-0000-0000-000000000001',
  '65000000-0000-0000-0000-000000000001',
  'a5000000-0000-0000-0000-000000000002',
  'manual', '2030-02-01 08:00:00+00',
  '2030-02-01 08:00:01+00',
  '15000000-0000-0000-0000-000000000002'
);

update public.station_field_junctions
set reported_status = 'off',
    updated_by = '15000000-0000-0000-0000-000000000002'
where id = 'c4000000-0000-0000-0000-000000000001';

update public.station_field_junctions
set reported_status = 'on',
    updated_by = '15000000-0000-0000-0000-000000000002'
where id = 'c4000000-0000-0000-0000-000000000002';

-- Hot-swap acknowledgement contains both manual valve confirmations.
insert into public.routing_acknowledgements (
  id, farm_id, operation_id, station_id, target_field_id, previous_field_id,
  junction_id, junction_reported_status_at_ack, junction_updated_at_at_ack,
  previous_junction_id, previous_junction_reported_status_at_ack,
  previous_junction_updated_at_at_ack, idempotency_key,
  acknowledgement_type, destination_path_confirmed_open,
  previous_path_confirmed_closed, acknowledged_by, note
) values (
  'a5000000-0000-0000-0000-000000000003',
  '35000000-0000-0000-0000-000000000001',
  'b5000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  '65000000-0000-0000-0000-000000000002',
  '65000000-0000-0000-0000-000000000001',
  'c4000000-0000-0000-0000-000000000002', 'on',
  (select updated_at from public.station_field_junctions where id = 'c4000000-0000-0000-0000-000000000002'),
  'c4000000-0000-0000-0000-000000000001', 'off',
  (select updated_at from public.station_field_junctions where id = 'c4000000-0000-0000-0000-000000000001'),
  'd6000000-0000-0000-0000-000000000002', 'field_switch', true, true,
  '15000000-0000-0000-0000-000000000002',
  'destination opened and previous path closed by operator'
);

update public.field_irrigation_segments
set end_source = 'user',
    end_reason = 'field_switch',
    ended_at = '2030-02-01 08:30:00+00',
    end_received_at = '2030-02-01 08:30:01+00',
    ended_by_user_id = '15000000-0000-0000-0000-000000000002'
where id = 'c5000000-0000-0000-0000-000000000001';

insert into public.field_irrigation_segments (
  id, farm_id, station_id, operation_id, field_id,
  routing_acknowledgement_id, start_source, started_at,
  start_received_at, started_by_user_id
) values (
  'c5000000-0000-0000-0000-000000000002',
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  'b5000000-0000-0000-0000-000000000001',
  '65000000-0000-0000-0000-000000000002',
  'a5000000-0000-0000-0000-000000000003',
  'field_switch', '2030-02-01 08:30:00+00',
  '2030-02-01 08:30:01+00',
  '15000000-0000-0000-0000-000000000002'
);

-- Scheduled operation and segment use the exact schedule-version acknowledgement.
insert into public.station_operations (
  id, farm_id, station_id, schedule_id, schedule_version_id,
  source, status, auto_restart_after_power_loss,
  requested_duration_seconds, remaining_duration_seconds,
  stop_deadline_at, started_at, start_received_at, idempotency_key
) values (
  'b5000000-0000-0000-0000-000000000002',
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000002',
  '85000000-0000-0000-0000-000000000001',
  '95000000-0000-0000-0000-000000000001',
  'scheduled', 'running', true, 1800, 1200,
  '2030-02-01 09:30:00+00',
  '2030-02-01 09:00:00+00', '2030-02-01 09:00:01+00',
  'b6000000-0000-0000-0000-000000000002'
);

insert into public.field_irrigation_segments (
  id, farm_id, station_id, operation_id, field_id,
  routing_acknowledgement_id, start_source, started_at, start_received_at
) values (
  'c5000000-0000-0000-0000-000000000003',
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000002',
  'b5000000-0000-0000-0000-000000000002',
  '65000000-0000-0000-0000-000000000002',
  'a5000000-0000-0000-0000-000000000001',
  'scheduled', '2030-02-01 09:00:00+00', '2030-02-01 09:00:01+00'
);

-- One completed operation on the same station is retained without occupying it.
insert into public.station_operations (
  id, farm_id, station_id, source, status, requested_by_user_id,
  auto_restart_after_power_loss, requested_duration_seconds,
  remaining_duration_seconds, stop_deadline_at, started_at,
  start_received_at, ended_at, end_received_at, end_reason, idempotency_key
) values (
  'b5000000-0000-0000-0000-000000000003',
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  'manual', 'completed', '15000000-0000-0000-0000-000000000002',
  false, 600, 0, '2030-02-01 07:10:00+00',
  '2030-02-01 07:00:00+00', '2030-02-01 07:00:01+00',
  '2030-02-01 07:10:00+00', '2030-02-01 07:10:01+00',
  'duration_elapsed', 'b6000000-0000-0000-0000-000000000003'
);

insert into public.routing_acknowledgements (
  id, farm_id, operation_id, station_id, target_field_id, junction_id,
  junction_reported_status_at_ack, junction_updated_at_at_ack,
  idempotency_key, acknowledgement_type, destination_path_confirmed_open,
  previous_path_confirmed_closed, acknowledged_by, note
) values (
  'a5000000-0000-0000-0000-000000000004',
  '35000000-0000-0000-0000-000000000001',
  'b5000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  '65000000-0000-0000-0000-000000000002',
  'c4000000-0000-0000-0000-000000000002', 'on',
  (select updated_at from public.station_field_junctions where id = 'c4000000-0000-0000-0000-000000000002'),
  'd6000000-0000-0000-0000-000000000003', 'manual_start', true, false,
  '15000000-0000-0000-0000-000000000002',
  'duplicate open segment constraint test'
);

select throws_ok(
  $$insert into public.field_irrigation_segments (
      farm_id, station_id, operation_id, field_id,
      routing_acknowledgement_id, start_source, started_at, started_by_user_id
    ) values (
      '35000000-0000-0000-0000-000000000001',
      '75000000-0000-0000-0000-000000000001',
      'b5000000-0000-0000-0000-000000000001',
      '65000000-0000-0000-0000-000000000002',
      'a5000000-0000-0000-0000-000000000004',
      'manual', '2030-02-01 08:31:00+00',
      '15000000-0000-0000-0000-000000000002'
    )$$,
  '23505', null,
  'a station cannot have two open field segments'
);

select throws_ok(
  $$insert into public.station_operations (
      farm_id, station_id, source, status, requested_by_user_id,
      auto_restart_after_power_loss, requested_duration_seconds,
      remaining_duration_seconds, stop_deadline_at, idempotency_key
    ) values (
      '35000000-0000-0000-0000-000000000001',
      '75000000-0000-0000-0000-000000000001',
      'manual', 'state_uncertain', '15000000-0000-0000-0000-000000000002',
      false, 600, 600, '2030-02-01 10:00:00+00',
      'b6000000-0000-0000-0000-000000000004'
    )$$,
  '23505', null,
  'state_uncertain continues to occupy the station'
);

select throws_ok(
  $$insert into public.station_operations (
      farm_id, station_id, source, status, requested_by_user_id,
      auto_restart_after_power_loss, requested_duration_seconds,
      remaining_duration_seconds, stop_deadline_at, idempotency_key
    ) values (
      '35000000-0000-0000-0000-000000000001',
      '75000000-0000-0000-0000-000000000004',
      'manual', 'running', '15000000-0000-0000-0000-000000000002',
      false, 600, 600, '2030-02-01 10:00:00+00',
      'b6000000-0000-0000-0000-000000000005'
    )$$,
  '23514', null,
  'running cannot be recorded without controller start evidence'
);

select throws_ok(
  $$insert into public.routing_acknowledgements (
      farm_id, operation_id, station_id, target_field_id, previous_field_id,
      junction_id, junction_reported_status_at_ack, junction_updated_at_at_ack,
      previous_junction_id, previous_junction_reported_status_at_ack,
      previous_junction_updated_at_at_ack, idempotency_key,
      acknowledgement_type, destination_path_confirmed_open,
      previous_path_confirmed_closed, acknowledged_by
    ) values (
      '35000000-0000-0000-0000-000000000001',
      'b5000000-0000-0000-0000-000000000001',
      '75000000-0000-0000-0000-000000000001',
      '65000000-0000-0000-0000-000000000002',
      '65000000-0000-0000-0000-000000000001',
      'c4000000-0000-0000-0000-000000000002', 'on',
      (select updated_at from public.station_field_junctions where id = 'c4000000-0000-0000-0000-000000000002'),
      'c4000000-0000-0000-0000-000000000001', 'off',
      '2000-01-01 00:00:00+00',
      'd6000000-0000-0000-0000-000000000005',
      'field_switch', true, true,
      '15000000-0000-0000-0000-000000000002'
    )$$,
  '23514', 'routing_ack_previous_junction_snapshot_stale',
  'a field-switch acknowledgement rejects stale previous-junction evidence'
);

select throws_ok(
  $$insert into public.routing_acknowledgements (
      farm_id, operation_id, station_id, target_field_id, previous_field_id,
      junction_id, junction_reported_status_at_ack, junction_updated_at_at_ack,
      previous_junction_id, previous_junction_reported_status_at_ack,
      previous_junction_updated_at_at_ack, idempotency_key,
      acknowledgement_type, destination_path_confirmed_open,
      previous_path_confirmed_closed, acknowledged_by
    ) values (
      '35000000-0000-0000-0000-000000000001',
      'b5000000-0000-0000-0000-000000000001',
      '75000000-0000-0000-0000-000000000001',
      '65000000-0000-0000-0000-000000000002',
      '65000000-0000-0000-0000-000000000001',
      'c4000000-0000-0000-0000-000000000002', 'on',
      (select updated_at from public.station_field_junctions where id = 'c4000000-0000-0000-0000-000000000002'),
      'c4000000-0000-0000-0000-000000000001', 'off',
      (select updated_at from public.station_field_junctions where id = 'c4000000-0000-0000-0000-000000000001'),
      'd6000000-0000-0000-0000-000000000004', 'field_switch', true, false,
      '15000000-0000-0000-0000-000000000002'
    )$$,
  '23514', null,
  'hot-swap acknowledgement requires both destination-open and previous-closed confirmations'
);

select throws_ok(
  $$insert into public.field_irrigation_segments (
      farm_id, station_id, operation_id, field_id,
      routing_acknowledgement_id, start_source, started_at, started_by_user_id
    ) values (
      '35000000-0000-0000-0000-000000000001',
      '75000000-0000-0000-0000-000000000001',
      'b5000000-0000-0000-0000-000000000001',
      '65000000-0000-0000-0000-000000000001',
      'a5000000-0000-0000-0000-000000000003',
      'manual', '2030-02-01 08:31:00+00',
      '15000000-0000-0000-0000-000000000002'
    )$$,
  '23514', 'field_segment_routing_acknowledgement_context_mismatch',
  'a field-switch acknowledgement cannot be reused as a manual-start acknowledgement'
);

select throws_ok(
  $$update public.field_irrigation_segments
    set field_id = '65000000-0000-0000-0000-000000000001'
    where id = 'c5000000-0000-0000-0000-000000000001'$$,
  '23514', 'field_irrigation_segment_is_immutable',
  'a closed field segment cannot be rewritten'
);

select throws_ok(
  $$delete from public.field_irrigation_segments
    where id = 'c5000000-0000-0000-0000-000000000001'$$,
  '23514', 'field_irrigation_segment_is_immutable',
  'a field segment cannot be deleted'
);

-- Continuations preserve the session's original restart choice and remaining budget.
insert into public.station_operations (
  id, farm_id, station_id, source, status, requested_by_user_id,
  auto_restart_after_power_loss, requested_duration_seconds,
  remaining_duration_seconds, stop_deadline_at, started_at,
  start_received_at, ended_at, end_received_at, end_reason, idempotency_key
) values (
  'b5000000-0000-0000-0000-000000000004',
  '35000000-0000-0000-0000-000000000002',
  '75000000-0000-0000-0000-000000000003',
  'manual', 'interrupted', '25000000-0000-0000-0000-000000000001',
  true, 1800, 900, '2030-02-01 11:00:00+00',
  '2030-02-01 10:00:00+00', '2030-02-01 10:00:01+00',
  '2030-02-01 10:15:00+00', '2030-02-01 10:15:01+00',
  'manual_pause', 'b6000000-0000-0000-0000-000000000006'
);

select throws_ok(
  $$insert into public.station_operations (
      farm_id, station_id, resumed_from_operation_id, source, status,
      requested_by_user_id, auto_restart_after_power_loss,
      requested_duration_seconds, remaining_duration_seconds,
      stop_deadline_at, idempotency_key
    ) values (
      '35000000-0000-0000-0000-000000000002',
      '75000000-0000-0000-0000-000000000003',
      'b5000000-0000-0000-0000-000000000004',
      'automatic_power_recovery', 'starting', null, true, 900, 900,
      '2030-02-01 11:30:00+00',
      'b6000000-0000-0000-0000-000000000007'
    )$$,
  '23514', 'automatic_power_recovery_not_eligible',
  'manual pause cannot be resumed automatically after power restoration'
);

insert into public.station_operations (
  id, farm_id, station_id, resumed_from_operation_id,
  source, status, requested_by_user_id,
  auto_restart_after_power_loss, requested_duration_seconds,
  remaining_duration_seconds, stop_deadline_at, idempotency_key
) values (
  'b5000000-0000-0000-0000-000000000005',
  '35000000-0000-0000-0000-000000000002',
  '75000000-0000-0000-0000-000000000003',
  'b5000000-0000-0000-0000-000000000004',
  'manual_resume', 'starting', '25000000-0000-0000-0000-000000000001',
  true, 900, 900, '2030-02-01 11:30:00+00',
  'b6000000-0000-0000-0000-000000000008'
);

select throws_ok(
  $$insert into public.station_operations (
      farm_id, station_id, resumed_from_operation_id,
      source, status, requested_by_user_id,
      auto_restart_after_power_loss, requested_duration_seconds,
      remaining_duration_seconds, stop_deadline_at, idempotency_key
    ) values (
      '35000000-0000-0000-0000-000000000002',
      '75000000-0000-0000-0000-000000000003',
      'b5000000-0000-0000-0000-000000000004',
      'manual_resume', 'starting', '25000000-0000-0000-0000-000000000001',
      true, 900, 900, '2030-02-01 11:30:00+00',
      'b6000000-0000-0000-0000-000000000009'
    )$$,
  '23505', null,
  'one interrupted operation cannot produce duplicate continuation operations'
);

-- Farm-scoped history evidence.
insert into public.station_operation_history (
  farm_id, station_id, operation_id, event_type, previous_status,
  new_status, actor_type, actor_user_id, reason, occurred_at
) values
  ('35000000-0000-0000-0000-000000000001',
   '75000000-0000-0000-0000-000000000001',
   'b5000000-0000-0000-0000-000000000001',
   'started', 'starting', 'running', 'user',
   '15000000-0000-0000-0000-000000000002',
   'controller start confirmed', '2030-02-01 08:00:00+00'),
  ('35000000-0000-0000-0000-000000000002',
   '75000000-0000-0000-0000-000000000003',
   'b5000000-0000-0000-0000-000000000004',
   'interrupted', 'running', 'interrupted', 'user',
   '25000000-0000-0000-0000-000000000001',
   'manual pause', '2030-02-01 10:15:00+00');

select throws_ok(
  $$update public.station_operation_history
    set reason = 'rewritten'
    where operation_id = 'b5000000-0000-0000-0000-000000000001'$$,
  '23514', 'station_operation_history_is_immutable',
  'operation history cannot be rewritten'
);

-- RLS hides all other farm operations, segments, acknowledgements and history.
select pg_catalog.set_config('request.jwt.claim.sub',
  '15000000-0000-0000-0000-000000000002', true);
set local role authenticated;

select is((
  select count(*)::integer from public.station_operations
), 3, 'operator sees only operations in their farm');

select is((
  select count(*)::integer from public.field_irrigation_segments
), 3, 'operator sees only field segments in their farm');

select is((
  select count(*)::integer from public.routing_acknowledgements
), 4, 'operator sees only routing acknowledgements in their farm');

select is((
  select count(*)::integer from public.station_operation_history
), 1, 'operator sees only operation history in their farm');

reset role;

select pg_catalog.set_config('request.jwt.claim.sub',
  '25000000-0000-0000-0000-000000000001', true);
set local role authenticated;

select is((
  select count(*)::integer from public.station_operations
), 2, 'other farm owner sees only operations in their farm');

select is((
  select count(*)::integer from public.station_operation_history
), 1, 'other farm owner sees only operation history in their farm');

reset role;

select * from finish();
rollback;
