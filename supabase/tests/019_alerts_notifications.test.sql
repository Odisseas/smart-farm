begin;
select no_plan();

select has_table('public', 'alerts', 'shared farm alerts are stored once per incident');
select has_table('public', 'alert_events', 'alert lifecycle events are retained separately');
select has_table('public', 'alert_acknowledgements', 'alert acknowledgements are per membership');
select has_table('public', 'notifications', 'personal inbox items are recipient-specific');
select has_table('public', 'notification_deliveries', 'external delivery tracking is provider-ready');
select has_table('public', 'user_notification_preferences', 'notification channel/category preferences are personal');
select has_table('public', 'user_notification_settings', 'quiet hours and silent mode are personal');
select has_function('public', 'acknowledge_farm_alert', array['uuid','text'],
  'members can acknowledge an alert through an actor-derived RPC');
select ok(not has_function_privilege('authenticated',
  'public.emit_operational_alert_event(uuid,uuid,uuid,uuid,text,text,text,text,text,uuid,text,text,text,timestamptz,jsonb,boolean)',
  'EXECUTE'), 'farm clients cannot forge operational alert events');
select ok(not has_table_privilege('authenticated', 'public.alerts', 'INSERT'),
  'farm clients cannot create shared alerts directly');
select ok(not has_table_privilege('authenticated', 'public.notifications', 'INSERT'),
  'farm clients cannot create inbox items for themselves or others');
select ok(not has_table_privilege('authenticated', 'public.alert_acknowledgements', 'INSERT'),
  'members must use the acknowledgement RPC');
select ok(not has_table_privilege('authenticated', 'public.notification_deliveries', 'SELECT'),
  'delivery diagnostics are not exposed to farm clients');
select ok(has_table_privilege('service_role', 'public.notification_deliveries', 'INSERT'),
  'trusted delivery workers can enqueue provider delivery records');

