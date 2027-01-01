import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { supabase } from '../../lib/supabase';
import { useFarm } from '../../context/FarmContext';
import { useAppData } from '../../context/AppDataContext';
import { useUserPreferences } from '../../context/UserPreferencesContext';
import { getStationOperationHistory, getDemoIrrigationSimulations, getPausedStationSchedules, getPausedStationDemoSimulations } from '../../lib/farmApi';
import { getStationOperationLabel } from '../../lib/farmDashboard.mjs';
import IrrigationBottomSheet from '../../components/IrrigationBottomSheet';
import { IrrigationOperationCard } from '../../components/IrrigationDashboardCards';
import TelemetryGrid from '../../components/TelemetryGrid';
import IrrigationHistory from '../../components/IrrigationHistory';

const POWER_SOURCE_LABELS = { grid: 'Δίκτυο', generator: 'Γεννήτρια', solar: 'Ηλιακή ενέργεια', other: 'Άλλο' };
const POWER_LABELS = {
  available: 'Τροφοδοσία διαθέσιμη',
  unavailable: 'Τροφοδοσία μη διαθέσιμη',
  unknown: 'Τροφοδοσία άγνωστη',
};
const FRESHNESS_LABELS = {
  fresh: 'Πρόσφατη αναφορά',
  stale: 'Η αναφορά έχει παλιώσει',
  missing: 'Δεν υπάρχει αναφορά',
  unknown: 'Επικαιρότητα άγνωστη',
  clock_skew: 'Ασυμφωνία ώρας συσκευής',
};
const FIELD_STATUS = {
  idle: 'Χωρίς ενεργό πότισμα',
  unassigned: 'Χωρίς σύνδεση σταθμού',
  junction_missing: 'Χωρίς συνδεδεμένες βάνες',
  station_busy: 'Ο σταθμός εξυπηρετεί άλλη λειτουργία',
  starting: 'Αίτημα έναρξης',
  running: 'Λειτουργία καταγεγραμμένη',
  start_confirmed_recent: 'Η έναρξη επιβεβαιώθηκε',
  start_evidence_stale: 'Η επιβεβαίωση έχει παλιώσει',
  stop_pending: 'Αίτημα διακοπής',
  state_uncertain: 'Αβέβαιη κατάσταση',
  uncertain: 'Ελλιπή στοιχεία λειτουργίας',
  scheduled: 'Προγραμματισμένο',
  pending: 'Εκκρεμεί',
  overdue: 'Εκπρόθεσμο',
  preparation_due: 'Απαιτείται προετοιμασία',
  held: 'Σε αναστολή',
  paused: 'Σε παύση',
};
const DEVICE_ROLE_LABELS = {
  controller: 'Ελεγκτής',
  pump_controller: 'Ελεγκτής αντλίας',
  relay_controller: 'Ελεγκτής ρελέ',
  sensor_gateway: 'Πύλη αισθητήρων',
  telemetry_gateway: 'Πύλη τηλεμετρίας',
  power_monitor: 'Παρακολούθηση τροφοδοσίας',
};
const DEVICE_TYPE_LABELS = {
  controller: 'Ελεγκτής',
  gateway: 'Πύλη επικοινωνίας',
  relay: 'Ρελέ',
  pump_controller: 'Ελεγκτής αντλίας',
  sensor_gateway: 'Πύλη αισθητήρων',
  other: 'Άλλο',
};
const ACTUATOR_TYPE_LABELS = {
  pump: 'Αντλία',
  valve: 'Βάνα',
  relay: 'Ρελέ',
  motor: 'Κινητήρας',
  other: 'Άλλο',
};
const ACTUATOR_STATE_LABELS = {
  on: 'Ενεργό',
  off: 'Ανενεργό',
  open: 'Ανοικτή',
  closed: 'Κλειστή',
  unknown: 'Άγνωστη κατάσταση',
  true: 'Ενεργό',
  false: 'Ανενεργό',
  1: 'Ενεργό',
  0: 'Ανενεργό',
};
const SCHEDULE_STATUS_LABELS = {
  scheduled: 'Προγραμματισμένο',
  pending: 'Εκκρεμεί',
  held: 'Σε αναστολή',
  paused: 'Σε παύση',
  overdue: 'Εκπρόθεσμο',
  preparation_due: 'Απαιτείται προετοιμασία',
  running: 'Σε εξέλιξη',
  completed: 'Ολοκληρώθηκε',
  cancelled: 'Ακυρώθηκε',
  failed: 'Απέτυχε',
};
const HOLD_REASON_LABELS = {
  missed_window: 'Παραλείφθηκε το χρονικό παράθυρο',
  station_busy: 'Η πομόνα εξυπηρετεί άλλη λειτουργία',
  attachment_snapshot_changed: 'Οι συνδέσεις βανών έχουν αλλάξει',
  operator_acknowledgement_missing: 'Δεν υπάρχει επιβεβαίωση προετοιμασίας',
  power_unavailable: 'Η τροφοδοσία δεν είναι διαθέσιμη',
  power_report_stale: 'Η αναφορά τροφοδοσίας έχει παλιώσει',
  safety_profile_missing: 'Δεν έχει οριστεί προφίλ ασφαλείας',
  telemetry_stale: 'Η τηλεμετρία έχει παλιώσει',
  device_unhealthy: 'Η συσκευή αναφέρει πρόβλημα',
  actuator_unknown: 'Η κατάσταση ενεργοποιητή είναι άγνωστη',
  controller_unavailable: 'Ο ελεγκτής δεν είναι διαθέσιμος',
  schedule_conflict: 'Υπάρχει σύγκρουση προγράμματος',
  station_schedule_overlap: 'Υπάρχει επικάλυψη προγραμμάτων στην πομόνα',
};
const END_REASON_LABELS = {
  completed: 'Ολοκληρώθηκε',
  manual_stop: 'Διακοπή από χειριστή',
  operator_stop: 'Διακοπή από χειριστή',
  schedule_end: 'Λήξη προγράμματος',
  schedule_elapsed: 'Ολοκληρώθηκε ο προγραμματισμένος χρόνος',
  safety_timeout: 'Λήξη ορίου ασφαλείας',
  timeout: 'Έληξε το χρονικό όριο',
  safety_interlock: 'Διακοπή από δικλείδα ασφαλείας',
  controller_failure: 'Βλάβη ελεγκτή',
  power_loss: 'Απώλεια τροφοδοσίας',
  operator_cancelled: 'Ακύρωση από χειριστή',
};
const SEVERITY_LABELS = {
  critical: 'ΚΡΙΣΙΜΟ',
  warning: 'ΠΡΟΕΙΔΟΠΟΙΗΣΗ',
  info: 'ΕΝΗΜΕΡΩΣΗ',
};
const enumLabel = (value, labels) => labels[value] ?? (value ? String(value).replaceAll('_', ' ') : '—');

