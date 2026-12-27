begin;
select no_plan();

select has_table('public', 'actuator_evidence_events',
  'trusted actuator evidence is retained as immutable history');
select has_table('public', 'station_operation_recovery_attempts',
  'automatic recovery decisions are retained as immutable history');
select has_column('public', 'station_operations', 'stop_reason_code',
  'system stop requests retain an explicit safety reason');
select has_function('public', 'start_claimed_irrigation_schedule',
  array['uuid','uuid','uuid','uuid'],
  'trusted scheduler can consume a private schedule claim');
select has_function('public', 'record_device_health',
  array['uuid','text','timestamp with time zone','text','jsonb'],
  'trusted controller health ingestion exists');
select ok(has_function_privilege('service_role',
  'public.ingest_sensor_reading(uuid,uuid,uuid,timestamptz,double precision,text,jsonb)',
  'EXECUTE'), 'only the trusted service role can ingest sensor readings');
select ok(has_function_privilege('service_role',
  'public.record_actuator_evidence(uuid,uuid,uuid,text,text,timestamptz,uuid,jsonb)',
  'EXECUTE'), 'only the trusted service role can ingest actuator evidence');
select ok(has_function_privilege('service_role',
  'public.attempt_automatic_operation_recovery(uuid,uuid,uuid,uuid)',
  'EXECUTE'), 'only the trusted service role can attempt automatic recovery');
select ok(has_function_privilege('service_role',
  'public.start_claimed_irrigation_schedule(uuid,uuid,uuid,uuid)',
  'EXECUTE'), 'only the trusted service role can consume scheduler claims');
select ok(not has_function_privilege('authenticated',
  'public.record_actuator_evidence(uuid,uuid,uuid,text,text,timestamptz,uuid,jsonb)',
  'EXECUTE'), 'farm clients cannot forge controller evidence');
select ok(not has_table_privilege('authenticated',
  'public.actuator_evidence_events', 'INSERT'),
  'farm clients cannot insert actuator evidence directly');
select ok(not has_table_privilege('authenticated',
  'public.station_operation_recovery_attempts', 'INSERT'),
  'farm clients cannot insert recovery decisions directly');
select ok(not has_function_privilege('authenticated',
  'public.station_power_is_stable(uuid,uuid,timestamptz)',
  'EXECUTE'), 'farm clients cannot invoke internal power-safety checks');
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

-- Build a realistic, server-received stable-power window for start checks.
update public.sensor_readings
set received_at = pg_catalog.clock_timestamp() - interval '60 seconds'
where sensor_id = 'b7000000-0000-0000-0000-000000000001'
  and source_reading_id = 'c7000000-0000-0000-0000-000000000001';

select public.ingest_sensor_reading(
  '97000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'c7000000-0000-0000-0000-000000000007',
  pg_catalog.now(), 1, 'valid', '{}'::jsonb
);
update public.sensor_readings
set received_at = pg_catalog.clock_timestamp() - interval '30 seconds'
where sensor_id = 'b7000000-0000-0000-0000-000000000001'
  and source_reading_id = 'c7000000-0000-0000-0000-000000000007';

select public.ingest_sensor_reading(
  '97000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'c7000000-0000-0000-0000-000000000008',
  pg_catalog.now(), 1, 'valid', '{}'::jsonb
);

update public.station_power_state
set received_at = (select r.received_at from public.sensor_readings r
  where r.sensor_id = 'b7000000-0000-0000-0000-000000000001'
    and r.source_reading_id = 'c7000000-0000-0000-0000-000000000008')
where station_id = '77000000-0000-0000-0000-000000000001';

update public.actuator_state
set reported_state = 'off',
    evidence_type = 'independent_feedback',
    reported_at = pg_catalog.now()
where actuator_id = 'a7000000-0000-0000-0000-000000000001';

select ok(public.record_device_health(
  '97000000-0000-0000-0000-000000000001',
  'healthy', pg_catalog.now(), 'test-firmware',
  '{"health":"nominal"}'::jsonb
) is not null, 'trusted device health ingestion records a fresh controller report');
select is((select reported_health from public.device_state
  where device_id = '97000000-0000-0000-0000-000000000001'),
  'healthy', 'device health projection reflects the trusted report');

