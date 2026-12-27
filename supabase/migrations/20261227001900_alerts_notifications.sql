-- Shared farm alerts, independent member acknowledgements and personal inbox.
-- Operational alerts are emitted only from committed, trusted state/evidence
-- history. No push/email provider is assumed or invoked by this migration.

begin;

-- ---------------------------------------------------------------------------
-- Shared alerts and their immutable event history
-- ---------------------------------------------------------------------------

create table public.alerts (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  station_id uuid,
  schedule_id uuid,
  operation_id uuid,
  source_type text not null,
  category text not null,
  severity text not null,
  status text not null default 'open',
  deduplication_key text not null,
  title text not null,
  summary text not null,
  first_occurred_at timestamptz not null,
  last_occurred_at timestamptz not null,
  occurrence_count integer not null default 1,
  context jsonb not null default '{}'::jsonb,
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete restrict,
  resolved_reason text,
  created_at timestamptz not null default pg_catalog.now(),
  constraint alerts_id_farm_unique unique (id, farm_id),
  constraint alerts_station_same_farm foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint alerts_schedule_same_farm foreign key (schedule_id, farm_id)
    references public.irrigation_schedules(id, farm_id) on delete restrict,
  constraint alerts_operation_same_farm foreign key (operation_id, farm_id)
    references public.station_operations(id, farm_id) on delete restrict,
  constraint alerts_source_type_valid check (source_type in ('station', 'schedule', 'operation')),
  constraint alerts_category_valid check (
    category in ('power', 'irrigation', 'safety', 'connectivity', 'device_health', 'administration')
  ),
  constraint alerts_severity_valid check (severity in ('info', 'warning', 'critical')),
  constraint alerts_status_valid check (status in ('open', 'resolved')),
  constraint alerts_deduplication_key_valid check (
    pg_catalog.length(pg_catalog.btrim(deduplication_key)) between 1 and 200
  ),
  constraint alerts_title_length check (
    pg_catalog.length(pg_catalog.btrim(title)) between 1 and 160
  ),
  constraint alerts_summary_length check (
    pg_catalog.length(pg_catalog.btrim(summary)) between 1 and 1000
  ),
  constraint alerts_occurrence_count_positive check (occurrence_count > 0),
  constraint alerts_context_object check (
    pg_catalog.jsonb_typeof(context) = 'object'
    and pg_catalog.pg_column_size(context) <= 4096
  ),
  constraint alerts_resolution_consistency check (
    (status = 'open' and resolved_at is null and resolved_by is null and resolved_reason is null)
    or (status = 'resolved' and resolved_at is not null)
  )
);

create unique index alerts_farm_deduplication_key_idx
  on public.alerts (farm_id, deduplication_key);
create index alerts_farm_status_time_idx
  on public.alerts (farm_id, status, last_occurred_at desc);
create index alerts_station_status_time_idx
  on public.alerts (farm_id, station_id, status, last_occurred_at desc)
  where station_id is not null;
create index alerts_schedule_status_time_idx
  on public.alerts (farm_id, schedule_id, status, last_occurred_at desc)
  where schedule_id is not null;

create table public.alert_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  alert_id uuid not null,
  source_event_key text not null,
  source_event_id uuid,
  event_type text not null,
  summary text not null,
  occurred_at timestamptz not null,
  context jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default pg_catalog.now(),
  constraint alert_events_alert_same_farm foreign key (alert_id, farm_id)
    references public.alerts(id, farm_id) on delete restrict,
  constraint alert_events_id_farm_alert_unique unique (id, farm_id, alert_id),
  constraint alert_events_source_event_once unique (farm_id, source_event_key),
  constraint alert_events_source_event_key_length check (
    pg_catalog.length(pg_catalog.btrim(source_event_key)) between 1 and 200
  ),
  constraint alert_events_event_type_valid check (
    pg_catalog.length(pg_catalog.btrim(event_type)) between 1 and 100
  ),
  constraint alert_events_summary_length check (
    pg_catalog.length(pg_catalog.btrim(summary)) between 1 and 1000
  ),
  constraint alert_events_context_object check (
    pg_catalog.jsonb_typeof(context) = 'object'
    and pg_catalog.pg_column_size(context) <= 4096
  )
);

