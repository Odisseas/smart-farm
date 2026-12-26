# ADR-0007 — Separate platform administration from farm membership

- **Status:** Accepted direction; identity implementation remains open
- **Date:** 2026-12-26
- **Decision owners:** Smart Farm project
- **Related:** [schema design](../../database/schema-design.md), [ER diagram](../../database/er-diagram.md)

## Context

The platform operator needs visibility into infrastructure health and resource usage across tenants. That does not require routine access to farm-sensitive content and must not be confused with being a farm Owner.

## Decision

Platform administration is a separate security domain, not a fifth farm role. A platform administrator is not automatically a member of any farm.

Platform administrators may inspect global operational/resource metrics such as farm counts, database/table/index size, storage growth, device connectivity, sync health, job failures and backup status.

They do not receive routine unrestricted access to farm-sensitive content or personal operational records. They may initiate controlled tenant-scoped maintenance/cleanup under centrally defined policy. Cleanup must be previewable, estimate impact, preserve protected records, be auditable and support safe retries. A break-glass support path, if implemented, is narrow, temporary, justified and fully audited. Protect platform accounts with strong authentication and separate credentials.

## Alternatives considered

- Give platform administrators the Owner role on every farm: rejected because it conflates platform operations and tenant authority.
- Allow unrestricted browsing of tenant content for routine resource monitoring: rejected as unnecessary and privacy-invasive.
- Allow arbitrary history deletion: rejected; retention and cleanup must be centrally governed and audited.

## Consequences

- Platform identity/authorization must not rely on ordinary farm membership.
- Cross-tenant maintenance must be explicitly scoped and audited.
- Retention policies are centrally managed while user notification preferences remain personal.
- Platform admin actions need their own audit attribution.

## Open questions

- Separate auth identity versus protected platform-role mapping.
- Exact MFA, break-glass approval and maintenance authorization workflow.

## Related documentation

- [Schema design](../../database/schema-design.md)
- [ER diagram](../../database/er-diagram.md)
