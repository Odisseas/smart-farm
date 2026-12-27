begin;
select no_plan();

select ok(not has_function_privilege('anon', 'public.rls_auto_enable()', 'EXECUTE'),
  'anonymous clients cannot execute the SECURITY DEFINER RLS event-trigger helper');
select ok(not has_function_privilege('authenticated', 'public.rls_auto_enable()', 'EXECUTE'),
  'authenticated clients cannot execute the SECURITY DEFINER RLS event-trigger helper');
select ok(has_function_privilege('service_role', 'public.rls_auto_enable()', 'EXECUTE'),
  'trusted service role retains access to the RLS event-trigger helper');
select ok(exists (
  select 1 from pg_event_trigger where evtname = 'ensure_rls'
    and evtfoid = 'public.rls_auto_enable()'::regprocedure
), 'the automatic RLS event trigger remains installed');

create table public.rls_auto_enable_regression_probe (id integer primary key);
select ok((
  select relrowsecurity from pg_class where oid = 'public.rls_auto_enable_regression_probe'::regclass
), 'new public tables still receive RLS automatically after function ACL hardening');
drop table public.rls_auto_enable_regression_probe;

select ok(position('SELECT auth.uid()' in (
  select pg_get_expr(polqual, polrelid) from pg_policy
  where polrelid = 'public.profiles'::regclass and polname = 'profiles_update_self'
)) > 0, 'profile self-update policy initplans auth.uid()');

select ok(position('SELECT auth.uid()' in (
  select pg_get_expr(polqual, polrelid) from pg_policy
  where polrelid = 'public.notifications'::regclass and polname = 'notifications_recipient_read'
)) > 0, 'notification read policy initplans auth.uid()');
select ok(position('SELECT auth.uid()' in (
  select pg_get_expr(polqual, polrelid) from pg_policy
  where polrelid = 'public.notifications'::regclass and polname = 'notifications_recipient_read_state'
)) > 0, 'notification update policy initplans auth.uid()');
select ok(position('SELECT auth.uid()' in (
  select pg_get_expr(polqual, polrelid) from pg_policy
  where polrelid = 'public.user_notification_preferences'::regclass and polname = 'user_notification_preferences_self'
)) > 0, 'notification preferences policy initplans auth.uid()');
select ok(position('SELECT auth.uid()' in (
  select pg_get_expr(polqual, polrelid) from pg_policy
  where polrelid = 'public.user_notification_settings'::regclass and polname = 'user_notification_settings_self'
)) > 0, 'notification settings policy initplans auth.uid()');

select * from finish();
rollback;
