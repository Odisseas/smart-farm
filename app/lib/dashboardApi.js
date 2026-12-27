import { supabase } from './supabase';

const ACTIVE_OPERATION_STATUSES = ['starting', 'running', 'stop_pending', 'state_uncertain'];
const ACTIVE_SCHEDULE_STATUSES = ['pending', 'held', 'starting', 'running', 'paused', 'cancelling'];

async function read(query, label) {
  const { data, error } = await query;
  if (error) throw new Error(`${label}: ${error.message}`);
  return data ?? [];
}

function isFresh(timestamp, maximumAgeSeconds) {
  if (!timestamp) return false;
  const age = Date.now() - new Date(timestamp).getTime();
  return Number.isFinite(age) && age >= -30000 && age <= maximumAgeSeconds * 1000;
}

function durationMinutes(startedAt, endedAt) {
  if (!startedAt || !endedAt) return 0;
  return Math.max(0, Math.round((new Date(endedAt) - new Date(startedAt)) / 60000));
}

function alertSeverity(severity) {
  if (severity === 'critical') return 'danger';
  if (severity === 'warning') return 'warning';
  return 'info';
}

function attachStationAndField(record, stationsById, fieldsById) {
  return {
    ...record,
    pump_stations: stationsById.get(record.station_id) ?? null,
    fields: fieldsById.get(record.field_id) ?? null,
  };
}