insert into auth.users (id, email, email_confirmed_at) values
  ('19000000-0000-0000-0000-000000000001', 'alerts-owner@example.test', pg_catalog.now()),
  ('19000000-0000-0000-0000-000000000002', 'alerts-operator@example.test', pg_catalog.now()),
  ('19000000-0000-0000-0000-000000000003', 'alerts-manager@example.test', pg_catalog.now()),
  ('19000000-0000-0000-0000-000000000004', 'alerts-viewer@example.test', pg_catalog.now()),
  ('29000000-0000-0000-0000-000000000001', 'alerts-other@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('39000000-0000-0000-0000-000000000001', 'Alerts Farm', 'Europe/Athens', 'GR',
   '19000000-0000-0000-0000-000000000001'),
  ('39000000-0000-0000-0000-000000000002', 'Other Alerts Farm', 'Europe/Athens', 'GR',
   '29000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('49000000-0000-0000-0000-000000000001', '39000000-0000-0000-0000-000000000001',
   '19000000-0000-0000-0000-000000000001', '19000000-0000-0000-0000-000000000001'),
  ('49000000-0000-0000-0000-000000000002', '39000000-0000-0000-0000-000000000001',
   '19000000-0000-0000-0000-000000000002', '19000000-0000-0000-0000-000000000001'),
  ('49000000-0000-0000-0000-000000000003', '39000000-0000-0000-0000-000000000001',
   '19000000-0000-0000-0000-000000000003', '19000000-0000-0000-0000-000000000001'),
  ('49000000-0000-0000-0000-000000000004', '39000000-0000-0000-0000-000000000001',
   '19000000-0000-0000-0000-000000000004', '19000000-0000-0000-0000-000000000001'),
  ('49000000-0000-0000-0000-000000000005', '39000000-0000-0000-0000-000000000002',
   '29000000-0000-0000-0000-000000000001', '29000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('49000000-0000-0000-0000-000000000001', 'owner', '19000000-0000-0000-0000-000000000001'),
  ('49000000-0000-0000-0000-000000000002', 'operator', '19000000-0000-0000-0000-000000000001'),
  ('49000000-0000-0000-0000-000000000003', 'manager', '19000000-0000-0000-0000-000000000001'),
  ('49000000-0000-0000-0000-000000000004', 'viewer', '19000000-0000-0000-0000-000000000001'),
  ('49000000-0000-0000-0000-000000000005', 'owner', '29000000-0000-0000-0000-000000000001');

insert into public.pump_stations (id, farm_id, name) values
  ('79000000-0000-0000-0000-000000000001', '39000000-0000-0000-0000-000000000001', 'Alerts Station');

-- Explicit category opt-out suppresses only that user's inbox item.
insert into public.user_notification_preferences (user_id, category, channel, enabled)
values ('19000000-0000-0000-0000-000000000002', 'power', 'in_app', false);

insert into public.station_operations (
  id, farm_id, station_id, source, status, requested_by_user_id,
  auto_restart_after_power_loss, requested_duration_seconds,
  remaining_duration_seconds, stop_deadline_at, started_at,
  start_received_at, ended_at, end_received_at, end_reason,
  stop_intent, stop_requested_at, stop_requested_by, stop_reason_code, idempotency_key
) values
  ('89000000-0000-0000-0000-000000000001',
   '39000000-0000-0000-0000-000000000001',
   '79000000-0000-0000-0000-000000000001',
   'manual', 'interrupted', '19000000-0000-0000-0000-000000000002',
   true, 600, 300, pg_catalog.clock_timestamp() - interval '5 minutes',
   pg_catalog.clock_timestamp() - interval '10 minutes',
   pg_catalog.clock_timestamp() - interval '10 minutes',
   pg_catalog.clock_timestamp() - interval '5 minutes',
   pg_catalog.clock_timestamp() - interval '5 minutes',
   'power_loss', null, null, null, null,
   '99000000-0000-0000-0000-000000000001'),
  ('89000000-0000-0000-0000-000000000002',
   '39000000-0000-0000-0000-000000000001',
   '79000000-0000-0000-0000-000000000001',
   'manual', 'interrupted', '19000000-0000-0000-0000-000000000002',
   false, 600, 300, pg_catalog.clock_timestamp() - interval '5 minutes',
   pg_catalog.clock_timestamp() - interval '10 minutes',
   pg_catalog.clock_timestamp() - interval '10 minutes',
   pg_catalog.clock_timestamp() - interval '5 minutes',
   pg_catalog.clock_timestamp() - interval '5 minutes',
   'manual_pause', 'manual_pause', pg_catalog.clock_timestamp() - interval '5 minutes',
   '19000000-0000-0000-0000-000000000002', 'manual_pause',
   '99000000-0000-0000-0000-000000000002');

insert into public.station_operation_history (
  farm_id, station_id, operation_id, event_type, previous_status,
  new_status, actor_type, reason, metadata, occurred_at
) values
  ('39000000-0000-0000-0000-000000000001',
   '79000000-0000-0000-0000-000000000001',
   '89000000-0000-0000-0000-000000000001',
   'operation_interrupted', 'running', 'interrupted', 'system',
   'power_loss', '{"evidence":"independent_feedback"}'::jsonb,
   pg_catalog.clock_timestamp()),
  ('39000000-0000-0000-0000-000000000001',
   '79000000-0000-0000-0000-000000000001',
   '89000000-0000-0000-0000-000000000002',
   'operation_interrupted', 'running', 'interrupted', 'system',
   'manual_pause', '{}'::jsonb,
   pg_catalog.clock_timestamp());


-- A request is intent, not confirmation; it must not create an operational alert.
insert into public.station_operations (
  id, farm_id, station_id, source, status, requested_by_user_id,
  auto_restart_after_power_loss, requested_duration_seconds,
  remaining_duration_seconds, stop_deadline_at, idempotency_key
) values (
  '89000000-0000-0000-0000-000000000003',
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000001',
  'manual', 'starting', '19000000-0000-0000-0000-000000000002',
  false, 600, 600, pg_catalog.clock_timestamp() + interval '10 minutes',
  '99000000-0000-0000-0000-000000000003'
);

insert into public.station_operation_history (
  farm_id, station_id, operation_id, event_type, previous_status,
  new_status, actor_type, actor_user_id, reason, metadata, occurred_at
) values (
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000001',
  '89000000-0000-0000-0000-000000000003',
  'start_requested', null, 'starting', 'user',
  '19000000-0000-0000-0000-000000000002',
  'Manual start requested', '{}'::jsonb, pg_catalog.clock_timestamp()
);

select is((select count(*)::integer from public.alerts
  where farm_id = '39000000-0000-0000-0000-000000000001'), 2,
  'a start request alone does not create an operational alert');


-- Replaying the same trusted source event is a no-op, including its counters
-- and recipient fan-out.
select public.emit_operational_alert_event(
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000001',
  null,
  '89000000-0000-0000-0000-000000000001',
  'operation', 'power', 'critical',
  'operation:89000000-0000-0000-0000-000000000001',
  'station_operation_history:' || (
    select id::text from public.station_operation_history
    where operation_id = '89000000-0000-0000-0000-000000000001'
      and event_type = 'operation_interrupted'
  ),
  (select id from public.station_operation_history
   where operation_id = '89000000-0000-0000-0000-000000000001'
     and event_type = 'operation_interrupted'),
  'operation_interrupted', 'Irrigation interrupted', 'power_loss',
  (select occurred_at from public.station_operation_history
   where operation_id = '89000000-0000-0000-0000-000000000001'
     and event_type = 'operation_interrupted'),
  '{"evidence":"independent_feedback"}'::jsonb, false
);

select is((select occurrence_count from public.alerts
  where deduplication_key = 'operation:89000000-0000-0000-0000-000000000001'),
  1, 'replaying the same event does not increment the alert occurrence count');

select is((select count(*)::integer from public.alerts
  where farm_id = '39000000-0000-0000-0000-000000000001'), 2,
  'confirmed operation interruptions create shared farm alerts');
select is((select count(*)::integer from public.alert_events
  where farm_id = '39000000-0000-0000-0000-000000000001'), 2,
  'each trusted history event is retained once');
select is((select count(*)::integer from public.notifications
  where farm_id = '39000000-0000-0000-0000-000000000001'), 3,
  'eligible Operators and Managers receive separate inbox items, respecting opt-out');
select is((select count(*)::integer from public.notification_deliveries
  where channel = 'push' and status = 'suppressed'),
  (select count(*)::integer from public.notifications),
  'push delivery rows are suppressed when recipients have not opted in');
select is((select count(*)::integer from public.notification_deliveries
  where status in ('pending', 'attempted', 'accepted', 'failed')), 0,
  'no external delivery is attempted before recipients opt in');
select is((select count(*)::integer from public.notifications
  where recipient_user_id = '19000000-0000-0000-0000-000000000002'), 1,
  'Operator receives irrigation notification but opted out of power category');
select is((select count(*)::integer from public.notifications
  where recipient_user_id = '19000000-0000-0000-0000-000000000003'), 2,
  'Manager inherits operational notification eligibility');
select is((select count(*)::integer from public.notifications
  where recipient_user_id in (
    '19000000-0000-0000-0000-000000000001',
    '19000000-0000-0000-0000-000000000004',
    '29000000-0000-0000-0000-000000000001'
  )), 0, 'Owner-only, Viewer and cross-farm members receive no general operational inbox item');
select is((select count(*)::integer from public.alerts
  where category = 'power' and status = 'open'), 1,
  'power-loss interruption remains an open alert');
select is((select status from public.alerts
  where category = 'irrigation'), 'resolved',
  'confirmed manual pause remains visible as a resolved informational alert');
select is((select resolved_by from public.alerts
  where category = 'irrigation'), '19000000-0000-0000-0000-000000000002'::uuid,
  'confirmed manual pause preserves the Operator who requested it');

-- All active farm roles can view shared alerts, but inbox access is recipient-only.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '19000000-0000-0000-0000-000000000001', true);
select is((select count(*)::integer from public.alerts), 2,
  'Owner can view shared farm alerts');
