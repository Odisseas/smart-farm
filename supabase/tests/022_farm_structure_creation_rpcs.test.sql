begin;
select plan(13);

insert into auth.users (id,email,email_confirmed_at) values
 ('11000000-0000-0000-0000-000000000001','owner-create@example.test',now()),
 ('11000000-0000-0000-0000-000000000002','manager-create@example.test',now()),
 ('11000000-0000-0000-0000-000000000003','operator-create@example.test',now()),
 ('11000000-0000-0000-0000-000000000004','other-create@example.test',now());

insert into public.farms (id,name,timezone,country_code,created_by) values
 ('31000000-0000-0000-0000-000000000001','Structure Create Farm','Europe/Athens','GR','11000000-0000-0000-0000-000000000001'),
 ('31000000-0000-0000-0000-000000000002','Other Create Farm','Europe/Athens','GR','11000000-0000-0000-0000-000000000004');

insert into public.farm_members (id,farm_id,user_id,created_by) values
 ('41000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001'),
 ('41000000-0000-0000-0000-000000000002','31000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000002','11000000-0000-0000-0000-000000000001'),
 ('41000000-0000-0000-0000-000000000003','31000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000003','11000000-0000-0000-0000-000000000001'),
 ('41000000-0000-0000-0000-000000000004','31000000-0000-0000-0000-000000000002','11000000-0000-0000-0000-000000000004','11000000-0000-0000-0000-000000000004');

insert into public.farm_member_roles (farm_member_id,role,assigned_by) values
 ('41000000-0000-0000-0000-000000000001','owner','11000000-0000-0000-0000-000000000001'),
 ('41000000-0000-0000-0000-000000000002','manager','11000000-0000-0000-0000-000000000001'),
 ('41000000-0000-0000-0000-000000000003','operator','11000000-0000-0000-0000-000000000001'),
 ('41000000-0000-0000-0000-000000000004','owner','11000000-0000-0000-0000-000000000004');

select ok(has_function_privilege('authenticated','public.create_farm_field(uuid,text,numeric,text,text,text,text,boolean,text,text)','EXECUTE'),'authenticated can call the field creation RPC');
select ok(has_function_privilege('authenticated','public.create_farm_pump_station(uuid,text,text,numeric,numeric,text,text,text,text)','EXECUTE'),'authenticated can call the station creation RPC');
select ok(not has_function_privilege('anon','public.create_farm_field(uuid,text,numeric,text,text,text,text,boolean,text,text)','EXECUTE'),'anon cannot call the field creation RPC');
select ok(not has_function_privilege('anon','public.create_farm_pump_station(uuid,text,text,numeric,numeric,text,text,text,text)','EXECUTE'),'anon cannot call the station creation RPC');

set local role authenticated;
select set_config('request.jwt.claim.sub','11000000-0000-0000-0000-000000000002',true);
select lives_ok(
 $$select public.create_farm_field('31000000-0000-0000-0000-000000000001','North Orchard',12.5,'Olive','Koroneiki','drip',null,false,null,null)$$,
 'Manager can create a farm field'
);
select lives_ok(
 $$select public.create_farm_pump_station('31000000-0000-0000-0000-000000000001','North Pump','Well house',40.64,22.94,'grid',null,null,null)$$,
 'Manager can create a pump station'
);
select is((select count(*)::integer from public.fields where farm_id='31000000-0000-0000-0000-000000000001'),1,'created field is scoped to the requested farm');
select is((select count(*)::integer from public.pump_stations where farm_id='31000000-0000-0000-0000-000000000001'),1,'created station is scoped to the requested farm');

select set_config('request.jwt.claim.sub','11000000-0000-0000-0000-000000000001',true);
select lives_ok(
 $$select public.create_farm_field('31000000-0000-0000-0000-000000000001','Owner Only Field',null,null,null,null,null,false,null,null)$$,
 'Owner can create a farm field without also holding Manager'
);
select lives_ok(
 $$select public.create_farm_pump_station('31000000-0000-0000-0000-000000000001','Owner Only Station',null,null,null,null,null,null,null)$$,
 'Owner can create a pump station without also holding Manager'
);

select set_config('request.jwt.claim.sub','11000000-0000-0000-0000-000000000003',true);
select throws_ok(
 $$select public.create_farm_field('31000000-0000-0000-0000-000000000001','Operator Field',null,null,null,null,null,false,null,null)$$,
 '42501',null,'Operator cannot create fields'
);

select set_config('request.jwt.claim.sub','11000000-0000-0000-0000-000000000002',true);
select throws_ok(
 $$select public.create_farm_pump_station('31000000-0000-0000-0000-000000000002','Cross Farm Station',null,null,null,null,null,null,null)$$,
 '42501',null,'Manager cannot create structure in another farm'
);
select throws_ok(
 $$select public.create_farm_pump_station('31000000-0000-0000-0000-000000000001','Bad Coordinates',null,40.5,null,null,null,null,null)$$,
 '22023',null,'station coordinates must be supplied as a pair'
);

select * from finish();
rollback;
