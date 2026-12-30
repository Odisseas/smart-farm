import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFarmDashboardModel, getStationOperationLabel, isActiveStationOperation } from './farmDashboard.mjs';

const farmId = 'farm-a';
const now = Date.parse('2026-12-27T12:00:00Z');
const base = () => ({
  farmReadModel: {
    farmId,
    fields: [{ id: 'field-a', name: 'North', farm_id: farmId, sensors: [
      { id: 'sensor-a', freshness: 'fresh' },
      { id: 'sensor-b', freshness: 'stale' },
      { id: 'sensor-c', freshness: 'missing' },
    ] }],
    stations: [{ id: 'station-a', name: 'Well 1', farm_id: farmId, operation: { status: 'start_evidence_stale' }, activeSegments: [] }],
  },
  schedules: [],
  alerts: [],
  recentOperations: [],
});

test('requires a farm-scoped read model', () => {
  assert.throws(() => buildFarmDashboardModel({}), /active farm/i);
});

test('projects only active-farm schedules and separates pending, held and paused', () => {
  const input = base();
  input.schedules = [
    { id: 'next', farm_id: farmId, station_id: 'station-a', field_id: 'field-a', status: 'pending', scheduled_at: '2026-12-27T13:00:00Z' },
    { id: 'held', farm_id: farmId, station_id: 'station-a', field_id: 'field-a', status: 'held', scheduled_at: '2026-12-27T14:00:00Z' },
    { id: 'paused', farm_id: farmId, station_id: 'station-a', field_id: 'field-a', status: 'paused', scheduled_at: '2026-12-27T10:00:00Z' },
    { id: 'foreign', farm_id: 'farm-b', station_id: 'station-a', field_id: 'field-a', status: 'pending', scheduled_at: '2026-12-27T12:30:00Z' },
    { id: 'too-late', farm_id: farmId, station_id: 'station-a', field_id: 'field-a', status: 'pending', scheduled_at: '2026-12-28T12:00:00Z' },
    { id: 'overdue', farm_id: farmId, station_id: 'station-a', field_id: 'field-a', status: 'pending', scheduled_at: '2026-12-27T11:00:00Z' },
  ];
  const result = buildFarmDashboardModel(input, now, 12);
  assert.deepEqual(result.upcomingSchedules.map(row => row.id), ['next']);
  assert.deepEqual(result.overdueSchedules.map(row => row.id), ['overdue']);
  assert.deepEqual(result.heldSchedules.map(row => row.id), ['held']);
  assert.deepEqual(result.pausedSchedules.map(row => row.id), ['paused']);
  assert.equal(result.upcomingSchedules[0].field.name, 'North');
  assert.equal(result.upcomingSchedules[0].station.name, 'Well 1');
});

test('shows open alerts only and orders them by latest occurrence', () => {
  const input = base();
  input.alerts = [
    { id: 'old', farm_id: farmId, status: 'open', severity: 'warning', last_occurred_at: '2026-12-27T10:00:00Z' },
    { id: 'new', farm_id: farmId, status: 'open', severity: 'critical', last_occurred_at: '2026-12-27T11:00:00Z' },
    { id: 'resolved', farm_id: farmId, status: 'resolved', severity: 'critical', last_occurred_at: '2026-12-27T11:30:00Z' },
    { id: 'foreign', farm_id: 'farm-b', status: 'open', severity: 'critical', last_occurred_at: '2026-12-27T11:45:00Z' },
  ];
  const result = buildFarmDashboardModel(input, now);
  assert.deepEqual(result.alerts.map(row => row.id), ['new', 'old']);
  assert.equal(result.summary.criticalAlertCount, 1);
});

test('shows resolved overdue alert context only while the matching schedule version remains overdue', () => {
  const input = base();
  input.schedules = [
    {
      id: 'schedule-a', farm_id: farmId, station_id: 'station-a', field_id: 'field-a',
      status: 'pending', version: 4, scheduled_at: '2026-12-27T11:00:00Z',
    },
    {
      id: 'schedule-b', farm_id: farmId, station_id: 'station-a', field_id: 'field-a',
      status: 'pending', version: 5, scheduled_at: '2026-12-27T10:00:00Z',
    },
  ];
  input.resolvedScheduleAlerts = [
    {
      id: 'resolved-current', farm_id: farmId, schedule_id: 'schedule-a',
      status: 'resolved', source_type: 'schedule', resolved_at: '2026-12-27T11:30:00Z',
      resolved_reason: 'Δεν χρειάστηκε',
      deduplication_key: 'schedule:schedule-a:version:4',
    },
    {
      id: 'resolved-old-version', farm_id: farmId, schedule_id: 'schedule-b',
      status: 'resolved', source_type: 'schedule', resolved_at: '2026-12-27T11:45:00Z',
      resolved_reason: 'Παλιό συμβάν',
      deduplication_key: 'schedule:schedule-b:version:4',
    },
    {
      id: 'foreign', farm_id: 'farm-b', schedule_id: 'schedule-b',
      status: 'resolved', source_type: 'schedule', resolved_at: '2026-12-27T11:50:00Z',
      deduplication_key: 'schedule:schedule-b:version:5',
    },
  ];

  const result = buildFarmDashboardModel(input, now);
  const current = result.overdueSchedules.find(row => row.id === 'schedule-a');
  const oldVersion = result.overdueSchedules.find(row => row.id === 'schedule-b');

  assert.equal(current.resolvedAlert.id, 'resolved-current');
  assert.equal(current.resolvedAlert.resolved_reason, 'Δεν χρειάστηκε');
  assert.equal(oldVersion.resolvedAlert, undefined);
  assert.equal(result.summary.overdueScheduleCount, 2);
});

