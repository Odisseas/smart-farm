-- Publish only the farm-scoped state tables needed by authenticated app realtime views.
do $migration$
declare
  v_table text;
  v_tables text[] := array[
    'station_operations',
    'field_irrigation_segments',
    'irrigation_schedules',
    'alerts',
    'station_power_state',
    'device_state',
    'actuator_state',
    'notifications',
    'station_safety_settings',
    'devices',
    'actuators',
    'pump_stations',
    'fields',
    'station_field_junctions'
  ];
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array v_tables loop
      if not exists (
        select 1
        from pg_catalog.pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      ) then
        execute pg_catalog.format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end
$migration$;
