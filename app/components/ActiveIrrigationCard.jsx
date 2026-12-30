import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    : '—';
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours ? `${hours}ω ${String(minutes).padStart(2, '0')}λ` : `${minutes}λ`;
}

export default function ActiveIrrigationCard({ operation, status, demoSimulation = false, fieldName, stationName, now = Date.now(), onManage }) {
  if (!operation) return null;

  const confirmed = status === 'start_confirmed_recent';
  const starting = status === 'starting';
  const stopping = status === 'stop_pending';
  const uncertain = !confirmed && !starting && !stopping;
  const startedAt = operation.started_at ?? operation.created_at;
  const startedMs = Date.parse(startedAt);
  const deadlineMs = Date.parse(operation.stop_deadline_at);
  const elapsedSeconds = Number.isFinite(startedMs) ? Math.max(0, Math.floor((now - startedMs) / 1000)) : null;
  const plannedSeconds = Number.isFinite(startedMs) && Number.isFinite(deadlineMs) && deadlineMs > startedMs
    ? Math.floor((deadlineMs - startedMs) / 1000)
    : Number(operation.requested_duration_seconds) > 0 ? Number(operation.requested_duration_seconds) : null;
  const remainingSeconds = Number.isFinite(deadlineMs)
    ? Math.max(0, Math.ceil((deadlineMs - now) / 1000))
    : plannedSeconds !== null && elapsedSeconds !== null ? Math.max(0, plannedSeconds - elapsedSeconds) : null;
  const progress = plannedSeconds && elapsedSeconds !== null
    ? Math.max(0, Math.min(100, (elapsedSeconds / plannedSeconds) * 100))
    : null;
  const simulatedRunning = demoSimulation && status === 'demo_running';
  const running = confirmed || simulatedRunning;
  const statusLabel = running ? 'Ποτίζει' : starting ? 'Εκκίνηση' : stopping ? 'Διακοπή σε εξέλιξη' : 'Έλεγχος κατάστασης';
  const statusColor = running ? Colors.accent : Colors.warning;

  return (
    <View style={[styles.card, uncertain && styles.uncertainCard]}>
      <View style={styles.header}>
        <View style={[styles.liveDot, { backgroundColor: statusColor }]} />
        <View style={styles.headerCopy}>
          <Text style={styles.title}>Τρέχουσα άρδευση</Text>
          <Text style={styles.subtitle}>{fieldName || 'Χωράφι'} · {stationName || 'Σταθμός'}</Text>
        </View>
        <View style={styles.status}>
          {running ? <ActivityIndicator size={12} color={Colors.accent} /> : null}
          <Text style={[styles.statusText, { color: statusColor }]}>{statusLabel}</Text>
        </View>
      </View>

      <View style={styles.metrics}>
        <View style={styles.metric}>
          <Text style={styles.metricLabel}>Έναρξη</Text>
          <Text style={styles.metricValue}>{formatDateTime(startedAt)}</Text>
        </View>
        <View style={styles.metric}>
          <Text style={styles.metricLabel}>Διάρκεια μέχρι τώρα</Text>
          <Text style={styles.metricValue}>{elapsedSeconds === null ? '—' : formatDuration(elapsedSeconds)}</Text>
        </View>
        <View style={styles.metric}>
          <Text style={styles.metricLabel}>Προγραμματισμένη λήξη</Text>
          <Text style={styles.metricValue}>{formatDateTime(operation.stop_deadline_at)}</Text>
        </View>
      </View>

      {progress !== null ? (
        <View style={styles.progressSection}>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress}%` }]} />
          </View>
          <View style={styles.progressFooter}>
            <Text style={styles.progressLabel}>{Math.round(progress)}% του προγραμματισμένου χρόνου</Text>
            <Text style={styles.progressLabel}>{remainingSeconds === null ? '' : `Απομένουν ${formatDuration(remainingSeconds)}`}</Text>
          </View>
        </View>
      ) : <Text style={styles.note}>Δεν υπάρχει διαθέσιμο χρονικό όριο για υπολογισμό προόδου.</Text>}

      <Text style={styles.note}>
        {demoSimulation
          ? 'Η λειτουργία εμφανίζεται στην προσομοιωμένη εκμετάλλευση· δεν αποτελεί ανεξάρτητη επιβεβαίωση φυσικής ροής νερού.'
          : confirmed
            ? 'Υπάρχει πρόσφατο στοιχείο επιβεβαίωσης έναρξης. Δεν αποτελεί συνεχή μέτρηση ροής νερού.'
            : 'Η φυσική λειτουργία δεν εμφανίζεται ως επιβεβαιωμένη. Ελέγξτε την κατάσταση πριν από οποιαδήποτε ενέργεια.'}
      </Text>

      <Pressable onPress={onManage} accessibilityRole="button" style={({ pressed }) => [styles.manageButton, pressed && styles.pressed]}>
        <Text style={styles.manageText}>Διαχείριση άρδευσης ›</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: Colors.card, borderRadius: 14, padding: 15, marginBottom: 14, borderWidth: 1, borderColor: '#b8dfc4' },
  uncertainCard: { backgroundColor: '#fff5e5', borderColor: '#f0d39a' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  liveDot: { width: 9, height: 9, borderRadius: 5 },
  headerCopy: { flex: 1 },
  title: { color: Colors.text, fontSize: 15, fontWeight: '900' },
  subtitle: { color: Colors.subtle, fontSize: 11, marginTop: 2 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  confirmedDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: Colors.primary },
  statusText: { fontSize: 11, fontWeight: '900' },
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
  manageButton: { alignSelf: 'flex-start', marginTop: 11, paddingVertical: 5, paddingRight: 8 },
  manageText: { color: Colors.primary, fontSize: 12, fontWeight: '900' },
  pressed: { opacity: 0.72 },
});
