-- Keep incoming mains availability distinct from controller health and pump relay state.
-- Add auditable, explicit station safety configuration with no invented defaults.
begin;

set local search_path = pg_catalog, public;

create table public.station_power_state (
  farm_id uuid not null,
  station_id uuid primary key,
  mains_status text not null default 'unknown',
  source_sensor_id uuid,
  reported_at timestamptz,
  received_at timestamptz,
  mains_stable_since timestamptz,
  measured_value numeric,
  measured_unit text,
  updated_at timestamptz not null default pg_catalog.now(),
  constraint station_power_state_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint station_power_state_sensor_same_farm
    foreign key (source_sensor_id, farm_id)
    references public.sensors(id, farm_id) on delete restrict,
  constraint station_power_state_status_valid
    check (mains_status in ('available', 'unavailable', 'unknown')),
  constraint station_power_state_source_pair
    check (
      (source_sensor_id is null and reported_at is null and received_at is null)
      or (source_sensor_id is not null and reported_at is not null and received_at is not null)
    ),
  constraint station_power_state_stability_consistency
    check (
      (mains_status = 'available' and source_sensor_id is not null
        and reported_at is not null and received_at is not null
        and mains_stable_since is not null and mains_stable_since <= received_at)
      or (mains_status = 'unavailable' and source_sensor_id is not null
        and reported_at is not null and received_at is not null
        and mains_stable_since is null)
      or (mains_status = 'unknown' and mains_stable_since is null)
    ),
  constraint station_power_state_measurement_pair
    check (
      (measured_value is null and measured_unit is null)
      or (measured_value is not null and measured_unit is not null
        and pg_catalog.length(pg_catalog.btrim(measured_unit)) between 1 and 20)
    )
);

comment on table public.station_power_state is
  'Incoming mains availability from a dedicated sensor. It is not controller connectivity or pump-relay state.';
comment on column public.station_power_state.mains_status is
  'Categorical sensor-derived state: available, unavailable or unknown. Unknown is fail-closed.';
comment on column public.station_power_state.mains_stable_since is
  'Server-maintained beginning of the current continuously available period; reset after unavailable, unknown, stale telemetry or a source-sensor change.';
comment on column public.station_power_state.received_at is
  'Server receipt time. Device-reported time is stored separately in reported_at.';

create index station_power_state_farm_idx
  on public.station_power_state (farm_id, station_id);
create index station_power_state_source_sensor_idx
  on public.station_power_state (source_sensor_id)
  where source_sensor_id is not null;

create function public.validate_station_power_source_sensor()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sensor_enabled boolean;
  v_sensor_retired_at timestamptz;
  v_sensor_measurement_type text;
  v_device_station_id uuid;
  v_device_enabled boolean;
  v_device_retired_at timestamptz;
begin
  if new.source_sensor_id is null then
    return new;
  end if;

  select s.enabled, s.retired_at, s.measurement_type, d.station_id, d.enabled, d.retired_at
    into v_sensor_enabled, v_sensor_retired_at, v_sensor_measurement_type,
         v_device_station_id, v_device_enabled, v_device_retired_at
  from public.sensors s
  join public.devices d
    on d.id = s.device_id
   and d.farm_id = s.farm_id
  where s.id = new.source_sensor_id
    and s.farm_id = new.farm_id;

  if not found
     or not v_sensor_enabled
     or v_sensor_retired_at is not null
     or v_sensor_measurement_type not in ('mains_voltage', 'mains_power_present')
     or v_device_station_id is distinct from new.station_id
     or not v_device_enabled
     or v_device_retired_at is not null then
    raise exception using
      errcode = '23514',
      message = 'station_power_state_requires_active_mains_monitor_sensor';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_station_power_source_sensor()
  from public, anon, authenticated, service_role;

create trigger station_power_state_validate_source_sensor
before insert or update on public.station_power_state
for each row execute function public.validate_station_power_source_sensor();

create function public.set_station_power_state_received_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.source_sensor_id is null then
    new.received_at := null;
  else
    new.received_at := pg_catalog.now();
  end if;
  return new;
end;
$$;

revoke all on function public.set_station_power_state_received_at()
  from public, anon, authenticated, service_role;

create trigger station_power_state_server_received_at
before insert or update on public.station_power_state
for each row execute function public.set_station_power_state_received_at();

create trigger station_power_state_set_updated_at
before update on public.station_power_state
for each row execute function public.set_updated_at();

