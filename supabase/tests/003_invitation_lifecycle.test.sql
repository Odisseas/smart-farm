begin;

select plan(29);

insert into auth.users (id, email, email_confirmed_at) values
  ('90000000-0000-0000-0000-000000000001', 'invite-owner@example.test', pg_catalog.now()),
  ('90000000-0000-0000-0000-000000000002', 'invite-manager@example.test', pg_catalog.now()),
  ('90000000-0000-0000-0000-000000000003', 'invitee@example.test', pg_catalog.now()),
  ('90000000-0000-0000-0000-000000000004', 'wrong-account@example.test', pg_catalog.now()),
  ('90000000-0000-0000-0000-000000000005', 'declinee@example.test', pg_catalog.now()),
  ('90000000-0000-0000-0000-000000000006', 'expiree@example.test', pg_catalog.now()),
  ('90000000-0000-0000-0000-000000000007', 'replacee@example.test', pg_catalog.now()),
  ('90000000-0000-0000-0000-000000000008', 'owner-invitee@example.test', pg_catalog.now()),
  ('90000000-0000-0000-0000-000000000009', 'inbox-accept@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by)
values (
  '91000000-0000-0000-0000-000000000001',
  'Invitation Test Farm',
  'Europe/Athens',
  'GR',
  '90000000-0000-0000-0000-000000000001'
);

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('92000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000001',
   '90000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001'),
  ('92000000-0000-0000-0000-000000000002', '91000000-0000-0000-0000-000000000001',
   '90000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('92000000-0000-0000-0000-000000000001', 'owner', '90000000-0000-0000-0000-000000000001'),
  ('92000000-0000-0000-0000-000000000002', 'manager', '90000000-0000-0000-0000-000000000001');

-- The trusted server creates the invitation and retains the raw token.
set local role service_role;
select invitation_id, acceptance_token, expires_at
from public.create_farm_invitation(
  '90000000-0000-0000-0000-000000000001',
  '91000000-0000-0000-0000-000000000001',
  'invitee@example.test',
  array['operator', 'viewer']::text[]
)
\gset invite_
reset role;

-- The invitation is visible only to the matching verified account.
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000003', true);
select is((select count(*)::integer from public.get_my_pending_farm_invitations()), 1,
  'Verified invitee sees their pending invitation');

select pg_catalog.set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000004', true);
select throws_ok(
  pg_catalog.format(
    'select public.respond_to_farm_invitation(%L::uuid, %L, %L)',
    :'invite_invitation_id', 'accept', :'invite_acceptance_token'
  ),
  '42501',
  'This invitation belongs to a different verified email address',
  'Forwarded invitation cannot be accepted by a different account'
);

select pg_catalog.set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000003', true);
select throws_ok(
  pg_catalog.format(
    'select public.respond_to_farm_invitation(%L::uuid, %L, %L)',
    :'invite_invitation_id', 'accept', 'incorrect-token'
  ),
  '28000',
  'Invalid invitation token',
  'Incorrect acceptance token is rejected'
);

select lives_ok(
  pg_catalog.format(
    'select public.respond_to_farm_invitation(%L::uuid, %L, %L)',
    :'invite_invitation_id', 'accept', :'invite_acceptance_token'
  ),
  'Matching verified invitee can explicitly accept the invitation'
);

select ok(public.is_active_farm_member('91000000-0000-0000-0000-000000000001'),
  'Acceptance creates an active farm membership');
select ok(public.has_farm_role('91000000-0000-0000-0000-000000000001', array['operator']::text[]),
  'Acceptance assigns the first proposed role');
select ok(public.has_farm_role('91000000-0000-0000-0000-000000000001', array['viewer']::text[]),
  'Acceptance assigns every proposed role');

reset role;
select ok(exists (
  select 1 from public.farm_invitation_events
  where invitation_id = :'invite_invitation_id'
    and event_type = 'accepted'
    and recipient_user_id = '90000000-0000-0000-0000-000000000001'
), 'Acceptance creates an outbox event for the inviter');
set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000003', true);

select is((select count(*)::integer from public.get_my_pending_farm_invitations()), 0,
  'Accepted invitation leaves the active inbox');
select is((select invitation_status from public.get_my_farm_invitation_history()
  where invitation_id = :'invite_invitation_id'), 'accepted',
  'Invitee history retains accepted status');

select pg_catalog.set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000001', true);
select is((select invitation_status from public.get_farm_invitation_history(
  '91000000-0000-0000-0000-000000000001'
  ) where invitation_id = :'invite_invitation_id'), 'accepted',
  'Inviter history retains accepted status');

-- The in-app inbox does not expose the raw email token. A matching verified
-- account can therefore accept explicitly using the invitation ID alone.
reset role;
set local role service_role;
select invitation_id
from public.create_farm_invitation(
  '90000000-0000-0000-0000-000000000001',
  '91000000-0000-0000-0000-000000000001',
  'inbox-accept@example.test',
  array['operator']::text[]
)
\gset inbox_
reset role;

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000009', true);
select lives_ok(
  pg_catalog.format(
    'select public.respond_to_farm_invitation(%L::uuid, %L, NULL)',
    :'inbox_invitation_id', 'accept'
  ),
  'Matching verified invitee can accept from the in-app inbox without an email token'
);
select ok(public.is_active_farm_member('91000000-0000-0000-0000-000000000001'),
  'Tokenless inbox acceptance creates an active farm membership');

-- Declining never creates membership and produces an inviter outbox event.
reset role;
set local role service_role;
select invitation_id, acceptance_token
from public.create_farm_invitation(
  '90000000-0000-0000-0000-000000000001',
  '91000000-0000-0000-0000-000000000001',
  'declinee@example.test',
  array['operator']::text[]
)
\gset decline_
reset role;

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000005', true);
select lives_ok(
  pg_catalog.format(
    'select public.respond_to_farm_invitation(%L::uuid, %L, NULL)',
    :'decline_invitation_id', 'decline'
  ),
  'Verified invitee can explicitly decline an invitation'
);
select ok(not public.is_active_farm_member('91000000-0000-0000-0000-000000000001'),
  'Declining does not create farm membership');

reset role;
select ok(exists (
  select 1 from public.farm_invitation_events
  where invitation_id = :'decline_invitation_id'
    and event_type = 'declined'
    and recipient_user_id = '90000000-0000-0000-0000-000000000001'
), 'Decline creates an outbox event for the inviter');

-- Expiry is a quiet terminal transition: no notification is generated.
set local role service_role;
select invitation_id
from public.create_farm_invitation(
  '90000000-0000-0000-0000-000000000001',
  '91000000-0000-0000-0000-000000000001',
  'expiree@example.test',
  array['viewer']::text[]
)
\gset expired_
reset role;

-- The database rejects terminal metadata while an invitation is still pending.
select throws_ok(
  pg_catalog.format(
    'update public.farm_invitations set expired_at = pg_catalog.now() where id = %L::uuid',
    :'expired_invitation_id'
  ),
  '23514', null,
  'Pending invitation cannot carry an expiry timestamp'
);
select throws_ok(
  pg_catalog.format(
    'update public.farm_invitations set accepted_by = %L::uuid where id = %L::uuid',
    '90000000-0000-0000-0000-000000000003',
    :'expired_invitation_id'
  ),
  '23514', null,
  'Pending invitation cannot carry terminal actor attribution'
);

update public.farm_invitations
set created_at = pg_catalog.now() - interval '8 days',
    expires_at = pg_catalog.now() - interval '1 minute'
where id = :'expired_invitation_id';

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000006', true);
select is((select count(*)::integer from public.get_my_pending_farm_invitations()), 0,
  'Expired invitation disappears from active inbox');

reset role;
select is((select status from public.farm_invitations where id = :'expired_invitation_id'),
  'expired', 'Expired invitation is recorded as expired');
select ok(not exists (
  select 1 from public.farm_invitation_events
  where invitation_id = :'expired_invitation_id'
), 'Expiry creates no notification outbox event');

-- Replacing an invitation revokes the old token and links the old record to
-- the replacement. The replacement can then be explicitly revoked by Owner.
set local role service_role;
select invitation_id, acceptance_token
from public.create_farm_invitation(
  '90000000-0000-0000-0000-000000000001',
  '91000000-0000-0000-0000-000000000001',
  'replacee@example.test',
  array['viewer']::text[]
)
\gset old_
select invitation_id, acceptance_token
from public.create_farm_invitation(
  '90000000-0000-0000-0000-000000000001',
  '91000000-0000-0000-0000-000000000001',
  'replacee@example.test',
  array['operator']::text[]
)
\gset new_
reset role;

select is((select status from public.farm_invitations where id = :'old_invitation_id'),
  'revoked', 'Replacement revokes the previous pending invitation');
select is((select replaced_by_invitation_id from public.farm_invitations where id = :'old_invitation_id'),
  :'new_invitation_id'::uuid, 'Previous invitation links to its replacement');
select is((select status from public.farm_invitations where id = :'new_invitation_id'),
  'pending', 'Replacement invitation remains pending');

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000001', true);
select lives_ok(
  pg_catalog.format('select public.revoke_farm_invitation(%L::uuid, %L)',
    :'new_invitation_id', 'test revocation'),
  'Owner can revoke a pending invitation'
);
reset role;
select is((select status from public.farm_invitations where id = :'new_invitation_id'),
  'revoked', 'Revocation immediately changes invitation status');

-- A Manager cannot revoke an invitation that proposes Owner.
set local role service_role;
select invitation_id
from public.create_farm_invitation(
  '90000000-0000-0000-0000-000000000001',
  '91000000-0000-0000-0000-000000000001',
  'owner-invitee@example.test',
  array['owner']::text[]
)
\gset ownerinvite_
select throws_ok(
  pg_catalog.format('select public.create_farm_invitation(%L::uuid, %L::uuid, %L, %L::text[])',
    '90000000-0000-0000-0000-000000000002',
    '91000000-0000-0000-0000-000000000001',
    'another-owner@example.test',
    array['owner']::text[]::text
  ),
  '42501',
  'Managers cannot invite an Owner',
  'Manager cannot create an Owner invitation'
);
reset role;

set local role authenticated;
select pg_catalog.set_config('request.jwt.claim.sub', '90000000-0000-0000-0000-000000000002', true);
select throws_ok(
  pg_catalog.format('select public.revoke_farm_invitation(%L::uuid, %L)',
    :'ownerinvite_invitation_id', 'manager attempt'),
  '42501',
  'Managers cannot revoke invitations containing Owner',
  'Manager cannot revoke an Owner invitation'
);

reset role;
set local role service_role;
select throws_ok(
  pg_catalog.format('select public.create_farm_invitation(%L::uuid, %L::uuid, %L, %L::text[])',
    '90000000-0000-0000-0000-000000000001',
    '91000000-0000-0000-0000-000000000001',
    'invitee@example.test',
    array['operator']::text[]::text
  ),
  '23505',
  'This user is already an active farm member; change their roles instead',
  'Existing farm member must be managed through role assignment, not re-invited'
);

select * from finish();
rollback;
