# Smart Farm — database foundation build plan

- **Status:** Migrations 001–018 are merged into `development`. Migration 019 is implemented and clean-database validated on `feature/alerts-notifications`, draft PR #13; awaiting review and merge.
- **Target branch:** `development`; migration 019 is being developed on `feature/alerts-notifications`, based on merge commit `beb6df31faee9b27a16425c95a909f5a4f68d213`.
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
- [x] Hosted development project status checked before PR #6: migrations 001–004 are confirmed applied; migrations 005–010 remain unapplied. No migrations were applied as part of PR #5.
- [x] PR #6 merged migration 010; it has not been applied to the hosted development project. No hosted database changes were made as part of PR #6.

### Next

- [x] Implement migration 010: tenant-scoped station/field junction catalogue, user-reported status and append-only transition history.
- [x] Add trusted creation, status-change and retirement RPCs with Owner/Manager structure permissions and Manager/Operator operational-status permissions.
- [x] Require explicit confirmation before an ON status change marks other active junction indicators OFF; lock the station and write every transition in one history batch.
- [x] Add pgTAP coverage for RLS/grants, tenant isolation, role boundaries, initial state history, status transitions, idempotency, retirement and immutable retired status.
- [x] Add a two-session dblink concurrency test; clean-database CI passed 362/362 assertions across eleven suites on PR #6 head `5dca38133154b7a847f55fcf051d8ab6b92a215b` (run `52015821126`).
- [x] Review and merge PR #6 into `development` at merge commit `2375df7cc36504e834115e893aa7b4dee96750b3`; PR validation passed 362/362 assertions across eleven suites. The merge-triggered CI run `52016237062` also passed on the exact merge commit.
- [x] Document the irrigation database implementation design, migration boundaries, locking order, routing acknowledgement contexts and required database integration coverage.
- [x] Migration 011: one-time schedules, immutable schedule versions, schedule transition history and scheduled-occurrence routing acknowledgement.
- [x] Migration 012: continuous station operations, field-irrigation segments, operation history and real-time start/hot-swap acknowledgements.
- [x] Migration 013: explicit station safety profiles, idempotent device commands and immutable versioned station-local plans.
- [x] Migration 014: retired junction generations can be replaced; routing acknowledgements capture exact destination/previous junction IDs and status timestamps under the station lock. Stale snapshots are rejected, and an acknowledgement can be consumed by only one field segment.
- [x] Clean-database validation for migrations 011–014: 512/512 assertions across fourteen suites, including schedule/operation/command/plan tests, junction generation replacement and stale junction snapshot rejection.
- [x] Migration 015: separate station mains-power state from controller health and pump-relay state using a source-reading-backed projection; add immutable station safety-profile history and Owner/Manager configuration RPCs. PR #8 clean-database/merge-push CI passed 575/575 assertions across fifteen suites.
- [x] Migration 016: authenticated schedule lifecycle RPCs, immutable version changes, per-occurrence routing acknowledgement, trusted scheduler claims/holds and held-schedule recovery. PR #11 merged into `development` at merge commit `81bd536620391061fc46f9b00af0e6f1f253116b`; clean-database PR validation passed 612/612 assertions across sixteen suites on corrected PR head `bcc32963a611e5072d3acbc7f7401c69a85605d0` (run `52025986303`). The merge-triggered CI run on exact merge commit `81bd536620391061fc46f9b00af0e6f1f253116b` also passed 612/612 assertions across sixteen suites (run `52026170432`).
- [x] Migration 017: authenticated manual start/stop/pause/resume, field hot-swap and extension RPCs; atomic active-operation/schedule conflict resolution; deferred stop execution with immutable `not_before`; operation action idempotency and audit. A stop request remains distinct from confirmed physical stop. Extension choices are explicit: preserve upcoming schedules without extending, or prioritize the current operation with a user-supplied new time for every displaced schedule.
- [x] Migration 018: trusted device plan/command exchange, controller health and actuator evidence ingestion, schedule-claim consumption, physical-state reconciliation, power-loss interruption and per-operation automatic-recovery decisions. Controller command acknowledgement/output is not treated as independent proof of physical actuation; recovery requires fresh trusted evidence and respects per-session opt-out.
  - PR #12 was reviewed and merged into `development` at merge commit `beb6df31faee9b27a16425c95a909f5a4f68d213`. Clean-database CI passed **744/744 assertions across eighteen suites** on the exact feature-branch head `8d9560115946e479ac8a2ebb4b3126975039663c` (run `52089725289`) and on the exact merge commit (run `52090240214`). The complete migration chain 001–018 applied successfully to a clean database.
  - Schedule create/edit wrappers require explicit resolution when an active operation overlaps; database triggers prevent bypass through legacy RPCs. Deferred replacement stops remain scheduled even if the new schedule is later held, and the station stays occupied until trusted evidence confirms the stop.
  - Migrations 001–004 remain the only migrations applied to hosted Supabase development. Migrations 005–019 have not been applied.
- [x] Migration 019 (draft PR #13): shared farm-scoped operational alerts, immutable alert-event history, per-membership acknowledgements, recipient-only in-app inbox, personal category/channel preferences and quiet-hours settings. Operational fan-out is role-aware (Manager/Operator by default) and respects each recipient's in-app opt-out. Alerts are emitted from trusted operation/schedule history and confirmed mains-power transitions; command requests alone do not claim physical actuation. Schedule alerts are version-scoped; repeated source events are idempotent. Push/email delivery remains unconfigured and is not claimed.
  - Clean-database CI passed **812/812 assertions across nineteen suites** on feature-branch code head `24f2a4527545c856207167817262b18df077786d` (run `52093336235`). Migrations 001–019 applied successfully to a disposable empty database. A documentation-only follow-up is being validated on the current PR head.
- [ ] Keep migrations 005–019 unapplied until clean-database tests and review pass and the user explicitly authorizes application.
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
