import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFarmReadModel, getFreshness } from './farmReadModel.mjs';

const farmA = 'farm-a';
const now = Date.parse('2026-12-27T12:00:00.000Z');

test('freshness distinguishes missing, stale, future, and fresh evidence', () => {
  assert.equal(getFreshness(null, 60, now), 'unknown');
  assert.equal(getFreshness('not-a-date', 60, now), 'unknown');
  assert.equal(getFreshness('2026-12-27T11:58:00.000Z', 60, now), 'stale');
  assert.equal(getFreshness('2026-12-27T12:00:30.000Z', 60, now), 'clock_skew');
  assert.equal(getFreshness('2026-12-27T11:59:30.000Z', 60, now), 'fresh');
  assert.equal(getFreshness('2026-12-27T11:59:30.000Z', null, now), 'unknown');
});

test('read model refuses to build without an active farm', () => {
  assert.throws(() => buildFarmReadModel({}, null, now), /active farm/i);
});

test('read model filters foreign-farm rows even if a query returns them', () => {
  const model = buildFarmReadModel({
    fields: [
      { id: 'field-a', farm_id: farmA, name: 'North' },
      { id: 'field-b', farm_id: 'farm-b', name: 'Other farm' },
    ],
    stations: [{ id: 'station-a', farm_id: farmA, name: 'Pump' }],
    sensors: [],
    readings: [],
    devices: [],
    deviceStates: [],
    actuators: [],
    actuatorStates: [],
    powerStates: [],
    operations: [],
    segments: [],
    junctions: [],
    safetySettings: [],
  }, farmA, now);

  assert.deepEqual(model.fields.map(field => field.id), ['field-a']);
  assert.deepEqual(model.stations.map(station => station.id), ['station-a']);
});

test('a command-like operation is never treated as confirmed running', () => {
  const model = buildFarmReadModel({
    fields: [],
    stations: [{ id: 'station-a', farm_id: farmA, name: 'Pump' }],
    sensors: [],
    readings: [],
    devices: [],
    deviceStates: [],
    actuators: [],
    actuatorStates: [],
    powerStates: [],
    operations: [{
      id: 'op-a', farm_id: farmA, station_id: 'station-a',
      status: 'starting', created_at: '2026-12-27T11:59:00.000Z',
    }],
    segments: [],
    junctions: [],
    safetySettings: [],
  }, farmA, now);

  assert.equal(model.stations[0].operation.status, 'starting');
});

test('running operation without both start evidence timestamps is uncertain', () => {
  const model = buildFarmReadModel({
    fields: [],
    stations: [{ id: 'station-a', farm_id: farmA, name: 'Pump' }],
    sensors: [],
    readings: [],
    devices: [],
    deviceStates: [],
    actuators: [],
    actuatorStates: [],
    powerStates: [],
    operations: [{
      id: 'op-a', farm_id: farmA, station_id: 'station-a',
      status: 'running', started_at: '2026-12-27T11:59:00.000Z',
      created_at: '2026-12-27T11:59:00.000Z',
    }],
    segments: [],
    junctions: [],
    safetySettings: [],
  }, farmA, now);

  assert.equal(model.stations[0].operation.status, 'uncertain');
});

test('only fresh independent feedback confirms an actuator state', () => {
  const model = buildFarmReadModel({
    fields: [],
    stations: [{ id: 'station-a', farm_id: farmA, name: 'Pump' }],
    sensors: [],
    readings: [],
    devices: [{ id: 'device-a', farm_id: farmA, station_id: 'station-a' }],
    deviceStates: [],
    actuators: [{ id: 'act-a', farm_id: farmA, station_id: 'station-a', device_id: 'device-a', name: 'Pump relay' }],
    actuatorStates: [{
      actuator_id: 'act-a', farm_id: farmA, desired_state: 'on',
      reported_state: 'on', evidence_type: 'controller_output',
      reported_at: '2026-12-27T11:59:50.000Z',
    }],
    powerStates: [],
    operations: [],
    segments: [],
    junctions: [],
    safetySettings: [{ farm_id: farmA, station_id: 'station-a', telemetry_max_age_seconds: 60 }],
  }, farmA, now);

  assert.equal(model.stations[0].actuators[0].state.reportedState, 'on');
  assert.equal(model.stations[0].actuators[0].state.independentlyConfirmed, false);
});

test('suspect telemetry is not marked fresh even when recent', () => {
  const model = buildFarmReadModel({
    fields: [{ id: 'field-a', farm_id: farmA, name: 'North' }],
    stations: [],
    sensors: [{
      id: 'sensor-a', farm_id: farmA, field_id: 'field-a',
      device_id: 'device-a', enabled: true,
    }],
    readings: [{
      id: 'reading-a', farm_id: farmA, sensor_id: 'sensor-a',
      quality: 'suspect', recorded_at: '2026-12-27T11:59:50.000Z',
    }],
    devices: [{ id: 'device-a', farm_id: farmA, station_id: 'station-a' }],
    deviceStates: [],
    actuators: [],
    actuatorStates: [],
    powerStates: [],
    operations: [],
    segments: [],
    junctions: [],
    safetySettings: [{ farm_id: farmA, station_id: 'station-a', telemetry_max_age_seconds: 60 }],
  }, farmA, now);

  assert.equal(model.fields[0].sensors[0].freshness, 'suspect');
});
