# Smart Farm — development guide

**Status:** verified against the current `development` branch on 2026-12-27.  
**Scope:** local Expo app development and the evidence-aware simulator against the isolated development Supabase project. This is not a production deployment guide.

## 1. Current development environment

- Repository: `Odisseas/smart-farm`
- Active branch: `development`
- Mobile app: Expo SDK 54 / React Native 0.81 / React 19.
- Simulator: Node.js, using the current farm/device/sensor schema.
- Development Supabase project: `czrzabklbaqtivgjkyno`, region `eu-west-1`.
- Versioned database migrations 001–021 are applied to that project.
- The development database currently has no Auth users, farms or hardware inventory. A test account and farm must be created before simulator apply mode can produce data.

Do not use `main` for active work. Do not point the app or simulator at production. There is no production project configured for this reconstruction.

## 2. Windows: safely update an existing checkout

The previously used local checkout was `E:\DEV PROJECTS\smart-farm`. There was also an isolated worktree at `E:\DEV PROJECTS\smart-farm-pr3`. Those folders may contain local changes; inspect them rather than assuming either is current.

In PowerShell, open the checkout you intend to keep:

```powershell
cd 'E:\DEV PROJECTS\smart-farm'
git status --short
git branch --show-current
git fetch origin
```

If `git status --short` shows changes, inspect them before switching or pulling. Commit or stash anything you want to preserve. In particular, the last recorded local development checkout had changes to `app/package.json` and `app/package-lock.json`; do not overwrite those blindly.

Once the working tree is clean (or your changes are safely preserved):

```powershell
git switch development
git pull --ff-only origin development
git status --short
git log -1 --oneline
```

The current development head includes PR #20. Keep the local branch on `development`; leave `main` untouched.

## 3. Install and run the mobile app

From the repository root:

```powershell
cd app
npm ci
```

Create the local environment file from the example if it does not exist:

```powershell
Copy-Item .env.example .env
```

