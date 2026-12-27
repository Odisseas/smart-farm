begin;

select plan(20);

select has_function(
  'public',
  'create_irrigation_schedule_with_operation_resolution_and_routing',
  array['uuid','uuid','uuid','timestamp with time zone','integer','boolean','text','uuid','uuid','text','text'],
  'atomic schedule creation and route acknowledgement RPC exists'
);
select has_function(
  'public',
  'edit_irrigation_schedule_with_operation_resolution_and_routing',
  array['uuid','uuid','uuid','uuid','timestamp with time zone','integer','boolean','text','uuid','uuid','text','text'],
  'atomic schedule edit and route acknowledgement RPC exists'
);
select ok(has_function_privilege(
  'authenticated',
  'public.create_irrigation_schedule_with_operation_resolution_and_routing(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)',
  'EXECUTE'
), 'authenticated users can call atomic schedule creation');
select ok(not has_function_privilege(
  'anon',
  'public.create_irrigation_schedule_with_operation_resolution_and_routing(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)',
  'EXECUTE'
), 'anonymous users cannot call atomic schedule creation');
select ok(has_function_privilege(
  'authenticated',
  'public.edit_irrigation_schedule_with_operation_resolution_and_routing(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)',
  'EXECUTE'
), 'authenticated users can call atomic schedule edit');
select ok(not has_function_privilege(
  'anon',
  'public.edit_irrigation_schedule_with_operation_resolution_and_routing(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)',
  'EXECUTE'
), 'anonymous users cannot call atomic schedule edit');

select ok(not has_function_privilege(
  'service_role',
  'public.create_irrigation_schedule_with_operation_resolution_and_routing(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)',
  'EXECUTE'
), 'service role cannot call atomic schedule creation');
select ok(not has_function_privilege(
  'service_role',
  'public.edit_irrigation_schedule_with_operation_resolution_and_routing(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)',
  'EXECUTE'
), 'service role cannot call atomic schedule edit');

insert into auth.users (id, email, email_confirmed_at) values
  ('16000000-0000-0000-0000-000000000001', 'atomic-route-owner@example.test', pg_catalog.now()),
  ('16000000-0000-0000-0000-000000000002', 'atomic-route-operator@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by)
values ('36000000-0000-0000-0000-000000000001', 'Atomic Route Farm', 'Europe/Athens', 'GR',
  '16000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('46000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000002', '16000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('46000000-0000-0000-0000-000000000001', 'owner', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000002', 'operator', '16000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name)
values ('66000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001', 'North Field');

insert into public.pump_stations (id, farm_id, name)
values ('76000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001', 'Station One');

insert into public.devices (
  id, farm_id, station_id, device_role, device_type, name, enabled
) values (
  '87000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  'station_controller', 'simulated_controller', 'Station Controller', true
);

insert into public.actuators (
  id, farm_id, device_id, station_id, actuator_type, code, name, enabled
) values (
  '88000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '87000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  'pump_relay', 'pump', 'Pump Relay', true
);

insert into public.field_station_assignments (
  id, farm_id, field_id, station_id, assignment_type, starts_at, created_by, reason
) values (
  '86000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '66000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  'usual', pg_catalog.now() - interval '1 day',
  '16000000-0000-0000-0000-000000000001', 'test usual assignment'
);

insert into public.station_field_junctions (
  id, farm_id, station_id, field_id, reported_status, created_by, updated_by
) values (
  '96000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  '66000000-0000-0000-0000-000000000001',
  'off',
  '16000000-0000-0000-0000-000000000001',
  '16000000-0000-0000-0000-000000000001'
);

insert into public.station_operations (
  id, farm_id, station_id, source, status, requested_by_user_id, controller_device_id,
  auto_restart_after_power_loss, requested_duration_seconds,
  remaining_duration_seconds, stop_deadline_at, started_at,
  start_received_at, idempotency_key
) values (
  'a6000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  'manual', 'running', '16000000-0000-0000-0000-000000000002',
  '87000000-0000-0000-0000-000000000001',
  false, 14400, 10800, pg_catalog.now() + interval '3 hours',
  pg_catalog.now() - interval '1 hour',
  pg_catalog.now() - interval '59 minutes 59 seconds',
  'b6000000-0000-0000-0000-000000000001'
);

select set_config('test.schedule_at', (pg_catalog.now() + interval '2 hours')::text, true);
select set_config('test.edited_schedule_at', (pg_catalog.now() + interval '4 hours')::text, true);

set local role authenticated;
select set_config('request.jwt.claim.sub', '16000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claims',
  '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}', true);

select throws_ok(
  $$select public.create_irrigation_schedule_with_operation_resolution_and_routing(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    current_setting('test.schedule_at')::timestamptz,
    1800, false, 'test create with deferred stop', 'c6000000-0000-0000-0000-000000000001',
    '96000000-0000-0000-0000-000000000001',
    'stop_at_schedule_start', 'test route acknowledgement'
  )$$,
  '23514',
  'scheduled_destination_junction_must_be_active_and_reported_on',
  'failed route acknowledgement rolls back schedule creation and deferred stop request'
);

reset role;
select is((select count(*)::integer from public.irrigation_schedules
  where farm_id = '36000000-0000-0000-0000-000000000001'), 0,
  'failed atomic creation leaves no schedule');
select is((select stop_intent from public.station_operations
  where id = 'a6000000-0000-0000-0000-000000000001'), null::text,
  'failed atomic creation leaves the current operation without a stop intent');
select is((select status from public.station_operations
  where id = 'a6000000-0000-0000-0000-000000000001'), 'running',
  'failed atomic creation leaves the current operation running');

update public.station_field_junctions
set reported_status = 'on',
    updated_by = '16000000-0000-0000-0000-000000000001'
where id = '96000000-0000-0000-0000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', '16000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claims',
  '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}', true);

select set_config('test.schedule_id',
  public.create_irrigation_schedule_with_operation_resolution_and_routing(
    '36000000-0000-0000-0000-000000000001',
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    current_setting('test.schedule_at')::timestamptz,
    1800, false, 'test create with deferred stop', 'c6000000-0000-0000-0000-000000000002',
    '96000000-0000-0000-0000-000000000001',
    'stop_at_schedule_start', 'test route acknowledgement'
  )::text, true);

select ok(exists (
  select 1 from public.routing_acknowledgements ra
  join public.irrigation_schedule_versions sv
    on sv.id = ra.schedule_version_id and sv.schedule_id = ra.schedule_id
  where ra.schedule_id = current_setting('test.schedule_id')::uuid
    and ra.junction_id = '96000000-0000-0000-0000-000000000001'
    and ra.acknowledgement_type = 'scheduled_start'
), 'successful atomic creation stores the routing acknowledgement');
select is((select stop_intent from public.station_operations
  where id = 'a6000000-0000-0000-0000-000000000001'),
  'schedule_replacement', 'successful creation schedules the explicitly selected deferred stop');
select is((select stop_deadline_at from public.station_operations
  where id = 'a6000000-0000-0000-0000-000000000001'),
  current_setting('test.schedule_at')::timestamptz, 'deferred stop deadline matches the new schedule start');

reset role;
update public.station_field_junctions
set reported_status = 'off',
    updated_by = '16000000-0000-0000-0000-000000000001'
where id = '96000000-0000-0000-0000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', '16000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claims',
  '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}', true);

