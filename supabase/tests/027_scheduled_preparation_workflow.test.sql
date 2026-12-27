begin;

select plan(9);

select ok(
  has_function_privilege(
    'authenticated',
    'public.acknowledge_scheduled_preparation(uuid,uuid,uuid[],text)',
    'EXECUTE'
  ),
  'authenticated operators can acknowledge the complete valve set for a schedule version'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.acknowledge_scheduled_routing(uuid,uuid,uuid,text)',
    'EXECUTE'
  ),
  'the legacy single-valve scheduled acknowledgement is disabled'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.create_irrigation_schedule_with_preparation(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)',
    'EXECUTE'
  ),
  'schedule creation is available only through the preparation-aware wrapper'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.create_irrigation_schedule_with_routing(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid,text,text)',
    'EXECUTE'
  ),
  'the legacy single-valve schedule creation wrapper is disabled'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.edit_irrigation_schedule_with_preparation(uuid,uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)',
    'EXECUTE'
  ),
  'schedule editing creates a new preparation snapshot for the new version'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.resolve_held_irrigation_schedule(uuid,uuid,text,timestamptz,integer,boolean,uuid,text,uuid)',
    'EXECUTE'
  ),
  'the legacy held-schedule resolver cannot bypass preparation'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.resolve_held_irrigation_schedule_with_preparation(uuid,uuid,text,timestamptz,integer,boolean,uuid[],text,uuid)',
    'EXECUTE'
  ),
  'held schedules can be resolved with a full valve preparation set'
);

select ok(
  position('assert_field_preparation_snapshot' in
    pg_get_functiondef('public.claim_due_irrigation_schedules(integer,integer)'::regprocedure)) > 0,
  'the scheduler claim step revalidates the full preparation snapshot'
);

select ok(
  position('assert_field_preparation_snapshot' in
    pg_get_functiondef('public.start_claimed_irrigation_schedule(uuid,uuid,uuid,uuid)'::regprocedure)) > 0,
  'the final schedule start step revalidates the full preparation snapshot'
);

select * from finish();
rollback;
