begin;

select plan(13);

-- RLS policies on identity tables must use the canonical permission keys.
select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'farms'
    and policyname = 'farms_select_active_members'
), 'farm reads use farm.read');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.members.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'farm_members'
    and policyname = 'farm_members_select_managers'
), 'membership roster reads use farm.members.read');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.members.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'farm_member_roles'
    and policyname = 'farm_member_roles_select_managers'
), 'role history reads use farm.members.read');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.invitations.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'farm_invitations'
    and policyname = 'farm_invitations_select_managers'
), 'invitation history reads use farm.invitations.read');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.invitations.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'farm_invitation_roles'
    and policyname = 'farm_invitation_roles_select_managers'
), 'invitation role reads use farm.invitations.read');

select ok((
  select qual like '%has_farm_permission%' and qual like '%farm.members.read%'
  from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'farm_ownership_transfers'
    and policyname = 'farm_ownership_transfers_select_managers'
), 'ownership history reads use farm.members.read');

-- Authenticated trusted RPCs must use the same permission contract as RLS.
select ok(
  pg_catalog.pg_get_functiondef(
    'public.change_farm_member_role(uuid,uuid,text,boolean,text)'::pg_catalog.regprocedure
  ) like '%farm.members.manage_non_owner%',
  'role management uses farm.members.manage_non_owner'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'public.change_farm_member_role(uuid,uuid,text,boolean,text)'::pg_catalog.regprocedure
  ) like '%farm.owners.manage%',
  'granting or revoking Owner requires farm.owners.manage'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'public.end_farm_membership(uuid,uuid,text)'::pg_catalog.regprocedure
  ) like '%farm.members.manage_non_owner%',
  'membership removal uses farm.members.manage_non_owner'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'public.end_farm_membership(uuid,uuid,text)'::pg_catalog.regprocedure
  ) like '%has_farm_role%owner%',
  'membership removal retains an explicit Owner-only target guard'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'public.get_farm_invitation_history(uuid)'::pg_catalog.regprocedure
  ) like '%farm.invitations.read%',
  'invitation history RPC uses farm.invitations.read'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'public.revoke_farm_invitation(uuid,text)'::pg_catalog.regprocedure
  ) like '%farm.invitations.manage%',
  'invitation revocation uses farm.invitations.manage'
);

select ok(
  pg_catalog.pg_get_functiondef(
    'public.revoke_farm_invitation(uuid,text)'::pg_catalog.regprocedure
  ) like '%has_farm_role%owner%',
  'invitation revocation retains an explicit Owner-only target guard'
);

select * from finish();
rollback;
