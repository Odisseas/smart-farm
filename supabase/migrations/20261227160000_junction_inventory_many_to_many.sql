-- Model physical valves as station-owned inventory and attach them to fields
-- through a many-to-many relationship. A field remains connected to one station.
begin;

set local search_path = pg_catalog, public;

alter table public.fields
  add column station_id uuid;

alter table public.fields
  add constraint fields_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  add constraint fields_id_farm_station_unique
    unique (id, farm_id, station_id);

-- Preserve the existing assignment history. Backfill the static station link
-- from the effective assignment only where that result is unambiguous.
do $$
begin
  if exists (
    select a.field_id
    from public.field_station_assignments a
    join public.fields f on f.id = a.field_id and f.farm_id = a.farm_id
    where a.starts_at <= pg_catalog.clock_timestamp()
      and (a.ends_at is null or a.ends_at > pg_catalog.clock_timestamp())
      and f.station_id is null
    group by a.field_id
    having count(distinct a.station_id) > 1
  ) then
    raise exception 'cannot_backfill_ambiguous_field_station_connections';
  end if;
end;
$$;

with effective as (
  select distinct on (a.farm_id, a.field_id)
    a.farm_id, a.field_id, a.station_id
  from public.field_station_assignments a
  where a.starts_at <= pg_catalog.clock_timestamp()
    and (a.ends_at is null or a.ends_at > pg_catalog.clock_timestamp())
  order by a.farm_id, a.field_id,
    case a.assignment_type when 'temporary' then 0 else 1 end,
    a.starts_at desc
)
update public.fields f
set station_id = e.station_id
from effective e
where f.id = e.field_id and f.farm_id = e.farm_id
  and f.station_id is null;

create index fields_farm_station_idx
  on public.fields (farm_id, station_id)
  where station_id is not null;

create table public.junctions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  station_id uuid not null,
  name text not null,
  notes text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  created_by uuid not null references auth.users(id) on delete restrict,
  updated_by uuid not null references auth.users(id) on delete restrict,
  retired_at timestamptz,
  retired_by uuid references auth.users(id) on delete restrict,
  retirement_reason text,
  constraint junctions_id_farm_unique unique (id, farm_id),
  constraint junctions_id_farm_station_unique unique (id, farm_id, station_id),
  constraint junctions_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint junctions_name_nonempty
    check (pg_catalog.length(pg_catalog.btrim(name)) between 1 and 120),
  constraint junctions_notes_length
    check (notes is null or pg_catalog.length(notes) <= 2000),
  constraint junctions_retirement_attribution
    check (
      (retired_at is null and retired_by is null)
      or (retired_at is not null and retired_by is not null)
    ),
  constraint junctions_retirement_reason_length
    check (retirement_reason is null or pg_catalog.length(retirement_reason) <= 500)
);

create unique index junctions_active_station_name_uidx
  on public.junctions (farm_id, station_id, pg_catalog.lower(pg_catalog.btrim(name)))
  where retired_at is null;

create index junctions_station_active_idx
  on public.junctions (farm_id, station_id, retired_at);

create trigger junctions_set_updated_at
before update on public.junctions
for each row execute function public.set_updated_at();

create table public.junction_field_links (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  junction_id uuid not null,
  field_id uuid not null,
  attached_at timestamptz not null default pg_catalog.now(),
  attached_by uuid not null references auth.users(id) on delete restrict,
  detached_at timestamptz,
  detached_by uuid references auth.users(id) on delete restrict,
  reason text,
  constraint junction_field_links_id_farm_unique unique (id, farm_id),
  constraint junction_field_links_junction_same_station
    foreign key (junction_id, farm_id, station_id)
    references public.junctions(id, farm_id, station_id) on delete restrict,
  constraint junction_field_links_field_same_station
    foreign key (field_id, farm_id, station_id)
    references public.fields(id, farm_id, station_id) on delete restrict,
  constraint junction_field_links_detach_attribution
    check (
      (detached_at is null and detached_by is null)
      or (detached_at is not null and detached_by is not null)
    ),
  constraint junction_field_links_reason_length
    check (reason is null or pg_catalog.length(reason) <= 500)
);

create unique index junction_field_links_one_active_pair_uidx
  on public.junction_field_links (farm_id, junction_id, field_id)
  where detached_at is null;

create index junction_field_links_field_active_idx
  on public.junction_field_links (farm_id, field_id, detached_at);

create index junction_field_links_junction_active_idx
  on public.junction_field_links (farm_id, junction_id, detached_at);

alter table public.junctions enable row level security;
alter table public.junction_field_links enable row level security;

