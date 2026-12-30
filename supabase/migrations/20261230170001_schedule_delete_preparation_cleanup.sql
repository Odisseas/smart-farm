create or replace function public.delete_irrigation_schedule(
  p_farm_id uuid,
  p_schedule_id uuid,
  p_keep_record boolean,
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
  v_schedule public.irrigation_schedules%rowtype;
  v_initial_station_id uuid;
  v_farm_archived_at timestamptz;
  v_existing public.irrigation_schedule_action_requests%rowtype;
begin
  if v_actor is null then raise exception 'authentication_required' using errcode = '28000'; end if;
  if p_farm_id is null or p_schedule_id is null or p_keep_record is null
     or p_reason is null or char_length(btrim(p_reason)) not between 1 and 500
     or p_idempotency_key is null then
    raise exception 'invalid_irrigation_schedule_request' using errcode = '22023';
  end if;
  select f.archived_at into v_farm_archived_at from public.farms f where f.id = p_farm_id for update;
  if not found then raise exception 'farm_not_found' using errcode = 'P0002'; end if;
  if v_farm_archived_at is not null then raise exception 'farm_archived' using errcode = '55000'; end if;
  if not public.has_farm_permission(p_farm_id, 'farm.irrigation.schedules.manage') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;
  select r.* into v_existing from public.irrigation_schedule_action_requests r
  where r.farm_id = p_farm_id and r.actor_user_id = v_actor and r.idempotency_key = p_idempotency_key for update;
  if found then
    if v_existing.action_type <> 'cancel' or v_existing.schedule_id <> p_schedule_id then
      raise exception 'idempotency_key_reused_for_different_schedule_action' using errcode = '23505';
    end if;
    return v_existing.schedule_id;
  end if;
  select s.station_id into v_initial_station_id from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id;
  if not found then raise exception 'schedule_not_found' using errcode = 'P0002'; end if;
  perform 1 from public.pump_stations ps where ps.id = v_initial_station_id and ps.farm_id = p_farm_id for update;
  select s.* into v_schedule from public.irrigation_schedules s
  where s.id = p_schedule_id and s.farm_id = p_farm_id for update;
  if not found then raise exception 'schedule_not_found' using errcode = 'P0002'; end if;
  if v_schedule.station_id is distinct from v_initial_station_id then
    raise exception 'schedule_changed_during_delete_retry' using errcode = '40001';
  end if;
  if v_schedule.status not in ('pending', 'held', 'paused') then
    raise exception 'schedule_not_deletable_in_current_state' using errcode = '55000';
  end if;
  if v_schedule.status = 'paused' and not p_keep_record then
    raise exception 'paused_schedule_must_retain_operational_history' using errcode = '55000';
  end if;

  if p_keep_record then
    update public.irrigation_schedules
    set status = 'cancelled', cancelled_at = now(), cancelled_by = v_actor,
        cancellation_reason = btrim(p_reason), hold_reason = null, held_at = null,
        claim_token = null, claimed_at = null, claim_expires_at = null, updated_by = v_actor
    where id = p_schedule_id and farm_id = p_farm_id;
    insert into public.irrigation_schedule_history (
      farm_id, schedule_id, schedule_version_id, event_type, previous_status,
      new_status, actor_type, actor_user_id, reason
    ) values (
      p_farm_id, p_schedule_id,
      (select sv.id from public.irrigation_schedule_versions sv
       where sv.farm_id = p_farm_id and sv.schedule_id = p_schedule_id and sv.version = v_schedule.version),
      case when v_schedule.status = 'paused' then 'stopped' else 'cancelled' end,
      v_schedule.status, 'cancelled', 'user', v_actor, btrim(p_reason)
    );
  else
    if exists (select 1 from public.station_operations so where so.farm_id = p_farm_id and so.schedule_id = p_schedule_id)
       or exists (
         select 1 from public.station_operations so
         join public.irrigation_schedule_versions sv on sv.id = so.schedule_version_id and sv.farm_id = so.farm_id
         where so.farm_id = p_farm_id and sv.schedule_id = p_schedule_id
       ) then
      raise exception 'schedule_has_operational_history_keep_record_instead' using errcode = '55000';
    end if;
    if exists (select 1 from public.alerts a where a.farm_id = p_farm_id and a.schedule_id = p_schedule_id) then
      raise exception 'schedule_has_alert_history_keep_record_instead' using errcode = '55000';
    end if;
    delete from public.device_plan_items where farm_id = p_farm_id and schedule_id = p_schedule_id;
    delete from public.field_preparation_acknowledgements where farm_id = p_farm_id and schedule_id = p_schedule_id;
    delete from public.routing_acknowledgements where farm_id = p_farm_id and schedule_id = p_schedule_id;
    delete from public.irrigation_schedule_action_requests where farm_id = p_farm_id and schedule_id = p_schedule_id;
    delete from public.irrigation_schedule_history where farm_id = p_farm_id and schedule_id = p_schedule_id;
    delete from public.irrigation_schedule_versions where farm_id = p_farm_id and schedule_id = p_schedule_id;
    delete from public.irrigation_schedules where farm_id = p_farm_id and id = p_schedule_id;
    return p_schedule_id;
  end if;

  insert into public.irrigation_schedule_action_requests (
    farm_id, actor_user_id, idempotency_key, action_type, schedule_id, result_id
  ) values (p_farm_id, v_actor, p_idempotency_key, 'cancel', p_schedule_id, p_schedule_id);
  return p_schedule_id;
end;
$$;