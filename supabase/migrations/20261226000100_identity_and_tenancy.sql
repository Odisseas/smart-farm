-- Smart Farm identity and tenant foundation.
-- Apply only to the dedicated development/testing Supabase project after review.
-- This migration intentionally does not connect the Expo app or configure production.

begin;

-- ---------------------------------------------------------------------------
-- Shared timestamp maintenance
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Profiles: minimal application identity, backed by Supabase Auth
-- ---------------------------------------------------------------------------

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete restrict,
  full_name text,
  avatar_path text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint profiles_full_name_length check (
    full_name is null or char_length(pg_catalog.btrim(full_name)) between 1 and 120
  )
);

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Farms and invitation records
-- ---------------------------------------------------------------------------

create table public.farms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null,
  country_code char(2),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  archived_at timestamptz,
  archived_by uuid references auth.users(id) on delete restrict,
  archive_reason text,
  constraint farms_name_length check (
    char_length(pg_catalog.btrim(name)) between 1 and 120
  ),
  constraint farms_country_code_format check (
    country_code is null or country_code ~ '^[A-Z]{2}$'
  ),
  constraint farms_archive_attribution check (
    (archived_at is null and archived_by is null and archive_reason is null)
    or (
      archived_at is not null
      and archived_by is not null
      and archive_reason is not null
      and pg_catalog.btrim(archive_reason) <> ''
    )
  ),
  constraint farms_id_unique_for_tenant_fk unique (id)
);

create trigger farms_set_updated_at
before update on public.farms
for each row execute function public.set_updated_at();

create table public.farm_invitations (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  email_normalized text not null,
  token_hash text not null unique,
  status text not null default 'pending',
  invited_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete restrict,
  declined_at timestamptz,
  declined_by uuid references auth.users(id) on delete restrict,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete restrict,
  revocation_reason text,
  expired_at timestamptz,
  replaced_by_invitation_id uuid,
  constraint farm_invitations_email_normalized check (
    email_normalized = pg_catalog.lower(pg_catalog.btrim(email_normalized))
    and email_normalized <> ''
    and pg_catalog.strpos(email_normalized, '@') > 1
  ),
  constraint farm_invitations_status check (
    status in ('pending', 'accepted', 'declined', 'revoked', 'expired')
  ),
  constraint farm_invitations_expiry_after_creation check (expires_at > created_at),
  constraint farm_invitations_status_terminal_consistency check (
    (
      status = 'pending'
      and accepted_at is null and accepted_by is null
      and declined_at is null and declined_by is null
      and revoked_at is null and revoked_by is null and revocation_reason is null
      and expired_at is null
      and replaced_by_invitation_id is null
    )
    or (
      status = 'accepted'
      and accepted_at is not null and accepted_by is not null
      and declined_at is null and declined_by is null
      and revoked_at is null and revoked_by is null and revocation_reason is null
      and expired_at is null
      and replaced_by_invitation_id is null
    )
    or (
      status = 'declined'
      and accepted_at is null and accepted_by is null
      and declined_at is not null and declined_by is not null
      and revoked_at is null and revoked_by is null and revocation_reason is null
      and expired_at is null
      and replaced_by_invitation_id is null
    )
    or (
      status = 'revoked'
      and accepted_at is null and accepted_by is null
      and declined_at is null and declined_by is null
      and revoked_at is not null and revoked_by is not null
      and revocation_reason is not null and pg_catalog.btrim(revocation_reason) <> ''
      and expired_at is null
    )
    or (
      status = 'expired'
      and accepted_at is null and accepted_by is null
      and declined_at is null and declined_by is null
      and revoked_at is null and revoked_by is null and revocation_reason is null
      and expired_at is not null
      and replaced_by_invitation_id is null
    )
  ),
  constraint farm_invitations_id_farm_unique unique (id, farm_id),
  constraint farm_invitations_replacement_same_farm foreign key (replaced_by_invitation_id, farm_id)
    references public.farm_invitations(id, farm_id) on delete restrict,
  constraint farm_invitations_no_self_replacement check (
    replaced_by_invitation_id is null or replaced_by_invitation_id <> id
  )
);

create index farm_invitations_farm_status_idx
  on public.farm_invitations (farm_id, status, created_at desc);

create index farm_invitations_email_idx
  on public.farm_invitations (email_normalized);

create unique index farm_invitations_one_pending_per_farm_email
  on public.farm_invitations (farm_id, email_normalized)
  where status = 'pending';

