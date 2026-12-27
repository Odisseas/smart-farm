begin;
select no_plan();

select ok(
  case
    when to_regprocedure('public.rls_auto_enable()') is null then true
    else
      not has_function_privilege('anon', 'public.rls_auto_enable()', 'EXECUTE')
      and not has_function_privilege('authenticated', 'public.rls_auto_enable()', 'EXECUTE')
      and has_function_privilege('service_role', 'public.rls_auto_enable()', 'EXECUTE')
  end,
  'if the platform RLS helper exists, only trusted roles retain execution'
);
select ok(
  case
    when to_regprocedure('public.rls_auto_enable()') is null then true
    else exists (
      select 1 from pg_event_trigger
      where evtname = 'ensure_rls'
        and evtfoid = to_regprocedure('public.rls_auto_enable()')
    )
  end,
  'the platform RLS event trigger remains installed when the helper exists'
);

create table public.rls_auto_enable_regression_probe (id integer primary key);
select ok(
  case
    when to_regprocedure('public.rls_auto_enable()') is null then true
    else (
      select relrowsecurity from pg_class
      where oid = 'public.rls_auto_enable_regression_probe'::regclass
    )
  end,
  'new public tables retain automatic RLS where the platform event trigger is installed'
);
drop table public.rls_auto_enable_regression_probe;

select polname, pg_get_expr(polqual, polrelid) as using_expression
from pg_policy
where (polrelid, polname) in (
  ('public.profiles'::regclass, 'profiles_update_self'),
  ('public.notifications'::regclass, 'notifications_recipient_read'),
  ('public.notifications'::regclass, 'notifications_recipient_read_state'),
  ('public.user_notification_preferences'::regclass, 'user_notification_preferences_self'),
  ('public.user_notification_settings'::regclass, 'user_notification_settings_self')
)
order by polname;

select ok(position('select auth.uid()' in lower((
  select pg_get_expr(polqual, polrelid) from pg_policy
  where polrelid = 'public.profiles'::regclass and polname = 'profiles_update_self'
))) > 0, 'profile self-update policy initplans auth.uid()');
select ok(position('select auth.uid()' in lower((
  select pg_get_expr(polqual, polrelid) from pg_policy
  where polrelid = 'public.notifications'::regclass and polname = 'notifications_recipient_read'
))) > 0, 'notification read policy initplans auth.uid()');
select ok(position('select auth.uid()' in lower((
  select pg_get_expr(polqual, polrelid) from pg_policy
  where polrelid = 'public.notifications'::regclass and polname = 'notifications_recipient_read_state'
))) > 0, 'notification update policy initplans auth.uid()');
select ok(position('select auth.uid()' in lower((
  select pg_get_expr(polqual, polrelid) from pg_policy
  where polrelid = 'public.user_notification_preferences'::regclass and polname = 'user_notification_preferences_self'
))) > 0, 'notification preferences policy initplans auth.uid()');
select ok(position('select auth.uid()' in lower((
  select pg_get_expr(polqual, polrelid) from pg_policy
  where polrelid = 'public.user_notification_settings'::regclass and polname = 'user_notification_settings_self'
))) > 0, 'notification settings policy initplans auth.uid()');

select * from finish();
rollback;
