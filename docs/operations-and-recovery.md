# Smart Farm — operations and recovery

**Status:** operational policy and readiness checklist.  
**Important:** this repository is not currently a production-ready multi-tenant service. This document distinguishes controls that are agreed design requirements from operational mechanisms that still need implementation and verification.

## 1. Current operational posture

The current repository has an Expo app, a Supabase integration against a legacy schema, and a Node.js simulator. The proposed multi-tenant schema is not deployed as migrations. There is no checked-in station firmware/controller, offline command queue, production deployment automation, or verified restore runbook.

Do not treat the target architecture in the documentation as an already operating service.

## 2. Environment separation

Maintain separate environments with separate credentials and data:

| Environment | Purpose | Data policy |
|---|---|---|
| Local development | App and simulator work | Synthetic/disposable data |
| Shared development Supabase project | Integration testing by developers | Synthetic data only; may be reset |
| Production Supabase project | Real farms, members and operational records | Real data; no experiments or simulator writes |

The agreed initial architecture is one shared production Supabase project for multiple farms, with a separate development project. Tenant isolation is enforced inside the platform; do not create a separate production project per farmer as the default.

Future dedicated deployments for unusually large farms may be considered without changing the product's tenant model.

Environment-specific credentials must never be copied between environments casually. Verify the project URL and environment before any database write, migration, cleanup or simulator run.

## 3. Secrets and access

### Mobile application

