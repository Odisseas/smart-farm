begin;
select plan(8);

insert into auth.users (id,email,email_confirmed_at) values
 ('13000000-0000-0000-0000-000000000001','archive-owner@example.test',now()),
 ('13000000-0000-0000-0000-000000000002','archive-manager@example.test',now()),
 ('13000000-0000-0000-0000-000000000003','archive-operator@example.test',now());

insert into public.farms (id,name,timezone,country_code,created_by) values
 ('33000000-0000-0000-0000-000000000001','Archive Test Farm','Europe/Athens','GR','13000000-0000-0000-0000-000000000001');

insert into public.farm_members (id,farm_id,user_id,created_by) values
 ('43000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000002','33000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000002','13000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000003','33000000-0000-0000-0000-000000000001','13000000-0000-0000-0000-000000000003','13000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id,role,assigned_by) values
 ('43000000-0000-0000-0000-000000000001','owner','13000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000002','manager','13000000-0000-0000-0000-000000000001'),
 ('43000000-0000-0000-0000-000000000003','operator','13000000-0000-0000-0000-000000000001');

insert into public.fields (id,farm_id,name,area_stremma) values
 ('53000000-0000-0000-0000-000000000001','33000000-0000-0000-0000-000000000001','Archiveable Field',12);

select ok(has_function_privilege('authenticated','public.archive_farm_field(uuid,uuid)','EXECUTE'),'authenticated can call the archive RPC');
select ok(not has_function_privilege('anon','public.archive_farm_field(uuid,uuid)','EXECUTE'),'anonymous users cannot call the archive RPC');

set local role authenticated;
select set_config('request.jwt.claim.sub','13000000-0000-0000-0000-000000000003',true);
select throws_ok(
 $$select public.archive_farm_field('33000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001')$$,
 '42501',null,'Operators cannot archive fields'
);

select set_config('request.jwt.claim.sub','13000000-0000-0000-0000-000000000002',true);
select is(
 public.archive_farm_field('33000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001'),
 '53000000-0000-0000-0000-000000000001'::uuid,
 'Managers can archive a field'
);
select ok(
 (select archived_at is not null from public.fields where id='53000000-0000-0000-0000-000000000001'),
 'Archiving timestamps the field instead of deleting it'
);
select is(
 (select name from public.fields where id='53000000-0000-0000-0000-000000000001'),
 'Archiveable Field',
 'Archived field data remains available for history'
);
select throws_ok(
 $$select public.archive_farm_field('33000000-0000-0000-0000-000000000001','53000000-0000-0000-0000-000000000001')$$,
 'P0002',null,'An already archived field cannot be archived again'
);

select * from finish();
rollback;
