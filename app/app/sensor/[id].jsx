import { useCallback, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import BottomSheet, { BottomSheetBackdrop, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Colors } from '../../constants/colors';
import { getMeasurementLabel } from '../../components/TelemetryGrid';
import { useFarm } from '../../context/FarmContext';
import { getFarmReadModel, getSensorReadingHistoryBetween } from '../../lib/farmApi';
import WindDirectionIndicator, { getWindDirection, isWindDirectionType } from '../../components/WindDirectionIndicator';

const PERIODS = [
  { key: '1h', label: '1 ώρα', hours: 1 },
  { key: '5h', label: '5 ώρες', hours: 5 },
  { key: '12h', label: '12 ώρες', hours: 12 },
  { key: '1d', label: '1 ημέρα', hours: 24 },
  { key: '1w', label: '1 εβδομάδα', hours: 168 },
  { key: '1m', label: '1 μήνας', hours: 720 },
  { key: 'custom', label: 'Επιλογή περιόδου' },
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
  const [directionReadings, setDirectionReadings] = useState([]);
  const [period, setPeriod] = useState('1d');
  const [customFrom, setCustomFrom] = useState(() => new Date(Date.now() - 7 * 86400000));
  const [customTo, setCustomTo] = useState(() => new Date());
  const [datePickerTarget, setDatePickerTarget] = useState(null);
  const periodSheetRef = useRef(null);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!farmId || !sensorId) { setSensor(null); setReadings([]); setDirectionReadings([]); setLoading(false); return; }
    setError(null);
    try {
      const model = await getFarmReadModel(farmId);
      const fieldMatch = model.fields.find(item => item.sensors.some(entry => entry.id === sensorId)) ?? null;
      const stationMatch = model.stations.find(item => item.sensors.some(entry => entry.id === sensorId)) ?? null;
      const found = fieldMatch?.sensors.find(entry => entry.id === sensorId) ?? stationMatch?.sensors.find(entry => entry.id === sensorId) ?? null;
      const siblings = [...(fieldMatch?.sensors ?? []), ...(stationMatch?.sensors ?? [])];
      const directionSensor = ['wind', 'wind_speed', 'wind_speed_kmh'].includes(found?.measurement_type) ? siblings.find(item => isWindDirectionType(item.measurement_type)) : null;
      const now = new Date();
      const from = period === 'custom' ? new Date(customFrom.getFullYear(), customFrom.getMonth(), customFrom.getDate()) : new Date(now.getTime() - (PERIODS.find(item => item.key === period)?.hours ?? 24) * 3600000);
      const to = period === 'custom' ? new Date(customTo.getFullYear(), customTo.getMonth(), customTo.getDate(), 23, 59, 59, 999) : now;
      if (from > to) throw new Error('Η ημερομηνία έναρξης πρέπει να προηγείται της λήξης.');
      const [history, directionHistory] = await Promise.all([
        getSensorReadingHistoryBetween(farmId, sensorId, from.toISOString(), to.toISOString()),
        directionSensor ? getSensorReadingHistoryBetween(farmId, directionSensor.id, from.toISOString(), to.toISOString()) : Promise.resolve([]),
      ]);
      setSensor(found); setField(fieldMatch); setStation(stationMatch);
      setReadings(history); setDirectionReadings(directionHistory);
      setSelectedId(history[history.length - 1]?.id ?? null);
    } catch (loadError) { setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση των στοιχείων αισθητήρα.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, [farmId, sensorId, period, customFrom, customTo]);

  useFocusEffect(useCallback(() => {
    setLoading(true);
    load();
  }, [load]));

  const latest = useMemo(() => readings.length ? readings[readings.length - 1] : sensor?.latestReading ?? null, [readings, sensor]);
  const isDirectionSensor = isWindDirectionType(sensor?.measurement_type);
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
                {isDirectionSensor && latest ? <WindDirectionIndicator value={latest.value} size={30} /> : <Text style={styles.currentValue}>{latest ? `${latest.value} ${sensor.unit ?? ''}`.trim() : '—'}</Text>}
                <Text style={[styles.status, sensor.freshness === 'fresh' ? styles.good : styles.warning]}>{freshnessLabel(sensor.freshness)}</Text>
              </View>
              <Text style={styles.muted}>Καταγραφή: {formatTime(latest?.recorded_at)}</Text>
              <Text style={styles.muted}>Λήψη: {formatTime(latest?.received_at)}</Text>
              {latest?.quality && latest.quality !== 'valid' ? <Text style={styles.warning}>Ποιότητα ένδειξης: {latest.quality}</Text> : null}
            </Panel>
            <Panel title="Ιστορικό μετρήσεων">
  <Pressable onPress={() => periodSheetRef.current?.snapToIndex(0)} style={styles.periodSummary} accessibilityRole="button">
    <View><Text style={styles.periodSummaryLabel}>Χρονικό διάστημα</Text><Text style={styles.periodSummaryValue}>{period === 'custom' ? 'Προσαρμοσμένο διάστημα' : PERIODS.find(item => item.key === period)?.label}</Text></View>
    <Text style={styles.periodSummaryAction}>Αλλαγή ›</Text>
  </Pressable>
  {average !== null && !isDirectionSensor ? <Text style={styles.muted}>Μέσος όρος έγκυρων μετρήσεων: {average.toFixed(2)} {sensor.unit ?? ''}</Text> : null}
  {readings.length ? <SensorChart readings={readings} directionReadings={directionReadings} unit={sensor.unit} period={period} width={screenWidth - 64} selectedId={selectedId} onSelect={setSelectedId} directionMode={isDirectionSensor} /> : <Text style={styles.muted}>Δεν έχουν καταγραφεί μετρήσεις σε αυτή την περίοδο.</Text>}
</Panel>
            <Panel title="Εγκατάσταση">
  <InfoRow label="Μέτρηση" value={getMeasurementLabel(sensor.measurement_type)} />
  <InfoRow label="Μονάδα" value={sensor.unit || 'Δεν έχει οριστεί'} />
  <InfoRow label="Θέση" value={sensor.placement || 'Δεν έχει οριστεί'} />
  <InfoRow label="Κωδικός αισθητήρα" value={sensor.code || 'Δεν έχει οριστεί'} />
  <InfoRow label="Χωράφι" value={field?.name || 'Δεν έχει συνδεθεί με χωράφι'} />
  <InfoRow label="Πομόνα" value={station?.name || 'Δεν έχει προσδιοριστεί'} />
  <InfoRow label="Κωδικός συσκευής" value={sensor.device_id || '—'} />
  <Text style={styles.muted}>Τα στοιχεία περιγράφουν τη δηλωμένη εγκατάσταση· δεν αποδεικνύουν από μόνα τους φυσική εγκατάσταση ή τρέχουσα επικοινωνία.</Text>
</Panel>
          </>
        )}
        <Text style={styles.footer}>Τραβήξτε προς τα κάτω για ανανέωση. Οι μετρήσεις είναι ιστορικές εγγραφές· η επικαιρότητά τους αξιολογείται ξεχωριστά και οι παλιές ενδείξεις δεν παρουσιάζονται ως τρέχουσες.</Text>
      </ScrollView>
      <BottomSheet ref={periodSheetRef} index={-1} snapPoints={['62%', '82%']} enablePanDownToClose
        backdropComponent={props => <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />}
        backgroundStyle={styles.sheetBackground} handleIndicatorStyle={styles.sheetHandle}>
        <BottomSheetScrollView contentContainerStyle={styles.sheetContent}>
          <Text style={styles.sheetTitle}>Χρονικό διάστημα</Text>
          <Text style={styles.sheetSubtitle}>Επιλέξτε έτοιμη περίοδο ή ορίστε δικό σας διάστημα.</Text>
          <View style={styles.periodOptions}>
            {PERIODS.filter(item => item.key !== 'custom').map(item => <Pressable key={item.key} onPress={() => { setPeriod(item.key); setLoading(true); periodSheetRef.current?.close(); }} style={[styles.periodOption, period === item.key && styles.periodOptionSelected]}>
              <Text style={[styles.periodOptionText, period === item.key && styles.periodOptionTextSelected]}>{item.label}</Text>{period === item.key ? <Text style={styles.periodCheck}>✓</Text> : null}
            </Pressable>)}
          </View>
          <View style={styles.customPeriod}>
            <Text style={styles.customTitle}>Προσαρμοσμένο διάστημα</Text>
            <View style={styles.customDateRow}>
              <Pressable style={styles.customDateButton} onPress={() => setDatePickerTarget('from')}><Text style={styles.customDateLabel}>ΑΠΟ</Text><Text style={styles.customDateValue}>{customFrom.toLocaleDateString('el-GR')}</Text></Pressable>
              <Pressable style={styles.customDateButton} onPress={() => setDatePickerTarget('to')}><Text style={styles.customDateLabel}>ΕΩΣ</Text><Text style={styles.customDateValue}>{customTo.toLocaleDateString('el-GR')}</Text></Pressable>
            </View>
            {datePickerTarget ? <DateTimePicker value={datePickerTarget === 'from' ? customFrom : customTo} mode="date" display="default" maximumDate={datePickerTarget === 'from' ? customTo : undefined} minimumDate={datePickerTarget === 'to' ? customFrom : undefined} onChange={(event, selectedDate) => { if (event.type === 'set' && selectedDate) { if (datePickerTarget === 'from') setCustomFrom(selectedDate); else setCustomTo(selectedDate); } setDatePickerTarget(null); }} /> : null}
            <Pressable style={styles.applyPeriodButton} onPress={() => { setPeriod('custom'); setLoading(true); periodSheetRef.current?.close(); }}><Text style={styles.applyPeriodText}>Εφαρμογή περιόδου</Text></Pressable>
          </View>
        </BottomSheetScrollView>
      </BottomSheet>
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
  periodSummary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: Colors.background, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, marginBottom: 12 },
  periodSummaryLabel: { color: Colors.subtle, fontSize: 10 }, periodSummaryValue: { color: Colors.text, fontSize: 13, fontWeight: '800', marginTop: 3 }, periodSummaryAction: { color: Colors.primary, fontSize: 12, fontWeight: '800' },
  periodOptions: { gap: 7, marginTop: 16 }, periodOption: { minHeight: 43, borderRadius: 10, backgroundColor: Colors.background, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  periodOptionSelected: { backgroundColor: '#e4f1e8' }, periodOptionText: { color: Colors.text, fontSize: 13, fontWeight: '600' }, periodOptionTextSelected: { color: Colors.primary, fontWeight: '800' }, periodCheck: { color: Colors.primary, fontSize: 16, fontWeight: '800' },
  sheetBackground: { backgroundColor: Colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20 }, sheetHandle: { backgroundColor: '#b8c5bd', width: 42 }, sheetContent: { paddingHorizontal: 20, paddingBottom: 32 },
  sheetTitle: { color: Colors.text, fontSize: 20, fontWeight: '800', marginTop: 6 }, sheetSubtitle: { color: Colors.subtle, fontSize: 12, lineHeight: 17, marginTop: 5 },
  customPeriod: { marginTop: 20, paddingTop: 16, borderTopWidth: 1, borderTopColor: Colors.background }, customTitle: { color: Colors.text, fontSize: 13, fontWeight: '800', marginBottom: 10 },
  customDateRow: { flexDirection: 'row', gap: 10 }, customDateButton: { flex: 1, backgroundColor: Colors.background, borderRadius: 10, padding: 11, gap: 5 },
  customDateLabel: { color: Colors.subtle, fontSize: 9, fontWeight: '800' }, customDateValue: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  applyPeriodButton: { backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 12 }, applyPeriodText: { color: Colors.white, fontSize: 13, fontWeight: '800' },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 14, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: Colors.background },
  infoLabel: { color: Colors.subtle, fontSize: 12, flex: 1 }, infoValue: { color: Colors.text, fontSize: 12, fontWeight: '700', flex: 1.2, textAlign: 'right' },
  directionNote: { color: Colors.subtle, fontSize: 10, marginTop: 8 },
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
