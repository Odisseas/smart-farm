-- Starting or resuming irrigation requires fresh independent pump-OFF
-- feedback. Controller output reports are telemetry, not physical proof.
begin;

CREATE OR REPLACE FUNCTION public.assert_station_manual_start_ready(p_farm_id uuid, p_station_id uuid, p_field_id uuid, p_duration_seconds integer)
 RETURNS TABLE(controller_device_id uuid, pump_actuator_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
     or v_actuator_state.evidence_type <> 'independent_feedback'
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
$function$
;

comment on function public.assert_station_manual_start_ready(uuid,uuid,uuid,integer) is
  'Validates station safety settings and requires fresh independent feedback confirming the pump is OFF before manual start or resume.';

commit;
