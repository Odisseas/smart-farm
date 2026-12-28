-- Prevent overlapping pending or held schedule windows on one physical pump station.
-- Station-row locking serializes schedule writes so concurrent requests cannot
-- both pass this check for overlapping intervals.
begin;

create or replace function public.guard_schedule_active_operation_conflict()
returns trigger
language plpgsql
security definer
set search_path = ''
as $schedule_guard$
declare
  v_operation public.station_operations%rowtype;
  v_conflicting_schedule public.irrigation_schedules%rowtype;
  v_schedule_end timestamptz;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if tg_op = 'UPDATE'
     and new.station_id is not distinct from old.station_id
     and new.scheduled_at is not distinct from old.scheduled_at
     and new.planned_duration_seconds is not distinct from old.planned_duration_seconds then
    return new;
  end if;

  perform 1 from public.pump_stations ps
  where ps.id = new.station_id and ps.farm_id = new.farm_id
  for update;
  if not found then
    raise exception 'schedule_station_not_found' using errcode = '23503';
  end if;

  v_schedule_end := new.scheduled_at
    + pg_catalog.make_interval(secs => new.planned_duration_seconds);

  select o.* into v_operation
  from public.station_operations o
  where o.farm_id = new.farm_id
    and o.station_id = new.station_id
    and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
    and o.schedule_id is distinct from new.id
    and o.stop_deadline_at > new.scheduled_at
    and v_schedule_end > v_now
  order by o.created_at desc
  limit 1
  for update;

  if found then
    raise exception 'schedule_conflicts_with_active_station_operation'
      using errcode = '23P01';
  end if;

  if new.status in ('pending', 'held') and v_schedule_end > v_now then
    select s.* into v_conflicting_schedule
    from public.irrigation_schedules s
    where s.farm_id = new.farm_id
      and s.station_id = new.station_id
      and s.id is distinct from new.id
      and s.status in ('pending', 'held')
      and s.scheduled_end_at > v_now
      and s.scheduled_at < v_schedule_end
      and s.scheduled_end_at > new.scheduled_at
    order by s.scheduled_at, s.id
    limit 1
    for update;

    if found then
      raise exception 'schedule_overlaps_another_station_schedule'
        using errcode = '23P01';
    end if;
  end if;

  return new;
end;
$schedule_guard$;

revoke all on function public.guard_schedule_active_operation_conflict()
  from public, anon, authenticated, service_role;

commit;
