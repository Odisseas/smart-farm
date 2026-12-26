-- Farm structure: tenant-scoped fields, pump stations and assignment history.
-- This migration intentionally creates no direct human write path. Mutations
-- will be introduced through narrow transactional RPCs after their lifecycle
-- and active-irrigation checks are implemented.
begin;

create extension if not exists btree_gist with schema extensions;
set local search_path = pg_catalog, public, extensions;

create table public.fields (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  name text not null,
  area_stremma numeric,
  crop_type text,
  seed_variety text,
  irrigation_type text,
  image_path text,
  owner_name text,
  is_rented boolean not null default false,
  renter_name text,
  tax_declaration_ref text,
  agrotiko_code text,
  notes text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  archived_at timestamptz,
  constraint fields_id_farm_unique unique (id, farm_id),
  constraint fields_name_nonempty check (pg_catalog.length(pg_catalog.btrim(name)) > 0),
  constraint fields_area_positive check (area_stremma is null or area_stremma > 0),
  constraint fields_irrigation_type_valid check (
    irrigation_type is null
    or irrigation_type in ('water_gun', 'sprinkler', 'drip', 'other')
  )
);

create unique index fields_active_name_uidx
  on public.fields (farm_id, pg_catalog.lower(pg_catalog.btrim(name)))
  where archived_at is null;

create index fields_farm_active_idx
  on public.fields (farm_id, archived_at);

create trigger fields_set_updated_at
before update on public.fields
for each row execute function public.set_updated_at();

create table public.pump_stations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  name text not null,
  location_notes text,
  latitude numeric(9, 6),
  longitude numeric(9, 6),
  power_source text,
  pump_model text,
  reel_model text,
  notes text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  archived_at timestamptz,
  constraint pump_stations_id_farm_unique unique (id, farm_id),
  constraint pump_stations_name_nonempty check (pg_catalog.length(pg_catalog.btrim(name)) > 0),
  constraint pump_stations_coordinates_pair check (
    (latitude is null and longitude is null)
    or (latitude is not null and longitude is not null)
  ),
  constraint pump_stations_latitude_range check (
    latitude is null or latitude between -90 and 90
  ),
  constraint pump_stations_longitude_range check (
    longitude is null or longitude between -180 and 180
  ),
  constraint pump_stations_power_source_valid check (
    power_source is null
    or power_source in ('grid', 'generator', 'solar', 'other')
  )
);

create unique index pump_stations_active_name_uidx
  on public.pump_stations (farm_id, pg_catalog.lower(pg_catalog.btrim(name)))
  where archived_at is null;

create index pump_stations_farm_active_idx
  on public.pump_stations (farm_id, archived_at);

create trigger pump_stations_set_updated_at
before update on public.pump_stations
for each row execute function public.set_updated_at();

create table public.field_station_assignments (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  field_id uuid not null,
  station_id uuid not null,
  assignment_type text not null,
  starts_at timestamptz not null,
  ends_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  ended_by uuid references auth.users(id) on delete restrict,
  reason text,
  created_at timestamptz not null default pg_catalog.now(),
  constraint field_station_assignments_id_farm_unique unique (id, farm_id),
  constraint field_station_assignments_field_same_farm
    foreign key (field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  constraint field_station_assignments_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint field_station_assignments_type_valid
    check (assignment_type in ('usual', 'temporary')),
  constraint field_station_assignments_end_after_start
    check (ends_at is null or ends_at > starts_at),
  constraint field_station_assignments_end_attribution
    check (
      (ends_at is null and ended_by is null)
      or (ends_at is not null and ended_by is not null)
    ),
  constraint field_station_assignments_no_overlapping_periods
    exclude using gist (
      farm_id with =,
      field_id with =,
      assignment_type with =,
      pg_catalog.tstzrange(starts_at, ends_at, '[)') with &&
    )
);

create index field_station_assignments_field_timeline_idx
  on public.field_station_assignments
  (farm_id, field_id, assignment_type, starts_at desc);

create index field_station_assignments_station_timeline_idx
  on public.field_station_assignments
  (farm_id, station_id, starts_at desc);

-- Active farm members may read ordinary farm structure. There are deliberately
-- no INSERT/UPDATE/DELETE policies or grants for authenticated users.
alter table public.fields enable row level security;
alter table public.pump_stations enable row level security;
alter table public.field_station_assignments enable row level security;

create policy fields_select_farm_members
on public.fields
for select
to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

create policy pump_stations_select_farm_members
on public.pump_stations
for select
to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

create policy field_station_assignments_select_farm_members
on public.field_station_assignments
for select
to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

revoke all on public.fields, public.pump_stations, public.field_station_assignments
  from public, anon, authenticated;

grant select (
  id, farm_id, name, area_stremma, crop_type, seed_variety, irrigation_type,
  image_path, owner_name, is_rented, renter_name, tax_declaration_ref,
  agrotiko_code, notes, created_at, updated_at, archived_at
) on public.fields to authenticated;

grant select (
  id, farm_id, name, location_notes, latitude, longitude, power_source,
  pump_model, reel_model, notes, created_at, updated_at, archived_at
) on public.pump_stations to authenticated;

grant select (
  id, farm_id, field_id, station_id, assignment_type, starts_at, ends_at,
  created_by, ended_by, reason, created_at
) on public.field_station_assignments to authenticated;

commit;
