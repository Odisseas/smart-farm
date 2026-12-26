-- Continuous station pump operations, field-irrigation segments and real-time routing acknowledgements.
-- Commands and controller ingress are added in the next migration.
begin;

set local search_path = pg_catalog, public;

create table public.station_operations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  station_id uuid not null,
  schedule_id uuid,
  schedule_version_id uuid,
  resumed_from_operation_id uuid,
  source text not null,
  status text not null,
  requested_by_user_id uuid references auth.users(id) on delete restrict,
  controller_device_id uuid,
  auto_restart_after_power_loss boolean not null,
  requested_duration_seconds integer not null,
  remaining_duration_seconds integer not null,
  stop_deadline_at timestamptz not null,
  started_at timestamptz,
  start_received_at timestamptz,
  ended_at timestamptz,
  end_received_at timestamptz,
  end_reason text,
  idempotency_key uuid not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint station_operations_id_farm_unique unique (id, farm_id),
  constraint station_operations_id_farm_station_unique unique (id, farm_id, station_id),
  constraint station_operations_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint station_operations_schedule_same_farm
    foreign key (schedule_id, farm_id)
    references public.irrigation_schedules(id, farm_id) on delete restrict,
  constraint station_operations_schedule_version_same_schedule
    foreign key (schedule_version_id, farm_id, schedule_id)
    references public.irrigation_schedule_versions(id, farm_id, schedule_id)
    on delete restrict,
  constraint station_operations_resume_same_station
    foreign key (resumed_from_operation_id, farm_id, station_id)
    references public.station_operations(id, farm_id, station_id) on delete restrict,
  constraint station_operations_controller_same_station
    foreign key (controller_device_id, farm_id, station_id)
    references public.devices(id, farm_id, station_id) on delete restrict,
  constraint station_operations_schedule_pair
    check (
      (schedule_id is null and schedule_version_id is null)
      or (schedule_id is not null and schedule_version_id is not null)
    ),
  constraint station_operations_scheduled_source_has_schedule
    check (source <> 'scheduled' or schedule_id is not null),
  constraint station_operations_resume_source_has_parent
    check (
      (source in ('manual_resume', 'automatic_power_recovery')
        and resumed_from_operation_id is not null)
      or (source not in ('manual_resume', 'automatic_power_recovery')
        and resumed_from_operation_id is null)
    ),
  constraint station_operations_human_request_has_actor
    check (source not in ('manual', 'manual_resume') or requested_by_user_id is not null),
  constraint station_operations_source_valid
    check (source in (
      'manual', 'scheduled', 'manual_resume',
      'automatic_power_recovery', 'local_controller'
    )),
  constraint station_operations_status_valid
    check (status in (
      'starting', 'running', 'stop_pending', 'state_uncertain',
      'interrupted', 'completed', 'failed'
    )),
  constraint station_operations_duration_positive
    check (requested_duration_seconds > 0),
  constraint station_operations_remaining_valid
    check (
      remaining_duration_seconds >= 0
      and remaining_duration_seconds <= requested_duration_seconds
    ),
  constraint station_operations_start_receipt_pair
    check (
      (started_at is null and start_received_at is null)
      or (started_at is not null and start_received_at is not null)
    ),
  constraint station_operations_end_receipt_pair
    check (
      (ended_at is null and end_received_at is null)
      or (ended_at is not null and end_received_at is not null)
    ),
  constraint station_operations_end_reason_length
    check (end_reason is null or pg_catalog.length(end_reason) <= 500),
  constraint station_operations_confirmed_start_has_evidence
    check (
      status not in ('running', 'stop_pending', 'completed', 'interrupted')
      or started_at is not null
    ),
  constraint station_operations_completed_or_interrupted_has_stop
    check (
      status not in ('completed', 'interrupted')
      or ended_at is not null
    ),
  constraint station_operations_interruption_reason_required
    check (status <> 'interrupted' or end_reason is not null),
  constraint station_operations_idempotency_unique
    unique (farm_id, station_id, idempotency_key)
);

