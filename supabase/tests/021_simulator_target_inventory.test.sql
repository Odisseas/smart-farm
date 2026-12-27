begin;

select plan(14);

select ok(to_regprocedure('public.get_simulator_targets(uuid)') is not null,
  'simulator target inventory function exists');
select ok(has_function_privilege('service_role', 'public.get_simulator_targets(uuid)', 'EXECUTE'),
  'service role can call simulator target inventory');
select ok(not has_function_privilege('authenticated', 'public.get_simulator_targets(uuid)', 'EXECUTE'),
  'authenticated users cannot call simulator target inventory');
select ok(not has_function_privilege('anon', 'public.get_simulator_targets(uuid)', 'EXECUTE'),
  'anonymous users cannot call simulator target inventory');
select ok(not has_column_privilege('service_role', 'public.devices', 'id', 'SELECT'),
  'service role still has no direct device table read grant');

insert into auth.users (id, email, email_confirmed_at) values
  ('91000000-0000-0000-0000-000000000001', 'simulator-owner-a@example.test', pg_catalog.now()),
  ('91000000-0000-0000-0000-000000000002', 'simulator-owner-b@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('92000000-0000-0000-0000-000000000001', 'Simulator Farm A', 'Europe/Athens', 'GR',
   '91000000-0000-0000-0000-000000000001'),
  ('92000000-0000-0000-0000-000000000002', 'Simulator Farm B', 'Europe/Athens', 'GR',
   '91000000-0000-0000-0000-000000000002');

insert into public.pump_stations (id, farm_id, name) values
  ('93000000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000001', 'Simulator Station A'),
  ('93000000-0000-0000-0000-000000000002', '92000000-0000-0000-0000-000000000002', 'Simulator Station B');

insert into public.devices
  (id, farm_id, station_id, device_role, device_type, name, serial_number, firmware_version)
values
  ('94000000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000001',
   '93000000-0000-0000-0000-000000000001', 'station_controller', 'raspberry_pi', 'Simulator Controller A', 'SIM-A-1', 'test-1'),
  ('94000000-0000-0000-0000-000000000002', '92000000-0000-0000-0000-000000000002',
   '93000000-0000-0000-0000-000000000002', 'station_controller', 'raspberry_pi', 'Simulator Controller B', 'SIM-B-1', 'test-1');

insert into public.sensors
  (id, farm_id, device_id, code, measurement_type, unit)
values
  ('95000000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000001',
   '94000000-0000-0000-0000-000000000001', 'soil', 'soil_moisture', 'percent'),
  ('95000000-0000-0000-0000-000000000002', '92000000-0000-0000-0000-000000000002',
   '94000000-0000-0000-0000-000000000002', 'soil', 'soil_moisture', 'percent');

insert into public.actuators
  (id, farm_id, device_id, station_id, actuator_type, code, name)
values
  ('96000000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000001',
   '94000000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-000000000001',
   'pump_relay', 'pump', 'Simulator Pump A'),
  ('96000000-0000-0000-0000-000000000002', '92000000-0000-0000-0000-000000000002',
   '94000000-0000-0000-0000-000000000002', '93000000-0000-0000-0000-000000000002',
   'pump_relay', 'pump', 'Simulator Pump B');

select is(public.get_simulator_targets('92000000-0000-0000-0000-000000000001')->>'farm_id',
  '92000000-0000-0000-0000-000000000001', 'inventory echoes the requested farm ID');
select is(pg_catalog.jsonb_array_length(public.get_simulator_targets('92000000-0000-0000-0000-000000000001')->'devices'),
  1, 'inventory includes only devices from the requested farm');
select is(pg_catalog.jsonb_array_length(public.get_simulator_targets('92000000-0000-0000-0000-000000000001')->'sensors'),
  1, 'inventory includes only sensors from the requested farm');
select is(pg_catalog.jsonb_array_length(public.get_simulator_targets('92000000-0000-0000-0000-000000000001')->'actuators'),
  1, 'inventory includes only pump relays from the requested farm');
select is(public.get_simulator_targets('92000000-0000-0000-0000-000000000001')->'devices'->0->>'id',
  '94000000-0000-0000-0000-000000000001', 'inventory returns the expected controller ID');
select is(public.get_simulator_targets('92000000-0000-0000-0000-000000000001')->'sensors'->0->>'measurement_type',
  'soil_moisture', 'inventory returns the registered measurement type');
select is(public.get_simulator_targets('92000000-0000-0000-0000-000000000001')->'actuators'->0->>'actuator_type',
  'pump_relay', 'inventory returns only the supported pump relay type');
select throws_ok(
  $$select public.get_simulator_targets('99900000-0000-0000-0000-000000000099')$$,
  'P0002',
  'active farm not found',
  'unknown or archived farms are rejected'
);

select * from finish();
rollback;
