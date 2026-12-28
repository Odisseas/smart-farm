begin;

select no_plan();

select has_table('public', 'station_operation_action_requests',
  'operation action idempotency records exist');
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
  'public.start_manual_irrigation(uuid,uuid,uuid,integer,boolean,uuid[],text,uuid)',
  'EXECUTE'), 'authenticated members can request a manual start with the full valve set');
select ok(not has_function_privilege('authenticated',
  'public.start_manual_irrigation(uuid,uuid,uuid,integer,boolean,uuid,text,uuid)',
  'EXECUTE'), 'legacy single-valve manual start is disabled');
select ok(has_function_privilege('authenticated',
  'public.resume_station_operation_with_preparation(uuid,uuid,uuid,uuid,uuid[],text,uuid)',
  'EXECUTE'), 'authenticated members can resume with a fresh full valve preparation set');
select ok(not has_function_privilege('authenticated',
  'public.resume_station_operation(uuid,uuid,uuid,uuid,uuid,text,uuid)',
  'EXECUTE'), 'legacy resume without a full preparation set is disabled');
select ok(not has_function_privilege('authenticated',
  'public.switch_operation_field(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid)',
  'EXECUTE'), 'exclusive single-destination field switching is disabled');
select ok(has_function_privilege('authenticated',
  'public.request_station_operation_stop(uuid,uuid,uuid,text,timestamptz,text,uuid)',
  'EXECUTE'), 'authenticated members can request a guarded stop or pause');
select ok(not has_function_privilege('service_role',
  'public.start_manual_irrigation(uuid,uuid,uuid,integer,boolean,uuid[],text,uuid)',
  'EXECUTE'), 'service role cannot impersonate a human manual start');

insert into auth.users (id, email, email_confirmed_at) values
  ('17000000-0000-0000-0000-000000000001', 'operation017-owner@example.test', pg_catalog.now()),
  ('17000000-0000-0000-0000-000000000002', 'operation017-operator@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('37000000-0000-0000-0000-000000000001', 'Operation 017 Farm', 'Europe/Athens', 'GR',
   '17000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('47000000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000001', '17000000-0000-0000-0000-000000000001'),
  ('47000000-0000-0000-0000-000000000002', '37000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000002', '17000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('47000000-0000-0000-0000-000000000001', 'owner', '17000000-0000-0000-0000-000000000001'),
  ('47000000-0000-0000-0000-000000000002', 'operator', '17000000-0000-0000-0000-000000000001');

insert into public.pump_stations (id, farm_id, name) values
  ('77000000-0000-0000-0000-000000000001',
   '37000000-0000-0000-0000-000000000001', 'Station One');

insert into public.fields (id, farm_id, station_id, name) values
  ('67000000-0000-0000-0000-000000000001',
   '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000001', 'North Field'),
  ('67000000-0000-0000-0000-000000000002',
   '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000001', 'South Field');

insert into public.junctions (
  id, farm_id, station_id, name, created_by, updated_by
) values
  ('d7000000-0000-0000-0000-000000000001',
   '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000001',
   'North inlet', '17000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000001'),
  ('d7000000-0000-0000-0000-000000000002',
   '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000001',
   'Shared branch', '17000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000001');

insert into public.junction_field_links (
  id, farm_id, station_id, junction_id, field_id, attached_by
) values
  ('e7000000-0000-0000-0000-000000000001',
   '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000001',
   'd7000000-0000-0000-0000-000000000001',
   '67000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000001'),
  ('e7000000-0000-0000-0000-000000000002',
   '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000001',
   'd7000000-0000-0000-0000-000000000002',
   '67000000-0000-0000-0000-000000000001',
   '17000000-0000-0000-0000-000000000001'),
  ('e7000000-0000-0000-0000-000000000003',
   '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000001',
   'd7000000-0000-0000-0000-000000000002',
   '67000000-0000-0000-0000-000000000002',
   '17000000-0000-0000-0000-000000000001');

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
  'off', 'off', 'independent_feedback', pg_catalog.now()
);

insert into public.station_safety_settings (
  farm_id, station_id, maximum_runtime_seconds, cooldown_seconds,
  power_stable_seconds, telemetry_max_age_seconds, created_by, updated_by
) values (
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  3600, 0, 1, 60,
  '17000000-0000-0000-0000-000000000001',
  '17000000-0000-0000-0000-000000000001'
);

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);

select throws_ok(
  $$select public.start_manual_irrigation(
    '37000000-0000-0000-0000-000000000001',
    '77000000-0000-0000-0000-000000000001',
    '67000000-0000-0000-0000-000000000001',
    600, false,
    array['d7000000-0000-0000-0000-000000000001'::uuid],
    'Incomplete valve set',
    'f7000000-0000-0000-0000-000000000001'
  )$$,
  '40001', 'field_preparation_valve_set_changed_refresh_and_confirm',
  'manual start rejects an incomplete valve attachment snapshot'
);

select ok(public.start_manual_irrigation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000001',
  600, false,
  array['d7000000-0000-0000-0000-000000000001'::uuid,'d7000000-0000-0000-0000-000000000002'::uuid],
  'Manual irrigation test',
  'f7000000-0000-0000-0000-000000000002'
) is not null, 'Operator can request a safe manual start with the complete valve set');

select is((select status from public.station_operations
  where idempotency_key = 'f7000000-0000-0000-0000-000000000002'),
  'starting', 'manual start creates a starting operation, not a confirmed run');

select is((select count(*)::integer from public.field_preparation_acknowledgements
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'f7000000-0000-0000-0000-000000000002'
  ) and acknowledgement_type = 'manual_start'),
  1, 'manual start creates an immutable preparation acknowledgement in the same transaction');

