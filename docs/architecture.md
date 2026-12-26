# Smart Farm — system architecture

**Status:** working architecture specification; subject to implementation review.  
**Branch:** `development`  
**Purpose:** explain the system's intended boundaries and responsibilities so development can continue without relying on chat history.

## 1. Product and tenancy model

Smart Farm is one shared application platform serving multiple independent farms.

- A farm owns its fields, pump stations, devices, sensors, schedules, irrigation events, alerts and farm operational history.
- A farm can have multiple members with different responsibilities.
- A user can belong to multiple farms and can have different roles in each.
- Every farm-owned record must be scoped to its farm.
- Database policies and trusted server operations enforce farm membership and permissions. Hiding a button in the app is not authorization.
- Realtime updates must be visible to all authorized members of the relevant farm and never leak across tenant boundaries.

The current role model is documented in [schema-design.md](../database/schema-design.md) and [er-diagram.md](../database/er-diagram.md).

## 2. Logical system boundaries

The target architecture has three main parts:

### Mobile application

The app is the user-facing interface. It should handle authentication, farm selection, field and station views, schedules, irrigation requests, alerts, personal notifications and preferences.

The app is not the physical authority for a pump. It requests actions through trusted backend operations and displays confirmed or uncertain state based on controller reports.

### Cloud platform

The cloud coordinates the multi-farm system:

- identity, farms, membership and authorization;
- farm configuration and asset metadata;
- schedules and the authoritative schedule lifecycle;
- commands, command status and audit history;
- alerts, recipient selection, personal inboxes and delivery records;
- telemetry ingestion, storage, aggregation and retention;
- realtime distribution to authorized farm members;
- platform-level health, resource and maintenance operations.

The cloud must not assume a database update means a physical relay has switched.

### Station-local controller

The working direction is one primary Raspberry Pi controller/gateway per pump station. It is the local operational authority for that station.

It is expected to:

- communicate with sensors and subordinate modules;
- receive and persist authorized irrigation plans;
- enforce local stop deadlines, maximum runtime and safety interlocks;
- execute permitted local irrigation operations;
- record actual starts, stops and interruptions;
- buffer readings and events while disconnected;
- synchronize and reconcile with the cloud after reconnecting.

ESP32 or other modules may act as subordinate sensor/communication nodes and report through the Pi. Direct-to-cloud devices remain a possible future exception, not the default architecture.

**Implementation status:** this is a target requirement. The repository does not currently contain a production station controller, firmware, physical relay integration or verified offline execution. No specific board, radio, sensor bus or connectivity provider is finalized.

## 3. Data and command flow

Normal connected operation:

1. A member requests an operation in the app.
2. The backend authenticates the user, checks active farm membership and role permissions, and validates farm/station/field consistency.
3. The backend records the request and creates an idempotent device command.
4. The command is delivered to the correct station controller.
5. The controller checks local safety conditions and performs the operation.
6. The controller reports acknowledgement and observed state.
7. The backend reconciles the command, irrigation event and station state.
8. Authorized farm members receive the resulting realtime update. Eligible recipients may also receive personal notifications.

Offline operation:

1. Before disconnection, the controller has a valid, versioned local plan.
2. It operates only within that plan's validity and safety limits.
3. It records actual activity durably where possible.
4. It does not accept stale, expired, superseded or unauthenticated instructions.
5. On reconnect, it uploads queued events and telemetry with stable identifiers.
6. The cloud reconciles actual activity and schedule versions before sending new commands.

The detailed lifecycle and invariants are in [irrigation-state-machine.md](irrigation-state-machine.md).

## 4. Physical state is not database state

Keep these signals distinct:

- incoming mains availability;
- relay commanded state;
- relay-reported/observed physical state;
- station controller connectivity and health;
- UPS/battery condition;
- sensor/module connectivity and telemetry freshness.

A missing or stale report is unknown, not proof of a healthy state. A cloud timeout is not proof of power loss. A command accepted by the API is not proof of actuation.

The electrical design, relay fail-safe behaviour, backup power and interlocks require separate engineering validation before hardware activation.

## 5. Multi-member collaboration

All authorized members of a farm share the same underlying operational state and history. Members may have different permissions and notification preferences, but one member's settings must not change another member's experience.

Every user-initiated operation must preserve the identity of the requesting member. Membership departure revokes access but must not erase the user's historical attribution. See the membership and lifecycle decisions in [schema-design.md](../database/schema-design.md).

## 6. Alerts, notifications and realtime

These are separate layers:

- An **alert** is a shared farm incident visible to authorized members.
- An **acknowledgement** records that one particular member has acknowledged an alert.
- A **notification** is a personal inbox item addressed to a specific recipient.
- A **delivery attempt** records an attempt to deliver a notification through a channel such as push.
- **Preferences** determine which notifications a member wants and which external channels may interrupt them.

In-app notifications remain in the personal inbox even when external delivery is silenced or opted out. Critical notifications are also individually configurable; there is no mandatory quiet-hours bypass. See [notifications.md](notifications.md).

## 7. Current implementation vs target design

| Area | Current repository | Target direction |
|---|---|---|
| App | Expo / React Native application | Continue as farm-member client |
| Backend | Existing Supabase project/schema integration | Secure multi-tenant cloud backend |
| Sensor input | Node simulator writes synthetic legacy readings | Authenticated device ingestion through station controller |
| Irrigation | Legacy app/database-driven state and scheduling | One authoritative cloud workflow plus local controller execution |
| Offline operation | Not implemented/verified | Versioned local plans, bounded execution and idempotent reconciliation |
| Hardware | No production hardware integration in repository | One primary Pi per station, optional subordinate modules |
| Notifications | Existing app functionality requires audit | Shared alerts plus recipient-specific inbox/delivery/preferences |

The legacy implementation is being audited before replacement. The database audit and irrigation workflow audit are the evidence base for current behaviour; the proposed schema and state-machine documents describe the intended design.

## 8. Environments and operational safety

Use separate development and production Supabase environments. Development data should be synthetic and disposable. Do not use production farm data for experiments.

Never place privileged service-role credentials in the mobile client. Keep secrets out of Git and use environment-specific configuration. Database migrations must be tested against a clean disposable environment before any production application.

Backups, retention, tenant-scoped cleanup and recovery procedures must be documented before production rollout. Platform administration is a separate security domain from farm membership.

## 9. Decision records

The [architecture decision log](decisions/README.md) records accepted product and architecture decisions with their rationale and consequences. Start with [multi-tenant platform](decisions/0001-multi-tenant-platform.md), [membership and roles](decisions/0002-multi-farm-membership-and-roles.md), and [station-local control](decisions/0003-station-local-control.md).

## 10. Related documents

- [README](../README.md) — project entry point and setup.
- [Product behaviour](product-behaviour.md) — user-facing capabilities and rules.
- [Irrigation state machine](irrigation-state-machine.md) — irrigation lifecycle and failure handling.
- [Notifications](notifications.md) — alert and notification model.
- [Irrigation workflow audit](irrigation-workflow-audit.md) — legacy behaviour preservation.
- [Database audit](database-audit.md) — legacy database findings.
- [Schema design](../database/schema-design.md) — proposed data model.
- [ER diagram](../database/er-diagram.md) — conceptual entities and relationships.
