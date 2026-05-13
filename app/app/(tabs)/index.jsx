import { SafeAreaView } from 'react-native-safe-area-context';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';

// Dummy data — will come from Supabase later
const DUMMY_FIELDS = [
  {
    id: '1',
    name: 'Αναδασμός',
    crop: 'Βαμβάκι',
    status: 'danger',
    statusMessage: 'Χαμηλή πίεση!',
    irrigation: true,
    power: true,
    lastSeen: '2 min ago',
    sensors: {
      temperature: 31,
      humidity: 58,
      windSpeed: 12,
      waterPressure: 0.8,
      soilMoisture: 38,
      rain: false,
    },
  },
  {
    id: '2',
    name: 'Πηγαδάκι',
    crop: 'Σιτάρι',
    status: 'warning',
    statusMessage: 'Δυνατός Άνεμος',
    irrigation: false,
    power: true,
    lastSeen: '3 min ago',
    sensors: {
      temperature: 29,
      humidity: 61,
      windSpeed: 28,
      waterPressure: 3.1,
      soilMoisture: 45,
      rain: false,
    },
  },
  {
    id: '3',
    name: 'Λίμνη Επάνω',
    crop: 'Ελιές',
    status: 'ok',
    statusMessage: 'Όλα ΟΚ!',
    irrigation: false,
    power: true,
    lastSeen: '4 min ago',
    sensors: {
      temperature: 28,
      humidity: 63,
      windSpeed: 8,
      waterPressure: 3.4,
      soilMoisture: 52,
      rain: false,
    },
  },
];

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
        <View key={f.id} style={[styles.alertBanner, { backgroundColor: Colors.dangerFaint }]}>
          <Text style={styles.alertText}>🚨 {f.name}: {f.statusMessage}</Text>
        </View>
      ))}
      {warnings.map(f => (
        <View key={f.id} style={[styles.alertBanner, { backgroundColor: Colors.warningFaint }]}>
          <Text style={styles.alertText}>⚠️ {f.name}: {f.statusMessage}</Text>
        </View>
      ))}
    </View>
  );
}

function FieldCard({ field }) {
  const router = useRouter();
  const config = STATUS_CONFIG[field.status];

  return (
    <TouchableOpacity 
      style={styles.card}
      onPress={() => router.push(`/field/${field.id}`)}
    >
      {/* Card Header */}
      <View style={styles.cardHeader}>
        <View>
          <Text style={styles.fieldName}>{field.name}</Text>
          <Text style={styles.cropType}>{field.crop}</Text>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: config.color }]}>
          <Text style={styles.statusBadgeText}>{config.icon} {config.label}</Text>
        </View>
      </View>

      {/* Status Message */}
      <Text style={[styles.statusMessage, { color: config.color }]}>
        {field.statusMessage}
      </Text>

      {/* Quick Stats Row */}
      <View style={styles.statsRow}>
        <View style={styles.stat}>
          <Text style={styles.statLabel}>💧 Pressure</Text>
          <Text style={styles.statValue}>{field.sensors.waterPressure} bar</Text>
        </View>
        <View style={styles.stat}>
          <Text style={styles.statLabel}>💨 Wind</Text>
          <Text style={styles.statValue}>{field.sensors.windSpeed} km/h</Text>
        </View>
        <View style={styles.stat}>
          <Text style={styles.statLabel}>🌱 Moisture</Text>
          <Text style={styles.statValue}>{field.sensors.soilMoisture}%</Text>
        </View>
      </View>

      {/* Footer */}
      <View style={styles.cardFooter}>
        <Text style={styles.footerText}>
          ⚡ {field.power ? 'Online' : 'Offline'}
        </Text>
        <Text style={styles.footerText}>
          💧 Irrigation: {field.irrigation ? 'Active' : 'Off'}
        </Text>
        <Text style={styles.footerText}>
          🕐 {field.lastSeen}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

export default function HomeScreen() {
  // Sort fields — danger first, then warning, then ok
  const sorted = [...DUMMY_FIELDS].sort((a, b) => {
    const order = { danger: 0, offline: 1, warning: 2, ok: 3 };
    return order[a.status] - order[b.status];
  });

  return (

  <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>

      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.greeting}>Καλημέρα 👋</Text>
        <Text style={styles.subtitle}>Με μια ματιά</Text>
      </View>

      {/* Alert Banner */}
      <AlertBanner fields={DUMMY_FIELDS} />

      {/* Field Cards */}
      <Text style={styles.sectionTitle}>
        Χωράφια: ({DUMMY_FIELDS.length})
      </Text>
      {sorted.map(field => (
        <FieldCard key={field.id} field={field} />
      ))}

      <Text style={styles.lastUpdated}>Updates every 5 minutes</Text>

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
    color: Colors.text,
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
    borderRadius: 10,
    // padding: 12,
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