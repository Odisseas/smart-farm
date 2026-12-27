# Smart Farm

Smart Farm is a multi-tenant farm monitoring and irrigation-management application. It is intended to let multiple independent farms use one platform while keeping each farm's fields, stations, devices and operational data isolated.

A farm can have multiple members—such as owners, managers, operators and viewers—and a user may belong to more than one farm.

> **Project status (2026-12-27):** the multi-tenant database foundation (migrations 001–021), evidence-aware simulator, and farm-scoped read-only Home/Fields/Network data paths are implemented on `development`. The next milestone is a registered test farm with simulator-fed telemetry, followed by operation/evidence lifecycle integration tests and first meaningful phone testing. The development database is currently empty of users and farm inventory. No production-ready hardware controller, physical relay control or offline irrigation implementation exists.

## What the project is intended to do

- Monitor farm fields, pump stations, devices and sensor readings.
- Coordinate irrigation schedules and manual irrigation operations.
- Preserve irrigation history and make current activity visible to authorized farm members.
- Support safe operation during cloud connectivity loss through a future station-local controller.
- Provide farm-scoped alerts and personal notifications.
- Enforce tenant isolation and role-based permissions at the data/security boundary, not only in the user interface.

The existing irrigation behaviour is being preserved as a requirement during reconstruction. See the [irrigation workflow audit](docs/irrigation-workflow-audit.md) and [irrigation state-machine specification](docs/irrigation-state-machine.md).

## Current repository

| Path | Contents |
|---|---|
| `app/` | Expo / React Native application using Expo Router |
| `simulator/` | Node.js simulator for farm-scoped telemetry, device health and actuator evidence |
| `docs/` | Audits, behaviour specifications and operational/design documentation |
| `database/` | Legacy schema snapshot, schema design reference and logical ER diagram |
| `supabase/migrations/` | Versioned tenant, hardware, telemetry, scheduling, operations, alerts and security migrations |

There is currently no checked-in `firmware/` implementation. Hardware mentioned in older notes or prototypes must not be assumed to have been purchased, installed or connected.

## Technology currently present

- **Mobile application:** Expo SDK 54, React Native 0.81, React 19 and Expo Router.
- **Backend currently used by the migrated app data paths:** Supabase (PostgreSQL and Auth); farm-scoped reads use the current schema.
- **App data client:** Supabase JavaScript client.
- **Simulator:** Node.js and Supabase JavaScript client; dry-run by default, with explicitly gated development apply mode.

These describe the checked-in project, not an irrevocable choice of the final production architecture. The proposed design is documented separately.

## Development setup

For the current milestone sequence, see the [development roadmap](docs/roadmap.md). For repository-verified local setup, environment variables, phone testing and simulator instructions, see the [Development Guide](docs/development-guide.md).

### Mobile application

Requirements: a supported Node.js installation and the platform tooling needed for the target device (Expo Go or a development build, Android tooling, or a browser).

1. Open a terminal in `app/`.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Configure the public Supabase project URL and anon key as environment variables:

   - `EXPO_PUBLIC_SUPABASE_URL`
   - `EXPO_PUBLIC_SUPABASE_ANON_KEY`

4. Start Expo:

   ```bash
   npx expo start
   ```

   Use the Expo terminal shortcuts or QR code to launch the target platform. The package also defines `npm run android`, `npm run ios` and `npm run web`.

**Important:** use a disposable development Supabase project for experiments. Do not point experimental code or synthetic data at a production farm database. Never put a Supabase service-role key or other privileged secret in the mobile application.

### Sensor simulator

The simulator is a development aid for the current farm/device/sensor schema; it is not station firmware and does not represent a physical controller.

1. Open a terminal in `simulator/`.
2. Install dependencies and run the tests:

   ```bash
   npm ci
   npm test
   ```

3. Run the default offline dry-run:

   ```bash
   npm start
   ```

Apply mode is separately gated and requires the development Supabase URL, a service-role key kept only in the local ignored `simulator/.env`, an explicit confirmation string, and a farm ID. It writes through the trusted ingestion RPCs, not directly to operational tables. The simulator does not create farms or inventory. See the [Development Guide](docs/development-guide.md) before enabling apply mode.

The simulator and the migrated Home/Fields/Network read paths use the current farm-scoped schema. Some remaining app screens and operational workflows are still being migrated; consult the roadmap and implementation notes before assuming a feature is complete.

