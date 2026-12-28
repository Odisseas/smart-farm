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
import { getFarmReadModel, getFarmDashboardData } from '../lib/farmApi';
import { refreshFarmReadModelFreshness } from '../lib/farmReadModel.mjs';

const SENSOR_LABELS = {
  fresh: 'Fresh',
  stale: 'Stale',
  suspect: 'Quality flagged',
  missing: 'No reading',
  unknown: 'Freshness unknown',
  clock_skew: 'Clock issue',
};
const OPERATION_LABELS = {
  none: 'No operation recorded',
  starting: 'Start requested · awaiting confirmation',
  start_confirmed_recent: 'Start confirmed recently · current state not continuously verified',
  start_evidence_stale: 'Start was confirmed earlier · current state unknown (stale evidence)',
  stop_pending: 'Stop requested · awaiting confirmation',
  state_uncertain: 'State uncertain',
  uncertain: 'State uncertain · incomplete start evidence',
  completed: 'Completed · end evidence received',
  interrupted: 'Interrupted',
  failed: 'Failed',
  unknown: 'Unknown operation state',
};

function formatTime(value) {
  if (!value) return 'No timestamp';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Invalid timestamp';
}

function Summary({ items, compact = false }) {
  return (
    <View style={[styles.summary, compact && styles.summaryCompact]}>
      {items.map(item => (
        <View key={item.label} style={[styles.summaryItem, compact && styles.summaryItemCompact]}>
          <Text style={styles.summaryValue}>{item.value}</Text>
          <Text style={styles.summaryLabel}>{item.label}</Text>
        </View>
      ))}
    </View>
  );
}

function Section({ title, children }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

const IRRIGATION_LABELS = {
  idle: 'Ready · no active irrigation',
  unassigned: 'Station connection needed',
  junction_missing: 'Manual valves need to be attached',
  station_busy: 'Station occupied by another operation',
  starting: 'Start requested · awaiting confirmation',
  running: 'Operation running · confirmation freshness shown on station',
  start_confirmed_recent: 'Start confirmed recently',
  start_evidence_stale: 'Previous start confirmation is stale',
  stop_pending: 'Stop requested · awaiting confirmation',
  state_uncertain: 'Operation state uncertain',
  uncertain: 'Operation evidence incomplete',
  pending: 'Scheduled',
  scheduled: 'Scheduled',
  overdue: 'Schedule overdue',
  preparation_due: 'Due · operator preparation required',
  held: 'On hold',
  paused: 'Paused',
};

function formatScheduleDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'Duration not set';
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

function FieldIrrigation({ irrigation }) {
  if (!irrigation) return null;
  const current = irrigation.currentSchedule;
  const next = irrigation.nextSchedule;
  const schedules = (irrigation.schedules ?? []).slice(0, 4);
  const operation = irrigation.operation;
  return (
    <Section title="Irrigation plan">
      <Text style={styles.operation}>{IRRIGATION_LABELS[irrigation.status] ?? 'Irrigation status unknown'}</Text>
      {operation ? (
        <Text style={styles.muted}>
          {operation.status === 'running'
            ? 'A running operation is recorded; its confirmation freshness is shown on the station screen.'
            : `Operation record: ${operation.status}`}
        </Text>
      ) : null}
      {irrigation.busyOperation ? (
        <Text style={styles.muted}>The connected station has another active or uncertain operation. This field cannot start independently while the station is occupied.</Text>
      ) : null}
      {current ? (
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.rowTitle}>Current schedule</Text>
            <Text style={styles.muted}>{formatTime(current.scheduled_at)} · {formatScheduleDuration(current.planned_duration_seconds)}</Text>
          </View>
          <Text style={styles.small}>{current.status}</Text>
        </View>
      ) : null}
      {next && next.id !== current?.id ? (
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={styles.rowTitle}>Next schedule</Text>
            <Text style={styles.muted}>{formatTime(next.scheduled_at)} · {formatScheduleDuration(next.planned_duration_seconds)}</Text>
            {next.hold_reason ? <Text style={styles.muted}>Hold reason: {next.hold_reason.replaceAll('_', ' ')}</Text> : null}
          </View>
          <Text style={styles.small}>{next.status}</Text>
        </View>
      ) : null}
      {schedules.length ? (
        <View style={styles.scheduleList}>
          <Text style={styles.muted}>Upcoming and held schedules</Text>
          {schedules.map(schedule => (
            <View key={schedule.id} style={styles.scheduleRow}>
              <Text style={styles.scheduleText}>{formatTime(schedule.scheduled_at)}</Text>
              <Text style={styles.scheduleMeta}>{formatScheduleDuration(schedule.planned_duration_seconds)} · {schedule.status}</Text>
            </View>
          ))}
        </View>
      ) : !current ? <Text style={styles.muted}>No pending, held or paused schedules for this field.</Text> : null}
      <Text style={styles.muted}>Manual valve positions are not monitored. Before a start, the operator must confirm physical preparation of every attached valve in the irrigation workflow.</Text>
    </Section>
  );
}

