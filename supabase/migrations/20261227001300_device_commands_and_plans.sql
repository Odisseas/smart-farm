-- Ordered idempotent device commands, immutable station-local plans and station safety settings.
-- No device credential, transport or direct device SQL access is introduced.
begin;

set local search_path = pg_catalog, public;

-- Commands target a specific registered primary controller and pump relay.
alter table public.actuators
  add constraint actuators_id_farm_device_station_unique
  unique (id, farm_id, device_id, station_id);

create table public.station_safety_settings (
  farm_id uuid not null,
  station_id uuid not null,
  maximum_runtime_seconds integer not null,
  cooldown_seconds integer not null,
  power_stable_seconds integer not null,
  telemetry_max_age_seconds integer not null,
  created_by uuid not null references auth.users(id) on delete restrict,
  updated_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint station_safety_settings_station_pk primary key (station_id),
  constraint station_safety_settings_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint station_safety_settings_runtime_positive
    check (maximum_runtime_seconds > 0),
  constraint station_safety_settings_cooldown_nonnegative
    check (cooldown_seconds >= 0),
  constraint station_safety_settings_power_stable_positive
    check (power_stable_seconds > 0),
  constraint station_safety_settings_telemetry_age_positive
    check (telemetry_max_age_seconds > 0)
);

create trigger station_safety_settings_set_updated_at
before update on public.station_safety_settings
for each row execute function public.set_updated_at();

create table public.device_commands (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  device_id uuid not null,
  actuator_id uuid not null,
  operation_id uuid not null,
  command_type text not null,
  sequence_no bigint not null,
  idempotency_key uuid not null,
  status text not null default 'queued',
  source text not null,
  requested_by_user_id uuid references auth.users(id) on delete restrict,
  payload jsonb not null default '{}'::jsonb,
  result jsonb,
  requested_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz not null,
  delivered_at timestamptz,
  acknowledged_at timestamptz,
  completed_at timestamptz,
  failure_reason text,
  superseded_by_command_id uuid,
  superseded_at timestamptz,
  constraint device_commands_id_farm_station_unique
    unique (id, farm_id, station_id),
  constraint device_commands_station_device_same_farm
    foreign key (device_id, farm_id, station_id)
    references public.devices(id, farm_id, station_id) on delete restrict,
  constraint device_commands_actuator_same_device
    foreign key (actuator_id, farm_id, device_id, station_id)
    references public.actuators(id, farm_id, device_id, station_id) on delete restrict,
  constraint device_commands_operation_same_station
    foreign key (operation_id, farm_id, station_id)
    references public.station_operations(id, farm_id, station_id) on delete restrict,
  constraint device_commands_superseded_same_station
    foreign key (superseded_by_command_id, farm_id, station_id)
    references public.device_commands(id, farm_id, station_id) on delete restrict,
  constraint device_commands_type_valid
    check (command_type in ('pump_start', 'pump_stop')),
  constraint device_commands_status_valid
    check (status in (
      'queued', 'delivered', 'acknowledged',
      'succeeded', 'failed', 'expired', 'superseded'
    )),
  constraint device_commands_source_valid
    check (source in ('user', 'scheduler', 'system')),
  constraint device_commands_actor_valid
    check (
      (source = 'user' and requested_by_user_id is not null)
      or (source in ('scheduler', 'system') and requested_by_user_id is null)
    ),
  constraint device_commands_sequence_positive
    check (sequence_no > 0),
  constraint device_commands_idempotency_unique
    unique (farm_id, station_id, idempotency_key),
  constraint device_commands_sequence_unique
    unique (farm_id, station_id, sequence_no),
  constraint device_commands_expiry_after_request
    check (expires_at > requested_at),
  constraint device_commands_payload_object
    check (
      pg_catalog.jsonb_typeof(payload) = 'object'
      and pg_catalog.pg_column_size(payload) <= 4096
    ),
  constraint device_commands_result_object
    check (
      result is null
      or (
        pg_catalog.jsonb_typeof(result) = 'object'
        and pg_catalog.pg_column_size(result) <= 4096
      )
    ),
  constraint device_commands_timestamp_order
    check (
      (delivered_at is null or delivered_at >= requested_at)
      and (acknowledged_at is null or (
        delivered_at is not null and acknowledged_at >= delivered_at
      ))
      and (completed_at is null or completed_at >= requested_at)
    ),
  constraint device_commands_delivery_status_evidence
    check (status not in ('delivered', 'acknowledged', 'succeeded', 'failed')
      or delivered_at is not null),
  constraint device_commands_ack_status_evidence
    check (status not in ('acknowledged', 'succeeded', 'failed')
      or acknowledged_at is not null),
  constraint device_commands_terminal_status_evidence
    check (status not in ('succeeded', 'failed', 'expired')
      or completed_at is not null),
  constraint device_commands_supersession_consistency
    check (
      (status = 'superseded' and superseded_by_command_id is not null
        and superseded_at is not null)
      or (status <> 'superseded' and superseded_by_command_id is null
        and superseded_at is null)
    ),
  constraint device_commands_failure_reason_length
    check (failure_reason is null or pg_catalog.length(failure_reason) <= 500)
);

