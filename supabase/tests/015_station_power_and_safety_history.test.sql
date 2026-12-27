begin;

select no_plan();

-- Structural and privilege contract.
select has_table('public', 'station_power_state',
  'station mains-power state projection exists');
select has_table('public', 'station_safety_settings_history',
  'append-only station safety settings history exists');

select has_index('public', 'station_power_state',
  'station_power_state_farm_received_idx',
  'station power state is indexed by farm and server receipt time');
select has_index('public', 'station_safety_settings_history',
  'station_safety_settings_history_station_time_idx',
  'safety profile history is indexed by station and change time');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.station_power_state'::pg_catalog.regclass),
  'station power state has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.station_safety_settings_history'::pg_catalog.regclass),
  'station safety settings history has RLS enabled');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'station_power_state'
    and policyname = 'station_power_state_select_farm_members'
), 'station power state reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.audit.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'station_safety_settings_history'
    and policyname = 'station_safety_settings_history_select_farm_members'
), 'safety profile history reads use canonical farm.audit.read permission');

select ok(has_column_privilege('authenticated',
  'public.station_power_state', 'mains_status', 'SELECT'),
  'farm members can read mains availability');
select ok(has_column_privilege('authenticated',
  'public.station_safety_settings_history', 'actor_user_id', 'SELECT'),
  'farm members can read safety configuration attribution');
select ok(not has_table_privilege('authenticated',
  'public.station_power_state', 'INSERT'),
  'authenticated users cannot directly create station power state');
select ok(not has_table_privilege('authenticated',
  'public.station_power_state', 'UPDATE'),
  'authenticated users cannot directly change station power state');
select ok(not has_table_privilege('service_role',
  'public.station_power_state', 'INSERT'),
  'service role has no direct station power state insert');
select ok(not has_table_privilege('service_role',
  'public.station_power_state', 'UPDATE'),
  'service role has no direct station power state update');

select ok(not has_table_privilege('authenticated',
  'public.station_safety_settings', 'INSERT'),
  'authenticated users cannot directly create safety settings');
select ok(not has_table_privilege('authenticated',
  'public.station_safety_settings', 'UPDATE'),
  'authenticated users cannot directly update safety settings');
select ok(not has_table_privilege('authenticated',
  'public.station_safety_settings_history', 'INSERT'),
  'authenticated users cannot directly append safety history');
select ok(not has_table_privilege('authenticated',
  'public.station_safety_settings_history', 'UPDATE'),
  'authenticated users cannot rewrite safety history');
select ok(not has_table_privilege('authenticated',
  'public.station_safety_settings_history', 'DELETE'),
  'authenticated users cannot delete safety history');
select ok(not has_table_privilege('service_role',
  'public.station_safety_settings_history', 'INSERT'),
  'service role has no direct safety history insert');

select ok(has_function_privilege('authenticated',
  'public.configure_station_safety_settings(uuid,uuid,integer,integer,integer,integer,text)',
  'EXECUTE'),
  'authenticated users can invoke the narrow safety configuration RPC');
select ok(not has_function_privilege('anon',
  'public.configure_station_safety_settings(uuid,uuid,integer,integer,integer,integer,text)',
  'EXECUTE'),
  'anonymous users cannot configure station safety');
select ok(not has_function_privilege('service_role',
  'public.configure_station_safety_settings(uuid,uuid,integer,integer,integer,integer,text)',
  'EXECUTE'),
  'service role cannot impersonate a human safety configuration action');
select ok((
  select prosecdef
  from pg_catalog.pg_proc
  where oid = 'public.configure_station_safety_settings(uuid,uuid,integer,integer,integer,integer,text)'::pg_catalog.regprocedure
), 'safety configuration is a security-definer transaction');

-- Synthetic tenant, role, station and device fixtures.
insert into auth.users (id, email, email_confirmed_at) values
  ('15000000-0000-0000-0000-000000000001', 'power-owner@example.test', pg_catalog.now()),
  ('15000000-0000-0000-0000-000000000002', 'power-manager@example.test', pg_catalog.now()),
  ('15000000-0000-0000-0000-000000000003', 'power-operator@example.test', pg_catalog.now()),
  ('15000000-0000-0000-0000-000000000004', 'power-viewer@example.test', pg_catalog.now()),
  ('25000000-0000-0000-0000-000000000001', 'power-other-owner@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('35000000-0000-0000-0000-000000000001', 'Power Farm Alpha', 'Europe/Athens', 'GR',
   '15000000-0000-0000-0000-000000000001'),
  ('35000000-0000-0000-0000-000000000002', 'Power Farm Beta', 'Europe/Athens', 'GR',
   '25000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('45000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001',
   '15000000-0000-0000-0000-000000000001', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000001',
   '15000000-0000-0000-0000-000000000002', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000003', '35000000-0000-0000-0000-000000000001',
   '15000000-0000-0000-0000-000000000003', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000004', '35000000-0000-0000-0000-000000000001',
   '15000000-0000-0000-0000-000000000004', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000005', '35000000-0000-0000-0000-000000000002',
   '25000000-0000-0000-0000-000000000001', '25000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('45000000-0000-0000-0000-000000000001', 'owner', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000002', 'manager', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000003', 'operator', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000004', 'viewer', '15000000-0000-0000-0000-000000000001'),
  ('45000000-0000-0000-0000-000000000005', 'owner', '25000000-0000-0000-0000-000000000001'),
  -- Safety configuration is Manager authority; this account explicitly has both roles.
  ('45000000-0000-0000-0000-000000000001', 'manager', '15000000-0000-0000-0000-000000000001');

