# Supabase database build

The migrations in this directory are the new Smart Farm schema. They are not derived deployment scripts for the legacy database.

The canonical role and permission mapping, table-level access rules and trusted-operation boundaries are documented in [the database access-control matrix](../docs/database-access-control-matrix.md). The permission helper migration and tests must stay aligned with that contract.

## Target environment

The initial target is the dedicated Supabase development/testing project:

- Project ref: `czrzabklbaqtivgjkyno`
- Production: separate project later
- Expo app: do not point it at this project yet
- Test data: synthetic accounts and farm data only

## Migration order

1. `20261226000100_identity_and_tenancy.sql`
   - Minimal Auth-backed profiles and profile trigger
   - Farms, membership periods and additive role assignments
   - Invitation records and proposed role sets
   - Ownership-transfer history
   - Tenant authorization helpers, RLS and atomic farm creation

2. `20261226000200_membership_lifecycle.sql`
   - Role grant/revocation with actor history
   - Membership leave/removal
   - Atomic replacement-style ownership transfer

3. `20261226000300_invitation_lifecycle.sql`
   - Seven-day invitations and automatic replacement
   - Verified-email-bound inbox and acceptance/decline
   - Owner/Manager invitation history, including quiet expiry transitions
   - Revocation and invitation notification outbox events
   - No notification on automatic expiry

4. `20261226000400_profile_avatar_storage.sql`
   - Private avatar object policies
   - Owner-only upload/update/delete
   - Read access for the owner and active members of the same farm

5. `20261226000500_farm_permission_helper.sql`
   - Canonical additive permission mapping across active farm roles
   - Explicit Manager-to-Operator inheritance; Owner remains distinct
   - Authenticated-only helper for consistent RLS/RPC authorization

6. `20261226000600_permission_policy_alignment.sql`
   - Align identity-table SELECT policies with canonical permission keys
   - Align membership and invitation RPC authorization with the helper
   - Preserve explicit Owner-only guards for ownership-sensitive targets

## Important deployment rule

Do not apply these migrations to the hosted testing project until the SQL has been reviewed and the tests have been run against a clean Supabase-compatible database. Do not apply them to production.

The pgTAP suite now covers:

- `001_identity_tenancy.test.sql`: schema objects, RLS, privilege boundaries and private bucket configuration.
- `002_membership_authorization.test.sql`: Auth profile creation, cross-farm isolation, same-farm profile/avatar visibility, roster privacy, Manager inheritance, Owner boundaries, last-Owner protection, ownership transfer and farm creation.
- `003_invitation_lifecycle.test.sql`: verified-email binding, token validation, multi-role acceptance, decline, quiet expiry, replacement, revocation and inviter outbox events.
- `004_concurrency.test.sql`: two-session races for last-Owner protection and same-email invitation replacement.
- `005_farm_permission_helper.test.sql`: complete permission-key matrix for Owner, Manager, Operator, Viewer and additive role combinations, plus revocation, membership termination, unknown keys and function grants.
- `006_permission_policy_alignment.test.sql`: verifies identity-table RLS policies and authenticated membership/invitation RPCs use the canonical permission contract while retaining Owner-only protections.

The CI workflow runs these against a clean Supabase Postgres image with minimal Auth/Storage compatibility fixtures. This exercises PostgreSQL migrations, RLS and RPC behavior; it is not a full Auth/Storage service integration test.

Still required before Expo integration:

- A trusted Edge Function for invitation delivery; raw invitation tokens must never be returned to the mobile client.
- Provision the private `farm-avatars` bucket from `supabase/config.toml` using the Supabase CLI (for the linked project, `supabase seed buckets --remote`). Do not insert/update Storage metadata tables through SQL; migration `20261226000400_profile_avatar_storage.sql` only installs object access policies.

## Security notes

- The Expo client must use only the publishable/anon key.
- Never put a service-role key or device secret in the app or repository.
- Invitation token hashes are not granted to authenticated clients. Raw token creation is executable only by `service_role`; the trusted Edge Function must validate the caller's JWT, pass the validated actor ID to the RPC, send the token through the delivery provider, and never return it to the app or log/persist it. Do not expose the service-role key to the client. The Edge Function/delivery path is not implemented yet, so invitation creation is intentionally unavailable to the Expo client until that server-side path exists.
- The invitation event table is a server-side outbox for the later notification subsystem. It does not itself send email or push notifications.
- A database command/state update is not proof of physical pump actuation.
