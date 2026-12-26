# ADR-0006 — Normalized sensor readings and tiered retention

- **Status:** Accepted direction; numeric policies remain open
- **Date:** 2026-12-26
- **Decision owners:** Smart Farm project
- **Related:** [schema design](../../database/schema-design.md), [database audit](../database-audit.md)

## Context

The legacy database stores sensor observations in a station-oriented table and has no mature retention/aggregation policy. The historical dump shows that sensor readings were not the source of the unusually large backup; repeated pg_cron execution history was. The new design must still account for future sensor growth.

## Decision

- Model normalized sensor readings, with one row per measurement/observation.
- Sensors belong to devices; a sensor can report directly to the station Pi or through a subordinate module.
- Keep original observation time and server receipt time distinct.
- Retain raw readings for a configurable period.
- Retain validated hourly/daily aggregates substantially longer.
- Retain irrigation events and important operational history long-term by default.
- Protect membership history and audit logs from routine cleanup.
- Give diagnostic logs and temporary synchronization data their own retention policies.
- Validate aggregates before purging eligible raw data.
- Defer user-facing historical sensor export from v1, while keeping future export compatibility in mind.

## Alternatives considered

- One wide row per station containing all sensor values: not selected for the target model because sensors and devices need independent identity/lifecycle.
- Indefinite raw retention without cost/volume assessment: not selected as the default.
- Build historical export immediately: deferred until core functionality and meaningful data exist.

## Consequences

- Sampling rate, expected sensor count and growth must inform numeric retention periods.
- Aggregation jobs need validation, monitoring and idempotency.
- Cleanup must be tenant-scoped, previewable and auditable.
- The platform administrator may initiate controlled cleanup under centrally defined policies; see ADR-0007.

## Open questions

- Exact raw/aggregate retention periods and aggregation intervals.
- Which sensor types require special aggregation semantics or quality flags.

## Related documentation

- [Schema design](../../database/schema-design.md)
- [Database audit](../database-audit.md)
