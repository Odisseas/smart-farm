-- Evidence reconciliation may create a field segment only when its operation
-- has a valid preparation snapshot (or a legacy routing record for an older
-- in-flight operation). Automatic power-loss restart is held for human review.
begin;

create or replace function public.reconcile_station_operation_from_actuator_evidence(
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
as $$
declare
  v_operation public.station_operations%rowtype;
  v_schedule public.irrigation_schedules%rowtype;
  v_ack public.routing_acknowledgements%rowtype;
  v_preparation public.field_preparation_acknowledgements%rowtype;
  v_field_id uuid;
  v_ack_id uuid;
  v_preparation_id uuid;
  v_started_by uuid;
  v_segment_source text;
  v_power_status text;
  v_reason_code text;
  v_end_reason text;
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
        perform public.queue_station_safety_stop(
          p_farm_id, p_station_id, v_operation.id,
          'safety_interlock',
          'Automatic recovery cannot reuse a previous manual preparation acknowledgement'
        );
        return pg_catalog.jsonb_build_object(
          'decision', 'state_uncertain',
          'reason', 'fresh_operator_preparation_required',
          'operation_id', v_operation.id
        );
      elsif v_operation.source = 'scheduled' then
        select a.* into v_preparation
        from public.field_preparation_acknowledgements a
        where a.farm_id = p_farm_id
          and a.acknowledgement_type = 'scheduled_start'
          and a.schedule_id = v_operation.schedule_id
          and a.schedule_version_id = v_operation.schedule_version_id
        order by a.acknowledged_at desc limit 1;

        if found then
          v_preparation_id := v_preparation.id;
          v_field_id := v_preparation.field_id;
          v_segment_source := 'scheduled';
        else
          select a.* into v_ack
          from public.routing_acknowledgements a
          where a.farm_id = p_farm_id
            and a.acknowledgement_type = 'scheduled_start'
            and a.schedule_id = v_operation.schedule_id
            and a.schedule_version_id = v_operation.schedule_version_id
          order by a.acknowledged_at desc limit 1;
          if not found then
            perform public.queue_station_safety_stop(
              p_farm_id, p_station_id, v_operation.id,
              'safety_interlock', 'Scheduled start has no occurrence preparation acknowledgement'
            );
            return pg_catalog.jsonb_build_object(
              'decision', 'state_uncertain',
              'reason', 'scheduled_preparation_acknowledgement_missing',
              'operation_id', v_operation.id
            );
          end if;
          v_ack_id := v_ack.id;
          v_field_id := v_ack.target_field_id;
          v_segment_source := 'scheduled';
        end if;
      elsif v_operation.source in ('manual', 'manual_resume') then
        select a.* into v_preparation
        from public.field_preparation_acknowledgements a
        where a.farm_id = p_farm_id
          and a.operation_id = v_operation.id
          and a.acknowledgement_type in ('manual_start', 'resume')
        order by a.acknowledged_at desc limit 1;

        if found then
          v_preparation_id := v_preparation.id;
          v_field_id := v_preparation.field_id;
          v_started_by := v_preparation.acknowledged_by;
          v_segment_source := case
            when v_preparation.acknowledgement_type = 'resume' then 'resume'
            else 'manual'
          end;
        else
          select a.* into v_ack
          from public.routing_acknowledgements a
          where a.farm_id = p_farm_id
            and a.acknowledgement_type = 'manual_start'
            and a.operation_id = v_operation.id
          order by a.acknowledged_at desc limit 1;
          if not found then
            perform public.queue_station_safety_stop(
              p_farm_id, p_station_id, v_operation.id,
              'safety_interlock', 'Manual start has no preparation acknowledgement'
            );
            return pg_catalog.jsonb_build_object(
              'decision', 'state_uncertain',
              'reason', 'manual_preparation_acknowledgement_missing',
              'operation_id', v_operation.id
            );
          end if;
          v_ack_id := v_ack.id;
          v_field_id := v_ack.target_field_id;
          v_started_by := v_ack.acknowledged_by;
          v_segment_source := case
            when v_operation.source = 'manual_resume' then 'resume' else 'manual'
          end;
        end if;
      else
        raise exception 'unsupported_operation_start_source' using errcode = '23514';
      end if;

      if v_preparation_id is not null then
        begin
          perform public.assert_field_preparation_snapshot(
            p_farm_id, p_station_id, v_field_id, v_preparation.junction_ids
          );
        exception when others then
          perform public.queue_station_safety_stop(
            p_farm_id, p_station_id, v_operation.id,
            'safety_interlock',
            'Field valve attachments changed or could not be verified before start confirmation'
          );
          return pg_catalog.jsonb_build_object(
            'decision', 'state_uncertain',
            'reason', 'field_preparation_snapshot_stale',
            'operation_id', v_operation.id,
            'preparation_acknowledgement_id', v_preparation_id
          );
        end;
      elsif not public.routing_acknowledgement_snapshot_is_current(
        p_farm_id, p_station_id, v_ack_id
      ) then
        perform public.queue_station_safety_stop(
          p_farm_id, p_station_id, v_operation.id,
          'safety_interlock', 'Legacy routing snapshot changed before start confirmation'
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
        routing_acknowledgement_id, preparation_acknowledgement_id,
        start_source, started_by_user_id, started_at, start_received_at
      ) values (
        p_farm_id, p_station_id, v_operation.id, v_field_id,
        v_ack_id, v_preparation_id, v_segment_source, v_started_by,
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
            'preparation_acknowledgement_id', v_preparation_id,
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
          'preparation_acknowledgement_id', v_preparation_id,
          'evidence_event_id', p_evidence_event_id
        ), v_now
      );

      return pg_catalog.jsonb_build_object(
        'decision', 'running',
        'operation_id', v_operation.id,
        'field_id', v_field_id,
        'preparation_acknowledgement_id', v_preparation_id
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
$$;

commit;
