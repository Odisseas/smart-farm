# Smart Farm — proposed entity relationship diagram (v1)

**Status:** First ER review draft — not approved for migrations.  
**Branch:** `development`  
**Companion documents:** [Schema design](../database/schema-design.md), [Irrigation state machine](irrigation-state-machine.md), [Legacy database audit](database-audit.md).

This diagram translates the current requirements into entities and relationships. It is intentionally a logical model: exact column types, indexes, policies, enums and some optional tables still need review.

## 1. Design rules

1. A farm is the tenant boundary. Operational records belong to a farm, not directly to an individual user.
2. A user can belong to multiple farms; each farm can have multiple users.
3. Tenant-owned relationships must use composite foreign keys such as `(farm_id, field_id)` so a record cannot accidentally reference another farm's data.
4. A field has at most one usual station assignment; a station can serve many fields. The active irrigation field is separate.
5. Schedules are plans. Events represent actual irrigation runs. Commands are requests to hardware. Reported station state is evidence of physical state. These must not be conflated.
6. Offline plans are versioned instructions delivered to a device. Device-originated events are reconciled idempotently after reconnect.
7. Sensor readings are normalized: one row per sensor measurement.
8. The diagram does not assume hardware has been purchased or connected. Device and offline tables are designed now but can remain unused until hardware exists.

