# Smart Farm — irrigation regression test plan

**Status:** first executable-test specification; scenarios are defined, but no automated test harness or test execution is claimed.  
**Branch:** `development`  
**Scope:** preserve the useful legacy irrigation workflows while replacing unsafe database/client coordination with the agreed transactional, station-local architecture.

## 1. Purpose and governing rule

This plan is the acceptance baseline for changes to irrigation screens, database schema, RPCs, scheduler workers, device commands and station-controller firmware.

The goal is not to reproduce every legacy implementation detail. It is to preserve intended user-visible capabilities and operational outcomes while correcting race conditions, partial writes, ambiguous state and unsafe assumptions.

Use two test oracles:

1. **Legacy characterization:** record what the current app/database actually does. This helps identify behaviour that might otherwise be lost. Characterization is evidence, not automatic approval.
2. **Target acceptance:** verify the agreed product behaviour and safety invariants in `docs/irrigation-state-machine.md`. Where legacy behaviour conflicts with this specification, the target specification wins after the difference is recorded and reviewed.

A legacy bug must never become an acceptance criterion merely because it exists today.

## 2. Status and test layers

### 2.1 Test layers

| Layer | What it proves | Examples |
|---|---|---|
| Unit | Deterministic calculations and transition rules | Remaining duration, overlap boundaries, state transition validation |
| Database integration | Constraints, transactions, locks, RLS and idempotency | Two simultaneous starts, tenant isolation, duplicate schedule claims |
| API/service integration | End-to-end trusted operation flow | Manual start command through event/state updates |
| App component/UI | User-visible choices and feedback | Conflict dialog, manual pause, resume confirmation |
| Simulator/contract | Device message format and reconciliation | Duplicate event upload, delayed acknowledgement |
| Hardware-in-loop | Actual electrical/device behaviour | Relay feedback, mains loss, UPS operation, local stop deadline |
| Recovery/soak | Behaviour under repeated failure and restart | Power cycling, network flapping, process restart, long offline period |

A test is not considered passed merely because a UI button returns successfully. For physical operation, the expected evidence must include controller acknowledgement and/or independently measured state.

### 2.2 Priority

- **P0 — safety/data integrity:** must pass before any real pump control or production use.
- **P1 — core workflow:** must pass before the rebuilt irrigation feature is considered functionally complete.
- **P2 — resilience/quality:** must pass before broad rollout; some hardware-specific tests depend on controller availability.

### 2.3 Result vocabulary

- **Pass:** observed result matches target acceptance criteria.
- **Fail:** observed result violates a criterion.
- **Blocked:** required infrastructure/hardware is not available.
- **Not run:** no execution evidence exists.
- **Legacy defect:** characterization found an existing problem; it is recorded but not accepted as target behaviour.

Do not mark a test as passed from code inspection alone.

## 3. Test environment and safety

Use a dedicated development Supabase project with synthetic fixtures. Never run these tests against real farm data or a live pump.

Required test components as the system is rebuilt:

- isolated development database created from versioned migrations;
- at least two farms and multiple test users;
- controlled clock/time provider for schedule boundaries;
- deterministic fake station/controller capable of delaying, duplicating, dropping and reordering messages;
- controllable mains/power and telemetry fixtures;
- test-only command/event inspection;
- audit log capture;
- hardware-in-loop rig with a safe, isolated, non-production load before any field equipment is connected.

For P0 tests involving physical actuation, use a qualified electrical setup and an appropriate safe test load. Do not test unsafe states on a live irrigation pump.

### 3.1 Standard fixture set

| Fixture | Description |
|---|---|
| Farm A | Primary test tenant |
| Farm B | Separate tenant used to prove isolation |
| Owner A | Owner of Farm A |
| Manager A | Manager of Farm A; inherits Operator capabilities |
| Operator A | Operator of Farm A |
| Viewer A | Read-only member of Farm A |
| Owner B / Operator B | Members of Farm B, with no Farm A membership |
| Station A1 | Farm A station, initially idle and healthy |
| Station A2 | Second Farm A station |
| Station B1 | Farm B station |
| Field A1 / A2 | Two fields served by Station A1 |
| Field A3 | Farm A field assigned to Station A2 |
| Field B1 | Farm B field; never accessible to Farm A members |
| Controller simulator | Deterministic fake station controller |
| Clock | Controllable UTC clock; display timezone set independently |

Seeded fixtures must have stable IDs so retries and assertions are repeatable. Keep all test times timezone-aware and store timestamps in UTC.

## 4. Core invariants

Every applicable test must assert these invariants:

1. A station has at most one active irrigation event at any instant.
2. A station irrigates at most one field at a time.
3. An event's farm, station and field all belong to the same farm.
4. Only an authorized farm member can request an operation.
5. Viewer cannot start, stop, pause, resume, schedule, edit or cancel irrigation.
6. Manager inherits Operator capabilities; Owner does not gain operational permissions unless also assigned Manager.
7. Every user action records the authenticated member who requested it.
8. A database command/request is not proof of physical actuation.
9. A schedule is a plan; an event is an actual attempt/run.
10. A pause followed by resume creates a new event linked to the same schedule; it never reopens/overwrites the prior event.
11. Remaining duration never increases during interruption/recovery.
12. Manual pause never triggers power-restoration auto-restart.
13. Missing or stale telemetry is unknown, not proof that power is available.
14. Cloud communication loss is not interpreted as mains-power loss.
15. Duplicate requests/messages do not create duplicate events or physical operations.
16. A cancelled, expired or superseded schedule cannot execute from a stale local copy.
17. All authorized farm members receive consistent current status; no member of another farm can see it.
18. One member's alert acknowledgement or notification preferences never change another member's state.

