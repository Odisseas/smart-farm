
-- Trusted device evidence, power-loss reconciliation and per-session recovery.
begin;

set local search_path = pg_catalog, public;

-- A system safety stop is not a user request. Keep the stop reason explicit
-- while allowing the system actor to remain null.
alter table public.station_operations
  add column stop_reason_code text;

update public.station_operations
set stop_reason_code = stop_intent
where stop_intent in ('manual_stop', 'manual_pause', 'schedule_replacement');

alter table public.station_operations
  add constraint station_operations_stop_reason_code_valid
    check (
      stop_reason_code is null
      or stop_reason_code in (
        'manual_stop', 'manual_pause', 'schedule_replacement',
        'power_loss', 'controller_fault', 'safety_interlock'
      )
    );

alter table public.station_operations
  drop constraint station_operations_stop_request_consistency,
  add constraint station_operations_stop_request_consistency
    check (
      (
        stop_intent is null and stop_requested_at is null
        and stop_requested_by is null and stop_reason_code is null
      )
      or
      (
        stop_intent in ('manual_stop', 'manual_pause', 'schedule_replacement')
        and stop_requested_at is not null
        and stop_requested_by is not null
        and stop_reason_code = stop_intent
      )
      or
      (
        stop_intent = 'safety_stop'
        and stop_requested_at is not null
        and stop_requested_by is null
        and stop_reason_code in ('power_loss', 'controller_fault', 'safety_interlock')
      )
    );

create function public.set_station_operation_stop_reason_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $stop_reason$
begin
  if new.stop_intent is null then
    new.stop_reason_code := null;
  elsif new.stop_intent in ('manual_stop', 'manual_pause', 'schedule_replacement') then
    new.stop_reason_code := new.stop_intent;
  elsif new.stop_intent = 'safety_stop' then
    new.stop_reason_code := coalesce(new.stop_reason_code, 'safety_interlock');
  end if;
  return new;
end;
$stop_reason$;

revoke all on function public.set_station_operation_stop_reason_code()
  from public, anon, authenticated, service_role;

create trigger station_operations_set_stop_reason_code
before insert or update of stop_intent, stop_reason_code
on public.station_operations
for each row execute function public.set_station_operation_stop_reason_code();

-- A recovery segment reuses the original acknowledged route. This preserves
-- the original human actor/time and makes the parent-operation lineage explicit.
drop index public.field_irrigation_segments_routing_ack_uidx;
create unique index field_irrigation_segments_non_recovery_ack_uidx
  on public.field_irrigation_segments (routing_acknowledgement_id)
  where start_source <> 'automatic_power_recovery';
create unique index field_irrigation_segments_recovery_ack_uidx
  on public.field_irrigation_segments (operation_id, routing_acknowledgement_id)
  where start_source = 'automatic_power_recovery';

create or replace function public.validate_field_irrigation_segment_routing_context()
returns trigger
language plpgsql
security definer
set search_path = ''
as $segment_routing$
declare
  v_ack_type text;
  v_ack_operation_id uuid;
  v_ack_schedule_id uuid;
  v_ack_schedule_version_id uuid;
  v_ack_station_id uuid;
  v_ack_target_field_id uuid;
  v_ack_previous_field_id uuid;
  v_previous_segment_ended_at timestamptz;
  v_parent_segment_id uuid;
  v_operation_schedule_id uuid;
  v_operation_schedule_version_id uuid;
  v_operation_resume_parent_id uuid;
begin
  select a.acknowledgement_type, a.operation_id, a.schedule_id,
         a.schedule_version_id, a.station_id, a.target_field_id,
         a.previous_field_id
    into v_ack_type, v_ack_operation_id, v_ack_schedule_id,
         v_ack_schedule_version_id, v_ack_station_id, v_ack_target_field_id,
         v_ack_previous_field_id
  from public.routing_acknowledgements a
  where a.id = new.routing_acknowledgement_id
    and a.farm_id = new.farm_id;

  if not found
     or v_ack_station_id <> new.station_id
     or v_ack_target_field_id <> new.field_id then
    raise exception using
      errcode = '23514',
      message = 'field_segment_routing_acknowledgement_context_mismatch';
  end if;

  select o.schedule_id, o.schedule_version_id, o.resumed_from_operation_id
    into v_operation_schedule_id, v_operation_schedule_version_id,
         v_operation_resume_parent_id
  from public.station_operations o
  where o.id = new.operation_id
    and o.farm_id = new.farm_id
    and o.station_id = new.station_id;

  if not found then
    raise exception using
      errcode = '23503',
      message = 'field_segment_operation_not_found';
  end if;

  if v_ack_type = 'scheduled_start' then
    if v_operation_schedule_id is distinct from v_ack_schedule_id
       or v_operation_schedule_version_id is distinct from v_ack_schedule_version_id
       or new.start_source not in ('scheduled', 'resume', 'automatic_power_recovery', 'local_controller') then
      raise exception using
        errcode = '23514',
        message = 'field_segment_scheduled_routing_context_mismatch';
    end if;
  elsif v_ack_type = 'manual_start' then
    if (
      v_ack_operation_id is distinct from new.operation_id
      and not (
        new.start_source = 'automatic_power_recovery'
        and v_ack_operation_id = v_operation_resume_parent_id
      )
    ) or new.start_source not in ('manual', 'resume', 'automatic_power_recovery') then
      raise exception using
        errcode = '23514',
        message = 'field_segment_manual_routing_context_mismatch';
    end if;
  elsif v_ack_type = 'field_switch' then
    if new.start_source = 'field_switch'
       and v_ack_operation_id = new.operation_id then
      select s.ended_at
        into v_previous_segment_ended_at
      from public.field_irrigation_segments s
      where s.farm_id = new.farm_id
        and s.station_id = new.station_id
        and s.operation_id = new.operation_id
        and s.field_id = v_ack_previous_field_id
        and s.ended_at is not null
      order by s.ended_at desc
      limit 1;

      if not found or v_previous_segment_ended_at is distinct from new.started_at then
        raise exception using
          errcode = '23514',
          message = 'field_segment_switch_previous_segment_mismatch';
      end if;
    elsif new.start_source = 'automatic_power_recovery'
       and v_ack_operation_id = v_operation_resume_parent_id then
      select s.id
        into v_parent_segment_id
      from public.field_irrigation_segments s
      where s.farm_id = new.farm_id
        and s.station_id = new.station_id
        and s.operation_id = v_operation_resume_parent_id
        and s.field_id = new.field_id
        and s.routing_acknowledgement_id = new.routing_acknowledgement_id
        and s.ended_at is not null
      order by s.started_at desc
      limit 1;

      if not found then
        raise exception using
          errcode = '23514',
          message = 'field_segment_recovery_route_lineage_missing';
      end if;
    else
      raise exception using
        errcode = '23514',
        message = 'field_segment_switch_routing_context_mismatch';
    end if;
  else
    raise exception using
      errcode = '23514',
      message = 'field_segment_routing_acknowledgement_type_invalid';
  end if;

  return new;
end;
$segment_routing$;

revoke all on function public.validate_field_irrigation_segment_routing_context()
  from public, anon, authenticated, service_role;

