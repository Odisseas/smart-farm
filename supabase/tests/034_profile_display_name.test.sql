begin;

select plan(5);

select has_column(
  'public',
  'profiles',
  'display_name',
  'Profiles expose a separate display name'
);

select ok(
  has_column_privilege('authenticated', 'public.profiles', 'display_name', 'SELECT'),
  'Authenticated users can read display names permitted by profile RLS'
);

select ok(
  has_column_privilege('authenticated', 'public.profiles', 'display_name', 'UPDATE'),
  'Authenticated users have column-level permission to update their own display name'
);

select ok(
  not has_column_privilege('anon', 'public.profiles', 'display_name', 'SELECT')
  and not has_column_privilege('anon', 'public.profiles', 'display_name', 'UPDATE'),
  'Anonymous users cannot read or update display names'
);

insert into auth.users (
  id,
  email,
  email_confirmed_at,
  raw_user_meta_data
)
values (
  '99000000-0000-0000-0000-000000000001',
  'display-name-trigger@example.test',
  pg_catalog.now(),
  '{"full_name":"New Farm Member"}'::jsonb
);

select is(
  (select display_name from public.profiles
   where user_id = '99000000-0000-0000-0000-000000000001'),
  'New Farm Member',
  'New account profile receives its initial display name from signup metadata'
);

select * from finish();
rollback;
