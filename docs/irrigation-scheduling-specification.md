# Smart Farm — irrigation scheduling and field-routing specification

**Status:** Accepted product behaviour; implementation and schema design remain pending. Junction and field-preparation rules were clarified by ADR-0011 on 2026-12-27.  
**Decision date:** 2026-12-26  
**Branch:** `development`  
**Purpose:** Define the agreed scheduling, manual field-routing, station-operation and field-irrigation behaviour. This is the product contract for the app, database, authoritative scheduler, Raspberry Pi station controller, notifications and regression tests.

This document consolidates decisions made during the Smart Farm design discussion. It supplements [the irrigation state machine](irrigation-state-machine.md), which defines the wider operational lifecycle including power loss, pause/resume and offline execution. If a legacy behaviour conflicts with an accepted rule here, the accepted target behaviour wins; record the difference rather than silently preserving a defect.

**Important:** Accepted behaviour is not a claim of complete implementation. The repository has partial transactional irrigation and simulator infrastructure, but the field-preparation workflow and final junction model are still being implemented. This specification does not authorize hardware commissioning or physical valve control.

## 1. Core model: station operation, field intent and schedule

Smart Farm distinguishes three related concepts:

1. **Station operation:** the continuous period during which a pump station is operating. It has a station-level start/stop lifecycle.
2. **Field-irrigation record:** an operator-attributed record of the field or fields intended to receive water during an operation. Because manual valves may route water to more than one field, this record is not independent proof of actual water flow or destination.
3. **Schedule:** the intended future work. A schedule is not evidence that irrigation physically happened.

A station may serve many fields. Each field is physically connected to at most one station. Junctions are station-owned physical valves attached to fields through a many-to-many relationship: a field may need multiple valves, and one valve may serve multiple fields. Multiple valves may be open simultaneously.

A station has at most one active pump operation. Do not assume that one active station operation can affect only one field. The operation data model must be able to represent more than one operator-attributed field record during the same continuous pump run.

Do not infer exact water destination or volume from the junction attachment graph. A shared valve can serve multiple fields, but its physical position is not observable by the app. Field attribution is an operator attestation unless independent field-level flow evidence is added later.

### 1.1 Station operation and field records

A station operation is the parent record for one continuous pump run. It records the station, pump start/stop, controller evidence, initiating actor/source and overall outcome.

Each field-irrigation record is associated with its station operation and records the field the operator identified as a target. Preserve:
- farm, station and target field;
- parent station-operation identifier;
- routing-preparation acknowledgement reference;
- recorded start/end timestamps and source;
- initiating/confirming user where applicable;
- reason for ending or changing the recorded target.

The database must not enforce one open field record per station. A single station operation may be associated with multiple fields. These records remain operator-attributed intent, not independent confirmation that water reached each field.

A station operation still has one pump lifecycle. Multiple field records do not imply multiple pumps or independent pump start/stop events.

### 1.2 Schedule association and history

The parent station operation carries the optional schedule association. Field records retain their field attribution and preparation acknowledgement; they do not duplicate the schedule reference. Preserve requested/planned duration, actual pump start/end and the reason for any early stop, extension or interruption.

## 3. Physical junction inventory and field preparation

### 3.1 Physical model

A junction is a physical valve owned by one pump station. It is opened or closed manually by the operator. Smart Farm does not operate the valve and does not independently verify its position.

- A field is physically connected to at most one station.
- A station may own many junctions and serve many fields.
- A field may have multiple junctions attached.
- A junction may be attached to multiple fields.
- All junctions attached to one field must belong to that field's station.
- Multiple valves may be open simultaneously. Do not model junction states as mutually exclusive or automatically mark other valves closed when one is opened.

The junction catalogue identifies the valves that matter for a field. It does not define their current physical position or prove that water is flowing.

### 3.2 Preparation acknowledgement

Before a user starts irrigation for a field, show the complete active list of junctions attached to that field. Require an explicit acknowledgement that the relevant valves have been physically tended/prepared.

