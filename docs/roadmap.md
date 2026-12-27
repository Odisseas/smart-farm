# Smart Farm — current development roadmap

**Status date:** 2026-12-27  
**Active branch:** `development`  
**Database:** development Supabase project `czrzabklbaqtivgjkyno` (eu-west-1)  
**Production:** no production project is connected or deployed.

This roadmap describes the current reconstruction sequence. Accepted design documents remain the authority for product behaviour; this roadmap tracks implementation milestones.

## Completed

### 1. Multi-tenant database and security foundation
- Versioned Supabase migrations 001–021 are applied to the development project.
- Farm membership, additive roles, invitations, farm-scoped structure, hardware inventory, normalized telemetry, device/actuator evidence, power state, schedules, station operations, field segments, alerts and notifications have database foundations.
- RLS, grants and authorization helpers are in place and have been exercised in CI and development-project smoke tests.
- The development database is currently empty of Auth users, farms and hardware inventory. No demo farm has been created.

### 2. Evidence-aware simulator
- The simulator targets the current farm/device/sensor model.
- Its default is offline dry-run; apply mode is restricted to the known development project and requires explicit confirmation plus a service-role key.
- It obtains inventory through the service-only `get_simulator_targets` RPC and writes only through the trusted telemetry, health and actuator-evidence RPCs.
- Deterministic scenarios cover normal, suspect, delayed, duplicate, out-of-order, silence/drop, controller-output-only, independent actuator feedback, power loss and device faults.
- Simulator tests and CI pass. It does not create farms or inventory and does not control physical hardware.

### 3. Farm-scoped read-only mobile foundation
- PR #18 migrated the Fields and Network read paths.
- PR #19 introduced the evidence-aware simulator and restricted inventory lookup.
- PR #20 migrated Home to the farm-scoped read model and removed legacy dashboard dependencies.
- All three are merged into `development`. App CI runs model tests and an Android JavaScript bundle export successfully.
- The app is not yet a complete operational client. Do not interpret visible read-only status as permission or capability to actuate equipment.

## In progress — next phase

### 4. Registered test farm and simulator integration
1. Create a dedicated test account and farm in the development project.
2. Register clearly labelled simulated field, station, controller, sensors and pump-relay inventory for that farm.
3. Run a normal simulator apply tick and verify that the trusted ingestion RPCs update the expected sensor/device/power evidence.
4. Confirm the mobile app reads those records only within the selected farm.
5. Exercise non-transition scenarios first: suspect, delayed, duplicate, out-of-order, controller-output-only and telemetry silence.
6. Keep independent actuator feedback and safety-stop-triggering scenarios separately gated. Use only the isolated test farm; never connect real hardware.

The farm must be created by an authenticated user through the app so its owner and membership history are valid. The simulator intentionally does not create farms or inventory.

## Next

### 5. Operation and evidence lifecycle integration tests
Using only the isolated test farm and database/simulator test paths:
- Exercise schedule creation, editing, cancellation, holds and explicit resolution.
- Exercise operation start/stop and received evidence, including missing, stale, delayed, duplicated and contradictory reports.
- Test schedule conflicts, manual pause/resume, extension resolution, and displaced schedule choices.
- Verify idempotency, actor attribution, audit history, farm isolation, alerts and member notifications.
- Test disconnected/late evidence and recovery without claiming physical success from command acceptance or controller output.

No real pump, relay or valve will be controlled. Any test that can trigger an operational transition or safety stop stays separately gated.

### 6. First meaningful phone-testing milestone
The first phone smoke test does **not** require hardware or completion of the lifecycle suite:
- Update the local checkout to `development`, install the committed lockfile with `npm ci`, and configure the Expo app with the development project's URL and publishable key.
- Launch Expo and open the app on the phone.
- Sign up / sign in, create or select the test farm, and verify navigation and farm-scoped Home, Fields and Network reads.

For a useful dashboard test, complete phase 4 first so the farm has simulated inventory and telemetry. A login/navigation smoke test can happen earlier. The local setup is documented in [the development guide](development-guide.md).

### 7. Broader product and hardware readiness
After the read-only app and database lifecycle are validated, continue with the remaining operational UI, member/role workflows, notifications, controller communication contract, station-local controller design, offline execution/reconciliation, and hardware safety engineering.

Hardware selection, wiring, electrical safety, physical commissioning and any cost-bearing infrastructure choices require explicit user input. The Raspberry Pi controller and physical sensor/relay integration do not currently exist.

## Guardrails

- Keep all active work on `development`; leave `main` untouched.
- Use only the development Supabase project for test data. Never reset the hosted database.
- Audit existing scheduler state before any scheduler/cron changes.
- A command acceptance or controller output report is not proof of physical actuation.
- Missing, stale, delayed or contradictory evidence remains unknown/unconfirmed.
- The simulator is synthetic test instrumentation, not firmware or a physical controller.
- No hardware is assumed to have been purchased, installed or connected.
