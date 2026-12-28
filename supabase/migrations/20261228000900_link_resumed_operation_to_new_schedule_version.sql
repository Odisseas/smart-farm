-- Keep resumed scheduled operations linked to the new schedule version
-- created for their fresh, manually prepared execution window.
begin;

CREATE OR REPLACE FUNCTION public.resume_station_operation_with_preparation(p_farm_id uuid, p_station_id uuid, p_parent_operation_id uuid, p_field_id uuid, p_junction_ids uuid[], p_reason text, p_idempotency_key uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_parent public.station_operations%rowtype;
  v_schedule public.irrigation_schedules%rowtype;
  v_snapshot jsonb;
  v_preparation_id uuid;
  v_existing public.station_operation_action_requests%rowtype;
  v_existing_parent_id uuid;
  v_operation_id uuid;
  v_command_id uuid;
  v_command_key uuid := pg_catalog.gen_random_uuid();
  v_controller_id uuid;
  v_actuator_id uuid;
  v_sequence bigint;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_deadline timestamptz;
  v_new_schedule_version integer;
  v_new_schedule_version_id uuid;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_station_id is null or p_parent_operation_id is null
     or p_field_id is null or p_junction_ids is null
     or pg_catalog.cardinality(p_junction_ids) = 0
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

  v_snapshot := public.assert_field_preparation_snapshot(
    p_farm_id, p_station_id, p_field_id, p_junction_ids
  );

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
    v_controller_id, false,
    v_parent.remaining_duration_seconds, v_parent.remaining_duration_seconds,
    v_deadline, p_idempotency_key
  ) returning id into v_operation_id;

  insert into public.field_preparation_acknowledgements (
    farm_id, station_id, field_id, operation_id, acknowledgement_type,
    junction_ids, junction_snapshot, acknowledged_by, note, idempotency_key
  ) values (
    p_farm_id, p_station_id, p_field_id, v_operation_id, 'resume',
    (select pg_catalog.array_agg(x.id order by x.id)
       from (select distinct unnest(p_junction_ids) as id) x),
    v_snapshot, v_actor, pg_catalog.btrim(p_reason), p_idempotency_key
  ) returning id into v_preparation_id;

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
      'preparation_acknowledgement_id', v_preparation_id,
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
        auto_restart_after_power_loss = false,
        updated_by = v_actor
    where id = v_schedule.id and farm_id = p_farm_id;

    insert into public.irrigation_schedule_versions (
      farm_id, schedule_id, version, station_id, field_id, scheduled_at,
      planned_duration_seconds, auto_restart_after_power_loss, changed_by, change_reason
    ) values (
      p_farm_id, v_schedule.id, v_new_schedule_version,
      v_schedule.station_id, v_schedule.field_id, v_now,
      v_parent.remaining_duration_seconds,
      false, v_actor, pg_catalog.btrim(p_reason)
    ) returning id into v_new_schedule_version_id;

    update public.station_operations
    set schedule_version_id = v_new_schedule_version_id
    where id = v_operation_id and farm_id = p_farm_id;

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
$function$
;

commit;
