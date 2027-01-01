begin;
select plan(17);

insert into auth.users (id,email,email_confirmed_at) values
 ('12000000-0000-0000-0000-000000000001','owner-profile@example.test',now()),
 ('12000000-0000-0000-0000-000000000002','manager-profile@example.test',now()),
 ('12000000-0000-0000-0000-000000000003','operator-profile@example.test',now()),
 ('12000000-0000-0000-0000-000000000004','other-profile@example.test',now());

insert into public.farms (id,name,timezone,country_code,created_by) values
 ('32000000-0000-0000-0000-000000000001','Profile Farm','Europe/Athens','GR','12000000-0000-0000-0000-000000000001'),
 ('32000000-0000-0000-0000-000000000002','Other Profile Farm','Europe/Athens','GR','12000000-0000-0000-0000-000000000004');

insert into public.farm_members (id,farm_id,user_id,created_by) values
 ('42000000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000001'),
 ('42000000-0000-0000-0000-000000000002','32000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000002','12000000-0000-0000-0000-000000000001'),
 ('42000000-0000-0000-0000-000000000003','32000000-0000-0000-0000-000000000001','12000000-0000-0000-0000-000000000003','12000000-0000-0000-0000-000000000001'),
 ('42000000-0000-0000-0000-000000000004','32000000-0000-0000-0000-000000000002','12000000-0000-0000-0000-000000000004','12000000-0000-0000-0000-000000000004');

insert into public.farm_member_roles (farm_member_id,role,assigned_by) values
 ('42000000-0000-0000-0000-000000000001','owner','12000000-0000-0000-0000-000000000001'),
 ('42000000-0000-0000-0000-000000000002','manager','12000000-0000-0000-0000-000000000001'),
 ('42000000-0000-0000-0000-000000000003','operator','12000000-0000-0000-0000-000000000001'),
 ('42000000-0000-0000-0000-000000000004','owner','12000000-0000-0000-0000-000000000004');

select ok(has_function_privilege('authenticated','public.create_farm_field_profile(uuid,text,numeric,text,text,text,text,boolean,text,text,text,text,text)','EXECUTE'),'authenticated can call complete field creation');
select ok(has_function_privilege('authenticated','public.update_farm_field_profile(uuid,uuid,text,numeric,text,text,text,text,boolean,text,text,text,text,text)','EXECUTE'),'authenticated can update complete field profiles');
select ok(not has_function_privilege('anon','public.create_farm_field_profile(uuid,text,numeric,text,text,text,text,boolean,text,text,text,text,text)','EXECUTE'),'anon cannot create field profiles');
select ok(not has_function_privilege('anon','public.update_farm_field_profile(uuid,uuid,text,numeric,text,text,text,text,boolean,text,text,text,text,text)','EXECUTE'),'anon cannot update field profiles');

set local role authenticated;
select set_config('request.jwt.claim.sub','12000000-0000-0000-0000-000000000002',true);
select lives_ok(
 $$select public.create_farm_field_profile(
   '32000000-0000-0000-0000-000000000001','North Orchard',12.5,'Olive','Koroneiki',
   'drip','Eleni Papadopoulou',true,'Nikos Rallis','TAX-REF-01','AGR-001','Old olive grove','Maria Declarant'
 )$$,
 'Manager can create a complete field profile'
);

select is((select crop_type || ' / ' || seed_variety from public.fields where farm_id='32000000-0000-0000-0000-000000000001' and name='North Orchard'),
          'Olive / Koroneiki','crop type and seed variety remain separate');
select is((select owner_name from public.fields where farm_id='32000000-0000-0000-0000-000000000001' and name='North Orchard'),
          'Eleni Papadopoulou','owner name is saved');
select is((select declarant_name from public.fields where farm_id='32000000-0000-0000-0000-000000000001' and name='North Orchard'),
          'Maria Declarant','AADE declarant is saved independently from owner');
select is((select is_rented from public.fields where farm_id='32000000-0000-0000-0000-000000000001' and name='North Orchard'),
          true,'rented status is saved');
select is((select tax_declaration_ref || ' / ' || agrotiko_code from public.fields where farm_id='32000000-0000-0000-0000-000000000001' and name='North Orchard'),
          'TAX-REF-01 / AGR-001','tax and agricultural references are saved');

select lives_ok(
 $$select public.update_farm_field_profile(
   '32000000-0000-0000-0000-000000000001',
   (select id from public.fields where farm_id='32000000-0000-0000-0000-000000000001' and name='North Orchard'),
   'North Orchard Updated',14,'Olive','Arbequina','sprinkler',
   'Maria Georgiou',false,null,'TAX-REF-02','AGR-002','Updated parcel notes','Nikos Declarant'
 )$$,
 'Manager can update a complete field profile'
);
select is((select name || ' / ' || area_stremma::text || ' / ' || crop_type || ' / ' || seed_variety
             from public.fields where farm_id='32000000-0000-0000-0000-000000000001'),
          'North Orchard Updated / 14 / Olive / Arbequina','field identity, area, crop and variety are updated');
select is((select owner_name || ' / ' || is_rented::text || ' / ' || tax_declaration_ref || ' / ' || agrotiko_code
             from public.fields where farm_id='32000000-0000-0000-0000-000000000001'),
          'Maria Georgiou / false / TAX-REF-02 / AGR-002','ownership and reference details are updated');
select is((select declarant_name from public.fields where farm_id='32000000-0000-0000-0000-000000000001'),
          'Nikos Declarant','AADE declarant can be updated independently from owner');

select set_config('request.jwt.claim.sub','12000000-0000-0000-0000-000000000003',true);
select throws_ok(
 $$select public.update_farm_field_profile(
   '32000000-0000-0000-0000-000000000001',
   (select id from public.fields where farm_id='32000000-0000-0000-0000-000000000001'),
   'Operator Edit',null,null,null,null,null,false,null,null,null,null
 )$$,
 '42501',null,'Operator cannot edit field profiles'
);

select set_config('request.jwt.claim.sub','12000000-0000-0000-0000-000000000002',true);
select throws_ok(
 $$select public.update_farm_field_profile(
   '32000000-0000-0000-0000-000000000002',
   (select id from public.fields where farm_id='32000000-0000-0000-0000-000000000001'),
   'Cross Farm Edit',null,null,null,null,null,false,null,null,null,null
 )$$,
 '42501',null,'Manager cannot edit another farm field'
);

select throws_ok(
 $$select public.update_farm_field_profile(
   '32000000-0000-0000-0000-000000000001',
   (select id from public.fields where farm_id='32000000-0000-0000-0000-000000000001'),
   'Invalid Area',0,null,null,null,null,false,null,null,null,null
 )$$,
 '22023',null,'non-positive area is rejected'
);

select * from finish();
rollback;