create policy junctions_select_farm_members
  on public.junctions for select to authenticated
  using (public.has_farm_permission(farm_id, 'farm.read'));

create policy junction_field_links_select_farm_members
  on public.junction_field_links for select to authenticated
  using (public.has_farm_permission(farm_id, 'farm.read'));

revoke all on public.junctions, public.junction_field_links
  from public, anon, authenticated, service_role;
grant select (
  id, farm_id, station_id, name, notes, created_at, updated_at,
  created_by, updated_by, retired_at, retired_by, retirement_reason
) on public.junctions to authenticated;
grant select (
  id, farm_id, station_id, junction_id, field_id, attached_at, attached_by,
  detached_at, detached_by, reason
) on public.junction_field_links to authenticated;
grant select (station_id) on public.fields to authenticated;

create function public.create_farm_junction(
  p_farm_id uuid,
  p_station_id uuid,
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
  v_id uuid := pg_catalog.gen_random_uuid();
begin
  if v_actor is null
     or not public.has_farm_permission(p_farm_id, 'farm.structure.manage') then
    raise exception using errcode = '42501', message = 'permission_denied';
  end if;
  if p_name is null or pg_catalog.length(pg_catalog.btrim(p_name)) not between 1 and 120
     or p_notes is not null and pg_catalog.length(p_notes) > 2000 then
    raise exception using errcode = '22023', message = 'invalid_junction_details';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null
  for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'farm_not_active';
  end if;

  perform 1 from public.pump_stations s
  where s.id = p_station_id and s.farm_id = p_farm_id and s.archived_at is null
  for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'station_not_active_in_farm';
  end if;

  insert into public.junctions (
    id, farm_id, station_id, name, notes, created_by, updated_by
  ) values (
    v_id, p_farm_id, p_station_id, pg_catalog.btrim(p_name),
    nullif(pg_catalog.btrim(p_notes), ''), v_actor, v_actor
  );
  return v_id;
end;
$$;

revoke all on function public.create_farm_junction(uuid,uuid,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_farm_junction(uuid,uuid,text,text)
  to authenticated;

create function public.attach_junction_to_field(
  p_farm_id uuid,
  p_junction_id uuid,
  p_field_id uuid,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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

  select f.station_id into v_field_station_id
  from public.fields f
  where f.id = p_field_id and f.farm_id = p_farm_id and f.archived_at is null
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'field_not_active_in_farm';
  end if;

  select j.station_id into v_station_id
  from public.junctions j
  join public.pump_stations s on s.id = j.station_id and s.farm_id = j.farm_id
  where j.id = p_junction_id and j.farm_id = p_farm_id
    and j.retired_at is null and s.archived_at is null
  for share of j, s;
  if not found then
    raise exception using errcode = 'P0001', message = 'junction_not_active_in_farm';
  end if;

  if v_field_station_id is not null and v_field_station_id <> v_station_id then
    raise exception using errcode = '23514', message = 'junction_station_does_not_match_field_station';
  end if;

  if v_field_station_id is null then
    update public.fields
    set station_id = v_station_id
    where id = p_field_id and farm_id = p_farm_id;
  end if;

  insert into public.junction_field_links (
    id, farm_id, station_id, junction_id, field_id, attached_by, reason
  ) values (
    v_link_id, p_farm_id, v_station_id, p_junction_id, p_field_id, v_actor,
    nullif(pg_catalog.btrim(p_reason), '')
  );
  return v_link_id;
end;
$$;

revoke all on function public.attach_junction_to_field(uuid,uuid,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.attach_junction_to_field(uuid,uuid,uuid,text)
  to authenticated;

create function public.detach_junction_from_field(
  p_farm_id uuid,
  p_link_id uuid,
  p_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_link public.junction_field_links%rowtype;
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

  update public.junction_field_links
  set detached_at = pg_catalog.clock_timestamp(),
      detached_by = v_actor,
      reason = coalesce(nullif(pg_catalog.btrim(p_reason), ''), reason)
  where id = p_link_id and farm_id = p_farm_id;
  return true;
end;
$$;

revoke all on function public.detach_junction_from_field(uuid,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.detach_junction_from_field(uuid,uuid,text)
  to authenticated;

comment on table public.junctions is
  'Station-owned physical valve inventory. The app does not operate or verify valve position.';
comment on table public.junction_field_links is
  'Many-to-many attachment history between station-owned valves and fields. All linked fields share the junction station.';
comment on column public.fields.station_id is
  'Static physical station connection for this field; populated when its first junction is attached. Not a temporary irrigation assignment.';

commit;
