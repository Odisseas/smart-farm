const ACTIVE_SCHEDULE_STATUSES = new Set(['pending', 'held', 'paused']);
const RECENT_OPERATION_STATUSES = new Set(['completed', 'interrupted', 'failed']);

const ACTIVE_OPERATION_STATUSES = new Set(['starting', 'running', 'stop_pending', 'state_uncertain']);

function effectiveAssignment(assignments = [], atMs = Date.now()) {
  return assignments
    .filter(row => {
      const starts = validTime(row.starts_at);
      const ends = row.ends_at ? validTime(row.ends_at) : null;
      return starts !== null && starts <= atMs && (ends === null || ends > atMs);
    })
    .sort((a, b) => {
      const typeOrder = (a.assignment_type === 'temporary' ? 0 : 1)
        - (b.assignment_type === 'temporary' ? 0 : 1);
      return typeOrder || (validTime(b.starts_at) ?? 0) - (validTime(a.starts_at) ?? 0);
    })[0] ?? null;
}

function operationFieldId(station, schedules, acknowledgements) {
  const operation = station?.operation?.record;
  if (!operation || !ACTIVE_OPERATION_STATUSES.has(operation.status)) return null;
  const segment = (station.activeSegments ?? []).find(row => row.operation_id === operation.id);
  if (segment) return segment.field_id;
  const schedule = schedules.find(row => row.id === operation.schedule_id);
  if (schedule) return schedule.field_id;
  const acknowledgement = acknowledgements.find(row =>
    row.operation_id === operation.id && row.station_id === station.id
  );
  return acknowledgement?.target_field_id ?? null;
}

function buildFieldIrrigation(field, stations, schedules, activeSchedules, acknowledgements, nowMs) {
  const assignment = effectiveAssignment(field.assignments, nowMs);
  const assignedStation = assignment ? stations.find(row => row.id === assignment.station_id) ?? null : null;
  const junctions = (field.junctions ?? [])
    .filter(row => !row.retired_at && (!assignedStation || row.station_id === assignedStation.id))
    .sort((a, b) => (validTime(b.updated_at) ?? 0) - (validTime(a.updated_at) ?? 0));
  const junction = junctions[0] ?? null;

  const fieldOperation = stations
    .map(station => ({
      station,
      operation: station.operation?.record ?? null,
      fieldId: operationFieldId(station, activeSchedules, acknowledgements),
    }))
    .find(item => item.fieldId === field.id) ?? null;

  const busyOperation = assignedStation?.operation?.record
    && ACTIVE_OPERATION_STATUSES.has(assignedStation.operation.record.status)
    ? assignedStation.operation.record
    : null;
  const currentSchedule = activeSchedules.find(row => row.field_id === field.id) ?? null;
  const fieldSchedules = schedules
    .filter(row => row.field_id === field.id)
    .sort((a, b) => (validTime(a.scheduled_at) ?? 0) - (validTime(b.scheduled_at) ?? 0));
  const nextSchedule = fieldSchedules.find(row => row.status === 'pending')
    ?? fieldSchedules.find(row => row.status === 'held')
    ?? fieldSchedules.find(row => row.status === 'paused')
    ?? null;

  let status = 'idle';
  if (fieldOperation) {
    status = fieldOperation.station.operation.status;
  } else if (currentSchedule) {
    status = currentSchedule.status;
  } else if (busyOperation) {
    status = 'station_busy';
  } else if (nextSchedule) {
    status = nextSchedule.status === 'pending'
      ? (validTime(nextSchedule.scheduled_at) < nowMs ? 'overdue' : 'scheduled')
      : nextSchedule.status;
  } else if (!assignment) {
    status = 'unassigned';
  } else if (!junction) {
    status = 'junction_missing';
  } else if (junction.reported_status !== 'on') {
    status = 'junction_unknown';
  }

  return {
    status,
    assignment,
    station: fieldOperation?.station ?? assignedStation,
    assignedStation,
    junction,
    operation: fieldOperation?.operation ?? null,
    busyOperation: fieldOperation ? null : busyOperation,
    operationFieldId: fieldOperation?.fieldId ?? null,
    currentSchedule,
    nextSchedule,
    schedules: fieldSchedules,
  };
}

function validTime(value) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

function newestFirst(a, b, key) {
  return (validTime(b[key]) ?? 0) - (validTime(a[key]) ?? 0);
}

