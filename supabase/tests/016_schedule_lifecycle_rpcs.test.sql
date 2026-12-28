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

select ok(has_function_privilege('authenticated',
  'public.create_irrigation_schedule_with_preparation(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)',
  'EXECUTE'), 'authenticated users can create schedules while deferring physical preparation until due');
select ok(not has_function_privilege('authenticated',
  'public.create_irrigation_schedule(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid)',
  'EXECUTE'), 'legacy schedule creation without preparation is disabled');
select ok(not has_function_privilege('authenticated',
  'public.create_irrigation_schedule_with_routing(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)',
  'EXECUTE'), 'legacy single-valve schedule creation is disabled');
select ok(has_function_privilege('authenticated',
  'public.edit_irrigation_schedule_with_preparation(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)',
  'EXECUTE'), 'authenticated users can edit schedules without attesting physical preparation');
select ok(has_function_privilege('authenticated',
  'public.cancel_irrigation_schedule(uuid,uuid,text,uuid)',
  'EXECUTE'), 'authenticated users can cancel schedules');
select ok(not has_function_privilege('authenticated',
  'public.acknowledge_scheduled_routing(uuid,uuid,uuid,text)',
  'EXECUTE'), 'legacy single-valve scheduled acknowledgements are disabled');
select ok(has_function_privilege('service_role',
  'public.claim_due_irrigation_schedules(integer,integer)',
  'EXECUTE'), 'only the trusted service role can claim scheduler work');
select ok(has_function_privilege('service_role',
  'public.release_expired_irrigation_schedule_claims(integer)',
  'EXECUTE'), 'only the trusted service role can release expired scheduler claims');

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

insert into public.pump_stations (id, farm_id, name) values
  ('76000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001', 'RPC Station');

insert into public.fields (id, farm_id, station_id, name) values
  ('66000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000001', 'RPC Field'),
  ('66000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000001',
   null, 'Unconnected Field');

insert into public.junctions (
  id, farm_id, station_id, name, created_by, updated_by
) values
  ('b6000000-0000-0000-0000-000000000001',
   '36000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000001',
   'North Valve', '16000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000001'),
  ('b6000000-0000-0000-0000-000000000002',
   '36000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000001',
   'Shared Valve', '16000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000001');

insert into public.junction_field_links (
  id, farm_id, station_id, junction_id, field_id, attached_by
) values
  ('c6000000-0000-0000-0000-000000000001',
   '36000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000001',
   'b6000000-0000-0000-0000-000000000001',
   '66000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000001'),
  ('c6000000-0000-0000-0000-000000000002',
   '36000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000001',
   'b6000000-0000-0000-0000-000000000002',
   '66000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000001');

select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000001', true);
set local role authenticated;
select throws_ok(
  $$select public.create_irrigation_schedule_with_preparation(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() + interval '1 hour', 1800, false,
    'owner without operator role', 'a6000000-0000-0000-0000-000000000001',
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'none', 'owner attempt'
  )$$,
  '42501', 'insufficient_farm_permissions',
  'Owner without Manager or Operator cannot create an irrigation schedule'
);
reset role;

select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000003', true);
set local role authenticated;
select throws_ok(
  $$select public.create_irrigation_schedule_with_preparation(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() - interval '1 minute', 3600, false,
    'viewer attempt', 'a6000000-0000-0000-0000-000000000002',
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'none', 'viewer attempt'
  )$$,
  '42501', 'insufficient_farm_permissions',
  'Viewer cannot create an irrigation schedule'
);
reset role;

select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000002', true);
set local role authenticated;

select lives_ok(
  $$select public.create_irrigation_schedule_with_preparation(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() - interval '1 minute', 3600, false,
    'first schedule', 'a6000000-0000-0000-0000-000000000003',
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'none', 'I physically prepared both valves for this occurrence'
  )$$,
  'Operator creates a schedule and acknowledges its full valve set atomically'
);

select throws_ok(
  $$select public.create_irrigation_schedule_with_preparation(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() + interval '30 minutes', 1800, false,
    'overlapping station schedule', 'a6000000-0000-0000-0000-000000000008',
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'none', 'overlap must be rejected station-wide'
  )$$,
  '23P01', 'schedule_overlaps_another_station_schedule',
  'station rejects overlapping schedule windows before any operation is active'
);

