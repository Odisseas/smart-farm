begin;

select plan(18);

select has_table('public', 'profiles', 'profiles table exists');
select has_table('public', 'farms', 'farms table exists');
select has_table('public', 'farm_members', 'farm_members table exists');
select has_table('public', 'farm_member_roles', 'farm_member_roles table exists');
select has_table('public', 'farm_invitations', 'farm_invitations table exists');
select has_table('public', 'farm_invitation_roles', 'farm_invitation_roles table exists');
select has_table('public', 'farm_ownership_transfers', 'ownership transfer history exists');

select has_index('public', 'farm_members', 'farm_members_one_active_per_user_farm',
  'only one active membership per user and farm');
select has_index('public', 'farm_member_roles', 'farm_member_roles_one_active_role',
  'only one active assignment of each role per membership');
select has_index('public', 'farm_invitations', 'farm_invitations_one_pending_per_farm_email',
  'only one pending invitation per farm and normalized email');

select ok(
  (select c.relrowsecurity from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'profiles'),
  'profiles has RLS enabled'
);
select ok(
  (select c.relrowsecurity from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'farms'),
  'farms has RLS enabled'
);
select ok(
  (select c.relrowsecurity from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'farm_members'),
  'farm_members has RLS enabled'
);
select ok(
  (select c.relrowsecurity from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'farm_member_roles'),
  'farm_member_roles has RLS enabled'
);

select ok(
  not has_column_privilege('authenticated', 'public.farm_invitations', 'token_hash', 'SELECT'),
  'authenticated clients cannot read invitation token hashes'
);
select ok(
  not has_table_privilege('authenticated', 'public.farm_members', 'INSERT')
  and not has_table_privilege('authenticated', 'public.farm_members', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.farm_members', 'DELETE'),
  'authenticated clients cannot directly mutate memberships'
);
select ok(
  has_function_privilege('authenticated', 'public.create_farm(text,text,character)', 'EXECUTE'),
  'authenticated users can create farms through the transactional RPC'
);
select ok(
  not has_function_privilege('anon', 'public.create_farm(text,text,character)', 'EXECUTE'),
  'anonymous users cannot create farms'
);

select * from finish();
rollback;
