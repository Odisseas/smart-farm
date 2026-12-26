begin;

select plan(24);

-- The helper is deliberately callable by authenticated clients for RLS
-- policies, but it derives identity from auth.uid() and accepts no user ID.
select ok(
  pg_catalog.to_regprocedure('public.has_farm_permission(uuid,text)') is not null,
  'canonical permission helper exists'
);
select ok((
  select p.prosecdef
  from pg_catalog.pg_proc p
  where p.oid = 'public.has_farm_permission(uuid,text)'::pg_catalog.regprocedure
), 'permission helper is SECURITY DEFINER');
select ok((
  select p.proconfig @> array['search_path=""']::text[]
  from pg_catalog.pg_proc p
  where p.oid = 'public.has_farm_permission(uuid,text)'::pg_catalog.regprocedure
), 'permission helper fixes search_path to empty');
select is((
  select p.proargnames
  from pg_catalog.pg_proc p
  where p.oid = 'public.has_farm_permission(uuid,text)'::pg_catalog.regprocedure
), array['p_farm_id', 'p_permission']::text[],
  'permission helper accepts no caller-supplied user or role identity');
select ok(
  pg_catalog.has_function_privilege(
    'authenticated', 'public.has_farm_permission(uuid,text)', 'EXECUTE'
  ),
  'authenticated role can execute the helper for RLS policies'
);
select ok(
  not pg_catalog.has_function_privilege(
    'anon', 'public.has_farm_permission(uuid,text)', 'EXECUTE'
  ),
  'anonymous role cannot execute the helper'
);
select ok(
  not pg_catalog.has_function_privilege(
    'service_role', 'public.has_farm_permission(uuid,text)', 'EXECUTE'
  ),
  'service_role is not granted the human permission helper'
);

-- Synthetic users and farms. All IDs are fixed test fixtures and rolled back.
insert into auth.users (id, email, email_confirmed_at) values
  ('10000000-0000-0000-0000-000000000001', 'owner@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000002', 'manager@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000003', 'operator@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000004', 'viewer@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000005', 'owner-operator@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000006', 'owner-manager@example.test', pg_catalog.now()),
  ('20000000-0000-0000-0000-000000000001', 'other-farm@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000008', 'ended-member@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000009', 'revoked-role@example.test', pg_catalog.now()),
  ('10000000-0000-0000-0000-000000000010', 'pending-invitee@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by) values
  ('30000000-0000-0000-0000-000000000001', 'Permission Farm Alpha',
   'Europe/Athens', 'GR', '10000000-0000-0000-0000-000000000001'),
  ('30000000-0000-0000-0000-000000000002', 'Permission Farm Beta',
   'Europe/Athens', 'GR', '20000000-0000-0000-0000-000000000001');

insert into public.farm_members (
  id, farm_id, user_id, created_by, ended_at, ended_by, end_reason
) values
  ('40000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000002',
   '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000002',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000003',
   '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000003',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000004',
   '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000004',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000005',
   '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000005',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000006',
   '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000006',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000007',
   '30000000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000008',
   '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000008',
   '10000000-0000-0000-0000-000000000001',
   pg_catalog.now(), '10000000-0000-0000-0000-000000000001', 'removed'),
  ('40000000-0000-0000-0000-000000000009',
   '30000000-0000-0000-0000-000000000001',
   '10000000-0000-0000-0000-000000000009',
   '10000000-0000-0000-0000-000000000001', null, null, null);

insert into public.farm_member_roles (
  farm_member_id, role, assigned_by, revoked_at, revoked_by, revoke_reason
) values
  ('40000000-0000-0000-0000-000000000001', 'owner',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000002', 'manager',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000003', 'operator',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000004', 'viewer',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000005', 'owner',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000005', 'operator',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000006', 'owner',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000006', 'manager',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000007', 'owner',
   '20000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000008', 'viewer',
   '10000000-0000-0000-0000-000000000001', null, null, null),
  ('40000000-0000-0000-0000-000000000009', 'viewer',
   '10000000-0000-0000-0000-000000000001',
   pg_catalog.now(), '10000000-0000-0000-0000-000000000001', 'revoked');

insert into public.farm_invitations (
  id, farm_id, email_normalized, token_hash, status, invited_by, expires_at
) values (
  '50000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001',
  'pending-invitee@example.test',
  'test-only-pending-invite-token-hash',
  'pending',
  '10000000-0000-0000-0000-000000000001',
  pg_catalog.now() + interval '7 days'
);

insert into public.farm_invitation_roles (invitation_id, role)
values ('50000000-0000-0000-0000-000000000001', 'viewer');

set local role authenticated;

-- The expected arrays enumerate every permission key in the contract.
-- This tests both granted and denied permissions for each role combination.
select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true
);
select is((
  select coalesce(pg_catalog.array_agg(p.permission order by p.permission collate "C"), array[]::text[])
  from pg_catalog.unnest(array[
    'farm.read', 'farm.audit.read', 'farm.members.read',
    'farm.settings.manage', 'farm.archive', 'farm.restore', 'farm.delete',
    'farm.members.manage_non_owner', 'farm.owners.manage',
    'farm.ownership.transfer', 'farm.structure.manage',
    'farm.hardware.manage', 'farm.invitations.read', 'farm.invitations.manage',
    'farm.safety.manage', 'farm.alert_rules.manage',
    'farm.irrigation.operate', 'farm.irrigation.schedules.manage',
    'farm.alerts.acknowledge'
  ]::text[]) as p(permission)
  where public.has_farm_permission(
    '30000000-0000-0000-0000-000000000001', p.permission
  )
), array[
  'farm.alert_rules.manage', 'farm.alerts.acknowledge', 'farm.archive',
  'farm.audit.read', 'farm.delete', 'farm.hardware.manage',
  'farm.invitations.manage', 'farm.invitations.read', 'farm.members.manage_non_owner', 'farm.members.read', 'farm.owners.manage',
  'farm.ownership.transfer', 'farm.read', 'farm.restore', 'farm.safety.manage',
  'farm.settings.manage', 'farm.structure.manage'
]::text[], 'Owner alone receives administration but not irrigation permissions');

