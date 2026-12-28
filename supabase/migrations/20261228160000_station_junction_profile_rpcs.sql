-- Add permission-checked metadata editing for station and manual-valve inventory.
-- Station ownership, field connections and junction attachments are immutable here.
begin;

create or replace function public.update_farm_pump_station_profile(
  p_farm_id uuid,
  p_station_id uuid,
  p_name text,
  p_location_notes text default null,
  p_latitude numeric default null,
  p_longitude numeric default null,
  p_power_source text default null,
  p_pump_model text default null,
  p_reel_model text default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_existing_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_station_id is null
     or p_name is null or pg_catalog.length(pg_catalog.btrim(p_name)) not between 1 and 160
     or ((p_latitude is null) <> (p_longitude is null))
     or (p_latitude is not null and p_latitude not between -90 and 90)
     or (p_longitude is not null and p_longitude not between -180 and 180)
     or (p_power_source is not null and p_power_source not in ('grid','generator','solar','other')) then
    raise exception 'invalid_station_details' using errcode = '22023';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null
  for share;
  if not found then
    raise exception 'farm_not_found_or_archived' using errcode = 'P0002';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.structure.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select s.id into v_existing_id
  from public.pump_stations s
  where s.id = p_station_id and s.farm_id = p_farm_id and s.archived_at is null
  for update;
  if not found then
    raise exception 'station_not_found_or_archived' using errcode = 'P0002';
  end if;

  update public.pump_stations
  set name = pg_catalog.btrim(p_name),
      location_notes = nullif(pg_catalog.btrim(p_location_notes), ''),
      latitude = p_latitude,
      longitude = p_longitude,
      power_source = p_power_source,
      pump_model = nullif(pg_catalog.btrim(p_pump_model), ''),
      reel_model = nullif(pg_catalog.btrim(p_reel_model), ''),
      notes = nullif(pg_catalog.btrim(p_notes), '')
  where id = v_existing_id and farm_id = p_farm_id;

  return v_existing_id;
end;
$$;

create or replace function public.update_farm_junction_profile(
  p_farm_id uuid,
  p_junction_id uuid,
  p_name text,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_station_id uuid;
  v_existing_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_junction_id is null
     or p_name is null or pg_catalog.length(pg_catalog.btrim(p_name)) not between 1 and 120
     or (p_notes is not null and pg_catalog.length(p_notes) > 2000) then
    raise exception 'invalid_junction_details' using errcode = '22023';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null
  for share;
  if not found then
    raise exception 'farm_not_found_or_archived' using errcode = 'P0002';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.structure.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select j.station_id into v_station_id
  from public.junctions j
  where j.id = p_junction_id and j.farm_id = p_farm_id and j.retired_at is null;
  if not found then
    raise exception 'junction_not_found_or_retired' using errcode = 'P0002';
  end if;

  -- Lock station before junction, matching the station-scoped operation and
  -- inventory lock order. This also serializes the active-operation check.
  perform 1 from public.pump_stations s
  where s.id = v_station_id and s.farm_id = p_farm_id and s.archived_at is null
  for update;
  if not found then
    raise exception 'station_not_found_or_archived' using errcode = 'P0002';
  end if;

  select j.id into v_existing_id
  from public.junctions j
  where j.id = p_junction_id
    and j.farm_id = p_farm_id
    and j.station_id = v_station_id
    and j.retired_at is null
  for update;
  if not found then
    raise exception 'junction_not_found_or_retired' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.station_operations o
    where o.farm_id = p_farm_id
      and o.station_id = v_station_id
      and o.status in ('starting','running','stop_pending','state_uncertain')
  ) then
    raise exception 'junction_profile_locked_during_operation' using errcode = '55000';
  end if;

  update public.junctions
  set name = pg_catalog.btrim(p_name),
      notes = nullif(pg_catalog.btrim(p_notes), ''),
      updated_by = v_actor
  where id = v_existing_id and farm_id = p_farm_id;

  return v_existing_id;
end;
$$;

revoke all on function public.update_farm_pump_station_profile(uuid,uuid,text,text,numeric,numeric,text,text,text,text)
  from public, anon, service_role;
revoke all on function public.update_farm_junction_profile(uuid,uuid,text,text)
  from public, anon, service_role;
grant execute on function public.update_farm_pump_station_profile(uuid,uuid,text,text,numeric,numeric,text,text,text,text)
  to authenticated;
grant execute on function public.update_farm_junction_profile(uuid,uuid,text,text)
  to authenticated;

comment on function public.update_farm_pump_station_profile(uuid,uuid,text,text,numeric,numeric,text,text,text,text)
  is 'Updates descriptive pump-station details. Does not change station identity, devices, fields or operational state.';
comment on function public.update_farm_junction_profile(uuid,uuid,text,text)
  is 'Updates a station-owned manual-valve label and notes. Requires no active station operation and never changes physical valve state.';

commit;
