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

create table if not exists auth.users (
  id uuid primary key,
  email text unique,
  email_confirmed_at timestamptz,
  created_at timestamptz not null default pg_catalog.now()
);

-- The Supabase Postgres image normally provides auth.uid(); add a minimal
-- fallback only when the Auth helper is absent.
do $
begin
  if pg_catalog.to_regprocedure('auth.uid()') is null then
    execute $function$
      create function auth.uid()
      returns uuid
      language sql
      stable
      as $body$
        select nullif(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid;
      $body$;
    $function$;
  end if;
end
$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pgtap with schema public;
