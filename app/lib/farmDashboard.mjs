const ACTIVE_SCHEDULE_STATUSES = new Set(['pending', 'held', 'paused']);
const RECENT_OPERATION_STATUSES = new Set(['completed', 'interrupted', 'failed']);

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
    fields: farm.fields,
    stations: farm.stations,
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
