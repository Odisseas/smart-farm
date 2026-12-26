-- Manual station/field junction catalogue, reported status and immutable history.
-- Junction indicators are user reports, not sensor feedback or physical proof.
begin;

set local search_path = pg_catalog, public;

create table public.station_field_junctions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  station_id uuid not null,
  field_id uuid not null,
  reported_status text not null default 'unknown',
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  updated_by uuid not null references auth.users(id) on delete restrict,
  retired_at timestamptz,
  retired_by uuid references auth.users(id) on delete restrict,
  retirement_reason text,
  constraint station_field_junctions_id_farm_unique unique (id, farm_id),
  constraint station_field_junctions_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint station_field_junctions_field_same_farm
    foreign key (field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  constraint station_field_junctions_status_valid
    check (reported_status in ('on', 'off', 'unknown')),
  constraint station_field_junctions_retirement_attribution
    check (
      (retired_at is null and retired_by is null)
      or (retired_at is not null and retired_by is not null)
    ),
  constraint station_field_junctions_retirement_reason_length
    check (retirement_reason is null or pg_catalog.length(retirement_reason) <= 500)
);

-- A physical connection has one retained catalogue record for a station/field pair.
create unique index station_field_junctions_station_field_uidx
  on public.station_field_junctions (farm_id, station_id, field_id);

-- Only one active junction per station may be reported ON.
create unique index station_field_junctions_one_active_on_per_station_uidx
  on public.station_field_junctions (farm_id, station_id)
  where reported_status = 'on' and retired_at is null;

create index station_field_junctions_field_idx
  on public.station_field_junctions (farm_id, field_id, retired_at);

create index station_field_junctions_station_status_idx
  on public.station_field_junctions (farm_id, station_id, retired_at, reported_status);

create trigger station_field_junctions_set_updated_at
before update on public.station_field_junctions
for each row execute function public.set_updated_at();

create table public.junction_status_history (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  junction_id uuid not null,
  previous_status text,
  new_status text not null,
  changed_by uuid not null references auth.users(id) on delete restrict,
  changed_at timestamptz not null default pg_catalog.now(),
  reason text,
  change_batch_id uuid not null,
  constraint junction_status_history_junction_same_farm
    foreign key (junction_id, farm_id)
    references public.station_field_junctions(id, farm_id) on delete restrict,
  constraint junction_status_history_previous_valid
    check (previous_status is null or previous_status in ('on', 'off', 'unknown')),
  constraint junction_status_history_new_valid
    check (new_status in ('on', 'off', 'unknown')),
  constraint junction_status_history_reason_length
    check (reason is null or pg_catalog.length(reason) <= 500),
  constraint junction_status_history_initial_state
    check (previous_status is not null or new_status = 'unknown')
);

create index junction_status_history_junction_time_idx
  on public.junction_status_history (farm_id, junction_id, changed_at desc);

create index junction_status_history_farm_time_idx
  on public.junction_status_history (farm_id, changed_at desc);

-- A retired junction is retained as historical inventory. Its last reported
-- status is preserved, but it can no longer be changed or selected operationally.
create function public.guard_retired_station_field_junction()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.retired_at is not null then
    if new.retired_at is distinct from old.retired_at
       or new.retired_by is distinct from old.retired_by
       or new.retirement_reason is distinct from old.retirement_reason
       or new.reported_status is distinct from old.reported_status then
      raise exception using
        errcode = '23514',
        message = 'retired_junction_is_immutable';
    end if;
  elsif new.retired_at is not null then
    if new.retired_by is null then
      raise exception using
        errcode = '23514',
        message = 'retirement_actor_required';
    end if;
    if new.reported_status is distinct from old.reported_status then
      raise exception using
        errcode = '23514',
        message = 'retirement_cannot_change_reported_status';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_retired_station_field_junction()
  from public, anon, authenticated, service_role;

create trigger station_field_junctions_retirement_guard
before update on public.station_field_junctions
for each row execute function public.guard_retired_station_field_junction();

