alter table public.fields add column if not exists declarant_name text;

do $$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.create_farm_field_profile(uuid,text,numeric,text,text,text,text,boolean,text,text,text,text)'::regprocedure
  ) into v_definition;
  v_definition := pg_catalog.replace(v_definition,
    'p_notes text DEFAULT NULL::text)',
    'p_notes text DEFAULT NULL::text, p_declarant_name text DEFAULT NULL::text)');
  v_definition := pg_catalog.replace(v_definition,
    'tax_declaration_ref, agrotiko_code, notes' || chr(10) || '  ) values (',
    'tax_declaration_ref, agrotiko_code, notes, declarant_name' || chr(10) || '  ) values (');
  v_definition := pg_catalog.replace(v_definition,
    'nullif(pg_catalog.btrim(p_notes), '''')' || chr(10) || '  )',
    'nullif(pg_catalog.btrim(p_notes), ''''),' || chr(10) || '    nullif(pg_catalog.btrim(p_declarant_name), '''')' || chr(10) || '  )');
  execute v_definition;

  select pg_catalog.pg_get_functiondef(
    'public.update_farm_field_profile(uuid,uuid,text,numeric,text,text,text,text,boolean,text,text,text,text)'::regprocedure
  ) into v_definition;
  v_definition := pg_catalog.replace(v_definition,
    'p_notes text DEFAULT NULL::text)',
    'p_notes text DEFAULT NULL::text, p_declarant_name text DEFAULT NULL::text)');
  v_definition := pg_catalog.replace(v_definition,
    'notes = nullif(pg_catalog.btrim(p_notes), '''')',
    'notes = nullif(pg_catalog.btrim(p_notes), ''''),' || chr(10) || '      declarant_name = nullif(pg_catalog.btrim(p_declarant_name), '''')');
  execute v_definition;
end;
$$;
-- Remove the pre-declarant overloads so PostgREST has one unambiguous RPC signature.
drop function public.create_farm_field_profile(uuid,text,numeric,text,text,text,text,boolean,text,text,text,text);
drop function public.update_farm_field_profile(uuid,uuid,text,numeric,text,text,text,text,boolean,text,text,text,text);
