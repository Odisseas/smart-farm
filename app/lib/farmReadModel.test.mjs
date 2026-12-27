import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFarmReadModel, getFreshness, refreshFarmReadModelFreshness } from './farmReadModel.mjs';

const farm = 'farm-a';
const now = Date.parse('2026-12-27T12:00:00.000Z');
const empty = () => ({
  fields: [], stations: [], sensors: [], readings: [], devices: [], deviceStates: [],
  actuators: [], actuatorStates: [], powerStates: [], operations: [], segments: [],
  junctions: [], assignments: [], routingAcknowledgements: [], safetySettings: [],
});

test('freshness handles missing, stale, future, fresh and unconfigured thresholds', () => {
  assert.equal(getFreshness(null, 60, now), 'unknown');
  assert.equal(getFreshness('bad', 60, now), 'unknown');
  assert.equal(getFreshness('2026-12-27T11:58:00Z', 60, now), 'stale');
  assert.equal(getFreshness('2026-12-27T12:02:00Z', 60, now), 'clock_skew');
  assert.equal(getFreshness('2026-12-27T11:59:30Z', 60, now), 'fresh');
  assert.equal(getFreshness('2026-12-27T11:59:30Z', null, now), 'unknown');
});

test('requires a farm ID', () => assert.throws(() => buildFarmReadModel({}, null, now), /active farm/i));

test('filters foreign-farm records as a second boundary', () => {
  const input = empty();
  input.fields = [{ id: 'a', farm_id: farm }, { id: 'b', farm_id: 'farm-b' }];
  input.stations = [{ id: 's', farm_id: farm }, { id: 'x', farm_id: 'farm-b' }];
  const model = buildFarmReadModel(input, farm, now);
  assert.deepEqual(model.fields.map(row => row.id), ['a']);
  assert.deepEqual(model.stations.map(row => row.id), ['s']);
});

test('starting is pending and is not reported as running', () => {
  const input = empty();
  input.stations = [{ id: 's', farm_id: farm }];
  input.operations = [{ id: 'op', farm_id: farm, station_id: 's', status: 'starting', created_at: '2026-12-27T11:59:00Z' }];
  assert.equal(buildFarmReadModel(input, farm, now).stations[0].operation.status, 'starting');
});

test('running without complete start evidence becomes uncertain', () => {
  const input = empty();
  input.stations = [{ id: 's', farm_id: farm }];
  input.operations = [{ id: 'op', farm_id: farm, station_id: 's', status: 'running', started_at: '2026-12-27T11:59:00Z', created_at: '2026-12-27T11:59:00Z' }];
  assert.equal(buildFarmReadModel(input, farm, now).stations[0].operation.status, 'uncertain');
});

test('recent start evidence is distinguished from current physical state', () => {
  const input = empty();
  input.stations = [{ id: 's', farm_id: farm }];
  input.safetySettings = [{ farm_id: farm, station_id: 's', telemetry_max_age_seconds: 60 }];
  input.operations = [{
    id: 'op', farm_id: farm, station_id: 's', status: 'running',
    started_at: '2026-12-27T11:59:00Z', start_received_at: '2026-12-27T11:59:01Z',
    created_at: '2026-12-27T11:58:00Z',
  }];
  assert.equal(buildFarmReadModel(input, farm, now).stations[0].operation.status, 'start_confirmed_recent');
  input.operations[0].start_received_at = '2026-12-27T11:58:00Z';
  assert.equal(buildFarmReadModel(input, farm, now).stations[0].operation.status, 'start_evidence_stale');
});

test('controller output is not independent physical confirmation', () => {
  const input = empty();
  input.stations = [{ id: 's', farm_id: farm }];
  input.devices = [{ id: 'd', farm_id: farm, station_id: 's' }];
  input.actuators = [{ id: 'a', farm_id: farm, device_id: 'd', station_id: 's', enabled: true }];
  input.actuatorStates = [{
    actuator_id: 'a', farm_id: farm, desired_state: 'on', reported_state: 'on',
    evidence_type: 'controller_output', reported_at: '2026-12-27T11:59:50Z',
  }];
  input.safetySettings = [{ farm_id: farm, station_id: 's', telemetry_max_age_seconds: 60 }];
  const actuator = buildFarmReadModel(input, farm, now).stations[0].actuators[0];
  assert.equal(actuator.state.reportedState, 'on');
  assert.equal(actuator.state.independentlyConfirmed, false);
});

test('fresh independent feedback is confirmed, but stale feedback is not', () => {
  const input = empty();
  input.stations = [{ id: 's', farm_id: farm }];
  input.devices = [{ id: 'd', farm_id: farm, station_id: 's' }];
  input.actuators = [{ id: 'a', farm_id: farm, device_id: 'd', station_id: 's', enabled: true }];
  input.actuatorStates = [{
    actuator_id: 'a', farm_id: farm, desired_state: 'off', reported_state: 'off',
    evidence_type: 'independent_feedback', reported_at: '2026-12-27T11:59:50Z',
  }];
  input.safetySettings = [{ farm_id: farm, station_id: 's', telemetry_max_age_seconds: 60 }];
  const model = buildFarmReadModel(input, farm, now);
  assert.equal(model.stations[0].actuators[0].state.independentlyConfirmed, true);
  input.actuatorStates[0].reported_at = '2026-12-27T11:58:00Z';
  const stale = buildFarmReadModel(input, farm, now);
  assert.equal(stale.stations[0].actuators[0].state.independentlyConfirmed, false);
});

