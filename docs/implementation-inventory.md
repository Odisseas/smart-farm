> **Historical baseline warning (2026-12-27):** this inventory was written before the current reconstruction implementation and its original status tables/sequence are now stale. The active status and next milestones are maintained in [roadmap.md](roadmap.md). In particular, migrations 001–021, the evidence-aware simulator, and farm-scoped Home/Fields/Network read paths now exist on `development`. Retain this document as a record of the legacy audit and behaviour that must be preserved; do not use its old “not implemented” tables as a description of the current branch.

# Smart Farm — implementation inventory

**Reviewed branch:** `development`  
**Purpose:** distinguish code that exists today from legacy behaviour, incomplete UI, and agreed future requirements.  
**Caution:** this is a source-tree inspection, not a successful runtime test, security audit or production readiness certification.

## 1. Status definitions

- **Implemented (legacy):** code exists in the current repository and calls the existing legacy Supabase schema. This does not imply it is safe for production or compatible with the target schema.
- **Partial:** some UI/data path exists, but important workflow, validation or backend support is missing.
- **Placeholder:** visible UI or stub exists, but the advertised operation is not implemented.
- **Not implemented:** no corresponding implementation was found in the inspected repository.
- **Design only:** behaviour is specified in project documentation/ADRs but is not implemented in code.

## 2. Runtime components

| Area | Status | Evidence / notes |
|---|---|---|
| Expo / React Native application | Implemented (legacy) | `app/package.json`, Expo Router screens under `app/app/` |
| Supabase client | Implemented (legacy) | `app/lib/supabase.js`; Expo Secure Store session adapter |
| Supabase Auth session | Implemented (legacy) | `app/context/auth.jsx`, login/account screens |
| User profile | Partial | Account screen reads/writes `profiles`; avatar upload uses public Storage URL |
| User preferences | Implemented (legacy) | `UserPreferencesContext.jsx` reads/writes `user_preferences` |
| Weather | Implemented (legacy) | `app/lib/weather.js`, Open-Meteo integration; default coordinates are hardcoded |
| Sensor simulator | Implemented (development tool) | `simulator/index.js`; synthetic readings inserted into legacy `sensor_readings` |
| Raspberry Pi controller | Not implemented | No controller/firmware project found |
| Physical sensors or relay integration | Not implemented | Simulator generates synthetic values; no physical I/O implementation |
| Local buffering/offline station execution | Not implemented | No local controller or durable offline command store |
| Supabase migration framework | Not implemented | No checked-in `supabase/migrations/` or equivalent migration directory |
| Automated test suite / CI | Not identified | Package scripts do not define tests/lint/typecheck; no workflow was identified in the inspected tree |

## 3. App screens and data views

| Feature | Status | Evidence / notes |
|---|---|---|
| Dashboard | Implemented (legacy) | `app/app/(tabs)/index.jsx`; uses shared app data context |
| Fields list/detail | Implemented (legacy) | `fields.jsx`, `field/[id].jsx`; reads legacy field data |
| Pump station list/detail | Implemented (legacy) | `network.jsx`, `station/[id].jsx` |
| Sensor display/history | Implemented (legacy) | Sensor grid and reading queries in `app/lib/api.js` |
| Irrigation history | Implemented (legacy) | Reads `irrigation_events`; display depends on legacy schema |
| Schedule list and controls | Partial / legacy | Schedule UI and CRUD helpers exist; execution is split across client RPC and database cron paths |
| Add Field | Placeholder / incomplete | Add control is present in UI; full creation workflow was not found in inspected screen |
| Add Station | Placeholder | Add control in network screen has no action handler |
| Edit station information | Placeholder | Station detail action button has no handler |
| TAXIS integration | Placeholder | Account screen explicitly displays a “Coming Soon” message |
| Notifications inbox and push delivery | Not implemented as target model | Current app derives dashboard alert banners from latest readings; no full personal inbox/delivery pipeline was found |
| Farm selector / multiple farms | Not implemented | Current data queries are global legacy table reads; no farm-selection flow was found |
| Member invitations / membership management | Not implemented | No member-management flow was found |
| Role-based UI permissions | Not implemented | No complete role-aware client authorization flow was found |
| Multi-member shared Realtime | Partial legacy mechanism | Supabase Realtime subscriptions exist, but target tenant-scoped membership/RLS model is not implemented |
| Account deactivation / farm archive lifecycle | Not implemented | No corresponding lifecycle workflow found |