Set these two values in `app/.env`:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=https://czrzabklbaqtivgjkyno.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_DEVELOPMENT_PUBLISHABLE_KEY
```

Get the publishable key from the development Supabase project's API keys page. A legacy anon key also works, but prefer the publishable key. The app reads these exact environment variable names in `app/lib/supabase.js`.

**Never put a Supabase service-role/secret key in `app/.env` or any mobile app configuration.** The `EXPO_PUBLIC_` prefix makes values part of the client bundle.

Start Expo:

```powershell
npx expo start --tunnel
```

Open the QR code with Expo Go on the phone. Use an Expo Go version compatible with SDK 54. If Expo reports that this project requires a development build, stop there rather than changing native dependencies; the EAS development profile exists, but its signing/build workflow still needs to be verified.

The tunnel solves the phone-to-Metro development connection only. It does not fix a paused/unreachable Supabase project or incorrect environment values. The development project is currently active.

### First account and farm

The development Auth database is currently empty. On the phone:

1. Use the app's sign-up option to create a dedicated Smart Farm development account.
2. Complete email confirmation if Supabase Auth requests it, then sign in.
3. The app will direct you to farm setup. Create a clearly named test farm, for example `Smart Farm Test Lab`, with timezone `Europe/Athens` and country code `GR`.

Farm creation uses the authenticated `create_farm` RPC, which creates the farm, membership and initial Owner role atomically. Do not create a farm by inserting directly into the tables.

At this point you can smoke-test sign-up, login, farm creation, navigation and the empty dashboard. For a useful sensor/dashboard test, register the simulated inventory and run the simulator as described in the current [roadmap](roadmap.md). The simulator intentionally does not create farms or hardware inventory.

## 4. Run the evidence-aware simulator

The simulator is separate from the Expo app. Open another PowerShell terminal:

```powershell
cd 'E:\DEV PROJECTS\smart-farm\simulator'
npm ci
npm test
npm start
```

The default `npm start` is an offline dry-run. It does not connect to Supabase or write data.

### Development apply mode

Apply mode requires:
- `SIMULATOR_MODE=apply`
- `SIMULATOR_CONFIRM=I_ACCEPT_DEVELOPMENT_DATABASE_WRITES`
- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (new Supabase secret key; legacy `SUPABASE_SERVICE_ROLE_KEY` is also accepted)
- `SIMULATOR_FARM_ID`

Create `simulator/.env` locally with the URL and secret key. Obtain the default **Secret key** from the development project's API Keys settings and set it as `SUPABASE_SECRET_KEY`. The simulator also accepts the legacy `SUPABASE_SERVICE_ROLE_KEY` variable. Keep the key only in this ignored local file; never commit it, put it in the Expo app, or share it in chat.

Only use the known development project ref `czrzabklbaqtivgjkyno`. The simulator validates its target URL and obtains inventory through the restricted service-only `get_simulator_targets` RPC. It writes through `ingest_sensor_reading`, `record_device_health` and `record_actuator_evidence`; it does not directly write operational tables.

After the test farm's simulated inventory has been registered, set the farm ID and explicit apply confirmation in PowerShell:

```powershell
$env:SIMULATOR_MODE = 'apply'
$env:SIMULATOR_CONFIRM = 'I_ACCEPT_DEVELOPMENT_DATABASE_WRITES'
$env:SIMULATOR_FARM_ID = 'YOUR_TEST_FARM_UUID'
npm start
```

The default is one tick. Continuous mode requires the explicit `--watch` argument and has a minimum 30-second interval in apply mode:

```powershell
$env:SIMULATOR_INTERVAL_MS = '60000'
npm start -- --watch
```

Begin with `normal`. Do not enable the operation-transition or safety-stop scenario flags during initial setup. The `independent_feedback_on/off` scenarios can change operation lifecycle; `power_loss` and `device_fault` can trigger safety stops. They are reserved for isolated, explicitly gated tests.

### Available scenarios

- `normal`
- `suspect_telemetry`
- `delayed_telemetry`
- `duplicate_reading`
- `out_of_order`
- `drop_telemetry`
- `controller_output_only`
- `independent_feedback_on` / `independent_feedback_off`
- `power_loss`
- `device_fault`

Set a one-off scenario with `npm start -- --scenario=suspect_telemetry` (or set `SIMULATOR_SCENARIO`). Unknown sensor measurement types are skipped rather than guessed.

The simulator is synthetic test instrumentation, not firmware. It does not communicate with physical sensors or control a real pump, relay or valve.

## 5. Tests and validation

From `app/`:

```powershell
npm test
npx expo export --platform android
```

From `simulator/`:

```powershell
npm test
```

GitHub Actions also runs the app model tests and Android JavaScript bundle export. Database migrations are validated against PostgreSQL 17 in CI.

## 6. Environment separation and secrets

- Mobile app: development Supabase URL + publishable/anon key only.
- Simulator: development Supabase URL + secret key (or legacy service-role key), only in local ignored `simulator/.env`.
- Never commit `.env`, tokens, service-role keys, database backups or personal data.
- Never point synthetic simulator writes at a real farm or production database.
- Do not apply `database/legacy_schema_snapshot.sql`; it is a historical reference, not a migration.
- Do not reset the hosted development database. It contains the applied migration history and is the shared test environment.

## 7. Current implementation boundaries

- Home, Fields and Network have farm-scoped read paths. Home uses the evidence-aware dashboard model.
- The app is not yet a complete operational client. Some legacy/detail UI and operational controls still require migration and lifecycle validation.
- The simulator exercises trusted evidence ingestion but is not a controller.
- No Raspberry Pi firmware, physical sensor integration, relay wiring, local offline execution or hardware interlocks are implemented or validated.
- A controller's report or a command acceptance is not proof of physical actuation. Missing, stale, delayed or contradictory evidence remains unknown/unconfirmed.
- Hardware selection, electrical design, physical commissioning and cost-bearing infrastructure choices require explicit review.

## 8. Git workflow

- Pull before starting a work session.
- Keep local changes committed or stashed before pulling GitHub-side edits.
- Do not edit the same file locally and through GitHub at the same time.
- Use feature branches and PRs into `development`.
- Review and merge into `development`; never merge to `main` without an explicit release decision.
