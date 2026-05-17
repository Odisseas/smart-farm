import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Switch, Alert, RefreshControl, Image, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState, useEffect, useCallback, useRef } from 'react';
import SlideUpPanel from '../../components/SlideUpPanel';
import { getFields, getLatestReading, getFieldsByStation, getRecentReadings, getDeviceStatus, getIrrigationEvents, setRelayState, getActiveIrrigationEvent, setIrrigationStopTime, getUpcomingSchedules, getAllUpcomingSchedules, cancelSchedule, deriveFieldStatus, processDueSchedules } from '../../lib/api';
import { Icons } from '../../constants/icons';
import { Colors } from '../../constants/colors';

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

const STATUS_CONFIG = {
  ok: { color: Colors.success, icon: <TabIcon icon={Icons.ok} size='30' />, label: 'OK' },
  warning: { color: Colors.warning, icon: '⚠️', label: 'Warning' },
  danger: { color: Colors.danger, icon: '🚨', label: 'Alert' },
  offline: { color: Colors.offline, icon: <TabIcon icon={Icons.danger} size='20' />, label: 'Offline' },
};

const IRRIGATION_LABEL = {
  water_gun: '🔫 Water Gun',
  drip: '💧 Drip',
};

function SensorCard({ title, value, unit, status }) {
  const statusColor = {
    ok: Colors.success,
    warning: Colors.warning,
    danger: Colors.danger,
    offline: Colors.offline,
  }[status] || Colors.subtle;

  return (
    <View style={styles.sensorCard}>
      <View style={styles.sensorCardHeader}>
        <Text style={styles.sensorCardTitle}>{title}</Text>
        <View style={[styles.sensorDot, { backgroundColor: statusColor }]} />
      </View>
      <View style={styles.sensorValueRow}>
        <Text style={styles.sensorValue}>{value ?? '—'}</Text>
        {unit && <Text style={styles.sensorUnit}>{unit}</Text>}
      </View>
    </View>
  );
}

