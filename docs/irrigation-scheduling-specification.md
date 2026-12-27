# Smart Farm — irrigation scheduling and field-routing specification

**Status:** Accepted product behaviour; implementation and schema design remain pending.  
**Decision date:** 2026-12-26  
**Branch:** `development`  
**Purpose:** Define the agreed scheduling, manual field-routing, station-operation and field-irrigation behaviour. This is the product contract for the app, database, authoritative scheduler, Raspberry Pi station controller, notifications and regression tests.

This document consolidates decisions made during the Smart Farm design discussion. It supplements [the irrigation state machine](irrigation-state-machine.md), which defines the wider operational lifecycle including power loss, pause/resume and offline execution. If a legacy behaviour conflicts with an accepted rule here, the accepted target behaviour wins; record the difference rather than silently preserving a defect.

**Important:** Accepted behaviour is not a claim of implementation. The current repository does not yet provide the complete target controller, transactional scheduler, physical relay feedback or manual-junction workflow. No SQL migration or live database change is authorized by this document.

## 1. Core model: three different things

Smart Farm must distinguish three related but separate concepts:

1. **Station operation:** the continuous period during which a pump station is operating. It has a station-level start/stop lifecycle.
2. **Field-irrigation segment:** the period during which water is reported as routed to one particular field. A station operation may contain multiple sequential field segments.
3. **Schedule:** the intended future work. A schedule is not evidence that irrigation physically happened.

A station may serve many fields, but under the current operating model it irrigates only one field at a time. A field's usual station assignment is not necessarily the station used for every actual irrigation; actual station/field relationships must be recorded on the operation/segment.

Do not model an entire continuous pump run as one event with one immutable `field_id` if the water can be redirected to another field while the pump remains running.

### 1.1 Station operation and field segments

A station operation is the parent record for one continuous pump run. It records the station, pump start/stop, controller evidence, initiating actor/source and overall outcome.

Each field-irrigation segment is a child record with at least:

- farm, station and target field;
- parent station-operation identifier;
- optional routing-acknowledgement reference; schedule association is held by the parent station operation, not duplicated on each segment;
- actual segment start and end timestamps;
- start/end reason, including a field switch;
- initiating/confirming user where applicable;
- manual routing acknowledgement reference and timestamp where applicable;
- source (manual, scheduled, local controller, recovery, etc.).

A field switch closes the previous segment and opens a new segment at the transition time. It does **not** close the parent station operation if the pump remains running.

Example: Station 1 runs continuously from 08:00 to 09:00. Field A is irrigated 08:00–08:30; Field B is irrigated 08:30–09:00. The station has one continuous operation and two distinct field segments. Reporting must be able to answer both total pump runtime and actual recorded irrigation time per field.

A hot-swap must never be represented as the pump stopping and restarting if it did not. Conversely, do not claim a continuous pump operation if the controller reports an actual stop.

### 1.2 Schedule association and history

The parent station operation carries the optional schedule association. Its field segments record the actual field intervals and any segment-specific routing acknowledgement; they do not duplicate the schedule reference. Ad-hoc operations have no schedule association. If a field switch changes the target during an operation, the previous field's segment ends and the new field's segment begins; the history must not overwrite the original field or operation association.

A schedule's planned duration and the actual field-segment duration are distinct values. Preserve requested/planned duration, actual start/end and the reason for any early stop, extension, interruption or field switch.

## 2. Station and field relationship

- A station may serve multiple fields.
- A field may have one usual/assigned station (nullable), while a station may be assigned to many fields.
- Actual irrigation records identify the station that performed the irrigation, regardless of the usual assignment.
- A station has at most one active pump operation.
- A station may have at most one actively irrigated target field at a time under this operating model.
- Station-level time conflicts are evaluated across **all fields served by that station**. Two different fields do not make overlapping station use safe.
- Different stations do not conflict solely because their schedules overlap.
- A field change is a routing operation as well as a target-field change; it is not merely changing a database foreign key.

## 3. Manual junctions and reported routing indicators

### 3.1 Physical boundary

Field junctions/valves are **manually operated and outside Smart Farm's hardware control**. They may be physically far from the pump station, including remote underground-pipeline locations. Smart Farm must not assume electronics, network connectivity or sensors exist at those junctions.

