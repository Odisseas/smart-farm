begin;

select plan(6);

select has_column(
  'public', 'field_irrigation_segments', 'preparation_acknowledgement_id',
  'field segments can reference an immutable preparation acknowledgement'
);

select col_is_null(
  'public', 'field_irrigation_segments', 'routing_acknowledgement_id',
  'legacy routing references remain nullable for preparation-backed segments'
);

select col_is_null(
  'public', 'field_irrigation_segments', 'preparation_acknowledgement_id',
  'preparation references remain nullable for legacy historical segments'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.start_manual_irrigation(uuid,uuid,uuid,integer,boolean,uuid,text,uuid)',
    'EXECUTE'
  ),
  'authenticated clients cannot call the legacy single-valve manual start RPC'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.start_manual_irrigation(uuid,uuid,uuid,integer,boolean,uuid[],text,uuid)',
    'EXECUTE'
  ),
  'authenticated clients can call the full-valve-set manual start RPC'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.attempt_automatic_operation_recovery(uuid,uuid,uuid,uuid)',
    'EXECUTE'
  ),
  'automatic recovery remains unavailable to authenticated clients'
);

select * from finish();
rollback;
