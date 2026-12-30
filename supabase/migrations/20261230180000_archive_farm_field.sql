-- Archive a field without deleting its operational history or relationships.
-- Active or queued irrigation must be resolved before a field can be archived.
begin;

create or replace function public.archive_farm_field(
  p_farm_id uuid,
  p_field_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_field_id uuid;
begin
  if auth.uid() is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_field_id is null then
    raise exception 'invalid_field_reference' using errcode = '22023';
  end if;

  perform 1
  from public.farms f
  where f.id = p_farm_id
    and f.archived_at is null
  for share;
  if not found then
    raise exception 'farm_not_found_or_archived' using errcode = 'P0002';
  end if;

  if not public.has_farm_permission(p_farm_id, 'farm.structure.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select f.id into v_field_id
  from public.fields f
  where f.id = p_field_id
    and f.farm_id = p_farm_id
    and f.archived_at is null
  for update;
  if not found then
    raise exception 'field_not_found_or_archived' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from public.field_irrigation_segments s
    where s.farm_id = p_farm_id
      and s.field_id = p_field_id
      and s.ended_at is null
  ) or exists (
    select 1
    from public.irrigation_schedules s
    where s.farm_id = p_farm_id
      and s.field_id = p_field_id
      and s.status in ('pending', 'held', 'paused', 'starting', 'running', 'cancelling')
  ) or exists (
    select 1
    from public.demo_irrigation_simulations s
    where s.farm_id = p_farm_id
      and s.field_id = p_field_id
      and s.status in ('running', 'paused')
  ) then
    raise exception 'field_has_unresolved_irrigation' using errcode = '55000';
  end if;

  -- Close live physical relationships while preserving their audit history.
  update public.junction_field_links
  set detached_at = pg_catalog.clock_timestamp(),
      detached_by = auth.uid(),
      reason = coalesce(reason, 'field_archived')
  where farm_id = p_farm_id
    and field_id = v_field_id
    and detached_at is null;

  update public.field_station_assignments
  set ends_at = greatest(pg_catalog.clock_timestamp(), starts_at + interval '1 microsecond'),
      ended_by = auth.uid(),
      reason = coalesce(reason, 'field_archived')
  where farm_id = p_farm_id
    and field_id = v_field_id
    and ends_at is null;

  update public.fields
  set station_id = null,
      archived_at = pg_catalog.now()
  where id = v_field_id
    and farm_id = p_farm_id;

  return v_field_id;
end;
$$;

revoke all on function public.archive_farm_field(uuid,uuid)
  from public, anon, service_role;
grant execute on function public.archive_farm_field(uuid,uuid)
  to authenticated;

comment on function public.archive_farm_field(uuid,uuid)
  is 'Archives a field for an Owner or Manager after all active, paused, held, and pending irrigation is resolved. Preserves field history and relationships.';

commit;
