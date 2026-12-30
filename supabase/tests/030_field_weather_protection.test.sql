begin;
select plan(7);

insert into auth.users (id,email,email_confirmed_at) values
 ('14000000-0000-0000-0000-000000000001','weather-owner@example.test',now()),
 ('14000000-0000-0000-0000-000000000002','weather-manager@example.test',now()),
 ('14000000-0000-0000-0000-000000000003','weather-operator@example.test',now());

insert into public.farms (id,name,timezone,country_code,created_by) values
 ('34000000-0000-0000-0000-000000000001','Weather Protection Test Farm','Europe/Athens','GR','14000000-0000-0000-0000-000000000001');

insert into public.farm_members (id,farm_id,user_id,created_by) values
 ('44000000-0000-0000-0000-000000000001','34000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000002','34000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000002','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000003','34000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000003','14000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id,role,assigned_by) values
 ('44000000-0000-0000-0000-000000000001','owner','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000002','manager','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000003','operator','14000000-0000-0000-0000-000000000001');

insert into public.fields (id,farm_id,name,area_stremma) values
 ('54000000-0000-0000-0000-000000000001','34000000-0000-0000-0000-000000000001','Weather Test Field',8);

select ok(
  has_function_privilege('authenticated','public.save_field_weather_protection_rules(uuid,uuid,boolean,numeric,integer,boolean,numeric,numeric,integer)','EXECUTE'),
  'Authenticated users can call the guarded weather-rules RPC'
);
select ok(
  not has_function_privilege('anon','public.save_field_weather_protection_rules(uuid,uuid,boolean,numeric,integer,boolean,numeric,numeric,integer)','EXECUTE'),
  'Anonymous users cannot call the weather-rules RPC'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','14000000-0000-0000-0000-000000000003',true);
select throws_ok(
  $$select public.save_field_weather_protection_rules(
    '34000000-0000-0000-0000-000000000001','54000000-0000-0000-0000-000000000001',
    true,5,60,false,25,20,10
  )$$,
  '42501',null,'Operators cannot change weather-protection rules'
);

select set_config('request.jwt.claim.sub','14000000-0000-0000-0000-000000000002',true);
select lives_ok(
  $$select public.save_field_weather_protection_rules(
    '34000000-0000-0000-0000-000000000001','54000000-0000-0000-0000-000000000001',
    true,4.5,60,true,28,21,10
  )$$,
  'Managers can save field-specific weather-protection rules'
);
select is(
  (select rain_threshold_mm from public.field_weather_protection_rules where field_id='54000000-0000-0000-0000-000000000001'),
  4.5::numeric,
  'The configured rainfall threshold is persisted'
);

select set_config('request.jwt.claim.sub','14000000-0000-0000-0000-000000000003',true);
select is(
  (select count(*)::integer from public.field_weather_protection_rules where field_id='54000000-0000-0000-0000-000000000001'),
  1,
  'Farm members can read their field weather-protection settings'
);
select ok(
  not has_table_privilege('authenticated','public.field_weather_protection_rules','INSERT'),
  'Authenticated users cannot bypass the guarded RPC with direct inserts'
);

select * from finish();
rollback;
