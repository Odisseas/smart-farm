import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countOpenIncidents,
  filterAndSortNotifications,
  getNotificationIncidentStatus,
} from './notificationInbox.mjs';

const rows = [
  { id: 'old-info', alert_id: 'a1', severity: 'info', read_at: null, created_at: '2026-12-30T10:00:00Z', alert: { status: 'resolved' } },
  { id: 'active-warning', alert_id: 'a2', severity: 'warning', read_at: '2026-12-30T10:00:00Z', created_at: '2026-12-30T09:00:00Z', alert: { status: 'open' } },
  { id: 'active-critical', alert_id: 'a3', severity: 'critical', read_at: null, created_at: '2026-12-30T08:00:00Z', alert: { status: 'open' } },
  { id: 'repeat-active', alert_id: 'a3', severity: 'warning', read_at: null, created_at: '2026-12-30T11:00:00Z', alert: { status: 'open' } },
];

test('classifies notifications by linked incident status, not read state', () => {
  assert.equal(getNotificationIncidentStatus(rows[1]), 'open');
  assert.equal(getNotificationIncidentStatus(rows[0]), 'resolved');
});

test('open filter includes only notifications linked to open incidents', () => {
  assert.deepEqual(filterAndSortNotifications(rows, 'open').map(row => row.id), [
    'active-critical', 'repeat-active', 'active-warning',
  ]);
});

test('unread filter is independent of incident resolution', () => {
  assert.deepEqual(filterAndSortNotifications(rows, 'unread').map(row => row.id), [
    'active-critical', 'repeat-active', 'old-info',
  ]);
});

test('sorts open incidents first, then by severity and recency', () => {
  assert.deepEqual(filterAndSortNotifications(rows).map(row => row.id), [
    'active-critical', 'repeat-active', 'active-warning', 'old-info',
  ]);
});

test('counts distinct open incidents rather than repeated notifications', () => {
  assert.equal(countOpenIncidents(rows), 2);
});
