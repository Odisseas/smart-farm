-- SMART FARM — LEGACY PUBLIC-SCHEMA SNAPSHOT
-- Source: uploaded PostgreSQL cluster dump, snapshot taken around 2026-10.
-- This is an extracted, data-free record of the existing public schema.
--
-- IMPORTANT:
--   * This is NOT a production-ready migration. Review before applying anywhere.
--   * Legacy column defaults and nullability are preserved, including suspicious
--     gen_random_uuid() defaults on foreign-key columns.
--   * RLS is enabled, but historical policies and grants are intentionally NOT
--     recreated here. With RLS enabled and no policies, client access is denied
--     until an explicit, reviewed access model is added.
--   * Supabase-managed schemas (auth, storage, realtime, vault, cron) are omitted.
--   * Historical SECURITY DEFINER function and pg_cron jobs are documented in
--     docs/database-audit.md, not installed by this snapshot.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE public.pump_stations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    name text NOT NULL,
    location_notes text,
    power_source text,
    pump_model text,
    reel_model text,
    active_field_id uuid DEFAULT gen_random_uuid(),
    notes text,
    CONSTRAINT pump_stations_pkey PRIMARY KEY (id)
);

CREATE TABLE public.fields (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    name text,
    image_url text,
    crop_type text,
    seed_variety text,
    irrigation_type text,
    area_stremma real,
    owner text,
    rented boolean DEFAULT false NOT NULL,
    renter text,
    tax_declaration text,
    notes text,
    station_id uuid,
    CONSTRAINT fields_pkey PRIMARY KEY (id),
    CONSTRAINT fields_station_id_fkey
        FOREIGN KEY (station_id) REFERENCES public.pump_stations(id)
        ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE TABLE public.device_status (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    relay_state boolean DEFAULT false NOT NULL,
    online boolean DEFAULT false NOT NULL,
    firmware_version text,
    field_id uuid,
    station_id uuid DEFAULT gen_random_uuid(),
    auto_restart boolean DEFAULT false NOT NULL,
    CONSTRAINT device_status_pkey PRIMARY KEY (id),
    CONSTRAINT device_status_field_id_fkey
        FOREIGN KEY (field_id) REFERENCES public.fields(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT device_status_station_id_fkey
        FOREIGN KEY (station_id) REFERENCES public.pump_stations(id)
        ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE TABLE public.sensor_readings (
    id uuid NOT NULL,
    recorded_at timestamptz NOT NULL,
    received_at timestamptz DEFAULT now() NOT NULL,
    rain_detected boolean DEFAULT false NOT NULL,
    rain_mm real DEFAULT 0 NOT NULL,
    wind_speed_kmh real DEFAULT 0 NOT NULL,
    temperature_c real,
    humidity_pct real,
    pressure_hpa real,
    soil_moisture_pct real,
    water_pressure_bar real,
    power_status boolean DEFAULT true NOT NULL,
    field_id uuid,
    station_id uuid DEFAULT gen_random_uuid(),
    CONSTRAINT sensor_readings_pkey PRIMARY KEY (id),
    CONSTRAINT sensor_readings_field_id_fkey
        FOREIGN KEY (field_id) REFERENCES public.fields(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT sensor_readings_station_id_fkey
        FOREIGN KEY (station_id) REFERENCES public.pump_stations(id)
        ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE TABLE public.irrigation_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    field_id uuid DEFAULT gen_random_uuid(),
    scheduled_at timestamptz NOT NULL,
    duration_minutes integer NOT NULL,
    repeat text,
    active boolean NOT NULL,
    notes text,
    station_id uuid,
    status text DEFAULT 'pending' NOT NULL,
    remaining_minutes real,
    original_duration_minutes integer,
    is_template boolean DEFAULT false NOT NULL,
    template_name text,
    auto_restart boolean DEFAULT false NOT NULL,
    paused_at timestamptz,
    CONSTRAINT irrigation_schedules_pkey PRIMARY KEY (id),
    CONSTRAINT irrigation_schedules_field_id_fkey
        FOREIGN KEY (field_id) REFERENCES public.fields(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT irrigation_schedules_station_id_fkey
        FOREIGN KEY (station_id) REFERENCES public.pump_stations(id)
        ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE TABLE public.irrigation_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    field_id uuid DEFAULT gen_random_uuid(),
    started_at timestamptz,
    ended_at timestamptz,
    duration_minutes real,
    trigger text NOT NULL,
    notes text,
    station_id uuid,
    stop_at timestamptz,
    schedule_id uuid,
    pause_reason text,
    CONSTRAINT irrigation_events_pkey PRIMARY KEY (id),
    CONSTRAINT irrigation_events_field_id_fkey
        FOREIGN KEY (field_id) REFERENCES public.fields(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT irrigation_events_schedule_id_fkey
        FOREIGN KEY (schedule_id) REFERENCES public.irrigation_schedules(id)
        ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT irrigation_events_station_id_fkey
        FOREIGN KEY (station_id) REFERENCES public.pump_stations(id)
        ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE TABLE public.fertilization_log (
    id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
    field_id uuid DEFAULT gen_random_uuid(),
    applied_at timestamptz NOT NULL,
    product_name text NOT NULL,
    product_type text,
    quantity real NOT NULL,
    unit text NOT NULL,
    application_method text,
    applied_by text,
    cost real,
    invoice_ref text,
    notes text,
    CONSTRAINT fertilization_log_pkey PRIMARY KEY (id),
    CONSTRAINT fertilization_log_field_id_fkey
        FOREIGN KEY (field_id) REFERENCES public.fields(id)
        ON UPDATE CASCADE ON DELETE SET NULL
);

CREATE TABLE public.snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    taken_at timestamptz NOT NULL,
    trigger text DEFAULT '''scheduled''' NOT NULL,
    image_url text,
    CONSTRAINT snapshots_pkey PRIMARY KEY (id)
);

CREATE TABLE public.profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    full_name text,
    avatar_url text,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT profiles_pkey PRIMARY KEY (id),
    CONSTRAINT profiles_user_id_key UNIQUE (user_id),
    CONSTRAINT profiles_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES auth.users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE TABLE public.user_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    show_temperature boolean NOT NULL,
    show_humidity boolean NOT NULL,
    show_wind boolean NOT NULL,
    show_atmospheric_pressure boolean NOT NULL,
    show_soil_moisture boolean NOT NULL,
    show_water_pressure boolean NOT NULL,
    show_rain boolean NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    schedule_window_hours integer DEFAULT 12 NOT NULL,
    weather_enabled boolean DEFAULT true NOT NULL,
    alert_wind_threshold real DEFAULT 25 NOT NULL,
    alert_pressure_low real DEFAULT 1.5 NOT NULL,
    alert_moisture_low real DEFAULT 30,
    cooldown_seconds integer DEFAULT 45 NOT NULL,
    alert_rain_mm real DEFAULT 2 NOT NULL,
    CONSTRAINT user_preferences_pkey PRIMARY KEY (id),
    CONSTRAINT user_preferences_user_id_key UNIQUE (user_id),
    CONSTRAINT user_preferences_user_id_fkey
        FOREIGN KEY (user_id) REFERENCES auth.users(id)
        ON UPDATE CASCADE ON DELETE CASCADE
);

ALTER TABLE public.pump_stations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sensor_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.irrigation_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.irrigation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fertilization_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
