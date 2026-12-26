# Smart Farm — logical entity relationship model (v1)

**Status:** Consolidated logical model for review; not approved as a migration specification.  
**Branch:** `development`  
**Companion documents:** [Schema design](schema-design.md), [Database foundation build plan](../docs/database-foundation-build-plan.md), [Irrigation scheduling specification](../docs/irrigation-scheduling-specification.md), [ADR-0010: Station scheduling and manual field routing](../docs/decisions/0010-station-scheduling-and-manual-field-routing.md).

This document is the single logical ER reference for the v1 operational model. It consolidates decisions recorded in the architecture decision log and removes superseded questions. It describes entities, ownership and relationships—not final SQL columns, enum values, indexes, RLS expressions or RPC signatures. Those are the next design stage.

The identity/tenancy foundation is merged through PR #3 and farm structure through PR #4. Hardware and telemetry migrations 008–009 are proposed in draft PR #5. Hosted development migration history is confirmed through 004; migrations 005–007 are merged but have not yet been applied there, and 008–009 are not merged or applied. This document does not replace or modify those migrations.

## 1. Modelling principles

1. **Farm is the tenant boundary.** Every farm-owned operational record is scoped to one farm. User identity comes from Supabase Auth; farm access comes from active membership and roles.
2. **Tenant relationships are enforced in the database.** Foreign-key relationships between farm-owned records must prevent cross-farm references, normally with composite `(farm_id, id)` keys.
3. **History is retained.** Membership periods, role assignments, field/station assignments, operational events and audit attribution are historical records, not disposable current-state fields.
4. **Plans, requests and physical evidence are different.** A schedule is a plan; a command is a request; controller telemetry is evidence; a station operation and its field segments record what actually happened.
5. **The station is the constrained pump resource.** A station can have only one pump operation at a time, regardless of which field is selected. Different stations may operate concurrently.
6. **One primary Pi controller per station in v1.** Optional subordinate devices/modules may report through that Pi. Multi-controller coordination is not part of v1.
7. **Sensors belong to devices.** Sensor readings are normalized to one row per measurement. Mains availability, relay state and controller connectivity/health are separate facts.
8. **Offline execution is designed for, not assumed.** Plans sent to a controller must be versioned, time-bounded and sufficiently self-contained for safe local execution and idempotent reconciliation.
9. **Manual routing is not remotely verified.** Junction indicators are user-reported status. Every relevant start requires a separate routing acknowledgement.
10. **No compatibility tables just to preserve the legacy implementation.** The app will be adapted to this model after the database design is approved.