test('recent operations require terminal state and received end evidence', () => {
  const input = base();
  input.recentOperations = [
    { id: 'done', farm_id: farmId, station_id: 'station-a', status: 'completed', ended_at: '2026-12-27T11:00:00Z', end_received_at: '2026-12-27T11:00:01Z' },
    { id: 'unconfirmed', farm_id: farmId, station_id: 'station-a', status: 'completed', ended_at: '2026-12-27T11:00:00Z', end_received_at: null },
    { id: 'running', farm_id: farmId, station_id: 'station-a', status: 'running', ended_at: null, end_received_at: null },
    { id: 'foreign', farm_id: 'farm-b', station_id: 'station-a', status: 'completed', ended_at: '2026-12-27T11:00:00Z', end_received_at: '2026-12-27T11:00:01Z' },
  ];
  const result = buildFarmDashboardModel(input, now);
  assert.deepEqual(result.recentOperations.map(row => row.id), ['done']);
});

test('summary counts sensor freshness without treating missing telemetry as healthy', () => {
  const result = buildFarmDashboardModel(base(), now);
  assert.deepEqual(result.summary, {
    fieldCount: 1, stationCount: 1, freshSensorCount: 1,
    attentionSensorCount: 1, missingSensorCount: 1,
    openAlertCount: 0, criticalAlertCount: 0, upcomingScheduleCount: 0, overdueScheduleCount: 0,
  });
});

test('running labels never claim that irrigation is physically running', () => {
  assert.equal(getStationOperationLabel('start_confirmed_recent'), 'Η έναρξη επιβεβαιώθηκε πρόσφατα');
  assert.doesNotMatch(getStationOperationLabel('start_confirmed_recent'), /ποτίζει|λειτουργεί τώρα/i);
  assert.match(getStationOperationLabel('start_evidence_stale'), /έχει λήξει/);
});


test('field irrigation uses its static station and displays all attached manual valves', () => {
  const input = base();
  input.farmReadModel.fields[0].station_id = 'station-b';
  input.farmReadModel.fields[0].assignments = [
    { id: 'legacy', farm_id: farmId, field_id: 'field-a', station_id: 'station-a', assignment_type: 'usual' },
  ];
  input.farmReadModel.fields[0].junctions = [
    { id: 'junction-b', station_id: 'station-b', name: 'North valve' },
    { id: 'junction-c', station_id: 'station-b', name: 'Shared valve' },
  ];
  input.farmReadModel.stations.push({
    id: 'station-b', name: 'Physical station', farm_id: farmId,
    operation: { status: 'start_confirmed_recent', record: {
      id: 'operation-b', status: 'running', stop_deadline_at: '2026-12-27T13:00:00Z',
    } },
    activeSegments: [{ id: 'segment-b', operation_id: 'operation-b', field_id: 'field-a' }],
  });
  const result = buildFarmDashboardModel(input, now);
  const irrigation = result.fields[0].irrigation;
  assert.equal(irrigation.assignment, null);
  assert.equal(irrigation.station.id, 'station-b');
  assert.equal(irrigation.assignedStation.id, 'station-b');
  assert.equal(irrigation.status, 'start_confirmed_recent');
  assert.deepEqual(irrigation.junctions.map(row => row.id), ['junction-b', 'junction-c']);
});

test('field irrigation associates a start-pending operation through its preparation acknowledgement', () => {
  const input = base();
  input.farmReadModel.fields[0].station_id = 'station-a';
  input.farmReadModel.stations[0].operation = {
    status: 'starting',
    record: { id: 'operation-a', station_id: 'station-a', status: 'starting' },
  };
  input.farmReadModel.preparationAcknowledgements = [{
    id: 'prep-a', operation_id: 'operation-a', station_id: 'station-a',
    field_id: 'field-a', acknowledgement_type: 'manual_start',
  }];
  const result = buildFarmDashboardModel(input, now);
  assert.equal(result.fields[0].irrigation.status, 'starting');
  assert.equal(result.fields[0].irrigation.operation.id, 'operation-a');
});

