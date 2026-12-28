-- Use wall-clock time when superseding queued commands. Transaction-start
-- timestamps can predate commands created earlier in the same transaction.
begin;

CREATE OR REPLACE FUNCTION public.request_station_operation_stop(p_farm_id uuid, p_station_id uuid, p_operation_id uuid, p_action text, p_execute_at timestamp with time zone, p_reason text, p_idempotency_key uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_operation public.station_operations%rowtype;
  v_existing public.station_operation_action_requests%rowtype;
  v_command_id uuid;
  v_command_key uuid := pg_catalog.gen_random_uuid();
  v_sequence bigint;
  v_now timestamptz := pg_catalog.clock_timestamp();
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
$function$
;

commit;