create table public.farm_invitation_roles (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references public.farm_invitations(id) on delete restrict,
  role text not null,
  created_at timestamptz not null default pg_catalog.now(),
  constraint farm_invitation_roles_role check (
    role in ('owner', 'manager', 'operator', 'viewer')
  ),
  constraint farm_invitation_roles_unique unique (invitation_id, role)
);

-- ---------------------------------------------------------------------------
-- Membership and additive role history
-- ---------------------------------------------------------------------------

create table public.farm_members (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  joined_at timestamptz not null default pg_catalog.now(),
  joined_via_invitation_id uuid,
  created_by uuid not null references auth.users(id) on delete restrict,
  ended_at timestamptz,
  ended_by uuid references auth.users(id) on delete restrict,
  end_reason text,
  constraint farm_members_end_attribution check (
    (ended_at is null and ended_by is null and end_reason is null)
    or (ended_at is not null and ended_by is not null and end_reason is not null)
  ),
  constraint farm_members_id_farm_unique unique (id, farm_id),
  constraint farm_members_invitation_same_farm foreign key (joined_via_invitation_id, farm_id)
    references public.farm_invitations(id, farm_id) on delete restrict
);

create unique index farm_members_one_active_per_user_farm
  on public.farm_members (farm_id, user_id)
  where ended_at is null;

create index farm_members_user_active_idx
  on public.farm_members (user_id, farm_id)
  where ended_at is null;

create index farm_members_farm_history_idx
  on public.farm_members (farm_id, joined_at desc);

create table public.farm_member_roles (
  id uuid primary key default gen_random_uuid(),
  farm_member_id uuid not null references public.farm_members(id) on delete restrict,
  role text not null,
  assigned_at timestamptz not null default pg_catalog.now(),
  assigned_by uuid not null references auth.users(id) on delete restrict,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete restrict,
  revoke_reason text,
  constraint farm_member_roles_role check (
    role in ('owner', 'manager', 'operator', 'viewer')
  ),
  constraint farm_member_roles_revocation_attribution check (
    (revoked_at is null and revoked_by is null and revoke_reason is null)
    or (revoked_at is not null and revoked_by is not null and revoke_reason is not null)
  )
);

create unique index farm_member_roles_one_active_role
  on public.farm_member_roles (farm_member_id, role)
  where revoked_at is null;

create index farm_member_roles_member_history_idx
  on public.farm_member_roles (farm_member_id, assigned_at desc);

-- Preserve the identity of the original farm creator and ownership transfers.
create table public.farm_ownership_transfers (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete restrict,
  from_membership_id uuid not null,
  to_membership_id uuid not null,
  transferred_by uuid not null references auth.users(id) on delete restrict,
  transferred_at timestamptz not null default pg_catalog.now(),
  constraint farm_ownership_transfers_from_same_farm foreign key (from_membership_id, farm_id)
    references public.farm_members(id, farm_id) on delete restrict,
  constraint farm_ownership_transfers_to_same_farm foreign key (to_membership_id, farm_id)
    references public.farm_members(id, farm_id) on delete restrict,
  constraint farm_ownership_transfers_distinct_members check (
    from_membership_id <> to_membership_id
  )
);

create index farm_ownership_transfers_farm_time_idx
  on public.farm_ownership_transfers (farm_id, transferred_at desc);

-- ---------------------------------------------------------------------------
-- Authorization helpers. These derive identity only from auth.uid().
-- ---------------------------------------------------------------------------

