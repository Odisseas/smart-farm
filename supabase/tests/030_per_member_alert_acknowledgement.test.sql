begin;
select plan(14);

insert into auth.users (id,email,email_confirmed_at) values
 ('14000000-0000-0000-0000-000000000001','owner-alert-ack@example.test',now()),
 ('14000000-0000-0000-0000-000000000002','manager-alert-ack@example.test',now()),
 ('14000000-0000-0000-0000-000000000003','operator-alert-ack@example.test',now()),
 ('14000000-0000-0000-0000-000000000004','viewer-alert-ack@example.test',now());

insert into public.farms (id,name,timezone,country_code,created_by) values
 ('34000000-0000-0000-0000-000000000001','Alert Acknowledgement Farm','Europe/Athens','GR','14000000-0000-0000-0000-000000000001'),
 ('34000000-0000-0000-0000-000000000002','Other Alert Farm','Europe/Athens','GR','14000000-0000-0000-0000-000000000001');

insert into public.farm_members (id,farm_id,user_id,created_by) values
 ('44000000-0000-0000-0000-000000000001','34000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000002','34000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000002','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000003','34000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000003','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000004','34000000-0000-0000-0000-000000000001','14000000-0000-0000-0000-000000000004','14000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id,role,assigned_by) values
 ('44000000-0000-0000-0000-000000000001','owner','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000002','manager','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000003','operator','14000000-0000-0000-0000-000000000001'),
 ('44000000-0000-0000-0000-000000000004','viewer','14000000-0000-0000-0000-000000000001');

insert into public.alerts (
  id,farm_id,source_type,category,severity,deduplication_key,title,summary,first_occurred_at,last_occurred_at
) values
 ('54000000-0000-0000-0000-000000000001','34000000-0000-0000-0000-000000000001','station','connectivity','warning','station:test:connectivity','Controller offline','The controller has stopped reporting.',now(),now()),
 ('54000000-0000-0000-0000-000000000002','34000000-0000-0000-0000-000000000002','station','connectivity','warning','station:other:connectivity','Other farm controller offline','Other farm controller has stopped reporting.',now(),now());

select ok(has_function_privilege('authenticated','public.acknowledge_farm_alert(uuid,uuid,text)','EXECUTE'),'authenticated can acknowledge farm alerts');
select ok(not has_function_privilege('anon','public.acknowledge_farm_alert(uuid,uuid,text)','EXECUTE'),'anon cannot acknowledge farm alerts');
select ok(not has_table_privilege('authenticated','public.alert_acknowledgements','INSERT'),'authenticated cannot insert acknowledgement rows directly');

set local role authenticated;
select set_config('request.jwt.claim.sub','14000000-0000-0000-0000-000000000001',true);
select lives_ok(
 $$select public.acknowledge_farm_alert('34000000-0000-0000-0000-000000000001','54000000-0000-0000-0000-000000000001','Checked the incident')$$,
 'Owner can acknowledge an alert'
);
select is(
 (select note || ' / ' || (acknowledged_by_user_id='14000000-0000-0000-0000-000000000001')::text
    from public.alert_acknowledgements where alert_id='54000000-0000-0000-0000-000000000001'),
 'Checked the incident / true',
 'acknowledgement records actor and optional note'
);
select is(
 public.acknowledge_farm_alert('34000000-0000-0000-0000-000000000001','54000000-0000-0000-0000-000000000001','A different note'),
 (select id from public.alert_acknowledgements where alert_id='54000000-0000-0000-0000-000000000001' and farm_member_id='44000000-0000-0000-0000-000000000001'),
 'repeated acknowledgement is idempotent and returns the original record'
);
select is(
 (select count(*)::integer from public.alert_acknowledgements where alert_id='54000000-0000-0000-0000-000000000001'),
 1,
 'one member cannot create duplicate acknowledgements'
);

select set_config('request.jwt.claim.sub','14000000-0000-0000-0000-000000000002',true);
select lives_ok(
 $$select public.acknowledge_farm_alert('34000000-0000-0000-0000-000000000001','54000000-0000-0000-0000-000000000001',null)$$,
 'Manager can acknowledge the same alert independently'
);
select is(
 (select count(*)::integer from public.alert_acknowledgements where alert_id='54000000-0000-0000-0000-000000000001'),
 2,
 'acknowledgement is per member, not shared across the farm'
);

select set_config('request.jwt.claim.sub','14000000-0000-0000-0000-000000000004',true);
select lives_ok(
 $$select public.acknowledge_farm_alert('34000000-0000-0000-0000-000000000001','54000000-0000-0000-0000-000000000001',null)$$,
 'Viewer can acknowledge an alert'
);

select set_config('request.jwt.claim.sub','14000000-0000-0000-0000-000000000003',true);
select lives_ok(
 $$select public.acknowledge_farm_alert('34000000-0000-0000-0000-000000000001','54000000-0000-0000-0000-000000000001',null)$$,
 'Operator can acknowledge an alert'
);

select set_config('request.jwt.claim.sub','14000000-0000-0000-0000-000000000002',true);
select throws_ok(
 $$select public.acknowledge_farm_alert('34000000-0000-0000-0000-000000000002','54000000-0000-0000-0000-000000000002',null)$$,
 '42501',null,'member cannot acknowledge another farm alert'
);
select throws_ok(
 $$select public.acknowledge_farm_alert('34000000-0000-0000-0000-000000000001','54000000-0000-0000-0000-000000000001',pg_catalog.repeat('x',501))$$,
 '22023',null,'oversized acknowledgement note is rejected'
);

select is(
 (select status from public.alerts where id='54000000-0000-0000-0000-000000000001'),
 'open',
 'acknowledgement does not resolve or mutate the shared alert'
);

select * from finish();
rollback;
