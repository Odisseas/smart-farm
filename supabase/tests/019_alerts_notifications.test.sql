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
  start_received_at, ended_at, end_received_at, end_reason, idempotency_key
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
   'power_loss', '99000000-0000-0000-0000-000000000001'),
  ('89000000-0000-0000-0000-000000000002',
   '39000000-0000-0000-0000-000000000001',
   '79000000-0000-0000-0000-000000000001',
   'manual', 'interrupted', '19000000-0000-0000-0000-000000000002',
   false, 600, 300, pg_catalog.clock_timestamp() - interval '5 minutes',
   pg_catalog.clock_timestamp() - interval '10 minutes',
   pg_catalog.clock_timestamp() - interval '10 minutes',
   pg_catalog.clock_timestamp() - interval '5 minutes',
   pg_catalog.clock_timestamp() - interval '5 minutes',
   'manual_pause', '99000000-0000-0000-0000-000000000002');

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

select is((select count(*)::integer from public.alerts
  where farm_id = '39000000-0000-0000-0000-000000000001'), 2,
  'confirmed operation interruptions create shared farm alerts');
select is((select count(*)::integer from public.alert_events
  where farm_id = '39000000-0000-0000-0000-000000000001'), 2,
  'each trusted history event is retained once');
select is((select count(*)::integer from public.notifications
  where farm_id = '39000000-0000-0000-0000-000000000001'), 3,
  'eligible Operators and Managers receive separate inbox items, respecting opt-out');
select is((select count(*)::integer from public.notification_deliveries), 0,
  'no push or email delivery is claimed before a provider-backed worker exists');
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
select is((select count(*)::integer from public.alerts
  where category = 'irrigation' and status = 'open'), 1,
  'confirmed manual interruption remains visible as an open alert');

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

select * from finish();
rollback;
