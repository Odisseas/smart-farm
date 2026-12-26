# Smart Farm — database foundation build plan

- **Status:** Migrations 001–009 are merged into `development`; migration 010 (junction status/history) is being implemented
- **Target branch:** `feature/junction-status-history`, based on the latest `development` head after PR #5 merge validation
- **Database target:** Supabase development/testing project `czrzabklbaqtivgjkyno`
- **Production:** Separate project later; this project is not production.
- **Scope:** Establish the tenant/identity foundation, then build farm structure, telemetry, irrigation and notifications in ordered migrations.

This document is the implementation checklist for the first database build. Accepted product behaviour remains defined by the linked ADRs and specifications; this plan resolves their implementation order and records deliberate v1 deferrals.

## 1. Guardrails

1. All work is committed to this feature branch and reviewed through a pull request against `development`. Do not modify `main`.
2. The new Supabase project is development/testing only. Use synthetic/test accounts and data.
3. Do not change the Expo app's local `.env` or connect the app until the schema, grants, RLS and RPC tests pass.
4. Never put a Supabase service-role key or device secret in the Expo app or repository.
5. Every farm-owned row is tenant-scoped. Cross-farm references must be impossible at the database constraint level, not merely filtered in application code.
6. Membership, role and operational history is retained. Ending access is a state transition, not a cascade delete.
7. A queued command or database state update is not evidence that a physical pump operated.
8. Migrations are deterministic, ordered, checked in and tested on a clean disposable database before being applied to the hosted testing project.

## 2. Canonical decisions for the first build

### Identity and tenancy

- Supabase Auth is the only account/authentication source. `profiles` contains only `user_id`, `full_name`, `avatar_path` and timestamps; it does not duplicate email or credentials.
- A user may belong to multiple farms. A farm may have multiple members.
- Membership periods are retained. Rejoining creates a new membership row.
- Roles are additive and time-bounded: `owner`, `manager`, `operator`, `viewer`. Manager inherits Operator permissions. Owner is distinct and does not silently inherit routine Operator permissions.
- Only active Owners and Managers can read membership rosters/history and role assignment history. All active members of a shared farm may read one another's `full_name` and avatar only; no email/account details are exposed.
- Every farm must always have at least one active Owner. Ownership-sensitive operations serialize on the farm row.
- Ownership transfer is replacement by default: the recipient receives Owner and the initiating Owner loses Owner in the same transaction. Retaining the former Owner requires a separate explicit Owner assignment.
- Managers can manage/remove non-Owner members but cannot grant, revoke, transfer or remove Owner. Only Owners can change or remove another Owner.
- Operators have full schedule control, including schedules created by other members, but cannot administer fields, stations, devices, sensors, farm configuration or safety configuration. Owners/Managers administer those areas. Safety interlocks cannot be bypassed by any role.
- A member leaving or being removed loses farm access immediately; account identity and authored history remain.

### Invitations

- Invitations support multiple proposed roles and require explicit acceptance by an authenticated account whose verified Auth email matches the normalized destination email.
- Invitations are non-transferable. Pending invitations confer no access.
- Invitations expire after seven days. Expiry is quiet: no automatic notification; expired items leave the active inbox and remain visible in invitation history.
- Reissuing an invitation for the same farm and normalized email revokes/replaces the old pending invitation in the same transaction, regardless of whether roles changed. The old row and replacement pointer are retained.
- Existing active members cannot be invited again; role management is used instead.
- Owner/Manager can revoke pending invitations, except a Manager cannot revoke one containing Owner. Invitees can decline. Decline creates no membership and notifies the inviter in-app.
- Acceptance notifies the inviter in-app, subject to the inviter's own notification preferences. Notification delivery must never roll back acceptance.
- Both email and in-app inbox are part of the intended user experience. Provider selection/retry implementation is deferred; the database must not expose raw tokens.

### Farm and irrigation behaviour

- `field_station_assignments` is authoritative. A field may have at most one active usual assignment and one active temporary assignment; an active temporary assignment overrides the usual assignment, and ending it restores the still-current usual assignment. A station can serve many fields. Assignment changes are effective-dated and retained transactionally. Do not duplicate the relationship in writable `fields.station_id` or `pump_stations.active_field_id` columns.
- Station operation and field-irrigation segment are separate records. A continuous pump operation can contain sequential field segments.
- Station schedule conflicts are evaluated across all fields served by that station. Exact back-to-back schedules are allowed; different stations may overlap.
- Manual junction indicators are user-reported, not sensor-verified. Required routing acknowledgements are separate records; a stored indicator never substitutes for acknowledgement.
- A scheduled occurrence without routing acknowledgement is held; it never auto-starts or catches up. Recovery requires an explicit Start now, Reschedule or Cancel action.
- Manual pause never auto-restarts. Power-loss auto-restart is an explicit per-session choice. Unknown/stale power or device telemetry is never treated as healthy.
- Station-local execution, command idempotency, local stop deadlines, safety interlocks and reconciliation are architectural requirements. They are not claims about current hardware implementation.
- Manual and scheduled irrigation attribution must preserve the initiating user/schedule creator separately from later actors and the controller execution mechanism.

## 3. V1 scope and deliberate deferrals

Included in the database foundation:
- Identity, farms, memberships, role history, invitations and tenant authorization.
- Fields, pump stations, assignment history.
- Devices, sensors, actuators, normalized sensor readings and current device/controller state.
- Irrigation schedules, station operations, field segments, routing acknowledgements, commands and operational audit history.
- Shared farm alerts, per-member acknowledgements, personal inbox notifications, delivery records and individual notification preferences.

