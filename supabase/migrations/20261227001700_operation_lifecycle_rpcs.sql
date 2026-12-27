-- Authenticated station-operation lifecycle requests.
-- A queued command is not evidence that the pump physically changed state.
begin;

set local search_path = pg_catalog, public;

-- Deferred stop commands must remain queued until their explicit execution time.
alter table public.device_commands
  add column not_before timestamptz;

update public.device_commands
set not_before = requested_at;

alter table public.device_commands
  alter column not_before set not null,
  add constraint device_commands_not_before_valid
    check (not_before >= requested_at);

create function public.initialize_device_command_not_before()
returns trigger
language plpgsql
set search_path = ''
as $notbefore$
begin
  if new.not_before is null then
    new.not_before := new.requested_at;
  end if;
  return new;
end;
$notbefore$;

revoke all on function public.initialize_device_command_not_before()
  from public, anon, authenticated, service_role;

create trigger device_commands_initialize_not_before
before insert on public.device_commands
for each row execute function public.initialize_device_command_not_before();

create index device_commands_due_queue_idx
  on public.device_commands (farm_id, device_id, not_before, sequence_no)
  where status = 'queued';

create or replace function public.guard_device_command_update()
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
     or new.not_before is distinct from old.not_before
     or new.expires_at is distinct from old.expires_at then
    raise exception using errcode = '23514',
      message = 'device_command_request_is_immutable';
  end if;

  if old.status in ('succeeded', 'failed', 'expired', 'superseded')
     or new.status = old.status then
    raise exception using errcode = '23514',
      message = 'device_command_status_transition_invalid';
  end if;

  if not (
    (old.status = 'queued' and new.status in ('delivered', 'expired', 'superseded'))
    or (old.status = 'delivered' and new.status in ('acknowledged', 'expired', 'superseded'))
    or (old.status = 'acknowledged' and new.status in ('succeeded', 'failed'))
  ) then
    raise exception using errcode = '23514',
      message = 'device_command_status_transition_invalid';
  end if;

  if new.status = 'superseded' then
    select c.command_type, c.sequence_no, c.operation_id, c.status
      into v_superseding_type, v_superseding_sequence,
           v_superseding_operation_id, v_superseding_status
    from public.device_commands c
    where c.id = new.superseded_by_command_id
      and c.farm_id = old.farm_id
      and c.station_id = old.station_id;

    if not found
       or v_superseding_sequence <= old.sequence_no
       or v_superseding_type <> 'pump_stop'
       or v_superseding_status not in ('queued', 'delivered', 'acknowledged', 'succeeded')
       or v_superseding_operation_id is distinct from old.operation_id then
      raise exception using errcode = '23514',
        message = 'device_command_supersession_invalid';
    end if;
  end if;

  return new;
end;
$$;

alter table public.station_operations
  add column stop_intent text,
  add column stop_requested_at timestamptz,
  add column stop_requested_by uuid references auth.users(id) on delete restrict,
  add constraint station_operations_stop_request_consistency
    check (
      (stop_intent is null and stop_requested_at is null and stop_requested_by is null)
      or
      (stop_intent in (
        'manual_stop', 'manual_pause', 'schedule_replacement', 'safety_stop'
      ) and stop_requested_at is not null
       and stop_requested_by is not null)
    );

create table public.station_operation_action_requests (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  station_id uuid not null,
  idempotency_key uuid not null,
  action_type text not null,
  operation_id uuid not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint station_operation_action_requests_key_unique
    unique (farm_id, actor_user_id, idempotency_key),
  constraint station_operation_action_requests_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint station_operation_action_requests_operation_same_station
    foreign key (operation_id, farm_id, station_id)
    references public.station_operations(id, farm_id, station_id) on delete restrict,
  constraint station_operation_action_requests_action_valid
    check (action_type in (
      'manual_start', 'manual_resume', 'manual_stop', 'manual_pause', 'schedule_replacement', 'field_switch', 'extension'
    ))
);

grant select (stop_intent, stop_requested_at, stop_requested_by)
  on public.station_operations to authenticated;

alter table public.station_operation_action_requests enable row level security;
revoke all on public.station_operation_action_requests
  from public, anon, authenticated, service_role;

-- The reported relay output is only a controller/actuator state signal; it is not
-- represented as independent proof that the pump physically changed state.
-- Common fail-closed checks for a cloud-initiated manual start.
create function public.assert_station_manual_start_ready(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_duration_seconds integer
)
returns table (controller_device_id uuid, pump_actuator_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_safety public.station_safety_settings%rowtype;
  v_power public.station_power_state%rowtype;
  v_device_state public.device_state%rowtype;
  v_actuator_state public.actuator_state%rowtype;
  v_device_id uuid;
  v_actuator_id uuid;
  -- Compare cooldown against wall-clock time, not transaction start time.
  -- Evidence may confirm a stop later in this same transaction.
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  select ss.* into v_safety
  from public.station_safety_settings ss
  where ss.farm_id = p_farm_id and ss.station_id = p_station_id;
  if not found then
    raise exception 'station_safety_profile_missing' using errcode = '23514';
  end if;

  if p_duration_seconds <= 0
     or p_duration_seconds > v_safety.maximum_runtime_seconds then
    raise exception 'requested_runtime_exceeds_station_safety_limit'
      using errcode = '23514';
  end if;

  select p.* into v_power
  from public.station_power_state p
  where p.farm_id = p_farm_id and p.station_id = p_station_id;
  if not found or v_power.mains_status <> 'available'
     or v_power.received_at is null
     or v_power.received_at < v_now - pg_catalog.make_interval(
       secs => v_safety.telemetry_max_age_seconds
     ) then
    raise exception 'mains_power_unavailable_or_stale' using errcode = '23514';
  end if;

  select d.id into v_device_id
  from public.devices d
  where d.farm_id = p_farm_id and d.station_id = p_station_id
    and d.device_role = 'station_controller'
    and d.enabled and d.retired_at is null;
  if not found then
    raise exception 'active_station_controller_missing' using errcode = '23514';
  end if;

  select ds.* into v_device_state
  from public.device_state ds
  where ds.farm_id = p_farm_id and ds.device_id = v_device_id;
  if not found or v_device_state.reported_health <> 'healthy'
     or v_device_state.last_received_at < v_now - pg_catalog.make_interval(
       secs => v_safety.telemetry_max_age_seconds
     ) then
    raise exception 'station_controller_unhealthy_or_stale' using errcode = '23514';
  end if;

  select a.id into v_actuator_id
  from public.actuators a
  where a.farm_id = p_farm_id and a.station_id = p_station_id
    and a.device_id = v_device_id and a.actuator_type = 'pump_relay'
    and a.enabled and a.retired_at is null;
  if not found then
    raise exception 'active_primary_pump_relay_missing' using errcode = '23514';
  end if;

  select ast.* into v_actuator_state
  from public.actuator_state ast
  where ast.farm_id = p_farm_id and ast.actuator_id = v_actuator_id;
  if not found or v_actuator_state.reported_state <> 'off'
     or v_actuator_state.evidence_type = 'none'
     or v_actuator_state.received_at is null
     or v_actuator_state.received_at < v_now - pg_catalog.make_interval(
       secs => v_safety.telemetry_max_age_seconds
     ) then
    raise exception 'pump_relay_state_not_confirmed_off_or_stale'
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.station_operations o
    where o.farm_id = p_farm_id and o.station_id = p_station_id
      and o.ended_at is not null
      and o.ended_at > v_now - pg_catalog.make_interval(secs => v_safety.cooldown_seconds)
  ) then
    raise exception 'station_cooldown_not_elapsed' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.irrigation_schedules s
    where s.farm_id = p_farm_id and s.station_id = p_station_id
      and s.status in ('pending', 'starting', 'running', 'cancelling')
      and pg_catalog.tstzrange(s.scheduled_at, s.scheduled_end_at, '[)')
          && pg_catalog.tstzrange(v_now,
               v_now + pg_catalog.make_interval(secs => p_duration_seconds), '[)')
  ) then
    raise exception 'manual_start_conflicts_with_station_schedule'
      using errcode = '23P01';
  end if;

  controller_device_id := v_device_id;
  pump_actuator_id := v_actuator_id;
  return next;
end;
$$;

revoke all on function public.assert_station_manual_start_ready(uuid, uuid, uuid, integer)
  from public, anon, authenticated, service_role;