select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', true
);
select is((
  select coalesce(pg_catalog.array_agg(p.permission order by p.permission collate "C"), array[]::text[])
  from pg_catalog.unnest(array[
    'farm.read', 'farm.audit.read', 'farm.members.read',
    'farm.settings.manage', 'farm.archive', 'farm.restore', 'farm.delete',
    'farm.members.manage_non_owner', 'farm.owners.manage',
    'farm.ownership.transfer', 'farm.structure.manage',
    'farm.hardware.manage', 'farm.invitations.read', 'farm.invitations.manage',
    'farm.safety.manage', 'farm.alert_rules.manage',
    'farm.irrigation.operate', 'farm.irrigation.schedules.manage',
    'farm.alerts.acknowledge'
  ]::text[]) as p(permission)
  where public.has_farm_permission(
    '30000000-0000-0000-0000-000000000001', p.permission
  )
), array[
  'farm.alert_rules.manage', 'farm.alerts.acknowledge', 'farm.archive',
  'farm.audit.read', 'farm.hardware.manage', 'farm.invitations.manage',
  'farm.invitations.read', 'farm.irrigation.operate',
  'farm.irrigation.schedules.manage', 'farm.members.manage_non_owner',
  'farm.members.read', 'farm.read', 'farm.safety.manage',
  'farm.settings.manage', 'farm.structure.manage'
]::text[], 'Manager inherits Operator permissions but not Owner-only permissions');

select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000003', true
);
select is((
  select coalesce(pg_catalog.array_agg(p.permission order by p.permission collate "C"), array[]::text[])
  from pg_catalog.unnest(array[
    'farm.read', 'farm.audit.read', 'farm.members.read',
    'farm.settings.manage', 'farm.archive', 'farm.restore', 'farm.delete',
    'farm.members.manage_non_owner', 'farm.owners.manage',
    'farm.ownership.transfer', 'farm.structure.manage',
    'farm.hardware.manage', 'farm.invitations.read', 'farm.invitations.manage',
    'farm.safety.manage', 'farm.alert_rules.manage',
    'farm.irrigation.operate', 'farm.irrigation.schedules.manage',
    'farm.alerts.acknowledge'
  ]::text[]) as p(permission)
  where public.has_farm_permission(
    '30000000-0000-0000-0000-000000000001', p.permission
  )
), array[
  'farm.alerts.acknowledge', 'farm.audit.read', 'farm.irrigation.operate',
  'farm.irrigation.schedules.manage', 'farm.read'
]::text[], 'Operator can operate irrigation and schedules but cannot administer farm configuration');

select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000004', true
);
select is((
  select coalesce(pg_catalog.array_agg(p.permission order by p.permission collate "C"), array[]::text[])
  from pg_catalog.unnest(array[
    'farm.read', 'farm.audit.read', 'farm.members.read',
    'farm.settings.manage', 'farm.archive', 'farm.restore', 'farm.delete',
    'farm.members.manage_non_owner', 'farm.owners.manage',
    'farm.ownership.transfer', 'farm.structure.manage',
    'farm.hardware.manage', 'farm.invitations.read', 'farm.invitations.manage',
    'farm.safety.manage', 'farm.alert_rules.manage',
    'farm.irrigation.operate', 'farm.irrigation.schedules.manage',
    'farm.alerts.acknowledge'
  ]::text[]) as p(permission)
  where public.has_farm_permission(
    '30000000-0000-0000-0000-000000000001', p.permission
  )
), array[
  'farm.alerts.acknowledge', 'farm.audit.read', 'farm.read'
]::text[], 'Viewer has read and acknowledgement permissions only');

