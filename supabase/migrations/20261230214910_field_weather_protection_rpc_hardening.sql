-- Keep the PostgREST-facing RPC invoker-safe; privileged writes live in private.
begin;

create or replace function private.save_field_weather_protection_rules(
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

revoke all on function private.save_field_weather_protection_rules(uuid,uuid,boolean,numeric,integer,boolean,numeric,numeric,integer)
  from public, anon, authenticated, service_role;
grant usage on schema private to authenticated;
grant execute on function private.save_field_weather_protection_rules(uuid,uuid,boolean,numeric,integer,boolean,numeric,numeric,integer)
  to authenticated;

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
language sql
security invoker
set search_path = ''
as $$
  select private.save_field_weather_protection_rules(
    p_farm_id, p_field_id, p_rain_enabled, p_rain_threshold_mm, p_rain_window_minutes,
    p_wind_enabled, p_wind_threshold_kmh, p_wind_recovery_kmh, p_wind_recovery_minutes
  );
$$;

revoke all on function public.save_field_weather_protection_rules(uuid,uuid,boolean,numeric,integer,boolean,numeric,numeric,integer)
  from public, anon, service_role;
grant execute on function public.save_field_weather_protection_rules(uuid,uuid,boolean,numeric,integer,boolean,numeric,numeric,integer)
  to authenticated;

commit;
