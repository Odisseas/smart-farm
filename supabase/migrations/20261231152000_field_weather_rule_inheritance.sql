-- Per-field, independent inheritance controls for rainfall and wind alerts.
-- Switching to custom on a field without a rule snapshots current farm defaults.
-- Existing custom values are never overwritten when inheritance is enabled.

begin;

create or replace function private.set_field_weather_protection_inheritance(
  p_farm_id uuid,
  p_field_id uuid,
  p_rain_uses_farm_defaults boolean,
  p_wind_uses_farm_defaults boolean
)
returns public.field_weather_protection_rules
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_field_name text;
  v_defaults public.farm_weather_protection_defaults%rowtype;
  v_existing public.field_weather_protection_rules%rowtype;
  v_saved public.field_weather_protection_rules%rowtype;
  v_rain_enabled boolean;
  v_wind_enabled boolean;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_field_id is null
     or p_rain_uses_farm_defaults is null or p_wind_uses_farm_defaults is null then
    raise exception 'invalid_field_weather_protection_inheritance' using errcode = '22023';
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

  select d.* into v_defaults
  from public.farm_weather_protection_defaults d
  where d.farm_id = p_farm_id
  for share;
  if not found then
    raise exception 'farm_weather_protection_defaults_not_found' using errcode = 'P0002';
  end if;

  select r.* into v_existing
  from public.field_weather_protection_rules r
  where r.farm_id = p_farm_id and r.field_id = p_field_id
  for update;

  if not found then
    insert into public.field_weather_protection_rules (
      farm_id, field_id,
      rain_enabled, rain_threshold_mm, rain_window_minutes,
      wind_enabled, wind_threshold_kmh, wind_recovery_kmh, wind_recovery_minutes,
      rain_uses_farm_defaults, wind_uses_farm_defaults
    ) values (
      p_farm_id, p_field_id,
      v_defaults.rain_enabled, v_defaults.rain_threshold_mm, v_defaults.rain_window_minutes,
      v_defaults.wind_enabled, v_defaults.wind_threshold_kmh, v_defaults.wind_recovery_kmh, v_defaults.wind_recovery_minutes,
      p_rain_uses_farm_defaults, p_wind_uses_farm_defaults
    )
    returning * into v_saved;
  else
    update public.field_weather_protection_rules
    set rain_uses_farm_defaults = p_rain_uses_farm_defaults,
        wind_uses_farm_defaults = p_wind_uses_farm_defaults
    where id = v_existing.id
    returning * into v_saved;
  end if;

  v_rain_enabled := case when p_rain_uses_farm_defaults
    then v_defaults.rain_enabled else v_saved.rain_enabled end;
  v_wind_enabled := case when p_wind_uses_farm_defaults
    then v_defaults.wind_enabled else v_saved.wind_enabled end;

  if not v_rain_enabled and v_saved.rain_alert_deduplication_key is not null then
    perform public.emit_operational_alert_event(
      p_farm_id, null, null, null, 'field', 'irrigation', 'info',
      v_saved.rain_alert_deduplication_key,
      'weather_protection_rule_disabled:' || pg_catalog.gen_random_uuid()::text,
      null, 'weather_protection_rule_disabled',
      'Προστασία από βροχή απενεργοποιήθηκε',
      'Η ειδοποίηση βροχόπτωσης έκλεισε επειδή απενεργοποιήθηκε ο ενεργός κανόνας.',
      v_now,
      pg_catalog.jsonb_build_object(
        'alert_kind','weather_protection','field_id',p_field_id,'field_name',v_field_name,
        'weather_rule','rainfall','disabled_by',v_actor
      ),
      true
    );
    update public.field_weather_protection_rules
    set rain_alert_deduplication_key = null
    where id = v_saved.id;
  end if;

  if not v_wind_enabled and v_saved.wind_alert_deduplication_key is not null then
    perform public.emit_operational_alert_event(
      p_farm_id, null, null, null, 'field', 'irrigation', 'info',
      v_saved.wind_alert_deduplication_key,
      'weather_protection_rule_disabled:' || pg_catalog.gen_random_uuid()::text,
      null, 'weather_protection_rule_disabled',
      'Προστασία από άνεμο απενεργοποιήθηκε',
      'Η ειδοποίηση ανέμου έκλεισε επειδή απενεργοποιήθηκε ο ενεργός κανόνας.',
      v_now,
      pg_catalog.jsonb_build_object(
        'alert_kind','weather_protection','field_id',p_field_id,'field_name',v_field_name,
        'weather_rule','wind','disabled_by',v_actor
      ),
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

revoke all on function private.set_field_weather_protection_inheritance(uuid,uuid,boolean,boolean)
  from public, anon, service_role;
grant execute on function private.set_field_weather_protection_inheritance(uuid,uuid,boolean,boolean)
  to authenticated;

create or replace function public.set_field_weather_protection_inheritance(
  p_farm_id uuid,
  p_field_id uuid,
  p_rain_uses_farm_defaults boolean,
  p_wind_uses_farm_defaults boolean
)
returns public.field_weather_protection_rules
language sql
set search_path = ''
as $$
  select private.set_field_weather_protection_inheritance(
    p_farm_id, p_field_id, p_rain_uses_farm_defaults, p_wind_uses_farm_defaults
  );
$$;

revoke all on function public.set_field_weather_protection_inheritance(uuid,uuid,boolean,boolean)
  from public, anon, service_role;
grant execute on function public.set_field_weather_protection_inheritance(uuid,uuid,boolean,boolean)
  to authenticated;

comment on function public.set_field_weather_protection_inheritance(uuid,uuid,boolean,boolean) is
  'Sets independent farm-default inheritance for rainfall and wind field alert rules without overwriting saved custom thresholds.';

commit;
