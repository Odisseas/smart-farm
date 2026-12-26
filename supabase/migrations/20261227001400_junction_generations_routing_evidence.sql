-- Preserve retired physical junction generations and bind routing acknowledgements
-- to the exact junction indicators observed when the user confirms the route.
begin;

set local search_path = pg_catalog, public;

-- A retired physical connection remains historical; a replacement may be
-- registered as a new active generation for the same station/field pair.
drop index public.station_field_junctions_station_field_uidx;
create unique index station_field_junctions_one_active_per_station_field_uidx
  on public.station_field_junctions (farm_id, station_id, field_id)
  where retired_at is null;

alter table public.station_field_junctions
  add constraint station_field_junctions_id_farm_station_field_unique
  unique (id, farm_id, station_id, field_id);

alter table public.routing_acknowledgements
  add column junction_id uuid not null,
  add column junction_reported_status_at_ack text not null,
  add column junction_updated_at_at_ack timestamptz not null,
  add column previous_junction_id uuid,
  add column previous_junction_reported_status_at_ack text,
  add column previous_junction_updated_at_at_ack timestamptz,
  add column idempotency_key uuid;

alter table public.routing_acknowledgements
  add constraint routing_ack_destination_junction_same_context
    foreign key (junction_id, farm_id, station_id, target_field_id)
    references public.station_field_junctions(id, farm_id, station_id, field_id)
    on delete restrict,
  add constraint routing_ack_previous_junction_same_context
    foreign key (previous_junction_id, farm_id, station_id, previous_field_id)
    references public.station_field_junctions(id, farm_id, station_id, field_id)
    on delete restrict,
  add constraint routing_ack_destination_status_on
    check (junction_reported_status_at_ack = 'on'),
  add constraint routing_ack_junction_snapshot_consistency
    check (
      (acknowledgement_type = 'field_switch'
        and previous_junction_id is not null
        and previous_junction_id <> junction_id
        and previous_junction_reported_status_at_ack = 'off'
        and previous_junction_updated_at_at_ack is not null)
      or
      (acknowledgement_type <> 'field_switch'
        and previous_junction_id is null
        and previous_junction_reported_status_at_ack is null
        and previous_junction_updated_at_at_ack is null)
    ),
  add constraint routing_ack_operation_idempotency_consistency
    check (
      (operation_id is null and idempotency_key is null)
      or (operation_id is not null and idempotency_key is not null)
    );

create unique index routing_acknowledgements_operation_idempotency_uidx
  on public.routing_acknowledgements (farm_id, operation_id, idempotency_key)
  where operation_id is not null;

create unique index field_irrigation_segments_routing_ack_uidx
  on public.field_irrigation_segments (routing_acknowledgement_id);

create function public.validate_routing_acknowledgement_junction_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_destination_status text;
  v_destination_updated_at timestamptz;
  v_destination_retired_at timestamptz;
  v_previous_status text;
  v_previous_updated_at timestamptz;
  v_previous_retired_at timestamptz;
begin
  -- Status changes and retirement RPCs take the same station lock.
  perform 1
  from public.pump_stations s
  where s.id = new.station_id
    and s.farm_id = new.farm_id
  for update;

  if not found then
    raise exception using
      errcode = '23503',
      message = 'routing_ack_station_not_found';
  end if;

  select j.reported_status, j.updated_at, j.retired_at
    into v_destination_status, v_destination_updated_at, v_destination_retired_at
  from public.station_field_junctions j
  where j.id = new.junction_id
    and j.farm_id = new.farm_id
    and j.station_id = new.station_id
    and j.field_id = new.target_field_id
  for share;

  if not found
     or v_destination_retired_at is not null
     or v_destination_status is distinct from new.junction_reported_status_at_ack
     or v_destination_updated_at is distinct from new.junction_updated_at_at_ack then
    raise exception using
      errcode = '23514',
      message = 'routing_ack_destination_junction_snapshot_stale';
  end if;

  if new.acknowledgement_type = 'field_switch' then
    select j.reported_status, j.updated_at, j.retired_at
      into v_previous_status, v_previous_updated_at, v_previous_retired_at
    from public.station_field_junctions j
    where j.id = new.previous_junction_id
      and j.farm_id = new.farm_id
      and j.station_id = new.station_id
      and j.field_id = new.previous_field_id
    for share;

    if not found
       or v_previous_retired_at is not null
       or v_previous_status is distinct from new.previous_junction_reported_status_at_ack
       or v_previous_status <> 'off'
       or v_previous_updated_at is distinct from new.previous_junction_updated_at_at_ack then
      raise exception using
        errcode = '23514',
        message = 'routing_ack_previous_junction_snapshot_stale';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.validate_routing_acknowledgement_junction_snapshot()
  from public, anon, authenticated, service_role;

create trigger routing_acknowledgements_validate_junction_snapshot
before insert on public.routing_acknowledgements
for each row execute function public.validate_routing_acknowledgement_junction_snapshot();

comment on column public.routing_acknowledgements.junction_id is
  'Exact active destination physical-junction generation explicitly checked by the user.';
comment on column public.routing_acknowledgements.junction_reported_status_at_ack is
  'User-maintained indicator snapshot; not sensor evidence or proof of physical position.';
comment on column public.routing_acknowledgements.previous_junction_id is
  'Exact previous physical-junction generation for a field-switch acknowledgement.';
comment on column public.routing_acknowledgements.idempotency_key is
  'Client-generated idempotency key for operation-scoped routing acknowledgements.';

commit;
