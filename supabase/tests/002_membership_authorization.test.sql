begin;

select plan(22);

-- Synthetic identities: three members in one farm and one isolated member.
insert into auth.users (id, email, email_confirmed_at) values
  ('10000000-0000-0000-0000-000000000001', 'owner@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000002', 'operator@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000003', 'manager@example.test', pg_catalog.now()),
  ('20000000-0000-0000-0000-000000000001', 'other-farm@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('30000000-0000-0000-0000-000000000001', 'Test Farm Alpha', 'Europe/Athens', 'GR',
   '10000000-0000-0000-0000-000000000001'),
  ('30000000-0000-0000-0000-000000000002', 'Test Farm Beta', 'Europe/Athens', 'GR',
   '20000000-0000-0000-0000-000000000001');

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000004', '30000000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('40000000-0000-0000-0000-000000000001', 'owner', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000002', 'operator', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000003', 'manager', '10000000-0000-0000-0000-000000000001'),
  ('40000000-0000-0000-0000-000000000004', 'owner', '20000000-0000-0000-0000-000000000001');

insert into storage.objects (bucket_id, name) values
  ('farm-avatars', '10000000-0000-0000-0000-000000000001/avatar.png'),
  ('farm-avatars', '10000000-0000-0000-0000-000000000002/avatar.png'),
  ('farm-avatars', '20000000-0000-0000-0000-000000000001/avatar.png');

set local role authenticated;

-- Operator: sees same-farm profiles and farm data, but not the member roster.
select pg_catalog.set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', true);

select is((select count(*)::integer from public.profiles), 3,
  'Operator can see profiles of active members in the same farm');
select ok(not exists (
  select 1 from public.profiles
  where user_id = '20000000-0000-0000-0000-000000000001'
), 'Operator cannot see profiles from another farm');
select is((select count(*)::integer from public.farms), 1,
  'Operator can see only their own farm');
select is((select count(*)::integer from public.farm_members), 0,
  'Operator cannot read membership roster');
select is((select count(*)::integer from public.farm_member_roles), 0,
  'Operator cannot read role assignment history');

select is((select count(*)::integer from storage.objects where bucket_id = 'farm-avatars'), 2,
  'Operator can read own and same-farm avatars but not another farm');
select throws_ok(
  'insert into storage.objects (bucket_id, name) values (''farm-avatars'', ''10000000-0000-0000-0000-000000000001/forged.png'')',
  '42501', null,
  'Operator cannot upload an avatar under another member path'
);
select lives_ok(
  'insert into storage.objects (bucket_id, name) values (''farm-avatars'', ''10000000-0000-0000-0000-000000000002/new-avatar.png'')',
  'Operator can upload their own avatar'
);
select lives_ok(
  'delete from storage.objects where bucket_id = ''farm-avatars'' and name = ''10000000-0000-0000-0000-000000000001/avatar.png''',
  'Operator cannot delete another member avatar'
);
select is((select count(*)::integer from storage.objects
  where bucket_id = 'farm-avatars'
    and name = '10000000-0000-0000-0000-000000000001/avatar.png'), 1,
  'Another member avatar remains after the attempted delete');
select lives_ok(
  'delete from storage.objects where bucket_id = ''farm-avatars'' and name = ''10000000-0000-0000-0000-000000000002/new-avatar.png''',
  'Operator can delete their own avatar'
);

-- Manager inherits Operator permissions; Owner does not implicitly inherit them.
select pg_catalog.set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000003', true);
select ok(public.has_farm_role(
  '30000000-0000-0000-0000-000000000001', array['operator']::text[]
), 'Manager inherits Operator permissions');
select throws_ok(
  $$select public.change_farm_member_role(
    '30000000-0000-0000-0000-000000000001',
    '40000000-0000-0000-0000-000000000001',
    'viewer', false, 'test'
  )$$,
  '42501',
  'Managers cannot change an Owner membership',
  'Manager cannot modify an Owner membership'
);
select throws_ok(
  $$select public.change_farm_member_role(
    '30000000-0000-0000-0000-000000000001',
    '40000000-0000-0000-0000-000000000002',
    'owner', true, null
  )$$,
  '42501',
  'Only an Owner can change Owner assignments',
  'Manager cannot grant Owner role'
);

-- Owner does not inherit Operator permissions and cannot remove the last Owner.
select pg_catalog.set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);
select ok(not public.has_farm_role(
  '30000000-0000-0000-0000-000000000001', array['operator']::text[]
), 'Owner alone does not inherit Operator permissions');
select throws_ok(
  $$select public.change_farm_member_role(
    '30000000-0000-0000-0000-000000000001',
    '40000000-0000-0000-0000-000000000001',
    'owner', false, 'test'
  )$$,
  '23514',
  'A farm must retain at least one active Owner',
  'Last active Owner cannot be removed'
);

select lives_ok(
  $$select public.transfer_farm_ownership(
    '30000000-0000-0000-0000-000000000001',
    '40000000-0000-0000-0000-000000000002'
  )$$,
  'Owner can atomically transfer ownership to an existing member'
);

select ok(not public.has_farm_role(
  '30000000-0000-0000-0000-000000000001', array['owner']::text[]
), 'Transferring Owner loses Owner role in the same transaction');

select pg_catalog.set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', true);
select ok(public.has_farm_role(
  '30000000-0000-0000-0000-000000000001', array['owner']::text[]
), 'Recipient becomes Owner after the transfer');

select is((select count(*)::integer from public.farm_members), 3,
  'Ownership transfer preserves membership history and active membership rows');

-- Farm creation is a single transaction that establishes its first Owner.
select pg_catalog.set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000001', true);
select lives_ok(
  'select public.create_farm(''Atomic Test Farm'', ''Europe/Athens'', ''GR'')',
  'Authenticated user can create a farm through the atomic RPC'
);
select ok(exists (
  select 1
  from public.farms f
  join public.farm_members fm on fm.farm_id = f.id
  join public.farm_member_roles fmr on fmr.farm_member_id = fm.id
  where f.name = 'Atomic Test Farm'
    and f.created_by = '20000000-0000-0000-0000-000000000001'
    and fm.user_id = '20000000-0000-0000-0000-000000000001'
    and fm.ended_at is null
    and fmr.role = 'owner'
    and fmr.revoked_at is null
), 'Farm creation establishes the creator membership and Owner role');

select * from finish();
rollback;
