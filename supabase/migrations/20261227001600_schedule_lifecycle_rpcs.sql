-- Transactional schedule lifecycle, routing acknowledgement and trusted scheduler claims.
-- Scheduler claims are coordination records, not evidence that a pump has started.
begin;

set local search_path = pg_catalog, public;

-- Validate the effective station assignment at the exact planned instant.
-- A temporary assignment takes precedence over the usual assignment.
create function public.assert_irrigation_schedule_assignment(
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
  v_effective_station_id uuid;
begin
  select a.station_id
    into v_effective_station_id
  from public.field_station_assignments a
  where a.farm_id = p_farm_id
    and a.field_id = p_field_id
    and a.starts_at <= p_scheduled_at
    and (a.ends_at is null or a.ends_at > p_scheduled_at)
  order by case a.assignment_type when 'temporary' then 0 else 1 end
  limit 1;

  if v_effective_station_id is distinct from p_station_id then
    raise exception 'schedule_station_does_not_match_effective_field_assignment'
      using errcode = '23514';
  end if;
end;
$$;

revoke all on function public.assert_irrigation_schedule_assignment(uuid, uuid, uuid, timestamptz)
  from public, anon, authenticated, service_role;

-- Idempotency for human schedule mutations. A key cannot be reused for a
-- different action or schedule by the same farm member.
create table public.irrigation_schedule_action_requests (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  idempotency_key uuid not null,
  action_type text not null,
  schedule_id uuid,
  result_id uuid,
  created_at timestamptz not null default pg_catalog.now(),
  constraint irrigation_schedule_action_requests_key_unique
    unique (farm_id, actor_user_id, idempotency_key),
  constraint irrigation_schedule_action_requests_action_valid
    check (action_type in ('create', 'edit', 'cancel', 'resolve_held')),
  constraint irrigation_schedule_action_requests_schedule_same_farm
    foreign key (schedule_id, farm_id)
    references public.irrigation_schedules(id, farm_id) on delete restrict,
  constraint irrigation_schedule_action_requests_result_uuid
    check (result_id is null or result_id <> '00000000-0000-0000-0000-000000000000'::uuid)
);

alter table public.irrigation_schedule_action_requests enable row level security;
revoke all on public.irrigation_schedule_action_requests from public, anon, authenticated, service_role;

-- A scheduler claim token is a capability, not farm-visible schedule metadata.
revoke select (claim_token) on public.irrigation_schedules from authenticated;

-- A schedule can be created only against an active farm/station/field and
-- the field's effective assignment at the scheduled instant.
create function public.create_irrigation_schedule(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_scheduled_at timestamptz,
  p_planned_duration_seconds integer,
  p_auto_restart_after_power_loss boolean,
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
  v_farm_archived_at timestamptz;
  v_station_archived_at timestamptz;
  v_field_archived_at timestamptz;
  v_schedule_id uuid;
  v_existing public.irrigation_schedule_action_requests%rowtype;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_station_id is null or p_field_id is null
     or p_scheduled_at is null or p_planned_duration_seconds is null
     or p_planned_duration_seconds <= 0
     or p_auto_restart_after_power_loss is null
     or p_reason is null or pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_irrigation_schedule_request' using errcode = '22023';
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
  where ps.id = p_station_id and ps.farm_id = p_farm_id
  for update;
  if not found then raise exception 'station_not_found' using errcode = 'P0002'; end if;
  if v_station_archived_at is not null then raise exception 'station_archived' using errcode = '55000'; end if;

  select f.archived_at into v_field_archived_at
  from public.fields f
  where f.id = p_field_id and f.farm_id = p_farm_id
  for update;
  if not found then raise exception 'field_not_found' using errcode = 'P0002'; end if;
  if v_field_archived_at is not null then raise exception 'field_archived' using errcode = '55000'; end if;

  select r.* into v_existing
  from public.irrigation_schedule_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor
    and r.idempotency_key = p_idempotency_key
  for update;
  if found then
    if v_existing.action_type <> 'create' then
      raise exception 'idempotency_key_reused_for_different_schedule_action' using errcode = '23505';
    end if;
    return v_existing.schedule_id;
  end if;

  perform public.assert_irrigation_schedule_assignment(
    p_farm_id, p_station_id, p_field_id, p_scheduled_at
  );

  insert into public.irrigation_schedules (
    farm_id, station_id, field_id, scheduled_at, planned_duration_seconds,
    remaining_duration_seconds, auto_restart_after_power_loss,
    status, version, created_by, updated_by
  ) values (
    p_farm_id, p_station_id, p_field_id, p_scheduled_at,
    p_planned_duration_seconds, p_planned_duration_seconds,
    p_auto_restart_after_power_loss, 'pending', 1, v_actor, v_actor
  ) returning id into v_schedule_id;

  insert into public.irrigation_schedule_versions (
    farm_id, schedule_id, version, station_id, field_id, scheduled_at,
    planned_duration_seconds, auto_restart_after_power_loss, changed_by, change_reason
  ) values (
    p_farm_id, v_schedule_id, 1, p_station_id, p_field_id, p_scheduled_at,
    p_planned_duration_seconds, p_auto_restart_after_power_loss, v_actor,
    pg_catalog.btrim(p_reason)
  );

  insert into public.irrigation_schedule_history (
    farm_id, schedule_id, schedule_version_id, event_type,
    previous_status, new_status, actor_type, actor_user_id, reason
  )
  select p_farm_id, v_schedule_id, sv.id, 'created',
         null, 'pending', 'user', v_actor, pg_catalog.btrim(p_reason)
  from public.irrigation_schedule_versions sv
  where sv.farm_id = p_farm_id and sv.schedule_id = v_schedule_id and sv.version = 1;

  insert into public.irrigation_schedule_action_requests (
    farm_id, actor_user_id, idempotency_key, action_type, schedule_id, result_id
  ) values (p_farm_id, v_actor, p_idempotency_key, 'create', v_schedule_id, v_schedule_id);

  return v_schedule_id;
end;
$$;

revoke all on function public.create_irrigation_schedule(uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.create_irrigation_schedule(uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid)
  to authenticated;

create function public.edit_irrigation_schedule(
  p_farm_id uuid,
  p_schedule_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_scheduled_at timestamptz,
  p_planned_duration_seconds integer,
  p_auto_restart_after_power_loss boolean,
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
  v_farm_archived_at timestamptz;
  v_station_archived_at timestamptz;
  v_field_archived_at timestamptz;
  v_schedule public.irrigation_schedules%rowtype;
  v_previous_station_id uuid;
  v_existing public.irrigation_schedule_action_requests%rowtype;
  v_version_id uuid;
  v_new_version integer;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_schedule_id is null or p_station_id is null or p_field_id is null
     or p_scheduled_at is null or p_planned_duration_seconds is null or p_planned_duration_seconds <= 0
     or p_auto_restart_after_power_loss is null or p_reason is null
     or pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_irrigation_schedule_request' using errcode = '22023';
  end if;

  select f.archived_at into v_farm_archived_at from public.farms f
  where f.id = p_farm_id for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_farm_archived_at is not null then raise exception 'farm_archived' using errcode = '55000'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.schedules.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select s.station_id into v_previous_station_id
  from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id;
  if not found then raise exception 'schedule_not_found' using errcode = 'P0002'; end if;

  -- Lock old and new station rows in deterministic UUID order before the
  -- schedule row, preventing cross-station edit deadlocks.
  perform 1
  from public.pump_stations ps
  where ps.farm_id = p_farm_id and ps.id in (v_previous_station_id, p_station_id)
  order by ps.id
  for update;

  select ps.archived_at into v_station_archived_at from public.pump_stations ps
  where ps.id = p_station_id and ps.farm_id = p_farm_id;
  if not found then raise exception 'station_not_found' using errcode = 'P0002'; end if;
  if v_station_archived_at is not null then raise exception 'station_archived' using errcode = '55000'; end if;

  select f.archived_at into v_field_archived_at from public.fields f
  where f.id = p_field_id and f.farm_id = p_farm_id for update;
  if not found then raise exception 'field_not_found' using errcode = 'P0002'; end if;
  if v_field_archived_at is not null then raise exception 'field_archived' using errcode = '55000'; end if;

  select r.* into v_existing from public.irrigation_schedule_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor and r.idempotency_key = p_idempotency_key
  for update;
  if found then
    if v_existing.action_type <> 'edit' or v_existing.schedule_id <> p_schedule_id then
      raise exception 'idempotency_key_reused_for_different_schedule_action' using errcode = '23505';
    end if;
    return v_existing.schedule_id;
  end if;

  select s.* into v_schedule from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id for update;
  if not found then raise exception 'schedule_not_found' using errcode = 'P0002'; end if;
  if v_schedule.station_id is distinct from v_previous_station_id then
    raise exception 'schedule_changed_during_edit_retry' using errcode = '40001';
  end if;
  if v_schedule.status not in ('pending', 'held') then
    raise exception 'schedule_not_editable_in_current_state' using errcode = '55000';
  end if;

  perform public.assert_irrigation_schedule_assignment(p_farm_id, p_station_id, p_field_id, p_scheduled_at);
  v_new_version := v_schedule.version + 1;

  update public.irrigation_schedules
  set station_id = p_station_id,
      field_id = p_field_id,
      scheduled_at = p_scheduled_at,
      planned_duration_seconds = p_planned_duration_seconds,
      remaining_duration_seconds = p_planned_duration_seconds,
      auto_restart_after_power_loss = p_auto_restart_after_power_loss,
      status = 'pending',
      version = v_new_version,
      hold_reason = null,
      held_at = null,
      claim_token = null,
      claimed_at = null,
      claim_expires_at = null,
      updated_by = v_actor
  where id = p_schedule_id and farm_id = p_farm_id;

  insert into public.irrigation_schedule_versions (
    farm_id, schedule_id, version, station_id, field_id, scheduled_at,
    planned_duration_seconds, auto_restart_after_power_loss, changed_by, change_reason
  ) values (
    p_farm_id, p_schedule_id, v_new_version, p_station_id, p_field_id, p_scheduled_at,
    p_planned_duration_seconds, p_auto_restart_after_power_loss, v_actor, pg_catalog.btrim(p_reason)
  ) returning id into v_version_id;

  insert into public.irrigation_schedule_history (
    farm_id, schedule_id, schedule_version_id, event_type,
    previous_status, new_status, actor_type, actor_user_id, reason,
    metadata
  ) values (
    p_farm_id, p_schedule_id, v_version_id, 'edited',
    v_schedule.status, 'pending', 'user', v_actor, pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object('previous_version', v_schedule.version, 'new_version', v_new_version)
  );

  insert into public.irrigation_schedule_action_requests (
    farm_id, actor_user_id, idempotency_key, action_type, schedule_id, result_id
  ) values (p_farm_id, v_actor, p_idempotency_key, 'edit', p_schedule_id, p_schedule_id);

  return p_schedule_id;
end;
$$;

revoke all on function public.edit_irrigation_schedule(uuid, uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.edit_irrigation_schedule(uuid, uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid)
  to authenticated;

create function public.cancel_irrigation_schedule(
  p_farm_id uuid,
  p_schedule_id uuid,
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
  v_farm_archived_at timestamptz;
  v_schedule public.irrigation_schedules%rowtype;
  v_initial_station_id uuid;
  v_existing public.irrigation_schedule_action_requests%rowtype;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_schedule_id is null or p_reason is null
     or pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_irrigation_schedule_request' using errcode = '22023';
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
    if v_existing.action_type <> 'cancel' or v_existing.schedule_id <> p_schedule_id then
      raise exception 'idempotency_key_reused_for_different_schedule_action' using errcode = '23505';
    end if;
    return v_existing.schedule_id;
  end if;

  select s.station_id into v_initial_station_id from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id;
  if not found then raise exception 'schedule_not_found' using errcode = 'P0002'; end if;
  perform 1 from public.pump_stations ps
  where ps.id = v_initial_station_id and ps.farm_id = p_farm_id for update;
  select s.* into v_schedule from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id for update;
  if not found then raise exception 'schedule_not_found' using errcode = 'P0002'; end if;
  if v_schedule.station_id is distinct from v_initial_station_id then
    raise exception 'schedule_changed_during_cancel_retry' using errcode = '40001';
  end if;
  if v_schedule.status not in ('pending', 'held') then
    raise exception 'schedule_not_cancellable_in_current_state' using errcode = '55000';
  end if;

  update public.irrigation_schedules
  set status = 'cancelled',
      cancelled_at = pg_catalog.now(),
      cancelled_by = v_actor,
      cancellation_reason = pg_catalog.btrim(p_reason),
      hold_reason = null,
      held_at = null,
      claim_token = null,
      claimed_at = null,
      claim_expires_at = null,
      updated_by = v_actor
  where id = p_schedule_id and farm_id = p_farm_id;

  insert into public.irrigation_schedule_history (
    farm_id, schedule_id, schedule_version_id, event_type,
    previous_status, new_status, actor_type, actor_user_id, reason
  ) values (
    p_farm_id, p_schedule_id,
    (select sv.id from public.irrigation_schedule_versions sv
     where sv.farm_id = p_farm_id and sv.schedule_id = p_schedule_id
       and sv.version = v_schedule.version),
    'cancelled', v_schedule.status, 'cancelled', 'user', v_actor, pg_catalog.btrim(p_reason)
  );

  insert into public.irrigation_schedule_action_requests (
    farm_id, actor_user_id, idempotency_key, action_type, schedule_id, result_id
  ) values (p_farm_id, v_actor, p_idempotency_key, 'cancel', p_schedule_id, p_schedule_id);

  return p_schedule_id;
end;
$$;

revoke all on function public.cancel_irrigation_schedule(uuid, uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.cancel_irrigation_schedule(uuid, uuid, text, uuid)
  to authenticated;

-- The user confirms the physical route for the exact current schedule version.
-- The junction snapshot is checked again by the migration-014 trigger while the
-- station row is locked.
create function public.acknowledge_scheduled_routing(
  p_farm_id uuid,
  p_schedule_id uuid,
  p_junction_id uuid,
  p_note text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_farm_archived_at timestamptz;
  v_schedule public.irrigation_schedules%rowtype;
  v_initial_station_id uuid;
  v_junction public.station_field_junctions%rowtype;
  v_ack_id uuid;
  v_existing_ack_junction_id uuid;
  v_existing_ack_updated_at timestamptz;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_schedule_id is null or p_junction_id is null
     or p_note is not null and pg_catalog.length(p_note) > 500 then
    raise exception 'invalid_routing_acknowledgement' using errcode = '22023';
  end if;

  select f.archived_at into v_farm_archived_at from public.farms f
  where f.id = p_farm_id for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_farm_archived_at is not null then raise exception 'farm_archived' using errcode = '55000'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.operate') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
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
    raise exception 'schedule_changed_during_acknowledgement_retry' using errcode = '40001';
  end if;
  if v_schedule.status not in ('pending', 'held') then
    raise exception 'schedule_not_acknowledgeable_in_current_state' using errcode = '55000';
  end if;

  select j.* into v_junction from public.station_field_junctions j
  where j.id = p_junction_id and j.farm_id = p_farm_id
    and j.station_id = v_schedule.station_id and j.field_id = v_schedule.field_id
  for share;
  if not found or v_junction.retired_at is not null or v_junction.reported_status <> 'on' then
    raise exception 'scheduled_destination_junction_must_be_active_and_reported_on'
      using errcode = '23514';
  end if;

  select ra.id, ra.junction_id, ra.junction_updated_at_at_ack
    into v_ack_id, v_existing_ack_junction_id, v_existing_ack_updated_at
  from public.routing_acknowledgements ra
  where ra.schedule_version_id = (
    select sv.id from public.irrigation_schedule_versions sv
    where sv.schedule_id = p_schedule_id and sv.farm_id = p_farm_id
      and sv.version = v_schedule.version
  );
  if found then
    if v_existing_ack_junction_id is distinct from v_junction.id
       or v_existing_ack_updated_at is distinct from v_junction.updated_at then
      raise exception 'scheduled_routing_acknowledgement_is_stale_create_a_new_schedule_version'
        using errcode = '23514';
    end if;
    return v_ack_id;
  end if;

  insert into public.routing_acknowledgements (
    farm_id, schedule_id, schedule_version_id, station_id, target_field_id,
    acknowledgement_type, destination_path_confirmed_open,
    previous_path_confirmed_closed, acknowledged_by, note,
    junction_id, junction_reported_status_at_ack, junction_updated_at_at_ack
  )
  select p_farm_id, p_schedule_id, sv.id, v_schedule.station_id, v_schedule.field_id,
         'scheduled_start', true, false, v_actor, p_note,
         v_junction.id, v_junction.reported_status, v_junction.updated_at
  from public.irrigation_schedule_versions sv
  where sv.schedule_id = p_schedule_id and sv.farm_id = p_farm_id
    and sv.version = v_schedule.version
  returning id into v_ack_id;

  insert into public.irrigation_schedule_history (
    farm_id, schedule_id, schedule_version_id, event_type,
    previous_status, new_status, actor_type, actor_user_id, reason, metadata
  ) values (
    p_farm_id, p_schedule_id,
    (select sv.id from public.irrigation_schedule_versions sv
     where sv.schedule_id = p_schedule_id and sv.farm_id = p_farm_id
       and sv.version = v_schedule.version),
    'routing_acknowledged', v_schedule.status, v_schedule.status,
    'user', v_actor, 'Scheduled route explicitly acknowledged',
    pg_catalog.jsonb_build_object('routing_acknowledgement_id', v_ack_id, 'junction_id', p_junction_id)
  );

  return v_ack_id;
end;
$$;

revoke all on function public.acknowledge_scheduled_routing(uuid, uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.acknowledge_scheduled_routing(uuid, uuid, uuid, text)
  to authenticated;

-- A trusted scheduler may claim only due, fully acknowledged schedules whose
-- current assignment, mains evidence and safety profile remain valid.
create function public.claim_due_irrigation_schedules(
  p_batch_size integer default 10,
  p_claim_seconds integer default 60
)
returns table (schedule_id uuid, claim_token uuid, claim_expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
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
      and s.scheduled_at <= pg_catalog.now()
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
       or v_schedule.scheduled_at > pg_catalog.now() then
      continue;
    end if;

    v_reason := null;
    if v_schedule.scheduled_end_at <= pg_catalog.now() then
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
           or v_power.received_at < pg_catalog.now() - pg_catalog.make_interval(secs => v_telemetry_age) then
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
      set status = 'held', hold_reason = v_reason, held_at = pg_catalog.now(),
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
          claimed_at = pg_catalog.now(),
          claim_expires_at = pg_catalog.now() + pg_catalog.make_interval(secs => p_claim_seconds)
      where id = v_schedule.id and farm_id = v_schedule.farm_id;

      insert into public.irrigation_schedule_history (
        farm_id, schedule_id, schedule_version_id, event_type,
        previous_status, new_status, actor_type, reason, metadata
      )
      select v_schedule.farm_id, v_schedule.id, sv.id, 'claimed',
             'pending', 'pending', 'scheduler', 'Due schedule claimed for processing',
             pg_catalog.jsonb_build_object('claim_expires_at', pg_catalog.now() + pg_catalog.make_interval(secs => p_claim_seconds))
      from public.irrigation_schedule_versions sv
      where sv.schedule_id = v_schedule.id and sv.farm_id = v_schedule.farm_id
        and sv.version = v_schedule.version;

      schedule_id := v_schedule.id;
      claim_token := v_claim;
      claim_expires_at := pg_catalog.now() + pg_catalog.make_interval(secs => p_claim_seconds);
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.claim_due_irrigation_schedules(integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_due_irrigation_schedules(integer, integer)
  to service_role;

create function public.release_expired_irrigation_schedule_claims(
  p_batch_size integer default 50
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_candidate record;
  v_schedule public.irrigation_schedules%rowtype;
  v_released integer := 0;
begin
  if p_batch_size is null or p_batch_size not between 1 and 200 then
    raise exception 'invalid_scheduler_batch_size' using errcode = '22023';
  end if;

  for v_candidate in
    select s.id, s.farm_id, s.station_id
    from public.irrigation_schedules s
    where s.status = 'pending'
      and s.claim_token is not null
      and s.claim_expires_at <= pg_catalog.now()
    order by s.claim_expires_at, s.id
    limit p_batch_size
  loop
    perform 1 from public.farms f where f.id = v_candidate.farm_id for update;
    perform 1 from public.pump_stations ps
    where ps.id = v_candidate.station_id and ps.farm_id = v_candidate.farm_id
    for update;

    select s.* into v_schedule from public.irrigation_schedules s
    where s.id = v_candidate.id and s.farm_id = v_candidate.farm_id
    for update skip locked;
    if not found or v_schedule.claim_token is null
       or v_schedule.claim_expires_at > pg_catalog.now() then
      continue;
    end if;

    update public.irrigation_schedules
    set claim_token = null, claimed_at = null, claim_expires_at = null
    where id = v_schedule.id and farm_id = v_schedule.farm_id;

    insert into public.irrigation_schedule_history (
      farm_id, schedule_id, schedule_version_id, event_type,
      previous_status, new_status, actor_type, reason, metadata
    )
    select v_schedule.farm_id, v_schedule.id, sv.id, 'claim_expired',
           'pending', 'pending', 'scheduler', 'Scheduler claim expired',
           pg_catalog.jsonb_build_object('claim_expired_at', pg_catalog.now())
    from public.irrigation_schedule_versions sv
    where sv.schedule_id = v_schedule.id and sv.farm_id = v_schedule.farm_id
      and sv.version = v_schedule.version;

    v_released := v_released + 1;
  end loop;

  return v_released;
end;
$$;

revoke all on function public.release_expired_irrigation_schedule_claims(integer)
  from public, anon, authenticated, service_role;
grant execute on function public.release_expired_irrigation_schedule_claims(integer)
  to service_role;

create function public.resolve_held_irrigation_schedule(
  p_farm_id uuid,
  p_schedule_id uuid,
  p_resolution text,
  p_new_scheduled_at timestamptz,
  p_new_duration_seconds integer,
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
  v_farm_archived_at timestamptz;
  v_schedule public.irrigation_schedules%rowtype;
  v_initial_station_id uuid;
  v_junction public.station_field_junctions%rowtype;
  v_version_id uuid;
  v_new_version integer;
  v_new_start timestamptz;
  v_new_duration integer;
  v_ack_id uuid;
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
    if p_resolution = 'start_now' then
      v_new_start := pg_catalog.now();
      v_new_duration := v_schedule.planned_duration_seconds;
      if p_junction_id is null then
        raise exception 'start_now_requires_fresh_routing_acknowledgement' using errcode = '22023';
      end if;
    else
      if p_new_scheduled_at is null or p_new_duration_seconds is null or p_new_duration_seconds <= 0
         or p_auto_restart_after_power_loss is null then
        raise exception 'reschedule_requires_new_time_duration_and_restart_choice' using errcode = '22023';
      end if;
      v_new_start := p_new_scheduled_at;
      v_new_duration := p_new_duration_seconds;
    end if;

    perform public.assert_irrigation_schedule_assignment(
      p_farm_id, v_schedule.station_id, v_schedule.field_id, v_new_start
    );

    v_new_version := v_schedule.version + 1;
    update public.irrigation_schedules
    set scheduled_at = v_new_start,
        planned_duration_seconds = v_new_duration,
        remaining_duration_seconds = v_new_duration,
        auto_restart_after_power_loss = case
          when p_resolution = 'start_now' then v_schedule.auto_restart_after_power_loss
          else p_auto_restart_after_power_loss
        end,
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
      case when p_resolution = 'start_now' then v_schedule.auto_restart_after_power_loss
           else p_auto_restart_after_power_loss end,
      v_actor, pg_catalog.btrim(p_reason)
    ) returning id into v_version_id;

    if p_resolution = 'start_now' then
      select j.* into v_junction from public.station_field_junctions j
      where j.id = p_junction_id and j.farm_id = p_farm_id
        and j.station_id = v_schedule.station_id and j.field_id = v_schedule.field_id
      for share;
      if not found or v_junction.retired_at is not null or v_junction.reported_status <> 'on' then
        raise exception 'start_now_destination_junction_must_be_active_and_reported_on'
          using errcode = '23514';
      end if;

      insert into public.routing_acknowledgements (
        farm_id, schedule_id, schedule_version_id, station_id, target_field_id,
        acknowledgement_type, destination_path_confirmed_open,
        previous_path_confirmed_closed, acknowledged_by, note,
        junction_id, junction_reported_status_at_ack, junction_updated_at_at_ack
      ) values (
        p_farm_id, p_schedule_id, v_version_id, v_schedule.station_id, v_schedule.field_id,
        'scheduled_start', true, false, v_actor, pg_catalog.btrim(p_reason),
        v_junction.id, v_junction.reported_status, v_junction.updated_at
      ) returning id into v_ack_id;
    end if;

    insert into public.irrigation_schedule_history (
      farm_id, schedule_id, schedule_version_id, event_type,
      previous_status, new_status, actor_type, actor_user_id, reason, metadata
    ) values (
      p_farm_id, p_schedule_id, v_version_id,
      case when p_resolution = 'start_now' then 'held_start_now' else 'held_rescheduled' end,
      'held', 'pending', 'user', v_actor, pg_catalog.btrim(p_reason),
      pg_catalog.jsonb_build_object('routing_acknowledgement_id', v_ack_id)
    );
  end if;

  insert into public.irrigation_schedule_action_requests (
    farm_id, actor_user_id, idempotency_key, action_type, schedule_id, result_id
  ) values (p_farm_id, v_actor, p_idempotency_key, 'resolve_held', p_schedule_id, p_schedule_id);

  return p_schedule_id;
end;
$$;

revoke all on function public.resolve_held_irrigation_schedule(uuid, uuid, text, timestamptz, integer, boolean, uuid, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.resolve_held_irrigation_schedule(uuid, uuid, text, timestamptz, integer, boolean, uuid, text, uuid)
  to authenticated;

commit;
