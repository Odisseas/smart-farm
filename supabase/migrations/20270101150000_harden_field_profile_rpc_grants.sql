-- CREATE OR REPLACE preserves existing ACLs, but these extended signatures
-- must not inherit the default PUBLIC EXECUTE privilege.
revoke all on function public.create_farm_field_profile(uuid,text,numeric,text,text,text,text,boolean,text,text,text,text,text) from public;
revoke all on function public.create_farm_field_profile(uuid,text,numeric,text,text,text,text,boolean,text,text,text,text,text) from anon;
grant execute on function public.create_farm_field_profile(uuid,text,numeric,text,text,text,text,boolean,text,text,text,text,text) to authenticated;

revoke all on function public.update_farm_field_profile(uuid,uuid,text,numeric,text,text,text,text,boolean,text,text,text,text,text) from public;
revoke all on function public.update_farm_field_profile(uuid,uuid,text,numeric,text,text,text,text,boolean,text,text,text,text,text) from anon;
grant execute on function public.update_farm_field_profile(uuid,uuid,text,numeric,text,text,text,text,boolean,text,text,text,text,text) to authenticated;
