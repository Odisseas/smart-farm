import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter, useFocusEffect } from 'expo-router';
import { Colors } from '../../constants/colors';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/auth';
import { useFarm } from '../../context/FarmContext';
import { useUserPreferences } from '../../context/UserPreferencesContext';
import { useAppData } from '../../context/AppDataContext';
import { getStationOperationLabel, isActiveStationOperation } from '../../lib/farmDashboard.mjs';
import { getDemoIrrigationSimulations } from '../../lib/farmApi';
import { getWeatherIcon } from '../../lib/weather';
import TabIcon from '../../components/TabIcon';
import { Icons } from '../../constants/icons';
import IrrigationBottomSheet from '../../components/IrrigationBottomSheet';

function getGreeting() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Καλημέρα';
  if (hour >= 12 && hour < 18) return 'Καλησπέρα';
  if (hour >= 18 && hour < 22) return 'Καλό βράδυ';
  return 'Χαίρετε';
}

const HOLD_REASON_LABELS = {
  missed_window: 'Παραλείφθηκε το χρονικό παράθυρο',
  station_busy: 'Το αντλιοστάσιο εξυπηρετεί άλλη λειτουργία',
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
  station_schedule_overlap: 'Υπάρχει επικάλυψη προγραμμάτων στο αντλιοστάσιο',
};
const holdReasonLabel = value => HOLD_REASON_LABELS[value] ?? 'Απαιτείται έλεγχος προγράμματος';

function formatDateTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return '—';
  return new Date(value).toLocaleString('el-GR', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}ω ${minutes % 60}λ` : `${minutes}λ`;
}

function Section({ title, count, children }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeading}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {Number.isFinite(count) ? <Text style={styles.sectionCount}>{count}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function StatusPill({ label, tone = 'neutral' }) {
  const color = tone === 'danger' ? Colors.danger : tone === 'warning' ? Colors.warning
    : tone === 'info' ? Colors.info : tone === 'good' ? Colors.success : Colors.subtle;
  return (
    <View style={[styles.statusPill, { backgroundColor: color + '18' }]}>
      <View style={[styles.statusDot, { backgroundColor: color }]} />
      <Text style={[styles.statusPillText, { color }]}>{label}</Text>
    </View>
  );
}

function ActiveOperationCard({ station, field, onFieldPress, onIrrigationPress }) {
  const operation = station.operation.record;
  const status = station.operation.status;
  const confirmedRunning = status === 'start_confirmed_recent';
  const uncertain = ['starting', 'start_evidence_stale', 'state_uncertain', 'uncertain', 'stop_pending', 'interrupted'].includes(status);
  const color = confirmedRunning ? Colors.accent : uncertain ? Colors.warning : Colors.subtle;
  const compactStatus = confirmedRunning ? 'Ποτίζει'
    : status === 'starting' ? 'Εκκίνηση'
      : status === 'stop_pending' ? 'Διακοπή'
        : status === 'start_evidence_stale' || status === 'state_uncertain' || status === 'uncertain' ? 'Αβέβαιο'
          : status === 'interrupted' ? 'Διακόπηκε'
            : getStationOperationLabel(status);

  return (
    <View style={[styles.irrigatingCard, uncertain ? styles.irrigatingUncertain : styles.irrigatingConfirmed]}>
      <View style={styles.irrigatingHeader}>
        <View style={[styles.liveDot, { backgroundColor: color }]} />
        <Text style={styles.irrigatingStation}>{station.name}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Άνοιγμα ενεργειών άρδευσης: ${getStationOperationLabel(status)}`}
          hitSlop={8}
          onPress={onIrrigationPress}
          style={({ pressed }) => [styles.irrigatingTime, { opacity: pressed ? 0.72 : 1 }]}
        >
          {confirmedRunning ? <ActivityIndicator size={12} color={Colors.accent} /> : null}
          <Text style={[styles.irrigatingTimeText, { color }]}>{compactStatus}</Text>
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Άνοιγμα χωραφιού: ${field?.name ?? station.name}`}
        onPress={onFieldPress}
        style={({ pressed }) => [styles.irrigatingCardBody, pressed && { opacity: 0.78 }]}
      >
        <View style={styles.irrigatingField}>
          <TabIcon icon={Icons.downRight} size={14} />
          <Text style={styles.irrigatingFieldName}>{field?.name ?? 'Το χωράφι δεν προσδιορίστηκε'}</Text>
          {field?.crop_type ? <Text style={styles.irrigatingCrop}>{field.crop_type}</Text> : null}
        </View>
        <View style={styles.irrigatingFooter}>
          <Text style={styles.irrigatingFooterText}>
            {operation.started_at ? `Καταγραφή: ${formatDateTime(operation.started_at)}` : `Αίτημα: ${formatDateTime(operation.created_at)}`}
          </Text>
          <Text style={styles.irrigatingFooterText}>
            {operation.stop_deadline_at ? `Όριο διακοπής: ${formatDateTime(operation.stop_deadline_at)}` : 'Χωρίς όριο διακοπής'}
          </Text>
        </View>
        <Text style={styles.operationEvidence}>
          {operation.start_received_at
            ? `Λήψη στοιχείου έναρξης: ${formatDateTime(operation.start_received_at)}`
            : 'Δεν υπάρχει στοιχείο επιβεβαίωσης έναρξης.'}
          {' '}Η καταχώριση δεν αποτελεί από μόνη της απόδειξη ροής νερού.
        </Text>
      </Pressable>
    </View>
  );
}
function ActiveManualTestCard({ simulation, field, station, onFieldPress, onIrrigationPress }) {
  const remaining = Math.max(0, Math.ceil((Date.parse(simulation.planned_end_at) - Date.now()) / 1000));
  return (
    <View style={[styles.irrigatingCard, styles.irrigatingConfirmed]}>
      <View style={styles.irrigatingHeader}>
        <View style={styles.liveDot} />
        <Text style={styles.irrigatingStation}>{station?.name ?? 'Σταθμός'}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Άνοιγμα ενεργής λειτουργίας άρδευσης"
          hitSlop={8}
          onPress={onIrrigationPress}
          style={({ pressed }) => [styles.irrigatingTime, { opacity: pressed ? 0.72 : 1 }]}
        >
          <ActivityIndicator size={12} color={Colors.accent} />
          <Text style={[styles.irrigatingTimeText, { color: Colors.accent }]}>Σε εξέλιξη</Text>
        </Pressable>
      </View>
      <Pressable onPress={onFieldPress} style={({ pressed }) => [styles.irrigatingCardBody, pressed && { opacity: 0.78 }]}>
        <View style={styles.irrigatingField}>
          <TabIcon icon={Icons.downRight} size={14} />
          <Text style={styles.irrigatingFieldName}>{field?.name ?? 'Χωράφι'}</Text>
          {field?.crop_type ? <Text style={styles.irrigatingCrop}>{field.crop_type}</Text> : null}
        </View>
        <View style={styles.irrigatingFooter}>
          <Text style={styles.irrigatingFooterText}>Έναρξη: {formatDateTime(simulation.started_at)}</Text>
          <Text style={styles.irrigatingFooterText}>Λήξη: {formatDateTime(simulation.planned_end_at)}</Text>
        </View>
        <Text style={styles.operationEvidence}>Απομένουν {formatDuration(remaining)}</Text>
      </Pressable>
    </View>
  );
}
function QuickFieldAction({ field, onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.quickFieldCard, pressed && { opacity: 0.78 }]}>
      <Text style={styles.quickFieldName}>{field.name}</Text>
      <Text style={styles.quickFieldStation}>{field.station?.name ?? 'Αντλιοστάσιο μη διαθέσιμο'}</Text>
      <Text style={styles.quickFieldAction}>Άρδευση / Πρόγραμμα ›</Text>
    </Pressable>
  );
}

function WeatherStrip({ weather, preferences }) {
  if (!weather) return null;
  const metrics = [];
  if (preferences.show_wind) metrics.push(`💨 ${weather.windSpeed} km/h`);
  if (preferences.show_humidity) metrics.push(`💧 ${weather.humidity}%`);

  return (
    <View style={styles.weatherCard}>
      <View style={styles.weatherMain}>
        <TabIcon icon={Icons[getWeatherIcon(weather.weatherCode)]} size={54} />
        <View style={styles.weatherInfo}>
          {preferences.show_temperature ? <Text style={styles.weatherTemp}>{weather.temperature}°C</Text> : <Text style={styles.weatherTemp}>Καιρός</Text>}
          <Text style={styles.weatherSub}>{metrics.join('  ·  ')}</Text>
        </View>
        {preferences.show_rain && weather.maxRainProbability > 30 ? (
          <View style={styles.rainBadge}><Text style={styles.rainBadgeText}>🌧 {weather.maxRainProbability}%</Text></View>
        ) : null}
      </View>
      {weather.warnings?.filter(warning => preferences.show_rain || warning.type !== 'rain').length ? (
        <View style={styles.weatherWarnings}>
          {weather.warnings.filter(warning => preferences.show_rain || warning.type !== 'rain').map((warning, index) => (
            <Text key={`${warning.type}-${index}`} style={[
              styles.weatherWarning,
              { color: warning.severity === 'danger' ? Colors.danger : Colors.warning },
            ]}>{warning.message}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function AlertCard({ alert, onPress, acknowledged, onAcknowledge, acknowledging, canResolve, onResolve }) {
  const color = alert.severity === 'critical' ? Colors.danger
    : alert.severity === 'warning' ? Colors.warning : Colors.info;
  return (
    <View style={[styles.alertCard, { borderLeftColor: color }]}>
      <Pressable
        onPress={onPress}
        disabled={!alert.station_id}
        style={({ pressed }) => [pressed && { opacity: 0.75 }]}
      >
        <View style={styles.alertTop}>
          <Text style={styles.alertTitle}>{alert.title}</Text>
          <Text style={[styles.alertSeverity, { color }]}>{alert.severity === 'critical' ? 'ΚΡΙΣΙΜΟ' : alert.severity === 'warning' ? 'ΠΡΟΕΙΔΟΠΟΙΗΣΗ' : 'ΕΝΗΜΕΡΩΣΗ'}</Text>
        </View>
        <Text style={styles.alertSummary}>{alert.summary}</Text>
        <Text style={styles.cardMeta}>{formatDateTime(alert.last_occurred_at)} · {alert.occurrence_count > 1 ? `${alert.occurrence_count} καταγραφές` : '1 καταγραφή'}</Text>
      </Pressable>
      <View style={styles.alertAckRow}>
        {acknowledged ? (
          <Text style={styles.alertAcknowledged}>Έχεις αναγνωρίσει αυτή την ειδοποίηση</Text>
        ) : (
          <Pressable onPress={onAcknowledge} disabled={acknowledging} style={styles.alertAckButton}>
            {acknowledging
              ? <ActivityIndicator size="small" color={Colors.primary} />
              : <Text style={styles.alertAckText}>Αναγνώριση</Text>}
          </Pressable>
        )}
        {canResolve ? (
          <Pressable onPress={onResolve} style={styles.alertResolveButton}>
            <Text style={styles.alertResolveText}>Επίλυση</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function ScheduleCard({ schedule, kind, onPress }) {
  if (kind === 'upcoming') {
    return (
      <Pressable style={({ pressed }) => [styles.upcomingRow, pressed && { opacity: 0.72 }]} onPress={onPress}>
        <View style={styles.upcomingLeft}>
          <Text style={styles.upcomingStation}>{schedule.station?.name ?? 'Άγνωστος σταθμός'}</Text>
          <Text style={styles.upcomingField}>{schedule.field?.name ?? 'Χωρίς χωράφι'}</Text>
        </View>
        <View style={styles.upcomingRight}>
          <Text style={styles.upcomingTime}>{formatDateTime(schedule.scheduled_at)}</Text>
          <Text style={styles.upcomingDuration}>
            {formatDuration(schedule.planned_duration_seconds)} · έως {formatDateTime(schedule.scheduled_end_at)}
          </Text>
        </View>
      </Pressable>
    );
  }

  if (kind === 'paused') {
    return (
      <View style={styles.pausedCard}>
        <View style={styles.pausedHeader}>
          <Text style={styles.pausedStation}>{schedule.station?.name ?? 'Άγνωστος σταθμός'}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Άνοιγμα ενεργειών συνέχισης για ${schedule.field?.name ?? 'το χωράφι'}`}
            hitSlop={8}
            onPress={onIrrigationPress ?? onPress}
            style={({ pressed }) => [styles.pausedBadge, { opacity: pressed ? 0.72 : 1 }]}
          >
            <Text style={styles.pausedBadgeText}>Παύση</Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Άνοιγμα χωραφιού: ${schedule.field?.name ?? 'Χωρίς χωράφι'}`}
          onPress={onPress}
          style={({ pressed }) => [pressed && { opacity: 0.78 }]}
        >
          <Text style={styles.pausedField}>{schedule.field?.name ?? 'Χωρίς χωράφι'}</Text>
          <View style={styles.pausedFooter}>
            <Text style={styles.pausedRemaining}>Απομένουν: {formatDuration(schedule.remaining_duration_seconds ?? schedule.planned_duration_seconds)}</Text>
            <Text style={styles.pausedTime}>Ενημέρωση: {formatDateTime(schedule.updated_at ?? schedule.paused_at)}</Text>
          </View>
        </Pressable>
      </View>
    );
  }

  const status = kind === 'held' ? 'ΣΕ ΑΝΑΣΤΟΛΗ' : 'ΕΚΠΡΟΘΕΣΜΟ';
  return (
    <Pressable style={({ pressed }) => [styles.scheduleCard, pressed && { opacity: 0.78 }]} onPress={onPress}>
      <View style={styles.scheduleMainRow}>
        <View style={styles.scheduleCopy}>
          <Text style={styles.cardTitle}>{schedule.field?.name ?? 'Χωρίς χωράφι'}</Text>
          <Text style={styles.cardMeta}>{schedule.station?.name ?? 'Άγνωστος σταθμός'}</Text>
        </View>
        <View style={styles.scheduleTimeColumn}>
          <Text style={styles.scheduleTimeText}>{formatDateTime(schedule.scheduled_at)}</Text>
          <Text style={styles.scheduleDuration}>{formatDuration(schedule.planned_duration_seconds)}</Text>
        </View>
      </View>
      <Text style={[styles.scheduleStatus, { color: kind === 'overdue' ? Colors.danger : Colors.warning }]}>{status}</Text>
      {schedule.hold_reason ? <Text style={styles.cardMeta}>Αιτία αναστολής: {holdReasonLabel(schedule.hold_reason)}</Text> : null}
    </Pressable>
  );
}

function RecentOperationCard({ operation, onPress }) {
  const hasEndEvidence = Boolean(operation.end_received_at);
  const label = operation.status === 'completed'
    ? hasEndEvidence ? 'Ολοκληρώθηκε · λήφθηκε στοιχείο λήξης' : 'Ολοκληρώθηκε · χωρίς επιβεβαίωση λήξης'
    : operation.status === 'interrupted'
      ? hasEndEvidence ? 'Διακόπηκε · λήφθηκε στοιχείο λήξης' : 'Διακόπηκε · χωρίς επιβεβαίωση λήξης'
        : 'Απέτυχε';
  const hasRecordedDuration = Boolean(operation.started_at && operation.ended_at);
  const elapsed = hasRecordedDuration
    ? Math.max(0, (Date.parse(operation.ended_at) - Date.parse(operation.started_at)) / 1000)
    : operation.requested_duration_seconds;
  return (
    <Pressable style={({ pressed }) => [styles.recentRow, pressed && { opacity: 0.72 }]} onPress={onPress}>
      <View style={styles.recentLeft}>
        <Text style={styles.recentStation}>{operation.station?.name ?? 'Σταθμός'}</Text>
        <Text style={styles.recentField}>{label}</Text>
      </View>
      <View style={styles.recentRight}>
        <Text style={styles.recentTime}>{formatDateTime(operation.ended_at)}</Text>
        <Text style={styles.recentDuration}>{hasRecordedDuration ? 'Καταγεγραμμένη διάρκεια' : 'Διάρκεια αιτήματος'}: {formatDuration(elapsed)}</Text>
      </View>
    </Pressable>
  );
}

const SENSOR_FRESHNESS_LABELS = {
  fresh: 'Πρόσφατη ένδειξη',
  stale: 'Παλιότερη ένδειξη',
  suspect: 'Ύποπτη ένδειξη',
  clock_skew: 'Απόκλιση ώρας',
  missing: 'Δεν υπάρχουν ενδείξεις',
  unknown: 'Άγνωστη κατάσταση',
};

export default function HomeScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { activeFarm } = useFarm();
  const { preferences } = useUserPreferences();
  const { dashboard, weather, loading, error, lastUpdated, loadAll } = useAppData();
  const [refreshing, setRefreshing] = useState(false);
  const [userName, setUserName] = useState('');
  const [selectedFieldId, setSelectedFieldId] = useState(null);
  const [demoSimulations, setDemoSimulations] = useState([]);
  const [acknowledgedAlertIds, setAcknowledgedAlertIds] = useState(() => new Set());
  const [acknowledgingAlertId, setAcknowledgingAlertId] = useState(null);
  const [canResolveAlerts, setCanResolveAlerts] = useState(false);
  const irrigationSheetRef = useRef(null);
  const rawSelectedField = dashboard.fields.find(field => field.id === selectedFieldId) ?? null;
  const selectedField = rawSelectedField ? (() => {
    const assignedStation = dashboard.stations.find(station => station.id === rawSelectedField.station_id) ?? null;
    const operationStation = dashboard.stations.find(station => station.id === rawSelectedField.irrigation?.station?.id) ?? assignedStation;
    const operation = rawSelectedField.irrigation?.operation;
    const status = operation && operationStation?.operation?.record?.id === operation.id
      ? operationStation.operation.status
      : rawSelectedField.irrigation?.status;
    return {
      ...rawSelectedField,
      station: assignedStation,
      irrigation: rawSelectedField.irrigation ? {
        ...rawSelectedField.irrigation,
        assignedStation,
        station: operationStation,
        status,
      } : null,
    };
  })() : null;

  const openIrrigationSheet = useCallback(fieldId => {
    if (!fieldId) return;
    setSelectedFieldId(fieldId);
  }, []);

  useEffect(() => {
    if (selectedField) irrigationSheetRef.current?.snapToIndex(0);
  }, [selectedFieldId, selectedField?.id]);

  const loadAlertAcknowledgements = useCallback(async () => {
    if (!activeFarm?.id || !user?.id) {
      setAcknowledgedAlertIds(new Set());
      return;
    }
    const { data, error: acknowledgementError } = await supabase.from('alert_acknowledgements')
      .select('alert_id')
      .eq('farm_id', activeFarm.id)
      .eq('acknowledged_by_user_id', user.id);
    if (acknowledgementError) {
      console.warn('Unable to load personal alert acknowledgements:', acknowledgementError.message);
      return;
    }
    setAcknowledgedAlertIds(new Set((data ?? []).map(row => row.alert_id)));
  }, [activeFarm?.id, user?.id]);

  useEffect(() => {
    let cancelled = false;
    async function checkResolutionPermission() {
      if (!activeFarm?.id || !user?.id) {
        setCanResolveAlerts(false);
        return;
      }
      const { data, error: permissionError } = await supabase.rpc('has_farm_permission', {
        p_farm_id: activeFarm.id,
        p_permission: 'farm.alerts.resolve',
      });
      if (!cancelled) setCanResolveAlerts(!permissionError && Boolean(data));
    }
    checkResolutionPermission();
    return () => { cancelled = true; };
  }, [activeFarm?.id, user?.id]);

  const loadDemoSimulations = useCallback(async () => {
    if (!activeFarm?.id || !activeFarm?.is_demo) {
      setDemoSimulations([]);
      return;
    }
    try {
      const rows = await getDemoIrrigationSimulations(activeFarm.id, { limit: 12 });
      setDemoSimulations(rows);
    } catch (loadError) {
      console.warn('Unable to load demo irrigation simulations:', loadError.message);
    }
  }, [activeFarm?.id, activeFarm?.is_demo]);

  useFocusEffect(useCallback(() => {
    loadAll();
    loadAlertAcknowledgements();
    loadDemoSimulations();
  }, [loadAll, loadAlertAcknowledgements, loadDemoSimulations]));

  const acknowledgeAlert = async alert => {
    if (!activeFarm?.id || !alert?.id || acknowledgingAlertId) return;
    setAcknowledgingAlertId(alert.id);
    try {
      const { error: acknowledgementError } = await supabase.rpc('acknowledge_farm_alert', {
        p_alert_id: alert.id,
        p_note: null,
      });
      if (acknowledgementError) throw acknowledgementError;
      setAcknowledgedAlertIds(current => new Set([...current, alert.id]));
    } catch (acknowledgementError) {
      Alert.alert('Δεν καταχωρίστηκε η αναγνώριση', acknowledgementError.message || 'Δοκιμάστε ξανά.');
    } finally {
      setAcknowledgingAlertId(null);
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function loadUserName() {
      if (!user?.id) return;
      const { data } = await supabase.from('profiles').select('full_name').eq('user_id', user.id).maybeSingle();
      if (!cancelled && data?.full_name) setUserName(data.full_name.trim().split(/\s+/)[0]);
    }
    loadUserName();
    return () => { cancelled = true; };
  }, [user?.id]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadAll(), loadAlertAcknowledgements(), loadDemoSimulations()]);
    setRefreshing(false);
  }, [loadAll, loadAlertAcknowledgements, loadDemoSimulations]);

  const noFarmRecords = dashboard.fields.length === 0 && dashboard.stations.length === 0;
  const showDashboardData = !error || Boolean(lastUpdated);
  const isDemoFarm = activeFarm?.is_demo === true;
  const activeOperations = dashboard.stations.filter(isActiveStationOperation);
  const interruptedOperations = dashboard.stations.filter(station => station.operation?.record?.status === 'interrupted');
  const quickFields = dashboard.fields.filter(field => field.station_id && field.station);
  const dashboardSensors = (() => {
    const sensorsById = new Map();
    dashboard.fields.forEach(field => {
      (field.sensors ?? []).forEach(sensor => {
        if (!sensorsById.has(sensor.id)) sensorsById.set(sensor.id, { sensor, location: field.name });
      });
    });
    dashboard.stations.forEach(station => {
      (station.sensors ?? []).forEach(sensor => {
        if (!sensorsById.has(sensor.id)) sensorsById.set(sensor.id, { sensor, location: station.name });
      });
    });
    return [...sensorsById.values()].sort((a, b) => {
      const priority = value => value === 'fresh' ? 1 : value === 'missing' ? 2 : 0;
      return priority(a.sensor.freshness) - priority(b.sensor.freshness)
        || String(a.sensor.code || a.sensor.measurement_type).localeCompare(String(b.sensor.code || b.sensor.measurement_type));
    });
  })();
  const activeDemoSimulations = isDemoFarm ? demoSimulations.filter(item =>
    item.status === 'running' && Date.parse(item.planned_end_at) > Date.now()
  ) : [];
  const pausedDemoSimulations = isDemoFarm ? demoSimulations.filter(item => item.status === 'paused') : [];
  const activeDemoSimulationIds = new Set([...activeDemoSimulations, ...pausedDemoSimulations].map(item => item.id));
  const pastDemoSimulations = isDemoFarm
    ? demoSimulations.filter(item => !activeDemoSimulationIds.has(item.id))
    : [];
  const hasActiveDemoSimulation = activeDemoSimulations.length > 0;
  const hasPausedDemoSimulation = pausedDemoSimulations.length > 0;
  const activeOperationCount = activeOperations.length + activeDemoSimulations.length;
  const allClear = dashboard.alerts.length === 0
    && !hasActiveDemoSimulation
    && !hasPausedDemoSimulation
    && activeOperations.length === 0
    && interruptedOperations.length === 0
    && dashboard.heldSchedules.length === 0
    && dashboard.overdueSchedules.length === 0
    && dashboard.pausedSchedules.length === 0
    && dashboard.upcomingSchedules.length === 0
    && dashboard.recentOperations.length === 0
    && !(preferences.weather_enabled && weather?.warnings?.length);

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.center}><ActivityIndicator size="large" color={Colors.primary} /><Text style={styles.muted}>Φόρτωση εκμετάλλευσης…</Text></View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
      >
        <View style={styles.header}>
          <Text style={styles.greeting}>{getGreeting()}{userName ? `, ${userName}` : ''}! 👋</Text>
          <View style={styles.statusRow}>
            <StatusPill label={`Ενεργές λειτουργίες · ${activeOperationCount}`} tone={activeOperationCount ? 'good' : 'neutral'} />
            {dashboard.alerts.length ? <StatusPill label={`Ειδοποιήσεις · ${dashboard.alerts.length}`} tone="warning" /> : null}
            {dashboard.heldSchedules.length || dashboard.overdueSchedules.length || interruptedOperations.length
              ? <StatusPill label={`Απαιτούν ενέργεια · ${dashboard.heldSchedules.length + dashboard.overdueSchedules.length + interruptedOperations.length}`} tone="danger" />
              : null}
            {dashboard.pausedSchedules.length ? <StatusPill label={`Σε παύση · ${dashboard.pausedSchedules.length}`} tone="warning" /> : null}
            {preferences.weather_enabled && weather?.warnings?.length ? <StatusPill label={`Καιρός · ${weather.warnings.length}`} tone="info" /> : null}
          </View>
          {lastUpdated
            ? <Text style={styles.lastUpdated}>Τελευταία ενημέρωση: {lastUpdated.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}</Text>
            : <Text style={styles.lastUpdated}>Τα δεδομένα ενημερώνονται από την ενεργή εκμετάλλευση.</Text>}
        </View>

        {preferences.weather_enabled ? <WeatherStrip weather={weather} preferences={preferences} /> : null}

        {showDashboardData && dashboardSensors.length ? (
          <Section title="Αισθητήρες" count={dashboardSensors.length}>
            {dashboardSensors.map(({ sensor, location }) => {
              const reading = sensor.latestReading;
              const freshnessColor = sensor.freshness === 'fresh' ? Colors.success
                : sensor.freshness === 'missing' ? Colors.subtle : Colors.warning;
              return (
                <Pressable
                  key={sensor.id}
                  style={styles.sensorCard}
                  onPress={() => router.push(`/sensor/${sensor.id}`)}
                >
                  <View style={styles.sensorCardMain}>
                    <View style={styles.sensorCardCopy}>
                      <Text style={styles.cardTitle}>{sensor.code || sensor.measurement_type}</Text>
                      <Text style={styles.cardMeta}>{sensor.measurement_type} · {location}</Text>
                      <Text style={styles.cardMeta}>
                        {reading ? `Καταγραφή: ${formatDateTime(reading.recorded_at)}` : 'Δεν έχει ληφθεί ακόμη ένδειξη'}
                      </Text>
                    </View>
                    <View style={styles.sensorReading}>
                      <Text style={styles.sensorValue}>{reading ? `${reading.value} ${sensor.unit ?? ''}`.trim() : '—'}</Text>
                      <Text style={[styles.sensorFreshness, { color: freshnessColor }]}>
                        {SENSOR_FRESHNESS_LABELS[sensor.freshness] ?? SENSOR_FRESHNESS_LABELS.unknown}
                      </Text>
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </Section>
        ) : null}

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Δεν ήταν δυνατή η φόρτωση των δεδομένων</Text>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable style={styles.retryButton} onPress={loadAll}><Text style={styles.retryText}>Δοκιμή ξανά</Text></Pressable>
          </View>
        ) : null}

        {showDashboardData && dashboard.alerts.length ? (
          <Section title="Ειδοποιήσεις / Προβλήματα" count={dashboard.alerts.length}>
            {dashboard.alerts.map(alert => (
              <AlertCard
                key={alert.id}
                alert={alert}
                onPress={() => alert.station_id ? router.push(`/station/${alert.station_id}`) : null}
                acknowledged={acknowledgedAlertIds.has(alert.id)}
                onAcknowledge={() => acknowledgeAlert(alert)}
                acknowledging={acknowledgingAlertId === alert.id}
                canResolve={canResolveAlerts}
                onResolve={() => router.push(`/alert-resolution/${alert.id}`)}
              />
            ))}
          </Section>
        ) : null}

        {showDashboardData && (activeOperations.length || activeDemoSimulations.length) ? (
          <Section title="Σε εξέλιξη" count={activeOperations.length + activeDemoSimulations.length}>
            {activeOperations.map(station => {
              const operationId = station.operation.record.id;
              const field = dashboard.fields.find(item => item.irrigation?.operation?.id === operationId)
                ?? dashboard.fields.find(item => station.activeSegments?.some(segment => segment.field_id === item.id));
              return (
                <ActiveOperationCard
                  key={station.id}
                  station={station}
                  field={field}
                  onFieldPress={() => field?.id ? router.push(`/field/${field.id}`) : router.push(`/station/${station.id}`)}
                  onIrrigationPress={() => openIrrigationSheet(field?.id)}
                />
              );
            })}
            {activeDemoSimulations.map(simulation => (
              <ActiveManualTestCard
                key={simulation.id}
                simulation={simulation}
                field={dashboard.fields.find(item => item.id === simulation.field_id)}
                station={dashboard.stations.find(item => item.id === simulation.station_id)}
                onFieldPress={() => simulation.field_id ? router.push(`/field/${simulation.field_id}`) : router.push(`/station/${simulation.station_id}`)}
                onIrrigationPress={() => openIrrigationSheet(simulation.field_id)}
              />
            ))}
          </Section>
        ) : null}

        {showDashboardData && dashboard.activeSchedules?.filter(schedule => !activeOperations.some(station => station.operation?.record?.schedule_id === schedule.id)).length ? (
          <Section title="Προγράμματα σε εξέλιξη" count={dashboard.activeSchedules.filter(schedule => !activeOperations.some(station => station.operation?.record?.schedule_id === schedule.id)).length}>
            {dashboard.activeSchedules.filter(schedule => !activeOperations.some(station => station.operation?.record?.schedule_id === schedule.id)).map(schedule => (
              <Pressable key={schedule.id} style={styles.scheduleCard} onPress={() => schedule.field_id ? router.push(`/field/${schedule.field_id}`) : schedule.station_id ? router.push(`/station/${schedule.station_id}`) : null}>
                <View style={styles.scheduleMainRow}>
                  <View style={styles.scheduleCopy}>
                    <Text style={styles.cardTitle}>{schedule.field?.name ?? "Χωρίς χωράφι"}</Text>
                    <Text style={styles.cardMeta}>{schedule.station?.name ?? "Άγνωστος σταθμός"}</Text>
                  </View>
                  <View style={styles.scheduleTimeColumn}>
                    <Text style={styles.scheduleTimeText}>{schedule.status === "starting" ? "Εκκίνηση" : schedule.status === "cancelling" ? "Διακοπή" : "Σε εξέλιξη"}</Text>
                    <Text style={styles.scheduleDuration}>{formatDuration(schedule.remaining_duration_seconds ?? schedule.planned_duration_seconds)}</Text>
                  </View>
                </View>
                <Text style={styles.cardMeta}>{formatDateTime(schedule.scheduled_at)} · έως {formatDateTime(schedule.scheduled_end_at)}</Text>
              </Pressable>
            ))}
          </Section>
        ) : null}

        {showDashboardData && interruptedOperations.length ? (
          <Section title="Λειτουργίες που χρειάζονται έλεγχο" count={interruptedOperations.length}>
            {interruptedOperations.map(station => {
              const operationId = station.operation.record.id;
              const field = dashboard.fields.find(item => item.irrigation?.operation?.id === operationId)
                ?? dashboard.fields.find(item => station.activeSegments?.some(segment => segment.field_id === item.id));
              return (
                <ActiveOperationCard
                  key={station.id}
                  station={station}
                  field={field}
                  onFieldPress={() => field?.id ? router.push(`/field/${field.id}`) : router.push(`/station/${station.id}`)}
                  onIrrigationPress={() => openIrrigationSheet(field?.id)}
                />
              );
            })}
          </Section>
        ) : null}

        {showDashboardData && (dashboard.overdueSchedules.length || dashboard.heldSchedules.length) ? (
          <Section title="Προγράμματα που χρειάζονται ενέργεια" count={dashboard.overdueSchedules.length + dashboard.heldSchedules.length}>
            {dashboard.overdueSchedules.map(schedule => (
              <ScheduleCard key={schedule.id} schedule={schedule} kind="overdue" onPress={() => schedule.field_id ? router.push(`/field/${schedule.field_id}`) : schedule.station_id ? router.push(`/station/${schedule.station_id}`) : null} />
            ))}
            {dashboard.heldSchedules.map(schedule => (
              <ScheduleCard key={schedule.id} schedule={schedule} kind="held" onPress={() => schedule.field_id ? router.push(`/field/${schedule.field_id}`) : schedule.station_id ? router.push(`/station/${schedule.station_id}`) : null} />
            ))}
          </Section>
        ) : null}

        {showDashboardData && (dashboard.pausedSchedules.length || pausedDemoSimulations.length) ? (
          <Section title="Σε παύση" count={dashboard.pausedSchedules.length + pausedDemoSimulations.length}>
            {dashboard.pausedSchedules.map(schedule => (
              <ScheduleCard key={schedule.id} schedule={schedule} kind="paused" onPress={() => schedule.field_id ? router.push(`/field/${schedule.field_id}`) : schedule.station_id ? router.push(`/station/${schedule.station_id}`) : null} />
            ))}
            {pausedDemoSimulations.map(simulation => {
              const field = dashboard.fields.find(item => item.id === simulation.field_id);
              const station = dashboard.stations.find(item => item.id === simulation.station_id);
              return (
                <ScheduleCard
                  key={simulation.id}
                  schedule={{ ...simulation, field, station, updated_at: simulation.paused_at }}
                  kind="paused"
                  onPress={() => simulation.field_id ? router.push(`/field/${simulation.field_id}`) : simulation.station_id ? router.push(`/station/${simulation.station_id}`) : null}
                  onIrrigationPress={() => openIrrigationSheet(simulation.field_id)}
                />
              );
            })}
          </Section>
        ) : null}

        {showDashboardData && dashboard.upcomingSchedules.length ? (
          <Section title={`Επόμενες ${preferences.schedule_window_hours} ώρες`} count={dashboard.upcomingSchedules.length}>
            <View style={styles.listCard}>{dashboard.upcomingSchedules.map((schedule, index) => <View key={schedule.id}><ScheduleCard schedule={schedule} kind="upcoming" onPress={() => schedule.field_id ? router.push(`/field/${schedule.field_id}`) : schedule.station_id ? router.push(`/station/${schedule.station_id}`) : null} />{index < dashboard.upcomingSchedules.length - 1 ? <View style={styles.divider} /> : null}</View>)}</View>
          </Section>
        ) : null}

        {showDashboardData && dashboard.recentOperations.length ? (
          <Section title="Πρόσφατα ποτίσματα" count={dashboard.recentOperations.length}>
            <View style={styles.listCard}>{dashboard.recentOperations.map((operation, index) => <View key={operation.id}><RecentOperationCard operation={operation} onPress={() => operation.field_id ? openIrrigationSheet(operation.field_id) : router.push('/station/' + operation.station_id)} />{index < dashboard.recentOperations.length - 1 ? <View style={styles.divider} /> : null}</View>)}</View>
          </Section>
        ) : null}

        {showDashboardData && isDemoFarm ? (
          <Section title="Χειροκίνητες δοκιμές" count={pastDemoSimulations.length}>
            {pastDemoSimulations.length ? <View style={styles.listCard}>
              {pastDemoSimulations.map((item, index) => {
                const field = dashboard.fields.find(row => row.id === item.field_id);
                const station = dashboard.stations.find(row => row.id === item.station_id);
                const expired = item.status === 'running' && Date.parse(item.planned_end_at) <= Date.now();
                const status = expired ? 'Ο χρόνος ολοκληρώθηκε' : item.status === 'running' ? 'Σε εξέλιξη' : item.status === 'completed' ? 'Ολοκληρώθηκε' : 'Διακόπηκε';
                return <View key={item.id}>
                  <Pressable style={styles.recentRow} onPress={() => item.field_id ? router.push(`/field/${item.field_id}`) : item.station_id ? router.push(`/station/${item.station_id}`) : null}>
                    <View style={styles.recentLeft}>
                      <Text style={styles.recentStation}>{field?.name ?? 'Χωράφι'}</Text>
                      <Text style={styles.recentField}>{station?.name ?? 'Αντλιοστάσιο'} · {status}</Text>
                    </View>
                    <View style={styles.recentRight}>
                      <Text style={styles.recentTime}>Δοκιμή</Text>
                      <Text style={styles.recentDuration}>{formatDuration(item.duration_seconds)}</Text>
                    </View>
                  </Pressable>
                  <Text style={styles.cardMeta}>Έναρξη: {formatDateTime(item.started_at)} · Προγραμματισμένη λήξη: {formatDateTime(item.planned_end_at)}</Text>
                  {index < pastDemoSimulations.length - 1 ? <View style={styles.divider} /> : null}
                </View>;
              })}
            </View> : <Text style={styles.emptyText}>Δεν υπάρχουν πρόσφατες χειροκίνητες δοκιμές.</Text>}
            <Text style={styles.safetyNote}>Δοκιμαστικές καταχωρίσεις μόνο · δεν αποστέλλονται εντολές σε εξοπλισμό.</Text>
          </Section>
        ) : null}

        {showDashboardData && allClear && !noFarmRecords ? (
          <View style={styles.allClear}>
            <Text style={styles.allClearIcon}>🌱</Text>
            <Text style={styles.allClearText}>Δεν υπάρχουν εκκρεμότητες</Text>
            <Text style={styles.allClearSub}>Δεν υπάρχουν ενεργές λειτουργίες, ανοικτές ειδοποιήσεις ή προγράμματα που χρειάζονται ενέργεια.</Text>
          </View>
        ) : null}

        {showDashboardData && noFarmRecords ? (
          <View style={styles.emptyFarm}>
            <Text style={styles.emptyFarmIcon}>🌱</Text>
            <Text style={styles.emptyFarmTitle}>Η εκμετάλλευση είναι έτοιμη</Text>
            <Text style={styles.emptyText}>Πρόσθεσε χωράφια και σταθμούς για να εμφανιστούν εδώ οι ενδείξεις και τα προγράμματά σου.</Text>
            <Pressable style={styles.retryButton} onPress={() => router.push('/farms')}><Text style={styles.retryText}>Διαχείριση εκμεταλλεύσεων</Text></Pressable>
          </View>
        ) : null}

        <Text style={styles.safetyNote}>Οι καταστάσεις εμφανίζονται μόνο όταν υποστηρίζονται από πρόσφατα στοιχεία. Η αποδοχή μιας εντολής ή μια αναφορά ελεγκτή δεν αποτελεί από μόνη της επιβεβαίωση της φυσικής κατάστασης αντλίας ή βαλβίδας.</Text>
      </ScrollView>
      <IrrigationBottomSheet
        sheetRef={irrigationSheetRef}
        demoMode={isDemoFarm}
        farmId={activeFarm?.id}
        field={selectedField}
        dashboard={dashboard}
        scheduleWindowHours={preferences.schedule_window_hours}
        onComplete={async () => { await loadAll(); irrigationSheetRef.current?.close(); setSelectedFieldId(null); }}
        onSimulationChange={loadDemoSimulations}
        onClose={() => setSelectedFieldId(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 32 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  muted: { color: Colors.subtle, fontSize: 12 },
  header: { marginTop: 8, marginBottom: 16 },
  greeting: { fontSize: 24, fontWeight: '700', color: Colors.text, marginBottom: 10 },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7 },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 15, paddingHorizontal: 10, paddingVertical: 5 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusPillText: { fontSize: 11, fontWeight: '700' },
  lastUpdated: { color: Colors.subtle, fontSize: 11, marginTop: 7, marginLeft: 5 },
  weatherCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 16, shadowColor: Colors.pastelGreen, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.02, elevation: 1 },
  weatherMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  weatherInfo: { flex: 1 },
  weatherTemp: { color: Colors.text, fontSize: 24, fontWeight: '700' },
  weatherSub: { color: Colors.subtle, fontSize: 13, marginTop: 3 },
  rainBadge: { backgroundColor: '#eaf3f8', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6 },
  rainBadgeText: { color: Colors.info, fontSize: 12, fontWeight: '700' },
  weatherWarnings: { borderTopWidth: 1, borderTopColor: '#edf0ef', marginTop: 12, paddingTop: 10, gap: 6 },
  weatherWarning: { fontSize: 12, lineHeight: 18 },
  section: { marginBottom: 20 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  sectionTitle: { color: Colors.text, fontSize: 15, fontWeight: '700' },
  sectionCount: { color: '#7c8588', fontSize: 11, fontWeight: '700', backgroundColor: '#edf1ef', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 },
  irrigatingCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 8, borderWidth: 1, borderColor: '#e3e9e5', shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.02, shadowRadius: 8, elevation: 1 },
  irrigatingCardBody: { marginHorizontal: -2 },
  irrigatingConfirmed: { backgroundColor: Colors.white, borderColor: '#e3e9e5' },
  irrigatingUncertain: { backgroundColor: '#fff7e8', borderColor: '#f1dfb8' },
  irrigatingHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.success },
  irrigatingStation: { flex: 1, color: Colors.text, fontSize: 15, fontWeight: '700' },
  irrigatingTime: { backgroundColor: Colors.accent + '20', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '52%' },
  irrigatingTimeText: { fontSize: 12, fontWeight: '800', flexShrink: 1 },
  irrigatingField: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 10, paddingHorizontal: 4 },
  irrigatingFieldName: { color: Colors.subtle, fontSize: 13, fontWeight: '600' },
  irrigatingCrop: { color: Colors.light, fontSize: 10 },
  irrigatingFooter: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: Colors.accent + '25', paddingTop: 9 },
  irrigatingFooterText: { flex: 1, color: Colors.subtle, fontSize: 10 },
  operationEvidence: { color: Colors.subtle, fontSize: 10, lineHeight: 15, marginTop: 8 },
  quickFieldList: { gap: 8, paddingBottom: 2 },
  quickFieldCard: { width: 190, backgroundColor: Colors.white, borderRadius: 12, padding: 13, marginRight: 2, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.02, shadowRadius: 7, elevation: 1 },
  quickFieldName: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  quickFieldStation: { color: Colors.subtle, fontSize: 10, marginTop: 4 },
  quickFieldAction: { color: Colors.primary, fontSize: 11, fontWeight: '800', marginTop: 9 },
  allClear: { alignItems: 'center', paddingVertical: 42 },
  allClearIcon: { fontSize: 58, marginBottom: 14 },
  allClearText: { color: Colors.text, fontSize: 22, fontWeight: '700', marginBottom: 7 },
  allClearSub: { color: Colors.subtle, fontSize: 13, lineHeight: 19, textAlign: 'center', maxWidth: 290 },

  emptyText: { color: '#858d90', fontSize: 13, lineHeight: 19 },
  alertCard: { backgroundColor: Colors.white, borderRadius: 6, borderLeftWidth: 6, padding: 12, marginBottom: 8 },
  alertTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  alertTitle: { flex: 1, color: Colors.text, fontSize: 14, fontWeight: '700' },
  alertSeverity: { fontSize: 9, fontWeight: '900' },
  alertSummary: { color: '#46534f', fontSize: 13, lineHeight: 19, marginTop: 6 },
  alertAckRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#edf0ef', marginTop: 11, paddingTop: 9 },
  alertAckButton: { paddingVertical: 5, paddingHorizontal: 2 },
  alertAckText: { color: Colors.primary, fontSize: 12, fontWeight: '800' },
  alertAcknowledged: { color: Colors.success, fontSize: 11, fontWeight: '700', flex: 1 },
  alertResolveButton: { paddingVertical: 5, paddingHorizontal: 2 },
  alertResolveText: { color: Colors.danger, fontSize: 12, fontWeight: '800' },
  cardTitle: { flex: 1, color: Colors.text, fontSize: 14, fontWeight: '700' },
  cardMeta: { color: '#858d90', fontSize: 12, lineHeight: 17, marginTop: 5 },
  listCard: { backgroundColor: Colors.white, borderRadius: 14, overflow: 'hidden', shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.02, shadowRadius: 8, elevation: 1 },
  divider: { height: 1, backgroundColor: Colors.background, marginHorizontal: 16 },
  upcomingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14 },
  upcomingLeft: { flex: 1 },
  upcomingStation: { color: Colors.text, fontSize: 14, fontWeight: '600' },
  upcomingField: { color: Colors.subtle, fontSize: 12, marginTop: 2 },
  upcomingRight: { alignItems: 'flex-end', maxWidth: '54%' },
  upcomingTime: { color: Colors.purple, backgroundColor: Colors.purple + '20', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3, fontSize: 12, fontWeight: '700' },
  upcomingDuration: { color: Colors.subtle, fontSize: 10, marginTop: 4, textAlign: 'right' },
  pausedCard: { backgroundColor: Colors.white, borderRadius: 10, padding: 16, marginBottom: 8, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.02, shadowRadius: 8, elevation: 1 },
  pausedHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  pausedStation: { color: Colors.text, fontSize: 15, fontWeight: '700' },
  pausedBadge: { backgroundColor: Colors.hotpink + '22', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4 },
  pausedBadgeText: { color: Colors.hotpink, fontSize: 12, fontWeight: '700' },
  pausedField: { color: Colors.subtle, fontSize: 13, marginBottom: 10 },
  pausedFooter: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: Colors.background, paddingTop: 10 },
  pausedRemaining: { color: Colors.hotpink, fontSize: 12, fontWeight: '600', flex: 1 },
  pausedTime: { color: Colors.subtle, fontSize: 10, textAlign: 'right' },
  recentRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14 },
  recentLeft: { flex: 1 },
  recentStation: { color: Colors.text, fontSize: 14, fontWeight: '600' },
  recentField: { color: Colors.subtle, fontSize: 12, marginTop: 2 },
  recentRight: { alignItems: 'flex-end', maxWidth: '45%' },
  recentTime: { color: Colors.subtle, backgroundColor: Colors.subtle + '15', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3, fontSize: 12, fontWeight: '600' },
  recentDuration: { color: Colors.accent, fontSize: 11, marginTop: 3 },
  sensorCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 14, marginBottom: 9, borderWidth: 1, borderColor: '#f0f1f2' },
  sensorCardMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sensorCardCopy: { flex: 1 },
  sensorReading: { alignItems: 'flex-end', flexShrink: 0 },
  sensorValue: { color: Colors.primary, fontSize: 17, fontWeight: '800' },
  sensorFreshness: { fontSize: 10, fontWeight: '800', marginTop: 4, textAlign: 'right' },
  scheduleCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 10, borderWidth: 1, borderColor: '#f0f1f2', shadowColor: '#193d30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.035, shadowRadius: 7, elevation: 1 },
  scheduleMainRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  scheduleCopy: { flex: 1 },
  scheduleTimeColumn: { alignItems: 'flex-end', flexShrink: 0 },
  scheduleTimeText: { color: '#8550c8', fontSize: 13, fontWeight: '800' },
  scheduleStatus: { fontSize: 10, fontWeight: '900', marginTop: 10 },
  scheduleDuration: { color: '#858d90', fontSize: 11, marginTop: 4 },
  errorCard: { backgroundColor: '#fff2f1', borderColor: Colors.danger + '55', borderWidth: 1, borderRadius: 14, padding: 16, marginBottom: 16 },
  errorTitle: { color: Colors.danger, fontWeight: '800', fontSize: 14 },
  errorText: { color: '#46534f', fontSize: 13, marginTop: 6 },
  retryButton: { alignSelf: 'flex-start', backgroundColor: Colors.primary, borderRadius: 20, paddingHorizontal: 15, paddingVertical: 9, marginTop: 12 },
  retryText: { color: Colors.white, fontWeight: '700', fontSize: 12 },
  emptyFarm: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, alignItems: 'center', marginTop: 4, borderWidth: 1, borderColor: '#f0f1f2' },
  emptyFarmIcon: { fontSize: 30 },
  emptyFarmTitle: { color: '#174b38', fontSize: 17, fontWeight: '800', marginTop: 9, marginBottom: 6 },
  safetyNote: { color: '#969d9f', fontSize: 10, lineHeight: 15, marginTop: 10, textAlign: 'center' },
});