select is((
  select count(*)::integer from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 1, 'rejected overlapping schedule leaves the original schedule as the only schedule');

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

select is((
  select count(*)::integer from public.field_preparation_acknowledgements
  where schedule_id = (
    select id from public.irrigation_schedules
    where created_by = '16000000-0000-0000-0000-000000000002'
  ) and acknowledgement_type = 'scheduled_start'
), 0, 'schedule creation does not attest physical preparation before the occurrence is due');

select is((
  select count(*)::integer from public.field_preparation_acknowledgements
  where schedule_id = (
    select id from public.irrigation_schedules
    where created_by = '16000000-0000-0000-0000-000000000002'
  )
), 0, 'no scheduled preparation acknowledgement exists until the occurrence is due');

select is(
  public.create_irrigation_schedule_with_preparation(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() - interval '1 minute', 3600, false,
    'retry with same key', 'a6000000-0000-0000-0000-000000000003',
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'none', 'I physically prepared both valves for this occurrence'
  ),
  (select id from public.irrigation_schedules
   where created_by = '16000000-0000-0000-0000-000000000002'),
  'schedule creation is idempotent for a repeated actor/key'
);

select throws_ok(
  $$select public.create_irrigation_schedule_with_preparation(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() - interval '1 minute', 1800, false,
    'reuse key with different duration', 'a6000000-0000-0000-0000-000000000003',
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'none', 'same occurrence, different duration'
  )$$,
  '23505', 'idempotency_key_reused_for_different_schedule_request',
  'schedule creation rejects reuse of an idempotency key with a different duration'
);

select throws_ok(
  $$select public.create_irrigation_schedule_with_preparation(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000002',
    pg_catalog.now() + interval '1 hour', 1800, false,
    'wrong static station', 'a6000000-0000-0000-0000-000000000004',
    array['b6000000-0000-0000-0000-000000000001'::uuid],
    'none', 'wrong static station'
  )$$,
  '23514', 'schedule_station_does_not_match_static_field_connection',
  'schedule cannot target a station that is not the field static connection'
);

reset role;

select is(
  private.process_due_irrigation_schedules(false, 10)->'due_schedules'->0->>'schedule_id',
  (select id::text from public.irrigation_schedules
   where created_by = '16000000-0000-0000-0000-000000000002'),
  'dry-run reports the due schedule without claiming it'
);

select is(
  private.process_due_irrigation_schedules(false, 10)->'due_schedules'->0->>'preparation_fresh',
  'false',
  'dry-run reports that the due occurrence still lacks a fresh preparation acknowledgement'
);

select is((
  select status from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'pending', 'dry-run leaves the due schedule pending');

select ok((
  select claim_token is null and claimed_at is null and claim_expires_at is null
  from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'dry-run does not create or retain a scheduler claim');

select is((
  select count(*)::integer from public.device_commands
  where farm_id = '36000000-0000-0000-0000-000000000001'
), 0, 'dry-run does not queue any device command');

set local role service_role;
select lives_ok(
  $$select * from public.claim_due_irrigation_schedules(10, 60)$$,
  'trusted scheduler can process due schedules'
);
reset role;

select is((
  select status from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'held', 'scheduler holds a due schedule until the operator confirms physical preparation');

select is((
  select hold_reason from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'field_preparation_acknowledgement_required',
  'scheduler holds a due occurrence until the operator prepares the valves');

select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000002', true);
set local role authenticated;
select lives_ok(
  $ack$select public.acknowledge_scheduled_preparation(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'Operator physically checked and prepared both valves immediately before this due occurrence'
  )$ack$,
  'operator can acknowledge the complete valve set after the schedule is due'
);
select is((
  select status from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'pending', 'fresh preparation acknowledgement returns a missing-preparation hold to pending for final checks');
reset role;

-- Age the immutable acknowledgement in this isolated test transaction so the
-- scheduler's two-minute freshness boundary can be exercised without waiting.
ALTER TABLE public.field_preparation_acknowledgements
  DISABLE TRIGGER field_preparation_acknowledgements_immutable;
UPDATE public.field_preparation_acknowledgements
SET acknowledged_at = pg_catalog.clock_timestamp() - interval '3 minutes'
WHERE schedule_id = (
  SELECT id FROM public.irrigation_schedules
  WHERE created_by = '16000000-0000-0000-0000-000000000002'
)
AND acknowledgement_type = 'scheduled_start';
ALTER TABLE public.field_preparation_acknowledgements
  ENABLE TRIGGER field_preparation_acknowledgements_immutable;

set local role service_role;
select * from public.claim_due_irrigation_schedules(10, 60);
reset role;

select is((
  select status from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'held', 'scheduler holds a schedule after its preparation acknowledgement expires');
select is((
  select hold_reason from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'field_preparation_acknowledgement_expired',
  'scheduler records the expired preparation acknowledgement as the hold reason');

select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000002', true);
set local role authenticated;
select lives_ok(
  $ack$select public.acknowledge_scheduled_preparation(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'Operator freshly rechecked both valves after the previous acknowledgement expired'
  )$ack$,
  'operator can renew the acknowledgement after physically rechecking the valves'
);
reset role;

-- Change the field's physical attachment set after the operator's attestation.
-- The old acknowledgement must not authorize this changed configuration.
DELETE FROM public.junction_field_links
WHERE id = 'c6000000-0000-0000-0000-000000000002';

set local role service_role;
select * from public.claim_due_irrigation_schedules(10, 60);
reset role;
select is((
  select status from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'held', 'scheduler holds the occurrence after its junction attachments change');
select is((
  select hold_reason from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'field_preparation_snapshot_stale',
  'scheduler rejects a preparation acknowledgement for an outdated attachment snapshot');

select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000002', true);
set local role authenticated;
select lives_ok(
  $ack$select public.acknowledge_scheduled_preparation(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    array['b6000000-0000-0000-0000-000000000001'::uuid],
    'Operator rechecked the field after its junction attachment changed'
  )$ack$,
  'operator can acknowledge the updated attachment set after physically rechecking it'
);
reset role;

set local role service_role;
select * from public.claim_due_irrigation_schedules(10, 60);
reset role;
select is((
  select status from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'held', 'scheduler continues to hold the occurrence when the station safety profile is missing');
select is((
  select hold_reason from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 'station_safety_profile_missing', 'fresh acknowledgement does not bypass station safety validation');

-- Restore the original transactional fixture so later lifecycle assertions
-- continue to exercise the original two-junction field configuration.
insert into public.junction_field_links (
  id, farm_id, station_id, junction_id, field_id, attached_by
) values (
  'c6000000-0000-0000-0000-000000000002',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  'b6000000-0000-0000-0000-000000000002',
  '66000000-0000-0000-0000-000000000001',
  '16000000-0000-0000-0000-000000000001'
);

select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000002', true);
set local role authenticated;
select lives_ok(
  $$select public.resolve_held_irrigation_schedule_with_preparation(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    'start_now', null, null, false,
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'Operator explicitly chose Start now and prepared the valves',
    'a6000000-0000-0000-0000-000000000005'
  )$$,
  'held schedule can be explicitly resolved with Start now and a fresh preparation acknowledgement'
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
  select count(*)::integer
  from public.field_preparation_acknowledgements acknowledgement
  join public.irrigation_schedule_versions version
    on version.id = acknowledgement.schedule_version_id
   and version.farm_id = acknowledgement.farm_id
   and version.schedule_id = acknowledgement.schedule_id
  where acknowledgement.schedule_id = (
    select id from public.irrigation_schedules
    where created_by = '16000000-0000-0000-0000-000000000002'
  )
    and version.version = (
      select version from public.irrigation_schedules
      where created_by = '16000000-0000-0000-0000-000000000002'
    )
    and acknowledgement.acknowledgement_type = 'scheduled_start'
), 1, 'Start now requires and stores an acknowledgement for its new version');

select lives_ok(
  $$select public.edit_irrigation_schedule_with_preparation(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.now() + interval '2 hours', 1800, false,
    'move the occurrence to a new time',
    'a6000000-0000-0000-0000-000000000006',
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'none', 'I prepared both valves for the new occurrence'
  )$$,
  'Operator can edit a pending schedule and attest to its new version transactionally'
);

select is((
  select version from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
), 3, 'schedule edit increments the immutable version');

select is((
  select count(*)::integer
  from public.field_preparation_acknowledgements acknowledgement
  join public.irrigation_schedule_versions version
    on version.id = acknowledgement.schedule_version_id
   and version.farm_id = acknowledgement.farm_id
   and version.schedule_id = acknowledgement.schedule_id
  where acknowledgement.schedule_id = (
    select id from public.irrigation_schedules
    where created_by = '16000000-0000-0000-0000-000000000002'
  )
    and version.version = (
      select version from public.irrigation_schedules
      where created_by = '16000000-0000-0000-0000-000000000002'
    )
    and acknowledgement.acknowledgement_type = 'scheduled_start'
), 0, 'editing a schedule creates a new version without prematurely attesting physical preparation');

select throws_ok(
  $$select public.acknowledge_scheduled_preparation(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'),
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'early confirmation attempt'
  )$$,
  '55000', 'scheduled_preparation_acknowledgement_not_due',
  'operators cannot acknowledge a future occurrence early'
);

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


select lives_ok(
  $missed$select public.create_irrigation_schedule_with_preparation(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    pg_catalog.clock_timestamp() - interval '1 hour', 1800, false,
    'missed schedule window', 'a6000000-0000-0000-0000-000000000008',
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'none', 'test fixture for an occurrence whose window has already ended'
  )$missed$,
  'operator can create a historical fixture for an already-missed occurrence'
);

set local role service_role;
select * from public.claim_due_irrigation_schedules(10, 60);
reset role;

select is((
  select status from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
    and scheduled_at < pg_catalog.clock_timestamp() - interval '30 minutes'
  order by created_at desc
  limit 1
), 'held', 'scheduler holds an occurrence whose entire execution window was missed');
select is((
  select hold_reason from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
    and scheduled_at < pg_catalog.clock_timestamp() - interval '30 minutes'
  order by created_at desc
  limit 1
), 'schedule_window_expired', 'missed occurrence records the expired-window reason');
select ok((
  select claim_token is null and claimed_at is null and claim_expires_at is null
  from public.irrigation_schedules
  where created_by = '16000000-0000-0000-0000-000000000002'
    and scheduled_at < pg_catalog.clock_timestamp() - interval '30 minutes'
  order by created_at desc
  limit 1
), 'missed occurrence is held without retaining a scheduler claim');
select is((
  select count(*)::integer
  from public.station_operations
  where schedule_id = (
    select id from public.irrigation_schedules
    where created_by = '16000000-0000-0000-0000-000000000002'
    and scheduled_at < pg_catalog.clock_timestamp() - interval '30 minutes'
    order by created_at desc
    limit 1
  )
), 0, 'missed occurrence never creates a station operation');

select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000002', true);
set local role authenticated;
select throws_ok(
  $missed$select public.acknowledge_scheduled_preparation(
    '36000000-0000-0000-0000-000000000001',
    (select id from public.irrigation_schedules
     where created_by = '16000000-0000-0000-0000-000000000002'
    and scheduled_at < pg_catalog.clock_timestamp() - interval '30 minutes'
     order by created_at desc
     limit 1),
    array['b6000000-0000-0000-0000-000000000001'::uuid,'b6000000-0000-0000-0000-000000000002'::uuid],
    'attempt to acknowledge an expired occurrence'
  )$missed$,
  '55000', 'schedule_window_expired_reschedule_required',
  'operator cannot revive an expired occurrence by acknowledging its valves'
);
reset role;

reset role;

select throws_ok(
  $immut$update public.irrigation_schedule_history
    set reason = 'tampered'
    where schedule_id = (
      select id from public.irrigation_schedules
      where created_by = '16000000-0000-0000-0000-000000000002'
      order by created_at, id
      limit 1
    )$immut$,
  '23514', 'irrigation_schedule_history_is_immutable',
  'schedule history remains append-only'
);

select * from finish();
rollback;