-- The initial trusted power evidence spans the stability window.
select ok(public.station_power_is_stable(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  pg_catalog.clock_timestamp()
), 'fresh valid mains readings can establish a stable-power window');

insert into public.sensor_readings (
  farm_id, sensor_id, source_reading_id, recorded_at, value, quality
) values (
  '37000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'c7000000-0000-0000-0000-000000000009',
  pg_catalog.now(), 1, 'suspect'
);

select ok(not public.station_power_is_stable(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select r.received_at + interval '30 seconds' from public.sensor_readings r
   where r.sensor_id = 'b7000000-0000-0000-0000-000000000001'
     and r.source_reading_id = 'c7000000-0000-0000-0000-000000000009')
), 'a suspect reading inside the stability window invalidates automatic recovery evidence');

update public.sensor_readings
set quality = 'valid'
where sensor_id = 'b7000000-0000-0000-0000-000000000001'
  and source_reading_id = 'c7000000-0000-0000-0000-000000000009';

-- Create a due schedule and publish an immutable controller plan.
-- Routine schedule management is granted to Managers and Operators, not Owners.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000003', true);

select ok(public.create_irrigation_schedule_with_operation_resolution(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000001',
  pg_catalog.clock_timestamp() + interval '1 second',
  600, true, 'Controller plan test',
  'e7000000-0000-0000-0000-000000000010',
  'none'
) is not null, 'Manager can create a due schedule');

select ok(public.acknowledge_scheduled_routing(
  '37000000-0000-0000-0000-000000000001',
  (select id from public.irrigation_schedules
   where farm_id = '37000000-0000-0000-0000-000000000001'
   order by created_at desc limit 1),
  'd7000000-0000-0000-0000-000000000001',
  'Confirmed the scheduled destination route is open'
) is not null, 'Manager explicitly acknowledges the exact schedule route');

reset role;

select ok(public.publish_station_device_plan(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '97000000-0000-0000-0000-000000000001'
) is not null, 'service worker can publish a station controller plan');

reset role;
select is((select status from public.device_plans
  where station_id = '77000000-0000-0000-0000-000000000001'
  order by version desc limit 1),
  'published', 'device plan is published before its transaction commits');
select is((select count(*)::integer from public.device_plan_items
  where device_plan_id = (select id from public.device_plans
    where station_id = '77000000-0000-0000-0000-000000000001'
    order by version desc limit 1)),
  1, 'published plan contains the exact current schedule version');
reset role;
select is(pg_catalog.jsonb_array_length(
  public.get_latest_station_device_plan('97000000-0000-0000-0000-000000000001')->'items'
), 1, 'controller plan retrieval returns its immutable schedule items');

select pg_catalog.pg_sleep(1.1);

select is((
  with claimed as (
    select * from public.claim_due_irrigation_schedules(10, 60)
  )
  select public.start_claimed_irrigation_schedule(
    '37000000-0000-0000-0000-000000000001',
    claimed.schedule_id, claimed.claim_token,
    'e7000000-0000-0000-0000-000000000019'
  )->>'decision'
  from claimed
), 'started', 'scheduler claim is consumed into a guarded scheduled operation and start command');

reset role;
select is((select status from public.irrigation_schedules
  where id = (select schedule_id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000019')),
  'starting', 'claimed schedule enters starting only with its operation and command');

reset role;
select is((select count(*)::integer
  from public.claim_due_device_commands(
    '97000000-0000-0000-0000-000000000001', 10
  )
  where operation_id = (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000019')),
  1, 'scheduled pump start is available through the controller command queue');

select is(public.acknowledge_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000019')
     and command_type = 'pump_start')
), 'acknowledged', 'controller acknowledges the scheduled start command');
select is(public.complete_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000019')
     and command_type = 'pump_start'),
  true, '{"accepted":true}'::jsonb, null
), 'succeeded', 'controller completes the scheduled start request');

select is((public.record_actuator_evidence(
  '97000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  'f7000000-0000-0000-0000-000000000019',
  'on', 'independent_feedback', pg_catalog.now(),
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000019')
     and command_type = 'pump_start'),
  '{}'::jsonb
)->>'decision'), 'running',
  'independent feedback confirms the scheduled pump start');

