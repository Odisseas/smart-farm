begin;

select no_plan();

select has_table('public', 'irrigation_schedule_action_requests',
  'schedule mutation idempotency records exist');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.irrigation_schedule_action_requests'::pg_catalog.regclass),
  'schedule action idempotency records have RLS enabled');
select ok(not has_table_privilege('authenticated',
  'public.irrigation_schedule_action_requests', 'SELECT'),
  'clients cannot read schedule idempotency records');
select ok(not has_column_privilege('authenticated',
  'public.irrigation_schedules', 'claim_token', 'SELECT'),
  'scheduler claim capabilities are not readable by farm clients');
select ok(not has_table_privilege('authenticated',
  'public.irrigation_schedule_action_requests', 'INSERT'),
  'clients cannot directly write schedule idempotency records');
select ok(not has_table_privilege('service_role',
  'public.irrigation_schedule_action_requests', 'INSERT'),
  'service role cannot directly write schedule idempotency records');

select ok(has_function_privilege('authenticated',
  'public.create_irrigation_schedule(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid)',
  'EXECUTE'), 'authenticated users can invoke the guarded schedule creation RPC');
select ok(has_function_privilege('authenticated',
  'public.edit_irrigation_schedule(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid)',
  'EXECUTE'), 'authenticated users can invoke the guarded schedule edit RPC');
select ok(has_function_privilege('authenticated',
  'public.cancel_irrigation_schedule(uuid,uuid,text,uuid)',
  'EXECUTE'), 'authenticated users can invoke the guarded schedule cancellation RPC');
select ok(has_function_privilege('authenticated',
  'public.acknowledge_scheduled_routing(uuid,uuid,uuid,text)',
  'EXECUTE'), 'authenticated users can invoke the guarded scheduled routing acknowledgement RPC');
select ok(not has_function_privilege('authenticated',
  'public.claim_due_irrigation_schedules(integer,integer)',
  'EXECUTE'), 'authenticated users cannot claim scheduler work');
select ok(has_function_privilege('service_role',
  'public.claim_due_irrigation_schedules(integer,integer)',
  'EXECUTE'), 'only the trusted service role can claim scheduler work');
select ok(has_function_privilege('service_role',
  'public.release_expired_irrigation_schedule_claims(integer)',
  'EXECUTE'), 'only the trusted service role can release expired scheduler claims');