-- Existing stations begin unknown; future stations receive the same row automatically.
insert into public.station_power_state (farm_id, station_id, mains_status)
select ps.farm_id, ps.id, 'unknown'
from public.pump_stations ps
on conflict (station_id) do nothing;

create function public.ensure_station_power_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.station_power_state (farm_id, station_id, mains_status)
  values (new.farm_id, new.id, 'unknown')
  on conflict (station_id) do nothing;
  return new;
end;
$$;

revoke all on function public.ensure_station_power_state()
  from public, anon, authenticated, service_role;

create trigger pump_stations_create_power_state
after insert on public.pump_stations
for each row execute function public.ensure_station_power_state();

create table public.station_safety_settings_history (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  previous_settings jsonb,
  new_settings jsonb not null,
  changed_by uuid not null references auth.users(id) on delete restrict,
  reason text not null,
  idempotency_key uuid not null,
  changed_at timestamptz not null default pg_catalog.now(),
  constraint station_safety_settings_history_id_farm_unique unique (id, farm_id),
  constraint station_safety_settings_history_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint station_safety_settings_history_reason_nonempty
    check (pg_catalog.length(pg_catalog.btrim(reason)) between 1 and 500),
  constraint station_safety_settings_history_previous_object
    check (previous_settings is null or
      (pg_catalog.jsonb_typeof(previous_settings) = 'object'
       and pg_catalog.pg_column_size(previous_settings) <= 2048)),
  constraint station_safety_settings_history_new_object
    check (pg_catalog.jsonb_typeof(new_settings) = 'object'
      and pg_catalog.pg_column_size(new_settings) <= 2048),
  constraint station_safety_settings_history_idempotency_unique
    unique (station_id, idempotency_key)
);

comment on table public.station_safety_settings_history is
  'Append-only record of every accepted station safety-profile submission, including idempotent no-change confirmations.';

create index station_safety_settings_history_station_time_idx
  on public.station_safety_settings_history (farm_id, station_id, changed_at desc);

create function public.guard_immutable_station_safety_settings_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = '23514',
    message = 'station_safety_settings_history_is_immutable';
end;
$$;

revoke all on function public.guard_immutable_station_safety_settings_history()
  from public, anon, authenticated, service_role;

create trigger station_safety_settings_history_immutable
before update or delete on public.station_safety_settings_history
for each row execute function public.guard_immutable_station_safety_settings_history();