## 5. Test catalogue

### A. Manual start and stop

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-MAN-001 | P0 | Authorized Operator starts irrigation for an eligible field | One start command is created; one event is created; controller acknowledgement confirms start before event is reported running. |
| IRR-MAN-002 | P0 | Manager starts irrigation | Same operational result as Operator; actor is Manager. |
| IRR-MAN-003 | P0 | Viewer attempts to start | Denied by trusted authorization/RLS; no command, event or state change. |
| IRR-MAN-004 | P0 | Owner without Manager role attempts to start | Denied; ownership alone does not grant operational permission. |
| IRR-MAN-005 | P0 | Owner + Manager attempts to start | Allowed through Manager's inherited Operator capability. |
| IRR-MAN-006 | P0 | User selects a field belonging to another farm | Rejected by trusted server/database validation; no partial records. |
| IRR-MAN-007 | P0 | User selects a field not eligible/assigned to the station | Rejected according to the station/field assignment rules. |
| IRR-MAN-008 | P0 | Station is already irrigating Field A1; user submits an ordinary new start for Field A2 rather than the dedicated hot-swap workflow | Rejected as busy; existing station operation and active field segment remain unchanged. The separate real-time hot-swap workflow is tested in section 11. |
| IRR-MAN-009 | P0 | Two members start the same idle station concurrently | Exactly one operation wins; one active event maximum; other receives a clear conflict result. |
| IRR-MAN-010 | P0 | Client retries the same start request after timeout | Idempotent response; no second event or second physical start. |
| IRR-MAN-011 | P0 | Controller rejects/fails to start | Event/command records failure; station is not falsely marked running; user sees failure. |
| IRR-MAN-012 | P0 | Database write fails during start transaction | No partially committed schedule/event/station state. |
| IRR-MAN-013 | P1 | Start request omits a field | Rejected with validation feedback; no operation. |
| IRR-MAN-014 | P1 | Start while cooldown is active | Rejected by authoritative shared enforcement, not merely a disabled client button. |
| IRR-MAN-015 | P1 | Start after cooldown expires | Allowed if all other conditions pass. |
| IRR-MAN-016 | P1 | Start request arrives while station state/telemetry is unknown or stale | No unsafe start; clear reason and status alert. |

### B. Manual stop and interruption

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-STOP-001 | P0 | Authorized Operator stops a running event | Stop command issued; event closes as interrupted/manual stop or completed according to actual duration and agreed semantics; physical stop is confirmed. |
| IRR-STOP-002 | P0 | Viewer attempts stop | Denied; no command or state mutation. |
| IRR-STOP-003 | P0 | Two members issue stop concurrently | Idempotent outcome; one logical stop; no duplicate event closure or contradictory state. |
| IRR-STOP-004 | P0 | Stop request is retried after client timeout | Same command/result returned; no duplicate effects. |
| IRR-STOP-005 | P0 | Stop command cannot reach an offline controller | Cloud reports stop unconfirmed/unknown, not stopped; local maximum-runtime protection remains responsible for safety. |
| IRR-STOP-006 | P0 | Controller acknowledges stop but telemetry update is delayed | Command acknowledgement and telemetry freshness are represented separately; reconciliation eventually closes the event without duplicate closure. |
| IRR-STOP-007 | P0 | Stop races with queued start/restart | Newer stop takes precedence; stale start cannot execute afterward. |
| IRR-STOP-008 | P1 | Stop is requested when station is already idle | Safe idempotent no-op with a clear result; no fabricated event. |
| IRR-STOP-009 | P1 | Stop event belongs to a scheduled run | Linked schedule is paused with remaining duration if meaningful time remains, otherwise completed. |
| IRR-STOP-010 | P1 | Stop event is ad-hoc/manual | Event is closed; no unrelated schedule is modified. |

