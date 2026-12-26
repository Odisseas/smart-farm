# Supabase database build

The migrations in this directory are the new Smart Farm schema. They are not derived deployment scripts for the legacy database.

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

## Important deployment rule

Do not apply these migrations to the hosted testing project until the SQL has been reviewed and the tests have been run against a clean Supabase-compatible database. Do not apply them to production.

The initial pgTAP test file checks structural and privilege invariants. It is not yet the complete acceptance suite. Before Expo integration, add and run functional tests for:

- Auth signup/profile trigger behaviour
- Cross-farm RLS isolation
- Same-farm profile visibility for Operators/Viewers without membership-roster visibility
- Farm creation atomicity
- Manager/Owner role boundaries
- Last-Owner protection and concurrent ownership operations
- Invitation email binding, expiry, replacement, acceptance, decline and revocation races
- No direct client DML against protected identity tables
- Token hashes never being readable by authenticated clients

## Security notes

- The Expo client must use only the publishable/anon key.
- Never put a service-role key or device secret in the app or repository.
- Invitation token hashes are not granted to authenticated clients. Raw token creation is executable only by `service_role`; the trusted Edge Function must validate the caller's JWT, pass the validated actor ID to the RPC, send the token through the delivery provider, and never return it to the app or log/persist it. Do not expose the service-role key to the client. The Edge Function/delivery path is not implemented yet, so invitation creation is intentionally unavailable to the Expo client until that server-side path exists.
- The invitation event table is a server-side outbox for the later notification subsystem. It does not itself send email or push notifications.
- A database command/state update is not proof of physical pump actuation.
