const test = require('node:test');
const assert = require('node:assert/strict');
const { applySimulationBatch, loadFarmTargets } = require('../src/adapter');

test('apply adapter writes only through the trusted ingestion RPCs', async () => {
  const calls = [];
  const client = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      return { data: 'ok', error: null };
    },
  };
  const batch = {
    sensorEvents: [{
      deviceId: 'device', sensorId: 'sensor', sourceReadingId: 'source',
      recordedAt: '2026-12-27T12:00:00.000Z', value: 42, quality: 'valid',
      metadata: { simulator: true }, repeatCount: 2,
    }],
    healthEvents: [{
      deviceId: 'device', reportedHealth: 'healthy',
      reportedAt: '2026-12-27T12:00:00.000Z', firmwareVersion: null,
      healthSummary: { simulator: true },
    }],
    actuatorEvents: [{
      deviceId: 'device', actuatorId: 'actuator', sourceEventId: 'event',
      reportedState: 'on', evidenceType: 'controller_output',
      reportedAt: '2026-12-27T12:00:00.000Z', commandId: null,
      metadata: { simulator: true },
    }],
  };

  const result = await applySimulationBatch(client, batch);
  assert.deepEqual(calls.map(call => call.name), [
    'ingest_sensor_reading',
    'ingest_sensor_reading',
    'record_device_health',
    'record_actuator_evidence',
  ]);
  assert.deepEqual(calls[0].args, calls[1].args);
  assert.equal(result.sensorReadings, 1);
  assert.equal(result.duplicateRetries, 1);
  assert.equal(result.healthReports, 1);
  assert.equal(result.actuatorEvidence, 1);
});

test('RPC errors stop the simulator rather than silently continuing', async () => {
  const client = { rpc: async () => ({ data: null, error: { message: 'denied' } }) };
  await assert.rejects(
    applySimulationBatch(client, {
      sensorEvents: [{
        deviceId: 'device', sensorId: 'sensor', sourceReadingId: 'source',
        recordedAt: '2026-12-27T12:00:00.000Z', value: 42, quality: 'valid',
        metadata: {}, repeatCount: 1,
      }],
      healthEvents: [],
      actuatorEvents: [],
    }),
    /Sensor ingestion failed.*denied/,
  );
});

test('target inventory uses the farm-scoped service-only RPC', async () => {
  const calls = [];
  const inventory = {
    farm_id: 'farm-a',
    devices: [{ id: 'device-a', farm_id: 'farm-a' }],
    sensors: [{ id: 'sensor-a', farm_id: 'farm-a' }],
    actuators: [{ id: 'actuator-a', farm_id: 'farm-a' }],
  };
  const client = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      return { data: inventory, error: null };
    },
  };
  const targets = await loadFarmTargets(client, 'farm-a');
  assert.deepEqual(calls, [{ name: 'get_simulator_targets', args: { p_farm_id: 'farm-a' } }]);
  assert.equal(targets.sensors[0].id, 'sensor-a');
});

test('target inventory rejects a mismatched farm response', async () => {
  const client = {
    rpc: async () => ({
      data: { farm_id: 'farm-b', devices: [], sensors: [], actuators: [] },
      error: null,
    }),
  };
  await assert.rejects(loadFarmTargets(client, 'farm-a'), /did not match the requested farm/);
});
