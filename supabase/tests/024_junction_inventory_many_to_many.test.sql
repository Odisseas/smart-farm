begin;

select plan(18);

insert into auth.users (id,email,email_confirmed_at) values
 ('12000000-0000-0000-0000-000000000001','junction-owner@example.test',now()),
 ('12000000-0000-0000-0000-000000000002','junction-manager@example.test',now()),
 ('12000000-0000-0000-0000-000000000003','junction-operator@example.test',now()),
 ('12000000-0000-0000-0000-000000000004','junction-other@example.test',now());

insert into public.farms (id,name,timezone,country_code,created_by) values
 ('32000000-0000-0000-0000-000000000001','Junction Farm','Europe/Athens','GR','12000000-0000-0000-0000-000000000001'),
 ('32000000-0000-0000-0000-000000000002','Other Junction Farm','Europe/Athens','GR','12000000-0000-0000-0000-000000000004');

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

select ok(has_function_privilege('authenticated','public.create_farm_junction(uuid,uuid,text,text)','EXECUTE'),
  'authenticated users can call junction creation');
select ok(has_function_privilege('authenticated','public.attach_junction_to_field(uuid,uuid,uuid,text)','EXECUTE'),
  'authenticated users can attach a junction to a field');
select ok(has_function_privilege('authenticated','public.detach_junction_from_field(uuid,uuid,text)','EXECUTE'),
  'authenticated users can detach a junction from a field');
select ok(not has_function_privilege('anon','public.create_farm_junction(uuid,uuid,text,text)','EXECUTE'),
  'anonymous users cannot create junctions');
select ok(not has_table_privilege('authenticated','public.junctions','INSERT'),
  'authenticated users cannot write junction inventory directly');
select ok(not has_table_privilege('authenticated','public.junction_field_links','INSERT'),
  'authenticated users cannot write field attachments directly');

insert into public.fields (id,farm_id,name)
values
 ('62000000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','Field One'),
 ('62000000-0000-0000-0000-000000000002','32000000-0000-0000-0000-000000000001','Field Two');

insert into public.pump_stations (id,farm_id,name)
values
 ('72000000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000001','Station One'),
 ('72000000-0000-0000-0000-000000000002','32000000-0000-0000-0000-000000000001','Station Two');

set local role authenticated;
select set_config('request.jwt.claim.sub','12000000-0000-0000-0000-000000000002',true);

select set_config('test.junction_one',public.create_farm_junction(
 '32000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001','North valve',null)::text,true);
select set_config('test.junction_two',public.create_farm_junction(
 '32000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001','South valve',null)::text,true);
select set_config('test.junction_other_station',public.create_farm_junction(
 '32000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000002','Other station valve',null)::text,true);

select set_config('test.link_one',public.attach_junction_to_field(
 '32000000-0000-0000-0000-000000000001',
 current_setting('test.junction_one')::uuid,
 '62000000-0000-0000-0000-000000000001',
 'first attachment')::text,true);
select lives_ok(
 $$select public.attach_junction_to_field(
 '32000000-0000-0000-0000-000000000001',
 current_setting('test.junction_one')::uuid,
 '62000000-0000-0000-0000-000000000002',
 'same valve serves another field')$$,
 'one physical junction can be attached to multiple fields'
);
select lives_ok(
 $$select public.attach_junction_to_field(
 '32000000-0000-0000-0000-000000000001',
 current_setting('test.junction_two')::uuid,
 '62000000-0000-0000-0000-000000000001',
 'second valve serves first field')$$,
 'one field can have multiple junctions'
);
select is((select station_id from public.fields
  where id='62000000-0000-0000-0000-000000000001'),
  '72000000-0000-0000-0000-000000000001'::uuid,
  'first attached junction establishes the field physical station');
select throws_ok(
 $$select public.attach_junction_to_field(
 '32000000-0000-0000-0000-000000000001',
 current_setting('test.junction_other_station')::uuid,
 '62000000-0000-0000-0000-000000000001',
 'must not connect a field to a second station')$$,
 '23514','junction_station_does_not_match_field_station',
 'a field cannot attach a junction belonging to another station'
);
select is((select count(*)::integer from public.junction_field_links
  where farm_id='32000000-0000-0000-0000-000000000001' and detached_at is null),
  3,'many-to-many links are retained as separate active attachments');

select set_config('request.jwt.claim.sub','12000000-0000-0000-0000-000000000003',true);
select throws_ok(
 $$select public.create_farm_junction(
 '32000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001','Operator valve',null)$$,
 '42501',null,'Operator cannot create junction inventory'
);

