-- Return the complete permission snapshot for one farm in a single request.
-- The existing has_farm_permission function remains the canonical role resolver.
begin;

create or replace function public.get_farm_permissions(p_farm_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'farm.read', public.has_farm_permission(p_farm_id, 'farm.read'),
    'farm.audit.read', public.has_farm_permission(p_farm_id, 'farm.audit.read'),
    'farm.members.read', public.has_farm_permission(p_farm_id, 'farm.members.read'),
    'farm.invitations.read', public.has_farm_permission(p_farm_id, 'farm.invitations.read'),
    'farm.invitations.manage', public.has_farm_permission(p_farm_id, 'farm.invitations.manage'),
    'farm.settings.manage', public.has_farm_permission(p_farm_id, 'farm.settings.manage'),
    'farm.archive', public.has_farm_permission(p_farm_id, 'farm.archive'),
    'farm.restore', public.has_farm_permission(p_farm_id, 'farm.restore'),
    'farm.delete', public.has_farm_permission(p_farm_id, 'farm.delete'),
    'farm.members.manage_non_owner', public.has_farm_permission(p_farm_id, 'farm.members.manage_non_owner'),
    'farm.owners.manage', public.has_farm_permission(p_farm_id, 'farm.owners.manage'),
    'farm.ownership.transfer', public.has_farm_permission(p_farm_id, 'farm.ownership.transfer'),
    'farm.structure.manage', public.has_farm_permission(p_farm_id, 'farm.structure.manage'),
    'farm.hardware.manage', public.has_farm_permission(p_farm_id, 'farm.hardware.manage'),
    'farm.safety.manage', public.has_farm_permission(p_farm_id, 'farm.safety.manage'),
    'farm.alert_rules.manage', public.has_farm_permission(p_farm_id, 'farm.alert_rules.manage'),
    'farm.irrigation.operate', public.has_farm_permission(p_farm_id, 'farm.irrigation.operate'),
    'farm.irrigation.schedules.manage', public.has_farm_permission(p_farm_id, 'farm.irrigation.schedules.manage'),
    'farm.alerts.acknowledge', public.has_farm_permission(p_farm_id, 'farm.alerts.acknowledge')
  );
$$;

revoke all on function public.get_farm_permissions(uuid)
  from public, anon, service_role;
grant execute on function public.get_farm_permissions(uuid)
  to authenticated;

commit;
