# Smart Farm — product behaviour

**Status:** product-level specification draft. Confirmed decisions are identified; legacy capabilities are described separately from target behaviour.  
**Branch:** `development`  
**Purpose:** explain what Smart Farm should mean to its users without requiring access to implementation details or development conversations.

## 1. Product summary

Smart Farm is a shared farm-management and irrigation-monitoring platform for multiple independent farms. Each farm has its own fields, pump stations, devices, operational history and members. Authorized members collaborate using a common, current view of farm activity.

The platform is not designed around one farmer being the only user. Owners, Managers, Operators and Viewers may all be members of a farm, with permissions appropriate to their responsibilities. One user may also belong to multiple farms.

## 2. Farms, membership and access

- A user signs in to an individual account and may be a member of one or more farms.
- Each farm has its own membership and role assignments.
- A farm must always have at least one Owner.
- Owners control ownership and farm-wide administration.
- Managers administer farm configuration and membership but cannot transfer ownership.
- Managers inherit Operator capabilities.
- Operators can monitor and operate irrigation but cannot administer or delete farm assets.
- Viewers can read farm information, history, alerts and status but cannot make changes or issue irrigation commands.
- A user may hold Owner and Manager responsibilities together; role eligibility is additive.
- Invitations require authentication and explicit acceptance. A pending invitation does not grant access.
- Leaving/removing a member revokes access but preserves membership history and the member's attribution on historical actions.
- Account closure and farm closure are separate lifecycle processes. Account deactivation does not delete farms; farm archival does not delete user accounts.

The authoritative permission rules must be enforced by the backend/database, not only by the app interface.

## 3. Fields and pump stations

A farm can contain many fields and pump stations.

- A field belongs to one farm and is physically connected to at most one pump station.
- A pump station belongs to one farm and may serve multiple fields.
- A junction is a named physical valve owned by one pump station.
- Junctions can be attached to fields through a many-to-many relationship: a field may need multiple valves, and one valve may serve multiple fields.
- A field's station connection is static installation structure, not a usual/temporary irrigation assignment. Do not offer routine station reassignment.
- Multiple valves may be open simultaneously. Smart Farm does not operate or independently verify their physical positions.
- Before starting irrigation for a field, show its attached valves and require the operator to acknowledge that the relevant valves have been physically tended/prepared.
- Record that acknowledgement with the actor, timestamp, field, operation/schedule occurrence and exact set of attached valves shown. It is an operator attestation, not proof of valve position or water flow.
- Do not infer the exact destination or volume of water from the attachment graph. A shared valve can serve multiple fields, while its manually selected position is not observable.

Field metadata includes crop and operational information. The v1 product tracks the current crop; crop-season history is deferred.

## 4. Devices, sensors and readings

- Devices belong to a farm and are associated with a station or another explicitly modelled installation context.
- Sensors belong to devices, not directly to mutable field assignments.
- A sensor may be connected directly to the primary station Pi or to a subordinate module that reports through the Pi.
- Sensor readings are normalized: one row per sensor measurement/observation rather than one oversized row representing every station sensor.
- Preserve the original observation time and the server receipt time.
- Historical readings must retain their original meaning if a sensor or device is moved.
- The pump relay is an actuator, not a sensor.
- Incoming mains availability is measured independently from relay state.
- Controller connectivity/health, mains availability and relay commanded/reported state are separate signals.
- Stale or missing telemetry is unknown; it is not proof that a device is healthy or power is available.

Raw sensor readings have configurable retention. Useful aggregates may be retained longer after validation. Exact intervals and durations remain open until expected sampling rates and real-world growth are known.

## 5. Irrigation operations

Smart Farm must preserve the useful existing irrigation capabilities while replacing unsafe legacy implementation details.

The preservation baseline includes:
- manual irrigation start and stop;
- scheduled irrigation;
- one-time scheduled irrigation in the initial database build; reusable templates and recurrence are deferred because the inspected current UI creates one-time schedules and the historical backup contained no recurring or template schedules;
- schedule conflict handling, including merge, postpone, replace and cancel choices where applicable;
- pause and resume;
- remaining-duration tracking;
- automatic stop at the intended deadline;
- cooldown protection;
- irrigation history;
- current station/field status and recent activity.

A schedule describes intended work. An irrigation event records an actual run. A command records a requested action and its delivery/execution status. Station state records the controller's latest report. These concepts must not be conflated.

Every user-initiated operation records the requesting member. A command being accepted or queued does not prove that the pump physically started or stopped.

See [irrigation-state-machine.md](irrigation-state-machine.md) for the detailed lifecycle, [irrigation-scheduling-specification.md](irrigation-scheduling-specification.md) for scheduling and field-routing rules, and [irrigation-workflow-audit.md](irrigation-workflow-audit.md) for the legacy preservation baseline.

## 6. Power loss and connectivity loss

These are different situations:

- **Power loss:** reliable evidence that incoming power is unavailable. Active irrigation is interrupted/paused, remaining duration is preserved as accurately as possible, and a farm alert is created.
- **Communication loss:** the cloud cannot communicate with the station, but the local controller may still be operating. It may continue only from previously authorized, locally stored instructions within local safety limits.
- **Unknown state:** telemetry is stale or insufficient. The system must not silently assume power is available or irrigation has stopped.

