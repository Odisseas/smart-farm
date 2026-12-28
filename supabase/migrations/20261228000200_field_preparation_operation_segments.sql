-- Allow evidence-confirmed field segments to reference an immutable operator
-- preparation acknowledgement instead of the legacy single-junction route.
-- Legacy routing acknowledgements remain valid for historical operations.
begin;

alter table public.field_preparation_acknowledgements
  add constraint field_preparation_ack_segment_context_unique
  unique (id, farm_id, station_id, field_id);

alter table public.field_irrigation_segments
  alter column routing_acknowledgement_id drop not null,
  add column preparation_acknowledgement_id uuid,
  add constraint field_irrigation_segment_preparation_context_fk
    foreign key (
      preparation_acknowledgement_id, farm_id, station_id, field_id
    ) references public.field_preparation_acknowledgements (
      id, farm_id, station_id, field_id
    ) on delete restrict,
  add constraint field_irrigation_segment_exactly_one_ack_check
    check (
      (routing_acknowledgement_id is not null
       and preparation_acknowledgement_id is null)
      or
      (routing_acknowledgement_id is null
       and preparation_acknowledgement_id is not null)
    );

create or replace function public.guard_field_irrigation_segment_close_only()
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
     or new.preparation_acknowledgement_id is distinct from old.preparation_acknowledgement_id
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

create or replace function public.validate_field_irrigation_segment_routing_context()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ack public.routing_acknowledgements%rowtype;
  v_preparation public.field_preparation_acknowledgements%rowtype;
  v_previous_segment_ended_at timestamptz;
  v_parent_segment_id uuid;
  v_operation_schedule_id uuid;
  v_operation_schedule_version_id uuid;
  v_operation_resume_parent_id uuid;
  v_expected_start_source text;
begin
  select o.schedule_id, o.schedule_version_id, o.resumed_from_operation_id
    into v_operation_schedule_id, v_operation_schedule_version_id,
         v_operation_resume_parent_id
  from public.station_operations o
  where o.id = new.operation_id
    and o.farm_id = new.farm_id
    and o.station_id = new.station_id;

  if not found then
    raise exception using errcode = '23503',
      message = 'field_segment_operation_not_found';
  end if;

  if new.preparation_acknowledgement_id is not null then
    select a.* into v_preparation
    from public.field_preparation_acknowledgements a
    where a.id = new.preparation_acknowledgement_id
      and a.farm_id = new.farm_id
      and a.station_id = new.station_id
      and a.field_id = new.field_id;

    if not found then
      raise exception using errcode = '23514',
        message = 'field_segment_preparation_acknowledgement_context_mismatch';
    end if;

    if v_preparation.acknowledgement_type = 'scheduled_start' then
      if v_operation_schedule_id is distinct from v_preparation.schedule_id
         or v_operation_schedule_version_id is distinct from v_preparation.schedule_version_id
         or new.start_source <> 'scheduled' then
        raise exception using errcode = '23514',
          message = 'field_segment_scheduled_preparation_context_mismatch';
      end if;
    elsif v_preparation.acknowledgement_type in ('manual_start', 'resume') then
      v_expected_start_source := case
        when v_preparation.acknowledgement_type = 'resume' then 'resume'
        else 'manual'
      end;
      if v_preparation.operation_id is distinct from new.operation_id
         or v_operation_schedule_id is not null
         or new.start_source is distinct from v_expected_start_source then
        raise exception using errcode = '23514',
          message = 'field_segment_manual_preparation_context_mismatch';
      end if;
    else
      raise exception using errcode = '23514',
        message = 'field_segment_preparation_acknowledgement_type_invalid';
    end if;

    return new;
  end if;

  -- Compatibility path for immutable legacy segments only. New operations
  -- will be switched to preparation acknowledgements by the lifecycle RPCs.
  select a.* into v_ack
  from public.routing_acknowledgements a
  where a.id = new.routing_acknowledgement_id
    and a.farm_id = new.farm_id;

  if not found
     or v_ack.station_id <> new.station_id
     or v_ack.target_field_id <> new.field_id then
    raise exception using errcode = '23514',
      message = 'field_segment_routing_acknowledgement_context_mismatch';
  end if;

  if v_ack.acknowledgement_type = 'scheduled_start' then
    if v_operation_schedule_id is distinct from v_ack.schedule_id
       or v_operation_schedule_version_id is distinct from v_ack.schedule_version_id
       or new.start_source not in ('scheduled', 'resume', 'automatic_power_recovery', 'local_controller') then
      raise exception using errcode = '23514',
        message = 'field_segment_scheduled_routing_context_mismatch';
    end if;
  elsif v_ack.acknowledgement_type = 'manual_start' then
    if (
      v_ack.operation_id is distinct from new.operation_id
      and not (
        new.start_source = 'automatic_power_recovery'
        and v_ack.operation_id = v_operation_resume_parent_id
      )
    ) or new.start_source not in ('manual', 'resume', 'automatic_power_recovery') then
      raise exception using errcode = '23514',
        message = 'field_segment_manual_routing_context_mismatch';
    end if;
  elsif v_ack.acknowledgement_type = 'field_switch' then
    if new.start_source = 'field_switch'
       and v_ack.operation_id = new.operation_id then
      select s.ended_at into v_previous_segment_ended_at
      from public.field_irrigation_segments s
      where s.farm_id = new.farm_id
        and s.station_id = new.station_id
        and s.operation_id = new.operation_id
        and s.field_id = v_ack.previous_field_id
        and s.ended_at is not null
      order by s.ended_at desc limit 1;

      if not found or v_previous_segment_ended_at is distinct from new.started_at then
        raise exception using errcode = '23514',
          message = 'field_segment_switch_previous_segment_mismatch';
      end if;
    elsif new.start_source = 'automatic_power_recovery'
       and v_ack.operation_id = v_operation_resume_parent_id then
      select s.id into v_parent_segment_id
      from public.field_irrigation_segments s
      where s.farm_id = new.farm_id
        and s.station_id = new.station_id
        and s.operation_id = v_operation_resume_parent_id
        and s.field_id = new.field_id
        and s.routing_acknowledgement_id = new.routing_acknowledgement_id
        and s.ended_at is not null
      order by s.started_at desc limit 1;

      if not found then
        raise exception using errcode = '23514',
          message = 'field_segment_recovery_route_lineage_missing';
      end if;
    else
      raise exception using errcode = '23514',
        message = 'field_segment_switch_routing_context_mismatch';
    end if;
  else
    raise exception using errcode = '23514',
      message = 'field_segment_routing_acknowledgement_type_invalid';
  end if;

  return new;
end;
$$;

comment on column public.field_irrigation_segments.preparation_acknowledgement_id is
  'Immutable operator attestation for the field valve attachment set; not proof of physical valve positions.';

commit;