create index alert_events_alert_time_idx
  on public.alert_events (farm_id, alert_id, occurred_at desc);

create function public.guard_immutable_alert_event()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '23514', message = 'alert_event_is_immutable';
end;
$$;

revoke all on function public.guard_immutable_alert_event()
  from public, anon, authenticated, service_role;
create trigger alert_events_immutable
before update or delete on public.alert_events
for each row execute function public.guard_immutable_alert_event();

-- ---------------------------------------------------------------------------
-- Per-membership acknowledgements and recipient-specific inbox
-- ---------------------------------------------------------------------------

create table public.alert_acknowledgements (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  alert_id uuid not null,
  farm_member_id uuid not null,
  acknowledged_by_user_id uuid not null references auth.users(id) on delete restrict,
  acknowledged_at timestamptz not null default pg_catalog.now(),
  note text,
  constraint alert_acknowledgements_alert_same_farm foreign key (alert_id, farm_id)
    references public.alerts(id, farm_id) on delete restrict,
  constraint alert_acknowledgements_member_same_farm foreign key (farm_member_id, farm_id)
    references public.farm_members(id, farm_id) on delete restrict,
  constraint alert_acknowledgements_once unique (alert_id, farm_member_id),
  constraint alert_acknowledgements_note_length check (note is null or pg_catalog.length(note) <= 500)
);

create function public.validate_alert_acknowledgement_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.farm_members fm
    where fm.id = new.farm_member_id
      and fm.farm_id = new.farm_id
      and fm.user_id = new.acknowledged_by_user_id
  ) then
    raise exception using errcode = '23514', message = 'alert_acknowledgement_member_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function public.validate_alert_acknowledgement_member()
  from public, anon, authenticated, service_role;
create trigger alert_acknowledgements_validate_member
before insert on public.alert_acknowledgements
for each row execute function public.validate_alert_acknowledgement_member();

create index alert_acknowledgements_farm_alert_idx
  on public.alert_acknowledgements (farm_id, alert_id, acknowledged_at);

create table public.notifications (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  recipient_user_id uuid not null references auth.users(id) on delete restrict,
  recipient_membership_id uuid not null,
  alert_id uuid not null,
  alert_event_id uuid not null,
  category text not null,
  severity text not null,
  title text not null,
  body text not null,
  recipient_reason text not null,
  idempotency_key text not null,
  created_at timestamptz not null default pg_catalog.now(),
  read_at timestamptz,
  constraint notifications_id_farm_unique unique (id, farm_id),
  constraint notifications_delivery_recipient_unique unique (id, farm_id, recipient_user_id),
  constraint notifications_alert_same_farm foreign key (alert_id, farm_id)
    references public.alerts(id, farm_id) on delete restrict,
  constraint notifications_event_same_alert foreign key (alert_event_id, farm_id, alert_id)
    references public.alert_events(id, farm_id, alert_id) on delete restrict,
  constraint notifications_membership_same_farm foreign key (recipient_membership_id, farm_id)
    references public.farm_members(id, farm_id) on delete restrict,
  constraint notifications_category_valid check (
    category in ('power', 'irrigation', 'safety', 'connectivity', 'device_health', 'administration')
  ),
  constraint notifications_severity_valid check (severity in ('info', 'warning', 'critical')),
  constraint notifications_recipient_reason_valid check (
    recipient_reason in ('operator_operational', 'manager_operational', 'explicit_target')
  ),
  constraint notifications_idempotency_key_length check (
    pg_catalog.length(pg_catalog.btrim(idempotency_key)) between 1 and 200
  ),
  constraint notifications_title_length check (
    pg_catalog.length(pg_catalog.btrim(title)) between 1 and 160
  ),
  constraint notifications_body_length check (
    pg_catalog.length(pg_catalog.btrim(body)) between 1 and 1000
  ),
  constraint notifications_idempotency_unique unique (farm_id, recipient_user_id, idempotency_key)
);

create index notifications_recipient_inbox_idx
  on public.notifications (recipient_user_id, created_at desc);
create index notifications_recipient_unread_idx
  on public.notifications (recipient_user_id, created_at desc)
  where read_at is null;

