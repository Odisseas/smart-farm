-- Hardware inventory: tenant-scoped devices, sensors and actuators.
-- Credentials and device ingress are deliberately not part of this migration.
begin;

set local search_path = pg_catalog, public;

create table public.devices (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  station_id uuid not null,
  parent_device_id uuid,
  device_role text not null,
  device_type text not null,
  name text not null,
  serial_number text,
  enabled boolean not null default true,
  firmware_version text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  retired_at timestamptz,
  constraint devices_id_farm_unique unique (id, farm_id),
  constraint devices_id_farm_station_unique unique (id, farm_id, station_id),
  constraint devices_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint devices_parent_same_station
    foreign key (parent_device_id, farm_id, station_id)
    references public.devices(id, farm_id, station_id) on delete restrict,
  constraint devices_parent_not_self
    check (parent_device_id is null or parent_device_id <> id),
  constraint devices_controller_has_no_parent
    check (device_role <> 'station_controller' or parent_device_id is null),
  constraint devices_role_valid
    check (device_role in (
      'station_controller', 'sensor_node', 'weather_node', 'communications_module'
    )),
  constraint devices_type_nonempty
    check (pg_catalog.length(pg_catalog.btrim(device_type)) > 0),
  constraint devices_name_nonempty
    check (pg_catalog.length(pg_catalog.btrim(name)) > 0)
);

create unique index devices_one_active_controller_per_station_uidx
  on public.devices (farm_id, station_id)
  where device_role = 'station_controller' and retired_at is null;

create unique index devices_serial_number_uidx
  on public.devices (farm_id, pg_catalog.lower(pg_catalog.btrim(serial_number)))
  where serial_number is not null;

create index devices_station_idx on public.devices (farm_id, station_id, retired_at);
create index devices_parent_idx on public.devices (farm_id, parent_device_id)
  where parent_device_id is not null;

create trigger devices_set_updated_at
before update on public.devices
for each row execute function public.set_updated_at();

create function public.validate_device_parent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent_role text;
  v_parent_parent_id uuid;
  v_parent_retired_at timestamptz;
begin
  if new.parent_device_id is not null then
    select d.device_role, d.parent_device_id, d.retired_at
      into v_parent_role, v_parent_parent_id, v_parent_retired_at
    from public.devices d
    where d.id = new.parent_device_id
      and d.farm_id = new.farm_id
      and d.station_id = new.station_id;

    if not found
       or v_parent_role <> 'station_controller'
       or v_parent_parent_id is not null
       or v_parent_retired_at is not null then
      raise exception 'A subordinate device must reference the active primary station controller'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE'
     and old.device_role = 'station_controller'
     and old.retired_at is null
     and (
       new.device_role <> 'station_controller'
       or new.retired_at is not null
     )
     and exists (
       select 1
       from public.devices child
       where child.parent_device_id = old.id
         and child.farm_id = old.farm_id
         and child.station_id = old.station_id
         and child.retired_at is null
     ) then
    raise exception 'A primary controller with active subordinate devices cannot be demoted or retired'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_device_parent() from public, anon, authenticated, service_role;

create trigger devices_validate_parent
before insert or update of parent_device_id, device_role, farm_id, station_id, retired_at
on public.devices
for each row execute function public.validate_device_parent();

create table public.sensors (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  device_id uuid not null,
  field_id uuid,
  code text not null,
  measurement_type text not null,
  unit text not null,
  placement text,
  enabled boolean not null default true,
  calibration_offset numeric,
  calibration_scale numeric not null default 1,
  calibrated_at timestamptz,
  calibration_notes text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  retired_at timestamptz,
  constraint sensors_id_farm_unique unique (id, farm_id),
  constraint sensors_device_same_farm
    foreign key (device_id, farm_id)
    references public.devices(id, farm_id) on delete restrict,
  constraint sensors_field_same_farm
    foreign key (field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  constraint sensors_code_nonempty
    check (pg_catalog.length(pg_catalog.btrim(code)) > 0),
  constraint sensors_measurement_type_nonempty
    check (pg_catalog.length(pg_catalog.btrim(measurement_type)) > 0),
  constraint sensors_unit_nonempty
    check (pg_catalog.length(pg_catalog.btrim(unit)) > 0),
  constraint sensors_calibration_scale_positive
    check (calibration_scale > 0)
);

create unique index sensors_device_code_uidx
  on public.sensors (farm_id, device_id, pg_catalog.lower(pg_catalog.btrim(code)));

create index sensors_field_idx on public.sensors (farm_id, field_id)
  where field_id is not null;

create trigger sensors_set_updated_at
before update on public.sensors
for each row execute function public.set_updated_at();

create table public.actuators (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  device_id uuid not null,
  station_id uuid not null,
  actuator_type text not null,
  code text not null,
  name text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  retired_at timestamptz,
  constraint actuators_id_farm_unique unique (id, farm_id),
  constraint actuators_device_station_same_farm
    foreign key (device_id, farm_id, station_id)
    references public.devices(id, farm_id, station_id) on delete restrict,
  constraint actuators_type_nonempty
    check (pg_catalog.length(pg_catalog.btrim(actuator_type)) > 0),
  constraint actuators_code_nonempty
    check (pg_catalog.length(pg_catalog.btrim(code)) > 0),
  constraint actuators_name_nonempty
    check (pg_catalog.length(pg_catalog.btrim(name)) > 0)
);

create unique index actuators_device_code_uidx
  on public.actuators (farm_id, device_id, pg_catalog.lower(pg_catalog.btrim(code)));

create index actuators_station_idx on public.actuators (farm_id, station_id, retired_at);

create trigger actuators_set_updated_at
before update on public.actuators
for each row execute function public.set_updated_at();

alter table public.devices enable row level security;
alter table public.sensors enable row level security;
alter table public.actuators enable row level security;

create policy devices_select_farm_members
on public.devices for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

create policy sensors_select_farm_members
on public.sensors for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

create policy actuators_select_farm_members
on public.actuators for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

revoke all on public.devices, public.sensors, public.actuators
  from public, anon, authenticated, service_role;

grant select (
  id, farm_id, station_id, parent_device_id, device_role, device_type,
  name, serial_number, enabled, firmware_version, created_at, updated_at, retired_at
) on public.devices to authenticated;

grant select (
  id, farm_id, device_id, field_id, code, measurement_type, unit, placement,
  enabled, calibration_offset, calibration_scale, calibrated_at,
  calibration_notes, created_at, updated_at, retired_at
) on public.sensors to authenticated;

grant select (
  id, farm_id, device_id, station_id, actuator_type, code, name, enabled,
  created_at, updated_at, retired_at
) on public.actuators to authenticated;

commit;
