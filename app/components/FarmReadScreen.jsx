import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';
import { Colors } from '../constants/colors';
import { useFarm } from '../context/FarmContext';
import { useAppData } from '../context/AppDataContext';
import { getDemoIrrigationSimulations } from '../lib/farmApi';
import StatusPill from './StatusPill';

const POWER_SOURCE_LABELS = { grid: 'Δίκτυο', generator: 'Γεννήτρια', solar: 'Ηλιακή ενέργεια', other: 'Άλλο' };
const IRRIGATION_TYPE_LABELS = {
  drip: 'Στάγδην άρδευση',
  sprinkler: 'Καταιονισμός',
  flood: 'Κατάκλυση',
  furrow: 'Αυλάκια',
  other: 'Άλλος τύπος άρδευσης',
};

function getFieldTelemetry(field) {
  const sensors = Array.isArray(field?.sensors) ? field.sensors : [];
  if (!sensors.length) {
    return { tone: 'offline', message: 'Δεν υπάρχουν αισθητήρες στο χωράφι', lastSeen: '—' };
  }

  const freshCount = sensors.filter(sensor => sensor.freshness === 'fresh').length;
  const latestReading = sensors
    .map(sensor => sensor.latestReading)
    .filter(Boolean)
    .sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at))[0] ?? null;
  const tone = freshCount === sensors.length ? 'good' : freshCount > 0 ? 'warning' : 'offline';

  return {
    tone,
    message: freshCount
      ? `${freshCount} από ${sensors.length} αισθητήρες με πρόσφατη ένδειξη`
      : 'Δεν υπάρχει πρόσφατη ένδειξη αισθητήρων',
    lastSeen: latestReading?.recorded_at ? formatTime(latestReading.recorded_at) : 'Χωρίς ενδείξεις',
  };
}

const OPERATION_LABELS = {
  none: 'Δεν υπάρχει καταγεγραμμένη λειτουργία',
  starting: 'Αίτημα έναρξης · αναμονή επιβεβαίωσης',
  running: 'Υπάρχει καταγεγραμμένη λειτουργία',
  start_confirmed_recent: 'Λήφθηκε στοιχείο έναρξης πρόσφατα',
  start_evidence_stale: 'Η επιβεβαίωση έναρξης έχει παλιώσει',
  stop_pending: 'Αίτημα διακοπής · αναμονή επιβεβαίωσης',
  state_uncertain: 'Αβέβαιη κατάσταση',
  uncertain: 'Ελλιπή στοιχεία έναρξης',
  completed: 'Ολοκληρώθηκε',
  interrupted: 'Διακόπηκε',
  failed: 'Απέτυχε',
  unknown: 'Άγνωστη κατάσταση λειτουργίας',
};

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? hours + 'ω ' + String(minutes % 60).padStart(2, '0') + 'λ' : minutes + 'λ';
}

function Summary({ items, compact = false }) {
  return (
    <View style={[styles.summary, compact && styles.summaryCompact]}>
      {items.map(item => (
        <View key={item.label} style={[styles.summaryItem, compact && styles.summaryItemCompact]}>
          <Text style={styles.summaryValue}>{item.value}</Text>
          <Text style={[styles.summaryLabel, compact && styles.summaryLabelCompact]}>{item.label}</Text>
        </View>
      ))}
    </View>
  );
}

