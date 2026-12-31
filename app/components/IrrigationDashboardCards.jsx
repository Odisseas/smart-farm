import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';
import { getStationOperationLabel } from '../lib/farmDashboard.mjs';
import StatusPill from './StatusPill';
import TabIcon from './TabIcon';
import { Icons } from '../constants/icons';

const dateTime = value => !value || !Number.isFinite(Date.parse(value)) ? '—' : new Date(value).toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const duration = seconds => {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  return hours ? hours + 'ω ' + (minutes % 60) + 'λ' : minutes + 'λ';
};
const HOLD_REASON_LABELS = {
  missed_window: 'Παραλείφθηκε το χρονικό παράθυρο', station_busy: 'Η πομόνα εξυπηρετεί άλλη λειτουργία',
  attachment_snapshot_changed: 'Οι συνδέσεις βανών έχουν αλλάξει', operator_acknowledgement_missing: 'Δεν υπάρχει επιβεβαίωση προετοιμασίας',
  power_unavailable: 'Η τροφοδοσία δεν είναι διαθέσιμη', power_report_stale: 'Η αναφορά τροφοδοσίας έχει παλιώσει',
  safety_profile_missing: 'Δεν έχει οριστεί προφίλ ασφαλείας', telemetry_stale: 'Η τηλεμετρία έχει παλιώσει',
  device_unhealthy: 'Η συσκευή αναφέρει πρόβλημα', actuator_unknown: 'Η κατάσταση ενεργοποιητή είναι άγνωστη',
  controller_unavailable: 'Ο ελεγκτής δεν είναι διαθέσιμος', schedule_conflict: 'Υπάρχει σύγκρουση προγράμματος',
  station_schedule_overlap: 'Υπάρχει επικάλυψη προγραμμάτων στην πομόνα',
};
const holdReasonLabel = value => HOLD_REASON_LABELS[value] ?? 'Απαιτείται έλεγχος προγράμματος';

export function ActiveOperationCard({ station, field, operation: operationOverride = null, status: statusOverride = null, simulated = false, onFieldPress, onIrrigationPress }) {
  const operation = operationOverride ?? station?.operation?.record;
  const status = statusOverride ?? station?.operation?.status;
  if (!operation) return null;
  const confirmedRunning = status === 'start_confirmed_recent' || simulated;
  const uncertain = ['starting', 'start_evidence_stale', 'state_uncertain', 'uncertain', 'stop_pending', 'interrupted'].includes(status);
  const color = confirmedRunning ? Colors.accent : uncertain ? Colors.warning : Colors.subtle;
  const compactStatus = confirmedRunning ? 'Ποτίζει' : status === 'starting' ? 'Εκκίνηση'
    : status === 'stop_pending' ? 'Διακοπή'
      : ['start_evidence_stale', 'state_uncertain', 'uncertain'].includes(status) ? 'Αβέβαιο'
        : status === 'interrupted' ? 'Διακόπηκε' : getStationOperationLabel(status);
  return <View style={[styles.irrigatingCard, uncertain ? styles.irrigatingUncertain : styles.irrigatingConfirmed]}>
    <View style={styles.irrigatingHeader}>
      <View style={[styles.liveDot, { backgroundColor: color }]} />
      <Text style={styles.irrigatingStation}>{station?.name ?? 'Πομόνα μη διαθέσιμη'}</Text>
      <Pressable accessibilityRole="button" hitSlop={8} onPress={onIrrigationPress} style={({ pressed }) => [styles.irrigatingTime, { opacity: pressed ? 0.72 : 1 }]}>
        <StatusPill label={compactStatus} tone={confirmedRunning ? 'good' : uncertain ? 'warning' : 'neutral'} active={confirmedRunning} inverted={confirmedRunning} />
      </Pressable>
    </View>
    <Pressable accessibilityRole="button" onPress={onFieldPress} style={({ pressed }) => [styles.irrigatingCardBody, pressed && { opacity: 0.78 }]}>
      <View style={styles.irrigatingField}>
        <TabIcon icon={Icons.downRight} size={14} />
        <Text style={styles.irrigatingFieldName}>{field?.name ?? 'Το χωράφι δεν προσδιορίστηκε'}</Text>
        {field?.crop_type ? <Text style={styles.irrigatingCrop}>{field.crop_type}</Text> : null}
      </View>
      <View style={styles.irrigatingFooter}>
        <Text style={styles.irrigatingFooterText}>{operation.started_at ? 'Καταγραφή: ' + dateTime(operation.started_at) : 'Αίτημα: ' + dateTime(operation.created_at)}</Text>
        <Text style={styles.irrigatingFooterText}>{operation.stop_deadline_at ? 'Όριο διακοπής: ' + dateTime(operation.stop_deadline_at) : 'Χωρίς όριο διακοπής'}</Text>
      </View>
      <Text style={styles.operationEvidence}>{operation.start_received_at ? 'Λήψη στοιχείου έναρξης: ' + dateTime(operation.start_received_at) : 'Δεν υπάρχει στοιχείο επιβεβαίωσης έναρξης.'} Η καταχώριση δεν αποτελεί από μόνη της απόδειξη ροής νερού.</Text>
    </Pressable>
  </View>;
}

