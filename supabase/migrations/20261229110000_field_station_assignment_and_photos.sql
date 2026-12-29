-- Explicit field-to-station assignment and private field-photo storage.
begin;

create or replace function public.set_field_station_assignment(
  p_farm_id uuid,
  p_field_id uuid,
  p_station_id uuid default null,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_current_station_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_field_id is null
     or (p_reason is not null and pg_catalog.length(p_reason) > 500) then
    raise exception 'invalid_field_station_assignment' using errcode = '22023';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.structure.manage') then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  perform 1 from public.farms
  where id = p_farm_id and archived_at is null
  for share;
  if not found then
    raise exception 'farm_not_active' using errcode = 'P0001';
  end if;

  select station_id into v_current_station_id
  from public.fields
  where id = p_field_id and farm_id = p_farm_id and archived_at is null
  for update;
  if not found then
    raise exception 'field_not_active_in_farm' using errcode = 'P0001';
  end if;

  if p_station_id is not null then
    perform 1 from public.pump_stations
    where id = p_station_id and farm_id = p_farm_id and archived_at is null
    for share;
    if not found then
      raise exception 'station_not_active_in_farm' using errcode = 'P0001';
    end if;
  end if;

  if v_current_station_id is not distinct from p_station_id then
    return p_field_id;
  end if;

  if exists (
    select 1 from public.junction_field_links l
    where l.farm_id = p_farm_id and l.field_id = p_field_id
      and l.detached_at is null
  ) then
    raise exception 'field_has_active_junctions_detach_them_before_reassignment'
      using errcode = '23514';
  end if;

  if exists (
    select 1 from public.irrigation_schedules s
    where s.farm_id = p_farm_id and s.field_id = p_field_id
      and s.status in ('pending','held','paused','starting','running','cancelling')
  ) then
    raise exception 'field_has_active_or_upcoming_schedules'
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.field_irrigation_segments seg
    join public.station_operations op
      on op.id = seg.operation_id and op.farm_id = seg.farm_id
    where seg.farm_id = p_farm_id and seg.field_id = p_field_id
      and seg.ended_at is null
      and op.status in ('starting','running','stop_pending','state_uncertain','interrupted')
  ) then
    raise exception 'field_has_active_or_uncertain_irrigation'
      using errcode = '23514';
  end if;

  update public.field_station_assignments
  set ends_at = pg_catalog.clock_timestamp(),
      ended_by = v_actor,
      reason = coalesce(nullif(pg_catalog.btrim(p_reason), ''), reason)
  where farm_id = p_farm_id and field_id = p_field_id and ends_at is null;

  update public.fields
  set station_id = p_station_id
  where id = p_field_id and farm_id = p_farm_id;

  if p_station_id is not null then
    insert into public.field_station_assignments (
      farm_id, field_id, station_id, assignment_type, starts_at, created_by, reason
    ) values (
      p_farm_id, p_field_id, p_station_id, 'usual',
      pg_catalog.clock_timestamp(), v_actor, nullif(pg_catalog.btrim(p_reason), '')
    );
  end if;

  return p_field_id;
end;
$$;

revoke all on function public.set_field_station_assignment(uuid,uuid,uuid,text)
  from public, anon, service_role;
grant execute on function public.set_field_station_assignment(uuid,uuid,uuid,text)
  to authenticated;

create or replace function public.update_farm_field_image(
  p_farm_id uuid,
  p_field_id uuid,
  p_image_path text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_field_id is null
     or (p_image_path is not null and (
       pg_catalog.length(p_image_path) > 500
       or p_image_path !~ ('^' || p_farm_id::text || '/' || p_field_id::text || '/[^/]+$')
     )) then
    raise exception 'invalid_field_image_path' using errcode = '22023';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.structure.manage') then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  update public.fields
  set image_path = p_image_path
  where id = p_field_id and farm_id = p_farm_id and archived_at is null;
  if not found then
    raise exception 'field_not_active_in_farm' using errcode = 'P0001';
  end if;
  return p_field_id;
end;
$$;

revoke all on function public.update_farm_field_image(uuid,uuid,text)
  from public, anon, service_role;
grant execute on function public.update_farm_field_image(uuid,uuid,text)
  to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('field-photos', 'field-photos', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy field_photos_select_farm_members
on storage.objects for select to authenticated
using (
  bucket_id = 'field-photos'
  and pg_catalog.split_part(name, '/', 1) ~ '^[0-9a-fA-F-]{36}$'
  and public.has_farm_permission(pg_catalog.split_part(name, '/', 1)::uuid, 'farm.read')
);

create policy field_photos_insert_structure_managers
on storage.objects for insert to authenticated
with check (
  bucket_id = 'field-photos'
  and pg_catalog.split_part(name, '/', 1) ~ '^[0-9a-fA-F-]{36}$'
  and public.has_farm_permission(pg_catalog.split_part(name, '/', 1)::uuid, 'farm.structure.manage')
);

create policy field_photos_update_structure_managers
on storage.objects for update to authenticated
using (
  bucket_id = 'field-photos'
  and pg_catalog.split_part(name, '/', 1) ~ '^[0-9a-fA-F-]{36}$'
  and public.has_farm_permission(pg_catalog.split_part(name, '/', 1)::uuid, 'farm.structure.manage')
)
with check (
  bucket_id = 'field-photos'
  and pg_catalog.split_part(name, '/', 1) ~ '^[0-9a-fA-F-]{36}$'
  and public.has_farm_permission(pg_catalog.split_part(name, '/', 1)::uuid, 'farm.structure.manage')
);

create policy field_photos_delete_structure_managers
on storage.objects for delete to authenticated
using (
  bucket_id = 'field-photos'
  and pg_catalog.split_part(name, '/', 1) ~ '^[0-9a-fA-F-]{36}$'
  and public.has_farm_permission(pg_catalog.split_part(name, '/', 1)::uuid, 'farm.structure.manage')
);

commit;
