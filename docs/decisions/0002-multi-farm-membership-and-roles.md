# ADR-0002 — Multi-farm membership and additive roles

- **Status:** Accepted
- **Date:** 2026-12-26
- **Decision owners:** Smart Farm project
- **Related:** [ADR-0001](0001-multi-tenant-platform.md), [product behaviour](../product-behaviour.md), [schema design](../../database/schema-design.md)

## Context

A farm is operated by more than one person. Owners, managers, operators and viewers need different permissions, and a person may work with multiple farms. Manager responsibilities include operational work as well as elevated administration. Ownership is a distinct responsibility.

## Decision

- A farm can have multiple members; a user can belong to multiple farms.
- Roles are assigned within each farm membership, not globally to the account.
- The four role responsibilities are Owner, Manager, Operator and Viewer.
- Manager inherits all Operator permissions and adds management permissions.
- Owner is a separate ownership/administrative responsibility. An Owner may also hold Manager.
- Role eligibility is additive; the data model must support Owner + Manager simultaneously rather than forcing every membership into one mutually exclusive role value.
- Owner can transfer ownership; Manager cannot.
- A farm must always have at least one Owner.
- Owner/Manager can invite by email with a proposed role. The invitee must authenticate and explicitly accept; pending invitations grant no farm access.
- Leaving/removing membership revokes access but preserves membership history and authored operational records with original attribution.

The agreed permission summary is: Owner has ownership and farm-administration authority; routine irrigation-operation permissions require an additional Operator or Manager role. Manager inherits Operator permissions and manages farm configuration and non-Owner membership but cannot transfer ownership. Operator monitors and operates irrigation and has full schedule control, but cannot administer farm assets. Viewer is read-only.

## Alternatives considered

- One role per membership: rejected because it cannot represent an Owner who is also Manager without awkward special cases.
- A single account-wide role: rejected because users may have different responsibilities in different farms.
- One user per farm: rejected because it defeats shared real-time operation.

## Consequences

- Authorization checks must evaluate the union of assigned roles.
- Role assignment changes must be audited.
- Ownership transfer must be atomic and cannot leave a farm ownerless, including under concurrent requests.
- Historical actor attribution must survive membership departure.
- UI visibility is not an authorization boundary.

## Open questions

- Exact permission matrix for individual administrative actions and safety settings.
- Invitation token lifecycle and account/email edge cases.
- Whether membership roles are represented by a join table or an equivalent constrained structure.

## Related documentation

- [Product behaviour](../product-behaviour.md)
- [Schema design](../../database/schema-design.md)
- [ER diagram](../../database/er-diagram.md)
