begin;

select no_plan();

-- Structural contract.
select has_table('public', 'irrigation_schedules',
  'one-time irrigation schedule lifecycle table exists');
select has_table('public', 'irrigation_schedule_versions',
  'immutable schedule version table exists');
select has_table('public', 'irrigation_schedule_history',
  'append-only schedule history table exists');
select has_table('public', 'routing_acknowledgements',
  'scheduled routing acknowledgement table exists');

select has_index('public', 'irrigation_schedules',
  'irrigation_schedules_due_idx',
  'pending due schedules have a dedicated lookup index');
select has_index('public', 'irrigation_schedules',
  'irrigation_schedules_station_window_no_overlap',
  'executable schedules reserve non-overlapping station windows');
select has_index('public', 'irrigation_schedule_versions',
  'irrigation_schedule_versions_timeline_idx',
  'schedule versions are indexed by schedule and version');
select has_index('public', 'irrigation_schedule_history',
  'irrigation_schedule_history_schedule_time_idx',
  'schedule history is indexed by schedule and time');
select has_index('public', 'routing_acknowledgements',
  'routing_acknowledgements_schedule_version_unique',
  'each immutable schedule version has at most one routing acknowledgement');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.irrigation_schedules'::pg_catalog.regclass),
  'irrigation schedules has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.irrigation_schedule_versions'::pg_catalog.regclass),
  'schedule versions has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.irrigation_schedule_history'::pg_catalog.regclass),
  'schedule history has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.routing_acknowledgements'::pg_catalog.regclass),
  'routing acknowledgements has RLS enabled');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'irrigation_schedules'
    and policyname = 'irrigation_schedules_select_farm_members'
), 'schedule reads use canonical farm.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.audit.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'irrigation_schedule_versions'
    and policyname = 'irrigation_schedule_versions_select_farm_members'
), 'schedule version reads use farm.audit.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.audit.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'irrigation_schedule_history'
    and policyname = 'irrigation_schedule_history_select_farm_members'
), 'schedule history reads use farm.audit.read permission');
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.audit.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'routing_acknowledgements'
    and policyname = 'routing_acknowledgements_select_farm_members'
), 'routing acknowledgement reads use farm.audit.read permission');

select ok(has_column_privilege('authenticated',
  'public.irrigation_schedules', 'status', 'SELECT'),
  'farm members can read schedule lifecycle state');
select ok(has_column_privilege('authenticated',
  'public.irrigation_schedule_versions', 'auto_restart_after_power_loss', 'SELECT'),
  'farm members can read immutable schedule settings');
select ok(has_column_privilege('authenticated',
  'public.irrigation_schedule_history', 'actor_type', 'SELECT'),
  'farm members can read schedule action attribution');
select ok(has_column_privilege('authenticated',
  'public.routing_acknowledgements', 'acknowledged_by', 'SELECT'),
  'farm members can read routing acknowledgement attribution');

select ok(not has_table_privilege('authenticated',
  'public.irrigation_schedules', 'INSERT'),
  'authenticated users cannot directly create schedules');
select ok(not has_table_privilege('authenticated',
  'public.irrigation_schedules', 'UPDATE'),
  'authenticated users cannot directly update schedules');
select ok(not has_table_privilege('authenticated',
  'public.irrigation_schedules', 'DELETE'),
  'authenticated users cannot directly delete schedules');
select ok(not has_table_privilege('authenticated',
  'public.irrigation_schedule_versions', 'INSERT'),
  'authenticated users cannot directly create schedule versions');
select ok(not has_table_privilege('authenticated',
  'public.irrigation_schedule_versions', 'UPDATE'),
  'authenticated users cannot directly rewrite schedule versions');
select ok(not has_table_privilege('authenticated',
  'public.irrigation_schedule_history', 'INSERT'),
  'authenticated users cannot directly append schedule history');
select ok(not has_table_privilege('authenticated',
  'public.irrigation_schedule_history', 'DELETE'),
  'authenticated users cannot directly delete schedule history');
select ok(not has_table_privilege('authenticated',
  'public.routing_acknowledgements', 'INSERT'),
  'authenticated users cannot directly create routing acknowledgements');
select ok(not has_table_privilege('authenticated',
  'public.routing_acknowledgements', 'UPDATE'),
  'authenticated users cannot rewrite routing acknowledgements');

select ok(not has_table_privilege('service_role',
  'public.irrigation_schedules', 'INSERT'),
  'service role has no direct schedule write');
