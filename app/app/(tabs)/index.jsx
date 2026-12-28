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
import { getStationOperationLabel } from '../../lib/farmDashboard.mjs';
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

function EmptyCard({ children }) {
  return <View style={styles.emptyCard}><Text style={styles.emptyText}>{children}</Text></View>;
}

const SENSOR_FRESHNESS_LABELS = {
  fresh: 'Πρόσφατη ένδειξη',
  stale: 'Παλιότερη ένδειξη',
  suspect: 'Ύποπτη ένδειξη',
  clock_skew: 'Απόκλιση ώρας',
  missing: 'Δεν υπάρχουν ενδείξεις',
  unknown: 'Άγνωστη κατάσταση',
};

const FIELD_IRRIGATION_LABELS = {
  starting: 'Έναρξη σε αναμονή',
  running: 'Πρόγραμμα σε εξέλιξη',
  cancelling: 'Ακύρωση σε εξέλιξη',
  start_confirmed_recent: 'Έναρξη επιβεβαιώθηκε',
  start_evidence_stale: 'Στοιχεία έναρξης παλιά',
  stop_pending: 'Διακοπή σε αναμονή',
  state_uncertain: 'Κατάσταση αβέβαιη',
  interrupted: 'Διακόπηκε · νέα προετοιμασία',
  uncertain: 'Κατάσταση αβέβαιη',
  station_busy: 'Σταθμός απασχολημένος',
  scheduled: 'Προγραμματισμένο',
  preparation_due: 'Ώρα για προετοιμασία βανών',
  overdue: 'Εκπρόθεσμο πρόγραμμα',
  held: 'Σε αναστολή',
  paused: 'Σε παύση',
  unassigned: 'Χωρίς στατική σύνδεση',
  junction_missing: 'Χωρίς συνδεδεμένες βάνες',
  idle: 'Χωρίς ενεργό πότισμα',
};

