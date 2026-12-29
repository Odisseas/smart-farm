begin;

create table if not exists public.demo_irrigation_events (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete cascade,
  simulation_id uuid not null references public.demo_irrigation_simulations(id) on delete cascade,
  event_type text not null check (event_type in ('started','paused','resumed','completed','stopped')),
  occurred_at timestamptz not null,
  detail text,
  created_at timestamptz not null default now(),
  unique (simulation_id, event_type, occurred_at)
);

create index if not exists demo_irrigation_events_timeline_idx
  on public.demo_irrigation_events (farm_id, simulation_id, occurred_at);

create table if not exists public.demo_irrigation_readings (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms(id) on delete cascade,
  simulation_id uuid not null references public.demo_irrigation_simulations(id) on delete cascade,
  measurement_type text not null check (measurement_type in ('temperature','wind_speed')),
  unit text not null,
  recorded_at timestamptz not null,
  value double precision not null,
  quality text not null default 'valid' check (quality in ('valid','suspect','invalid')),
  is_synthetic boolean not null default true check (is_synthetic),
  created_at timestamptz not null default now(),
  unique (simulation_id, measurement_type, recorded_at)
);

create index if not exists demo_irrigation_readings_timeline_idx
  on public.demo_irrigation_readings (farm_id, simulation_id, measurement_type, recorded_at);

alter table public.demo_irrigation_events enable row level security;
alter table public.demo_irrigation_readings enable row level security;

drop policy if exists demo_irrigation_events_select_members on public.demo_irrigation_events;
create policy demo_irrigation_events_select_members
  on public.demo_irrigation_events for select to authenticated
  using (
    public.has_farm_permission(farm_id, 'farm.read')
    and exists (select 1 from public.farms f where f.id = farm_id and f.is_demo)
  );

drop policy if exists demo_irrigation_readings_select_members on public.demo_irrigation_readings;
create policy demo_irrigation_readings_select_members
  on public.demo_irrigation_readings for select to authenticated
  using (
    public.has_farm_permission(farm_id, 'farm.read')
    and exists (select 1 from public.farms f where f.id = farm_id and f.is_demo)
  );

-- Seed only the dedicated demo farm. Existing records are left untouched.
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
  cross join generate_series(1, 2) as run_no
  where f.farm_id = '3f6ee8a0-7b6e-4871-aba0-393dbe7314fc'
    and f.archived_at is null
    and f.station_id is not null
),
inserted as (
  insert into public.demo_irrigation_simulations (
    farm_id, station_id, field_id, duration_seconds, status,
    started_at, planned_end_at, ended_at, end_reason,
    junction_ids, junction_snapshot, started_by_user_id, ended_by_user_id,
    created_at, updated_at
  )
  select fs.farm_id, fs.station_id, fs.field_id,
         case when fs.run_no = 1 then 5400 else 4500 end,
         'completed',
         date_trunc('day', now()) - ((fs.run_no + 1) * interval '1 day')
           + interval '06 hours 30 minutes' + ((fs.field_no - 1) * interval '18 minutes'),
         date_trunc('day', now()) - ((fs.run_no + 1) * interval '1 day')
           + interval '06 hours 30 minutes' + ((fs.field_no - 1) * interval '18 minutes')
           + make_interval(secs => case when fs.run_no = 1 then 5400 else 4500 end),
         date_trunc('day', now()) - ((fs.run_no + 1) * interval '1 day')
           + interval '06 hours 30 minutes' + ((fs.field_no - 1) * interval '18 minutes')
           + make_interval(secs => case when fs.run_no = 1 then 5400 else 4500 end),
         'duration_elapsed',
         '{}'::uuid[],
         jsonb_build_object('seeded_demo_history', true),
         su.user_id, su.user_id,
         now(), now()
  from field_slots fs cross join seed_user su
  returning id, farm_id, field_id, started_at, ended_at, duration_seconds
),
events as (
  insert into public.demo_irrigation_events (farm_id, simulation_id, event_type, occurred_at, detail)
  select i.farm_id, i.id, e.event_type, i.started_at + make_interval(secs => e.offset_seconds), e.detail
  from inserted i
  cross join lateral (values
    ('started', 0, 'Έναρξη δοκιμαστικής άρδευσης'),
    ('paused', 1200, 'Προσωρινή παύση για έλεγχο'),
    ('resumed', 1680, 'Συνέχιση μετά τον έλεγχο'),
    ('completed', i.duration_seconds, 'Ολοκλήρωση προγραμματισμένης διάρκειας')
  ) as e(event_type, offset_seconds, detail)
  returning id
),
readings as (
  insert into public.demo_irrigation_readings (
    farm_id, simulation_id, measurement_type, unit, recorded_at, value, quality, is_synthetic
  )
  select i.farm_id, i.id, m.measurement_type, m.unit,
         i.started_at + make_interval(secs => sample.minute_offset * 60),
         case
           when m.measurement_type = 'temperature'
             then round((17.8 + (sample.minute_offset::numeric * 0.075)
               + ((extract(day from i.started_at)::integer % 3) * 0.4)
               + sin(sample.minute_offset::numeric / 18) * 0.6)::numeric, 1)::double precision
           else round((6.2 + (sample.minute_offset::numeric * 0.035)
               + cos(sample.minute_offset::numeric / 13) * 1.8)::numeric, 1)::double precision
         end,
         'valid', true
  from inserted i
  cross join generate_series(0, 9) as sample(minute_offset)
  cross join (values ('temperature','°C'),('wind_speed','km/h')) as m(measurement_type, unit)
  where sample.minute_offset * 600 <= i.duration_seconds
  returning id
)
select (select count(*) from inserted) as seeded_simulations,
       (select count(*) from events) as seeded_events,
       (select count(*) from readings) as seeded_readings;

commit;
