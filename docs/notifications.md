# Smart Farm — alerts and notifications

**Status:** confirmed product behaviour; the v1 operational-alert and personal-inbox database implementation is merged to `development`. The in-app inbox, category preferences and per-member acknowledgement UI are implemented. Push/email provider integration remains deferred.  
**Branch:** `development`  
**Purpose:** define the difference between shared farm incidents and personal notifications, including role eligibility and per-user controls.

## 1. Core distinction

An **alert** and a **notification** are not the same thing.

- An **alert** represents an incident or condition affecting a farm. It is shared and visible to all members authorized to view farm alerts.
- A **notification** is a personal message/inbox entry addressed to one particular user.
- A **delivery attempt** records whether a notification was attempted through a channel such as push.
- An **acknowledgement** records that a particular member has acknowledged the underlying alert.
- **Resolution** records that the underlying incident is no longer active.

These lifecycles must not be collapsed into one status.

Examples:
- A station loses mains power: create one farm alert. Eligible members may each receive their own notification.
- A Manager acknowledges the alert: only that Manager's acknowledgement changes. The alert remains visible and unacknowledged for other members.
- The power issue is fixed: resolve the shared alert. This does not imply every member acknowledged it.
- A member has enabled silent mode: their external interruptions are suppressed, but eligible in-app inbox entries remain available.

## 2. Logical entities

The following entities belong in the v1 logical model:

### `alerts`

One record per shared farm incident.

Expected information includes:
- farm;
- category and severity;
- source (station, device, sensor or platform process where applicable);
- occurrence time and relevant context;
- status and resolution time/actor;
- stable deduplication key;
- links to related station, field, device, schedule, event or command where applicable.

The alert is not duplicated once per recipient.

### `alert_acknowledgements`

One record per alert/member acknowledgement.

- Unique constraint on alert and member.
- Store acknowledgement timestamp and, where useful, the action/source.
- A member's acknowledgement never changes another member's acknowledgement.
- Acknowledgement does not resolve the incident.
- Preserve attribution and history if membership later ends.

### `notifications`

One record per recipient-specific inbox item.

Expected information includes:
- farm, when farm-related;
- recipient user;
- optional linked alert;
- notification type/category/severity;
- concise title and message or a structured payload/reference;
- creation and read timestamps;
- recipient-selection reason (for example `operator_operational`, `manager_administrative`, `owner_critical` or `explicit_target`);
- stable idempotency/deduplication key.

If an alert is sent to three eligible recipients, create three recipient-specific notification records linked to the same alert. Do not create a single shared notification whose read state is ambiguous.

Notifications may also represent non-alert events, such as an invitation, membership change or ownership transfer.

### `notification_deliveries`

Records channel-specific delivery attempts and outcomes.

Potential channels:
- `in_app` — the persistent personal inbox;
- `push` — external device notification;
- `email` — possible future channel.

Track status, attempt count, timestamps, provider reference/error and retry information. Delivery attempts must be idempotent and must not create duplicate inbox items.

The in-app inbox is the persistent record. A push provider accepting a request is not necessarily proof that a person saw it.

### `user_notification_preferences`

Personal preferences owned by one user, not shared farm settings.

The model must support:
- per-category opt-in/out, including critical notifications;
- per-channel opt-in/out;
- quiet hours and timezone;
- a convenient silent/Do Not Disturb mode;
- clear defaults for new users.

Preferences apply only to that user's notifications. One member's silent mode must never suppress another member's notifications. Silent/quiet mode suppresses external interruptions but does not remove eligible in-app inbox entries. An explicit category opt-out may suppress that category for that user; the shared alert remains visible in the farm alert view to all authorized members.

## 3. Default role eligibility

Role-based eligibility is additive. Manager is an Operator with elevated privileges; Owner is a separate ownership responsibility.

| Membership role | Operational notifications | Management notifications | Ownership notifications |
|---|---|---|---|
| Operator | Yes by default | No, unless explicitly targeted | No, unless explicitly targeted |
| Manager | Yes; inherits Operator | Relevant management/admin items | No, unless explicitly targeted |
| Owner | No, unless also Manager | Only if separately eligible/targeted | Relevant ownership items |
| Viewer | Individually targeted/relevant only | Individually targeted/relevant only | Individually targeted/relevant only |

A member may hold both Owner and Manager responsibilities. Role eligibility is the union of the applicable roles, not a mutually exclusive single-role decision.

Explicit personal targeting may add a recipient regardless of their default role eligibility. Being authorized to view a shared alert does not automatically make a member a notification recipient.

