-- Notify farm operators about controller health transitions and include
-- operations awaiting start confirmation in confirmed mains-power loss alerts.

begin;

create or replace function public.handle_station_power_alert_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_open_key text;
  v_active_operation boolean;
begin
  if new.mains_status is not distinct from old.mains_status then
    return new;
  end if;

  if new.mains_status = 'unavailable' then
    select exists (
      select 1
      from public.station_operations o
      where o.farm_id = new.farm_id
        and o.station_id = new.station_id
        and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
    )
    into v_active_operation;

    perform public.emit_operational_alert_event(
      new.farm_id, new.station_id, null, null,
      'station', 'power',
      case when v_active_operation then 'critical' else 'warning' end,
      'power:' || new.station_id::text || ':' || new.received_at::text,
      'station_power_state:' || new.station_id::text || ':' || new.received_at::text,
      null, 'mains_power_lost', 'Mains power lost',
      case when v_active_operation
        then 'Mains power was lost while irrigation was starting or active.'
        else 'Mains power is unavailable at this station.'
      end,
      new.received_at, '{}'::jsonb, false
    );
  elsif new.mains_status = 'available' and old.mains_status = 'unavailable' then
    select a.deduplication_key
      into v_open_key
    from public.alerts a
    where a.farm_id = new.farm_id
      and a.station_id = new.station_id
      and a.source_type = 'station'
      and a.category = 'power'
      and a.status = 'open'
    order by a.last_occurred_at desc
    limit 1
    for update;

    if v_open_key is not null then
      perform public.emit_operational_alert_event(
        new.farm_id, new.station_id, null, null,
        'station', 'power', 'info', v_open_key,
        'station_power_state:' || new.station_id::text || ':' || new.received_at::text,
        null, 'mains_power_restored', 'Mains power restored',
        'Trusted mains-power telemetry confirms power has returned.',
        new.received_at, '{}'::jsonb, true
      );
    end if;
  end if;

  return new;
end;
$function$;

create or replace function public.handle_controller_health_alert_transition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_previous_health text;
  v_active_operation_id uuid;
  v_open_key text;
  v_event_type text;
  v_title text;
  v_summary text;
  v_severity text;
begin
  v_previous_health := case when tg_op = 'INSERT' then null else old.reported_health end;

  if new.reported_health is not distinct from v_previous_health then
    return new;
  end if;

  if new.reported_health in ('degraded', 'fault') then
    select o.id
      into v_active_operation_id
    from public.station_operations o
    where o.farm_id = new.farm_id
      and o.station_id = (
        select d.station_id
        from public.devices d
        where d.id = new.device_id
          and d.farm_id = new.farm_id
      )
      and o.status in ('starting', 'running', 'stop_pending', 'state_uncertain')
    order by o.created_at desc
    limit 1;

    v_severity := case when v_active_operation_id is not null then 'critical' else 'warning' end;
    v_event_type := case
      when new.reported_health = 'fault' then 'controller_fault'
      else 'controller_degraded'
    end;
    v_title := case
      when new.reported_health = 'fault' then 'Station controller fault'
      else 'Station controller degraded'
    end;
    v_summary := case
      when new.reported_health = 'fault'
        then 'The station controller reported a fault. Check the controller before relying on this station.'
      else 'The station controller reported degraded health. Check the controller status.'
    end;

    perform public.emit_operational_alert_event(
      new.farm_id,
      (select d.station_id from public.devices d where d.id = new.device_id and d.farm_id = new.farm_id),
      null,
      v_active_operation_id,
      'station',
      'device_health',
      v_severity,
      'controller-health:' || new.device_id::text,
      'device_state:' || new.device_id::text || ':' || new.last_received_at::text || ':' || new.reported_health,
      new.device_id,
      v_event_type,
      v_title,
      v_summary,
      coalesce(new.last_received_at, new.reported_at, pg_catalog.clock_timestamp()),
      pg_catalog.jsonb_build_object(
        'controller_device_id', new.device_id,
        'reported_health', new.reported_health,
        'previous_health', v_previous_health
      ),
      false
    );

  elsif new.reported_health = 'healthy' and v_previous_health in ('degraded', 'fault') then
    select a.deduplication_key
      into v_open_key
    from public.alerts a
    where a.farm_id = new.farm_id
      and a.station_id = (
        select d.station_id
        from public.devices d
        where d.id = new.device_id
          and d.farm_id = new.farm_id
      )
      and a.source_type = 'station'
      and a.category = 'device_health'
      and a.status = 'open'
      and a.deduplication_key = 'controller-health:' || new.device_id::text
    limit 1
    for update;

    if v_open_key is not null then
      perform public.emit_operational_alert_event(
        new.farm_id,
        (select d.station_id from public.devices d where d.id = new.device_id and d.farm_id = new.farm_id),
        null, null,
        'station', 'device_health', 'info',
        v_open_key,
        'device_state:' || new.device_id::text || ':' || new.last_received_at::text || ':healthy',
        new.device_id,
        'controller_recovered',
        'Station controller recovered',
        'The station controller has reported healthy status again.',
        coalesce(new.last_received_at, new.reported_at, pg_catalog.clock_timestamp()),
        pg_catalog.jsonb_build_object(
          'controller_device_id', new.device_id,
          'reported_health', 'healthy',
          'previous_health', v_previous_health
        ),
        true
      );
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function public.handle_controller_health_alert_transition()
  from public, anon, authenticated, service_role;

drop trigger if exists device_state_controller_health_alerts on public.device_state;
create trigger device_state_controller_health_alerts
after insert or update of reported_health on public.device_state
for each row
execute function public.handle_controller_health_alert_transition();

commit;
