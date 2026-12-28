begin;
select plan(18);

insert into auth.users (id,email,email_confirmed_at) values
 ('13000000-0000-0000-0000-000000000001','owner-station-profile@example.test',now()),
 ('13000000-0000-0000-0000-000000000002','manager-station-profile@example.test',now()),
 ('13000000-0000-0000-0000-000000000003','operator-station-profile@example.test',now());

insert into public.farms (id,name,timezone,country_code,created_by) values
 ('33000000-0000-0000-0000-000000000001','Station Profile Farm','Europe/Athens','GR','13000000-0000-0000-0000-000000000001'),
 ('33000000-0000-0000-0000-000000000002','Other Station Profile Farm','Europe/Athens','GR','13000000-0000-0000-0000-000000000001');

insert into public.farm_members (id,farm_id,user_id,created_by) values
 ('43000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000002','33000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000003','33000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000003','13000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id,role,assigned_by) values
 ('43000000-0000-0000-0000-000000000001','owner','13000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000002','manager','13000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000003','operator','13000000-0000-0000-0000-000000000001');

insert into public.pump_stations (id,farm_id,name) values
 ('53000000-0000-0000-0000-000000000002','33000000-0000-0000-0000-000000000002','Foreign Station');

select ok(has_function_privilege('authenticated','public.update_farm_pump_station_profile(uuid,uuid,text,text,numeric,numeric,text,text,text,text)','EXECUTE'),'authenticated can update station profiles');
select ok(has_function_privilege('authenticated','public.update_farm_junction_profile(uuid,uuid,text,text)','EXECUTE'),'authenticated can update junction profiles');
select ok(not has_function_privilege('anon','public.update_farm_pump_station_profile(uuid,uuid,text,text,numeric,numeric,text,text,text,text)','EXECUTE'),'anon cannot update station profiles');
select ok(not has_function_privilege('anon','public.update_farm_junction_profile(uuid,uuid,text,text)','EXECUTE'),'anon cannot update junction profiles');

set local role authenticated;
select set_config('request.jwt.claim.sub','13000000-0000-0000-0000-000000000002',true);
select lives_ok(
 $$select public.create_farm_pump_station('33000000-0000-0000-0000-000000000001','North Pump','Old location',40.6,22.9,'grid','Pump A','Reel A','Old notes')$$,
 'Manager can create station fixture'
);
select lives_ok(
 $$select public.create_farm_junction('33000000-0000-0000-0000-000000000001',(select id from public.pump_stations where farm_id='33000000-0000-0000-0000-000000000001'),'North valve','Old valve notes')$$,
 'Manager can create first junction fixture'
);
select lives_ok(
 $$select public.create_farm_junction('33000000-0000-0000-0000-000000000001',(select id from public.pump_stations where farm_id='33000000-0000-0000-0000-000000000001'),'South valve',null)$$,
 'Manager can create second junction fixture'
);

select lives_ok(
 $$select public.update_farm_pump_station_profile(
   '33000000-0000-0000-0000-000000000001',
   (select id from public.pump_stations where farm_id='33000000-0000-0000-0000-000000000001'),
   'North Pump Updated','New location',40.7,23.0,'generator','Pump B','Reel B','Updated station notes'
 )$$,
 'Manager can update station details'
);
select is(
 (select name || ' / ' || location_notes || ' / ' || power_source || ' / ' || pump_model || ' / ' || reel_model
    from public.pump_stations where farm_id='33000000-0000-0000-0000-000000000001'),
 'North Pump Updated / New location / generator / Pump B / Reel B',
 'station metadata is updated without changing its identity'
);

select lives_ok(
 $$select public.update_farm_junction_profile(
   '33000000-0000-0000-0000-000000000001',
   (select id from public.junctions where farm_id='33000000-0000-0000-0000-000000000001' and name='North valve'),
   'North main valve','Updated valve notes'
 )$$,
 'Manager can update junction label and notes'
);
select is(
 (select name || ' / ' || notes || ' / ' || (updated_by='13000000-0000-0000-0000-000000000002')::text
    from public.junctions where farm_id='33000000-0000-0000-0000-000000000001' and name='North main valve'),
 'North main valve / Updated valve notes / true',
 'junction metadata and updater attribution are saved'
);

select throws_ok(
 $$select public.update_farm_junction_profile(
   '33000000-0000-0000-0000-000000000001',
   (select id from public.junctions where farm_id='33000000-0000-0000-0000-000000000001' and name='North main valve'),
   'South valve',null
 )$$,
 '23505',null,'active junction names remain unique within a station'
);

reset role;
insert into public.station_operations (
  farm_id,station_id,source,status,requested_by_user_id,auto_restart_after_power_loss,
  requested_duration_seconds,remaining_duration_seconds,stop_deadline_at,idempotency_key
)
select '33000000-0000-0000-0000-000000000001',id,'manual','starting',
       '13000000-0000-0000-0000-000000000002',false,60,60,
       pg_catalog.clock_timestamp()+interval '60 seconds',
       '63000000-0000-0000-0000-000000000001'
from public.pump_stations where farm_id='33000000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','13000000-0000-0000-0000-000000000002',true);
select throws_ok(
 $$select public.update_farm_junction_profile(
   '33000000-0000-0000-0000-000000000001',
   (select id from public.junctions where farm_id='33000000-0000-0000-0000-000000000001' and name='North main valve'),
   'Renamed during operation',null
 )$$,
 '55000',null,'junction label cannot change during a station operation'
);

select set_config('request.jwt.claim.sub','13000000-0000-0000-0000-000000000003',true);
select throws_ok(
 $$select public.update_farm_pump_station_profile(
   '33000000-0000-0000-0000-000000000001',
   (select id from public.pump_stations where farm_id='33000000-0000-0000-0000-000000000001'),
   'Operator edit',null,null,null,null,null,null,null
 )$$,
 '42501',null,'Operator cannot update station profiles'
);
select throws_ok(
 $$select public.update_farm_junction_profile(
   '33000000-0000-0000-0000-000000000001',
   (select id from public.junctions where farm_id='33000000-0000-0000-0000-000000000001' limit 1),
   'Operator edit',null
 )$$,
 '42501',null,'Operator cannot update junction profiles'
);

select set_config('request.jwt.claim.sub','13000000-0000-0000-0000-000000000002',true);
select throws_ok(
 $$select public.update_farm_pump_station_profile(
   '33000000-0000-0000-0000-000000000002',
   '53000000-0000-0000-0000-000000000002',
   'Cross farm edit',null,null,null,null,null,null,null
 )$$,
 '42501',null,'Manager cannot update another farm station'
);
select throws_ok(
 $$select public.update_farm_pump_station_profile(
   '33000000-0000-0000-0000-000000000001',
   (select id from public.pump_stations where farm_id='33000000-0000-0000-0000-000000000001'),
   'Invalid coordinates',null,40.5,null,null,null,null,null,null
 )$$,
 '22023',null,'station coordinates must be supplied as a pair'
);
select throws_ok(
 $$select public.update_farm_pump_station_profile(
   '33000000-0000-0000-0000-000000000001',
   (select id from public.pump_stations where farm_id='33000000-0000-0000-0000-000000000001'),
   'Invalid power source',null,null,null,'battery',null,null,null
 )$$,
 '22023',null,'unsupported station power source is rejected'
);

select * from finish();
rollback;