The Expo client uses:
- `EXPO_PUBLIC_SUPABASE_URL`
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`

Anything prefixed `EXPO_PUBLIC_` is bundled for client use. The key must therefore be a publishable/anon key, never a service-role key or database password. Security depends on correct RLS and trusted backend operations; hiding UI controls is not authorization.

### Simulator

The simulator currently reads:
- `SUPABASE_URL`
- `SUPABASE_KEY`

The exact credential class and policies required for its legacy table access must be reviewed before use. Run it only against a disposable development project. Do not infer that a key is safe merely because it is stored in a local `.env` file.

### General rules

- Never commit `.env`, database backups, access tokens, service-role keys, signing keys or private user data.
- Keep local environment files out of version control; the repository ignores `.env` files.
- Rotate any credential suspected of exposure. Remove the exposed value from the active system and review access logs; deleting it from Git history alone does not revoke it.
- Use individual developer identities and least privilege.
- Platform administration must be separate from farm membership and protected by strong authentication/MFA when implemented.
- Break-glass access must be exceptional, time-limited, justified and audited.

## 4. Database changes and migrations

There is currently no checked-in Supabase migration directory or deployable replacement schema. The legacy SQL snapshot is reference material only.

Before production database changes are permitted, establish:

1. A version-controlled migration system and migration review process.
2. A clean disposable database that can be built entirely from migrations.
3. Repeatable tests for RLS, RPC privileges, triggers, constraints and indexes.
4. A tested forward migration and rollback/recovery strategy.
5. A pre-change backup and a named operator responsible for the change.
6. A post-change verification checklist covering authentication, tenant isolation, irrigation processing, Realtime and telemetry ingestion.

Never run a proposed schema document or historical snapshot directly against production. A design document is not executable migration SQL.

## 5. Backups and restore readiness

A backup is useful only if it can be restored and verified. Before real farms are onboarded, define and test:

- Backup frequency and retention appropriate to the service's recovery-point objective (RPO).
- Maximum acceptable restoration time (RTO).
- Encryption and access controls for backups.
- Off-project/off-account protection where supported.
- Who can initiate and approve a restore.
- A restore test schedule and evidence log.
- Recovery of database objects, auth configuration, storage objects and any external configuration required by the app.
- A clear decision on point-in-time recovery and provider-managed backup capabilities.

### Restore procedure — policy, not executable commands

1. Declare the incident and stop unrelated deployments, migrations, cleanup jobs and simulator activity.
2. Identify the affected project and the last known-good recovery point.
3. Preserve diagnostic evidence without exposing credentials or personal data.
4. Restore into an isolated recovery project first where feasible.
5. Verify schema/version, row counts, critical relationships, RLS behaviour, authentication and storage references.
6. Reconcile irrigation events and station/controller state before allowing any new operation. Database restoration does not rewind the physical pump or undo activity that happened in the field.
7. Obtain an explicit approval to cut over.
8. Monitor errors, duplicate events, missed telemetry and access isolation after recovery.
9. Record the incident, recovery point, data loss window, actions and follow-up work.

**Do not use this section as a command-by-command restore runbook.** Exact provider settings, backup formats, credentials and recovery commands must be documented and tested against the actual Supabase plan/project before production use.

## 6. Irrigation and station incidents

The future operating model distinguishes:
- incoming mains availability;
- relay commanded state;
- relay-reported/observed physical state;
- controller connectivity and health;
- sensor freshness;
- UPS/battery condition.

Do not infer physical pump state from a database flag or a successful API response. Missing/stale telemetry is unknown. Cloud communication loss is not proof of mains power loss.

For any suspected unsafe irrigation state:

1. Treat the physical state as unconfirmed until independently verified.
2. Use the site's established safe electrical/physical isolation procedure. Do not rely on an app button as an emergency isolation device.
3. Avoid issuing repeated start/stop commands while state is uncertain.
4. Preserve logs, timestamps, command IDs and the last known telemetry.
5. Reconcile actual station activity and event history before resuming automation.

The Raspberry Pi station-local controller, local plan execution, UPS handling, hardware interlocks and offline reconciliation are target requirements only. They are not implemented or validated in this repository. Hardware safety design and commissioning require qualified review.

## 7. Data retention and cleanup

Agreed retention direction:

- Raw sensor readings: configurable retention period.
- Hourly/daily aggregates: retained substantially longer.
- Irrigation events and operational history: long-term retention by default.
- Membership history and audit records: protected from routine cleanup.
- Diagnostic logs and temporary synchronization data: separate retention policies.
- Validate aggregates before purging the raw readings they summarize.

Exact durations and aggregation intervals remain open until sampling rates, storage growth and costs are measured.

Platform-managed cleanup must be centrally governed and tenant-scoped. Before a cleanup run:
- preview eligible records and date range;
- estimate storage recovery;
- exclude protected operational/audit records;
- aggregate and validate where required;
- use idempotent batches and safe retry behaviour;
- audit who initiated, approved and completed the operation.

No production cleanup tooling or retention scheduler is documented as implemented. Do not create an improvised delete job based on this policy.

## 8. Account and farm lifecycle

These are separate processes.

- Removing a member revokes that member's farm access but preserves membership history and authored irrigation events, commands and audit records with original attribution.
- Deactivating an account does not delete farms or historical activity. Ownership must be transferred before owner deactivation.
- Archiving a farm makes it read-only for authorized members; it does not delete member accounts.
- Permanent account/farm deletion is a separate controlled process subject to applicable privacy/legal requirements, safeguards, export opportunity and recovery considerations.
- Before a farm is archived or permanently deleted, active irrigation, pending commands and locally cached controller plans must be safely reconciled.

These lifecycle workflows are design requirements, not verified current app features.

## 9. Incident response checklist

For a security, availability, data-integrity or irrigation incident:

1. **Contain:** protect people and physical equipment first; isolate affected credentials/services if necessary.
2. **Preserve:** capture relevant logs, timestamps, deployment/migration versions and command/event identifiers.
3. **Scope:** identify affected farms, users, devices, tables and time window without exposing unrelated tenant data.
4. **Recover:** use the approved recovery path; do not make destructive changes under pressure without a record and approval.
5. **Verify:** test tenant isolation, authentication, irrigation state reconciliation, Realtime and telemetry freshness.
6. **Communicate:** notify affected parties through the approved incident channel.
7. **Learn:** document cause, impact, recovery, data loss and preventive actions.

The project still needs named incident owners, escalation contacts, communication templates and severity/response targets before production onboarding.

## 10. Operational readiness gates

Do not call the platform production-ready until these are implemented and tested:

- Multi-tenant schema, RLS and trusted authorization.
- Membership, role assignment, invitations and removal lifecycle.
- Single authoritative, transactional irrigation processor.
- Audited command delivery, idempotency and physical acknowledgement.
- Station-local safety limits and offline execution/reconciliation.
- Alerts, per-member acknowledgement and personal notification preferences/delivery.
- Backup, restore and retention procedures with successful drills.
- Monitoring for database growth, scheduled jobs, station connectivity, sync health and backup status.
- CI, release controls, migration verification and incident ownership.

Related documents: [architecture](architecture.md), [database audit](database-audit.md), [irrigation workflow audit](irrigation-workflow-audit.md), [irrigation state machine](irrigation-state-machine.md), [notification model](notifications.md), and [decision log](decisions/README.md).
