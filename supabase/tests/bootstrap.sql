-- Minimal Supabase Auth/PostgreSQL compatibility fixture for isolated migration tests.
-- This is test-only scaffolding; it is never deployed to a Supabase project.

do $$
begin
  create role anon nologin;
exception when duplicate_object then null;
end
$$;

do $$
begin
  create role authenticated nologin;
exception when duplicate_object then null;
end
$$;

do $$
begin
  create role service_role nologin;
exception when duplicate_object then null;
end
$$;

create schema if not exists auth;
create schema if not exists extensions;
create schema if not exists storage;

create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  allowed_mime_types text[],
  file_size_limit bigint
);

create table if not exists storage.objects (
  id uuid primary key default extensions.gen_random_uuid(),
  bucket_id text not null references storage.buckets(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default pg_catalog.now(),
  unique (bucket_id, name)
);

-- The base database image has a reduced Storage schema; mirror the bucket
-- configuration columns and seed row that the Supabase CLI provisions.
alter table storage.buckets add column if not exists public boolean not null default false;
alter table storage.buckets add column if not exists allowed_mime_types text[];
alter table storage.buckets add column if not exists file_size_limit bigint;
insert into storage.buckets (id, name, public, allowed_mime_types, file_size_limit)
values (
  'farm-avatars',
  'Farm avatars',
  false,
  array['image/jpeg', 'image/png', 'image/webp']::text[],
  5242880
)
on conflict (id) do update
set public = false,
    allowed_mime_types = excluded.allowed_mime_types,
    file_size_limit = excluded.file_size_limit;

alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated;

create table if not exists auth.users (
  id uuid primary key,
  email text unique,
  email_confirmed_at timestamptz,
  created_at timestamptz not null default pg_catalog.now()
);

-- The base Supabase Postgres image starts with a reduced Auth schema; mirror
-- the email verification column added by the Auth service migrations.
alter table auth.users add column if not exists email_confirmed_at timestamptz;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists dblink with schema extensions;
create extension if not exists pgtap with schema public;