select is((select count(*)::integer from public.notifications), 0,
  'Owner sees no inbox items addressed to other members');

reset role;
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '19000000-0000-0000-0000-000000000002', true);
select is((select count(*)::integer from public.alerts), 2,
  'Operator can view shared farm alerts');
select is((select count(*)::integer from public.notifications), 1,
  'Operator can read only their own inbox items');
select is((select count(*)::integer from public.user_notification_preferences), 1,
  'Operator can read only their own notification preferences');
update public.notifications
set read_at = pg_catalog.clock_timestamp()
where recipient_user_id = '19000000-0000-0000-0000-000000000003';
select is((select count(*)::integer from public.notifications
  where recipient_user_id = '19000000-0000-0000-0000-000000000003'
    and read_at is not null), 0,
  'Operator cannot mark another member inbox item as read');
update public.notifications
set read_at = pg_catalog.clock_timestamp()
where recipient_user_id = '19000000-0000-0000-0000-000000000002';
reset role;
select is((select count(*)::integer from public.notifications
  where recipient_user_id = '19000000-0000-0000-0000-000000000002'
    and read_at is not null), 1,
  'Operator can mark their own inbox item as read');
select is((select count(*)::integer from public.alert_acknowledgements), 0,
  'reading an inbox item does not acknowledge its linked alert');

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '19000000-0000-0000-0000-000000000003', true);
select ok(public.acknowledge_farm_alert(
  (select id from public.alerts where category = 'power'), 'Investigating power loss'
) is not null, 'Manager can acknowledge the shared alert');
select ok(public.acknowledge_farm_alert(
  (select id from public.alerts where category = 'power'), null
) is not null, 'repeated acknowledgement is idempotent');
select is((select count(*)::integer from public.alert_acknowledgements
  where alert_id = (select id from public.alerts where category = 'power')), 1,
  'repeated acknowledgement does not create duplicates');