insert into public.pump_stations (id, farm_id, name) values
  ('75000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001', 'Alpha Station One'),
  ('75000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000001', 'Alpha Station Two'),
  ('75000000-0000-0000-0000-000000000003', '35000000-0000-0000-0000-000000000002', 'Beta Station');

insert into public.devices (
  id, farm_id, station_id, device_role, device_type, name, enabled
) values
  ('85000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001',
   '75000000-0000-0000-0000-000000000001', 'station_controller', 'raspberry_pi', 'Alpha Controller One', true),
  ('85000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000001',
   '75000000-0000-0000-0000-000000000002', 'station_controller', 'raspberry_pi', 'Alpha Controller Two', true),
  ('85000000-0000-0000-0000-000000000003', '35000000-0000-0000-0000-000000000002',
   '75000000-0000-0000-0000-000000000003', 'station_controller', 'raspberry_pi', 'Beta Controller', true);

insert into public.sensors (
  id, farm_id, device_id, code, measurement_type, unit, enabled
) values
  ('95000000-0000-0000-0000-000000000001', '35000000-0000-0000-0000-000000000001',
   '85000000-0000-0000-0000-000000000001', 'mains', 'mains_power_present', 'boolean', true),
  ('95000000-0000-0000-0000-000000000002', '35000000-0000-0000-0000-000000000001',
   '85000000-0000-0000-0000-000000000001', 'temperature', 'temperature', 'celsius', true),
  ('95000000-0000-0000-0000-000000000003', '35000000-0000-0000-0000-000000000002',
   '85000000-0000-0000-0000-000000000003', 'mains', 'mains_power_present', 'boolean', true);

select is((select mains_status from public.station_power_state
  where station_id = '75000000-0000-0000-0000-000000000001'),
  'unknown', 'new stations begin with an explicit unknown mains state');
select is((select count(*)::integer from public.station_power_state
  where station_id in (
    '75000000-0000-0000-0000-000000000001',
    '75000000-0000-0000-0000-000000000002',
    '75000000-0000-0000-0000-000000000003'
  )),
  3, 'one station power projection is initialized for every fixture station');

-- A later station insert also receives its unknown projection.
insert into public.pump_stations (id, farm_id, name) values
  ('75000000-0000-0000-0000-000000000004', '35000000-0000-0000-0000-000000000001', 'Alpha Station Three');
select is((select mains_status from public.station_power_state
  where station_id = '75000000-0000-0000-0000-000000000004'),
  'unknown', 'newly created stations receive an unknown power projection');

-- Validated readings are the only evidence accepted by the station projection.
insert into public.sensor_readings (
  farm_id, sensor_id, source_reading_id, recorded_at, value, quality
) values
  ('35000000-0000-0000-0000-000000000001', '95000000-0000-0000-0000-000000000001',
   'a5000000-0000-0000-0000-000000000001', '2026-12-27 10:00:00+00', 1, 'valid'),
  ('35000000-0000-0000-0000-000000000001', '95000000-0000-0000-0000-000000000001',
   'a5000000-0000-0000-0000-000000000002', '2026-12-27 10:01:00+00', 0, 'valid'),
  ('35000000-0000-0000-0000-000000000001', '95000000-0000-0000-0000-000000000002',
   'a5000000-0000-0000-0000-000000000003', '2026-12-27 10:02:00+00', 1, 'valid'),
  ('35000000-0000-0000-0000-000000000002', '95000000-0000-0000-0000-000000000003',
   'a5000000-0000-0000-0000-000000000004', '2026-12-27 10:03:00+00', 1, 'valid'),
  ('35000000-0000-0000-0000-000000000001', '95000000-0000-0000-0000-000000000001',
   'a5000000-0000-0000-0000-000000000005', '2026-12-27 10:04:00+00', 1, 'suspect');