test('interrupted operation remains associated with its field for a fresh-preparation resume', () => {
  const input = base();
  input.farmReadModel.fields[0].station_id = 'station-a';
  input.farmReadModel.stations[0].operation = {
    status: 'interrupted',
    record: { id: 'operation-interrupted', station_id: 'station-a', status: 'interrupted' },
  };
  input.farmReadModel.preparationAcknowledgements = [{
    id: 'prep-interrupted', operation_id: 'operation-interrupted',
    station_id: 'station-a', field_id: 'field-a', acknowledgement_type: 'manual_start',
  }];
  const result = buildFarmDashboardModel(input, now);
  assert.equal(result.fields[0].irrigation.status, 'interrupted');
  assert.equal(result.fields[0].irrigation.operation.id, 'operation-interrupted');
});

test('field without a static station connection is explicitly unassigned', () => {
  const result = buildFarmDashboardModel(base(), now);
  assert.equal(result.fields[0].irrigation.status, 'unassigned');
  assert.equal(result.fields[0].irrigation.assignment, null);
});

test('field with a scheduled irrigation exposes its next pending schedule', () => {
  const input = base();
  input.schedules = [{
    id: 'schedule-a', farm_id: farmId, station_id: 'station-a', field_id: 'field-a',
    status: 'pending', scheduled_at: '2026-12-27T13:00:00Z',
  }];
  input.farmReadModel.fields[0].station_id = 'station-a';
  const result = buildFarmDashboardModel(input, now);
  assert.equal(result.fields[0].irrigation.status, 'scheduled');
  assert.equal(result.fields[0].irrigation.nextSchedule.id, 'schedule-a');
});

test('due pending schedule prompts the operator to prepare valves now', () => {
  const input = base();
  input.farmReadModel.fields[0].station_id = 'station-a';
  input.schedules = [{
    id: 'due', farm_id: farmId, station_id: 'station-a', field_id: 'field-a',
    status: 'pending',
    scheduled_at: '2026-12-27T11:55:00Z',
    scheduled_end_at: '2026-12-27T12:55:00Z',
  }];
  const result = buildFarmDashboardModel(input, now);
  assert.equal(result.fields[0].irrigation.status, 'preparation_due');
});

test('held schedule awaiting preparation remains actionable at its due time', () => {
  const input = base();
  input.farmReadModel.fields[0].station_id = 'station-a';
  input.schedules = [{
    id: 'held-due', farm_id: farmId, station_id: 'station-a', field_id: 'field-a',
    status: 'held',
    hold_reason: 'field_preparation_acknowledgement_required',
    scheduled_at: '2026-12-27T11:55:00Z',
    scheduled_end_at: '2026-12-27T12:55:00Z',
  }];
  const result = buildFarmDashboardModel(input, now);
  assert.equal(result.fields[0].irrigation.status, 'preparation_due');
});

test('due held preparation takes priority over a later pending schedule', () => {
  const input = base();
  input.farmReadModel.fields[0].station_id = 'station-a';
  input.schedules = [
    {
      id: 'future', farm_id: farmId, station_id: 'station-a', field_id: 'field-a',
      status: 'pending', scheduled_at: '2026-12-27T13:00:00Z',
      scheduled_end_at: '2026-12-27T14:00:00Z',
    },
    {
      id: 'held-due', farm_id: farmId, station_id: 'station-a', field_id: 'field-a',
      status: 'held', hold_reason: 'field_preparation_acknowledgement_required',
      scheduled_at: '2026-12-27T11:55:00Z',
      scheduled_end_at: '2026-12-27T12:55:00Z',
    },
  ];
  const result = buildFarmDashboardModel(input, now);
  assert.equal(result.fields[0].irrigation.status, 'preparation_due');
  assert.equal(result.fields[0].irrigation.nextSchedule.id, 'held-due');
});

test('expired pending schedule is not presented as ready for valve preparation', () => {
  const input = base();
  input.farmReadModel.fields[0].station_id = 'station-a';
  input.schedules = [{
    id: 'expired', farm_id: farmId, station_id: 'station-a', field_id: 'field-a',
    status: 'pending',
    scheduled_at: '2026-12-27T10:00:00Z',
    scheduled_end_at: '2026-12-27T11:00:00Z',
  }];
  const result = buildFarmDashboardModel(input, now);
  assert.equal(result.fields[0].irrigation.status, 'overdue');
});



test('active operation detection includes normalized running evidence states', () => {
  const cases = [
    ['start_confirmed_recent', 'running'],
    ['start_evidence_stale', 'running'],
    ['uncertain', 'running'],
    ['starting', 'starting'],
    ['stop_pending', 'stop_pending'],
    ['state_uncertain', 'state_uncertain'],
  ];
  for (const [modelStatus, recordStatus] of cases) {
    assert.equal(isActiveStationOperation({ operation: { status: modelStatus, record: { status: recordStatus } } }), true, modelStatus);
  }
  assert.equal(isActiveStationOperation({ operation: { status: 'interrupted', record: { status: 'interrupted' } } }), false);
  assert.equal(isActiveStationOperation({ operation: { status: 'none', record: null } }), false);
});