create function public.validate_device_command_sequence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max_sequence bigint;
begin
  perform 1
  from public.pump_stations s
  where s.id = new.station_id
    and s.farm_id = new.farm_id
  for update;

  if not found then
    raise exception using
      errcode = '23503',
      message = 'device_command_station_not_found';
  end if;

  select coalesce(pg_catalog.max(c.sequence_no), 0)
    into v_max_sequence
  from public.device_commands c
  where c.farm_id = new.farm_id
    and c.station_id = new.station_id;

  if new.sequence_no <= v_max_sequence then
    raise exception using
      errcode = '23514',
      message = 'device_command_sequence_must_increase';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_device_command_sequence()
  from public, anon, authenticated, service_role;

create trigger device_commands_validate_sequence
before insert on public.device_commands
for each row execute function public.validate_device_command_sequence();

create index device_commands_device_queue_idx
  on public.device_commands (farm_id, device_id, sequence_no)
  where status in ('queued', 'delivered', 'acknowledged');

create index device_commands_operation_idx
  on public.device_commands (farm_id, operation_id, requested_at desc);

create function public.validate_device_command_target()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device_role text;
  v_device_enabled boolean;
  v_device_retired_at timestamptz;
  v_actuator_type text;
  v_actuator_enabled boolean;
  v_actuator_retired_at timestamptz;
  v_operation_controller_id uuid;
  v_operation_status text;
  v_station_archived_at timestamptz;
begin
  select d.device_role, d.enabled, d.retired_at
    into v_device_role, v_device_enabled, v_device_retired_at
  from public.devices d
  where d.id = new.device_id
    and d.farm_id = new.farm_id
    and d.station_id = new.station_id;

  select s.archived_at
    into v_station_archived_at
  from public.pump_stations s
  where s.id = new.station_id
    and s.farm_id = new.farm_id;

  select a.actuator_type, a.enabled, a.retired_at
    into v_actuator_type, v_actuator_enabled, v_actuator_retired_at
  from public.actuators a
  where a.id = new.actuator_id
    and a.farm_id = new.farm_id
    and a.device_id = new.device_id
    and a.station_id = new.station_id;

  select o.controller_device_id, o.status
    into v_operation_controller_id, v_operation_status
  from public.station_operations o
  where o.id = new.operation_id
    and o.farm_id = new.farm_id
    and o.station_id = new.station_id;

  if not found
     or v_station_archived_at is not null
     or v_device_role <> 'station_controller'
     or not v_device_enabled
     or v_device_retired_at is not null
     or v_actuator_type <> 'pump_relay'
     or not v_actuator_enabled
     or v_actuator_retired_at is not null
     or v_operation_controller_id is distinct from new.device_id
     or (new.command_type = 'pump_start' and v_operation_status <> 'starting')
     or (new.command_type = 'pump_stop' and v_operation_status not in ('stop_pending', 'state_uncertain')) then
    raise exception using
      errcode = '23514',
      message = 'device_command_target_not_active_primary_pump_controller';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_device_command_target()
  from public, anon, authenticated, service_role;

create trigger device_commands_validate_target
before insert on public.device_commands
for each row execute function public.validate_device_command_target();

create function public.guard_device_command_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_superseding_type text;
  v_superseding_sequence bigint;
  v_superseding_operation_id uuid;
  v_superseding_status text;