The Raspberry Pi controls/coordinates the pump station according to the eventual hardware design. It does not open, close or verify the field junctions.

### 3.2 Per-field indicator

Each station/field connection has an in-app reported junction indicator. The indicator describes what a user last selected/reported; it is not a sensor reading and is never proof of the physical valve position.

The reported state is mutually exclusive within a station: when a user marks one field's junction as ON, all other field junction indicators belonging to that station are marked OFF.

Before changing an indicator to ON, show a confirmation warning explaining that all other junctions for the station will be marked OFF. On confirmation, update the mutually exclusive reported state and record the actor and timestamp. The change is an app record only; it does not operate the physical junction.

The model/UI must distinguish at least:
- reported ON;
- reported OFF;
- unknown/not yet reported, where applicable.

The app must preserve who last changed the indicator and when. A reported ON state may be stale or physically wrong. Do not silently convert it into verified state, sensor telemetry or proof of water flow.

### 3.3 Reminder and acknowledgement

A manual junction reminder is required whenever a user:
- starts irrigation now;
- changes the target field during an active irrigation (hot-swap);
- creates/schedules an irrigation for a field;
- resolves a held schedule and chooses Start now;
- executes a scheduled start.

**Always show the reminder, even if the target field's indicator is already ON.** The indicator never suppresses the reminder.

The reminder requires an explicit user acknowledgement before proceeding. This is an acknowledgement of responsibility/checking the physical routing, not proof that the junction is correctly positioned. Record the user, time, target field, station, operation/schedule occurrence and acknowledgement result.

The user agreed that junction preparation may happen well in advance; do not impose an arbitrary short time-proximity expiry on the reported indicator. The explicit acknowledgement is a separate record tied to the relevant operation or scheduled occurrence. It may be completed in advance. A material change to the schedule occurrence, station or target field invalidates the old acknowledgement and requires a new one. Merely changing the reported indicator does not create an acknowledgement.

A missing acknowledgement must never be inferred from the indicator. For a scheduled start, absence of the required acknowledgement at due time places the schedule on hold as described in section 7.

### 3.4 Advisory, not a physical interlock

For a real-time start or hot-swap, the reminder is advisory but explicit: after acknowledging it, an authorized operator may proceed. Do not hard-block solely because Smart Farm cannot verify a manual junction. Do not claim physical verification.

For an unattended scheduled start, the separate rule in section 7 applies: no acknowledgement for that scheduled occurrence means no automatic pump start; the schedule is held.

## 4. Real-time irrigation and field hot-swapping

### 4.1 Starting now

A manual start identifies both the station and target field. Before issuing the start:
1. authorize the member and validate farm/station/field eligibility;
2. show the manual junction reminder, regardless of the indicator state;
3. require explicit acknowledgement;
4. run station availability, cooldown, power/telemetry and hardware safety checks;
5. create an idempotent command and station operation/field segment;
6. report running only after the required controller acknowledgement/evidence.

A database write or queued command is not proof that the pump started.

### 4.2 Hot-swap during an active operation

Hot-swapping means changing the target field **in real time while the station's pump operation continues**. It is allowed only as an operator-present action. It is never a future scheduled transition.

The intended manual hydraulic sequence is:
1. show a warning/reminder for the destination field, even if its indicator is already ON;
2. operator acknowledges that they will physically check/set the destination junction;
3. operator opens the destination field's manual junction;
4. operator confirms the destination path is open and safe;
5. operator closes the previous field's junction;
6. operator confirms the previous path is closed;
7. record the field transition: close the previous field segment and start the new field segment at the transition time; keep the parent station operation running if the pump never stopped.

The app does not control or verify either junction. The two confirmations are operator reports. The exact physical sequence must be checked against the installed pump, pipework, pressure relief and hydraulic design; the software must not prescribe an unsafe valve sequence for every possible installation. A safe water path must be maintained. If the physical installation does not permit a safe hot-swap, the operator must stop the pump and use a normal new irrigation operation instead.

The UI must make the active source field and requested destination field unmistakable. It must not update the active field/segment merely because the user opened the dialog; update only after the operator completes the required acknowledgements and the transition is recorded.

