import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ImageBackground, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import TabIcon from '../../components/TabIcon';
import { supabase } from '../../lib/supabase';
import { useFarm } from '../../context/FarmContext';
import { useUserPreferences } from '../../context/UserPreferencesContext';
import { useAppData } from '../../context/AppDataContext';
import { getFieldIrrigationHistory, getDemoIrrigationSimulations, getPausedFieldIrrigationSchedules, getPausedDemoIrrigationSimulations } from '../../lib/farmApi';
import { refreshFarmReadModelFreshness } from '../../lib/farmReadModel.mjs';
import IrrigationBottomSheet from '../../components/IrrigationBottomSheet';
import { IrrigationOperationCard, ScheduleCard } from '../../components/IrrigationDashboardCards';
import TelemetryGrid from '../../components/TelemetryGrid';
import IrrigationHistory from '../../components/IrrigationHistory';
import StatusPill from '../../components/StatusPill';
import PressAndHoldAction from '../../components/PressAndHoldAction';
import { useAppDialog } from '../../context/DialogContext';
import { getCachedFieldPhotoUrl } from '../../lib/fieldPhotoCache';

const CROP_PLACEHOLDERS = {
  olive: require('../../assets/images/util/trees1.jpg'), cotton: require('../../assets/images/util/cotton1.jpg'),
  wheat: require('../../assets/images/util/wheat1.jpg'), barley: require('../../assets/images/util/barley1.jpg'),
  corn: require('../../assets/images/util/corn1.jpg'), maize: require('../../assets/images/util/corn1.jpg'),
  vine: require('../../assets/images/util/vine1.jpg'), vineyard: require('../../assets/images/util/vine1.jpg'),
  tomato: require('../../assets/images/util/tomato1.jpg'), onion: require('../../assets/images/util/onion1.jpg'),
  kiwi: require('../../assets/images/util/kiwi1.jpg'), melon: require('../../assets/images/util/melon1.jpg'),
  watermelon: require('../../assets/images/util/watermelon1.jpg'),
};
function cropPlaceholder(crop) {
  const value = String(crop ?? '').toLowerCase();
  if (value.includes('ελιά') || value.includes('olive')) return CROP_PLACEHOLDERS.olive;
  if (value.includes('βαμβάκ') || value.includes('cotton')) return CROP_PLACEHOLDERS.cotton;
  if (value.includes('σιτάρ') || value.includes('wheat')) return CROP_PLACEHOLDERS.wheat;
  if (value.includes('κριθάρ') || value.includes('barley')) return CROP_PLACEHOLDERS.barley;
  if (value.includes('καλαμπόκ') || value.includes('corn') || value.includes('maize')) return CROP_PLACEHOLDERS.corn;
  if (value.includes('αμπελ') || value.includes('vine')) return CROP_PLACEHOLDERS.vine;
  if (value.includes('ντομάτ') || value.includes('tomato')) return CROP_PLACEHOLDERS.tomato;
  if (value.includes('κρεμμύδ') || value.includes('onion')) return CROP_PLACEHOLDERS.onion;
  if (value.includes('ακτινίδ') || value.includes('kiwi')) return CROP_PLACEHOLDERS.kiwi;
  if (value.includes('πεπόν') || value.includes('melon')) return CROP_PLACEHOLDERS.melon;
  if (value.includes('καρπούζ') || value.includes('watermelon')) return CROP_PLACEHOLDERS.watermelon;
  const key = Object.keys(CROP_PLACEHOLDERS).find(item => value.includes(item));
  return key ? CROP_PLACEHOLDERS[key] : require('../../assets/images/util/bg1.jpg');
}