begin
  if new.id is distinct from old.id
     or new.farm_id is distinct from old.farm_id
     or new.station_id is distinct from old.station_id
     or new.device_id is distinct from old.device_id
     or new.actuator_id is distinct from old.actuator_id
     or new.operation_id is distinct from old.operation_id
     or new.command_type is distinct from old.command_type
     or new.sequence_no is distinct from old.sequence_no
     or new.idempotency_key is distinct from old.idempotency_key
     or new.source is distinct from old.source
     or new.requested_by_user_id is distinct from old.requested_by_user_id
     or new.payload is distinct from old.payload
     or new.requested_at is distinct from old.requested_at
     or new.expires_at is distinct from old.expires_at then
    raise exception using
      errcode = '23514',
      message = 'device_command_request_is_immutable';
  end if;

  if old.status in ('succeeded', 'failed', 'expired', 'superseded')
     or new.status = old.status then
    raise exception using
      errcode = '23514',
      message = 'device_command_status_transition_invalid';
  end if;

  if not (
    (old.status = 'queued' and new.status in ('delivered', 'expired', 'superseded'))
    or (old.status = 'delivered' and new.status in ('acknowledged', 'expired', 'superseded'))
    or (old.status = 'acknowledged' and new.status in ('succeeded', 'failed'))
  ) then
    raise exception using
      errcode = '23514',
      message = 'device_command_status_transition_invalid';
  end if;

  if new.status = 'superseded' then
    select c.command_type, c.sequence_no, c.operation_id, c.status
      into v_superseding_type, v_superseding_sequence, v_superseding_operation_id, v_superseding_status
    from public.device_commands c
    where c.id = new.superseded_by_command_id
      and c.farm_id = old.farm_id
      and c.station_id = old.station_id;

    if not found
       or v_superseding_sequence <= old.sequence_no
       or v_superseding_type <> 'pump_stop'
       or v_superseding_status not in ('queued', 'delivered', 'acknowledged', 'succeeded')
       or v_superseding_operation_id is distinct from old.operation_id then
      raise exception using
        errcode = '23514',
        message = 'device_command_supersession_invalid';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_device_command_update()
  from public, anon, authenticated, service_role;

create trigger device_commands_guard_update
before update on public.device_commands
for each row execute function public.guard_device_command_update();

create table public.device_command_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  command_id uuid not null,
  event_type text not null,
  previous_status text,
  new_status text not null,
  actor_type text not null,
  actor_user_id uuid references auth.users(id) on delete restrict,
  actor_device_id uuid,
  reason text,
  metadata jsonb,
  occurred_at timestamptz not null,
  received_at timestamptz not null default pg_catalog.now(),
  constraint device_command_events_command_same_station
    foreign key (command_id, farm_id, station_id)
    references public.device_commands(id, farm_id, station_id) on delete restrict,
  constraint device_command_events_device_same_station
    foreign key (actor_device_id, farm_id, station_id)
    references public.devices(id, farm_id, station_id) on delete restrict,
  constraint device_command_events_type_nonempty
    check (pg_catalog.length(pg_catalog.btrim(event_type)) > 0),
  constraint device_command_events_status_valid
    check (
      new_status in (
        'queued', 'delivered', 'acknowledged',
        'succeeded', 'failed', 'expired', 'superseded'
      )
      and (
        previous_status is null
        or previous_status in (
          'queued', 'delivered', 'acknowledged',
          'succeeded', 'failed', 'expired', 'superseded'
        )
      )
    ),
  constraint device_command_events_actor_valid
    check (
      (actor_type = 'user' and actor_user_id is not null and actor_device_id is null)
      or (actor_type = 'device' and actor_user_id is null and actor_device_id is not null)
      or (actor_type in ('system', 'scheduler')
          and actor_user_id is null and actor_device_id is null)
    ),
  constraint device_command_events_actor_type_valid
    check (actor_type in ('user', 'device', 'system', 'scheduler')),
  constraint device_command_events_reason_length
    check (reason is null or pg_catalog.length(reason) <= 500),
  constraint device_command_events_metadata_object
    check (
      metadata is null
      or (
        pg_catalog.jsonb_typeof(metadata) = 'object'
        and pg_catalog.pg_column_size(metadata) <= 4096
      )
    )
);

create index device_command_events_command_time_idx
  on public.device_command_events (farm_id, command_id, occurred_at desc);

create function public.guard_immutable_device_command_event()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = '23514',
    message = 'device_command_event_is_immutable';
end;
$$;

revoke all on function public.guard_immutable_device_command_event()
  from public, anon, authenticated, service_role;

create trigger device_command_events_immutable
before update or delete on public.device_command_events
for each row execute function public.guard_immutable_device_command_event();

