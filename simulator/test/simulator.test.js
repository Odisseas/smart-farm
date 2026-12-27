const test = require('node:test');
const assert = require('node:assert/strict');
const demoFarm = require('../fixtures/demo-farm.json');
const { generateSimulationBatch, sampleSensorValue } = require('../src/generator');
const { APPLY_CONFIRMATION, assertScenarioAllowed, parseConfig } = require('../src/config');

const now = new Date('2026-12-27T12:00:00.000Z');

test('normal batch is deterministic for the same seed and timestamp', () => {
  const first = generateSimulationBatch(demoFarm, { seed: 'repeatable', now });
  const second = generateSimulationBatch(demoFarm, { seed: 'repeatable', now });
  assert.deepEqual(first, second);
  assert.equal(first.sensorEvents.length, 3);
  assert.equal(first.healthEvents[0].reportedHealth, 'healthy');
});

test('unsupported sensor measurement types are skipped, not guessed', () => {
  const random = () => 0.5;
  assert.equal(sampleSensorValue({ measurement_type: 'unrecognised_sensor' }, random, 'normal'), null);
  const targets = { devices: demoFarm.devices, sensors: [{ ...demoFarm.sensors[0], measurement_type: 'unknown_type' }], actuators: [] };
  const batch = generateSimulationBatch(targets, { seed: 'unknown', now });
  assert.equal(batch.sensorEvents.length, 0);
  assert.equal(batch.skippedSensors.length, 1);
});

test('suspect scenario marks sensor evidence suspect', () => {
  const batch = generateSimulationBatch(demoFarm, { scenario: 'suspect_telemetry', seed: 'suspect', now });
  assert.ok(batch.sensorEvents.length > 0);
  assert.ok(batch.sensorEvents.every(event => event.quality === 'suspect'));
});

test('telemetry silence emits no new readings; delayed telemetry preserves its old measurement time', () => {
  const silent = generateSimulationBatch(demoFarm, { scenario: 'drop_telemetry', seed: 'silent', now });
  const delayed = generateSimulationBatch(demoFarm, { scenario: 'delayed_telemetry', seed: 'delayed', now });
  assert.equal(silent.sensorEvents.length, 0);
  assert.equal(silent.healthEvents.length, 0);
  assert.ok(Date.parse(delayed.sensorEvents[0].recordedAt) < now.getTime() - 14 * 60 * 1000);
});

test('duplicate scenario marks an exact retry for the same source ID and payload', () => {
  const batch = generateSimulationBatch(demoFarm, { scenario: 'duplicate_reading', seed: 'duplicate', now });
  assert.ok(batch.sensorEvents.every(event => event.repeatCount === 2));
  assert.ok(batch.sensorEvents.every(event => event.sourceReadingId && event.recordedAt && event.value !== null));
});

test('out-of-order scenario emits a newer event before an older event', () => {
  const batch = generateSimulationBatch(demoFarm, { scenario: 'out_of_order', seed: 'order', now });
  assert.equal(batch.sensorEvents.length, 6);
  assert.ok(Date.parse(batch.sensorEvents[0].recordedAt) > Date.parse(batch.sensorEvents[1].recordedAt));
});

test('power loss scenario only flips station-level mains sensors to zero', () => {
  const batch = generateSimulationBatch(demoFarm, { scenario: 'power_loss', seed: 'power', now });
  const mains = batch.sensorEvents.find(event => event.sensorId === demoFarm.sensors[1].id);
  const soil = batch.sensorEvents.find(event => event.sensorId === demoFarm.sensors[0].id);
  assert.equal(mains.value, 0);
  assert.ok(soil.value > 0);
});

test('controller output is distinct from independent actuator feedback', () => {
  const output = generateSimulationBatch(demoFarm, { scenario: 'controller_output_only', seed: 'output', now });
  const feedback = generateSimulationBatch(demoFarm, { scenario: 'independent_feedback_on', seed: 'feedback', now });
  assert.equal(output.actuatorEvents[0].evidenceType, 'controller_output');
  assert.equal(feedback.actuatorEvents[0].evidenceType, 'independent_feedback');
});

test('mains sensor attached to a field is skipped instead of sent to the RPC', () => {
  const sensor = { ...demoFarm.sensors[1], field_id: demoFarm.sensors[0].field_id };
  const batch = generateSimulationBatch({ ...demoFarm, sensors: [sensor] }, { seed: 'invalid-mains', now });
  assert.equal(batch.sensorEvents.length, 0);
  assert.match(batch.skippedSensors[0].reason, /station-level/);
});

