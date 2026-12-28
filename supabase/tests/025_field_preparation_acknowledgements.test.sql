begin;

select plan(8);

insert into auth.users (id,email,email_confirmed_at) values
 ('13000000-0000-0000-0000-000000000001','prep-owner@example.test',now()),
 ('13000000-0000-0000-0000-000000000002','prep-manager@example.test',now());

insert into public.farms (id,name,timezone,country_code,created_by) values
 ('33000000-0000-0000-0000-000000000001','Preparation Farm','Europe/Athens','GR','13000000-0000-0000-0000-000000000001');

insert into public.farm_members (id,farm_id,user_id,created_by) values
 ('43000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000002','33000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id,role,assigned_by) values
 ('43000000-0000-0000-0000-000000000001','owner','13000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000002','manager','13000000-0000-0000-0000-000000000001');

insert into public.fields (id,farm_id,name)
values ('63000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000001','Preparation Field');

insert into public.pump_stations (id,farm_id,name)
values ('73000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000001','Preparation Station');

set local role authenticated;
select set_config('request.jwt.claim.sub','13000000-0000-0000-0000-000000000002',true);

select set_config('test.prep_junction_one',public.create_farm_junction(
 '33000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000001','North valve',null)::text,true);
select set_config('test.prep_junction_two',public.create_farm_junction(
 '33000000-0000-0000-0000-000000000001','73000000-0000-0000-0000-000000000001','South valve',null)::text,true);

select public.attach_junction_to_field(
 '33000000-0000-0000-0000-000000000001',
 current_setting('test.prep_junction_one')::uuid,
 '63000000-0000-0000-0000-000000000001','test attachment');
select public.attach_junction_to_field(
 '33000000-0000-0000-0000-000000000001',
 current_setting('test.prep_junction_two')::uuid,
 '63000000-0000-0000-0000-000000000001','test attachment');

reset role;

select ok(not has_function_privilege('authenticated',
  'public.assert_field_preparation_snapshot(uuid,uuid,uuid,uuid[])','EXECUTE'),
  'clients cannot invoke the internal snapshot assertion directly');
select ok(not has_table_privilege('authenticated',
  'public.field_preparation_acknowledgements','INSERT'),
  'clients cannot insert preparation acknowledgements directly');
select ok(not has_table_privilege('authenticated',
  'public.field_preparation_acknowledgements','UPDATE'),
  'clients cannot update preparation acknowledgements directly');
select ok(not has_table_privilege('authenticated',
  'public.field_preparation_acknowledgements','DELETE'),
  'clients cannot delete preparation acknowledgements directly');

select is(
  jsonb_array_length(public.assert_field_preparation_snapshot(
    '33000000-0000-0000-0000-000000000001',
    '73000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    array[
      current_setting('test.prep_junction_two')::uuid,
      current_setting('test.prep_junction_one')::uuid
    ]
  )), 2, 'the exact complete valve set is accepted regardless of input order');

select throws_ok(
  $$select public.assert_field_preparation_snapshot(
    '33000000-0000-0000-0000-000000000001',
    '73000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    array[current_setting('test.prep_junction_one')::uuid]
  )$$,
  '40001','field_preparation_valve_set_changed_refresh_and_confirm',
  'an incomplete valve set is rejected');

select throws_ok(
  $$select public.assert_field_preparation_snapshot(
    '33000000-0000-0000-0000-000000000001',
    '73000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    array[
      current_setting('test.prep_junction_one')::uuid,
      current_setting('test.prep_junction_two')::uuid,
      current_setting('test.prep_junction_two')::uuid
    ]
  )$$,
  '22023','field_preparation_valves_must_be_unique',
  'duplicate valve IDs are rejected');

select throws_ok(
  $$select public.assert_field_preparation_snapshot(
    '33000000-0000-0000-0000-000000000001',
    '73000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    array[]::uuid[]
  )$$,
  '22023','field_preparation_valves_required',
  'an empty acknowledgement is rejected');

select * from finish();
rollback;
