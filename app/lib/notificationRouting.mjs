const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function resolveNotificationRoute(payload, activeFarmId) {
  if (!payload || typeof payload !== 'object' || !activeFarmId) return null;

  const version = Number(payload.routeSchemaVersion ?? payload.route_schema_version);
  const farmId = payload.farmId ?? payload.farm_id;
  const type = payload.routeType ?? payload.route_type;
  const resourceId = payload.routeResourceId ?? payload.route_resource_id;

  if (version !== 1 || typeof farmId !== 'string' || farmId !== activeFarmId) return null;
  if (typeof resourceId !== 'string' || !UUID_PATTERN.test(resourceId)) return null;

  if (type === 'station') return `/station/${resourceId}`;
  if (type === 'irrigation') return `/irrigation/${resourceId}`;
  return null;
}
