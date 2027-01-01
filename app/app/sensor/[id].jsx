import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../../constants/colors';
import { getMeasurementLabel } from '../../components/TelemetryGrid';
import { useFarm } from '../../context/FarmContext';
import { getFarmReadModel, getSensorReadingHistoryBetween } from '../../lib/farmApi';

const PERIODS = [
  { key: '24h', label: '24 ώρες', hours: 24 },
  { key: '7d', label: '7 ημέρες', hours: 24 * 7 },
  { key: '30d', label: '30 ημέρες', hours: 24 * 30 },
  { key: '90d', label: '90 ημέρες', hours: 24 * 90 },
];

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatAxisTime(value, period) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  if (period === '24h') return date.toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (period === '7d') return date.toLocaleDateString('el-GR', { weekday: 'short', day: 'numeric' });
  return date.toLocaleDateString('el-GR', { day: 'numeric', month: 'short' });
}

function freshnessLabel(value) {
  return ({
    fresh: 'Πρόσφατη ένδειξη',
    stale: 'Παλιότερη ένδειξη',
    missing: 'Δεν υπάρχει ένδειξη',
    suspect: 'Ένδειξη με επιφύλαξη',
    unknown: 'Άγνωστη επικαιρότητα',
    clock_skew: 'Ασυμφωνία ώρας συσκευής',
  })[value] ?? 'Άγνωστη κατάσταση';
}

function Panel({ title, children }) {
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>{title}</Text>
      {children}
    </View>
  );
}

function SensorChart({ readings, unit, period, width, selectedId, onSelect }) {
  const valid = readings.filter(item => item.quality !== 'invalid' && item.value != null && Number.isFinite(Number(item.value)) && Number.isFinite(Date.parse(item.recorded_at)));
  if (!valid.length) return <Text style={styles.muted}>Δεν υπάρχουν έγκυρες αριθμητικές μετρήσεις σε αυτή την περίοδο.</Text>;

  const values = valid.map(item => Number(item.value));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || Math.max(Math.abs(max) * 0.05, 1);
  const plotWidth = Math.max(220, width);
  const plotHeight = 142;
  const left = 4;
  const top = 8;
  const points = valid.map(reading => ({
    reading,
    x: left + ((Date.parse(reading.recorded_at) - Date.parse(valid[0].recorded_at)) / Math.max(1, Date.parse(valid[valid.length - 1].recorded_at) - Date.parse(valid[0].recorded_at))) * (plotWidth - 12),
    y: top + ((max - Number(reading.value)) / span) * (plotHeight - 22),
  }));
  const displayPoints = points.length > 120
    ? Array.from({ length: 120 }, (_, index) => points[Math.round(index * (points.length - 1) / 119)])
    : points;
  const selected = valid.find(item => item.id === selectedId) ?? valid[valid.length - 1];
  const selectedIndex = valid.findIndex(item => item.id === selected.id);
  const selectedPoint = points[selectedIndex];
  const labels = [0, 1, 2, 3].map(index => {
    const timestamp = Date.parse(valid[0].recorded_at) + (Date.parse(valid[valid.length - 1].recorded_at) - Date.parse(valid[0].recorded_at)) * index / 3;
    return formatAxisTime(timestamp, period);
  });

  return (
    <View>
      <View style={styles.chartValueRow}>
        <Text style={styles.chartBound}>{max.toFixed(1)} {unit ?? ''}</Text>
        <Text style={styles.chartBound}>{min.toFixed(1)} {unit ?? ''}</Text>
      </View>
      <View style={[styles.chartPlot, { width: plotWidth, height: plotHeight }]}>
        {[0, 1, 2].map(index => <View key={index} style={[styles.chartGridLine, { top: 8 + index * (plotHeight - 22) / 2 }]} />)}
        {displayPoints.slice(1).map((point, index) => {
          const previous = displayPoints[index];
          const dx = point.x - previous.x;
          const dy = point.y - previous.y;
          const length = Math.sqrt(dx * dx + dy * dy);
          return <View key={point.reading.id} style={[styles.chartSegment, {
            width: length,
            left: (point.x + previous.x - length) / 2,
            top: (point.y + previous.y) / 2 - 1,
            transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
          }]} />;
        })}
        {displayPoints.map(point => (
          <Pressable
            key={point.reading.id}
            onPress={() => onSelect(point.reading.id)}
            hitSlop={5}
            style={[styles.chartPointHit, { left: point.x - 6, top: point.y - 6 }]}
            accessibilityRole="button"
            accessibilityLabel={`${point.reading.value} ${unit ?? ''} · ${formatTime(point.reading.recorded_at)}`}
          >
            <View style={[styles.chartPoint, point.reading.quality === 'suspect' && styles.chartPointSuspect, selected.id === point.reading.id && styles.chartPointSelected]} />
          </Pressable>
        ))}
        {selectedPoint ? <View pointerEvents="none" style={[styles.chartSelectionLine, { left: selectedPoint.x, top: 8, height: plotHeight - 22 }]} /> : null}
      </View>
      <View style={styles.axisLabels}>
        {labels.map((label, index) => <Text key={index} style={[styles.axisLabel, index === 0 && styles.axisFirst, index === 3 && styles.axisLast]}>{label}</Text>)}
      </View>
      <View style={styles.chartSelected}>
        <Text style={styles.chartSelectedValue}>{selected.value} {unit ?? ''}</Text>
        <Text style={styles.muted}>{formatTime(selected.recorded_at)} · {selected.quality || 'Ποιότητα άγνωστη'}</Text>
      </View>
      <Text style={styles.chartFoot}>{valid.length} μετρήσεις · από {formatTime(valid[0].recorded_at)} έως {formatTime(valid[valid.length - 1].recorded_at)}</Text>
    </View>
  );
}