export function ScheduleCard({ schedule, kind, onPress, onIrrigationPress }) {
  if (kind === 'upcoming') return <Pressable style={({ pressed }) => [styles.upcomingRow, pressed && { opacity: 0.72 }]} onPress={onPress}>
    <View style={styles.upcomingLeft}><Text style={styles.upcomingStation}>{schedule.station?.name ?? 'Άγνωστος σταθμός'}</Text><Text style={styles.upcomingField}>{schedule.field?.name ?? 'Χωρίς χωράφι'}</Text></View>
    <View style={styles.upcomingRight}><Text style={styles.upcomingTime}>{dateTime(schedule.scheduled_at)}</Text><Text style={styles.upcomingDuration}>{duration(schedule.planned_duration_seconds)} · έως {dateTime(schedule.scheduled_end_at)}</Text></View>
  </Pressable>;
  if (kind === 'paused') return <View style={styles.pausedCard}>
    <View style={styles.pausedHeader}>
      <Text style={styles.pausedStation}>{schedule.station?.name ?? 'Άγνωστος σταθμός'}</Text>
      <Pressable accessibilityRole="button" hitSlop={8} onPress={onIrrigationPress ?? onPress} style={({ pressed }) => [styles.pausedBadge, { opacity: pressed ? 0.72 : 1 }]}><Text style={styles.pausedBadgeText}>Παύση</Text></Pressable>
    </View>
    <Pressable onPress={onPress} style={({ pressed }) => [pressed && { opacity: 0.78 }]}>
      <Text style={styles.pausedField}>{schedule.field?.name ?? 'Χωρίς χωράφι'}</Text>
      <View style={styles.pausedFooter}><Text style={styles.pausedRemaining}>Απομένουν: {duration(schedule.remaining_duration_seconds ?? schedule.planned_duration_seconds)}</Text><Text style={styles.pausedTime}>Ενημέρωση: {dateTime(schedule.updated_at ?? schedule.paused_at)}</Text></View>
    </Pressable>
  </View>;
  const status = kind === 'held' ? 'ΣΕ ΑΝΑΣΤΟΛΗ' : 'ΕΚΠΡΟΘΕΣΜΟ';
  return <Pressable style={({ pressed }) => [styles.scheduleCard, pressed && { opacity: 0.78 }]} onPress={onPress}>
    <View style={styles.scheduleMainRow}>
      <View style={styles.scheduleCopy}><Text style={styles.cardTitle}>{schedule.field?.name ?? 'Χωρίς χωράφι'}</Text><Text style={styles.cardMeta}>{schedule.station?.name ?? 'Άγνωστος σταθμός'}</Text></View>
      <View style={styles.scheduleTimeColumn}><Text style={styles.scheduleTimeText}>{dateTime(schedule.scheduled_at)}</Text><Text style={styles.scheduleDuration}>{duration(schedule.planned_duration_seconds)}</Text></View>
    </View>
    <Text style={[styles.scheduleStatus, { color: kind === 'overdue' ? Colors.danger : Colors.warning }]}>{status}</Text>
    {schedule.resolvedAlert ? <View style={styles.scheduleResolutionNote}><Text style={styles.scheduleResolutionTitle}>Η ειδοποίηση έκλεισε, αλλά το πρόγραμμα παραμένει εκκρεμές.</Text><Text style={styles.scheduleResolutionMeta}>Επίλυση ειδοποίησης: {dateTime(schedule.resolvedAlert.resolved_at)}{schedule.resolvedAlert.resolved_reason ? ' · ' + schedule.resolvedAlert.resolved_reason : ''}</Text></View> : null}
    {schedule.hold_reason ? <Text style={styles.cardMeta}>Αιτία αναστολής: {holdReasonLabel(schedule.hold_reason)}</Text> : null}
  </Pressable>;
}