### 4.3 No future hot-swapping

**Hot-swapping is exclusively real-time. Never create a future schedule that depends on a later automatic field hot-swap while the pump remains running.**

A future schedule for another field is a separate scheduled irrigation operation. The station must stop the preceding operation at its own valid stop condition, and the later scheduled start must independently pass the scheduled-routing acknowledgement and all safety checks. The Raspberry Pi must not automatically redirect water from one field to another as a scheduled hot-swap.

## 5. Scheduling rules and conflict detection

### 5.1 Station-based time constraints

- Evaluate schedule overlap by station, not by field.
- Two schedules for different fields on the same station still conflict if their time intervals overlap.
- Schedules on different stations may overlap unless another shared resource constraint is explicitly modelled.
- Use half-open intervals `[start, end)`: a schedule ending exactly when another begins is back-to-back, not overlapping.
- Detect conflicts authoritatively in the database/trusted scheduling service, not only in the client.
- Schedule creation/edit/conflict resolution must be transactional and safe under concurrent requests from multiple members.
- Never allow overlapping active executable schedules for the same station to be committed.
- Preserve explicit schedule lifecycle/versioning and actor/reason audit records.

### 5.2 Pre-save workflow

Conflict/routing decisions are presented to the user who is currently creating or editing the schedule, **before the new schedule is saved**. Do not send farm-wide notifications for a conflict dialog or an uncommitted scheduling attempt.

The workflow must distinguish:
- a **time conflict**: the station is already reserved/operating during the requested interval;
- a **routing reminder**: the target field has a manually operated junction that the operator must check.

A routing reminder is not a time conflict. A time conflict is not automatically solved by changing the field indicator.

When a schedule is submitted:
1. validate the selected field/station relationship and requested interval;
2. detect all station-level schedule conflicts and account for a currently active operation's expected stop time;
3. show the initiating user the relevant resolution choices before persistence;
4. revalidate within the authoritative transaction immediately before committing;
5. save only if all constraints still pass.

If a current operation is expected to finish before the new schedule begins, the new schedule may be treated normally after the field-routing reminder/acknowledgement. If it overlaps, resolve the time conflict first; do not insert both overlapping schedules and rely on the scheduler to sort it out later.

### 5.3 Conflict choices and active irrigation

The conflict workflow must never silently stop a running irrigation.

Where a proposed replacement would stop a current irrigation, show an explicit confirmation to the initiating user that identifies the station, currently irrigated field, requested target field, planned schedule and consequences. The user must choose deliberately or cancel.

The previously discussed choices of immediate stop versus continuing the current run until a later scheduled boundary must be interpreted together with the no-future-hot-swap rule:
- An immediate stop is a deliberate, explicitly confirmed stop action. Record the initiating user and reason; notify relevant members after the stop is actually confirmed.
- The user may explicitly choose **continue the current irrigation until the new schedule's start time**. In that case, record a deliberate stop deadline for the current station operation at that boundary. The pump must stop before the new scheduled operation starts. The new field's schedule is a separate pump start, not a continuous-pump hot-swap. This is the deferred-stop choice, not permission to keep pumping through a field transition.
- The user may instead choose an immediate stop, with explicit confirmation.
- Do not schedule an automatic continuous-pump transition from the current field to another field in the future. At the boundary, the old pump operation stops; the new schedule independently checks its routing acknowledgement and safety conditions before starting. If the new schedule is held or fails checks, the pump remains stopped.
- If neither explicit stop choice is acceptable, offer rescheduling or cancellation rather than saving an overlapping station timeline.

For a new schedule that would replace/stop a running irrigation immediately, the confirmation must clearly say that the current irrigation will stop now. Cancel must leave the current irrigation and existing schedules unchanged.

For existing pending schedule conflicts, retain the legacy conflict-resolution choices only with correct, explicit semantics:
- **Merge:** merge only where the schedules are genuinely compatible (same station, same target field and compatible intended operation). Never merge different fields into one ambiguous schedule.
- **Postpone:** propose a new non-overlapping time while preserving requested duration; recheck against every other schedule, not just the first conflict.
- **Replace:** explicitly identify and supersede/cancel the exact conflicting pending schedule(s). Never leave both executable.
- **Cancel:** abandon the new scheduling attempt without mutation.

