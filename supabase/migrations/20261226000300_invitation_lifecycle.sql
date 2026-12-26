-- Invitation lifecycle, verified-email acceptance and notification outbox.
-- Email provider delivery is intentionally outside PostgreSQL; raw tokens are
-- returned only to the authorized inviter and must be handed to a trusted
-- server-side delivery function, never logged or stored by the mobile app.

begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.farm_invitation_events (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  invitation_id uuid not null,
  event_type text not null,
  recipient_user_id uuid not null,
  created_at timestamptz not null default pg_catalog.now(),
  processed_at timestamptz,
  constraint farm_invitation_events_same_farm foreign key (invitation_id, farm_id)
    references public.farm_invitations(id, farm_id) on delete restrict,
  constraint farm_invitation_events_type check (
    event_type in ('accepted', 'declined')
  ),
  constraint farm_invitation_events_once unique (invitation_id, event_type)
);

create index farm_invitation_events_pending_idx
  on public.farm_invitation_events (created_at)
  where processed_at is null;

alter table public.farm_invitation_events enable row level security;

-- Only the trusted server-side outbox processor may inspect/update delivery state.
revoke all on public.farm_invitation_events from anon, authenticated;
grant select, update (processed_at) on public.farm_invitation_events to service_role;

-- No client policies: this is a server-side notification outbox.

create or replace function public.create_farm_invitation(
  p_actor_id uuid,
  p_farm_id uuid,
  p_email text,
  p_roles text[]
)
returns table (
  invitation_id uuid,
  acceptance_token text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Called only by a trusted server after it validates the caller's JWT.
  v_actor uuid := p_actor_id;
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_roles text[];
  v_token text;
  v_token_hash text;
  v_old_invitation_id uuid;
  v_new_invitation_id uuid;
  v_expires_at timestamptz;
  v_archived_at timestamptz;
  v_existing_user_id uuid;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if v_email is null or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\\.[^[:space:]@]+
    raise exception 'A valid email address is required' using errcode = '22023';
  end if;
  if p_roles is null or pg_catalog.cardinality(p_roles) = 0 then
    raise exception 'At least one proposed role is required' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.unnest(p_roles) as role_item(role_name)
    where role_name is null
       or role_name not in ('owner', 'manager', 'operator', 'viewer')
  ) then
    raise exception 'Invitation contains an unknown role' using errcode = '22023';
  end if;

  select pg_catalog.array_agg(distinct role_name order by role_name)
    into v_roles
  from pg_catalog.unnest(p_roles) as role_item(role_name);

  select f.archived_at
    into v_archived_at
  from public.farms f
  where f.id = p_farm_id
  for update;

  if not found then
    raise exception 'Farm not found' using errcode = 'P0002';
  end if;
  if v_archived_at is not null then
    raise exception 'Archived farms cannot invite members' using errcode = '55000';
  end if;
  if not exists (
    select 1
    from public.farm_members fm
    join public.farm_member_roles fmr on fmr.farm_member_id = fm.id
    where fm.farm_id = p_farm_id
      and fm.user_id = v_actor
      and fm.ended_at is null
      and fmr.revoked_at is null
      and fmr.role in ('owner', 'manager')
  ) then
    raise exception 'Only Owners and Managers can invite members' using errcode = '42501';
  end if;
  if 'owner' = any(v_roles)
     and not exists (
       select 1
       from public.farm_members fm
       join public.farm_member_roles fmr on fmr.farm_member_id = fm.id
       where fm.farm_id = p_farm_id
         and fm.user_id = v_actor
         and fm.ended_at is null
         and fmr.revoked_at is null
         and fmr.role = 'owner'
     ) then
    raise exception 'Managers cannot invite an Owner' using errcode = '42501';
  end if;

  select u.id
    into v_existing_user_id
  from auth.users u
  where pg_catalog.lower(pg_catalog.btrim(u.email)) = v_email
  limit 1;

  if v_existing_user_id is not null and exists (
    select 1 from public.farm_members fm
    where fm.farm_id = p_farm_id
      and fm.user_id = v_existing_user_id
      and fm.ended_at is null
  ) then
    raise exception 'This user is already an active farm member; change their roles instead' using errcode = '23505';
  end if;

  -- Expiry is quiet. Mark stale pending rows expired without creating a
  -- notification; only a still-live pending row is replaced.
  update public.farm_invitations fi
  set status = 'expired',
      expired_at = pg_catalog.now()
  where fi.farm_id = p_farm_id
    and fi.email_normalized = v_email
    and fi.status = 'pending'
    and fi.expires_at <= pg_catalog.now();

  select fi.id
    into v_old_invitation_id
  from public.farm_invitations fi
  where fi.farm_id = p_farm_id
    and fi.email_normalized = v_email
    and fi.status = 'pending'
  for update;

  if v_old_invitation_id is not null then
    update public.farm_invitations
    set status = 'revoked',
        revoked_at = pg_catalog.now(),
        revoked_by = v_actor,
        revocation_reason = 'replaced'
    where id = v_old_invitation_id;
  end if;

  v_token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(v_token, 'UTF8'), 'sha256'),
    'hex'
  );
  v_expires_at := pg_catalog.now() + interval '7 days';

  insert into public.farm_invitations (
    farm_id, email_normalized, token_hash, status, invited_by, expires_at
  )
  values (
    p_farm_id, v_email, v_token_hash, 'pending', v_actor, v_expires_at
  )
  returning id into v_new_invitation_id;

  insert into public.farm_invitation_roles (invitation_id, role)
  select v_new_invitation_id, role_name
  from pg_catalog.unnest(v_roles) as role_item(role_name);

  if v_old_invitation_id is not null then
    update public.farm_invitations
    set replaced_by_invitation_id = v_new_invitation_id
    where id = v_old_invitation_id;
  end if;

  return query select v_new_invitation_id, v_token, v_expires_at;