## 2. Logical ER diagram

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : profile
    AUTH_USERS ||--o{ FARMS : creates
    AUTH_USERS ||--o{ FARM_MEMBERS : joins
    FARMS ||--o{ FARM_MEMBERS : has
    FARM_MEMBERS ||--|{ FARM_MEMBER_ROLES : holds
    AUTH_USERS ||--o| USER_PREFERENCES : configures
    FARMS ||--o{ FARM_INVITATIONS : invites

    FARMS ||--o{ FIELDS : owns
    FARMS ||--o{ PUMP_STATIONS : owns
    FIELDS ||--o{ FIELD_STATION_ASSIGNMENTS : assignment_history
    PUMP_STATIONS ||--o{ FIELD_STATION_ASSIGNMENTS : assignment_history
    AUTH_USERS o|--o{ FIELD_STATION_ASSIGNMENTS : changes

    FARMS ||--o{ DEVICES : owns
    PUMP_STATIONS ||--o{ DEVICES : hosts
    DEVICES o|--o{ DEVICES : parent_module
    DEVICES ||--o{ SENSORS : has
    DEVICES ||--o{ ACTUATORS : has
    SENSORS ||--o{ SENSOR_READINGS : produces
    FIELDS o|--o{ SENSORS : placement
    DEVICES ||--o| DEVICE_STATE : current_health
    ACTUATORS ||--o| ACTUATOR_STATE : current_state

    FARMS ||--o{ IRRIGATION_SCHEDULES : owns
    FIELDS ||--o{ IRRIGATION_SCHEDULES : targets
    PUMP_STATIONS ||--o{ IRRIGATION_SCHEDULES : reserves
    AUTH_USERS ||--o{ IRRIGATION_SCHEDULES : creates

    PUMP_STATIONS ||--o{ STATION_OPERATIONS : operates
    STATION_OPERATIONS ||--|{ FIELD_IRRIGATION_SEGMENTS : contains
    FIELDS ||--o{ FIELD_IRRIGATION_SEGMENTS : receives
    IRRIGATION_SCHEDULES o|--o{ FIELD_IRRIGATION_SEGMENTS : planned_source
    AUTH_USERS o|--o{ STATION_OPERATIONS : initiates
    AUTH_USERS o|--o{ FIELD_IRRIGATION_SEGMENTS : attributes

    PUMP_STATIONS ||--o{ STATION_FIELD_JUNCTIONS : serves
    FIELDS ||--o{ STATION_FIELD_JUNCTIONS : connects
    STATION_FIELD_JUNCTIONS ||--o{ JUNCTION_STATUS_HISTORY : history
    AUTH_USERS o|--o{ JUNCTION_STATUS_HISTORY : reports
    IRRIGATION_SCHEDULES o|--o{ ROUTING_ACKNOWLEDGEMENTS : schedule_ack
    DEVICE_COMMANDS o|--o{ ROUTING_ACKNOWLEDGEMENTS : manual_request_ack
    AUTH_USERS ||--o{ ROUTING_ACKNOWLEDGEMENTS : acknowledges

    DEVICES ||--o{ DEVICE_COMMANDS : receives
    ACTUATORS o|--o{ DEVICE_COMMANDS : target
    AUTH_USERS o|--o{ DEVICE_COMMANDS : requests
    DEVICES ||--o{ DEVICE_PLANS : receives
    DEVICE_PLANS ||--|{ DEVICE_PLAN_ITEMS : contains

    FARMS ||--o{ ALERT_RULES : configures
    FARMS ||--o{ ALERTS : owns
    ALERT_RULES o|--o{ ALERTS : triggers
    PUMP_STATIONS o|--o{ ALERTS : concerns
    DEVICES o|--o{ ALERTS : concerns
    FIELDS o|--o{ ALERTS : concerns
    ALERTS ||--o{ ALERT_ACKNOWLEDGEMENTS : acknowledged_by
    AUTH_USERS ||--o{ ALERT_ACKNOWLEDGEMENTS : acknowledges

    FARMS ||--o{ NOTIFICATIONS : scopes
    AUTH_USERS ||--o{ NOTIFICATIONS : receives
    ALERTS o|--o{ NOTIFICATIONS : may_trigger
    NOTIFICATIONS ||--o{ NOTIFICATION_DELIVERIES : delivery_attempts
    AUTH_USERS ||--o| USER_NOTIFICATION_PREFERENCES : configures

    FARMS ||--o{ AUDIT_LOG : records
    AUTH_USERS o|--o{ AUDIT_LOG : user_actor
    DEVICES o|--o{ AUDIT_LOG : device_actor
```

**Diagram conventions:** `AUTH_USERS` represents Supabase `auth.users`; it is not a new application table. `o|` means optional one, `||` means exactly one, and `o{` / `|{` mean zero-or-many / one-or-many. The diagram is conceptual; checks, composite keys and conditional relationships are described below.

## 3. Identity, membership and tenant access

| Entity | Responsibility | Key relationship / rule |
|---|---|---|
| `profiles` | App-facing profile | One-to-one with `auth.users`; stores profile data and private avatar object path |
| `farms` | Tenant / agricultural operation | Created-by attribution is not an authorization mechanism; has timezone and lifecycle state |
| `farm_members` | One membership period for a user in a farm | Effective-dated; only one active period for a given farm/user pair; rejoining creates a new period |
| `farm_member_roles` | Additive, effective-dated role assignments within a membership | Supports Owner, Manager, Operator and Viewer; preserves who assigned/ended each role |
| `farm_invitations` | Invitation lifecycle | Already part of the identity foundation; pending invitations grant no access |
| `user_preferences` | Personal UI/display preferences | One row per user; must not hold farm-wide safety configuration |
| `user_notification_preferences` | Personal notification controls | Category/channel opt-in/out, quiet hours and Do Not Disturb; cannot hide shared farm alerts |

### Membership and role rules

- A user may belong to multiple farms, and a farm may have multiple members.
- A member may hold multiple roles simultaneously. Manager inherits Operator permissions and operational notification eligibility. Owner is distinct and does not automatically imply routine Operator permissions unless the same membership also has Manager.
- Owner, Manager, Operator and Viewer permissions are enforced by RLS and trusted operations, not only by the UI.
- A farm must always have at least one Owner. Ownership transfer to an existing active member is atomic; the transferring Owner loses the Owner role as part of the same transaction.
- Membership departure ends access immediately but preserves the membership/role history and original attribution on authored records.
- Invitation token generation, acceptance, expiry and notification behaviour are governed by the identity foundation and its decisions; do not duplicate invitation lifecycle tables.

## 4. Farm structure and field/station assignment

| Entity | Responsibility | Key relationship / rule |
|---|---|---|
| `fields` | Farm parcels and current crop information | Current crop only in v1; no direct current-station pointer |
| `pump_stations` | Pump installation and constrained operating resource | One pump operation at a time; can serve multiple fields |
| `field_station_assignments` | Effective-dated usual or temporary field/station assignment history | Authoritative source for current and historical assignments |
| `station_field_junctions` | Junction relationship and latest user-reported indicator | One station/field pair; status is ON/OFF/unknown, never physical verification |
| `junction_status_history` | History of indicator changes | Actor, timestamp, old/new reported state and reason |

### Assignment and active-field modelling

- `field_station_assignments` is the sole authoritative relationship for usual and temporary station assignments. A field may have at most one current usual assignment and at most one current temporary assignment. A current temporary assignment overrides the usual assignment for operational selection; ending the temporary period restores the still-current usual assignment. Either assignment may be absent.
- Assignment changes close/open effective-dated rows transactionally. Do not maintain a writable `fields.station_id` pointer as a second source of truth. Assignment history is not irrigation history: it records which station was assigned; field-irrigation segments record which station actually irrigated the field.
- Do not maintain a writable `pump_stations.active_field_id`. The active target is derived from the open field-irrigation segment within the station's open operation. A cached projection is an implementation optimization only if measured need justifies it and it can be updated atomically and reconciled.
- All field/station links must be tenant-consistent. A field may have no usual assignment; a station may serve many fields.
- One station/field junction indicator may be ON at a time for a station. Changing one to ON requires explicit confirmation and records the other indicators as OFF. This remains a user-maintained indicator, not proof of physical valve/junction position.
- Current crop is stored on the field. Crop-season history is deferred.

## 5. Devices, sensors and actuators

| Entity | Responsibility | Key relationship / rule |
|---|---|---|
| `devices` | Physical controller or subordinate module identity | Belongs to one farm and station; optional parent device for subordinate modules |
| `sensors` | Measurement-source catalogue | Belongs to a device; optional field placement metadata |
| `actuators` | Controllable physical output, such as pump relay | Belongs to a device; actuator is not a sensor |
| `sensor_readings` | Append-only measurement history | One row per sensor measurement; device time and server receipt time are distinct |
| `device_state` | Current connectivity/health snapshot | Stale or missing heartbeat means unknown/offline, not healthy |
| `actuator_state` | Latest desired/commanded and controller-reported actuator state | Does not establish mains availability or prove successful physical operation |

### Hardware model

- One primary Raspberry Pi controller/gateway per station in v1. Optional ESP32 or other subordinate modules may attach to it. Multi-controller irrigation coordination is deferred.
- Sensors belong to the device they physically connect to. Station context comes through the device. Optional field placement describes where the sensor is installed; moving a sensor must not rewrite old readings. Add sensor-placement history only if a real requirement emerges.
- Sensor readings are normalized: one row per measurement. A reading belongs to a sensor, not directly to a mutable field assignment.
- The pump relay is an actuator. Incoming mains availability is measured independently by a mains-presence sensor. UPS/battery health is separately observable.
- Keep three facts distinct: incoming mains availability; relay desired/commanded versus controller-reported state; and Pi/device connectivity and health. Never infer one from another or treat stale telemetry as current evidence.
- Device credentials must be stored securely and never exposed to mobile clients.

## 6. Irrigation planning and actual operations

| Entity | Responsibility | Key relationship / rule |
|---|---|---|
| `irrigation_schedules` | One-time planned irrigation operation | Belongs to one farm, station and target field; includes per-session power-loss auto-restart choice |
| `station_operations` | One continuous actual pump operation | One station; actual start/stop and controller evidence; may contain sequential field segments |
| `field_irrigation_segments` | Actual interval for one field within a station operation | Records actual field target, start/end, actor/source, reason and optional schedule |
| `routing_acknowledgements` | Explicit confirmation of manual routing for a specific start | Linked to a schedule or a manual start request; never inferred from junction indicator |
| `device_commands` | Durable request to a device/actuator | Idempotent, attributable, expiring and tracked through delivery/acknowledgement/outcome |
| `device_plans` | Versioned plan delivered to a controller | Device-specific, time-bounded and revocable |
| `device_plan_items` | Immutable instructions within a device plan | Contains enough snapshot data for local execution; not merely a live link to a mutable schedule |

### Schedule scope in v1

- V1 schedules are one-time schedules. Reusable templates and recurrence are deferred; the inspected current app workflow and historical data did not establish a real recurrence requirement.
- A schedule is tied to one station and one field. Station-level overlap is checked across all fields served by that station. Different stations may operate concurrently.
- Exact back-to-back intervals are allowed: one interval ending at the next interval's start is not a conflict.
- Schedule creation, replacement and conflict resolution must be transactional and safe under concurrent requests.
- A due schedule without its required routing acknowledgement is held for explicit intervention. Recovery is an explicit Start now, Reschedule or Cancel decision; there is no automatic catch-up.
- Automatic scheduled start requires a fresh acknowledgement for that scheduled occurrence. A stored junction indicator, even if ON, never substitutes for the acknowledgement.
- Power-loss auto-restart is chosen per manual run or schedule/session. It is not a station-level preference. A manual pause must never auto-restart.

### Station operation and field segments

- A station operation represents continuous pump runtime at one station. It begins and ends only according to actual controller evidence/outcome, not merely because a cloud command was written.
- A station operation contains one or more sequential field-irrigation segments. A real-time field switch closes the previous segment and opens the next while the parent station operation remains open if the pump continues running.
- The station can have at most one active operation and one active field segment at a time.
- A scheduled operation is a separate pump operation, not a future hot-swap. Hot-swapping is real-time only.
- Preserve planned schedule duration, actual pump runtime and each field's actual irrigation interval as separate measurements.
- Early stop, extension, pause/resume, power-loss recovery and schedule displacement must follow the accepted irrigation specification and be attributable to the initiating actor and reason.

### Routing acknowledgement relationship

A routing acknowledgement applies to a particular scheduled occurrence or a particular manual start request. It is not a permanent approval of a station/field pair. The eventual schema should use explicit, tenant-consistent references and a constraint ensuring exactly one applicable target (scheduled item or manual command/request). The acknowledgement records the target field, actor and time. The manual command/request is created before actuation, so acknowledgement can precede the actual station operation.

## 7. Alerts, acknowledgements and notifications

| Entity | Responsibility | Key relationship / rule |
|---|---|---|
| `alert_rules` | Validated conditions that may create an alert occurrence | Bounded system-defined rule types with farm-configurable thresholds, enablement and optional station/sensor scope |
| `alerts` | Shared farm-scoped incident occurrence | Open/resolved lifecycle, category, severity, source and deduplication identity |
| `alert_acknowledgements` | Per-member acknowledgement of a shared alert | Unique alert/member pair; does not resolve the incident |
| `notifications` | Recipient-specific inbox item | One recipient; may reference an alert or a non-alert event; records recipient-selection reason |
| `notification_deliveries` | Per-channel delivery attempts/outcomes | Retry/idempotency and provider metadata; delivery is not acknowledgement |
| `user_notification_preferences` | Per-user category/channel controls | Quiet hours, Do Not Disturb and explicit opt-in/out |

### Alert and notification rules

- An alert is a shared farm incident visible to every member authorized to view farm alerts, regardless of personal notification preferences.
- Each member acknowledges independently. One member's acknowledgement never acknowledges the alert for another member.
- Incident resolution is separate from acknowledgement.
- Notification recipient eligibility is separate from alert visibility. Delivery does not acknowledge an alert, and acknowledgement does not resolve it.
- Role-based notification eligibility is additive: Operators receive operational notifications; Managers inherit Operator notifications plus relevant management notifications; Owners receive ownership-specific critical/administrative notifications and routine operational notifications only if also Managers; Viewers receive individually targeted/relevant notifications rather than the general operational stream.
- Explicit personal targeting may add a recipient. Personal opt-out can suppress that member's notification without affecting other members or the shared alert.
- Quiet mode suppresses configured external interruptions but does not hide an otherwise eligible in-app inbox item. Explicit category opt-out may suppress that category for that user. Critical notifications do not bypass explicit user preferences or quiet hours.
- V1 alert rules use a bounded set of system-defined conditions already represented by the app (for example power availability, water pressure, wind and rain), plus essential controller/irrigation faults. Farms can configure supported thresholds and enablement; there is no general-purpose user-defined rule builder in v1.
- Do not create notifications for every raw sensor measurement. Generate them from validated/deduplicated alert or administrative occurrences, with persistence thresholds and rate limits.

## 8. Audit, retention and lifecycle

| Entity / concept | Responsibility | Key relationship / rule |
|---|---|---|
| `audit_log` | Attributable history of important user, device and system actions | Farm-scoped where applicable; actor identity retained |
| Account lifecycle | Deactivation versus permanent deletion | Deactivation blocks access but preserves attribution; ownership must be transferred first |
| Farm lifecycle | Archive versus permanent deletion | Archive is read-only; permanent deletion is separate, delayed, confirmed and exportable |
| Retention policies | Category-specific platform-managed retention | Raw telemetry, aggregates, operational history, audit and temporary sync data have distinct policies |

- Membership departure does not delete authored operational records or rewrite actor attribution.
- Archived farms retain data and become read-only for authorized members.
- Before farm archive/deletion, active irrigation, pending commands and locally cached/offline controller plans must be safely stopped, revoked or reconciled.
- Raw sensor readings have configurable retention. Useful hourly/daily aggregates may be retained longer, but exact durations and aggregation intervals remain open until sampling rates and growth are understood.
- Irrigation history, membership history and audit records receive protected long-term retention by default. Diagnostic and temporary synchronization data have separate cleanup rules.
- Cleanup must be tenant-scoped, previewable, idempotent and audited. Legal erasure, backup expiry and legal holds require a separate policy.
- Platform administration is a separate security domain, not a fifth farm role. Platform identities, support access and maintenance execution need a separate security/retention design; platform administrators are not automatically farm members and do not receive unrestricted farm-content access.

## 9. Explicit v1 deferrals and exclusions

| Item | v1 treatment |
|---|---|
| Schedule templates and recurrence | Deferred; one-time schedules only |
| Crop-season history | Deferred; current crop only |
| User-facing historical sensor export | Deferred |
| Camera/snapshot workflows | Deferred |
| Sensor aggregates | Design retention compatibility now; implement after sample rates and useful buckets are known |
| Fertilization/application log | Deferred until the core farm, telemetry and irrigation foundation is working; no v1 table |
| Platform break-glass support workflow | Separate security design; not a farm role |
| Hardware protocol and Pi implementation | Deferred; logical device/command/plan model only |
| Physical hydraulic/electrical safety validation | Must precede real hardware operation |
| Permanent account/farm deletion | Separate lifecycle workflows; normal closure is deactivation/archive |

## 10. Technical design items before SQL

These are implementation details, not unresolved product decisions:

1. Finalize exact keys and temporal constraints for membership episodes and additive role history, including one active membership per farm/user and at least one active Owner.
2. Implement the confirmed assignment rule: at most one active usual and one active temporary assignment per field; an active temporary assignment takes precedence, then the usual assignment applies when the temporary period ends. Define temporal overlap constraints and transaction semantics.
3. Define command, schedule and routing-acknowledgement references so every acknowledgement is tied to exactly one valid start intent and cannot be reused.
4. Define the transaction/locking strategy for station-level schedule conflicts, active operations, segment switches and manual extensions.
5. Define authoritative versus projected current state for station operation, actuator and device health; ensure projections can be reconciled from controller evidence.
6. Define immutable device-plan item snapshots, cancellation/version semantics, local expiry and safe offline stop limits.
7. Define exact alert-rule columns/default thresholds, validation, deduplication and rate limiting for the bounded system-defined v1 rule types; keep personal UI preferences separate from farm-level rule configuration.
8. Define the exact RLS policies, trusted RPC/Edge Function boundaries, device authentication and idempotency contracts.
9. Define notification recipient selection, suppression and delivery state transitions in enough detail to test independently.
10. Define retention categories and legal-erasure/backup handling before production.

## 11. Review and implementation sequence

1. Review this logical entity model and the aligned column-level schema together.
2. Resolve remaining technical details: temporal assignment constraints, station timeline locking, command/acknowledgement references and controller reconciliation.
3. Review the RLS/permission matrix and trusted operations against the identity foundation.
4. Write migrations only after the logical and column-level designs are approved.
5. Validate migrations, RLS, RPCs and operational invariants in the separate development Supabase project using synthetic data.
6. Adapt the existing app incrementally to the approved schema. Do not connect the legacy app to partially implemented operational tables or preserve unsafe legacy write paths.