select is((select pg_catalog.cardinality(junction_ids)
  from public.field_preparation_acknowledgements
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'f7000000-0000-0000-0000-000000000002'
  )), 2, 'manual preparation records every attached valve');

select is((select count(*)::integer from public.field_irrigation_segments
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'f7000000-0000-0000-0000-000000000002'
  )),
  0, 'manual start does not create a field segment before independent pump evidence');

select is(public.start_manual_irrigation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  '67000000-0000-0000-0000-000000000001',
  600, false,
  array['d7000000-0000-0000-0000-000000000001'::uuid,'d7000000-0000-0000-0000-000000000002'::uuid],
  'Manual irrigation test',
  'f7000000-0000-0000-0000-000000000002'
), (select id from public.station_operations
  where idempotency_key = 'f7000000-0000-0000-0000-000000000002'),
  'retrying a start with the same key returns the original operation');

select throws_ok(
  $$select public.start_manual_irrigation(
    '37000000-0000-0000-0000-000000000001',
    '77000000-0000-0000-0000-000000000001',
    '67000000-0000-0000-0000-000000000002',
    600, false,
    array['d7000000-0000-0000-0000-000000000001'::uuid,'d7000000-0000-0000-0000-000000000002'::uuid],
    'Manual irrigation test',
    'f7000000-0000-0000-0000-000000000002'
  )$$,
  '23505', 'idempotency_key_reused_for_different_operation_action',
  'manual start rejects reuse of an idempotency key for another field'
);

select throws_ok(
  $$select public.start_manual_irrigation(
    '37000000-0000-0000-0000-000000000001',
    '77000000-0000-0000-0000-000000000001',
    '67000000-0000-0000-0000-000000000001',
    600, true,
    array['d7000000-0000-0000-0000-000000000001'::uuid,'d7000000-0000-0000-0000-000000000002'::uuid],
    'Automatic recovery must remain disabled',
    'f7000000-0000-0000-0000-000000000003'
  )$$,
  '23514', 'automatic_recovery_requires_fresh_operator_preparation',
  'manual start cannot opt into automatic power-loss recovery'
);

reset role;

update public.station_operations
set status = 'interrupted',
    started_at = pg_catalog.now() - interval '2 minutes',
    start_received_at = pg_catalog.now() - interval '2 minutes',
    ended_at = pg_catalog.now() - interval '1 minute',
    end_received_at = pg_catalog.now() - interval '1 minute',
    end_reason = 'power_loss',
    remaining_duration_seconds = 300,
    stop_intent = 'safety_stop',
    stop_requested_at = pg_catalog.now() - interval '1 minute',
    stop_requested_by = null,
    stop_reason_code = 'power_loss'
where idempotency_key = 'f7000000-0000-0000-0000-000000000002';

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);

select ok(public.resume_station_operation_with_preparation(
  '37000000-0000-0000-0000-000000000001',
  '77000000-0000-0000-0000-000000000001',
  (select id from public.station_operations
   where idempotency_key = 'f7000000-0000-0000-0000-000000000002'),
  '67000000-0000-0000-0000-000000000001',
  array['d7000000-0000-0000-0000-000000000001'::uuid,'d7000000-0000-0000-0000-000000000002'::uuid],
  'Resume after interruption with fresh valve preparation',
  'f7000000-0000-0000-0000-000000000004'
) is not null, 'Operator can resume an interrupted operation only with a fresh valve preparation');

select is((select source from public.station_operations
  where idempotency_key = 'f7000000-0000-0000-0000-000000000004'),
  'manual_resume', 'resume creates a linked manual-resume operation');

select is((select acknowledgement_type from public.field_preparation_acknowledgements
  where operation_id = (
    select id from public.station_operations
    where idempotency_key = 'f7000000-0000-0000-0000-000000000004'
  )), 'resume', 'resume records a distinct fresh preparation acknowledgement');

select throws_ok(
  $$select public.resume_station_operation_with_preparation(
    '37000000-0000-0000-0000-000000000001',
    '77000000-0000-0000-0000-000000000001',
    (select id from public.station_operations
     where idempotency_key = 'f7000000-0000-0000-0000-000000000002'),
    '67000000-0000-0000-0000-000000000002',
    array['d7000000-0000-0000-0000-000000000001'::uuid,'d7000000-0000-0000-0000-000000000002'::uuid],
    'Resume after interruption with fresh valve preparation',
    'f7000000-0000-0000-0000-000000000004'
  )$$,
  '23505', 'idempotency_key_reused_for_different_operation_action',
  'resume rejects reuse of an idempotency key for another target field'
);

select is((select auto_restart_after_power_loss from public.station_operations
  where idempotency_key = 'f7000000-0000-0000-0000-000000000004'),
  false, 'manual resume does not inherit automatic recovery');

select lives_ok(
  $$select public.request_station_operation_stop(
    '37000000-0000-0000-0000-000000000001',
    '77000000-0000-0000-0000-000000000001',
    (select id from public.station_operations
     where idempotency_key = 'f7000000-0000-0000-0000-000000000004'),
    'stop', null, 'Stop resumed operation', 'f7000000-0000-0000-0000-000000000005'
  )$$,
  'Operator can request a guarded stop for a resumed operation'
);

select is((select stop_intent from public.station_operations
  where idempotency_key = 'f7000000-0000-0000-0000-000000000004'),
  'manual_stop', 'stop request is recorded as intent, not physical completion');

reset role;

select * from finish();
rollback;
