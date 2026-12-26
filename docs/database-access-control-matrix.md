# Smart Farm — database access-control matrix

- **Status:** Proposed security contract for the v1 operational schema
- **Branch:** `development`
- **Related:** [Proposed database schema](../database/schema-design.md), [Database foundation build plan](./database-foundation-build-plan.md)
- **Scope:** Access policy and trusted-operation boundaries only. This document is not executable SQL and does not authorize migrations.

This matrix turns the security principles in schema-design section 9 into table-level rules. It is the contract to use when writing operational migrations, grants, RLS policies, RPCs and Edge Functions. If a later implementation needs to differ, update this document and the schema reference together before coding.

## 1. Identity classes

| Identity | Authentication source | Authority |
|---|---|---|
| Human app user | Supabase Auth access token; database identity is `auth.uid()` | Current active farm membership plus explicit permission for the action |
| Trusted backend | Edge Function/server workload identity and server-held secrets | Only the narrowly defined service operation it is performing; service role is not end-user authorization |
| Station device | Unique registered device credential verified at a device ingress/command boundary | Its own device identity and registered station only; never human membership |

The Expo app may contain the Supabase project URL and publishable/anon key. It must not contain a service-role key, database password, invitation token-signing secret, provider credential or station-device secret.

## 2. Role-to-permission contract

Roles are additive. A member can hold more than one.

| Permission | Owner | Manager | Operator | Viewer |
|---|:---:|:---:|:---:|:---:|
| Read ordinary farm data | Yes | Yes | Yes | Yes |
| Read member roster and invitation history | Yes | Yes | No, unless separately granted by a future explicit policy | No |
| Administer farm, fields, stations, devices and alert rules | Yes | Yes | No | No |
| Invite/revoke non-Owner members | Yes | Yes | No | No |
| Grant/revoke Owner role or transfer ownership | Yes | No | No | No |
| Perform permitted irrigation operations | Only if also Manager or Operator | Yes | Yes | No |
| Acknowledge a shared farm alert | Yes | Yes | Yes | Yes |
| Read own notification inbox and manage own preferences | Yes | Yes | Yes | Yes |
| Read permitted farm audit history | Yes | Yes | Yes | Yes |

**Important:** Owner does not imply routine Operator permissions. Manager inherits Operator permissions. The identity hardening migration adds a Manager-to-Operator compatibility expansion to `has_farm_role(farm_id, roles)`, but that helper still does not represent the full permission contract below. Operational policies and RPCs must use `has_farm_permission(farm_id, permission)` as the canonical mapping. Do not scatter subtly different role logic across individual policies.

## 3. Canonical permission contract

The database should expose one canonical helper:

```sql
public.has_farm_permission(p_farm_id uuid, p_permission text) returns boolean
```

It derives the caller only from `auth.uid()`. It does not accept a user ID, role list or caller-selected membership ID. It returns `false` for a null/unknown permission, a null caller, no active membership, or no active role granting that permission.

The helper calculates the union of permissions from every active role assignment on the caller's active membership. This is additive: multiple roles can contribute permissions. Manager's Operator inheritance is explicit in the mapping below; Owner does not inherit Operator permissions.

| Permission key | Owner | Manager | Operator | Viewer | Meaning |
|---|:---:|:---:|:---:|:---:|---|
| `farm.read` | Yes | Yes | Yes | Yes | Read ordinary farm-scoped information |
| `farm.audit.read` | Yes | Yes | Yes | Yes | Read permitted operational/audit history |
| `farm.members.read` | Yes | Yes | No | No | Read member roster, role and membership history |
| `farm.invitations.read` | Yes | Yes | No | No | Read invitation history for the farm |
| `farm.invitations.manage` | Yes | Yes | No | No | Create/revoke invitations; target-role restrictions still apply |
| `farm.settings.manage` | Yes | Yes | No | No | Change farm-level settings/configuration |
| `farm.archive` | Yes | Yes | No | No | Initiate archival, subject to operational safety workflow |
| `farm.restore` | Yes | No | No | No | Restore an archived farm |
| `farm.delete` | Yes | No | No | No | Initiate permanent deletion when that workflow is implemented |
| `farm.members.manage_non_owner` | Yes | Yes | No | No | Manage non-Owner memberships/roles; target-owner protections remain mandatory |
| `farm.owners.manage` | Yes | No | No | No | Grant/revoke Owner assignments and administer Owner memberships |
| `farm.ownership.transfer` | Yes | No | No | No | Transfer ownership under the replacement-by-default rule |
| `farm.structure.manage` | Yes | Yes | No | No | Create/edit/archive fields and stations; manage field-station assignments |
| `farm.hardware.manage` | Yes | Yes | No | No | Provision/configure/reassign/replace/revoke devices, sensors and actuators |
| `farm.safety.manage` | Yes | Yes | No | No | Configure operating limits, maximum runtime and power-loss policy; never bypass interlocks |
| `farm.alert_rules.manage` | Yes | Yes | No | No | Configure bounded farm alert rules and thresholds |
| `farm.irrigation.operate` | No* | Yes | Yes | No | Start/stop/pause/resume permitted irrigation operations |
| `farm.irrigation.schedules.manage` | No* | Yes | Yes | No | Create/edit/enable/disable/cancel schedules, including those created by others |
| `farm.alerts.acknowledge` | Yes | Yes | Yes | Yes | Acknowledge a shared farm alert for the current member only |