create function public.validate_notification_recipient_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.farm_members fm
    where fm.id = new.recipient_membership_id
      and fm.farm_id = new.farm_id
      and fm.user_id = new.recipient_user_id
  ) then
    raise exception using errcode = '23514', message = 'notification_recipient_membership_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function public.validate_notification_recipient_membership()
  from public, anon, authenticated, service_role;
create trigger notifications_validate_recipient
before insert on public.notifications
for each row execute function public.validate_notification_recipient_membership();

-- External delivery is deliberately not attempted by this migration. Rows are
-- created only by a future provider-backed worker after channel configuration.
create table public.notification_deliveries (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  notification_id uuid not null,
  recipient_user_id uuid not null references auth.users(id) on delete restrict,
  channel text not null,
  status text not null default 'not_configured',
  attempt_count integer not null default 0,
  next_attempt_at timestamptz,
  last_attempt_at timestamptz,
  accepted_at timestamptz,
  provider_reference text,
  last_error text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint notification_deliveries_notification_same_recipient foreign key (notification_id, farm_id, recipient_user_id)
    references public.notifications(id, farm_id, recipient_user_id) on delete restrict,
  constraint notification_deliveries_channel_valid check (channel in ('push', 'email')),
  constraint notification_deliveries_status_valid check (
    status in ('not_configured', 'pending', 'attempted', 'accepted', 'failed', 'suppressed')
  ),
  constraint notification_deliveries_attempt_count_nonnegative check (attempt_count >= 0),
  constraint notification_deliveries_attempt_timestamps check (
    (attempt_count = 0 and last_attempt_at is null)
    or (attempt_count > 0 and last_attempt_at is not null)
  ),
  constraint notification_deliveries_accepted_timestamp check (
    (status = 'accepted' and accepted_at is not null)
    or (status <> 'accepted' and accepted_at is null)
  ),
  constraint notification_deliveries_retry_time check (
    next_attempt_at is null or status in ('pending', 'failed')
  ),
  constraint notification_deliveries_once unique (notification_id, channel)
);

create index notification_deliveries_pending_idx
  on public.notification_deliveries (next_attempt_at, created_at)
  where status in ('pending', 'failed');

create trigger notification_deliveries_set_updated_at
before update on public.notification_deliveries
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Personal preferences. Missing rows use safe defaults: in-app enabled,
-- external channels disabled. Quiet hours never suppress the in-app inbox.
-- ---------------------------------------------------------------------------

create table public.user_notification_preferences (
  user_id uuid not null references auth.users(id) on delete restrict,
  category text not null,
  channel text not null,
  enabled boolean not null,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint user_notification_preferences_pk primary key (user_id, category, channel),
  constraint user_notification_preferences_category_valid check (
    category in ('power', 'irrigation', 'safety', 'connectivity', 'device_health', 'administration')
  ),
  constraint user_notification_preferences_channel_valid check (
    channel in ('in_app', 'push', 'email')
  )
);

create table public.user_notification_settings (
  user_id uuid primary key references auth.users(id) on delete restrict,
  timezone text not null default 'UTC',
  silent_mode boolean not null default false,
  quiet_hours_start time,
  quiet_hours_end time,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint user_notification_settings_quiet_hours_pair check (
    (quiet_hours_start is null and quiet_hours_end is null)
    or (quiet_hours_start is not null and quiet_hours_end is not null
        and quiet_hours_start <> quiet_hours_end)
  )
);

create function public.validate_user_notification_timezone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from pg_catalog.pg_timezone_names tz where tz.name = new.timezone
  ) then
    raise exception using errcode = '22023', message = 'invalid_notification_timezone';
  end if;
  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

revoke all on function public.validate_user_notification_timezone()
  from public, anon, authenticated, service_role;
create trigger user_notification_settings_validate
before insert or update on public.user_notification_settings
for each row execute function public.validate_user_notification_timezone();

create function public.set_user_notification_preference_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

revoke all on function public.set_user_notification_preference_updated_at()
  from public, anon, authenticated, service_role;
create trigger user_notification_preferences_updated_at
before update on public.user_notification_preferences
for each row execute function public.set_user_notification_preference_updated_at();

-- ---------------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------------

