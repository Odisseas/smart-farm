const COLLECTIONS = ['fields','stations','sensors','readings','devices','deviceStates','actuators','actuatorStates','powerStates','operations','segments','junctions','junctionLinks','assignments','routingAcknowledgements','preparationAcknowledgements','safetySettings'];
const time = value => {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const farmRows = (rows, farmId) => (Array.isArray(rows) ? rows : []).filter(row => row?.farm_id === farmId);

export function getFreshness(timestamp, maxAgeSeconds, nowMs = Date.now()) {
  const reportedAt = time(timestamp);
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
    const nextTime = time(row[timestampKey]);
    const currentTime = time(current?.[timestampKey]);
    if (!current || (nextTime !== null && (currentTime === null || nextTime > currentTime))) result.set(row[key], row);
  }
  return result;
}

function sensorModel(sensor, reading, maxAgeSeconds, nowMs) {
  const freshness = !reading ? 'missing' : reading.quality !== 'valid'
    ? 'suspect' : getFreshness(reading.recorded_at, maxAgeSeconds, nowMs);
  return { ...sensor, latestReading: reading ?? null, freshness, freshnessMaxAgeSeconds: maxAgeSeconds };
}

function operationModel(operation, maxAgeSeconds, nowMs) {
  if (!operation) return { status: 'none', record: null };
  if (operation.status === 'running') {
    if (!operation.started_at || !operation.start_received_at) {
      return { status: 'uncertain', record: operation, evidenceFreshness: 'unknown' };
    }
    const evidenceFreshness = getFreshness(operation.start_received_at, maxAgeSeconds, nowMs);
    const status = evidenceFreshness === 'fresh'
      ? 'start_confirmed_recent'
      : evidenceFreshness === 'stale'
        ? 'start_evidence_stale'
        : 'uncertain';
    return { status, record: operation, evidenceFreshness };
  }
  const known = ['starting','stop_pending','state_uncertain','completed','interrupted','failed'];
  return { status: known.includes(operation.status) ? operation.status : 'unknown', record: operation };
}

function actuatorModel(state, maxAgeSeconds, nowMs) {
  if (!state) return { desiredState: 'unknown', reportedState: 'unknown', evidence: 'none', freshness: 'unknown', independentlyConfirmed: false };
  const freshness = state.evidence_type === 'none' ? 'unknown' : getFreshness(state.reported_at, maxAgeSeconds, nowMs);
  return {
    desiredState: state.desired_state ?? 'unknown',
    reportedState: state.reported_state ?? 'unknown',
    evidence: state.evidence_type ?? 'none',
    freshness,
    independentlyConfirmed: state.evidence_type === 'independent_feedback' && ['on','off'].includes(state.reported_state) && freshness === 'fresh',
    reportedAt: state.reported_at ?? null,
  };
}

function deviceModel(state, maxAgeSeconds, nowMs) {
  if (!state) return { reportedHealth: 'unknown', freshness: 'missing', health: 'unknown', lastReceivedAt: null };
  const freshness = getFreshness(state.last_received_at, maxAgeSeconds, nowMs);
  return {
    reportedHealth: state.reported_health ?? 'unknown',
    health: freshness === 'fresh' ? (state.reported_health ?? 'unknown') : 'unknown',
    freshness,
    lastReceivedAt: state.last_received_at ?? null,
    firmwareVersion: state.reported_firmware_version ?? null,
    summary: state.health_summary ?? null,
  };
}

function powerModel(state, maxAgeSeconds, nowMs) {
  if (!state) return { status: 'unknown', reportedStatus: 'unknown', freshness: 'missing', reportedAt: null, receivedAt: null };
  const freshness = getFreshness(state.reported_at, maxAgeSeconds, nowMs);
  return {
    status: freshness === 'fresh' ? (state.mains_status ?? 'unknown') : 'unknown',
    reportedStatus: state.mains_status ?? 'unknown',
    freshness,
    reportedAt: state.reported_at ?? null,
    receivedAt: state.received_at ?? null,
  };
}