`No*` means Owner receives this permission only when also assigned Manager or Operator. Manager receives both irrigation permissions through its explicit inherited mapping. All permissions remain subject to operational safety, routing, assignment, station occupancy and concurrency checks.

**Not farm permissions:** a user's own profile fields, UI preferences, notification preferences, inbox read state and alert acknowledgement identity are self-scoped by their own RLS/RPC rules. They must not be granted by a farm role or made manageable by another farm member.

### Helper implementation contract

- Implement as a narrowly scoped `STABLE SECURITY DEFINER` SQL function with `SET search_path = ''` and fully qualified object references.
- Use only `auth.uid()` as the caller identity and join `farm_members` to active `farm_member_roles`; require `farm_members.ended_at IS NULL` and `farm_member_roles.revoked_at IS NULL`.
- Treat `farm_id` as a tenant selector, not proof of access. The active membership and active role rows establish the permission.
- Use an explicit allowlist/mapping for the permission keys above. Unknown keys must return false rather than being interpreted permissively.
- Revoke EXECUTE from `PUBLIC` and `anon`; grant only to `authenticated` (and only if a real policy/RPC needs it). Do not grant the helper to `service_role` as a substitute for service authorization.
- Keep farm archival state separate from permission calculation. Read access to archived-farm history may remain available to active members; every mutation RPC must separately reject archived farms.
- The helper answers only “does this caller have this permission?” It does not replace target-specific checks (for example, a Manager cannot change an Owner or create/revoke an invitation containing the Owner role), field/station relationship checks, row locks, routing acknowledgement checks or safety interlocks.
- Use `has_farm_permission()` for all permission decisions. The existing `has_farm_role()` helper has a Manager-to-Operator compatibility expansion in the identity hardening migration, so it is not a general exact-role test; use it only where its documented semantics are appropriate. Owner-only checks must continue to test an active Owner assignment specifically.

### Required permission-helper tests

For each permission key, test the full role matrix and additive combinations. In particular:

1. Owner alone is denied both irrigation permissions; Owner + Operator and Owner + Manager are allowed.
2. Manager alone is allowed both irrigation permissions and all Manager administration permissions, but denied Owner-only permissions.
3. Operator alone can manage schedules and operate irrigation but cannot administer fields, stations, devices, members or safety configuration.
4. Viewer is denied every mutation permission but can read farm data/history and acknowledge alerts.
5. Multiple roles produce the union of their grants; revoking one role removes only permissions supplied solely by that role.
6. Ended membership or revoked role removes the corresponding permission immediately.
7. A user from another farm, a pending invitee, an unauthenticated caller, null/unknown permission key and guessed farm UUID all return false.
8. The helper accepts no caller-supplied user ID and cannot be used to probe another user's permissions.
9. Archived-farm reads remain governed by the read policy; mutation RPCs reject archived farms even if the caller has the corresponding role.
10. Function EXECUTE grants, ownership, safe search path and RLS recursion are tested independently of the boolean results.

## 4. Table-level access matrix

“Direct write” means a normal authenticated PostgREST table mutation protected by column grants and RLS. “Trusted operation” means a narrow transactional SQL RPC or Edge Function that revalidates authority and state. No table should rely on client-side checks.