function getFieldStatusPill(field, simulation) {
  const status = field.irrigation?.status ?? 'unknown';
  const operationStatuses = new Set(['starting', 'running', 'start_confirmed_recent', 'start_evidence_stale', 'stop_pending', 'cancelling', 'state_uncertain', 'uncertain', 'interrupted']);
  if (operationStatuses.has(status)) {
    const operationLabels = {
      starting: 'Εκκίνηση', running: 'Καταγεγραμμένη λειτουργία',
      start_confirmed_recent: 'Ποτίζει', start_evidence_stale: 'Αβέβαιο',
      stop_pending: 'Διακοπή', cancelling: 'Διακοπή',
      state_uncertain: 'Αβέβαιο', uncertain: 'Αβέβαιο', interrupted: 'Διακόπηκε',
    };
    return { label: operationLabels[status], tone: status === 'start_confirmed_recent' ? 'good' : 'warning', active: status === 'start_confirmed_recent' };
  }
  if (simulation?.status === 'paused') return { label: 'Σε παύση', tone: 'warning', active: false };
  if (simulation?.status === 'running') return { label: 'Ποτίζει', tone: 'good', active: true };
  const labels = {
    idle: 'Χωρίς ενεργό πότισμα',
    unassigned: 'Χωρίς Πομόνα',
    junction_missing: 'Χωρίς βάνες',
    station_busy: 'Πομόνα απασχολημένη',
    starting: 'Εκκίνηση',
    running: 'Καταγεγραμμένη λειτουργία',
    start_confirmed_recent: 'Ποτίζει',
    start_evidence_stale: 'Αβέβαιο',
    stop_pending: 'Διακοπή',
    cancelling: 'Διακοπή',
    state_uncertain: 'Αβέβαιο',
    uncertain: 'Αβέβαιο',
    scheduled: 'Προγραμματισμένο',
    pending: 'Εκκρεμεί',
    overdue: 'Εκπρόθεσμο',
    preparation_due: 'Προετοιμασία βανών',
    held: 'Σε αναστολή',
    paused: 'Σε παύση',
    interrupted: 'Διακόπηκε',
    completed: 'Ολοκληρώθηκε',
    failed: 'Απέτυχε',
  };
  const tone = ['start_confirmed_recent'].includes(status) ? 'good'
    : ['starting', 'running', 'start_evidence_stale', 'stop_pending', 'cancelling', 'state_uncertain', 'uncertain', 'station_busy', 'preparation_due', 'held', 'paused'].includes(status) ? 'warning'
      : status === 'overdue' || status === 'failed' ? 'danger'
        : ['scheduled', 'pending'].includes(status) ? 'info' : 'neutral';
  return { label: labels[status] ?? 'Άγνωστη κατάσταση', tone, active: status === 'start_confirmed_recent' };
}

