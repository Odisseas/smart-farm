begin;
select no_plan();

select has_table('public', 'station_field_junctions',
  'legacy field-scoped valve status records remain available for historical reads');
select has_table('public', 'junctions',
  'station-owned physical valve inventory exists');
select has_table('public', 'junction_field_links',
  'many-to-many field valve attachments exist');
select has_index('public', 'junctions', 'junctions_active_station_name_uidx',
  'active physical valve names are unique within a station');
select has_index('public', 'junction_field_links', 'junction_field_links_one_active_pair_uidx',
  'one active link exists per valve and field pair');

select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.station_field_junctions'::pg_catalog.regclass),
  'legacy junction history remains protected by RLS');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.junctions'::pg_catalog.regclass),
  'physical valve inventory is protected by RLS');
select ok((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.junction_field_links'::pg_catalog.regclass),
  'valve attachment history is protected by RLS');

select ok(not has_table_privilege('authenticated',
  'public.station_field_junctions', 'INSERT'),
  'clients cannot create legacy field-scoped valve status records');
select ok(not has_table_privilege('authenticated',
  'public.station_field_junctions', 'UPDATE'),
  'clients cannot update legacy valve ON/OFF status');
select ok(not has_table_privilege('authenticated',
  'public.junctions', 'INSERT'),
  'clients cannot directly write station-owned valve inventory');
select ok(not has_table_privilege('authenticated',
  'public.junction_field_links', 'INSERT'),
  'clients cannot directly write valve attachment history');

select ok(not has_function_privilege('authenticated',
  'public.create_station_field_junction(uuid,uuid,uuid,text)', 'EXECUTE'),
  'legacy field-scoped junction creation is disabled');
select ok(not has_function_privilege('authenticated',
  'public.set_station_field_junction_status(uuid,text,boolean,text)', 'EXECUTE'),
  'legacy electronic valve status updates are disabled');
select ok(not has_function_privilege('authenticated',
  'public.retire_station_field_junction(uuid,text)', 'EXECUTE'),
  'legacy field-scoped junction retirement is disabled');

select ok(has_function_privilege('authenticated',
  'public.create_farm_junction(uuid,uuid,text,text)', 'EXECUTE'),
  'Managers can create station-owned physical valves through the guarded RPC');
select ok(has_function_privilege('authenticated',
  'public.attach_junction_to_field(uuid,uuid,uuid,text)', 'EXECUTE'),
  'Managers can attach a physical valve to a field through the guarded RPC');
select ok(has_function_privilege('authenticated',
  'public.detach_junction_from_field(uuid,uuid,text)', 'EXECUTE'),
  'Managers can detach a physical valve while retaining attachment history');

select * from finish();
rollback;