### C. Scheduling, editing and cancellation

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-SCH-001 | P1 | Create one-time schedule in the future | Pending schedule saved with station, field, UTC start, duration, creator and per-schedule auto-restart choice. |
| IRR-SCH-002 | P1 | Create schedule with zero/negative duration | Rejected by validation and database constraint. |
| IRR-SCH-003 | P1 | Create schedule in the past | Rejected or handled by an explicitly approved late-schedule policy; never silently start unexpectedly. |
| IRR-SCH-004 | P1 | Edit pending schedule | Original is versioned/audited or superseded; replacement is consistent; no duplicate execution window. |
| IRR-SCH-005 | P1 | Cancel pending schedule | Cancelled atomically; scheduler cannot claim it afterward. |
| IRR-SCH-006 | P0 | Cancel schedule while scheduler is claiming it | Transaction/lock/version ensures one deterministic outcome; no start after confirmed cancellation. |
| IRR-SCH-007 | P1 | Cancel paused schedule | Cancelled; cannot be resumed manually or automatically. |
| IRR-SCH-008 | P0 | Cancel running schedule | Stop is requested; cancellation is not represented as physically complete until stop outcome is reconciled. |
| IRR-SCH-009 | P1 | Schedule references a field from another farm | Rejected by composite tenant constraints. |
| IRR-SCH-010 | P1 | Schedule references station/field combination that is invalid | Rejected by trusted validation. |
| IRR-SCH-011 | P1 | Schedule crosses midnight | Correct start/end and duration; no local-date truncation. |
| IRR-SCH-012 | P1 | Schedule around daylight-saving transition | UTC instant and farm timezone display remain correct; ambiguous/nonexistent local times receive explicit handling. |
| IRR-SCH-013 | P1 | Multiple schedules for different stations overlap | Allowed where station capacity and farm policy permit. |
| IRR-SCH-014 | P0 | Concurrent members create overlapping schedules on the same station | Server/database serializes and enforces conflict policy; no race-created conflicting active plans. |
| IRR-SCH-015 | P1 | Scheduler sees a cancelled/expired/superseded schedule | It is skipped and cannot create an event. |
| IRR-SCH-016 | P1 | Scheduler process crashes after claiming schedule | Lease/claim recovery is safe; no duplicate event or permanently stuck claim. |

### D. Schedule conflict choices

The existing UI exposes merge, postpone, replace and cancel, plus a warning for back-to-back schedules. These choices must be preserved unless a product decision explicitly changes them.

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-CNF-001 | P1 | New schedule overlaps existing schedule on same station | Conflict is detected by authoritative logic and shown to the user. |
| IRR-CNF-002 | P1 | User chooses Merge | Existing plan is extended to the later end time according to a documented merge rule; no duplicate schedule. |
| IRR-CNF-003 | P1 | User chooses Postpone | New plan begins after the conflicting plan's end; duration remains unchanged. |
| IRR-CNF-004 | P1 | User chooses Replace | Replacement semantics are explicit: identify which plan is superseded/cancelled; do not silently leave both executable. |
| IRR-CNF-005 | P1 | User chooses Cancel in conflict dialog | No schedule changes. |
| IRR-CNF-006 | P1 | Schedules are exactly back-to-back | Boundary is not incorrectly classified as an overlap; warning/confirmation behaviour is retained. |
| IRR-CNF-007 | P1 | Schedules overlap by one second/minute | True overlap detected consistently at exact interval boundaries. |
| IRR-CNF-008 | P1 | Existing schedule is paused/in progress | Conflict policy handles it explicitly; client query omission cannot bypass authoritative validation. |
| IRR-CNF-009 | P0 | Two users resolve the same conflict concurrently | Transaction/version check prevents lost update and conflicting executable plans. |

### E. Pause, remaining duration and resume

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-PAU-001 | P1 | Manually pause scheduled irrigation | Current event becomes interrupted with manual-pause reason; schedule becomes paused; remaining duration persisted. |
| IRR-PAU-002 | P1 | Pause shortly after start | Remaining duration is calculated from trusted elapsed time and bounded to zero..requested duration. |
| IRR-PAU-003 | P1 | Pause after most duration elapsed | If no meaningful time remains, schedule completes according to approved threshold; no negative remainder. |
| IRR-PAU-004 | P1 | Pause a resumed event | Remaining duration uses the current remaining budget, not the original full duration. |
| IRR-PAU-005 | P1 | Resume paused schedule | Authorized explicit action required; new event created and linked to same schedule. |
| IRR-PAU-006 | P0 | Manual pause followed by mains restoration | No automatic restart, regardless of auto-restart setting. |
| IRR-PAU-007 | P0 | Resume while station is busy | Rejected; paused schedule and current operation remain consistent. |
| IRR-PAU-008 | P0 | Two users resume the same paused schedule concurrently | Exactly one resume wins; one new event and one start command. |
| IRR-PAU-009 | P1 | Resume after schedule was cancelled/expired | Rejected; no event or command. |
| IRR-PAU-010 | P1 | Resume after remaining duration has reached zero | Rejected or completed according to explicit rule; never start with zero duration. |
| IRR-PAU-011 | P1 | Resume command fails | Schedule remains paused or enters explicit failed/retry state; never falsely marked running. |
| IRR-PAU-012 | P1 | Pause/resume repeated multiple times | Each actual run has a distinct event; total remaining budget decreases monotonically. |