Record:
- the user and server timestamp;
- farm, station and target field;
- the operation or schedule occurrence;
- the exact set of junction attachments shown to the user.

This acknowledgement means only that the operator confirms they have tended to the relevant valves. It does not mean every listed valve is open, every other valve is closed, or the target field is receiving water. It is never sensor evidence or proof of valve position.

A shared junction may appear in the preparation list for more than one field. The UI should identify the other fields attached to a shared junction so the operator is not surprised by its physical reach. Do not infer the actual set of watered fields from that attachment alone because the valve position is not observable.

### 3.3 Changed attachments and scheduled starts

A schedule occurrence may be prepared in advance. Its acknowledgement is tied to the exact schedule version and junction attachment set shown at acknowledgement time.

If the field's station connection or active junction attachment set changes after acknowledgement, the acknowledgement is stale. At due time, hold the schedule and do not start the pump until an authorized user explicitly prepares the current configuration.

A material schedule change requires a new acknowledgement. A missing acknowledgement must never be inferred from the existence of junction records.

## 4. Starting irrigation

A manual start identifies the target field and resolves its station from the field's static physical station connection. Before issuing the pump start request:

1. authorize the member and validate the active farm, station and field;
2. load and display all active junctions attached to the target field, including a note when a junction is shared with other fields;
3. require the operator's explicit preparation acknowledgement;
4. run station availability, cooldown, power/telemetry and hardware safety checks;
5. create the idempotent command and station operation atomically with the acknowledgement record;
6. report the pump as running only after the required controller acknowledgement and independent physical evidence.

A database write or queued command is not proof that the pump started. A preparation acknowledgement is not proof that water reached the target field.

A single station operation may involve multiple fields if the operator's manual valve configuration routes water to them. The data model must not enforce one active field record per station, and the UI must not claim exact water distribution based only on the junction attachment list.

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
- a **field-preparation reminder**: the target field has one or more attached manual valves that the operator must tend/check.

A field-preparation reminder is not a time conflict. A time conflict is not solved by changing the junction inventory.

When a schedule is submitted:
1. validate the field's static station connection and requested interval;
2. detect all station-level schedule conflicts and account for a currently active operation's expected stop time;
3. show the initiating user the relevant resolution choices before persistence;
4. revalidate within the authoritative transaction immediately before committing;
5. save only if all constraints still pass.

If a current operation is expected to finish before the new schedule begins, the new schedule may be treated normally after the field-routing reminder/acknowledgement. If it overlaps, resolve the time conflict first; do not insert both overlapping schedules and rely on the scheduler to sort it out later.

### 5.3 Conflict choices and active irrigation

The conflict workflow must never silently stop a running irrigation.

Where a proposed replacement would stop a current irrigation, show an explicit confirmation to the initiating user that identifies the station, currently recorded field targets, requested target field, planned schedule and consequences. The user must choose deliberately or cancel.

The previously discussed choices of immediate stop versus continuing the current run until a later scheduled boundary must be interpreted together with the no-future-hot-swap rule:
- An immediate stop is a deliberate, explicitly confirmed stop action. Record the initiating user and reason; notify relevant members after the stop is actually confirmed.
- The user may explicitly choose **continue the current pump operation until the new schedule's start time**. In that case, record a deliberate stop deadline for the current station operation at that boundary. The pump must stop before the new scheduled operation starts. The new field's schedule is a separate pump start, not a continuous-pump hot-swap. This is the deferred-stop choice, not permission to keep pumping through a field transition.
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

## 6. Field preparation and routing acknowledgement

A future schedule is a separate pump operation for its specified field. The operator must be able to prepare the physical valves in advance, but the app does not set or verify their positions.