## 4. Legacy irrigation implementation

The current code contains meaningful irrigation behaviour that must be audited and preserved deliberately:

| Capability | Status | Evidence / caveat |
|---|---|---|
| Manual start/stop UI | Implemented (legacy) | Station detail and RelayCard call `setRelayState()` |
| Field selection before start | Implemented (legacy) | Slide-up panel workflow |
| Schedule creation/editing UI | Partial / legacy | Schedule components and screens exist; full lifecycle requires regression audit |
| Schedule conflict handling | Implemented (legacy, audit required) | Existing app flow includes conflict choices; see irrigation workflow audit |
| Schedule cancellation | Implemented (legacy) | `cancelSchedule()` updates `active=false` |
| Pause/resume | Partial / legacy | Remaining duration and new event logic exist; edge cases and power-loss paths require tests |
| Cooldown protection | Partial / legacy | Client-side cooldown timer is present; server/controller enforcement is not established by that UI |
| Automatic scheduled start/stop | Legacy database automation | Historical DB audit identifies pg_cron jobs and `process_due_schedules()`; current implementation has overlapping execution paths |
| Power-loss pause/recovery | Partial legacy database logic | A historical cron job existed but is inactive in the inspected backup; null telemetry handling has gaps |
| Per-session automatic restart choice | Not implemented to agreed target | Legacy fields/logic are not equivalent to the confirmed session-level policy |
| Station continues safely while cloud is offline | Not implemented | No station-local controller |
| Command acknowledgement vs physical state | Not implemented to target | Client directly updates database relay/status fields; no verified physical acknowledgement channel |
| Idempotent command processing | Not implemented to target | No durable command/acknowledgement protocol found |
| Multi-member actor attribution | Not implemented to target | Legacy operations do not yet implement the agreed membership-history/actor model |

**Do not remove or simplify these legacy workflows during database reconstruction.** The current implementation is not a safe final design, but it is the evidence base for the behaviour-preservation requirement. See [irrigation workflow audit](irrigation-workflow-audit.md) and [state machine](irrigation-state-machine.md).

## 5. Data and security architecture

| Requirement | Status | Notes |
|---|---|---|
| Shared multi-tenant platform | Design only | ADR-0001; target farm ownership/scope not implemented |
| Multiple users per farm | Design only | ADR-0002; no complete membership schema/workflow |
| One user in multiple farms | Design only | No farm context/selector or tenant scoping found |
| Owner, Manager, Operator, Viewer roles | Design only | Permission hierarchy documented; no enforcement model implemented |
| Additive Owner + Manager assignment | Design only | Current target schema draft only |
| RLS tenant isolation | Not implemented to target / must be audited | Current app's legacy policies are not a safe substitute |
| Per-member alert acknowledgement | Design only | Target ERD/ADR only |
| Personal notification preferences and delivery | Design only | Current user preferences are dashboard/threshold settings, not the agreed notification policy |
| Sensor normalization | Design only | Target data model draft; legacy simulator inserts one wide reading record per station |
| Raw/aggregate retention policy | Design only | Retention direction agreed; durations and jobs open |
| Platform administration and controlled cleanup | Design only | ADR-0007; no operational console/job found |
| Field/station assignment history | Design only | ADR-0009; no target history implementation |
| Audit/actor attribution | Partial legacy records; target not implemented | Existing event history exists, but agreed immutable membership attribution model is not in place |

