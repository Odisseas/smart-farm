# ADR-0005 — Separate farm alerts from personal notifications

- **Status:** Accepted
- **Date:** 2026-12-26
- **Decision owners:** Smart Farm project
- **Related:** [notifications](../notifications.md), [schema design](../../database/schema-design.md), [ER diagram](../../database/er-diagram.md)

## Context

A farm incident may be relevant to every authorized member, but not every member should receive the same interruption. Members also need independent acknowledgement and notification preferences. A single shared notification/read state cannot represent these requirements.

## Decision

Keep these concepts separate:

1. **Alert:** one shared farm-scoped incident, visible to all members authorized to view farm alerts.
2. **Alert acknowledgement:** one acknowledgement per member and alert. One member's action never acknowledges for another.
3. **Notification:** a personal inbox item addressed to one recipient. An alert sent to several members produces separate recipient records.
4. **Delivery attempt:** channel-specific attempt/outcome, such as push.
5. **Preferences:** per-user category/channel opt-in/out, quiet hours and silent/Do Not Disturb mode.

Role eligibility is additive: Operator gets operational notifications by default; Manager inherits Operator eligibility and receives relevant management notifications; Owner gets relevant ownership notifications and gets operational notifications only when also Manager; Viewer gets individually targeted/relevant notifications rather than the general operational stream by default. Explicit targeting may add a recipient.

Every member independently controls critical notifications as well as other categories/channels. There is no mandatory critical-notification bypass. Silent/quiet mode suppresses that user's configured external interruptions only. Eligible in-app inbox items remain available. One member's preferences never affect another.

Suppressed external delivery is not delivery, reading, acknowledgement or incident resolution. Alert visibility is not removed by personal notification preferences.

## Alternatives considered

- One shared notification per alert: rejected because recipients need independent read state and delivery history.
- Force critical alerts through quiet hours/opt-outs: rejected because each member controls their own notification experience.
- Hide alerts when notifications are silenced: rejected because alert visibility is a shared farm operational record.
- Treat notification delivery as acknowledgement: rejected because they represent different actions.

## Consequences

- Recipient selection and preference evaluation happen per user.
- In-app inbox creation must be preserved even when external channels are suppressed.
- Delivery retries must not duplicate inbox items.
- Alert resolution, per-member acknowledgement, inbox read state and channel delivery status require separate fields/records.
- The `farm.alerts.acknowledge` permission is available to Owner, Manager, Operator and Viewer; each acknowledgement is personal.
- The `farm.alerts.resolve` permission is Manager-only. Resolution requires a reason and writes immutable alert-event history; it never creates acknowledgements for other members.
- Push payloads must not leak cross-tenant information.

## V1 implementation decisions (migration 019)

- Categories are `power`, `irrigation`, `safety`, `connectivity`, `device_health` and `administration`.
- Missing preference rows default to in-app enabled and push/email disabled. Preferences are per user, category and channel.
- Preference scope is global per user for v1; there are no per-farm overrides.
- Quiet-hours settings use an IANA timezone stored with the user's settings. Quiet hours and silent mode do not suppress eligible in-app inbox items.
- Critical categories remain subject to the same personal opt-out rules; no mandatory bypass exists.
- Migration 019 implements the operational Manager/Operator stream. Owner-only, management-specific and individually targeted Viewer notifications are not yet fanned out; explicit targeting and those event classes remain future work.
- The provider-ready delivery table is present, but no push/email provider, token lifecycle, worker, retry or external delivery attempt is implemented. No delivery is claimed.
- Invitation events remain in the existing invitation-specific outbox rather than being silently moved into the operational inbox.

## Remaining open questions

- Push provider/token lifecycle, retry/backoff, delivery retention and notification/alert retention.
- Whether future management/ownership/Viewer event classes need additional role-specific defaults or farm-level overrides.

## Related documentation

- [Notifications](../notifications.md)
- [Product behaviour](../product-behaviour.md)
- [Schema design](../../database/schema-design.md)
