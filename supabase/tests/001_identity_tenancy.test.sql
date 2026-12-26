begin;

select plan(38);

select has_table('public', 'profiles', 'profiles table exists');
select has_table('public', 'farms', 'farms table exists');
select has_table('public', 'farm_members', 'farm_members table exists');
select has_table('public', 'farm_member_roles', 'farm_member_roles table exists');
select has_table('public', 'farm_invitations', 'farm_invitations table exists');
select has_table('public', 'farm_invitation_roles', 'farm_invitation_roles table exists');
select has_table('public', 'farm_ownership_transfers', 'ownership transfer history exists');
select has_table('public', 'farm_invitation_events', 'invitation notification outbox exists');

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
  (select c.relrowsecurity from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'farm_invitation_events'),
  'invitation outbox has RLS enabled'
);
select ok(
  exists (
    select 1 from storage.buckets
    where id = 'farm-avatars'
      and public = false
      and allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']::text[]
  ),
  'farm avatar bucket is private and restricted to supported image MIME types'
);
select ok(
  exists (
    select 1 from storage.buckets
    where id = 'farm-avatars'
      and file_size_limit = 5242880
  ),
  'farm avatar bucket enforces a 5 MiB upload size limit'
);
select ok(
  (select c.relrowsecurity from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'farm_invitations'),
  'farm invitations have RLS enabled'
);
select ok(
  (select c.relrowsecurity from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'farm_invitation_roles'),
  'farm invitation roles have RLS enabled'
);
select ok(
  (select c.relrowsecurity from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = 'farm_ownership_transfers'),
  'ownership transfers have RLS enabled'
);

select ok(
  not has_column_privilege('authenticated', 'public.farm_invitations', 'token_hash', 'SELECT'),
  'authenticated clients cannot read invitation token hashes'
);
select ok(
  not has_table_privilege('authenticated', 'public.farm_invitation_events', 'SELECT'),
  'authenticated clients cannot read the notification outbox'
);
select ok(
  has_table_privilege('service_role', 'public.farm_invitation_events', 'SELECT')
  and has_column_privilege('service_role', 'public.farm_invitation_events', 'processed_at', 'UPDATE'),
  'trusted server role can process outbox events'
);
select ok(
  not has_table_privilege('authenticated', 'public.farm_members', 'INSERT')
  and not has_table_privilege('authenticated', 'public.farm_members', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.farm_members', 'DELETE'),
  'authenticated clients cannot directly mutate memberships'
);
select ok(
  not has_table_privilege('authenticated', 'public.farms', 'INSERT')
  and not has_table_privilege('authenticated', 'public.farms', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.farms', 'DELETE')
  and not has_table_privilege('authenticated', 'public.farm_member_roles', 'INSERT')
  and not has_table_privilege('authenticated', 'public.farm_member_roles', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.farm_member_roles', 'DELETE')
  and not has_table_privilege('authenticated', 'public.farm_invitations', 'INSERT')
  and not has_table_privilege('authenticated', 'public.farm_invitations', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.farm_invitations', 'DELETE')
  and not has_table_privilege('authenticated', 'public.farm_invitation_roles', 'INSERT')
  and not has_table_privilege('authenticated', 'public.farm_invitation_roles', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.farm_invitation_roles', 'DELETE')
  and not has_table_privilege('authenticated', 'public.farm_ownership_transfers', 'INSERT')
  and not has_table_privilege('authenticated', 'public.farm_ownership_transfers', 'UPDATE')
  and not has_table_privilege('authenticated', 'public.farm_ownership_transfers', 'DELETE'),
  'authenticated clients cannot directly mutate protected farm identity records'
);
select ok(
  has_function_privilege('authenticated', 'public.create_farm(text,text,character)', 'EXECUTE'),
  'authenticated users can create farms through the transactional RPC'
);
select ok(
  not has_function_privilege('anon', 'public.create_farm(text,text,character)', 'EXECUTE'),
  'anonymous users cannot create farms'
);
select ok(has_function_privilege('authenticated', 'public.change_farm_member_role(uuid,uuid,text,boolean,text)', 'EXECUTE'), 'authenticated users can change roles only through the role RPC');
select ok(has_function_privilege('authenticated', 'public.end_farm_membership(uuid,uuid,text)', 'EXECUTE'), 'authenticated users can end membership only through the membership RPC');
select ok(has_function_privilege('authenticated', 'public.transfer_farm_ownership(uuid,uuid)', 'EXECUTE'), 'authenticated Owners can transfer ownership through the transfer RPC');
select ok(
  not has_function_privilege('authenticated', 'public.create_farm_invitation(uuid,uuid,text,text[])', 'EXECUTE'),
  'authenticated clients cannot access raw invitation token creation'
);
select ok(
  has_function_privilege('service_role', 'public.create_farm_invitation(uuid,uuid,text,text[])', 'EXECUTE'),
  'trusted server role can create invitations for a validated actor'
);
select ok(has_function_privilege('authenticated', 'public.get_my_pending_farm_invitations()', 'EXECUTE'), 'authenticated users can list their pending invitations');
select ok(has_function_privilege('authenticated', 'public.get_my_farm_invitation_history()', 'EXECUTE'), 'authenticated users can read their invitation history');
select ok(has_function_privilege('authenticated', 'public.get_farm_invitation_history(uuid)', 'EXECUTE'), 'farm Owners and Managers can request invitation history');
select ok(has_function_privilege('authenticated', 'public.respond_to_farm_invitation(uuid,text,text)', 'EXECUTE'), 'authenticated users can accept or decline their own invitations');
select ok(has_function_privilege('authenticated', 'public.revoke_farm_invitation(uuid,text)', 'EXECUTE'), 'authorized members can revoke invitations through the RPC');

select * from finish();
rollback;
