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
- Push payloads must not leak cross-tenant information.

## Open questions

- Exact categories/default preferences, quiet-hours timezone handling, push provider/token lifecycle, retry policy and retention.
- Whether preference configuration is global per user, farm-specific, or global with per-farm overrides.

## Related documentation

- [Notifications](../notifications.md)
- [Product behaviour](../product-behaviour.md)
- [Schema design](../../database/schema-design.md)
