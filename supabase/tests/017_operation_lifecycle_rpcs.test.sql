begin;

select no_plan();

-- Structural, privilege and idempotency contracts.
select has_table('public', 'station_operation_action_requests',
  'operation action idempotency records exist');
select has_column('public', 'device_commands', 'not_before',
  'device commands have an explicit earliest execution time');
select has_column('public', 'station_operations', 'stop_intent',
  'operation records the requested stop/pause intent');
select has_index('public', 'device_commands',
  'device_commands_due_queue_idx',
  'queued commands can be polled by due time');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.station_operation_action_requests'::pg_catalog.regclass),
  'operation action idempotency records have RLS enabled');
select ok(not has_table_privilege('authenticated',
  'public.station_operation_action_requests', 'SELECT'),
  'clients cannot read internal operation idempotency records');
select ok(not has_table_privilege('authenticated',
  'public.station_operations', 'UPDATE'),
  'clients cannot directly mutate operation lifecycle state');
select ok(not has_table_privilege('authenticated',
  'public.device_commands', 'INSERT'),
  'clients cannot directly create device commands');

select ok(has_function_privilege('authenticated',
  'public.start_manual_irrigation(uuid,uuid,uuid,integer,boolean,uuid,text,uuid)',
  'EXECUTE'), 'authenticated members can request a guarded manual start');
select ok(has_function_privilege('authenticated',
  'public.request_station_operation_stop(uuid,uuid,uuid,text,timestamptz,text,uuid)',
  'EXECUTE'), 'authenticated members can request a guarded stop or pause');
select ok(has_function_privilege('authenticated',
  'public.switch_operation_field(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid)',
  'EXECUTE'), 'authenticated members can request an acknowledged field switch');
select ok(has_function_privilege('authenticated',
  'public.resume_station_operation(uuid,uuid,uuid,uuid,uuid,text,uuid)',
  'EXECUTE'), 'authenticated members can explicitly resume an interrupted operation');
select ok(has_function_privilege('authenticated',
  'public.create_irrigation_schedule_with_operation_resolution(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,text)',
  'EXECUTE'), 'authenticated members can create schedules with explicit operation conflict resolution');
select ok(has_function_privilege('authenticated',
  'public.edit_irrigation_schedule_with_operation_resolution(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,text)',
  'EXECUTE'), 'authenticated members can edit schedules with explicit operation conflict resolution');
select ok(has_function_privilege('authenticated',
  'public.extend_station_operation(uuid,uuid,uuid,integer,text,jsonb,text,uuid)',
  'EXECUTE'), 'authenticated members can extend a running operation with explicit schedule conflict choices');
select ok((select count(*)::integer from pg_catalog.pg_trigger
  where tgname = 'irrigation_schedules_guard_active_operation_conflict'
    and not tgisinternal) = 1,
  'legacy schedule RPCs are guarded against active-operation overlap');
select ok(not has_function_privilege('service_role',
  'public.start_manual_irrigation(uuid,uuid,uuid,integer,boolean,uuid,text,uuid)',
  'EXECUTE'), 'service role cannot impersonate a human manual start');
select ok(not has_function_privilege('anon',
  'public.request_station_operation_stop(uuid,uuid,uuid,text,timestamptz,text,uuid)',
  'EXECUTE'), 'anonymous users cannot request operation stops');

