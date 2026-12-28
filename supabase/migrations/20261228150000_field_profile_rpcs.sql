-- Restore the complete editable field profile without opening direct table writes.
-- The legacy create_farm_field signature remains available for compatibility.
begin;

create or replace function public.create_farm_field_profile(
  p_farm_id uuid,
  p_name text,
  p_area_stremma numeric default null,
  p_crop_type text default null,
  p_seed_variety text default null,
  p_irrigation_type text default null,
  p_owner_name text default null,
  p_is_rented boolean default false,
  p_renter_name text default null,
  p_tax_declaration_ref text default null,
  p_agrotiko_code text default null,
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
  if p_farm_id is null
     or p_name is null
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
    irrigation_type, owner_name, is_rented, renter_name,
    tax_declaration_ref, agrotiko_code, notes
  ) values (
    p_farm_id, pg_catalog.btrim(p_name), p_area_stremma,
    nullif(pg_catalog.btrim(p_crop_type), ''),
    nullif(pg_catalog.btrim(p_seed_variety), ''),
    p_irrigation_type,
    nullif(pg_catalog.btrim(p_owner_name), ''),
    coalesce(p_is_rented, false),
    nullif(pg_catalog.btrim(p_renter_name), ''),
    nullif(pg_catalog.btrim(p_tax_declaration_ref), ''),
    nullif(pg_catalog.btrim(p_agrotiko_code), ''),
    nullif(pg_catalog.btrim(p_notes), '')
  )
  returning id into v_field_id;

  return v_field_id;
end;
$$;

create or replace function public.update_farm_field_profile(
  p_farm_id uuid,
  p_field_id uuid,
  p_name text,
  p_area_stremma numeric default null,
  p_crop_type text default null,
  p_seed_variety text default null,
  p_irrigation_type text default null,
  p_owner_name text default null,
  p_is_rented boolean default false,
  p_renter_name text default null,
  p_tax_declaration_ref text default null,
  p_agrotiko_code text default null,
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
  if p_farm_id is null or p_field_id is null
     or p_name is null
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

  select f.id into v_existing_id
  from public.fields f
  where f.id = p_field_id
    and f.farm_id = p_farm_id
    and f.archived_at is null
  for update;
  if not found then
    raise exception 'field_not_found_or_archived' using errcode = 'P0002';
  end if;

  update public.fields
  set name = pg_catalog.btrim(p_name),
      area_stremma = p_area_stremma,
      crop_type = nullif(pg_catalog.btrim(p_crop_type), ''),
      seed_variety = nullif(pg_catalog.btrim(p_seed_variety), ''),
      irrigation_type = p_irrigation_type,
      owner_name = nullif(pg_catalog.btrim(p_owner_name), ''),
      is_rented = coalesce(p_is_rented, false),
      renter_name = nullif(pg_catalog.btrim(p_renter_name), ''),
      tax_declaration_ref = nullif(pg_catalog.btrim(p_tax_declaration_ref), ''),
      agrotiko_code = nullif(pg_catalog.btrim(p_agrotiko_code), ''),
      notes = nullif(pg_catalog.btrim(p_notes), '')
  where id = v_existing_id and farm_id = p_farm_id;

  return v_existing_id;
end;
$$;

revoke all on function public.create_farm_field_profile(uuid,text,numeric,text,text,text,text,boolean,text,text,text,text)
  from public, anon, service_role;
revoke all on function public.update_farm_field_profile(uuid,uuid,text,numeric,text,text,text,text,boolean,text,text,text,text)
  from public, anon, service_role;
grant execute on function public.create_farm_field_profile(uuid,text,numeric,text,text,text,text,boolean,text,text,text,text)
  to authenticated;
grant execute on function public.update_farm_field_profile(uuid,uuid,text,numeric,text,text,text,text,boolean,text,text,text,text)
  to authenticated;

comment on function public.create_farm_field_profile(uuid,text,numeric,text,text,text,text,boolean,text,text,text,text)
  is 'Creates a complete farm field profile. Requires farm.structure.manage; direct table writes remain unavailable.';
comment on function public.update_farm_field_profile(uuid,uuid,text,numeric,text,text,text,text,boolean,text,text,text,text)
  is 'Updates descriptive and agricultural details for an active farm field. Station and junction relationships are managed separately.';

commit;