-- Create a physical connection record. New indicators always start unknown.
create function public.create_station_field_junction(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_junction_id uuid := pg_catalog.gen_random_uuid();
  v_change_batch_id uuid := pg_catalog.gen_random_uuid();
begin
  if v_actor_id is null
     or not public.has_farm_permission(p_farm_id, 'farm.structure.manage') then
    raise exception using errcode = '42501', message = 'permission_denied';
  end if;

  if p_reason is not null and pg_catalog.length(p_reason) > 500 then
    raise exception using errcode = '22023', message = 'reason_too_long';
  end if;

  perform 1
  from public.farms f
  where f.id = p_farm_id and f.archived_at is null
  for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'farm_not_active';
  end if;

  perform 1
  from public.pump_stations s
  where s.id = p_station_id
    and s.farm_id = p_farm_id
    and s.archived_at is null
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'station_not_active_in_farm';
  end if;

  perform 1
  from public.fields f
  where f.id = p_field_id
    and f.farm_id = p_farm_id
    and f.archived_at is null
  for key share;
  if not found then
    raise exception using errcode = 'P0001', message = 'field_not_active_in_farm';
  end if;

  insert into public.station_field_junctions (
    id, farm_id, station_id, field_id, reported_status, created_by, updated_by
  ) values (
    v_junction_id, p_farm_id, p_station_id, p_field_id, 'unknown', v_actor_id, v_actor_id
  );

  insert into public.junction_status_history (
    farm_id, junction_id, previous_status, new_status,
    changed_by, reason, change_batch_id
  ) values (
    p_farm_id, v_junction_id, null, 'unknown',
    v_actor_id, p_reason, v_change_batch_id
  );

  return v_junction_id;
end;
$$;

-- Change the user-reported indicator. The station lock serializes every status
-- change at that station; the partial unique index is a second integrity guard.
create function public.set_station_field_junction_status(
  p_junction_id uuid,
  p_new_status text,
  p_confirm_other_junctions_off boolean default false,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_farm_id uuid;
  v_station_id uuid;
  v_station_archived_at timestamptz;
  v_retired_at timestamptz;
  v_previous_status text;
  v_change_batch_id uuid := pg_catalog.gen_random_uuid();
  v_changed_ids uuid[] := array[]::uuid[];
  v_other_ids uuid[];
  v_updated_ids uuid[];
begin
  if v_actor_id is null then
    raise exception using errcode = '42501', message = 'permission_denied';
  end if;

  if p_new_status is null or p_new_status not in ('on', 'off', 'unknown') then
    raise exception using errcode = '22023', message = 'invalid_reported_status';
  end if;

  if p_reason is not null and pg_catalog.length(p_reason) > 500 then
    raise exception using errcode = '22023', message = 'reason_too_long';
  end if;

  select j.farm_id, j.station_id
    into v_farm_id, v_station_id
  from public.station_field_junctions j
  where j.id = p_junction_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'junction_not_found';
  end if;

  perform 1
  from public.farms f
  where f.id = v_farm_id and f.archived_at is null
  for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'farm_not_active';
  end if;

  select s.archived_at
    into v_station_archived_at
  from public.pump_stations s
  where s.id = v_station_id and s.farm_id = v_farm_id
  for update;
  if not found or v_station_archived_at is not null then
    raise exception using errcode = 'P0001', message = 'station_not_active';
  end if;

  select j.retired_at, j.reported_status
    into v_retired_at, v_previous_status
  from public.station_field_junctions j
  where j.id = p_junction_id and j.farm_id = v_farm_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'junction_not_found';
  end if;

  if v_retired_at is not null then
    raise exception using errcode = 'P0001', message = 'junction_retired';
  end if;

  if not public.has_farm_permission(v_farm_id, 'farm.irrigation.operate') then
    raise exception using errcode = '42501', message = 'permission_denied';
  end if;

  if p_new_status = 'on' then
    perform j.id
    from public.station_field_junctions j
    where j.farm_id = v_farm_id
      and j.station_id = v_station_id
      and j.id <> p_junction_id
      and j.retired_at is null
      and j.reported_status = 'on'
    order by j.id
    for update;

    select pg_catalog.array_agg(j.id order by j.id)
      into v_other_ids
    from public.station_field_junctions j
    where j.farm_id = v_farm_id
      and j.station_id = v_station_id
      and j.id <> p_junction_id
      and j.retired_at is null
      and j.reported_status = 'on';

    if pg_catalog.coalesce(pg_catalog.cardinality(v_other_ids), 0) > 0
       and p_confirm_other_junctions_off is not true then
      raise exception using
        errcode = 'P0001',
        message = 'confirmation_required_other_junctions_will_be_marked_off';
    end if;

    if pg_catalog.coalesce(pg_catalog.cardinality(v_other_ids), 0) > 0 then
      with changed as (
        update public.station_field_junctions j
        set reported_status = 'off',
            updated_by = v_actor_id
        where j.id = any(v_other_ids)
        returning j.id
      )
      select pg_catalog.array_agg(changed.id order by changed.id)
        into v_updated_ids
      from changed;

      insert into public.junction_status_history (
        farm_id, junction_id, previous_status, new_status,
        changed_by, reason, change_batch_id
      )
      select v_farm_id, changed.id, 'on', 'off',
             v_actor_id, p_reason, v_change_batch_id
      from pg_catalog.unnest(v_updated_ids) as changed(id);

      v_changed_ids := v_changed_ids || v_updated_ids;
    end if;
  end if;

  if v_previous_status is distinct from p_new_status then
    update public.station_field_junctions j
    set reported_status = p_new_status,
        updated_by = v_actor_id
    where j.id = p_junction_id;

    insert into public.junction_status_history (
      farm_id, junction_id, previous_status, new_status,
      changed_by, reason, change_batch_id
    ) values (
      v_farm_id, p_junction_id, v_previous_status, p_new_status,
      v_actor_id, p_reason, v_change_batch_id
    );

    v_changed_ids := pg_catalog.array_append(v_changed_ids, p_junction_id);
  end if;

  return pg_catalog.jsonb_build_object(
    'junction_id', p_junction_id,
    'reported_status', p_new_status,
    'change_batch_id', v_change_batch_id,
    'changed_junction_ids', pg_catalog.to_jsonb(v_changed_ids)
  );
end;
$$;

-- Retire a physical connection without deleting its record or rewriting its
-- last reported indicator. The retirement columns preserve actor/time/reason.
create function public.retire_station_field_junction(
  p_junction_id uuid,
  p_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_farm_id uuid;
  v_station_id uuid;
  v_retired_at timestamptz;
begin
  if v_actor_id is null then
    raise exception using errcode = '42501', message = 'permission_denied';
  end if;

  if p_reason is not null and pg_catalog.length(p_reason) > 500 then
    raise exception using errcode = '22023', message = 'reason_too_long';
  end if;

  select j.farm_id, j.station_id
    into v_farm_id, v_station_id
  from public.station_field_junctions j
  where j.id = p_junction_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'junction_not_found';
  end if;

  perform 1
  from public.farms f
  where f.id = v_farm_id and f.archived_at is null
  for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'farm_not_active';
  end if;

  perform 1
  from public.pump_stations s
  where s.id = v_station_id
    and s.farm_id = v_farm_id
    and s.archived_at is null
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'station_not_active';
  end if;

  select j.retired_at
    into v_retired_at
  from public.station_field_junctions j
  where j.id = p_junction_id and j.farm_id = v_farm_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'junction_not_found';
  end if;

  if not public.has_farm_permission(v_farm_id, 'farm.structure.manage') then
    raise exception using errcode = '42501', message = 'permission_denied';
  end if;

  if v_retired_at is not null then
    return false;
  end if;

  update public.station_field_junctions j
  set retired_at = pg_catalog.now(),
      retired_by = v_actor_id,
      retirement_reason = p_reason,
      updated_by = v_actor_id
  where j.id = p_junction_id;

  return true;
end;
$$;

revoke all on function public.create_station_field_junction(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.set_station_field_junction_status(uuid, text, boolean, text)
  from public, anon, authenticated, service_role;
revoke all on function public.retire_station_field_junction(uuid, text)
  from public, anon, authenticated, service_role;

grant execute on function public.create_station_field_junction(uuid, uuid, uuid, text)
  to authenticated;
grant execute on function public.set_station_field_junction_status(uuid, text, boolean, text)
  to authenticated;
grant execute on function public.retire_station_field_junction(uuid, text)
  to authenticated;

alter table public.station_field_junctions enable row level security;
alter table public.junction_status_history enable row level security;

create policy station_field_junctions_select_farm_members
on public.station_field_junctions for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

create policy junction_status_history_select_farm_members
on public.junction_status_history for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

revoke all on public.station_field_junctions, public.junction_status_history
  from public, anon, authenticated, service_role;

grant select (
  id, farm_id, station_id, field_id, reported_status,
  created_at, updated_at, created_by, updated_by,
  retired_at, retired_by, retirement_reason
) on public.station_field_junctions to authenticated;

grant select (
  id, farm_id, junction_id, previous_status, new_status,
  changed_by, changed_at, reason, change_batch_id
) on public.junction_status_history to authenticated;

commit;