const STATUS = {
  idle: 'Δεν υπάρχει ενεργή άρδευση', unassigned: 'Δεν έχει οριστεί πομόνα',
  junction_missing: 'Δεν έχουν συνδεθεί χειροκίνητες βάνες', station_busy: 'Η πομόνα εξυπηρετεί άλλη λειτουργία',
  starting: 'Το αίτημα έναρξης εκκρεμεί', running: 'Υπάρχει καταγεγραμμένη λειτουργία', cancelling: 'Το αίτημα διακοπής εκκρεμεί',
  start_confirmed_recent: 'Η έναρξη επιβεβαιώθηκε πρόσφατα', start_evidence_stale: 'Η επιβεβαίωση έναρξης έχει παλιώσει',
  stop_pending: 'Το αίτημα διακοπής εκκρεμεί', state_uncertain: 'Η κατάσταση της λειτουργίας είναι αβέβαιη',
  uncertain: 'Τα στοιχεία λειτουργίας είναι ελλιπή', pending: 'Προγραμματισμένο', scheduled: 'Προγραμματισμένο',
  overdue: 'Εκπρόθεσμο πρόγραμμα', preparation_due: 'Απαιτείται φυσική προετοιμασία', held: 'Σε αναστολή', paused: 'Σε παύση',
};
const dateTime = value => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
};
const duration = seconds => {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const minutes = Math.round(seconds / 60);
  return Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}ω ${String(minutes % 60).padStart(2, '0')}λ` : `${minutes}λ`;
};

function Section({ title, action, onAction, children, collapsible = false, defaultExpanded = true }) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  return <View style={styles.section}>
    <View style={styles.sectionHeading}>
      {collapsible ? (
        <Pressable onPress={() => setExpanded(value => !value)} style={styles.sectionToggle} accessibilityRole="button">
          <Text style={styles.sectionTitle}>{title}</Text>
          <Text style={styles.sectionChevron}>{expanded ? '−' : '+'}</Text>
        </Pressable>
      ) : <Text style={styles.sectionTitle}>{title}</Text>}
      {action ? <Pressable onPress={onAction} hitSlop={8}><Text style={styles.sectionAction}>{action}</Text></Pressable> : null}
    </View>
    {(!collapsible || expanded) ? <View style={styles.sectionContent}>{children}</View> : null}
  </View>;
}
function HistoryRow({ event, onPress, now = Date.now() }) {
  const simulated = event.source_kind === 'simulation';
  const expired = simulated && event.status === 'running' && Date.parse(event.planned_end_at) <= now;
  const simulatedStatus = expired || event.status === 'completed' ? 'Ολοκληρώθηκε'
    : event.status === 'paused' ? 'Σε παύση'
      : event.status === 'running' ? 'Ποτίζει' : 'Διακόπηκε';
  const confirmed = Boolean(event.start_received_at);
  const label = simulated ? simulatedStatus : confirmed ? 'Με στοιχείο' : 'Μη επιβεβαιωμένο';
  const tone = simulated
    ? ['completed'].includes(expired ? 'completed' : event.status) ? 'good' : ['running', 'paused'].includes(event.status) ? 'warning' : 'neutral'
    : confirmed ? 'good' : 'warning';
  const endTime = event.ended_at ?? (simulated && (event.status === 'completed' || expired) ? event.planned_end_at : null);
  const durationText = simulated ? `Διάρκεια: ${duration(event.duration_seconds)}` : null;
  return <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}>
    <View style={styles.rowMain}><Text style={styles.rowTitle}>{dateTime(event.started_at)}</Text>
      <Text style={styles.muted}>{endTime ? `Έως ${dateTime(endTime)}` : simulated ? 'Σε εξέλιξη' : 'Δεν έχει καταγραφεί λήξη'}</Text>
      <Text style={styles.muted}>{simulated ? durationText : `${confirmed ? 'Υπάρχει λήψη στοιχείου έναρξης' : 'Δεν υπάρχει στοιχείο επιβεβαίωσης έναρξης'}${event.end_received_at ? ' · Υπάρχει λήψη στοιχείου λήξης' : ''}`}</Text>
    </View><StatusPill label={label} tone={tone} />
    <Text style={styles.chevron}>›</Text>
  </Pressable>;
}
function InfoRow({ label, value, last = false }) {
  if (value === null || value === undefined || value === '') return null;
  return <View style={[styles.infoRow, !last && styles.infoDivider]}><Text style={styles.infoLabel}>{label}</Text><Text style={styles.infoValue}>{String(value)}</Text></View>;
}
function FieldMenuRow({ icon, title, description, onPress, last = false, disabled = false }) {
  return <Pressable
    onPress={onPress}
    disabled={disabled || !onPress}
    accessibilityRole={onPress ? 'button' : undefined}
    style={({ pressed }) => [styles.accountMenuRow, !last && styles.accountRowBorder, pressed && onPress && styles.pressed, disabled && { opacity: 0.65 }]}
  >
    <View style={styles.accountMenuIcon}><Feather name={icon} size={18} color={Colors.subtle} /></View>
    <View style={styles.accountMenuCopy}>
      <Text style={styles.accountMenuTitle}>{title}</Text>
      {description ? <Text style={styles.accountDescription}>{description}</Text> : null}
    </View>
    {onPress ? <Text style={styles.accountAction}>›</Text> : null}
  </Pressable>;
}

function ActionButton({ label, onPress, secondary = false }) {
  return <Pressable onPress={onPress} style={({ pressed }) => [styles.actionButton, secondary && styles.secondaryAction, pressed && styles.pressed]}>
    <Text style={[styles.actionText, secondary && styles.secondaryActionText]}>{label}</Text>
  </Pressable>;
}

export default function FieldDetailScreen() {
  const params = useLocalSearchParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const { showDialog } = useAppDialog();
  const { preferences } = useUserPreferences();
  const { dashboard: cachedDashboard, loadAll } = useAppData();
  const farmId = activeFarm?.id ?? null;
  const [fieldPhotoUrl, setFieldPhotoUrl] = useState(null);
  const [canManageStructure, setCanManageStructure] = useState(false);
  const [scheduleToEdit, setScheduleToEdit] = useState(null);
  const [simulationToResume, setSimulationToResume] = useState(null);
  const [instantOpenRequest, setInstantOpenRequest] = useState(0);
  const sheetRef = useRef(null);
  const requestId = useRef(0);
  const [dashboard, setDashboard] = useState(() => cachedDashboard?.farmId === farmId ? cachedDashboard : null);
  const [history, setHistory] = useState([]);
  const [demoHistory, setDemoHistory] = useState([]);
  const [pausedDemoHistory, setPausedDemoHistory] = useState([]);
  const [pausedSchedules, setPausedSchedules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [clockNow, setClockNow] = useState(Date.now());

  const loadData = useCallback(async (forceDashboard = false) => {
    const currentRequest = ++requestId.current;
    if (!farmId || !id) { setDashboard(null); setHistory([]); setDemoHistory([]); setPausedDemoHistory([]); setPausedSchedules([]); setLoading(false); return; }
    setError(null);
    try {
      // Publish live irrigation state as soon as its own request completes.
      // History and paused-list queries must not hold back the active-state UI.
      const dashboardPromise = loadAll({ force: forceDashboard });
      const demoPromise = (activeFarm?.is_demo
        ? getDemoIrrigationSimulations(farmId, { fieldId: id, limit: 100 })
        : Promise.resolve([])).then(data => {
          if (currentRequest === requestId.current) setDemoHistory(data);
          return data;
        });
      const historyPromise = getFieldIrrigationHistory(farmId, id, 50).then(data => {
        if (currentRequest === requestId.current) setHistory(data);
        return data;
      });
      const pausedSchedulesPromise = getPausedFieldIrrigationSchedules(farmId, id).then(data => {
        if (currentRequest === requestId.current) setPausedSchedules(data);
        return data;
      });
      const pausedDemoPromise = (activeFarm?.is_demo
        ? getPausedDemoIrrigationSimulations(farmId, id)
        : Promise.resolve([])).then(data => {
          if (currentRequest === requestId.current) setPausedDemoHistory(data);
          return data;
        });
      await Promise.all([
        dashboardPromise,
        historyPromise,
        demoPromise,
        pausedSchedulesPromise,
        pausedDemoPromise,
      ]);
    } catch (loadError) {
      if (currentRequest === requestId.current) setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση των στοιχείων.');
    } finally {
      if (currentRequest === requestId.current) { setLoading(false); setRefreshing(false); }
    }
  }, [farmId, id, activeFarm?.is_demo, loadAll]);

  const handleIrrigationRefresh = useCallback(async () => {
    await loadData(true);
  }, [loadData]);

  const handleIrrigationClose = useCallback(() => {
    setScheduleToEdit(null);
    setSimulationToResume(null);
  }, []);

  useEffect(() => {
    if (cachedDashboard?.farmId === farmId) {
      setDashboard(current => current === cachedDashboard ? current : cachedDashboard);
    } else if (dashboard?.farmId && dashboard.farmId !== farmId) {
      setDashboard(null);
    }
  }, [cachedDashboard, farmId, dashboard?.farmId]);

  useFocusEffect(useCallback(() => {
    // Refresh on focus without replacing the mounted ScrollView or resetting its position.
    loadData();
    return () => { requestId.current += 1; };
  }, [loadData]));

  useEffect(() => {
    const interval = setInterval(() => setClockNow(Date.now()), 10000);
    return () => clearInterval(interval);
  }, []);

  const displayModel = useMemo(() => dashboard ? refreshFarmReadModelFreshness(dashboard, clockNow) : null, [dashboard, clockNow]);
  const rawField = displayModel?.fields?.find(item => item.id === id) ?? null;
  const freshStation = displayModel?.stations?.find(item => item.id === rawField?.station_id) ?? null;
  const field = useMemo(() => {
    if (!rawField) return null;
    const operationStation = displayModel?.stations?.find(item => item.id === rawField.irrigation?.station?.id) ?? freshStation;
    const recordedOperation = rawField.irrigation?.operation;
    const refreshedOperation = operationStation?.operation;
    const status = recordedOperation && refreshedOperation?.record?.id === recordedOperation.id
      ? refreshedOperation.status
      : rawField.irrigation?.status;
    return {
      ...rawField,
      station: freshStation,
      irrigation: rawField.irrigation ? {
        ...rawField.irrigation,
        assignedStation: freshStation,
        station: operationStation,
        status,
      } : null,
    };
  }, [rawField, displayModel, freshStation]);
  useEffect(() => {
    let cancelled = false;
    if (!farmId) { setCanManageStructure(false); return undefined; }
    supabase.rpc('has_farm_permission', {
      p_farm_id: farmId,
      p_permission: 'farm.structure.manage',
    }).then(({ data, error: permissionError }) => {
      if (!cancelled) setCanManageStructure(!permissionError && data === true);
    }).catch(() => {
      if (!cancelled) setCanManageStructure(false);
    });
    return () => { cancelled = true; };
  }, [farmId]);

  useEffect(() => {
    let cancelled = false;
    if (!field?.image_path) { setFieldPhotoUrl(null); return undefined; }
    getCachedFieldPhotoUrl(field.image_path)
      .then(url => { if (!cancelled) setFieldPhotoUrl(url); })
      .catch(() => { if (!cancelled) setFieldPhotoUrl(null); });
    return () => { cancelled = true; };
  }, [field?.image_path]);

  const station = field?.station ?? null;
  const powerLabel = !station ? '—' : station.power?.freshness === 'fresh' && station.power.status === 'available' ? 'Online' : station.power?.freshness === 'fresh' && station.power.status === 'unavailable' ? 'Διακοπή' : 'Άγνωστο';
  const irrigation = field?.irrigation ?? null;
  const schedules = [
    ...(irrigation?.currentSchedule ? [irrigation.currentSchedule] : []),
    ...(irrigation?.schedules ?? []),
  ].sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));
  const status = irrigation?.status ?? 'unknown';
  const scheduleWindowHours = Math.max(1, Number(preferences.schedule_window_hours) || 12);
  const upcomingWindowEnd = clockNow + scheduleWindowHours * 60 * 60 * 1000;
  const pausedDemoSimulations = pausedDemoHistory;
  const upcomingSchedules = schedules
    .filter(item => item.status === 'pending')
    .filter(item => {
      const startsAt = Date.parse(item.scheduled_at ?? '');
      return Number.isFinite(startsAt) && startsAt >= clockNow && startsAt <= upcomingWindowEnd;
    })
    .sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));
  const nextPendingSchedule = schedules.find(item => item.status === 'pending' && Date.parse(item.scheduled_at) > clockNow) ?? null;
  const attentionSchedules = schedules
    .filter(item => item.status === 'held' || (item.status === 'pending' && Number.isFinite(Date.parse(item.scheduled_at ?? '')) && Date.parse(item.scheduled_at) < clockNow))
    .sort((a, b) => Date.parse(a.scheduled_at ?? '') - Date.parse(b.scheduled_at ?? ''));
  const irrigationHistory = [
    ...history.filter(event => Boolean(event.ended_at)).map(event => ({ ...event, source_kind: 'operation' })),
    ...demoHistory.filter(item => Boolean(item.ended_at) || ['completed', 'stopped', 'cancelled', 'failed', 'interrupted'].includes(item.status))
      .map(item => ({ ...item, source_kind: 'simulation' })),
  ].sort((a, b) => Date.parse(b.started_at ?? '') - Date.parse(a.started_at ?? ''));
  const demoMode = activeFarm?.is_demo === true;
  const operation = irrigation?.operation ?? null;
  const activeOperation = operation && ['starting','running','stop_pending','state_uncertain'].includes(operation.status);
  const activeDemoSimulation = demoMode ? demoHistory.find(item => item.status === 'running' && Date.parse(item.planned_end_at) > clockNow) ?? null : null;
  const controlStatus = activeDemoSimulation ? 'running'
    : activeOperation && status === 'idle' ? operation.status
      : status;
  const onRefresh = useCallback(() => { setRefreshing(true); loadData(true); }, [loadData]);

  if (farmLoading || (loading && !dashboard)) return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
    <ActivityIndicator size="large" color={Colors.primary} /><Text style={styles.muted}>Φόρτωση στοιχείων χωραφιού…</Text>
  </View></SafeAreaView>;

  if (!field) return <SafeAreaView style={styles.safeArea}><View style={styles.content}>
    <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
    <View style={styles.card}><Text style={styles.cardTitle}>{error ? 'Δεν ήταν δυνατή η φόρτωση' : 'Δεν βρέθηκε το χωράφι'}</Text>
      <Text style={styles.muted}>{error || 'Το χωράφι δεν είναι διαθέσιμο στην ενεργή εκμετάλλευση.'}</Text></View>
  </View></SafeAreaView>;

  return <SafeAreaView style={styles.safeArea}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}>
      {error ? <Text style={styles.warningText}>{error}</Text> : null}
      <ImageBackground source={fieldPhotoUrl ? { uri: fieldPhotoUrl } : cropPlaceholder(field.crop_type)} style={styles.fieldHero} imageStyle={styles.fieldHeroImage} resizeMode="cover">
        <View style={styles.fieldHeroOverlay}>
          <Pressable onPress={() => router.back()} style={styles.heroBackButton} accessibilityRole="button" accessibilityLabel="Πίσω">
            <Text style={styles.heroBack}>‹ Πίσω</Text>
          </Pressable>
          <View style={styles.fieldHeroIdentity}>
            <Text style={styles.fieldHeroName}>{field.name}</Text>
            <Text style={styles.fieldHeroSubtitle}>{field.crop_type || 'Καλλιέργεια δεν έχει οριστεί'}{field.seed_variety ? ` · ${field.seed_variety}` : ''}</Text>
          </View>
          <View style={styles.heroStationBar}>
            {station ? <Pressable onPress={() => router.push(`/station/${station.id}`)} style={({ pressed }) => [styles.heroStationLink, pressed && styles.heroStationPressed]} accessibilityRole="button" accessibilityLabel={`Άνοιγμα πομόνας ${station.name}`}>
              <Text style={styles.heroStationEyebrow}>ΠΟΜΟΝΑ</Text>
              <Text style={styles.heroStationName} numberOfLines={1}>{station.name}</Text>
            </Pressable> : <View style={styles.heroStationLink}>
              <Text style={styles.heroStationEyebrow}>ΠΟΜΟΝΑ</Text>
              <Text style={styles.heroStationName}>Δεν έχει οριστεί</Text>
            </View>}
            <View style={styles.heroPowerStatus} accessibilityLabel={station ? `Κατάσταση τροφοδοσίας: ${powerLabel}` : 'Δεν έχει οριστεί πομόνα'}>
              <View style={[styles.powerDot, station?.power?.freshness === 'fresh' && station.power.status === 'available' ? styles.powerDotAvailable : station?.power?.freshness === 'fresh' && station.power.status === 'unavailable' ? styles.powerDotUnavailable : styles.powerDotUnknown]} />
              <Text style={styles.heroPowerLabel}>{powerLabel}</Text>
            </View>
          </View>
        </View>
      </ImageBackground>

      <IrrigationOperationCard
        state={activeOperation || activeDemoSimulation ? 'active'
          : pausedSchedules.length || pausedDemoSimulations.length ? 'paused'
            : attentionSchedules.length || ['start_evidence_stale', 'state_uncertain', 'uncertain', 'interrupted', 'held', 'overdue', 'preparation_due', 'station_busy', 'junction_missing', 'unassigned'].includes(controlStatus) ? 'attention'
              : nextPendingSchedule ? 'scheduled' : 'idle'}
        status={activeDemoSimulation ? 'running' : attentionSchedules[0]?.status ?? controlStatus}
        simulated={Boolean(activeDemoSimulation)}
        fieldName={field.name}
        stationName={station?.name}
        operation={activeDemoSimulation ? { started_at: activeDemoSimulation.started_at, stop_deadline_at: activeDemoSimulation.planned_end_at, requested_duration_seconds: activeDemoSimulation.duration_seconds } : operation}
        schedule={pausedSchedules[0] ?? (pausedDemoSimulations[0] ? { ...pausedDemoSimulations[0], remaining_duration_seconds: pausedDemoSimulations[0].remaining_duration_seconds, planned_duration_seconds: pausedDemoSimulations[0].duration_seconds } : attentionSchedules[0] ?? nextPendingSchedule)}
        now={clockNow}
        message={irrigation?.busyOperation ? 'Η πομόνα εξυπηρετεί άλλη λειτουργία.' : STATUS[controlStatus] && !['idle', 'pending', 'scheduled'].includes(controlStatus) ? STATUS[controlStatus] : undefined}
        onPress={() => {
          if (nextPendingSchedule) {
            setSimulationToResume(null);
            setScheduleToEdit({ ...nextPendingSchedule, _openRequest: Date.now() });
          }
          sheetRef.current?.snapToIndex(0);
        }}
        onInstantPress={() => {
          setScheduleToEdit(null);
          setSimulationToResume(null);
          setInstantOpenRequest(value => value + 1);
          sheetRef.current?.snapToIndex(0);
        }}
      />

      <Section title={`Σε παύση · ${pausedSchedules.length + pausedDemoSimulations.length}`}>
        {pausedSchedules.map(schedule => {
          const openPaused = () => { setScheduleToEdit({ ...schedule, _openRequest: Date.now() }); setSimulationToResume(null); sheetRef.current?.snapToIndex(0); };
          return <ScheduleCard key={schedule.id} kind="paused" schedule={{ ...schedule, field: { name: field.name }, station: { name: station?.name } }} onPress={openPaused} onIrrigationPress={openPaused} />;
        })}
        {pausedDemoSimulations.map(simulation => {
          const openPaused = () => { setScheduleToEdit(null); setSimulationToResume({ ...simulation }); sheetRef.current?.snapToIndex(0); };
          return <ScheduleCard key={`simulation-${simulation.id}`} kind="paused" schedule={{
            id: simulation.id, source_kind: 'simulation', status: 'paused', scheduled_at: simulation.started_at,
            scheduled_end_at: simulation.planned_end_at, paused_at: simulation.updated_at ?? simulation.started_at,
            remaining_duration_seconds: simulation.remaining_duration_seconds, planned_duration_seconds: simulation.duration_seconds,
            field: { name: field.name }, station: { name: station?.name },
          }} onPress={openPaused} onIrrigationPress={openPaused} />;
        })}
        {!pausedSchedules.length && !pausedDemoSimulations.length
          ? <Text style={styles.muted}>Δεν υπάρχουν ποτίσματα σε παύση.</Text> : null}
      </Section>

      <Section title={`Προσεχή · ${upcomingSchedules.length}`}>
        {upcomingSchedules.length ? <View style={styles.listCard}>{upcomingSchedules.map((schedule, index) => <View key={schedule.id}>
          <ScheduleCard
            kind="upcoming"
            schedule={{ ...schedule, field: { name: field.name }, station: { name: station?.name } }}
            onPress={() => { setSimulationToResume(null); setScheduleToEdit({ ...schedule, _openRequest: Date.now() }); sheetRef.current?.snapToIndex(0); }}
          />
          {index < upcomingSchedules.length - 1 ? <View style={styles.divider} /> : null}
        </View>)}</View>
          : <Text style={styles.muted}>Δεν υπάρχουν προγραμματισμένα ποτίσματα στο επόμενο διάστημα των {scheduleWindowHours} ωρών.</Text>}
      </Section>
      {attentionSchedules.length ? <Section title={`Χρειάζονται ενέργεια · ${attentionSchedules.length}`}>
        <Text style={styles.muted}>Ανοίξτε ένα πρόγραμμα για να αλλάξετε την προγραμματισμένη ώρα ή τη διάρκειά του.</Text>
        {attentionSchedules.map(schedule => <ScheduleCard key={schedule.id} kind={schedule.status === 'held' ? 'held' : 'overdue'} schedule={{ ...schedule, field: { name: field.name }, station: { name: station?.name } }} onPress={() => {
            setSimulationToResume(null);
            setScheduleToEdit({ ...schedule, _openRequest: Date.now() });
            sheetRef.current?.snapToIndex(0);
          }} />)}
      </Section> : null}

      <Section title={`Live Ενδείξεις · ${field.sensors?.length ?? 0}`}>
        {field.sensors?.length ? <TelemetryGrid sensors={field.sensors} compact onSensorPress={sensor => router.push(`/sensor/${sensor.id}`)} />
          : <Text style={styles.muted}>Δεν υπάρχουν ακόμη ενδείξεις συνδεδεμένες με αυτό το χωράφι.</Text>}
      </Section>

      <Section title={`Ιστορικό άρδευσης · ${irrigationHistory.length}`} collapsible defaultExpanded={false}>
        <IrrigationHistory context="field" items={irrigationHistory.slice(0, 10)} now={clockNow}
          emptyMessage="Δεν υπάρχουν καταγεγραμμένα ποτίσματα για αυτό το χωράφι."
          onItemPress={event => router.push({
            pathname: '/irrigation/[id]',
            params: { id: event.source_kind === 'simulation' ? event.id : event.operation_id, kind: event.source_kind === 'simulation' ? 'demo' : 'operation' },
          })}
        />
        {irrigationHistory.length > 10 ? <Pressable
          onPress={() => router.push({ pathname: '/irrigation-history', params: { fieldId: field.id } })}
          accessibilityRole="button"
          style={({ pressed }) => [styles.historyShowAll, pressed && styles.pressed]}
        >
          <Text style={styles.historyShowAllText}>Εμφάνιση όλων των ποτισμάτων</Text>
          <Text style={styles.historyShowAllChevron}>›</Text>
        </Pressable> : null}
      </Section>

      <Section title="Πληροφορίες χωραφιού"><View style={styles.infoCard}>
        <InfoRow label="Έκταση" value={field.area_stremma != null ? `${field.area_stremma} στρέμματα` : null} />
        <InfoRow label="Τύπος άρδευσης" value={field.irrigation_type} />
        <InfoRow label="Ιδιοκτησία" value={field.is_rented === true ? 'Ενοικιαζόμενο' : field.is_rented === false ? 'Ιδιόκτητο' : 'Δεν έχει καταχωριστεί'} />
        <InfoRow label="Ιδιοκτήτης" value={field.owner_name} /><InfoRow label="Ενοικιαστής" value={field.is_rented ? field.renter_name : null} />
        <InfoRow label="Αναφορά δήλωσης" value={field.tax_declaration_ref} /><InfoRow label="Αγροτικός κωδικός" value={field.agrotiko_code} />
        <InfoRow label="Σημειώσεις" value={field.notes} last />
      </View></Section>
      <View style={styles.accountSection}>
        <Text style={styles.accountSectionTitle}>ΣΤΟΙΧΕΙΑ ΚΑΙ ΕΡΓΑΛΕΙΑ</Text>
        <View style={styles.accountCard}>
          <FieldMenuRow
            icon="edit-3"
            title="Επεξεργασία πληροφοριών"
            description="Στοιχεία, καλλιέργεια και χαρακτηριστικά χωραφιού"
            onPress={() => router.push(`/structure/edit?kind=field&id=${field.id}`)}
          />
          <FieldMenuRow
            icon="calendar"
            title="Ημερολόγιο λίπανσης"
            description="Καταγραφή και παρακολούθηση λιπάνσεων"
            disabled
          />
          <FieldMenuRow
            icon="cloud-rain"
            title="Αυτοματισμοί"
            description="Προστασία από βροχόπτωση, άνεμο και αισθητήρες"
            onPress={() => router.push(`/field/${field.id}/automations`)}
            last
          />
        </View>
      </View>
      {canManageStructure ? (
        <PressAndHoldAction
          variant="danger-solid"
          label="Κρατήστε πατημένο για διαγραφή χωραφιού"
          description="Η διαγραφή αρχειοθετεί το χωράφι και διατηρεί το ιστορικό του."
          onComplete={() => showDialog({
            title: 'Διαγραφή χωραφιού;',
            message: `Το «${field.name}» θα αρχειοθετηθεί. Το ιστορικό άρδευσης και τα καταγεγραμμένα δεδομένα θα διατηρηθούν. Δεν θα μπορείτε πλέον να το χρησιμοποιείτε.`,
            options: [
              { label: 'Ακύρωση', style: 'cancel' },
              { label: 'Αρχειοθέτηση', style: 'destructive', onPress: async () => {
                const { error: archiveError } = await supabase.rpc('archive_farm_field', {
                  p_farm_id: farmId,
                  p_field_id: field.id,
                });
                if (archiveError) {
                  const message = archiveError.message?.includes('field_has_unresolved_irrigation')
                    ? 'Ολοκληρώστε ή ακυρώστε πρώτα τα ενεργά, σε παύση ή προγραμματισμένα ποτίσματα του χωραφιού.'
                    : archiveError.message;
                  showDialog({ title: 'Δεν ήταν δυνατή η αρχειοθέτηση', message });
                  return;
                }
                await loadAll({ force: true });
                showDialog({ title: 'Το χωράφι αρχειοθετήθηκε', message: 'Το ιστορικό του έχει διατηρηθεί.' });
                router.replace('/(tabs)/fields');
              } },
            ],
          })}
        />
      ) : null}
    </ScrollView>

    <IrrigationBottomSheet sheetRef={sheetRef} farmId={farmId} field={field} dashboard={displayModel} demoMode={demoMode} scheduleWindowHours={preferences?.schedule_window_hours ?? 12} initialSchedule={scheduleToEdit} initialSimulation={simulationToResume} instantOpenRequest={instantOpenRequest} onRefresh={handleIrrigationRefresh} onSimulationChange={handleIrrigationRefresh} onClose={handleIrrigationClose} />
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { paddingHorizontal: 16, paddingBottom: 44 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  fieldHero: { height: 282, marginHorizontal: -16, marginBottom: 18, backgroundColor: Colors.primary },
  fieldHeroImage: { resizeMode: 'cover' },
  fieldHeroOverlay: { flex: 1, justifyContent: 'space-between', paddingTop: 8, paddingHorizontal: 18, paddingBottom: 14, backgroundColor: 'rgba(0,0,0,0.30)' },
  heroBackButton: { alignSelf: 'flex-start', marginBlock: 10, paddingVertical: 7, paddingHorizontal: 11, borderRadius: 9, backgroundColor: 'rgba(0,0,0,0.34)' },
  heroBack: { color: '#fff', fontSize: 14, fontWeight: '800' },
  fieldHeroIdentity: { marginBottom: 18 },
  fieldHeroName: { color: '#fff', fontSize: 29, fontWeight: '900', textShadowColor: 'rgba(0,0,0,0.5)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 5 },
  fieldHeroSubtitle: { color: 'rgba(255,255,255,0.92)', fontSize: 13, fontWeight: '700', marginTop: 4, textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  heroStationBar: { minHeight: 58, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, paddingTop: 10, marginTop: 'auto' },
  heroStationLink: { flex: 1, minWidth: 0, paddingVertical: 2 },
  heroStationPressed: { opacity: 0.72 },
  heroStationEyebrow: { color: 'rgba(255,255,255,0.76)', fontSize: 9, fontWeight: '800', letterSpacing: 1, marginBottom: 3 },
  heroStationName: { color: '#fff', fontSize: 15, fontWeight: '800' },
  heroPowerStatus: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingLeft: 8 },
  heroPowerLabel: { color: '#fff', fontSize: 12, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 13, marginTop: 4 },
  powerDot: { width: 9, height: 9, borderRadius: 5 }, powerDotAvailable: { backgroundColor: '#22c55e' }, powerDotUnavailable: { backgroundColor: '#ef4444' }, powerDotUnknown: { backgroundColor: '#a3a3a3' },
  card: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 14, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 8, elevation: 2 },
  cardHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, cardTitle: { color: Colors.text, fontSize: 17, fontWeight: '800' },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 17, marginTop: 4 },
  warningText: { color: Colors.warning, fontSize: 11, lineHeight: 16, marginTop: 5 }, buttonRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  actionButton: { flex: 1, minHeight: 43, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary },
  actionText: { color: Colors.white, fontSize: 12, fontWeight: '800', textAlign: 'center' }, secondaryAction: { backgroundColor: Colors.background }, secondaryActionText: { color: Colors.primary },
  pressed: { opacity: 0.76 }, section: { marginBottom: 17 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 10 },
  historyShowAll: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#edf4fb' },
  historyShowAllText: { color: '#245b9e', fontSize: 12, fontWeight: '800' }, historyShowAllChevron: { color: '#245b9e', fontSize: 19, lineHeight: 20 }, sectionToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 30 }, sectionTitle: { color: Colors.text, fontSize: 15, fontWeight: '800' }, sectionChevron: { color: Colors.subtle, fontSize: 22, lineHeight: 24, paddingHorizontal: 5 }, sectionContent: { paddingTop: 1 }, sectionAction: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  infoCard: { backgroundColor: Colors.white, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 4, shadowColor: Colors.text, shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.05, shadowRadius: 5, elevation: 1 },
  listCard: { backgroundColor: Colors.white, borderRadius: 14, overflow: 'hidden', shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.02, shadowRadius: 8, elevation: 1 },
  divider: { height: 1, backgroundColor: Colors.background, marginHorizontal: 16 }, infoRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, paddingVertical: 9 }, infoDivider: { borderBottomWidth: 1, borderBottomColor: Colors.background },
  infoLabel: { color: Colors.subtle, fontSize: 12, flex: 0.9 }, infoValue: { color: Colors.text, fontSize: 12, fontWeight: '700', flex: 1.1, textAlign: 'right' },
  accountSection: { marginBottom: 21 },
  accountSectionTitle: { color: Colors.subtle, fontSize: 11, fontWeight: '800', letterSpacing: 0.8, marginLeft: 4, marginBottom: 8 },
  accountCard: { backgroundColor: Colors.white, borderRadius: 14, paddingHorizontal: 15, elevation: 1 },
  accountMenuRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  accountMenuIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  accountRowBorder: { borderBottomWidth: 1, borderBottomColor: Colors.background },
  accountMenuCopy: { flex: 1, gap: 3 },
  accountMenuTitle: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  accountDescription: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  accountAction: { color: Colors.primary, fontSize: 22, fontWeight: '500' },
  actionsSection: { marginTop: 2, marginBottom: 18 }, actionsTitle: { color: Colors.text, fontSize: 16, fontWeight: '700', marginBottom: 12 },
  actionButton: { flexDirection: 'row', gap: 10, justifyContent: 'center', backgroundColor: Colors.primary, borderRadius: 12, padding: 16, alignItems: 'center', marginBottom: 12 },
  actionButtonText: { color: Colors.white, fontWeight: '700', fontSize: 15 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: 1, borderTopColor: Colors.background }, rowMain: { flex: 1 }, rowTitle: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  chevron: { color: Colors.subtle, fontSize: 23 }, sensorValue: { alignItems: 'flex-end', gap: 6, maxWidth: '42%' }, value: { color: Colors.text, fontSize: 15, fontWeight: '800' },
});
