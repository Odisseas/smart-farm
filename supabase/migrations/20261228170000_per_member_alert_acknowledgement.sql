-- Per-member alert acknowledgement. Acknowledging an alert never resolves it.
begin;

create or replace function public.acknowledge_farm_alert(
  p_farm_id uuid,
  p_alert_id uuid,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_membership_id uuid;
  v_acknowledgement_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_farm_id is null or p_alert_id is null
     or (p_note is not null and pg_catalog.length(p_note) > 500) then
    raise exception 'invalid_alert_acknowledgement' using errcode = '22023';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.alerts.acknowledge') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  select fm.id into v_membership_id
  from public.farm_members fm
  where fm.farm_id = p_farm_id
    and fm.user_id = v_actor
    and fm.ended_at is null
  order by fm.joined_at desc
  limit 1
  for share;
  if not found then
    raise exception 'active_farm_membership_required' using errcode = '42501';
  end if;

  perform 1 from public.alerts a
  where a.id = p_alert_id and a.farm_id = p_farm_id
  for share;
  if not found then
    raise exception 'alert_not_found' using errcode = 'P0002';
  end if;

  insert into public.alert_acknowledgements (
    farm_id, alert_id, farm_member_id, acknowledged_by_user_id, note
  ) values (
    p_farm_id, p_alert_id, v_membership_id, v_actor, nullif(pg_catalog.btrim(p_note), '')
  )
  on conflict (alert_id, farm_member_id) do nothing
  returning id into v_acknowledgement_id;

  if v_acknowledgement_id is null then
    select aa.id into v_acknowledgement_id
    from public.alert_acknowledgements aa
    where aa.farm_id = p_farm_id
      and aa.alert_id = p_alert_id
      and aa.farm_member_id = v_membership_id;
  end if;

  return v_acknowledgement_id;
end;
$$;

revoke all on function public.acknowledge_farm_alert(uuid,uuid,text)
  from public, anon, service_role;
grant execute on function public.acknowledge_farm_alert(uuid,uuid,text)
  to authenticated;

comment on function public.acknowledge_farm_alert(uuid,uuid,text)
  is 'Records one idempotent acknowledgement per active farm member and alert. It never changes alert status or resolves the incident.';

commit;
