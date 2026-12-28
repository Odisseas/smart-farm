begin;
select plan(19);

insert into auth.users (id,email,email_confirmed_at) values
 ('15000000-0000-0000-0000-000000000001','owner-alert-resolve@example.test',now()),
 ('15000000-0000-0000-0000-000000000002','manager-alert-resolve@example.test',now()),
 ('15000000-0000-0000-0000-000000000003','operator-alert-resolve@example.test',now()),
 ('15000000-0000-0000-0000-000000000004','viewer-alert-resolve@example.test',now());

insert into public.farms (id,name,timezone,country_code,created_by) values
 ('35000000-0000-0000-0000-000000000001','Alert Resolution Farm','Europe/Athens','GR','15000000-0000-0000-0000-000000000001'),
 ('35000000-0000-0000-0000-000000000002','Other Resolution Farm','Europe/Athens','GR','15000000-0000-0000-0000-000000000001');

insert into public.farm_members (id,farm_id,user_id,created_by) values
 ('45000000-0000-0000-0000-000000000001','35000000-0000-0000-0000-000000000001','15000000-0000-0000-0000-000000000001','15000000-0000-0000-0000-000000000001'),
 ('45000000-0000-0000-0000-000000000002','35000000-0000-0000-0000-000000000001','15000000-0000-0000-0000-000000000002','15000000-0000-0000-0000-000000000001'),
 ('45000000-0000-0000-0000-000000000003','35000000-0000-0000-0000-000000000001','15000000-0000-0000-0000-000000000003','15000000-0000-0000-0000-000000000001'),
 ('45000000-0000-0000-0000-000000000004','35000000-0000-0000-0000-000000000001','15000000-0000-0000-0000-000000000004','15000000-0000-0000-0000-000000000001');

insert into public.farm_member_roles (farm_member_id,role,assigned_by) values
 ('45000000-0000-0000-0000-000000000001','owner','15000000-0000-0000-0000-000000000001'),
 ('45000000-0000-0000-0000-000000000002','manager','15000000-0000-0000-0000-000000000001'),
 ('45000000-0000-0000-0000-000000000003','operator','15000000-0000-0000-0000-000000000001'),
 ('45000000-0000-0000-0000-000000000004','viewer','15000000-0000-0000-0000-000000000001');

insert into public.alerts (
  id,farm_id,source_type,category,severity,deduplication_key,title,summary,first_occurred_at,last_occurred_at
) values
 ('55000000-0000-0000-0000-000000000001','35000000-0000-0000-0000-000000000001','station','safety','critical','station:test:safety','Unexpected pump feedback','Independent feedback reported an unexpected state.',now(),now()),
 ('55000000-0000-0000-0000-000000000002','35000000-0000-0000-0000-000000000002','station','connectivity','warning','station:other:connectivity','Other farm station offline','Other farm station has stopped reporting.',now(),now());

select ok(has_function_privilege('authenticated','public.resolve_farm_alert(uuid,text)','EXECUTE'),'authenticated can call alert resolution RPC');
select ok(not has_function_privilege('anon','public.resolve_farm_alert(uuid,text)','EXECUTE'),'anon cannot call alert resolution RPC');

set local role authenticated;
select set_config('request.jwt.claim.sub','15000000-0000-0000-0000-000000000001',true);
select ok(not public.has_farm_permission('35000000-0000-0000-0000-000000000001','farm.alerts.resolve'),'Owner cannot resolve operational alerts without Manager role');
select throws_ok(
 $$select public.resolve_farm_alert('55000000-0000-0000-0000-000000000001','Owner resolution')$$,
 '42501',null,'Owner-only membership cannot resolve alerts'
);

select set_config('request.jwt.claim.sub','15000000-0000-0000-0000-000000000002',true);
select ok(public.has_farm_permission('35000000-0000-0000-0000-000000000001','farm.alerts.resolve'),'Manager has alert resolution permission');
select lives_ok(
 $$select public.resolve_farm_alert('55000000-0000-0000-0000-000000000001','Pump feedback was inspected and the station was secured.')$$,
 'Manager can resolve an alert with a reason'
);
select is(
 (select status || ' / ' || (resolved_by='15000000-0000-0000-0000-000000000002')::text || ' / ' || resolved_reason
    from public.alerts where id='55000000-0000-0000-0000-000000000001'),
 'resolved / true / Pump feedback was inspected and the station was secured.',
 'resolution status, actor and reason are persisted'
);
select is(
 (select event_type || ' / ' || (context->>'resolution_reason')
    from public.alert_events where alert_id='55000000-0000-0000-0000-000000000001'),
 'manual_resolution / Pump feedback was inspected and the station was secured.',
 'resolution is recorded in immutable alert history'
);
select is(
 (select count(*)::integer from public.notifications where alert_id='55000000-0000-0000-0000-000000000001' and recipient_user_id='15000000-0000-0000-0000-000000000002' and body='Pump feedback was inspected and the station was secured.'),
 1,
 'resolution event creates the Manager inbox item'
);
select is(
 public.resolve_farm_alert('55000000-0000-0000-0000-000000000001','Repeated request'),
 '55000000-0000-0000-0000-000000000001'::uuid,
 'repeated resolution returns the existing alert'
);
select is(
 (select count(*)::integer from public.alert_events where alert_id='55000000-0000-0000-0000-000000000001'),
 1,
 'repeated resolution does not duplicate the history event'
);

select set_config('request.jwt.claim.sub','15000000-0000-0000-0000-000000000003',true);
select is(
 (select count(*)::integer from public.notifications where alert_id='55000000-0000-0000-0000-000000000001' and recipient_user_id='15000000-0000-0000-0000-000000000003' and body='Pump feedback was inspected and the station was secured.'),
 1,
 'resolution event creates the Operator inbox item independently'
);
select ok(not public.has_farm_permission('35000000-0000-0000-0000-000000000001','farm.alerts.resolve'),'Operator cannot resolve operational alerts');
select throws_ok(
 $$select public.resolve_farm_alert('55000000-0000-0000-0000-000000000001','Operator resolution')$$,
 '42501',null,'Operator cannot resolve alerts'
);

select set_config('request.jwt.claim.sub','15000000-0000-0000-0000-000000000004',true);
select ok(not public.has_farm_permission('35000000-0000-0000-0000-000000000001','farm.alerts.resolve'),'Viewer cannot resolve operational alerts');
select throws_ok(
 $$select public.resolve_farm_alert('55000000-0000-0000-0000-000000000001','Viewer resolution')$$,
 '42501',null,'Viewer cannot resolve alerts'
);

select set_config('request.jwt.claim.sub','15000000-0000-0000-0000-000000000002',true);
select throws_ok(
 $$select public.resolve_farm_alert('55000000-0000-0000-0000-000000000002','Cross-farm resolution')$$,
 '42501',null,'Manager cannot resolve another farm alert'
);
select throws_ok(
 $$select public.resolve_farm_alert('55000000-0000-0000-0000-000000000001','   ')$$,
 '22023',null,'blank resolution reason is rejected'
);
select throws_ok(
 $$select public.resolve_farm_alert('55000000-0000-0000-0000-000000000001',pg_catalog.repeat('x',501))$$,
 '22023',null,'oversized resolution reason is rejected'
);

select * from finish();
rollback;
