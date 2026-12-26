-- Independent station mains-power projection and auditable safety-profile administration.
-- Controller health, incoming mains availability and pump-relay state remain distinct.
begin;

set local search_path = pg_catalog, public;

-- Allow a station power projection to prove that its sensor belongs to the
-- exact registered device assigned to that station.
alter table public.sensors
  add constraint sensors_id_farm_device_unique
  unique (id, farm_id, device_id);

create table public.station_power_state (
  station_id uuid primary key,
  farm_id uuid not null,
  mains_status text not null default 'unknown',
  device_id uuid,
  sensor_id uuid,
  source_reading_id uuid,
  reported_at timestamptz,
  received_at timestamptz,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint station_power_state_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint station_power_state_device_same_station
    foreign key (device_id, farm_id, station_id)
    references public.devices(id, farm_id, station_id) on delete restrict,
  constraint station_power_state_sensor_same_device
    foreign key (sensor_id, farm_id, device_id)
    references public.sensors(id, farm_id, device_id) on delete restrict,
  constraint station_power_state_reading_same_sensor
    foreign key (sensor_id, source_reading_id)
    references public.sensor_readings(sensor_id, source_reading_id) on delete restrict,
  constraint station_power_state_status_valid
    check (mains_status in ('available', 'unavailable', 'unknown')),
  constraint station_power_state_evidence_consistent
    check (
      (
        mains_status = 'unknown'
        and device_id is null
        and sensor_id is null
        and source_reading_id is null
        and reported_at is null
        and received_at is null
      )
      or (
        mains_status in ('available', 'unavailable')
        and device_id is not null
        and sensor_id is not null
        and source_reading_id is not null
        and reported_at is not null
        and received_at is not null
      )
    )
);

create index station_power_state_farm_received_idx
  on public.station_power_state (farm_id, received_at desc);

create function public.validate_station_power_state_evidence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_measurement_type text;
  v_field_id uuid;
  v_sensor_enabled boolean;
  v_sensor_retired_at timestamptz;
  v_device_enabled boolean;
  v_device_retired_at timestamptz;
  v_reading_value double precision;
  v_reading_quality text;
  v_reading_recorded_at timestamptz;
  v_reading_received_at timestamptz;
begin
  if new.mains_status = 'unknown' then
    return new;
  end if;

  select
    s.measurement_type,
    s.field_id,
    s.enabled,
    s.retired_at,
    d.enabled,
    d.retired_at,
    r.value,
    r.quality,
    r.recorded_at,
    r.received_at
  into
    v_measurement_type,
    v_field_id,
    v_sensor_enabled,
    v_sensor_retired_at,
    v_device_enabled,
    v_device_retired_at,
    v_reading_value,
    v_reading_quality,
    v_reading_recorded_at,
    v_reading_received_at
  from public.sensors s
  join public.devices d
    on d.id = s.device_id
   and d.farm_id = s.farm_id
  join public.sensor_readings r
    on r.sensor_id = s.id
   and r.source_reading_id = new.source_reading_id
  where s.id = new.sensor_id
    and s.farm_id = new.farm_id
    and s.device_id = new.device_id
    and d.station_id = new.station_id;

  if not found then
    raise exception 'station_power_sensor_reading_not_found'
      using errcode = '23503';
  end if;

  if v_measurement_type <> 'mains_power_present'
     or v_field_id is not null
     or not v_sensor_enabled
     or v_sensor_retired_at is not null
     or not v_device_enabled
     or v_device_retired_at is not null then
    raise exception 'station_power_source_must_be_an_active_station_mains_sensor'
      using errcode = '23514';
  end if;

  if v_reading_quality <> 'valid'
     or v_reading_value not in (0::double precision, 1::double precision) then
    raise exception 'station_power_reading_must_be_a_valid_boolean_measurement'
      using errcode = '23514';
  end if;

  if new.mains_status <>
     (case when v_reading_value = 1 then 'available' else 'unavailable' end)
     or new.reported_at is distinct from v_reading_recorded_at
     or new.received_at is distinct from v_reading_received_at then
    raise exception 'station_power_state_must_match_its_source_reading'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_station_power_state_evidence()
  from public, anon, authenticated, service_role;

create trigger station_power_state_validate_evidence
before insert or update on public.station_power_state
for each row execute function public.validate_station_power_state_evidence();

