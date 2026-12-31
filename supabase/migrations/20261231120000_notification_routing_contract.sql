-- Versioned, typed destinations for in-app and push notification taps.
-- Destinations are projected from trusted alert resource identifiers, never
-- inferred from notification copy.

begin;

alter table public.notifications
  add column route_schema_version integer not null default 1,
  add column route_type text,
  add column route_resource_id uuid;

alter table public.notifications
  add constraint notifications_route_contract_valid check (
    route_schema_version = 1
    and (
      (route_type is null and route_resource_id is null)
      or (route_type in ('station', 'irrigation') and route_resource_id is not null)
    )
  );

create function public.set_notification_route_metadata()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_station_id uuid;
  v_operation_id uuid;
begin
  select a.station_id, a.operation_id
    into v_station_id, v_operation_id
  from public.alerts a
  where a.id = new.alert_id
    and a.farm_id = new.farm_id;

  if not found then
    raise exception using errcode = '23503', message = 'notification_alert_not_found';
  end if;

  new.route_schema_version := 1;
  if v_operation_id is not null then
    new.route_type := 'irrigation';
    new.route_resource_id := v_operation_id;
  elsif v_station_id is not null then
    new.route_type := 'station';
    new.route_resource_id := v_station_id;
  else
    new.route_type := null;
    new.route_resource_id := null;
  end if;

  return new;
end;
$$;

revoke all on function public.set_notification_route_metadata()
  from public, anon, authenticated, service_role;

create trigger notifications_set_route_metadata
before insert on public.notifications
for each row execute function public.set_notification_route_metadata();

-- Existing inbox items receive the same trusted route projection. Rows without
-- a concrete station/operation remain valid and safely open the inbox.
update public.notifications n
set route_type = case
      when a.operation_id is not null then 'irrigation'
      when a.station_id is not null then 'station'
      else null
    end,
    route_resource_id = coalesce(a.operation_id, a.station_id)
from public.alerts a
where a.id = n.alert_id
  and a.farm_id = n.farm_id;

commit;