The legacy implementation's current Merge/Postpone/Replace behaviour has known defects; these are not accepted target semantics. Exact edge-case UX and multi-conflict selection must be tested.

### 5.4 No overlapping schedules in storage

The authoritative database/service must prevent concurrent users or scheduler workers from creating overlapping active schedules on the same station. Client-side checks are only for early feedback. Use transaction/locking or an equivalent database-enforced strategy; a read-then-insert sequence alone is insufficient.

An active irrigation operation is not itself a future schedule. It must nevertheless be included in pre-save feasibility checks so a new schedule cannot create an impossible station timeline or silently preempt it.

## 6. Scheduled field preparation and routing acknowledgement

A future schedule is not a hot-swap. It is a separate pump operation for its specified field.

- The field's reported junction indicator may be set ON well before the schedule, including immediately after the previous irrigation has finished. Do not impose a short validity period on that indicator.
- Setting the indicator ON turns the other indicators for that station OFF, after the warning/confirmation described in section 3.2.
- The indicator is only a human-maintained reminder/status aid. It is not proof and never authorizes an automatic start.
- Every scheduled irrigation still displays a manual junction reminder, even when the target indicator is ON.
- A user must explicitly acknowledge the routing reminder for the particular scheduled occurrence. That acknowledgement may be made in advance; it is distinct from changing the indicator.
- If the schedule's station, target field or occurrence is materially changed, require a fresh acknowledgement.
- At scheduled start, verify that the occurrence has the required acknowledgement. If it does not, hold the schedule and do not start the pump.

The exact UI timing for collecting the acknowledgement (at schedule creation, through a schedule detail action, or both) can be selected during UX implementation, but it must support advance preparation and must not equate the indicator with acknowledgement.

## 7. Held schedules and recovery

### 7.1 Hold condition

When a scheduled irrigation reaches its start time without an explicit routing acknowledgement for that scheduled occurrence:
- do not start the pump;
- move the schedule to `held` (or an equivalent explicit intervention-required state);
- preserve the intended field, station, original planned time, duration and auto-restart choice;
- record why it was held and when;
- notify eligible Operators and Managers according to each member's personal notification preferences;
- keep the held schedule visible to authorized farm members.

Changing a field's reported junction indicator alone must not release or start the held schedule. Notification delivery or acknowledgement of the alert does not resolve the held schedule.

### 7.2 Explicit recovery actions

An authorized user must choose one of exactly three recovery routes:
1. **Start now:** show the junction reminder again, require a fresh explicit acknowledgement for the immediate operation, then start using the original intended remaining/full duration according to the schedule's state and elapsed-time policy. Do not silently grant a fresh full duration if any portion was actually delivered.
2. **Reschedule:** choose a new date/time. Revalidate station availability and all schedule overlaps transactionally. Material schedule changes require a new routing acknowledgement for the new occurrence.
3. **Cancel:** cancel the held schedule without stopping or changing an unrelated active irrigation.

There is no automatic catch-up start. The system must not silently start a held schedule when the indicator changes, a notification is delivered/read, or the station becomes idle.

### 7.3 Notifications

A pre-save conflict dialog is private to the initiating user and is not a farm-wide notification. Operational notifications are sent only for actual resulting events (for example a confirmed stop, a held schedule, or an actual start/failure) to eligible recipients under the existing role and per-user preference policy.

When an explicitly confirmed replacement stops an active irrigation, notify other relevant members after the stop is actually confirmed. Suggested content: “Irrigation on [station] / [field] stopped because [actor] rescheduled the operation.” Include actor, station, field, reason and timestamp. Do not say it stopped merely because a stop was requested.

## 8. Normal completion, early stop, extension and upcoming schedules

### 8.1 Normal completion

When the planned irrigation duration expires:
- stop the pump unless a separate, valid, explicitly authorized operation is scheduled to begin;
- the next operation must pass its own routing acknowledgement, station availability and safety checks;
- do not hot-swap fields automatically;
- record actual station-operation and field-segment end times/reasons;
- update schedule/event/station/field state consistently;
- publish the reconciled update to all authorized farm members and relevant app pages.

