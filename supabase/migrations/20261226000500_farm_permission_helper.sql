-- Canonical farm permission helper.
-- Permissions are additive across active roles. Manager inherits Operator
-- permissions; Owner does not inherit routine irrigation permissions.
begin;

create or replace function public.has_farm_permission(
  p_farm_id uuid,
  p_permission text
)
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
          fmr.role in ('owner', 'manager')
        when 'farm.archive' then
          fmr.role in ('owner', 'manager')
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
          fmr.role in ('owner', 'manager')
        when 'farm.hardware.manage' then
          fmr.role in ('owner', 'manager')
        when 'farm.safety.manage' then
          fmr.role in ('owner', 'manager')
        when 'farm.alert_rules.manage' then
          fmr.role in ('owner', 'manager')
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

revoke all on function public.has_farm_permission(uuid, text)
  from public, anon, service_role;
grant execute on function public.has_farm_permission(uuid, text)
  to authenticated;

commit;