create trigger station_power_state_set_updated_at
before update on public.station_power_state
for each row execute function public.set_updated_at();

-- Every station has an explicit unknown state until a valid mains reading is
-- ingested. Future trusted ingress updates the projection; no client or service
-- role receives direct table-write privileges here.
insert into public.station_power_state (station_id, farm_id)
select ps.id, ps.farm_id
from public.pump_stations ps
on conflict (station_id) do nothing;

create function public.initialize_station_power_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.station_power_state (station_id, farm_id)
  values (new.id, new.farm_id)
  on conflict (station_id) do nothing;
  return new;
end;
$$;

revoke all on function public.initialize_station_power_state()
  from public, anon, authenticated, service_role;

create trigger pump_stations_initialize_power_state
after insert on public.pump_stations
for each row execute function public.initialize_station_power_state();

alter table public.station_power_state enable row level security;

create policy station_power_state_select_farm_members
on public.station_power_state
for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

revoke all on public.station_power_state
  from public, anon, authenticated, service_role;

grant select (
  station_id, farm_id, mains_status, device_id, sensor_id,
  source_reading_id, reported_at, received_at, updated_at
) on public.station_power_state to authenticated;

create table public.station_safety_settings_history (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  event_type text not null,
  previous_maximum_runtime_seconds integer,
  previous_cooldown_seconds integer,
  previous_power_stable_seconds integer,
  previous_telemetry_max_age_seconds integer,
  maximum_runtime_seconds integer not null,
  cooldown_seconds integer not null,
  power_stable_seconds integer not null,
  telemetry_max_age_seconds integer not null,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  reason text not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint station_safety_settings_history_id_farm_unique
    unique (id, farm_id),
  constraint station_safety_settings_history_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint station_safety_settings_history_event_valid
    check (event_type in ('created', 'updated')),
  constraint station_safety_settings_history_previous_snapshot
    check (
      (
        event_type = 'created'
        and previous_maximum_runtime_seconds is null
        and previous_cooldown_seconds is null
        and previous_power_stable_seconds is null
        and previous_telemetry_max_age_seconds is null
      )
      or (
        event_type = 'updated'
        and previous_maximum_runtime_seconds is not null
        and previous_cooldown_seconds is not null
        and previous_power_stable_seconds is not null
        and previous_telemetry_max_age_seconds is not null
      )
    ),
  constraint station_safety_settings_history_runtime_positive
    check (maximum_runtime_seconds > 0),
  constraint station_safety_settings_history_cooldown_nonnegative
    check (cooldown_seconds >= 0),
  constraint station_safety_settings_history_power_stable_positive
    check (power_stable_seconds > 0),
  constraint station_safety_settings_history_telemetry_age_positive
    check (telemetry_max_age_seconds > 0),
  constraint station_safety_settings_history_reason_nonempty
    check (
      pg_catalog.char_length(pg_catalog.btrim(reason)) between 1 and 500
    )
);

create index station_safety_settings_history_station_time_idx
  on public.station_safety_settings_history (farm_id, station_id, created_at desc);

create function public.reject_station_safety_settings_history_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'station_safety_settings_history_is_append_only'
    using errcode = '55000';
end;
$$;

revoke all on function public.reject_station_safety_settings_history_mutation()
  from public, anon, authenticated, service_role;

create trigger station_safety_settings_history_immutable
before update or delete on public.station_safety_settings_history
for each row execute function public.reject_station_safety_settings_history_mutation();

alter table public.station_safety_settings_history enable row level security;

create policy station_safety_settings_history_select_farm_members
on public.station_safety_settings_history
for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.audit.read'));

revoke all on public.station_safety_settings_history
  from public, anon, authenticated, service_role;

grant select (
  id, farm_id, station_id, event_type,
  previous_maximum_runtime_seconds, previous_cooldown_seconds,
  previous_power_stable_seconds, previous_telemetry_max_age_seconds,
  maximum_runtime_seconds, cooldown_seconds, power_stable_seconds,
  telemetry_max_age_seconds, actor_user_id, reason, created_at
) on public.station_safety_settings_history to authenticated;