## 4. Personal preferences, silent mode and critical notifications

**Every member controls their own notification experience.**

- A user may opt in or out of critical notifications.
- A user may silence external interruptions while sleeping or away from duty.
- Quiet hours and Do Not Disturb apply to that user's configured channels only.
- There is no mandatory critical-notification bypass of a user's explicit opt-out or quiet mode.
- A Manager opting out does not affect Operators, other Managers or Owners.
- A Viewer opting out does not change alert visibility for other members.
- Preferences never delete, resolve or hide the shared farm alert.

### In-app inbox behaviour

Eligible notifications remain in the user's in-app inbox even when:
- silent mode is enabled;
- quiet hours are active;
- push notifications are disabled;
- the user has opted out of external delivery channels.

Do not mark an externally suppressed notification as delivered. Do not confuse suppression with reading or acknowledgement.

The implementation must preserve this invariant: silent/quiet mode does not suppress creation or visibility of an eligible in-app inbox item. External delivery suppressed by silent mode or quiet hours is recorded as not sent/suppressed rather than delivered. A separate explicit category opt-out may suppress that category's notification for that user, but never hides or resolves the underlying shared alert.

## 5. Lifecycle and state separation

Keep these states independent:

1. **Alert lifecycle:** open, investigating/acknowledged if that is later adopted as an incident-wide state, resolved. Individual acknowledgement must remain separate.
2. **Per-member acknowledgement:** unacknowledged or acknowledged, with timestamp and actor.
3. **Notification inbox lifecycle:** unread or read.
4. **Recipient eligibility:** selected by role rules or explicit targeting.
5. **Preference outcome:** allowed or suppressed for a given user/channel/category.
6. **Delivery lifecycle:** pending, attempted, accepted/sent, failed, retrying or suppressed, with channel-specific semantics.

Opening a notification may mark that notification read. It must not automatically acknowledge the linked alert unless a deliberate, explicit product interaction says so.

Delivery does not acknowledge an alert. Acknowledgement does not resolve an alert. Resolving an alert does not rewrite delivery history.

## 6. Alert categories and examples

Initial categories to support in the domain model:

| Category | Example occurrences | Typical importance |
|---|---|---|
| Power | Mains lost; mains restored | Warning / critical depending on impact |
| Irrigation | Unexpected stop; failed start; completed run | Informational / warning / critical |
| Connectivity | Station controller offline; module communication lost; sync failure | Warning |
| Device health | Low UPS battery; controller overheating; device fault | Warning / critical |
| Safety | Stop not confirmed; unexpected relay state; safety interlock fault | Critical |
| Administration | Invitation, membership change, ownership transfer, farm archived | Event-dependent |

Severity and recipient eligibility are different dimensions. A critical alert is visible to authorized members, but the notification is sent only to eligible/targeted recipients who have not opted out of the relevant delivery.

Do not generate an alert/notification for every raw sensor measurement. Use validated conditions, persistence thresholds, deduplication and rate limiting to avoid notification floods.

## 7. Example: Manager goes to sleep

A farm has one Manager and two Operators.

1. A mains failure occurs at a pump station.
2. The system creates one shared farm alert.
3. Role rules select the Manager and both Operators for operational notification.
4. The Manager has enabled silent mode. Their in-app notification is retained, but their configured external interruptions are suppressed.
5. Both Operators have notifications enabled and receive their own notifications.
6. Each member can acknowledge the alert independently.
7. When power returns and the station is safe, the incident is resolved according to the alert lifecycle. Resolution does not fabricate acknowledgements.

The Manager's preferences never change the Operators' notification delivery.

## 8. Delivery and reliability requirements

- Create recipient-specific inbox items with stable idempotency keys.
- Avoid duplicate inbox entries when an alert is reprocessed or delivery is retried.
- Retry transient external delivery failures according to channel policy.
- Record suppression separately from delivery success.
- Keep recipient and delivery attribution after membership ends.
- Do not expose one farm's alert or notification content to another farm.
- Do not put secrets or sensitive device credentials in push payloads.
- Push payloads should carry a safe reference; the authenticated app fetches authorized details.
- A provider response is evidence of a delivery attempt/outcome, not proof that the user read the notification.
- In-app inbox history remains available independently of external channel status.

## 9. Open implementation decisions

These are not reasons to weaken the confirmed behaviour; they are details to settle during schema/API design:

