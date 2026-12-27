const EMPTY_COLLECTIONS = [
  'fields', 'stations', 'sensors', 'readings', 'devices', 'deviceStates',
  'actuators', 'actuatorStates', 'powerStates', 'operations', 'segments',
  'junctions', 'safetySettings',
];

function rowsForFarm(rows, farmId) {
  return (Array.isArray(rows) ? rows : []).filter(row => row?.farm_id === farmId);
}

function timestampMs(value) {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getFreshness(timestamp, maxAgeSeconds, nowMs = Date.now()) {
  const reportedAt = timestampMs(timestamp);
  if (reportedAt === null) return 'unknown';

  const ageMs = nowMs - reportedAt;
  if (ageMs < -60_000) return 'clock_skew';
  if (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds <= 0) return 'unknown';
  return ageMs > maxAgeSeconds * 1000 ? 'stale' : 'fresh';
}

function latestBy(rows, key, timestampKey) {
  const result = new Map();
  for (const row of rows) {
    const current = result.get(row[key]);
    const nextTime = timestampMs(row[timestampKey]);
    const currentTime = timestampMs(current?.[timestampKey]);
    if (!current || (nextTime !== null && (currentTime === null || nextTime > currentTime))) {
      result.set(row[key], row);
    }
  }
  return result;
}

function mapSensor(sensor, reading, maxAgeSeconds, nowMs) {
  const freshness = reading
    ? (reading.quality === 'valid'
      ? getFreshness(reading.recorded_at, maxAgeSeconds, nowMs)
      : 'suspect')
    : 'missing';

  return { ...sensor, latestReading: reading ?? null, freshness };
}

function mapOperation(operation) {
  if (!operation) return { status: 'none', record: null };
  if (operation.status === 'running') {
    return {
      status: operation.started_at && operation.start_received_at
        ? 'confirmed_running'
        : 'uncertain',
      record: operation,
    };
  }

  const allowed = new Set([
    'starting', 'stop_pending', 'state_uncertain', 'completed',
    'interrupted', 'failed',
  ]);
  return {
    status: allowed.has(operation.status) ? operation.status : 'unknown',
    record: operation,
  };
}

function mapActuatorState(state, maxAgeSeconds, nowMs) {
  if (!state) {
    return { desiredState: 'unknown', reportedState: 'unknown', evidence: 'none', freshness: 'unknown', independentlyConfirmed: false };
  }

  const freshness = state.evidence_type === 'none'
    ? 'unknown'
    : getFreshness(state.reported_at, maxAgeSeconds, nowMs);
  const independentlyConfirmed =
    state.evidence_type === 'independent_feedback' &&
    ['on', 'off'].includes(state.reported_state) &&
    freshness === 'fresh';

  return {
    desiredState: state.desired_state ?? 'unknown',
    reportedState: state.reported_state ?? 'unknown',
    evidence: state.evidence_type ?? 'none',
    freshness,
    independentlyConfirmed,
    reportedAt: state.reported_at ?? null,
  };
}

function mapDeviceState(state, maxAgeSeconds, nowMs) {
  if (!state) return { health: 'unknown', freshness: 'missing', lastReceivedAt: null };
  const freshness = getFreshness(state.last_received_at, maxAgeSeconds, nowMs);
  return {
    health: freshness === 'stale' || freshness === 'clock_skew'
      ? 'unknown'
      : (state.reported_health ?? 'unknown'),
    reportedHealth: state.reported_health ?? 'unknown',
    freshness,
    lastReceivedAt: state.last_received_at ?? null,
    firmwareVersion: state.reported_firmware_version ?? null,
    summary: state.health_summary ?? null,
  };
}

function mapPowerState(state, maxAgeSeconds, nowMs) {
  if (!state) return { status: 'unknown', freshness: 'missing', reportedAt: null };
  const freshness = getFreshness(state.reported_at, maxAgeSeconds, nowMs);
  return {
    status: freshness === 'stale' || freshness === 'clock_skew'
      ? 'unknown'
      : (state.mains_status ?? 'unknown'),
    reportedStatus: state.mains_status ?? 'unknown',
    freshness,
    reportedAt: state.reported_at ?? null,
    receivedAt: state.received_at ?? null,
  };
}

export function buildFarmReadModel(input, farmId, nowMs = Date.now()) {
  if (!farmId || typeof farmId !== 'string') {
    throw new Error('An active farm ID is required.');
  }

  const rows = Object.fromEntries(
    EMPTY_COLLECTIONS.map(key => [key, rowsForFarm(input?.[key], farmId)])
  );

  const latestReadings = latestBy(rows.readings, 'sensor_id', 'recorded_at');
  const deviceStateById = new Map(rows.deviceStates.map(item => [item.device_id, item]));
  const actuatorStateById = new Map(rows.actuatorStates.map(item => [item.actuator_id, item]));
  const powerByStation = new Map(rows.powerStates.map(item => [item.station_id, item]));
  const safetyByStation = new Map(rows.safetySettings.map(item => [item.station_id, item]));
  const latestOperationByStation = latestBy(rows.operations, 'station_id', 'created_at');

  const devicesByStation = new Map();
  for (const device of rows.devices) {
    if (!devicesByStation.has(device.station_id)) devicesByStation.set(device.station_id, []);
    const maxAge = safetyByStation.get(device.station_id)?.telemetry_max_age_seconds;
    devicesByStation.get(device.station_id).push({
      ...device,
      state: mapDeviceState(deviceStateById.get(device.id), maxAge, nowMs),
    });
  }

  const actuatorsByStation = new Map();
  for (const actuator of rows.actuators) {
    if (!actuatorsByStation.has(actuator.station_id)) actuatorsByStation.set(actuator.station_id, []);
    const maxAge = safetyByStation.get(actuator.station_id)?.telemetry_max_age_seconds;
    actuatorsByStation.get(actuator.station_id).push({
      ...actuator,
      state: mapActuatorState(actuatorStateById.get(actuator.id), maxAge, nowMs),
    });
  }

  const junctionsByField = new Map();
  for (const junction of rows.junctions.filter(item => !item.retired_at)) {
    if (!junctionsByField.has(junction.field_id)) junctionsByField.set(junction.field_id, []);
    junctionsByField.get(junction.field_id).push(junction);
  }

  const sensorsByField = new Map();
  const sensorsByStation = new Map();
  for (const sensor of rows.sensors.filter(item => item.enabled && !item.retired_at)) {
    const device = rows.devices.find(item => item.id === sensor.device_id);
    const stationId = device?.station_id ?? null;
    const maxAge = stationId ? safetyByStation.get(stationId)?.telemetry_max_age_seconds : null;
    const mapped = mapSensor(sensor, latestReadings.get(sensor.id), maxAge, nowMs);

    if (sensor.field_id) {
      if (!sensorsByField.has(sensor.field_id)) sensorsByField.set(sensor.field_id, []);
      sensorsByField.get(sensor.field_id).push(mapped);
    }
    if (stationId) {
      if (!sensorsByStation.has(stationId)) sensorsByStation.set(stationId, []);
      sensorsByStation.get(stationId).push(mapped);
    }
  }

  const fields = rows.fields
    .filter(item => !item.archived_at)
    .map(field => ({
      ...field,
      sensors: sensorsByField.get(field.id) ?? [],
      stations: (junctionsByField.get(field.id) ?? [])
        .map(junction => rows.stations.find(station => station.id === junction.station_id))
        .filter(Boolean),
    }));

  const stations = rows.stations
    .filter(item => !item.archived_at)
    .map(station => {
      const safety = safetyByStation.get(station.id);
      const maxAge = safety?.telemetry_max_age_seconds;
      const operation = mapOperation(latestOperationByStation.get(station.id));
      const segments = rows.segments
        .filter(segment => segment.station_id === station.id && !segment.ended_at)
        .map(segment => ({
          ...segment,
          field: rows.fields.find(field => field.id === segment.field_id) ?? null,
        }));

      return {
        ...station,
        devices: devicesByStation.get(station.id) ?? [],
        sensors: sensorsByStation.get(station.id) ?? [],
        actuators: actuatorsByStation.get(station.id) ?? [],
        power: mapPowerState(powerByStation.get(station.id), maxAge, nowMs),
        operation,
        activeSegments: segments,
        safetySettings: safety ?? null,
      };
    });

  return { farmId, fields, stations };
}