select lives_ok($$update public.station_power_state
  set mains_status = 'available',
      device_id = '85000000-0000-0000-0000-000000000001',
      sensor_id = '95000000-0000-0000-0000-000000000001',
      source_reading_id = 'a5000000-0000-0000-0000-000000000001',
      reported_at = (select recorded_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000001'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000001'),
      received_at = (select received_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000001'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000001')
  where station_id = '75000000-0000-0000-0000-000000000001'$$,
  'a valid mains-present reading can update station power state');
select is((select mains_status from public.station_power_state
  where station_id = '75000000-0000-0000-0000-000000000001'),
  'available', 'mains-present reading maps to available');
select is((select sensor_id from public.station_power_state
  where station_id = '75000000-0000-0000-0000-000000000001'),
  '95000000-0000-0000-0000-000000000001'::uuid,
  'station power state retains its exact evidence sensor');

select lives_ok($$update public.station_power_state
  set mains_status = 'unavailable',
      source_reading_id = 'a5000000-0000-0000-0000-000000000002',
      reported_at = (select recorded_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000001'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000002'),
      received_at = (select received_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000001'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000002')
  where station_id = '75000000-0000-0000-0000-000000000001'$$,
  'a valid mains-absent reading can update station power state');
select is((select mains_status from public.station_power_state
  where station_id = '75000000-0000-0000-0000-000000000001'),
  'unavailable', 'mains-absent reading maps to unavailable');

select throws_ok($$update public.station_power_state
  set mains_status = 'available',
      device_id = '85000000-0000-0000-0000-000000000001',
      sensor_id = '95000000-0000-0000-0000-000000000002',
      source_reading_id = 'a5000000-0000-0000-0000-000000000003',
      reported_at = (select recorded_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000002'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000003'),
      received_at = (select received_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000002'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000003')
  where station_id = '75000000-0000-0000-0000-000000000001'$$,
  '23514', 'station_power_source_must_be_an_active_station_mains_sensor',
  'a general temperature sensor cannot report station mains state');

select throws_ok($$update public.station_power_state
  set mains_status = 'available',
      source_reading_id = 'a5000000-0000-0000-0000-000000000005',
      reported_at = (select recorded_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000001'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000005'),
      received_at = (select received_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000001'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000005')
  where station_id = '75000000-0000-0000-0000-000000000001'$$,
  '23514', 'station_power_reading_must_be_a_valid_boolean_measurement',
  'suspect readings cannot establish incoming mains availability');

select throws_ok($$update public.station_power_state
  set mains_status = 'unavailable',
      source_reading_id = 'a5000000-0000-0000-0000-000000000001',
      reported_at = (select recorded_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000001'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000001'),
      received_at = (select received_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000001'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000001')
  where station_id = '75000000-0000-0000-0000-000000000001'$$,
  '23514', 'station_power_state_must_match_its_source_reading',
  'the stored mains state must match the source reading value');

select throws_ok($$update public.station_power_state
  set mains_status = 'available',
      device_id = '85000000-0000-0000-0000-000000000003',
      sensor_id = '95000000-0000-0000-0000-000000000003',
      source_reading_id = 'a5000000-0000-0000-0000-000000000004',
      reported_at = (select recorded_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000003'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000004'),
      received_at = (select received_at from public.sensor_readings
        where sensor_id = '95000000-0000-0000-0000-000000000003'
          and source_reading_id = 'a5000000-0000-0000-0000-000000000004')
  where station_id = '75000000-0000-0000-0000-000000000001'$$,
  '23503', null,
  'a station cannot consume another farm station mains sensor');

-- Owner + Manager creates the initial complete safety profile.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '15000000-0000-0000-0000-000000000001', true);
select ok(public.configure_station_safety_settings(
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  3600, 60, 30, 60, 'Initial safety profile'
) is not null, 'Owner + Manager can create a complete station safety profile');
reset role;

select is((select count(*)::integer from public.station_safety_settings
  where station_id = '75000000-0000-0000-0000-000000000001'),
  1, 'safety profile is stored once per station');
select is((select count(*)::integer from public.station_safety_settings_history
  where station_id = '75000000-0000-0000-0000-000000000001'),
  1, 'initial safety profile creates one history snapshot');
select is((select event_type from public.station_safety_settings_history
  where station_id = '75000000-0000-0000-0000-000000000001'),
  'created', 'initial safety history is marked created');
select is((select actor_user_id from public.station_safety_settings_history
  where station_id = '75000000-0000-0000-0000-000000000001'),
  '15000000-0000-0000-0000-000000000001'::uuid,
  'safety history derives the initiating Owner from auth.uid()');

-- Manager updates the profile; both snapshots and actor are retained.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '15000000-0000-0000-0000-000000000002', true);
select ok(public.configure_station_safety_settings(
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  2400, 90, 45, 75, 'Adjusted after station inspection'
) is not null, 'Manager can update a station safety profile');
select is(public.configure_station_safety_settings(
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  2400, 90, 45, 75, 'Repeated unchanged configuration'
), null::uuid, 'an unchanged safety profile is a no-op');
reset role;