-- Synthetic farm with an Operator, two assigned fields and one ready station.
insert into auth.users (id, email, email_confirmed_at) values
  ('17000000-0000-0000-0000-000000000001', 'operation017-owner@example.test', pg_catalog.now()),
  ('17000000-0000-0000-0000-000000000002', 'operation017-operator@example.test', pg_catalog.now()),
  ('17000000-0000-0000-0000-000000000003', 'operation017-manager@example.test', pg_catalog.now()),
  ('27000000-0000-0000-0000-000000000001', 'operation017-other@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('37000000-0000-0000-0000-000000000001', 'Operation 017 Farm', 'Europe/Athens', 'GR',
   '17000000-0000-0000-0000-000000000001'),
  ('37000000-0000-0000-0000-000000000002', 'Operation 017 Other Farm', 'Europe/Athens', 'GR',
   '27000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('47000000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000001', '17000000-0000-0000-0000-000000000001'),
  ('47000000-0000-0000-0000-000000000002', '37000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000002', '17000000-0000-0000-0000-000000000001'),
  ('47000000-0000-0000-0000-000000000004', '37000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000003', '17000000-0000-0000-0000-000000000001'),
  ('47000000-0000-0000-0000-000000000003', '37000000-0000-0000-0000-000000000002',
   '27000000-0000-0000-0000-000000000001', '27000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('47000000-0000-0000-0000-000000000001', 'owner', '17000000-0000-0000-0000-000000000001'),
  ('47000000-0000-0000-0000-000000000002', 'operator', '17000000-0000-0000-0000-000000000001'),
  ('47000000-0000-0000-0000-000000000004', 'manager', '17000000-0000-0000-0000-000000000001'),
  ('47000000-0000-0000-0000-000000000003', 'owner', '27000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name) values
  ('67000000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000001', 'North Field'),
  ('67000000-0000-0000-0000-000000000002', '37000000-0000-0000-0000-000000000001', 'South Field');

insert into public.pump_stations (id, farm_id, name) values
  ('77000000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000001', 'Station One');

insert into public.field_station_assignments (
  id, farm_id, field_id, station_id, assignment_type, starts_at, created_by
) values
  ('87000000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000001',
   '67000000-0000-0000-0000-000000000001', '77000000-0000-0000-0000-000000000001',
   'usual', pg_catalog.now() - interval '1 day', '17000000-0000-0000-0000-000000000001'),
  ('87000000-0000-0000-0000-000000000002', '37000000-0000-0000-0000-000000000001',
   '67000000-0000-0000-0000-000000000002', '77000000-0000-0000-0000-000000000001',
   'usual', pg_catalog.now() - interval '1 day', '17000000-0000-0000-0000-000000000001');

insert into public.devices (
  id, farm_id, station_id, device_role, device_type, name, enabled
) values (
  '97000000-0000-0000-0000-000000000001',
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  'station_controller', 'raspberry_pi', 'Primary Controller', true
);

insert into public.actuators (
  id, farm_id, device_id, station_id, actuator_type, code, name, enabled
) values (
  'a7000000-0000-0000-0000-000000000001',
  '37000000-0000-0000-0000-000000000001',
  '97000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  'pump_relay', 'pump', 'Pump Relay', true
);

insert into public.sensors (
  id, farm_id, device_id, code, measurement_type, unit, enabled
) values (
  'b7000000-0000-0000-0000-000000000001',
  '37000000-0000-0000-0000-000000000001',
  '97000000-0000-0000-0000-000000000001',
  'mains', 'mains_power_present', 'boolean', true
);

insert into public.sensor_readings (
  farm_id, sensor_id, source_reading_id, recorded_at, value, quality
) values (
  '37000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'c7000000-0000-0000-0000-000000000001',
  pg_catalog.now(), 1, 'valid'
);

update public.station_power_state
set mains_status = 'available',
    device_id = '97000000-0000-0000-0000-000000000001',
    sensor_id = 'b7000000-0000-0000-0000-000000000001',
    source_reading_id = 'c7000000-0000-0000-0000-000000000001',
    reported_at = (select recorded_at from public.sensor_readings
      where sensor_id = 'b7000000-0000-0000-0000-000000000001'
        and source_reading_id = 'c7000000-0000-0000-0000-000000000001'),
    received_at = (select received_at from public.sensor_readings
      where sensor_id = 'b7000000-0000-0000-0000-000000000001'
        and source_reading_id = 'c7000000-0000-0000-0000-000000000001')
where station_id = '77000000-0000-0000-0000-000000000001';

insert into public.device_state (
  device_id, farm_id, reported_health, reported_at
) values (
  '97000000-0000-0000-0000-000000000001',
  '37000000-0000-0000-0000-000000000001',
  'healthy', pg_catalog.now()
);

insert into public.actuator_state (
  actuator_id, farm_id, desired_state, reported_state, evidence_type, reported_at
) values (
  'a7000000-0000-0000-0000-000000000001',
  '37000000-0000-0000-0000-000000000001',
  'off', 'off', 'controller_output', pg_catalog.now()
);

insert into public.station_safety_settings (
  farm_id, station_id, maximum_runtime_seconds, cooldown_seconds,
  power_stable_seconds, telemetry_max_age_seconds, created_by, updated_by
) values (
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  3600, 0, 30, 60,
  '17000000-0000-0000-0000-000000000001',
  '17000000-0000-0000-0000-000000000001'
);

insert into public.station_field_junctions (
  id, farm_id, station_id, field_id, reported_status, created_by, updated_by
) values
  ('d7000000-0000-0000-0000-000000000001',
   '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000001',
   '67000000-0000-0000-0000-000000000001',
   'on', '17000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000001'),
  ('d7000000-0000-0000-0000-000000000002',
   '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000001',
   '67000000-0000-0000-0000-000000000002',
   'off', '17000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000001');

-- The Operator can request a start. The operation remains starting and has no
-- field segment until trusted controller evidence arrives in migration 018.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);

select ok(public.start_manual_irrigation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000001',
  600, true,
  'd7000000-0000-0000-0000-000000000001',
  'Manual irrigation test',
  'e7000000-0000-0000-0000-000000000001'
) is not null, 'Operator can request a safe manual start');

select is((select status from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  'starting', 'manual start creates a starting operation, not a confirmed run');
select is((select count(*)::integer from public.field_irrigation_segments
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
  )),
  0, 'manual start does not create an actual field segment before controller evidence');
select is(public.start_manual_irrigation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000001',
  600, true,
  'd7000000-0000-0000-0000-000000000001',
  'Manual irrigation retry',
  'e7000000-0000-0000-0000-000000000001'
), (select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  'retrying a start with the same key returns the original operation');

select throws_ok($$select public.start_manual_irrigation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000001',
  600, true,
  'd7000000-0000-0000-0000-000000000001',
  'Invalid reuse',
  'e7000000-0000-0000-0000-000000000002'
)$$, '23505', null,
  'a second start cannot occupy a station while its first operation is starting');

