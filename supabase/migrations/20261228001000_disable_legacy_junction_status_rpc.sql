-- The old field-scoped ON/OFF junction API is not a valid representation of
-- station-owned manual valves. Preserve its tables for historical reads only.
begin;

revoke all on function public.create_station_field_junction(uuid,uuid,uuid,text)
  from public, anon, authenticated, service_role;
revoke all on function public.set_station_field_junction_status(uuid,text,boolean,text)
  from public, anon, authenticated, service_role;
revoke all on function public.retire_station_field_junction(uuid,text)
  from public, anon, authenticated, service_role;

comment on table public.station_field_junctions is
  'Legacy field-scoped junction status records retained for historical compatibility only. New valve inventory and field attachments use junctions and junction_field_links; manual valve positions are not electronically tracked.';

commit;