create function public.start_manual_irrigation(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_duration_seconds integer,
  p_auto_restart_after_power_loss boolean,
  p_junction_id uuid,
  p_reason text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_operation_id uuid;
  v_command_id uuid;
  v_command_key uuid := pg_catalog.gen_random_uuid();
  v_controller_id uuid;
  v_actuator_id uuid;
  v_junction public.station_field_junctions%rowtype;
  v_farm_archived_at timestamptz;
  v_station_archived_at timestamptz;
  v_field_archived_at timestamptz;
  v_existing public.station_operation_action_requests%rowtype;
  v_now timestamptz := pg_catalog.now();
  v_deadline timestamptz;
  v_sequence bigint;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_station_id is null or p_field_id is null
     or p_duration_seconds is null or p_duration_seconds <= 0
     or p_auto_restart_after_power_loss is null or p_junction_id is null
     or p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_manual_irrigation_request' using errcode = '22023';
  end if;

  select f.archived_at into v_farm_archived_at
  from public.farms f where f.id = p_farm_id for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_farm_archived_at is not null then raise exception 'farm_archived' using errcode = '55000'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select ps.archived_at into v_station_archived_at
  from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id for update;
  if not found then raise exception 'station_not_found' using errcode = 'P0002'; end if;
  if v_station_archived_at is not null then raise exception 'station_archived' using errcode = '55000'; end if;

  select f.archived_at into v_field_archived_at
  from public.fields f where f.id = p_field_id and f.farm_id = p_farm_id for share;
  if not found then raise exception 'field_not_found' using errcode = 'P0002'; end if;
  if v_field_archived_at is not null then raise exception 'field_archived' using errcode = '55000'; end if;

  select r.* into v_existing
  from public.station_operation_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor
    and r.idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing.action_type <> 'manual_start'
       or v_existing.station_id <> p_station_id then
      raise exception 'idempotency_key_reused_for_different_operation_action'
        using errcode = '23505';
    end if;
    return v_existing.operation_id;
  end if;

  perform public.assert_irrigation_schedule_assignment(
    p_farm_id, p_station_id, p_field_id, v_now
  );

  select r.controller_device_id, r.pump_actuator_id
    into v_controller_id, v_actuator_id
  from public.assert_station_manual_start_ready(
    p_farm_id, p_station_id, p_field_id, p_duration_seconds
  ) r;

  select j.* into v_junction
  from public.station_field_junctions j
  where j.id = p_junction_id and j.farm_id = p_farm_id
    and j.station_id = p_station_id and j.field_id = p_field_id
  for share;
  if not found or v_junction.retired_at is not null
     or v_junction.reported_status <> 'on' then
    raise exception 'manual_start_destination_junction_must_be_active_and_reported_on'
      using errcode = '23514';
  end if;

  v_deadline := v_now + pg_catalog.make_interval(secs => p_duration_seconds);

  insert into public.station_operations (
    farm_id, station_id, source, status, requested_by_user_id,
    controller_device_id, auto_restart_after_power_loss,
    requested_duration_seconds, remaining_duration_seconds,
    stop_deadline_at, idempotency_key
  ) values (
    p_farm_id, p_station_id, 'manual', 'starting', v_actor,
    v_controller_id, p_auto_restart_after_power_loss,
    p_duration_seconds, p_duration_seconds, v_deadline, p_idempotency_key
  ) returning id into v_operation_id;

  insert into public.routing_acknowledgements (
    farm_id, station_id, target_field_id, operation_id,
    acknowledgement_type, destination_path_confirmed_open,
    previous_path_confirmed_closed, acknowledged_by, note,
    junction_id, junction_reported_status_at_ack, junction_updated_at_at_ack,
    idempotency_key
  ) values (
    p_farm_id, p_station_id, p_field_id, v_operation_id,
    'manual_start', true, false, v_actor, pg_catalog.btrim(p_reason),
    v_junction.id, v_junction.reported_status, v_junction.updated_at,
    p_idempotency_key
  );

  select coalesce(pg_catalog.max(c.sequence_no), 0) + 1
    into v_sequence
  from public.device_commands c
  where c.farm_id = p_farm_id and c.station_id = p_station_id;

  insert into public.device_commands (
    farm_id, station_id, device_id, actuator_id, operation_id,
    command_type, sequence_no, idempotency_key, status, source,
    requested_by_user_id, payload, requested_at, not_before, expires_at
  ) values (
    p_farm_id, p_station_id, v_controller_id, v_actuator_id, v_operation_id,
    'pump_start', v_sequence, v_command_key, 'queued', 'user',
    v_actor, pg_catalog.jsonb_build_object('stop_deadline_at', v_deadline),
    v_now, v_now, v_deadline
  ) returning id into v_command_id;

  insert into public.device_command_events (
    farm_id, station_id, command_id, event_type, previous_status,
    new_status, actor_type, actor_user_id, reason, occurred_at
  ) values (
    p_farm_id, p_station_id, v_command_id, 'queued', null,
    'queued', 'user', v_actor, pg_catalog.btrim(p_reason), v_now
  );

  insert into public.station_operation_history (
    farm_id, station_id, operation_id, event_type, previous_status,
    new_status, actor_type, actor_user_id, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_station_id, v_operation_id, 'start_requested', null,
    'starting', 'user', v_actor, pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object('command_id', v_command_id,
      'routing_acknowledgement_id', (
        select ra.id from public.routing_acknowledgements ra
        where ra.operation_id = v_operation_id
          and ra.idempotency_key = p_idempotency_key
      )),
    v_now
  );

  insert into public.station_operation_action_requests (
    farm_id, actor_user_id, station_id, idempotency_key, action_type, operation_id
  ) values (
    p_farm_id, v_actor, p_station_id, p_idempotency_key, 'manual_start', v_operation_id
  );

  return v_operation_id;
end;
$$;

revoke all on function public.start_manual_irrigation(uuid, uuid, uuid, integer, boolean, uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.start_manual_irrigation(uuid, uuid, uuid, integer, boolean, uuid, text, uuid)
  to authenticated;

create function public.request_station_operation_stop(
  p_farm_id uuid,
  p_station_id uuid,
  p_operation_id uuid,
  p_action text,
  p_execute_at timestamptz,
  p_reason text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_operation public.station_operations%rowtype;
  v_existing public.station_operation_action_requests%rowtype;
  v_command_id uuid;
  v_command_key uuid := pg_catalog.gen_random_uuid();
  v_sequence bigint;
  v_now timestamptz := pg_catalog.now();
  v_execute_at timestamptz;
  v_new_status text;
  v_intent text;
  v_expected_action text;
  v_schedule public.irrigation_schedules%rowtype;
  v_schedule_version_id uuid;
  v_new_schedule_version integer;
  v_shortened_duration integer;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_station_id is null or p_operation_id is null
     or p_action is null or p_action not in ('stop', 'pause', 'schedule_replacement')
     or p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_station_operation_stop_request' using errcode = '22023';
  end if;
  v_execute_at := coalesce(p_execute_at, v_now);
  v_expected_action := case p_action
    when 'stop' then 'manual_stop'
    when 'pause' then 'manual_pause'
    else 'schedule_replacement' end;
  if v_execute_at < v_now or (p_action = 'pause' and v_execute_at > v_now) then
    raise exception 'invalid_stop_execution_time' using errcode = '22023';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null for update;
  if not found then raise exception 'farm_not_found_or_archived' using errcode = 'P0002'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  perform 1 from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id
    and ps.archived_at is null for update;
  if not found then raise exception 'station_not_found_or_archived' using errcode = 'P0002'; end if;

  select r.* into v_existing
  from public.station_operation_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor
    and r.idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing.action_type <> v_expected_action
       or v_existing.station_id <> p_station_id
       or v_existing.operation_id <> p_operation_id then
      raise exception 'idempotency_key_reused_for_different_operation_action'
        using errcode = '23505';
    end if;
    return v_existing.operation_id;
  end if;

  select o.* into v_operation
  from public.station_operations o
  where o.id = p_operation_id and o.farm_id = p_farm_id
    and o.station_id = p_station_id for update;
  if not found then raise exception 'station_operation_not_found' using errcode = 'P0002'; end if;
  if v_operation.status not in ('starting', 'running') then
    raise exception 'station_operation_not_stoppable_in_current_state' using errcode = '55000';
  end if;
  if v_execute_at > v_operation.stop_deadline_at then
    raise exception 'requested_stop_is_after_existing_safety_deadline' using errcode = '23514';
  end if;
  if v_operation.status = 'starting' and v_execute_at > v_now then
    raise exception 'cannot_defer_stop_before_start_is_confirmed' using errcode = '55000';
  end if;

  v_new_status := case when v_operation.status = 'starting'
    then 'state_uncertain' else 'stop_pending' end;
  v_intent := case p_action
    when 'stop' then 'manual_stop'
    when 'pause' then 'manual_pause'
    else 'schedule_replacement' end;

  update public.station_operations
  set status = v_new_status,
      stop_deadline_at = v_execute_at,
      stop_intent = v_intent,
      stop_requested_at = v_now,
      stop_requested_by = v_actor
  where id = p_operation_id and farm_id = p_farm_id;

  select coalesce(pg_catalog.max(c.sequence_no), 0) + 1
    into v_sequence
  from public.device_commands c
  where c.farm_id = p_farm_id and c.station_id = p_station_id;

  insert into public.device_commands (
    farm_id, station_id, device_id, actuator_id, operation_id,
    command_type, sequence_no, idempotency_key, status, source,
    requested_by_user_id, payload, requested_at, not_before, expires_at
  ) values (
    p_farm_id, p_station_id, v_operation.controller_device_id,
    (select a.id from public.actuators a
     where a.farm_id = p_farm_id and a.station_id = p_station_id
       and a.device_id = v_operation.controller_device_id
       and a.actuator_type = 'pump_relay' and a.enabled and a.retired_at is null),
    p_operation_id, 'pump_stop', v_sequence, v_command_key, 'queued', 'user',
    v_actor, pg_catalog.jsonb_build_object('intent', v_intent, 'reason', pg_catalog.btrim(p_reason)),
    v_now, v_execute_at, 'infinity'::timestamptz
  ) returning id into v_command_id;

  update public.device_commands c
  set status = 'superseded',
      superseded_by_command_id = v_command_id,
      superseded_at = v_now,
      completed_at = v_now
  where c.farm_id = p_farm_id and c.station_id = p_station_id
    and c.operation_id = p_operation_id and c.command_type = 'pump_start'
    and c.status in ('queued', 'delivered');

  insert into public.device_command_events (
    farm_id, station_id, command_id, event_type, previous_status,
    new_status, actor_type, actor_user_id, reason, occurred_at
  ) values (
    p_farm_id, p_station_id, v_command_id, 'queued', null,
    'queued', 'user', v_actor, pg_catalog.btrim(p_reason), v_now
  );

  insert into public.station_operation_history (
    farm_id, station_id, operation_id, event_type, previous_status,
    new_status, actor_type, actor_user_id, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_station_id, p_operation_id,
    case when p_action = 'pause' then 'pause_requested' else 'stop_requested' end,
    v_operation.status, v_new_status, 'user', v_actor, pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object('command_id', v_command_id,
      'stop_intent', v_intent, 'execute_at', v_execute_at), v_now
  );

  if v_operation.schedule_id is not null then
    select s.* into v_schedule from public.irrigation_schedules s
    where s.id = v_operation.schedule_id and s.farm_id = p_farm_id for update;
    if found and v_schedule.status in ('running', 'starting') then
      if p_action = 'schedule_replacement'
         and v_execute_at < v_schedule.scheduled_end_at then
        v_shortened_duration := greatest(
          1,
          floor(extract(epoch from (v_execute_at - v_schedule.scheduled_at)))
        )::integer;

        if v_shortened_duration < v_schedule.planned_duration_seconds then
          v_new_schedule_version := v_schedule.version + 1;
          update public.irrigation_schedules
          set planned_duration_seconds = v_shortened_duration,
              remaining_duration_seconds = least(
                remaining_duration_seconds, v_shortened_duration
              ),
              status = 'cancelling',
              version = v_new_schedule_version,
              hold_reason = null,
              held_at = null,
              claim_token = null,
              claimed_at = null,
              claim_expires_at = null,
              updated_by = v_actor
          where id = v_schedule.id and farm_id = p_farm_id;

          insert into public.irrigation_schedule_versions (
            farm_id, schedule_id, version, station_id, field_id, scheduled_at,
            planned_duration_seconds, auto_restart_after_power_loss,
            changed_by, change_reason
          ) values (
            p_farm_id, v_schedule.id, v_new_schedule_version,
            v_schedule.station_id, v_schedule.field_id, v_schedule.scheduled_at,
            v_shortened_duration, v_schedule.auto_restart_after_power_loss,
            v_actor, pg_catalog.btrim(p_reason)
          ) returning id into v_schedule_version_id;

          insert into public.irrigation_schedule_history (
            farm_id, schedule_id, schedule_version_id, event_type,
            previous_status, new_status, actor_type, actor_user_id, reason, metadata
          ) values (
            p_farm_id, v_schedule.id, v_schedule_version_id,
            'shortened_for_replacement', v_schedule.status, 'cancelling',
            'user', v_actor, pg_catalog.btrim(p_reason),
            pg_catalog.jsonb_build_object(
              'operation_id', p_operation_id,
              'execute_at', v_execute_at,
              'previous_version', v_schedule.version,
              'new_version', v_new_schedule_version
            )
          );
        else
          update public.irrigation_schedules
          set status = 'cancelling', updated_by = v_actor
          where id = v_schedule.id and farm_id = p_farm_id;

          insert into public.irrigation_schedule_history (
            farm_id, schedule_id, schedule_version_id, event_type,
            previous_status, new_status, actor_type, actor_user_id, reason, metadata
          ) values (
            p_farm_id, v_schedule.id,
            (select sv.id from public.irrigation_schedule_versions sv
             where sv.schedule_id = v_schedule.id and sv.farm_id = p_farm_id
               and sv.version = v_schedule.version),
            'stop_requested', v_schedule.status, 'cancelling', 'user', v_actor,
            pg_catalog.btrim(p_reason),
            pg_catalog.jsonb_build_object('operation_id', p_operation_id, 'execute_at', v_execute_at)
          );
        end if;
      else
        update public.irrigation_schedules
        set status = 'cancelling', updated_by = v_actor
        where id = v_schedule.id and farm_id = p_farm_id;

        insert into public.irrigation_schedule_history (
          farm_id, schedule_id, schedule_version_id, event_type,
          previous_status, new_status, actor_type, actor_user_id, reason, metadata
        ) values (
          p_farm_id, v_schedule.id,
          (select sv.id from public.irrigation_schedule_versions sv
           where sv.schedule_id = v_schedule.id and sv.farm_id = p_farm_id
             and sv.version = v_schedule.version),
          'stop_requested', v_schedule.status, 'cancelling', 'user', v_actor,
          pg_catalog.btrim(p_reason),
          pg_catalog.jsonb_build_object('operation_id', p_operation_id, 'execute_at', v_execute_at)
        );
      end if;
    end if;
  end if;

  insert into public.station_operation_action_requests (
    farm_id, actor_user_id, station_id, idempotency_key, action_type, operation_id
  ) values (
    p_farm_id, v_actor, p_station_id, p_idempotency_key,
    case p_action when 'stop' then 'manual_stop'
      when 'pause' then 'manual_pause' else 'schedule_replacement' end,
    p_operation_id
  );

  return p_operation_id;
end;
$$;

revoke all on function public.request_station_operation_stop(uuid, uuid, uuid, text, timestamptz, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.request_station_operation_stop(uuid, uuid, uuid, text, timestamptz, text, uuid)
  to authenticated;

create function public.resume_station_operation(
  p_farm_id uuid,
  p_station_id uuid,
  p_parent_operation_id uuid,
  p_field_id uuid,
  p_junction_id uuid,
  p_reason text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_parent public.station_operations%rowtype;
  v_schedule public.irrigation_schedules%rowtype;
  v_junction public.station_field_junctions%rowtype;
  v_existing public.station_operation_action_requests%rowtype;
  v_existing_parent_id uuid;
  v_operation_id uuid;
  v_command_id uuid;
  v_command_key uuid := pg_catalog.gen_random_uuid();
  v_controller_id uuid;
  v_actuator_id uuid;
  v_sequence bigint;
  v_now timestamptz := pg_catalog.now();
  v_deadline timestamptz;
  v_new_schedule_version integer;
  v_new_schedule_version_id uuid;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_station_id is null or p_parent_operation_id is null
     or p_field_id is null or p_junction_id is null
     or p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_station_operation_resume_request' using errcode = '22023';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null for update;
  if not found then raise exception 'farm_not_found_or_archived' using errcode = 'P0002'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;
  perform 1 from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id
    and ps.archived_at is null for update;
  if not found then raise exception 'station_not_found_or_archived' using errcode = 'P0002'; end if;

  select r.* into v_existing from public.station_operation_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor
    and r.idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing.action_type <> 'manual_resume'
       or v_existing.station_id <> p_station_id then
      raise exception 'idempotency_key_reused_for_different_operation_action'
        using errcode = '23505';
    end if;
    select o.resumed_from_operation_id into v_existing_parent_id
    from public.station_operations o where o.id = v_existing.operation_id;
    if v_existing_parent_id is distinct from p_parent_operation_id then
      raise exception 'idempotency_key_reused_for_different_operation_action'
        using errcode = '23505';
    end if;
    return v_existing.operation_id;
  end if;

  select o.* into v_parent from public.station_operations o
  where o.id = p_parent_operation_id and o.farm_id = p_farm_id
    and o.station_id = p_station_id for update;
  if not found then raise exception 'parent_station_operation_not_found' using errcode = 'P0002'; end if;
  if v_parent.status <> 'interrupted' or v_parent.remaining_duration_seconds <= 0 then
    raise exception 'station_operation_not_resumable' using errcode = '55000';
  end if;

  if v_parent.schedule_id is not null then
    select s.* into v_schedule from public.irrigation_schedules s
    where s.id = v_parent.schedule_id and s.farm_id = p_farm_id for update;
    if not found or v_schedule.status <> 'paused'
       or v_schedule.field_id <> p_field_id
       or v_schedule.remaining_duration_seconds <> v_parent.remaining_duration_seconds then
      raise exception 'paused_schedule_not_resumable_or_remaining_time_mismatch'
        using errcode = '55000';
    end if;
  end if;

  perform public.assert_irrigation_schedule_assignment(
    p_farm_id, p_station_id, p_field_id, v_now
  );

  select r.controller_device_id, r.pump_actuator_id
    into v_controller_id, v_actuator_id
  from public.assert_station_manual_start_ready(
    p_farm_id, p_station_id, p_field_id, v_parent.remaining_duration_seconds
  ) r;

  select j.* into v_junction
  from public.station_field_junctions j
  where j.id = p_junction_id and j.farm_id = p_farm_id
    and j.station_id = p_station_id and j.field_id = p_field_id
  for share;
  if not found or v_junction.retired_at is not null
     or v_junction.reported_status <> 'on' then
    raise exception 'resume_destination_junction_must_be_active_and_reported_on'
      using errcode = '23514';
  end if;

  v_deadline := v_now + pg_catalog.make_interval(
    secs => v_parent.remaining_duration_seconds
  );

  insert into public.station_operations (
    farm_id, station_id, schedule_id, schedule_version_id,
    resumed_from_operation_id, source, status, requested_by_user_id,
    controller_device_id, auto_restart_after_power_loss,
    requested_duration_seconds, remaining_duration_seconds,
    stop_deadline_at, idempotency_key
  ) values (
    p_farm_id, p_station_id, v_parent.schedule_id, v_parent.schedule_version_id,
    v_parent.id, 'manual_resume', 'starting', v_actor,
    v_controller_id, v_parent.auto_restart_after_power_loss,
    v_parent.remaining_duration_seconds, v_parent.remaining_duration_seconds,
    v_deadline, p_idempotency_key
  ) returning id into v_operation_id;

  insert into public.routing_acknowledgements (
    farm_id, station_id, target_field_id, operation_id,
    acknowledgement_type, destination_path_confirmed_open,
    previous_path_confirmed_closed, acknowledged_by, note,
    junction_id, junction_reported_status_at_ack, junction_updated_at_at_ack,
    idempotency_key
  ) values (
    p_farm_id, p_station_id, p_field_id, v_operation_id,
    'manual_start', true, false, v_actor, pg_catalog.btrim(p_reason),
    v_junction.id, v_junction.reported_status, v_junction.updated_at,
    p_idempotency_key
  );

  select coalesce(pg_catalog.max(c.sequence_no), 0) + 1
    into v_sequence
  from public.device_commands c
  where c.farm_id = p_farm_id and c.station_id = p_station_id;

  insert into public.device_commands (
    farm_id, station_id, device_id, actuator_id, operation_id,
    command_type, sequence_no, idempotency_key, status, source,
    requested_by_user_id, payload, requested_at, not_before, expires_at
  ) values (
    p_farm_id, p_station_id, v_controller_id, v_actuator_id, v_operation_id,
    'pump_start', v_sequence, v_command_key, 'queued', 'user',
    v_actor, pg_catalog.jsonb_build_object(
      'resumed_from_operation_id', v_parent.id,
      'stop_deadline_at', v_deadline
    ), v_now, v_now, v_deadline
  ) returning id into v_command_id;

  insert into public.device_command_events (
    farm_id, station_id, command_id, event_type, previous_status,
    new_status, actor_type, actor_user_id, reason, occurred_at
  ) values (
    p_farm_id, p_station_id, v_command_id, 'queued', null,
    'queued', 'user', v_actor, pg_catalog.btrim(p_reason), v_now
  );

  insert into public.station_operation_history (
    farm_id, station_id, operation_id, event_type, previous_status,
    new_status, actor_type, actor_user_id, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_station_id, v_operation_id, 'resume_requested', null,
    'starting', 'user', v_actor, pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object(
      'parent_operation_id', v_parent.id,
      'command_id', v_command_id
    ), v_now
  );

  if v_parent.schedule_id is not null then
    -- A resumed scheduled session receives a fresh execution window beginning
    -- now, while the operation retains its original schedule-version lineage.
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
        updated_by = v_actor
    where id = v_schedule.id and farm_id = p_farm_id;

    insert into public.irrigation_schedule_versions (
      farm_id, schedule_id, version, station_id, field_id, scheduled_at,
      planned_duration_seconds, auto_restart_after_power_loss, changed_by, change_reason
    ) values (
      p_farm_id, v_schedule.id, v_new_schedule_version,
      v_schedule.station_id, v_schedule.field_id, v_now,
      v_parent.remaining_duration_seconds,
      v_parent.auto_restart_after_power_loss, v_actor, pg_catalog.btrim(p_reason)
    ) returning id into v_new_schedule_version_id;

    insert into public.irrigation_schedule_history (
      farm_id, schedule_id, schedule_version_id, event_type,
      previous_status, new_status, actor_type, actor_user_id, reason, metadata
    ) values (
      p_farm_id, v_schedule.id, v_new_schedule_version_id,
      'resume_requested', 'paused', 'starting', 'user', v_actor,
      pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object(
        'parent_operation_id', v_parent.id,
        'operation_id', v_operation_id,
        'previous_version', v_schedule.version,
        'new_version', v_new_schedule_version
      )
    );
  end if;

  insert into public.station_operation_action_requests (
    farm_id, actor_user_id, station_id, idempotency_key, action_type, operation_id
  ) values (
    p_farm_id, v_actor, p_station_id, p_idempotency_key, 'manual_resume', v_operation_id
  );

  return v_operation_id;
end;
$function$;

revoke all on function public.resume_station_operation(uuid, uuid, uuid, uuid, uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.resume_station_operation(uuid, uuid, uuid, uuid, uuid, text, uuid)
  to authenticated;

create function public.switch_operation_field(
  p_farm_id uuid,
  p_station_id uuid,
  p_operation_id uuid,
  p_destination_field_id uuid,
  p_destination_junction_id uuid,
  p_previous_junction_id uuid,
  p_reason text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_operation public.station_operations%rowtype;
  v_previous_segment public.field_irrigation_segments%rowtype;
  v_destination_junction public.station_field_junctions%rowtype;
  v_previous_junction public.station_field_junctions%rowtype;
  v_existing public.station_operation_action_requests%rowtype;
  v_ack_id uuid;
  v_now timestamptz := pg_catalog.now();
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_station_id is null or p_operation_id is null
     or p_destination_field_id is null or p_destination_junction_id is null
     or p_previous_junction_id is null or p_destination_junction_id = p_previous_junction_id
     or p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_operation_field_switch_request' using errcode = '22023';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null for update;
  if not found then raise exception 'farm_not_found_or_archived' using errcode = 'P0002'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;
  perform 1 from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id
    and ps.archived_at is null for update;
  if not found then raise exception 'station_not_found_or_archived' using errcode = 'P0002'; end if;

  select r.* into v_existing from public.station_operation_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor
    and r.idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing.action_type <> 'field_switch'
       or v_existing.station_id <> p_station_id
       or v_existing.operation_id <> p_operation_id then
      raise exception 'idempotency_key_reused_for_different_operation_action'
        using errcode = '23505';
    end if;
    select ra.id into v_ack_id from public.routing_acknowledgements ra
    where ra.farm_id = p_farm_id and ra.operation_id = p_operation_id
      and ra.idempotency_key = p_idempotency_key;
    return v_ack_id;
  end if;

  select o.* into v_operation from public.station_operations o
  where o.id = p_operation_id and o.farm_id = p_farm_id
    and o.station_id = p_station_id for update;
  if not found or v_operation.status <> 'running' then
    raise exception 'field_switch_requires_confirmed_running_operation'
      using errcode = '55000';
  end if;

  perform public.assert_irrigation_schedule_assignment(
    p_farm_id, p_station_id, p_destination_field_id, v_now
  );

  select s.* into v_previous_segment
  from public.field_irrigation_segments s
  where s.farm_id = p_farm_id and s.station_id = p_station_id
    and s.operation_id = p_operation_id and s.ended_at is null
  for update;
  if not found then raise exception 'open_field_segment_not_found' using errcode = 'P0002'; end if;
  if v_previous_segment.field_id = p_destination_field_id then
    raise exception 'field_switch_destination_is_already_active' using errcode = '22023';
  end if;

  perform 1 from public.station_field_junctions j
  where j.id in (p_destination_junction_id, p_previous_junction_id)
    and j.farm_id = p_farm_id and j.station_id = p_station_id
  order by j.id for update;

  select j.* into v_destination_junction
  from public.station_field_junctions j
  where j.id = p_destination_junction_id and j.farm_id = p_farm_id
    and j.station_id = p_station_id and j.field_id = p_destination_field_id;
  if not found or v_destination_junction.retired_at is not null
     or v_destination_junction.reported_status <> 'on' then
    raise exception 'destination_junction_must_be_active_and_reported_on'
      using errcode = '23514';
  end if;

  select j.* into v_previous_junction
  from public.station_field_junctions j
  where j.id = p_previous_junction_id and j.farm_id = p_farm_id
    and j.station_id = p_station_id and j.field_id = v_previous_segment.field_id;
  if not found or v_previous_junction.retired_at is not null
     or v_previous_junction.reported_status <> 'off' then
    raise exception 'previous_junction_must_be_active_and_reported_off'
      using errcode = '23514';
  end if;

  insert into public.routing_acknowledgements (
    farm_id, station_id, target_field_id, previous_field_id, operation_id,
    acknowledgement_type, destination_path_confirmed_open,
    previous_path_confirmed_closed, acknowledged_by, note,
    junction_id, junction_reported_status_at_ack, junction_updated_at_at_ack,
    previous_junction_id, previous_junction_reported_status_at_ack,
    previous_junction_updated_at_at_ack, idempotency_key
  ) values (
    p_farm_id, p_station_id, p_destination_field_id, v_previous_segment.field_id,
    p_operation_id, 'field_switch', true, true, v_actor, pg_catalog.btrim(p_reason),
    v_destination_junction.id, v_destination_junction.reported_status,
    v_destination_junction.updated_at, v_previous_junction.id,
    v_previous_junction.reported_status, v_previous_junction.updated_at,
    p_idempotency_key
  ) returning id into v_ack_id;

  update public.field_irrigation_segments
  set end_source = 'user', end_reason = pg_catalog.btrim(p_reason),
      ended_at = v_now, end_received_at = v_now, ended_by_user_id = v_actor
  where id = v_previous_segment.id;

  insert into public.field_irrigation_segments (
    farm_id, station_id, operation_id, field_id,
    routing_acknowledgement_id, start_source, start_reason,
    started_at, started_by_user_id
  ) values (
    p_farm_id, p_station_id, p_operation_id, p_destination_field_id,
    v_ack_id, 'field_switch', pg_catalog.btrim(p_reason),
    v_now, v_actor
  );

  insert into public.station_operation_history (
    farm_id, station_id, operation_id, event_type, previous_status,
    new_status, actor_type, actor_user_id, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_station_id, p_operation_id, 'field_switched',
    'running', 'running', 'user', v_actor, pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object(
      'previous_field_id', v_previous_segment.field_id,
      'destination_field_id', p_destination_field_id,
      'routing_acknowledgement_id', v_ack_id
    ), v_now
  );

  insert into public.station_operation_action_requests (
    farm_id, actor_user_id, station_id, idempotency_key, action_type, operation_id
  ) values (
    p_farm_id, v_actor, p_station_id, p_idempotency_key, 'field_switch', p_operation_id
  );

  return v_ack_id;
end;
$$;

revoke all on function public.switch_operation_field(uuid, uuid, uuid, uuid, uuid, uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.switch_operation_field(uuid, uuid, uuid, uuid, uuid, uuid, text, uuid)
  to authenticated;


-- Schedule writes cannot bypass the active-operation conflict decision.
create function public.guard_schedule_active_operation_conflict()
returns trigger
language plpgsql
security definer
set search_path = ''
as $schedule_guard$
declare
  v_operation public.station_operations%rowtype;
  v_schedule_end timestamptz;
begin
  if tg_op = 'UPDATE'
     and new.station_id is not distinct from old.station_id
     and new.scheduled_at is not distinct from old.scheduled_at
     and new.planned_duration_seconds is not distinct from old.planned_duration_seconds then
    return new;
  end if;

  perform 1 from public.pump_stations ps
  where ps.id = new.station_id and ps.farm_id = new.farm_id
  for update;
  if not found then
    raise exception 'schedule_station_not_found' using errcode = '23503';
  end if;

  v_schedule_end := new.scheduled_at
    + pg_catalog.make_interval(secs => new.planned_duration_seconds);

  select o.* into v_operation
  from public.station_operations o
  where o.farm_id = new.farm_id
    and o.station_id = new.station_id
    and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
    and o.schedule_id is distinct from new.id
    and o.stop_deadline_at > new.scheduled_at
    and v_schedule_end > pg_catalog.now()
  order by o.created_at desc
  limit 1
  for update;

  if found then
    raise exception 'schedule_conflicts_with_active_station_operation'
      using errcode = '23P01';
  end if;

  return new;
end;
$schedule_guard$;

revoke all on function public.guard_schedule_active_operation_conflict()
  from public, anon, authenticated, service_role;

create trigger irrigation_schedules_guard_active_operation_conflict
before insert or update on public.irrigation_schedules
for each row execute function public.guard_schedule_active_operation_conflict();

-- Explicitly resolve an overlapping manual/scheduled operation before a new
-- schedule can be committed. The stop request and schedule insert share one
-- transaction and one client idempotency key.
create function public.create_irrigation_schedule_with_operation_resolution(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_scheduled_at timestamptz,
  p_planned_duration_seconds integer,
  p_auto_restart_after_power_loss boolean,
  p_reason text,
  p_idempotency_key uuid,
  p_operation_resolution text default 'none'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $schedule_create$
declare
  v_actor uuid := auth.uid();
  v_farm_archived_at timestamptz;
  v_station_archived_at timestamptz;
  v_existing public.irrigation_schedule_action_requests%rowtype;
  v_operation public.station_operations%rowtype;
  v_schedule_end timestamptz;
  v_execute_at timestamptz;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_station_id is null or p_field_id is null
     or p_scheduled_at is null or p_planned_duration_seconds is null
     or p_planned_duration_seconds <= 0
     or p_auto_restart_after_power_loss is null
     or p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null
     or p_operation_resolution is null
     or p_operation_resolution not in ('none', 'stop_now', 'stop_at_schedule_start') then
    raise exception 'invalid_schedule_operation_resolution_request' using errcode = '22023';
  end if;

  select f.archived_at into v_farm_archived_at
  from public.farms f where f.id = p_farm_id for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_farm_archived_at is not null then raise exception 'farm_archived' using errcode = '55000'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.schedules.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select ps.archived_at into v_station_archived_at
  from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id for update;
  if not found then raise exception 'station_not_found' using errcode = 'P0002'; end if;
  if v_station_archived_at is not null then raise exception 'station_archived' using errcode = '55000'; end if;

  select r.* into v_existing
  from public.irrigation_schedule_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor
    and r.idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing.action_type <> 'create' or v_existing.schedule_id is null
       or v_existing.result_id is distinct from v_existing.schedule_id then
      raise exception 'idempotency_key_reused_for_different_schedule_action'
        using errcode = '23505';
    end if;
    return v_existing.result_id;
  end if;

  v_schedule_end := p_scheduled_at
    + pg_catalog.make_interval(secs => p_planned_duration_seconds);

  select o.* into v_operation
  from public.station_operations o
  where o.farm_id = p_farm_id and o.station_id = p_station_id
    and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
    and o.stop_deadline_at > p_scheduled_at
    and v_schedule_end > pg_catalog.now()
  order by o.created_at desc
  limit 1
  for update;

  if found then
    if p_operation_resolution = 'none' then
      raise exception 'active_operation_conflict_confirmation_required'
        using errcode = 'P0001';
    end if;
    if p_operation_resolution = 'stop_at_schedule_start'
       and v_operation.status <> 'running' then
      raise exception 'deferred_schedule_boundary_stop_requires_confirmed_running_operation'
        using errcode = '55000';
    end if;

    v_execute_at := case
      when p_operation_resolution = 'stop_now' then null
      else p_scheduled_at
    end;

    perform public.request_station_operation_stop(
      p_farm_id, p_station_id, v_operation.id,
      'schedule_replacement', v_execute_at,
      p_reason, p_idempotency_key
    );

    insert into public.station_operation_history (
      farm_id, station_id, operation_id, event_type, previous_status,
      new_status, actor_type, actor_user_id, reason, metadata, occurred_at
    )
    select p_farm_id, p_station_id, v_operation.id,
      'schedule_replacement_resolution_selected',
      v_operation.status, o.status, 'user', v_actor, pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object(
        'resolution', p_operation_resolution,
        'scheduled_at', p_scheduled_at
      ), pg_catalog.now()
    from public.station_operations o
    where o.id = v_operation.id;
  elsif p_operation_resolution <> 'none' then
    raise exception 'operation_resolution_not_needed'
      using errcode = '22023';
  end if;

  return public.create_irrigation_schedule(
    p_farm_id, p_station_id, p_field_id, p_scheduled_at,
    p_planned_duration_seconds, p_auto_restart_after_power_loss,
    p_reason, p_idempotency_key
  );
end;
$schedule_create$;

revoke all on function public.create_irrigation_schedule_with_operation_resolution(
  uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid, text
) from public, anon, authenticated, service_role;
grant execute on function public.create_irrigation_schedule_with_operation_resolution(
  uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid, text
) to authenticated;

create function public.edit_irrigation_schedule_with_operation_resolution(
  p_farm_id uuid,
  p_schedule_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_scheduled_at timestamptz,
  p_planned_duration_seconds integer,
  p_auto_restart_after_power_loss boolean,
  p_reason text,
  p_idempotency_key uuid,
  p_operation_resolution text default 'none'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $schedule_edit$
declare
  v_actor uuid := auth.uid();
  v_farm_archived_at timestamptz;
  v_station_archived_at timestamptz;
  v_previous_station_id uuid;
  v_existing public.irrigation_schedule_action_requests%rowtype;
  v_operation public.station_operations%rowtype;
  v_schedule_end timestamptz;
  v_execute_at timestamptz;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_schedule_id is null or p_station_id is null or p_field_id is null
     or p_scheduled_at is null or p_planned_duration_seconds is null
     or p_planned_duration_seconds <= 0 or p_auto_restart_after_power_loss is null
     or p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null or p_operation_resolution is null
     or p_operation_resolution not in ('none', 'stop_now', 'stop_at_schedule_start') then
    raise exception 'invalid_schedule_operation_resolution_request' using errcode = '22023';
  end if;

  select f.archived_at into v_farm_archived_at
  from public.farms f where f.id = p_farm_id for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_farm_archived_at is not null then raise exception 'farm_archived' using errcode = '55000'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.schedules.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select s.station_id into v_previous_station_id
  from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id;
  if not found then raise exception 'schedule_not_found' using errcode = 'P0002'; end if;

  perform 1 from public.pump_stations ps
  where ps.farm_id = p_farm_id and ps.id in (v_previous_station_id, p_station_id)
  order by ps.id for update;

  select ps.archived_at into v_station_archived_at
  from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id;
  if not found then raise exception 'station_not_found' using errcode = 'P0002'; end if;
  if v_station_archived_at is not null then raise exception 'station_archived' using errcode = '55000'; end if;

  select r.* into v_existing
  from public.irrigation_schedule_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor
    and r.idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing.action_type <> 'edit' or v_existing.schedule_id <> p_schedule_id
       or v_existing.result_id is distinct from p_schedule_id then
      raise exception 'idempotency_key_reused_for_different_schedule_action'
        using errcode = '23505';
    end if;
    return v_existing.result_id;
  end if;

  v_schedule_end := p_scheduled_at
    + pg_catalog.make_interval(secs => p_planned_duration_seconds);

  select o.* into v_operation
  from public.station_operations o
  where o.farm_id = p_farm_id and o.station_id = p_station_id
    and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
    and o.stop_deadline_at > p_scheduled_at
    and v_schedule_end > pg_catalog.now()
  order by o.created_at desc
  limit 1
  for update;

  if found then
    if p_operation_resolution = 'none' then
      raise exception 'active_operation_conflict_confirmation_required'
        using errcode = 'P0001';
    end if;
    if p_operation_resolution = 'stop_at_schedule_start'
       and v_operation.status <> 'running' then
      raise exception 'deferred_schedule_boundary_stop_requires_confirmed_running_operation'
        using errcode = '55000';
    end if;

    v_execute_at := case
      when p_operation_resolution = 'stop_now' then null
      else p_scheduled_at
    end;

    perform public.request_station_operation_stop(
      p_farm_id, p_station_id, v_operation.id,
      'schedule_replacement', v_execute_at,
      p_reason, p_idempotency_key
    );

    insert into public.station_operation_history (
      farm_id, station_id, operation_id, event_type, previous_status,
      new_status, actor_type, actor_user_id, reason, metadata, occurred_at
    )
    select p_farm_id, p_station_id, v_operation.id,
      'schedule_replacement_resolution_selected',
      v_operation.status, o.status, 'user', v_actor, pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object(
        'resolution', p_operation_resolution,
        'scheduled_at', p_scheduled_at
      ), pg_catalog.now()
    from public.station_operations o
    where o.id = v_operation.id;
  elsif p_operation_resolution <> 'none' then
    raise exception 'operation_resolution_not_needed'
      using errcode = '22023';
  end if;

  return public.edit_irrigation_schedule(
    p_farm_id, p_schedule_id, p_station_id, p_field_id, p_scheduled_at,
    p_planned_duration_seconds, p_auto_restart_after_power_loss,
    p_reason, p_idempotency_key
  );
end;
$schedule_edit$;

revoke all on function public.edit_irrigation_schedule_with_operation_resolution(
  uuid, uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid, text
) from public, anon, authenticated, service_role;
grant execute on function public.edit_irrigation_schedule_with_operation_resolution(
  uuid, uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid, text
) to authenticated;


-- Extend a running session only after explicitly resolving every overlapping
-- upcoming schedule. Displaced schedules require user-supplied new start times.
create function public.extend_station_operation(
  p_farm_id uuid,
  p_station_id uuid,
  p_operation_id uuid,
  p_additional_seconds integer,
  p_conflict_resolution text,
  p_displaced_schedule_times jsonb,
  p_reason text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $operation_extension$
declare
  v_actor uuid := auth.uid();
  v_operation public.station_operations%rowtype;
  v_safety public.station_safety_settings%rowtype;
  v_power public.station_power_state%rowtype;
  v_device_state public.device_state%rowtype;
  v_actuator_state public.actuator_state%rowtype;
  v_actuator_id uuid;
  v_current_schedule public.irrigation_schedules%rowtype;
  v_displaced_schedule public.irrigation_schedules%rowtype;
  v_existing public.station_operation_action_requests%rowtype;
  v_item record;
  v_conflict_ids uuid[];
  v_conflict_count integer := 0;
  v_requested_count integer := 0;
  v_requested_unique integer := 0;
  v_original_states jsonb;
  v_original_status text;
  v_original_hold_reason text;
  v_original_held_at timestamptz;
  v_new_requested integer;
  v_new_remaining integer;
  v_new_deadline timestamptz;
  v_new_version integer;
  v_new_version_id uuid;
  v_current_version_id uuid;
  v_now timestamptz := pg_catalog.now();
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_station_id is null or p_operation_id is null
     or p_additional_seconds is null or p_additional_seconds <= 0
     or p_conflict_resolution is null
     or p_conflict_resolution not in ('none', 'keep_upcoming', 'prioritize_current')
     or p_displaced_schedule_times is null
     or pg_catalog.jsonb_typeof(p_displaced_schedule_times) <> 'array'
     or p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_station_operation_extension_request' using errcode = '22023';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null for update;
  if not found then raise exception 'farm_not_found_or_archived' using errcode = 'P0002'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;
  perform 1 from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id
    and ps.archived_at is null for update;
  if not found then raise exception 'station_not_found_or_archived' using errcode = 'P0002'; end if;

  select r.* into v_existing
  from public.station_operation_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor
    and r.idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing.action_type <> 'extension'
       or v_existing.station_id <> p_station_id
       or v_existing.operation_id <> p_operation_id then
      raise exception 'idempotency_key_reused_for_different_operation_action'
        using errcode = '23505';
    end if;
    return v_existing.operation_id;
  end if;

  select o.* into v_operation
  from public.station_operations o
  where o.id = p_operation_id and o.farm_id = p_farm_id
    and o.station_id = p_station_id for update;
  if not found then raise exception 'station_operation_not_found' using errcode = 'P0002'; end if;
  if v_operation.status <> 'running' or v_operation.stop_intent is not null
     or v_operation.stop_deadline_at <= v_now then
    raise exception 'only_a_confirmed_running_operation_can_be_extended'
      using errcode = '55000';
  end if;

  select ss.* into v_safety
  from public.station_safety_settings ss
  where ss.farm_id = p_farm_id and ss.station_id = p_station_id;
  if not found then raise exception 'station_safety_profile_missing' using errcode = '23514'; end if;

  select p.* into v_power
  from public.station_power_state p
  where p.farm_id = p_farm_id and p.station_id = p_station_id;
  if not found or v_power.mains_status <> 'available'
     or v_power.received_at is null
     or v_power.received_at < v_now - pg_catalog.make_interval(
       secs => v_safety.telemetry_max_age_seconds
     ) then
    raise exception 'mains_power_unavailable_or_stale' using errcode = '23514';
  end if;

  select ds.* into v_device_state
  from public.device_state ds
  where ds.farm_id = p_farm_id
    and ds.device_id = v_operation.controller_device_id;
  if not found or v_device_state.reported_health <> 'healthy'
     or v_device_state.last_received_at is null
     or v_device_state.last_received_at < v_now - pg_catalog.make_interval(
       secs => v_safety.telemetry_max_age_seconds
     ) then
    raise exception 'station_controller_unhealthy_or_stale' using errcode = '23514';
  end if;

  select a.id into v_actuator_id
  from public.actuators a
  where a.farm_id = p_farm_id and a.station_id = p_station_id
    and a.device_id = v_operation.controller_device_id
    and a.actuator_type = 'pump_relay'
    and a.enabled and a.retired_at is null;
  if not found then
    raise exception 'active_primary_pump_relay_missing' using errcode = '23514';
  end if;

  -- A reported relay output is a controller state signal, not independent
  -- proof of physical pump flow; it is only used as a freshness/interlock check.
  select ast.* into v_actuator_state
  from public.actuator_state ast
  where ast.farm_id = p_farm_id and ast.actuator_id = v_actuator_id;
  if not found or v_actuator_state.reported_state <> 'on'
     or v_actuator_state.evidence_type = 'none'
     or v_actuator_state.received_at is null
     or v_actuator_state.received_at < v_now - pg_catalog.make_interval(
       secs => v_safety.telemetry_max_age_seconds
     ) then
    raise exception 'pump_relay_not_reported_on_or_stale' using errcode = '23514';
  end if;

  v_new_requested := v_operation.requested_duration_seconds + p_additional_seconds;
  v_new_remaining := v_operation.remaining_duration_seconds + p_additional_seconds;
  v_new_deadline := v_operation.stop_deadline_at
    + pg_catalog.make_interval(secs => p_additional_seconds);

  if v_new_requested > v_safety.maximum_runtime_seconds then
    raise exception 'extended_runtime_exceeds_station_safety_limit'
      using errcode = '23514';
  end if;

  if v_operation.schedule_id is not null then
    select s.* into v_current_schedule
    from public.irrigation_schedules s
    where s.id = v_operation.schedule_id and s.farm_id = p_farm_id
    for update;
    if not found or v_current_schedule.status <> 'running'
       or v_current_schedule.station_id <> p_station_id
       or v_current_schedule.auto_restart_after_power_loss <> v_operation.auto_restart_after_power_loss
       or v_current_schedule.planned_duration_seconds <> v_operation.requested_duration_seconds
       or v_current_schedule.remaining_duration_seconds <> v_operation.remaining_duration_seconds then
      raise exception 'current_schedule_and_operation_duration_state_mismatch'
        using errcode = '55000';
    end if;
  end if;

  if exists (
    select 1 from public.irrigation_schedules s
    where s.farm_id = p_farm_id and s.station_id = p_station_id
      and s.id is distinct from v_operation.schedule_id
      and s.status in ('starting', 'running', 'cancelling')
      and pg_catalog.tstzrange(s.scheduled_at, s.scheduled_end_at, '[)')
          && pg_catalog.tstzrange(v_operation.stop_deadline_at, v_new_deadline, '[)')
  ) then
    raise exception 'extension_conflicts_with_noneditable_schedule'
      using errcode = '23P01';
  end if;

  select coalesce(pg_catalog.array_agg(s.id order by s.id), '{}'::uuid[])
    into v_conflict_ids
  from public.irrigation_schedules s
  where s.farm_id = p_farm_id and s.station_id = p_station_id
    and s.id is distinct from v_operation.schedule_id
    and s.status in ('pending', 'held')
    and pg_catalog.tstzrange(s.scheduled_at, s.scheduled_end_at, '[)')
        && pg_catalog.tstzrange(v_operation.stop_deadline_at, v_new_deadline, '[)');

  v_conflict_count := pg_catalog.cardinality(v_conflict_ids);

  if v_conflict_count = 0 then
    if p_conflict_resolution <> 'none'
       or pg_catalog.jsonb_array_length(p_displaced_schedule_times) <> 0 then
      raise exception 'extension_conflict_resolution_not_needed'
        using errcode = '22023';
    end if;
  elsif p_conflict_resolution = 'none' then
    raise exception 'extension_conflict_requires_user_resolution'
      using errcode = 'P0001';
  elsif p_conflict_resolution = 'keep_upcoming' then
    if pg_catalog.jsonb_array_length(p_displaced_schedule_times) <> 0 then
      raise exception 'keep_upcoming_must_not_include_displacement_times'
        using errcode = '22023';
    end if;

    insert into public.station_operation_history (
      farm_id, station_id, operation_id, event_type, previous_status,
      new_status, actor_type, actor_user_id, reason, metadata, occurred_at
    ) values (
      p_farm_id, p_station_id, p_operation_id,
      'extension_declined_to_preserve_upcoming_schedules',
      'running', 'running', 'user', v_actor, pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object(
        'additional_seconds_requested', p_additional_seconds,
        'preserved_schedule_ids', pg_catalog.to_jsonb(v_conflict_ids)
      ), v_now
    );

    insert into public.station_operation_action_requests (
      farm_id, actor_user_id, station_id, idempotency_key, action_type, operation_id
    ) values (
      p_farm_id, v_actor, p_station_id, p_idempotency_key, 'extension', p_operation_id
    );
    return p_operation_id;
  elsif p_conflict_resolution = 'prioritize_current' then
    if pg_catalog.jsonb_array_length(p_displaced_schedule_times) <> v_conflict_count then
      raise exception 'every_conflicting_schedule_requires_an_explicit_new_time'
        using errcode = '22023';
    end if;

    select count(*)::integer, count(distinct x.schedule_id)::integer
      into v_requested_count, v_requested_unique
    from pg_catalog.jsonb_to_recordset(p_displaced_schedule_times)
      as x(schedule_id uuid, scheduled_at timestamptz);

    if v_requested_count <> v_conflict_count
       or v_requested_unique <> v_conflict_count
       or exists (
         select 1 from pg_catalog.unnest(v_conflict_ids) as c(schedule_id)
         where not exists (
           select 1 from pg_catalog.jsonb_to_recordset(p_displaced_schedule_times)
             as x(schedule_id uuid, scheduled_at timestamptz)
           where x.schedule_id = c.schedule_id
         )
       )
       or exists (
         select 1 from pg_catalog.jsonb_to_recordset(p_displaced_schedule_times)
           as x(schedule_id uuid, scheduled_at timestamptz)
         where not (x.schedule_id = any(v_conflict_ids))
       ) then
      raise exception 'displaced_schedule_ids_must_match_all_conflicts_exactly'
        using errcode = '22023';
    end if;

    if exists (
      with moved as (
        select x.schedule_id, x.scheduled_at,
          s.planned_duration_seconds,
          x.scheduled_at + pg_catalog.make_interval(secs => s.planned_duration_seconds) as new_end
        from pg_catalog.jsonb_to_recordset(p_displaced_schedule_times)
          as x(schedule_id uuid, scheduled_at timestamptz)
        join public.irrigation_schedules s
          on s.id = x.schedule_id and s.farm_id = p_farm_id
      )
      select 1 from moved m
      where m.scheduled_at is null or m.scheduled_at < v_new_deadline
    ) then
      raise exception 'displaced_schedules_must_start_after_extended_operation_deadline'
        using errcode = '23514';
    end if;

    if exists (
      with moved as (
        select x.schedule_id, x.scheduled_at,
          s.planned_duration_seconds,
          x.scheduled_at + pg_catalog.make_interval(secs => s.planned_duration_seconds) as new_end
        from pg_catalog.jsonb_to_recordset(p_displaced_schedule_times)
          as x(schedule_id uuid, scheduled_at timestamptz)
        join public.irrigation_schedules s
          on s.id = x.schedule_id and s.farm_id = p_farm_id
      )
      select 1 from moved a
      join moved b on a.schedule_id < b.schedule_id
      where pg_catalog.tstzrange(a.scheduled_at, a.new_end, '[)')
        && pg_catalog.tstzrange(b.scheduled_at, b.new_end, '[)')
    ) then
      raise exception 'displaced_schedules_overlap_each_other'
        using errcode = '23P01';
    end if;

    if exists (
      with moved as (
        select x.schedule_id, x.scheduled_at,
          s.planned_duration_seconds,
          x.scheduled_at + pg_catalog.make_interval(secs => s.planned_duration_seconds) as new_end
        from pg_catalog.jsonb_to_recordset(p_displaced_schedule_times)
          as x(schedule_id uuid, scheduled_at timestamptz)
        join public.irrigation_schedules s
          on s.id = x.schedule_id and s.farm_id = p_farm_id
      )
      select 1 from moved m
      join public.irrigation_schedules other
        on other.farm_id = p_farm_id and other.station_id = p_station_id
       and other.id <> all(v_conflict_ids)
       and other.id is distinct from v_operation.schedule_id
       and other.status in ('pending', 'held', 'starting', 'running', 'cancelling')
       and pg_catalog.tstzrange(m.scheduled_at, m.new_end, '[)')
         && pg_catalog.tstzrange(other.scheduled_at, other.scheduled_end_at, '[)')
    ) then
      raise exception 'displaced_schedule_time_conflicts_with_another_schedule'
        using errcode = '23P01';
    end if;

    for v_item in
      select x.schedule_id, x.scheduled_at
      from pg_catalog.jsonb_to_recordset(p_displaced_schedule_times)
        as x(schedule_id uuid, scheduled_at timestamptz)
      order by x.schedule_id
    loop
      select s.* into v_displaced_schedule
      from public.irrigation_schedules s
      where s.id = v_item.schedule_id and s.farm_id = p_farm_id
        and s.station_id = p_station_id and s.status in ('pending', 'held')
      for update;
      if not found then
        raise exception 'displaced_schedule_changed_during_extension'
          using errcode = '40001';
      end if;
      perform public.assert_irrigation_schedule_assignment(
        p_farm_id, p_station_id, v_displaced_schedule.field_id, v_item.scheduled_at
      );
    end loop;

    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', s.id, 'status', s.status,
      'hold_reason', s.hold_reason, 'held_at', s.held_at
    ))
    into v_original_states
    from public.irrigation_schedules s
    where s.id = any(v_conflict_ids) and s.farm_id = p_farm_id;

    update public.irrigation_schedules
    set status = 'held',
        hold_reason = 'temporarily_rescheduling_for_operation_extension',
        held_at = v_now,
        updated_by = v_actor
    where id = any(v_conflict_ids) and farm_id = p_farm_id
      and status = 'pending';

    for v_item in
      select x.schedule_id, x.scheduled_at
      from pg_catalog.jsonb_to_recordset(p_displaced_schedule_times)
        as x(schedule_id uuid, scheduled_at timestamptz)
      order by x.schedule_id
    loop
      select s.* into v_displaced_schedule
      from public.irrigation_schedules s
      where s.id = v_item.schedule_id and s.farm_id = p_farm_id
      for update;

      select e.value->>'status', e.value->>'hold_reason',
        nullif(e.value->>'held_at', '')::timestamptz
      into v_original_status, v_original_hold_reason, v_original_held_at
      from pg_catalog.jsonb_array_elements(v_original_states) as e(value)
      where e.value->>'id' = v_item.schedule_id::text;

      v_new_version := v_displaced_schedule.version + 1;
      update public.irrigation_schedules
      set scheduled_at = v_item.scheduled_at,
          status = v_original_status,
          version = v_new_version,
          hold_reason = v_original_hold_reason,
          held_at = v_original_held_at,
          claim_token = null,
          claimed_at = null,
          claim_expires_at = null,
          updated_by = v_actor
      where id = v_displaced_schedule.id and farm_id = p_farm_id;

      insert into public.irrigation_schedule_versions (
        farm_id, schedule_id, version, station_id, field_id, scheduled_at,
        planned_duration_seconds, auto_restart_after_power_loss, changed_by, change_reason
      ) values (
        p_farm_id, v_displaced_schedule.id, v_new_version,
        v_displaced_schedule.station_id, v_displaced_schedule.field_id,
        v_item.scheduled_at, v_displaced_schedule.planned_duration_seconds,
        v_displaced_schedule.auto_restart_after_power_loss,
        v_actor, pg_catalog.btrim(p_reason)
      ) returning id into v_new_version_id;

      insert into public.irrigation_schedule_history (
        farm_id, schedule_id, schedule_version_id, event_type,
        previous_status, new_status, actor_type, actor_user_id, reason, metadata
      ) values (
        p_farm_id, v_displaced_schedule.id, v_new_version_id,
        'rescheduled_for_operation_extension',
        v_original_status, v_original_status, 'user', v_actor,
        pg_catalog.btrim(p_reason),
        pg_catalog.jsonb_build_object(
          'operation_id', p_operation_id,
          'previous_scheduled_at', v_displaced_schedule.scheduled_at,
          'new_scheduled_at', v_item.scheduled_at,
          'previous_version', v_displaced_schedule.version,
          'new_version', v_new_version
        )
      );
    end loop;
  end if;

  if v_operation.schedule_id is not null then
    v_new_version := v_current_schedule.version + 1;
    update public.irrigation_schedules
    set planned_duration_seconds = v_current_schedule.planned_duration_seconds + p_additional_seconds,
        remaining_duration_seconds = v_current_schedule.remaining_duration_seconds + p_additional_seconds,
        version = v_new_version,
        updated_by = v_actor
    where id = v_current_schedule.id and farm_id = p_farm_id;

    insert into public.irrigation_schedule_versions (
      farm_id, schedule_id, version, station_id, field_id, scheduled_at,
      planned_duration_seconds, auto_restart_after_power_loss, changed_by, change_reason
    ) values (
      p_farm_id, v_current_schedule.id, v_new_version,
      v_current_schedule.station_id, v_current_schedule.field_id,
      v_current_schedule.scheduled_at,
      v_current_schedule.planned_duration_seconds + p_additional_seconds,
      v_current_schedule.auto_restart_after_power_loss,
      v_actor, pg_catalog.btrim(p_reason)
    ) returning id into v_current_version_id;

    insert into public.irrigation_schedule_history (
      farm_id, schedule_id, schedule_version_id, event_type,
      previous_status, new_status, actor_type, actor_user_id, reason, metadata
    ) values (
      p_farm_id, v_current_schedule.id, v_current_version_id,
      'extended', 'running', 'running', 'user', v_actor,
      pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object(
        'operation_id', p_operation_id,
        'additional_seconds', p_additional_seconds,
        'previous_version', v_current_schedule.version,
        'new_version', v_new_version
      )
    );
  end if;

  update public.station_operations
  set requested_duration_seconds = v_new_requested,
      remaining_duration_seconds = v_new_remaining,
      stop_deadline_at = v_new_deadline
  where id = p_operation_id and farm_id = p_farm_id;

  insert into public.station_operation_history (
    farm_id, station_id, operation_id, event_type, previous_status,
    new_status, actor_type, actor_user_id, reason, metadata, occurred_at
  ) values (
    p_farm_id, p_station_id, p_operation_id, 'extended',
    'running', 'running', 'user', v_actor, pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object(
      'additional_seconds', p_additional_seconds,
      'new_requested_duration_seconds', v_new_requested,
      'new_remaining_duration_seconds', v_new_remaining,
      'new_stop_deadline_at', v_new_deadline,
      'displaced_schedule_ids', to_jsonb(v_conflict_ids)
    ), v_now
  );

  insert into public.station_operation_action_requests (
    farm_id, actor_user_id, station_id, idempotency_key, action_type, operation_id
  ) values (
    p_farm_id, v_actor, p_station_id, p_idempotency_key, 'extension', p_operation_id
  );

  return p_operation_id;
end;
$operation_extension$;

revoke all on function public.extend_station_operation(
  uuid, uuid, uuid, integer, text, jsonb, text, uuid
) from public, anon, authenticated, service_role;
grant execute on function public.extend_station_operation(
  uuid, uuid, uuid, integer, text, jsonb, text, uuid
) to authenticated;

commit;