| Table / data group | Human SELECT | Direct human write | Trusted operation / system write | Device access |
|---|---|---|---|---|
| `profiles` | Self; approved display/avatar fields for active co-farm members | Own permitted fields only | Auth trigger creates profile | None |
| `farms` | Active members | None | Create, update, archive, restore and delete lifecycle via authorized RPC | None |
| `farm_members`, `farm_member_roles`, ownership-transfer history | Owner/Manager roster visibility; member's own membership summary may be exposed through a narrow RPC/view | None | Membership, role and ownership changes via transactional RPCs | None |
| `farm_invitations`, `farm_invitation_roles` | Owner/Manager history; invitee sees only their own invitation summary through a purpose-built RPC | None | Create/revoke through trusted invitation flow; accept/decline through authenticated RPC | None |
| `farm_invitation_events` (outbox) | None | None | Service-only processing and delivery | None |
| `user_preferences` | Own row | Own UI/display preferences only | None unless a preference is later classified as farm/device policy | None |
| `fields`, `pump_stations` | Active farm members | None for v1 protected configuration | Owner/Manager configuration RPCs | Device receives only its station configuration/approved plan snapshot |
| `field_station_assignments` | Active farm members | None | Owner/Manager assignment RPC; locks and validates field/station, temporal overlap and open operations | Read only the effective assignment data needed for its station plan |
| `station_field_junctions` | Active farm members | None | Create/retire through Owner/Manager `farm.structure.manage` RPC; change reported status through Manager/Operator `farm.irrigation.operate` RPC with explicit ON-displacement confirmation, station lock and atomic history | No authority to change user-reported junction state |
| `junction_status_history` | Active farm members | None | Append-only trusted write in the junction-state transaction | None |
| `devices` | Active farm members may read non-secret inventory/status fields | None | Owner/Manager provisioning, reassignment, disable/revoke and rotation workflows; credential material service-only | A device can identify only itself after credential verification; no general table access |
| `sensors`, `actuators` | Active farm members | None | Owner/Manager hardware-catalogue configuration; service validates device ownership | Device may submit data only for sensors/actuators registered to itself and its station |
| `sensor_readings` | Active farm members | None | Authenticated device-ingress service inserts validated readings; retention service may aggregate/expire under policy | Submit only its own registered sensor readings through ingress; no arbitrary SQL/PostgREST |
| `device_state`, `actuator_state` | Active farm members | None | Trusted ingestion/reconciliation updates projections from validated device evidence | Submit state evidence only for own device/station through ingress |
| `alert_rules` | Active farm members may read effective rule settings | None | Owner/Manager configuration RPC; system evaluator reads and applies rules | No direct access |
| `alerts` | Active farm members | None | Trusted rule evaluator / incident service creates, deduplicates and resolves shared incidents | May submit validated fault/telemetry evidence; cannot create arbitrary farm alerts |
| `alert_acknowledgements` | Active farm members may read acknowledgements | No update/delete; own acknowledgement may be a narrowly granted insert or authenticated RPC | Prefer idempotent self-ack RPC if additional validation is needed | None |
| `notifications` | Recipient only | Recipient may mark own item read/unread only | Trusted event handlers create inbox items | None |
| `notification_deliveries` | None | None | Service-only queue, retry and provider-result updates | None |
| `user_notification_preferences` | Own row | Own category/channel/quiet-hour preferences only | None | None |
| `audit_log` | Authorized farm members according to audit visibility policy | None | Append-only trusted backend/database operation | Device-originated audit facts are recorded by ingress with device actor attribution |
| `irrigation_schedules`, `irrigation_schedule_versions` | Active farm members; versions/history under `farm.audit.read` | None | Authenticated transactional RPC creates/edits/cancels/holds/recovers/reschedules; versions are immutable | Receive only the current authorized version needed by its station; cannot edit schedules |
| `irrigation_schedule_history`, `station_operation_history` | Active farm members under `farm.audit.read` | None | Append-only trusted write in the state-transition transaction | Device-originated evidence appended by verified ingress with device attribution |
| `station_operations`, `field_irrigation_segments` | Active farm members | None | Human intent via authenticated RPC; controller evidence/reconciliation via trusted device ingress | Report execution evidence only for its registered station; cannot invent another station's records |
| `routing_acknowledgements` | Active farm members under `farm.audit.read` | None | Authenticated operational RPC binds acknowledgement to exact schedule version, destination junction generation and status snapshot; field switch also binds previous junction generation/status | Read only routing instruction needed for an approved plan; cannot create human acknowledgement |
| `station_safety_settings` | Active farm members under `farm.read` | None | Owner/Manager via `farm.safety.manage` RPC; no defaults, and a complete profile is required before execution | Read the station's configured safety envelope only; cannot change it |
| `station_safety_settings_history` | Active farm members under `farm.audit.read` | None | Append-only history written atomically by the Owner/Manager safety RPC | No direct history writes |
| `station_power_state` | Active farm members under `farm.read` | None | Trusted device ingress updates from a dedicated mains-monitor sensor; initial state is `unknown` | Read current incoming-mains state for its station; cannot update it or infer relay state |
| `device_commands` | No raw general table access; safe status may be exposed through a scoped RPC | None | Trusted operation RPC creates; trusted device ingress updates delivery/acknowledgement/result | Fetch/acknowledge only commands addressed to the authenticated device |
| `device_plans`, `device_plan_items` | No raw general table access; safe plan status may be exposed through a scoped RPC | None | Trusted planner publishes immutable, versioned station plans | Fetch only the latest valid plan addressed to the authenticated device; acknowledge version/delivery |
| Deferred tables | No v1 access contract | None | Not implemented in v1 | None |

