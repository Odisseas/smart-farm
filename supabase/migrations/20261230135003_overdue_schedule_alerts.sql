-- Emit an operational alert when a pending irrigation schedule passes its
-- scheduled start time. This is observation only: it never claims a schedule,
-- queues a command, or changes irrigation state.
begin;

create or replace function private.emit_overdue_irrigation_schedule_alerts(
  p_limit integer default 100
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_schedule public.irrigation_schedules%rowtype;
  v_count integer := 0;
  v_limit integer := greatest(1, least(coalesce(p_limit, 100), 500));
  v_event_key text;
  v_deduplication_key text;
begin
  if not pg_catalog.pg_try_advisory_xact_lock(
    pg_catalog.hashtextextended('smart-farm-overdue-irrigation-alerts', 0)
  ) then
    return 0;
  end if;

  for v_schedule in
    select s.*
    from public.irrigation_schedules s
    where s.status = 'pending'
      and s.scheduled_at <= pg_catalog.clock_timestamp()
    order by s.scheduled_at asc
    limit v_limit
    for update skip locked
  loop
    v_event_key := 'irrigation_schedule_overdue:' ||
      v_schedule.id::text || ':version:' || v_schedule.version::text;
    v_deduplication_key := 'schedule:' ||
      v_schedule.id::text || ':version:' || v_schedule.version::text;

    if exists (
      select 1
      from public.alert_events ae
      where ae.farm_id = v_schedule.farm_id
        and ae.source_event_key = v_event_key
    ) then
      continue;
    end if;

    perform public.emit_operational_alert_event(
      v_schedule.farm_id,
      v_schedule.station_id,
      v_schedule.id,
      null,
      'schedule',
      'irrigation',
      'warning',
      v_deduplication_key,
      v_event_key,
      v_schedule.id,
      'schedule_overdue',
      'Overdue irrigation schedule',
      'The scheduled start time has passed, but the schedule is still pending. Review, reschedule, or cancel it. No pump start is implied.',
      v_schedule.scheduled_at,
      pg_catalog.jsonb_build_object(
        'alert_kind', 'overdue_schedule',
        'schedule_version', v_schedule.version,
        'scheduled_at', v_schedule.scheduled_at,
        'scheduled_end_at', v_schedule.scheduled_end_at
      ),
      false
    );

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function private.emit_overdue_irrigation_schedule_alerts(integer)
  from public, anon, authenticated, service_role;

create or replace function private.resolve_overdue_schedule_alert_when_updated()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_schedule public.irrigation_schedules%rowtype;
  v_alert record;
  v_summary text;
begin
  select s.* into v_schedule
  from public.irrigation_schedules s
  where s.id = new.schedule_id
    and s.farm_id = new.farm_id;

  if not found then
    return new;
  end if;

  -- A schedule is no longer overdue when it is no longer pending, or when
  -- its pending start time has been moved into the future.
  if v_schedule.status = 'pending'
     and v_schedule.scheduled_at <= pg_catalog.clock_timestamp() then
    return new;
  end if;

  for v_alert in
    select a.id, a.deduplication_key, a.station_id, a.schedule_id
    from public.alerts a
    where a.farm_id = new.farm_id
      and a.schedule_id = new.schedule_id
      and a.source_type = 'schedule'
      and a.status = 'open'
      and a.context->>'alert_kind' = 'overdue_schedule'
    for update
  loop
    v_summary := case
      when v_schedule.status = 'cancelled'
        then 'The overdue irrigation schedule was cancelled.'
      when v_schedule.status = 'pending'
        then 'The overdue irrigation schedule was rescheduled.'
      when v_schedule.status in ('starting', 'running', 'completed')
        then 'The schedule moved out of pending status.'
      else 'The schedule status changed to ' || v_schedule.status || '.'
    end;

    perform public.emit_operational_alert_event(
      new.farm_id,
      v_alert.station_id,
      v_alert.schedule_id,
      null,
      'schedule',
      'irrigation',
      'info',
      v_alert.deduplication_key,
      'irrigation_schedule_overdue_resolution:' || new.id::text,
      new.id,
      'overdue_schedule_resolved',
      'Overdue irrigation schedule resolved',
      v_summary,
      new.occurred_at,
      pg_catalog.jsonb_build_object(
        'alert_kind', 'overdue_schedule',
        'schedule_status', v_schedule.status,
        'schedule_history_id', new.id
      ) || coalesce(new.metadata, '{}'::jsonb),
      true
    );
  end loop;

  return new;
end;
$$;

revoke all on function private.resolve_overdue_schedule_alert_when_updated()
  from public, anon, authenticated, service_role;

drop trigger if exists irrigation_schedule_overdue_alert_resolution
  on public.irrigation_schedule_history;

create trigger irrigation_schedule_overdue_alert_resolution
after insert on public.irrigation_schedule_history
for each row
execute function private.resolve_overdue_schedule_alert_when_updated();

select cron.unschedule(jobid)
from cron.job
where jobname = 'smart-farm-overdue-irrigation-alerts';

select cron.schedule(
  'smart-farm-overdue-irrigation-alerts',
  '* * * * *',
  'select private.emit_overdue_irrigation_schedule_alerts(100);'
);

commit;