## 2. Core entity relationship diagram

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "has profile"
    AUTH_USERS ||--o{ FARM_MEMBERS : "joins"
    FARMS ||--o{ FARM_MEMBERS : "has members"
    AUTH_USERS ||--o{ FARMS : "creates"
    AUTH_USERS ||--o| USER_PREFERENCES : "has preferences"

    FARMS ||--o{ FIELDS : owns
    FARMS ||--o{ PUMP_STATIONS : owns
    PUMP_STATIONS o|--o{ FIELDS : "usual assignment"
    FIELDS o|--o{ PUMP_STATIONS : "active field"

    FARMS ||--o{ DEVICES : owns
    PUMP_STATIONS ||--o{ DEVICES : hosts
    DEVICES ||--o{ SENSORS : has
    FARMS ||--o{ SENSORS : owns
    FIELDS o|--o{ SENSORS : "optional placement"
    PUMP_STATIONS o|--o{ SENSORS : "optional placement"

    SENSORS ||--o{ SENSOR_READINGS : produces
    FARMS ||--o{ SENSOR_READINGS : scopes

    FARMS ||--o{ IRRIGATION_SCHEDULES : owns
    FIELDS ||--o{ IRRIGATION_SCHEDULES : targets
    PUMP_STATIONS ||--o{ IRRIGATION_SCHEDULES : uses
    AUTH_USERS ||--o{ IRRIGATION_SCHEDULES : creates

    IRRIGATION_SCHEDULES o|--o{ IRRIGATION_EVENTS : "may produce runs"
    FARMS ||--o{ IRRIGATION_EVENTS : scopes
    FIELDS ||--o{ IRRIGATION_EVENTS : irrigated
    PUMP_STATIONS ||--o{ IRRIGATION_EVENTS : operates
    DEVICES o|--o{ IRRIGATION_EVENTS : reports
    AUTH_USERS o|--o{ IRRIGATION_EVENTS : initiates

    DEVICES ||--o{ DEVICE_COMMANDS : receives
    PUMP_STATIONS ||--o{ DEVICE_COMMANDS : targets
    AUTH_USERS o|--o{ DEVICE_COMMANDS : requests

    DEVICES ||--o{ DEVICE_PLANS : receives
    DEVICE_PLANS ||--|{ DEVICE_PLAN_ITEMS : contains
    IRRIGATION_SCHEDULES o|--o{ DEVICE_PLAN_ITEMS : snapshots

    PUMP_STATIONS ||--o| STATION_STATE : "has current state"
    DEVICES ||--o| DEVICE_STATE : "has current state"

    FARMS ||--o{ ALERTS : owns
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
| `farm_members` | User membership and role within a farm | Unique `(farm_id, user_id)`; many-to-many users ↔ farms |
| `user_preferences` | Personal UI and notification preferences | One row per user; never use for farm-wide safety configuration |

### Farm structure and equipment

| Entity | Responsibility | Important relationship / rule |
|---|---|---|
| `fields` | Farm parcels and current crop information | Optional usual `station_id`; current crop only in v1 |
| `pump_stations` | Pump/irrigation installation | Can serve multiple fields; only one active field at a time in the current model |
| `devices` | Authenticated physical controller identity | Belongs to one farm and is installed at a station |
| `sensors` | Catalogue of measurement sources | Belongs to a device; may be associated with a station and/or field |
| `sensor_readings` | Append-only measurement history | One row per sensor measurement; device time and server receipt time are distinct |
| `station_state` | Current desired/reported operational state for a station | One current row per station; distinguish desired from physically reported state |
| `device_state` | Current device connectivity/health snapshot | One current row per device; stale/missing heartbeat means unknown/offline, not healthy |

### Irrigation operations

| Entity | Responsibility | Important relationship / rule |
|---|---|---|
| `irrigation_schedules` | Planned operation | Farm, field and station must agree; lifecycle is independent from event state |
| `irrigation_events` | One actual irrigation attempt/run | A schedule may have multiple events because pause/resume creates a new run; manual runs may have no schedule |
| `device_commands` | Durable request to start/stop or perform another approved action | Idempotency key, version, expiry, actor, delivery/ack/completion/failure timestamps |
| `device_plans` | Versioned plan delivered to a controller for offline use | Device-specific, versioned and time-bounded |
| `device_plan_items` | Schedule snapshot/instruction included in a delivered plan | Must contain enough immutable instruction data for local execution; not just a live FK to a mutable schedule |

### Safety, audit and agriculture

| Entity | Responsibility | Important relationship / rule |
|---|---|---|
| `alerts` | Farm-scoped alert occurrence | Power loss, offline device, stale telemetry, unconfirmed stop, etc.; acknowledgement/resolution tracked |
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

A database write or queued command must never be presented as proof that a pump physically started or stopped.

### 4.4 Offline execution and reconciliation

A device plan is a versioned snapshot delivered before disconnection. Its items need immutable start/stop details, expiry, schedule version and local safety limits. The controller stores and enforces these locally.

On reconnect, device events and telemetry are uploaded with stable identifiers so retries do not duplicate events. The server reconciles actual device activity against current schedules and cancellation versions before sending new commands.

### 4.5 Sensor placement and readings

A reading belongs to a sensor, not directly to a mutable field assignment. If a sensor is moved, old readings must retain their original meaning. If historical placement becomes important, add an explicit sensor-placement history table rather than rewriting old readings.

## 5. Deferred / optional entities

These are not included in the core diagram because their v1 scope is not yet confirmed:

| Entity | Why deferred | What must be decided |
|---|---|---|
| `irrigation_schedule_templates` | Legacy schema had template fields, but actual app workflow needs a final review | Are templates user-facing and reusable? Who owns them: farm or member? |
| `irrigation_recurrence_rules` | Legacy rows show `repeat = none`; full recurrence behaviour not yet proven | Which recurrence patterns and exceptions are required? |
| `alert_rules` | Alert occurrences are required, but configurable thresholds need a separate design | Which rules are user-configurable and which are safety defaults? |
| `alert_recipients` / delivery records | Farm members should see shared alerts; external push/email delivery is a separate concern | In-app visibility vs per-user delivery/acknowledgement |
| `sensor_reading_aggregates` | Premature before sample rates and retention are known | Aggregation intervals and raw-data retention |
| `snapshots` | Camera workflow is not part of current v1 scope | Capture sources, retention and storage |
| `crop_seasons` | User confirmed current crop only for v1 | Season history and rotation workflow |
| `farm_invitations` | Membership model is required now; invitation UX can be phased | Invite token lifecycle and expiry |

Deferring a table does not mean silently removing a legacy feature. In particular, templates and recurrence must be checked against the actual app before the final v1 scope is approved.

## 6. Questions for ER review

These are the decisions that affect the final table structure:

1. **Station/device cardinality:** can a station have multiple controllers (e.g. a pump controller plus a separate gateway), or should v1 enforce exactly one active controller per station?
2. **Sensor attachment:** should sensors always belong to a device, or must we support direct station-level sensors that are not exposed as a device channel?
3. **Auto-restart policy:** should the setting live on the station, schedule, or both with explicit precedence? My recommendation is a station default with an optional per-schedule override.
4. **Alert acknowledgement:** should one member's acknowledgement acknowledge the alert for the entire farm, or should each member have an individual acknowledgement?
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

1. Confirm or amend the six questions in section 6.
2. Review role/permission matrix and farm-level RLS access.
3. Review the irrigation tables against every transition in the state-machine specification.
4. Freeze the v1 entity list and constraints.
5. Only then write clean, ordered Supabase migrations and seed synthetic data in the separate development project.
