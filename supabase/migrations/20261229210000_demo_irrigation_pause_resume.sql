-- Preserve remaining time when a test-farm irrigation simulation is paused.
-- These actions affect demo records only and never enqueue device commands.
begin;

alter table public.demo_irrigation_simulations
  add column remaining_duration_seconds integer,
  add column paused_at timestamptz,
  add column paused_by_user_id uuid references auth.users(id) on delete restrict;

alter table public.demo_irrigation_simulations
  drop constraint if exists demo_irrigation_simulations_status_check,
  drop constraint if exists demo_irrigation_simulations_end_state_check;

alter table public.demo_irrigation_simulations
  add constraint demo_irrigation_simulations_status_check
    check (status in ('running', 'paused', 'completed', 'stopped')),
  add constraint demo_irrigation_simulations_end_state_check
    check (
      (
        status = 'running'
        and ended_at is null
        and ended_by_user_id is null
        and remaining_duration_seconds is null
        and paused_at is null
        and paused_by_user_id is null
      )
      or
      (
        status = 'paused'
        and ended_at is null
        and ended_by_user_id is null
        and remaining_duration_seconds between 1 and duration_seconds
        and paused_at is not null
        and paused_by_user_id is not null
      )
      or
      (
        status in ('completed', 'stopped')
        and ended_at is not null
        and remaining_duration_seconds is null
        and paused_at is null
        and paused_by_user_id is null
      )
    );