create or replace function public.can_view_farm_profile(p_profile_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_profile_user_id = auth.uid()
    or exists (
      select 1
      from public.farm_members mine
      join public.farm_members theirs
        on theirs.farm_id = mine.farm_id
      where mine.user_id = auth.uid()
        and mine.ended_at is null
        and theirs.user_id = p_profile_user_id
        and theirs.ended_at is null
    );
$$;

create or replace function public.is_active_farm_member(p_farm_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.farm_members fm
    where fm.farm_id = p_farm_id
      and fm.user_id = auth.uid()
      and fm.ended_at is null
  );
$$;

create or replace function public.has_farm_role(
  p_farm_id uuid,
  p_roles text[]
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
      and (
        fmr.role = any (p_roles)
        or (fmr.role = 'manager' and 'operator' = any (p_roles))
      )
  );
$$;

revoke all on function public.can_view_farm_profile(uuid) from public, anon;
grant execute on function public.can_view_farm_profile(uuid) to authenticated;

revoke all on function public.is_active_farm_member(uuid) from public, anon;
revoke all on function public.has_farm_role(uuid, text[]) from public, anon;
grant execute on function public.is_active_farm_member(uuid) to authenticated;
grant execute on function public.has_farm_role(uuid, text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Atomic farm creation: farm + membership + first Owner in one transaction.
-- ---------------------------------------------------------------------------

create or replace function public.create_farm(
  p_name text,
  p_timezone text,
  p_country_code char(2) default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_farm_id uuid;
  v_membership_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_name is null or pg_catalog.char_length(pg_catalog.btrim(p_name)) not between 1 and 120 then
    raise exception 'Farm name must contain between 1 and 120 characters' using errcode = '22023';
  end if;

  if p_timezone is null or not exists (
    select 1 from pg_catalog.pg_timezone_names tz where tz.name = p_timezone
  ) then
    raise exception 'A valid IANA timezone is required' using errcode = '22023';
  end if;

  if p_country_code is not null and p_country_code !~ '^[A-Z]{2}$' then
    raise exception 'Country code must be an uppercase ISO alpha-2 code' using errcode = '22023';
  end if;

  insert into public.farms (name, timezone, country_code, created_by)
  values (pg_catalog.btrim(p_name), p_timezone, p_country_code, v_user_id)
  returning id into v_farm_id;

  insert into public.farm_members (farm_id, user_id, created_by)
  values (v_farm_id, v_user_id, v_user_id)
  returning id into strict v_membership_id;

  insert into public.farm_member_roles (farm_member_id, role, assigned_by)
  values (v_membership_id, 'owner', v_user_id);

  return v_farm_id;
end;
$$;

revoke all on function public.create_farm(text, text, char(2)) from public, anon;
grant execute on function public.create_farm(text, text, char(2)) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security and minimal grants
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.farms enable row level security;
alter table public.farm_members enable row level security;
alter table public.farm_member_roles enable row level security;
alter table public.farm_invitations enable row level security;
alter table public.farm_invitation_roles enable row level security;
alter table public.farm_ownership_transfers enable row level security;

create policy profiles_select_self_or_shared_farm
on public.profiles
for select
to authenticated
using (public.can_view_farm_profile(user_id));

create policy profiles_update_self
on public.profiles
for update
to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

create policy farms_select_active_members
on public.farms
for select
to authenticated
using (public.is_active_farm_member(id));

create policy farm_members_select_managers
on public.farm_members
for select
to authenticated
using (public.has_farm_role(farm_id, array['owner', 'manager']::text[]));

create policy farm_member_roles_select_managers
on public.farm_member_roles
for select
to authenticated
using (
  exists (
    select 1
    from public.farm_members fm
    where fm.id = farm_member_roles.farm_member_id
      and public.has_farm_role(fm.farm_id, array['owner', 'manager']::text[])
  )
);

create policy farm_invitations_select_managers
on public.farm_invitations
for select
to authenticated
using (public.has_farm_role(farm_id, array['owner', 'manager']::text[]));

create policy farm_invitation_roles_select_managers
on public.farm_invitation_roles
for select
to authenticated
using (
  exists (
    select 1
    from public.farm_invitations fi
    where fi.id = farm_invitation_roles.invitation_id
      and public.has_farm_role(fi.farm_id, array['owner', 'manager']::text[])
  )
);

create policy farm_ownership_transfers_select_managers
on public.farm_ownership_transfers
for select
to authenticated
using (public.has_farm_role(farm_id, array['owner', 'manager']::text[]));

revoke all on public.profiles, public.farms, public.farm_members,
  public.farm_member_roles, public.farm_invitations,
  public.farm_invitation_roles, public.farm_ownership_transfers
from anon, authenticated;

grant select (user_id, full_name, avatar_path, created_at, updated_at)
  on public.profiles to authenticated;
grant update (full_name, avatar_path)
  on public.profiles to authenticated;

grant select (id, name, timezone, country_code, created_by, created_at,
  updated_at, archived_at, archived_by, archive_reason)
  on public.farms to authenticated;

grant select (id, farm_id, user_id, joined_at, joined_via_invitation_id,
  created_by, ended_at, ended_by, end_reason)
  on public.farm_members to authenticated;

grant select (id, farm_member_id, role, assigned_at, assigned_by,
  revoked_at, revoked_by, revoke_reason)
  on public.farm_member_roles to authenticated;

-- token_hash is deliberately not selectable by authenticated clients.
grant select (id, farm_id, email_normalized, status, invited_by, created_at,
  expires_at, accepted_at, accepted_by, declined_at, declined_by, revoked_at,
  revoked_by, revocation_reason, expired_at, replaced_by_invitation_id)
  on public.farm_invitations to authenticated;

grant select (id, invitation_id, role, created_at)
  on public.farm_invitation_roles to authenticated;

grant select (id, farm_id, from_membership_id, to_membership_id,
  transferred_by, transferred_at)
  on public.farm_ownership_transfers to authenticated;

commit;
