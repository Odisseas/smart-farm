-- Per-user Expo push devices and server-side push delivery queue.
-- Push delivery is opt-in per notification category and never controls irrigation.

begin;

create schema if not exists extensions;
create extension if not exists pg_net with schema extensions;

create table public.user_push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  expo_push_token text not null,
  platform text not null,
  device_name text,
  enabled boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_push_devices_token_nonempty check (length(btrim(expo_push_token)) between 10 and 512),
  constraint user_push_devices_platform_valid check (platform in ('ios', 'android')),
  constraint user_push_devices_device_name_length check (device_name is null or length(device_name) <= 120),
  constraint user_push_devices_token_unique unique (expo_push_token)
);

create or replace function private.register_user_push_device(
  p_expo_push_token text,
  p_platform text,
  p_device_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_device_id uuid;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_expo_push_token is null or length(btrim(p_expo_push_token)) not between 10 and 512
     or p_platform not in ('ios', 'android')
     or (p_device_name is not null and length(p_device_name) > 120) then
    raise exception 'invalid_push_device' using errcode = '22023';
  end if;

  insert into public.user_push_devices (
    user_id, expo_push_token, platform, device_name, enabled, last_seen_at
  ) values (
    v_user_id, p_expo_push_token, p_platform, p_device_name, true, pg_catalog.clock_timestamp()
  )
  on conflict (expo_push_token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        device_name = excluded.device_name,
        enabled = true,
        last_seen_at = pg_catalog.clock_timestamp()
  returning id into v_device_id;

  return v_device_id;
end;
$function$;

revoke all on function private.register_user_push_device(text, text, text)
  from public, anon, authenticated, service_role;
grant usage on schema private to authenticated;
grant execute on function private.register_user_push_device(text, text, text) to authenticated;

create or replace function public.register_user_push_device(
  p_expo_push_token text,
  p_platform text,
  p_device_name text default null
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select private.register_user_push_device(p_expo_push_token, p_platform, p_device_name);
$function$;

revoke all on function public.register_user_push_device(text, text, text)
  from public, anon, service_role;
grant execute on function public.register_user_push_device(text, text, text) to authenticated;

create index user_push_devices_user_enabled_idx
  on public.user_push_devices (user_id, enabled, last_seen_at desc);

alter table public.user_push_devices enable row level security;

create policy user_push_devices_read_own
  on public.user_push_devices for select to authenticated
  using (user_id = (select auth.uid()));

create policy user_push_devices_insert_own
  on public.user_push_devices for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy user_push_devices_update_own
  on public.user_push_devices for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy user_push_devices_delete_own
  on public.user_push_devices for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.user_push_devices to authenticated;

create or replace function public.set_user_push_device_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.clock_timestamp();
  new.last_seen_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

revoke all on function public.set_user_push_device_updated_at()
  from public, anon, authenticated, service_role;

create trigger user_push_devices_updated_at
before update on public.user_push_devices
for each row execute function public.set_user_push_device_updated_at();

-- Create one push delivery row for every inbox notification. Missing preference
-- means push is disabled; the in-app inbox remains unaffected.
create or replace function private.queue_notification_push_delivery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean := false;
begin
  select coalesce(pref.enabled, false)
    into v_enabled
  from public.user_notification_preferences pref
  where pref.user_id = new.recipient_user_id
    and pref.category = new.category
    and pref.channel = 'push';

  insert into public.notification_deliveries (
    farm_id, notification_id, recipient_user_id, channel, status
  ) values (
    new.farm_id, new.id, new.recipient_user_id, 'push',
    case when v_enabled then 'pending' else 'suppressed' end
  )
  on conflict (notification_id, channel) do nothing;

  return new;
end;
$$;

revoke all on function private.queue_notification_push_delivery()
  from public, anon, authenticated, service_role;

create trigger notifications_queue_push_delivery
after insert on public.notifications
for each row execute function private.queue_notification_push_delivery();

-- The cron worker calls the Edge Function with a shared secret held in Vault.
-- Configure secrets named 'project_url' and 'push_worker_secret' in Vault,
-- and PUSH_WORKER_SECRET in the Edge Function environment.
create or replace function private.invoke_push_dispatch()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project_url text;
  v_worker_secret text;
begin
  select decrypted_secret into v_project_url
  from vault.decrypted_secrets
  where name = 'project_url';

  select decrypted_secret into v_worker_secret
  from vault.decrypted_secrets
  where name = 'push_worker_secret';

  if v_project_url is null or v_worker_secret is null then
    raise warning 'Push dispatch is not configured: Vault secrets project_url and push_worker_secret are required.';
    return;
  end if;

  perform net.http_post(
    url := pg_catalog.rtrim(v_project_url, '/') || '/functions/v1/push-dispatch',
    headers := pg_catalog.jsonb_build_object(
      'Content-Type', 'application/json',
      'x-worker-secret', v_worker_secret
    ),
    body := '{"limit":50}'::jsonb,
    timeout_milliseconds := 10000
  );
end;
$$;

revoke all on function private.invoke_push_dispatch()
  from public, anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'smart-farm-push-notification-dispatch') then
    perform cron.unschedule('smart-farm-push-notification-dispatch');
  end if;
  perform cron.schedule(
    'smart-farm-push-notification-dispatch',
    '* * * * *',
    'select private.invoke_push_dispatch();'
  );
end;
$$;

commit;