export function buildFarmReadModel(input, farmId, nowMs = Date.now()) {
  if (!farmId || typeof farmId !== 'string') throw new Error('An active farm ID is required.');
  const rows = Object.fromEntries(COLLECTIONS.map(key => [key, farmRows(input?.[key], farmId)]));
  const latestReadings = latestBy(rows.readings, 'sensor_id', 'recorded_at');
  const deviceStates = new Map(rows.deviceStates.map(row => [row.device_id, row]));
  const actuatorStates = new Map(rows.actuatorStates.map(row => [row.actuator_id, row]));
  const powerStates = new Map(rows.powerStates.map(row => [row.station_id, row]));
  const safety = new Map(rows.safetySettings.map(row => [row.station_id, row]));
  const latestOperations = latestBy(rows.operations, 'station_id', 'created_at');
  const junctionsById = new Map(rows.junctions.map(junction => [junction.id, junction]));

  const devicesByStation = new Map();
  for (const device of rows.devices.filter(row => !row.retired_at)) {
    const maxAge = safety.get(device.station_id)?.telemetry_max_age_seconds;
    const item = { ...device, state: deviceModel(deviceStates.get(device.id), maxAge, nowMs) };
    if (!devicesByStation.has(device.station_id)) devicesByStation.set(device.station_id, []);
    devicesByStation.get(device.station_id).push(item);
  }

  const actuatorsByStation = new Map();
  for (const actuator of rows.actuators.filter(row => row.enabled && !row.retired_at)) {
    const maxAge = safety.get(actuator.station_id)?.telemetry_max_age_seconds;
    const item = { ...actuator, state: actuatorModel(actuatorStates.get(actuator.id), maxAge, nowMs) };
    if (!actuatorsByStation.has(actuator.station_id)) actuatorsByStation.set(actuator.station_id, []);
    actuatorsByStation.get(actuator.station_id).push(item);
  }

  const activeLinks = rows.junctionLinks.filter(link => !link.detached_at);
  const linksByField = new Map();
  const linksByJunction = new Map();
  for (const link of activeLinks) {
    if (!linksByField.has(link.field_id)) linksByField.set(link.field_id, []);
    linksByField.get(link.field_id).push(link);
    if (!linksByJunction.has(link.junction_id)) linksByJunction.set(link.junction_id, []);
    linksByJunction.get(link.junction_id).push(link);
  }

  const assignmentsByField = new Map();
  for (const assignment of rows.assignments) {
    if (!assignmentsByField.has(assignment.field_id)) assignmentsByField.set(assignment.field_id, []);
    assignmentsByField.get(assignment.field_id).push(assignment);
  }

  const sensorsByField = new Map();
  const sensorsByStation = new Map();
  for (const sensor of rows.sensors.filter(row => row.enabled && !row.retired_at)) {
    const device = rows.devices.find(row => row.id === sensor.device_id);
    const stationId = device?.station_id ?? null;
    const maxAge = stationId ? safety.get(stationId)?.telemetry_max_age_seconds : null;
    const mapped = sensorModel(sensor, latestReadings.get(sensor.id), maxAge, nowMs);
    if (sensor.field_id) {
      if (!sensorsByField.has(sensor.field_id)) sensorsByField.set(sensor.field_id, []);
      sensorsByField.get(sensor.field_id).push(mapped);
    }
    if (stationId) {
      if (!sensorsByStation.has(stationId)) sensorsByStation.set(stationId, []);
      sensorsByStation.get(stationId).push(mapped);
    }
  }

  const fields = rows.fields.filter(row => !row.archived_at).map(field => {
    const station = rows.stations.find(item => item.id === field.station_id) ?? null;
    const junctions = (linksByField.get(field.id) ?? [])
      .map(link => {
        const junction = junctionsById.get(link.junction_id);
        const sharedWithFields = (linksByJunction.get(link.junction_id) ?? [])
          .filter(otherLink => otherLink.field_id !== field.id)
          .map(otherLink => rows.fields.find(otherField => otherField.id === otherLink.field_id))
          .filter(otherField => otherField && !otherField.archived_at)
          .map(otherField => ({ id: otherField.id, name: otherField.name }))
          .sort((a, b) => String(a.name).localeCompare(String(b.name)));
        return junction && !junction.retired_at
          ? { ...junction, link_id: link.id, attached_at: link.attached_at, attached_by: link.attached_by, attachment_reason: link.reason, sharedWithFields }
          : null;
      })
      .filter(Boolean)
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return {
      ...field,
      station,
      sensors: sensorsByField.get(field.id) ?? [],
      junctions,
      assignments: assignmentsByField.get(field.id) ?? [],
      stations: station ? [station] : [],
    };
  });

  const stations = rows.stations.filter(row => !row.archived_at).map(station => {
    const maxAge = safety.get(station.id)?.telemetry_max_age_seconds;
    const activeSegments = rows.segments.filter(segment => segment.station_id === station.id && !segment.ended_at).map(segment => ({
      ...segment, field: rows.fields.find(field => field.id === segment.field_id) ?? null,
    }));
    const junctions = rows.junctions.filter(junction => junction.station_id === station.id && !junction.retired_at)
      .map(junction => ({
        ...junction,
        fields: (linksByJunction.get(junction.id) ?? [])
          .map(link => rows.fields.find(field => field.id === link.field_id))
          .filter(Boolean),
      }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return {
      ...station,
      junctions,
      devices: devicesByStation.get(station.id) ?? [],
      sensors: sensorsByStation.get(station.id) ?? [],
      actuators: actuatorsByStation.get(station.id) ?? [],
      power: powerModel(powerStates.get(station.id), maxAge, nowMs),
      operation: operationModel(latestOperations.get(station.id), maxAge, nowMs),
      activeSegments,
      safetySettings: safety.get(station.id) ?? null,
    };
  });

  return {
    farmId,
    fields,
    stations,
    routingAcknowledgements: rows.routingAcknowledgements,
    preparationAcknowledgements: rows.preparationAcknowledgements,
  };
}


export function refreshFarmReadModelFreshness(model, nowMs = Date.now()) {
  if (!model) return model;
  const refreshSensor = sensor => {
    const reading = sensor.latestReading;
    const freshness = !reading ? 'missing'
      : reading.quality !== 'valid' ? 'suspect'
        : getFreshness(reading.recorded_at, sensor.freshnessMaxAgeSeconds, nowMs);
    return { ...sensor, freshness };
  };

  const fields = model.fields.map(field => ({
    ...field,
    sensors: field.sensors.map(refreshSensor),
  }));

  const stations = model.stations.map(station => {
    const maxAge = station.safetySettings?.telemetry_max_age_seconds;
    const devices = station.devices.map(device => {
      const freshness = device.state.lastReceivedAt
        ? getFreshness(device.state.lastReceivedAt, maxAge, nowMs)
        : 'missing';
      return {
        ...device,
        state: {
          ...device.state,
          freshness,
          health: freshness === 'fresh' ? device.state.reportedHealth : 'unknown',
        },
      };
    });
    const actuators = station.actuators.map(actuator => {
      const state = actuator.state;
      const freshness = state.evidence === 'none'
        ? 'unknown'
        : getFreshness(state.reportedAt, maxAge, nowMs);
      return {
        ...actuator,
        state: {
          ...state,
          freshness,
          independentlyConfirmed:
            state.evidence === 'independent_feedback' &&
            ['on','off'].includes(state.reportedState) &&
            freshness === 'fresh',
        },
      };
    });
    const powerFreshness = station.power.reportedAt
      ? getFreshness(station.power.reportedAt, maxAge, nowMs)
      : 'missing';
    const power = {
      ...station.power,
      freshness: powerFreshness,
      status: powerFreshness === 'fresh' ? station.power.reportedStatus : 'unknown',
    };
    return {
      ...station,
      devices,
      actuators,
      sensors: station.sensors.map(refreshSensor),
      power,
      operation: operationModel(station.operation.record, maxAge, nowMs),
    };
  });

  return { ...model, fields, stations };
}
