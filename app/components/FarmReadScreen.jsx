import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  RefreshControl,
  ScrollView,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import BottomSheet, { BottomSheetBackdrop, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';
import { Colors } from '../constants/colors';
import { useFarm } from '../context/FarmContext';
import { useAppData } from '../context/AppDataContext';
import { useUserPreferences } from '../context/UserPreferencesContext';
import { getDemoIrrigationSimulations } from '../lib/farmApi';
import StatusPill from './StatusPill';
import { getMeasurementLabel } from './TelemetryGrid';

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

function FieldMetaChip({ icon, value }) {
  return (
    <View style={styles.metaChip}>
      <Feather name={icon} size={12} color={Colors.subtle} />
      <Text style={styles.metaChipText}>{value}</Text>
    </View>
  );
}

function FieldCard({ field, onPress, onLongPress, simulation }) {
  const telemetry = getFieldTelemetry(field);
  const statusPill = getFieldStatusPill(field, simulation);
  const active = statusPill.active;
  const stationName = field.station?.name ?? null;
  const irrigationStatus = field.irrigation?.status;
  const schedule = field.irrigation?.currentSchedule ?? field.irrigation?.nextSchedule ?? null;
  const irrigationDetail = schedule
    ? `${formatTime(schedule.scheduled_at)} · ${formatDuration(schedule.planned_duration_seconds)}`
    : field.irrigation?.operation?.started_at
      ? `Έναρξη ${formatTime(field.irrigation.operation.started_at)}`
      : simulation
        ? `Έναρξη ${formatTime(simulation.started_at)} · λήξη ${formatTime(simulation.planned_end_at)}`
        : null;

  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={420} style={({ pressed }) => [styles.overviewCard, pressed && styles.cardPressed]}>
      <View style={styles.overviewHeader}>
        <View style={styles.overviewTitleBlock}>
          <Text numberOfLines={1} style={styles.overviewTitle}>{field.name}</Text>
          <Text numberOfLines={1} style={styles.overviewSubtitle}>
            {[field.crop_type, field.seed_variety].filter(Boolean).join(' · ') || 'Καλλιέργεια δεν έχει οριστεί'}
          </Text>
        </View>
        <StatusPill label={statusPill.label} tone={statusPill.tone} active={statusPill.active} inverted={active} />
      </View>

      <View style={styles.overviewMetaRow}>
        {field.area_stremma != null ? <FieldMetaChip icon="maximize-2" value={`${field.area_stremma} στρ.`} /> : null}
        {field.irrigation_type ? <FieldMetaChip icon="droplet" value={IRRIGATION_TYPE_LABELS[field.irrigation_type] ?? field.irrigation_type} /> : null}
        <FieldMetaChip icon="zap" value={stationName ?? 'Χωρίς πομόνα'} />
      </View>

      <View style={styles.overviewFooter}>
        <Text numberOfLines={1} style={[styles.footerText, telemetry.tone === 'good' ? styles.good : telemetry.tone === 'warning' ? styles.warning : styles.offlineText]}>
          {telemetry.tone === 'good' ? 'Αισθητήρες: πρόσφατες ενδείξεις' : telemetry.tone === 'warning' ? telemetry.message : telemetry.message}
        </Text>
        <View style={styles.footerReading}>
          <Feather name="clock" size={11} color={Colors.subtle} />
          <Text numberOfLines={1} style={styles.footerText}>{telemetry.lastSeen}</Text>
        </View>
      </View>

      {irrigationStatus && !['idle', 'unassigned', 'junction_missing'].includes(irrigationStatus) && irrigationDetail ? (
        <View style={styles.statusDetail}>
          <Text numberOfLines={1} style={styles.statusDetailText}>
            {['scheduled', 'pending'].includes(irrigationStatus) ? 'Επόμενο πότισμα'
              : irrigationStatus === 'held' ? 'Πρόγραμμα σε αναστολή'
                : irrigationStatus === 'paused' || simulation?.status === 'paused' ? 'Άρδευση σε παύση'
                  : irrigationStatus === 'preparation_due' ? 'Απαιτείται προετοιμασία βανών'
                    : irrigationStatus === 'overdue' ? 'Εκπρόθεσμο πρόγραμμα' : 'Άρδευση σε εξέλιξη'}
            {' · '}{irrigationDetail}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function StationCard({ station, fields, onViewStation, onLongPress }) {
  const status = station.operation?.status ?? 'unknown';
  const active = ['start_confirmed_recent', 'running'].includes(status);
  const attention = ['starting', 'stop_pending', 'state_uncertain', 'uncertain', 'start_evidence_stale', 'interrupted'].includes(status);
  const statusLabels = {
    none: 'Ανενεργή', idle: 'Ανενεργή', running: 'Λειτουργία', start_confirmed_recent: 'Σε λειτουργία',
    starting: 'Εκκίνηση', stop_pending: 'Διακοπή', state_uncertain: 'Αβέβαιη κατάσταση',
    uncertain: 'Αβέβαιη κατάσταση', start_evidence_stale: 'Παλιό στοιχείο', interrupted: 'Διακόπηκε',
    failed: 'Απέτυχε', unknown: 'Άγνωστη κατάσταση',
  };
  const powerFresh = station.power?.freshness === 'fresh';
  const powerAvailable = powerFresh && station.power?.status === 'available';
  const powerUnavailable = powerFresh && station.power?.status === 'unavailable';
  const powerLabel = powerAvailable ? 'Τροφοδοσία διαθέσιμη'
    : powerUnavailable ? 'Χωρίς τροφοδοσία'
      : station.power?.freshness === 'stale' || station.power?.freshness === 'clock_skew' ? 'Παλιότερη αναφορά τροφοδοσίας'
        : 'Τροφοδοσία άγνωστη';

  return (
    <Pressable onPress={onViewStation} onLongPress={onLongPress} delayLongPress={420} style={({ pressed }) => [styles.overviewCard, pressed && styles.cardPressed]}>
      <View style={styles.stationMain}>
        <View style={styles.overviewHeader}>
          <View style={styles.overviewTitleBlock}>
            <Text numberOfLines={1} style={[styles.overviewTitle,]}>{station.name}</Text>
            <Text numberOfLines={1} style={[styles.overviewSubtitle,]}>
              {station.location_notes || (station.power_source ? POWER_SOURCE_LABELS[station.power_source] ?? station.power_source : 'Σταθμός άρδευσης')}
            </Text>
          </View>
          <StatusPill label={statusLabels[status] ?? 'Άγνωστη κατάσταση'} tone={active ? 'good' : attention ? 'warning' : status === 'failed' ? 'danger' : 'neutral'} active={active} inverted={active} />
        </View>
        <View style={styles.overviewMetaRow}>
          <Text style={[styles.metaText, powerUnavailable && styles.warning]}>{powerLabel}</Text>
          {station.power?.receivedAt ? <Text style={[styles.metaText,]}>Ενημέρωση {formatTime(station.power.receivedAt)}</Text> : null}
        </View>
        <View style={styles.stationCounts}>
          {[
            { value: fields.length, label: 'Χωράφια' },
            { value: station.junctions?.length ?? 0, label: 'Βάνες' },
            { value: station.sensors?.length ?? 0, label: 'Αισθητήρες' },
            { value: station.devices?.length ?? 0, label: 'Συσκευές' },
          ].map(item => (
            <View key={item.label} style={styles.stationCount}>
              <Text style={styles.stationCountValue}>{item.value}</Text>
              <Text style={styles.stationCountLabel}>{item.label}</Text>
            </View>
          ))}
        </View>
      </View>
    </Pressable>
  );
}

const QUICK_SENSOR_PRIORITY = {
  wind: 0, wind_speed: 0, wind_speed_kmh: 0,
  temperature: 1, temperature_c: 1, air_temperature_c: 1,
  rain: 2, rainfall: 2, rain_mm: 2,
};

function getQuickSensorPriority(sensor) {
  return QUICK_SENSOR_PRIORITY[sensor.measurement_type] ?? 10;
}

const FIELD_ORGANIZATION_OPTIONS = [
  { key: 'alphabetical', label: 'Αλφαβητικά', description: 'Με βάση το όνομα του χωραφιού', icon: 'list' },
  { key: 'station', label: 'Ανά πομόνα', description: 'Μαζί τα χωράφια κάθε πομόνας', icon: 'zap' },
  { key: 'status', label: 'Ανά κατάσταση άρδευσης', description: 'Ενεργά, σε παύση, προγραμματισμένα και λοιπά', icon: 'activity' },
  { key: 'crop', label: 'Ανά καλλιέργεια', description: 'Ομαδοποίηση ανά είδος καλλιέργειας', icon: 'feather' },
  { key: 'irrigation', label: 'Ανά τρόπο άρδευσης', description: 'Ομαδοποίηση ανά μέθοδο άρδευσης', icon: 'droplet' },
  { key: 'owner', label: 'Ανά ιδιοκτήτη', description: 'Μαζί τα χωράφια κάθε ιδιοκτήτη', icon: 'users' },
  { key: 'declarant', label: 'Ανά δηλούντα στην ΑΑΔΕ', description: 'Μαζί τα χωράφια κάθε δηλούντα', icon: 'file-text' },
];

function OrganizationSheet({ visible, selected, onSelect, onClose }) {
  const sheetRef = useRef(null);
  const snapPoints = useMemo(() => ['78%'], []);
  useEffect(() => {
    if (visible) sheetRef.current?.snapToIndex(0);
    else sheetRef.current?.close();
  }, [visible]);

  const renderBackdrop = useCallback(props => (
    <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />
  ), []);

  return (
    <BottomSheet
      ref={sheetRef}
      index={visible ? 0 : -1}
      snapPoints={snapPoints}
      enablePanDownToClose
      onClose={onClose}
      backdropComponent={renderBackdrop}
      backgroundStyle={styles.quickActionsSheet}
      handleIndicatorStyle={styles.quickActionsHandle}
      enableDynamicSizing={false}
    >
      <View style={styles.organizationSheetContent}>
        <Text style={styles.quickActionsTitle}>Οργάνωση χωραφιών</Text>
        <Text style={styles.organizationSheetSubtitle}>Επίλεξε πώς θέλεις να εμφανίζονται τα χωράφια.</Text>
        <BottomSheetScrollView style={styles.organizationOptionsScroll} contentContainerStyle={styles.organizationOptionsContent} showsVerticalScrollIndicator={false}>
          {FIELD_ORGANIZATION_OPTIONS.map(option => {
            const active = selected === option.key;
            return (
              <Pressable
                key={option.key}
                onPress={() => onSelect(option.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [styles.organizationOption, pressed && styles.quickActionPressed]}
              >
                <View style={styles.quickActionIcon}>
                  <Feather name={option.icon} size={18} color={active ? Colors.primary : Colors.subtle} />
                </View>
                <View style={styles.quickActionCopy}>
                  <Text style={styles.quickActionLabel}>{option.label}</Text>
                  <Text style={styles.quickActionDescription}>{option.description}</Text>
                </View>
                <Feather name={active ? 'check-circle' : 'circle'} size={19} color={active ? Colors.primary : Colors.offline} />
              </Pressable>
            );
          })}
        </BottomSheetScrollView>
      </View>
    </BottomSheet>
  );
}

function FieldGroupHeader({ title, fields, icon }) {
  const count = fields.length;
  const areas = fields
    .filter(field => field.area_stremma != null && field.area_stremma !== '')
    .map(field => Number(field.area_stremma))
    .filter(area => Number.isFinite(area) && area >= 0);
  const missingAreaCount = count - areas.length;
  const totalArea = areas.reduce((sum, area) => sum + area, 0);
  const formattedArea = new Intl.NumberFormat('el-GR', { maximumFractionDigits: 2 }).format(totalArea);

  return (
    <View style={styles.fieldGroupHeader}>
      <View style={styles.fieldGroupTitle}>
        <View style={styles.fieldGroupIcon}>
          <Feather name={icon} size={15} color={Colors.primary} />
        </View>
        <Text numberOfLines={1} style={styles.fieldGroupName}>{title}</Text>
      </View>
      <View style={styles.fieldGroupMetrics}>
        <Text style={styles.fieldGroupCount}>{count} {count === 1 ? 'χωράφι' : 'χωράφια'}</Text>
        <Text style={styles.fieldGroupArea} numberOfLines={1}>
          {areas.length === 0
            ? 'Χωρίς καταχωρισμένη έκταση'
            : missingAreaCount > 0
              ? `${formattedArea} στρ. καταχωρισμένα · ${missingAreaCount} χωρίς έκταση`
              : `${formattedArea} στρ. συνολικά`}
        </Text>
      </View>
    </View>
  );
}

function QuickActionsSheet({ visible, title, summary = null, actions, sensors = [], sensorRoute, onClose }) {
  const sheetRef = useRef(null);
  const snapPoints = useMemo(() => ['68%'], []);
  useEffect(() => {
    if (visible) sheetRef.current?.snapToIndex(0);
    else sheetRef.current?.close();
  }, [visible]);

  const renderBackdrop = useCallback(props => (
    <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />
  ), []);

  return (
    <BottomSheet
      ref={sheetRef}
      index={visible ? 0 : -1}
      snapPoints={snapPoints}
      enablePanDownToClose
      onClose={onClose}
      backdropComponent={renderBackdrop}
      backgroundStyle={styles.quickActionsSheet}
      handleIndicatorStyle={styles.quickActionsHandle}
      enableDynamicSizing={false}
    >
      <View style={styles.quickActionsContent}>
        <Text style={styles.quickActionsTitle}>{title}</Text>
        {summary ? (
          <View style={styles.quickActionsSummary}>
            {summary.items?.map(item => (
              <View key={item.label} style={styles.quickSummaryItem}>
                <Text style={styles.quickSummaryValue} numberOfLines={1}>{item.value}</Text>
                <Text style={styles.quickSummaryLabel} numberOfLines={1}>{item.label}</Text>
              </View>
            ))}
            {summary.status ? (
              <View style={[styles.quickStatusPill, { backgroundColor: (summary.status.tone === 'good' ? Colors.success : summary.status.tone === 'warning' ? Colors.warning : summary.status.tone === 'danger' ? Colors.danger : Colors.subtle) + '18' }]}>
                {summary.status.active
                  ? <ActivityIndicator size={8} color={summary.status.tone === 'good' ? Colors.success : Colors.warning} />
                  : <View style={[styles.quickStatusDot, { backgroundColor: summary.status.tone === 'good' ? Colors.success : summary.status.tone === 'warning' ? Colors.warning : summary.status.tone === 'danger' ? Colors.danger : Colors.subtle }]} />}
                <Text style={[styles.quickStatusText, { color: summary.status.tone === 'good' ? Colors.success : summary.status.tone === 'warning' ? Colors.warning : summary.status.tone === 'danger' ? Colors.danger : Colors.subtle }]} numberOfLines={1}>{summary.status.label}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
        <BottomSheetScrollView style={styles.quickActionsList} showsVerticalScrollIndicator={false}>
        <View style={styles.quickSensorSection}>
          <Text style={styles.quickSensorSectionTitle}>Αισθητήρες</Text>
          {sensors.length ? (
            <View style={styles.quickSensorPreview}>
            {[...sensors].sort((a, b) => getQuickSensorPriority(a) - getQuickSensorPriority(b)).slice(0, 3).map(sensor => {
              const reading = sensor.latestReading;
              const value = reading && reading.value != null ? `${reading.value}${sensor.unit ? ` ${sensor.unit}` : ''}` : '—';
              return (
                <View key={sensor.id} style={styles.quickSensorItem}>
                  <Text numberOfLines={1} style={styles.quickSensorName}>{sensor.measurement_type ? getMeasurementLabel(sensor.measurement_type) : sensor.name || 'Αισθητήρας'}</Text>
                  <Text numberOfLines={1} style={styles.quickSensorValue}>{value}</Text>
                  <Text style={[styles.quickSensorFreshness, sensor.freshness === 'fresh' ? styles.good : styles.warning]}>
                    {sensor.freshness === 'fresh' ? 'Πρόσφατη' : sensor.freshness === 'missing' ? 'Χωρίς ένδειξη' : 'Παλιότερη'}
                  </Text>
                </View>
              );
            })}
            </View>
          ) : (
            <View style={styles.quickSensorEmptyRow}>
              <Feather name="alert-triangle" size={13} color={Colors.warning} />
              <Text style={styles.quickSensorEmpty}>Δεν έχουν συνδεθεί αισθητήρες.</Text>
            </View>
          )}
        </View>
        {sensorRoute ? (
          <Pressable onPress={sensorRoute} accessibilityRole="button" style={({ pressed }) => [styles.quickAction, pressed && styles.quickActionPressed]}>
            <View style={styles.quickActionIcon}><Feather name="activity" size={18} color={Colors.subtle} /></View>
            <View style={styles.quickActionCopy}>
              <Text style={styles.quickActionLabel}>Αισθητήρες</Text>
              <Text style={styles.quickActionDescription}>{sensors.length ? `Προβολή και λεπτομέρειες · ${sensors.length} συνολικά` : 'Προβολή αισθητήρων και ενδείξεων'}</Text>
            </View>
            <Feather name="chevron-right" size={20} color={Colors.primary} />
          </Pressable>
        ) : null}
          {actions.map(action => (
            <Pressable key={action.key} onPress={action.onPress} accessibilityRole="button" style={({ pressed }) => [styles.quickAction, pressed && styles.quickActionPressed]}>
              <View style={styles.quickActionIcon}><Feather name={action.icon ?? 'chevron-right'} size={18} color={Colors.subtle} /></View>
              <View style={styles.quickActionCopy}>
                <Text style={styles.quickActionLabel}>{action.label}</Text>
                {action.description ? <Text style={styles.quickActionDescription}>{action.description}</Text> : null}
              </View>
              <Feather name="chevron-right" size={20} color={Colors.primary} />
            </Pressable>
          ))}
        </BottomSheetScrollView>
      </View>
    </BottomSheet>
  );
}

export default function FarmReadScreen({ mode, recordId = null }) {
  const { activeFarm, loading: farmLoading } = useFarm();
  const { dashboard, loading: dashboardLoading, error: dashboardError, loadAll } = useAppData();
  const { preferences, updatePreference } = useUserPreferences();
  const router = useRouter();
  const [canManageStructure, setCanManageStructure] = useState(false);
  const [canManageSafety, setCanManageSafety] = useState(false);
  const [quickActions, setQuickActions] = useState(null);
  const [organizationVisible, setOrganizationVisible] = useState(false);
  const [organizationMode, setOrganizationMode] = useState('alphabetical');
  const farmId = activeFarm?.id ?? null;

  useEffect(() => {
    const storedMode = preferences?.field_list_organization;
    if (FIELD_ORGANIZATION_OPTIONS.some(option => option.key === storedMode)) {
      setOrganizationMode(storedMode);
    }
  }, [preferences?.field_list_organization]);
  const [demoSimulations, setDemoSimulations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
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

  const loadData = useCallback(async (force = false) => {
    const version = ++requestVersion.current;
    if (!farmId) {
      setDemoSimulations([]);
      setLastLoadedAt(null);
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const [, simulations] = await Promise.all([
        loadAll({ force }),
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

  const displayModel = dashboard?.farmId === farmId ? dashboard : { fields: [], stations: [] };

  const openFieldActions = field => {
    const actions = [
      { key: 'field-details', icon: 'file-text', label: 'Λεπτομέρειες χωραφιού', description: 'Στοιχεία καλλιέργειας και κατάστασης', onPress: () => { setQuickActions(null); router.push(`/field/${field.id}`); } },
    ];
    if (canManageStructure) {
      actions.push(
        { key: 'field-junctions', icon: 'git-branch', label: 'Βάνες', description: 'Διαχείριση συνδέσεων χωραφιού', onPress: () => { setQuickActions(null); router.push(`/structure/link?fieldId=${field.id}`); } },
        { key: 'edit-field', icon: 'edit-3', label: 'Επεξεργασία χωραφιού', description: 'Αλλαγή στοιχείων και καλλιέργειας', onPress: () => { setQuickActions(null); router.push(`/structure/edit?kind=field&id=${field.id}`); } },
      );
    }
    actions.push({ key: 'field-history', icon: 'clock', label: 'Ιστορικό αρδεύσεων', description: 'Προηγούμενες λειτουργίες και καταγραφές', onPress: () => { setQuickActions(null); router.push(`/irrigation-history?fieldId=${field.id}`); } });
    const fieldStatus = getFieldStatusPill(field, simulationForField(field.id));
    Haptics.selectionAsync().catch(() => {});
    setQuickActions({
      title: field.name,
      summary: { items: [
        ...(field.area_stremma != null ? [{ label: 'Έκταση', value: `${field.area_stremma} στρ.` }] : []),
        ...(field.crop_type ? [{ label: 'Καλλιέργεια', value: field.crop_type }] : []),
      ], status: fieldStatus },
      actions, sensors: field.sensors ?? [],
      sensorRoute: () => { setQuickActions(null); router.push(`/sensors/field/${field.id}`); },
    });
  };
  const openStationActions = station => {
    const connectedFields = displayModel.fields.filter(field => field.station_id === station.id);
    const actions = [
      { key: 'station-details', icon: 'file-text', label: 'Λεπτομέρειες πομόνας', description: 'Λειτουργία, τροφοδοσία και εξοπλισμός', onPress: () => { setQuickActions(null); router.push(`/station/${station.id}`); } },
    ];
    if (canManageStructure) {
      actions.push(
        { key: 'station-fields', icon: 'grid', label: 'Χωράφια', description: 'Διαχείριση συνδεδεμένων χωραφιών', onPress: () => { setQuickActions(null); router.push(`/structure/assign?stationId=${station.id}`); } },
        { key: 'station-junctions', icon: 'git-branch', label: 'Βάνες', description: 'Διαχείριση συνδέσεων βανών', onPress: () => { setQuickActions(null); router.push(`/structure/link?stationId=${station.id}`); } },
        { key: 'add-junction', icon: 'plus-circle', label: 'Προσθήκη βάνας', description: 'Καταχώριση νέας χειροκίνητης βάνας', onPress: () => { setQuickActions(null); router.push(`/structure/new?kind=junction&stationId=${station.id}`); } },
        { key: 'edit-station', icon: 'edit-3', label: 'Επεξεργασία πομόνας', description: 'Αλλαγή στοιχείων πομόνας', onPress: () => { setQuickActions(null); router.push(`/structure/edit?kind=station&id=${station.id}`); } },
      );
    }
    if (canManageSafety) actions.push({ key: 'station-safety', icon: 'shield', label: 'Ρυθμίσεις ασφάλειας', description: 'Όρια λειτουργίας και προστασίες', onPress: () => { setQuickActions(null); router.push(`/station-safety/${station.id}`); } });
    actions.push({ key: 'station-history', icon: 'clock', label: 'Ιστορικό αρδεύσεων', description: 'Προηγούμενες λειτουργίες και καταγραφές', onPress: () => { setQuickActions(null); router.push(`/irrigation-history?stationId=${station.id}`); } });
    const operationStatus = station.operation?.status ?? 'unknown';
    const stationStatus = {
      label: ({ none: 'Ανενεργή', idle: 'Ανενεργή', start_confirmed_recent: 'Σε λειτουργία', running: 'Λειτουργία', starting: 'Εκκίνηση', stop_pending: 'Διακοπή', state_uncertain: 'Αβέβαιη κατάσταση', uncertain: 'Αβέβαιη κατάσταση', start_evidence_stale: 'Παλιό στοιχείο', interrupted: 'Διακόπηκε', failed: 'Απέτυχε' })[operationStatus] ?? 'Άγνωστη κατάσταση',
      tone: ['start_confirmed_recent', 'running'].includes(operationStatus) ? 'good' : ['starting', 'stop_pending', 'state_uncertain', 'uncertain', 'start_evidence_stale', 'interrupted'].includes(operationStatus) ? 'warning' : operationStatus === 'failed' ? 'danger' : 'neutral',
    };
    Haptics.selectionAsync().catch(() => {});
    setQuickActions({
      title: station.name,
      summary: { items: [{ label: 'Χωράφια', value: String(connectedFields.length) }, { label: 'Αισθητήρες', value: String(station.sensors?.length ?? 0) }], status: stationStatus },
      actions, sensors: station.sensors ?? [],
      sensorRoute: () => { setQuickActions(null); router.push(`/sensors/station/${station.id}`); },
    });
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData(true);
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
    .filter(item => item.field_id === fieldId && (item.status === 'paused' || (item.status === 'running' && Date.parse(item.planned_end_at) > Date.now())))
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
    if (displayModel.pausedSchedules?.some(item => item.station_id === station.id)
      || demoSimulations.some(item => item.station_id === station.id && item.status === 'paused')) return 1;
    if (status === 'interrupted') return 2;
    if (displayModel.heldSchedules?.some(item => item.station_id === station.id)
      || displayModel.overdueSchedules?.some(item => item.station_id === station.id)) return 3;
    return 5;
  };
  const orderedCollection = [...collection].sort((a, b) => {
    if (mode === 'fields' && organizationMode === 'alphabetical') {
      return String(a.name ?? '').localeCompare(String(b.name ?? ''), 'el');
    }
    const priority = mode === 'fields' ? fieldPriority(a) - fieldPriority(b) : stationPriority(a) - stationPriority(b);
    return priority || String(a.name ?? '').localeCompare(String(b.name ?? ''), 'el');
  });

  const fieldGroups = mode !== 'fields' || organizationMode === 'alphabetical'
    ? [{ key: 'all', title: null, icon: null, fields: orderedCollection }]
    : (() => {
      const groups = new Map();
      const addField = (key, title, icon, field) => {
        if (!groups.has(key)) groups.set(key, { key, title, icon, fields: [] });
        groups.get(key).fields.push(field);
      };

      for (const field of orderedCollection) {
        if (organizationMode === 'station') {
          const station = displayModel.stations.find(item => item.id === field.station_id);
          addField(field.station_id || 'unassigned', station?.name ?? 'Χωρίς πομόνα', 'zap', field);
        } else if (organizationMode === 'status') {
          const status = field.irrigation?.status ?? 'unknown';
          const simulation = simulationForField(field.id);
          const group = simulation?.status === 'running' || ['starting', 'running', 'start_confirmed_recent', 'start_evidence_stale', 'stop_pending', 'cancelling', 'state_uncertain', 'uncertain'].includes(status)
            ? ['Ενεργά', 'activity', 0]
            : simulation?.status === 'paused' || status === 'paused'
              ? ['Σε παύση', 'pause-circle', 1]
              : ['scheduled', 'pending'].includes(status)
                ? ['Προγραμματισμένα', 'calendar', 2]
                : ['held', 'overdue', 'preparation_due', 'interrupted', 'failed'].includes(status)
                  ? ['Χρειάζονται προσοχή', 'alert-triangle', 3]
                  : ['Ανενεργά', 'minus-circle', 4];
          addField(group[0], group[0], group[1], field);
        } else if (organizationMode === 'crop') {
          const crop = field.crop_type?.trim() || 'Χωρίς καλλιέργεια';
          addField(crop, crop, 'feather', field);
        } else if (organizationMode === 'irrigation') {
          const irrigationType = field.irrigation_type;
          const label = irrigationType ? IRRIGATION_TYPE_LABELS[irrigationType] ?? irrigationType : 'Δεν έχει οριστεί';
          addField(label, label, 'droplet', field);
        } else if (organizationMode === 'owner') {
          const ownerName = field.owner_name?.trim();
          const label = ownerName || 'Χωρίς καταχωρισμένο ιδιοκτήτη';
          addField(ownerName || 'unassigned-owner', label, 'users', field);
        } else if (organizationMode === 'declarant') {
          const declarantName = field.declarant_name?.trim();
          const label = declarantName || 'Χωρίς καταχωρισμένο δηλούντα';
          addField(declarantName || 'unassigned-declarant', label, 'file-text', field);
        }
      }

      const result = [...groups.values()];
      if (organizationMode === 'station') {
        result.sort((a, b) => {
          if (a.key === 'unassigned') return 1;
          if (b.key === 'unassigned') return -1;
          return a.title.localeCompare(b.title, 'el');
        });
      } else if (organizationMode === 'status') {
        const order = ['Ενεργά', 'Σε παύση', 'Προγραμματισμένα', 'Χρειάζονται προσοχή', 'Ανενεργά'];
        result.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
      } else {
        result.sort((a, b) => a.title.localeCompare(b.title, 'el'));
      }
      return result.map(group => ({
        ...group,
        fields: group.fields.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'el')),
      }));
    })();

  const selectedOrganization = FIELD_ORGANIZATION_OPTIONS.find(option => option.key === organizationMode) ?? FIELD_ORGANIZATION_OPTIONS[0];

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
        {mode === 'fields' && !recordId && collection.length ? (
          <Pressable
            onPress={() => setOrganizationVisible(true)}
            accessibilityRole="button"
            accessibilityLabel={`Οργάνωση χωραφιών: ${selectedOrganization.label}`}
            style={({ pressed }) => [styles.organizationTrigger, pressed && styles.cardPressed]}
          >
            <View style={styles.organizationTriggerIcon}>
              <Feather name="sliders" size={16} color={Colors.primary} />
            </View>
            <View style={styles.organizationTriggerCopy}>
              <Text style={styles.organizationTriggerEyebrow}>Οργάνωση</Text>
              <Text style={styles.organizationTriggerValue}>{selectedOrganization.label}</Text>
            </View>
            <Feather name="chevron-down" size={19} color={Colors.subtle} />
          </Pressable>
        ) : null}
        {collection.length
          ? (mode === 'fields'
            ? fieldGroups.flatMap(group => [
              ...(group.title ? [<FieldGroupHeader key={`group-${group.key}`} title={group.title} fields={group.fields} icon={group.icon} />] : []),
              ...group.fields.map(field => <FieldCard key={field.id} field={field} simulation={simulationForField(field.id)} onPress={() => router.push(`/field/${field.id}`)} onLongPress={() => openFieldActions(field)} />),
            ])
            : orderedCollection.map(station => <StationCard key={station.id} station={station} fields={displayModel.fields.filter(field => field.station_id === station.id)} onViewStation={() => router.push(`/station/${station.id}`)} onLongPress={() => openStationActions(station)} />))
          : <View style={styles.card}>
            <Text style={styles.cardTitle}>{recordId ? 'Η εγγραφή δεν βρέθηκε' : mode === 'fields' ? 'Δεν υπάρχουν χωράφια ακόμη' : 'Δεν υπάρχουν πομόνες ακόμη'}</Text>
            <Text style={styles.muted}>{recordId ? 'Η εγγραφή δεν είναι διαθέσιμη στην ενεργή εκμετάλλευση.' : mode === 'fields' ? 'Τα χωράφια της ενεργής εκμετάλλευσης θα εμφανιστούν εδώ μόλις καταχωριστούν.' : 'Οι πομόνες της ενεργής εκμετάλλευσης θα εμφανιστούν εδώ μόλις καταχωριστούν.'}</Text>
          </View>}
      </ScrollView>
      <QuickActionsSheet visible={Boolean(quickActions)} title={quickActions?.title ?? ''} summary={quickActions?.summary} actions={quickActions?.actions ?? []} sensors={quickActions?.sensors ?? []} sensorRoute={quickActions?.sensorRoute} onClose={() => setQuickActions(null)} />
      <OrganizationSheet
        visible={organizationVisible}
        selected={organizationMode}
        onClose={() => setOrganizationVisible(false)}
        onSelect={key => {
          setOrganizationMode(key);
          setOrganizationVisible(false);
          updatePreference('field_list_organization', key);
          Haptics.selectionAsync().catch(() => {});
        }}
      />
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
  quickActionsSheet: { backgroundColor: Colors.white, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  quickActionsHandle: { width: 38, height: 4, borderRadius: 2, backgroundColor: Colors.offline },
  quickActionsContent: { flex: 1, paddingHorizontal: 18, paddingBottom: 24 },
  organizationSheetContent: { flex: 1, paddingHorizontal: 18, paddingBottom: 24 },
  organizationOptionsScroll: { flex: 1 },
  organizationOptionsContent: { paddingBottom: 16 },
  organizationSheetSubtitle: { color: Colors.subtle, fontSize: 12, marginTop: -3, marginBottom: 12 },
  organizationOption: { minHeight: 66, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: Colors.background },
  organizationTrigger: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: Colors.white, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 8, marginBottom: 13, shadowColor: Colors.text, shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.045, shadowRadius: 4, elevation: 1 },
  organizationTriggerIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  organizationTriggerCopy: { flex: 1, gap: 1 },
  organizationTriggerEyebrow: { color: Colors.subtle, fontSize: 10 },
  organizationTriggerValue: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  fieldGroupHeader: { minHeight: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 3, marginTop: 7, marginBottom: 7 },
  fieldGroupTitle: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  fieldGroupIcon: { width: 28, height: 28, borderRadius: 9, backgroundColor: Colors.pastelGreen, alignItems: 'center', justifyContent: 'center' },
  fieldGroupName: { flex: 1, color: Colors.text, fontSize: 14, fontWeight: '800' },
  fieldGroupMetrics: { maxWidth: '52%', alignItems: 'flex-end', gap: 2 },
  fieldGroupCount: { color: Colors.subtle, fontSize: 10, fontWeight: '600' },
  fieldGroupArea: { color: Colors.primary, fontSize: 10, fontWeight: '700', textAlign: 'right' },
  quickActionsTitle: { color: Colors.text, fontSize: 17, fontWeight: '800', marginBottom: 8 },
  quickActionsSummary: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 12 },
  quickSummaryItem: { gap: 1 },
  quickSummaryValue: { color: Colors.text, fontSize: 12, fontWeight: '800', maxWidth: 130 },
  quickSummaryLabel: { color: Colors.subtle, fontSize: 9 },
  quickStatusPill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4, maxWidth: 150 },
  quickStatusDot: { width: 5, height: 5, borderRadius: 3 },
  quickStatusText: { fontSize: 9, fontWeight: '800', flexShrink: 1 },
  quickSensorSection: { borderTopWidth: 1, borderTopColor: Colors.background, paddingTop: 10, marginBottom: 5 },
  quickSensorSectionTitle: { color: Colors.text, fontSize: 11, fontWeight: '800', marginBottom: 7 },
  quickSensorEmptyRow: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 5 },
  quickSensorEmpty: { color: Colors.subtle, fontSize: 11 },
  quickActionsList: { flex: 1 },
  quickSensorPreview: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  quickSensorItem: { flex: 1, minWidth: 0, backgroundColor: Colors.background, borderRadius: 10, padding: 9 },
  quickSensorName: { color: Colors.subtle, fontSize: 10, fontWeight: '700' },
  quickSensorValue: { color: Colors.text, fontSize: 15, fontWeight: '800', marginTop: 4 },
  quickSensorFreshness: { fontSize: 9, fontWeight: '700', marginTop: 3 },
  quickAction: { minHeight: 58, flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 12, borderBottomWidth: 1, borderBottomColor: Colors.background },
  quickActionIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  quickActionCopy: { flex: 1, gap: 2 },
  quickActionPressed: { opacity: 0.65 },
  quickActionLabel: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  quickActionDescription: { color: Colors.subtle, fontSize: 10, lineHeight: 14 },
  overviewCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 14, marginBottom: 10, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.055, shadowRadius: 7, elevation: 1 },
  overviewHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  overviewTitleBlock: { flex: 1, minWidth: 0 },
  overviewTitle: { color: Colors.text, fontSize: 16, fontWeight: '700' },
  overviewSubtitle: { color: Colors.subtle, fontSize: 12, marginTop: 3 },
  overviewMetaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6, marginTop: 10 },
  metaChip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', flexShrink: 1, minWidth: 0, gap: 5, backgroundColor: Colors.background, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5 },
  metaChipText: { color: Colors.subtle, fontSize: 11, flexShrink: 1 },
  overviewFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: Colors.background, paddingTop: 8, marginTop: 9 },
  footerReading: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  footerText: { color: Colors.subtle, fontSize: 10, flexShrink: 1 },
  statusDetail: { borderTopWidth: 1, borderTopColor: Colors.background, marginTop: 8, paddingTop: 8 },
  statusDetailText: { color: Colors.primary, fontSize: 11, fontWeight: '600' },
  cardPressed: { opacity: 0.78 },
  stationCounts: { flexDirection: 'row', backgroundColor: Colors.background, borderRadius: 10, marginTop: 10, paddingVertical: 8 },
  stationCount: { flex: 1, alignItems: 'center' },
  stationCountValue: { color: Colors.text, fontSize: 15, fontWeight: '800' },
  stationCountLabel: { color: Colors.subtle, fontSize: 10, marginTop: 2 },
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