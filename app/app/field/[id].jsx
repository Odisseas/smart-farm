import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, RefreshControl, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../lib/supabase';
import { Colors } from '../../constants/colors';
import { Icons } from '../../constants/icons';
import { getFields, getLatestReading, getFieldsByStation, getDeviceStatus, getIrrigationEvents, setRelayState, getActiveIrrigationEvent, setIrrigationStopTime, getUpcomingSchedules, getAllUpcomingSchedules, cancelSchedule, deriveFieldStatus, processDueSchedules, kmhToBeaufort, getRecentlyFinishedEvents, getPausedSchedules, resumeSchedule } from '../../lib/api';
import { useUserPreferences } from '../../context/UserPreferencesContext';
import { useAppData } from '../../context/AppDataContext';
import TabIcon from '../../components/TabIcon';
import FieldHeader from '../../components/field/FieldHeader';
import SlideUpPanel from '../../components/SlideUpPanel';
import IrrigatingStatus from '../../components/field/IrrigatingStatus';
import RelayCard from '../../components/field/RelayCard';
import ScheduleSection from '../../components/field/ScheduleSection';
import SensorGrid from '../../components/field/SensorGrid';
import IrrigationHistory from '../../components/field/IrrigationHistory';
import FieldInfo from '../../components/field/FieldInfo';
import ConfirmDialog from '../../components/ConfirmDialog';
import AnimatedCard from '../../components/field/AnimatedCard';

const STATUS_CONFIG = {
  ok: { color: Colors.success, icon: '✅', label: 'OK' },
  warning: { color: Colors.warning, icon: '⚠️', label: 'Warning' },
  danger: { color: Colors.danger, icon: '🚨', label: 'Alert' },
  offline: { color: Colors.offline, icon: '📵', label: 'Offline' },
};

