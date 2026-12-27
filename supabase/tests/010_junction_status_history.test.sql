begin;

select no_plan();

-- Structural contract.
select has_table('public', 'station_field_junctions',
  'station/field junction catalogue exists');
select has_table('public', 'junction_status_history',
  'junction status history exists');
select has_index('public', 'station_field_junctions',
  'station_field_junctions_one_active_per_station_field_uidx',
  'only one active catalogue generation exists per farm/station/field pair');
select has_index('public', 'station_field_junctions',
  'station_field_junctions_one_active_on_per_station_uidx',
  'only one active junction per station can be reported ON');
select has_index('public', 'junction_status_history',
  'junction_status_history_junction_time_idx',
  'junction history is indexed by junction and change time');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.station_field_junctions'::pg_catalog.regclass),
  'junction catalogue has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.junction_status_history'::pg_catalog.regclass),
  'junction history has RLS enabled');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'station_field_junctions'
    and policyname = 'station_field_junctions_select_farm_members'
), 'junction catalogue reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'junction_status_history'
    and policyname = 'junction_status_history_select_farm_members'
), 'junction history reads use canonical farm.read permission');

select ok(has_column_privilege('authenticated',
  'public.station_field_junctions', 'reported_status', 'SELECT'),
  'farm members can read reported junction status');
select ok(has_column_privilege('authenticated',
  'public.junction_status_history', 'changed_by', 'SELECT'),
  'farm members can read junction change attribution');

select ok(not has_table_privilege('authenticated',
  'public.station_field_junctions', 'INSERT'),
  'authenticated users cannot directly insert junctions');
select ok(not has_table_privilege('authenticated',
  'public.station_field_junctions', 'UPDATE'),
  'authenticated users cannot directly update junctions');
select ok(not has_table_privilege('authenticated',
  'public.station_field_junctions', 'DELETE'),
  'authenticated users cannot directly delete junctions');
select ok(not has_table_privilege('authenticated',
  'public.junction_status_history', 'INSERT'),
  'authenticated users cannot directly append junction history');
select ok(not has_table_privilege('authenticated',
  'public.junction_status_history', 'UPDATE'),
  'authenticated users cannot rewrite junction history');
select ok(not has_table_privilege('authenticated',
  'public.junction_status_history', 'DELETE'),
  'authenticated users cannot delete junction history');

select ok(not has_table_privilege('service_role',
  'public.station_field_junctions', 'INSERT'),
  'service role has no direct junction catalogue write');
select ok(not has_table_privilege('service_role',
  'public.station_field_junctions', 'UPDATE'),
  'service role has no direct junction status update');
select ok(not has_table_privilege('service_role',
  'public.junction_status_history', 'INSERT'),
  'service role has no direct junction history append');
select ok(not has_table_privilege('service_role',
  'public.junction_status_history', 'UPDATE'),
  'service role cannot rewrite junction history');

select ok(not has_table_privilege('anon',
  'public.station_field_junctions', 'SELECT'),
  'anonymous users cannot read junctions');
select ok(not has_table_privilege('anon',
  'public.junction_status_history', 'SELECT'),
  'anonymous users cannot read junction history');

select ok(has_function_privilege('authenticated',
  'public.create_station_field_junction(uuid,uuid,uuid,text)', 'EXECUTE'),
  'authenticated users can invoke the narrow junction creation RPC');
select ok(has_function_privilege('authenticated',
  'public.set_station_field_junction_status(uuid,text,boolean,text)', 'EXECUTE'),
  'authenticated users can invoke the junction status RPC');
select ok(has_function_privilege('authenticated',
  'public.retire_station_field_junction(uuid,text)', 'EXECUTE'),
  'authenticated users can invoke the junction retirement RPC');
select ok(not has_function_privilege('anon',
  'public.create_station_field_junction(uuid,uuid,uuid,text)', 'EXECUTE'),
  'anonymous users cannot invoke junction creation');
select ok(not has_function_privilege('service_role',
  'public.set_station_field_junction_status(uuid,text,boolean,text)', 'EXECUTE'),
  'service role cannot impersonate a human junction status change');

select ok((
  select prosecdef
  from pg_catalog.pg_proc
  where oid = 'public.set_station_field_junction_status(uuid,text,boolean,text)'::pg_catalog.regprocedure
), 'junction status mutation is a security-definer transaction');

