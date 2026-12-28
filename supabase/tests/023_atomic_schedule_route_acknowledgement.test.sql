begin;

select no_plan();

select ok(has_function_privilege('authenticated',
  'public.create_irrigation_schedule_with_preparation(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)',
  'EXECUTE'), 'schedule creation validates the complete valve inventory without recording physical preparation');
select ok(has_function_privilege('authenticated',
  'public.edit_irrigation_schedule_with_preparation(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)',
  'EXECUTE'), 'schedule editing validates the current valve inventory without recording physical preparation');
select ok(not has_function_privilege('authenticated',
  'public.create_irrigation_schedule_with_routing(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)',
  'EXECUTE'), 'legacy single-valve schedule creation cannot bypass preparation');
select ok(not has_function_privilege('authenticated',
  'public.edit_irrigation_schedule_with_routing(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)',
  'EXECUTE'), 'legacy single-valve schedule editing cannot bypass preparation');

insert into auth.users (id, email, email_confirmed_at) values
  ('23000000-0000-0000-0000-000000000001', 'atomic023-owner@example.test', pg_catalog.now()),
  ('23000000-0000-0000-0000-000000000002', 'atomic023-operator@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('33000000-0000-0000-0000-000000000001', 'Atomic Preparation Farm', 'Europe/Athens', 'GR',
   '23000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('43000000-0000-0000-0000-000000000001',
   '33000000-0000-0000-0000-000000000001',
   '23000000-0000-0000-0000-000000000001',
   '23000000-0000-0000-0000-000000000001'),
  ('43000000-0000-0000-0000-000000000002',
   '33000000-0000-0000-0000-000000000001',
   '23000000-0000-0000-0000-000000000002',
   '23000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('43000000-0000-0000-0000-000000000001', 'owner', '23000000-0000-0000-0000-000000000001'),
  ('43000000-0000-0000-0000-000000000002', 'operator', '23000000-0000-0000-0000-000000000001');

insert into public.pump_stations (id, farm_id, name) values
  ('53000000-0000-0000-0000-000000000001',
   '33000000-0000-0000-0000-000000000001', 'Atomic Station');

insert into public.fields (id, farm_id, station_id, name) values
  ('63000000-0000-0000-0000-000000000001',
   '33000000-0000-0000-0000-000000000001',
   '53000000-0000-0000-0000-000000000001', 'Atomic Field');

insert into public.junctions (
  id, farm_id, station_id, name, created_by, updated_by
) values
  ('73000000-0000-0000-0000-000000000001',
   '33000000-0000-0000-0000-000000000001',
   '53000000-0000-0000-0000-000000000001', 'Valve One',
   '23000000-0000-0000-0000-000000000001',
   '23000000-0000-0000-0000-000000000001'),
  ('73000000-0000-0000-0000-000000000002',
   '33000000-0000-0000-0000-000000000001',
   '53000000-0000-0000-0000-000000000001', 'Valve Two',
   '23000000-0000-0000-0000-000000000001',
   '23000000-0000-0000-0000-000000000001');

insert into public.junction_field_links (
  id, farm_id, station_id, junction_id, field_id, attached_by
) values
  ('83000000-0000-0000-0000-000000000001',
   '33000000-0000-0000-0000-000000000001',
   '53000000-0000-0000-0000-000000000001',
   '73000000-0000-0000-0000-000000000001',
   '63000000-0000-0000-0000-000000000001',
   '23000000-0000-0000-0000-000000000001'),
  ('83000000-0000-0000-0000-000000000002',
   '33000000-0000-0000-0000-000000000001',
   '53000000-0000-0000-0000-000000000001',
   '73000000-0000-0000-0000-000000000002',
   '63000000-0000-0000-0000-000000000001',
   '23000000-0000-0000-0000-000000000001');

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '23000000-0000-0000-0000-000000000002', true);

select throws_ok(
  $$select public.create_irrigation_schedule_with_preparation(
    '33000000-0000-0000-0000-000000000001',
    '53000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    pg_catalog.now() + interval '1 hour', 1800, false,
    'atomic rollback on incomplete valve list',
    '93000000-0000-0000-0000-000000000001',
    array['73000000-0000-0000-0000-000000000001'::uuid],
    'none', 'incomplete valve set'
  )$$,
  '40001', 'field_preparation_valve_set_changed_refresh_and_confirm',
  'schedule creation rejects an incomplete preparation set'
);