export default function FieldDetailScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const { reloadIrrigating, reloadSchedules } = useAppData();

  const [panelVisible, setPanelVisible] = useState(false);
  const [field, setField] = useState(null);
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
  const [recentlyFinished, setRecentlyFinished] = useState([]);
  const [lastRelayChange, setLastRelayChange] = useState(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [editingSchedule, setEditingSchedule] = useState(null);
  const [pausedSchedules, setPausedSchedules] = useState([]);
  const [dialog, setDialog] = useState({ visible: false, title: '', message: '', options: [] });
  const [panelMode, setPanelMode] = useState('now');

  async function loadData() {
    const fields = await getFields();
    const found = fields.find(f => f.id === id);
    if (!found) { setLoading(false); return; }

    setField(found);

    const stationId = found.pump_stations?.id;
    if (stationId) {
      const stationFieldList = await getFieldsByStation(stationId);
      const [latestReading, status, events, event, upcoming, allUpcoming, recentlyFinished, paused] = await Promise.all([
        getLatestReading(stationId),
        getDeviceStatus(stationId),
        getIrrigationEvents(id),
        getActiveIrrigationEvent(stationId),
        getUpcomingSchedules(stationId, 5),
        getAllUpcomingSchedules(stationId),
        getRecentlyFinishedEvents(id),
        getPausedSchedules(stationId),
      ]);

      setPausedSchedules(paused);
      setRecentlyFinished(recentlyFinished);
      setStationFields(stationFieldList);
      setReading(latestReading);
      setDeviceStatus(status);
      setActiveEvent(event);
      setIrrigating(status?.relay_state ?? false);
      setIrrigationEvents(events);
      setUpcomingSchedules(upcoming);
      setAllUpcomingSchedules(allUpcoming);
    }

    setLoading(false);
  }

  useEffect(() => { loadData(); }, [id]);

  useEffect(() => {
    if (!field?.pump_stations?.id) return;

    const channelName = `station_${field.pump_stations.id}`;

    const channel = supabase
      .channel(channelName)
      .on('postgres_changes',
        { 
          event: 'UPDATE', 
          schema: 'public', 
          table: 'device_status', 
          filter: `station_id=eq.${field.pump_stations.id}` 
        },
        (payload) => {
          // Use payload.new directly — don't rely on stale state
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
          filter: `station_id=eq.${field.pump_stations.id}` 
        },
        () => loadData()
      )
      .subscribe((status) => {
        console.log('Realtime status:', status);
        if (status === 'SUBSCRIBED') {
          loadData(); // ← reload when reconnected in case we missed updates
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [field?.pump_stations?.id]); // ← depend on the ID, not the whole field object

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, [id]);

  async function handleRelayToggle(value) {
    if (cooldownSeconds > 0) {
      Alert.alert('Αναμονή', `Παρακαλώ περιμένετε ${cooldownSeconds} δευτερόλεπτα.\n\nΗ γρήγορη εκκίνηση/διακοπή μπορεί να προκαλέσει ζημιά.`, [{ text: 'OK' }]);
      return;
    }

    if (value) {
      if (upcomingSchedules.length > 0) {
        const sched = upcomingSchedules[0];
        const schedTime = new Date(sched.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        
        Alert.alert('Υπάρχει Πρόγραμμα', `Έχετε προγραμματισμένο πότισμα στις ${schedTime}.`,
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
        setDialog({
          visible: true,
          title: 'Προγραμματισμένο Πότισμα',
          icon: Icons.warning,
          message: `Έχετε πρόγραμμα στις ${schedTime}. Η άμεση έναρξη δεν θα το ακυρώσει.`,
          options: [
            {
              icon: Icons.ok,
              label: 'Ναι, κλείσιμο (χωρίς ακύρωση προγράμματος)',
              onPress: () => setPanelVisible(true),
            },
            {
              label: 'Άκυρο',
              style: 'cancel',
            },
          ],
        });
        return;
      }

      setPanelVisible(true);
    } else {
      setDialog({
        visible: true,
        title: 'Διακοπή Ποτίσματος',
        icon: Icons.cancel,
        message: `Αυτό θα σταματήσει το πότισμα στο χωράφι, είστε σίγουροι;`,
        options: [
          {
            icon: Icons.ok,
            label: 'Συνέχεια',
            onPress: async () => {
              const success = await setRelayState(field.pump_stations.id, field.id, false);
              if (success) {
                setLastRelayChange(Date.now());
                reloadIrrigating(); // ← updates dashboard immediately
                reloadSchedules();  // ← updates paused section immediately
                loadData();         // ← updates local field detail screen
              } else {
                Alert.alert('Σφάλμα', 'Αδυναμία διακοπής ποτίσματος');
              }
            },
          },
          {
            label: 'Άκυρο',
            style: 'cancel',
          },
        ],
      });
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

  if (!field) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>Δεν βρέθηκε το χωράφι</Text>
          <TouchableOpacity onPress={() => router.back()}>
            <Text style={styles.backLink}>← Πήγαινε πίσω</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const { status, statusMessage, speed } = deriveFieldStatus(reading);
  const config = STATUS_CONFIG[status];

  return (
    <View style={{ flex: 1, backgroundColor: Colors.background }}>
      <SafeAreaView style={{ flex: 1 }}>
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}
        >

          <FieldHeader
            field={field}
            status={status}
            statusMessage={statusMessage}
            speed={speed}  // <-- Only for Wind
            reading={reading}
            onBack={() => router.back()}
          />

          {/* Irrigation Control */}
          {/* Relay Card — always visible */}
          <RelayCard
            irrigating={irrigating}
            activeEvent={activeEvent}
            field={field}
            stationFields={stationFields}
            upcomingSchedules={upcomingSchedules}
            cooldownSeconds={cooldownSeconds}
            onStart={() => handleRelayToggle(true)}
            onStop={() => handleRelayToggle(false)}
            onCancelSchedule={async (schedId) => { await cancelSchedule(schedId); loadData(); }}
            onNavigateToField={(fieldId) => router.push(`/field/${fieldId}`)}
            onSchedule={() => {
              // Open panel in schedule mode
              setPanelVisible(true);
              setPanelMode('schedule');
            }}
          />

          {/* Irrigation Status — animates in/out */}
          <AnimatedCard visible={irrigating && activeEvent?.field_id === field.id}>
            {irrigating && activeEvent?.field_id === field.id && (
              <IrrigatingStatus
                event={activeEvent}
                onStopNow={() => handleRelayToggle(false)}
                onSetStop={async (stopDateTime) => {
                  const success = await setIrrigationStopTime(activeEvent.id, stopDateTime);
                  if (success) loadData();
                }}
                cooldownSeconds={cooldownSeconds}
                upcomingSchedules={allUpcomingSchedules}
                recentlyFinished={recentlyFinished}
                onEditSchedule={(schedule) => {
                  setEditingSchedule(schedule);
                  setPanelVisible(true);
                }}
                onDeleteSchedule={async (scheduleId) => {
                  await cancelSchedule(scheduleId);
                  loadData();
                }}
              />
            )}
          </AnimatedCard>

          {/* Upcoming Schedules & Recently Finished */}
          {(allUpcomingSchedules.length > 0 || recentlyFinished.length > 0 || pausedSchedules.length > 0) && (
            <ScheduleSection
              upcomingSchedules={allUpcomingSchedules}
              recentlyFinished={recentlyFinished}
              pausedSchedules={pausedSchedules}
              onEdit={(schedule) => {
                setEditingSchedule(schedule);
                setPanelVisible(true);
              }}
              onDelete={async (scheduleId) => {
                await cancelSchedule(scheduleId);
                loadData();
              }}
              onResume={async (scheduleId) => {
                const success = await resumeSchedule(scheduleId);
                // After stopping irrigation
                if (success) {
                  setLastRelayChange(Date.now());
                  loadData();           // ← refresh local field data
                  reloadIrrigating();   // ← tell dashboard instantly
                  reloadSchedules();    // ← tell dashboard instantly
                }
              }}
            />
          )}

          {/* Sensors */}
          <Text style={styles.sectionTitle}>Live Ενδείξεις</Text>
          <SensorGrid reading={reading} />

          {/* Irrigation History */}
          <Text style={styles.sectionTitle}>Ιστορικό Ποτίσματος</Text>
          <IrrigationHistory events={irrigationEvents} />

          {/* Field Info */}
          <Text style={styles.sectionTitle}>Πληροφορίες Χωραφιού</Text>
          <FieldInfo field={field} />

          {/* Actions */}
          <Text style={styles.sectionTitle}>Ενέργειες</Text>
          <TouchableOpacity style={[styles.actionButton, { backgroundColor: Colors.light }]}>
            <TabIcon icon={Icons.config} size={20} />
            <Text style={styles.actionButtonText}>Επεξεργασία Πληροφοριών</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.actionButton, { backgroundColor: Colors.accent }]}>
            <TabIcon icon={Icons.calendar} size={20} />
            <Text style={styles.actionButtonText}>Ημερολόγιο Λίπανσης</Text>
          </TouchableOpacity>

        </ScrollView>

        <SlideUpPanel
          visible={panelVisible}
          initialMode={panelMode}
          onClose={() => { setPanelVisible(false); setEditingSchedule(null); }}
          station={field?.pump_stations}
          fields={stationFields}
          currentFieldId={field?.id}
          editingSchedule={editingSchedule}
          onComplete={async (startedNow) => {
            if (startedNow) setLastRelayChange(Date.now());
            await processDueSchedules();
            setPanelVisible(false);
            loadData();           // ← local field data
            reloadIrrigating();   // ← dashboard instantly
            reloadSchedules();    // ← dashboard instantly
          }}
        />

        <ConfirmDialog
          visible={dialog.visible}
          title={dialog.title}
          icon={dialog.icon}
          message={dialog.message}
          options={dialog.options}
          onClose={() => setDialog(d => ({ ...d, visible: false }))}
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
  alertBanner: { borderRadius: 10, padding: 12, marginBottom: 16 },
  alertText: { color: Colors.white, fontWeight: '700', fontSize: 14 },
  powerBanner: { borderRadius: 10, padding: 12, flexDirection: 'row', justifyContent: 'space-between', marginBottom: 24 },
  powerText: { color: Colors.white, fontWeight: '600', fontSize: 13 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: Colors.text, marginBottom: 12 },
  actionButton: { flex: 1, flexDirection: 'row', gap: 10, justifyContent: 'center', backgroundColor: Colors.primary, borderRadius: 12, padding: 16, alignItems: 'center', marginBottom: 12 },
  actionButtonText: { color: Colors.white, fontWeight: '700', fontSize: 15 },
});