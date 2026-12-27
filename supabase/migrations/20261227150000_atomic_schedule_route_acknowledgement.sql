-- Keep schedule replacement and its routing acknowledgement in one transaction.
-- If the physical route is not still confirmed ON, no schedule or stop request
-- is committed. This is especially important for deferred stop-at-start choices.
begin;

create function public.create_irrigation_schedule_with_operation_resolution_and_routing(
  p_farm_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_scheduled_at timestamptz,
  p_planned_duration_seconds integer,
  p_auto_restart_after_power_loss boolean,
  p_reason text,
  p_idempotency_key uuid,
  p_junction_id uuid,
  p_operation_resolution text default 'none',
  p_note text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_schedule_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_junction_id is null or (p_note is not null and pg_catalog.length(p_note) > 500) then
    raise exception 'invalid_routing_acknowledgement' using errcode = '22023';
  end if;

  v_schedule_id := public.create_irrigation_schedule_with_operation_resolution(
    p_farm_id,
    p_station_id,
    p_field_id,
    p_scheduled_at,
    p_planned_duration_seconds,
    p_auto_restart_after_power_loss,
    p_reason,
    p_idempotency_key,
    p_operation_resolution
  );

  perform public.acknowledge_scheduled_routing(
    p_farm_id,
    v_schedule_id,
    p_junction_id,
    p_note
  );

  return v_schedule_id;
end;
$$;

revoke all on function public.create_irrigation_schedule_with_operation_resolution_and_routing(
  uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid, uuid, text, text
) from public, anon, service_role;
grant execute on function public.create_irrigation_schedule_with_operation_resolution_and_routing(
  uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid, uuid, text, text
) to authenticated;

create function public.edit_irrigation_schedule_with_operation_resolution_and_routing(
  p_farm_id uuid,
  p_schedule_id uuid,
  p_station_id uuid,
  p_field_id uuid,
  p_scheduled_at timestamptz,
  p_planned_duration_seconds integer,
  p_auto_restart_after_power_loss boolean,
  p_reason text,
  p_idempotency_key uuid,
  p_junction_id uuid,
  p_operation_resolution text default 'none',
  p_note text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_schedule_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_junction_id is null or (p_note is not null and pg_catalog.length(p_note) > 500) then
    raise exception 'invalid_routing_acknowledgement' using errcode = '22023';
  end if;

  v_schedule_id := public.edit_irrigation_schedule_with_operation_resolution(
    p_farm_id,
    p_schedule_id,
    p_station_id,
    p_field_id,
    p_scheduled_at,
    p_planned_duration_seconds,
    p_auto_restart_after_power_loss,
    p_reason,
    p_idempotency_key,
    p_operation_resolution
  );

  perform public.acknowledge_scheduled_routing(
    p_farm_id,
    v_schedule_id,
    p_junction_id,
    p_note
  );

  return v_schedule_id;
end;
$$;

revoke all on function public.edit_irrigation_schedule_with_operation_resolution_and_routing(
  uuid, uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid, uuid, text, text
) from public, anon, service_role;
grant execute on function public.edit_irrigation_schedule_with_operation_resolution_and_routing(
  uuid, uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid, uuid, text, text
) to authenticated;

comment on function public.create_irrigation_schedule_with_operation_resolution_and_routing(
  uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid, uuid, text, text
) is 'Creates a schedule, resolves an explicitly confirmed active-operation conflict, and acknowledges the exact current junction generation atomically.';
comment on function public.edit_irrigation_schedule_with_operation_resolution_and_routing(
  uuid, uuid, uuid, uuid, timestamptz, integer, boolean, text, uuid, uuid, text, text
) is 'Edits a pending or held schedule, resolves an explicitly confirmed active-operation conflict, and acknowledges the exact current junction generation atomically.';

commit;
