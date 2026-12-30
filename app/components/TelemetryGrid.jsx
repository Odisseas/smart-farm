import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';

const MEASUREMENT_LABELS = {
  temperature: 'Θερμοκρασία',
  temperature_c: 'Θερμοκρασία',
  air_temperature_c: 'Θερμοκρασία',
  humidity: 'Υγρασία αέρα',
  humidity_pct: 'Υγρασία αέρα',
  relative_humidity_pct: 'Υγρασία αέρα',
  wind: 'Ταχύτητα ανέμου',
  wind_speed: 'Ταχύτητα ανέμου',
  wind_speed_kmh: 'Ταχύτητα ανέμου',
  water_pressure: 'Πίεση νερού',
  water_pressure_bar: 'Πίεση νερού',
  soil_moisture: 'Υγρασία εδάφους',
  soil_moisture_pct: 'Υγρασία εδάφους',
  rain: 'Βροχή',
  rainfall: 'Βροχόπτωση',
  rain_mm: 'Βροχόπτωση',
  air_pressure: 'Ατμοσφαιρική πίεση',
  pressure_hpa: 'Ατμοσφαιρική πίεση',
};

const FRESHNESS_LABELS = {
  fresh: 'Πρόσφατη ένδειξη',
  stale: 'Παλιότερη ένδειξη',
  suspect: 'Ένδειξη με επιφύλαξη',
  missing: 'Δεν υπάρχει ένδειξη',
  unknown: 'Άγνωστη επικαιρότητα',
  clock_skew: 'Ασυμφωνία ώρας συσκευής',
};

const formatTime = value => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    : '—';
};

export function getMeasurementLabel(value) {
  if (!value) return 'Αισθητήρας';
  return MEASUREMENT_LABELS[value] ?? String(value).replaceAll('_', ' ');
}

function getStatusColor(sensor) {
  if (sensor.latestReading?.quality && sensor.latestReading.quality !== 'valid') return Colors.warning;
  if (sensor.freshness === 'fresh') return Colors.success;
  if (['stale', 'suspect', 'clock_skew'].includes(sensor.freshness)) return Colors.warning;
  if (sensor.freshness === 'missing') return Colors.offline;
  return Colors.subtle;
}

function SensorCard({ sensor, onPress }) {
  const reading = sensor.latestReading;
  const hasValue = reading?.value !== null && reading?.value !== undefined;
  const statusColor = getStatusColor(sensor);
  const title = getMeasurementLabel(sensor.measurement_type);

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.sensorCard, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${hasValue ? `${reading.value} ${sensor.unit ?? ''}` : 'χωρίς ένδειξη'}`}
    >
      <View style={styles.sensorCardHeader}>
        <View style={styles.sensorTitleBlock}>
          <Text style={styles.sensorCardTitle} numberOfLines={2}>{title}</Text>
          {sensor.code ? <Text style={styles.sensorCode}>{sensor.code}</Text> : null}
        </View>
        <View style={[styles.sensorDot, { backgroundColor: statusColor }]} />
      </View>
      <View style={styles.sensorValueRow}>
        <Text style={styles.sensorValue} numberOfLines={1}>{hasValue ? String(reading.value) : '—'}</Text>
        {hasValue && sensor.unit ? <Text style={styles.sensorUnit}>{sensor.unit}</Text> : null}
      </View>
      <Text style={styles.sensorFreshness}>{FRESHNESS_LABELS[sensor.freshness] ?? 'Άγνωστη επικαιρότητα'}</Text>
      <Text style={styles.sensorTimestamp}>{reading ? formatTime(reading.recorded_at) : 'Δεν έχει καταγραφεί μέτρηση'}</Text>
      {sensor.placement ? <Text style={styles.sensorPlacement} numberOfLines={1}>{sensor.placement}</Text> : null}
    </Pressable>
  );
}

export default function TelemetryGrid({ sensors = [], onSensorPress }) {
  return (
    <View style={styles.sensorGrid}>
      {sensors.map(sensor => (
        <SensorCard key={sensor.id} sensor={sensor} onPress={() => onSensorPress?.(sensor)} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  sensorGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12, marginBottom: 4 },
  sensorCard: {
    backgroundColor: Colors.white,
    borderRadius: 12,
    padding: 14,
    width: '48%',
    minHeight: 142,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  sensorCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 7, marginBottom: 8 },
  sensorTitleBlock: { flex: 1 },
  sensorCardTitle: { fontSize: 12, color: Colors.subtle, fontWeight: '600' },
  sensorCode: { fontSize: 9, color: Colors.light, marginTop: 2 },
  sensorDot: { width: 8, height: 8, borderRadius: 4, marginTop: 3 },
  sensorValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  sensorValue: { flexShrink: 1, fontSize: 25, fontWeight: '700', color: Colors.text },
  sensorUnit: { fontSize: 12, color: Colors.subtle },
  sensorFreshness: { fontSize: 10, fontWeight: '600', color: Colors.subtle, marginTop: 5 },
  sensorTimestamp: { fontSize: 9, lineHeight: 13, color: Colors.subtle, marginTop: 3 },
  sensorPlacement: { fontSize: 9, color: Colors.light, marginTop: 3 },
  pressed: { opacity: 0.78 },
});