select ok(not has_table_privilege('service_role',
  'public.irrigation_schedule_versions', 'INSERT'),
  'service role has no direct schedule version write');
select ok(not has_table_privilege('service_role',
  'public.irrigation_schedule_history', 'INSERT'),
  'service role has no direct schedule history write');
select ok(not has_table_privilege('service_role',
  'public.routing_acknowledgements', 'INSERT'),
  'service role has no direct routing acknowledgement write');

select ok(not has_table_privilege('anon',
  'public.irrigation_schedules', 'SELECT'),
  'anonymous users cannot read schedules');
select ok(not has_table_privilege('anon',
  'public.irrigation_schedule_history', 'SELECT'),
  'anonymous users cannot read schedule history');

-- Synthetic tenant fixtures.
insert into auth.users (id, email, email_confirmed_at) values
  ('14000000-0000-0000-0000-000000000001', 'schedule-owner@example.test', pg_catalog.now()),
  ('14000000-0000-0000-0000-000000000002', 'schedule-operator@example.test', pg_catalog.now()),
  ('14000000-0000-0000-0000-000000000003', 'schedule-viewer@example.test', pg_catalog.now()),
  ('24000000-0000-0000-0000-000000000001', 'schedule-other-owner@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('34000000-0000-0000-0000-000000000001', 'Schedule Farm Alpha', 'Europe/Athens', 'GR',
   '14000000-0000-0000-0000-000000000001'),
  ('34000000-0000-0000-0000-000000000002', 'Schedule Farm Beta', 'Europe/Athens', 'GR',
   '24000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('44000000-0000-0000-0000-000000000001', '34000000-0000-0000-0000-000000000001',
   '14000000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000001'),
  ('44000000-0000-0000-0000-000000000002', '34000000-0000-0000-0000-000000000001',
   '14000000-0000-0000-0000-000000000002', '14000000-0000-0000-0000-000000000001'),
  ('44000000-0000-0000-0000-000000000003', '34000000-0000-0000-0000-000000000001',
   '14000000-0000-0000-0000-000000000003', '14000000-0000-0000-0000-000000000001'),
  ('44000000-0000-0000-0000-000000000004', '34000000-0000-0000-0000-000000000002',
   '24000000-0000-0000-0000-000000000001', '24000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('44000000-0000-0000-0000-000000000001', 'owner', '14000000-0000-0000-0000-000000000001'),
  ('44000000-0000-0000-0000-000000000002', 'operator', '14000000-0000-0000-0000-000000000001'),
  ('44000000-0000-0000-0000-000000000003', 'viewer', '14000000-0000-0000-0000-000000000001'),
  ('44000000-0000-0000-0000-000000000004', 'owner', '24000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name) values
  ('64000000-0000-0000-0000-000000000001', '34000000-0000-0000-0000-000000000001', 'North Field'),
  ('64000000-0000-0000-0000-000000000002', '34000000-0000-0000-0000-000000000001', 'South Field'),
  ('64000000-0000-0000-0000-000000000003', '34000000-0000-0000-0000-000000000002', 'Other Farm Field');

insert into public.pump_stations (id, farm_id, name) values
  ('74000000-0000-0000-0000-000000000001', '34000000-0000-0000-0000-000000000001', 'Station One'),
  ('74000000-0000-0000-0000-000000000002', '34000000-0000-0000-0000-000000000001', 'Station Two'),
  ('74000000-0000-0000-0000-000000000004', '34000000-0000-0000-0000-000000000001', 'Station Three'),
  ('74000000-0000-0000-0000-000000000003', '34000000-0000-0000-0000-000000000002', 'Other Farm Station');

-- Pending schedules on the same station are back-to-back, not overlapping.
insert into public.irrigation_schedules (
  id, farm_id, station_id, field_id, scheduled_at,
  planned_duration_seconds, remaining_duration_seconds,
  auto_restart_after_power_loss, status, hold_reason, held_at, created_by, updated_by
) values
  ('84000000-0000-0000-0000-000000000001',
   '34000000-0000-0000-0000-000000000001',
   '74000000-0000-0000-0000-000000000001',
   '64000000-0000-0000-0000-000000000001',
   '2030-01-01 08:00:00+00', 3600, 3600, false, 'pending', null, null,
   '14000000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000001'),
  ('84000000-0000-0000-0000-000000000002',
   '34000000-0000-0000-0000-000000000001',
   '74000000-0000-0000-0000-000000000001',
   '64000000-0000-0000-0000-000000000002',
   '2030-01-01 09:00:00+00', 1800, 1800, true, 'pending', null, null,
   '14000000-0000-0000-0000-000000000002', '14000000-0000-0000-0000-000000000002'),
  ('84000000-0000-0000-0000-000000000003',
   '34000000-0000-0000-0000-000000000001',
   '74000000-0000-0000-0000-000000000002',
   '64000000-0000-0000-0000-000000000001',
   '2030-01-01 08:30:00+00', 1800, 1800, false, 'pending', null, null,
   '14000000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000001'),
  ('84000000-0000-0000-0000-000000000004',
   '34000000-0000-0000-0000-000000000001',
   '74000000-0000-0000-0000-000000000001',
   '64000000-0000-0000-0000-000000000002',
   '2030-01-01 08:30:00+00', 1800, 1800, false, 'held', 'routing_acknowledgement_required', '2030-01-01 08:29:00+00',
   '14000000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000001'),
  ('84000000-0000-0000-0000-000000000005',
   '34000000-0000-0000-0000-000000000001',
   '74000000-0000-0000-0000-000000000001',
   '64000000-0000-0000-0000-000000000002',
   '2030-01-01 08:30:00+00', 1800, 1800, false, 'paused', null, null,
   '14000000-0000-0000-0000-000000000001', '14000000-0000-0000-0000-000000000001'),
  ('84000000-0000-0000-0000-000000000006',
   '34000000-0000-0000-0000-000000000002',
   '74000000-0000-0000-0000-000000000003',
   '64000000-0000-0000-0000-000000000003',
   '2030-01-01 08:30:00+00', 1800, 1800, false, 'pending', null, null,
   '24000000-0000-0000-0000-000000000001', '24000000-0000-0000-0000-000000000001');

select throws_ok(
  $$insert into public.irrigation_schedules (
      farm_id, station_id, field_id, scheduled_at,
      planned_duration_seconds, remaining_duration_seconds,
      auto_restart_after_power_loss, status, created_by, updated_by
    ) values (
      '34000000-0000-0000-0000-000000000001',
      '74000000-0000-0000-0000-000000000001',
      '64000000-0000-0000-0000-000000000002',
      '2030-01-01 08:30:00+00', 600, 600, false, 'pending',
      '14000000-0000-0000-0000-000000000001',
      '14000000-0000-0000-0000-000000000001'
    )$$,
  '23P01', null,
  'overlapping pending schedules conflict across different fields on one station'
);

select lives_ok(
  $$insert into public.irrigation_schedules (
      farm_id, station_id, field_id, scheduled_at,
      planned_duration_seconds, remaining_duration_seconds,
      auto_restart_after_power_loss, status, created_by, updated_by
    ) values (
      '34000000-0000-0000-0000-000000000001',
      '74000000-0000-0000-0000-000000000004',
      '64000000-0000-0000-0000-000000000002',
      '2030-01-01 08:30:00+00', 600, 600, false, 'pending',
      '14000000-0000-0000-0000-000000000001',
      '14000000-0000-0000-0000-000000000001'
    )$$,
  'different stations may have overlapping schedule windows'
);

select throws_ok(
  $$insert into public.irrigation_schedules (
      farm_id, station_id, field_id, scheduled_at,
      planned_duration_seconds, remaining_duration_seconds,
      auto_restart_after_power_loss, status, created_by, updated_by
    ) values (
      '34000000-0000-0000-0000-000000000001',
      '74000000-0000-0000-0000-000000000001',
      '64000000-0000-0000-0000-000000000002',
      '2030-01-01 08:30:00+00', 600, 600, false, 'starting',
      '14000000-0000-0000-0000-000000000001',
      '14000000-0000-0000-0000-000000000001'
    )$$,
  '23P01', null,
  'starting schedules also reserve their station window'
);
select throws_ok(
  $$insert into public.irrigation_schedules (
      farm_id, station_id, field_id, scheduled_at,
      planned_duration_seconds, remaining_duration_seconds,
      auto_restart_after_power_loss, status, created_by, updated_by
    ) values (
      '34000000-0000-0000-0000-000000000001',
      '74000000-0000-0000-0000-000000000001',
      '64000000-0000-0000-0000-000000000002',
      '2030-01-01 08:30:00+00', 600, 600, false, 'cancelling',
      '14000000-0000-0000-0000-000000000001',
      '14000000-0000-0000-0000-000000000001'
    )$$,
  '23P01', null,
  'a schedule being cancelled still reserves its station until stop confirmation'
);


select throws_ok(
  $$insert into public.irrigation_schedules (
      farm_id, station_id, field_id, scheduled_at,
      planned_duration_seconds, remaining_duration_seconds,
      auto_restart_after_power_loss, status, created_by, updated_by
    ) values (
      '34000000-0000-0000-0000-000000000001',
      '74000000-0000-0000-0000-000000000004',
      '64000000-0000-0000-0000-000000000002',
      '2030-01-01 10:00:00+00', 0, 0, false, 'pending',
      '14000000-0000-0000-0000-000000000001',
      '14000000-0000-0000-0000-000000000001'
    )$$,
  '23514', null,
  'zero duration is rejected'
);

select throws_ok(
  $$insert into public.irrigation_schedules (
      farm_id, station_id, field_id, scheduled_at,
      planned_duration_seconds, remaining_duration_seconds,
      auto_restart_after_power_loss, status, created_by, updated_by
    ) values (
      '34000000-0000-0000-0000-000000000001',
      '74000000-0000-0000-0000-000000000004',
      '64000000-0000-0000-0000-000000000002',
      '2030-01-01 11:00:00+00', 600, 601, false, 'pending',
      '14000000-0000-0000-0000-000000000001',
      '14000000-0000-0000-0000-000000000001'
    )$$,
  '23514', null,
  'remaining duration cannot exceed the planned duration'
);

select throws_ok(
  $$insert into public.irrigation_schedules (
      farm_id, station_id, field_id, scheduled_at,
      planned_duration_seconds, remaining_duration_seconds,
      auto_restart_after_power_loss, status, created_by, updated_by
    ) values (
      '34000000-0000-0000-0000-000000000001',
      '74000000-0000-0000-0000-000000000003',
      '64000000-0000-0000-0000-000000000001',
      '2030-01-01 10:00:00+00', 600, 600, false, 'pending',
      '14000000-0000-0000-0000-000000000001',
      '14000000-0000-0000-0000-000000000001'
    )$$,
  '23503', null,
  'a schedule cannot reference a station from another farm'
);

select throws_ok(
  $$insert into public.irrigation_schedules (
      farm_id, station_id, field_id, scheduled_at,
      planned_duration_seconds, remaining_duration_seconds,
      auto_restart_after_power_loss, status, created_by, updated_by
    ) values (
      '34000000-0000-0000-0000-000000000001',
      '74000000-0000-0000-0000-000000000001',
      '64000000-0000-0000-0000-000000000003',
      '2030-01-01 10:00:00+00', 600, 600, false, 'pending',
      '14000000-0000-0000-0000-000000000001',
      '14000000-0000-0000-0000-000000000001'
    )$$,
  '23503', null,
  'a schedule cannot reference a field from another farm'
);

-- Version snapshots and scheduled acknowledgements are immutable and tenant-bound.
insert into public.irrigation_schedule_versions (
  id, farm_id, schedule_id, version, station_id, field_id,
  scheduled_at, planned_duration_seconds, auto_restart_after_power_loss,
  changed_by, change_reason
) values
  ('94000000-0000-0000-0000-000000000001',
   '34000000-0000-0000-0000-000000000001',
   '84000000-0000-0000-0000-000000000001', 1,
   '74000000-0000-0000-0000-000000000001',
   '64000000-0000-0000-0000-000000000001',
   '2030-01-01 08:00:00+00', 3600, false,
   '14000000-0000-0000-0000-000000000001', 'initial plan'),
  ('94000000-0000-0000-0000-000000000002',
   '34000000-0000-0000-0000-000000000001',
   '84000000-0000-0000-0000-000000000002', 1,
   '74000000-0000-0000-0000-000000000001',
   '64000000-0000-0000-0000-000000000002',
   '2030-01-01 09:00:00+00', 1800, true,
   '14000000-0000-0000-0000-000000000002', 'initial plan'),
  ('94000000-0000-0000-0000-000000000003',
   '34000000-0000-0000-0000-000000000002',
   '84000000-0000-0000-0000-000000000006', 1,
   '74000000-0000-0000-0000-000000000003',
   '64000000-0000-0000-0000-000000000003',
   '2030-01-01 08:30:00+00', 1800, false,
   '24000000-0000-0000-0000-000000000001', 'initial plan');

insert into public.irrigation_schedule_history (
  farm_id, schedule_id, schedule_version_id, event_type,
  previous_status, new_status, actor_type, actor_user_id, reason
) values
  ('34000000-0000-0000-0000-000000000001',
   '84000000-0000-0000-0000-000000000001',
   '94000000-0000-0000-0000-000000000001',
   'created', null, 'pending', 'user',
   '14000000-0000-0000-0000-000000000001', 'initial schedule'),
  ('34000000-0000-0000-0000-000000000002',
   '84000000-0000-0000-0000-000000000006',
   '94000000-0000-0000-0000-000000000003',
   'created', null, 'pending', 'user',
   '24000000-0000-0000-0000-000000000001', 'initial schedule');

insert into public.routing_acknowledgements (
  id, farm_id, schedule_id, schedule_version_id, station_id, target_field_id,
  acknowledgement_type, destination_path_confirmed_open,
  previous_path_confirmed_closed, acknowledged_by, note
) values
  ('a4000000-0000-0000-0000-000000000001',
   '34000000-0000-0000-0000-000000000001',
   '84000000-0000-0000-0000-000000000001',
   '94000000-0000-0000-0000-000000000001',
   '74000000-0000-0000-0000-000000000001',
   '64000000-0000-0000-0000-000000000001',
   'scheduled_start', true, false,
   '14000000-0000-0000-0000-000000000002',
   'operator accepted responsibility for scheduled routing'),
  ('a4000000-0000-0000-0000-000000000002',
   '34000000-0000-0000-0000-000000000002',
   '84000000-0000-0000-0000-000000000006',
   '94000000-0000-0000-0000-000000000003',
   '74000000-0000-0000-0000-000000000003',
   '64000000-0000-0000-0000-000000000003',
   'scheduled_start', true, false,
   '24000000-0000-0000-0000-000000000001',
   'other farm routing acknowledgement');

select throws_ok(
  $$insert into public.routing_acknowledgements (
      farm_id, schedule_id, schedule_version_id, station_id, target_field_id,
      acknowledgement_type, destination_path_confirmed_open,
      previous_path_confirmed_closed, acknowledged_by
    ) values (
      '34000000-0000-0000-0000-000000000001',
      '84000000-0000-0000-0000-000000000001',
      '94000000-0000-0000-0000-000000000001',
      '74000000-0000-0000-0000-000000000001',
      '64000000-0000-0000-0000-000000000001',
      'scheduled_start', true, false,
      '14000000-0000-0000-0000-000000000002'
    )$$,
  '23505', null,
  'a schedule version cannot receive duplicate routing acknowledgements'
);

select throws_ok(
  $$insert into public.routing_acknowledgements (
      farm_id, schedule_id, schedule_version_id, station_id, target_field_id,
      acknowledgement_type, destination_path_confirmed_open,
      previous_path_confirmed_closed, acknowledged_by
    ) values (
      '34000000-0000-0000-0000-000000000002',
      '84000000-0000-0000-0000-000000000006',
      '94000000-0000-0000-0000-000000000001',
      '74000000-0000-0000-0000-000000000003',
      '64000000-0000-0000-0000-000000000003',
      'scheduled_start', true, false,
      '24000000-0000-0000-0000-000000000001'
    )$$,
  '23503', null,
  'an acknowledgement cannot reference another farm schedule version'
);

select throws_ok(
  $$update public.irrigation_schedule_versions
    set planned_duration_seconds = 7200
    where id = '94000000-0000-0000-0000-000000000001'$$,
  '23514', 'irrigation_schedule_version_is_immutable',
  'schedule plan versions cannot be rewritten'
);

select throws_ok(
  $$delete from public.irrigation_schedule_versions
    where id = '94000000-0000-0000-0000-000000000001'$$,
  '23514', 'irrigation_schedule_version_is_immutable',
  'schedule plan versions cannot be deleted'
);

select throws_ok(
  $$update public.irrigation_schedule_history
    set reason = 'rewritten'
    where schedule_id = '84000000-0000-0000-0000-000000000001'$$,
  '23514', 'irrigation_schedule_history_is_immutable',
  'schedule history cannot be rewritten'
);

select throws_ok(
  $$delete from public.irrigation_schedule_history
    where schedule_id = '84000000-0000-0000-0000-000000000001'$$,
  '23514', 'irrigation_schedule_history_is_immutable',
  'schedule history cannot be deleted'
);

select throws_ok(
  $$update public.routing_acknowledgements
    set note = 'rewritten'
    where id = 'a4000000-0000-0000-0000-000000000001'$$,
  '23514', 'routing_acknowledgement_is_immutable',
  'routing acknowledgements cannot be rewritten'
);

select throws_ok(
  $$delete from public.routing_acknowledgements
    where id = 'a4000000-0000-0000-0000-000000000001'$$,
  '23514', 'routing_acknowledgement_is_immutable',
  'routing acknowledgements cannot be deleted'
);

-- Authenticated farm members can read only their own farm; no table writes are granted.
select pg_catalog.set_config('request.jwt.claim.sub',
  '14000000-0000-0000-0000-000000000002', true);
set local role authenticated;

select is((
  select count(*)::integer from public.irrigation_schedules
), 6, 'operator sees only schedules in their own farm');

select is((
  select count(*)::integer from public.irrigation_schedule_versions
), 2, 'operator sees only schedule versions in their own farm');

select is((
  select count(*)::integer from public.irrigation_schedule_history
), 1, 'operator sees only schedule history in their own farm');

select is((
  select count(*)::integer from public.routing_acknowledgements
), 1, 'operator sees only routing acknowledgements in their own farm');

reset role;

select pg_catalog.set_config('request.jwt.claim.sub',
  '24000000-0000-0000-0000-000000000001', true);
set local role authenticated;

select is((
  select count(*)::integer from public.irrigation_schedules
), 1, 'other farm owner sees only their own schedule');

select is((
  select count(*)::integer from public.irrigation_schedule_history
), 1, 'other farm owner sees only their own schedule history');

reset role;

select * from finish();
rollback;  'an acknowledgement cannot reference another farm schedule version'
);

select throws_ok(
  $$update public.irrigation_schedule_versions
    set planned_duration_seconds = 7200
    where id = '94000000-0000-0000-0000-000000000001'$$,
  '23514', 'irrigation_schedule_version_is_immutable',
  'schedule plan versions cannot be rewritten'
);

select throws_ok(
  $$delete from public.irrigation_schedule_versions
    where id = '94000000-0000-0000-0000-000000000001'$$,
  '23514', 'irrigation_schedule_version_is_immutable',
  'schedule plan versions cannot be deleted'
);

select throws_ok(
  $$update public.irrigation_schedule_history
    set reason = 'rewritten'
    where schedule_id = '84000000-0000-0000-0000-000000000001'$$,
  '23514', 'irrigation_schedule_history_is_immutable',
  'schedule history cannot be rewritten'
);

select throws_ok(
  $$delete from public.irrigation_schedule_history
    where schedule_id = '84000000-0000-0000-0000-000000000001'$$,
  '23514', 'irrigation_schedule_history_is_immutable',
  'schedule history cannot be deleted'
);

select throws_ok(
  $$update public.routing_acknowledgements
    set note = 'rewritten'
    where id = 'a4000000-0000-0000-0000-000000000001'$$,
  '23514', 'routing_acknowledgement_is_immutable',
  'routing acknowledgements cannot be rewritten'
);

select throws_ok(
  $$delete from public.routing_acknowledgements
    where id = 'a4000000-0000-0000-0000-000000000001'$$,
  '23514', 'routing_acknowledgement_is_immutable',
  'routing acknowledgements cannot be deleted'
);

-- Authenticated farm members can read only their own farm; no table writes are granted.
select pg_catalog.set_config('request.jwt.claim.sub',
  '14000000-0000-0000-0000-000000000002', true);
set local role authenticated;

select is((
  select count(*)::integer from public.irrigation_schedules
), 6, 'operator sees only schedules in their own farm');

select is((
  select count(*)::integer from public.irrigation_schedule_versions
), 2, 'operator sees only schedule versions in their own farm');

select is((
  select count(*)::integer from public.irrigation_schedule_history
), 1, 'operator sees only schedule history in their own farm');

select is((
  select count(*)::integer from public.routing_acknowledgements
), 1, 'operator sees only routing acknowledgements in their own farm');

reset role;

select pg_catalog.set_config('request.jwt.claim.sub',
  '24000000-0000-0000-0000-000000000001', true);
set local role authenticated;

select is((
  select count(*)::integer from public.irrigation_schedules
), 1, 'other farm owner sees only their own schedule');

select is((
  select count(*)::integer from public.irrigation_schedule_history
), 1, 'other farm owner sees only their own schedule history');

reset role;

select * from finish();
rollback;
