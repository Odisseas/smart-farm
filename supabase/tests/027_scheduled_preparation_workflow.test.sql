begin;

select plan(21);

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

select ok(
  position('scheduled_preparation_acknowledgement_not_due' in
    pg_get_functiondef('public.acknowledge_scheduled_preparation(uuid,uuid,uuid[],text)'::regprocedure)) > 0,
  'operators cannot attest preparation before the scheduled occurrence is due'
);

select ok(
  position('acknowledged_at < v_now - pg_catalog.make_interval(secs => 120)' in
    pg_get_functiondef('public.claim_due_irrigation_schedules(integer,integer)'::regprocedure)) > 0,
  'the scheduler refuses an acknowledgement older than two minutes'
);

select ok(
  position('acknowledged_at < v_now - pg_catalog.make_interval(secs => 120)' in
    pg_get_functiondef('public.start_claimed_irrigation_schedule(uuid,uuid,uuid,uuid)'::regprocedure)) > 0,
  'the final start transaction rechecks acknowledgement freshness'
);

select ok(
  position('acknowledge_scheduled_preparation' in
    pg_get_functiondef('public.create_irrigation_schedule_with_preparation(uuid,uuid,uuid,timestamptz,integer,boolean,text,uuid,uuid[],text,text)'::regprocedure)) = 0,
  'creating a future schedule no longer records a physical preparation attestation'
);

select ok(
  coalesce((select indexdef like 'CREATE INDEX%' and indexdef not like 'CREATE UNIQUE INDEX%'
    from pg_indexes
    where schemaname='public' and indexname='field_preparation_ack_schedule_version_history_idx'), false),
  'the preparation acknowledgement history permits fresh repeat attestations for the same schedule version'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'private.process_due_irrigation_schedules(boolean,integer)',
    'EXECUTE'
  ),
  'farm clients cannot invoke the internal scheduler worker'
);

select ok(
  not has_function_privilege(
    'service_role',
    'private.process_due_irrigation_schedules(boolean,integer)',
    'EXECUTE'
  ),
  'the scheduler worker is not exposed as a general service-role API'
);

select is(
  private.process_due_irrigation_schedules()->>'mode',
  'dry_run',
  'the scheduler worker defaults to a read-only dry run'
);

select ok(
  position('IF p_apply IS NOT TRUE THEN' in
    pg_get_functiondef('private.process_due_irrigation_schedules(boolean,integer)'::regprocedure))
    < position('start_claimed_irrigation_schedule' in
    pg_get_functiondef('private.process_due_irrigation_schedules(boolean,integer)'::regprocedure)),
  'the worker returns from dry-run mode before reaching any pump-start function'
);

select ok(
  position('release_expired_irrigation_schedule_claims' in
    pg_get_functiondef('private.process_due_irrigation_schedules(boolean,integer)'::regprocedure)) > 0,
  'the scheduler worker releases expired claims before attempting new due work'
);

select ok(
  has_schema_privilege('postgres', 'private', 'USAGE')
  AND has_function_privilege(
    'postgres',
    'private.process_due_irrigation_schedules(boolean,integer)',
    'EXECUTE'
  ),
  'the internal postgres scheduler role can invoke the private worker'
);

select ok(
  not has_schema_privilege('service_role', 'private', 'USAGE'),
  'the service role cannot access the internal scheduler schema'
);

select * from finish();
rollback;
