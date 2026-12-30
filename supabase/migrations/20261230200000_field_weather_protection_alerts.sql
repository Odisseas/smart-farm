-- Field-specific weather protection rules with alert-only evaluation.
-- This migration never pauses, starts, or stops irrigation equipment.

begin;

alter table public.alerts
  drop constraint if exists alerts_source_type_valid;
alter table public.alerts
  add constraint alerts_source_type_valid
  check (source_type in ('station', 'schedule', 'operation', 'field'));

create table public.field_weather_protection_rules (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  field_id uuid not null,
  rain_enabled boolean not null default false,
  rain_threshold_mm numeric(8,2) not null default 5.00,
  rain_window_minutes integer not null default 60,
  wind_enabled boolean not null default false,
  wind_threshold_kmh numeric(7,2) not null default 25.00,
  wind_recovery_kmh numeric(7,2) not null default 20.00,
  wind_recovery_minutes integer not null default 10,
  rain_alert_deduplication_key text,
  wind_alert_deduplication_key text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint field_weather_protection_rules_field_unique unique (field_id),
  constraint field_weather_protection_rules_field_same_farm
    foreign key (field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  constraint field_weather_rain_threshold_valid
    check (rain_threshold_mm between 0.10 and 1000),
  constraint field_weather_rain_window_valid
    check (rain_window_minutes between 15 and 1440),
  constraint field_weather_wind_threshold_valid
    check (wind_threshold_kmh between 1 and 150),
  constraint field_weather_wind_recovery_valid
    check (wind_recovery_kmh >= 0 and wind_recovery_kmh < wind_threshold_kmh),
  constraint field_weather_wind_recovery_window_valid
    check (wind_recovery_minutes between 5 and 60),
  constraint field_weather_alert_keys_length
    check (
      (rain_alert_deduplication_key is null or pg_catalog.length(rain_alert_deduplication_key) <= 200)
      and (wind_alert_deduplication_key is null or pg_catalog.length(wind_alert_deduplication_key) <= 200)
    )
);

create index field_weather_protection_rules_farm_idx
  on public.field_weather_protection_rules (farm_id, field_id);

create trigger field_weather_protection_rules_set_updated_at
before update on public.field_weather_protection_rules
for each row execute function public.set_updated_at();

alter table public.field_weather_protection_rules enable row level security;

create policy field_weather_protection_rules_read
on public.field_weather_protection_rules
for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

revoke all on public.field_weather_protection_rules from public, anon, authenticated, service_role;
grant select on public.field_weather_protection_rules to authenticated;

create or replace function public.emit_operational_alert_event(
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
  if p_farm_id is null or p_source_type not in ('station', 'schedule', 'operation', 'field')
     or p_category not in ('power', 'irrigation', 'safety', 'connectivity', 'device_health', 'administration')
     or p_severity not in ('info', 'warning', 'critical')
     or p_deduplication_key is null or p_source_event_key is null
     or p_event_type is null or p_title is null or p_summary is null
     or p_occurred_at is null
     or pg_catalog.jsonb_typeof(coalesce(p_context, '{}'::jsonb)) <> 'object' then
    raise exception using errcode = '22023', message = 'invalid_operational_alert_event';
  end if;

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

create or replace function public.save_field_weather_protection_rules(
  p_farm_id uuid,
  p_field_id uuid,
  p_rain_enabled boolean,
  p_rain_threshold_mm numeric,
  p_rain_window_minutes integer,
  p_wind_enabled boolean,
  p_wind_threshold_kmh numeric,
  p_wind_recovery_kmh numeric,
  p_wind_recovery_minutes integer
)
returns public.field_weather_protection_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_field_name text;
  v_existing public.field_weather_protection_rules%rowtype;
  v_saved public.field_weather_protection_rules%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_field_id is null
     or p_rain_enabled is null or p_wind_enabled is null
     or p_rain_threshold_mm is null or p_rain_window_minutes is null
     or p_wind_threshold_kmh is null or p_wind_recovery_kmh is null
     or p_wind_recovery_minutes is null
     or p_rain_threshold_mm not between 0.10 and 1000
     or p_rain_window_minutes not between 15 and 1440
     or p_wind_threshold_kmh not between 1 and 150
     or p_wind_recovery_kmh < 0
     or p_wind_recovery_kmh >= p_wind_threshold_kmh
     or p_wind_recovery_minutes not between 5 and 60 then
    raise exception 'invalid_field_weather_protection_rules' using errcode = '22023';
  end if;

  if not public.has_farm_permission(p_farm_id, 'farm.alert_rules.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select f.name into v_field_name
  from public.fields f
  where f.id = p_field_id
    and f.farm_id = p_farm_id
    and f.archived_at is null
  for share;
  if not found then
    raise exception 'field_not_found_or_archived' using errcode = 'P0002';
  end if;

  select r.* into v_existing
  from public.field_weather_protection_rules r
  where r.field_id = p_field_id and r.farm_id = p_farm_id
  for update;

  insert into public.field_weather_protection_rules (
    farm_id, field_id, rain_enabled, rain_threshold_mm, rain_window_minutes,
    wind_enabled, wind_threshold_kmh, wind_recovery_kmh, wind_recovery_minutes
  ) values (
    p_farm_id, p_field_id, p_rain_enabled, p_rain_threshold_mm, p_rain_window_minutes,
    p_wind_enabled, p_wind_threshold_kmh, p_wind_recovery_kmh, p_wind_recovery_minutes
  )
  on conflict (field_id) do update
  set rain_enabled = excluded.rain_enabled,
      rain_threshold_mm = excluded.rain_threshold_mm,
      rain_window_minutes = excluded.rain_window_minutes,
      wind_enabled = excluded.wind_enabled,
      wind_threshold_kmh = excluded.wind_threshold_kmh,
      wind_recovery_kmh = excluded.wind_recovery_kmh,
      wind_recovery_minutes = excluded.wind_recovery_minutes
  returning * into v_saved;

  if not p_rain_enabled and v_existing.rain_alert_deduplication_key is not null then
    perform public.emit_operational_alert_event(
      p_farm_id, null, null, null, 'field', 'irrigation', 'info',
      v_existing.rain_alert_deduplication_key,
      'weather_protection_rule_disabled:' || pg_catalog.gen_random_uuid()::text,
      null, 'weather_protection_rule_disabled',
      'Προστασία από βροχή απενεργοποιήθηκε',
      'Η ειδοποίηση βροχόπτωσης έκλεισε επειδή απενεργοποιήθηκε ο κανόνας.',
      v_now,
      pg_catalog.jsonb_build_object('alert_kind','weather_protection','field_id',p_field_id,'field_name',v_field_name,'weather_rule','rainfall','disabled_by',v_actor),
      true
    );
    update public.field_weather_protection_rules
    set rain_alert_deduplication_key = null
    where id = v_saved.id;
  end if;

  if not p_wind_enabled and v_existing.wind_alert_deduplication_key is not null then
    perform public.emit_operational_alert_event(
      p_farm_id, null, null, null, 'field', 'irrigation', 'info',
      v_existing.wind_alert_deduplication_key,
      'weather_protection_rule_disabled:' || pg_catalog.gen_random_uuid()::text,
      null, 'weather_protection_rule_disabled',
      'Προστασία από άνεμο απενεργοποιήθηκε',
      'Η ειδοποίηση ανέμου έκλεισε επειδή απενεργοποιήθηκε ο κανόνας.',
      v_now,
      pg_catalog.jsonb_build_object('alert_kind','weather_protection','field_id',p_field_id,'field_name',v_field_name,'weather_rule','wind','disabled_by',v_actor),
      true
    );
    update public.field_weather_protection_rules
    set wind_alert_deduplication_key = null
    where id = v_saved.id;
  end if;

  select r.* into v_saved
  from public.field_weather_protection_rules r
  where r.id = v_saved.id;
  return v_saved;
end;
$$;

revoke all on function public.save_field_weather_protection_rules(uuid,uuid,boolean,numeric,integer,boolean,numeric,numeric,integer)
  from public, anon, service_role;
grant execute on function public.save_field_weather_protection_rules(uuid,uuid,boolean,numeric,integer,boolean,numeric,numeric,integer)
  to authenticated;

create or replace function private.evaluate_field_weather_protection_reading()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sensor public.sensors%rowtype;
  v_rule public.field_weather_protection_rules%rowtype;
  v_field_name text;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_rain_total numeric := 0;
  v_wind_recovery_count integer := 0;
  v_wind_recovery_max double precision;
  v_deduplication_key text;
begin
  if new.quality <> 'valid'
     or new.received_at < v_now - interval '10 minutes'
     or new.recorded_at < v_now - interval '10 minutes'
     or new.recorded_at > v_now + interval '2 minutes' then
    return new;
  end if;

  select s.* into v_sensor
  from public.sensors s
  where s.id = new.sensor_id
    and s.farm_id = new.farm_id
    and s.enabled
    and s.retired_at is null
    and s.field_id is not null
    and s.measurement_type in ('rain_mm', 'wind_speed_kmh');
  if not found then
    return new;
  end if;

  select r.* into v_rule
  from public.field_weather_protection_rules r
  where r.farm_id = new.farm_id
    and r.field_id = v_sensor.field_id
  for update;
  if not found then
    return new;
  end if;

  select f.name into v_field_name
  from public.fields f
  where f.id = v_sensor.field_id and f.farm_id = new.farm_id;

  if v_sensor.measurement_type = 'rain_mm' and v_rule.rain_enabled then
    select coalesce(pg_catalog.sum(r.value), 0)
    into v_rain_total
    from public.sensor_readings r
    where r.farm_id = new.farm_id
      and r.sensor_id = v_sensor.id
      and r.quality = 'valid'
      and r.recorded_at >= v_now - pg_catalog.make_interval(mins => v_rule.rain_window_minutes)
      and r.recorded_at <= v_now + interval '2 minutes'
      and r.received_at <= r.recorded_at + interval '10 minutes';

    if v_rain_total >= v_rule.rain_threshold_mm
       and v_rule.rain_alert_deduplication_key is null then
      v_deduplication_key := 'weather_protection:field:' || v_sensor.field_id::text ||
        ':rainfall:' || new.id::text;
      begin
        perform public.emit_operational_alert_event(
          new.farm_id, null, null, null, 'field', 'irrigation', 'warning',
          v_deduplication_key,
          'weather_protection_reading:' || new.id::text || ':rainfall:trigger',
          new.id, 'weather_protection_rainfall_threshold_exceeded',
          'Βροχόπτωση πάνω από το όριο',
          'Η καταγεγραμμένη βροχόπτωση στο χωράφι «' || coalesce(v_field_name, '—') ||
            '» έφτασε τα ' || pg_catalog.round(v_rain_total, 1)::text || ' mm σε ' ||
            v_rule.rain_window_minutes::text || ' λεπτά.',
          new.recorded_at,
          pg_catalog.jsonb_build_object(
            'alert_kind','weather_protection','field_id',v_sensor.field_id,'field_name',v_field_name,
            'weather_rule','rainfall','sensor_id',v_sensor.id,'reading_id',new.id,
            'measured_value',v_rain_total,'threshold_value',v_rule.rain_threshold_mm,
            'window_minutes',v_rule.rain_window_minutes,'unit','mm','recorded_at',new.recorded_at
          ),
          false
        );
        update public.field_weather_protection_rules
        set rain_alert_deduplication_key = v_deduplication_key
        where id = v_rule.id;
      exception when others then
        raise warning 'Weather protection rainfall alert failed for field %: %', v_sensor.field_id, sqlerrm;
      end;
    elsif v_rain_total < v_rule.rain_threshold_mm
       and v_rule.rain_alert_deduplication_key is not null then
      begin
        perform public.emit_operational_alert_event(
          new.farm_id, null, null, null, 'field', 'irrigation', 'info',
          v_rule.rain_alert_deduplication_key,
          'weather_protection_reading:' || new.id::text || ':rainfall:resolved',
          new.id, 'weather_protection_rainfall_threshold_cleared',
          'Βροχόπτωση επέστρεψε κάτω από το όριο',
          'Η βροχόπτωση στο χωράφι «' || coalesce(v_field_name, '—') ||
            '» βρίσκεται πλέον κάτω από το καθορισμένο όριο.',
          new.recorded_at,
          pg_catalog.jsonb_build_object(
            'alert_kind','weather_protection','field_id',v_sensor.field_id,'field_name',v_field_name,
            'weather_rule','rainfall','sensor_id',v_sensor.id,'reading_id',new.id,
            'measured_value',v_rain_total,'threshold_value',v_rule.rain_threshold_mm,
            'window_minutes',v_rule.rain_window_minutes,'unit','mm','recorded_at',new.recorded_at
          ),
          true
        );
        update public.field_weather_protection_rules
        set rain_alert_deduplication_key = null
        where id = v_rule.id;
      exception when others then
        raise warning 'Weather protection rainfall recovery failed for field %: %', v_sensor.field_id, sqlerrm;
      end;
    end if;
  elsif v_sensor.measurement_type = 'wind_speed_kmh' and v_rule.wind_enabled then
    if new.value >= v_rule.wind_threshold_kmh
       and v_rule.wind_alert_deduplication_key is null then
      v_deduplication_key := 'weather_protection:field:' || v_sensor.field_id::text ||
        ':wind:' || new.id::text;
      begin
        perform public.emit_operational_alert_event(
          new.farm_id, null, null, null, 'field', 'irrigation', 'warning',
          v_deduplication_key,
          'weather_protection_reading:' || new.id::text || ':wind:trigger',
          new.id, 'weather_protection_wind_threshold_exceeded',
          'Ισχυρός άνεμος στο χωράφι',
          'Η ταχύτητα ανέμου στο χωράφι «' || coalesce(v_field_name, '—') ||
            '» έφτασε τα ' || pg_catalog.round(new.value::numeric, 1)::text || ' km/h.',
          new.recorded_at,
          pg_catalog.jsonb_build_object(
            'alert_kind','weather_protection','field_id',v_sensor.field_id,'field_name',v_field_name,
            'weather_rule','wind','sensor_id',v_sensor.id,'reading_id',new.id,
            'measured_value',new.value,'threshold_value',v_rule.wind_threshold_kmh,
            'recovery_value',v_rule.wind_recovery_kmh,'recovery_minutes',v_rule.wind_recovery_minutes,
            'unit','km/h','recorded_at',new.recorded_at
          ),
          false
        );
        update public.field_weather_protection_rules
        set wind_alert_deduplication_key = v_deduplication_key
        where id = v_rule.id;
      exception when others then
        raise warning 'Weather protection wind alert failed for field %: %', v_sensor.field_id, sqlerrm;
      end;
    elsif v_rule.wind_alert_deduplication_key is not null
       and new.value <= v_rule.wind_recovery_kmh then
      select pg_catalog.count(*)::integer, pg_catalog.max(r.value)
      into v_wind_recovery_count, v_wind_recovery_max
      from public.sensor_readings r
      where r.farm_id = new.farm_id
        and r.sensor_id = v_sensor.id
        and r.quality = 'valid'
        and r.recorded_at >= v_now - pg_catalog.make_interval(mins => v_rule.wind_recovery_minutes)
        and r.recorded_at <= v_now + interval '2 minutes'
        and r.received_at <= r.recorded_at + interval '10 minutes';

      if v_wind_recovery_count >= 2 and v_wind_recovery_max <= v_rule.wind_recovery_kmh then
        begin
          perform public.emit_operational_alert_event(
            new.farm_id, null, null, null, 'field', 'irrigation', 'info',
            v_rule.wind_alert_deduplication_key,
            'weather_protection_reading:' || new.id::text || ':wind:resolved',
            new.id, 'weather_protection_wind_threshold_cleared',
            'Η ένταση του ανέμου υποχώρησε',
            'Η ταχύτητα ανέμου στο χωράφι «' || coalesce(v_field_name, '—') ||
              '» παρέμεινε κάτω από το όριο επαναφοράς για τουλάχιστον ' ||
              v_rule.wind_recovery_minutes::text || ' λεπτά.',
            new.recorded_at,
            pg_catalog.jsonb_build_object(
              'alert_kind','weather_protection','field_id',v_sensor.field_id,'field_name',v_field_name,
              'weather_rule','wind','sensor_id',v_sensor.id,'reading_id',new.id,
              'measured_value',new.value,'recovery_value',v_rule.wind_recovery_kmh,
              'recovery_minutes',v_rule.wind_recovery_minutes,'unit','km/h','recorded_at',new.recorded_at
            ),
            true
          );
          update public.field_weather_protection_rules
          set wind_alert_deduplication_key = null
          where id = v_rule.id;
        exception when others then
          raise warning 'Weather protection wind recovery failed for field %: %', v_sensor.field_id, sqlerrm;
        end;
      end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.evaluate_field_weather_protection_reading()
  from public, anon, authenticated, service_role;

drop trigger if exists sensor_readings_field_weather_protection
  on public.sensor_readings;

create trigger sensor_readings_field_weather_protection
after insert on public.sensor_readings
for each row
execute function private.evaluate_field_weather_protection_reading();

comment on table public.field_weather_protection_rules is
  'Per-field rainfall and wind thresholds. Evaluation emits alerts only and never controls irrigation.';

commit;
