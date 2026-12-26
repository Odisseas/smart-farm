-- Align identity-table RLS and authenticated membership/invitation RPCs
-- with the canonical farm permission contract introduced in migration 005.
begin;

-- ---------------------------------------------------------------------------
-- RLS: use canonical permissions rather than duplicating role lists.
-- ---------------------------------------------------------------------------

drop policy farms_select_active_members on public.farms;
create policy farms_select_active_members
on public.farms
for select
to authenticated
using (public.has_farm_permission(id, 'farm.read'));

drop policy farm_members_select_managers on public.farm_members;
create policy farm_members_select_managers
on public.farm_members
for select
to authenticated
using (public.has_farm_permission(farm_id, 'farm.members.read'));

drop policy farm_member_roles_select_managers on public.farm_member_roles;
create policy farm_member_roles_select_managers
on public.farm_member_roles
for select
to authenticated
using (
  exists (
    select 1
    from public.farm_members fm
    where fm.id = farm_member_roles.farm_member_id
      and public.has_farm_permission(fm.farm_id, 'farm.members.read')
  )
);

drop policy farm_invitations_select_managers on public.farm_invitations;
create policy farm_invitations_select_managers
on public.farm_invitations
for select
to authenticated
using (public.has_farm_permission(farm_id, 'farm.invitations.read'));

drop policy farm_invitation_roles_select_managers on public.farm_invitation_roles;
create policy farm_invitation_roles_select_managers
on public.farm_invitation_roles
for select
to authenticated
using (
  exists (
    select 1
    from public.farm_invitations fi
    where fi.id = farm_invitation_roles.invitation_id
      and public.has_farm_permission(fi.farm_id, 'farm.invitations.read')
  )
);

drop policy farm_ownership_transfers_select_managers on public.farm_ownership_transfers;
create policy farm_ownership_transfers_select_managers
on public.farm_ownership_transfers
for select
to authenticated
using (public.has_farm_permission(farm_id, 'farm.members.read'));

-- ---------------------------------------------------------------------------
-- Membership RPCs: canonical permission checks plus explicit Owner guards.
-- ---------------------------------------------------------------------------

