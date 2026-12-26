# Smart Farm — proposed entity relationship diagram (v1)

**Status:** First ER review draft — not approved for migrations.  
**Branch:** `development`  
**Companion documents:** [Schema design](../database/schema-design.md), [Irrigation state machine](../docs/irrigation-state-machine.md), [Legacy database audit](database-audit.md).

This diagram translates the current requirements into entities and relationships. It is intentionally a logical model: exact column types, indexes, policies, enums and some optional tables still need review.

## 1. Design rules

1. A farm is the tenant boundary. Operational records belong to a farm, not directly to an individual user.
2. A user can belong to multiple farms; each farm can have multiple users.
3. Tenant-owned relationships must use composite foreign keys such as `(farm_id, field_id)` so a record cannot accidentally reference another farm's data.
4. A field has at most one usual station assignment; a station can serve many fields. The active irrigation field is separate.
5. Schedules are plans. Events represent actual irrigation runs. Commands are requests to hardware. Reported station state is evidence of physical state. These must not be conflated.
6. Each pump station has one primary Raspberry Pi controller/gateway in the working architecture. It is the local operational authority and cloud synchronization point for that station.
7. Additional ESP32 or other modules may act as subordinate sensor/communications nodes. They report to the Pi by default; direct-to-cloud devices are optional exceptions, not the default architecture.
8. Sensors belong to devices. Their station association is explicit through the device/station relationship; sensor readings are normalized: one row per measurement.
9. Pump relay actuation and mains-power monitoring are separate concepts. Relay commanded/reported state is not evidence that mains power is available.
10. Offline plans are versioned instructions stored and enforced locally by the Pi. Device-originated events are reconciled idempotently after reconnect.
11. The diagram does not assume hardware has been purchased or connected. Device and offline tables are designed now but can remain unused until hardware exists.