-- These states all occupy the station. A requested or uncertain stop does not
-- make the station available for another start.
create function public.validate_station_operation_continuation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent_status text;
  v_parent_remaining integer;
  v_parent_auto_restart boolean;
  v_parent_end_reason text;
  v_parent_schedule_id uuid;
  v_parent_schedule_version_id uuid;
begin
  if new.resumed_from_operation_id is null then
    return new;
  end if;

  select o.status, o.remaining_duration_seconds,
         o.auto_restart_after_power_loss, o.end_reason,
         o.schedule_id, o.schedule_version_id
    into v_parent_status, v_parent_remaining,
         v_parent_auto_restart, v_parent_end_reason,
         v_parent_schedule_id, v_parent_schedule_version_id
  from public.station_operations o
  where o.id = new.resumed_from_operation_id
    and o.farm_id = new.farm_id
    and o.station_id = new.station_id;

  if not found
     or v_parent_status <> 'interrupted'
     or v_parent_remaining <= 0
     or new.requested_duration_seconds <> v_parent_remaining
     or new.remaining_duration_seconds <> v_parent_remaining
     or new.auto_restart_after_power_loss is distinct from v_parent_auto_restart
     or new.schedule_id is distinct from v_parent_schedule_id
     or new.schedule_version_id is distinct from v_parent_schedule_version_id then
    raise exception using
      errcode = '23514',
      message = 'station_operation_continuation_context_invalid';
  end if;

  if new.source = 'automatic_power_recovery'
     and (
       not v_parent_auto_restart
       or v_parent_end_reason is distinct from 'power_loss'
     ) then
    raise exception using
      errcode = '23514',
      message = 'automatic_power_recovery_not_eligible';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_station_operation_continuation()
  from public, anon, authenticated, service_role;

create trigger station_operations_validate_continuation
before insert on public.station_operations
for each row execute function public.validate_station_operation_continuation();

create unique index station_operations_one_active_per_station_uidx
  on public.station_operations (farm_id, station_id)
  where status in ('starting', 'running', 'stop_pending', 'state_uncertain');

create index station_operations_schedule_idx
  on public.station_operations (farm_id, schedule_id, created_at desc)
  where schedule_id is not null;

create unique index station_operations_one_continuation_per_operation_uidx
  on public.station_operations (resumed_from_operation_id)
  where resumed_from_operation_id is not null;

create index station_operations_station_history_idx
  on public.station_operations (farm_id, station_id, created_at desc);

create trigger station_operations_set_updated_at
before update on public.station_operations
for each row execute function public.set_updated_at();

-- A routing acknowledgement can now refer either to an exact schedule version
-- or to a real-time operation action. Enrich existing scheduled acknowledgements
-- before restoring the immutable guard.
drop trigger routing_acknowledgements_immutable
  on public.routing_acknowledgements;

alter table public.routing_acknowledgements
  add column operation_id uuid,
  add column station_id uuid,
  add column target_field_id uuid,
  add column previous_field_id uuid,
  add column acknowledgement_type text,
  add column destination_path_confirmed_open boolean,
  add column previous_path_confirmed_closed boolean;

update public.routing_acknowledgements ra
set station_id = sv.station_id,
    target_field_id = sv.field_id,
    acknowledgement_type = 'scheduled_start',
    destination_path_confirmed_open = true,
    previous_path_confirmed_closed = false
from public.irrigation_schedule_versions sv
where sv.id = ra.schedule_version_id
  and sv.farm_id = ra.farm_id
  and sv.schedule_id = ra.schedule_id;

alter table public.routing_acknowledgements
  alter column schedule_id drop not null,
  alter column schedule_version_id drop not null,
  alter column station_id set not null,
  alter column target_field_id set not null,
  alter column acknowledgement_type set not null,
  alter column destination_path_confirmed_open set not null,
  alter column previous_path_confirmed_closed set not null;

