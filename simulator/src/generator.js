const { createHash } = require('node:crypto');

const SCENARIOS = [
  'normal',
  'suspect_telemetry',
  'stale_telemetry',
  'delayed_telemetry',
  'duplicate_reading',
  'out_of_order',
  'drop_telemetry',
  'controller_output_only',
  'independent_feedback_on',
  'independent_feedback_off',
  'power_loss',
  'device_fault',
];

function seedHash(value) {
  let hash = 1779033703 ^ value.length;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }
  return (hash >>> 0);
}

function createSeededRandom(seed = 'smart-farm-simulator') {
  let state = seedHash(String(seed));
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function stableUuid(value) {
  const hex = createHash('sha256').update(String(value)).digest('hex').slice(0, 32).split('');
  hex[12] = '4';
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const raw = hex.join('');
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20)}`;
}

function roundedBetween(random, min, max) {
  return Math.round((min + random() * (max - min)) * 10) / 10;
}

function sampleSensorValue(sensor, random, scenario) {
  const type = String(sensor.measurement_type || '').toLowerCase();

  if (type === 'mains_power_present') return scenario === 'power_loss' ? 0 : 1;
  if (['soil_moisture', 'soil_moisture_pct', 'soil_moisture_percent'].includes(type)) {
    return roundedBetween(random, 25, 65);
  }
  if (['temperature', 'temperature_c', 'air_temperature', 'air_temperature_c'].includes(type)) {
    return roundedBetween(random, 16, 36);
  }
  if (['humidity', 'humidity_pct', 'relative_humidity', 'relative_humidity_pct'].includes(type)) {
    return roundedBetween(random, 35, 85);
  }
  if (['pressure_hpa', 'atmospheric_pressure_hpa'].includes(type)) {
    return roundedBetween(random, 1005, 1025);
  }
  if (['wind_speed', 'wind_speed_kmh'].includes(type)) {
    return roundedBetween(random, 0, 30);
  }
  if (['water_pressure', 'water_pressure_bar'].includes(type)) {
    return roundedBetween(random, 2.5, 4);
  }
  if (type === 'rain_detected') return random() < 0.12 ? 1 : 0;
  if (['rain_mm', 'rainfall_mm'].includes(type)) {
    return random() < 0.12 ? roundedBetween(random, 0.1, 5) : 0;
  }
  return null;
}

function makeSensorEvent(sensor, { random, scenario, seed, nowMs, offsetMs = 0, index = 0 }) {
  const value = sampleSensorValue(sensor, random, scenario);
  if (value === null) return null;

  const recordedAt = new Date(nowMs - offsetMs).toISOString();
  const quality = scenario === 'suspect_telemetry' ? 'suspect' : 'valid';
  return {
    deviceId: sensor.device_id,
    sensorId: sensor.id,
    sourceReadingId: stableUuid(`${seed}:reading:${sensor.id}:${recordedAt}:${index}`),
    recordedAt,
    value,
    quality,
    metadata: { simulator: true, scenario, seed },
    repeatCount: scenario === 'duplicate_reading' ? 2 : 1,
  };
}

function generateSimulationBatch(targets, options = {}) {
  const scenario = options.scenario || 'normal';
  if (!SCENARIOS.includes(scenario)) throw new Error(`Unsupported simulator scenario: ${scenario}`);

  const seed = String(options.seed ?? 'smart-farm-simulator');
  const nowMs = options.now instanceof Date ? options.now.getTime() : Number(options.now ?? Date.now());
  if (!Number.isFinite(nowMs)) throw new Error('A valid simulation time is required.');

  const random = createSeededRandom(`${seed}:${scenario}`);
  const devices = Array.isArray(targets.devices) ? targets.devices : [];
  const sensors = Array.isArray(targets.sensors) ? targets.sensors : [];
  const actuators = Array.isArray(targets.actuators) ? targets.actuators : [];
  const activeDevices = new Map(devices.filter(device => device.enabled && !device.retired_at).map(device => [device.id, device]));
  const controllers = devices.filter(device => device.device_role === 'station_controller' && activeDevices.has(device.id));
  const activeSensors = sensors.filter(sensor => sensor.enabled && !sensor.retired_at && activeDevices.has(sensor.device_id));
  const pumpRelays = actuators.filter(actuator =>
    actuator.enabled && !actuator.retired_at && actuator.actuator_type === 'pump_relay' &&
    activeDevices.get(actuator.device_id)?.device_role === 'station_controller'
  );

  const sensorEvents = [];
  const skippedSensors = [];
  if (scenario !== 'drop_telemetry') {
    for (const sensor of activeSensors) {
      const device = activeDevices.get(sensor.device_id);
      if (sensor.measurement_type === 'mains_power_present' && (sensor.field_id || !device?.station_id)) {
        skippedSensors.push({
          sensorId: sensor.id,
          measurementType: sensor.measurement_type,
          reason: 'Mains-power sensors must be station-level.',
        });
        continue;
      }
      const staleOffset = scenario === 'stale_telemetry' ? 24 * 60 * 60 * 1000
        : scenario === 'delayed_telemetry' ? 15 * 60 * 1000 : 0;

      if (scenario === 'out_of_order') {
        const newer = makeSensorEvent(sensor, { random, scenario: 'normal', seed, nowMs, offsetMs: 60_000, index: 0 });
        const older = makeSensorEvent(sensor, { random, scenario: 'normal', seed, nowMs, offsetMs: 120_000, index: 1 });
        if (newer && older) sensorEvents.push(newer, older);
        else skippedSensors.push({ sensorId: sensor.id, measurementType: sensor.measurement_type });
        continue;
      }

      const event = makeSensorEvent(sensor, {
        random, scenario, seed, nowMs, offsetMs: staleOffset, index: 0,
      });
      if (event) sensorEvents.push(event);
      else skippedSensors.push({ sensorId: sensor.id, measurementType: sensor.measurement_type });
    }
  }

  const healthEvents = [];
  if (scenario === 'normal' || scenario === 'device_fault') {
    const reportedHealth = scenario === 'device_fault' ? 'fault' : 'healthy';
    for (const device of controllers) {
      healthEvents.push({
        deviceId: device.id,
        reportedHealth,
        reportedAt: new Date(nowMs).toISOString(),
        firmwareVersion: device.firmware_version ?? null,
        healthSummary: { simulator: true, scenario, seed },
      });
    }
  }

  const actuatorEvents = [];
  const actuatorScenario = {
    controller_output_only: { reportedState: 'on', evidenceType: 'controller_output' },
    independent_feedback_on: { reportedState: 'on', evidenceType: 'independent_feedback' },
    independent_feedback_off: { reportedState: 'off', evidenceType: 'independent_feedback' },
  }[scenario];

  if (actuatorScenario) {
    for (const actuator of pumpRelays) {
      actuatorEvents.push({
        deviceId: actuator.device_id,
        actuatorId: actuator.id,
        sourceEventId: stableUuid(`${seed}:actuator:${actuator.id}:${scenario}:${nowMs}`),
        reportedState: actuatorScenario.reportedState,
        evidenceType: actuatorScenario.evidenceType,
        reportedAt: new Date(nowMs).toISOString(),
        commandId: null,
        metadata: { simulator: true, scenario, seed },
      });
    }
  }

  return {
    scenario,
    seed,
    generatedAt: new Date(nowMs).toISOString(),
    sensorEvents,
    healthEvents,
    actuatorEvents,
    skippedSensors,
    targetCounts: {
      devices: activeDevices.size,
      controllers: controllers.length,
      sensors: activeSensors.length,
      pumpRelays: pumpRelays.length,
    },
  };
}

module.exports = {
  SCENARIOS,
  createSeededRandom,
  generateSimulationBatch,
  sampleSensorValue,
  stableUuid,
};