### F. Power loss and restoration

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-PWR-001 | P0 | Confirmed mains loss during active irrigation | Safe interruption; event records power-loss reason; remaining duration preserved; schedule paused; farm alert created. |
| IRR-PWR-002 | P0 | Mains loss while station is idle | No irrigation event fabricated; station/power alert created. |
| IRR-PWR-003 | P0 | Power sensor reading is missing | State is unknown; never assume power is available; no unsafe restart. |
| IRR-PWR-004 | P0 | Power reading is stale | Treat as unknown according to freshness threshold; do not restart. |
| IRR-PWR-005 | P0 | Cloud communication is lost but station mains remains available | Do not classify as power loss; controller follows valid local plan. |
| IRR-PWR-006 | P0 | Power returns but is unstable/flapping | Remain paused; stability timer resets; no repeated start attempts. |
| IRR-PWR-007 | P0 | Power returns, auto-restart disabled | Remain paused; no start command; alert/status update remains visible. |
| IRR-PWR-008 | P0 | Power returns, auto-restart enabled, all safety checks pass | Start only remaining duration; new event; restart reason recorded; members notified. |
| IRR-PWR-009 | P0 | Auto-restart enabled but controller unhealthy | Remain paused; no command; fault alert. |
| IRR-PWR-010 | P0 | Auto-restart enabled but telemetry stale/unknown | Remain paused; no command. |
| IRR-PWR-011 | P0 | Auto-restart enabled but station occupied by another operation | Remain paused; no preemption unless a separate explicit policy allows it. |
| IRR-PWR-012 | P0 | Power restoration after manual pause | No automatic restart. |
| IRR-PWR-013 | P0 | Power restoration after schedule cancellation | No automatic restart, even if a stale local copy exists. |
| IRR-PWR-014 | P0 | Power interruption occurs during an ad-hoc manual session | Session-specific auto-restart choice governs recovery; no station-level default. |
| IRR-PWR-015 | P0 | Power interruption occurs during scheduled session | Schedule's own auto-restart choice governs recovery. |
| IRR-PWR-016 | P1 | Power failure occurs when no session is active | Report station power incident only; nothing is resumed. |
| IRR-PWR-017 | P1 | Battery/UPS supports controller during mains outage | Controller records outage and safely applies policy; battery telemetry and shutdown threshold are recorded. |
| IRR-PWR-018 | P0 | Controller loses power before persisting exact remaining duration | Recovery records uncertainty and uses conservative approved timing; never restarts full original duration blindly. |

### G. Communication loss, offline execution and reconciliation

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-OFF-001 | P0 | Cloud link lost while valid local schedule is stored | Controller continues only within stored authorization and local safety limits. |
| IRR-OFF-002 | P0 | Cloud link lost with no local schedule | No new irrigation begins. |
| IRR-OFF-003 | P0 | Offline schedule reaches hard stop deadline | Controller stops locally without cloud. |
| IRR-OFF-004 | P0 | Offline schedule exceeds maximum runtime | Controller enforces maximum runtime and enters safe state. |
| IRR-OFF-005 | P0 | Offline plan is expired or superseded | Controller refuses to execute it. |
| IRR-OFF-006 | P0 | Cloud cancellation occurs while station is offline | On reconnect, newer cancellation/version prevents stale schedule execution. |
| IRR-OFF-007 | P0 | Device uploads same event twice | Idempotent ingestion; one event in cloud. |
| IRR-OFF-008 | P0 | Device uploads events out of order | Reconciliation uses event IDs and device timestamps; chronology is preserved without corrupting current state. |
| IRR-OFF-009 | P0 | Device reconnects while cloud shows station idle but controller reports running | Reconcile actual state before allowing another start; raise discrepancy alert. |
| IRR-OFF-010 | P0 | Cloud says running but controller reports stopped | Reconcile and close/update event with actual stop evidence; do not continue to show confirmed running. |
| IRR-OFF-011 | P1 | Device restarts while offline | Durable local plan/event journal survives restart; no duplicate start. |
| IRR-OFF-012 | P1 | Local storage is full/corrupt | Controller follows defined safe failure policy; does not execute untracked/unbounded work. |
| IRR-OFF-013 | P1 | Network flaps repeatedly | Backoff/retry and idempotency prevent duplicate commands/events. |
| IRR-OFF-014 | P1 | Delayed start command arrives after a newer stop | Reject stale command by version/sequence ordering. |

### H. Automatic scheduler and timed stop

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-AUTO-001 | P0 | Due schedule is processed once | One claim, one start command, one event. |
| IRR-AUTO-002 | P0 | Two scheduler workers process same due schedule | Atomic claim/lock allows only one to proceed. |
| IRR-AUTO-003 | P0 | Scheduler retries after transaction timeout | Idempotent processing; no duplicate event. |
| IRR-AUTO-004 | P0 | Schedule is cancelled just before claim | Cancellation wins or claim wins according to transaction ordering; never both start and confirmed cancel. |
| IRR-AUTO-005 | P0 | Station power reading false | Start is blocked; schedule remains in defined pending/paused/failed state with reason. |
| IRR-AUTO-006 | P0 | Station power reading missing or stale | Start is blocked; unknown is not coalesced to true. |
| IRR-AUTO-007 | P0 | Station is already busy | Due schedule is not started; explicit defer/fail policy is applied. |
| IRR-AUTO-008 | P0 | Event reaches stop deadline | Local controller stops; cloud reconciles event/schedule after confirmation. |
| IRR-AUTO-009 | P0 | Stop deadline passes while cloud is offline | Local controller still stops. |
| IRR-AUTO-010 | P0 | Stop command/acknowledgement is missing | State becomes uncertain and alert is raised; do not claim completed. |
| IRR-AUTO-011 | P1 | Zero-duration/invalid schedule reaches scheduler | Rejected; no relay command/event. |
| IRR-AUTO-012 | P1 | Scheduler process restarts mid-batch | Claimed work is safely recovered; no duplicate execution. |
| IRR-AUTO-013 | P1 | Legacy cron and RPC both run during migration testing | Shadow/guard strategy proves only one authoritative path can actuate; duplicate starts impossible. |