Automatic restart after power restoration is an explicit choice attached to each irrigation session or schedule. It is not a station-wide default. Manual pause is not eligible for automatic restart; an authorized member must resume it deliberately.

The station-local execution and offline recovery behaviour are target requirements. They are not currently implemented or validated by the checked-in simulator.

## 7. Shared alerts and personal notifications

- Alerts represent farm incidents and are visible to all members authorized to view farm alerts.
- Acknowledgement is per member. One member's acknowledgement does not acknowledge the alert for anyone else.
- Resolving an incident is separate from member acknowledgement.
- Notifications are personal inbox entries addressed to individual recipients.
- Role eligibility determines default recipients; explicit targeting can add recipients.
- Operators receive operational notifications by default.
- Managers inherit Operator notifications and receive relevant management notifications.
- Owners receive relevant ownership notifications; they receive operational notifications only when they also hold Manager.
- Viewers receive individually targeted/relevant notifications, not the general operational stream by default.
- Every user controls their own categories and channels, including critical notifications.
- Silent/quiet mode suppresses that user's configured external interruptions only. Eligible in-app inbox entries remain available.
- One member's preferences never affect another member.
- Suppression is not delivery, reading, acknowledgement or incident resolution.

See [notifications.md](notifications.md).

## 8. Realtime collaboration

All authorized members of a farm should see the same reconciled farm state, including relevant station status, irrigation activity, alerts and schedule changes.

Realtime updates must be tenant-scoped. A user's role and notification preferences affect what they may do and what interrupts them; they do not create separate competing versions of farm operational truth.

When a station is offline, the app must communicate uncertainty rather than display stale state as current fact.

## 9. Farm and account lifecycle

- Removing/leaving a farm ends membership and access but preserves membership history and authored operational records.
- Account deactivation blocks access while preserving historical attribution. Transfer farm ownership first.
- Farm archival makes the farm read-only for authorized members while retaining its records.
- Permanent account/farm deletion is a separate, controlled process with applicable privacy/legal requirements, safeguards and recovery/export considerations.
- Before a farm is archived or deleted, active irrigation, pending commands and locally cached plans must be safely stopped or reconciled.
- Account and farm lifecycles must not cascade-delete one another.

## 10. Platform operations

Platform administration is separate from farm roles. Platform administrators need cross-farm service-health and resource metrics, such as database/storage growth, connectivity, synchronization, job failures and backup status.

Routine platform administration does not grant unrestricted access to farm-sensitive content. Cleanup is centrally governed, tenant-scoped, previewable, idempotent and audited. Break-glass access, if implemented, must be temporary, justified and fully audited.

## 11. Current implementation status

The repository contains an existing Expo app, Supabase integration and a Node.js sensor simulator. The legacy database and app workflows have been audited to establish a preservation baseline.

The following are design targets, not claims about current implementation:
- secure multi-tenant database schema and complete RLS policy model;
- complete membership/role lifecycle;
- authoritative transactional irrigation processing;
- physical pump/relay command and acknowledgement path;
- Raspberry Pi local controller and offline plan execution;
- validated hardware safety interlocks and independent mains/UPS monitoring;
- complete alert, recipient, delivery and preference model.

The proposed database schema remains a draft. Do not treat this document as a migration or hardware commissioning guide.

## 12. Change control

When product behaviour changes:
1. Record the decision and its rationale.
2. Update this document and the relevant detailed specification.
3. Identify affected database, API, app, controller and test requirements.
4. Implement and test the change.
5. Update the implementation status so documentation does not imply a feature exists when it is only planned.


## 13. Scheduling and field preparation (CONFIRMED)

The authoritative physical junction model is in [ADR-0011](decisions/0011-station-owned-junctions-and-field-preparation.md). Station-level scheduling and operation conflict rules remain in [irrigation-scheduling-specification.md](irrigation-scheduling-specification.md).

Key product rules:
- Station time conflicts apply across all work using that station. Different stations may operate concurrently. Exact back-to-back intervals are allowed; overlapping active schedules on one station must not be persisted.
- Junctions are station-owned physical valves. Fields and junctions are related many-to-many, while each field has at most one physical station connection.
- Multiple valves may be open simultaneously. The app does not maintain mutually exclusive ON/OFF valve indicators and does not operate or verify valves.
- Before a field irrigation start, the app displays the field's attached valves and requires explicit acknowledgement that the relevant valves have been physically tended/prepared.
- Record the actor, time, target field, operation/schedule occurrence and exact attachment set shown to the user. This is an attestation, not physical evidence.
- A scheduled occurrence without its required preparation acknowledgement is held at its due time; no automatic start or catch-up occurs. An authorized user chooses Start now, Reschedule or Cancel.
- A shared valve may serve multiple fields. The app must not infer exact water destination or flow from the attachment graph alone.
- Conflict decisions are shown to the initiating user before schedule persistence. A running pump is never silently stopped, and extension conflicts require explicit resolution.

These are accepted product requirements, not claims that the current app, database or controller already implements them.