-- A route acknowledgement is reusable for recovery only while every recorded
-- junction generation and status snapshot is still current.
create function public.routing_acknowledgement_snapshot_is_current(
  p_farm_id uuid,
  p_station_id uuid,
  p_acknowledgement_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $route_snapshot$
declare
  v_ack public.routing_acknowledgements%rowtype;
  v_status text;
  v_updated_at timestamptz;
  v_retired_at timestamptz;
begin
  select a.* into v_ack
  from public.routing_acknowledgements a
  where a.id = p_acknowledgement_id
    and a.farm_id = p_farm_id
    and a.station_id = p_station_id;
  if not found then return false; end if;
  if not v_ack.destination_path_confirmed_open then return false; end if;
  if v_ack.acknowledgement_type = 'field_switch'
     and not v_ack.previous_path_confirmed_closed then
    return false;
  end if;

  select j.reported_status, j.updated_at, j.retired_at
    into v_status, v_updated_at, v_retired_at
  from public.station_field_junctions j
  where j.id = v_ack.junction_id
    and j.farm_id = p_farm_id
    and j.station_id = p_station_id
    and j.field_id = v_ack.target_field_id;

  if not found or v_retired_at is not null
     or v_status <> 'on'
     or v_updated_at is distinct from v_ack.junction_updated_at_at_ack then
    return false;
  end if;

  if exists (
    select 1 from public.station_field_junctions j
    where j.farm_id = p_farm_id
      and j.station_id = p_station_id
      and j.retired_at is null
      and j.reported_status = 'on'
      and j.id <> v_ack.junction_id
  ) then
    return false;
  end if;

  if v_ack.acknowledgement_type = 'field_switch' then
    select j.reported_status, j.updated_at, j.retired_at
      into v_status, v_updated_at, v_retired_at
    from public.station_field_junctions j
    where j.id = v_ack.previous_junction_id
      and j.farm_id = p_farm_id
      and j.station_id = p_station_id
      and j.field_id = v_ack.previous_field_id;

    if not found or v_retired_at is not null
       or v_status <> 'off'
       or v_updated_at is distinct from v_ack.previous_junction_updated_at_at_ack then
      return false;
    end if;
  end if;

  return true;
end;
$route_snapshot$;

revoke all on function public.routing_acknowledgement_snapshot_is_current(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;

-- A power-stability check uses server receipt times from the raw evidence
-- stream. Device-reported timestamps are never used to prove a stable interval.
create function public.station_power_is_stable(
  p_farm_id uuid,
  p_station_id uuid,
  p_at timestamptz default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $power_stable$
declare
  v_at timestamptz := coalesce(p_at, pg_catalog.clock_timestamp());
  v_power public.station_power_state%rowtype;
  v_safety public.station_safety_settings%rowtype;
  v_window_start timestamptz;
  v_max_age interval;
  v_stable boolean;
begin
  select p.* into v_power
  from public.station_power_state p
  where p.farm_id = p_farm_id and p.station_id = p_station_id;
  if not found or v_power.mains_status <> 'available'
     or v_power.sensor_id is null or v_power.received_at is null then
    return false;
  end if;

  select s.* into v_safety
  from public.station_safety_settings s
  where s.farm_id = p_farm_id and s.station_id = p_station_id;
  if not found then return false; end if;

  v_max_age := pg_catalog.make_interval(secs => v_safety.telemetry_max_age_seconds);
  if v_power.received_at < v_at - v_max_age then return false; end if;

  v_window_start := v_at
    - pg_catalog.make_interval(secs => v_safety.power_stable_seconds);

  with readings as (
    select r.received_at, r.value, r.quality,
      pg_catalog.lag(r.received_at) over (order by r.received_at) as previous_received_at
    from public.sensor_readings r
    where r.sensor_id = v_power.sensor_id
      and r.received_at >= v_window_start - v_max_age
      and r.received_at <= v_at
  )
  select
    pg_catalog.count(*) > 0
    and pg_catalog.min(r.received_at) <= v_window_start
    and pg_catalog.max(r.received_at) >= v_window_start
    and pg_catalog.max(r.received_at) >= v_at - v_max_age
    and pg_catalog.bool_and(r.quality = 'valid' and r.value = 1)
    and pg_catalog.bool_and(
      r.previous_received_at is null
      or r.received_at - r.previous_received_at <= v_max_age
    )
  into v_stable
  from readings r;

  return coalesce(v_stable, false);
end;
$power_stable$;

revoke all on function public.station_power_is_stable(uuid,uuid,timestamptz)
  from public, anon, authenticated, service_role;

-- Immutable, idempotent record of each automatic-recovery decision. A held
-- decision can be retried later with a new key after its prerequisites change.
create table public.station_operation_recovery_attempts (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  parent_operation_id uuid not null,
  child_operation_id uuid,
  idempotency_key uuid not null,
  decision text not null,
  reason_code text not null,
  evidence jsonb not null default '{}'::jsonb,
  attempted_at timestamptz not null default pg_catalog.now(),
  received_at timestamptz not null default pg_catalog.now(),
  constraint station_operation_recovery_attempts_parent_same_station
    foreign key (parent_operation_id, farm_id, station_id)
    references public.station_operations(id, farm_id, station_id) on delete restrict,
  constraint station_operation_recovery_attempts_child_same_station
    foreign key (child_operation_id, farm_id, station_id)
    references public.station_operations(id, farm_id, station_id) on delete restrict,
  constraint station_operation_recovery_attempts_key_unique
    unique (farm_id, parent_operation_id, idempotency_key),
  constraint station_operation_recovery_attempts_decision_valid
    check (decision in ('started', 'held', 'skipped')),
  constraint station_operation_recovery_attempts_reason_nonempty
    check (pg_catalog.length(pg_catalog.btrim(reason_code)) between 1 and 100),
  constraint station_operation_recovery_attempts_evidence_object
    check (
      pg_catalog.jsonb_typeof(evidence) = 'object'
      and pg_catalog.pg_column_size(evidence) <= 4096
    ),
  constraint station_operation_recovery_attempts_child_consistency
    check ((decision = 'started' and child_operation_id is not null)
      or (decision <> 'started' and child_operation_id is null))
);

create index station_operation_recovery_attempts_parent_time_idx
  on public.station_operation_recovery_attempts
    (farm_id, parent_operation_id, attempted_at desc);

alter table public.station_operation_recovery_attempts enable row level security;
create policy station_operation_recovery_attempts_audit_read
  on public.station_operation_recovery_attempts
  for select to authenticated
  using (public.has_farm_permission(farm_id, 'farm.audit.read'));

revoke all on public.station_operation_recovery_attempts
  from public, anon, authenticated, service_role;
grant select on public.station_operation_recovery_attempts to authenticated;
grant select, insert on public.station_operation_recovery_attempts to service_role;

create function public.guard_immutable_station_operation_recovery_attempt()
returns trigger
language plpgsql
set search_path = ''
as $recovery_attempt_guard$
begin
  raise exception using
    errcode = '23514',
    message = 'station_operation_recovery_attempt_is_immutable';
end;
$recovery_attempt_guard$;

revoke all on function public.guard_immutable_station_operation_recovery_attempt()
  from public, anon, authenticated, service_role;

create trigger station_operation_recovery_attempts_immutable
before update or delete on public.station_operation_recovery_attempts
for each row execute function public.guard_immutable_station_operation_recovery_attempt();


-- Queue a system safety stop while preserving station occupancy until
-- independent feedback confirms the physical stop.
create function public.queue_station_safety_stop(
  p_farm_id uuid,
  p_station_id uuid,
  p_operation_id uuid,
  p_reason_code text,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $queue_safety_stop$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_operation public.station_operations%rowtype;
  v_schedule public.irrigation_schedules%rowtype;
  v_device public.devices%rowtype;
  v_actuator_id uuid;
  v_command_id uuid;
  v_sequence_no bigint;
  v_existing_command_id uuid;
  v_old_command public.device_commands%rowtype;
begin
  if p_reason_code is null or p_reason_code not in ('power_loss', 'controller_fault', 'safety_interlock')
     or p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 500 then
    raise exception 'invalid_station_safety_stop_reason' using errcode = '22023';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null for update;
  if not found then raise exception 'farm_not_found_or_archived' using errcode = 'P0002'; end if;

  perform 1 from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id
    and ps.archived_at is null for update;
  if not found then raise exception 'station_not_found_or_archived' using errcode = 'P0002'; end if;

  select o.* into v_operation
  from public.station_operations o
  where o.id = p_operation_id and o.farm_id = p_farm_id
    and o.station_id = p_station_id
  for update;
  if not found or v_operation.status not in (
    'starting', 'running', 'stop_pending', 'state_uncertain'
  ) then
    return null;
  end if;

  if v_operation.stop_intent = 'safety_stop' then
    select c.id into v_existing_command_id
    from public.device_commands c
    where c.farm_id = p_farm_id and c.operation_id = p_operation_id
      and c.command_type = 'pump_stop'
      and c.status in ('queued', 'delivered', 'acknowledged')
    order by c.sequence_no desc
    limit 1;
    if found then return v_existing_command_id; end if;
  end if;

  update public.station_operations
  set status = 'state_uncertain',
      stop_intent = 'safety_stop',
      stop_reason_code = p_reason_code,
      stop_requested_at = v_now,
      stop_requested_by = null,
      stop_deadline_at = v_now
  where id = p_operation_id and farm_id = p_farm_id;

  if v_operation.schedule_id is not null then
    select s.* into v_schedule
    from public.irrigation_schedules s
    where s.id = v_operation.schedule_id and s.farm_id = p_farm_id
    for update;

    if found and v_schedule.status in ('starting', 'running', 'cancelling') then
      update public.irrigation_schedules
      set status = 'cancelling',
          remaining_duration_seconds = v_operation.remaining_duration_seconds,
          hold_reason = null,
          held_at = null,
          claim_token = null,
          claimed_at = null,
          claim_expires_at = null,
          updated_by = coalesce(auth.uid(), v_schedule.updated_by)
      where id = v_schedule.id and farm_id = p_farm_id;

      if v_schedule.status <> 'cancelling' then
        insert into public.irrigation_schedule_history (
          farm_id, schedule_id, schedule_version_id, event_type,
          previous_status, new_status, actor_type, reason, metadata, occurred_at
        ) values (
          p_farm_id, v_schedule.id, v_operation.schedule_version_id,
          'safety_stop_requested', v_schedule.status, 'cancelling',
          'system', pg_catalog.btrim(p_reason),
          pg_catalog.jsonb_build_object(
            'operation_id', p_operation_id,
            'reason_code', p_reason_code
          ), v_now
        );
      end if;
    end if;
  end if;

  if v_operation.controller_device_id is null then
    insert into public.station_operation_history (
      farm_id, station_id, operation_id, event_type, previous_status,
      new_status, actor_type, reason, metadata, occurred_at
    ) values (
      p_farm_id, p_station_id, p_operation_id,
      'safety_stop_requested_without_controller',
      v_operation.status, 'state_uncertain', 'system', pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object('reason_code', p_reason_code), v_now
    );
    return null;
  end if;

  select d.* into v_device
  from public.devices d
  where d.id = v_operation.controller_device_id
    and d.farm_id = p_farm_id and d.station_id = p_station_id
    and d.device_role = 'station_controller'
    and d.enabled and d.retired_at is null;
  if not found then
    insert into public.station_operation_history (
      farm_id, station_id, operation_id, event_type, previous_status,
      new_status, actor_type, reason, metadata, occurred_at
    ) values (
      p_farm_id, p_station_id, p_operation_id,
      'safety_stop_requested_without_active_controller',
      v_operation.status, 'state_uncertain', 'system', pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object('reason_code', p_reason_code), v_now
    );
    return null;
  end if;

  select a.id into v_actuator_id
  from public.actuators a
  where a.farm_id = p_farm_id and a.station_id = p_station_id
    and a.device_id = v_device.id and a.actuator_type = 'pump_relay'
    and a.enabled and a.retired_at is null;
  if not found then
    insert into public.station_operation_history (
      farm_id, station_id, operation_id, event_type, previous_status,
      new_status, actor_type, reason, metadata, occurred_at
    ) values (
      p_farm_id, p_station_id, p_operation_id,
      'safety_stop_requested_without_active_pump_relay',
      v_operation.status, 'state_uncertain', 'system', pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object('reason_code', p_reason_code), v_now
    );
    return null;
  end if;

  select coalesce(pg_catalog.max(c.sequence_no), 0) + 1
    into v_sequence_no
  from public.device_commands c
  where c.farm_id = p_farm_id and c.station_id = p_station_id;

  insert into public.device_commands (
    farm_id, station_id, device_id, actuator_id, operation_id,
    command_type, sequence_no, idempotency_key, source, payload,
    requested_at, not_before, expires_at
  ) values (
    p_farm_id, p_station_id, v_device.id, v_actuator_id, p_operation_id,
    'pump_stop', v_sequence_no, pg_catalog.gen_random_uuid(), 'system',
    pg_catalog.jsonb_build_object(
      'reason_code', p_reason_code,
      'execute_at', v_now
    ),
    v_now, v_now, 'infinity'::timestamptz
  ) returning id into v_command_id;

  update public.actuator_state
  set desired_state = 'off', last_command_id = v_command_id
  where farm_id = p_farm_id and actuator_id = v_actuator_id;

  if not found then
    insert into public.actuator_state (
      farm_id, actuator_id, desired_state, last_command_id,
      reported_state, evidence_type
    ) values (
      p_farm_id, v_actuator_id, 'off', v_command_id, 'unknown', 'none'
    );
  end if;

  for v_old_command in
    select c.* from public.device_commands c
    where c.farm_id = p_farm_id and c.operation_id = p_operation_id
      and c.id <> v_command_id and c.status in ('queued', 'delivered')
    order by c.sequence_no
    for update
  loop
    update public.device_commands
    set status = 'superseded',
        superseded_by_command_id = v_command_id,
        superseded_at = v_now
    where id = v_old_command.id;

    insert into public.device_command_events (
      farm_id, station_id, command_id, event_type, previous_status,
      new_status, actor_type, reason, metadata, occurred_at
    ) values (
      p_farm_id, p_station_id, v_old_command.id,
      'superseded_by_safety_stop', v_old_command.status, 'superseded',
      'system', pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object('superseded_by_command_id', v_command_id),
      v_now
    );
  end loop;

  insert into public.device_command_events (
    farm_id, station_id, command_id, event_type, previous_status,
    new_status, actor_type, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_station_id, v_command_id, 'queued',
    null, 'queued', 'system', pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object('reason_code', p_reason_code), v_now
  );

  insert into public.station_operation_history (
    farm_id, station_id, operation_id, event_type, previous_status,
    new_status, actor_type, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_station_id, p_operation_id, 'safety_stop_requested',
    v_operation.status, 'state_uncertain', 'system', pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object(
      'reason_code', p_reason_code,
      'stop_command_id', v_command_id
    ), v_now
  );

  return v_command_id;
end;
$queue_safety_stop$;

revoke all on function public.queue_station_safety_stop(uuid,uuid,uuid,text,text)
  from public, anon, authenticated, service_role;

-- Trusted telemetry entry points. The caller must authenticate the device at
-- the transport layer before invoking these service-role-only functions.
create function public.record_device_health(
  p_device_id uuid,
  p_reported_health text,
  p_reported_at timestamptz,
  p_firmware_version text default null,
  p_health_summary jsonb default null
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $record_device_health$
declare
  v_device public.devices%rowtype;
  v_previous_health text;
  v_received_at timestamptz;
  v_operation_id uuid;
begin
  if p_device_id is null or p_reported_health is null or p_reported_health not in ('healthy', 'degraded', 'fault', 'unknown')
     or p_reported_at is null
     or (p_health_summary is not null and (
       pg_catalog.jsonb_typeof(p_health_summary) <> 'object'
       or pg_catalog.pg_column_size(p_health_summary) > 2048
     )) then
    raise exception 'invalid_device_health_evidence' using errcode = '22023';
  end if;

  select d.* into v_device
  from public.devices d
  where d.id = p_device_id and d.enabled and d.retired_at is null
    and d.device_role = 'station_controller';
  if not found then raise exception 'active_station_controller_not_found' using errcode = 'P0002'; end if;

  select ds.reported_health into v_previous_health
  from public.device_state ds
  where ds.device_id = p_device_id and ds.farm_id = v_device.farm_id;

  insert into public.device_state (
    device_id, farm_id, reported_health, reported_at,
    reported_firmware_version, health_summary
  ) values (
    p_device_id, v_device.farm_id, p_reported_health, p_reported_at,
    p_firmware_version, p_health_summary
  )
  on conflict (device_id) do update
  set reported_health = excluded.reported_health,
      reported_at = excluded.reported_at,
      reported_firmware_version = excluded.reported_firmware_version,
      health_summary = excluded.health_summary
  returning last_received_at into v_received_at;

  if p_reported_health in ('degraded', 'fault')
     and p_reported_health is distinct from v_previous_health then
    select o.id into v_operation_id
    from public.station_operations o
    where o.farm_id = v_device.farm_id and o.station_id = v_device.station_id
      and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
    order by o.created_at desc limit 1;
    if found then
      perform public.queue_station_safety_stop(
        v_device.farm_id, v_device.station_id, v_operation_id,
        'controller_fault', 'Station controller reported ' || p_reported_health
      );
    end if;
  end if;

  return v_received_at;
end;
$record_device_health$;

revoke all on function public.record_device_health(uuid,text,timestamptz,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.record_device_health(uuid,text,timestamptz,text,jsonb)
  to service_role;

create function public.ingest_sensor_reading(
  p_device_id uuid,
  p_sensor_id uuid,
  p_source_reading_id uuid,
  p_recorded_at timestamptz,
  p_value double precision,
  p_quality text,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $ingest_sensor_reading$
declare
  v_device public.devices%rowtype;
  v_sensor public.sensors%rowtype;
  v_reading_id uuid;
  v_received_at timestamptz;
  v_existing_reading public.sensor_readings%rowtype;
  v_previous_power_status text;
  v_new_power_status text;
  v_operation_id uuid;
begin
  if p_device_id is null or p_sensor_id is null or p_source_reading_id is null
     or p_recorded_at is null
     or p_value is null or p_quality is null or p_quality not in ('valid', 'suspect')
     or p_metadata is null or pg_catalog.jsonb_typeof(p_metadata) <> 'object'
     or pg_catalog.pg_column_size(p_metadata) > 2048 then
    raise exception 'invalid_sensor_reading_evidence' using errcode = '22023';
  end if;

  select d.* into v_device
  from public.devices d
  where d.id = p_device_id and d.enabled and d.retired_at is null;
  if not found then raise exception 'active_device_not_found' using errcode = 'P0002'; end if;

  select s.* into v_sensor
  from public.sensors s
  where s.id = p_sensor_id and s.farm_id = v_device.farm_id
    and s.device_id = v_device.id and s.enabled and s.retired_at is null;
  if not found then raise exception 'active_sensor_not_registered_to_device' using errcode = '23514'; end if;

  if v_sensor.measurement_type = 'mains_power_present'
     and (v_sensor.field_id is not null or v_device.station_id is null) then
    raise exception 'mains_power_sensor_must_be_station_level' using errcode = '23514';
  end if;
  if v_sensor.measurement_type = 'mains_power_present'
     and p_quality = 'valid' and p_value not in (0, 1) then
    raise exception 'mains_power_reading_must_be_zero_or_one' using errcode = '22023';
  end if;

  insert into public.sensor_readings (
    farm_id, sensor_id, source_reading_id, recorded_at, value, quality, metadata
  ) values (
    v_device.farm_id, p_sensor_id, p_source_reading_id,
    p_recorded_at, p_value, p_quality, p_metadata
  )
  on conflict (sensor_id, source_reading_id) do nothing
  returning id, received_at into v_reading_id, v_received_at;

  if v_reading_id is null then
    select r.* into v_existing_reading
    from public.sensor_readings r
    where r.sensor_id = p_sensor_id
      and r.source_reading_id = p_source_reading_id;
    if not found
       or v_existing_reading.recorded_at is distinct from p_recorded_at
       or v_existing_reading.value is distinct from p_value
       or v_existing_reading.quality is distinct from p_quality
       or v_existing_reading.metadata is distinct from p_metadata then
      raise exception 'sensor_source_reading_id_reused_with_different_payload'
        using errcode = '23505';
    end if;
    return v_existing_reading.id;
  end if;

  if v_sensor.measurement_type = 'mains_power_present' and p_quality = 'valid' then
    perform 1 from public.pump_stations ps
    where ps.id = v_device.station_id and ps.farm_id = v_device.farm_id
    for update;
    if not found then raise exception 'sensor_station_not_found' using errcode = '23503'; end if;

    select p.mains_status into v_previous_power_status
    from public.station_power_state p
    where p.station_id = v_device.station_id and p.farm_id = v_device.farm_id
    for update;

    v_new_power_status := case when p_value = 1 then 'available' else 'unavailable' end;

    insert into public.station_power_state (
      station_id, farm_id, mains_status, device_id, sensor_id,
      source_reading_id, reported_at, received_at
    ) values (
      v_device.station_id, v_device.farm_id, v_new_power_status,
      v_device.id, v_sensor.id, p_source_reading_id,
      p_recorded_at, v_received_at
    )
    on conflict (station_id) do update
    set mains_status = excluded.mains_status,
        device_id = excluded.device_id,
        sensor_id = excluded.sensor_id,
        source_reading_id = excluded.source_reading_id,
        reported_at = excluded.reported_at,
        received_at = excluded.received_at;

    if v_new_power_status = 'unavailable'
       and v_previous_power_status is distinct from 'unavailable' then
      select o.id into v_operation_id
      from public.station_operations o
      where o.farm_id = v_device.farm_id and o.station_id = v_device.station_id
        and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
      order by o.created_at desc limit 1;
      if found then
        perform public.queue_station_safety_stop(
          v_device.farm_id, v_device.station_id, v_operation_id,
          'power_loss', 'Trusted station mains-power evidence reports unavailable'
        );
      end if;
    end if;
  end if;

  return v_reading_id;
end;
$ingest_sensor_reading$;

revoke all on function public.ingest_sensor_reading(uuid,uuid,uuid,timestamptz,double precision,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.ingest_sensor_reading(uuid,uuid,uuid,timestamptz,double precision,text,jsonb)
  to service_role;

-- Device command delivery is strictly ordered per station. A deferred command
-- is not exposed until its immutable not_before boundary.
create function public.claim_due_device_commands(
  p_device_id uuid,
  p_limit integer default 10
)
returns table (
  command_id uuid,
  farm_id uuid,
  station_id uuid,
  actuator_id uuid,
  operation_id uuid,
  command_type text,
  sequence_no bigint,
  payload jsonb,
  requested_at timestamptz,
  not_before timestamptz,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $claim_device_commands$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_device public.devices%rowtype;
  v_command public.device_commands%rowtype;
  v_operation public.station_operations%rowtype;
  v_schedule public.irrigation_schedules%rowtype;
begin
  if p_device_id is null or p_limit is null or p_limit not between 1 and 50 then
    raise exception 'invalid_device_command_claim_request' using errcode = '22023';
  end if;

  select d.* into v_device
  from public.devices d
  where d.id = p_device_id and d.device_role = 'station_controller'
    and d.enabled and d.retired_at is null;
  if not found then raise exception 'active_station_controller_not_found' using errcode = 'P0002'; end if;

  for v_command in
    update public.device_commands c
    set status = 'expired', completed_at = v_now
    where c.device_id = p_device_id
      and c.status = 'queued'
      and c.expires_at <= v_now
    returning c.*
  loop
    insert into public.device_command_events (
      farm_id, station_id, command_id, event_type, previous_status,
      new_status, actor_type, reason, occurred_at
    ) values (
      v_command.farm_id, v_command.station_id, v_command.id,
      'expired_before_delivery', 'queued', 'expired',
      'system', 'Command validity window elapsed before delivery', v_now
    );

    if v_command.command_type = 'pump_start' then
      select o.* into v_operation
      from public.station_operations o
      where o.id = v_command.operation_id and o.farm_id = v_command.farm_id
      for update;
      if found and v_operation.status = 'starting' then
        update public.station_operations
        set status = 'failed', ended_at = v_now, end_received_at = v_now,
            end_reason = 'start_command_expired_before_delivery'
        where id = v_operation.id and farm_id = v_operation.farm_id;

        insert into public.station_operation_history (
          farm_id, station_id, operation_id, event_type, previous_status,
          new_status, actor_type, reason, metadata, occurred_at
        ) values (
          v_operation.farm_id, v_operation.station_id, v_operation.id,
          'start_command_expired', 'starting', 'failed', 'system',
          'Start command expired before delivery',
          pg_catalog.jsonb_build_object('command_id', v_command.id), v_now
        );

        if v_operation.schedule_id is not null then
          select s.* into v_schedule
          from public.irrigation_schedules s
          where s.id = v_operation.schedule_id and s.farm_id = v_operation.farm_id
          for update;
          if found and v_schedule.status in ('pending', 'starting') then
            update public.irrigation_schedules
            set status = 'held', hold_reason = 'start_command_expired',
                held_at = v_now, claim_token = null, claimed_at = null,
                claim_expires_at = null, updated_by = coalesce(auth.uid(), v_schedule.updated_by)
            where id = v_schedule.id and farm_id = v_schedule.farm_id;

            insert into public.irrigation_schedule_history (
              farm_id, schedule_id, schedule_version_id, event_type,
              previous_status, new_status, actor_type, reason, metadata, occurred_at
            ) values (
              v_schedule.farm_id, v_schedule.id, v_operation.schedule_version_id,
              'start_command_expired', v_schedule.status, 'held', 'system',
              'Start command expired before delivery',
              pg_catalog.jsonb_build_object('operation_id', v_operation.id), v_now
            );
          end if;
        end if;
      end if;
    end if;
  end loop;

  for v_command in
    select c.*
    from public.device_commands c
    where c.device_id = p_device_id
      and c.status in ('queued', 'delivered')
      and c.not_before <= v_now
      and c.expires_at > v_now
      and not exists (
        select 1 from public.device_commands earlier
        where earlier.farm_id = c.farm_id
          and earlier.station_id = c.station_id
          and earlier.sequence_no < c.sequence_no
          and earlier.status = 'queued'
      )
    order by c.station_id, c.sequence_no
    limit p_limit
    for update skip locked
  loop
    if v_command.status = 'queued' then
      update public.device_commands c
      set status = 'delivered', delivered_at = v_now
      where c.id = v_command.id
      returning c.* into v_command;

      insert into public.device_command_events (
        farm_id, station_id, command_id, event_type, previous_status,
        new_status, actor_type, actor_device_id, occurred_at
      ) values (
        v_command.farm_id, v_command.station_id, v_command.id,
        'delivered', 'queued', 'delivered', 'device', p_device_id, v_now
      );
    end if;

    command_id := v_command.id;
    farm_id := v_command.farm_id;
    station_id := v_command.station_id;
    actuator_id := v_command.actuator_id;
    operation_id := v_command.operation_id;
    command_type := v_command.command_type;
    sequence_no := v_command.sequence_no;
    payload := v_command.payload;
    requested_at := v_command.requested_at;
    not_before := v_command.not_before;
    expires_at := v_command.expires_at;
    return next;
  end loop;
end;
$claim_device_commands$;

revoke all on function public.claim_due_device_commands(uuid,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_due_device_commands(uuid,integer)
  to service_role;

create function public.acknowledge_device_command(
  p_device_id uuid,
  p_command_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $acknowledge_device_command$
declare
  v_command public.device_commands%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  select c.* into v_command
  from public.device_commands c
  join public.devices d
    on d.id = c.device_id and d.farm_id = c.farm_id
   and d.device_role = 'station_controller'
   and d.enabled and d.retired_at is null
  where c.id = p_command_id and c.device_id = p_device_id
  for update of c;
  if not found then raise exception 'device_command_not_found_for_active_device' using errcode = 'P0002'; end if;

  if v_command.status in ('acknowledged', 'succeeded', 'failed') then
    return v_command.status;
  end if;
  if v_command.status <> 'delivered' then
    raise exception 'device_command_not_delivered' using errcode = '55000';
  end if;

  update public.device_commands
  set status = 'acknowledged', acknowledged_at = v_now
  where id = p_command_id;

  insert into public.device_command_events (
    farm_id, station_id, command_id, event_type, previous_status,
    new_status, actor_type, actor_device_id, occurred_at
  ) values (
    v_command.farm_id, v_command.station_id, v_command.id,
    'acknowledged', 'delivered', 'acknowledged',
    'device', p_device_id, v_now
  );

  return 'acknowledged';
end;
$acknowledge_device_command$;

revoke all on function public.acknowledge_device_command(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.acknowledge_device_command(uuid,uuid)
  to service_role;

create function public.complete_device_command(
  p_device_id uuid,
  p_command_id uuid,
  p_succeeded boolean,
  p_result jsonb default '{}'::jsonb,
  p_failure_reason text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $complete_device_command$
declare
  v_command public.device_commands%rowtype;
  v_operation public.station_operations%rowtype;
  v_schedule public.irrigation_schedules%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_new_status text;
begin
  if p_succeeded is null or p_result is null
     or pg_catalog.jsonb_typeof(p_result) <> 'object'
     or pg_catalog.pg_column_size(p_result) > 4096
     or (not p_succeeded and (
       p_failure_reason is null
       or pg_catalog.length(pg_catalog.btrim(p_failure_reason)) not between 1 and 500
     )) then
    raise exception 'invalid_device_command_completion' using errcode = '22023';
  end if;

  select c.* into v_command
  from public.device_commands c
  join public.devices d
    on d.id = c.device_id and d.farm_id = c.farm_id
   and d.device_role = 'station_controller'
   and d.enabled and d.retired_at is null
  where c.id = p_command_id and c.device_id = p_device_id
  for update of c;
  if not found then raise exception 'device_command_not_found_for_active_device' using errcode = 'P0002'; end if;

  v_new_status := case when p_succeeded then 'succeeded' else 'failed' end;
  if v_command.status in ('succeeded', 'failed') then
    if v_command.status = v_new_status
       and v_command.result is not distinct from p_result
       and (
         (p_succeeded and v_command.failure_reason is null)
         or (not p_succeeded and v_command.failure_reason = pg_catalog.btrim(p_failure_reason))
       ) then
      return v_command.status;
    end if;
    raise exception 'device_command_completion_replay_mismatch' using errcode = '23505';
  end if;
  if v_command.status <> 'acknowledged' then
    raise exception 'device_command_not_acknowledged' using errcode = '55000';
  end if;

  update public.device_commands
  set status = v_new_status,
      result = p_result,
      failure_reason = case when p_succeeded then null else pg_catalog.btrim(p_failure_reason) end,
      completed_at = v_now
  where id = p_command_id;

  insert into public.device_command_events (
    farm_id, station_id, command_id, event_type, previous_status,
    new_status, actor_type, actor_device_id, reason, metadata, occurred_at
  ) values (
    v_command.farm_id, v_command.station_id, v_command.id,
    v_new_status, 'acknowledged', v_new_status,
    'device', p_device_id, p_failure_reason, p_result, v_now
  );

  if not p_succeeded then
    select o.* into v_operation
    from public.station_operations o
    where o.id = v_command.operation_id and o.farm_id = v_command.farm_id
    for update;

    if found and v_command.command_type = 'pump_start'
       and v_operation.status = 'starting' then
      update public.station_operations
      set status = 'failed', ended_at = v_now, end_received_at = v_now,
          end_reason = 'start_command_failed'
      where id = v_operation.id and farm_id = v_operation.farm_id;

      insert into public.station_operation_history (
        farm_id, station_id, operation_id, event_type, previous_status,
        new_status, actor_type, reason, metadata, occurred_at
      ) values (
        v_operation.farm_id, v_operation.station_id, v_operation.id,
        'start_command_failed', 'starting', 'failed', 'system',
        pg_catalog.btrim(p_failure_reason),
        pg_catalog.jsonb_build_object('command_id', v_command.id), v_now
      );

      if v_operation.schedule_id is not null then
        select s.* into v_schedule
        from public.irrigation_schedules s
        where s.id = v_operation.schedule_id and s.farm_id = v_operation.farm_id
        for update;
        if found and v_schedule.status in ('pending', 'starting') then
          update public.irrigation_schedules
          set status = 'held', hold_reason = 'start_command_failed',
              held_at = v_now, claim_token = null, claimed_at = null,
              claim_expires_at = null, updated_by = coalesce(auth.uid(), v_schedule.updated_by)
          where id = v_schedule.id and farm_id = v_schedule.farm_id;

          insert into public.irrigation_schedule_history (
            farm_id, schedule_id, schedule_version_id, event_type,
            previous_status, new_status, actor_type, reason, metadata, occurred_at
          ) values (
            v_schedule.farm_id, v_schedule.id, v_operation.schedule_version_id,
            'start_command_failed', v_schedule.status, 'held', 'system',
            pg_catalog.btrim(p_failure_reason),
            pg_catalog.jsonb_build_object('operation_id', v_operation.id), v_now
          );
        end if;
      end if;
    elsif found and v_command.command_type = 'pump_stop'
       and v_operation.status in ('stop_pending', 'state_uncertain') then
      update public.station_operations
      set status = 'state_uncertain'
      where id = v_operation.id and farm_id = v_operation.farm_id;

      insert into public.station_operation_history (
        farm_id, station_id, operation_id, event_type, previous_status,
        new_status, actor_type, reason, metadata, occurred_at
      ) values (
        v_operation.farm_id, v_operation.station_id, v_operation.id,
        'stop_command_failed_state_uncertain',
        v_operation.status, 'state_uncertain', 'system',
        pg_catalog.btrim(p_failure_reason),
        pg_catalog.jsonb_build_object('command_id', v_command.id), v_now
      );
    end if;
  end if;

  return v_new_status;
end;
$complete_device_command$;

revoke all on function public.complete_device_command(uuid,uuid,boolean,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.complete_device_command(uuid,uuid,boolean,jsonb,text)
  to service_role;


alter table public.station_operations
  drop constraint station_operations_stop_reason_code_valid,
  add constraint station_operations_stop_reason_code_valid
    check (
      stop_reason_code is null
      or stop_reason_code in (
        'manual_stop', 'manual_pause', 'schedule_replacement',
        'power_loss', 'controller_fault', 'safety_interlock', 'unexpected_stop'
      )
    );

alter table public.station_operations
  drop constraint station_operations_stop_request_consistency,
  add constraint station_operations_stop_request_consistency
    check (
      (
        stop_intent is null and stop_requested_at is null
        and stop_requested_by is null and stop_reason_code is null
      )
      or
      (
        stop_intent in ('manual_stop', 'manual_pause', 'schedule_replacement')
        and stop_requested_at is not null
        and stop_requested_by is not null
        and stop_reason_code = stop_intent
      )
      or
      (
        stop_intent = 'safety_stop'
        and stop_requested_at is not null
        and stop_requested_by is null
        and stop_reason_code in (
          'power_loss', 'controller_fault', 'safety_interlock', 'unexpected_stop'
        )
      )
    );

create table public.actuator_evidence_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  device_id uuid not null,
  actuator_id uuid not null,
  operation_id uuid,
  command_id uuid,
  source_event_id uuid not null,
  reported_state text not null,
  evidence_type text not null,
  reported_at timestamptz not null,
  received_at timestamptz not null default pg_catalog.now(),
  metadata jsonb not null default '{}'::jsonb,
  constraint actuator_evidence_events_device_same_farm
    foreign key (device_id, farm_id)
    references public.devices(id, farm_id) on delete restrict,
  constraint actuator_evidence_events_actuator_same_farm
    foreign key (actuator_id, farm_id)
    references public.actuators(id, farm_id) on delete restrict,
  constraint actuator_evidence_events_operation_same_station
    foreign key (operation_id, farm_id, station_id)
    references public.station_operations(id, farm_id, station_id) on delete restrict,
  constraint actuator_evidence_events_command_same_station
    foreign key (command_id, farm_id, station_id)
    references public.device_commands(id, farm_id, station_id) on delete restrict,
  constraint actuator_evidence_events_source_unique
    unique (device_id, source_event_id),
  constraint actuator_evidence_events_state_valid
    check (reported_state in ('on', 'off', 'fault')),
  constraint actuator_evidence_events_type_valid
    check (evidence_type in ('controller_output', 'independent_feedback')),
  constraint actuator_evidence_events_metadata_object
    check (
      pg_catalog.jsonb_typeof(metadata) = 'object'
      and pg_catalog.pg_column_size(metadata) <= 2048
    )
);

create index actuator_evidence_events_station_time_idx
  on public.actuator_evidence_events (farm_id, station_id, received_at desc);

alter table public.actuator_evidence_events enable row level security;
create policy actuator_evidence_events_audit_read
  on public.actuator_evidence_events
  for select to authenticated
  using (public.has_farm_permission(farm_id, 'farm.audit.read'));

revoke all on public.actuator_evidence_events
  from public, anon, authenticated, service_role;
grant select on public.actuator_evidence_events to authenticated;
grant select, insert on public.actuator_evidence_events to service_role;

create function public.guard_immutable_actuator_evidence_event()
returns trigger
language plpgsql
set search_path = ''
as $actuator_evidence_guard$
begin
  raise exception using
    errcode = '23514',
    message = 'actuator_evidence_event_is_immutable';
end;
$actuator_evidence_guard$;

revoke all on function public.guard_immutable_actuator_evidence_event()
  from public, anon, authenticated, service_role;

create trigger actuator_evidence_events_immutable
before update or delete on public.actuator_evidence_events
for each row execute function public.guard_immutable_actuator_evidence_event();

create function public.finalize_station_operation_from_feedback(
  p_farm_id uuid,
  p_station_id uuid,
  p_operation_id uuid,
  p_reported_at timestamptz,
  p_received_at timestamptz,
  p_evidence_event_id uuid,
  p_end_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $finalize_operation_feedback$
declare
  v_operation public.station_operations%rowtype;
  v_schedule public.irrigation_schedules%rowtype;
  v_segment public.field_irrigation_segments%rowtype;
  v_new_status text;
  v_new_schedule_status text;
  v_remaining integer;
  v_hold_reason text;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  select o.* into v_operation
  from public.station_operations o
  where o.id = p_operation_id and o.farm_id = p_farm_id
    and o.station_id = p_station_id
  for update;
  if not found then raise exception 'station_operation_not_found' using errcode = 'P0002'; end if;

  if v_operation.started_at is null then
    v_new_status := 'failed';
    v_new_schedule_status := 'held';
    v_remaining := v_operation.remaining_duration_seconds;
    v_hold_reason := 'start_not_confirmed';
    p_end_reason := 'start_not_confirmed';
  elsif p_end_reason in ('manual_stop', 'schedule_replacement') then
    v_new_status := 'completed';
    v_remaining := 0;
    v_hold_reason := null;
    v_new_schedule_status := case
      when p_end_reason = 'manual_stop' then 'cancelled'
      else 'completed'
    end;
  elsif p_end_reason in ('manual_pause', 'power_loss') then
    v_new_status := 'interrupted';
    v_remaining := greatest(
      0,
      least(
        v_operation.remaining_duration_seconds,
        v_operation.requested_duration_seconds
          - floor(extract(epoch from (p_reported_at - v_operation.started_at)))::integer
      )
    );
    v_hold_reason := null;
    v_new_schedule_status := 'paused';
  else
    v_new_status := 'interrupted';
    v_remaining := greatest(
      0,
      least(
        v_operation.remaining_duration_seconds,
        v_operation.requested_duration_seconds
          - floor(extract(epoch from (p_reported_at - v_operation.started_at)))::integer
      )
    );
    v_hold_reason := p_end_reason;
    v_new_schedule_status := 'held';
  end if;

  if v_operation.started_at is not null and p_reported_at <= v_operation.started_at then
    return pg_catalog.jsonb_build_object(
      'decision', 'state_uncertain',
      'reason', 'actuator_reported_stop_time_precedes_operation_start',
      'operation_id', p_operation_id
    );
  end if;

  select s.* into v_segment
  from public.field_irrigation_segments s
  where s.farm_id = p_farm_id and s.station_id = p_station_id
    and s.operation_id = p_operation_id and s.ended_at is null
  order by s.started_at desc
  limit 1
  for update;

  if found then
    if p_reported_at <= v_segment.started_at then
      return pg_catalog.jsonb_build_object(
        'decision', 'state_uncertain',
        'reason', 'actuator_reported_stop_time_precedes_segment_start',
        'operation_id', p_operation_id
      );
    end if;

    update public.field_irrigation_segments
    set ended_at = p_reported_at,
        end_received_at = p_received_at,
        end_source = 'controller',
        end_reason = p_end_reason
    where id = v_segment.id;
  end if;

  update public.station_operations
  set status = v_new_status,
      remaining_duration_seconds = v_remaining,
      ended_at = p_reported_at,
      end_received_at = p_received_at,
      end_reason = p_end_reason
  where id = p_operation_id and farm_id = p_farm_id;

  if v_operation.schedule_id is not null then
    select s.* into v_schedule
    from public.irrigation_schedules s
    where s.id = v_operation.schedule_id and s.farm_id = p_farm_id
    for update;

    if found then
      update public.irrigation_schedules
      set status = v_new_schedule_status,
          remaining_duration_seconds = v_remaining,
          hold_reason = case when v_new_schedule_status = 'held' then v_hold_reason else null end,
          held_at = case when v_new_schedule_status = 'held' then v_now else null end,
          cancelled_at = case
            when v_new_schedule_status = 'cancelled' then p_received_at else null
          end,
          cancelled_by = case
            when v_new_schedule_status = 'cancelled' then v_operation.stop_requested_by
            else null
          end,
          cancellation_reason = case
            when v_new_schedule_status = 'cancelled' then p_end_reason else null
          end,
          claim_token = null,
          claimed_at = null,
          claim_expires_at = null,
          updated_by = coalesce(auth.uid(), v_schedule.updated_by)
      where id = v_schedule.id and farm_id = p_farm_id;

      if v_schedule.status is distinct from v_new_schedule_status then
        insert into public.irrigation_schedule_history (
          farm_id, schedule_id, schedule_version_id, event_type,
          previous_status, new_status, actor_type, reason, metadata, occurred_at
        ) values (
          p_farm_id, v_schedule.id, v_operation.schedule_version_id,
          'operation_stop_confirmed', v_schedule.status, v_new_schedule_status,
          'system', p_end_reason,
          pg_catalog.jsonb_build_object(
            'operation_id', p_operation_id,
            'remaining_duration_seconds', v_remaining,
            'evidence_event_id', p_evidence_event_id
          ), v_now
        );
      end if;
    end if;
  end if;

  insert into public.station_operation_history (
    farm_id, station_id, operation_id, event_type, previous_status,
    new_status, actor_type, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_station_id, p_operation_id,
    case when v_new_status = 'failed' then 'start_not_confirmed'
      when v_new_status = 'completed' then 'stop_confirmed'
      else 'operation_interrupted' end,
    v_operation.status, v_new_status, 'system', p_end_reason,
    pg_catalog.jsonb_build_object(
      'end_reason', p_end_reason,
      'remaining_duration_seconds', v_remaining,
      'evidence_event_id', p_evidence_event_id
    ), v_now
  );

  return pg_catalog.jsonb_build_object(
    'decision', v_new_status,
    'operation_id', p_operation_id,
    'remaining_duration_seconds', v_remaining,
    'end_reason', p_end_reason
  );
end;
$finalize_operation_feedback$;

revoke all on function public.finalize_station_operation_from_feedback(uuid,uuid,uuid,timestamptz,timestamptz,uuid,text)
  from public, anon, authenticated, service_role;

create function public.reconcile_station_operation_from_actuator_evidence(
  p_farm_id uuid,
  p_station_id uuid,
  p_actuator_id uuid,
  p_reported_state text,
  p_evidence_type text,
  p_reported_at timestamptz,
  p_received_at timestamptz,
  p_evidence_event_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $reconcile_actuator$
declare
  v_operation public.station_operations%rowtype;
  v_schedule public.irrigation_schedules%rowtype;
  v_ack public.routing_acknowledgements%rowtype;
  v_parent_segment public.field_irrigation_segments%rowtype;
  v_field_id uuid;
  v_ack_id uuid;
  v_started_by uuid;
  v_segment_source text;
  v_power_status text;
  v_reason_code text;
  v_end_reason text;
  v_route_current boolean;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  select o.* into v_operation
  from public.station_operations o
  where o.farm_id = p_farm_id and o.station_id = p_station_id
    and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
  order by o.created_at desc
  limit 1
  for update;

  if not found then
    return pg_catalog.jsonb_build_object('decision', 'no_active_operation');
  end if;

  if p_evidence_type = 'controller_output' then
    if p_reported_state = 'fault' then
      perform public.queue_station_safety_stop(
        p_farm_id, p_station_id, v_operation.id,
        'safety_interlock', 'Controller output reported an actuator fault'
      );
      return pg_catalog.jsonb_build_object(
        'decision', 'state_uncertain',
        'reason', 'controller_output_fault',
        'operation_id', v_operation.id
      );
    end if;

    insert into public.station_operation_history (
      farm_id, station_id, operation_id, event_type, previous_status,
      new_status, actor_type, reason, metadata, occurred_at
    ) values (
      p_farm_id, p_station_id, v_operation.id,
      'controller_output_reported', v_operation.status, v_operation.status,
      'system', 'Controller output is not independent physical feedback',
      pg_catalog.jsonb_build_object(
        'reported_state', p_reported_state,
        'evidence_event_id', p_evidence_event_id
      ), v_now
    );

    return pg_catalog.jsonb_build_object(
      'decision', 'telemetry_only',
      'operation_id', v_operation.id,
      'operation_status', v_operation.status
    );
  end if;

  if p_reported_state = 'fault' then
    perform public.queue_station_safety_stop(
      p_farm_id, p_station_id, v_operation.id,
      'safety_interlock', 'Independent actuator feedback reported a fault'
    );
    return pg_catalog.jsonb_build_object(
      'decision', 'state_uncertain',
      'reason', 'independent_actuator_fault',
      'operation_id', v_operation.id
    );
  end if;

  if p_reported_state = 'on' then
    if v_operation.status = 'starting' and v_operation.stop_intent is null then
      if v_operation.source = 'automatic_power_recovery' then
        select s.* into v_parent_segment
        from public.field_irrigation_segments s
        where s.farm_id = p_farm_id and s.station_id = p_station_id
          and s.operation_id = v_operation.resumed_from_operation_id
          and s.ended_at is not null
        order by s.started_at desc
        limit 1;

        if not found then
          perform public.queue_station_safety_stop(
            p_farm_id, p_station_id, v_operation.id,
            'safety_interlock', 'Automatic recovery has no closed parent field segment'
          );
          return pg_catalog.jsonb_build_object(
            'decision', 'state_uncertain',
            'reason', 'recovery_parent_segment_missing',
            'operation_id', v_operation.id
          );
        end if;

        v_ack_id := v_parent_segment.routing_acknowledgement_id;
        v_field_id := v_parent_segment.field_id;
        v_segment_source := 'automatic_power_recovery';
      elsif v_operation.source = 'scheduled' then
        select a.* into v_ack
        from public.routing_acknowledgements a
        where a.farm_id = p_farm_id
          and a.acknowledgement_type = 'scheduled_start'
          and a.schedule_id = v_operation.schedule_id
          and a.schedule_version_id = v_operation.schedule_version_id
        order by a.acknowledged_at desc limit 1;
        v_ack_id := v_ack.id;
        v_field_id := v_ack.target_field_id;
        v_segment_source := 'scheduled';
      elsif v_operation.source in ('manual', 'manual_resume') then
        select a.* into v_ack
        from public.routing_acknowledgements a
        where a.farm_id = p_farm_id
          and a.acknowledgement_type = 'manual_start'
          and a.operation_id = v_operation.id
        order by a.acknowledged_at desc limit 1;
        v_ack_id := v_ack.id;
        v_field_id := v_ack.target_field_id;
        v_started_by := v_ack.acknowledged_by;
        v_segment_source := case when v_operation.source = 'manual_resume' then 'resume' else 'manual' end;
      else
        raise exception 'unsupported_operation_start_source' using errcode = '23514';
      end if;

      v_route_current := public.routing_acknowledgement_snapshot_is_current(
        p_farm_id, p_station_id, v_ack_id
      );
      if not coalesce(v_route_current, false) then
        perform public.queue_station_safety_stop(
          p_farm_id, p_station_id, v_operation.id,
          'safety_interlock', 'Routing junction snapshot changed before start confirmation'
        );
        return pg_catalog.jsonb_build_object(
          'decision', 'state_uncertain',
          'reason', 'routing_acknowledgement_snapshot_stale',
          'operation_id', v_operation.id
        );
      end if;

      if p_reported_at < v_operation.created_at then
        perform public.queue_station_safety_stop(
          p_farm_id, p_station_id, v_operation.id,
          'safety_interlock', 'Actuator start timestamp predates the operation request'
        );
        return pg_catalog.jsonb_build_object(
          'decision', 'state_uncertain',
          'reason', 'actuator_start_timestamp_precedes_operation_request',
          'operation_id', v_operation.id
        );
      end if;

      if v_operation.schedule_id is not null then
        select s.* into v_schedule
        from public.irrigation_schedules s
        where s.id = v_operation.schedule_id and s.farm_id = p_farm_id
        for update;

        if not found or v_schedule.status <> 'starting' then
          perform public.queue_station_safety_stop(
            p_farm_id, p_station_id, v_operation.id,
            'safety_interlock', 'Scheduled operation is not in its expected starting state'
          );
          return pg_catalog.jsonb_build_object(
            'decision', 'state_uncertain',
            'reason', 'scheduled_operation_state_mismatch',
            'operation_id', v_operation.id
          );
        end if;
      end if;

      update public.station_operations
      set status = 'running',
          started_at = p_reported_at,
          start_received_at = p_received_at
      where id = v_operation.id and farm_id = p_farm_id;

      insert into public.field_irrigation_segments (
        farm_id, station_id, operation_id, field_id,
        routing_acknowledgement_id, start_source, started_by_user_id,
        started_at, start_received_at
      ) values (
        p_farm_id, p_station_id, v_operation.id, v_field_id,
        v_ack_id, v_segment_source, v_started_by,
        p_reported_at, p_received_at
      );

      if v_operation.schedule_id is not null then
        update public.irrigation_schedules
        set status = 'running', updated_by = coalesce(auth.uid(), v_schedule.updated_by)
        where id = v_schedule.id and farm_id = p_farm_id;

        insert into public.irrigation_schedule_history (
          farm_id, schedule_id, schedule_version_id, event_type,
          previous_status, new_status, actor_type, reason, metadata, occurred_at
        ) values (
          p_farm_id, v_schedule.id, v_operation.schedule_version_id,
          'operation_start_confirmed', 'starting', 'running', 'system',
          'Independent actuator feedback confirmed pump start',
          pg_catalog.jsonb_build_object(
            'operation_id', v_operation.id,
            'evidence_event_id', p_evidence_event_id
          ), v_now
        );
      end if;

      insert into public.station_operation_history (
        farm_id, station_id, operation_id, event_type, previous_status,
        new_status, actor_type, reason, metadata, occurred_at
      ) values (
        p_farm_id, p_station_id, v_operation.id,
        'operation_start_confirmed', v_operation.status, 'running',
        'system', 'Independent actuator feedback confirmed pump start',
        pg_catalog.jsonb_build_object(
          'field_id', v_field_id,
          'routing_acknowledgement_id', v_ack_id,
          'evidence_event_id', p_evidence_event_id
        ), v_now
      );

      return pg_catalog.jsonb_build_object(
        'decision', 'running',
        'operation_id', v_operation.id,
        'field_id', v_field_id
      );
    end if;

    insert into public.station_operation_history (
      farm_id, station_id, operation_id, event_type, previous_status,
      new_status, actor_type, reason, metadata, occurred_at
    ) values (
      p_farm_id, p_station_id, v_operation.id,
      'independent_feedback_reports_pump_on',
      v_operation.status, v_operation.status, 'system',
      'Pump remains physically on while an operation is not in a start-confirmable state',
      pg_catalog.jsonb_build_object('evidence_event_id', p_evidence_event_id), v_now
    );

    return pg_catalog.jsonb_build_object(
      'decision', 'state_uncertain',
      'reason', 'pump_on_after_stop_or_uncertain_state',
      'operation_id', v_operation.id
    );
  end if;

  if p_reported_state = 'off' then
    if v_operation.status = 'starting' and v_operation.stop_intent is null then
      return public.finalize_station_operation_from_feedback(
        p_farm_id, p_station_id, v_operation.id,
        p_reported_at, p_received_at, p_evidence_event_id,
        'start_not_confirmed'
      );
    end if;

    if v_operation.stop_intent is not null then
      v_end_reason := v_operation.stop_reason_code;
      if v_end_reason is null then v_end_reason := 'safety_interlock'; end if;
      return public.finalize_station_operation_from_feedback(
        p_farm_id, p_station_id, v_operation.id,
        p_reported_at, p_received_at, p_evidence_event_id,
        v_end_reason
      );
    end if;

    select p.mains_status into v_power_status
    from public.station_power_state p
    where p.farm_id = p_farm_id and p.station_id = p_station_id;

    v_reason_code := case when v_power_status = 'unavailable'
      then 'power_loss' else 'unexpected_stop' end;

    update public.station_operations
    set status = 'state_uncertain',
        stop_intent = 'safety_stop',
        stop_reason_code = v_reason_code,
        stop_requested_at = v_now,
        stop_requested_by = null,
        stop_deadline_at = v_now
    where id = v_operation.id and farm_id = p_farm_id;

    return public.finalize_station_operation_from_feedback(
      p_farm_id, p_station_id, v_operation.id,
      p_reported_at, p_received_at, p_evidence_event_id,
      v_reason_code
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'decision', 'no_transition',
    'operation_id', v_operation.id
  );
end;
$reconcile_actuator$;

revoke all on function public.reconcile_station_operation_from_actuator_evidence(uuid,uuid,uuid,text,text,timestamptz,timestamptz,uuid)
  from public, anon, authenticated, service_role;

create function public.record_actuator_evidence(
  p_device_id uuid,
  p_actuator_id uuid,
  p_source_event_id uuid,
  p_reported_state text,
  p_evidence_type text,
  p_reported_at timestamptz,
  p_command_id uuid default null,
  p_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $record_actuator_evidence$
declare
  v_device public.devices%rowtype;
  v_actuator public.actuators%rowtype;
  v_command public.device_commands%rowtype;
  v_event public.actuator_evidence_events%rowtype;
  v_operation_id uuid;
  v_received_at timestamptz := pg_catalog.clock_timestamp();
  v_reconciliation jsonb;
  v_late_command_evidence boolean := false;
begin
  if p_device_id is null or p_actuator_id is null or p_source_event_id is null
     or p_reported_state is null or p_reported_state not in ('on', 'off', 'fault')
     or p_evidence_type is null or p_evidence_type not in ('controller_output', 'independent_feedback')
     or p_reported_at is null or p_reported_at > v_received_at
     or p_metadata is null or pg_catalog.jsonb_typeof(p_metadata) <> 'object'
     or pg_catalog.pg_column_size(p_metadata) > 2048 then
    raise exception 'invalid_actuator_evidence' using errcode = '22023';
  end if;

  select d.* into v_device
  from public.devices d
  where d.id = p_device_id and d.device_role = 'station_controller'
    and d.enabled and d.retired_at is null;
  if not found then raise exception 'active_station_controller_not_found' using errcode = 'P0002'; end if;

  select a.* into v_actuator
  from public.actuators a
  where a.id = p_actuator_id and a.farm_id = v_device.farm_id
    and a.station_id = v_device.station_id and a.device_id = v_device.id
    and a.actuator_type = 'pump_relay' and a.enabled and a.retired_at is null;
  if not found then raise exception 'active_pump_relay_not_found_for_device' using errcode = '23514'; end if;

  if p_command_id is not null then
    select c.* into v_command
    from public.device_commands c
    where c.id = p_command_id and c.farm_id = v_device.farm_id
      and c.station_id = v_device.station_id and c.device_id = v_device.id
      and c.actuator_id = p_actuator_id
      and c.status in ('queued', 'delivered', 'acknowledged', 'succeeded', 'failed', 'expired', 'superseded');
    if not found then raise exception 'actuator_evidence_command_mismatch' using errcode = '23514'; end if;
  end if;

  select e.* into v_event
  from public.actuator_evidence_events e
  where e.device_id = p_device_id and e.source_event_id = p_source_event_id;
  if found then
    if v_event.reported_state is distinct from p_reported_state
       or v_event.evidence_type is distinct from p_evidence_type
       or v_event.reported_at is distinct from p_reported_at
       or v_event.command_id is distinct from p_command_id
       or v_event.metadata is distinct from p_metadata then
      raise exception 'actuator_source_event_id_reused_with_different_evidence' using errcode = '23505';
    end if;
    return pg_catalog.jsonb_build_object(
      'decision', 'duplicate',
      'evidence_event_id', v_event.id
    );
  end if;

  select o.id into v_operation_id
  from public.station_operations o
  where o.farm_id = v_device.farm_id and o.station_id = v_device.station_id
    and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
  order by o.created_at desc limit 1;

  if p_command_id is not null and v_command.operation_id is distinct from v_operation_id then
    v_operation_id := v_command.operation_id;
    v_late_command_evidence := true;
  end if;

  insert into public.actuator_evidence_events (
    farm_id, station_id, device_id, actuator_id, operation_id,
    command_id, source_event_id, reported_state, evidence_type,
    reported_at, received_at, metadata
  ) values (
    v_device.farm_id, v_device.station_id, v_device.id, v_actuator.id,
    v_operation_id, p_command_id, p_source_event_id, p_reported_state,
    p_evidence_type, p_reported_at, v_received_at, p_metadata
  ) returning * into v_event;

  insert into public.actuator_state as current_state (
    farm_id, actuator_id, desired_state, last_command_id,
    reported_state, evidence_type, reported_at, received_at
  ) values (
    v_device.farm_id, v_actuator.id, 'unknown', p_command_id,
    p_reported_state, p_evidence_type, p_reported_at, v_received_at
  )
  on conflict (actuator_id) do update
  set last_command_id = coalesce(excluded.last_command_id, current_state.last_command_id),
      reported_state = excluded.reported_state,
      evidence_type = excluded.evidence_type,
      reported_at = excluded.reported_at,
      received_at = excluded.received_at;

  if v_late_command_evidence then
    return pg_catalog.jsonb_build_object(
      'decision', 'late_command_evidence_recorded',
      'operation_id', v_operation_id,
      'evidence_event_id', v_event.id
    );
  end if;

  v_reconciliation := public.reconcile_station_operation_from_actuator_evidence(
    v_device.farm_id, v_device.station_id, v_actuator.id,
    p_reported_state, p_evidence_type, p_reported_at, v_received_at, v_event.id
  );

  return v_reconciliation || pg_catalog.jsonb_build_object(
    'evidence_event_id', v_event.id,
    'reported_state', p_reported_state,
    'evidence_type', p_evidence_type
  );
end;
$record_actuator_evidence$;

revoke all on function public.record_actuator_evidence(uuid,uuid,uuid,text,text,timestamptz,uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.record_actuator_evidence(uuid,uuid,uuid,text,text,timestamptz,uuid,jsonb)
  to service_role;


-- Publish immutable controller plans from exact current schedule versions.
create function public.publish_station_device_plan(
  p_farm_id uuid,
  p_station_id uuid,
  p_device_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $publish_device_plan$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_device public.devices%rowtype;
  v_latest_plan public.device_plans%rowtype;
  v_plan_id uuid;
  v_version bigint;
  v_expires_at timestamptz;
  v_item_count integer;
begin
  if p_farm_id is null or p_station_id is null or p_device_id is null then
    raise exception 'invalid_device_plan_request' using errcode = '22023';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null for update;
  if not found then raise exception 'farm_not_found_or_archived' using errcode = 'P0002'; end if;

  perform 1 from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id
    and ps.archived_at is null for update;
  if not found then raise exception 'station_not_found_or_archived' using errcode = 'P0002'; end if;

  select d.* into v_device
  from public.devices d
  where d.id = p_device_id and d.farm_id = p_farm_id
    and d.station_id = p_station_id and d.device_role = 'station_controller'
    and d.enabled and d.retired_at is null;
  if not found then raise exception 'active_station_controller_not_found' using errcode = 'P0002'; end if;

  select max(s.scheduled_end_at) into v_expires_at
  from public.irrigation_schedules s
  join public.irrigation_schedule_versions sv
    on sv.schedule_id = s.id and sv.farm_id = s.farm_id
   and sv.version = s.version
  join public.station_safety_settings safety
    on safety.farm_id = s.farm_id and safety.station_id = s.station_id
  join public.routing_acknowledgements ra
    on ra.farm_id = s.farm_id and ra.schedule_id = s.id
   and ra.schedule_version_id = sv.id
   and ra.acknowledgement_type = 'scheduled_start'
  where s.farm_id = p_farm_id and s.station_id = p_station_id
    and s.status = 'pending' and s.claim_token is null
    and s.scheduled_at >= v_now and s.scheduled_end_at > v_now
    and public.routing_acknowledgement_snapshot_is_current(
      p_farm_id, p_station_id, ra.id
    );

  if v_expires_at is null then
    return null;
  end if;

  select p.* into v_latest_plan
  from public.device_plans p
  where p.farm_id = p_farm_id and p.station_id = p_station_id
    and p.controller_device_id = p_device_id and p.status = 'published'
  order by p.version desc limit 1;

  v_version := coalesce(v_latest_plan.version, 0) + 1;

  insert into public.device_plans (
    farm_id, station_id, controller_device_id, version, status,
    valid_from, expires_at, supersedes_plan_id, created_by_source
  ) values (
    p_farm_id, p_station_id, p_device_id, v_version, 'building',
    v_now, v_expires_at, v_latest_plan.id, 'scheduler'
  ) returning id into v_plan_id;

  insert into public.device_plan_items (
    farm_id, device_plan_id, schedule_id, schedule_version_id,
    station_id, field_id, scheduled_at, stop_deadline_at,
    planned_duration_seconds, auto_restart_after_power_loss,
    maximum_runtime_seconds, cooldown_seconds,
    power_stable_seconds, telemetry_max_age_seconds
  )
  select
    s.farm_id, v_plan_id, s.id, sv.id,
    s.station_id, s.field_id, s.scheduled_at, s.scheduled_end_at,
    s.planned_duration_seconds, s.auto_restart_after_power_loss,
    safety.maximum_runtime_seconds, safety.cooldown_seconds,
    safety.power_stable_seconds, safety.telemetry_max_age_seconds
  from public.irrigation_schedules s
  join public.irrigation_schedule_versions sv
    on sv.schedule_id = s.id and sv.farm_id = s.farm_id
   and sv.version = s.version
  join public.station_safety_settings safety
    on safety.farm_id = s.farm_id and safety.station_id = s.station_id
  join public.routing_acknowledgements ra
    on ra.farm_id = s.farm_id and ra.schedule_id = s.id
   and ra.schedule_version_id = sv.id
   and ra.acknowledgement_type = 'scheduled_start'
  where s.farm_id = p_farm_id and s.station_id = p_station_id
    and s.status = 'pending' and s.claim_token is null
    and s.scheduled_at >= v_now and s.scheduled_end_at > v_now
    and public.routing_acknowledgement_snapshot_is_current(
      p_farm_id, p_station_id, ra.id
    )
  order by s.scheduled_at, s.id;

  get diagnostics v_item_count = row_count;
  if v_item_count = 0 then
    raise exception 'device_plan_has_no_valid_schedule_items' using errcode = '23514';
  end if;

  update public.device_plans
  set status = 'published'
  where id = v_plan_id and farm_id = p_farm_id;

  return v_plan_id;
end;
$publish_device_plan$;

revoke all on function public.publish_station_device_plan(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.publish_station_device_plan(uuid,uuid,uuid)
  to service_role;

create function public.get_latest_station_device_plan(p_device_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $get_device_plan$
declare
  v_device public.devices%rowtype;
  v_plan public.device_plans%rowtype;
  v_items jsonb;
begin
  select d.* into v_device
  from public.devices d
  where d.id = p_device_id and d.device_role = 'station_controller'
    and d.enabled and d.retired_at is null;
  if not found then raise exception 'active_station_controller_not_found' using errcode = 'P0002'; end if;

  select p.* into v_plan
  from public.device_plans p
  where p.farm_id = v_device.farm_id and p.station_id = v_device.station_id
    and p.controller_device_id = p_device_id and p.status = 'published'
    and p.expires_at > pg_catalog.now()
  order by p.version desc limit 1;

  if not found then return null; end if;

  select coalesce(
    pg_catalog.jsonb_agg(pg_catalog.to_jsonb(i) order by i.scheduled_at, i.schedule_id),
    '[]'::jsonb
  ) into v_items
  from public.device_plan_items i
  where i.device_plan_id = v_plan.id and i.farm_id = v_device.farm_id;

  return pg_catalog.jsonb_build_object(
    'plan', pg_catalog.to_jsonb(v_plan),
    'items', v_items
  );
end;
$get_device_plan$;

revoke all on function public.get_latest_station_device_plan(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_latest_station_device_plan(uuid)
  to service_role;


create function public.record_station_operation_recovery_attempt(
  p_farm_id uuid,
  p_station_id uuid,
  p_parent_operation_id uuid,
  p_idempotency_key uuid,
  p_decision text,
  p_reason_code text,
  p_evidence jsonb,
  p_child_operation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $record_recovery_attempt$
declare
  v_attempt public.station_operation_recovery_attempts%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  insert into public.station_operation_recovery_attempts (
    farm_id, station_id, parent_operation_id, child_operation_id,
    idempotency_key, decision, reason_code, evidence, attempted_at, received_at
  ) values (
    p_farm_id, p_station_id, p_parent_operation_id, p_child_operation_id,
    p_idempotency_key, p_decision, p_reason_code, coalesce(p_evidence, '{}'::jsonb),
    v_now, v_now
  )
  on conflict (farm_id, parent_operation_id, idempotency_key) do nothing
  returning * into v_attempt;

  if not found then
    select a.* into v_attempt
    from public.station_operation_recovery_attempts a
    where a.farm_id = p_farm_id
      and a.parent_operation_id = p_parent_operation_id
      and a.idempotency_key = p_idempotency_key;
    if not found
       or v_attempt.decision is distinct from p_decision
       or v_attempt.reason_code is distinct from p_reason_code
       or v_attempt.evidence is distinct from coalesce(p_evidence, '{}'::jsonb)
       or v_attempt.child_operation_id is distinct from p_child_operation_id then
      raise exception 'recovery_attempt_idempotency_key_reused_with_different_result'
        using errcode = '23505';
    end if;
    return pg_catalog.to_jsonb(v_attempt);
  end if;

  insert into public.station_operation_history (
    farm_id, station_id, operation_id, event_type, previous_status,
    new_status, actor_type, reason, metadata, occurred_at
  )
  select p_farm_id, p_station_id, p_parent_operation_id,
    case p_decision
      when 'started' then 'automatic_recovery_start_requested'
      when 'held' then 'automatic_recovery_held'
      else 'automatic_recovery_skipped'
    end,
    o.status, o.status, 'system', p_reason_code,
    pg_catalog.jsonb_build_object(
      'recovery_attempt_id', v_attempt.id,
      'decision', p_decision,
      'reason_code', p_reason_code,
      'child_operation_id', p_child_operation_id,
      'evidence', coalesce(p_evidence, '{}'::jsonb)
    ), v_now
  from public.station_operations o
  where o.id = p_parent_operation_id and o.farm_id = p_farm_id;

  return pg_catalog.to_jsonb(v_attempt);
end;
$record_recovery_attempt$;

revoke all on function public.record_station_operation_recovery_attempt(uuid,uuid,uuid,uuid,text,text,jsonb,uuid)
  from public, anon, authenticated, service_role;

create function public.attempt_automatic_operation_recovery(
  p_farm_id uuid,
  p_station_id uuid,
  p_parent_operation_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $attempt_auto_recovery$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_parent public.station_operations%rowtype;
  v_schedule public.irrigation_schedules%rowtype;
  v_safety public.station_safety_settings%rowtype;
  v_power public.station_power_state%rowtype;
  v_device public.devices%rowtype;
  v_device_state public.device_state%rowtype;
  v_actuator public.actuators%rowtype;
  v_actuator_state public.actuator_state%rowtype;
  v_segment public.field_irrigation_segments%rowtype;
  v_attempt public.station_operation_recovery_attempts%rowtype;
  v_existing_child public.station_operations%rowtype;
  v_schedule_version public.irrigation_schedule_versions%rowtype;
  v_child_id uuid;
  v_command_id uuid;
  v_actuator_id uuid;
  v_sequence bigint;
  v_deadline timestamptz;
  v_new_schedule_version integer;
  v_new_schedule_version_id uuid;
  v_conflict boolean;
  v_evidence jsonb := '{}'::jsonb;
begin
  if p_farm_id is null or p_station_id is null
     or p_parent_operation_id is null or p_idempotency_key is null then
    raise exception 'invalid_automatic_recovery_request' using errcode = '22023';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null for update;
  if not found then raise exception 'farm_not_found_or_archived' using errcode = 'P0002'; end if;

  perform 1 from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id
    and ps.archived_at is null for update;
  if not found then raise exception 'station_not_found_or_archived' using errcode = 'P0002'; end if;

  select a.* into v_attempt
  from public.station_operation_recovery_attempts a
  where a.farm_id = p_farm_id and a.parent_operation_id = p_parent_operation_id
    and a.idempotency_key = p_idempotency_key;
  if found then return pg_catalog.to_jsonb(v_attempt); end if;

  select o.* into v_parent
  from public.station_operations o
  where o.id = p_parent_operation_id and o.farm_id = p_farm_id
    and o.station_id = p_station_id
  for update;
  if not found then raise exception 'parent_station_operation_not_found' using errcode = 'P0002'; end if;

  select o.* into v_existing_child
  from public.station_operations o
  where o.farm_id = p_farm_id and o.station_id = p_station_id
    and o.resumed_from_operation_id = p_parent_operation_id
    and o.source = 'automatic_power_recovery'
  order by o.created_at desc limit 1;
  if found then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'started', 'automatic_recovery_continuation_already_exists',
      pg_catalog.jsonb_build_object('existing_child_operation_id', v_existing_child.id),
      v_existing_child.id
    );
  end if;

  select o.* into v_existing_child
  from public.station_operations o
  where o.farm_id = p_farm_id and o.station_id = p_station_id
    and o.resumed_from_operation_id = p_parent_operation_id
  order by o.created_at desc limit 1;
  if found then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'skipped', 'continuation_already_created_by_another_action',
      pg_catalog.jsonb_build_object(
        'existing_child_operation_id', v_existing_child.id,
        'existing_child_source', v_existing_child.source
      )
    );
  end if;

  if v_parent.status <> 'interrupted' then
    return pg_catalog.jsonb_build_object(
      'decision', 'no_action',
      'reason_code', 'parent_operation_not_interrupted',
      'parent_operation_id', p_parent_operation_id
    );
  end if;

  if not v_parent.auto_restart_after_power_loss then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'skipped', 'auto_restart_not_enabled',
      pg_catalog.jsonb_build_object('end_reason', v_parent.end_reason)
    );
  end if;

  if v_parent.end_reason <> 'power_loss' then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'skipped', 'interruption_was_not_power_loss',
      pg_catalog.jsonb_build_object('end_reason', v_parent.end_reason)
    );
  end if;

  if v_parent.remaining_duration_seconds <= 0 then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'skipped', 'no_remaining_duration',
      pg_catalog.jsonb_build_object('remaining_duration_seconds', v_parent.remaining_duration_seconds)
    );
  end if;

  if exists (
    select 1 from public.station_operations o
    where o.farm_id = p_farm_id and o.station_id = p_station_id
      and o.id <> p_parent_operation_id
      and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
  ) then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'another_station_operation_is_active',
      pg_catalog.jsonb_build_object('remaining_duration_seconds', v_parent.remaining_duration_seconds)
    );
  end if;

  select s.* into v_safety
  from public.station_safety_settings s
  where s.farm_id = p_farm_id and s.station_id = p_station_id;
  if not found then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'station_safety_profile_missing', '{}'::jsonb
    );
  end if;

  if v_parent.remaining_duration_seconds > v_safety.maximum_runtime_seconds then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'remaining_duration_exceeds_current_maximum_runtime',
      pg_catalog.jsonb_build_object(
        'remaining_duration_seconds', v_parent.remaining_duration_seconds,
        'maximum_runtime_seconds', v_safety.maximum_runtime_seconds
      )
    );
  end if;

  select p.* into v_power
  from public.station_power_state p
  where p.farm_id = p_farm_id and p.station_id = p_station_id;
  if not found or v_power.mains_status <> 'available'
     or v_power.received_at < v_now - pg_catalog.make_interval(secs => v_safety.telemetry_max_age_seconds)
     or not public.station_power_is_stable(p_farm_id, p_station_id, v_now) then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'station_power_not_stably_available',
      pg_catalog.jsonb_build_object(
        'mains_status', v_power.mains_status,
        'power_received_at', v_power.received_at,
        'power_stable_seconds', v_safety.power_stable_seconds
      )
    );
  end if;

  select d.* into v_device
  from public.devices d
  where d.id = v_parent.controller_device_id and d.farm_id = p_farm_id
    and d.station_id = p_station_id and d.device_role = 'station_controller'
    and d.enabled and d.retired_at is null;
  if not found then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'active_station_controller_missing', '{}'::jsonb
    );
  end if;

  select ds.* into v_device_state
  from public.device_state ds
  where ds.device_id = v_device.id and ds.farm_id = p_farm_id;
  if not found or v_device_state.reported_health <> 'healthy'
     or v_device_state.last_received_at < v_now - pg_catalog.make_interval(secs => v_safety.telemetry_max_age_seconds) then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'station_controller_not_healthy_and_fresh',
      pg_catalog.jsonb_build_object(
        'reported_health', v_device_state.reported_health,
        'last_received_at', v_device_state.last_received_at
      )
    );
  end if;

  select a.* into v_actuator
  from public.actuators a
  where a.farm_id = p_farm_id and a.station_id = p_station_id
    and a.device_id = v_device.id and a.actuator_type = 'pump_relay'
    and a.enabled and a.retired_at is null;
  if not found then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'active_pump_relay_missing', '{}'::jsonb
    );
  end if;
  v_actuator_id := v_actuator.id;

  select st.* into v_actuator_state
  from public.actuator_state st
  where st.farm_id = p_farm_id and st.actuator_id = v_actuator_id;
  if not found or v_actuator_state.reported_state <> 'off'
     or v_actuator_state.evidence_type <> 'independent_feedback'
     or v_actuator_state.received_at < v_now - pg_catalog.make_interval(secs => v_safety.telemetry_max_age_seconds) then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'pump_off_not_confirmed_by_fresh_independent_feedback',
      pg_catalog.jsonb_build_object(
        'reported_state', v_actuator_state.reported_state,
        'evidence_type', v_actuator_state.evidence_type,
        'received_at', v_actuator_state.received_at
      )
    );
  end if;

  if exists (
    select 1 from public.station_operations o
    where o.farm_id = p_farm_id and o.station_id = p_station_id
      and o.ended_at is not null and o.end_received_at is not null
      and o.end_received_at + pg_catalog.make_interval(secs => v_safety.cooldown_seconds) > v_now
  ) then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'station_cooldown_not_elapsed',
      pg_catalog.jsonb_build_object('cooldown_seconds', v_safety.cooldown_seconds)
    );
  end if;

  select s.* into v_segment
  from public.field_irrigation_segments s
  where s.farm_id = p_farm_id and s.station_id = p_station_id
    and s.operation_id = p_parent_operation_id and s.ended_at is not null
  order by s.started_at desc limit 1;
  if not found then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'parent_field_segment_missing', '{}'::jsonb
    );
  end if;

  if not public.routing_acknowledgement_snapshot_is_current(
    p_farm_id, p_station_id, v_segment.routing_acknowledgement_id
  ) then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'routing_acknowledgement_snapshot_changed',
      pg_catalog.jsonb_build_object(
        'routing_acknowledgement_id', v_segment.routing_acknowledgement_id,
        'field_id', v_segment.field_id
      )
    );
  end if;

  begin
    perform public.assert_irrigation_schedule_assignment(
      p_farm_id, p_station_id, v_segment.field_id, v_now
    );
  exception when check_violation then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'field_assignment_not_valid_for_recovery',
      pg_catalog.jsonb_build_object('field_id', v_segment.field_id)
    );
  end;

  v_deadline := v_now + pg_catalog.make_interval(
    secs => v_parent.remaining_duration_seconds
  );

  select exists (
    select 1 from public.irrigation_schedules s
    where s.farm_id = p_farm_id and s.station_id = p_station_id
      and s.id is distinct from v_parent.schedule_id
      and s.status in ('pending', 'held', 'starting', 'running', 'cancelling')
      and pg_catalog.tstzrange(s.scheduled_at, s.scheduled_end_at, '[)')
          && pg_catalog.tstzrange(v_now, v_deadline, '[)')
  ) into v_conflict;

  if v_conflict then
    return public.record_station_operation_recovery_attempt(
      p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
      'held', 'recovery_window_conflicts_with_upcoming_schedule',
      pg_catalog.jsonb_build_object(
        'recovery_start', v_now,
        'recovery_deadline', v_deadline
      )
    );
  end if;

  if v_parent.schedule_id is not null then
    select s.* into v_schedule
    from public.irrigation_schedules s
    where s.id = v_parent.schedule_id and s.farm_id = p_farm_id
    for update;
    if not found or v_schedule.status <> 'paused'
       or v_schedule.remaining_duration_seconds <> v_parent.remaining_duration_seconds then
      return public.record_station_operation_recovery_attempt(
        p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
        'held', 'paused_schedule_not_recoverable',
        pg_catalog.jsonb_build_object(
          'schedule_status', v_schedule.status,
          'schedule_remaining', v_schedule.remaining_duration_seconds,
          'operation_remaining', v_parent.remaining_duration_seconds
        )
      );
    end if;

    select sv.* into v_schedule_version
    from public.irrigation_schedule_versions sv
    where sv.id = v_parent.schedule_version_id
      and sv.farm_id = p_farm_id and sv.schedule_id = v_schedule.id
      and sv.version = v_schedule.version;
    if not found then
      return public.record_station_operation_recovery_attempt(
        p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
        'held', 'schedule_version_changed_since_interruption',
        pg_catalog.jsonb_build_object(
          'operation_schedule_version_id', v_parent.schedule_version_id,
          'current_schedule_version', v_schedule.version
        )
      );
    end if;
  end if;

  if v_parent.schedule_id is not null then
    v_new_schedule_version := v_schedule.version + 1;

    update public.irrigation_schedules
    set scheduled_at = v_now,
        planned_duration_seconds = v_parent.remaining_duration_seconds,
        remaining_duration_seconds = v_parent.remaining_duration_seconds,
        status = 'starting',
        version = v_new_schedule_version,
        hold_reason = null,
        held_at = null,
        claim_token = null,
        claimed_at = null,
        claim_expires_at = null,
        updated_by = coalesce(auth.uid(), v_schedule.updated_by)
    where id = v_schedule.id and farm_id = p_farm_id;

    insert into public.irrigation_schedule_versions (
      farm_id, schedule_id, version, station_id, field_id, scheduled_at,
      planned_duration_seconds, auto_restart_after_power_loss, changed_by, change_reason
    ) values (
      p_farm_id, v_schedule.id, v_new_schedule_version,
      v_schedule.station_id, v_schedule.field_id, v_now,
      v_parent.remaining_duration_seconds,
      v_parent.auto_restart_after_power_loss, null, 'Automatic power-loss recovery'
    ) returning id into v_new_schedule_version_id;

    insert into public.irrigation_schedule_history (
      farm_id, schedule_id, schedule_version_id, event_type,
      previous_status, new_status, actor_type, reason, metadata, occurred_at
    ) values (
      p_farm_id, v_schedule.id, v_new_schedule_version_id,
      'automatic_recovery_start_requested', 'paused', 'starting',
      'system', 'Automatic recovery after confirmed power-loss interruption',
      pg_catalog.jsonb_build_object(
        'parent_operation_id', v_parent.id,
        'previous_version', v_schedule.version,
        'new_version', v_new_schedule_version
      ), v_now
    );
  end if;

  select coalesce(pg_catalog.max(c.sequence_no), 0) + 1
    into v_sequence
  from public.device_commands c
  where c.farm_id = p_farm_id and c.station_id = p_station_id;

  insert into public.station_operations (
    farm_id, station_id, schedule_id, schedule_version_id,
    resumed_from_operation_id, source, status, requested_by_user_id,
    controller_device_id, auto_restart_after_power_loss,
    requested_duration_seconds, remaining_duration_seconds,
    stop_deadline_at, idempotency_key
  ) values (
    p_farm_id, p_station_id, v_parent.schedule_id, v_parent.schedule_version_id,
    v_parent.id, 'automatic_power_recovery', 'starting', null,
    v_device.id, v_parent.auto_restart_after_power_loss,
    v_parent.remaining_duration_seconds, v_parent.remaining_duration_seconds,
    v_deadline, p_idempotency_key
  ) returning id into v_child_id;

  insert into public.device_commands (
    farm_id, station_id, device_id, actuator_id, operation_id,
    command_type, sequence_no, idempotency_key, status, source,
    requested_by_user_id, payload, requested_at, not_before, expires_at
  ) values (
    p_farm_id, p_station_id, v_device.id, v_actuator_id, v_child_id,
    'pump_start', v_sequence, pg_catalog.gen_random_uuid(), 'queued', 'system',
    null, pg_catalog.jsonb_build_object(
      'recovery_parent_operation_id', v_parent.id,
      'routing_acknowledgement_id', v_segment.routing_acknowledgement_id,
      'field_id', v_segment.field_id,
      'stop_deadline_at', v_deadline
    ), v_now, v_now, v_deadline
  ) returning id into v_command_id;

  insert into public.device_command_events (
    farm_id, station_id, command_id, event_type, previous_status,
    new_status, actor_type, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_station_id, v_command_id, 'queued', null, 'queued',
    'system', 'Automatic power-loss recovery start requested',
    pg_catalog.jsonb_build_object('parent_operation_id', v_parent.id), v_now
  );

  update public.actuator_state
  set desired_state = 'on', last_command_id = v_command_id
  where farm_id = p_farm_id and actuator_id = v_actuator_id;
  if not found then
    insert into public.actuator_state (
      farm_id, actuator_id, desired_state, last_command_id,
      reported_state, evidence_type
    ) values (
      p_farm_id, v_actuator_id, 'on', v_command_id, 'unknown', 'none'
    );
  end if;

  insert into public.station_operation_history (
    farm_id, station_id, operation_id, event_type, previous_status,
    new_status, actor_type, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_station_id, v_child_id, 'automatic_recovery_start_requested',
    null, 'starting', 'system',
    'Automatic recovery after confirmed power-loss interruption',
    pg_catalog.jsonb_build_object(
      'parent_operation_id', v_parent.id,
      'routing_acknowledgement_id', v_segment.routing_acknowledgement_id,
      'field_id', v_segment.field_id,
      'command_id', v_command_id
    ), v_now
  );

  v_evidence := pg_catalog.jsonb_build_object(
    'power_state_received_at', v_power.received_at,
    'device_health_received_at', v_device_state.last_received_at,
    'actuator_feedback_received_at', v_actuator_state.received_at,
    'routing_acknowledgement_id', v_segment.routing_acknowledgement_id,
    'field_id', v_segment.field_id,
    'recovery_deadline', v_deadline
  );

  return public.record_station_operation_recovery_attempt(
    p_farm_id, p_station_id, p_parent_operation_id, p_idempotency_key,
    'started', 'automatic_recovery_queued', v_evidence, v_child_id
  );
end;
$attempt_auto_recovery$;

revoke all on function public.attempt_automatic_operation_recovery(uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.attempt_automatic_operation_recovery(uuid,uuid,uuid,uuid)
  to service_role;


-- Receipt timestamps represent actual server arrival time, not transaction start.
-- This matters when a controller reports multiple evidence events in one transaction.
create or replace function public.set_sensor_reading_received_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $sensor_received$
begin
  new.received_at := pg_catalog.clock_timestamp();
  return new;
end;
$sensor_received$;

create or replace function public.set_device_state_received_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $device_received$
begin
  new.last_received_at := pg_catalog.clock_timestamp();
  return new;
end;
$device_received$;

create or replace function public.set_actuator_state_received_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $actuator_received$
begin
  if tg_op = 'INSERT' then
    if new.reported_at is not null
       or new.reported_state <> 'unknown'
       or new.evidence_type <> 'none' then
      new.received_at := pg_catalog.clock_timestamp();
    else
      new.received_at := null;
    end if;
  elsif new.reported_at is distinct from old.reported_at
     or new.reported_state is distinct from old.reported_state
     or new.evidence_type is distinct from old.evidence_type then
    new.received_at := pg_catalog.clock_timestamp();
  end if;
  return new;
end;
$actuator_received$;


-- Correct scheduler claim timing for long-running transactions. The original
-- migration used transaction-start now(), which can miss schedules that
-- become due after the transaction begins.
create or replace function public.claim_due_irrigation_schedules(
  p_batch_size integer default 10,
  p_claim_seconds integer default 60
)
returns table (schedule_id uuid, claim_token uuid, claim_expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Use wall-clock time: now() is fixed at transaction start and can leave
  -- due schedules invisible to a scheduler running in a long transaction.
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_candidate record;
  v_schedule public.irrigation_schedules%rowtype;
  v_reason text;
  v_telemetry_age integer;
  v_power public.station_power_state%rowtype;
  v_ack public.routing_acknowledgements%rowtype;
  v_junction public.station_field_junctions%rowtype;
  v_claim uuid;
  v_farm_archived_at timestamptz;
  v_station_archived_at timestamptz;
begin
  if p_batch_size is null or p_batch_size not between 1 and 50
     or p_claim_seconds is null or p_claim_seconds not between 15 and 300 then
    raise exception 'invalid_scheduler_claim_parameters' using errcode = '22023';
  end if;

  for v_candidate in
    select s.id, s.farm_id, s.station_id
    from public.irrigation_schedules s
    where s.status = 'pending'
      and s.scheduled_at <= v_now
      and s.claim_token is null
    order by s.scheduled_at, s.id
    limit p_batch_size * 4
  loop
    select f.archived_at into v_farm_archived_at
    from public.farms f where f.id = v_candidate.farm_id for update;
    if not found or v_farm_archived_at is not null then continue; end if;

    select ps.archived_at into v_station_archived_at
    from public.pump_stations ps
    where ps.id = v_candidate.station_id and ps.farm_id = v_candidate.farm_id
    for update;
    if not found or v_station_archived_at is not null then continue; end if;

    select s.* into v_schedule
    from public.irrigation_schedules s
    where s.id = v_candidate.id and s.farm_id = v_candidate.farm_id
    for update skip locked;
    if not found or v_schedule.station_id is distinct from v_candidate.station_id
       or v_schedule.status <> 'pending'
       or v_schedule.claim_token is not null
       or v_schedule.scheduled_at > v_now then
      continue;
    end if;

    v_reason := null;
    if v_schedule.scheduled_end_at <= v_now then
      v_reason := 'schedule_window_expired';
    else
      v_ack := null;
      select ra.* into v_ack
      from public.routing_acknowledgements ra
      join public.irrigation_schedule_versions sv
        on sv.id = ra.schedule_version_id
       and sv.farm_id = ra.farm_id
       and sv.schedule_id = ra.schedule_id
      where ra.farm_id = v_schedule.farm_id
        and ra.schedule_id = v_schedule.id
        and sv.version = v_schedule.version
        and ra.acknowledgement_type = 'scheduled_start';
      if not found then
        v_reason := 'routing_acknowledgement_required';
      end if;
    end if;

    if v_reason is null then
      begin
        perform public.assert_irrigation_schedule_assignment(
          v_schedule.farm_id, v_schedule.station_id, v_schedule.field_id, v_schedule.scheduled_at
        );
      exception when check_violation then
        v_reason := 'field_station_assignment_no_longer_valid';
      end;
    end if;

    if v_reason is null then
      select ss.telemetry_max_age_seconds into v_telemetry_age
      from public.station_safety_settings ss
      where ss.farm_id = v_schedule.farm_id and ss.station_id = v_schedule.station_id;
      if not found then
        v_reason := 'station_safety_profile_missing';
      else
        select p.* into v_power from public.station_power_state p
        where p.farm_id = v_schedule.farm_id and p.station_id = v_schedule.station_id;
        if not found or v_power.mains_status <> 'available'
           or v_power.received_at is null
           or v_power.received_at < v_now - pg_catalog.make_interval(secs => v_telemetry_age) then
          v_reason := 'mains_power_unavailable_or_stale';
        end if;
      end if;
    end if;

    if v_reason is null then
      select j.* into v_junction
      from public.station_field_junctions j
      where j.id = v_ack.junction_id
        and j.farm_id = v_schedule.farm_id
        and j.station_id = v_schedule.station_id
        and j.field_id = v_schedule.field_id;
      if not found or v_junction.retired_at is not null
         or v_junction.reported_status <> 'on'
         or v_junction.updated_at is distinct from v_ack.junction_updated_at_at_ack then
        v_reason := 'routing_acknowledgement_stale';
      end if;
    end if;

    if v_reason is null and exists (
      select 1 from public.station_operations o
      where o.farm_id = v_schedule.farm_id
        and o.station_id = v_schedule.station_id
        and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
    ) then
      v_reason := 'station_operation_still_occupies_station';
    end if;

    if v_reason is not null then
      update public.irrigation_schedules
      set status = 'held', hold_reason = v_reason, held_at = v_now,
          claim_token = null, claimed_at = null, claim_expires_at = null
      where id = v_schedule.id and farm_id = v_schedule.farm_id;

      insert into public.irrigation_schedule_history (
        farm_id, schedule_id, schedule_version_id, event_type,
        previous_status, new_status, actor_type, reason, metadata
      )
      select v_schedule.farm_id, v_schedule.id, sv.id, 'held',
             'pending', 'held', 'scheduler', v_reason,
             pg_catalog.jsonb_build_object('hold_reason', v_reason)
      from public.irrigation_schedule_versions sv
      where sv.schedule_id = v_schedule.id and sv.farm_id = v_schedule.farm_id
        and sv.version = v_schedule.version;
    else
      v_claim := pg_catalog.gen_random_uuid();
      update public.irrigation_schedules
      set claim_token = v_claim,
          claimed_at = v_now,
          claim_expires_at = v_now + pg_catalog.make_interval(secs => p_claim_seconds)
      where id = v_schedule.id and farm_id = v_schedule.farm_id;

      insert into public.irrigation_schedule_history (
        farm_id, schedule_id, schedule_version_id, event_type,
        previous_status, new_status, actor_type, reason, metadata
      )
      select v_schedule.farm_id, v_schedule.id, sv.id, 'claimed',
             'pending', 'pending', 'scheduler', 'Due schedule claimed for processing',
             pg_catalog.jsonb_build_object('claim_expires_at', v_now + pg_catalog.make_interval(secs => p_claim_seconds))
      from public.irrigation_schedule_versions sv
      where sv.schedule_id = v_schedule.id and sv.farm_id = v_schedule.farm_id
        and sv.version = v_schedule.version;

      schedule_id := v_schedule.id;
      claim_token := v_claim;
      claim_expires_at := v_now + pg_catalog.make_interval(secs => p_claim_seconds);
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.claim_due_irrigation_schedules(integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_due_irrigation_schedules(integer, integer)
  to service_role;

-- Consume the scheduler's private claim capability and atomically create the
-- scheduled operation plus its controller start command.
create function public.start_claimed_irrigation_schedule(
  p_farm_id uuid,
  p_schedule_id uuid,
  p_claim_token uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $start_claimed_schedule$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_station_id uuid;
  v_schedule public.irrigation_schedules%rowtype;
  v_schedule_version public.irrigation_schedule_versions%rowtype;
  v_safety public.station_safety_settings%rowtype;
  v_power public.station_power_state%rowtype;
  v_device public.devices%rowtype;
  v_device_state public.device_state%rowtype;
  v_actuator public.actuators%rowtype;
  v_actuator_state public.actuator_state%rowtype;
  v_ack public.routing_acknowledgements%rowtype;
  v_existing_operation public.station_operations%rowtype;
  v_operation_id uuid;
  v_command_id uuid;
  v_sequence integer;
  v_reason text;
  v_metadata jsonb := '{}'::jsonb;
begin
  if p_farm_id is null or p_schedule_id is null
     or p_claim_token is null or p_idempotency_key is null then
    raise exception 'invalid_claimed_schedule_start_request' using errcode = '22023';
  end if;

  select s.station_id into v_station_id
  from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id;
  if not found then raise exception 'irrigation_schedule_not_found' using errcode = 'P0002'; end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null for update;
  if not found then raise exception 'farm_not_found_or_archived' using errcode = 'P0002'; end if;

  perform 1 from public.pump_stations ps
  where ps.id = v_station_id and ps.farm_id = p_farm_id
    and ps.archived_at is null for update;
  if not found then raise exception 'station_not_found_or_archived' using errcode = 'P0002'; end if;

  select o.* into v_existing_operation
  from public.station_operations o
  where o.farm_id = p_farm_id and o.station_id = v_station_id
    and o.idempotency_key = p_idempotency_key;
  if found then
    if v_existing_operation.source <> 'scheduled'
       or v_existing_operation.schedule_id is distinct from p_schedule_id then
      raise exception 'schedule_start_idempotency_key_reused' using errcode = '23505';
    end if;
    select c.id into v_command_id
    from public.device_commands c
    where c.operation_id = v_existing_operation.id
      and c.command_type = 'pump_start'
    order by c.sequence_no desc limit 1;
    return pg_catalog.jsonb_build_object(
      'decision', 'already_started',
      'operation_id', v_existing_operation.id,
      'command_id', v_command_id
    );
  end if;

  select s.* into v_schedule
  from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id
  for update;
  if not found then raise exception 'irrigation_schedule_not_found' using errcode = 'P0002'; end if;

  if v_schedule.status <> 'pending'
     or v_schedule.claim_token is distinct from p_claim_token
     or v_schedule.claim_expires_at is null
     or v_schedule.claim_expires_at <= v_now then
    raise exception 'schedule_claim_invalid_or_expired' using errcode = '55000';
  end if;

  select sv.* into v_schedule_version
  from public.irrigation_schedule_versions sv
  where sv.farm_id = p_farm_id and sv.schedule_id = p_schedule_id
    and sv.version = v_schedule.version;
  if not found then
    v_reason := 'schedule_version_missing';
  end if;

  if v_reason is null and (
    v_schedule.scheduled_at > v_now or v_schedule.scheduled_end_at <= v_now
  ) then
    v_reason := 'schedule_window_not_startable';
  end if;

  if v_reason is null then
    select ra.* into v_ack
    from public.routing_acknowledgements ra
    where ra.farm_id = p_farm_id
      and ra.schedule_id = p_schedule_id
      and ra.schedule_version_id = v_schedule_version.id
      and ra.acknowledgement_type = 'scheduled_start';
    if not found or not public.routing_acknowledgement_snapshot_is_current(
      p_farm_id, v_station_id, v_ack.id
    ) then
      v_reason := 'routing_acknowledgement_stale';
    end if;
  end if;

  if v_reason is null then
    begin
      perform public.assert_irrigation_schedule_assignment(
        p_farm_id, v_station_id, v_schedule.field_id, v_now
      );
    exception when check_violation then
      v_reason := 'field_station_assignment_no_longer_valid';
    end;
  end if;

  select ss.* into v_safety
  from public.station_safety_settings ss
  where ss.farm_id = p_farm_id and ss.station_id = v_station_id;
  if not found and v_reason is null then
    v_reason := 'station_safety_profile_missing';
  end if;

  if v_reason is null
     and v_schedule.planned_duration_seconds > v_safety.maximum_runtime_seconds then
    v_reason := 'schedule_exceeds_current_maximum_runtime';
  end if;

  if v_reason is null then
    select p.* into v_power
    from public.station_power_state p
    where p.farm_id = p_farm_id and p.station_id = v_station_id;
    if not found or v_power.mains_status <> 'available'
       or v_power.received_at is null
       or v_power.received_at < v_now - pg_catalog.make_interval(secs => v_safety.telemetry_max_age_seconds)
       or not public.station_power_is_stable(p_farm_id, v_station_id, v_now) then
      v_reason := 'mains_power_not_stably_available';
    end if;
  end if;

  select d.* into v_device
  from public.devices d
  where d.farm_id = p_farm_id and d.station_id = v_station_id
    and d.device_role = 'station_controller'
    and d.enabled and d.retired_at is null
  order by d.created_at
  limit 1;
  if not found and v_reason is null then
    v_reason := 'active_station_controller_missing';
  end if;

  if v_reason is null then
    select ds.* into v_device_state
    from public.device_state ds
    where ds.farm_id = p_farm_id and ds.device_id = v_device.id;
    if not found or v_device_state.reported_health <> 'healthy'
       or v_device_state.last_received_at < v_now - pg_catalog.make_interval(secs => v_safety.telemetry_max_age_seconds) then
      v_reason := 'station_controller_not_healthy_and_fresh';
    end if;
  end if;

  if v_reason is null then
    select a.* into v_actuator
    from public.actuators a
    where a.farm_id = p_farm_id and a.station_id = v_station_id
      and a.device_id = v_device.id and a.actuator_type = 'pump_relay'
      and a.enabled and a.retired_at is null;
    if not found then
      v_reason := 'active_pump_relay_missing';
    end if;
  end if;

  if v_reason is null then
    select st.* into v_actuator_state
    from public.actuator_state st
    where st.farm_id = p_farm_id and st.actuator_id = v_actuator.id;
    if not found or v_actuator_state.reported_state <> 'off'
       or v_actuator_state.evidence_type <> 'independent_feedback'
       or v_actuator_state.received_at is null
       or v_actuator_state.received_at < v_now - pg_catalog.make_interval(secs => v_safety.telemetry_max_age_seconds) then
      v_reason := 'pump_off_not_confirmed_by_fresh_independent_feedback';
    end if;
  end if;

  if v_reason is null and exists (
    select 1 from public.station_operations o
    where o.farm_id = p_farm_id and o.station_id = v_station_id
      and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
  ) then
    v_reason := 'station_operation_still_occupies_station';
  end if;

  if v_reason is null and exists (
    select 1 from public.station_operations o
    where o.farm_id = p_farm_id and o.station_id = v_station_id
      and o.ended_at is not null and o.end_received_at is not null
      and o.end_received_at + pg_catalog.make_interval(secs => v_safety.cooldown_seconds) > v_now
  ) then
    v_reason := 'station_cooldown_not_elapsed';
  end if;

  if v_reason is not null then
    update public.irrigation_schedules
    set status = 'held', hold_reason = v_reason, held_at = v_now,
        claim_token = null, claimed_at = null, claim_expires_at = null,
        updated_by = coalesce(auth.uid(), v_schedule.updated_by)
    where id = p_schedule_id and farm_id = p_farm_id;

    insert into public.irrigation_schedule_history (
      farm_id, schedule_id, schedule_version_id, event_type,
      previous_status, new_status, actor_type, reason, metadata, occurred_at
    ) values (
      p_farm_id, p_schedule_id, v_schedule_version.id,
      'held_before_start', 'pending', 'held', 'scheduler', v_reason,
      pg_catalog.jsonb_build_object(
        'claim_token_consumed', true,
        'reason_code', v_reason
      ), v_now
    );

    return pg_catalog.jsonb_build_object(
      'decision', 'held',
      'schedule_id', p_schedule_id,
      'reason_code', v_reason
    );
  end if;

  select coalesce(pg_catalog.max(c.sequence_no), 0) + 1
    into v_sequence
  from public.device_commands c
  where c.farm_id = p_farm_id and c.station_id = v_station_id;

  insert into public.station_operations (
    farm_id, station_id, schedule_id, schedule_version_id,
    source, status, requested_by_user_id, controller_device_id,
    auto_restart_after_power_loss, requested_duration_seconds,
    remaining_duration_seconds, stop_deadline_at, idempotency_key
  ) values (
    p_farm_id, v_station_id, p_schedule_id, v_schedule_version.id,
    'scheduled', 'starting', null, v_device.id,
    v_schedule.auto_restart_after_power_loss,
    v_schedule.planned_duration_seconds, v_schedule.planned_duration_seconds,
    v_schedule.scheduled_end_at, p_idempotency_key
  ) returning id into v_operation_id;

  update public.irrigation_schedules
  set status = 'starting', hold_reason = null, held_at = null,
      claim_token = null, claimed_at = null, claim_expires_at = null,
      updated_by = coalesce(auth.uid(), v_schedule.updated_by)
  where id = p_schedule_id and farm_id = p_farm_id;

  insert into public.device_commands (
    farm_id, station_id, device_id, actuator_id, operation_id,
    command_type, sequence_no, idempotency_key, source, requested_by_user_id,
    payload, requested_at, not_before, expires_at
  ) values (
    p_farm_id, v_station_id, v_device.id, v_actuator.id, v_operation_id,
    'pump_start', v_sequence, pg_catalog.gen_random_uuid(), 'scheduler', null,
    pg_catalog.jsonb_build_object(
      'schedule_id', p_schedule_id,
      'schedule_version_id', v_schedule_version.id,
      'field_id', v_schedule.field_id,
      'routing_acknowledgement_id', v_ack.id,
      'scheduled_at', v_schedule.scheduled_at,
      'stop_deadline_at', v_schedule.scheduled_end_at,
      'planned_duration_seconds', v_schedule.planned_duration_seconds,
      'auto_restart_after_power_loss', v_schedule.auto_restart_after_power_loss
    ), v_now, v_now, v_schedule.scheduled_end_at
  ) returning id into v_command_id;

  insert into public.device_command_events (
    farm_id, station_id, command_id, event_type, previous_status,
    new_status, actor_type, reason, metadata, occurred_at
  ) values (
    p_farm_id, v_station_id, v_command_id, 'queued', null, 'queued',
    'scheduler', 'Claimed irrigation schedule start requested',
    pg_catalog.jsonb_build_object('schedule_id', p_schedule_id), v_now
  );

  update public.actuator_state
  set desired_state = 'on', last_command_id = v_command_id
  where farm_id = p_farm_id and actuator_id = v_actuator.id;
  if not found then
    insert into public.actuator_state (
      farm_id, actuator_id, desired_state, last_command_id,
      reported_state, evidence_type
    ) values (
      p_farm_id, v_actuator.id, 'on', v_command_id, 'unknown', 'none'
    );
  end if;

  insert into public.irrigation_schedule_history (
    farm_id, schedule_id, schedule_version_id, event_type,
    previous_status, new_status, actor_type, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_schedule_id, v_schedule_version.id,
    'start_requested', 'pending', 'starting', 'scheduler',
    'Claimed schedule passed final safety checks',
    pg_catalog.jsonb_build_object(
      'operation_id', v_operation_id,
      'command_id', v_command_id
    ), v_now
  );

  insert into public.station_operation_history (
    farm_id, station_id, operation_id, event_type, previous_status,
    new_status, actor_type, reason, metadata, occurred_at
  ) values (
    p_farm_id, v_station_id, v_operation_id, 'scheduled_start_requested',
    null, 'starting', 'scheduler',
    'Claimed schedule passed final safety checks',
    pg_catalog.jsonb_build_object(
      'schedule_id', p_schedule_id,
      'schedule_version_id', v_schedule_version.id,
      'command_id', v_command_id,
      'routing_acknowledgement_id', v_ack.id
    ), v_now
  );

  return pg_catalog.jsonb_build_object(
    'decision', 'started',
    'schedule_id', p_schedule_id,
    'operation_id', v_operation_id,
    'command_id', v_command_id
  );
end;
$start_claimed_schedule$;

revoke all on function public.start_claimed_irrigation_schedule(uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.start_claimed_irrigation_schedule(uuid,uuid,uuid,uuid)
  to service_role;

commit;