### I. Cooldown, safety limits and station state

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-SAFE-001 | P0 | Cooldown active and another member starts | Authoritative shared check rejects start. |
| IRR-SAFE-002 | P0 | Client bypasses cooldown and calls API directly | Trusted backend/controller still rejects. |
| IRR-SAFE-003 | P0 | Incoming mains unavailable but relay commanded on | State model reports distinct contradictory/unsafe evidence; no assumption that pump is running. |
| IRR-SAFE-004 | P0 | Relay command accepted but physical feedback remains off | Event is not marked running; command failure/timeout alert. |
| IRR-SAFE-005 | P0 | Relay reports on but controller heartbeat is stale | State is uncertain; alert and safety policy apply. |
| IRR-SAFE-006 | P0 | Controller online, mains absent | Power-loss path, not communication-loss path. |
| IRR-SAFE-007 | P0 | Controller offline, mains status unknown | Unknown; no auto-restart or new start. |
| IRR-SAFE-008 | P1 | Maximum runtime reached unexpectedly | Local hard stop and incident record. |
| IRR-SAFE-009 | P1 | Safety interlock becomes active during irrigation | Controller follows fail-safe stop policy and records reason. |
| IRR-SAFE-010 | P1 | Station's active field and event field disagree | Integrity check detects discrepancy; no silent overwrite. |

### J. Multi-member, authorization, tenant isolation and audit

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-MEM-001 | P0 | Operator A starts irrigation; Manager A and another authorized member observe | All authorized Farm A members see consistent live status. |
| IRR-MEM-002 | P0 | Farm B member queries Farm A station/event/schedule | No data disclosure or mutation; enforced by RLS/trusted service. |
| IRR-MEM-003 | P0 | Operator A is removed while logged in | Subsequent operations are denied immediately; historical actions remain attributed to that user. |
| IRR-MEM-004 | P0 | Former member's historical event is displayed to current authorized members | Original actor identity/history is retained according to privacy policy; no cascade deletion. |
| IRR-MEM-005 | P0 | Viewer attempts every mutating irrigation operation | All denied at trusted boundary, not just hidden in UI. |
| IRR-MEM-006 | P1 | Manager operates station | Allowed and recorded with Manager actor ID. |
| IRR-MEM-007 | P1 | Owner-only member receives operational notification | No routine operational notification unless also Manager or explicitly targeted. |
| IRR-MEM-008 | P1 | Multiple members act on same schedule | Conflict result is consistent and actor-attributed; no last-write-wins corruption. |
| IRR-MEM-009 | P1 | Device-originated offline event syncs | Authenticated device identity is recorded separately from user actor. |
| IRR-MEM-010 | P1 | Member belongs to multiple farms | Farm context scopes all queries and commands; switching farms cannot leak prior tenant data. |

### K. Alerts, acknowledgement and notifications

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-ALT-001 | P1 | Power loss creates alert | One shared farm incident is visible to all authorized members. |
| IRR-ALT-002 | P1 | Operator A acknowledges alert | Only Operator A's acknowledgement changes; other members remain independently unacknowledged. |
| IRR-ALT-003 | P1 | Manager A uses Do Not Disturb | Manager's external notifications are suppressed; other members' delivery is unaffected. |
| IRR-ALT-004 | P1 | User opts out of critical notifications | That user's category delivery is suppressed; underlying alert remains visible in-app. |
| IRR-ALT-005 | P1 | Notification delivery fails | Alert remains visible; delivery failure is not treated as acknowledgement. |
| IRR-ALT-006 | P1 | Alert is resolved by authorized process | Incident resolves independently of each member's acknowledgement state. |
| IRR-ALT-007 | P1 | Viewer is not eligible for general operational notification | No general operational push; specifically targeted notification can still be sent. |
| IRR-ALT-008 | P1 | One user acknowledges alert while another has notifications muted | Neither action changes the other's acknowledgement/delivery state. |

### L. Realtime, history and reporting

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-RT-001 | P1 | Start/stop changes station state | All authorized connected members receive the update within the defined latency target. |
| IRR-RT-002 | P1 | Schedule created/edited/cancelled | Relevant farm members see consistent schedule state. |
| IRR-RT-003 | P1 | Offline events sync after reconnect | Dashboard, station/field history and event list converge on the same reconciled records. |
| IRR-RT-004 | P1 | Pause then resume | History shows two distinct events and one continuous schedule lifecycle. |
| IRR-RT-005 | P1 | Member leaves farm | Historical event attribution remains; access to live farm data is revoked. |
| IRR-RT-006 | P1 | Farm A receives Realtime changes | Farm B subscribers receive no Farm A payloads. |
| IRR-RT-007 | P2 | Large event history is paginated/filtered | Correct chronological results without duplicate/missing entries. |
| IRR-RT-008 | P2 | Timezone changes in client | Stored UTC instants remain stable; only presentation changes. |

## 6. Legacy characterization checklist

Before replacing the old implementation, capture these observations in a disposable copy of the legacy environment. Do not use production for characterization.

