begin;

alter table public.profiles
  add column display_name text;

update public.profiles p
set display_name = coalesce(
  nullif(pg_catalog.btrim(p.full_name), ''),
  nullif(pg_catalog.btrim(u.raw_user_meta_data ->> 'full_name'), '')
)
from auth.users u
where u.id = p.user_id;

alter table public.profiles
  add constraint profiles_display_name_length
  check (
    display_name is null
    or pg_catalog.char_length(pg_catalog.btrim(display_name)) between 1 and 80
  );

grant select (display_name) on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

commit;