select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000005', true
);
select is((
  select coalesce(pg_catalog.array_agg(p.permission order by p.permission collate "C"), array[]::text[])
  from pg_catalog.unnest(array[
    'farm.read', 'farm.audit.read', 'farm.members.read',
    'farm.settings.manage', 'farm.archive', 'farm.restore', 'farm.delete',
    'farm.members.manage_non_owner', 'farm.owners.manage',
    'farm.ownership.transfer', 'farm.structure.manage',
    'farm.hardware.manage', 'farm.invitations.read', 'farm.invitations.manage',
    'farm.safety.manage', 'farm.alert_rules.manage',
    'farm.irrigation.operate', 'farm.irrigation.schedules.manage',
    'farm.alerts.acknowledge'
  ]::text[]) as p(permission)
  where public.has_farm_permission(
    '30000000-0000-0000-0000-000000000001', p.permission
  )
), array[
  'farm.alert_rules.manage', 'farm.alerts.acknowledge', 'farm.archive',
  'farm.audit.read', 'farm.delete', 'farm.hardware.manage',
  'farm.invitations.manage', 'farm.invitations.read', 'farm.irrigation.operate', 'farm.irrigation.schedules.manage',
  'farm.members.manage_non_owner', 'farm.members.read', 'farm.owners.manage',
  'farm.ownership.transfer', 'farm.read', 'farm.restore', 'farm.safety.manage',
  'farm.settings.manage', 'farm.structure.manage'
]::text[], 'Owner plus Operator receives the union of both roles');

select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000006', true
);
select is((
  select coalesce(pg_catalog.array_agg(p.permission order by p.permission collate "C"), array[]::text[])
  from pg_catalog.unnest(array[
    'farm.read', 'farm.audit.read', 'farm.members.read',
    'farm.settings.manage', 'farm.archive', 'farm.restore', 'farm.delete',
    'farm.members.manage_non_owner', 'farm.owners.manage',
    'farm.ownership.transfer', 'farm.structure.manage',
    'farm.hardware.manage', 'farm.invitations.read', 'farm.invitations.manage',
    'farm.safety.manage', 'farm.alert_rules.manage',
    'farm.irrigation.operate', 'farm.irrigation.schedules.manage',
    'farm.alerts.acknowledge'
  ]::text[]) as p(permission)
  where public.has_farm_permission(
    '30000000-0000-0000-0000-000000000001', p.permission
  )
), array[
  'farm.alert_rules.manage', 'farm.alerts.acknowledge', 'farm.archive',
  'farm.audit.read', 'farm.delete', 'farm.hardware.manage',
  'farm.invitations.manage', 'farm.invitations.read', 'farm.irrigation.operate', 'farm.irrigation.schedules.manage',
  'farm.members.manage_non_owner', 'farm.members.read', 'farm.owners.manage',
  'farm.ownership.transfer', 'farm.read', 'farm.restore', 'farm.safety.manage',
  'farm.settings.manage', 'farm.structure.manage'
]::text[], 'Owner plus Manager receives the complete additive permission set');

select ok(
  not public.has_farm_permission('30000000-0000-0000-0000-000000000001', null),
  'null permission name is denied'
);
select ok(
  not public.has_farm_permission('30000000-0000-0000-0000-000000000001', 'farm.superuser'),
  'unknown permission name is denied'
);
select ok(
  not public.has_farm_permission(null, 'farm.read'),
  'null farm ID is denied'
);

select pg_catalog.set_config(
  'request.jwt.claim.sub', '20000000-0000-0000-0000-000000000001', true
);
select ok(
  not public.has_farm_permission('30000000-0000-0000-0000-000000000001', 'farm.read'),
  'a member of another farm cannot probe access to this farm'
);

select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000008', true
);
select ok(
  not public.has_farm_permission('30000000-0000-0000-0000-000000000001', 'farm.read'),
  'ended membership grants no permissions even if a role row remains active'
);

select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000009', true
);
select ok(
  not public.has_farm_permission('30000000-0000-0000-0000-000000000001', 'farm.read'),
  'revoked role grants no permissions'
);

-- Revoke only the Operator role from an Owner + Operator member. The
-- remaining Owner permissions must survive while irrigation permissions vanish.
select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true
);
select lives_ok(
  $test$select public.change_farm_member_role(
    '30000000-0000-0000-0000-000000000001',
    '40000000-0000-0000-0000-000000000005',
    'operator', false, 'permission helper test'
  )$test$,
  'Owner can revoke only the Operator role from an Owner + Operator member'
);

select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000005', true
);
select ok(
  public.has_farm_permission('30000000-0000-0000-0000-000000000001', 'farm.owners.manage'),
  'revoking Operator leaves the separate Owner permissions intact'
);
select ok(
  not public.has_farm_permission('30000000-0000-0000-0000-000000000001', 'farm.irrigation.operate'),
  'revoking Operator removes irrigation permissions not supplied by Owner'
);

select pg_catalog.set_config(
  'request.jwt.claim.sub', '10000000-0000-0000-0000-000000000010', true
);
select ok(
  not public.has_farm_permission('30000000-0000-0000-0000-000000000001', 'farm.read'),
  'a pending invitee without active membership receives no farm permissions'
);

select pg_catalog.set_config('request.jwt.claim.sub', '', true);
select ok(
  not public.has_farm_permission('30000000-0000-0000-0000-000000000001', 'farm.read'),
  'unauthenticated caller receives no permissions'
);

select * from finish();
rollback;