test('suspect readings are never presented as fresh', () => {
  const input = empty();
  input.fields = [{ id: 'f', farm_id: farm }];
  input.devices = [{ id: 'd', farm_id: farm, station_id: 's' }];
  input.sensors = [{ id: 'sensor', farm_id: farm, device_id: 'd', field_id: 'f', enabled: true }];
  input.readings = [{ id: 'r', farm_id: farm, sensor_id: 'sensor', quality: 'suspect', recorded_at: '2026-12-27T11:59:50Z' }];
  input.safetySettings = [{ farm_id: farm, station_id: 's', telemetry_max_age_seconds: 60 }];
  assert.equal(buildFarmReadModel(input, farm, now).fields[0].sensors[0].freshness, 'suspect');
});

test('latest telemetry is selected per sensor without mixing farm records', () => {
  const input = empty();
  input.fields = [{ id: 'f', farm_id: farm }];
  input.devices = [{ id: 'd', farm_id: farm, station_id: 's' }];
  input.sensors = [{ id: 'sensor', farm_id: farm, device_id: 'd', field_id: 'f', enabled: true }];
  input.readings = [
    { id: 'old', farm_id: farm, sensor_id: 'sensor', quality: 'valid', recorded_at: '2026-12-27T11:50:00Z' },
    { id: 'new', farm_id: farm, sensor_id: 'sensor', quality: 'valid', recorded_at: '2026-12-27T11:59:00Z' },
    { id: 'foreign', farm_id: 'farm-b', sensor_id: 'sensor', quality: 'valid', recorded_at: '2026-12-27T11:59:59Z' },
  ];
  input.safetySettings = [{ farm_id: farm, station_id: 's', telemetry_max_age_seconds: 120 }];
  assert.equal(buildFarmReadModel(input, farm, now).fields[0].sensors[0].latestReading.id, 'new');
});

test('fresh sensor evidence ages into stale without another backend read', () => {
  const input = empty();
  input.fields = [{ id: 'f', farm_id: farm }];
  input.stations = [{ id: 's', farm_id: farm }];
  input.devices = [{ id: 'd', farm_id: farm, station_id: 's' }];
  input.sensors = [{ id: 'sensor', farm_id: farm, device_id: 'd', field_id: 'f', enabled: true }];
  input.readings = [{
    id: 'r', farm_id: farm, sensor_id: 'sensor', quality: 'valid',
    recorded_at: '2026-12-27T11:59:50Z',
  }];
  input.deviceStates = [{
    device_id: 'd', farm_id: farm, reported_health: 'healthy',
    last_received_at: '2026-12-27T11:59:50Z',
  }];
  input.actuators = [{ id: 'a', farm_id: farm, device_id: 'd', station_id: 's', enabled: true }];
  input.actuatorStates = [{
    actuator_id: 'a', farm_id: farm, desired_state: 'on', reported_state: 'on',
    evidence_type: 'independent_feedback', reported_at: '2026-12-27T11:59:50Z',
  }];
  input.powerStates = [{
    station_id: 's', farm_id: farm, mains_status: 'available',
    reported_at: '2026-12-27T11:59:50Z', received_at: '2026-12-27T11:59:51Z',
  }];
  input.operations = [{
    id: 'op', farm_id: farm, station_id: 's', status: 'running',
    started_at: '2026-12-27T11:59:50Z', start_received_at: '2026-12-27T11:59:51Z',
    created_at: '2026-12-27T11:59:00Z',
  }];
  input.safetySettings = [{ farm_id: farm, station_id: 's', telemetry_max_age_seconds: 60 }];
  const initial = buildFarmReadModel(input, farm, now);
  assert.equal(initial.fields[0].sensors[0].freshness, 'fresh');
  assert.equal(initial.stations[0].devices[0].state.health, 'healthy');
  assert.equal(initial.stations[0].actuators[0].state.independentlyConfirmed, true);
  assert.equal(initial.stations[0].power.status, 'available');
  assert.equal(initial.stations[0].operation.status, 'start_confirmed_recent');

  const later = refreshFarmReadModelFreshness(initial, now + 61_000);
  assert.equal(later.fields[0].sensors[0].freshness, 'stale');
  assert.equal(later.stations[0].devices[0].state.health, 'unknown');
  assert.equal(later.stations[0].actuators[0].state.independentlyConfirmed, false);
  assert.equal(later.stations[0].power.status, 'unknown');
  assert.equal(later.stations[0].operation.status, 'start_evidence_stale');
});


test('field read model keeps physical junctions separate from effective assignment history', () => {
  const input = empty();
  input.fields = [{ id: 'f', farm_id: farm }];
  input.stations = [{ id: 's', farm_id: farm, name: 'Station' }];
  input.junctions = [
    { id: 'old', farm_id: farm, field_id: 'f', station_id: 's', reported_status: 'on', updated_at: '2026-12-27T11:00:00Z' },
    { id: 'new', farm_id: farm, field_id: 'f', station_id: 's', reported_status: 'unknown', updated_at: '2026-12-27T11:30:00Z' },
  ];
  input.assignments = [{
    id: 'usual', farm_id: farm, field_id: 'f', station_id: 's',
    assignment_type: 'usual', starts_at: '2026-01-01T00:00:00Z', ends_at: null,
  }];
  input.routingAcknowledgements = [{
    id: 'ack', farm_id: farm, operation_id: 'op', station_id: 's',
    target_field_id: 'f', acknowledgement_type: 'manual_start',
  }];

  const model = buildFarmReadModel(input, farm, now);
  assert.deepEqual(model.fields[0].junctions.map(row => row.id), ['new', 'old']);
  assert.deepEqual(model.fields[0].assignments.map(row => row.id), ['usual']);
  assert.deepEqual(model.fields[0].stations.map(row => row.id), ['s']);
  assert.deepEqual(model.routingAcknowledgements.map(row => row.id), ['ack']);
});
