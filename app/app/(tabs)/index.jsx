import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'expo-router';
import { Icons } from '../../constants/icons';
import { Colors } from '../../constants/colors';
import { getFields, getLatestReading, deriveFieldStatus } from '../../lib/api';
import { useAuth } from '../../context/auth';
import { supabase } from '../../lib/supabase';

const REFRESH_INTERVAL = 5 * 60 * 1000; // 5 minutes

function TabIcon({ icon, size }) {
  return (
    <Image
      source={icon}
      style={{
        width: size ?? 24,
        height: size ?? 24
      }}
      resizeMode="contain"
    />
  );
}

function getGreeting() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Καλημέρα';
  if (hour >= 12 && hour < 18) return 'Καλησπέρα';
  if (hour >= 18 && hour < 22) return 'Καλό απόγευμα';
  return 'Good night';
}

const STATUS_CONFIG = {
  ok: { color: Colors.success, icon: <TabIcon icon={Icons.ok} size='20' />},
  warning: { color: Colors.warning, icon: <TabIcon icon={Icons.warning} size='20' />, label: '' },
  danger: { color: Colors.danger, icon: <TabIcon icon={Icons.danger} size='20' />, label: '' },
  offline: { color: Colors.offline, icon: <TabIcon icon={Icons.offline} size='20' />, label: '' },
};