select is((select status from public.irrigation_schedules
  where id = (select schedule_id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000019')),
  'running', 'scheduled record becomes running only after independent actuator feedback');

reset role;
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);

select ok(public.request_station_operation_stop(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000019'),
  'stop', pg_catalog.now(), 'Finish scheduled test operation',
  'e7000000-0000-0000-0000-000000000020'
) is not null, 'Operator can stop the scheduled operation');

reset role;
select * from public.claim_due_device_commands(
  '97000000-0000-0000-0000-000000000001', 10
) where operation_id = (select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000019')
  and command_type = 'pump_stop';
select is(public.acknowledge_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000019')
     and command_type = 'pump_stop')
), 'acknowledged', 'controller acknowledges the scheduled stop command');
select is(public.complete_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000019')
     and command_type = 'pump_stop'),
  true, '{"accepted":true}'::jsonb, null
), 'succeeded', 'controller completes the scheduled stop request');
select is((public.record_actuator_evidence(
  '97000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  'f7000000-0000-0000-0000-000000000020',
  'off', 'independent_feedback', pg_catalog.clock_timestamp(),
  null, '{}'::jsonb
)->>'decision'), 'completed',
  'independent feedback confirms the scheduled operation has stopped');
select is((select status from public.irrigation_schedules
  where id = (select schedule_id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000019')),
  'cancelled', 'confirmed manual stop cancels the scheduled occurrence');

select is((select cancelled_by from public.irrigation_schedules
  where id = (select schedule_id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000019')),
  '17000000-0000-0000-0000-000000000002'::uuid,
  'confirmed cancellation retains the Operator who requested the stop');
select ok((select cancelled_at is not null and cancellation_reason = 'manual_stop'
  from public.irrigation_schedules
  where id = (select schedule_id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000019')),
  'confirmed cancellation records its trusted confirmation time and reason');

-- A manual start is not considered running until independent feedback confirms it.
reset role;
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);

select ok(public.start_manual_irrigation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000001',
  600, true,
  'd7000000-0000-0000-0000-000000000001',
  'Evidence start test',
  'e7000000-0000-0000-0000-000000000011'
) is not null, 'Operator can request a guarded manual start');

reset role;

select is((select count(*)::integer
  from public.claim_due_device_commands(
    '97000000-0000-0000-0000-000000000001', 10
  )
  where operation_id = (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000011')),
  1, 'device poll claims the due start command');
select is((select count(*)::integer
  from public.claim_due_device_commands(
    '97000000-0000-0000-0000-000000000001', 10
  )
  where operation_id = (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000011')),
  1, 'unacknowledged delivered commands are safely redelivered for at-least-once delivery');

select is(public.acknowledge_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000011')
     and command_type = 'pump_start')
), 'acknowledged', 'controller can acknowledge receipt of its start command');

select is(public.complete_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000011')
     and command_type = 'pump_start'),
  true, '{"accepted":true}'::jsonb, null
), 'succeeded', 'controller command completion is recorded independently from physical actuation');

select is((public.record_actuator_evidence(
  '97000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  'f7000000-0000-0000-0000-000000000011',
  'on', 'independent_feedback', pg_catalog.now(),
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000011')
     and command_type = 'pump_start'),
  '{}'::jsonb
)->>'decision'), 'running',
  'independent feedback, not command acknowledgement, confirms operation start');

select is((select status from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000011'),
  'running', 'confirmed start transitions the operation to running');
select is((select count(*)::integer from public.field_irrigation_segments
  where operation_id = (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000011')
    and ended_at is null),
  1, 'the field segment begins only after independent start feedback');

-- Controller output alone is not proof of a physical stop.
reset role;
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);

select ok(public.request_station_operation_stop(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000011'),
  'pause', pg_catalog.now(), 'Manual pause evidence test',
  'e7000000-0000-0000-0000-000000000012'
) is not null, 'Operator can request a manual pause');

reset role;

select count(*) from public.claim_due_device_commands(
  '97000000-0000-0000-0000-000000000001', 10
) where operation_id = (select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000011')
  and command_type = 'pump_stop';
select is(public.acknowledge_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000011')
     and command_type = 'pump_stop')
), 'acknowledged', 'controller acknowledges the manual pause command');
select is(public.complete_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000011')
     and command_type = 'pump_stop'),
  true, '{"accepted":true}'::jsonb, null
), 'succeeded', 'controller command completion does not itself confirm the physical stop');

select ok((public.record_actuator_evidence(
  '97000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  'f7000000-0000-0000-0000-000000000012',
  'off', 'controller_output', pg_catalog.clock_timestamp(),
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000011')
     and command_type = 'pump_stop'),
  '{}'::jsonb
)->>'decision') = 'telemetry_only',
  'controller output off is recorded as telemetry only');