select is((select status from public.alerts where category = 'power'), 'open',
  'acknowledging an alert does not resolve the shared incident');
select is((select acknowledged_by_user_id from public.alert_acknowledgements
  where alert_id = (select id from public.alerts where category = 'power')),
  '19000000-0000-0000-0000-000000000003'::uuid,
  'acknowledgement records the actual member who acted');
reset role;

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '19000000-0000-0000-0000-000000000002', true);
select ok(public.acknowledge_farm_alert(
  (select id from public.alerts where category = 'power'), 'Operator also acknowledged'
) is not null, 'Operator can acknowledge independently');
reset role;
select is((select count(*)::integer from public.alert_acknowledgements
  where alert_id = (select id from public.alerts where category = 'power')), 2,
  'one member acknowledgement never acknowledges for another member');

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '19000000-0000-0000-0000-000000000004', true);
select ok(public.acknowledge_farm_alert(
  (select id from public.alerts where category = 'power'), 'Viewer acknowledgement'
) is not null, 'Viewer can acknowledge an alert');
reset role;



set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '29000000-0000-0000-0000-000000000001', true);
select is((select count(*)::integer from public.alerts), 0,
  'a member of another farm cannot read this farm shared alerts');
select is((select count(*)::integer from public.notifications), 0,
  'a member of another farm cannot read this farm inbox items');
reset role;

-- A held schedule incident is version-scoped. Resolving version one must
-- allow a later hold on version two to create a fresh open alert.
insert into public.fields (id, farm_id, name) values
  ('69000000-0000-0000-0000-000000000001',
   '39000000-0000-0000-0000-000000000001', 'Alerts Field');

insert into public.irrigation_schedules (
  id, farm_id, station_id, field_id, scheduled_at, scheduled_end_at,
  planned_duration_seconds, remaining_duration_seconds,
  auto_restart_after_power_loss, status, version, hold_reason, held_at,
  created_by, updated_by
) values (
  '9a000000-0000-0000-0000-000000000001',
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000001',
  '69000000-0000-0000-0000-000000000001',
  pg_catalog.clock_timestamp() + interval '1 hour',
  pg_catalog.clock_timestamp() + interval '1 hour 10 minutes',
  600, 600, false, 'held', 1, 'routing_acknowledgement_required',
  pg_catalog.clock_timestamp(),
  '19000000-0000-0000-0000-000000000001',
  '19000000-0000-0000-0000-000000000001'
);

insert into public.irrigation_schedule_versions (
  id, farm_id, schedule_id, version, station_id, field_id,
  scheduled_at, planned_duration_seconds, auto_restart_after_power_loss,
  changed_by, change_reason
) values (
  '9b000000-0000-0000-0000-000000000001',
  '39000000-0000-0000-0000-000000000001',
  '9a000000-0000-0000-0000-000000000001',
  1, '79000000-0000-0000-0000-000000000001',
  '69000000-0000-0000-0000-000000000001',
  (select scheduled_at from public.irrigation_schedules
   where id = '9a000000-0000-0000-0000-000000000001'), 600, false,
  '19000000-0000-0000-0000-000000000001', 'Initial held schedule'
);