function AlertBanner({ fields }) {
  const alerts = fields.filter(f => f.status === 'danger');
  const warnings = fields.filter(f => f.status === 'warning');
  const offlines = fields.filter(f => f.status === 'offline');

  if (alerts.length === 0 && warnings.length === 0 && offlines.length === 0) {
    return (
      <View style={[styles.alertBanner, { backgroundColor: Colors.success }]}>
        <TabIcon icon={Icons.ok}/>
        <Text style={styles.alertText}>Χωρίς προβλήματα</Text>
      </View>
    );
  }

  return (
    <View>
      {alerts.map(f => (
        <View key={f.id} style={[styles.alertBanner, { backgroundColor: Colors.danger }]}>
          <TabIcon icon={Icons.danger}/>
          <Text style={styles.alertText}>{f.name}: {f.statusMessage}</Text>
        </View>
      ))}
      {offlines.map(f => (
        <View key={f.id} style={[styles.alertBanner, { backgroundColor: Colors.light }]}>
          <TabIcon icon={Icons.offline}/>
          <Text style={styles.alertText}>{f.name}: {f.statusMessage}</Text>
        </View>
      ))}
      {warnings.map(f => (
        <View key={f.id} style={[styles.alertBanner, { backgroundColor: Colors.warning }]}>
          <TabIcon icon={Icons.warning}/>
          <Text style={styles.alertText}>{f.name}: {f.statusMessage}</Text>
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
        <View style={[styles.statusBadge]}>
          <Text style={styles.statusBadgeText}>{config.icon}</Text>
        </View>
      </View>

      <Text style={[styles.statusMessage, { color: config.color }]}>
        {field.statusMessage}
      </Text>
      {field.reading && (
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <View style={styles.statLabel}><TabIcon icon={Icons.waterPressure} size={16}/><Text style={styles.statLabelText}>Πίεση</Text></View>
            <Text style={styles.statValue}>{field.reading.water_pressure_bar} bar</Text>
          </View>
          <View style={styles.stat}>
            <View style={styles.statLabel}><TabIcon icon={Icons.wind} size={16}/><Text style={styles.statLabelText}>Αέρας</Text></View>
            <Text style={styles.statValue}>{field.reading.wind_speed_kmh} km/h</Text>
          </View>
          <View style={styles.stat}>
            <View style={styles.statLabel}><TabIcon icon={Icons.soilMoisture} size={16}/><Text style={styles.statLabelText}>Υγρασία</Text></View>
            <Text style={styles.statValue}>{field.reading.soil_moisture_pct}%</Text>
          </View>
        </View>
      )}

      <View style={styles.cardFooter}>          
          {field.reading?.power_status ? (
            <View style={styles.singleStatus}>
              <TabIcon icon={Icons.ok} size={14}/>
              <Text style={[styles.footerText, {color: 'green'}]}>Online</Text>
            </View>
          ) : (
            <View style={styles.singleStatus}>
              <TabIcon icon={Icons.danger} size={14}/>
              <Text style={[styles.footerText, {color: 'red'}]}>Offline</Text>
            </View>
          )}
        <View style={styles.singleStatus}>
          <TabIcon icon={Icons.clock} size={14}/>
          <Text style={styles.footerText}>{field.lastSeen}</Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [fields, setFields] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [userName, setUserName] = useState('');
  const [lastRefreshed, setLastRefreshed] = useState(null);
  const intervalRef = useRef(null);

async function loadUserName() {
  if (!user?.id) return; // ← guard against null user
  
  const { data } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('user_id', user.id)
    .maybeSingle();

  if (data?.full_name) {
    setUserName(data.full_name.split(' ')[0]);
  }
}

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
    setLastRefreshed(new Date());
    setLoading(false);
  }

  useEffect(() => {
    loadUserName();
    loadData();

    // Auto-refresh every 5 minutes
    intervalRef.current = setInterval(() => {
      loadData();
    }, REFRESH_INTERVAL);

    return () => clearInterval(intervalRef.current);
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, []);

  const alertCount = fields.filter(f => f.status === 'danger').length;
  const warningCount = fields.filter(f => f.status === 'warning').length;
  const offlineCount = fields.filter(f => f.status === 'offline').length;

  function getSubtitle() {
    if (alertCount > 0) return (<Text><TabIcon icon={Icons.danger} size={16} /> {alertCount > 1 ? 'Υπάρχουν' : 'Υπάρχει'} {alertCount} {alertCount > 1 ? 'προβλήματα' : 'πρόβλημα'} — δείτε παρακάτω</Text>);
    if (offlineCount > 0) return (<Text><TabIcon icon={Icons.offline} size={16} /> {offlineCount > 1 ? 'Υπάρχουν' : 'Υπάρχει'} {offlineCount} {offlineCount > 1 ? 'χωράφια' : 'χωράφι'} offline — δείτε παρακάτω</Text>);
    if (warningCount > 0) return `${warningCount} warning${warningCount > 1 ? 's' : ''} to review`;
    return 'Όλα βαίνουν καλώς, δεν έχουν διαγνωσθεί προβλήματα 🌱';
  }

  if (loading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>Καλώς ήρθατε...</Text>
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
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.greeting}>
            {getGreeting()}{userName ? `, ${userName}` : ''}! 👋
          </Text>
          <Text style={styles.subtitle}>{getSubtitle()}</Text>
          {lastRefreshed && (
            <Text style={styles.lastRefreshed}>
              Last updated: {lastRefreshed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </Text>
          )}
        </View>

        {/* Alert Banner */}
        <AlertBanner fields={fields} />

        {/* Field Cards */}
        <Text style={styles.sectionTitle}>Ενεργά Χωράφια ({fields.length})</Text>
        {fields.map(field => (
          <FieldCard
            key={field.id}
            field={field}
            onPress={() => router.push(`/field/${field.id}`)}
          />
        ))}

        <Text style={styles.lastUpdated}>Ανανέωση κάθε 5 λεπτά · Τραβήξτε προς τα κάτω για Ανανέωση
        </Text>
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
    gap: '1rem'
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
  lastRefreshed: {
    fontSize: 11,
    color: Colors.subtle,
    marginTop: 4,
  },
  alertBanner: {
    flex: 1,
    alignItems: 'center',
    flexDirection: 'row',
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
  },
  alertText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 14,
    marginLeft: 12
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
    paddingBlock: 12,
    marginBottom: 12,
  },
  stat: {
    justifyContent: "center"
  },
  statLabel: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    marginBottom: 4,
  },
  statLabelText: {
    fontSize: 11,
    color: Colors.subtle,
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
  singleStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4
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