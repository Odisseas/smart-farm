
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

commit;
