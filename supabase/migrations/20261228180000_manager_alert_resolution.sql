-- Add Manager-only manual alert resolution and expose its permission.
begin;

create or replace function public.has_farm_permission(p_farm_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.farm_members fm
    join public.farm_member_roles fmr
      on fmr.farm_member_id = fm.id
    where fm.farm_id = p_farm_id
      and fm.user_id = auth.uid()
      and fm.ended_at is null
      and fmr.revoked_at is null
      and case p_permission
        when 'farm.read' then
          fmr.role in ('owner', 'manager', 'operator', 'viewer')
        when 'farm.audit.read' then
          fmr.role in ('owner', 'manager', 'operator', 'viewer')
        when 'farm.members.read' then
          fmr.role in ('owner', 'manager')
        when 'farm.invitations.read' then
          fmr.role in ('owner', 'manager')
        when 'farm.invitations.manage' then
          fmr.role in ('owner', 'manager')
        when 'farm.settings.manage' then
          fmr.role = 'manager'
        when 'farm.archive' then
          fmr.role = 'owner'
        when 'farm.restore' then
          fmr.role = 'owner'
        when 'farm.delete' then
          fmr.role = 'owner'
        when 'farm.members.manage_non_owner' then
          fmr.role in ('owner', 'manager')
        when 'farm.owners.manage' then
          fmr.role = 'owner'
        when 'farm.ownership.transfer' then
          fmr.role = 'owner'
        when 'farm.structure.manage' then
          fmr.role = 'manager'
        when 'farm.hardware.manage' then
          fmr.role = 'manager'
        when 'farm.safety.manage' then
          fmr.role = 'manager'
        when 'farm.alert_rules.manage' then
          fmr.role = 'manager'
        when 'farm.alerts.resolve' then
          fmr.role = 'manager'
        when 'farm.irrigation.operate' then
          fmr.role in ('manager', 'operator')
        when 'farm.irrigation.schedules.manage' then
          fmr.role in ('manager', 'operator')
        when 'farm.alerts.acknowledge' then
          fmr.role in ('owner', 'manager', 'operator', 'viewer')
        else false
      end
  );
$$;

create or replace function public.resolve_farm_alert(
  p_alert_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_alert public.alerts%rowtype;
  v_resolved_alert_id uuid;
  v_occurred_at timestamptz := pg_catalog.clock_timestamp();
  v_reason text := nullif(pg_catalog.btrim(p_reason), '');
begin
  if v_actor is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_alert_id is null or v_reason is null or pg_catalog.length(v_reason) > 500 then
    raise exception 'invalid_alert_resolution_reason' using errcode = '22023';
  end if;

  select a.* into v_alert
  from public.alerts a
  where a.id = p_alert_id
  for update;
  if not found then
    raise exception 'alert_not_found' using errcode = 'P0002';
  end if;

  if not public.has_farm_permission(v_alert.farm_id, 'farm.alerts.resolve') then
    raise exception 'insufficient_farm_permissions' using errcode = '42501';
  end if;

  if v_alert.status = 'resolved' then
    return v_alert.id;
  end if;

  v_resolved_alert_id := public.emit_operational_alert_event(
    p_farm_id => v_alert.farm_id,
    p_station_id => v_alert.station_id,
    p_schedule_id => v_alert.schedule_id,
    p_operation_id => v_alert.operation_id,
    p_source_type => v_alert.source_type,
    p_category => v_alert.category,
    p_severity => v_alert.severity,
    p_deduplication_key => v_alert.deduplication_key,
    p_source_event_key => 'manual_alert_resolution:' || p_alert_id::text,
    p_source_event_id => p_alert_id,
    p_event_type => 'manual_resolution',
    p_title => pg_catalog.left('Resolved: ' || v_alert.title, 160),
    p_summary => v_reason,
    p_occurred_at => v_occurred_at,
    p_context => pg_catalog.jsonb_build_object(
      'actor_user_id', v_actor,
      'resolution_reason', v_reason,
      'original_title', v_alert.title
    ),
    p_resolve => true
  );

  update public.alerts
  set title = v_alert.title,
      summary = v_alert.summary,
      resolved_reason = v_reason
  where id = v_resolved_alert_id
    and farm_id = v_alert.farm_id;

  return v_resolved_alert_id;
end;
$$;

revoke all on function public.resolve_farm_alert(uuid,text)
  from public, anon, service_role;
grant execute on function public.resolve_farm_alert(uuid,text)
  to authenticated;

comment on function public.resolve_farm_alert(uuid,text)
  is 'Allows Managers to resolve an operational alert with a required reason. Records an immutable alert event and leaves acknowledgement records intact.';

commit;
