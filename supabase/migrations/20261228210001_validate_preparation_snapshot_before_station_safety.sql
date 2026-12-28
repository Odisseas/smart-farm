-- Reject stale physical-preparation snapshots before evaluating station safety readiness.
BEGIN;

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
        and pa.acknowledgement_type = 'scheduled_start'
      order by pa.acknowledged_at desc, pa.id desc
      limit 1;
      if not found then
        v_reason := 'field_preparation_acknowledgement_required';
      elsif v_preparation.acknowledged_at < v_now - pg_catalog.make_interval(secs => 120) then
        v_reason := 'field_preparation_acknowledgement_expired';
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
      begin
        perform public.assert_field_preparation_snapshot(
          v_schedule.farm_id, v_schedule.station_id,
          v_schedule.field_id, v_preparation.junction_ids
        );
      exception when others then
        v_reason := 'field_preparation_snapshot_stale';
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
$function$;


COMMIT;
