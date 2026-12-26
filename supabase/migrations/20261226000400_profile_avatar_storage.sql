-- Private profile avatars: owner-managed objects, readable only by the owner
-- and other active members of the same farm.
begin;

insert into storage.buckets (id, name, public, allowed_mime_types)
values (
  'farm-avatars',
  'Farm avatars',
  false,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set public = false,
    allowed_mime_types = excluded.allowed_mime_types;

alter table storage.objects enable row level security;

create policy farm_avatars_select_same_farm
on storage.objects
for select
to authenticated
using (
  bucket_id = 'farm-avatars'
  and pg_catalog.array_length(pg_catalog.string_to_array(name, '/'), 1) = 2
  and (
    pg_catalog.split_part(name, '/', 1) = auth.uid()::text
    or exists (
      select 1
      from public.profiles p
      where p.user_id::text = pg_catalog.split_part(storage.objects.name, '/', 1)
        and public.can_view_farm_profile(p.user_id)
    )
  )
);

create policy farm_avatars_insert_own
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'farm-avatars'
  and pg_catalog.array_length(pg_catalog.string_to_array(name, '/'), 1) = 2
  and pg_catalog.split_part(name, '/', 1) = auth.uid()::text
);

create policy farm_avatars_update_own
on storage.objects
for update
to authenticated
using (
  bucket_id = 'farm-avatars'
  and pg_catalog.array_length(pg_catalog.string_to_array(name, '/'), 1) = 2
  and pg_catalog.split_part(name, '/', 1) = auth.uid()::text
)
with check (
  bucket_id = 'farm-avatars'
  and pg_catalog.array_length(pg_catalog.string_to_array(name, '/'), 1) = 2
  and pg_catalog.split_part(name, '/', 1) = auth.uid()::text
);

create policy farm_avatars_delete_own
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'farm-avatars'
  and pg_catalog.array_length(pg_catalog.string_to_array(name, '/'), 1) = 2
  and pg_catalog.split_part(name, '/', 1) = auth.uid()::text
);

commit;
