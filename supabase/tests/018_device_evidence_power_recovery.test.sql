begin;
select no_plan();

select has_table('public', 'actuator_evidence_events',
  'trusted actuator evidence is retained as immutable history');
select has_table('public', 'station_operation_recovery_attempts',
  'automatic recovery decisions are retained as immutable history');
select ok(has_function_privilege('service_role',
  'public.record_actuator_evidence(uuid,uuid,uuid,text,text,timestamptz,uuid,jsonb)',
  'EXECUTE'), 'only the trusted service role can ingest actuator evidence');
select ok(has_function_privilege('service_role',
  'public.attempt_automatic_operation_recovery(uuid,uuid,uuid,uuid)',
  'EXECUTE'), 'only the trusted service role can record held recovery decisions');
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
  'public.attempt_automatic_operation_recovery(uuid,uuid,uuid,uuid)',
  'EXECUTE'), 'farm clients cannot invoke automatic recovery');

insert into auth.users (id, email, email_confirmed_at) values
  ('18000000-0000-0000-0000-000000000001', 'evidence018-owner@example.test', pg_catalog.now()),
  ('18000000-0000-0000-0000-000000000002', 'evidence018-operator@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('38000000-0000-0000-0000-000000000001', 'Evidence 018 Farm', 'Europe/Athens', 'GR',
   '18000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('48000000-0000-0000-0000-000000000001',
   '38000000-0000-0000-0000-000000000001',
   '18000000-0000-0000-0000-000000000001',
   '18000000-0000-0000-0000-000000000001'),
  ('48000000-0000-0000-0000-000000000002',
   '38000000-0000-0000-0000-000000000001',
   '18000000-0000-0000-0000-000000000002',
   '18000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('48000000-0000-0000-0000-000000000001', 'owner', '18000000-0000-0000-0000-000000000001'),
  ('48000000-0000-0000-0000-000000000002', 'operator', '18000000-0000-0000-0000-000000000001');

insert into public.pump_stations (id, farm_id, name) values
  ('78000000-0000-0000-0000-000000000001',
   '38000000-0000-0000-0000-000000000001', 'Evidence Station');

insert into public.fields (id, farm_id, station_id, name) values
  ('68000000-0000-0000-0000-000000000001',
   '38000000-0000-0000-0000-000000000001',
   '78000000-0000-0000-0000-000000000001', 'Evidence Field');

insert into public.junctions (
  id, farm_id, station_id, name, created_by, updated_by
) values
  ('d8000000-0000-0000-0000-000000000001',
   '38000000-0000-0000-0000-000000000001',
   '78000000-0000-0000-0000-000000000001',
   'Valve A', '18000000-0000-0000-0000-000000000001',
   '18000000-0000-0000-0000-000000000001'),
  ('d8000000-0000-0000-0000-000000000002',
   '38000000-0000-0000-0000-000000000001',
   '78000000-0000-0000-0000-000000000001',
   'Valve B', '18000000-0000-0000-0000-000000000001',
   '18000000-0000-0000-0000-000000000001');

insert into public.junction_field_links (
  id, farm_id, station_id, junction_id, field_id, attached_by
) values
  ('e8000000-0000-0000-0000-000000000001',
   '38000000-0000-0000-0000-000000000001',
   '78000000-0000-0000-0000-000000000001',
   'd8000000-0000-0000-0000-000000000001',
   '68000000-0000-0000-0000-000000000001',
   '18000000-0000-0000-0000-000000000001'),
  ('e8000000-0000-0000-0000-000000000002',
   '38000000-0000-0000-0000-000000000001',
   '78000000-0000-0000-0000-000000000001',
   'd8000000-0000-0000-0000-000000000002',
   '68000000-0000-0000-0000-000000000001',
   '18000000-0000-0000-0000-000000000001');

insert into public.devices (
  id, farm_id, station_id, device_role, device_type, name, enabled
) values (
  '98000000-0000-0000-0000-000000000001',
  '38000000-0000-0000-0000-000000000001',
  '78000000-0000-0000-0000-000000000001',
  'station_controller', 'raspberry_pi', 'Evidence Controller', true
);

insert into public.actuators (
  id, farm_id, device_id, station_id, actuator_type, code, name, enabled
) values (
  'a8000000-0000-0000-0000-000000000001',
  '38000000-0000-0000-0000-000000000001',
  '98000000-0000-0000-0000-000000000001',
  '78000000-0000-0000-0000-000000000001',
  'pump_relay', 'pump', 'Pump Relay', true
);

insert into public.sensors (
  id, farm_id, device_id, code, measurement_type, unit, enabled
) values (
  'b8000000-0000-0000-0000-000000000001',
  '38000000-0000-0000-0000-000000000001',
  '98000000-0000-0000-0000-000000000001',
  'mains', 'mains_power_present', 'boolean', true
);

insert into public.sensor_readings (
  farm_id, sensor_id, source_reading_id, recorded_at, value, quality
) values (
  '38000000-0000-0000-0000-000000000001',
  'b8000000-0000-0000-0000-000000000001',
  'c8000000-0000-0000-0000-000000000001',
  pg_catalog.now(), 1, 'valid'
);

update public.station_power_state
set mains_status = 'available',
    device_id = '98000000-0000-0000-0000-000000000001',
    sensor_id = 'b8000000-0000-0000-0000-000000000001',
    source_reading_id = 'c8000000-0000-0000-0000-000000000001',
    reported_at = (select recorded_at from public.sensor_readings
      where sensor_id = 'b8000000-0000-0000-0000-000000000001'
        and source_reading_id = 'c8000000-0000-0000-0000-000000000001'),
    received_at = (select received_at from public.sensor_readings
      where sensor_id = 'b8000000-0000-0000-0000-000000000001'
        and source_reading_id = 'c8000000-0000-0000-0000-000000000001')
where station_id = '78000000-0000-0000-0000-000000000001';

insert into public.device_state (
  device_id, farm_id, reported_health, reported_at
) values (
  '98000000-0000-0000-0000-000000000001',
  '38000000-0000-0000-0000-000000000001',
  'healthy', pg_catalog.now()
);

insert into public.actuator_state (
  actuator_id, farm_id, desired_state, reported_state, evidence_type, reported_at
) values (
  'a8000000-0000-0000-0000-000000000001',
  '38000000-0000-0000-0000-000000000001',
  'off', 'off', 'independent_feedback', pg_catalog.now()
);

insert into public.station_safety_settings (
  farm_id, station_id, maximum_runtime_seconds, cooldown_seconds,
  power_stable_seconds, telemetry_max_age_seconds, created_by, updated_by
) values (
  '38000000-0000-0000-0000-000000000001',
  '78000000-0000-0000-0000-000000000001',
  3600, 0, 0, 60,
  '18000000-0000-0000-0000-000000000001',
  '18000000-0000-0000-0000-000000000001'
);

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '18000000-0000-0000-0000-000000000002', true);

