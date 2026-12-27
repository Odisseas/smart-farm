begin;
select no_plan();

select has_index('public', 'junction_field_links',
  'junction_field_links_one_active_pair_uidx',
  'concurrent duplicate attachments are constrained at the database layer');
select has_index('public', 'junction_field_links',
  'junction_field_links_field_active_idx',
  'active field attachments can be locked and enumerated');
select has_index('public', 'junction_field_links',
  'junction_field_links_junction_active_idx',
  'active valve attachments can be locked and enumerated');

select ok(
  position('for update' in lower(
    pg_get_functiondef('public.attach_junction_to_field(uuid,uuid,uuid,text)'::regprocedure)
  )) > 0,
  'attachment mutation locks the field row before establishing or changing its station connection'
);

select ok(
  position('for update' in lower(
    pg_get_functiondef('public.assert_field_preparation_snapshot(uuid,uuid,uuid,uuid[])'::regprocedure)
  )) > 0,
  'preparation snapshot validation locks the same field row as attachment mutation'
);

select ok(
  position('field_has_active_irrigation_operation' in
    pg_get_functiondef('public.attach_junction_to_field(uuid,uuid,uuid,text)'::regprocedure)) > 0,
  'attaching valves is blocked while the field has an active irrigation operation'
);

select ok(
  position('field_has_active_irrigation_operation' in
    pg_get_functiondef('public.detach_junction_from_field(uuid,uuid,text)'::regprocedure)) > 0,
  'detaching valves is blocked while the field has an active irrigation operation'
);

select ok(
  position('unique index' in lower(pg_get_indexdef(
    'public.junction_field_links_one_active_pair_uidx'::regclass
  ))) > 0,
  'uniqueness is scoped to an active valve/field pair, not one valve per field or one field per valve'
);

select ok(not has_function_privilege('authenticated',
  'public.set_station_field_junction_status(uuid,text,boolean,text)', 'EXECUTE'),
  'legacy concurrent ON/OFF status changes are disabled');

select ok(not has_function_privilege('authenticated',
  'public.switch_operation_field(uuid,uuid,uuid,uuid,uuid,uuid,text,uuid)', 'EXECUTE'),
  'exclusive single-destination field switching is disabled under the many-to-many valve model');

select * from finish();
rollback;