alter table public.irrigation_schedule_versions
  add constraint irrigation_schedule_versions_routing_context_unique
  unique (id, farm_id, schedule_id, station_id, field_id);

alter table public.routing_acknowledgements
  add constraint routing_acknowledgements_id_farm_unique
    unique (id, farm_id),
  add constraint routing_acknowledgements_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  add constraint routing_acknowledgements_target_field_same_farm
    foreign key (target_field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  add constraint routing_acknowledgements_previous_field_same_farm
    foreign key (previous_field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  add constraint routing_acknowledgements_schedule_context_same
    foreign key (
      schedule_version_id, farm_id, schedule_id, station_id, target_field_id
    )
    references public.irrigation_schedule_versions(
      id, farm_id, schedule_id, station_id, field_id
    ) on delete restrict,
  add constraint routing_acknowledgements_operation_context_same
    foreign key (operation_id, farm_id, station_id)
    references public.station_operations(id, farm_id, station_id) on delete restrict,
  add constraint routing_acknowledgements_context_valid
    check (
      (
        acknowledgement_type = 'scheduled_start'
        and schedule_id is not null
        and schedule_version_id is not null
        and operation_id is null
        and previous_field_id is null
        and destination_path_confirmed_open
        and not previous_path_confirmed_closed
      )
      or (
        acknowledgement_type = 'manual_start'
        and schedule_id is null
        and schedule_version_id is null
        and operation_id is not null
        and previous_field_id is null
        and destination_path_confirmed_open
        and not previous_path_confirmed_closed
      )
      or (
        acknowledgement_type = 'field_switch'
        and schedule_id is null
        and schedule_version_id is null
        and operation_id is not null
        and previous_field_id is not null
        and previous_field_id <> target_field_id
        and destination_path_confirmed_open
        and previous_path_confirmed_closed
      )
    );

create index routing_acknowledgements_operation_idx
  on public.routing_acknowledgements (farm_id, operation_id, acknowledged_at desc)
  where operation_id is not null;

create or replace function public.guard_immutable_routing_acknowledgement()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = '23514',
    message = 'routing_acknowledgement_is_immutable';
end;
$$;

revoke all on function public.guard_immutable_routing_acknowledgement()
  from public, anon, authenticated, service_role;

create trigger routing_acknowledgements_immutable
before update or delete on public.routing_acknowledgements
for each row execute function public.guard_immutable_routing_acknowledgement();

create table public.station_operation_history (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  operation_id uuid not null,
  event_type text not null,
  previous_status text,
  new_status text,
  actor_type text not null,
  actor_user_id uuid references auth.users(id) on delete restrict,
  actor_device_id uuid,
  reason text,
  metadata jsonb,
  occurred_at timestamptz not null,
  received_at timestamptz not null default pg_catalog.now(),
  constraint station_operation_history_operation_same_station
    foreign key (operation_id, farm_id, station_id)
    references public.station_operations(id, farm_id, station_id) on delete restrict,
  constraint station_operation_history_device_same_station
    foreign key (actor_device_id, farm_id, station_id)
    references public.devices(id, farm_id, station_id) on delete restrict,
  constraint station_operation_history_event_nonempty
    check (pg_catalog.length(pg_catalog.btrim(event_type)) > 0),
  constraint station_operation_history_previous_status_valid
    check (
      previous_status is null
      or previous_status in (
        'starting', 'running', 'stop_pending', 'state_uncertain',
        'interrupted', 'completed', 'failed'
      )
    ),
  constraint station_operation_history_new_status_valid
    check (
      new_status is null
      or new_status in (
        'starting', 'running', 'stop_pending', 'state_uncertain',
        'interrupted', 'completed', 'failed'
      )
    ),
  constraint station_operation_history_actor_type_valid
    check (
      (actor_type = 'user' and actor_user_id is not null and actor_device_id is null)
      or (actor_type = 'device' and actor_user_id is null and actor_device_id is not null)
      or (actor_type in ('system', 'scheduler')
          and actor_user_id is null and actor_device_id is null)
    ),
  constraint station_operation_history_actor_type_check
    check (actor_type in ('user', 'device', 'system', 'scheduler')),
  constraint station_operation_history_reason_length
    check (reason is null or pg_catalog.length(reason) <= 500),
  constraint station_operation_history_metadata_object
    check (
      metadata is null
      or (
        pg_catalog.jsonb_typeof(metadata) = 'object'
        and pg_catalog.pg_column_size(metadata) <= 4096
      )
    )
);

create index station_operation_history_operation_time_idx
  on public.station_operation_history (farm_id, operation_id, occurred_at desc);

create index station_operation_history_station_time_idx
  on public.station_operation_history (farm_id, station_id, occurred_at desc);

create function public.guard_immutable_station_operation_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = '23514',
    message = 'station_operation_history_is_immutable';
end;
$$;

revoke all on function public.guard_immutable_station_operation_history()
  from public, anon, authenticated, service_role;

create trigger station_operation_history_immutable
before update or delete on public.station_operation_history
for each row execute function public.guard_immutable_station_operation_history();

create table public.field_irrigation_segments (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  station_id uuid not null,
  operation_id uuid not null,
  field_id uuid not null,
  routing_acknowledgement_id uuid not null,
  start_source text not null,
  start_reason text,
  started_at timestamptz not null,
  start_received_at timestamptz not null default pg_catalog.now(),
  started_by_user_id uuid references auth.users(id) on delete restrict,
  end_source text,
  end_reason text,
  ended_at timestamptz,
  end_received_at timestamptz,
  ended_by_user_id uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.now(),
  constraint field_irrigation_segments_id_farm_unique unique (id, farm_id),
  constraint field_irrigation_segments_operation_same_station
    foreign key (operation_id, farm_id, station_id)
    references public.station_operations(id, farm_id, station_id) on delete restrict,
  constraint field_irrigation_segments_field_same_farm
    foreign key (field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  constraint field_irrigation_segments_ack_same_farm
    foreign key (routing_acknowledgement_id, farm_id)
    references public.routing_acknowledgements(id, farm_id) on delete restrict,
  constraint field_irrigation_segments_start_source_valid
    check (start_source in (
      'manual', 'scheduled', 'resume', 'field_switch',
      'automatic_power_recovery', 'local_controller'
    )),
  constraint field_irrigation_segments_end_source_valid
    check (
      end_source is null
      or end_source in ('user', 'controller', 'scheduler', 'system')
    ),
  constraint field_irrigation_segments_end_receipt_pair
    check (
      (ended_at is null and end_received_at is null)
      or (ended_at is not null and end_received_at is not null)
    ),
  constraint field_irrigation_segments_end_after_start
    check (ended_at is null or ended_at > started_at),
  constraint field_irrigation_segments_start_reason_length
    check (start_reason is null or pg_catalog.length(start_reason) <= 500),
  constraint field_irrigation_segments_end_reason_length
    check (end_reason is null or pg_catalog.length(end_reason) <= 500),
  constraint field_irrigation_segments_end_attribution
    check (
      (ended_at is null and end_source is null and ended_by_user_id is null)
      or (ended_at is not null and end_source is not null)
    ),
  constraint field_irrigation_segments_human_start_has_actor
    check (start_source not in ('manual', 'resume', 'field_switch') or started_by_user_id is not null),
  constraint field_irrigation_segments_human_end_has_actor
    check (end_source <> 'user' or ended_by_user_id is not null)
);

create function public.validate_field_irrigation_segment_routing_context()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ack_type text;
  v_ack_operation_id uuid;
  v_ack_schedule_id uuid;
  v_ack_schedule_version_id uuid;
  v_ack_station_id uuid;
  v_ack_target_field_id uuid;
  v_ack_previous_field_id uuid;
  v_previous_segment_ended_at timestamptz;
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
    if v_ack_operation_id is distinct from new.operation_id
       or new.start_source <> 'field_switch' then
      raise exception using
        errcode = '23514',
        message = 'field_segment_switch_routing_context_mismatch';
    end if;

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
  else
    raise exception using
      errcode = '23514',
      message = 'field_segment_routing_acknowledgement_type_invalid';
  end if;

  return new;
end;
$$;

revoke all on function public.validate_field_irrigation_segment_routing_context()
  from public, anon, authenticated, service_role;

create trigger field_irrigation_segments_validate_routing
before insert on public.field_irrigation_segments
for each row execute function public.validate_field_irrigation_segment_routing_context();

create unique index field_irrigation_segments_one_open_per_station_uidx
  on public.field_irrigation_segments (farm_id, station_id)
  where ended_at is null;

create index field_irrigation_segments_operation_time_idx
  on public.field_irrigation_segments (farm_id, operation_id, started_at);

create index field_irrigation_segments_field_time_idx
  on public.field_irrigation_segments (farm_id, field_id, started_at desc);

create function public.guard_field_irrigation_segment_close_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception using
      errcode = '23514',
      message = 'field_irrigation_segment_is_immutable';
  end if;

  if old.ended_at is not null
     or new.id is distinct from old.id
     or new.farm_id is distinct from old.farm_id
     or new.station_id is distinct from old.station_id
     or new.operation_id is distinct from old.operation_id
     or new.field_id is distinct from old.field_id
     or new.routing_acknowledgement_id is distinct from old.routing_acknowledgement_id
     or new.start_source is distinct from old.start_source
     or new.start_reason is distinct from old.start_reason
     or new.started_at is distinct from old.started_at
     or new.start_received_at is distinct from old.start_received_at
     or new.started_by_user_id is distinct from old.started_by_user_id
     or new.created_at is distinct from old.created_at
     or new.ended_at is null
     or new.end_source is null then
    raise exception using
      errcode = '23514',
      message = 'field_irrigation_segment_is_immutable';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_field_irrigation_segment_close_only()
  from public, anon, authenticated, service_role;

create trigger field_irrigation_segments_close_only
before update or delete on public.field_irrigation_segments
for each row execute function public.guard_field_irrigation_segment_close_only();

alter table public.station_operations enable row level security;
alter table public.station_operation_history enable row level security;
alter table public.field_irrigation_segments enable row level security;

create policy station_operations_select_farm_members
on public.station_operations for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

create policy station_operation_history_select_farm_members
on public.station_operation_history for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.audit.read'));

create policy field_irrigation_segments_select_farm_members
on public.field_irrigation_segments for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

revoke all on public.station_operations,
  public.station_operation_history,
  public.field_irrigation_segments,
  public.routing_acknowledgements
  from public, anon, authenticated, service_role;

grant select (
  id, farm_id, station_id, schedule_id, schedule_version_id, resumed_from_operation_id, source, status,
  requested_by_user_id, controller_device_id, auto_restart_after_power_loss,
  requested_duration_seconds, remaining_duration_seconds, stop_deadline_at,
  started_at, start_received_at, ended_at, end_received_at, end_reason,
  idempotency_key, created_at, updated_at
) on public.station_operations to authenticated;

grant select (
  id, farm_id, station_id, operation_id, event_type, previous_status,
  new_status, actor_type, actor_user_id, actor_device_id, reason,
  metadata, occurred_at, received_at
) on public.station_operation_history to authenticated;

grant select (
  id, farm_id, station_id, operation_id, field_id,
  routing_acknowledgement_id, start_source, start_reason, started_at,
  start_received_at, started_by_user_id, end_source, end_reason,
  ended_at, end_received_at, ended_by_user_id, created_at
) on public.field_irrigation_segments to authenticated;

grant select (
  id, farm_id, schedule_id, schedule_version_id, operation_id,
  station_id, target_field_id, previous_field_id, acknowledgement_type,
  destination_path_confirmed_open, previous_path_confirmed_closed,
  acknowledged_by, acknowledged_at, note
) on public.routing_acknowledgements to authenticated;

commit;
