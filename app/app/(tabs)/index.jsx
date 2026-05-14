import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { getFields, getLatestReading, deriveFieldStatus } from '../../lib/api';

const STATUS_CONFIG = {
  ok: { color: Colors.success, icon: '✅', label: 'OK' },
  warning: { color: Colors.warning, icon: '⚠️', label: 'Warning' },
  danger: { color: Colors.danger, icon: '🚨', label: 'Alert' },
  offline: { color: Colors.offline, icon: '📵', label: 'Offline' },
};

function AlertBanner({ fields }) {
  const alerts = fields.filter(f => f.status === 'danger' || f.status === 'offline');
  const warnings = fields.filter(f => f.status === 'warning');

  if (alerts.length === 0 && warnings.length === 0) {
    return (
      <View style={[styles.alertBanner, { backgroundColor: Colors.success }]}>
        <Text style={styles.alertText}>✅ All fields running normally</Text>
      </View>
    );
  }

  return (
    <View>
      {alerts.map(f => (
        <View key={f.id} style={[styles.alertBanner, { backgroundColor: Colors.danger }]}>
          <Text style={styles.alertText}>🚨 {f.name}: {f.statusMessage}</Text>
        </View>
      ))}
      {warnings.map(f => (
        <View key={f.id} style={[styles.alertBanner, { backgroundColor: Colors.warning }]}>
          <Text style={styles.alertText}>⚠️ {f.name}: {f.statusMessage}</Text>
        </View>
      ))}
    </View>
  );
}

function FieldCard({ field, onPress }) {
  const config = STATUS_CONFIG[field.status];

  return (
    <TouchableOpacity style={styles.card} onPress={onPress}>
      <View style={styles.cardHeader}>
        <View>
          <Text style={styles.fieldName}>{field.name}</Text>
          <Text style={styles.cropType}>{field.crop_type}</Text>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: config.color }]}>
          <Text style={styles.statusBadgeText}>{config.icon} {config.label}</Text>
        </View>
      </View>

      <Text style={[styles.statusMessage, { color: config.color }]}>
        {field.statusMessage}
      </Text>

      {field.reading && (
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={styles.statLabel}>💧 Pressure</Text>
            <Text style={styles.statValue}>{field.reading.water_pressure_bar} bar</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statLabel}>💨 Wind</Text>
            <Text style={styles.statValue}>{field.reading.wind_speed_kmh} km/h</Text>
          </View>
          <View style={styles.stat}>
            <Text style={styles.statLabel}>🌱 Moisture</Text>
            <Text style={styles.statValue}>{field.reading.soil_moisture_pct}%</Text>
          </View>
        </View>
      )}

      <View style={styles.cardFooter}>
        <Text style={styles.footerText}>
          ⚡ {field.reading?.power_status ? 'Online' : 'Offline'}
        </Text>
        <Text style={styles.footerText}>
          🕐 {field.lastSeen}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const [fields, setFields] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  async function loadData() {
    const rawFields = await getFields();

    const enriched = await Promise.all(
      rawFields.map(async (field) => {
        const stationId = field.pump_stations?.id;
        const reading = stationId ? await getLatestReading(stationId) : null;
        const { status, statusMessage } = deriveFieldStatus(reading);

        const lastSeen = reading
          ? new Date(reading.recorded_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : 'Never';

        return { ...field, reading, status, statusMessage, lastSeen };
      })
    );

    const sorted = enriched.sort((a, b) => {
      const order = { danger: 0, offline: 1, warning: 2, ok: 3 };
      return order[a.status] - order[b.status];
    });

    setFields(sorted);
    setLoading(false);
  }

  useEffect(() => {
    loadData();
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, []);

  if (loading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>Loading your fields...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />
        }
      >
        <View style={styles.header}>
          <Text style={styles.greeting}>Good morning 👋</Text>
          <Text style={styles.subtitle}>Farm overview</Text>
        </View>

        <AlertBanner fields={fields} />

        <Text style={styles.sectionTitle}>Your Fields ({fields.length})</Text>
        {fields.map(field => (
          <FieldCard
            key={field.id}
            field={field}
            onPress={() => router.push(`/field/${field.id}`)}
          />
        ))}

        <Text style={styles.lastUpdated}>Pull down to refresh</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    fontSize: 16,
    color: Colors.subtle,
  },
  header: {
    marginBottom: 16,
    marginTop: 8,
  },
  greeting: {
    fontSize: 24,
    fontWeight: 'bold',
    color: Colors.text,
  },
  subtitle: {
    fontSize: 14,
    color: Colors.subtle,
    marginTop: 4,
  },
  alertBanner: {
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
  },
  alertText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    marginTop: 16,
    marginBottom: 12,
  },
  card: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  fieldName: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
  },
  cropType: {
    fontSize: 13,
    color: Colors.subtle,
    marginTop: 2,
  },
  statusBadge: {
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusBadgeText: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  statusMessage: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 12,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: Colors.background,
    borderRadius: 10,
    padding: 12,
    marginBottom: 12,
  },
  stat: {
    alignItems: 'center',
  },
  statLabel: {
    fontSize: 11,
    color: Colors.subtle,
    marginBottom: 4,
  },
  statValue: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.text,
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: Colors.background,
    paddingTop: 10,
  },
  footerText: {
    fontSize: 11,
    color: Colors.subtle,
  },
  lastUpdated: {
    fontSize: 12,
    color: Colors.subtle,
    textAlign: 'center',
    marginTop: 16,
  },
});