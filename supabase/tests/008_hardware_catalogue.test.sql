begin;

select plan(44);

select has_table('public', 'devices', 'devices table exists');
select has_table('public', 'sensors', 'sensors table exists');
select has_table('public', 'actuators', 'actuators table exists');

select has_index('public', 'devices', 'devices_one_active_controller_per_station_uidx',
  'each station has at most one non-retired primary controller');
select has_index('public', 'devices', 'devices_serial_number_uidx',
  'serial numbers are unique within a farm');
select has_index('public', 'sensors', 'sensors_device_code_uidx',
  'sensor codes are unique within their device');
select has_index('public', 'actuators', 'actuators_device_code_uidx',
  'actuator codes are unique within their device');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.devices'::pg_catalog.regclass), 'devices has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.sensors'::pg_catalog.regclass), 'sensors has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.actuators'::pg_catalog.regclass), 'actuators has RLS enabled');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'devices'
    and policyname = 'devices_select_farm_members'
), 'device reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'sensors'
    and policyname = 'sensors_select_farm_members'
), 'sensor reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'actuators'
    and policyname = 'actuators_select_farm_members'
), 'actuator reads use canonical farm.read permission');

select ok(has_column_privilege('authenticated', 'public.devices', 'name', 'SELECT'),
  'authenticated members can read device inventory');
select ok(has_column_privilege('authenticated', 'public.sensors', 'code', 'SELECT'),
  'authenticated members can read sensor inventory');
select ok(has_column_privilege('authenticated', 'public.actuators', 'name', 'SELECT'),
  'authenticated members can read actuator inventory');

select ok(not has_table_privilege('authenticated', 'public.devices', 'INSERT'),
  'authenticated users cannot directly insert devices');
select ok(not has_table_privilege('authenticated', 'public.devices', 'UPDATE'),
  'authenticated users cannot directly update devices');
select ok(not has_table_privilege('authenticated', 'public.devices', 'DELETE'),
  'authenticated users cannot directly delete devices');
select ok(not has_table_privilege('authenticated', 'public.sensors', 'INSERT'),
  'authenticated users cannot directly insert sensors');
select ok(not has_table_privilege('authenticated', 'public.sensors', 'UPDATE'),
  'authenticated users cannot directly update sensors');
select ok(not has_table_privilege('authenticated', 'public.sensors', 'DELETE'),
  'authenticated users cannot directly delete sensors');
select ok(not has_table_privilege('authenticated', 'public.actuators', 'INSERT'),
  'authenticated users cannot directly insert actuators');
select ok(not has_table_privilege('authenticated', 'public.actuators', 'UPDATE'),
  'authenticated users cannot directly update actuators');
select ok(not has_table_privilege('authenticated', 'public.actuators', 'DELETE'),
  'authenticated users cannot directly delete actuators');

select ok(not has_table_privilege('anon', 'public.devices', 'SELECT'),
  'anonymous users cannot read device inventory');
select ok(not has_table_privilege('anon', 'public.sensors', 'SELECT'),
  'anonymous users cannot read sensor inventory');
select ok(not has_table_privilege('anon', 'public.actuators', 'SELECT'),
  'anonymous users cannot read actuator inventory');