## 2. Core entity relationship diagram

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "has profile"
    AUTH_USERS ||--o{ FARM_MEMBERS : "joins"
    FARMS ||--o{ FARM_MEMBERS : "has members"
    FARM_MEMBERS ||--|{ FARM_MEMBER_ROLES : "holds role assignments"
    AUTH_USERS ||--o{ FARMS : "creates"
    AUTH_USERS ||--o| USER_PREFERENCES : "has preferences"

    FARMS ||--o{ FIELDS : owns
    FARMS ||--o{ PUMP_STATIONS : owns
    PUMP_STATIONS o|--o{ FIELDS : "usual assignment"
    FIELDS o|--o{ PUMP_STATIONS : "active field"

    FARMS ||--o{ DEVICES : owns
    PUMP_STATIONS ||--o{ DEVICES : hosts
    DEVICES o|--o{ DEVICES : "parent / subordinate module"
    DEVICES ||--o{ SENSORS : has
    DEVICES ||--o{ ACTUATORS : controls
    FARMS ||--o{ SENSORS : owns
    FIELDS o|--o{ SENSORS : "optional placement"

    SENSORS ||--o{ SENSOR_READINGS : produces
    FARMS ||--o{ SENSOR_READINGS : scopes

    FARMS ||--o{ IRRIGATION_SCHEDULES : owns
    FIELDS ||--o{ IRRIGATION_SCHEDULES : targets
    PUMP_STATIONS ||--o{ IRRIGATION_SCHEDULES : uses
    AUTH_USERS ||--o{ IRRIGATION_SCHEDULES : creates

    PUMP_STATIONS ||--o{ STATION_OPERATIONS : operates
    FARMS ||--o{ STATION_OPERATIONS : scopes
    DEVICES o|--o{ STATION_OPERATIONS : reports
    AUTH_USERS o|--o{ STATION_OPERATIONS : initiates
    STATION_OPERATIONS ||--|{ FIELD_IRRIGATION_SEGMENTS : contains
    FIELDS ||--o{ FIELD_IRRIGATION_SEGMENTS : irrigated
    IRRIGATION_SCHEDULES o|--o{ FIELD_IRRIGATION_SEGMENTS : authorizes
    AUTH_USERS o|--o{ FIELD_IRRIGATION_SEGMENTS : confirms

    PUMP_STATIONS ||--o{ STATION_FIELD_JUNCTIONS : serves
    FIELDS ||--o{ STATION_FIELD_JUNCTIONS : connected
    STATION_FIELD_JUNCTIONS ||--o{ JUNCTION_STATUS_HISTORY : history
    AUTH_USERS ||--o{ JUNCTION_STATUS_HISTORY : reports
    PUMP_STATIONS ||--o{ ROUTING_ACKNOWLEDGEMENTS : routing
    FIELDS ||--o{ ROUTING_ACKNOWLEDGEMENTS : target
    IRRIGATION_SCHEDULES o|--o{ ROUTING_ACKNOWLEDGEMENTS : scheduled
    AUTH_USERS ||--o{ ROUTING_ACKNOWLEDGEMENTS : acknowledges

    ACTUATORS ||--o{ DEVICE_COMMANDS : target
    DEVICES ||--o{ DEVICE_COMMANDS : receives
    PUMP_STATIONS ||--o{ DEVICE_COMMANDS : targets
    AUTH_USERS o|--o{ DEVICE_COMMANDS : requests

    DEVICES ||--o{ DEVICE_PLANS : receives
    DEVICE_PLANS ||--|{ DEVICE_PLAN_ITEMS : contains
    IRRIGATION_SCHEDULES o|--o{ DEVICE_PLAN_ITEMS : snapshots

    PUMP_STATIONS ||--o| STATION_STATE : "has current state"
    DEVICES ||--o| DEVICE_STATE : "has current state"

    FARMS ||--o{ ALERTS : owns
    ALERTS ||--o{ ALERT_ACKNOWLEDGEMENTS : "has per-member acknowledgements"
    AUTH_USERS ||--o{ ALERT_ACKNOWLEDGEMENTS : acknowledges
    FARMS ||--o{ NOTIFICATIONS : scopes
    AUTH_USERS ||--o{ NOTIFICATIONS : receives
    ALERTS o|--o{ NOTIFICATIONS : "may trigger"
    NOTIFICATIONS ||--o{ NOTIFICATION_DELIVERIES : "has channel attempts"
    AUTH_USERS ||--o| USER_NOTIFICATION_PREFERENCES : configures
    PUMP_STATIONS o|--o{ ALERTS : concerns
    DEVICES o|--o{ ALERTS : concerns
    FIELDS o|--o{ ALERTS : concerns

    FARMS ||--o{ AUDIT_LOG : records
    AUTH_USERS o|--o{ AUDIT_LOG : acts
    DEVICES o|--o{ AUDIT_LOG : acts

    FARMS ||--o{ FERTILIZATION_LOG : owns
    FIELDS ||--o{ FERTILIZATION_LOG : receives
    AUTH_USERS o|--o{ FERTILIZATION_LOG : applies
```

**Reading the diagram:** `o|` means optional one, `||` means exactly one, and `o{` / `|{` represent zero-or-many / one-or-many. The farm/user identity tables refer to Supabase Auth; `AUTH_USERS` is conceptual and is not a new application table.

## 3. Entity responsibilities

### Identity and tenant access

| Entity | Responsibility | Important relationship / rule |
|---|---|---|
| `profiles` | App-facing user profile | One-to-one with `auth.users`; identity remains with Supabase Auth |
| `farms` | Tenant / agricultural operation | Created by a user, but creator is not automatically the authorization mechanism |
| `farm_members` | Membership lifecycle within a farm | User/farm relationship; membership history and effective dates are retained |
| `farm_member_roles` | Additive role assignments within one membership | One or more roles per membership; retain effective dates and assignment actor; supports Owner + Manager |
| `user_preferences` | Personal UI/display preferences | One row per user; notification controls live separately in `user_notification_preferences` |
| `user_notification_preferences` | Personal notification opt-in/out and quiet-mode settings | One row per user; never controls another member's eligibility or farm-wide alert visibility |

Role assignments are separate from membership identity. The conceptual `farm_member_roles` relation supports multiple simultaneous responsibilities (for example Owner + Manager) and preserves role-change history. Exact keys, rejoining/membership-episode representation and temporal constraints remain for schema review.

### Farm structure and equipment

| Entity | Responsibility | Important relationship / rule |
|---|---|---|
| `fields` | Farm parcels and current crop information | Optional usual `station_id`; current crop only in v1 |
| `pump_stations` | Pump/irrigation installation | Can serve multiple fields; only one active field at a time in the current model |
| `devices` | Authenticated physical controller/module identity | Belongs to one farm and station; one primary Pi per station in the working v1 model, with optional subordinate ESP32/other modules |
| `sensors` | Catalogue of measurement sources | Belongs to a device; field placement is optional metadata, while station context comes through the device |
| `actuators` | Physical outputs such as the mains pump relay | Belongs to a device and station; commanded state and reported state are distinct from mains-power telemetry |
| `sensor_readings` | Append-only measurement history | One row per sensor measurement; device time and server receipt time are distinct |
| `station_state` | Current desired/reported operational state for a station | One current row per station; distinguish desired from physically reported state |
| `device_state` | Current device connectivity/health snapshot | One current row per device; stale/missing heartbeat means unknown/offline, not healthy |

### Irrigation operations

| Entity | Responsibility | Important relationship / rule |
|---|---|---|
| `irrigation_schedules` | Planned operation | Farm, field and station must agree; lifecycle is independent from event state; stores the per-session power-loss auto-restart choice |
| `station_operations` | One continuous pump operation at a station | May contain multiple sequential field-irrigation segments if the operator performs a real-time hot-swap; closes only when the pump actually stops |
| `field_irrigation_segments` | Actual interval during which one field is the target of a station operation | Each segment belongs to one station operation, field and station; retains its own schedule/session association, actor, timestamps and switch reason |
| `station_field_junctions` | Manual junction connection and latest user-reported indicator | Mutually exclusive reported ON/OFF/unknown state per station; never hardware verification or a controllable actuator |
| `junction_status_history` | Audit history of reported indicator changes | Records actor, timestamp, old/new reported state and reason |
| `routing_acknowledgements` | Explicit acknowledgement of a manual routing reminder | Tied to station, target field and schedule occurrence or real-time operation; never inferred from the junction indicator |
| `device_commands` | Durable request to start/stop or perform another approved action | Idempotency key, version, expiry, actor, delivery/ack/completion/failure timestamps |
| `device_plans` | Versioned plan delivered to a controller for offline use | Device-specific, versioned and time-bounded |
| `device_plan_items` | Schedule snapshot/instruction included in a delivered plan | Must contain enough immutable instruction data for local execution; not just a live FK to a mutable schedule |

### Safety, audit and agriculture

| Entity | Responsibility | Important relationship / rule |
|---|---|---|
| `alerts` | Farm-scoped alert occurrence | Shared incident record for power loss, offline device, stale telemetry, unconfirmed stop, etc.; incident resolution is separate from individual acknowledgement |
| `alert_acknowledgements` | Per-member acknowledgement of a shared alert | Unique `(alert_id, user_id)`; records who acknowledged and when; one member's acknowledgement never marks it acknowledged for others |
| `audit_log` | Attributable history of important user/device/system actions | Actor can be a user, device or system; keep farm scope |
| `fertilization_log` | Application history for a field | Farm-owned; user attribution optional for device/imported records |

## 4. Important relationship details

### 4.1 Users and farms

`auth.users` → `farm_members` ← `farms` is a many-to-many relationship. A person can operate several farms, and a farm can have an owner plus multiple managers, agronomists and workers.

Do not store a single `user_id` as the owner of every farm record. Membership is the access boundary. Role names and the permission matrix need a separate review before RLS policies are finalized.

### 4.2 Fields and stations

Two separate relationships exist:

- `fields.station_id`: the field's usual/assigned station (nullable). One station may be assigned to many fields.
- `pump_stations.active_field_id`: the field currently being irrigated (nullable). A station can have at most one active field.

Both relationships must be constrained to the same `farm_id`. The active field must be updated atomically with the event/command lifecycle. The circular relationship can be created with a deferred/second migration constraint if needed.

### 4.3 Schedule, event, command and physical state

These are deliberately separate:

- A schedule says **what should happen and when**.
- An event says **what irrigation run actually happened**.
- A command says **what action was requested of a device** and whether it was delivered/acknowledged/completed.
- Station state says **what the controller last reported**, alongside the desired state and the time/quality of that report.

A database write or queued command must never be presented as proof that a pump physically started or stopped. Manual junction indicators are user-reported status only, not hardware verification. Every start, schedule and hot-swap has a separate routing acknowledgement; a scheduled occurrence without acknowledgement is held and cannot start automatically.

### 4.4 Offline execution and reconciliation

A device plan is a versioned snapshot delivered before disconnection. Its items need immutable start/stop details, expiry, schedule version and local safety limits. The controller stores and enforces these locally.

On reconnect, device events and telemetry are uploaded with stable identifiers so retries do not duplicate events. The server reconciles actual device activity against current schedules and cancellation versions before sending new commands.

### 4.5 Station controller, modules and sensor placement

The working architecture assigns one primary Raspberry Pi to each pump station. The Pi is the local station authority: it collects data from attached modules, executes cached irrigation plans, buffers events/readings and synchronizes with the cloud. ESP32 or other modules may be associated with the Pi as subordinate devices, especially where sensor placement or wiring makes a direct Pi connection impractical. The default data path is module → Pi → cloud; direct-to-cloud connectivity is an optional future exception.

Every sensor belongs to a device (the Pi itself or a subordinate module). A sensor reading belongs to that sensor, not directly to a mutable field assignment. Station context is obtained through the owning device; optional field placement identifies where a sensor is installed. If a sensor is moved, old readings must retain their original meaning. If historical placement becomes important, add an explicit sensor-placement history table rather than rewriting old readings.

The pump relay is modelled as an actuator, not as a sensor. Mains availability is measured independently (for example, by a mains-presence sensor connected to the Pi or a monitoring module). Relay commanded/reported state and incoming mains availability must never be conflated. The Pi's UPS/battery status should also be observable so low backup capacity and controlled shutdown can be handled.

## 5. Deferred / optional entities

These are not included in the core diagram because their v1 scope is not yet confirmed:

| Entity | Why deferred | What must be decided |
|---|---|---|
| `irrigation_schedule_templates` | Legacy schema had template fields, but actual app workflow needs a final review | Are templates user-facing and reusable? Who owns them: farm or member? |
| `irrigation_recurrence_rules` | Legacy rows show `repeat = none`; full recurrence behaviour not yet proven | Which recurrence patterns and exceptions are required? |
| `alert_rules` | Alert occurrences are required, but configurable thresholds need a separate design | Which rules are user-configurable and which are safety defaults? |
| `notifications` | Recipient-specific inbox/notification item | One recipient per record; may reference an alert or represent another event; retain recipient-selection reason |
| `notification_deliveries` | Per-channel delivery attempts and outcomes | Separate from alert acknowledgement; retry/idempotency and provider metadata |
| `user_notification_preferences` | Personal notification controls | Per-user category/channel opt-in/out, quiet hours and Do Not Disturb; never farm-wide |
| `sensor_reading_aggregates` | Premature before sample rates and retention are known | Aggregation intervals and raw-data retention |
| `snapshots` | Camera workflow is not part of current v1 scope | Capture sources, retention and storage |
| `crop_seasons` | User confirmed current crop only for v1 | Season history and rotation workflow |
| `farm_invitations` | Membership model is required now; invitation UX can be phased | Invite token lifecycle and expiry |

Deferring a table does not mean silently removing a legacy feature. In particular, templates and recurrence must be checked against the actual app before the final v1 scope is approved.

## 6. Questions for ER review

These are the decisions that affect the final table structure:

1. **Station/device cardinality — working direction agreed:** one primary Pi controller per station, with optional additional subordinate devices/modules for inexpensive future flexibility. No multi-controller irrigation coordination in v1.
2. **Sensor attachment — working direction agreed:** sensors belong to a device. A sensor can be connected directly to the Pi or to an ESP32/other module that reports to the Pi. No standalone station-level sensor entity is needed.
3. **Auto-restart policy — CONFIRMED:** the user chooses separately when manually starting irrigation or creating a schedule whether that particular session may automatically restart after a power-loss interruption. No station-level default or inheritance. Manual pause is distinct and never triggers automatic restart.
4. **Alert acknowledgement — CONFIRMED:** alerts are shared farm-wide incidents, but acknowledgement is per member. Store acknowledgements separately (e.g. `alert_acknowledgements` with one row per alert/member). Resolving the underlying incident is a separate action/state from acknowledging it.
5. **Schedule templates and recurrence:** are these important for v1, or can we first preserve one-time schedules and add templates/recurrence after their existing workflow is verified?
6. **Field/station assignment history:** do we need to know which station was assigned to a field historically, or is only the current usual assignment sufficient for v1?

## 7. Security and implementation notes

- Every tenant-owned entity must include `farm_id` and use composite tenant-aware FKs for parent relationships.
- RLS must enforce membership on every tenant-owned table. A member's role controls sensitive operations; membership alone does not grant pump-control permissions.
- Device credentials must never be exposed to app clients or stored in plaintext.
- Device ingestion must authenticate each device and bind it to its farm/station.
- Realtime subscriptions must be tenant-scoped and tested with two farms and multiple members.
- Commands and state transitions must be idempotent and transactional where appropriate.
- Retention for telemetry, cron history, alerts and audit records must be specified before production.
- No migration, live database modification or hardware command implementation is included in this ER draft.

## 8. Review sequence

1. Resolve the remaining ER questions in section 6.
2. Review role/permission matrix and farm-level RLS access.
3. Review the irrigation tables against every transition in the state-machine specification.
4. Freeze the v1 entity list and constraints.
5. Only then write clean, ordered Supabase migrations and seed synthetic data in the separate development project.


## 9. Confirmed decisions added during ER review

This section supersedes conflicting open questions above and must be reflected in the final logical model before migrations.

### 9.1 Membership, roles and invitations

- Model membership as effective-dated history, not a permanently unique disposable `(farm_id, user_id)` row. Preserve role and membership start/end dates; only an active membership grants access. Support multiple historical periods for the same user/farm pair, with at most one active period.
- Roles are Owner, Manager, Operator and Viewer, scoped to each farm. Operator can operate irrigation but cannot administer/delete assets; Viewer is read-only. Enforce permissions in RLS/trusted operations.
- A farm must always have at least one Owner. Ownership transfer to an existing member is atomic.
- Owners and Managers may invite by email with a proposed role. The invitee must authenticate and explicitly accept. Pending invitations grant no access; invitations expire and can be revoked.
- Member departure ends farm access immediately but preserves the user's account, membership history, role/effective dates and every authored operational/audit record with original attribution. No cascading deletion or anonymous reassignment.

### 9.2 Field/station assignment history

Add `field_station_assignments` to the logical model. It records farm, field, station, usual/temporary assignment type, effective start/end timestamps and the actor making the change. Assignment changes are transactional and tenant-scoped.

This is not a substitute for `irrigation_events`: assignment history records which station was assigned to a field; irrigation events record which station actually irrigated it and when. Both histories are required.

### 9.3 Independent account and farm lifecycles

- Account closure defaults to **deactivation**: block sign-in/access while preserving identity and historical attribution. Transfer all farm ownership before deactivation. Permanent account deletion is separate and subject to applicable privacy/legal-erasure requirements.
- Farm closure defaults to **archiving**: retain farm data and allow authorized read-only access. Permanent farm deletion is separate, delayed, explicitly confirmed, preceded by an export opportunity and cancellable during a recovery period.
- Before farm archival/deletion, safely stop or reconcile active irrigation, pending commands and locally cached/offline controller plans. Never leave a controller executing stale instructions because cloud records were removed.
- Account and farm lifecycles are independent; neither may cascade-delete the other or affect unrelated farms.
- Permanent deletion requires tenant-scoped handling and an explicit policy for backups, telemetry, audit records and legally required retention.

### 9.4 Schedule templates and recurrence

Preserve reusable schedule templates and existing recurrence functionality in v1 where supported by the legacy app. Keep one-time schedules. Inspect the legacy implementation to identify real recurrence behaviour; do not design a more elaborate recurrence engine without evidence of need.

## 10. Additional confirmed decisions: roles, lifecycle and platform administration

This section supersedes any earlier open questions above where they conflict.

### 10.1 Farm roles and ownership

The v1 roles are Owner, Manager, Operator and Viewer, assigned per farm membership. Owner has full farm control and can transfer ownership; Manager administers farm configuration and membership but cannot transfer ownership; Operator can monitor and operate irrigation but cannot administer/delete fields, stations or devices; Viewer has read-only access. Enforce these permissions in RLS and trusted operations, not only in the UI.

A farm must always have at least one Owner. Transfer to an existing member must be atomic. Owners and Managers can invite by email with a proposed role; acceptance requires authentication and explicit action. Invitations expire and can be revoked, and pending invitations grant no access.

### 10.2 Membership departure and account lifecycle

Leaving a farm ends access immediately but preserves the effective-dated membership history, role and original attribution of all authored operational/audit records. The user account remains available and can belong to other farms. Account closure defaults to deactivation. Transfer all farm ownership before deactivation. Permanent account deletion is separate and subject to privacy/legal-erasure requirements; historical identity treatment must comply with those requirements.

### 10.3 Farm lifecycle

Farm closure defaults to archiving, retaining data for authorized read-only access. Permanent deletion is a separate delayed and explicitly confirmed process, with export opportunity and a cancellable recovery period. Before archival/deletion, safely stop or reconcile active irrigation, pending commands and locally cached/offline plans. Account and farm lifecycles are independent; no cascading deletion may affect unrelated farms or erase the other entity's records.

### 10.4 Platform administration and retention

Platform administration is a separate security domain, not a fifth farm role. Platform administrators are not automatically farm members. The platform layer provides cross-farm operational/resource metrics (including database/table/index usage, storage growth, connectivity, synchronization, jobs and backups) without routine access to sensitive farm content.

Platform administrators may initiate centrally governed, tenant-scoped maintenance, but cannot arbitrarily erase operational history. Retention policies are centrally defined and category-specific. Raw sensor readings may be aggregated and later purged according to policy; irrigation events, membership history and audit records receive protected long-term retention by default. Diagnostic and temporary synchronization data have separate policies. Cleanup must be previewable, idempotent, tenant-scoped and fully audited. Exact retention periods and aggregation intervals remain open.

A narrowly scoped break-glass support path may be designed separately: temporary, justified and fully audited access. Normal platform administration does not grant unrestricted farm-data browsing. Protect platform accounts with strong authentication and separate credentials. The exact platform identity implementation remains for security design.

### 10.5 ER modelling follow-up

The logical ERD must be extended with explicit platform identity/role and maintenance-policy/execution entities when the security and retention design is detailed. These must remain separate from farm membership and farm-scoped roles. Farm lifecycle state and account deactivation state also need explicit constrained fields/timestamps. Do not finalize migrations until the exact authorization boundary, deletion workflow, retention periods and legal-erasure handling are reviewed.

### 10.6 Sensor-data retention and historical export

Use category-specific retention. Raw sensor readings have a configurable retention period; generate and validate useful hourly/daily aggregates before purging eligible raw data where appropriate. Retain aggregates substantially longer. Irrigation events and other important operational history receive long-term retention by default. Membership history and audit records are protected from routine cleanup; diagnostic and temporary synchronization data have separate policies. Exact durations and aggregation intervals remain open until expected sampling rates and real-world growth are known.

A user-facing historical sensor-data export is a **deferred feature, not a v1 requirement**. Revisit it after core monitoring/irrigation functionality is established and meaningful historical data exists. Keep future export compatibility in mind, but do not build the export workflow prematurely.


### 10.7 Role composition and notification policy (CONFIRMED)

Manager is an **Operator with elevated privileges**. It inherits the Operator's operational permissions and default operational notifications, and adds farm-management permissions and relevant management/administrative notifications. Manager cannot transfer ownership.

Owner is a distinct ownership/administrative responsibility, not an automatic operational role. An Owner who is not also a Manager receives critical and administrative notifications specifically relevant to ownership, but not routine operational notifications by default. An Owner who also holds the Manager role receives Manager/Operator notifications as well. Viewer remains read-only and receives only notifications specifically relevant or addressed to that member, not the general operational stream by default.

Default notification eligibility:
- **Operator:** operational notifications.
- **Manager:** all Operator operational notifications plus relevant management/administrative notifications.
- **Owner:** ownership-specific critical/administrative notifications; operational notifications only when also a Manager.
- **Viewer:** individually targeted/relevant notifications only.

Role-based eligibility is additive. The membership representation must therefore allow a member to hold both Owner and Manager responsibilities; do not model these as an invariably mutually exclusive single role enum. Review a normalized membership-role assignment or equivalent before finalizing the schema and RLS.

Keep three things distinct: (1) the shared farm-scoped alert/incident, (2) which members are eligible recipients under role rules or explicit personal targeting, and (3) per-member delivery attempts/status by channel. A member can be allowed to see an alert without being sent a notification about it. Delivery does not acknowledge the alert, and acknowledgement does not resolve the incident. Existing per-member acknowledgement semantics remain unchanged.


### 10.8 Notification entities and per-user controls (CONFIRMED)

The notification model is now part of the v1 logical design rather than a deferred external-delivery add-on. Keep these entities distinct:

- `alerts`: one shared farm-scoped incident with category, severity, source, deduplication key and open/resolved lifecycle. All members authorized to view farm alerts can see the incident.
- `alert_acknowledgements`: per-member acknowledgement of that incident; unique per alert/member. It does not resolve the incident.
- `notifications`: recipient-specific inbox item, optionally linked to an alert. It can also represent non-alert events such as invitations or ownership changes. Store why the recipient was selected (role eligibility or explicit targeting).
- `notification_deliveries`: attempts and outcomes per notification/channel (in-app, push, and potentially email later), with retry/idempotency information. Delivery is not acknowledgement.
- `user_notification_preferences`: personal category/channel opt-in/out, quiet hours and Do Not Disturb settings. These settings never affect another member.

Role eligibility is additive: Operators receive operational notifications by default; Managers inherit those and receive relevant management notifications; Owners receive ownership-specific notifications and receive operational notifications only when they also hold Manager; Viewers receive individually targeted/relevant notifications rather than the general operational stream. Explicit targeting may add a recipient regardless of default role eligibility.

**Critical notifications are also subject to each user's explicit preferences.** There is no mandatory quiet-hours bypass and no forced delivery after a user opts out. Each member independently controls critical-category opt-in/out and enabled channels. A Manager may silence their own notifications while sleeping; Operators who remain on duty continue receiving theirs.

Silent/quiet mode suppresses that user's configured external delivery channels but does not suppress an otherwise eligible in-app inbox item. A separate explicit category opt-out may suppress that user's notification in the opted-out category. Neither setting resolves or hides the shared alert from members authorized to view it. Suppressed external delivery is not recorded as delivered. Keep alert visibility, recipient eligibility, preference-based suppression, channel delivery, reading, per-member acknowledgement and incident resolution separate.

Do not create a notification for every raw sensor measurement. Create notifications from validated/deduplicated alert or administrative occurrences, with sensible persistence thresholds and rate limits. Retain historical recipient and delivery attribution after membership ends.


### 10.9 Scheduling, manual routing and field-segment model (CONFIRMED PRODUCT REQUIREMENTS)

See [ADR-0010](../docs/decisions/0010-station-scheduling-and-manual-field-routing.md) and [the detailed scheduling specification](../docs/irrigation-scheduling-specification.md). The irrigation model must distinguish a continuous station pump operation from the field-specific irrigation segments within it. A real-time hot-swap ends one segment and begins another without ending the parent station operation if the pump remains on. Manual junction status is a user-reported, mutually exclusive indicator with actor/time history, never a sensor reading. Routing acknowledgements are separate, explicit records tied to a target field and schedule occurrence/operation. Future schedules cannot encode automatic hot-swaps; due schedules without acknowledgement are held and require explicit recovery. Station-level schedule overlap is enforced across all fields served by the station.

These are logical ER requirements, not finalized table definitions or implemented features.

## 11. Architecture decision records

The main accepted modelling decisions are recorded in [the architecture decision log](../docs/decisions/README.md), especially [multi-tenant membership and roles](../docs/decisions/0002-multi-farm-membership-and-roles.md), [station-local control](../docs/decisions/0003-station-local-control.md), [alerts and notifications](../docs/decisions/0005-alerts-and-notifications.md), and [field/station assignment history](../docs/decisions/0009-field-station-assignment-history.md), and [station scheduling/manual field routing](../docs/decisions/0010-station-scheduling-and-manual-field-routing.md).