export function buildFarmDashboardModel(input, nowMs = Date.now(), scheduleWindowHours = 12) {
  const farm = input?.farmReadModel;
  if (!farm?.farmId) throw new Error('An active farm read model is required.');

  const fieldsById = new Map(farm.fields.map(field => [field.id, field]));
  const stationsById = new Map(farm.stations.map(station => [station.id, station]));
  const schedules = (input.schedules ?? [])
    .filter(row => row.farm_id === farm.farmId && ACTIVE_SCHEDULE_STATUSES.has(row.status))
    .map(row => ({
      ...row,
      field: fieldsById.get(row.field_id) ?? null,
      station: stationsById.get(row.station_id) ?? null,
    }));

  const activeSchedules = (input.activeSchedules ?? [])
    .filter(row => row.farm_id === farm.farmId && ['starting', 'running', 'cancelling'].includes(row.status))
    .map(row => ({
      ...row,
      field: fieldsById.get(row.field_id) ?? null,
      station: stationsById.get(row.station_id) ?? null,
    }));
  const acknowledgements = farm.routingAcknowledgements ?? [];
  const fields = farm.fields.map(field => ({
    ...field,
    irrigation: buildFieldIrrigation(
      field, farm.stations, schedules, activeSchedules, acknowledgements, nowMs,
    ),
  }));

  const windowEnd = nowMs + Math.max(1, Number(scheduleWindowHours) || 12) * 60 * 60 * 1000;
  const pendingSchedules = schedules.filter(row => row.status === 'pending');
  const upcomingSchedules = pendingSchedules
    .filter(row => {
      const start = validTime(row.scheduled_at);
      return start !== null && start >= nowMs && start <= windowEnd;
    })
    .sort((a, b) => newestFirst(a, b, 'scheduled_at') * -1);
  const overdueSchedules = pendingSchedules
    .filter(row => {
      const start = validTime(row.scheduled_at);
      return start !== null && start < nowMs;
    })
    .sort((a, b) => newestFirst(a, b, 'scheduled_at'))
    .slice(0, 20);

  const heldSchedules = schedules
    .filter(row => row.status === 'held')
    .sort((a, b) => newestFirst(a, b, 'scheduled_at'));
  const pausedSchedules = schedules
    .filter(row => row.status === 'paused')
    .sort((a, b) => newestFirst(a, b, 'scheduled_at'));

  const alerts = (input.alerts ?? [])
    .filter(row => row.farm_id === farm.farmId && row.status === 'open')
    .sort((a, b) => newestFirst(a, b, 'last_occurred_at'));

  const recentOperations = (input.recentOperations ?? [])
    .filter(row =>
      row.farm_id === farm.farmId &&
      RECENT_OPERATION_STATUSES.has(row.status) &&
      row.ended_at &&
      row.end_received_at
    )
    .map(row => ({
      ...row,
      station: stationsById.get(row.station_id) ?? null,
      field: row.field_id ? fieldsById.get(row.field_id) ?? null : null,
    }))
    .sort((a, b) => newestFirst(a, b, 'end_received_at'))
    .slice(0, 5);

  const sensorList = farm.fields.flatMap(field => field.sensors ?? []);
  const attentionFreshness = new Set(['stale', 'suspect', 'clock_skew']);
  return {
    farmId: farm.farmId,
    fields,
    stations: farm.stations,
    activeSchedules,
    alerts,
    upcomingSchedules,
    overdueSchedules,
    heldSchedules,
    pausedSchedules,
    recentOperations,
    summary: {
      fieldCount: farm.fields.length,
      stationCount: farm.stations.length,
      freshSensorCount: sensorList.filter(sensor => sensor.freshness === 'fresh').length,
      attentionSensorCount: sensorList.filter(sensor => attentionFreshness.has(sensor.freshness)).length,
      missingSensorCount: sensorList.filter(sensor => sensor.freshness === 'missing').length,
      openAlertCount: alerts.length,
      criticalAlertCount: alerts.filter(alert => alert.severity === 'critical').length,
      upcomingScheduleCount: upcomingSchedules.length,
      overdueScheduleCount: overdueSchedules.length,
    },
  };
}

export function getStationOperationLabel(status) {
  const labels = {
    none: 'Δεν υπάρχει πρόσφατη λειτουργία',
    starting: 'Εκκίνηση σε αναμονή επιβεβαίωσης',
    start_confirmed_recent: 'Η έναρξη επιβεβαιώθηκε πρόσφατα',
    start_evidence_stale: 'Η επιβεβαίωση έναρξης έχει λήξει',
    stop_pending: 'Διακοπή σε αναμονή επιβεβαίωσης',
    state_uncertain: 'Η κατάσταση λειτουργίας είναι αβέβαιη',
    uncertain: 'Δεν υπάρχουν επαρκή στοιχεία επιβεβαίωσης',
    completed: 'Η λειτουργία ολοκληρώθηκε σύμφωνα με τα καταγεγραμμένα στοιχεία',
    interrupted: 'Η λειτουργία διακόπηκε σύμφωνα με τα καταγεγραμμένα στοιχεία',
    failed: 'Η λειτουργία απέτυχε',
    unknown: 'Άγνωστη κατάσταση λειτουργίας',
  };
  return labels[status] ?? labels.unknown;
}
