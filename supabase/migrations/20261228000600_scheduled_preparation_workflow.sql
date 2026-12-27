-- Require a per-schedule-version operator preparation acknowledgement and
-- validate the exact attachment snapshot both when claiming and starting.
begin;

CREATE OR REPLACE FUNCTION public.claim_due_irrigation_schedules(p_batch_size integer DEFAULT 10, p_claim_seconds integer DEFAULT 60)
 RETURNS TABLE(schedule_id uuid, claim_token uuid, claim_expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- Use wall-clock time: now() is fixed at transaction start and can leave
  -- due schedules invisible to a scheduler running in a long transaction.
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_candidate record;
  v_schedule public.irrigation_schedules%rowtype;
  v_reason text;
  v_telemetry_age integer;
  v_power public.station_power_state%rowtype;
  v_preparation public.field_preparation_acknowledgements%rowtype;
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
      select pa.* into v_preparation
      from public.field_preparation_acknowledgements pa
      join public.irrigation_schedule_versions sv
        on sv.id = pa.schedule_version_id
       and sv.farm_id = pa.farm_id
       and sv.schedule_id = pa.schedule_id
      where pa.farm_id = v_schedule.farm_id
        and pa.schedule_id = v_schedule.id
        and sv.version = v_schedule.version
        and pa.acknowledgement_type = 'scheduled_start';
      if not found then
        v_reason := 'field_preparation_acknowledgement_required';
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
      begin
        perform public.assert_field_preparation_snapshot(
          v_schedule.farm_id, v_schedule.station_id,
          v_schedule.field_id, v_preparation.junction_ids
        );
      exception when others then
        v_reason := 'field_preparation_snapshot_stale';
      end;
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
$function$


CREATE OR REPLACE FUNCTION public.start_claimed_irrigation_schedule(p_farm_id uuid, p_schedule_id uuid, p_claim_token uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_preparation public.field_preparation_acknowledgements%rowtype;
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
    select pa.* into v_preparation
    from public.field_preparation_acknowledgements pa
    where pa.farm_id = p_farm_id
      and pa.schedule_id = p_schedule_id
      and pa.schedule_version_id = v_schedule_version.id
      and pa.acknowledgement_type = 'scheduled_start';
    if not found then
      v_reason := 'field_preparation_acknowledgement_required';
    else
      begin
        perform public.assert_field_preparation_snapshot(
          p_farm_id, v_station_id, v_schedule.field_id, v_preparation.junction_ids
        );
      exception when others then
        v_reason := 'field_preparation_snapshot_stale';
      end;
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
      'preparation_acknowledgement_id', v_preparation.id,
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
      'preparation_acknowledgement_id', v_preparation.id
    ), v_now
  );

  return pg_catalog.jsonb_build_object(
    'decision', 'started',
    'schedule_id', p_schedule_id,
    'operation_id', v_operation_id,
    'command_id', v_command_id
  );
end;
$function$


