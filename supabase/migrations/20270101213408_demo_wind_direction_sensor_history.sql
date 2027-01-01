-- Give demo wind-direction telemetry a first-class sensor identity so the
-- sensor detail screen and irrigation detail screen use the same readings.
-- Only demo farms are touched; live sensor inventory and readings are unchanged.

insert into public.sensors (
  farm_id, device_id, field_id, code, measurement_type, unit, placement, enabled
)
select distinct on (ws.farm_id, ws.field_id, d.station_id)
  ws.farm_id,
  ws.device_id,
  ws.field_id,
  'wind-direction',
  'wind_direction',
  '°',
  'Κατεύθυνση ανέμου',
  true
from public.sensors ws
join public.farms f on f.id = ws.farm_id and f.is_demo = true
join public.devices d on d.id = ws.device_id and d.station_id is not null
where ws.measurement_type = 'wind_speed_kmh'
  and ws.enabled = true
  and ws.retired_at is null
  and not exists (
    select 1
    from public.sensors existing
    where existing.farm_id = ws.farm_id
      and existing.device_id = ws.device_id
      and existing.code = 'wind-direction'
      and existing.retired_at is null
  )
order by ws.farm_id, ws.field_id, d.station_id, ws.created_at, ws.id;

create or replace function public.mirror_demo_wind_direction_reading()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_sensor_id uuid;
  target_simulation public.demo_irrigation_simulations%rowtype;
begin
  if new.measurement_type <> 'wind_direction' then
    return new;
  end if;

  select *
    into target_simulation
  from public.demo_irrigation_simulations sim
  where sim.id = new.simulation_id
    and sim.farm_id = new.farm_id;

  if not found then
    return new;
  end if;

  select sensor.id
    into target_sensor_id
  from public.sensors sensor
  join public.devices device on device.id = sensor.device_id
  where sensor.farm_id = new.farm_id
    and sensor.field_id = target_simulation.field_id
    and device.station_id = target_simulation.station_id
    and sensor.measurement_type = 'wind_direction'
    and sensor.enabled = true
    and sensor.retired_at is null
  order by sensor.created_at, sensor.id
  limit 1;

  if target_sensor_id is null then
    return new;
  end if;

  insert into public.sensor_readings (
    farm_id, sensor_id, source_reading_id, recorded_at, received_at,
    value, quality, metadata
  )
  values (
    new.farm_id,
    target_sensor_id,
    new.id,
    new.recorded_at,
    new.created_at,
    new.value,
    case when new.quality in ('valid', 'suspect') then new.quality else 'valid' end,
    jsonb_build_object(
      'source', 'demo_irrigation_readings',
      'is_synthetic', new.is_synthetic,
      'simulation_id', new.simulation_id
    )
  )
  on conflict (sensor_id, source_reading_id) do nothing;

  return new;
end;
$$;

revoke all on function public.mirror_demo_wind_direction_reading() from public;

drop trigger if exists demo_wind_direction_sensor_reading on public.demo_irrigation_readings;
create trigger demo_wind_direction_sensor_reading
after insert on public.demo_irrigation_readings
for each row
when (new.measurement_type = 'wind_direction')
execute function public.mirror_demo_wind_direction_reading();

-- Backfill existing demo wind-direction observations into the normal sensor
-- history table. source_reading_id makes this idempotent and traceable.
insert into public.sensor_readings (
  farm_id, sensor_id, source_reading_id, recorded_at, received_at,
  value, quality, metadata
)
select
  reading.farm_id,
  direction_sensor.id,
  reading.id,
  reading.recorded_at,
  reading.created_at,
  reading.value,
  case when reading.quality in ('valid', 'suspect') then reading.quality else 'valid' end,
  jsonb_build_object(
    'source', 'demo_irrigation_readings',
    'is_synthetic', reading.is_synthetic,
    'simulation_id', reading.simulation_id
  )
from public.demo_irrigation_readings reading
join public.demo_irrigation_simulations simulation
  on simulation.id = reading.simulation_id
 and simulation.farm_id = reading.farm_id
join public.sensors direction_sensor
  on direction_sensor.farm_id = reading.farm_id
 and direction_sensor.field_id = simulation.field_id
 and direction_sensor.measurement_type = 'wind_direction'
 and direction_sensor.enabled = true
 and direction_sensor.retired_at is null
join public.devices direction_device
  on direction_device.id = direction_sensor.device_id
 and direction_device.station_id = simulation.station_id
where reading.measurement_type = 'wind_direction'
on conflict (sensor_id, source_reading_id) do nothing;