select is((select status from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000011'),
  'stop_pending', 'controller output off does not release station occupancy');

select is((public.record_actuator_evidence(
  '97000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  'f7000000-0000-0000-0000-000000000013',
  'off', 'independent_feedback', pg_catalog.clock_timestamp(),
  null, '{}'::jsonb
)->>'decision'), 'interrupted',
  'independent feedback confirms the manual pause');

select is((select end_reason from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000011'),
  'manual_pause', 'manual pause reason is preserved on the interrupted operation');
select ok((select remaining_duration_seconds > 0
  from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000011'),
  'manual pause preserves the unelapsed part of the requested duration');
select ok((select ended_at is not null
  from public.field_irrigation_segments
  where operation_id = (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000011')
    and ended_at is not null),
  'confirmed pause closes the active field segment');

select is((public.attempt_automatic_operation_recovery(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000011'),
  'e7000000-0000-0000-0000-000000000013'
)->>'reason_code'), 'interruption_was_not_power_loss',
  'a manual pause is never automatically restarted');

-- A second operation is switched to another field, then interrupted by a
-- trusted mains-power loss. Recovery must reuse the original field-switch ack.
reset role;
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);

select ok(public.start_manual_irrigation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000001',
  600, true,
  'd7000000-0000-0000-0000-000000000001',
  'Power recovery field-switch test',
  'e7000000-0000-0000-0000-000000000014'
) is not null, 'Operator can start the second manual operation');

reset role;

select public.claim_due_device_commands('97000000-0000-0000-0000-000000000001', 10);
select public.acknowledge_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000014')
     and command_type = 'pump_start')
);
select public.complete_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000014')
     and command_type = 'pump_start'),
  true, '{"accepted":true}'::jsonb, null
);
reset role;
update public.station_operations
set status = 'running',
    started_at = pg_catalog.now() - interval '30 seconds',
    start_received_at = pg_catalog.now() - interval '30 seconds'
where idempotency_key = 'e7000000-0000-0000-0000-000000000014';

insert into public.field_irrigation_segments (
  farm_id, station_id, operation_id, field_id,
  routing_acknowledgement_id, start_source, started_by_user_id,
  started_at, start_received_at
)
select o.farm_id, o.station_id, o.id, ra.target_field_id,
  ra.id, 'manual', ra.acknowledged_by,
  pg_catalog.now() - interval '20 seconds',
  pg_catalog.now() - interval '20 seconds'
from public.station_operations o
join public.routing_acknowledgements ra
  on ra.farm_id = o.farm_id and ra.operation_id = o.id
 and ra.acknowledgement_type = 'manual_start'
where o.idempotency_key = 'e7000000-0000-0000-0000-000000000014';

update public.actuator_state
set reported_state = 'on',
    evidence_type = 'independent_feedback',
    reported_at = pg_catalog.now() - interval '20 seconds'
where actuator_id = 'a7000000-0000-0000-0000-000000000001';

reset role;
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);

select public.set_station_field_junction_status(
  'd7000000-0000-0000-0000-000000000001',
  'off', false, 'Prepare the field switch test'
);
select public.set_station_field_junction_status(
  'd7000000-0000-0000-0000-000000000002',
  'on', false, 'Prepare the field switch test'
);

select ok(public.switch_operation_field(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'e7000000-0000-0000-0000-000000000014'),
  '67000000-0000-0000-0000-000000000002',
  'd7000000-0000-0000-0000-000000000002',
  'd7000000-0000-0000-0000-000000000001',
  'Switch to South Field before power loss',
  'e7000000-0000-0000-0000-000000000015'
) is not null, 'Operator can acknowledge the field switch before power loss');

reset role;