- Display every active junction attached to the scheduled field.
- Require an explicit acknowledgement that the relevant valves have been physically tended/prepared for that occurrence.
- Record the acknowledging user, timestamp, field, station, schedule version and exact set of junction attachments shown.
- The acknowledgement is an operator attestation. It does not assert that every listed valve is open, that all other valves are closed, or that water is flowing.
- A junction may be attached to more than one field, and a field may have multiple junctions. Do not enforce mutually exclusive valve states.
- If the field's station connection or junction attachment set changes after acknowledgement, the acknowledgement is stale and the schedule must be held at execution time.
- A schedule version change that materially changes the target field, station, time or duration requires a new occurrence acknowledgement.

At due time, the trusted scheduler verifies that the exact acknowledged attachment set is still current, along with the independent station safety, power, controller and occupancy requirements. If the acknowledgement is missing or stale, hold the schedule and do not start the pump.

The UI may collect this acknowledgement at schedule creation or through a later schedule-preparation action, but it must support advance preparation and must never equate a junction inventory record with acknowledgement.

## 7. Held schedules and recovery

### 7.1 Hold condition

When a scheduled irrigation reaches its start time without an explicit routing acknowledgement for that scheduled occurrence:
- do not start the pump;
- move the schedule to `held` (or an equivalent explicit intervention-required state);
- preserve the intended field, station, original planned time, duration and auto-restart choice;
- record why it was held and when;
- notify eligible Operators and Managers according to each member's personal notification preferences;
- keep the held schedule visible to authorized farm members.

Changing the junction attachment list alone must not release or start the held schedule; a fresh acknowledgement is required if the snapshot changed. Notification delivery or acknowledgement of the alert does not resolve the held schedule.

### 7.2 Explicit recovery actions

An authorized user must choose one of exactly three recovery routes:
1. **Start now:** show the junction reminder again, require a fresh explicit acknowledgement for the immediate operation, then start using the original intended remaining/full duration according to the schedule's state and elapsed-time policy. Do not silently grant a fresh full duration if any portion was actually delivered.
2. **Reschedule:** choose a new date/time. Revalidate station availability and all schedule overlaps transactionally. Material schedule changes require a new routing acknowledgement for the new occurrence.
3. **Cancel:** cancel the held schedule without stopping or changing an unrelated active irrigation.

There is no automatic catch-up start. The system must not silently start a held schedule when the junction attachment set changes, a notification is delivered/read, or the station becomes idle.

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
- check whether the requested field target set changes;
- if the user changes the recorded field target set, show the new field-preparation checklist and require a fresh acknowledgement before recording that change;
- do not infer actual valve positions or water distribution from the target change;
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
- station-owned physical junction inventory;
- historical many-to-many junction/field attachments;
- preparation acknowledgements tied to a specific operation or schedule occurrence, including an exact snapshot of the attached junction set;
- commands and controller acknowledgements;
- audit events for stop, start, field switch, extension, reschedule, cancellation and recovery;
- notifications/alerts with recipient preferences and per-member acknowledgement as already specified.

This is a logical requirement list, not a finalized SQL schema. Exact table names, normalization, constraints, RPC signatures, lock strategy and event sourcing boundaries remain implementation-design work. Do not create migrations until the full app/database audit and schema review are complete.

## 13. Required regression coverage

The companion [irrigation regression test plan](irrigation-regression-test-plan.md) must cover at least:
- station-level overlap across different fields; exact back-to-back boundaries;
- concurrent schedule creation and conflict resolution;
- pre-save dialog choices and no mutation on cancel;
- one field may have multiple junctions, and one junction may serve multiple fields;
- multiple valves may be open simultaneously; no mutually exclusive valve-state assumption;
- shared junctions are visible in every affected field's preparation checklist;
- acknowledgement snapshots the exact attachment set and is never treated as physical proof;
- attachment changes invalidate prior scheduled preparation acknowledgement;
- held schedule when acknowledgement is absent; no automatic catch-up;
- Start now / Reschedule / Cancel recovery;
- multiple operator-attributed field records may coexist under one continuous station operation;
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
6. How multiple field-target records are attributed to one parent station operation without claiming independently verified water flow.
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
