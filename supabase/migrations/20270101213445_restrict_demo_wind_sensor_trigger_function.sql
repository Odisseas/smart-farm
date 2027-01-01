-- Trigger-only helper: callers must not be able to invoke it through the Data API.
revoke all on function public.mirror_demo_wind_direction_reading() from public, anon, authenticated;
