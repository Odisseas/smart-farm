-- Switch manual irrigation to the static field/station connection and the
-- exact many-to-many valve attachment snapshot. The legacy single-valve RPC is
-- no longer an authenticated entry point.
begin;

create or replace function public.assert_irrigation_schedule_assignment(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_scheduled_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_station_id uuid;
begin
  if p_farm_id is null or p_station_id is null or p_field_id is null
     or p_scheduled_at is null then
    raise exception 'schedule_field_station_context_required'
      using errcode = '22023';
  end if;

  select f.station_id into v_station_id
  from public.fields f
  where f.id = p_field_id
    and f.farm_id = p_farm_id
    and f.archived_at is null;

  if not found or v_station_id is distinct from p_station_id then
    raise exception 'schedule_station_does_not_match_static_field_connection'
      using errcode = '23514';
  end if;
end;
$$;

revoke all on function public.assert_irrigation_schedule_assignment(uuid,uuid,uuid,timestamptz)
  from public, anon, authenticated, service_role;

create or replace function public.start_manual_irrigation(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_duration_seconds integer,
  p_auto_restart_after_power_loss boolean,
  p_junction_ids uuid[],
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
  v_farm_archived_at timestamptz;
  v_station_archived_at timestamptz;
  v_field_archived_at timestamptz;
  v_field_station_id uuid;
  v_existing public.station_operation_action_requests%rowtype;
  v_snapshot jsonb;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_deadline timestamptz;
  v_sequence bigint;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;

  if p_farm_id is null or p_station_id is null or p_field_id is null
     or p_duration_seconds is null or p_duration_seconds <= 0
     or p_auto_restart_after_power_loss is null
     or p_junction_ids is null or pg_catalog.cardinality(p_junction_ids) = 0
     or p_reason is null
     or pg_catalog.length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_manual_irrigation_request' using errcode = '22023';
  end if;

  if p_auto_restart_after_power_loss then
    raise exception 'automatic_recovery_requires_fresh_operator_preparation'
      using errcode = '23514';
  end if;

  select f.archived_at into v_farm_archived_at
  from public.farms f where f.id = p_farm_id for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_farm_archived_at is not null then
    raise exception 'farm_archived' using errcode = '55000';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select ps.archived_at into v_station_archived_at
  from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id
  for update;
  if not found then raise exception 'station_not_found' using errcode = 'P0002'; end if;
  if v_station_archived_at is not null then
    raise exception 'station_archived' using errcode = '55000';
  end if;

  select f.archived_at, f.station_id
    into v_field_archived_at, v_field_station_id
  from public.fields f
  where f.id = p_field_id and f.farm_id = p_farm_id
  for update;
  if not found then raise exception 'field_not_found' using errcode = 'P0002'; end if;
  if v_field_archived_at is not null then
    raise exception 'field_archived' using errcode = '55000';
  end if;
  if v_field_station_id is distinct from p_station_id then
    raise exception 'field_station_connection_mismatch' using errcode = '23514';
  end if;

  select r.* into v_existing
  from public.station_operation_action_requests r
  where r.farm_id = p_farm_id
    and r.actor_user_id = v_actor
    and r.idempotency_key = p_idempotency_key
  for update;
  if found then
    if v_existing.action_type <> 'manual_start'
       or v_existing.station_id <> p_station_id then
      raise exception 'idempotency_key_reused_for_different_operation_action'
        using errcode = '23505';
    end if;
    return v_existing.operation_id;
  end if;

  v_snapshot := public.assert_field_preparation_snapshot(
    p_farm_id, p_station_id, p_field_id, p_junction_ids
  );

  select r.controller_device_id, r.pump_actuator_id
    into v_controller_id, v_actuator_id
  from public.assert_station_manual_start_ready(
    p_farm_id, p_station_id, p_field_id, p_duration_seconds
  ) r;

  v_deadline := v_now + pg_catalog.make_interval(secs => p_duration_seconds);

  insert into public.station_operations (
    farm_id, station_id, source, status, requested_by_user_id,
    controller_device_id, auto_restart_after_power_loss,
    requested_duration_seconds, remaining_duration_seconds,
    stop_deadline_at, idempotency_key
  ) values (
    p_farm_id, p_station_id, 'manual', 'starting', v_actor,
    v_controller_id, false, p_duration_seconds, p_duration_seconds,
    v_deadline, p_idempotency_key
  ) returning id into v_operation_id;

  insert into public.field_preparation_acknowledgements (
    farm_id, station_id, field_id, operation_id, acknowledgement_type,
    junction_ids, junction_snapshot, acknowledged_by, note, idempotency_key
  ) values (
    p_farm_id, p_station_id, p_field_id, v_operation_id, 'manual_start',
    (select pg_catalog.array_agg(x.id order by x.id)
       from (select distinct unnest(p_junction_ids) as id) x),
    v_snapshot, v_actor, pg_catalog.btrim(p_reason), p_idempotency_key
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
    pg_catalog.jsonb_build_object(
      'command_id', v_command_id,
      'preparation_acknowledgement_id', (
        select a.id from public.field_preparation_acknowledgements a
        where a.operation_id = v_operation_id and a.farm_id = p_farm_id
      )
    ), v_now
  );

  insert into public.station_operation_action_requests (
    farm_id, actor_user_id, station_id, idempotency_key, action_type, operation_id
  ) values (
    p_farm_id, v_actor, p_station_id, p_idempotency_key, 'manual_start', v_operation_id
  );

  return v_operation_id;
end;
$$;

revoke all on function public.start_manual_irrigation(
  uuid,uuid,uuid,integer,boolean,uuid,text,uuid
) from public, anon, authenticated, service_role;

revoke all on function public.start_manual_irrigation(
  uuid,uuid,uuid,integer,boolean,uuid[],text,uuid
) from public, anon, authenticated, service_role;
grant execute on function public.start_manual_irrigation(
  uuid,uuid,uuid,integer,boolean,uuid[],text,uuid
) to authenticated;

commit;