create or replace function public.change_farm_member_role(
  p_farm_id uuid,
  p_membership_id uuid,
  p_role text,
  p_grant boolean,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_archived_at timestamptz;
  v_target_has_owner boolean;
  v_role_assignment_id uuid;
  v_active_owner_count integer;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_role is null or p_role not in ('owner', 'manager', 'operator', 'viewer') then
    raise exception 'Unknown farm role' using errcode = '22023';
  end if;
  if p_grant is null then
    raise exception 'Grant/revoke action is required' using errcode = '22023';
  end if;

  select f.archived_at
    into v_archived_at
  from public.farms f
  where f.id = p_farm_id
  for update;

  if not found then
    raise exception 'Farm not found' using errcode = 'P0002';
  end if;
  if v_archived_at is not null then
    raise exception 'Archived farms are read-only' using errcode = '55000';
  end if;

  if not public.has_farm_permission(p_farm_id, 'farm.members.manage_non_owner') then
    raise exception 'Insufficient farm permissions' using errcode = '42501';
  end if;
  if p_role = 'owner'
     and not public.has_farm_permission(p_farm_id, 'farm.owners.manage') then
    raise exception 'Only an Owner can change Owner assignments' using errcode = '42501';
  end if;

  select exists (
    select 1
    from public.farm_member_roles fmr
    where fmr.farm_member_id = fm.id
      and fmr.role = 'owner'
      and fmr.revoked_at is null
  )
  into v_target_has_owner
  from public.farm_members fm
  where fm.id = p_membership_id
    and fm.farm_id = p_farm_id
    and fm.ended_at is null
  for update;

  if not found then
    raise exception 'Active farm membership not found' using errcode = 'P0002';
  end if;

  if not public.has_farm_permission(p_farm_id, 'farm.owners.manage')
     and v_target_has_owner then
    raise exception 'Managers cannot change an Owner membership' using errcode = '42501';
  end if;

  if p_grant then
    select fmr.id into v_role_assignment_id
    from public.farm_member_roles fmr
    where fmr.farm_member_id = p_membership_id
      and fmr.role = p_role
      and fmr.revoked_at is null;

    if v_role_assignment_id is not null then
      return v_role_assignment_id;
    end if;

    insert into public.farm_member_roles (farm_member_id, role, assigned_by)
    values (p_membership_id, p_role, v_actor)
    returning id into v_role_assignment_id;

    return v_role_assignment_id;
  end if;

  if p_role = 'owner' then
    select count(*)
      into v_active_owner_count
    from public.farm_members fm
    join public.farm_member_roles fmr on fmr.farm_member_id = fm.id
    where fm.farm_id = p_farm_id
      and fm.ended_at is null
      and fmr.role = 'owner'
      and fmr.revoked_at is null;

    if v_active_owner_count <= 1 then
      raise exception 'A farm must retain at least one active Owner' using errcode = '23514';
    end if;
  end if;

  update public.farm_member_roles fmr
  set revoked_at = pg_catalog.now(),
      revoked_by = v_actor,
      revoke_reason = coalesce(nullif(pg_catalog.btrim(p_reason), ''), 'revoked')
  where fmr.farm_member_id = p_membership_id
    and fmr.role = p_role
    and fmr.revoked_at is null
  returning fmr.id into v_role_assignment_id;

  if v_role_assignment_id is null then
    raise exception 'No active assignment of this role exists' using errcode = 'P0002';
  end if;

  return v_role_assignment_id;
end;
$$;

create or replace function public.end_farm_membership(
  p_farm_id uuid,
  p_membership_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_archived_at timestamptz;
  v_target_user_id uuid;
  v_target_has_owner boolean;
  v_active_owner_count integer;
  v_is_self boolean;
  v_is_owner boolean;
  v_can_manage_members boolean;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select f.archived_at
    into v_archived_at
  from public.farms f
  where f.id = p_farm_id
  for update;

  if not found then
    raise exception 'Farm not found' using errcode = 'P0002';
  end if;
  if v_archived_at is not null then
    raise exception 'Archived farms are read-only' using errcode = '55000';
  end if;

  v_is_owner := public.has_farm_role(p_farm_id, array['owner']::text[]);
  v_can_manage_members := public.has_farm_permission(p_farm_id, 'farm.members.manage_non_owner');

  select fm.user_id,
         fm.user_id = v_actor,
         exists (
           select 1 from public.farm_member_roles fmr
           where fmr.farm_member_id = fm.id
             and fmr.role = 'owner'
             and fmr.revoked_at is null
         )
    into v_target_user_id, v_is_self, v_target_has_owner
  from public.farm_members fm
  where fm.id = p_membership_id
    and fm.farm_id = p_farm_id
    and fm.ended_at is null
  for update;

  if not found then
    raise exception 'Active farm membership not found' using errcode = 'P0002';
  end if;

  if not v_is_self and not v_can_manage_members then
    raise exception 'Insufficient farm permissions' using errcode = '42501';
  end if;
  if v_target_has_owner and not v_is_owner then
    raise exception 'Only an Owner can remove another Owner' using errcode = '42501';
  end if;

  if v_target_has_owner then
    select count(*)
      into v_active_owner_count
    from public.farm_members fm
    join public.farm_member_roles fmr on fmr.farm_member_id = fm.id
    where fm.farm_id = p_farm_id
      and fm.ended_at is null
      and fmr.role = 'owner'
      and fmr.revoked_at is null;

    if v_active_owner_count <= 1 then
      raise exception 'A farm must retain at least one active Owner' using errcode = '23514';
    end if;
  end if;

  update public.farm_members
  set ended_at = pg_catalog.now(),
      ended_by = v_actor,
      end_reason = coalesce(nullif(pg_catalog.btrim(p_reason), ''), 'membership_ended')
  where id = p_membership_id
    and farm_id = p_farm_id
    and ended_at is null;

  update public.farm_member_roles
  set revoked_at = pg_catalog.now(),
      revoked_by = v_actor,
      revoke_reason = coalesce(nullif(pg_catalog.btrim(p_reason), ''), 'membership_ended')
  where farm_member_id = p_membership_id
    and revoked_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Invitation RPCs: canonical invitation permissions and explicit Owner guard.
-- ---------------------------------------------------------------------------

create or replace function public.get_farm_invitation_history(p_farm_id uuid)
returns table (
  invitation_id uuid,
  email_normalized text,
  proposed_roles text[],
  invitation_status text,
  invited_by uuid,
  invitation_created_at timestamptz,
  invitation_expires_at timestamptz,
  accepted_at timestamptz,
  accepted_by uuid,
  declined_at timestamptz,
  declined_by uuid,
  revoked_at timestamptz,
  revoked_by uuid,
  revocation_reason text,
  expired_at timestamptz,
  replaced_by_invitation_id uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  perform 1
  from public.farms f
  where f.id = p_farm_id
  for update;

  if not found then
    raise exception 'Farm not found' using errcode = 'P0002';
  end if;
  if not public.has_farm_permission(p_farm_id, 'farm.invitations.read') then
    raise exception 'Insufficient farm permissions to view invitation history' using errcode = '42501';
  end if;

  update public.farm_invitations fi
  set status = 'expired',
      expired_at = pg_catalog.now()
  where fi.farm_id = p_farm_id
    and fi.status = 'pending'
    and fi.expires_at <= pg_catalog.now();

  return query
  select fi.id,
         fi.email_normalized,
         coalesce(
           pg_catalog.array_agg(fir.role order by fir.role)
             filter (where fir.role is not null),
           array[]::text[]
         ),
         fi.status,
         fi.invited_by,
         fi.created_at,
         fi.expires_at,
         fi.accepted_at,
         fi.accepted_by,
         fi.declined_at,
         fi.declined_by,
         fi.revoked_at,
         fi.revoked_by,
         fi.revocation_reason,
         fi.expired_at,
         fi.replaced_by_invitation_id
  from public.farm_invitations fi
  left join public.farm_invitation_roles fir
    on fir.invitation_id = fi.id
  where fi.farm_id = p_farm_id
  group by fi.id
  order by fi.created_at desc;
end;
$$;

create or replace function public.revoke_farm_invitation(
  p_invitation_id uuid,
  p_reason text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_farm_id uuid;
  v_status text;
  v_expires_at timestamptz;
  v_has_owner_role boolean;
  v_archived_at timestamptz;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select fi.farm_id
    into v_farm_id
  from public.farm_invitations fi
  where fi.id = p_invitation_id;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;

  select f.archived_at
    into v_archived_at
  from public.farms f
  where f.id = v_farm_id
  for update;

  if v_archived_at is not null then
    raise exception 'Archived farms are read-only' using errcode = '55000';
  end if;

  select fi.status, fi.expires_at
    into v_status, v_expires_at
  from public.farm_invitations fi
  where fi.id = p_invitation_id
  for update;

  if v_status <> 'pending' then
    raise exception 'Only pending invitations can be revoked' using errcode = '55000';
  end if;
  if v_expires_at <= pg_catalog.now() then
    update public.farm_invitations
    set status = 'expired',
        expired_at = pg_catalog.now()
    where id = p_invitation_id;
    return false;
  end if;
  if not public.has_farm_permission(v_farm_id, 'farm.invitations.manage') then
    raise exception 'Insufficient farm permissions to revoke invitations' using errcode = '42501';
  end if;

  select exists (
    select 1
    from public.farm_invitation_roles fir
    where fir.invitation_id = p_invitation_id
      and fir.role = 'owner'
  )
  into v_has_owner_role;

  if v_has_owner_role
     and not public.has_farm_role(v_farm_id, array['owner']::text[]) then
    raise exception 'Managers cannot revoke invitations containing Owner' using errcode = '42501';
  end if;

  update public.farm_invitations
  set status = 'revoked',
      revoked_at = pg_catalog.now(),
      revoked_by = v_actor,
      revocation_reason = coalesce(nullif(pg_catalog.btrim(p_reason), ''), 'revoked')
  where id = p_invitation_id;

  return true;
end;
$$;

commit;
