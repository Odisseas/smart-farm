begin;

-- Wind direction is synthetic demo telemetry only. Real readings continue to
-- come exclusively from sensor_readings and are shown only when measured.
alter table public.demo_irrigation_readings
  drop constraint if exists demo_irrigation_readings_measurement_type_check;

alter table public.demo_irrigation_readings
  add constraint demo_irrigation_readings_measurement_type_check
  check (measurement_type in ('temperature', 'wind_speed', 'wind_direction'));

-- Add a deeper, varied history across the five demo fields. These rows remain
-- isolated in demo_* tables and do not create schedules, operations or commands.
with seed_user as (
  select started_by_user_id as user_id
  from public.demo_irrigation_simulations
  where farm_id = '3f6ee8a0-7b6e-4871-aba0-393dbe7314fc'
  order by created_at desc
  limit 1
),
field_slots as (
  select f.id as field_id, f.farm_id, f.station_id,
         row_number() over (order by f.name, f.id) as field_no,
         run_no
  from public.fields f
  cross join generate_series(1, 12) as run_no
  where f.farm_id = '3f6ee8a0-7b6e-4871-aba0-393dbe7314fc'
    and f.archived_at is null
    and f.station_id is not null
),
candidates as (
  select fs.*,
         3600 + ((fs.field_no + fs.run_no) % 5) * 900 as duration_seconds,
         date_trunc('day', now()) - (fs.run_no * interval '5 days')
           + interval '06 hours 20 minutes'
           + ((fs.field_no - 1) * interval '13 minutes')
           + case when fs.run_no % 3 = 0 then interval '12 hours' else interval '0 hours' end
           as started_at
  from field_slots fs
),
inserted as (
  insert into public.demo_irrigation_simulations (
    farm_id, station_id, field_id, duration_seconds, status,
    started_at, planned_end_at, ended_at, end_reason,
    junction_ids, junction_snapshot, started_by_user_id, ended_by_user_id,
    created_at, updated_at
  )
  select c.farm_id, c.station_id, c.field_id, c.duration_seconds, 'completed',
         c.started_at,
         c.started_at + make_interval(secs => c.duration_seconds),
         c.started_at + make_interval(secs => c.duration_seconds),
         'duration_elapsed',
         '{}'::uuid[],
         jsonb_build_object('seeded_demo_history', true, 'fixture_batch', 'expanded-2026-12'),
         su.user_id, su.user_id,
         now(), now()
  from candidates c
  cross join seed_user su
  returning id, farm_id, field_id, started_at, duration_seconds
),
events as (
  insert into public.demo_irrigation_events (farm_id, simulation_id, event_type, occurred_at, detail)
  select i.farm_id, i.id, e.event_type,
         i.started_at + make_interval(secs => e.offset_seconds),
         e.detail
  from inserted i
  cross join lateral (values
    ('started', 0, 'Έναρξη δοκιμαστικής άρδευσης'),
    ('paused', 900, 'Σύντομη παύση για έλεγχο πίεσης'),
    ('resumed', 1200, 'Συνέχιση μετά τον έλεγχο'),
    ('paused', 2100, 'Δεύτερη παύση λειτουργίας'),
    ('resumed', 2400, 'Επανεκκίνηση δοκιμής'),
    ('completed', i.duration_seconds, 'Ολοκλήρωση προγραμματισμένης διάρκειας')
  ) as e(event_type, offset_seconds, detail)
  returning id
),
readings as (
  insert into public.demo_irrigation_readings (
    farm_id, simulation_id, measurement_type, unit, recorded_at, value, quality, is_synthetic
  )
  select i.farm_id, i.id, m.measurement_type, m.unit,
         i.started_at + make_interval(secs => sample.sample_no * 180),
         case
           when m.measurement_type = 'temperature' then
             round((18.2 + (extract(day from i.started_at)::integer % 5) * 0.35
               + sample.sample_no * 0.035
               + sin(sample.sample_no::numeric / 2.8) * 0.75)::numeric, 1)::double precision
           when m.measurement_type = 'wind_speed' then
             round((5.4 + (extract(day from i.started_at)::integer % 4) * 0.55
               + cos(sample.sample_no::numeric / 2.4) * 2.1
               + sin(sample.sample_no::numeric / 5.2) * 0.8)::numeric, 1)::double precision
           else
             mod((extract(day from i.started_at)::integer * 11
               + sample.sample_no * 7)::integer, 360)::double precision
         end,
         case when sample.sample_no % 19 = 0 then 'suspect' else 'valid' end,
         true
  from inserted i
  cross join lateral generate_series(0, floor(i.duration_seconds / 180.0)::integer) as sample(sample_no)
  cross join (values
    ('temperature', '°C'),
    ('wind_speed', 'km/h'),
    ('wind_direction', '°')
  ) as m(measurement_type, unit)
  returning id
)
select
  (select count(*) from inserted) as additional_simulations,
  (select count(*) from events) as additional_events,
  (select count(*) from readings) as additional_readings;

commit;