const styles = StyleSheet.create({
  irrigatingCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 8, borderWidth: 1, borderColor: '#e3e9e5', shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.02, shadowRadius: 8, elevation: 1 },
  irrigatingUncertain: { backgroundColor: '#fff7e8', borderColor: '#f1dfb8' }, irrigatingConfirmed: { backgroundColor: Colors.white, borderColor: '#e3e9e5' },
  irrigatingHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }, liveDot: { width: 8, height: 8, borderRadius: 4 },
  irrigatingStation: { flex: 1, color: Colors.text, fontSize: 15, fontWeight: '700' }, irrigatingTime: { alignSelf: 'flex-start', maxWidth: '52%' },
  irrigatingCardBody: { marginHorizontal: -2 }, irrigatingField: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 10, paddingHorizontal: 4 },
  irrigatingFieldName: { color: Colors.subtle, fontSize: 13, fontWeight: '600' }, irrigatingCrop: { color: Colors.light, fontSize: 10 },
  irrigatingFooter: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: Colors.accent + '25', paddingTop: 9 },
  irrigatingFooterText: { flex: 1, color: Colors.subtle, fontSize: 10 }, operationEvidence: { color: Colors.subtle, fontSize: 10, lineHeight: 15, marginTop: 8 },
  upcomingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14 }, upcomingLeft: { flex: 1 },
  upcomingStation: { color: Colors.text, fontSize: 14, fontWeight: '600' }, upcomingField: { color: Colors.subtle, fontSize: 12, marginTop: 2 },
  upcomingRight: { alignItems: 'flex-end', maxWidth: '54%' }, upcomingTime: { color: Colors.purple, backgroundColor: Colors.purple + '20', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3, fontSize: 12, fontWeight: '700' },
  upcomingDuration: { color: Colors.subtle, fontSize: 10, marginTop: 4, textAlign: 'right' },
  pausedCard: { backgroundColor: Colors.white, borderRadius: 10, padding: 16, marginBottom: 8, shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.02, shadowRadius: 8, elevation: 1 },
  pausedHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }, pausedStation: { color: Colors.text, fontSize: 15, fontWeight: '700' },
  pausedBadge: { backgroundColor: '#F59E0B22', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4 }, pausedBadgeText: { color: '#F59E0B', fontSize: 12, fontWeight: '700' },
  pausedField: { color: Colors.subtle, fontSize: 13, marginBottom: 10 }, pausedFooter: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: Colors.background, paddingTop: 10 },
  pausedRemaining: { color: '#F59E0B', fontSize: 12, fontWeight: '600', flex: 1 }, pausedTime: { color: Colors.subtle, fontSize: 10, textAlign: 'right' },
  scheduleCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 10, borderWidth: 1, borderColor: '#f0f1f2', shadowColor: '#193d30', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.035, shadowRadius: 7, elevation: 1 },
  scheduleMainRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, scheduleCopy: { flex: 1 }, scheduleTimeColumn: { alignItems: 'flex-end', flexShrink: 0 },
  scheduleTimeText: { color: '#8550c8', fontSize: 13, fontWeight: '800' }, scheduleStatus: { fontSize: 10, fontWeight: '900', marginTop: 10 },
  scheduleResolutionNote: { backgroundColor: '#fff5e8', borderRadius: 9, padding: 10, marginTop: 9 }, scheduleResolutionTitle: { color: '#8a5a18', fontSize: 11, lineHeight: 16, fontWeight: '700' },
  scheduleResolutionMeta: { color: '#8a6c43', fontSize: 10, lineHeight: 15, marginTop: 4 }, scheduleDuration: { color: '#858d90', fontSize: 11, marginTop: 4 },
  cardTitle: { flex: 1, color: Colors.text, fontSize: 14, fontWeight: '700' }, cardMeta: { color: '#858d90', fontSize: 12, lineHeight: 17, marginTop: 5 },
});


