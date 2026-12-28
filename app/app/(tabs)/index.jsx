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
      : ['held', 'paused', 'overdue', 'stop_pending', 'state_uncertain', 'interrupted', 'start_evidence_stale', 'uncertain', 'station_busy'].includes(status)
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
  const status = kind === 'held' ? 'ΣΕ ΑΝΑΣΤΟΛΗ' : kind === 'paused' ? 'ΠΑΥΣΗ' : kind === 'overdue' ? 'ΕΚΠΡΟΘΕΣΜΟ' : 'ΠΡΟΓΡΑΜΜΑΤΙΣΜΕΝΟ';
  return (
    <Pressable style={({ pressed }) => [styles.scheduleCard, pressed && { opacity: 0.78 }]} onPress={onPress}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{schedule.field?.name ?? 'Χωρίς χωράφι'}</Text>
        <Text style={[styles.scheduleStatus, kind === 'overdue' ? { color: Colors.danger } : kind === 'held' ? { color: Colors.warning } : null]}>{status}</Text>
      </View>
      <Text style={styles.cardMeta}>{schedule.station?.name ?? 'Άγνωστος σταθμός'} · {formatDateTime(schedule.scheduled_at)}</Text>
      <Text style={styles.scheduleDuration}>Διάρκεια: {formatDuration(schedule.remaining_duration_seconds ?? schedule.planned_duration_seconds)}</Text>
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

  const summary = dashboard.summary;
  const noFarmRecords = dashboard.fields.length === 0 && dashboard.stations.length === 0;
  const showDashboardData = !error || Boolean(lastUpdated);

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
          <Text style={styles.farmName}>{activeFarm?.name ?? 'Εκμετάλλευση'}</Text>
          <View style={styles.summaryRow}>
            <View style={styles.summaryPill}><Text style={styles.summaryValue}>{summary.fieldCount}</Text><Text style={styles.summaryLabel}>Χωράφια</Text></View>
            <View style={styles.summaryPill}><Text style={styles.summaryValue}>{summary.stationCount}</Text><Text style={styles.summaryLabel}>Σταθμοί</Text></View>
            <View style={styles.summaryPill}><Text style={styles.summaryValue}>{summary.openAlertCount}</Text><Text style={styles.summaryLabel}>Ανοιχτές ειδοποιήσεις</Text></View>
          </View>
          {lastUpdated ? <Text style={styles.lastUpdated}>Τελευταία ανάκτηση: {lastUpdated.toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', hour12: false })} · Σύρε προς τα κάτω για ανανέωση</Text> : null}
        </View>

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
          <Section title="Προγράμματα μετά την προγραμματισμένη ώρα" count={dashboard.overdueSchedules.length}>
            {dashboard.overdueSchedules.map(schedule => <ScheduleCard key={schedule.id} schedule={schedule} kind="overdue" onPress={() => router.push(`/field/${schedule.field_id}`)} />)}
          </Section>
        ) : null}

        {showDashboardData && dashboard.heldSchedules.length ? (
          <Section title="Προγράμματα σε αναστολή" count={dashboard.heldSchedules.length}>
            {dashboard.heldSchedules.map(schedule => <ScheduleCard key={schedule.id} schedule={schedule} kind="held" onPress={() => router.push(`/field/${schedule.field_id}`)} />)}
          </Section>
        ) : null}

        {showDashboardData && dashboard.pausedSchedules.length ? (
          <Section title="Προγράμματα σε παύση" count={dashboard.pausedSchedules.length}>
            {dashboard.pausedSchedules.map(schedule => <ScheduleCard key={schedule.id} schedule={schedule} kind="paused" onPress={() => router.push(`/field/${schedule.field_id}`)} />)}
          </Section>
        ) : null}

        {showDashboardData ? (
          <Section title={`Επόμενα προγράμματα · ${preferences.schedule_window_hours} ώρες`} count={dashboard.upcomingSchedules.length}>
            {dashboard.upcomingSchedules.length
              ? dashboard.upcomingSchedules.map(schedule => <ScheduleCard key={schedule.id} schedule={schedule} kind="upcoming" onPress={() => router.push(`/field/${schedule.field_id}`)} />)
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
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  muted: { color: Colors.subtle, fontSize: 12 },
  header: { marginTop: 8, marginBottom: 16 },
  greeting: { fontSize: 25, fontWeight: '800', color: Colors.text },
  farmName: { color: Colors.subtle, fontSize: 14, marginTop: 3 },
  summaryRow: { flexDirection: 'row', backgroundColor: Colors.white, borderRadius: 14, paddingVertical: 13, paddingHorizontal: 8, marginTop: 16, justifyContent: 'space-around', shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 8, elevation: 2 },
  summaryPill: { flex: 1, alignItems: 'center', paddingHorizontal: 4 },
  summaryValue: { color: Colors.text, fontSize: 26, fontWeight: '700' },
  summaryLabel: { color: Colors.subtle, fontSize: 12, marginTop: 2, textAlign: 'center' },
  lastUpdated: { color: Colors.subtle, fontSize: 10, marginTop: 9, marginLeft: 2 },
  weatherCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 16, shadowColor: Colors.pastelGreen, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.01, shadowRadius: 8, elevation: 1 },
  weatherMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  weatherInfo: { flex: 1 },
  weatherTemp: { color: Colors.text, fontSize: 24, fontWeight: '800' },
  weatherSub: { color: Colors.subtle, fontSize: 12, marginTop: 3 },
  rainBadge: { backgroundColor: Colors.info + '18', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6 },
  rainBadgeText: { color: Colors.info, fontSize: 12, fontWeight: '700' },
  weatherWarnings: { borderTopWidth: 1, borderTopColor: Colors.background, marginTop: 12, paddingTop: 10, gap: 6 },
  weatherWarning: { fontSize: 12, lineHeight: 18 },
  section: { marginBottom: 19 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 9 },
  sectionTitle: { color: Colors.text, fontSize: 15, fontWeight: '800' },
  sectionCount: { color: Colors.subtle, fontSize: 11, fontWeight: '700', backgroundColor: Colors.white, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  emptyCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.01, shadowRadius: 8, elevation: 1 },
  emptyText: { color: Colors.subtle, fontSize: 12, lineHeight: 18 },
  alertCard: { backgroundColor: Colors.white, borderRadius: 6, borderLeftWidth: 6, padding: 12, marginBottom: 8, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.01, shadowRadius: 8, elevation: 1 },
  alertTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  alertTitle: { flex: 1, color: Colors.text, fontSize: 14, fontWeight: '800' },
  alertSeverity: { fontSize: 9, fontWeight: '900' },
  alertSummary: { color: Colors.text, fontSize: 12, lineHeight: 18, marginTop: 5 },
  alertAckRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: Colors.background, marginTop: 9, paddingTop: 8 },
  alertAckButton: { paddingVertical: 5, paddingHorizontal: 2 },
  alertAckText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  alertAcknowledged: { color: Colors.success, fontSize: 10, fontWeight: '700', flex: 1 },
  alertResolveButton: { paddingVertical: 5, paddingHorizontal: 2 },
  alertResolveText: { color: Colors.danger, fontSize: 11, fontWeight: '800' },
  stationCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 8, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.01, shadowRadius: 8, elevation: 1 },
  fieldCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 12, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 8, elevation: 2 },
  fieldCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 12 },
  fieldTitleBlock: { flex: 1 },
  fieldCrop: { color: Colors.subtle, fontSize: 13, marginTop: 2 },
  fieldInfoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  fieldInfoPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: Colors.background, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4 },
  fieldInfoPillText: { color: Colors.text, fontSize: 12, fontWeight: '500' },
  fieldFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: Colors.background, paddingTop: 10 },
  fieldStatusText: { flex: 1, fontSize: 12, fontWeight: '600' },
  irrigationPill: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 7, flexShrink: 1 },
  irrigationPillText: { fontSize: 11, fontWeight: '700', textAlign: 'center' },
  fieldPills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  fieldMetaPill: { color: Colors.subtle, fontSize: 9, fontWeight: '700', backgroundColor: Colors.background, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { flex: 1, color: Colors.text, fontSize: 14, fontWeight: '800' },
  linkText: { color: Colors.primary, fontSize: 11, fontWeight: '700' },
  operationStatus: { color: Colors.text, fontSize: 12, fontWeight: '700', marginTop: 8, lineHeight: 17 },
  cardMeta: { color: Colors.subtle, fontSize: 11, lineHeight: 16, marginTop: 5 },
  stationDivider: { height: 1, backgroundColor: Colors.background, marginTop: 10, marginBottom: 5 },
  scheduleCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 8, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.01, shadowRadius: 8, elevation: 1 },
  scheduleStatus: { color: Colors.primary, fontSize: 9, fontWeight: '900' },
  scheduleDuration: { color: Colors.text, fontSize: 12, fontWeight: '700', marginTop: 6 },
  recentCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 8, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.01, shadowRadius: 8, elevation: 1 },
  errorCard: { backgroundColor: Colors.danger + '12', borderColor: Colors.danger + '55', borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 16 },
  errorTitle: { color: Colors.danger, fontWeight: '800', fontSize: 13 },
  errorText: { color: Colors.text, fontSize: 12, marginTop: 5 },
  retryButton: { alignSelf: 'flex-start', backgroundColor: Colors.primary, borderRadius: 9, paddingHorizontal: 13, paddingVertical: 8, marginTop: 10 },
  retryText: { color: Colors.white, fontWeight: '700', fontSize: 12 },
  emptyFarm: { backgroundColor: Colors.white, borderRadius: 14, padding: 18, alignItems: 'center', marginTop: 4 },
  emptyFarmIcon: { fontSize: 28 },
  emptyFarmTitle: { color: Colors.text, fontSize: 16, fontWeight: '800', marginTop: 8, marginBottom: 5 },
  safetyNote: { color: Colors.subtle, fontSize: 10, lineHeight: 15, marginTop: 8, textAlign: 'center' },
});
