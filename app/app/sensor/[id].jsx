import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { getFarmReadModel, getSensorReadingHistory } from '../../lib/farmApi';

function formatTime(value) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Invalid timestamp';
  return date.toLocaleString();
}

function freshnessLabel(value) {
  return ({
    fresh: 'Fresh',
    stale: 'Stale',
    missing: 'No readings',
    suspect: 'Quality flagged',
    unknown: 'Freshness unknown',
    clock_skew: 'Clock mismatch',
  })[value] ?? 'Unknown';
}

function Panel({ title, children }) {
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>{title}</Text>
      {children}
    </View>
  );
}

export default function SensorDetailScreen() {
  const { id } = useLocalSearchParams();
  const sensorId = Array.isArray(id) ? id[0] : id;
  const { activeFarm, loading: farmLoading } = useFarm();
  const farmId = activeFarm?.id ?? null;
  const [sensor, setSensor] = useState(null);
  const [field, setField] = useState(null);
  const [station, setStation] = useState(null);
  const [readings, setReadings] = useState([]);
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
        getSensorReadingHistory(farmId, sensorId, 48),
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
    } catch (loadError) {
      setError(loadError.message || 'Unable to load sensor details.');
    } finally {
      setLoading(false);
    }
  }, [farmId, sensorId]);

  useFocusEffect(useCallback(() => {
    setLoading(true);
    load();
  }, [load]));

  const latest = readings[0] ?? sensor?.latestReading ?? null;
  const average = useMemo(() => {
    const values = readings.filter(item => item.quality === 'valid' && Number.isFinite(Number(item.value))).map(item => Number(item.value));
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  }, [readings]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (farmLoading || loading) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.muted}>Loading sensor…</Text>
    </View></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}>
        <Text style={styles.eyebrow}>SENSOR</Text>
        <Text style={styles.title}>{sensor?.code || sensor?.measurement_type || 'Sensor details'}</Text>
        <Text style={styles.subtitle}>{activeFarm?.name ?? 'No active farm'}</Text>
        {activeFarm?.name?.startsWith('DEMO ·') ? (
          <View style={styles.demoNotice}>
            <Text style={styles.demoTitle}>DEMO DATA ONLY</Text>
            <Text style={styles.demoText}>The demo farm does not contain fabricated sensor telemetry. Any reading shown here comes from the sensor readings table.</Text>
          </View>
        ) : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {!sensor ? (
          <Panel title="Sensor unavailable">
            <Text style={styles.body}>This sensor is not enabled or is not part of the active farm.</Text>
          </Panel>
        ) : (
          <>
            <Panel title="Current reading">
              <View style={styles.currentRow}>
                <Text style={styles.currentValue}>{latest ? `${latest.value} ${sensor.unit ?? ''}`.trim() : '—'}</Text>
                <Text style={[styles.status, sensor.freshness === 'fresh' ? styles.good : styles.warning]}>{freshnessLabel(sensor.freshness)}</Text>
              </View>
              <Text style={styles.muted}>Recorded: {formatTime(latest?.recorded_at)}</Text>
              <Text style={styles.muted}>Received: {formatTime(latest?.received_at)}</Text>
              {latest?.quality && latest.quality !== 'valid' ? <Text style={styles.warning}>Reading quality: {latest.quality}</Text> : null}
            </Panel>
            <Panel title="Installation">
              <Text style={styles.body}>Measurement: {sensor.measurement_type}</Text>
              <Text style={styles.body}>Unit: {sensor.unit || 'Not specified'}</Text>
              <Text style={styles.body}>Placement: {sensor.placement || 'Not specified'}</Text>
              <Text style={styles.body}>Code: {sensor.code || 'Not specified'}</Text>
              <Text style={styles.body}>Field: {field?.name || 'Not assigned to a field'}</Text>
              <Text style={styles.body}>Station: {station?.name || 'Station not identified'}</Text>
              <Text style={styles.body}>Device ID: {sensor.device_id}</Text>
              <Text style={styles.muted}>Sensor records describe configured installation, not proof that the sensor is physically installed or currently communicating.</Text>
            </Panel>
            <Panel title={`Reading history · ${readings.length}`}>
              {average !== null ? <Text style={styles.muted}>Average of valid readings in this view: {average.toFixed(2)} {sensor.unit ?? ''}</Text> : null}
              {readings.length ? readings.map((reading, index) => (
                <View key={reading.id} style={styles.readingRow}>
                  <View style={styles.flex}>
                    <Text style={styles.readingTime}>{formatTime(reading.recorded_at)}</Text>
                    <Text style={styles.muted}>Received: {formatTime(reading.received_at)}</Text>
                  </View>
                  <View style={styles.valueColumn}>
                    <Text style={styles.readingValue}>{reading.value} {sensor.unit ?? ''}</Text>
                    <Text style={[styles.small, reading.quality === 'valid' ? styles.good : styles.warning]}>{reading.quality || 'Quality unknown'}</Text>
                  </View>
                </View>
              )) : <Text style={styles.muted}>No sensor readings have been recorded for this sensor.</Text>}
            </Panel>
          </>
        )}
        <Text style={styles.footer}>Pull down to refresh. Readings are historical records; freshness is evaluated separately and stale data is never presented as current.</Text>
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
  readingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderTopWidth: 1, borderTopColor: Colors.background, paddingVertical: 10 },
  flex: { flex: 1 },
  readingTime: { color: Colors.text, fontSize: 12, fontWeight: '600' },
  valueColumn: { alignItems: 'flex-end' },
  readingValue: { color: Colors.text, fontSize: 14, fontWeight: '700' },
  small: { fontSize: 11, marginTop: 3 },
  good: { color: Colors.success },
  warning: { color: Colors.warning },
  error: { color: Colors.danger, marginBottom: 12 },
  footer: { color: Colors.subtle, fontSize: 11, lineHeight: 16, marginTop: 4 },
});
