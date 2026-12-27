-- Add narrow, permission-checked creation paths for farm structure.
-- Direct authenticated table writes remain disabled.
begin;

create or replace function public.create_farm_field(
  p_farm_id uuid,
  p_name text,
  p_area_stremma numeric default null,
  p_crop_type text default null,
  p_seed_variety text default null,
  p_irrigation_type text default null,
  p_owner_name text default null,
  p_is_rented boolean default false,
  p_renter_name text default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_field_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_name is null
     or pg_catalog.length(pg_catalog.btrim(p_name)) not between 1 and 160
     or (p_area_stremma is not null and p_area_stremma <= 0)
     or (p_irrigation_type is not null and p_irrigation_type not in ('water_gun','sprinkler','drip','other')) then
    raise exception 'invalid_field_details' using errcode = '22023';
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

  insert into public.fields (
    farm_id, name, area_stremma, crop_type, seed_variety,
    irrigation_type, owner_name, is_rented, renter_name, notes
  ) values (
    p_farm_id, pg_catalog.btrim(p_name), p_area_stremma,
    nullif(pg_catalog.btrim(p_crop_type), ''),
    nullif(pg_catalog.btrim(p_seed_variety), ''),
    p_irrigation_type,
    nullif(pg_catalog.btrim(p_owner_name), ''),
    coalesce(p_is_rented, false),
    nullif(pg_catalog.btrim(p_renter_name), ''),
    nullif(pg_catalog.btrim(p_notes), '')
  )
  returning id into v_field_id;
  return v_field_id;
end;
$$;

create or replace function public.create_farm_pump_station(
  p_farm_id uuid,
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
  v_station_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_name is null
     or pg_catalog.length(pg_catalog.btrim(p_name)) not between 1 and 160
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

  insert into public.pump_stations (
    farm_id, name, location_notes, latitude, longitude,
    power_source, pump_model, reel_model, notes
  ) values (
    p_farm_id, pg_catalog.btrim(p_name),
    nullif(pg_catalog.btrim(p_location_notes), ''),
    p_latitude, p_longitude, p_power_source,
    nullif(pg_catalog.btrim(p_pump_model), ''),
    nullif(pg_catalog.btrim(p_reel_model), ''),
    nullif(pg_catalog.btrim(p_notes), '')
  )
  returning id into v_station_id;
  return v_station_id;
end;
$$;

revoke all on function public.create_farm_field(uuid,text,numeric,text,text,text,text,boolean,text,text)
  from public, anon, service_role;
revoke all on function public.create_farm_pump_station(uuid,text,text,numeric,numeric,text,text,text,text)
  from public, anon, service_role;
grant execute on function public.create_farm_field(uuid,text,numeric,text,text,text,text,boolean,text,text)
  to authenticated;
grant execute on function public.create_farm_pump_station(uuid,text,text,numeric,numeric,text,text,text,text)
  to authenticated;

comment on function public.create_farm_field(uuid,text,numeric,text,text,text,text,boolean,text,text)
  is 'Creates a field for an active farm. Requires farm.structure.manage; direct table writes remain unavailable.';
comment on function public.create_farm_pump_station(uuid,text,text,numeric,numeric,text,text,text,text)
  is 'Creates a pump station for an active farm. Requires farm.structure.manage; direct table writes remain unavailable.';

commit;
