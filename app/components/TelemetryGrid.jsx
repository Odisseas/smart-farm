import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';
import WindDirectionIndicator, { getWindDirection, isWindDirectionType } from './WindDirectionIndicator';

const MEASUREMENT_LABELS = {
  temperature: 'Θερμοκρασία',
  temperature_c: 'Θερμοκρασία',
  air_temperature_c: 'Θερμοκρασία',
  humidity: 'Υγρασία αέρα',
  humidity_pct: 'Υγρασία αέρα',
  relative_humidity_pct: 'Υγρασία αέρα',
  wind: 'Άνεμος',
  wind_speed: 'Άνεμος',
  wind_speed_kmh: 'Άνεμος',
  wind_direction: 'Κατεύθυνση ανέμου',
  wind_direction_deg: 'Κατεύθυνση ανέμου',
  wind_bearing: 'Κατεύθυνση ανέμου',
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

function isWindSpeedType(type) { return ['wind', 'wind_speed', 'wind_speed_kmh'].includes(type); }
function toBeaufort(value) {
  const speed = Math.max(0, Number(value));
  const limits = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
  const index = limits.findIndex(limit => speed < limit);
  return index < 0 ? 12 : index;
}

function getStatusColor(sensor) {
  if (sensor.latestReading?.quality && sensor.latestReading.quality !== 'valid') return Colors.warning;
  if (sensor.freshness === 'fresh') return Colors.success;
  if (['stale', 'suspect', 'clock_skew'].includes(sensor.freshness)) return Colors.warning;
  if (sensor.freshness === 'missing') return Colors.offline;
  return Colors.subtle;
}

function SensorCard({ sensor, onPress, compact = false }) {
  const reading = sensor.latestReading;
  const hasValue = reading?.value !== null && reading?.value !== undefined;
  const windSpeed = isWindSpeedType(sensor.measurement_type);
  const directionReading = sensor.windDirectionSensor?.latestReading;
  const hasDirection = directionReading?.value !== null && directionReading?.value !== undefined;
  const displayedValue = windSpeed && hasValue ? toBeaufort(reading.value) : reading?.value;
  const statusColor = getStatusColor(sensor);
  const title = windSpeed ? 'Άνεμος' : getMeasurementLabel(sensor.measurement_type);
  const spokenValue = windSpeed && hasValue ? `Ένταση ${displayedValue} μποφόρ${hasDirection ? `, από ${getWindDirection(directionReading.value).label}` : ''}` : hasValue && isWindDirectionType(sensor.measurement_type) ? `Άνεμος από ${getWindDirection(reading.value).label}` : hasValue ? `${reading.value} ${sensor.unit ?? ''}` : 'χωρίς ένδειξη';

  if (compact) return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.compactSensorCard, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${spokenValue}`}>
      <View style={styles.compactSensorInfo}>
        <View style={styles.compactSensorTitleRow}>
          <Text style={styles.sensorCardTitle} numberOfLines={1}>{title}</Text>
          <View style={[styles.sensorDot, { backgroundColor: statusColor }]} />
        </View>
        <Text style={styles.compactSensorMeta} numberOfLines={1}>
          {FRESHNESS_LABELS[sensor.freshness] ?? 'Άγνωστη επικαιρότητα'} · {reading ? formatTime(reading.recorded_at) : 'Χωρίς μέτρηση'}
        </Text>
      </View>
      <View style={styles.sensorValueRow}>
        {windSpeed ? <><Text style={styles.compactSensorValue} numberOfLines={1}>{hasValue ? String(displayedValue) : '—'}</Text>{hasValue ? <Text style={styles.sensorUnit}>Bft</Text> : null}{hasDirection ? <WindDirectionIndicator value={directionReading.value} compact size={19} /> : null}</> : hasValue && isWindDirectionType(sensor.measurement_type) ? <WindDirectionIndicator value={reading.value} compact size={19} /> : <><Text style={styles.compactSensorValue} numberOfLines={1}>{hasValue ? String(reading.value) : '—'}</Text>{hasValue && sensor.unit ? <Text style={styles.sensorUnit}>{sensor.unit}</Text> : null}</>}
      </View>
    </Pressable>
  );

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.sensorCard, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${spokenValue}`}
    >
      <View style={styles.sensorCardHeader}>
        <View style={styles.sensorTitleBlock}>
          <Text style={styles.sensorCardTitle} numberOfLines={2}>{title}</Text>
          {sensor.code ? <Text style={styles.sensorCode}>{sensor.code}</Text> : null}
        </View>
        <View style={[styles.sensorDot, { backgroundColor: statusColor }]} />
      </View>
      <View style={styles.sensorValueRow}>
        {windSpeed ? <><Text style={styles.sensorValue} numberOfLines={1}>{hasValue ? String(displayedValue) : '—'}</Text>{hasValue ? <Text style={styles.sensorUnit}>Bft</Text> : null}{hasDirection ? <WindDirectionIndicator value={directionReading.value} size={26} /> : null}</> : hasValue && isWindDirectionType(sensor.measurement_type) ? <WindDirectionIndicator value={reading.value} size={26} /> : <><Text style={styles.sensorValue} numberOfLines={1}>{hasValue ? String(reading.value) : '—'}</Text>{hasValue && sensor.unit ? <Text style={styles.sensorUnit}>{sensor.unit}</Text> : null}</>}
      </View>
      <Text style={styles.sensorFreshness}>{FRESHNESS_LABELS[sensor.freshness] ?? 'Άγνωστη επικαιρότητα'}</Text>
      <Text style={styles.sensorTimestamp}>{reading ? formatTime(reading.recorded_at) : 'Δεν έχει καταγραφεί μέτρηση'}</Text>
      {sensor.placement ? <Text style={styles.sensorPlacement} numberOfLines={1}>{sensor.placement}</Text> : null}
    </Pressable>
  );
}

export default function TelemetryGrid({ sensors = [], onSensorPress, compact = false }) {
  const sameWindSource = (a, b) => (a.device_id && b.device_id && a.device_id === b.device_id)
    || (a.field_id && b.field_id && a.field_id === b.field_id);
  const windSpeedSensors = sensors.filter(sensor => isWindSpeedType(sensor.measurement_type));
  const visibleSensors = sensors.filter(sensor => !isWindDirectionType(sensor.measurement_type)
    || !windSpeedSensors.some(candidate => sameWindSource(candidate, sensor)));
  const combinedSensors = visibleSensors.map(sensor => {
    if (!isWindSpeedType(sensor.measurement_type)) return sensor;
    const direction = sensors.find(candidate => isWindDirectionType(candidate.measurement_type) && sameWindSource(candidate, sensor));
    return direction ? { ...sensor, windDirectionSensor: direction } : sensor;
  });
  return (
    <View style={compact ? styles.compactSensorGrid : styles.sensorGrid}>
      {combinedSensors.map(sensor => (
        <SensorCard key={sensor.id} sensor={sensor} compact={compact} onPress={() => onSensorPress?.(sensor)} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  sensorGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12, marginBottom: 4 },
  compactSensorGrid: { flexDirection: 'column', rowGap: 7, marginBottom: 4 },
  compactSensorCard: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: Colors.white,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 9,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 1,
  },
  compactSensorInfo: { flex: 1, minWidth: 0, gap: 4 },
  compactSensorTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  compactSensorMeta: { color: Colors.subtle, fontSize: 9 },
  compactSensorValue: { flexShrink: 1, fontSize: 19, fontWeight: '800', color: Colors.text },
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