CREATE OR REPLACE FUNCTION public.resolve_held_irrigation_schedule_with_preparation(p_farm_id uuid, p_schedule_id uuid, p_resolution text, p_new_scheduled_at timestamp with time zone, p_new_duration_seconds integer, p_auto_restart_after_power_loss boolean, p_junction_ids uuid[], p_reason text, p_idempotency_key uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_farm_archived_at timestamptz;
  v_schedule public.irrigation_schedules%rowtype;
  v_initial_station_id uuid;
  v_snapshot jsonb;
  v_version_id uuid;
  v_new_version integer;
  v_new_start timestamptz;
  v_new_duration integer;
  v_preparation_id uuid;
  v_existing public.irrigation_schedule_action_requests%rowtype;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_schedule_id is null
     or p_resolution is null or p_resolution not in ('start_now', 'reschedule', 'cancel')
     or p_reason is null or pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_held_schedule_resolution' using errcode = '22023';
  end if;

  select f.archived_at into v_farm_archived_at from public.farms f
  where f.id = p_farm_id for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_farm_archived_at is not null then raise exception 'farm_archived' using errcode = '55000'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.schedules.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select r.* into v_existing from public.irrigation_schedule_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor and r.idempotency_key = p_idempotency_key
  for update;
  if found then
    if v_existing.action_type <> 'resolve_held' or v_existing.schedule_id <> p_schedule_id then
      raise exception 'idempotency_key_reused_for_different_schedule_action' using errcode = '23505';
    end if;
    return v_existing.schedule_id;
  end if;

  select s.* into v_schedule from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id;
  if not found then raise exception 'schedule_not_found' using errcode = 'P0002'; end if;
  v_initial_station_id := v_schedule.station_id;

  perform 1 from public.pump_stations ps
  where ps.id = v_initial_station_id and ps.farm_id = p_farm_id
  for update;

  select s.* into v_schedule from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id
  for update;
  if v_schedule.station_id is distinct from v_initial_station_id then
    raise exception 'schedule_changed_during_resolution_retry' using errcode = '40001';
  end if;
  if v_schedule.status <> 'held' then
    raise exception 'schedule_is_not_held' using errcode = '55000';
  end if;

  if p_resolution = 'cancel' then
    update public.irrigation_schedules
    set status = 'cancelled', cancelled_at = pg_catalog.now(), cancelled_by = v_actor,
        cancellation_reason = pg_catalog.btrim(p_reason), hold_reason = null, held_at = null,
        claim_token = null, claimed_at = null, claim_expires_at = null, updated_by = v_actor
    where id = p_schedule_id and farm_id = p_farm_id;

    insert into public.irrigation_schedule_history (
      farm_id, schedule_id, schedule_version_id, event_type,
      previous_status, new_status, actor_type, actor_user_id, reason
    ) values (
      p_farm_id, p_schedule_id,
      (select sv.id from public.irrigation_schedule_versions sv where sv.schedule_id = p_schedule_id
       and sv.farm_id = p_farm_id and sv.version = v_schedule.version),
      'held_cancelled', 'held', 'cancelled', 'user', v_actor, pg_catalog.btrim(p_reason)
    );
  else
    if p_junction_ids is null or pg_catalog.cardinality(p_junction_ids) = 0 then
      raise exception 'field_preparation_valves_required' using errcode = '22023';
    end if;
    if p_resolution = 'start_now' then
      v_new_start := pg_catalog.clock_timestamp();
      v_new_duration := v_schedule.planned_duration_seconds;
    else
      if p_new_scheduled_at is null or p_new_duration_seconds is null or p_new_duration_seconds <= 0
         or p_auto_restart_after_power_loss is null then
        raise exception 'reschedule_requires_new_time_duration_and_restart_choice' using errcode = '22023';
      end if;
      v_new_start := p_new_scheduled_at;
      v_new_duration := p_new_duration_seconds;
    end if;
    if coalesce(p_auto_restart_after_power_loss, false) then
      raise exception 'automatic_recovery_requires_fresh_operator_preparation'
        using errcode = '23514';
    end if;

    perform public.assert_irrigation_schedule_assignment(
      p_farm_id, v_schedule.station_id, v_schedule.field_id, v_new_start
    );

    v_new_version := v_schedule.version + 1;
    update public.irrigation_schedules
    set scheduled_at = v_new_start,
        planned_duration_seconds = v_new_duration,
        remaining_duration_seconds = v_new_duration,
        auto_restart_after_power_loss = false,
        status = 'pending', version = v_new_version,
        hold_reason = null, held_at = null,
        claim_token = null, claimed_at = null, claim_expires_at = null,
        updated_by = v_actor
    where id = p_schedule_id and farm_id = p_farm_id;

    insert into public.irrigation_schedule_versions (
      farm_id, schedule_id, version, station_id, field_id, scheduled_at,
      planned_duration_seconds, auto_restart_after_power_loss, changed_by, change_reason
    ) values (
      p_farm_id, p_schedule_id, v_new_version, v_schedule.station_id, v_schedule.field_id,
      v_new_start, v_new_duration,
      false,
      v_actor, pg_catalog.btrim(p_reason)
    ) returning id into v_version_id;

    v_snapshot := public.assert_field_preparation_snapshot(
      p_farm_id, v_schedule.station_id, v_schedule.field_id, p_junction_ids
    );

    insert into public.field_preparation_acknowledgements (
      farm_id, station_id, field_id, schedule_id, schedule_version_id,
      acknowledgement_type, junction_ids, junction_snapshot,
      acknowledged_by, note
    ) values (
      p_farm_id, v_schedule.station_id, v_schedule.field_id, p_schedule_id, v_version_id,
      'scheduled_start',
      (select pg_catalog.array_agg(x.id order by x.id)
         from (select distinct unnest(p_junction_ids) as id) x),
      v_snapshot, v_actor, pg_catalog.btrim(p_reason)
    ) returning id into v_preparation_id;

    insert into public.irrigation_schedule_history (
      farm_id, schedule_id, schedule_version_id, event_type,
      previous_status, new_status, actor_type, actor_user_id, reason, metadata
    ) values (
      p_farm_id, p_schedule_id, v_version_id,
      case when p_resolution = 'start_now' then 'held_start_now' else 'held_rescheduled' end,
      'held', 'pending', 'user', v_actor, pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object('preparation_acknowledgement_id', v_preparation_id)
    );
  end if;

  insert into public.irrigation_schedule_action_requests (
    farm_id, actor_user_id, idempotency_key, action_type, schedule_id, result_id
  ) values (p_farm_id, v_actor, p_idempotency_key, 'resolve_held', p_schedule_id, p_schedule_id);

  return p_schedule_id;
end;
$function$


create or replace function public.acknowledge_scheduled_preparation(
  p_farm_id uuid,
  p_schedule_id uuid,
  p_junction_ids uuid[],
  p_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_schedule public.irrigation_schedules%rowtype;
  v_version_id uuid;
  v_existing public.field_preparation_acknowledgements%rowtype;
  v_snapshot jsonb;
  v_ids uuid[];
  v_ack_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_schedule_id is null
     or p_junction_ids is null or pg_catalog.cardinality(p_junction_ids) = 0
     or p_note is not null and pg_catalog.length(p_note) > 500 then
    raise exception 'invalid_scheduled_preparation_acknowledgement'
      using errcode = '22023';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  perform 1 from public.farms f
  where f.id = p_farm_id and f.archived_at is null for update;
  if not found then raise exception 'farm_not_found_or_archived' using errcode = 'P0002'; end if;

  select s.* into v_schedule
  from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id;
  if not found then raise exception 'schedule_not_found' using errcode = 'P0002'; end if;

  perform 1 from public.pump_stations ps
  where ps.id = v_schedule.station_id and ps.farm_id = p_farm_id
    and ps.archived_at is null for update;
  if not found then raise exception 'station_not_found_or_archived' using errcode = 'P0002'; end if;

  select s.* into v_schedule
  from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id
  for update;
  if v_schedule.status not in ('pending', 'held') then
    raise exception 'schedule_not_acknowledgeable_in_current_state'
      using errcode = '55000';
  end if;

  select sv.id into v_version_id
  from public.irrigation_schedule_versions sv
  where sv.farm_id = p_farm_id and sv.schedule_id = p_schedule_id
    and sv.version = v_schedule.version;
  if not found then raise exception 'schedule_version_not_found' using errcode = 'P0002'; end if;

  v_snapshot := public.assert_field_preparation_snapshot(
    p_farm_id, v_schedule.station_id, v_schedule.field_id, p_junction_ids
  );
  select pg_catalog.array_agg(x.id order by x.id)
    into v_ids
  from (select distinct unnest(p_junction_ids) as id) x;

  select a.* into v_existing
  from public.field_preparation_acknowledgements a
  where a.schedule_version_id = v_version_id
  for update;
  if found then
    if v_existing.junction_ids is distinct from v_ids
       or v_existing.junction_snapshot is distinct from v_snapshot then
      raise exception 'scheduled_preparation_snapshot_changed_create_a_new_schedule_version'
        using errcode = '23514';
    end if;
    return v_existing.id;
  end if;

  insert into public.field_preparation_acknowledgements (
    farm_id, station_id, field_id, schedule_id, schedule_version_id,
    acknowledgement_type, junction_ids, junction_snapshot,
    acknowledged_by, note
  ) values (
    p_farm_id, v_schedule.station_id, v_schedule.field_id, p_schedule_id, v_version_id,
    'scheduled_start', v_ids, v_snapshot, v_actor, p_note
  ) returning id into v_ack_id;

  insert into public.irrigation_schedule_history (
    farm_id, schedule_id, schedule_version_id, event_type,
    previous_status, new_status, actor_type, actor_user_id, reason, metadata
  ) values (
    p_farm_id, p_schedule_id, v_version_id, 'preparation_acknowledged',
    v_schedule.status, v_schedule.status, 'user', v_actor,
    'Operator acknowledged the attached manual valve preparation set',
    pg_catalog.jsonb_build_object(
      'preparation_acknowledgement_id', v_ack_id,
      'junction_ids', pg_catalog.to_jsonb(v_ids)
    )
  );

  return v_ack_id;
end;
$$;



create or replace function public.create_irrigation_schedule_with_preparation(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_scheduled_at timestamptz,
  p_planned_duration_seconds integer,
  p_auto_restart_after_power_loss boolean,
  p_reason text,
  p_idempotency_key uuid,
  p_junction_ids uuid[],
  p_operation_resolution text default 'none',
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_schedule_id uuid;
begin
  if coalesce(p_auto_restart_after_power_loss, false) then
    raise exception 'automatic_recovery_requires_fresh_operator_preparation'
      using errcode = '23514';
  end if;
  v_schedule_id := public.create_irrigation_schedule_with_operation_resolution(
    p_farm_id, p_station_id, p_field_id, p_scheduled_at,
    p_planned_duration_seconds, false, p_reason, p_idempotency_key,
    p_operation_resolution
  );
  perform public.acknowledge_scheduled_preparation(
    p_farm_id, v_schedule_id, p_junction_ids, p_note
  );
  return v_schedule_id;
end;
$$;

create or replace function public.edit_irrigation_schedule_with_preparation(
  p_farm_id uuid,
  p_schedule_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_scheduled_at timestamptz,
  p_planned_duration_seconds integer,
  p_auto_restart_after_power_loss boolean,
  p_reason text,
  p_idempotency_key uuid,
  p_junction_ids uuid[],
  p_operation_resolution text default 'none',
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_schedule_id uuid;
begin
  if coalesce(p_auto_restart_after_power_loss, false) then
    raise exception 'automatic_recovery_requires_fresh_operator_preparation'
      using errcode = '23514';
  end if;
  v_schedule_id := public.edit_irrigation_schedule_with_operation_resolution(
    p_farm_id, p_schedule_id, p_station_id, p_field_id, p_scheduled_at,
    p_planned_duration_seconds, false, p_reason, p_idempotency_key,
    p_operation_resolution
  );
  perform public.acknowledge_scheduled_preparation(
    p_farm_id, v_schedule_id, p_junction_ids, p_note
  );
  return v_schedule_id;
end;
$$;



revoke all on function public.acknowledge_scheduled_routing(uuid,uuid,uuid,text)
  from public, anon, authenticated;
revoke all on function public.create_irrigation_schedule(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid)
  from public, anon, authenticated;
revoke all on function public.create_irrigation_schedule_with_operation_resolution(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,text)
  from public, anon, authenticated;
revoke all on function public.create_irrigation_schedule_with_routing(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)
  from public, anon, authenticated;
revoke all on function public.edit_irrigation_schedule(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid)
  from public, anon, authenticated;
revoke all on function public.edit_irrigation_schedule_with_operation_resolution(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,text)
  from public, anon, authenticated;
revoke all on function public.edit_irrigation_schedule_with_routing(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)
  from public, anon, authenticated;
revoke all on function public.resolve_held_irrigation_schedule(uuid,uuid,text,timestamptz,integer,boolean,uuid,text,uuid)
  from public, anon, authenticated;

revoke all on function public.acknowledge_scheduled_preparation(uuid,uuid,uuid[],text)
  from public, anon, authenticated, service_role;
grant execute on function public.acknowledge_scheduled_preparation(uuid,uuid,uuid[],text)
  to authenticated;
revoke all on function public.create_irrigation_schedule_with_preparation(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_irrigation_schedule_with_preparation(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)
  to authenticated;
revoke all on function public.edit_irrigation_schedule_with_preparation(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.edit_irrigation_schedule_with_preparation(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)
  to authenticated;
revoke all on function public.resolve_held_irrigation_schedule_with_preparation(uuid,uuid,text,timestamptz,integer,boolean,uuid[],text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.resolve_held_irrigation_schedule_with_preparation(uuid,uuid,text,timestamptz,integer,boolean,uuid[],text,uuid)
  to authenticated;


commit;