| Legacy area | Current evidence | Characterization work still needed |
|---|---|---|
| Manual start/stop | `setRelayState()` writes device status, station active field and event separately | Record exact outcomes on each success/failure boundary; note that event insert/update errors are not consistently propagated. |
| Schedule create/edit | `SlideUpPanel` inserts a pending one-time schedule; edit deactivates old row and inserts replacement | Capture field validation, timestamp rules, duration boundaries and replacement semantics. |
| Conflicts | Client fetches candidate schedules and offers merge/postpone/replace/cancel | Verify exact database filter behaviour, paused/in-progress cases and simultaneous creation race. |
| Pause | Stop path calculates remaining minutes and updates linked schedule | Capture rounding behaviour, one-minute threshold and null duration handling. |
| Resume | `resumeSchedule()` updates relay/station, inserts new event, updates schedule | Inject failures after each write; record inconsistent states possible in legacy flow. |
| Automatic start | Historical cron job plus app-called `process_due_schedules()` | Compare exact predicates and effects; do not run both against a physical device. |
| Automatic stop | Historical cron job selects open events with due non-null `stop_at` | Test events without stop_at and missing/duplicate event cases. |
| Power loss | Historical job 10 inactive in supplied backup | Characterize only in isolated snapshot; missing power reading behaviour is not safe target behaviour. |
| Auto-restart | Immediate-start UI stores value on legacy `device_status`; schedule path does not consistently pass it | Determine all historical SQL variants/semantics; target must use per-session choice. |
| Cooldown | Station screen uses local 30-second timer | Verify timer reset points and app lifecycle; target enforcement must be shared/server/controller-side. |
| Stop-time picker | Helper references `onSetStop`, absent from inspected component props | Verify whether any caller supplies it; do not mark as functional without evidence. |
| Recurrence/templates | UI writes `repeat='none'`; schema/backup has repeat/template fields | Inspect legacy rows, SQL and screens before deciding whether recurrence/template capability is required in v1. |

Characterization output should include sanitized fixtures, timestamps, expected records and observed records. Never include Supabase secrets, auth tokens, personal information or raw production backups in the repository.

## 7. Known legacy defects that must become target regression tests

These are not accepted target behaviours:

1. **Partial manual start:** multiple independent writes can succeed/fail separately. A failed event insert may still result in a success return if device/station updates succeeded.
2. **Partial manual stop:** event close and schedule update results are not all checked consistently.
3. **Partial resume:** several writes are performed; only the device-status update error controls the returned boolean.
4. **Duplicate schedule execution:** app RPC and pg_cron paths overlap; no proven atomic claim/unique active event guard was found in the historical audit.
5. **Unsafe missing-power default:** historical scheduled-start cron uses `COALESCE(has_power, true)`; missing reading can allow a start.
6. **Power status NULL ambiguity:** legacy SQL branches do not treat NULL as confirmed power loss or confirmed restoration.
7. **Client-only cooldown:** another app instance/member/API call can bypass the local timer.
8. **Client-only schedule conflict check:** concurrent users can create overlapping schedules.
9. **Direct database relay-state writes:** no physical relay acknowledgement exists in the checked-in app.
10. **Auto-restart source ambiguity:** legacy device-level and schedule-level fields do not consistently represent the agreed per-session policy.
11. **Stop-time UI callback:** inspected helper references a callback not declared in component props.
12. **No automated regression suite:** package scripts do not currently define a test command.

Each defect should have a regression test that fails against the old unsafe implementation and passes only after the replacement is corrected.

## 8. Execution order and release gates

### Gate 0 — before database reconstruction

- Complete the remaining legacy characterization work.
- Finalize schedule/template/recurrence decisions based on actual usage.
- Agree exact merge/replace semantics and duration rounding.
- Define command, event and schedule transition contracts.
- Create deterministic fixtures and a controllable clock.
- No production schema or hardware changes.

### Gate 1 — database and trusted operation layer

Must pass before app integration:

- all applicable P0 tests in sections A, B, C, D, E, F, G, H, I and J;
- transactional state changes;
- atomic scheduler claim;
- idempotent commands/events;
- RLS/tenant isolation;
- actor attribution and immutable operational history.

### Gate 2 — app integration

Must pass:

- all applicable P1 manual/schedule/conflict/pause/resume flows;
- role-aware user feedback;
- realtime consistency;
- history and audit attribution;
- failure/retry UX with no false success messages.

### Gate 3 — controller and hardware

Must pass all hardware-dependent P0/P1 tests:

- local hard stop and maximum runtime;
- relay command versus physical feedback;
- mains loss versus cloud communication loss;
- UPS/battery behaviour;
- durable offline event log;
- reconnect reconciliation;
- stale/cancelled command rejection;
- power restoration stability and per-session auto-restart.

No real pump should be connected until the hardware safety design, electrical isolation/fail-safe behaviour and commissioning procedure have been reviewed independently.

### Gate 4 — production readiness

- Full regression suite green on clean migration-built database.
- Tenant isolation tests pass for every farm-owned table, RPC and Realtime channel.
- Backup restore drill completed.
- Monitoring/alerting and incident ownership in place.
- Migration/release rollback procedure tested.
- No unresolved P0 defect.

## 9. Test case record template

Use one record per execution. Keep evidence concise and reproducible.

