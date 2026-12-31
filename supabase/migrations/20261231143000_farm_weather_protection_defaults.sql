-- Farm-wide weather protection defaults with explicit per-field inheritance.
-- Existing field rows remain custom overrides; this migration does not change irrigation control.

begin;

create table public.farm_weather_protection_defaults (
  farm_id uuid primary key references public.farms(id) on delete cascade,
  rain_enabled boolean not null default false,
  rain_threshold_mm numeric(8,2) not null default 5.00,
  rain_window_minutes integer not null default 60,
  wind_enabled boolean not null default false,
  wind_threshold_kmh numeric(7,2) not null default 25.00,
  wind_recovery_kmh numeric(7,2) not null default 20.00,
  wind_recovery_minutes integer not null default 10,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint farm_weather_rain_threshold_valid check (rain_threshold_mm between 0.10 and 1000),
  constraint farm_weather_rain_window_valid check (rain_window_minutes between 15 and 1440),
  constraint farm_weather_wind_threshold_valid check (wind_threshold_kmh between 1 and 150),
  constraint farm_weather_wind_recovery_valid check (wind_recovery_kmh >= 0 and wind_recovery_kmh < wind_threshold_kmh),
  constraint farm_weather_wind_recovery_window_valid check (wind_recovery_minutes between 5 and 60)
);

insert into public.farm_weather_protection_defaults (farm_id)
select id from public.farms
on conflict (farm_id) do nothing;

alter table public.farm_weather_protection_defaults enable row level security;
revoke all on public.farm_weather_protection_defaults from public, anon, authenticated, service_role;
grant select on public.farm_weather_protection_defaults to authenticated;

create policy farm_weather_protection_defaults_read
on public.farm_weather_protection_defaults for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

alter table public.field_weather_protection_rules
  add column rain_uses_farm_defaults boolean not null default false,
  add column wind_uses_farm_defaults boolean not null default false;

create trigger farm_weather_protection_defaults_set_updated_at
before update on public.farm_weather_protection_defaults
for each row execute function public.set_updated_at();

create or replace function public.save_farm_weather_protection_defaults(
  p_farm_id uuid,
  p_rain_enabled boolean,
  p_rain_threshold_mm numeric,
  p_rain_window_minutes integer,
  p_wind_enabled boolean,
  p_wind_threshold_kmh numeric,
  p_wind_recovery_kmh numeric,
  p_wind_recovery_minutes integer
)
returns public.farm_weather_protection_defaults
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_saved public.farm_weather_protection_defaults%rowtype;
begin
  if auth.uid() is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_rain_enabled is null or p_wind_enabled is null
     or p_rain_threshold_mm is null or p_rain_window_minutes is null
     or p_wind_threshold_kmh is null or p_wind_recovery_kmh is null
     or p_wind_recovery_minutes is null
     or p_rain_threshold_mm not between 0.10 and 1000
     or p_rain_window_minutes not between 15 and 1440
     or p_wind_threshold_kmh not between 1 and 150
     or p_wind_recovery_kmh < 0 or p_wind_recovery_kmh >= p_wind_threshold_kmh
     or p_wind_recovery_minutes not between 5 and 60 then
    raise exception 'invalid_farm_weather_protection_defaults' using errcode = '22023';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.alert_rules.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  insert into public.farm_weather_protection_defaults (
    farm_id, rain_enabled, rain_threshold_mm, rain_window_minutes,
    wind_enabled, wind_threshold_kmh, wind_recovery_kmh, wind_recovery_minutes
  ) values (
    p_farm_id, p_rain_enabled, p_rain_threshold_mm, p_rain_window_minutes,
    p_wind_enabled, p_wind_threshold_kmh, p_wind_recovery_kmh, p_wind_recovery_minutes
  )
  on conflict (farm_id) do update set
    rain_enabled = excluded.rain_enabled,
    rain_threshold_mm = excluded.rain_threshold_mm,
    rain_window_minutes = excluded.rain_window_minutes,
    wind_enabled = excluded.wind_enabled,
    wind_threshold_kmh = excluded.wind_threshold_kmh,
    wind_recovery_kmh = excluded.wind_recovery_kmh,
    wind_recovery_minutes = excluded.wind_recovery_minutes
  returning * into v_saved;
  return v_saved;
end;
$$;

revoke all on function public.save_farm_weather_protection_defaults(uuid,boolean,numeric,integer,boolean,numeric,numeric,integer)
  from public, anon, service_role;
grant execute on function public.save_farm_weather_protection_defaults(uuid,boolean,numeric,integer,boolean,numeric,numeric,integer)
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
  v_farm_rule public.farm_weather_protection_defaults%rowtype;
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

  select d.* into v_farm_rule
  from public.farm_weather_protection_defaults d
  where d.farm_id = new.farm_id;
  if not found then
    return new;
  end if;

  select r.* into v_rule
  from public.field_weather_protection_rules r
  where r.farm_id = new.farm_id
    and r.field_id = v_sensor.field_id
  for update;

  if not found then
    v_rule.rain_enabled := v_farm_rule.rain_enabled;
    v_rule.rain_threshold_mm := v_farm_rule.rain_threshold_mm;
    v_rule.rain_window_minutes := v_farm_rule.rain_window_minutes;
    v_rule.wind_enabled := v_farm_rule.wind_enabled;
    v_rule.wind_threshold_kmh := v_farm_rule.wind_threshold_kmh;
    v_rule.wind_recovery_kmh := v_farm_rule.wind_recovery_kmh;
    v_rule.wind_recovery_minutes := v_farm_rule.wind_recovery_minutes;
  else
    if v_rule.rain_uses_farm_defaults then
      v_rule.rain_enabled := v_farm_rule.rain_enabled;
      v_rule.rain_threshold_mm := v_farm_rule.rain_threshold_mm;
      v_rule.rain_window_minutes := v_farm_rule.rain_window_minutes;
    end if;
    if v_rule.wind_uses_farm_defaults then
      v_rule.wind_enabled := v_farm_rule.wind_enabled;
      v_rule.wind_threshold_kmh := v_farm_rule.wind_threshold_kmh;
      v_rule.wind_recovery_kmh := v_farm_rule.wind_recovery_kmh;
      v_rule.wind_recovery_minutes := v_farm_rule.wind_recovery_minutes;
    end if;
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


comment on table public.farm_weather_protection_defaults is
  'Farm-wide default rainfall and wind alert thresholds. Field-level rules may override each measurement independently.';

commit;