-- Simulate later controller confirmation only to exercise the subsequent RPCs.
-- This is test setup, not a client-writable production transition.
reset role;
update public.station_operations
set status = 'running',
    started_at = pg_catalog.now() - interval '30 seconds',
    start_received_at = pg_catalog.now() - interval '30 seconds'
where idempotency_key = 'e7000000-0000-0000-0000-000000000001';

insert into public.field_irrigation_segments (
  farm_id, station_id, operation_id, field_id, routing_acknowledgement_id,
  start_source, start_reason, started_at, started_by_user_id
)
select o.farm_id, o.station_id, o.id, '67000000-0000-0000-0000-000000000001',
       ra.id, 'manual', 'Controller confirmed start',
       pg_catalog.now() - interval '25 seconds',
       '17000000-0000-0000-0000-000000000002'
from public.station_operations o
join public.routing_acknowledgements ra
  on ra.operation_id = o.id and ra.acknowledgement_type = 'manual_start'
where o.idempotency_key = 'e7000000-0000-0000-0000-000000000001';

-- The two human routing confirmations are captured as an exact junction snapshot.
update public.station_field_junctions
set reported_status = 'off', updated_by = '17000000-0000-0000-0000-000000000002'
where id = 'd7000000-0000-0000-0000-000000000001';
update public.station_field_junctions
set reported_status = 'on', updated_by = '17000000-0000-0000-0000-000000000002'
where id = 'd7000000-0000-0000-0000-000000000002';

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);

select ok(public.switch_operation_field(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  '67000000-0000-0000-0000-000000000002',
  'd7000000-0000-0000-0000-000000000002',
  'd7000000-0000-0000-0000-000000000001',
  'Switch to South Field',
  'e7000000-0000-0000-0000-000000000003'
) is not null, 'Operator can atomically acknowledge and record a real-time field switch');

select is((select count(*)::integer from public.field_irrigation_segments
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
  ) and ended_at is null),
  1, 'field switch leaves exactly one open segment');
