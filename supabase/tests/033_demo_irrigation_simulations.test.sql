begin;

select plan(16);

insert into auth.users (id,email,email_confirmed_at) values
 ('14000000-0000-0000-0000-000000000001','demo-sim-owner@example.test',now()),
 ('14000000-0000-0000-0000-000000000002','demo-sim-operator@example.test',now());

insert into public.farms (id,name,timezone,country_code,created_by,is_demo) values
 ('34000000-0000-0000-0000-000000000001','Simulation Farm','Europe/Athens','GR','14000000-0000-0000-0000-000000000001',true),
 ('34000000-0000-0000-0000-000000000002','Real Farm','Europe/Athens','GR','14000000-0000-0000-0000-000000000001',false);

insert into public.farm_members (id,farm_id,user_id,created_by) values
 ('44000000-0000-0000-0000-000000000001','34000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000002','34000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000002','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000003','34000000-0000-0000-0000-000000000002','14000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id,role,assigned_by) values
 ('44000000-0000-0000-0000-000000000001','owner','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000002','operator','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000003','owner','14000000-0000-0000-0000-000000000001');

insert into public.pump_stations (id,farm_id,name) values
 ('74000000-0000-0000-0000-000000000001','34000000-0000-0000-0000-000000000001','Demo Station'),
 ('74000000-0000-0000-0000-000000000002','34000000-0000-0000-0000-000000000002','Real Station');

insert into public.fields (id,farm_id,station_id,name) values
 ('64000000-0000-0000-0000-000000000001','34000000-0000-0000-0000-000000000001','74000000-0000-0000-0000-000000000001','Demo Field'),
 ('64000000-0000-0000-0000-000000000002','34000000-0000-0000-0000-000000000002','74000000-0000-0000-0000-000000000002','Real Field');

insert into public.junctions (id,farm_id,station_id,name,created_by,updated_by) values
 ('d4000000-0000-0000-0000-000000000001','34000000-0000-0000-0000-000000000001','74000000-0000-0000-0000-000000000001','Demo valve','14000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001');

insert into public.junction_field_links (id,farm_id,station_id,junction_id,field_id,attached_by) values
 ('e4000000-0000-0000-0000-000000000001','34000000-0000-0000-0000-000000000001','74000000-0000-0000-0000-000000000001','d4000000-0000-0000-0000-000000000001','64000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001');

select ok((select is_demo from public.farms where id='34000000-0000-0000-0000-000000000001'),
  'demo farm flag is available for isolated simulation access');

select has_table('public','demo_irrigation_simulations',
  'simulations use a dedicated table separate from physical station operations');

select ok(not has_table_privilege('authenticated','public.demo_irrigation_simulations','INSERT'),
  'authenticated clients cannot directly create simulations');

select ok(not has_table_privilege('authenticated','public.demo_irrigation_simulations','UPDATE'),
  'authenticated clients cannot directly mutate simulation lifecycle');

set local role authenticated;
select set_config('request.jwt.claim.sub','14000000-0000-0000-0000-000000000002',true);

select ok(public.start_demo_irrigation_simulation(
 '34000000-0000-0000-0000-000000000001',
 '74000000-0000-0000-0000-000000000001',
 '64000000-0000-0000-0000-000000000001',
 600,
 array['d4000000-0000-0000-0000-000000000001'::uuid]
) is not null, 'Operator can start a demo simulation with the attached valve set');

select is((select status from public.demo_irrigation_simulations
 where farm_id='34000000-0000-0000-0000-000000000001'),
 'running', 'demo simulation starts in a clearly separate running state');

select is((select count(*)::integer from public.station_operations
 where farm_id='34000000-0000-0000-0000-000000000001'),
 0, 'demo simulation creates no physical station operation');

select lives_ok(
 $pause_test$select public.pause_demo_irrigation_simulation(
  '34000000-0000-0000-0000-000000000001',
  (select id from public.demo_irrigation_simulations where farm_id='34000000-0000-0000-0000-000000000001')
 )$pause_test$,
 'Operator can pause a demo simulation');

select is((select status from public.demo_irrigation_simulations
 where farm_id='34000000-0000-0000-0000-000000000001'),
 'paused', 'pause preserves the simulation as a resumable state');

select lives_ok(
 $resume_test$select public.resume_demo_irrigation_simulation(
  '34000000-0000-0000-0000-000000000001',
  (select id from public.demo_irrigation_simulations where farm_id='34000000-0000-0000-0000-000000000001'),
  array['d4000000-0000-0000-0000-000000000001'::uuid]
 )$resume_test$,
 'Operator can resume a paused demo simulation after checking its valve set');

select is((select status from public.demo_irrigation_simulations
 where farm_id='34000000-0000-0000-0000-000000000001'),
 'running', 'resume returns the simulation to running with its remaining time');

reset role;

select is((select count(*)::integer from public.device_commands
 where farm_id='34000000-0000-0000-0000-000000000001'),
 0, 'demo simulation queues no hardware command');

set local role authenticated;

select throws_ok(
 $$select public.start_demo_irrigation_simulation(
  '34000000-0000-0000-0000-000000000002',
  '74000000-0000-0000-0000-000000000002',
  '64000000-0000-0000-0000-000000000002',
  600, array['d4000000-0000-0000-0000-000000000001'::uuid]
 )$$,
 '23514','demo_simulation_requires_demo_farm',
 'real farms cannot use the simulation start RPC');

select lives_ok(
 $$select public.stop_demo_irrigation_simulation(
  '34000000-0000-0000-0000-000000000001',
  (select id from public.demo_irrigation_simulations where farm_id='34000000-0000-0000-0000-000000000001')
 )$$,
 'Operator can stop a demo simulation');

select is((select status from public.demo_irrigation_simulations
 where farm_id='34000000-0000-0000-0000-000000000001'),
 'stopped', 'stop ends the simulation without asserting physical pump state');

reset role;

select ok(not has_function_privilege('anon',
 'public.start_demo_irrigation_simulation(uuid,uuid,uuid,integer,uuid[])','EXECUTE'),
 'anonymous clients cannot start simulations');

select * from finish();
rollback;
