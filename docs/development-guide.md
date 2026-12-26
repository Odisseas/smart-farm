# Smart Farm — development guide

**Status:** repository-verified setup notes for the current `development` branch.  
**Scope:** local development of the existing Expo app and legacy-schema simulator. This is not a production deployment guide.

## 1. Before you start

The repository currently contains two runnable JavaScript projects:

- `app/`: Expo SDK 54 / React Native 0.81 application.
- `simulator/`: Node.js process that writes synthetic readings to the legacy Supabase schema.

There is no root-level application package. The root `package.json` is effectively empty; install and run dependencies from the relevant subdirectory.

You need:

- Git.
- Node.js and npm compatible with the installed Expo SDK and dependencies. The repository does not currently pin a Node.js version in `.nvmrc`, `.node-version` or `engines`; use a currently supported LTS release and record/pin the tested version when the team verifies it.
- A Supabase project matching the **legacy schema** for the current app/simulator workflows.
- Expo Go or a suitable development build for device testing. Android/iOS native tooling is needed only for the corresponding native workflows.

Do not assume the proposed replacement schema is available. It is still a design draft and there are no checked-in Supabase migrations for it.

## 2. Clone and select the working branch

```bash
git clone https://github.com/Odisseas/smart-farm.git
cd smart-farm
git switch development
git pull
```

Keep reconstruction work on `development`. Do not merge to `main` without review and testing.

## 3. Run the mobile app

Open a terminal in `app/`:

```bash
cd app
npm install
```

Create `app/.env` from the checked-in example:

```bash
# Windows PowerShell
Copy-Item .env.example .env

# macOS / Linux
cp .env.example .env
```

Set the two variables in `app/.env`:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY
```

The client reads these exact names in `app/lib/supabase.js`. Missing values cause the app to throw during Supabase client initialization.

Start Expo:

```bash
npx expo start
```

The package also defines:

```bash
npm run android
npm run ios
npm run web
```

Use the Expo CLI output/QR code to open the app on a compatible device or simulator. The repository has an EAS configuration with development, preview and production build profiles, but the existence of those profiles does not mean that credentials, signing, submissions or a release pipeline have been configured and verified.

### App configuration notes

- Expo project configuration is in `app/app.json`.
- Expo Router is the application entry point.
- Supabase Auth sessions use an Expo Secure Store adapter.
- The configured Supabase key is exposed to the client by the `EXPO_PUBLIC_` prefix. It must be a publishable/anon key protected by correctly configured database policies. **Never put a service-role key or other privileged secret in the app.**
- The current app queries the legacy tables and columns described in the database audit. A new/empty Supabase project will not work merely by adding its URL and key.

## 4. Run the sensor simulator

The simulator is separate from the Expo app. Open another terminal in `simulator/`:

```bash
cd simulator
npm install
```

Create `simulator/.env`:

```dotenv
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_KEY=YOUR_DEVELOPMENT_KEY
```

The simulator reads these exact names through `dotenv` in `simulator/index.js`. The key required depends on the legacy project's access policies. Inspect those policies and use the least-privileged credential that can perform the required reads/inserts. Do not copy a service-role key into the mobile app. Keep simulator credentials local and use a disposable development project only.

Run it:

```bash
npm start
```

The current implementation:
- fetches all rows from `pump_stations`;
- generates one synthetic reading per station;
- inserts into `sensor_readings`;
- runs immediately at startup and then every five minutes.

**Known issue:** `simulator/package.json` defines a `fast` script that sets `INTERVAL_MS=10000`, but `simulator/index.js` currently hardcodes the interval to five minutes and never reads `process.env.INTERVAL_MS`. Therefore `npm run fast` does not currently change the interval. Do not rely on it for testing until the code is fixed.

The simulator is not firmware, does not communicate with physical sensors, and does not model a real pump controller. Its generated readings must never be confused with real measurements.

## 5. Working safely with Supabase

Until the replacement database and authorization model are implemented:

1. Use a separate development Supabase project for experiments.
2. Keep any production project credentials out of local test configuration.
3. Do not point the simulator at production. It inserts synthetic readings.
4. Do not apply `database/legacy_schema_snapshot.sql` as a migration. It is a historical structural reference, not a complete deployable schema.
5. Do not assume the current app's legacy access policies provide the intended multi-tenant isolation. The multi-farm model and its RLS design are not yet implemented.
6. Do not run ad-hoc SQL against a live farm database without a reviewed backup and rollback plan.

## 6. Useful code locations

| Path | Responsibility |
|---|---|
| `app/app/` | Expo Router screens and routes |
| `app/components/` | Reusable UI, including irrigation controls |
| `app/context/auth.jsx` | Supabase Auth session state |
| `app/context/AppDataContext.jsx` | Dashboard data and Realtime subscriptions |
| `app/context/UserPreferencesContext.jsx` | User preference loading/saving |
| `app/lib/supabase.js` | Supabase client configuration |
| `app/lib/api.js` | Legacy database queries and irrigation operations |
| `app/lib/weather.js` | Open-Meteo weather integration |
| `simulator/index.js` | Synthetic telemetry generator |
| `database/legacy_schema_snapshot.sql` | Historical schema reference only |
| `docs/irrigation-workflow-audit.md` | Legacy irrigation behaviour to preserve |
| `docs/irrigation-state-machine.md` | Target irrigation lifecycle and safety invariants |

## 7. Tests and validation

At the time this guide was written:

- `app/package.json` has start/platform scripts but no test, lint, type-check or build-validation script.
- `simulator/package.json` has start/fast scripts but no automated test script.
- No CI workflow or automated regression suite was identified in the repository tree.
- The TypeScript configuration exists, but the application source is primarily JavaScript/JSX; its presence is not proof of type-check coverage.

For changes to irrigation behaviour, manual happy-path testing is not enough. The eventual regression suite must cover at least start, stop, schedule due/stop, conflict handling, pause/resume, remaining duration, power loss, stale telemetry, duplicate processing, reconnect/reconciliation and concurrent member actions. The detailed expected behaviour is in the state-machine specification.

## 8. Git workflow

- Pull before starting a work session.
- Keep local changes committed or stashed before pulling GitHub-side edits.
- Do not edit the same file locally and through GitHub at the same time.
- Review the diff before committing.
- Push to `development`; leave `main` untouched until an explicit release/review decision.

## 9. Known gaps

This guide intentionally does not invent a production setup. The following still need to be established and tested:

- A pinned Node.js/npm toolchain.
- A reproducible legacy development database setup or sanitized seed.
- A replacement Supabase migration system and clean-database bootstrap.
- Automated tests, linting and CI.
- Verified EAS credentials/build/release steps.
- A safe, least-privilege simulator credential and policy.
- A working configurable simulator interval.
- A real station controller and hardware commissioning procedure.