select is((select count(*)::integer from public.field_irrigation_segments
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
  ) and ended_at is not null),
  1, 'field switch closes the previous segment without ending the operation');
select is((select status from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  'running', 'field switch keeps the continuous station operation running');

-- A deliberate pause is represented by a confirmed interruption. Resuming it
-- requires an explicit authenticated action and creates a linked new operation.
reset role;
update public.device_commands
set status = 'delivered', delivered_at = pg_catalog.now()
where operation_id = (
  select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
) and command_type = 'pump_start' and status = 'queued';
update public.device_commands
set status = 'acknowledged', acknowledged_at = pg_catalog.now()
where operation_id = (
  select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
) and command_type = 'pump_start' and status = 'delivered';
update public.device_commands
set status = 'succeeded', completed_at = pg_catalog.now()
where operation_id = (
  select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
) and command_type = 'pump_start' and status = 'acknowledged';

update public.field_irrigation_segments
set end_source = 'system', end_reason = 'manual_pause',
    ended_at = pg_catalog.clock_timestamp(), end_received_at = pg_catalog.clock_timestamp()
where operation_id = (
  select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
) and ended_at is null;

update public.station_operations
set status = 'interrupted',
    ended_at = pg_catalog.now(),
    end_received_at = pg_catalog.now(),
    end_reason = 'manual_pause',
    remaining_duration_seconds = 300
where idempotency_key = 'e7000000-0000-0000-0000-000000000001';

update public.actuator_state
set reported_at = pg_catalog.now()
where actuator_id = 'a7000000-0000-0000-0000-000000000001';

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);

select ok(public.resume_station_operation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  '67000000-0000-0000-0000-000000000002',
  'd7000000-0000-0000-0000-000000000002',
  'Resume after deliberate pause',
  'e7000000-0000-0000-0000-000000000005'
) is not null, 'Operator can explicitly resume an interrupted manual operation');

