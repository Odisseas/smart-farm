create or replace function public.get_simulator_targets(p_farm_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_targets jsonb;
begin
  if p_farm_id is null then
    raise exception using errcode = '22004', message = 'farm_id is required';
  end if;

  if not exists (
    select 1
    from public.farms f
    where f.id = p_farm_id
      and f.archived_at is null
  ) then
    raise exception using errcode = 'P0002', message = 'active farm not found';
  end if;

  select pg_catalog.jsonb_build_object(
    'farm_id', p_farm_id,
    'devices', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', d.id,
          'farm_id', d.farm_id,
          'station_id', d.station_id,
          'device_role', d.device_role,
          'device_type', d.device_type,
          'name', d.name,
          'enabled', d.enabled,
          'firmware_version', d.firmware_version,
          'retired_at', d.retired_at
        ) order by d.id
      )
      from public.devices d
      where d.farm_id = p_farm_id
        and d.enabled
        and d.retired_at is null
    ), '[]'::jsonb),
    'sensors', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', s.id,
          'farm_id', s.farm_id,
          'device_id', s.device_id,
          'field_id', s.field_id,
          'code', s.code,
          'measurement_type', s.measurement_type,
          'unit', s.unit,
          'enabled', s.enabled,
          'retired_at', s.retired_at
        ) order by s.id
      )
      from public.sensors s
      join public.devices d
        on d.id = s.device_id
       and d.farm_id = s.farm_id
       and d.enabled
       and d.retired_at is null
      where s.farm_id = p_farm_id
        and s.enabled
        and s.retired_at is null
    ), '[]'::jsonb),
    'actuators', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', a.id,
          'farm_id', a.farm_id,
          'device_id', a.device_id,
          'station_id', a.station_id,
          'actuator_type', a.actuator_type,
          'code', a.code,
          'name', a.name,
          'enabled', a.enabled,
          'retired_at', a.retired_at
        ) order by a.id
      )
      from public.actuators a
      join public.devices d
        on d.id = a.device_id
       and d.farm_id = a.farm_id
       and d.device_role = 'station_controller'
       and d.enabled
       and d.retired_at is null
      where a.farm_id = p_farm_id
        and a.actuator_type = 'pump_relay'
        and a.enabled
        and a.retired_at is null
    ), '[]'::jsonb)
  )
  into v_targets;

  return v_targets;
end;
$function$;

revoke all on function public.get_simulator_targets(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_simulator_targets(uuid) to service_role;
