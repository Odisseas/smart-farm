begin;

select no_plan();

select has_table('public', 'station_power_state',
  'station mains availability has its own state projection');
select has_table('public', 'station_safety_settings_history',
  'station safety configuration has immutable audit history');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.station_power_state'::pg_catalog.regclass),
  'station power state has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.station_safety_settings_history'::pg_catalog.regclass),
  'station safety history has RLS enabled');

select ok(not has_table_privilege('authenticated',
  'public.station_power_state', 'INSERT'),
  'human clients cannot write station mains state');
select ok(not has_table_privilege('authenticated',
  'public.station_power_state', 'UPDATE'),
  'human clients cannot change station mains state');
select ok(not has_table_privilege('service_role',
  'public.station_power_state', 'INSERT'),
  'service role has no direct station mains-state insert');
select ok(not has_table_privilege('service_role',
  'public.station_power_state', 'UPDATE'),
  'service role has no direct station mains-state update');
select ok(not has_table_privilege('authenticated',
  'public.station_safety_settings', 'INSERT'),
  'human clients cannot directly create safety settings');
select ok(not has_table_privilege('authenticated',
  'public.station_safety_settings', 'UPDATE'),
  'human clients cannot directly update safety settings');
select ok(not has_table_privilege('authenticated',
  'public.station_safety_settings_history', 'INSERT'),
  'human clients cannot directly write safety history');
select ok(not has_table_privilege('service_role',
  'public.station_safety_settings_history', 'INSERT'),
  'service role has no direct safety-history insert');
select ok(has_function_privilege('authenticated',
  'public.set_station_safety_settings(uuid,integer,integer,integer,integer,text,uuid)',
  'EXECUTE'),
  'authenticated users can call the permission-checked safety RPC');
select ok(not has_function_privilege('service_role',
  'public.set_station_safety_settings(uuid,integer,integer,integer,integer,text,uuid)',
  'EXECUTE'),
  'service role cannot impersonate a human safety-settings actor');

select has_column('public', 'station_power_state', 'mains_status',
  'station mains state is represented independently');
select has_column('public', 'device_state', 'reported_health',
  'controller health remains in device state');
select has_column('public', 'actuator_state', 'desired_state',
  'pump relay desired state remains in actuator state');