select throws_ok(
  $$select public.edit_irrigation_schedule_with_operation_resolution_and_routing(
    '36000000-0000-0000-0000-000000000001',
    current_setting('test.schedule_id')::uuid,
    '76000000-0000-0000-0000-000000000001',
    '66000000-0000-0000-0000-000000000001',
    current_setting('test.edited_schedule_at')::timestamptz,
    2400, false, 'test edit with route acknowledgement', 'c6000000-0000-0000-0000-000000000003',
    '96000000-0000-0000-0000-000000000001',
    'none', 'test edit route acknowledgement'
  )$$,
  '23514',
  'scheduled_destination_junction_must_be_active_and_reported_on',
  'failed route acknowledgement rolls back schedule edit'
);

reset role;
select is((select version from public.irrigation_schedules
  where id = current_setting('test.schedule_id')::uuid), 1,
  'failed atomic edit leaves schedule version unchanged');
select is((select scheduled_at from public.irrigation_schedules
  where id = current_setting('test.schedule_id')::uuid),
  current_setting('test.schedule_at')::timestamptz, 'failed atomic edit leaves original scheduled time');

update public.station_field_junctions
set reported_status = 'on',
    updated_by = '16000000-0000-0000-0000-000000000001'
where id = '96000000-0000-0000-0000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub', '16000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claims',
  '{"sub":"16000000-0000-0000-0000-000000000002","role":"authenticated"}', true);

select public.edit_irrigation_schedule_with_operation_resolution_and_routing(
  '36000000-0000-0000-0000-000000000001',
  current_setting('test.schedule_id')::uuid,
  '76000000-0000-0000-0000-000000000001',
  '66000000-0000-0000-0000-000000000001',
  current_setting('test.edited_schedule_at')::timestamptz,
  2400, false, 'test edit with route acknowledgement', 'c6000000-0000-0000-0000-000000000004',
  '96000000-0000-0000-0000-000000000001',
  'none', 'test edit route acknowledgement'
);

select is((select version from public.irrigation_schedules
  where id = current_setting('test.schedule_id')::uuid), 2,
  'successful atomic edit increments schedule version');
select ok(exists (
  select 1 from public.routing_acknowledgements ra
  join public.irrigation_schedule_versions sv
    on sv.id = ra.schedule_version_id and sv.schedule_id = ra.schedule_id
  where ra.schedule_id = current_setting('test.schedule_id')::uuid
    and sv.version = 2
    and ra.junction_id = '96000000-0000-0000-0000-000000000001'
), 'successful atomic edit acknowledges the new schedule version');

reset role;
select * from finish();
rollback;