const dateTime = value => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    : '—';
};
const duration = seconds => {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const minutes = Math.round(seconds / 60);
  return Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}ω ${String(minutes % 60).padStart(2, '0')}λ` : `${minutes}λ`;
};
function Pill({ children, tone = 'neutral' }) {
  return <Text style={[styles.pill, tone === 'good' && styles.pillGood, tone === 'warning' && styles.pillWarning, tone === 'danger' && styles.pillDanger]}>{children}</Text>;
}
function Section({ title, action, onAction, children }) {
  return <View style={styles.section}>
    <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>{title}</Text>
      {action ? <Pressable onPress={onAction} hitSlop={8}><Text style={styles.sectionAction}>{action}</Text></Pressable> : null}
    </View>{children}
  </View>;
}
function Metric({ label, value }) {
  return <View style={styles.metric}><Text style={styles.metricValue}>{value}</Text><Text style={styles.metricLabel}>{label}</Text></View>;
}
function DeviceRow({ device }) {
  const state = device.state;
  const healthText = !device.enabled ? 'Απενεργοποιημένη συσκευή'
    : state.freshness === 'fresh' ? state.reportedHealth === 'healthy' ? 'Υγιής' : state.reportedHealth === 'fault' ? 'Βλάβη' : 'Άγνωστη κατάσταση υγείας'
      : state.freshness === 'stale' || state.freshness === 'clock_skew' ? 'Παλιότερη αναφορά υγείας'
        : 'Υγεία / επικαιρότητα άγνωστη';
  const tone = state.freshness === 'fresh' && state.reportedHealth === 'healthy' ? 'good'
    : state.freshness === 'fresh' && state.reportedHealth === 'fault' ? 'danger' : 'warning';
  return <View style={styles.listRow}><View style={styles.rowMain}>
    <Text style={styles.rowTitle}>{device.name}</Text>
    <Text style={styles.muted}>{enumLabel(device.device_role, DEVICE_ROLE_LABELS)} · {enumLabel(device.device_type, DEVICE_TYPE_LABELS)}</Text>
    <Text style={styles.muted}>Τελευταία λήψη: {dateTime(state.lastReceivedAt)}</Text>
  </View><Pill tone={tone}>{healthText}</Pill></View>;
}
function ActuatorRow({ actuator }) {
  const state = actuator.state;
  const reportedState = enumLabel(state.reportedState, ACTUATOR_STATE_LABELS);
  const desiredState = enumLabel(state.desiredState, ACTUATOR_STATE_LABELS);
  let evidenceText = 'Δεν υπάρχει στοιχείο κατάστασης ενεργοποιητή';
  if (state.evidence === 'independent_feedback') {
    evidenceText = state.independentlyConfirmed
      ? `Ανεξάρτητη επιβεβαίωση: ${reportedState}`
      : state.freshness === 'stale'
        ? `Παλιότερη ανεξάρτητη αναφορά: ${reportedState} · τρέχουσα κατάσταση άγνωστη`
        : `Ανεξάρτητη αναφορά: ${reportedState} · επικαιρότητα μη επιβεβαιωμένη`;
  } else if (state.evidence === 'controller_output') {
    evidenceText = `Έξοδος ελεγκτή: ${reportedState} · φυσική κατάσταση μη επιβεβαιωμένη`;
  }
  return <View style={styles.listRow}><View style={styles.rowMain}>
    <Text style={styles.rowTitle}>{actuator.name}</Text>
    <Text style={styles.muted}>{enumLabel(actuator.actuator_type, ACTUATOR_TYPE_LABELS)} · επιθυμητή κατάσταση: {desiredState}</Text>
    <Text style={styles.muted}>{dateTime(state.reportedAt)}</Text>
  </View><Pill tone={state.independentlyConfirmed ? 'good' : 'warning'}>{evidenceText}</Pill></View>;
}
function ActionButton({ label, onPress, secondary = false }) {
  return <Pressable onPress={onPress} style={({ pressed }) => [styles.actionButton, secondary && styles.secondaryAction, pressed && styles.pressed]}>
    <Text style={[styles.actionText, secondary && styles.secondaryActionText]}>{label}</Text>
  </Pressable>;
}
function ScheduleRow({ schedule, onPress }) {
  const statusLabel = enumLabel(schedule.status, SCHEDULE_STATUS_LABELS);
  return <Pressable onPress={onPress} style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}>
    <View style={styles.rowMain}><Text style={styles.rowTitle}>{schedule.field?.name ?? 'Χωράφι μη προσδιορισμένο'}</Text>
      <Text style={styles.muted}>{dateTime(schedule.scheduled_at)} · {duration(schedule.planned_duration_seconds)} · {statusLabel}</Text>
      {schedule.hold_reason ? <Text style={styles.warningText}>Αιτία αναστολής: {enumLabel(schedule.hold_reason, HOLD_REASON_LABELS)}</Text> : null}
    </View><Pill tone={schedule.status === 'held' ? 'warning' : 'neutral'}>{statusLabel}</Pill>
    {schedule.operation_id ? <Text style={styles.chevron}>›</Text> : null}
  </Pressable>;
}

export default function StationDetailScreen() {
  const params = useLocalSearchParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const { preferences } = useUserPreferences();
  const { dashboard: sharedDashboard, loading: dashboardLoading, error: dashboardError, loadAll } = useAppData();
  const farmId = activeFarm?.id ?? null;
  const dashboard = sharedDashboard?.farmId === farmId ? sharedDashboard : null;
  const sheetRef = useRef(null);
  const requestId = useRef(0);
  const [history, setHistory] = useState([]);
  const [demoHistory, setDemoHistory] = useState([]);
  const [pausedSchedules, setPausedSchedules] = useState([]);
  const [pausedDemoHistory, setPausedDemoHistory] = useState([]);
  const [selectedFieldId, setSelectedFieldId] = useState(null);
  const [selectedSchedule, setSelectedSchedule] = useState(null);
  const [selectedSimulation, setSelectedSimulation] = useState(null);
  const [instantOpenRequest, setInstantOpenRequest] = useState(0);
  const [fieldPickerVisible, setFieldPickerVisible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [canManageStructure, setCanManageStructure] = useState(false);
  const [canManageSafety, setCanManageSafety] = useState(false);
  const [clockNow, setClockNow] = useState(Date.now());

  const loadData = useCallback(async (forceDashboard = false) => {
    const currentRequest = ++requestId.current;
    if (!farmId || !id) { setHistory([]); setDemoHistory([]); setPausedSchedules([]); setPausedDemoHistory([]); setLoading(false); return; }
    setError(null);
    try {
      const historyPromise = getStationOperationHistory(farmId, id, 50).then(data => {
        if (currentRequest === requestId.current) setHistory(data);
        return data;
      });
      const demoPromise = (activeFarm?.is_demo
        ? getDemoIrrigationSimulations(farmId, { stationId: id, limit: 100 })
        : Promise.resolve([])).then(data => {
          if (currentRequest === requestId.current) setDemoHistory(data);
          return data;
        });
      const pausedSchedulesPromise = getPausedStationSchedules(farmId, id).then(data => {
        if (currentRequest === requestId.current) setPausedSchedules(data);
        return data;
      });
      const pausedDemoPromise = (activeFarm?.is_demo
        ? getPausedStationDemoSimulations(farmId, id)
        : Promise.resolve([])).then(data => {
          if (currentRequest === requestId.current) setPausedDemoHistory(data);
          return data;
        });
      await Promise.all([loadAll({ force: forceDashboard }), historyPromise, demoPromise, pausedSchedulesPromise, pausedDemoPromise]);
    } catch (loadError) {
      if (currentRequest === requestId.current) setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση της πομόνας.');
    } finally {
      if (currentRequest === requestId.current) { setLoading(false); setRefreshing(false); }
    }
  }, [farmId, id, activeFarm?.is_demo, loadAll]);

  useFocusEffect(useCallback(() => {
    // Refresh on focus without replacing the mounted ScrollView or resetting its position.
    loadData();
    return () => { requestId.current += 1; };
  }, [loadData]));

  useEffect(() => {
    const interval = setInterval(() => setClockNow(Date.now()), 10000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function checkPermissions() {
      if (!farmId) { setCanManageStructure(false); setCanManageSafety(false); return; }
      const [structure, safety] = await Promise.all([
        supabase.rpc('has_farm_permission', { p_farm_id: farmId, p_permission: 'farm.structure.manage' }),
        supabase.rpc('has_farm_permission', { p_farm_id: farmId, p_permission: 'farm.safety.manage' }),
      ]);
      if (!cancelled) {
        setCanManageStructure(!structure.error && Boolean(structure.data));
        setCanManageSafety(!safety.error && Boolean(safety.data));
      }
    }
    checkPermissions().catch(() => {
      if (!cancelled) { setCanManageStructure(false); setCanManageSafety(false); }
    });
    return () => { cancelled = true; };
  }, [farmId]);

  const displayModel = dashboard;
  const station = displayModel?.stations?.find(item => item.id === id) ?? null;
  const connectedFields = useMemo(() => (displayModel?.fields ?? [])
    .filter(field => field.station_id === id)
    .map(field => {
      const operation = field.irrigation?.operation;
      const status = operation && station?.operation?.record?.id === operation.id
        ? station.operation.status
        : field.irrigation?.status;
      return {
        ...field,
        station,
        irrigation: field.irrigation ? { ...field.irrigation, assignedStation: station, station, status } : null,
      };
    }), [displayModel, station, id]);
  const selectedField = connectedFields.find(field => field.id === selectedFieldId) ?? null;
  const demoMode = activeFarm?.is_demo === true;
  const irrigationHistory = [
    ...history.filter(item => Boolean(item.ended_at)).map(item => ({ ...item, source_kind: 'operation', field: connectedFields.find(field => field.id === item.field_id) ?? null })),
    ...demoHistory.filter(item => Boolean(item.ended_at) || ['completed', 'stopped', 'cancelled', 'failed', 'interrupted'].includes(item.status))
      .map(item => ({ ...item, source_kind: 'simulation', field: connectedFields.find(field => field.id === item.field_id) ?? null })),
  ].sort((a, b) => Date.parse(b.ended_at ?? b.started_at ?? '') - Date.parse(a.ended_at ?? a.started_at ?? ''));
  const schedules = useMemo(() => {
    if (!displayModel) return [];
    const all = [
      ...(displayModel.activeSchedules ?? []),
      ...(displayModel.upcomingSchedules ?? []),
      ...(displayModel.overdueSchedules ?? []),
      ...(displayModel.heldSchedules ?? []),
    ];
    return all.filter((row, index) => row.station_id === id && all.findIndex(item => item.id === row.id) === index)
      .sort((a, b) => (Date.parse(a.scheduled_at) || 0) - (Date.parse(b.scheduled_at) || 0));
  }, [displayModel, id]);
  const scheduleWindowHours = Math.max(1, Number(preferences.schedule_window_hours) || 12);
  const upcomingWindowEnd = clockNow + scheduleWindowHours * 60 * 60 * 1000;
  const upcomingSchedules = schedules.filter(item => item.status === 'pending')
    .filter(item => { const start = Date.parse(item.scheduled_at ?? ''); return Number.isFinite(start) && start >= clockNow && start <= upcomingWindowEnd; })
    .sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));
  const attentionSchedules = schedules.filter(item => ['held', 'overdue', 'preparation_due'].includes(item.status))
    .sort((a, b) => Date.parse(a.scheduled_at ?? '') - Date.parse(b.scheduled_at ?? ''));
  const nextPendingSchedule = schedules.find(item => item.status === 'pending' && Date.parse(item.scheduled_at ?? '') > clockNow) ?? null;
  const pausedItems = [
    ...pausedSchedules.map(item => ({ ...item, source_kind: 'schedule', field: connectedFields.find(field => field.id === item.field_id) ?? null })),
    ...pausedDemoHistory.map(item => ({ ...item, source_kind: 'simulation', scheduled_at: item.started_at, scheduled_end_at: item.planned_end_at, planned_duration_seconds: item.duration_seconds, field: connectedFields.find(field => field.id === item.field_id) ?? null })),
  ].sort((a, b) => Date.parse(b.updated_at ?? b.paused_at ?? b.started_at ?? '') - Date.parse(a.updated_at ?? a.paused_at ?? a.started_at ?? ''));
  const alerts = (displayModel?.alerts ?? []).filter(alert => alert.station_id === id);
  const currentOperation = station?.operation?.record ?? null;
  const hasLiveOperation = Boolean(currentOperation && ['starting', 'running', 'stop_pending', 'state_uncertain', 'uncertain', 'start_evidence_stale'].includes(currentOperation.status));
  const activeDemoSimulation = demoMode ? demoHistory.find(item => item.status === 'running' && Date.parse(item.planned_end_at) > clockNow) ?? null : null;
  const activeSegments = station?.activeSegments ?? [];
  const activeField = connectedFields.find(field => field.irrigation?.operation?.id === currentOperation?.id)
    ?? connectedFields.find(field => activeSegments.some(segment => segment.field_id === field.id))
    ?? null;
  const power = station?.power;
  const powerLabel = power?.freshness === 'fresh'
    ? POWER_LABELS[power.status] ?? POWER_LABELS.unknown
    : POWER_LABELS.unknown;
  const deviceCount = station?.devices?.length ?? 0;
  const sensorCount = station?.sensors?.length ?? 0;
  const junctionCount = station?.junctions?.length ?? 0;
  const actuatorCount = station?.actuators?.length ?? 0;

  const onRefresh = useCallback(() => { setRefreshing(true); loadData(true); }, [loadData]);
  const openIrrigation = useCallback((fieldId, schedule = null, simulation = null) => {
    setSelectedSchedule(schedule ? { ...schedule } : null);
    setSelectedSimulation(simulation ? { ...simulation } : null);
    if (selectedFieldId === fieldId) sheetRef.current?.snapToIndex(0);
    else setSelectedFieldId(fieldId);
  }, [selectedFieldId]);
  const openStationIrrigation = useCallback(() => {
    if (connectedFields.length === 1) {
      openIrrigation(connectedFields[0].id);
      return;
    }
    if (connectedFields.length > 1) setFieldPickerVisible(true);
  }, [connectedFields, openIrrigation]);

  useEffect(() => {
    if (selectedField) sheetRef.current?.snapToIndex(0);
  }, [selectedField?.id]);

  if (farmLoading || (loading && dashboardLoading && !dashboard)) return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
    <ActivityIndicator size="large" color={Colors.primary} /><Text style={styles.muted}>Φόρτωση πομόνας…</Text>
  </View></SafeAreaView>;

  if (!station) return <SafeAreaView style={styles.safeArea}><View style={styles.content}>
    <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
    <View style={styles.card}><Text style={styles.cardTitle}>{error ? 'Δεν ήταν δυνατή η φόρτωση' : 'Δεν βρέθηκε η πομόνα'}</Text>
      <Text style={styles.muted}>{error || 'Η πομόνα δεν είναι διαθέσιμη στην ενεργή εκμετάλλευση.'}</Text></View>
  </View></SafeAreaView>;

  const operationTone = ['start_confirmed_recent', 'running'].includes(station.operation.status) ? 'good'
    : ['starting','stop_pending','state_uncertain','uncertain','start_evidence_stale'].includes(station.operation.status) ? 'warning' : 'neutral';

  return <SafeAreaView style={styles.safeArea}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}>
      <Pressable onPress={() => router.back()} style={styles.backButton}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
      {error || dashboardError ? <Text style={styles.warningText}>{error || dashboardError}</Text> : null}
      <View style={styles.heading}>
        <View style={styles.headingCopy}><Text style={styles.title}>{station.name}</Text>
          <Text style={styles.subtitle}>{station.location_notes || 'Δεν έχει καταχωριστεί τοποθεσία'}</Text>
        </View><Pill tone={operationTone}>{getStationOperationLabel(station.operation.status)}</Pill>
      </View>

      <View style={styles.metrics}>
        <Metric label="Συσκευές" value={deviceCount} />
        <Metric label="Αισθητήρες" value={sensorCount} />
        <Metric label="Βάνες" value={junctionCount} />
        <Metric label="Ενεργοποιητές" value={actuatorCount} />
      </View>

      <IrrigationOperationCard
        state={hasLiveOperation || activeDemoSimulation ? 'active'
          : pausedItems.length ? 'paused'
            : attentionSchedules.length || ['interrupted', 'failed', 'unknown'].includes(currentOperation?.status) ? 'attention'
              : nextPendingSchedule ? 'scheduled' : 'idle'}
        status={activeDemoSimulation ? 'running' : attentionSchedules[0]?.status ?? station.operation.status}
        simulated={Boolean(activeDemoSimulation)}
        stationName={station.name}
        operation={activeDemoSimulation ? { started_at: activeDemoSimulation.started_at, stop_deadline_at: activeDemoSimulation.planned_end_at, requested_duration_seconds: activeDemoSimulation.duration_seconds } : currentOperation}
        schedule={pausedItems[0] ?? attentionSchedules[0] ?? nextPendingSchedule}
        fieldName={activeDemoSimulation ? connectedFields.find(field => field.id === activeDemoSimulation.field_id)?.name : hasLiveOperation ? activeField?.name : pausedItems[0]?.field?.name ?? attentionSchedules[0]?.field?.name ?? nextPendingSchedule?.field?.name}
        now={clockNow}
        message={hasLiveOperation && !activeField && !activeDemoSimulation ? 'Υπάρχει λειτουργία, αλλά δεν έχει προσδιοριστεί το χωράφι.' : connectedFields.length ? 'Δεν υπάρχει ενεργό πότισμα' : 'Δεν υπάρχουν συνδεδεμένα χωράφια.'}
        actionLabel={hasLiveOperation || activeDemoSimulation ? 'Διαχείριση' : pausedItems.length ? 'Συνέχεια' : attentionSchedules.length ? 'Έλεγχος' : nextPendingSchedule ? 'Διαχείριση' : 'Επιλογή χωραφιού'}
        disabled={!connectedFields.length}
        onPress={() => {
          if (activeDemoSimulation?.field_id) { openIrrigation(activeDemoSimulation.field_id); return; }
          if (hasLiveOperation && activeField?.id) { openIrrigation(activeField.id); return; }
          const item = pausedItems[0] ?? attentionSchedules[0] ?? nextPendingSchedule;
          if (item?.field_id) {
            openIrrigation(item.field_id, item.source_kind === 'simulation' ? null : item, item.source_kind === 'simulation' ? item : null);
            return;
          }
          openStationIrrigation();
        }}
        onInstantPress={nextPendingSchedule?.field_id ? () => {
          setSelectedSchedule(null);
          setSelectedSimulation(null);
          openIrrigation(nextPendingSchedule.field_id);
          setInstantOpenRequest(value => value + 1);
        } : undefined}
      />
      {activeSegments.length ? <View style={styles.card}>
        <Text style={styles.cardTitle}>Ενεργές αναθέσεις χωραφιών</Text>
        {activeSegments.map(segment => <Pressable key={segment.id} onPress={() => router.push(`/field/${segment.field_id}`)} style={styles.segmentRow}>
          <Text style={styles.rowTitle}>{segment.field?.name ?? 'Χωράφι'}</Text><Text style={styles.sectionAction}>Άνοιγμα ›</Text>
        </Pressable>)}
      </View> : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Τροφοδοσία</Text>
        <Text style={styles.operationText}>{powerLabel}</Text>
        <Text style={styles.muted}>{FRESHNESS_LABELS[power?.freshness] ?? 'Επικαιρότητα άγνωστη'}</Text>
        <Text style={styles.muted}>Αναφορά: {dateTime(power?.reportedAt)} · Λήψη: {dateTime(power?.receivedAt)}</Text>
        {station.power_source ? <Text style={styles.muted}>Πηγή ενέργειας εγκατάστασης: {POWER_SOURCE_LABELS[station.power_source] ?? station.power_source}</Text> : null}
        {station.safetySettings ? <View style={styles.safetySummary}>
          <Text style={styles.sectionSubTitle}>Όρια ασφαλείας</Text>
          <Text style={styles.muted}>Μέγιστη διάρκεια: {duration(station.safetySettings.maximum_runtime_seconds)}</Text>
          <Text style={styles.muted}>Χρόνος αναμονής: {station.safetySettings.cooldown_seconds} δευτ.</Text>
          <Text style={styles.muted}>Σταθεροποίηση τροφοδοσίας: {station.safetySettings.power_stable_seconds} δευτ.</Text>
          <Text style={styles.muted}>Μέγιστη ηλικία τηλεμετρίας: {station.safetySettings.telemetry_max_age_seconds} δευτ.</Text>
        </View> : <Text style={styles.warningText}>Δεν έχει οριστεί προφίλ ασφαλείας. Τα αιτήματα λειτουργίας παραμένουν αποκλεισμένα όταν απαιτούνται αυτές οι ρυθμίσεις.</Text>}
        {canManageSafety ? <ActionButton label="Ρυθμίσεις ασφαλείας" secondary onPress={() => router.push(`/station-safety/${station.id}`)} /> : null}
      </View>

      <Section title="Άρδευση πομόνας">
        <Text style={styles.muted}>Επίλεξε ποιο από τα συνδεδεμένα χωράφια θέλεις να ποτίσεις ή για ποιο θέλεις να διαχειριστείς πρόγραμμα.</Text>
        <ActionButton label="Επιλογή χωραφιού για άρδευση" onPress={openStationIrrigation} />
      </Section>

      <Section title={`Συνδεδεμένα χωράφια · ${connectedFields.length}`}>
        {connectedFields.length ? connectedFields.map(field => <View key={field.id} style={styles.fieldCard}>
          <View style={styles.fieldCardHeading}><View style={styles.rowMain}>
            <Text style={styles.rowTitle}>{field.name}</Text>
            <Text style={styles.muted}>{field.crop_type || 'Καλλιέργεια δεν έχει οριστεί'}{field.area_stremma != null ? ` · ${field.area_stremma} στρ.` : ''}</Text>
          </View><Pill tone={field.irrigation?.status === 'start_confirmed_recent' ? 'good' : ['held','preparation_due','overdue','start_evidence_stale','state_uncertain','uncertain'].includes(field.irrigation?.status) ? 'warning' : 'neutral'}>{FIELD_STATUS[field.irrigation?.status] ?? 'Άγνωστη κατάσταση'}</Pill></View>
          <View style={styles.fieldActions}>
            <ActionButton label="Άνοιγμα χωραφιού" secondary onPress={() => router.push(`/field/${field.id}`)} />
            <ActionButton label="Άρδευση / Πρόγραμμα" onPress={() => openIrrigation(field.id)} />
          </View>
        </View>) : <Text style={styles.muted}>Δεν υπάρχουν χωράφια με στατική σύνδεση σε αυτή την πομόνα.</Text>}
        {canManageStructure ? <ActionButton label="+ Σύνδεση χωραφιού" secondary onPress={() => router.push(`/structure/assign?stationId=${station.id}`)} /> : null}
      </Section>

      <Section title={`Σε παύση · ${pausedItems.length}`}>
        {pausedItems.length ? pausedItems.map(item => <ScheduleRow
          key={`${item.source_kind}-${item.id}`}
          schedule={item}
          onPress={() => item.field_id && openIrrigation(
            item.field_id,
            item.source_kind === 'schedule' ? item : null,
            item.source_kind === 'simulation' ? item : null,
          )}
        />) : <Text style={styles.muted}>Δεν υπάρχουν ποτίσματα σε παύση.</Text>}
      </Section>

      <Section title={`Προσεχή · ${upcomingSchedules.length}`}>
        {upcomingSchedules.length ? upcomingSchedules.map(schedule => <ScheduleRow
          key={schedule.id}
          schedule={schedule}
          onPress={() => schedule.field_id && openIrrigation(schedule.field_id, schedule)}
        />) : <Text style={styles.muted}>Δεν υπάρχουν προγραμματισμένα ποτίσματα στο επόμενο διάστημα των {scheduleWindowHours} ωρών.</Text>}
      </Section>

      {attentionSchedules.length ? <Section title={`Χρειάζονται ενέργεια · ${attentionSchedules.length}`}>
        {attentionSchedules.map(schedule => <ScheduleRow
          key={schedule.id}
          schedule={schedule}
          onPress={() => schedule.field_id && openIrrigation(schedule.field_id, schedule)}
        />)}
      </Section> : null}

      <Section title={`Χειροκίνητες βάνες · ${junctionCount}`} action="Συνδέσεις" onAction={() => router.push(`/structure/link?stationId=${station.id}`)}>
        {station.junctions.length ? station.junctions.map(junction => <Pressable key={junction.id} onPress={() => router.push(`/junction/${junction.id}`)} style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}>
          <View style={styles.rowMain}><Text style={styles.rowTitle}>{junction.name}</Text>
            <Text style={styles.muted}>Συνδεδεμένα χωράφια: {junction.fields.length ? junction.fields.map(field => field.name).join(', ') : 'Κανένα'}</Text>
            {junction.notes ? <Text style={styles.muted}>{junction.notes}</Text> : null}
            <Text style={styles.warningText}>Χειροκίνητη βάνα · η φυσική θέση δεν παρακολουθείται.</Text>
          </View><Text style={styles.chevron}>›</Text>
        </Pressable>) : <Text style={styles.muted}>Δεν έχουν καταχωριστεί χειροκίνητες βάνες σε αυτή την πομόνα.</Text>}
        {canManageStructure ? <View style={styles.actionRow}>
          <ActionButton label="+ Νέα βάνα" secondary onPress={() => router.push(`/structure/new?kind=junction&stationId=${station.id}`)} />
          <ActionButton label="Διαχείριση συνδέσεων" secondary onPress={() => router.push(`/structure/link?stationId=${station.id}`)} />
        </View> : null}
      </Section>

      <Section title={`Συσκευές · ${deviceCount}`}>
        {station.devices.length ? station.devices.map(device => <DeviceRow key={device.id} device={device} />)
          : <Text style={styles.muted}>Δεν έχουν καταχωριστεί συσκευές για αυτή την πομόνα.</Text>}
      </Section>

      <Section title={`Αισθητήρες · ${sensorCount}`}>
        {station.sensors.length ? <TelemetryGrid sensors={station.sensors} compact onSensorPress={sensor => router.push(`/sensor/${sensor.id}`)} />
          : <Text style={styles.muted}>Δεν υπάρχουν ενεργοί αισθητήρες συνδεδεμένοι με αυτό την πομόνα.</Text>}
      </Section>

      <Section title={`Ενεργοποιητές · ${actuatorCount}`}>
        {station.actuators.length ? station.actuators.map(actuator => <ActuatorRow key={actuator.id} actuator={actuator} />)
          : <Text style={styles.muted}>Δεν έχουν καταχωριστεί ενεργοί ενεργοποιητές.</Text>}
      </Section>

      <Section title={`Ανοικτές ειδοποιήσεις · ${alerts.length}`}>
        {alerts.length ? alerts.map(alert => <View key={alert.id} style={styles.alertRow}>
          <View style={styles.rowMain}><Text style={styles.rowTitle}>{alert.title}</Text><Text style={styles.muted}>{alert.summary}</Text>
            <Text style={styles.muted}>{enumLabel(alert.severity, SEVERITY_LABELS)} · {dateTime(alert.last_occurred_at)}</Text></View>
          <Pill tone={alert.severity === 'critical' ? 'danger' : 'warning'}>{alert.severity}</Pill>
        </View>) : <Text style={styles.muted}>Δεν υπάρχουν ανοικτές ειδοποιήσεις για αυτή την πομόνα.</Text>}
      </Section>

      <Section title={`Ιστορικό άρδευσης · ${irrigationHistory.length}`}>
        <IrrigationHistory context="station" items={irrigationHistory.slice(0, 10)} now={clockNow}
          emptyMessage="Δεν υπάρχουν καταγεγραμμένες λειτουργίες άρδευσης για αυτή την πομόνα."
          onItemPress={item => router.push({ pathname: '/irrigation/[id]', params: { id: item.id, kind: item.source_kind === 'simulation' ? 'demo' : 'operation' } })}
        />
        <Pressable onPress={() => router.push({ pathname: '/irrigation-history', params: { stationId: station.id } })} accessibilityRole="button" style={({ pressed }) => [styles.historyShowAll, pressed && styles.pressed]}>
          <Text style={styles.historyShowAllText}>Εμφάνιση όλου του ιστορικού</Text>
          <Text style={styles.historyShowAllChevron}>›</Text>
        </Pressable>
      </Section>

      <Section title="Στοιχεία πομόνας">
        <View style={styles.profileCard}>
          <Text style={styles.muted}>Μοντέλο αντλίας: {station.pump_model || 'Δεν έχει καταχωριστεί'}</Text>
          <Text style={styles.muted}>Μοντέλο καρουλιού: {station.reel_model || 'Δεν έχει καταχωριστεί'}</Text>
          {station.latitude != null && station.longitude != null ? <Text style={styles.muted}>Συντεταγμένες: {station.latitude}, {station.longitude}</Text> : null}
          {station.notes ? <Text style={styles.muted}>Σημειώσεις: {station.notes}</Text> : null}
        </View>
        {canManageStructure ? <ActionButton label="Επεξεργασία στοιχείων πομόνας" secondary onPress={() => router.push(`/structure/edit?kind=station&id=${station.id}`)} /> : null}
      </Section>
    </ScrollView>

    <Modal
      visible={fieldPickerVisible}
      transparent
      animationType="fade"
      onRequestClose={() => setFieldPickerVisible(false)}
    >
      <View style={styles.fieldPickerBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setFieldPickerVisible(false)} />
        <View style={styles.fieldPickerCard}>
          <Text style={styles.fieldPickerTitle}>Επιλογή χωραφιού</Text>
          <Text style={styles.muted}>Η άρδευση και τα προγράμματα αφορούν ένα χωράφι κάθε φορά.</Text>
          {connectedFields.map(field => (
            <Pressable
              key={field.id}
              style={styles.fieldPickerRow}
              onPress={() => {
                setFieldPickerVisible(false);
                openIrrigation(field.id);
              }}
            >
              <View style={styles.rowMain}>
                <Text style={styles.rowTitle}>{field.name}</Text>
                <Text style={styles.muted}>{field.crop_type || 'Καλλιέργεια δεν έχει οριστεί'}</Text>
              </View>
              <Text style={styles.fieldPickerArrow}>›</Text>
            </Pressable>
          ))}
          <ActionButton label="Ακύρωση" secondary onPress={() => setFieldPickerVisible(false)} />
        </View>
      </View>
    </Modal>
        {selectedField ? <IrrigationBottomSheet sheetRef={sheetRef} farmId={farmId} field={selectedField} dashboard={displayModel} demoMode={demoMode} scheduleWindowHours={preferences.schedule_window_hours} initialSchedule={selectedSchedule} initialSimulation={selectedSimulation} instantOpenRequest={instantOpenRequest} onComplete={() => loadData(true)} onSimulationChange={() => loadData(true)} onClose={() => { setSelectedSchedule(null); setSelectedSimulation(null); }} /> : null}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 44 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  backButton: { alignSelf: 'flex-start', marginTop: 4, marginBottom: 12, paddingVertical: 4, paddingRight: 12 },
  back: { color: Colors.primary, fontSize: 15, fontWeight: '700' },
  heading: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 15 },
  headingCopy: { flex: 1 }, title: { color: Colors.text, fontSize: 26, fontWeight: '800' }, subtitle: { color: Colors.subtle, fontSize: 13, marginTop: 4 },
  metrics: { flexDirection: 'row', backgroundColor: Colors.white, borderRadius: 14, paddingVertical: 12, marginBottom: 14, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.07, shadowRadius: 7, elevation: 1 },
  metric: { flex: 1, alignItems: 'center' }, metricValue: { color: Colors.text, fontSize: 20, fontWeight: '800' }, metricLabel: { color: Colors.subtle, fontSize: 10, marginTop: 3 },
  card: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 14, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 8, elevation: 2 },
  cardTitle: { color: Colors.text, fontSize: 17, fontWeight: '800' }, operationText: { color: Colors.text, fontSize: 15, fontWeight: '700', marginTop: 8 },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 17, marginTop: 4 }, warningText: { color: Colors.warning, fontSize: 11, lineHeight: 16, marginTop: 5 },
  section: { backgroundColor: Colors.white, borderRadius: 14, padding: 15, marginBottom: 13, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 7, elevation: 1 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 10 }, sectionTitle: { color: Colors.text, fontSize: 15, fontWeight: '800' }, sectionAction: { color: Colors.primary, fontSize: 11, fontWeight: '800' }, sectionSubTitle: { color: Colors.text, fontSize: 12, fontWeight: '800', marginBottom: 5 },
  pill: { overflow: 'hidden', color: Colors.text, backgroundColor: Colors.background, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5, fontSize: 10, fontWeight: '700', textAlign: 'center' },
  pillGood: { backgroundColor: '#e2f2e7', color: Colors.primary }, pillWarning: { backgroundColor: '#fff1d6', color: '#8a5a00' }, pillDanger: { backgroundColor: '#fbe5e7', color: Colors.danger },
  rowMain: { flex: 1 }, rowTitle: { color: Colors.text, fontSize: 13, fontWeight: '700' }, mutedSmall: { color: Colors.subtle, fontSize: 10 },
  listRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: Colors.background },
  right: { alignItems: 'flex-end', gap: 6, maxWidth: '46%' }, value: { color: Colors.text, fontSize: 15, fontWeight: '800' },
  historyShowAll: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#edf4fb' }, historyShowAllText: { color: '#245b9e', fontSize: 12, fontWeight: '800' }, historyShowAllChevron: { color: '#245b9e', fontSize: 19 },
  fieldPickerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.48)', justifyContent: 'center', padding: 22 },
  fieldPickerCard: { backgroundColor: Colors.white, borderRadius: 18, padding: 18, gap: 12 },
  fieldPickerTitle: { color: Colors.text, fontSize: 19, fontWeight: '800' },
  fieldPickerRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#e8e8e8', gap: 12 },
  fieldPickerArrow: { color: Colors.primary, fontSize: 26, fontWeight: '600' },
  fieldCard: { borderTopWidth: 1, borderTopColor: Colors.background, paddingTop: 11, marginTop: 5 }, fieldCardHeading: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  fieldActions: { flexDirection: 'row', gap: 8, marginTop: 10 }, actionButton: { flex: 1, minHeight: 42, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary },
  actionText: { color: Colors.white, fontSize: 11, fontWeight: '800', textAlign: 'center' }, secondaryAction: { backgroundColor: Colors.background }, secondaryActionText: { color: Colors.primary },
  segmentList: { marginTop: 10, padding: 10, backgroundColor: Colors.background, borderRadius: 10 }, segmentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 7, borderTopWidth: 1, borderTopColor: Colors.white },
  safetySummary: { marginTop: 12, padding: 10, backgroundColor: Colors.background, borderRadius: 10 }, profileCard: { marginTop: 4 }, actionRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  alertRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderTopWidth: 1, borderTopColor: Colors.background },
  warning: { color: Colors.warning }, good: { color: Colors.success }, danger: { color: Colors.danger }, chevron: { color: Colors.subtle, fontSize: 23 }, pressed: { opacity: 0.76 },
});