1. Exact category taxonomy and whether categories need subcategories.
2. Default preference values for a newly invited member.
3. Whether users configure preferences globally, per farm, or both. The confirmed requirement is that preferences are personal and never affect another member; a global setting may be supplemented by farm-specific overrides if needed.
4. Timezone source and daylight-saving handling for quiet hours.
5. Whether notification content is stored as rendered text, structured data, or both.
6. Retention period for read inbox items and delivery diagnostics.
7. Push token registration, rotation and multiple-device handling.
8. Exact delivery retry/backoff and provider selection.
9. Whether informational notifications are batched or summarized.


## 10. V1 database implementation choices

Migration 019 implements the first operational-alert and personal-inbox slice.

### Data and access boundaries

- `alerts` stores one shared farm-scoped incident; `alert_events` records immutable event history and idempotent source-event keys.
- `alert_acknowledgements` stores one acknowledgement per alert and membership period, including the acting user. Acknowledgement does not resolve an alert.
- `notifications` stores a separate inbox item for each recipient and event. Read state is personal and independent of acknowledgement.
- Active farm members can read shared alerts and acknowledgement history. A recipient can read/update their own inbox item only while their farm membership remains active; ending membership revokes that farm's inbox and alert access immediately.
- Notification preferences and quiet-hours settings are global personal settings, not farm-managed settings. A user can never change another member's preferences.
- Invitation lifecycle events remain in the existing invitation-specific outbox. Migration 019 does not repurpose that outbox or yet unify non-operational invitation notifications.

### Defaults and personal controls

- Missing preference rows mean **in-app enabled** and **push/email disabled**.
- Category/channel preferences are independently stored per user. An explicit in-app category opt-out suppresses that user's inbox item; it does not hide or resolve the shared alert and does not affect another recipient.
- Silent mode and quiet hours are stored with the user's IANA timezone. They do not suppress eligible in-app inbox items.
- Push/email delivery is not configured. The delivery table is provider-ready, but no delivery jobs/attempts are created and no external delivery is claimed until a trusted provider-backed worker exists.
- Critical categories remain subject to the same personal opt-out rules; there is no mandatory critical-notification bypass.

### Operational event sources

Alerts are created from trusted, committed state/evidence history, not from user intent or raw telemetry:

- Confirmed operation interruptions, stop failures, confirmed stops and recovery outcomes are derived from `station_operation_history`.
- Held schedules and failed scheduled starts are derived from `irrigation_schedule_history`, including a start that fails physical confirmation and leaves the schedule held.
- Station mains-power loss/restoration is derived from validated `station_power_state` transitions backed by trusted sensor readings.
- Ordinary start/stop requests, queued commands, command acknowledgements and controller-output reports do not claim physical actuation. A safety-stop request can create a critical **confirmation pending** alert; failure to queue that stop or independent feedback that still reports the pump on also creates a critical safety alert. Independent actuator feedback remains the evidence for a confirmed pump state. Repeated pump-on evidence updates the same incident; only the first such report fans out a new inbox item.
- Schedule alerts are scoped to immutable schedule versions, so a later hold after rescheduling creates a fresh incident while the previous version's alert remains in history. Alert-event source keys and recipient inbox idempotency keys prevent retries from duplicating events or inbox items. Replaying a source event does not inflate the incident occurrence count.
- Operational notifications are sent to active Managers and Operators by default. Manager inherits Operator eligibility; an Owner receives the operational stream only when also assigned Manager. Viewers are not included in the general operational stream by default.

This is the initial operational slice, not a complete notification platform: explicit targeting for other event types, invitation inbox fan-out, push-token registration, provider selection, retry/backoff and external delivery execution remain future work.

### Current app workflows

- Account → Notifications provides the recipient's active-farm inbox, read/unread state, mark-all-read and global per-category in-app preferences. Missing preference rows continue to default to enabled in-app delivery.
- Home alert cards provide per-member acknowledgement using the established `acknowledge_farm_alert(alert_id, note)` RPC. The action never resolves or hides the shared alert.
- Manual alert resolution is Manager-only, requires a reason, records an immutable `alert_events` entry and sends a resolution inbox item to eligible Managers and Operators. Resolution is independent of every member's acknowledgement and inbox read state.
- The permission `farm.alerts.resolve` is granted to Managers only. Owner remains a distinct role; an Owner who also holds Manager receives the permission through the Manager role.

## 11. Related specifications

- [Architecture](architecture.md)
- [Irrigation state machine](irrigation-state-machine.md)
- [Irrigation workflow audit](irrigation-workflow-audit.md)
- [Schema design](../database/schema-design.md)
- [ER diagram](../database/er-diagram.md)