-- Synthetic farm/member fixtures.
insert into auth.users (id, email, email_confirmed_at) values
  ('13000000-0000-0000-0000-000000000001', 'junction-owner@example.test', pg_catalog.now()),
  ('13000000-0000-0000-0000-000000000002', 'junction-manager@example.test', pg_catalog.now()),
  ('13000000-0000-0000-0000-000000000003', 'junction-operator@example.test', pg_catalog.now()),
  ('13000000-0000-0000-0000-000000000004', 'junction-viewer@example.test', pg_catalog.now()),
  ('23000000-0000-0000-0000-000000000001', 'junction-other@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('33000000-0000-0000-0000-000000000001', 'Junction Farm Alpha', 'Europe/Athens', 'GR',
   '13000000-0000-0000-0000-000000000001'),
  ('33000000-0000-0000-0000-000000000002', 'Junction Farm Beta', 'Europe/Athens', 'GR',
   '23000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('43000000-0000-0000-0000-000000000001', '33000000-0000-0000-0000-000000000001',
   '13000000-0000-0000-0000-000000000001', '13000000-0000-0000-0000-000000000001'),
  ('43000000-0000-0000-0000-000000000002', '33000000-0000-0000-0000-000000000001',
   '13000000-0000-0000-0000-000000000002', '13000000-0000-0000-0000-000000000001'),
  ('43000000-0000-0000-0000-000000000003', '33000000-0000-0000-0000-000000000001',
   '13000000-0000-0000-0000-000000000003', '13000000-0000-0000-0000-000000000001'),
  ('43000000-0000-0000-0000-000000000004', '33000000-0000-0000-0000-000000000001',
   '13000000-0000-0000-0000-000000000004', '13000000-0000-0000-0000-000000000001'),
  ('43000000-0000-0000-0000-000000000005', '33000000-0000-0000-0000-000000000002',
   '23000000-0000-0000-0000-000000000001', '23000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('43000000-0000-0000-0000-000000000001', 'owner', '13000000-0000-0000-0000-000000000001'),
  ('43000000-0000-0000-0000-000000000002', 'manager', '13000000-0000-0000-0000-000000000001'),
  ('43000000-0000-0000-0000-000000000003', 'operator', '13000000-0000-0000-0000-000000000001'),
  ('43000000-0000-0000-0000-000000000004', 'viewer', '13000000-0000-0000-0000-000000000001'),
  ('43000000-0000-0000-0000-000000000005', 'owner', '23000000-0000-0000-0000-000000000001'),
  -- This account is Owner + Manager: ownership does not imply Manager rights.
  ('43000000-0000-0000-0000-000000000005', 'manager', '23000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name) values
  ('53000000-0000-0000-0000-000000000001', '33000000-0000-0000-0000-000000000001', 'North Field'),
  ('53000000-0000-0000-0000-000000000002', '33000000-0000-0000-0000-000000000001', 'South Field'),
  ('53000000-0000-0000-0000-000000000003', '33000000-0000-0000-0000-000000000001', 'Orchard'),
  ('53000000-0000-0000-0000-000000000004', '33000000-0000-0000-0000-000000000002', 'Other Farm Field');

insert into public.pump_stations (id, farm_id, name) values
  ('63000000-0000-0000-0000-000000000001', '33000000-0000-0000-0000-000000000001', 'Main Station'),
  ('63000000-0000-0000-0000-000000000002', '33000000-0000-0000-0000-000000000001', 'Second Station'),
  ('63000000-0000-0000-0000-000000000003', '33000000-0000-0000-0000-000000000002', 'Other Farm Station');

create temporary table junction_test_ids (
  label text primary key,
  junction_id uuid not null
);

-- Owner and Manager may create the physical catalogue; Operator may not.
select pg_catalog.set_config('request.jwt.claim.sub',
  '13000000-0000-0000-0000-000000000003', true);
select throws_ok(
  $$select public.create_station_field_junction(
    '33000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    '53000000-0000-0000-0000-000000000001'
  )$$,
  '42501', 'permission_denied',
  'Operator cannot administer the physical junction catalogue'
);

select pg_catalog.set_config('request.jwt.claim.sub',
  '13000000-0000-0000-0000-000000000002', true);
select lives_ok(
  $$insert into junction_test_ids values (
    'north', public.create_station_field_junction(
      '33000000-0000-0000-0000-000000000001',
      '63000000-0000-0000-0000-000000000001',
      '53000000-0000-0000-0000-000000000001',
      'Initial catalogue record'
    )
  )$$,
  'Manager can create a junction catalogue record'
);
select lives_ok(
  $$insert into junction_test_ids values (
    'south', public.create_station_field_junction(
      '33000000-0000-0000-0000-000000000001',
      '63000000-0000-0000-0000-000000000001',
      '53000000-0000-0000-0000-000000000002'
    )
  )$$,
  'Manager can create a second field junction at the same station'
);
select lives_ok(
  $$insert into junction_test_ids values (
    'orchard', public.create_station_field_junction(
      '33000000-0000-0000-0000-000000000001',
      '63000000-0000-0000-0000-000000000001',
      '53000000-0000-0000-0000-000000000003'
    )
  )$$,
  'a station can have a junction for another field'
);

select pg_catalog.set_config('request.jwt.claim.sub',
  '23000000-0000-0000-0000-000000000001', true);
select lives_ok(
  $$insert into junction_test_ids values (
    'other_farm', public.create_station_field_junction(
      '33000000-0000-0000-0000-000000000002',
      '63000000-0000-0000-0000-000000000003',
      '53000000-0000-0000-0000-000000000004'
    )
  )$$,
  'a separate farm can maintain its own junction catalogue'
);

select pg_catalog.set_config('request.jwt.claim.sub',
  '13000000-0000-0000-0000-000000000002', true);
select is(
  (select j.reported_status from public.station_field_junctions j
   join junction_test_ids i on i.junction_id = j.id where i.label = 'north'),
  'unknown',
  'new junction indicators start unknown'
);
select is(
  (select count(*)::integer from public.junction_status_history h
   join junction_test_ids i on i.junction_id = h.junction_id
   where i.label = 'north' and h.previous_status is null and h.new_status = 'unknown'),
  1,
  'initial unknown state is recorded in history'
);
select is(
  (select h.changed_by from public.junction_status_history h
   join junction_test_ids i on i.junction_id = h.junction_id where i.label = 'north'),
  '13000000-0000-0000-0000-000000000002'::uuid,
  'initial history attributes the creating Manager'
);

select throws_ok(
  $$select public.create_station_field_junction(
    '33000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    '53000000-0000-0000-0000-000000000001'
  )$$,
  '23505', null,
  'duplicate station/field junction catalogue rows are rejected'
);
select throws_ok(
  $$select public.create_station_field_junction(
    '33000000-0000-0000-0000-000000000001',
    '63000000-0000-0000-0000-000000000001',
    '53000000-0000-0000-0000-000000000004'
  )$$,
  'P0001', 'field_not_active_in_farm',
  'a junction cannot connect a station to a field in another farm'
);

-- Operators can maintain the reported operational indicator.
select pg_catalog.set_config('request.jwt.claim.sub',
  '13000000-0000-0000-0000-000000000003', true);
select lives_ok(
  $$select public.set_station_field_junction_status(
    (select junction_id from junction_test_ids where label = 'north'), 'off'
  )$$,
  'Operator can update a reported junction indicator'
);
select is(
  (select h.previous_status from public.junction_status_history h
   join junction_test_ids i on i.junction_id = h.junction_id
   where i.label = 'north' and h.previous_status = 'unknown' and h.new_status = 'off'
   order by h.changed_at desc limit 1),
  'unknown',
  'status history records the previous reported state'
);
select is(
  (select h.changed_by from public.junction_status_history h
   join junction_test_ids i on i.junction_id = h.junction_id
   where i.label = 'north' and h.new_status = 'off'
   order by h.changed_at desc limit 1),
  '13000000-0000-0000-0000-000000000003'::uuid,
  'status history records the authenticated Operator'
);

select lives_ok(
  $$select public.set_station_field_junction_status(
    (select junction_id from junction_test_ids where label = 'north'), 'on'
  )$$,
  'first ON indicator at a station does not need a displacement confirmation'
);
select throws_ok(
  $$select public.set_station_field_junction_status(
    (select junction_id from junction_test_ids where label = 'south'), 'on'
  )$$,
  'P0001', 'confirmation_required_other_junctions_will_be_marked_off',
  'marking another junction ON requires explicit confirmation'
);

select lives_ok(
  $$select public.set_station_field_junction_status(
    (select junction_id from junction_test_ids where label = 'south'),
    'on', true, 'Switching the reported route'
  )$$,
  'confirmed ON transition succeeds'
);
select is(
  (select j.reported_status from public.station_field_junctions j
   join junction_test_ids i on i.junction_id = j.id where i.label = 'north'),
  'off',
  'confirmed ON transition marks the other active junction OFF'
);
select is(
  (select j.reported_status from public.station_field_junctions j
   join junction_test_ids i on i.junction_id = j.id where i.label = 'south'),
  'on',
  'confirmed ON transition marks the selected junction ON'
);
select is(
  (select count(*)::integer
   from public.junction_status_history h
   where h.change_batch_id = (
     select h2.change_batch_id
     from public.junction_status_history h2
     join junction_test_ids i on i.junction_id = h2.junction_id
     where i.label = 'south' and h2.new_status = 'on'
     order by h2.changed_at desc limit 1
   )),
  2,
  'the selected ON and automatic OFF history entries share one batch'
);
select is(
  (select count(*)::integer
   from public.junction_status_history h
   join junction_test_ids i on i.junction_id = h.junction_id
   where i.label = 'north' and h.previous_status = 'on' and h.new_status = 'off'),
  1,
  'the automatic OFF transition is recorded in history'
);
select is(
  (select count(*)::integer from public.junction_status_history h
   join junction_test_ids i on i.junction_id = h.junction_id where i.label = 'south'),
  2,
  'the selected junction has its initial and ON history entries'
);

-- A no-op status request must not manufacture another history event.
select lives_ok(
  $$select public.set_station_field_junction_status(
    (select junction_id from junction_test_ids where label = 'south'), 'on'
  )$$,
  'repeating the current ON status is idempotent'
);
select is(
  (select count(*)::integer from public.junction_status_history h
   join junction_test_ids i on i.junction_id = h.junction_id where i.label = 'south'),
  2,
  'idempotent status request does not append duplicate history'
);

select throws_ok(
  $$select public.set_station_field_junction_status(
    (select junction_id from junction_test_ids where label = 'south'), 'open'
  )$$,
  '22023', 'invalid_reported_status',
  'unsupported status values are rejected'
);

-- Owner without Manager/Operator does not gain routine irrigation authority.
select pg_catalog.set_config('request.jwt.claim.sub',
  '13000000-0000-0000-0000-000000000001', true);
select throws_ok(
  $$select public.set_station_field_junction_status(
    (select junction_id from junction_test_ids where label = 'orchard'), 'off'
  )$$,
  '42501', 'permission_denied',
  'Owner without Manager or Operator cannot change operational junction status'
);

-- Viewer can read but cannot mutate the indicator.
select pg_catalog.set_config('request.jwt.claim.sub',
  '13000000-0000-0000-0000-000000000004', true);
select throws_ok(
  $$select public.set_station_field_junction_status(
    (select junction_id from junction_test_ids where label = 'orchard'), 'off'
  )$$,
  '42501', 'permission_denied',
  'Viewer cannot change junction status'
);

-- Manager retires a junction; the last reported state is preserved.
select pg_catalog.set_config('request.jwt.claim.sub',
  '13000000-0000-0000-0000-000000000002', true);
select is(
  public.retire_station_field_junction(
    (select junction_id from junction_test_ids where label = 'south'),
    'Physical junction removed'
  ),
  true,
  'Manager can retire a physical junction'
);
select is(
  (select j.reported_status from public.station_field_junctions j
   join junction_test_ids i on i.junction_id = j.id where i.label = 'south'),
  'on',
  'retirement preserves the last reported indicator for historical context'
);
select is(
  (select count(*)::integer from public.station_field_junctions j
   join junction_test_ids i on i.junction_id = j.id
   where i.label = 'south' and j.retired_at is not null
     and j.retired_by = '13000000-0000-0000-0000-000000000002'::uuid
     and j.retirement_reason = 'Physical junction removed'),
  1,
  'retirement records actor, timestamp and reason'
);
select is(
  public.retire_station_field_junction(
    (select junction_id from junction_test_ids where label = 'south')
  ),
  false,
  'retiring an already retired junction is idempotent'
);
select throws_ok(
  $$select public.set_station_field_junction_status(
    (select junction_id from junction_test_ids where label = 'south'), 'off'
  )$$,
  'P0001', 'junction_retired',
  'retired junction cannot have its status changed'
);

select throws_ok(
  $$update public.station_field_junctions
    set reported_status = 'off'
    where id = (select junction_id from junction_test_ids where label = 'south')$$,
  '23514', 'retired_junction_is_immutable',
  'retired junction status is immutable even to a privileged database writer'
);

-- A replacement physical connection is a new active generation; the retired row remains historical.
select lives_ok(
  $$insert into junction_test_ids values (
    'south_replacement', public.create_station_field_junction(
      '33000000-0000-0000-0000-000000000001',
      '63000000-0000-0000-0000-000000000001',
      '53000000-0000-0000-0000-000000000002',
      'Replacement physical junction'
    )
  )$$,
  'a retired physical junction can be replaced by a new catalogue generation'
);
select is((
  select count(*)::integer
  from public.station_field_junctions
  where farm_id = '33000000-0000-0000-0000-000000000001'
    and station_id = '63000000-0000-0000-0000-000000000001'
    and field_id = '53000000-0000-0000-0000-000000000002'
    and retired_at is null
), 1, 'only one active generation remains for the replaced physical pair');
select is((
  select j.reported_status
  from public.station_field_junctions j
  join junction_test_ids i on i.junction_id = j.id
  where i.label = 'south_replacement'
), 'unknown', 'replacement junction starts with an unknown reported indicator');
select is((
  select count(*)::integer
  from public.junction_status_history h
  join junction_test_ids i on i.junction_id = h.junction_id
  where i.label = 'south_replacement'
), 1, 'replacement generation receives its own initial history row');

-- Once the old ON junction is retired, another active junction may be ON.
select lives_ok(
  $$select public.set_station_field_junction_status(
    (select junction_id from junction_test_ids where label = 'north'), 'on'
  )$$,
  'retiring the previous ON junction releases the active station indicator'
);

-- RLS keeps both catalogue and history farm-scoped.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '13000000-0000-0000-0000-000000000003', true);
select is((select count(*)::integer from public.station_field_junctions), 4,
  'Operator sees only junctions in the active farm');
select is((select count(*)::integer from public.junction_status_history), 9,
  'Operator sees junction history in the active farm only');

select pg_catalog.set_config('request.jwt.claim.sub',
  '13000000-0000-0000-0000-000000000004', true);
select is((select count(*)::integer from public.station_field_junctions), 4,
  'Viewer can read junction catalogue');
select is((select count(*)::integer from public.junction_status_history), 9,
  'Viewer can read junction history');

select pg_catalog.set_config('request.jwt.claim.sub',
  '23000000-0000-0000-0000-000000000001', true);
select is((select count(*)::integer from public.station_field_junctions), 1,
  'another farm sees only its own junction catalogue');
select is((select count(*)::integer from public.junction_status_history), 1,
  'another farm sees only its own junction history');

select throws_ok(
  $$insert into public.station_field_junctions
    (farm_id, station_id, field_id, created_by, updated_by)
    values ('33000000-0000-0000-0000-000000000001',
      '63000000-0000-0000-0000-000000000001',
      '53000000-0000-0000-0000-000000000001',
      '13000000-0000-0000-0000-000000000003',
      '13000000-0000-0000-0000-000000000003')$$,
  '42501', null,
  'authenticated users cannot bypass the junction creation RPC'
);

select throws_ok(
  $$update public.junction_status_history
    set reason = 'tampered'$$,
  '42501', null,
  'authenticated users cannot rewrite junction history'
);

reset role;

-- The partial unique index remains a final guard if a trusted write path is faulty.
select throws_ok(
  $$update public.station_field_junctions
    set reported_status = 'on'
    where id = (select junction_id from junction_test_ids where label = 'orchard')$$,
  '23505', null,
  'database rejects two active ON indicators at one station'
);

select * from finish();
rollback;
