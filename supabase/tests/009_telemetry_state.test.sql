begin;

select plan(54);

select has_table('public', 'sensor_readings', 'sensor readings table exists');
select has_table('public', 'device_state', 'device state projection exists');
select has_table('public', 'actuator_state', 'actuator state projection exists');
select has_index('public', 'sensor_readings', 'sensor_readings_sensor_time_idx',
  'sensor history is indexed by farm, sensor and event time');
select has_index('public', 'sensor_readings', 'sensor_readings_source_id_unique',
  'device reading identifiers are unique per sensor');
select has_index('public', 'device_state', 'device_state_farm_received_idx',
  'device connectivity state is indexed by server receipt time');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.sensor_readings'::pg_catalog.regclass), 'sensor readings has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.device_state'::pg_catalog.regclass), 'device state has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.actuator_state'::pg_catalog.regclass), 'actuator state has RLS enabled');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'sensor_readings'
    and policyname = 'sensor_readings_select_farm_members'
), 'sensor history reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'device_state'
    and policyname = 'device_state_select_farm_members'
), 'device state reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'actuator_state'
    and policyname = 'actuator_state_select_farm_members'
), 'actuator state reads use canonical farm.read permission');

select ok(has_column_privilege('authenticated', 'public.sensor_readings', 'value', 'SELECT'),
  'authenticated members can read sensor measurements');
select ok(has_column_privilege('authenticated', 'public.device_state', 'reported_health', 'SELECT'),
  'authenticated members can read device health');
select ok(has_column_privilege('authenticated', 'public.actuator_state', 'reported_state', 'SELECT'),
  'authenticated members can read actuator feedback');

select ok(not has_table_privilege('authenticated', 'public.sensor_readings', 'INSERT'),
  'authenticated users cannot insert sensor readings');
select ok(not has_table_privilege('authenticated', 'public.sensor_readings', 'UPDATE'),
  'authenticated users cannot update sensor readings');
select ok(not has_table_privilege('authenticated', 'public.sensor_readings', 'DELETE'),
  'authenticated users cannot delete sensor readings');
select ok(not has_table_privilege('authenticated', 'public.device_state', 'INSERT'),
  'authenticated users cannot insert device state');
select ok(not has_table_privilege('authenticated', 'public.device_state', 'UPDATE'),
  'authenticated users cannot update device state');
select ok(not has_table_privilege('authenticated', 'public.device_state', 'DELETE'),
  'authenticated users cannot delete device state');
select ok(not has_table_privilege('authenticated', 'public.actuator_state', 'INSERT'),
  'authenticated users cannot insert actuator state');
select ok(not has_table_privilege('authenticated', 'public.actuator_state', 'UPDATE'),
  'authenticated users cannot update actuator state');
select ok(not has_table_privilege('authenticated', 'public.actuator_state', 'DELETE'),
  'authenticated users cannot delete actuator state');

select ok(has_table_privilege('service_role', 'public.sensor_readings', 'INSERT'),
  'trusted service can append sensor readings');
select ok(not has_table_privilege('service_role', 'public.sensor_readings', 'UPDATE'),
  'trusted service cannot rewrite sensor history');
select ok(not has_table_privilege('service_role', 'public.sensor_readings', 'DELETE'),
  'trusted service cannot delete sensor history');
select ok(has_table_privilege('service_role', 'public.device_state', 'UPDATE'),
  'trusted service can maintain device state projection');
select ok(has_table_privilege('service_role', 'public.actuator_state', 'UPDATE'),
  'trusted service can maintain actuator state projection');
select ok(has_table_privilege('service_role', 'public.sensor_readings', 'SELECT'),
  'trusted service can inspect ingested readings');
select ok(not has_table_privilege('service_role', 'public.device_state', 'DELETE'),
  'trusted service cannot delete device state history');
select ok(not has_table_privilege('service_role', 'public.actuator_state', 'DELETE'),
  'trusted service cannot delete actuator state history');

select ok(not has_table_privilege('anon', 'public.sensor_readings', 'SELECT'),
  'anonymous users cannot read sensor history');
select ok(not has_table_privilege('anon', 'public.device_state', 'SELECT'),
  'anonymous users cannot read device state');
select ok(not has_table_privilege('anon', 'public.actuator_state', 'SELECT'),
  'anonymous users cannot read actuator state');

