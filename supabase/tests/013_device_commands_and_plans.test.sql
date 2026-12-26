begin;

select no_plan();

select has_table('public', 'station_safety_settings',
  'station safety configuration table exists');
select has_table('public', 'device_commands',
  'device command queue exists');
select has_table('public', 'device_command_events',
  'append-only device command event history exists');
select has_table('public', 'device_plans',
  'versioned station-local plan table exists');
select has_table('public', 'device_plan_items',
  'normalized station-local plan items exist');

select has_index('public', 'device_commands',
  'device_commands_device_queue_idx',
  'device command queue is indexed by recipient and sequence');
select has_index('public', 'device_plans',
  'device_plans_one_building_per_station_uidx',
  'a station can build only one plan version at a time');
select has_index('public', 'device_plans',
  'device_plans_one_successor_uidx',
  'a published plan can have only one direct successor');
select has_index('public', 'device_plan_items',
  'device_plan_items_schedule_idx',
  'plan items are indexed by scheduled occurrence');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.station_safety_settings'::pg_catalog.regclass),
  'station safety settings has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.device_commands'::pg_catalog.regclass),
  'device commands has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.device_command_events'::pg_catalog.regclass),
  'device command events has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.device_plans'::pg_catalog.regclass),
  'device plans has RLS enabled');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.device_plan_items'::pg_catalog.regclass),
  'device plan items has RLS enabled');

select ok(not has_table_privilege('authenticated',
  'public.device_commands', 'SELECT'),
  'human clients cannot read raw device commands');
select ok(not has_table_privilege('authenticated',
  'public.device_command_events', 'SELECT'),
  'human clients cannot read raw device command events');
select ok(not has_table_privilege('authenticated',
  'public.device_plans', 'SELECT'),
  'human clients cannot read raw station plans');
select ok(not has_table_privilege('authenticated',
  'public.device_plan_items', 'SELECT'),
  'human clients cannot read raw station plan items');

select ok(not has_table_privilege('authenticated',
  'public.station_safety_settings', 'INSERT'),
  'human clients cannot directly create station safety settings');
select ok(not has_table_privilege('authenticated',
  'public.station_safety_settings', 'UPDATE'),
  'human clients cannot directly change station safety settings');
select ok(not has_table_privilege('authenticated',
  'public.device_commands', 'INSERT'),
  'human clients cannot directly create device commands');
select ok(not has_table_privilege('authenticated',
  'public.device_commands', 'UPDATE'),
  'human clients cannot directly change device command state');
select ok(not has_table_privilege('authenticated',
  'public.device_plans', 'INSERT'),
  'human clients cannot directly publish station plans');
select ok(not has_table_privilege('authenticated',
  'public.device_plan_items', 'INSERT'),
  'human clients cannot directly add station plan items');

select ok(not has_table_privilege('service_role',
  'public.station_safety_settings', 'INSERT'),
  'service role has no direct station safety write');
select ok(not has_table_privilege('service_role',
  'public.device_commands', 'INSERT'),
  'service role has no direct device command insert');
select ok(not has_table_privilege('service_role',
  'public.device_commands', 'UPDATE'),
  'service role has no direct device command state update');
select ok(not has_table_privilege('service_role',
  'public.device_command_events', 'INSERT'),
  'service role has no direct command event insert');
select ok(not has_table_privilege('service_role',
  'public.device_plans', 'INSERT'),
  'service role has no direct station plan insert');
select ok(not has_table_privilege('service_role',
  'public.device_plan_items', 'INSERT'),
  'service role has no direct station plan item insert');

select ok(has_column_privilege('authenticated',
  'public.station_safety_settings', 'maximum_runtime_seconds', 'SELECT'),
  'farm members can read station runtime safety limits');

