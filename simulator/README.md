# Smart Farm simulator

The simulator speaks the current farm/device/sensor model. It never writes directly to operational tables: database writes go through the trusted ingestion RPCs.

## Safe default

`npm start` runs one **offline dry-run** using the synthetic fixture in `fixtures/demo-farm.json`. It does not connect to Supabase and does not write anything.

Run the built-in tests with:

```sh
npm ci
npm test
```

## Development database mode

Apply mode requires all of the following:

- `SIMULATOR_MODE=apply`
- `SIMULATOR_CONFIRM=I_ACCEPT_DEVELOPMENT_DATABASE_WRITES`
- `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (new Supabase secret key) or legacy `SUPABASE_SERVICE_ROLE_KEY`
- `SIMULATOR_FARM_ID`
- The URL must point to the configured development project ref (`czrzabklbaqtivgjkyno`) or a local Supabase target explicitly allowed in the environment.

The secret key is privileged (equivalent to the legacy service-role key). Set it as `SUPABASE_SECRET_KEY` and keep it only in the ignored local `.env` file; never place it in the Expo app, commit it, or paste it into source control. The simulator scopes inventory lookup to `SIMULATOR_FARM_ID` through the restricted `get_simulator_targets` RPC. It does not need direct SELECT grants on device inventory tables.

The development demo farm's field sensor inventory is provisioned by `supabase/migrations/20261230150000_seed_demo_field_sensor_inventory.sql`: each field gets a simulated sensor node with soil moisture, air temperature, humidity, wind speed, atmospheric pressure, water pressure, and rainfall sensors. These are registered as simulator-only inventory, not physical hardware. Apply mode supplies their readings through `ingest_sensor_reading` with `metadata.simulator = true`; the app then displays them in the field's **Live Ενδείξεις** section. Set `SIMULATOR_FARM_ID` to the ID of `DEMO · Smart Farm Playground` when generating the demo farm's readings.

A single apply tick is the default. Continuous simulation requires the explicit `--watch` argument:

```sh
SIMULATOR_MODE=apply node index.js
SIMULATOR_MODE=apply node index.js --watch
```

## Scenarios

Set `SIMULATOR_SCENARIO` or pass `--scenario=name`.

- `normal`: valid sensor readings and healthy controller reports.
- `suspect_telemetry`: sensor readings marked suspect.
- `drop_telemetry`: emits no telemetry or health reports; existing evidence naturally ages into stale/unknown.
- `delayed_telemetry`: sends a measurement with an older recorded timestamp.
- `duplicate_reading`: retries the same source ID and exact payload to test idempotency.
- `out_of_order`: emits a newer measurement before an older one.
- `drop_telemetry`: emits no telemetry.
- `controller_output_only`: reports a controller output, never independent physical feedback.
- `independent_feedback_on` / `independent_feedback_off`: trusted independent pump feedback.
- `power_loss`: reports mains power unavailable.
- `device_fault`: reports a controller fault.

Unknown sensor measurement types are skipped rather than guessed. The simulator currently generates common soil moisture, temperature, humidity, atmospheric pressure, wind, water pressure, rain, and station mains-power values.

## Safety gates

The following apply-mode scenarios can change operational state and are blocked unless explicitly enabled:

- `independent_feedback_on/off` requires `SIMULATOR_ALLOW_OPERATION_TRANSITIONS=true`.
- `power_loss` and `device_fault` require `SIMULATOR_ALLOW_SAFETY_STOP_TRIGGERS=true`.

These scenarios can complete an operation or queue a safety stop if the selected farm has an active operation. Keep them in isolated development/test data. The simulator does not control physical hardware, but its trusted evidence can affect the development database's operation lifecycle and alerts.

The simulator does not create farms, stations, devices, sensors, actuators, schedules, or operations. The development demo farm's synthetic field-sensor inventory is registered by the dedicated migration above; other inventory must be registered through the app/backend first. For the current test-farm setup, local phone configuration and development workflow, see [`docs/development-guide.md`](../docs/development-guide.md) and [`docs/roadmap.md`](../docs/roadmap.md).