export default function SensorDetailScreen() {
  const { id } = useLocalSearchParams();
  const sensorId = Array.isArray(id) ? id[0] : id;
  const { activeFarm, loading: farmLoading } = useFarm();
  const farmId = activeFarm?.id ?? null;
  const { width: screenWidth } = useWindowDimensions();
  const [sensor, setSensor] = useState(null);
  const [field, setField] = useState(null);
  const [station, setStation] = useState(null);
  const [readings, setReadings] = useState([]);
  const [period, setPeriod] = useState('24h');
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!farmId || !sensorId) {
      setSensor(null);
      setReadings([]);
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const [model, history] = await Promise.all([
        getFarmReadModel(farmId),
        getSensorReadingHistoryBetween(farmId, sensorId, new Date(Date.now() - PERIODS.find(item => item.key === period).hours * 60 * 60 * 1000).toISOString(), new Date().toISOString()),
      ]);
      const fieldMatch = model.fields.find(item => item.sensors.some(entry => entry.id === sensorId)) ?? null;
      const stationMatch = model.stations.find(item => item.sensors.some(entry => entry.id === sensorId)) ?? null;
      const found = fieldMatch?.sensors.find(entry => entry.id === sensorId)
        ?? stationMatch?.sensors.find(entry => entry.id === sensorId)
        ?? null;
      setSensor(found);
      setField(fieldMatch);
      setStation(stationMatch);
      setReadings(history);
      setSelectedId(history[history.length - 1]?.id ?? null);
    } catch (loadError) {
      setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση των στοιχείων αισθητήρα.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [farmId, sensorId, period]);

  useFocusEffect(useCallback(() => {
    setLoading(true);
    load();
  }, [load]));

  const latest = useMemo(() => readings.length ? readings[readings.length - 1] : sensor?.latestReading ?? null, [readings, sensor]);
  const average = useMemo(() => {
    const values = readings.filter(item => item.quality === 'valid' && Number.isFinite(Number(item.value))).map(item => Number(item.value));
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  }, [readings]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
  };

  if (farmLoading || loading) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.muted}>Φόρτωση αισθητήρα…</Text>
    </View></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}>
        <Text style={styles.eyebrow}>ΑΙΣΘΗΤΗΡΑΣ</Text>
        <Text style={styles.title}>{sensor ? getMeasurementLabel(sensor.measurement_type) : 'Στοιχεία αισθητήρα'}</Text>
        <Text style={styles.subtitle}>{[sensor?.code, activeFarm?.name].filter(Boolean).join(' · ') || 'Δεν έχει επιλεγεί εκμετάλλευση'}</Text>
        {activeFarm?.name?.startsWith('DEMO ·') ? (
          <View style={styles.demoNotice}>
            <Text style={styles.demoTitle}>ΜΟΝΟ ΕΚΠΑΙΔΕΥΤΙΚΑ ΔΕΔΟΜΕΝΑ</Text>
            <Text style={styles.demoText}>Η demo εκμετάλλευση δεν περιέχει κατασκευασμένες μετρήσεις. Κάθε ένδειξη προέρχεται από τον πίνακα καταγραφών αισθητήρων.</Text>
          </View>
        ) : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {!sensor ? (
          <Panel title="Ο αισθητήρας δεν είναι διαθέσιμος">
            <Text style={styles.body}>Ο αισθητήρας δεν είναι ενεργός ή δεν ανήκει στην εκμετάλλευση.</Text>
          </Panel>
        ) : (
          <>
            <Panel title="Τρέχουσα ένδειξη">
              <View style={styles.currentRow}>
                <Text style={styles.currentValue}>{latest ? `${latest.value} ${sensor.unit ?? ''}`.trim() : '—'}</Text>
                <Text style={[styles.status, sensor.freshness === 'fresh' ? styles.good : styles.warning]}>{freshnessLabel(sensor.freshness)}</Text>
              </View>
              <Text style={styles.muted}>Καταγραφή: {formatTime(latest?.recorded_at)}</Text>
              <Text style={styles.muted}>Λήψη: {formatTime(latest?.received_at)}</Text>
              {latest?.quality && latest.quality !== 'valid' ? <Text style={styles.warning}>Ποιότητα ένδειξης: {latest.quality}</Text> : null}
            </Panel>
            <Panel title="Ιστορικό μετρήσεων">
              <View style={styles.periodRow}>
                {PERIODS.map(item => (
                  <Pressable key={item.key} onPress={() => { setPeriod(item.key); setLoading(true); }} style={[styles.periodButton, period === item.key && styles.periodButtonActive]} accessibilityRole="button" accessibilityState={{ selected: period === item.key }}>
                    <Text style={[styles.periodText, period === item.key && styles.periodTextActive]}>{item.label}</Text>
                  </Pressable>
                ))}
              </View>
              {average !== null ? <Text style={styles.muted}>Μέσος όρος έγκυρων μετρήσεων: {average.toFixed(2)} {sensor.unit ?? ''}</Text> : null}
              {readings.length
                ? <SensorChart readings={readings} unit={sensor.unit} period={period} width={screenWidth - 64} selectedId={selectedId} onSelect={setSelectedId} />
                : <Text style={styles.muted}>Δεν έχουν καταγραφεί μετρήσεις σε αυτή την περίοδο.</Text>}
            </Panel>
            <Panel title="Εγκατάσταση">
              <Text style={styles.body}>Μέτρηση: {getMeasurementLabel(sensor.measurement_type)}</Text>
              <Text style={styles.body}>Μονάδα: {sensor.unit || 'Δεν έχει οριστεί'}</Text>
              <Text style={styles.body}>Θέση: {sensor.placement || 'Δεν έχει οριστεί'}</Text>
              <Text style={styles.body}>Κωδικός: {sensor.code || 'Δεν έχει οριστεί'}</Text>
              <Text style={styles.body}>Χωράφι: {field?.name || 'Δεν έχει συνδεθεί με χωράφι'}</Text>
              <Text style={styles.body}>Πομόνα: {station?.name || 'Δεν έχει προσδιοριστεί'}</Text>
              <Text style={styles.body}>Κωδικός συσκευής: {sensor.device_id}</Text>
              <Text style={styles.muted}>Οι εγγραφές περιγράφουν τη δηλωμένη εγκατάσταση και δεν αποδεικνύουν ότι ο αισθητήρας είναι φυσικά εγκατεστημένος ή επικοινωνεί αυτή τη στιγμή.</Text>
            </Panel>
          </>
        )}
        <Text style={styles.footer}>Τραβήξτε προς τα κάτω για ανανέωση. Οι μετρήσεις είναι ιστορικές εγγραφές· η επικαιρότητά τους αξιολογείται ξεχωριστά και οι παλιές ενδείξεις δεν παρουσιάζονται ως τρέχουσες.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  eyebrow: { color: Colors.primary, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: Colors.text, fontSize: 26, fontWeight: '800', marginTop: 4 },
  subtitle: { color: Colors.subtle, marginTop: 4, marginBottom: 16 },
  demoNotice: { backgroundColor: '#fff7e6', borderColor: '#e7c98b', borderWidth: 1, borderRadius: 10, padding: 11, marginBottom: 12 },
  demoTitle: { color: '#76551b', fontSize: 12, fontWeight: '800', marginBottom: 4 },
  demoText: { color: '#76551b', fontSize: 11, lineHeight: 16 },
  panel: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 12 },
  panelTitle: { color: Colors.text, fontSize: 14, fontWeight: '800', marginBottom: 10 },
  currentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  currentValue: { color: Colors.text, fontSize: 30, fontWeight: '800' },
  status: { fontSize: 12, fontWeight: '700' },
  body: { color: Colors.text, fontSize: 13, marginBottom: 7 },
  muted: { color: Colors.subtle, fontSize: 12, marginTop: 4, lineHeight: 17 },
  periodRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  periodButton: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9, backgroundColor: Colors.background },
  periodButtonActive: { backgroundColor: Colors.primary },
  periodText: { color: Colors.subtle, fontSize: 11, fontWeight: '700' },
  periodTextActive: { color: Colors.white },
  chartValueRow: { flexDirection: 'row', justifyContent: 'space-between', height: 20 },
  chartBound: { color: Colors.subtle, fontSize: 10 },
  chartPlot: { position: 'relative', marginTop: 4, overflow: 'hidden' },
  chartGridLine: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: Colors.background },
  chartSegment: { position: 'absolute', height: 2, backgroundColor: Colors.primary, borderRadius: 2 },
  chartPointHit: { position: 'absolute', width: 12, height: 12, alignItems: 'center', justifyContent: 'center' },
  chartPoint: { width: 6, height: 6, borderRadius: 3, backgroundColor: Colors.primary, borderWidth: 1, borderColor: Colors.white },
  chartPointSuspect: { backgroundColor: Colors.warning },
  chartPointSelected: { width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: Colors.primary, backgroundColor: Colors.white },
  chartSelectionLine: { position: 'absolute', width: 1, backgroundColor: Colors.primary, opacity: 0.3 },
  axisLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 5 },
  axisLabel: { color: Colors.subtle, fontSize: 9, flex: 1, textAlign: 'center' },
  axisFirst: { textAlign: 'left' },
  axisLast: { textAlign: 'right' },
  chartSelected: { marginTop: 12, padding: 10, borderRadius: 10, backgroundColor: Colors.background },
  chartSelectedValue: { color: Colors.text, fontSize: 17, fontWeight: '800' },
  chartFoot: { color: Colors.subtle, fontSize: 10, marginTop: 8 },
  good: { color: Colors.success },
  warning: { color: Colors.warning },
  error: { color: Colors.danger, marginBottom: 12 },
  footer: { color: Colors.subtle, fontSize: 11, lineHeight: 16, marginTop: 4 },
});