create function public.configure_station_safety_settings(
  p_farm_id uuid,
  p_station_id uuid,
  p_maximum_runtime_seconds integer,
  p_cooldown_seconds integer,
  p_power_stable_seconds integer,
  p_telemetry_max_age_seconds integer,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_farm_archived_at timestamptz;
  v_station_archived_at timestamptz;
  v_current public.station_safety_settings%rowtype;
  v_history_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;

  if p_farm_id is null
     or p_station_id is null
     or p_maximum_runtime_seconds is null
     or p_maximum_runtime_seconds <= 0
     or p_cooldown_seconds is null
     or p_cooldown_seconds < 0
     or p_power_stable_seconds is null
     or p_power_stable_seconds <= 0
     or p_telemetry_max_age_seconds is null
     or p_telemetry_max_age_seconds <= 0
     or p_reason is null
     or pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 1 and 500 then
    raise exception 'invalid_station_safety_settings'
      using errcode = '22023';
  end if;

  select f.archived_at
    into v_farm_archived_at
  from public.farms f
  where f.id = p_farm_id
  for update;

  if not found then
    raise exception 'farm_not_found' using errcode = 'P0002';
  end if;

  if v_farm_archived_at is not null then
    raise exception 'farm_archived' using errcode = '55000';
  end if;

  if not public.has_farm_permission(p_farm_id, 'farm.safety.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select ps.archived_at
    into v_station_archived_at
  from public.pump_stations ps
  where ps.id = p_station_id
    and ps.farm_id = p_farm_id
  for update;

  if not found then
    raise exception 'station_not_found' using errcode = 'P0002';
  end if;

  if v_station_archived_at is not null then
    raise exception 'station_archived' using errcode = '55000';
  end if;

  select s.*
    into v_current
  from public.station_safety_settings s
  where s.station_id = p_station_id
    and s.farm_id = p_farm_id
  for update;

  if found then
    if v_current.maximum_runtime_seconds = p_maximum_runtime_seconds
       and v_current.cooldown_seconds = p_cooldown_seconds
       and v_current.power_stable_seconds = p_power_stable_seconds
       and v_current.telemetry_max_age_seconds = p_telemetry_max_age_seconds then
      return null;
    end if;

    update public.station_safety_settings
    set maximum_runtime_seconds = p_maximum_runtime_seconds,
        cooldown_seconds = p_cooldown_seconds,
        power_stable_seconds = p_power_stable_seconds,
        telemetry_max_age_seconds = p_telemetry_max_age_seconds,
        updated_by = v_actor
    where station_id = p_station_id
      and farm_id = p_farm_id;

    insert into public.station_safety_settings_history (
      farm_id, station_id, event_type,
      previous_maximum_runtime_seconds, previous_cooldown_seconds,
      previous_power_stable_seconds, previous_telemetry_max_age_seconds,
      maximum_runtime_seconds, cooldown_seconds, power_stable_seconds,
      telemetry_max_age_seconds, actor_user_id, reason
    ) values (
      p_farm_id, p_station_id, 'updated',
      v_current.maximum_runtime_seconds, v_current.cooldown_seconds,
      v_current.power_stable_seconds, v_current.telemetry_max_age_seconds,
      p_maximum_runtime_seconds, p_cooldown_seconds, p_power_stable_seconds,
      p_telemetry_max_age_seconds, v_actor, pg_catalog.btrim(p_reason)
    )
    returning id into v_history_id;
  else
    insert into public.station_safety_settings (
      farm_id, station_id, maximum_runtime_seconds, cooldown_seconds,
      power_stable_seconds, telemetry_max_age_seconds, created_by, updated_by
    ) values (
      p_farm_id, p_station_id, p_maximum_runtime_seconds, p_cooldown_seconds,
      p_power_stable_seconds, p_telemetry_max_age_seconds, v_actor, v_actor
    );

    insert into public.station_safety_settings_history (
      farm_id, station_id, event_type,
      maximum_runtime_seconds, cooldown_seconds, power_stable_seconds,
      telemetry_max_age_seconds, actor_user_id, reason
    ) values (
      p_farm_id, p_station_id, 'created',
      p_maximum_runtime_seconds, p_cooldown_seconds, p_power_stable_seconds,
      p_telemetry_max_age_seconds, v_actor, pg_catalog.btrim(p_reason)
    )
    returning id into v_history_id;
  end if;

  return v_history_id;
end;
$$;

revoke all on function public.configure_station_safety_settings(
  uuid, uuid, integer, integer, integer, integer, text
) from public, anon, authenticated, service_role;

grant execute on function public.configure_station_safety_settings(
  uuid, uuid, integer, integer, integer, integer, text
) to authenticated;

commit;