insert into auth.users (id, email, email_confirmed_at) values
  ('17000000-0000-0000-0000-000000000001', 'safety-owner@example.test', pg_catalog.now()),
  ('17000000-0000-0000-0000-000000000002', 'safety-operator@example.test', pg_catalog.now()),
  ('27000000-0000-0000-0000-000000000001', 'safety-other-owner@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('37000000-0000-0000-0000-000000000001', 'Safety Farm Alpha', 'Europe/Athens', 'GR',
   '17000000-0000-0000-0000-000000000001'),
  ('37000000-0000-0000-0000-000000000002', 'Safety Farm Beta', 'Europe/Athens', 'GR',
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

insert into public.pump_stations (id, farm_id, name) values
  ('77000000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000001', 'Safety Station One'),
  ('77000000-0000-0000-0000-000000000002', '37000000-0000-0000-0000-000000000001', 'Safety Station Two'),
  ('77000000-0000-0000-0000-000000000003', '37000000-0000-0000-0000-000000000002', 'Other Farm Station');

select is((select count(*)::integer from public.station_power_state
  where farm_id = '37000000-0000-0000-0000-000000000001'),
  2, 'new stations receive an explicit unknown mains-state row');
select is((select count(*)::integer from public.station_power_state
  where farm_id = '37000000-0000-0000-0000-000000000002'),
  1, 'other farms receive independent unknown mains-state rows');
select is((select count(*)::integer from public.station_safety_settings
  where farm_id = '37000000-0000-0000-0000-000000000001'),
  0, 'stations do not receive invented safety-profile defaults');

insert into public.devices (id, farm_id, station_id, device_role, device_type, name, enabled) values
  ('87000000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000001', 'station_controller', 'raspberry_pi', 'Power Sensor Gateway One', true),
  ('87000000-0000-0000-0000-000000000002', '37000000-0000-0000-0000-000000000001',
   '77000000-0000-0000-0000-000000000002', 'station_controller', 'raspberry_pi', 'Power Sensor Gateway Two', true);

insert into public.sensors (id, farm_id, device_id, code, measurement_type, unit) values
  ('97000000-0000-0000-0000-000000000001', '37000000-0000-0000-0000-000000000001',
   '87000000-0000-0000-0000-000000000001', 'mains-monitor', 'mains_voltage', 'V'),
  ('97000000-0000-0000-0000-000000000002', '37000000-0000-0000-0000-000000000001',
   '87000000-0000-0000-0000-000000000002', 'mains-monitor', 'mains_voltage', 'V'),
  ('97000000-0000-0000-0000-000000000003', '37000000-0000-0000-0000-000000000001',
   '87000000-0000-0000-0000-000000000001', 'soil-sensor', 'soil_moisture', '%');

update public.station_power_state
set mains_status = 'available',
    source_sensor_id = '97000000-0000-0000-0000-000000000001',
    reported_at = pg_catalog.now(),
    mains_stable_since = pg_catalog.now() - interval '30 seconds',
    measured_value = 230,
    measured_unit = 'V'
where station_id = '77000000-0000-0000-0000-000000000001';

select is((select mains_status from public.station_power_state
  where station_id = '77000000-0000-0000-0000-000000000001'),
  'available', 'mains state is recorded independently from controller health and relay state');
select ok((select received_at >= reported_at
  from public.station_power_state where station_id = '77000000-0000-0000-0000-000000000001'),
  'server receipt time is recorded separately from sensor-reported time');

select throws_ok(
  $$update public.station_power_state
    set mains_status = 'unavailable',
        source_sensor_id = null,
        reported_at = null,
        mains_stable_since = null
    where station_id = '77000000-0000-0000-0000-000000000001'$$,
  '23514', null,
  'unavailable mains state cannot be asserted without sensor evidence'
);

select throws_ok(
  $$update public.station_power_state
    set mains_status = 'available',
        source_sensor_id = '97000000-0000-0000-0000-000000000002',
        reported_at = pg_catalog.now(),
        mains_stable_since = pg_catalog.now()
    where station_id = '77000000-0000-0000-0000-000000000001'$$,
  '23514', 'station_power_state_requires_active_mains_monitor_sensor',
  'mains state cannot be sourced from a sensor on another station'
);

select throws_ok(
  $$update public.station_power_state
    set mains_status = 'available',
        source_sensor_id = '97000000-0000-0000-0000-000000000003',
        reported_at = pg_catalog.now(),
        mains_stable_since = pg_catalog.now()
    where station_id = '77000000-0000-0000-0000-000000000001'$$,
  '23514', 'station_power_state_requires_active_mains_monitor_sensor',
  'mains state cannot be sourced from an unrelated sensor on the same station'
);

select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000001', true);
set local role authenticated;

select lives_ok(
  $$select public.set_station_safety_settings(
    '77000000-0000-0000-0000-000000000001',
    3600, 120, 45, 90, 'Initial explicit safety profile',
    'a7000000-0000-0000-0000-000000000001'
  )$$,
  'Owner can create an explicit station safety profile through the RPC'
);

select is((public.set_station_safety_settings(
    '77000000-0000-0000-0000-000000000001',
    3600, 120, 45, 90, 'Initial explicit safety profile',
    'a7000000-0000-0000-0000-000000000001'
  )->>'status'),
  'already_applied', 'safety-setting retry is idempotent');

select is((select count(*)::integer from public.station_safety_settings_history
  where station_id = '77000000-0000-0000-0000-000000000001'),
  1, 'idempotent retry does not duplicate safety history');

select is((select maximum_runtime_seconds from public.station_safety_settings
  where station_id = '77000000-0000-0000-0000-000000000001'),
  3600, 'farm members can read the current explicit safety profile');

select is((select count(*)::integer from public.station_safety_settings_history
  where farm_id = '37000000-0000-0000-0000-000000000002'),
  0, 'safety history remains tenant isolated');
select is((select count(*)::integer from public.station_power_state
  where farm_id = '37000000-0000-0000-0000-000000000001'),
  2, 'farm members can read their own station mains state');
select is((select count(*)::integer from public.station_power_state
  where farm_id = '37000000-0000-0000-0000-000000000002'),
  0, 'farm members cannot read another farm mains state');

select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000002', true);
select throws_ok(
  $$select public.set_station_safety_settings(
    '77000000-0000-0000-0000-000000000001',
    3600, 120, 45, 90, 'Operator must not change safety profile',
    'a7000000-0000-0000-0000-000000000002'
  )$$,
  '42501', 'farm_safety_manage_permission_required',
  'Operator cannot administer station safety limits'
);

reset role;
select pg_catalog.set_config('request.jwt.claim.sub',
  '17000000-0000-0000-0000-000000000001', true);

select lives_ok(
  $$select public.set_station_safety_settings(
    '77000000-0000-0000-0000-000000000001',
    5400, 180, 60, 120, 'Updated safety profile after review',
    'a7000000-0000-0000-0000-000000000003'
  )$$,
  'Owner can update a safety profile with a reason and idempotency key'
);

select is((select count(*)::integer from public.station_safety_settings_history
  where station_id = '77000000-0000-0000-0000-000000000001'),
  2, 'every accepted safety configuration submission is audited');
select is((select previous_settings->>'maximum_runtime_seconds'
  from public.station_safety_settings_history
  where idempotency_key = 'a7000000-0000-0000-0000-000000000003'),
  '3600', 'safety history retains the previous profile snapshot');

select is((public.set_station_safety_settings(
    '77000000-0000-0000-0000-000000000001',
    5400, 180, 60, 120, 'Confirm safety profile unchanged',
    'a7000000-0000-0000-0000-000000000004'
  )->>'status'),
  'no_change', 'unchanged safety values are reported accurately');

select is((select count(*)::integer from public.station_safety_settings_history
  where station_id = '77000000-0000-0000-0000-000000000001'),
  3, 'no-change submissions are also retained for idempotent audit');

select throws_ok(
  $$update public.station_safety_settings_history
    set reason = 'rewritten' where idempotency_key = 'a7000000-0000-0000-0000-000000000001'$$,
  '23514', 'station_safety_settings_history_is_immutable',
  'safety history cannot be rewritten'
);

select is((select count(*)::integer from public.station_power_state
  where farm_id = '37000000-0000-0000-0000-000000000001'),
  2, 'station power projection remains one row per station');

select * from finish();
rollback;
