-- Transactional membership lifecycle and ownership operations.
-- All ownership-sensitive operations serialize by locking the farm row.

begin;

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

  if not public.has_farm_role(p_farm_id, array['owner', 'manager']::text[]) then
    raise exception 'Insufficient farm permissions' using errcode = '42501';
  end if;
  if p_role = 'owner' and not public.has_farm_role(p_farm_id, array['owner']::text[]) then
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

  if public.has_farm_role(p_farm_id, array['manager']::text[])
     and not public.has_farm_role(p_farm_id, array['owner']::text[])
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
  v_is_manager boolean;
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
  v_is_manager := public.has_farm_role(p_farm_id, array['manager']::text[]);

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

  if not v_is_self and not (v_is_owner or v_is_manager) then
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

create or replace function public.transfer_farm_ownership(
  p_farm_id uuid,
  p_recipient_membership_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_archived_at timestamptz;
  v_from_membership_id uuid;
  v_to_user_id uuid;
  v_to_role_id uuid;
  v_transfer_id uuid;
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
  if not public.has_farm_role(p_farm_id, array['owner']::text[]) then
    raise exception 'Only an Owner can transfer ownership' using errcode = '42501';
  end if;

  select fm.id
    into v_from_membership_id
  from public.farm_members fm
  where fm.farm_id = p_farm_id
    and fm.user_id = v_actor
    and fm.ended_at is null
  for update;

  select fm.user_id
    into v_to_user_id
  from public.farm_members fm
  where fm.id = p_recipient_membership_id
    and fm.farm_id = p_farm_id
    and fm.ended_at is null
  for update;

  if not found then
    raise exception 'Recipient must be an existing active member of this farm' using errcode = 'P0002';
  end if;
  if p_recipient_membership_id = v_from_membership_id then
    raise exception 'Ownership transfer must target another member' using errcode = '22023';
  end if;

  select fmr.id
    into v_to_role_id
  from public.farm_member_roles fmr
  where fmr.farm_member_id = p_recipient_membership_id
    and fmr.role = 'owner'
    and fmr.revoked_at is null;

  if v_to_role_id is null then
    insert into public.farm_member_roles (farm_member_id, role, assigned_by)
    values (p_recipient_membership_id, 'owner', v_actor)
    returning id into v_to_role_id;
  end if;

  update public.farm_member_roles
  set revoked_at = pg_catalog.now(),
      revoked_by = v_actor,
      revoke_reason = 'ownership_transferred'
  where farm_member_id = v_from_membership_id
    and role = 'owner'
    and revoked_at is null;

  insert into public.farm_ownership_transfers (
    farm_id, from_membership_id, to_membership_id, transferred_by
  )
  values (
    p_farm_id, v_from_membership_id, p_recipient_membership_id, v_actor
  )
  returning id into v_transfer_id;

  return v_transfer_id;
end;
$$;

revoke all on function public.change_farm_member_role(uuid, uuid, text, boolean, text) from public, anon;
revoke all on function public.end_farm_membership(uuid, uuid, text) from public, anon;
revoke all on function public.transfer_farm_ownership(uuid, uuid) from public, anon;

grant execute on function public.change_farm_member_role(uuid, uuid, text, boolean, text) to authenticated;
grant execute on function public.end_farm_membership(uuid, uuid, text) to authenticated;
grant execute on function public.transfer_farm_ownership(uuid, uuid) to authenticated;

commit;
