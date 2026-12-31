import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveNotificationRoute } from './notificationRouting.mjs';

const farmId = '979412eb-65d3-4f8b-a645-139e27d8cca8';
const stationId = 'd79412eb-65d3-4f8b-a645-139e27d8cca8';
const operationId = 'a79412eb-65d3-4f8b-a645-139e27d8cca8';

test('routes station notifications using the typed resource identifier', () => {
  assert.equal(resolveNotificationRoute({
    routeSchemaVersion: 1, farmId, routeType: 'station', routeResourceId: stationId,
  }, farmId), `/station/${stationId}`);
});

test('routes irrigation notifications to the operation detail screen', () => {
  assert.equal(resolveNotificationRoute({
    route_schema_version: 1, farm_id: farmId, route_type: 'irrigation', route_resource_id: operationId,
  }, farmId), `/irrigation/${operationId}`);
});

test('rejects unsupported, malformed, or cross-farm destinations', () => {
  assert.equal(resolveNotificationRoute({
    routeSchemaVersion: 1, farmId, routeType: 'field', routeResourceId: stationId,
  }, farmId), null);
  assert.equal(resolveNotificationRoute({
    routeSchemaVersion: 2, farmId, routeType: 'station', routeResourceId: stationId,
  }, farmId), null);
  assert.equal(resolveNotificationRoute({
    routeSchemaVersion: 1, farmId: 'other-farm', routeType: 'station', routeResourceId: stationId,
  }, farmId), null);
  assert.equal(resolveNotificationRoute({
    routeSchemaVersion: 1, farmId, routeType: 'station', routeResourceId: '../login',
  }, farmId), null);
  assert.equal(resolveNotificationRoute({ title: 'Pump failure', body: 'Open station now' }, farmId), null);
});
