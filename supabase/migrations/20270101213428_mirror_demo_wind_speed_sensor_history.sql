-- Mirror demo wind-speed readings as well as direction readings into the
-- sensor history table. This keeps both sides of the wind chart on the same
-- demo-irrigation timeline and allows the sensor screen to pair them.

create or replace function public.mirror_demo_wind_direction_reading()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_sensor_id uuid;
  target_simulation public.demo_irrigation_simulations%rowtype;
  target_measurement_type text;
begin
  if new.measurement_type = 'wind_direction' then
    target_measurement_type := 'wind_direction';
  elsif new.measurement_type = 'wind_speed' then
    target_measurement_type := 'wind_speed_kmh';
  else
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
    and sensor.measurement_type = target_measurement_type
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

drop trigger if exists demo_wind_direction_sensor_reading on public.demo_irrigation_readings;
create trigger demo_wind_direction_sensor_reading
after insert on public.demo_irrigation_readings
for each row
when (new.measurement_type in ('wind_direction', 'wind_speed'))
execute function public.mirror_demo_wind_direction_reading();

insert into public.sensor_readings (
  farm_id, sensor_id, source_reading_id, recorded_at, received_at,
  value, quality, metadata
)
select
  reading.farm_id,
  sensor.id,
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
join public.sensors sensor
  on sensor.farm_id = reading.farm_id
 and sensor.field_id = simulation.field_id
 and sensor.measurement_type = case
   when reading.measurement_type = 'wind_direction' then 'wind_direction'
   when reading.measurement_type = 'wind_speed' then 'wind_speed_kmh'
 end
 and sensor.enabled = true
 and sensor.retired_at is null
join public.devices device
  on device.id = sensor.device_id
 and device.station_id = simulation.station_id
where reading.measurement_type in ('wind_direction', 'wind_speed')
on conflict (sensor_id, source_reading_id) do nothing;