A schedule existing in the database is not sufficient proof that a new operation may start. If the next operation is held, invalid, unsafe or not acknowledged, do not start it. The previous operation still ends at its own stop condition unless an explicit authorized extension was made.

### 8.2 Early stop

An authorized early stop:
- issues a stop request and waits for/reconciles controller outcome;
- records actual stop time, actor and reason;
- closes the active field segment and parent station operation if the pump actually stops;
- updates the linked schedule according to remaining-duration semantics (pause if resumable time remains, otherwise complete/cancel as explicitly chosen);
- updates current status/history and notifies relevant members.

Do not rewrite planned duration to match actual duration; preserve both.

### 8.3 Manual extension

Before extending a running irrigation:
- identify the active station operation and field segment;
- check station-level upcoming schedules and time conflicts;
- check whether the requested target field changes;
- if the user requests a real-time field change, use the hot-swap workflow in section 4.2;
- do not offer a future hot-swap;
- do not silently modify or displace another schedule.

### 8.4 Extension conflicts with an upcoming schedule

If extending the current irrigation would overlap an upcoming schedule, tell the user which schedule and field would be affected and offer:
- **Keep the upcoming schedule:** do not extend the current irrigation; allow the upcoming schedule to proceed at its existing time if all routing/safety requirements are met.
- **Prioritize the current irrigation:** extend the current operation, then require the user to explicitly choose a new time for the displaced upcoming schedule.

Do not automatically shift the upcoming schedule by the extension amount. The operator must choose its new time, and the proposed time must be revalidated against every other schedule before saving. Record who extended the current run, who rescheduled the next one, the reason and the before/after plan.

## 9. Stop, start and notification semantics

- A running irrigation is never interrupted silently by schedule creation, editing or replacement.
- An explicit immediate-stop choice is a user-authorized stop, not an automatic schedule side effect.
- A deferred/next-operation start is a separate start after the previous operation has stopped; it is not a hot-swap.
- Notifications about stops are emitted after the controller's stop outcome is confirmed/reconciled, not when the dialog is first opened or the command is merely queued.
- Preserve actor, reason, station, field, schedule, command and event references for audit.
- Use existing role-based notification eligibility and individual preferences. Critical notifications are not forced through quiet hours or personal opt-outs. Shared alerts remain visible to authorized members independently of notification delivery.

## 10. Transaction, concurrency and audit requirements

Every schedule create/edit/merge/postpone/replace/cancel, manual start/stop, field hot-swap, extension, held-schedule recovery and junction-indicator change must be validated and recorded by trusted backend operations.

Required properties:
- authorization checked server-side using current farm membership and role;
- tenant consistency across farm, station, field, schedule, operation and segment;
- station-level conflict and active-operation checks serialized atomically;
- idempotency keys for retryable commands and scheduler work;
- version/optimistic concurrency checks so two users cannot silently overwrite one another;
- append-only or otherwise auditable transition history for actor, source, timestamp, reason and outcome;
- realtime publication after committed state changes, not before;
- no partial schedule/event/operation/segment mutations on transaction failure;
- stale local controller instructions invalidated by schedule version/cancellation;
- controller acknowledgement/telemetry distinct from cloud command acceptance.

The app must not be the authority for enforcing time conflicts or station exclusivity. The Raspberry Pi must enforce its locally cached, authorized stop deadlines and safety limits when offline.

## 11. Notifications and shared visibility

- The initiating user sees pre-save conflicts and routing dialogs locally.
- Do not notify all members about an uncommitted scheduling attempt or a dialog the user cancelled.
- Held schedules and actual operational transitions may generate recipient-specific notifications for eligible Operators and Managers, according to existing personal preferences.
- When a user explicitly stops a current irrigation to replace/reschedule it, notify other relevant members after confirmed stop.
- All authorized farm members can see shared current station/field state and relevant schedule/event history in realtime, even if their notification preferences suppress a message.
- Notification delivery is not acknowledgement of a shared alert or held schedule.

## 12. State/data implications

