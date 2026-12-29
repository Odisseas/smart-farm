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
import { getFarmReadModel, getFarmDashboardData, getDemoIrrigationSimulations } from '../lib/farmApi';
import { refreshFarmReadModelFreshness } from '../lib/farmReadModel.mjs';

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

function formatDuration(seconds) {
  if (!Number.isFinite(Number(seconds)) || Number(seconds) < 0) return '—';
  const minutes = Math.floor(Number(seconds) / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}ω `${minutes % 60}λ` : `${minutes}λ`;
}

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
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

function FieldCard({ field, demoSimulation, onPress }) {
  const telemetry = getFieldTelemetry(field);
  const rented = field.is_rented === true;
  const irrigation = field.irrigation ?? {};
  const operation = irrigation.operation;
  const operationStatuses = new Set(['starting', 'running', 'stop_pending', 'state_uncertain', 'interrupted']);
  const hasActiveOperation = operation && operationStatuses.has(operation.status);
  const demoActive = demoSimulation?.status === 'running'
    && Date.parse(demoSimulation.planned_end_at) > Date.now();
  const schedule = irrigation.currentSchedule ?? irrigation.nextSchedule ?? null;
  const scheduleLabel = schedule?.status === 'held' ? 'ΣΕ ΑΝΑΣΤΟΛΗ'
    : schedule?.status === 'paused' ? 'ΣΕ ΠΑΥΣΗ'
      : schedule?.status === 'starting' || schedule?.status === 'running' || schedule?.status === 'cancelling' ? 'ΣΕ ΕΞΕΛΙΞΗ'
        : schedule && Date.parse(schedule.scheduled_at) <= Date.now() ? 'ΑΝΑΜΟΝΗ ΠΡΟΕΤΟΙΜΑΣΙΑΣ'
          : 'ΕΠΟΜΕΝΟ ΠΡΟΓΡΑΜΜΑ';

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

      {demoActive ? (
        <View style={[styles.fieldIrrigationPanel, styles.fieldIrrigationDemo]}>
          <Text style={[styles.fieldIrrigationTitle, { color: Colors.info }]}>ΠΡΟΣΟΜΟΙΩΣΗ · ΣΕ ΕΞΕΛΙΞΗ</Text>
          <Text style={styles.fieldIrrigationDetail}>Έναρξη: {formatTime(demoSimulation.started_at)}</Text>
          <Text style={styles.fieldIrrigationDetail}>Προγραμματισμένη λήξη: {formatTime(demoSimulation.planned_end_at)}</Text>
          <Text style={styles.fieldIrrigationNote}>Εκπαιδευτική προσομοίωση — δεν επιβεβαιώνει φυσική ροή νερού.</Text>
        </View>
      ) : hasActiveOperation ? (
        <View style={styles.fieldIrrigationPanel}>
          <Text style={[styles.fieldIrrigationTitle, { color: operation.status === 'running' ? Colors.info : Colors.warning }]}>
            {OPERATION_LABELS[operation.status] ?? OPERATION_LABELS.unknown}
          </Text>
          <Text style={styles.fieldIrrigationDetail}>Αίτημα / έναρξη: {formatTime(operation.started_at ?? operation.created_at)}</Text>
          <Text style={styles.fieldIrrigationDetail}>Προγραμματισμένη λήξη: {formatTime(operation.stop_deadline_at)}</Text>
          <Text style={styles.fieldIrrigationNote}>Η καταχώριση λειτουργίας δεν αποτελεί από μόνη της απόδειξη ροής νερού.</Text>
        </View>
      ) : schedule ? (
        <View style={styles.fieldIrrigationPanel}>
          <Text style={[styles.fieldIrrigationTitle, { color: schedule.status === 'held' ? Colors.warning : Colors.primary }]}>{scheduleLabel}</Text>
          <Text style={styles.fieldIrrigationDetail}>Έναρξη: {formatTime(schedule.scheduled_at)}</Text>
          <Text style={styles.fieldIrrigationDetail}>Διάρκεια: {formatDuration(schedule.remaining_duration_seconds ?? schedule.planned_duration_seconds)}</Text>
          <Text style={styles.fieldIrrigationDetail}>Λήξη: {formatTime(schedule.scheduled_end_at)}</Text>
          {schedule.hold_reason ? <Text style={styles.fieldIrrigationNote}>Αιτία αναστολής: {schedule.hold_reason}</Text> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

function StationCard({ station, fields, canManageStructure, canManageSafety, onViewStation, onAddJunction, onManageJunctions, onManageSafety, onEditStation }) {
  const operation = station.operation;
  const needsAttention = ['starting','stop_pending','state_uncertain','uncertain','start_evidence_stale'].includes(operation.status);
  const operationColor = operation.status === 'start_confirmed_recent' ? Colors.success
    : needsAttention ? Colors.warning
      : operation.status === 'failed' ? Colors.danger
        : operation.status === 'running' ? Colors.info : Colors.subtle;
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
          <Text style={styles.inlineActionText}>Άνοιγμα αντλιοστασίου ›</Text>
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
      {fields.length ? <Text style={styles.muted}>Συνδεδεμένα χωράφια: {fields.map(field => field.name).join(' · ')}</Text> : <Text style={styles.warning}>Δεν έχουν συνδεθεί χωράφια με αυτό το αντλιοστάσιο.</Text>}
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
  const [demoSimulations, setDemoSimulations] = useState([]);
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
      const [result, simulations] = await Promise.all([
        mode === 'fields' ? getFarmDashboardData(farmId) : getFarmReadModel(farmId),
        mode === 'fields' && activeFarm?.is_demo
          ? getDemoIrrigationSimulations(farmId, { limit: 50 })
          : Promise.resolve([]),
      ]);
      if (version === requestVersion.current) {
        setModel(result);
        setDemoSimulations(simulations);
        setLastLoadedAt(Date.now());
      }
    } catch (loadError) {
      if (version === requestVersion.current) setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση των στοιχείων της εκμετάλλευσης.');
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [farmId, mode, recordId, activeFarm?.is_demo]);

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
      { value: displayModel.stations.length, label: 'Σύνολο' },
      { value: displayModel.stations.filter(station => station.operation.status === 'start_confirmed_recent').length, label: 'Σταθμοί με πρόσφατο στοιχείο έναρξης' },
      { value: displayModel.stations.filter(station => ['starting','stop_pending','state_uncertain','uncertain','start_evidence_stale'].includes(station.operation.status)).length, label: 'Σε αναμονή / αβέβαιες' },
      { value: displayModel.stations.filter(station => station.power.freshness !== 'fresh').length, label: 'Παλιές / άγνωστες αναφορές τροφοδοσίας' },
    ];
  }, [displayModel, mode]);

  if (farmLoading || loading) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.muted}>Φόρτωση {mode === 'fields' ? 'χωραφιών' : 'αντλιοστασίων'}…</Text>
    </View></SafeAreaView>;
  }

  const title = mode === 'fields' ? 'Χωράφια' : 'Αντλιοστάσια & Δίκτυο';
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
            <Text style={styles.subtitle}>{activeFarm?.name ?? 'Δεν έχει επιλεγεί εκμετάλλευση'}</Text>
          </View>
          {canManageStructure ? (
            <View style={styles.headerActions}>
              <Pressable
                style={styles.addButton}
                onPress={() => router.push(`/structure/new?kind=${mode === 'fields' ? 'field' : 'station'}`)}
              >
                <Text style={styles.addButtonText}>{mode === 'fields' ? '+ Χωράφι' : '+ Αντλιοστάσιο'}</Text>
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
        {isDemoFarm ? (
          <View style={styles.demoNotice}>
            <Text style={styles.demoNoticeTitle}>ΜΟΝΟ ΕΚΠΑΙΔΕΥΤΙΚΑ ΔΕΔΟΜΕΝΑ</Text>
            <Text style={styles.demoNoticeText}>Πρόκειται για ενδεικτικές εγγραφές. Δεν αναπαριστούν πραγματική εγκατάσταση, φυσική θέση βανών, τηλεμετρία, τροφοδοσία ή ρυθμίσεις ασφαλείας.</Text>
          </View>
        ) : null}
        <View style={styles.notice}>
          <Text style={styles.noticeText}>{mode === 'fields'
            ? 'Επιλέξτε ένα χωράφι για να ανοίξετε τον χώρο εργασίας του, με την άρδευση, τις βάνες, τους αισθητήρες, το ιστορικό και τις πληροφορίες του.'
            : 'Ανοίξτε ένα αντλιοστάσιο για λεπτομέρειες λειτουργίας, τροφοδοσίας, συσκευών, αισθητήρων και χειροκίνητων βανών. Τα στοιχεία ανανεώνονται με κίνηση προς τα κάτω και η επικαιρότητά τους υπολογίζεται τοπικά.'}</Text>
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Summary items={summary} compact />
        {collection.length
          ? (mode === 'fields'
            ? orderedCollection.map(field => (
                <FieldCard
                  key={field.id}
                  field={field}
                  demoSimulation={demoSimulations.find(item => item.field_id === field.id && item.status === 'running') ?? null}
                  onPress={() => router.push(`/field/${field.id}`)}
                />
              ))
            : orderedCollection.map(station => <StationCard key={station.id} station={station} fields={displayModel.fields.filter(field => field.station_id === station.id)} canManageStructure={canManageStructure} canManageSafety={canManageSafety} onViewStation={() => router.push(`/station/${station.id}`)} onAddJunction={() => router.push(`/structure/new?kind=junction&stationId=${station.id}`)} onManageJunctions={() => router.push(`/structure/link?stationId=${station.id}`)} onManageSafety={() => router.push(`/station-safety/${station.id}`)} onEditStation={() => router.push(`/structure/edit?kind=station&id=${station.id}`)} />))
          : <View style={styles.card}>
            <Text style={styles.cardTitle}>{recordId ? 'Η εγγραφή δεν βρέθηκε' : mode === 'fields' ? 'Δεν υπάρχουν χωράφια ακόμη' : 'Δεν υπάρχουν αντλιοστάσια ακόμη'}</Text>
            <Text style={styles.muted}>{recordId ? 'Η εγγραφή δεν είναι διαθέσιμη στην ενεργή εκμετάλλευση.' : mode === 'fields' ? 'Τα χωράφια της ενεργής εκμετάλλευσης θα εμφανιστούν εδώ μόλις καταχωριστούν.' : 'Τα αντλιοστάσια της ενεργής εκμετάλλευσης θα εμφανιστούν εδώ μόλις καταχωριστούν.'}</Text>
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
  fieldIrrigationPanel: { backgroundColor: Colors.background, borderRadius: 10, padding: 11, marginTop: 12, gap: 3 },
  fieldIrrigationDemo: { borderWidth: 1, borderColor: Colors.info + '45' },
  fieldIrrigationTitle: { fontSize: 11, fontWeight: '800', marginBottom: 3 },
  fieldIrrigationDetail: { color: Colors.text, fontSize: 11 },
  fieldIrrigationNote: { color: Colors.subtle, fontSize: 10, lineHeight: 14, marginTop: 4 },
  offlineText: { color: Colors.offline },
  summaryItem: { width: '50%', alignItems: 'center', paddingVertical: 7 },
  summaryValue: { fontSize: 23, fontWeight: '700', color: Colors.text },
  summaryLabel: { fontSize: 12, color: Colors.subtle, marginTop: 2 },
  summaryLabelCompact: { fontSize: 10, lineHeight: 13, textAlign: 'center' },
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