-- Two roles in one farm and a separate tenant.
insert into auth.users (id, email, email_confirmed_at) values
  ('16000000-0000-0000-0000-000000000001', 'schedule016-owner@example.test', pg_catalog.now()),
  ('16000000-0000-0000-0000-000000000002', 'schedule016-operator@example.test', pg_catalog.now()),
  ('16000000-0000-0000-0000-000000000003', 'schedule016-viewer@example.test', pg_catalog.now()),
  ('26000000-0000-0000-0000-000000000001', 'schedule016-other@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('36000000-0000-0000-0000-000000000001', 'Schedule RPC Farm', 'Europe/Athens', 'GR',
   '16000000-0000-0000-0000-000000000001'),
  ('36000000-0000-0000-0000-000000000002', 'Schedule RPC Other Farm', 'Europe/Athens', 'GR',
   '26000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('46000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000002', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000003', '36000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000003', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000004', '36000000-0000-0000-0000-000000000002',
   '26000000-0000-0000-0000-000000000001', '26000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('46000000-0000-0000-0000-000000000001', 'owner', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000002', 'operator', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000003', 'viewer', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000004', 'owner', '26000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name) values
  ('66000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001', 'RPC Field'),
  ('66000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000001', 'Unassigned Field');

insert into public.pump_stations (id, farm_id, name) values
  ('76000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001', 'RPC Station');

insert into public.field_station_assignments (
  id, farm_id, field_id, station_id, assignment_type, starts_at, created_by
) values (
  '86000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '66000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  'usual', pg_catalog.now() - interval '2 days',
  '16000000-0000-0000-0000-000000000001'
);

insert into public.station_field_junctions (
  id, farm_id, station_id, field_id, reported_status, created_by, updated_by
) values (
  'b6000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  '66000000-0000-0000-0000-000000000001',
  'on', '16000000-0000-0000-0000-000000000001',
  '16000000-0000-0000-0000-000000000001'
);

-- Owner without Manager does not silently inherit Operator schedule permissions.
select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000001', true);
set local role authenticated;
select throws_ok(
  $$select public.create_irrigation_schedule(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() + interval '1 hour', 1800, false,
    'owner without operator role', 'a6000000-0000-0000-0000-000000000001'
  )$$,
  '42501', 'insufficient_farm_permissions',
  'Owner without Manager or Operator cannot create an irrigation schedule'
);
reset role;

-- Viewer cannot create; Operator can create and acknowledge.
select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000003', true);
set local role authenticated;
select throws_ok(
  $$select public.create_irrigation_schedule(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() - interval '1 minute', 3600, false,
    'viewer attempt', 'a6000000-0000-0000-0000-000000000002'
  )$$,
  '42501', 'insufficient_farm_permissions',
  'Viewer cannot create an irrigation schedule'
);
reset role;

select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000002', true);
set local role authenticated;

select lives_ok(
  $$select public.create_irrigation_schedule(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() - interval '1 minute', 3600, false,
    'first schedule', 'a6000000-0000-0000-0000-000000000003'
  )$$,
  'Operator creates a schedule for the field effective station assignment'
);

select is((
  select count(*)::integer from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 1, 'schedule creation writes one schedule');

select is((
  select count(*)::integer from public.irrigation_schedule_versions
  where schedule_id = (
    select id from public.irrigation_schedules
    where created_by = '16000000-0000-0000-0000-000000000002'
  )
), 1, 'schedule creation writes the first immutable version');

select is(
  public.create_irrigation_schedule(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() - interval '1 minute', 3600, false,
    'retry with same key', 'a6000000-0000-0000-0000-000000000003'
  ),
  (select id from public.irrigation_schedules
   where created_by = '16000000-0000-0000-0000-000000000002'),
  'schedule creation is idempotent for a repeated actor/key'
);

select throws_ok(
  $$select public.create_irrigation_schedule(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000002',
    pg_catalog.now() + interval '1 hour', 1800, false,
    'wrong assignment', 'a6000000-0000-0000-0000-000000000004'
  )$$,
  '23514', 'schedule_station_does_not_match_effective_field_assignment',
  'schedule cannot target a station that is not the field effective assignment'
);

select lives_ok(
  $$select public.acknowledge_scheduled_routing(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    'b6000000-0000-0000-0000-000000000001',
    'I checked the destination route'
  )$$,
  'Operator explicitly acknowledges the exact active ON junction for this schedule version'
);

select lives_ok(
  $$select public.acknowledge_scheduled_routing(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    'b6000000-0000-0000-0000-000000000001',
    'Retry with the unchanged junction snapshot'
  )$$,
  'repeating the same routing acknowledgement snapshot is idempotent'
);

select is((
  select count(*)::integer from public.routing_acknowledgements
  where schedule_id = (
    select id from public.irrigation_schedules
    where created_by = '16000000-0000-0000-0000-000000000002'
  ) and acknowledgement_type = 'scheduled_start'
), 1, 'scheduled routing acknowledgement is stored once');

reset role;

-- The trusted scheduler holds the due schedule because the station has no
-- explicit safety profile; an acknowledgement alone never bypasses safety.
set local role service_role;
select lives_ok(
  $$select * from public.claim_due_irrigation_schedules(10, 60)$$,
  'trusted scheduler can process due schedules'
);
reset role;

select is((
  select status from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'held', 'scheduler holds a due schedule when the station safety profile is missing');

select is((
  select hold_reason from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'station_safety_profile_missing',
  'scheduler records the specific missing safety profile reason');

-- Explicit Start now creates a fresh immutable version and a new routing ack.
select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000002', true);
set local role authenticated;
select lives_ok(
  $$select public.resolve_held_irrigation_schedule(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    'start_now', null, null, null,
    'b6000000-0000-0000-0000-000000000001',
    'Operator explicitly chose Start now and confirmed routing',
    'a6000000-0000-0000-0000-000000000005'
  )$$,
  'held schedule can be explicitly resolved with Start now and a fresh route acknowledgement'
);

select is((
  select status from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'pending', 'Start now returns the occurrence to pending for trusted revalidation');

select is((
  select version from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 2, 'Start now creates a new immutable schedule version');

select is((
  select count(*)::integer from public.routing_acknowledgements
  where schedule_id = (
    select id from public.irrigation_schedules
    where created_by = '16000000-0000-0000-0000-000000000002'
  )
), 2, 'Start now requires and stores a new acknowledgement for its new version');

select lives_ok(
  $$select public.edit_irrigation_schedule(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() + interval '2 hours', 1800, true,
    'move the occurrence to a new time',
    'a6000000-0000-0000-0000-000000000006'
  )$$,
  'Operator can edit a pending schedule transactionally'
);

select is((
  select version from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 3, 'schedule edit increments the immutable version');

select is((
  select count(*)::integer from public.routing_acknowledgements
  where schedule_id = (
    select id from public.irrigation_schedules
    where created_by = '16000000-0000-0000-0000-000000000002'
  )
), 2, 'editing a schedule does not reuse an acknowledgement from an older version');

select lives_ok(
  $$select public.cancel_irrigation_schedule(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    'Operator cancelled the occurrence',
    'a6000000-0000-0000-0000-000000000007'
  )$$,
  'Operator can cancel a pending schedule'
);

select is((
  select status from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'cancelled', 'cancellation is recorded as a lifecycle transition');

select is((
  select count(*)::integer from public.irrigation_schedule_history
  where schedule_id = (
    select id from public.irrigation_schedules
    where created_by = '16000000-0000-0000-0000-000000000002'
  )
), 6, 'create, acknowledgement, hold, resolution, edit and cancellation are audited');

reset role;

select throws_ok(
  $$update public.irrigation_schedule_history
    set reason = 'tampered'
    where schedule_id = (
      select id from public.irrigation_schedules
      where created_by = '16000000-0000-0000-0000-000000000002'
    )$$,
  '23514', 'irrigation_schedule_history_is_immutable',
  'schedule history remains append-only'
);

reset role;

select * from finish();
rollback;