### Access notes

1. Farm-owned reads require active membership and matching `farm_id`. Child rows must use tenant-consistent composite foreign keys; an RLS policy alone is not a substitute for relational integrity.
2. Profile visibility is deliberately narrower than general farm membership. Never expose Auth email, invitation tokens, device credentials or other private account fields through a profile join.
3. Raw command/plan and credential tables are not general application APIs. Expose purpose-built RPC results that return only fields a human role needs.
4. The table matrix does not authorize broad `SELECT` on all columns. Use explicit column grants or safe views/RPCs where a table contains secrets, internal provider references or operational metadata.
5. Every mutation must reject archived farms and ended/revoked membership at execution time, not rely on a previously loaded UI state.
6. Realtime subscriptions are an update mechanism, not authorization. Scope subscriptions to the user's authorized farm/station and retain RLS as the enforcement boundary.

## 5. Trusted-operation boundary

### 5.1 Authenticated SQL RPC

Use an authenticated RPC for a database-local action that must be atomic. It must:

- derive the human actor from `auth.uid()`; do not accept `actor_id` as caller authority;
- validate active membership, effective permission, farm not archived and all tenant relationships;
- lock the relevant parent resource rows in a deterministic order;
- re-check current state and concurrency after acquiring locks;
- write the business state, history, idempotency result and audit record in the same transaction;
- return only the minimum result required by the client;
- use `SECURITY DEFINER` only when needed, with empty/fixed safe `search_path`, schema-qualified objects, strict argument validation, explicit revokes from `PUBLIC`/`anon`, and grants only to the intended role.

Examples: field/station assignment changes, junction indicator changes, schedule create/replace/cancel/recovery, irrigation start/stop/resume/extension, alert acknowledgement where an RPC is warranted, farm administration and membership lifecycle.

### 5.2 Edge Function / trusted backend

Use a server-side boundary when secrets, external systems or non-human identity verification are involved:

- invitation creation and email delivery;
- device credential verification, telemetry/event ingestion and command/plan exchange;
- push/email/SMS delivery and provider callbacks;
- any workflow requiring controlled service-role access.

For a human-initiated Edge Function, verify the Supabase JWT (signature, issuer, audience and expiry using the supported Supabase verification method) and derive the actor from verified claims. Then call a narrow database operation. Never trust body-supplied `actor_id`, role or device ID. A generic endpoint that accepts arbitrary SQL, table names or unrestricted service-role requests is prohibited.

Service-role credentials stay in server-side secret storage. Service role bypasses ordinary RLS and therefore must not be treated as proof that the human requester is authorized.

### 5.3 Station-device ingress and command exchange