end;
$$;

create or replace function public.get_my_pending_farm_invitations()
returns table (
  invitation_id uuid,
  farm_id uuid,
  farm_name text,
  inviter_name text,
  proposed_roles text[],
  invitation_created_at timestamptz,
  invitation_expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_email text;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select pg_catalog.lower(pg_catalog.btrim(u.email))
    into v_email
  from auth.users u
  where u.id = v_actor
    and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'A verified Auth email is required' using errcode = '42501';
  end if;

  update public.farm_invitations fi
  set status = 'expired',
      expired_at = pg_catalog.now()
  where fi.email_normalized = v_email
    and fi.status = 'pending'
    and fi.expires_at <= pg_catalog.now();

  return query
  select fi.id,
         fi.farm_id,
         f.name,
         p.full_name,
         coalesce(pg_catalog.array_agg(fir.role order by fir.role) filter (where fir.role is not null), array[]::text[]),
         fi.created_at,
         fi.expires_at
  from public.farm_invitations fi
  join public.farms f on f.id = fi.farm_id
  left join public.profiles p on p.user_id = fi.invited_by
  left join public.farm_invitation_roles fir on fir.invitation_id = fi.id
  where fi.email_normalized = v_email
    and fi.status = 'pending'
    and fi.expires_at > pg_catalog.now()
  group by fi.id, fi.farm_id, f.name, p.full_name, fi.created_at, fi.expires_at
  order by fi.created_at desc;
end;
$$;

create or replace function public.get_my_farm_invitation_history()
returns table (
  invitation_id uuid,
  farm_id uuid,
  farm_name text,
  inviter_name text,
  proposed_roles text[],
  invitation_status text,
  invitation_created_at timestamptz,
  invitation_expires_at timestamptz,
  accepted_at timestamptz,
  declined_at timestamptz,
  revoked_at timestamptz,
  expired_at timestamptz,
  revoked_by uuid,
  declined_by uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_email text;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select pg_catalog.lower(pg_catalog.btrim(u.email))
    into v_email
  from auth.users u
  where u.id = v_actor
    and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'A verified Auth email is required' using errcode = '42501';
  end if;

  update public.farm_invitations fi
  set status = 'expired',
      expired_at = pg_catalog.now()
  where fi.email_normalized = v_email
    and fi.status = 'pending'
    and fi.expires_at <= pg_catalog.now();

  return query
  select fi.id,
         fi.farm_id,
         f.name,
         p.full_name,
         coalesce(pg_catalog.array_agg(fir.role order by fir.role) filter (where fir.role is not null), array[]::text[]),
         fi.status,
         fi.created_at,
         fi.expires_at,
         fi.accepted_at,
         fi.declined_at,
         fi.revoked_at,
         fi.expired_at,
         fi.revoked_by,
         fi.declined_by
  from public.farm_invitations fi
  join public.farms f on f.id = fi.farm_id
  left join public.profiles p on p.user_id = fi.invited_by
  left join public.farm_invitation_roles fir on fir.invitation_id = fi.id
  where fi.email_normalized = v_email
  group by fi.id, fi.farm_id, f.name, p.full_name
  order by fi.created_at desc;
end;
$$;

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

  -- Match the lock order used by invite creation, response and revocation.
  perform 1
  from public.farms f
  where f.id = p_farm_id
  for update;

  if not found then
    raise exception 'Farm not found' using errcode = 'P0002';
  end if;
  if not public.has_farm_role(p_farm_id, array['owner', 'manager']::text[]) then
    raise exception 'Only Owners and Managers can view invitation history' using errcode = '42501';
  end if;

  -- Expiry is a quiet terminal transition: no notification outbox event.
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

create or replace function public.respond_to_farm_invitation(
  p_invitation_id uuid,
  p_action text,
  p_acceptance_token text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_email text;
  v_farm_id uuid;
  v_invited_email text;
  v_token_hash text;
  v_status text;
  v_expires_at timestamptz;
  v_inviter uuid;
  v_archived_at timestamptz;
  v_membership_id uuid;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_action is null or p_action not in ('accept', 'decline') then
    raise exception 'Action must be accept or decline' using errcode = '22023';
  end if;

  select pg_catalog.lower(pg_catalog.btrim(u.email))
    into v_email
  from auth.users u
  where u.id = v_actor
    and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'A verified Auth email is required' using errcode = '42501';
  end if;

  -- Keep the lock order consistent with invitation creation/revocation:
  -- farm row first, then invitation row.
  select fi.farm_id
    into v_farm_id
  from public.farm_invitations fi
  where fi.id = p_invitation_id;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;

  perform 1
  from public.farms f
  where f.id = v_farm_id
  for update;

  select fi.email_normalized, fi.token_hash, fi.status,
         fi.expires_at, fi.invited_by
    into v_invited_email, v_token_hash, v_status,
         v_expires_at, v_inviter
  from public.farm_invitations fi
  where fi.id = p_invitation_id
  for update;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  if v_invited_email <> v_email then
    raise exception 'This invitation belongs to a different verified email address' using errcode = '42501';
  end if;
  if v_status <> 'pending' then
    raise exception 'Invitation is no longer pending' using errcode = '55000';
  end if;
  if v_expires_at <= pg_catalog.now() then
    update public.farm_invitations
    set status = 'expired',
        expired_at = pg_catalog.now()
    where id = p_invitation_id;
    return null;
  end if;

  if p_acceptance_token is not null and
     pg_catalog.encode(
       extensions.digest(pg_catalog.convert_to(p_acceptance_token, 'UTF8'), 'sha256'),
       'hex'
     ) <> v_token_hash then
    raise exception 'Invalid invitation token' using errcode = '28000';
  end if;

  if p_action = 'decline' then
    update public.farm_invitations
    set status = 'declined',
        declined_at = pg_catalog.now(),
        declined_by = v_actor
    where id = p_invitation_id;

    insert into public.farm_invitation_events (
      farm_id, invitation_id, event_type, recipient_user_id
    )
    values (v_farm_id, p_invitation_id, 'declined', v_inviter)
    on conflict (invitation_id, event_type) do nothing;

    return null;
  end if;

  -- Lock the farm before creating membership so acceptance cannot race with
  -- archival/ownership-sensitive membership operations.
  select f.archived_at
    into v_archived_at
  from public.farms f
  where f.id = v_farm_id
  for update;

  if v_archived_at is not null then
    raise exception 'Archived farms cannot accept new members' using errcode = '55000';
  end if;

  if exists (
    select 1 from public.farm_members fm
    where fm.farm_id = v_farm_id
      and fm.user_id = v_actor
      and fm.ended_at is null
  ) then
    raise exception 'Already an active member of this farm' using errcode = '23505';
  end if;

  insert into public.farm_members (
    farm_id, user_id, joined_via_invitation_id, created_by
  )
  values (v_farm_id, v_actor, p_invitation_id, v_actor)
  returning id into v_membership_id;

  insert into public.farm_member_roles (farm_member_id, role, assigned_by)
  select v_membership_id, fir.role, v_inviter
  from public.farm_invitation_roles fir
  where fir.invitation_id = p_invitation_id;

  update public.farm_invitations
  set status = 'accepted',
      accepted_at = pg_catalog.now(),
      accepted_by = v_actor
  where id = p_invitation_id;

  insert into public.farm_invitation_events (
    farm_id, invitation_id, event_type, recipient_user_id
  )
  values (v_farm_id, p_invitation_id, 'accepted', v_inviter)
  on conflict (invitation_id, event_type) do nothing;

  return v_membership_id;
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
  if not public.has_farm_role(v_farm_id, array['owner', 'manager']::text[]) then
    raise exception 'Only Owners and Managers can revoke invitations' using errcode = '42501';
  end if;

  select exists (
    select 1
    from public.farm_invitation_roles fir
    where fir.invitation_id = p_invitation_id
      and fir.role = 'owner'
  )
  into v_has_owner_role;

  if v_has_owner_role and not public.has_farm_role(v_farm_id, array['owner']::text[]) then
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

revoke all on function public.create_farm_invitation(uuid, uuid, text, text[]) from public, anon, authenticated;
revoke all on function public.get_my_pending_farm_invitations() from public, anon;
revoke all on function public.get_my_farm_invitation_history() from public, anon;
revoke all on function public.get_farm_invitation_history(uuid) from public, anon;
revoke all on function public.respond_to_farm_invitation(uuid, text, text) from public, anon;
revoke all on function public.revoke_farm_invitation(uuid, text) from public, anon;

grant execute on function public.create_farm_invitation(uuid, uuid, text, text[]) to service_role;
grant execute on function public.get_my_pending_farm_invitations() to authenticated;
grant execute on function public.get_my_farm_invitation_history() to authenticated;
grant execute on function public.get_farm_invitation_history(uuid) to authenticated;
grant execute on function public.respond_to_farm_invitation(uuid, text, text) to authenticated;
grant execute on function public.revoke_farm_invitation(uuid, text) to authenticated;

commit;
 then
    raise exception 'A valid email address is required' using errcode = '22023';
  end if;
  if p_roles is null or pg_catalog.cardinality(p_roles) = 0 then
    raise exception 'At least one proposed role is required' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.unnest(p_roles) as role_item(role_name)
    where role_name is null
       or role_name not in ('owner', 'manager', 'operator', 'viewer')
  ) then
    raise exception 'Invitation contains an unknown role' using errcode = '22023';
  end if;

  select pg_catalog.array_agg(distinct role_name order by role_name)
    into v_roles
  from pg_catalog.unnest(p_roles) as role_item(role_name);

  select f.archived_at
    into v_archived_at
  from public.farms f
  where f.id = p_farm_id
  for update;

  if not found then
    raise exception 'Farm not found' using errcode = 'P0002';
  end if;
  if v_archived_at is not null then
    raise exception 'Archived farms cannot invite members' using errcode = '55000';
  end if;
  if not exists (
    select 1
    from public.farm_members fm
    join public.farm_member_roles fmr on fmr.farm_member_id = fm.id
    where fm.farm_id = p_farm_id
      and fm.user_id = v_actor
      and fm.ended_at is null
      and fmr.revoked_at is null
      and fmr.role in ('owner', 'manager')
  ) then
    raise exception 'Only Owners and Managers can invite members' using errcode = '42501';
  end if;
  if 'owner' = any(v_roles)
     and not exists (
       select 1
       from public.farm_members fm
       join public.farm_member_roles fmr on fmr.farm_member_id = fm.id
       where fm.farm_id = p_farm_id
         and fm.user_id = v_actor
         and fm.ended_at is null
         and fmr.revoked_at is null
         and fmr.role = 'owner'
     ) then
    raise exception 'Managers cannot invite an Owner' using errcode = '42501';
  end if;

  select u.id
    into v_existing_user_id
  from auth.users u
  where pg_catalog.lower(pg_catalog.btrim(u.email)) = v_email
  limit 1;

  if v_existing_user_id is not null and exists (
    select 1 from public.farm_members fm
    where fm.farm_id = p_farm_id
      and fm.user_id = v_existing_user_id
      and fm.ended_at is null
  ) then
    raise exception 'This user is already an active farm member; change their roles instead' using errcode = '23505';
  end if;

  -- Expiry is quiet. Mark stale pending rows expired without creating a
  -- notification; only a still-live pending row is replaced.
  update public.farm_invitations fi
  set status = 'expired',
      expired_at = pg_catalog.now()
  where fi.farm_id = p_farm_id
    and fi.email_normalized = v_email
    and fi.status = 'pending'
    and fi.expires_at <= pg_catalog.now();

  select fi.id
    into v_old_invitation_id
  from public.farm_invitations fi
  where fi.farm_id = p_farm_id
    and fi.email_normalized = v_email
    and fi.status = 'pending'
  for update;

  if v_old_invitation_id is not null then
    update public.farm_invitations
    set status = 'revoked',
        revoked_at = pg_catalog.now(),
        revoked_by = v_actor,
        revocation_reason = 'replaced'
    where id = v_old_invitation_id;
  end if;

  v_token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(v_token, 'UTF8'), 'sha256'),
    'hex'
  );
  v_expires_at := pg_catalog.now() + interval '7 days';

  insert into public.farm_invitations (
    farm_id, email_normalized, token_hash, status, invited_by, expires_at
  )
  values (
    p_farm_id, v_email, v_token_hash, 'pending', v_actor, v_expires_at
  )
  returning id into v_new_invitation_id;

  insert into public.farm_invitation_roles (invitation_id, role)
  select v_new_invitation_id, role_name
  from pg_catalog.unnest(v_roles) as role_item(role_name);

  if v_old_invitation_id is not null then
    update public.farm_invitations
    set replaced_by_invitation_id = v_new_invitation_id
    where id = v_old_invitation_id;
  end if;

  return query select v_new_invitation_id, v_token, v_expires_at;