## 6. Known technical issues and risks to track

1. **Legacy schema dependency:** app and simulator depend on the existing tables/columns. They are not compatible with a clean database created from the proposed schema.
2. **Multiple irrigation processors:** client-triggered `process_due_schedules()` and cron automation have overlapping responsibilities. Replace them with one authoritative transactional processor after documenting and testing the legacy behaviour.
3. **Direct status writes:** `setRelayState()` updates `device_status` and `pump_stations` from the app and creates/closes events. A database write is not evidence that a physical relay changed.
4. **Client-side cooldown:** the station detail screen has a local cooldown timer. It is not a substitute for trusted backend/controller enforcement.
5. **Realtime scope:** the app subscribes to legacy tables; secure farm-scoped channels depend on the future tenant/RLS model.
6. **Simulator interval mismatch:** `simulator/package.json` defines `fast` with `INTERVAL_MS=10000`, but `simulator/index.js` hardcodes a five-minute interval.
7. **Hardcoded weather location:** `app/lib/weather.js` contains default coordinates rather than resolving the selected farm/field location.
8. **No automated regression suite identified:** irrigation changes currently lack a repository-defined automated test command.
9. **Placeholder controls:** Add Station and station edit controls are visible but have no completed handlers; TAXIS integration is explicitly marked as coming soon.
10. **No migration bootstrap:** no versioned migration directory was found, so the proposed schema cannot yet be reproducibly deployed from this repository.

## 7. Suggested implementation sequence

This sequence is a recommendation, not a claim that work has begun:

1. Finish legacy workflow and data/security audit; capture every user-visible irrigation path and edge case.
2. Build automated regression tests around the preserved irrigation behaviour.
3. Design and implement versioned multi-tenant migrations, RLS and trusted authorization.
4. Replace overlapping irrigation execution paths with one transactional, idempotent processor while preserving the agreed behaviour.
5. Add membership, role, invitation, actor-attribution and per-member alert acknowledgement models.
6. Implement command records and a station communication contract before connecting physical hardware.
7. Build the Raspberry Pi controller with local safety limits, durable buffering and reconnect reconciliation.
8. Implement personal notifications, per-user preferences and delivery tracking.
9. Add backup/restore drills, retention tooling, monitoring, CI and release controls.
10. Only then progress to production onboarding and hardware commissioning.

## 8. Review limitations

This inventory was prepared from source files and documentation on `development`. It does not include:
- a live query of the current Supabase project;
- a current RLS policy export;
- a fresh database backup;
- execution of the app on a device;
- execution of the simulator;
- a complete end-to-end irrigation test;
- electrical/hardware inspection.

Recheck these statuses when code, database policies or infrastructure change.


## 9. Newly documented scheduling and field-routing target (NOT IMPLEMENTED)

The accepted product behaviour is documented in [irrigation-scheduling-specification.md](irrigation-scheduling-specification.md) and [ADR-0010](decisions/0010-station-scheduling-and-manual-field-routing.md). The following are design requirements only; this inventory does not claim that they exist in the current app or database:

- station-level transactional schedule conflict prevention across all fields served by a station;
- pre-save conflict dialogs and explicit immediate-stop confirmation;
- manual, mutually exclusive station/field junction indicators with actor/time history (no physical junction control or verification);
- explicit routing acknowledgements separate from indicator state, including held scheduled occurrences and Start now / Reschedule / Cancel recovery;
- real-time-only field hot-swapping, represented as sequential field-irrigation segments within one continuous station pump operation;
- prohibition on future automatic hot-swaps;
- manual extension workflow that explicitly resolves conflicts with upcoming schedules;
- outcome-based notifications after confirmed operational changes;
- realtime consistency across station, field, dashboard, schedule and history views.

The current legacy implementation has not been re-audited or modified to implement these newly agreed behaviours. Do not infer completion from the documentation or the existence of legacy scheduling screens.