export async function getFarmDashboardSnapshot(farmId, scheduleWindowHours = 12) {
  if (!farmId) {
    return {
      stations: [], fields: [], irrigating: [], upcoming: [], paused: [],
      recent: [], alerts: [], unknownStations: [], systemStateKnown: false,
    };
  }

  const now = new Date();
  const scheduleLimit = new Date(now.getTime() + Math.max(1, scheduleWindowHours) * 3600000);

  const [
    stations,
    fields,
    devices,
    operations,
    schedules,
    storedAlerts,
    recentSegments,
    powerStates,
    safetySettings,
  ] = await Promise.all([
    read(supabase.from('pump_stations')
      .select('id, farm_id, name, location_notes, latitude, longitude, power_source, pump_model, reel_model')
      .eq('farm_id', farmId).is('archived_at', null).order('name'), 'Load stations'),
    read(supabase.from('fields')
      .select('id, farm_id, name, crop_type, area_stremma, irrigation_type')
      .eq('farm_id', farmId).is('archived_at', null).order('name'), 'Load fields'),
    read(supabase.from('devices')
      .select('id, station_id, device_role, device_type, name, enabled, retired_at')
      .eq('farm_id', farmId).eq('enabled', true).is('retired_at', null), 'Load devices'),
    read(supabase.from('station_operations')
      .select('*').eq('farm_id', farmId).in('status', ACTIVE_OPERATION_STATUSES)
      .order('created_at', { ascending: false }), 'Load active operations'),
    read(supabase.from('irrigation_schedules')
      .select('*').eq('farm_id', farmId).in('status', ACTIVE_SCHEDULE_STATUSES)
      .order('scheduled_at', { ascending: true }).limit(100), 'Load schedules'),
    read(supabase.from('alerts')
      .select('*').eq('farm_id', farmId).eq('status', 'open')
      .order('last_occurred_at', { ascending: false }).limit(100), 'Load alerts'),
    read(supabase.from('field_irrigation_segments')
      .select('*').eq('farm_id', farmId).not('ended_at', 'is', null)
      .order('ended_at', { ascending: false }).limit(5), 'Load recent irrigation segments'),
    read(supabase.from('station_power_state')
      .select('*').eq('farm_id', farmId), 'Load station power state'),
    read(supabase.from('station_safety_settings')
      .select('station_id, telemetry_max_age_seconds').eq('farm_id', farmId), 'Load station safety settings'),
  ]);

  const stationIds = stations.map(item => item.id);
  const controllerDevices = devices.filter(item => item.device_role === 'station_controller');
  const controllerIds = controllerDevices.map(item => item.id);
  const actuatorQuery = stationIds.length
    ? read(supabase.from('actuators')
      .select('id, station_id, actuator_type, name, enabled, retired_at')
      .eq('farm_id', farmId).in('station_id', stationIds).eq('enabled', true).is('retired_at', null), 'Load actuators')
    : Promise.resolve([]);
  const operationIds = operations.map(item => item.id);
  const activeSegmentQuery = operationIds.length
    ? read(supabase.from('field_irrigation_segments')
      .select('*').eq('farm_id', farmId).in('operation_id', operationIds).is('ended_at', null)
      .order('started_at', { ascending: false }), 'Load active field segments')
    : Promise.resolve([]);
  const recentOperationIds = [...new Set(recentSegments.map(item => item.operation_id))];
  const recentOperationQuery = recentOperationIds.length
    ? read(supabase.from('station_operations')
      .select('*').eq('farm_id', farmId).in('id', recentOperationIds), 'Load recent operations')
    : Promise.resolve([]);

  const [actuators, activeSegments, recentOperations] = await Promise.all([
    actuatorQuery, activeSegmentQuery, recentOperationQuery,
  ]);

  const actuatorIds = actuators.map(item => item.id);
  const [deviceStates, actuatorStates] = await Promise.all([
    controllerIds.length
      ? read(supabase.from('device_state')
        .select('*').eq('farm_id', farmId).in('device_id', controllerIds), 'Load controller state')
      : Promise.resolve([]),
    actuatorIds.length
      ? read(supabase.from('actuator_state')
        .select('*').eq('farm_id', farmId).in('actuator_id', actuatorIds), 'Load actuator feedback')
      : Promise.resolve([]),
  ]);

  const stationsById = new Map(stations.map(item => [item.id, item]));
  const fieldsById = new Map(fields.map(item => [item.id, item]));
  const operationsById = new Map([...operations, ...recentOperations].map(item => [item.id, item]));
  const devicesByStation = new Map();
  for (const device of devices) {
    if (!devicesByStation.has(device.station_id)) devicesByStation.set(device.station_id, []);
    devicesByStation.get(device.station_id).push(device);
  }
  const deviceStateById = new Map(deviceStates.map(item => [item.device_id, item]));
  const powerByStation = new Map(powerStates.map(item => [item.station_id, item]));
  const safetyByStation = new Map(safetySettings.map(item => [item.station_id, item]));
  const actuatorsByStation = new Map();
  for (const actuator of actuators) {
    if (!actuatorsByStation.has(actuator.station_id)) actuatorsByStation.set(actuator.station_id, []);
    actuatorsByStation.get(actuator.station_id).push(actuator);
  }
  const actuatorStateById = new Map(actuatorStates.map(item => [item.actuator_id, item]));
  const activeSegmentsByOperation = new Map();
  for (const segment of activeSegments) {
    if (!activeSegmentsByOperation.has(segment.operation_id)) {
      activeSegmentsByOperation.set(segment.operation_id, segment);
    }
  }

  const irrigating = operations
    .filter(operation => operation.status === 'running')
    .map(operation => {
      const segment = activeSegmentsByOperation.get(operation.id);
      const station = stationsById.get(operation.station_id);
      const field = segment ? fieldsById.get(segment.field_id) : null;
      return {
        id: operation.id,
        operation_id: operation.id,
        station_id: operation.station_id,
        field_id: segment?.field_id ?? null,
        started_at: operation.started_at,
        activeEvent: { stop_at: operation.stop_deadline_at },
        pump_stations: station ? { ...station, active_field: field } : null,
        fields: field,
      };
    });

  const upcoming = schedules
    .filter(schedule => schedule.status === 'pending'
      && new Date(schedule.scheduled_at) >= now
      && new Date(schedule.scheduled_at) <= scheduleLimit)
    .map(schedule => ({
      ...attachStationAndField(schedule, stationsById, fieldsById),
      duration_minutes: Math.ceil(schedule.planned_duration_seconds / 60),
      end_at: schedule.scheduled_end_at,
    }));

  const alerts = storedAlerts.map(alert => ({
    id: alert.id,
    message: alert.summary,
    title: alert.title,
    severity: alertSeverity(alert.severity),
    stationId: alert.station_id,
    stationName: stationsById.get(alert.station_id)?.name ?? 'Εκμετάλλευση',
    category: alert.category,
    occurredAt: alert.last_occurred_at,
  }));

  for (const schedule of schedules) {
    if (storedAlerts.some(alert => alert.schedule_id === schedule.id)) continue;
    const linkedOperation = operations.find(operation => operation.schedule_id === schedule.id);
    if (linkedOperation) continue;
    const station = stationsById.get(schedule.station_id);
    if (schedule.status === 'pending' && new Date(schedule.scheduled_at) < now) {
      alerts.push({
        id: `schedule-overdue-${schedule.id}`,
        severity: 'warning',
        stationId: schedule.station_id,
        stationName: station?.name ?? 'Σταθμός',
        message: 'Η προγραμματισμένη ώρα πέρασε χωρίς επιβεβαιωμένη έναρξη.',
      });
    } else if (schedule.status === 'held') {
      alerts.push({
        id: `schedule-held-${schedule.id}`,
        severity: 'warning',
        stationId: schedule.station_id,
        stationName: station?.name ?? 'Σταθμός',
        message: 'Το πρόγραμμα βρίσκεται σε αναμονή και χρειάζεται επίλυση.',
      });
    } else if (schedule.status === 'starting') {
      alerts.push({
        id: `schedule-starting-${schedule.id}`,
        severity: 'warning',
        stationId: schedule.station_id,
        stationName: station?.name ?? 'Σταθμός',
        message: 'Η προγραμματισμένη εκκίνηση αναμένει επιβεβαίωση.',
      });
    } else if (schedule.status === 'running') {
      alerts.push({
        id: `schedule-running-${schedule.id}`,
        severity: 'danger',
        stationId: schedule.station_id,
        stationName: station?.name ?? 'Σταθμός',
        message: 'Το πρόγραμμα αναφέρει λειτουργία χωρίς συνδεδεμένη επιβεβαιωμένη λειτουργία σταθμού.',
      });
    } else if (schedule.status === 'cancelling') {
      alerts.push({
        id: `schedule-cancelling-${schedule.id}`,
        severity: 'warning',
        stationId: schedule.station_id,
        stationName: station?.name ?? 'Σταθμός',
        message: 'Η ακύρωση του προγράμματος εκκρεμεί επιβεβαίωση.',
      });
    }
  }

  const paused = schedules
    .filter(schedule => schedule.status === 'paused')
    .map(schedule => ({
      ...attachStationAndField(schedule, stationsById, fieldsById),
      remaining_minutes: Math.ceil(schedule.remaining_duration_seconds / 60),
      paused_at: schedule.updated_at,
    }));

  const recent = recentSegments.map(segment => {
    const operation = operationsById.get(segment.operation_id);
    const stationId = segment.station_id ?? operation?.station_id;
    return {
      ...segment,
      station_id: stationId,
      duration_minutes: durationMinutes(segment.started_at, segment.ended_at),
      pump_stations: stationsById.get(stationId) ?? null,
      fields: fieldsById.get(segment.field_id) ?? null,
    };
  });

  for (const operation of operations) {
    const station = stationsById.get(operation.station_id);
    if (storedAlerts.some(alert => alert.operation_id === operation.id)) continue;
    if (operation.status === 'state_uncertain') {
      alerts.push({
        id: `operation-${operation.id}`, severity: 'danger',
        stationId: operation.station_id, stationName: station?.name ?? 'Σταθμός',
        message: 'Η κατάσταση της αντλίας δεν είναι επιβεβαιωμένη.',
      });
    } else if (operation.status === 'starting') {
      alerts.push({
        id: `operation-${operation.id}`, severity: 'warning',
        stationId: operation.station_id, stationName: station?.name ?? 'Σταθμός',
        message: 'Αναμονή ανεξάρτητης επιβεβαίωσης εκκίνησης.',
      });
    } else if (operation.status === 'stop_pending') {
      alerts.push({
        id: `operation-${operation.id}`, severity: 'warning',
        stationId: operation.station_id, stationName: station?.name ?? 'Σταθμός',
        message: 'Η εντολή διακοπής εκκρεμεί· δεν έχει επιβεβαιωθεί η παύση.',
      });
    } else if (operation.status === 'running' && !activeSegmentsByOperation.has(operation.id)) {
      alerts.push({
        id: `operation-${operation.id}`, severity: 'danger',
        stationId: operation.station_id, stationName: station?.name ?? 'Σταθμός',
        message: 'Η λειτουργία αναφέρθηκε ως ενεργή χωρίς ενεργό τμήμα άρδευσης.',
      });
    }
  }

  const unknownStations = [];
  for (const station of stations) {
    const safetySetting = safetyByStation.get(station.id);
    const maximumAge = safetySetting?.telemetry_max_age_seconds ?? 120;
    const stationDevices = devicesByStation.get(station.id) ?? [];
    const controller = stationDevices.find(device => device.device_role === 'station_controller');
    const deviceState = controller ? deviceStateById.get(controller.id) : null;
    const powerState = powerByStation.get(station.id);
    const stationActuators = actuatorsByStation.get(station.id) ?? [];
    const reasons = [];

    if (!safetySetting) {
      reasons.push('Δεν έχουν οριστεί όρια ασφαλείας για τον σταθμό.');
    }

    if (!controller) {
      reasons.push('Δεν έχει αντιστοιχιστεί ελεγκτής.');
    } else if (!deviceState || deviceState.reported_health !== 'healthy'
      || !isFresh(deviceState.last_received_at, maximumAge)) {
      reasons.push('Η κατάσταση του ελεγκτή είναι άγνωστη ή παλιά.');
    }

    if (!station.power_source) {
      reasons.push('Δεν έχει οριστεί πηγή τροφοδοσίας.');
    } else if (station.power_source === 'grid') {
      if (!powerState || powerState.mains_status !== 'available'
        || !isFresh(powerState.received_at, maximumAge)) {
        reasons.push(powerState?.mains_status === 'unavailable'
          ? 'Δεν υπάρχει επιβεβαιωμένη παροχή δικτύου.'
          : 'Η παροχή δικτύου δεν έχει επιβεβαιωθεί πρόσφατα.');
      }
    } else if (!['generator', 'solar'].includes(station.power_source)) {
      reasons.push('Ο τύπος τροφοδοσίας δεν έχει υποστηριζόμενη επιβεβαίωση κατάστασης.');
    }

    if (stationActuators.length === 0) {
      reasons.push('Δεν έχει καταχωριστεί ενεργοποιητής αντλίας.');
    } else {
      const stationOperation = operations.find(operation => operation.station_id === station.id);
      for (const actuator of stationActuators) {
        const state = actuatorStateById.get(actuator.id);
        if (!state || state.evidence_type !== 'independent_feedback'
          || !['on', 'off'].includes(state.reported_state)
          || !isFresh(state.received_at, maximumAge)) {
          reasons.push('Δεν υπάρχει πρόσφατη ανεξάρτητη ανάδραση αντλίας.');
          break;
        }

        if (state.reported_state === 'on' && stationOperation?.status !== 'running') {
          reasons.push('Η ανάδραση αναφέρει αντλία σε λειτουργία χωρίς επιβεβαιωμένη ενεργή λειτουργία.');
        }
        if (state.reported_state === 'off' && stationOperation?.status === 'running') {
          reasons.push('Η ανάδραση αναφέρει αντλία εκτός λειτουργίας ενώ η λειτουργία παραμένει ενεργή.');
        }
      }
    }

    const stationOperation = operations.find(operation => operation.station_id === station.id);
    if (stationOperation?.status === 'state_uncertain') {
      reasons.push('Η λειτουργία έχει χαρακτηριστεί ως αβέβαιη.');
    }

    if (reasons.length) {
      const uniqueReasons = [...new Set(reasons)];
      const unconfigured = !controller && stationActuators.length === 0;
      unknownStations.push({
        id: station.id,
        name: station.name,
        reasons: uniqueReasons,
        severity: unconfigured ? 'warning' : 'danger',
      });
    }
  }

  const systemStateKnown = stations.length > 0 && unknownStations.length === 0;

  return {
    stations,
    fields,
    irrigating,
    upcoming,
    paused,
    recent,
    alerts,
    unknownStations,
    systemStateKnown,
  };
}