insert into public.irrigation_schedule_history (
  farm_id, schedule_id, schedule_version_id, event_type,
  previous_status, new_status, actor_type, reason, metadata, occurred_at
) values (
  '39000000-0000-0000-0000-000000000001',
  '9a000000-0000-0000-0000-000000000001',
  '9b000000-0000-0000-0000-000000000001',
  'held_before_start', 'pending', 'held', 'scheduler',
  'routing_acknowledgement_required', '{}'::jsonb,
  pg_catalog.clock_timestamp()
);

select is((select status from public.alerts
  where deduplication_key = 'schedule:9a000000-0000-0000-0000-000000000001:version:9b000000-0000-0000-0000-000000000001'),
  'open', 'a scheduled start held for routing creates an open version-specific alert');

-- Rescheduling creates version two. The resolution event must close the open
-- version-one alert rather than creating a disconnected resolved alert.
update public.irrigation_schedules
set scheduled_at = pg_catalog.clock_timestamp() + interval '2 hours',
    planned_duration_seconds = 600,
    remaining_duration_seconds = 600,
    status = 'pending',
    version = 2,
    hold_reason = null,
    held_at = null,
    cancelled_at = null,
    cancelled_by = null,
    cancellation_reason = null,
    updated_by = '19000000-0000-0000-0000-000000000003'
where id = '9a000000-0000-0000-0000-000000000001';

insert into public.irrigation_schedule_versions (
  id, farm_id, schedule_id, version, station_id, field_id,
  scheduled_at, planned_duration_seconds, auto_restart_after_power_loss,
  changed_by, change_reason
)
select
  '9b000000-0000-0000-0000-000000000002',
  s.farm_id, s.id, s.version, s.station_id, s.field_id,
  s.scheduled_at, s.planned_duration_seconds, s.auto_restart_after_power_loss,
  '19000000-0000-0000-0000-000000000003', 'Rescheduled after routing review'
from public.irrigation_schedules s
where s.id = '9a000000-0000-0000-0000-000000000001';

insert into public.irrigation_schedule_history (
  farm_id, schedule_id, schedule_version_id, event_type,
  previous_status, new_status, actor_type, actor_user_id, reason, metadata, occurred_at
) values (
  '39000000-0000-0000-0000-000000000001',
  '9a000000-0000-0000-0000-000000000001',
  '9b000000-0000-0000-0000-000000000002',
  'held_rescheduled', 'held', 'pending', 'user',
  '19000000-0000-0000-0000-000000000003',
  'Rescheduled after routing review', '{}'::jsonb,
  pg_catalog.clock_timestamp()
);

select is((select status from public.alerts
  where deduplication_key = 'schedule:9a000000-0000-0000-0000-000000000001:version:9b000000-0000-0000-0000-000000000001'),
  'resolved', 'explicit held-schedule resolution closes the prior version alert');
select is((select resolved_by from public.alerts
  where deduplication_key = 'schedule:9a000000-0000-0000-0000-000000000001:version:9b000000-0000-0000-0000-000000000001'),
  '19000000-0000-0000-0000-000000000003'::uuid,
  'held-schedule resolution preserves the acting Manager');

-- A later hold on the new schedule version is a new incident, not a replay of
-- the resolved version-one alert.
update public.irrigation_schedules
set status = 'held',
    hold_reason = 'routing_acknowledgement_required',
    held_at = pg_catalog.clock_timestamp(),
    updated_by = '19000000-0000-0000-0000-000000000003'
where id = '9a000000-0000-0000-0000-000000000001';

insert into public.irrigation_schedule_history (
  farm_id, schedule_id, schedule_version_id, event_type,
  previous_status, new_status, actor_type, reason, metadata, occurred_at
) values (
  '39000000-0000-0000-0000-000000000001',
  '9a000000-0000-0000-0000-000000000001',
  '9b000000-0000-0000-0000-000000000002',
  'held_before_start', 'pending', 'held', 'scheduler',
  'routing_acknowledgement_required', '{}'::jsonb,
  pg_catalog.clock_timestamp()
);

select is((select status from public.alerts
  where deduplication_key = 'schedule:9a000000-0000-0000-0000-000000000001:version:9b000000-0000-0000-0000-000000000002'),
  'open', 'a later hold on a new schedule version opens a fresh alert');

