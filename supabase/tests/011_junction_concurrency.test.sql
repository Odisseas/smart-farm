-- Two-session race test for mutually exclusive reported ON indicators.
-- This file commits its fixtures so independent dblink sessions can observe them.

insert into auth.users (id, email, email_confirmed_at) values
  ('a3000000-0000-0000-0000-000000000001', 'junction-race-owner@example.test', pg_catalog.now()),
  ('a3000000-0000-0000-0000-000000000002', 'junction-race-operator-a@example.test', pg_catalog.now()),
  ('a3000000-0000-0000-0000-000000000003', 'junction-race-operator-b@example.test', pg_catalog.now());

insert into public.farms (id, name, timezone, country_code, created_by)
values (
  'a3100000-0000-0000-0000-000000000001',
  'Junction Concurrency Farm',
  'Europe/Athens',
  'GR',
  'a3000000-0000-0000-0000-000000000001'
);

insert into public.farm_members (id, farm_id, user_id, created_by) values
  ('a3200000-0000-0000-0000-000000000001', 'a3100000-0000-0000-0000-000000000001',
   'a3000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001'),
  ('a3200000-0000-0000-0000-000000000002', 'a3100000-0000-0000-0000-000000000001',
   'a3000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001'),
  ('a3200000-0000-0000-0000-000000000003', 'a3100000-0000-0000-0000-000000000001',
   'a3000000-0000-0000-0000-000000000003', 'a3000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id, role, assigned_by) values
  ('a3200000-0000-0000-0000-000000000001', 'owner', 'a3000000-0000-0000-0000-000000000001'),
  ('a3200000-0000-0000-0000-000000000002', 'operator', 'a3000000-0000-0000-0000-000000000001'),
  ('a3200000-0000-0000-0000-000000000003', 'operator', 'a3000000-0000-0000-0000-000000000001');

insert into public.fields (id, farm_id, name) values
  ('a3300000-0000-0000-0000-000000000001', 'a3100000-0000-0000-0000-000000000001', 'Race Field A'),
  ('a3300000-0000-0000-0000-000000000002', 'a3100000-0000-0000-0000-000000000001', 'Race Field B');

insert into public.pump_stations (id, farm_id, name)
values ('a3400000-0000-0000-0000-000000000001',
  'a3100000-0000-0000-0000-000000000001', 'Race Station');

insert into public.station_field_junctions (
  id, farm_id, station_id, field_id, reported_status, created_by, updated_by
) values
  ('a3500000-0000-0000-0000-000000000001',
   'a3100000-0000-0000-0000-000000000001',
   'a3400000-0000-0000-0000-000000000001',
   'a3300000-0000-0000-0000-000000000001',
   'unknown', 'a3000000-0000-0000-0000-000000000001',
   'a3000000-0000-0000-0000-000000000001'),
  ('a3500000-0000-0000-0000-000000000002',
   'a3100000-0000-0000-0000-000000000001',
   'a3400000-0000-0000-0000-000000000001',
   'a3300000-0000-0000-0000-000000000002',
   'unknown', 'a3000000-0000-0000-0000-000000000001',
   'a3000000-0000-0000-0000-000000000001');

insert into public.junction_status_history (
  farm_id, junction_id, previous_status, new_status, changed_by, change_batch_id
) values
  ('a3100000-0000-0000-0000-000000000001',
   'a3500000-0000-0000-0000-000000000001', null, 'unknown',
   'a3000000-0000-0000-0000-000000000001', pg_catalog.gen_random_uuid()),
  ('a3100000-0000-0000-0000-000000000001',
   'a3500000-0000-0000-0000-000000000002', null, 'unknown',
   'a3000000-0000-0000-0000-000000000001', pg_catalog.gen_random_uuid());

create table public.test_junction_concurrency_results (
  actor_id uuid not null,
  outcome text not null
);

create or replace function public.test_concurrent_junction_status(
  p_actor_id uuid,
  p_junction_id uuid
)
returns text
language plpgsql
as $$
declare
  v_state text;
  v_message text;
begin
  perform pg_catalog.set_config('request.jwt.claim.sub', p_actor_id::text, false);
  perform pg_catalog.pg_sleep(0.5);

  begin
    perform public.set_station_field_junction_status(
      p_junction_id, 'on', true, 'concurrent ON test'
    );
    insert into public.test_junction_concurrency_results values (p_actor_id, 'succeeded');
    return 'succeeded';
  exception when others then
    get stacked diagnostics
      v_state = returned_sqlstate,
      v_message = message_text;
    insert into public.test_junction_concurrency_results
      values (p_actor_id, 'failed:' || v_state || ':' || v_message);
    return 'failed:' || v_state;
  end;
end;
$$;

select extensions.dblink_connect(
  'junction_race_a',
  'host=127.0.0.1 dbname=smart_farm_test user=supabase_admin password=postgres'
);
select extensions.dblink_connect(
  'junction_race_b',
  'host=127.0.0.1 dbname=smart_farm_test user=supabase_admin password=postgres'
);

select extensions.dblink_send_query(
  'junction_race_a',
  'select public.test_concurrent_junction_status(''a3000000-0000-0000-0000-000000000002'', ''a3500000-0000-0000-0000-000000000001'')'
);
select extensions.dblink_send_query(
  'junction_race_b',
  'select public.test_concurrent_junction_status(''a3000000-0000-0000-0000-000000000003'', ''a3500000-0000-0000-0000-000000000002'')'
);

select * from extensions.dblink_get_result('junction_race_a') as result(outcome text);
select * from extensions.dblink_get_result('junction_race_b') as result(outcome text);
-- Drain each connection's empty trailing result set.
select * from extensions.dblink_get_result('junction_race_a') as result(outcome text);
select * from extensions.dblink_get_result('junction_race_b') as result(outcome text);

select extensions.dblink_disconnect('junction_race_a');
select extensions.dblink_disconnect('junction_race_b');

select plan(6);

select is((
  select count(*)::integer from public.test_junction_concurrency_results
  where outcome = 'succeeded'
), 2, 'both concurrent explicit status changes complete successfully');

select is((
  select count(*)::integer from public.station_field_junctions
  where farm_id = 'a3100000-0000-0000-0000-000000000001'
    and station_id = 'a3400000-0000-0000-0000-000000000001'
    and retired_at is null and reported_status = 'on'
), 1, 'concurrent status changes leave exactly one active ON junction');

select is((
  select count(*)::integer from public.junction_status_history
  where farm_id = 'a3100000-0000-0000-0000-000000000001'
    and previous_status is not null
), 3, 'concurrent changes record one ON and one OFF/ON displacement sequence');

select is((
  select count(distinct changed_by)::integer from public.junction_status_history
  where farm_id = 'a3100000-0000-0000-0000-000000000001'
    and previous_status is not null
), 2, 'history attributes both concurrent operators');

select is((
  select count(distinct change_batch_id)::integer from public.junction_status_history
  where farm_id = 'a3100000-0000-0000-0000-000000000001'
    and previous_status is not null
), 2, 'each serialized status request retains its own history batch');

select ok(not exists (
  select 1
  from public.station_field_junctions a
  join public.station_field_junctions b
    on b.farm_id = a.farm_id
   and b.station_id = a.station_id
   and b.id > a.id
  where a.farm_id = 'a3100000-0000-0000-0000-000000000001'
    and a.retired_at is null and b.retired_at is null
    and a.reported_status = 'on' and b.reported_status = 'on'
), 'no concurrent execution can leave two active ON indicators at one station');

select * from finish();