insert into auth.users (id, email, email_confirmed_at) values
  ('11000000-0000-0000-0000-000000000001', 'owner-hardware@example.test', pg_catalog.now()),
  ('11000000-0000-0000-0000-000000000002', 'operator-hardware@example.test', pg_catalog.now()),
  ('11000000-0000-0000-0000-000000000003', 'viewer-hardware@example.test', pg_catalog.now()),
  ('21000000-0000-0000-0000-000000000001', 'other-hardware@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('31000000-0000-0000-0000-000000000001', 'Hardware Farm Alpha', 'Europe/Athens', 'GR',
   '11000000-0000-0000-0000-000000000001'),
  ('31000000-0000-0000-0000-000000000002', 'Hardware Farm Beta', 'Europe/Athens', 'GR',
   '21000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('41000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000001',
   '11000000-0000-0000-0000-000000000001', '11000000-0000-0000-0000-000000000001'),
  ('41000000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000001',
   '11000000-0000-0000-0000-000000000002', '11000000-0000-0000-0000-000000000001'),
  ('41000000-0000-0000-0000-000000000003', '31000000-0000-0000-0000-000000000001',
   '11000000-0000-0000-0000-000000000003', '11000000-0000-0000-0000-000000000001'),
  ('41000000-0000-0000-0000-000000000004', '31000000-0000-0000-0000-000000000002',
   '21000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('41000000-0000-0000-0000-000000000001', 'owner', '11000000-0000-0000-0000-000000000001'),
  ('41000000-0000-0000-0000-000000000002', 'operator', '11000000-0000-0000-0000-000000000001'),
  ('41000000-0000-0000-0000-000000000003', 'viewer', '11000000-0000-0000-0000-000000000001'),
  ('41000000-0000-0000-0000-000000000004', 'owner', '21000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name) values
  ('51000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000001', 'Hardware Field Alpha'),
  ('51000000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000002', 'Hardware Field Beta');

insert into public.pump_stations (id, farm_id, name) values
  ('61000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000001', 'Hardware Station One'),
  ('61000000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000001', 'Hardware Station Two'),
  ('61000000-0000-0000-0000-000000000003', '31000000-0000-0000-0000-000000000002', 'Hardware Station Other Farm');

insert into public.devices
  (id, farm_id, station_id, device_role, device_type, name, serial_number)
values
  ('71000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000001',
   '61000000-0000-0000-0000-000000000001', 'station_controller', 'raspberry_pi', 'Primary Controller', 'PI-ALPHA-1'),
  ('71000000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000001',
   '61000000-0000-0000-0000-000000000001', 'sensor_node', 'esp32', 'Soil Sensor Node', 'ESP-ALPHA-1'),
  ('71000000-0000-0000-0000-000000000003', '31000000-0000-0000-0000-000000000001',
   '61000000-0000-0000-0000-000000000001', 'weather_node', 'weather_module', 'Weather Module', 'WEATHER-1'),
  ('71000000-0000-0000-0000-000000000004', '31000000-0000-0000-0000-000000000001',
   '61000000-0000-0000-0000-000000000002', 'station_controller', 'raspberry_pi', 'Second Controller', 'PI-ALPHA-2'),
  ('71000000-0000-0000-0000-000000000005', '31000000-0000-0000-0000-000000000002',
   '61000000-0000-0000-0000-000000000003', 'station_controller', 'raspberry_pi', 'Other Farm Controller', 'PI-BETA-1');

update public.devices
set parent_device_id = '71000000-0000-0000-0000-000000000001'
where id in ('71000000-0000-0000-0000-000000000002',
             '71000000-0000-0000-0000-000000000003');

select throws_ok(
  $test$insert into public.devices
    (farm_id, station_id, device_role, device_type, name)
    values ('31000000-0000-0000-0000-000000000001',
      '61000000-0000-0000-0000-000000000001',
      'station_controller', 'raspberry_pi', 'Duplicate Controller')$test$,
  '23505', null,
  'a station cannot have two non-retired primary controllers'
);

select throws_ok(
  $test$insert into public.devices
    (farm_id, station_id, parent_device_id, device_role, device_type, name)
    values ('31000000-0000-0000-0000-000000000001',
      '61000000-0000-0000-0000-000000000001',
      '71000000-0000-0000-0000-000000000002',
      'communications_module', 'radio', 'Invalid Parent Child')$test$,
  '23514', null,
  'a subordinate device cannot use another subordinate as its parent'
);

select throws_ok(
  $test$insert into public.devices
    (farm_id, station_id, parent_device_id, device_role, device_type, name)
    values ('31000000-0000-0000-0000-000000000001',
      '61000000-0000-0000-0000-000000000001',
      '71000000-0000-0000-0000-000000000001',
      'station_controller', 'raspberry_pi', 'Controller With Parent')$test$,
  '23514', null,
  'a primary controller cannot itself have a parent'
);

select throws_ok(
  $test$insert into public.devices
    (farm_id, station_id, device_role, device_type, name)
    values ('31000000-0000-0000-0000-000000000001',
      '61000000-0000-0000-0000-000000000001',
      'sensor_node', 'esp32', '   ')$test$,
  '23514', null,
  'device name cannot be blank'
);

select throws_ok(
  $test$insert into public.devices
    (farm_id, station_id, device_role, device_type, name, serial_number)
    values ('31000000-0000-0000-0000-000000000001',
      '61000000-0000-0000-0000-000000000001',
      'sensor_node', 'esp32', 'Duplicate Serial', ' pi-alpha-1 ')$test$,
  '23505', null,
  'serial numbers are unique case-insensitively within a farm'
);

select throws_ok(
  $test$insert into public.devices
    (farm_id, station_id, device_role, device_type, name)
    values ('31000000-0000-0000-0000-000000000001',
      '61000000-0000-0000-0000-000000000001',
      'unknown_role', 'module', 'Invalid Role')$test$,
  '23514', null,
  'device roles are restricted to the documented set'
);

select throws_ok(
  $test$update public.devices
    set retired_at = pg_catalog.now()
    where id = '71000000-0000-0000-0000-000000000001'$test$,
  '23514', null,
  'a primary controller with active subordinate devices cannot be retired'
);

insert into public.sensors
  (id, farm_id, device_id, field_id, code, measurement_type, unit, placement)
values
  ('81000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000001',
   '71000000-0000-0000-0000-000000000002', '51000000-0000-0000-0000-000000000001',
   'soil-01', 'soil_moisture', 'percent', 'North bed'),
  ('81000000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000001',
   '71000000-0000-0000-0000-000000000001', null,
   'mains-01', 'mains_power_present', 'boolean', 'Pump supply');

select throws_ok(
  $test$insert into public.sensors
    (farm_id, device_id, field_id, code, measurement_type, unit)
    values ('31000000-0000-0000-0000-000000000001',
      '71000000-0000-0000-0000-000000000002',
      '51000000-0000-0000-0000-000000000002',
      'cross-farm-field', 'temperature', 'celsius')$test$,
  '23503', null,
  'a sensor cannot reference a field in another farm'
);

select throws_ok(
  $test$insert into public.sensors
    (farm_id, device_id, code, measurement_type, unit)
    values ('31000000-0000-0000-0000-000000000001',
      '71000000-0000-0000-0000-000000000002',
      ' SOIL-01 ', 'soil_moisture', 'percent')$test$,
  '23505', null,
  'sensor codes cannot be duplicated by case or surrounding spaces'
);

insert into public.actuators
  (id, farm_id, device_id, station_id, actuator_type, code, name)
values
  ('91000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000001',
   '71000000-0000-0000-0000-000000000001', '61000000-0000-0000-0000-000000000001',
   'pump_relay', 'main-relay', 'Main Pump Relay');

select throws_ok(
  $test$insert into public.actuators
    (farm_id, device_id, station_id, actuator_type, code, name)
    values ('31000000-0000-0000-0000-000000000001',
      '71000000-0000-0000-0000-000000000001',
      '61000000-0000-0000-0000-000000000002',
      'pump_relay', 'wrong-station', 'Wrong Station Relay')$test$,
  '23503', null,
  'an actuator must use the same station as its owning device'
);

select throws_ok(
  $test$insert into public.actuators
    (farm_id, device_id, station_id, actuator_type, code, name)
    values ('31000000-0000-0000-0000-000000000001',
      '71000000-0000-0000-0000-000000000001',
      '61000000-0000-0000-0000-000000000001',
      'pump_relay', ' MAIN-RELAY ', 'Duplicate Relay')$test$,
  '23505', null,
  'actuator codes cannot be duplicated by case or surrounding spaces'
);

-- Active farm members can read inventory but cannot see another tenant.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '11000000-0000-0000-0000-000000000002', true);
select is((select count(*)::integer from public.devices), 4,
  'Operator sees devices in the active farm only');
select is((select count(*)::integer from public.sensors), 2,
  'Operator sees sensors in the active farm only');
select is((select count(*)::integer from public.actuators), 1,
  'Operator sees actuators in the active farm only');

select pg_catalog.set_config('request.jwt.claim.sub',
  '11000000-0000-0000-0000-000000000003', true);
select is((select count(*)::integer from public.devices), 4,
  'Viewer can read device inventory');

select pg_catalog.set_config('request.jwt.claim.sub',
  '21000000-0000-0000-0000-000000000001', true);
select is((select count(*)::integer from public.devices), 1,
  'another farm member sees only that farm devices');

select * from finish();
rollback;
