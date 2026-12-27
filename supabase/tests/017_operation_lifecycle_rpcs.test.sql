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
  ('47000000-0000-0000-0000-000000000003', '37000000-0000-0000-0000-000000000002',
   '27000000-0000-0000-0000-000000000001', '27000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('47000000-0000-0000-0000-000000000001', 'owner', '17000000-0000-0000-0000-000000000001'),
  ('47000000-0000-0000-0000-000000000002', 'operator', '17000000-0000-0000-0000-000000000001'),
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
select is((select count(*)::integer from public.device_commands
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
  ) and command_type = 'pump_start' and status = 'queued'),
  1, 'manual start queues exactly one pump-start command');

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

select is(public.request_station_operation_stop(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  'schedule_replacement',
  pg_catalog.now() + interval '30 seconds',
  'Upcoming schedule boundary',
  'e7000000-0000-0000-0000-000000000004'
), (select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  'authorized deferred stop request is recorded against the current operation');

select is((select status from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  'stop_pending', 'deferred stop keeps the station occupied in stop_pending');
select ok((select not_before > requested_at and expires_at = 'infinity'::timestamptz
  from public.device_commands
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
  ) and command_type = 'pump_stop'),
  'deferred stop command cannot be executed before its boundary and has no invented expiry');
select is((select count(*)::integer from public.device_commands
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
  ) and command_type = 'pump_start' and status = 'queued'),
  0, 'stop request supersedes a queued start request');
select is((select status from public.device_commands
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
  ) and command_type = 'pump_start'),
  'superseded', 'the original queued start is retained as superseded');

select is(public.request_station_operation_stop(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  'schedule_replacement',
  pg_catalog.now() + interval '30 seconds',
  'Retry same boundary',
  'e7000000-0000-0000-0000-000000000004'
), (select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000001'),
  'retrying a deferred stop with the same key returns the original operation');
select is((select count(*)::integer from public.device_commands
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000001'
  ) and command_type = 'pump_stop'),
  1, 'deferred stop retry does not enqueue a duplicate command');

reset role;

select * from finish();
rollback;