-- Immutable station plan versions. A new plan supersedes an older version;
-- old plan content remains available for reconciliation/audit.
create table public.device_plans (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  controller_device_id uuid not null,
  version bigint not null,
  status text not null default 'building',
  valid_from timestamptz not null,
  expires_at timestamptz not null,
  supersedes_plan_id uuid,
  created_by_source text not null,
  created_by_user_id uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.now(),
  constraint device_plans_id_farm_station_unique
    unique (id, farm_id, station_id),
  constraint device_plans_station_version_unique
    unique (farm_id, station_id, version),
  constraint device_plans_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint device_plans_controller_same_station
    foreign key (controller_device_id, farm_id, station_id)
    references public.devices(id, farm_id, station_id) on delete restrict,
  constraint device_plans_superseded_same_station
    foreign key (supersedes_plan_id, farm_id, station_id)
    references public.device_plans(id, farm_id, station_id) on delete restrict,
  constraint device_plans_version_positive
    check (version > 0),
  constraint device_plans_status_valid
    check (status in ('building', 'published')),
  constraint device_plans_validity
    check (expires_at > valid_from),
  constraint device_plans_creator_valid
    check (
      (created_by_source = 'user' and created_by_user_id is not null)
      or (created_by_source in ('system', 'scheduler')
          and created_by_user_id is null)
    ),
  constraint device_plans_creator_source_valid
    check (created_by_source in ('user', 'system', 'scheduler'))
);

create function public.validate_device_plan_version()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_latest_version bigint;
  v_latest_plan_id uuid;
begin
  perform 1
  from public.pump_stations s
  where s.id = new.station_id
    and s.farm_id = new.farm_id
  for update;

  if not found then
    raise exception using
      errcode = '23503',
      message = 'device_plan_station_not_found';
  end if;

  select p.version, p.id
    into v_latest_version, v_latest_plan_id
  from public.device_plans p
  where p.farm_id = new.farm_id
    and p.station_id = new.station_id
    and p.status = 'published'
  order by p.version desc
  limit 1;

  if v_latest_version is null then
    if new.version <> 1 or new.supersedes_plan_id is not null then
      raise exception using
        errcode = '23514',
        message = 'device_plan_first_version_invalid';
    end if;
  elsif new.version <> v_latest_version + 1
     or new.supersedes_plan_id is distinct from v_latest_plan_id then
    raise exception using
      errcode = '23514',
      message = 'device_plan_version_or_supersession_invalid';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_device_plan_version()
  from public, anon, authenticated, service_role;

create trigger device_plans_validate_version
before insert on public.device_plans
for each row execute function public.validate_device_plan_version();

create unique index device_plans_one_building_per_station_uidx
  on public.device_plans (farm_id, station_id)
  where status = 'building';

create unique index device_plans_one_successor_uidx
  on public.device_plans (supersedes_plan_id)
  where supersedes_plan_id is not null;

create index device_plans_station_version_idx
  on public.device_plans (farm_id, station_id, version desc);

