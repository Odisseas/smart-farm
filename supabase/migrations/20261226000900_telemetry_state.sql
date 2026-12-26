-- Normalized telemetry and trusted current-state projections.
-- Device credentials and ingress verification remain a separate server-side boundary.
begin;

set local search_path = pg_catalog, public;

create table public.sensor_readings (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  sensor_id uuid not null,
  source_reading_id uuid not null,
  recorded_at timestamptz not null,
  received_at timestamptz not null default pg_catalog.now(),
  value double precision not null,
  quality text not null default 'valid',
  metadata jsonb,
  constraint sensor_readings_sensor_same_farm
    foreign key (sensor_id, farm_id)
    references public.sensors(id, farm_id) on delete restrict,
  constraint sensor_readings_source_id_unique
    unique (sensor_id, source_reading_id),
  constraint sensor_readings_value_finite
    check (
      value > '-Infinity'::double precision
      and value < 'Infinity'::double precision
    ),
  constraint sensor_readings_quality_valid
    check (quality in ('valid', 'suspect')),
  constraint sensor_readings_metadata_object
    check (
      metadata is null
      or (
        pg_catalog.jsonb_typeof(metadata) = 'object'
        and pg_catalog.pg_column_size(metadata) <= 2048
      )
    )
);

create index sensor_readings_sensor_time_idx
  on public.sensor_readings (farm_id, sensor_id, recorded_at desc);

create index sensor_readings_received_time_idx
  on public.sensor_readings (farm_id, received_at desc);

create function public.set_sensor_reading_received_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.received_at := pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.set_sensor_reading_received_at()
  from public, anon, authenticated, service_role;

create trigger sensor_readings_server_received_at
before insert on public.sensor_readings
for each row execute function public.set_sensor_reading_received_at();

create table public.device_state (
  device_id uuid primary key,
  farm_id uuid not null,
  reported_health text not null default 'unknown',
  reported_at timestamptz,
  last_received_at timestamptz not null default pg_catalog.now(),
  reported_firmware_version text,
  health_summary jsonb,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint device_state_farm_device_unique unique (farm_id, device_id),
  constraint device_state_device_same_farm
    foreign key (device_id, farm_id)
    references public.devices(id, farm_id) on delete restrict,
  constraint device_state_health_valid
    check (reported_health in ('healthy', 'degraded', 'fault', 'unknown')),
  constraint device_state_health_summary_object
    check (
      health_summary is null
      or (
        pg_catalog.jsonb_typeof(health_summary) = 'object'
        and pg_catalog.pg_column_size(health_summary) <= 2048
      )
    )
);

create index device_state_farm_received_idx
  on public.device_state (farm_id, last_received_at desc);

create function public.set_device_state_received_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.last_received_at := pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.set_device_state_received_at()
  from public, anon, authenticated, service_role;

create trigger device_state_server_received_at
before insert or update on public.device_state
for each row execute function public.set_device_state_received_at();

create trigger device_state_set_updated_at
before update on public.device_state
for each row execute function public.set_updated_at();

create table public.actuator_state (
  actuator_id uuid primary key,
  farm_id uuid not null,
  desired_state text not null default 'unknown',
  last_command_id uuid,
  reported_state text not null default 'unknown',
  evidence_type text not null default 'none',
  reported_at timestamptz,
  received_at timestamptz,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint actuator_state_farm_actuator_unique unique (farm_id, actuator_id),
  constraint actuator_state_actuator_same_farm
    foreign key (actuator_id, farm_id)
    references public.actuators(id, farm_id) on delete restrict,
  constraint actuator_state_desired_valid
    check (desired_state in ('on', 'off', 'unknown')),
  constraint actuator_state_reported_valid
    check (reported_state in ('on', 'off', 'unknown', 'fault')),
  constraint actuator_state_evidence_valid
    check (evidence_type in ('none', 'controller_output', 'independent_feedback')),
  constraint actuator_state_evidence_consistency
    check (
      (evidence_type = 'none' and reported_state = 'unknown')
      or evidence_type <> 'none'
    )
);

create index actuator_state_farm_idx
  on public.actuator_state (farm_id, updated_at desc);

create function public.set_actuator_state_received_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.reported_at is not null
       or new.reported_state <> 'unknown'
       or new.evidence_type <> 'none' then
      new.received_at := pg_catalog.now();
    else
      new.received_at := null;
    end if;
  elsif new.reported_at is distinct from old.reported_at
     or new.reported_state is distinct from old.reported_state
     or new.evidence_type is distinct from old.evidence_type then
    new.received_at := pg_catalog.now();
  end if;
  return new;
end;
$$;

revoke all on function public.set_actuator_state_received_at()
  from public, anon, authenticated, service_role;

create trigger actuator_state_server_received_at
before insert or update on public.actuator_state
for each row execute function public.set_actuator_state_received_at();

create trigger actuator_state_set_updated_at
before update on public.actuator_state
for each row execute function public.set_updated_at();

alter table public.sensor_readings enable row level security;
alter table public.device_state enable row level security;
alter table public.actuator_state enable row level security;

create policy sensor_readings_select_farm_members
on public.sensor_readings for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

create policy device_state_select_farm_members
on public.device_state for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

create policy actuator_state_select_farm_members
on public.actuator_state for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

revoke all on public.sensor_readings, public.device_state, public.actuator_state
  from public, anon, authenticated, service_role;

grant select (
  id, farm_id, sensor_id, source_reading_id, recorded_at, received_at,
  value, quality, metadata
) on public.sensor_readings to authenticated;

grant select, insert on public.sensor_readings to service_role;

grant select (
  device_id, farm_id, reported_health, reported_at, last_received_at,
  reported_firmware_version, health_summary, updated_at
) on public.device_state to authenticated;

grant select, insert, update on public.device_state to service_role;

grant select (
  actuator_id, farm_id, desired_state, last_command_id, reported_state,
  evidence_type, reported_at, received_at, updated_at
) on public.actuator_state to authenticated;

grant select, insert, update on public.actuator_state to service_role;

commit;
