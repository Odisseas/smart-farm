# ADR-0001 — Shared multi-tenant platform

- **Status:** Accepted
- **Date:** 2026-12-26
- **Decision owners:** Smart Farm project
- **Related:** [ADR-0002](0002-multi-farm-membership-and-roles.md), [architecture](../architecture.md), [schema design](../../database/schema-design.md)

## Context

Smart Farm is intended for multiple independent farmers, not a single user or a single farm. A deployment must allow many farms to use the same application while preventing one farm from seeing or controlling another farm's data.

## Decision

Use one shared application platform and a shared production database/project initially. Farm-owned data is tenant-scoped, and every access path must enforce the active user's membership in the relevant farm.

Maintain a separate development environment for synthetic data and experiments. The data model should not make it impossible to move a farm to a dedicated database/project in the future.

## Alternatives considered

- A separate Supabase project/database for every farm from day one: rejected as the default because it adds operational and cost complexity before scale requires it.
- A single-user/single-farm model: rejected because it excludes the real multi-person farm workflow.

## Consequences

- Every farm-owned record and relationship needs a farm boundary.
- RLS and trusted backend operations must enforce tenant isolation.
- Realtime subscriptions, storage paths, device identity and background jobs must also respect tenant boundaries.
- Cross-tenant administration is a separate platform security domain, not ordinary farm membership.
- Shared infrastructure makes security review and automated isolation tests essential.

## Open questions

- Exact tenant migration/export mechanics if a farm later receives a dedicated deployment.
- Final RLS policy and service-role boundary.

## Related documentation

- [Architecture](../architecture.md)
- [Product behaviour](../product-behaviour.md)
- [Schema design](../../database/schema-design.md)
