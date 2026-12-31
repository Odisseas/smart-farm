-- Normalize the inheritance RPC to the same private-definer/public-invoker pattern
-- used by the existing field weather rule save operation.

begin;

do $$
declare
  v_is_security_definer boolean;
begin
  select p.prosecdef into v_is_security_definer
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'set_field_weather_protection_inheritance'
    and pg_catalog.pg_get_function_identity_arguments(p.oid) =
      'p_farm_id uuid, p_field_id uuid, p_rain_uses_farm_defaults boolean, p_wind_uses_farm_defaults boolean';

  if coalesce(v_is_security_definer, false) then
    alter function public.set_field_weather_protection_inheritance(uuid,uuid,boolean,boolean)
      set schema private;
  end if;
end;
$$;

revoke all on function private.set_field_weather_protection_inheritance(uuid,uuid,boolean,boolean)
  from public, anon, service_role;
grant execute on function private.set_field_weather_protection_inheritance(uuid,uuid,boolean,boolean)
  to authenticated;

create or replace function public.set_field_weather_protection_inheritance(
  p_farm_id uuid,
  p_field_id uuid,
  p_rain_uses_farm_defaults boolean,
  p_wind_uses_farm_defaults boolean
)
returns public.field_weather_protection_rules
language sql
set search_path = ''
as $$
  select private.set_field_weather_protection_inheritance(
    p_farm_id, p_field_id, p_rain_uses_farm_defaults, p_wind_uses_farm_defaults
  );
$$;

revoke all on function public.set_field_weather_protection_inheritance(uuid,uuid,boolean,boolean)
  from public, anon, service_role;
grant execute on function public.set_field_weather_protection_inheritance(uuid,uuid,boolean,boolean)
  to authenticated;

commit;