update public.irrigation_schedules
set status = 'cancelled',
    hold_reason = null,
    held_at = null,
    cancelled_at = pg_catalog.clock_timestamp(),
    cancelled_by = '19000000-0000-0000-0000-000000000003',
    cancellation_reason = 'Cancelled after second hold',
    updated_by = '19000000-0000-0000-0000-000000000003'
where id = '9a000000-0000-0000-0000-000000000001';

insert into public.irrigation_schedule_history (
  farm_id, schedule_id, schedule_version_id, event_type,
  previous_status, new_status, actor_type, actor_user_id, reason, metadata, occurred_at
) values (
  '39000000-0000-0000-0000-000000000001',
  '9a000000-0000-0000-0000-000000000001',
  '9b000000-0000-0000-0000-000000000002',
  'held_cancelled', 'held', 'cancelled', 'user',
  '19000000-0000-0000-0000-000000000003',
  'Cancelled after second hold', '{}'::jsonb,
  pg_catalog.clock_timestamp()
);

select is((select status from public.alerts
  where deduplication_key = 'schedule:9a000000-0000-0000-0000-000000000001:version:9b000000-0000-0000-0000-000000000002'),
  'resolved', 'cancelling the second held version resolves its own alert');
select is((select count(*)::integer from public.alerts
  where schedule_id = '9a000000-0000-0000-0000-000000000001'), 2,
  'a rescheduled occurrence keeps separate alert history for each version');

-- Trusted mains telemetry opens a station power alert and a later confirmed
-- restoration resolves that same incident.
insert into public.devices (
  id, farm_id, station_id, device_role, device_type, name, enabled
) values (
  '97000000-0000-0000-0000-000000000001',
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000001',
  'station_controller', 'raspberry_pi', 'Alerts Controller', true
);

insert into public.sensors (
  id, farm_id, device_id, code, measurement_type, unit, enabled
) values (
  'b7000000-0000-0000-0000-000000000001',
  '39000000-0000-0000-0000-000000000001',
  '97000000-0000-0000-0000-000000000001',
  'mains', 'mains_power_present', 'boolean', true
);

insert into public.sensor_readings (
  farm_id, sensor_id, source_reading_id, recorded_at, value, quality
) values (
  '39000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'c7000000-0000-0000-0000-000000000001',
  pg_catalog.clock_timestamp(), 0, 'valid'
);

insert into public.station_power_state (farm_id, station_id)
values ('39000000-0000-0000-0000-000000000001',
        '79000000-0000-0000-0000-000000000001')
on conflict (station_id) do nothing;

update public.station_power_state
set mains_status = 'unavailable',
    device_id = '97000000-0000-0000-0000-000000000001',
    sensor_id = 'b7000000-0000-0000-0000-000000000001',
    source_reading_id = 'c7000000-0000-0000-0000-000000000001',
    reported_at = (select recorded_at from public.sensor_readings
      where sensor_id = 'b7000000-0000-0000-0000-000000000001'
        and source_reading_id = 'c7000000-0000-0000-0000-000000000001'),
    received_at = (select received_at from public.sensor_readings
      where sensor_id = 'b7000000-0000-0000-0000-000000000001'
        and source_reading_id = 'c7000000-0000-0000-0000-000000000001')
where station_id = '79000000-0000-0000-0000-000000000001';

select is((select status from public.alerts
  where source_type = 'station' and category = 'power'),
  'open', 'trusted mains-power loss creates a station-level alert');

insert into public.sensor_readings (
  farm_id, sensor_id, source_reading_id, recorded_at, value, quality
) values (
  '39000000-0000-0000-0000-000000000001',
  'b7000000-0000-0000-0000-000000000001',
  'c7000000-0000-0000-0000-000000000002',
  pg_catalog.clock_timestamp(), 1, 'valid'
);

update public.station_power_state
set mains_status = 'available',
    source_reading_id = 'c7000000-0000-0000-0000-000000000002',
    reported_at = (select recorded_at from public.sensor_readings
      where sensor_id = 'b7000000-0000-0000-0000-000000000001'
        and source_reading_id = 'c7000000-0000-0000-0000-000000000002'),
    received_at = (select received_at from public.sensor_readings
      where sensor_id = 'b7000000-0000-0000-0000-000000000001'
        and source_reading_id = 'c7000000-0000-0000-0000-000000000002')