test('apply mode is dry-run by default and requires explicit dev confirmation', () => {
  assert.equal(parseConfig({}).mode, 'dry-run');
  assert.throws(() => parseConfig({
    SIMULATOR_MODE: 'apply',
    SUPABASE_URL: 'https://czrzabklbaqtivgjkyno.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
    SIMULATOR_FARM_ID: demoFarm.farmId,
  }), /SIMULATOR_CONFIRM/);
  const config = parseConfig({
    SIMULATOR_MODE: 'apply',
    SIMULATOR_CONFIRM: APPLY_CONFIRMATION,
    SUPABASE_URL: 'https://czrzabklbaqtivgjkyno.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
    SIMULATOR_FARM_ID: demoFarm.farmId,
  });
  assert.equal(config.mode, 'apply');
});

test('apply mode accepts the current Supabase secret key variable', () => {
  const config = parseConfig({
    SIMULATOR_MODE: 'apply',
    SIMULATOR_CONFIRM: APPLY_CONFIRMATION,
    SUPABASE_URL: 'https://czrzabklbaqtivgjkyno.supabase.co',
    SUPABASE_SECRET_KEY: 'sb_secret_test',
    SIMULATOR_FARM_ID: demoFarm.farmId,
  });
  assert.equal(config.serviceRoleKey, 'sb_secret_test');
});

test('new Supabase secret key takes precedence when both key variables are present', () => {
  const config = parseConfig({
    SIMULATOR_MODE: 'apply',
    SIMULATOR_CONFIRM: APPLY_CONFIRMATION,
    SUPABASE_URL: 'https://czrzabklbaqtivgjkyno.supabase.co',
    SUPABASE_SECRET_KEY: 'sb_secret_new',
    SUPABASE_SERVICE_ROLE_KEY: 'legacy_test',
    SIMULATOR_FARM_ID: demoFarm.farmId,
  });
  assert.equal(config.serviceRoleKey, 'sb_secret_new');
});

test('apply mode refuses an unexpected Supabase project', () => {
  assert.throws(() => parseConfig({
    SIMULATOR_MODE: 'apply',
    SIMULATOR_CONFIRM: APPLY_CONFIRMATION,
    SUPABASE_URL: 'https://production-project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
    SIMULATOR_FARM_ID: demoFarm.farmId,
  }), /Refusing non-development Supabase target/);
});

test('operation transitions and safety-stop scenarios require separate opt-ins', () => {
  const operation = parseConfig({
    SIMULATOR_MODE: 'apply',
    SIMULATOR_CONFIRM: APPLY_CONFIRMATION,
    SUPABASE_URL: 'https://czrzabklbaqtivgjkyno.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
    SIMULATOR_FARM_ID: demoFarm.farmId,
    SIMULATOR_SCENARIO: 'independent_feedback_on',
  });
  assert.throws(() => assertScenarioAllowed(operation), /SIMULATOR_ALLOW_OPERATION_TRANSITIONS/);

  const safety = parseConfig({
    SIMULATOR_MODE: 'apply',
    SIMULATOR_CONFIRM: APPLY_CONFIRMATION,
    SUPABASE_URL: 'https://czrzabklbaqtivgjkyno.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
    SIMULATOR_FARM_ID: demoFarm.farmId,
    SIMULATOR_SCENARIO: 'power_loss',
  });
  assert.throws(() => assertScenarioAllowed(safety), /SIMULATOR_ALLOW_SAFETY_STOP_TRIGGERS/);
});

test('device fault scenario is also guarded as a safety-stop trigger', () => {
  const config = parseConfig({
    SIMULATOR_MODE: 'apply',
    SIMULATOR_CONFIRM: APPLY_CONFIRMATION,
    SUPABASE_URL: 'https://czrzabklbaqtivgjkyno.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
    SIMULATOR_FARM_ID: demoFarm.farmId,
    SIMULATOR_SCENARIO: 'device_fault',
  });
  assert.throws(() => assertScenarioAllowed(config), /SIMULATOR_ALLOW_SAFETY_STOP_TRIGGERS/);
});

test('apply mode enforces a minimum telemetry interval', () => {
  assert.throws(() => parseConfig({
    SIMULATOR_MODE: 'apply',
    SIMULATOR_CONFIRM: APPLY_CONFIRMATION,
    SUPABASE_URL: 'https://czrzabklbaqtivgjkyno.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
    SIMULATOR_FARM_ID: demoFarm.farmId,
    SIMULATOR_INTERVAL_MS: '1000',
  }, ['--watch']), /at least 30000/);
});