alter table public.alerts enable row level security;
alter table public.alert_events enable row level security;
alter table public.alert_acknowledgements enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.user_notification_preferences enable row level security;
alter table public.user_notification_settings enable row level security;

create policy alerts_active_farm_read on public.alerts
  for select to authenticated using (public.is_active_farm_member(farm_id));
create policy alert_events_active_farm_read on public.alert_events
  for select to authenticated using (public.is_active_farm_member(farm_id));
create policy alert_acknowledgements_active_farm_read on public.alert_acknowledgements
  for select to authenticated using (public.is_active_farm_member(farm_id));
create policy notifications_service_delivery_read on public.notifications
  for select to service_role using (true);
create policy notification_deliveries_service_access on public.notification_deliveries
  for all to service_role using (true) with check (true);
create policy notifications_recipient_read on public.notifications
  for select to authenticated
  using (recipient_user_id = auth.uid() and public.is_active_farm_member(farm_id));
create policy notifications_recipient_read_state on public.notifications
  for update to authenticated
  using (recipient_user_id = auth.uid() and public.is_active_farm_member(farm_id))
  with check (recipient_user_id = auth.uid() and public.is_active_farm_member(farm_id));
create policy user_notification_preferences_self on public.user_notification_preferences
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
create policy user_notification_settings_self on public.user_notification_settings
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

revoke all on public.alerts, public.alert_events, public.alert_acknowledgements,
  public.notifications, public.notification_deliveries,
  public.user_notification_preferences, public.user_notification_settings
  from public, anon, authenticated, service_role;

grant select on public.alerts, public.alert_events, public.alert_acknowledgements
  to authenticated;
grant select on public.notifications to authenticated, service_role;
grant update (read_at) on public.notifications to authenticated;
grant select, insert, update, delete on public.user_notification_preferences
  to authenticated;
grant select, insert, update, delete on public.user_notification_settings
  to authenticated;
grant select, insert, update on public.notification_deliveries to service_role;

-- ---------------------------------------------------------------------------
-- Internal event creation and recipient fan-out
-- ---------------------------------------------------------------------------