create or replace function public.pause_demo_irrigation_simulation(
  p_farm_id uuid,
  p_simulation_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $demo_pause$
declare
  v_actor uuid := auth.uid();
  v_is_demo boolean;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_simulation public.demo_irrigation_simulations%rowtype;
  v_remaining integer;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_simulation_id is null then
    raise exception 'invalid_demo_irrigation_request' using errcode = '22023';
  end if;

  select f.is_demo into v_is_demo
  from public.farms f
  where f.id = p_farm_id and f.archived_at is null
  for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_is_demo is not true then
    raise exception 'demo_simulation_requires_demo_farm' using errcode = '23514';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select s.* into v_simulation
  from public.demo_irrigation_simulations s
  where s.id = p_simulation_id and s.farm_id = p_farm_id
  for update;
  if not found then raise exception 'demo_simulation_not_found' using errcode = 'P0002'; end if;
  if v_simulation.status <> 'running' then
    raise exception 'demo_simulation_not_running' using errcode = '55000';
  end if;

  if v_simulation.planned_end_at <= v_now then
    update public.demo_irrigation_simulations
    set status = 'completed',
        ended_at = planned_end_at,
        end_reason = 'duration_elapsed',
        updated_at = v_now
    where id = p_simulation_id and farm_id = p_farm_id;
  else
    v_remaining := pg_catalog.greatest(
      1,
      pg_catalog.ceil(pg_catalog.extract(epoch from (v_simulation.planned_end_at - v_now)))::integer
    );
    update public.demo_irrigation_simulations
    set status = 'paused',
        remaining_duration_seconds = v_remaining,
        paused_at = v_now,
        paused_by_user_id = v_actor,
        end_reason = 'operator_paused',
        updated_at = v_now
    where id = p_simulation_id and farm_id = p_farm_id;
  end if;

  return p_simulation_id;
end;
$demo_pause$;

create or replace function public.resume_demo_irrigation_simulation(
  p_farm_id uuid,
  p_simulation_id uuid,
  p_junction_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $demo_resume$
declare
  v_actor uuid := auth.uid();
  v_is_demo boolean;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_simulation public.demo_irrigation_simulations%rowtype;
  v_field_station_id uuid;
  v_field_archived_at timestamptz;
  v_station_archived_at timestamptz;
  v_snapshot jsonb;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_simulation_id is null
     or p_junction_ids is null or pg_catalog.cardinality(p_junction_ids) = 0 then
    raise exception 'invalid_demo_irrigation_request' using errcode = '22023';
  end if;

  select f.is_demo into v_is_demo
  from public.farms f
  where f.id = p_farm_id and f.archived_at is null
  for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_is_demo is not true then
    raise exception 'demo_simulation_requires_demo_farm' using errcode = '23514';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select s.* into v_simulation
  from public.demo_irrigation_simulations s
  where s.id = p_simulation_id and s.farm_id = p_farm_id
  for update;
  if not found then raise exception 'demo_simulation_not_found' using errcode = 'P0002'; end if;
  if v_simulation.status <> 'paused'
     or v_simulation.remaining_duration_seconds is null
     or v_simulation.remaining_duration_seconds <= 0 then
    raise exception 'demo_simulation_not_paused' using errcode = '55000';
  end if;

  perform 1
  from public.pump_stations ps
  where ps.id = v_simulation.station_id and ps.farm_id = p_farm_id
  for update;
  if not found then raise exception 'station_not_found' using errcode = 'P0002'; end if;

  select f.archived_at, f.station_id
    into v_field_archived_at, v_field_station_id
  from public.fields f
  where f.id = v_simulation.field_id and f.farm_id = p_farm_id
  for update;
  if not found or v_field_archived_at is not null then
    raise exception 'field_not_active_in_farm' using errcode = 'P0002';
  end if;
  if v_field_station_id is distinct from v_simulation.station_id then
    raise exception 'field_station_connection_mismatch' using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.station_operations o
    where o.farm_id = p_farm_id
      and o.station_id = v_simulation.station_id
      and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
  ) then
    raise exception 'real_station_operation_active' using errcode = '55000';
  end if;
  if exists (
    select 1
    from public.demo_irrigation_simulations s
    where s.farm_id = p_farm_id
      and s.station_id = v_simulation.station_id
      and s.status = 'running'
      and s.id <> p_simulation_id
  ) then
    raise exception 'demo_station_already_running' using errcode = '55000';
  end if;

  v_snapshot := public.assert_field_preparation_snapshot(
    p_farm_id, v_simulation.station_id, v_simulation.field_id, p_junction_ids
  );

  update public.demo_irrigation_simulations
  set status = 'running',
      planned_end_at = v_now + pg_catalog.make_interval(secs => remaining_duration_seconds),
      remaining_duration_seconds = null,
      paused_at = null,
      paused_by_user_id = null,
      end_reason = null,
      junction_ids = (
        select pg_catalog.array_agg(x.id order by x.id)
        from (select distinct unnest(p_junction_ids) as id) x
      ),
      junction_snapshot = v_snapshot,
      updated_at = v_now
  where id = p_simulation_id and farm_id = p_farm_id;

  return p_simulation_id;
end;
$demo_resume$;

create or replace function public.stop_demo_irrigation_simulation(
  p_farm_id uuid,
  p_simulation_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $demo_stop$
declare
  v_actor uuid := auth.uid();
  v_is_demo boolean;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_status text;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_simulation_id is null then
    raise exception 'invalid_demo_irrigation_request' using errcode = '22023';
  end if;

  select f.is_demo into v_is_demo
  from public.farms f
  where f.id = p_farm_id and f.archived_at is null
  for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_is_demo is not true then
    raise exception 'demo_simulation_requires_demo_farm' using errcode = '23514';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  update public.demo_irrigation_simulations
  set status = case when status = 'running' and planned_end_at <= v_now then 'completed' else 'stopped' end,
      ended_at = case when status = 'running' and planned_end_at <= v_now then planned_end_at else v_now end,
      end_reason = case when status = 'running' and planned_end_at <= v_now then 'duration_elapsed' else 'operator_stopped' end,
      ended_by_user_id = v_actor,
      remaining_duration_seconds = null,
      paused_at = null,
      paused_by_user_id = null,
      updated_at = v_now
  where id = p_simulation_id
    and farm_id = p_farm_id
    and status in ('running', 'paused')
  returning status into v_status;

  if not found then
    raise exception 'demo_simulation_not_active' using errcode = '55000';
  end if;
  return p_simulation_id;
end;
$demo_stop$;

revoke all on function public.pause_demo_irrigation_simulation(uuid,uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.resume_demo_irrigation_simulation(uuid,uuid,uuid[])
  from public, anon, authenticated, service_role;
revoke all on function public.stop_demo_irrigation_simulation(uuid,uuid)
  from public, anon, authenticated, service_role;

grant execute on function public.pause_demo_irrigation_simulation(uuid,uuid)
  to authenticated;
grant execute on function public.resume_demo_irrigation_simulation(uuid,uuid,uuid[])
  to authenticated;
grant execute on function public.stop_demo_irrigation_simulation(uuid,uuid)
  to authenticated;

commit;
