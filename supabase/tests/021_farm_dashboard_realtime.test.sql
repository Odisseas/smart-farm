begin;
select no_plan();

select ok(
  not exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime')
  or (
    select count(*) = 14
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = any(array[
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
      ])
  ),
  'farm dashboard and inbox state tables are published for realtime when the publication exists'
);

select * from finish();
rollback;