select set_config('request.jwt.claim.sub','12000000-0000-0000-0000-000000000002',true);
select throws_ok(
 $$select public.create_farm_junction(
 '32000000-0000-0000-0000-000000000002','72000000-0000-0000-0000-000000000001','Cross farm valve',null)$$,
 '42501',null,'Manager cannot create a junction in another farm'
);

select set_config('request.jwt.claim.sub','12000000-0000-0000-0000-000000000001',true);
select throws_ok(
 $$select public.create_farm_junction(
 '32000000-0000-0000-0000-000000000001','72000000-0000-0000-0000-000000000001','Owner only valve',null)$$,
 '42501',null,'Owner without Manager cannot create junction inventory'
);

reset role;

insert into public.devices (
  id, farm_id, station_id, device_role, device_type, name, enabled
) values (
  'f3000000-0000-0000-0000-000000000002',
  '32000000-0000-0000-0000-000000000001',
  '72000000-0000-0000-0000-000000000001',
  'station_controller', 'raspberry_pi', 'Test controller', true
);

insert into public.station_operations (
  id, farm_id, station_id, source, status, requested_by_user_id,
  controller_device_id, auto_restart_after_power_loss,
  requested_duration_seconds, remaining_duration_seconds,
  stop_deadline_at, started_at, start_received_at, idempotency_key
) values (
  'f3000000-0000-0000-0000-000000000001',
  '32000000-0000-0000-0000-000000000001',
  '72000000-0000-0000-0000-000000000001',
  'manual', 'running', '12000000-0000-0000-0000-000000000002',
  'f3000000-0000-0000-0000-000000000002', false,
  600, 600, pg_catalog.clock_timestamp() + interval '10 minutes',
  pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp(),
  'f3000000-0000-0000-0000-000000000003'
);

insert into public.field_preparation_acknowledgements (
  farm_id, station_id, field_id, operation_id, acknowledgement_type,
  junction_ids, junction_snapshot, acknowledged_by, note, idempotency_key
) values (
  '32000000-0000-0000-0000-000000000001',
  '72000000-0000-0000-0000-000000000001',
  '62000000-0000-0000-0000-000000000001',
  'f3000000-0000-0000-0000-000000000001',
  'manual_start',
  array[
    '73000000-0000-0000-0000-000000000001'::uuid,
    '73000000-0000-0000-0000-000000000002'::uuid
  ],
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('id','73000000-0000-0000-0000-000000000001','name','North valve'),
    pg_catalog.jsonb_build_object('id','73000000-0000-0000-0000-000000000002','name','South valve')
  ),
  '12000000-0000-0000-0000-000000000002',
  'Operator prepared the complete field valve set',
  'f3000000-0000-0000-0000-000000000004'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','12000000-0000-0000-0000-000000000002',true);
select throws_ok(
 $$select public.detach_junction_from_field(
 '32000000-0000-0000-0000-000000000001',
 current_setting('test.link_one')::uuid,
 'must wait until irrigation finishes')$$,
 '55000','field_valve_attachments_locked_by_active_operation',
 'valve attachments cannot change while the field operation is active'
);

select throws_ok(
 $$select public.attach_junction_to_field(
 '32000000-0000-0000-0000-000000000001',
 current_setting('test.junction_two')::uuid,
 '62000000-0000-0000-0000-000000000002',
 'shared valve cannot be attached during irrigation')$$,
 '55000','field_valve_attachments_locked_by_active_operation',
 'a shared valve cannot be attached to another field while its current field is irrigating'
);

reset role;
update public.station_operations
set status = 'completed',
    ended_at = pg_catalog.clock_timestamp(),
    end_received_at = pg_catalog.clock_timestamp(),
    end_reason = 'test completed',
    remaining_duration_seconds = 0
where id = 'f3000000-0000-0000-0000-000000000001';

set local role authenticated;
select set_config('request.jwt.claim.sub','12000000-0000-0000-0000-000000000002',true);
select ok(public.detach_junction_from_field(
 '32000000-0000-0000-0000-000000000001',
 current_setting('test.link_one')::uuid,
 'removed from field one'),
 'Manager can detach a junction from a field after the operation ends');
select is((select count(*)::integer from public.junction_field_links
  where id=current_setting('test.link_one')::uuid and detached_at is not null),
  1,'detachment preserves the historical attachment record');

reset role;
select * from finish();
rollback;
