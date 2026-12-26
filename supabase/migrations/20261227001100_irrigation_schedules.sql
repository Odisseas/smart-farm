-- One-time irrigation schedules, immutable plan versions and scheduled routing acknowledgement.
-- This migration creates the protected data model only. Narrow mutation RPCs are
-- introduced after station operations and command boundaries are defined.
begin;

set local search_path = pg_catalog, public, extensions;

create table public.irrigation_schedules (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  station_id uuid not null,
  field_id uuid not null,
  scheduled_at timestamptz not null,
  scheduled_end_at timestamptz not null,
  planned_duration_seconds integer not null,
  remaining_duration_seconds integer not null,
  auto_restart_after_power_loss boolean not null,
  status text not null default 'pending',
  version integer not null default 1,
  hold_reason text,
  held_at timestamptz,
  claim_token uuid,
  claimed_at timestamptz,
  claim_expires_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete restrict,
  cancellation_reason text,
  created_by uuid not null references auth.users(id) on delete restrict,
  updated_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint irrigation_schedules_id_farm_unique unique (id, farm_id),
  constraint irrigation_schedules_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint irrigation_schedules_field_same_farm
    foreign key (field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  constraint irrigation_schedules_duration_positive
    check (planned_duration_seconds > 0),
  constraint irrigation_schedules_end_after_start
    check (scheduled_end_at > scheduled_at),
  constraint irrigation_schedules_remaining_valid
    check (
      remaining_duration_seconds >= 0
      and remaining_duration_seconds <= planned_duration_seconds
    ),
  constraint irrigation_schedules_status_valid
    check (status in (
      'pending', 'held', 'starting', 'running', 'paused',
      'cancelling', 'completed', 'cancelled', 'failed'
    )),
  constraint irrigation_schedules_version_positive
    check (version > 0),
  constraint irrigation_schedules_hold_reason_length
    check (hold_reason is null or pg_catalog.length(hold_reason) <= 500),
  constraint irrigation_schedules_claim_consistency
    check (
      (claim_token is null and claimed_at is null and claim_expires_at is null)
      or (
        claim_token is not null
        and claimed_at is not null
        and claim_expires_at is not null
        and claim_expires_at > claimed_at
      )
    ),
  constraint irrigation_schedules_cancellation_consistency
    check (
      (cancelled_at is null and cancelled_by is null)
      or (cancelled_at is not null and cancelled_by is not null)
    ),
  constraint irrigation_schedules_cancellation_reason_length
    check (cancellation_reason is null or pg_catalog.length(cancellation_reason) <= 500),
  constraint irrigation_schedules_held_reason_required
    check (
      status <> 'held'
      or (held_at is not null and hold_reason is not null
          and pg_catalog.length(pg_catalog.btrim(hold_reason)) > 0)
    ),
  constraint irrigation_schedules_cancelled_attribution_required
    check (
      (status = 'cancelled' and cancelled_at is not null and cancelled_by is not null)
      or (status <> 'cancelled' and cancelled_at is null and cancelled_by is null)
    ),
  constraint irrigation_schedules_station_window_no_overlap
    exclude using gist (
      farm_id with =,
      station_id with =,
      pg_catalog.tstzrange(scheduled_at, scheduled_end_at, '[)') with &&
    )
    where (status in ('pending', 'starting', 'running', 'cancelling'))
);

-- Compute the end as an absolute elapsed-second offset. Avoid a generated
-- timestamptz + interval expression: PostgreSQL marks that expression
-- timezone-stable rather than immutable, and DST must not change duration.
create function public.set_irrigation_schedule_end_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.scheduled_end_at := pg_catalog.to_timestamp(
    pg_catalog.date_part('epoch', new.scheduled_at)
    + new.planned_duration_seconds
  );
  return new;
end;
$$;

revoke all on function public.set_irrigation_schedule_end_at()
  from public, anon, authenticated, service_role;

create trigger irrigation_schedules_set_end_at
before insert or update of scheduled_at, planned_duration_seconds
on public.irrigation_schedules
for each row execute function public.set_irrigation_schedule_end_at();

create index irrigation_schedules_field_timeline_idx
  on public.irrigation_schedules (farm_id, field_id, scheduled_at desc);

create index irrigation_schedules_due_idx
  on public.irrigation_schedules (scheduled_at, farm_id, station_id)
  where status = 'pending';

create index irrigation_schedules_station_status_idx
  on public.irrigation_schedules (farm_id, station_id, status, scheduled_at);

create trigger irrigation_schedules_set_updated_at
before update on public.irrigation_schedules
for each row execute function public.set_updated_at();

-- Immutable snapshots make acknowledgements specific to the exact plan that
-- was reviewed. A later edit/reschedule creates a new version.
create table public.irrigation_schedule_versions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  schedule_id uuid not null,
  version integer not null,
  station_id uuid not null,
  field_id uuid not null,
  scheduled_at timestamptz not null,
  planned_duration_seconds integer not null,
  auto_restart_after_power_loss boolean not null,
  changed_by uuid not null references auth.users(id) on delete restrict,
  change_reason text,
  created_at timestamptz not null default pg_catalog.now(),
  constraint irrigation_schedule_versions_id_farm_schedule_unique
    unique (id, farm_id, schedule_id),
  constraint irrigation_schedule_versions_schedule_version_unique
    unique (schedule_id, farm_id, version),
  constraint irrigation_schedule_versions_schedule_same_farm
    foreign key (schedule_id, farm_id)
    references public.irrigation_schedules(id, farm_id) on delete restrict,
  constraint irrigation_schedule_versions_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint irrigation_schedule_versions_field_same_farm
    foreign key (field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  constraint irrigation_schedule_versions_version_positive
    check (version > 0),
  constraint irrigation_schedule_versions_duration_positive
    check (planned_duration_seconds > 0),
  constraint irrigation_schedule_versions_reason_length
    check (change_reason is null or pg_catalog.length(change_reason) <= 500)
);

create index irrigation_schedule_versions_timeline_idx
  on public.irrigation_schedule_versions (farm_id, schedule_id, version desc);

create function public.guard_immutable_irrigation_schedule_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = '23514',
    message = 'irrigation_schedule_version_is_immutable';
end;
$$;

revoke all on function public.guard_immutable_irrigation_schedule_version()
  from public, anon, authenticated, service_role;

create trigger irrigation_schedule_versions_immutable
before update or delete on public.irrigation_schedule_versions
for each row execute function public.guard_immutable_irrigation_schedule_version();

-- Append-only schedule lifecycle/action history. System/scheduler actions do
-- not impersonate a human actor.
create table public.irrigation_schedule_history (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  schedule_id uuid not null,
  schedule_version_id uuid,
  event_type text not null,
  previous_status text,
  new_status text,
  actor_type text not null,
  actor_user_id uuid references auth.users(id) on delete restrict,
  reason text,
  metadata jsonb,
  occurred_at timestamptz not null default pg_catalog.now(),
  constraint irrigation_schedule_history_schedule_same_farm
    foreign key (schedule_id, farm_id)
    references public.irrigation_schedules(id, farm_id) on delete restrict,
  constraint irrigation_schedule_history_version_same_schedule
    foreign key (schedule_version_id, farm_id, schedule_id)
    references public.irrigation_schedule_versions(id, farm_id, schedule_id)
    on delete restrict,
  constraint irrigation_schedule_history_event_nonempty
    check (pg_catalog.length(pg_catalog.btrim(event_type)) > 0),
  constraint irrigation_schedule_history_previous_status_valid
    check (
      previous_status is null
      or previous_status in (
        'pending', 'held', 'starting', 'running', 'paused',
        'cancelling', 'completed', 'cancelled', 'failed'
      )
    ),
  constraint irrigation_schedule_history_new_status_valid
    check (
      new_status is null
      or new_status in (
        'pending', 'held', 'starting', 'running', 'paused',
        'cancelling', 'completed', 'cancelled', 'failed'
      )
    ),
  constraint irrigation_schedule_history_actor_valid
    check (
      (actor_type = 'user' and actor_user_id is not null)
      or (actor_type in ('system', 'scheduler') and actor_user_id is null)
    ),
  constraint irrigation_schedule_history_actor_type_valid
    check (actor_type in ('user', 'system', 'scheduler')),
  constraint irrigation_schedule_history_reason_length
    check (reason is null or pg_catalog.length(reason) <= 500),
  constraint irrigation_schedule_history_metadata_object
    check (
      metadata is null
      or (
        pg_catalog.jsonb_typeof(metadata) = 'object'
        and pg_catalog.pg_column_size(metadata) <= 4096
      )
    )
);

create index irrigation_schedule_history_schedule_time_idx
  on public.irrigation_schedule_history (farm_id, schedule_id, occurred_at desc);

create index irrigation_schedule_history_farm_time_idx
  on public.irrigation_schedule_history (farm_id, occurred_at desc);

create function public.guard_immutable_irrigation_schedule_history()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = '23514',
    message = 'irrigation_schedule_history_is_immutable';
end;
$$;

revoke all on function public.guard_immutable_irrigation_schedule_history()
  from public, anon, authenticated, service_role;

create trigger irrigation_schedule_history_immutable
before update or delete on public.irrigation_schedule_history
for each row execute function public.guard_immutable_irrigation_schedule_history();

-- Scheduled acknowledgement is tied to one immutable schedule version.
-- The acknowledgement records human responsibility, never physical proof.
create table public.routing_acknowledgements (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null,
  schedule_id uuid not null,
  schedule_version_id uuid not null,
  acknowledged_by uuid not null references auth.users(id) on delete restrict,
  acknowledged_at timestamptz not null default pg_catalog.now(),
  note text,
  constraint routing_acknowledgements_schedule_version_unique
    unique (schedule_version_id),
  constraint routing_acknowledgements_schedule_same_farm
    foreign key (schedule_id, farm_id)
    references public.irrigation_schedules(id, farm_id) on delete restrict,
  constraint routing_acknowledgements_version_same_schedule
    foreign key (schedule_version_id, farm_id, schedule_id)
    references public.irrigation_schedule_versions(id, farm_id, schedule_id)
    on delete restrict,
  constraint routing_acknowledgements_note_length
    check (note is null or pg_catalog.length(note) <= 500)
);

create index routing_acknowledgements_schedule_idx
  on public.routing_acknowledgements (farm_id, schedule_id, acknowledged_at desc);

create function public.guard_immutable_routing_acknowledgement()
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

alter table public.irrigation_schedules enable row level security;
alter table public.irrigation_schedule_versions enable row level security;
alter table public.irrigation_schedule_history enable row level security;
alter table public.routing_acknowledgements enable row level security;

create policy irrigation_schedules_select_farm_members
on public.irrigation_schedules for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.read'));

create policy irrigation_schedule_versions_select_farm_members
on public.irrigation_schedule_versions for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.audit.read'));

create policy irrigation_schedule_history_select_farm_members
on public.irrigation_schedule_history for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.audit.read'));

create policy routing_acknowledgements_select_farm_members
on public.routing_acknowledgements for select to authenticated
using (public.has_farm_permission(farm_id, 'farm.audit.read'));

revoke all on public.irrigation_schedules,
  public.irrigation_schedule_versions,
  public.irrigation_schedule_history,
  public.routing_acknowledgements
  from public, anon, authenticated, service_role;

grant select (
  id, farm_id, station_id, field_id, scheduled_at, planned_duration_seconds,
  scheduled_end_at, remaining_duration_seconds, auto_restart_after_power_loss,
  status, version, hold_reason, held_at, claim_token, claimed_at,
  claim_expires_at, cancelled_at, cancelled_by, cancellation_reason,
  created_by, updated_by, created_at, updated_at
) on public.irrigation_schedules to authenticated;

grant select (
  id, farm_id, schedule_id, version, station_id, field_id, scheduled_at,
  planned_duration_seconds, auto_restart_after_power_loss, changed_by,
  change_reason, created_at
) on public.irrigation_schedule_versions to authenticated;

grant select (
  id, farm_id, schedule_id, schedule_version_id, event_type,
  previous_status, new_status, actor_type, actor_user_id, reason,
  metadata, occurred_at
) on public.irrigation_schedule_history to authenticated;

grant select (
  id, farm_id, schedule_id, schedule_version_id,
  acknowledged_by, acknowledged_at, note
) on public.routing_acknowledgements to authenticated;

commit;
