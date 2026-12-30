begin;

-- Give the development demo farm a realistic, registered sensor inventory.
-- These are simulator-only sensor nodes; the simulator will populate readings
-- through ingest_sensor_reading and tag them with metadata.simulator = true.
do $$
begin
  if not exists (
    select 1
    from public.farms f
    where f.is_demo = true
      and f.name = 'DEMO · Smart Farm Playground'
      and f.archived_at is null
  ) then
    raise exception 'The active Smart Farm demo farm was not found.';
  end if;
end;
$$;

with demo_fields as (
  select f.id as field_id, f.farm_id, f.station_id, f.name
  from public.fields f
  join public.farms farm on farm.id = f.farm_id
  where farm.is_demo = true
    and farm.name = 'DEMO · Smart Farm Playground'
    and farm.archived_at is null
    and f.archived_at is null
    and f.station_id is not null
)
insert into public.devices (
  farm_id, station_id, device_role, device_type, name, serial_number, firmware_version, enabled
)
select
  f.farm_id,
  f.station_id,
  'sensor_node',
  'simulated_sensor_node',
  'Αισθητήρες χωραφιού · ' || f.name,
  'SIM-FIELD-' || f.field_id::text,
  'simulator-1.0',
  true
from demo_fields f
where not exists (
  select 1
  from public.devices d
  where d.farm_id = f.farm_id
    and d.serial_number = 'SIM-FIELD-' || f.field_id::text
    and d.retired_at is null
);

with demo_fields as (
  select f.id as field_id, f.farm_id, f.station_id, f.name
  from public.fields f
  join public.farms farm on farm.id = f.farm_id
  where farm.is_demo = true
    and farm.name = 'DEMO · Smart Farm Playground'
    and farm.archived_at is null
    and f.archived_at is null
    and f.station_id is not null
),
sensor_definitions(code, measurement_type, unit, placement) as (
  values
    ('soil', 'soil_moisture_pct', '%', 'Έδαφος · βάθος 20 cm'),
    ('temperature', 'air_temperature_c', '°C', 'Αέρας · ύψος καλλιέργειας'),
    ('humidity', 'relative_humidity_pct', '%', 'Αέρας · ύψος καλλιέργειας'),
    ('wind', 'wind_speed_kmh', 'km/h', 'Αέρας · ύψος καλλιέργειας'),
    ('pressure', 'pressure_hpa', 'hPa', 'Ατμοσφαιρική πίεση'),
    ('water-pressure', 'water_pressure_bar', 'bar', 'Γραμμή άρδευσης'),
    ('rain', 'rain_mm', 'mm', 'Βροχόμετρο')
)
insert into public.sensors (
  farm_id, device_id, field_id, code, measurement_type, unit, placement, enabled
)
select
  f.farm_id,
  d.id,
  f.field_id,
  definition.code,
  definition.measurement_type,
  definition.unit,
  definition.placement,
  true
from demo_fields f
join public.devices d
  on d.farm_id = f.farm_id
 and d.station_id = f.station_id
 and d.serial_number = 'SIM-FIELD-' || f.field_id::text
 and d.device_type = 'simulated_sensor_node'
 and d.enabled
 and d.retired_at is null
cross join sensor_definitions definition
where not exists (
  select 1
  from public.sensors s
  where s.farm_id = f.farm_id
    and s.device_id = d.id
    and lower(btrim(s.code)) = lower(btrim(definition.code))
    and s.retired_at is null
);

commit;