where station_id = '79000000-0000-0000-0000-000000000001';

select is((select status from public.alerts
  where source_type = 'station' and category = 'power'),
  'resolved', 'trusted mains-power restoration resolves the original station alert');
select is((select count(*)::integer from public.alert_events
  where event_type in ('mains_power_lost', 'mains_power_restored')), 2,
  'power loss and restoration are preserved as separate alert events');
select is((select count(*)::integer from public.notification_deliveries
  where channel = 'push' and status = 'suppressed'),
  (select count(*)::integer from public.notifications),
  'power and schedule notifications remain queued as suppressed without push opt-in');
select is((select count(*)::integer from public.notification_deliveries
  where status in ('pending', 'attempted', 'accepted', 'failed')), 0,
  'power and schedule alerts do not trigger external delivery without push opt-in');


-- A safety stop that cannot be queued is a critical alert, not a claim that
-- the pump has stopped. The operation remains in an uncertain state.
update public.station_operations
set status = 'state_uncertain'
where id = '89000000-0000-0000-0000-000000000003';

insert into public.station_operation_history (
  farm_id, station_id, operation_id, event_type, previous_status,
  new_status, actor_type, reason, metadata, occurred_at
) values (
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000001',
  '89000000-0000-0000-0000-000000000003',
  'safety_stop_requested_without_controller',
  'starting', 'state_uncertain', 'system',
  'No active controller was available to queue the safety stop',
  '{"reason_code":"controller_unavailable"}'::jsonb,
  pg_catalog.clock_timestamp()
);

select is((select title from public.alerts
  where operation_id = '89000000-0000-0000-0000-000000000003'),
  'Safety stop could not be queued',
  'missing controller produces an explicit critical safety alert');
select is((select status from public.station_operations
  where id = '89000000-0000-0000-0000-000000000003'),
  'state_uncertain',
  'a safety-stop alert does not falsely mark the pump as stopped');


insert into public.station_operation_history (
  farm_id, station_id, operation_id, event_type, previous_status,
  new_status, actor_type, reason, metadata, occurred_at
) values (
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000001',
  '89000000-0000-0000-0000-000000000003',
  'independent_feedback_reports_pump_on',
  'state_uncertain', 'state_uncertain', 'system',
  'Independent feedback still reports pump on',
  '{"evidence":"independent_feedback"}'::jsonb,
  pg_catalog.clock_timestamp()
);

select is((select occurrence_count from public.alerts
  where operation_id = '89000000-0000-0000-0000-000000000003'),
  2, 'repeated independent pump-on evidence updates the same safety incident');
select is((select count(*)::integer from public.notifications
  where alert_id = (select id from public.alerts
    where operation_id = '89000000-0000-0000-0000-000000000003')),
  4, 'first independent pump-on evidence notifies members about the critical state');

insert into public.station_operation_history (
  farm_id, station_id, operation_id, event_type, previous_status,
  new_status, actor_type, reason, metadata, occurred_at
) values (
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000001',
  '89000000-0000-0000-0000-000000000003',
  'independent_feedback_reports_pump_on',
  'state_uncertain', 'state_uncertain', 'system',
  'Independent feedback still reports pump on',
  '{"evidence":"independent_feedback"}'::jsonb,
  pg_catalog.clock_timestamp()
);

select is((select occurrence_count from public.alerts
  where operation_id = '89000000-0000-0000-0000-000000000003'),
  3, 'a repeated pump-on report is retained in the same alert history');
select is((select count(*)::integer from public.notifications
  where alert_id = (select id from public.alerts
    where operation_id = '89000000-0000-0000-0000-000000000003')),
  4, 'subsequent identical pump-on reports do not spam duplicate inbox items');


-- A confirmed automatic continuation resolves the parent operation's power
-- interruption alert only after the child operation receives start evidence.
insert into public.pump_stations (id, farm_id, name) values
  ('79000000-0000-0000-0000-000000000002',
   '39000000-0000-0000-0000-000000000001', 'Recovery Alerts Station');