select is((select count(*)::integer from public.station_safety_settings_history
  where station_id = '75000000-0000-0000-0000-000000000001'),
  2, 'only material safety profile changes append history');
select is((select previous_maximum_runtime_seconds
  from public.station_safety_settings_history
  where station_id = '75000000-0000-0000-0000-000000000001'
    and event_type = 'updated'),
  3600, 'updated history preserves the previous maximum runtime');
select is((select maximum_runtime_seconds
  from public.station_safety_settings_history
  where station_id = '75000000-0000-0000-0000-000000000001'
    and event_type = 'updated'),
  2400, 'updated history stores the new maximum runtime');
select is((select actor_user_id
  from public.station_safety_settings_history
  where station_id = '75000000-0000-0000-0000-000000000001'
    and event_type = 'updated'),
  '15000000-0000-0000-0000-000000000002'::uuid,
  'updated safety history attributes the Manager');

-- Role and validation boundaries.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '15000000-0000-0000-0000-000000000003', true);
select throws_ok($$select public.configure_station_safety_settings(
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  1800, 60, 30, 60, 'Operator attempt'
)$$, '42501', 'insufficient_farm_permissions',
  'Operator cannot change station safety settings');

select pg_catalog.set_config('request.jwt.claim.sub',
  '15000000-0000-0000-0000-000000000004', true);
select throws_ok($$select public.configure_station_safety_settings(
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  1800, 60, 30, 60, 'Viewer attempt'
)$$, '42501', 'insufficient_farm_permissions',
  'Viewer cannot change station safety settings');

select pg_catalog.set_config('request.jwt.claim.sub',
  '25000000-0000-0000-0000-000000000001', true);
select throws_ok($$select public.configure_station_safety_settings(
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  1800, 60, 30, 60, 'Cross-farm attempt'
)$$, '42501', 'insufficient_farm_permissions',
  'another farm Owner cannot configure this station');
reset role;

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '15000000-0000-0000-0000-000000000001', true);
select throws_ok($$select public.configure_station_safety_settings(
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  0, 60, 30, 60, 'Invalid runtime'
)$$, '22023', 'invalid_station_safety_settings',
  'safety configuration rejects a non-positive maximum runtime');
select throws_ok($$select public.configure_station_safety_settings(
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000001',
  1800, 60, 30, 60, '   '
)$$, '22023', 'invalid_station_safety_settings',
  'safety configuration requires a meaningful reason');
select throws_ok($$select public.configure_station_safety_settings(
  '35000000-0000-0000-0000-000000000001',
  '75000000-0000-0000-0000-000000000003',
  1800, 60, 30, 60, 'Cross-farm station id'
)$$, 'P0002', 'station_not_found',
  'safety configuration rejects a station from another farm');
reset role;

select throws_ok($$update public.station_safety_settings_history
  set reason = 'tampered'
  where station_id = '75000000-0000-0000-0000-000000000001'$$,
  '55000', 'station_safety_settings_history_is_append_only',
  'safety configuration history cannot be rewritten');
select throws_ok($$delete from public.station_safety_settings_history
  where station_id = '75000000-0000-0000-0000-000000000001'$$,
  '55000', 'station_safety_settings_history_is_append_only',
  'safety configuration history cannot be deleted');

-- Farm-scoped reads: every active role can see operational state/history,
-- but another farm cannot see this station or its configuration.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '15000000-0000-0000-0000-000000000003', true);
select is((select count(*)::integer from public.station_power_state), 3,
  'Operator sees station power state in their farm only');
select is((select count(*)::integer from public.station_safety_settings_history), 2,
  'Operator sees safety history in their farm only');
select is((select count(*)::integer from public.station_safety_settings), 1,
  'Operator can read the effective station safety profile');

select pg_catalog.set_config('request.jwt.claim.sub',
  '15000000-0000-0000-0000-000000000004', true);
select is((select count(*)::integer from public.station_power_state), 3,
  'Viewer can read station power state');
select is((select count(*)::integer from public.station_safety_settings_history), 2,
  'Viewer can read safety history');

select pg_catalog.set_config('request.jwt.claim.sub',
  '25000000-0000-0000-0000-000000000001', true);
select is((select count(*)::integer from public.station_power_state), 1,
  'another farm sees only its own station power state');
select is((select count(*)::integer from public.station_safety_settings_history), 0,
  'another farm cannot read safety history');
select is((select count(*)::integer from public.station_safety_settings), 0,
  'another farm cannot read this station safety profile');
reset role;

select * from finish();
rollback;