create function public.emit_operational_alert_event(
  p_farm_id uuid,
  p_station_id uuid,
  p_schedule_id uuid,
  p_operation_id uuid,
  p_source_type text,
  p_category text,
  p_severity text,
  p_deduplication_key text,
  p_source_event_key text,
  p_source_event_id uuid,
  p_event_type text,
  p_title text,
  p_summary text,
  p_occurred_at timestamptz,
  p_context jsonb default '{}'::jsonb,
  p_resolve boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alert_id uuid;
  v_event_id uuid;
  v_created boolean := false;
begin
  if p_farm_id is null or p_source_type not in ('station', 'schedule', 'operation')
     or p_category not in ('power', 'irrigation', 'safety', 'connectivity', 'device_health', 'administration')
     or p_severity not in ('info', 'warning', 'critical')
     or p_deduplication_key is null or p_source_event_key is null
     or p_event_type is null or p_title is null or p_summary is null
     or p_occurred_at is null
     or pg_catalog.jsonb_typeof(coalesce(p_context, '{}'::jsonb)) <> 'object' then
    raise exception using errcode = '22023', message = 'invalid_operational_alert_event';
  end if;

  -- Fast idempotency check. The unique event key is authoritative even when
  -- a source retries after the alert projection has already been updated.
  select ae.alert_id into v_alert_id
  from public.alert_events ae
  where ae.farm_id = p_farm_id
    and ae.source_event_key = p_source_event_key;
  if found then
    return v_alert_id;
  end if;

  insert into public.alerts (
    farm_id, station_id, schedule_id, operation_id, source_type,
    category, severity, status, deduplication_key, title, summary,
    first_occurred_at, last_occurred_at, context,
    resolved_at, resolved_by, resolved_reason
  ) values (
    p_farm_id, p_station_id, p_schedule_id, p_operation_id, p_source_type,
    p_category, p_severity,
    case when p_resolve then 'resolved' else 'open' end,
    p_deduplication_key, p_title, p_summary,
    p_occurred_at, p_occurred_at, coalesce(p_context, '{}'::jsonb),
    case when p_resolve then p_occurred_at else null end,
    case when p_resolve then nullif(coalesce(p_context, '{}'::jsonb)->>'actor_user_id', '')::uuid else null end,
    case when p_resolve then p_event_type else null end
  )
  on conflict (farm_id, deduplication_key) do nothing
  returning id into v_alert_id;

  if found then
    v_created := true;
  else
    select a.id into v_alert_id
    from public.alerts a
    where a.farm_id = p_farm_id
      and a.deduplication_key = p_deduplication_key
    for update;
    if not found then
      raise exception using errcode = '40001', message = 'operational_alert_concurrent_insert_retry';
    end if;
  end if;

  insert into public.alert_events (
    farm_id, alert_id, source_event_key, source_event_id,
    event_type, summary, occurred_at, context
  ) values (
    p_farm_id, v_alert_id, p_source_event_key, p_source_event_id,
    p_event_type, p_summary, p_occurred_at, coalesce(p_context, '{}'::jsonb)
  )
  on conflict (farm_id, source_event_key) do nothing
  returning id into v_event_id;

  if v_event_id is null then
    return v_alert_id;
  end if;

  -- Only a newly recorded event advances an existing alert's projection.
  -- Replayed source events therefore cannot inflate occurrence_count.
  if not v_created then
    update public.alerts
    set last_occurred_at = greatest(last_occurred_at, p_occurred_at),
        occurrence_count = occurrence_count + 1,
        category = p_category,
        title = p_title,
        summary = p_summary,
        severity = p_severity,
        context = coalesce(p_context, '{}'::jsonb),
        status = case when p_resolve then 'resolved' else status end,
        resolved_at = case when p_resolve then p_occurred_at else resolved_at end,
        resolved_by = case when p_resolve then coalesce(
          nullif(coalesce(p_context, '{}'::jsonb)->>'actor_user_id', '')::uuid,
          resolved_by
        ) else resolved_by end,
        resolved_reason = case when p_resolve then p_event_type else resolved_reason end
    where id = v_alert_id;
  end if;

  -- Repeated independent pump-on reports update the same safety incident but
  -- do not generate a fresh inbox item for every telemetry/evidence sample.
  if p_event_type = 'independent_feedback_reports_pump_on'
     and exists (
       select 1 from public.alert_events ae
       where ae.farm_id = p_farm_id
         and ae.alert_id = v_alert_id
         and ae.event_type = p_event_type
         and ae.id <> v_event_id
     ) then
    return v_alert_id;
  end if;

  -- Manager inherits operational eligibility; Owner receives this stream only
  -- when also assigned Manager. Viewer receives no general operational stream.
  insert into public.notifications (
    farm_id, recipient_user_id, recipient_membership_id,
    alert_id, alert_event_id, category, severity, title, body,
    recipient_reason, idempotency_key
  )
  select
    p_farm_id, fm.user_id, fm.id, v_alert_id, v_event_id,
    p_category, p_severity, p_title, p_summary,
    case when bool_or(fmr.role = 'manager')
      then 'manager_operational' else 'operator_operational' end,
    p_source_event_key
  from public.farm_members fm
  join public.farm_member_roles fmr
    on fmr.farm_member_id = fm.id
   and fmr.revoked_at is null
  left join public.user_notification_preferences pref
    on pref.user_id = fm.user_id
   and pref.category = p_category
   and pref.channel = 'in_app'
  where fm.farm_id = p_farm_id
    and fm.ended_at is null
    and fmr.role in ('manager', 'operator')
    and coalesce(pref.enabled, true)
  group by fm.id, fm.user_id, pref.enabled
  on conflict (farm_id, recipient_user_id, idempotency_key) do nothing;

  return v_alert_id;
end;
$$;

revoke all on function public.emit_operational_alert_event(
  uuid,uuid,uuid,uuid,text,text,text,text,text,uuid,text,text,text,timestamptz,jsonb,boolean
) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Confirmed operation and schedule events become alerts.
-- ---------------------------------------------------------------------------

create function public.handle_station_operation_alert_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_operation public.station_operations%rowtype;
  v_parent public.station_operations%rowtype;
  v_category text;
  v_severity text;
  v_title text;
  v_summary text;
  v_key text;
  v_resolve boolean := false;
begin
  select o.* into v_operation
  from public.station_operations o
  where o.id = new.operation_id and o.farm_id = new.farm_id;
  if not found then return new; end if;

  if new.event_type = 'operation_interrupted' then
    v_category := case when new.reason = 'power_loss' then 'power' else 'irrigation' end;
    v_severity := case
      when new.reason = 'manual_pause' then 'info'
      when new.reason in ('power_loss', 'safety_interlock', 'controller_fault') then 'critical'
      else 'warning'
    end;
    v_title := case when new.reason = 'manual_pause'
      then 'Irrigation paused' else 'Irrigation interrupted' end;
    v_summary := case when new.reason = 'manual_pause'
      then 'Independent feedback confirmed the requested pause.'
      else coalesce(nullif(new.reason, ''), 'The operation was interrupted.') end;
    v_key := 'operation:' || new.operation_id::text;
    v_resolve := new.reason = 'manual_pause';
  elsif new.event_type in ('start_not_confirmed', 'start_command_failed', 'start_command_expired')
        and v_operation.schedule_id is null then
    v_category := 'safety';
    v_severity := 'warning';
    v_title := 'Irrigation start failed';
    v_summary := coalesce(nullif(new.reason, ''), 'The pump start was not confirmed.');
    v_key := 'operation:' || new.operation_id::text;
  elsif new.event_type = 'stop_command_failed_state_uncertain' then
    v_category := 'safety';
    v_severity := 'critical';
    v_title := 'Pump stop not confirmed';
    v_summary := coalesce(nullif(new.reason, ''), 'The controller could not confirm the stop.');
    v_key := 'operation:' || new.operation_id::text;
  elsif new.event_type in (
    'safety_stop_requested',
    'safety_stop_requested_without_controller',
    'safety_stop_requested_without_active_controller',
    'safety_stop_requested_without_active_pump_relay',
    'independent_feedback_reports_pump_on'
  ) then
    v_category := 'safety';
    v_severity := 'critical';
    v_title := case
      when new.event_type = 'independent_feedback_reports_pump_on'
        then 'Pump is still reported on'
      when new.event_type = 'safety_stop_requested'
        then 'Safety stop requested; confirmation pending'
      else 'Safety stop could not be queued'
    end;
    v_summary := case
      when new.event_type = 'independent_feedback_reports_pump_on'
        then 'Independent feedback reports the pump is still on. The station remains occupied until a confirmed stop.'
      when new.event_type = 'safety_stop_requested'
        then 'A safety stop command was queued, but physical stop confirmation is still required.'
      else 'A safety stop command could not be queued. The physical pump state remains uncertain.'
    end;
    v_key := 'operation:' || new.operation_id::text;
  elsif new.event_type in ('automatic_recovery_held', 'automatic_recovery_skipped') then
    v_category := 'power';
    v_severity := 'warning';
    v_title := 'Automatic recovery not completed';
    v_summary := coalesce(nullif(new.reason, ''), 'Automatic recovery was not started.');
    v_key := 'operation:' || new.operation_id::text;
  elsif new.event_type = 'stop_confirmed' then
    v_category := 'irrigation';
    v_severity := 'info';
    v_title := 'Irrigation stop confirmed';
    v_summary := coalesce(nullif(new.reason, ''), 'Independent feedback confirmed the pump stop.');
    v_key := 'operation:' || new.operation_id::text;
    v_resolve := true;
  elsif new.event_type = 'operation_start_confirmed'
        and v_operation.source in ('automatic_power_recovery', 'manual_resume')
        and v_operation.resumed_from_operation_id is not null then
    select o.* into v_parent
    from public.station_operations o
    where o.id = v_operation.resumed_from_operation_id
      and o.farm_id = new.farm_id;
    v_category := case when v_operation.source = 'automatic_power_recovery'
      then 'power' else 'irrigation' end;
    v_severity := 'info';
    v_title := case when v_operation.source = 'automatic_power_recovery'
      then 'Irrigation recovery confirmed' else 'Irrigation resumed' end;
    v_summary := 'Independent actuator feedback confirmed the resumed operation.';
    v_key := 'operation:' || v_parent.id::text;
    v_resolve := true;
  else
    return new;
  end if;

  perform public.emit_operational_alert_event(
    new.farm_id, new.station_id, v_operation.schedule_id, new.operation_id,
    'operation', v_category, v_severity, v_key,
    'station_operation_history:' || new.id::text, new.id,
    new.event_type, v_title, v_summary, new.occurred_at,
    coalesce(new.metadata, '{}'::jsonb) || jsonb_build_object(
      'actor_user_id', case
        when new.actor_user_id is not null then new.actor_user_id
        when new.reason = 'manual_pause' then v_operation.stop_requested_by
        when new.event_type = 'stop_confirmed' then v_operation.stop_requested_by
        when v_operation.source = 'manual_resume' then v_operation.requested_by_user_id
        else null
      end
    ), v_resolve
  );
  return new;
end;
$$;

revoke all on function public.handle_station_operation_alert_event()
  from public, anon, authenticated, service_role;
create trigger station_operation_alert_events
after insert on public.station_operation_history
for each row execute function public.handle_station_operation_alert_event();

create function public.handle_irrigation_schedule_alert_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_schedule public.irrigation_schedules%rowtype;
  v_version_id uuid;
  v_category text := 'irrigation';
  v_severity text := 'warning';
  v_title text;
  v_summary text;
  v_key text;
  v_resolve boolean := false;
begin
  select s.* into v_schedule
  from public.irrigation_schedules s
  where s.id = new.schedule_id and s.farm_id = new.farm_id;
  if not found then return new; end if;

  select sv.id into v_version_id
  from public.irrigation_schedule_versions sv
  where sv.farm_id = new.farm_id
    and sv.schedule_id = new.schedule_id
    and sv.version = v_schedule.version;
  v_version_id := coalesce(new.schedule_version_id, v_version_id);

  if new.event_type in ('held', 'held_before_start')
     or (new.event_type = 'operation_stop_confirmed' and new.new_status = 'held') then
    v_title := 'Scheduled irrigation held';
    v_summary := coalesce(nullif(new.reason, ''), 'The scheduled irrigation requires attention.');
    v_key := 'schedule:' || new.schedule_id::text || ':version:' ||
      coalesce(v_version_id::text, 'unversioned');
  elsif new.event_type in ('start_command_failed', 'start_command_expired') then
    v_category := 'safety';
    v_title := 'Scheduled irrigation failed to start';
    v_summary := coalesce(nullif(new.reason, ''), 'The scheduled pump start was not confirmed.');
    v_key := 'schedule:' || new.schedule_id::text || ':version:' ||
      coalesce(v_version_id::text, 'unversioned');
  elsif new.event_type in ('held_start_now', 'held_rescheduled', 'held_cancelled',
                            'operation_start_confirmed')
        or (new.event_type = 'operation_stop_confirmed'
            and new.new_status in ('completed', 'cancelled'))
        or (new.event_type = 'edited'
            and new.previous_status = 'held' and new.new_status = 'pending')
        or (new.event_type = 'cancelled' and new.previous_status = 'held') then
    v_title := 'Scheduled irrigation issue resolved';
    v_summary := coalesce(nullif(new.reason, ''), 'The held or failed schedule was resolved.');
    select a.deduplication_key into v_key
    from public.alerts a
    where a.farm_id = new.farm_id
      and a.source_type = 'schedule'
      and a.schedule_id = new.schedule_id
      and a.status = 'open'
    order by a.last_occurred_at desc
    limit 1
    for update;
    if v_key is null then
      return new;
    end if;
    v_resolve := true;
    v_severity := 'info';
  else
    return new;
  end if;

  perform public.emit_operational_alert_event(
    new.farm_id, v_schedule.station_id, new.schedule_id, null,
    'schedule', v_category, v_severity, v_key,
    'irrigation_schedule_history:' || new.id::text, new.id,
    new.event_type, v_title, v_summary, new.occurred_at,
    coalesce(new.metadata, '{}'::jsonb) || jsonb_build_object(
      'actor_user_id', new.actor_user_id
    ), v_resolve
  );
  return new;
end;
$$;

revoke all on function public.handle_irrigation_schedule_alert_event()
  from public, anon, authenticated, service_role;
create trigger irrigation_schedule_alert_events
after insert on public.irrigation_schedule_history
for each row execute function public.handle_irrigation_schedule_alert_event();

-- ---------------------------------------------------------------------------
-- Mains-power transitions open/resolve one station incident.
-- ---------------------------------------------------------------------------

create function public.handle_station_power_alert_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_open_key text;
  v_active_operation boolean;
  v_title text;
  v_summary text;
  v_resolved_alert_id uuid;
begin
  if new.mains_status is not distinct from old.mains_status then
    return new;
  end if;

  if new.mains_status = 'unavailable' then
    select exists (
      select 1 from public.station_operations o
      where o.farm_id = new.farm_id
        and o.station_id = new.station_id
        and o.status in ('running', 'stop_pending', 'state_uncertain')
    ) into v_active_operation;

    perform public.emit_operational_alert_event(
      new.farm_id, new.station_id, null, null,
      'station', 'power', case when v_active_operation then 'critical' else 'warning' end,
      'power:' || new.station_id::text || ':' || new.received_at::text,
      'station_power_state:' || new.station_id::text || ':' || new.received_at::text,
      null, 'mains_power_lost', 'Mains power lost',
      case when v_active_operation
        then 'Mains power was lost while irrigation was active.'
        else 'Mains power is unavailable at this station.'
      end,
      new.received_at, '{}'::jsonb, false
    );
  elsif new.mains_status = 'available' and old.mains_status = 'unavailable' then
    select a.deduplication_key into v_open_key
    from public.alerts a
    where a.farm_id = new.farm_id
      and a.station_id = new.station_id
      and a.source_type = 'station'
      and a.category = 'power'
      and a.status = 'open'
    order by a.last_occurred_at desc
    limit 1
    for update;

    if v_open_key is not null then
      perform public.emit_operational_alert_event(
        new.farm_id, new.station_id, null, null,
        'station', 'power', 'info', v_open_key,
        'station_power_state:' || new.station_id::text || ':' || new.received_at::text,
        null, 'mains_power_restored', 'Mains power restored',
        'Trusted mains-power telemetry confirms power has returned.',
        new.received_at, '{}'::jsonb, true
      );
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.handle_station_power_alert_transition()
  from public, anon, authenticated, service_role;
create trigger station_power_alert_transitions
after update of mains_status on public.station_power_state
for each row execute function public.handle_station_power_alert_transition();

-- ---------------------------------------------------------------------------
-- Member acknowledgement RPC. Identity is derived only from auth.uid().
-- ---------------------------------------------------------------------------

create function public.acknowledge_farm_alert(
  p_alert_id uuid,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_farm_id uuid;
  v_membership_id uuid;
  v_acknowledgement_id uuid;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_note is not null and pg_catalog.length(p_note) > 500 then
    raise exception 'Acknowledgement note is too long' using errcode = '22023';
  end if;

  select a.farm_id into v_farm_id
  from public.alerts a
  where a.id = p_alert_id;
  if not found then
    raise exception 'Alert not found' using errcode = 'P0002';
  end if;

  if not public.has_farm_permission(v_farm_id, 'farm.alerts.acknowledge') then
    raise exception 'Insufficient farm permissions' using errcode = '42501';
  end if;

  select fm.id into v_membership_id
  from public.farm_members fm
  where fm.farm_id = v_farm_id
    and fm.user_id = v_actor
    and fm.ended_at is null
  for update;
  if not found then
    raise exception 'Active farm membership not found' using errcode = '42501';
  end if;

  insert into public.alert_acknowledgements (
    farm_id, alert_id, farm_member_id, acknowledged_by_user_id, note
  ) values (
    v_farm_id, p_alert_id, v_membership_id, v_actor, nullif(pg_catalog.btrim(p_note), '')
  )
  on conflict (alert_id, farm_member_id) do update
    set note = coalesce(excluded.note, public.alert_acknowledgements.note)
  returning id into v_acknowledgement_id;

  return v_acknowledgement_id;
end;
$$;

revoke all on function public.acknowledge_farm_alert(uuid, text)
  from public, anon, service_role;
grant execute on function public.acknowledge_farm_alert(uuid, text)
  to authenticated;

commit;
