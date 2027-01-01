-- Keep the existing column-level read model intact while exposing the new
-- declarant field to authenticated farm members under the existing fields RLS.
grant select (declarant_name) on public.fields to authenticated;
