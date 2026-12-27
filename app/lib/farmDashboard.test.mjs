import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFarmDashboardModel, getStationOperationLabel } from './farmDashboard.mjs';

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
