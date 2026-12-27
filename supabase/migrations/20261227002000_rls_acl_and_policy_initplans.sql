-- Tighten the platform RLS event-trigger helper and avoid per-row auth.uid() evaluation.
begin;

set local search_path = pg_catalog, public;

-- This function is invoked by the database event trigger, not by application RPC.
-- Keep execution available to trusted database roles only.
revoke all on function public.rls_auto_enable() from public, anon, authenticated;

drop policy profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy notifications_recipient_read on public.notifications;
create policy notifications_recipient_read on public.notifications
  for select to authenticated
  using (recipient_user_id = (select auth.uid())
    and public.is_active_farm_member(farm_id));

drop policy notifications_recipient_read_state on public.notifications;
create policy notifications_recipient_read_state on public.notifications
  for update to authenticated
  using (recipient_user_id = (select auth.uid())
    and public.is_active_farm_member(farm_id))
  with check (recipient_user_id = (select auth.uid())
    and public.is_active_farm_member(farm_id));

drop policy user_notification_preferences_self on public.user_notification_preferences;
create policy user_notification_preferences_self on public.user_notification_preferences
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy user_notification_settings_self on public.user_notification_settings;
create policy user_notification_settings_self on public.user_notification_settings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

commit;
