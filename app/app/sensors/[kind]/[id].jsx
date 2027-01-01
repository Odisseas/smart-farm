import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../../../constants/colors';
import { getMeasurementLabel } from '../../../components/TelemetryGrid';
import { useFarm } from '../../../context/FarmContext';
import { useAppData } from '../../../context/AppDataContext';
import WindDirectionIndicator, { isWindDirectionType } from '../../../components/WindDirectionIndicator';

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    : '—';
}

function freshnessLabel(value) {
  return ({ fresh: 'Πρόσφατη ένδειξη', stale: 'Παλιότερη ένδειξη', missing: 'Δεν υπάρχει ένδειξη', suspect: 'Ένδειξη με επιφύλαξη', clock_skew: 'Ασυμφωνία ώρας συσκευής' })[value] ?? 'Άγνωστη επικαιρότητα';
}

export default function SensorOverviewScreen() {
  const { kind: rawKind, id: rawId } = useLocalSearchParams();
  const kind = Array.isArray(rawKind) ? rawKind[0] : rawKind;
  const id = Array.isArray(rawId) ? rawId[0] : rawId;
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const { dashboard, loading: dashboardLoading, error, loadAll } = useAppData();
  const farmId = activeFarm?.id ?? null;
  const record = dashboard?.farmId === farmId
    ? (kind === 'field' ? dashboard.fields : dashboard.stations)?.find(item => item.id === id) ?? null
    : null;
  const sensors = record?.sensors ?? [];
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (force = false) => {
    if (!farmId || !id || !['field', 'station'].includes(kind)) return;
    try {
      await loadAll({ force });
    } finally {
      setRefreshing(false);
    }
  }, [farmId, id, kind, loadAll]);

  useFocusEffect(useCallback(() => {
    load();
  }, [load]));

  const refresh = () => {
    setRefreshing(true);
    load(true);
  };

  const title = kind === 'field' ? 'Αισθητήρες χωραφιού' : 'Αισθητήρες πομόνας';
  if (farmLoading || (dashboardLoading && !record)) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.muted}>Φόρτωση αισθητήρων…</Text>
    </View></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}>
        <Pressable onPress={() => router.back()} style={styles.back}><Text style={styles.backText}>‹ Πίσω</Text></Pressable>
        <Text style={styles.eyebrow}>ΠΑΡΑΚΟΛΟΥΘΗΣΗ</Text>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>{record?.name ?? 'Το στοιχείο δεν είναι διαθέσιμο'}</Text>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {!record ? (
          <View style={styles.panel}><Text style={styles.panelTitle}>Δεν βρέθηκε το στοιχείο</Text><Text style={styles.muted}>Δεν είναι διαθέσιμο στην ενεργή εκμετάλλευση.</Text></View>
        ) : sensors.length ? (() => {
          const isWindSpeed = type => ['wind', 'wind_speed', 'wind_speed_kmh'].includes(type);
          const windSpeeds = sensors.filter(sensor => isWindSpeed(sensor.measurement_type));
          const sameWindSource = (a, b) => (a.device_id && b.device_id && a.device_id === b.device_id)
            || (a.field_id && b.field_id && a.field_id === b.field_id);
          const visibleSensors = sensors.filter(sensor => !isWindDirectionType(sensor.measurement_type)
            || !windSpeeds.some(speed => sameWindSource(speed, sensor)));
          return visibleSensors.map(sensor => {
          const reading = sensor.latestReading;
          const directionSensor = isWindSpeed(sensor.measurement_type)
            ? sensors.find(candidate => isWindDirectionType(candidate.measurement_type) && sameWindSource(sensor, candidate))
            : null;
          const directionReading = directionSensor?.latestReading;
          const hasDirection = directionReading?.value !== null && directionReading?.value !== undefined;
          const isWind = isWindSpeed(sensor.measurement_type);
          const speedValue = reading?.value == null ? null : (() => {
            const limits = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
            const index = limits.findIndex(limit => Number(reading.value) < limit);
            return index < 0 ? 12 : index;
          })();
          return (
            <Pressable key={sensor.id} onPress={() => router.push(`/sensor/${sensor.id}`)} style={({ pressed }) => [styles.sensorCard, pressed && styles.pressed]}>
              <View style={styles.sensorHeader}>
                <View style={styles.sensorCopy}>
                  <Text style={styles.sensorName}>{isWind ? 'Άνεμος' : sensor.name || getMeasurementLabel(sensor.measurement_type)}</Text>
                  <Text style={styles.sensorType}>{isWind ? 'Άνεμος' : getMeasurementLabel(sensor.measurement_type)}{sensor.code ? ` · ${sensor.code}` : ''}</Text>
                </View>
                <Text style={styles.chevron}>›</Text>
              </View>
              <View style={styles.readingRow}>
                <View style={styles.windReadingGroup}><Text style={styles.value}>{isWind ? (speedValue == null ? '—' : `${speedValue} Bft`) : reading && reading.value != null ? `${reading.value}${sensor.unit ? ` ${sensor.unit}` : ''}` : '—'}</Text>{isWind && hasDirection ? <WindDirectionIndicator value={directionReading.value} size={25} /> : null}</View>
                <Text style={[styles.freshness, sensor.freshness === 'fresh' ? styles.good : styles.warning]}>{freshnessLabel(sensor.freshness)}</Text>
              </View>
              <Text style={styles.muted}>Καταγραφή: {formatTime(reading?.recorded_at)}</Text>
            </Pressable>
          );
        });
        })() : (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Δεν υπάρχουν αισθητήρες</Text>
            <Text style={styles.muted}>Δεν έχουν συνδεθεί αισθητήρες με αυτό το {kind === 'field' ? 'χωράφι' : 'αντλιοστάσιο'}.</Text>
          </View>
        )}
        <Text style={styles.footer}>Οι ενδείξεις εμφανίζονται μαζί με την αξιολόγηση επικαιρότητάς τους. Μια παλιότερη μέτρηση δεν παρουσιάζεται ως τρέχουσα.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  back: { alignSelf: 'flex-start', paddingVertical: 8, paddingRight: 12, marginBottom: 10 },
  backText: { color: Colors.primary, fontSize: 14, fontWeight: '800' },
  eyebrow: { color: Colors.primary, fontSize: 10, fontWeight: '800', letterSpacing: 1.1 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800', marginTop: 4 },
  subtitle: { color: Colors.subtle, fontSize: 13, marginTop: 4, marginBottom: 16 },
  sensorCard: { backgroundColor: Colors.white, borderRadius: 13, padding: 14, marginBottom: 10, elevation: 1 },
  sensorHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sensorCopy: { flex: 1 },
  sensorName: { color: Colors.text, fontSize: 14, fontWeight: '800' },
  sensorType: { color: Colors.subtle, fontSize: 11, marginTop: 3 },
  chevron: { color: Colors.primary, fontSize: 24 },
  readingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 12 },
  windReadingGroup: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  value: { color: Colors.text, fontSize: 24, fontWeight: '800' },
  freshness: { fontSize: 11, fontWeight: '700', textAlign: 'right' },
  good: { color: Colors.primary },
  warning: { color: Colors.warning },
  muted: { color: Colors.subtle, fontSize: 11, lineHeight: 16, marginTop: 5 },
  panel: { backgroundColor: Colors.white, borderRadius: 13, padding: 16 },
  panelTitle: { color: Colors.text, fontSize: 14, fontWeight: '800' },
  error: { color: Colors.danger, fontSize: 12, marginBottom: 10 },
  footer: { color: Colors.subtle, fontSize: 11, lineHeight: 16, marginTop: 14 },
  pressed: { opacity: 0.72 },
});