create table public.device_plan_items (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  device_plan_id uuid not null,
  schedule_id uuid not null,
  schedule_version_id uuid not null,
  field_id uuid not null,
  scheduled_at timestamptz not null,
  planned_duration_seconds integer not null,
  stop_deadline_at timestamptz not null,
  maximum_runtime_seconds integer not null,
  cooldown_seconds integer not null,
  power_stable_seconds integer not null,
  telemetry_max_age_seconds integer not null,
  auto_restart_after_power_loss boolean not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint device_plan_items_plan_same_station
    foreign key (device_plan_id, farm_id, station_id)
    references public.device_plans(id, farm_id, station_id) on delete restrict,
  constraint device_plan_items_schedule_version_same_context
    foreign key (
      schedule_version_id, farm_id, schedule_id, station_id, field_id
    )
    references public.irrigation_schedule_versions(
      id, farm_id, schedule_id, station_id, field_id
    ) on delete restrict,
  constraint device_plan_items_schedule_same_farm
    foreign key (schedule_id, farm_id)
    references public.irrigation_schedules(id, farm_id) on delete restrict,
  constraint device_plan_items_field_same_farm
    foreign key (field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  constraint device_plan_items_duration_positive
    check (planned_duration_seconds > 0),
  constraint device_plan_items_runtime_valid
    check (
      maximum_runtime_seconds > 0
      and planned_duration_seconds <= maximum_runtime_seconds
    ),
  constraint device_plan_items_cooldown_nonnegative
    check (cooldown_seconds >= 0),
  constraint device_plan_items_power_stable_positive
    check (power_stable_seconds > 0),
  constraint device_plan_items_telemetry_age_positive
    check (telemetry_max_age_seconds > 0),
  constraint device_plan_items_stop_after_start
    check (stop_deadline_at > scheduled_at),
  constraint device_plan_items_stop_deadline_duration
    check (
      extract(epoch from (stop_deadline_at - scheduled_at))
      = planned_duration_seconds
    ),
  constraint device_plan_items_schedule_version_unique
    unique (device_plan_id, schedule_version_id)
);

create index device_plan_items_schedule_idx
  on public.device_plan_items (farm_id, schedule_id, scheduled_at);

create function public.validate_device_plan_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan_valid_from timestamptz;
  v_plan_expires_at timestamptz;
  v_plan_station_id uuid;
  v_plan_status text;
  v_schedule_status text;
  v_schedule_version integer;
  v_schedule_station_id uuid;
  v_schedule_field_id uuid;
  v_schedule_start timestamptz;
  v_schedule_duration integer;
  v_schedule_auto_restart boolean;
  v_version_station_id uuid;
  v_version_field_id uuid;
  v_version_start timestamptz;
  v_version_duration integer;
  v_version_auto_restart boolean;
  v_maximum_runtime integer;
  v_cooldown integer;
  v_power_stable integer;
  v_telemetry_age integer;
begin
  select p.valid_from, p.expires_at, p.station_id, p.status
    into v_plan_valid_from, v_plan_expires_at, v_plan_station_id, v_plan_status
  from public.device_plans p
  where p.id = new.device_plan_id
    and p.farm_id = new.farm_id
    and p.station_id = new.station_id;

  perform 1
  from public.pump_stations ps
  where ps.id = new.station_id
    and ps.farm_id = new.farm_id
  for update;

  select s.status, s.version, s.station_id, s.field_id, s.scheduled_at,
         s.planned_duration_seconds, s.auto_restart_after_power_loss
    into v_schedule_status, v_schedule_version, v_schedule_station_id,
         v_schedule_field_id, v_schedule_start, v_schedule_duration,
         v_schedule_auto_restart
  from public.irrigation_schedules s
  where s.id = new.schedule_id
    and s.farm_id = new.farm_id
  for update;

  select v.station_id, v.field_id, v.scheduled_at,
         v.planned_duration_seconds, v.auto_restart_after_power_loss
    into v_version_station_id, v_version_field_id, v_version_start,
         v_version_duration, v_version_auto_restart
  from public.irrigation_schedule_versions v
  where v.id = new.schedule_version_id
    and v.farm_id = new.farm_id
    and v.schedule_id = new.schedule_id;

  select s.maximum_runtime_seconds, s.cooldown_seconds,
         s.power_stable_seconds, s.telemetry_max_age_seconds
    into v_maximum_runtime, v_cooldown, v_power_stable, v_telemetry_age
  from public.station_safety_settings s
  where s.farm_id = new.farm_id
    and s.station_id = new.station_id;

  if not found
     or v_plan_station_id is distinct from new.station_id
     or v_plan_status <> 'building'
     or v_schedule_status <> 'pending'
     or v_schedule_version is null
     or v_schedule_station_id is distinct from new.station_id
     or v_schedule_field_id is distinct from new.field_id
     or v_schedule_start is distinct from new.scheduled_at
     or v_schedule_duration is distinct from new.planned_duration_seconds
     or v_schedule_auto_restart is distinct from new.auto_restart_after_power_loss
     or v_version_station_id is distinct from new.station_id
     or v_version_field_id is distinct from new.field_id
     or v_version_start is distinct from new.scheduled_at
     or v_version_duration is distinct from new.planned_duration_seconds
     or v_version_auto_restart is distinct from new.auto_restart_after_power_loss
     or new.planned_duration_seconds > v_maximum_runtime
     or new.maximum_runtime_seconds is distinct from v_maximum_runtime
     or new.cooldown_seconds is distinct from v_cooldown
     or new.power_stable_seconds is distinct from v_power_stable
     or new.telemetry_max_age_seconds is distinct from v_telemetry_age
     or new.stop_deadline_at is distinct from pg_catalog.to_timestamp(
       pg_catalog.date_part('epoch', new.scheduled_at) + new.planned_duration_seconds
     )
     or v_plan_valid_from > new.scheduled_at
     or v_plan_expires_at < new.stop_deadline_at then
    raise exception using
      errcode = '23514',
      message = 'device_plan_item_snapshot_invalid';
  end if;

  if v_schedule_version <> (
    select v.version
    from public.irrigation_schedule_versions v
    where v.id = new.schedule_version_id
      and v.farm_id = new.farm_id
      and v.schedule_id = new.schedule_id
  ) then
    raise exception using
      errcode = '23514',
      message = 'device_plan_item_stale_schedule_version';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_device_plan_item()
  from public, anon, authenticated, service_role;

create trigger device_plan_items_validate_snapshot
before insert on public.device_plan_items
for each row execute function public.validate_device_plan_item();

create function public.validate_device_plan_controller()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_enabled boolean;
  v_retired_at timestamptz;
  v_station_archived_at timestamptz;
begin
  select s.archived_at into v_station_archived_at
  from public.pump_stations s
  where s.id = new.station_id and s.farm_id = new.farm_id;

  select d.device_role, d.enabled, d.retired_at
    into v_role, v_enabled, v_retired_at
  from public.devices d
  where d.id = new.controller_device_id
    and d.farm_id = new.farm_id
    and d.station_id = new.station_id;

  if not found
     or v_station_archived_at is not null
     or v_role <> 'station_controller'
     or not v_enabled
     or v_retired_at is not null then
    raise exception using
      errcode = '23514',
      message = 'device_plan_requires_active_primary_controller';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_device_plan_controller()
  from public, anon, authenticated, service_role;

create trigger device_plans_validate_controller
before insert on public.device_plans
for each row execute function public.validate_device_plan_controller();

create function public.guard_device_plan_publish_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception using
      errcode = '23514',
      message = 'device_plan_is_immutable_after_publication';
  end if;

  if old.status <> 'building'
     or new.status <> 'published'
     or new.id is distinct from old.id
     or new.farm_id is distinct from old.farm_id
     or new.station_id is distinct from old.station_id
     or new.controller_device_id is distinct from old.controller_device_id
     or new.version is distinct from old.version
     or new.valid_from is distinct from old.valid_from
     or new.expires_at is distinct from old.expires_at
     or new.supersedes_plan_id is distinct from old.supersedes_plan_id
     or new.created_by_source is distinct from old.created_by_source
     or new.created_by_user_id is distinct from old.created_by_user_id
     or new.created_at is distinct from old.created_at then
    raise exception using
      errcode = '23514',
      message = 'device_plan_is_immutable_after_publication';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_device_plan_publish_only()
  from public, anon, authenticated, service_role;

create trigger device_plans_publish_only
before update or delete on public.device_plans
for each row execute function public.guard_device_plan_publish_only();

create function public.assert_device_plan_published_at_commit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  select p.status into v_status
  from public.device_plans p
  where p.id = new.id
    and p.farm_id = new.farm_id
    and p.station_id = new.station_id;

  if not found or v_status <> 'published' then
    raise exception using
      errcode = '23514',
      message = 'device_plan_must_be_published_before_commit';
  end if;

  return null;
end;
$$;

revoke all on function public.assert_device_plan_published_at_commit()
  from public, anon, authenticated, service_role;

create constraint trigger device_plans_publish_before_commit
after insert on public.device_plans
deferrable initially deferred
for each row execute function public.assert_device_plan_published_at_commit();

create function public.guard_immutable_device_plan_item()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = '23514',
    message = 'device_plan_item_is_immutable';
end;
$$;

revoke all on function public.guard_immutable_device_plan_item()
  from public, anon, authenticated, service_role;

create trigger device_plan_items_immutable
before update or delete on public.device_plan_items
for each row execute function public.guard_immutable_device_plan_item();
alter table public.station_safety_settings enable row level security;
alter table public.device_commands enable row level security;
alter table public.device_command_events enable row level security;
alter table public.device_plans enable row level security;
alter table public.device_plan_items enable row level security;

create policy station_safety_settings_select_farm_members
on public.station_safety_settings for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

revoke all on public.station_safety_settings, public.device_commands,
  public.device_command_events, public.device_plans, public.device_plan_items
  from public, anon, authenticated, service_role;

grant select (
  farm_id, station_id, maximum_runtime_seconds, cooldown_seconds,
  power_stable_seconds, telemetry_max_age_seconds,
  created_by, updated_by, created_at, updated_at
) on public.station_safety_settings to authenticated;

commit;