select ok(public.start_manual_irrigation(
  '38000000-0000-0000-0000-000000000001',
  '78000000-0000-0000-0000-000000000001',
  '68000000-0000-0000-0000-000000000001',
  600, false,
  array['d8000000-0000-0000-0000-000000000001'::uuid,'d8000000-0000-0000-0000-000000000002'::uuid],
  'Evidence pipeline start',
  'f8000000-0000-0000-0000-000000000001'
) is not null, 'Operator can request a prepared manual start');

reset role;

select is((select count(*)::integer
  from public.claim_due_device_commands('98000000-0000-0000-0000-000000000001', 10)
  where operation_id = (select id from public.station_operations
    where idempotency_key = 'f8000000-0000-0000-0000-000000000001')),
  1, 'trusted device poll claims the due pump-start command');

select public.acknowledge_device_command(
  '98000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'f8000000-0000-0000-0000-000000000001')
     and command_type = 'pump_start')
);

select public.complete_device_command(
  '98000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'f8000000-0000-0000-0000-000000000001')
     and command_type = 'pump_start'),
  true, '{"accepted":true}'::jsonb, null
);

select is((public.record_actuator_evidence(
  '98000000-0000-0000-0000-000000000001',
  'a8000000-0000-0000-0000-000000000001',
  'f9000000-0000-0000-0000-000000000001',
  'on', 'controller_output', pg_catalog.clock_timestamp(),
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'f8000000-0000-0000-0000-000000000001')
     and command_type = 'pump_start'),
  '{}'::jsonb
)->>'decision'), 'telemetry_only',
  'controller output reports never confirm physical pump start');