insert into public.station_operations (
  id, farm_id, station_id, source, status, requested_by_user_id,
  auto_restart_after_power_loss, requested_duration_seconds,
  remaining_duration_seconds, stop_deadline_at, started_at,
  start_received_at, ended_at, end_received_at, end_reason, idempotency_key
) values (
  '89000000-0000-0000-0000-000000000006',
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000002',
  'manual', 'interrupted', '19000000-0000-0000-0000-000000000002',
  true, 600, 300, pg_catalog.clock_timestamp() - interval '1 minute',
  pg_catalog.clock_timestamp() - interval '6 minutes',
  pg_catalog.clock_timestamp() - interval '6 minutes',
  pg_catalog.clock_timestamp() - interval '1 minute',
  pg_catalog.clock_timestamp() - interval '1 minute',
  'power_loss', '99000000-0000-0000-0000-000000000006'
);

insert into public.station_operation_history (
  farm_id, station_id, operation_id, event_type, previous_status,
  new_status, actor_type, reason, metadata, occurred_at
) values (
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000002',
  '89000000-0000-0000-0000-000000000006',
  'operation_interrupted', 'running', 'interrupted', 'system',
  'power_loss', '{}'::jsonb, pg_catalog.clock_timestamp()
);

select is((select status from public.alerts
  where deduplication_key = 'operation:89000000-0000-0000-0000-000000000006'),
  'open', 'confirmed power-loss interruption creates a parent operation alert');

insert into public.station_operations (
  id, farm_id, station_id, resumed_from_operation_id, source, status,
  auto_restart_after_power_loss, requested_duration_seconds,
  remaining_duration_seconds, stop_deadline_at, started_at,
  start_received_at, idempotency_key
) values (
  '89000000-0000-0000-0000-000000000007',
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000002',
  '89000000-0000-0000-0000-000000000006',
  'automatic_power_recovery', 'running', true,
  300, 300, pg_catalog.clock_timestamp() + interval '5 minutes',
  pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp(),
  '99000000-0000-0000-0000-000000000007'
);

insert into public.station_operation_history (
  farm_id, station_id, operation_id, event_type, previous_status,
  new_status, actor_type, reason, metadata, occurred_at
) values (
  '39000000-0000-0000-0000-000000000001',
  '79000000-0000-0000-0000-000000000002',
  '89000000-0000-0000-0000-000000000007',
  'operation_start_confirmed', 'starting', 'running', 'system',
  'Independent actuator feedback confirmed automatic recovery start',
  '{}'::jsonb, pg_catalog.clock_timestamp()
);

select is((select status from public.alerts
  where deduplication_key = 'operation:89000000-0000-0000-0000-000000000006'),
  'resolved', 'independent feedback confirming automatic recovery resolves the parent alert');

select throws_ok(
  'update public.alert_events set summary = ''tampered''',
  '23514', 'alert_event_is_immutable',
  'alert event history cannot be changed or deleted'
);

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '19000000-0000-0000-0000-000000000002', true);
insert into public.user_notification_settings (user_id, timezone, silent_mode,
  quiet_hours_start, quiet_hours_end)
values ('19000000-0000-0000-0000-000000000002', 'Europe/Athens', true,
  '22:00', '07:00');
select is((select silent_mode from public.user_notification_settings
  where user_id = '19000000-0000-0000-0000-000000000002'), true,
  'users can configure their own silent mode and quiet hours');
select throws_ok(
  $$insert into public.user_notification_settings (user_id, timezone)
    values ('19000000-0000-0000-0000-000000000002', 'Not/A_Timezone')$$,
  '22023', 'invalid_notification_timezone',
  'invalid notification timezones are rejected'
);
reset role;


-- Ending farm membership revokes access to that farm's inbox and shared alerts
-- immediately, while personal preferences remain self-scoped.
update public.farm_members
set ended_at = pg_catalog.clock_timestamp(),
    ended_by = '19000000-0000-0000-0000-000000000001',
    end_reason = 'removed_for_access_test'
where id = '49000000-0000-0000-0000-000000000002';

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub',
  '19000000-0000-0000-0000-000000000002', true);
select is((select count(*)::integer from public.notifications), 0,
  'ended members immediately lose access to their former farm inbox');
select is((select count(*)::integer from public.alerts), 0,
  'ended members immediately lose access to shared farm alerts');
select is((select count(*)::integer from public.user_notification_preferences), 1,
  'ending farm membership does not expose or delete personal preferences');
reset role;

select * from finish();
rollback;