function FieldCard({ field, onPress, onIrrigationPress }) {
  const irrigation = field.irrigation ?? {};
  const status = irrigation.status ?? 'unknown';
  const station = irrigation.assignedStation ?? irrigation.station;
  const statusColor = ['start_confirmed_recent'].includes(status) ? Colors.success
    : ['starting', 'running', 'cancelling', 'scheduled'].includes(status) ? Colors.info
      : ['preparation_due', 'held', 'paused', 'overdue', 'stop_pending', 'state_uncertain', 'interrupted', 'start_evidence_stale', 'uncertain', 'station_busy'].includes(status)
        ? Colors.warning : Colors.subtle;

  return (
    <Pressable style={({ pressed }) => [styles.fieldCard, pressed && { opacity: 0.78 }]} onPress={onPress}>
      <View style={styles.fieldCardHeader}>
        <View style={styles.fieldTitleBlock}>
          <Text style={styles.cardTitle}>{field.name}</Text>
          <Text style={styles.fieldCrop}>
            {field.crop_type || 'Καλλιέργεια μη καταχωρισμένη'}
            {field.seed_variety ? ` · ${field.seed_variety}` : ''}
          </Text>
        </View>
        <Text style={styles.linkText}>Λεπτομέρειες ›</Text>
      </View>

      <View style={styles.fieldInfoRow}>
        {field.irrigation_type ? (
          <View style={styles.fieldInfoPill}>
            <TabIcon icon={Icons.water} size={14} />
            <Text style={styles.fieldInfoPillText}>{field.irrigation_type}</Text>
          </View>
        ) : null}
        {field.area_stremma != null ? (
          <View style={styles.fieldInfoPill}>
            <TabIcon icon={Icons.size} size={14} />
            <Text style={styles.fieldInfoPillText}>{field.area_stremma} στρ.</Text>
          </View>
        ) : null}
        <View style={styles.fieldInfoPill}>
          <TabIcon icon={field.is_rented === true ? Icons.rent : Icons.own} size={14} />
          <Text style={styles.fieldInfoPillText}>
            {field.is_rented === true ? 'Ενοικιαζόμενο' : field.is_rented === false ? 'Ιδιόκτητο' : 'Ιδιοκτησία μη ορισμένη'}
          </Text>
        </View>
        <View style={styles.fieldInfoPill}>
          <TabIcon icon={Icons.station} size={14} />
          <Text style={styles.fieldInfoPillText}>{station?.name ?? 'Δεν έχει συνδεθεί'}</Text>
        </View>
      </View>

      <View style={styles.fieldFooter}>
        <Text style={[styles.fieldStatusText, { color: statusColor }]} numberOfLines={2}>
          {FIELD_IRRIGATION_LABELS[status] ?? 'Κατάσταση άγνωστη'}
        </Text>
        <Pressable
          style={({ pressed }) => [
            styles.irrigationPill,
            { borderColor: statusColor, backgroundColor: statusColor + '14' },
            pressed && { opacity: 0.7 },
          ]}
          onPress={event => {
            event.stopPropagation();
            onIrrigationPress();
          }}
          accessibilityRole="button"
          accessibilityLabel={`Κατάσταση άρδευσης ${FIELD_IRRIGATION_LABELS[status] ?? 'Άγνωστη'} για ${field.name}. Άνοιγμα ελέγχου.`}
        >
          <Text style={[styles.irrigationPillText, { color: statusColor }]}>Άρδευση · Διαχείριση</Text>
        </Pressable>
      </View>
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

function StationCard({ station, onPress }) {
  const operation = station.operation;
  const activeRoutes = station.activeSegments.map(segment => segment.field?.name).filter(Boolean);
  const independentFeedback = station.actuators.find(actuator => actuator.state.independentlyConfirmed);
  const controllerOnly = station.actuators.some(actuator => actuator.state.evidence === 'controller_output');
  const powerText = station.power.freshness === 'fresh'
    ? station.power.status === 'available' ? 'Τροφοδοσία δικτύου: διαθέσιμη'
      : station.power.status === 'unavailable' ? 'Τροφοδοσία δικτύου: μη διαθέσιμη'
        : 'Τροφοδοσία δικτύου: άγνωστη'
    : station.power.freshness === 'stale' || station.power.freshness === 'clock_skew'
      ? 'Η αναφορά τροφοδοσίας έχει λήξει'
      : 'Δεν υπάρχει πρόσφατη αναφορά τροφοδοσίας';

  return (
    <Pressable style={({ pressed }) => [styles.stationCard, pressed && { opacity: 0.78 }]} onPress={onPress}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{station.name}</Text>
        <Text style={styles.linkText}>Λεπτομέρειες ›</Text>
      </View>
      <Text style={styles.operationStatus}>{getStationOperationLabel(operation.status)}</Text>
      {operation.record?.start_received_at ? (
        <Text style={styles.cardMeta}>Λήψη επιβεβαίωσης έναρξης: {formatDateTime(operation.record.start_received_at)}</Text>
      ) : null}
      {activeRoutes.length ? <Text style={styles.cardMeta}>Καταγεγραμμένη δρομολόγηση: {activeRoutes.join(', ')}</Text> : null}
      <View style={styles.stationDivider} />
      <Text style={styles.cardMeta}>{powerText}</Text>
      <Text style={styles.cardMeta}>
        {independentFeedback
          ? `Ανεξάρτητη ανάδραση ${independentFeedback.name}: ${independentFeedback.state.reportedState === 'on' ? 'ON' : 'OFF'}`
          : controllerOnly
            ? 'Υπάρχει μόνο αναφορά εξόδου ελεγκτή — η φυσική κατάσταση δεν έχει επιβεβαιωθεί'
            : 'Δεν υπάρχει πρόσφατη ανεξάρτητη επιβεβαίωση ενεργοποιητή'}
      </Text>
    </Pressable>
  );
}

function ScheduleCard({ schedule, kind, onPress }) {
  const status = kind === 'held' ? 'ΣΕ ΑΝΑΣΤΟΛΗ' : kind === 'paused' ? 'ΠΑΥΣΗ' : kind === 'due' ? 'ΠΡΟΕΤΟΙΜΑΣΙΑ ΒΑΝΩΝ' : kind === 'overdue' ? 'ΕΚΠΡΟΘΕΣΜΟ' : null;
  return (
    <Pressable style={({ pressed }) => [styles.scheduleCard, pressed && { opacity: 0.78 }]} onPress={onPress}>
      <View style={styles.scheduleMainRow}>
        <View style={styles.scheduleCopy}>
          <Text style={styles.cardTitle}>{schedule.field?.name ?? 'Χωρίς χωράφι'}</Text>
          <Text style={styles.cardMeta}>{schedule.station?.name ?? 'Άγνωστος σταθμός'}</Text>
        </View>
        <View style={styles.scheduleTimeColumn}>
          <View style={[styles.scheduleTimePill, kind !== 'upcoming' && styles.scheduleTimePillMuted]}>
            <Text style={[styles.scheduleTimeText, kind !== 'upcoming' && styles.scheduleTimeTextMuted]}>{formatDateTime(schedule.scheduled_at)}</Text>
          </View>
          <Text style={styles.scheduleDuration}>{formatDuration(schedule.remaining_duration_seconds ?? schedule.planned_duration_seconds)}</Text>
        </View>
      </View>
      {status ? <Text style={[styles.scheduleStatus, kind === 'overdue' ? { color: Colors.danger } : { color: Colors.warning }]}>{status}</Text> : null}
      {kind === 'held' && schedule.hold_reason ? <Text style={styles.cardMeta}>Αιτία αναστολής: {schedule.hold_reason}</Text> : null}
    </Pressable>
  );
}

function RecentOperationCard({ operation }) {
  const label = operation.status === 'completed' ? 'Ολοκληρώθηκε με ληφθείσα επιβεβαίωση λήξης'
    : operation.status === 'interrupted' ? 'Διακόπηκε με ληφθείσα επιβεβαίωση λήξης'
      : 'Απέτυχε';
  const elapsed = operation.started_at && operation.ended_at
    ? Math.max(0, (Date.parse(operation.ended_at) - Date.parse(operation.started_at)) / 1000)
    : operation.requested_duration_seconds;
  return (
    <View style={styles.recentCard}>
      <Text style={styles.cardTitle}>{operation.station?.name ?? 'Σταθμός'}</Text>
      <Text style={styles.operationStatus}>{label}</Text>
      <Text style={styles.cardMeta}>{formatDateTime(operation.end_received_at)} · Καταγεγραμμένη διάρκεια: {formatDuration(elapsed)}</Text>
    </View>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { activeFarm } = useFarm();
  const { preferences } = useUserPreferences();
  const { dashboard, weather, loading, error, lastUpdated, loadAll } = useAppData();
  const [refreshing, setRefreshing] = useState(false);
  const [userName, setUserName] = useState('');
  const [selectedFieldId, setSelectedFieldId] = useState(null);
  const [acknowledgedAlertIds, setAcknowledgedAlertIds] = useState(() => new Set());
  const [acknowledgingAlertId, setAcknowledgingAlertId] = useState(null);
  const [canResolveAlerts, setCanResolveAlerts] = useState(false);
  const irrigationSheetRef = useRef(null);
  const selectedField = dashboard.fields.find(field => field.id === selectedFieldId) ?? null;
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

  useEffect(() => {
    if (selectedFieldId) irrigationSheetRef.current?.snapToIndex(0);
  }, [selectedFieldId]);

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

  useFocusEffect(useCallback(() => {
    loadAll();
    loadAlertAcknowledgements();
  }, [loadAll, loadAlertAcknowledgements]));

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
    await Promise.all([loadAll(), loadAlertAcknowledgements()]);
    setRefreshing(false);
  }, [loadAll, loadAlertAcknowledgements]);

  const noFarmRecords = dashboard.fields.length === 0 && dashboard.stations.length === 0;
  const showDashboardData = !error || Boolean(lastUpdated);
  const isDemoFarm = activeFarm?.name?.startsWith('DEMO ·') === true;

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
          <View style={styles.activeStatusPill}>
            <View style={styles.activeStatusDot} />
            <Text style={styles.activeStatusText}>Ενεργές λειτουργίες ({dashboard.fields.filter(field => ['starting', 'running', 'stop_pending', 'state_uncertain', 'uncertain'].includes(field.irrigation?.status)).length})</Text>
          </View>
          {lastUpdated ? <Text style={styles.lastUpdated}>Τελευταία ενημέρωση: {lastUpdated.toLocaleDateString('el-GR', { day: 'numeric', month: 'long' })} στις {lastUpdated.toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', hour12: false })}</Text> : <Text style={styles.lastUpdated}>Τα δεδομένα ενημερώνονται από την εκμετάλλευσή σου</Text>}
        </View>

        {isDemoFarm ? (
          <View style={styles.demoNotice}>
            <Text style={styles.demoNoticeTitle}>DEMO · Εκπαιδευτική εκμετάλλευση</Text>
            <Text style={styles.demoNoticeText}>Τα χωράφια, ο σταθμός και οι βάνες είναι φανταστικά δεδομένα για δοκιμή. Δεν υπάρχουν πραγματικές ενδείξεις αισθητήρων, επιβεβαιώσεις εξοπλισμού ή έλεγχος υλικού.</Text>
          </View>
        ) : null}

        {preferences.weather_enabled ? <WeatherStrip weather={weather} preferences={preferences} /> : null}

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>Δεν ήταν δυνατή η φόρτωση των δεδομένων</Text>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable style={styles.retryButton} onPress={loadAll}><Text style={styles.retryText}>Δοκιμή ξανά</Text></Pressable>
          </View>
        ) : null}

        {showDashboardData ? (
          <Section title="Χωράφια" count={dashboard.fields.length}>
            {dashboard.fields.length
              ? dashboard.fields.map(field => (
                <FieldCard
                  key={field.id}
                  field={field}
                  onPress={() => router.push(`/field/${field.id}`)}
                  onIrrigationPress={() => setSelectedFieldId(field.id)}
                />
              ))
              : <EmptyCard>Δεν έχουν καταχωριστεί χωράφια σε αυτή την εκμετάλλευση.</EmptyCard>}
          </Section>
        ) : null}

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

        {dashboard.alerts.length ? (
          <Section title="Ειδοποιήσεις εκμετάλλευσης" count={dashboard.alerts.length}>
            {dashboard.alerts.map(alert => (
              <AlertCard
                key={alert.id}
                alert={alert}
                onPress={() => router.push(`/station/${alert.station_id}`)}
                acknowledged={acknowledgedAlertIds.has(alert.id)}
                onAcknowledge={() => acknowledgeAlert(alert)}
                acknowledging={acknowledgingAlertId === alert.id}
                canResolve={canResolveAlerts}
                onResolve={() => router.push(`/alert-resolution/${alert.id}`)}
              />
            ))}
          </Section>
        ) : showDashboardData ? (
          <Section title="Ειδοποιήσεις"><EmptyCard>Δεν υπάρχουν ανοιχτές λειτουργικές ειδοποιήσεις.</EmptyCard></Section>
        ) : null}

        {showDashboardData ? (
          <Section title="Σταθμοί και επιβεβαιώσεις" count={dashboard.stations.length}>
            {dashboard.stations.length
              ? dashboard.stations.map(station => <StationCard key={station.id} station={station} onPress={() => router.push(`/station/${station.id}`)} />)
              : <EmptyCard>Δεν έχουν καταχωριστεί σταθμοί σε αυτή την εκμετάλλευση.</EmptyCard>}
          </Section>
        ) : null}

        {showDashboardData && dashboard.overdueSchedules.length ? (
          <Section title="Προγράμματα που χρειάζονται ενέργεια" count={dashboard.overdueSchedules.length}>
            {dashboard.overdueSchedules.map(schedule => <ScheduleCard key={schedule.id} schedule={schedule} kind={Date.parse(schedule.scheduled_end_at) > Date.now() ? "due" : "overdue"} onPress={() => schedule.field_id ? setSelectedFieldId(schedule.field_id) : null} />)}
          </Section>
        ) : null}

        {showDashboardData && dashboard.heldSchedules.length ? (
          <Section title="Προγράμματα σε αναστολή" count={dashboard.heldSchedules.length}>
            {dashboard.heldSchedules.map(schedule => <ScheduleCard key={schedule.id} schedule={schedule} kind="held" onPress={() => schedule.field_id ? setSelectedFieldId(schedule.field_id) : null} />)}
          </Section>
        ) : null}

        {showDashboardData && dashboard.pausedSchedules.length ? (
          <Section title="Προγράμματα σε παύση" count={dashboard.pausedSchedules.length}>
            {dashboard.pausedSchedules.map(schedule => <ScheduleCard key={schedule.id} schedule={schedule} kind="paused" onPress={() => schedule.field_id ? setSelectedFieldId(schedule.field_id) : null} />)}
          </Section>
        ) : null}

        {showDashboardData ? (
          <Section title={`Επόμενα προγράμματα · ${preferences.schedule_window_hours} ώρες`} count={dashboard.upcomingSchedules.length}>
            {dashboard.upcomingSchedules.length
              ? dashboard.upcomingSchedules.map(schedule => <ScheduleCard key={schedule.id} schedule={schedule} kind="upcoming" onPress={() => schedule.field_id ? setSelectedFieldId(schedule.field_id) : null} />)
              : <EmptyCard>Δεν υπάρχουν προγραμματισμένα ποτίσματα σε αυτό το χρονικό παράθυρο.</EmptyCard>}
          </Section>
        ) : null}

        {showDashboardData && dashboard.recentOperations.length ? (
          <Section title="Πρόσφατες λειτουργίες" count={dashboard.recentOperations.length}>
            {dashboard.recentOperations.map(operation => <RecentOperationCard key={operation.id} operation={operation} />)}
          </Section>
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
        farmId={activeFarm?.id}
        field={selectedField}
        dashboard={dashboard}
        onComplete={async () => { await loadAll(); setSelectedFieldId(null); }}
        onClose={() => setSelectedFieldId(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  demoNotice: { backgroundColor: '#fff7e6', borderColor: '#e7c98b', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 16 },
  demoNoticeTitle: { color: '#76551b', fontSize: 12, fontWeight: '800', marginBottom: 4 },
  demoNoticeText: { color: '#76551b', fontSize: 11, lineHeight: 16 },
  safeArea: { flex: 1, backgroundColor: '#f7f8fa' },
  content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 32 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  muted: { color: Colors.subtle, fontSize: 12 },
  header: { marginTop: 8, marginBottom: 16 },
  greeting: { fontSize: 25, lineHeight: 33, fontWeight: '800', color: '#174b38', marginBottom: 13 },
  activeStatusPill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#e5f1ee', borderRadius: 24, paddingHorizontal: 14, paddingVertical: 8 },
  activeStatusDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#5d9b8e' },
  activeStatusText: { color: '#63998e', fontSize: 14, fontWeight: '800' },
  lastUpdated: { color: '#7c8588', fontSize: 12, marginTop: 12, marginLeft: 5 },
  weatherCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: '#f0f1f2', shadowColor: '#193d30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.035, shadowRadius: 7, elevation: 1 },
  weatherMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  weatherInfo: { flex: 1 },
  weatherTemp: { color: '#174b38', fontSize: 27, fontWeight: '800' },
  weatherSub: { color: '#7c8588', fontSize: 13, marginTop: 4 },
  rainBadge: { backgroundColor: '#eaf3f8', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6 },
  rainBadgeText: { color: Colors.info, fontSize: 12, fontWeight: '700' },
  weatherWarnings: { borderTopWidth: 1, borderTopColor: '#edf0ef', marginTop: 12, paddingTop: 10, gap: 6 },
  weatherWarning: { fontSize: 12, lineHeight: 18 },
  section: { marginBottom: 20 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  sectionTitle: { color: '#174b38', fontSize: 18, fontWeight: '800' },
  sectionCount: { color: '#7c8588', fontSize: 11, fontWeight: '700', backgroundColor: '#edf1ef', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 },
  emptyCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, borderWidth: 1, borderColor: '#f0f1f2', shadowColor: '#193d30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.035, shadowRadius: 7, elevation: 1 },
  emptyText: { color: '#858d90', fontSize: 13, lineHeight: 19 },
  alertCard: { backgroundColor: Colors.white, borderRadius: 16, borderLeftWidth: 5, padding: 16, marginBottom: 10, borderWidth: 1, borderColor: '#f0f1f2', shadowColor: '#193d30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.035, shadowRadius: 7, elevation: 1 },
  alertTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  alertTitle: { flex: 1, color: '#174b38', fontSize: 15, fontWeight: '800' },
  alertSeverity: { fontSize: 9, fontWeight: '900' },
  alertSummary: { color: '#46534f', fontSize: 13, lineHeight: 19, marginTop: 6 },
  alertAckRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#edf0ef', marginTop: 11, paddingTop: 9 },
  alertAckButton: { paddingVertical: 5, paddingHorizontal: 2 },
  alertAckText: { color: Colors.primary, fontSize: 12, fontWeight: '800' },
  alertAcknowledged: { color: Colors.success, fontSize: 11, fontWeight: '700', flex: 1 },
  alertResolveButton: { paddingVertical: 5, paddingHorizontal: 2 },
  alertResolveText: { color: Colors.danger, fontSize: 12, fontWeight: '800' },
  stationCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 10, borderWidth: 1, borderColor: '#f0f1f2', shadowColor: '#193d30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.035, shadowRadius: 7, elevation: 1 },
  fieldCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: '#f0f1f2', shadowColor: '#193d30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.04, shadowRadius: 8, elevation: 1 },
  fieldCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 12 },
  fieldTitleBlock: { flex: 1 },
  fieldCrop: { color: '#9a9fa0', fontSize: 13, marginTop: 4 },
  fieldInfoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  fieldInfoPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#f1f4f3', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 },
  fieldInfoPillText: { color: '#66716d', fontSize: 12, fontWeight: '500' },
  fieldFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: '#e9edeb', paddingTop: 10 },
  fieldStatusText: { flex: 1, fontSize: 12, fontWeight: '600' },
  irrigationPill: { borderWidth: 0, borderRadius: 22, paddingHorizontal: 13, paddingVertical: 8, flexShrink: 1 },
  irrigationPillText: { fontSize: 11, fontWeight: '800', textAlign: 'center' },
  fieldPills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  fieldMetaPill: { color: '#7c8588', fontSize: 9, fontWeight: '700', backgroundColor: '#f1f4f3', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { flex: 1, color: '#174b38', fontSize: 15, fontWeight: '800' },
  linkText: { color: '#65988d', fontSize: 11, fontWeight: '700' },
  operationStatus: { color: '#344b42', fontSize: 13, fontWeight: '700', marginTop: 8, lineHeight: 19 },
  cardMeta: { color: '#858d90', fontSize: 12, lineHeight: 17, marginTop: 5 },
  stationDivider: { height: 1, backgroundColor: '#edf0ef', marginTop: 12, marginBottom: 7 },
  sensorCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 14, marginBottom: 9, borderWidth: 1, borderColor: '#f0f1f2' },
  sensorCardMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sensorCardCopy: { flex: 1 },
  sensorReading: { alignItems: 'flex-end', flexShrink: 0 },
  sensorValue: { color: '#174b38', fontSize: 17, fontWeight: '800' },
  sensorFreshness: { fontSize: 10, fontWeight: '800', marginTop: 4, textAlign: 'right' },
  scheduleCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 10, borderWidth: 1, borderColor: '#f0f1f2', shadowColor: '#193d30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.035, shadowRadius: 7, elevation: 1 },
  scheduleMainRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  scheduleCopy: { flex: 1 },
  scheduleTimeColumn: { alignItems: 'flex-end', flexShrink: 0 },
  scheduleTimePill: { backgroundColor: '#f0e9fb', borderRadius: 20, paddingHorizontal: 11, paddingVertical: 6 },
  scheduleTimeText: { color: '#8550c8', fontSize: 13, fontWeight: '800' },
  scheduleTimePillMuted: { backgroundColor: '#eef1f0' },
  scheduleTimeTextMuted: { color: '#737d79' },
  scheduleStatus: { fontSize: 10, fontWeight: '900', marginTop: 10 },
  scheduleDuration: { color: '#858d90', fontSize: 11, marginTop: 4 },
  recentCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 10, borderWidth: 1, borderColor: '#f0f1f2', shadowColor: '#193d30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.035, shadowRadius: 7, elevation: 1 },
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
