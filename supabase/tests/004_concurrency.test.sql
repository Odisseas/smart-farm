-- Real two-session race tests. The dblink sessions run concurrently against
-- the same disposable PostgreSQL database used by the migration workflow.

insert into auth.users (id, email, email_confirmed_at) values
  ('a0000000-0000-0000-0000-000000000001', 'race-owner-a@example.test', pg_catalog.now()),
  ('a0000000-0000-0000-0000-000000000002', 'race-owner-b@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by)
values (
  'a1000000-0000-0000-0000-000000000001',
  'Concurrency Test Farm',
  'Europe/Athens',
  'GR',
  'a0000000-0000-0000-0000-000000000001'
);

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('a2000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001',
   'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001'),
  ('a2000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000001',
   'a0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('a2000000-0000-0000-0000-000000000001', 'owner', 'a0000000-0000-0000-0000-000000000001'),
  ('a2000000-0000-0000-0000-000000000002', 'owner', 'a0000000-0000-0000-0000-000000000001');

create table public.test_concurrent_owner_results (
  actor_id uuid not null,
  outcome text not null
);

create or replace function public.test_concurrent_owner_change(
  p_actor uuid,
  p_target uuid,
  p_farm uuid
)
returns text
language plpgsql
as '
begin
  perform pg_catalog.set_config(''request.jwt.claim.sub'', p_actor::text, false);
  perform pg_catalog.pg_sleep(0.5);

  begin
    perform public.change_farm_member_role(
      p_farm, p_target, ''owner'', false, ''concurrency test''
    );
    insert into public.test_concurrent_owner_results values (p_actor, ''succeeded'');
    return ''succeeded'';
  exception
    when check_violation then
      insert into public.test_concurrent_owner_results values (p_actor, ''rejected_last_owner'');
      return ''rejected_last_owner'';
    when insufficient_privilege then
      insert into public.test_concurrent_owner_results values (p_actor, ''rejected_permission'');
      return ''rejected_permission'';
    when others then
      insert into public.test_concurrent_owner_results values (p_actor, ''unexpected'');
      return ''unexpected'';
  end;
end;
';

create table public.test_concurrent_invitation_results (
  invitation_id uuid not null
);

create or replace function public.test_concurrent_invitation(
  p_actor uuid,
  p_farm uuid,
  p_email text
)
returns uuid
language plpgsql
as '
declare
  v_invitation_id uuid;
begin
  perform pg_catalog.pg_sleep(0.5);
  select created.invitation_id
    into v_invitation_id
  from public.create_farm_invitation(
    p_actor, p_farm, p_email, array[''viewer'']::text[]
  ) as created;

  insert into public.test_concurrent_invitation_results values (v_invitation_id);
  return v_invitation_id;
end;
';

select extensions.dblink_connect(
  'owner_race_a',
  'host=127.0.0.1 dbname=smart_farm_test user=supabase_admin password=postgres'
);
select extensions.dblink_connect(
  'owner_race_b',
  'host=127.0.0.1 dbname=smart_farm_test user=supabase_admin password=postgres'
);

-- Both Owners try to revoke the other Owner concurrently. Farm-row locking
-- must serialize the operations so one succeeds and one is rejected.
select extensions.dblink_send_query(
  'owner_race_a',
  'select public.test_concurrent_owner_change(''a0000000-0000-0000-0000-000000000001'', ''a2000000-0000-0000-0000-000000000002'', ''a1000000-0000-0000-0000-000000000001'')'
);
select extensions.dblink_send_query(
  'owner_race_b',
  'select public.test_concurrent_owner_change(''a0000000-0000-0000-0000-000000000002'', ''a2000000-0000-0000-0000-000000000001'', ''a1000000-0000-0000-0000-000000000001'')'
);
select * from extensions.dblink_get_result('owner_race_a') as result(outcome text);
select * from extensions.dblink_get_result('owner_race_b') as result(outcome text);
-- dblink requires one additional empty result fetch to release each connection.
select * from extensions.dblink_get_result('owner_race_a') as result(outcome text);
select * from extensions.dblink_get_result('owner_race_b') as result(outcome text);

-- Concurrent replacement of the same farm/email invitation must leave one
-- pending invitation and a linked revoked predecessor.
select extensions.dblink_send_query(
  'owner_race_a',
  'select public.test_concurrent_invitation((select fm.user_id from public.farm_members fm join public.farm_member_roles fmr on fmr.farm_member_id = fm.id where fm.farm_id = ''a1000000-0000-0000-0000-000000000001'' and fm.ended_at is null and fmr.role = ''owner'' and fmr.revoked_at is null limit 1), ''a1000000-0000-0000-0000-000000000001'', ''race-invitee@example.test'')'
);
select extensions.dblink_send_query(
  'owner_race_b',
  'select public.test_concurrent_invitation((select fm.user_id from public.farm_members fm join public.farm_member_roles fmr on fmr.farm_member_id = fm.id where fm.farm_id = ''a1000000-0000-0000-0000-000000000001'' and fm.ended_at is null and fmr.role = ''owner'' and fmr.revoked_at is null limit 1), ''a1000000-0000-0000-0000-000000000001'', ''race-invitee@example.test'')'
);
select * from extensions.dblink_get_result('owner_race_a') as result(invitation_id uuid);
select * from extensions.dblink_get_result('owner_race_b') as result(invitation_id uuid);
select * from extensions.dblink_get_result('owner_race_a') as result(invitation_id uuid);
select * from extensions.dblink_get_result('owner_race_b') as result(invitation_id uuid);

select extensions.dblink_disconnect('owner_race_a');
select extensions.dblink_disconnect('owner_race_b');

select plan(7);

select is((
  select count(*)::integer
  from public.test_concurrent_owner_results
  where outcome = 'succeeded'
), 1, 'Exactly one concurrent Owner removal succeeds');

select is((
  select count(*)::integer
  from public.test_concurrent_owner_results
  where outcome in ('rejected_last_owner', 'rejected_permission')
), 1, 'The competing Owner removal is rejected');

select is((
  select count(*)::integer
  from public.farm_members fm
  join public.farm_member_roles fmr on fmr.farm_member_id = fm.id
  where fm.farm_id = 'a1000000-0000-0000-0000-000000000001'
    and fm.ended_at is null
    and fmr.role = 'owner'
    and fmr.revoked_at is null
), 1, 'Concurrent changes cannot remove the farm last Owner');

select is((select count(*)::integer from public.test_concurrent_invitation_results), 2,
  'Both concurrent invitation requests completed');

select is((
  select count(*)::integer
  from public.farm_invitations
  where farm_id = 'a1000000-0000-0000-0000-000000000001'
    and email_normalized = 'race-invitee@example.test'
    and status = 'pending'
), 1, 'Concurrent same-email invitation creation leaves one pending invitation');

select is((
  select count(*)::integer
  from public.farm_invitations
  where farm_id = 'a1000000-0000-0000-0000-000000000001'
    and email_normalized = 'race-invitee@example.test'
    and status = 'revoked'
    and revocation_reason = 'replaced'
), 1, 'Concurrent invitation replacement revokes one predecessor');

select ok(exists (
  select 1
  from public.farm_invitations old_invite
  join public.farm_invitations new_invite
    on new_invite.id = old_invite.replaced_by_invitation_id
  where old_invite.farm_id = 'a1000000-0000-0000-0000-000000000001'
    and old_invite.email_normalized = 'race-invitee@example.test'
    and old_invite.status = 'revoked'
    and new_invite.status = 'pending'
), 'Concurrent replacement preserves the predecessor-to-successor link');

select * from finish();