function getFieldTelemetry(field) {
  const sensors = field.sensors ?? [];
  const readings = sensors.map(sensor => sensor.latestReading).filter(Boolean);
  const attention = sensors.filter(sensor => ['stale','suspect','clock_skew'].includes(sensor.freshness)).length;
  const missing = sensors.filter(sensor => sensor.freshness === 'missing').length;
  const latest = readings
    .map(reading => reading.recorded_at)
    .filter(Boolean)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];

  if (!sensors.length) return { tone: 'offline', message: 'Δεν έχουν συνδεθεί αισθητήρες', lastSeen: 'Χωρίς ενδείξεις', rank: 2 };
  if (attention) return { tone: 'warning', message: 'Απαιτείται έλεγχος επικαιρότητας ενδείξεων', lastSeen: latest ? new Date(latest).toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit' }) : 'Χωρίς ενδείξεις', rank: 0 };
  if (missing === sensors.length) return { tone: 'offline', message: 'Δεν έχει ληφθεί τηλεμετρία', lastSeen: 'Χωρίς ενδείξεις', rank: 2 };
  if (missing) return { tone: 'warning', message: 'Λείπουν ορισμένες ενδείξεις', lastSeen: latest ? new Date(latest).toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit' }) : 'Χωρίς ενδείξεις', rank: 1 };
  return { tone: 'good', message: 'Οι ενδείξεις είναι πρόσφατες', lastSeen: latest ? new Date(latest).toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit' }) : '—', rank: 3 };
}

const IRRIGATION_TYPE_LABELS = {
  water_gun: 'Πύραυλος',
  arti_rain: 'Πολυμπέκ',
  drip: 'Σταγονίδια',
};

function FieldCard({ field, onPress }) {
  const telemetry = getFieldTelemetry(field);
  const rented = field.is_rented === true;

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.fieldOverviewCard, pressed && { opacity: 0.78 }]}>
      <View style={styles.fieldCardHeader}>
        <View style={styles.fieldCardTitleBlock}>
          <Text style={styles.fieldOverviewName}>{field.name}</Text>
          <Text style={styles.fieldOverviewCrop}>
            {field.crop_type || 'Καλλιέργεια δεν έχει οριστεί'}
            {field.seed_variety ? ` · ${field.seed_variety}` : ''}
          </Text>
        </View>
        <View style={[styles.fieldStatusDot, telemetry.tone === 'good' ? styles.fieldStatusGood : telemetry.tone === 'warning' ? styles.fieldStatusWarning : styles.fieldStatusOffline]} />
      </View>

      <View style={styles.fieldInfoPills}>
        {field.irrigation_type ? <Text style={styles.fieldInfoPill}>{IRRIGATION_TYPE_LABELS[field.irrigation_type] ?? field.irrigation_type}</Text> : null}
        {field.area_stremma != null ? <Text style={styles.fieldInfoPill}>{field.area_stremma} στρ.</Text> : null}
        <Text style={styles.fieldInfoPill}>{rented ? 'Ενοικίαση' : field.is_rented === false ? 'Ιδιοκτησία' : 'Ιδιοκτησία άγνωστη'}</Text>
      </View>

      <View style={styles.fieldCardFooter}>
        <Text style={[styles.fieldStatusMessage, telemetry.tone === 'good' ? styles.good : telemetry.tone === 'warning' ? styles.warning : styles.offlineText]}>
          {telemetry.message}
        </Text>
        <Text style={styles.fieldLastSeen}>◷ {telemetry.lastSeen}</Text>
      </View>
      {field.irrigation?.status && !['idle', 'unassigned', 'junction_missing'].includes(field.irrigation.status) ? (
        <Text style={styles.fieldIrrigationHint}>
          {field.irrigation.status === 'scheduled' || field.irrigation.status === 'pending' ? 'Υπάρχει προγραμματισμένο πότισμα'
            : field.irrigation.status === 'held' ? 'Πρόγραμμα σε αναστολή'
              : field.irrigation.status === 'preparation_due' ? 'Απαιτείται προετοιμασία βανών'
                : field.irrigation.status === 'station_busy' ? 'Το αντλιοστάσιο απασχολείται'
                  : 'Υπάρχει καταγεγραμμένη δραστηριότητα άρδευσης'}
        </Text>
      ) : null}
    </Pressable>
  );
}

