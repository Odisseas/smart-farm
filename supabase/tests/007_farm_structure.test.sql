begin;

select plan(46);

-- Structural contract.
select has_table('public', 'fields', 'fields table exists');
select has_table('public', 'pump_stations', 'pump stations table exists');
select has_table('public', 'field_station_assignments', 'assignment history table exists');
select has_index('public', 'fields', 'fields_active_name_uidx',
  'active field names are unique per farm, case-insensitively');
select has_index('public', 'pump_stations', 'pump_stations_active_name_uidx',
  'active station names are unique per farm, case-insensitively');
select ok(exists (
  select 1 from pg_catalog.pg_constraint
  where conrelid = 'public.field_station_assignments'::pg_catalog.regclass
    and conname = 'field_station_assignments_no_overlapping_periods'
    and contype = 'x'
), 'assignment effective periods have a GiST exclusion constraint');
select ok(exists (
  select 1 from pg_catalog.pg_extension where extname = 'btree_gist'
), 'btree_gist is installed for UUID/text GiST equality operators');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.fields'::pg_catalog.regclass), 'fields has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.pump_stations'::pg_catalog.regclass), 'pump stations has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.field_station_assignments'::pg_catalog.regclass), 'assignments has RLS enabled');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'fields'
    and policyname = 'fields_select_farm_members'
), 'field reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'pump_stations'
    and policyname = 'pump_stations_select_farm_members'
), 'station reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'field_station_assignments'
    and policyname = 'field_station_assignments_select_farm_members'
), 'assignment reads use canonical farm.read permission');

select ok(has_column_privilege('authenticated', 'public.fields', 'name', 'SELECT'),
  'authenticated members can read field names');
select ok(has_column_privilege('authenticated', 'public.pump_stations', 'name', 'SELECT'),
  'authenticated members can read station names');
select ok(has_column_privilege('authenticated', 'public.field_station_assignments', 'station_id', 'SELECT'),
  'authenticated members can read assignment history');

select ok(not has_table_privilege('authenticated', 'public.fields', 'INSERT'),
  'authenticated users cannot directly insert fields');
select ok(not has_table_privilege('authenticated', 'public.fields', 'UPDATE'),
  'authenticated users cannot directly update fields');
select ok(not has_table_privilege('authenticated', 'public.fields', 'DELETE'),
  'authenticated users cannot directly delete fields');
select ok(not has_table_privilege('authenticated', 'public.pump_stations', 'INSERT'),
  'authenticated users cannot directly insert stations');
select ok(not has_table_privilege('authenticated', 'public.pump_stations', 'UPDATE'),
  'authenticated users cannot directly update stations');
select ok(not has_table_privilege('authenticated', 'public.pump_stations', 'DELETE'),
  'authenticated users cannot directly delete stations');
select ok(not has_table_privilege('authenticated', 'public.field_station_assignments', 'INSERT'),
  'authenticated users cannot directly insert assignments');
select ok(not has_table_privilege('authenticated', 'public.field_station_assignments', 'UPDATE'),
  'authenticated users cannot directly update assignments');
select ok(not has_table_privilege('authenticated', 'public.field_station_assignments', 'DELETE'),
  'authenticated users cannot directly delete assignment history');

select ok(not has_table_privilege('anon', 'public.fields', 'SELECT'),
  'anonymous users cannot read fields');
select ok(not has_table_privilege('anon', 'public.pump_stations', 'SELECT'),
  'anonymous users cannot read stations');
select ok(exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'fields' and column_name = 'station_id'
) and exists (
  select 1 from pg_catalog.pg_constraint
  where conrelid = 'public.fields'::pg_catalog.regclass
    and conname = 'fields_station_same_farm'
    and contype = 'f'
), 'fields has one static station pointer constrained to the same farm');
select ok(not exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'pump_stations' and column_name = 'active_field_id'
), 'pump stations has no duplicate active-field pointer');

