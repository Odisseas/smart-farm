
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
  v_at timestamptz := coalesce(p_at, pg_catalog.now());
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
  v_now timestamptz := pg_catalog.now();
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
          updated_by = null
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
     or p_reported_at is null or p_reported_at > pg_catalog.now()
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
  v_previous_power_status text;
  v_new_power_status text;
  v_operation_id uuid;
begin
  if p_device_id is null or p_sensor_id is null or p_source_reading_id is null
     or p_recorded_at is null or p_recorded_at > pg_catalog.now()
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
    select r.id into v_reading_id
    from public.sensor_readings r
    where r.sensor_id = p_sensor_id
      and r.source_reading_id = p_source_reading_id;
    return v_reading_id;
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
  v_now timestamptz := pg_catalog.now();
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
                claim_expires_at = null, updated_by = null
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
      and c.status = 'queued'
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
  v_now timestamptz := pg_catalog.now();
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
  v_now timestamptz := pg_catalog.now();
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
    if v_command.status = v_new_status then return v_command.status; end if;
    raise exception 'device_command_already_completed_differently' using errcode = '23505';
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
              claim_expires_at = null, updated_by = null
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

commit;