function StationCard({ station, canManageStructure, canManageSafety, onViewStation, onAddJunction, onManageJunctions, onManageSafety, onEditStation, onEditJunction, onViewJunction, onViewSensor }) {
  const operation = station.operation;
  const activeFields = station.activeSegments.map(segment => segment.field?.name).filter(Boolean);
  const powerText = station.power.freshness === 'fresh'
    ? (station.power.status === 'available' ? 'Mains available' : station.power.status === 'unavailable' ? 'Mains unavailable' : 'Mains unknown')
    : station.power.freshness === 'stale' || station.power.freshness === 'clock_skew'
      ? 'Power report stale'
      : 'Power state unknown';

  return (
    <View style={styles.card}>
      <View style={styles.fieldTitleRow}>
        <Pressable onPress={onViewStation} style={styles.flex}>
          <Text style={styles.cardTitle}>{station.name}</Text>
          <Text style={styles.inlineActionText}>Άνοιγμα αντλιοστασίου ›</Text>
        </Pressable>
        {canManageStructure ? (
          <Pressable onPress={onEditStation} style={styles.inlineAction}>
            <Text style={styles.inlineActionText}>Edit station</Text>
          </Pressable>
        ) : null}
      </View>
      <Text style={styles.muted}>{station.location_notes || 'Location not specified'}</Text>
      <View style={styles.pills}>
        {station.power_source ? <Text style={styles.pill}>{station.power_source}</Text> : null}
        <Text style={styles.pill}>{station.devices.length} device(s)</Text>
        <Text style={styles.pill}>{station.junctions.length} manual valve(s)</Text>
      </View>
      <Section title="Station profile">
        <Text style={styles.muted}>Pump model: {station.pump_model || 'Not recorded'}</Text>
        <Text style={styles.muted}>Reel model: {station.reel_model || 'Not recorded'}</Text>
        {station.latitude != null && station.longitude != null
          ? <Text style={styles.muted}>Coordinates: {station.latitude}, {station.longitude}</Text>
          : null}
        {station.notes ? <Text style={styles.muted}>Notes: {station.notes}</Text> : null}
      </Section>
      <Section title={`Manual valve inventory · ${station.junctions.length}`}>
        {station.junctions.length ? station.junctions.map(junction => (
          <View key={junction.id} style={styles.row}>
            <Pressable onPress={() => onViewJunction(junction)} style={styles.flex}>
              <Text style={styles.rowTitle}>{junction.name}</Text>
              <Text style={styles.muted}>
                Attached to: {junction.fields.length ? junction.fields.map(field => field.name).join(', ') : 'No fields'}
              </Text>
              {junction.notes ? <Text style={styles.muted}>{junction.notes}</Text> : null}
              <Text style={styles.inlineActionText}>View valve details</Text>
            </Pressable>
            {canManageStructure ? (
              <Pressable onPress={() => onEditJunction(junction)} style={styles.inlineAction}>
                <Text style={styles.inlineActionText}>Edit</Text>
              </Pressable>
            ) : null}
            <Text style={styles.small}>Manual · unmonitored</Text>
          </View>
        )) : <Text style={styles.muted}>No manual valves registered for this station.</Text>}
        {canManageStructure ? (
          <View style={styles.actionRow}>
            <Pressable onPress={onAddJunction} style={styles.inlineAction}>
              <Text style={styles.inlineActionText}>+ Add valve</Text>
            </Pressable>
            <Pressable onPress={onManageJunctions} style={styles.inlineAction}>
              <Text style={styles.inlineActionText}>Manage attachments</Text>
            </Pressable>
            {canManageSafety ? (
              <Pressable onPress={onManageSafety} style={styles.inlineAction}>
                <Text style={styles.inlineActionText}>Safety profile</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </Section>
      <Section title="Operation record">
        <Text style={[
          styles.operation,
          operation.status === 'start_confirmed_recent' ? styles.good : styles.warning,
        ]}>
          {OPERATION_LABELS[operation.status] ?? OPERATION_LABELS.unknown}
        </Text>
        {operation.record ? <Text style={styles.muted}>{operation.record.start_received_at ? `Start evidence received: ${formatTime(operation.record.start_received_at)}` : `Last operation update: ${formatTime(operation.record.updated_at)}`}</Text> : null}
        {activeFields.length ? <Text style={styles.muted}>Active field routing recorded: {activeFields.join(', ')}</Text> : null}
      </Section>
      <Section title="Power">
        <Text style={[styles.body, station.power.status === 'unavailable' || station.power.freshness !== 'fresh' ? styles.warning : null]}>{powerText}</Text>
        <Text style={styles.muted}>Report received: {formatTime(station.power.receivedAt)}</Text>
      </Section>
      <Section title={`Devices · ${station.devices.length}`}>
        {station.devices.length ? station.devices.map(device => {
          const state = device.state;
          const healthText = !device.enabled
            ? 'Device disabled'
            : state.freshness === 'fresh'
              ? state.reportedHealth
              : state.freshness === 'stale' || state.freshness === 'clock_skew'
                ? 'Health report stale'
                : 'Health / freshness unknown';
          const healthStyle = !device.enabled
            ? styles.warning
            : state.freshness === 'fresh' && state.reportedHealth === 'healthy'
            ? styles.good
            : state.freshness === 'fresh' && state.reportedHealth === 'fault'
              ? styles.danger
              : styles.warning;
          return (
            <View key={device.id} style={styles.row}>
              <View style={styles.flex}>
                <Text style={styles.rowTitle}>{device.name}</Text>
                <Text style={styles.muted}>{device.device_role} · {device.device_type}</Text>
                <Text style={styles.muted}>Last received: {formatTime(state.lastReceivedAt)}</Text>
              </View>
              <Text style={[styles.small, healthStyle]}>{healthText}</Text>
            </View>
          );
        }) : <Text style={styles.muted}>No registered devices for this station.</Text>}
      </Section>
      <Section title={`Sensor telemetry · ${station.sensors.length}`}>
        {station.sensors.length ? station.sensors.map(sensor => {
          const reading = sensor.latestReading;
          return (
            <Pressable key={sensor.id} onPress={() => onViewSensor(sensor)} style={styles.row}>
              <View style={styles.flex}>
                <Text style={styles.rowTitle}>{sensor.code || sensor.measurement_type}</Text>
                <Text style={styles.muted}>{sensor.measurement_type} · {sensor.placement || 'Placement not set'}</Text>
                <Text style={styles.muted}>{reading ? `Recorded: ${formatTime(reading.recorded_at)}` : 'No telemetry received yet'}</Text>
                <Text style={styles.inlineActionText}>View sensor history</Text>
              </View>
              <View style={styles.right}>
                <Text style={styles.value}>{reading ? `${reading.value} ${sensor.unit ?? ''}`.trim() : '—'}</Text>
                <Text style={[styles.small, sensor.freshness === 'fresh' ? styles.good : styles.warning]}>
                  {SENSOR_LABELS[sensor.freshness] ?? 'Unknown'}
                </Text>
              </View>
            </Pressable>
          );
        }) : <Text style={styles.muted}>No enabled sensors attached to this station.</Text>}
      </Section>
      <Section title={`Actuators · ${station.actuators.length}`}>
        {station.actuators.length ? station.actuators.map(actuator => {
          const state = actuator.state;
          let evidenceText = 'No actuator state evidence';
          if (state.evidence === 'independent_feedback') {
            evidenceText = state.independentlyConfirmed
              ? `Independently confirmed: ${state.reportedState}`
              : state.freshness === 'stale'
                ? `Independent feedback stale: ${state.reportedState}; current state unknown`
                : `Independent feedback: ${state.reportedState}; freshness not established`;
          } else if (state.evidence === 'controller_output') {
            evidenceText = `Controller output: ${state.reportedState}; physical state unconfirmed`;
          }
          return (
            <View key={actuator.id} style={styles.row}>
              <View style={styles.flex}>
                <Text style={styles.rowTitle}>{actuator.name}</Text>
                <Text style={styles.muted}>{actuator.actuator_type} · desired: {state.desiredState}</Text>
                <Text style={styles.muted}>{formatTime(state.reportedAt)}</Text>
              </View>
              <Text style={[styles.small, state.independentlyConfirmed ? styles.good : styles.warning]}>{evidenceText}</Text>
            </View>
          );
        }) : <Text style={styles.muted}>No enabled actuators registered.</Text>}
      </Section>
    </View>
  );
}

export default function FarmReadScreen({ mode, recordId = null }) {
  const { activeFarm, loading: farmLoading } = useFarm();
  const router = useRouter();
  const [canManageStructure, setCanManageStructure] = useState(false);
  const [canManageSafety, setCanManageSafety] = useState(false);
  const farmId = activeFarm?.id ?? null;
  const [model, setModel] = useState({ fields: [], stations: [] });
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
      setLastLoadedAt(null);
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const result = mode === 'fields'
        ? await getFarmDashboardData(farmId)
        : await getFarmReadModel(farmId);
      if (version === requestVersion.current) {
        setModel(result);
        setLastLoadedAt(Date.now());
      }
    } catch (loadError) {
      if (version === requestVersion.current) setError(loadError.message || 'Unable to load farm data.');
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [farmId, mode, recordId]);

  useFocusEffect(useCallback(() => {
    setLoading(true);
    setModel({ fields: [], stations: [] });
    setLastLoadedAt(null);
    loadData();
    return undefined;
  }, [loadData]));

  useEffect(() => {
    const interval = setInterval(() => setClockNow(Date.now()), 10_000);
    return () => clearInterval(interval);
  }, []);

  const displayModel = useMemo(
    () => refreshFarmReadModelFreshness(model, clockNow),
    [model, clockNow],
  );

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
      { value: displayModel.stations.length, label: 'Stations' },
      { value: displayModel.stations.filter(station => station.operation.status === 'start_confirmed_recent').length, label: 'Recent start confirmations' },
      { value: displayModel.stations.filter(station => ['starting','stop_pending','state_uncertain','uncertain','start_evidence_stale'].includes(station.operation.status)).length, label: 'Awaiting / uncertain' },
      { value: displayModel.stations.filter(station => station.power.status === 'unknown').length, label: 'Unknown power' },
    ];
  }, [displayModel, mode]);

  if (farmLoading || loading) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.muted}>Loading {mode === 'fields' ? 'fields' : 'stations'}…</Text>
    </View></SafeAreaView>;
  }

  const title = mode === 'fields' ? 'Χωράφια' : 'Stations & Network';
  const isDemoFarm = activeFarm?.name?.startsWith('DEMO ·') === true;
  const allCollection = mode === 'fields' ? displayModel.fields : displayModel.stations;
  const collection = recordId ? allCollection.filter(item => item.id === recordId) : allCollection;
  const orderedCollection = mode === 'fields' ? [...collection].sort((a, b) => getFieldTelemetry(a).rank - getFieldTelemetry(b).rank) : collection;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
      >
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.subtitle}>{activeFarm?.name ?? 'No active farm selected'}</Text>
          </View>
          {canManageStructure ? (
            <View style={styles.headerActions}>
              <Pressable
                style={styles.addButton}
                onPress={() => router.push(`/structure/new?kind=${mode === 'fields' ? 'field' : 'station'}`)}
              >
                <Text style={styles.addButtonText}>{mode === 'fields' ? '+ Χωράφι' : '+ Station'}</Text>
              </Pressable>
              {mode === 'network' ? (
                <Pressable style={styles.secondaryAddButton} onPress={() => router.push('/structure/link')}>
                  <Text style={styles.secondaryAddButtonText}>Manage valves</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
        <Text style={styles.muted}>{mode === 'fields' ? 'Τελευταία ενημέρωση' : 'Last fetched'}: {formatTime(lastLoadedAt ? new Date(lastLoadedAt).toISOString() : null)} · {mode === 'fields' ? 'Τραβήξτε προς τα κάτω για ανανέωση' : 'Pull down to refresh'}</Text>
        {isDemoFarm ? (
          <View style={styles.demoNotice}>
            <Text style={styles.demoNoticeTitle}>{mode === 'fields' ? 'ΜΟΝΟ ΕΚΠΑΙΔΕΥΤΙΚΑ ΔΕΔΟΜΕΝΑ' : 'DEMO DATA ONLY'}</Text>
            <Text style={styles.demoNoticeText}>{mode === 'fields'
              ? 'Πρόκειται για ενδεικτικές εγγραφές. Δεν αναπαριστούν πραγματική εγκατάσταση, φυσική θέση βανών, τηλεμετρία, τροφοδοσία ή ρυθμίσεις ασφαλείας.'
              : 'Fictional training records. No real installation, physical valve positions, sensor telemetry, power state or safety configuration is represented.'}</Text>
          </View>
        ) : null}
        <View style={styles.notice}>
          <Text style={styles.noticeText}>{mode === 'fields'
            ? 'Επιλέξτε ένα χωράφι για να ανοίξετε τον χώρο εργασίας του, με την άρδευση, τις βάνες, τους αισθητήρες, το ιστορικό και τις πληροφορίες του.'
            : 'Telemetry and operational state are read-only here. Pull down to refresh; evidence freshness ages locally. Live database updates are not enabled for these tables.'}</Text>
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Summary items={summary} compact={mode === 'fields'} />
        {collection.length
          ? (mode === 'fields'
            ? orderedCollection.map(field => <FieldCard key={field.id} field={field} onPress={() => router.push(`/field/${field.id}`)} />)
            : collection.map(station => <StationCard key={station.id} station={station} canManageStructure={canManageStructure} canManageSafety={canManageSafety} onViewStation={() => router.push(`/station/${station.id}`)} onAddJunction={() => router.push(`/structure/new?kind=junction&stationId=${station.id}`)} onManageJunctions={() => router.push(`/structure/link?stationId=${station.id}`)} onManageSafety={() => router.push(`/station-safety/${station.id}`)} onEditStation={() => router.push(`/structure/edit?kind=station&id=${station.id}`)} onEditJunction={junction => router.push(`/structure/edit?kind=junction&id=${junction.id}`)} onViewJunction={junction => router.push(`/junction/${junction.id}`)} onViewSensor={sensor => router.push(`/sensor/${sensor.id}`)} />))
          : <View style={styles.card}>
            <Text style={styles.cardTitle}>{recordId ? 'Record not found' : mode === 'fields' ? 'Δεν υπάρχουν χωράφια ακόμη' : 'No stations yet'}</Text>
            <Text style={styles.muted}>{recordId ? 'This record is not available in the active farm.' : mode === 'fields' ? 'Τα χωράφια της ενεργής εκμετάλλευσης θα εμφανιστούν εδώ μόλις καταχωριστούν.' : 'Records belonging to the active farm will appear here once they are added.'}</Text>
          </View>}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  demoNotice: { backgroundColor: '#fff7e6', borderColor: '#e7c98b', borderWidth: 1, borderRadius: 10, padding: 11, marginBottom: 12 },
  demoNoticeTitle: { color: '#76551b', fontSize: 12, fontWeight: '800', marginBottom: 4 },
  demoNoticeText: { color: '#76551b', fontSize: 11, lineHeight: 16 },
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
  fieldCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 },
  fieldCardTitleBlock: { flex: 1 },
  fieldOverviewName: { fontSize: 16, fontWeight: '700', color: Colors.text },
  fieldOverviewCrop: { fontSize: 13, color: Colors.subtle, marginTop: 2 },
  fieldStatusDot: { width: 12, height: 12, borderRadius: 6, marginTop: 4, marginLeft: 10 },
  fieldStatusGood: { backgroundColor: Colors.success },
  fieldStatusWarning: { backgroundColor: Colors.warning },
  fieldStatusOffline: { backgroundColor: Colors.offline },
  fieldInfoPills: { flexDirection: 'row', gap: 8, marginBottom: 12, flexWrap: 'wrap' },
  fieldInfoPill: { backgroundColor: Colors.background, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5, color: Colors.text, fontSize: 12, fontWeight: '500', overflow: 'hidden' },
  fieldCardFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: Colors.background, paddingTop: 10, gap: 8 },
  fieldStatusMessage: { fontSize: 12, fontWeight: '600', flex: 1 },
  fieldLastSeen: { fontSize: 11, color: Colors.subtle },
  fieldIrrigationHint: { fontSize: 11, color: Colors.primary, marginTop: 8, fontWeight: '600' },
  offlineText: { color: Colors.offline },
  summaryItem: { width: '50%', alignItems: 'center', paddingVertical: 7 },
  summaryValue: { fontSize: 23, fontWeight: '700', color: Colors.text },
  summaryLabel: { fontSize: 12, color: Colors.subtle, marginTop: 2 },
  card: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 12, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.06, shadowRadius: 6, elevation: 2 },
  cardTitle: { fontSize: 17, fontWeight: '700', color: Colors.text },
  fieldTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardChevron: { color: Colors.primary, fontSize: 28, fontWeight: '400' },
  fieldOverviewMeta: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: Colors.background, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 6, marginTop: 12 },
  fieldMetaItem: { flex: 1, alignItems: 'center' },
  fieldMetaValue: { color: Colors.text, fontSize: 16, fontWeight: '800' },
  fieldMetaLabel: { color: Colors.subtle, fontSize: 10, marginTop: 2 },
  fieldOverviewFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 8 },
  fieldSensorPreview: { borderTopWidth: 1, borderTopColor: Colors.background, marginTop: 8, paddingTop: 5 },
  fieldSensorPreviewRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5 },
  openFieldAction: { alignSelf: 'flex-end', marginTop: 8, paddingVertical: 5 },
  muted: { color: Colors.subtle, fontSize: 12, marginTop: 3 },
  body: { color: Colors.text, fontSize: 13 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10 },
  pill: { overflow: 'hidden', backgroundColor: Colors.background, color: Colors.text, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, fontSize: 11 },
  section: { borderTopWidth: 1, borderTopColor: Colors.background, marginTop: 13, paddingTop: 11 },
  sectionTitle: { color: Colors.text, fontWeight: '700', marginBottom: 6, fontSize: 13 },
  scheduleList: { marginTop: 7, gap: 6 },
  scheduleRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: Colors.background },
  scheduleText: { color: Colors.text, fontSize: 12, flex: 1 },
  scheduleMeta: { color: Colors.subtle, fontSize: 11, textAlign: 'right' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: Colors.background, paddingVertical: 9 },
  flex: { flex: 1 },
  right: { alignItems: 'flex-end' },
  rowTitle: { color: Colors.text, fontSize: 13, fontWeight: '600' },
  value: { color: Colors.text, fontSize: 15, fontWeight: '700' },
  small: { maxWidth: '54%', textAlign: 'right', fontSize: 11, fontWeight: '600' },
  operation: { color: Colors.text, fontSize: 14, fontWeight: '700' },
  good: { color: Colors.success },
  warning: { color: Colors.warning },
  danger: { color: Colors.danger },
  error: { color: Colors.danger, marginBottom: 12 },
  inlineAction: { alignSelf: 'flex-start', borderWidth: 1, borderColor: Colors.primary, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, marginTop: 8 },
  inlineActionText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