function FieldCard({ field, onPress, simulation }) {
  const telemetry = getFieldTelemetry(field);
  const rented = field.is_rented === true;
  const statusPill = getFieldStatusPill(field, simulation);
  const activeOperation = Boolean(field.irrigation?.operation)
    && ['starting', 'running', 'start_confirmed_recent', 'start_evidence_stale', 'stop_pending', 'cancelling', 'state_uncertain', 'uncertain', 'interrupted'].includes(field.irrigation.status);
  const simulatedRunning = simulation?.status === 'running';
  const simulatedPaused = simulation?.status === 'paused';
  const currentIrrigation = (activeOperation && field.irrigation.status === 'start_confirmed_recent') || simulatedRunning;
  const uncertainOperation = (activeOperation && !currentIrrigation) || simulatedPaused;
  const titleColor = currentIrrigation ? Colors.white : Colors.text;
  const secondaryColor = currentIrrigation ? '#e5f2e9' : uncertainOperation ? '#805500' : Colors.subtle;
  const infoPillStyle = currentIrrigation
    ? { backgroundColor: '#24563f', color: Colors.white }
    : uncertainOperation ? { backgroundColor: '#ffedc2', color: '#805500' } : null;

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.fieldOverviewCard, currentIrrigation && styles.fieldOverviewCardIrrigating, uncertainOperation && styles.fieldOverviewCardUncertain, pressed && { opacity: 0.78 }]}>
      <View style={styles.fieldCardHeader}>
        <View style={styles.fieldCardTitleBlock}>
          <Text style={[styles.fieldOverviewName, { color: titleColor }]}>{field.name}</Text>
          <Text style={[styles.fieldOverviewCrop, { color: secondaryColor }]}>
            {field.crop_type || 'Καλλιέργεια δεν έχει οριστεί'}
            {field.seed_variety ? ` · ${field.seed_variety}` : ''}
          </Text>
        </View>
        <StatusPill label={statusPill.label} tone={statusPill.tone} active={statusPill.active} inverted={currentIrrigation} />
      </View>

      <View style={styles.fieldInfoPills}>
        {field.irrigation_type ? <Text style={[styles.fieldInfoPill, infoPillStyle]}>{IRRIGATION_TYPE_LABELS[field.irrigation_type] ?? field.irrigation_type}</Text> : null}
        {field.area_stremma != null ? <Text style={[styles.fieldInfoPill, infoPillStyle]}>{field.area_stremma} στρ.</Text> : null}
        <Text style={[styles.fieldInfoPill, infoPillStyle]}>{rented ? 'Ενοικίαση' : field.is_rented === false ? 'Ιδιοκτησία' : 'Ιδιοκτησία άγνωστη'}</Text>
      </View>

      <View style={styles.fieldCardFooter}>
        <Text style={[styles.fieldStatusMessage, telemetry.tone === 'good' ? styles.good : telemetry.tone === 'warning' ? styles.warning : styles.offlineText, currentIrrigation && { color: Colors.white }, uncertainOperation && { color: '#805500' }]}>
          {telemetry.message}
        </Text>
        <Text style={[styles.fieldLastSeen, currentIrrigation && { color: '#e5f2e9' }, uncertainOperation && { color: '#805500' }]}>◷ {telemetry.lastSeen}</Text>
      </View>
      {simulation ? (
        <View style={styles.fieldSimulationBlock}>
          <Text style={[styles.fieldSimulationTitle, currentIrrigation && { color: Colors.white }, simulatedPaused && { color: '#805500' }]}>{simulatedPaused ? 'Άρδευση σε παύση' : 'Άρδευση σε εξέλιξη'}</Text>
          <Text style={[styles.fieldIrrigationDetail, currentIrrigation && { color: '#e5f2e9' }, simulatedPaused && { color: '#805500' }]}>
            Έναρξη: {formatTime(simulation.started_at)} · λήξη: {formatTime(simulation.planned_end_at)}
          </Text>
        </View>
      ) : null}
      {field.irrigation?.status && !['idle', 'unassigned', 'junction_missing'].includes(field.irrigation.status) ? (
        <View style={[styles.fieldIrrigationBlock, currentIrrigation && { borderTopColor: '#ffffff55' }]}>
          <Text style={[styles.fieldIrrigationHint, currentIrrigation && { color: Colors.white }]}>
            {['scheduled', 'pending'].includes(field.irrigation.status) ? 'Προγραμματισμένο πότισμα'
              : field.irrigation.status === 'held' ? 'Πρόγραμμα σε αναστολή'
                : field.irrigation.status === 'paused' ? 'Πρόγραμμα σε παύση'
                  : field.irrigation.status === 'preparation_due' ? 'Απαιτείται προετοιμασία βανών'
                    : field.irrigation.status === 'station_busy' ? 'Η πομόνα απασχολείται'
                      : field.irrigation.status === 'overdue' ? 'Εκπρόθεσμο πρόγραμμα'
                        : 'Άρδευση σε εξέλιξη'}
          </Text>
          {(field.irrigation.currentSchedule || field.irrigation.nextSchedule) ? (
            <Text style={[styles.fieldIrrigationDetail, currentIrrigation && { color: '#e5f2e9' }]}>
              {formatTime((field.irrigation.currentSchedule || field.irrigation.nextSchedule).scheduled_at)}
              {` · ${formatDuration((field.irrigation.currentSchedule || field.irrigation.nextSchedule).planned_duration_seconds)} · έως ${formatTime((field.irrigation.currentSchedule || field.irrigation.nextSchedule).scheduled_end_at)}`}
            </Text>
          ) : field.irrigation.operation?.started_at ? (
            <Text style={styles.fieldIrrigationDetail}>Έναρξη: {formatTime(field.irrigation.operation.started_at)}</Text>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

function StationCard({ station, fields, canManageStructure, canManageSafety, onViewStation, onAddJunction, onManageJunctions, onManageSafety, onEditStation }) {
  const operation = station.operation;
  const needsAttention = ['starting','stop_pending','state_uncertain','uncertain','start_evidence_stale'].includes(operation.status);
  const operationColor = ['start_confirmed_recent', 'running'].includes(operation.status) ? Colors.success
    : needsAttention ? Colors.warning
      : operation.status === 'failed' ? Colors.danger : Colors.subtle;
  const powerFresh = station.power.freshness === 'fresh';
  const powerText = powerFresh
    ? station.power.status === 'available' ? 'Τροφοδοσία διαθέσιμη'
      : station.power.status === 'unavailable' ? 'Τροφοδοσία μη διαθέσιμη' : 'Τροφοδοσία άγνωστη'
    : station.power.freshness === 'stale' || station.power.freshness === 'clock_skew'
      ? 'Η αναφορά τροφοδοσίας έχει παλιώσει'
      : 'Δεν υπάρχει πρόσφατη αναφορά τροφοδοσίας';
  const powerColor = powerFresh && station.power.status === 'available' ? Colors.success
    : powerFresh && station.power.status === 'unavailable' ? Colors.warning : Colors.warning;

  return (
    <View style={styles.card}>
      <View style={styles.fieldTitleRow}>
        <Pressable onPress={onViewStation} style={styles.flex}>
          <Text style={styles.cardTitle}>{station.name}</Text>
          <Text style={styles.inlineActionText}>Άνοιγμα πομόνας ›</Text>
        </Pressable>
        {canManageStructure ? (
          <Pressable onPress={onEditStation} style={styles.inlineAction}>
            <Text style={styles.inlineActionText}>Επεξεργασία</Text>
          </Pressable>
        ) : null}
      </View>
      <Text style={styles.muted}>{station.location_notes || 'Δεν έχει καταχωριστεί τοποθεσία'}</Text>
      <View style={styles.pills}>
        {station.power_source ? <Text style={styles.pill}>{POWER_SOURCE_LABELS[station.power_source] ?? station.power_source}</Text> : null}
        <Text style={styles.pill}>{fields.length} χωράφια</Text>
        <Text style={styles.pill}>{station.junctions.length} χειροκίνητες βάνες</Text>
      </View>

      <View style={styles.networkStatusBlock}>
        <View style={styles.networkStatusRow}>
          <Text style={styles.networkStatusLabel}>Λειτουργία</Text>
          <Text style={[styles.networkStatusValue, { color: operationColor }]}>{OPERATION_LABELS[operation.status] ?? OPERATION_LABELS.unknown}</Text>
        </View>
        {operation.record ? <Text style={styles.muted}>
          {operation.record.start_received_at
            ? `Λήψη στοιχείου έναρξης: ${formatTime(operation.record.start_received_at)}`
            : `Τελευταία ενημέρωση: ${formatTime(operation.record.updated_at)}`}
        </Text> : null}
        {station.activeSegments.length ? <Text style={styles.muted}>Ενεργές αναθέσεις: {station.activeSegments.map(segment => segment.field?.name).filter(Boolean).join(', ')}</Text> : null}
        <View style={styles.networkStatusRow}>
          <Text style={styles.networkStatusLabel}>Τροφοδοσία</Text>
          <Text style={[styles.networkStatusValue, { color: powerColor }]}>{powerText}</Text>
        </View>
        <Text style={styles.muted}>Τελευταία λήψη: {formatTime(station.power.receivedAt)}</Text>
        <Text style={styles.muted}>Η αναφορά λειτουργίας δεν αποτελεί από μόνη της απόδειξη ροής νερού.</Text>
        <Text style={[styles.muted, !station.safetySettings && styles.warning]}>Προφίλ ασφαλείας: {station.safetySettings ? 'Καταχωρισμένο' : 'Δεν έχει οριστεί'}</Text>
      </View>

      <View style={styles.fieldOverviewMeta}>
        <View style={styles.fieldMetaItem}><Text style={styles.fieldMetaValue}>{fields.length}</Text><Text style={styles.fieldMetaLabel}>Χωράφια</Text></View>
        <View style={styles.fieldMetaItem}><Text style={styles.fieldMetaValue}>{station.junctions.length}</Text><Text style={styles.fieldMetaLabel}>Βάνες</Text></View>
        <View style={styles.fieldMetaItem}><Text style={styles.fieldMetaValue}>{station.sensors.length}</Text><Text style={styles.fieldMetaLabel}>Αισθητήρες</Text></View>
        <View style={styles.fieldMetaItem}><Text style={styles.fieldMetaValue}>{station.devices.length}</Text><Text style={styles.fieldMetaLabel}>Συσκευές</Text></View>
      </View>
      {fields.length ? <Text style={styles.muted}>Συνδεδεμένα χωράφια: {fields.map(field => field.name).join(' · ')}</Text> : <Text style={styles.warning}>Δεν έχουν συνδεθεί χωράφια με αυτή την πομόνα.</Text>}
      <Text style={styles.muted}>Οι χειροκίνητες βάνες δεν διαθέτουν παρακολούθηση φυσικής θέσης.</Text>

      {canManageStructure ? (
        <View style={styles.actionRow}>
          <Pressable onPress={onAddJunction} style={styles.inlineAction}><Text style={styles.inlineActionText}>+ Νέα βάνα</Text></Pressable>
          <Pressable onPress={onManageJunctions} style={styles.inlineAction}><Text style={styles.inlineActionText}>Διαχείριση συνδέσεων</Text></Pressable>
          {canManageSafety ? <Pressable onPress={onManageSafety} style={styles.inlineAction}><Text style={styles.inlineActionText}>Προφίλ ασφαλείας</Text></Pressable> : null}
        </View>
      ) : null}
    </View>
  );
}

export default function FarmReadScreen({ mode, recordId = null }) {
  const { activeFarm, loading: farmLoading } = useFarm();
  const { dashboard, loading: dashboardLoading, error: dashboardError, loadAll } = useAppData();
  const router = useRouter();
  const [canManageStructure, setCanManageStructure] = useState(false);
  const [canManageSafety, setCanManageSafety] = useState(false);
  const farmId = activeFarm?.id ?? null;
  const [demoSimulations, setDemoSimulations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [clockNow, setClockNow] = useState(Date.now());
  const [lastLoadedAt, setLastLoadedAt] = useState(null);
  const requestVersion = useRef(0);

  useEffect(() => {
    let cancelled = false;
    async function checkPermissions() {
      if (!farmId) {
        setCanManageStructure(false);
        setCanManageSafety(false);
        return;
      }
      const [structure, safety] = await Promise.all([
        supabase.rpc('has_farm_permission', {
          p_farm_id: farmId,
          p_permission: 'farm.structure.manage',
        }),
        supabase.rpc('has_farm_permission', {
          p_farm_id: farmId,
          p_permission: 'farm.safety.manage',
        }),
      ]);
      if (!cancelled) {
        setCanManageStructure(!structure.error && Boolean(structure.data));
        setCanManageSafety(!safety.error && Boolean(safety.data));
      }
    }
    checkPermissions();
    return () => { cancelled = true; };
  }, [farmId]);

  const loadData = useCallback(async () => {
    const version = ++requestVersion.current;
    if (!farmId) {
      setModel({ fields: [], stations: [] });
      setDemoSimulations([]);
      setLastLoadedAt(null);
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const [, simulations] = await Promise.all([
        loadAll(),
        activeFarm?.is_demo ? getDemoIrrigationSimulations(farmId, { limit: 50 }) : Promise.resolve([]),
      ]);
      if (version === requestVersion.current) {
        setDemoSimulations(simulations);
        setLastLoadedAt(Date.now());
      }
    } catch (loadError) {
      if (version === requestVersion.current) setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση των στοιχείων της εκμετάλλευσης.');
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [farmId, recordId, activeFarm?.is_demo, loadAll]);

  useFocusEffect(useCallback(() => {
    // Keep the current list visible while refreshing in the background on tab focus.
    loadData();
    return undefined;
  }, [loadData]));

  useEffect(() => {
    const interval = setInterval(() => setClockNow(Date.now()), 10_000);
    return () => clearInterval(interval);
  }, []);

  const displayModel = dashboard?.farmId === farmId ? dashboard : { fields: [], stations: [] };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, [loadData]);

  const summary = useMemo(() => {
    if (mode === 'fields') {
      const sensors = displayModel.fields.flatMap(field => field.sensors);
      return [
        { value: displayModel.fields.length, label: 'Σύνολο' },
        { value: sensors.filter(sensor => sensor.freshness === 'fresh').length, label: 'Πρόσφατοι' },
        { value: sensors.filter(sensor => ['stale','suspect','clock_skew'].includes(sensor.freshness)).length, label: 'Προσοχή' },
        { value: sensors.filter(sensor => sensor.freshness === 'missing').length, label: 'Χωρίς ένδειξη' },
      ];
    }
    return [
      { value: displayModel.stations.length, label: 'Σύνολο' },
      { value: displayModel.stations.filter(station => station.operation.status === 'start_confirmed_recent').length, label: 'Πομόνες με πρόσφατο στοιχείο έναρξης' },
      { value: displayModel.stations.filter(station => ['starting','stop_pending','state_uncertain','uncertain','start_evidence_stale'].includes(station.operation.status)).length, label: 'Σε αναμονή / αβέβαιες' },
      { value: displayModel.stations.filter(station => station.power.freshness !== 'fresh').length, label: 'Παλιές / άγνωστες αναφορές τροφοδοσίας' },
    ];
  }, [displayModel, mode]);

  if (farmLoading || (loading && dashboardLoading && displayModel.fields.length === 0 && displayModel.stations.length === 0)) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.muted}>Φόρτωση {mode === 'fields' ? 'χωραφιών' : 'πομονών'}…</Text>
    </View></SafeAreaView>;
  }

  const title = mode === 'fields' ? 'Χωράφια' : 'Πομόνες & Δίκτυο';
  const allCollection = mode === 'fields' ? displayModel.fields : displayModel.stations;
  const collection = recordId ? allCollection.filter(item => item.id === recordId) : allCollection;
  const simulationForField = fieldId => demoSimulations
    .filter(item => item.field_id === fieldId && ['running', 'paused'].includes(item.status))
    .sort((a, b) => {
      const priority = item => item.status === 'running' ? 0 : 1;
      return priority(a) - priority(b) || Date.parse(b.started_at ?? '') - Date.parse(a.started_at ?? '');
    })[0] ?? null;
  const fieldPriority = field => {
    const status = field.irrigation?.status;
    const simulation = simulationForField(field.id);
    if (simulation?.status === 'running' || ['starting', 'running', 'start_confirmed_recent', 'start_evidence_stale', 'stop_pending', 'cancelling', 'state_uncertain', 'uncertain'].includes(status)) return 0;
    if (simulation?.status === 'paused' || status === 'paused') return 1;
    if (status === 'interrupted') return 2;
    if (['held', 'overdue', 'preparation_due'].includes(status)) return 3;
    if (status === 'scheduled' || status === 'pending') return 4;
    return 5;
  };
  const stationPriority = station => {
    const status = station.operation?.record?.status ?? station.operation?.status;
    if (['starting', 'running', 'stop_pending', 'state_uncertain', 'start_confirmed_recent', 'start_evidence_stale', 'uncertain'].includes(status)) return 0;
    if (dashboard.pausedSchedules?.some(item => item.station_id === station.id)
      || demoSimulations.some(item => item.station_id === station.id && item.status === 'paused')) return 1;
    if (status === 'interrupted') return 2;
    if (dashboard.heldSchedules?.some(item => item.station_id === station.id)
      || dashboard.overdueSchedules?.some(item => item.station_id === station.id)) return 3;
    return 5;
  };
  const orderedCollection = [...collection].sort((a, b) => {
    const priority = mode === 'fields' ? fieldPriority(a) - fieldPriority(b) : stationPriority(a) - stationPriority(b);
    return priority || String(a.name ?? '').localeCompare(String(b.name ?? ''), 'el');
  });

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
      >
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.subtitle}>{activeFarm?.name ?? 'Δεν έχει επιλεγεί εκμετάλλευση'}</Text>
          </View>
          {canManageStructure ? (
            <View style={styles.headerActions}>
              <Pressable
                style={styles.addButton}
                onPress={() => router.push(`/structure/new?kind=${mode === 'fields' ? 'field' : 'station'}`)}
              >
                <Text style={styles.addButtonText}>{mode === 'fields' ? '+ Χωράφι' : '+ Πομόνα'}</Text>
              </Pressable>
              {mode === 'network' ? (
                <Pressable style={styles.secondaryAddButton} onPress={() => router.push('/structure/link')}>
                  <Text style={styles.secondaryAddButtonText}>Διαχείριση βανών</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
        <Text style={styles.muted}>Τελευταία ενημέρωση: {formatTime(lastLoadedAt ? new Date(lastLoadedAt).toISOString() : null)} · Τραβήξτε προς τα κάτω για ανανέωση</Text>
        {mode === 'network' ? <View style={styles.notice}>
          <Text style={styles.noticeText}>Ανοίξτε μια πομόνα για λεπτομέρειες λειτουργίας, τροφοδοσίας, συσκευών, αισθητήρων και χειροκίνητων βανών. Τα στοιχεία ανανεώνονται με κίνηση προς τα κάτω και η επικαιρότητά τους υπολογίζεται τοπικά.</Text>
        </View> : null}
        {error || dashboardError ? <Text style={styles.error}>{error || dashboardError}</Text> : null}
        <Summary items={summary} compact />
        {collection.length
          ? (mode === 'fields'
            ? orderedCollection.map(field => <FieldCard key={field.id} field={field} simulation={simulationForField(field.id)} onPress={() => router.push(`/field/${field.id}`)} />)
            : orderedCollection.map(station => <StationCard key={station.id} station={station} fields={displayModel.fields.filter(field => field.station_id === station.id)} canManageStructure={canManageStructure} canManageSafety={canManageSafety} onViewStation={() => router.push(`/station/${station.id}`)} onAddJunction={() => router.push(`/structure/new?kind=junction&stationId=${station.id}`)} onManageJunctions={() => router.push(`/structure/link?stationId=${station.id}`)} onManageSafety={() => router.push(`/station-safety/${station.id}`)} onEditStation={() => router.push(`/structure/edit?kind=station&id=${station.id}`)} />))
          : <View style={styles.card}>
            <Text style={styles.cardTitle}>{recordId ? 'Η εγγραφή δεν βρέθηκε' : mode === 'fields' ? 'Δεν υπάρχουν χωράφια ακόμη' : 'Δεν υπάρχουν πομόνες ακόμη'}</Text>
            <Text style={styles.muted}>{recordId ? 'Η εγγραφή δεν είναι διαθέσιμη στην ενεργή εκμετάλλευση.' : mode === 'fields' ? 'Τα χωράφια της ενεργής εκμετάλλευσης θα εμφανιστούν εδώ μόλις καταχωριστούν.' : 'Οι πομόνες της ενεργής εκμετάλλευσης θα εμφανιστούν εδώ μόλις καταχωριστούν.'}</Text>
          </View>}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 32 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  titleCopy: { flex: 1 },
  title: { fontSize: 26, fontWeight: '700', color: Colors.text },
  headerActions: { alignItems: 'flex-end', gap: 7 },
  addButton: { backgroundColor: Colors.primary, borderRadius: 9, paddingHorizontal: 13, paddingVertical: 9 },
  addButtonText: { color: Colors.white, fontSize: 12, fontWeight: '800' },
  secondaryAddButton: { borderWidth: 1, borderColor: Colors.primary, borderRadius: 9, paddingHorizontal: 13, paddingVertical: 8 },
  secondaryAddButtonText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  subtitle: { color: Colors.subtle, marginTop: 4, marginBottom: 12 },
  notice: { backgroundColor: '#fff7e6', borderRadius: 10, padding: 11, marginBottom: 14 },
  noticeText: { color: '#805500', fontSize: 12, lineHeight: 18 },
  summary: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: Colors.white, borderRadius: 14, paddingVertical: 12, marginBottom: 16 },
  summaryCompact: { flexWrap: 'nowrap', justifyContent: 'space-around', paddingHorizontal: 5, paddingVertical: 14, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 8, elevation: 2 },
  summaryItemCompact: { width: '25%', paddingHorizontal: 1 },
  fieldOverviewCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 12, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 8, elevation: 2 },
  fieldOverviewCardIrrigating: { backgroundColor: Colors.primary, borderColor: Colors.primary, borderWidth: 1 },
  fieldOverviewCardUncertain: { backgroundColor: '#fff7e6', borderColor: '#f59e0b', borderWidth: 1 },
  fieldCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 },
  fieldCardTitleBlock: { flex: 1 },
  fieldOverviewName: { fontSize: 16, fontWeight: '700', color: Colors.text },
  fieldOverviewCrop: { fontSize: 13, color: Colors.subtle, marginTop: 2 },
  fieldInfoPills: { flexDirection: 'row', gap: 8, marginBottom: 12, flexWrap: 'wrap' },
  fieldInfoPill: { backgroundColor: Colors.background, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5, color: Colors.text, fontSize: 12, fontWeight: '500', overflow: 'hidden' },
  fieldCardFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: Colors.background, paddingTop: 10, gap: 8 },
  fieldStatusMessage: { fontSize: 12, fontWeight: '600', flex: 1 },
  fieldLastSeen: { fontSize: 11, color: Colors.subtle },
  fieldIrrigationBlock: { marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.background },
  fieldIrrigationHint: { fontSize: 12, color: Colors.primary, fontWeight: '700' },
  fieldIrrigationDetail: { fontSize: 11, color: Colors.subtle, marginTop: 3 },
  offlineText: { color: Colors.offline },
  summaryItem: { width: '50%', alignItems: 'center', paddingVertical: 7 },
  summaryValue: { fontSize: 26, fontWeight: '700', color: Colors.text },
  summaryLabel: { fontSize: 12, color: Colors.subtle, marginTop: 2 },
  summaryLabelCompact: { fontSize: 11, lineHeight: 14, textAlign: 'center' },
  card: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 12, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 2 },
  cardTitle: { fontSize: 17, fontWeight: '700', color: Colors.text },
  fieldTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  fieldOverviewMeta: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: Colors.background, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 6, marginTop: 12 },
  fieldMetaItem: { flex: 1, alignItems: 'center' },
  fieldMetaValue: { color: Colors.text, fontSize: 16, fontWeight: '800' },
  fieldMetaLabel: { color: Colors.subtle, fontSize: 10, marginTop: 2 },
  networkStatusBlock: { backgroundColor: Colors.background, borderRadius: 10, padding: 11, marginTop: 12 },
  networkStatusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginTop: 4 },
  networkStatusLabel: { color: Colors.subtle, fontSize: 11, fontWeight: '700', width: 75 },
  networkStatusValue: { color: Colors.text, flex: 1, fontSize: 12, fontWeight: '700', textAlign: 'right' },
  muted: { color: Colors.subtle, fontSize: 12, marginTop: 3 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10 },
  pill: { overflow: 'hidden', backgroundColor: Colors.background, color: Colors.text, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, fontSize: 11 },
  flex: { flex: 1 },
  good: { color: Colors.success },
  warning: { color: Colors.warning },
  error: { color: Colors.danger, marginBottom: 12 },
  inlineAction: { alignSelf: 'flex-start', borderWidth: 1, borderColor: Colors.primary, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, marginTop: 8 },
  inlineActionText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
