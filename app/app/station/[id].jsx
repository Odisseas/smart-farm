import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { Colors } from '../../constants/colors';
import { Icons } from '../../constants/icons';
import {
  getStations,
  getLatestReading,
  getDeviceStatus,
  getIrrigationEvents,
  getActiveIrrigationEvent,
  setRelayState,
  getUpcomingSchedules,
  getAllUpcomingSchedules,
  cancelSchedule,
  getFieldsByStation,
  processDueSchedules,
} from '../../lib/api';
import TabIcon from '../../components/TabIcon';
import SlideUpPanel from '../../components/SlideUpPanel';
import RelayCard from '../../components/field/RelayCard';
import SensorGrid from '../../components/field/SensorGrid';
import IrrigationHistory from '../../components/field/IrrigationHistory';

const STATUS_CONFIG = {
  ok: { color: Colors.success, icon: '✅', label: 'OK' },
  warning: { color: Colors.warning, icon: '⚠️', label: 'Warning' },
  danger: { color: Colors.danger, icon: '🚨', label: 'Alert' },
  offline: { color: Colors.offline, icon: '📵', label: 'Offline' },
};

export default function StationDetailScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();

  const [panelVisible, setPanelVisible] = useState(false);
  const [station, setStation] = useState(null);
  const [reading, setReading] = useState(null);
  const [deviceStatus, setDeviceStatus] = useState(null);
  const [irrigationEvents, setIrrigationEvents] = useState([]);
  const [stationFields, setStationFields] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [irrigating, setIrrigating] = useState(false);
  const [activeEvent, setActiveEvent] = useState(null);
  const [upcomingSchedules, setUpcomingSchedules] = useState([]);
  const [allUpcomingSchedules, setAllUpcomingSchedules] = useState([]);
  const [lastRelayChange, setLastRelayChange] = useState(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  // Cooldown timer effect
  useEffect(() => {
    if (lastRelayChange) {
      setCooldownSeconds(30); // 30-second cooldown
      const timer = setInterval(() => {
        setCooldownSeconds(prev => {
          if (prev <= 1) {
            clearInterval(timer);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(timer);
    }
  }, [lastRelayChange]);

  async function loadData() {
    const stations = await getStations();
    const found = stations.find(s => s.id === id);
    if (!found) { setLoading(false); return; }

    setStation(found);

    // Fetch all data in parallel
    const [latestReading, status, events, event, upcoming, allUpcoming, fields] = await Promise.all([
      getLatestReading(id),
      getDeviceStatus(id),
      getIrrigationEvents(null, 10, id), // Adjust as needed
      getActiveIrrigationEvent(id),
      getUpcomingSchedules(id),
      getAllUpcomingSchedules(id),
      getFieldsByStation(id),
    ]);

    setReading(latestReading);
    setDeviceStatus(status);
    setIrrigationEvents(events);
    setActiveEvent(event);
    setIrrigating(status?.relay_state ?? false);
    setUpcomingSchedules(upcoming);
    setAllUpcomingSchedules(allUpcoming);
    setStationFields(fields);

    setLoading(false);
  }

  useEffect(() => {
    loadData();
  }, [id]);

  // Real-time updates
  useEffect(() => {
    if (!id) return;

    const channelName = `station_${id}`;

    const channel = supabase
      .channel(channelName)
      .on('postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'device_status',
          filter: `station_id=eq.${id}`,
        },
        (payload) => {
          if (payload.new.relay_state === false && payload.old.relay_state === true) {
            Alert.alert(
              '✅ Πότισμα ολοκληρώθηκε',
              'Το προγραμματισμένο πότισμα έχει ολοκληρωθεί.',
              [{ text: 'OK' }]
            );
          }
          loadData();
        }
      )
      .on('postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'sensor_readings',
          filter: `station_id=eq.${id}`,
        },
        () => loadData()
      )
      .subscribe((status) => {
        console.log('Realtime status:', status);
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [id]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, [id]);

  async function handleRelayToggle(value) {
    if (cooldownSeconds > 0) {
      Alert.alert(
        'Αναμονή',
        `Παρακαλώ περιμένετε ${cooldownSeconds} δευτερόλεπτα.\n\nΗ γρήγορη εκκίνηση/διακοπή μπορεί να προκαλέσει ζημιά.`,
        [{ text: 'OK' }]
      );
      return;
    }

    if (value) {
      if (upcomingSchedules.length > 0) {
        const sched = upcomingSchedules[0];
        const schedTime = new Date(sched.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        Alert.alert(
          'Υπάρχει Πρόγραμμα',
          `Έχετε προγραμματισμένο πότισμα στις ${schedTime}.`,
          [
            { text: 'Άκυρο', style: 'cancel' },
            { text: 'Ακύρωση προγράμματος & Έναρξη', onPress: async () => { await cancelSchedule(sched.id); setPanelVisible(true); } },
            { text: 'Έναρξη χωρίς ακύρωση', onPress: () => setPanelVisible(true) },
          ]
        );
        return;
      }

      if (allUpcomingSchedules.length > 0) {
        const sched = allUpcomingSchedules[0];
        const schedTime = new Date(sched.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        Alert.alert(
          'Προγραμματισμένο Πότισμα',
          `Έχετε πρόγραμμα στις ${schedTime}. Η άμεση έναρξη δεν θα το ακυρώσει.`,
          [
            { text: 'Άκυρο', style: 'cancel' },
            { text: 'Συνέχεια', onPress: () => setPanelVisible(true) },
          ]
        );
        return;
      }

      setPanelVisible(true);
    } else {
      Alert.alert(
        'Διακοπή Ποτίσματος;',
        `Θα σταματήσει το πότισμα για αυτήν την αντλία.\n\n⚠️ Αποφύγετε επαναλαμβανόμενες εκκινήσεις/διακοπές.`,
        [
          { text: 'Άκυρο', style: 'cancel' },
          {
            text: 'Διακοπή',
            style: 'destructive',
            onPress: async () => {
              const success = await setRelayState(id, null, false); // No field_id since we're stopping
              if (success) {
                setLastRelayChange(Date.now());
              } else {
                Alert.alert('Σφάλμα', 'Αδυναμία διακοπής ποτίσματος');
              }
            },
          },
        ]
      );
    }
  }

  if (loading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>Φόρτωση δεδομένων...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!station) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>Δεν βρέθηκε η αντλία</Text>
          <TouchableOpacity onPress={() => router.back()}>
            <Text style={styles.backLink}>← Πήγαινε πίσω</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: Colors.background }}>
      <SafeAreaView style={{ flex: 1 }}>
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
        >
          {/* Header */}
          <View style={styles.header}>
            <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
              <TabIcon icon={Icons.back} size={24} />
            </TouchableOpacity>
            <View style={styles.headerTitle}>
              <Text style={styles.title}>{station.name}</Text>
              <View style={[styles.statusBadge, { backgroundColor: irrigating ? Colors.success + '28' : Colors.offline + '20' }]}>
                <Text style={[styles.statusText, { color: irrigating ? Colors.success : Colors.offline }]}>
                  {irrigating ? 'Ποτίζει' : 'Σταματημένη'}
                </Text>
              </View>
            </View>
          </View>

          {/* Station Info */}
          <View style={styles.infoCard}>
            <Text style={styles.infoLabel}>Λεπτομέρειες</Text>
            <Text style={styles.infoValue}>{station.location_notes}</Text>

            <Text style={styles.infoLabel}>Πηγή Ενέργειας</Text>
            <Text style={styles.infoValue}>{station.power_source}</Text>

            {station.active_field_id && (
              <>
                <Text style={styles.infoLabel}>Ενεργό Χωράφι</Text>
                <TouchableOpacity onPress={() => router.push(`/field/${station.active_field_id}`)}>
                  <Text style={[styles.infoValue, { color: Colors.info }]}>
                    {stationFields.find(f => f.id === station.active_field_id)?.name || 'Άγνωστο'}
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          {/* Irrigation Control */}
          {irrigating ? (
            <View style={styles.alertBanner}>
              <Text style={styles.alertText}>Ενεργή</Text>
              <TouchableOpacity
                style={styles.stopButton}
                onPress={() => handleRelayToggle(false)}
              >
                <Text style={styles.stopButtonText}>Διακοπή</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <RelayCard
              irrigating={irrigating}
              activeEvent={activeEvent}
              station={station}
              stationFields={stationFields}
              upcomingSchedules={upcomingSchedules}
              cooldownSeconds={cooldownSeconds}
              onStart={() => handleRelayToggle(true)}
              onStop={() => handleRelayToggle(false)}
              onCancelSchedule={async (schedId) => { await cancelSchedule(schedId); loadData(); }}
              onNavigateToField={(fieldId) => router.push(`/field/${fieldId}`)}
            />
          )}

          {/* Sensors */}
          <Text style={styles.sectionTitle}>Live Ενδείξεις</Text>
          <SensorGrid reading={reading} />

          {/* Irrigation History */}
          <Text style={styles.sectionTitle}>Ιστορικό Ποτίσματος</Text>
          <IrrigationHistory events={irrigationEvents} />

          {/* Actions */}
          <Text style={styles.sectionTitle}>Ενέργειες</Text>
          <TouchableOpacity style={[styles.actionButton, { backgroundColor: Colors.light }]}>
            <TabIcon icon={Icons.config} size={20} />
            <Text style={styles.actionButtonText}>Επεξεργασία Πληροφοριών</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionButton, { backgroundColor: Colors.accent }]}
            onPress={() => router.push(`/schedules/${id}`)}
          >
            <TabIcon icon={Icons.calendar} size={20} />
            <Text style={styles.actionButtonText}>Προγραμματισμός Ποτίσματος</Text>
          </TouchableOpacity>
        </ScrollView>

        {/* Slide-up panel for field selection */}
        <SlideUpPanel
          visible={panelVisible}
          onClose={() => setPanelVisible(false)}
          station={station}
          fields={stationFields}
          currentFieldId={station?.active_field_id}
          onComplete={async (startedNow) => {
            if (startedNow) setLastRelayChange(Date.now());
            await processDueSchedules();
            setPanelVisible(false);
          }}
        />
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 48 },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingText: { fontSize: 16, color: Colors.subtle },
  backLink: { color: Colors.primary, fontSize: 16, marginTop: 12 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 16,
  },
  backButton: {
    padding: 4,
  },
  headerTitle: {
    flex: 1,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: Colors.text,
  },
  statusBadge: {
    alignSelf: 'flex-start',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginTop: 8,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '700',
  },
  infoCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  infoLabel: {
    fontSize: 12,
    color: Colors.subtle,
    marginTop: 8,
  },
  infoValue: {
    fontSize: 14,
    color: Colors.text,
    fontWeight: '500',
  },
  alertBanner: {
    backgroundColor: Colors.success + '20',
    borderRadius: 6,
    padding: 12,
    marginBottom: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  alertText: {
    color: Colors.success,
    fontWeight: '600',
    fontSize: 14,
  },
  stopButton: {
    backgroundColor: Colors.danger,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  stopButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 12,
    marginTop: 8,
  },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'center',
    backgroundColor: Colors.primary,
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  actionButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 15,
  },
});