create function public.set_station_safety_settings(
  p_station_id uuid,
  p_maximum_runtime_seconds integer,
  p_cooldown_seconds integer,
  p_power_stable_seconds integer,
  p_telemetry_max_age_seconds integer,
  p_reason text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_id uuid := auth.uid();
  v_farm_id uuid;
  v_archived_at timestamptz;
  v_existing_history public.station_safety_settings_history%rowtype;
  v_previous_settings jsonb;
  v_new_settings jsonb;
  v_history_id uuid;
  v_result_status text := 'updated';
  v_existing public.station_safety_settings%rowtype;
begin
  if v_actor_id is null then
    raise exception using errcode = '42501', message = 'authentication_required';
  end if;

  if p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'idempotency_key_required';
  end if;

  if p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'safety_settings_reason_required';
  end if;

  if p_maximum_runtime_seconds is null or p_maximum_runtime_seconds <= 0
     or p_cooldown_seconds is null or p_cooldown_seconds < 0
     or p_power_stable_seconds is null or p_power_stable_seconds <= 0
     or p_telemetry_max_age_seconds is null or p_telemetry_max_age_seconds <= 0 then
    raise exception using errcode = '22023', message = 'safety_settings_values_invalid';
  end if;

  select ps.farm_id into v_farm_id
  from public.pump_stations ps
  where ps.id = p_station_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'station_not_found';
  end if;

  perform 1
  from public.farms f
  where f.id = v_farm_id
    and f.archived_at is null
  for share;

  if not found then
    raise exception using errcode = 'P0001', message = 'farm_archived_or_unavailable';
  end if;

  perform 1
  from public.farm_members fm
  join public.farm_member_roles fmr
    on fmr.farm_member_id = fm.id
  where fm.farm_id = v_farm_id
    and fm.user_id = v_actor_id
    and fm.ended_at is null
    and fmr.revoked_at is null
    and fmr.role in ('owner', 'manager')
  for share of fm, fmr;

  if not found or not public.has_farm_permission(v_farm_id, 'farm.safety.manage') then
    raise exception using errcode = '42501', message = 'farm_safety_manage_permission_required';
  end if;

  select ps.archived_at into v_archived_at
  from public.pump_stations ps
  where ps.id = p_station_id
    and ps.farm_id = v_farm_id
  for update;

  if not found or v_archived_at is not null then
    raise exception using errcode = 'P0001', message = 'station_archived_or_unavailable';
  end if;

  select h.* into v_existing_history
  from public.station_safety_settings_history h
  where h.station_id = p_station_id
    and h.idempotency_key = p_idempotency_key;

  if found then
    if v_existing_history.changed_by is distinct from v_actor_id then
      raise exception using errcode = '23505', message = 'safety_settings_idempotency_key_conflict';
    end if;
    return pg_catalog.jsonb_build_object(
      'status', 'already_applied',
      'history_id', v_existing_history.id,
      'settings', v_existing_history.new_settings
    );
  end if;

  select s.* into v_existing
  from public.station_safety_settings s
  where s.station_id = p_station_id
    and s.farm_id = v_farm_id
  for update;

  if found then
    v_previous_settings := pg_catalog.jsonb_build_object(
      'maximum_runtime_seconds', v_existing.maximum_runtime_seconds,
      'cooldown_seconds', v_existing.cooldown_seconds,
      'power_stable_seconds', v_existing.power_stable_seconds,
      'telemetry_max_age_seconds', v_existing.telemetry_max_age_seconds
    );
    if v_existing.maximum_runtime_seconds = p_maximum_runtime_seconds
       and v_existing.cooldown_seconds = p_cooldown_seconds
       and v_existing.power_stable_seconds = p_power_stable_seconds
       and v_existing.telemetry_max_age_seconds = p_telemetry_max_age_seconds then
      v_result_status := 'no_change';
    end if;
    update public.station_safety_settings
    set maximum_runtime_seconds = p_maximum_runtime_seconds,
        cooldown_seconds = p_cooldown_seconds,
        power_stable_seconds = p_power_stable_seconds,
        telemetry_max_age_seconds = p_telemetry_max_age_seconds,
        updated_by = v_actor_id
    where station_id = p_station_id
      and farm_id = v_farm_id;
  else
    insert into public.station_safety_settings (
      farm_id, station_id, maximum_runtime_seconds, cooldown_seconds,
      power_stable_seconds, telemetry_max_age_seconds, created_by, updated_by
    ) values (
      v_farm_id, p_station_id, p_maximum_runtime_seconds, p_cooldown_seconds,
      p_power_stable_seconds, p_telemetry_max_age_seconds, v_actor_id, v_actor_id
    );
  end if;

  v_new_settings := pg_catalog.jsonb_build_object(
    'maximum_runtime_seconds', p_maximum_runtime_seconds,
    'cooldown_seconds', p_cooldown_seconds,
    'power_stable_seconds', p_power_stable_seconds,
    'telemetry_max_age_seconds', p_telemetry_max_age_seconds
  );

  insert into public.station_safety_settings_history (
    farm_id, station_id, previous_settings, new_settings,
    changed_by, reason, idempotency_key
  ) values (
    v_farm_id, p_station_id, v_previous_settings, v_new_settings,
    v_actor_id, pg_catalog.btrim(p_reason), p_idempotency_key
  ) returning id into v_history_id;

  return pg_catalog.jsonb_build_object(
    'status', v_result_status,
    'history_id', v_history_id,
    'settings', v_new_settings
  );
end;
$$;

revoke all on function public.set_station_safety_settings(uuid, integer, integer, integer, integer, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.set_station_safety_settings(uuid, integer, integer, integer, integer, text, uuid)
  to authenticated;

alter table public.station_power_state enable row level security;
alter table public.station_safety_settings_history enable row level security;

create policy station_power_state_select_farm_members
on public.station_power_state for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

create policy station_safety_settings_history_select_farm_members
on public.station_safety_settings_history for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.audit.read'));

revoke all on public.station_power_state, public.station_safety_settings_history
  from public, anon, authenticated, service_role;

grant select (farm_id, station_id, mains_status, source_sensor_id, reported_at,
  received_at, mains_stable_since, measured_value, measured_unit, updated_at)
  on public.station_power_state to authenticated;

grant select (id, farm_id, station_id, previous_settings, new_settings,
  changed_by, reason, idempotency_key, changed_at)
  on public.station_safety_settings_history to authenticated;

grant select (farm_id, station_id, maximum_runtime_seconds, cooldown_seconds,
  power_stable_seconds, telemetry_max_age_seconds, created_by, updated_by,
  created_at, updated_at)
  on public.station_safety_settings to authenticated;

commit;