The target logical model will need to represent, at minimum:
- station operations (continuous pump lifecycle);
- field-irrigation segments (field-specific intervals within an operation);
- schedules and schedule versions/occurrences;
- held/intervention-required schedule state and explicit recovery actions;
- manual junction reported status per station/field connection;
- junction status change history (actor/time);
- routing reminder acknowledgements tied to a specific operation or schedule occurrence;
- commands and controller acknowledgements;
- audit events for stop, start, field switch, extension, reschedule, cancellation and recovery;
- notifications/alerts with recipient preferences and per-member acknowledgement as already specified.

This is a logical requirement list, not a finalized SQL schema. Exact table names, normalization, constraints, RPC signatures, lock strategy and event sourcing boundaries remain implementation-design work. Do not create migrations until the full app/database audit and schema review are complete.

## 13. Required regression coverage

The companion [irrigation regression test plan](irrigation-regression-test-plan.md) must cover at least:
- station-level overlap across different fields; exact back-to-back boundaries;
- concurrent schedule creation and conflict resolution;
- pre-save dialog choices and no mutation on cancel;
- no future hot-swap or automatic field redirection;
- manual junction indicator exclusivity and actor/time audit;
- indicator never treated as proof and never suppressing reminder;
- routing acknowledgement independent of indicator, with advance preparation supported;
- held schedule when acknowledgement is absent; no automatic catch-up;
- Start now / Reschedule / Cancel recovery;
- realtime hot-swap with two field segments and one continuous station operation;
- safe valve-sequence acknowledgement and inability to verify physical position;
- normal completion, early stop and extension;
- extension versus upcoming schedule, explicit new time and no automatic shift;
- stop notification only after confirmed stop;
- multi-member realtime visibility and personal notification preferences.

## 14. Open engineering details (not product-policy gaps)

The following require technical design/testing and must not be guessed:
1. Exact database transaction/locking mechanism for station timeline serialization.
2. Exact state names and transition graph for `held`, `starting`, `cancelling`, `failed` and recovery.
3. How to represent planned schedule duration versus remaining duration after partial execution/hold.
4. How a schedule's planned duration and remaining duration are represented across hold, partial execution and recovery.
5. Exact UI placement for advance routing acknowledgement and how an occurrence is presented to multiple authorized operators.
6. How ad-hoc hot-swap segments are attributed to the parent operation and the operator/routing acknowledgements.
7. Controller acknowledgement timeout, event-time reconciliation and stop-confirmation policy.
8. Hydraulic engineering limits and safe manual valve sequence for each actual installation; the app must not assume one sequence is safe for all farms.
9. Exact notification templates and rate-limiting/deduplication rules.
10. How a schedule that is already partially executed should calculate the duration offered by Start now after being held.

These are engineering details, not permission to weaken the accepted rules above.

## 15. Related documents

- [Irrigation state machine](irrigation-state-machine.md)
- [Irrigation workflow audit](irrigation-workflow-audit.md)
- [Irrigation regression test plan](irrigation-regression-test-plan.md)
- [Product behaviour](product-behaviour.md)
- [Proposed database schema](../database/schema-design.md)
- [Logical ER diagram](../database/er-diagram.md)
- [Architecture decision records](decisions/README.md)
- [Implementation inventory](implementation-inventory.md)

## Physical junction model — decision 2026-12-27

A junction is a physical, manually operated valve owned by a pump station. A field may have multiple attached junctions, and one junction may be attached to multiple fields. This is a flat many-to-many list only: no pipe topology, parent/child junctions, branch graph or hydraulic inference.

Do not maintain an app-reported ON/OFF state for manual valves. Before a manual start, display every junction attached to the target field and require an explicit acknowledgement that the operator has physically prepared the necessary valves. Store the actor, server timestamp and exact junction list against the request. This acknowledgement is not proof of valve position or water flow.

A scheduled occurrence requires its own acknowledgement tied to the exact schedule version. Missing or stale acknowledgement holds the schedule; it must not start automatically. Do not infer mutually exclusive valve states or exclusive routing from the associations. Keep pump/controller safety and physical pump evidence checks unchanged.

This decision supersedes conflicting manual-junction and routing-indicator rules earlier in this specification and ADR-0010. See [ADR-0011](decisions/0011-simple-shared-manual-junctions.md).