## Documentation guide

Read these documents in order when becoming familiar with the project:

### Start here

- [Architecture](docs/architecture.md) — system boundaries, cloud and station responsibilities, multi-tenancy and current implementation status.
- [Irrigation state machine](docs/irrigation-state-machine.md) — intended irrigation lifecycle, power-loss recovery, manual pause, offline operation and safety invariants.
- [Irrigation scheduling and field-routing specification](docs/irrigation-scheduling-specification.md) — station-level conflicts, manual junction indicators, real-time hot-swaps, held schedules, extensions and field-segment history.
- [Irrigation regression test plan](docs/irrigation-regression-test-plan.md) — test catalogue and release gates for preserving irrigation behaviour.
- [Notifications](docs/notifications.md) — shared alerts, personal inbox notifications, role eligibility and individual preferences.
- [Architecture decision records](docs/decisions/README.md) — accepted decisions, rationale, consequences and open implementation questions.

### Decision history

- [Decision log](docs/decisions/README.md) — start here to understand why major design choices were made.

### Existing system and database

- [Irrigation workflow audit](docs/irrigation-workflow-audit.md) — legacy app and database behaviour that must be preserved or explicitly reconsidered.
- [Database audit](docs/database-audit.md) — findings from the repository and historical database backup.
- [Legacy schema documentation](docs/database.md) — older database description; read alongside the audit because it contains inaccuracies.
- [Legacy schema snapshot](database/legacy_schema_snapshot.sql) — data-free structural snapshot of the old application schema; reference only, not a migration.
- [Proposed schema design](database/schema-design.md) — draft target data model and confirmed design decisions.
- [Logical ER diagram](database/er-diagram.md) — conceptual entities and relationships.

## Operations and implementation status

- [Implementation inventory](docs/implementation-inventory.md) — what exists in the current code, what is incomplete, and what remains design-only.
- [Operations and recovery](docs/operations-and-recovery.md) — environment separation, secrets, database-change controls, backup/restore readiness and incident response.

## Important design principles

1. **Tenant isolation:** farm-owned data is accessible only to authorized members of that farm.
2. **Multiple members:** a farm is not limited to one user. A user may belong to multiple farms.
3. **Preserve operational behaviour:** schema reconstruction must not silently remove existing irrigation capabilities.
4. **Separate pump and field history:** one continuous station operation may contain multiple field-specific irrigation segments; manual junction status is never treated as hardware proof.
4. **Cloud coordinates; station operates:** the intended architecture uses a local controller at each pump station so safe, pre-authorized operation can continue during cloud outages. This is a target requirement, not an implemented capability.
5. **Commands are not physical outcomes:** a queued command or database state update is not proof that a pump or relay physically changed state.
6. **Alerts are not notifications:** alerts represent shared incidents; notifications are personal recipient-specific messages. Acknowledgement and incident resolution are separate again.
7. **Document before implementing:** confirmed behaviour, unresolved decisions and implementation status must be recorded before database migrations or hardware activation.

## Branch and change policy

- `main` is the protected baseline.
- Active reconstruction and design work takes place on `development`.
- Do not merge to `main` until the changes have been reviewed and tested.
- Keep documentation aligned with the implementation. When behaviour changes, update the relevant specification in the same change.

## Current limitations and cautions

- The current multi-tenant schema is implemented in migrations 001–021 on the development Supabase project; it has not been deployed to a production project.
- The existing database documentation describes a legacy schema and is known to be inaccurate in places.
- Remaining legacy app paths must not be assumed to provide the target multi-tenant security model.
- The simulator generates synthetic telemetry and evidence and must never be treated as real sensor data or physical actuator feedback.
- The target Raspberry Pi station-controller architecture, offline plan execution, hardware interlocks and physical relay control are not implemented or validated.
- The current development database has no test Auth users or farm inventory; create a test account/farm before simulator apply testing.
- Do not apply `database/legacy_schema_snapshot.sql` to a live database.
- Do not commit database backups, credentials, service-role keys, tokens or local `.env` files.

## Project decision status

The schema and behaviour documents distinguish confirmed decisions from open questions. A statement in a design document is not proof that the corresponding feature exists in code. Before implementing a feature, check both its specification and its implementation status.