Deferred from the first implementation:
- Reusable schedule templates and recurring schedules. The inspected current UI creates one-time schedules; the historical backup contained 127 schedules, all with `repeat = 'none'` and none marked as templates. The old schema fields are not evidence of an actively used feature. The initial schema will model one-time schedules cleanly and can add recurrence later without weakening the model.
- Permanent account/farm deletion workflows and exact waiting/review periods. Deactivation and archival safeguards remain design requirements, but irreversible deletion is not part of the first migrations.
- Platform-administrator identity, MFA and break-glass implementation. Platform administration remains a separate security domain, never a fifth farm role.
- Fertilization logging and related product catalogue; defer until the core farm, telemetry and irrigation foundation is working.
- Email provider, delivery retry/backoff and external push-provider implementation.
- Exact telemetry retention periods, partitioning thresholds and aggregation intervals.
- Final hardware protocol, Raspberry Pi implementation and physical safety validation.
- Historical sensor export and camera/snapshot workflows.

Deferral does not mean deletion of a confirmed requirement. Add these later through reviewed migrations and ADR/spec updates.

## 4. Migration sequence

1. **Identity and tenancy:** profiles/Auth trigger, farms, memberships, additive roles, invitations, authorization helpers, RLS and membership/invitation RPCs.
2. **Farm structure:** fields, pump stations, field/station assignment history, tenant-aware foreign keys and administration permissions.
3. **Hardware and telemetry:** devices, sensors, actuators, sensor readings and current device/controller state. (Migrations 008–009, merged.)
4. **Junction status/history:** station/field junction catalogue, user-reported status, append-only transition history, retirement and explicit-confirmation transactional status changes.
5. **Irrigation domain:** schedules, station operations, field segments, per-occurrence routing acknowledgements, commands, event/audit history and transactional conflict enforcement.
6. **Alerts and notifications:** shared alerts, independent acknowledgements, inbox, personal preferences and delivery tracking.
7. **Hardening:** tenant-isolation, role-matrix, concurrency, lifecycle, RPC privilege and regression tests; indexes and query-plan review.

Do not combine all domains into one migration. Each migration should be small enough to review and should not introduce app integration until its tests pass.

## 5. Current implementation order

### Completed

- [x] Identity/tenancy foundation (migrations 001–006) implemented and merged through PR #3.
- [x] Farm-structure migration 007 and its 46-test suite merged through PR #4 at merge commit `77246c09ee1a3c0fc2ceaa1f840ffb9c0134f3a1`.
- [x] Hardware catalogue migration 008 merged through PR #5: tenant-scoped devices, sensors and actuators, controller hierarchy constraints and read-only human access. Its 44 pgTAP assertions passed.
- [x] Telemetry/state migration 009 merged through PR #5: normalized idempotent append-only sensor readings, server receipt timestamps and trusted-service-only state writes. Its 54 pgTAP assertions passed.
- [x] PR #5 merged into `development` at merge commit `243d4cc54768561ed92cd53b23f6972568b41d1b`.
- [x] Clean-database CI passed 285/285 assertions across nine suites on PR #5 code head `026f9a23784d39389c84cc2dca6012942cb79262` (run `52014419846`); the documentation-only validation on PR head `f35f921cf38428d3080e097acce2c1611d4202c3` also passed (run `52014596120`).
- [x] Hosted development project status checked: migrations 001–004 are confirmed applied; migrations 005–009 remain unapplied. No migrations were applied as part of PR #5.

### Next

- [ ] Implement station/field junction catalogue and status history in the next migration: one catalogue row per farm/station/field physical connection; user-reported `on`/`off`/`unknown`; explicit retirement; append-only history including initial state and batch-linked automatic OFF transitions.
- [ ] Implement the trusted junction status mutation as one transaction. Lock the station row, derive the actor from `auth.uid()`, validate permission and active records, require explicit confirmation before setting other ON indicators OFF, and append every transition to history. Prevent concurrent ON states.
- [ ] Add pgTAP coverage for tenant isolation, role permissions, direct-write denial, initial/history attribution, retirement, explicit confirmation, station-level concurrency and append-only history.
- [ ] Keep routing acknowledgements separate from the persistent junction indicator; do not allow the indicator alone to authorize irrigation.
- [ ] After junction status/history, implement irrigation schedules, station operations, field segments, per-occurrence routing acknowledgements, device commands and versioned offline plans in separate reviewed migrations.
- [ ] Apply the access-control matrix to each operational domain through explicit grants, RLS policies and narrow trusted RPC/Edge Function contracts. Keep device authentication separate from human Supabase Auth.
- [ ] Adapt the Expo app incrementally only after the operational schema and trusted APIs are validated.
- [ ] Apply migrations 005 onward to the hosted development project only after clean-database tests, review and explicit approval.
- [ ] Implement and test the trusted invitation-delivery Edge Function before enabling invitation email delivery. This remains deferred until an email provider is selected.

## 6. Source-of-truth documents

- [Identity and farm foundation](identity-and-farm-foundation-design.md)
- [ADR-0002 — multi-farm membership and additive roles](decisions/0002-multi-farm-membership-and-roles.md)
- [Irrigation state machine](irrigation-state-machine.md)
- [Irrigation scheduling and field-routing specification](irrigation-scheduling-specification.md)
- [Notifications](notifications.md)
- [Database schema draft](../database/schema-design.md)
- [Database access-control matrix](database-access-control-matrix.md)
- [Legacy workflow audit](irrigation-workflow-audit.md)

The build plan controls implementation order and deferrals. The detailed specifications control product behaviour. If they conflict, stop and reconcile the documents before encoding the conflict in SQL.