select is((select count(*)::integer from public.irrigation_schedules
  where farm_id = '33000000-0000-0000-0000-000000000001'),
  0, 'failed preparation rolls back schedule creation');

select is((select count(*)::integer from public.irrigation_schedule_versions
  where farm_id = '33000000-0000-0000-0000-000000000001'),
  0, 'failed preparation rolls back immutable schedule version creation');

select is((select count(*)::integer from public.field_preparation_acknowledgements
  where farm_id = '33000000-0000-0000-0000-000000000001'),
  0, 'failed preparation leaves no acknowledgement');

select lives_ok(
  $$select public.create_irrigation_schedule_with_preparation(
    '33000000-0000-0000-0000-000000000001',
    '53000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    pg_catalog.now() + interval '1 hour', 1800, false,
    'atomic schedule creation with full preparation',
    '93000000-0000-0000-0000-000000000002',
    array['73000000-0000-0000-0000-000000000001'::uuid,'73000000-0000-0000-0000-000000000002'::uuid],
    'none', 'Both valves physically prepared for this occurrence'
  )$$,
  'valid schedule creation and current valve-inventory validation commit together'
);

select is((select count(*)::integer from public.field_preparation_acknowledgements
  where farm_id = '33000000-0000-0000-0000-000000000001'),
  0, 'successful schedule creation does not attest physical preparation before the occurrence is due');

reset role;
update public.junction_field_links
set detached_at = pg_catalog.clock_timestamp(),
    detached_by = '23000000-0000-0000-0000-000000000002'
where id = '83000000-0000-0000-0000-000000000002';

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '23000000-0000-0000-0000-000000000002', true);

select throws_ok(
  $$select public.edit_irrigation_schedule_with_preparation(
    '33000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where farm_id = '33000000-0000-0000-0000-000000000001'),
    '53000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    pg_catalog.now() + interval '2 hours', 1800, false,
    'edit with stale valve list',
    '93000000-0000-0000-0000-000000000003',
    array['73000000-0000-0000-0000-000000000001'::uuid,'73000000-0000-0000-0000-000000000002'::uuid],
    'none', 'Old two-valve preparation snapshot'
  )$$,
  '40001', 'field_preparation_valve_set_changed_refresh_and_confirm',
  'schedule edit rejects an attachment set that changed since the schedule was created'
);

select is((select version from public.irrigation_schedules
  where farm_id = '33000000-0000-0000-0000-000000000001'),
  1, 'failed schedule edit rolls back the new schedule version');

select is((select count(*)::integer from public.field_preparation_acknowledgements
  where farm_id = '33000000-0000-0000-0000-000000000001'),
  0, 'failed schedule edit leaves the acknowledgement history empty');

select lives_ok(
  $$select public.edit_irrigation_schedule_with_preparation(
    '33000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where farm_id = '33000000-0000-0000-0000-000000000001'),
    '53000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    pg_catalog.now() + interval '2 hours', 1800, false,
    'edit with current valve list',
    '93000000-0000-0000-0000-000000000004',
    array['73000000-0000-0000-0000-000000000001'::uuid],
    'none', 'Current one-valve inventory validated; physical preparation is deferred until due'
  )$$,
  'schedule edit succeeds when the operator submits the current complete valve inventory'
);

select is((select version from public.irrigation_schedules
  where farm_id = '33000000-0000-0000-0000-000000000001'),
  2, 'successful schedule edit creates the next immutable version');

select is((select count(*)::integer from public.field_preparation_acknowledgements
  where farm_id = '33000000-0000-0000-0000-000000000001'),
  0, 'successful schedule edit does not create a physical acknowledgement before the occurrence is due');

select is((select count(*)::integer
  from public.field_preparation_acknowledgements
  where schedule_version_id = (
    select id from public.irrigation_schedule_versions
    where schedule_id = (
      select id from public.irrigation_schedules
      where farm_id = '33000000-0000-0000-0000-000000000001'
    ) and version = 2
  )), 0, 'the new schedule version has no preparation acknowledgement until it is due');

reset role;

select * from finish();
rollback;