end;
$$;

create or replace function public.get_my_pending_farm_invitations()
returns table (
  invitation_id uuid,
  farm_id uuid,
  farm_name text,
  inviter_name text,
  proposed_roles text[],
  invitation_created_at timestamptz,
  invitation_expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_email text;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select pg_catalog.lower(pg_catalog.btrim(u.email))
    into v_email
  from auth.users u
  where u.id = v_actor
    and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'A verified Auth email is required' using errcode = '42501';
  end if;

  update public.farm_invitations fi
  set status = 'expired',
      expired_at = pg_catalog.now()
  where fi.email_normalized = v_email
    and fi.status = 'pending'
    and fi.expires_at <= pg_catalog.now();

  return query
  select fi.id,
         fi.farm_id,
         f.name,
         p.full_name,
         coalesce(pg_catalog.array_agg(fir.role order by fir.role) filter (where fir.role is not null), array[]::text[]),
         fi.created_at,
         fi.expires_at
  from public.farm_invitations fi
  join public.farms f on f.id = fi.farm_id
  left join public.profiles p on p.user_id = fi.invited_by
  left join public.farm_invitation_roles fir on fir.invitation_id = fi.id
  where fi.email_normalized = v_email
    and fi.status = 'pending'
    and fi.expires_at > pg_catalog.now()
  group by fi.id, fi.farm_id, f.name, p.full_name, fi.created_at, fi.expires_at
  order by fi.created_at desc;
end;
$$;

create or replace function public.get_my_farm_invitation_history()
returns table (
  invitation_id uuid,
  farm_id uuid,
  farm_name text,
  inviter_name text,
  proposed_roles text[],
  invitation_status text,
  invitation_created_at timestamptz,
  invitation_expires_at timestamptz,
  accepted_at timestamptz,
  declined_at timestamptz,
  revoked_at timestamptz,
  expired_at timestamptz,
  revoked_by uuid,
  declined_by uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_email text;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select pg_catalog.lower(pg_catalog.btrim(u.email))
    into v_email
  from auth.users u
  where u.id = v_actor
    and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'A verified Auth email is required' using errcode = '42501';
  end if;

  update public.farm_invitations fi
  set status = 'expired',
      expired_at = pg_catalog.now()
  where fi.email_normalized = v_email
    and fi.status = 'pending'
    and fi.expires_at <= pg_catalog.now();

  return query
  select fi.id,
         fi.farm_id,
         f.name,
         p.full_name,
         coalesce(pg_catalog.array_agg(fir.role order by fir.role) filter (where fir.role is not null), array[]::text[]),
         fi.status,
         fi.created_at,
         fi.expires_at,
         fi.accepted_at,
         fi.declined_at,
         fi.revoked_at,
         fi.expired_at,
         fi.revoked_by,
         fi.declined_by
  from public.farm_invitations fi
  join public.farms f on f.id = fi.farm_id
  left join public.profiles p on p.user_id = fi.invited_by
  left join public.farm_invitation_roles fir on fir.invitation_id = fi.id
  where fi.email_normalized = v_email
  group by fi.id, fi.farm_id, f.name, p.full_name
  order by fi.created_at desc;
end;
$$;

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

  -- Match the lock order used by invite creation, response and revocation.
  perform 1
  from public.farms f
  where f.id = p_farm_id
  for update;

  if not found then
    raise exception 'Farm not found' using errcode = 'P0002';
  end if;
  if not public.has_farm_role(p_farm_id, array['owner', 'manager']::text[]) then
    raise exception 'Only Owners and Managers can view invitation history' using errcode = '42501';
  end if;

  -- Expiry is a quiet terminal transition: no notification outbox event.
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

create or replace function public.respond_to_farm_invitation(
  p_invitation_id uuid,
  p_action text,
  p_acceptance_token text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_email text;
  v_farm_id uuid;
  v_invited_email text;
  v_token_hash text;
  v_status text;
  v_expires_at timestamptz;
  v_inviter uuid;
  v_archived_at timestamptz;
  v_membership_id uuid;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;
  if p_action not in ('accept', 'decline') then
    raise exception 'Action must be accept or decline' using errcode = '22023';
  end if;

  select pg_catalog.lower(pg_catalog.btrim(u.email))
    into v_email
  from auth.users u
  where u.id = v_actor
    and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'A verified Auth email is required' using errcode = '42501';
  end if;

  -- Keep the lock order consistent with invitation creation/revocation:
  -- farm row first, then invitation row.
  select fi.farm_id
    into v_farm_id
  from public.farm_invitations fi
  where fi.id = p_invitation_id;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;

  perform 1
  from public.farms f
  where f.id = v_farm_id
  for update;

  select fi.email_normalized, fi.token_hash, fi.status,
         fi.expires_at, fi.invited_by
    into v_invited_email, v_token_hash, v_status,
         v_expires_at, v_inviter
  from public.farm_invitations fi
  where fi.id = p_invitation_id
  for update;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;
  if v_invited_email <> v_email then
    raise exception 'This invitation belongs to a different verified email address' using errcode = '42501';
  end if;
  if v_status <> 'pending' then
    raise exception 'Invitation is no longer pending' using errcode = '55000';
  end if;
  if v_expires_at <= pg_catalog.now() then
    update public.farm_invitations
    set status = 'expired',
        expired_at = pg_catalog.now()
    where id = p_invitation_id;
    return null;
  end if;

  if p_acceptance_token is not null and
     pg_catalog.encode(
       extensions.digest(pg_catalog.convert_to(p_acceptance_token, 'UTF8'), 'sha256'),
       'hex'
     ) <> v_token_hash then
    raise exception 'Invalid invitation token' using errcode = '28000';
  end if;

  if p_action = 'decline' then
    update public.farm_invitations
    set status = 'declined',
        declined_at = pg_catalog.now(),
        declined_by = v_actor
    where id = p_invitation_id;

    insert into public.farm_invitation_events (
      farm_id, invitation_id, event_type, recipient_user_id
    )
    values (v_farm_id, p_invitation_id, 'declined', v_inviter)
    on conflict (invitation_id, event_type) do nothing;

    return null;
  end if;

  -- Lock the farm before creating membership so acceptance cannot race with
  -- archival/ownership-sensitive membership operations.
  select f.archived_at
    into v_archived_at
  from public.farms f
  where f.id = v_farm_id
  for update;

  if v_archived_at is not null then
    raise exception 'Archived farms cannot accept new members' using errcode = '55000';
  end if;

  if exists (
    select 1 from public.farm_members fm
    where fm.farm_id = v_farm_id
      and fm.user_id = v_actor
      and fm.ended_at is null
  ) then
    raise exception 'Already an active member of this farm' using errcode = '23505';
  end if;

  insert into public.farm_members (
    farm_id, user_id, joined_via_invitation_id, created_by
  )
  values (v_farm_id, v_actor, p_invitation_id, v_actor)
  returning id into v_membership_id;

  insert into public.farm_member_roles (farm_member_id, role, assigned_by)
  select v_membership_id, fir.role, v_inviter
  from public.farm_invitation_roles fir
  where fir.invitation_id = p_invitation_id;

  update public.farm_invitations
  set status = 'accepted',
      accepted_at = pg_catalog.now(),
      accepted_by = v_actor
  where id = p_invitation_id;

  insert into public.farm_invitation_events (
    farm_id, invitation_id, event_type, recipient_user_id
  )
  values (v_farm_id, p_invitation_id, 'accepted', v_inviter)
  on conflict (invitation_id, event_type) do nothing;

  return v_membership_id;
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
  if not public.has_farm_role(v_farm_id, array['owner', 'manager']::text[]) then
    raise exception 'Only Owners and Managers can revoke invitations' using errcode = '42501';
  end if;

  select exists (
    select 1
    from public.farm_invitation_roles fir
    where fir.invitation_id = p_invitation_id
      and fir.role = 'owner'
  )
  into v_has_owner_role;

  if v_has_owner_role and not public.has_farm_role(v_farm_id, array['owner']::text[]) then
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

revoke all on function public.create_farm_invitation(uuid, uuid, text, text[]) from public, anon, authenticated;
revoke all on function public.get_my_pending_farm_invitations() from public, anon;
revoke all on function public.get_my_farm_invitation_history() from public, anon;
revoke all on function public.get_farm_invitation_history(uuid) from public, anon;
revoke all on function public.respond_to_farm_invitation(uuid, text, text) from public, anon;
revoke all on function public.revoke_farm_invitation(uuid, text) from public, anon;

grant execute on function public.create_farm_invitation(uuid, uuid, text, text[]) to service_role;
grant execute on function public.get_my_pending_farm_invitations() to authenticated;
grant execute on function public.get_my_farm_invitation_history() to authenticated;
grant execute on function public.get_farm_invitation_history(uuid) to authenticated;
grant execute on function public.respond_to_farm_invitation(uuid, text, text) to authenticated;
grant execute on function public.revoke_farm_invitation(uuid, text) to authenticated;

commit;