select public.ingest_sensor_reading(
  '97000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'c7000000-0000-0000-0000-000000000002',
  pg_catalog.now(), 0, 'valid', '{}'::jsonb
);

select is((select status from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000014'),
  'state_uncertain', 'trusted mains-power loss marks the operation uncertain, not physically stopped');
select is((select stop_reason_code from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000014'),
  'power_loss', 'power-loss safety stop records its system reason');
select is((select mains_status from public.station_power_state
  where station_id = '77000000-0000-0000-0000-000000000001'),
  'unavailable', 'trusted mains reading updates the station power projection');

select * from public.claim_due_device_commands(
  '97000000-0000-0000-0000-000000000001', 10
) where operation_id = (select id from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000014')
  and command_type = 'pump_stop';
select is(public.acknowledge_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000014')
     and command_type = 'pump_stop')
), 'acknowledged', 'controller acknowledges the power-loss safety stop command');
select is(public.complete_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000014')
     and command_type = 'pump_stop'),
  true, '{"accepted":true}'::jsonb, null
), 'succeeded', 'controller reports the stop command completed without substituting for feedback');

select is((public.record_actuator_evidence(
  '97000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  'f7000000-0000-0000-0000-000000000015',
  'off', 'independent_feedback', pg_catalog.clock_timestamp(),
  null, '{}'::jsonb
)->>'decision'), 'interrupted',
  'independent feedback confirms the power-loss interruption');

