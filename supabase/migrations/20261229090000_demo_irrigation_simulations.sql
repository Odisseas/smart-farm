begin;

alter table public.farms
  add column if not exists is_demo boolean not null default false;

update public.farms
set is_demo = true
where name = 'DEMO · Smart Farm Playground'
  and is_demo = false;

create table public.demo_irrigation_simulations (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  station_id uuid not null,
  field_id uuid not null,
  duration_seconds integer not null check (duration_seconds between 1 and 86400),
  status text not null default 'running'
    check (status in ('running', 'completed', 'stopped')),
  started_at timestamptz not null default clock_timestamp(),
  planned_end_at timestamptz not null,
  ended_at timestamptz,
  end_reason text,
  junction_ids uuid[] not null,
  junction_snapshot jsonb not null,
  started_by_user_id uuid not null references auth.users(id),
  ended_by_user_id uuid references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint demo_irrigation_simulations_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint demo_irrigation_simulations_field_same_farm
    foreign key (field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  constraint demo_irrigation_simulations_end_state_check
    check (
      (status = 'running' and ended_at is null and ended_by_user_id is null)
      or (status in ('completed', 'stopped') and ended_at is not null)
    )
);

create index demo_irrigation_simulations_field_history_idx
  on public.demo_irrigation_simulations (farm_id, field_id, started_at desc);
create index demo_irrigation_simulations_station_history_idx
  on public.demo_irrigation_simulations (farm_id, station_id, started_at desc);
create unique index demo_irrigation_simulations_one_running_station_uidx
  on public.demo_irrigation_simulations (farm_id, station_id)
  where status = 'running';

alter table public.demo_irrigation_simulations enable row level security;

revoke all on public.demo_irrigation_simulations from public, anon, authenticated, service_role;
grant select on public.demo_irrigation_simulations to authenticated;

create policy demo_irrigation_simulations_select_members
  on public.demo_irrigation_simulations
  for select to authenticated
  using (public.has_farm_permission(farm_id, 'farm.read'));

create or replace function public.start_demo_irrigation_simulation(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_duration_seconds integer,
  p_junction_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $demo_start$
declare
  v_actor uuid := auth.uid();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_farm_is_demo boolean;
  v_farm_archived_at timestamptz;
  v_station_archived_at timestamptz;
  v_field_archived_at timestamptz;
  v_field_station_id uuid;
  v_snapshot jsonb;
  v_simulation_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_station_id is null or p_field_id is null
     or p_duration_seconds is null or p_duration_seconds not between 1 and 86400
     or p_junction_ids is null or pg_catalog.cardinality(p_junction_ids) = 0 then
    raise exception 'invalid_demo_irrigation_request' using errcode = '22023';
  end if;

  select f.is_demo, f.archived_at into v_farm_is_demo, v_farm_archived_at
  from public.farms f where f.id = p_farm_id for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_farm_archived_at is not null then
    raise exception 'farm_archived' using errcode = '55000';
  end if;
  if v_farm_is_demo is not true then
    raise exception 'demo_simulation_requires_demo_farm' using errcode = '23514';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select ps.archived_at into v_station_archived_at
  from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id
  for update;
  if not found then raise exception 'station_not_found' using errcode = 'P0002'; end if;
  if v_station_archived_at is not null then
    raise exception 'station_archived' using errcode = '55000';
  end if;

  select f.archived_at, f.station_id
    into v_field_archived_at, v_field_station_id
  from public.fields f
  where f.id = p_field_id and f.farm_id = p_farm_id
  for update;
  if not found then raise exception 'field_not_found' using errcode = 'P0002'; end if;
  if v_field_archived_at is not null then
    raise exception 'field_archived' using errcode = '55000';
  end if;
  if v_field_station_id is distinct from p_station_id then
    raise exception 'field_station_connection_mismatch' using errcode = '23514';
  end if;

  v_snapshot := public.assert_field_preparation_snapshot(
    p_farm_id, p_station_id, p_field_id, p_junction_ids
  );

  update public.demo_irrigation_simulations
  set status = 'completed',
      ended_at = planned_end_at,
      end_reason = 'duration_elapsed',
      updated_at = v_now
  where farm_id = p_farm_id
    and station_id = p_station_id
    and status = 'running'
    and planned_end_at <= v_now;

  if exists (
    select 1 from public.station_operations o
    where o.farm_id = p_farm_id
      and o.station_id = p_station_id
      and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
  ) then
    raise exception 'real_station_operation_active' using errcode = '55000';
  end if;

  insert into public.demo_irrigation_simulations (
    farm_id, station_id, field_id, duration_seconds, planned_end_at,
    junction_ids, junction_snapshot, started_by_user_id
  ) values (
    p_farm_id, p_station_id, p_field_id, p_duration_seconds,
    v_now + pg_catalog.make_interval(secs => p_duration_seconds),
    (select pg_catalog.array_agg(x.id order by x.id)
       from (select distinct unnest(p_junction_ids) as id) x),
    v_snapshot, v_actor
  ) returning id into v_simulation_id;

  return v_simulation_id;
end;
$demo_start$;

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
  set status = case when planned_end_at <= v_now then 'completed' else 'stopped' end,
      ended_at = case when planned_end_at <= v_now then planned_end_at else v_now end,
      end_reason = case when planned_end_at <= v_now then 'duration_elapsed' else 'operator_stopped' end,
      ended_by_user_id = v_actor,
      updated_at = v_now
  where id = p_simulation_id
    and farm_id = p_farm_id
    and status = 'running'
  returning status into v_status;

  if not found then
    raise exception 'demo_simulation_not_running' using errcode = '55000';
  end if;
  return p_simulation_id;
end;
$demo_stop$;

revoke all on function public.start_demo_irrigation_simulation(uuid,uuid,uuid,integer,uuid[])
  from public, anon, authenticated, service_role;
revoke all on function public.stop_demo_irrigation_simulation(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.start_demo_irrigation_simulation(uuid,uuid,uuid,integer,uuid[])
  to authenticated;
grant execute on function public.stop_demo_irrigation_simulation(uuid,uuid)
  to authenticated;

commit;