-- Synthetic tenant fixtures.
insert into auth.users (id, email, email_confirmed_at) values
  ('16000000-0000-0000-0000-000000000001', 'command-owner@example.test', pg_catalog.now()),
  ('16000000-0000-0000-0000-000000000002', 'command-operator@example.test', pg_catalog.now()),
  ('26000000-0000-0000-0000-000000000001', 'command-other-owner@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('36000000-0000-0000-0000-000000000001', 'Command Farm Alpha', 'Europe/Athens', 'GR',
   '16000000-0000-0000-0000-000000000001'),
  ('36000000-0000-0000-0000-000000000002', 'Command Farm Beta', 'Europe/Athens', 'GR',
   '26000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('46000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000001', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000002', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000003', '36000000-0000-0000-0000-000000000002',
   '26000000-0000-0000-0000-000000000001', '26000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('46000000-0000-0000-0000-000000000001', 'owner', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000002', 'operator', '16000000-0000-0000-0000-000000000001'),
  ('46000000-0000-0000-0000-000000000003', 'owner', '26000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name) values
  ('66000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001', 'North Field'),
  ('66000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000001', 'South Field'),
  ('66000000-0000-0000-0000-000000000003', '36000000-0000-0000-0000-000000000002', 'Other Field');

insert into public.pump_stations (id, farm_id, name) values
  ('76000000-0000-0000-0000-000000000001', '36000000-0000-0000-0000-000000000001', 'Station One'),
  ('76000000-0000-0000-0000-000000000002', '36000000-0000-0000-0000-000000000001', 'Station Two'),
  ('76000000-0000-0000-0000-000000000003', '36000000-0000-0000-0000-000000000002', 'Other Station');

insert into public.devices (
  id, farm_id, station_id, device_role, device_type, name, enabled
) values
  ('86000000-0000-0000-0000-000000000001',
   '36000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000001',
   'station_controller', 'raspberry_pi', 'Primary Controller One', true),
  ('86000000-0000-0000-0000-000000000002',
   '36000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000002',
   'station_controller', 'raspberry_pi', 'Disabled Controller', false),
  ('86000000-0000-0000-0000-000000000003',
   '36000000-0000-0000-0000-000000000002',
   '76000000-0000-0000-0000-000000000003',
   'station_controller', 'raspberry_pi', 'Other Farm Controller', true);

insert into public.actuators (
  id, farm_id, device_id, station_id, actuator_type, code, name, enabled
) values
  ('96000000-0000-0000-0000-000000000001',
   '36000000-0000-0000-0000-000000000001',
   '86000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000001',
   'pump_relay', 'pump', 'Pump Relay', true),
  ('96000000-0000-0000-0000-000000000002',
   '36000000-0000-0000-0000-000000000001',
   '86000000-0000-0000-0000-000000000002',
   '76000000-0000-0000-0000-000000000002',
   'valve', 'valve', 'Non-pump Actuator', true),
  ('96000000-0000-0000-0000-000000000003',
   '36000000-0000-0000-0000-000000000002',
   '86000000-0000-0000-0000-000000000003',
   '76000000-0000-0000-0000-000000000003',
   'pump_relay', 'pump', 'Other Pump Relay', true);

insert into public.station_safety_settings (
  farm_id, station_id, maximum_runtime_seconds, cooldown_seconds,
  power_stable_seconds, telemetry_max_age_seconds, created_by, updated_by
) values
  ('36000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000001',
   3600, 60, 30, 60,
   '16000000-0000-0000-0000-000000000001',
   '16000000-0000-0000-0000-000000000001'),
  ('36000000-0000-0000-0000-000000000002',
   '76000000-0000-0000-0000-000000000003',
   3600, 60, 30, 60,
   '26000000-0000-0000-0000-000000000001',
   '26000000-0000-0000-0000-000000000001');

-- Current one-time schedule and immutable version.
insert into public.irrigation_schedules (
  id, farm_id, station_id, field_id, scheduled_at,
  planned_duration_seconds, remaining_duration_seconds,
  auto_restart_after_power_loss, status, created_by, updated_by
) values (
  'a6000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  '66000000-0000-0000-0000-000000000001',
  '2030-03-01 09:00:00+00', 1800, 1800, true, 'pending',
  '16000000-0000-0000-0000-000000000001',
  '16000000-0000-0000-0000-000000000001'
);

insert into public.irrigation_schedule_versions (
  id, farm_id, schedule_id, version, station_id, field_id,
  scheduled_at, planned_duration_seconds, auto_restart_after_power_loss,
  changed_by, change_reason
) values (
  'a7000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  'a6000000-0000-0000-0000-000000000001', 1,
  '76000000-0000-0000-0000-000000000001',
  '66000000-0000-0000-0000-000000000001',
  '2030-03-01 09:00:00+00', 1800, true,
  '16000000-0000-0000-0000-000000000001', 'initial plan'
);

-- Publish a plan atomically after its validated item has been inserted.
insert into public.device_plans (
  id, farm_id, station_id, controller_device_id, version,
  valid_from, expires_at, created_by_source
) values (
  'b7000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  '86000000-0000-0000-0000-000000000001',
  1, '2029-01-01 00:00:00+00', '2030-03-01 10:00:00+00',
  'scheduler'
);

insert into public.device_plan_items (
  id, farm_id, station_id, device_plan_id, schedule_id,
  schedule_version_id, field_id, scheduled_at, planned_duration_seconds,
  stop_deadline_at, maximum_runtime_seconds, cooldown_seconds,
  power_stable_seconds, telemetry_max_age_seconds,
  auto_restart_after_power_loss
) values (
  'c7000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'a6000000-0000-0000-0000-000000000001',
  'a7000000-0000-0000-0000-000000000001',
  '66000000-0000-0000-0000-000000000001',
  '2030-03-01 09:00:00+00', 1800,
  '2030-03-01 09:30:00+00', 3600, 60, 30, 60, true
);

update public.device_plans
set status = 'published'
where id = 'b7000000-0000-0000-0000-000000000001';

select lives_ok(
  $$insert into public.device_plans (
      id, farm_id, station_id, controller_device_id, version,
      valid_from, expires_at, supersedes_plan_id, created_by_source
    ) values (
      'b7000000-0000-0000-0000-000000000002',
      '36000000-0000-0000-0000-000000000001',
      '76000000-0000-0000-0000-000000000001',
      '86000000-0000-0000-0000-000000000001',
      2, '2029-01-01 00:00:00+00', '2030-03-01 10:00:00+00',
      'b7000000-0000-0000-0000-000000000001', 'scheduler'
    )$$,
  'a new station plan version explicitly supersedes the latest published plan'
);

select throws_ok(
  $$insert into public.device_plans (
      farm_id, station_id, controller_device_id, version,
      valid_from, expires_at, supersedes_plan_id, created_by_source
    ) values (
      '36000000-0000-0000-0000-000000000001',
      '76000000-0000-0000-0000-000000000001',
      '86000000-0000-0000-0000-000000000001',
      3, '2029-01-01 00:00:00+00', '2030-03-01 10:00:00+00',
      'b7000000-0000-0000-0000-000000000001', 'scheduler'
    )$$,
  '23514', 'device_plan_version_or_supersession_invalid',
  'a new plan must supersede the latest published plan'
);

select throws_ok(
  $$insert into public.device_plans (
      farm_id, station_id, controller_device_id, version,
      valid_from, expires_at, created_by_source
    ) values (
      '36000000-0000-0000-0000-000000000001',
      '76000000-0000-0000-0000-000000000002',
      '86000000-0000-0000-0000-000000000002',
      1, '2029-01-01 00:00:00+00', '2030-03-01 10:00:00+00',
      'scheduler'
    )$$,
  '23514', 'device_plan_requires_active_primary_controller',
  'a disabled controller cannot receive a station plan'
);

select throws_ok(
  $$insert into public.device_plan_items (
      farm_id, station_id, device_plan_id, schedule_id,
      schedule_version_id, field_id, scheduled_at, planned_duration_seconds,
      stop_deadline_at, maximum_runtime_seconds, cooldown_seconds,
      power_stable_seconds, telemetry_max_age_seconds,
      auto_restart_after_power_loss
    ) values (
      '36000000-0000-0000-0000-000000000001',
      '76000000-0000-0000-0000-000000000001',
      'b7000000-0000-0000-0000-000000000002',
      'a6000000-0000-0000-0000-000000000001',
      'a7000000-0000-0000-0000-000000000001',
      '66000000-0000-0000-0000-000000000001',
      '2030-03-01 09:00:00+00', 1800,
      '2030-03-01 09:30:00+00', 7200, 60, 30, 60, true
    )$$,
  '23514', 'device_plan_item_snapshot_invalid',
  'plan items cannot override station safety settings'
);

update public.device_plans
set status = 'published'
where id = 'b7000000-0000-0000-0000-000000000002';

select throws_ok(
  $$insert into public.device_plan_items (
      farm_id, station_id, device_plan_id, schedule_id,
      schedule_version_id, field_id, scheduled_at, planned_duration_seconds,
      stop_deadline_at, maximum_runtime_seconds, cooldown_seconds,
      power_stable_seconds, telemetry_max_age_seconds,
      auto_restart_after_power_loss
    ) values (
      '36000000-0000-0000-0000-000000000001',
      '76000000-0000-0000-0000-000000000001',
      'b7000000-0000-0000-0000-000000000002',
      'a6000000-0000-0000-0000-000000000001',
      'a7000000-0000-0000-0000-000000000001',
      '66000000-0000-0000-0000-000000000001',
      '2030-03-01 09:00:00+00', 1800,
      '2030-03-01 09:30:00+00', 3600, 60, 30, 60, true
    )$$,
  '23514', 'device_plan_item_snapshot_invalid',
  'published plans cannot receive new items'
);

select throws_ok(
  $$update public.device_plans
    set expires_at = '2030-03-01 11:00:00+00'
    where id = 'b7000000-0000-0000-0000-000000000001'$$,
  '23514', 'device_plan_is_immutable_after_publication',
  'published plan content cannot be rewritten'
);

select throws_ok(
  $$delete from public.device_plan_items
    where id = 'c7000000-0000-0000-0000-000000000001'$$,
  '23514', 'device_plan_item_is_immutable',
  'published plan items cannot be deleted'
);

-- A command is bound to the active primary controller, pump relay and operation.
insert into public.station_operations (
  id, farm_id, station_id, source, status, requested_by_user_id,
  controller_device_id, auto_restart_after_power_loss,
  requested_duration_seconds, remaining_duration_seconds,
  stop_deadline_at, idempotency_key
) values (
  'd7000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  'manual', 'starting', '16000000-0000-0000-0000-000000000002',
  '86000000-0000-0000-0000-000000000001',
  false, 600, 600, '2030-03-01 08:10:00+00',
  'd8000000-0000-0000-0000-000000000001'
);

insert into public.device_commands (
  id, farm_id, station_id, device_id, actuator_id, operation_id,
  command_type, sequence_no, idempotency_key, status, source,
  requested_by_user_id, payload, requested_at, expires_at
) values (
  'e7000000-0000-0000-0000-000000000001',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  '86000000-0000-0000-0000-000000000001',
  '96000000-0000-0000-0000-000000000001',
  'd7000000-0000-0000-0000-000000000001',
  'pump_start', 1, 'e8000000-0000-0000-0000-000000000001',
  'queued', 'user', '16000000-0000-0000-0000-000000000002',
  '{"duration_seconds":600}'::jsonb,
  '2030-03-01 08:00:00+00', '2030-03-01 08:01:00+00'
);

update public.station_operations
set status = 'running',
    started_at = '2030-03-01 08:00:02+00',
    start_received_at = '2030-03-01 08:00:03+00'
where id = 'd7000000-0000-0000-0000-000000000001';

update public.station_operations
set status = 'stop_pending'
where id = 'd7000000-0000-0000-0000-000000000001';

insert into public.device_commands (
  id, farm_id, station_id, device_id, actuator_id, operation_id,
  command_type, sequence_no, idempotency_key, status, source,
  requested_by_user_id, payload, requested_at, expires_at
) values (
  'e7000000-0000-0000-0000-000000000002',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000001',
  '86000000-0000-0000-0000-000000000001',
  '96000000-0000-0000-0000-000000000001',
  'd7000000-0000-0000-0000-000000000001',
  'pump_stop', 2, 'e8000000-0000-0000-0000-000000000002',
  'queued', 'user', '16000000-0000-0000-0000-000000000002',
  '{"reason":"manual_stop"}'::jsonb,
  '2030-03-01 08:00:04+00', '2030-03-01 08:01:04+00'
);

update public.device_commands
set status = 'superseded',
    superseded_by_command_id = 'e7000000-0000-0000-0000-000000000002',
    superseded_at = '2030-03-01 08:00:05+00'
where id = 'e7000000-0000-0000-0000-000000000001';

update public.device_commands
set status = 'delivered',
    delivered_at = '2030-03-01 08:00:06+00'
where id = 'e7000000-0000-0000-0000-000000000002';

update public.device_commands
set status = 'acknowledged',
    acknowledged_at = '2030-03-01 08:00:07+00'
where id = 'e7000000-0000-0000-0000-000000000002';

update public.device_commands
set status = 'succeeded',
    completed_at = '2030-03-01 08:00:08+00',
    result = '{"relay_reported":"off"}'::jsonb
where id = 'e7000000-0000-0000-0000-000000000002';

select throws_ok(
  $$update public.device_commands
    set payload = '{"duration_seconds":1200}'::jsonb
    where id = 'e7000000-0000-0000-0000-000000000002'$$,
  '23514', 'device_command_request_is_immutable',
  'command request payload cannot be rewritten after creation'
);

select throws_ok(
  $$update public.device_commands
    set status = 'delivered'
    where id = 'e7000000-0000-0000-0000-000000000002'$$,
  '23514', 'device_command_status_transition_invalid',
  'terminal command state cannot move backwards'
);

insert into public.station_operations (
  id, farm_id, station_id, source, status, requested_by_user_id,
  controller_device_id, auto_restart_after_power_loss,
  requested_duration_seconds, remaining_duration_seconds,
  stop_deadline_at, idempotency_key
) values (
  'd7000000-0000-0000-0000-000000000002',
  '36000000-0000-0000-0000-000000000001',
  '76000000-0000-0000-0000-000000000002',
  'manual', 'starting', '16000000-0000-0000-0000-000000000002',
  '86000000-0000-0000-0000-000000000002',
  false, 600, 600, '2030-03-01 08:10:00+00',
  'd8000000-0000-0000-0000-000000000002'
);

select throws_ok(
  $insert into public.device_commands (
      farm_id, station_id, device_id, actuator_id, operation_id,
      command_type, sequence_no, idempotency_key, status, source,
      requested_by_user_id, payload, requested_at, expires_at
    ) values (
      '36000000-0000-0000-0000-000000000001',
      '76000000-0000-0000-0000-000000000001',
      '86000000-0000-0000-0000-000000000001',
      '96000000-0000-0000-0000-000000000001',
      'd7000000-0000-0000-0000-000000000001',
      'pump_stop', 1, 'e8000000-0000-0000-0000-000000000003',
      'queued', 'user', '16000000-0000-0000-0000-000000000002',
      '{}'::jsonb, '2030-03-01 08:00:09+00', '2030-03-01 08:01:09+00'
    )$$,
  '23514', 'device_command_sequence_must_increase',
  'command sequence must increase monotonically per station'
);

select throws_ok(
  $$insert into public.device_commands (
      farm_id, station_id, device_id, actuator_id, operation_id,
      command_type, sequence_no, idempotency_key, status, source,
      requested_by_user_id, payload, requested_at, expires_at
    ) values (
      '36000000-0000-0000-0000-000000000001',
      '76000000-0000-0000-0000-000000000002',
      '86000000-0000-0000-0000-000000000002',
      '96000000-0000-0000-0000-000000000002',
      'd7000000-0000-0000-0000-000000000002',
      'pump_start', 1, 'e8000000-0000-0000-0000-000000000004',
      'queued', 'user', '16000000-0000-0000-0000-000000000002',
      '{}'::jsonb, '2030-03-01 08:00:10+00', '2030-03-01 08:01:10+00'
    )$$,
  '23514', 'device_command_target_not_active_primary_pump_controller',
  'a disabled controller and non-pump actuator cannot receive pump commands'
);

insert into public.device_command_events (
  farm_id, station_id, command_id, event_type, previous_status,
  new_status, actor_type, actor_user_id, actor_device_id, reason, occurred_at
) values
  ('36000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000001',
   'e7000000-0000-0000-0000-000000000001',
   'superseded', 'queued', 'superseded', 'system', null, null,
   'newer stop superseded queued start', '2030-03-01 08:00:05+00'),
  ('36000000-0000-0000-0000-000000000001',
   '76000000-0000-0000-0000-000000000001',
   'e7000000-0000-0000-0000-000000000002',
   'delivered', 'queued', 'delivered', 'device', null,
   '86000000-0000-0000-0000-000000000001',
   'controller received stop command', '2030-03-01 08:00:06+00');

select throws_ok(
  $$update public.device_command_events
    set reason = 'rewritten'
    where command_id = 'e7000000-0000-0000-0000-000000000001'$$,
  '23514', 'device_command_event_is_immutable',
  'device command event history cannot be rewritten'
);

select throws_ok(
  $$delete from public.device_command_events
    where command_id = 'e7000000-0000-0000-0000-000000000001'$$,
  '23514', 'device_command_event_is_immutable',
  'device command event history cannot be deleted'
);

-- Farm members can read only their own safety profile; command and plan internals remain hidden.
select pg_catalog.set_config('request.jwt.claim.sub',
  '16000000-0000-0000-0000-000000000002', true);
set local role authenticated;

select is((
  select count(*)::integer from public.station_safety_settings
), 1, 'operator sees only safety settings in their farm');

select is((
  select count(*)::integer from public.device_commands
), 0, 'operator cannot read raw device commands');

select is((
  select count(*)::integer from public.device_plans
), 0, 'operator cannot read raw station plans');

reset role;

select pg_catalog.set_config('request.jwt.claim.sub',
  '26000000-0000-0000-0000-000000000001', true);
set local role authenticated;

select is((
  select count(*)::integer from public.station_safety_settings
), 1, 'other farm owner sees only their own safety settings');

select is((
  select count(*)::integer from public.device_commands
), 0, 'other farm owner cannot read raw device commands');

reset role;

select * from finish();
rollback;