function IrrigationRow({ event, isLast }) {
  const triggerColor = {
    manual: Colors.accent,
    scheduled: Colors.primary,
    auto: Colors.highlight,
  }[event.trigger] || Colors.subtle;

  const triggerLabel = {
    manual: 'Χειροκίνητο',
    scheduled: 'Προγραμματισμένο',
    auto: 'Αυτόματο',
  }[event.trigger] || event.trigger;

  const duration = event.ended_at
    ? event.duration_minutes
      ? `${Math.floor(event.duration_minutes / 60)}ω ${Math.floor(event.duration_minutes % 60)}λ`
      : '—'
    : 'Σε εξέλιξη';

  const durationColor = event.ended_at ? Colors.info : Colors.primary;

  const startTime = new Date(event.started_at).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <View style={[styles.irrigationRow, !isLast && styles.divider]}>
      <View>
        <Text style={styles.irrigationDate}>{startTime}</Text>
        {event.ended_at && (
          <Text style={styles.irrigationTime}>
            Έως {new Date(event.ended_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </Text>
        )}
      </View>
      <View style={styles.irrigationRight}>
        <Text style={[styles.irrigationDuration, { color: durationColor }]}>{duration}</Text>
        <View style={[styles.triggerPill, { backgroundColor: triggerColor }]}>
          <Text style={styles.triggerPillText}>{triggerLabel}</Text>
        </View>
      </View>
    </View>
  );
}

function IrrigatingStatus({ event, onStopNow, onSetStop }) {
  const [elapsed, setElapsed] = useState('');
  const [progress, setProgress] = useState(0);
  const [stopHours, setStopHours] = useState(2);
  const [stopMins, setStopMins] = useState(0);
  const [showStopPicker, setShowStopPicker] = useState(false);

  useEffect(() => {
    function update() {
      if (!event?.started_at) return;
      const start = new Date(event.started_at);
      const now = new Date();
      const elapsedMs = now - start;
      const elapsedMins = Math.floor(elapsedMs / 60000);
      const hours = Math.floor(elapsedMins / 60);
      const mins = elapsedMins % 60;
      setElapsed(`${hours}ω ${String(mins).padStart(2, '0')}λ`);

      if (event.stop_at) {
        const stop = new Date(event.stop_at);
        const totalMs = stop - start;
        const pct = Math.min(100, Math.round((elapsedMs / totalMs) * 100));
        setProgress(pct);
      }
    }

    update();
    const interval = setInterval(update, 30000); // update every 30 seconds
    return () => clearInterval(interval);
  }, [event]);

  const startTime = event?.started_at
    ? new Date(event.started_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '—';

  const stopTime = event?.stop_at
    ? new Date(event.stop_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <View style={irrigStyles.container}>
      {/* Header */}
      <View style={irrigStyles.header}>
        <Text style={irrigStyles.title}>Πότισμα σε εξέλιξη</Text>
        <TouchableOpacity style={irrigStyles.stopButton} onPress={onStopNow}>
          <Text style={irrigStyles.stopButtonText}>Διακοπή</Text>
        </TouchableOpacity>
      </View>

      {/* Time Info */}
      <View style={irrigStyles.timeRow}>
        <View style={irrigStyles.timeItem}>
          <Text style={irrigStyles.timeLabel}>Έναρξη</Text>
          <Text style={irrigStyles.timeValue}>{startTime}</Text>
        </View>
        <View style={irrigStyles.timeItem}>
          <Text style={irrigStyles.timeLabel}>Διάρκεια</Text>
          <Text style={irrigStyles.timeValue}>{elapsed}</Text>
        </View>
        {stopTime && (
          <View style={irrigStyles.timeItem}>
            <Text style={irrigStyles.timeLabel}>Λήξη</Text>
            <Text style={irrigStyles.timeValue}>{stopTime}</Text>
          </View>
        )}
      </View>

      {/* Progress Bar */}
      {event?.stop_at && (
        <View style={irrigStyles.progressContainer}>
          <View style={irrigStyles.progressBar}>
            <View style={[irrigStyles.progressFill, { width: `${progress}%` }]} />
          </View>
          <Text style={irrigStyles.progressText}>{progress}%</Text>
        </View>
      )}

      {/* Schedule Stop */}
      {!event?.stop_at && (
        <View style={irrigStyles.stopSchedule}>
          <Text style={irrigStyles.stopScheduleLabel}>Προγραμματισμός διακοπής:</Text>
          <View style={irrigStyles.durationRow}>
            <View style={irrigStyles.durationInput}>
              <TouchableOpacity onPress={() => setStopHours(h => Math.max(0, h - 1))}>
                <Text style={irrigStyles.arrow}>▼</Text>
              </TouchableOpacity>
              <Text style={irrigStyles.durationValue}>{stopHours}</Text>
              <TouchableOpacity onPress={() => setStopHours(h => Math.min(24, h + 1))}>
                <Text style={irrigStyles.arrow}>▲</Text>
              </TouchableOpacity>
              <Text style={irrigStyles.durationLabel}>ώρες</Text>
            </View>
            <View style={irrigStyles.durationInput}>
              <TouchableOpacity onPress={() => setStopMins(m => m === 0 ? 45 : m - 15)}>
                <Text style={irrigStyles.arrow}>▼</Text>
              </TouchableOpacity>
              <Text style={irrigStyles.durationValue}>{String(stopMins).padStart(2, '0')}</Text>
              <TouchableOpacity onPress={() => setStopMins(m => m === 45 ? 0 : m + 15)}>
                <Text style={irrigStyles.arrow}>▲</Text>
              </TouchableOpacity>
              <Text style={irrigStyles.durationLabel}>λεπτά</Text>
            </View>
          </View>
          <TouchableOpacity
            style={irrigStyles.setStopButton}
            onPress={() => onSetStop(stopHours * 60 + stopMins)}
          >
            <Text style={irrigStyles.setStopButtonText}>Προγραμματισμός διακοπής</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

export default function FieldDetailScreen() {
  // const sheetRef = useRef(null);
  const [panelVisible, setPanelVisible] = useState(false);
  const [stationFields, setStationFields] = useState([]);
  const { id } = useLocalSearchParams();
  const router = useRouter();

  const [field, setField] = useState(null);
  const [reading, setReading] = useState(null);
  const [deviceStatus, setDeviceStatus] = useState(null);
  const [irrigationEvents, setIrrigationEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [irrigating, setIrrigating] = useState(false);
  const [activeEvent, setActiveEvent] = useState(null);
  const [upcomingSchedules, setUpcomingSchedules] = useState([]);
  const [allUpcomingSchedules, setAllUpcomingSchedules] = useState([]);
  const [lastRelayChange, setLastRelayChange] = useState(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  async function loadData() {
    const fields = await getFields();
    const found = fields.find(f => f.id === id);
    if (!found) { setLoading(false); return; }

    setField(found);

    const stationId = found.pump_stations?.id;
    if (stationId) {
      const stationFields = await getFieldsByStation(stationId);
      const [latestReading, status, events, event, upcoming, allUpcoming] = await Promise.all([
        getLatestReading(stationId),
        getDeviceStatus(stationId),
        getIrrigationEvents(id),
        getActiveIrrigationEvent(stationId),
        getUpcomingSchedules(stationId),
        getAllUpcomingSchedules(stationId),
      ]);

      setUpcomingSchedules(upcoming);
      setAllUpcomingSchedules(allUpcoming);
      setStationFields(stationFields);
      setReading(latestReading);
      setDeviceStatus(status);
      setActiveEvent(event);
      setIrrigating(status?.relay_state ?? false);
      setIrrigationEvents(events);
    }

    setLoading(false);
  }

  useEffect(() => {
    loadData();
  }, [id]);

  useEffect(() => {
    if (!lastRelayChange) return;
    
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - lastRelayChange) / 1000);
      const remaining = Math.max(0, 45 - elapsed);
      setCooldownSeconds(remaining);
      if (remaining === 0) clearInterval(interval);
    }, 1000);

    return () => clearInterval(interval);
  }, [lastRelayChange]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, [id]);

async function handleRelayToggle(value) {
  // Cooldown check
  if (cooldownSeconds > 0) {
    Alert.alert(
      'Αναμονή',
      `Παρακαλώ περιμένετε ${cooldownSeconds} δευτερόλεπτα πριν την επόμενη ενέργεια.\n\nΗ γρήγορη εκκίνηση/διακοπή μπορεί να προκαλέσει ζημιά στον εξοπλισμό.`,
      [{ text: 'OK' }]
    );
    return;
  }

  if (value) {
    // Check for imminent schedule (within 30 mins)
    if (upcomingSchedules.length > 0) {
      const sched = upcomingSchedules[0];
      const schedTime = new Date(sched.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      Alert.alert(
        'Υπάρχει Πρόγραμμα',
        `Έχετε προγραμματισμένο πότισμα στις ${schedTime}. Θέλετε να το ακυρώσετε και να ξεκινήσετε τώρα;`,
        [
          { text: 'Άκυρο', style: 'cancel' },
          {
            text: 'Ακύρωση προγράμματος & Έναρξη',
            onPress: async () => {
              await cancelSchedule(sched.id);
              setPanelVisible(true);
            }
          },
          {
            text: 'Έναρξη χωρίς ακύρωση',
            onPress: () => setPanelVisible(true),
          }
        ]
      );
      return;
    }

    // Check for future schedules (beyond 30 mins)
    if (allUpcomingSchedules.length > 0) {
      const sched = allUpcomingSchedules[0];
      const schedTime = new Date(sched.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      Alert.alert(
        'Προγραμματισμένο Πότισμα',
        `Έχετε πρόγραμμα στις ${schedTime}. Η άμεση έναρξη δεν θα το ακυρώσει αυτόματα.`,
        [
          { text: 'Άκυρο', style: 'cancel' },
          { text: 'Συνέχεια', onPress: () => setPanelVisible(true) }
        ]
      );
      return;
    }

    setPanelVisible(true);

  } else {
    Alert.alert(
      'Διακοπή Ποτίσματος;',
      `Αυτό θα σταματήσει το πότισμα στο "${field.name}".\n\n⚠️ Αποφύγετε επαναλαμβανόμενες εκκινήσεις/διακοπές για να προστατέψετε τον εξοπλισμό.`,
      [
        { text: 'Άκυρο', style: 'cancel' },
        {
          text: 'Διακοπή',
          style: 'destructive',
          onPress: async () => {
            const success = await setRelayState(field.pump_stations.id, field.id, false);
            if (success) {
              setIrrigating(false);
              setLastRelayChange(Date.now());
              loadData();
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
          <Text style={styles.loadingText}>Loading field data...</Text>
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

  const { status, statusMessage } = deriveFieldStatus(reading);
  const config = STATUS_CONFIG[status];

  return (
  <View style={{ flex: 1, backgroundColor: Colors.background }}>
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
          <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
            <TabIcon icon={Icons.back}/>
            <Text style={styles.backButtonText}> Πίσω</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.fieldNameHeader}>
          <View>
            <Text style={styles.fieldName}>{field.name}</Text>
            <Text style={styles.cropType}>{field.crop_type} · {field.seed_variety}</Text>
          </View>
          
          <View style={[styles.statusBadge]}>
            <Text style={styles.statusBadgeText}>
              {config.icon}
              {/* {config.label} */}
            </Text>
          </View>
        </View>

        {/* Status Message */}
        {status !== 'ok' && (
          <View style={[styles.alertBanner, { backgroundColor: config.color }]}>
            <Text style={styles.alertText}>{statusMessage}</Text>
          </View>
        )}

        {/* Power Status */}
        <View style={[styles.powerBanner, {
          backgroundColor: reading?.power_status ? Colors.success : Colors.danger
        }]}>
          <Text style={styles.powerText}>
            ⚡ Grid: {reading?.power_status ? 'Online' : 'OFFLINE'}
          </Text>
          <Text style={styles.powerText}>
            📡 Station: {field.pump_stations?.name ?? 'Unknown'}
          </Text>
        </View>

        {/* Irrigating Status OR Relay Control */}
        {irrigating && activeEvent ? (
          activeEvent.field_id === field.id ? (
            // This field is irrigating
            <IrrigatingStatus
              event={activeEvent}
              onStopNow={() => handleRelayToggle(false)}
              onSetStop={async (minutes) => {
                const success = await setIrrigationStopTime(activeEvent.id, minutes);
                if (success) loadData();
              }}
            />
          ) : (
            // Different field is irrigating from same station
            <View style={styles.relayCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.relayTitle}>Έλεγχος Ποτίσματος</Text>
                <Text style={styles.relaySubtitle}>
                  Ο σταθμός ποτίζει αυτή τη στιγμή:
                </Text>
                <TouchableOpacity onPress={() => router.push(`/field/${activeEvent.field_id}`)}>
                  <Text style={[styles.relaySubtitle, { color: Colors.primary, fontWeight: '700', marginTop: 4 }]}>
                    → {stationFields.find(f => f.id === activeEvent.field_id)?.name ?? 'Άλλο χωράφι'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )
        ) : (
          // Nothing irrigating
          <View style={styles.relayCard}>
            <View>
              <Text style={styles.relayTitle}>Έλεγχος Ποτίσματος</Text>
              <Text style={styles.relaySubtitle}>Πότισμα σταματημένο</Text>
            </View>
            <Switch
              value={irrigating}
              onValueChange={handleRelayToggle}
              trackColor={{ false: Colors.offline, true: Colors.primary }}
              thumbColor={Colors.white}
            />
          </View>
        )}

        {/* Sensor Readings */}
        <Text style={styles.sectionTitle}>Live Ενδείξεις</Text>
        <View style={styles.sensorGrid}>
          <SensorCard
            title="Θερμοκρασία"
            value={reading?.temperature_c}
            unit="°C"
            status={reading ? 'ok' : 'offline'}
          />
          <SensorCard
            title="Υγρασία"
            value={reading?.humidity_pct}
            unit="%"
            status={reading ? 'ok' : 'offline'}
          />
          <SensorCard
            title="Αέρας"
            value={reading?.wind_speed_kmh}
            unit="km/h"
            status={reading?.wind_speed_kmh > 25 ? 'warning' : 'ok'}
          />
          <SensorCard
            title="Πίεση Πομόνα"
            value={reading?.water_pressure_bar}
            unit="bar"
            status={
              !reading ? 'offline' :
              reading.water_pressure_bar < 1.5 ? 'danger' : 'ok'
            }
          />
          <SensorCard
            title="Υγρασία Εδάφους"
            value={reading?.soil_moisture_pct}
            unit="%"
            status={
              !reading ? 'offline' :
              reading.soil_moisture_pct < 30 ? 'warning' : 'ok'
            }
          />
          <SensorCard
            title="Βροχή"
            value={reading?.rain_detected ? `${reading.rain_mm}mm` : '-'}
            status={reading?.rain_detected ? 'warning' : 'ok'}
          />
          <SensorCard
            title="Ατμ. Πίεση"
            value={reading?.pressure_hpa}
            unit="hPa"
            status={reading ? 'ok' : 'offline'}
          />
        </View>

        {/* Irrigation History */}
        <Text style={styles.sectionTitle}>Ιστορικό Ποτίσματος</Text>
        <View style={styles.historyCard}>
          {irrigationEvents.length === 0 ? (
            <Text style={styles.emptyText}>Δεν υπάρχουν ακόμη δεδομένα</Text>
          ) : (
            <>
              {irrigationEvents.slice(0, 5).map((event, index) => (
                <IrrigationRow
                  key={event.id}
                  event={event}
                  isLast={index === Math.min(4, irrigationEvents.length - 1)}
                />
              ))}
              {irrigationEvents.length > 5 && (
                <TouchableOpacity style={styles.seeAllButton}>
                  <Text style={styles.seeAllText}>
                    Προβολή όλων ({irrigationEvents.length}) →
                  </Text>
                </TouchableOpacity>
              )}
            </>
          )}
        </View>

        {/* Field Info */}
        <Text style={styles.sectionTitle}>Πληροφορίες Χωραφιού</Text>
        <View style={styles.infoCard}>
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Μέγεθος</Text>
            <Text style={styles.infoValue}>{field.area_stremma ?? '—'} στρ.</Text>
          </View>
          <View style={[styles.infoRow, styles.divider]}>
            <Text style={styles.infoLabel}>Ιδιοκτήτης</Text>
            <Text style={styles.infoValue}>{field.owner ?? '—'}</Text>
          </View>
          <View style={[styles.infoRow, styles.divider]}>
            <Text style={styles.infoLabel}>Ενοικίαση</Text>
            <Text style={styles.infoValue}>{field.rented ? 'Yes' : 'No'}</Text>
          </View>
          <View style={[styles.infoRow, styles.divider]}>
            <Text style={styles.infoLabel}>Ενοικιαστής</Text>
            <Text style={styles.infoValue}>{field.rented ? field.renter : '—'}</Text>
          </View>
          <View style={[styles.infoRow, styles.divider]}>
            <Text style={styles.infoLabel}>Πότισμα</Text>
            <Text style={styles.infoValue}>
              {IRRIGATION_LABEL[field.irrigation_type] ?? field.irrigation_type ?? '—'}
            </Text>
          </View>
          <View style={[styles.infoRow, styles.divider]}>
            <Text style={styles.infoLabel}>Πομόνα</Text>
            <Text style={styles.infoValue}>{field.pump_stations?.name ?? '—'}</Text>
          </View>
          <View style={[styles.infoRow, styles.divider]}>
            <Text style={styles.infoLabel}>Καλλιέργεια</Text>
            <Text style={styles.infoValue}>{field.crop_type ?? '—'}</Text>
          </View>
          <View style={[styles.infoRow, styles.divider]}>
            <Text style={styles.infoLabel}>Σπόρος</Text>
            <Text style={styles.infoValue}>{field.seed_variety ?? '—'}</Text>
          </View>
          <View style={[styles.infoRow, styles.divider]}>
            <Text style={styles.infoLabel}>Σχόλια</Text>
            <Text style={styles.infoValue}>{field.notes ?? '—'}</Text>
          </View>
        </View>

        {/* Action Buttons */}
        <Text style={styles.sectionTitle}>Ενέργειες</Text>
        <TouchableOpacity style={styles.actionButton}>
          <TabIcon icon={Icons.field} size='20' />
          <Text style={styles.actionButtonText}>Λεπτομέρειες χωραφιού</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.actionButton, { backgroundColor: Colors.accent }]}>
          <TabIcon icon={Icons.calendar} size='20' />
          <Text style={styles.actionButtonText}>Ημερολόγιο Λίπανσης</Text>
        </TouchableOpacity>

      </ScrollView>
      
        <SlideUpPanel
          visible={panelVisible}
          onClose={() => setPanelVisible(false)}
          station={field?.pump_stations}
          fields={stationFields}
          currentFieldId={field?.id}
          onComplete={async (startedNow) => {
            if (startedNow) {
              setIrrigating(true);
              setLastRelayChange(Date.now());
            }
            await processDueSchedules(); // ← process any due schedules immediately
            setPanelVisible(false);
            loadData();
          }}
        />
    </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  content: {
    padding: 16,
    paddingBottom: 48,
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
  backLink: {
    color: Colors.primary,
    fontSize: 16,
    marginTop: 12,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    marginTop: 8,
  },
  backButton: {
    flex: 1,
    flexDirection: "row",
    padding: 4,
  },
  backButtonText: {
    color: Colors.primary,
    fontSize: 16,
    fontWeight: '600',
  },
  statusBadge: {
    marginTop: 8,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  statusBadgeText: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  fieldNameHeader: {
    flex: 1,
    gap: 10,
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexDirection: 'row',
    fontSize: 26,
    fontWeight: 'bold',
    color: Colors.text,
    marginBottom: 4,
  },
  fieldName: {
    fontSize: 26,
    fontWeight: 'bold',
    color: Colors.text,
  },
  cropType: {
    fontSize: 14,
    color: Colors.subtle,
    marginBottom: 16,
  },
  alertBanner: {
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  alertText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
  relayCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 40,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  relayTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 4,
  },
  relaySubtitle: {
    fontSize: 13,
    color: Colors.subtle,
  },
  activeContainer: {
    flex: 1,
    flexDirection: 'row',
    gap: 10
  },
  inactiveContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10
  },
  powerBanner: {
    borderRadius: 10,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  powerText: {
    color: Colors.white,
    fontWeight: '600',
    fontSize: 13,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 12,
  },
  sensorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 24,
  },
  sensorCard: {
    backgroundColor: Colors.white,
    borderRadius: 12,
    padding: 14,
    width: '47%',
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  sensorCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sensorCardTitle: {
    fontSize: 12,
    color: Colors.subtle,
    fontWeight: '500',
  },
  sensorDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  sensorValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  sensorValue: {
    fontSize: 26,
    fontWeight: 'bold',
    color: Colors.text,
  },
  sensorUnit: {
    fontSize: 13,
    color: Colors.subtle,
  },
  historyCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 24,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  emptyText: {
    fontSize: 14,
    color: Colors.subtle,
    textAlign: 'center',
    paddingVertical: 8,
  },
  irrigationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  irrigationDate: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  irrigationTime: {
    fontSize: 12,
    color: Colors.subtle,
    marginTop: 2,
  },
  irrigationRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  irrigationDuration: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.text,
  },
  seeAllButton: {
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.background,
    alignItems: 'center',
  },
  seeAllText: {
    color: Colors.primary,
    fontWeight: '600',
    fontSize: 14,
  },
  triggerPill: {
    borderRadius: 20,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  triggerPillText: {
    color: Colors.white,
    fontSize: 11,
    fontWeight: '600',
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: Colors.background,
  },
  infoCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 24,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  infoLabel: {
    fontSize: 14,
    color: Colors.subtle,
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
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

const irrigStyles = StyleSheet.create({
  container: {
    backgroundColor: Colors.primary,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.white,
  },
  stopButton: {
    backgroundColor: Colors.danger,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  stopButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 13,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginBottom: 12,
  },
  timeItem: {
    alignItems: 'center',
  },
  timeLabel: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.7)',
    marginBottom: 4,
  },
  timeValue: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.white,
  },
  progressContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  progressBar: {
    flex: 1,
    height: 8,
    backgroundColor: 'rgba(255,255,255,0.3)',
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: Colors.white,
    borderRadius: 4,
  },
  progressText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.white,
    minWidth: 35,
    textAlign: 'right',
  },
  stopSchedule: {
    marginTop: 8,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 10,
    padding: 12,
  },
  stopScheduleLabel: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.8)',
    marginBottom: 12,
    fontWeight: '600',
  },
  durationRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 32,
    marginBottom: 12,
  },
  durationInput: {
    alignItems: 'center',
    gap: 4,
  },
  arrow: {
    fontSize: 16,
    color: Colors.white,
    padding: 4,
  },
  durationValue: {
    fontSize: 32,
    fontWeight: 'bold',
    color: Colors.white,
    minWidth: 50,
    textAlign: 'center',
  },
  durationLabel: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.7)',
  },
  setStopButton: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  setStopButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
});