const formatRelativeStart = (value, now) => {
  const minutes = Math.max(0, Math.ceil((Date.parse(value) - now) / 60000));
  if (minutes < 60) return 'Σε ' + minutes + 'λ';
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? 'Σε ' + hours + 'ω ' + remainder + 'λ' : 'Σε ' + hours + 'ω';
};

export function IrrigationOperationCard({
  state = 'idle', status, operation, schedule, fieldName, stationName, now = Date.now(), simulated = false,
  onPress, onInstantPress, actionLabel, message, disabled = false,
}) {
  const confirmed = status === 'start_confirmed_recent' || simulated;
  const activeLabel = confirmed ? 'Ποτίζει'
    : status === 'starting' ? 'Εκκίνηση'
      : status === 'stop_pending' ? 'Διακοπή'
        : status === 'interrupted' ? 'Διακόπηκε' : 'Έλεγχος';
  const scheduledAt = schedule?.scheduled_at;
  const startedAt = operation?.started_at ?? operation?.created_at;
  const startedMs = Date.parse(startedAt);
  const deadline = Date.parse(operation?.stop_deadline_at);
  const elapsedSeconds = Number.isFinite(startedMs) ? Math.max(0, Math.floor((now - startedMs) / 1000)) : null;
  const plannedSeconds = Number.isFinite(startedMs) && Number.isFinite(deadline) && deadline > startedMs
    ? Math.floor((deadline - startedMs) / 1000)
    : Number(operation?.requested_duration_seconds) > 0 ? Number(operation.requested_duration_seconds) : null;
  const remainingSeconds = Number.isFinite(deadline)
    ? Math.max(0, Math.ceil((deadline - now) / 1000))
    : plannedSeconds !== null && elapsedSeconds !== null ? Math.max(0, plannedSeconds - elapsedSeconds) : null;
  const progress = plannedSeconds && elapsedSeconds !== null
    ? Math.max(0, Math.min(100, (elapsedSeconds / plannedSeconds) * 100)) : null;
  const remaining = remainingSeconds !== null ? duration(remainingSeconds) : null;
  const scheduleDuration = schedule?.planned_duration_seconds != null
    ? duration(schedule.planned_duration_seconds) : null;
  const hoursUntilSchedule = Number.isFinite(Date.parse(scheduledAt))
    ? (Date.parse(scheduledAt) - now) / 3600000 : null;
  const scheduledPill = hoursUntilSchedule !== null && hoursUntilSchedule <= 6
    ? formatRelativeStart(scheduledAt, now) : 'Προγραμματισμένο';
  const title = state === 'active' ? (confirmed ? 'Άρδευση σε εξέλιξη' : activeLabel)
    : state === 'scheduled' ? 'Επόμενη άρδευση'
      : state === 'paused' ? 'Άρδευση σε παύση'
        : state === 'attention' ? 'Απαιτείται έλεγχος' : 'Άρδευση';
  const subtitle = state === 'active'
    ? [fieldName ? 'Χωράφι: ' + fieldName : null, remaining ? 'Απομένουν ' + remaining : null, Number.isFinite(deadline) ? 'Λήξη ' + dateTime(operation.stop_deadline_at) : null].filter(Boolean).join(' · ') || 'Η λειτουργία είναι καταχωρισμένη'
    : state === 'scheduled'
      ? [dateTime(scheduledAt), scheduleDuration ? 'Διάρκεια ' + scheduleDuration : null, fieldName ? 'Χωράφι: ' + fieldName : null].filter(Boolean).join(' · ')
      : state === 'paused'
        ? [schedule?.remaining_duration_seconds != null ? 'Απομένουν ' + duration(schedule.remaining_duration_seconds) : null, fieldName].filter(Boolean).join(' · ')
        : state === 'attention'
          ? message || 'Η λειτουργία ή το πρόγραμμα χρειάζεται έλεγχο.'
          : message || 'Δεν υπάρχει ενεργό πότισμα';
  const pill = state === 'active' ? activeLabel
    : state === 'scheduled' ? scheduledPill
      : state === 'paused' ? 'Παύση'
        : state === 'attention' ? (status === 'held' ? 'Σε αναστολή' : status === 'overdue' ? 'Εκπρόθεσμο' : 'Έλεγχος')
          : null;
  const tone = state === 'active' && confirmed ? 'active'
    : state === 'scheduled' ? 'scheduled'
      : state === 'paused' || state === 'attention' || (state === 'active' && !confirmed) ? 'warning' : 'idle';
  const buttonText = actionLabel || (state === 'idle' ? 'Άρδευση' : state === 'paused' ? 'Συνέχεια' : state === 'attention' ? 'Έλεγχος' : 'Διαχείριση');
  const pillTone = state === 'scheduled' ? 'scheduled' : tone;

  if (state === 'active') {
    const starting = status === 'starting';
    const stopping = status === 'stop_pending';
    const statusLabel = confirmed ? 'Ποτίζει' : starting ? 'Εκκίνηση' : stopping ? 'Διακοπή σε εξέλιξη' : activeLabel;
    return (
      <View style={[operationCardStyles.card, operationCardStyles.activeCard, !confirmed && operationCardStyles.warning]}>
        <View style={operationCardStyles.activeHeader}>
          <View style={[operationCardStyles.liveDot, { backgroundColor: confirmed ? Colors.accent : Colors.warning }]} />
          <View style={operationCardStyles.activeHeaderCopy}>
            <Text style={operationCardStyles.activeTitle}>Ενεργό πότισμα</Text>
            <Text style={operationCardStyles.activeSubtitle}>{fieldName || 'Χωράφι'}{stationName ? ' · ' + stationName : ''}</Text>
          </View>
          <View style={operationCardStyles.activeStatus}>
            {confirmed ? <ActivityIndicator size={12} color={Colors.accent} /> : null}
            <Text style={[operationCardStyles.activeStatusText, { color: confirmed ? Colors.accent : Colors.warning }]}>{statusLabel}</Text>
          </View>
        </View>
        <View style={operationCardStyles.metrics}>
          <View style={operationCardStyles.metric}>
            <Text style={operationCardStyles.metricLabel}>Έναρξη</Text>
            <Text style={operationCardStyles.metricValue}>{dateTime(startedAt)}</Text>
          </View>
          <View style={operationCardStyles.metric}>
            <Text style={operationCardStyles.metricLabel}>Μέχρι τώρα</Text>
            <Text style={operationCardStyles.metricValue}>{elapsedSeconds === null ? '—' : duration(elapsedSeconds)}</Text>
          </View>
          <View style={operationCardStyles.metric}>
            <Text style={operationCardStyles.metricLabel}>Λήξη</Text>
            <Text style={operationCardStyles.metricValue}>{dateTime(operation?.stop_deadline_at)}</Text>
          </View>
        </View>
        {progress !== null ? (
          <View style={operationCardStyles.progressSection}>
            <View style={operationCardStyles.progressTrack}>
              <View style={[operationCardStyles.progressFill, { width: progress + '%' }]} />
            </View>
            <View style={operationCardStyles.progressFooter}>
              <Text style={operationCardStyles.progressLabel}>{Math.round(progress)}% της συνολικής διάρκειας</Text>
              <Text style={operationCardStyles.progressLabel}>{remainingSeconds === null ? '' : 'Απομένουν ' + duration(remainingSeconds)}</Text>
            </View>
          </View>
        ) : <Text style={operationCardStyles.note}>Δεν υπάρχει διαθέσιμο χρονικό όριο για υπολογισμό προόδου.</Text>}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Διαχείριση άρδευσης"
          disabled={disabled || !onPress}
          onPress={onPress}
          style={({ pressed }) => [operationCardStyles.manageAction, (disabled || !onPress) && operationCardStyles.actionDisabled, pressed && operationCardStyles.pressed]}
        >
          <Text style={operationCardStyles.manageActionText}>Διαχείριση άρδευσης ›</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[operationCardStyles.card, operationCardStyles[tone]]}>
      <View style={operationCardStyles.copy}>
        <View style={operationCardStyles.titleRow}>
          <Text style={operationCardStyles.title}>{title}</Text>
          {pill ? <View style={[operationCardStyles.pill, operationCardStyles[pillTone + 'Pill']]}>
            <Text style={[operationCardStyles.pillText, operationCardStyles[pillTone + 'PillText']]}>{pill}</Text>
          </View> : null}
        </View>
        <Text style={operationCardStyles.subtitle}>{subtitle}</Text>
      </View>
      <View style={operationCardStyles.actionGroup}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={buttonText + ' για την άρδευση'}
          disabled={disabled || !onPress}
          onPress={onPress}
          style={({ pressed }) => [operationCardStyles.action, (disabled || !onPress) && operationCardStyles.actionDisabled, pressed && operationCardStyles.pressed]}
        >
          <Text style={operationCardStyles.actionText}>{buttonText} ›</Text>
        </Pressable>
        {state === 'scheduled' && onInstantPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Άμεσο πότισμα"
            disabled={disabled}
            onPress={onInstantPress}
            style={({ pressed }) => [operationCardStyles.instantAction, disabled && operationCardStyles.actionDisabled, pressed && operationCardStyles.pressed]}
          >
            <Text style={operationCardStyles.instantActionText}>Άμεσο πότισμα ›</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const operationCardStyles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: Colors.white, borderRadius: 14, paddingHorizontal: 15, paddingVertical: 13, marginBottom: 14, borderWidth: 1, borderColor: '#e7ece8', shadowColor: Colors.text, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.035, shadowRadius: 7, elevation: 1 },
  activeCard: { flexDirection: 'column', alignItems: 'stretch', padding: 15, backgroundColor: '#edf7ef', borderColor: '#b8dfc4' },
  activeHeader: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  liveDot: { width: 9, height: 9, borderRadius: 5 },
  activeHeaderCopy: { flex: 1, minWidth: 0 },
  activeTitle: { color: Colors.text, fontSize: 15, fontWeight: '900' },
  activeSubtitle: { color: Colors.subtle, fontSize: 11, marginTop: 2 },
  activeStatus: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  activeStatusText: { fontSize: 11, fontWeight: '900' },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 15 },
  metric: { flexGrow: 1, flexBasis: '28%' },
  metricLabel: { color: Colors.subtle, fontSize: 10, fontWeight: '700' },
  metricValue: { color: Colors.text, fontSize: 11, fontWeight: '800', marginTop: 4 },
  progressSection: { marginTop: 14 },
  progressTrack: { height: 7, borderRadius: 5, backgroundColor: 'rgba(45,106,79,0.16)', overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 5, backgroundColor: Colors.primary },
  progressFooter: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: 5, marginTop: 5 },
  progressLabel: { color: Colors.text, fontSize: 10, fontWeight: '700' },
  note: { color: Colors.subtle, fontSize: 10, lineHeight: 15, marginTop: 10 },
  manageAction: { alignSelf: 'flex-start', marginTop: 11, paddingVertical: 5, paddingRight: 8 },
  manageActionText: { color: Colors.primary, fontSize: 12, fontWeight: '900' },
  idle: { backgroundColor: Colors.white, borderColor: '#e7ece8' },
  active: { backgroundColor: '#edf7ef', borderColor: '#d8eadc' },
  scheduled: { backgroundColor: '#f3eef9', borderColor: '#e6dcf2' },
  warning: { backgroundColor: '#fff7e9', borderColor: '#f0e0bd' },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 },
  title: { color: Colors.text, fontSize: 14, fontWeight: '800', flexShrink: 1 },
  subtitle: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  pill: { borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3 },
  activePill: { backgroundColor: '#d8eddd' },
  scheduledPill: { backgroundColor: '#e6daf3' },
  warningPill: { backgroundColor: '#f8e9c9' },
  idlePill: { backgroundColor: '#edf0ef' },
  pillText: { fontSize: 10, fontWeight: '800' },
  activePillText: { color: '#28633a' },
  scheduledPillText: { color: '#70528f' },
  warningPillText: { color: '#8a5a18' },
  idlePillText: { color: Colors.subtle },
  actionGroup: { alignItems: 'flex-end', gap: 4 },
  action: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 9, backgroundColor: '#edf0ef' },
  actionText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  instantAction: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 9, backgroundColor: '#edf0ef' },
  instantActionText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  actionDisabled: { opacity: 0.45 },
  pressed: { opacity: 0.72 },
});
