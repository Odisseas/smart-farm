-- Remove a redundant overload; the established two-argument RPC already
-- derives the farm from the alert and enforces the same per-member permission.
begin;
drop function if exists public.acknowledge_farm_alert(uuid, uuid, text);
commit;