| Field | Value |
|---|---|
| Test ID | e.g. IRR-PWR-008 |
| Build/commit | Exact application/backend/controller versions |
| Environment | Isolated development / hardware-in-loop |
| Fixture IDs | Stable farm/user/station/field IDs |
| Preconditions | State, telemetry freshness, schedule version, permissions |
| Action | Exact request or physical event |
| Expected result | Target acceptance criterion |
| Observed result | Actual response, DB state, controller report |
| Evidence | Sanitized logs, query output, trace/command IDs |
| Result | Pass / Fail / Blocked / Not run / Legacy defect |
| Notes | Failure details and linked issue |

## 10. Related specifications

- [Legacy irrigation workflow audit](irrigation-workflow-audit.md)
- [Irrigation state machine](irrigation-state-machine.md)
- [Database audit](database-audit.md)
- [Proposed schema design](../database/schema-design.md)
- [Logical ER diagram](../database/er-diagram.md)
- [Architecture decision records](decisions/README.md)
- [Implementation inventory](implementation-inventory.md)

**Current execution status:** no test cases in this document have been executed or passed. This is the agreed target test specification to implement as automated and hardware-in-loop coverage.


## 11. Scheduling, manual routing and field-segment acceptance tests

These tests extend the catalogue above and are required before the rebuilt scheduling workflow is accepted. They are target scenarios; none are claimed as executed.

### M. Station timeline and pre-save conflict UX

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-TIME-001 | P0 | Create overlapping schedules for two different fields on the same station | Conflict is detected station-wide; overlapping executable schedules cannot be committed. |
| IRR-TIME-002 | P0 | Create schedules on two different stations for overlapping times | Allowed unless a separately modelled shared-resource constraint applies. |
| IRR-TIME-003 | P0 | First schedule ends exactly when second begins | Accepted as back-to-back using half-open intervals; no false overlap. |
| IRR-TIME-004 | P0 | Two users concurrently create overlapping schedules on one station | Authoritative transaction/lock allows at most one compatible plan; no race-created overlap. |
| IRR-TIME-005 | P1 | User opens a conflict dialog but cancels | No schedule, stop command, event, notification or other mutation is created. |
| IRR-TIME-006 | P1 | Conflict is detected while creating a schedule | Dialog is shown only to the initiating user before persistence; no farm-wide notification is sent for the uncommitted attempt. |
| IRR-TIME-007 | P0 | Existing active irrigation overlaps requested schedule | No silent stop and no overlapping schedule insertion; explicit resolution is required before save. |
| IRR-TIME-008 | P0 | User explicitly chooses immediate stop as part of replacement | Current irrigation is identified and explicit confirmation obtained; actor/reason audited; other relevant members notified only after stop is confirmed. |
| IRR-TIME-009 | P1 | New schedule begins after current run's planned end | It can be saved if all station constraints pass; target-field routing reminder/acknowledgement is still required. |
| IRR-TIME-010 | P0 | User attempts to create a future continuous-pump field hot-swap | Rejected/not offered; future field changes must be separate pump operations. |
| IRR-TIME-011 | P0 | User chooses to continue current irrigation until the next schedule boundary | Current station operation receives an explicit stop deadline at that boundary, physically stops before the next operation, and the next schedule independently passes routing acknowledgement/safety checks; no continuous-pump hot-swap occurs. |

### N. Manual junction indicator and acknowledgement

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-ROUTE-001 | P1 | Mark Field A junction ON for Station 1 | Confirmation warns all other Station 1 junction indicators will be marked OFF; no physical valve command is sent. |
| IRR-ROUTE-002 | P1 | Confirm Field B junction ON | Field B becomes reported ON and all other station junction indicators become reported OFF atomically; actor/time recorded. |
| IRR-ROUTE-003 | P1 | Cancel the indicator confirmation | No indicator changes. |
| IRR-ROUTE-004 | P0 | Reported indicator says target field ON but physical junction is actually elsewhere | App still displays routing reminder; indicator is never treated as proof or telemetry. |
| IRR-ROUTE-005 | P1 | Indicator is unknown/off when user starts now | Reminder shown; explicit acknowledgement required; no hard block solely due to lack of hardware verification. |
| IRR-ROUTE-006 | P1 | User prepares junction indicator well before schedule | Advance indicator selection is allowed; no arbitrary time-proximity expiry is imposed. |
| IRR-ROUTE-007 | P0 | Schedule target/station/occurrence materially changes after acknowledgement | Previous acknowledgement is invalidated; fresh acknowledgement required. |
| IRR-ROUTE-008 | P0 | Scheduled occurrence becomes due without routing acknowledgement | Schedule enters held state; no start command; relevant Operators/Managers notified subject to preferences. |
| IRR-ROUTE-009 | P0 | Indicator is changed after schedule has entered held | Held schedule remains held; indicator change alone does not release/start it. |
| IRR-ROUTE-010 | P1 | User acknowledges a routing reminder | Actor, timestamp, station, target field and operation/schedule occurrence are recorded separately from indicator status. |