insert into auth.users (id, email, email_confirmed_at) values
  ('12000000-0000-0000-0000-000000000001', 'owner-telemetry@example.test', pg_catalog.now()),
  ('12000000-0000-0000-0000-000000000002', 'operator-telemetry@example.test', pg_catalog.now()),
  ('12000000-0000-0000-0000-000000000003', 'viewer-telemetry@example.test', pg_catalog.now()),
  ('22000000-0000-0000-0000-000000000001', 'other-telemetry@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('32000000-0000-0000-0000-000000000001', 'Telemetry Farm Alpha', 'Europe/Athens', 'GR',
   '12000000-0000-0000-0000-000000000001'),
  ('32000000-0000-0000-0000-000000000002', 'Telemetry Farm Beta', 'Europe/Athens', 'GR',
   '22000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('42000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001',
   '12000000-0000-0000-0000-000000000001', '12000000-0000-0000-0000-000000000001'),
  ('42000000-0000-0000-0000-000000000002', '32000000-0000-0000-0000-000000000001',
   '12000000-0000-0000-0000-000000000002', '12000000-0000-0000-0000-000000000001'),
  ('42000000-0000-0000-0000-000000000003', '32000000-0000-0000-0000-000000000001',
   '12000000-0000-0000-0000-000000000003', '12000000-0000-0000-0000-000000000001'),
  ('42000000-0000-0000-0000-000000000004', '32000000-0000-0000-0000-000000000002',
   '22000000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('42000000-0000-0000-0000-000000000001', 'owner', '12000000-0000-0000-0000-000000000001'),
  ('42000000-0000-0000-0000-000000000002', 'operator', '12000000-0000-0000-0000-000000000001'),
  ('42000000-0000-0000-0000-000000000003', 'viewer', '12000000-0000-0000-0000-000000000001'),
  ('42000000-0000-0000-0000-000000000004', 'owner', '22000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name) values
  ('52000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001', 'Telemetry Field Alpha'),
  ('52000000-0000-0000-0000-000000000002', '32000000-0000-0000-0000-000000000002', 'Telemetry Field Beta');

insert into public.pump_stations (id, farm_id, name) values
  ('62000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001', 'Telemetry Station Alpha'),
  ('62000000-0000-0000-0000-000000000002', '32000000-0000-0000-0000-000000000002', 'Telemetry Station Beta');

insert into public.devices (id, farm_id, station_id, device_role, device_type, name) values
  ('72000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001',
   '62000000-0000-0000-0000-000000000001', 'station_controller', 'raspberry_pi', 'Telemetry Pi Alpha'),
  ('72000000-0000-0000-0000-000000000002', '32000000-0000-0000-0000-000000000002',
   '62000000-0000-0000-0000-000000000002', 'station_controller', 'raspberry_pi', 'Telemetry Pi Beta');

insert into public.sensors (id, farm_id, device_id, code, measurement_type, unit) values
  ('82000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001',
   '72000000-0000-0000-0000-000000000001', 'soil', 'soil_moisture', 'percent'),
  ('82000000-0000-0000-0000-000000000002', '32000000-0000-0000-0000-000000000002',
   '72000000-0000-0000-0000-000000000002', 'soil', 'soil_moisture', 'percent');

insert into public.actuators (id, farm_id, device_id, station_id, actuator_type, code, name) values
  ('92000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001',
   '72000000-0000-0000-0000-000000000001', '62000000-0000-0000-0000-000000000001',
   'pump_relay', 'relay', 'Pump Relay'),
  ('92000000-0000-0000-0000-000000000002', '32000000-0000-0000-0000-000000000002',
   '72000000-0000-0000-0000-000000000002', '62000000-0000-0000-0000-000000000002',
   'pump_relay', 'relay', 'Pump Relay');

insert into public.sensor_readings
  (farm_id, sensor_id, source_reading_id, recorded_at, received_at, value, quality, metadata)
values
  ('32000000-0000-0000-0000-000000000001', '82000000-0000-0000-0000-000000000001',
   'a2000000-0000-0000-0000-000000000001', '2026-12-01 10:00+00',
   '2000-01-01 00:00+00', 42.5, 'valid', '{"source":"fixture"}'),
  ('32000000-0000-0000-0000-000000000002', '82000000-0000-0000-0000-000000000002',
   'a2000000-0000-0000-0000-000000000002', '2026-12-01 10:00+00',
   '2000-01-01 00:00+00', 38.1, 'suspect', null);

select ok((select received_at > pg_catalog.now() - interval '1 minute'
  from public.sensor_readings
  where source_reading_id = 'a2000000-0000-0000-0000-000000000001'),
  'sensor reading receipt time is assigned by the server');

select throws_ok(
  $test$insert into public.sensor_readings
    (farm_id, sensor_id, source_reading_id, recorded_at, value)
    values ('32000000-0000-0000-0000-000000000001',
      '82000000-0000-0000-0000-000000000001',
      'a2000000-0000-0000-0000-000000000001',
      '2026-12-01 10:01+00', 43)$test$,
  '23505', null,
  'retrying the same source reading is idempotently rejected as a duplicate'
);

select throws_ok(
  $test$insert into public.sensor_readings
    (farm_id, sensor_id, source_reading_id, recorded_at, value)
    values ('32000000-0000-0000-0000-000000000001',
      '82000000-0000-0000-0000-000000000001',
      'a2000000-0000-0000-0000-000000000003',
      '2026-12-01 10:02+00', 'NaN'::double precision)$test$,
  '23514', null,
  'non-finite sensor measurements are rejected'
);

select throws_ok(
  $test$insert into public.sensor_readings
    (farm_id, sensor_id, source_reading_id, recorded_at, value, quality)
    values ('32000000-0000-0000-0000-000000000001',
      '82000000-0000-0000-0000-000000000001',
      'a2000000-0000-0000-0000-000000000004',
      '2026-12-01 10:03+00', 44, 'invalid')$test$,
  '23514', null,
  'only valid or suspect quality classifications are stored'
);

select throws_ok(
  $test$insert into public.sensor_readings
    (farm_id, sensor_id, source_reading_id, recorded_at, value, metadata)
    values ('32000000-0000-0000-0000-000000000001',
      '82000000-0000-0000-0000-000000000001',
      'a2000000-0000-0000-0000-000000000005',
      '2026-12-01 10:04+00', 45, '[]'::jsonb)$test$,
  '23514', null,
  'sensor metadata must be a bounded JSON object'
);
 
select throws_ok(
  $test$insert into public.sensor_readings
    (farm_id, sensor_id, source_reading_id, recorded_at, value, metadata)
    values ('32000000-0000-0000-0000-000000000001',
      '82000000-0000-0000-0000-000000000001',
      'a2000000-0000-0000-0000-000000000007',
      '2026-12-01 10:06+00', 46,
      pg_catalog.jsonb_build_object('payload', pg_catalog.repeat('x', 3000)))$test$,
  '23514', null,
  'sensor metadata size is bounded'
);

select throws_ok(
  $test$insert into public.sensor_readings
    (farm_id, sensor_id, source_reading_id, recorded_at, value)
    values ('32000000-0000-0000-0000-000000000001',
      '82000000-0000-0000-0000-000000000002',
      'a2000000-0000-0000-0000-000000000006',
      '2026-12-01 10:05+00', 45)$test$,
  '23503', null,
  'sensor readings cannot reference another farm sensor'
);

insert into public.device_state
  (device_id, farm_id, reported_health, reported_at, last_received_at)
values
  ('72000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001',
   'healthy', '2000-01-01 00:00+00', '2000-01-01 00:00+00');

select ok((select last_received_at > pg_catalog.now() - interval '1 minute'
  from public.device_state
  where device_id = '72000000-0000-0000-0000-000000000001'),
  'device state receipt time is assigned by the server');
 
update public.device_state
set reported_health = 'degraded',
    last_received_at = '2000-01-01 00:00+00'
where device_id = '72000000-0000-0000-0000-000000000001';

select ok((select last_received_at > pg_catalog.now() - interval '1 minute'
  from public.device_state
  where device_id = '72000000-0000-0000-0000-000000000001'),
  'device state updates refresh server receipt time');

select throws_ok(
  $test$insert into public.device_state (device_id, farm_id, reported_health)
    values ('72000000-0000-0000-0000-000000000001',
      '32000000-0000-0000-0000-000000000001', 'online')$test$,
  '23514', null,
  'device health is restricted to the documented values'
);

insert into public.actuator_state (actuator_id, farm_id)
values ('92000000-0000-0000-0000-000000000001',
        '32000000-0000-0000-0000-000000000001');

select is((select received_at from public.actuator_state
  where actuator_id = '92000000-0000-0000-0000-000000000001'),
  null::timestamptz,
  'unknown initial actuator state has no false feedback timestamp');

update public.actuator_state
set desired_state = 'on',
    reported_state = 'on',
    evidence_type = 'controller_output',
    reported_at = '2000-01-01 00:00+00'
where actuator_id = '92000000-0000-0000-0000-000000000001';

select ok((select received_at > pg_catalog.now() - interval '1 minute'
  from public.actuator_state
  where actuator_id = '92000000-0000-0000-0000-000000000001'),
  'actuator feedback receipt time is assigned by the server');
 
create temporary table actuator_receipt_before as
select received_at
from public.actuator_state
where actuator_id = '92000000-0000-0000-0000-000000000001';

update public.actuator_state
set desired_state = 'off'
where actuator_id = '92000000-0000-0000-0000-000000000001';

select is(
  (select received_at from public.actuator_state
   where actuator_id = '92000000-0000-0000-0000-000000000001'),
  (select received_at from actuator_receipt_before),
  'changing desired state does not fabricate new controller feedback'
);

select throws_ok(
  $test$insert into public.actuator_state
    (actuator_id, farm_id, reported_state, evidence_type)
    values ('92000000-0000-0000-0000-000000000002',
      '32000000-0000-0000-0000-000000000002', 'on', 'none')$test$,
  '23514', null,
  'reported actuator state cannot claim evidence type none'
);

-- Farm members can read telemetry for their own farm only.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '12000000-0000-0000-0000-000000000002', true);
select is((select count(*)::integer from public.sensor_readings), 1,
  'Operator sees telemetry from the active farm only');
select is((select count(*)::integer from public.device_state), 1,
  'Operator sees device state from the active farm only');
select is((select count(*)::integer from public.actuator_state), 1,
  'Operator sees actuator state from the active farm only');

select pg_catalog.set_config('request.jwt.claim.sub',
  '12000000-0000-0000-0000-000000000003', true);
select is((select count(*)::integer from public.sensor_readings), 1,
  'Viewer can read sensor history');

select pg_catalog.set_config('request.jwt.claim.sub',
  '22000000-0000-0000-0000-000000000001', true);
select is((select count(*)::integer from public.sensor_readings), 1,
  'another farm member sees only that farm telemetry');

select * from finish();
rollback;