select is((select end_reason from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000014'),
  'power_loss', 'confirmed power loss is distinguished from a manual pause');
select ok((select remaining_duration_seconds > 0
  from public.station_operations
  where idempotency_key = 'e7000000-0000-0000-0000-000000000014'),
  'power-loss interruption preserves remaining duration');

-- Rebuild a server-received stable-power window. Older unavailable/suspect
-- readings are outside the evidence window; all current readings are valid.
update public.sensor_readings
set received_at = pg_catalog.clock_timestamp() - interval '10 minutes'
where sensor_id = 'b7000000-0000-0000-0000-000000000001'
  and source_reading_id in (
    'c7000000-0000-0000-0000-000000000001',
    'c7000000-0000-0000-0000-000000000002',
    'c7000000-0000-0000-0000-000000000007',
    'c7000000-0000-0000-0000-000000000008',
    'c7000000-0000-0000-0000-000000000009'
  );

select public.ingest_sensor_reading(
  '97000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'c7000000-0000-0000-0000-000000000004',
  pg_catalog.now(), 1, 'valid', '{}'::jsonb
);
select public.ingest_sensor_reading(
  '97000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'c7000000-0000-0000-0000-000000000005',
  pg_catalog.now(), 1, 'valid', '{}'::jsonb
);
select public.ingest_sensor_reading(
  '97000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'c7000000-0000-0000-0000-000000000006',
  pg_catalog.now(), 1, 'valid', '{}'::jsonb
);

update public.sensor_readings
set received_at = pg_catalog.clock_timestamp() - interval '60 seconds'
where sensor_id = 'b7000000-0000-0000-0000-000000000001'
  and source_reading_id = 'c7000000-0000-0000-0000-000000000004';
update public.sensor_readings
set received_at = pg_catalog.clock_timestamp() - interval '30 seconds'
where sensor_id = 'b7000000-0000-0000-0000-000000000001'
  and source_reading_id = 'c7000000-0000-0000-0000-000000000005';

update public.station_power_state
set received_at = (select r.received_at from public.sensor_readings r
  where r.sensor_id = 'b7000000-0000-0000-0000-000000000001'
    and r.source_reading_id = 'c7000000-0000-0000-0000-000000000006')
where station_id = '77000000-0000-0000-0000-000000000001';

select ok(public.station_power_is_stable(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  pg_catalog.clock_timestamp()
), 'valid server-received readings with bounded gaps establish stable mains power');

select is((public.attempt_automatic_operation_recovery(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000014'),
  'e7000000-0000-0000-0000-000000000016'
)->>'decision'), 'started',
  'eligible power-loss session queues an automatic recovery continuation');

select is((select source from public.station_operations
  where resumed_from_operation_id = (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000014')),
  'automatic_power_recovery', 'recovery creates a linked automatic continuation');
select is((select status from public.station_operations
  where resumed_from_operation_id = (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000014')),
  'starting', 'recovery remains starting until independent feedback returns');
select is((select count(*)::integer from public.field_irrigation_segments
  where operation_id = (select id from public.station_operations
    where resumed_from_operation_id = (select id from public.station_operations
      where idempotency_key = 'e7000000-0000-0000-0000-000000000014'))),
  0, 'recovery does not create an actual field segment before start evidence');

-- Confirm the recovery start. Its segment must reuse the parent field-switch
-- acknowledgement rather than fabricating a new human acknowledgement.
select public.claim_due_device_commands('97000000-0000-0000-0000-000000000001', 10);
select public.acknowledge_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select c.id from public.device_commands c
   where c.operation_id = (select o.id from public.station_operations o
     where o.resumed_from_operation_id = (select id from public.station_operations
       where idempotency_key = 'e7000000-0000-0000-0000-000000000014'))
     and c.command_type = 'pump_start')
);
select public.complete_device_command(
  '97000000-0000-0000-0000-000000000001',
  (select c.id from public.device_commands c
   where c.operation_id = (select o.id from public.station_operations o
     where o.resumed_from_operation_id = (select id from public.station_operations
       where idempotency_key = 'e7000000-0000-0000-0000-000000000014'))
     and c.command_type = 'pump_start'),
  true, '{"accepted":true}'::jsonb, null
);
select is((public.record_actuator_evidence(
  '97000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  'f7000000-0000-0000-0000-000000000016',
  'on', 'independent_feedback', pg_catalog.clock_timestamp(),
  (select c.id from public.device_commands c
   where c.operation_id = (select o.id from public.station_operations o
     where o.resumed_from_operation_id = (select id from public.station_operations
       where idempotency_key = 'e7000000-0000-0000-0000-000000000014'))
     and c.command_type = 'pump_start'),
  '{}'::jsonb
)->>'decision'), 'running',
  'independent feedback confirms automatic recovery start');

select is((select start_source from public.field_irrigation_segments
  where operation_id = (select id from public.station_operations
    where resumed_from_operation_id = (select id from public.station_operations
      where idempotency_key = 'e7000000-0000-0000-0000-000000000014'))),
  'automatic_power_recovery', 'recovery segment records its automatic source');
select is((select routing_acknowledgement_id from public.field_irrigation_segments
  where operation_id = (select id from public.station_operations
    where resumed_from_operation_id = (select id from public.station_operations
      where idempotency_key = 'e7000000-0000-0000-0000-000000000014'))),
  (select routing_acknowledgement_id from public.field_irrigation_segments
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'e7000000-0000-0000-0000-000000000014')
   order by started_at desc limit 1),
  'automatic recovery reuses the parent field-switch acknowledgement');

-- A session whose own auto-restart choice is false is skipped, regardless of
-- the station-level power and controller readiness.
reset role;
insert into public.station_operations (
  farm_id, station_id, source, status, requested_by_user_id,
  controller_device_id, auto_restart_after_power_loss,
  requested_duration_seconds, remaining_duration_seconds,
  stop_deadline_at, started_at, start_received_at,
  ended_at, end_received_at, end_reason, stop_intent,
  stop_requested_at, stop_requested_by, stop_reason_code, idempotency_key
) values (
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  'manual', 'interrupted', '17000000-0000-0000-0000-000000000002',
  '97000000-0000-0000-0000-000000000001', false,
  600, 300, pg_catalog.now() - interval '5 minutes',
  pg_catalog.now() - interval '10 minutes', pg_catalog.now() - interval '10 minutes',
  pg_catalog.now() - interval '5 minutes', pg_catalog.now() - interval '5 minutes',
  'power_loss', 'safety_stop',
  pg_catalog.now() - interval '5 minutes', null, 'power_loss',
  'e7000000-0000-0000-0000-000000000017'
);

reset role;
select is((public.attempt_automatic_operation_recovery(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
    where idempotency_key = 'e7000000-0000-0000-0000-000000000017'),
  'e7000000-0000-0000-0000-000000000018'
)->>'reason_code'), 'auto_restart_not_enabled',
  'automatic recovery respects the per-operation opt-out');

select * from finish();
rollback;