### O. Real-time hot-swap and field-segment history

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-SWAP-001 | P0 | Operator hot-swaps Field A to Field B while pump remains running | Previous field segment ends and new segment begins at transition; parent station operation remains continuous. |
| IRR-SWAP-002 | P0 | Inspect history after hot-swap | History shows two field segments, their own times/actors/schedule associations, and one continuous pump operation. |
| IRR-SWAP-003 | P0 | Hot-swap dialog is opened but operator cancels | No field segment transition or active-field mutation. |
| IRR-SWAP-004 | P0 | Destination junction acknowledgement missing | Do not record the destination segment as started; current segment/operation remains unchanged. |
| IRR-SWAP-005 | P0 | Operator reports destination path open before previous path closed | Record ordered acknowledgements; app does not claim sensor verification. |
| IRR-SWAP-006 | P0 | Installation cannot safely maintain a flow path during hot-swap | Hot-swap is not permitted for that installation; stop pump and use a separate operation. |
| IRR-SWAP-007 | P1 | Pump actually stops during a field change | Close parent station operation; do not falsely record continuous operation. |
| IRR-SWAP-008 | P0 | Two operators attempt concurrent field switches | Transaction/version control permits one valid transition; no overlapping field segments. |
| IRR-SWAP-009 | P1 | Hot-swap occurs during an ad-hoc operation | Both segments retain the correct ad-hoc/session provenance and actor history. |
| IRR-SWAP-010 | P1 | Hot-swap occurs during a schedule-associated operation | Each segment references the schedule/session that authorized it; original segment association is not overwritten. |

### P. Held schedule recovery and scheduled execution

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-HELD-001 | P0 | Held schedule is resolved with Start now | Authorized user sees routing reminder and explicitly acknowledges; start uses correct remaining/intended duration; no automatic catch-up. |
| IRR-HELD-002 | P0 | Held schedule is rescheduled | New time is selected explicitly; all station conflicts are rechecked; new occurrence requires routing acknowledgement. |
| IRR-HELD-003 | P0 | Held schedule is cancelled | Schedule is cancelled; unrelated current irrigation is unchanged. |
| IRR-HELD-004 | P0 | No one responds to held schedule | It remains held; no automatic start when station becomes idle or indicator changes. |
| IRR-HELD-005 | P1 | Held schedule notification is suppressed for one member | Shared held state remains visible; other eligible members' preferences/delivery are unaffected. |
| IRR-HELD-006 | P0 | Scheduled start has acknowledgement but target indicator is OFF/unknown | Reminder still shown and acknowledgement is checked; indicator is not treated as proof. |

### Q. Normal completion, extension and upcoming schedule

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-EXT-001 | P0 | Current irrigation completes with no next operation | Pump stops; station operation and field segment close; actual data is committed and realtime views converge. |
| IRR-EXT-002 | P0 | Next schedule exists but is held or fails routing/safety checks | Current operation ends normally; next pump start does not occur. |
| IRR-EXT-003 | P1 | Authorized user stops irrigation early | Actual stop and field segment end recorded; planned duration preserved separately; app views update. |
| IRR-EXT-004 | P0 | User extends current irrigation without schedule conflict | Validate station/field/routing and safety conditions; update intended stop only through trusted operation and audit actor/reason. |
| IRR-EXT-005 | P0 | Extension would conflict with upcoming schedule; user keeps upcoming schedule | Extension is not applied; upcoming schedule remains unchanged. |
| IRR-EXT-006 | P0 | Extension would conflict; user prioritizes current irrigation | Current run is extended only after explicit choice; user must choose a new upcoming-schedule time. |
| IRR-EXT-007 | P0 | User prioritizes current irrigation but cancels new time selection | No displacement is committed; prior schedule and current operation remain consistent. |
| IRR-EXT-008 | P0 | Proposed replacement time conflicts with a third schedule | Rejected/reworked; all schedules are revalidated, not just the first conflict. |
| IRR-EXT-009 | P1 | User requests field change while extending | Real-time hot-swap rules apply; no future hot-swap is created. |

### R. Outcome notifications and audit

| ID | Priority | Scenario | Expected result |
|---|---|---|---|
| IRR-AUD-001 | P1 | User cancels pre-save conflict dialog | No notification is sent to other members. |
| IRR-AUD-002 | P0 | Stop is requested but controller has not confirmed it | Do not notify that irrigation has stopped; show pending/uncertain outcome. |
| IRR-AUD-003 | P1 | Explicit replacement stop is confirmed | Notify eligible relevant members with actor, station, field, reason and actual stop time. |
| IRR-AUD-004 | P0 | Field hot-swap is recorded | Preserve source/destination fields, operator acknowledgements, actor and transition timestamp. |
| IRR-AUD-005 | P0 | Junction indicator is changed | Preserve actor/time and reported-state nature; never record hardware verification. |

## 12. Related specifications

- [Irrigation scheduling and field-routing specification](irrigation-scheduling-specification.md)
- [ADR-0010 — Station scheduling, manual field routing and irrigation segments](decisions/0010-station-scheduling-and-manual-field-routing.md)
- [Legacy irrigation workflow audit](irrigation-workflow-audit.md)
- [Irrigation state machine](irrigation-state-machine.md)
- [Database audit](database-audit.md)
- [Proposed schema design](../database/schema-design.md)
- [Logical ER diagram](../database/er-diagram.md)
- [Architecture decision records](decisions/README.md)
- [Implementation inventory](implementation-inventory.md)

**Current execution status:** no test cases in this document have been executed or passed. This is the target acceptance specification to implement as automated and hardware-in-loop coverage.