-- Synthetic farm/member fixtures.
insert into auth.users (id, email, email_confirmed_at) values
  ('10000000-0000-0000-0000-000000000001', 'owner-structure@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000002', 'operator-structure@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000003', 'viewer-structure@example.test', pg_catalog.now()),
  ('20000000-0000-0000-0000-000000000001', 'other-structure@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('30000000-0000-0000-0000-000000000001', 'Structure Farm Alpha', 'Europe/Athens', 'GR',
   '10000000-0000-0000-0000-000000000001'),
  ('30000000-0000-0000-0000-000000000002', 'Structure Farm Beta', 'Europe/Athens', 'GR',
   '20000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('40000000-0000-0000-0000-000000000001', 'owner', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000002', 'operator', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000003', 'viewer', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000004', 'owner', '20000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name, area_stremma, irrigation_type) values
  ('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'North Field', 12.5, 'drip'),
  ('50000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'South Field', 8, 'sprinkler'),
  ('50000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000002', 'Other Field', 5, 'other');

insert into public.pump_stations (id, farm_id, name, latitude, longitude, power_source) values
  ('60000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Main Pump', 40.64, 22.94, 'grid'),
  ('60000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'Backup Pump', null, null, 'generator'),
  ('60000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000002', 'Other Pump', null, null, 'solar');

insert into public.field_station_assignments
  (farm_id, field_id, station_id, assignment_type, starts_at, ends_at, created_by, ended_by)
values
  ('30000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001',
   '60000000-0000-0000-0000-000000000001', 'usual', '2026-01-01 00:00+00', null,
   '10000000-0000-0000-0000-000000000001', null),
  ('30000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001',
   '60000000-0000-0000-0000-000000000002', 'temporary', '2026-02-01 00:00+00', null,
   '10000000-0000-0000-0000-000000000001', null),
  ('30000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000002',
   '60000000-0000-0000-0000-000000000001', 'usual', '2026-01-01 00:00+00', '2026-02-01 00:00+00',
   '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('30000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000003',
   '60000000-0000-0000-0000-000000000003', 'usual', '2026-01-01 00:00+00', null,
   '20000000-0000-0000-0000-000000000001', null);

select lives_ok(
  $$insert into public.field_station_assignments
    (farm_id, field_id, station_id, assignment_type, starts_at, created_by)
    values ('30000000-0000-0000-0000-000000000001',
      '50000000-0000-0000-0000-000000000002',
      '60000000-0000-0000-0000-000000000001',
      'usual', '2026-02-01 00:00+00',
      '10000000-0000-0000-0000-000000000001')$$,
  'back-to-back assignment periods are allowed'
);

select throws_ok(
  $$insert into public.field_station_assignments
    (farm_id, field_id, station_id, assignment_type, starts_at, created_by)
    values ('30000000-0000-0000-0000-000000000001',
      '50000000-0000-0000-0000-000000000001',
      '60000000-0000-0000-0000-000000000002',
      'usual', '2026-01-15 00:00+00',
      '10000000-0000-0000-0000-000000000001')$$,
  '23P01', null,
  'overlapping usual assignment periods are rejected'
);

select throws_ok(
  $$insert into public.field_station_assignments
    (farm_id, field_id, station_id, assignment_type, starts_at, created_by)
    values ('30000000-0000-0000-0000-000000000001',
      '50000000-0000-0000-0000-000000000001',
      '60000000-0000-0000-0000-000000000001',
      'temporary', '2026-02-15 00:00+00',
      '10000000-0000-0000-0000-000000000001')$$,
  '23P01', null,
  'overlapping temporary assignment periods are rejected'
);

select throws_ok(
  $$insert into public.field_station_assignments
    (farm_id, field_id, station_id, assignment_type, starts_at, created_by)
    values ('30000000-0000-0000-0000-000000000002',
      '50000000-0000-0000-0000-000000000003',
      '60000000-0000-0000-0000-000000000001',
      'temporary', '2026-03-01 00:00+00',
      '10000000-0000-0000-0000-000000000001')$$,
  '23503', null,
  'cross-farm field/station assignment is rejected'
);

select throws_ok(
  $$insert into public.field_station_assignments
    (farm_id, field_id, station_id, assignment_type, starts_at, ends_at, created_by)
    values ('30000000-0000-0000-0000-000000000002',
      '50000000-0000-0000-0000-000000000003',
      '60000000-0000-0000-0000-000000000003',
      'temporary', '2026-03-01 00:00+00', '2026-03-02 00:00+00',
      '10000000-0000-0000-0000-000000000001')$$,
  '23514', null,
  'closed assignment requires end attribution'
);

select throws_ok(
  $$insert into public.field_station_assignments
    (farm_id, field_id, station_id, assignment_type, starts_at, ends_at, created_by, ended_by)
    values ('30000000-0000-0000-0000-000000000002',
      '50000000-0000-0000-0000-000000000003',
      '60000000-0000-0000-0000-000000000003',
      'temporary', '2026-03-02 00:00+00', '2026-03-01 00:00+00',
      '10000000-0000-0000-0000-000000000001',
      '10000000-0000-0000-0000-000000000001')$$,
  '23514', null,
  'assignment end must be later than start'
);

select throws_ok(
  $test$insert into public.fields (farm_id, name)
    values ('30000000-0000-0000-0000-000000000001', '   ')$test$,
  '23514', null,
  'field names cannot be blank or whitespace'
);

select throws_ok(
  $test$insert into public.fields (farm_id, name, area_stremma)
    values ('30000000-0000-0000-0000-000000000001', 'Invalid Area', 0)$test$,
  '23514', null,
  'field area must be positive when supplied'
);

select throws_ok(
  $test$insert into public.fields (farm_id, name)
    values ('30000000-0000-0000-0000-000000000001', 'north field')$test$,
  '23505', null,
  'active field names are unique regardless of case and surrounding spaces'
);

select throws_ok(
  $test$insert into public.pump_stations (farm_id, name, latitude)
    values ('30000000-0000-0000-0000-000000000001', 'Invalid Coordinates', 40.6)$test$,
  '23514', null,
  'station latitude and longitude must be supplied together'
);

select throws_ok(
  $test$insert into public.pump_stations (farm_id, name, latitude, longitude)
    values ('30000000-0000-0000-0000-000000000001', 'Out of Range', 91, 22)$test$,
  '23514', null,
  'station coordinates must be within geographic ranges'
);

select ok(exists (
  select 1
  from public.field_station_assignments usual
  join public.field_station_assignments temporary
    on temporary.field_id = usual.field_id
   and temporary.assignment_type = 'temporary'
   and usual.assignment_type = 'usual'
   and temporary.starts_at >= usual.starts_at
  where usual.field_id = '50000000-0000-0000-0000-000000000001'
), 'a temporary assignment may overlap the usual assignment it overrides');

-- Tenant isolation and read access are evaluated through the real RLS policies.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000002', true);

select is((select count(*)::integer from public.fields), 2,
  'Operator sees fields belonging to the active farm only');
select is((select count(*)::integer from public.pump_stations), 2,
  'Operator sees stations belonging to the active farm only');
select is((select count(*)::integer from public.field_station_assignments), 4,
  'Operator sees assignment history belonging to the active farm only');

select pg_catalog.set_config('request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000003', true);
select is((select count(*)::integer from public.fields), 2,
  'Viewer can read ordinary field data');

select pg_catalog.set_config('request.jwt.claim.sub',
  '20000000-0000-0000-0000-000000000001', true);
select is((select count(*)::integer from public.fields), 1,
  'another farm member sees only that farm fields');

select * from finish();
rollback;