select is((select source from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  'manual_resume', 'manual resume creates a new operation with manual_resume source');
select is((select resumed_from_operation_id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  (select id from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  'manual resume preserves the parent operation lineage');
select is((select requested_duration_seconds from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  300, 'manual resume uses exactly the retained remaining duration');
select is(public.resume_station_operation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  '67000000-0000-0000-0000-000000000002',
  'd7000000-0000-0000-0000-000000000002',
  'Retry manual resume',
  'e7000000-0000-0000-0000-000000000005'
), (select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  'manual resume retry returns the original continuation');

reset role;
update public.station_operations
set status = 'running',
    started_at = pg_catalog.now() - interval '5 seconds',
    start_received_at = pg_catalog.now() - interval '5 seconds'
where idempotency_key = 'e7000000-0000-0000-0000-000000000005';

insert into public.field_irrigation_segments (
  farm_id, station_id, operation_id, field_id, routing_acknowledgement_id,
  start_source, start_reason, started_at, started_by_user_id
)
select o.farm_id, o.station_id, o.id, '67000000-0000-0000-0000-000000000002',
       ra.id, 'resume', 'Controller confirmed resumed start',
       pg_catalog.now() - interval '3 seconds',
       '17000000-0000-0000-0000-000000000002'
from public.station_operations o
join public.routing_acknowledgements ra
  on ra.operation_id = o.id and ra.acknowledgement_type = 'manual_start'
where o.idempotency_key = 'e7000000-0000-0000-0000-000000000005';

reset role;
update public.actuator_state
set reported_state = 'on', reported_at = pg_catalog.clock_timestamp()
where actuator_id = 'a7000000-0000-0000-0000-000000000001';

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000003', true);

-- A future schedule beyond the current stop deadline can be created. Extending
-- into its window requires the user to preserve it or explicitly move it.
select ok(public.create_irrigation_schedule(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000002',
  pg_catalog.now() + interval '350 seconds',
  120, true, 'Upcoming schedule to preserve or displace',
  'e7000000-0000-0000-0000-000000000009'
) is not null, 'future schedule can be created beyond the current operation deadline');

select is(public.extend_station_operation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  120, 'keep_upcoming', '[]'::jsonb,
  'Keep the upcoming schedule',
  'e7000000-0000-0000-0000-000000000010'
), (select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  'choosing to keep an upcoming schedule records a no-extension decision');

select is((select requested_duration_seconds from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  300, 'keep-upcoming choice does not extend the current operation');
select is((select stop_deadline_at from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  pg_catalog.now() + interval '300 seconds',
  'keep-upcoming choice preserves the original stop deadline');

select is(public.extend_station_operation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  120, 'prioritize_current',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'schedule_id', (select id from public.irrigation_schedules
      where station_id = '77000000-0000-0000-0000-000000000001'
        and field_id = '67000000-0000-0000-0000-000000000002'
        and scheduled_at = pg_catalog.now() + interval '350 seconds'),
    'scheduled_at', pg_catalog.now() + interval '500 seconds'
  )),
  'Prioritize current irrigation and move the upcoming schedule',
  'e7000000-0000-0000-0000-000000000011'
), (select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  'prioritize-current choice extends the operation after explicit rescheduling');

select is((select requested_duration_seconds from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  420, 'prioritize-current choice extends requested runtime by the chosen amount');
select is((select remaining_duration_seconds from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  420, 'prioritize-current choice adds the extension to retained remaining runtime');
select ok((select scheduled_at >= (
  select stop_deadline_at from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'
) from public.irrigation_schedules
  where station_id = '77000000-0000-0000-0000-000000000001'
    and field_id = '67000000-0000-0000-0000-000000000002'
    and scheduled_at = pg_catalog.now() + interval '500 seconds'),
  'displaced schedule is moved beyond the extended operation deadline');
select is((select version from public.irrigation_schedules
  where station_id = '77000000-0000-0000-0000-000000000001'
    and field_id = '67000000-0000-0000-0000-000000000002'
    and scheduled_at = pg_catalog.now() + interval '500 seconds'),
  2, 'displaced schedule receives a new immutable plan version');

select is(public.extend_station_operation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  120, 'prioritize_current',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'schedule_id', (select id from public.irrigation_schedules
      where station_id = '77000000-0000-0000-0000-000000000001'
        and field_id = '67000000-0000-0000-0000-000000000002'
        and scheduled_at = pg_catalog.now() + interval '500 seconds'),
    'scheduled_at', pg_catalog.now() + interval '500 seconds'
  )),
  'Retry extension',
  'e7000000-0000-0000-0000-000000000011'
), (select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  'extension retry returns the original operation without extending twice');

select ok(public.edit_irrigation_schedule_with_operation_resolution(
  '37000000-0000-0000-0000-000000000001',
  (select id from public.irrigation_schedules
   where station_id = '77000000-0000-0000-0000-000000000001'
     and field_id = '67000000-0000-0000-0000-000000000002'
     and scheduled_at = pg_catalog.now() + interval '500 seconds'),
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000002',
  pg_catalog.now() + interval '700 seconds',
  120, true, 'Move the displaced schedule later',
  'e7000000-0000-0000-0000-000000000012',
  'none'
) is not null,
  'schedule edit wrapper safely edits a schedule outside the active operation window');

select is((select count(*)::integer from public.irrigation_schedules
  where station_id = '77000000-0000-0000-0000-000000000001'
    and field_id = '67000000-0000-0000-0000-000000000002'
    and scheduled_at = pg_catalog.now() + interval '700 seconds'),
  1, 'schedule edit commits the explicitly requested new start time');

select throws_ok($q$select public.create_irrigation_schedule_with_operation_resolution(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000002',
  pg_catalog.now() + interval '30 seconds',
  300, true, 'Require explicit conflict choice',
  'e7000000-0000-0000-0000-000000000006',
  'none'
)$q$, 'P0001', 'active_operation_conflict_confirmation_required',
  'new schedule creation refuses to overlap an active operation without an explicit choice');

select ok(public.create_irrigation_schedule_with_operation_resolution(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000002',
  pg_catalog.now() + interval '30 seconds',
  300, true, 'Replace current irrigation at schedule boundary',
  'e7000000-0000-0000-0000-000000000007',
  'stop_at_schedule_start'
) is not null, 'schedule conflict choice atomically requests a deferred stop and creates the schedule');

select is((select status from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  'stop_pending', 'deferred schedule replacement keeps the current operation occupying the station');
select is((select stop_intent from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  'schedule_replacement', 'operation records why its stop was requested');
select ok(exists (
  select 1 from public.station_operation_history h
  where h.operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000005'
  )
    and h.event_type = 'schedule_replacement_resolution_selected'
    and h.metadata->>'resolution' = 'stop_at_schedule_start'
), 'audit history records the exact schedule conflict option selected by the user');
select is((select scheduled_at from public.irrigation_schedules
  where station_id = '77000000-0000-0000-0000-000000000001'
    and field_id = '67000000-0000-0000-0000-000000000002'
    and scheduled_at = (
      select stop_deadline_at from public.station_operations
      where idempotency_key = 'e7000000-0000-0000-0000-000000000005'
    )),
  (select stop_deadline_at from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000005'),
  'new schedule start and deferred operation stop deadline are identical');

select is(public.create_irrigation_schedule_with_operation_resolution(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000002',
  (select scheduled_at from public.irrigation_schedules
   where station_id = '77000000-0000-0000-0000-000000000001'
     and field_id = '67000000-0000-0000-0000-000000000002'
     and scheduled_at = (
       select stop_deadline_at from public.station_operations
       where idempotency_key = 'e7000000-0000-0000-0000-000000000005'
     )),
  300, true, 'Retry schedule creation',
  'e7000000-0000-0000-0000-000000000007',
  'stop_at_schedule_start'
), (select id from public.irrigation_schedules
  where station_id = '77000000-0000-0000-0000-000000000001'
    and field_id = '67000000-0000-0000-0000-000000000002'
    and scheduled_at = (
      select stop_deadline_at from public.station_operations
      where idempotency_key = 'e7000000-0000-0000-0000-000000000005'
    )),
  'retrying schedule creation returns the original schedule without another stop request');

select throws_ok($q$select public.create_irrigation_schedule(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000002',
  pg_catalog.now() + interval '10 seconds',
  5, true, 'Attempt to bypass conflict wrapper',
  'e7000000-0000-0000-0000-000000000008'
)$q$, '23P01', 'schedule_conflicts_with_active_station_operation',
  'legacy schedule creation cannot bypass active-operation conflict protection');

select throws_ok($q$select public.edit_irrigation_schedule(
  '37000000-0000-0000-0000-000000000001',
  (select id from public.irrigation_schedules
   where station_id = '77000000-0000-0000-0000-000000000001'
     and field_id = '67000000-0000-0000-0000-000000000002'
     and scheduled_at = pg_catalog.now() + interval '700 seconds'),
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000002',
  pg_catalog.now() + interval '10 seconds',
  5, true, 'Attempt to bypass edit conflict wrapper',
  'e7000000-0000-0000-0000-000000000013'
)$q$, '23P01', 'schedule_conflicts_with_active_station_operation',
  'legacy schedule editing cannot bypass active-operation conflict protection');

reset role;

select is((select count(*)::integer from public.device_commands
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
  ) and command_type = 'pump_start' and status = 'succeeded'),
  1, 'confirmed initial pump start is retained as succeeded');
select ok((select not_before > requested_at and expires_at = 'infinity'::timestamptz
  from public.device_commands
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000005'
  ) and command_type = 'pump_stop'),
  'deferred stop command cannot be executed before its boundary and has no invented expiry');
select is((select count(*)::integer from public.device_commands
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000005'
  ) and command_type = 'pump_start' and status = 'queued'),
  0, 'stop request supersedes a queued start request');
select is((select status from public.device_commands
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000005'
  ) and command_type = 'pump_start'),
  'superseded', 'the original queued start is retained as superseded');
select is((select count(*)::integer from public.device_commands
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000005'
  ) and command_type = 'pump_stop'),
  1, 'deferred stop retry does not enqueue a duplicate command');

select * from finish();
rollback;
