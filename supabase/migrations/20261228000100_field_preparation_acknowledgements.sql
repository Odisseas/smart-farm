-- Record operator attestations for the exact station-owned valve set
-- attached to a field. These records describe what the operator acknowledged;
-- they are not evidence of physical valve position or water flow.
begin;

create table public.field_preparation_acknowledgements (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  station_id uuid not null,
  field_id uuid not null,
  schedule_id uuid,
  schedule_version_id uuid,
  operation_id uuid,
  acknowledgement_type text not null,
  junction_ids uuid[] not null,
  junction_snapshot jsonb not null,
  acknowledged_by uuid not null references auth.users(id) on delete restrict,
  acknowledged_at timestamptz not null default pg_catalog.clock_timestamp(),
  note text,
  idempotency_key uuid,
  constraint field_preparation_ack_station_same_farm
    foreign key (station_id, farm_id)
    references public.pump_stations(id, farm_id) on delete restrict,
  constraint field_preparation_ack_field_same_farm
    foreign key (field_id, farm_id)
    references public.fields(id, farm_id) on delete restrict,
  constraint field_preparation_ack_operation_context
    foreign key (operation_id, farm_id, station_id)
    references public.station_operations(id, farm_id, station_id) on delete restrict,
  constraint field_preparation_ack_schedule_context
    foreign key (schedule_version_id, farm_id, schedule_id, station_id, field_id)
    references public.irrigation_schedule_versions(id, farm_id, schedule_id, station_id, field_id)
    on delete restrict,
  constraint field_preparation_ack_context_check check (
    (acknowledgement_type in ('manual_start','resume')
      and operation_id is not null
      and schedule_id is null and schedule_version_id is null)
    or
    (acknowledgement_type = 'scheduled_start'
      and operation_id is null
      and schedule_id is not null and schedule_version_id is not null)
  ),
  constraint field_preparation_ack_valves_check check (
    pg_catalog.cardinality(junction_ids) > 0
    and not (array_position(junction_ids, null) is not null)
    and pg_catalog.jsonb_typeof(junction_snapshot) = 'array'
    and pg_catalog.jsonb_array_length(junction_snapshot) > 0
  ),
  constraint field_preparation_ack_note_length check (
    note is null or pg_catalog.length(note) <= 500
  ),
  constraint field_preparation_ack_idempotency_context check (
    (operation_id is null and idempotency_key is null)
    or (operation_id is not null and idempotency_key is not null)
  )
);

create unique index field_preparation_ack_schedule_version_uidx
  on public.field_preparation_acknowledgements(schedule_version_id)
  where schedule_version_id is not null;

create unique index field_preparation_ack_operation_idempotency_uidx
  on public.field_preparation_acknowledgements(farm_id, operation_id, idempotency_key)
  where operation_id is not null;

create index field_preparation_ack_field_history_idx
  on public.field_preparation_acknowledgements(farm_id, field_id, acknowledged_at desc);

alter table public.field_preparation_acknowledgements enable row level security;

create policy field_preparation_ack_select_farm_members
  on public.field_preparation_acknowledgements
  for select to authenticated
  using (public.has_farm_permission(farm_id, 'farm.read'));

revoke all on public.field_preparation_acknowledgements
  from public, anon, authenticated, service_role;
grant select on public.field_preparation_acknowledgements to authenticated;

create function public.reject_field_preparation_acknowledgement_mutation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'field_preparation_acknowledgements_are_immutable'
    using errcode = '55000';
end;
$$;

create trigger field_preparation_acknowledgements_immutable
before update or delete on public.field_preparation_acknowledgements
for each row execute function public.reject_field_preparation_acknowledgement_mutation();

-- Called by privileged operation/schedule RPCs. The field row lock serializes
-- this comparison with attach_junction_to_field and detach_junction_from_field,
-- both of which also lock the field before changing its attachment set.
create function public.assert_field_preparation_snapshot(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_junction_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_field_station_id uuid;
  v_expected_ids uuid[];
  v_current_ids uuid[];
  v_snapshot jsonb;
  v_requested_ids uuid[];
begin
  if p_farm_id is null or p_station_id is null or p_field_id is null
     or p_junction_ids is null or pg_catalog.cardinality(p_junction_ids) = 0
     or array_position(p_junction_ids, null) is not null then
    raise exception 'field_preparation_valves_required'
      using errcode = '22023';
  end if;

  select f.station_id into v_field_station_id
  from public.fields f
  where f.id = p_field_id and f.farm_id = p_farm_id
    and f.archived_at is null
  for update;

  if not found then
    raise exception 'field_not_found_or_archived' using errcode = 'P0002';
  end if;
  if v_field_station_id is distinct from p_station_id then
    raise exception 'field_station_connection_mismatch' using errcode = '23514';
  end if;

  select pg_catalog.array_agg(x.id order by x.id)
    into v_requested_ids
  from (select distinct unnest(p_junction_ids) as id) x;

  if pg_catalog.cardinality(v_requested_ids) <> pg_catalog.cardinality(p_junction_ids) then
    raise exception 'field_preparation_valves_must_be_unique'
      using errcode = '22023';
  end if;

  select pg_catalog.array_agg(j.id order by j.id),
         pg_catalog.jsonb_agg(
           pg_catalog.jsonb_build_object(
             'id', j.id,
             'name', j.name,
             'attached_at', l.attached_at
           ) order by j.id
         )
    into v_current_ids, v_snapshot
  from public.junction_field_links l
  join public.junctions j
    on j.id = l.junction_id
   and j.farm_id = l.farm_id
   and j.station_id = l.station_id
  where l.farm_id = p_farm_id
    and l.station_id = p_station_id
    and l.field_id = p_field_id
    and l.detached_at is null
    and j.retired_at is null;

  if v_current_ids is null or pg_catalog.cardinality(v_current_ids) = 0 then
    raise exception 'field_has_no_active_valve_attachments'
      using errcode = '23514';
  end if;

  if v_requested_ids is distinct from v_current_ids then
    raise exception 'field_preparation_valve_set_changed_refresh_and_confirm'
      using errcode = '40001';
  end if;

  return v_snapshot;
end;
$$;

revoke all on function public.assert_field_preparation_snapshot(uuid,uuid,uuid,uuid[])
  from public, anon, authenticated, service_role;

comment on table public.field_preparation_acknowledgements is
  'Immutable operator attestations for the exact field valve attachment snapshot. This is not physical valve-state evidence.';
comment on function public.assert_field_preparation_snapshot(uuid,uuid,uuid,uuid[]) is
  'Locks a field and verifies the submitted valve IDs exactly match its current active station-owned attachments; returns the names and attachment timestamps shown to the operator.';

commit;
