-- Shared valves are part of every field's physical context. Do not change
-- their field associations while any field currently using that valve is in
-- an active operation, even when the edited link targets another field.
begin;

create or replace function public.field_has_active_irrigation_operation(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_junction_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with active_fields as (
    select a.field_id
    from public.station_operations o
    join public.field_preparation_acknowledgements a
      on a.farm_id = o.farm_id
     and a.station_id = o.station_id
     and (
       a.operation_id = o.id
       or (
         a.schedule_id = o.schedule_id
         and a.schedule_version_id = o.schedule_version_id
       )
     )
    where o.farm_id = p_farm_id
      and o.station_id = p_station_id
      and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
    union
    select a.target_field_id
    from public.station_operations o
    join public.routing_acknowledgements a
      on a.farm_id = o.farm_id
     and a.station_id = o.station_id
     and (
       a.operation_id = o.id
       or (
         a.schedule_id = o.schedule_id
         and a.schedule_version_id = o.schedule_version_id
       )
     )
    where o.farm_id = p_farm_id
      and o.station_id = p_station_id
      and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
    union
    select s.field_id
    from public.field_irrigation_segments s
    join public.station_operations o
      on o.id = s.operation_id
     and o.farm_id = s.farm_id
     and o.station_id = s.station_id
    where s.farm_id = p_farm_id
      and s.station_id = p_station_id
      and s.ended_at is null
      and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
  )
  select exists (
    select 1 from active_fields af where af.field_id = p_field_id
    union all
    select 1
    from active_fields af
    join public.junction_field_links l
      on l.farm_id = p_farm_id
     and l.station_id = p_station_id
     and l.field_id = af.field_id
     and l.junction_id = p_junction_id
     and l.detached_at is null
  );
$$;

revoke all on function public.field_has_active_irrigation_operation(uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.field_has_active_irrigation_operation(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;



CREATE OR REPLACE FUNCTION public.attach_junction_to_field(p_farm_id uuid, p_junction_id uuid, p_field_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_station_id uuid;
  v_field_station_id uuid;
  v_link_id uuid := pg_catalog.gen_random_uuid();
begin
  if v_actor is null
     or not public.has_farm_permission(p_farm_id, 'farm.structure.manage') then
    raise exception using errcode = '42501', message = 'permission_denied';
  end if;
  if p_reason is not null and pg_catalog.length(p_reason) > 500 then
    raise exception using errcode = '22023', message = 'reason_too_long';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null
  for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'farm_not_active';
  end if;

  -- Lock station before field, matching the irrigation start/snapshot lock order.
  select j.station_id into v_station_id
  from public.junctions j
  join public.pump_stations s on s.id = j.station_id and s.farm_id = j.farm_id
  where j.id = p_junction_id and j.farm_id = p_farm_id
    and j.retired_at is null and s.archived_at is null
  for share of j, s;
  if not found then
    raise exception using errcode = 'P0001', message = 'junction_not_active_in_farm';
  end if;

  select f.station_id into v_field_station_id
  from public.fields f
  where f.id = p_field_id and f.farm_id = p_farm_id and f.archived_at is null
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'field_not_active_in_farm';
  end if;

  if v_field_station_id is not null and v_field_station_id <> v_station_id then
    raise exception using errcode = '23514', message = 'junction_station_does_not_match_field_station';
  end if;

  if v_field_station_id is null then
    update public.fields
    set station_id = v_station_id
    where id = p_field_id and farm_id = p_farm_id;
  end if;

  if public.field_has_active_irrigation_operation(
    p_farm_id, v_station_id, p_field_id, p_junction_id
  ) then
    raise exception 'field_valve_attachments_locked_by_active_operation'
      using errcode = '55000';
  end if;

  insert into public.junction_field_links (
    id, farm_id, station_id, junction_id, field_id, attached_by, reason
  ) values (
    v_link_id, p_farm_id, v_station_id, p_junction_id, p_field_id, v_actor,
    nullif(pg_catalog.btrim(p_reason), '')
  );
  return v_link_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.detach_junction_from_field(p_farm_id uuid, p_link_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_link public.junction_field_links%rowtype;
  v_field_id uuid;
  v_station_id uuid;
begin
  if v_actor is null
     or not public.has_farm_permission(p_farm_id, 'farm.structure.manage') then
    raise exception using errcode = '42501', message = 'permission_denied';
  end if;
  if p_reason is not null and pg_catalog.length(p_reason) > 500 then
    raise exception using errcode = '22023', message = 'reason_too_long';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null
  for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'farm_not_active';
  end if;

  select l.field_id, l.station_id into v_field_id, v_station_id
  from public.junction_field_links l
  where l.id = p_link_id and l.farm_id = p_farm_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'junction_field_link_not_found';
  end if;

  -- Lock station before field to match scheduler and manual-start lock order.
  perform 1 from public.pump_stations s
  where s.id = v_station_id and s.farm_id = p_farm_id
  for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'junction_field_link_station_not_found';
  end if;

  perform 1 from public.fields f
  where f.id = v_field_id and f.farm_id = p_farm_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'junction_field_link_field_not_found';
  end if;

  select l.* into v_link
  from public.junction_field_links l
  where l.id = p_link_id and l.farm_id = p_farm_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'junction_field_link_not_found';
  end if;
  if v_link.detached_at is not null then
    return false;
  end if;

  if public.field_has_active_irrigation_operation(
    p_farm_id, v_link.station_id, v_link.field_id, v_link.junction_id
  ) then
    raise exception 'field_valve_attachments_locked_by_active_operation'
      using errcode = '55000';
  end if;

  update public.junction_field_links
  set detached_at = pg_catalog.clock_timestamp(),
      detached_by = v_actor,
      reason = coalesce(nullif(pg_catalog.btrim(p_reason), ''), reason)
  where id = p_link_id and farm_id = p_farm_id;
  return true;
end;
$function$
;

commit;