- Device identity is separate from `auth.users`; do not create synthetic human accounts for Pis.
- Provision each device through an authorized administrative workflow. The server derives device identity from a verified unique credential, never from a request-body `device_id`.
- Bind each credential to one registered device, farm and station; enforce enabled/revoked status, rotation, request limits, payload limits and anti-replay (nonce/timestamp or monotonic sequence).
- A device can submit only measurements/events belonging to its registered sensors and station. Preserve device event time separately from trusted server receipt time and validate units, types, finite values and sensible ranges.
- A device can fetch/acknowledge only its own commands and plans. Commands are idempotent, ordered, expiring and supersedable; a stop must supersede stale starts where required.
- The device protocol/credential format remains deliberately undecided until hardware and secure-storage capabilities are known. Do not select shared passwords, service-role credentials or a specific key scheme in the schema migration.
- A command acknowledgement is not proof of physical actuation. Store controller-reported state and independent physical feedback as distinct evidence.

## 6. Permission helper and RLS implementation requirements

The identity foundation provides `is_active_farm_member(farm_id)` and `has_farm_role(farm_id, roles)`. The identity hardening migration adds a narrow Manager-to-Operator expansion to `has_farm_role()`; it is not the canonical permission map. Use `has_farm_permission()` for operational authorization. Before operational policies are written:

1. Implement and test the canonical `has_farm_permission(farm_id, permission)` helper using the exact permission keys and role mapping in section 3.
2. Keep ownership-only actions separate from administration and irrigation permissions; enforce target-specific restrictions inside the relevant transactional RPC.
3. Ensure the helper cannot be used to inspect another user's memberships by passing arbitrary IDs; derive the caller from `auth.uid()`.
4. Avoid RLS recursion. The helper must have reviewed ownership, safe search path, narrow grants and no caller-controlled actor.
5. Revoke default broad table privileges before granting the exact table/column operations required. RLS policies do not replace SQL grants.
6. Give service-only tables no authenticated policies or grants. Give device ingress no direct PostgREST table grants.
7. Test both direct table access and RPC execution. A denied table write must not be bypassable through an over-permissive function.

## 7. Required security tests

Use synthetic fixtures in CI; the hosted development project currently has no test users or farms. Do not create real test users in the hosted project just to satisfy this document.

Test at minimum:

- two farms, with users shared across farms and users belonging to only one farm;
- each role individually and additive combinations, especially Owner without Manager and Manager without explicit Operator;
- cross-farm reads/writes, guessed UUIDs and tenant-mismatched foreign keys;
- ended membership, revoked role and archived farm;
- every mutation through both direct PostgREST DML and RPC paths;
- `anon`, `authenticated` and `service_role` EXECUTE grants for every security-definer function;
- safe search path, function ownership, column grants and RLS recursion;
- recipient-only notification access and per-member alert acknowledgement;
- service-only invitation outbox, notification delivery, audit and credential records;
- invitation raw token never returned to a mobile caller, logged or persisted in client-readable storage;
- device A cannot fetch/ack device B's commands, replay requests, spoof device IDs or submit another station's sensor/event;
- credential revocation/rotation, stale telemetry, command expiry and idempotent retries;
- Realtime visibility across farms and after membership/role revocation;
- private avatar read/write rules and the limits of signed-URL revocation.

## 8. Known corrective work before enabling invitations

The applied `20261226000300_invitation_lifecycle.sql` currently exposes the raw `acceptance_token` from `create_farm_invitation()` and grants that function to `authenticated`. This is not an acceptable production boundary.

Do not rewrite the applied migration. Add a corrective migration that:

1. removes authenticated execution of the token-returning function;
2. replaces the creation interface with a service-only operation invoked after an Edge Function verifies the inviter's JWT and derives the actor ID from verified claims;
3. keeps the raw token only inside the trusted email-delivery flow and never returns it to the mobile app;
4. preserves the existing invitee response flow, which derives the invitee from `auth.uid()` and checks verified email plus the token hash;
5. verifies no alternate RPC, view, table grant or log path exposes the raw token.

This correction is a prerequisite to enabling real invitation creation/delivery. It is not a reason to modify an already-applied migration file.

## 9. Out of scope for this decision

This matrix does not choose the device cryptographic protocol, HTTP transport, firmware storage mechanism, exact Edge Function deployment layout, external notification provider, or production retention periods. Those need separate implementation-time verification. The database must support unique device identity, revocation, least privilege and idempotent operations without prematurely committing to a hardware protocol.