select is((select status from public.station_operations
  where idempotency_key = 'f8000000-0000-0000-0000-000000000001'),
  'starting', 'controller output alone leaves the operation starting');

select is((select count(*)::integer from public.field_irrigation_segments
  where operation_id = (select id from public.station_operations
    where idempotency_key = 'f8000000-0000-0000-0000-000000000001')),
  0, 'controller output alone creates no field irrigation segment');

select is((public.record_actuator_evidence(
  '98000000-0000-0000-0000-000000000001',
  'a8000000-0000-0000-0000-000000000001',
  'f9000000-0000-0000-0000-000000000002',
  'on', 'independent_feedback', pg_catalog.clock_timestamp(),
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'f8000000-0000-0000-0000-000000000001')
     and command_type = 'pump_start'),
  '{}'::jsonb
)->>'decision'), 'running',
  'independent feedback confirms pump start');

select is((select preparation_acknowledgement_id is not null
  from public.field_irrigation_segments
  where operation_id = (select id from public.station_operations
    where idempotency_key = 'f8000000-0000-0000-0000-000000000001')),
  true, 'confirmed field segment links to the preparation acknowledgement');

select is((select routing_acknowledgement_id
  from public.field_irrigation_segments
  where operation_id = (select id from public.station_operations
    where idempotency_key = 'f8000000-0000-0000-0000-000000000001')),
  null, 'new field segments do not fabricate a legacy routing acknowledgement');

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '18000000-0000-0000-0000-000000000002', true);
select public.request_station_operation_stop(
  '38000000-0000-0000-0000-000000000001',
  '78000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'f8000000-0000-0000-0000-000000000001'),
  'stop', null, 'Stop evidence pipeline test',
  'f8000000-0000-0000-0000-000000000002'
);

reset role;

select public.claim_due_device_commands('98000000-0000-0000-0000-000000000001', 10);
select public.acknowledge_device_command(
  '98000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'f8000000-0000-0000-0000-000000000001')
     and command_type = 'pump_stop')
);
select public.complete_device_command(
  '98000000-0000-0000-0000-000000000001',
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'f8000000-0000-0000-0000-000000000001')
     and command_type = 'pump_stop'),
  true, '{"accepted":true}'::jsonb, null
);

select is((public.record_actuator_evidence(
  '98000000-0000-0000-0000-000000000001',
  'a8000000-0000-0000-0000-000000000001',
  'f9000000-0000-0000-0000-000000000003',
  'off', 'independent_feedback', pg_catalog.clock_timestamp(),
  (select id from public.device_commands
   where operation_id = (select id from public.station_operations
     where idempotency_key = 'f8000000-0000-0000-0000-000000000001')
     and command_type = 'pump_stop'),
  '{}'::jsonb
)->>'decision'), 'interrupted',
  'independent pump-off feedback confirms the stop');

select ok((select ended_at is not null
  from public.field_irrigation_segments
  where operation_id = (select id from public.station_operations
    where idempotency_key = 'f8000000-0000-0000-0000-000000000001')),
  'confirmed pump-off evidence closes the active field segment');

select is((public.attempt_automatic_operation_recovery(
  '38000000-0000-0000-0000-000000000001',
  '78000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
    where idempotency_key = 'f8000000-0000-0000-0000-000000000001'),
  'f8000000-0000-0000-0000-000000000003'
)->>'decision'), 'held',
  'automatic power-loss recovery is held pending fresh human preparation');

select is((public.attempt_automatic_operation_recovery(
  '38000000-0000-0000-0000-000000000001',
  '78000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
    where idempotency_key = 'f8000000-0000-0000-0000-000000000001'),
  'f8000000-0000-0000-0000-000000000003'
)->>'reason_code'), 'fresh_operator_preparation_required',
  'recovery audit records the requirement for a new human acknowledgement');

select is((select count(*)::integer from public.station_operations
  where resumed_from_operation_id = (
    select id from public.station_operations
    where idempotency_key = 'f8000000-0000-0000-0000-000000000001'
  )), 0, 'held automatic recovery does not create a child operation');

select is((select count(*)::integer from public.station_operation_recovery_attempts
  where parent_operation_id = (
    select id from public.station_operations
    where idempotency_key = 'f8000000-0000-0000-0000-000000000001'
  )), 1, 'the held recovery decision is retained once with idempotency');

select * from finish();
rollback;
